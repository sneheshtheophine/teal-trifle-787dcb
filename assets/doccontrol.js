// Basix Document controller: licences, IDs, visas, vehicle papers and certificates with expiry reminders.
// Stored as docs rows with data.type = 'document' in each company's data path (same security rules as entries).
import { S, sb, E, $, $$, esc, fdate, today, newId, toast, confirmBox, errMsg, modal, download,
  saveDoc, patchDoc, uploadAttachment, openAttachment, fileToB64, coName, st } from './core.js';
import { go, base, tableCsv } from './ui.js';
import { fileToImages, FRIENDLY } from './billreader.js';
import { vansOf, vehicleDocsTable } from './vans.js';

export const DEFAULT_REMIND = 5;
export const DOC_TYPES = ['Trade licence', 'VAT registration certificate', 'Corporate tax registration', 'Emirates ID', 'Passport', 'Residence visa',
  'Labour card / work permit', 'Tenancy contract (Ejari)', 'Vehicle registration (Mulkiya)', 'Driving licence', 'Vehicle insurance', 'Insurance policy',
  'Civil defence certificate', 'Chamber of commerce certificate', 'Establishment card', 'Bank guarantee', 'Other'];

const dayNum = iso => Math.floor(Date.parse(iso + 'T00:00:00Z') / 864e5);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** {k: expired|due|valid|none, days, label} */
export function docState(d, t = today()) {
  if (!d.expiryDate) return { k: 'none', days: null, label: 'No expiry date' };
  const days = dayNum(d.expiryDate) - dayNum(t);
  const remind = d.remindDays === '' || d.remindDays == null ? DEFAULT_REMIND : E.num(d.remindDays);
  if (days < 0) return { k: 'expired', days, label: `Expired ${plural(-days, 'day')} ago. Update now` };
  if (days === 0) return { k: 'due', days, label: 'Expires today. Update now' };
  if (days <= remind) return { k: 'due', days, label: `Expires in ${plural(days, 'day')}` };
  return { k: 'valid', days, label: `Valid, ${plural(days, 'day')} left` };
}
const BADGE = { expired: 'red', due: 'amber', valid: 'green', none: '' };
const ORDER = { expired: 0, due: 1, valid: 2, none: 3 };
export const sortDocs = list => list.sort((a, b) => {
  const sa = docState(a.d), sb2 = docState(b.d);
  return ORDER[sa.k] - ORDER[sb2.k] || (sa.days ?? 1e9) - (sb2.days ?? 1e9) || String(a.d.docType).localeCompare(String(b.d.docType));
});
export const companyDocs = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'document');
export const alertsOf = list => list.filter(x => ['expired', 'due'].includes(docState(x.d).k));
/* who changed a document: Basix (firm staff, document controller) or the client; shown on both sides */
const sideNow = () => (S.admin || S.docCtl) ? 'basix' : 'client';
const SIDE = { basix: 'Basix', client: 'Client' };
export const withLog = (d, action) => ({ ...d, log: [...(d.log || []), { at: new Date().toISOString(), by: S.user.email, side: sideNow(), action }].slice(-50) });
const lastLog = d => (d.log || [])[(d.log || []).length - 1];
const dt = iso => iso ? fdate(iso.slice(0, 10)) + ' ' + new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const sideBadge = side => `<span class="badge ${side === 'client' ? 'amber' : 'green'}">${SIDE[side] || 'Basix'}</span>`;
const lastCell = d => { const l = lastLog(d); return l ? `${sideBadge(l.side)} <span class="small muted">${esc(l.action)} · ${fdate(l.at.slice(0, 10))}</span>` : '<span class="small muted">-</span>'; };
/** latest changes across documents: [{x, l}] newest first */
function recentOf(list, n) {
  return list.flatMap(x => (x.d.log || []).map(l => ({ x, l }))).sort((a, b) => b.l.at.localeCompare(a.l.at)).slice(0, n);
}
const recentTable = (rows, withCompany) => rows.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>By</th>${withCompany ? '<th>Company</th>' : ''}<th>Document</th><th>What</th></tr></thead><tbody>
  ${rows.map(({ x, l }) => `<tr ${x.d.deleted === true ? '' : withCompany ? `class="click" data-go="/r/${x.key}/documents?open=${x.id}"` : `class="click" data-id="${x.id}"`}><td class="small">${dt(l.at)}</td><td>${sideBadge(l.side)} <span class="small muted">${esc(l.by || '')}</span></td>${withCompany ? `<td>${esc(x.coName)}</td>` : ''}<td>${esc(docTitle(x.d))}${x.d.deleted === true ? ' <span class="badge red">Deleted</span>' : ''}</td><td>${esc(l.action)}</td></tr>`).join('')}</tbody></table></div>`
  : '<p class="small muted">No changes recorded yet. From now on every upload, edit, renewal and deletion by Basix or the client shows here.</p>';

export const docTitle = d => [d.docType === 'Other' ? (d.otherType || 'Document') : d.docType, d.holder].filter(Boolean).join(' | ');

/** Banner used on the company overview and the All companies page. */
export function alertBanner(list, href, withCompany) {
  const a = sortDocs(alertsOf(list)); if (!a.length) return '';
  const exp = a.filter(x => docState(x.d).k === 'expired').length, due = a.length - exp;
  return `<div class="note ${exp ? 'err' : 'warn'}"><b>${exp ? plural(exp, 'document') + ' expired' : ''}${exp && due ? ', ' : ''}${due ? plural(due, 'document') + ' expiring soon' : ''}.</b>
    ${a.slice(0, 5).map(x => `${withCompany ? esc(x.coName) + ': ' : ''}${esc(docTitle(x.d))} <span class="badge ${BADGE[docState(x.d).k]}">${esc(docState(x.d).label)}</span>`).join('<br>')}
    ${a.length > 5 ? `<br>and ${a.length - 5} more.` : ''}<br><a data-link href="${href}">Open Document controller</a></div>`;
}

/** Daily pop-up reminder (once per day per login and scope). */
export function remindOnce(list, scope, href, withCompany) {
  const a = sortDocs(alertsOf(list)); if (!a.length) return;
  const key = `ezb.docremind.${S.user.id}.${scope}.${today()}`;
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (_) { /* ignore */ }
  const m = modal(`<h2>Document reminder</h2><p>These documents need updating:</p>
    <div class="tablewrap"><table><tbody>${a.slice(0, 12).map(x => { const s = docState(x.d); return `<tr><td>${withCompany ? `<b>${esc(x.coName)}</b><br>` : ''}${esc(docTitle(x.d))}${x.d.number ? `<br><span class="muted small">No. ${esc(x.d.number)}</span>` : ''}</td><td>${fdate(x.d.expiryDate)}</td><td><span class="badge ${BADGE[s.k]}">${esc(s.label)}</span></td></tr>`; }).join('')}</tbody></table></div>
    ${a.length > 12 ? `<p class="muted small">and ${a.length - 12} more.</p>` : ''}
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Remind me tomorrow</button><button class="btn primary" id="rgo">Update documents</button></div>`, { wide: true });
  $('#rgo', m.el).onclick = () => { m.close(); go(href); };
}

/* ====================== company page ====================== */
let filter = 'all', vanF = '';
export function renderDocuments(main, query) {
  if (query && query.has('van')) vanF = query.get('van') || '';
  const all = sortDocs(companyDocs()), b = base(), list = vanF ? all.filter(x => x.d.van === vanF) : all;
  const n = k => list.filter(x => docState(x.d).k === k).length;
  const shown = list.filter(x => filter === 'all' || docState(x.d).k === filter || (filter === 'alert' && ['expired', 'due'].includes(docState(x.d).k)));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Documents</h1><p>${esc(coName())}: licences, IDs, visas, vehicle papers and certificates. A warning starts ${DEFAULT_REMIND} days before expiry and continues every day after expiry until renewed.</p></div>
    <div class="row">${S.co.driver ? '' : '<button class="btn primary" id="bulk">Upload documents</button><button class="btn" id="nd">Add document</button>'}<button class="btn" onclick="window.print()">Print</button>${S.co.driver ? `<a class="btn primary" data-link href="${b}/pos">Back to POS</a>` : ''}</div></div>
  <div class="figs">
    <div class="fig"><div class="v ${n('expired') ? 'neg' : ''}">${n('expired')}</div><div class="l">Expired</div></div>
    <div class="fig"><div class="v">${n('due')}</div><div class="l">Expiring soon</div></div>
    <div class="fig"><div class="v">${n('valid')}</div><div class="l">Valid</div></div>
    <div class="fig"><div class="v">${list.length}</div><div class="l">All documents</div></div></div>
  ${!S.co.driver && !vanF ? companyFile(all) : ''}
  ${st().vanMode && !S.co.driver && !vanF ? vehicleDocsTable(all, docState) : ''}
  ${!S.co.driver && !vanF ? '<h2 style="margin-top:18px">All documents</h2>' : ''}
  ${vanF ? `<div class="note">Showing van <b>${esc(vanF)}</b> only. <a href="#" id="allvans">Show all documents</a></div>` : ''}
  <div class="row noprint" style="margin-bottom:10px">${[['all', 'All'], ['alert', 'Needs action'], ['expired', 'Expired'], ['due', 'Expiring soon'], ['valid', 'Valid']].map(([k, l]) => `<button class="btn sm ${filter === k ? 'primary' : ''}" data-flt="${k}">${l}</button>`).join('')}</div>
  <div class="tablewrap"><table><thead><tr><th>Document</th>${st().vanMode ? '<th>Van</th>' : ''}<th>Holder</th><th>Number</th><th>Issued</th><th>Expiry</th><th>Status</th><th>Copy</th><th>Last update</th></tr></thead><tbody>
  ${shown.map(x => { const s = docState(x.d); return `<tr class="click" data-id="${x.id}"><td>${esc(x.d.docType === 'Other' ? x.d.otherType || 'Other' : x.d.docType)}</td>${st().vanMode ? `<td>${esc(x.d.van || '')}</td>` : ''}<td>${esc(x.d.holder || '')}</td><td>${esc(x.d.number || '')}</td><td>${fdate(x.d.issueDate)}</td><td>${fdate(x.d.expiryDate)}</td><td><span class="badge ${BADGE[s.k]}">${esc(s.label)}</span></td><td>${(x.d.attachments || []).length ? '📎' : ''}</td><td>${lastCell(x.d)}</td></tr>`; }).join('') || `<tr><td colspan="8" class="muted">${list.length ? 'Nothing in this filter.' : 'No documents yet. Press “Add document” and enter the trade licence first.'}</td></tr>`}
  </tbody></table></div>
  ${S.co.driver ? '' : `<h2 style="margin-top:18px">Recent updates</h2><p class="small muted">Every change by Basix or by ${esc(coName())}, newest first. Both sides see the same list.</p>${recentTable(recentOf(S.co.docs.filter(x => x.d && x.d.type === 'document'), 15), false)}`}`;
  const nd = $('#nd', main); if (nd) nd.onclick = () => docDialog(main, null);
  const bu = $('#bulk', main); if (bu) bu.onclick = () => bulkUpload(main);
  $$('[data-slot]', main).forEach(c => c.onclick = () => { const x = c.dataset.id && S.co.byId.get(c.dataset.id); x ? docDialog(main, x) : docDialog(main, null, { docType: c.dataset.slot }); });
  $$('[data-doc]', main).forEach(c => c.onclick = e => { e.stopPropagation(); const x = S.co.byId.get(c.dataset.doc); if (x) docDialog(main, x); });
  const av = $('#allvans', main); if (av) av.onclick = e => { e.preventDefault(); vanF = ''; history.replaceState({}, '', b + '/documents'); renderDocuments(main); };
  $$('[data-flt]', main).forEach(bt => bt.onclick = () => { filter = bt.dataset.flt; renderDocuments(main, new URLSearchParams()); });
  $$('tr[data-id]', main).forEach(tr => tr.onclick = () => { const x = S.co.byId.get(tr.dataset.id);
    if (!S.co.driver) return docDialog(main, x);
    const a = (x.d.attachments || [])[0]; if (a) openAttachment(x.id, a); else toast('No copy attached. Ask the office to attach it.', true); });
  if (query && query.get('new')) { history.replaceState({}, '', b + '/documents'); docDialog(main, null); }
  if (query && query.get('open')) { const x = S.co.byId.get(query.get('open')); history.replaceState({}, '', b + '/documents'); if (x) docDialog(main, x); }
}

/* ---------- one page per company: fixed places for the company's papers, then people and vehicles ---------- */
export const COMPANY_SLOTS = ['Trade licence', 'VAT registration certificate', 'Corporate tax registration', 'Tenancy contract (Ejari)', 'Establishment card', 'Chamber of commerce certificate', 'Civil defence certificate'];
const PERSON_TYPES = ['Emirates ID', 'Passport', 'Residence visa', 'Labour card / work permit', 'Driving licence'];
const VEHICLE_TYPES = ['Vehicle registration (Mulkiya)', 'Vehicle insurance'];
const latestOf = list => list.slice().sort((a, b) => (b.d.expiryDate || b.d.issueDate || '').localeCompare(a.d.expiryDate || a.d.issueDate || ''))[0];
const typeName = d => d.docType === 'Other' ? (d.otherType || 'Other') : d.docType;
function slotCard(t, x) {
  if (!x) return `<div class="card dcard click" data-slot="${esc(t)}"><b>${esc(t)}</b><div class="small muted">Not uploaded</div><span class="badge">Missing</span></div>`;
  const s = docState(x.d);
  return `<div class="card dcard click" data-slot="${esc(t)}" data-id="${x.id}"><b>${esc(t)}</b><div class="small">${esc(x.d.number || '')}${x.d.authority ? ' · ' + esc(x.d.authority) : ''}</div>
    <div class="small muted">${x.d.expiryDate ? 'Expiry ' + fdate(x.d.expiryDate) : 'No expiry date'}${(x.d.attachments || []).length ? ' · 📎 copy' : ''}</div><span class="badge ${BADGE[s.k]}">${esc(s.label)}</span>${lastLog(x.d) ? `<div class="small muted" style="margin-top:4px">Updated by ${SIDE[lastLog(x.d).side] || 'Basix'} · ${fdate(lastLog(x.d).at.slice(0, 10))}</div>` : ''}</div>`;
}
function groupCards(list) {
  const by = new Map();
  for (const x of list) { const k = E.keyOf(x.d.holder) || '-'; if (!by.has(k)) by.set(k, { name: x.d.holder || 'No name', docs: [] }); by.get(k).docs.push(x); }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name)).map(g => `<div class="card dcard"><b>${esc(g.name)}</b>${g.docs.map(x => { const s = docState(x.d);
    return `<div class="click small" data-doc="${x.id}" style="margin-top:6px">${esc(typeName(x.d))} <span class="muted">${esc(x.d.number || '')}</span><br><span class="badge ${BADGE[s.k]}">${esc(s.label)}</span></div>`; }).join('')}</div>`).join('');
}
function companyFile(all) {
  const of = t => latestOf(all.filter(x => x.d.docType === t));
  const people = all.filter(x => PERSON_TYPES.includes(x.d.docType)), veh = all.filter(x => VEHICLE_TYPES.includes(x.d.docType));
  return `<div class="dgrid">${COMPANY_SLOTS.map(t => slotCard(t, of(t))).join('')}</div>
    <h2 style="margin-top:16px">People</h2>${people.length ? `<div class="dgrid">${groupCards(people)}</div>` : '<p class="small muted">No Emirates IDs, passports or visas yet. Upload them with <b>Upload documents</b>.</p>'}
    ${st().vanMode ? '' : `<h2 style="margin-top:16px">Vehicles</h2>${veh.length ? `<div class="dgrid">${groupCards(veh)}</div>` : '<p class="small muted">No vehicle papers yet.</p>'}`}`;
}

/** where a read document goes: renew or update an existing one, or a new document */
const digits = v => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
function placeOf(r) {
  const live = companyDocs();
  let x = null;
  if (COMPANY_SLOTS.includes(r.docType)) x = latestOf(live.filter(y => y.d.docType === r.docType));
  else {
    const n = digits(r.number);
    x = (n && live.find(y => y.d.docType === r.docType && digits(y.d.number) === n))
      || ((PERSON_TYPES.includes(r.docType) || VEHICLE_TYPES.includes(r.docType)) && E.keyOf(r.holder) && latestOf(live.filter(y => y.d.docType === r.docType && E.keyOf(y.d.holder) === E.keyOf(r.holder))))
      || null;
  }
  if (!x) return { action: 'new', x: null };
  if (digits(x.d.number) && digits(x.d.number) === digits(r.number) && (r.expiryDate || '') <= (x.d.expiryDate || '')) return { action: 'update', x };
  if ((r.expiryDate || '') > (x.d.expiryDate || '') || (digits(r.number) && digits(r.number) !== digits(x.d.number))) return { action: 'renew', x };
  return { action: 'update', x };
}
const ACTION = { new: 'New document', renew: 'Renewal (old one kept in history)', update: 'Adds the copy and fills blanks' };

function bulkUpload(main) {
  const rows = [];   // {file, att, r, place, on, status}
  const m = modal('', { wide: true, cls: 'xwide' });
  const draw = () => {
    const busy = rows.some(x => x.status === 'reading');
    m.el.innerHTML = `<h2>Upload documents</h2>
      <label class="dropzone" for="bfiles" id="bdrop"><b>Choose files</b> or drop them here: trade licence, VAT and corporate tax certificates, tenancy contract, Emirates IDs, passports, visas, vehicle papers. Several at once.</label>
      <input id="bfiles" type="file" multiple accept="image/*,application/pdf" class="hidden">
      ${rows.length ? `<div class="tablewrap" style="margin-top:12px"><table><thead><tr><th></th><th>File</th><th>Document</th><th>Holder</th><th>Number</th><th>Issued by</th><th>Issue</th><th>Expiry</th><th>Goes to</th></tr></thead><tbody>
      ${rows.map((x, i) => x.status === 'reading' ? `<tr><td></td><td>${esc(x.file.name)}</td><td colspan="7" class="muted">Reading…</td></tr>`
        : x.status === 'error' ? `<tr><td></td><td>${esc(x.file.name)}</td><td colspan="7" class="neg">${esc(x.err)}</td></tr>`
        : `<tr><td><input type="checkbox" data-on="${i}" ${x.on ? 'checked' : ''}></td><td class="small">${esc(x.file.name)}</td>
          <td><select data-i="${i}" data-f="docType">${DOC_TYPES.map(t => `<option ${x.r.docType === t ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
          <td><input data-i="${i}" data-f="holder" value="${esc(x.r.holder)}"></td><td><input data-i="${i}" data-f="number" value="${esc(x.r.number)}" style="max-width:150px"></td>
          <td><input data-i="${i}" data-f="authority" value="${esc(x.r.authority)}" style="max-width:150px"></td>
          <td><input type="date" data-i="${i}" data-f="issueDate" value="${esc(x.r.issueDate)}"></td><td><input type="date" data-i="${i}" data-f="expiryDate" value="${esc(x.r.expiryDate)}"></td>
          <td class="small">${esc(ACTION[x.place.action])}${x.place.x ? `<div class="muted">${esc(docTitle(x.place.x.d))}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
      <div class="row" style="margin-top:14px"><span class="small muted grow">${busy ? 'Reading the documents…' : rows.length ? 'Check what was read, change anything wrong, untick a file to skip it.' : ''}</span>
        <button class="btn" data-close>Cancel</button><button class="btn primary" id="bsave" ${busy || !rows.some(x => x.on && x.status === 'ok') ? 'disabled' : ''}>Save all (${rows.filter(x => x.on && x.status === 'ok').length})</button></div>`;
    const add = async list => {
      for (const file of list) {
        const x = { file, status: 'reading', on: true }; rows.push(x); draw();
        try {
          x.att = await toAttachment(file);
          const r = await readDocFields(file);
          x.r = { docType: r.docType || 'Other', otherType: r.otherType || '', holder: r.holder || coName(), number: r.number, authority: r.authority, issueDate: r.issueDate, expiryDate: r.expiryDate };
          x.place = placeOf(x.r); x.status = 'ok';
        } catch (er) { x.status = 'error'; x.err = errMsg(er); x.on = false; }
        draw();
      }
    };
    $('#bfiles', m.el).onchange = e => add([...e.target.files]);
    const dz = $('#bdrop', m.el);
    dz.ondragover = e => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = e => { e.preventDefault(); dz.classList.remove('over'); add([...e.dataTransfer.files]); };
    $$('[data-on]', m.el).forEach(c => c.onchange = () => { rows[+c.dataset.on].on = c.checked; draw(); });
    $$('[data-f]', m.el).forEach(inp => inp.onchange = () => { const x = rows[+inp.dataset.i]; x.r[inp.dataset.f] = inp.value.trim(); x.place = placeOf(x.r); draw(); });
    const sv = $('#bsave', m.el);
    if (sv) sv.onclick = async () => {
      sv.disabled = true; let n = 0;
      try {
        for (const x of rows.filter(y => y.on && y.status === 'ok')) {
          const r = x.r, place = placeOf(r), cur = place.x && S.co.byId.get(place.x.id);
          const fields = { docType: r.docType, otherType: r.docType === 'Other' ? r.otherType : '', holder: r.holder, number: r.number, authority: r.authority, issueDate: r.issueDate, expiryDate: r.expiryDate };
          if (!cur) {
            const id = 'dc_' + newId(), att = await uploadAttachment(id, x.att);
            await saveDoc(id, withLog({ type: 'document', van: '', ...fields, remindDays: DEFAULT_REMIND, notes: '', attachments: [att], history: [] }, `Uploaded (${x.file.name})`), null);
          } else {
            const d = JSON.parse(JSON.stringify(cur.d)), att = await uploadAttachment(cur.id, x.att);
            if (place.action === 'renew') {
              d.history = [...(d.history || []), { number: d.number, issueDate: d.issueDate, expiryDate: d.expiryDate, attachments: d.attachments || [], renewedAt: new Date().toISOString(), by: S.user.email }];
              Object.assign(d, fields); d.attachments = [att];
            } else { for (const [k, v] of Object.entries(fields)) if (v && !d[k]) d[k] = v; d.attachments = [...(d.attachments || []), att]; }
            await saveDoc(cur.id, withLog(d, place.action === 'renew' ? `Renewed by upload (${x.file.name})` : `Copy uploaded (${x.file.name})`), cur.version);
          }
          n++;
        }
        m.close(); toast(`${n} document${n === 1 ? '' : 's'} saved with their copies`); renderDocuments(main);
      } catch (er) { toast(errMsg(er) + (n ? ` (${n} saved before this)` : ''), true); renderDocuments(main); m.close(); }
    };
  };
  draw();
}

/* read an attached licence, ID, visa or certificate and fill the form (same AI reader as bills) */
const docPrompt = () => `You read an official document from the UAE or elsewhere: trade licence, VAT or corporate tax certificate, Emirates ID, passport, residence visa, labour card, tenancy contract (Ejari), vehicle registration (Mulkiya), driving licence, insurance policy, civil defence or chamber certificate, establishment card, bank guarantee, or similar.
Reply with ONLY this JSON object:
{"docType": "", "otherType": "", "holder": "", "number": "", "authority": "", "issueDate": "", "expiryDate": ""}
- docType: exactly one of ${JSON.stringify(DOC_TYPES)}; if none fits use "Other" and put the document's name in otherType.
- holder: the company, person or vehicle plate the document belongs to, as printed (for a vehicle: the plate number).
- number: the licence, ID, passport, policy, permit or certificate number.
- authority: who issued it (for example Ajman DED, ICP, Dubai Police, the insurance company).
- issueDate and expiryDate as YYYY-MM-DD. Dates printed as DD/MM/YYYY are day first. Use "" for anything not on the document. Never guess.`;
async function readDocFields(file) {
  const images = await fileToImages(file);
  if (!images.length) throw new Error('This file could not be read.');
  const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt: docPrompt(), images: images.slice(0, 3).map(i => ({ type: i.type, b64: i.b64 })) } });
  if (error) { let code = ''; try { code = (await error.context.json()).error || ''; } catch (_) { /* ignore */ } throw new Error(FRIENDLY[code] || 'The document reader could not be reached. Fill in the fields by hand.'); }
  const r = (data && data.result) || {};
  const iso = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
  return { docType: DOC_TYPES.includes(r.docType) ? r.docType : (r.docType ? 'Other' : ''), otherType: String(r.otherType || (DOC_TYPES.includes(r.docType) ? '' : r.docType || '')).trim(),
    holder: String(r.holder || '').trim(), number: String(r.number || '').trim(), authority: String(r.authority || '').trim(), issueDate: iso(r.issueDate), expiryDate: iso(r.expiryDate) };
}

/** a saved attachment as a File, to read it again */
async function attachmentFile(docId, att) {
  const ids = Array.from({ length: att.chunks || 1 }, (_, i) => `${att.id}-${i}`);
  const { data, error } = await sb.from('files').select('id,data').eq('register_key', S.co.key).eq('path', `data/users/${S.co.cid}/${docId}/files`).in('id', ids);
  if (error) throw error;
  const b64 = ids.map(i => ((data || []).find(r => r.id === i) || { data: { d: '' } }).data.d).join('');
  if (!b64) throw new Error('The saved copy could not be opened.');
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], att.name || 'document', { type: att.type || 'image/jpeg' });
}

async function toAttachment(file) {
  const isPdf = /pdf/i.test(file.type) || /\.pdf$/i.test(file.name);
  if (isPdf) { if (file.size > 6e6) throw new Error('That PDF is over 6 MB. Save a smaller copy and try again.'); return { name: file.name, type: 'application/pdf', b64: await fileToB64(file) }; }
  const [img] = await fileToImages(file); return { name: (file.name || 'document').replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', b64: img.b64 };
}

function docDialog(main, x, preset = {}) {
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'document', van: vanF || '', docType: preset.docType || (vanF ? 'Vehicle registration (Mulkiya)' : 'Trade licence'), otherType: '', holder: preset.holder || coName(), number: '', authority: '', issueDate: '', expiryDate: '', remindDays: DEFAULT_REMIND, notes: '', attachments: [], history: [] };
  const id = x ? x.id : 'dc_' + newId(); let pending = [], files = [], renewing = false, readNote = '';
  const s0 = x ? docState(d) : null;
  const html = () => `<h2>${x ? esc(docTitle(d)) : 'Add document'}</h2>
    ${s0 && s0.k !== 'valid' && s0.k !== 'none' ? `<div class="note ${s0.k === 'expired' ? 'err' : 'warn'}">${esc(s0.label)}. Press <b>Renew</b> when the new copy arrives.</div>` : ''}
    <div class="grid">
      <label class="f wide">Document<select data-k="docType">${DOC_TYPES.map(t => `<option ${d.docType === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="f" style="align-self:end"><span class="hint">copy of the document</span><div class="row" style="gap:6px;flex-wrap:wrap">
        <label class="btn" for="dfile2">📎 Attach</label><input id="dfile2" type="file" accept="image/*,application/pdf" class="hidden">
        <button type="button" class="btn primary" id="dread" ${files.length || (d.attachments || []).length ? '' : 'disabled title="Attach a copy first"'}>Read and fill</button></div></div>
      <label class="f wide ${d.docType === 'Other' ? '' : 'hidden'}" id="otw">Name of document<input data-k="otherType" value="${esc(d.otherType || '')}"></label>
      ${st().vanMode ? `<label class="f">Van<span class="hint">driver of this van can view it</span><select data-k="van"><option value="">Office only</option>${vansOf().map(v => `<option value="${v.code}" ${d.van === v.code ? 'selected' : ''}>${esc(v.code)}${v.name ? ' ' + esc(v.name) : ''}</option>`).join('')}</select></label>` : ''}
      <label class="f wide">Holder<span class="hint">company, employee, or vehicle plate</span><input data-k="holder" value="${esc(d.holder || '')}"></label>
      <label class="f">Number<input data-k="number" value="${esc(d.number || '')}"></label>
      <label class="f">Issued by<input data-k="authority" value="${esc(d.authority || '')}" placeholder="e.g. Ajman DED"></label>
      <label class="f">Issue date<input type="date" data-k="issueDate" value="${esc(d.issueDate || '')}"></label>
      <label class="f">Expiry date<input type="date" data-k="expiryDate" value="${esc(d.expiryDate || '')}"></label>
      <label class="f">Warn days before expiry<input type="number" min="0" data-k="remindDays" value="${esc(d.remindDays ?? DEFAULT_REMIND)}"></label>
      <label class="f full">Notes<input data-k="notes" value="${esc(d.notes || '')}"></label>
    </div>
    <div class="billbar" style="margin-top:14px"><label class="btn" for="dcam">Take photo</label><input id="dcam" type="file" accept="image/*" capture="environment" class="hidden">
      <label class="btn" for="dfile">Choose file</label><input id="dfile" type="file" accept="image/*,application/pdf" class="hidden">
      <span class="grow">${readNote ? esc(readNote) : 'Attach a copy: Basix reads it and fills in the details for you to check.'}</span>
      ${(d.attachments || []).map(a => `<button type="button" class="btn sm" data-att="${esc(a.id)}">📎 ${esc(a.name || 'Copy')}</button>`).join('')}
      ${pending.map(p => `<span class="badge green">New: ${esc(p.name)}</span>`).join(' ')}</div>
    ${renewing ? `<div class="note">Renewing: the current number, dates and copy move to the history below. Enter the <b>new</b> number and dates above, attach the new copy, then press <b>Save renewal</b>.</div>` : ''}
    ${(d.history || []).length ? `<h3>Earlier versions</h3><table><tbody>${d.history.slice().reverse().map(h => `<tr><td>${esc(h.number || '')}</td><td>${fdate(h.issueDate)} to ${fdate(h.expiryDate)}</td><td class="small muted">renewed ${fdate((h.renewedAt || '').slice(0, 10))}${h.by ? ' by ' + esc(h.by) : ''}</td><td>${(h.attachments || []).map(a => `<button type="button" class="btn sm ghost" data-att="${esc(a.id)}">📎</button>`).join('')}</td></tr>`).join('')}</tbody></table>` : ''}
    ${(d.log || []).length ? `<h3>Activity</h3><table><tbody>${d.log.slice().reverse().slice(0, 12).map(l => `<tr><td class="small">${dt(l.at)}</td><td>${sideBadge(l.side)}</td><td class="small muted">${esc(l.by || '')}</td><td>${esc(l.action)}</td></tr>`).join('')}</tbody></table>` : ''}
    <div class="row" style="margin-top:16px">${x ? `<button class="btn danger" id="ddel">Delete</button>` : ''}<span style="flex:1"></span>
      <button class="btn" data-close>Cancel</button>${x && !renewing ? '<button class="btn" id="dren">Renew</button>' : ''}<button class="btn primary" id="dsave">${renewing ? 'Save renewal' : 'Save document'}</button></div>`;
  const m = modal('', { wide: true, cls: 'xwide' });
  const read = () => $$('[data-k]', m.el).forEach(i => { d[i.dataset.k] = i.type === 'number' ? (i.value === '' ? '' : E.num(i.value)) : i.value.trim(); });
  const draw = () => {
    m.el.innerHTML = html();
    $('[data-k="docType"]', m.el).onchange = e => { read(); $('#otw', m.el).classList.toggle('hidden', e.target.value !== 'Other'); };
    // read a copy (the one just attached, or the saved one) and fill the empty and default fields
    const readFill = async f => {
      read(); readNote = 'Reading the document…'; draw();
      try {
        const r = await readDocFields(f); read();
        const got = Object.entries(r).filter(([k, v]) => v && k !== 'otherType');
        for (const [k, v] of Object.entries(r)) if (v) d[k] = v;
        if (r.docType && r.docType !== 'Other') d.otherType = '';
        readNote = got.length ? `Filled ${got.length} detail${got.length > 1 ? 's' : ''} from the document. Check them before saving.` : 'Nothing could be read from this copy. Fill in the details by hand.';
      } catch (er) { readNote = er.message; }
      draw();
    };
    for (const fid of ['dcam', 'dfile', 'dfile2']) $('#' + fid, m.el).onchange = async e => {
      const f = e.target.files[0]; if (!f) return; read();
      try { pending.push(await toAttachment(f)); files.push(f); } catch (er) { return toast(er.message, true); }
      readFill(f);
    };
    $('#dread', m.el).onclick = async () => {
      let f = files[files.length - 1];
      if (!f) { const a = (d.attachments || []).slice(-1)[0]; if (!a) return toast('Attach a copy of the document first.', true);
        try { f = await attachmentFile(id, a); } catch (er) { return toast(errMsg(er), true); } }
      readFill(f);
    };
    $$('[data-att]', m.el).forEach(bt => bt.onclick = () => { const all = [...(d.attachments || []), ...(d.history || []).flatMap(h => h.attachments || [])]; const a = all.find(z => z.id === bt.dataset.att); if (a) openAttachment(id, a); });
    const ren = $('#dren', m.el);
    if (ren) ren.onclick = () => {
      read(); d.history = [...(d.history || []), { number: d.number, issueDate: d.issueDate, expiryDate: d.expiryDate, attachments: d.attachments || [], renewedAt: new Date().toISOString(), by: S.user.email }];
      d.number = ''; d.issueDate = today(); d.expiryDate = ''; d.attachments = []; renewing = true; draw(); $('[data-k="expiryDate"]', m.el).focus();
    };
    const del = $('#ddel', m.el);
    if (del) del.onclick = async () => { if (!(await confirmBox(`Delete ${esc(docTitle(d))}? Its reminders stop.`, 'Delete', true))) return; try { await patchDoc(id, { deleted: true, log: withLog(d, 'Deleted').log }); m.close(); renderDocuments(main); } catch (er) { toast(errMsg(er), true); } };
    $('#dsave', m.el).onclick = async () => {
      read();
      if (d.docType === 'Other' && !d.otherType) return toast('Enter the name of the document.', true);
      if (!d.expiryDate && !(await confirmBox('No expiry date entered, so this document will never give a warning. Save anyway?', 'Save anyway'))) return;
      if (d.issueDate && d.expiryDate && d.expiryDate < d.issueDate) return toast('The expiry date is before the issue date.', true);
      if (renewing && x && d.expiryDate && d.expiryDate <= (x.d.expiryDate || '')) return toast('The new expiry date must be after the old one.', true);
      const bt = $('#dsave', m.el); bt.disabled = true;
      try {
        for (const p of pending) d.attachments = [...(d.attachments || []), await uploadAttachment(id, p)];
        const added = pending.length; pending = [];
        await saveDoc(id, withLog(d, renewing ? 'Renewed' : !x ? 'Added' : added ? `Updated, ${added} cop${added > 1 ? 'ies' : 'y'} attached` : 'Updated'), x ? x.version : null);
        m.close(); toast(renewing ? 'Renewal saved' : 'Document saved'); renderDocuments(main);
      } catch (er) { toast(errMsg(er), true); bt.disabled = false; }
    };
  };
  draw();
}

/* ====================== firm-wide page (all companies) ====================== */
export async function loadAllDocuments() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('docs').select('register_key,id,version,data').eq('data->>type', 'document').range(from, from + 999);
    if (error) throw error;
    out.push(...data); if (data.length < 1000) break;
  }
  const name = k => (S.regs.find(r => r.key === k) || { name: k }).name;
  const rows = out.filter(r => r.data).map(r => ({ id: r.id, key: r.register_key, coName: name(r.register_key), d: r.data }));
  loadAllDocuments.withDeleted = rows;
  return rows.filter(r => r.d.deleted !== true);
}

let fFilter = 'alert', fCo = '', fQ = '';
export async function renderAllDocuments(main) {
  main.innerHTML = '<h1>Document controller</h1><p class="muted">Loading documents…</p>';
  let all; try { all = sortDocs(await loadAllDocuments()); } catch (e) { main.innerHTML = `<h1>Document controller</h1><div class="note err">${esc(errMsg(e))}</div>`; return; }
  const draw = () => {
    const n = k => all.filter(x => docState(x.d).k === k).length;
    const q = E.keyOf(fQ);
    const shown = all.filter(x => (fFilter === 'all' || docState(x.d).k === fFilter || (fFilter === 'alert' && ['expired', 'due'].includes(docState(x.d).k)))
      && (!fCo || x.key === fCo) && (!q || E.keyOf([x.coName, x.d.docType, x.d.otherType, x.d.holder, x.d.number].join(' ')).includes(q)));
    const withDocs = new Set(all.map(x => x.key));
    const missing = S.regs.filter(r => !all.some(x => x.key === r.key && x.d.docType === 'Trade licence'));
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Document controller</h1><p>Every client’s documents in one list. Warnings start ${DEFAULT_REMIND} days before expiry (or the days set on each document) and continue daily after expiry until renewed.</p></div>
      <div class="row"><label class="f" style="min-width:220px">Add a document for<select id="addco"><option value="">Choose company…</option>${S.regs.map(r => `<option value="${r.key}">${esc(r.name)}</option>`).join('')}</select></label><button class="btn" onclick="window.print()">Print</button><button class="btn" id="dcsv">Download CSV</button></div></div>
    <div class="figs">
      <div class="fig"><div class="v ${n('expired') ? 'neg' : ''}">${n('expired')}</div><div class="l">Expired</div></div>
      <div class="fig"><div class="v">${n('due')}</div><div class="l">Expiring soon</div></div>
      <div class="fig"><div class="v">${n('valid')}</div><div class="l">Valid</div></div>
      <div class="fig"><div class="v">${all.length}</div><div class="l">Documents in ${plural(withDocs.size, 'company').replace('companys', 'companies')}</div></div></div>
    ${missing.length ? `<div class="note warn">No trade licence recorded for: ${missing.map(r => `<a data-link href="/r/${r.key}/documents?new=1">${esc(r.name)}</a>`).join(', ')}.</div>` : ''}
    <div class="row noprint" style="margin-bottom:10px">${[['alert', 'Needs action'], ['expired', 'Expired'], ['due', 'Expiring soon'], ['valid', 'Valid'], ['all', 'All']].map(([k, l]) => `<button class="btn sm ${fFilter === k ? 'primary' : ''}" data-flt="${k}">${l}</button>`).join('')}
      <select id="fco" style="max-width:240px"><option value="">All companies</option>${S.regs.map(r => `<option value="${r.key}" ${fCo === r.key ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
      <input id="fq" placeholder="Search holder, number…" value="${esc(fQ)}" style="max-width:240px"></div>
    <div class="printhead"><div class="cn">Document controller</div><div>${esc(S.regs.length + ' companies')} | printed ${fdate(today())}</div></div>
    <div class="tablewrap"><table><thead><tr><th>Company</th><th>Document</th><th>Holder</th><th>Number</th><th>Expiry</th><th>Status</th><th>Last update</th></tr></thead><tbody>
    ${shown.map(x => { const s = docState(x.d); return `<tr class="click" data-go="/r/${x.key}/documents?open=${x.id}"><td>${esc(x.coName)}</td><td>${esc(x.d.docType === 'Other' ? x.d.otherType || 'Other' : x.d.docType)}${(x.d.attachments || []).length ? ' 📎' : ''}</td><td>${esc(x.d.holder || '')}</td><td>${esc(x.d.number || '')}</td><td>${fdate(x.d.expiryDate)}</td><td><span class="badge ${BADGE[s.k]}">${esc(s.label)}</span></td><td>${lastCell(x.d)}</td></tr>`; }).join('') || `<tr><td colspan="7" class="muted">${all.length ? 'Nothing needs action in this filter.' : 'No documents yet. Choose a company under “Add a document for”.'}</td></tr>`}
    </tbody></table></div><div class="printfoot">Printed from Basix</div>
    <div class="noprint"><h2 style="margin-top:18px">Recent updates</h2><p class="small muted">Changes by Basix and by clients across all companies, newest first. <span class="badge amber">Client</span> marks a change a client made.</p>
    ${recentTable(recentOf((loadAllDocuments.withDeleted || all).filter(x => !fCo || x.key === fCo), 20), true)}</div>
    ${S.isManager ? `<div class="panel noprint" style="margin-top:18px"><h2>Document controller logins</h2>
      <p class="small muted">A document controller sees only this page and each company’s Documents page. They can add, edit, renew and delete documents and attach copies for every company, and nothing else: no entries, reports, customers or settings. The database enforces this.</p>
      <div id="dclist" class="small muted">Loading…</div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px"><input id="dcem" type="email" placeholder="name@company.com" style="max-width:240px" autocomplete="off">
        <input id="dcpw" type="password" placeholder="Password for a new login (8+ characters)" style="max-width:280px" autocomplete="new-password">
        <button class="btn primary" id="dcadd">Add document controller</button></div>
      <p class="small muted">An existing login keeps its own password; leave the password empty for it.</p></div>` : ''}`;
    $$('[data-flt]', main).forEach(bt => bt.onclick = () => { fFilter = bt.dataset.flt; draw(); });
    $('#fco', main).onchange = e => { fCo = e.target.value; draw(); };
    const fq = $('#fq', main); let t; fq.oninput = () => { clearTimeout(t); t = setTimeout(() => { fQ = fq.value; draw(); const n2 = $('#fq', main); n2.focus(); n2.setSelectionRange(n2.value.length, n2.value.length); }, 250); };
    $('#addco', main).onchange = e => { if (e.target.value) go(`/r/${e.target.value}/documents?new=1`); };
    $('#dcsv', main).onclick = () => download(`Basix-documents-${today()}.csv`, tableCsv($('table', main)), 'text/csv');
    $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
    if (S.isManager) dcLogins(main);
  };
  draw();
}

/* firm owner: the document controller logins */
async function dcLogins(main) {
  const box = $('#dclist', main); if (!box) return;
  const { data, error } = await sb.from('doc_controllers').select('user_id,email,created_at').order('email');
  if (error) { box.textContent = errMsg(error); return; }
  box.innerHTML = (data || []).length ? `<table><tbody>${data.map(r => `<tr><td>${esc(r.email)}</td><td class="small muted">added ${fdate(String(r.created_at).slice(0, 10))}</td><td style="text-align:right"><button class="btn sm danger" data-dcrm="${esc(r.user_id)}" data-em="${esc(r.email)}">Remove</button></td></tr>`).join('')}</tbody></table>` : 'No document controller logins yet.';
  $$('[data-dcrm]', box).forEach(bt => bt.onclick = async () => {
    if (!(await confirmBox(`Remove document controller access for ${esc(bt.dataset.em)}? The login stays but no longer sees any documents.`, 'Remove', true))) return;
    const { error: er } = await sb.from('doc_controllers').delete().eq('user_id', bt.dataset.dcrm);
    if (er) return toast(errMsg(er), true);
    toast('Access removed'); dcLogins(main);
  });
  const add = $('#dcadd', main);
  add.onclick = async () => {
    const email = $('#dcem', main).value.trim().toLowerCase(), password = $('#dcpw', main).value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Enter the email of the document controller.', true);
    add.disabled = true;
    try {
      const { data: out, error: er } = await sb.functions.invoke('invite-user', { body: { email, password, access: 'doccontrol', mode: 'create', site: location.origin } });
      if (er) { let msg = er.message; try { msg = (await er.context.json()).error || msg; } catch (_) { /* keep */ } throw new Error(msg); }
      if (out && out.error) throw new Error(out.error);
      $('#dcem', main).value = ''; $('#dcpw', main).value = '';
      toast(`${email} is now a document controller. They sign in at ${location.origin}`);
      dcLogins(main);
    } catch (er) { toast(errMsg(er), true); } finally { add.disabled = false; }
  };
}
