// Sales → Engagement letters. One letter per client engagement: the services, the fee, and the terms that make clear the
// work (VAT returns and so on) is prepared only from the data the client gives, and the client is fully responsible for
// that data. Letters are docs rows { type: 'engagement' } (numbered EL-0001…), made from a customer, a customer ledger or
// this page; each can be printed or saved as PDF, marked sent and signed, and the signed copy attached.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, st, vatReg, coName, saveDoc, saveSettings, uploadAttachment, openAttachment } from './core.js';
import { base, go } from './ui.js';
import { makePdf, pdfName } from './voucherpdf.js';
import { partyFill } from './parties.js';

const { clean, keyOf, num } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
export const SERVICES = [
  ['vatret', 'VAT returns', 'Preparation and filing of VAT returns on EmaraTax, with the VAT working for each period'],
  ['vatreg', 'VAT registration', 'VAT registration, amendment or deregistration with the FTA'],
  ['books', 'Bookkeeping', 'Recording your transactions in our accounting system (Basix), with bank and cash reconciliations'],
  ['mgmt', 'Management reports', 'Profit and Loss and Balance Sheet for your own use'],
  ['fs', 'Financial statements', 'Annual financial statements (unaudited) prepared from your books of account'],
  ['ctreg', 'Corporate Tax registration', 'Corporate Tax registration with the FTA'],
  ['ctret', 'Corporate Tax return', 'Preparation and filing of the annual Corporate Tax return'],
  ['einv', 'E-invoicing', 'E-invoicing onboarding and support for the UAE e-invoicing system'],
  ['audit', 'Statutory audit coordination', 'Coordination with a licensed audit firm for a statutory audit, if required (the audit itself is under that firm’s own engagement)'],
  ['fta', 'FTA correspondence', 'Replies to FTA queries and clarifications on the matters above'],
];
export const PACKAGES = [
  ['vat', 'VAT returns only', ['vatret', 'fta']],
  ['books', 'Bookkeeping and VAT', ['books', 'vatret', 'mgmt', 'fta']],
  ['full', 'Full accounts, financial reports, VAT and Corporate Tax', ['books', 'mgmt', 'fs', 'vatret', 'ctret', 'fta']],
  ['custom', 'Custom', []],
];
const pkgOf = k => PACKAGES.find(p => p[0] === k) || PACKAGES[3];
const FREQ = [['monthly', 'per month'], ['quarterly', 'per quarter'], ['return', 'per return'], ['annual', 'per year'], ['once', 'one-time'], ['asreq', 'as required']];
// fee lines of a letter (older letters had one fee and frequency)
const feesOf = d => Array.isArray(d.fees) && d.fees.length ? d.fees : (num(d.fee) > 0 ? [{ desc: 'Professional fee', amount: num(d.fee), basis: d.freq || 'monthly' }] : []);
const basisT = b => (FREQ.find(f => f[0] === b) || FREQ[0])[1];
const STATUS = ['Draft', 'Sent', 'Signed', 'Ended'];
const letters = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'engagement');
const custs = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'party' && x.d.side === 'customer').sort((a, b) => String(a.d.name).localeCompare(String(b.d.name)));
const nextNo = () => { let n = 0; for (const x of letters()) { const m = /^EL-(\d+)$/.exec(x.d.number || ''); if (m) n = Math.max(n, +m[1]); } return `EL-${String(n + 1).padStart(4, '0')}`; };
const latestFor = name => letters().filter(x => keyOf(x.d.party) === keyOf(name)).sort((a, b) => String(b.d.date).localeCompare(String(a.d.date)))[0] || null;

/* ------------------------------ the letter ------------------------------ */
export function letterHtml(d) {
  const s = st(), firm = coName(), pf = partyFill(d.party) || {}, pk = pkgOf(d.package);
  const svc = [...SERVICES.filter(([k]) => (d.services || []).includes(k)), ...(d.otherService ? [['other', d.otherService, d.otherService]] : [])];
  const has = k => (d.services || []).includes(k);
  const fees = feesOf(d), days = d.dataDays || 10, firmTrn = vatReg() && s.trn ? ` (TRN ${esc(s.trn)})` : '';
  const vatNote = vatReg() ? 'Fees are exclusive of VAT, which is added at the applicable rate.' : `${esc(firm)} is not registered for VAT, so no VAT is added to our fees.`;
  const subj = pk[0] !== 'custom' ? pk[1] : svc.map(x => x[1]).join(', ') || 'Professional services';
  const H = (n, t) => `<h3 style="margin:14px 0 4px;font-size:14px;color:#65081F">${n}. ${t}</h3>`;
  const UL = items => `<ul style="margin:2px 0 6px 18px;padding:0">${items.filter(Boolean).map(x => `<li style="margin:2px 0">${x}</li>`).join('')}</ul>`;
  const J = t => `<p style="margin:0 0 6px;text-align:justify">${t}</p>`;
  const custom = String(d.extraTerms || '').trim();
  let n = 0; const N = () => ++n;
  return `<div class="doc el">
    <div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1;text-align:right"><div class="cn">${esc(firm)}</div><div>${esc(s.address || '')}</div><div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div></div></div>
    <div style="display:flex;justify-content:space-between;gap:16px;margin:4px 0 10px"><div><b>${esc(d.party)}</b>${pf.buyerAddress ? `<br>${esc(pf.buyerAddress)}` : ''}${pf.partyTrn ? `<br>TRN ${esc(pf.partyTrn)}` : ''}${d.contactName ? `<br>Attention: ${esc(d.contactName)}` : ''}</div>
      <div style="text-align:right">Date: <b>${dmy(d.date)}</b><br>Ref: ${esc(d.number)}</div></div>
    <div class="dtitle">ENGAGEMENT LETTER</div>
    <p style="margin:0 0 8px"><b>Subject: Engagement for ${esc(subj)}</b></p>
    <p>Dear ${esc(d.contactName || 'Sir / Madam')},</p>
    ${J(`Thank you for choosing <b>${esc(firm)}</b>${firmTrn}. This letter confirms the services we will provide to <b>${esc(d.party)}</b>, the basis on which we will provide them, and the responsibilities of each party. Please read it carefully and, if you agree, sign and return a copy to us.`)}

    ${H(N(), 'Scope of services')}${J(`From <b>${dmy(d.startDate || d.date)}</b>${d.endDate ? ` to <b>${dmy(d.endDate)}</b>` : ''} we will provide the following services:`)}
    ${UL(svc.map(x => `<b>${esc(x[1])}</b>${x[2] && x[2] !== x[1] ? `: ${esc(x[2])}` : ''}${x[0] === 'vatret' && d.vatPeriod ? ` (${esc(d.vatPeriod)} tax periods)` : ''}${x[0] === 'mgmt' && d.mgmtPeriod ? ` (${esc(d.mgmtPeriod)})` : ''}`))}
    ${J('Any work not listed above is outside this engagement and will be agreed separately in writing.')}

    ${H(N(), 'Nature of our work')}
    ${J('We prepare returns, accounts and reports <b>solely on the basis of the information, records and explanations you provide</b>. We do not audit, verify or independently check that information, and this engagement is <b>not an audit, review or assurance engagement</b>. It cannot be relied upon to detect errors, omissions, fraud or irregularities, although we will tell you about any significant discrepancy that comes to our attention.' + (has('fs') ? ' The financial statements we prepare are <b>unaudited</b>.' : '') + (has('audit') ? ' Where a statutory audit is required, it will be carried out by a licensed audit firm under its own engagement letter; we will coordinate with that firm and provide the records it needs.' : ''))}

    ${H(N(), 'Your responsibilities')}
    ${UL([`Maintaining complete and accurate accounting records, tax invoices and supporting documents, and an adequate system of internal control.`,
      `Providing all sales, purchases, imports, exports, expenses, bank statements and other information for each period <b>within ${days} days after the period ends</b>${has('vatret') ? ', so that VAT returns can be filed by the FTA due date' : ''}.`,
      has('vatret') || has('ctret') ? 'Reviewing and approving each return before we file it, within two working days of receiving it from us.' : '',
      has('vatret') || has('ctret') ? 'Paying any tax due to the FTA by the due date.' : '',
      'Telling us promptly about any change in your trade licence, TRN, ownership, address, bank account or business activities.',
      'Preventing and detecting fraud, and complying with the laws and regulations that apply to your business.'])}

    ${H(N(), 'Responsibility for the data')}
    <p style="margin:0 0 6px;text-align:justify;border-left:4px solid #65081F;background:#F7F1F3;padding:6px 10px"><b>The client has full responsibility for the accuracy, completeness and timeliness of all information and documents given to us.</b> Any penalties, fines, interest, assessments or other consequences imposed by the FTA or any other authority that arise from incomplete, incorrect or late information, from late approval, or from late or non-payment of tax, are the responsibility of the client, and we accept no liability for them.</p>

    ${H(N(), 'Our responsibilities')}
    ${J('We will perform the services with reasonable professional care and skill, meet the filing deadlines when complete information and your approval reach us in time, remind you of upcoming deadlines, and keep your information confidential.')}

    ${H(N(), 'Fees and payment')}
    <table style="width:100%;margin:4px 0 6px"><thead><tr><th>Service</th><th class="n">Fee (AED)</th><th>Basis</th></tr></thead><tbody>
      ${fees.map(f => `<tr><td>${esc(f.desc)}</td><td class="n">${f.basis === 'asreq' && !(num(f.amount) > 0) ? '—' : fmt(num(f.amount))}</td><td>${f.basis === 'asreq' && !(num(f.amount) > 0) ? 'Quoted when required' : esc(basisT(f.basis))}</td></tr>`).join('') || '<tr><td colspan="3">As agreed in writing</td></tr>'}</tbody></table>
    ${J(`${vatNote} ${fees.some(f => f.basis === 'monthly') ? (d.billDay === 'last' ? 'Monthly fees are invoiced on the last day of each month. ' : d.billDay === '15' ? 'Monthly fees are invoiced on the 15th of each month. ' : 'Monthly fees are invoiced at the start of each month. ') : ''}Invoices are payable <b>within ${d.payDays || 15} days</b> of the invoice date. If any amount remains unpaid for more than 30 days, we may suspend the services after notifying you in writing, and we are not responsible for any consequence of that suspension. FTA fees, penalties, tax payments, audit fees and other government charges are not included in our fees and are payable by you. Fees may be reviewed once a year, with one month's written notice.`)}

    ${H(N(), 'Confidentiality and data protection')}
    ${J('Both parties will keep confidential information secure and will not disclose it to any third party without prior consent, except where required by law or by a competent authority. Your data is held in our secure accounting system (Basix), which is hosted by our cloud service provider on encrypted servers that may be located outside the UAE, with access limited to authorised staff. It is handled in accordance with the UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021). By signing this letter you give your explicit consent to this storage and processing outside the UAE, and you confirm that you have the consent of your own staff and customers whose personal data you give us. You agree that we may communicate with you by email and WhatsApp.')}

    ${H(N(), 'Retention of records')}
    ${J('You must keep your original records and tax invoices for the period required by UAE tax law. We recommend keeping all accounting records for at least <b>seven (7) years</b> (currently at least five years for VAT and seven years for Corporate Tax).')}

    ${H(N(), 'Limitation of liability')}
    ${J('Except in the case of our gross negligence or wilful misconduct, our total liability arising from this engagement is limited to the fees you paid us for the services in the period concerned.')}

    ${H(N(), 'Term and termination')}
    ${J(`This engagement starts on ${dmy(d.startDate || d.date)} and ${d.endDate ? `ends on ${dmy(d.endDate)}` : 'continues until it is ended'}. Either party may end it by giving <b>${d.noticeDays || 30} days' written notice</b>. Fees for work performed up to the end date remain payable.`)}

    ${H(N(), 'Governing law')}
    ${J('This letter is governed by the laws of the United Arab Emirates, and the courts of Ajman have jurisdiction over any dispute.')}
    ${custom ? H(N(), 'Other terms') + J(esc(custom).replace(/\n/g, '<br>')) : ''}

    <p style="margin-top:12px">We look forward to working with you. If the terms above are acceptable, please sign below and return a copy to us.</p>
    <p>Yours sincerely,</p>
    <div class="elsign" style="display:grid;grid-template-columns:1fr 1fr;gap:34px;margin-top:10px">
      <div><b>For ${esc(firm)}</b><div style="height:54px;border-bottom:1px solid #999;position:relative">${s.stamp ? `<img src="${esc(s.stamp)}" alt="" style="max-height:60px;position:absolute;right:0;bottom:2px">` : ''}</div><div class="small">${esc(d.firmSigner || 'Authorised signatory')} · Date</div></div>
      <div><b>Accepted and agreed: ${esc(d.party)}</b><div style="height:54px;border-bottom:1px solid #999"></div><div class="small">Name, signature and company stamp · Date</div>${d.status === 'Signed' && d.signedBy ? `<div class="small"><b>Signed by ${esc(d.signedBy)} on ${dmy(d.signedDate)}</b></div>` : ''}</div></div>
    <div class="dfoot"><span>${esc(firm)} · Engagement letter ${esc(d.number)}</span><span>Made with Basix</span></div></div>`;
}

async function pdfOf(d, open) {
  const blob = await makePdf(letterHtml(d));
  const name = pdfName(`Engagement letter ${d.party}`, d.number);
  const url = URL.createObjectURL(blob);
  if (open) { window.open(url, '_blank'); return; }
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ------------------------------ page ------------------------------ */
export function renderEngagements(main, query) {
  const id = query.get('id');
  if (id === 'new') return form(main, null, clean(query.get('party') || ''), query.get('ret') || '');
  if (id) { const x = S.co.byId.get(id); if (x && x.d.type === 'engagement') return view(main, x); }
  const fs = query.get('status') || '', L = letters().filter(x => !fs || x.d.status === fs).sort((a, b) => String(b.d.date).localeCompare(String(a.d.date)));
  const withL = new Set(letters().filter(x => x.d.status !== 'Ended').map(x => keyOf(x.d.party)));
  const without = custs().filter(p => !withL.has(keyOf(p.d.name)));
  const soon = (() => { const t = new Date(); t.setDate(t.getDate() + 30); return t.toISOString().slice(0, 10); })();
  const ending = letters().filter(x => x.d.endDate && x.d.endDate <= soon && x.d.status !== 'Ended').length;
  const cnt = s => letters().filter(x => x.d.status === s).length, ask = !!((st().engage || {}).ask);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Engagement letters</h1><p>${esc(coName())} · terms of work with each client</p></div>
    <div class="row"><a class="btn primary" data-link href="${base()}/engagements?id=new">+ New engagement letter</a></div></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px"><a class="btn sm ${fs ? '' : 'primary'}" data-link href="${base()}/engagements">All (${letters().length})</a>
      ${STATUS.map(s => `<a class="btn sm ${fs === s ? 'primary' : ''}" data-link href="${base()}/engagements?status=${s}">${s} (${cnt(s)})</a>`).join('')}</div>
    ${ending ? `<div class="note warn">${ending} letter${ending === 1 ? '' : 's'} end within 30 days. Renew them from the letter.</div>` : ''}
    ${cnt('Sent') ? `<div class="note">${cnt('Sent')} letter${cnt('Sent') === 1 ? ' is' : 's are'} sent but not signed yet.</div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>No.</th><th>Date</th><th>Client</th><th>Services</th><th class="n">Fee</th><th>Status</th><th>Signed</th><th>Ends</th><th></th></tr></thead><tbody>
    ${L.map(x => { const d = x.d; return `<tr class="click" data-go="${base()}/engagements?id=${x.id}"><td>${esc(d.number)}</td><td class="nowrap">${dmy(d.date)}</td><td>${esc(d.party)}</td>
      <td class="small">${esc(d.package && d.package !== 'custom' ? pkgOf(d.package)[1] : [...(d.services || []).map(k => (SERVICES.find(s => s[0] === k) || [k, k])[1]), ...(d.otherService ? [d.otherService] : [])].join(', '))}</td>
      <td class="n nowrap small">${feesOf(d).filter(f => num(f.amount) > 0).map(f => `${fmt(num(f.amount))} <span class="muted">${esc(basisT(f.basis))}</span>`).join('<br>') || '—'}</td>
      <td><span class="badge ${d.status === 'Signed' ? 'green' : d.status === 'Sent' ? 'amber' : d.status === 'Ended' ? 'red' : ''}">${esc(d.status || 'Draft')}</span>${(d.attachments || []).length ? ' 📎' : ''}</td>
      <td class="nowrap small">${dmy(d.signedDate)}</td><td class="nowrap small">${dmy(d.endDate)}</td><td><button class="btn sm" data-pdf="${x.id}">PDF</button></td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">No engagement letters yet.</td></tr>'}
    </tbody></table></div>
    <h2>Clients without an engagement letter <span class="small muted">(${without.length})</span></h2>
    <div class="tablewrap"><table><thead><tr><th>Client</th><th></th></tr></thead><tbody>
    ${without.map(p => `<tr><td>${esc(p.d.name)}</td><td><a class="btn sm" data-link href="${base()}/engagements?id=new&party=${encodeURIComponent(p.d.name)}">+ Engagement letter</a></td></tr>`).join('') || '<tr><td colspan="2" class="muted">Every client has a letter.</td></tr>'}
    </tbody></table></div>
    <label class="f" style="flex-direction:row;align-items:center;gap:8px;margin-top:14px"><input type="checkbox" id="eask" ${ask ? 'checked' : ''}> Offer an engagement letter whenever a new customer is created</label>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('button,a')) return; go(tr.dataset.go); });
  $$('[data-pdf]', main).forEach(b => b.onclick = async e => { e.stopPropagation(); const x = S.co.byId.get(b.dataset.pdf); b.disabled = true; try { await pdfOf(x.d); } catch (er) { toast(errMsg(er), true); } b.disabled = false; });
  $('#eask', main).onchange = async e => { try { await saveSettings({ ...st(), engage: { ...(st().engage || {}), ask: e.target.checked } }); toast(e.target.checked ? 'New customers will be offered an engagement letter' : 'Turned off'); } catch (er) { toast(errMsg(er), true); } };
}

function form(main, x, party, ret) {
  const prev = !x && party ? latestFor(party) : null;   // a renewal starts from the last letter
  const mb = (() => { const p = custs().find(c => keyOf(c.d.name) === keyOf(party)); return p && p.d.monthly && p.d.monthly.on ? p.d.monthly : null; })();
  const d = x ? { ...x.d, fees: feesOf(x.d) } : prev ? { ...prev.d, fees: feesOf(prev.d), number: nextNo(), date: today(), startDate: today(), endDate: '', status: 'Draft', signedDate: '', signedBy: '', attachments: [] }
    : { type: 'engagement', number: nextNo(), date: today(), startDate: today(), party, package: 'vat', services: pkgOf('vat')[2].slice(), vatPeriod: 'quarterly', mgmtPeriod: 'monthly',
        fees: [{ desc: mb ? (clean(mb.desc) || 'Monthly fee') : 'VAT return preparation and filing', amount: mb ? mb.amount : '', basis: mb ? 'monthly' : 'quarterly' }],
        billDay: mb ? mb.day : '', dataDays: 10, payDays: 15, noticeDays: 30, status: 'Draft' };
  const feeRow = (f, i) => `<tr data-fi="${i}"><td><input data-fd value="${esc(f.desc || '')}" maxlength="150" placeholder="e.g. Monthly accounts and VAT service"></td>
    <td><input data-fa type="number" min="0" step="0.01" value="${esc(f.amount ?? '')}" style="width:120px" placeholder="0.00"></td>
    <td><select data-fb>${FREQ.map(([v, l]) => `<option value="${v}" ${f.basis === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><button type="button" class="btn sm" data-frm aria-label="Remove fee line">✕</button></td></tr>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? 'Edit' : prev ? 'Renew' : 'New'} engagement letter</h1><p>${esc(d.number)}${prev ? ` · copied from ${esc(prev.d.number)}` : ''}</p></div>
    <div class="row"><a class="btn ghost" data-link href="${ret ? base() + ret : base() + '/engagements' + (x ? '?id=' + x.id : '')}">Cancel</a></div></div>
    <form id="ef" novalidate class="panel" style="padding:14px">
    <h3 style="margin-top:0">Client</h3><div class="grid">
      <label class="f wide">Client <span class="req" style="color:var(--red,#b42318)">*</span><input id="e_party" list="e_custs" value="${esc(d.party || '')}" autocomplete="off"></label>
      <label class="f">Addressed to (contact person)<input id="e_contact" value="${esc(d.contactName || '')}" maxlength="120" placeholder="Sir / Madam"></label>
      <label class="f">Letter date<input id="e_date" type="date" value="${esc(d.date)}"></label>
      <label class="f">Services start<input id="e_start" type="date" value="${esc(d.startDate || d.date)}"></label>
      <label class="f">End date <span class="hint">empty = until ended</span><input id="e_end" type="date" value="${esc(d.endDate || '')}"></label></div>
    <h3>Package</h3><div class="row" style="gap:8px;flex-wrap:wrap">${PACKAGES.map(([k, l]) => `<label class="btn ${d.package === k ? 'primary' : ''}" style="cursor:pointer"><input type="radio" name="e_pkg" value="${k}" ${d.package === k ? 'checked' : ''} hidden> ${esc(l)}</label>`).join('')}</div>
    <p class="small muted">A package ticks its services below; you can still add or remove any service.</p>
    <div class="grid" style="grid-template-columns:1fr">${SERVICES.map(([k, l, t]) => `<label class="f" style="flex-direction:row;align-items:flex-start;gap:8px"><input type="checkbox" data-svc="${k}" ${(d.services || []).includes(k) ? 'checked' : ''} style="margin-top:4px"> <span><b>${esc(l)}</b> <span class="small muted">${esc(t)}</span></span></label>`).join('')}
      <label class="f">Other service <span class="hint">optional</span><input id="e_other" value="${esc(d.otherService || '')}" maxlength="200"></label></div>
    <div class="grid">
      <label class="f">VAT return periods<select id="e_vp"><option value="quarterly" ${d.vatPeriod === 'quarterly' ? 'selected' : ''}>Quarterly</option><option value="monthly" ${d.vatPeriod === 'monthly' ? 'selected' : ''}>Monthly</option></select></label>
      <label class="f">Management reports<select id="e_mp"><option value="monthly" ${d.mgmtPeriod !== 'quarterly' ? 'selected' : ''}>Monthly</option><option value="quarterly" ${d.mgmtPeriod === 'quarterly' ? 'selected' : ''}>Quarterly</option></select></label></div>
    <h3>Fees</h3>
    <div class="tablewrap"><table><thead><tr><th>Service</th><th>Fee (AED)</th><th>Basis</th><th></th></tr></thead><tbody id="e_fees">${d.fees.map(feeRow).join('')}</tbody></table></div>
    <div class="row" style="gap:8px;margin:6px 0"><button type="button" class="btn sm" id="e_addfee">+ Add fee line</button>${mb ? `<span class="small muted">Monthly bill for this client: AED ${fmt(mb.amount)} (${esc(mb.day === 'last' ? 'last day' : mb.day === '15' ? '15th' : '1st')} of the month)</span>` : ''}</div>
    <p class="small muted">For example: “Monthly accounts, VAT and Corporate Tax service” 1,000 per month; “E-invoicing onboarding” 1,000 one-time; “Statutory audit (if required)” as required.</p>
    <div class="grid">
      <label class="f">Monthly invoices dated<select id="e_bd"><option value="">Start of the month</option><option value="15" ${d.billDay === '15' ? 'selected' : ''}>15th of the month</option><option value="last" ${d.billDay === 'last' ? 'selected' : ''}>Last day of the month</option></select></label>
      <label class="f">Payment due (days after invoice)<input id="e_pd" type="number" min="0" max="120" value="${esc(d.payDays || 15)}"></label>
      <label class="f">Data due (days after period end)<input id="e_dd" type="number" min="1" max="27" value="${esc(d.dataDays || 10)}"></label>
      <label class="f">Notice to end (days)<input id="e_nd" type="number" min="7" max="180" value="${esc(d.noticeDays || 30)}"></label>
      <label class="f">Signed for us by<input id="e_fs" value="${esc(d.firmSigner || '')}" maxlength="120" placeholder="Name, designation"></label>
      <label class="f full">Other terms <span class="hint">optional, added as the last clause</span><textarea id="e_extra" rows="3" maxlength="2000">${esc(d.extraTerms || '')}</textarea></label></div>
    <datalist id="e_custs">${custs().map(p => `<option value="${esc(p.d.name)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px"><button class="btn" type="button" id="e_prev">👁 Preview</button><button class="btn primary" type="submit">Save letter</button></div></form>
    <div id="e_pv" style="margin-top:14px"></div>`;
  const tb = $('#e_fees', main);
  const bindFees = () => $$('[data-frm]', tb).forEach(b => b.onclick = () => { b.closest('tr').remove(); S.dirty = true; });
  bindFees();
  $('#e_addfee', main).onclick = () => { tb.insertAdjacentHTML('beforeend', feeRow({ desc: '', amount: '', basis: 'once' }, tb.children.length)); bindFees(); };
  $$('input[name="e_pkg"]', main).forEach(r => r.onchange = () => {
    $$('input[name="e_pkg"]', main).forEach(o => o.closest('label').classList.toggle('primary', o.checked));
    const p = pkgOf(r.value); if (p[0] !== 'custom') $$('[data-svc]', main).forEach(c => { c.checked = p[2].includes(c.dataset.svc); });
    S.dirty = true;
  });
  const read = () => {
    const g = id => $('#' + id, main), n = (id, def) => { const v = parseInt(g(id).value, 10); return v > 0 ? v : def; };
    const fees = $$('tr[data-fi]', tb).map(tr => ({ desc: clean($('[data-fd]', tr).value), amount: $('[data-fa]', tr).value === '' ? '' : Math.round(num($('[data-fa]', tr).value) * 100) / 100, basis: $('[data-fb]', tr).value })).filter(f => f.desc);
    const pk = ($$('input[name="e_pkg"]', main).find(r => r.checked) || {}).value || 'custom';
    const out = { ...d, type: 'engagement', party: clean(g('e_party').value), contactName: clean(g('e_contact').value), date: g('e_date').value || today(), startDate: g('e_start').value || g('e_date').value || today(), endDate: g('e_end').value || '',
      package: pk, services: $$('[data-svc]', main).filter(c => c.checked).map(c => c.dataset.svc), otherService: clean(g('e_other').value), vatPeriod: g('e_vp').value, mgmtPeriod: g('e_mp').value,
      fees, billDay: g('e_bd').value, payDays: n('e_pd', 15), dataDays: n('e_dd', 10), noticeDays: n('e_nd', 30), firmSigner: clean(g('e_fs').value), extraTerms: String(g('e_extra').value || '').trim() };
    delete out.fee; delete out.freq;
    return out;
  };
  $('#ef', main).addEventListener('input', () => { S.dirty = true; });
  $('#e_prev', main).onclick = () => { $('#e_pv', main).innerHTML = letterHtml(read()); $('#e_pv', main).scrollIntoView({ behavior: 'smooth' }); };
  $('#ef', main).onsubmit = async e => {
    e.preventDefault();
    const nd = read();
    if (!nd.party) return toast('Choose the client.', true);
    if (!custs().some(p => keyOf(p.d.name) === keyOf(nd.party)) && !(await confirmBox(`${esc(nd.party)} is not in the customer list. Save the letter anyway?`, 'Save'))) return;
    if (!nd.services.length && !nd.otherService) return toast('Tick at least one service.', true);
    if (!nd.fees.length && !(await confirmBox('No fee lines entered. Save without fees?', 'Save'))) return;
    if (nd.fees.some(f => f.basis !== 'asreq' && !(num(f.amount) > 0))) return toast('Enter the amount for each fee line, or choose "as required".', true);
    if (nd.endDate && nd.endDate < nd.startDate) return toast('The end date is before the start date.', true);
    try { const id = x ? x.id : 'el_' + newId(); await saveDoc(id, nd, x ? x.version : null); S.dirty = false; toast('Engagement letter saved'); go(`${base()}/engagements?id=${id}`); }
    catch (er) { toast(errMsg(er), true); }
  };
}

function view(main, x) {
  const d = x.d;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Engagement letter ${esc(d.number)}</h1><p>${esc(d.party)} · <span class="badge ${d.status === 'Signed' ? 'green' : d.status === 'Sent' ? 'amber' : d.status === 'Ended' ? 'red' : ''}">${esc(d.status || 'Draft')}</span></p></div>
    <div class="row" style="flex-wrap:wrap;gap:6px"><a class="btn" data-link href="${base()}/engagements">Back to list</a><button class="btn" id="eprint">🖨 Print</button><button class="btn" id="epdf">📄 PDF</button>
      ${d.status !== 'Signed' && d.status !== 'Ended' ? '<button class="btn" id="eedit">Edit</button>' : ''}${d.status === 'Draft' ? '<button class="btn" id="esent">Mark as sent</button>' : ''}
      ${d.status === 'Draft' || d.status === 'Sent' ? '<button class="btn primary" id="esign">Mark as signed</button>' : ''}
      <label class="btn">📎 Attach signed copy<input id="eatt" type="file" accept="image/*,application/pdf" hidden></label>
      <a class="btn" data-link href="${base()}/engagements?id=new&party=${encodeURIComponent(d.party)}">Renew</a>${d.status !== 'Ended' ? '<button class="btn danger" id="eend">End</button>' : ''}</div></div>
    ${(d.attachments || []).length ? `<div class="row" style="gap:6px;margin-bottom:10px">${d.attachments.map((a, i) => `<button class="btn sm" data-att="${i}">📎 ${esc(a.name || 'Signed copy')}</button>`).join('')}</div>` : ''}
    ${letterHtml(d)}`;
  const save = async patch => { try { await saveDoc(x.id, { ...d, ...patch }, x.version); toast('Saved'); go(`${base()}/engagements?id=${x.id}`); } catch (er) { toast(errMsg(er), true); } };
  $('#eprint', main).onclick = async e => { e.target.disabled = true; try { await pdfOf(d, true); } catch (er) { toast(errMsg(er), true); } e.target.disabled = false; };
  $('#epdf', main).onclick = async e => { e.target.disabled = true; try { await pdfOf(d); } catch (er) { toast(errMsg(er), true); } e.target.disabled = false; };
  const ed = $('#eedit', main); if (ed) ed.onclick = () => form(main, x, d.party, '');
  const se = $('#esent', main); if (se) se.onclick = () => save({ status: 'Sent', sentDate: today() });
  const sg = $('#esign', main); if (sg) sg.onclick = async () => { const nm = await askSigned(); if (nm) save({ status: 'Signed', signedBy: nm.by, signedDate: nm.date }); };
  const en = $('#eend', main); if (en) en.onclick = async () => { if (await confirmBox(`End engagement ${esc(d.number)} with ${esc(d.party)}?`, 'End', true)) save({ status: 'Ended', endDate: d.endDate || today() }); };
  $('#eatt', main).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 8 * 1024 * 1024) return toast('The file is larger than 8 MB.', true);
    try { const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      const att = await uploadAttachment(x.id, { name: f.name, type: f.type || 'application/octet-stream', b64 });
      save({ attachments: [...(d.attachments || []), att] }); } catch (er) { toast(errMsg(er), true); }
  };
  $$('[data-att]', main).forEach(b => b.onclick = () => openAttachment(x.id, d.attachments[+b.dataset.att]));
}

function askSigned() {
  return new Promise(res => {
    const o = document.createElement('div'); o.className = 'overlay';
    o.innerHTML = `<div class="dialog" role="dialog" aria-modal="true"><h2>Mark as signed</h2><div class="grid" style="grid-template-columns:1fr">
      <label class="f">Signed by (name)<input id="sg_by" maxlength="120" autofocus></label><label class="f">Date signed<input id="sg_dt" type="date" value="${today()}"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" id="sg_c">Cancel</button><button class="btn primary" id="sg_ok">Save</button></div></div>`;
    document.body.appendChild(o);
    const done = v => { o.remove(); res(v); };
    o.querySelector('#sg_c').onclick = () => done(null);
    o.querySelector('#sg_ok').onclick = () => { const by = clean(o.querySelector('#sg_by').value), date = o.querySelector('#sg_dt').value; if (!by) return toast('Enter who signed.', true); done({ by, date: date || today() }); };
    setTimeout(() => o.querySelector('#sg_by').focus(), 30);
  });
}
