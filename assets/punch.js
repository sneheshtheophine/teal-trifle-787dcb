// Punch in / out for employees, rebuilt on the database functions already in Supabase:
//   ezb_punch_info(k)            what the punch page shows (company, PIN needed, GPS needed, offline allowed, tasks)
//   ezb_punch(k, emp, pin, ...)  checks the employee ID, PIN, location and order of punches, finds the nearest site, saves the punch
//   ezb_punch_pins(k)            which employees have a PIN (office)
//   ezb_punch_set_pin(k, id, p)  sets or clears an employee's 4-digit PIN (office)
// Punches are rows in public.punches (office read / delete by the existing row rules). Settings live in the company
// registry under data.punch. Daily site tasks are docs rows { type: 'task', date, labourerId, projectId }, and a
// project's site location is siteLat / siteLng / siteRadius on the project row, exactly as ezb_punch reads them.
import { S, sb, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, download, st, coName, saveDoc, patchDoc, saveSettings, modal } from './core.js';
import { periodBar, bindPeriod } from './ui.js';

const { clean, keyOf } = E;
const TZ = 'Asia/Dubai';
const dmyT = iso => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('en-GB', { timeZone: TZ }) + ' ' + d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }); };
const dayOf = iso => { const p = new Date(iso).toLocaleDateString('en-GB', { timeZone: TZ }).split('/'); return `${p[2]}-${p[1]}-${p[0]}`; };
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const dist = m => m == null ? '' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
const live = () => E.liveDocs(S.co.docs);
const labourers = () => live().filter(x => x.d.type === 'labourer' && x.d.active !== false).sort((a, b) => String(a.d.name).localeCompare(String(b.d.name)));
const projects = () => live().filter(x => x.d.type === 'project' && x.d.active !== false).sort((a, b) => String(a.d.name).localeCompare(String(b.d.name)));
export const punchLink = key => `${location.origin}/punch/${encodeURIComponent(key)}`;

/* ============================== public punch page (no login) ============================== */
const qKey = k => `ezb.punchq.${k}`;
const loadQ = k => { try { return JSON.parse(localStorage.getItem(qKey(k)) || '[]'); } catch (_) { return []; } };
const saveQ = (k, q) => { try { localStorage.setItem(qKey(k), JSON.stringify(q)); } catch (_) { /* ignore */ } };

// front camera → small JPEG (240×320, about 10–20 KB). Resolves to a data URL, or { err } / null (cancelled).
function takeSelfie(kind) {
  return new Promise(async res => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return res({ err: 'This phone or browser cannot open the camera. Use Chrome or Safari.' });
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }); }
    catch (e) { return res({ err: /NotAllowed|Permission/i.test(e && e.name || '') ? 'The camera is blocked. Allow the camera for this page in the browser settings and try again.' : 'Could not open the camera. Close other camera apps and try again.' }); }
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:16px';
    ov.innerHTML = `<div style="color:#fff;font-size:18px;font-weight:600">Selfie for punch ${kind === 'in' ? 'in' : 'out'}</div>
      <div style="position:relative;width:min(80vw,360px);aspect-ratio:3/4;border-radius:14px;overflow:hidden;background:#222">
        <video playsinline autoplay muted style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video>
        <img alt="" style="display:none;position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></div>
      <div style="display:flex;gap:10px;width:min(80vw,360px)">
        <button class="btn" data-x style="flex:1;font-size:17px;padding:14px">Cancel</button>
        <button class="btn primary" data-snap style="flex:2;font-size:18px;padding:14px">📷 Take photo</button>
        <button class="btn" data-again style="display:none;flex:1;font-size:17px;padding:14px">Retake</button>
        <button class="btn primary" data-ok style="display:none;flex:2;font-size:18px;padding:14px">Use photo</button></div>`;
    document.body.appendChild(ov);
    const v = ov.querySelector('video'), img = ov.querySelector('img'), q = s => ov.querySelector(s);
    v.srcObject = stream;
    let shot = null;
    const done = r => { stream.getTracks().forEach(t => t.stop()); ov.remove(); res(r); };
    const mode = taken => { q('[data-snap]').style.display = taken ? 'none' : ''; q('[data-again]').style.display = q('[data-ok]').style.display = taken ? '' : 'none'; img.style.display = taken ? '' : 'none'; };
    q('[data-x]').onclick = () => done(null);
    q('[data-again]').onclick = () => { shot = null; mode(false); };
    q('[data-snap]').onclick = () => {
      const W = 240, H = 320, vw = v.videoWidth || 480, vh = v.videoHeight || 640;
      const sc = Math.max(W / vw, H / vh), sw = W / sc, sh = H / sc;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.translate(W, 0); g.scale(-1, 1);
      g.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, H - 18, W, 18);
      g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.fillText(new Date().toLocaleString('en-GB', { timeZone: TZ }), 6, H - 5);
      shot = c.toDataURL('image/jpeg', 0.6); img.src = shot; mode(true);
    };
    q('[data-ok]').onclick = () => done(shot);
  });
}

function where(need) {
  return new Promise(res => {
    if (!need || !navigator.geolocation) return res({});
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      e => res({ err: e.code === 1 ? 'Location is blocked. Allow location for this page in the browser settings and try again.' : 'Could not get your location. Turn on Location (high accuracy) and try again.' }),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

export async function renderPunchPublic(app, key) {
  document.title = 'Punch | Basix';
  app.innerHTML = `<div style="max-width:460px;margin:24px auto;padding:0 16px"><p class="muted">Opening…</p></div>`;
  const { data: info, error } = await sb.rpc('ezb_punch_info', { k: key });
  const box = html => { app.innerHTML = `<div style="max-width:460px;margin:24px auto;padding:0 16px">${html}</div>`; };
  if (error) return box(`<h1>Punch</h1><div class="note warn">${esc(errMsg(error))}</div>`);
  if (!info || !info.on) return box(`<h1>Punch</h1><div class="note warn">Punching is not switched on for this company. Ask the office.</div>`);
  const lastEmp = (() => { try { return localStorage.getItem(`ezb.punchemp.${key}`) || ''; } catch (_) { return ''; } })();
  box(`${info.logo ? `<div style="text-align:center"><img src="${esc(info.logo)}" alt="" style="max-height:64px"></div>` : ''}
    <h1 style="text-align:center;margin:8px 0">${esc(info.company || 'Punch')}</h1>
    <p class="muted" style="text-align:center;margin-top:0">Punch in when you start work and punch out when you finish.</p>
    <div class="grid" style="grid-template-columns:1fr">
      <label class="f">Employee ID<input id="pe" value="${esc(lastEmp)}" autocomplete="off" autocapitalize="characters" style="font-size:20px"></label>
      ${info.pin ? `<label class="f">PIN (4 digits)<input id="pp" type="password" inputmode="numeric" maxlength="4" autocomplete="off" style="font-size:20px"></label>` : ''}
    </div>
    <div class="row" style="gap:10px;margin-top:14px"><button class="btn primary" id="pin" style="flex:1;font-size:20px;padding:16px">Punch in</button><button class="btn" id="pout" style="flex:1;font-size:20px;padding:16px">Punch out</button></div>
    <div id="pmsg" role="status" style="margin-top:16px"></div><div id="pq" class="small muted" style="margin-top:8px"></div>
    <p class="small muted" style="margin-top:24px">${info.gps ? 'Your location is recorded only when you press a button.' : ''}${info.selfie || info.selfieOut ? ` A selfie is taken when you punch ${info.selfie && info.selfieOut ? 'in and out' : info.selfie ? 'in' : 'out'}.` : ''}</p>`);
  const msg = (h, ok) => { $('#pmsg').innerHTML = `<div class="note ${ok ? '' : 'warn'}">${h}</div>`; };
  const showQ = () => { const q = loadQ(key); $('#pq').textContent = q.length ? `${q.length} punch${q.length === 1 ? '' : 'es'} waiting for internet. They send automatically.` : ''; };
  const result = r => {
    const at = r.site ? `<br>Site: <b>${esc(r.site)}</b>${r.distance != null ? ` (${dist(r.distance)}${r.inside === false ? ', outside the site' : r.inside ? ', inside the site' : ''})` : ''}` : '';
    const task = r.tasks && r.task ? `<br>Today's site: <b>${esc(r.task)}</b>${r.taskDistance != null ? ` (${dist(r.taskDistance)} away${r.atTask === false ? ', not at the site' : ''})` : ''}` : '';
    const proj = r.project ? `<div style="margin:10px 0;padding:10px 12px;border-radius:10px;background:#E3F3FC;border:1px solid #9fd0ea;font-size:17px">Your project: <b>${esc(r.project)}</b>${r.projectHead ? `<br><span style="font-size:14px">Project head: ${esc(r.projectHead)}</span>` : ''}${r.supervisor ? `<br><span style="font-size:14px">Supervisor: ${esc(r.supervisor)}</span>` : ''}</div>` : (r.kind === 'in' ? '<div class="small muted" style="margin-top:6px">No project is assigned to you. Ask your supervisor.</div>' : '');
    msg(`${r.photo ? `<img src="${esc(r.photo)}" alt="Selfie" style="float:right;width:60px;height:80px;object-fit:cover;border-radius:8px;margin-left:10px">` : ''}${r.kind === 'in' ? proj : ''}✓ <b>${esc(r.name)}</b>: punched <b>${r.kind === 'in' ? 'in' : 'out'}</b> at <b>${esc(r.time)}</b> on ${esc(r.date)}${r.hours != null ? `<br>Worked ${r.hours} h since ${esc(r.since || '')}` : ''}${at}${task}${r.duplicate ? '<br><span class="small">(already saved earlier)</span>' : ''}${r.offline ? '<br><span class="small">(saved from offline)</span>' : ''}${r.photoErr ? `<br><span class="small">Selfie not saved: ${esc(r.photoErr)}</span>` : ''}`, true);
  };
  // the selfie travels with the punch (also in the offline queue) and is attached once the punch is saved
  const send = async a => {
    const { _photo, ...args } = a;
    const r = await sb.rpc('ezb_punch', args);
    if (!r.error && _photo) { const p = await sb.rpc('ezb_punch_photo', { k: key, p_client_id: a.p_client_id, p_photo: _photo }); if (p.error && r.data) r.data.photoErr = errMsg(p.error); }
    if (r.data && _photo) r.data.photo = _photo;
    return r;
  };
  const flush = async () => {
    let q = loadQ(key); if (!q.length || !navigator.onLine) return showQ();
    for (const a of [...q]) {
      const { data, error: e } = await send(a);
      if (e && /fetch|network|Failed/i.test(errMsg(e))) break;   // still offline
      q = q.filter(x => x.p_client_id !== a.p_client_id); saveQ(key, q);
      if (!e && data) result(data); else if (e) msg(`A saved punch was not accepted: ${esc(errMsg(e))}`);
    }
    showQ();
  };
  window.addEventListener('online', flush); flush();
  const punch = async kind => {
    const emp = clean($('#pe').value), pin = info.pin ? String($('#pp').value || '').trim() : null;
    if (!emp) return msg('Type your employee ID.');
    if (info.pin && !/^\d{4}$/.test(pin)) return msg('Type your 4-digit PIN.');
    $$('#pin,#pout').forEach(b => b.disabled = true);
    let photo = null;
    if (kind === 'in' ? info.selfie : info.selfieOut) {
      photo = await takeSelfie(kind);
      if (!photo) { $$('#pin,#pout').forEach(b => b.disabled = false); return msg('Punch cancelled. A selfie is needed to punch ' + kind + '.'); }
      if (photo.err) { $$('#pin,#pout').forEach(b => b.disabled = false); return msg(esc(photo.err)); }
    }
    msg(info.gps ? 'Getting your location…' : 'Saving…', true);
    try {
      const pos = await where(info.gps);
      if (pos.err) return msg(esc(pos.err));
      const a = { k: key, p_emp: emp, p_pin: pin, p_kind: kind, p_lat: pos.lat ?? null, p_lng: pos.lng ?? null, p_acc: pos.acc ?? null, p_device: navigator.userAgent, p_device_at: null, p_client_id: newId() };
      if (photo) a._photo = photo;
      try { localStorage.setItem(`ezb.punchemp.${key}`, emp); } catch (_) { /* ignore */ }
      if (!navigator.onLine) {
        if (!info.offline) return msg('No internet. Punch again when you have signal.');
        a.p_device_at = new Date().toISOString(); const q = loadQ(key); q.push(a); saveQ(key, q); showQ();
        return msg(`Saved on this phone at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. It sends when the internet returns.`, true);
      }
      const { data, error: e } = await send(a);
      if (e) {
        if (/fetch|network|Failed/i.test(errMsg(e)) && info.offline) { a.p_device_at = new Date().toISOString(); const q = loadQ(key); q.push(a); saveQ(key, q); showQ(); return msg('Weak signal: saved on this phone. It sends automatically.', true); }
        return msg(esc(errMsg(e)));
      }
      result(data); if ($('#pp')) $('#pp').value = '';
    } finally { $$('#pin,#pout').forEach(b => b.disabled = false); }
  };
  $('#pin').onclick = () => punch('in');
  $('#pout').onclick = () => punch('out');
}

/* ============================== Punch log (office) ============================== */
async function fetchPunches(from, to) {
  let q = sb.from('punches').select('*').eq('register_key', S.co.key).order('at', { ascending: false }).limit(5000);
  if (from) q = q.gte('at', `${from}T00:00:00+04:00`);
  if (to) q = q.lte('at', `${to}T23:59:59+04:00`);
  const { data, error } = await q; if (error) throw error; return data || [];
}
// pairs each punch in with the next punch out of the same employee
function hoursOf(rows) {
  const by = new Map();
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = r.labourer_id, x = by.get(k) || { name: r.name, emp: r.emp_no, days: new Set(), hours: 0, open: null, outside: 0 };
    if (r.kind === 'in') x.open = r; else if (x.open) { x.hours += (new Date(r.at) - new Date(x.open.at)) / 3600000; x.days.add(dayOf(x.open.at)); x.open = null; }
    if (r.inside === false || r.at_assigned === false) x.outside++;
    by.set(k, x);
  }
  return [...by.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export async function renderPunchLog(main, query) {
  const P = S.period, s = st().punch || {}, owner = !S.co.supOnly && !S.co.rpOnly && (!S.co.tsOnly || S.co.tsManager);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Punch log</h1><p>${esc(coName())}</p></div>
    <div class="row"><button class="btn" id="pcsv">Download CSV</button></div></div>${periodBar()}<p class="muted">Loading punches…</p>`;
  let rows;
  try { rows = await fetchPunches(P.from, P.to); } catch (e) { main.querySelector('p.muted').outerHTML = `<div class="note warn">${esc(errMsg(e))}</div>`; return; }
  const f = keyOf(query.get('q') || '');
  const shown = f ? rows.filter(r => keyOf(`${r.name} ${r.emp_no} ${r.site_name || ''} ${r.assigned_name || ''}`).includes(f)) : rows;
  const H = hoursOf(shown);
  const link = punchLink(S.co.key);
  const selfieCol = !!(s.selfie || s.selfieOut);
  const map = r => r.lat != null ? `<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener">📍 Map</a>` : '';
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Punch log</h1><p>${esc(coName())}</p></div>
    <div class="row"><button class="btn" id="pcsv">Download CSV</button></div></div>
    ${s.on ? `<div class="note">Punch page for employees: <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a> <button class="btn sm" id="pcopy">Copy link</button></div>`
      : `<div class="note warn">Punching is switched off. ${owner ? 'Switch it on in Punch settings below.' : 'Ask the office.'}</div>`}
    ${periodBar()}
    <div class="row" style="margin:8px 0"><input id="pf" placeholder="Filter by name, employee no. or site" value="${esc(query.get('q') || '')}" style="max-width:340px"><button class="btn" id="pfg">Filter</button></div>
    <h2>Hours by employee</h2>
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th class="n">Days</th><th class="n">Hours</th><th class="n">Away from site</th><th>Now</th></tr></thead><tbody>
    ${H.map(x => `<tr><td>${esc(x.name)}</td><td class="small">${esc(x.emp || '')}</td><td class="n">${x.days.size}</td><td class="n">${fmt(x.hours)}</td><td class="n">${x.outside || ''}</td><td class="small">${x.open ? `In since ${esc(dmyT(x.open.at))}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No punches in this period.</td></tr>'}
    </tbody></table></div>
    <h2>All punches <span class="muted small">(latest first)</span></h2>
    <div class="tablewrap"><table id="ptab"><thead><tr><th>Date and time</th><th>Employee</th><th>In / out</th><th>Nearest site</th><th>Today's task</th><th class="n">Accuracy</th><th></th>${selfieCol ? '<th>Selfie</th>' : ''}${owner ? '<th></th>' : ''}</tr></thead><tbody>
    ${shown.map(r => `<tr><td class="nowrap">${esc(dmyT(r.at))}${r.offline ? ' <span class="badge amber">offline</span>' : ''}</td>
      <td>${esc(r.name)}<br><span class="small muted">${esc(r.emp_no || '')}</span></td>
      <td><span class="badge ${r.kind === 'in' ? '' : 'amber'}">${r.kind === 'in' ? 'In' : 'Out'}</span></td>
      <td class="small">${esc(r.site_name || '')}${r.site_distance_m != null ? ` · ${dist(r.site_distance_m)}` : ''}${r.inside === false ? ' <span class="badge red">outside</span>' : r.inside ? ' <span class="badge">inside</span>' : ''}</td>
      <td class="small">${esc(r.assigned_name || '')}${r.assigned_distance_m != null ? ` · ${dist(r.assigned_distance_m)}` : ''}${r.at_assigned === false ? ' <span class="badge red">not at site</span>' : ''}</td>
      <td class="n small">${r.accuracy != null ? '± ' + Math.round(r.accuracy) + ' m' : ''}</td><td class="small">${map(r)}</td>${selfieCol ? `<td data-ph="${r.id}"></td>` : ''}
      ${owner ? `<td><button class="btn sm danger" data-del="${r.id}" title="Delete this punch">✕</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${(owner ? 8 : 7) + (selfieCol ? 1 : 0)}" class="muted">No punches in this period.</td></tr>`}
    </tbody></table></div>
    ${owner ? `<details style="margin-top:18px"><summary><b>Punch settings</b></summary>${settingsHtml(s)}</details>
    <details style="margin-top:10px"><summary><b>Employee PINs</b></summary><div id="pins"><p class="muted">Loading…</p></div></details>` : ''}`;
  bindPeriod(main, () => renderPunchLog(main, query));
  const goF = () => { const q = $('#pf', main).value.trim(); history.replaceState(null, '', location.pathname + (q ? `?q=${encodeURIComponent(q)}` : '')); renderPunchLog(main, new URLSearchParams(q ? { q } : {})); };
  $('#pfg', main).onclick = goF; $('#pf', main).onkeydown = e => { if (e.key === 'Enter') goF(); };
  const cp = $('#pcopy', main); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (_) { toast(link); } };
  $('#pcsv', main).onclick = () => {
    const q = v => { const t = String(v ?? ''); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const lines = [['Date and time', 'Employee no.', 'Name', 'In/out', 'Nearest site', 'Distance (m)', 'Inside site', 'Task site', 'Task distance (m)', 'At task site', 'Accuracy (m)', 'Offline', 'Latitude', 'Longitude'].map(q).join(','),
      ...shown.map(r => [dmyT(r.at), r.emp_no, r.name, r.kind, r.site_name, r.site_distance_m, r.inside, r.assigned_name, r.assigned_distance_m, r.at_assigned, r.accuracy != null ? Math.round(r.accuracy) : '', r.offline, r.lat, r.lng].map(q).join(','))];
    download(`${S.co.key}-punches-${P.from || 'all'}-${P.to || today()}.csv`, lines.join('\r\n'), 'text/csv');
  };
  $$('[data-del]', main).forEach(b => b.onclick = async () => {
    if (!(await confirmBox('Delete this punch? It cannot be brought back.', 'Delete', true))) return;
    const { error } = await sb.from('punches').delete().eq('register_key', S.co.key).eq('id', b.dataset.del);
    if (error) return toast(errMsg(error), true);
    toast('Punch deleted'); renderPunchLog(main, query);
  });
  if (owner) { bindSettings(main, () => renderPunchLog(main, query)); loadPins(main); }
  if (selfieCol) loadSelfies(main, shown.map(r => r.id));
}
// selfies load after the table, 200 at a time; tap a photo to see it large
async function loadSelfies(main, ids) {
  const shots = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from('punch_photos').select('punch_id,photo').eq('register_key', S.co.key).in('punch_id', ids.slice(i, i + 200));
    if (error) return;
    for (const p of data || []) shots.set(String(p.punch_id), p.photo);
  }
  $$('[data-ph]', main).forEach(td => {
    const ph = shots.get(td.dataset.ph);
    td.innerHTML = ph ? `<img src="${esc(ph)}" alt="Selfie" style="width:36px;height:48px;object-fit:cover;border-radius:6px;cursor:zoom-in">` : '<span class="small muted">none</span>';
    const im = td.querySelector('img'); if (im) im.onclick = () => {
      const row = td.closest('tr');
      modal(`<div style="text-align:center"><img src="${esc(ph)}" alt="Selfie" style="width:240px;max-width:100%;border-radius:10px"><p class="small">${row ? esc(row.cells[1].innerText.replace(/\n/g, ' · ')) + ' · ' + esc(row.cells[0].innerText) : ''}</p>
        <button class="btn" data-close>Close</button></div>`);
    };
  });
}

function settingsHtml(s) {
  const ck = (k, l, def, hint) => `<label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" data-ps="${k}" ${(s[k] ?? def) ? 'checked' : ''}> ${l}${hint ? ` <span class="hint">${hint}</span>` : ''}</label>`;
  return `<div class="grid" style="grid-template-columns:1fr;gap:6px;margin-top:10px">
    ${ck('on', 'Punching switched on', false)}
    ${ck('pin', 'Ask for a 4-digit PIN', false, 'set each employee\'s PIN below')}
    ${ck('gps', 'Record location (GPS) with every punch', true)}
    ${ck('offline', 'Allow punching without internet (sent later, up to 7 days)', false)}
    ${ck('tasks', 'Use daily site tasks (check the employee is at today\'s site)', false)}
    ${ck('taskStrict', 'Refuse a punch away from today\'s site', false)}
    ${ck('selfie', 'Take a selfie at punch in', false, 'front camera; the punch is not saved without it')}
    ${ck('selfieOut', 'Take a selfie at punch out too', false)}
    <div class="row" style="gap:10px;flex-wrap:wrap">
      <label class="f">Phone accuracy limit (m)<input type="number" min="10" max="2000" data-pn="maxAcc" value="${esc(s.maxAcc ?? 50)}"></label>
      <label class="f">Computer accuracy limit (m)<input type="number" min="10" max="5000" data-pn="maxAccPc" value="${esc(s.maxAccPc ?? 200)}"></label>
      <label class="f">Keep selfies for (days)<input type="number" min="7" max="3650" data-pn="selfieDays" value="${esc(s.selfieDays ?? 90)}"></label></div>
    <div><button class="btn primary" id="psave">Save punch settings</button></div></div>`;
}
function bindSettings(main, again) {
  const b = $('#psave', main); if (!b) return;
  b.onclick = async () => {
    const p = { ...(st().punch || {}) };
    $$('[data-ps]', main).forEach(i => { p[i.dataset.ps] = i.checked; });
    $$('[data-pn]', main).forEach(i => { const v = parseInt(i.value, 10); if (v > 0) p[i.dataset.pn] = v; else delete p[i.dataset.pn]; });
    b.disabled = true;
    try { await saveSettings({ ...st(), punch: p }); toast('Punch settings saved'); again(); } catch (e) { toast(errMsg(e), true); b.disabled = false; }
  };
}
async function loadPins(main) {
  const el = $('#pins', main); if (!el) return;
  const { data, error } = await sb.rpc('ezb_punch_pins', { k: S.co.key });
  if (error) { el.innerHTML = `<div class="note warn">${esc(errMsg(error))}</div>`; return; }
  const set = new Map((data || []).map(r => [r.labourer_id, r.set_at]));
  const L = labourers();
  el.innerHTML = `<p class="small muted">Employee punch with their employee number${(st().punch || {}).pin ? ' and this PIN' : ''}. The PIN is stored scrambled; nobody can read it back, only set a new one.</p>
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>PIN</th><th>New PIN</th><th></th></tr></thead><tbody>
    ${L.map(l => `<tr data-lid="${l.id}"><td>${esc(l.d.name)}</td><td class="small">${esc(l.d.empNo || '')}${l.d.empNo ? '' : ' <span class="badge red">no emp no.</span>'}</td>
      <td class="small">${set.has(l.id) ? `Set ${esc(dmyT(set.get(l.id)))}` : '<span class="muted">not set</span>'}</td>
      <td><input inputmode="numeric" maxlength="4" style="width:90px" data-pinin></td>
      <td class="nowrap"><button class="btn sm" data-pinset>Set</button>${set.has(l.id) ? ' <button class="btn sm" data-pinclr>Clear</button>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No employees yet. Add them in HR → Employees.</td></tr>'}
    </tbody></table></div>`;
  $$('tr[data-lid]', el).forEach(tr => {
    const id = tr.dataset.lid, inp = $('[data-pinin]', tr);
    const run = async pin => { const { error: e } = await sb.rpc('ezb_punch_set_pin', { k: S.co.key, p_labourer: id, p_pin: pin }); if (e) return toast(errMsg(e), true); toast(pin ? 'PIN set' : 'PIN cleared'); loadPins(main); };
    $('[data-pinset]', tr).onclick = () => { const v = String(inp.value || '').trim(); if (!/^\d{4}$/.test(v)) return toast('The PIN must be 4 digits.', true); run(v); };
    const c = $('[data-pinclr]', tr); if (c) c.onclick = async () => { if (await confirmBox('Clear this PIN? The employee cannot punch until a new one is set (when PINs are required).', 'Clear')) run(''); };
  });
}

/* ============================== Site tasks (office) ============================== */
export function renderSiteTasks(main, query) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const L = labourers(), PR = projects();
  const tasks = live().filter(x => x.d.type === 'task' && x.d.date === date);
  const taskOf = id => tasks.find(t => t.d.labourerId === id);
  const prev = (() => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
  const opt = (pid) => `<option value="">— no site —</option>${PR.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.d.name)}${p.d.siteLat ? '' : ' (no location)'}</option>`).join('')}`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Site tasks</h1><p>Which site each employee works at on ${esc(dmy(date))}. With daily site tasks switched on in Punch settings, each punch is checked against this site.</p></div></div>
    <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px"><label class="f">Date<input type="date" id="tdate" value="${esc(date)}"></label>
      <button class="btn" id="tcopy" title="Give everyone the same site as on ${esc(dmy(prev))}">Copy from ${esc(dmy(prev))}</button>
      <label class="f">Set everyone to<select id="tall">${opt('')}</select></label></div>
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>Site on ${esc(dmy(date))}</th></tr></thead><tbody>
    ${L.map(l => `<tr data-lid="${l.id}"><td>${esc(l.d.name)}</td><td class="small">${esc(l.d.empNo || '')}</td><td><select data-tsel>${opt(taskOf(l.id) ? taskOf(l.id).d.projectId : '')}</select></td></tr>`).join('') || '<tr><td colspan="3" class="muted">No employees yet.</td></tr>'}
    </tbody></table></div>
    <div class="row" style="margin-top:10px"><button class="btn primary" id="tsave">Save site tasks</button></div>
    <h2 style="margin-top:24px">Site locations</h2>
    <p class="small muted">Punches are matched to the nearest site within its radius. Stand at the site and press <b>Use my location</b>, or paste the latitude and longitude from Google Maps.</p>
    <div class="tablewrap"><table><thead><tr><th>Site / project</th><th>Latitude</th><th>Longitude</th><th>Radius (m)</th><th></th></tr></thead><tbody>
    ${PR.map(p => `<tr data-pid="${p.id}"><td>${esc(p.d.name)}</td><td><input data-k="siteLat" value="${esc(p.d.siteLat ?? '')}" style="width:130px" inputmode="decimal"></td><td><input data-k="siteLng" value="${esc(p.d.siteLng ?? '')}" style="width:130px" inputmode="decimal"></td><td><input data-k="siteRadius" value="${esc(p.d.siteRadius ?? 200)}" style="width:80px" inputmode="numeric"></td>
      <td class="nowrap"><button class="btn sm" data-here>Use my location</button> <button class="btn sm primary" data-psave>Save</button>${p.d.siteLat ? ` <a class="small" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${esc(p.d.siteLat)},${esc(p.d.siteLng)}">📍 Map</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No projects yet. Add them in HR → Site projects.</td></tr>'}
    </tbody></table></div>`;
  const reload = d => { history.replaceState(null, '', location.pathname + `?date=${d}`); renderSiteTasks(main, new URLSearchParams({ date: d })); };
  $('#tdate', main).onchange = e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) reload(e.target.value); };
  $('#tall', main).onchange = e => { $$('[data-tsel]', main).forEach(s => s.value = e.target.value); S.dirty = true; };
  $$('[data-tsel]', main).forEach(s => s.onchange = () => { S.dirty = true; });
  $('#tcopy', main).onclick = () => {
    const pt = live().filter(x => x.d.type === 'task' && x.d.date === prev);
    if (!pt.length) return toast(`No site tasks on ${dmy(prev)}.`, true);
    $$('tr[data-lid]', main).forEach(tr => { const t = pt.find(x => x.d.labourerId === tr.dataset.lid); if (t) $('[data-tsel]', tr).value = t.d.projectId || ''; });
    S.dirty = true; toast('Copied. Press Save site tasks.');
  };
  $('#tsave', main).onclick = async e => {
    const b = e.target; b.disabled = true; let n = 0;
    try {
      for (const tr of $$('tr[data-lid]', main)) {
        const lid = tr.dataset.lid, pid = $('[data-tsel]', tr).value, t = taskOf(lid), l = L.find(x => x.id === lid), p = PR.find(x => x.id === pid);
        if (!pid && t) { await patchDoc(t.id, { deleted: true, updatedAt: new Date().toISOString() }); n++; continue; }
        if (!pid || (t && t.d.projectId === pid)) continue;
        const d = { ...(t ? t.d : {}), type: 'task', date, labourerId: lid, labourer: l ? l.d.name : '', empNo: l ? l.d.empNo || '' : '', projectId: pid, project: p ? p.d.name : '' };
        delete d.deleted;
        await saveDoc(t ? t.id : 'tk_' + newId(), d, t ? t.version : null); n++;
      }
      S.dirty = false; toast(n ? `${n} site task${n === 1 ? '' : 's'} saved` : 'Nothing changed'); reload(date);
    } catch (er) { toast(errMsg(er), true); b.disabled = false; }
  };
  $$('tr[data-pid]', main).forEach(tr => {
    const p = PR.find(x => x.id === tr.dataset.pid), g = k => $(`[data-k="${k}"]`, tr);
    $('[data-here]', tr).onclick = () => {
      if (!navigator.geolocation) return toast('This device cannot give a location.', true);
      toast('Getting your location…');
      navigator.geolocation.getCurrentPosition(pos => { g('siteLat').value = pos.coords.latitude.toFixed(6); g('siteLng').value = pos.coords.longitude.toFixed(6); toast(`Location found (± ${Math.round(pos.coords.accuracy)} m). Press Save.`); },
        () => toast('Could not get your location. Allow location and try again.', true), { enableHighAccuracy: true, timeout: 20000 });
    };
    $('[data-psave]', tr).onclick = async () => {
      const lat = g('siteLat').value.trim(), lng = g('siteLng').value.trim(), rad = g('siteRadius').value.trim();
      const okN = (v, lo, hi) => v === '' || (/^-?\d+(\.\d+)?$/.test(v) && +v >= lo && +v <= hi);
      if (!okN(lat, -90, 90) || !okN(lng, -180, 180) || (lat === '') !== (lng === '')) return toast('Enter both latitude and longitude as numbers (for example 25.4052 and 55.5136), or leave both empty.', true);
      if (rad !== '' && !(/^\d+$/.test(rad) && +rad >= 20 && +rad <= 5000)) return toast('Radius: 20 to 5000 metres.', true);
      const d = { ...p.d }; if (lat === '') { delete d.siteLat; delete d.siteLng; } else { d.siteLat = lat; d.siteLng = lng; } d.siteRadius = rad === '' ? 200 : +rad;
      try { await saveDoc(p.id, d, p.version); toast('Site location saved'); renderSiteTasks(main, new URLSearchParams({ date })); } catch (er) { toast(errMsg(er), true); }
    };
  });
}
