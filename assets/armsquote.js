/* ARMS GROUP quotations (settings.group = 'ARMS GROUP'): printed in ARMS's own quote layout (user, 10 Dec 2026, from
   their quote Q-E2-2026-0344): QUOTE / logo / website heading, date and number, customer and company boxes, the price
   table (trade, quantity, rate per hour, amount), the quotation's own Terms & Conditions (d.terms, one per line), the
   15 standard clauses, and the confirmation note. Other companies keep the normal quotation print. */
import { S, esc, fmt, st, coName } from './core.js';
import { partyFill } from './parties.js';

export const isArms = () => !!(S.co && String(st().group || '').trim().toUpperCase() === 'ARMS GROUP');

/** default Terms & Conditions on a new ARMS quotation (editable on each quotation) */
export const ARMS_QUOTE_TERMS = [
  'PRICE: Hourly basis.',
  'WORKING HOURS: Minimum 10 hours per day (if less than 10 hours are worked, billing will be made for 10 hours)',
  'WORKING DAYS: Minimum of 26 days per month',
  'LOCATION: Dubai',
  'FACILITIES: Accommodation and Transportation by arms',
  'CONTRACT PERIOD: tbd',
  'GATE PASS: The Client shall be responsible for arranging and issuing all required gate passes and site access permits prior to mobilization.',
  'PAYMENT TERMS: Payment shall be made within 10 days from the date of invoice submission. Additionally, a 25% advance payment shall be provided upon mobilization confirmation to cover initial mobilization costs and arrangements.',
  'SECURITY CHEQUE: A security cheque covering a period of forty five (45) days is required prior to mobilization. Please provide a copy by email before mobilization and present the original cheque at the time of mobilization.',
  'MOBILIZATION: Within one week upon confirmation of LPO',
  'TIMESHEET: To be provided by the Client on the 5th day of each month',
].join('\n');

const STD = [
  ['VAT', 'VAT 5% as per UAE Federal Decree Law No. (08) of 2017 will apply to the Tax Invoice.'],
  ['Security Cheque', 'As mentioned above in the Terms & Conditions.'],
  ['Documents Required', 'Commercial License, POA, MOA, Emirates id & Passport Copy of the Authorized Signatory with full contact details (Business Card), Telephone, Mobile Number, and Email. Contact details for Operations and Accounts/Finance personnel (Name, Telephone/Mobile Number, and Email) must be sent to info@armsjobs.com.'],
  ['BASIC PPE', 'If the Client requires any specific uniform other than basic PPE or ARMSJOBS casual uniform, the Client shall provide the same.'],
  ['Payment Terms', 'To be discussed and agreed upon. No deductions or discounts will be permitted from the agreed rates and payment terms.'],
  ['Timesheets', 'Monthly timesheets must be submitted between the 1st and 5th of the following month, duly signed and stamped by the Client.'],
  ['Working Hours, Overtime & Ramadan', 'a. Additional working hours, beyond 10 hrs. or normal working days shall be charged 1.25times the standard rate. b. Work performed on Sundays (Holiday) shall be charged 1.5 times the std rates c. Work conducted on UAE national and public holidays shall be charged at 2.5 times the std rate. d. Ramadan Month Timings: Maximum 8 hours normal working hours. Additional hours will be considered as overtime.'],
  ['Mobilization & Demobilization', 'Mobilization will commence upon receipt of LPO and Client-issued Security Cheque. Demobilization requires a minimum two (2) weeks’ written notice via email to info@armsjobs.com.'],
  ['Obligations', 'ARMSJOBS shall not be responsible for any costs, penalties, delays, shutdowns, damages, or related circumstances affecting site operations. All tools and equipment required for the assigned work shall be provided by the Client. ARMSJOBS quotation number, manpower quantity, and trade description must be clearly stated in the LPO.'],
  ['Location of Service', 'To be specified in the LPO.'],
  ['Agreement Duration', 'As per Client requirement and confirmed in the LPO.'],
  ['Agreement Violation', 'Any violation of the agreement, including non-compliance with payment terms, may result in immediate demobilization and initiation of contractual proceedings.'],
  ['Kitchen Facility, Food, Accommodation & Transportation', 'To be discussed, agreed upon, and clearly specified in the LPO.'],
  ['Client TRN', 'Client TRN Number must be mentioned in the LPO.'],
  ['LPO Terms', 'Issuance of the LPO shall constitute acceptance of all Standard Terms & Conditions and shall be deemed approved by the Client. Any deviations or amendments must be explicitly stated in the LPO.'],
];

const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const f2 = n => num(n).toFixed(2);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]} ${MON[+m[2] - 1]} ${m[1]}` : esc(v || ''); };

/** price lines: manpower quotations show staff count × rate per hour (or per month); other quotations their own lines */
function lines(d) {
  if (d.kind === 'manpower' && Array.isArray(d.staff) && d.staff.length) {
    const G = new Map();
    for (const s of d.staff) {
      const t = String(s.trade || '').trim(); if (!t && !String(s.name || '').trim()) continue;
      const k = [t.toLowerCase(), s.basis || 'hour', num(s.rate)].join('|');
      const g = G.get(k) || { trade: t || 'Staff', basis: s.basis || 'hour', rate: num(s.rate), n: 0 }; g.n++; G.set(k, g);
    }
    return [...G.values()].map(g => ({ desc: g.trade, qty: g.n, rate: g.rate, amount: g.n * g.rate, per: g.basis === 'month' ? 'month' : 'hour' }));
  }
  return (d.items || []).map(l => ({ desc: [l.description, l.details].filter(Boolean).join(' — '), qty: num(l.qty), rate: num(l.rate), amount: num(l.amount), per: '' }));
}

export function armsQuoteDoc(d) {
  const s = st(), pf = partyFill(d.party) || {}, pp = (pf.p && (pf.p.d || pf.p)) || {};
  const L = lines(d), perHour = L.length && L.every(l => l.per === 'hour'), perMonth = L.length && L.every(l => l.per === 'month');
  const rateHead = perHour ? 'Rate / Hour' : perMonth ? 'Rate / Month' : 'Rate';
  const terms = String(d.terms || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const B = 'border:1px solid #9aa7b4', P = 'padding:7px 10px';
  const css = `<style>.aq{font-family:Arial,Helvetica,sans-serif;color:#1f2933;font-size:12px;line-height:1.45}
    .aq table{border-collapse:collapse;width:100%}.aq .muted{color:#475569}.aq h4{margin:16px 0 6px;font-size:12px}
    .aq .std td{${B};${P};vertical-align:top;font-weight:bold;font-size:11.5px}.aq .std td:first-child{width:22%}
    .aq .px th{${B};${P};text-align:left;font-size:11.5px}.aq .px td{${B};${P}}.aq .n{text-align:right}
    .aq ul{list-style:none;margin:0;padding:0}.aq li{margin:0 0 7px}.aq li:before{content:"· ";color:#64748b}
    .doc.aq th,.doc.aq td{background:#fff!important;color:#1f2933!important}.doc.aq tbody tr:nth-child(even) td{background:#fff!important}
    .doc.aq .px th{font-weight:bold}.doc.aq .px th.n,.doc.aq .px td.n{text-align:right!important}.doc.aq .px th:first-child{width:45%}.doc.aq .std thead td{font-weight:bold}
    @media print{.aq .std tr,.aq .px tr{break-inside:avoid}.doc.aq th,.doc.aq td,.doc.aq tbody tr:nth-child(even) td{background:#fff!important;color:#1f2933!important}}</style>`;
  return `<div class="doc aq">${css}
    <div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:center">
      <div style="font-size:30px;font-weight:800;color:#1f2933;letter-spacing:.5px">QUOTE</div>
      <img src="/assets/lh/arms-logo.jpg" alt="arms" style="height:64px">
      <div style="text-align:right" class="muted">https://www.armsjobs.com/</div></div>
    <div style="display:flex;justify-content:space-between;margin:26px 0 18px"><div><b>Date</b><br>${dmy(d.date)}</div><div style="text-align:right"><b>Quote Number</b><br>${esc(d.number || '')}</div></div>
    <table style="${B}"><tr>
      <td style="${B};${P};width:50%;vertical-align:top"><b>${esc(d.party || '')}</b><div style="margin-top:8px">${pp.email ? `Email: ${esc(pp.email)}<br>` : ''}${pp.phone ? `Phone: ${esc(pp.phone)}<br>` : ''}${d.partyTrn || pf.partyTrn ? `TRN: ${esc(d.partyTrn || pf.partyTrn)}<br>` : ''}${d.attention ? `Attn: ${esc(d.attention)}` : ''}</div></td>
      <td style="${B};${P};text-align:right;vertical-align:top"><b>${esc(coName())}</b><div style="margin-top:8px">${s.trn ? `TRN: ${esc(s.trn)}<br>` : ''}${s.email ? `Email: ${esc(s.email)}<br>` : ''}${s.mobile || s.phone ? `Mobile: ${esc(s.mobile || s.phone)}<br>` : ''}${s.phone ? `Office Contact: ${esc(s.phone)}` : ''}</div></td></tr></table>
    <p style="margin:14px 0 6px;font-weight:bold">We are pleased to submit our best proposal for the supply of manpower services as per your project requirements. Please find below price and terms and conditions.</p>
    ${d.validUntil ? `<p style="margin:0 0 12px;font-weight:bold">This Quotation has a validity till: ${dmy(d.validUntil)}</p>` : ''}
    <table class="px"><thead><tr><th>Trade Description</th><th class="n">Quantity</th><th class="n">${rateHead}</th><th class="n">AMOUNT in AED</th></tr></thead>
      <tbody>${L.map(l => `<tr><td>${esc(l.desc)}</td><td class="n">${f2(l.qty)}</td><td class="n">${fmt(l.rate)}</td><td class="n">${fmt(l.amount)}</td></tr>`).join('')}</tbody></table>
    ${d.rate === '5' ? '<p style="margin:12px 0;font-weight:bold">VAT at 5% is applicable to all quoted rates.</p>' : ''}
    ${terms.length ? `<h4 style="margin-top:22px">Terms &amp; Conditions</h4><div style="font-weight:bold;margin-bottom:8px">TERMS &amp; CONDITIONS</div><ul class="muted">${terms.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    <p style="margin:6px 0 14px">Upon confirmation of the LPO, the contract will be signed accordingly.</p>
    <table class="std"><thead><tr><td colspan="2">STANDARD TERMS &amp; AGREEMENT BELOW:</td></tr><tr><td>Clause</td><td>Details</td></tr></thead>
      <tbody>${STD.map(([c, x], i) => `<tr><td>${i + 1}. ${esc(c)}</td><td>${esc(x)}</td></tr>`).join('')}</tbody></table>
    <h4>Confirmation</h4>
    <p style="font-weight:bold;margin:0">If the above rates, terms, and conditions are acceptable, kindly confirm your acceptance by returning a signed and stamped copy of the quotation. Please ensure that the Quotation Number is clearly referenced when issuing the Purchase Order (PO).</p>
    <div class="dfoot" style="margin-top:24px"><span>${esc(coName())}</span><span>${esc(d.number || '')}</span></div></div>`;
}
