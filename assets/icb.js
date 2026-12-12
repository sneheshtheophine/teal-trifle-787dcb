// Intercompany manpower billing (ARMS-style groups, feature 'icb', off unless ticked).
// All employees work for this (main) company and fill timesheets here, but some are on the visa of sister companies that keep
// their own books in Basix. Each month this page works out, per visa company, the salary earned as per timesheet
// (gross ÷ 30 × paid days), the overtime as per timesheet and the service charge, then posts:
//   • a tax invoice in the sister company (to this company), with the timesheet annexure, and
//   • the matching purchase bill here (from the sister company), same number, date, amount and VAT.
// Ids are fixed per month and company, so running a month again updates both entries instead of making new ones.
import { S, sb, E, $, $$, esc, fmt, fdate, today, toast, errMsg, st, coName, saveSettings, saveDoc, modal, confirmBox } from './core.js';
import { go, base } from './ui.js';
import { labourers, payMonth } from './timesheets.js';

const { num, r2, keyOf, clean } = E;
const live = t => E.liveDocs(S.co.docs).filter(x => x.d.type === t);
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const monthName = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
const cfg = () => st().icb || { companies: [], costLedger: 'Manpower supply cost' };
export const icbCompanies = () => (cfg().companies || []).filter(c => c && clean(c.name));
const trnOf = t => { const d = String(t || '').replace(/\D/g, ''); return d.length === 15 ? d : ''; };
const SVC = { pct: '% of salary + overtime', emp: 'AED per employee per month', day: 'AED per paid day' };
const docIdIn = (ym) => `icb_${S.co.key}_${ym.replace('-', '')}`;          // invoice id inside the sister company
const billId = (c, ym) => `icb_${c.key}_${ym.replace('-', '')}`;           // bill id here

/* ---------------- the month's figures ---------------- */
export function computeMonth(ym) {
  const from = `${ym}-01`, to = monthEnd(ym), pay = new Map(payMonth(ym).map(r => [r.l.id, r]));
  const byL = new Map();
  for (const x of live('timesheet')) {
    const d = x.d; if (d.date < from || d.date > to) continue;
    const r = byL.get(d.labourerId) || { P: 0, H: 0, A: 0, S: 0, L: 0, U: 0, PH: 0, n: 0, o1: 0, o2: 0 };
    const k = { present: 'P', halfday: 'H', absent: 'A', sick: 'S', leave: 'L', unpaid: 'U', holiday: 'PH' }[d.status]; if (k) r[k]++;
    r.n = r2(r.n + num(d.hours)); r.o1 = r2(r.o1 + num(d.ot125)); r.o2 = r2(r.o2 + num(d.ot150)); byL.set(d.labourerId, r);
  }
  const out = new Map(icbCompanies().map(c => [keyOf(c.name), { c, emps: [], salary: 0, ot: 0, svc: 0, net: 0, days: 0, hours: 0, otHours: 0 }]));
  const missing = [];
  for (const l of labourers()) {
    const g = out.get(keyOf(l.d.visaSponsor)); if (!g) continue;
    const a = byL.get(l.id); if (!a) continue;
    // money exactly as on "Salary and overtime": salary for the month − absent / unpaid deductions, plus overtime
    const pm = pay.get(l.id) || { salary: 0, ded: 0, otPay: 0, basic: 0, allow: 0 }, gross = r2(num(pm.basic) + num(pm.allow));
    const paid = a.P + a.H / 2 + a.S + a.L + a.PH;
    if (!gross) missing.push(l.d.name);
    const salary = r2(pm.salary - pm.ded), otPay = r2(pm.otPay);
    const c = g.c, sv = num(c.svcValue);
    const svc = r2(c.svcType === 'emp' ? (paid > 0 ? sv : 0) : c.svcType === 'day' ? sv * paid : (salary + otPay) * sv / 100);
    const e = { id: l.id, empNo: l.d.empNo || '', name: l.d.name, trade: l.d.trade || l.d.designation || '', paid, absent: a.A + a.U, hours: a.n, ot: r2(a.o1 + a.o2), gross, salary, otPay, svc, amount: r2(salary + otPay + svc) };
    g.emps.push(e); g.salary = r2(g.salary + salary); g.ot = r2(g.ot + otPay); g.svc = r2(g.svc + svc); g.net = r2(g.net + e.amount);
    g.days += paid; g.hours = r2(g.hours + a.n); g.otHours = r2(g.otHours + e.ot);
  }
  for (const g of out.values()) { g.lab = g.net; g.exp = []; g.expNet = 0; g.expVat = 0; }
  for (const g of out.values()) g.emps.sort((a, b) => String(a.empNo).localeCompare(String(b.empNo), undefined, { numeric: true }) || a.name.localeCompare(b.name));
  return { from, to, groups: [...out.values()], missing };
}
const vatOf = (g) => g.c.vat === false ? 0 : r2(g.lab * 0.05 + (g.expVat || 0));
const sigOf = g => `${g.emps.length}|${g.net}|${(g.exp || []).map(x => x.id).join(',')}`;

/* ---------------- expenses paid by a visa company, recharged on the monthly invoice ----------------
 * In the visa company, a purchase bill or payment can be ticked "Recharge to <main company>" (forms.js). Ticked expenses
 * dated up to the month end and not yet billed (or billed on this month's invoice) come here; each can be left out. */
const expOff = new Set();   // expense ids left out on this page (until the page is reloaded)
async function loadExpenses(M, ym) {
  for (const g of M.groups) {
    if (!g.c.key) continue;
    try {
      const B = await companyRow(g.c.key), path = `data/users/${B.cid}`;
      const { data, error } = await sb.from('docs').select('id,data').eq('register_key', g.c.key).eq('path', path).eq('data->recharge->>on', 'true').lte('data->>date', M.to).limit(2000);
      if (error) throw error;
      g.expAll = (data || []).filter(r => r.data.deleted !== true && ['purchase', 'payment'].includes(r.data.type) && (!r.data.recharge.billed || r.data.recharge.billed === docIdIn(ym)))
        .map(r => { const d = r.data, rc = d.recharge, amt = r2(rc.amount !== '' && rc.amount != null ? num(rc.amount) : num(d.net) || num(d.total));
          return { id: r.id, type: d.type, date: d.date, number: d.number || '', party: d.party || '', desc: clean(rc.desc) || clean(d.description) || clean(d.party) || 'Expense', emps: clean(rc.emps), amount: amt, vat5: rc.vat !== '0', billed: rc.billed || '' }; })
        .sort((a, b) => a.date.localeCompare(b.date));
    } catch (e) { g.expErr = errMsg(e); g.expAll = []; }
    applyExp(g);
  }
}
function applyExp(g) {
  g.exp = (g.expAll || []).filter(x => !expOff.has(x.id));
  g.expNet = r2(g.exp.reduce((t, x) => t + x.amount, 0)); g.expVat = r2(g.exp.reduce((t, x) => t + (x.vat5 ? x.amount * 0.05 : 0), 0));
  g.net = r2(g.lab + g.expNet);
}
async function markExpenses(g, ym, number) {
  const B = await companyRow(g.c.key), path = `data/users/${B.cid}`, iid = docIdIn(ym), inc = new Set(g.exp.map(x => x.id));
  for (const x of g.expAll || []) {
    const want = inc.has(x.id) ? iid : '';
    if ((x.billed || '') === want) continue;
    const { data } = await sb.from('docs').select('data,version').eq('register_key', g.c.key).eq('path', path).eq('id', x.id);
    if (!data || !data[0]) continue;
    const d = data[0].data; d.recharge = { ...(d.recharge || {}), billed: want, billedNo: want ? number : '' };
    await sb.from('docs').update({ data: d }).eq('register_key', g.c.key).eq('path', path).eq('id', x.id).eq('version', data[0].version);
  }
}
function itemsOf(g, ym) {
  const m = monthName(ym), L = [];
  if (g.salary) L.push({ description: `Manpower supply: salaries as per timesheet, ${m} (${g.emps.length} employees, ${g.days} paid days, ${g.hours} normal hours)`, qty: 1, unit: '', rate: g.salary, amount: g.salary });
  if (g.ot) L.push({ description: `Overtime as per timesheet, ${m} (${g.otHours} hours)`, qty: 1, unit: '', rate: g.ot, amount: g.ot });
  if (g.svc) L.push({ description: `Service charges, ${m}${g.c.svcType === 'pct' ? ` (${num(g.c.svcValue)}%)` : ''}`, qty: 1, unit: '', rate: g.svc, amount: g.svc });
  for (const x of g.exp || []) L.push({ description: `Recharge of expenses: ${x.desc}${x.emps ? ` (${x.emps})` : ''}${x.number ? `, ref ${x.number}` : ''} dated ${fdate(x.date)}${x.vat5 ? '' : ' (paid on your behalf, no VAT)'}`, qty: 1, unit: '', rate: x.amount, amount: x.amount });
  return L;
}

/* ---------------- posting ---------------- */
async function companyRow(key) {
  const { data, error } = await sb.from('docs').select('id,data').eq('register_key', key).eq('path', 'registry');
  if (error) throw error;
  const rd = (data || []).find(r => r.data && r.data.primary) || (data || [])[0];
  if (!rd) throw new Error(`Company "${key}" has no settings yet. Open it once in Basix first.`);
  return { cid: rd.id, s: rd.data || {} };
}
async function nextInvNo(key, path, s) {
  const prefix = s.invPrefix || 'INV-';
  const { data, error } = await sb.from('docs').select('data->>number').eq('register_key', key).eq('path', path).eq('data->>type', 'sales').limit(5000);
  if (error) throw error;
  let max = 0, width = 4;
  for (const r of data || []) { const n = String(r.number || ''); if (!n.startsWith(prefix)) continue; const m = n.slice(prefix.length).match(/^(\d+)$/); if (m) { if (+m[1] > max) max = +m[1]; width = m[1].length; } }
  return prefix + String(max + 1).padStart(width, '0');
}
async function postGroup(g, ym, to) {
  const c = g.c; if (!c.key) throw new Error(`Choose the Basix company for ${c.name} in Setup first.`);
  if (c.key === S.co.key) throw new Error(`${c.name} cannot be this same company.`);
  const B = await companyRow(c.key), path = `data/users/${B.cid}`, me = st(), now = new Date().toISOString(), who = S.user.email;
  const Aname = clean(me.legalName || me.companyName || coName()), Bname = clean(c.name);
  const vat = vatOf(g), total = r2(g.net + vat), items = itemsOf(g, ym), icb = { from: S.co.key, to: c.key, month: ym, sig: sigOf(g), employees: g.emps.map(e => ({ empNo: e.empNo, name: e.name, paid: e.paid, hours: e.hours, ot: e.ot, salary: e.salary, otPay: e.otPay, svc: e.svc, amount: e.amount })), expenses: (g.exp || []).map(x => ({ id: x.id, number: x.number, date: x.date, desc: x.desc, emps: x.emps, amount: x.amount, vat5: x.vat5 })) };
  // 1. customer in the sister company, once
  const pid = `icbp_${S.co.key}`;
  const { data: px } = await sb.from('docs').select('id').eq('register_key', c.key).eq('path', path).eq('id', pid);
  if (!px || !px.length) {
    const { error } = await sb.from('docs').insert({ register_key: c.key, path, id: pid, data: { type: 'party', name: Aname, legalName: Aname, side: 'customer', trn: trnOf(me.trn), address: me.address || '', emirate: E.emirateOf(me.emirate || me.address || '') || '', country: 'United Arab Emirates', intercompany: S.co.key, createdAt: now, createdBy: who, updatedAt: now, updatedBy: who } });
    if (error) throw new Error(`${Bname}: ${errMsg(error)} (this login needs access to ${Bname} in Basix)`);
  }
  // 2. the invoice in the sister company (kept number, payments and settlement on re-run)
  const iid = docIdIn(ym);
  const { data: ix, error: e1 } = await sb.from('docs').select('id,data,version').eq('register_key', c.key).eq('path', path).eq('id', iid);
  if (e1) throw e1;
  const old = ix && ix[0] ? ix[0].data : null;
  const number = old && old.number ? old.number : await nextInvNo(c.key, path, B.s);
  const inv = { ...(old || {}), type: 'sales', number, date: to, party: Aname, partyTrn: me.trn || '', partyEmirate: E.emirateOf(me.emirate || me.address || '') || '', rate: vat ? '5' : '0', items, lines: [], net: g.net, vat, total,
    incomeLines: [{ account: c.income || 'Manpower supply income', amount: 0 }], account: '', mode: '', cashAccount: '', costCentre: '', status: old ? old.status : 'unpaid', allocations: old ? (old.allocations || []) : [],
    description: `Manpower supply for ${monthName(ym)} as per attached timesheet`, reviewed: true, autoNumber: false, icb, deleted: false,
    updatedAt: now, updatedBy: who, createdAt: old ? old.createdAt : now, createdBy: old ? old.createdBy : who, edits: [...((old && old.edits) || []).slice(-19), { at: now, by: who, reason: old ? 'Intercompany billing re-run' : 'Intercompany billing' }] };
  if (ix && ix[0]) { const { error } = await sb.from('docs').update({ data: inv }).eq('register_key', c.key).eq('path', path).eq('id', iid).eq('version', ix[0].version); if (error) throw error; }
  else { const { error } = await sb.from('docs').insert({ register_key: c.key, path, id: iid, data: inv }); if (error) throw new Error(`${Bname}: ${errMsg(error)}`); }
  // 3. supplier here, once; 4. the matching bill here
  const sid = `icbp_${c.key}`;
  if (!S.co.byId.has(sid)) await saveDoc(sid, { type: 'party', name: Bname, legalName: Bname, side: 'supplier', trn: trnOf(c.trn || B.s.trn), address: B.s.address || '', country: 'United Arab Emirates', intercompany: c.key });
  const bid = billId(c, ym), bx = S.co.byId.get(bid);
  const bill = { ...(bx ? bx.d : {}), type: 'purchase', number, date: to, party: Bname, partyTrn: c.trn || B.s.trn || '', rate: vat ? '5' : '0', items, lines: [], net: g.net, vat, total,
    account: cfg().costLedger || 'Manpower supply cost', mode: '', cashAccount: '', costCentre: '', status: bx ? bx.d.status : 'unpaid', allocations: bx ? (bx.d.allocations || []) : [],
    description: `Manpower supply from ${Bname} for ${monthName(ym)} (intercompany, as per timesheet)`, reviewed: true, icb: { ...icb, employees: undefined }, deleted: false };
  await saveDoc(bid, bill, bx ? bx.version : null);
  await markExpenses(g, ym, number);
  return { number, total };
}

/* ---------------- printing the invoice with its annexure ---------------- */
async function printGroup(g, ym, to) {
  const c = g.c; let s = {}, number = '(not generated)';
  try { if (c.key) { const B = await companyRow(c.key); s = B.s; const { data } = await sb.from('docs').select('data->>number').eq('register_key', c.key).eq('path', `data/users/${B.cid}`).eq('id', docIdIn(ym)); if (data && data[0]) number = data[0].number; } } catch (_) { /* print with what we have */ }
  const me = st(), vat = vatOf(g), total = r2(g.net + vat), items = itemsOf(g, ym), logo = s.logo ? `<img src="${esc(s.logo)}" style="max-height:70px">` : '';
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print', true);
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(number)} ${esc(c.name)}</title><style>
    body{font:12px/1.4 Arial,sans-serif;color:#111;margin:24px}h1{font-size:20px;text-align:center;margin:0 0 12px;color:#0f4c5c}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:5px 6px;text-align:left}th{background:#eef4f5}td.n,th.n{text-align:right}
    .hd{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #0f4c5c;padding-bottom:8px;margin-bottom:10px}.two{display:flex;gap:20px;margin-bottom:10px}.two>div{flex:1;border:1px solid #ddd;padding:8px}
    .tot{width:300px;margin:8px 0 0 auto}.tot td{border:none;padding:3px 6px}.big td{font-weight:700;border-top:2px solid #0f4c5c}.pb{page-break-before:always}@page{size:A4;margin:12mm}</style></head><body>
    <h1>TAX INVOICE</h1>
    <div class="hd"><div>${logo}<div style="font-size:16px;font-weight:700">${esc(s.legalName || s.companyName || c.name)}</div>${esc(s.address || '')}<br>TRN: ${esc(c.trn || s.trn || '')}</div>
      <div style="text-align:right">Invoice no: <b>${esc(number)}</b><br>Date: ${fdate(to)}<br>Period: ${fdate(`${ym}-01`)} to ${fdate(to)}</div></div>
    <div class="two"><div><b>Bill to</b><br>${esc(me.legalName || me.companyName || coName())}<br>${esc(me.address || '')}<br>TRN: ${esc(me.trn || '')}</div><div><b>Details</b><br>Manpower supply as per timesheet<br>${g.emps.length} employees · ${g.days} paid days · ${g.otHours} OT hours</div></div>
    <table><thead><tr><th>#</th><th>Description</th><th class="n">Amount (AED)</th></tr></thead><tbody>${items.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td class="n">${fmt(l.amount)}</td></tr>`).join('')}</tbody></table>
    <table class="tot"><tr><td>Taxable amount</td><td class="n">${fmt(g.net)}</td></tr><tr><td>VAT</td><td class="n">${fmt(vat)}</td></tr><tr class="big"><td>Total AED</td><td class="n">${fmt(total)}</td></tr></table>
    <p>${esc(E.amountInWords(total))}</p>
    <div class="pb"></div><h1 style="font-size:16px">Annexure: timesheet summary, ${esc(monthName(ym))}</h1>
    <table><thead><tr><th>#</th><th>Emp ID</th><th>Name</th><th>Trade</th><th class="n">Paid days</th><th class="n">Absent / unpaid</th><th class="n">Normal h</th><th class="n">OT h</th><th class="n">Gross / month</th><th class="n">Salary earned</th><th class="n">OT pay</th><th class="n">Service charge</th><th class="n">Amount</th></tr></thead>
    <tbody>${g.emps.map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.empNo)}</td><td>${esc(e.name)}</td><td>${esc(e.trade)}</td><td class="n">${e.paid}</td><td class="n">${e.absent || ''}</td><td class="n">${e.hours}</td><td class="n">${e.ot || ''}</td><td class="n">${fmt(e.gross)}</td><td class="n">${fmt(e.salary)}</td><td class="n">${fmt(e.otPay)}</td><td class="n">${fmt(e.svc)}</td><td class="n">${fmt(e.amount)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th colspan="4">Total (${g.emps.length})</th><th class="n">${g.days}</th><th></th><th class="n">${g.hours}</th><th class="n">${g.otHours}</th><th></th><th class="n">${fmt(g.salary)}</th><th class="n">${fmt(g.ot)}</th><th class="n">${fmt(g.svc)}</th><th class="n">${fmt(g.lab)}</th></tr></tfoot></table>
    ${(g.exp || []).length ? `<h1 style="font-size:16px;margin-top:18px">Annexure: expenses recharged</h1><table><thead><tr><th>#</th><th>Date</th><th>Ref</th><th>Paid to</th><th>Description</th><th>Employee</th><th class="n">Amount</th><th class="n">VAT</th></tr></thead>
      <tbody>${g.exp.map((x, i) => `<tr><td>${i + 1}</td><td>${fdate(x.date)}</td><td>${esc(x.number)}</td><td>${esc(x.party)}</td><td>${esc(x.desc)}</td><td>${esc(x.emps)}</td><td class="n">${fmt(x.amount)}</td><td class="n">${x.vat5 && g.c.vat !== false ? fmt(r2(x.amount * 0.05)) : 'No VAT'}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="6">Total expenses</th><th class="n">${fmt(g.expNet)}</th><th class="n">${fmt(g.expVat)}</th></tr></tfoot></table>` : ''}
    <p style="font-size:11px;color:#555">Salary earned = monthly salary (basic + allowances) less absent and unpaid-leave days, as per timesheet. Overtime = basic ÷ 30 ÷ normal hours × (OT 125% h × 1.25 + OT 150% h × 1.5). Same figures as the Salary and overtime sheet.</p>
    <script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------------- the page ---------------- */
export async function renderIcb(main, query) {
  const ym = /^\d{4}-\d{2}$/.test(query.get('m') || '') ? query.get('m') : prevMonth(), tab = query.get('tab') || 'bill';
  document.title = `Intercompany billing | ${coName()} | Basix`;
  const C = icbCompanies(), url = (t, m = ym) => `${base()}/icb?m=${m}&tab=${t}`;
  const tabs = `<div class="row noprint" style="gap:6px;margin-bottom:12px">${[['bill', 'Monthly billing'], ['emps', 'Employees by visa company'], ['setup', 'Setup']].map(([k, l]) => `<a class="btn sm ${tab === k ? 'primary' : ''}" data-link href="${url(k)}">${l}</a>`).join('')}</div>`;
  const head = `<div class="pagehead"><div class="grow"><h1>Intercompany billing</h1><p>${esc(coName())} · employees on sister companies' visas, billed monthly as per timesheet</p></div></div>${tabs}`;
  if (tab === 'setup' || !C.length) return setup(main, head, !C.length && tab !== 'setup');
  if (tab === 'emps') return empsTab(main, head);
  const M = computeMonth(ym);
  main.innerHTML = `${head}<p class="muted">Loading expenses of the visa companies…</p>`;
  await loadExpenses(M, ym);
  // what is already posted (bills here carry the signature of what was billed)
  const posted = new Map(M.groups.map(g => { const b = S.co.byId.get(billId(g.c, ym)); return [g.c.name, b && b.d.deleted !== true ? b.d : null]; }));
  const T = f => r2(M.groups.reduce((s, g) => s + f(g), 0));
  const unassigned = labourers().filter(l => !l.d.visaSponsor || !C.some(c => keyOf(c.name) === keyOf(l.d.visaSponsor))).length;
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><label class="f" style="flex-direction:row;align-items:center;gap:6px">Month <input type="month" id="icm" value="${ym}" style="max-width:170px"></label>
      <span class="grow"></span><button class="btn primary" id="icgen">Generate invoices for ${esc(monthName(ym))}</button></div>
    ${M.missing.length ? `<div class="note warn">${M.missing.length} employee(s) have no salary set, so their salary is billed as 0: ${esc(M.missing.slice(0, 8).join(', '))}${M.missing.length > 8 ? '…' : ''}. Set it in Salary and overtime.</div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>Visa company</th><th class="n">Employees</th><th class="n">Paid days</th><th class="n">Normal h</th><th class="n">OT h</th><th class="n">Salary</th><th class="n">Overtime</th><th class="n">Service charge</th><th class="n">Expenses</th><th class="n">Taxable</th><th class="n">VAT</th><th class="n">Total</th><th>Invoice</th><th class="noprint"></th></tr></thead><tbody>
    ${M.groups.map((g, i) => { const p = posted.get(g.c.name), vat = vatOf(g), stale = p && p.icb && p.icb.sig !== sigOf(g);
      const st8 = !g.emps.length && !g.exp.length ? '<span class="muted small">no timesheets</span>' : !p ? '<span class="badge red">not generated</span>' : stale ? `<span class="badge amber">${esc(p.number)} · timesheet changed, generate again</span>` : `<span class="badge green">${esc(p.number)} · posted</span>`;
      return `<tr><td><b>${esc(g.c.name)}</b>${g.c.key ? '' : '<br><span class="badge red">no Basix company chosen</span>'}</td><td class="n">${g.emps.length}</td><td class="n">${g.days}</td><td class="n">${g.hours}</td><td class="n">${g.otHours}</td><td class="n">${fmt(g.salary)}</td><td class="n">${fmt(g.ot)}</td><td class="n">${fmt(g.svc)}</td><td class="n">${fmt(g.expNet)}</td><td class="n">${fmt(g.net)}</td><td class="n">${fmt(vat)}</td><td class="n"><b>${fmt(r2(g.net + vat))}</b></td><td>${st8}</td>
        <td class="noprint nowrap">${g.emps.length || g.exp.length ? `<button class="btn sm" data-det="${i}">Employees</button> <button class="btn sm" data-prt="${i}">Print invoice + annexure</button>` : ''}</td></tr>`; }).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="n">${T(g => g.emps.length)}</td><td class="n">${T(g => g.days)}</td><td class="n">${T(g => g.hours)}</td><td class="n">${T(g => g.otHours)}</td><td class="n">${fmt(T(g => g.salary))}</td><td class="n">${fmt(T(g => g.ot))}</td><td class="n">${fmt(T(g => g.svc))}</td><td class="n">${fmt(T(g => g.expNet))}</td><td class="n">${fmt(T(g => g.net))}</td><td class="n">${fmt(T(vatOf))}</td><td class="n">${fmt(T(g => r2(g.net + vatOf(g))))}</td><td colspan="2"></td></tr></tfoot></table></div>
    ${M.groups.some(g => (g.expAll || []).length || g.expErr) ? `<h2>Expenses to recharge</h2><p class="small muted">Bills and payments ticked "Recharge" in each visa company, up to ${fdate(M.to)}, not yet billed. Untick to leave one out of this month's invoice (it stays for next month).</p>
      <div class="tablewrap"><table><thead><tr><th class="noprint">Include</th><th>Visa company</th><th>Date</th><th>Ref</th><th>Paid to</th><th>Description</th><th>Employee</th><th class="n">Amount</th><th>VAT</th></tr></thead><tbody>
      ${M.groups.map(g => (g.expErr ? `<tr><td colspan="9" class="note warn">${esc(g.c.name)}: ${esc(g.expErr)}</td></tr>` : '') + (g.expAll || []).map(x => `<tr><td class="noprint"><input type="checkbox" data-ex="${esc(x.id)}" ${expOff.has(x.id) ? '' : 'checked'}></td><td>${esc(g.c.name)}</td><td class="nowrap">${fdate(x.date)}</td><td class="small">${esc(x.number)}</td><td class="small">${esc(x.party)}</td><td>${esc(x.desc)}</td><td class="small">${esc(x.emps)}</td><td class="n">${fmt(x.amount)}</td><td class="small">${x.vat5 ? '5%' : 'No VAT'}</td></tr>`).join('')).join('')}
      </tbody></table></div>` : ''}
    <p class="small muted">Generating posts, for each visa company, a tax invoice in that company's books (customer: ${esc(coName())}) and the matching purchase bill here, dated ${fdate(M.to)}. Running a month again updates both entries; payments already recorded stay. ${unassigned ? `${unassigned} employee(s) are on this company's own visa or have no visa company, and are not billed.` : ''} Every posting is in the Activity log.</p>`;
  $('#icm', main).onchange = e => e.target.value && go(url('bill', e.target.value));
  $$('[data-ex]', main).forEach(c => c.onchange = () => { if (c.checked) expOff.delete(c.dataset.ex); else expOff.add(c.dataset.ex); renderIcb(main, query); });
  $$('[data-det]', main).forEach(b => b.onclick = () => { const g = M.groups[+b.dataset.det];
    modal(`<h2 style="margin-top:0">${esc(g.c.name)} · ${esc(monthName(ym))}</h2><div class="tablewrap" style="max-height:60vh"><table><thead><tr><th>ID</th><th>Name</th><th class="n">Paid days</th><th class="n">Normal h</th><th class="n">OT h</th><th class="n">Salary</th><th class="n">OT pay</th><th class="n">Service</th><th class="n">Amount</th></tr></thead><tbody>
      ${g.emps.map(e => `<tr><td class="small">${esc(e.empNo)}</td><td>${esc(e.name)}</td><td class="n">${e.paid}</td><td class="n">${e.hours}</td><td class="n">${e.ot || ''}</td><td class="n">${fmt(e.salary)}</td><td class="n">${fmt(e.otPay)}</td><td class="n">${fmt(e.svc)}</td><td class="n">${fmt(e.amount)}</td></tr>`).join('')}</tbody></table></div>
      ${g.exp.length ? `<p><b>Expenses recharged:</b> ${g.exp.length}, AED ${fmt(g.expNet)}</p>` : ''}
      <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`, { wide: true }); });
  $$('[data-prt]', main).forEach(b => b.onclick = () => printGroup(M.groups[+b.dataset.prt], ym, M.to));
  $('#icgen', main).onclick = async () => {
    const todo = M.groups.filter(g => g.emps.length || g.exp.length);
    if (!todo.length) return toast('No timesheets or expenses for the visa companies in this month', true);
    if (!(await confirmBox(`Post ${todo.length} intercompany invoice(s) for ${monthName(ym)}? Each goes into the visa company's books, with the matching bill here.`, 'Generate'))) return;
    const btn = $('#icgen', main); btn.disabled = true; const done = [], bad = [];
    for (const g of todo) { btn.textContent = `Posting ${g.c.name}…`; try { const r = await postGroup(g, ym, M.to); done.push(`${g.c.name}: ${r.number} (AED ${fmt(r.total)})`); } catch (e) { bad.push(`${g.c.name}: ${errMsg(e)}`); } }
    modal(`<h2 style="margin-top:0">Intercompany billing, ${esc(monthName(ym))}</h2>${done.length ? `<p><b>Posted</b></p><ul>${done.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${bad.length ? `<div class="note warn"><b>Not posted</b><ul>${bad.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="row" style="justify-content:flex-end"><button class="btn primary" data-close>OK</button></div>`);
    renderIcb(main, query);
  };
}

function setup(main, head, first) {
  const c0 = cfg(), rows = (c0.companies || []).length ? c0.companies : [{}, {}, {}];
  const regs = (S.regs || []).filter(r => r.key !== S.co.key).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const row = (c = {}, i) => `<tr data-r="${i}"><td><input data-c="name" value="${esc(c.name || '')}" placeholder="Legal name, as on visas"></td>
    <td><select data-c="key"><option value="">Choose…</option>${regs.map(r => `<option value="${esc(r.key)}" ${c.key === r.key ? 'selected' : ''}>${esc(r.name)} (${esc(r.key)})</option>`).join('')}</select></td>
    <td><input data-c="trn" value="${esc(c.trn || '')}" placeholder="15 digits" style="max-width:150px"></td>
    <td><select data-c="svcType">${Object.entries(SVC).map(([k, l]) => `<option value="${k}" ${(c.svcType || 'pct') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><input data-c="svcValue" type="number" step="any" value="${esc(c.svcValue ?? '')}" style="max-width:100px"></td>
    <td><input data-c="income" value="${esc(c.income || 'Manpower supply income')}"></td>
    <td><label class="check"><input type="checkbox" data-c="vat" ${c.vat === false ? '' : 'checked'}> 5%</label></td><td><button class="btn sm" data-rm>✕</button></td></tr>`;
  main.innerHTML = `${head}${first ? '<div class="note">Set up the visa companies first.</div>' : ''}
    <section class="panel" style="padding:12px 14px"><h3 style="margin-top:0">Visa companies</h3>
    <p class="small muted">Each visa company keeps its own books in Basix: create it on the master register first, then choose it here. The name must match the employee's "Visa sponsor".</p>
    <div class="tablewrap"><table><thead><tr><th>Company name</th><th>Basix company</th><th>TRN</th><th>Service charge</th><th>Value</th><th>Income ledger (in that company)</th><th>VAT</th><th></th></tr></thead><tbody id="icrows">${rows.map(row).join('')}</tbody></table></div>
    <button class="btn sm" id="icadd" style="margin-top:6px">+ Add company</button>
    <div class="grid" style="margin-top:12px"><label class="f">Cost ledger here (main company)<input id="iccost" value="${esc(c0.costLedger || 'Manpower supply cost')}"></label></div>
    <div style="margin-top:12px"><button class="btn primary" id="icsave">Save setup</button></div></section>`;
  const bindRm = () => $$('[data-rm]', main).forEach(b => b.onclick = () => b.closest('tr').remove());
  bindRm();
  $('#icadd', main).onclick = () => { const tb = $('#icrows', main); tb.insertAdjacentHTML('beforeend', row({}, tb.children.length)); bindRm(); };
  $('#icsave', main).onclick = async () => {
    const companies = $$('#icrows tr', main).map(tr => { const g = k => $(`[data-c="${k}"]`, tr); return { name: clean(g('name').value), key: g('key').value, trn: clean(g('trn').value), svcType: g('svcType').value, svcValue: num(g('svcValue').value), income: clean(g('income').value) || 'Manpower supply income', vat: g('vat').checked }; }).filter(c => c.name);
    const keys = companies.map(c => c.key).filter(Boolean); if (new Set(keys).size !== keys.length) return toast('Each visa company needs its own Basix company', true);
    try { await saveSettings({ ...st(), icb: { companies, costLedger: clean($('#iccost', main).value) || 'Manpower supply cost' } });
      const parent = { key: S.co.key, name: clean(st().legalName || st().companyName || coName()) }, bad = [];
      for (const c of companies.filter(c => c.key)) {   // each visa company learns its main company, so its bills and payments can be ticked "Recharge"
        try { const { data } = await sb.from('docs').select('id,data,version').eq('register_key', c.key).eq('path', 'registry');
          const rd = (data || []).find(r => r.data && r.data.primary) || (data || [])[0]; if (!rd) { bad.push(c.name); continue; }
          if (rd.data.icbParent && rd.data.icbParent.key === parent.key) continue;
          const { error } = await sb.from('docs').update({ data: { ...rd.data, icbParent: parent } }).eq('register_key', c.key).eq('path', 'registry').eq('id', rd.id).eq('version', rd.version); if (error) bad.push(c.name);
        } catch (_) { bad.push(c.name); } }
      toast(bad.length ? `Setup saved. Could not link: ${bad.join(', ')} (open each once, and use a login with access)` : 'Setup saved', !!bad.length); go(`${base()}/icb?tab=emps`); } catch (e) { toast(errMsg(e), true); }
  };
}

function empsTab(main, head) {
  const C = icbCompanies(), own = coName();
  const L = labourers().sort((a, b) => String(a.d.empNo || '').localeCompare(String(b.d.empNo || ''), undefined, { numeric: true }));
  const cnt = n => L.filter(l => keyOf(l.d.visaSponsor) === keyOf(n)).length;
  main.innerHTML = `${head}
    <div class="figs">${C.map(c => `<div class="fig"><div class="v">${cnt(c.name)}</div><div class="l">${esc(c.name)}</div></div>`).join('')}<div class="fig"><div class="v">${L.length - C.reduce((s, c) => s + cnt(c.name), 0)}</div><div class="l">${esc(own)} / not set</div></div></div>
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;margin:8px 0"><input id="iefind" type="search" placeholder="🔍 Search name or ID" style="max-width:280px">
      <select id="ieall"><option value="">Set ticked employees to…</option><option value="-">${esc(own)} (own visa)</option>${C.map(c => `<option>${esc(c.name)}</option>`).join('')}</select><button class="btn" id="ieapply">Apply to ticked</button></div>
    <div class="tablewrap"><table><thead><tr><th><input type="checkbox" id="iechk"></th><th>ID</th><th>Name</th><th>Trade</th><th>Visa company</th></tr></thead><tbody>
    ${L.map(l => `<tr data-n="${esc(`${l.d.name} ${l.d.empNo || ''}`.toLowerCase())}"><td><input type="checkbox" data-t="${esc(l.id)}"></td><td class="small">${esc(l.d.empNo || '')}</td><td>${esc(l.d.name)}</td><td class="small">${esc(l.d.trade || l.d.designation || '')}</td>
      <td><select data-v="${esc(l.id)}"><option value="">${esc(own)} (own visa)</option>${C.map(c => `<option ${keyOf(c.name) === keyOf(l.d.visaSponsor) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No employees yet.</td></tr>'}</tbody></table></div>
    <p class="small muted">Saved straight away. This is the same "Visa sponsor" field as in the employee master.</p>`;
  const save = async (id, v) => { const x = S.co.byId.get(id); if (!x) return; await saveDoc(id, { ...x.d, visaSponsor: v }, x.version); };
  $$('[data-v]', main).forEach(s => s.onchange = async () => { try { await save(s.dataset.v, s.value); toast('Saved'); } catch (e) { toast(errMsg(e), true); } });
  $('#iefind', main).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tbody tr[data-n]', main).forEach(tr => { tr.style.display = !q || tr.dataset.n.includes(q) ? '' : 'none'; }); };
  $('#iechk', main).onchange = e => $$('[data-t]', main).forEach(c => { if (c.closest('tr').style.display !== 'none') c.checked = e.target.checked; });
  $('#ieapply', main).onclick = async () => {
    const v = $('#ieall', main).value; if (!v) return toast('Choose a visa company', true);
    const ids = $$('[data-t]:checked', main).map(c => c.dataset.t); if (!ids.length) return toast('Tick employees first', true);
    const b = $('#ieapply', main); b.disabled = true; let n = 0;
    for (const id of ids) { try { await save(id, v === '-' ? '' : v); n++; b.textContent = `Saving ${n}/${ids.length}…`; } catch (e) { toast(errMsg(e), true); break; } }
    toast(`${n} employee(s) updated`); go(`${base()}/icb?tab=emps`);
  };
}
