// HR core (manpower companies such as ARMSJOBS; switched on per company with the "hrcore" feature, off for everyone else).
// The employee master builds on the same employee rows ({ type: 'labourer' }) that punch and timesheets use, adding
// personal, employment, passport / visa / Emirates ID / labour card / insurance, deployment, payroll basics, assets
// and documents. The expiry page lists everything expired or expiring, and new joiners who have not reported in 7 days.
import { S, E, $, $$, esc, today, newId, toast, confirmBox, errMsg, coName, saveDoc, uploadAttachment, openAttachment } from './core.js';
import { go, base } from './ui.js';
import { icbCompanies } from './icb.js';
import { docReadButton } from './docreader.js';

const { clean, keyOf } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const days = d => d ? Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(today() + 'T00:00:00Z')) / 86400000) : null;
const emps = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'labourer');
const STATUS = ['Onboarding', 'Active', 'On leave', 'Exited', 'Absconded'];
const EXPIRIES = [['passportExpiry', 'Passport'], ['visaExpiry', 'Visa'], ['eidExpiry', 'Emirates ID'], ['labourCardExpiry', 'Labour card / work permit'], ['insuranceExpiry', 'Medical insurance'], ['medicalExpiry', 'Medical fitness'], ['wcExpiry', 'Workmen’s compensation'], ['contractEnd', 'Contract end']];
const badge = d => { const n = days(d); if (n == null) return ''; return n < 0 ? `<span class="badge red">expired ${-n} d</span>` : n <= 30 ? `<span class="badge red">${n} d</span>` : n <= 60 ? `<span class="badge amber">${n} d</span>` : ''; };
const statusOf = d => d.hrStatus || (d.active === false ? 'Exited' : 'Active');
const notReported = d => d.expectedJoining && !d.reportedDate && statusOf(d) === 'Onboarding' && days(d.expectedJoining) <= -7;
const nextEmpNo = () => { let n = 0; for (const x of emps()) { const m = /(\d+)$/.exec(x.d.empNo || ''); if (m) n = Math.max(n, +m[1]); } return `EMP-${String(n + 1).padStart(4, '0')}`; };

const SECTIONS = [
  ['Personal', [['empNo', 'Employee ID *'], ['name', 'Full name *', 'wide'], ['nationality', 'Nationality'], ['gender', 'Gender', '', ['', 'Male', 'Female']], ['dob', 'Date of birth', '', 'date'], ['marital', 'Marital status', '', ['', 'Single', 'Married', 'Other']],
    ['phone', 'Contact number'], ['email', 'Email'], ['address', 'Address in the UAE', 'wide'], ['emergencyName', 'Emergency contact name'], ['emergencyPhone', 'Emergency contact number']]],
  ['Employment', [['designation', 'Designation'], ['department', 'Department'], ['employmentType', 'Employment type', '', ['', 'Full time', 'Part time', 'Contract', 'Outsourced', 'Freelance']], ['visaSponsor', 'Visa sponsor'],
    ['expectedJoining', 'Expected joining date', '', 'date'], ['reportedDate', 'Reported to work on', '', 'date'], ['joiningDate', 'Joining date', '', 'date'], ['probationMonths', 'Probation (months)', '', 'number'],
    ['contractStart', 'Contract start', '', 'date'], ['contractEnd', 'Contract end', '', 'date'], ['hrStatus', 'Status', '', STATUS]]],
  ['Passport, visa and IDs', [['passportNo', 'Passport number'], ['passportIssue', 'Passport issue date', '', 'date'], ['passportExpiry', 'Passport expiry', '', 'date'], ['passportPlace', 'Passport place of issue'], ['birthPlace', 'Place of birth'], ['fatherName', 'Father’s name'], ['visaNo', 'Visa number / file no.'], ['uidNo', 'UID number'], ['visaIssue', 'Visa issue date', '', 'date'], ['visaExpiry', 'Visa expiry', '', 'date'],
    ['eidNo', 'Emirates ID number'], ['eidExpiry', 'Emirates ID expiry', '', 'date'], ['labourCardNo', 'Labour card number'], ['workPermitNo', 'Work permit number'], ['labourCardExpiry', 'Labour card / permit expiry', '', 'date']]],
  ['Medical and insurance', [['insuranceNo', 'Medical insurance number'], ['insuranceProvider', 'Insurance provider'], ['insuranceExpiry', 'Policy expiry', '', 'date'], ['medicalExpiry', 'Medical fitness expiry', '', 'date'], ['wcPolicy', 'Workmen’s compensation policy'], ['wcExpiry', 'Workmen’s compensation expiry', '', 'date']]],
  ['Home country', [['homeAddress', 'Address in home country', 'wide'], ['homeContactName', 'Home country contact name'], ['homeContactRelation', 'Relation'], ['homeContactPhone', 'Home country contact number'],
    ['homeIdType', 'Other ID (optional)', '', ['', 'Aadhaar', 'Driving licence', 'National ID', 'Voter ID', 'Other']], ['homeIdNo', 'ID number'], ['homeIdExpiry', 'ID expiry (if any)', '', 'date']]],
  ['Client deployment', [['client', 'Client'], ['project', 'Project'], ['siteLocation', 'Site location'], ['position', 'Position at site'], ['siteSupervisor', 'Supervisor'], ['deploymentDate', 'Deployment date', '', 'date'], ['deploymentEnd', 'Deployment end', '', 'date'],
    ['accommodation', 'Accommodation', '', ['', 'Required', 'Not required']], ['transport', 'Transport', '', ['', 'Required', 'Not required']]]],
  ['Payroll basics', [['basic', 'Basic salary (AED)', '', 'number'], ['housing', 'Housing allowance', '', 'number'], ['transportAllow', 'Transport allowance', '', 'number'], ['otherAllow', 'Other allowances', '', 'number'], ['otRate', 'Overtime rate / hour', '', 'number'],
    ['wpsBank', 'WPS bank / agent'], ['wpsRouting', 'Agent routing code (9 digits)'], ['iban', 'IBAN'], ['molPersonalNo', 'MOHRE personal no. (14 digits)'], ['openingLeave', 'Opening leave balance (days)', '', 'number']]],
];
/* documents read automatically: which button sits in which section, what each fills, and the label it is filed under.
   "always" fields take the value read; the others are filled only when still empty (e.g. the Emirates ID does not
   overwrite the name already read from the passport). */
const READERS = {
  'Passport, visa and IDs': [
    ['passport', '📄 Read passport copy (PDF, up to 3 pages)', 'Passport copy', ['name', 'passportNo', 'nationality', 'dob', 'gender', 'birthPlace', 'passportIssue', 'passportExpiry', 'passportPlace', 'fatherName'], { homeAddress: 'homeAddress' }],
    ['eid', '🪪 Read Emirates ID (front + back)', 'Emirates ID', ['eidNo', 'eidExpiry'], { name: 'name', nationality: 'nationality', dob: 'dob', gender: 'gender', occupation: 'designation' }],
    ['visa', '📄 Read visa', 'Visa copy', ['visaNo', 'uidNo', 'visaIssue', 'visaExpiry'], { profession: 'designation', sponsor: 'visaSponsor', passportNo: 'passportNo', name: 'name' }]],
  'Medical and insurance': [['insurance', '📄 Read insurance card', 'Insurance card', ['insuranceNo', 'insuranceProvider', 'insuranceExpiry'], {}]],
  'Home country': [['homeid', '📄 Read Aadhaar / driving licence (optional)', 'Home country ID', ['homeIdType', 'homeIdNo', 'homeIdExpiry'], { homeAddress: 'homeAddress' }]],
};
const DOC_TYPES = ['Passport copy', 'Visa copy', 'Emirates ID', 'Home country ID', 'Labour contract', 'Offer letter (signed)', 'Educational certificates', 'Driving licence', 'Medical fitness', 'Insurance card', 'Other'];

export function renderHrEmployees(main, query) {
  const id = query.get('id');
  if (id === 'new') return form(main, null);
  if (id) { const x = S.co.byId.get(id); if (x && x.d.type === 'labourer') return form(main, x); }
  const q = keyOf(query.get('q') || ''), fs = query.get('status') || 'current';
  let L = emps();
  if (fs === 'current') L = L.filter(x => !['Exited', 'Absconded'].includes(statusOf(x.d))); else if (fs !== 'all') L = L.filter(x => statusOf(x.d) === fs);
  if (q) L = L.filter(x => keyOf(`${x.d.name} ${x.d.empNo} ${x.d.nationality} ${x.d.designation} ${x.d.client} ${x.d.project} ${x.d.passportNo} ${x.d.eidNo}`).includes(q));
  L.sort((a, b) => String(a.d.empNo || '').localeCompare(String(b.d.empNo || ''), undefined, { numeric: true }));
  const cnt = s => emps().filter(x => statusOf(x.d) === s).length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Employees</h1><p>${esc(coName())} · employee master with documents and expiries</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/hr-expiry">⚠ Expiries and alerts</a><a class="btn primary" data-link href="${base()}/hr-employees?id=new">+ New employee</a></div></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">${[['current', 'Current'], ...STATUS.map(s => [s, s]), ['all', 'All']].map(([k, l]) => `<a class="btn sm ${fs === k ? 'primary' : ''}" data-link href="${base()}/hr-employees?status=${encodeURIComponent(k)}">${l}${STATUS.includes(k) ? ` (${cnt(k)})` : ''}</a>`).join('')}</div>
    <div class="row" style="margin-bottom:8px"><input id="hq" type="search" placeholder="Search name, ID, nationality, client, passport, Emirates ID" value="${esc(query.get('q') || '')}" style="min-width:320px"></div>
    <div class="tablewrap"><table><thead><tr><th>ID</th><th>Name</th><th>Designation</th><th>Nationality</th><th>Client / project</th><th>Visa</th><th>Emirates ID</th><th>Passport</th><th>Insurance</th><th>Status</th></tr></thead><tbody>
    ${L.map(x => { const d = x.d; return `<tr class="click" data-go="${base()}/hr-employees?id=${x.id}"><td>${esc(d.empNo || '')}</td><td><b>${esc(d.name || '')}</b>${notReported(d) ? ' <span class="badge red">not reported</span>' : ''}</td><td>${esc(d.designation || d.trade || '')}</td><td>${esc(d.nationality || '')}</td>
      <td class="small">${esc(d.client || '')}${d.project ? '<br>' + esc(d.project) : ''}</td><td class="nowrap small">${dmy(d.visaExpiry)} ${badge(d.visaExpiry)}</td><td class="nowrap small">${dmy(d.eidExpiry)} ${badge(d.eidExpiry)}</td><td class="nowrap small">${dmy(d.passportExpiry)} ${badge(d.passportExpiry)}</td><td class="nowrap small">${dmy(d.insuranceExpiry)} ${badge(d.insuranceExpiry)}</td><td>${esc(statusOf(d))}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">No employees.</td></tr>'}
    </tbody></table></div><p class="small muted">${L.length} shown. Employees here are the same as in punch and timesheets.</p>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  const hq = $('#hq', main); hq.onkeydown = e => { if (e.key === 'Enter') go(`${base()}/hr-employees?status=${fs}${hq.value.trim() ? '&q=' + encodeURIComponent(hq.value.trim()) : ''}`); };
}

function form(main, x) {
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'labourer', empNo: nextEmpNo(), hrStatus: 'Onboarding', active: true, assets: [], attachments: [] };
  const visaCos = icbCompanies().map(c => c.name);   // intercompany billing: visa sponsor chosen from the visa companies
  const fld = ([k, l, cls = '', t = 'text']) => k === 'visaSponsor' && visaCos.length
    ? `<label class="f ${cls}">${l}<select data-h="${k}"><option value="">${esc(coName())} (own visa)</option>${visaCos.map(o => `<option ${String(d[k] ?? '') === o ? 'selected' : ''} value="${esc(o)}">${esc(o)}</option>`).join('')}${d[k] && !visaCos.includes(d[k]) ? `<option selected value="${esc(d[k])}">${esc(d[k])}</option>` : ''}</select></label>`
    : Array.isArray(t)
    ? `<label class="f ${cls}">${l}<select data-h="${k}">${t.map(o => `<option ${String(d[k] ?? '') === o ? 'selected' : ''} value="${esc(o)}">${esc(o || 'Choose…')}</option>`).join('')}</select></label>`
    : `<label class="f ${cls}">${l}<input data-h="${k}" type="${t}" ${t === 'number' ? 'step="any"' : ''} value="${esc(d[k] ?? '')}"></label>`;
  const assets = d.assets || [];
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? esc(d.name || 'Employee') : 'New employee'}</h1><p>${esc(d.empNo || '')} · ${esc(statusOf(d))}</p></div>
    <div class="row"><a class="btn ghost" data-link href="${base()}/hr-employees">Back</a><button class="btn primary" id="hsave">Save employee</button></div></div>
    ${x ? '' : `<div class="note" style="margin-bottom:12px"><b>Start with the passport copy.</b> In "Passport, visa and IDs" below, press <b>Read passport copy</b> and choose the passport PDF (all pages in one file). The name, passport details, nationality, date of birth and home address fill in by themselves; then do the same for the Emirates ID, visa and insurance. Check every field before saving: the copies are attached to the employee when you save.</div>`}
    ${SECTIONS.map(([t, fs]) => `<section class="panel" style="padding:12px 14px;margin-bottom:12px"><h3 style="margin:0 0 8px">${t}</h3>${READERS[t] ? `<div class="row hread" data-sec="${esc(t)}" style="gap:6px;flex-wrap:wrap;margin-bottom:8px"></div>` : ''}<div class="grid">${fs.map(fld).join('')}</div>
      ${t === 'Passport, visa and IDs' ? `<p class="small" style="margin:6px 0 0">${EXPIRIES.filter(([k]) => d[k]).map(([k, l]) => `${l}: ${dmy(d[k])} ${badge(d[k])}`).join(' · ') || ''}</p>` : ''}</section>`).join('')}
    <section class="panel" style="padding:12px 14px;margin-bottom:12px"><h3 style="margin:0 0 8px">Assets and PPE issued</h3>
      <div class="tablewrap"><table><thead><tr><th>Item</th><th>Details / serial</th><th>Issued</th><th>Returned</th><th></th></tr></thead><tbody id="hassets">
      ${assets.map((a, i) => `<tr data-ai="${i}"><td><input data-a="item" value="${esc(a.item || '')}" list="hassetlist"></td><td><input data-a="ref" value="${esc(a.ref || '')}"></td><td><input type="date" data-a="issued" value="${esc(a.issued || '')}"></td><td><input type="date" data-a="returned" value="${esc(a.returned || '')}"></td><td><button class="btn sm" data-adel>✕</button></td></tr>`).join('')}</tbody></table></div>
      <datalist id="hassetlist">${['Uniform', 'Safety shoes', 'Helmet', 'Gloves', 'Reflective vest', 'Mobile phone', 'SIM card', 'Laptop', 'Vehicle', 'ID card'].map(v => `<option value="${v}">`).join('')}</datalist>
      <button class="btn sm" id="haadd" style="margin-top:6px">+ Add item</button></section>
    <section class="panel" style="padding:12px 14px;margin-bottom:12px"><h3 style="margin:0 0 8px">Documents</h3>
      <div id="hpend" class="small" style="margin-bottom:6px"></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${(d.attachments || []).map((a, i) => `<button class="btn sm" data-att="${i}">📎 ${esc(a.label ? a.label + ': ' : '')}${esc(a.name || 'file')}</button>`).join('') || '<span class="muted small">No documents yet.</span>'}</div>
      ${x ? `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px"><label class="f">Document<select id="hdt">${DOC_TYPES.map(t => `<option>${t}</option>`).join('')}</select></label><label class="btn">📎 Upload<input type="file" id="hdf" accept="image/*,application/pdf" hidden></label></div>` : '<p class="small muted">Save the employee first, then upload documents.</p>'}</section>
    <section class="panel" style="padding:12px 14px"><h3 style="margin:0 0 8px">Notes</h3><textarea data-h="hrNotes" rows="3" style="width:100%">${esc(d.hrNotes || '')}</textarea></section>`;
  // reading passport / Emirates ID / visa / insurance / home-country ID copies: fill the form, keep the file to attach on save
  const pending = [];
  const showPend = () => { const el = $('#hpend', main); if (el) el.innerHTML = pending.length ? `📎 To attach when you save: ${pending.map(p => `<b>${esc(p.label)}</b> (${esc(p.file.name)})`).join(', ')}` : ''; };
  const setH = (k, v, always) => { const el = $(`[data-h="${k}"]`, main); if (!el || v == null || String(v).trim() === '') return false;
    if (!always && String(el.value || '').trim()) return false;
    if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === v)) el.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(v)}</option>`);
    if (el.value === String(v)) return false; el.value = v; el.style.background = '#FFF8E6'; S.dirty = true; return true; };
  for (const box of $$('.hread', main)) for (const [kind, label, docLabel, always, extra] of READERS[box.dataset.sec]) box.appendChild(docReadButton(label, kind, (r, file) => {
    let n = 0; for (const k of always) if (setH(k, r[k], true)) n++;
    for (const [from, to] of Object.entries(extra)) if (setH(to, r[from], false)) n++;
    const i = pending.findIndex(p => p.label === docLabel); if (i >= 0) pending.splice(i, 1); pending.push({ label: docLabel, file }); showPend();
    toast(`${docLabel}: ${n} field${n === 1 ? '' : 's'} filled (yellow). Check them before saving.`);
  }));
  const tb = $('#hassets', main);
  const bindA = () => $$('[data-adel]', tb).forEach(b => b.onclick = () => { b.closest('tr').remove(); S.dirty = true; });
  bindA();
  $('#haadd', main).onclick = () => { tb.insertAdjacentHTML('beforeend', `<tr data-ai="n"><td><input data-a="item" list="hassetlist"></td><td><input data-a="ref"></td><td><input type="date" data-a="issued" value="${today()}"></td><td><input type="date" data-a="returned"></td><td><button class="btn sm" data-adel>✕</button></td></tr>`); bindA(); };
  main.addEventListener('input', () => { S.dirty = true; });
  $$('[data-att]', main).forEach(b => b.onclick = () => openAttachment(x.id, d.attachments[+b.dataset.att]));
  const df = $('#hdf', main); if (df) df.onchange = async () => {
    const f = df.files[0]; df.value = ''; if (!f) return; if (f.size > 8 * 1024 * 1024) return toast('The file is larger than 8 MB.', true);
    try { const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      const att = await uploadAttachment(x.id, { name: f.name, type: f.type || 'application/octet-stream', b64 }); att.label = $('#hdt', main).value;
      const cur = S.co.byId.get(x.id); await saveDoc(x.id, { ...cur.d, attachments: [...(cur.d.attachments || []), att] }, cur.version); toast('Document uploaded'); go(`${base()}/hr-employees?id=${x.id}`); }
    catch (er) { toast(errMsg(er), true); }
  };
  $('#hsave', main).onclick = async e => {
    const nd = { ...d };
    $$('[data-h]', main).forEach(i => { const v = i.type === 'number' ? (i.value === '' ? '' : +i.value) : clean(i.value); nd[i.dataset.h] = i.tagName === 'TEXTAREA' ? String(i.value || '').trim() : v; });
    nd.assets = $$('tr[data-ai]', tb).map(tr => Object.fromEntries($$('[data-a]', tr).map(i => [i.dataset.a, clean(i.value)]))).filter(a => a.item);
    if (!nd.name) return toast('Enter the full name.', true);
    if (!nd.empNo) return toast('Enter the employee ID.', true);
    if (emps().some(o => o.id !== (x && x.id) && keyOf(o.d.empNo) === keyOf(nd.empNo))) return toast(`Employee ID ${nd.empNo} is already used.`, true);
    if (nd.eidNo && !/^784-?\d{4}-?\d{7}-?\d$/.test(nd.eidNo) && !(await confirmBox('The Emirates ID number does not look like 784-YYYY-NNNNNNN-N. Save anyway?', 'Save'))) return;
    if (!x && !pending.some(p => p.label === 'Passport copy') && !(await confirmBox('No passport copy is attached. Every new employee should have the passport copy (all pages in one PDF). Save without it?', 'Save without'))) return;
    nd.active = !['Exited', 'Absconded'].includes(nd.hrStatus);
    if (nd.hrStatus === 'Active' && !nd.reportedDate && nd.joiningDate) nd.reportedDate = nd.joiningDate;
    e.target.disabled = true;
    try { const id = x ? x.id : 'lb_' + newId();
      for (const p of pending) {   // the copies that were read go with the employee
        if (p.file.size > 8 * 1024 * 1024) { toast(`${p.label} is larger than 8 MB and was not attached.`, true); continue; }
        const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(p.file); });
        const att = await uploadAttachment(id, { name: p.file.name, type: p.file.type || 'application/octet-stream', b64 }); att.label = p.label;
        nd.attachments = [...(nd.attachments || []), att];
      }
      await saveDoc(id, nd, x ? x.version : null); S.dirty = false; toast(pending.length ? `Employee saved with ${pending.length} document${pending.length > 1 ? 's' : ''}` : 'Employee saved'); go(`${base()}/hr-employees?id=${id}`); }
    catch (er) { toast(errMsg(er), true); e.target.disabled = false; }
  };
}

export function renderHrExpiry(main, query) {
  const within = Math.max(7, +(query.get('days') || 60)), rows = [];
  for (const x of emps()) { if (['Exited', 'Absconded'].includes(statusOf(x.d))) continue;
    for (const [k, l] of EXPIRIES) { const n = days(x.d[k]); if (n != null && n <= within) rows.push({ x, k, l, n }); } }
  rows.sort((a, b) => a.n - b.n);
  const late = emps().filter(x => notReported(x.d));
  const probation = emps().filter(x => x.d.joiningDate && num(x.d.probationMonths) > 0 && statusOf(x.d) === 'Active').map(x => { const j = new Date(x.d.joiningDate + 'T00:00:00Z'); j.setUTCMonth(j.getUTCMonth() + num(x.d.probationMonths)); return { x, end: j.toISOString().slice(0, 10) }; }).filter(p => { const n = days(p.end); return n >= 0 && n <= 30; });
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Expiries and alerts</h1><p>${esc(coName())} · documents expired or expiring within ${within} days, new joiners not reported, probation ending</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/hr-employees">Employees</a></div></div>
    <div class="period"><label class="f">Show expiries within<select id="hxd">${[30, 60, 90, 180].map(v => `<option value="${v}" ${v === within ? 'selected' : ''}>${v} days</option>`).join('')}</select></label></div>
    <div class="figs"><div class="fig"><div class="v neg">${rows.filter(r => r.n < 0).length}</div><div class="l">Expired</div></div><div class="fig"><div class="v">${rows.filter(r => r.n >= 0 && r.n <= 30).length}</div><div class="l">Within 30 days</div></div>
      <div class="fig"><div class="v ${late.length ? 'neg' : ''}">${late.length}</div><div class="l">Not reported (7+ days)</div></div><div class="fig"><div class="v">${probation.length}</div><div class="l">Probation ending (30 days)</div></div></div>
    ${late.length ? `<h2>⚠ New joiners not reported to work</h2><div class="note warn">These employees were expected to join more than 7 days ago and have not reported. Follow up, or update their status.</div>
      <div class="tablewrap"><table><thead><tr><th>ID</th><th>Name</th><th>Expected joining</th><th>Days late</th><th>Phone</th></tr></thead><tbody>${late.map(x => `<tr class="click" data-go="${base()}/hr-employees?id=${x.id}"><td>${esc(x.d.empNo || '')}</td><td>${esc(x.d.name)}</td><td>${dmy(x.d.expectedJoining)}</td><td class="n neg">${-days(x.d.expectedJoining)}</td><td>${esc(x.d.phone || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2>Document expiries</h2><div class="tablewrap"><table><thead><tr><th>ID</th><th>Name</th><th>Document</th><th>Expiry</th><th>Status</th><th>Client / project</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="click" data-go="${base()}/hr-employees?id=${r.x.id}"><td>${esc(r.x.d.empNo || '')}</td><td>${esc(r.x.d.name)}</td><td>${esc(r.l)}</td><td class="nowrap">${dmy(r.x.d[r.k])}</td><td>${badge(r.x.d[r.k]) || `<span class="small">${r.n} d</span>`}</td><td class="small">${esc(r.x.d.client || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing expiring in this period.</td></tr>'}</tbody></table></div>
    ${probation.length ? `<h2>Probation ending</h2><div class="tablewrap"><table><thead><tr><th>ID</th><th>Name</th><th>Joined</th><th>Probation ends</th></tr></thead><tbody>${probation.map(p => `<tr class="click" data-go="${base()}/hr-employees?id=${p.x.id}"><td>${esc(p.x.d.empNo || '')}</td><td>${esc(p.x.d.name)}</td><td>${dmy(p.x.d.joiningDate)}</td><td>${dmy(p.end)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  $('#hxd', main).onchange = e => go(`${base()}/hr-expiry?days=${e.target.value}`);
}
const num = v => +v || 0;
