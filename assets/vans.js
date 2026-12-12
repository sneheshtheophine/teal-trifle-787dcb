// Basix Van sales: many POS machines (one per van) for one company.
// Every customer receipt is kept in full under <company>/pos (type 'vanreceipt').
// The office posts one summary sales entry per van, per day and payment type to the books;
// credit sales are posted one by one to each customer's ledger.
import { S, sb, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, modal, confirmBox, ctx, st, vatReg, coName, dataPath, insertMany, saveDoc, saveSettings, nextNumber, isNetErr } from './core.js';
import { go, base } from './ui.js';
import { storeOn, writeOffShortages } from './factory.js';

const { num, r2, keyOf, clean } = E;
const r6 = n => Math.round(n * 1e6) / 1e6;

export const VAN_FIELDS = [['name', 'Plate number'], ['model', 'Make and model'], ['year', 'Year'], ['driver', 'Driver name'], ['driverPhone', 'Driver phone'], ['salik', 'Salik tag'], ['cash', 'Cash ledger'], ['notes', 'Notes']];
export const vansOf = (s = st()) => (s.vans || []).filter(v => v && clean(v.code)).map(v => ({ ...v, code: clean(v.code).toUpperCase(), name: clean(v.name), email: clean(v.email).toLowerCase(), cash: clean(v.cash) }));
export const vanMode = () => !!st().vanMode && vansOf().length > 0;
export const posPath = () => `${dataPath()}/pos`;
export const vanCash = v => v.cash || `Cash - ${v.code}`;
export const vanLabel = v => [v.code, v.name].filter(Boolean).join(' | ');
/** Van linked to the signed-in login (drivers). Staff of the firm are never drivers. */
export const driverVan = (s = st()) => (S.co && S.co.vanCode) ? (vansOf(s).find(v => v.code === S.co.vanCode) || { code: S.co.vanCode, name: '', email: '', cash: '' }) : null;
const devKey = () => `ezb.van.${S.co.key}`;
/** null = office counter, undefined = machine not set up yet */
export function currentVan() {
  const d = driverVan(); if (d) return d;
  let c = null; try { c = localStorage.getItem(devKey()); } catch (_) { /* ignore */ }
  if (c === 'none') return null;
  return vansOf().find(v => v.code === c);
}
export const setDeviceVan = code => { try { localStorage.setItem(devKey(), code); } catch (_) { /* ignore */ } };

/* ---------------- numbering per van (works offline) ---------------- */
const seqKey = code => `ezb.vanseq.${S.co.key}.${code}`;
const getSeq = code => { try { return parseInt(localStorage.getItem(seqKey(code)) || '0', 10) || 0; } catch (_) { return 0; } };
export const vanPeek = code => { const n = getSeq(code) + 1; return { seq: n, number: `${code}-${String(n).padStart(6, '0')}` }; };
export const vanCommit = (code, seq) => { if (seq > getSeq(code)) try { localStorage.setItem(seqKey(code), String(seq)); } catch (_) { /* ignore */ } };

/* ---------------- offline queue ---------------- */
const qKey = () => `ezb.vanq.${S.co.key}`;
export const queued = () => { try { return JSON.parse(localStorage.getItem(qKey()) || '[]'); } catch (_) { return []; } };
const setQ = q => { try { localStorage.setItem(qKey(), JSON.stringify(q)); } catch (_) { toast('This machine’s storage is full. Connect to the internet now so sales can upload.', true); } };
const jKey = () => `ezb.vanj.${S.co.key}`;
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
export const journal = () => { try { return JSON.parse(localStorage.getItem(jKey()) || '[]'); } catch (_) { return []; } };
function putJournal(row) {
  const cut = daysAgo(7), qids = new Set(queued().map(r => r.id));
  const j = journal().filter(r => r.id !== row.id && ((r.data.date || '') >= cut || qids.has(r.id)));   // never drop what is not uploaded
  j.push(row);
  try { localStorage.setItem(jKey(), JSON.stringify(j)); } catch (_) { toast('This machine’s storage is full. Connect to the internet now so sales can upload.', true); }
}
/** Rough share of browser storage used by van data (localStorage is about 5 MB). */
export const storageUsed = () => { try { return ((localStorage.getItem(jKey()) || '').length + (localStorage.getItem(qKey()) || '').length) * 2 / 5e6; } catch (_) { return 0; } };
function mergeLocal(rows, type, date, code) {
  const map = new Map(rows.map(r => [r.id, r])), q = new Set(queued().map(r => r.id));
  for (const r of journal()) {
    if (r.data.type !== type || r.data.date !== date || (code && r.data.van !== code)) continue;
    const cur = map.get(r.id);
    if (!cur || (r.data.updatedAt || '') > (cur.data.updatedAt || '')) map.set(r.id, { id: r.id, data: r.data, pending: q.has(r.id) });
    else if (q.has(r.id)) cur.pending = true;
  }
  return [...map.values()];
}
export async function saveVanRow(id, data) {
  const row = { register_key: S.co.key, path: posPath(), id, data };
  putJournal(row);
  try {
    const { error } = await sb.from('docs').upsert(row, { onConflict: 'register_key,path,id' });
    if (error) throw error;
    return { queued: false };
  } catch (e) {
    if (isNetErr(e)) { setQ([...queued().filter(r => r.id !== id), row]); return { queued: true }; }
    throw e;
  }
}
let flushing = false;
export async function flushQueue() {
  if (flushing || !navigator.onLine) return 0;
  flushing = true; let done = 0;
  try {
    for (const row of queued()) {
      const { error } = await sb.from('docs').upsert(row, { onConflict: 'register_key,path,id' });
      if (error) { if (isNetErr(error)) break; continue; }
      setQ(queued().filter(r => r.id !== row.id)); done++;
    }
  } catch (_) { /* still offline */ } finally { flushing = false; }
  return done;
}

/* ---------------- reads ---------------- */
async function fetchAll(q) {
  const out = [];
  for (let from = 0; ; from += 1000) { const { data, error } = await q().range(from, from + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; }
  return out;
}
export async function receiptsFor(date, code) {
  let rows = [];
  try { if (navigator.onLine) rows = await fetchAll(() => { let q = sb.from('docs').select('id,data,updated_at').eq('register_key', S.co.key).eq('path', posPath()).eq('data->>type', 'vanreceipt').eq('data->>date', date); if (code) q = q.eq('data->>van', code); return q; }); }
  catch (e) { if (!isNetErr(e)) throw e; rows = []; }
  return mergeLocal(rows, 'vanreceipt', date, code).sort((a, b) => (a.data.seq || 0) - (b.data.seq || 0));
}
export async function loadSheetsFor(date, code) {
  let rows = [];
  try {
    if (navigator.onLine) {
      rows = await fetchAll(() => { let q = sb.from('docs').select('id,data').eq('register_key', S.co.key).eq('path', posPath()).eq('data->>type', 'vanload').eq('data->>date', date); if (code) q = q.eq('data->>van', code); return q; });
      if (code && S.co.driver) for (const r of rows) putJournal({ register_key: S.co.key, path: posPath(), id: r.id, data: r.data });   // keep the office’s load sheet on the van machine
    }
  } catch (e) { if (!isNetErr(e)) throw e; rows = []; }
  return mergeLocal(rows, 'vanload', date, code);
}
/** On the van machine: recent customers + sync the number series with the server. */
export async function vanInit(van) {
  const res = { names: [], remaining: null };
  try {
    const { data, error } = await sb.from('docs').select('data').eq('register_key', S.co.key).eq('path', posPath()).eq('data->>type', 'vanreceipt').order('updated_at', { ascending: false }).limit(400);
    if (error) throw error;
    res.names = [...new Set(data.map(r => clean(r.data.party)).filter(n => n && keyOf(n) !== 'cash customer'))].sort();
    const mine = data.filter(r => r.data.van === van.code).map(r => r.data.seq || 0);
    if (mine.length) vanCommit(van.code, Math.max(...mine));
  } catch (_) { /* offline: keep local numbers */ }
  for (const r of queued()) if (r.data.van === van.code) vanCommit(van.code, r.data.seq || 0);
  res.remaining = await vanRemaining(van, today()).catch(() => null);
  return res;
}
/** Bags left in the van today = loaded − sold − returned. null when no load sheet yet. */
const remKey = (code, date) => `ezb.vanrem.${S.co.key}.${code}.${date}`;
export function saveRemaining(van, date, m) { try { localStorage.setItem(remKey(van.code, date), JSON.stringify(m ? [...m] : null)); } catch (_) { /* ignore */ } }
function cachedRemaining(van, date) { try { const a = JSON.parse(localStorage.getItem(remKey(van.code, date)) || 'null'); return a ? new Map(a) : null; } catch (_) { return null; } }
export async function vanRemaining(van, date) {
  const [loads, recs] = await Promise.all([loadSheetsFor(date, van.code), receiptsFor(date, van.code)]);
  if (!loads.length) return cachedRemaining(van, date);
  const m = new Map();
  for (const l of loads[0].data.lines || []) m.set(l.itemId, num(l.opening) + num(l.loaded) - num(l.returned));
  for (const r of recs) if (!r.data.void) for (const ln of r.data.items || []) if (ln.itemId && m.has(ln.itemId)) m.set(ln.itemId, r2(m.get(ln.itemId) - num(ln.qty)));
  saveRemaining(van, date, m);
  return m;
}

/* ---------------- van day summary on the machine ---------------- */
export async function vanDaySummary(van, printFn) {
  let day = today();
  const m = modal('<p class="muted">Loading…</p>', { wide: true });
  const draw = async () => {
    const recs = await receiptsFor(day, van.code);
    const live = recs.filter(r => !r.data.void);
    const by = {}; for (const { data: d } of live) { const k = d.mode || 'Credit'; by[k] = r2((by[k] || 0) + num(d.total)); }
    const tot = k => r2(live.reduce((s, r) => s + num(r.data[k]), 0));
    const pend = recs.filter(r => r.pending).length;
    m.el.innerHTML = `<h2>Van ${esc(vanLabel(van))}: day summary</h2>
      <label class="f" style="max-width:180px">Date<input type="date" id="dd" value="${day}"></label>
      ${pend ? `<div class="note warn" style="margin-top:10px">${pend} sale${pend === 1 ? ' is' : 's are'} saved on this machine and will upload when there is internet.</div>` : ''}
      <div class="figs" style="margin-top:12px"><div class="fig"><div class="v">${live.length}</div><div class="l">Sales</div></div><div class="fig"><div class="v ruled">${fmt(by.Cash || 0)}</div><div class="l">Cash to hand over</div></div><div class="fig"><div class="v">${fmt(tot('total'))}</div><div class="l">All sales</div></div></div>
      <table><tbody>${['Cash', 'Card', 'Bank transfer', 'Credit'].map(k => `<tr><td>${k}</td><td class="n">${fmt(by[k] || 0)}</td></tr>`).join('')}${vatReg() ? `<tr><td>VAT</td><td class="n">${fmt(tot('vat'))}</td></tr>` : ''}</tbody></table>
      <h3>Receipts</h3><div class="tablewrap" style="max-height:38vh;overflow:auto"><table><thead><tr><th>No.</th><th>Time</th><th>Customer</th><th>Paid</th><th class="n">Total</th><th></th></tr></thead><tbody>
      ${recs.slice().reverse().map(r => `<tr class="${r.data.void ? 'muted' : ''}"><td>${esc(r.data.number)}${r.pending ? ' <span class="badge amber">not uploaded</span>' : ''}</td><td>${esc(r.data.time || '')}</td><td>${esc(r.data.party)}</td><td>${esc(r.data.mode || 'Credit')}</td><td class="n">${r.data.void ? '<s>' + fmt(r.data.total) + '</s> void' : fmt(r.data.total)}</td>
        <td>${r.data.void ? '' : `<button class="btn sm ghost" data-rp="${r.id}">Reprint</button>${day === today() ? `<button class="btn sm ghost" data-void="${r.id}">Void</button>` : ''}`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No sales.</td></tr>'}
      </tbody></table></div>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button><button class="btn primary" id="dp">Print summary</button></div>`;
    $('#dd', m.el).onchange = e => { day = e.target.value || today(); draw(); };
    $$('[data-rp]', m.el).forEach(b => b.onclick = () => { const r = recs.find(x => x.id === b.dataset.rp); if (r) printFn(r.data, true); });
    $$('[data-void]', m.el).forEach(b => b.onclick = async () => {
      const r = recs.find(x => x.id === b.dataset.void); if (!r) return;
      if (!(await confirmBox(`Void receipt ${esc(r.data.number)} for ${fmt(r.data.total)}? Take back the customer’s copy. The number stays used and shows as void.`, 'Void receipt', true))) return;
      try { await saveVanRow(r.id, { ...r.data, void: true, voidAt: new Date().toISOString(), voidBy: S.user.email }); toast('Receipt voided'); draw(); } catch (e) { toast(errMsg(e), true); }
    });
    $('#dp', m.el).onclick = () => printFn({ summary: true, van, day, live, by, vat: tot('vat'), total: tot('total') });
  };
  draw();
}

/* ---------------- load sheet ---------------- */
export async function renderVanLoad(main, query) {
  const dv = driverVan(), vans = vansOf();
  let code = (dv && dv.code) || (query && query.get('van')) || (currentVan() || vans[0] || {}).code || '';
  let date = (query && query.get('date')) || today();
  const items = ctx().items.filter(i => i.d.kind !== 'packing').sort((a, b) => a.d.name.localeCompare(b.d.name));
  const draw = async () => {
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Van load sheet</h1><p>Morning: enter bags loaded. Evening: enter good bags returned. Sold comes from the van’s sales; the rest shows as short (melted, damaged or missing).</p></div><div class="row"><a class="btn primary" data-link href="${base()}/pos">Back to POS</a></div></div>
      <div class="period"><label class="f">Van<select id="lv" ${dv ? 'disabled' : ''}>${vans.map(v => `<option value="${v.code}" ${v.code === code ? 'selected' : ''}>${esc(vanLabel(v))}</option>`).join('')}</select></label>
      <label class="f">Date<input type="date" id="ld" value="${date}"></label></div><div id="lsheet"><p class="muted">Loading…</p></div>`;
    $('#lv', main).onchange = e => { code = e.target.value; draw(); };
    $('#ld', main).onchange = e => { date = e.target.value || today(); draw(); };
    const van = vans.find(v => v.code === code); if (!van) { $('#lsheet', main).innerHTML = '<p class="muted">Add vans in Settings first.</p>'; return; }
    let sheet, recs = [];
    try { const ls = await loadSheetsFor(date, code); sheet = ls[0]; recs = await receiptsFor(date, code); } catch (e) { if (!isNetErr(e)) return toast(errMsg(e), true); }
    const id = `vl_${date}_${code}`, lines = new Map(((sheet && sheet.data.lines) || []).map(l => [l.itemId, l]));
    let store = null; if (!S.co.driver) { try { store = await storeOn(date); } catch (_) { store = null; } }
    const sold = new Map(); for (const r of recs) if (!r.data.void) for (const ln of r.data.items || []) if (ln.itemId) sold.set(ln.itemId, r2((sold.get(ln.itemId) || 0) + num(ln.qty)));
    $('#lsheet', main).innerHTML = items.length ? `<div class="tablewrap"><table><thead><tr><th>Item</th>${store ? '<th class="n">In store</th>' : ''}<th class="n" style="width:110px">Opening</th><th class="n" style="width:120px">Loaded</th><th class="n">Sold</th><th class="n" style="width:120px">Returned good</th><th class="n">Short</th></tr></thead><tbody>
      ${items.map(i => { const l = lines.get(i.id) || {}; const s = sold.get(i.id) || 0, short = r2(num(l.opening) + num(l.loaded) - s - num(l.returned));
        const sr = store && store.get(i.id), inStore = sr ? r2(sr.close) : null;
        return `<tr data-item="${i.id}" data-store="${inStore ?? ''}" data-l0="${num(l.loaded)}" data-r0="${num(l.returned)}"><td>${esc(i.d.name)} <span class="muted small">${esc(i.d.unit || '')}</span></td>${store ? `<td class="n ${inStore < 0 ? 'neg' : ''}" data-st>${inStore}</td>` : ''}<td><input type="number" step="any" inputmode="decimal" data-op value="${l.opening ?? ''}" title="Bags already in the van this morning, from yesterday"></td><td><input type="number" step="any" inputmode="decimal" data-ld value="${l.loaded ?? ''}"></td><td class="n">${s}</td><td><input type="number" step="any" inputmode="decimal" data-rt value="${l.returned ?? ''}"></td><td class="n ${short > 0 ? 'neg' : ''}" data-sh>${(l.loaded != null && l.loaded !== '') || (l.opening != null && l.opening !== '') ? short : ''}</td></tr>`; }).join('')}
      </tbody></table></div>${sheet && sheet.pending ? '<p class="small"><span class="badge amber">Saved on this machine, not uploaded yet</span></p>' : sheet ? `<p class="small muted">Last saved by ${esc(sheet.data.by || '')} ${esc((sheet.data.updatedAt || '').slice(11, 16))}</p>` : ''}
      <div class="formbar"><button class="btn primary" id="lsave">Save load sheet</button></div>` : (S.co.driver ? `<div class="note warn">No products yet. Ask the office to add the ice products in Basix, then open this page again with internet.</div>`
      : `<div class="note warn">No products yet. Add each ice product (for example “Ice cubes 2 kg bag”) with its counter price; they then appear here, on the POS and on every van.</div><a class="btn primary" data-link href="${base()}/items">Add products</a>`);
    const tb = $('#lsheet tbody', main);
    if (tb) tb.oninput = e => { const tr = e.target.closest('tr'); const s = sold.get(tr.dataset.item) || 0; const ld = $('[data-ld]', tr).value, rt = $('[data-rt]', tr).value, op = ($('[data-op]', tr) || {}).value || ''; const sh = $('[data-sh]', tr); sh.textContent = ld === '' && op === '' ? '' : r2(num(op) + num(ld) - s - num(rt)); sh.classList.toggle('neg', num(op) + num(ld) - s - num(rt) > 0);
      const stc = $('[data-st]', tr); if (stc && tr.dataset.store !== '') { const v = r2(num(tr.dataset.store) - (num(ld) - num(tr.dataset.l0)) + (num(rt) - num(tr.dataset.r0))); stc.textContent = v; stc.classList.toggle('neg', v < 0); } };
    const sv = $('#lsave', main);
    if (sv) sv.onclick = async () => {
      const ls = $$('tr[data-item]', main).map(tr => ({ itemId: tr.dataset.item, name: (S.co.byId.get(tr.dataset.item) || { d: {} }).d.name, opening: ($('[data-op]', tr).value === '' ? '' : num($('[data-op]', tr).value)), loaded: $('[data-ld]', tr).value === '' ? '' : num($('[data-ld]', tr).value), returned: $('[data-rt]', tr).value === '' ? '' : num($('[data-rt]', tr).value) })).filter(l => l.loaded !== '' || l.returned !== '' || l.opening !== '');
      try { const r = await saveVanRow(id, { type: 'vanload', van: code, date, lines: ls, by: S.user.email, updatedAt: new Date().toISOString() }); toast(r.queued ? 'Saved on this machine. It uploads when online.' : 'Load sheet saved'); draw(); } catch (e) { toast(errMsg(e), true); }
    };
  };
  draw();
}

/* ---------------- office: all vans for a day + posting ---------------- */
let vDate = null;
export async function renderVanSales(main) {
  vDate = vDate || today();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Van sales</h1><p>All ${vansOf().length} vans for one day. Check shortages and cash, then press “Post to books”. Posting again later (for sales that uploaded late) updates the same entries.</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/van-load">Load sheet</a><button class="btn" id="woff">Write off shortages</button><button class="btn primary" id="post">Post to books</button></div></div>
    <div class="period"><label class="f">Date<input type="date" id="vd" value="${vDate}"></label></div><div id="vt"><p class="muted">Loading…</p></div>`;
  $('#vd', main).onchange = e => { vDate = e.target.value || today(); renderVanSales(main); };
  let recs, loads;
  try { [recs, loads] = await Promise.all([receiptsFor(vDate), loadSheetsFor(vDate)]); } catch (e) { $('#vt', main).innerHTML = `<div class="note err">${esc(errMsg(e))}</div>`; return; }
  const vans = vansOf(); const codes = [...new Set([...vans.map(v => v.code), ...recs.map(r => r.data.van)])];
  const posted = E.liveDocs(S.co.docs).filter(x => x.d.vanPosted === vDate);
  const rows = codes.map(code => {
    const v = vans.find(x => x.code === code) || { code, name: '(not in Settings)' };
    const rs = recs.filter(r => r.data.van === code), live = rs.filter(r => !r.data.void);
    const sum = mode => r2(live.filter(r => (r.data.mode || 'Credit') === mode).reduce((s, r) => s + num(r.data.total), 0));
    const total = r2(live.reduce((s, r) => s + num(r.data.total), 0)), vat = r2(live.reduce((s, r) => s + num(r.data.vat), 0));
    const seqs = rs.map(r => r.data.seq).filter(Boolean).sort((a, b) => a - b), gaps = [];
    for (let i = 1; i < seqs.length; i++) for (let n = seqs[i - 1] + 1; n < seqs[i] && gaps.length < 20; n++) gaps.push(n);
    const ld = loads.find(l => l.data.van === code);
    let loaded = 0, returned = 0, sold = 0;
    if (ld) for (const l of ld.data.lines || []) { loaded += num(l.loaded); returned += num(l.returned); }
    for (const r of live) for (const ln of r.data.items || []) if (ln.itemId) sold += num(ln.qty);
    const p = posted.filter(x => x.d.van === code), pt = r2(p.reduce((s, x) => s + num(x.d.total), 0));
    const state = !live.length ? '' : !p.length ? 'Not posted' : Math.abs(pt - total) < 0.01 ? 'Posted' : 'Changed, post again';
    const last = rs.reduce((t, r) => (r.data.time || '') > t ? r.data.time : t, '');
    return { v, rs, live, cash: sum('Cash'), card: r2(sum('Card') + sum('Bank transfer')), credit: sum('Credit'), total, vat, gaps, ld, loaded: r2(loaded), returned: r2(returned), sold: r2(sold), short: ld ? r2(loaded - sold - returned) : null, state, last, pending: rs.some(r => r.pending) };
  });
  const T = k => r2(rows.reduce((s, r) => s + (r[k] || 0), 0));
  $('#vt', main).innerHTML = `<div class="figs"><div class="fig"><div class="v">${rows.reduce((s, r) => s + r.live.length, 0)}</div><div class="l">Sales</div></div><div class="fig"><div class="v ruled">${fmt(T('cash'))}</div><div class="l">Cash with vans</div></div><div class="fig"><div class="v">${fmt(T('card'))}</div><div class="l">Card / bank</div></div><div class="fig"><div class="v">${fmt(T('credit'))}</div><div class="l">Credit</div></div><div class="fig"><div class="v">${fmt(T('total'))}</div><div class="l">Total</div></div></div>
  <div class="tablewrap"><table><thead><tr><th>Van</th><th class="n">Sales</th><th class="n">Cash</th><th class="n">Card/bank</th><th class="n">Credit</th><th class="n">Total</th><th class="n">Loaded</th><th class="n">Sold</th><th class="n">Returned</th><th class="n">Short</th><th>Checks</th><th>Books</th><th></th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr class="click" data-i="${i}"><td><b>${esc(r.v.code)}</b> ${esc(r.v.name || '')}${r.last ? `<br><span class="small muted">last sale ${esc(r.last)}</span>` : ''}</td><td class="n">${r.live.length}</td><td class="n">${fmt(r.cash)}</td><td class="n">${fmt(r.card)}</td><td class="n">${fmt(r.credit)}</td><td class="n"><b>${fmt(r.total)}</b></td>
    <td class="n">${r.ld ? r.loaded : '<span class="muted">—</span>'}</td><td class="n">${r.sold}</td><td class="n">${r.ld ? r.returned : ''}</td><td class="n ${r.short > 0 ? 'neg' : ''}">${r.short == null ? '' : r.short}</td>
    <td class="small">${r.gaps.length ? `<span class="badge red" title="${r.gaps.join(', ')}">${r.gaps.length} missing no.</span> ` : ''}${r.rs.length - r.live.length ? `<span class="badge">${r.rs.length - r.live.length} void</span> ` : ''}${r.pending ? '<span class="badge amber">uploading</span>' : ''}${!r.ld && r.live.length ? '<span class="badge amber">no load sheet</span>' : ''}</td>
    <td>${r.state ? `<span class="badge ${r.state === 'Posted' ? 'green' : r.state === 'Not posted' ? '' : 'amber'}">${r.state}</span>` : ''}</td>
    <td>${r.cash > 0 && r.state === 'Posted' ? `<button class="btn sm" data-hand="${i}">Cash handover</button>` : ''}</td></tr>`).join('')}
  </tbody><tfoot><tr><td>All vans</td><td class="n">${rows.reduce((s, r) => s + r.live.length, 0)}</td><td class="n">${fmt(T('cash'))}</td><td class="n">${fmt(T('card'))}</td><td class="n">${fmt(T('credit'))}</td><td class="n">${fmt(T('total'))}</td><td class="n">${T('loaded')}</td><td class="n">${T('sold')}</td><td class="n">${T('returned')}</td><td class="n">${T('short')}</td><td colspan="3"></td></tr></tfoot></table></div>
  <p class="small muted">Short = loaded − sold − returned good bags (melted, damaged or missing). “Missing no.” means receipt numbers were skipped in that van’s series; hover to see them.</p>`;
  $$('tr[data-i]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('button')) return; showVan(rows[+tr.dataset.i]); });
  $$('[data-hand]', main).forEach(b => b.onclick = () => handover(main, rows[+b.dataset.hand]));
  $('#woff', main).onclick = async () => {
    const perVan = rows.filter(r => r.ld).map(r => ({ code: r.v.code, lines: (r.ld.data.lines || []).map(l => {
      const sold = r2(r.live.reduce((t, x) => t + (x.data.items || []).filter(i => i.itemId === l.itemId).reduce((u, i) => u + num(i.qty), 0), 0));
      return { itemId: l.itemId, name: l.name || (S.co.byId.get(l.itemId) || { d: {} }).d.name, qty: r2(num(l.loaded) - sold - num(l.returned)), reason: 'Melted / missing' }; }) }));
    const total = r2(perVan.reduce((t, v) => t + v.lines.reduce((u, l) => u + Math.max(l.qty, 0), 0), 0));
    if (!total) return toast('No shortages to write off for this day.');
    if (rows.some(r => r.pending)) toast('Some vans are still uploading. Write off again later if their figures change.');
    if (!(await confirmBox(`Write off ${total} short units across ${perVan.filter(v => v.lines.some(l => l.qty > 0)).length} vans for ${fdate(vDate)}? Running it again later updates the same entries.`, 'Write off'))) return;
    try { const n = await writeOffShortages(vDate, perVan); toast(`${n} van write-offs saved`); } catch (e) { toast(errMsg(e), true); }
  };
  $('#post', main).onclick = async () => {
    const n = rows.reduce((s, r) => s + r.live.length, 0);
    if (!n) return toast('No van sales on this date.', true);
    if (rows.some(r => r.pending)) toast('Some sales are still uploading from a van. Post again later to include them.');
    if (!(await confirmBox(`Post ${n} van sales for ${fdate(vDate)} to the books?`, 'Post to books'))) return;
    try { const c = await postDay(vDate, recs); toast(`${c} entries posted`); renderVanSales(main); } catch (e) { toast(errMsg(e), true); }
  };
}
function showVan(r) {
  modal(`<h2>${esc(vanLabel(r.v))}: ${fdate(vDate)}</h2><div class="tablewrap" style="max-height:60vh;overflow:auto"><table><thead><tr><th>No.</th><th>Time</th><th>Customer</th><th>Paid</th><th class="n">VAT</th><th class="n">Total</th></tr></thead><tbody>
    ${r.rs.map(x => `<tr class="${x.data.void ? 'muted' : ''}"><td>${esc(x.data.number)}</td><td>${esc(x.data.time || '')}</td><td>${esc(x.data.party)}</td><td>${esc(x.data.mode || 'Credit')}</td><td class="n">${fmt(num(x.data.vat))}</td><td class="n">${x.data.void ? 'void' : fmt(num(x.data.total))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No sales</td></tr>'}
    </tbody></table></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`, { wide: true });
}
export async function handover(main, r, day, after) {
  const vDateH = day || vDate;
  const m = modal(`<h2>Cash handover: ${esc(vanLabel(r.v))}</h2><p>Moves the van’s cash into the office cash or bank ledger (a contra entry). Any difference stays on the van’s cash ledger so shortages show.</p>
    <div class="grid"><label class="f">Amount received<input type="number" step="0.01" id="ha" value="${r.cash}"></label><label class="f">Into<input id="hi" value="${esc(st().posCashAccount || 'Cash')}"></label></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="hok">Save handover</button></div>`);
  $('#hok', m.el).onclick = async () => {
    const amt = r2(num($('#ha', m.el).value)), into = clean($('#hi', m.el).value) || 'Cash'; if (!(amt > 0)) return toast('Enter the amount.', true);
    const n = nextNumber('contra');
    try {
      await saveDoc('vh_' + newId(), { type: 'contra', date: vDateH, number: n.number, description: `Cash handover from van ${r.v.code} for ${fdate(vDateH)}${Math.abs(amt - r.cash) > 0.004 ? ` (sales cash ${fmt(r.cash)})` : ''}`, van: r.v.code, lines: [{ account: into, debit: amt, credit: 0 }, { account: vanCash(r.v), debit: 0, credit: amt }], net: amt, total: amt, vat: 0, reviewed: true, enteredByFirm: !!S.admin }, null);
      m.close(); if (after) after(); toast(Math.abs(amt - r.cash) > 0.004 ? `Saved. Difference of ${fmt(r.cash - amt)} stays on ${vanCash(r.v)}.` : 'Handover saved');
    } catch (e) { toast(errMsg(e), true); }
  };
}

/** Builds the book entries for one day (idempotent: same ids each time). */
export function buildPostings(date, recs, s = st()) {
  const vans = vansOf(s), out = [];
  const live = recs.filter(r => !r.data.void);
  const byVan = new Map(); for (const r of live) { const k = r.data.van; if (!byVan.has(k)) byVan.set(k, []); byVan.get(k).push(r); }
  for (const [code, rs] of byVan) {
    const v = vans.find(x => x.code === code) || { code };
    for (const mode of ['Cash', 'Card', 'Bank transfer']) {
      const g = rs.filter(r => r.data.mode === mode); if (!g.length) continue;
      const items = new Map();
      for (const r of g) for (const ln of r.data.items || []) {
        const k = ln.itemId || 'd:' + keyOf(ln.description);
        const a = items.get(k) || { itemId: ln.itemId || undefined, description: ln.description, unit: ln.unit || '', qty: 0, amount: 0 };
        a.qty = r6(a.qty + num(ln.qty)); a.amount = r2(a.amount + num(ln.amount)); items.set(k, a);
      }
      const lines = [...items.values()].map(a => { const l = { ...a, rate: a.qty ? r6(a.amount / a.qty) : 0 }; if (!l.itemId) delete l.itemId; return l; });
      const net = r2(g.reduce((t, r) => t + num(r.data.net), 0)), vat = r2(g.reduce((t, r) => t + num(r.data.vat), 0)), total = r2(g.reduce((t, r) => t + num(r.data.total), 0));
      const lnSum = r2(lines.reduce((t, l) => t + l.amount, 0)); if (r2(net - lnSum)) lines.push({ description: 'Rounding', qty: 1, unit: '', rate: r2(net - lnSum), amount: r2(net - lnSum) });
      const short = { Cash: 'C', Card: 'K', 'Bank transfer': 'B' }[mode];
      out.push({ id: `vs_${date}_${code}_${short}`, data: {
        type: 'sales', pos: true, van: code, vanPosted: date, vanSummary: true, date, number: `${code}/${date.replace(/-/g, '')}/${short}`,
        party: `Van ${code} ${mode.toLowerCase()} sales`, partyEmirate: E.emirateOf(s.emirate) || '', mode,
        cashAccount: mode === 'Cash' ? vanCash(v) : (s.posCardAccount || 'Bank'), rate: num(vat) ? '5' : (vatReg(s) ? '5' : 'none'), items: lines, net, vat, total,
        costCentre: code, status: 'paid', reviewed: true, enteredByFirm: true, receipts: g.length, firstNo: g[0].data.number, lastNo: g[g.length - 1].data.number,
        description: `Van ${code} ${mode.toLowerCase()} sales ${fdate(date)}: ${g.length} receipts ${g[0].data.number} to ${g[g.length - 1].data.number}`,
        allocations: [], lines: [], attachments: [], updatedAt: new Date().toISOString() } });
    }
    for (const r of rs.filter(x => !x.data.mode)) {
      const d = { ...r.data, type: 'sales', van: code, vanPosted: date, costCentre: code, status: 'unpaid', reviewed: true, enteredByFirm: true, receiptId: r.id, updatedAt: new Date().toISOString() };
      delete d.void; out.push({ id: 'vc_' + r.id, data: d });
    }
  }
  return out;
}
async function postDay(date, recs) {
  const rows = buildPostings(date, recs);
  const keep = new Set(rows.map(r => r.id));
  const stale = E.liveDocs(S.co.docs).filter(x => x.d.vanPosted === date && !keep.has(x.id) && x.d.type === 'sales').map(x => ({ id: x.id, data: { ...x.d, deleted: true, updatedAt: new Date().toISOString() } }));
  await insertMany([...rows, ...stale].map(r => ({ register_key: S.co.key, path: dataPath(), id: r.id, data: r.data })));
  return rows.length;
}

/* ---------------- settings block ---------------- */
export function vanSettingsBlock(s) {
  const vans = s.vans || [];
  return `<div class="panel" id="vanset"><h2>Van sales (POS machines in vehicles)</h2>
    <label class="check"><input type="checkbox" data-s="vanMode" ${s.vanMode ? 'checked' : ''}> Use van sales for this company</label>
    <p class="muted small">Each van gets its own receipt series (V01-000001…), its own cash ledger (“Cash - V01”) and a cost centre. Link a driver’s login to a van under <b>All companies → Logins → Add login</b>, choosing the van. The database then lets that login see only its own van.</p>
    <div class="tablewrap" style="margin-top:10px"><table class="lines"><thead><tr><th style="width:90px">Code</th><th>Van / plate</th><th>Cash ledger</th><th></th></tr></thead><tbody>
    ${vans.map((v, i) => `<tr data-v="${i}"><td><input data-vf="code" value="${esc(v.code || '')}" maxlength="6"></td><td><input data-vf="name" value="${esc(v.name || '')}" placeholder="e.g. Dubai B 12345"></td><td><input data-vf="cash" value="${esc(v.cash || '')}" placeholder="Cash - ${esc(v.code || 'V01')}"></td><td><button type="button" class="btn sm ghost" data-vrm="${i}" aria-label="Remove van">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No vans yet.</td></tr>'}
    </tbody></table><div style="padding:8px" class="row"><button type="button" class="btn sm" id="vadd">Add van</button><input type="number" id="vn" min="1" max="99" value="18" style="width:80px"><button type="button" class="btn sm" id="vmany">Add this many vans</button></div></div></div>`;
}
export function bindVanSettings(root, s, rerender) {
  const box = $('#vanset', root); if (!box) return;
  box.addEventListener('input', e => { const tr = e.target.closest('tr[data-v]'); if (!tr || !e.target.dataset.vf) return; s.vans[+tr.dataset.v][e.target.dataset.vf] = e.target.dataset.vf === 'code' ? e.target.value.toUpperCase() : e.target.value; S.dirty = true; });
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    s.vans = s.vans || [];
    const nextCode = () => { let n = s.vans.length + 1; while (s.vans.some(v => clean(v.code).toUpperCase() === 'V' + String(n).padStart(2, '0'))) n++; return 'V' + String(n).padStart(2, '0'); };
    if (b.id === 'vadd') s.vans.push({ code: nextCode(), name: '', email: '', cash: '' });
    else if (b.id === 'vmany') { const want = Math.min(99, num($('#vn', box).value)); while (s.vans.length < want) s.vans.push({ code: nextCode(), name: '', email: '', cash: '' }); }
    else if (b.dataset.vrm != null) s.vans.splice(+b.dataset.vrm, 1);
    else return;
    S.dirty = true; rerender();
  });
}
export function checkVanSettings(s) {
  if (!s.vanMode) return '';
  const vans = (s.vans || []).filter(v => clean(v.code));
  if (!vans.length) return 'Add at least one van, or switch off van sales.';
  const codes = vans.map(v => clean(v.code).toUpperCase()); if (new Set(codes).size !== codes.length) return 'Each van needs a different code.';
  if (codes.some(c => !/^[A-Z0-9]{1,6}$/.test(c))) return 'Van codes use letters and numbers only, up to 6 characters.';
  s.vans = vans.map(v => ({ ...v, code: clean(v.code).toUpperCase(), name: clean(v.name), email: clean(v.email).toLowerCase(), cash: clean(v.cash) }));
  s.costCentresOn = true;
  s.costCentres = [...new Set([...(s.costCentres || []).map(x => typeof x === 'string' ? x : x.name), ...s.vans.map(v => v.code)])];
  return '';
}

/** {count, oldest} of sales on this machine that are not uploaded yet */
export function pendingInfo(code) {
  const q = queued().filter(r => r.data.type === 'vanreceipt' && (!code || r.data.van === code));
  const oldest = q.reduce((t, r) => (!t || (r.data.createdAt || '') < t) ? (r.data.createdAt || '') : t, '');
  return { count: q.length, oldest };
}
export function allPendingCount() {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('ezb.vanq.')) n += (JSON.parse(localStorage.getItem(k) || '[]') || []).length; } } catch (_) { /* ignore */ }
  return n;
}

/* ---------------- vehicles: one row per van, everywhere ---------------- */
export const MULKIYA = 'Vehicle registration (Mulkiya)', INSURANCE = 'Vehicle insurance';
export async function vanLogins() {
  if (!S.admin) return null;                                    // only firm staff can read logins
  const { data, error } = await sb.from('members').select('email,role,van,user_id').eq('register_key', S.co.key).eq('role', 'van');
  if (error) return null;
  return new Map((data || []).map(m => [m.van, m]));
}
async function vehicleData() {
  const day = today();
  const [recs, loads, logins] = await Promise.all([receiptsFor(day).catch(() => []), loadSheetsFor(day).catch(() => []), vanLogins()]);
  const docs = E.liveDocs(S.co.docs).filter(x => x.d.type === 'document' && x.d.van);
  const { docState } = await import('./doccontrol.js');
  return vansOf().map(v => {
    const rs = recs.filter(r => r.data.van === v.code), live = rs.filter(r => !r.data.void);
    const cash = r2(live.filter(r => r.data.mode === 'Cash').reduce((s, r) => s + num(r.data.total), 0));
    const total = r2(live.reduce((s, r) => s + num(r.data.total), 0));
    const last = rs.reduce((t, r) => (r.data.time || '') > t ? r.data.time : t, '');
    const located = rs.filter(r => r.data.geo).sort((a, b) => String(b.data.time || '').localeCompare(String(a.data.time || '')));
    const where = located.length ? { ...located[0].data.geo, time: located[0].data.time, party: located[0].data.party, all: located.map(r => ({ ...r.data.geo, time: r.data.time, party: r.data.party, total: r.data.total })) } : null;
    const mine = docs.filter(x => x.d.van === v.code);
    const pick = t => { const d = mine.filter(x => x.d.docType === t).sort((a, b) => (b.d.expiryDate || '').localeCompare(a.d.expiryDate || ''))[0]; return d ? { x: d, s: docState(d.d) } : null; };
    const states = mine.map(x => docState(x.d).k);
    return { v, count: live.length, total, cash, last, where, load: loads.some(l => l.data.van === v.code), login: logins ? logins.get(v.code) || null : undefined,
      mulkiya: pick(MULKIYA), insurance: pick(INSURANCE), docs: mine.length, expired: states.filter(k => k === 'expired').length, due: states.filter(k => k === 'due').length };
  });
}
const docCell = p => p ? `<span class="badge ${p.s.k === 'expired' ? 'red' : p.s.k === 'due' ? 'amber' : 'green'}" title="${esc(p.s.label)}">${fdate(p.x.d.expiryDate) || 'no date'}</span>` : '<span class="badge amber">missing</span>';

export async function renderVehicles(main) {
  const b = base();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Vehicles</h1><p>All ${vansOf().length} vans of ${esc(st().companyName || '')}, today ${fdate(today())}. Plates and cash ledgers are set in Settings; documents in Documents.</p></div>
    <div class="row"><a class="btn" data-link href="${b}/vans">Van sales</a><a class="btn" data-link href="${b}/van-load">Load sheet</a><a class="btn" data-link href="${b}/settings">Edit vans</a></div></div><div id="vh"><p class="muted">Loading…</p></div>`;
  const rows = await vehicleData();
  const linked = rows.filter(r => r.login).length;
  $('#vh', main).innerHTML = `<div class="figs"><div class="fig"><div class="v">${rows.length}</div><div class="l">Vehicles</div></div>
      <div class="fig"><div class="v">${rows.filter(r => r.count).length}</div><div class="l">Selling today</div></div>
      <div class="fig"><div class="v ruled">${fmt(r2(rows.reduce((s, r) => s + r.cash, 0)))}</div><div class="l">Cash with vans</div></div>
      ${rows[0] && rows[0].login !== undefined ? `<div class="fig"><div class="v ${linked < rows.length ? 'neg' : ''}">${linked}/${rows.length}</div><div class="l">Driver logins linked</div></div>` : ''}
      <div class="fig"><div class="v ${rows.some(r => r.expired || !r.mulkiya || !r.insurance) ? 'neg' : ''}">${rows.filter(r => r.expired || !r.mulkiya || !r.insurance).length}</div><div class="l">Vans with document problems</div></div></div>
  <div class="tablewrap"><table><thead><tr><th>Van</th><th>Plate / name</th><th>Driver login</th><th class="n">Sales today</th><th class="n">Total</th><th class="n">Cash</th><th>Last sale</th><th>Last location</th><th>Load sheet</th><th>Mulkiya</th><th>Insurance</th><th></th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr><td><b>${esc(r.v.code)}</b>${S.co.driver ? '' : `<br><button class="btn sm ghost" data-edit-van="${i}">Edit</button>`}</td><td>${esc(r.v.name) || '<span class="muted">no plate yet</span>'}${r.v.model || r.v.driver ? `<br><span class="small muted">${esc([r.v.model, r.v.year].filter(Boolean).join(' '))}${r.v.model && r.v.driver ? ' | ' : ''}${esc(r.v.driver || '')}${r.v.driverPhone ? ' ' + esc(r.v.driverPhone) : ''}</span>` : ''}</td>
    <td>${r.login === undefined ? '<span class="muted small">firm staff only</span>' : r.login ? `${esc(r.login.email)}` : '<span class="badge red">not linked</span>'}${S.isManager ? ` <button class="btn sm ghost" data-link-van="${i}">${r.login ? 'Change' : 'Link login'}</button>` : ''}</td>
    <td class="n">${r.count || ''}</td><td class="n">${r.count ? fmt(r.total) : ''}</td><td class="n">${r.cash ? fmt(r.cash) : ''}</td><td>${esc(r.last || '')}</td>
    <td class="small">${r.where ? `<a href="https://www.google.com/maps?q=${r.where.lat},${r.where.lng}" target="_blank" rel="noopener" title="${esc(r.where.party || '')}">📍 ${esc(r.where.time || 'Map')}</a> <span class="muted">± ${r.where.acc} m</span>${r.where.all.length > 1 ? `<br><a href="https://www.google.com/maps/dir/${r.where.all.slice().reverse().slice(-10).map(g => `${g.lat},${g.lng}`).join('/')}" target="_blank" rel="noopener">Route today (${r.where.all.length} stops)</a>` : ''}` : r.count ? '<span class="muted">no location</span>' : ''}</td>
    <td>${r.load ? '<span class="badge green">done</span>' : `<a class="badge" data-link href="${b}/van-load?van=${r.v.code}">enter</a>`}</td>
    <td>${docCell(r.mulkiya)}</td><td>${docCell(r.insurance)}</td>
    <td><a class="btn sm ghost" data-link href="${b}/documents?van=${r.v.code}">Documents${r.docs ? ` (${r.docs})` : ''}</a></td></tr>`).join('') || `<tr><td colspan="12" class="muted">No vans yet. Add them in Settings → Van sales.</td></tr>`}
  </tbody></table></div>
  <p class="small muted">Last location = where the van's latest sale today was made (POS GPS); Route today opens the day's stops in order on Google Maps (up to 10). Sales today include only what vans have uploaded so far. Mulkiya and insurance come from Documents tagged to each van; red means expired, amber means expiring soon or missing.</p>`;
  $$('[data-link-van]', main).forEach(btn => btn.onclick = () => linkDialog(main, rows[+btn.dataset.linkVan]));
  $$('[data-edit-van]', main).forEach(btn => btn.onclick = () => editVanDialog(main, rows[+btn.dataset.editVan].v.code));
}
function editVanDialog(main, code) {
  const s = JSON.parse(JSON.stringify(st())), i = (s.vans || []).findIndex(v => clean(v.code).toUpperCase() === code);
  if (i < 0) return toast('Van not found in Settings.', true);
  const v = s.vans[i];
  const m = modal(`<h2>Van ${esc(code)}</h2><div class="grid">
    ${VAN_FIELDS.map(([k, l]) => k === 'notes' ? `<label class="f full">${l}<input data-vk="${k}" value="${esc(v[k] || '')}"></label>`
      : `<label class="f ${k === 'model' ? 'wide' : ''}">${l}${k === 'cash' ? `<span class="hint">default Cash - ${esc(code)}</span>` : ''}<input data-vk="${k}" value="${esc(v[k] || '')}" ${k === 'driverPhone' ? 'inputmode="tel"' : k === 'year' ? 'inputmode="numeric" maxlength="4"' : ''}></label>`).join('')}
    </div><p class="small muted">The van code ${esc(code)} stays the same, so its receipt numbers and history continue. Mulkiya and insurance go in Documents.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="vsave">Save van</button></div>`, { wide: true });
  $('#vsave', m.el).onclick = async () => {
    $$('[data-vk]', m.el).forEach(inp => { const val = clean(inp.value); if (val) v[inp.dataset.vk] = val; else delete v[inp.dataset.vk]; });
    if (v.year && !/^(19|20)\d\d$/.test(v.year)) return toast('Year should be like 2022.', true);
    const dup = s.vans.find((x, j) => j !== i && v.name && clean(x.name).toLowerCase() === v.name.toLowerCase());
    if (dup && !(await confirmBox(`Van ${esc(dup.code)} already has plate ${esc(v.name)}. Save anyway?`, 'Save anyway'))) return;
    const b = $('#vsave', m.el); b.disabled = true;
    try { await saveSettings(s); m.close(); toast(`Van ${code} saved`); renderVehicles(main); } catch (e) { toast(errMsg(e), true); b.disabled = false; }
  };
}
function linkDialog(main, r) {
  const m = modal(`<h2>Driver login for van ${esc(r.v.code)}</h2>
    ${r.login ? `<p>Linked now: <b>${esc(r.login.email)}</b></p>` : ''}
    <ol class="small"><li>In Supabase: <b>Authentication → Users → Add user → Create new user</b>, tick <b>Auto Confirm User</b>, press <b>Create user</b>. Use a new email that opens no other company.</li><li>Type the same email here and press <b>Link login</b>.</li></ol>
    <div class="row"><input type="email" id="le" placeholder="${esc(r.v.code.toLowerCase())}@company.com" style="max-width:300px" autofocus><button class="btn primary" id="lgo">Link login</button></div>
    <div class="row" style="justify-content:flex-end;margin-top:16px">${r.login ? '<button class="btn danger" id="lrm">Remove current login</button><span style="flex:1"></span>' : ''}<button class="btn" data-close>Close</button></div>`);
  const rm = $('#lrm', m.el);
  if (rm) rm.onclick = async () => {
    if (!(await confirmBox(`Remove ${esc(r.login.email)} from van ${esc(r.v.code)}? That machine stops working until a login is linked again.`, 'Remove', true))) return;
    const { error } = await sb.from('members').delete().eq('register_key', S.co.key).eq('user_id', r.login.user_id);
    if (error) return toast(errMsg(error), true);
    m.close(); toast('Login removed'); renderVehicles(main);
  };
  $('#lgo', m.el).onclick = async () => {
    const em = $('#le', m.el).value.trim(); if (!em) return;
    if (r.login) { const { error: e1 } = await sb.from('members').delete().eq('register_key', S.co.key).eq('user_id', r.login.user_id); if (e1) return toast(errMsg(e1), true); }
    const { error } = await sb.rpc('ezb_grant_van', { p_email: em, p_register: S.co.key, p_van: r.v.code });
    if (error) return toast(/No login/i.test(error.message) ? `${em} has no login yet. Create it in Supabase first (step 1).` : errMsg(error), true);
    m.close(); toast(`${em} now opens van ${r.v.code} only`); renderVehicles(main);
  };
}
/** Compact live board for the company overview. */
export async function vehiclesBoard(el) {
  if (!el) return;
  const rows = await vehicleData();
  const b = base();
  el.innerHTML = `<h2>Vehicles today</h2><div class="tiles vboard">${rows.map(r => {
    const warn = r.expired || !r.mulkiya || !r.insurance;
    return `<a class="tile" data-link href="${b}/vehicles"><b>${esc(r.v.code)} <span class="muted small" style="font-weight:400">${esc(r.v.name || '')}</span></b>
      <span class="num">${r.count ? fmt(r.total) : '<span class="muted">no sales yet</span>'}</span>
      <small class="${warn ? 'neg' : 'muted'}">${r.count ? r.count + ' sales' + (r.last ? ', last ' + esc(r.last) : '') : ''}${warn ? (r.count ? ' | ' : '') + (r.expired ? 'document expired' : 'papers missing') : ''}</small></a>`; }).join('')}</div>`;
}
/** Vehicle papers table for the Documents page. */
export function vehicleDocsTable(list, docState) {
  const vans = vansOf(); if (!vans.length) return '';
  const pick = (code, t) => { const d = list.filter(x => x.d.van === code && x.d.docType === t).sort((a, b) => (b.d.expiryDate || '').localeCompare(a.d.expiryDate || ''))[0]; return d ? { x: d, s: docState(d.d) } : null; };
  return `<h2>Vehicles</h2><div class="tablewrap" style="margin-bottom:18px"><table><thead><tr><th>Van</th><th>Plate / name</th><th>Mulkiya expiry</th><th>Insurance expiry</th><th class="n">Other papers</th></tr></thead><tbody>
    ${vans.map(v => `<tr><td><b>${esc(v.code)}</b></td><td>${esc(v.name || '')}</td><td>${docCell(pick(v.code, MULKIYA))}</td><td>${docCell(pick(v.code, INSURANCE))}</td><td class="n">${list.filter(x => x.d.van === v.code && ![MULKIYA, INSURANCE].includes(x.d.docType)).length || ''}</td></tr>`).join('')}
  </tbody></table></div>`;
}

/** Cash handover section for one van and day, used on the daily report pages. */
export function handoverBlock(code, date, cashSales) {
  const v = vansOf().find(x => x.code === code);
  if (S.co.driver) return `<div class="panel" style="padding:10px 14px;margin:10px 0"><h3 style="margin:0 0 4px">💵 Cash handover</h3><p class="small" style="margin:0">Cash to hand over today: <b>${fmt(cashSales)}</b>. Hand it to the office; the office records it, and the shortage or excess shows on the office report.</p></div>`;
  const hs = E.liveDocs(S.co.docs).filter(x => x.d.type === 'contra' && x.d.van === code && x.d.date === date && /^Cash handover/.test(x.d.description || ''))
    .map(x => ({ x, amt: r2(num(((x.d.lines || [])[0] || {}).debit)), into: ((x.d.lines || [])[0] || {}).account || '' }));
  const done = r2(hs.reduce((s2, h) => s2 + h.amt, 0)), left = r2(cashSales - done);
  return `<div class="panel" style="padding:10px 14px;margin:10px 0"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <h3 style="margin:0">💵 Cash handover · ${esc(v ? vanLabel(v) : code)}</h3><button class="btn primary noprint" data-handover="${esc(code)}" data-hdate="${date}" data-hcash="${left > 0 ? left : 0}">Cash handover to office</button></div>
    <div class="tablewrap" style="margin-top:6px"><table><tbody>
      <tr><td>Cash sales to hand over</td><td class="n"><b>${fmt(cashSales)}</b></td></tr>
      ${hs.map(h => `<tr><td class="small">Handed over (${esc(h.x.d.number || '')}) into ${esc(h.into)}${h.x.d.createdBy ? ` · entered by ${esc(String(h.x.d.createdBy).split('@')[0])}` : ''}</td><td class="n">${fmt(h.amt)}</td></tr>`).join('')}
      <tr><td><b>${left > 0.004 ? 'Still to hand over / short' : left < -0.004 ? 'Excess handed over' : 'Fully handed over'}</b></td><td class="n ${left > 0.004 ? 'neg' : ''}"><b>${fmt(Math.abs(left))}</b></td></tr></tbody></table></div>
    <p class="small muted noprint" style="margin:4px 0 0">Post the day first (Stock → Van sales → Post to books), so the van's cash ledger has the sales before the handover.</p></div>`;
}
export function bindHandover(main, after) {
  $$('[data-handover]', main).forEach(b => b.onclick = () => { const v = vansOf().find(x => x.code === b.dataset.handover); if (v) handover(main, { v, cash: num(b.dataset.hcash) }, b.dataset.hdate, after); });
}
