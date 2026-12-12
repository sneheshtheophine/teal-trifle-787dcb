// Employee timesheets: supervisors enter the daily sheet of their own team (status, project, time in/out, overtime);
// the office keeps employees and projects, approves each day, and reads the monthly register. Projects and employees
// come from Odoo and every saved day goes to Odoo straight away (Edge Function odoo-sync). Security: supabase-setup/9_timesheets_supervisors.sql.
// Rows are docs with data.type = 'labourer' | 'project' | 'timesheet' in the company's data path.
import { S, sb, E, $, $$, esc, fmt, fdate, today, newId, toast, confirmBox, errMsg, modal, download, st, coName, saveDoc, saveSettings, insertMany, dataPath } from './core.js';
import { go, base, tableCsv } from './ui.js';

const { num, r2, clean, keyOf } = E;
export const tsOn = () => !!(S.co && (S.co.supOnly || st().timesheetsOn));
export const STATUSES = [['present', 'Present', 'P'], ['halfday', 'Half day', 'H'], ['absent', 'Absent', 'A'], ['sick', 'Sick leave', 'S'], ['leave', 'Annual leave', 'L'], ['unpaid', 'Unpaid leave', 'U'], ['holiday', 'Public holiday', 'PH'], ['off', 'Rest day', 'O']];
const ST = Object.fromEntries(STATUSES.map(([k, l, c]) => [k, { l, c }]));
const WORKING = ['present', 'halfday', 'holiday'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function rules(s = st()) {
  const t = s.ts || {};
  return { normal: num(t.normal) > 0 ? num(t.normal) : 8, restDay: t.restDay === '' || t.restDay == null ? 0 : +t.restDay, nightFrom: t.nightFrom || '22:00', nightTo: t.nightTo || '04:00' };
}
const live = type => E.liveDocs(S.co.docs).filter(x => x.d.type === type);
/** project team: { head, supervisor (login email), supervisorName, labourers: [employee ids] }, kept in settings.projTeam */
export const projTeam = pid => ((st().projTeam || {})[pid]) || {};
export const projectOfLabourer = lid => { for (const [pid, t] of Object.entries(st().projTeam || {})) if ((t.labourers || []).includes(lid)) return pid; return ''; };
export const labourers = () => live('labourer').filter(x => x.d.active !== false).sort((a, b) => clean(a.d.name).localeCompare(clean(b.d.name)));
export const projects = () => live('project').sort((a, b) => clean(a.d.name).localeCompare(clean(b.d.name)));
const sheetsOn = date => live('timesheet').filter(x => x.d.date === date);
/** annual leave periods: on leave from 'from' up to the day before 'rejoin' */
export const leaveOn = (labId, date) => live('leave').find(x => x.d.labourerId === labId && x.d.from <= date && date < x.d.rejoin) || null;
const lvText = lv => `Annual leave ${fdate(lv.d.from)} · rejoins ${fdate(lv.d.rejoin)}`;
const myEmail = () => S.co.supOnly ? S.co.supEmail : '';
const mins = t => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
const addDays = (iso, n) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const weekday = iso => new Date(iso + 'T00:00:00Z').getUTCDay();
const tot = d => r2(num(d.hours) + num(d.ot125) + num(d.ot150));
const hrs = v => num(v) ? String(r2(num(v))) : '';
/** extra project lines of a day (the first project is the row's own project) */
const splitsOf = d => Array.isArray(d.extra) ? d.extra : [];
const mainHrs = d => r2(tot(d) - splitsOf(d).reduce((s, x) => s + num(x.hours), 0));
/** the day's hours per project: normal hours first, then 125%, then 150% overtime, in the order the projects are listed
 *  (so overtime is credited to the project worked last). [] when no hours. */
export function projParts(d) {
  if (!WORKING.includes(d.status)) return [];
  const t = tot(d); if (!(t > 0)) return [];
  const sp = Array.isArray(d.splits) && d.splits.length ? d.splits : [{ projectId: d.projectId, project: d.project, hours: t }];
  let n = num(d.hours), a = num(d.ot125), b = num(d.ot150);
  return sp.map(x => { let left = num(x.hours); const tn = Math.min(left, n); n -= tn; left -= tn; const ta = Math.min(left, a); a -= ta; left -= ta; const tb = Math.min(left, b); b -= tb;
    return { projectId: x.projectId, project: x.project, total: r2(num(x.hours)), n: r2(tn), o1: r2(ta), o2: r2(tb) }; });
}

/** hours from time in / out: normal up to the day's normal hours, overtime at 125%, night overtime and rest-day or
 *  public-holiday work at 150% (UAE Labour Law defaults). Returns null when a time is missing. */
export function calc(row, date, R = rules()) {
  const a = mins(row.timeIn), b0 = mins(row.timeOut); if (a == null || b0 == null) return null;
  const b = b0 <= a ? b0 + 1440 : b0, worked = Math.max(0, (b - a - num(row.breakMin)) / 60);
  const nf = mins(R.nightFrom) ?? 1320, nt = mins(R.nightTo) ?? 240;
  const wins = nf > nt ? [[nf - 1440, nt], [nf, nt + 1440], [nf + 1440, nt + 2880]] : [[nf, nt], [nf + 1440, nt + 1440]];
  const night = wins.reduce((s, [x, y]) => s + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0) / 60;
  if (weekday(date) === R.restDay || row.status === 'holiday') return { hours: 0, ot125: 0, ot150: r2(worked) };
  const normal = row.status === 'halfday' ? R.normal / 2 : R.normal, h = Math.min(worked, normal), extra = worked - h;
  const o150 = Math.min(extra, night);
  return { hours: r2(h), ot125: r2(extra - o150), ot150: r2(o150) };
}

/* ====================== daily sheet (supervisor; the office opens any supervisor's sheet) ====================== */
let SH = null;
export function renderSheet(main, query) {
  const office = !S.co.supOnly, sup = office ? String(query.get('sup') || '').toLowerCase() : myEmail();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const all = office && sup === '*';   // office: every employee on one sheet
  const projSel = office && sup.startsWith('proj:') ? String(query.get('sup')).slice(5) : '';   // office: the team of one project (own and hired staff)
  const team = projSel ? labourers().filter(x => (projTeam(projSel).labourers || []).includes(x.id)) : all ? labourers().slice().sort((a, b) => supName(keyOf(a.d.supervisor) || '~').localeCompare(supName(keyOf(b.d.supervisor) || '~')) || clean(a.d.name).localeCompare(clean(b.d.name))) : sup ? labourers().filter(x => keyOf(x.d.supervisor) === keyOf(sup)) : [];
  const have = new Map(sheetsOn(date).map(x => [x.d.labourerId, x]));
  const R = rules(), rest = weekday(date) === R.restDay;
  SH = { date, sup, office, rows: team.map(l => { const x = have.get(l.id), lv = leaveOn(l.id, date); return { l, x, lv, d: x ? { ...x.d, extra: Array.isArray(x.d.splits) ? x.d.splits.slice(1).map(sp => ({ ...sp })) : [] } : { extra: [], status: lv ? 'leave' : '', projectId: projSel || '', timeIn: '', timeOut: '', breakMin: '', hours: '', ot125: '', ot150: '', note: '' } }; }) };
  const prj = projects().filter(p => p.d.active !== false);
  const nav = d => `${base()}/timesheet?${office ? `sup=${encodeURIComponent(sup)}&` : ''}date=${d}`;
  const locked = r => !!(r.x && (r.x.d.approved || r.x.d.locked)) && !office;
  const count = k => SH.rows.filter(r => r.d.status === k).length;
  const approvedAll = SH.rows.length && SH.rows.every(r => r.x && r.x.d.approved);
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  const prjOpts = (cur, curName) => prj.map(p => opt(p.id, p.d.name, cur)).join('') + (cur && !prj.some(p => p.id === cur) ? opt(cur, curName || 'Old project', cur) : '');
  const rowHtml = (r, i) => { const d = r.d, dis = locked(r) ? 'disabled' : ''; return `<tr data-r="${i}" class="${d.status && !WORKING.includes(d.status) ? 'tsoff' : ''}"><td>${i + 1}</td>
      <td class="wrap" data-lname="${i}">${labCell(r, i)}</td>
      <td><select data-k="status" ${dis}><option value="">—</option>${STATUSES.map(([k, l]) => opt(k, l, d.status)).join('')}</select></td>
      <td><select data-k="projectId" ${dis}><option value="">—</option>${prjOpts(d.projectId, d.project)}</select>${splitsOf(d).length ? `<div class="small muted" data-mainh>${mainHrs(d)} h on this project</div>` : ''}${!dis && WORKING.includes(d.status) ? `<div><button type="button" class="addp" data-addp title="He also worked on another project today">+ another project</button></div>` : ''}</td>
      <td><input type="time" data-k="timeIn" value="${esc(d.timeIn || '')}" ${dis}></td><td><input type="time" data-k="timeOut" value="${esc(d.timeOut || '')}" ${dis}></td>
      <td><input type="number" min="0" step="5" data-k="breakMin" value="${esc(d.breakMin ?? '')}" style="width:70px" ${dis}></td>
      <td><input type="number" min="0" step="0.25" data-k="hours" value="${hrs(d.hours)}" style="width:72px" ${dis}></td>
      <td><input type="number" min="0" step="0.25" data-k="ot125" value="${hrs(d.ot125)}" style="width:72px" ${dis}></td>
      <td><input type="number" min="0" step="0.25" data-k="ot150" value="${hrs(d.ot150)}" style="width:72px" ${dis}></td>
      <td><input data-k="note" value="${esc(d.note || '')}" maxlength="200" style="min-width:120px" ${dis}></td>
      <td class="small" style="white-space:nowrap">${r.x && r.x.d.approved ? '<span class="badge green">Approved</span>' : r.x ? '<span class="badge">Saved</span>' : ''}${r.x ? ` <span data-ob="${esc(r.x.id)}"></span>` : ''}</td></tr>` + splitsOf(r.d).map((sp, j) => { const dis = locked(r) ? 'disabled' : ''; return `<tr class="tssplit" data-r="${i}" data-s="${j}"><td></td><td class="small muted" style="text-align:right">also worked on ↳</td><td></td>
      <td><select data-sk="projectId" ${dis}><option value="">—</option>${prjOpts(sp.projectId, sp.project)}</select></td>
      <td colspan="3" class="small">Hours on this project <input type="number" min="0" step="0.25" data-sk="hours" value="${hrs(sp.hours)}" style="width:72px" ${dis}></td>
      <td colspan="4"></td><td>${dis ? '' : '<button type="button" class="btn sm" data-srm title="Remove this project line">✕</button>'}</td></tr>`; }).join(''); };
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Daily timesheet</h1><p>${esc(coName())} | ${office ? `<select id="tssup" aria-label="Whose sheet" style="max-width:240px;display:inline-block"><option value="*" ${sup === '*' ? 'selected' : ''}>All employees</option>${projects().filter(p => p.d.active !== false && (projTeam(p.id).labourers || []).length).map(p => `<option value="proj:${esc(p.id)}" ${sup === ('proj:' + p.id).toLowerCase() ? 'selected' : ''}>Project: ${esc(p.d.name)} (${(projTeam(p.id).labourers || []).length})</option>`).join('')}${Object.keys((st().ts || {}).sups || {}).map(k => `<option value="${esc(k)}" ${keyOf(sup) === k ? 'selected' : ''}>${esc(supName(k))}</option>`).join('')}${sup && sup !== '*' && !sup.startsWith('proj:') && !((st().ts || {}).sups || {})[keyOf(sup)] ? `<option value="${esc(sup)}" selected>${esc(supName(sup))}</option>` : ''}${!sup ? '<option value="" selected>Choose…</option>' : ''}</select>` : esc(supName(sup))} | ${SH.rows.length} employee${SH.rows.length === 1 ? '' : 's'}</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/timesheet-report?month=${date.slice(0, 7)}${office ? `&sup=${encodeURIComponent(sup)}` : ''}">Month</a>${office ? `<a class="btn ghost" data-link href="${base()}/timesheets?date=${date}">Day overview</a>` : ''}</div></div>
    <div class="row noprint" style="margin-bottom:10px;flex-wrap:wrap;gap:8px"><a class="btn sm" data-link href="${nav(addDays(date, -1))}" aria-label="Previous day">◀</a>
      <input type="date" id="tsd" value="${date}" max="${addDays(today(), 1)}" style="max-width:170px"><a class="btn sm" data-link href="${nav(addDays(date, 1))}" aria-label="Next day">▶</a>
      <b>${DAYS[weekday(date)]}</b>${rest ? ' <span class="badge amber">Rest day: hours worked count as 150% overtime</span>' : ''}${approvedAll ? ' <span class="badge green">Approved by the office</span>' : ''}</div>
    ${!SH.rows.length ? `<div class="note warn">${office ? (sup ? 'No employees are assigned to this supervisor. Assign them in Employees.' : 'Open a supervisor’s sheet from the Day overview.') : 'No employees are assigned to you yet. Ask the office to assign your team.'}</div>` : `
    <div class="panel noprint"><div class="row" style="flex-wrap:wrap;gap:8px">
      <label class="f" style="min-width:220px">Project for the team<select id="tsp"><option value="">Choose…</option>${prj.map(p => opt(p.id, p.d.name, projSel)).join('')}</select></label>
      <label class="f" style="width:110px">In<input id="tsi" type="time" value="07:00"></label><label class="f" style="width:110px">Out<input id="tso" type="time" value="${R.normal >= 8 ? '17:00' : '16:00'}"></label>
      <label class="f" style="width:110px">Break (min)<input id="tsb" type="number" min="0" step="5" value="60"></label>
      <button class="btn" type="button" id="tsall" style="align-self:flex-end">Fill empty rows: present</button><button class="btn" type="button" id="tscopy" style="align-self:flex-end">Copy previous day</button><button class="btn primary" type="button" id="tspunch" style="align-self:flex-end" title="Fill In and Out from each employee’s punches of this day">⏱ Fill from punches</button></div><p class="small" id="tspinfo" style="margin:6px 0 0"></p>
      <p class="small muted" style="margin:6px 0 0">Normal day ${R.normal} h. Hours beyond it are overtime at 125%; night overtime (${esc(R.nightFrom)}–${esc(R.nightTo)}), rest-day (${DAYS[R.restDay]}) and public-holiday work at 150%. Change any figure by hand if needed.</p></div>
    <div class="tablewrap"><table class="lines tsgrid freeze2" style="--c1:44px"><thead><tr><th>#</th><th>Employee</th><th>Status</th><th>Project</th><th>In</th><th>Out</th><th class="n">Break</th><th class="n">Normal</th><th class="n">OT 125%</th><th class="n">OT 150%</th><th>Note</th><th></th></tr></thead><tbody>
    ${SH.rows.map(rowHtml).join('')}
    </tbody><tfoot><tr><td colspan="7" id="tssum"></td><td class="n" id="tsn"></td><td class="n" id="ts1"></td><td class="n" id="ts2"></td><td colspan="2"></td></tr></tfoot></table></div>
    <div class="formbar"><button class="btn primary" id="tssave">Save timesheet</button>${office ? `<button class="btn" id="tsapp">${approvedAll ? 'Undo approval' : 'Save and approve the day'}</button>` : ''}<span class="grow"></span><span class="small muted">${office ? 'Saved rows go to Odoo straight away. Approving locks the day for the supervisor.' : 'Saved rows go to Odoo straight away. You can change the sheet until the office approves the day.'}</span></div>`}`;
  odooBadges(main, date);
  const tb = $('.tsgrid tbody', main);
  const sum = () => {
    const w = SH.rows.filter(r => WORKING.includes(r.d.status));
    $('#tssum', main).textContent = `Present ${count('present') + count('halfday') / 2} | Absent ${count('absent')} | Sick ${count('sick')} | Leave ${count('leave') + count('unpaid')} | Not entered ${SH.rows.filter(r => !r.d.status).length}`;
    $('#tsn', main).textContent = r2(w.reduce((s, r) => s + num(r.d.hours), 0)); $('#ts1', main).textContent = r2(w.reduce((s, r) => s + num(r.d.ot125), 0)); $('#ts2', main).textContent = r2(w.reduce((s, r) => s + num(r.d.ot150), 0));
  };
  const putRow = (i, keys) => { const tr = $(`tr[data-r="${i}"]`, tb), d = SH.rows[i].d; for (const k of keys) { const el = $(`[data-k="${k}"]`, tr); if (el) el.value = ['hours', 'ot125', 'ot150'].includes(k) ? hrs(d[k]) : (d[k] ?? ''); } tr.classList.toggle('tsoff', !!d.status && !WORKING.includes(d.status)); };
  const recompute = i => { const r = SH.rows[i], c = WORKING.includes(r.d.status) ? calc(r.d, date, { ...R, normal: num(r.l.d.normal) || R.normal }) : null; if (c) { Object.assign(r.d, c); putRow(i, ['hours', 'ot125', 'ot150']); } };
  if (tb) {
    tb.addEventListener('input', e => {
      const t = e.target, i = +t.closest('tr').dataset.r, k = t.dataset.k, r = SH.rows[i];
      if (t.dataset.sk) { const j = +t.closest('tr').dataset.s; r.d.extra[j][t.dataset.sk] = t.value; S.dirty = true; mainHint(i); return; }
      if (!k) return; S.dirty = true;
      const prev = r.d[k];
      r.d[k] = t.value;
      if (k === 'status' && t.value === 'leave' && !r.lv) {   // annual leave: ask when it started and when he rejoins
        leaveDialog(r, null, ok => { if (!ok) { r.d.status = prev; putRow(i, ['status']); } else { applyLeave(i); sum(); } });
      }
      if (k === 'status' && prev === 'leave' && t.value !== 'leave' && r.lv) {   // back before the rejoin date
        const lv = r.lv;
        confirmBox(`${esc(r.l.d.name)} is on annual leave, due back on ${fdate(lv.d.rejoin)}. Did he rejoin on ${fdate(date)}? The leave will end on ${fdate(addDays(date, -1))}.`, 'Yes, rejoined').then(async yes => {
          if (!yes) { r.d.status = 'leave'; putRow(i, ['status']); WORKING.includes(t.value) && Object.assign(r.d, { hours: '', ot125: '', ot150: '' }); putRow(i, ['hours', 'ot125', 'ot150']); sum(); return; }
          try { await saveDoc(lv.id, date <= lv.d.from ? { ...lv.d, deleted: true } : { ...lv.d, rejoin: date }, lv.version); r.lv = null; toast(`Leave ended; rejoined ${fdate(date)}`); $(`[data-lname="${i}"]`, main).innerHTML = labCell(r, i); bindLv(); }
          catch (er) { toast(errMsg(er), true); }
        });
      }
      if (k === 'status' && !WORKING.includes(t.value) && splitsOf(r.d).length) { r.d.extra = []; redrawRow(i); }
      if (k === 'status') {
        if (!WORKING.includes(t.value)) { Object.assign(r.d, { hours: '', ot125: '', ot150: '', timeIn: '', timeOut: '', breakMin: '' }); putRow(i, ['hours', 'ot125', 'ot150', 'timeIn', 'timeOut', 'breakMin']); }
        else { if (!r.d.projectId && $('#tsp', main).value) { r.d.projectId = $('#tsp', main).value; putRow(i, ['projectId']); } recompute(i); }
        putRow(i, []);
      }
      if (['timeIn', 'timeOut', 'breakMin'].includes(k)) { if (!r.d.status && (r.d.timeIn || r.d.timeOut)) { r.d.status = 'present'; putRow(i, ['status']); } recompute(i); }
      if (['hours', 'ot125', 'ot150', 'timeIn', 'timeOut', 'breakMin'].includes(k)) mainHint(i);
      if (k === 'status' && WORKING.includes(t.value) !== WORKING.includes(prev)) redrawRow(i);
      sum();
    });
    tb.addEventListener('click', e => {
      const add = e.target.closest('[data-addp]'), rm = e.target.closest('[data-srm]'); if (!add && !rm) return;
      const tr = e.target.closest('tr'), i = +tr.dataset.r, r = SH.rows[i];
      if (add) { if (splitsOf(r.d).length >= 5) return toast('At most 6 projects in one day.', true); r.d.extra = [...splitsOf(r.d), { projectId: '', project: '', hours: '' }]; }
      else r.d.extra = splitsOf(r.d).filter((_, j) => j !== +tr.dataset.s);
      S.dirty = true; redrawRow(i);
      if (add) { const sel = $$(`tr.tssplit[data-r="${i}"] [data-sk="projectId"]`, tb).at(-1); if (sel) sel.focus(); }
    });
    sum();
  }
  function redrawRow(i) {   // the employee's row and its project lines, keeping everything typed
    $$(`tr[data-r="${i}"]`, tb).forEach((tr, n) => { if (n) tr.remove(); });
    const tr = $(`tr[data-r="${i}"]`, tb), tmp = document.createElement('tbody'); tmp.innerHTML = rowHtml(SH.rows[i], i);
    tr.replaceWith(...tmp.children); bindLv(); odooBadges(main, date);
  }
  function mainHint(i) { const el = $(`tr[data-r="${i}"] [data-mainh]`, tb); if (el) { const m = mainHrs(SH.rows[i].d); el.textContent = `${m} h on this project`; el.style.color = m > 0 ? '' : 'var(--red)'; } }
  const applyLeave = i => { const r = SH.rows[i]; r.lv = leaveOn(r.l.id, date); if (r.lv) { Object.assign(r.d, { status: 'leave', projectId: '', hours: '', ot125: '', ot150: '', timeIn: '', timeOut: '', breakMin: '' }); } else if (!r.lv && r.d.status === 'leave' && !r.x) r.d.status = ''; putRow(i, ['status', 'projectId', 'hours', 'ot125', 'ot150', 'timeIn', 'timeOut', 'breakMin']); $(`[data-lname="${i}"]`, main).innerHTML = labCell(r, i); bindLv(); S.dirty = true; };
  const bindLv = () => $$('[data-lv]', main).forEach(b => b.onclick = () => { const i = +b.dataset.lv, r = SH.rows[i]; leaveDialog(r, r.lv, () => { applyLeave(i); sum(); }); });
  bindLv();
  const dateIn = $('#tsd', main); if (dateIn) dateIn.onchange = () => go(nav(dateIn.value || today()));
  const ss = $('#tssup', main); if (ss) ss.onchange = () => { if (S.dirty && !confirm('Leave this sheet without saving?')) { ss.value = sup; return; } S.dirty = false; go(`${base()}/timesheet?sup=${encodeURIComponent(ss.value)}&date=${date}`); };
  const fill = $('#tsall', main);
  if (fill) fill.onclick = () => {
    const p = $('#tsp', main).value, t = { timeIn: $('#tsi', main).value, timeOut: $('#tso', main).value, breakMin: $('#tsb', main).value };
    if (!p) return toast('Choose the project for the team first.', true);
    SH.rows.forEach((r, i) => { if (r.d.status || locked(r)) return; Object.assign(r.d, { status: 'present', projectId: p, ...t }); recompute(i); redrawRow(i); });
    S.dirty = true; sum();
  };
  // punches of this day: first punch in and last punch out per employee (Dubai time)
  const hmD = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dubai' });
  const loadPunches = async () => {
    const { data, error } = await sb.from('punches').select('labourer_id,kind,at,site_name').eq('register_key', S.co.key).gte('at', `${date}T00:00:00+04:00`).lte('at', `${date}T23:59:59+04:00`).order('at');
    if (error) throw error; const m = new Map();
    for (const p of data || []) { const r = m.get(p.labourer_id) || {}; if (p.kind === 'in' && !r.in) { r.in = hmD(p.at); r.site = p.site_name; } if (p.kind === 'out') r.out = hmD(p.at); m.set(p.labourer_id, r); }
    return m;
  };
  loadPunches().then(m => { const el = $('#tspinfo', main); if (!el) return; const n = SH.rows.filter(r => m.has(r.l.id)).length;
    el.innerHTML = n ? `⏱ <b>${n}</b> of ${SH.rows.length} employees punched on this day${SH.rows.filter(r => m.has(r.l.id) && !m.get(r.l.id).out).length ? ` (${SH.rows.filter(r => m.has(r.l.id) && !m.get(r.l.id).out).length} without punch out yet)` : ''}. Press <b>Fill from punches</b> to put their times in.` : '<span class="muted">No punches on this day yet.</span>';
    SH.rows.forEach((r, i) => { const p = m.get(r.l.id), c = $(`[data-lname="${i}"]`, main); if (p && c && !$('.punchhint', c)) c.insertAdjacentHTML('beforeend', `<div class="small muted punchhint">⏱ ${esc(p.in || '—')}–${esc(p.out || '…')}${p.site ? ' · ' + esc(p.site) : ''}</div>`); });
  }).catch(() => { /* punches not available for this login */ });
  const fp = $('#tspunch', main);
  if (fp) fp.onclick = async () => {
    let m; try { m = await loadPunches(); } catch (er) { return toast(errMsg(er), true); }
    const team = $('#tsp', main).value, br = $('#tsb', main).value; let n = 0, noOut = 0;
    SH.rows.forEach((r, i) => {
      const p = m.get(r.l.id); if (!p || !p.in || locked(r)) return;
      if (r.d.status && !WORKING.includes(r.d.status)) return;   // leave, sick, absent… stay as entered
      const proj = r.d.projectId || projectOfLabourer(r.l.id) || team;
      Object.assign(r.d, { status: r.d.status || 'present', timeIn: p.in, ...(p.out ? { timeOut: p.out } : {}), breakMin: r.d.breakMin || br, ...(proj ? { projectId: proj } : {}), punched: true });
      if (!p.out) noOut++;
      recompute(i); redrawRow(i); n++;
    });
    S.dirty = true; sum();
    toast(n ? `${n} row${n === 1 ? '' : 's'} filled from punches${noOut ? `; ${noOut} without punch out (add Out by hand)` : ''}. Check and save.` : 'No punches to fill for this day.', !n);
  };
  const cp = $('#tscopy', main);
  if (cp) cp.onclick = () => {
    let src = null; for (let n = 1; n <= 7 && !src; n++) { const m = new Map(sheetsOn(addDays(date, -n)).map(x => [x.d.labourerId, x.d])); if (SH.rows.some(r => m.has(r.l.id))) src = m; }
    if (!src) return toast('No sheet in the last 7 days to copy.', true);
    SH.rows.forEach((r, i) => { const y = src.get(r.l.id); if (!y || r.d.status || locked(r)) return; Object.assign(r.d, { extra: Array.isArray(y.splits) ? y.splits.slice(1).map(sp => ({ ...sp })) : [], status: y.status, projectId: y.projectId, timeIn: y.timeIn || '', timeOut: y.timeOut || '', breakMin: y.breakMin ?? '', hours: y.hours, ot125: y.ot125, ot150: y.ot150 }); if (WORKING.includes(r.d.status)) recompute(i); redrawRow(i); });
    S.dirty = true; sum(); toast('Copied. Check and save.');
  };
  const sv = $('#tssave', main); if (sv) sv.onclick = () => saveSheet(main, query, null);
  const ap = $('#tsapp', main); if (ap) ap.onclick = () => saveSheet(main, query, !approvedAll);
}
const labCell = (r, i) => `<b>${esc(r.l.d.name)}</b><br><span class="small muted">${esc([r.l.d.empNo, r.l.d.trade].filter(Boolean).join(' · '))}</span>${r.lv ? `<br><button type="button" class="badge amber lvbtn" data-lv="${i}" title="Change the leave dates">${esc(lvText(r.lv))}</button>` : ''}`;
/** ask (or change) the leave start and the rejoin date; done(true) after saving, done(false) when cancelled */
function leaveDialog(r, lv, done) {
  if ($('#lvok')) return;   // already open
  const date = SH.date, d = lv ? lv.d : { from: date, rejoin: '' };
  const m = modal(`<h2>Annual leave</h2><p><b>${esc(r.l.d.name)}</b>${r.l.d.empNo ? ` <span class="muted small">${esc(r.l.d.empNo)}</span>` : ''}</p>
    <div class="grid"><label class="f">Leave starts<input id="lvf" type="date" value="${esc(d.from)}"></label><label class="f">Rejoins on<span class="hint">first day back at work</span><input id="lvr" type="date" value="${esc(d.rejoin)}"></label>
    <label class="f full">Note<input id="lvn" value="${esc(d.note || '')}" maxlength="200" placeholder="e.g. home country, ticket booked"></label></div>
    <p class="small muted" id="lvd"></p><p class="small muted">Every day from the leave start until the day before he rejoins shows as Annual leave, on the daily sheet and in the monthly register. If he comes back early, set him Present on that day.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px">${lv ? '<button class="btn danger" id="lvx" style="margin-right:auto">Delete this leave</button>' : ''}<button class="btn" id="lvc">Cancel</button><button class="btn primary" id="lvok">Save leave</button></div>`);
  let saved = false;
  const days = () => { const a = $('#lvf', m.el).value, b = $('#lvr', m.el).value; $('#lvd', m.el).textContent = a && b && b > a ? `${Math.round((Date.parse(b) - Date.parse(a)) / 864e5)} days of leave, back on ${DAYS[weekday(b)]} ${fdate(b)}.` : ''; };
  $('#lvf', m.el).oninput = days; $('#lvr', m.el).oninput = days; days();
  const close = () => { m.close(); if (!saved) done(false); };
  $('#lvc', m.el).onclick = close;
  $('#lvok', m.el).onclick = async () => {
    const from = $('#lvf', m.el).value, rejoin = $('#lvr', m.el).value;
    if (!from) return toast('Enter the day the leave starts.', true);
    if (!rejoin) return toast('Enter the rejoin date (the first day back at work).', true);
    if (rejoin <= from) return toast('The rejoin date must be after the leave start.', true);
    const clash = live('leave').find(x => x.id !== (lv && lv.id) && x.d.labourerId === r.l.id && x.d.from < rejoin && from < x.d.rejoin);
    if (clash) return toast(`This overlaps his other leave (${fdate(clash.d.from)} to ${fdate(clash.d.rejoin)}). Change that one instead.`, true);
    const data = { ...(lv ? lv.d : {}), type: 'leave', kind: 'leave', labourerId: r.l.id, labourer: r.l.d.name, empNo: r.l.d.empNo || '', supervisor: keyOf(r.l.d.supervisor), from, rejoin, note: clean($('#lvn', m.el).value) };
    try { await saveDoc(lv ? lv.id : 'lv_' + newId(), data, lv ? lv.version : null); saved = true; m.close(); toast(`Annual leave saved: back on ${fdate(rejoin)}`); done(true); }
    catch (e) { toast(/row-level security/i.test(errMsg(e)) ? 'Leave could not be saved. The office must run supabase-setup/12_leave_periods.sql.' : errMsg(e), true); }
  };
  const x = $('#lvx', m.el);
  if (x) x.onclick = async () => {
    if (!(await confirmBox(`Delete this annual leave (${fdate(d.from)} to ${fdate(d.rejoin)})? Days already saved on the sheet keep their status.`, 'Delete', true))) return;
    try { await saveDoc(lv.id, { ...lv.d, deleted: true }, lv.version); saved = true; m.close(); toast('Leave deleted'); done(true); } catch (e) { toast(errMsg(e), true); }
  };
}

/** send the company's saved timesheets to Odoo now (the odoo-sync function; quietly does nothing when Odoo is not connected) */
async function pushOdoo(main, date) {
  try {
    const { data, error } = await sb.functions.invoke('odoo-sync', { body: { register_key: S.co.key, push: true } });
    if (error || !data || data.notConnected) return;
    const r = (data.results || [])[0]; if (!r) return;
    if (!r.ok) toast(`Saved in Basix, but Odoo did not accept it: ${r.error}`, true);
    else if (r.counts && (r.counts.sent || r.counts.updated || r.counts.removed)) toast(`Sent to Odoo (${r.counts.sent + r.counts.updated + r.counts.removed} line${r.counts.sent + r.counts.updated + r.counts.removed === 1 ? '' : 's'})`);
    else if (r.counts && r.counts.failed) toast(`${r.counts.failed} row(s) could not go to Odoo. See the red Odoo badges.`, true);
  } catch (_) { /* offline or function not deployed: the 30-minute run sends it later */ }
  if (SH && SH.date === date && $('.tsgrid', main)) odooBadges(main, date);
}
/** ✓ / error badges from the Odoo link table */
async function odooBadges(main, date) {
  try {
    const { data, error } = await sb.rpc('ezb_odoo_ts_status', { k: S.co.key, p_date: date });
    if (error || !data) return;
    const per = new Map(); for (const m of data) { const k = m.doc_id.split('#')[0]; if (!per.has(k)) per.set(k, []); per.get(k).push(m); }
    for (const [k, ms] of per) {
      const el = $(`[data-ob="${CSS.escape(k)}"]`, main); if (!el) continue;
      const bad = ms.find(m => m.error), ok = ms.filter(m => m.line_id && !m.error).length;
      el.innerHTML = bad ? `<span class="badge red" title="${esc(odooErr(bad.error))}">Odoo ✗</span>` : ok ? `<span class="badge green" title="In Odoo${ok > 1 ? ` as ${ok} lines` : ''}">Odoo ✓${ok > 1 ? ' ×' + ok : ''}</span>` : '';
    }
  } catch (_) { /* SQL file 11 not run yet */ }
}
const odooErr = e => e === 'labourer' ? 'The employee is not linked to an Odoo employee.' : e === 'project' ? 'The project is not an Odoo project.' : String(e || '');

async function saveSheet(main, query, approve) {
  const { date, sup, office } = SH, prj = new Map(projects().map(p => [p.id, p.d.name])), out = [];
  for (const r of SH.rows) {
    const d = r.d, was = r.x ? r.x.d : null;
    if (!office && was && (was.approved || was.locked)) continue;
    if (!d.status) { if (was && !was.deleted) out.push({ id: r.x.id, data: { ...was, deleted: true } }); continue; }
    if (WORKING.includes(d.status) && !d.projectId) return toast(`Choose the project for ${r.l.d.name}.`, true);
    if (WORKING.includes(d.status) && !(tot(d) > 0)) return toast(`Enter the hours (or time in and out) for ${r.l.d.name}.`, true);
    if (tot(d) > 24) return toast(`${r.l.d.name}: more than 24 hours in one day.`, true);
    const w = WORKING.includes(d.status);
    const data = { ...(was || {}), type: 'timesheet', date, labourerId: r.l.id, labourer: r.l.d.name, empNo: r.l.d.empNo || '', supervisor: sup === '*' ? keyOf(r.l.d.supervisor || '') : sup,
      status: d.status, projectId: w ? d.projectId : '', project: w ? prj.get(d.projectId) || '' : '',
      timeIn: w ? d.timeIn || '' : '', timeOut: w ? d.timeOut || '' : '', breakMin: w && d.breakMin !== '' ? num(d.breakMin) : '',
      hours: w ? r2(num(d.hours)) : 0, ot125: w ? r2(num(d.ot125)) : 0, ot150: w ? r2(num(d.ot150)) : 0, note: clean(d.note) };
    delete data.deleted; delete data.splits;
    const ex = w ? splitsOf(d).filter(x => x.projectId || num(x.hours)) : [];
    if (ex.length) {   // worked on more than one project
      if (ex.some(x => !x.projectId)) return toast(`${r.l.d.name}: choose the project on each project line.`, true);
      if (ex.some(x => !(num(x.hours) > 0))) return toast(`${r.l.d.name}: enter the hours on each project line.`, true);
      const ids = [d.projectId, ...ex.map(x => x.projectId)];
      if (new Set(ids).size !== ids.length) return toast(`${r.l.d.name}: the same project is listed twice.`, true);
      const main1 = mainHrs(d);
      if (!(main1 > 0)) return toast(`${r.l.d.name}: the project lines add up to ${r2(tot(d) - main1)} h, but the day has only ${tot(d)} h. Lower them or raise the day's hours.`, true);
      data.splits = [{ projectId: d.projectId, project: prj.get(d.projectId) || '', hours: main1 }, ...ex.map(x => ({ projectId: x.projectId, project: prj.get(x.projectId) || x.project || '', hours: r2(num(x.hours)) }))];
    }
    if (approve === true) Object.assign(data, { approved: true, locked: true, approvedBy: S.user.email, approvedAt: new Date().toISOString() });
    if (approve === false) Object.assign(data, { approved: false, locked: false });
    const changed = !was || was.deleted || ['status', 'projectId', 'timeIn', 'timeOut', 'breakMin', 'hours', 'ot125', 'ot150', 'note', 'supervisor', 'approved'].some(k => String(was[k] ?? '') !== String(data[k] ?? '')) || JSON.stringify(was.splits || null) !== JSON.stringify(data.splits || null);
    if (changed) out.push({ id: r.x ? r.x.id : `ts_${date}_${r.l.id}`, data });
  }
  if (approve === true && SH.rows.some(r => !r.d.status) && !(await confirmBox(`${SH.rows.filter(r => !r.d.status).length} employees have no status for ${fdate(date)}. Approve the day anyway?`, 'Approve'))) return;
  if (!out.length) { S.dirty = false; return toast('Nothing changed.'); }
  const btns = $$('.formbar button', main); btns.forEach(b => b.disabled = true);
  try {
    await insertMany(out.map(r => ({ register_key: S.co.key, path: dataPath(), id: r.id, data: r.data })));
    S.dirty = false; toast(approve === true ? 'Saved and approved' : approve === false ? 'Approval undone; the supervisor can change the day again' : `Timesheet saved (${out.length} row${out.length === 1 ? '' : 's'})`);
    renderSheet(main, query);
    pushOdoo(main, date);
  } catch (e) {
    btns.forEach(b => b.disabled = false);
    const m = errMsg(e);
    toast(/row-level security|not allowed to change/i.test(m) ? 'The office has approved part of this day, or an employee was moved to another supervisor. Reload the page.' : /docs_timesheet_day_uq/.test(m) ? 'Someone else saved this employee for this day at the same time. Reload the page.' : m, true);
  }
}

/* ====================== day overview and approval (office) ====================== */
export function renderTsDay(main, query) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const labs = labourers(), rows = new Map(sheetsOn(date).map(x => [x.d.labourerId, x.d]));
  const groups = new Map(); for (const l of labs) { const k = keyOf(l.d.supervisor) || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
  const keys = [...groups.keys()].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
  const nav = d => `${base()}/timesheets?date=${d}`;
  const all = { n: 0, p: 0, a: 0, o: 0, s: 0, l: 0, u: 0, h: 0, off: 0, miss: 0 };
  const body = keys.map(k => {
    const team = groups.get(k), ds = team.map(l => rows.get(l.id)).filter(Boolean), away = team.filter(l => !rows.get(l.id) && leaveOn(l.id, date)).length;
    const c = s => ds.filter(d => d.status === s).length, ot = r2(ds.reduce((s, d) => s + num(d.ot125) + num(d.ot150), 0)), ap = ds.length && ds.every(d => d.approved);
    all.n += team.length; all.p += c('present') + c('halfday') / 2; all.a += c('absent'); all.o += ot; all.s += c('sick'); all.l += c('leave') + away; all.u += c('unpaid'); all.h += c('holiday'); all.off += c('off'); all.miss += team.length - ds.length - away;
    return `<tr class="${k ? 'click' : ''}" ${k ? `data-go="${base()}/timesheet?sup=${encodeURIComponent(k)}&date=${date}"` : ''}><td>${k ? supLabel(k) : '<span class="badge amber">Not assigned</span>'}</td><td class="n">${team.length}</td><td class="n">${ds.length + away}${ds.length + away < team.length ? ` <span class="badge amber">${team.length - ds.length - away} missing</span>` : ''}</td>
      <td class="n">${c('present') + c('halfday') / 2}</td><td class="n">${c('absent')}</td><td class="n">${c('sick')}</td><td class="n">${c('leave') + away}</td><td class="n">${c('unpaid')}</td><td class="n">${fmt(ot)}</td>
      <td>${!ds.length ? '<span class="muted small">Not entered</span>' : ap ? '<span class="badge green">Approved</span>' : '<span class="badge">Waiting</span>'} <span data-oerr="${esc(k)}"></span></td></tr>`;
  }).join('');
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Timesheets: day overview</h1><p>${esc(coName())} | ${labs.length} employees | open a supervisor to check, correct and approve the day</p></div>
    <div class="row"><a class="btn primary" data-link href="${base()}/timesheet?sup=*&date=${date}">All employees: one sheet</a><button class="btn" onclick="window.print()">Print</button><a class="btn" data-link href="${base()}/timesheet-report?month=${date.slice(0, 7)}">Monthly register</a></div></div>
    <div class="row noprint" style="margin-bottom:10px;gap:8px"><a class="btn sm" data-link href="${nav(addDays(date, -1))}">◀</a><input type="date" id="tsd" value="${date}" style="max-width:170px"><a class="btn sm" data-link href="${nav(addDays(date, 1))}">▶</a><b>${DAYS[weekday(date)]}</b></div>
    <div class="figs"><div class="fig"><div class="v">${all.n}</div><div class="l">Employees</div></div><div class="fig"><div class="v">${all.p}</div><div class="l">Present</div></div><div class="fig"><div class="v">${all.a}</div><div class="l">Absent</div></div><div class="fig"><div class="v">${all.s}</div><div class="l">Sick leave</div></div><div class="fig"><div class="v">${all.l}</div><div class="l">Annual leave</div></div><div class="fig"><div class="v">${all.u}</div><div class="l">Unpaid leave</div></div>${all.h ? `<div class="fig"><div class="v">${all.h}</div><div class="l">Public holiday</div></div>` : ''}${all.off ? `<div class="fig"><div class="v">${all.off}</div><div class="l">Rest day</div></div>` : ''}${all.miss ? `<div class="fig"><div class="v">${all.miss}</div><div class="l">Not entered</div></div>` : ''}<div class="fig"><div class="v">${fmt(all.o)}</div><div class="l">Overtime hours</div></div></div>
    <div class="tablewrap"><table><thead><tr><th>Supervisor</th><th class="n">Team</th><th class="n">Entered</th><th class="n">Present</th><th class="n">Absent</th><th class="n">Sick</th><th class="n">Annual leave</th><th class="n">Unpaid</th><th class="n">Overtime h</th><th>Status</th></tr></thead><tbody>
    ${body || `<tr><td colspan="10" class="muted">No employees yet. Add them in <a data-link href="${base()}/labour">Employees</a> or connect Odoo in <a data-link href="${base()}/timesheet-settings">Timesheet settings</a>.</td></tr>`}</tbody></table></div>`;
  $('#tsd', main).onchange = e => go(nav(e.target.value || today()));
  $$('[data-go]', main).forEach(el => el.onclick = () => go(el.dataset.go));
  sb.rpc('ezb_odoo_ts_status', { k: S.co.key, p_date: date }).then(({ data }) => {
    if (!data) return; const byDoc = new Map(sheetsOn(date).map(x => [x.id, keyOf(x.d.supervisor)])), bad = new Map();
    for (const m of data) if (m.error) { const s = byDoc.get(m.doc_id.split('#')[0]) || ''; bad.set(s, (bad.get(s) || 0) + 1); }
    for (const [s, n] of bad) { const el = $(`[data-oerr="${CSS.escape(s)}"]`, main); if (el) el.innerHTML = `<span class="badge red">${n} not in Odoo</span>`; }
  }, () => {});
}

/* ====================== monthly register ====================== */
const monthDays = month => { const [y, m] = month.split('-').map(Number), nd = new Date(Date.UTC(y, m, 0)).getUTCDate(); return Array.from({ length: nd }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`); };
/** one employee's month: days by status (leave periods fill unsaved days), hours */
function summarise(l, days, by, t, R) {
  const o = { present: 0, absent: 0, sick: 0, leave: 0, unpaid: 0, holiday: 0, off: 0, halfday: 0, missing: 0, hours: 0, ot125: 0, ot150: 0 };
  for (const d of days) { const r = by.get(`${l.id}|${d}`); if (!r) { if (leaveOn(l.id, d)) o.leave++; else if (d <= t && weekday(d) !== R.restDay) o.missing++; continue; }
    if (r.status === 'present') o.present++; else if (r.status === 'halfday') { o.present += 0.5; o.halfday++; } else o[r.status] = (o[r.status] || 0) + 1;
    o.hours += num(r.hours); o.ot125 += num(r.ot125); o.ot150 += num(r.ot150); }
  return o;
}
export function renderTsReport(main, query) {
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const sup = S.co.supOnly ? myEmail() : String(query.get('sup') || '').toLowerCase();
  const [y, m] = month.split('-').map(Number), nd = new Date(Date.UTC(y, m, 0)).getUTCDate(), days = Array.from({ length: nd }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const labs = labourers().filter(l => !sup || keyOf(l.d.supervisor) === keyOf(sup));
  const ids = new Set(labs.map(l => l.id)), rows = live('timesheet').filter(x => x.d.date && x.d.date.startsWith(month) && ids.has(x.d.labourerId));
  const by = new Map(); for (const x of rows) by.set(`${x.d.labourerId}|${x.d.date}`, x.d);
  const t = today(), R = rules(), sups = [...new Set(labourers().map(l => keyOf(l.d.supervisor)).filter(Boolean))].sort();
  const sumRow = l => summarise(l, days, by, t, R);
  const S1 = labs.map(l => [l, sumRow(l)]), T = k => r2(S1.reduce((s, [, o]) => s + o[k], 0));
  const pj = new Map(); for (const x of rows) for (const q of projParts(x.d)) { const k = q.project || '(no project)', p = pj.get(k) || { n: 0, o1: 0, o2: 0, people: new Set() }; p.n += q.n; p.o1 += q.o1; p.o2 += q.o2; p.people.add(x.d.labourerId); pj.set(k, p); }
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Monthly timesheet register</h1><p>${esc(coName())} | ${new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}${sup ? ` | supervisor ${esc(sup)}` : ' | all supervisors'}</p></div>
    <div class="row"><button class="btn" onclick="window.print()">Print</button><button class="btn" id="csv1">Summary CSV</button><button class="btn" id="csv2">Daily register CSV</button></div></div>
    <div class="row noprint" style="margin-bottom:10px;gap:8px"><input type="month" id="tsm" value="${month}" style="max-width:180px">${S.co.supOnly ? '' : `<select id="tss" style="max-width:280px"><option value="">All supervisors</option>${sups.map(s => `<option value="${esc(s)}" ${s === sup ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`}</div>
    <h2>Summary per employee</h2><div class="tablewrap"><table id="t1"><thead><tr><th>Employee</th><th>Emp no.</th><th>Trade</th>${S.co.supOnly ? '' : '<th>Supervisor</th>'}<th class="n">Present</th><th class="n">Absent</th><th class="n">Sick</th><th class="n">Annual leave</th><th class="n">Unpaid</th><th class="n">Public hol.</th><th class="n">Rest</th><th class="n">Not entered</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total h</th></tr></thead><tbody>
    ${S1.map(([l, o]) => `<tr><td>${esc(l.d.name)}</td><td class="small">${esc(l.d.empNo || '')}</td><td class="small">${esc(l.d.trade || '')}</td>${S.co.supOnly ? '' : `<td class="small">${esc(l.d.supervisor || '')}</td>`}<td class="n">${o.present}</td><td class="n">${o.absent || ''}</td><td class="n">${o.sick || ''}</td><td class="n">${o.leave || ''}</td><td class="n">${o.unpaid || ''}</td><td class="n">${o.holiday || ''}</td><td class="n">${o.off || ''}</td><td class="n">${o.missing ? `<span class="badge amber">${o.missing}</span>` : ''}</td><td class="n">${r2(o.hours)}</td><td class="n">${r2(o.ot125) || ''}</td><td class="n">${r2(o.ot150) || ''}</td><td class="n"><b>${r2(o.hours + o.ot125 + o.ot150)}</b></td></tr>`).join('') || `<tr><td colspan="16" class="muted">No employees.</td></tr>`}
    </tbody><tfoot><tr><td colspan="${S.co.supOnly ? 3 : 4}">Total (${labs.length})</td><td class="n">${T('present')}</td><td class="n">${T('absent')}</td><td class="n">${T('sick')}</td><td class="n">${T('leave')}</td><td class="n">${T('unpaid')}</td><td class="n">${T('holiday')}</td><td class="n">${T('off')}</td><td class="n">${T('missing')}</td><td class="n">${T('hours')}</td><td class="n">${T('ot125')}</td><td class="n">${T('ot150')}</td><td class="n">${r2(T('hours') + T('ot125') + T('ot150'))}</td></tr></tfoot></table></div>
    <h2>Hours per project</h2><div class="tablewrap"><table><thead><tr><th>Project</th><th class="n">Employees</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total h</th></tr></thead><tbody>
    ${[...pj.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, p]) => `<tr><td>${esc(k)}</td><td class="n">${p.people.size}</td><td class="n">${r2(p.n)}</td><td class="n">${r2(p.o1)}</td><td class="n">${r2(p.o2)}</td><td class="n"><b>${r2(p.n + p.o1 + p.o2)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No hours this month.</td></tr>'}</tbody></table></div>
    <h2>Daily register</h2><p class="small muted">${STATUSES.map(([, l, c]) => `${c} = ${l}`).join(' · ')}. Number = total hours that day.</p>
    <div class="tablewrap"><table id="t2" class="tsreg"><thead><tr><th>Employee</th>${days.map(d => `<th class="n${weekday(d) === rules().restDay ? ' rest' : ''}">${+d.slice(8)}</th>`).join('')}</tr></thead><tbody>
    ${labs.map(l => `<tr><td style="white-space:nowrap">${esc(l.d.name)}</td>${days.map(d => { const r = by.get(`${l.id}|${d}`); if (!r) return leaveOn(l.id, d) ? '<td class="n tsx" title="Annual leave">L</td>' : `<td class="n muted">${d <= t ? '·' : ''}</td>`; const h = tot(r); return `<td class="n${WORKING.includes(r.status) ? '' : ' tsx'}" title="${esc(ST[r.status]?.l || '')}${projParts(r).map(q => ` · ${esc(q.project)} ${q.total} h`).join('')}">${WORKING.includes(r.status) && r.status === 'present' ? h : `${ST[r.status]?.c || '?'}${h ? ' ' + h : ''}`}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  const nav = (mm, ss) => go(`${base()}/timesheet-report?month=${mm}${ss ? `&sup=${encodeURIComponent(ss)}` : ''}`);
  $('#tsm', main).onchange = e => nav(e.target.value || month, sup);
  const ss = $('#tss', main); if (ss) ss.onchange = e => nav(month, e.target.value);
  $('#csv1', main).onclick = () => download(`${S.co.key}-timesheet-${month}.csv`, tableCsv($('#t1', main)), 'text/csv');
  $('#csv2', main).onclick = () => download(`${S.co.key}-timesheet-daily-${month}.csv`, tableCsv($('#t2', main)), 'text/csv');
}

/* ====================== overtime payable (office) ====================== */
// Salaries are kept in Settings → tsPay (never in the employee rows, which supervisors can read; the supervisor
// profile from the database leaves tsPay out). OT on basic ÷ 30 ÷ normal hours (UAE Labour Law); a day's deduction
// for absent and unpaid leave = total salary ÷ 30 by default, or basic ÷ 30.
/** an employee's salary periods, oldest first: [{from: '' | 'YYYY-MM-DD', basic, allow}] ('' = from the start) */
export function payRates(id) {
  const p = (st().tsPay || {})[id]; if (!p) return [];
  if (Array.isArray(p.rates)) return [...p.rates].sort((a, b) => (a.from || '').localeCompare(b.from || ''));
  return p.basic || p.allow ? [{ from: '', basic: num(p.basic), allow: num(p.allow) }] : [];   // saved before increments existed
}
/** the salary in force on a date, or null */
export const rateOn = (id, date) => { let r = null; for (const x of payRates(id)) if (!x.from || x.from <= date) r = x; return r; };
const hourlyOf = (rt, nh) => rt ? num(rt.basic) / 30 / nh : 0;
const dailyOf = (rt, basis) => rt ? (basis === 'basic' ? num(rt.basic) : num(rt.basic) + num(rt.allow)) / 30 : 0;
/** salary, overtime and deductions of a month for the employees of one supervisor (or all, or one employee):
 *  day by day, at the salary in force on each day (an increment takes effect on its date) */
export function payMonth(month, sup = '', labId = '') {
  const days = monthDays(month), t = today(), R = rules(), P = payRules();
  const labs = labourers().filter(l => (!sup || keyOf(l.d.supervisor) === keyOf(sup)) && (!labId || l.id === labId));
  const ids = new Set(labs.map(l => l.id)), by = new Map();
  for (const x of live('timesheet')) if (x.d.date && x.d.date.startsWith(month) && ids.has(x.d.labourerId)) by.set(`${x.d.labourerId}|${x.d.date}`, x.d);
  return labs.map(l => {
    const o = summarise(l, days, by, t, R), nh = num(l.d.normal) || R.normal;
    let basicM = 0, allowM = 0, ot125Pay = 0, ot150Pay = 0, absDed = 0, unpDed = 0, halfDed = 0;
    for (const dd of days) {
      const rt = rateOn(l.id, dd); if (!rt) continue;
      basicM += num(rt.basic) / days.length; allowM += num(rt.allow) / days.length;   // one salary all month = that salary; an increment is shared by calendar days
      const r = by.get(`${l.id}|${dd}`); if (!r) continue;
      ot125Pay += hourlyOf(rt, nh) * 1.25 * num(r.ot125); ot150Pay += hourlyOf(rt, nh) * 1.5 * num(r.ot150);
      if (r.status === 'absent') absDed += dailyOf(rt, P.dedBasis); else if (r.status === 'unpaid') unpDed += dailyOf(rt, P.dedBasis); else if (P.halfDay && r.status === 'halfday') halfDed += dailyOf(rt, P.dedBasis) / 2;
    }
    const cur = rateOn(l.id, days.at(-1)), inc = payRates(l.id).find(x => x.from && x.from >= days[0] && x.from <= days.at(-1));
    basicM = r2(basicM); allowM = r2(allowM); ot125Pay = r2(ot125Pay); ot150Pay = r2(ot150Pay); absDed = r2(absDed); unpDed = r2(unpDed); halfDed = r2(halfDed);
    const salary = r2(basicM + allowM), otPay = r2(ot125Pay + ot150Pay), ded = r2(absDed + unpDed + halfDed);
    return { l, o, basic: cur ? num(cur.basic) : 0, allow: cur ? num(cur.allow) : 0, hourly: hourlyOf(cur, nh), daily: dailyOf(cur, P.dedBasis), inc,
      basicM, allowM, salary, ot125Pay, ot150Pay, otPay, absDed, unpDed, halfDed, ded, net: r2(salary + otPay - ded) };
  });
}
const payRules = () => ({ dedBasis: (st().tsPayRules || {}).dedBasis === 'basic' ? 'basic' : 'gross', halfDay: !!(st().tsPayRules || {}).halfDay });
export function renderTsPay(main, query) {
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const sup = String(query.get('sup') || '').toLowerCase(), days = monthDays(month), t = today(), R = rules(), P = payRules();
  const sups = [...new Set(labourers().map(l => keyOf(l.d.supervisor)).filter(Boolean))].sort((a, b) => supName(a).localeCompare(supName(b)));
  const rows = payMonth(month, sup), T = k => r2(rows.reduce((s, r) => s + r[k], 0)), noRate = rows.filter(r => !r.basic).length;
  const mname = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Salary and overtime payable</h1><p>${esc(coName())} | ${mname}${sup ? ` | ${esc(supName(sup))}` : ' | all supervisors'}</p></div>
    <div class="row"><a class="btn primary" data-link href="${base()}/payslips?month=${month}${sup ? `&sup=${encodeURIComponent(sup)}` : ''}">Payslips for all: print or PDF</a><button class="btn" onclick="window.print()">Print</button><button class="btn" id="pcsv">Download CSV</button></div></div>
    <div class="row noprint" style="margin-bottom:10px;gap:8px;flex-wrap:wrap"><input type="month" id="pm" value="${month}" style="max-width:180px"><select id="ps" style="max-width:260px"><option value="">All supervisors</option>${sups.map(s => `<option value="${esc(s)}" ${s === sup ? 'selected' : ''}>${esc(supName(s))}</option>`).join('')}</select>
      <label class="f" style="max-width:250px">Absent / unpaid day deducted at<select id="pded"><option value="gross" ${P.dedBasis === 'gross' ? 'selected' : ''}>Total salary ÷ 30</option><option value="basic" ${P.dedBasis === 'basic' ? 'selected' : ''}>Basic salary ÷ 30</option></select></label>
      <label class="check" style="align-self:end"><input type="checkbox" id="phalf" ${P.halfDay ? 'checked' : ''}> Deduct half days as ½ day</label></div>
    ${noRate ? `<div class="note warn noprint">${noRate} employee${noRate === 1 ? ' has' : 's have'} no salary yet, so overtime and deductions show as 0. Press <b>Salary</b> on the row (or click the employee in Employees) to enter it.</div>` : ''}
    <div class="figs"><div class="fig"><div class="v">${fmt(T('salary'))}</div><div class="l">Salaries (AED)</div></div><div class="fig"><div class="v">${fmt(T('otPay'))}</div><div class="l">Overtime pay (AED)</div></div><div class="fig"><div class="v">${fmt(T('ded'))}</div><div class="l">Absent / unpaid deductions (AED)</div></div><div class="fig"><div class="v">${fmt(T('net'))}</div><div class="l">Net payable (AED)</div></div></div>
    <div class="tablewrap"><table id="pt" class="paygrid freeze2" style="--c1:170px"><thead><tr><th>Employee</th><th>Emp no.</th><th class="n">Basic salary</th><th class="n">Allowances</th><th class="n">Hourly rate (OT)</th><th class="n">Daily rate (per absent / unpaid day)</th><th class="n">Salary this month</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Overtime pay</th><th class="n">Absent days</th><th class="n">Unpaid days</th><th class="n">Deduction</th><th class="n">Net payable</th><th class="noprint"></th></tr></thead><tbody>
    ${rows.map(r => `<tr data-id="${r.l.id}"><td>${esc(r.l.d.name)}</td><td class="small">${esc(r.l.d.empNo || '')}</td>
      <td class="n">${r.basic ? fmt(r.basic) : ''}${r.inc ? `<br><span class="badge amber" title="Salary changed in this month; each day uses the salary in force that day">from ${fdate(r.inc.from)}</span>` : ''}</td>
      <td class="n">${r.allow ? fmt(r.allow) : ''}</td>
      <td class="n">${r.hourly ? fmt(r.hourly) : ''}</td><td class="n">${r.daily ? fmt(r.daily) : ''}</td><td class="n">${r.salary ? fmt(r.salary) : ''}</td><td class="n">${r2(r.o.ot125) || ''}</td><td class="n">${r2(r.o.ot150) || ''}</td><td class="n">${r.otPay ? fmt(r.otPay) : ''}</td>
      <td class="n">${r.o.absent || ''}</td><td class="n">${r.o.unpaid || ''}</td><td class="n">${r.ded ? '−' + fmt(r.ded) : ''}</td><td class="n"><b>${fmt(r.net)}</b></td><td class="noprint" style="white-space:nowrap"><a class="btn sm" data-link href="${base()}/payslips?month=${month}&lab=${encodeURIComponent(r.l.id)}">Payslip</a> <button class="btn sm" data-psal="${r.l.id}">Salary</button></td></tr>`).join('') || '<tr><td colspan="15" class="muted">No employees.</td></tr>'}
    </tbody><tfoot><tr><td colspan="6">Total (${rows.length})</td><td class="n">${fmt(T('salary'))}</td><td class="n">${r2(rows.reduce((s, r) => s + r.o.ot125, 0))}</td><td class="n">${r2(rows.reduce((s, r) => s + r.o.ot150, 0))}</td><td class="n">${fmt(T('otPay'))}</td><td class="n">${r2(rows.reduce((s, r) => s + r.o.absent, 0))}</td><td class="n">${r2(rows.reduce((s, r) => s + r.o.unpaid, 0))}</td><td class="n">−${fmt(T('ded'))}</td><td class="n">${fmt(T('net'))}</td><td class="noprint"></td></tr></tfoot></table></div>
    <p class="small muted">Each day uses the salary in force on that day, so an increment counts from its effective date. Hourly rate = basic salary ÷ 30 ÷ normal hours a day (${R.normal} h, or the employee’s own). Overtime pay = hourly rate × (OT 125% hours × 1.25 + OT 150% hours × 1.5). Daily rate = (${P.dedBasis === 'basic' ? 'basic' : 'basic + allowances'}) ÷ 30; deduction = daily rate × (absent days + unpaid leave days${P.halfDay ? ' + ½ × half days' : ''}). Salary this month = basic + allowances (shared by calendar days when an increment starts during the month). Net payable = salary + overtime pay − deduction. Salaries are visible only to full-company logins, never to supervisors.</p>`;
  const nav = (mm, ss) => go(`${base()}/timesheet-pay?month=${mm}${ss ? `&sup=${encodeURIComponent(ss)}` : ''}`);
  $('#pm', main).onchange = e => nav(e.target.value || month, sup);
  $('#ps', main).onchange = e => nav(month, e.target.value);
  const saveRules = async patch => { try { await saveSettings({ ...st(), tsPayRules: { ...(st().tsPayRules || {}), ...patch } }); renderTsPay(main, query); } catch (e) { toast(errMsg(e), true); } };
  $('#pded', main).onchange = e => saveRules({ dedBasis: e.target.value });
  $('#phalf', main).onchange = e => saveRules({ halfDay: e.target.checked });
  $$('[data-psal]', main).forEach(b => b.onclick = () => labourDialog(main, S.co.byId.get(b.dataset.psal), [], () => renderTsPay(main, query)));
  $('#pcsv', main).onclick = () => {
    const head = ['Employee', 'Emp no.', 'Supervisor', 'Basic salary', 'Allowances', 'Hourly rate (OT)', 'Daily rate (per absent / unpaid day)', 'Salary this month', 'OT 125% h', 'OT 150% h', 'Overtime pay', 'Absent days', 'Unpaid days', 'Deduction', 'Net payable'];
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(','), ...rows.map(r => [r.l.d.name, r.l.d.empNo || '', supName(r.l.d.supervisor), r.basic, r.allow, r2(r.hourly), r2(r.daily), r.salary, r2(r.o.ot125), r2(r.o.ot150), r.otPay, r.o.absent, r.o.unpaid, r.ded, r.net].map(q).join(','))];
    download(`${S.co.key}-overtime-payable-${month}.csv`, lines.join('\r\n'), 'text/csv');
  };
}

/* ====================== payslips (office) ====================== */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const words3 = n => { const h = Math.floor(n / 100), r = n % 100; return [h ? `${ONES.at(h)} Hundred` : '', r < 20 ? ONES.at(r) : `${TENS.at(Math.floor(r / 10))}${r % 10 ? ' ' + ONES.at(r % 10) : ''}`].filter(Boolean).join(' '); };
const words = n => { if (!n) return 'Zero'; const parts = [], m = Math.floor(n / 1e6), k = Math.floor(n % 1e6 / 1000), u = n % 1000; if (m) parts.push(`${words3(m)} Million`); if (k) parts.push(`${words3(k)} Thousand`); if (u) parts.push(words3(u)); return parts.join(' '); };
/** "AED One Thousand Six Hundred Twenty Three and Fils 44 Only" */
export const aedWords = v => { const neg = v < 0, a = Math.abs(r2(v)), d = Math.floor(a), f = Math.round((a - d) * 100); return `${neg ? 'Minus ' : ''}AED ${words(d)}${f ? ` and Fils ${f}` : ''} Only`; };

function payslipHtml(r, month, mname) {
  const s = st(), o = r.o, l = r.l, P = payRules(), R = rules();
  const line = (k, v, neg) => v ? `<tr><td>${k}</td><td class="n">${neg ? '−' : ''}${fmt(v)}</td></tr>` : '';
  const att = [['Days in month', monthDays(month).length], ['Present', o.present], ['Absent', o.absent], ['Sick leave', o.sick], ['Annual leave', o.leave], ['Unpaid leave', o.unpaid], ['Public holidays', o.holiday], ['Rest days', o.off], ['Not entered', o.missing]].filter(([k, v], i) => i < 3 || v);
  const earn = r.basicM + r.allowM + r.otPay, dedT = r.ded;
  return `<div class="doc payslip"><div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1"><div class="cn">${esc(coName())}</div><div>${esc(s.address || '')}${s.city && !String(s.address || '').includes(s.city) ? ', ' + esc(s.city) : ''}</div><div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div></div></div>
    <div class="dtitle">PAYSLIP · ${esc(mname.toUpperCase())}</div>
    <div class="two"><div class="box"><b>Employee</b>${esc(l.d.name)}${l.d.empNo ? `<br>Emp no. ${esc(l.d.empNo)}` : ''}${l.d.trade ? `<br>${esc(l.d.trade)}` : ''}${l.d.department ? `<br>${esc(l.d.department)}` : ''}${l.d.supervisor ? `<br>Supervisor: ${esc(supName(l.d.supervisor))}` : ''}</div>
    <div class="box"><b>Pay details</b>Period: ${fdate(monthDays(month)[0])} to ${fdate(monthDays(month).at(-1))}<br>Basic salary: ${fmt(r.basic)}${r.inc ? ` (from ${fdate(r.inc.from)})` : ''}<br>Allowances: ${fmt(r.allow)}<br>Normal hours a day: ${num(l.d.normal) || R.normal}<br>Hourly rate (OT): ${fmt(r.hourly)}</div></div>
    <table class="psatt"><tr>${att.map(([k]) => `<th class="n">${k}</th>`).join('')}<th class="n">OT 125% h</th><th class="n">OT 150% h</th></tr><tr>${att.map(([, v]) => `<td class="n">${r2(v)}</td>`).join('')}<td class="n">${r2(o.ot125)}</td><td class="n">${r2(o.ot150)}</td></tr></table>
    <div class="two" style="margin-top:12px"><table><thead><tr><th>Earnings</th><th class="n">AED</th></tr></thead><tbody>
      <tr><td>Basic salary${r.inc ? ' (part at the new rate)' : ''}</td><td class="n">${fmt(r.basicM)}</td></tr>${line('Allowances', r.allowM)}
      ${line(`Overtime 125% (${r2(o.ot125)} h)`, r.ot125Pay)}${line(`Overtime 150% (${r2(o.ot150)} h)`, r.ot150Pay)}</tbody><tfoot><tr><td>Total earnings</td><td class="n">${fmt(earn)}</td></tr></tfoot></table>
    <table><thead><tr><th>Deductions</th><th class="n">AED</th></tr></thead><tbody>
      ${line(`Absent (${o.absent} day${o.absent === 1 ? '' : 's'})`, r.absDed)}${line(`Unpaid leave (${o.unpaid} day${o.unpaid === 1 ? '' : 's'})`, r.unpDed)}${line(`Half days (${o.halfday} × ½)`, r.halfDed)}${dedT ? '' : '<tr><td style="color:#666">None</td><td></td></tr>'}</tbody><tfoot><tr><td>Total deductions</td><td class="n">${fmt(dedT)}</td></tr></tfoot></table></div>
    <div class="tot"><div class="g"><span>Net salary payable</span><span>AED ${fmt(r.net)}</span></div></div>
    <p style="margin:6px 0 0;font-size:12.5px"><b>${esc(aedWords(r.net))}</b></p>
    <p style="font-size:11px;color:#666;margin-top:10px">Overtime: basic ÷ 30 ÷ normal hours × 1.25 or 1.5. A day deducted at ${P.dedBasis === 'basic' ? 'basic' : 'basic + allowances'} ÷ 30.</p>
    <div class="sign"><div>Employee signature<br><br>________________________</div><div style="text-align:right">${s.stamp ? `<img src="${esc(s.stamp)}" alt=""><br>` : ''}For ${esc(coName())}</div></div>
    <div class="dfoot"><span>${esc(coName())}</span><span>Made with Basix</span></div></div>`;
}
export function renderPayslips(main, query) {
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const sup = String(query.get('sup') || '').toLowerCase(), lab = String(query.get('lab') || '');
  const mname = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rows = payMonth(month, sup, lab), noSal = rows.filter(r => !r.salary).length;
  const back = `${base()}/timesheet-pay?month=${month}${sup ? `&sup=${encodeURIComponent(sup)}` : ''}`;
  main.innerHTML = `<div class="pagehead noprint"><div class="grow"><h1>Payslip${rows.length === 1 ? '' : 's'}</h1><p>${esc(coName())} | ${mname} | ${lab && rows[0] ? esc(rows[0].l.d.name) : sup ? `${esc(supName(sup))}’s team` : 'all employees'} | ${rows.length} payslip${rows.length === 1 ? '' : 's'}, one per page</p></div>
    <div class="row"><button class="btn primary" id="psprint">Print or save as PDF</button><a class="btn" data-link href="${back}">Back to Salary and overtime</a></div></div>
    <div class="noprint" style="margin-bottom:12px"><div class="row" style="gap:8px;flex-wrap:wrap"><input type="month" id="psm" value="${month}" style="max-width:180px">${lab ? `<a class="btn sm" data-link href="${base()}/payslips?month=${month}">Show all employees</a>` : ''}</div>
    <p class="small muted">To save as PDF: press <b>Print or save as PDF</b>, then choose <b>Save as PDF</b> as the printer. Each payslip prints on its own A4 page.</p>
    ${noSal ? `<div class="note warn">${noSal} employee${noSal === 1 ? ' has' : 's have'} no salary entered, so ${noSal === 1 ? 'that payslip shows' : 'those payslips show'} only the attendance. Enter salaries in Employees.</div>` : ''}</div>
    ${rows.map(r => payslipHtml(r, month, mname)).join('') || '<p class="muted">No employees.</p>'}`;
  $('#psprint', main).onclick = () => window.print();
  $('#psm', main).onchange = e => go(`${base()}/payslips?month=${e.target.value || month}${sup ? `&sup=${encodeURIComponent(sup)}` : ''}${lab ? `&lab=${encodeURIComponent(lab)}` : ''}`);
}

/* ====================== supervisors (office) ====================== */
/** a supervisor's display name from Timesheet settings, or its email */
export const supName = email => { const s = ((st().ts || {}).sups || {})[keyOf(email)]; return s && s.name ? s.name : (email || ''); };
const supLabel = email => { const n = supName(email); return n && n !== email ? `${esc(n)} <span class="muted small">${esc(email)}</span>` : esc(email || ''); };
export async function renderSupervisors(main) {
  main.innerHTML = '<p class="muted">Loading…</p>';
  const { data, error } = await sb.rpc('ezb_supervisors', { k: S.co.key });
  const logins = new Map((data || []).map(r => [r.email, r.user_id]));
  const labs = labourers(), t = today(), todays = sheetsOn(t), info = (st().ts || {}).sups || {};
  const emails = [...new Set([...logins.keys(), ...labs.map(l => keyOf(l.d.supervisor)).filter(Boolean)])].sort((a, b) => supName(a).localeCompare(supName(b)));
  const last = new Map(); for (const x of live('timesheet')) { const k = keyOf(x.d.supervisor); if (!last.has(k) || x.d.date > last.get(k)) last.set(k, x.d.date); }
  const rows = emails.map(e => {
    const team = labs.filter(l => keyOf(l.d.supervisor) === e), ids = new Set(team.map(l => l.id)), ds = todays.filter(x => ids.has(x.d.labourerId) && !x.d.deleted), away = team.filter(l => !ds.some(x => x.d.labourerId === l.id) && leaveOn(l.id, t)).length;
    const state = !team.length ? '<span class="muted small">No team</span>' : !ds.length && !away ? '<span class="badge amber">Not entered</span>' : ds.length + away < team.length ? `<span class="badge amber">${ds.length + away} of ${team.length}</span>` : ds.every(x => x.d.approved) ? '<span class="badge green">Approved</span>' : '<span class="badge">Entered</span>';
    return `<tr><td>${esc(supName(e) === e ? '' : supName(e))}</td><td class="small">${esc(e)}${logins.has(e) ? '' : ' <span class="badge red" title="Employees are assigned to this email, but it has no supervisor login">no login</span>'}</td><td class="small">${esc((info[e] || {}).phone || '')}</td>
      <td class="n">${team.length}</td><td>${state}</td><td class="small">${last.has(e) ? fdate(last.get(e)) : ''}</td>
      <td style="white-space:nowrap"><a class="btn sm" data-link href="${base()}/timesheet?sup=${encodeURIComponent(e)}&date=${t}">Today</a> <button class="btn sm" data-team="${esc(e)}">Team</button> <a class="btn sm" data-link href="${base()}/timesheet-report?month=${t.slice(0, 7)}&sup=${encodeURIComponent(e)}">Month</a> <button class="btn sm" data-sedit="${esc(e)}">Edit</button>${S.isManager && logins.has(e) ? ` <button class="btn sm danger" data-srm="${esc(logins.get(e))}" data-semail="${esc(e)}">Remove</button>` : ''}</td></tr>`;
  }).join('');
  const unassigned = labs.filter(l => !clean(l.d.supervisor)).length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Supervisors</h1><p>${logins.size} supervisor login${logins.size === 1 ? '' : 's'} | each enters the daily timesheet of the employees assigned to it</p></div><div class="row"><a class="btn" data-link href="${base()}/labour">Assign employees</a></div></div>
    ${error ? `<div class="note warn">Supervisor logins could not be listed (${esc(errMsg(error))}). Run supabase-setup/9_timesheets_supervisors.sql.</div>` : ''}
    ${unassigned ? `<div class="note warn">${unassigned} employee${unassigned === 1 ? ' has' : 's have'} no supervisor. Assign them in <a data-link href="${base()}/labour">Employees</a>.</div>` : ''}
    <div class="tablewrap"><table id="supt"><thead><tr><th>Name</th><th>Login email</th><th>Phone</th><th class="n">Employees</th><th>Today (${fdate(t)})</th><th>Last entry</th><th></th></tr></thead><tbody>
    ${rows || '<tr><td colspan="7" class="muted">No supervisors yet.</td></tr>'}</tbody></table></div>
    <div class="panel" style="margin-top:16px"><h2>Add a supervisor</h2>
    ${S.isManager || S.co.tsManager ? `<p class="small">Type the supervisor’s email, a name and a password, then press <b>Create login</b>. Give them the email and password yourself (not by email from Basix). Then assign their employees.
        If the email already has a Basix login, it keeps its own password and only gets supervisor access to this company.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><label class="f" style="max-width:280px">Email<input id="semail" type="email" placeholder="supervisor@company.ae" autocapitalize="none" spellcheck="false"></label>
        <label class="f" style="max-width:220px">Name<input id="sname" placeholder="Name (optional)"></label>
        <label class="f" style="max-width:220px">Password<input id="spass" type="text" autocomplete="new-password" placeholder="at least 8 characters" spellcheck="false"></label>
        <button type="button" class="btn sm" id="sgen">Make a password</button><button class="btn primary" id="sadd">Create login</button></div>`
      : '<p class="muted">Only the firm owner can give new supervisor logins (All companies → Logins). You can name them, see their teams and assign employees here.</p>'}</div>`;
  $$('[data-team]', main).forEach(b => b.onclick = () => { S.labFilter = b.dataset.team; go(base() + '/labour'); });
  $$('[data-sedit]', main).forEach(b => b.onclick = () => supDialog(main, b.dataset.sedit));
  $$('[data-srm]', main).forEach(b => b.onclick = async () => {
    const e = b.dataset.semail, n = labs.filter(l => keyOf(l.d.supervisor) === e).length;
    if (!(await confirmBox(`Remove the supervisor login ${esc(e)}? It can no longer sign in to this company.${n ? ` Its ${n} employees stay assigned to it until you move them in Employees.` : ''} Saved timesheets stay.`, 'Remove', true))) return;
    const { error: er } = await sb.from('members').delete().eq('register_key', S.co.key).eq('user_id', b.dataset.srm);
    if (er) return toast(errMsg(er), true); toast('Supervisor login removed'); renderSupervisors(main);
  });
  const gen = $('#sgen', main); if (gen) gen.onclick = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789', r = new Uint32Array(10); crypto.getRandomValues(r); $('#spass', main).value = [...r].map(v => A[v % A.length]).join(''); };
  const add = $('#sadd', main);
  if (add) add.onclick = async () => {
    const em = clean($('#semail', main).value).toLowerCase(), nm = clean($('#sname', main).value);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return toast('Enter the supervisor’s email.', true);
    const pw = String($('#spass', main).value || '');
    if (pw.length < 8) return toast('Type a password of at least 8 characters (or press Make a password).', true);
    add.disabled = true; add.textContent = 'Creating…';
    let res; try { res = await sb.functions.invoke('ezb-create-supervisor', { body: { email: em, password: pw, register: S.co.key } }); } catch (e) { res = { error: e }; }
    let er = res.error, info = res.data || {};
    if (er && er.context && typeof er.context.json === 'function') { try { const j = await er.context.json(); if (j && j.error) er = new Error(j.error); } catch (_) { /* keep the first error */ } }
    if (er) { add.disabled = false; add.textContent = 'Create login'; return toast(errMsg(er), true); }
    if (nm) { try { const s = st(), ts = { ...(s.ts || {}) }; ts.sups = { ...(ts.sups || {}), [em]: { ...((ts.sups || {})[em] || {}), name: nm } }; await saveSettings({ ...s, ts }); } catch (_) { /* name can be added later */ } }
    toast(info.created ? `Login created: ${em} is now a supervisor. Give them the email and password, then assign their employees.` : `${em} already had a login (its own password stays) and is now a supervisor here.`); renderSupervisors(main);
  };
}
function supDialog(main, email) {
  const cur = (((st().ts || {}).sups || {})[email]) || {};
  const m = modal(`<h2>Supervisor</h2><p class="small muted">${esc(email)}</p><div class="grid"><label class="f wide">Name<input id="sn" value="${esc(cur.name || '')}" maxlength="80" autofocus></label><label class="f">Phone<input id="sp" value="${esc(cur.phone || '')}" inputmode="tel" maxlength="40"></label></div>
    <p class="small muted">The name shows in the Day overview, Employees and reports instead of the email.</p><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sok">Save</button></div>`);
  $('#sok', m.el).onclick = async () => {
    const s = st(), ts = { ...(s.ts || {}) }, sups = { ...(ts.sups || {}) }, name = clean($('#sn', m.el).value), phone = clean($('#sp', m.el).value);
    if (name || phone) sups[email] = { name, phone }; else delete sups[email];
    try { await saveSettings({ ...s, ts: { ...ts, sups } }); m.close(); toast('Saved'); renderSupervisors(main); } catch (e) { toast(errMsg(e), true); }
  };
}

/* ====================== employees (office) ====================== */
async function supervisorList() {
  const { data, error } = await sb.rpc('ezb_supervisors', { k: S.co.key });
  const known = new Set((data || []).map(r => r.email));
  for (const l of live('labourer')) if (clean(l.d.supervisor)) known.add(keyOf(l.d.supervisor));
  return { list: [...known].sort(), error };
}
export async function renderLabour(main) {
  const all = live('labourer').sort((a, b) => clean(a.d.name).localeCompare(clean(b.d.name)));
  main.innerHTML = '<p class="muted">Loading…</p>';
  const { list: sups, error } = await supervisorList();
  const f = S.labFilter || '';
  const shown = all.filter(l => f === '' ? true : f === '-' ? !clean(l.d.supervisor) : keyOf(l.d.supervisor) === f);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Employees</h1><p>${all.filter(l => l.d.active !== false).length} active. Each employee belongs to one supervisor, who enters his daily timesheet.</p></div>
    <div class="row"><button class="btn" id="lcsv">Download CSV</button><button class="btn primary" id="ladd">Add employee</button></div></div>
    ${error ? `<div class="note warn">Supervisor logins could not be listed (${esc(errMsg(error))}). Run supabase-setup/9_timesheets_supervisors.sql, then give supervisor logins in All companies → Logins.</div>` : !sups.length ? '<div class="note">No supervisor logins yet. The firm owner gives them in All companies → Logins → “Supervisor: timesheets of own team only”.</div>' : ''}
    ${all.some(l => !clean(l.d.supervisor) && l.d.active !== false) ? `<div class="note warn">${all.filter(l => !clean(l.d.supervisor) && l.d.active !== false).length} employees have no supervisor, so nobody can enter their timesheet.</div>` : ''}
    <div class="row noprint" style="margin-bottom:10px;gap:8px;flex-wrap:wrap"><select id="lf" style="max-width:260px"><option value="">All employees</option><option value="-" ${f === '-' ? 'selected' : ''}>Without a supervisor</option>${sups.map(s => `<option value="${esc(s)}" ${s === f ? 'selected' : ''}>${esc(supName(s))}</option>`).join('')}</select>
      <input id="lq" placeholder="Filter by name, emp no., trade…" style="max-width:260px"><span class="grow"></span>
      <select id="lto" style="max-width:260px"><option value="">Assign ticked to…</option>${sups.map(s => `<option value="${esc(s)}">${esc(supName(s))}</option>`).join('')}<option value="-">(no supervisor)</option></select><button class="btn" id="lgo">Assign</button></div>
    <div class="tablewrap"><table id="lt"><thead><tr><th><input type="checkbox" id="lall" aria-label="Tick all"></th><th>Name</th><th>Emp no.</th><th>Trade</th><th>Department</th><th>Supervisor</th><th class="n">Normal h/day</th><th class="n">Salary (basic + allow.)</th><th>From</th><th>Active</th></tr></thead><tbody>
    ${shown.map(l => `<tr class="click" data-id="${l.id}" data-q="${esc(keyOf([l.d.name, l.d.empNo, l.d.trade, l.d.department].join(' ')))}"><td><input type="checkbox" data-tick="${l.id}" aria-label="Tick ${esc(l.d.name)}"></td><td>${esc(l.d.name)}${(lv => lv ? ` <span class="badge amber">On leave · rejoins ${fdate(lv.d.rejoin)}</span>` : '')(leaveOn(l.id, today()))}</td><td class="small">${esc(l.d.empNo || '')}</td><td class="small">${esc(l.d.trade || '')}</td><td class="small">${esc(l.d.department || '')}</td>
      <td class="small">${l.d.supervisor ? esc(supName(l.d.supervisor)) : '<span class="badge amber">none</span>'}</td><td class="n">${num(l.d.normal) || ''}</td><td class="n small">${(c => c ? `${fmt(num(c.basic) + num(c.allow))}<br><span class="muted">basic ${fmt(c.basic)}</span>` : '<span class="badge amber">not set</span>')(rateOn(l.id, today()))}${(n => n ? `<br><span class="badge amber">↑ ${fmt(num(n.basic) + num(n.allow))} from ${fdate(n.from)}</span>` : '')(payRates(l.id).find(r => r.from > today()))}</td><td class="small">${l.d.odooId ? 'Odoo' : 'Basix'}</td><td>${l.d.active === false ? '<span class="badge">inactive</span>' : 'Yes'}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">No employees. Connect Odoo in Timesheet settings to bring employees in, or press Add employee.</td></tr>'}
    </tbody></table></div>`;
  $('#lf', main).onchange = e => { S.labFilter = e.target.value; renderLabour(main); };
  $('#lq', main).oninput = e => { const q = keyOf(e.target.value); $$('tr[data-id]', main).forEach(tr => tr.classList.toggle('hidden', !!q && !tr.dataset.q.includes(q))); };
  $('#lall', main).onchange = e => $$('[data-tick]', main).forEach(c => { if (!c.closest('tr').classList.contains('hidden')) c.checked = e.target.checked; });
  $$('tr[data-id]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('input')) return; labourDialog(main, S.co.byId.get(tr.dataset.id), sups); });
  $('#ladd', main).onclick = () => labourDialog(main, null, sups);
  $('#lcsv', main).onclick = () => download(`${S.co.key}-labourers.csv`, tableCsv($('#lt', main)), 'text/csv');
  $('#lgo', main).onclick = async () => {
    const to = $('#lto', main).value, ids = $$('[data-tick]:checked', main).map(c => c.dataset.tick);
    if (!to) return toast('Choose the supervisor to assign to.', true); if (!ids.length) return toast('Tick the employees first.', true);
    const sup = to === '-' ? '' : to;
    if (!(await confirmBox(`Assign ${ids.length} employees to ${esc(sup || 'no supervisor')}? Their saved timesheets stay with the supervisor who entered them.`, 'Assign'))) return;
    try { await insertMany(ids.map(id => { const x = S.co.byId.get(id); return { register_key: S.co.key, path: dataPath(), id, data: { ...x.d, supervisor: sup } }; })); toast(`${ids.length} assigned`); renderLabour(main); } catch (er) { toast(errMsg(er), true); }
  };
}
function labourDialog(main, x, sups, onSaved) {
  const d = x ? { ...x.d } : { active: true }, fromOdoo = !!d.odooId, id = x ? x.id : 'lb_' + newId(), P = payRules();
  const m = modal(`<h2>${x ? 'Employee' : 'Add employee'}</h2>${fromOdoo ? '<p class="small muted">Name, trade and department come from Odoo and are updated by the connector.</p>' : ''}
    <div class="grid"><label class="f wide">Name<input id="ln" value="${esc(d.name || '')}" ${fromOdoo ? 'readonly' : ''} autofocus></label><label class="f">Emp no. / badge<input id="le" value="${esc(d.empNo || '')}" ${fromOdoo && d.empNo ? 'readonly' : ''}></label>
    <label class="f">Trade<input id="lt2" value="${esc(d.trade || '')}" ${fromOdoo ? 'readonly' : ''} placeholder="e.g. Mason, Helper"></label>
    <label class="f wide">Supervisor<select id="ls"><option value="">(none)</option>${[...new Set([...sups, keyOf(d.supervisor)].filter(Boolean))].map(s => `<option value="${esc(s)}" ${s === keyOf(d.supervisor) ? 'selected' : ''}>${esc(supName(s))}</option>`).join('')}</select></label>
    <label class="f">Normal hours a day<span class="hint">blank = company rule (${rules().normal})</span><input id="lh" type="number" min="1" max="12" step="0.5" value="${esc(d.normal ?? '')}"></label>
    <label class="check" style="align-self:end"><input type="checkbox" id="la" ${d.active !== false ? 'checked' : ''} ${fromOdoo ? 'disabled' : ''}> Active</label></div>
    <h3 style="margin:18px 0 4px">Salary <span class="small muted" style="font-weight:400">(only full-company logins see this, never supervisors)</span></h3>
    <div class="tablewrap"><table class="lines" id="salt"><thead><tr><th>Effective from</th><th class="n">Basic (AED / month)</th><th class="n">Allowances</th><th class="n">Hourly rate for OT</th><th class="n">Daily rate for deductions</th><th></th></tr></thead><tbody></tbody></table></div>
    <button type="button" class="btn sm" id="sinc" style="margin-top:8px">+ Salary increment</button>
    <p class="small muted">Hourly = basic ÷ 30 ÷ normal hours (OT 125% = hourly × 1.25, OT 150% = hourly × 1.5). Daily = ${P.dedBasis === 'basic' ? 'basic' : 'basic + allowances'} ÷ 30, for absent and unpaid days. An increment counts from its effective date: days before it still use the old salary.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lok">Save</button></div>`, { wide: true });
  const rates0 = payRates(id);
  const rates = rates0.length ? rates0.map(r => ({ ...r })) : [{ from: '', basic: '', allow: '' }];
  const nhNow = () => num($('#lh', m.el).value) || rules().normal;
  const hr = r => num(r.basic) ? `${fmt(hourlyOf(r, nhNow()))}<div class="small muted">125% ${fmt(hourlyOf(r, nhNow()) * 1.25)} · 150% ${fmt(hourlyOf(r, nhNow()) * 1.5)}</div>` : '';
  const dr = r => num(r.basic) || num(r.allow) ? fmt(dailyOf(r, P.dedBasis)) : '';
  const drawSal = () => {
    $('#salt tbody', m.el).innerHTML = rates.map((r, i) => `<tr data-si="${i}"><td><input type="date" data-sf="from" value="${esc(r.from || '')}">${i === 0 && !r.from ? '<div class="small muted">blank = from the start</div>' : ''}</td>
      <td class="n"><input type="number" min="0" step="1" data-sf="basic" value="${esc(r.basic ?? '')}" style="width:110px"></td><td class="n"><input type="number" min="0" step="1" data-sf="allow" value="${esc(r.allow ?? '')}" style="width:110px"></td>
      <td class="n" data-hr>${hr(r)}</td><td class="n" data-dr>${dr(r)}</td><td>${i ? '<button type="button" class="btn sm" data-sx title="Remove this increment">✕</button>' : ''}</td></tr>`).join('');
  };
  drawSal();
  $('#salt', m.el).addEventListener('input', e => { const tr = e.target.closest('tr'), f = e.target.dataset.sf; if (!f) return; const r = rates[+tr.dataset.si]; r[f] = e.target.value; $('[data-hr]', tr).innerHTML = hr(r); $('[data-dr]', tr).textContent = dr(r); });
  $('#salt', m.el).addEventListener('click', e => { const b = e.target.closest('[data-sx]'); if (!b) return; rates.splice(+b.closest('tr').dataset.si, 1); drawSal(); });
  $('#lh', m.el).addEventListener('input', drawSal);
  $('#sinc', m.el).onclick = () => { const last = rates.at(-1) || {}; rates.push({ from: today(), basic: last.basic ?? '', allow: last.allow ?? '' }); drawSal(); const ins = $$('#salt [data-sf="basic"]', m.el); ins.at(-1).focus(); ins.at(-1).select(); };
  $('#lok', m.el).onclick = async () => {
    const name = clean($('#ln', m.el).value); if (!name) return toast('Enter the name.', true);
    const nh = $('#lh', m.el).value.trim(); if (nh && !(num(nh) >= 1 && num(nh) <= 12)) return toast('Normal hours: 1 to 12.', true);
    Object.assign(d, { type: 'labourer', name, empNo: clean($('#le', m.el).value), trade: clean($('#lt2', m.el).value), supervisor: $('#ls', m.el).value, active: fromOdoo ? d.active : $('#la', m.el).checked });
    if (nh) d.normal = num(nh); else delete d.normal;
    const used = rates.filter((r, i) => i > 0 || String(r.basic ?? '').trim() !== '' || String(r.allow ?? '').trim() !== '' || r.from);
    for (const [i, r] of used.entries()) {
      if ((String(r.basic ?? '').trim() !== '' && !(num(r.basic) >= 0)) || (String(r.allow ?? '').trim() !== '' && !(num(r.allow) >= 0))) return toast('Salaries must be zero or more.', true);
      if (i > 0 && !r.from) return toast('Enter the effective date of each salary increment.', true);
      if (i > 0 && !(num(r.basic) > 0)) return toast('Enter the new basic salary of each increment.', true);
    }
    const sal = used.map(r => ({ from: r.from || '', basic: r2(num(r.basic)), allow: r2(num(r.allow)) })).sort((a, b) => a.from.localeCompare(b.from));
    if (new Set(sal.map(r => r.from)).size !== sal.length) return toast('Two salary lines have the same effective date.', true);
    try {
      await saveDoc(id, d, x ? x.version : null);
      if (JSON.stringify(payRates(id)) !== JSON.stringify(sal)) { const pay = { ...(st().tsPay || {}) }; if (sal.length) pay[id] = { rates: sal }; else delete pay[id]; await saveSettings({ ...st(), tsPay: pay }); }
      m.close(); toast('Employees saved'); if (onSaved) onSaved(); else renderLabour(main);
    } catch (e) { toast(errMsg(e), true); }
  };
}

/* ====================== projects (office) ====================== */
/** first day anyone worked on each project (from the timesheets) */
const firstDays = () => { const f = new Map(); for (const x of live('timesheet')) for (const q of projParts(x.d)) if (!f.has(q.projectId) || x.d.date < f.get(q.projectId)) f.set(q.projectId, x.d.date); return f; };
export function renderProjects(main) {
  const all = projects(), mon = today().slice(0, 7), h = new Map(), first = firstDays();
  for (const x of live('timesheet')) if (x.d.date && x.d.date.startsWith(mon)) for (const q of projParts(x.d)) h.set(q.projectId, r2((h.get(q.projectId) || 0) + q.total));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Projects</h1><p>Projects supervisors can choose on the timesheet. Odoo projects arrive by themselves; add others here.</p></div><div class="row"><a class="btn" data-link href="${base()}/project-report">Project report</a><button class="btn primary" id="padd">Add project</button></div></div>
    <div class="tablewrap"><table><thead><tr><th>Project</th><th>Customer</th><th>Team</th><th>Start date</th><th>First working day</th><th>From</th><th>Active</th><th class="n">Hours this month</th><th></th></tr></thead><tbody>
    ${all.map(p => `<tr class="click" data-id="${p.id}"><td>${esc(p.d.name)}</td><td class="small">${esc(p.d.customer || '')}</td><td class="small">${(t => t.head || t.supervisor || (t.labourers || []).length ? `${t.head ? 'Head: ' + esc(t.head) + '<br>' : ''}${t.supervisor ? 'Sup.: ' + esc(supName(t.supervisor)) + '<br>' : ''}${(t.labourers || []).length} workers` : '<span class="badge amber">not assigned</span>')(projTeam(p.id))}</td><td class="small">${p.d.startDate ? fdate(p.d.startDate) : '<span class="muted">not set</span>'}</td><td class="small">${first.has(p.id) ? fdate(first.get(p.id)) : ''}</td><td class="small">${p.d.odooId ? 'Odoo' : 'Basix'}</td><td>${p.d.active === false ? '<span class="badge">closed</span>' : 'Yes'}</td><td class="n">${h.get(p.id) || ''}</td><td><a class="btn sm" data-link data-stop href="${base()}/project-report?p=${encodeURIComponent(p.id)}">Report</a></td></tr>`).join('') || '<tr><td colspan="9" class="muted">No projects yet.</td></tr>'}</tbody></table></div>`;
  const dlg = x => {
    const d = x ? { ...x.d } : { active: true }, odoo = !!d.odooId;
    const m = modal(`<h2>${x ? 'Project' : 'Add project'}</h2>${odoo ? '<p class="small muted">Name, customer and Odoo status come from Odoo; the dates, status and team are kept in Basix.</p>' : ''}<div class="grid"><label class="f full">Name<input id="pn" value="${esc(d.name || '')}" ${odoo ? 'readonly' : 'autofocus'}></label><label class="f full">Customer<input id="pc" value="${esc(d.customer || '')}" ${odoo ? 'readonly' : ''}></label>
      <label class="f">Project start date<input id="psd" type="date" value="${esc(d.startDate || '')}"></label>
      <label class="f">Expected end date<input id="ped" type="date" value="${esc(d.endDate || '')}"></label>
      <label class="f">Status<select id="pst"><option value="">Automatic (from the dates)</option>${['Not started', 'In progress', 'On hold', 'Completed'].map(s => `<option ${d.pstatus === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="check" style="align-self:end"><input type="checkbox" id="pa" ${d.active !== false ? 'checked' : ''} ${odoo ? 'disabled' : ''}> Active (shown on timesheets)</label></div>
      ${(() => { const t = x ? projTeam(x.id) : {}, sups = Object.keys((st().ts || {}).sups || {}), labs = labourers(), mine = new Set(t.labourers || []);
        return `<h3 style="margin:14px 0 6px">Team</h3><div class="grid"><label class="f">Project head<input id="pth" value="${esc(t.head || '')}" list="pthl" maxlength="80" placeholder="name"></label><datalist id="pthl">${labs.map(l => `<option value="${esc(l.d.name)}">`).join('')}</datalist>
          <label class="f">Supervisor<select id="pts"><option value="">Choose…</option>${sups.map(k => `<option value="${esc(k)}" ${keyOf(t.supervisor) === k ? 'selected' : ''}>${esc(supName(k))}</option>`).join('')}</select></label></div>
          ${(() => { const hl = E.liveDocs(S.co.docs).filter(h => h.d.type === 'lpo' && h.d.kind === 'manpower' && h.d.status !== 'Cancelled').map(h => ({ h, wait: (h.d.staff || []).filter(s => s.labId && !projectOfLabourer(s.labId)).length })).filter(o => o.wait || (x && o.h.d.projectId === x.id));
            return hl.length ? `<div class="note" style="margin-top:8px"><b>Hired staff from LPO</b><div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${hl.map(o => `<button type="button" class="btn sm" data-hire="${esc(o.h.id)}">+ ${esc(o.h.d.number)} · ${esc(o.h.d.party || '')} · ${(o.h.d.staff || []).length} staff${o.wait ? ` (${o.wait} waiting)` : ''}</button>`).join('')}</div><p class="small muted" style="margin:6px 0 0">A button ticks that LPO's staff below. Tick your own staff too.</p></div>` : ''; })()}
          <div class="row" style="justify-content:space-between;align-items:center;margin-top:8px"><b>Employees on this project <span class="small muted" id="ptn">${mine.size} chosen</span></b><input id="ptf" type="search" placeholder="Search name or ID" style="max-width:220px"></div>
          <div id="ptl" style="max-height:240px;overflow:auto;border:1px solid var(--rule,#dde3e6);border-radius:8px;padding:6px 10px;margin-top:6px">${labs.map(l => { const other = projectOfLabourer(l.id), on = mine.has(l.id); const op = other && other !== (x && x.id) ? (S.co.byId.get(other) || {}).d : null;
            return `<label class="check" style="display:block;margin:3px 0" data-f="${esc((l.d.name + ' ' + (l.d.empNo || '') + ' ' + (l.d.lpoNo || '') + ' ' + (l.d.supplier || '')).toLowerCase())}"><input type="checkbox" data-lab="${l.id}" ${on ? 'checked' : ''}> ${esc(l.d.name)} <span class="small muted">${esc([l.d.trade, l.d.empNo].filter(Boolean).join(' · '))}${op ? ' · now on ' + esc(op.name) : ''}</span>${l.d.outside ? ` <span class="badge amber">Hired · ${esc(l.d.supplier || '')} · ${esc(l.d.lpoNo || '')}</span>` : ''}</label>`; }).join('') || '<p class="small muted">No employees yet.</p>'}</div>
          <label class="check" style="margin-top:6px"><input type="checkbox" id="ptsup" checked> Make the supervisor responsible for these employees’ daily timesheet</label>
          <p class="small muted">An employee is on one project at a time: choosing him here moves him from his previous project. When he punches in, the punch screen shows this project.</p>`; })()}
      ${odoo ? '' : '<p class="small muted">Projects added here are not sent to Odoo; their timesheet hours stay in Basix.</p>'}<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pok">Save</button></div>`);
    const ptf = $('#ptf', m.el), cnt = () => { const n = $$('[data-lab]', m.el).filter(i => i.checked).length; $('#ptn', m.el).textContent = `${n} chosen`; };
    if (ptf) ptf.oninput = () => { const q = ptf.value.trim().toLowerCase(); $$('[data-f]', m.el).forEach(l => { l.style.display = !q || l.dataset.f.includes(q) ? '' : 'none'; }); };
    $$('[data-lab]', m.el).forEach(i => i.onchange = cnt);
    $$('[data-hire]', m.el).forEach(b => b.onclick = () => { const h = S.co.byId.get(b.dataset.hire); for (const s of (h && h.d.staff) || []) { const i = $(`[data-lab="${s.labId}"]`, m.el); if (i) i.checked = true; } cnt(); });
    $('#pok', m.el).onclick = async () => {
      const name = clean($('#pn', m.el).value); if (!name) return toast('Enter the name.', true);
      if (!odoo && projects().some(p => p.id !== (x && x.id) && keyOf(p.d.name) === keyOf(name))) return toast('A project with this name exists.', true);
      if (!odoo) Object.assign(d, { type: 'project', name, customer: clean($('#pc', m.el).value), active: $('#pa', m.el).checked });
      const sd = $('#psd', m.el).value; if (sd) d.startDate = sd; else delete d.startDate;
      const ed = $('#ped', m.el).value; if (ed && sd && ed < sd) return toast('The expected end is before the start date.', true); if (ed) d.endDate = ed; else delete d.endDate;
      const ps = $('#pst', m.el).value; if (ps) d.pstatus = ps; else delete d.pstatus;
      try {
        const pid = x ? x.id : 'pj_' + newId(); await saveDoc(pid, d, x ? x.version : null);
        const chosen = $$('[data-lab]', m.el).filter(i => i.checked).map(i => i.dataset.lab), sup = $('#pts', m.el).value;
        const team = {}; for (const [k, t] of Object.entries(st().projTeam || {})) team[k] = { ...t, labourers: (t.labourers || []).filter(id => !chosen.includes(id)) };   // one project at a time
        team[pid] = { head: clean($('#pth', m.el).value), supervisor: sup, supervisorName: sup ? supName(sup) : '', labourers: chosen };
        await saveSettings({ ...st(), projTeam: team });
        for (const h of E.liveDocs(S.co.docs).filter(h => h.d.type === 'lpo' && h.d.kind === 'manpower' && !h.d.projectId && (h.d.staff || []).some(s => s.labId) && h.d.staff.filter(s => s.labId).every(s => chosen.includes(s.labId)))) await saveDoc(h.id, { ...h.d, projectId: pid }, h.version);   // an LPO whose staff all joined this project now names it
        if (sup && $('#ptsup', m.el).checked) for (const id of chosen) { const l = S.co.byId.get(id); if (l && keyOf(l.d.supervisor) !== keyOf(sup)) await saveDoc(l.id, { ...l.d, supervisor: sup }, l.version); }
        m.close(); toast('Project and team saved'); renderProjects(main);
      } catch (e) { toast(errMsg(e), true); }
    };
  };
  $('#padd', main).onclick = () => dlg(null);
  $$('tr[data-id]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('[data-stop]')) return; dlg(S.co.byId.get(tr.dataset.id)); });
}

/* ====================== project report (office) ====================== */
export function renderProjectReport(main, query) {
  const all = projects(), pid = query.get('p') || (all.find(p => p.d.active !== false) || all[0] || {}).id || '';
  const P = all.find(p => p.id === pid), view = query.get('view') === 'month' ? 'month' : 'day';
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const nav = (o = {}) => go(`${base()}/project-report?p=${encodeURIComponent(o.p ?? pid)}&view=${o.view ?? view}${(o.view ?? view) === 'day' ? `&month=${o.month ?? month}` : ''}`);
  const labs = new Map(live('labourer').map(l => [l.id, l.d]));
  // every employee-day on this project
  const recs = []; for (const x of live('timesheet')) for (const q of projParts(x.d)) if (q.projectId === pid) recs.push({ date: x.d.date, lab: x.d.labourerId, name: x.d.labourer || (labs.get(x.d.labourerId) || {}).name || '', ...q });
  recs.sort((a, b) => a.date.localeCompare(b.date));
  const first = recs[0] ? recs[0].date : '', start = P && P.d.startDate ? P.d.startDate : '';
  const sumOf = rs => ({ people: new Set(rs.map(r => r.lab)).size, mandays: rs.length, n: r2(rs.reduce((s, r) => s + r.n, 0)), o1: r2(rs.reduce((s, r) => s + r.o1, 0)), o2: r2(rs.reduce((s, r) => s + r.o2, 0)), t: r2(rs.reduce((s, r) => s + r.total, 0)) });
  const tot0 = sumOf(recs), daysRun = (start || first) ? Math.floor((Date.parse(today()) - Date.parse(start || first)) / 864e5) + 1 : 0;
  const head = `<div class="pagehead"><div class="grow"><h1>Project report</h1><p>${esc(coName())}${P ? ` | ${esc(P.d.name)}${P.d.customer ? ` · ${esc(P.d.customer)}` : ''}` : ''}</p></div><div class="row"><button class="btn" onclick="window.print()">Print</button><button class="btn" id="prcsv">Download CSV</button></div></div>
    <div class="row noprint" style="margin-bottom:10px;gap:8px;flex-wrap:wrap"><select id="prp" style="max-width:340px">${all.map(p => `<option value="${esc(p.id)}" ${p.id === pid ? 'selected' : ''}>${esc(p.d.name)}${p.d.active === false ? ' (closed)' : ''}</option>`).join('')}</select>
      <select id="prv" style="max-width:200px"><option value="day" ${view === 'day' ? 'selected' : ''}>Daily (one month)</option><option value="month" ${view === 'month' ? 'selected' : ''}>Monthly (since start)</option></select>
      ${view === 'day' ? `<input type="month" id="prm" value="${month}" style="max-width:180px">` : ''}</div>`;
  if (!P) { main.innerHTML = head + '<p class="muted">No projects yet. Add them in Projects or connect Odoo.</p>'; return; }
  const figs = `<div class="figs"><div class="fig"><div class="v" style="font-size:20px">${start ? fdate(start) : '<a data-link href="' + base() + '/site-projects" style="font-size:14px">set in Projects</a>'}</div><div class="l">Project start date</div></div>
    <div class="fig"><div class="v" style="font-size:20px">${first ? fdate(first) : '—'}</div><div class="l">First working day</div></div><div class="fig"><div class="v">${daysRun || '—'}</div><div class="l">Days since start</div></div>
    <div class="fig"><div class="v">${tot0.people}</div><div class="l">Employees to date</div></div><div class="fig"><div class="v">${tot0.mandays}</div><div class="l">Man-days to date</div></div><div class="fig"><div class="v">${fmt(tot0.t)}</div><div class="l">Hours to date (OT ${fmt(r2(tot0.o1 + tot0.o2))})</div></div></div>`;
  let body = '', csvTable = '';
  if (view === 'day') {
    const days = monthDays(month), mr = recs.filter(r => r.date.startsWith(month)), by = new Map(); for (const r of mr) { if (!by.has(r.date)) by.set(r.date, []); by.get(r.date).push(r); }
    const ms = sumOf(mr), people = [...new Set(mr.map(r => r.lab))].map(id => ({ id, rs: mr.filter(r => r.lab === id) })).sort((a, b) => a.rs[0].name.localeCompare(b.rs[0].name));
    const mname = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    body = `<h2>${mname}: ${ms.people} employees, ${ms.mandays} man-days, ${fmt(ms.t)} hours</h2>
      <h3>Day by day</h3><div class="tablewrap"><table id="prt"><thead><tr><th>Date</th><th>Day</th><th class="n">Employees</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total h</th></tr></thead><tbody>
      ${days.filter(d => d <= today() || by.has(d)).map(d => { const rs = by.get(d) || [], q = sumOf(rs); return `<tr class="${weekday(d) === rules().restDay ? 'tsrest' : ''}"><td>${fdate(d)}</td><td class="small">${DAYS[weekday(d)]}</td><td class="n">${rs.length || ''}</td><td class="n">${q.n || ''}</td><td class="n">${q.o1 || ''}</td><td class="n">${q.o2 || ''}</td><td class="n">${q.t ? `<b>${q.t}</b>` : ''}</td></tr>`; }).join('')}
      </tbody><tfoot><tr><td colspan="2">Total</td><td class="n">${ms.mandays}</td><td class="n">${ms.n}</td><td class="n">${ms.o1}</td><td class="n">${ms.o2}</td><td class="n">${ms.t}</td></tr></tfoot></table></div>
      <h3>Employees on this project</h3><div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>Trade</th><th class="n">Days</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total h</th></tr></thead><tbody>
      ${people.map(({ id, rs }) => { const q = sumOf(rs), L = labs.get(id) || {}; return `<tr><td>${esc(rs[0].name)}</td><td class="small">${esc(L.empNo || '')}</td><td class="small">${esc(L.trade || '')}</td><td class="n">${rs.length}</td><td class="n">${q.n}</td><td class="n">${q.o1 || ''}</td><td class="n">${q.o2 || ''}</td><td class="n"><b>${q.t}</b></td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">Nobody worked on this project this month.</td></tr>'}</tbody></table></div>
      <h3>Daily hours per employee</h3><div class="tablewrap"><table class="tsreg"><thead><tr><th>Employee</th>${days.map(d => `<th class="n${weekday(d) === rules().restDay ? ' rest' : ''}">${+d.slice(8)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
      ${people.map(({ rs }) => { const m1 = new Map(rs.map(r => [r.date, r.total])); return `<tr><td style="white-space:nowrap">${esc(rs[0].name)}</td>${days.map(d => `<td class="n">${m1.get(d) || ''}</td>`).join('')}<td class="n"><b>${r2(rs.reduce((s, r) => s + r.total, 0))}</b></td></tr>`; }).join('')}</tbody></table></div>`;
  } else {
    const from = (start || first || today()).slice(0, 7), months = []; for (let m = from; m <= today().slice(0, 7); ) { months.push(m); const [y, mo] = m.split('-').map(Number); m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
    body = `<h3>Month by month since ${fdate(start || first || today())}</h3><div class="tablewrap"><table id="prt"><thead><tr><th>Month</th><th class="n">Employees</th><th class="n">Man-days</th><th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total h</th><th></th></tr></thead><tbody>
      ${months.map(m => { const q = sumOf(recs.filter(r => r.date.startsWith(m))); return `<tr><td>${new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</td><td class="n">${q.people || ''}</td><td class="n">${q.mandays || ''}</td><td class="n">${q.n || ''}</td><td class="n">${q.o1 || ''}</td><td class="n">${q.o2 || ''}</td><td class="n">${q.t ? `<b>${q.t}</b>` : ''}</td><td class="noprint"><a class="btn sm" data-link href="${base()}/project-report?p=${encodeURIComponent(pid)}&view=day&month=${m}">Daily</a></td></tr>`; }).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="n">${tot0.people}</td><td class="n">${tot0.mandays}</td><td class="n">${tot0.n}</td><td class="n">${tot0.o1}</td><td class="n">${tot0.o2}</td><td class="n">${tot0.t}</td><td class="noprint"></td></tr></tfoot></table></div>`;
  }
  main.innerHTML = head + figs + body;
  $('#prp', main).onchange = e => nav({ p: e.target.value });
  $('#prv', main).onchange = e => nav({ view: e.target.value });
  const pm = $('#prm', main); if (pm) pm.onchange = e => nav({ month: e.target.value || month });
  $('#prcsv', main).onclick = () => download(`${S.co.key}-project-${keyOf(P.d.name).replace(/[^a-z0-9]+/g, '-')}-${view === 'day' ? month : 'monthly'}.csv`, tableCsv($('#prt', main)), 'text/csv');
}

/* ====================== timesheet settings and Odoo connection (office) ====================== */
export async function renderTsSettings(main) {
  const R = rules();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Timesheet settings</h1><p>${esc(coName())}</p></div></div>
    <div class="panel"><h2>Working rules</h2><div class="grid">
      <label class="f">Normal hours a day<input id="rn" type="number" min="1" max="12" step="0.5" value="${R.normal}"></label>
      <label class="f">Weekly rest day<select id="rr">${DAYS.map((d, i) => `<option value="${i}" ${i === R.restDay ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <label class="f">Night overtime from<input id="rf" type="time" value="${esc(R.nightFrom)}"></label><label class="f">Night overtime to<input id="rt" type="time" value="${esc(R.nightTo)}"></label></div>
      <p class="small muted">Overtime: hours beyond the normal day at 125%; night overtime, rest-day and public-holiday work at 150% (UAE Labour Law). An employee can have his own normal hours in Employees.</p>
      <div class="row"><button class="btn primary" id="rsave">Save rules</button></div></div>
    <div class="panel" id="odoo"><h2>Odoo connection</h2><p class="muted">Loading…</p></div>`;
  $('#rsave', main).onclick = async () => {
    const n = num($('#rn', main).value); if (!(n >= 1 && n <= 12)) return toast('Normal hours: 1 to 12.', true);
    try { await saveSettings({ ...st(), ts: { normal: n, restDay: +$('#rr', main).value, nightFrom: $('#rf', main).value || '22:00', nightTo: $('#rt', main).value || '04:00' } }); toast('Rules saved'); } catch (e) { toast(errMsg(e), true); }
  };
  const box = $('#odoo', main);
  const { data: o, error } = await sb.rpc('ezb_odoo_status', { k: S.co.key });
  if (error) { box.innerHTML = `<h2>Odoo connection</h2><div class="note warn">Run supabase-setup/9_timesheets_supervisors.sql in Supabase first (${esc(errMsg(error))}).</div>`; return; }
  const c = o || {}, n = c.last_counts || {};
  box.innerHTML = `<h2>Odoo connection</h2>
    <p class="small muted">Brings Odoo projects and employees into Basix every 30 minutes, and sends each timesheet to Odoo as a timesheet line as soon as it is saved. Odoo Online allows this only on its <b>Custom</b> plan. In Odoo: your user → Preferences → Account Security → <b>New API key</b>.</p>
    <div class="grid"><label class="f wide">Odoo address<input id="ou" value="${esc(c.url || '')}" placeholder="https://yourcompany.odoo.com" autocapitalize="none" spellcheck="false"></label>
      <label class="f">Database<span class="hint">usually the part before .odoo.com</span><input id="od" value="${esc(c.db || '')}" autocapitalize="none" spellcheck="false"></label>
      <label class="f">Odoo login (email)<input id="ol" value="${esc(c.login || '')}" autocapitalize="none" spellcheck="false"></label>
      <label class="f wide">API key<span class="hint">${c.has_key ? 'saved; leave blank to keep it' : 'never shown again after saving'}</span><input id="ok" type="password" autocomplete="new-password" placeholder="${c.has_key ? '••••••••' : ''}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" id="oe" ${c.enabled !== false ? 'checked' : ''}> Sync every 30 minutes</label></div>
    <div class="row" style="margin-top:12px"><button class="btn primary" id="osave">Save connection</button><button class="btn" id="onow" ${o ? '' : 'disabled'}>Sync now</button></div>
    ${o ? `<div class="note ${c.last_error ? 'err' : ''}" style="margin-top:12px">${c.last_run ? `Last run ${esc(new Date(c.last_run).toLocaleString())}: ${c.last_error ? esc(c.last_error) : 'OK'}.` : 'Not run yet. Press Sync now.'}
      ${c.last_run ? `<br><span class="small">Projects new ${n.projectsNew || 0}, changed ${n.projectsChanged || 0} · Employees new ${n.employeesNew || 0}, changed ${n.employeesChanged || 0} · Timesheet lines sent ${n.sent || 0}, updated ${n.updated || 0}, removed ${n.removed || 0}${n.failed ? `, failed ${n.failed}` : ''}</span>` : ''}</div>` : ''}`;
  $('#osave', box).onclick = async () => {
    const args = { k: S.co.key, p_url: $('#ou', box).value.trim(), p_db: $('#od', box).value.trim(), p_login: $('#ol', box).value.trim(), p_key: $('#ok', box).value.trim(), p_enabled: $('#oe', box).checked };
    const { error: e } = await sb.rpc('ezb_odoo_set', args); if (e) return toast(errMsg(e), true);
    toast('Odoo connection saved'); renderTsSettings(main);
  };
  $('#onow', box).onclick = async () => {
    const b = $('#onow', box); b.disabled = true; b.textContent = 'Syncing…';
    try {
      const { data, error: e } = await sb.functions.invoke('odoo-sync', { body: { register_key: S.co.key } });
      if (e) throw e; const r = (data && data.results || [])[0];
      if (r && !r.ok) toast(r.error, true); else toast('Odoo sync finished');
    } catch (e) { toast(/Failed to send|not found|404/i.test(String(e && e.message)) ? 'The odoo-sync function is not deployed yet. See test-steps-v49.md.' : errMsg(e), true); }
    renderTsSettings(main);
  };
}
