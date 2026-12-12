// Basix POS: fast counter billing. Each sale is saved as an ordinary sales invoice (pos: true),
// so stock, VAT 201, Day Book, ledgers and Tally export all include it.
import { printViaRawBT, printRasterViaRawBT, prepareLogo } from './rawbt.js';
import { creditCheck } from './parties.js';
import { openScanner } from './camscan.js';
import { S, E, $, $$, esc, fmt, fdate, today, newId, toast, confirmBox, errMsg, modal, ctx, st, vatReg, coName, saveDoc, nextNumber } from './core.js';
import { go, base } from './ui.js';
import { vanMode, vansOf, currentVan, driverVan, setDeviceVan, vanCash, vanLabel, vanPeek, vanCommit, saveVanRow, flushQueue, queued, vanInit, vanDaySummary, saveRemaining, pendingInfo, storageUsed, vanRemaining } from './vans.js';

const { num, r2, keyOf, clean } = E;
const MODES = ['Cash', 'Card', 'Bank transfer', 'Credit'];
const r6 = n => Math.round(n * 1e6) / 1e6;
const incl = () => st().posPricesIncludeVat !== false;           // default: counter prices include VAT
const pct = () => (vatReg() ? 5 : 0);
const cartKey = () => `ezb.pos.${S.co.key}`;
let P = null, VAN = null, VS = { names: [], remaining: null }, timer = null;

/* Location of each POS sale. While the POS is open, the device keeps its latest GPS reading; each sale stores it
   (latitude, longitude, accuracy, time). No reading, or location blocked: the sale still saves, marked "no location". */
const GEO = { fix: null, wid: null, err: '' };
export const posGpsOn = (s = st()) => s.posGps !== false;
const ROUGH = 100;   // metres: worse than this is a Wi-Fi / mobile-network guess, not GPS
const mkFix = p => ({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy), at: Date.now() });
function startGeo() {
  if (!navigator.geolocation || !posGpsOn()) return;
  if (GEO.wid != null) return;
  GEO.wid = navigator.geolocation.watchPosition(p => {
    const f = mkFix(p), o = GEO.fix;
    // always follow the newest reading (the van moves); skip it only when it is far worse than a reading a few seconds old
    if (!o || Date.now() - o.at > 15000 || f.acc <= Math.max(o.acc * 3, 50)) GEO.fix = f;
    GEO.err = ''; paintGeo();
  }, e => { GEO.err = e.code === 1 ? 'Location is blocked for this site' : 'No GPS signal'; paintGeo(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  // Chrome pauses GPS when the screen is off; start again when the POS comes back
  if (!GEO.vis) { GEO.vis = true; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && GEO.wid != null) { navigator.geolocation.clearWatch(GEO.wid); GEO.wid = null; GEO.fix = null; startGeo(); } }); }
}
// the reading for a sale: fresh (under 20 s) is used at once; otherwise a new reading is taken (up to 8 s)
async function saleGeo() {
  if (!posGpsOn()) return {};
  const fresh = f => f && Date.now() - f.at < 20000;
  let f = GEO.fix;
  if (!fresh(f) && navigator.geolocation) {
    f = await new Promise(res => navigator.geolocation.getCurrentPosition(p => res(mkFix(p)), () => res(null), { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 })) || (GEO.fix && Date.now() - GEO.fix.at < 120000 ? GEO.fix : null);
    if (f) GEO.fix = f;
  }
  if (!f) return { geo: null, geoMissing: GEO.err || 'No GPS reading' };
  if (f.acc > 2000) return { geo: null, geoMissing: `GPS not available (only a town-level guess, ± ${Math.round(f.acc / 1000)} km)` };
  return { geo: { lat: f.lat, lng: f.lng, acc: f.acc, at: new Date(f.at).toISOString(), ...(f.acc > ROUGH ? { rough: true } : {}) } };
}
// a small GPS status on the POS screen, so the salesman sees when location is weak
function paintGeo() {
  const el = document.getElementById('gpschip'); if (!el) return;
  const f = GEO.fix, age = f ? Math.round((Date.now() - f.at) / 1000) : 0;
  el.className = 'badge ' + (!f || f.acc > 2000 ? 'red' : f.acc > ROUGH ? 'amber' : 'green');
  el.textContent = !f ? `📍 ${GEO.err || 'Waiting for GPS…'}` : f.acc > 2000 ? `📍 No GPS (only ± ${Math.round(f.acc / 1000)} km guess): check Location settings` : f.acc > ROUGH ? `📍 Weak: ± ${f.acc >= 1000 ? (f.acc / 1000).toFixed(1) + ' km' : f.acc + ' m'}` : `📍 GPS ± ${f.acc} m`;
  el.title = f ? `Reading ${age} s old. Weak readings come from Wi-Fi or the mobile network; go outside and keep Location on high accuracy.` : 'Allow location for this site and turn on Location (high accuracy).';
}

function blankCart() { return { party: '', partyTrn: '', mode: 'Cash', lines: [], discount: '', tendered: '', q: '' }; }
function loadCart() { try { const c = JSON.parse(localStorage.getItem(cartKey()) || 'null'); if (c && Array.isArray(c.lines)) return { ...blankCart(), ...c, q: '' }; } catch (_) { /* ignore */ } return blankCart(); }
function saveCart() { try { localStorage.setItem(cartKey(), JSON.stringify({ ...P, q: '' })); } catch (_) { /* ignore */ } }

/** Counter price per base unit for an item (incl. VAT when that setting is on). */
function priceOf(it, usePack) {
  const d = it.d, f = num(d.altFactor);
  if (usePack && f > 0) { if (num(d.posPackPrice)) return num(d.posPackPrice); }
  let p = num(d.posPrice) || (incl() ? r2(num(d.saleRate) * (1 + pct() / 100)) : num(d.saleRate));
  return usePack && f > 0 ? r2(p * f) : p;
}

/** Available balance for a cart line: van (load sheet minus today's sales) or company stock (counter). */
function availText(l, lines) {
  if (!l.itemId) return '';
  const it = S.co.byId.get(l.itemId); if (!it) return '';
  let rem;
  if (VAN) { if (!VS.remaining) return '<span class="muted">No load sheet today, so the van balance is unknown.</span>'; if (!VS.remaining.has(l.itemId)) return '<span class="muted">Not on today’s load sheet.</span>'; rem = VS.remaining.get(l.itemId); }
  else { const r = E.stockAt(S.co.docs, '').rows.find(x => x.item.id === l.itemId); if (!r) return ''; rem = r.qty; }
  const inCart = r2(lines.filter(x => x.itemId === l.itemId).reduce((t, x) => t + (x.usePack && x.factor > 0 ? num(x.n) * x.factor : num(x.n)), 0));
  const left = r2(rem - inCart), u = esc(it.d.unit || '');
  return `<span class="${left < 0 ? 'neg' : 'muted'}">${VAN ? 'In van' : 'In stock'}: <b>${r2(rem)}</b> ${u} | after this sale: <b>${left}</b> ${u}${left < 0 ? ' (more than available)' : ''}</span>`;
}

export function totals() {
  const p = pct(), k = 1 + p / 100;
  const rows = P.lines.map(l => ({ ...l, gross: l.foc ? 0 : r2(num(l.n) * num(l.price)) }));   // FOC lines (free of charge) cost nothing
  const gross = r2(rows.reduce((s, l) => s + l.gross, 0)), disc = r2(Math.min(num(P.discount), gross));
  let net, vat, total;
  if (incl()) { total = r2(gross - disc); net = r2(total / k); vat = r2(total - net); }
  else { net = r2(gross - disc); vat = r2(net * p / 100); total = r2(net + vat); }
  const change = P.mode === 'Cash' && num(P.tendered) ? r2(num(P.tendered) - total) : 0;
  return { rows, gross, disc, net, vat, total, change, count: rows.reduce((s, l) => s + num(l.n), 0) };
}

/* ---------------- screen ---------------- */
function pickVan(main) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Set up this POS machine</h1><p>Which van is this machine in? It is asked once; the machine remembers it.</p></div></div>
  <div class="tiles">${vansOf().map(v => `<button class="tile" data-van="${v.code}"><b>${esc(v.code)}</b><span>${esc(v.name || '')}</span></button>`).join('')}<button class="tile" data-van="none"><b>Office counter</b><span class="muted">no van</span></button></div>`;
  $$('[data-van]', main).forEach(b => b.onclick = () => { setDeviceVan(b.dataset.van); renderPOS(main); });
}
function syncText() {
  const { count: q, oldest } = pendingInfo(VAN.code);
  const hrs = oldest ? (Date.now() - Date.parse(oldest)) / 36e5 : 0, used = storageUsed();
  let t = navigator.onLine ? (q ? `<span class="badge amber">${q} uploading…</span>` : '<span class="badge green">Online, all uploaded</span>') : `<span class="badge red">Offline</span>${q ? ` <span class="badge amber">${q} sale${q === 1 ? '' : 's'} saved on this machine</span>` : ''}`;
  if (q) t += ` <button class="btn sm" id="syncnow">Upload now</button>`;
  if (hrs > 20) t += `<div class="note err" style="margin:8px 0 0">Sales from ${fdate(oldest.slice(0, 10))} are not uploaded yet. Connect to the depot Wi-Fi or mobile data today.</div>`;
  if (used > 0.7) t += `<div class="note err" style="margin:8px 0 0">This machine’s storage for sales is ${Math.round(used * 100)}% full. Connect to the internet now.</div>`;
  return t;
}
function refreshSync(main) {
  const el = $('#vsync', main); if (!el || !VAN) return;
  el.innerHTML = syncText();
  const b = $('#syncnow', el);
  if (b) b.onclick = async () => { if (!navigator.onLine) return toast('Still no internet. Sales stay safe on this machine.', true); b.disabled = true; const n = await flushQueue(); toast(n ? `${n} uploaded` : 'Nothing could upload yet. Try again in a minute.', !n); refreshSync(main); };
}

let PMAIN = null;   // the open POS page (a weight window redraws it)
export function renderPOS(main) {
  PMAIN = main;
  if (st().groceryMode) setTimeout(() => { const q = document.getElementById('pq'); if (q && document.activeElement?.tagName !== 'INPUT') q.focus(); }, 300);   // ready to scan
  startGeo();
  { const c = printCfg(); if (c.posMethod === 'rawbt' && c.posRawLogo !== 'off') prepareLogo(c.posRawLogo === 'on' ? c.logo : (c.posShowLogo !== false ? c.logo : ''), c.posPaper, c.posLogoSize || 'm'); }   // logo ready before the first print
  VAN = null; clearInterval(timer);
  if (vanMode()) { const v = currentVan(); if (v === undefined) return pickVan(main); VAN = v; }
  P = loadCart();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>POS${VAN ? ` <span class="badge green" style="font-size:16px;vertical-align:middle">Van ${esc(VAN.code)}</span>` : ''}</h1><p>${VAN ? `${esc(VAN.name || '')} <span id="vsync"></span>${driverVan() ? '' : ' <button class="btn sm ghost" id="chvan">Change van</button>'}<br>` : ''}${esc(coName())}. ${incl() && pct() ? 'Prices include VAT.' : pct() ? 'Prices exclude VAT; 5% is added.' : 'No VAT (company not VAT registered).'} Scan a barcode or tap an item.</p></div>
    <div class="row"><button class="btn" id="daysum">Day summary</button><button class="btn" id="reprint" title="Reprint the last receipt from this machine">Reprint last</button><button class="btn ghost" id="printer">Printer</button>${VAN ? `<a class="btn ghost" data-link href="${base()}/van-load">Load sheet</a>` : `<a class="btn ghost" data-link href="${base()}/sales">Sales list</a>`}</div></div>
  <div class="pos">
    <section class="pos-items">
      <div class="row" style="margin-bottom:10px"><div class="picker"><input id="pq" placeholder="Tap to choose item or scan" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="pl" style="width:100%;font-size:17px"><ul id="pl" class="picklist hidden" role="listbox"></ul></div><button class="btn" id="camscan" title="Scan a barcode with the phone camera" aria-label="Scan with camera">📷 Scan</button><button class="btn" id="other">Other item</button></div>
      <div class="tiles" id="tiles"></div>
    </section>
    <section class="pos-cart panel">
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">
        <div class="picker" id="cpk" style="min-width:0"><label class="f">Customer<input id="cparty" placeholder="Cash customer (tap to search)" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="cl" value="${esc(P.party)}"></label><ul id="cl" class="picklist hidden" role="listbox" style="right:auto;width:min(380px,86vw)"></ul></div>
        <label class="f">Customer TRN<input id="ctrn" inputmode="numeric" maxlength="15" value="${esc(P.partyTrn)}"></label></div>
      <div id="cart"></div>
    </section>
  </div>`;
  drawTiles(main); drawCart(main);
  const pq = $('#pq', main);
  const pickAdd = id => { const it = S.co.byId.get(id); if (!it) return; addItem(it); pq.value = ''; P.q = ''; pickSel = 0; drawTiles(main); drawCart(main); drawPick(main, false); if (st().groceryMode) pq.focus(); else pq.blur(); };
  pq.oninput = () => { P.q = pq.value; pickSel = 0; drawTiles(main); drawPick(main, true); };
  pq.onclick = () => drawPick(main, true);   // opens on a tap, not when the cursor is placed there automatically
  $('#pl', main).onmousedown = e => { const li = e.target.closest('[data-pick]'); if (li) { e.preventDefault(); pickAdd(li.dataset.pick); } };
  const outside = e => { if (!document.body.contains(main) || !$('#pl', main)) return document.removeEventListener('mousedown', outside); if (e.target.closest('.picker') !== pq.parentNode) drawPick(main, false); if (!e.target.closest('#cpk')) drawCust(main, false); };
  document.addEventListener('mousedown', outside);
  { const cs = $('#camscan', main); if (cs) cs.onclick = () => openScanner({ keep: !!st().groceryMode, onCode: code => { pq.value = code; P.q = code; pq.onkeydown(new KeyboardEvent('keydown', { key: 'Enter' })); } }); }
  pq.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pickSel = Math.max(0, Math.min(pickList.length - 1, pickSel + (e.key === 'ArrowDown' ? 1 : -1))); drawPick(main, true); return; }
    if (e.key === 'Escape') { drawPick(main, false); return; }
    if (e.key !== 'Enter') return; e.preventDefault();
    if (!$('#pl', main).classList.contains('hidden') && pickList[pickSel] && (!P.q || !ctx().items.some(i => keyOf(i.d.barcode) === keyOf(pq.value)))) { pickAdd(pickList[pickSel].id); return; }
    const q = keyOf(pq.value); if (!q) return;
    const sb = scaleBarcode(String(pq.value).trim()); if (sb) { addItem(sb.it, sb.kg); pq.value = ''; P.q = ''; drawTiles(main); drawCart(main); drawPick(main, false); return; }
    const items = ctx().items.filter(i => i.d.kind !== 'packing');
    const hit = items.find(i => keyOf(i.d.barcode) === q || keyOf(i.d.code) === q) || (() => { const f = filtered(items); return f.length === 1 ? f[0] : null; })();
    if (hit) { addItem(hit); pq.value = ''; P.q = ''; drawTiles(main); drawCart(main); drawPick(main, false); }
    else toast(`Nothing matches “${pq.value}”. Use “Other item” to sell it without a stock item.`, true);
  };
  CUST = customers();
  const cp = $('#cparty', main);
  const custSet = c => { P.party = c.cash ? '' : c.name; P.partyTrn = c.trn; cp.value = P.party; $('#ctrn', main).value = c.trn; saveCart(); drawCust(main, false); };
  cp.oninput = () => { P.party = cp.value; custSel = 0; saveCart(); drawCust(main, true); };
  cp.onclick = () => drawCust(main, true);
  $('#cl', main).onmousedown = e => { const li = e.target.closest('[data-cust]'); if (li) { e.preventDefault(); custSet(custList[+li.dataset.cust]); } };
  cp.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); custSel = Math.max(0, Math.min(custList.length - 1, custSel + (e.key === 'ArrowDown' ? 1 : -1))); drawCust(main, true); return; }
    if (e.key === 'Escape' || e.key === 'Tab') { drawCust(main, false); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (!$('#cl', main).classList.contains('hidden') && custList[custSel]) custSet(custList[custSel]); else drawCust(main, false); }
  };
  $('#ctrn', main).oninput = e => { P.partyTrn = e.target.value.replace(/\D/g, ''); saveCart(); };
  $('#other', main).onclick = () => otherItem(main);
  $('#daysum', main).onclick = () => VAN ? vanDaySummary(VAN, (d, re) => d.summary ? printVanSummary(d) : printReceipt(d, re)) : daySummary();
  $('#printer', main).onclick = () => printerDialog();
  $('#reprint', main).onclick = () => { const l = lastReceipt(); if (l) printReceipt(l, true); else toast('No receipt printed on this machine yet.', true); };
  const cv = $('#chvan', main); if (cv) cv.onclick = () => { setDeviceVan(''); try { localStorage.removeItem(`ezb.van.${S.co.key}`); } catch (_) { /* ignore */ } renderPOS(main); };
  if (VAN) {
    const van = VAN;
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) { /* ignore */ }
    refreshSync(main);
    vanInit(van).then(r => { if (VAN !== van) return; VS = r; CUST = customers(); drawTiles(main); if (document.activeElement === $('#pq', main)) drawPick(main, true); });
    const tick = async () => { if (!document.body.contains(main)) return clearInterval(timer); if (await flushQueue()) toast('Saved sales uploaded'); refreshSync(main); };
    tick(); timer = setInterval(tick, 30000);
    window.addEventListener('online', tick); window.addEventListener('offline', () => refreshSync(main));
  }
  $('#tiles', main).onclick = e => { const t = e.target.closest('[data-item]'); if (!t) return; addItem(S.co.byId.get(t.dataset.item)); drawCart(main); pq.focus(); };
  const onKey = e => { if (!document.body.contains(main) || !$('.pos', main)) { document.removeEventListener('keydown', onKey); return; } if (e.key === 'F2') { e.preventDefault(); pq.focus(); } if (e.key === 'F9') { e.preventDefault(); pay(main); } };
  document.addEventListener('keydown', onKey);
  setTimeout(() => pq.focus(), 50);
}

function balanceOf(it) {
  if (VAN) { if (!VS.remaining) return { t: 'no load sheet today', bad: false }; if (!VS.remaining.has(it.id)) return { t: 'not loaded today', bad: true };
    const q = r2(VS.remaining.get(it.id) - P.lines.filter(l => l.itemId === it.id).reduce((a, l) => a + (l.usePack && l.factor > 0 ? num(l.n) * l.factor : num(l.n)), 0)); return { t: `${q} left in van`, bad: q <= 0 }; }
  const r = E.stockAt(S.co.docs, '').rows.find(x => x.item.id === it.id); return r ? { t: `${esc(E.packText(r.qty, it.d))} in stock`, bad: r.qty <= 0 } : { t: '', bad: false };
}
let pickSel = 0, pickList = [];
function drawPick(main, open) {
  if (!S.co || !document.body.contains(main)) return;
  const ul = $('#pl', main), pq = $('#pq', main); if (!ul) return;
  pickList = filtered(ctx().items.filter(i => i.d.kind !== 'packing')).sort((a, b) => a.d.name.localeCompare(b.d.name)).slice(0, 12);
  if (!open) { ul.classList.add('hidden'); pq.setAttribute('aria-expanded', 'false'); return; }
  pickSel = Math.min(pickSel, Math.max(pickList.length - 1, 0));
  ul.innerHTML = pickList.map((i, n) => { const b = balanceOf(i), pr = priceOf(i, false);
    return `<li role="option" data-pick="${i.id}" class="${n === pickSel ? 'on' : ''}"><span class="pn">${esc(i.d.name)}</span><span class="pp num">${pr ? fmt(pr) : 'no price'}${i.d.unit ? ' / ' + esc(i.d.unit) : ''}</span><span class="pb ${b.bad ? 'neg' : ''}">${b.t}</span></li>`; }).join('')
    || `<li class="muted">No item matches “${esc(P.q)}”. Use “Other item”.</li>`;
  ul.classList.remove('hidden'); pq.setAttribute('aria-expanded', 'true');
}
/* Customer search: customer ledgers, past counter and invoice customers (newest TRN wins), and on a van the recent van customers. */
let CUST = [], custSel = 0, custList = [];
function customers() {
  const m = new Map(), add = (name, trn, no) => { const n = clean(name), k = keyOf(n); if (!k || k === 'cash customer') return; const c = m.get(k); if (!c) m.set(k, { name: n, trn: trn || '', no: no || '' }); else { if (!c.trn && trn) c.trn = trn; if (!c.no && no) c.no = no; } };
  const parts = E.liveDocs(S.co.docs).filter(x => x.d.type === 'party' && x.d.side === 'customer');
  // on a van whose salesman has customers assigned (Customers → Salesman), only his customers are offered; a new name can still be typed
  // customers with no salesman (e.g. credit customers any salesman may supply) are offered on every van
  const mine = VAN && VAN.code && parts.some(x => (x.d.vans || []).includes(VAN.code)) ? parts.filter(x => !(x.d.vans || []).length || x.d.vans.includes(VAN.code)) : [];
  if (mine.length) { mine.forEach(x => add(x.d.name, /^\d{15}$/.test(x.d.trn || '') ? x.d.trn : '', x.d.custNo)); (VS.names || []).forEach(n => add(n, '')); return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)); }
  parts.forEach(x => add(x.d.name, /^\d{15}$/.test(x.d.trn || '') ? x.d.trn : '', x.d.custNo));   // Customers and suppliers: its TRN wins
  E.liveDocs(S.co.docs).filter(x => ['sales', 'quotation', 'receipt'].includes(x.d.type)).sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '')).forEach(x => add(x.d.party, String(x.d.partyTrn || '').replace(/\D/g, '')));
  E.ledgersIn(ctx(), 'Receivables').forEach(n => add(n, ''));
  (VS.names || []).forEach(n => add(n, ''));
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function drawCust(main, open) {
  if (!S.co || !document.body.contains(main)) return;
  const ul = $('#cl', main), cp = $('#cparty', main); if (!ul) return;
  if (!open) { ul.classList.add('hidden'); cp.setAttribute('aria-expanded', 'false'); return; }
  const q = keyOf(cp.value), exact = CUST.some(c => keyOf(c.name) === q);
  custList = [{ name: 'Cash customer', trn: '', cash: true }, ...(q && !exact ? CUST.filter(c => keyOf(c.name + ' ' + c.trn + ' ' + (c.no || '')).includes(q)) : CUST)].slice(0, 30);
  custSel = Math.min(custSel, custList.length - 1);
  ul.innerHTML = custList.map((c, n) => `<li role="option" data-cust="${n}" class="${n === custSel ? 'on' : ''}"><span class="pn">${c.no ? `<b>${esc(c.no)}</b> ` : ''}${esc(c.name)}</span><span class="pp small muted">${c.trn ? 'TRN ' + esc(c.trn) : ''}</span>${c.cash ? '<span class="pb">Walk-in sale, no name</span>' : ''}</li>`).join('')
    + (q && !exact && custList.length === 1 ? `<li class="muted">No saved customer matches “${esc(cp.value)}”. Keep typing to use it as a new customer.</li>` : '');
  ul.classList.remove('hidden'); cp.setAttribute('aria-expanded', 'true');
}
const filtered = items => { const q = keyOf(P.q); return q ? items.filter(i => keyOf([i.d.name, i.d.code, i.d.barcode].join(' ')).includes(q)) : items; };
function drawTiles(main) {
  const items = filtered(ctx().items.filter(i => i.d.kind !== 'packing')).sort((a, b) => a.d.name.localeCompare(b.d.name));
  const stock = VAN ? new Map() : new Map(E.stockAt(S.co.docs, '').rows.map(r => [r.item.id, r]));
  $('#tiles', main).innerHTML = items.slice(0, 120).map(i => { const s = stock.get(i.id), pr = priceOf(i, false);
    return `<button class="tile" data-item="${i.id}"><b>${esc(i.d.name)}</b><span class="num">${pr ? fmt(pr) : '<span class="muted">no price</span>'}${i.d.unit ? ' / ' + esc(i.d.unit) : ''}</span><small class="${(s && s.qty <= 0) || (VAN && VS.remaining && (VS.remaining.get(i.id) ?? 0) <= 0) ? 'neg' : 'muted'}">${VAN ? (VS.remaining && VS.remaining.has(i.id) ? r2(VS.remaining.get(i.id)) + ' left in van' : VS.remaining ? 'not loaded today' : 'no load sheet today') : s ? esc(E.packText(s.qty, i.d)) + ' in stock' : ''}</small></button>`; }).join('')
    || `<p class="muted">${ctx().items.length ? 'No item matches.' : `No items yet. Add them under <a data-link href="${base()}/items">Items and stock</a> with a counter price and barcode, or use “Other item”.`}</p>`;
}

function addItem(it, kg) {
  if (st().grocWeighed && it.d.byWeight && !(kg > 0)) return askWeight(it);
  if (kg > 0) { P.lines.push({ id: newId(), itemId: it.id, description: it.d.name, unit: 'kg', altUnit: '', factor: 0, usePack: false, n: r6(kg), price: priceOf(it, false) }); saveCart(); return; }
  const same = P.lines.find(l => l.itemId === it.id && !l.usePack && !l.foc);
  if (same) same.n = r6(num(same.n) + 1);
  else P.lines.push({ id: newId(), itemId: it.id, description: it.d.name, unit: it.d.unit || '', altUnit: it.d.altUnit || '', factor: num(it.d.altFactor) || 0, usePack: false, n: 1, price: priceOf(it, false) });
  saveCart();
}
function askWeight(it) {
  const m = modal(`<h2>${esc(it.d.name)}</h2><p class="small muted">Sold by weight. Price ${fmt(priceOf(it, false))} per kg.</p>
    <div class="grid"><label class="f">Weight (kg)<input id="wkg" type="number" step="0.001" min="0" inputmode="decimal" autofocus placeholder="e.g. 0.750"></label><label class="f">Amount<input id="wamt" disabled></label></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="wok">Add</button></div>`);
  const k = $('#wkg', m.el), a = $('#wamt', m.el), p = num(priceOf(it, false));
  k.oninput = () => { a.value = num(k.value) ? fmt(r2(num(k.value) * p)) : ''; };
  const ok = () => { const w = num(k.value); if (!(w > 0)) return toast('Enter the weight in kg, for example 0.750.', true); m.close(); addItem(it, w); if (PMAIN) { drawCart(PMAIN); const q = $('#pq', PMAIN); if (q) q.focus(); } };
  $('#wok', m.el).onclick = ok; k.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
  setTimeout(() => k.focus(), 40);
}
// scale label barcode: 2 + 5-digit item code + 5-digit weight in grams + check digit
function scaleBarcode(code) {
  if (!st().grocWeighed || !/^2\d{12}$/.test(code)) return null;
  const ic = String(+code.slice(1, 6)), grams = +code.slice(6, 11);
  const it = ctx().items.find(i => i.d.code && String(+String(i.d.code).replace(/\D/g, '') || i.d.code) === ic);
  return it && grams > 0 ? { it, kg: grams / 1000 } : null;
}
// hold a bill and serve the next customer; recall it later (kept on this machine)
const holdKey = () => `ezb.hold.${S.co.key}`;
const holds = () => { try { return JSON.parse(localStorage.getItem(holdKey()) || '[]'); } catch (_) { return []; } };
function holdBill(main) {
  if (!P.lines.length) return;
  const list = holds(); list.push({ at: new Date().toISOString(), P }); try { localStorage.setItem(holdKey(), JSON.stringify(list.slice(-10))); } catch (_) { /* ignore */ }
  P = { ...blankCart(), mode: P.mode }; saveCart(); drawCart(main); toast('Bill held. Recall it when the customer is ready.');
}
function recallBill(main) {
  const list = holds(); if (!list.length) return toast('No held bills.', true);
  const m = modal(`<h2>Held bills</h2><div class="tablewrap"><table><tbody>${list.map((h, i) => `<tr><td>${esc(new Date(h.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</td><td>${esc(h.P.party || 'Cash customer')}</td><td class="n">${h.P.lines.length} item${h.P.lines.length === 1 ? '' : 's'}</td><td><button class="btn sm primary" data-rc="${i}">Recall</button> <button class="btn sm" data-rd="${i}">✕</button></td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`);
  m.el.addEventListener('click', e => {
    const rc = e.target.closest('[data-rc]'), rd = e.target.closest('[data-rd]'); if (!rc && !rd) return;
    const l = holds(), i = +(rc || rd).dataset[rc ? 'rc' : 'rd'], h = l.splice(i, 1)[0];
    try { localStorage.setItem(holdKey(), JSON.stringify(l)); } catch (_) { /* ignore */ }
    m.close();
    if (rc && h) { if (P.lines.length) holdBill(main); P = h.P; saveCart(); drawCart(main); toast('Bill recalled'); }
  });
}

function otherItem(main) {
  const m = modal(`<h2>Other item</h2><div class="grid"><label class="f full">Description<input id="od" autofocus></label><label class="f">Quantity<input id="on" type="number" step="any" value="1"></label><label class="f">Price ${incl() && pct() ? '(incl. VAT)' : ''}<input id="op" type="number" step="0.01" inputmode="decimal"></label></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ook">Add to sale</button></div>`);
  $('#ook', m.el).onclick = () => { const d = clean($('#od', m.el).value), p = num($('#op', m.el).value); if (!d || !p) return toast('Enter a description and price.', true);
    P.lines.push({ id: newId(), itemId: '', description: d, unit: '', n: num($('#on', m.el).value) || 1, price: p }); saveCart(); m.close(); drawCart(main); };
}

function drawCart(main) {
  const t = totals(), p = pct();
  $('#cart', main).innerHTML = `
  <div class="cartlines">${t.rows.map(l => `<div class="cl" data-id="${l.id}">
      <div class="cl1"><b>${esc(l.description)}</b>${l.foc ? ' <span class="badge" style="background:#ecfdf3;color:#067647;border:1px solid #abefc6">FOC</span>' : ''}<span style="margin-left:auto"></span>${st().posFoc && !l.foc ? `<button class="btn sm" data-addfoc title="Add free pieces of this item (FOC)">FOC</button>` : ''}<button class="btn sm ghost" data-rm aria-label="Remove">✕</button></div>
      <div class="small" data-avail>${availText(l, P.lines)}</div>${num(l.price) || l.foc ? '' : '<div class="small neg">No price: enter the price before paying.</div>'}
      <div class="cl2"><button class="btn sm" data-dec aria-label="Less">−</button><input type="number" step="any" inputmode="decimal" data-n value="${l.n}" aria-label="Quantity"><button class="btn sm" data-inc aria-label="More">+</button>
        ${l.factor > 0 && l.altUnit ? `<button class="btn sm ${l.usePack ? 'primary' : ''}" data-pack title="Sell by ${esc(l.altUnit)} of ${l.factor} ${esc(l.unit)}">${esc(l.usePack ? l.altUnit : l.unit || 'unit')}</button>` : `<span class="muted small">${esc(l.unit)}</span>`}
        <span class="muted">×</span><input type="number" step="0.01" inputmode="decimal" data-p value="${l.price}" aria-label="Price" ${l.foc ? 'disabled' : ''}><span class="num amt">${l.foc ? 'FOC' : fmt(l.gross)}</span></div></div>`).join('') || '<p class="muted" style="padding:20px 0;text-align:center">Cart is empty</p>'}</div>
  <div class="totals" style="width:100%">
    <div class="t"><span>Items</span><span class="num">${r2(t.count)}</span></div>
    <div class="t"><span>Discount</span><input type="number" step="0.01" inputmode="decimal" id="disc" value="${esc(P.discount)}" placeholder="0.00"></div>
    ${p ? `<div class="t"><span>Before VAT</span><span class="num">${fmt(t.net)}</span></div><div class="t"><span>VAT 5%</span><span class="num">${fmt(t.vat)}</span></div>` : ''}
    <div class="t grand"><span>Total AED</span><b class="num" style="font-size:24px">${fmt(t.total)}</b></div></div>
  <div class="row" style="margin:6px 0"><button class="btn sm ${P.isReturn ? 'danger' : ''}" id="retsw" title="Goods given back by the customer">${P.isReturn ? '↩ Sales return: ON' : '↩ Sales return'}</button></div>
  ${P.isReturn ? '<div class="note warn" style="margin:4px 0">Sales return: the items go back into the van, and the amount is refunded (cash) or taken off the customer’s balance (credit).</div>' : ''}
  <div class="paymodes">${MODES.filter(m => m !== 'Credit' || !st().groceryMode || st().grocCredit !== false).map(m => `<button class="btn ${P.mode === m ? 'primary' : ''}" data-mode="${m}">${m}</button>`).join('')}</div>
  ${P.mode === 'Cash' ? `<div class="totals" style="width:100%"><div class="t"><span>Cash received</span><input type="number" step="0.01" inputmode="decimal" id="tend" value="${esc(P.tendered)}" placeholder="${fmt(t.total)}"></div>
    <div class="t"><span>Change</span><b class="num ${t.change < 0 ? 'neg' : ''}" id="chg">${num(P.tendered) ? fmt(t.change) : '—'}</b></div>
    <div class="row">${[t.total, Math.ceil(t.total / 10) * 10, Math.ceil(t.total / 50) * 50, Math.ceil(t.total / 100) * 100].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map(v => `<button class="btn sm" data-tend="${v}">${fmt(v)}</button>`).join('')}</div></div>` : ''}
  ${P.mode === 'Credit' ? '<p class="small muted">On credit: enter the customer’s name above. It goes to Customer ledgers.</p>' : ''}
  ${posGpsOn() ? '<div style="margin-top:8px"><span id="gpschip" class="badge">📍 …</span></div>' : ''}
  <div class="row" style="margin-top:12px"><button class="btn ${P.isReturn ? 'danger' : 'primary'} paybtn" id="pay" ${t.rows.length ? '' : 'disabled'}>${P.isReturn ? `Return ${fmt(t.total)}` : `Pay ${fmt(t.total)}`} (F9)</button><button class="btn" id="clr" ${t.rows.length ? '' : 'disabled'}>Clear</button>${st().grocHold ? `<button class="btn" id="hold" ${t.rows.length ? '' : 'disabled'}>Hold</button><button class="btn" id="recall">Recall${holds().length ? ` (${holds().length})` : ''}</button>` : ''}</div>`;
  const cart = $('#cart', main);
  paintGeo();
  const rs = $('#retsw', cart); if (rs) rs.onclick = () => { P.isReturn = !P.isReturn; saveCart(); drawCart(main); };
  cart.oninput = e => {
    const row = e.target.closest('[data-id]'), l = row && P.lines.find(x => x.id === row.dataset.id);
    if (l && e.target.matches('[data-n]')) l.n = num(e.target.value);
    else if (l && e.target.matches('[data-p]')) l.price = num(e.target.value);
    else if (e.target.id === 'disc') P.discount = e.target.value;
    else if (e.target.id === 'tend') P.tendered = e.target.value;
    else return;
    saveCart(); refreshNumbers(main);
  };
  cart.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const row = b.closest('[data-id]'), l = row && P.lines.find(x => x.id === row.dataset.id);
    if (l && b.hasAttribute('data-rm')) P.lines = P.lines.filter(x => x !== l);
    else if (l && b.hasAttribute('data-inc')) l.n = r6(num(l.n) + 1);
    else if (l && b.hasAttribute('data-addfoc')) {   // one tap: a free line of the same item right under it; tap again adds one more free piece
      const i = P.lines.indexOf(l), nx = P.lines[i + 1];
      if (nx && nx.foc && nx.itemId === l.itemId && nx.usePack === l.usePack) nx.n = num(nx.n) + 1;
      else P.lines.splice(i + 1, 0, { ...l, id: newId(), n: 1, foc: true });
    }
    else if (l && b.hasAttribute('data-dec')) { l.n = r6(num(l.n) - 1); if (l.n <= 0) P.lines = P.lines.filter(x => x !== l); }
    else if (l && b.hasAttribute('data-pack')) { const it = S.co.byId.get(l.itemId); l.usePack = !l.usePack; l.price = it ? priceOf(it, l.usePack) : (l.usePack ? r2(l.price * l.factor) : r2(l.price / l.factor)); }
    else if (b.dataset.mode) { P.mode = b.dataset.mode; if (P.mode !== 'Cash') P.tendered = ''; }
    else if (b.dataset.tend) P.tendered = b.dataset.tend;
    else if (b.id === 'pay') return pay(main);
    else if (b.id === 'hold') return holdBill(main);
    else if (b.id === 'recall') return recallBill(main);
    else if (b.id === 'clr') { P = { ...blankCart(), mode: P.mode }; $('#cparty', main).value = ''; $('#ctrn', main).value = ''; }
    else return;
    saveCart(); drawCart(main);
  };
  cart.onwheel = e => { if (e.target.type === 'number' && document.activeElement === e.target) e.target.blur(); };
}
function refreshNumbers(main) {
  const t = totals();
  $$('.cl', main).forEach(el => { const l = t.rows.find(x => x.id === el.dataset.id); if (l) { $('.amt', el).textContent = fmt(l.gross); const a = $('[data-avail]', el); if (a) a.innerHTML = availText(l, P.lines); } });
  const g = $('.pos-cart .grand .num', main); if (g) g.textContent = fmt(t.total);
  const tt = $$('.pos-cart .totals .t .num', main); // items, before VAT, VAT
  if (tt[0]) tt[0].textContent = r2(t.count);
  if (pct() && tt[1]) { tt[1].textContent = fmt(t.net); tt[2].textContent = fmt(t.vat); }
  const c = $('#chg', main); if (c) { c.textContent = num(P.tendered) ? fmt(t.change) : '—'; c.classList.toggle('neg', t.change < 0); }
  const pb = $('#pay', main); if (pb) pb.textContent = `Pay ${fmt(t.total)} (F9)`;
  const tp = $('#tend', main); if (tp) tp.placeholder = fmt(t.total);
}

/* ---------------- save ---------------- */
async function pay(main) {
  const t = totals(), s = st();
  if (!t.rows.length) return;
  if (t.rows.some(l => !(num(l.n) > 0))) return toast('A line has no quantity.', true);
  const noPrice = t.rows.find(l => !l.foc && !(num(l.price) > 0)); if (noPrice) return toast(`${noPrice.description} has no price. Type the price in the box next to the quantity.`, true);
  if (!(t.total > 0)) return toast('The total must be more than zero.', true);
  if (!P.isReturn && P.mode === 'Credit' && !VAN) { const cc = creditCheck(clean(P.party), t.total); if (cc && cc.over) { if (st().creditBlock && !S.admin) return toast(`${clean(P.party)} is over its credit limit (limit ${fmt(cc.limit)}, owed ${fmt(cc.now)}). Collect payment or ask the office.`, true); if (!(await confirmBox(`${esc(clean(P.party))} goes over its credit limit by ${fmt(cc.by)}. Continue?`, 'Continue'))) return; } }
  const party = clean(P.party) || 'Cash customer';
  if (P.mode === 'Credit' && keyOf(party) === 'cash customer') return toast('A credit sale needs the customer’s name.', true);
  if (P.isReturn && P.mode === 'Credit' && keyOf(party) === 'cash customer') return toast('A credit return needs the customer’s name.', true);
  if (!P.isReturn && P.mode === 'Cash' && num(P.tendered) && t.change < -0.004) return toast(`Cash received is ${fmt(-t.change)} short.`, true);
  if (P.isReturn && !(await confirmBox(`Save a <b>sales return</b> of ${fmt(t.total)} from ${esc(party)}?`, 'Save return'))) return;
  if (P.partyTrn && P.partyTrn.length !== 15) return toast('Customer TRN must be 15 digits.', true);
  const k = 1 + pct() / 100;
  const items = t.rows.map(l => {
    const base = l.usePack && l.factor > 0 ? r6(num(l.n) * l.factor) : num(l.n);
    const lineNet = r2(incl() ? l.gross / k : l.gross);
    return { itemId: l.itemId || undefined, description: l.description, qty: base, unit: l.unit || '', ...(l.usePack ? { altQty: num(l.n), altUnit: l.altUnit } : {}), rate: l.foc ? 0 : base ? r6(lineNet / base) : 0, amount: l.foc ? 0 : lineNet, ...(l.foc ? { foc: true, amountText: 'FOC' } : {}) };
  });
  const itemsNet = r2(items.reduce((s2, l) => s2 + l.amount, 0));
  if (r2(itemsNet - t.net)) items.push({ description: 'Discount', qty: 1, unit: '', rate: r2(t.net - itemsNet), amount: r2(t.net - itemsNet) });
  for (const l of items) if (l.itemId === undefined) delete l.itemId;
  const geoInfo = await saleGeo();   // where the sale is made (fresh GPS reading)
  const n = VAN ? vanPeek(VAN.code) : nextNumber('sales');
  const mode = P.mode === 'Credit' ? '' : P.mode;
  const d = {
    type: 'sales', pos: true, date: today(), time: new Date().toTimeString().slice(0, 5), number: n.number, seq: n.seq, autoNumber: true,
    party, partyTrn: P.partyTrn || '', partyEmirate: E.emirateOf(s.emirate) || '', mode,
    cashAccount: mode === 'Cash' ? (VAN ? vanCash(VAN) : (s.posCashAccount || 'Cash')) : mode ? (s.posCardAccount || 'Bank') : '',
    rate: pct() ? '5' : 'none', items, net: t.net, vat: t.vat, total: t.total, discount: t.disc || 0,
    tendered: mode === 'Cash' ? (num(P.tendered) || t.total) : 0, change: mode === 'Cash' ? Math.max(t.change, 0) : 0,
    ...(VAN ? { type: 'vanreceipt', van: VAN.code, vanName: VAN.name || '', costCentre: VAN.code, driver: S.user.email } : {}),
    ...geoInfo,
    ...(num(st().grocCounters) > 1 ? { counter: devPrint().posCounter || '1' } : {}), cashier: S.user.email,
    status: mode ? 'paid' : 'unpaid', description: VAN ? `Van ${VAN.code} sale` : 'Counter sale', enteredByFirm: !!S.admin, reviewed: !!S.admin, allocations: [], lines: [], attachments: [],
  };
  if (P.isReturn) {   // minus quantities and amounts: stock comes back, sales and VAT go down, the customer is refunded or credited
    for (const l of d.items) { l.qty = -Math.abs(num(l.qty)); l.amount = -Math.abs(num(l.amount)); if (l.altQty) l.altQty = -Math.abs(num(l.altQty)); }
    Object.assign(d, { isReturn: true, net: -Math.abs(num(d.net)), vat: -Math.abs(num(d.vat)), total: -Math.abs(num(d.total)), discount: -Math.abs(num(d.discount)), tendered: 0, change: 0,
      description: VAN ? `Van ${VAN.code} sales return` : 'Counter sales return' });
  }
  const pb = $('#pay', main); if (pb) { pb.disabled = true; pb.textContent = 'Saving…'; }
  try {
    const id = (VAN ? 'vr_' : 'pos_') + newId();
    let offline = false;
    if (VAN) { d.updatedAt = d.createdAt = new Date().toISOString(); offline = (await saveVanRow(id, d)).queued; vanCommit(VAN.code, n.seq);
      if (VS.remaining) { for (const l of d.items) if (l.itemId && VS.remaining.has(l.itemId)) VS.remaining.set(l.itemId, r2(VS.remaining.get(l.itemId) - num(l.qty))); saveRemaining(VAN, d.date, VS.remaining); } refreshSync(main); }
    else await saveDoc(id, d, null);
    const keepMode = P.mode; P = { ...blankCart(), mode: keepMode }; saveCart();
    try { localStorage.setItem(lastKey(), JSON.stringify(d)); } catch (_) { /* ignore */ }
    if (s.posAutoPrint) printReceipt(d);
    const m = modal(`<h2>Sale ${esc(d.number)} saved</h2>${offline ? '<div class="note warn">No internet: the sale is saved on this machine and uploads automatically when the signal returns. The receipt is valid; print it now.</div>' : ''}
      <div class="figs" style="margin:0 0 14px"><div class="fig"><div class="v ruled">${fmt(d.total)}</div><div class="l">${esc(P.mode === 'Credit' ? 'On credit to ' + party : d.mode)}</div></div>${d.change ? `<div class="fig"><div class="v">${fmt(d.change)}</div><div class="l">Change to give</div></div>` : ''}</div>
      <div class="row" style="justify-content:flex-end">${VAN ? '' : `<a class="btn" data-link data-close href="${base()}/print/${id}">A4 invoice</a>`}<button class="btn" id="pv">Preview</button><button class="btn" id="rp">Print receipt</button><button class="btn primary" id="ns" autofocus>New sale</button></div>`);
    $('#rp', m.el).onclick = () => printReceipt(d);
    $('#pv', m.el).onclick = () => printReceipt(d, false, { preview: true });
    $('#ns', m.el).onclick = () => { m.close(); renderPOS(main); };
    m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id !== 'rp' && e.target.id !== 'pv') { e.preventDefault(); m.close(); renderPOS(main); } });
  } catch (e) { toast(errMsg(e), true); if (pb) { pb.disabled = false; refreshNumbers(main); } }
}

/* ---------------- receipt printing (thermal, via hidden frame: no pop-up) ---------------- */
// Layout comes from company Settings; paper, text size and copies can be overridden per machine (POS > Printer).
const devKey = () => `ezb.posprint.${S.co.key}`;
const lastKey = () => `ezb.pos.last.${S.co.key}`;
function devPrint() { try { return JSON.parse(localStorage.getItem(devKey()) || '{}') || {}; } catch (_) { return {}; } }
function lastReceipt() { try { return JSON.parse(localStorage.getItem(lastKey()) || 'null'); } catch (_) { return null; } }
function printCfg(s = st()) { const m = devPrint(); return { ...s, posPaper: m.posPaper || s.posPaper, posFont: m.posFont || s.posFont, posCopies: m.posCopies || s.posCopies, posMethod: s.posForceMethod || m.posMethod || s.posMethod || '',   // a company can force one way of printing on every machine
 posRawLogo: m.posRawLogo || '', posLogoSize: m.posLogoSize || '', posText: m.posText || '', posFeed: m.posFeed || '', posCols: m.posCols || s.posCols || '', posMaxMm: s.posMaxMm || '', posRaster: !!s.posRaster }; }
const FONT = { small: 0.9, normal: 1, large: 1.15, xlarge: 1.3 };
/** Receipt styles. `sc` scopes them to the print block when printing from the app page itself. */
function receiptCss(s, sc = 'body') {
  // base sizes match a typical shop receipt (about 32 characters a line on 58 mm)
  const w = s.posPaper === '58' ? 58 : 80, px = r2((w === 58 ? 13 : 14.5) * (FONT[s.posFont] || 1));
  const feed = Math.max(0, Math.min(10, Math.round(num(s.posFeed))));
  return `${sc} { width: ${w - 6}mm; margin: 0; padding: 0; font: ${s.posBold ? 700 : 400} ${px}px/1.35 Arial, Helvetica, "Roboto", sans-serif; font-variant-numeric: tabular-nums; color: #000; background: #fff; text-align: left; }
    ${sc} * { box-sizing: border-box; } ${sc} div { display: block; }
    ${sc} .c { text-align: center; } ${sc} .b { font-weight: 700; } ${sc} .big { font-size: 1.3em; } ${sc} .it { font-weight: 700; } ${sc} img { max-width: 60%; max-height: 22mm; }
    ${sc} table { width: 100%; border-collapse: collapse; display: table; } ${sc} tr { display: table-row; } ${sc} td, ${sc} th { display: table-cell; vertical-align: top; padding: 1px 0; text-align: left; border: 0; background: none; color: #000; font-size: 1em; }
    ${sc} td.r, ${sc} th.r { text-align: right; white-space: nowrap; padding-left: 4px; } ${sc} th { font-weight: 700; }
    ${sc} hr { display: block; border: 0; border-top: 1px dashed #000; margin: 4px 0; } ${sc} .tot td { font-weight: 700; font-size: 1.15em; }
    ${sc} .feed { height: ${feed * 1.35}em; } ${sc} .cut { break-after: page; page-break-after: always; }${s.posCompact ? `
    ${sc} { line-height: 1.15; font-size: ${r2(px * 0.85)}px; } ${sc} td, ${sc} th { padding: 0; } ${sc} hr { margin: 2px 0; } ${sc} img { max-height: 11mm; } ${sc} .big { font-size: 1.15em; } ${sc} .tot td { font-size: 1.1em; }` : ''}`;
}
function receiptDoc(body, s) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title><style>
    @page { size: ${s.posPaper === '58' ? 58 : 80}mm 200mm; margin: 2mm 3mm; } html { margin: 0; padding: 0; }
    ${receiptCss(s)}
    @media screen { body { margin: 8px auto; } .cut { border-bottom: 2px dashed #999; margin-bottom: 12px; } }
  </style></head><body>${body}<div class="feed"></div></body></html>`;
}
/**
 * Prints from the app page itself, with everything else hidden. Printing from a hidden frame is unreliable on
 * Android (Sunmi): the frame's layout could be dropped and the receipt came out as one run-on paragraph.
 */
function printHtml(body, s = printCfg()) {
  // RawBT, or the Basix Sunmi app (prints directly through PrinterX)
  // picture receipts (company setting posRaster): the same layout as the print window, sent straight to the Sunmi / RawBT printer
  if (s.posRaster && (s.posMethod === 'rawbt' || (window.SunmiBridge && s.posMethod !== 'window'))) { printRasterViaRawBT(body, receiptCss(s, '.rcpt'), s.posPaper, { feed: +s.posFeed || 3, maxMm: +s.posMaxMm || 0, widthMm: +s.posRasterMm || 0 }).catch(e => toast(errMsg(e), true)); return; }
  if (s.posMethod === 'rawbt' || (window.SunmiBridge && s.posMethod !== 'window')) { printViaRawBT(body, s.posPaper, { logo: s.posRawLogo !== 'off', src: s.posRawLogo === 'on' ? s.logo : '', logoSize: s.posLogoSize || 'm', tall: s.posText === 'tall', feed: +s.posFeed || 4, cols: +s.posCols || 0 }).catch(e => toast('Could not send the receipt to RawBT: ' + (e.message || e), true)); return; }
  const w = s.posPaper === '58' ? 58 : 80, mm = px => px * 25.4 / 96;
  document.getElementById('rcpt-print')?.remove(); document.getElementById('rcpt-style')?.remove();
  const box = document.createElement('div'); box.id = 'rcpt-print';
  box.innerHTML = body + '<div class="feed"></div>';
  const css = document.createElement('style'); css.id = 'rcpt-style'; // off screen in the app, the only thing on paper
  css.textContent = `${receiptCss(s, '#rcpt-print')}
    @media screen { #rcpt-print { position: absolute; left: -10000px; top: 0; } }`;
  document.head.appendChild(css); document.body.appendChild(box);
  setTimeout(() => {
    // the page must be exactly paper-wide and receipt-long: a default page gets shrunk to fit the roll and prints tiny
    const copies = Array.from(box.querySelectorAll('.copy')), tail = box.lastElementChild.getBoundingClientRect().height;
    const h = copies.length ? Math.max(...copies.map(el => el.getBoundingClientRect().height)) + tail : box.getBoundingClientRect().height;
    // a company can cap the receipt length (posMaxMm): a longer receipt is scaled down to fit, never below 60%
    const cap = num(s.posMaxMm), need = mm(h) + 10, zoom = cap && need > cap ? Math.max(0.6, (cap - 10) / mm(h)) : 1;
    if (zoom < 1) box.style.zoom = String(zoom);
    css.textContent += `
    @media print {
      @page { size: ${w}mm ${zoom < 1 ? cap : Math.ceil(need)}mm; margin: 2mm 3mm; }
      html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; width: auto !important; min-width: 0 !important; height: auto !important; overflow: visible !important; }
      body > *:not(#rcpt-print) { display: none !important; }
      #rcpt-print { position: static !important; }
    }`;
    const done = () => { box.remove(); css.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 60000);
  }, 300);
}
/** Shows the receipt on screen at its paper width, with a Print button. */
function previewHtml(body, s = printCfg()) {
  const w = s.posPaper === '58' ? 58 : 80;
  const m = modal(`<h2>Receipt preview <span class="muted small">${w} mm${s.posCopies > 1 ? `, ${s.posCopies} copies` : ''}</span></h2>
    <div style="background:#e9ecea;padding:10px;border-radius:6px;text-align:center"><iframe id="pvf" title="Receipt preview" style="width:calc(${w}mm + 16px);max-width:100%;height:60vh;border:1px solid #ccc;background:#fff"></iframe></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button><button class="btn primary" id="pvp">Print</button></div>`);
  $('#pvf', m.el).srcdoc = receiptDoc(body, s);
  $('#pvp', m.el).onclick = () => { m.close(); printHtml(body, s); };
}
function receiptBody(d, reprint, s, label) {
  const vr = vatReg(s), p = vr ? 5 : 0, on = k => s[k] !== false, narrow = s.posPaper === '58';
  const lines = (d.items || []).filter(l => l.description !== 'Discount');
  const k = 1 + p / 100;
  let qtyTot = 0;
  // one row per item: Rate is the price per unit including VAT, Tax the VAT on the line, Amount the line total including VAT
  const rows = lines.map(l => {
    const q = l.altQty ? l.altQty : l.qty, u = l.altQty ? l.altUnit : l.unit; qtyTot = r2(qtyTot + num(q));
    const amt = r2(num(l.amount) * k), tax = r2(amt - num(l.amount)), name = `${esc(l.description)}${u ? ` (${esc(u)})` : ''}`;
    const nums = l.foc ? `<td class="r">${r2(q)}</td><td class="r">FOC</td>${p ? '<td class="r">0.00</td>' : ''}<td class="r">FOC</td>` : `<td class="r">${r2(q)}</td><td class="r">${fmt(q ? amt / q : 0)}</td>${p ? `<td class="r">${fmt(tax)}</td>` : ''}<td class="r">${fmt(amt)}</td>`;
    return narrow ? `<tr><td colspan="${p ? 5 : 4}" class="it">${name}</td></tr><tr><td></td>${nums}</tr>` : `<tr><td class="it">${name}</td>${nums}</tr>`;
  }).join('');
  const head = `<tr><th>${narrow ? '' : 'Item'}</th><th class="r">Qty</th><th class="r">Rate</th>${p ? '<th class="r">Tax</th>' : ''}<th class="r">Amount</th></tr>`;
  return `${s.logo && on('posShowLogo') ? `<div class="c"><img src="${esc(s.logo)}" alt=""></div>` : ''}
    <div class="c b big">${esc(s.companyName || coName())}</div>${on('posShowAddress') && s.address ? `<div class="c">${esc(s.address)}</div>` : ''}${on('posShowPhone') && s.phone ? `<div class="c">Tel ${esc(s.phone)}</div>` : ''}
    ${vr && s.trn ? `<div class="c b">TRN ${esc(s.trn)}</div>` : ''}${s.posHeader ? `<div class="c">${esc(s.posHeader).replace(/\n/g, '<br>')}</div>` : ''}<hr><div class="c b big">${d.isReturn ? (vr ? 'TAX CREDIT NOTE' : 'SALES RETURN') : vr ? 'TAX INVOICE' : 'INVOICE'}</div>
    ${reprint ? '<div class="c b">COPY</div>' : label ? `<div class="c b">${label}</div>` : ''}
    <table><tr><td>Invoice#</td><td class="r">${esc(d.number)}</td></tr><tr><td>Date</td><td class="r">${fdate(d.date)} ${esc(d.time || '')}</td></tr>
    ${d.van ? `<tr><td>Van</td><td class="r">${esc(d.van)}${d.vanName ? ' ' + esc(d.vanName) : ''}</td></tr>` : ''}</table>
    ${s.posCompact ? `<div>Customer: <b>${esc(d.party || 'Cash customer')}</b></div>` : `<div style="margin-top:4px">Customer</div><div class="b">${esc(d.party || 'Cash customer')}</div>`}${d.partyTrn ? `<div>Customer TRN: ${esc(d.partyTrn)}</div>` : ''}<hr>
    <table>${head}${s.posCompact ? '' : `<tr><td colspan="${p ? 5 : 4}"><hr></td></tr>`}${rows}</table><hr>
    <table>${num(d.discount) ? `<tr><td>Discount</td><td class="r">-AED ${fmt(d.discount)}</td></tr>` : ''}
      ${p ? `<tr><td>Sub Total</td><td class="r">AED ${fmt(d.net)}</td></tr><tr><td>Standard Rate (5%)</td><td class="r">AED ${fmt(d.vat)}</td></tr>` : ''}</table>${s.posCompact ? '' : '<hr>'}
    <table><tr class="tot"><td>TOTAL</td><td class="r">AED ${fmt(d.total)}</td></tr></table>${s.posCompact ? '' : '<hr>'}
    <table><tr><td>Payment made (${esc(d.mode || 'On credit')})</td><td class="r">AED ${fmt(d.mode === 'Cash' ? d.tendered : d.total)}</td></tr>
      ${d.mode === 'Cash' && num(d.change) ? `<tr><td>Change</td><td class="r">AED ${fmt(d.change)}</td></tr>` : ''}</table>
    <div>No of Items: ${lines.length}, Total Quantity: ${qtyTot}</div><hr>
    <div class="c">${esc(s.posFooter || 'Thank you. Please visit again.').replace(/\n/g, '<br>')}</div>${on('posShowBrand') ? `<div class="c" style="font-size:.85em;margin-top:${s.posCompact ? 0 : 4}px">Made with Basix</div>` : ''}`;
}
/** Prints (or previews) a sale receipt. A new sale prints the number of copies set; a reprint prints one marked COPY. */
export function printReceipt(d, reprint, opts = {}) {
  const s = printCfg(opts.settings || st());
  const n = reprint ? 1 : Math.max(1, Math.min(3, Math.round(num(s.posCopies)) || 1));
  const names = ['CUSTOMER COPY', 'SHOP COPY', 'OFFICE COPY'];
  const body = Array.from({ length: n }, (_, i) => `<div class="copy">${receiptBody(d, reprint, s, n > 1 ? names[i] : '')}${i < n - 1 ? '<div class="feed"></div>' : ''}</div>`).join('<div class="cut"></div>');
  (opts.preview ? previewHtml : printHtml)(body, s);
}
/** A sample sale, so the printer, paper width and layout can be checked without making a real sale. */
export function testReceipt(settings, preview) {
  const s = settings || st(), vr = vatReg(s), k = vr ? 1.05 : 1;
  const items = [{ description: 'TEST ITEM ONE', qty: 2, unit: 'pcs', amount: r2(20 / k) }, { description: 'Test item two with a long name to check wrapping', qty: 1, unit: 'kg', amount: r2(15.5 / k) }];
  const total = 35.5, net = r2(total / k);
  const d = { number: 'TEST-0001', date: today(), time: new Date().toTimeString().slice(0, 5), party: 'Cash customer', mode: 'Cash', items, net, vat: r2(total - net), total, tendered: 50, change: 14.5, discount: 0 };
  printReceipt(d, false, { settings: s, preview });
}

/** This machine's printer choices, test print, and reprint of the last receipt. Open to every POS login, drivers included. */
function printerDialog() {
  const m0 = devPrint(), s = st(), last = lastReceipt();
  const sel = (k, label, opts) => `<label class="f">${label}<select data-p="${k}"><option value="">Company setting</option>${opts.map(([v, l]) => `<option value="${v}" ${m0[k] === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const m = modal(`<h2>Printer on this machine</h2>
    <p class="small muted">These choices are saved on this machine only. Leave “Company setting” to follow Settings (${s.posPaper === '58' ? '58' : '80'} mm, ${esc(s.posFont || 'normal')} text, ${Math.round(num(s.posCopies)) || 1} cop${(Math.round(num(s.posCopies)) || 1) === 1 ? 'y' : 'ies'}).</p>
    <div class="grid" style="grid-template-columns:repeat(3,1fr);gap:8px">
      ${sel('posPaper', 'Paper', [['80', '80 mm'], ['58', '58 mm']])}${sel('posFont', 'Text size', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']])}${sel('posCopies', 'Copies per sale', [['1', '1'], ['2', '2'], ['3', '3']])}</div>
    <div class="grid" style="grid-template-columns:1fr;gap:8px;margin-top:8px">${sel('posMethod', 'Print with', [['window', 'Print window (Chrome)'], ['rawbt', window.SunmiBridge ? 'Sunmi built-in printer (Basix app)' : 'Sunmi built-in printer (RawBT app)']])}</div>
    ${window.SunmiBridge ? `<p class="small" style="margin:6px 0 0">✅ Running in the Basix Sunmi app: receipts print straight to the built-in printer${window.SunmiBridge.status ? ` (printer: ${esc(String(window.SunmiBridge.status()))})` : ''}.</p>` : ''}
    <div class="grid" style="grid-template-columns:repeat(2,1fr);gap:8px;margin-top:8px">
      ${sel('posRawLogo', 'Logo on Sunmi receipt', [['on', 'Print the logo'], ['off', 'No logo']])}
      ${sel('posLogoSize', 'Logo size', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']])}
      ${sel('posText', 'Text size', [['normal', 'Normal'], ['tall', 'Tall (easier to read)']])}
      ${sel('posFeed', 'Blank lines after receipt', [['2', '2'], ['4', '4'], ['6', '6'], ['8', '8']])}
      ${sel('posCols', 'Letters per line (if lines break early)', [['24', '24'], ['28', '28'], ['32', '32 (58 mm normal)'], ['42', '42'], ['48', '48 (80 mm normal)']])}
      ${num(st().grocCounters) > 1 ? sel('posCounter', 'This machine is counter', Array.from({ length: num(st().grocCounters) }, (_, i) => [String(i + 1), `Counter ${i + 1}`])) : ''}</div>
    <p class="small muted" style="margin:6px 0 0">Sunmi built-in printer: install the <b>RawBT</b> app on this device once, open it, and set <b>Connection method</b> to the built-in (Sunmi) printer. Then choose it here and press Test print. Receipts print straight away, without the print window.</p>
    <div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn" id="tpv">Preview test receipt</button><button class="btn" id="tpp">Test print</button></div>
    <div class="row" style="margin-top:8px;flex-wrap:wrap">${last ? `<span class="small muted grow">Last receipt: ${esc(last.number)} ${fmt(last.total)}</span><button class="btn" id="lpv">Preview last</button><button class="btn" id="lpp">Reprint last</button>` : '<span class="small muted">No receipt printed on this machine yet.</span>'}</div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" data-close>Done</button></div>`);
  m.el.addEventListener('change', e => { const k = e.target.dataset.p; if (!k) return; const cur = devPrint(); if (e.target.value) cur[k] = e.target.value; else delete cur[k]; try { localStorage.setItem(devKey(), JSON.stringify(cur)); } catch (_) { /* ignore */ } });
  $('#tpv', m.el).onclick = () => testReceipt(null, true);
  $('#tpp', m.el).onclick = () => testReceipt();
  if (last) { $('#lpv', m.el).onclick = () => printReceipt(last, true, { preview: true }); $('#lpp', m.el).onclick = () => printReceipt(last, true); }
}

/* ---------------- day summary (end of day) ---------------- */
function daySummary() {
  let day = today();
  const m = modal('', { wide: false });
  const draw = () => {
    const list = E.liveDocs(S.co.docs).filter(x => x.d.type === 'sales' && x.d.pos && x.d.date === day);
    const by = {}; for (const { d } of list) { const k = d.mode || 'Credit'; by[k] = r2((by[k] || 0) + num(d.total)); }
    const tot = k => r2(list.reduce((s, x) => s + num(x.d[k]), 0));
    m.el.innerHTML = `<h2>Day summary</h2><label class="f" style="max-width:180px">Date<input type="date" id="dd" value="${day}"></label>
      <table style="margin-top:12px"><tbody><tr><td>Sales</td><td class="n">${list.length}</td></tr>
      ${MODES.map(k => `<tr><td>${k}</td><td class="n">${fmt(by[k] || 0)}</td></tr>`).join('')}
      <tr><td>Discounts given</td><td class="n">${fmt(tot('discount'))}</td></tr>
      ${pct() ? `<tr><td>Before VAT</td><td class="n">${fmt(tot('net'))}</td></tr><tr><td>VAT</td><td class="n">${fmt(tot('vat'))}</td></tr>` : ''}
      <tr class="total"><td>Total</td><td class="n">${fmt(tot('total'))}</td></tr></tbody></table>
      <p class="small muted">Cash in drawer should equal the Cash line plus your opening float.</p>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Close</button><button class="btn primary" id="dp">Print summary</button></div>`;
    $('#dd', m.el).onchange = e => { day = e.target.value || today(); draw(); };
    $('#dp', m.el).onclick = () => printHtml(`<div class="c b big">${esc(coName())}</div><div class="c b">DAY SUMMARY ${fdate(day)}</div><hr><table>
      <tr><td>Sales</td><td class="r">${list.length}</td></tr>${MODES.map(k => `<tr><td>${k}</td><td class="r">${fmt(by[k] || 0)}</td></tr>`).join('')}
      <tr><td>Discounts</td><td class="r">${fmt(tot('discount'))}</td></tr>${pct() ? `<tr><td>VAT</td><td class="r">${fmt(tot('vat'))}</td></tr>` : ''}
      <tr class="tot"><td>TOTAL</td><td class="r">${fmt(tot('total'))}</td></tr></table><hr><div class="c">Printed ${new Date().toLocaleString()} by ${esc(S.user.email)}</div>`);
  };
  draw();
}

function printVanSummary(x) {
  const MODES2 = ['Cash', 'Card', 'Bank transfer', 'Credit'];
  printHtml(`<div class="c b big">${esc(coName())}</div><div class="c b">VAN ${esc(x.van.code)} DAY SUMMARY</div><div class="c">${fdate(x.day)}${x.van.name ? ' | ' + esc(x.van.name) : ''}</div><hr><table>
    <tr><td>Sales</td><td class="r">${x.live.length}</td></tr>${MODES2.map(k => `<tr><td>${k}</td><td class="r">${fmt(x.by[k] || 0)}</td></tr>`).join('')}
    ${vatReg() ? `<tr><td>VAT</td><td class="r">${fmt(x.vat)}</td></tr>` : ''}<tr class="tot"><td>TOTAL</td><td class="r">${fmt(x.total)}</td></tr>
    <tr class="tot"><td>CASH TO HAND OVER</td><td class="r">${fmt(x.by.Cash || 0)}</td></tr></table><hr>
    <div>First no. ${esc((x.live[0] || { data: {} }).data.number || '')}</div><div>Last no. ${esc((x.live[x.live.length - 1] || { data: {} }).data.number || '')}</div>
    <div style="margin-top:14px">Driver sign: ____________</div><div style="margin-top:10px">Received by: ____________</div><hr><div class="c">Printed ${new Date().toLocaleString()} by ${esc(S.user.email)}</div>`);
}

/* ---------- "Print to Sunmi": a 58 mm slip of a sales invoice, receipt or payment voucher, sent to the built-in
   printer through RawBT (or the Basix Sunmi app). Shown only for companies with Settings → POS → sunmiSlip on. ---------- */
export const sunmiSlipOn = () => !!st().sunmiSlip;
export const SLIP_TYPES = ['sales', 'receipt', 'payment'];
function slipHead(s) {
  const vr = vatReg(s), on = k => s[k] !== false;
  return `${s.logo && on('posShowLogo') ? `<div class="c"><img src="${esc(s.logo)}" alt=""></div>` : ''}
    <div class="c b big">${esc(s.companyName || coName())}</div>${on('posShowAddress') && s.address ? `<div class="c">${esc(s.address)}</div>` : ''}${on('posShowPhone') && s.phone ? `<div class="c">Tel ${esc(s.phone)}</div>` : ''}
    ${vr && s.trn ? `<div class="c b">TRN ${esc(s.trn)}</div>` : ''}<hr>`;
}
function voucherSlip(d, s) {
  const rec = d.type === 'receipt', al = (d.allocations || []).filter(a => num(a.amount));
  const row = (a, b) => b ? `<tr><td>${a}</td><td class="r">${b}</td></tr>` : '';
  return `${slipHead(s)}<div class="c b big">${rec ? 'RECEIPT VOUCHER' : 'PAYMENT VOUCHER'}</div>
    <table>${row('Voucher#', esc(d.number))}${row('Date', fdate(d.date))}${row('Mode', esc(d.mode || ''))}${row('Ref', esc(d.refNo || d.reference || ''))}${d.cheque && d.cheque.no ? row('Cheque#', esc(d.cheque.no)) : ''}</table>
    <div style="margin-top:4px">${rec ? 'Received from' : 'Paid to'}</div><div class="b">${esc(d.party || d.account || '-')}</div>${!rec && d.party && d.account ? `<div>For: ${esc(d.account)}</div>` : ''}${num(d.vat) ? `<div>Net ${fmt(d.net)} + VAT ${fmt(d.vat)}</div>` : ''}<hr>
    ${al.length ? `<table><tr><th>Against</th><th class="r">AED</th></tr>${al.map(a => `<tr><td>${esc(a.number || '')}</td><td class="r">${fmt(a.amount)}</td></tr>`).join('')}</table><hr>` : ''}
    <table><tr class="tot"><td>AMOUNT</td><td class="r">AED ${fmt(d.total)}</td></tr></table>
    <div>${esc(E.amountInWords ? E.amountInWords(num(d.total)) : '')}</div>
    ${d.description ? `<div>${esc(d.description)}</div>` : ''}${d.collectedBy ? `<div>${rec ? 'Collected by' : 'Paid by'}: ${esc(d.collectedBy)}</div>` : ''}<hr>
    <div class="feed"></div><div>${rec ? 'Received by' : 'Receiver sign'}: ____________</div>`;
}
function salesSlip(d, s) {
  const vr = vatReg(s), lines = (d.items || []).filter(l => l.description !== 'Discount' && (num(l.amount) || l.description));
  const two = (a, b, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td>${a}</td><td class="r">${b}</td></tr>`;
  const rows = lines.map(l => { const q = num(l.altQty || l.qty) || 1, u = l.altQty ? l.altUnit : l.unit;
    return `<div class="b">${esc(l.description || l.item || '')}</div><table>${l.foc ? two(`${r2(q)}${u ? ' ' + esc(u) : ''} free of charge`, 'FOC') : two(`${r2(q)}${u ? ' ' + esc(u) : ''} x ${fmt(num(l.amount) / q)}`, fmt(l.amount))}</table>`; }).join('');
  return `${slipHead(s)}<div class="c b big">${d.isReturn ? (vr ? 'TAX CREDIT NOTE' : 'CREDIT NOTE') : vr ? 'TAX INVOICE' : 'INVOICE'}</div>
    <table>${two('Invoice#', esc(d.number))}${two('Date', fdate(d.date))}${d.lpoNo ? two('LPO', esc(d.lpoNo)) : ''}</table>
    <div style="margin-top:4px">Customer</div><div class="b">${esc(d.party || 'Cash customer')}</div>${d.partyTrn ? `<div>TRN: ${esc(d.partyTrn)}</div>` : ''}<hr>
    ${rows}<hr>
    <table>${num(d.discount) ? two('Discount', '-' + fmt(d.discount)) : ''}${vr ? two('Taxable amount', fmt(d.net)) + two('VAT 5%', fmt(d.vat)) : ''}</table>
    <table>${two('TOTAL AED', fmt(d.total), 'tot')}</table>
    <div>${esc(E.amountInWords ? E.amountInWords(num(d.total)) : '')}</div><hr>
    <table>${d.mode ? two(`Paid (${esc(d.mode)})`, fmt(d.total)) : two('Amount due', fmt(d.total)) + (d.dueDate ? two('Due date', fdate(d.dueDate)) : '')}</table>
    ${d.notes ? `<div>${esc(d.notes)}</div>` : ''}<hr><div class="feed"></div><div>Received by: ____________</div>`;
}
/** prints one entry as a slip on the Sunmi printer. Paper: the POS paper setting (this machine, else the company), else 58 mm. */
export function printSlip(d) {
  const c = printCfg(), m = devPrint();
  const s = { ...c, posMethod: 'rawbt', posPaper: c.posPaper === '80' ? '80' : '58' };
  const body = d.type === 'sales' ? salesSlip(d, s) : voucherSlip(d, s);
  printHtml(body, s);
}
