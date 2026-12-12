// Manpower hire (ARMS-style manpower companies). An LPO of kind 'manpower' hires staff from another company (a sister
// company or an outside supplier): staff name, profession, rate per hour, overtime rates and other expenses, for a project
// now or "decide later". Saving it adds each person as an outside employee (labourer with outside: true), so they show in
// HR → Outside staff, in the project team, on the daily timesheet and in group-wide room assignment.
// From the approved timesheets: "Bill as per timesheet" opens the supplier's purchase bill, and Invoice from timesheet
// opens the customer's tax invoice for a project (own and hired staff, rates per trade from the project's rate card).
import { S, sb, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, confirmBox, modal, st, coName, saveDoc, saveSettings, vatReg, download, nextNumber } from './core.js';
import { go, base } from './ui.js';
import { projects, projTeam, projParts, projectOfLabourer } from './timesheets.js';
import { partyFill } from './parties.js';
import { isArms, ARMS_QUOTE_TERMS } from './armsquote.js';

const { num, r2, clean, keyOf } = E;
const live = () => E.liveDocs(S.co.docs);
export const isHire = d => !!d && d.type === 'lpo' && d.kind === 'manpower';
export const hireLpos = () => live().filter(x => isHire(x.d));
export const outsideStaff = () => live().filter(x => x.d.type === 'labourer' && x.d.outside);
const projName = pid => { const p = pid && S.co.byId.get(pid); return p ? p.d.name : ''; };
const monthName = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
const BASIS = { month: 'per staff per month', day: 'per staff per day worked', once: 'one time (whole LPO)' };
const blankStaff = () => ({ name: '', trade: '', idNo: '', rate: '', ot125: '', ot150: '', labId: '', srcKey: '', srcId: '' });
const named = s => !!clean(s.name);

/** estimated value of one month: hours × rate for 26 working days, plus monthly and daily expenses */
function estimate(d) {
  const n = d.staff.filter(s => clean(s.name) || clean(s.trade)).length, h = num(d.normal) || 8;
  const pay = d.staff.reduce((t, s) => t + num(s.rate) * h * 26, 0);
  const exp = (d.expenses || []).reduce((t, e) => t + (e.basis === 'month' ? num(e.amount) * n : e.basis === 'day' ? num(e.amount) * n * 26 : num(e.amount)), 0);
  d.net = r2(pay + exp); d.vat = d.rate === '5' ? r2(d.net * 0.05) : 0; d.total = r2(d.net + d.vat);
}

/* ---------- terms & conditions of the manpower hire LPO: a list the user edits, removes, reorders and adds to.
   {supplier} prints as the LPO's supplier name and {company} as this company's name. The company's own standard list
   (settings mpLpoTerms) is used for new LPOs; the list below is the starting point (from ARMS's LPO). ---------- */
export const MP_LPO_TERMS = [
  ['Scope', 'Supply of the required skilled manpower with visa and all UAE labour law requirements, to our project site on all working days from the approved date of mobilization.'],
  ['Time Sheet & Invoicing', 'Monthly timesheet shall be provided, approved by {company} before the 10th of every month (for the previous month), after which the invoice is to be submitted.'],
  ['Payment Terms', '30 days from the invoice receiving date through online transfer.'],
  ['Project Duration', 'Minimum working period will be 1 month (extendable as per project requirement).'],
  ['Working Hours', '10 hours per day, 6 days a week (excluding travel time, lunch and prayer breaks).'],
  ['Overtime', 'Overtime provision will not be applicable (overtime at flat rate).'],
  ['Ramadan Timing', '6 hours per day. Time sheet and billing shall be applicable for only 6 hours.'],
  ['Facility', 'Kitchen facility, accommodation and transportation: to be provided by {company}.'],
  ['Basic PPE & Tools', 'To be provided by the supplier, {supplier}.'],
  ['Workmen Compensation', 'To be provided by the supplier, {supplier}.'],
  ['Demobilization', 'Demobilization shall be approved by {company}. Timesheets will not be provided for employees demobilized without prior permission.'],
  ['Leave', 'For every leave, AED 30 (cost of accommodation and transportation) will be deducted from the timesheet.'],
  ['Work Stoppage', 'If any employee stops work without our approval or prior notice, we cannot release the employee\'s timesheet, and the site penalty amount will be applied and deducted from the monthly invoice.'],
  ['Special Terms', 'The supplier, {supplier}, unconditionally agrees not to solicit or attempt to establish any direct business relationship with our client wherever manpower is supplied by {company}.'],
  ['Prevailing Terms', 'Other terms and conditions will be mentioned in the subcontractor agreement, if available; if not, the above terms and conditions shall prevail and supersede the terms in the supplier\'s quotation or any other document. If this LPO is not signed and returned within 2 working days, we will consider that the supplier has accepted the LPO with all its terms.'],
].map(([t, x]) => ({ t, x }));
/* ARMS GROUP members only (settings.group = 'ARMS GROUP'): the user's exact wording (10 Dec 2026) replaces
   the standard "Basic PPE & Tools" and "Work Stoppage" terms — same words for every ARMS company, as given. */
const ARMS_TERMS = {
  'Basic PPE & Tools': ['Basic PPE and Tools', 'The Supplier shall provide all required basic personal protective equipment (PPE) and tools. If the Supplier fails to provide them, ARMSJOBS SERVICES L.L.C. will supply them and deduct the cost from the Supplier\u2019s invoice for the same month.'],
  'Work Stoppage': ['Work Stoppage', 'The Supplier must give at least 30 days\u2019 prior notice and obtain approval from ARMSJOBS SERVICES L.L.C. before any employee stops work. If either requirement is unmet, ARMSJOBS SERVICES L.L.C. will withhold the affected employee\u2019s timesheet and deduct any applicable site penalty from the Supplier\u2019s monthly invoice.'],
};
const armsGroup = () => String(st().group || '').trim().toUpperCase() === 'ARMS GROUP';
export const stdLpoTerms = () => {
  const own = Array.isArray(st().mpLpoTerms) && st().mpLpoTerms.length;
  const list = JSON.parse(JSON.stringify(own ? st().mpLpoTerms : MP_LPO_TERMS));
  if (!own && armsGroup()) list.forEach(t => { const a = ARMS_TERMS[t.t]; if (a) { t.t = a[0]; t.x = a[1]; } });
  return list;
};
/** a term's text for printing: {supplier} and {company} filled in */
export const termText = (t, d) => String(t || '').replace(/\{supplier\}/gi, clean(d.party) || 'the supplier').replace(/\{company\}/gi, coName());

/* ====================== the manpower hire LPO ====================== */
export function formHire(main, x, nextNo, fromQ) {
  let d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'lpo', kind: 'manpower', number: nextNo.number, seq: nextNo.seq, date: today(), party: '', partyTrn: '', projectId: '', from: today(), to: '', normal: 8, rate: 'none', payTerms: st().lpoPayTerms || '', notes: st().lpoTerms || '', staff: [blankStaff()], expenses: [], items: [], status: '', termsList: stdLpoTerms() };
  if (!x && fromQ && fromQ.q) d = hireFromQuote(fromQ.q, fromQ.co, d);
  if (!d.staff.length) d.staff.push(blankStaff());
  if (!Array.isArray(d.termsList)) d.termsList = [];
  const cancelled = d.status === 'Cancelled', dis = cancelled ? 'disabled' : '';
  const prj = projects().filter(p => p.d.active !== false || p.id === d.projectId);
  const sups = [...new Set(live().filter(y => (y.d.type === 'party' && y.d.side !== 'customer') || y.d.type === 'purchase').map(y => clean(y.d.type === 'party' ? y.d.name : y.d.party)).filter(Boolean))].sort();
  const sisters = (S.regs || []).filter(r => r.key !== S.co.key && clean(r.group || '') && clean(r.group) === clean(st().group || '')).map(r => r.name);
  const bills = x ? live().filter(y => y.d.type === 'purchase' && y.d.lpoId === x.id) : [];
  let sis = null, pool = [];   // the supplier when it is a sister company in Basix, and its staff
  const busyElsewhere = s0 => live().some(y => y.d.type === 'labourer' && y.d.outside && y.d.active !== false && y.d.srcKey === s0.key && y.d.srcId === s0.id && y.d.lpoId !== (x && x.id));
  const nameCell = (s, i) => {
    if (s.manual || dis) return `<input data-s="name" value="${esc(s.name)}" placeholder="Name, or empty = decide later" ${dis}>${named(s) ? '' : '<div class="small muted">Decide later</div>'}${dis ? '' : `<div class="small"><a href="#" data-unman="${i}">choose from the list</a></div>`}`;
    const P = sis ? pool : outsidePool(d.party);
    const tk = keyOf(s.trade), taken = new Set(d.staff.filter((o, j) => j !== i && o.srcId).map(o => o.srcId));
    const fit = P.filter(p => !tk || keyOf(p.trade) === tk), rest = tk ? P.filter(p => keyOf(p.trade) !== tk) : [];
    const typedHere = n0 => !sis && d.staff.some((o, j) => j !== i && keyOf(o.name) === keyOf(n0));
    const opt = p => { const off = taken.has(p.id) || typedHere(p.name); return `<option value="${esc(p.id)}" ${sis && s.srcId === p.id ? 'selected' : ''} ${off ? 'disabled' : ''}>${esc(p.name)}${p.empNo ? ' · ' + esc(p.empNo) : ''}${p.trade && !tk ? ' · ' + esc(p.trade) : ''}${off ? ' (on this LPO)' : sis && busyElsewhere(p) ? ' (on another LPO)' : ''}</option>`; };
    const who = sis ? sis.name : clean(d.party);
    return `<select data-pick="${i}"><option value="">— Decide later —</option>${fit.length ? `<optgroup label="${esc(s.trade || 'Staff')}${who ? ' of ' + esc(who) : ''} (${fit.length})">${fit.map(opt).join('')}</optgroup>` : ''}${rest.length ? `<optgroup label="Other professions">${rest.map(opt).join('')}</optgroup>` : ''}${s.name && (!s.srcId || !sis) ? `<option value="__typed" selected>${esc(s.name)}</option>` : ''}${sis ? `<option value="__new">+ Add a new employee to ${esc(sis.name)}…</option>` : ''}<option value="__type">✎ Type a name${P.length ? ' (not in this list)' : ''}…</option></select>`;
  };
  const staffRows = () => d.staff.map((s, i) => `<tr data-i="${i}" class="${named(s) ? '' : 'tsoff'}"><td>${i + 1}</td>
    <td style="min-width:220px">${nameCell(s, i)}</td><td><input data-s="trade" value="${esc(s.trade)}" list="mp-trades" placeholder="Mason, Helper…" ${dis}></td>
    <td><input data-s="idNo" value="${esc(s.idNo)}" placeholder="EID / passport" ${sis && s.srcId ? 'readonly' : ''} ${dis}></td>
    <td><input data-s="rate" type="number" step="any" class="n" value="${esc(s.rate)}" style="width:90px" ${dis}></td>
    <td><input data-s="ot125" type="number" step="any" class="n" value="${esc(s.ot125)}" style="width:90px" ${dis}></td>
    <td><input data-s="ot150" type="number" step="any" class="n" value="${esc(s.ot150)}" style="width:90px" ${dis}></td>
    <td>${dis ? '' : `<button type="button" class="btn sm ghost" data-sdel="${i}" aria-label="Remove">✕</button>`}</td></tr>`).join('');
  const expRows = () => (d.expenses || []).map((e, i) => `<tr data-e="${i}"><td><input data-x="label" value="${esc(e.label)}" placeholder="Transport, food, visa…" ${dis}></td>
    <td><input data-x="amount" type="number" step="any" class="n" value="${esc(e.amount)}" style="width:110px" ${dis}></td>
    <td><select data-x="basis" ${dis}>${Object.entries(BASIS).map(([k, l]) => `<option value="${k}" ${e.basis === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td>${dis ? '' : `<button type="button" class="btn sm ghost" data-xdel="${i}" aria-label="Remove">✕</button>`}</td></tr>`).join('');
  const termRows = () => d.termsList.map((t, i) => `<div class="row" data-t="${i}" style="gap:8px;align-items:flex-start;margin-bottom:8px;border-bottom:1px dashed var(--rule,#dde3e6);padding-bottom:8px">
      <span class="small muted" style="width:22px;padding-top:8px">${i + 1}.</span>
      <input data-tt="t" value="${esc(t.t)}" placeholder="Title (e.g. Payment Terms)" style="width:220px;font-weight:600" ${dis}>
      <textarea data-tt="x" rows="2" style="flex:1;min-width:260px" placeholder="Term text" ${dis}>${esc(t.x)}</textarea>
      ${dis ? '' : `<span class="row" style="gap:2px"><button type="button" class="btn sm ghost" data-tmv="${i}:-1" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="btn sm ghost" data-tmv="${i}:1" aria-label="Move down" ${i < d.termsList.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="btn sm ghost" data-tdel="${i}" aria-label="Remove term">✕</button></span>`}</div>`).join('') || '<p class="small muted">No terms. Add one, or load the standard terms.</p>';
  estimate(d);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? esc(d.number) : 'New manpower hire LPO'} ${cancelled ? '<span class="badge">Cancelled</span>' : x ? '<span class="badge blue">Manpower hire</span>' : ''}</h1>
      <p>${esc(coName())} · staff hired from another company. They join HR → Outside staff, the project team, the timesheet and room assignment.</p></div>
    <div class="row" style="gap:6px;flex-wrap:wrap">${x && !cancelled ? '<button class="btn primary" id="mbill">Bill as per timesheet</button><button class="btn ghost" id="mcancel">Cancel LPO</button>' : ''}${x && cancelled ? '<button class="btn ghost" id="mreopen">Reopen</button>' : ''}${x ? `<a class="btn" data-link href="${base()}/lpo/${esc(x.id)}?print=1">Print / PDF</a>` : ''}<a class="btn ghost" data-link href="${base()}/lpo">Back to list</a></div></div>
    <form id="mf"><div class="panel"><div class="grid">
      <label class="f">Supplier (hiring from)<input data-f="party" list="mp-sup" value="${esc(d.party)}" required ${dis}></label>
      <label class="f">LPO no.<input data-f="number" value="${esc(d.number)}" required ${dis}></label>
      <label class="f">Date<input data-f="date" type="date" value="${esc(d.date)}" ${dis}></label>
      <label class="f">Project<select data-f="projectId" ${dis}><option value="">Decide later (choose when making the project)</option>${prj.map(p => `<option value="${esc(p.id)}" ${d.projectId === p.id ? 'selected' : ''}>${esc(p.d.name)}${p.d.customer ? ' · ' + esc(p.d.customer) : ''}</option>`).join('')}</select></label>
      <label class="f">Hire from<input data-f="from" type="date" value="${esc(d.from || '')}" ${dis}></label>
      <label class="f">Hire to<span class="hint">empty = open</span><input data-f="to" type="date" value="${esc(d.to || '')}" ${dis}></label>
      <label class="f">Normal hours per day<input data-f="normal" type="number" step="0.5" value="${esc(d.normal)}" ${dis}></label>
      <label class="f">VAT on supplier's bill<select data-f="rate" ${dis}><option value="none" ${d.rate !== '5' ? 'selected' : ''}>No VAT</option><option value="5" ${d.rate === '5' ? 'selected' : ''}>5%</option></select></label>
      <label class="f">Payment terms<input data-f="payTerms" value="${esc(d.payTerms || '')}" ${dis}></label>
    </div></div>
    <div class="panel"><h2>Staff <span class="small muted" id="mcount"></span></h2>
      ${dis ? '' : `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
        <label class="f" style="min-width:180px">Profession<input id="ppro" list="mp-trades" placeholder="Helper, Mason…"></label>
        <label class="f" style="width:110px">How many<input id="pnum" type="number" min="1" step="1" value="1"></label>
        <label class="f" style="width:130px">Rate / hour<input id="prate" type="number" step="any"></label>
        <button type="button" class="btn" id="padd2">Add positions</button><span class="small muted" id="psis" style="align-self:center"></span></div>`}
      <p class="small muted">Choose each person now, or leave <b>Decide later</b> and pick the names when they are known. Overtime rates fill in as rate × 1.25 and × 1.5.</p>
      <div class="tablewrap"><table><thead><tr><th>#</th><th>Name</th><th>Profession</th><th>ID no.</th><th class="n">Rate / hour</th><th class="n">OT 125% / hour</th><th class="n">OT 150% / hour</th><th></th></tr></thead><tbody id="mstaff">${staffRows()}</tbody></table></div>
      ${dis ? '' : '<button type="button" class="btn sm" id="madd">+ Add staff</button>'}</div>
    <div class="panel"><h2>Other expenses</h2>
      <div class="tablewrap"><table><thead><tr><th>Expense</th><th class="n">Amount AED</th><th>Charged</th><th></th></tr></thead><tbody id="mexp">${expRows() || '<tr><td colspan="4" class="muted small">None. Add transport, food, accommodation or visa charges if the supplier bills them.</td></tr>'}</tbody></table></div>
      ${dis ? '' : '<button type="button" class="btn sm" id="mxadd">+ Add expense</button>'}
      <div style="max-width:360px;margin:10px 0 0 auto;display:grid;gap:4px"><div style="display:flex;justify-content:space-between"><span class="small muted">Estimated per month (26 days)</span><b id="mest">AED ${fmt(d.total)}</b></div></div></div>
    <div class="panel"><h2>Terms &amp; Conditions <span class="small muted">(printed on the LPO)</span></h2>
      <p class="small muted">Edit, remove or move any term, or add your own. <b>{supplier}</b> prints as the supplier's name (${esc(d.party || 'the supplier on this LPO')}) and <b>{company}</b> as ${esc(coName())}.</p>
      <div id="mterms">${termRows()}</div>
      ${dis ? '' : `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn sm" id="mtadd">+ Add term</button><span class="grow"></span><button type="button" class="btn sm ghost" id="mtload">Load standard terms</button><button type="button" class="btn sm ghost" id="mtstd">Save as standard terms</button></div>`}
      <label class="f full" style="margin-top:12px">Other notes<textarea data-f="notes" rows="2" ${dis}>${esc(d.notes || '')}</textarea></label></div>
    ${bills.length ? `<div class="panel"><h2>Bills from this LPO</h2><table><tbody>${bills.map(b => `<tr><td><a data-link href="${base()}/purchases/${esc(b.id)}">${esc(b.d.number || 'Bill')}</a></td><td>${esc(b.d.hireMonth ? monthName(b.d.hireMonth) : '')}</td><td>${fdate(b.d.date)}</td><td class="n">${fmt(num(b.d.total))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${dis ? '' : '<div class="formbar"><button class="btn primary" type="submit">Save LPO</button><span class="small muted">Saving adds or updates these staff as outside employees.</span></div>'}</form>
    <datalist id="mp-sup">${[...new Set([...sisters, ...sups])].map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="mp-trades">${[...new Set(live().filter(y => y.d.type === 'labourer' && y.d.trade).map(y => clean(y.d.trade)))].sort().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  groupCos().then(list => { const dl = $('#mp-sup', main); if (dl) for (const c of list) if (![...dl.options].some(o => norm(o.value) === norm(c.name))) dl.insertAdjacentHTML('afterbegin', `<option value="${esc(c.name)}">`); }).catch(() => {});
  const form = $('#mf', main), showEst = () => { estimate(d); $('#mest', main).textContent = 'AED ' + fmt(d.total); };
  const counts = () => { const el = $('#mcount', main); if (!el) return; const n = d.staff.filter(named).length, w = d.staff.filter(o => !named(o) && clean(o.trade)).length; el.textContent = `${n} named${w ? ` · ${w} to decide later` : ''}`; };
  const redrawStaff = () => { $('#mstaff', main).innerHTML = staffRows(); counts(); };
  const loadSis = async () => {
    const c = await sisterOf(d.party).catch(() => null);
    if ((c && c.key) === (sis && sis.key)) return;
    sis = c; pool = [];
    if (c && norm(d.party) !== norm(c.name)) { d.party = c.name; const pi = $('[data-f="party"]', main); if (pi) pi.value = c.name; }   // full name, so the bill and the sister's invoice match
    if (c) {
      const { data } = await sb.from('docs').select('id,data').eq('register_key', c.key).eq('path', `data/users/${c.cid}`).eq('data->>type', 'labourer').limit(5000);
      pool = (data || []).filter(r => r.data && r.data.deleted !== true && r.data.active !== false && !r.data.outside).map(r => ({ key: c.key, id: r.id, name: clean(r.data.name), empNo: clean(r.data.empNo), trade: clean(r.data.trade) })).sort((a, b) => a.name.localeCompare(b.name));
      const dl = $('#mp-trades', main); if (dl) for (const t of [...new Set(pool.map(p => p.trade).filter(Boolean))]) if (![...dl.options].some(o => keyOf(o.value) === keyOf(t))) dl.insertAdjacentHTML('beforeend', `<option value="${esc(t)}">`);
    }
    const ps = $('#psis', main); if (ps) ps.textContent = c ? (pool.length ? `${c.name} is a sister company: ${pool.length} staff to choose from.` : `${c.name} is a sister company but has no employees in Basix, so type the names.`) : '';
    redrawStaff();
  };
  loadSis(); counts();
  /* a new employee in the sister company's own list, then picked on this line */
  const newEmployee = i => {
    const s = d.staff[i], c = sis; if (!c) return;
    const m = modal(`<h2 style="margin-top:0">New employee of ${esc(c.name)}</h2>
      <p class="small muted">Saved in ${esc(c.name)}'s employee list in Basix (Timesheet → Employees there), then picked on this LPO line.</p>
      <div class="grid"><label class="f full">Full name<input id="nen" autofocus></label>
        <label class="f">Employee no.<input id="nee" placeholder="e.g. AFZ050"></label>
        <label class="f">Profession<input id="net" list="mp-trades" value="${esc(s.trade || '')}"></label>
        <label class="f">EID / passport<input id="nei"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="neok">Save and pick</button></div>`);
    $('#neok', m.el).onclick = async () => {
      const name = clean($('#nen', m.el).value), empNo = clean($('#nee', m.el).value), trade = clean($('#net', m.el).value), idNo = clean($('#nei', m.el).value);
      if (!name) return toast('Enter the name.', true);
      if (pool.some(p => keyOf(p.name) === keyOf(name) && (!empNo || keyOf(p.empNo) === keyOf(empNo)))) return toast(`${name} is already in ${c.name}'s list. Pick him there.`, true);
      if (empNo && pool.some(p => keyOf(p.empNo) === keyOf(empNo))) return toast(`Employee no. ${empNo} is already used in ${c.name}.`, true);
      const b = $('#neok', m.el); b.disabled = true;
      try {
        const id = 'lb_' + newId(), now = new Date().toISOString();
        const { error } = await sb.from('docs').insert({ register_key: c.key, path: `data/users/${c.cid}`, id, data: { type: 'labourer', name, empNo, trade, idNo, active: true, addedFrom: { key: S.co.key, lpo: d.number }, createdAt: now, createdBy: S.user.email } });
        if (error) throw new Error(`${c.name}: ${errMsg(error)} (this login needs access to ${c.name} in Basix)`);
        const p = { key: c.key, id, name, empNo, trade }; pool.push(p); pool.sort((a, b2) => a.name.localeCompare(b2.name));
        Object.assign(s, { name, idNo: empNo || idNo, srcKey: c.key, srcId: id, trade: s.trade || trade, manual: false });
        m.close(); redrawStaff(); showEst(); S.dirty = true; toast(`${name} added to ${c.name} and picked`);
      } catch (er) { toast(errMsg(er), true); b.disabled = false; }
    };
  };
  const pa = $('#padd2', main); if (pa) pa.onclick = () => {
    const pro = clean($('#ppro', main).value), n = Math.max(1, Math.min(200, Math.round(num($('#pnum', main).value) || 1))), rt = $('#prate', main).value;
    if (!pro) return toast('Enter the profession.', true);
    d.staff = d.staff.filter(o => named(o) || clean(o.trade) || num(o.rate));   // drop the empty starter line
    for (let k = 0; k < n; k++) d.staff.push({ ...blankStaff(), trade: pro, rate: rt, ot125: num(rt) ? String(r2(num(rt) * 1.25)) : '', ot150: num(rt) ? String(r2(num(rt) * 1.5)) : '' });
    redrawStaff(); showEst(); $('#ppro', main).value = ''; $('#pnum', main).value = 1;
  };
  form.addEventListener('input', e => {
    const t = e.target; S.dirty = !cancelled;
    if (t.dataset.f) { d[t.dataset.f] = t.value; showEst(); return; }
    const tr = t.closest('tr');
    if (t.dataset.s && tr) { const s = d.staff[+tr.dataset.i]; s[t.dataset.s] = t.value;
      if (t.dataset.s === 'rate') for (const [k, f] of [['ot125', 1.25], ['ot150', 1.5]]) { const inp = $(`[data-s="${k}"]`, tr); if (!inp.dataset.touched) { s[k] = num(t.value) ? String(r2(num(t.value) * f)) : ''; inp.value = s[k]; } }
      if (t.dataset.s === 'ot125' || t.dataset.s === 'ot150') t.dataset.touched = '1';
      showEst(); return; }
    if (t.dataset.x && tr) { d.expenses[+tr.dataset.e][t.dataset.x] = t.value; showEst(); return; }
    const tw = t.closest('[data-t]'); if (t.dataset.tt && tw) d.termsList[+tw.dataset.t][t.dataset.tt] = t.value;
  });
  form.addEventListener('change', e => { const t = e.target;
    if (t.dataset.f === 'party') { loadSis().then(() => redrawStaff()).catch(() => redrawStaff()); return; }
    if (t.dataset.s === 'trade' && sis) { redrawStaff(); return; }
    if (t.dataset.pick != null) { const s = d.staff[+t.dataset.pick];
      if (t.value === '__new') { t.value = s.srcId || ''; newEmployee(+t.dataset.pick); return; }
      if (t.value === '__type') { Object.assign(s, { name: '', idNo: '', srcKey: '', srcId: '', manual: true }); redrawStaff(); const inp = $(`tr[data-i="${t.dataset.pick}"] [data-s="name"]`, main); if (inp) inp.focus(); return; }
      if (!t.value) Object.assign(s, { name: '', idNo: '', srcKey: '', srcId: '' });
      else if (t.value !== '__typed' && !sis) { const p = outsidePool(d.party).find(q => q.id === t.value); if (p) Object.assign(s, { name: p.name, idNo: s.idNo || p.empNo, srcKey: '', srcId: '', manual: false, trade: s.trade || p.trade }); }
      else if (t.value !== '__typed') { const p = pool.find(q => q.id === t.value); if (p) { if (busyElsewhere(p) && !confirm(`${p.name} is already on another manpower LPO. Add him here too?`)) { t.value = s.srcId || ''; return; } Object.assign(s, { name: p.name, idNo: p.empNo, srcKey: p.key, srcId: p.id, trade: s.trade || p.trade }); } }
      redrawStaff(); showEst(); S.dirty = true; return; }
    if (t.dataset.x === 'basis') { d.expenses[+t.closest('tr').dataset.e].basis = t.value; showEst(); } });
  const madd = $('#madd', main); if (madd) madd.onclick = () => { d.staff.push(blankStaff()); redrawStaff(); };
  const mxadd = $('#mxadd', main); if (mxadd) mxadd.onclick = () => { d.expenses.push({ label: '', amount: '', basis: 'month' }); $('#mexp', main).innerHTML = expRows(); };
  const redrawTerms = () => { $('#mterms', main).innerHTML = termRows(); S.dirty = true; };
  const mta = $('#mtadd', main); if (mta) mta.onclick = () => { d.termsList.push({ t: '', x: '' }); redrawTerms(); const last = $$('#mterms [data-tt="t"]', main).pop(); if (last) last.focus(); };
  const mtl = $('#mtload', main); if (mtl) mtl.onclick = async () => { if (d.termsList.length && !(await confirmBox('Replace the terms on this LPO with the standard terms?', 'Replace'))) return; d.termsList = stdLpoTerms(); redrawTerms(); };
  const mts = $('#mtstd', main); if (mts) mts.onclick = async () => { const list = d.termsList.filter(t => clean(t.t) || clean(t.x)).map(t => ({ t: clean(t.t), x: String(t.x || '').trim() }));
    if (!(await confirmBox(`Use these ${list.length} terms for every new manpower hire LPO of ${esc(coName())}?`, 'Save as standard'))) return;
    try { await saveSettings({ ...st(), mpLpoTerms: list }); toast('Standard terms saved'); } catch (er) { toast(errMsg(er), true); } };
  main.addEventListener('click', e => {
    const um = e.target.closest('[data-unman]'); if (um) { e.preventDefault(); const s0 = d.staff[+um.dataset.unman]; s0.manual = false; redrawStaff(); return; }
    const tm = e.target.closest('[data-tmv]'); if (tm) { const [i, dir] = tm.dataset.tmv.split(':').map(Number), j = i + dir; if (j >= 0 && j < d.termsList.length) { [d.termsList[i], d.termsList[j]] = [d.termsList[j], d.termsList[i]]; redrawTerms(); } return; }
    const td = e.target.closest('[data-tdel]'); if (td) { d.termsList.splice(+td.dataset.tdel, 1); redrawTerms(); return; }
    const s = e.target.closest('[data-sdel]'); if (s) { d.staff.splice(+s.dataset.sdel, 1); if (!d.staff.length) d.staff.push(blankStaff()); redrawStaff(); showEst(); }
    const xr = e.target.closest('[data-xdel]'); if (xr) { d.expenses.splice(+xr.dataset.xdel, 1); $('#mexp', main).innerHTML = expRows() || ''; showEst(); }
  });
  form.onsubmit = async e => {
    e.preventDefault(); if (cancelled) return;
    d.party = clean(d.party); d.staff = d.staff.filter(s => named(s) || clean(s.trade)); d.termsList = d.termsList.filter(t => clean(t.t) || clean(t.x)).map(t => ({ t: clean(t.t), x: String(t.x || '').trim() })); d.expenses = (d.expenses || []).filter(x2 => clean(x2.label) && num(x2.amount));
    if (!d.party) return toast('Enter the supplier.', true);
    if (!d.staff.length) { d.staff.push(blankStaff()); return toast('Add at least one staff member or position.', true); }
    const twice = d.staff.filter(s => s.srcId).find((s, i, a) => a.findIndex(o => o.srcId === s.srcId) !== i); if (twice) return toast(`${twice.name} is on this LPO twice.`, true);
    const bad = d.staff.find(s => !(num(s.rate) > 0)); if (bad) return toast(`Enter the rate per hour for ${bad.name || bad.trade}.`, true);
    if (d.to && d.from && d.to < d.from) return toast('Hire to is before hire from.', true);
    if (live().some(y => y.d.type === 'lpo' && y.id !== (x && x.id) && keyOf(y.d.number) === keyOf(d.number))) return toast(`${d.number} is already used by another LPO.`, true);
    for (const s2 of d.staff) { if (!named(s2)) s2.labId = ''; else if (!s2.labId) s2.labId = 'lb_' + newId(); for (const k of ['ot125', 'ot150']) if (!num(s2[k])) s2[k] = String(r2(num(s2.rate) * (k === 'ot125' ? 1.25 : 1.5))); }
    const pf = partyFill(d.party); if (pf && pf.partyTrn && !d.partyTrn) d.partyTrn = pf.partyTrn;
    estimate(d);
    const nid = x ? x.id : newId();
    try {
      await saveDoc(nid, { ...d, updatedAt: new Date().toISOString() }, x ? x.version : null);
      await syncStaff(nid, d, x ? x.d : null);
      if (!x && d.quoteId) { const qx = S.co.byId.get(d.quoteId); if (qx) await saveDoc(qx.id, { ...qx.d, lpos: { ...(qx.d.lpos || {}), [fromQ.co]: nid } }, qx.version).catch(() => {}); }
      S.dirty = false; toast(`${d.number} saved · ${d.staff.filter(named).length} staff in HR → Outside staff${d.staff.some(o => !named(o)) ? `, ${d.staff.filter(o => !named(o)).length} to decide later` : ''}`); go(`${base()}/lpo/${nid}`, true);
    } catch (er) { toast(errMsg(er), true); }
  };
  const mb = $('#mbill', main); if (mb) mb.onclick = () => billDialog(x);
  const mc = $('#mcancel', main); if (mc) mc.onclick = async () => {
    if (!(await confirmBox(`Cancel ${esc(d.number)}? Its staff leave the timesheet and the project team.`, 'Cancel LPO', true))) return;
    try { await saveDoc(x.id, { ...x.d, status: 'Cancelled' }, x.version); await syncStaff(x.id, { ...x.d, status: 'Cancelled' }, x.d); toast('LPO cancelled'); go(`${base()}/lpo/${x.id}`, true); } catch (er) { toast(errMsg(er), true); }
  };
  const mr = $('#mreopen', main); if (mr) mr.onclick = async () => { try { await saveDoc(x.id, { ...x.d, status: '' }, x.version); await syncStaff(x.id, { ...x.d, status: '' }, x.d); toast('LPO reopened'); go(`${base()}/lpo/${x.id}`, true); } catch (er) { toast(errMsg(er), true); } };
}

/** the LPO's staff as outside employees, and in the project team when the LPO names one */
async function syncStaff(lpoId, d, old) {
  const on = d.status !== 'Cancelled', keep = new Set(d.staff.filter(s => s.labId).map(s => s.labId));
  for (const s of d.staff.filter(s0 => s0.labId)) {
    const cur = S.co.byId.get(s.labId);
    const nd = { ...(cur ? cur.d : {}), type: 'labourer', name: clean(s.name), empNo: clean(s.idNo), trade: clean(s.trade), outside: true, supplier: d.party, srcKey: s.srcKey || '', srcId: s.srcId || '', lpoId, lpoNo: d.number, hireFrom: d.from || '', hireTo: d.to || '', normal: num(d.normal) || 8, active: on };
    if (!cur || JSON.stringify(cur.d) !== JSON.stringify(nd)) await saveDoc(s.labId, nd, cur ? cur.version : null);
  }
  for (const s of (old && old.staff) || []) if (s.labId && !keep.has(s.labId)) { const cur = S.co.byId.get(s.labId); if (cur && cur.d.active !== false) await saveDoc(cur.id, { ...cur.d, active: false }, cur.version); }
  // project team: the LPO's project gets its staff (one project at a time); removed or cancelled staff leave every team
  const team = JSON.parse(JSON.stringify(st().projTeam || {})), ids = d.staff.filter(s => s.labId).map(s => s.labId), gone = ((old && old.staff) || []).map(s => s.labId).filter(id => id && !keep.has(id));
  let changed = false;
  for (const t of Object.values(team)) { const before = (t.labourers || []).length; t.labourers = (t.labourers || []).filter(id => !gone.includes(id) && (on || !ids.includes(id)) && (!on || !d.projectId || !ids.includes(id))); if (t.labourers.length !== before) changed = true; }
  if (on && d.projectId) { const t = team[d.projectId] || (team[d.projectId] = { head: '', supervisor: '', supervisorName: '', labourers: [] }); t.labourers = [...new Set([...(t.labourers || []), ...ids])]; changed = true; }
  if (changed) await saveSettings({ ...st(), projTeam: team });
}

/** hours of each employee in a month, from the timesheets: { lid: { n, o1, o2, days, pids:Set, unapproved } } */
export function monthHours(ym, filter = () => true) {
  const out = new Map();
  for (const x of live()) {
    if (x.d.type !== 'timesheet' || !String(x.d.date || '').startsWith(ym)) continue;
    for (const q of projParts(x.d)) {
      if (!filter(x.d.labourerId, q.projectId)) continue;
      const o = out.get(x.d.labourerId) || { n: 0, o1: 0, o2: 0, days: new Set(), pids: new Set(), unapproved: 0 };
      o.n = r2(o.n + q.n); o.o1 = r2(o.o1 + q.o1); o.o2 = r2(o.o2 + q.o2); o.days.add(x.d.date); o.pids.add(q.projectId); if (!x.d.approved) o.unapproved++;
      out.set(x.d.labourerId, o);
    }
  }
  return out;
}

/* ---------- sister companies (same group in Basix): the supplier's invoice is posted there too ---------- */
const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** staff names already used with an outside supplier (its earlier LPOs, quotations and hired staff), to pick again */
function outsidePool(name) {
  const n = norm(name), m = new Map(); if (!n) return [];
  const add = (nm, trade, empNo) => { const k = keyOf(nm); if (k && !m.has(k)) m.set(k, { key: '', id: 'n:' + k, name: clean(nm), trade: clean(trade || ''), empNo: clean(empNo || ''), nat: '' }); };
  for (const y of live()) {
    if (y.d.type === 'labourer' && y.d.outside && norm(y.d.supplier) === n) add(y.d.name, y.d.trade, y.d.empNo);
    else if (y.d.type === 'lpo' && y.d.kind === 'manpower' && norm(y.d.party) === n) for (const st0 of y.d.staff || []) add(st0.name, st0.trade, st0.idNo);
    else if (y.d.type === 'quotation' && y.d.kind === 'manpower') for (const st0 of y.d.staff || []) if (norm(String(st0.from || '').replace(/^sup:/, '')) === n && String(st0.from || '').startsWith('sup:')) add(st0.name, st0.trade, st0.idNo);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
let GROUP = null;   // [{ key, name, cid, s }] companies of this company's group, read once
async function groupCos() {
  if (GROUP && GROUP.key === S.co.key) return GROUP.list;
  const g = clean(st().group); let list = [];
  if (g) {
    const { data } = await sb.from('docs').select('register_key,id,data').eq('path', 'registry');
    list = (data || []).filter(r => r.data && clean(r.data.group) === g && r.register_key !== S.co.key && (r.data.primary || true))
      .map(r => ({ key: r.register_key, cid: r.id, s: r.data, name: ((S.regs || []).find(x => x.key === r.register_key) || {}).name || r.data.companyName || r.register_key }));
    const seen = new Set(); list = list.filter(c => !seen.has(c.key) && seen.add(c.key));
  }
  GROUP = { key: S.co.key, list }; return list;
}
async function sisterOf(party) {
  const n = norm(party); if (!n) return null;
  const list = await groupCos(), names = c => [c.name, c.s.companyName, c.s.legalName, c.s.tradeName].filter(Boolean).map(norm);
  const exact = list.find(c => names(c).includes(n)); if (exact) return exact;
  if (n.length < 5) return null;   // a typed start of the name, like "ARMS STAFFING INV": accept it when only one sister company fits
  const part = list.filter(c => names(c).some(v => v.startsWith(n) || v.includes(n)));
  return part.length === 1 ? part[0] : null;
}
async function nextInvNo(key, path, s) {
  const prefix = s.invPrefix || 'INV-';
  const { data, error } = await sb.from('docs').select('data->>number').eq('register_key', key).eq('path', path).eq('data->>type', 'sales').limit(5000);
  if (error) throw error;
  let max = 0, width = 4;
  for (const r of data || []) { const v = String(r.number || ''); if (!v.startsWith(prefix)) continue; const m = v.slice(prefix.length).match(/^(\d+)$/); if (m) { if (+m[1] > max) max = +m[1]; width = m[1].length; } }
  return prefix + String(max + 1).padStart(width, '0');
}
/** the sister company's sales invoice to this company, and the matching purchase bill here: same number, date and amount */
async function postBoth(x, ym, lines, sis) {
  const path = `data/users/${sis.cid}`, me = st(), now = new Date().toISOString(), who = S.user.email;
  const date = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
  const vatOn = !!sis.s.vatRegistered, net = r2(lines.reduce((t, l) => t + l.amount, 0)), vat = vatOn ? r2(net * 0.05) : 0, total = r2(net + vat);
  const Aname = clean(me.legalName || me.companyName || coName()), items = lines.map(l => ({ description: l.description, details: '', qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount }));
  const hire = { from: S.co.key, to: sis.key, lpoId: x.id, lpoNo: x.d.number, month: ym, project: projName(x.d.projectId) };
  // 1. this company as a customer in the sister company, once
  const pid = `mhp_${S.co.key}`;
  const { data: px, error: e0 } = await sb.from('docs').select('id').eq('register_key', sis.key).eq('path', path).eq('id', pid);
  if (e0) throw e0;
  if (!px || !px.length) {
    const { error } = await sb.from('docs').insert({ register_key: sis.key, path, id: pid, data: { type: 'party', name: Aname, legalName: Aname, side: 'customer', trn: me.trn || '', address: me.address || '', country: 'United Arab Emirates', intercompany: S.co.key, createdAt: now, createdBy: who, updatedAt: now, updatedBy: who } });
    if (error) throw new Error(`${sis.name}: ${errMsg(error)} (this login needs access to ${sis.name} in Basix)`);
  }
  // 2. the invoice there (a re-run updates it and keeps its number and payments)
  const iid = `mh_${x.id}_${ym.replace('-', '')}`;
  const { data: ix, error: e1 } = await sb.from('docs').select('id,data,version').eq('register_key', sis.key).eq('path', path).eq('id', iid);
  if (e1) throw e1;
  const old = ix && ix[0] ? ix[0].data : null, number = old && old.number ? old.number : await nextInvNo(sis.key, path, sis.s);
  const inv = { ...(old || {}), type: 'sales', number, date, party: Aname, partyTrn: me.trn || '', rate: vatOn ? '5' : 'none', items, lines: [], net, vat, total,
    incomeLines: [{ account: 'Manpower supply income', amount: 0 }], account: '', mode: '', cashAccount: '', costCentre: '', status: old ? old.status : 'unpaid', allocations: old ? (old.allocations || []) : [],
    description: `Manpower supply to ${Aname} for ${monthName(ym)} as per timesheet (LPO ${x.d.number})`, reviewed: true, autoNumber: false, hire, deleted: false,
    updatedAt: now, updatedBy: who, createdAt: old ? old.createdAt : now, createdBy: old ? old.createdBy : who, edits: [...((old && old.edits) || []).slice(-19), { at: now, by: who, reason: old ? 'Manpower hire bill re-run' : 'Manpower hire bill' }] };
  if (old) { const { error } = await sb.from('docs').update({ data: inv }).eq('register_key', sis.key).eq('path', path).eq('id', iid).eq('version', ix[0].version); if (error) throw error; }
  else { const { error } = await sb.from('docs').insert({ register_key: sis.key, path, id: iid, data: inv }); if (error) throw new Error(`${sis.name}: ${errMsg(error)}`); }
  // 3. the matching purchase bill here
  const bid = `mhb_${x.id}_${ym.replace('-', '')}`, bx = S.co.byId.get(bid);
  const bill = { ...(bx ? bx.d : {}), type: 'purchase', number, date, party: x.d.party, partyTrn: sis.s.trn || x.d.partyTrn || '', rate: vatOn ? '5' : 'none', items, lines: [], net, vat, total,
    account: 'Manpower supply cost', mode: '', cashAccount: '', costCentre: '', status: bx ? bx.d.status : 'unpaid', allocations: bx ? (bx.d.allocations || []) : [],
    lpoId: x.id, lpoNo: x.d.number, hireMonth: ym, hire, description: `Manpower hire ${x.d.number} · ${monthName(ym)}${x.d.projectId ? ' · ' + projName(x.d.projectId) : ''} (invoice ${number} of ${sis.name})`, reviewed: true, deleted: false };
  await saveDoc(bid, bill, bx ? bx.version : null);
  return { number, total, bid };
}

/** supplier's bill for a month: hours × the LPO's rates, plus expenses */
function billDialog(x) {
  const ym0 = prevMonth();
  const m = modal(`<h2 style="margin-top:0">Bill ${esc(x.d.number)} as per timesheet</h2>
    <label class="f" style="max-width:220px">Month<input id="bm" type="month" value="${ym0}"></label><div id="bbody" style="margin-top:10px"></div>
    <div id="bsis" class="small" style="margin-top:10px"></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="bgo">Open purchase bill</button></div>`, { wide: true, cls: 'xwide' });
  let lines = [], ym = ym0, sis = null;
  sisterOf(x.d.party).then(c => { sis = c; if (!c) return;
    $('#bsis', m.el).innerHTML = `<div class="note"><b>${esc(c.name)} is a sister company in Basix.</b> One click posts its sales invoice to ${esc(coName())} there, and the matching purchase bill here, with the same number, date and amount${c.s.vatRegistered ? ' (5% VAT, it is VAT registered)' : ' (no VAT, it is not VAT registered)'}. Running the month again updates both.</div>`;
    $('#bgo', m.el).textContent = `Post invoice in ${c.name} and bill here`; draw(); }).catch(() => {});
  const draw = () => {
    ym = $('#bm', m.el).value || ym0;
    const ids = new Set(x.d.staff.filter(s => s.labId).map(s => s.labId)), H = monthHours(ym, lid => ids.has(lid));
    const done = live().some(b => b.d.type === 'purchase' && b.d.lpoId === x.id && b.d.hireMonth === ym);
    const first = !live().some(b => b.d.type === 'purchase' && b.d.lpoId === x.id);
    lines = []; let worked = 0, dayCount = 0, unap = 0;
    for (const s of x.d.staff.filter(s0 => s0.labId)) {
      const h = H.get(s.labId); if (!h) continue; worked++; dayCount += h.days.size; unap += h.unapproved;
      const who = `${s.name}${s.trade ? ' (' + s.trade + ')' : ''}`;
      if (h.n) lines.push({ description: `${who}: normal hours`, qty: h.n, unit: 'Hrs', rate: num(s.rate) });
      if (h.o1) lines.push({ description: `${who}: overtime 125%`, qty: h.o1, unit: 'Hrs', rate: num(s.ot125) });
      if (h.o2) lines.push({ description: `${who}: overtime 150%`, qty: h.o2, unit: 'Hrs', rate: num(s.ot150) });
    }
    for (const e of x.d.expenses || []) {
      const q = e.basis === 'month' ? worked : e.basis === 'day' ? dayCount : first ? 1 : 0; if (!q) continue;
      lines.push({ description: `${e.label} (${BASIS[e.basis]})`, qty: q, unit: e.basis === 'day' ? 'Days' : e.basis === 'month' ? 'Staff' : 'Lump sum', rate: num(e.amount) });
    }
    lines.forEach(l => { l.amount = r2(l.qty * l.rate); });
    const net = r2(lines.reduce((t, l) => t + l.amount, 0)), vat = x.d.rate === '5' ? r2(net * 0.05) : 0;
    $('#bbody', m.el).innerHTML = `${done ? (sis ? `<div class="note">${monthName(ym)} is already posted for this LPO. Posting again updates the same invoice and bill.</div>` : `<div class="note warn">${monthName(ym)} is already billed for this LPO. Opening another bill would charge it twice.</div>`) : ''}${unap ? `<div class="note warn">${unap} timesheet day${unap > 1 ? 's are' : ' is'} not approved yet.</div>` : ''}
      ${lines.length ? `<div class="tablewrap"><table><thead><tr><th>Line</th><th class="n">Qty</th><th>Unit</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${lines.map(l => `<tr><td>${esc(l.description)}</td><td class="n">${fmt(l.qty)}</td><td>${l.unit}</td><td class="n">${fmt(l.rate)}</td><td class="n">${fmt(l.amount)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">Total${vat ? ' before VAT' : ''}</td><td class="n">${fmt(net)}</td></tr>${vat ? `<tr><td colspan="4">VAT 5%</td><td class="n">${fmt(vat)}</td></tr><tr><td colspan="4"><b>Total</b></td><td class="n"><b>${fmt(r2(net + vat))}</b></td></tr>` : ''}</tfoot></table></div>` : `<div class="note">No timesheet hours for this LPO's staff in ${monthName(ym)}.</div>`}`;
  };
  $('#bm', m.el).onchange = draw; draw();
  $('#bgo', m.el).onclick = async () => {
    if (!lines.length) return toast('Nothing to bill for this month.', true);
    if (sis) {
      const b = $('#bgo', m.el); b.disabled = true; b.textContent = 'Posting…';
      try { const r = await postBoth(x, ym, lines, sis); m.close(); toast(`Posted: ${sis.name} invoice ${r.number} and the matching bill here, AED ${fmt(r.total)}`); go(`${base()}/purchases/${r.bid}`); }
      catch (er) { toast(errMsg(er), true); b.disabled = false; b.textContent = `Post invoice in ${sis.name} and bill here`; }
      return;
    }
    const pf = partyFill(x.d.party) || {};
    sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type: 'purchase', key: S.co.key, d: { date: new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10), party: x.d.party, partyTrn: x.d.partyTrn || pf.partyTrn || '', rate: x.d.rate === '5' ? '5' : 'none', items: lines.map(l => ({ ...l, details: '' })), lpoId: x.id, lpoNo: x.d.number, hireMonth: ym, description: `Manpower hire ${x.d.number} · ${monthName(ym)}${x.d.projectId ? ' · ' + projName(x.d.projectId) : ''}` } }));
    m.close(); go(`${base()}/purchases/new?draft=1`);
  };
}

/* ====================== HR → Outside staff ====================== */
export function renderOutsideStaff(main) {
  document.title = `Outside staff | ${coName()} | Basix`;
  const all = outsideStaff(), t = today(), q0 = '';
  const ended = x => x.d.active === false || (x.d.hireTo && x.d.hireTo < t);
  const by = new Map(); for (const x of all) { const k = x.d.supplier || 'Unknown supplier'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  const groups = [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Outside staff</h1><p>${esc(coName())} · staff hired from other companies through manpower hire LPOs. They work on the timesheet like your own staff; assign their rooms in the accommodation bed board.</p></div>
    <div class="row"><a class="btn primary" data-link href="${base()}/lpo/new?kind=manpower">+ Manpower hire LPO</a></div></div>
    <div class="figs"><div class="fig"><div class="v">${all.filter(x => !ended(x)).length}</div><div class="l">Working now</div></div><div class="fig"><div class="v">${groups.length}</div><div class="l">Supplier companies</div></div>
      <div class="fig"><div class="v">${all.filter(x => !ended(x) && !projectOfLabourer(x.id)).length}</div><div class="l">Waiting for a project</div></div></div>
    ${(() => { const w = hireLpos().filter(h => h.d.status !== 'Cancelled').map(h => ({ h, open: (h.d.staff || []).filter(o => !named(o)) })).filter(o => o.open.length);
      return w.length ? `<div class="note warn"><b>Positions waiting for names</b>${w.map(o => { const by = {}; for (const p of o.open) by[p.trade || 'Staff'] = (by[p.trade || 'Staff'] || 0) + 1;
        return `<div style="margin-top:4px"><a data-link href="${base()}/lpo/${esc(o.h.id)}">${esc(o.h.d.number)}</a> · ${esc(o.h.d.party || '')}: ${Object.entries(by).map(([t, n]) => `${n} ${esc(t)}`).join(', ')} to decide later</div>`; }).join('')}</div>` : ''; })()}
    <input id="osq" type="search" placeholder="Search name, profession, ID, LPO…" style="max-width:300px;margin-bottom:10px" value="${q0}">
    ${groups.length ? groups.map(([sup, xs]) => `<h2 style="margin-top:14px">${esc(sup)} <span class="small muted">${xs.filter(x => !ended(x)).length} working</span></h2>
      <div class="tablewrap"><table><thead><tr><th>Name</th><th>Profession</th><th>ID no.</th><th>LPO</th><th>Project</th><th>Hired</th><th>Status</th></tr></thead><tbody>
      ${xs.sort((a, b) => clean(a.d.name).localeCompare(clean(b.d.name))).map(x => { const p = projectOfLabourer(x.id);
        return `<tr data-q="${esc(keyOf([x.d.name, x.d.trade, x.d.empNo, x.d.lpoNo].join(' ')))}"><td>${esc(x.d.name)}</td><td>${esc(x.d.trade || '')}</td><td class="small">${esc(x.d.empNo || '')}</td>
          <td><a data-link href="${base()}/lpo/${esc(x.d.lpoId)}">${esc(x.d.lpoNo || '')}</a></td><td>${p ? esc(projName(p)) : '<span class="badge amber">Not on a project</span>'}</td>
          <td class="small">${x.d.hireFrom ? fdate(x.d.hireFrom) : ''}${x.d.hireTo ? ' – ' + fdate(x.d.hireTo) : ''}</td><td>${ended(x) ? '<span class="badge">Ended</span>' : '<span class="badge green">Working</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>`).join('') : '<div class="note">No outside staff yet. Make a manpower hire LPO to hire staff from another company.</div>'}`;
  const q = $('#osq', main); q.oninput = () => { const v = keyOf(q.value); $$('tr[data-q]', main).forEach(tr => { tr.style.display = !v || tr.dataset.q.includes(v) ? '' : 'none'; }); };
}

/* ====================== Invoice from timesheet (customer) ====================== */
let IV = { ym: '', pid: '', byEmp: false, card: null, cardPid: '' };
export function renderTsInvoice(main, query) {
  document.title = `Invoice from timesheet | ${coName()} | Basix`;
  const P = projects().filter(p => p.d.active !== false);
  IV.ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : IV.ym || prevMonth();
  IV.pid = query.get('p') || IV.pid || (P[0] || {}).id || '';
  const p = S.co.byId.get(IV.pid), card = IV.card && IV.cardPid === IV.pid ? IV.card : ((st().tsRates || {})[IV.pid]) || { trades: {}, ot125: 1.25, ot150: 1.5 };
  const H = monthHours(IV.ym, (lid, pid) => pid === IV.pid);
  const rows = [...H.entries()].map(([lid, h]) => { const l = S.co.byId.get(lid); return { lid, l, h, trade: clean(l && l.d.trade) || 'General', outside: !!(l && l.d.outside) }; }).filter(r => r.l);
  const trades = new Map(); for (const r of rows) { const t = trades.get(r.trade) || { staff: 0, n: 0, o1: 0, o2: 0, own: 0, hired: 0 }; t.staff++; t.n = r2(t.n + r.h.n); t.o1 = r2(t.o1 + r.h.o1); t.o2 = r2(t.o2 + r.h.o2); r.outside ? t.hired++ : t.own++; trades.set(r.trade, t); }
  const unap = rows.reduce((s, r) => s + r.h.unapproved, 0);
  const done = E.liveDocs(S.co.docs).find(x => x.d.type === 'sales' && x.d.tsInvoice && x.d.tsInvoice.pid === IV.pid && x.d.tsInvoice.ym === IV.ym);
  const rate = t => num((card.trades || {})[t]), m1 = num(card.ot125) || 1.25, m2 = num(card.ot150) || 1.5;
  const lineAmt = t => { const g = trades.get(t); return r2(g.n * rate(t) + g.o1 * rate(t) * m1 + g.o2 * rate(t) * m2); };
  const net = r2([...trades.keys()].reduce((s, t) => s + lineAmt(t), 0)), vat = vatReg() ? r2(net * 0.05) : 0;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Invoice from timesheet</h1><p>${esc(coName())} · a project's hours for a month, own and hired staff, priced at the customer's rates per profession.</p></div></div>
    <div class="panel"><div class="grid">
      <label class="f">Month<input id="ivm" type="month" value="${IV.ym}"></label>
      <label class="f">Project<select id="ivp">${P.map(x => `<option value="${esc(x.id)}" ${x.id === IV.pid ? 'selected' : ''}>${esc(x.d.name)}</option>`).join('') || '<option value="">No projects</option>'}</select></label>
      <label class="f">Customer<input id="ivc" value="${esc((p && p.d.customer) || '')}" placeholder="Customer of this project"></label>
      <label class="f">OT 125% at<span class="hint">× rate</span><input id="ivo1" type="number" step="0.05" value="${m1}"></label>
      <label class="f">OT 150% at<span class="hint">× rate</span><input id="ivo2" type="number" step="0.05" value="${m2}"></label></div></div>
    ${done ? `<div class="note warn">${monthName(IV.ym)} is already invoiced for this project: <a data-link href="${base()}/sales/${esc(done.id)}">${esc(done.d.number || 'invoice')}</a>.</div>` : ''}
    ${unap ? `<div class="note warn">${unap} timesheet day${unap > 1 ? 's are' : ' is'} not approved yet. Approve them before invoicing.</div>` : ''}
    ${trades.size ? `<div class="tablewrap"><table><thead><tr><th>Profession</th><th class="n">Staff</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Rate / hour</th><th class="n">Amount</th></tr></thead><tbody>
      ${[...trades.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([t, g]) => `<tr><td>${esc(t)}<div class="small muted">${g.own ? g.own + ' own' : ''}${g.own && g.hired ? ' · ' : ''}${g.hired ? g.hired + ' hired' : ''}</div></td><td class="n">${g.staff}</td><td class="n">${fmt(g.n)}</td><td class="n">${fmt(g.o1)}</td><td class="n">${fmt(g.o2)}</td>
        <td class="n"><input data-rate="${esc(t)}" type="number" step="any" value="${rate(t) || ''}" style="width:90px;text-align:right" placeholder="0.00"></td><td class="n">${fmt(lineAmt(t))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="6">Total${vat ? ' before VAT' : ''}</td><td class="n">${fmt(net)}</td></tr>${vat ? `<tr><td colspan="6">VAT 5%</td><td class="n">${fmt(vat)}</td></tr><tr><td colspan="6"><b>Total</b></td><td class="n"><b>${fmt(r2(net + vat))}</b></td></tr>` : ''}</tfoot></table></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn" id="ivemp">${IV.byEmp ? 'Hide' : 'Show'} hours by employee</button><button class="btn" id="ivcsv">Download annexure (CSV)</button><button class="btn" id="ivsave">Save rates for this project</button><button class="btn primary" id="ivgo">Create draft invoice</button></div>
      ${IV.byEmp ? `<h2 style="margin-top:16px">Hours by employee</h2><div class="tablewrap"><table id="ivannex"><thead><tr><th>Employee</th><th>Profession</th><th>Own / hired</th><th class="n">Days</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th></tr></thead><tbody>
        ${rows.sort((a, b) => a.trade.localeCompare(b.trade) || clean(a.l.d.name).localeCompare(clean(b.l.d.name))).map(r => `<tr><td>${esc(r.l.d.name)}<div class="small muted">${esc(r.l.d.empNo || '')}</div></td><td>${esc(r.trade)}</td><td class="small">${r.outside ? 'Hired · ' + esc(r.l.d.supplier || '') : 'Own'}</td><td class="n">${r.h.days.size}</td><td class="n">${fmt(r.h.n)}</td><td class="n">${fmt(r.h.o1)}</td><td class="n">${fmt(r.h.o2)}</td></tr>`).join('')}</tbody></table></div>` : ''}`
    : `<div class="note">No timesheet hours on ${esc((p && p.d.name) || 'this project')} in ${monthName(IV.ym)}.</div>`}`;
  const nav = () => { IV.card = null; go(`${base()}/ts-invoice?month=${IV.ym}&p=${encodeURIComponent(IV.pid)}`, true); };
  $('#ivm', main).onchange = e => { IV.ym = e.target.value; nav(); };
  $('#ivp', main).onchange = e => { IV.pid = e.target.value; nav(); };
  const readCard = () => { const c = { ...card, trades: { ...(card.trades || {}) }, ot125: num($('#ivo1', main).value) || 1.25, ot150: num($('#ivo2', main).value) || 1.5 }; $$('[data-rate]', main).forEach(i => { c.trades[i.dataset.rate] = num(i.value); }); return c; };
  const keepCard = c => { const all = { ...(st().tsRates || {}) }; all[IV.pid] = c; return saveSettings({ ...st(), tsRates: all }); };
  $$('[data-rate]', main).forEach(i => i.onchange = () => renderTsInvoiceKeep(main, query, readCard()));
  for (const id of ['ivo1', 'ivo2']) $('#' + id, main).onchange = () => { const c = readCard(); renderTsInvoiceKeep(main, query, c); };
  const be = $('#ivemp', main); if (be) be.onclick = () => { IV.byEmp = !IV.byEmp; renderTsInvoiceKeep(main, query, readCard()); };
  const sv = $('#ivsave', main); if (sv) sv.onclick = async () => { try { await keepCard(readCard()); IV.card = null; toast('Rates saved for ' + ((p && p.d.name) || 'the project')); renderTsInvoice(main, query); } catch (er) { toast(errMsg(er), true); } };
  const cs = $('#ivcsv', main); if (cs) cs.onclick = () => {
    const head = ['Employee', 'Emp/ID no.', 'Profession', 'Own/hired', 'Supplier', 'Days', 'Normal h', 'OT 125% h', 'OT 150% h'];
    const body = rows.map(r => [r.l.d.name, r.l.d.empNo || '', r.trade, r.outside ? 'Hired' : 'Own', r.l.d.supplier || '', r.h.days.size, r.h.n, r.h.o1, r.h.o2]);
    const csv = [head, ...body].map(a => a.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    download(`Timesheet-annexure-${clean((p && p.d.name) || 'project').replace(/[^\w-]+/g, '-')}-${IV.ym}.csv`, csv, 'text/csv');
  };
  const gb = $('#ivgo', main); if (gb) gb.onclick = async () => {
    const c = readCard(), cust = clean($('#ivc', main).value);
    if (!cust) return toast('Enter the customer.', true);
    const missing = [...trades.keys()].filter(t => !num(c.trades[t])); if (missing.length) return toast(`Enter the rate for ${missing.join(', ')}.`, true);
    if (done && !(await confirmBox(`${monthName(IV.ym)} is already invoiced for this project. Make another invoice anyway?`, 'Make another'))) return;
    try { await keepCard(c); IV.card = null; } catch (_) { /* the rates are on the invoice anyway */ }
    const items = [];
    for (const [t, g] of [...trades.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const r = num(c.trades[t]);
      if (g.n) items.push({ description: `${t}: normal hours`, details: `${g.staff} staff · ${monthName(IV.ym)}`, qty: g.n, unit: 'Hrs', rate: r, amount: r2(g.n * r) });
      if (g.o1) items.push({ description: `${t}: overtime 125%`, details: '', qty: g.o1, unit: 'Hrs', rate: r2(r * c.ot125), amount: r2(g.o1 * r2(r * c.ot125)) });
      if (g.o2) items.push({ description: `${t}: overtime 150%`, details: '', qty: g.o2, unit: 'Hrs', rate: r2(r * c.ot150), amount: r2(g.o2 * r2(r * c.ot150)) });
    }
    const me = new Date(Date.UTC(+IV.ym.slice(0, 4), +IV.ym.slice(5, 7), 0)).toISOString().slice(0, 10);
    sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type: 'sales', key: S.co.key, d: { date: me, party: cust, items, rate: vatReg() ? '5' : 'none', description: `Manpower supply · ${(p && p.d.name) || ''} · ${monthName(IV.ym)} (as per timesheet)`, tsInvoice: { pid: IV.pid, ym: IV.ym } } }));
    go(`${base()}/sales/new?draft=1`);
  };
}
/* redraw with rates typed but not saved yet */
function renderTsInvoiceKeep(main, query, c) { IV.card = c; IV.cardPid = IV.pid; renderTsInvoice(main, query); }

/* ====================== Manpower quotation (to a customer) ======================
   A quotation of kind 'manpower': the customer, project / site, hire period, normal hours and working days, and the staff
   offered, one line per person: profession, which company supplies him (this company, or a sister company in the group),
   rate basis (per hour or per month, fixed salary), rate, OT 125% / 150% per hour, and the cost rate (not printed: it
   gives the margin). "Add positions" adds profession × how many; each line can name the person now (from that company's
   staff, a new employee there, or a typed name) or stay "Decide later".
   Who provides accommodation, transport, food, visa, PPE and medical (us or the client) prints as a table, and the staff
   list prints as an annexure when "Print the staff names" is ticked.
   The quotation's printed lines (d.items) are worked out from the staff lines, so the normal quotation print and PDF work.
   Accepted: "Create project" makes the project (customer, dates, own named staff in the team, the quoted rates as the
   timesheet rate card); "Create hire LPO" opens a manpower hire LPO to each sister company with its staff at the cost rate. */
export const isHireQuote = d => !!d && d.type === 'quotation' && d.kind === 'manpower';
export const PROVIDE = [['accommodation', 'Accommodation'], ['transport', 'Transport to site'], ['food', 'Food'], ['visa', 'Visa and insurance'], ['ppe', 'PPE and tools'], ['medical', 'Medical']];
const QBASIS = { hour: 'Per hour', month: 'Per month (fixed)' };
const blankQ = (from = '') => ({ trade: '', from, basis: 'hour', rate: '', ot125: '', ot150: '', cost: '', name: '', idNo: '', nat: '', srcKey: '', srcId: '', manual: false });
const hrsMonth = d => (num(d.normal) || 8) * (num(d.days) || 26);
/** a line's monthly price and cost */
const lineMonth = (d, s) => s.basis === 'month' ? num(s.rate) : r2(num(s.rate) * hrsMonth(d));
const costMonth = (d, s) => s.basis === 'month' ? num(s.cost) : r2(num(s.cost) * hrsMonth(d));
/** the printed lines: one per profession, basis and rates */
export function quoteItems(d) {
  const G = new Map();
  for (const s of d.staff) { if (!clean(s.trade) && !clean(s.name)) continue; const k = [keyOf(s.trade), s.basis, num(s.rate), num(s.ot125), num(s.ot150)].join('|');
    const g = G.get(k) || { s, n: 0, names: [] }; g.n++; if (clean(s.name)) g.names.push(clean(s.name)); G.set(k, g); }
  const h = num(d.normal) || 8, dy = num(d.days) || 26;
  return [...G.values()].map(({ s, n, names }) => {
    const ot = [num(s.ot125) ? `OT 125%: AED ${fmt(num(s.ot125))}/hr` : '', num(s.ot150) ? `OT 150%: AED ${fmt(num(s.ot150))}/hr` : ''].filter(Boolean).join(' · ');
    const nm = d.printNames && names.length ? `\nStaff: ${names.join(', ')}${names.length < n ? ` (+ ${n - names.length} to be named)` : ''}` : '';
    if (s.basis === 'month') return { description: `${clean(s.trade) || 'Staff'}: monthly rate per staff`, details: `${n} staff · ${h} hrs/day, ${dy} days/month${ot ? ' · ' + ot : ''}${nm}`, qty: n, unit: 'Staff/month', rate: num(s.rate), amount: r2(n * num(s.rate)) };
    const q = r2(n * h * dy);
    return { description: `${clean(s.trade) || 'Staff'}: rate per hour`, details: `${n} staff × ${h} hrs × ${dy} days = ${fmt(q)} hrs/month${ot ? ' · ' + ot : ''}${nm}`, qty: q, unit: 'Hrs', rate: num(s.rate), amount: r2(q * num(s.rate)) };
  });
}
function quoteTotals(d) {
  d.items = quoteItems(d); d.net = r2(d.items.reduce((t, l) => t + num(l.amount), 0)); d.vat = d.rate === '5' ? r2(d.net * 0.05) : 0; d.total = r2(d.net + d.vat);
  d.costMonth = r2(d.staff.reduce((t, s) => t + costMonth(d, s), 0));
}
const coNameOf = key => key === S.co.key ? coName() : String(key || '').startsWith('sup:') ? String(key).slice(4) : (((S.regs || []).find(r => r.key === key) || {}).name || key);
/* "Staff from": own staff, the group's companies (their employees can be picked), or any outside supplier (names typed).
   An outside supplier is kept as 'sup:<name>'; "+ Other supplier…" asks for a new name. */
const outsideSups = (cos, used = []) => { const grp = new Set(cos.map(c => norm(c.name)));
  const names = [...live().filter(y => (y.d.type === 'party' && y.d.side === 'supplier') || y.d.type === 'purchase' || y.d.type === 'lpo').map(y => clean(y.d.type === 'party' ? y.d.name : y.d.party)), ...used.filter(k => String(k).startsWith('sup:')).map(k => k.slice(4))];
  return [...new Set(names.filter(n => n && !grp.has(norm(n))))].sort((a, b) => a.localeCompare(b)); };
const fromOpts = (v, cos, used) => `<option value="${esc(S.co.key)}" ${v === S.co.key ? 'selected' : ''}>Own staff</option>
  ${cos.length > 1 ? `<optgroup label="Group companies">${cos.filter(c => c.key !== S.co.key).map(c => `<option value="${esc(c.key)}" ${c.key === v ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>` : ''}
  <optgroup label="Outside suppliers">${outsideSups(cos, used).map(n => `<option value="${esc('sup:' + n)}" ${'sup:' + n === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="__sup">+ Other supplier (type the name)…</option></optgroup>`;
const askSupplier = () => new Promise(res => {
  const m = modal(`<h2 style="margin-top:0">Outside supplier</h2><label class="f">Supplier name<input id="sqn" autofocus placeholder="e.g. ZAPT TECHNICAL WORKS"></label>
    <p class="small muted">Their staff are typed by name on each line (or left Decide later). Add the supplier's details later in Customers and suppliers.</p>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close id="sqc">Cancel</button><button class="btn primary" id="sqo">Use this supplier</button></div>`);
  let done = false; const fin = v => { if (!done) { done = true; res(v); } };
  $('#sqo', m.el).onclick = () => { const n = clean($('#sqn', m.el).value); if (!n) return toast('Enter the supplier name.', true); m.close(); fin(n); };
  $('#sqc', m.el).onclick = () => fin(null);
  const ob = new MutationObserver(() => { if (!document.body.contains(m.el)) { ob.disconnect(); fin(null); } }); ob.observe(document.body, { childList: true, subtree: true });
});

export function formHireQuote(main, x, fromEst) {
  const s0 = st(), nn = nextNumber('quotation');
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'quotation', kind: 'manpower', number: nn.number, seq: nn.seq, date: today(), validUntil: '', party: '', partyTrn: '', attention: '', project: '', description: 'Supply of manpower',
    from: '', to: '', normal: 8, days: 26, rate: vatReg() ? '5' : 'none', staff: [], provide: { accommodation: 'us', transport: 'us', food: 'client', visa: 'us', ppe: 'client', medical: 'us' }, printNames: false,
    payTerms: s0.mpPayTerms || '30 days from the invoice date', terms: s0.mpQuoteTerms || (isArms() ? ARMS_QUOTE_TERMS : null) || 'Billing monthly as per the approved timesheet.\nMinimum 26 working days per month per staff.\nOne month notice to replace or release staff.\nRates exclude VAT.', qstatus: '', items: [], net: 0, vat: 0, total: 0 };
  if (!x && fromEst) { const pre = quoteFromHireEst(fromEst); if (pre) Object.assign(d, pre); }
  d.provide = d.provide || {}; d.staff = d.staff || [];
  let pools = new Map(), cos = [{ key: S.co.key, name: coName() }];   // who can supply staff, and each one's employees
  const ownPool = () => live().filter(y => y.d.type === 'labourer' && !y.d.outside && y.d.active !== false).map(y => ({ key: S.co.key, id: y.id, name: clean(y.d.name), empNo: clean(y.d.empNo), trade: clean(y.d.trade), nat: clean(y.d.nationality || '') })).sort((a, b) => a.name.localeCompare(b.name));
  pools.set(S.co.key, ownPool());
  if (!d.staff.length) d.staff.push(blankQ(S.co.key));
  let defFrom = (d.staff[d.staff.length - 1] || {}).from || S.co.key;
  const custs = [...new Set(live().filter(y => (y.d.type === 'party' && y.d.side !== 'supplier') || y.d.type === 'sales' || y.d.type === 'quotation').map(y => clean(y.d.type === 'party' ? y.d.name : y.d.party)).filter(Boolean))].sort();
  const proj = d.projectId && S.co.byId.get(d.projectId);
  const nameCell = (s, i) => {
    const out = String(s.from || '').startsWith('sup:'), pool = out ? outsidePool(s.from.slice(4)) : pools.get(s.from) || [];
    if (s.manual) return `<input data-q="name" value="${esc(s.name)}" placeholder="Name, or empty = decide later">${clean(s.name) ? '' : '<div class="small muted">Decide later</div>'}<div class="small"><a href="#" data-qunman="${i}">choose from the list</a></div>`;
    const tk = keyOf(s.trade), taken = new Set(d.staff.filter((o, j) => j !== i && o.srcId).map(o => o.srcId));
    const fit = pool.filter(p => !tk || keyOf(p.trade) === tk), rest = tk ? pool.filter(p => keyOf(p.trade) !== tk) : [];
    const opt = p => { const off = taken.has(p.id) || (out && d.staff.some((o, j) => j !== i && keyOf(o.name) === keyOf(p.name))); return `<option value="${esc(p.id)}" ${!out && s.srcId === p.id ? 'selected' : ''} ${off ? 'disabled' : ''}>${esc(p.name)}${p.empNo ? ' · ' + esc(p.empNo) : ''}${p.trade && !tk ? ' · ' + esc(p.trade) : ''}${off ? ' (on this quotation)' : ''}</option>`; };
    return `<select data-qpick="${i}"><option value="">— Decide later —</option>${fit.length ? `<optgroup label="${esc(s.trade || 'Staff')} (${fit.length})">${fit.map(opt).join('')}</optgroup>` : ''}${rest.length ? `<optgroup label="Other professions">${rest.map(opt).join('')}</optgroup>` : ''}${s.name && (!s.srcId || out) ? `<option value="__typed" selected>${esc(s.name)}</option>` : ''}${s.from !== S.co.key && !out ? `<option value="__new">+ Add a new employee to ${esc(coNameOf(s.from))}…</option>` : ''}<option value="__type">✎ Type a name${pool.length ? ' (not in this list)' : ''}…</option></select>`;
  };
  const coSel = (v, attr) => `<select ${attr}>${fromOpts(v, cos, d.staff.map(o => o.from).concat(defFrom))}</select>`;
  const rows = () => d.staff.map((s, i) => { const m = lineMonth(d, s), c = costMonth(d, s);
    return `<tr data-i="${i}" class="${clean(s.name) ? '' : 'tsoff'}"><td>${i + 1}</td><td style="min-width:200px">${nameCell(s, i)}</td>
    <td><input data-q="trade" value="${esc(s.trade)}" list="mq-trades" placeholder="Helper, Mason…" style="min-width:110px"></td>
    <td>${coSel(s.from, 'data-q="from" style="min-width:170px"')}</td>
    <td><select data-q="basis" style="min-width:130px">${Object.entries(QBASIS).map(([k, l]) => `<option value="${k}" ${s.basis === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><input data-q="rate" type="number" step="any" class="n" value="${esc(s.rate)}" style="width:90px"></td>
    <td><input data-q="ot125" type="number" step="any" class="n" value="${esc(s.ot125)}" style="width:80px"></td>
    <td><input data-q="ot150" type="number" step="any" class="n" value="${esc(s.ot150)}" style="width:80px"></td>
    <td class="n">${fmt(m)}</td>
    <td style="background:#FFF8E6"><input data-q="cost" type="number" step="any" class="n" value="${esc(s.cost)}" style="width:80px" title="Your cost (not printed)"></td>
    <td class="n" style="background:#FFF8E6">${num(s.cost) ? `<span class="${m - c < 0 ? 'neg' : ''}">${fmt(r2(m - c))}</span>` : ''}</td>
    <td><button type="button" class="btn sm ghost" data-qdel="${i}" aria-label="Remove">✕</button></td></tr>`; }).join('');
  const sumHtml = () => { quoteTotals(d); const marg = r2(d.net - d.costMonth), named = d.staff.filter(o => clean(o.name)).length, all = d.staff.filter(o => clean(o.name) || clean(o.trade)).length;
    return `<div style="display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap"><div class="small muted">${all} staff · ${named} named${all - named ? `, ${all - named} decide later` : ''}</div>
      <div style="min-width:300px;display:grid;gap:4px"><div style="display:flex;justify-content:space-between"><span>Per month, before VAT</span><b>AED ${fmt(d.net)}</b></div>
      ${d.vat ? `<div style="display:flex;justify-content:space-between"><span>VAT 5%</span><span>AED ${fmt(d.vat)}</span></div><div style="display:flex;justify-content:space-between"><span>Total per month</span><b>AED ${fmt(d.total)}</b></div>` : ''}
      ${d.costMonth ? `<div style="display:flex;justify-content:space-between;background:#FFF8E6;padding:2px 6px;border-radius:6px"><span>Your cost / margin per month <span class="small muted">(not printed)</span></span><b class="${marg < 0 ? 'neg' : ''}">${fmt(d.costMonth)} / ${fmt(marg)}${d.net ? ` (${Math.round(marg / d.net * 100)}%)` : ''}</b></div>` : ''}</div></div>`; };
  const sisLines = () => { const m = new Map(); for (const s of d.staff) if (s.from && s.from !== S.co.key && (clean(s.name) || clean(s.trade))) m.set(s.from, (m.get(s.from) || 0) + 1); return m; };
  const draw = () => {
    const acc = d.qstatus === 'Accepted', SL = sisLines();
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? esc(d.number) : 'New manpower quotation'} <span class="badge blue">Manpower</span> ${d.qstatus ? `<span class="badge ${acc ? 'green' : d.qstatus === 'Lost' ? '' : 'amber'}">${esc(d.qstatus)}</span>` : ''}</h1>
        <p>${esc(coName())} · staff offered to a customer, per hour or per month. Accepted → project, timesheet and invoice; staff from a sister company → hire LPO.</p></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${d.estimateId && S.co.byId.get(d.estimateId) ? `<a class="btn ghost" data-link href="${base()}/estimates?id=${esc(d.estimateId)}">Estimation ${esc(d.estimateNo || '')}</a>` : ''}${x ? `<a class="btn" data-link href="${base()}/print/${esc(x.id)}">Print / PDF</a>` : ''}<a class="btn ghost" data-link href="${base()}/quotations">Back to list</a></div></div>
      ${x ? `<div class="panel" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Status</b><select id="qst">${['', 'Sent', 'Accepted', 'Lost'].map(v => `<option value="${v}" ${d.qstatus === v ? 'selected' : ''}>${v || 'Open'}</option>`).join('')}</select>
        ${acc ? (proj ? `<a class="btn" data-link href="${base()}/site-projects">Project: ${esc(proj.d.name)}</a>` : '<button class="btn primary" id="qproj">Create project</button>') : '<span class="small muted">When the customer accepts, set Accepted to create the project and the hire LPO.</span>'}
        ${acc ? [...SL.entries()].map(([k, n]) => { const l = (d.lpos || {})[k], lx = l && S.co.byId.get(l); return lx ? `<a class="btn" data-link href="${base()}/lpo/${esc(l)}">LPO ${esc(lx.d.number)} · ${esc(coNameOf(k))}</a>` : `<a class="btn ${proj ? 'primary' : ''}" data-link href="${base()}/lpo/new?kind=manpower&fromq=${esc(x.id)}&co=${encodeURIComponent(k)}">Create hire LPO to ${esc(coNameOf(k))} (${n} staff)</a>`; }).join('') : ''}</div>` : ''}
      <form id="qf"><div class="panel"><div class="grid">
        <label class="f">Customer<input data-f="party" list="mq-cust" value="${esc(d.party)}" required></label>
        <label class="f">Quotation no.<input data-f="number" value="${esc(d.number)}" required></label>
        <label class="f">Date<input data-f="date" type="date" value="${esc(d.date)}"></label>
        <label class="f">Valid until<input data-f="validUntil" type="date" value="${esc(d.validUntil || '')}"></label>
        <label class="f">Attention<input data-f="attention" value="${esc(d.attention || '')}"></label>
        <label class="f">Project / site<input data-f="project" value="${esc(d.project || '')}" placeholder="e.g. Al Jurf villa project"></label>
        <label class="f">Hire from<input data-f="from" type="date" value="${esc(d.from || '')}"></label>
        <label class="f">Hire to<span class="hint">empty = open</span><input data-f="to" type="date" value="${esc(d.to || '')}"></label>
        <label class="f">Normal hours per day<input data-f="normal" type="number" step="0.5" value="${esc(d.normal)}"></label>
        <label class="f">Working days per month<input data-f="days" type="number" step="1" value="${esc(d.days)}"></label>
        <label class="f">VAT<select data-f="rate"><option value="5" ${d.rate === '5' ? 'selected' : ''}>5%</option><option value="none" ${d.rate !== '5' ? 'selected' : ''}>No VAT</option></select></label>
        <label class="f wide">Subject<input data-f="description" value="${esc(d.description || '')}"></label>
      </div></div>
      <div class="panel"><h2>Staff offered</h2>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
          <label class="f" style="min-width:160px">Profession<input id="qpro" list="mq-trades" placeholder="Helper, Mason…"></label>
          <label class="f" style="width:90px">How many<input id="qnum" type="number" min="1" step="1" value="1"></label>
          <label class="f" style="min-width:150px">Staff from${coSel(defFrom, 'id="qfrom"')}</label>
          <label class="f" style="width:150px">Rate basis<select id="qbas">${Object.entries(QBASIS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label class="f" style="width:110px">Rate AED<input id="qrate" type="number" step="any"></label>
          <label class="f" style="width:110px">Cost AED<span class="hint">not printed</span><input id="qcost" type="number" step="any"></label>
          <button type="button" class="btn" id="qadd">Add positions</button></div>
        <p class="small muted">Name each person now, or leave <b>Decide later</b>. Rate is per hour or per month as chosen; OT is per hour (fills in as hourly rate × 1.25 / × 1.5). The yellow columns are your cost and margin: never printed.</p>
        <div class="tablewrap"><table><thead><tr><th>#</th><th>Name</th><th>Profession</th><th>Staff from</th><th>Rate basis</th><th class="n">Rate</th><th class="n">OT 125%/hr</th><th class="n">OT 150%/hr</th><th class="n">Per month</th><th class="n" style="background:#FFF8E6">Cost</th><th class="n" style="background:#FFF8E6">Margin / month</th><th></th></tr></thead><tbody id="qrows">${rows()}</tbody></table></div>
        <button type="button" class="btn sm" id="qone">+ Add staff</button>
        <div id="qsum" style="margin-top:12px">${sumHtml()}</div></div>
      <div class="panel"><h2>Who provides</h2><div class="tablewrap"><table style="max-width:560px"><thead><tr><th></th><th style="text-align:center">${esc(coName())}</th><th style="text-align:center">Client</th><th style="text-align:center">Not included</th></tr></thead><tbody>
        ${PROVIDE.map(([k, l]) => `<tr><td>${l}</td>${['us', 'client', ''].map(v => `<td style="text-align:center"><input type="radio" name="pv_${k}" value="${v}" ${(d.provide[k] || '') === v ? 'checked' : ''} aria-label="${l}: ${v || 'not included'}"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="qnames" ${d.printNames ? 'checked' : ''}> Print the staff names (names under each line and a staff list at the end)</label></div>
      <div class="panel"><div class="grid"><label class="f full">Payment terms<input data-f="payTerms" value="${esc(d.payTerms || '')}"></label>
        <label class="f full">Terms<textarea data-f="terms" rows="5">${esc(d.terms || '')}</textarea></label></div>
        <div class="row" style="gap:6px"><button type="button" class="btn sm" id="qtsave">Save these terms for every manpower quotation</button></div></div>
      <div class="formbar"><button class="btn primary" type="submit">Save quotation</button><span class="small muted">Prints as a normal quotation: one line per profession and rate.</span></div></form>
      <datalist id="mq-cust">${custs.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="mq-trades">${[...new Set([...pools.values()].flat().map(p => p.trade).filter(Boolean))].sort().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    bind();
  };
  const redraw = () => { $('#qrows', main).innerHTML = rows(); $('#qsum', main).innerHTML = sumHtml(); };
  const redrawFrom = () => { const f = $('#qfrom', main); if (f) f.innerHTML = fromOpts(defFrom, cos, d.staff.map(o => o.from).concat(defFrom)); };
  const loadPool = async key => {
    if (pools.has(key)) return;
    if (!key || String(key).startsWith('sup:')) { pools.set(key, []); return; }
    const c = (await groupCos().catch(() => [])).find(g => g.key === key); if (!c) { pools.set(key, []); return; }
    const { data } = await sb.from('docs').select('id,data').eq('register_key', c.key).eq('path', `data/users/${c.cid}`).eq('data->>type', 'labourer').limit(5000);
    pools.set(key, (data || []).filter(r => r.data && r.data.deleted !== true && r.data.active !== false && !r.data.outside).map(r => ({ key: c.key, id: r.id, name: clean(r.data.name), empNo: clean(r.data.empNo), trade: clean(r.data.trade), nat: clean(r.data.nationality || '') })).sort((a, b) => a.name.localeCompare(b.name)));
  };
  const newEmp = async i => {
    const s = d.staff[i], c = (await groupCos().catch(() => [])).find(g => g.key === s.from); if (!c) return;
    const pool = pools.get(c.key) || [];
    const m = modal(`<h2 style="margin-top:0">New employee of ${esc(c.name)}</h2><p class="small muted">Saved in ${esc(c.name)}'s employee list in Basix, then picked on this line.</p>
      <div class="grid"><label class="f full">Full name<input id="nen" autofocus></label><label class="f">Employee no.<input id="nee"></label>
        <label class="f">Profession<input id="net" list="mq-trades" value="${esc(s.trade || '')}"></label><label class="f">Nationality<input id="nna"></label><label class="f">EID / passport<input id="nei"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="neok">Save and pick</button></div>`);
    $('#neok', m.el).onclick = async () => {
      const name = clean($('#nen', m.el).value), empNo = clean($('#nee', m.el).value), trade = clean($('#net', m.el).value), nat = clean($('#nna', m.el).value), idNo = clean($('#nei', m.el).value);
      if (!name) return toast('Enter the name.', true);
      if (pool.some(p => keyOf(p.name) === keyOf(name) && (!empNo || keyOf(p.empNo) === keyOf(empNo)))) return toast(`${name} is already in ${c.name}'s list. Pick him there.`, true);
      const b = $('#neok', m.el); b.disabled = true;
      try { const id = 'lb_' + newId(), now = new Date().toISOString();
        const { error } = await sb.from('docs').insert({ register_key: c.key, path: `data/users/${c.cid}`, id, data: { type: 'labourer', name, empNo, trade, nationality: nat, idNo, active: true, addedFrom: { key: S.co.key, quote: d.number }, createdAt: now, createdBy: S.user.email } });
        if (error) throw new Error(`${c.name}: ${errMsg(error)} (this login needs access to ${c.name} in Basix)`);
        pool.push({ key: c.key, id, name, empNo, trade, nat }); pool.sort((a, b2) => a.name.localeCompare(b2.name)); pools.set(c.key, pool);
        Object.assign(s, { name, idNo: empNo || idNo, nat, srcKey: c.key, srcId: id, trade: s.trade || trade, manual: false }); m.close(); redraw(); S.dirty = true; toast(`${name} added to ${c.name} and picked`);
      } catch (er) { toast(errMsg(er), true); b.disabled = false; }
    };
  };
  const bind = () => {
    const form = $('#qf', main);
    form.addEventListener('input', e => { const t = e.target; S.dirty = true;
      if (t.dataset.f) { d[t.dataset.f] = t.value; if (['normal', 'days', 'rate'].includes(t.dataset.f)) { $('#qsum', main).innerHTML = sumHtml(); } return; }
      const tr = t.closest('tr[data-i]'); if (!tr || !t.dataset.q || t.tagName === 'SELECT') return; const s = d.staff[+tr.dataset.i]; s[t.dataset.q] = t.value;
      if (t.dataset.q === 'rate' && s.basis === 'hour') for (const [k, f] of [['ot125', 1.25], ['ot150', 1.5]]) { const inp = $(`[data-q="${k}"]`, tr); if (!inp.dataset.touched) { s[k] = num(t.value) ? String(r2(num(t.value) * f)) : ''; inp.value = s[k]; } }
      if (t.dataset.q === 'ot125' || t.dataset.q === 'ot150') t.dataset.touched = '1';
      if (['rate', 'cost'].includes(t.dataset.q)) { const c = tr.children; const m = lineMonth(d, s), cm = costMonth(d, s); c[8].textContent = fmt(m); c[10].innerHTML = num(s.cost) ? `<span class="${m - cm < 0 ? 'neg' : ''}">${fmt(r2(m - cm))}</span>` : ''; $('#qsum', main).innerHTML = sumHtml(); } });
    form.addEventListener('change', async e => { const t = e.target;
      if (t.dataset.f === 'normal' || t.dataset.f === 'days') { redraw(); return; }
      if (t.name && t.name.startsWith('pv_')) { d.provide[t.name.slice(3)] = t.value; S.dirty = true; return; }
      if (t.id === 'qnames') { d.printNames = t.checked; return; }
      if (t.id === 'qfrom') { if (t.value === '__sup') { const n = await askSupplier(); if (!n) { t.value = defFrom; return; } defFrom = 'sup:' + n; redrawFrom(); return; } defFrom = t.value; loadPool(t.value); return; }
      const tr = t.closest('tr[data-i]'); if (!tr) return; const i = +tr.dataset.i, s = d.staff[i];
      if (t.dataset.q === 'from') { let v = t.value; if (v === '__sup') { const n = await askSupplier(); if (!n) { t.value = s.from; return; } v = 'sup:' + n; }
        Object.assign(s, { from: v, name: '', idNo: '', nat: '', srcKey: '', srcId: '', manual: false }); await loadPool(v); redraw(); redrawFrom(); return; }
      if (t.dataset.q === 'basis') { s.basis = t.value; if (t.value === 'month' && !s.ot125touched) { /* OT stays per hour */ } redraw(); return; }
      if (t.dataset.q === 'trade') { redraw(); return; }
      if (t.dataset.qpick != null) {
        if (t.value === '__new') { t.value = s.srcId || ''; newEmp(i); return; }
        if (t.value === '__type') { Object.assign(s, { name: '', idNo: '', nat: '', srcKey: '', srcId: '', manual: true }); redraw(); const inp = $(`tr[data-i="${i}"] [data-q="name"]`, main); if (inp) inp.focus(); return; }
        if (!t.value) Object.assign(s, { name: '', idNo: '', nat: '', srcKey: '', srcId: '' });
        else if (t.value !== '__typed' && String(s.from || '').startsWith('sup:')) { const p = outsidePool(s.from.slice(4)).find(q => q.id === t.value); if (p) Object.assign(s, { name: p.name, idNo: p.empNo, srcKey: '', srcId: '', trade: s.trade || p.trade }); }
        else if (t.value !== '__typed') { const p = (pools.get(s.from) || []).find(q => q.id === t.value); if (p) Object.assign(s, { name: p.name, idNo: p.empNo, nat: p.nat, srcKey: p.key, srcId: p.id, trade: s.trade || p.trade }); }
        redraw(); S.dirty = true; } });
    $('#qadd', main).onclick = async () => {
      const pro = clean($('#qpro', main).value), n = Math.max(1, Math.min(200, Math.round(num($('#qnum', main).value) || 1))), from = $('#qfrom', main).value, basis = $('#qbas', main).value, rt = $('#qrate', main).value, ct = $('#qcost', main).value;
      if (!pro) return toast('Enter the profession.', true);
      const hr = basis === 'month' ? num(rt) / hrsMonth(d) : num(rt);
      d.staff = d.staff.filter(o => clean(o.name) || clean(o.trade) || num(o.rate));
      for (let k = 0; k < n; k++) d.staff.push({ ...blankQ(from), trade: pro, basis, rate: rt, cost: ct, ot125: hr ? String(r2(hr * 1.25)) : '', ot150: hr ? String(r2(hr * 1.5)) : '' });
      defFrom = from; await loadPool(from); redraw(); $('#qpro', main).value = ''; $('#qnum', main).value = 1; S.dirty = true;
    };
    $('#qone', main).onclick = () => { d.staff.push(blankQ(defFrom)); redraw(); };
    main.querySelector('#qrows').onclick = e => { const um = e.target.closest('[data-qunman]'); if (um) { e.preventDefault(); d.staff[+um.dataset.qunman].manual = false; redraw(); return; }
      const b = e.target.closest('[data-qdel]'); if (b) { d.staff.splice(+b.dataset.qdel, 1); if (!d.staff.length) d.staff.push(blankQ(defFrom)); redraw(); S.dirty = true; } };
    $('#qtsave', main).onclick = async () => { if (!(await confirmBox('Use these payment terms and terms for every new manpower quotation?', 'Save as standard'))) return; try { await saveSettings({ ...st(), mpPayTerms: d.payTerms || '', mpQuoteTerms: d.terms || '' }); toast('Standard terms saved'); } catch (er) { toast(errMsg(er), true); } };
    form.onsubmit = async e => {
      e.preventDefault();
      d.party = clean(d.party); d.staff = d.staff.filter(s => clean(s.name) || clean(s.trade));
      if (!d.party) return toast('Enter the customer.', true);
      if (!d.staff.length) { d.staff.push(blankQ(defFrom)); redraw(); return toast('Add at least one position.', true); }
      const bad = d.staff.find(s => !(num(s.rate) > 0)); if (bad) return toast(`Enter the rate for ${bad.name || bad.trade}.`, true);
      if (d.to && d.from && d.to < d.from) return toast('Hire to is before hire from.', true);
      if (live().some(y => y.d.type === 'quotation' && y.id !== (x && x.id) && keyOf(y.d.number) === keyOf(d.number))) return toast(`${d.number} is already used by another quotation.`, true);
      for (const s of d.staff) { const hr = s.basis === 'month' ? num(s.rate) / hrsMonth(d) : num(s.rate); for (const [k, f] of [['ot125', 1.25], ['ot150', 1.5]]) if (!num(s[k])) s[k] = String(r2(hr * f)); }
      const pf = partyFill(d.party); if (pf && pf.partyTrn && !d.partyTrn) d.partyTrn = pf.partyTrn;
      quoteTotals(d);
      const nid = x ? x.id : newId();
      try { await saveDoc(nid, { ...d, updatedAt: new Date().toISOString(), updatedBy: S.user.email, ...(x ? {} : { createdAt: new Date().toISOString(), createdBy: S.user.email }) }, x ? x.version : null);
        if (!x && d.estimateId) { const ex = S.co.byId.get(d.estimateId); if (ex) await saveDoc(ex.id, { ...ex.d, status: 'Quoted', quotationId: nid, quotationNo: d.number }, ex.version).catch(() => {}); }
        S.dirty = false; toast(`${d.number} saved · AED ${fmt(d.total)} per month`); go(`${base()}/quotations/${nid}`, true);
      } catch (er) { toast(errMsg(er), true); }
    };
    const qs = $('#qst', main); if (qs) qs.onchange = async () => { if (S.dirty) { qs.value = d.qstatus || ''; return toast('Save the quotation first.', true); }
      try { await saveDoc(x.id, { ...x.d, qstatus: qs.value, statusAt: new Date().toISOString() }, x.version); toast(qs.value ? `Marked ${qs.value}` : 'Marked open'); go(`${base()}/quotations/${x.id}`, true); } catch (er) { toast(errMsg(er), true); } };
    const qp = $('#qproj', main); if (qp) qp.onclick = () => createProject(x);
  };
  draw();
  groupCos().then(async list => { cos = [{ key: S.co.key, name: coName() }, ...list.filter(c => !c.s.accomOnly).map(c => ({ key: c.key, name: c.name }))]; await Promise.all([...new Set(d.staff.map(s => s.from).filter(k => k && k !== S.co.key))].map(loadPool)); if (!S.dirty) draw(); }).catch(() => {});
}

/** accepted quotation → project: customer, dates, own named staff in the team, quoted rates as the timesheet rate card */
function createProject(x) {
  const q = x.d, nm0 = clean(q.project) || `${q.party} manpower`;
  const own = q.staff.filter(s => s.from === S.co.key && s.srcId && S.co.byId.get(s.srcId));
  const m = modal(`<h2 style="margin-top:0">Create project from ${esc(q.number)}</h2>
    <div class="grid"><label class="f full">Project name<input id="cpn" value="${esc(nm0)}"></label><label class="f">Customer<input id="cpc" value="${esc(q.party)}"></label><label class="f">Start<input id="cps" type="date" value="${esc(q.from || today())}"></label><label class="f">Expected end<input id="cpe" type="date" value="${esc(q.to || '')}"></label></div>
    <ul class="small" style="margin:10px 0 0 18px"><li>${own.length} of your own named staff join the project team.</li><li>The quoted rates become the project's timesheet rates (monthly rates as the hourly equivalent: rate ÷ ${hrsMonth(q)} hrs).</li>${[...new Set(q.staff.filter(s => s.from !== S.co.key).map(s => s.from))].map(k => `<li>Staff from ${esc(coNameOf(k))} join when you save the hire LPO to them.</li>`).join('')}</ul>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cpok">Create project</button></div>`);
  $('#cpok', m.el).onclick = async () => {
    const name = clean($('#cpn', m.el).value); if (!name) return toast('Enter the project name.', true);
    if (projects().some(p => keyOf(p.d.name) === keyOf(name))) return toast('A project with this name exists.', true);
    const b = $('#cpok', m.el); b.disabled = true;
    try {
      const pid = 'pj_' + newId(), pd = { type: 'project', name, customer: clean($('#cpc', m.el).value), active: true, quoteId: x.id, quoteNo: q.number };
      const sd = $('#cps', m.el).value, ed = $('#cpe', m.el).value; if (sd) pd.startDate = sd; if (ed) pd.endDate = ed;
      await saveDoc(pid, pd, null);
      const trades = {}, hr = s => s.basis === 'month' ? r2(num(s.rate) / hrsMonth(q)) : num(s.rate); let m1 = 0, m2 = 0;
      for (const s of q.staff) { const t = clean(s.trade) || 'General'; if (!trades[t]) trades[t] = hr(s); if (!m1 && hr(s)) { m1 = r2(num(s.ot125) / hr(s)); m2 = r2(num(s.ot150) / hr(s)); } }
      const ids = own.map(s => s.srcId), team = {};
      for (const [k, t] of Object.entries(st().projTeam || {})) team[k] = { ...t, labourers: (t.labourers || []).filter(id => !ids.includes(id)) };
      team[pid] = { head: '', supervisor: '', supervisorName: '', labourers: ids };
      await saveSettings({ ...st(), projTeam: team, tsRates: { ...(st().tsRates || {}), [pid]: { trades, ot125: m1 || 1.25, ot150: m2 || 1.5 } } });
      const cur = S.co.byId.get(x.id); await saveDoc(x.id, { ...cur.d, projectId: pid }, cur.version);
      m.close(); toast(`Project ${name} created`); go(`${base()}/quotations/${x.id}`, true);
    } catch (er) { toast(errMsg(er), true); b.disabled = false; }
  };
}

/** a manpower hire LPO filled from an accepted quotation: that sister company's staff at the cost rate */
export function hireFromQuote(qid, key, base0) {
  const q = (S.co.byId.get(qid) || {}).d; if (!isHireQuote(q)) return base0;
  const hrs = hrsMonth(q), lines = q.staff.filter(s => s.from === key);
  const staff = lines.map(s => { const c = s.basis === 'month' ? r2(num(s.cost) / hrs) : num(s.cost);
    return { ...blankStaff(), name: clean(s.name), trade: clean(s.trade), idNo: s.idNo || '', rate: c ? String(c) : '', ot125: c ? String(r2(c * 1.25)) : '', ot150: c ? String(r2(c * 1.5)) : '', srcKey: s.srcKey || '', srcId: s.srcId || '', manual: !!clean(s.name) && !s.srcId }; });
  return { ...base0, party: coNameOf(key), projectId: q.projectId || '', from: q.from || base0.from, to: q.to || '', normal: num(q.normal) || 8, staff: staff.length ? staff : base0.staff, notes: [`As per our quotation ${q.number} to ${q.party}.`, base0.notes].filter(Boolean).join('\n'), quoteId: qid, quoteNo: q.number };
}

/* ====================== Manpower estimation (costing before the quotation) ======================
   An estimate of kind 'manpower': customer, project / site, hours per day, days per month and how many months.
   One line per position: profession, how many, staff from (own or a sister company), the cost per staff per month
   built up from hire rate per hour (what the supplying company charges) or salary, plus accommodation, transport, food,
   visa & insurance and other costs per month; then the margin % gives the selling rate per hour (or per month, fixed).
   The selling rate can be typed instead. "Make manpower quotation" opens a manpower quotation filled with these
   positions (rate = selling rate, cost = cost per hour or per month), linked back to the estimation. */
export const isHireEst = d => !!d && d.type === 'estimate' && d.kind === 'manpower';
const EST_COST = [['hire', 'Hire / hr'], ['salary', 'Salary / mo'], ['accom', 'Accom. / mo'], ['transport', 'Transport / mo'], ['food', 'Food / mo'], ['visa', 'Visa & ins. / mo'], ['other', 'Other / mo']];
const blankPos = (from = S.co.key) => ({ trade: '', count: 1, from, basis: 'hour', hire: '', salary: '', accom: '', transport: '', food: '', visa: '', other: '', margin: 20, sell: '', sellFixed: false });
/** a position's costing: cost per staff per month, per hour, and the selling rate */
export function estPos(d, p) {
  const h = hrsMonth(d), costMonth = r2(num(p.hire) * h + ['salary', 'accom', 'transport', 'food', 'visa', 'other'].reduce((t, k) => t + num(p[k]), 0));
  const costHour = h ? r2(costMonth / h) : 0;
  const auto = p.basis === 'month' ? r2(costMonth * (1 + num(p.margin) / 100)) : r2(costHour * (1 + num(p.margin) / 100));
  const sell = p.sellFixed && num(p.sell) ? num(p.sell) : auto;
  const sellMonth = p.basis === 'month' ? sell : r2(sell * h), n = Math.max(0, Math.round(num(p.count)));
  return { costMonth, costHour, sell, auto, sellMonth, n, totCost: r2(costMonth * n), totSell: r2(sellMonth * n), profit: r2((sellMonth - costMonth) * n) };
}
function estTotals(d) { const r = d.positions.map(p => estPos(d, p)); const cost = r2(r.reduce((t, x) => t + x.totCost, 0)), net = r2(r.reduce((t, x) => t + x.totSell, 0)), months = Math.max(1, num(d.months) || 1);
  return { r, cost, net, profit: r2(net - cost), pct: net ? r2((net - cost) / net * 100) : 0, staff: r.reduce((t, x) => t + x.n, 0), months, costAll: r2(cost * months), netAll: r2(net * months) }; }
const nextEstNo = () => { let n = 0; for (const y of live()) if (y.d.type === 'estimate') { const m = /^EST-(\d+)$/.exec(y.d.number || ''); if (m) n = Math.max(n, +m[1]); } return `EST-${String(n + 1).padStart(4, '0')}`; };

export function formHireEst(main, x) {
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'estimate', kind: 'manpower', number: nextEstNo(), date: today(), status: 'Estimated', party: '', project: '', normal: 8, days: 26, months: 1, positions: [blankPos()], notes: '' };
  if (!d.positions || !d.positions.length) d.positions = [blankPos()];
  let cos = [{ key: S.co.key, name: coName() }];
  const q = d.quotationId && S.co.byId.get(d.quotationId), locked = !!q;
  const custs = [...new Set(live().filter(y => (y.d.type === 'party' && y.d.side !== 'supplier') || y.d.type === 'quotation' || y.d.type === 'sales').map(y => clean(y.d.type === 'party' ? y.d.name : y.d.party)).filter(Boolean))].sort();
  const trades = () => [...new Set([...live().filter(y => y.d.type === 'labourer' && y.d.trade).map(y => clean(y.d.trade)), ...d.positions.map(p => clean(p.trade))].filter(Boolean))].sort();
  const coSel = (v, i) => `<select data-p="from" style="min-width:170px" ${locked ? 'disabled' : ''}>${fromOpts(v, cos, d.positions.map(o => o.from))}</select>`;
  const dis = locked ? 'disabled' : '';
  const rows = () => d.positions.map((p, i) => { const c = estPos(d, p);
    return `<tr data-i="${i}"><td>${i + 1}</td><td><input data-p="trade" value="${esc(p.trade)}" list="me-trades" placeholder="Helper, Driver…" style="min-width:120px" ${dis}></td>
      <td><input data-p="count" type="number" min="1" step="1" class="n" value="${esc(p.count)}" style="width:60px" ${dis}></td><td>${coSel(p.from, i)}</td>
      ${EST_COST.map(([k, l]) => `<td><input data-p="${k}" type="number" step="any" class="n" value="${esc(p[k])}" style="width:78px" title="${l}" ${dis}></td>`).join('')}
      <td class="n" style="background:#FFF8E6"><b>${fmt(c.costMonth)}</b><div class="small muted">${fmt(c.costHour)}/hr</div></td>
      <td><select data-p="basis" ${dis}>${Object.entries(QBASIS).map(([k, l]) => `<option value="${k}" ${p.basis === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input data-p="margin" type="number" step="any" class="n" value="${esc(p.margin)}" style="width:60px" ${dis}></td>
      <td><input data-p="sell" type="number" step="any" class="n" value="${p.sellFixed ? esc(p.sell) : ''}" placeholder="${fmt(c.auto)}" style="width:85px" title="Leave empty to use cost + margin" ${dis}></td>
      <td class="n">${fmt(c.totSell)}</td><td class="n ${c.profit < 0 ? 'neg' : ''}">${fmt(c.profit)}</td>
      <td>${locked ? '' : `<button type="button" class="btn sm ghost" data-pdel="${i}" aria-label="Remove">✕</button>`}</td></tr>`; }).join('');
  const sumHtml = () => { const t = estTotals(d); return `<div class="figs"><div class="fig"><div class="v">${t.staff}</div><div class="l">Staff</div></div><div class="fig"><div class="v">${fmt(t.cost)}</div><div class="l">Cost per month</div></div><div class="fig"><div class="v">${fmt(t.net)}</div><div class="l">Selling per month (before VAT)</div></div><div class="fig"><div class="v ${t.profit < 0 ? 'neg' : ''}">${fmt(t.profit)}</div><div class="l">Profit per month · ${t.pct}%</div></div>${t.months > 1 ? `<div class="fig"><div class="v">${fmt(r2(t.profit * t.months))}</div><div class="l">Profit for ${t.months} months</div></div>` : ''}</div>`; };
  const draw = () => {
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? 'Estimation ' + esc(d.number) : 'New manpower estimation'} <span class="badge blue">Manpower</span> ${x ? `<span class="badge">${esc(d.status || 'Estimated')}</span>` : ''}</h1>
        <p>${esc(coName())} · cost of each position (hire rate or salary + accommodation, transport, food, visa and other costs) and the margin give the rate to quote.</p></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${x && !q && d.status !== 'Lost' ? `<a class="btn primary" data-link href="${base()}/quotations/new?kind=manpower&fromest=${esc(x.id)}">➜ Make manpower quotation</a>` : ''}${q ? `<a class="btn" data-link href="${base()}/quotations/${esc(q.id)}">Quotation ${esc(q.d.number)}</a>` : ''}${x && !q ? `<button class="btn ghost" id="melost">${d.status === 'Lost' ? 'Reopen' : 'Mark lost'}</button>` : ''}<a class="btn ghost" data-link href="${base()}/estimates">Back</a></div></div>
      ${locked ? `<div class="note small">Quotation ${esc(q.d.number)} was made from this estimation, so the costing is locked. Change the rates on the quotation.</div>` : ''}
      <form id="mef"><div class="panel"><div class="grid">
        <label class="f">Customer<input data-f="party" list="me-cust" value="${esc(d.party)}" ${dis}></label>
        <label class="f">Estimation no.<input data-f="number" value="${esc(d.number)}" ${dis}></label>
        <label class="f">Date<input data-f="date" type="date" value="${esc(d.date)}" ${dis}></label>
        <label class="f">Project / site<input data-f="project" value="${esc(d.project || '')}" ${dis}></label>
        <label class="f">Normal hours per day<input data-f="normal" type="number" step="0.5" value="${esc(d.normal)}" ${dis}></label>
        <label class="f">Working days per month<input data-f="days" type="number" step="1" value="${esc(d.days)}" ${dis}></label>
        <label class="f">Months<span class="hint">for the total</span><input data-f="months" type="number" min="1" step="1" value="${esc(d.months)}" ${dis}></label>
      </div></div>
      <div class="panel"><h2>Positions</h2>
        <p class="small muted">Costs are per staff. <b>Hire / hr</b> is what the supplying company charges per hour (× hours per day × working days); use <b>Salary / mo</b> instead for your own staff. The yellow column is the cost per staff per month. Leave <b>Selling rate</b> empty to use cost + margin, or type your own.</p>
        <div class="tablewrap"><table><thead><tr><th>#</th><th>Profession</th><th class="n">How many</th><th>Staff from</th>${EST_COST.map(([, l]) => `<th class="n">${l}</th>`).join('')}<th class="n" style="background:#FFF8E6">Cost / staff / mo</th><th>Quote</th><th class="n">Margin %</th><th class="n">Selling rate</th><th class="n">Selling / mo</th><th class="n">Profit / mo</th><th></th></tr></thead><tbody id="merows">${rows()}</tbody></table></div>
        ${locked ? '' : '<button type="button" class="btn sm" id="meadd">+ Add position</button>'}
        <div id="mesum" style="margin-top:12px">${sumHtml()}</div></div>
      <div class="panel"><label class="f full">Notes<textarea data-f="notes" rows="2" ${dis}>${esc(d.notes || '')}</textarea></label></div>
      ${locked ? '' : '<div class="formbar"><button class="btn primary" type="submit">Save estimation</button></div>'}</form>
      <datalist id="me-cust">${custs.map(v => `<option value="${esc(v)}">`).join('')}</datalist><datalist id="me-trades">${trades().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    bind();
  };
  const redraw = () => { const a = document.activeElement, k = a && a.dataset && a.dataset.p, i = a && a.closest && a.closest('tr[data-i]') ? a.closest('tr[data-i]').dataset.i : null;
    $('#merows', main).innerHTML = rows(); $('#mesum', main).innerHTML = sumHtml();
    if (k && i != null) { const el = $(`tr[data-i="${i}"] [data-p="${k}"]`, main); if (el) { el.focus(); if (el.setSelectionRange && el.type !== 'number') el.setSelectionRange(el.value.length, el.value.length); } } };
  const bind = () => {
    const form = $('#mef', main);
    form.addEventListener('change', async e => { const t = e.target; S.dirty = true;
      if (t.dataset.f) { d[t.dataset.f] = t.value; if (['normal', 'days', 'months'].includes(t.dataset.f)) redraw(); return; }
      const tr = t.closest('tr[data-i]'); if (!tr || !t.dataset.p) return; const p = d.positions[+tr.dataset.i];
      if (t.dataset.p === 'from' && t.value === '__sup') { const n = await askSupplier(); if (n) p.from = 'sup:' + n; redraw(); return; }
      if (t.dataset.p === 'sell') { p.sell = t.value; p.sellFixed = t.value !== ''; } else p[t.dataset.p] = t.value;
      redraw(); });
    const add = $('#meadd', main); if (add) add.onclick = () => { const last = d.positions[d.positions.length - 1]; d.positions.push({ ...blankPos(last ? last.from : S.co.key), accom: last ? last.accom : '', transport: last ? last.transport : '', food: last ? last.food : '', visa: last ? last.visa : '', margin: last ? last.margin : 20 }); redraw(); };
    $('#merows', main).onclick = e => { const b = e.target.closest('[data-pdel]'); if (b) { d.positions.splice(+b.dataset.pdel, 1); if (!d.positions.length) d.positions.push(blankPos()); redraw(); S.dirty = true; } };
    const ml = $('#melost', main); if (ml) ml.onclick = async () => { try { await saveDoc(x.id, { ...x.d, status: d.status === 'Lost' ? 'Estimated' : 'Lost' }, x.version); go(`${base()}/estimates?id=${x.id}`, true); } catch (er) { toast(errMsg(er), true); } };
    form.onsubmit = async e => {
      e.preventDefault(); if (locked) return;
      d.party = clean(d.party); d.positions = d.positions.filter(p => clean(p.trade));
      if (!d.party) return toast('Enter the customer.', true);
      if (!d.positions.length) { d.positions.push(blankPos()); redraw(); return toast('Add at least one position with a profession.', true); }
      const bad = d.positions.find(p => !(estPos(d, p).sell > 0)); if (bad) return toast(`Enter the cost or the selling rate for ${bad.trade}.`, true);
      if (live().some(y => y.d.type === 'estimate' && y.id !== (x && x.id) && keyOf(y.d.number) === keyOf(d.number))) return toast(`${d.number} is already used.`, true);
      const t = estTotals(d); Object.assign(d, { costMonth: t.cost, net: t.net, profit: t.profit });
      const nid = x ? x.id : 'es_' + newId(), now = new Date().toISOString();
      try { await saveDoc(nid, { ...d, updatedAt: now, updatedBy: S.user.email, ...(x ? {} : { createdAt: now, createdBy: S.user.email }) }, x ? x.version : null); S.dirty = false; toast(`${d.number} saved · profit AED ${fmt(t.profit)} per month`); go(`${base()}/estimates?id=${nid}`, true); }
      catch (er) { toast(errMsg(er), true); }
    };
  };
  draw();
  groupCos().then(list => { cos = [{ key: S.co.key, name: coName() }, ...list.filter(c => !c.s.accomOnly).map(c => ({ key: c.key, name: c.name }))]; if ($('#merows', main)) redraw(); }).catch(() => {});
}
/** manpower quotation lines from a manpower estimation: one staff line per person, decide later */
export function quoteFromHireEst(eid) {
  const ex = S.co.byId.get(eid); if (!ex || !isHireEst(ex.d)) return null; const e = ex.d, staff = [];
  for (const p of e.positions) { const c = estPos(e, p), hr = p.basis === 'month' ? (hrsMonth(e) ? c.sell / hrsMonth(e) : 0) : c.sell;
    for (let k = 0; k < c.n; k++) staff.push({ ...blankQ(p.from || S.co.key), trade: clean(p.trade), basis: p.basis, rate: String(c.sell), cost: String(p.basis === 'month' ? c.costMonth : (hrsMonth(e) ? +(c.costMonth / hrsMonth(e)).toFixed(4) : 0)), ot125: String(r2(hr * 1.25)), ot150: String(r2(hr * 1.5)) }); }
  return { party: e.party, project: e.project || '', normal: e.normal, days: e.days, staff, estimateId: eid, estimateNo: e.number };
}
