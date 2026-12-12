// Employee accommodation (feature 'accom', off unless ticked): camps → rooms → numbered beds, and who sleeps where.
// Camps, rooms and bed numbers are company settings (settings.accom.camps). Each stay is a document
// { type:'bedstay', staffId, staffName, empNo, bed, from, to, endReason, keepOnLeave } — a bed is occupied while a stay
// runs (from ≤ day < to). Approved leave (HR Leave) makes the bed vacant for those days unless the stay keeps it;
// a stay with an end date shows the bed as "going vacant"; a stay that starts later shows it as reserved.
import { S, sb, E, $, $$, esc, fdate, today, toast, errMsg, st, coName, saveSettings, saveDoc, modal, confirmBox, fmt } from './core.js';
import { go, base } from './ui.js';

const { clean, keyOf } = E;
const SOON = 30;   // days ahead counted as "going vacant"
const live = t => E.liveDocs(S.co.docs).filter(x => x.d.type === t);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const cfg = () => st().accom || { camps: [] };
const camps = () => cfg().camps || [];
// group-wide (settings.accom.groupWide): this company only keeps the camps and the stays; the employees and their leave
// come from every company of its group (registry "group"), read with the login's own access. Employees ids are "<company>:<id>".
const EXT = { at: 0, key: '', staff: [], leave: [], byId: new Map(), cos: [] };
const GW = () => !!cfg().groupWide;
async function loadGroup(force) {
  if (!GW() || (!force && EXT.key === S.co.key && Date.now() - EXT.at < 60e3)) return;
  const g = clean(st().group); if (!g) return;
  // staff of the group through the database function (works for logins of this company only, with no access to the others)
  { const rows = []; let ok = true;
    for (let off = 0; ; off += 1000) { const { data, error } = await sb.rpc('ezb_accom_group', { p_key: S.co.key }).range(off, off + 999); if (error) { ok = false; break; } if (!data || !data.length) break; rows.push(...data); if (data.length < 1000) break; }
    if (ok && rows.length) {
      const live2 = rows.filter(r => r.data && r.data.deleted !== true), names = Object.fromEntries(rows.map(r => [r.register_key, r.company]));
      EXT.staff = live2.filter(r => r.data.type === 'labourer' && !(r.data.outside && r.data.srcKey)).map(r => ({ id: `${r.register_key}:${r.id}`, d: r.data, coName: r.company }));
      EXT.leave = live2.filter(r => r.data.type === 'leave').map(r => ({ id: `${r.register_key}:${r.id}`, d: { ...r.data, empId: r.data.empId && `${r.register_key}:${r.data.empId}`, labourerId: r.data.labourerId && `${r.register_key}:${r.data.labourerId}` } }));
      EXT.byId = new Map(EXT.staff.map(x => [x.id, x])); EXT.cos = Object.values(names); EXT.at = Date.now(); EXT.key = S.co.key; return;
    } }
  const { data: regs } = await sb.from('docs').select('register_key,group:data->>group,name:data->>companyName').eq('path', 'registry');
  const keys = [...new Set((regs || []).filter(r => clean(r.group) === g && r.register_key !== S.co.key).map(r => r.register_key))];
  const names = Object.fromEntries((regs || []).map(r => [r.register_key, r.name]));
  const rows = [];
  for (const t of ['labourer', 'leave']) for (let off = 0; ; off += 1000) {
    const { data, error } = await sb.from('docs').select('register_key,id,data').in('register_key', keys).like('path', 'data/users/%').eq('data->>type', t).range(off, off + 999);
    if (error || !data || !data.length) break; rows.push(...data); if (data.length < 1000) break; }
  const live2 = rows.filter(r => r.data && r.data.deleted !== true);
  EXT.staff = live2.filter(r => r.data.type === 'labourer' && !(r.data.outside && r.data.srcKey)).map(r => ({ id: `${r.register_key}:${r.id}`, d: r.data, coName: names[r.register_key] || r.register_key }));
  EXT.leave = live2.filter(r => r.data.type === 'leave').map(r => ({ id: `${r.register_key}:${r.id}`, d: { ...r.data, empId: r.data.empId && `${r.register_key}:${r.data.empId}`, labourerId: r.data.labourerId && `${r.register_key}:${r.data.labourerId}` } }));
  EXT.byId = new Map(EXT.staff.map(x => [x.id, x])); EXT.cos = keys.map(k => names[k] || k); EXT.at = Date.now(); EXT.key = S.co.key;
}
const who = id => GW() ? EXT.byId.get(id) : S.co.byId.get(id);
const leaves = () => GW() ? EXT.leave : leaves();
const staffAll = () => GW() ? EXT.staff : live('labourer');
const staffActive = () => staffAll().filter(x => x.d.active !== false && !['Exited', 'Absconded'].includes(x.d.hrStatus));
const coOf = l => clean(l && l.d.visaSponsor) || (l && l.coName) || coName();
const MOVE_WHY = ['Room change', 'Transfer to another camp', 'Project or site change', 'Employee request', 'Room closed or repairs', 'Other'];
const REASONS = ['Transfer to another camp', 'Visa cancelled', 'Final exit', 'Absconded', 'Moved out (own accommodation)', 'Other'];

/** every bed: { bed, camp, room } in camp / room order */
export function allBeds() { const out = []; for (const c of camps()) for (const r of c.rooms || []) for (const b of r.beds || []) out.push({ bed: b, camp: c, room: r.no }); return out; }
const stays = () => live('bedstay');
const roomKey = x => `${x.camp.id}|${x.room}`;
const roomsAll = () => camps().flatMap(c => (c.rooms || []).map(r => ({ key: `${c.id}|${r.no}`, camp: c, room: r.no, beds: r.beds || [] })));
// a bed is free for a move from day d when no stay runs on d or starts later
const freeFrom = (b, d) => !stays().some(x => x.d.bed === b && (!x.d.to || x.d.to > d));
const newStayDoc = (st0, bed, from, extra = {}) => ({ type: 'bedstay', staffId: st0.staffId, staffName: st0.staffName, empNo: st0.empNo || '', bed, from, to: '', endReason: '', keepOnLeave: !!st0.keepOnLeave, ...extra });
const sid = () => `bs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** move one person (their current stay) to another bed from day `when` */
async function moveStay(stay, toBed, when, why) {
  if (when < stay.d.from) throw new Error(`${stay.d.staffName}: the date is before the stay started (${fdate(stay.d.from)})`);
  await saveDoc(stay.id, { ...stay.d, to: when, endReason: `Moved to ${toBed}${why ? ` · ${why}` : ''}` }, stay.version);
  await saveDoc(sid(), newStayDoc(stay.d, toBed, when, { moveFrom: stay.d.bed, moveReason: why || '' }));
}
/** two people change beds with each other from day `when` */
async function swapStays(a, b, when, why) {
  for (const x of [a, b]) if (when < x.d.from) throw new Error(`${x.d.staffName}: the date is before the stay started (${fdate(x.d.from)})`);
  await saveDoc(a.id, { ...a.d, to: when, endReason: `Swapped with ${b.d.staffName} (${b.d.bed})${why ? ` · ${why}` : ''}` }, a.version);
  await saveDoc(b.id, { ...b.d, to: when, endReason: `Swapped with ${a.d.staffName} (${a.d.bed})${why ? ` · ${why}` : ''}` }, b.version);
  await saveDoc(sid(), newStayDoc(a.d, b.d.bed, when, { moveFrom: a.d.bed, moveReason: why ? `Swap · ${why}` : 'Swap' }));
  await saveDoc(sid(), newStayDoc(b.d, a.d.bed, when, { moveFrom: b.d.bed, moveReason: why ? `Swap · ${why}` : 'Swap' }));
}
const staysOfBed = b => stays().filter(x => x.d.bed === b).sort((a, c) => (a.d.from || '').localeCompare(c.d.from || ''));
const runs = (x, d) => x.d.from <= d && (!x.d.to || x.d.to > d);
export const stayOfStaff = (id, d = today()) => stays().find(x => x.d.staffId === id && runs(x, d));
function leaveOn(id, d) {
  return leaves().find(x => (x.d.empId === id || x.d.labourerId === id) && x.d.status === 'Approved' && x.d.from <= d && d <= (x.d.to || x.d.rejoin || x.d.from));
}
function leaveSoon(id, d) {
  const end = addDays(d, SOON);
  return leaves().filter(x => (x.d.empId === id || x.d.labourerId === id) && x.d.status === 'Approved' && x.d.from > d && x.d.from <= end).sort((a, b) => a.d.from.localeCompare(b.d.from))[0];
}
/** state of one bed on a day: occupied | soon | leave | vacant | reserved, with the person and the reason */
export function bedState(b, d) {
  const all = staysOfBed(b), cur = all.find(x => runs(x, d)), next = all.find(x => x.d.from > d);
  if (cur) {
    const l = who(cur.d.staffId), lv = leaveOn(cur.d.staffId, d);
    if (lv && !cur.d.keepOnLeave) return { st: 'leave', stay: cur, l, why: `${cur.d.staffName} on leave, returns ${fdate(lv.d.returnDate || lv.d.rejoin || addDays(lv.d.to, 1))}` };
    if (l && ['Exited', 'Absconded'].includes(l.d.hrStatus)) return { st: 'soon', stay: cur, l, why: `${l.d.hrStatus}: release the bed` };
    if (cur.d.to && cur.d.to <= addDays(d, SOON)) return { st: 'soon', stay: cur, l, why: `${cur.d.endReason || 'Leaving'} on ${fdate(cur.d.to)}` };
    const ls = !cur.d.keepOnLeave && leaveSoon(cur.d.staffId, d);
    if (ls) return { st: 'soon', stay: cur, l, why: `${ls.d.kind && ls.d.kind !== 'leave' ? ls.d.kind : 'Annual'} leave from ${fdate(ls.d.from)}` };
    return { st: 'occupied', stay: cur, l, why: '' };
  }
  if (next) return { st: 'reserved', stay: next, l: who(next.d.staffId), why: `${next.d.staffName} from ${fdate(next.d.from)}` };
  const last = all.filter(x => x.d.to && x.d.to <= d).pop();
  return { st: 'vacant', why: last ? `since ${fdate(last.d.to)}` : '' };
}

/* ---------------- page ---------------- */
export async function renderAccom(main, query) {
  if (GW() && (EXT.key !== S.co.key || Date.now() - EXT.at > 60e3)) { main.innerHTML = '<p class="muted">Loading employees of the group companies…</p>'; try { await loadGroup(); } catch (e) { toast(errMsg(e), true); } }
  const tab = query.get('tab') || 'board', d = /^\d{4}-\d{2}-\d{2}$/.test(query.get('d') || '') ? query.get('d') : today();
  document.title = `Employee accommodation | ${coName()} | Basix`;
  const url = (t, extra = '') => `${base()}/accommodation?tab=${t}${extra}`;
  const tabs = `<div class="row noprint" style="gap:6px;margin-bottom:12px;flex-wrap:wrap">${[['board', 'Bed board'], ['staff', 'Employee list'], ['summary', 'All camps'], ['transfer', 'Transfer'], ['project', 'Rent by project'], ['soon', 'Going vacant'], ['setup', 'Camps, rooms and bed numbers']].map(([k, l]) => `<a class="btn ${tab === k ? 'primary' : ''}" data-link href="${url(k)}">${l}</a>`).join('')}</div>`;
  const head = `<div class="pagehead"><div class="grow"><h1>Employee accommodation</h1><p>${esc(GW() ? clean(st().group) || coName() : coName())} · ${camps().length} camps · ${allBeds().length} beds${GW() ? ` · employees of ${EXT.cos.length} companies (${staffAll().length})` : ''}</p></div>${GW() ? '<button class="btn noprint" id="acrel">↻ Reload employees</button>' : ''}</div>${tabs}`;
  setTimeout(() => { const r = $('#acrel', main); if (r) r.onclick = async () => { await loadGroup(true); renderAccom(main, query); }; }, 0);
  if (tab === 'setup' || !camps().length) return setup(main, head, !camps().length && tab !== 'setup');
  if (tab === 'summary') return summary(main, head, d);
  if (tab === 'staff') return staffTab(main, head, query, d);
  if (tab === 'soon') return soonList(main, head, d);
  if (tab === 'transfer') return transferTab(main, head, query, d);
  if (tab === 'project') return projectTab(main, head, query);
  return board(main, head, query, d);
}

const COLORS = { occupied: ['#e8efff', '#1d4ed8', 'Occupied'], soon: ['#fff4e0', '#b54708', 'Going vacant'], leave: ['#e7f6ec', '#067647', 'Vacant (employees on leave)'], vacant: ['#e7f6ec', '#067647', 'Vacant'], reserved: ['#f3e8ff', '#7e22ce', 'Reserved'] };
function board(main, head, query, d) {
  const C = camps(), cid = C.some(c => c.id === query.get('c')) ? query.get('c') : C[0].id, camp = C.find(c => c.id === cid);
  const coF = query.get('co') || '', q = clean(query.get('q') || '').toLowerCase();
  const cos = [...new Set(staffAll().map(coOf))].sort();
  const keep = (b, s) => (!coF || (s.l && coOf(s.l) === coF)) && (!q || b.toLowerCase().includes(q) || (s.stay && `${s.stay.d.staffName} ${s.stay.d.empNo}`.toLowerCase().includes(q)));
  const cnt = { occupied: 0, soon: 0, leave: 0, vacant: 0, reserved: 0 };
  const roomsH = (camp.rooms || []).map(r => {
    const tiles = (r.beds || []).map(b => { const s = bedState(b, d); cnt[s.st]++; if (!keep(b, s)) return ''; const [bg, bd] = COLORS[s.st];
      return `<button class="bedt" data-bed="${esc(b)}" style="text-align:left;border:0;border-left:4px solid ${bd};background:${bg};border-radius:7px;padding:6px 8px;font:inherit;font-size:12px;cursor:pointer;min-height:62px;color:#1b1f24">
        <span style="font-weight:700">${esc(b)}</span><br>${s.stay && s.st !== 'reserved' ? `<b>${esc(s.stay.d.staffName)}</b>${s.l && s.l.d.trade ? ` · ${esc(s.l.d.trade)}` : ''}<br><span style="font-size:10.5px;font-weight:700;background:#fff;border-radius:8px;padding:1px 6px">${esc(coOf(s.l))}</span>` : `<b style="color:${bd}">${s.st === 'reserved' ? 'Reserved' : 'Vacant'}</b>`}
        ${s.why ? `<br><span style="color:${bd};font-weight:600">${esc(s.why)}</span>` : ''}</button>`; }).join('');
    return tiles ? `<div class="panel" style="padding:10px"><div style="display:flex;justify-content:space-between;margin-bottom:8px"><b>Room ${esc(r.no)}</b><span class="small muted">${(r.beds || []).length} beds${+r.rent ? ` · AED ${fmt(+r.rent)}/month · ${fmt(+r.rent / ((r.beds || []).length || 1))}/bed` : ''}</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${tiles}</div></div>` : ''; }).join('');
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">${C.map(c => `<a class="btn sm ${c.id === cid ? 'primary' : ''}" data-link href="${base()}/accommodation?tab=board&c=${esc(c.id)}&d=${d}${coF ? '&co=' + encodeURIComponent(coF) : ''}">${esc(c.name)}</a>`).join('')}</div>
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f" style="max-width:170px">Show the camp on<input type="date" id="acd" value="${d}"></label>
      <label class="f" style="max-width:240px">Company<select id="acco"><option value="">All companies</option>${cos.map(c => `<option ${c === coF ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="f" style="flex:1;min-width:200px">Find a bed number or a person<input id="acq" type="search" value="${esc(query.get('q') || '')}" placeholder="e.g. C1-101-2 or Ravi"></label>
      <button class="btn" id="aclabels">Print bed labels</button><button class="btn" id="accsv">Download beds (CSV)</button></div>
    <div class="row" style="gap:14px;flex-wrap:wrap;font-size:13px;margin-bottom:10px">${Object.entries(COLORS).filter(([k]) => k !== 'leave').map(([k, [bg, bd, l]]) => `<span><i style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${bd};vertical-align:-1px;margin-right:5px"></i>${l}: <b>${k === 'vacant' ? cnt.vacant + cnt.leave : cnt[k]}</b></span>`).join('')}</div>
    <h2 style="margin-top:4px">${esc(camp.name)}${camp.location ? ` · ${esc(camp.location)}` : ''} <span class="small muted">on ${fdate(d)}</span></h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px">${roomsH || '<p class="muted">No beds match.</p>'}</div>`;
  const nav = (extra = {}) => { const p = new URLSearchParams({ tab: 'board', c: cid, d: $('#acd', main).value || d }); const co = $('#acco', main).value, qq = $('#acq', main).value.trim(); if (co) p.set('co', co); if (qq) p.set('q', qq); for (const [k, v] of Object.entries(extra)) p.set(k, v); go(`${base()}/accommodation?${p}`, true); };
  $('#acd', main).onchange = () => nav(); $('#acco', main).onchange = () => nav();
  $('#acq', main).onkeydown = e => { if (e.key !== 'Enter') return; const v = e.target.value.trim().toLowerCase(); const hit = allBeds().find(x => x.bed.toLowerCase() === v) || allBeds().find(x => { const s = bedState(x.bed, d); return s.stay && s.stay.d.staffName.toLowerCase().includes(v); });
    if (hit && hit.camp.id !== cid) return go(`${base()}/accommodation?tab=board&c=${hit.camp.id}&d=${d}&q=${encodeURIComponent(e.target.value.trim())}`, true); nav(); };
  $$('[data-bed]', main).forEach(b => b.onclick = () => bedDialog(b.dataset.bed, d, () => renderAccom(main, new URLSearchParams(location.search))));
  $('#aclabels', main).onclick = () => printLabels(camp, d);
  $('#accsv', main).onclick = () => downloadBeds(d);
}

function bedDialog(b, d, redraw) {
  const loc = allBeds().find(x => x.bed === b), s = bedState(b, d), hist = staysOfBed(b).slice().reverse();
  const free = staffActive().filter(l => !stayOfStaff(l.id, d)).sort((a, c) => String(a.d.name).localeCompare(String(c.d.name)));
  const vacantBeds = allBeds().filter(x => x.bed !== b && ['vacant'].includes(bedState(x.bed, d).st));
  const [bg, bd, lab] = COLORS[s.st];
  const m = modal(`<h2 style="margin-top:0">Bed ${esc(b)}</h2>
    <p class="small muted">${esc(loc.camp.name)} · Room ${esc(loc.room)}</p>
    <div style="border-left:4px solid ${bd};background:${bg};border-radius:8px;padding:8px 12px;color:#1b1f24"><b>${esc(lab)}</b>${s.stay ? ` · ${esc(s.stay.d.staffName)} (${esc(s.stay.d.empNo || '')}) · ${esc(coOf(s.l))}` : ''}${s.why ? `<br>${esc(s.why)}` : ''}</div>
    ${s.stay && s.st !== 'reserved' ? `<h3>Transfer to another room or bed</h3>
      <div class="grid"><label class="f">Transfer date<input type="date" id="btd" value="${d}"></label>
        <label class="f">To room<select id="btroom"><option value="">Choose room…</option>${roomsAll().map(r => { const v = r.beds.filter(x => x !== b && freeFrom(x, d)).length; return `<option value="${esc(r.key)}" ${v ? '' : 'disabled'}>${esc(r.camp.name)} · Room ${esc(r.room)} (${v} vacant)</option>`; }).join('')}</select></label>
        <label class="f">To bed<select id="btbed"><option value="">First vacant bed</option></select></label>
        <label class="f">Reason<select id="btwhy">${MOVE_WHY.map(r => `<option>${r}</option>`).join('')}</select></label></div>
      <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap;align-items:flex-end"><button class="btn primary" id="btgo">Transfer</button>
        <span class="small muted">or swap beds with</span><select id="bswap" style="max-width:260px"><option value="">Choose a person…</option>${stays().filter(x => runs(x, d) && x.id !== s.stay.id).map(x => { const lc = allBeds().find(y => y.bed === x.d.bed); return [x, lc]; }).filter(([, lc]) => lc).sort((p, q) => p[1].bed.localeCompare(q[1].bed, undefined, { numeric: true })).map(([x, lc]) => `<option value="${esc(x.id)}">${esc(x.d.bed)} · ${esc(x.d.staffName)} · ${esc(lc.camp.name)}</option>`).join('')}</select><button class="btn" id="bswapgo">Swap</button></div>
      <h3>Release the bed (leaving)</h3>
      <div class="grid"><label class="f">Date<input type="date" id="bmd" value="${d}"></label>
        <label class="f">Reason<select id="bmr">${REASONS.filter(r => r !== 'Transfer to another camp').map(r => `<option>${r}</option>`).join('')}</select></label></div>
      <label class="check" style="margin-top:6px"><input type="checkbox" id="bkeep" ${s.stay.d.keepOnLeave ? 'checked' : ''}> Keep this bed for ${esc(s.stay.d.staffName)} while on leave</label>
      <div class="row" style="gap:8px;margin-top:10px"><button class="btn" id="bmgo">Release bed</button><button class="btn" id="bkeepgo">Save leave setting</button></div>` : ''}
    ${s.st === 'vacant' || s.st === 'leave' ? `<h3>Assign this bed</h3>
      <div class="grid"><label class="f wide">Employees (without a bed on that day)<input id="bas" list="dl-bas" placeholder="Type a name or employee no."><datalist id="dl-bas">${free.map(l => `<option value="${esc(`${l.d.name} · ${l.d.empNo || ''} · ${coOf(l)}`)}">`).join('')}</datalist></label>
        <label class="f">From<input type="date" id="baf" value="${d}"></label>
        <label class="f">Until (optional)<input type="date" id="bat" value="${s.st === 'leave' ? '' : ''}"></label></div>
      ${s.st === 'leave' ? '<p class="small muted">The owner of this bed is on leave: set "Until" to the day before they return.</p>' : ''}
      <button class="btn primary" id="bago" style="margin-top:8px">Assign</button>` : ''}
    ${s.st === 'reserved' ? `<div class="row" style="margin-top:10px"><button class="btn" id="bcancel">Cancel this reservation</button></div>` : ''}
    <h3>History</h3>${hist.length ? `<table><tbody>${hist.map(x => `<tr><td>${esc(x.d.staffName)} <span class="small muted">${esc(x.d.empNo || '')}</span></td><td class="small">${fdate(x.d.from)} → ${x.d.to ? fdate(x.d.to) : 'now'}</td><td class="small">${esc(x.d.endReason || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No one has used this bed yet.</p>'}
    <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`, { wide: true });
  const done = msg => { m.close(); toast(msg); redraw(); };
  const newStay = (l, bed, from, to) => saveDoc(`bs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { type: 'bedstay', staffId: l.id, staffName: l.d.name, empNo: l.d.empNo || '', bed, from, to: to || '', endReason: '', keepOnLeave: false });
  const bm = $('#bmgo', m.el); if (bm) bm.onclick = async () => {
    const when = $('#bmd', m.el).value, to = '', why = $('#bmr', m.el).value;
    if (!when) return toast('Choose the date', true);
    if (when < s.stay.d.from) return toast('The date is before this stay started', true);
    try { await saveDoc(s.stay.id, { ...s.stay.d, to: when, endReason: to ? `Moved to ${to}` : why }, s.stay.version);
      if (to) { const l = who(s.stay.d.staffId); await newStay(l || { id: s.stay.d.staffId, d: { name: s.stay.d.staffName, empNo: s.stay.d.empNo } }, to, when, ''); }
      done(to ? `${s.stay.d.staffName} moves to ${to} on ${fdate(when)}` : `Bed ${b} is free from ${fdate(when)}`); } catch (e) { toast(errMsg(e), true); }
  };
  const tr = $('#btroom', m.el); if (tr) {
    const fill = () => { const r = roomsAll().find(x => x.key === tr.value), when = $('#btd', m.el).value || d;
      $('#btbed', m.el).innerHTML = `<option value="">First vacant bed</option>${r ? r.beds.filter(x => x !== b && freeFrom(x, when)).map(x => `<option>${esc(x)}</option>`).join('') : ''}`; };
    tr.onchange = fill; $('#btd', m.el).onchange = fill;
    $('#btgo', m.el).onclick = async () => {
      const when = $('#btd', m.el).value, r = roomsAll().find(x => x.key === tr.value); if (!when) return toast('Choose the transfer date', true); if (!r) return toast('Choose the room', true);
      const to = $('#btbed', m.el).value || r.beds.find(x => x !== b && freeFrom(x, when)); if (!to) return toast(`No vacant bed in Room ${r.room} from ${fdate(when)}`, true);
      try { await moveStay(s.stay, to, when, $('#btwhy', m.el).value); done(`${s.stay.d.staffName} → ${to} (${r.camp.name} · Room ${r.room}) from ${fdate(when)}`); } catch (e) { toast(errMsg(e), true); }
    };
    $('#bswapgo', m.el).onclick = async () => {
      const o = stays().find(x => x.id === $('#bswap', m.el).value), when = $('#btd', m.el).value; if (!o) return toast('Choose who to swap with', true); if (!when) return toast('Choose the transfer date', true);
      if (!(await confirmBox(`Swap beds from ${fdate(when)}: ${esc(s.stay.d.staffName)} → ${esc(o.d.bed)} and ${esc(o.d.staffName)} → ${esc(b)}?`, 'Swap'))) return;
      try { await swapStays(s.stay, o, when, $('#btwhy', m.el).value); done(`Swapped: ${s.stay.d.staffName} ↔ ${o.d.staffName}`); } catch (e) { toast(errMsg(e), true); }
    };
  }
  const bk = $('#bkeepgo', m.el); if (bk) bk.onclick = async () => { try { await saveDoc(s.stay.id, { ...s.stay.d, keepOnLeave: $('#bkeep', m.el).checked }, s.stay.version); done('Saved'); } catch (e) { toast(errMsg(e), true); } };
  const ba = $('#bago', m.el); if (ba) ba.onclick = async () => {
    const v = $('#bas', m.el).value, l = free.find(x => `${x.d.name} · ${x.d.empNo || ''} · ${coOf(x)}` === v) || free.find(x => keyOf(x.d.name) === keyOf(v) || (x.d.empNo && keyOf(x.d.empNo) === keyOf(v)));
    const from = $('#baf', m.el).value, to = $('#bat', m.el).value;
    if (!l) return toast('Choose the employee from the list', true);
    if (!from) return toast('Choose the start date', true);
    if (to && to <= from) return toast('"Until" must be after the start date', true);
    const clash = staysOfBed(b).find(x => x.d.from < (to || '9999') && (!x.d.to || x.d.to > from) && !(s.st === 'leave' && x.id === s.stay.id));
    if (clash) return toast(`${clash.d.staffName} has this bed in that period`, true);
    try { await newStay(l, b, from, to); done(`${l.d.name} → bed ${b} from ${fdate(from)}`); } catch (e) { toast(errMsg(e), true); }
  };
  const bc = $('#bcancel', m.el); if (bc) bc.onclick = async () => { if (!(await confirmBox(`Cancel the reservation of bed ${esc(b)} for ${esc(s.stay.d.staffName)}?`, 'Cancel reservation'))) return;
    try { await saveDoc(s.stay.id, { ...s.stay.d, deleted: true }, s.stay.version); done('Reservation cancelled'); } catch (e) { toast(errMsg(e), true); } };
}

// rent charged to each project: every night a person stays costs their bed's share of the room rent (room rent ÷ beds,
// spread over the days of that month). Vacant beds stay with the company. Project = the employee's project in HR.
const monthDays = d => new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();
function rentLines(f, to) {
  const rate = new Map(); for (const c of camps()) for (const rm of c.rooms || []) for (const b of rm.beds || []) rate.set(b, { c, rm, m: +rm.rent ? +rm.rent / ((rm.beds || []).length || 1) : 0 });
  const lines = [];
  for (const x of stays()) { const r = rate.get(x.d.bed); if (!r || !r.m) continue;
    const a = x.d.from > f ? x.d.from : f, endEx = x.d.to && x.d.to <= addDays(to, 1) ? x.d.to : addDays(to, 1); if (a >= endEx) continue;
    let days = 0, amt = 0; for (let d = a; d < endEx; d = addDays(d, 1)) { days++; amt += r.m / monthDays(d); }
    const l = who(x.d.staffId), coKey = String(x.d.staffId).includes(':') ? String(x.d.staffId).split(':')[0] : S.co.key;
    lines.push({ x, r, l, coKey, coName: (l && l.coName) || coKey, p: clean(l && l.d.project) || 'Not set', from: a, to: addDays(endEx, -1), days, amt }); }
  return lines;
}
const r2 = n => Math.round(n * 100) / 100;
const monthName = ym => new Date(ym + '-01').toLocaleString('en-GB', { month: 'long', year: 'numeric' });
const pkey = p => keyOf(p).replace(/[^a-z0-9]/g, '').slice(0, 30) || 'none';
async function coRow(key) { const { data, error } = await sb.from('docs').select('id,data').eq('register_key', key).eq('path', 'registry'); if (error) throw error;
  const rd = (data || []).find(r => r.data && r.data.primary) || (data || [])[0]; if (!rd) throw new Error(`Company "${key}" has no settings yet.`); return { cid: rd.id, s: rd.data || {} }; }
/** month-end: one journal per project in the employees' company (cost, cost centre = project) and the matching income here.
 *  Ids are fixed per month and project, so posting a month again updates the same entries; projects that dropped out are removed. */
async function postRentMonth(ym) {
  const f = `${ym}-01`, to = `${ym}-${String(monthDays(f)).padStart(2, '0')}`, lines = rentLines(f, to), me = clean(st().legalName || st().companyName || coName()), now = new Date().toISOString(), by = S.user.email;
  const G = new Map(); for (const l of lines) { const k = `${l.coKey}|${l.p}`; const g = G.get(k) || { coKey: l.coKey, coName: l.coName, p: l.p, amt: 0, nights: 0, staff: new Set() }; g.amt += l.amt; g.nights += l.days; g.staff.add(l.x.d.staffId); G.set(k, g); }
  const done = []; const byCo = new Map(); for (const g of G.values()) { if (!byCo.has(g.coKey)) byCo.set(g.coKey, []); byCo.get(g.coKey).push(g); }
  for (const [ck, gs] of byCo) {
    if (ck === S.co.key) continue;
    const B = await coRow(ck), path = `data/users/${B.cid}`, other = clean(B.s.legalName || B.s.companyName || ck), pre = `accr_${S.co.key}_${ym.replace('-', '')}_`;
    const { data: old, error: e0 } = await sb.from('docs').select('id,data,version').eq('register_key', ck).eq('path', path).like('id', pre + '%'); if (e0) throw new Error(`${other}: ${errMsg(e0)} (this login needs access to ${other})`);
    const keep = new Set();
    for (const [i, g] of gs.entries()) { const amt = r2(g.amt); if (!amt) continue; const id = pre + pkey(g.p); keep.add(id);
      const desc = `Staff accommodation ${monthName(ym)}: ${g.p} (${g.staff.size} staff, ${g.nights} bed-nights)`, accr = { from: S.co.key, month: ym, project: g.p, staff: g.staff.size, nights: g.nights };
      const o = (old || []).find(x => x.id === id), number = (o && o.data.number) || `ACC-${ym.replace('-', '')}-${String(i + 1).padStart(2, '0')}`;
      const base0 = { type: 'journal', number, date: to, rate: '0', net: amt, vat: 0, total: amt, items: [], allocations: [], attachments: [], party: '', account: '', mode: '', cashAccount: '', costCentre: g.p, project: g.p, description: desc, notes: '', reviewed: true, deleted: false, accr, updatedAt: now, updatedBy: by };
      const jv = { ...(o ? o.data : { createdAt: now, createdBy: by }), ...base0, lines: [{ account: st().accrCost || 'Staff accommodation cost', debit: amt, credit: 0 }, { account: me, debit: 0, credit: amt }] };
      if (o) { const { error } = await sb.from('docs').update({ data: jv }).eq('register_key', ck).eq('path', path).eq('id', id).eq('version', o.version); if (error) throw new Error(`${other}: ${errMsg(error)}`); }
      else { const { error } = await sb.from('docs').insert({ register_key: ck, path, id, data: jv }); if (error) throw new Error(`${other}: ${errMsg(error)} (this login needs access to ${other})`); }
      // the matching income here
      const hid = `${pre}${ck.slice(0, 12)}_${pkey(g.p)}`, h = S.co.byId.get(hid);
      await saveDoc(hid, { ...(h ? h.d : {}), ...base0, number, lines: [{ account: other, debit: amt, credit: 0 }, { account: st().accrIncome || 'Accommodation recharge income', debit: 0, credit: amt }] }, h ? h.version : null);
      keep.add(hid); done.push({ co: other, p: g.p, amt, number }); }
    for (const o of old || []) if (!keep.has(o.id) && !o.data.deleted) await sb.from('docs').update({ data: { ...o.data, deleted: true, updatedAt: now, updatedBy: by } }).eq('register_key', ck).eq('path', path).eq('id', o.id);
    for (const x of E.liveDocs(S.co.docs)) if (x.id.startsWith(pre + ck.slice(0, 12) + '_') && !keep.has(x.id)) await saveDoc(x.id, { ...x.d, deleted: true }, x.version);
  }
  return done;
}
function projectTab(main, head, query) {
  const t = today(), f = /^\d{4}-\d{2}-\d{2}$/.test(query.get('f') || '') ? query.get('f') : t.slice(0, 8) + '01', to = /^\d{4}-\d{2}-\d{2}$/.test(query.get('t') || '') ? query.get('t') : t.slice(0, 8) + String(monthDays(t)).padStart(2, '0');
  const pSel = query.get('p') || '', lines = rentLines(f, to);
  const byP = new Map(); for (const ln of lines) { const g = byP.get(ln.p) || { p: ln.p, staff: new Set(), days: 0, amt: 0 }; g.staff.add(ln.x.d.staffId); g.days += ln.days; g.amt += ln.amt; byP.set(ln.p, g); }
  const P = [...byP.values()].sort((a, b) => b.amt - a.amt), tot = P.reduce((s0, g) => ({ days: s0.days + g.days, amt: s0.amt + g.amt }), { days: 0, amt: 0 });
  const U = (extra) => `${base()}/accommodation?tab=project&f=${f}&t=${to}${extra || ''}`;
  const det = pSel ? lines.filter(ln => ln.p === pSel).sort((a, b) => a.x.d.bed.localeCompare(b.x.d.bed, undefined, { numeric: true })) : [];
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f" style="max-width:170px">From<input type="date" id="pf" value="${f}"></label><label class="f" style="max-width:170px">To<input type="date" id="pt" value="${to}"></label>
      <label class="f" style="max-width:260px">Project<select id="pp"><option value="">All projects</option>${P.map(g => `<option ${g.p === pSel ? 'selected' : ''}>${esc(g.p)}</option>`).join('')}</select></label>
      <button class="btn" onclick="window.print()">Print</button></div>
    <p class="small muted">Each night a person stays is charged at their bed's share of the room rent (room rent ÷ beds in the room, spread over the days of that month). Empty beds are not charged to any project. The project is the one on the employee in HR${GW() ? '' : ''}.</p>
    ${pSel ? '' : `<div class="tablewrap"><table><thead><tr><th>Project</th><th class="n">Staff</th><th class="n">Bed-nights</th><th class="n">Rent (AED)</th><th class="n">Average per person</th></tr></thead><tbody>
      ${P.map(g => `<tr class="click" data-href="${U('&p=' + encodeURIComponent(g.p))}"><td><b>${esc(g.p)}</b></td><td class="n">${g.staff.size}</td><td class="n">${g.days}</td><td class="n"><b>${fmt(g.amt)}</b></td><td class="n">${fmt(g.amt / (g.staff.size || 1))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No stays in rooms with rent in this period. Add rents in Camps, rooms and beds.</td></tr>'}
      <tr><td><b>Total</b></td><td class="n"><b>${new Set(lines.map(l => l.x.d.staffId)).size}</b></td><td class="n"><b>${tot.days}</b></td><td class="n"><b>${fmt(tot.amt)}</b></td><td></td></tr></tbody></table></div>
      <p class="small muted">Click a project to see each person, their bed and the nights charged.</p>
      <div class="panel noprint" style="padding:12px 14px;margin-top:12px"><h3 style="margin:0 0 6px">Post to project costs (month-end)</h3>
        <p class="small muted" style="margin:0 0 8px">Posts one journal per project in the employees' company: <b>Dr ${esc(st().accrCost || 'Staff accommodation cost')}</b> (cost centre = project) / <b>Cr ${esc(clean(st().legalName || st().companyName || coName()))}</b>, and the matching income here. Posting the same month again updates those journals. Needs a login with access to both companies.</p>
        <div class="row" style="gap:8px;align-items:flex-end"><label class="f" style="max-width:200px">Month<select id="pmon">${[1, 2, 3, 4, 5, 0].map(i => { const t0 = new Date(); t0.setDate(1); t0.setMonth(t0.getMonth() - i); const ym = t0.toISOString().slice(0, 7); return `<option value="${ym}" ${i === 1 ? 'selected' : ''}>${monthName(ym)}</option>`; }).join('')}</select></label><button class="btn primary" id="ppost">Post month to projects</button></div></div>`}
    ${pSel ? `<h2 style="margin-top:4px">${esc(pSel)} <span class="small muted">${fdate(f)} to ${fdate(to)}</span></h2>
      <div class="figs"><div class="fig"><div class="v">${new Set(det.map(l => l.x.d.staffId)).size}</div><div class="l">Staff</div></div><div class="fig"><div class="v">${det.reduce((s0, l) => s0 + l.days, 0)}</div><div class="l">Bed-nights</div></div><div class="fig"><div class="v">${fmt(det.reduce((s0, l) => s0 + l.amt, 0))}</div><div class="l">Rent to charge (AED)</div></div></div>
      <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>Trade</th><th>Camp · room</th><th>Bed</th><th>From</th><th>To</th><th class="n">Nights</th><th class="n">Bed rate / month</th><th class="n">Amount</th></tr></thead><tbody>
      ${det.map(l => `<tr><td>${esc(l.x.d.staffName)}</td><td class="small">${esc(l.x.d.empNo || '')}</td><td class="small">${esc(l.l && (l.l.d.trade || l.l.d.designation) || '')}</td><td class="small">${esc(l.r.c.name)} · ${esc(l.r.rm.no)}</td><td><b>${esc(l.x.d.bed)}</b></td><td class="nowrap">${fdate(l.from)}</td><td class="nowrap">${fdate(l.to)}</td><td class="n">${l.days}</td><td class="n">${fmt(l.r.m)}</td><td class="n"><b>${fmt(l.amt)}</b></td></tr>`).join('')}
      <tr><td colspan="7"><b>Total</b></td><td class="n"><b>${det.reduce((s0, l) => s0 + l.days, 0)}</b></td><td></td><td class="n"><b>${fmt(det.reduce((s0, l) => s0 + l.amt, 0))}</b></td></tr></tbody></table></div>
      <p class="noprint"><a data-link href="${U()}">← All projects</a></p>` : ''}`;
  const nav = () => { const p = $('#pp', main).value; go(`${base()}/accommodation?tab=project&f=${$('#pf', main).value || f}&t=${$('#pt', main).value || to}${p ? '&p=' + encodeURIComponent(p) : ''}`, true); };
  $('#pf', main).onchange = nav; $('#pt', main).onchange = nav; $('#pp', main).onchange = nav;
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
  const pb = $('#ppost', main); if (pb) pb.onclick = async () => {
    const ym = $('#pmon', main).value, f0 = `${ym}-01`, ls = rentLines(f0, `${ym}-${String(monthDays(f0)).padStart(2, '0')}`), amt = ls.reduce((t0, l) => t0 + l.amt, 0);
    if (!ls.length) return toast(`No rent to post for ${monthName(ym)}`, true);
    if (!(await confirmBox(`Post staff accommodation for ${monthName(ym)}: AED ${fmt(amt)} across ${new Set(ls.map(l => l.p)).size} projects?`, 'Post'))) return;
    pb.disabled = true;
    try { const r = await postRentMonth(ym); toast(`Posted ${r.length} journals for ${monthName(ym)}: AED ${fmt(r.reduce((t0, x) => t0 + x.amt, 0))}`); }
    catch (e) { toast(errMsg(e), true); } pb.disabled = false;
  };
}

// move one or more people from a room to another room in one go, and the list of transfers made
function transferTab(main, head, query, d) {
  const R = roomsAll(), from = R.find(r => r.key === query.get('from')) || null;
  const occ = r => r.beds.map(b => stays().find(x => x.d.bed === b && runs(x, d))).filter(Boolean);
  const opt = (sel, f) => R.map(r => `<option value="${esc(r.key)}" ${r.key === sel ? 'selected' : ''}>${esc(r.camp.name)} · Room ${esc(r.room)} (${f(r)})</option>`).join('');
  const people = from ? occ(from) : [];
  const log = stays().filter(x => x.d.moveFrom).sort((a, b) => (b.d.from || '').localeCompare(a.d.from || '')).slice(0, 200);
  const where = b => { const x = allBeds().find(y => y.bed === b); return x ? `${x.camp.name} · ${x.room}` : ''; };
  main.innerHTML = `${head}
    <div class="panel" style="padding:12px 14px">
      <div class="grid"><label class="f">From room<select id="tfrom"><option value="">Choose room…</option>${opt(from && from.key, r => `${occ(r).length} staying`)}</select></label>
        <label class="f">To room<select id="tto"><option value="">Choose room…</option>${opt('', r => `${r.beds.filter(b => freeFrom(b, d)).length} vacant`)}</select></label>
        <label class="f">Transfer date<input type="date" id="tdate" value="${d}"></label>
        <label class="f">Reason<select id="twhy">${MOVE_WHY.map(r => `<option>${r}</option>`).join('')}</select></label></div>
      ${from ? `<div class="row" style="justify-content:space-between;margin:10px 0 4px"><b>${people.length} staying in ${esc(from.camp.name)} · Room ${esc(from.room)}</b><label class="check"><input type="checkbox" id="tall"> Select all</label></div>
        <div class="tablewrap"><table><thead><tr><th></th><th>Bed</th><th>Employee</th><th>Emp no.</th><th>Trade</th><th>Since</th></tr></thead><tbody>
        ${people.map(x => { const l = who(x.d.staffId); return `<tr><td><input type="checkbox" data-tp="${esc(x.id)}"></td><td><b>${esc(x.d.bed)}</b></td><td>${esc(x.d.staffName)}</td><td class="small">${esc(x.d.empNo || '')}</td><td class="small">${esc(l && l.d.trade || '')}</td><td class="small">${fdate(x.d.from)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No one is staying in this room on that day.</td></tr>'}
        </tbody></table></div>
        <div class="row" style="gap:8px;margin-top:10px"><button class="btn primary" id="tgo">Transfer selected</button><span class="small muted">Each person gets the next vacant bed in the new room. To pick a bed, or to swap two people, click the bed on the Bed board.</span></div>`
      : '<p class="small muted" style="margin:10px 0 0">Choose the room the staff are moving out of, tick the people, then choose the new room.</p>'}
    </div>
    <h2 style="margin-top:18px">Transfers made</h2>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Employee</th><th>From</th><th>To</th><th>Reason</th></tr></thead><tbody>
      ${log.map(x => `<tr><td class="nowrap">${fdate(x.d.from)}</td><td>${esc(x.d.staffName)} <span class="small muted">${esc(x.d.empNo || '')}</span></td><td><b>${esc(x.d.moveFrom)}</b> <span class="small muted">${esc(where(x.d.moveFrom))}</span></td><td><b>${esc(x.d.bed)}</b> <span class="small muted">${esc(where(x.d.bed))}</span></td><td class="small">${esc(x.d.moveReason || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No transfers yet.</td></tr>'}
    </tbody></table></div>`;
  const nav = () => { const p = new URLSearchParams({ tab: 'transfer', d: $('#tdate', main).value || d }); const f = $('#tfrom', main).value; if (f) p.set('from', f); go(`${base()}/accommodation?${p}`, true); };
  $('#tfrom', main).onchange = nav; $('#tdate', main).onchange = nav;
  const all = $('#tall', main); if (all) all.onchange = () => $$('[data-tp]', main).forEach(c => { c.checked = all.checked; });
  const g = $('#tgo', main); if (g) g.onclick = async () => {
    const when = $('#tdate', main).value || d, to = R.find(r => r.key === $('#tto', main).value), why = $('#twhy', main).value;
    const pick = $$('[data-tp]:checked', main).map(c => stays().find(x => x.id === c.dataset.tp)).filter(Boolean);
    if (!pick.length) return toast('Tick the people to transfer', true);
    if (!to) return toast('Choose the new room', true);
    if (to.key === from.key) return toast('Choose a different room', true);
    const free = to.beds.filter(b => freeFrom(b, when));
    if (free.length < pick.length) return toast(`Room ${to.room} has ${free.length} vacant beds from ${fdate(when)}; ${pick.length} people chosen`, true);
    if (!(await confirmBox(`Transfer ${pick.length} ${pick.length === 1 ? 'person' : 'people'} to ${esc(to.camp.name)} · Room ${esc(to.room)} from ${fdate(when)}?`, 'Transfer'))) return;
    g.disabled = true; let n = 0;
    try { for (const [i, x] of pick.entries()) { await moveStay(x, free[i], when, why); n++; } toast(`${n} transferred to Room ${to.room}`); }
    catch (e) { toast(`${n} transferred. ${errMsg(e)}`, true); }
    transferTab(main, head, query, d);
  };
}

// every employee of the group with their bed; choose a vacant bed for anyone without one, or move them
function staffTab(main, head, query, d) {
  const coF = query.get('co') || '', show = query.get('show') || 'all', cos = [...new Set(staffAll().map(coOf))].sort();
  const beds = allBeds(), vac = beds.filter(x => bedState(x.bed, d).st === 'vacant');
  const L = staffActive().filter(l => !coF || coOf(l) === coF).map(l => { const s = stayOfStaff(l.id, d); const loc = s && beds.find(x => x.bed === s.d.bed); return { l, s, loc }; })
    .filter(r => show === 'all' || (show === 'none' ? !r.s : !!r.s)).sort((a, b) => String(a.l.d.name).localeCompare(String(b.l.d.name)));
  const opts = `<option value="">Choose a vacant bed…</option>${camps().map(c => { const v = vac.filter(x => x.camp.id === c.id); return v.length ? `<optgroup label="${esc(c.name)} (${v.length} vacant)">${v.map(x => `<option value="${esc(x.bed)}">${esc(x.bed)} · Room ${esc(x.room)}</option>`).join('')}</optgroup>` : ''; }).join('')}`;
  const noBed = staffActive().filter(l => !stayOfStaff(l.id, d)).length;
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f" style="max-width:240px">Company<select id="sco"><option value="">All companies</option>${cos.map(c => `<option ${c === coF ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="f" style="max-width:220px">Show<select id="sshow"><option value="all" ${show === 'all' ? 'selected' : ''}>All employees</option><option value="none" ${show === 'none' ? 'selected' : ''}>Without a bed (${noBed})</option><option value="bed" ${show === 'bed' ? 'selected' : ''}>With a bed</option></select></label>
      <label class="f" style="max-width:170px">Date<input type="date" id="sd" value="${d}"></label>
      <label class="f" style="flex:1;min-width:200px">Search<input id="sq" type="search" placeholder="Name, employee no., trade or bed"></label></div>
    <p class="small muted">${L.length} employees · ${vac.length} vacant beds. Choose a bed in the last column: it is saved at once from the date above. A person who already has a bed moves to the new one.</p>
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>Trade</th><th>Company</th><th>Bed now</th><th>Camp / room</th><th class="noprint">Choose bed</th></tr></thead><tbody>
      ${L.map(r => `<tr data-n="${esc(`${r.l.d.name} ${r.l.d.empNo || ''} ${r.l.d.trade || r.l.d.designation || ''} ${r.l.d.project || ''} ${r.s ? r.s.d.bed : ''}`.toLowerCase())}"><td><b>${esc(r.l.d.name)}</b></td><td class="small">${esc(r.l.d.empNo || '')}</td><td class="small">${esc(r.l.d.trade || r.l.d.designation || '')}</td><td class="small">${esc(coOf(r.l))}</td>
        <td>${r.s ? `<b>${esc(r.s.d.bed)}</b>` : '<span class="badge amber">no bed</span>'}</td><td class="small">${r.loc ? `${esc(r.loc.camp.name)} · ${esc(r.loc.room)}` : ''}</td>
        <td class="noprint"><select data-pick="${esc(r.l.id)}" style="max-width:240px">${opts}</select></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No employees found. Employees come from HR → Employees of each company; press ↻ Reload employees after adding them.</td></tr>'}
    </tbody></table></div>`;
  const nav = () => { const p = new URLSearchParams({ tab: 'staff', d: $('#sd', main).value || d, show: $('#sshow', main).value }); const co = $('#sco', main).value; if (co) p.set('co', co); go(`${base()}/accommodation?${p}`, true); };
  $('#sco', main).onchange = nav; $('#sshow', main).onchange = nav; $('#sd', main).onchange = nav;
  $('#sq', main).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tbody tr[data-n]', main).forEach(tr => { tr.style.display = !q || tr.dataset.n.includes(q) ? '' : 'none'; }); };
  if (query.get('q')) { $('#sq', main).value = query.get('q'); $('#sq', main).oninput({ target: $('#sq', main) }); }
  $$('[data-pick]', main).forEach(sel => sel.onchange = async () => {
    const bed = sel.value; if (!bed) return; const l = staffAll().find(x => x.id === sel.dataset.pick), cur = stayOfStaff(l.id, d); sel.disabled = true;
    try {
      if (cur) await moveStay(cur, bed, d, 'Room change');
      else await saveDoc(`bs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { type: 'bedstay', staffId: l.id, staffName: l.d.name, empNo: l.d.empNo || '', bed, from: d, to: '', endReason: '', keepOnLeave: false });
      toast(`${l.d.name} → bed ${bed}`); staffTab(main, head, query, d);
    } catch (e) { sel.disabled = false; toast(errMsg(e), true); }
  });
}

// rent per room (room.rent, AED a month), shown only where rooms have a rent: cost per bed, per person staying and of the vacant beds
function rentTable(d) {
  const R = []; for (const c of camps()) for (const rm of c.rooms || []) { if (!(+rm.rent > 0)) continue; const n = (rm.beds || []).length || 1; let occ = 0;
    for (const b of rm.beds || []) { const s = bedState(b, d); if (s.st === 'occupied' || s.st === 'soon') occ++; }
    R.push({ c, rm, n, occ, vac: n - occ, rent: +rm.rent }); }
  if (!R.length) return '';
  const T = R.reduce((t, x) => ({ n: t.n + x.n, occ: t.occ + x.occ, vac: t.vac + x.vac, rent: t.rent + x.rent, lost: t.lost + x.rent * x.vac / x.n }), { n: 0, occ: 0, vac: 0, rent: 0, lost: 0 });
  return `<h2 style="margin-top:18px">Rent and cost per bed</h2>
    <div class="figs"><div class="fig"><div class="v">${fmt(T.rent)}</div><div class="l">Rent a month (AED)</div></div><div class="fig"><div class="v">${fmt(T.rent / (T.n || 1))}</div><div class="l">Average cost per bed</div></div><div class="fig"><div class="v">${T.occ ? fmt(T.rent / T.occ) : '–'}</div><div class="l">Cost per person staying</div></div><div class="fig"><div class="v" style="color:#b42318">${fmt(T.lost)}</div><div class="l">Paid for vacant beds a month</div></div></div>
    <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Camp</th><th>Room</th><th class="n">Beds</th><th class="n">Occupied</th><th class="n">Vacant</th><th class="n">Rent / month</th><th class="n">Per bed</th><th class="n">Per person staying</th><th class="n">Vacant beds cost</th><th class="n">Per day (vacant)</th></tr></thead><tbody>
      ${R.map(x => `<tr><td>${esc(x.c.name)}</td><td><b>${esc(x.rm.no)}</b></td><td class="n">${x.n}</td><td class="n">${x.occ}</td><td class="n">${x.vac || ''}</td><td class="n">${fmt(x.rent)}</td><td class="n">${fmt(x.rent / x.n)}</td><td class="n">${x.occ ? fmt(x.rent / x.occ) : '–'}</td><td class="n">${x.vac ? fmt(x.rent * x.vac / x.n) : ''}</td><td class="n">${x.vac ? fmt(x.rent * x.vac / x.n / 30) : ''}</td></tr>`).join('')}
      <tr><td colspan="2"><b>Total</b></td><td class="n"><b>${T.n}</b></td><td class="n"><b>${T.occ}</b></td><td class="n"><b>${T.vac}</b></td><td class="n"><b>${fmt(T.rent)}</b></td><td class="n">${fmt(T.rent / (T.n || 1))}</td><td class="n">${T.occ ? fmt(T.rent / T.occ) : '–'}</td><td class="n"><b>${fmt(T.lost)}</b></td><td class="n">${fmt(T.lost / 30)}</td></tr>
    </tbody></table></div><p class="small muted">Rent is set per room in Camps, rooms and bed numbers (write <b>@ 4000</b> at the end of the room line). A day is counted as 1/30 of the month.</p>`;
}

function summary(main, head, d) {
  const cos = [...new Set(staffAll().map(coOf))].sort(), T = { beds: 0, occ: 0, vac: 0, soon: 0, res: 0 };
  const rows = camps().map(c => { const r = { beds: 0, occ: 0, vac: 0, soon: 0, res: 0, co: {} };
    for (const rm of c.rooms || []) for (const b of rm.beds || []) { const s = bedState(b, d); r.beds++;
      if (s.st === 'occupied' || s.st === 'soon') { r.occ++; const k = coOf(s.l); r.co[k] = (r.co[k] || 0) + 1; }
      if (s.st === 'soon') r.soon++; if (s.st === 'vacant' || s.st === 'leave') r.vac++; if (s.st === 'reserved') r.res++; }
    for (const k of Object.keys(T)) T[k] += r[k]; return { c, r }; });
  main.innerHTML = `${head}
    <div class="figs"><div class="fig"><div class="v">${T.beds}</div><div class="l">Beds</div></div><div class="fig"><div class="v">${T.occ}</div><div class="l">Occupied</div></div><div class="fig"><div class="v" style="color:#067647">${T.vac}</div><div class="l">Vacant on ${fdate(d)}</div></div><div class="fig"><div class="v" style="color:#b54708">${T.soon}</div><div class="l">Going vacant (${SOON} days)</div></div><div class="fig"><div class="v" style="color:#7e22ce">${T.res}</div><div class="l">Reserved</div></div></div>
    <div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>Camp</th><th class="n">Beds</th><th class="n">Occupied</th><th class="n">Vacant</th><th class="n">Going vacant</th><th class="n">Reserved</th>${cos.map(c => `<th class="n">${esc(c)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(({ c, r }) => `<tr class="click" data-href="${base()}/accommodation?tab=board&c=${esc(c.id)}&d=${d}"><td><b>${esc(c.name)}</b>${c.location ? ` <span class="small muted">${esc(c.location)}</span>` : ''}</td><td class="n">${r.beds}</td><td class="n">${r.occ}</td><td class="n">${r.vac}</td><td class="n">${r.soon}</td><td class="n">${r.res}</td>${cos.map(k => `<td class="n">${r.co[k] || ''}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">Employees of every company are counted by their visa company (HR → employee → Visa sponsor). Click a camp to open its bed board.</p>${rentTable(d)}`;
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
}

function soonList(main, head, d) {
  const end = addDays(d, SOON), L = [];
  for (const x of allBeds()) {
    for (const s of staysOfBed(x.bed)) {
      if (s.d.to && s.d.to > d && s.d.to <= end) L.push({ date: s.d.to, who: s.d, x, what: s.d.endReason || 'Leaving', kind: 'soon' });
      if (s.d.from > d && s.d.from <= end) L.push({ date: s.d.from, who: s.d, x, what: 'Moves in', kind: 'res' });
      if (runs(s, d) || (s.d.from <= end && (!s.d.to || s.d.to > d))) for (const lv of leaves().filter(v => (v.d.empId === s.d.staffId || v.d.labourerId === s.d.staffId) && v.d.status === 'Approved' && v.d.from > d && v.d.from <= end))
        L.push({ date: lv.d.from, who: s.d, x, what: `${lv.d.kind || 'Annual'} leave ${fdate(lv.d.from)} to ${fdate(lv.d.to)}${s.d.keepOnLeave ? ' (bed kept)' : ''}`, kind: s.d.keepOnLeave ? 'kept' : 'soon' });
    }
  }
  L.sort((a, b) => a.date.localeCompare(b.date));
  const pill = k => k === 'res' ? '<span class="badge" style="background:#f3e8ff;color:#7e22ce">reserved</span>' : k === 'kept' ? '<span class="badge">bed kept</span>' : '<span class="badge amber">going vacant</span>';
  main.innerHTML = `${head}<h2>Next ${SOON} days from ${fdate(d)}</h2>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Employee</th><th>Company</th><th>Bed</th><th>Camp / room</th><th>Reason</th><th></th></tr></thead><tbody>
      ${L.map(r => `<tr><td class="nowrap">${fdate(r.date)}</td><td>${esc(r.who.staffName)} <span class="small muted">${esc(r.who.empNo || '')}</span></td><td class="small">${esc(coOf(who(r.who.staffId)))}</td><td><b>${esc(r.x.bed)}</b></td><td class="small">${esc(r.x.camp.name)} · ${esc(r.x.room)}</td><td>${esc(r.what)}</td><td>${pill(r.kind)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing changes in the next 30 days.</td></tr>'}
    </tbody></table></div><p class="small muted">Approved leave in HR → Leave appears here at once. Release dates, moves and reservations come from the bed board.</p>`;
}

/* ---------------- setup: camps, rooms, bed numbers ---------------- */
function setup(main, head, first) {
  const C = camps().length ? camps() : [{ id: 'c1', name: 'Camp 1', location: '', prefix: 'C1', rooms: [] }];
  const roomsText = c => (c.rooms || []).map(r => `${r.no}: ${(r.beds || []).join(', ')}${+r.rent ? ` @ ${+r.rent}` : ''}`).join('\n');
  main.innerHTML = `${head}${first ? '<div class="note">Add the camps first: name, location, and the rooms with their beds.</div>' : ''}
    <p class="small muted">Rooms, one per line. Write <b>101: 4</b> for 4 beds numbered automatically (C1-101-1 … C1-101-4), or list your own bed numbers: <b>101: A1, A2, A3</b>. Add the monthly rent at the end if you want cost per bed: <b>101: 4 @ 3000</b>. Bed numbers must be unique across all camps. Changing a room keeps the people in beds whose numbers stay.</p>
    <div id="accamps">${C.map((c, i) => campBox(c, i, roomsText(c))).join('')}</div>
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn" id="acadd">+ Add camp</button><span class="grow"></span><button class="btn primary" id="acsave">Save camps</button></div>`;
  $('#acadd', main).onclick = () => { const n = $$('#accamps .acc', main).length + 1; $('#accamps', main).insertAdjacentHTML('beforeend', campBox({ id: `c${Date.now().toString(36)}`, name: `Camp ${n}`, location: '', prefix: `C${n}`, rooms: [] }, n - 1, '')); };
  $('#acsave', main).onclick = async () => {
    const out = [], seen = new Set(), bad = [];
    for (const box of $$('#accamps .acc', main)) {
      const g = k => $(`[data-a="${k}"]`, box).value.trim(), prefix = g('prefix') || g('name').replace(/\s+/g, '').slice(0, 4).toUpperCase();
      if (!g('name')) continue;
      const rooms = g('rooms').split('\n').map(x => x.trim()).filter(Boolean).map(line => { const at = /@\s*([\d.,]+)\s*$/.exec(line), rent = at ? +at[1].replace(/,/g, '') || 0 : 0; if (at) line = line.slice(0, at.index).trim(); const i = line.indexOf(':'); const no = (i < 0 ? line : line.slice(0, i)).trim(), rest = i < 0 ? '' : line.slice(i + 1).trim();
        const beds = /^\d+$/.test(rest) ? Array.from({ length: Math.min(+rest, 60) }, (_, k) => `${prefix}-${no}-${k + 1}`) : rest.split(',').map(x => x.trim()).filter(Boolean);
        for (const b of beds) { if (seen.has(b.toLowerCase())) bad.push(b); seen.add(b.toLowerCase()); } return rent ? { no, beds, rent } : { no, beds }; });
      out.push({ id: box.dataset.id, name: g('name'), location: g('location'), prefix, rooms });
    }
    if (bad.length) return toast(`Bed numbers used twice: ${[...new Set(bad)].slice(0, 8).join(', ')}`, true);
    const gone = stays().filter(x => runs(x, today()) && !seen.has(String(x.d.bed).toLowerCase()));
    if (gone.length && !(await confirmBox(`${gone.length} people are in beds that no longer exist (${esc(gone.slice(0, 5).map(x => x.d.bed).join(', '))}…). Save anyway? Their stays stay in the history; give them new beds on the board.`, 'Save'))) return;
    try { await saveSettings({ ...st(), accom: { ...cfg(), camps: out } }); toast(`Saved: ${out.length} camps, ${seen.size} beds`); go(`${base()}/accommodation?tab=summary`); } catch (e) { toast(errMsg(e), true); }
  };
  main.addEventListener('click', e => { const r = e.target.closest('[data-acrm]'); if (r) r.closest('.acc').remove(); });
}
const campBox = (c, i, rooms) => `<div class="panel acc" data-id="${esc(c.id)}" style="padding:12px 14px;margin-bottom:10px">
  <div class="grid"><label class="f">Camp name<input data-a="name" value="${esc(c.name || '')}" placeholder="e.g. Camp 1 Sonapur"></label><label class="f">Location<input data-a="location" value="${esc(c.location || '')}"></label>
  <label class="f">Bed number prefix<input data-a="prefix" value="${esc(c.prefix || `C${i + 1}`)}" style="max-width:120px"></label></div>
  <label class="f" style="margin-top:6px">Rooms and beds<textarea data-a="rooms" rows="5" placeholder="101: 4&#10;102: 4&#10;103: 6">${esc(rooms)}</textarea></label>
  <div class="row" style="justify-content:space-between;margin-top:6px"><span class="small muted">${(c.rooms || []).length} rooms · ${(c.rooms || []).reduce((t, r) => t + (r.beds || []).length, 0)} beds</span><button class="btn sm ghost" data-acrm>Remove camp</button></div></div>`;

function printLabels(camp, d) {
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print', true);
  const tiles = (camp.rooms || []).flatMap(r => (r.beds || []).map(b => { const s = bedState(b, d); return `<div class="l"><div class="b">${esc(b)}</div><div>${esc(camp.name)} · Room ${esc(r.no)}</div><div class="n">${s.stay && s.st !== 'reserved' ? esc(s.stay.d.staffName) + (s.stay.d.empNo ? ` (${esc(s.stay.d.empNo)})` : '') : '&nbsp;'}</div></div>`; })).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Bed labels ${esc(camp.name)}</title><style>body{font-family:Arial,sans-serif;margin:10mm}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}.l{border:1.5px solid #222;border-radius:3mm;padding:4mm;text-align:center;page-break-inside:avoid}.b{font-size:22pt;font-weight:bold}.n{margin-top:2mm;font-size:11pt;font-weight:bold}</style></head><body><div class="g">${tiles}</div><script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  w.document.close();
}
function downloadBeds(d) {
  const rows = [['Bed number', 'Camp', 'Room', 'Status', 'Employee', 'Emp no.', 'Company', 'Note']];
  for (const x of allBeds()) { const s = bedState(x.bed, d); rows.push([x.bed, x.camp.name, x.room, COLORS[s.st][2], s.stay ? s.stay.d.staffName : '', s.stay ? s.stay.d.empNo || '' : '', s.stay ? coOf(s.l) : '', s.why]); }
  const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = `${S.co.key}-beds-${d}.csv`; a.click();
}


/* ---------------- accommodation-only company: its own dashboard (settings.accomOnly) ---------------- */
const pct = (a, b) => b ? Math.round(a * 100 / b) : 0;
const hbars = (rows, max, color) => rows.map(([k, v, sub, href]) => `<${href ? `a data-link href="${href}" title="Open"` : 'div'} style="display:grid;grid-template-columns:minmax(90px,30%) 1fr 44px;gap:8px;align-items:center;margin:5px 0;font-size:13px;color:inherit;text-decoration:none;${href ? 'cursor:pointer' : ''}">
  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(k)}">${esc(k)}</span>
  <span style="background:#eef1f5;border-radius:5px;height:14px;overflow:hidden"><span style="display:block;height:100%;width:${max ? Math.max(2, v * 100 / max) : 0}%;background:${color};border-radius:5px"></span></span>
  <b style="text-align:right">${v}${sub || ''}</b></${href ? 'a' : 'div'}>`).join('');
function donut(parts, label) {
  const tot = parts.reduce((t, p) => t + p[1], 0) || 1; let a = -Math.PI / 2; const R = 54, C = 70;
  const segs = parts.filter(p => p[1] > 0).map(([, v, col]) => { const b = a + v / tot * Math.PI * 2, big = b - a > Math.PI ? 1 : 0;
    const p = v === tot ? `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${col}" stroke-width="22"/>` : `<path d="M${C + R * Math.cos(a)} ${C + R * Math.sin(a)} A${R} ${R} 0 ${big} 1 ${C + R * Math.cos(b)} ${C + R * Math.sin(b)}" fill="none" stroke="${col}" stroke-width="22"/>`; a = b; return p; }).join('');
  return `<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="${esc(label)}">${segs}<text x="70" y="68" text-anchor="middle" style="font:700 22px sans-serif;fill:#1b1f24">${pct(parts[0][1], tot)}%</text><text x="70" y="88" text-anchor="middle" style="font:12px sans-serif;fill:#667085">${esc(label)}</text></svg>
    <div>${parts.map(([k, v, col]) => `<div style="margin:4px 0;font-size:13px"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${col};margin-right:6px"></span>${esc(k)} <b>${v}</b></div>`).join('')}</div></div>`;
}
export async function renderAccomDash(main) {
  if (GW() && (EXT.key !== S.co.key || Date.now() - EXT.at > 60e3)) { main.innerHTML = '<p class="muted">Loading staff…</p>'; try { await loadGroup(); } catch (e) { toast(errMsg(e), true); } }
  document.title = `Staff accommodation | ${coName()} | Basix`;
  const d = today(), b = base(), U = (t, x = '') => `${b}/accommodation?tab=${t}${x}`;
  if (!camps().length) { main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(coName())}</h1></div></div><div class="note">No camps yet. <a data-link href="${U('setup')}">Add camps, rooms and beds</a>.</div>`; return; }
  const rooms = [], byCamp = [], cur = [];
  for (const c of camps()) { const cs = { c, beds: 0, occ: 0, soon: 0, rent: 0, lost: 0 };
    for (const rm of c.rooms || []) { const n = (rm.beds || []).length; let o = 0, so = 0;
      for (const bd of rm.beds || []) { const s = bedState(bd, d); if (s.st === 'occupied' || s.st === 'soon') { o++; cur.push({ s, c, rm }); } if (s.st === 'soon') so++; }
      const rent = +rm.rent || 0; rooms.push({ c, rm, n, o, v: n - o, rent }); cs.beds += n; cs.occ += o; cs.soon += so; cs.rent += rent; cs.lost += n ? rent * (n - o) / n : 0; }
    byCamp.push(cs); }
  const T = byCamp.reduce((t, x) => ({ beds: t.beds + x.beds, occ: t.occ + x.occ, soon: t.soon + x.soon, rent: t.rent + x.rent, lost: t.lost + x.lost }), { beds: 0, occ: 0, soon: 0, rent: 0, lost: 0 });
  const vac = T.beds - T.occ, emptyRooms = rooms.filter(r => r.n && !r.o), partRooms = rooms.filter(r => r.o && r.v), fullRooms = rooms.filter(r => r.n && !r.v);
  const count = f => { const m = new Map(); for (const x of cur) { const k = clean(f(x)) || 'Not set'; m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, c) => c[1] - a[1]); };
  const proj = count(x => x.s.l && x.s.l.d.project), trade = count(x => x.s.l && (x.s.l.d.trade || x.s.l.d.designation)), sup = count(x => x.s.l && x.s.l.d.supplier);
  const months = []; for (let i = 5; i >= 0; i--) { const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() - i); months.push(t.toISOString().slice(0, 7)); }
  const ins = months.map(m => [m, stays().filter(x => (x.d.from || '').startsWith(m) && !x.d.moveFrom).length]), outs = months.map(m => stays().filter(x => (x.d.to || '').startsWith(m) && !/^Moved to|^Swapped/.test(x.d.endReason || '')).length);
  const mx = Math.max(1, ...ins.map(x => x[1]), ...outs);
  const tile = (v, l, col = '', href = '') => `<${href ? `a data-link href="${href}"` : 'div'} class="fig" style="text-decoration:none;color:inherit"><div class="v" ${col ? `style="color:${col}"` : ''}>${v}</div><div class="l">${l}</div></${href ? 'a' : 'div'}>`;
  const card = (t, body, wide) => `<div class="panel" style="padding:14px 16px;${wide ? 'grid-column:1/-1;' : ''}"><h3 style="margin:0 0 10px">${t}</h3>${body}</div>`;
  const campMax = Math.max(1, ...byCamp.map(x => x.beds));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(coName())}</h1><p>${esc(clean(st().group) || '')} · staff accommodation on ${fdate(d)}</p></div>
    <div class="row noprint"><a class="btn primary" data-link href="${U('board')}">Bed board</a><a class="btn" data-link href="${U('transfer')}">Transfer</a><a class="btn" data-link href="${U('staff')}">Employee list</a>${GW() ? '<button class="btn" id="adrel">↻ Reload</button>' : ''}</div></div>
    <div class="figs">${tile(T.occ, 'Staff staying', '', U('staff', '&show=bed'))}${tile(T.beds, 'Total beds')}${tile(vac, 'Vacant beds', '#067647', U('summary'))}${tile(pct(T.occ, T.beds) + '%', 'Occupancy')}${tile(rooms.length, 'Rooms')}${tile(emptyRooms.length, 'Empty rooms', '#b42318')}${tile(partRooms.length, 'Rooms with space', '#b54708')}${tile(T.soon, `Going vacant (${SOON} days)`, '#b54708', U('soon'))}${T.rent ? tile(fmt(T.rent), 'Rent a month (AED)') + tile(fmt(T.lost), 'Paid for vacant beds', '#b42318') : ''}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;margin-top:12px">
      ${card(`<a data-link href="${U('summary')}" style="color:inherit">Occupancy</a>`, donut([['Occupied', T.occ, '#1d4ed8'], ['Vacant', vac, '#12b76a']], 'occupied'))}
      ${card(`<a data-link href="${U('summary')}" style="color:inherit">Rooms</a>`, donut([['Full', fullRooms.length, '#1d4ed8'], ['With space', partRooms.length, '#f79009'], ['Empty', emptyRooms.length, '#f04438']], 'full'))}
      ${card('Beds by camp', `<div style="display:flex;gap:14px;font-size:12px;margin-bottom:6px"><span><span style="display:inline-block;width:10px;height:10px;background:#1d4ed8;border-radius:2px"></span> Occupied</span><span><span style="display:inline-block;width:10px;height:10px;background:#a6f4c5;border-radius:2px"></span> Vacant</span></div>${byCamp.map(x => `<a data-link href="${U('board', '&c=' + encodeURIComponent(x.c.id))}" style="display:grid;grid-template-columns:minmax(90px,30%) 1fr 70px;gap:8px;align-items:center;margin:6px 0;font-size:13px;color:inherit;text-decoration:none"><span>${esc(x.c.name)}</span><span style="display:flex;height:16px;border-radius:5px;overflow:hidden;background:#eef1f5;width:${Math.max(8, x.beds * 100 / campMax)}%"><span style="width:${pct(x.occ, x.beds)}%;background:#1d4ed8"></span><span style="flex:1;background:#a6f4c5"></span></span><b style="text-align:right">${x.occ}/${x.beds}</b></a>`).join('')}`, true)}
      ${card('Vacant beds by room', partRooms.length + emptyRooms.length ? hbars(rooms.filter(r => r.v).sort((a, c) => c.v - a.v).slice(0, 14).map(r => [`${r.c.name} · ${r.rm.no}`, r.v, ` <span class="small muted">/${r.n}</span>`, U('board', '&c=' + encodeURIComponent(r.c.id))]), Math.max(...rooms.map(r => r.v)), '#12b76a') : '<p class="muted">Every bed is taken.</p>')}
      ${card('Staff by project <span class="small muted">· click for rent</span>', hbars(proj.slice(0, 12).map(([k, v]) => [k, v, '', U('project', '&p=' + encodeURIComponent(k))]), proj[0] ? proj[0][1] : 1, '#7a5af8'))}
      ${card('Staff by trade', hbars(trade.slice(0, 12).map(([k, v]) => [k, v, '', U('staff', '&show=bed&q=' + encodeURIComponent(k === 'Not set' ? '' : k))]), trade[0] ? trade[0][1] : 1, '#0ba5ec'))}
      ${sup.length > 1 ? card('Staff by supplier', hbars(sup.slice(0, 12).map(([k, v]) => [k, v, '', U('staff', '&show=bed&q=' + encodeURIComponent(k === 'Not set' ? '' : k))]), sup[0][1], '#ee46bc')) : ''}
      ${card('Check-ins and check-outs (last 6 months)', `<div style="display:flex;gap:10px;align-items:flex-end;height:150px;padding-top:6px">${ins.map(([m, v], i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;height:100%;justify-content:flex-end"><div style="display:flex;gap:3px;align-items:flex-end;height:120px"><span title="Check-ins ${v}" style="width:14px;height:${v * 100 / mx}%;background:#1d4ed8;border-radius:3px 3px 0 0"></span><span title="Check-outs ${outs[i]}" style="width:14px;height:${outs[i] * 100 / mx}%;background:#f79009;border-radius:3px 3px 0 0"></span></div><span class="small">${v}/${outs[i]}</span><span class="small muted">${new Date(m + '-01').toLocaleString('en-GB', { month: 'short' })}</span></div>`).join('')}</div><div class="small muted" style="margin-top:4px"><span style="color:#1d4ed8">■</span> check-ins · <span style="color:#f79009">■</span> check-outs (transfers not counted)</div>`)}
      ${T.rent ? card('Rent by camp (AED a month)', hbars(byCamp.filter(x => x.rent).map(x => [x.c.name, Math.round(x.rent), ` <span class="small muted" style="color:#b42318">−${fmt(x.lost)}</span>`, U('board', '&c=' + encodeURIComponent(x.c.id))]), Math.max(...byCamp.map(x => x.rent)), '#344054') + '<p class="small muted">Red: rent paid for vacant beds.</p>') : ''}
    </div>
    <div class="panel" style="padding:14px 16px;margin-top:12px"><h3 style="margin:0 0 8px">Rooms with vacant beds</h3><div class="tablewrap"><table><thead><tr><th>Camp</th><th>Room</th><th class="n">Beds</th><th class="n">Staying</th><th class="n">Vacant</th>${T.rent ? '<th class="n">Rent</th><th class="n">Vacant cost</th>' : ''}</tr></thead><tbody>
      ${rooms.filter(r => r.v).sort((a, c) => c.v - a.v).map(r => `<tr class="click" data-href="${U('board', '&c=' + encodeURIComponent(r.c.id))}"><td>${esc(r.c.name)}</td><td><b>${esc(r.rm.no)}</b>${!r.o ? ' <span class="badge red">empty</span>' : ''}</td><td class="n">${r.n}</td><td class="n">${r.o}</td><td class="n"><b>${r.v}</b></td>${T.rent ? `<td class="n">${r.rent ? fmt(r.rent) : ''}</td><td class="n">${r.rent ? fmt(r.rent * r.v / r.n) : ''}</td>` : ''}</tr>`).join('')}
    </tbody></table></div></div>`;
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
  const r = $('#adrel', main); if (r) r.onclick = async () => { await loadGroup(true); renderAccomDash(main); };
}
