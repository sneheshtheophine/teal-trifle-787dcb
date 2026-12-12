// Grocery / retail reports: day-end (Z) report per counter and cashier, low stock, and items expiring soon.
import { S, E, $, $$, esc, fmt, today, ctx, vatReg, coName } from './core.js';
import { go, base } from './ui.js';

const { num, r2 } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/* ---------------- day-end (Z) report: counter POS sales of one day ---------------- */
export function renderDayEnd(main, query) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const sales = E.liveDocs(S.co.docs).filter(x => x.d.type === 'sales' && x.d.pos && !x.d.van && x.d.date === date);
  const groups = new Map();
  for (const x of sales) {
    const d = x.d, k = `${d.counter || '1'}|${d.cashier || d.createdBy || ''}`;
    const g = groups.get(k) || { counter: d.counter || '1', cashier: d.cashier || d.createdBy || '', n: 0, ret: 0, retAmt: 0, Cash: 0, Card: 0, 'Bank transfer': 0, Credit: 0, vat: 0, total: 0, first: '', last: '' };
    if (d.isReturn) { g.ret++; g.retAmt = r2(g.retAmt + Math.abs(num(d.total))); } else g.n++;
    g[d.mode || 'Credit'] = r2((g[d.mode || 'Credit'] || 0) + num(d.total)); g.vat = r2(g.vat + num(d.vat)); g.total = r2(g.total + num(d.total));
    if (d.time && (!g.first || d.time < g.first)) g.first = d.time; if (d.time && d.time > g.last) g.last = d.time;
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((a, b) => String(a.counter).localeCompare(String(b.counter), undefined, { numeric: true }) || a.cashier.localeCompare(b.cashier));
  const T = k => r2(rows.reduce((s, r) => s + num(r[k]), 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Day-end (Z) report</h1><p>${esc(coName())} · counter sales on ${dmy(date)}</p></div><div class="row"><button class="btn" id="zp">🖨 Print</button></div></div>
    <div class="period noprint"><label class="f">Date<input type="date" id="zd" value="${date}"></label></div>
    <div class="figs"><div class="fig"><div class="v">${T('n')}</div><div class="l">Bills</div></div><div class="fig"><div class="v">${fmt(T('total'))}</div><div class="l">Total sales</div></div>
      <div class="fig"><div class="v">${fmt(T('Cash'))}</div><div class="l">Cash</div></div><div class="fig"><div class="v">${fmt(r2(T('Card') + T('Bank transfer')))}</div><div class="l">Card / bank</div></div>
      <div class="fig"><div class="v">${fmt(T('Credit'))}</div><div class="l">Credit</div></div>${T('ret') ? `<div class="fig"><div class="v neg">${fmt(T('retAmt'))}</div><div class="l">Returns (${T('ret')})</div></div>` : ''}</div>
    <div class="tablewrap"><table><thead><tr><th>Counter</th><th>Cashier</th><th class="n">Bills</th><th class="n">Returns</th><th class="n">Cash</th><th class="n">Card</th><th class="n">Bank transfer</th><th class="n">Credit</th>${vatReg() ? '<th class="n">VAT</th>' : ''}<th class="n">Total</th><th>From – to</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>Counter ${esc(r.counter)}</td><td>${esc(String(r.cashier).split('@')[0])}</td><td class="n">${r.n}</td><td class="n">${r.ret ? `${r.ret} (${fmt(r.retAmt)})` : ''}</td><td class="n">${fmt(r.Cash)}</td><td class="n">${fmt(r.Card)}</td><td class="n">${fmt(r['Bank transfer'])}</td><td class="n">${fmt(r.Credit)}</td>${vatReg() ? `<td class="n">${fmt(r.vat)}</td>` : ''}<td class="n"><b>${fmt(r.total)}</b></td><td class="small">${esc(r.first)} – ${esc(r.last)}</td></tr>`).join('') || `<tr><td colspan="11" class="muted">No counter sales on this day.</td></tr>`}
    </tbody>${rows.length ? `<tfoot><tr><td colspan="2"><b>Total</b></td><td class="n">${T('n')}</td><td class="n">${T('ret') || ''}</td><td class="n">${fmt(T('Cash'))}</td><td class="n">${fmt(T('Card'))}</td><td class="n">${fmt(T('Bank transfer'))}</td><td class="n">${fmt(T('Credit'))}</td>${vatReg() ? `<td class="n">${fmt(T('vat'))}</td>` : ''}<td class="n"><b>${fmt(T('total'))}</b></td><td></td></tr></tfoot>` : ''}</table></div>
    <p class="small muted">Count each counter's cash in Accounts → Cash closing and compare with the Cash column.</p>`;
  $('#zd', main).onchange = e => go(`${base()}/day-end?date=${e.target.value || today()}`);
  $('#zp', main).onclick = () => window.print();
}

/* ---------------- low stock ---------------- */
export function renderLowStock(main) {
  const rows = [];
  for (const r of E.stockAt(S.co.docs, today()).rows) {
    const it = r.item, lvl = num(it.d.reorderLevel); if (!(it.d.reorderLevel !== undefined && it.d.reorderLevel !== '')) continue;
    const qty = r.qty;
    if (qty <= lvl) rows.push({ it, qty, lvl });
  }
  rows.sort((a, b) => (a.qty - a.lvl) - (b.qty - b.lvl));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Low stock</h1><p>${esc(coName())} · items at or below their reorder level</p></div></div>
    <div class="tablewrap"><table><thead><tr><th>Item</th><th>Code / barcode</th><th class="n">In stock</th><th class="n">Reorder level</th><th class="n">To order (to reach 2× level)</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.it.d.name)}</td><td class="small">${esc([r.it.d.code, r.it.d.barcode].filter(Boolean).join(' · '))}</td><td class="n ${r.qty <= 0 ? 'neg' : ''}">${r.qty}</td><td class="n">${r.lvl}</td><td class="n">${r2(Math.max(0, r.lvl * 2 - r.qty))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing is low. Set a reorder level on each item to use this report.</td></tr>'}
    </tbody></table></div>`;
}

/* ---------------- expiring soon ---------------- */
export function renderExpiry(main, query) {
  const within = Math.max(1, num(query.get('days')) || 30), t = today();
  const rows = ctx().items.filter(i => i.d.expiry).map(i => ({ i, left: days(t, i.d.expiry) })).filter(r => r.left <= within).sort((a, b) => a.left - b.left);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Expiring soon</h1><p>${esc(coName())} · items whose nearest expiry date is within ${within} days</p></div></div>
    <div class="period noprint"><label class="f">Within<select id="exd">${[7, 15, 30, 60, 90].map(d => `<option value="${d}" ${d === within ? 'selected' : ''}>${d} days</option>`).join('')}</select></label></div>
    <div class="tablewrap"><table><thead><tr><th>Item</th><th>Code / barcode</th><th>Expiry date</th><th class="n">Days left</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.i.d.name)}</td><td class="small">${esc([r.i.d.code, r.i.d.barcode].filter(Boolean).join(' · '))}</td><td>${dmy(r.i.d.expiry)}</td><td class="n ${r.left < 0 ? 'neg' : r.left <= 7 ? 'neg' : ''}">${r.left < 0 ? `expired ${-r.left} d ago` : r.left}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nothing expiring in this period. Set the nearest expiry date on each item.</td></tr>'}
    </tbody></table></div>`;
  $('#exd', main).onchange = e => go(`${base()}/expiring?days=${e.target.value}`);
}
