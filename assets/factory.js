// Basix factory: daily production → factory store → van load → sold / returned / written off.
// production and wastage are entries in the company's books (stock only, no ledger posting);
// van loads and returns come from the van load sheets.
import { S, sb, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, modal, confirmBox, ctx, st, coName, saveDoc, patchDoc } from './core.js';
import { periodBar, bindPeriod, inPeriod, go, base } from './ui.js';
import { vansOf, posPath, receiptsFor } from './vans.js';

const { num, r2, clean } = E;
export const productionOn = (s = st()) => !!s.productionOn || !!s.vanMode;
export const products = () => ctx().items.filter(i => i.d.kind !== 'packing').sort((a, b) => a.d.name.localeCompare(b.d.name));
export const packingItems = () => ctx().items.filter(i => i.d.kind === 'packing').sort((a, b) => a.d.name.localeCompare(b.d.name));
const dayBefore = iso => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

/* ---------------- data ---------------- */
let loadCache = { key: '', at: 0, rows: [] };
async function allLoadSheets() {
  if (loadCache.key === S.co.key && Date.now() - loadCache.at < 30000) return loadCache.rows;
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('docs').select('id,data').eq('register_key', S.co.key).eq('path', posPath()).eq('data->>type', 'vanload').range(from, from + 999);
    if (error) throw error;
    rows.push(...data); if (data.length < 1000) break;
  }
  loadCache = { key: S.co.key, at: Date.now(), rows };
  return rows;
}
/** Factory store per product up to and including `upto`, split into the day's movements. */
export async function storeOn(date) {
  const loads = await allLoadSheets(), docs = E.liveDocs(S.co.docs), items = ctx().items;
  const res = new Map(items.map(i => [i.id, { item: i, open: num(i.d.openQty), produced: 0, loaded: 0, returned: 0, wasted: 0, sold: 0, used: 0 }]));
  const add = (id, k, q, dt) => { const r = res.get(id); if (!r) return; if (dt < date) r.open += (k === 'produced' || k === 'returned' ? q : -q); else if (dt === date) r[k] += q; };
  for (const { d } of docs) {
    const dt = d.date || ''; if (dt > date) continue;
    if (d.type === 'production') { for (const l of d.lines || []) add(l.itemId, 'produced', num(l.qty), dt); for (const p of d.packing || []) add(p.itemId, 'used', num(p.qty), dt); }
    else if (d.type === 'wastage' && (d.location || 'STORE') === 'STORE') for (const l of d.lines || []) add(l.itemId, 'wasted', num(l.qty), dt);
    else if (d.type === 'sales' && !d.van) for (const l of d.items || []) { const it = E.matchItem(l, items); if (it) add(it.id, 'sold', num(l.qty), dt); }
    else if (d.type === 'purchase') for (const l of d.items || []) { const it = E.matchItem(l, items); if (it) add(it.id, 'produced', num(l.qty), dt); }
  }
  for (const { data: d } of loads) {
    const dt = d.date || ''; if (dt > date) continue;
    for (const l of d.lines || []) { add(l.itemId, 'loaded', num(l.loaded), dt); add(l.itemId, 'returned', num(l.returned), dt); }
  }
  for (const r of res.values()) r.close = r2(r.open + r.produced - r.loaded + r.returned - r.wasted - r.sold - r.used);
  return res;
}

/* ---------------- production ---------------- */
let pDate = null;
export async function renderProduction(main) {
  pDate = pDate || today();
  const id = `pr_${pDate}`, x = S.co.byId.get(id), lines = new Map(((x && x.d.lines) || []).map(l => [l.itemId, l.qty]));
  const prods = products(), b = base();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Production</h1><p>Bags produced and packed today go into the factory store. Vans are then loaded from the store on the <a data-link href="${b}/van-load">load sheet</a>.</p></div>
    <div class="row"><a class="btn" data-link href="${b}/reports/daily-stock">Daily stock</a><a class="btn" data-link href="${b}/wastage">Wastage</a></div></div>
    <div class="period"><label class="f">Date<input type="date" id="pd" value="${pDate}"></label></div><div id="pt"><p class="muted">Loading…</p></div>`;
  $('#pd', main).onchange = e => { pDate = e.target.value || today(); renderProduction(main); };
  if (!prods.length) { $('#pt', main).innerHTML = `<div class="note warn">No products yet. Add them under <a data-link href="${b}/items">Items and stock</a> (kind: Product).</div>`; return; }
  let store; try { store = await storeOn(pDate); } catch (e) { $('#pt', main).innerHTML = `<div class="note err">${esc(errMsg(e))}</div>`; return; }
  const packOf = it => it.d.packingItemId && num(it.d.packingPerUnit) > 0 ? S.co.byId.get(it.d.packingItemId) : null;
  $('#pt', main).innerHTML = `<div class="tablewrap"><table><thead><tr><th>Product</th><th class="n">Store at start of day</th><th class="n" style="width:150px">Produced today</th><th>Packing used</th><th class="n">Store now</th></tr></thead><tbody>
    ${prods.map(it => { const r = store.get(it.id) || { open: 0, close: 0, produced: 0 }, q = lines.get(it.id), pk = packOf(it);
      return `<tr data-item="${it.id}"><td><b>${esc(it.d.name)}</b> <span class="muted small">${esc(it.d.unit || '')}</span></td><td class="n">${r2(r.open)}</td>
        <td><input type="number" step="any" min="0" inputmode="decimal" data-q value="${q ?? ''}" placeholder="0"></td>
        <td class="small" data-pk>${pk ? `${r2(num(q) * num(it.d.packingPerUnit))} ${esc(pk.d.name)}` : '<span class="muted">not tracked</span>'}</td><td class="n" data-close>${r2(r.close)}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${x ? `<p class="small muted">Saved by ${esc(((x.d.edits || []).slice(-1)[0] || {}).by || '')}. Changing it later updates the store and stock.</p>` : ''}
    <div class="formbar"><button class="btn primary" id="psave">Save production</button></div>
    <h2>Recent production</h2>${recentProduction()}`;
  const tb = $('#pt tbody', main);
  tb.oninput = e => { const tr = e.target.closest('tr'), it = S.co.byId.get(tr.dataset.item), r = store.get(it.id) || { close: 0 }, q = num(e.target.value), before = num(lines.get(it.id));
    $('[data-close]', tr).textContent = r2(r.close - before + q); const pk = packOf(it); if (pk) $('[data-pk]', tr).textContent = `${r2(q * num(it.d.packingPerUnit))} ${pk.d.name}`; S.dirty = true; };
  $('#psave', main).onclick = async () => {
    const ls = $$('tr[data-item]', main).map(tr => ({ itemId: tr.dataset.item, name: S.co.byId.get(tr.dataset.item).d.name, qty: num($('[data-q]', tr).value) })).filter(l => l.qty > 0);
    const packing = new Map();
    for (const l of ls) { const it = S.co.byId.get(l.itemId), pk = packOf(it); if (pk) packing.set(pk.id, r2((packing.get(pk.id) || 0) + l.qty * num(it.d.packingPerUnit))); }
    if (!ls.length && !x) return toast('Enter at least one quantity.', true);
    const short = [...packing].map(([pid, q]) => { const r = store.get(pid); return r && r.close + num((x && (x.d.packing || []).find(p => p.itemId === pid) || {}).qty) - q < 0 ? S.co.byId.get(pid).d.name : null; }).filter(Boolean);
    if (short.length && !(await confirmBox(`Not enough ${esc(short.join(', '))} in stock for this production. Save anyway? (Enter a purchase of packing bags to correct it.)`, 'Save anyway'))) return;
    const d = { type: 'production', date: pDate, number: 'PRD-' + pDate.replace(/-/g, ''), lines: ls, packing: [...packing].map(([itemId, qty]) => ({ itemId, name: S.co.byId.get(itemId).d.name, qty })), description: `Production ${fdate(pDate)}`, reviewed: !!S.admin };
    try { await saveDoc(id, d, x ? x.version : null); S.dirty = false; loadCache.at = 0; toast('Production saved'); renderProduction(main); } catch (e) { toast(errMsg(e), true); }
  };
}
function recentProduction() {
  const list = E.liveDocs(S.co.docs).filter(x => x.d.type === 'production').sort((a, b) => b.d.date.localeCompare(a.d.date)).slice(0, 14);
  if (!list.length) return '<p class="muted">None yet.</p>';
  const prods = products();
  return `<div class="tablewrap"><table><thead><tr><th>Date</th>${prods.map(p => `<th class="n">${esc(p.d.name)}</th>`).join('')}</tr></thead><tbody>
    ${list.map(x => `<tr class="click" data-pdate="${x.d.date}"><td>${fdate(x.d.date)}</td>${prods.map(p => `<td class="n">${r2(num(((x.d.lines || []).find(l => l.itemId === p.id) || {}).qty)) || ''}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>`;
}
document.addEventListener('click', e => { const tr = e.target.closest('tr[data-pdate]'); if (tr) { pDate = tr.dataset.pdate; const m = $('#main'); if (m) renderProduction(m); } });

/* ---------------- wastage ---------------- */
export const REASONS = ['Melted', 'Damaged', 'Missing', 'Expired', 'Other'];
export function renderWastage(main) {
  const P = S.period, b = base(), vans = vansOf();
  const list = E.liveDocs(S.co.docs).filter(x => x.d.type === 'wastage' && inPeriod(x.d.date, P)).sort((a, b2) => (b2.d.date || '').localeCompare(a.d.date || ''));
  const prods = ctx().items.slice().sort((a, b2) => a.d.name.localeCompare(b2.d.name));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Wastage</h1><p>Melted, damaged or missing stock, from the factory store or a van. It lowers stock and shows as a cost in Profit &amp; Loss through stock value.</p></div>
    <div class="row"><button class="btn primary" id="nw">Write off stock</button>${vans.length ? `<a class="btn" data-link href="${b}/vans">Van shortages</a>` : ''}</div></div>
    ${periodBar()}
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>From</th><th>Item</th><th class="n">Qty</th><th>Reason</th><th class="n">Cost</th><th></th></tr></thead><tbody>
    ${list.flatMap(x => (x.d.lines || []).map(l => `<tr><td>${fdate(x.d.date)}</td><td>${esc(x.d.location === 'STORE' || !x.d.location ? 'Factory store' : 'Van ' + x.d.location)}</td><td>${esc(l.name || (S.co.byId.get(l.itemId) || { d: {} }).d.name || '')}</td><td class="n">${r2(num(l.qty))}</td><td>${esc(l.reason || x.d.reason || '')}</td><td class="n">${fmt(r2(num(l.qty) * num((S.co.byId.get(l.itemId) || { d: {} }).d.costRate)))}</td><td><button class="btn sm ghost" data-del="${x.id}">Delete</button></td></tr>`)).join('') || '<tr><td colspan="7" class="muted">No wastage in this period.</td></tr>'}
    </tbody></table></div>`;
  bindPeriod(main, () => renderWastage(main));
  $$('[data-del]', main).forEach(btn => btn.onclick = async () => { if (!(await confirmBox('Delete this write-off? The stock comes back.', 'Delete', true))) return; try { await patchDoc(btn.dataset.del, { deleted: true }); renderWastage(main); } catch (e) { toast(errMsg(e), true); } });
  $('#nw', main).onclick = () => {
    const m = modal(`<h2>Write off stock</h2><div class="grid">
      <label class="f">Date<input type="date" id="wd" value="${today()}"></label>
      <label class="f">From<select id="wl"><option value="STORE">Factory store</option>${vans.map(v => `<option value="${v.code}">Van ${esc(v.code)}${v.name ? ' (' + esc(v.name) + ')' : ''}</option>`).join('')}</select></label>
      <label class="f wide">Item<select id="wi">${prods.map(i => `<option value="${i.id}">${esc(i.d.name)}</option>`).join('')}</select></label>
      <label class="f">Quantity<input type="number" step="any" min="0" id="wq" inputmode="decimal"></label>
      <label class="f">Reason<select id="wr">${REASONS.map(r => `<option>${r}</option>`).join('')}</select></label>
      <label class="f full">Note<input id="wn"></label></div>
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="wok">Write off</button></div>`);
    $('#wok', m.el).onclick = async () => {
      const q = num($('#wq', m.el).value), it = S.co.byId.get($('#wi', m.el).value); if (!(q > 0) || !it) return toast('Enter the quantity.', true);
      const d = { type: 'wastage', date: $('#wd', m.el).value || today(), location: $('#wl', m.el).value, lines: [{ itemId: it.id, name: it.d.name, qty: q, reason: $('#wr', m.el).value }], description: clean($('#wn', m.el).value), reviewed: !!S.admin };
      try { await saveDoc('ws_' + newId(), d, null); m.close(); toast('Written off'); renderWastage(main); } catch (e) { toast(errMsg(e), true); }
    };
  };
}

/** One-click write-off of van shortages for a day (idempotent: one entry per van per day). */
export async function writeOffShortages(date, perVan) {
  let n = 0;
  for (const { code, lines } of perVan) {
    const id = `wv_${date}_${code}`, x = S.co.byId.get(id), ls = lines.filter(l => l.qty > 0);
    if (!ls.length && !x) continue;
    await saveDoc(id, { type: 'wastage', date, location: code, lines: ls, description: `Van ${code} shortage ${fdate(date)} (loaded − sold − returned)`, reviewed: true }, x ? x.version : null);
    n++;
  }
  return n;
}

/* ---------------- daily stock report ---------------- */
let dDate = null;
export async function renderDailyStock(main) {
  dDate = dDate || today();
  const b = base(), vans = vansOf(), prods = products();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Daily stock</h1><p>${esc(coName())}: factory store and every van for one day.</p></div>
    <div class="row"><button class="btn" onclick="window.print()">Print</button><a class="btn" data-link href="${b}/production">Production</a></div></div>
    <div class="period"><label class="f">Date<input type="date" id="dd" value="${dDate}"></label></div><div id="ds"><p class="muted">Loading…</p></div>`;
  $('#dd', main).onchange = e => { dDate = e.target.value || today(); renderDailyStock(main); };
  let store, loads, recs;
  try { [store, loads, recs] = await Promise.all([storeOn(dDate), allLoadSheets(), vans.length ? receiptsFor(dDate) : []]); }
  catch (e) { $('#ds', main).innerHTML = `<div class="note err">${esc(errMsg(e))}</div>`; return; }
  const dayLoads = loads.filter(l => l.data.date === dDate);
  const vanWaste = E.liveDocs(S.co.docs).filter(x => x.d.type === 'wastage' && x.d.date === dDate && x.d.location && x.d.location !== 'STORE');
  const cell = v => v ? r2(v) : '';
  let html = `<h2>Factory store</h2><div class="tablewrap"><table><thead><tr><th>Product</th><th class="n">Opening</th><th class="n">Produced</th><th class="n">Loaded to vans</th><th class="n">Returned</th><th class="n">Sold at counter</th><th class="n">Wasted</th><th class="n">Closing</th></tr></thead><tbody>
    ${prods.map(it => { const r = store.get(it.id); return `<tr><td>${esc(it.d.name)}</td><td class="n">${r2(r.open)}</td><td class="n">${cell(r.produced)}</td><td class="n">${cell(r.loaded)}</td><td class="n">${cell(r.returned)}</td><td class="n">${cell(r.sold)}</td><td class="n">${cell(r.wasted)}</td><td class="n ${r.close < 0 ? 'neg' : ''}"><b>${r2(r.close)}</b></td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No products yet.</td></tr>'}
    </tbody></table></div>`;
  const pack = packingItems();
  if (pack.length) html += `<h3>Packing materials</h3><div class="tablewrap"><table><thead><tr><th>Item</th><th class="n">Opening</th><th class="n">Bought</th><th class="n">Used in production</th><th class="n">Wasted</th><th class="n">Closing</th></tr></thead><tbody>
    ${pack.map(it => { const r = store.get(it.id); return `<tr><td>${esc(it.d.name)}</td><td class="n">${r2(r.open)}</td><td class="n">${cell(r.produced)}</td><td class="n">${cell(r.used)}</td><td class="n">${cell(r.wasted)}</td><td class="n ${r.close < 0 ? 'neg' : ''}"><b>${r2(r.close)}</b></td></tr>`; }).join('')}</tbody></table></div>`;
  if (vans.length) {
    const rows = [];
    for (const v of vans) for (const it of prods) {
      const ld = dayLoads.find(l => l.data.van === v.code), ln = ld && (ld.data.lines || []).find(l => l.itemId === it.id);
      const sold = r2(recs.filter(r => r.data.van === v.code && !r.data.void).reduce((t, r) => t + (r.data.items || []).filter(l => l.itemId === it.id).reduce((u, l) => u + num(l.qty), 0), 0));
      const loaded = num(ln && ln.loaded), returned = num(ln && ln.returned);
      const written = r2(vanWaste.filter(x => x.d.location === v.code).reduce((t, x) => t + (x.d.lines || []).filter(l => l.itemId === it.id).reduce((u, l) => u + num(l.qty), 0), 0));
      if (!loaded && !sold && !returned && !written) continue;
      const short = r2(loaded - sold - returned);
      rows.push(`<tr><td><b>${esc(v.code)}</b> ${esc(v.name || '')}</td><td>${esc(it.d.name)}</td><td class="n">${cell(loaded)}</td><td class="n">${cell(sold)}</td><td class="n">${cell(returned)}</td><td class="n ${short > 0 ? 'neg' : ''}">${cell(short)}</td><td class="n">${cell(written)}</td><td>${short > 0 && Math.abs(written - short) > 0.004 ? '<span class="badge amber">not written off</span>' : short > 0 ? '<span class="badge green">written off</span>' : ''}</td></tr>`);
    }
    html += `<h2>Vans</h2><div class="tablewrap"><table><thead><tr><th>Van</th><th>Product</th><th class="n">Loaded</th><th class="n">Sold</th><th class="n">Returned</th><th class="n">Short</th><th class="n">Written off</th><th></th></tr></thead><tbody>
      ${rows.join('') || '<tr><td colspan="8" class="muted">No van movements on this day.</td></tr>'}</tbody></table></div>
      <p class="small muted">Short = loaded − sold − returned. Write shortages off on <a data-link href="${b}/vans">Van sales</a> with “Write off shortages”. Sold includes sales still uploading from vans.</p>`;
  }
  $('#ds', main).innerHTML = html;
}


/* ---------------- store register (factory store, any period) ---------------- */
let srFrom = null, srTo = null;
export async function renderStoreRegister(main) {
  const t = today(); srTo = srTo || t; srFrom = srFrom || t.slice(0, 8) + '01';
  if (srFrom > srTo) srFrom = srTo;
  const b = base(), prods = products();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Store register</h1><p>${esc(coName())}: factory store stock – produced, loaded to vans, returned, wasted and available.</p></div>
    <div class="row"><button class="btn" onclick="window.print()">Print</button><a class="btn" data-link href="${b}/van-load">Van load sheet</a><a class="btn" data-link href="${b}/reports/daily-stock">Daily stock</a></div></div>
    <div class="period"><label class="f">From<input type="date" id="srf" value="${srFrom}"></label><label class="f">To<input type="date" id="srt" value="${srTo}"></label></div>
    <div id="sr"><p class="muted">Loading…</p></div>`;
  $('#srf', main).onchange = e => { srFrom = e.target.value || srFrom; renderStoreRegister(main); };
  $('#srt', main).onchange = e => { srTo = e.target.value || srTo; renderStoreRegister(main); };
  let loads;
  try { loads = await allLoadSheets(); } catch (e) { $('#sr', main).innerHTML = `<div class="note err">${esc(errMsg(e))}</div>`; return; }
  const docs = E.liveDocs(S.co.docs), items = ctx().items;
  const K = ['produced', 'received', 'loaded', 'returned', 'wasted', 'vanWasted', 'sold'];
  const sign = { produced: 1, received: 1, returned: 1, loaded: -1, wasted: -1, sold: -1, vanWasted: 0 };
  const blank = () => Object.fromEntries(K.map(k => [k, 0]));
  const sum = new Map(prods.map(i => [i.id, Object.assign({ open: num(i.d.openQty) }, blank())]));
  const days = new Map();
  const add = (id, k, q, dt) => {
    const r = sum.get(id); if (!r || !q || !dt || dt > srTo) return;
    if (dt < srFrom) { r.open += sign[k] * q; return; }
    r[k] += q;
    if (!days.has(dt)) days.set(dt, new Map());
    const m = days.get(dt); if (!m.has(id)) m.set(id, blank());
    m.get(id)[k] += q;
  };
  for (const { d } of docs) {
    const dt = d.date || '';
    if (d.type === 'production') for (const l of d.lines || []) add(l.itemId, 'produced', num(l.qty), dt);
    else if (d.type === 'wastage') for (const l of d.lines || []) add(l.itemId, (d.location || 'STORE') === 'STORE' ? 'wasted' : 'vanWasted', num(l.qty), dt);
    else if (d.type === 'sales' && !d.van) for (const l of d.items || []) { const it = E.matchItem(l, items); if (it) add(it.id, 'sold', num(l.qty), dt); }
    else if (d.type === 'purchase') for (const l of d.items || []) { const it = E.matchItem(l, items); if (it) add(it.id, 'received', num(l.qty), dt); }
  }
  for (const { data: d } of loads) for (const l of d.lines || []) { add(l.itemId, 'loaded', num(l.loaded), d.date || ''); add(l.itemId, 'returned', num(l.returned), d.date || ''); }
  const closeOf = (o, r) => r2(o + r.produced + r.received - r.loaded + r.returned - r.wasted - r.sold);
  const c = v => v ? r2(v) : '';
  const tot = blank(); let totOpen = 0, totClose = 0;
  for (const r of sum.values()) { K.forEach(k => tot[k] += r[k]); totOpen += r.open; totClose += closeOf(r.open, r); }
  const fig = (v, l, cls = '') => `<div class="fig"><div class="v ${cls}">${r2(v)}</div><div class="l">${l}</div></div>`;
  let html = `<div class="figs">${fig(totClose, 'Available in store now', totClose < 0 ? 'neg' : '')}${fig(tot.produced, 'Produced')}${fig(tot.loaded, 'Loaded to vans')}${fig(tot.returned, 'Returned from vans')}${fig(tot.wasted, 'Store wastage')}${fig(tot.vanWasted, 'Van wastage')}</div>
  <h2>Summary ${fdate(srFrom)} to ${fdate(srTo)}</h2>
  <div class="tablewrap"><table><thead><tr><th>Product</th><th class="n">Opening</th><th class="n">Produced</th><th class="n">Purchased</th><th class="n">Loaded to vans</th><th class="n">Returned</th><th class="n">Store wastage</th><th class="n">Counter sales</th><th class="n">Closing (available)</th><th class="n">Van wastage</th></tr></thead><tbody>
  ${prods.map(it => { const r = sum.get(it.id), cl = closeOf(r.open, r); return `<tr><td>${esc(it.d.name)}${it.d.unit ? ` <span class="muted small">${esc(it.d.unit)}</span>` : ''}</td><td class="n">${r2(r.open)}</td><td class="n">${c(r.produced)}</td><td class="n">${c(r.received)}</td><td class="n">${c(r.loaded)}</td><td class="n">${c(r.returned)}</td><td class="n">${c(r.wasted)}</td><td class="n">${c(r.sold)}</td><td class="n ${cl < 0 ? 'neg' : ''}"><b>${r2(cl)}</b></td><td class="n">${c(r.vanWasted)}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">No products yet.</td></tr>'}
  ${prods.length > 1 ? `<tr class="tot"><td><b>Total</b></td><td class="n"><b>${r2(totOpen)}</b></td>${['produced', 'received', 'loaded', 'returned', 'wasted', 'sold'].map(k => `<td class="n"><b>${c(tot[k])}</b></td>`).join('')}<td class="n"><b>${r2(totClose)}</b></td><td class="n"><b>${c(tot.vanWasted)}</b></td></tr>` : ''}
  </tbody></table></div>`;
  const dates = [...days.keys()].sort();
  const run = new Map(prods.map(i => [i.id, sum.get(i.id).open]));
  const rows = [];
  for (const dt of dates) for (const it of prods) {
    const m = days.get(dt).get(it.id); if (!m) continue;
    const o = run.get(it.id), cl = closeOf(o, m); run.set(it.id, cl);
    rows.push(`<tr><td>${fdate(dt)}</td><td>${esc(it.d.name)}</td><td class="n">${r2(o)}</td><td class="n">${c(m.produced + m.received)}</td><td class="n">${c(m.loaded)}</td><td class="n">${c(m.returned)}</td><td class="n">${c(m.wasted)}</td><td class="n">${c(m.sold)}</td><td class="n ${cl < 0 ? 'neg' : ''}"><b>${r2(cl)}</b></td><td class="n">${c(m.vanWasted)}</td></tr>`);
  }
  html += `<h2>Day by day</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Product</th><th class="n">Opening</th><th class="n">Produced / purchased</th><th class="n">Loaded</th><th class="n">Returned</th><th class="n">Store wastage</th><th class="n">Counter sales</th><th class="n">Closing</th><th class="n">Van wastage</th></tr></thead><tbody>
  ${rows.join('') || '<tr><td colspan="10" class="muted">No store movements in this period.</td></tr>'}</tbody></table></div>
  <p class="small muted">Closing = opening + produced + purchased − loaded to vans + returned − store wastage − counter sales. Van wastage is stock written off in the vans (melted, damaged or missing); it is shown for reference and does not change the store balance. Loaded and returned come from the van load sheets.</p>`;
  $('#sr', main).innerHTML = html;
}
