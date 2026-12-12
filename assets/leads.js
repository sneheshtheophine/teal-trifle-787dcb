// Marketing → Customer leads. A salesman records a shop or company visit: date and time and the GPS location are taken
// automatically when it is saved, plus a photo of the shop board / outside, contact number, business nature, number of
// staff and office staff, their current software and problems. Each later visit adds the feeling (positive, neutral,
// negative), the next visit date and the stage. Leads are docs rows { type: 'lead' }; photos use the normal attachments.
// A "Customer leads" login sees only its own leads (database rule in 14_customer_leads.sql); office logins see all.
import { S, E, $, $$, esc, today, newId, toast, confirmBox, errMsg, download, coName, saveDoc, uploadAttachment, openAttachment } from './core.js';
import { base, go } from './ui.js';

const { clean, keyOf } = E;
export const STAGES = ['New lead', 'Contacted', 'Demo given', 'Proposal sent', 'Negotiation', 'Won (customer)', 'Lost'];
const FEEL = [['positive', 'Positive', '🟢'], ['neutral', 'Neutral', '🟡'], ['negative', 'Negative', '🔴']];
const feelOf = v => FEEL.find(f => f[0] === v) || null;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const when = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai' })} ${d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' })}`; };
const mapA = g => g && g.lat != null ? `<a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">📍 Map</a>${accTag(g)}` : '<span class="muted small">no location</span>';
const leads = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'lead');
const who = e => String(e || '').split('@')[0];

function gps() {
  return new Promise(res => {
    if (!navigator.geolocation) return res({ err: 'This device cannot give a location.' });
    let best = null, done = false, wid = null;
    const finish = r => { if (done) return; done = true; if (wid != null) navigator.geolocation.clearWatch(wid); clearTimeout(t); res(r); };
    const t = setTimeout(() => finish(best || { err: 'Could not get the location in 20 seconds. Turn on Location (high accuracy) and try again outside.' }), 20000);
    wid = navigator.geolocation.watchPosition(p => {
      const r = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) };
      if (!best || r.acc < best.acc) best = r;
      if (best.acc <= 25) finish(best);   // good enough: GPS fix
    }, e => finish(best || { err: e.code === 1 ? 'Location is blocked for this site. Allow it in the browser settings.' : 'Could not get the location. Turn on Location and try again.' }),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}
// a reading worse than 100 m is a guess from Wi-Fi or the internet line, not GPS (typical on computers)
const ROUGH = 100;
const accTag = g => g && g.acc != null ? (g.acc > ROUGH ? ` <span class="badge red" title="Not a GPS fix. Usually a computer or GPS switched off.">± ${g.acc >= 1000 ? (g.acc / 1000).toFixed(1) + ' km' : g.acc + ' m'} rough</span>` : ` <span class="small muted">± ${g.acc} m</span>`) : '';
async function checkRough(pos) {
  if (pos.err || pos.acc <= ROUGH) return true;
  return confirmBox(`The location is only accurate to <b>± ${pos.acc >= 1000 ? (pos.acc / 1000).toFixed(1) + ' km' : pos.acc + ' m'}</b>. That is not a GPS reading: it usually means a computer, or a phone with GPS (high accuracy) switched off or indoors.<br><br>Use the phone at the shop with Location on. Save with this rough location anyway?`, 'Save anyway');
}
// shrinks a photo to at most 1280 px and turns it into JPEG base64 (no "data:" prefix)
function photoB64(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.8).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a photo.')); };
    img.src = url;
  });
}

/* ------------------------------ list ------------------------------ */
export function renderLeads(main, query) {
  const id = query.get('id');
  if (id === 'new') return leadForm(main, null);
  if (id) { const x = S.co.byId.get(id); if (x && x.d.type === 'lead') return leadView(main, x); }
  const st = query.get('stage') || '', q = keyOf(query.get('q') || ''), office = !S.co.leadsOnly;
  let L = leads();
  if (st) L = L.filter(x => (x.d.stage || STAGES[0]) === st);
  if (q) L = L.filter(x => keyOf(`${x.d.business} ${x.d.contact} ${x.d.phone} ${x.d.area} ${x.d.nature} ${x.d.createdBy}`).includes(q));
  L.sort((a, b) => String(b.d.at || '').localeCompare(String(a.d.at || '')));
  const due = leads().filter(x => x.d.nextVisit && x.d.nextVisit <= today() && !/^(Won|Lost)/.test(x.d.stage || '')).length;
  const count = s => leads().filter(x => (x.d.stage || STAGES[0]) === s).length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Customer leads</h1><p>${esc(coName())}${S.co.leadsOnly ? ' · your leads' : ''}</p></div>
    <div class="row"><a class="btn primary" data-link href="${base()}/leads?id=new">+ New lead</a>${office ? '<button class="btn" id="lcsv">Download CSV</button>' : ''}</div></div>
    ${due ? `<div class="note warn">${due} lead${due === 1 ? '' : 's'} due for a visit today or earlier.</div>` : ''}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0 10px">
      <a class="btn sm ${st ? '' : 'primary'}" data-link href="${base()}/leads">All (${leads().length})</a>
      ${STAGES.map(s => `<a class="btn sm ${st === s ? 'primary' : ''}" data-link href="${base()}/leads?stage=${encodeURIComponent(s)}">${esc(s)} (${count(s)})</a>`).join('')}</div>
    <div class="row" style="margin-bottom:8px"><input id="lq" placeholder="Search shop, contact, phone, area, salesman" value="${esc(query.get('q') || '')}" style="max-width:360px"><button class="btn" id="lqg">Search</button></div>
    <div class="tablewrap"><table><thead><tr><th>First visit</th><th>Shop / company</th><th>Contact</th><th>Business</th><th>Stage</th><th>Feeling</th><th>Next visit</th>${office ? '<th>Salesman</th>' : ''}<th></th></tr></thead><tbody>
    ${L.map(x => { const d = x.d, f = feelOf(d.feeling), late = d.nextVisit && d.nextVisit <= today() && !/^(Won|Lost)/.test(d.stage || '');
      return `<tr class="click" data-go="${base()}/leads?id=${x.id}"><td class="nowrap small">${esc(when(d.at))}</td><td><b>${esc(d.business || '')}</b>${d.area ? `<br><span class="small muted">${esc(d.area)}</span>` : ''}</td>
        <td class="small">${esc(d.contact || '')}<br>${esc(d.phone || '')}</td><td class="small">${esc(d.nature || '')}</td><td><span class="badge ${/^Won/.test(d.stage || '') ? 'green' : /^Lost/.test(d.stage || '') ? 'red' : ''}">${esc(d.stage || STAGES[0])}</span></td>
        <td>${f ? `${f[2]} ${f[1]}` : ''}</td><td class="nowrap ${late ? 'red' : ''}">${esc(dmy(d.nextVisit))}${late ? ' ⚠' : ''}</td>${office ? `<td class="small">${esc(who(d.createdBy))}</td>` : ''}<td class="small">${mapA(d.geo)}</td></tr>`; }).join('')
      || `<tr><td colspan="${office ? 9 : 8}" class="muted">No leads yet. Press + New lead at the shop.</td></tr>`}
    </tbody></table></div>`;
  const go2 = () => { const v = $('#lq', main).value.trim(); const u = new URLSearchParams(); if (st) u.set('stage', st); if (v) u.set('q', v); go(`${base()}/leads${u.toString() ? '?' + u : ''}`); };
  $('#lqg', main).onclick = go2; $('#lq', main).onkeydown = e => { if (e.key === 'Enter') go2(); };
  $$('tr[data-go]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('a')) return; go(tr.dataset.go); });
  const cb = $('#lcsv', main); if (cb) cb.onclick = () => {
    const q2 = v => { const t = String(v ?? ''); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const rows = [['First visit', 'Shop / company', 'Contact person', 'Phone', 'Area / address', 'Business nature', 'Staff', 'Office staff', 'Current software', 'Problems', 'Stage', 'Feeling', 'Next visit', 'Visits', 'Salesman', 'Latitude', 'Longitude'].map(q2).join(','),
      ...leads().map(x => { const d = x.d; return [when(d.at), d.business, d.contact, d.phone, d.area, d.nature, d.staff, d.officeStaff, d.software, d.problems, d.stage || STAGES[0], (feelOf(d.feeling) || [])[1] || '', dmy(d.nextVisit), (d.visits || []).length, d.createdBy, d.geo && d.geo.lat, d.geo && d.geo.lng].map(q2).join(','); })];
    download(`${S.co.key}-customer-leads-${today()}.csv`, rows.join('\r\n'), 'text/csv');
  };
}

/* ------------------------------ new / edit ------------------------------ */
function leadForm(main, x) {
  const d = x ? x.d : {}, isNew = !x;
  const f = (k, l, attrs = '', wide = '') => `<label class="f ${wide}">${l}<input id="lf_${k}" value="${esc(d[k] ?? '')}" ${attrs}></label>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${isNew ? 'New lead' : 'Edit lead'}</h1>
      <p>${isNew ? 'Date, time and your location are recorded automatically when you save.' : `First visit ${esc(when(d.at))} by ${esc(who(d.createdBy))}`}</p></div>
    <div class="row"><a class="btn ghost" data-link href="${base()}/leads${x ? '?id=' + x.id : ''}">Cancel</a></div></div>
    <form id="lf" novalidate class="panel" style="padding:14px">
    <div class="grid">
      ${f('business', 'Shop / company name <span class="req" style="color:var(--red,#b42318)">*</span>', 'required maxlength="150" autocapitalize="words"', 'wide')}
      ${f('contact', 'Contact person', 'maxlength="120" autocapitalize="words"')}
      ${f('phone', 'Contact number <span class="req" style="color:var(--red,#b42318)">*</span>', 'required inputmode="tel" maxlength="30" placeholder="+971 5x xxx xxxx"')}
      ${f('area', 'Area / address', 'maxlength="200"', 'wide')}
      ${f('nature', 'Business nature', 'maxlength="120" list="lf_natures" placeholder="e.g. Trading, Restaurant, Transport"')}
      ${f('staff', 'Number of staff', 'type="number" min="0" step="1" inputmode="numeric"')}
      ${f('officeStaff', 'Number of office staff', 'type="number" min="0" step="1" inputmode="numeric"')}
      ${f('software', 'Current software', 'maxlength="150" list="lf_softs" placeholder="e.g. Tally, Zoho, Excel, none"')}
      <label class="f full">Their problems / needs<textarea id="lf_problems" rows="3" maxlength="1000">${esc(d.problems || '')}</textarea></label>
    </div>
    ${isNew ? `<h3 style="margin:14px 0 6px">This visit</h3>
    <div class="grid">
      <label class="f">Feeling<select id="lf_feeling"><option value="">Choose…</option>${FEEL.map(([v, l, i]) => `<option value="${v}">${i} ${l}</option>`).join('')}</select></label>
      <label class="f">Next visit<input id="lf_nextVisit" type="date" min="${today()}"></label>
      <label class="f">Stage<select id="lf_stage">${STAGES.map(s => `<option ${s === STAGES[0] ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="f full">Visit notes<textarea id="lf_note" rows="2" maxlength="1000"></textarea></label>
    </div>
    <h3 style="margin:14px 0 6px">Photos <span class="small muted">shop board, outside the shop or office</span></h3>
    <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn">📷 Take photo<input id="lf_cam" type="file" accept="image/*" capture="environment" hidden multiple></label>
      <label class="btn">🖼 Choose photo<input id="lf_pick" type="file" accept="image/*" hidden multiple></label></div><div id="lf_thumbs" class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"></div>` : ''}
    <datalist id="lf_natures">${['Trading', 'Restaurant / cafeteria', 'Transport', 'Construction / contracting', 'Garage / workshop', 'Manufacturing', 'Retail shop', 'Supermarket / grocery', 'Services', 'Real estate', 'Clinic / pharmacy'].map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="lf_softs">${['None (manual)', 'Excel', 'Tally', 'Zoho Books', 'QuickBooks', 'Focus', 'SAP Business One', 'Odoo', 'Other'].map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" type="submit" id="lf_save">${isNew ? 'Save lead' : 'Save changes'}</button></div></form>`;
  const pend = [];
  const thumbs = () => { $('#lf_thumbs', main) && ($('#lf_thumbs', main).innerHTML = pend.map((p, i) => `<span style="position:relative"><img src="data:image/jpeg;base64,${p.b64}" alt="Photo ${i + 1}" style="height:80px;border-radius:8px"><button type="button" class="btn sm" data-rm="${i}" style="position:absolute;top:2px;right:2px" aria-label="Remove photo">✕</button></span>`).join('')); $$('[data-rm]', main).forEach(b => b.onclick = () => { pend.splice(+b.dataset.rm, 1); thumbs(); }); };
  const add = async files => { for (const fl of files) { try { pend.push({ name: fl.name || 'photo.jpg', type: 'image/jpeg', b64: await photoB64(fl) }); } catch (e) { toast(errMsg(e), true); } } thumbs(); };
  ['#lf_cam', '#lf_pick'].forEach(s => { const i = $(s, main); if (i) i.onchange = () => { add([...i.files]); i.value = ''; }; });
  $('#lf', main).addEventListener('input', () => { S.dirty = true; });
  $('#lf', main).onsubmit = async e => {
    e.preventDefault();
    const g = k => { const el = $('#lf_' + k, main); return el ? clean(el.value) : ''; };
    if (!g('business')) { $('#lf_business', main).focus(); return toast('Enter the shop or company name.', true); }
    if (!/^[+\d][\d\s()-]{5,}$/.test(g('phone'))) { $('#lf_phone', main).focus(); return toast('Enter a valid contact number.', true); }
    const btn = $('#lf_save', main); btn.disabled = true;
    try {
      const nd = { ...d, type: 'lead', business: g('business'), contact: g('contact'), phone: g('phone'), area: g('area'), nature: g('nature'),
        staff: g('staff') === '' ? '' : +g('staff'), officeStaff: g('officeStaff') === '' ? '' : +g('officeStaff'), software: g('software'),
        problems: String(($('#lf_problems', main) || {}).value || '').trim() };
      let id = x ? x.id : 'ld_' + newId();
      if (isNew) {
        btn.textContent = 'Getting location…';
        const pos = await gps(), now = new Date().toISOString();
        if (pos.err && !(await confirmBox(`${esc(pos.err)}<br><br>Save the lead without a location?`, 'Save without location'))) { btn.disabled = false; btn.textContent = 'Save lead'; return; }
        if (!(await checkRough(pos))) { btn.disabled = false; btn.textContent = 'Save lead'; return; }
        const geo = pos.err ? null : pos;
        Object.assign(nd, { at: now, date: today(), time: new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }), geo,
          feeling: g('feeling'), nextVisit: g('nextVisit'), stage: g('stage') || STAGES[0], attachments: [],
          visits: [{ at: now, by: String(S.user.email || '').toLowerCase(), geo, feeling: g('feeling'), nextVisit: g('nextVisit'), stage: g('stage') || STAGES[0], note: g('note') }] });
        nd.createdBy = String(S.user.email || '').toLowerCase();   // the database lets a salesman see only the leads with its own email here
        btn.textContent = pend.length ? 'Saving photos…' : 'Saving…';
        for (const p of pend) nd.attachments.push(await uploadAttachment(id, p));
      }
      const saved = await saveDoc(id, nd, x ? x.version : null);
      S.dirty = false; toast(isNew ? 'Lead saved' : 'Lead updated');
      go(`${base()}/leads?id=${(saved && saved.id) || id}`);
    } catch (er) { toast(errMsg(er), true); btn.disabled = false; btn.textContent = isNew ? 'Save lead' : 'Save changes'; }
  };
}

/* ------------------------------ one lead + its visits ------------------------------ */
function leadView(main, x) {
  const d = x.d, V = [...(d.visits || [])].reverse(), f = feelOf(d.feeling);
  const dt = (l, v) => v === '' || v == null ? '' : `<div><div class="small muted">${l}</div><div>${v}</div></div>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(d.business || 'Lead')}</h1><p>${esc(d.stage || STAGES[0])}${f ? ` · ${f[2]} ${f[1]}` : ''}${d.nextVisit ? ` · next visit ${esc(dmy(d.nextVisit))}` : ''}</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/leads">Back to leads</a><button class="btn" id="ledit">Edit details</button><button class="btn" id="lgeo" title="Stand at the shop and press to record its correct location">📍 Update location</button><button class="btn primary" id="lvisit">+ Add visit</button></div></div>
    <div class="panel" style="padding:14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
      ${dt('First visit', esc(when(d.at)) + ' ' + mapA(d.geo))}${dt('Salesman', esc(who(d.createdBy)))}
      ${dt('Contact person', esc(d.contact || ''))}${dt('Contact number', d.phone ? `<a href="tel:${esc(d.phone.replace(/\s/g, ''))}">${esc(d.phone)}</a> · <a href="https://wa.me/${esc(d.phone.replace(/\D/g, ''))}" target="_blank" rel="noopener">WhatsApp</a>` : '')}
      ${dt('Area / address', esc(d.area || ''))}${dt('Business nature', esc(d.nature || ''))}
      ${dt('Number of staff', esc(d.staff ?? ''))}${dt('Office staff', esc(d.officeStaff ?? ''))}
      ${dt('Current software', esc(d.software || ''))}${dt('Problems / needs', esc(d.problems || ''))}</div>
    <h2>Photos</h2><div class="row" style="gap:8px;flex-wrap:wrap">${(d.attachments || []).map((a, i) => `<button class="btn" data-att="${i}">🖼 ${esc(a.name || 'Photo ' + (i + 1))}</button>`).join('') || '<span class="muted">No photos.</span>'}
      <label class="btn">📷 Add photo<input id="lv_cam" type="file" accept="image/*" capture="environment" hidden></label></div>
    <h2>Visits <span class="small muted">(latest first)</span></h2>
    <div class="tablewrap"><table><thead><tr><th>Date and time</th><th>By</th><th>Feeling</th><th>Stage</th><th>Next visit</th><th>Notes</th><th></th></tr></thead><tbody>
    ${V.map(v => { const vf = feelOf(v.feeling); return `<tr><td class="nowrap small">${esc(when(v.at))}</td><td class="small">${esc(who(v.by))}</td><td>${vf ? `${vf[2]} ${vf[1]}` : ''}</td><td class="small">${esc(v.stage || '')}</td><td class="nowrap small">${esc(dmy(v.nextVisit))}</td><td class="small">${esc(v.note || '')}</td><td class="small">${mapA(v.geo)}</td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">No visits.</td></tr>'}
    </tbody></table></div>`;
  $('#ledit', main).onclick = () => leadForm(main, x);
  $('#lgeo', main).onclick = async e => {
    const b = e.target; b.disabled = true; b.textContent = 'Getting location…';
    const pos = await gps();
    if (pos.err) { toast(pos.err, true); b.disabled = false; b.textContent = '📍 Update location'; return; }
    if (!(await checkRough(pos))) { b.disabled = false; b.textContent = '📍 Update location'; return; }
    try {
      const now = new Date().toISOString();
      await saveDoc(x.id, { ...d, geo: pos, geoFixedAt: now, geoFixedBy: String(S.user.email || '').toLowerCase(), geoOld: d.geo || null }, x.version);
      toast(`Location updated (± ${pos.acc} m)`); go(`${base()}/leads?id=${x.id}`);
    } catch (er) { toast(errMsg(er), true); b.disabled = false; b.textContent = '📍 Update location'; }
  };
  $$('[data-att]', main).forEach(b => b.onclick = () => openAttachment(x.id, d.attachments[+b.dataset.att]));
  $('#lv_cam', main).onchange = async e => {
    const fl = e.target.files[0]; if (!fl) return;
    try { const att = await uploadAttachment(x.id, { name: fl.name || 'photo.jpg', type: 'image/jpeg', b64: await photoB64(fl) });
      await saveDoc(x.id, { ...d, attachments: [...(d.attachments || []), att] }, x.version); toast('Photo added'); leadView(main, S.co.byId.get(x.id) || x); }
    catch (er) { toast(errMsg(er), true); }
  };
  $('#lvisit', main).onclick = () => visitForm(main, x);
}

function visitForm(main, x) {
  const d = x.d;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Visit: ${esc(d.business || '')}</h1><p>Date, time and your location are recorded automatically when you save.</p></div>
    <div class="row"><a class="btn ghost" data-link href="${base()}/leads?id=${x.id}">Cancel</a></div></div>
    <form id="vf2" novalidate class="panel" style="padding:14px"><div class="grid">
      <label class="f">Feeling <span class="req" style="color:var(--red,#b42318)">*</span><select id="v_feel"><option value="">Choose…</option>${FEEL.map(([v, l, i]) => `<option value="${v}">${i} ${l}</option>`).join('')}</select></label>
      <label class="f">Move to stage<select id="v_stage">${STAGES.map(s => `<option ${s === (d.stage || STAGES[0]) ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="f">Next visit<input id="v_next" type="date" min="${today()}"></label>
      <label class="f full">Notes<textarea id="v_note" rows="3" maxlength="1000" placeholder="What was discussed, what they need"></textarea></label></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" type="submit" id="v_save">Save visit</button></div></form>`;
  $('#vf2', main).onsubmit = async e => {
    e.preventDefault();
    const feel = $('#v_feel', main).value, stage = $('#v_stage', main).value, next = $('#v_next', main).value, note = String($('#v_note', main).value || '').trim();
    if (!feel) { $('#v_feel', main).focus(); return toast('Choose positive, neutral or negative.', true); }
    if (!next && !/^(Won|Lost)/.test(stage) && !(await confirmBox('No next visit date. Save without one?', 'Save'))) return;
    const btn = $('#v_save', main); btn.disabled = true; btn.textContent = 'Getting location…';
    try {
      const pos = await gps(), now = new Date().toISOString();
      if (pos.err && !(await confirmBox(`${esc(pos.err)}<br><br>Save the visit without a location?`, 'Save without location'))) { btn.disabled = false; btn.textContent = 'Save visit'; return; }
      if (!(await checkRough(pos))) { btn.disabled = false; btn.textContent = 'Save visit'; return; }
      const geo = pos.err ? null : pos;
      const nd = { ...d, feeling: feel, stage, nextVisit: next, lastVisitAt: now,
        visits: [...(d.visits || []), { at: now, by: String(S.user.email || '').toLowerCase(), geo, feeling: feel, stage, nextVisit: next, note }] };
      await saveDoc(x.id, nd, x.version);
      S.dirty = false; toast('Visit saved'); go(`${base()}/leads?id=${x.id}`);
    } catch (er) { toast(errMsg(er), true); btn.disabled = false; btn.textContent = 'Save visit'; }
  };
}
