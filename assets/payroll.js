// Payroll and compliance (HR core companies only, e.g. ARMS JOBS SERVICES L.L.C):
//  - Leave: requests and approvals; annual leave accrual (2 days a month after 6 months' service, 30 days a year after
//    one year), balances; unpaid leave is deducted in payroll.
//  - Advances and loans: amount, monthly recovery, balance (recovered through payroll).
//  - Payroll: monthly run from the employee master (basic, allowances, overtime, unpaid leave, recoveries, other
//    deductions), approve → posted to the books as one journal; payslips (PDF); WPS salary file (SIF).
//  - Gratuity (end-of-service): 21 days' basic per year for the first 5 years, 30 days per year after, no gratuity under
//    one year, capped at two years' wages; liability for all employees and a final settlement for one employee.
// The rules follow the UAE Labour Law as commonly applied; the company's HR or legal advisor should confirm them.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, st, coName, saveDoc, saveSettings, nextNumber } from './core.js';
import { go, base } from './ui.js';
import { makePdf, pdfName } from './voucherpdf.js';
import { accCan } from './access.js';

const { num, r2, clean } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const live = () => E.liveDocs(S.co.docs);
const staff = () => live().filter(x => x.d.type === 'labourer' && !['Exited', 'Absconded'].includes(x.d.hrStatus || (x.d.active === false ? 'Exited' : 'Active'))).sort((a, b) => String(a.d.empNo || '').localeCompare(String(b.d.empNo || ''), undefined, { numeric: true }));
const allStaff = () => live().filter(x => x.d.type === 'labourer');
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const gross = d => r2(num(d.basic) + num(d.housing) + num(d.transportAllow) + num(d.otherAllow));
const LEAVE_TYPES = ['Annual', 'Sick', 'Unpaid', 'Maternity', 'Compassionate', 'Other'];

/* ---------------- leave ---------------- */
export function annualAccrued(d, asOf) {
  const j = d.joiningDate; if (!j || j > asOf) return 0;
  const months = Math.floor(daysBetween(j, asOf) / 30.4375), years = daysBetween(j, asOf) / 365.25;
  if (months < 6) return 0;
  if (years < 1) return months * 2;
  return r2(30 * years);
}
const leaves = () => live().filter(x => x.d.type === 'leave');
const leaveDays = (l, from, to) => { const a = l.from > from ? l.from : from, b = l.to < to ? l.to : to; return a > b ? 0 : daysBetween(a, b) + 1; };
export function leaveBalance(empId, asOf = today()) {
  const e = S.co.byId.get(empId); if (!e) return 0;
  const taken = leaves().filter(x => x.d.empId === empId && x.d.kind === 'Annual' && x.d.status === 'Approved' && x.d.from <= asOf).reduce((s, x) => s + num(x.d.days), 0);
  return r2(annualAccrued(e.d, asOf) + num(e.d.openingLeave) - taken);
}

export function renderLeave(main, query) {
  const fs = query.get('status') || 'Pending', L = leaves().filter(x => fs === 'All' || x.d.status === fs).sort((a, b) => String(b.d.from).localeCompare(String(a.d.from)));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Leave</h1><p>${esc(coName())} · requests, approvals and balances</p></div><div class="row"><button class="btn primary" id="lvnew">+ Leave request</button></div></div>
    <div class="row" style="gap:6px;margin-bottom:8px">${['Pending', 'Approved', 'Rejected', 'All'].map(s => `<a class="btn sm ${fs === s ? 'primary' : ''}" data-link href="${base()}/hr-leave?status=${s}">${s}</a>`).join('')}</div>
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Type</th><th>From</th><th>To</th><th class="n">Days</th><th>Return date</th><th>Status</th><th></th></tr></thead><tbody>
    ${L.map(x => `<tr><td>${esc(x.d.empName)}</td><td>${esc(x.d.kind)}</td><td>${dmy(x.d.from)}</td><td>${dmy(x.d.to)}</td><td class="n">${x.d.days}</td><td>${dmy(x.d.returnDate)}</td><td><span class="badge ${x.d.status === 'Approved' ? 'green' : x.d.status === 'Rejected' ? 'red' : 'amber'}">${esc(x.d.status)}</span></td>
      <td class="nowrap">${x.d.status === 'Pending' ? `<button class="btn sm primary" data-ok="${x.id}">Approve</button> <button class="btn sm" data-no="${x.id}">Reject</button>` : `<button class="btn sm" data-ext="${x.id}">Change return date</button>`}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No leave here.</td></tr>'}</tbody></table></div>
    <h2>Annual leave balances (today)</h2><div class="tablewrap"><table><thead><tr><th>ID</th><th>Employee</th><th>Joined</th><th class="n">Accrued</th><th class="n">Opening</th><th class="n">Taken</th><th class="n">Balance</th></tr></thead><tbody>
    ${staff().map(x => { const acc = annualAccrued(x.d, today()), bal = leaveBalance(x.id); return `<tr><td>${esc(x.d.empNo || '')}</td><td>${esc(x.d.name)}</td><td>${dmy(x.d.joiningDate)}</td><td class="n">${acc}</td><td class="n">${num(x.d.openingLeave) || ''}</td><td class="n">${r2(acc + num(x.d.openingLeave) - bal)}</td><td class="n"><b>${bal}</b></td></tr>`; }).join('')}</tbody></table></div>
    <p class="small muted">Accrual: 2 days per month after 6 months of service, 30 days a year after one year. Set any opening balance on the employee (field “opening leave”).</p>`;
  const save = async (x, patch) => { try { await saveDoc(x.id, { ...x.d, ...patch }, x.version); toast('Saved'); renderLeave(main, query); } catch (er) { toast(errMsg(er), true); } };
  $$('[data-ok]', main).forEach(b => b.onclick = () => { const x = S.co.byId.get(b.dataset.ok); if (x.d.kind === 'Annual' && leaveBalance(x.d.empId, x.d.from) < num(x.d.days) && !confirm(`Balance is ${leaveBalance(x.d.empId, x.d.from)} days, less than ${x.d.days}. Approve anyway?`)) return; save(x, { status: 'Approved', approvedBy: S.user.email, approvedAt: new Date().toISOString() }); });
  $$('[data-no]', main).forEach(b => b.onclick = () => save(S.co.byId.get(b.dataset.no), { status: 'Rejected', approvedBy: S.user.email }));
  $$('[data-ext]', main).forEach(b => b.onclick = () => { const x = S.co.byId.get(b.dataset.ext), v = prompt('New return date (YYYY-MM-DD)', x.d.returnDate || x.d.to); if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) { save(x, { returnDate: v, to: v > x.d.to ? new Date(Date.parse(v) - 864e5).toISOString().slice(0, 10) : x.d.to, days: daysBetween(x.d.from, v > x.d.to ? new Date(Date.parse(v) - 864e5).toISOString().slice(0, 10) : x.d.to) + 1, extended: true }); toast('Return date changed: HR is notified on the dashboard.'); } });
  $('#lvnew', main).onclick = () => {
    const o = document.createElement('div'); o.className = 'overlay';
    o.innerHTML = `<div class="dialog"><h2>Leave request</h2><div class="grid"><label class="f full">Employee<select id="lv_e">${staff().map(x => `<option value="${x.id}">${esc(x.d.empNo || '')} · ${esc(x.d.name)}</option>`).join('')}</select></label>
      <label class="f">Type<select id="lv_t">${LEAVE_TYPES.map(t => `<option>${t}</option>`).join('')}</select></label><label class="f">From<input type="date" id="lv_f" value="${today()}"></label><label class="f">To<input type="date" id="lv_to" value="${today()}"></label>
      <label class="f full">Reason<input id="lv_r" maxlength="200"></label></div><div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" id="lv_c">Cancel</button><button class="btn primary" id="lv_s">Save request</button></div></div>`;
    document.body.appendChild(o); const g = id => o.querySelector('#' + id);
    g('lv_c').onclick = () => o.remove();
    g('lv_s').onclick = async () => { const e = S.co.byId.get(g('lv_e').value), f = g('lv_f').value, t = g('lv_to').value; if (!e || !f || !t || t < f) return toast('Check the employee and dates.', true);
      const d = { type: 'leave', empId: e.id, empName: e.d.name, empNo: e.d.empNo || '', kind: g('lv_t').value, from: f, to: t, days: daysBetween(f, t) + 1, returnDate: new Date(Date.parse(t) + 864e5).toISOString().slice(0, 10), reason: clean(g('lv_r').value), status: 'Pending' };
      try { await saveDoc('lv_' + newId(), d, null); o.remove(); toast('Leave request saved'); renderLeave(main, query); } catch (er) { toast(errMsg(er), true); } };
  };
}

/* ---------------- advances and loans ---------------- */
const advances = () => live().filter(x => x.d.type === 'advance');
const recovered = advId => r2(live().filter(x => x.d.type === 'payrun' && x.d.status === 'Approved').reduce((s, x) => s + (x.d.lines || []).reduce((a, l) => a + num(((l.recoveries || []).find(r => r.id === advId) || {}).amount), 0), 0));
export function renderAdvances(main) {
  const L = advances().sort((a, b) => String(b.d.date).localeCompare(String(a.d.date)));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Advances and loans</h1><p>${esc(coName())} · recovered through payroll each month</p></div><div class="row"><button class="btn primary" id="adnew">+ Advance / loan</button></div></div>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Employee</th><th>Type</th><th class="n">Amount</th><th class="n">Monthly recovery</th><th class="n">Recovered</th><th class="n">Balance</th><th>Note</th></tr></thead><tbody>
    ${L.map(x => { const rec = recovered(x.id), bal = r2(num(x.d.amount) - rec); return `<tr><td>${dmy(x.d.date)}</td><td>${esc(x.d.empName)}</td><td>${esc(x.d.kind)}</td><td class="n">${fmt(num(x.d.amount))}</td><td class="n">${fmt(num(x.d.monthly))}</td><td class="n">${fmt(rec)}</td><td class="n"><b>${fmt(bal)}</b></td><td class="small">${esc(x.d.note || '')}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No advances or loans.</td></tr>'}</tbody></table></div>
    <p class="small muted">Pay the advance itself with a normal payment (account: Employee advances). Payroll then recovers the monthly amount until the balance is zero.</p>`;
  $('#adnew', main).onclick = () => {
    const o = document.createElement('div'); o.className = 'overlay';
    o.innerHTML = `<div class="dialog"><h2>Advance or loan</h2><div class="grid"><label class="f full">Employee<select id="ad_e">${staff().map(x => `<option value="${x.id}">${esc(x.d.empNo || '')} · ${esc(x.d.name)}</option>`).join('')}</select></label>
      <label class="f">Type<select id="ad_k"><option>Salary advance</option><option>Loan</option></select></label><label class="f">Date<input type="date" id="ad_d" value="${today()}"></label>
      <label class="f">Amount (AED)<input type="number" step="0.01" id="ad_a"></label><label class="f">Recover per month<input type="number" step="0.01" id="ad_m"></label><label class="f full">Note<input id="ad_n"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" id="ad_c">Cancel</button><button class="btn primary" id="ad_s">Save</button></div></div>`;
    document.body.appendChild(o); const g = id => o.querySelector('#' + id);
    g('ad_c').onclick = () => o.remove();
    g('ad_s').onclick = async () => { const e = S.co.byId.get(g('ad_e').value), a = num(g('ad_a').value), m = num(g('ad_m').value) || a; if (!e || !(a > 0)) return toast('Enter the employee and amount.', true);
      try { await saveDoc('ad_' + newId(), { type: 'advance', empId: e.id, empName: e.d.name, kind: g('ad_k').value, date: g('ad_d').value || today(), amount: r2(a), monthly: r2(Math.min(m, a)), note: clean(g('ad_n').value) }, null); o.remove(); toast('Saved'); renderAdvances(main); } catch (er) { toast(errMsg(er), true); } };
  };
}

/* ---------------- payroll ---------------- */
function draftLines(ym) {
  const from = `${ym}-01`, to = monthEnd(ym), dim = +to.slice(8);
  return staff().filter(x => !x.d.joiningDate || x.d.joiningDate <= to).map(x => {
    const d = x.d, g = gross(d), daily = r2((onBasic() ? num(d.basic) : g) / 30);
    const unpaid = leaves().filter(l => l.d.empId === x.id && l.d.status === 'Approved' && l.d.kind === 'Unpaid').reduce((s, l) => s + leaveDays(l.d, from, to), 0);
    const joinedMid = d.joiningDate && d.joiningDate > from ? daysBetween(from, d.joiningDate) : 0;
    const recs = advances().filter(a => a.d.empId === x.id && a.d.date <= to).map(a => ({ id: a.id, amount: r2(Math.min(num(a.d.monthly), num(a.d.amount) - recovered(a.id))) })).filter(r => r.amount > 0.004);
    return { empId: x.id, empNo: d.empNo || '', name: d.name, basic: num(d.basic), allowances: r2(g - num(d.basic) - num(d.transportAllow)), transport: num(d.transportAllow), otHours: 0, otRate: num(d.otRate) || (onBasic() && num(d.basic) ? r2(num(d.basic) / 30 / 8 * 1.25) : 0), otAmount: 0, absentDays: r2(unpaid + joinedMid), absentDeduction: r2(daily * (unpaid + joinedMid)),
      recoveries: recs, recovery: r2(recs.reduce((s, r) => s + r.amount, 0)), otherDeduction: 0, bonus: 0, iban: d.iban || '', routing: d.wpsRouting || '', personalNo: d.molPersonalNo || '', days: dim };
  });
}
// payBasis 'basic': absence deduction = basic ÷ 30 per day; overtime, when the employee has no rate of their own, = basic ÷ 30 ÷ 8 × 1.25 per hour
// why an 'other deduction' is taken; salary advance and loan repayment reduce Employee advances, the rest is income
export const DED_REASONS = ['Fine / penalty', 'Traffic fine', 'Salary advance', 'Loan repayment', 'Damage or loss', 'Accommodation', 'Mobile / SIM', 'Unauthorised absence', 'Other'];
const toAdvances = r => r === 'Salary advance' || r === 'Loan repayment';
const dedLabel = l => [l.otherReason, l.otherNote].filter(Boolean).join(': ') || 'Other deductions';
const onBasic = () => st().payBasis === 'basic';
const dayBase = l => onBasic() ? num(l.basic) : num(l.basic) + num(l.allowances) + num(l.transport);
const calc = l => { if (!num(l.otRate) && onBasic() && num(l.basic)) l.otRate = r2(num(l.basic) / 30 / 8 * 1.25); l.otAmount = r2(num(l.otHours) * num(l.otRate)); l.gross = r2(num(l.basic) + num(l.allowances) + num(l.transport) + l.otAmount + num(l.bonus)); l.deductions = r2(num(l.absentDeduction) + num(l.recovery) + num(l.otherDeduction)); l.net = r2(l.gross - l.deductions); return l; };

export function renderPayroll(main, query) {
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const run = live().find(x => x.d.type === 'payrun' && x.d.month === ym), s = st();
  let lines = run ? JSON.parse(JSON.stringify(run.d.lines)) : draftLines(ym); lines.forEach(calc);
  const locked = run && run.d.status === 'Approved';
  const T = k => r2(lines.reduce((a, l) => a + num(l[k]), 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Payroll ${esc(ym)}</h1><p>${esc(coName())} · ${run ? `<span class="badge ${locked ? 'green' : 'amber'}">${esc(run.d.status)}</span>` : 'draft, not saved'}</p></div>
    <div class="row" style="flex-wrap:wrap;gap:6px">${!locked ? `<button class="btn" id="prsave">Save draft</button>${S.co.tsOnly || !accCan('create', 'journal') ? '<span class="small muted">The office approves the payroll and posts it to the books.</span>' : `<button class="btn primary" id="prok">Approve and post</button>`}` : ''}${run && !locked ? '<button class="btn" id="prreload" title="Take basic, allowances, transport and joining dates again from the employee records; hours, bonus, days and deductions you typed are kept">↻ Reload from employee records</button>' : ''}${locked && (S.admin || accCan('create', 'journal')) ? '<button class="btn" id="prreopen" title="Unlock this month to correct it; the posted salary journal is removed and posted again when you approve">🔓 Reopen to edit</button>' : ''}${run ? '<button class="btn" id="prslips">📄 All payslips (one PDF)</button><button class="btn" id="prsif">⬇ WPS file (SIF)</button>' : ''}</div></div>
    <div class="period noprint"><label class="f">Month<input type="month" id="prm" value="${ym}"></label>
      <label class="f">Employer ID (MOHRE)<input id="pr_emp" value="${esc(s.wpsEmployerId || '')}" maxlength="13" style="width:150px"></label><label class="f">Employer bank routing code<input id="pr_bank" value="${esc(s.wpsBankCode || '')}" maxlength="9" style="width:120px"></label><label class="f">Absence and overtime based on<select id="pr_basis"><option value="gross" ${s.payBasis !== 'basic' ? 'selected' : ''}>Gross salary</option><option value="basic" ${s.payBasis === 'basic' ? 'selected' : ''}>Basic salary only</option></select></label><button class="btn sm" id="prwps">Save settings</button></div>
    <div class="tablewrap"><table><thead><tr><th>ID</th><th>Employee</th><th class="n">Basic</th><th class="n">Allowances</th><th class="n">Transport allowance</th><th class="n">OT hours</th><th class="n">OT</th><th class="n">Bonus</th><th class="n">Absent / unpaid days</th><th class="n">Absence ded.</th><th class="n">Advance recovery</th><th class="n">Other ded.</th><th>Deduction reason</th><th class="n">Net pay</th><th>WPS</th>${run ? '<th>Payslip</th>' : ''}</tr></thead><tbody>
    ${lines.map((l, i) => `<tr data-i="${i}"><td>${esc(l.empNo)}</td><td>${esc(l.name)}</td><td class="n">${fmt(l.basic)}</td><td class="n">${fmt(l.allowances)}</td>
      <td class="n">${locked ? fmt(l.transport) : `<input type="number" step="0.01" data-k="transport" value="${l.transport || ''}" style="width:90px">`}</td>
      <td class="n">${locked ? l.otHours : `<input type="number" step="0.5" data-k="otHours" value="${l.otHours || ''}" style="width:70px">`}</td><td class="n" data-o>${fmt(l.otAmount)}</td>
      <td class="n">${locked ? fmt(l.bonus) : `<input type="number" step="0.01" data-k="bonus" value="${l.bonus || ''}" style="width:80px">`}</td><td class="n">${locked ? l.absentDays : `<input type="number" step="0.5" data-k="absentDays" value="${l.absentDays || ''}" style="width:60px">`}</td>
      <td class="n" data-ad>${fmt(l.absentDeduction)}</td><td class="n">${fmt(l.recovery)}</td><td class="n">${locked ? fmt(l.otherDeduction) : `<input type="number" step="0.01" data-k="otherDeduction" value="${l.otherDeduction || ''}" style="width:80px">`}</td>
      <td>${locked ? esc(num(l.otherDeduction) ? dedLabel(l) : '') : `<select data-k="otherReason" style="min-width:150px"><option value="">Choose reason…</option>${DED_REASONS.map(r => `<option ${l.otherReason === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select><textarea data-k="otherNote" rows="2" maxlength="250" placeholder="Details, e.g. salary advance for Sep: actual salary 2,500, paid 1,000 through WPS" style="width:230px;margin-top:4px;display:block">${esc(l.otherNote || '')}</textarea>`}</td>
      <td class="n" data-net><b>${fmt(l.net)}</b></td><td class="small">${l.iban && l.personalNo && l.routing ? '✓' : '<span class="badge red" title="IBAN, MOHRE personal no. or routing code missing">missing</span>'}</td>${run ? `<td><button class="btn sm" data-slip="${i}" title="Download this employee's payslip">📄 Payslip</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="15" class="muted">No active employees with pay details.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="2"><b>Total (${lines.length})</b></td><td class="n">${fmt(T('basic'))}</td><td class="n">${fmt(T('allowances'))}</td><td class="n" id="tot_tr">${fmt(T('transport'))}</td><td></td><td class="n" id="tot_ot">${fmt(T('otAmount'))}</td><td class="n">${fmt(T('bonus'))}</td><td></td><td class="n">${fmt(T('absentDeduction'))}</td><td class="n">${fmt(T('recovery'))}</td><td class="n">${fmt(T('otherDeduction'))}</td><td></td><td class="n" id="tot_net"><b>${fmt(T('net'))}</b></td><td></td>${run ? '<td></td>' : ''}</tr></tfoot></table></div>
    <p class="small muted">Gross = basic + allowances + transport allowance + overtime + bonus. The transport allowance comes from the employee's HR record and can be changed for the month here. Absence deduction = (${s.payBasis === 'basic' ? 'basic salary' : 'gross monthly salary'} ÷ 30) × absent or unpaid days${s.payBasis === 'basic' ? '; overtime rate, when the employee has none of their own, = basic ÷ 30 ÷ 8 hours × 1.25' : ''} (approved unpaid leave and days before joining are filled in). Advance recovery comes from Advances and loans. Approving posts one journal: Salaries and wages (Dr) / Salaries payable and Employee advances (Cr).</p>`;
  $('#prm', main).onchange = e => go(`${base()}/payroll?month=${e.target.value}`);
  $('#prwps', main).onclick = async () => { try { await saveSettings({ ...st(), wpsEmployerId: clean($('#pr_emp', main).value), wpsBankCode: clean($('#pr_bank', main).value), payBasis: $('#pr_basis', main).value }); toast('Payroll settings saved'); if (!run) renderPayroll(main, query); } catch (er) { toast(errMsg(er), true); } };
  main.querySelector('tbody').addEventListener('input', e => {
    const tr = e.target.closest('tr[data-i]'); if (!tr || !e.target.dataset.k) return; const l = lines[+tr.dataset.i];
    l[e.target.dataset.k] = ['otherReason', 'otherNote'].includes(e.target.dataset.k) ? clean(e.target.value) : num(e.target.value);
    if (['absentDays', 'transport'].includes(e.target.dataset.k)) l.absentDeduction = r2(r2(dayBase(l) / 30) * num(l.absentDays));
    calc(l); $('[data-o]', tr).textContent = fmt(l.otAmount); $('[data-ad]', tr).textContent = fmt(l.absentDeduction); $('[data-net]', tr).innerHTML = `<b>${fmt(l.net)}</b>`;
    $('#tot_ot', main).textContent = fmt(T('otAmount')); $('#tot_tr', main).textContent = fmt(T('transport')); $('#tot_net', main).innerHTML = `<b>${fmt(T('net'))}</b>`; S.dirty = true;
  });
  const saveRun = async status => { const d = { type: 'payrun', month: ym, status, lines: lines.map(calc), totals: { gross: T('gross'), net: T('net'), deductions: T('deductions'), recovery: T('recovery') } };
    const id = run ? run.id : 'pr_' + newId(); await saveDoc(id, { ...(run ? run.d : {}), ...d }, run ? run.version : null); S.dirty = false; return id; };
  const sv = $('#prsave', main); if (sv) sv.onclick = async () => { try { await saveRun('Draft'); toast('Payroll draft saved'); renderPayroll(main, query); } catch (er) { toast(errMsg(er), true); } };
  const ok = $('#prok', main); if (ok && !S.co.tsOnly && accCan('create', 'journal')) ok.onclick = async () => {
    if (!lines.length) return; const noWhy = lines.filter(l => num(l.otherDeduction) && !l.otherReason); if (noWhy.length) return toast(`Choose the reason for the other deduction of: ${noWhy.map(l => l.name).join(', ')}`, true); if (!(await confirmBox(`Approve payroll ${ym}: net pay ${fmt(T('net'))} for ${lines.length} employees, and post it to the books?`, 'Approve and post'))) return;
    try {
      const gr = T('gross'), net = T('net'), rec = T('recovery'), other = r2(T('otherDeduction') + T('absentDeduction'));
      const jl = [{ account: 'Salaries and wages', debit: r2(gr - T('absentDeduction')), credit: 0 }, { account: 'Salaries payable', debit: 0, credit: net }];
      if (rec) jl.push({ account: 'Employee advances', debit: 0, credit: rec });
      const advDed = r2(lines.reduce((a, l) => a + (toAdvances(l.otherReason) ? num(l.otherDeduction) : 0), 0)), incDed = r2(T('otherDeduction') - advDed);
      if (advDed) jl.push({ account: 'Employee advances', debit: 0, credit: advDed });
      if (incDed) jl.push({ account: 'Other income', debit: 0, credit: incDed });
      const n = nextNumber('journal');
      await saveDoc(newId(), { type: 'journal', date: monthEnd(ym), number: n.number, seq: n.seq, lines: jl, description: `Payroll ${ym}`, payrun: ym }, null);
      await saveRun('Approved'); toast('Payroll approved and posted'); renderPayroll(main, query);
    } catch (er) { toast(errMsg(er), true); }
  };
  const ps = $('#prslips', main); if (ps) ps.onclick = async e => {
    e.target.disabled = true;
    try { const blob = await makePdf(`<div class="doc">${lines.map(l => slipHtml(l, ym)).join('<div style="page-break-after:always"></div>')}</div>`); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = pdfName('Payslips', ym); a.click(); } catch (er) { toast(errMsg(er), true); }
    e.target.disabled = false;
  };
  main.querySelector('tbody').addEventListener('click', async e => {
    const b = e.target.closest('[data-slip]'); if (!b) return;
    if (S.dirty && !(await confirmBox('You have unsaved changes on this page. The payslip uses the last saved figures. Continue?', 'Continue'))) return;
    const l = calc(JSON.parse(JSON.stringify(run.d.lines))[+b.dataset.slip] || lines[+b.dataset.slip]); b.disabled = true;
    try { const blob = await makePdf(`<div class="doc">${slipHtml(l, ym)}</div>`); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = pdfName('Payslip ' + (l.name || l.empNo || ''), ym); a.click(); } catch (er) { toast(errMsg(er), true); }
    b.disabled = false;
  });
  const rl = $('#prreload', main); if (rl) rl.onclick = async () => {
    const keep = new Map(lines.map(l => [l.empId, l])), K = ['otHours', 'bonus', 'otherDeduction', 'otherReason', 'otherNote'];
    const fresh = draftLines(ym).map(n => { const o = keep.get(n.empId); if (o) { K.forEach(k => { if (o[k] !== undefined && o[k] !== '' && o[k] !== 0) n[k] = o[k]; }); if (num(o.absentDays) && num(o.absentDays) !== num(n.absentDays)) { n.absentDays = o.absentDays; n.absentDeduction = r2(r2(dayBase(n) / 30) * num(n.absentDays)); } } return calc(n); });
    lines = fresh; try { await saveRun('Draft'); toast('Reloaded from the employee records and saved'); renderPayroll(main, query); } catch (er) { toast(errMsg(er), true); }
  };
  const ro = $('#prreopen', main); if (ro) ro.onclick = async () => {
    if (!(await confirmBox(`Reopen payroll ${ym} to edit it? The salary journal posted for ${ym} is removed now and posted again when you approve.`, 'Reopen'))) return;
    try {
      for (const j of live().filter(x => x.d.type === 'journal' && x.d.payrun === ym)) await saveDoc(j.id, { ...j.d, deleted: true, deletedReason: `Payroll ${ym} reopened` }, j.version);
      await saveDoc(run.id, { ...run.d, status: 'Draft', reopenedAt: new Date().toISOString(), reopenedBy: S.user && S.user.email || '' }, run.version);
      toast(`Payroll ${ym} reopened`); renderPayroll(main, query);
    } catch (er) { toast(errMsg(er), true); }
  };
  const sf = $('#prsif', main); if (sf) sf.onclick = () => downloadSif(lines, ym);
}

function slipHtml(l, ym) {
  const row = (a, b) => `<tr><td>${a}</td><td style="text-align:right">${b}</td></tr>`;
  return `<div style="padding:10px 4px"><div class="cn" style="font-weight:700;font-size:16px">${esc(coName())}</div><h3 style="margin:4px 0">Payslip · ${esc(ym)}</h3>
    <p>${esc(l.name)} · ID ${esc(l.empNo)}${l.personalNo ? ' · MOHRE ' + esc(l.personalNo) : ''}</p>
    <table style="width:100%;border-collapse:collapse"><tbody>${row('Basic salary', fmt(l.basic))}${row('Allowances', fmt(l.allowances))}${num(l.transport) ? row('Transport allowance', fmt(l.transport)) : ''}${l.otAmount ? row(`Overtime (${l.otHours} h)`, fmt(l.otAmount)) : ''}${l.bonus ? row('Bonus', fmt(l.bonus)) : ''}
      ${row('<b>Gross</b>', `<b>${fmt(l.gross)}</b>`)}${l.absentDeduction ? row(`Absence / unpaid (${l.absentDays} d)`, '−' + fmt(l.absentDeduction)) : ''}${l.recovery ? row('Advance recovery', '−' + fmt(l.recovery)) : ''}${l.otherDeduction ? row(esc(dedLabel(l)), '−' + fmt(l.otherDeduction)) : ''}
      ${row('<b>Net pay (AED)</b>', `<b>${fmt(l.net)}</b>`)}</tbody></table><p class="small">Paid through WPS to ${esc(l.iban || '—')}.</p><p style="margin-top:30px">Employee signature: ______________________</p></div>`;
}

/* WPS Salary Information File: one EDR line per employee and one SCR control line (MOHRE format). Banks and exchange
   houses can add their own rules, so check the first file with the company's WPS agent. */
function downloadSif(lines, ym) {
  const s = st(), emp = clean(s.wpsEmployerId || ''), bank = clean(s.wpsBankCode || '');
  if (!/^\d{13}$/.test(emp)) return toast('Enter the 13-digit MOHRE employer ID and save the WPS details first.', true);
  if (!/^\d{9}$/.test(bank)) return toast('Enter the 9-digit routing code of the employer’s bank and save the WPS details first.', true);
  const bad = lines.filter(l => !l.iban || !l.personalNo || !/^\d{9}$/.test(String(l.routing || '')));
  if (bad.length) return toast(`Missing IBAN, MOHRE personal no. or 9-digit routing code for: ${bad.slice(0, 5).map(l => l.name).join(', ')}${bad.length > 5 ? '…' : ''}`, true);
  const from = `${ym}-01`, to = monthEnd(ym), n = new Date(), pad = x => String(x).padStart(2, '0');
  const edr = lines.map(l => ['EDR', String(l.personalNo).padStart(14, '0'), l.routing, String(l.iban).replace(/\s+/g, ''), from, to, String(l.days || 30), (r2(l.net - num(l.otAmount) - num(l.bonus))).toFixed(2), r2(num(l.otAmount) + num(l.bonus)).toFixed(2), String(r2(num(l.absentDays)))].join(','));
  const total = r2(lines.reduce((a, l) => a + l.net, 0));
  const scr = ['SCR', emp, bank, n.toISOString().slice(0, 10), pad(n.getHours()) + pad(n.getMinutes()), ym.slice(5) + ym.slice(0, 4), String(lines.length), total.toFixed(2), 'AED', clean(coName()).slice(0, 35)].join(',');
  const name = `${emp}${String(n.getFullYear()).slice(2)}${pad(n.getMonth() + 1)}${pad(n.getDate())}${pad(n.getHours())}${pad(n.getMinutes())}${pad(n.getSeconds())}.SIF`;
  const blob = new Blob([[...edr, scr].join('\r\n') + '\r\n'], { type: 'text/plain' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click(); toast(`WPS file ${name} downloaded. Check the first one with your bank or exchange house.`);
}

/* ---------------- gratuity and final settlement ---------------- */
export function gratuity(d, lastDay) {
  if (!d.joiningDate || !(num(d.basic) > 0)) return { years: 0, amount: 0 };
  const years = Math.max(0, daysBetween(d.joiningDate, lastDay) + 1) / 365, daily = num(d.basic) / 30;
  if (years < 1) return { years: r2(years), amount: 0 };
  const amt = years <= 5 ? 21 * daily * years : 21 * daily * 5 + 30 * daily * (years - 5);
  return { years: r2(years), amount: r2(Math.min(amt, num(d.basic) * 24)) };
}
export function renderGratuity(main, query) {
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const rows = staff().map(x => ({ x, g: gratuity(x.d, asOf) })), tot = r2(rows.reduce((s, r) => s + r.g.amount, 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Gratuity and final settlement</h1><p>${esc(coName())} · end-of-service liability as at ${dmy(asOf)}</p></div></div>
    <div class="period"><label class="f">As at<input type="date" id="grd" value="${asOf}"></label></div>
    <div class="figs"><div class="fig"><div class="v">${fmt(tot)}</div><div class="l">Gratuity liability (all employees)</div></div><div class="fig"><div class="v">${rows.length}</div><div class="l">Employees</div></div></div>
    <div class="tablewrap"><table><thead><tr><th>ID</th><th>Employee</th><th>Joined</th><th class="n">Years</th><th class="n">Basic</th><th class="n">Gratuity</th><th class="n">Leave balance</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.x.d.empNo || '')}</td><td>${esc(r.x.d.name)}</td><td>${dmy(r.x.d.joiningDate)}</td><td class="n">${r.g.years}</td><td class="n">${fmt(num(r.x.d.basic))}</td><td class="n">${fmt(r.g.amount)}</td><td class="n">${leaveBalance(r.x.id, asOf)}</td><td><button class="btn sm" data-fs="${r.x.id}">Final settlement</button></td></tr>`).join('')}</tbody></table></div>
    <div id="fsout"></div>
    <p class="small muted">Gratuity on basic salary: 21 days per year for the first 5 years, 30 days per year after; none under one year; capped at two years’ basic. Confirm special cases (unpaid leave, limited contracts, resignation terms) with HR or legal advice.</p>`;
  $('#grd', main).onchange = e => go(`${base()}/hr-gratuity?date=${e.target.value}`);
  $$('[data-fs]', main).forEach(b => b.onclick = () => {
    const x = S.co.byId.get(b.dataset.fs), last = prompt('Last working day (YYYY-MM-DD)', asOf); if (!last || !/^\d{4}-\d{2}-\d{2}$/.test(last)) return;
    const g = gratuity(x.d, last), bal = leaveBalance(x.id, last), leavePay = r2(Math.max(0, bal) * num(x.d.basic) / 30);
    const dayOfMonth = +last.slice(8), salaryDue = r2(gross(x.d) / 30 * dayOfMonth);
    const adv = r2(advances().filter(a => a.d.empId === x.id).reduce((s, a) => s + num(a.d.amount) - recovered(a.id), 0)), total = r2(salaryDue + leavePay + g.amount - adv);
    const row = (a, v) => `<tr><td>${a}</td><td class="n">${v}</td></tr>`;
    $('#fsout', main).innerHTML = `<div class="panel" style="padding:12px 14px;margin-top:12px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Final settlement · ${esc(x.d.name)}</h2><button class="btn" id="fsprint">🖨 Print</button></div>
      <table style="max-width:560px"><tbody>${row(`Salary for ${dayOfMonth} days of the last month`, fmt(salaryDue))}${row(`Leave encashment (${bal} days × basic ÷ 30)`, fmt(leavePay))}${row(`Gratuity (${g.years} years)`, fmt(g.amount))}${adv ? row('Less: advances and loans outstanding', '−' + fmt(adv)) : ''}${row('<b>Total payable (AED)</b>', `<b>${fmt(total)}</b>`)}</tbody></table>
      <p class="small muted">Joined ${dmy(x.d.joiningDate)} · last day ${dmy(last)} · basic ${fmt(num(x.d.basic))}. Add any other dues or deductions by hand before paying.</p></div>`;
    $('#fsprint', main).onclick = () => window.print();
  });
}
