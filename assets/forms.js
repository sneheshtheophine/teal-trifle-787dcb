import { billFromLpo } from './lpo.js';
import { S, sb, E, $, $$, esc, fmt, fmtz, fdate, today, newId, toast, confirmBox, errMsg, modal, download,
  ctx, st, vatReg, einvOn, ccOn, platesOn, platesOf, platesIn, ownershipById, ownershipsOf, ownCashOf, ownershipOfPlate, coName, saveDoc, patchDoc, saveSettings, uploadAttachment, openAttachment, fileToB64, nextNumber, ownerSeries, rpReviewOn, rpReviewers, isRpReviewer, partnersOn, partnerList, partnerName, UNITS } from './core.js';
import { readBill } from './billreader.js';
import { periodBar, bindPeriod, inPeriod, go, base, orderBtn, bindOrder } from './ui.js';
import { decorateList, formNote } from './tallysync.js';
import { panelHtml, bindPanel } from './attach.js';
import { whoLine, showHistory, canAudit } from './audit.js';
import { pdfButtons, bindPdf, pdfName } from './voucherpdf.js';
import { needsAll, listBadge, approvalBox, bindApprovalBox } from './approvals.js';
import { partyFill, partyHint, partyOf, dueFrom, creditCheck, trnCheck, billToHtml, voucherPartyHtml, termsLabel } from './parties.js';
import { bindAddNew } from './addnew.js';
import { bindMobilePick } from './mobilepick.js';
import { featureOn } from './features.js';
import { accCan } from './access.js';
import { openEstimates, quoteFromEstimate } from './jobs.js';
import { openJobOrders, createJobOrder } from './joborders.js';
import { invoiceBanks } from './bankacc.js';
import { isArms, armsQuoteDoc, ARMS_QUOTE_TERMS } from './armsquote.js';
import { CURRENCIES, aedRate, curName } from './fx.js';
import { printSlip, sunmiSlipOn, SLIP_TYPES } from './pos.js';
window.__ezbDirty = () => { S.dirty = true; };

const { num, r2, clean, keyOf } = E;
const CFG_FIRM = () => 'your accountant';
const PAY_TERMS = ['Advance 50% and balance 50% after implementation', '100% advance', 'Advance 30% and balance 70% on delivery', 'Due on receipt', '30 days from invoice date', '60 days from invoice date', 'Payment on completion of work'];
const MODES = ['Credit', 'Cash', 'Bank transfer', 'Card', 'Cheque'];
let chatAutoPost = false;   // set when the chat's Post entry opened this form
const RATES = [['5', 'Standard 5%'], ['0', 'Zero-rated 0%'], ['exempt', 'Exempt'], ['none', 'Out of scope / no VAT']];
const PAGE_TYPE = Object.fromEntries(Object.entries(E.TYPES).map(([t, v]) => [v.page, t]));
export const typeOfPage = p => PAGE_TYPE[p];

/* ====================== lists ====================== */
/** Delivery orders → one invoice: choose the customer, tick its open delivery orders, then a draft invoice opens with all their lines */
function multiDelivery() {
  const open = E.liveDocs(S.co.docs).filter(x => x.d.type === 'delivery' && !x.d.invoiceId && x.d.approval !== 'pending' && x.d.approval !== 'rejected');
  const byParty = new Map(); for (const x of open) { const k = String(x.d.party || '').trim(); if (k) byParty.set(k, [...(byParty.get(k) || []), x]); }
  if (!byParty.size) return toast('No delivery orders waiting for an invoice.', true);
  const parties = [...byParty.keys()].sort((a, b) => a.localeCompare(b));
  const m = modal(`<h2 style="margin-top:0">Invoice several delivery orders</h2>
    <label class="f">Customer<select id="dm_p">${parties.map(p => `<option value="${esc(p)}">${esc(p)} · ${byParty.get(p).length} open</option>`).join('')}</select></label>
    <div id="dm_list" style="margin-top:10px"></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dm_go">Make one invoice</button></div>`, { wide: true });
  const draw = () => {
    const L = byParty.get($('#dm_p', m.el).value).sort((a, b) => String(a.d.date || '').localeCompare(String(b.d.date || '')) || String(a.d.number || '').localeCompare(String(b.d.number || ''), undefined, { numeric: true }));
    $('#dm_list', m.el).innerHTML = `<div class="row" style="gap:6px;margin-bottom:6px"><button type="button" class="btn sm" id="dm_all">Tick all</button><button type="button" class="btn sm" id="dm_none">Untick all</button><span class="small muted" id="dm_sum"></span></div>
      <div class="tablewrap" style="max-height:46vh"><table><thead><tr><th></th><th>Date</th><th>Delivery order</th><th>LPO / site</th><th class="n">Items</th><th class="n">Value</th></tr></thead><tbody>
      ${L.map(x => `<tr class="click" data-dm="${esc(x.id)}"><td><input type="checkbox" checked aria-label="Include ${esc(x.d.number || '')}"></td><td class="nowrap">${fdate(x.d.date)}</td><td><b>${esc(x.d.number || '')}</b></td><td class="small">${esc([x.d.lpoNo, x.d.deliverTo || x.d.project].filter(Boolean).join(' · '))}</td><td class="n">${(x.d.items || []).length}</td><td class="n">${fmt(num(x.d.total))}</td></tr>`).join('')}</tbody></table></div>`;
    const sum = () => { const ids = $$('tr[data-dm]', m.el).filter(tr => $('input', tr).checked).map(tr => tr.dataset.dm); $('#dm_sum', m.el).textContent = `${ids.length} ticked · ${fmt(r2(ids.reduce((t, id) => t + num((S.co.byId.get(id) || { d: {} }).d.total), 0)))}`; };
    $$('tr[data-dm]', m.el).forEach(tr => { tr.onclick = e => { if (e.target.tagName !== 'INPUT') $('input', tr).checked = !$('input', tr).checked; sum(); }; });
    $('#dm_all', m.el).onclick = () => { $$('tr[data-dm] input', m.el).forEach(i => { i.checked = true; }); sum(); };
    $('#dm_none', m.el).onclick = () => { $$('tr[data-dm] input', m.el).forEach(i => { i.checked = false; }); sum(); };
    sum();
  };
  $('#dm_p', m.el).onchange = draw; draw();
  $('#dm_go', m.el).onclick = () => {
    const sel = $$('tr[data-dm]', m.el).filter(tr => $('input', tr).checked).map(tr => S.co.byId.get(tr.dataset.dm)).filter(Boolean);
    if (!sel.length) return toast('Tick at least one delivery order.', true);
    if (sel.length === 1) { m.close(); return go(`${base()}/sales/new?from=${sel[0].id}`); }
    const f = sel[0].d, lpos = [...new Set(sel.map(x => x.d.lpoNo).filter(Boolean))], nos = sel.map(x => x.d.number).filter(Boolean);
    const items = sel.flatMap(x => (x.d.items || []).filter(l => String(l.description || '').trim() || num(l.amount)).map(l => ({ ...JSON.parse(JSON.stringify(l)), details: [l.details, `${/^DO/i.test(x.d.number || '') ? '' : 'DO '}${x.d.number || ''} · ${fdate(x.d.date)}`].filter(Boolean).join(' · ') })));
    const d = { party: f.party, partyTrn: f.partyTrn || '', partyEmirate: f.partyEmirate || '', items, rate: f.rate, fromDeliveries: sel.map(x => x.id), deliveryNote: nos.join(', '),
      lpoNo: lpos.join(', '), lpoDate: lpos.length === 1 ? (sel.find(x => x.d.lpoNo === lpos[0]) || {}).d.lpoDate || '' : '', project: f.project || '', description: `Delivery orders ${nos.join(', ')}` };
    sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type: 'sales', key: S.co.key, d })); m.close(); go(`${base()}/sales/new?draft=1`);
  };
}

export function renderList(main, type) {
  const T = E.TYPES[type], c = ctx(), P = S.period;
  const outs = new Map(E.outstanding(c).map(o => [o.id, o]));
  const q = keyOf(S.listQuery || '');
  let rows = E.liveDocs(S.co.docs).filter(x => x.d.type === type && inPeriod(x.d.date, P));
  if (q) rows = rows.filter(x => keyOf([x.d.number, x.d.party, x.d.description, x.d.account, x.d.total, x.d.partyTrn, ...(x.d.lines || []).map(l => l.account)].join(' ')).includes(q));
  rows.sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '') || String(b.d.number).localeCompare(String(a.d.number), undefined, { numeric: true }));
  if (!S.newestFirst) rows.reverse();
  const rv = rpReviewOn(type), rvf = rv ? (S.rvFilter || '') : '';
  if (rvf) rows = rows.filter(x => (x.d.reviewed === true) === (rvf === 'done'));
  const unrev = rows.filter(x => rv ? x.d.reviewed !== true : x.d.reviewed === false).length;
  let head, line, foot;
  const sum = k => r2(rows.reduce((s, x) => s + num(x.d[k]), 0));
  if (type === 'sales' || type === 'purchase') {
    head = `<th>Date</th><th>No.</th><th>${type === 'sales' ? 'Customer' : 'Supplier'}</th><th>TRN</th><th class="n">Net</th><th class="n">VAT</th><th class="n">Total</th><th>Status</th>`;
    line = x => { const o = outs.get(x.id), s = E.statusOf(o); return `<td>${fdate(x.d.date)}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(x.d.party)}${type === 'purchase' && x.d.account ? `<br><span class="muted small">${esc(x.d.account)}</span>` : ''}</td><td class="small">${esc(x.d.partyTrn || '')}</td><td class="n">${fmt(num(x.d.net))}</td><td class="n">${fmtz(num(x.d.vat))}</td><td class="n">${fmt(num(x.d.total))}</td><td><span class="badge ${s === 'Paid' ? 'green' : s === 'Unpaid' ? 'red' : 'amber'}">${s}</span>${flags(x)}</td>`; };
    foot = `<td colspan="4">${rows.length} entries</td><td class="n">${fmt(sum('net'))}</td><td class="n">${fmt(sum('vat'))}</td><td class="n">${fmt(sum('total'))}</td><td></td>`;
  } else if (type === 'receipt' || type === 'payment') {
    head = `<th>Date</th><th>No.</th><th>${type === 'receipt' ? 'Received from' : 'Paid to'}</th><th>Mode</th><th>${type === 'receipt' ? 'Collected by' : 'Paid by'}</th><th>Against</th><th class="n">Amount</th>${rv ? '<th>Review</th>' : ''}`;
    line = x => `<td>${fdate(x.d.date)}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(x.d.party || x.d.account)}${x.d.account && x.d.party ? `<br><span class="muted small">${esc(x.d.account)}</span>` : ''}</td><td>${esc(x.d.mode || '')}${x.d.cashAccount ? `<br><span class="muted small">${esc(x.d.cashAccount)}</span>` : ''}${x.d.refNo ? `<br><span class="muted small">Ref ${esc(x.d.refNo)}</span>` : ''}</td><td class="small">${esc(x.d.collectedBy || '')}</td><td class="small wrap">${esc(x.d.against || '')}</td><td class="n">${fmt(num(x.d.total))}${flags(x)}</td>${rv ? `<td>${reviewCell(x)}</td>` : ''}`;
    foot = `<td colspan="5">${rows.length} entries</td><td class="n">${fmt(sum('total'))}</td>${rv ? '<td></td>' : ''}`;
  } else if (type === 'delivery') {
    head = `<th>Date</th><th>No.</th><th>Customer</th><th>LPO / site</th><th class="n">Items</th><th class="n">Value</th><th>Status</th>`;
    line = x => { const inv = x.d.invoiceId && S.co.byId.get(x.d.invoiceId); return `<td>${fdate(x.d.date)}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(x.d.party)}</td><td class="wrap small">${esc([x.d.lpoNo, x.d.deliverTo].filter(Boolean).join(' · '))}</td><td class="n">${(x.d.items || []).filter(l => clean(l.description)).length}</td><td class="n">${fmt(num(x.d.total))}</td><td>${inv ? `<span class="badge green">Invoiced ${esc(inv.d.number || '')}</span>` : '<span class="badge amber">Not invoiced</span>'}</td>`; };
    foot = `<td colspan="5">${rows.length} delivery orders</td><td class="n">${fmt(sum('total'))}</td><td></td>`;
  } else if (type === 'quotation') {
    head = `<th>Date</th><th>No.</th><th>Customer</th><th>Subject</th><th class="n">Total</th><th>Status</th>`;
    line = x => `<td>${fdate(x.d.date)}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(x.d.party)}</td><td class="wrap">${x.d.kind === 'manpower' ? '<span class="badge blue">Manpower</span> ' : ''}${esc(x.d.description || '')}</td><td class="n">${fmt(num(x.d.total))}</td><td>${x.d.invoiceId ? '<span class="badge green">Invoiced</span>' : x.d.qstatus ? `<span class="badge ${x.d.qstatus === 'Accepted' ? 'green' : x.d.qstatus === 'Lost' ? '' : 'amber'}">${esc(x.d.qstatus)}</span>` : '<span class="badge">Open</span>'}</td>`;
    foot = `<td colspan="4">${rows.length} quotations</td><td class="n">${fmt(sum('total'))}</td><td></td>`;
  } else {
    head = `<th>Date</th><th>No.</th><th>Debit</th><th>Credit</th><th>Narration</th><th class="n">Amount</th>`;
    line = x => { const ls = x.d.lines || []; const dr = ls.filter(l => num(l.debit)).map(l => l.account), cr = ls.filter(l => num(l.credit)).map(l => l.account);
      return `<td>${fdate(x.d.date)}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(dr.join(', '))}</td><td class="wrap">${esc(cr.join(', '))}</td><td class="wrap small">${esc(x.d.description || '')}</td><td class="n">${fmt(r2(ls.reduce((s, l) => s + num(l.debit), 0)))}${flags(x)}</td>`; };
    foot = `<td colspan="5">${rows.length} entries</td><td class="n">${fmt(r2(rows.reduce((s, x) => s + (x.d.lines || []).reduce((t, l) => t + num(l.debit), 0), 0)))}</td>`;
  }
  main.innerHTML = `
  <div class="pagehead"><div class="grow"><h1>${T.plural}</h1><p>${esc(coName())}${unrev ? ` <span class="badge amber">${unrev} to review</span>` : ''}</p></div>
    <div class="row">${type === 'delivery' && accCan('create', 'sales') ? '<button class="btn" id="domulti" title="Choose a customer and tick several delivery orders for one invoice">Invoice several delivery orders</button>' : ''}${type === 'quotation' && st().lpoOn && accCan('create', type) ? `<a class="btn ${st().mpLpoDefault ? 'primary' : ''}" data-link href="${base()}/quotations/new?kind=manpower">+ Manpower quotation</a>` : ''}${['receipt', 'payment', 'purchase', 'journal', 'contra'].includes(type) && !S.co.ownership && accCan('create', type) ? `<a class="btn" data-link href="${base()}/${T.page}/bulk" title="Type many entries at once, or fill them from Excel or PDF">Bulk entry (Excel / PDF)</a>` : ''}${accCan('create', type) ? (type === 'quotation' && st().mpLpoDefault ? `<a class="btn" data-link href="${base()}/quotations/new?kind=std">Standard quotation</a>` : `<a class="btn primary" data-link href="${base()}/${T.page}/new">New ${T.label.toLowerCase()}</a>`) : ''}</div></div>
  ${periodBar()}
  <div class="row noprint" style="margin-bottom:10px"><input id="lq" placeholder="Search number, party, amount…" value="${esc(S.listQuery || '')}" style="max-width:340px">${rv ? `<select id="rvf" style="max-width:170px" aria-label="Review status"><option value="">All entries</option><option value="todo" ${rvf === 'todo' ? 'selected' : ''}>Not reviewed</option><option value="done" ${rvf === 'done' ? 'selected' : ''}>Reviewed</option></select>` : ''}${orderBtn()}<button class="btn sm" onclick="window.print()">Print list</button>${rv && isRpReviewer() && unrev ? `<button class="btn sm" id="rvall" title="Mark every not-reviewed entry in this list as reviewed">Mark all ${unrev} shown reviewed</button>` : ''}</div>
  ${rv ? `<p class="small muted noprint">${isRpReviewer() ? 'Mark an entry reviewed only after the cash or cheque has been handed over to you.' : `${esc(rpReviewers().join(', '))} marks each entry reviewed once the cash or cheque has been handed over.`} Changing a reviewed entry from another login sets it back to Not reviewed.</p>` : ''}
  ${printHead(T.plural)}
  <div class="tablewrap"><table><thead><tr>${head}<th class="noprint"></th></tr></thead><tbody>
  ${rows.map(x => `<tr class="click" data-href="${base()}/${T.page}/${x.id}">${line(x)}<td class="noprint">${accCan('create', type) ? `<button class="btn sm ghost" data-copy="${x.id}" title="Copy into a new entry">Copy</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="9" class="muted">No ${T.plural.toLowerCase()} in this period. Use “New ${T.label.toLowerCase()}” to add one.</td></tr>`}
  </tbody><tfoot><tr>${foot}<td class="noprint"></td></tr></tfoot></table></div>${printFoot()}`;
  bindPeriod(main, () => renderList(main, type));
  bindOrder(main, () => renderList(main, type));
  const dm = $('#domulti', main); if (dm) dm.onclick = () => multiDelivery();
  const lq = $('#lq', main); let t;
  lq.oninput = () => { clearTimeout(t); t = setTimeout(() => { S.listQuery = lq.value; renderList(main, type); const n = $('#lq', main); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  $$('tr[data-href]', main).forEach(tr => tr.onclick = async e => {
    const r = e.target.closest('[data-rv]');
    if (r) { r.disabled = true; if (await setReviewed(r.dataset.rv, true)) renderList(main, type); else r.disabled = false; return; }
    const c = e.target.closest('[data-copy]'); go(c ? `${base()}/${T.page}/new?copy=${c.dataset.copy}` : tr.dataset.href);
  });
  const rs = $('#rvf', main); if (rs) rs.onchange = () => { S.rvFilter = rs.value; renderList(main, type); };
  const ra = $('#rvall', main); if (ra) ra.onclick = async () => {
    const todo = rows.filter(x => x.d.reviewed !== true);
    if (!(await confirmBox(`Mark ${todo.length} ${todo.length === 1 ? T.label.toLowerCase() : T.plural.toLowerCase()} as reviewed? Do this only if the cash and cheques for all of them have been handed over to you.`, 'Mark reviewed'))) return;
    ra.disabled = true; let n = 0;
    for (const x of todo) { ra.textContent = `Marking ${++n} of ${todo.length}…`; if (!(await setReviewed(x.id, true, true))) break; }
    toast(`${n} marked reviewed`); renderList(main, type);
  };
  decorateList(main);
}
/* ---------- Reviewed / Not reviewed (receipts and payments of companies in RP_REVIEWERS) ---------- */
const reviewedLine = d => `${d.reviewedBy ? ` by ${esc(d.reviewedBy)}` : ''}${d.reviewedAt ? ` on ${fdate(d.reviewedAt.slice(0, 10))}` : ''}`;
const reviewCell = x => x.d.reviewed === true
  ? `<span class="badge green" title="Reviewed${reviewedLine(x.d)}">Reviewed</span>`
  : `<span class="badge amber">Not reviewed</span>${isRpReviewer() ? ` <button class="btn sm" data-rv="${x.id}" title="The cash or cheque has been handed over to you">Mark reviewed</button>` : ''}`;
export async function setReviewed(id, yes, quiet) {
  try {
    await patchDoc(id, yes ? { reviewed: true, reviewedBy: S.user.email, reviewedAt: new Date().toISOString() } : { reviewed: false, reviewedBy: null, reviewedAt: null });
    if (!quiet) toast(yes ? 'Marked reviewed' : 'Marked not reviewed'); return true;
  } catch (e) { toast(errMsg(e), true); return false; }
}
function reviewNote(d) {
  if (F.isNew || !rpReviewOn(F.type)) return '';
  const me = isRpReviewer();
  return d.reviewed === true
    ? `<div class="note"><b>Reviewed</b>${reviewedLine(d)}.${me ? ' <button type="button" class="btn sm" id="rvno">Mark not reviewed</button>' : ''}</div>`
    : `<div class="note warn"><b>Not reviewed.</b> ${me ? 'Mark it reviewed once the cash or cheque has been handed over to you. <button type="button" class="btn sm primary" id="rvyes">Mark reviewed</button>' : `${esc(rpReviewers().join(', '))} marks it reviewed once the cash or cheque has been handed over.`}</div>`;
}
const flags = x => needsAll(x.d) ? flagsBase({ d: { ...x.d, approval: '' } }) + listBadge(x.d) : flagsBase(x) + listBadge(x.d);
const flagsBase = x => `${x.d.van ? ` <span class="badge green">Van ${esc(x.d.van)}</span>` : x.d.pos ? ' <span class="badge">POS</span>' : ''}${(x.d.attachments || []).length ? ' <span class="badge" title="Bill attached">📎</span>' : ''}${x.d.approval === 'pending' ? ' <span class="badge amber">Awaiting approval</span>' : x.d.approval === 'rejected' ? ' <span class="badge red">Rejected</span>' : x.d.reviewed === false && !rpReviewOn(x.d.type) ? ' <span class="badge amber">Review</span>' : ''}`;
export const printHead = title => `<div class="printhead"><div class="cn">${esc(coName())}</div><div class="small">${esc(st().address || '')}${st().trn ? ` | TRN ${esc(st().trn)}` : ''}</div><div><b>${esc(title)}</b> ${S.period.from || S.period.to ? `| ${fdate(S.period.from)} to ${fdate(S.period.to)}` : ''}</div></div>`;
export const printFoot = () => `<div class="printfoot">Printed from Basix on ${fdate(today())} by ${esc(S.user.email)}</div>`;

/* ====================== form ====================== */
let F = null;

/* Standard quotation terms. The company's own saved terms (Settings: quoteTerms) come first; this text is the starting point. */
export function standardTerms() {
  const firm = coName(), vat = vatReg() ? `Prices are exclusive of VAT, which is added at the applicable rate.` : `${firm} is not registered for VAT, so no VAT is charged. If we become VAT registered, VAT will be added at the applicable rate from that date.`;
  return [
    'Scope: set-up of the accounting package (bookkeeping, VAT, CRM, inventory, HR and document management) and installation of the POS for up to 20 POS users, with one round of training for up to 5 staff, online or at the client\u2019s office in the UAE.',
    'Not included unless quoted separately: POS hardware (devices, printers, scanners, paper), internet, data entry of past records, migration of more than one year of opening data, custom reports or features, integrations with other software, e-invoicing provider fees, and on-site visits after go-live.',
    'Additional users, branches, devices, features or training are charged at our rates in force at the time.',
    'Any change to the scope must be agreed in writing and may change the price and the timeline.',
    'Validity: this quotation is valid for 15 days from its date.',
    'Payment: 50% advance on acceptance, 40% on installation and training, 10% on go-live. Work starts only after the advance is received.',
    `Taxes: ${vat}`,
    'Any discount shown applies only if payments are made on time; otherwise the full price is payable.',
    'Amounts paid are non-refundable once implementation has started.',
    'Timeline: implementation is expected within 30 days from receipt of the advance and all the client\u2019s information. Delays in information, approvals, hardware or payments extend the timeline.',
    'The client will provide on time and accurately the company details, chart of accounts, opening balances, items and prices, customer and supplier lists, staff details and user list; arrange suitable devices, printers and a stable internet connection; and name one person to coordinate with us.',
    'The client is fully responsible for the accuracy and completeness of all data entered or provided, including opening balances, prices and tax settings. We are not responsible for losses, penalties or errors arising from incorrect or incomplete data.',
    'Acceptance: the client checks the system within 7 days of installation and reports any issue in writing. If no issue is reported in that time, or the system is used for live transactions, it is accepted as delivered.',
    'Go-live is the date the client starts using the system for live transactions.',
    'Support: by phone, WhatsApp and remote access for 3 months from go-live, Sunday to Friday, 9:00 AM to 6:00 PM, excluding public holidays. Support after that is by an annual support agreement.',
    'Support does not cover problems caused by misuse, unauthorised changes, viruses, hardware faults, internet or power failures, third-party software or services, or the client\u2019s own data entry.',
    'POS devices and printers are covered only by their manufacturer\u2019s warranty. Printer set-up depends on the device and the printer apps it supports.',
    'The client owns its data and must keep the regular backups the system provides. We are not liable for data lost through the client\u2019s actions or third-party service failures. On termination, the client may download its data within 30 days.',
    `The software remains the intellectual property of ${firm} or its licensors. The client receives a non-exclusive, non-transferable right to use it for its own business during the agreement, and may not copy, resell or share it.`,
    'Both parties keep each other\u2019s information confidential and use it only for this engagement, in line with the UAE Personal Data Protection Law. The system is hosted by our cloud service provider on encrypted servers that may be located outside the UAE; by accepting this quotation the client consents to this storage and processing, and confirms it has the consent of its own staff and customers whose personal data is entered.',
    'Except for gross negligence or wilful misconduct, our total liability is limited to the amount paid under this quotation. We are not liable for indirect losses, lost profit or lost data.',
    'Either party may end the agreement with 30 days\u2019 written notice. Amounts due for work done up to that date remain payable.',
    'These terms are governed by the laws of the United Arab Emirates and the courts of Ajman.',
    'Signing this quotation or paying the advance means acceptance of these terms.',
  ].map((t, i) => `${i + 1}. ${t}`).join('\n');
}

function blank(type, plate, ownId) {
  const s = st(), n = nextNumber(type, plate, ownId);
  const d = { type, date: today(), number: ['purchase'].includes(type) ? '' : n.number, seq: ['sales', 'quotation', 'delivery'].includes(type) ? n.seq : undefined,
    party: '', partyTrn: '', partyEmirate: '', mode: '', cashAccount: '', account: '', rate: vatReg() ? '5' : 'none', items: [], lines: [],
    net: 0, vat: 0, total: 0, description: '', notes: '', costCentre: plate || '', dueDate: '', allocations: [], attachments: [] };
  if (type === 'sales') { d.items = [{ description: '', qty: 1, unit: '', rate: '', amount: 0 }]; d.autoNumber = true; if (einvOn()) Object.assign(d, { einv: true, invTypeCode: '380', txnType: s.txnType || '00000000', payMeans: s.payMeans || '30', buyerCountry: 'AE' }); }
  if (type === 'delivery') d.items = [{ description: '', qty: 1, unit: '', rate: '', amount: 0 }];
  if (type === 'quotation') { d.items = [{ description: '', qty: 1, unit: '', rate: '', amount: 0 }]; d.attention = s.quoteAttention || ''; d.terms = s.quoteTerms || (isArms() ? ARMS_QUOTE_TERMS : ''); }
  if (type === 'journal' || type === 'contra') d.lines = [{ account: '', debit: 0, credit: 0 }, { account: '', debit: 0, credit: 0 }];
  return d;
}

export function renderForm(main, type, id, query) {
  const T = E.TYPES[type];
  let x = id && id !== 'new' ? S.co.byId.get(id) : null;
  if (id && id !== 'new' && !x) { main.innerHTML = `<h1>Entry not found</h1><p>It may have been deleted. <a data-link href="${base()}/${T.page}">Back to ${T.plural.toLowerCase()}</a></p>`; return; }
  // number plate ownerships: an ownership login may only use its own vehicles; the office arrives from a
  // vehicle page (?plate=) or an ownership page (?ownership=), which limits the vehicle list
  const qp = query.get('plate') || '', qo = platesOn() && ownershipById(query.get('ownership') || '') ? query.get('ownership') : '';
  const lim = !platesOn() ? null : S.co.ownership ? S.co.plates : qo ? platesIn(qo).map(p => p.code) : null;
  let plate = platesOn() && platesOf().some(p => p.code === qp) && (!lim || lim.includes(qp)) ? qp : '';
  if (!plate && lim && lim.length === 1) plate = lim[0];
  const own = S.co.ownership || qo;
  const back = qp && plate ? { href: `${base()}/plates/${encodeURIComponent(plate)}`, label: `Back to ${plate}` }
    : own ? { href: `${base()}/ownerships/${encodeURIComponent(own)}`, label: `Back to ${(ownershipById(own) || { name: 'vehicles' }).name}` } : null;
  const fq = qp && plate ? `plate=${encodeURIComponent(plate)}` : qo ? `ownership=${encodeURIComponent(qo)}` : '';
  const d = x ? JSON.parse(JSON.stringify(x.d)) : blank(type, plate, own);
  // opened from a ledger: ?ledger= returns there after Save; ?party=, ?cash=, ?jl= pre-fill the new entry
  const qLed = clean(query.get('ledger') || '');
  const qRet = String(query.get('ret') || ''), okRet = /^\/reports\/[a-z0-9-]+(\?[^#]*)?$/i.test(qRet);
  const ledBack = qLed ? { href: `${base()}/reports/ledger?name=${encodeURIComponent(qLed)}`, label: `Back to ${qLed}` }
    : okRet ? { href: `${base()}${qRet}`, label: 'Back to report' } : null;
  const ledFq = (qLed || okRet) ? ['ledger', 'ret', 'party', 'cash', 'jl'].filter(k => query.get(k)).map(k => `${k}=${encodeURIComponent(query.get(k))}`).join('&') : '';
  if (!x) {
    const qParty = clean(query.get('party') || ''), qCash = clean(query.get('cash') || ''), qJl = clean(query.get('jl') || '');
    if (qParty && ['sales', 'purchase', 'receipt', 'payment', 'quotation', 'delivery'].includes(type)) {
      d.party = qParty;
      const pf = partyFill(qParty); if (pf) for (const k of ['partyTrn', 'partyEmirate', 'buyerAddress']) if (pf[k]) d[k] = pf[k];
    }
    if (qCash && (type === 'receipt' || type === 'payment')) { d.cashAccount = qCash; if (!d.mode) d.mode = /cash/i.test(qCash) ? 'Cash' : 'Bank transfer'; }
    // from Bank reconciliation: a statement line becomes this entry (date, amount, narration)
    if (query.get('bl')) { const qd = query.get('date'), qt = num(query.get('total')), qs = clean(query.get('desc') || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(qd || '')) d.date = qd; if (qt > 0 && (type === 'receipt' || type === 'payment')) d.total = r2(qt); if (qs) d.description = qs; if (query.get('acct') && type === 'payment') d.account = clean(query.get('acct')); d.bankLine = query.get('bl'); }
    if ((qCash || qJl) && (type === 'contra' || type === 'journal')) {
      d.lines = d.lines && d.lines.length ? d.lines : [];
      while (d.lines.length < 2) d.lines.push({ account: '', debit: 0, credit: 0 });
      d.lines[0].account = qJl || qCash;
    }
  }
  if (!x && lim && !plate && type !== 'purchase' && !ownerSeries(ownershipById(own))) d.number = '';   // numbered when the vehicle is chosen
  if (!x && query.get('from')) { const q = S.co.byId.get(query.get('from')); if (q) Object.assign(d, { party: q.d.party, partyTrn: q.d.partyTrn, partyEmirate: q.d.partyEmirate, items: JSON.parse(JSON.stringify(q.d.items || [])), rate: q.d.rate, description: q.d.description },
    q.d.type === 'delivery' ? { fromDelivery: q.id, deliveryNote: q.d.number, lpoNo: q.d.lpoNo || '', lpoDate: q.d.lpoDate || '', project: q.d.project || '', description: q.d.description || `Delivery order ${q.d.number}` } : { fromQuote: q.id }); }
  if (!x && type === 'purchase' && query.get('lpo')) { const lp = billFromLpo(query.get('lpo'), query.get('lq')); if (lp) Object.assign(d, lp); }
  if (!x && type === 'quotation' && query.get('est')) { const ex = S.co.byId.get(query.get('est')); if (ex && ex.d.type === 'estimate') Object.assign(d, quoteFromEstimate(ex)); }
  // a draft prepared by the chat assistant: fills the new form; nothing is saved until the user presses Save
  if (!x && query.get('draft')) { try { const dr = JSON.parse(sessionStorage.getItem('ezb-chat-draft') || 'null'); if (dr && dr.type === type && dr.key === S.co.key) { Object.assign(d, dr.d); chatAutoPost = !!dr.post && query.get('post') === '1'; sessionStorage.removeItem('ezb-chat-draft'); } } catch (_) { /* ignore */ } }
  let copyOf = null;
  if (!x && query.get('copy')) {
    const src = S.co.byId.get(query.get('copy'));
    if (src && src.d.type === type) {
      copyOf = src.d.number || '';
      const c = JSON.parse(JSON.stringify(src.d));
      for (const k of ['attachments', 'allocations', 'against', 'status', 'reviewed', 'reviewedBy', 'reviewedAt', 'edits', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'bill', 'billDetails', 'autoFilled', 'totalOnBill', 'vatOnBill', 'vatRateOnBill', 'invoiceId', 'fromQuote', 'imported', 'deleted', 'enteredByFirm', 'seq', 'refNo', 'dueDate']) delete c[k];
      const n = nextNumber(type, plate, own);
      delete c.lpoId; delete c.lpoNo; for (const l of c.items || []) delete l.lpoLine;
      Object.assign(d, c, { date: today(), number: type === 'purchase' ? '' : n.number, attachments: [], allocations: [] });
      if (type === 'sales' || type === 'quotation' || type === 'delivery') d.seq = n.seq;
    }
  }
  d.mode = d.mode || ''; d.items = d.items || []; d.lines = d.lines || [];
  if (plate && !x) d.costCentre = plate;
  // the owner's own cash ledger is the default "received into / paid from" for vehicle entries
  const cash = platesOn() ? ownCashOf(ownershipById(own) || ownershipOfPlate(plate) || (x ? ownershipOfPlate(x.d.costCentre) : null)) : '';
  if (!x && cash && (type === 'receipt' || type === 'payment')) { d.cashAccount = cash; d.mode = d.mode || 'Cash'; }
  F = { type, id: x ? x.id : newId(), version: x ? x.version : null, isNew: !x, d, pend: [], vatManual: (!!x || !!copyOf) && type !== 'quotation' && type !== 'delivery', filled: new Set(), copyOf, extra: [], plate, lim, back: back || ledBack, fq: fq || ledFq, cash };
  if (F.isNew && query.get('settle') && (type === 'receipt' || type === 'payment') && F.d.party) {
    // from Statement of accounts → Settle bills: only the ticked invoices / bills, with the amounts chosen there
    const want = query.get('bills') ? new Map(String(query.get('bills')).split(',').map(x => { const i = x.lastIndexOf(':'); return [x.slice(0, i), num(x.slice(i + 1))]; })) : null;
    const ob = openBills().filter(o => !want || want.has(o.id));
    F.d.allocations = ob.map(o => ({ billId: o.id, number: o.number, amount: r2(want ? Math.min(want.get(o.id), o.due_amt) : o.due_amt) })).filter(a => a.amount > 0);
    if (F.d.allocations.length) F.d.total = r2(F.d.allocations.reduce((s, a) => s + a.amount, 0));
    if (want && !F.d.description) F.d.description = `Against ${F.d.allocations.map(a => a.number).filter(Boolean).join(', ')}`;
  }
  if (F.isNew) S.dirty = false;
  // an invoice just made from a job order or estimation (2nd, 3rd … invoice on the same LPO): finishing it is not a change to a saved entry
  if (!F.isNew && query.get('fresh') && (F.d.jobOrder || F.d.estimateId) && F.d.createdBy === S.user.email && Date.now() - Date.parse(F.d.createdAt || 0) < 2 * 3600e3) F.editReason = 'Completing a new invoice from the job order';
  draw(main);
  if (!F.isNew) formNote(main, F.id);
  if (!F.isNew && F.d.pos && (F.d.geo || F.d.geoMissing)) {   // where this POS sale was made
    const g = F.d.geo, box = document.createElement('div'); box.className = 'note small';
    box.innerHTML = g ? `📍 Sold at <a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">this location</a> (± ${g.acc} m)` : `📍 No location for this sale (${esc(F.d.geoMissing)})`;
    const head = $('.pagehead', main); if (head) head.after(box);
  }
}

// inside an ownership the vehicle is picked from that ownership's plates only; elsewhere the plate list is a suggestion
const FLEET_TYPES = ['sales', 'purchase', 'expense'];
const FLEET_OPT = ['payment', 'journal'];   // transport company: vehicle and driver may be given (optional) on payments and journals too
const DRV_TYPES = ['purchase', 'expense', 'payment', 'journal'];   // costs: vehicle = main cost centre, driver = sub cost centre
const fleetVeh = () => (st().fleetOn && FLEET_TYPES.includes(F.type)) ? ((st().fleet || {}).vehicles || []) : null;
const fleetShow = () => (st().fleetOn && (FLEET_TYPES.includes(F.type) || FLEET_OPT.includes(F.type))) ? ((st().fleet || {}).vehicles || []) : null;
function driverSelect() {   // drivers of the chosen vehicle first, then every other driver in Fleet
  const V = fleetShow() || [], vv = V.find(v => v.no === F.d.costCentre), cur = clean(F.d.driver || '');
  const mine = ((vv && vv.drivers) || []).map(clean).filter(Boolean), all = [...new Set(V.flatMap(v => (v.drivers || []).map(clean)).filter(Boolean))].filter(n => !mine.includes(n)).sort();
  if (cur && !mine.includes(cur) && !all.includes(cur)) all.push(cur);
  const o = n => `<option value="${esc(n)}" ${cur === n ? 'selected' : ''}>${esc(n)}</option>`;
  return `<select data-f="driver" id="drvsel"><option value="" ${cur ? '' : 'selected'}>— no driver —</option>${mine.length ? `<optgroup label="Drivers of this vehicle">${mine.map(o).join('')}</optgroup>` : ''}${all.length ? `<optgroup label="Other drivers">${all.map(o).join('')}</optgroup>` : ''}</select>`;
}
function ccField(fv) {
  const fv2 = fleetShow();
  if (fv2) {   // transport company: every sale, bill and expense says which vehicle it is for (or General for the office); costs may also name the driver
    const req = FLEET_TYPES.includes(F.type);
    const cur = F.d.costCentre || '', opts = [...fv2.map(v => [v.no, `${v.no}${v.type ? ' · ' + v.type : ''}${v.active === false ? ' (not in use)' : ''}`]), ['General', 'General (office, not one vehicle)']];
    if (cur && !opts.some(o => o[0] === cur)) opts.push([cur, cur]);
    return `<label class="f">Vehicle <span class="hint">cost centre</span><select data-f="costCentre" id="${req ? 'ccsel' : 'ccveh'}"><option value="">${req ? 'Choose the vehicle' : '— no vehicle —'}</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>${DRV_TYPES.includes(F.type) ? `<label class="f">Driver <span class="hint">sub cost centre</span>${driverSelect()}</label>` : ''}`;
  }
  if (!ccOn()) return '';
  if (F.lim) return `<label class="f">Vehicle<select data-f="costCentre" id="ccsel">${F.lim.length !== 1 ? '<option value="">Choose the vehicle</option>' : ''}${F.lim.map(c => `<option ${F.d.costCentre === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  return `<label class="f">${platesOn() ? 'Vehicle / cost centre' : 'Cost centre'}<input data-f="costCentre" list="dl-cc" value="${fv('costCentre')}"></label>`;
}
/** for an ownership login: its own cash ledger first, then the company's accounts (which need approval) */
function cashChoices(cashL) {
  if (!S.co.ownership) return cashL;
  const owners = new Set(ownershipsOf().map(ownCashOf));
  const company = cashL.filter(n => !owners.has(n) && n !== F.cash);
  return [F.cash, ...(company.length ? company : ['Bank'])];
}
const cashHint = () => S.co.ownership ? `<span class="hint">${esc(F.cash)} by default; a ${esc(coName())} account needs approval</span>` : '';
const backHref = T => F && F.back ? F.back.href : `${base()}/${T.page}`;
/* ---------- approval of owner entries that use a company account ---------- */
function approvalNote(d) {
  if (F.isNew) return '';
  if (needsAll(d)) return approvalBox(d);
  if (!d.approval) return '';
  const acct = esc(d.cashAccount || 'a company account');
  if (d.approval === 'approved') return `<div class="note">Approved into ${acct}${d.approvedBy ? ` by ${esc(d.approvedBy)}` : ''}${d.approvedAt ? ` on ${fdate(d.approvedAt.slice(0, 10))}` : ''}.${S.co.ownership ? ' Saving a change sends it for approval again.' : ''}</div>`;
  if (S.co.ownership) return d.approval === 'pending'
    ? `<div class="note warn"><b>Waiting for ${esc(coName())}’s approval.</b> This entry uses ${acct}, so it counts in the books only after the accountant approves it.</div>`
    : `<div class="note err"><b>Not approved:</b> ${esc(d.rejectedReason || 'no reason given')}. Correct the entry (for example choose ${esc(F.cash)}) and save it again.</div>`;
  return d.approval === 'pending'
    ? `<div class="note warn"><b>The vehicle owner put this into ${acct}.</b> It counts in the books only after you approve it. <button type="button" class="btn sm primary" id="apyes">Approve</button> <button type="button" class="btn sm danger" id="apno">Reject</button></div>`
    : `<div class="note err"><b>Rejected:</b> ${esc(d.rejectedReason || 'no reason given')}. The owner can correct it and send it again. <button type="button" class="btn sm" id="apyes">Approve anyway</button></div>`;
}
export async function approveEntry(id) {
  try { await patchDoc(id, { approval: 'approved', approvedBy: S.user.email, approvedAt: new Date().toISOString(), rejectedReason: null, reviewed: true }); toast('Approved: it now counts in the books'); return true; }
  catch (e) { toast(errMsg(e), true); return false; }
}
export function rejectEntry(id) {
  return new Promise(res => {
    const m = modal(`<h2>Reject this entry</h2><label class="f">Reason the owner will see<input id="rjr" autofocus placeholder="e.g. cheque not received in the bank"></label>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn danger" id="rjgo">Reject</button></div>`);
    m.el.closest('.overlay').addEventListener('click', e => { if (e.target.closest('[data-close]')) res(false); });
    $('#rjgo', m.el).onclick = async () => {
      const r = $('#rjr', m.el).value.trim(); if (!r) return toast('Write the reason.', true);
      try { await patchDoc(id, { approval: 'rejected', rejectedReason: r, rejectedBy: S.user.email, rejectedAt: new Date().toISOString() }); m.close(); toast('Rejected; the owner sees the reason'); res(true); }
      catch (e) { toast(errMsg(e), true); }
    };
  });
}
function dl(id, arr) { return `<datalist id="${id}">${[...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`; }
function partyNames(types) { return E.liveDocs(S.co.docs).filter(x => types.includes(x.d.type)).map(x => clean(x.d.party)).filter(Boolean); }

/* boxes added to the form for the projects workflow; run after every draw so a redraw keeps them */
function formExtras(main) {
  if (['sales', 'quotation', 'purchase'].includes(F.type) && (!F.d.currency || F.d.currency === 'AED')) {   // AED entry: a small chooser to switch currency
    const pc = (partyOf(F.d.party) || {}).currency, box = document.createElement('div'); box.className = 'noprint'; box.style.cssText = 'margin:8px 0';
    box.innerHTML = `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><label class="small">Currency <select id="fxcur0" style="max-width:220px">${CURRENCIES.map(([c, n]) => `<option value="${c}" ${c === 'AED' ? 'selected' : ''}>${c} · ${esc(n)}</option>`).join('')}</select></label>
      ${pc && pc !== 'AED' ? `<span class="badge amber">${esc(F.d.party)} uses ${esc(pc)}</span><button type="button" class="btn sm primary" id="fxuse">Switch this ${F.type === 'quotation' ? 'quotation' : F.type === 'purchase' ? 'bill' : 'invoice'} to ${esc(pc)}</button>` : ''}</div>`;
    const lt = $('table.lines', main), at = lt ? lt.closest('.tablewrap') : null; if (at) at.before(box);
    const go2 = async c => { if (c === 'AED') return; const r = await aedRate(c); if (!r) return toast(`No rate found for ${c}. Type it after switching.`, true);
      F.d.currency = c; F.d.fxRate = r.rate; F.d.fxSource = r.source; F.d.fxAt = r.date;
      for (const l of F.d.items) if (num(l.rate) && (l.frate === '' || l.frate == null)) l.frate = Math.round(num(l.rate) / r.rate * 100) / 100;   // keep the AED amounts: show them in the new currency
      S.dirty = true; recalc(main); redrawKeepScroll(main); toast(`Now in ${c}. Check the rates, then save.`); };
    const c0 = $('#fxcur0', main); if (c0) c0.onchange = e => go2(e.target.value);   // no lines table yet → no chooser
    const u = $('#fxuse', main); if (u) u.onclick = () => go2(pc);
  }
  if (['sales', 'quotation', 'purchase'].includes(F.type) && F.d.currency && F.d.currency !== 'AED') {
    const box = document.createElement('div'); box.className = 'panel noprint'; box.style.cssText = 'padding:10px 14px;margin:10px 0';
    box.innerHTML = `<div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end"><b>Currency</b>
      <label class="f">Currency<select id="fxcur">${CURRENCIES.map(([c, n]) => `<option value="${c}" ${F.d.currency === c ? 'selected' : ''}>${c} · ${esc(n)}</option>`).join('')}</select></label>
      <label class="f">Rate: 1 ${esc(F.d.currency)} = AED<input id="fxrate" type="number" step="0.000001" min="0" value="${esc(F.d.fxRate || '')}" style="width:130px"></label>
      <button type="button" class="btn sm" id="fxnow">↻ Today’s rate</button>
      <span class="small muted" id="fxmsg">${F.d.fxSource ? `Rate from ${esc(F.d.fxSource)}${F.d.fxAt ? ', ' + esc(F.d.fxAt) : ''}` : ''}</span></div>
      <p class="small muted" style="margin:6px 0 0">Type the line rates in ${esc(F.d.currency)}. The books, VAT and ledgers are kept in AED at this rate; the printed ${F.type === 'purchase' ? 'bill' : 'invoice'} shows ${esc(F.d.currency)} and the AED equivalent.</p>`;
    const lt = $('table.lines', main), at = lt ? lt.closest('.tablewrap') : null; if (at) at.before(box);
    const setRate = (r, src, at2) => { F.d.fxRate = r; F.d.fxSource = src || ''; F.d.fxAt = at2 || ''; S.dirty = true; recalc(main); redrawKeepScroll(main); };
    $('#fxrate', main).onchange = e => { const v = num(e.target.value); if (!(v > 0)) return toast('Enter a rate above 0.', true); setRate(v, 'typed', ''); };
    const fetchRate = async cur => { $('#fxmsg', main).textContent = 'Getting today’s rate…'; const r = await aedRate(cur); if (!r) { $('#fxmsg', main).textContent = 'No rate found. Type it.'; return; } setRate(r.rate, r.source, r.date); };
    $('#fxnow', main).onclick = () => fetchRate(F.d.currency);
    $('#fxcur', main).onchange = e => { const c = e.target.value; if (c === 'AED') { for (const l of F.d.items) if (l.frate != null) delete l.frate; delete F.d.currency; delete F.d.fxRate; delete F.d.fxSource; delete F.d.fxAt; S.dirty = true; recalc(main); redrawKeepScroll(main); return; } F.d.currency = c; fetchRate(c); };
  }
  if (F.type === 'quotation' && Array.isArray(F.d.plans) && F.d.plans.length) {
    const box = document.createElement('div'); box.className = 'panel'; box.style.cssText = 'padding:10px 14px;margin:10px 0';
    box.innerHTML = `<div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end"><b>Plans table on the quotation</b>
      <label class="f">Show<select data-f="plansMode"><option value="both" ${F.d.plansMode === 'both' ? 'selected' : ''}>Annual and monthly prices</option><option value="annual" ${F.d.plansMode === 'annual' ? 'selected' : ''}>Annual prices only</option><option value="monthly" ${F.d.plansMode === 'monthly' ? 'selected' : ''}>Monthly prices only</option><option value="hide" ${F.d.plansMode === 'hide' ? 'selected' : ''}>Do not print</option></select></label>
      <span class="small muted">${F.d.plans.map(p => esc(p.name)).join(' · ')}</span></div>`;
    const lt = $('table.lines', main), at = lt ? lt.closest('.tablewrap') : null; if (at) at.after(box);
  }
  if ((F.type === 'purchase' || F.type === 'payment') && featureOn('jobflow')) {
    const cur = F.d.jobOrder || '', list = openJobOrders(), extra = cur && cur !== 'general' && !list.some(j => j.id === cur) ? [S.co.byId.get(cur)].filter(Boolean) : [];
    const lab = document.createElement('label'); lab.className = 'f wide';
    lab.innerHTML = `Job order <span class="req" style="color:var(--red,#b42318)">*</span><select data-f="jobOrder" aria-required="true"><option value="" ${cur ? '' : 'selected'} disabled>Choose the job order, or General…</option>
      ${[...list, ...extra].map(j => `<option value="${j.id}" ${cur === j.id ? 'selected' : ''}>${esc(j.d.number)} · ${esc(j.d.party || '')}${j.d.project ? ' · ' + esc(j.d.project) : ''}</option>`).join('')}
      <option value="general" ${cur === 'general' ? 'selected' : ''}>General (not for a job)</option></select>`;
    const grid = $('#vf .grid', main) || $('form .grid', main); if (grid) grid.prepend(lab);
  }
  if (st().bankRecOn && (F.type === 'receipt' || F.type === 'payment') && F.d.mode === 'Cheque') {   // cheque details; a later cheque date makes it a PDC
    const banks = [...ctx().ledgers.values()].filter(L => L.group === 'Cash & bank' && !/^cash$/i.test(L.name) && ![E.PDC_IN, E.PDC_OUT, E.CARD_CLR].includes(L.name)).map(L => L.name).sort();
    const locked = !!(F.d.clearedOn || F.d.bounced);
    const box = document.createElement('div'); box.className = 'panel noprint'; box.style.cssText = 'padding:10px 14px;margin:10px 0;border-left:4px solid #7e22ce';
    box.innerHTML = `<b>Cheque details</b>
      <div class="grid" style="margin-top:6px"><label class="f">Cheque no.<input data-cq="chequeNo" value="${esc(F.d.chequeNo || '')}" ${locked ? 'disabled' : ''}></label>
      <label class="f">Cheque date<input type="date" data-cq="chequeDate" value="${esc(F.d.chequeDate || '')}" ${locked ? 'disabled' : ''}></label>
      <label class="f">${F.type === 'receipt' ? 'Drawn on (customer’s bank)' : 'Our bank (cheque book)'}<input data-cq="chequeBank" value="${esc(F.d.chequeBank || '')}" ${locked ? 'disabled' : ''}></label>
      <label class="f">${F.type === 'receipt' ? 'Deposit into' : 'Clears from'}<select data-cq="depositBank" ${locked ? 'disabled' : ''}><option value="">Choose bank…</option>${banks.map(b => `<option ${F.d.depositBank === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label></div>
      <p class="small" id="cqnote" style="margin:6px 0 0"></p>`;
    const note = () => { const pdc = F.d.chequeDate && F.d.chequeDate > (F.d.date || ''); $('#cqnote', box).innerHTML = F.d.bounced ? `<span class="badge red">Bounced ${esc(F.d.bounced)}</span>` : F.d.clearedOn ? `<span class="badge green">Cleared ${esc(F.d.clearedOn)}${F.d.clearBank ? ' into ' + esc(F.d.clearBank) : ''}</span>` : pdc ? `<span class="badge amber">Post-dated cheque (PDC)</span> Kept in <b>${F.type === 'receipt' ? E.PDC_IN : E.PDC_OUT}</b> until it clears; clear it from Bank → Cheques (PDC).` : 'Current-dated cheque: posted to the bank account chosen above in this entry.'; };
    note();
    if (!F.d.depositBank && F.d.cashAccount && banks.includes(F.d.cashAccount)) F.d.depositBank = F.d.cashAccount;
    $$('[data-cq]', box).forEach(i => i.addEventListener(i.tagName === 'SELECT' || i.type === 'date' ? 'change' : 'input', e => { e.stopPropagation(); F.d[i.dataset.cq] = i.value; S.dirty = true; note(); }));
    const anchor = $('#alloc', main) || $('table.lines', main)?.closest('.tablewrap'); if (anchor) anchor.before(box); else ($('form', main) || main).append(box);
  }
  if (partnersOn() && E.TYPES[F.type] && F.type !== 'quotation' && F.type !== 'delivery') {   // partner divisions: whose entry, and shared 50/50 costs
    const tagMode = !!st().partnerDefault;   // Great Fuel style: every entry (or line) is tagged to a person, untagged = the default column
    const P = partnerList(), mine = S.co.partner, ro = !!(mine && !F.isNew), canShare = !tagMode && ['purchase', 'payment', 'journal'].includes(F.type);
    const lineMix = tagMode && ['sales', 'purchase'].includes(F.type), allocMix = tagMode && ['receipt', 'payment'].includes(F.type);
    const extraOpts = tagMode ? `<option value="TBD" ${F.d.partner === 'TBD' ? 'selected' : ''}>Decide later (counted under ${esc(partnerName(st().partnerDefault))})</option>${lineMix || allocMix ? `<option value="MIX" ${F.d.partner === 'MIX' ? 'selected' : ''}>${lineMix ? 'Split by line' : 'Follows the invoices or bills it settles'}</option>` : ''}` : '';
    const lineOpts = cur => `${P.map(p => `<option value="${esc(p.code)}" ${cur === p.code ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="TBD" ${cur === 'TBD' || !cur ? 'selected' : ''}>Decide later</option>`;
    if (!F.d.partner && (mine || S.partnerView)) F.d.partner = mine || S.partnerView;
    const ownerOther = mine && F.d.partner && F.d.partner !== mine;   // a shared cost the other partner entered
    if (ro) setTimeout(() => $$('button', main).forEach(b => { if (/^(Save|Delete|Update|Save changes|Save and new)/i.test(b.textContent.trim())) { b.disabled = true; b.title = 'Only the auditor can change or delete a saved entry'; } }), 0);
    const box = document.createElement('div'); box.className = 'panel noprint'; box.style.cssText = 'padding:10px 14px;margin:10px 0;border-left:4px solid #1d4ed8';
    box.innerHTML = `<div class="row" style="gap:12px;flex-wrap:wrap;align-items:center">
      ${mine || ro || ownerOther ? `<span>Partner: <b>${esc(partnerName(F.d.partner || mine))}</b></span>` : `<label class="f" style="max-width:280px;margin:0">${tagMode ? 'Tag (whose entry)' : 'Partner (whose entry)'}<select data-pt="partner"><option value="">Choose…</option>${P.map(p => `<option value="${esc(p.code)}" ${F.d.partner === p.code ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}${extraOpts}</select></label>`}
      ${canShare ? `<label class="check"><input type="checkbox" data-pt="split" ${F.d.split === '50' ? 'checked' : ''} ${ro || ownerOther ? 'disabled' : ''}> Shared cost, split 50/50 between ${P.map(p => esc(p.name)).join(' and ')}</label>` : ''}
      ${ownerOther ? '<span class="small muted">Entered by the other partner. Your half is in your books automatically; only they can change it.</span>' : ''}
      ${ro ? '<span class="badge amber">Saved: only the auditor can change or delete it</span>' : ''}</div>
      ${canShare ? '<p class="small muted" style="margin:6px 0 0">Shared: enter the full bill once, by the partner who pays it. Half goes to each partner\'s books, and the other partner owes the payer their half.</p>' : ''}
      ${lineMix && F.d.partner === 'MIX' ? `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Line</th><th class="n">Amount</th><th>Tag</th></tr></thead><tbody>${(F.d.items || []).map((l, i) => `<tr><td class="wrap small">${esc(l.description || '')}</td><td class="n">${fmt(num(l.amount))}</td><td><select data-ptl="${i}" style="max-width:170px">${lineOpts(l.partner)}</select></td></tr>`).join('')}</tbody></table></div>` : ''}
      ${allocMix && F.d.partner === 'MIX' ? '<p class="small muted" style="margin:6px 0 0">Each part goes to the person whose invoice or bill it settles; any amount not set against an invoice or bill goes to ' + esc(partnerName(st().partnerDefault)) + '.</p>' : ''}`;
    const head = $('.pagehead', main); if (head) head.after(box); else main.prepend(box);
    $$('[data-pt]', box).forEach(i => i.addEventListener('change', e => { e.stopPropagation();
      if (i.dataset.pt === 'partner') { F.d.partner = i.value; if (tagMode) F.d.tagSet = true; if (lineMix) redrawKeepScroll(main); } else if (i.checked) F.d.split = '50'; else delete F.d.split; S.dirty = true; }));
    $$('[data-ptl]', box).forEach(i => i.addEventListener('change', e => { e.stopPropagation(); const l = (F.d.items || [])[+i.dataset.ptl]; if (l) { l.partner = i.value; F.d.tagSet = true; S.dirty = true; } }));
  }
  if ((F.type === 'purchase' || F.type === 'payment') && st().icbParent && st().icbParent.key) {   // visa company of a group: recharge this cost to the main company
    const P = st().icbParent, rc = F.d.recharge || {}, on = !!rc.on, billed = rc.billed ? (rc.billedNo || 'the monthly invoice') : '';
    const box = document.createElement('div'); box.className = 'panel noprint'; box.style.cssText = 'padding:10px 14px;margin:10px 0;border-left:4px solid #0f6e6e';
    box.innerHTML = `<label class="check" style="font-weight:600"><input type="checkbox" data-rc="on" ${on ? 'checked' : ''} ${billed ? 'disabled' : ''}> Recharge this expense to ${esc(P.name)} on the monthly intercompany invoice</label>
      ${billed ? `<p class="small" style="margin:6px 0 0"><span class="badge green">Billed on ${esc(billed)}</span> To change it, untick it on the Intercompany billing page of ${esc(P.name)} and generate that month again.</p>` : ''}
      <div class="grid" style="margin-top:8px;${on ? '' : 'display:none'}" id="rcgrid">
        <label class="f wide">What to show on the invoice<input data-rc="desc" value="${esc(rc.desc || '')}" placeholder="e.g. Visa renewal" ${billed ? 'disabled' : ''}></label>
        <label class="f wide">Employees (IDs or names)<input data-rc="emps" value="${esc(rc.emps || '')}" placeholder="e.g. 5 persons: E-0012, E-0013, E-0020, E-0031, E-0044" ${billed ? 'disabled' : ''}></label>
        <label class="f">Amount to recharge (AED)<input data-rc="amount" type="number" step="0.01" value="${esc(rc.amount ?? '')}" placeholder="blank = amount before VAT" ${billed ? 'disabled' : ''}></label>
        <label class="f">VAT on the recharge<select data-rc="vat" ${billed ? 'disabled' : ''}><option value="5" ${rc.vat !== '0' ? 'selected' : ''}>5% VAT</option><option value="0" ${rc.vat === '0' ? 'selected' : ''}>No VAT (paid on their behalf, e.g. government fees)</option></select></label></div>`;
    const anchor = $('#alloc', main) || $('table.lines', main)?.closest('.tablewrap'); if (anchor) anchor.after(box); else ($('form', main) || main).append(box);
    $$('[data-rc]', box).forEach(i => { const ev = i.type === 'checkbox' || i.tagName === 'SELECT' ? 'change' : 'input'; i.addEventListener(ev, e => { e.stopPropagation();
      const r = { ...(F.d.recharge || {}) }, k = i.dataset.rc; r[k] = i.type === 'checkbox' ? i.checked : i.value; if (k === 'on' && r.on && !r.desc) r.desc = clean(F.d.description || F.d.account || F.d.party || ''); F.d.recharge = r; S.dirty = true;
      if (k === 'on') { $('#rcgrid', box).style.display = r.on ? '' : 'none'; const di = $('[data-rc="desc"]', box); if (di && !di.value) di.value = r.desc || ''; } }); });
  }
  const qj = $('#qtjo', main);
  if (qj) qj.onclick = () => {   // quotation → job order (LPO no. and copy asked); uses the estimation too when the quotation came from one
    if (S.dirty) return toast('Save the quotation first.', true);
    const q = S.co.byId.get(F.id); if (!q) return toast('Save the quotation first.', true);
    const est = q.d.estimateId ? S.co.byId.get(q.d.estimateId) || null : null;
    createJobOrder(main, est && !est.d.deleted ? est : null, q);
  };
  if (F.isNew && F.type === 'quotation' && featureOn('jobflow')) {
    const list = openEstimates(), box = document.createElement('div'); box.className = 'panel noprint'; box.style.cssText = 'padding:10px 14px;margin-bottom:12px';
    box.innerHTML = F.d.estimateId ? `<b>Converted from estimation ${esc(F.d.estimateNo || '')}</b> <span class="small muted">Selling lines only; costs are not shown. Check and save.</span>`
      : `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><label class="f" style="min-width:280px">Convert from estimation<select id="qest"><option value="">Choose an estimation…</option>${list.map(x => `<option value="${x.id}">${esc(x.d.number)} · ${esc(x.d.party || '')}${x.d.project ? ' · ' + esc(x.d.project) : ''}</option>`).join('')}</select></label>
         <button type="button" class="btn primary" id="qestgo" ${list.length ? '' : 'disabled'}>Convert</button>${list.length ? '' : '<span class="small muted">No open estimations.</span>'}</div>`;
    const head = $('.pagehead', main); if (head) head.after(box);
    const gb = $('#qestgo', main); if (gb) gb.onclick = () => { const v = $('#qest', main).value; if (!v) return toast('Choose an estimation.', true); S.dirty = false; go(`${base()}/quotations/new?est=${v}`); };
  }
}
function draw(main) { drawCore(main); formExtras(main); }
function drawCore(main) {
  const { type, d } = F, T = E.TYPES[type], c = ctx(), s = st();
  const isInv = type === 'sales' || type === 'purchase' || type === 'quotation' || type === 'delivery';
  const cashL = E.ledgersIn(c, 'Cash & bank', 'Credit cards');   // cards can be chosen as “Paid from”
  const allL = [...c.ledgers.values()].map(L => L.name);
  const fv = k => esc(d[k] ?? '');
  const filled = k => F.filled.has(k) ? 'filled' : '';
  const inp = (k, label, extra = '', attrs = '') => `<label class="f ${extra}">${label}<input data-f="${k}" value="${fv(k)}" class="${filled(k)}" ${attrs}></label>`;
  const partyLabel = { sales: 'Customer', quotation: 'Customer', delivery: 'Customer', purchase: 'Supplier', receipt: 'Received from', payment: 'Paid to' }[type];
  const partyTypes = { sales: ['sales', 'receipt', 'quotation'], quotation: ['sales', 'quotation'], delivery: ['sales', 'quotation', 'delivery'], purchase: ['purchase', 'payment'], receipt: ['sales', 'receipt'], payment: ['purchase', 'payment'] }[type] || [];
  const existing = F.isNew ? null : S.co.byId.get(F.id);
  const apNote = approvalNote(d);
  const accView = !F.isNew && !S.co.rpOnly && !accCan('edit', d);   // Access controller: this login may not change this saved entry
  const accDel = !F.isNew && accCan('del', d);
  const viewOnly = (!!S.co.rpOnly && !F.isNew) || accView;   // receipts-and-payments login: saved entries are view only (the database refuses changes)
  const lockedNote = accView ? `<div class="note">View only. Your login cannot change this entry.${accDel ? ' <button type="button" class="btn sm danger" id="del">Delete</button>' : ''}</div>` : viewOnly ? `<div class="note">View only. Your login can enter new receipts and payments${S.co.rpContra ? ' and contra' : ''} but cannot change or delete saved ones. Ask your accountant to correct this entry.</div>${needsAll(d) ? apNote : ''}${reviewNote(d)}` : rpReviewOn(type) ? apNote + reviewNote(d) : apNote || (!F.isNew && d.reviewed === false && S.admin ? `<div class="note warn">Entered by the client and not yet reviewed. Check it and press “Save and mark reviewed”.</div>` : '');
  const head = `
  <div class="pagehead"><div class="grow"><h1>${F.isNew ? 'New ' + T.label.toLowerCase() : T.label + ' ' + esc(d.number || '')}</h1><p>${esc(coName())}${F.copyOf != null ? ` | copied from ${esc(T.label.toLowerCase())} ${esc(F.copyOf)}, check the date${F.type === 'purchase' ? ' and enter the new bill number' : ''}` : ''}${!F.isNew && d.imported ? ` | imported from ${esc(d.imported)}` : ''}</p></div>
  <div class="row">${!F.isNew && PRINTABLE.includes(type) ? `<a class="btn" data-link href="${base()}/print/${F.id}">Print</a>${pdfButtons()}` : ''}
  ${!F.isNew && canAudit() ? '<button class="btn" type="button" id="hist" title="Who entered and changed this entry">History</button>' : ''}
  ${!F.isNew ? `<a class="btn" data-link href="${base()}/${T.page}/new?copy=${F.id}${F.fq ? '&' + F.fq : ''}" title="Start a new entry filled in from this one">Copy</a>` : ''}
  ${!F.isNew && (type === 'quotation' || type === 'delivery') && proformaOn() && d.kind !== 'manpower' ? `<a class="btn" data-link href="${base()}/proforma/${F.id}" title="Print a proforma invoice from this ${type === 'delivery' ? 'delivery order' : 'quotation'} (not saved)">Proforma invoice</a>` : ''}${!F.isNew && type === 'quotation' && featureOn('jobflow') && d.kind !== 'manpower' ? (d.joNo ? `<a class="btn" data-link href="${base()}/job-orders${d.joId ? '?id=' + esc(d.joId) : ''}">Job order ${esc(d.joNo)}</a>` : '<button type="button" class="btn primary" id="qtjo" title="The customer\'s LPO has arrived: make the job order from this quotation">Make job order</button>') : ''}${!F.isNew && (type === 'quotation' || type === 'delivery') && !d.invoiceId ? `<a class="btn ${type === 'delivery' ? 'primary' : ''}" data-link href="${base()}/sales/new?from=${F.id}">${vatReg() ? 'Make tax invoice' : 'Make invoice'}</a>` : ''}${!F.isNew && type === 'delivery' && d.invoiceId && S.co.byId.get(d.invoiceId) ? `<a class="btn" data-link href="${base()}/sales/${d.invoiceId}">Invoice ${esc(S.co.byId.get(d.invoiceId).d.number || '')}</a>` : ''}
  <a class="btn ghost" data-link href="${backHref(T)}">${F.back ? esc(F.back.label) : 'Back to list'}</a></div></div>${existing ? `<p class="muted small wholine">${whoLine(existing.d)}</p>` : ''}${lockedNote}`;

  const bill = ['purchase', 'sales', 'payment', 'receipt'].includes(type) && !viewOnly && featureOn('billread') ? `
  <div class="billbar noprint">
    <label class="btn primary" for="bill-cam">Read bill (photo)</label><input id="bill-cam" type="file" accept="image/*" capture="environment" class="hidden">
    <label class="btn" for="bill-file">Read bill (file)</label><input id="bill-file" type="file" accept="image/*,application/pdf" class="hidden">
    <span class="grow">${({ purchase: 'Supplier, date, bill number, amount and VAT fill in from the bill', sales: 'Customer, date, invoice number, amount and VAT fill in from the invoice', payment: 'Paid to, date, reference, amount and VAT fill in from the bill or receipt you paid', receipt: 'Received from, date, reference and amount fill in from the cheque, transfer slip or receipt' })[type]}; every field stays editable. The document is also kept under Attachments.</span>
  </div>` : false ? `<div class="row" style="margin-bottom:10px">${d.attachments.map(a => `<button class="btn sm" data-att="${esc(a.id)}">📎 ${esc(a.name || 'Attachment')}</button>`).join('')}</div>` : '';

  let top = '';
  if (isInv) {
    top = `<div class="panel"><div class="grid">
      <label class="f">Date<input type="date" data-f="date" value="${fv('date')}" class="${filled('date')}" required></label>
      ${inp('number', type === 'purchase' ? 'Supplier bill no.' : type === 'quotation' ? 'Quotation no.' : type === 'delivery' ? 'Delivery order no.' : 'Invoice no.')}
      <label class="f wide">${partyLabel}<input data-f="party" list="dl-party" value="${fv('party')}" class="${filled('party')}" autocomplete="off" required></label>
      ${vatReg() || type === 'purchase' ? inp('partyTrn', `${partyLabel} TRN`, '', 'inputmode="numeric" maxlength="15"') : ''}
      <label class="f">Emirate<select data-f="partyEmirate"><option value="">—</option>${E.EMIRATES.map(e => `<option ${E.emirateOf(d.partyEmirate) === e ? 'selected' : ''}>${e}</option>`).join('')}<option value="OUTSIDE UAE" ${d.partyEmirate === 'OUTSIDE UAE' ? 'selected' : ''}>Outside UAE</option></select></label>
      ${type === 'delivery' ? `<label class="f">LPO no.<input data-f="lpoNo" value="${fv('lpoNo')}" maxlength="60"></label><label class="f">LPO date<input type="date" data-f="lpoDate" value="${fv('lpoDate')}"></label><label class="f wide">Deliver to (site / address)<input data-f="deliverTo" value="${fv('deliverTo')}" maxlength="200"></label><label class="f">Vehicle / driver<input data-f="vehicle" value="${fv('vehicle')}" maxlength="80"></label>` : ''}${type !== 'quotation' && type !== 'delivery' ? `<label class="f">Payment<select data-f="mode">${MODES.map(m => `<option value="${m === 'Credit' ? '' : m}" ${(d.mode || '') === (m === 'Credit' ? '' : m) ? 'selected' : ''}>${m === 'Credit' ? 'On credit' : m}</option>`).join('')}</select></label>
      <label class="f ${d.mode ? '' : 'hidden'}" id="cashwrap">${type === 'sales' ? 'Received into' : 'Paid from'}${cashHint()}<input data-f="cashAccount" data-pick="dl-cash" autocomplete="off" value="${fv('cashAccount')}" placeholder="${F.cash ? esc(F.cash) : d.mode === 'Cash' ? 'Cash' : 'Bank'}"></label>` : ''}
      ${type === 'sales' ? `<label class="f">Due date<input type="date" data-f="dueDate" value="${fv('dueDate')}"></label>` : ''}
      ${type === 'purchase' ? `<label class="f wide">Expense / purchase ledger<input data-f="account" list="dl-exp" value="${fv('account')}" placeholder="Purchases"></label>` : ''}
      ${type === 'sales' ? incomeField() : ''}
      <label class="f">VAT<select data-f="rate">${RATES.map(([v, l]) => `<option value="${v}" ${String(d.rate ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${ccField(fv)}
      ${type === 'quotation' ? inp('attention', 'Attention', '') : ''}
      <label class="f full">${type === 'quotation' ? 'Subject' : 'Description'}<input data-f="description" value="${fv('description')}" class="${filled('description')}"></label>
      ${type === 'sales' && st().invoiceTemplate === 'grid' ? `<label class="f">LPO no.<input data-f="lpoNo" value="${fv('lpoNo')}" maxlength="60"></label><label class="f">LPO date<input type="date" data-f="lpoDate" value="${fv('lpoDate')}"></label>
        <label class="f">Quotation ref.<input data-f="quoteRef" value="${fv('quoteRef')}" maxlength="80"></label><label class="f">Project<input data-f="project" value="${fv('project')}" maxlength="150"></label>
        <label class="f">Attention<input data-f="attention" value="${fv('attention')}" maxlength="80"></label><label class="f">Consignee<input data-f="consignee" value="${fv('consignee')}" maxlength="150" placeholder="same as customer"></label>
        <label class="f">Delivery note no.<input data-f="deliveryNote" value="${fv('deliveryNote')}" maxlength="60"></label>
        <label class="f">Less advance received (AED)<input type="number" step="0.01" data-f="advanceAmount" value="${fv('advanceAmount')}"></label><label class="f">Advance ref.<input data-f="advanceRef" value="${fv('advanceRef')}" maxlength="80" placeholder="e.g. 30%, receipt RV-0045"></label>
        <label class="f full">Payment terms<input data-f="payTerms" list="dl-payterms" value="${fv('payTerms')}" maxlength="250"></label><label class="f full">Delivery terms<input data-f="deliveryTerms" value="${fv('deliveryTerms')}" maxlength="250"></label>` : ''}
      ${type === 'quotation' && st().invoiceTemplate === 'grid' ? `<label class="f">Project<input data-f="project" value="${fv('project')}" maxlength="150"></label><label class="f">Valid until<input type="date" data-f="validUntil" value="${fv('validUntil')}"></label>
        <label class="f full">Payment terms<input data-f="payTerms" value="${fv('payTerms')}" maxlength="250"></label><label class="f full">Delivery terms<input data-f="deliveryTerms" value="${fv('deliveryTerms')}" maxlength="250"></label>` : ''}
      ${type === 'sales' && st().invoiceTemplate !== 'grid' ? `<label class="f full">Payment terms (optional, printed on the invoice)<input data-f="payTerms" list="dl-payterms" value="${fv('payTerms')}" maxlength="250" placeholder="e.g. Advance 50% and balance 50% after implementation"></label>` : ''}
      ${type === 'sales' ? `<datalist id="dl-payterms">${[...new Set([...PAY_TERMS, ...E.liveDocs(S.co.docs).filter(x => x.d.type === 'sales' && x.d.payTerms).map(x => x.d.payTerms)])].slice(0, 30).map(t => `<option value="${esc(t)}">`).join('')}</datalist>` : ''}
      ${type === 'sales' && st().invTheme === 'blue' ? `<label class="f">Ref no.<input data-f="refNo" value="${fv('refNo')}" maxlength="60"></label>` : ''}
      ${(type === 'sales' || type === 'quotation') && st().invoiceTemplate !== 'grid' && (featureOn('jobflow') || d.lpoNo || d.project) ? `<label class="f">Project / hotel<input data-f="project" value="${fv('project')}" maxlength="150"></label>${type === 'sales' ? `<label class="f">LPO no.<input data-f="lpoNo" value="${fv('lpoNo')}" maxlength="60"></label><label class="f">LPO date<input type="date" data-f="lpoDate" value="${fv('lpoDate')}"></label>` : ''}` : ''}
    </div><div id="phint">${S.co.rpOnly ? '' : partyHint(d.party)}</div>
    ${!vatReg() && type === 'purchase' ? `<p class="muted small" style="margin:10px 0 0">${esc(coName())} is not VAT registered, so VAT on bills is added to the cost.</p>` : ''}
    </div>
    ${linesTable()}
    <div class="panel">${totalsBlock()}</div>
    ${type === 'quotation' ? `<div class="panel"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><b>Terms and conditions</b>
      <span class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn sm" id="qtload" title="Replace the box with the company's standard terms">Load standard terms</button><button type="button" class="btn sm" id="qtsave" title="Use this text for every new quotation">Save as standard terms</button></span></div>
      <textarea data-f="terms" rows="14" style="width:100%;margin-top:6px;font-size:14px;line-height:1.45" placeholder="Terms and conditions printed on the quotation">${fv('terms')}</textarea>
      <p class="small muted" style="margin:4px 0 0">Edit freely for this quotation. New quotations start with the standard terms.</p></div>` : ''}
    ${type === 'sales' && einvOn() && vatReg() ? einvPanel() : ''}`;
  } else if (type === 'receipt' || type === 'payment') {
    top = `<div class="panel"><div class="grid">
      <label class="f">Date<input type="date" data-f="date" value="${fv('date')}" required></label>
      ${inp('number', type === 'receipt' ? 'Receipt no.' : 'Payment no.')}
      <label class="f wide">${partyLabel}<input data-f="party" list="dl-party" value="${fv('party')}" autocomplete="off"></label>
      ${type === 'payment' ? `<label class="f wide">Expense ledger <span class="hint">leave empty when paying a supplier</span><input data-f="account" list="dl-exp" value="${fv('account')}"></label>` : ''}
      <label class="f">Mode <span class="req" style="color:var(--red,#b42318)" aria-hidden="true">*</span><select data-f="mode" required aria-required="true"><option value="" ${d.mode ? '' : 'selected'} disabled>Choose: cash, cheque or bank…</option>${['Cash', 'Cheque', 'Bank transfer', 'Card'].map(m => `<option ${d.mode === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label class="f">${type === 'receipt' ? 'Collected by' : 'Paid by (handed over by)'} <span class="req" data-cbreq style="color:var(--red,#b42318);${['Cash', 'Cheque', ''].includes(d.mode || '') ? '' : 'display:none'}" aria-hidden="true">*</span><input data-f="collectedBy" list="dl-collect" maxlength="80" autocomplete="off" value="${fv('collectedBy')}" placeholder="Staff name"></label>
      <datalist id="dl-collect">${[...new Set(E.liveDocs(S.co.docs).filter(x => (x.d.type === 'receipt' || x.d.type === 'payment') && x.d.collectedBy).map(x => x.d.collectedBy))].sort().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <label class="f">${type === 'receipt' ? 'Received into' : 'Paid from'} <span class="req" style="color:var(--red,#b42318)" aria-hidden="true">*</span>${cashHint()}<input data-f="cashAccount" data-pick="dl-cash" autocomplete="off" value="${fv('cashAccount')}" required aria-required="true" placeholder="${F.cash ? esc(F.cash) : 'Choose the cash or bank account'}"></label>
      <label class="f">Amount<input type="number" step="0.01" data-f="total" value="${fv('total')}" required></label>
      ${type === 'payment' ? `<label class="f">VAT included <span class="hint">only for direct expenses</span><input type="number" step="0.01" data-f="vat" value="${num(d.vat) || ''}"></label>` : ''}
      ${inp('refNo', 'Cheque / reference no.')}
      ${ccField(fv)}
      <label class="f full">Narration<input data-f="description" value="${fv('description')}"></label>
    </div><div id="phint">${S.co.rpOnly ? '' : partyHint(d.party)}</div></div>
    <div class="panel" id="alloc">${allocBlock()}</div>
    ${F.isNew ? `<div id="extra">${extraBlock()}</div>` : ''}`;
  } else {
    top = `<div class="panel"><div class="grid">
      <label class="f">Date<input type="date" data-f="date" value="${fv('date')}" required></label>
      ${inp('number', 'Voucher no.')}
      ${type === 'journal' && fleetShow() ? ccField(fv) : ccOn() && type === 'journal' ? `<label class="f">Cost centre<input data-f="costCentre" list="dl-cc" value="${fv('costCentre')}"></label>` : ''}
      <label class="f full">Narration<input data-f="description" value="${fv('description')}"></label></div></div>
      ${type === 'contra' ? `<p class="muted small">Contra moves money between cash and bank ledgers only.</p>` : ''}
      ${jLines()}`;
  }
  main.innerHTML = `<div id="fw">${head}${bill}<div id="attwrap">${panelHtml(d.attachments, F.pend)}</div><form id="vf" autocomplete="off" novalidate>${top}
  <div class="formbar ${viewOnly ? 'hidden' : ''}">
    <button type="submit" class="btn primary" data-save="list">${S.admin && !F.isNew && d.reviewed === false && !rpReviewOn(type) ? 'Save and mark reviewed' : 'Save'}</button>
    ${rpReviewOn(type) && isRpReviewer() && d.reviewed !== true ? `<button type="submit" class="btn" data-save="reviewed" title="The cash or cheque has been handed over to you">Save and mark reviewed</button>` : ''}
    ${type === 'sales' || type === 'quotation' || type === 'delivery' ? `<button type="submit" class="btn" data-save="print">Save and print</button>` : ''}
    ${F.isNew ? `<button type="submit" class="btn" data-save="new">Save and add another</button>` : `<a class="btn" data-link href="${base()}/print/${F.id}" title="Open the saved entry to print or save as PDF">🖨 Print</a>${accDel ? '<button type="button" class="btn danger" id="del">Delete</button>' : ''}`}
    <span class="grow"></span><span class="muted small" id="savemsg">${existing && d.updatedAt ? `Last saved ${fdate(d.updatedAt.slice(0, 10))}${d.updatedBy || (d.edits || []).length ? ' by ' + esc(d.updatedBy || d.edits[d.edits.length - 1].by) : ''}` : ''}</span>
  </div></form>
  ${dl('dl-party', [...partyNames(partyTypes), ...E.ledgersIn(c, ...(['sales', 'receipt', 'quotation', 'delivery'].includes(type) ? ['Receivables'] : ['Payables', 'Indirect expenses', 'Other current liabilities']))])}
  ${type === 'payment' ? dl('dl-payee', [...partyNames(partyTypes), ...E.ledgersIn(c, 'Payables', 'Other current liabilities', 'Direct costs', 'Indirect expenses', 'Fixed assets', 'Advances & prepayments', 'Capital', 'Drawings')]) : ''}
  ${dl('dl-cash', cashChoices(cashL))}${dl('dl-all', allL)}
  ${dl('dl-exp', E.ledgersIn(c, 'Direct costs', 'Indirect expenses', 'Fixed assets', 'Advances & prepayments', 'Other current assets'))}
  ${dl('dl-inc', E.ledgersIn(c, 'Revenue', 'Other income'))}
  ${dl('dl-items', [...new Set([...c.items.map(i => i.d.name), ...pastLines().map(p => p.description)])])}
  ${dl('dl-units', [...UNITS, ...c.items.map(i => i.d.unit), ...pastLines().map(p => p.unit)])}
  ${dl('dl-cc', (st().costCentres || []).map(x => typeof x === 'string' ? x : x.name))}</div>`;
  bindForm(main);
  if (chatAutoPost && F.isNew) { chatAutoPost = false; setTimeout(() => { const b = $('[data-save="list"]', main); if (b) b.click(); }, 600); }   // Post entry from the chat: save with the normal checks
  const hb = $('#hist', main); if (hb) hb.onclick = () => showHistory(F.id);
  if (existing) bindPdf($('.pagehead', main), () => pdfOf(existing.d));
  const rvy = $('#rvyes', main), rvn = $('#rvno', main), redraw = () => renderForm(main, F.type, F.id, new URLSearchParams(location.search));
  if (rvy) rvy.onclick = async () => { rvy.disabled = true; if (await setReviewed(F.id, true)) redraw(); else rvy.disabled = false; };
  if (rvn) rvn.onclick = async () => { rvn.disabled = true; if (await setReviewed(F.id, false)) redraw(); else rvn.disabled = false; };
  if (!F.isNew && needsAll(d)) bindApprovalBox(main, F.id, redraw);
  else {
    const ay = $('#apyes', main), an = $('#apno', main);
    if (ay) ay.onclick = async () => { if (await approveEntry(F.id)) go(backHref(E.TYPES[F.type]), true); };
    if (an) an.onclick = async () => { if (await rejectEntry(F.id)) go(backHref(E.TYPES[F.type]), true); };
  }
  const cs = $('#ccsel', main);
  if (cs && F.isNew && F.type !== 'purchase') cs.addEventListener('change', () => {
    const n = cs.value ? nextNumber(F.type, cs.value) : { number: '', seq: undefined };
    const ni = $('[data-f="number"]', main); if (ni) ni.value = n.number;
    F.d.number = n.number; if (F.type === 'sales' || F.type === 'quotation' || F.type === 'delivery') F.d.seq = n.seq;
  });
  const redrawAtt = () => { const w = $('#attwrap', main); if (!w) return; w.innerHTML = panelHtml(F.d.attachments, F.pend); bindPanel(main, F, redrawAtt); };
  bindPanel(main, F, redrawAtt);
  recalc(main);
  if (viewOnly) lockForm(main);
}
function lockForm(main) {
  $$('#vf input, #vf select, #vf textarea, #vf button', main).forEach(el => { el.disabled = true; });
  $$('.formbar', main).forEach(el => el.remove());
  const p = $('#attp', main);
  if (p) $$('[data-arm], [data-prm], #att-scan, label[for="att-cam"], label[for="att-file"], #att-cam, #att-file', p).forEach(el => el.remove());
}

function incomeField() {
  const il = (F.d.incomeLines || []).filter(l => clean(l.account));
  if (il.length > 1) return `<div class="f wide">Income ledgers<span class="small" style="font-weight:400;color:var(--ink)">${il.map(l => `${esc(l.account)}${num(l.amount) ? ' ' + fmt(l.amount) : ''}`).join(', ')}</span></div>`;
  return `<label class="f wide">Income ledger<input data-f="__income" list="dl-inc" value="${esc(il[0] ? il[0].account : (F.d.account || ''))}" placeholder="Sales"></label>`;
}

function linesTable() {
  const items = ctx().items, showLines = F.type !== 'purchase' || F.d.items.length || items.length;
  if (!showLines) return `<div class="panel"><button type="button" class="btn sm" data-addline>Add item lines</button>${st().newItemBtn ? ' <button type="button" class="btn sm" data-newitem>+ Create stock item</button>' : ''} <span class="muted small">Optional. Without lines, type the amount below.</span></div>`;
  const rows = F.d.items.map((l, i) => {
    const it = E.matchItem(l, items), packs = it && it.d.altUnit && num(it.d.altFactor) > 0;
    return `<tr data-i="${i}">
      <td style="min-width:220px"><input data-l="description" list="dl-items" value="${esc(l.description)}" placeholder="Item or service">${F.type === 'quotation' || F.type === 'sales' || F.type === 'delivery' ? `<textarea data-l="details" rows="${l.details ? Math.min(6, 1 + Math.ceil(String(l.details).length / 70)) : 1}" placeholder="Details (optional, printed under the item)" style="width:100%;margin-top:4px;font-size:13px">${esc(l.details || '')}</textarea>` : ''}</td>
      <td style="width:110px">${packs ? `<input type="number" step="any" data-l="altQty" value="${l.altQty ?? ''}" title="${esc(it.d.altUnit)} of ${esc(it.d.altFactor)} ${esc(it.d.unit)}" placeholder="${esc(it.d.altUnit)}">` : '<span class="muted small">—</span>'}</td>
      <td style="width:110px"><input type="number" step="any" inputmode="decimal" data-l="qty" value="${l.qty ?? ''}" placeholder="1"></td>
      <td style="width:100px"><input data-l="unit" list="dl-units" placeholder="Select" value="${esc(l.unit || (it ? it.d.unit : ''))}"></td>
      <td style="width:120px"><input type="number" step="any" inputmode="decimal" data-l="rate" value="${fxOn() ? (l.frate !== '' && l.frate != null ? l.frate : (num(l.rate) ? Math.round(num(l.rate) / num(F.d.fxRate) * 100) / 100 : '')) : (num(l.rate) ? l.rate : '')}" placeholder="0.00"></td>${discCol() ? `<td style="width:110px"><input inputmode="decimal" data-l="disc" value="${num(l.discPct) ? l.discPct + '%' : num(l.disc) ? l.disc : ''}" placeholder="0 or 10%" title="Discount on this line: an amount, or a percentage such as 10%" style="text-align:right"></td>` : ''}
      <td style="width:130px" class="n"><span data-amt>${fmt(num(l.amount))}</span>${F.type === 'quotation' || F.type === 'sales' ? `<input data-l="amountText" value="${esc(l.amountText || '')}" placeholder="or: Free / Included" title="Printed instead of 0.00 when the amount is zero" style="width:120px;margin-top:4px;font-size:12px;text-align:right">` : ''}</td>
      <td style="width:40px"><button type="button" class="btn sm ghost" data-delline="${i}" aria-label="Remove line">✕</button></td></tr>`;
  }).join('');
  return `<div class="tablewrap" style="margin-bottom:16px"><table class="lines"><thead><tr><th>Description</th><th>Packs</th><th>Qty</th><th>Unit</th><th>Rate${fxOn() ? ' (' + esc(F.d.currency) + ')' : ''}</th>${discCol() ? '<th>Discount</th>' : ''}<th class="n">Amount</th><th></th></tr></thead><tbody>${rows}</tbody></table>
  <div style="padding:8px"><button type="button" class="btn sm" data-addline>Add line</button>${st().newItemBtn && ['purchase', 'sales', 'quotation', 'delivery'].includes(F.type) ? ' <button type="button" class="btn sm" data-newitem title="Create a new stock item and put it on a line">+ Create stock item</button>' : ''}</div></div>`;
}

function refreshRow(tr) {
  if (!tr) return;
  const i = +tr.dataset.i, l = F.d.items[i]; if (!l) return;
  const it = E.matchItem(l, ctx().items), packs = it && it.d.altUnit && num(it.d.altFactor) > 0;
  const cell = tr.children[1], hasPacks = !!cell.querySelector('[data-l="altQty"]');
  if (packs && !hasPacks) cell.innerHTML = `<input type="number" step="any" inputmode="decimal" data-l="altQty" value="${l.altQty ?? ''}" title="${esc(it.d.altUnit)} of ${esc(it.d.altFactor)} ${esc(it.d.unit)}" placeholder="${esc(it.d.altUnit)}">`;
  else if (!packs && hasPacks) { cell.innerHTML = '<span class="muted small">—</span>'; delete l.altQty; }
  const set = (k, v) => { const el = tr.querySelector(`[data-l="${k}"]`); if (el && el !== document.activeElement && v !== undefined) el.value = v; };
  set('unit', l.unit || ''); set('rate', num(l.rate) ? l.rate : '');
}

function totalsBlock() {
  const noLines = !F.d.items.length;
  return `<div class="totals">
    <div class="t"><span>Amount before VAT</span>${noLines ? `<input type="number" step="0.01" data-f="net" value="${num(F.d.net) || ''}" class="${F.filled.has('net') ? 'filled' : ''}">` : `<b class="num" data-show="net"></b>`}</div>
    <div class="t"><span>VAT <span class="muted small" data-show="vatlabel"></span></span><input type="number" step="0.01" data-f="vat" value="${num(F.d.vat) || ''}" class="${F.filled.has('vat') ? 'filled' : ''}"></div>
    <div class="t grand"><span>Total AED</span><b class="num" data-show="total"></b></div>
    ${F.d.totalOnBill ? `<div class="t small muted"><span>Total printed on bill</span><span class="num">${fmt(F.d.totalOnBill)}</span></div>` : ''}
  </div>`;
}

function jLines() {
  const rows = F.d.lines.map((l, i) => `<tr data-j="${i}"><td><input data-jl="account" ${F.type === 'contra' ? 'data-pick="dl-cash" autocomplete="off"' : 'list="dl-all"'} value="${esc(l.account)}" placeholder="Ledger"></td>
    <td style="width:150px"><input type="number" step="0.01" data-jl="debit" value="${num(l.debit) || ''}"></td><td style="width:150px"><input type="number" step="0.01" data-jl="credit" value="${num(l.credit) || ''}"></td>
    <td style="width:40px"><button type="button" class="btn sm ghost" data-deljl="${i}" aria-label="Remove line">✕</button></td></tr>`).join('');
  return `<div class="tablewrap"><table class="lines"><thead><tr><th>Ledger</th><th class="n">Debit</th><th class="n">Credit</th><th></th></tr></thead><tbody>${rows}</tbody>
  <tfoot><tr><td><button type="button" class="btn sm" data-addjl>Add line</button> <span data-show="jdiff" class="small"></span></td><td class="n" data-show="jdr"></td><td class="n" data-show="jcr"></td><td></td></tr></tfoot></table></div>`;
}

function openBills() {
  const want = F.type === 'receipt' ? 'sales' : 'purchase', pk = keyOf(F.d.party);
  if (!pk) return [];
  const own = new Map((F.d.allocations || []).map(a => [a.billId, num(a.amount)]));
  const saved = F.isNew ? new Map() : new Map(((S.co.byId.get(F.id) || { d: {} }).d.allocations || []).map(a => [a.billId, num(a.amount)]));
  return E.outstanding(ctx()).filter(o => o.type === want && keyOf(o.party) === pk && !E.settleOf((S.co.byId.get(o.id) || { d: {} }).d))
    .map(o => ({ ...o, due_amt: r2(o.due_amt + (saved.get(o.id) || 0)), alloc: own.get(o.id) || 0 }))
    .filter(o => o.due_amt > 0.004 || o.alloc).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}
/* ---- one receipt from several customers / one payment to several payees: extras are saved as linked entries (no. 12-2, 12-3 …) ---- */
const XW = () => F.type === 'receipt' ? { who: 'customer', also: 'Also received from', add: 'Add another customer', field: 'Customer', bills: 'invoices', want: 'sales' } : { who: 'payee', also: 'Also paid to', add: 'Add another payee', field: 'Paid to (supplier, staff or expense)', bills: 'bills', want: 'purchase' };
const extraSum = () => r2((F.extra || []).reduce((s, x) => s + num(x.amount), 0));
function billsFor(party, allocs) {
  const pk = keyOf(party); if (!pk) return [];
  const own = new Map((allocs || []).map(a => [a.billId, num(a.amount)]));
  return E.outstanding(ctx()).filter(o => o.type === XW().want && keyOf(o.party) === pk && !E.settleOf((S.co.byId.get(o.id) || { d: {} }).d))
    .map(o => ({ ...o, alloc: own.get(o.id) || 0 })).filter(o => o.due_amt > 0.004 || o.alloc).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}
function xBills(x, i) {
  const w = XW();
  if (!clean(x.party)) return `<p class="muted small" style="margin:8px 0 0">Choose the ${w.who} to see their open ${w.bills}.</p>`;
  const bills = billsFor(x.party, x.allocations);
  if (!bills.length) return `<p class="muted small" style="margin:8px 0 0">${w.want === 'sales' ? `No open invoices for ${esc(x.party)}. The amount will stay on account.` : `No open bills for ${esc(x.party)}. The amount is booked straight to ${esc(x.party)}.`}</p>`;
  return `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>No.</th><th>Date</th><th class="n">Total</th><th class="n">Open</th><th class="n" style="width:150px">Settle now</th></tr></thead><tbody>
  ${bills.map(b => `<tr><td>${esc(b.number)}</td><td>${fdate(b.date)}</td><td class="n">${fmt(b.total)}</td><td class="n">${fmt(b.due_amt)}</td><td><input type="number" step="0.01" data-xalloc="${b.id}" data-x="${i}" data-no="${esc(b.number)}" value="${b.alloc || ''}"></td></tr>`).join('')}
  </tbody></table></div>`;
}
function extraBlock() {
  const xs = F.extra || [], w = XW();
  return xs.map((x, i) => `<div class="panel" data-x="${i}">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0">${w.also}</h3><button type="button" class="btn sm ghost" data-delx="${i}">Remove</button></div>
    <div class="grid" style="margin-top:8px"><label class="f wide">${w.field}<input data-xf="party" data-x="${i}" list="${w.want === 'sales' ? 'dl-party' : 'dl-payee'}" value="${esc(x.party || '')}" autocomplete="off"></label>
    <label class="f">Amount ${w.want === 'sales' ? 'from' : 'to'} this ${w.who}<input type="number" step="0.01" data-xf="amount" data-x="${i}" value="${x.amount === '' || x.amount == null ? '' : esc(x.amount)}"></label></div>
    <div data-xbills="${i}">${xBills(x, i)}</div></div>`).join('')
  + `<div class="row" style="margin:-6px 0 18px"><button type="button" class="btn sm" data-addx>${w.add}</button><span class="small muted" data-show="xsplit"></span></div>`;
}
/* descriptions used before on this kind of entry (latest first), with their last unit and rate, so services and
   non-stock items come back as you type, even when they are not in Items and stock */
/* item-wise discount column on every sales invoice and quotation: an amount (AED) or a percentage such as 10% */
const fxOn = () => !!(F && ['sales', 'quotation', 'purchase'].includes(F.type) && F.d.currency && F.d.currency !== 'AED' && num(F.d.fxRate) > 0);
const discCol = () => F && (F.type === 'sales' || F.type === 'quotation');
function pastLines() {
  const types = F.type === 'purchase' ? ['purchase'] : ['sales', 'quotation'], seen = new Map();
  const docs = E.liveDocs(S.co.docs).filter(x => types.includes(x.d.type) && x.id !== F.id).sort((a, b) => String(b.d.date || '').localeCompare(String(a.d.date || '')));
  for (const x of docs) for (const l of x.d.items || []) { const t = clean(l.description); if (!t || num(l.rate) < 0 || seen.has(t.toLowerCase())) continue; seen.set(t.toLowerCase(), { description: t, unit: l.unit || '', rate: num(l.rate) }); if (seen.size >= 400) break; }
  return [...seen.values()];
}
/* last details (the text under an item) used for the same item on an earlier sales invoice, latest first;
   only for companies whose settings have lastDetails = true */
function lastDetails(name) {
  const key = clean(name).toLowerCase(); if (!key) return '';
  const docs = E.liveDocs(S.co.docs).filter(x => x.id !== F.id && ['sales', 'quotation', 'delivery'].includes(x.d.type))
    .sort((a, b) => (a.d.type === 'sales' ? 0 : 1) - (b.d.type === 'sales' ? 0 : 1) || String(b.d.date || '').localeCompare(String(a.d.date || '')) || String(b.d.number || '').localeCompare(String(a.d.number || '')));
  for (const x of docs) for (const l of x.d.items || []) if (clean(l.description).toLowerCase() === key && clean(l.details)) return l.details;
  return '';
}
function allocBlock() {
  if (S.co.rpOnly) return `<p class="muted" style="margin:0">Your accountant matches this ${F.type === 'receipt' ? 'receipt against invoices' : 'payment against bills'}.</p>`;
  const bills = openBills();
  if (!F.d.party) return `<p class="muted" style="margin:0">Choose who ${F.type === 'receipt' ? 'paid' : 'was paid'} to see their open ${F.type === 'receipt' ? 'invoices' : 'bills'}.</p>`;
  if (!bills.length) return `<p class="muted" style="margin:0">No open ${F.type === 'receipt' ? 'invoices' : 'bills'} for ${esc(F.d.party)}. The amount will stay on account.</p>`;
  return `<div class="row" style="justify-content:space-between"><h3 style="margin:0">Against ${F.type === 'receipt' ? 'invoices' : 'bills'}</h3><button type="button" class="btn sm" id="autoalloc">Settle oldest first</button></div>
  <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>No.</th><th>Date</th><th class="n">Total</th><th class="n">Open</th><th class="n" style="width:150px">Settle now</th><th style="width:46px">Pay</th></tr></thead><tbody>
  ${bills.map(b => `<tr><td>${esc(b.number)}</td><td>${fdate(b.date)}</td><td class="n">${fmt(b.total)}</td><td class="n">${fmt(b.due_amt)}</td><td><input type="number" step="0.01" data-alloc="${b.id}" data-no="${esc(b.number)}" data-max="${b.due_amt}" value="${b.alloc || ''}"></td><td style="text-align:center"><input type="checkbox" data-tick="${b.id}" data-no="${esc(b.number)}" data-max="${b.due_amt}" aria-label="Settle ${esc(b.number)} in full" ${b.alloc ? 'checked' : ''}></td></tr>`).join('')}
  </tbody></table></div><p class="small muted">Tick a ${F.type === 'receipt' ? 'invoice' : 'bill'} to settle it <b>in full</b>, or type an amount in <b>Settle now</b> to settle it <b>partly</b>. Several ${F.type === 'receipt' ? 'invoices' : 'bills'} can be settled from one ${F.type}.</p><p data-show="unalloc" style="font-weight:600;margin:6px 0 0"></p>`;
}

function einvPanel() {
  const fields = E.einvFields(computeDoc(), st());
  const need = fields.filter(f => f.need).length;
  let g = '';
  const html = fields.map(f => { const h = f.group !== g ? `<h5>${esc(f.group)}</h5>` : ''; g = f.group; return `${h}<div class="${f.need ? 'need' : ''}"><b>${f.no}</b><span>${esc(f.name)}</span><span class="val" title="${esc(f.value)}">${f.need ? 'missing' : esc(f.value)}</span></div>`; }).join('');
  return `<details class="panel" ${need ? 'open' : ''}><summary><b>E-invoice (PINT AE) fields</b> <span class="badge ${need ? 'red' : 'green'}">${need ? need + ' missing' : 'all 51 present'}</span></summary>
  <div class="grid" style="margin:14px 0">
    <label class="f">Buyer electronic address<input data-f="buyerEaddr" value="${esc(F.d.buyerEaddr || '')}" placeholder="0235:1040372490"></label>
    <label class="f">Buyer legal registration ID<input data-f="buyerEid" value="${esc(F.d.buyerEid || '')}"></label>
    <label class="f wide">Buyer address<input data-f="buyerAddress" value="${esc(F.d.buyerAddress || '')}"></label>
    <label class="f">Buyer city<input data-f="buyerCity" value="${esc(F.d.buyerCity || '')}"></label>
    <label class="f">Buyer country<input data-f="buyerCountry" value="${esc(F.d.buyerCountry || 'AE')}" maxlength="2"></label>
    <label class="f">Invoice type code<select data-f="invTypeCode">${[['380', '380 Tax invoice'], ['381', '381 Credit note'], ['383', '383 Debit note']].map(([v, l]) => `<option value="${v}" ${(F.d.invTypeCode || '380') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Transaction type code<input data-f="txnType" value="${esc(F.d.txnType || '00000000')}" maxlength="8"></label>
    <label class="f">Payment means code<select data-f="payMeans">${[['10', '10 Cash'], ['20', '20 Cheque'], ['30', '30 Credit transfer'], ['48', '48 Card'], ['1', '1 Not defined']].map(([v, l]) => `<option value="${v}" ${(F.d.payMeans || '30') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  </div>
  <div class="einv">${html}</div>
  <p class="small muted">Seller fields come from Settings. Line fields 39 to 51 repeat for every invoice line.</p></details>`;
}

function computeDoc() {
  const d = F.d, vr = vatReg();
  if (fxOn()) for (const l of d.items) if (l.frate !== '' && l.frate != null) l.rate = Math.round(num(l.frate) * num(d.fxRate) * 1e4) / 1e4;
  for (const l of d.items) { const g = (l.qty === '' || l.qty == null ? 1 : num(l.qty)) * num(l.rate); if (num(l.discPct)) l.disc = r2(g * num(l.discPct) / 100); l.amount = r2(g - num(l.disc)); }
  if (d.items.length) d.net = r2(d.items.reduce((s, l) => s + num(l.amount), 0));
  const pct = String(d.rate) === '5' ? 5 : 0;
  // payments and receipts: VAT only from the "VAT included" box (typed or read from the bill), never automatic
  if ((!F.vatManual || F.type === 'quotation' || F.type === 'delivery') && F.type !== 'payment' && F.type !== 'receipt') d.vat = r2(num(d.net) * pct / 100);
  if (F.type === 'receipt') d.vat = 0;
  if (!vr && F.type === 'sales') { d.vat = 0; d.rate = d.rate === '5' ? 'none' : d.rate; }
  if (F.type === 'receipt' || F.type === 'payment') { d.total = r2(num(d.total)); d.net = r2(d.total - num(d.vat)); }
  else if (F.type === 'journal' || F.type === 'contra') { const t = r2(d.lines.reduce((s, l) => s + num(l.debit), 0)); d.net = t; d.total = t; d.vat = 0; }
  else d.total = r2(num(d.net) + num(d.vat));
  return d;
}

function recalc(main) {
  const d = computeDoc();
  const show = (k, v) => { const el = $(`[data-show="${k}"]`, main); if (el) el.innerHTML = v; };
  show('net', fmt(d.net)); show('total', fmt(d.total));
  show('vatlabel', String(d.rate) === '5' ? '5%' : RATES.find(r => r[0] === String(d.rate))?.[1] || '');
  $$('tr[data-i]', main).forEach(tr => { const l = d.items[+tr.dataset.i]; const c = $('[data-amt]', tr); if (c && l) c.textContent = fmt(l.amount); });
  const vi = $('[data-f="vat"]', main); if (vi && !F.vatManual && document.activeElement !== vi && F.type !== 'payment') vi.value = num(d.vat) ? d.vat.toFixed(2) : '';
  if (F.type === 'journal' || F.type === 'contra') {
    const dr = r2(d.lines.reduce((s, l) => s + num(l.debit), 0)), cr = r2(d.lines.reduce((s, l) => s + num(l.credit), 0));
    show('jdr', fmt(dr)); show('jcr', fmt(cr));
    show('jdiff', Math.abs(dr - cr) < 0.005 ? '<span class="badge green">Balanced</span>' : `<span class="badge red">Difference ${fmt(Math.abs(dr - cr))}</span>`);
  }
  if (F.type === 'receipt' || F.type === 'payment') {
    const a = r2((d.allocations || []).reduce((s, x) => s + num(x.amount), 0));
    const xs = (F.extra || []).filter(x => clean(x.party) || num(x.amount)), mine = r2(num(d.total) - extraSum());
    show('xsplit', xs.length ? `Split of ${fmt(d.total)}: ${esc(d.party || d.account || 'first ' + XW().who)} ${fmt(mine)}${xs.map(x => `, ${esc(x.party || XW().who)} ${fmt(num(x.amount))}`).join('')}${mine <= 0.004 ? ' — the Amount above must be the full amount received' : ''}` : '');
    show('unalloc', a ? `Settling ${fmt(a)} of ${fmt(xs.length ? mine : d.total)}${(xs.length ? mine : d.total) - a > 0.004 ? `; ${fmt((xs.length ? mine : d.total) - a)} stays on account` : ''}${a - (xs.length ? mine : d.total) > 0.004 ? ' — more than the amount received' : ''}` : '');
  }
}

function lastFor(party, types) {
  const k = keyOf(party); if (!k) return null;
  const list = E.liveDocs(S.co.docs).filter(x => types.includes(x.d.type) && keyOf(x.d.party) === k).sort((a, b) => (b.d.date || '').localeCompare(a.d.date || ''));
  return list[0] ? list[0].d : null;
}

/* Tap-to-pick list for cash and bank accounts. Phone browsers often do not open a datalist on tap, so the list is drawn here. */
function bindCashPick(form) {
  let ul = null, inp = null;
  const close = () => { if (ul) ul.remove(); ul = inp = null; };
  const open = (t, all) => {
    const dl = document.getElementById(t.dataset.pick); if (!dl) return;
    const q = all ? '' : keyOf(t.value), names = [...dl.options].map(o => o.value).filter(v => !q || keyOf(v).includes(q));
    if (inp !== t) { close(); inp = t; ul = document.createElement('ul'); ul.className = 'picklist cashpick'; ul.setAttribute('role', 'listbox'); t.parentNode.style.position = 'relative'; t.after(ul); }
    ul.innerHTML = names.map(v => `<li role="option" data-v="${esc(v)}" class="${v === t.value ? 'on' : ''}"><span class="pn">${esc(v)}</span></li>`).join('') || (t.dataset.pick === 'dl-units' ? '<li class="muted">Not in the list. Keep typing to use your own unit.</li>' : '<li class="muted">No cash or bank account matches. Add it in Ledgers.</li>');
  };
  form.addEventListener('focusin', e => { if (e.target.dataset.pick) open(e.target, true); });
  form.addEventListener('click', e => {
    if (e.target.closest('.cashpick')) { e.preventDefault(); return; }   // keeps the label from refocusing the field
    if (e.target.dataset.pick) open(e.target, true);
  });
  form.addEventListener('input', e => { if (e.target.dataset.pick) open(e.target, false); });
  form.addEventListener('focusout', e => { if (e.target === inp) setTimeout(() => { if (document.activeElement !== inp) close(); }, 150); });
  form.addEventListener('keydown', e => { if (e.key === 'Escape' && ul) close(); });
  form.addEventListener('pointerdown', e => {
    const li = e.target.closest('.cashpick li[data-v]'); if (!li) return;
    e.preventDefault();
    const t = inp; t.value = li.dataset.v; close();
    t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function bindForm(main) {
  const form = $('#vf', main);
  bindCashPick(form);
  bindAddNew(form, F.type);
  bindMobilePick(form);
  const qtl = $('#qtload', form); if (qtl) qtl.onclick = async () => {
    const box = $('[data-f="terms"]', form), std = st().quoteTerms || (isArms() ? ARMS_QUOTE_TERMS : standardTerms());
    if (clean(box.value) && !(await confirmBox('Replace the terms in this quotation with the standard terms?', 'Replace'))) return;
    box.value = std; box.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const qts = $('#qtsave', form); if (qts) qts.onclick = async () => {
    const t = String($('[data-f="terms"]', form).value || '').trim();
    if (!t) return toast('The terms box is empty.', true);
    if (!(await confirmBox('Use these terms as the standard terms for every new quotation?', 'Save as standard'))) return;
    try { await saveSettings({ ...st(), quoteTerms: t }); toast('Standard terms saved'); } catch (er) { toast(errMsg(er), true); }
  };
  if (!F.isNew) {
    const ask = async () => {
      if (F.editReason || F.asking) return;
      F.asking = true;
      const r = await reasonBox('ask'); F.asking = false;
      if (!r) { S.dirty = false; return renderForm(main, F.type, F.id, new URLSearchParams(location.search)); }   // Cancel: the change is undone
      if (r.action === 'delete') { try { await deleteWithReason(r.reason); } catch (er) { toast(errMsg(er), true); } return; }
      F.editReason = r.reason; toast(`Editing: ${r.reason}`);
    };
    form.addEventListener('input', e => { if (e.target.matches('input,select,textarea')) ask(); }, true);
    form.addEventListener('change', e => { if (e.target.matches('input,select,textarea')) ask(); }, true);
    form.addEventListener('click', e => { if (e.target.closest('[data-delline],[data-deljl],[data-addline],[data-addjl]')) ask(); }, true);
  }
  if (F.type === 'receipt' || F.type === 'payment') form.addEventListener('change', e => {
    if (!e.target.dataset || e.target.dataset.f !== 'mode') return;
    e.target.style.borderColor = '';
    const st2 = $('[data-cbreq]', form); if (st2) st2.style.display = ['Cash', 'Cheque'].includes(e.target.value) ? '' : 'none';
  });
  if ((F.type === 'receipt' || F.type === 'payment') && !F.cash) {
    const LATER = ['total', 'refNo', 'costCentre', 'description', 'narration', 'terms'];
    form.addEventListener('focusin', e => {
      const t = e.target, box = $('[data-f="cashAccount"]', form);
      if (!box || box.disabled || clean(box.value) || t === box) return;
      const later = (t.dataset && (LATER.includes(t.dataset.f) || t.dataset.alloc || t.dataset.tick)) || t.closest('#alloc');
      if (!later) return;
      box.style.borderColor = 'var(--red, #b42318)';
      toast(`Choose the ${F.type === 'receipt' ? 'Received into' : 'Paid from'} account first.`, true);
      setTimeout(() => box.focus(), 0);
    });
    form.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.f === 'cashAccount' && clean(e.target.value)) e.target.style.borderColor = ''; });
  }
  form.addEventListener('change', e => {   // tick boxes in the open bills table
    const t = e.target; if (!t.dataset || !t.dataset.tick) return;
    const id = t.dataset.tick;
    F.d.allocations = (F.d.allocations || []).filter(a => a.billId !== id);
    if (t.checked) F.d.allocations.push({ billId: id, number: t.dataset.no, amount: r2(num(t.dataset.max)) });
    const sum = r2(F.d.allocations.reduce((s, a) => s + num(a.amount), 0) + extraSum());
    if (t.checked && num(F.d.total) < sum) { F.d.total = sum; const tf = $('[data-f="total"]', main); if (tf) tf.value = sum; }
    S.dirty = true; $('#alloc', main).innerHTML = allocBlock(); recalc(main);
  });
  form.addEventListener('wheel', e => { if (e.target.type === 'number' && document.activeElement === e.target) e.target.blur(); }, { passive: true });
  form.addEventListener('input', e => {
    const t = e.target; S.dirty = true;
    if (t.dataset.f) {
      const k = t.dataset.f;
      if (k === '__income') F.d.incomeLines = clean(t.value) ? [{ account: clean(t.value), amount: 0 }] : [];
      else F.d[k] = t.value;
      if (k === 'total' && (F.type === 'receipt' || F.type === 'payment') && !F.allocHinted && !S.co.rpOnly && F.d.party && !(F.d.allocations || []).length && openBills().length) {
        F.allocHinted = true;
        const al = $('#alloc', main); if (al) { setTimeout(() => al.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 300); al.style.outline = '3px solid #E9B44C'; al.style.borderRadius = '10px'; setTimeout(() => { al.style.outline = ''; }, 2500); }
      }
      if (k === 'costCentre' && fleetShow() && DRV_TYPES.includes(F.type)) {   // a new vehicle: its (first) driver fills in; can be changed or cleared
        const vv = (fleetShow() || []).find(v => v.no === t.value); F.d.driver = clean(((vv && vv.drivers) || [])[0] || '');
        const ds = $('#drvsel', main); if (ds) ds.outerHTML = driverSelect();
      }
      if (k === 'vat') F.vatManual = t.value !== '';
      if (k === 'mode') { const w = $('#cashwrap', main); if (w) w.classList.toggle('hidden', !t.value); }
      if (k === 'rate') F.vatManual = false;
    } else if (t.dataset.l) {
      const i = +t.closest('tr').dataset.i, l = F.d.items[i], k = t.dataset.l;
      if (k === 'disc') { const v = String(t.value || '').trim(); if (/%$/.test(v)) { l.discPct = num(v.replace('%', '')); } else { delete l.discPct; l.disc = v === '' ? '' : num(v); } }
      else l[k] = ['qty', 'rate', 'altQty'].includes(k) ? (t.value === '' ? '' : num(t.value)) : t.value;
      if (k === 'rate' && fxOn()) { l.frate = l.rate; l.rate = l.frate === '' ? '' : Math.round(num(l.frate) * num(F.d.fxRate) * 1e4) / 1e4; }   // typed in the customer's currency
      const it = E.matchItem(l, ctx().items);
      if (k === 'altQty' && it && num(it.d.altFactor) > 0) { l.qty = r2(num(t.value) * num(it.d.altFactor)); l.altUnit = it.d.altUnit; const q = $('[data-l="qty"]', t.closest('tr')); if (q) q.value = l.qty; }
      if (k === 'description' && it && it.d.bundle && l.bundleOf !== it.id && (F.type === 'quotation' || F.type === 'sales')) {
        const b = it.d.bundle; l.bundleOf = it.id;
        if (b.details) l.details = b.details; if (b.qty) l.qty = b.qty; if (b.unit) l.unit = b.unit; if (b.rate != null) l.rate = b.rate;
        for (const a of b.addLines || []) if (!F.d.items.some(x => clean(x.description).toLowerCase() === clean(a.description).toLowerCase()))
          F.d.items.push({ description: a.description, details: a.details || '', qty: a.qty ?? 1, unit: a.unit || '', rate: a.rate ?? 0, amount: r2(num(a.qty ?? 1) * num(a.rate ?? 0)), amountText: a.amountText || '' });
        if (F.type === 'quotation' && b.plans) { F.d.plans = b.plans; F.d.plansMode = b.plansMode || 'both'; }
        if (F.type === 'quotation' && b.subject && !clean(F.d.description)) F.d.description = b.subject;
        setTimeout(() => redrawNow(main), 0);
      }
      if (k === 'description' && it) { l.itemId = it.id; if (!l.unit) l.unit = it.d.unit || ''; if (!num(l.rate)) { const r = F.type === 'purchase' ? num(it.d.purchaseRate) : num(it.d.saleRate); if (r) l.rate = r; } }
      else if (k === 'description' && !it && clean(t.value)) { const p = pastLines().find(z => z.description.toLowerCase() === clean(t.value).toLowerCase()); if (p) { const tr = t.closest('tr'); if (!l.unit && p.unit) { l.unit = p.unit; const u = $('[data-l="unit"]', tr); if (u) u.value = p.unit; } if (!num(l.rate) && p.rate) { l.rate = p.rate; const rr = $('[data-l="rate"]', tr); if (rr) rr.value = p.rate; } } }
      if (k === 'description' && st().lastDetails && ['sales', 'quotation', 'delivery'].includes(F.type) && !clean(l.details) && clean(t.value)) {
        const ld = lastDetails(t.value); if (ld) { l.details = ld; const ta = $('[data-l="details"]', t.closest('tr')); if (ta) { ta.value = ld; ta.rows = Math.min(6, 1 + Math.ceil(String(ld).length / 70)); } } }
      F.vatManual = false;
    } else if (t.dataset.jl) {
      const i = +t.closest('tr').dataset.j; F.d.lines[i][t.dataset.jl] = t.dataset.jl === 'account' ? t.value : num(t.value);
    } else if (t.dataset.xf) {
      const x = F.extra[+t.dataset.x]; if (x) x[t.dataset.xf] = t.dataset.xf === 'amount' ? (t.value === '' ? '' : num(t.value)) : t.value;
    } else if (t.dataset.xalloc) {
      const x = F.extra[+t.dataset.x], id = t.dataset.xalloc, v = num(t.value);
      if (x) { x.allocations = (x.allocations || []).filter(a => a.billId !== id); if (v) x.allocations.push({ billId: id, number: t.dataset.no, amount: r2(v) }); }
    } else if (t.dataset.alloc) {
      const id = t.dataset.alloc, v = num(t.value);
      F.d.allocations = (F.d.allocations || []).filter(a => a.billId !== id);
      if (v) F.d.allocations.push({ billId: id, number: t.dataset.no, amount: r2(v) });
    }
    recalc(main);
  });
  form.addEventListener('change', e => {
    if (drawing) return;
    const t = e.target;
    if (t.dataset.f === 'party' && t.value) {
      const pf = (F.type === 'sales' || F.type === 'purchase' || F.type === 'quotation' || F.type === 'delivery') ? partyFill(t.value) : null;
      if (pf) {   // the customer / supplier details win over what the last invoice had
        for (const k of ['partyTrn', 'partyEmirate', 'buyerAddress']) if (pf[k]) F.d[k] = pf[k];
        if (F.type === 'quotation' && pf.attention && !F.d.attention) F.d.attention = pf.attention;
        const cur = (pf.p && pf.p.currency) || 'AED';
        if (cur !== 'AED' && F.d.currency !== cur) { F.d.currency = cur; aedRate(cur).then(r => { if (r && F.d.currency === cur) { F.d.fxRate = r.rate; F.d.fxSource = r.source; F.d.fxAt = r.date; recalc(main); redrawKeepScroll(main); } else if (!r) toast(`No rate found for ${cur}. Type it in the Currency box.`, true); }); }
        else if (cur === 'AED' && F.d.currency && F.isNew) { delete F.d.currency; delete F.d.fxRate; }
      }
      if (F.type === 'sales') { const due = dueFrom(F.d.date, partyOf(t.value)); if (due && (!F.d.dueDate || F.d.dueDate === F.autoDue)) { F.d.dueDate = due; F.autoDue = due; } }
      const p = lastFor(t.value, F.type === 'sales' || F.type === 'quotation' || F.type === 'delivery' || F.type === 'receipt' ? ['sales', 'quotation'] : ['purchase', 'payment']);
      if (p) { for (const k of ['partyTrn', 'partyEmirate', 'buyerEaddr', 'buyerEid', 'buyerAddress', 'buyerCity']) if (!F.d[k] && p[k]) F.d[k] = p[k]; if (F.type === 'purchase' && !F.d.account && p.account) F.d.account = p.account; }
      if (F.type === 'receipt' || F.type === 'payment') { F.d.allocations = []; $('#alloc', main).innerHTML = allocBlock(); }
      redrawKeepScroll(main);
    }
    if (t.dataset.xf === 'party') { const i = +t.dataset.x, x = F.extra[i]; if (x) { x.allocations = []; const w = $(`[data-xbills="${i}"]`, main); if (w) w.innerHTML = xBills(x, i); } recalc(main); }
    if (t.dataset.l === 'description') refreshRow(t.closest('tr'));
    if (t.dataset.f === 'date' && F.type === 'sales' && F.d.party) { const due = dueFrom(t.value, partyOf(F.d.party)); if (due && (!F.d.dueDate || F.d.dueDate === F.autoDue)) { F.d.dueDate = due; F.autoDue = due; const di = $('[data-f="dueDate"]', main); if (di) di.value = due; } }
    if (t.dataset.f === 'rate' || t.dataset.f === 'mode') redrawKeepScroll(main);
  });
  $('#fw', main).addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-addline')) { F.d.items.push({ description: '', qty: 1, unit: '', rate: '', amount: 0 }); redrawKeepScroll(main); }
    else if (b.hasAttribute('data-newitem')) {   // create the item (Items window), then put it on the first empty line or a new one
      const { itemDialog } = await import('./admin.js');
      itemDialog(null, null, { unit: 'PCS', onSaved: name => {
        const it = E.itemsOf(S.co.docs).find(i => E.keyOf(i.d.name) === E.keyOf(name)), d0 = it ? it.d : {};
        const pick = (...v) => v.find(x => x !== '' && x != null) ?? '', rate = F.type === 'purchase' ? pick(d0.purchaseRate, d0.costRate) : pick(d0.saleRate);
        let l = F.d.items.find(x => !String(x.description || '').trim() && !Number(x.amount)); if (!l) { l = { description: '', qty: 1, unit: '', rate: '', amount: 0 }; F.d.items.push(l); }
        Object.assign(l, { description: name, unit: d0.unit || l.unit || '', rate: rate === '' ? l.rate : rate }); l.amount = E.r2(Number(l.qty || 0) * Number(l.rate || 0)); S.dirty = true; redrawKeepScroll(main); } });
    }
    else if (b.dataset.delline != null) { F.d.items.splice(+b.dataset.delline, 1); S.dirty = true; redrawKeepScroll(main); }
    else if (b.hasAttribute('data-addjl')) { F.d.lines.push({ account: '', debit: 0, credit: 0 }); redrawKeepScroll(main); }
    else if (b.dataset.deljl != null) { F.d.lines.splice(+b.dataset.deljl, 1); S.dirty = true; redrawKeepScroll(main); }
    else if (b.dataset.att) { const a = (F.d.attachments || []).find(x => x.id === b.dataset.att); if (a) openAttachment(F.id, a); }
    else if (b.hasAttribute('data-addx')) { F.extra.push({ party: '', amount: '', allocations: [] }); S.dirty = true; redrawKeepScroll(main); }
    else if (b.dataset.delx != null) { F.extra.splice(+b.dataset.delx, 1); S.dirty = true; redrawKeepScroll(main); }
    else if (b.id === 'autoalloc') {
      let left = r2(num(F.d.total) - extraSum()); F.d.allocations = [];
      for (const o of openBills()) { if (left <= 0.004) break; const a = r2(Math.min(left, o.due_amt)); F.d.allocations.push({ billId: o.id, number: o.number, amount: a }); left = r2(left - a); }
      $('#alloc', main).innerHTML = allocBlock(); recalc(main); S.dirty = true;
    } else if (b.id === 'del') {
      const r = await reasonBox('delete'); if (!r) return;
      try { await deleteWithReason(r.reason); } catch (er) { toast(errMsg(er), true); }
    }
  });
  for (const id of ['bill-cam', 'bill-file']) { const inp = $('#' + id, main); if (inp) inp.onchange = () => { if (inp.files.length) doRead(main, [...inp.files]); inp.value = ''; }; }
  form.addEventListener('submit', e => { e.preventDefault(); save(main, (e.submitter && e.submitter.dataset.save) || 'list'); });
}

let drawing = false, pending = false;
function redrawKeepScroll(main) {
  if (drawing || pending) return; pending = true;
  requestAnimationFrame(() => { pending = false; drawing = true; try { redrawNow(main); } finally { drawing = false; } });
}
function redrawNow(main) { const y = window.scrollY; const a = document.activeElement; const sel = a && (a.dataset.l || a.dataset.f || a.dataset.jl) ? { k: a.dataset.l ? 'l' : a.dataset.f ? 'f' : 'jl', v: a.dataset.l || a.dataset.f || a.dataset.jl, i: a.closest('tr')?.dataset.i ?? a.closest('tr')?.dataset.j } : null; draw(main); window.scrollTo(0, y);
  if (sel) { const q = sel.i != null ? `tr[data-${sel.k === 'jl' ? 'j' : 'i'}="${sel.i}"] [data-${sel.k}="${sel.v}"]` : `[data-${sel.k}="${sel.v}"]`; const el = $(q, main); if (el) el.focus(); } }

async function doRead(main, files) {
  const form = $('#vf', main), msg = document.createElement('div');
  msg.className = 'readingmsg'; msg.setAttribute('role', 'status'); msg.innerHTML = '<span class="spin"></span>Reading bill…';
  document.body.appendChild(msg); form.classList.add('reading'); $$('button, .billbar label', main).forEach(b => b.setAttribute('disabled', ''));
  try {
    const { result: r, images } = await readBill(sb, files, F.type === 'receipt' ? 'sales' : F.type === 'payment' ? 'purchase' : F.type, coName());
    const f = files[0], isPdf = /pdf/i.test(f.type) || /\.pdf$/i.test(f.name);
    F.pend.push(isPdf && f.size < 6e6 ? { name: f.name, type: 'application/pdf', b64: await fileToB64(f) } : { name: (f.name || 'bill').replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', b64: images[0].b64 });
    const set = (k, v) => { if (v != null && v !== '') { F.d[k] = v; F.filled.add(k); } };
    if (F.type === 'payment' || F.type === 'receipt') {
      set('party', r.party); set('date', r.date); set('refNo', r.number); set('description', r.description);
      if (r.total != null) set('total', r.total);
      if (F.type === 'payment' && vatReg() && num(r.vat) > 0) set('vat', r.vat);
      if (F.type === 'payment' && !F.d.account && r.party) { const p = lastFor(r.party, ['purchase', 'payment']); if (p && p.account) F.d.account = p.account; }
      F.d.autoFilled = true; F.d.bill = r;
      S.dirty = true; drawing = true; try { draw(main); } finally { drawing = false; }
      const miss = ['party', 'date', 'total'].filter(k => !F.filled.has(k));
      toast(miss.length ? `Read. Check and fill: ${miss.join(', ').replace('party', F.type === 'payment' ? 'paid to' : 'received from').replace('total', 'amount')}.` : 'Read. Check the highlighted fields, then save.');
      return;
    }
    set('party', r.party); set('partyTrn', r.partyTrn); set('date', r.date); set('number', r.number); set('description', r.description);
    if (E.emirateOf(r.partyEmirate)) set('partyEmirate', E.emirateOf(r.partyEmirate));
    const vr = vatReg();
    if (F.type === 'purchase' && !vr) { set('net', r.total ?? r.net); F.d.vat = 0; F.d.rate = 'none'; F.vatManual = true; }
    else { set('net', r.net); if (r.vat != null) { F.d.vat = r.vat; F.filled.add('vat'); F.vatManual = true; } F.d.rate = num(r.vat) > 0 ? '5' : (r.vatRate === '0' ? '0' : (vr ? F.d.rate : 'none')); }
    const useLines = r.lines.length && (F.type === 'sales' || ctx().items.length);
    if (useLines) { F.d.items = r.lines.map(l => ({ description: l.description, qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount })); const ln = r2(F.d.items.reduce((s, l) => s + num(l.qty) * num(l.rate), 0)); if (r.net != null && Math.abs(ln - r.net) > 0.05) F.d.items = []; }
    else if (F.type === 'purchase') F.d.items = [];
    if (F.type === 'sales' && !F.d.items.length) F.d.items = [];
    Object.assign(F.d, { autoFilled: true, bill: r, totalOnBill: r.total, vatOnBill: r.vat, vatRateOnBill: r.vatRate });
    if (F.type === 'purchase') { const p = lastFor(r.party, ['purchase', 'payment']); if (p && !F.d.account && p.account) F.d.account = p.account; }
    S.dirty = true; drawing = true; try { draw(main); } finally { drawing = false; }
    const miss = ['party', 'date', 'number', 'net'].filter(k => !F.filled.has(k));
    toast(miss.length ? `Bill read. Check and fill: ${miss.join(', ').replace('party', F.type === 'sales' ? 'customer' : 'supplier').replace('net', 'amount')}.` : 'Bill read. Check the highlighted fields, then save.');
  } catch (e) { toast(e.message || String(e), true); draw(main); }
  finally { msg.remove(); }
}

/* Changing or deleting a saved entry: ask what to do and why. The reason is kept on the entry (and in the activity log). */
const REASONS = ['Duplicate entry', 'Wrong date', 'Wrong amount', 'Wrong customer / supplier', 'Wrong account / cash or bank', 'Wrong VAT', 'Wrong item or description', 'Wrong entry', 'Other'];
function reasonBox(mode) {   // mode: 'ask' (edit or delete), 'edit' or 'delete'
  return new Promise(res => {
    const T = E.TYPES[F.type], what = `${T.label.toLowerCase()} ${F.d.number || ''}`.trim();
    const m = modal(`<h2>${mode === 'delete' ? 'Delete' : mode === 'edit' ? 'Change' : 'Change or delete'} a saved entry</h2>
      <p>You are ${mode === 'delete' ? 'deleting' : 'changing'} the saved <b>${esc(what)}</b>${F.d.date ? ` dated ${esc(fdate(F.d.date))}` : ''}${F.d.party ? ` (${esc(F.d.party)})` : ''}.</p>
      <div class="grid" style="grid-template-columns:1fr"><label class="f">Reason<select id="rsn"><option value="">Choose a reason…</option>${REASONS.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>
      <label class="f hidden" id="rsnow">Details<input id="rsno" maxlength="200" placeholder="Write the reason"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn" type="button" id="rsc">Cancel</button>
        ${mode !== 'delete' ? '<button class="btn primary" type="button" id="rse">Edit the saved entry</button>' : ''}
        ${mode !== 'edit' ? '<button class="btn danger" type="button" id="rsd">Delete the saved entry</button>' : ''}</div>`);
    const sel = $('#rsn', m.el), oth = $('#rsno', m.el);
    sel.onchange = () => $('#rsnow', m.el).classList.toggle('hidden', !['Other', 'Wrong entry'].includes(sel.value));
    const why = () => { const r = sel.value; if (!r) { toast('Choose a reason.', true); sel.focus(); return null; }
      const extra = clean(oth.value); if (r === 'Other' && !extra) { toast('Write the reason.', true); oth.focus(); return null; } return extra ? `${r}: ${extra}` : r; };
    let done = false; const fin = v => { if (done) return; done = true; m.close(); res(v); };
    $('#rsc', m.el).onclick = () => fin(null);
    const e = $('#rse', m.el); if (e) e.onclick = () => { const r = why(); if (r) fin({ action: 'edit', reason: r }); };
    const d = $('#rsd', m.el); if (d) d.onclick = () => { const r = why(); if (r) fin({ action: 'delete', reason: r }); };
    const watch = setInterval(() => { if (!document.body.contains(m.el)) { clearInterval(watch); fin(null); } }, 300);   // Esc or a click outside = Cancel
  });
}
async function deleteWithReason(reason) {
  const now = new Date().toISOString();
  await patchDoc(F.id, { deleted: true, deleteReason: reason, deletedBy: S.user.email, deletedAt: now, updatedAt: now });
  S.dirty = false; toast('Deleted'); go(backHref(E.TYPES[F.type]));
}

async function save(main, after) {
  const d = computeDoc(), T = E.TYPES[F.type];
  const err = m => { toast(m, true); };
  if (!F.isNew && !F.editReason) {
    const r = await reasonBox('ask'); if (!r) return;
    if (r.action === 'delete') { try { await deleteWithReason(r.reason); } catch (er) { toast(errMsg(er), true); } return; }
    F.editReason = r.reason;
  }
  if (!F.isNew) { d.editReason = F.editReason; d.editLog = [...(d.editLog || []).slice(-19), { at: new Date().toISOString(), by: S.user.email, reason: F.editReason }]; }
  if (!d.date) return err('Enter the date.');
  if (['sales', 'purchase', 'quotation', 'delivery'].includes(F.type) && !clean(d.party)) return err(`Enter the ${F.type === 'purchase' ? 'supplier' : 'customer'}.`);
  if ((F.type === 'receipt' || F.type === 'payment') && !clean(d.party) && !clean(d.account)) return err('Enter who paid or was paid.');
  if (featureOn('jobflow') && (F.type === 'purchase' || (F.type === 'payment' && !clean(d.party))) && !d.jobOrder) { const jb = $('[data-f="jobOrder"]', main); if (jb) jb.focus(); return err('Choose the job order for this cost, or General.'); }
  if ((F.type === 'receipt' || F.type === 'payment') && !S.co.rpOnly && clean(d.party) && !(F.extra || []).length) {
    const ob = openBills(), settled = r2((d.allocations || []).reduce((s, a) => s + num(a.amount), 0)), rest = r2(num(d.total) - settled);
    if (ob.length && rest > 0.004 && !(await confirmBox(`${fmt(rest)} of this ${F.type} is <b>not settled</b> against any ${F.type === 'receipt' ? 'invoice' : 'bill'} of ${esc(clean(d.party))} (${ob.length} open).<br><br>Keep it <b>on account</b> (advance), or go back and choose the ${F.type === 'receipt' ? 'invoices' : 'bills'} to settle?`, 'Keep on account'))) {
      const al = $('#alloc', main); if (al) al.scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
  }
  if (F.type === 'receipt' || F.type === 'payment') {
    const modeBox = $('[data-f="mode"]', main), cbBox = $('[data-f="collectedBy"]', main);
    if (!d.mode) { if (modeBox) { modeBox.style.borderColor = 'var(--red, #b42318)'; modeBox.focus(); } return err('Choose the mode: cash, cheque, bank transfer or card.'); }
    if (['Cash', 'Cheque'].includes(d.mode) && !clean(d.collectedBy)) { if (cbBox) { cbBox.style.borderColor = 'var(--red, #b42318)'; cbBox.focus(); } return err(`Enter who ${F.type === 'receipt' ? 'collected' : 'handed over'} the ${d.mode.toLowerCase()}.`); }
    if (d.mode === 'Cheque' && !clean(d.refNo) && !(await confirmBox('No cheque number entered. Save without it?', 'Save'))) return;
    const acc = clean(d.cashAccount) || F.cash || '';
    const where = F.type === 'receipt' ? 'Received into' : 'Paid from';
    const box = $('[data-f="cashAccount"]', main);
    const stop = m => { if (box) { box.style.borderColor = 'var(--red, #b42318)'; box.focus(); } return err(m); };
    if (!acc) return stop(`Choose the ${where} account (cash or bank) before saving.`);
    const cashSet = new Set(E.ledgersIn(ctx(), 'Cash & bank', 'Credit cards').map(keyOf));
    if (!cashSet.has(keyOf(acc)) && !/^(cash|bank)$/i.test(acc)) return stop(`${acc} is not a cash, bank or card account. Choose one from the list, or add it with + Add new.`);
  }
  const cnOk = ['sales', 'purchase'].includes(F.type) && num(d.total) < 0;   // credit note / debit note: a sales invoice or bill with minus quantities
  if (F.type !== 'quotation' && F.type !== 'delivery' && !(num(d.total) > 0) && !cnOk && !d.lines.length) return err('Enter the amount.');
  if (F.type === 'journal' || F.type === 'contra') {
    d.lines = d.lines.filter(l => clean(l.account) && (num(l.debit) || num(l.credit)));
    if (d.lines.length < 2) return err('A journal needs at least two ledger lines.');
    const dr = r2(d.lines.reduce((s, l) => s + num(l.debit), 0)), cr = r2(d.lines.reduce((s, l) => s + num(l.credit), 0));
    if (Math.abs(dr - cr) > 0.004) return err(`Debit and credit differ by ${fmt(Math.abs(dr - cr))}.`);
    if (F.type === 'contra') { const cash = new Set(E.ledgersIn(ctx(), 'Cash & bank', 'Credit cards').map(keyOf)); const bad = d.lines.find(l => !cash.has(keyOf(l.account)) && !/cash|bank/i.test(l.account)); if (bad) return err(`${bad.account} is not a cash, bank or credit card ledger. Use a journal instead.`); }
  }
  if (['sales', 'purchase', 'quotation', 'delivery'].includes(F.type) && clean(d.partyTrn) && d.partyEmirate !== 'OUTSIDE UAE') {   // same TRN rule as the customer / supplier details
    const t = trnCheck(d.partyTrn, '');
    if (!t.ok) return err(`${F.type === 'purchase' ? 'Supplier' : 'Customer'} TRN: ${t.msg}`);
    d.partyTrn = t.value;
    const prevTrn = F.isNew ? '' : ((S.co.byId.get(F.id) || { d: {} }).d.partyTrn || '');
    if (t.warn && t.value !== prevTrn && t.value !== (partyOf(d.party) || {}).trn && !(await confirmBox(esc(t.warn) + '<br><br>Save anyway?', 'Save anyway'))) return;
  }
  if (F.type === 'sales' && !d.mode && !S.co.rpOnly) {   // credit limit from the customer details
    const was = F.isNew ? null : S.co.byId.get(F.id), old = was && !E.isHeld(was.d) && !E.settleOf(was.d) && keyOf(was.d.party) === keyOf(d.party) ? num(was.d.total) : 0;
    const cc = creditCheck(d.party, num(d.total), old);
    if (cc && cc.over) {
      const msg = `This invoice takes ${esc(clean(d.party))} over its credit limit.<br>Limit ${fmt(cc.limit)} | owed before this invoice ${fmt(cc.now)} | after it ${fmt(cc.after)} (<b>${fmt(cc.by)} over</b>).`;
      if (st().creditBlock && !S.admin) return err(`${clean(d.party)} is over its credit limit by ${fmt(cc.by)}. Collect a payment first, or ask your administrator to approve.`);
      if (!(await confirmBox(msg + (st().creditBlock ? '<br><br>Credit control is on. Save anyway as firm staff?' : '<br><br>Save anyway?'), 'Save anyway'))) return;
      if (st().creditBlock) d.creditOverride = { by: S.user.email, at: new Date().toISOString(), over: cc.by };
    }
  }
  if (F.type === 'purchase' && d.number) {
    const dup = E.liveDocs(S.co.docs).find(x => x.id !== F.id && x.d.type === 'purchase' && keyOf(x.d.party) === keyOf(d.party) && keyOf(x.d.number) === keyOf(d.number));
    if (dup && !(await confirmBox(`Bill ${esc(d.number)} from ${esc(d.party)} is already entered (${fdate(dup.d.date)}, ${fmt(dup.d.total)}). Save it again?`, 'Save anyway'))) return;
  }
  if (S.co.rpOnly) {   // the database accepts only new, unsettled receipts and payments (and contra where allowed) from this login
    if (!F.isNew || !(F.type === 'receipt' || F.type === 'payment' || (F.type === 'contra' && S.co.rpContra))) return err(`Your login can only enter new receipts and payments${S.co.rpContra ? ' and contra' : ''}.`);
    d.allocations = []; for (const x of (F.extra || [])) x.allocations = [];
  }
  if (F.type === 'receipt' || F.type === 'payment') {
    const a = r2((d.allocations || []).reduce((s, x) => s + num(x.amount), 0));
    if (a - num(d.total) > 0.004) return err('You are settling more than the amount. Reduce the settled amounts.');
    d.against = (d.allocations || []).map(x => `${x.number} (${fmt(x.amount)})`).join(', ');
    if (!d.mode) d.mode = 'Cash';
  }
  let splits = [], grand = 0;
  if ((F.type === 'receipt' || F.type === 'payment') && F.isNew && (F.extra || []).length) {
    splits = F.extra.filter(x => clean(x.party) || num(x.amount));
    for (const x of splits) {
      if (!clean(x.party)) return err(`Enter the ${XW().who} for each “${XW().also}” line, or remove it.`);
      if (!(num(x.amount) > 0)) return err(`Enter the amount ${F.type === 'receipt' ? 'received from' : 'paid to'} ${clean(x.party)}.`);
      if (r2((x.allocations || []).reduce((s, a) => s + num(a.amount), 0)) - num(x.amount) > 0.004) return err(`You are settling more than ${fmt(num(x.amount))} for ${clean(x.party)}.`);
    }
    if (splits.length) {
      grand = r2(num(d.total)); const mine = r2(grand - splits.reduce((s, x) => s + num(x.amount), 0));
      if (mine - num(d.vat) <= 0.004) return err(`Amount must be the full amount ${F.type === 'receipt' ? 'received' : 'paid'}, more than the other ${XW().who}s’ amounts together.`);
      if (r2((d.allocations || []).reduce((s, x) => s + num(x.amount), 0)) - mine > 0.004) return err(`You are settling more than ${fmt(mine)} for ${clean(d.party)}.`);
      d.total = mine; d.net = r2(mine - num(d.vat)); d.splitGroup = F.id; d.splitPart = 1; d.splitParts = splits.length + 1; d.splitTotal = grand;
    }
  }
  d.items = (d.items || []).filter(l => clean(l.description) || num(l.amount));
  d.party = clean(d.party); d.account = clean(d.account); d.cashAccount = clean(d.cashAccount);
  const settled = F.type === 'receipt' || F.type === 'payment' || ((F.type === 'sales' || F.type === 'purchase') && !!d.mode);
  if (F.cash && settled && !d.cashAccount) d.cashAccount = F.cash;   // vehicle entries default to the owner's cash
  if (S.co.ownership) {   // an owner using a company account sends the entry to the office for approval
    if (settled && d.cashAccount !== F.cash) { d.approval = 'pending'; d.approvalAsked = new Date().toISOString(); }
    else delete d.approval;
    delete d.rejectedReason; delete d.approvedBy; delete d.approvedAt;
  }
  d.partyEmirate = d.partyEmirate === 'OUTSIDE UAE' ? d.partyEmirate : (E.emirateOf(d.partyEmirate) || '');
  if (F.lim && !F.lim.includes(d.costCentre)) return err('Choose the vehicle this entry is for.');
  if (fleetVeh() && !clean(d.costCentre)) return err('Choose the vehicle this entry is for, or General for office costs.');
  if (fleetShow() && DRV_TYPES.includes(F.type)) { d.driver = clean(d.driver || ''); if (!d.driver) delete d.driver; } else delete d.driver;
  d.enteredByFirm = d.enteredByFirm ?? !!S.admin;
  if (rpReviewOn(F.type)) {   // only the reviewer login marks it reviewed; a change from any other login needs a new review
    const was = !F.isNew && d.reviewed === true;
    if (after === 'reviewed' && isRpReviewer()) Object.assign(d, { reviewed: true, reviewedBy: S.user.email, reviewedAt: new Date().toISOString() });
    else if (!(was && isRpReviewer())) { d.reviewed = false; delete d.reviewedBy; delete d.reviewedAt; }
  } else d.reviewed = !!S.admin;
  if (F.type === 'sales' || F.type === 'purchase') d.status = E.settleOf(d) ? 'paid' : (d.status === 'paid' && !F.isNew ? d.status : 'unpaid');
  if (F.type === 'sales' && einvOn() && vatReg()) d.einv = true;
  for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k];
  const btns = $$('.formbar button', main); btns.forEach(b => b.disabled = true);
  const prevAllocs = F.isNew ? [] : (((S.co.byId.get(F.id) || { d: {} }).d.allocations) || []);
  try {
    while (F.pend.length) { const meta = await uploadAttachment(F.id, F.pend[0]); d.attachments = [...(d.attachments || []), meta]; F.pend.shift(); }
    await saveDoc(F.id, d, F.version);
    if (F.isNew && d.type === 'quotation' && d.estimateId) { const ex = S.co.byId.get(d.estimateId); if (ex && !ex.d.quotationId) { try { await saveDoc(ex.id, { ...ex.d, quotationId: F.id, status: 'Quoted' }, ex.version); } catch (_) { /* the quotation is saved; the link can be redone */ } } }
    const extraAllocs = [];
    for (const [i, x] of splits.entries()) {
      const xd = JSON.parse(JSON.stringify(d)); delete xd.edits; delete xd.createdAt; delete xd.updatedAt; delete xd.createdBy; delete xd.updatedBy;
      Object.assign(xd, { party: clean(x.party), account: '', vat: 0, bill: null, autoFilled: false, total: r2(num(x.amount)), net: r2(num(x.amount)), allocations: x.allocations || [], attachments: [],
        against: (x.allocations || []).map(a => `${a.number} (${fmt(a.amount)})`).join(', '), number: `${d.number}-${i + 2}`, splitPart: i + 2 });
      await saveDoc(newId(), xd, null); extraAllocs.push(...xd.allocations);
    }
    if (splits.length) F.extra = [];
    if ((F.type === 'receipt' || F.type === 'payment') && !S.co.rpOnly) await refreshStatuses([...(d.allocations || []), ...prevAllocs, ...extraAllocs]);
    if (F.type === 'sales' && d.fromQuote) { try { await patchDoc(d.fromQuote, { invoiceId: F.id }); } catch (_) { /* ignore */ } }
    if (F.type === 'sales' && d.fromDelivery && F.isNew) { try { await patchDoc(d.fromDelivery, { invoiceId: F.id, invoiceNo: d.number }); } catch (_) { /* ignore */ } }
    if (F.type === 'sales' && Array.isArray(d.fromDeliveries) && F.isNew) for (const id of d.fromDeliveries) { try { await patchDoc(id, { invoiceId: F.id, invoiceNo: d.number }); } catch (_) { /* ignore */ } }
    S.dirty = false; if (d.approval === 'pending' && S.co.ownership) toast(`${T.label} ${d.number || ''} saved and sent to ${coName()} for approval`); else toast(splits.length ? `${T.label} ${d.number} saved for ${splits.length + 1} ${XW().who}s (${fmt(grand)})` : `${T.label} ${d.number || ''} saved`);
    if (after === 'print') go(`${base()}/print/${F.id}`);
    else if (after === 'new') { go(`${base()}/${T.page}/new${F.fq ? '?' + F.fq : ''}`, true); }
    else go(backHref(T));
  } catch (e) { if (grand) d.total = grand; toast(errMsg(e), true); btns.forEach(b => b.disabled = false); }
}
async function refreshStatuses(allocs) {
  const outs = new Map(E.outstanding(ctx()).map(o => [o.id, o]));
  const seen = new Set();
  for (const a of allocs) {
    if (seen.has(a.billId)) continue; seen.add(a.billId);
    const o = outs.get(a.billId), x = S.co.byId.get(a.billId); if (!o || !x) continue;
    const want = o.due_amt <= 0.004 ? 'paid' : 'unpaid';
    if (x.d.status !== want) { try { await patchDoc(a.billId, { status: want }); } catch (_) { /* status is informational */ } }
  }
}

/* ====================== print ====================== */
const PRINTABLE = ['sales', 'quotation', 'delivery', 'receipt', 'payment', 'purchase', 'journal', 'contra'];
/* stamp on the printout: companies with Settings → "Ask about the stamp when printing" choose each time (with / without) */
let noStamp = false, doPrices = false;
function askPrices() {
  return new Promise(res => {
    const m = modal(`<h2 style="margin-top:0">Print the delivery order with rate and amount?</h2><p class="small muted">Without: only items, quantities and units are printed.</p>
      <div class="row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap"><button class="btn ghost" data-c="">Cancel</button><button class="btn" data-c="no">No, without rates</button><button class="btn primary" data-c="yes">Yes, with rate and amount</button></div>`);
    m.el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { m.close(); res(b.dataset.c ? b.dataset.c === 'yes' : null); });
  });
}
const stampOn = s => !!s.stamp && !noStamp;
const askStampOn = () => !!(st().askStamp && st().stamp);
function askStamp() {
  return new Promise(res => {
    const m = modal(`<h2 style="margin-top:0">Print with the stamp?</h2><div style="display:flex;gap:16px;align-items:center;margin:6px 0 14px"><img src="${esc(st().stamp)}" alt="" style="max-height:70px;max-width:160px;border:1px solid var(--rule);border-radius:6px;padding:4px;background:#fff"><span class="small muted">The stamp uploaded in Settings goes above "For ${esc(coName())}".</span></div>
      <div class="row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap"><button class="btn ghost" data-c="">Cancel</button><button class="btn" data-c="no">Without stamp</button><button class="btn primary" data-c="yes">With stamp</button></div>`);
    m.el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { m.close(); res(b.dataset.c ? b.dataset.c === 'yes' : null); });
  });
}
export function renderPrint(main, id) {
  const x = S.co.byId.get(id);
  if (!x) { main.innerHTML = '<h1>Entry not found</h1>'; return; }
  const d = x.d, T = E.TYPES[d.type], vr = vatReg();
  main.innerHTML = `<div class="row noprint" style="margin-bottom:14px"><button class="btn primary" id="prbtn">Print</button>
    ${sunmiSlipOn() && SLIP_TYPES.includes(d.type) ? '<button class="btn" id="sunmibtn" title="Prints a 58 mm slip on the Sunmi built-in printer (needs the RawBT app on the Sunmi)">🖨 Print to Sunmi</button>' : ''}
    ${pdfButtons()}
    <a class="btn" data-link href="${base()}/${T.page}/${id}">Edit</a>
    ${d.kind === 'manpower' ? '' : `<a class="btn" data-link href="${base()}/${T.page}/new?copy=${id}">Copy</a>`}
    ${d.type === 'sales' && einvOn() && vr ? '<button class="btn" id="xml">Download e-invoice XML</button>' : ''}
    <a class="btn ghost" data-link href="${base()}/${T.page}">Back to list</a></div>
  <div id="prdoc">${voucherDoc(d)}</div>`;
  const redraw = () => { $('#prdoc', main).innerHTML = voucherDoc(d); };
  const choose = async () => {
    if (d.type === 'delivery') { const p = await askPrices(); if (p === null) return false; doPrices = p; redraw(); }
    if (!askStampOn()) return true; const c = await askStamp(); if (c === null) return false; noStamp = !c; redraw(); return true; };
  const reset = () => { noStamp = false; doPrices = false; setTimeout(redraw, 500); };
  $('#prbtn', main).onclick = async () => { if (!(await choose())) return; window.print(); reset(); };
  bindPdf($('.row.noprint', main), async () => { if (!(await choose())) return null; try { return pdfOf(d); } finally { reset(); } });
  const sb2 = $('#sunmibtn', main); if (sb2) sb2.onclick = () => { try { printSlip(d); } catch (e) { toast('Could not print to the Sunmi: ' + (e.message || e), true); } };
  const xb = $('#xml', main); if (xb) xb.onclick = () => download(`${slugFile(d.number)}-pint-ae.xml`, E.einvXml(d, st()), 'application/xml');
}
/* ====================== proforma invoice ======================
   Made from a quotation and printed straight away. It is never saved (no entry, no ledger, no list); only the number series
   moves on (Settings: proformaPrefix + proformaNext, e.g. PR1001 → PR1002). Companies with Settings → "Proforma invoice from quotations". */
export const proformaOn = () => !!st().proformaOn;
const proformaNo = () => `${st().proformaPrefix ?? 'PR'}${num(st().proformaNext) || 1001}`;
export function renderProforma(main, qid) {
  const x = S.co.byId.get(qid);
  if (!x || (x.d.type !== 'quotation' && x.d.type !== 'delivery')) { main.innerHTML = '<h1>Quotation or delivery order not found</h1>'; return; }
  if (!proformaOn()) { main.innerHTML = '<div class="note">Proforma invoices are not switched on for this company (Admin → Settings).</div>'; return; }
  const q = x.d, isDo = q.type === 'delivery', ref = isDo ? (q.quoteRef || q.quotationNo || '') : q.number;
  const d = { ...JSON.parse(JSON.stringify(q)), type: 'sales', proforma: true, number: proformaNo(), date: today(), quoteRef: ref, quotationNo: ref, invoiceId: '', joNo: '', terms: '' };
  if (isDo) d.deliveryNote = q.number;
  let used = '';   // the number this page has taken from the series (taken on the first Print / PDF only)
  main.innerHTML = `<div class="row noprint" style="margin-bottom:6px"><button class="btn primary" id="prbtn">Print proforma invoice</button>${pdfButtons()}
    <a class="btn ghost" data-link href="${base()}/${isDo ? 'delivery-orders' : 'quotations'}/${qid}">Back to ${isDo ? 'delivery order' : 'quotation'}</a></div>
    <p class="small muted noprint" id="pfnote">Not saved anywhere. The number <b>${esc(d.number)}</b> is taken when you print or save the PDF; the next proforma continues the series.</p>
    <div id="prdoc">${voucherDoc(d)}</div>`;
  const redraw = () => { $('#prdoc', main).innerHTML = voucherDoc(d); };
  const take = async () => {   // reserve the number: read the latest series, use it, move the series on
    if (used) return true;
    d.number = proformaNo(); const n = (num(st().proformaNext) || 1001) + 1;
    try { await saveSettings({ ...st(), proformaNext: n }); } catch (er) { toast(errMsg(er), true); return false; }
    used = d.number; $('#pfnote', main).innerHTML = `Proforma invoice <b>${esc(used)}</b> printed. Not saved; the next proforma will be ${esc(proformaNo())}.`; redraw(); return true;
  };
  const choose = async () => { if (!(await take())) return false; if (!askStampOn()) return true; const c = await askStamp(); if (c === null) return false; noStamp = !c; redraw(); return true; };
  $('#prbtn', main).onclick = async () => { if (!(await choose())) return; window.print(); noStamp = false; setTimeout(redraw, 500); };
  bindPdf($('.row.noprint', main), async () => { if (!(await choose())) return null; try { return pdfOf(d); } finally { noStamp = false; setTimeout(redraw, 500); } });
}
/** what Save as PDF / Share make for an entry */
function pdfOf(d) {
  const T = E.TYPES[d.type], word = d.type === 'sales' ? (vatReg() ? 'Tax invoice' : 'Invoice') : d.type === 'quotation' ? 'Quotation' : d.type === 'delivery' ? 'Delivery order' : `${T.label} voucher`;
  return { html: voucherDoc(d), name: pdfName(word, d.number), title: `${word} ${d.number || ''}`.trim(),
    text: `${word} ${d.number || ''} from ${coName()}, ${fdate(d.date)}, AED ${fmt(num(d.total))}` };
}
/** the printed layout of an invoice, bill, voucher or quotation (also used for the PDF) */
/* "Grid" tax invoice: details grid, items with specification and sizes, commercial terms, signature and Received by.
   Used only by companies whose settings have invoiceTemplate = 'grid'. */
/* the company address on two lines: a line break typed in Settings is kept; otherwise a long address is split
   after the comma nearest its middle (e.g. "Office #335, ETA Star House Building," / "Al Muteena, Dubai, UAE") */
function twoLines(addr) {
  const a = String(addr || '').trim(); if (!a) return '';
  if (/\r?\n/.test(a)) return a.split(/\r?\n/).map(x => esc(x.trim())).join('<br>');
  if (a.length <= 40) return esc(a);
  let best = -1; for (let k = a.indexOf(','); k > -1; k = a.indexOf(',', k + 1)) if (best < 0 || Math.abs(k - a.length / 2) < Math.abs(best - a.length / 2)) best = k;
  return best > 0 ? `${esc(a.slice(0, best + 1))}<br>${esc(a.slice(best + 1).trim())}` : esc(a);
}
function gridInvoice(d) {
  const q = d.type === 'quotation';
  const s = st(), vr = vatReg(), pct = String(d.rate) === '5' ? 5 : 0, items = d.items || [];
  const fx = d.currency && d.currency !== 'AED' && num(d.fxRate) > 0 ? num(d.fxRate) : 0, cv = v => fx ? r2(v / fx) : v, cur = fx ? d.currency : 'AED';
  const cell = (l, v) => `<td style="background:#EEF2F6;font-weight:bold;width:15%">${l}</td><td style="width:35%">${v || ''}</td>`;
  const lpo = d.lpoNo ? `${esc(d.lpoNo)}${d.lpoDate ? ' dated ' + fdate(d.lpoDate) : ''}` : '', qref = esc(d.quoteRef || d.quotationNo || '');
  const detail = t => esc(t || '').split('\n').map(x => /^sizes?\s*:/i.test(x) ? `<b>${x.replace(/:.*/, ':')}</b>${x.replace(/^[^:]*:/, '')}` : x).join('<br>');
  const qty = r2(items.reduce((a, l) => a + num(l.qty), 0)), adv = num(d.advanceAmount), hasDisc = items.some(l => num(l.disc)), discT = r2(items.reduce((a, l) => a + num(l.disc), 0));
  const rowsH = items.map((l, i) => { const v = cv(r2(num(l.amount) * pct / 100));
    return `<tr><td style="text-align:center;font-weight:bold">${i + 1}</td><td><div style="font-weight:bold">${esc(l.description || '')}</div>${l.details ? `<div style="font-size:10px;color:#333">${detail(l.details)}</div>` : ''}</td>
      <td class="n" style="font-weight:bold">${l.qty === '' ? '' : esc(l.qty)}</td><td style="text-align:center;font-weight:bold">${esc(l.unit || '')}</td><td class="n">${(l.rateDp ? Number(fx && l.frate !== '' && l.frate != null ? num(l.frate) : cv(num(l.rate))).toFixed(l.rateDp) : fmt(fx && l.frate !== '' && l.frate != null ? num(l.frate) : cv(num(l.rate))))}</td>${hasDisc ? `<td class="n">${num(l.disc) ? fmt(cv(num(l.disc))) : ''}</td>` : ''}<td class="n">${fmt(cv(num(l.amount)))}</td>${vr ? `<td class="n">${fmt(v)}</td><td class="n">${fmt(r2(cv(num(l.amount)) + v))}</td>` : ''}</tr>`; }).join('');
  const C = items.map(l => { const q = l.qty === '' || l.qty == null ? 1 : num(l.qty), rate = fx && l.frate !== '' && l.frate != null ? num(l.frate) : cv(num(l.rate)), tax = cv(num(l.amount)), vat = r2(tax * pct / 100);
    return { l, q, rate, sub: r2(q * rate), disc: cv(num(l.disc)), tax, vat, gross: r2(tax + vat) }; });
  const CT = k => r2(C.reduce((a, x) => a + x[k], 0));
  const term = (l, v) => v ? `<tr><td style="background:#EEF2F6;font-weight:bold;width:15%">${l}</td><td colspan="3">${esc(v).replace(/\n/g, '<br>')}</td></tr>` : '';
  const bank = invoiceBanks(s).map(lines => lines.join(' · ')).join('\n');
  return `<div class="doc gridinv" style="font-size:11px"><style>@page{@bottom-center{content:"Page " counter(page) " of " counter(pages);font-size:8pt;color:#555}}</style>
    <div style="display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:end;gap:12px;border-bottom:2px solid #1F3A5F;padding-bottom:6px;margin-bottom:6px">
      <div style="justify-self:start">${s.logo ? `<img src="${esc(s.logo)}" alt="" style="max-height:105px;max-width:260px;display:block">` : ''}</div>
      <div style="text-align:center;line-height:1.3;white-space:nowrap"><div style="font-size:20px;font-weight:bold;color:#65081F">${d.proforma ? 'PROFORMA INVOICE' : q ? 'QUOTATION' : d.isReturn ? (vr ? 'TAX CREDIT NOTE' : 'CREDIT NOTE') : vr ? 'TAX INVOICE' : 'INVOICE'}</div><div style="font-size:10px;color:#555">${d.proforma ? 'فاتورة مبدئية' : q ? 'عرض سعر' : d.isReturn ? (vr ? 'إشعار دائن ضريبي' : 'إشعار دائن') : vr ? 'فاتورة ضريبية' : 'فاتورة'}</div></div>
      <div style="justify-self:end;text-align:right;line-height:1.5"><b style="font-size:15px;color:#65081F;white-space:nowrap">${esc(coName())}</b><br>${twoLines(s.address)}${[s.phone && 'Tel: ' + esc(s.phone), s.email && 'Email: ' + esc(s.email)].filter(Boolean).length ? '<br>' + [s.phone && 'Tel: ' + esc(s.phone), s.email && 'Email: ' + esc(s.email)].filter(Boolean).join('<br>') : ''}${s.trn ? `<br>TRN: ${esc(s.trn)}` : ''}</div></div>
    ${q ? `<table class="gtab"><tr>${cell('Quotation No.', esc(d.number))}${cell('Date', fdate(d.date) + (fx ? ` · Currency ${esc(cur)}` : ''))}</tr>
      <tr>${cell('Customer', esc(d.party || ''))}${cell('Customer TRN', esc(d.partyTrn || ''))}</tr>
      <tr>${cell('Address', esc(d.buyerAddress || d.partyEmirate || ''))}${cell('Attention', esc(d.attention || ''))}</tr>
      <tr>${cell('Project', esc(d.project || ''))}${cell('Valid until', d.validUntil ? fdate(d.validUntil) : '')}</tr>
      ${d.description ? `<tr><td style="background:#EEF2F6;font-weight:bold;width:15%">Subject</td><td colspan="3">${esc(d.description)}</td></tr>` : ''}</table>` : `<table class="gtab"><tr>${cell(d.proforma ? 'Proforma No.' : 'Invoice No.', esc(d.number))}${cell('Date', fdate(d.date) + (fx ? ` · Currency ${esc(cur)}` : ''))}</tr>
      <tr>${cell('Customer', esc(d.party || ''))}${cell('Customer TRN', esc(d.partyTrn || ''))}</tr>
      <tr>${cell('Address', esc(d.buyerAddress || d.partyEmirate || ''))}${cell('LPO No.', lpo)}</tr>
      <tr>${cell('Consignee', esc(d.consignee || d.party || ''))}${cell('Quotation Ref.', qref)}</tr>
      <tr>${cell('Project', esc(d.project || ''))}${cell('Attention', esc(d.attention || ''))}</tr>
      ${d.deliveryNote || d.dueDate ? `<tr>${cell('Delivery Note', esc(d.deliveryNote || ''))}${cell('Due date', d.dueDate ? fdate(d.dueDate) : '')}</tr>` : ''}</table>`}
    <table class="gtab gcols" style="margin-top:8px;table-layout:fixed"><colgroup><col style="width:27.5%"><col style="width:9%"><col style="width:5.5%"><col style="width:6.5%"><col style="width:8.5%"><col style="width:8%"><col style="width:9%"><col style="width:5.5%"><col style="width:8%"><col style="width:12.5%"></colgroup>
      <thead><tr><th>DESCRIPTION</th><th class="n">QUANTITY</th><th>UNIT</th><th class="n">UNIT PRICE</th><th class="n">SUB TOTAL</th><th class="n">DISCOUNT AMOUNT</th><th class="n">TAXABLE VALUE</th><th>VAT RATE</th><th class="n">VAT AMOUNT</th><th class="n">GROSS VALUE</th></tr></thead><tbody>
      ${C.map(x => `<tr><td><div style="font-weight:bold">${esc(x.l.description || '')}</div>${x.l.details ? `<div style="font-size:10px;color:#333">${detail(x.l.details)}</div>` : ''}</td><td class="n">${x.l.qty === '' ? '' : fmt(x.q)}</td><td style="text-align:center">${esc(x.l.unit || '')}</td><td class="n">${fmt(x.rate)}</td><td class="n"><b>${fmt(x.sub)}</b></td><td class="n">${x.disc ? fmt(x.disc) : ''}</td><td class="n">${fmt(x.tax)}</td><td style="text-align:center">${pct}%</td><td class="n">${fmt(x.vat)}</td><td class="n">${fmt(x.gross)}</td></tr>`).join('')}
      <tr style="font-weight:bold;background:#F7F9FB"><td style="text-align:center">TOTAL</td><td class="n">${fmt(qty)}</td><td></td><td></td><td class="n">${fmt(CT('sub'))}</td><td class="n">${fmt(CT('disc'))}</td><td class="n">${fmt(cv(num(d.net)))}</td><td></td><td class="n">${fmt(cv(num(d.vat)))}</td><td class="n">${fmt(cv(num(d.total)))}</td></tr>
      ${adv ? `<tr><td colspan="9">Less: advance received${d.advanceRef ? ' (' + esc(d.advanceRef) + ')' : ''}</td><td class="n">−${fmt(cv(adv))}</td></tr>
        <tr style="font-weight:bold;background:#F7F9FB"><td colspan="9">BALANCE DUE (${esc(cur)})</td><td class="n">${fmt(cv(r2(num(d.total) - adv)))}</td></tr>` : ''}</tbody></table>
    <div style="font-style:italic;margin:4px 0">Amount in words: ${fx ? esc(String(E.amountInWords(cv(num(d.total)))).replace(/UAE Dirhams?/i, curName(cur)).replace(/\bfils\b/i, 'cents')) : esc(E.amountInWords(num(d.total)))}${fx ? `<br><span style="font-style:normal">Exchange rate 1 ${esc(cur)} = ${fx} AED · AED equivalent: excluding VAT ${fmt(num(d.net))}${vr ? `, VAT ${fmt(num(d.vat))}` : ''}, total <b>AED ${fmt(num(d.total))}</b></span>` : ''}</div>
    ${q && d.kind === 'manpower' ? mpQuoteExtra(d) : ''}
    <table class="gtab"><tr><td colspan="4" style="background:#EEF2F6;font-weight:bold">Commercial Terms</td></tr>
      ${term('Payment', d.payTerms)}${term('Delivery', d.deliveryTerms)}${term('Bank', bank)}${term('Notes', d.notes || (q ? '' : s.invoiceNotes))}${q ? term('Terms', d.terms) : ''}</table>
    <table class="gtab" style="margin-top:8px"><tr><td style="background:#EEF2F6;font-weight:bold;width:50%">For ${esc(coName())}</td><td style="background:#EEF2F6;font-weight:bold">${q ? 'Accepted by (Customer)' : 'Received by (Customer)'}</td></tr>
      <tr><td style="height:46px;vertical-align:bottom">${stampOn(s) ? `<img src="${esc(s.stamp)}" alt="" style="max-height:${num(s.stampSize) || 56}px;max-width:100%"><br>` : ''}Authorized Signatory &amp; Stamp</td><td style="line-height:2">Name: ___________________________<br>Signature &amp; Stamp: __________________<br>Date: ____________</td></tr></table>
    <div style="margin-top:6px;border-top:1px solid #9aa7b5;font-size:9px;color:#555;padding-top:3px;display:flex;justify-content:space-between"><span>${esc(coName())} | ${d.proforma ? 'Proforma Invoice' : q ? 'Quotation' : vr ? 'Tax Invoice' : 'Invoice'}</span><span>Made with Basix</span></div></div>`;
}

/* manpower quotation (ARMS-style): hire period and hours, who provides what, and the staff list when the names are to be printed */
const MP_PROVIDE = [['accommodation', 'Accommodation'], ['transport', 'Transport to site'], ['food', 'Food'], ['visa', 'Visa and insurance'], ['ppe', 'PPE and tools'], ['medical', 'Medical']];
function mpQuoteExtra(d) {
  const pv = d.provide || {}, tick = '&#10003;', thc = 'style="border:1px solid #ccd5df;padding:4px 8px;background:#EEF2F6;text-align:center"', th = 'style="border:1px solid #ccd5df;padding:4px 8px;background:#EEF2F6;text-align:left"', td = 'style="border:1px solid #ccd5df;padding:4px 8px"', tc = 'style="border:1px solid #ccd5df;padding:4px 8px;text-align:center"';
  const named = (d.staff || []).filter(s => clean(s.name));
  const per = [d.from ? `from ${fdate(d.from)}` : '', d.to ? `to ${fdate(d.to)}` : d.from ? '(open)' : ''].filter(Boolean).join(' ');
  return `<div style="margin-top:12px;font-size:12px"><p style="margin:0 0 6px"><b>Working hours:</b> ${esc(d.normal || 8)} hours per day, ${esc(d.days || 26)} days per month. Overtime as per the rates shown.${per ? ` <b>Hire period:</b> ${per}.` : ''}</p>
    <table style="border-collapse:collapse;min-width:60%;margin:6px 0"><thead><tr><th ${th}>Facility</th><th ${thc}>${esc(coName())}</th><th ${thc}>Client</th></tr></thead><tbody>
      ${MP_PROVIDE.map(([k, l]) => `<tr><td ${td}>${l}</td><td ${tc}>${pv[k] === 'us' ? tick : ''}</td><td ${tc}>${pv[k] === 'client' ? tick : ''}</td></tr>`).join('')}</tbody></table>
    ${d.payTerms && d.type === 'quotation' && st().invoiceTemplate !== 'grid' ? `<p style="margin:6px 0"><b>Payment terms:</b> ${esc(d.payTerms)}</p>` : ''}
    ${d.printNames && named.length ? `<h3 style="margin:12px 0 4px">Staff offered</h3><table style="border-collapse:collapse;width:100%"><thead><tr><th ${th}>#</th><th ${th}>Name</th><th ${th}>Profession</th><th ${th}>Nationality</th><th ${th}>Rate</th></tr></thead><tbody>
      ${named.map((s, i) => `<tr><td ${td}>${i + 1}</td><td ${td}>${esc(s.name)}</td><td ${td}>${esc(s.trade || '')}</td><td ${td}>${esc(s.nat || '')}</td><td ${td}>AED ${fmt(num(s.rate))} ${s.basis === 'month' ? 'per month' : 'per hour'}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
}
/** the company address for print headings: the lines typed in Settings stay as lines; the city is added only when the
    address does not already name it (any letter case); a first line that only repeats the company name is left out */
export function addrHtml(s) {
  let lines = String(s.address || '').split(/\r?\n/).map(x => x.trim().replace(/\s{2,}/g, ' ')).filter(Boolean);
  const k = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/llc$/, '');
  if (lines.length > 1 && k(lines[0]) === k(coName())) lines = lines.slice(1);
  const city = String(s.city || '').trim();
  if (city && !lines.join(' ').toLowerCase().includes(city.toLowerCase())) lines.push(city);
  return lines.map(esc).join('<br>');
}
export function voucherDoc(d) {
  if (d.type === 'quotation' && !d.proforma && isArms()) return armsQuoteDoc(d);   // ARMS GROUP: their own quote layout
  if ((d.type === 'sales' || d.type === 'quotation') && st().invoiceTemplate === 'grid') return gridInvoice(d);
  const s = st(), T = E.TYPES[d.type], vr = vatReg();
  const tb = s.invTheme === 'blue' && (d.type === 'sales' || d.type === 'quotation');   // plain corporate-blue invoice (companies that choose it in settings)
  const title = d.proforma ? 'PROFORMA INVOICE' : d.type === 'sales' ? (vr ? 'TAX INVOICE' : 'INVOICE') : d.type === 'quotation' ? 'QUOTATION' : d.type === 'delivery' ? 'DELIVERY ORDER' : `${T.label.toUpperCase()} VOUCHER`;
  const headBlock = `<div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1"><div class="cn">${esc(coName())}</div>
    <div>${addrHtml(s)}</div>
    <div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div>
    ${vr && s.trn ? `<div><b>TRN ${esc(s.trn)}</b></div>` : ''}</div></div>`;
  let body = '';
  if (d.type === 'delivery') {   // delivery order: what was delivered, no prices; the invoice follows from it
    const lines = (d.items || []).filter(l => clean(l.description) || num(l.qty));
    const inv = d.invoiceId && S.co.byId.get(d.invoiceId);
    body = `<div class="two"><div class="box"><b>Deliver to</b>${billToHtml(d)}${d.deliverTo ? `<div style="margin-top:4px"><b>Site:</b> ${esc(d.deliverTo)}</div>` : ''}</div>
      <div class="box"><b>Delivery order</b>No. ${esc(d.number)}<br>Date ${fdate(d.date)}${d.lpoNo ? `<br>LPO no. ${esc(d.lpoNo)}${d.lpoDate ? ' dated ' + fdate(d.lpoDate) : ''}` : ''}${d.vehicle ? `<br>Vehicle / driver ${esc(d.vehicle)}` : ''}${inv ? `<br>Invoice ${esc(inv.d.number || '')}` : ''}</div></div>
      ${d.description ? `<p>${esc(d.description)}</p>` : ''}
      <table><thead><tr><th>#</th><th>Description</th><th class="n">Qty</th><th>Unit</th>${doPrices ? '<th class="n">Rate</th><th class="n">Amount</th>' : ''}</tr></thead><tbody>
      ${lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}${l.details ? `<div style="white-space:pre-line;color:#444;font-size:11.5px;margin-top:2px">${esc(l.details)}</div>` : ''}</td><td class="n">${esc(l.qty)}</td><td>${esc(l.unit || '')}</td>${doPrices ? `<td class="n">${l.rate === '' || l.rate == null ? '' : fmt(num(l.rate))}</td><td class="n">${fmt(num(l.amount))}</td>` : ''}</tr>`).join('')}
      </tbody>${doPrices ? `<tfoot><tr><td colspan="5">Total${vr && num(d.vat) ? ' (before VAT)' : ''}</td><td class="n">${fmt(num(d.net) || lines.reduce((t, l) => t + num(l.amount), 0))}</td></tr>${vr && num(d.vat) ? `<tr><td colspan="5">VAT</td><td class="n">${fmt(num(d.vat))}</td></tr><tr><td colspan="5"><b>Total</b></td><td class="n"><b>${fmt(num(d.total))}</b></td></tr>` : ''}</tfoot>` : ''}</table>
      <p style="margin-top:14px">Received the above goods in good order and condition.</p>`;
  } else if (d.type === 'sales' || d.type === 'quotation' || d.type === 'purchase') {
    const lines = (d.items || []).length ? d.items : [{ description: d.description || d.account || 'As per bill', qty: '', unit: '', rate: '', amount: num(d.net) }];
    const pct = String(d.rate) === '5' ? 5 : 0, showVat = vr && d.type !== 'purchase' ? true : num(d.vat) > 0;
    const discTP = r2(lines.reduce((a, l) => a + num(l.disc), 0)), hasDiscP = discTP > 0.004 && d.type !== 'purchase';
    const fx = d.currency && d.currency !== 'AED' && num(d.fxRate) > 0 ? num(d.fxRate) : 0, cv = v => fx ? r2(v / fx) : v, cur = fx ? d.currency : 'AED';   // invoice in the customer's currency
    body = `<div class="two"><div class="box"><b>${d.type === 'purchase' ? 'Supplier' : 'Bill to'}</b>${billToHtml(d)}</div>
      <div class="box"><b>${d.proforma ? 'Proforma' : d.type === 'quotation' ? 'Quotation' : d.type === 'purchase' ? 'Bill' : 'Invoice'} details</b>No. ${esc(d.number)}<br>Date ${fdate(d.date)}${d.dueDate ? `<br>Due ${fdate(d.dueDate)}` : ''}${d.lpoNo ? `<br>LPO no. ${esc(d.lpoNo)}${d.lpoDate ? ' dated ' + fdate(d.lpoDate) : ''}` : ''}${d.quotationNo && d.type === 'sales' ? `<br>Quotation ${esc(d.quotationNo)}` : ''}${tb && clean(d.refNo) ? `<br>Ref no. ${esc(d.refNo)}` : ''}${fx ? `<br>Currency ${esc(cur)} (1 ${esc(cur)} = ${fx} AED)` : ''}${d.project ? `<br>Project: ${esc(d.project)}` : ''}${d.mode ? `<br>Payment: ${esc(d.mode)}` : d.type === 'sales' ? `<br>Payment: credit${termsLabel(partyOf(d.party)) ? ', ' + esc(termsLabel(partyOf(d.party))) : ''}` : ''}${d.costCentre ? `<br>Cost centre: ${esc(d.costCentre)}` : ''}</div></div>
      ${d.type === 'quotation' && d.description ? `<p><b>Subject:</b> ${esc(d.description)}</p>` : ''}
      <table><thead><tr><th>#</th><th>Description</th><th class="n">Qty</th><th>Unit</th><th class="n">Rate${fx ? ' (' + esc(cur) + ')' : ''}</th>${hasDiscP ? '<th class="n">Discount</th>' : ''}<th class="n">Amount${fx ? ' (' + esc(cur) + ')' : ''}</th>${showVat ? `<th class="n">VAT ${pct}%</th><th class="n">Total</th>` : ''}</tr></thead><tbody>
      ${lines.map((l, i) => { const v = cv(r2(num(l.amount) * pct / 100)); return `<tr><td>${i + 1}</td><td>${esc(l.description)}${l.details ? `<div style="white-space:pre-line;color:#444;font-size:11.5px;margin-top:2px">${esc(l.details)}</div>` : ''}${l.altQty ? `<br><span style="color:#666;font-size:11px">${esc(l.altQty)} ${esc(l.altUnit || '')}</span>` : ''}</td><td class="n">${l.qty === '' ? '' : esc(l.qty)}</td><td>${esc(l.unit || '')}</td><td class="n">${l.rate === '' || (l.amountText && !num(l.amount)) ? '' : (l.rateDp ? Number(fx && l.frate !== '' && l.frate != null ? num(l.frate) : cv(num(l.rate))).toFixed(l.rateDp) : fmt(fx && l.frate !== '' && l.frate != null ? num(l.frate) : cv(num(l.rate))))}</td>${hasDiscP ? `<td class="n">${num(l.disc) ? fmt(cv(num(l.disc))) + (num(l.discPct) ? `<br><span style="font-size:10px;color:#666">${esc(l.discPct)}%</span>` : '') : ''}</td>` : ''}<td class="n">${l.amountText && !num(l.amount) ? esc(l.amountText) : fmt(cv(num(l.amount)))}</td>${showVat ? `<td class="n">${fmt(v)}</td><td class="n">${fmt(r2(cv(num(l.amount)) + v))}</td>` : ''}</tr>`; }).join('')}
      </tbody></table>
      <div class="tot">${hasDiscP ? `<div><span>Gross amount</span><span>${fmt(cv(r2(num(d.net) + discTP)))}</span></div><div><span>Discount</span><span>−${fmt(cv(discTP))}</span></div>` : ''}<div><span>${showVat ? 'Total excluding VAT' : 'Subtotal'}</span><span>${fmt(cv(num(d.net)))}</span></div>${showVat ? `<div><span>VAT ${pct}%</span><span>${fmt(cv(num(d.vat)))}</span></div>` : ''}<div class="g"><span>Total ${esc(cur)}</span><span>${fmt(cv(num(d.total)))}</span></div>${tb && d.type === 'sales' ? (() => { const o = E.outstanding(ctx()).find(r => r.type === 'sales' && r.number === d.number && r.party === clean(d.party)); const due = o ? o.due_amt : num(d.total); return `<div class="due"><span>Amount due ${esc(cur)}</span><span>${fmt(cv(due))}</span></div>`; })() : ''}${fx ? `<div style="margin-top:6px;font-size:12px"><span>AED equivalent at ${fx}</span><span></span></div><div style="font-size:12px"><span>Excluding VAT</span><span>AED ${fmt(num(d.net))}</span></div>${showVat ? `<div style="font-size:12px"><span>VAT ${pct}%</span><span>AED ${fmt(num(d.vat))}</span></div>` : ''}<div style="font-size:12px"><b>Total</b><b>AED ${fmt(num(d.total))}</b></div>` : ''}</div>
      <div class="words">${fx ? esc(String(E.amountInWords(cv(num(d.total)))).replace(/UAE Dirhams?/i, curName(cur)).replace(/\bfils\b/i, 'cents')) : esc(E.amountInWords(num(d.total)))}</div>
      ${tb && d.type === 'sales' ? `<div class="duedate"><b>Due date:</b> ${d.dueDate ? fdate(d.dueDate) : 'On receipt'}</div>` : ''}
      ${d.description && d.type !== 'quotation' && (d.items || []).length ? `<p>${esc(d.description)}</p>` : ''}
      ${d.type === 'quotation' && Array.isArray(d.plans) && d.plans.length && d.plansMode !== 'hide' ? `<h3>Plans and prices (AED per company)</h3><table><thead><tr><th>Plan</th><th>What it includes</th>${d.plansMode !== 'monthly' ? '<th class="n">Paid annually</th>' : ''}${d.plansMode !== 'annual' ? '<th class="n">Paid monthly</th>' : ''}</tr></thead><tbody>
        ${d.plans.map(p => `<tr><td><b>${esc(p.name)}</b></td><td style="font-size:11.5px">${esc(p.includes || '')}</td>${d.plansMode !== 'monthly' ? `<td class="n">${esc(p.annual || '')}</td>` : ''}${d.plansMode !== 'annual' ? `<td class="n">${esc(p.monthly || '')}</td>` : ''}</tr>`).join('')}</tbody></table>` : ''}
      ${d.type === 'quotation' && d.kind === 'manpower' ? mpQuoteExtra(d) : ''}
      ${d.type === 'quotation' ? `${d.terms ? `<h3>Terms</h3><p style="white-space:pre-line">${esc(d.terms)}</p>` : ''}${s.quoteClosing ? `<p>${esc(s.quoteClosing)}</p>` : ''}` : ''}
      ${d.type === 'sales' && clean(d.payTerms) ? `<div class="box" style="margin-top:12px"><b>Payment terms</b>${esc(d.payTerms)}</div>` : ''}
      ${d.type === 'sales' && invoiceBanks(s).length ? `<div class="box" style="margin-top:12px"><b>Bank details</b>${invoiceBanks(s).map(lines => lines.map(esc).join('<br>')).join('<hr style="border:0;border-top:1px dashed #ccc;margin:6px 0">')}</div>` : ''}
      ${d.type === 'sales' && s.invoiceClosing ? `<p>${esc(s.invoiceClosing)}</p>` : ''}`;
  } else if (d.type === 'receipt' || d.type === 'payment') {
    body = `<div class="two"><div class="box"><b>${d.type === 'receipt' ? 'Received from' : 'Paid to'}</b>${voucherPartyHtml(d)}</div><div class="box"><b>Voucher</b>No. ${esc(d.number)}<br>Date ${fdate(d.date)}<br>Mode: ${esc(d.mode || '')}${d.cashAccount ? ' (' + esc(d.cashAccount) + ')' : ''}${d.refNo ? '<br>' + (d.mode === 'Cheque' ? 'Cheque no. ' : 'Ref ') + esc(d.refNo) : ''}${d.collectedBy ? `<br>${d.type === 'receipt' ? 'Collected by' : 'Paid by'}: <b>${esc(d.collectedBy)}</b>` : ''}</div></div>
      <p>The sum of <b>AED ${fmt(num(d.total))}</b> (${esc(E.amountInWords(num(d.total)))})${d.description ? ' being ' + esc(d.description) : ''}.</p>
      ${(d.allocations || []).length ? `<p>Against: ${esc(d.against || d.allocations.map(a => a.number).join(', '))}</p>` : ''}`;
  } else {
    body = `<div class="box" style="margin-bottom:10px">No. ${esc(d.number)} | Date ${fdate(d.date)}</div>
      <table><thead><tr><th>Ledger</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${(d.lines || []).map(l => `<tr><td>${esc(l.account)}</td><td class="n">${fmtz(num(l.debit))}</td><td class="n">${fmtz(num(l.credit))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="n">${fmt(num(d.total))}</td><td class="n">${fmt(num(d.total))}</td></tr></tfoot></table>${d.description ? `<p>${esc(d.description)}</p>` : ''}`;
  }
  const sign = d.type === 'quotation' && s.quoteSignName ? `<div><b>${esc(s.quoteSignName)}</b><br>${esc(s.quoteSignTitle || '')}<br>${esc(s.quoteSignPhone || '')}</div>` : `<div>Received by</div>`;
  const lh = letterheadFor(d);
  const coBlock = `<div class="dhead" style="justify-content:flex-start;text-align:left"><div><div class="cn">${esc(coName())}</div><div>${addrHtml(s)}</div><div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div>${vr && s.trn ? `<div><b>TRN ${esc(s.trn)}</b></div>` : ''}</div></div>`;
  const inner = `${lh ? (lh.showCo ? coBlock : vr && s.trn ? `<div style="text-align:right;font-weight:bold">TRN ${esc(s.trn)}</div>` : '') : headBlock}<div class="dtitle">${title}</div>${body}
    <div class="sign">${sign}<div style="text-align:right">${stampOn(s) ? `<img src="${esc(s.stamp)}" alt=""${num(s.stampSize) ? ` style="max-height:${num(s.stampSize)}px"` : ''}><br>` : ''}For ${esc(coName())}${tb ? '<div class="sigl">Signature: ______________________</div><div class="sigl">Name: ______________________</div>' : ''}</div></div>
    ${lh ? '' : `<div class="dfoot"><span>${esc(coName())}${vr && s.trn ? ' | TRN ' + esc(s.trn) : ''}</span><span>Made with Basix</span></div>`}`;
  const out = lh ? letterheadDoc(inner, lh) : `<div class="doc">${inner}</div>`;
  return tb ? out.replace('<div class="doc', '<div class="doc tb') : out;
}
/* Company letterhead (Settings → Letterhead, only companies that switch it on): the letterhead's header and footer are printed on
   every page of sales invoices, credit notes, quotations and receipts, in place of the Basix company heading. */
const LH_TYPES = ['sales', 'quotation', 'delivery', 'receipt', 'lpo'];
export function letterheadFor(d) {
  const L = st().letterhead; if (!L || !L.on || !L.head || !LH_TYPES.includes(d.type)) return null;
  // ARMS GROUP letterhead: on LPOs the arms logo sits in the middle (user, 10 Dec 2026); other ARMS documents keep the left logo
  const head = d.type === 'lpo' && L.head === '/assets/lh/arms-head.jpg' ? '/assets/lh/arms-head-lpo.jpg' : L.head;
  return { showCo: !!L.showCo, head, foot: L.foot || '', h: Math.max(10, num(L.headMm) || 45), f: L.foot ? Math.max(8, num(L.footMm) || 30) : 6 };
}
export function letterheadDoc(inner, lh) {
  return `<div class="doc lhdoc" data-lh-h="${lh.h}" data-lh-f="${lh.f}"><img class="lh-h" src="${esc(lh.head)}" alt="" style="height:${lh.h}mm">
    <table class="lh-t"><thead><tr><td><div class="lh-sp" style="height:${lh.h + 3}mm"></div></td></tr></thead><tfoot><tr><td><div class="lh-sp" style="height:${lh.f + 3}mm"></div></td></tr></tfoot>
    <tbody><tr><td class="lh-c">${inner}</td></tr></tbody></table>${lh.foot ? `<img class="lh-f" src="${esc(lh.foot)}" alt="" style="height:${lh.f}mm">` : ''}</div>`;
}
const slugFile = s => String(s || 'invoice').replace(/[^a-z0-9-]+/gi, '_');
