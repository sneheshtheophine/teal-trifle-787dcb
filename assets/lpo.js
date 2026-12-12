// LPO (local purchase orders) under Purchases: an order to a supplier that touches no ledger, VAT or stock.
// "Convert to purchase bill" opens a new purchase bill filled from the LPO (all of it, or only what arrived);
// once that bill is saved its items go into stock as with any bill, and the LPO shows how much is billed.
// Switched on per company: Settings → Purchases → "Use LPO". Documents { type:'lpo', number, seq, date, deliveryDate,
// party, partyTrn, deliverTo ('store' | job order id), supplierRef, payTerms, deliveryPlace, items, rate, net, vat, total, notes, status }.
import { S, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, modal, confirmBox, st, ctx, coName, saveDoc, vatReg, UNITS } from './core.js';
import { go, base } from './ui.js';
import { partyFill } from './parties.js';
import { pdfButtons, bindPdf, pdfName } from './voucherpdf.js';
import { letterheadFor, letterheadDoc, addrHtml } from './forms.js';
import { formHire, isHire, termText } from './manpower.js';

const { num, r2, clean, keyOf } = E;
export const lpoOn = () => !!st().lpoOn;
const live = () => E.liveDocs(S.co.docs);
const lpos = () => live().filter(x => x.d.type === 'lpo').sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '') || (b.d.seq || 0) - (a.d.seq || 0));
const jobOrdersOpen = () => live().filter(x => x.d.type === 'joborder' && !/closed|cancel/i.test(x.d.status || ''));
const STATUS_CLS = { Open: 'blue', 'Part billed': 'amber', Billed: 'green', Cancelled: '' };

function nextLpo() {
  const pre = st().lpoPrefix || 'LPO-'; let max = num(st().lpoStart) ? num(st().lpoStart) - 1 : 0;
  for (const x of live()) if (x.d.type === 'lpo' && num(x.d.seq) > max) max = num(x.d.seq);
  return { seq: max + 1, number: pre + String(max + 1).padStart(4, '0') };
}
/** quantity already billed for each LPO line, from the purchase bills made from it */
export function billedOf(id) {
  const out = new Map();
  for (const x of live()) if (x.d.type === 'purchase' && x.d.lpoId === id) for (const l of x.d.items || []) if (l.lpoLine != null) out.set(l.lpoLine, r2((out.get(l.lpoLine) || 0) + num(l.qty)));
  return out;
}
const billsOf = id => live().filter(x => x.d.type === 'purchase' && x.d.lpoId === id);
export function lpoStatus(x) {
  if (x.d.status === 'Cancelled') return 'Cancelled';
  const b = billedOf(x.id), items = x.d.items || []; if (!b.size) return 'Open';
  return items.every((l, i) => (b.get(i) || 0) >= num(l.qty) - 1e-9) ? 'Billed' : 'Part billed';
}
const forName = d => d.deliverTo && d.deliverTo !== 'store' ? (() => { const j = S.co.byId.get(d.deliverTo); return j ? `${j.d.number}${j.d.project ? ' ' + j.d.project : ''}` : 'Job order'; })() : 'Store';
const badge = s => `<span class="badge ${STATUS_CLS[s] || ''}">${esc(s)}</span>`;

export function renderLpo(main, id, query) {
  document.title = `LPO | ${coName()} | Basix`;
  if (!lpoOn()) { main.innerHTML = '<div class="note">LPO is not switched on for this company (Settings → Purchases → Use LPO).</div>'; return; }
  if (id && query.get('print')) return printLpo(main, id);
  // companies that hire manpower (settings mpLpoDefault, the ARMS companies): a new LPO is a manpower hire LPO unless ?kind=goods
  if (id === 'new' && (query.get('kind') === 'manpower' || (st().mpLpoDefault && query.get('kind') !== 'goods'))) return formHire(main, null, nextLpo(), query.get('fromq') ? { q: query.get('fromq'), co: query.get('co') || '' } : null);
  if (id && id !== 'new' && isHire((S.co.byId.get(id) || {}).d)) return formHire(main, S.co.byId.get(id));
  if (id) return formLpo(main, id === 'new' ? null : id);
  const f = String(query.get('st') || ''), all = lpos().map(x => ({ x, s: lpoStatus(x), billed: r2(billsOf(x.id).reduce((t, b) => t + num(b.d.total), 0)) }));
  const rows = all.filter(r => !f || r.s === f);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>LPO (purchase orders)</h1><p>${esc(coName())} · orders to suppliers. They change no ledger, VAT or stock until converted to a purchase bill.</p></div>
    <div class="row">${st().mpLpoDefault ? `<a class="btn primary" data-link href="${base()}/lpo/new?kind=manpower">+ Manpower hire LPO</a><a class="btn" data-link href="${base()}/lpo/new?kind=goods">+ Goods / materials LPO</a>` : `<a class="btn primary" data-link href="${base()}/lpo/new">+ New LPO</a><a class="btn" data-link href="${base()}/lpo/new?kind=manpower">+ Manpower hire LPO</a>`}</div></div>
    <div class="row noprint" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">${['', 'Open', 'Part billed', 'Billed', 'Cancelled'].map(k => `<a class="btn sm ${f === k ? 'primary' : 'ghost'}" data-link href="${base()}/lpo${k ? '?st=' + encodeURIComponent(k) : ''}">${k || 'All'} (${k ? all.filter(r => r.s === k).length : all.length})</a>`).join('')}</div>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>LPO no.</th><th>Date</th><th>Supplier</th><th>For</th><th>Delivery by</th><th class="n">Amount</th><th class="n">Billed</th><th>Status</th></tr></thead><tbody>
      ${rows.map(({ x, s, billed }) => `<tr class="click" data-go="${base()}/lpo/${esc(x.id)}"><td><b>${esc(x.d.number)}</b></td><td class="nowrap">${fdate(x.d.date)}</td><td>${esc(x.d.party || '')}</td><td>${isHire(x.d) ? `<span class="badge blue">Manpower</span> ${(x.d.staff || []).filter(s => s.name).length}${(x.d.staff || []).some(s => !s.name) ? ` + ${(x.d.staff || []).filter(s => !s.name).length} to name` : ''} staff · ${x.d.projectId ? esc((S.co.byId.get(x.d.projectId) || { d: {} }).d.name || '') : 'project later'}` : esc(forName(x.d))}</td><td class="nowrap">${x.d.deliveryDate ? fdate(x.d.deliveryDate) : ''}</td><td class="n">${fmt(num(x.d.total))}</td><td class="n">${fmt(billed)}</td><td>${badge(s)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="5">${rows.length} LPO${rows.length === 1 ? '' : 's'}</td><td class="n">${fmt(r2(rows.reduce((t, r) => t + num(r.x.d.total), 0)))}</td><td class="n">${fmt(r2(rows.reduce((t, r) => t + r.billed, 0)))}</td><td></td></tr></tfoot></table></div>`
      : `<div class="note">No LPO${f ? ' with this status' : ' yet'}. Press <b>+ New LPO</b> to order from a supplier.</div>`}`;
  $$('[data-go]', main).forEach(r => r.onclick = () => go(r.dataset.go));
}

function formLpo(main, id) {
  const x = id ? S.co.byId.get(id) : null;
  if (id && (!x || x.d.type !== 'lpo')) { main.innerHTML = `<h1>LPO not found</h1><p><a data-link href="${base()}/lpo">Back to LPO</a></p>`; return; }
  const n = x ? null : nextLpo();
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'lpo', number: n.number, seq: n.seq, date: today(), deliveryDate: '', party: '', partyTrn: '', deliverTo: 'store', supplierRef: '', payTerms: st().lpoPayTerms || '', deliveryPlace: st().lpoDeliveryPlace || '', items: [{ description: '', itemId: '', qty: 1, unit: '', rate: '', amount: 0 }], rate: vatReg() ? '5' : 'none', net: 0, vat: 0, total: 0, notes: st().lpoTerms || '', status: '' };
  const status = x ? lpoStatus(x) : 'New', billed = x ? billedOf(x.id) : new Map(), locked = x && (status === 'Billed' || status === 'Cancelled');
  const items = ctx().items, suppliers = [...new Set(live().filter(y => (y.d.type === 'party' && y.d.side !== 'customer') || y.d.type === 'purchase' || y.d.type === 'payment').map(y => clean(y.d.type === 'party' ? y.d.name : y.d.party)).filter(Boolean))].sort();
  const calc = () => { for (const l of d.items) l.amount = r2(num(l.qty) * num(l.rate)); d.net = r2(d.items.reduce((t, l) => t + num(l.amount), 0)); d.vat = d.rate === '5' ? r2(d.net * 0.05) : 0; d.total = r2(d.net + d.vat); };
  calc();
  const jo = jobOrdersOpen(), cur = d.deliverTo && d.deliverTo !== 'store' && !jo.some(j => j.id === d.deliverTo) ? [S.co.byId.get(d.deliverTo)].filter(Boolean) : [];
  const dis = locked ? 'disabled' : '';
  const rowsH = () => d.items.map((l, i) => `<tr data-i="${i}"><td>${i + 1}</td><td style="min-width:240px"><input data-l="description" list="lpo-items" value="${esc(l.description)}" placeholder="Item (from Items and stock) or description" ${dis}></td>
    <td style="width:90px"><input data-l="qty" type="number" step="any" value="${esc(l.qty)}" class="n" ${dis}></td><td style="width:90px"><input data-l="unit" list="dl-units" value="${esc(l.unit || '')}" ${dis}>${i === 0 ? '<datalist id="dl-units">${UNITS.map(u => `<option value="${esc(u)}">`).join(\'\')}</datalist>' : ''}</td>
    <td style="width:120px"><input data-l="rate" type="number" step="any" value="${esc(l.rate)}" class="n" ${dis}></td><td class="n" style="width:120px" data-amt>${fmt(num(l.amount))}</td>
    ${x ? `<td class="n small">${fmt(billed.get(i) || 0)}</td><td class="n small">${fmt(Math.max(0, r2(num(l.qty) - (billed.get(i) || 0))))}</td>` : ''}<td>${locked ? '' : `<button type="button" class="btn sm ghost" data-del="${i}" aria-label="Remove line">✕</button>`}</td></tr>`).join('');
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? esc(d.number) : 'New LPO'} ${x ? badge(status) : ''}</h1><p>${esc(coName())} · local purchase order${x ? '' : ` · hiring staff? <a data-link href="${base()}/lpo/new?kind=manpower">Make a manpower hire LPO</a>`}</p></div>
    <div class="row" style="gap:6px;flex-wrap:wrap">${x ? `<a class="btn" data-link href="${base()}/lpo/${esc(x.id)}?print=1">Print / PDF</a>` : ''}
      ${x && status !== 'Billed' && status !== 'Cancelled' ? '<button class="btn primary" id="lconv">Convert to purchase bill</button>' : ''}
      ${x && status === 'Open' ? '<button class="btn ghost" id="lcancel">Cancel LPO</button>' : ''}${x && status === 'Cancelled' ? '<button class="btn ghost" id="lreopen">Reopen</button>' : ''}
      <a class="btn ghost" data-link href="${base()}/lpo">Back to list</a></div></div>
    ${locked ? `<div class="note">This LPO is ${status.toLowerCase()}, so it can no longer be changed.</div>` : ''}
    <form id="lf"><div class="panel"><div class="grid">
      <label class="f">Supplier<input data-f="party" list="lpo-sup" value="${esc(d.party)}" required ${dis}></label>
      <label class="f">LPO no.<input data-f="number" value="${esc(d.number)}" required ${dis}></label>
      <label class="f">Date<input data-f="date" type="date" value="${esc(d.date)}" required ${dis}></label>
      <label class="f">Delivery by<input data-f="deliveryDate" type="date" value="${esc(d.deliveryDate || '')}" ${dis}></label>
      <label class="f">Deliver to<select data-f="deliverTo" ${dis}><option value="store" ${d.deliverTo === 'store' ? 'selected' : ''}>Store (stock)</option>${[...jo, ...cur].map(j => `<option value="${esc(j.id)}" ${d.deliverTo === j.id ? 'selected' : ''}>Job order ${esc(j.d.number)}${j.d.project ? ' · ' + esc(j.d.project) : ''}</option>`).join('')}</select></label>
      <label class="f">Supplier quotation ref.<input data-f="supplierRef" value="${esc(d.supplierRef || '')}" ${dis}></label>
      <label class="f">Payment terms<input data-f="payTerms" value="${esc(d.payTerms || '')}" placeholder="e.g. 30 days" ${dis}></label>
      <label class="f">Delivery place<input data-f="deliveryPlace" value="${esc(d.deliveryPlace || '')}" ${dis}></label>
      <label class="f">VAT<select data-f="rate" ${dis}><option value="5" ${d.rate === '5' ? 'selected' : ''}>5%</option><option value="none" ${d.rate !== '5' ? 'selected' : ''}>No VAT</option></select></label>
      <label class="f">Supplier TRN<input data-f="partyTrn" value="${esc(d.partyTrn || '')}" ${dis}></label>
    </div></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>Item</th><th class="n">Qty</th><th>Unit</th><th class="n">Rate</th><th class="n">Amount</th>${x ? '<th class="n">Billed</th><th class="n">Balance</th>' : ''}<th></th></tr></thead><tbody id="lrows">${rowsH()}</tbody></table></div>
      ${locked ? '' : '<button type="button" class="btn sm" id="ladd">+ Add line</button>'}
      <div style="max-width:340px;margin:10px 0 0 auto;display:grid;gap:6px"><div style="display:flex;justify-content:space-between"><span>${d.rate === '5' ? 'Total excluding VAT' : 'Subtotal'}</span><span id="lnet">${fmt(d.net)}</span></div><div id="lvatrow" style="display:${d.rate === '5' ? 'flex' : 'none'};justify-content:space-between"><span>VAT 5%</span><span id="lvat">${fmt(d.vat)}</span></div><div style="display:flex;justify-content:space-between;font-weight:700;font-size:18px;border-top:2px solid var(--ink);padding-top:6px"><span>Total AED</span><span id="ltot">${fmt(d.total)}</span></div></div></div>
    <div class="panel"><label class="f full">Terms and notes (printed on the LPO)<textarea data-f="notes" rows="4" ${dis}>${esc(d.notes || '')}</textarea></label></div>
    ${x ? (() => { const bs = billsOf(x.id); return bs.length ? `<div class="panel"><h2>Purchase bills from this LPO</h2><table><tbody>${bs.map(b => `<tr><td><a data-link href="${base()}/purchases/${esc(b.id)}">${esc(b.d.number || 'Bill')}</a></td><td>${fdate(b.d.date)}</td><td class="n">${fmt(num(b.d.total))}</td></tr>`).join('')}</tbody></table></div>` : ''; })() : ''}
    ${locked ? '' : `<div class="formbar"><button class="btn primary" type="submit">Save LPO</button></div>`}</form>
    <datalist id="lpo-items">${items.map(i => `<option value="${esc(i.d.name)}">`).join('')}</datalist><datalist id="lpo-sup">${suppliers.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const redraw = () => { $('#lrows', main).innerHTML = rowsH(); totals(); };
  const totals = () => { calc(); $$('#lrows tr', main).forEach(tr => { const a = $('[data-amt]', tr); if (a) a.textContent = fmt(num(d.items[+tr.dataset.i].amount)); });
    $('#lnet', main).textContent = fmt(d.net); $('#lvat', main).textContent = fmt(d.vat); $('#ltot', main).textContent = fmt(d.total); $('#lvatrow', main).style.display = d.rate === '5' ? 'flex' : 'none'; };
  const form = $('#lf', main);
  form.addEventListener('input', e => {
    const t = e.target; S.dirty = !locked;
    if (t.dataset.f) { d[t.dataset.f] = t.value; if (t.dataset.f === 'rate') totals();
      if (t.dataset.f === 'party') { const pf = partyFill(t.value); if (pf && pf.partyTrn && !d.partyTrn) { d.partyTrn = pf.partyTrn; $('[data-f="partyTrn"]', main).value = pf.partyTrn; } } return; }
    const tr = t.closest('tr[data-i]'); if (!tr || !t.dataset.l) return; const l = d.items[+tr.dataset.i]; l[t.dataset.l] = t.value;
    if (t.dataset.l === 'description') { const it = items.find(i => keyOf(i.d.name) === keyOf(t.value));
      l.itemId = it ? it.id : ''; if (it) { if (!l.unit) { l.unit = it.d.unit || ''; $('[data-l="unit"]', tr).value = l.unit; } if (!num(l.rate) && num(it.d.costRate)) { l.rate = it.d.costRate; $('[data-l="rate"]', tr).value = l.rate; } } }
    totals();
  });
  const add = $('#ladd', main); if (add) add.onclick = () => { d.items.push({ description: '', itemId: '', qty: 1, unit: '', rate: '', amount: 0 }); redraw(); };
  main.addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b || locked) return; if (x && (billed.get(+b.dataset.del) || 0) > 0) return toast('This line is already billed, so it cannot be removed.', true);
    d.items.splice(+b.dataset.del, 1); if (!d.items.length) d.items.push({ description: '', itemId: '', qty: 1, unit: '', rate: '', amount: 0 }); redraw(); });
  form.onsubmit = async e => {
    e.preventDefault(); if (locked) return;
    d.party = clean(d.party); d.items = d.items.filter(l => clean(l.description) || num(l.qty) * num(l.rate));
    if (!d.party) return toast('Enter the supplier.', true);
    if (!d.items.length) { d.items.push({ description: '', itemId: '', qty: 1, unit: '', rate: '', amount: 0 }); return toast('Add at least one item.', true); }
    if (d.items.some(l => !(num(l.qty) > 0))) return toast('Every line needs a quantity.', true);
    if (x) for (const [i, q] of billed) if (d.items[i] && num(d.items[i].qty) < q) return toast(`Line ${i + 1}: ${fmt(q)} is already billed, so the quantity cannot be less.`, true);
    if (lpos().some(y => y.id !== (x && x.id) && keyOf(y.d.number) === keyOf(d.number))) return toast(`${d.number} is already used by another LPO.`, true);
    calc();
    const nid = x ? x.id : newId();
    try { await saveDoc(nid, { ...d, updatedAt: new Date().toISOString() }, x ? x.version : null); S.dirty = false; toast(`${d.number} saved`); go(`${base()}/lpo/${nid}`, true); } catch (er) { toast(errMsg(er), true); }
  };
  const cv = $('#lconv', main); if (cv) cv.onclick = () => convertDialog(x);
  const cn = $('#lcancel', main); if (cn) cn.onclick = async () => { if (!(await confirmBox(`Cancel ${esc(d.number)}? It stays in the list as cancelled.`, 'Cancel LPO', true))) return; try { await saveDoc(x.id, { ...x.d, status: 'Cancelled' }, x.version); toast('LPO cancelled'); go(`${base()}/lpo/${x.id}`, true); } catch (er) { toast(errMsg(er), true); } };
  const ro = $('#lreopen', main); if (ro) ro.onclick = async () => { try { await saveDoc(x.id, { ...x.d, status: '' }, x.version); toast('LPO reopened'); go(`${base()}/lpo/${x.id}`, true); } catch (er) { toast(errMsg(er), true); } };
}

/** choose how much of each line to bill now, then open a purchase bill filled from the LPO */
function convertDialog(x) {
  const b = billedOf(x.id), items = x.d.items || [];
  const m = modal(`<h2 style="margin-top:0">Convert ${esc(x.d.number)} to a purchase bill</h2>
    <p class="small muted">Change the quantity to bill only what was delivered. The rest stays open on the LPO. Items from Items and stock go into stock when the bill is saved.</p>
    <div class="tablewrap"><table><thead><tr><th>Item</th><th class="n">Ordered</th><th class="n">Billed</th><th class="n">Bill now</th></tr></thead><tbody>
    ${items.map((l, i) => { const left = Math.max(0, r2(num(l.qty) - (b.get(i) || 0))); return `<tr><td>${esc(l.description)}${l.itemId ? '' : ' <span class="small muted">(not a stock item)</span>'}</td><td class="n">${fmt(num(l.qty))}</td><td class="n">${fmt(b.get(i) || 0)}</td><td class="n"><input data-q="${i}" type="number" step="any" min="0" max="${left}" value="${left}" style="width:90px;text-align:right" ${left ? '' : 'disabled'}></td></tr>`; }).join('')}
    </tbody></table></div><div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Open purchase bill</button></div>`, { wide: true });
  m.el.querySelector('[data-x]').onclick = () => m.close();
  m.el.querySelector('[data-ok]').onclick = () => {
    const q = {}; let any = false, over = '';
    m.el.querySelectorAll('[data-q]').forEach(inp => { const i = +inp.dataset.q, v = r2(num(inp.value)), left = Math.max(0, r2(num(items[i].qty) - (b.get(i) || 0))); if (v > left + 1e-9) over = items[i].description; if (v > 0) { q[i] = v; any = true; } });
    if (over) return toast(`"${over}": you cannot bill more than is still open.`, true);
    if (!any) return toast('Enter a quantity to bill.', true);
    m.close(); go(`${base()}/purchases/new?lpo=${encodeURIComponent(x.id)}&lq=${encodeURIComponent(JSON.stringify(q))}`);
  };
}

/** a new purchase bill from an LPO (used by the purchase form) */
export function billFromLpo(id, lq) {
  const x = S.co.byId.get(id); if (!x || x.d.type !== 'lpo') return null;
  let q = {}; try { q = JSON.parse(lq || '{}') || {}; } catch (_) { q = {}; }
  const items = (x.d.items || []).map((l, i) => q[i] > 0 ? { description: l.description, itemId: l.itemId || '', qty: q[i], unit: l.unit || '', rate: l.rate, amount: r2(num(q[i]) * num(l.rate)), lpoLine: i } : null).filter(Boolean);
  if (!items.length) return null;
  const out = { party: x.d.party, partyTrn: x.d.partyTrn || '', rate: x.d.rate, items, lpoId: x.id, lpoNo: x.d.number, description: `Against ${x.d.number}${x.d.supplierRef ? ' (supplier ref. ' + x.d.supplierRef + ')' : ''}` };
  if (x.d.deliverTo && x.d.deliverTo !== 'store') out.jobOrder = x.d.deliverTo;
  const pf = partyFill(x.d.party); if (pf) for (const k of ['partyEmirate', 'buyerAddress']) if (pf[k]) out[k] = pf[k];
  return out;
}

/* the printed manpower hire LPO: supplier and company, trades with quantity and rate per hour, staff named so far,
   terms & conditions ({supplier} / {company} filled in), and signature blocks for both sides */
function hireBody(d, s, head) {
  const pf = partyFill(d.party) || {}, pp = (pf.p && (pf.p.d || pf.p)) || {}, prj = d.projectId && S.co.byId.get(d.projectId);
  const G = new Map(); for (const x of d.staff || []) { const k = (x.trade || 'Staff').toUpperCase() + '|' + num(x.rate); const g = G.get(k) || { trade: x.trade || 'Staff', rate: num(x.rate), n: 0 }; g.n++; G.set(k, g); }
  const named = (d.staff || []).filter(x => (x.name || '').trim());
  const cell = 'style="border:1px solid #b9c4cf;padding:6px 8px;vertical-align:top"', hc = 'style="border:1px solid #b9c4cf;padding:6px 8px;background:#EEF2F6;color:#1F3A5F;font-weight:bold;text-align:left"';
  const BAS = { month: 'per staff per month', day: 'per staff per day', once: 'one time' };
  const sigRows = ['Authorized Signatory', 'Name', 'Designation', 'Signature', 'Date', 'Contact No.', 'Company Stamp'], noLine = r => r === 'Authorized Signatory' || r === 'Company Stamp';
  return `${head}<div class="dtitle">LOCAL PURCHASE ORDER</div>
    <div class="two"><div class="box"><b>Supplier</b><strong style="font-size:13px">${esc(d.party || '')}</strong>${d.partyTrn || pf.partyTrn ? `<br>TRN ${esc(d.partyTrn || pf.partyTrn)}` : ''}${pp.email ? `<br>Email: ${esc(pp.email)}` : ''}${pp.phone ? `<br>Phone: ${esc(pp.phone)}` : ''}</div>
      <div class="box"><b>LPO details</b>LPO No. <strong>${esc(d.number)}</strong><br>Date ${fdate(d.date)}${prj ? `<br>Project: ${esc(prj.d.name)}` : ''}${d.from ? `<br>Hire from ${fdate(d.from)}${d.to ? ' to ' + fdate(d.to) : ''}` : ''}${d.payTerms ? `<br>Payment: ${esc(d.payTerms)}` : ''}</div></div>
    <p>Please find below the Local Purchase Order details and terms for the requested supply / services.</p>
    <table><thead><tr><th>#</th><th>Trade description</th><th class="n">Quantity</th><th class="n">Rate / hour</th><th class="n">Amount in AED</th></tr></thead><tbody>
      ${[...G.values()].map((g, i) => `<tr><td>${i + 1}</td><td>${esc(g.trade.toUpperCase())}</td><td class="n">${g.n}</td><td class="n">${fmt(g.rate)}</td><td class="n">${fmt(g.n * g.rate)}</td></tr>`).join('')}</tbody></table>
    <p class="small" style="margin-top:4px">Amount is per hour for the quantity shown; billing is as per the approved timesheet hours${d.rate === '5' ? ', plus VAT 5%' : ''}.</p>
    ${(d.expenses || []).length ? `<p><b>Other charges:</b> ${(d.expenses || []).map(e => `${esc(e.label)} AED ${fmt(num(e.amount))} ${BAS[e.basis] || ''}`).join(' · ')}</p>` : ''}
    ${named.length ? `<h3>Staff</h3><table><thead><tr><th>#</th><th>Name</th><th>Trade</th><th>ID no.</th></tr></thead><tbody>${named.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td>${esc(x.trade || '')}</td><td>${esc(x.idNo || '')}</td></tr>`).join('')}</tbody></table>` : ''}
    ${(d.termsList || []).length ? `<h3>Terms &amp; Conditions</h3><ul style="margin:0 0 0 18px;padding:0;font-size:12px;line-height:1.45">${d.termsList.map(t => `<li style="margin-bottom:4px">${t.t ? `<b>${esc(termText(t.t, d))}:</b> ` : ''}${esc(termText(t.x, d)).replace(/\n/g, '<br>')}</li>`).join('')}</ul>` : ''}
    ${d.notes ? `<p style="white-space:pre-line;margin-top:8px">${esc(d.notes)}</p>` : ''}
    <table style="margin-top:16px;border-collapse:collapse;width:100%;page-break-inside:avoid"><thead><tr><td ${hc}>For ${esc(coName())}</td><td ${hc}>For ${esc(d.party || 'the supplier')}</td></tr></thead><tbody>
      ${sigRows.map(r => `<tr><td ${cell}>${r}${noLine(r) ? (r === 'Company Stamp' && s.stamp ? `<br><img src="${esc(s.stamp)}" alt="" style="max-height:56px">` : '') : ' ______________________'}</td><td ${cell}>${r}${noLine(r) ? '' : ' ______________________'}</td></tr>`).join('')}</tbody></table>`;
}

function printLpo(main, id) {
  const x = S.co.byId.get(id); if (!x || x.d.type !== 'lpo') { main.innerHTML = '<h1>LPO not found</h1>'; return; }
  const d = x.d, s = st(), vr = d.rate === '5';
  const head = `<div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1"><div class="cn">${esc(coName())}</div><div>${addrHtml(s)}</div>
    <div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div>${vatReg() && s.trn ? `<div><b>TRN ${esc(s.trn)}</b></div>` : ''}</div></div>`;
  const lh = letterheadFor({ type: 'lpo' });
  const inner = isHire(d) ? hireBody(d, s, lh ? '' : head) + (lh ? '' : `<div class="dfoot"><span>${esc(coName())}</span><span>Made with Basix</span></div>`) : `${lh ? '' : head}<div class="dtitle">LOCAL PURCHASE ORDER</div>
    <div class="two"><div class="box"><b>Supplier</b>${esc(d.party || '')}${d.partyTrn ? `<br>TRN ${esc(d.partyTrn)}` : ''}</div>
      <div class="box"><b>LPO details</b>No. ${esc(d.number)}<br>Date ${fdate(d.date)}${d.deliveryDate ? `<br>Delivery by ${fdate(d.deliveryDate)}` : ''}${d.supplierRef ? `<br>Your quotation ${esc(d.supplierRef)}` : ''}${d.deliverTo && d.deliverTo !== 'store' ? `<br>For ${esc(forName(d))}` : ''}</div></div>
    <table><thead><tr><th>#</th><th>Description</th><th class="n">Qty</th><th>Unit</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
      ${(d.items || []).map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td class="n">${esc(l.qty)}</td><td>${esc(l.unit || '')}</td><td class="n">${fmt(num(l.rate))}</td><td class="n">${fmt(num(l.amount))}</td></tr>`).join('')}</tbody></table>
    <div class="tot"><div><span>${vr ? 'Total excluding VAT' : 'Subtotal'}</span><span>${fmt(num(d.net))}</span></div>${vr ? `<div><span>VAT 5%</span><span>${fmt(num(d.vat))}</span></div>` : ''}<div class="g"><span>Total AED</span><span>${fmt(num(d.total))}</span></div></div>
    <p><i>${esc(E.amountInWords(num(d.total)))}</i></p>
    ${d.payTerms || d.deliveryPlace ? `<p>${d.payTerms ? `<b>Payment terms:</b> ${esc(d.payTerms)}<br>` : ''}${d.deliveryPlace ? `<b>Deliver to:</b> ${esc(d.deliveryPlace)}` : ''}</p>` : ''}
    ${d.notes ? `<h3>Terms</h3><p style="white-space:pre-line">${esc(d.notes)}</p>` : ''}
    <div class="sign"><div>Accepted by supplier</div><div style="text-align:right">${s.stamp ? `<img src="${esc(s.stamp)}" alt=""><br>` : ''}For ${esc(coName())}</div></div>
    ${lh ? '' : `<div class="dfoot"><span>${esc(coName())}</span><span>Made with Basix</span></div>`}`;
  const html = lh ? letterheadDoc(inner, lh) : `<div class="doc">${inner}</div>`;
  main.innerHTML = `<div class="row noprint" style="margin-bottom:14px"><button class="btn primary" id="lpr">Print</button>${pdfButtons()}<a class="btn" data-link href="${base()}/lpo/${esc(id)}">Back to LPO</a></div>${html}`;
  $('#lpr', main).onclick = () => window.print();
  bindPdf($('.row.noprint', main), () => ({ html, name: pdfName('LPO', d.number), title: `LPO ${d.number}`, text: `LPO ${d.number} from ${coName()}, ${fdate(d.date)}, AED ${fmt(num(d.total))}` }));
}
