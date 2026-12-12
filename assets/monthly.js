// Monthly bills: customers marked "monthly bill" in their details get one invoice per month, on the 1st, the 15th or the
// last day of the month. Sales → Monthly bills lists who is due for a month, creates the selected invoices in one click
// (normal sales invoices with the next numbers), and downloads each one as its own PDF.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, st, vatReg, coName, saveDoc, nextNumber } from './core.js';
import { base } from './ui.js';
import { voucherDoc } from './forms.js';
import { makePdf, pdfName } from './voucherpdf.js';
import { partyFill, dueFrom, partyOf } from './parties.js';

const { clean, keyOf } = E;
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = ym => { const [y, m] = ym.split('-').map(Number); return `${MON[m - 1]} ${y}`; };
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
export const DAYS = [['1', '1st of the month'], ['15', '15th of the month'], ['last', 'Last day of the month']];
export const dayLabel = v => (DAYS.find(x => x[0] === String(v)) || DAYS[0])[1];

/** the bill date for a month: 1st, 15th or the last day */
export function billDate(ym, day) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = day === 'last' ? last : day === '15' ? 15 : 1;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const customers = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'party' && x.d.side === 'customer' && x.d.monthly && x.d.monthly.on)
  .sort((a, b) => String(a.d.name).localeCompare(String(b.d.name)));
const billOf = (name, ym) => E.liveDocs(S.co.docs).find(x => x.d.type === 'sales' && x.d.monthlyFor === ym && keyOf(x.d.party) === keyOf(name));

function invoiceFor(p, ym) {
  const mb = p.d.monthly, date = billDate(ym, mb.day), n = nextNumber('sales');
  const amount = r2(mb.amount), rate = vatReg() ? (mb.rate || '5') : 'none', vat = rate === '5' ? r2(amount * 0.05) : 0;
  const pf = partyFill(p.d.name) || {};
  const d = { type: 'sales', date, number: n.number, seq: n.seq, autoNumber: true, party: p.d.name,
    partyTrn: pf.partyTrn || '', partyEmirate: pf.partyEmirate || '', buyerAddress: pf.buyerAddress || '', attention: pf.attention || '',
    mode: '', cashAccount: '', account: clean(mb.account || ''), rate,
    items: [{ description: `${clean(mb.desc) || 'Monthly fee'} – ${monthLabel(ym)}`, qty: 1, unit: '', rate: amount, amount }], lines: [],
    net: amount, vat, total: r2(amount + vat), description: `Monthly bill ${monthLabel(ym)}`, notes: clean(mb.notes || ''),
    costCentre: '', dueDate: '', allocations: [], attachments: [], monthlyFor: ym };
  try { const due = dueFrom(date, partyOf(p.d.name)); if (due) d.dueDate = due; } catch (_) { /* no terms */ }
  return d;
}

async function downloadPdf(d) {
  const word = vatReg() ? 'Tax invoice' : 'Invoice';
  const blob = await makePdf(voucherDoc(d));
  const name = pdfName(`${word} ${d.party}`, d.number);
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function renderMonthly(main, query) {
  const now = today().slice(0, 7), ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : now;
  const C = customers().filter(p => !p.d.monthly.from || p.d.monthly.from <= ym);
  const rows = C.map(p => ({ p, date: billDate(ym, p.d.monthly.day), bill: billOf(p.d.name, ym), amount: r2(p.d.monthly.amount) }));
  const due = rows.filter(r => !r.bill), made = rows.filter(r => r.bill);
  const vr = vatReg();
  for (const r of rows) { const rate = vr ? (r.p.d.monthly.rate || '5') : 'none'; r.vat = rate === '5' ? r2(r.amount * 0.05) : 0; r.total = r2(r.amount + r.vat); }
  const sum = (list, k) => r2(list.reduce((s, r) => s + r[k], 0));
  const foot = (label, list, id) => `<tr class="tot" ${id ? `id="${id}"` : ''}><td></td><td colspan="3"><b>${label}</b> <span class="small muted">(${list.length} customer${list.length === 1 ? '' : 's'})</span></td>
    <td class="n"><b>${fmt(sum(list, 'amount'))}</b></td>${vr ? `<td class="n"><b>${fmt(sum(list, 'vat'))}</b></td>` : ''}<td class="n"><b>${fmt(sum(list, 'total'))}</b></td><td></td></tr>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Monthly bills</h1><p>${esc(coName())} · customers with a monthly bill in their details</p></div></div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f">Month<input type="month" id="mbm" value="${esc(ym)}"></label>
      <button class="btn primary" id="mbmake" ${due.length ? '' : 'disabled'}>Create selected bills</button>
      <button class="btn" id="mbpdf" ${made.length ? '' : 'disabled'}>Download PDFs of created bills</button></div>
    <p class="small muted">To add a customer here: open the customer's details (Sales → Customers, or Customer details on the ledger), tick <b>Monthly bill</b>, and choose the bill day and amount.</p>
    <div class="tablewrap"><table><thead><tr><th style="width:34px"><input type="checkbox" id="mball" ${due.length ? 'checked' : 'disabled'} aria-label="Select all"></th><th>Customer</th><th>Bill date</th><th>Description</th><th class="n">Amount</th>${vr ? '<th class="n">VAT</th>' : ''}<th class="n">Total</th><th>Status</th></tr></thead><tbody>
    ${rows.map(r => { const mb = r.p.d.monthly, rate = vr ? (mb.rate || '5') : 'none', vat = rate === '5' ? r2(r.amount * 0.05) : 0;
      return `<tr data-pid="${r.p.id}"><td>${r.bill ? '' : '<input type="checkbox" data-mb checked>'}</td><td>${esc(r.p.d.name)}</td><td>${esc(dmy(r.date))} <span class="small muted">(${esc(dayLabel(mb.day))})</span></td>
        <td class="small">${esc(clean(mb.desc) || 'Monthly fee')}</td><td class="n">${fmt(r.amount)}</td>${vr ? `<td class="n">${fmt(vat)}</td>` : ''}<td class="n">${fmt(r2(r.amount + vat))}</td>
        <td>${r.bill ? `<a data-link href="${base()}/print/${r.bill.id}">${esc(r.bill.d.number)}</a> <button class="btn sm" data-one="${r.bill.id}">PDF</button>` : `<span class="badge amber">Not created</span>`}</td></tr>`; }).join('')
      || `<tr><td colspan="${vr ? 8 : 7}" class="muted">No customers with a monthly bill for ${esc(monthLabel(ym))}.</td></tr>`}
    </tbody>${rows.length ? `<tfoot>${due.length ? foot('Selected to create', due, 'mbsel') : ''}${made.length && due.length ? foot('Already created', made) : ''}${foot(`Total monthly billing, ${monthLabel(ym)}`, rows)}</tfoot>` : ''}</table></div>
    <p class="small muted">${made.length} created, ${due.length} not created for ${esc(monthLabel(ym))}. A customer gets only one monthly bill per month.</p>`;
  $('#mbm', main).onchange = e => { const v = e.target.value; if (/^\d{4}-\d{2}$/.test(v)) { history.replaceState(null, '', location.pathname + `?month=${v}`); renderMonthly(main, new URLSearchParams({ month: v })); } };
  const selTot = () => {
    const tr = $('#mbsel', main); if (!tr) return;
    const pick = $$('tr[data-pid]', main).filter(t => { const c = $('[data-mb]', t); return c && c.checked; }).map(t => rows.find(r => r.p.id === t.dataset.pid)).filter(Boolean);
    tr.outerHTML = foot('Selected to create', pick, 'mbsel');
  };
  const all = $('#mball', main); if (all) all.onchange = () => { $$('[data-mb]', main).forEach(c => c.checked = all.checked); selTot(); };
  $$('[data-mb]', main).forEach(c => c.onchange = selTot);
  $('#mbmake', main).onclick = async e => {
    const pick = $$('tr[data-pid]', main).filter(tr => { const c = $('[data-mb]', tr); return c && c.checked; }).map(tr => rows.find(r => r.p.id === tr.dataset.pid)).filter(Boolean);
    if (!pick.length) return toast('Tick at least one customer.', true);
    const bad = pick.filter(r => !(r.amount > 0));
    if (bad.length) return toast(`Set the monthly amount for ${bad.map(r => r.p.d.name).join(', ')} first.`, true);
    if (!(await confirmBox(`Create ${pick.length} monthly bill${pick.length === 1 ? '' : 's'} for ${esc(monthLabel(ym))}? Each one is a normal sales invoice with the next number.`, 'Create bills'))) return;
    const b = e.target; b.disabled = true; let n = 0;
    try {
      for (const r of pick) {
        if (billOf(r.p.d.name, ym)) continue;   // made on another device a moment ago
        await saveDoc(newId(), invoiceFor(r.p, ym), null); n++;
        b.textContent = `Creating… ${n} / ${pick.length}`;
      }
      toast(`${n} monthly bill${n === 1 ? '' : 's'} created`);
    } catch (er) { toast(errMsg(er), true); }
    renderMonthly(main, new URLSearchParams({ month: ym }));
  };
  $('#mbpdf', main).onclick = async e => {
    const b = e.target, list = made.map(r => r.bill);
    if (!list.length) return;
    b.disabled = true;
    try {
      for (let i = 0; i < list.length; i++) { b.textContent = `Making PDF ${i + 1} / ${list.length}…`; await downloadPdf(list[i].d); await new Promise(r => setTimeout(r, 600)); }
      toast(`${list.length} PDF${list.length === 1 ? '' : 's'} downloaded. If only one appeared, allow multiple downloads for this site in the browser.`);
    } catch (er) { toast(errMsg(er), true); }
    b.disabled = false; b.textContent = 'Download PDFs of created bills';
  };
  $$('[data-one]', main).forEach(btn => btn.onclick = async () => {
    const x = S.co.byId.get(btn.dataset.one); if (!x) return;
    btn.disabled = true; try { await downloadPdf(x.d); } catch (er) { toast(errMsg(er), true); } btn.disabled = false;
  });
}
