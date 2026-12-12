// Reports → Overdue and credit control: what each customer owes, how late it is (not due, 1–30, 31–60, 61–90, over 90
// days), the credit limit and who is over it, plus the switch that blocks credit sales over the limit.
// Accounts → Cash closing: count the cash by notes and coins, compare with the cash book balance, and keep the count.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, ctx, st, coName, saveDoc, saveSettings } from './core.js';
import { go, base } from './ui.js';
import { partyOf, dueFrom } from './parties.js';

const { num, r2, keyOf, clean } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const BUCKETS = [['nd', 'Not due'], ['b1', '1–30 days'], ['b2', '31–60 days'], ['b3', '61–90 days'], ['b4', 'Over 90 days']];
const bucketOf = late => late <= 0 ? 'nd' : late <= 30 ? 'b1' : late <= 60 ? 'b2' : late <= 90 ? 'b3' : 'b4';

/* ------------------------------ overdue ------------------------------ */
export function renderOverdue(main, query) {
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const only = query.get('show') || 'overdue';
  const open = E.outstandingTied(ctx()).filter(o => o.type === 'sales' && o.due_amt > 0.004 && (o.date || '') <= asOf);
  const by = new Map();
  for (const o of open) {
    const p = partyOf(o.party) || {}, due = o.due || (() => { try { return dueFrom(o.date, p) || o.date; } catch (_) { return o.date; } })();
    const late = daysBetween(due, asOf), b = bucketOf(late);
    const c = by.get(keyOf(o.party)) || { name: o.party, p, nd: 0, b1: 0, b2: 0, b3: 0, b4: 0, total: 0, oldest: null, bills: [] };
    c[b] = r2(c[b] + o.due_amt); c.total = r2(c.total + o.due_amt); c.bills.push({ ...o, dueOn: due, late });
    if (late > 0 && (!c.oldest || late > c.oldest)) c.oldest = late;
    by.set(keyOf(o.party), c);
  }
  const bal = E.ledgerBalances(ctx(), '', asOf);
  for (const c of by.values()) {
    const b = bal.get(keyOf(c.name)), ledger = b ? r2(b.close) : c.total, extra = r2(c.total - Math.max(0, ledger));
    c.onAccount = 0;
    if (extra > 0.004) {
      let left = extra; c.onAccount = extra;
      for (const k of ['b4', 'b3', 'b2', 'b1', 'nd']) { const take = Math.min(left, c[k]); c[k] = r2(c[k] - take); left = r2(left - take); if (left <= 0.004) break; }
      c.total = r2(Math.max(0, ledger));
      const lateLeft = ['b4', 'b3', 'b2', 'b1'].some(k => c[k] > 0.004); if (!lateLeft) c.oldest = null;
    }
  }
  let rows = [...by.values()].filter(c => c.total > 0.004 || only === 'all');
  if (only === 'overdue') rows = rows.filter(c => c.oldest);
  if (only === 'over') rows = rows.filter(c => c.p.creditLimit !== undefined && c.p.creditLimit !== '' && c.total - num(c.p.creditLimit) > 0.004);
  rows.sort((a, b) => (b.oldest || 0) - (a.oldest || 0) || b.total - a.total);
  const T = k => r2(rows.reduce((s, c) => s + c[k], 0));
  const block = !!st().creditBlock;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Overdue and credit control</h1><p>${esc(coName())} · as at ${dmy(asOf)}</p></div></div>
    <div class="period noprint"><label class="f">As at<input type="date" id="odd" value="${asOf}"></label>
      <label class="f">Show<select id="ods"><option value="overdue" ${only === 'overdue' ? 'selected' : ''}>Customers with overdue invoices</option><option value="all" ${only === 'all' ? 'selected' : ''}>All customers who owe</option><option value="over" ${only === 'over' ? 'selected' : ''}>Over their credit limit</option></select></label></div>
    <div class="figs">${BUCKETS.map(([k, l]) => `<div class="fig"><div class="v ${k === 'b4' || k === 'b3' ? 'neg' : ''}">${fmt(T(k))}</div><div class="l">${l}</div></div>`).join('')}<div class="fig"><div class="v ruled">${fmt(T('total'))}</div><div class="l">Total owed</div></div></div>
    <div class="tablewrap"><table><thead><tr><th>Customer</th><th>Phone</th>${BUCKETS.map(([, l]) => `<th class="n">${l}</th>`).join('')}<th class="n">Total</th><th class="n">Credit limit</th><th class="n">Oldest late</th><th></th></tr></thead><tbody>
    ${rows.map((c, i) => { const lim = c.p.creditLimit === undefined || c.p.creditLimit === '' ? null : num(c.p.creditLimit), over = lim != null && c.total - lim > 0.004;
      return `<tr><td><a data-link href="${base()}/reports/ledger?name=${encodeURIComponent(c.name)}"><b>${esc(c.name)}</b></a></td><td class="small">${c.p.phone ? `<a href="tel:${esc(c.p.phone)}">${esc(c.p.phone)}</a>` : ''}</td>
        ${BUCKETS.map(([k]) => `<td class="n ${(k === 'b3' || k === 'b4') && c[k] ? 'neg' : ''}">${c[k] ? fmt(c[k]) : ''}</td>`).join('')}<td class="n"><b>${fmt(c.total)}</b>${c.onAccount ? `<br><span class="small muted" title="Receipts not set against an invoice">after ${fmt(c.onAccount)} on account</span>` : ''}</td>
        <td class="n ${over ? 'neg' : ''}">${lim == null ? '<span class="muted small">none</span>' : fmt(lim)}${over ? `<br><span class="badge red">over by ${fmt(r2(c.total - lim))}</span>` : ''}</td>
        <td class="n">${c.oldest ? c.oldest + ' days' : ''}</td><td class="noprint"><button class="btn sm" data-bills="${i}">Invoices</button></td></tr>
        <tr class="hidden" data-bl="${i}"><td colspan="${BUCKETS.length + 6}"><table><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="n">Days late</th><th class="n">Total</th><th class="n">Paid</th><th class="n">Owed</th></tr></thead><tbody>
          ${c.bills.sort((a, b) => b.late - a.late).map(b => `<tr><td>${esc(b.number)}</td><td>${dmy(b.date)}</td><td>${dmy(b.dueOn)}</td><td class="n ${b.late > 0 ? 'neg' : ''}">${b.late > 0 ? b.late : ''}</td><td class="n">${fmt(b.total)}</td><td class="n">${fmt(b.paid)}</td><td class="n">${fmt(b.due_amt)}</td></tr>`).join('')}</tbody></table></td></tr>`; }).join('')
      || `<tr><td colspan="${BUCKETS.length + 6}" class="muted">Nothing to show.</td></tr>`}
    </tbody>${rows.length ? `<tfoot><tr><td><b>Total</b></td><td></td>${BUCKETS.map(([k]) => `<td class="n"><b>${fmt(T(k))}</b></td>`).join('')}<td class="n"><b>${fmt(T('total'))}</b></td><td></td><td></td><td></td></tr></tfoot>` : ''}</table></div>
    <p class="small muted">Receipts kept on account (not set against an invoice) are taken off the oldest invoices first, so totals agree with the customer's ledger. To match them exactly, open the receipt and tick the invoice it pays. Due date = the invoice's due date, or its date plus the customer's payment terms. Set credit limits and terms in each customer's details.</p>
    <div class="panel noprint" style="padding:12px 14px;margin-top:14px"><h3 style="margin:0 0 6px">Credit control</h3>
      <label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="cblock" ${block ? 'checked' : ''}> Block credit sales that take a customer over its credit limit</label>
      <p class="small muted" style="margin:4px 0 0">When ticked, invoices and POS credit sales over the limit are refused; the administrator can still save them with a reason. When not ticked, Basix only warns.</p></div>`;
  const nav = () => { const u = new URLSearchParams({ date: $('#odd', main).value || today(), show: $('#ods', main).value }); go(`${base()}/overdue?${u}`); };
  $('#odd', main).onchange = nav; $('#ods', main).onchange = nav;
  $$('[data-bills]', main).forEach(b => b.onclick = () => { const r = $(`[data-bl="${b.dataset.bills}"]`, main); r.classList.toggle('hidden'); b.textContent = r.classList.contains('hidden') ? 'Invoices' : 'Hide'; });
  $('#cblock', main).onchange = async e => { try { await saveSettings({ ...st(), creditBlock: e.target.checked }); toast(e.target.checked ? 'Credit sales over the limit are now blocked' : 'Credit limit now only warns'); } catch (er) { toast(errMsg(er), true); e.target.checked = !e.target.checked; } };
}

/* ------------------------------ cash closing ------------------------------ */
const DENOMS = [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25];
export function renderCashClose(main, query) {
  const c = ctx(), cashL = E.ledgersIn(c, 'Cash & bank').filter(n => /cash|petty/i.test(n));
  const accts = cashL.length ? cashL : E.ledgersIn(c, 'Cash & bank');
  const acc = query.get('account') && accts.some(a => keyOf(a) === keyOf(query.get('account'))) ? query.get('account') : accts[0] || 'Cash';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const sys = E.ledgerStatement(c, acc, '', date).close;
  const hist = E.liveDocs(S.co.docs).filter(x => x.d.type === 'cashclose').sort((a, b) => String(b.d.date + b.d.at).localeCompare(String(a.d.date + a.d.at)));
  const prev = hist.find(x => x.d.date === date && keyOf(x.d.account) === keyOf(acc));
  const counts = prev ? prev.d.counts || {} : {};
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Cash closing</h1><p>${esc(coName())} · count the cash by notes and coins and compare with the cash book</p></div><div class="row"><button class="btn" id="ccp">🖨 Print</button></div></div>
    <div class="period noprint"><label class="f">Cash account<select id="cca">${accts.map(a => `<option ${keyOf(a) === keyOf(acc) ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label><label class="f">Date<input type="date" id="ccd" value="${date}"></label></div>
    <div class="tablewrap" style="max-width:520px"><table><thead><tr><th>Note / coin (AED)</th><th class="n">Count</th><th class="n">Amount</th></tr></thead><tbody>
    ${DENOMS.map(v => `<tr><td>${v >= 1 ? fmt(v).replace('.00', '') : (v === 0.5 ? '50 fils' : '25 fils')}</td><td class="n"><input type="number" min="0" step="1" inputmode="numeric" data-dn="${v}" value="${esc(counts[v] ?? '')}" style="width:90px;text-align:right"></td><td class="n" data-da="${v}"></td></tr>`).join('')}
    </tbody><tfoot><tr><td><b>Cash counted</b></td><td></td><td class="n"><b id="cct">0.00</b></td></tr>
      <tr><td>Cash book balance (${esc(acc)}) on ${dmy(date)}</td><td></td><td class="n">${fmt(sys)}</td></tr>
      <tr><td><b id="ccl">Difference</b></td><td></td><td class="n"><b id="ccdf">0.00</b></td></tr></tfoot></table></div>
    <div class="grid noprint" style="max-width:520px;margin-top:10px"><label class="f full">Note (reason for any difference)<input id="ccn" maxlength="200" value="${esc(prev ? prev.d.note || '' : '')}"></label></div>
    <div class="row noprint" style="margin-top:10px"><button class="btn primary" id="ccs">${prev ? 'Update cash closing' : 'Save cash closing'}</button></div>
    <h2>Previous closings</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Account</th><th class="n">Counted</th><th class="n">Cash book</th><th class="n">Short (−) / excess</th><th>By</th><th>Note</th></tr></thead><tbody>
    ${hist.slice(0, 60).map(x => `<tr class="click" data-go="${base()}/cash-closing?account=${encodeURIComponent(x.d.account)}&date=${x.d.date}"><td>${dmy(x.d.date)}</td><td>${esc(x.d.account)}</td><td class="n">${fmt(x.d.counted)}</td><td class="n">${fmt(x.d.system)}</td><td class="n ${x.d.diff < 0 ? 'neg' : ''}">${fmt(x.d.diff)}</td><td class="small">${esc(String(x.d.by || '').split('@')[0])}</td><td class="small">${esc(x.d.note || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No cash closings yet.</td></tr>'}
    </tbody></table></div>`;
  const calc = () => { let t = 0; $$('[data-dn]', main).forEach(i => { const a = r2(num(i.dataset.dn) * num(i.value)); t = r2(t + a); $(`[data-da="${i.dataset.dn}"]`, main).textContent = num(i.value) ? fmt(a) : ''; });
    $('#cct', main).textContent = fmt(t); const df = r2(t - sys); $('#ccdf', main).textContent = fmt(df); $('#ccdf', main).classList.toggle('neg', df < 0); $('#ccl', main).textContent = df < 0 ? 'Cash short' : df > 0 ? 'Cash excess' : 'Difference'; return t; };
  calc(); $$('[data-dn]', main).forEach(i => i.oninput = () => { S.dirty = true; calc(); });
  const nav = () => go(`${base()}/cash-closing?account=${encodeURIComponent($('#cca', main).value)}&date=${$('#ccd', main).value || today()}`);
  $('#cca', main).onchange = nav; $('#ccd', main).onchange = nav;
  $('#ccp', main).onclick = () => window.print();
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  $('#ccs', main).onclick = async e => {
    const t = calc(), df = r2(t - sys), note = clean($('#ccn', main).value);
    if (!t && !(await confirmBox('No cash counted. Save a closing of zero?', 'Save'))) return;
    if (Math.abs(df) > 0.004 && !note) { $('#ccn', main).focus(); return toast('Write the reason for the difference.', true); }
    const cnt = Object.fromEntries($$('[data-dn]', main).filter(i => num(i.value)).map(i => [i.dataset.dn, num(i.value)]));
    e.target.disabled = true;
    try { await saveDoc(prev ? prev.id : 'cc_' + newId(), { type: 'cashclose', date, account: acc, counts: cnt, counted: t, system: sys, diff: df, note, by: S.user.email, at: new Date().toISOString() }, prev ? prev.version : null);
      S.dirty = false; toast(Math.abs(df) > 0.004 ? `Saved: cash ${df < 0 ? 'short' : 'excess'} ${fmt(Math.abs(df))}` : 'Cash closing saved, no difference'); nav(); }
    catch (er) { toast(errMsg(er), true); e.target.disabled = false; }
  };
}
