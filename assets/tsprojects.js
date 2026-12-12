// Timesheet to Projects: project-wise, supervisor-wise and employee-wise status with charts, from the daily timesheets,
// the punches and the project teams (Projects → Team). Projects come from Odoo; their start date, expected end date and
// status are kept in Basix. Firm staff and company managers can also name "timesheet-only" logins here.
import { S, sb, E, $, $$, esc, fdate, today, toast, errMsg, st, coName, saveSettings, saveDoc } from './core.js';
import { go, base } from './ui.js';
import { projects, projParts, projTeam, supName, labourers, rateOn, rules, projectOfLabourer } from './timesheets.js';

const { num, r2, keyOf } = E;
const live = t => E.liveDocs(S.co.docs).filter(x => x.d.type === t);
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/* period choice for the timesheet reports: a month, one day, or custom dates */
export function periodOf(query) {
  const mode = ['day', 'custom'].includes(query.get('mode')) ? query.get('mode') : 'month', okD = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  if (mode === 'day') { const d = okD(query.get('date')) ? query.get('date') : today(); return { mode, from: d, to: d, label: fdate(d), qs: `mode=day&date=${d}` }; }
  if (mode === 'custom') { let f = okD(query.get('from')) ? query.get('from') : `${today().slice(0, 7)}-01`, t = okD(query.get('to')) ? query.get('to') : today(); if (t < f) [f, t] = [t, f]; return { mode, from: f, to: t, label: `${fdate(f)} to ${fdate(t)}`, qs: `mode=custom&from=${f}&to=${t}` }; }
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  return { mode, from: `${ym}-01`, to: monthEnd(ym), label: new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), qs: `month=${ym}`, ym };
}
export const periodBar = PR => `<span class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><select id="prmode" aria-label="Period" style="max-width:130px"><option value="month" ${PR.mode === 'month' ? 'selected' : ''}>Monthly</option><option value="day" ${PR.mode === 'day' ? 'selected' : ''}>Daily</option><option value="custom" ${PR.mode === 'custom' ? 'selected' : ''}>Custom dates</option></select>
  ${PR.mode === 'month' ? `<input type="month" id="prm" value="${PR.ym}" style="max-width:170px">` : PR.mode === 'day' ? `<input type="date" id="prd" value="${PR.from}" style="max-width:170px">` : `<input type="date" id="prf" value="${PR.from}" style="max-width:160px"> to <input type="date" id="prt" value="${PR.to}" style="max-width:160px"><button class="btn sm" id="prgo">Show</button>`}</span>`;
export function bindPeriodBar(main, path, extra = '') {
  const nav = qs => go(`${base()}/${path}?${extra ? extra + '&' : ''}${qs}`);
  const md = $('#prmode', main); if (!md) return;
  md.onchange = () => nav(md.value === 'day' ? `mode=day&date=${today()}` : md.value === 'custom' ? `mode=custom&from=${today().slice(0, 7)}-01&to=${today()}` : `month=${today().slice(0, 7)}`);
  const m = $('#prm', main); if (m) m.onchange = () => nav(`month=${m.value}`);
  const d = $('#prd', main); if (d) d.onchange = () => nav(`mode=day&date=${d.value}`);
  const g = $('#prgo', main); if (g) g.onclick = () => nav(`mode=custom&from=${$('#prf', main).value}&to=${$('#prt', main).value}`);
}

export const PSTATUS = ['Not started', 'In progress', 'On hold', 'Completed'];

/** project status: what the office set, or worked out from its dates; Overdue when past the expected end and not completed */
export function projStatus(p) {
  const d = p.d, t = today(), set = d.pstatus || '';
  if (set === 'Completed' || set === 'On hold') return set;
  if (d.active === false) return 'Closed';
  if (d.endDate && d.endDate < t) return 'Overdue';
  if (set) return set;
  if (d.startDate && d.startDate > t) return 'Not started';
  return 'In progress';
}
const badge = s => `<span class="badge ${s === 'Overdue' ? 'red' : s === 'Completed' ? 'green' : s === 'On hold' || s === 'Not started' ? 'amber' : ''}">${esc(s)}</span>`;
const timeBar = d => { if (!d.startDate || !d.endDate) return ''; const tot = Math.max(1, days(d.startDate, d.endDate)), used = Math.min(tot, Math.max(0, days(d.startDate, today()))), pct = Math.round(used / tot * 100), left = days(today(), d.endDate);
  return `<div style="height:6px;background:var(--sunk,#eef2f3);border-radius:4px;overflow:hidden;min-width:90px"><span style="display:block;height:100%;width:${pct}%;background:${left < 0 ? '#B42318' : left <= 7 ? '#C46A1B' : '#2C7DA0'}"></span></div><span class="small muted">${left < 0 ? `${-left} d late` : `${left} d left`}</span>`; };

/** horizontal bar chart (plain SVG): rows [{label, value, sub?}] */
function hbars(rows, unit = 'h') {
  if (!rows.length) return '<p class="muted small">No hours in this period.</p>';
  const max = Math.max(1, ...rows.map(r => r.value)), H = 28, W = 640, L = 210;
  return `<svg viewBox="0 0 ${W + 70} ${rows.length * H + 10}" role="img" aria-label="Hours chart" style="width:100%;max-width:760px;height:auto">
    ${rows.map((r, i) => { const y = i * H + 5, w = Math.max(2, (W - L) * r.value / max);
      return `<text x="${L - 8}" y="${y + 17}" text-anchor="end" font-size="12" fill="var(--ink,#1b1b1f)">${esc(String(r.label).slice(0, 30))}</text>
        <rect x="${L}" y="${y + 4}" width="${w}" height="18" rx="4" fill="${r.color || '#2C7DA0'}"><title>${esc(r.label)}: ${r.value} ${unit}</title></rect>
        <text x="${L + w + 6}" y="${y + 17}" font-size="12" fill="var(--muted,#6b7a80)">${r.value} ${unit}</text>`; }).join('')}</svg>`;
}
const colorOf = s => s === 'Overdue' ? '#B42318' : s === 'Completed' ? '#1E7A6E' : s === 'On hold' || s === 'Not started' ? '#C46A1B' : '#2C7DA0';

export async function renderTsProjects(main, query) {
  const view = ['project', 'supervisor', 'labour'].includes(query.get('by')) ? query.get('by') : 'project';
  const PR = periodOf(query), from = PR.from, to = PR.to, ym = PR.label;
  const sheets = live('timesheet').filter(x => x.d.date >= from && x.d.date <= to), P = projects(), L = labourers();
  // hours per project / employee / supervisor in the month
  const hP = new Map(), hL = new Map(), dL = new Map(), wP = new Map();
  for (const x of sheets) {
    for (const q of projParts(x.d)) { hP.set(q.projectId, r2((hP.get(q.projectId) || 0) + q.total)); (wP.get(q.projectId) || wP.set(q.projectId, new Set()).get(q.projectId)).add(x.d.labourerId); }
    const t = projParts(x.d).reduce((s, q) => s + q.total, 0); if (t > 0) { hL.set(x.d.labourerId, r2((hL.get(x.d.labourerId) || 0) + t)); dL.set(x.d.labourerId, (dL.get(x.d.labourerId) || 0) + (x.d.status === 'halfday' ? 0.5 : 1)); }
  }
  // last punch per employee (today and before), for the labour view
  let punches = [];
  if (view === 'labour') { const { data } = await sb.from('punches').select('labourer_id,kind,at,site_name').eq('register_key', S.co.key).gte('at', `${from}T00:00:00`).order('at', { ascending: false }).limit(5000); punches = data || []; }
  const lastP = new Map(); for (const p of punches) if (!lastP.has(p.labourer_id)) lastP.set(p.labourer_id, p);
  const projOf = lid => P.find(p => (projTeam(p.id).labourers || []).includes(lid));
  const tab = (k, l) => `<a class="btn sm ${view === k ? 'primary' : ''}" data-link href="${base()}/ts-projects?by=${k}&${PR.qs}">${l}</a>`;
  let body = '';
  if (view === 'project') {
    const rows = P.map(p => ({ p, t: projTeam(p.id), st: projStatus(p), h: hP.get(p.id) || 0, w: (wP.get(p.id) || new Set()).size }));
    const cnt = s => rows.filter(r => r.st === s).length;
    body = `<div class="figs">${['In progress', 'Overdue', 'Not started', 'On hold', 'Completed'].map(s => `<div class="fig"><div class="v ${s === 'Overdue' && cnt(s) ? 'neg' : ''}">${cnt(s)}</div><div class="l">${s}</div></div>`).join('')}</div>
      <h2>Hours by project · ${esc(ym)}</h2>${hbars(rows.filter(r => r.h).sort((a, b) => b.h - a.h).slice(0, 20).map(r => ({ label: r.p.d.name, value: r.h, color: colorOf(r.st) })))}
      <div class="tablewrap"><table><thead><tr><th>Project</th><th>Customer</th><th>Project head</th><th>Supervisor</th><th class="n">Assigned</th><th>Start</th><th>Expected end</th><th>Time</th><th>Status</th><th class="n">Worked (${esc(ym)})</th><th class="n">Hours</th></tr></thead><tbody>
      ${rows.sort((a, b) => ['Overdue', 'In progress', 'Not started', 'On hold', 'Completed', 'Closed'].indexOf(a.st) - ['Overdue', 'In progress', 'Not started', 'On hold', 'Completed', 'Closed'].indexOf(b.st)).map(r => `<tr class="click" data-go="${base()}/site-projects"><td><b>${esc(r.p.d.name)}</b>${r.p.d.odooId ? ' <span class="small muted">Odoo</span>' : ''}</td><td class="small">${esc(r.p.d.customer || '')}</td><td class="small">${esc(r.t.head || '')}</td><td class="small">${r.t.supervisor ? esc(supName(r.t.supervisor)) : '<span class="badge amber">none</span>'}</td>
        <td class="n">${(r.t.labourers || []).length}</td><td class="small nowrap">${r.p.d.startDate ? fdate(r.p.d.startDate) : ''}</td><td class="small nowrap">${r.p.d.endDate ? fdate(r.p.d.endDate) : '<span class="muted">not set</span>'}</td><td>${timeBar(r.p.d)}</td><td>${badge(r.st)}</td><td class="n">${r.w || ''}</td><td class="n">${r.h || ''}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">No projects yet. They arrive from Odoo, or add them in Projects and team.</td></tr>'}</tbody></table></div>`;
  } else if (view === 'supervisor') {
    const sups = Object.keys((st().ts || {}).sups || {});
    const rows = sups.map(k => { const ps = P.filter(p => keyOf(projTeam(p.id).supervisor) === k), team = L.filter(l => keyOf(l.d.supervisor) === k), h = r2(team.reduce((s, l) => s + (hL.get(l.id) || 0), 0)); return { k, ps, team, h }; });
    body = `<h2>Hours by supervisor’s team · ${esc(ym)}</h2>${hbars(rows.filter(r => r.h).sort((a, b) => b.h - a.h).map(r => ({ label: supName(r.k), value: r.h })))}
      <div class="tablewrap"><table><thead><tr><th>Supervisor</th><th>Projects and status</th><th class="n">Employees</th><th class="n">Worked (${esc(ym)})</th><th class="n">Hours</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><b>${esc(supName(r.k))}</b></td><td class="small">${r.ps.map(p => `${esc(p.d.name)} ${badge(projStatus(p))}${p.d.endDate ? ` <span class="muted">to ${fdate(p.d.endDate)}</span>` : ''}`).join('<br>') || '<span class="muted">no project assigned</span>'}</td>
        <td class="n">${r.team.length}</td><td class="n">${r.team.filter(l => hL.get(l.id)).length || ''}</td><td class="n">${r.h || ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No supervisors yet (HR → Supervisors).</td></tr>'}</tbody></table></div>`;
  } else {
    const rows = L.map(l => { const p = projOf(l.id), lp = lastP.get(l.id), on = lp && lp.kind === 'in' && String(lp.at).slice(0, 10) === today(); return { l, p, lp, on, h: hL.get(l.id) || 0, d: dL.get(l.id) || 0 }; });
    const onSite = rows.filter(r => r.on).length, noProj = rows.filter(r => !r.p).length;
    body = `<div class="figs"><div class="fig"><div class="v">${rows.length}</div><div class="l">Employees</div></div><div class="fig"><div class="v">${onSite}</div><div class="l">Punched in now (today)</div></div><div class="fig"><div class="v ${noProj ? 'neg' : ''}">${noProj}</div><div class="l">No project assigned</div></div></div>
      <h2>Hours by employee · ${esc(ym)} (top 20)</h2>${hbars(rows.filter(r => r.h).sort((a, b) => b.h - a.h).slice(0, 20).map(r => ({ label: r.l.d.name, value: r.h, color: r.p ? colorOf(projStatus(r.p)) : '#6b7a80' })))}
      <div class="tablewrap"><table><thead><tr><th>ID</th><th>Employee</th><th>Supervisor</th><th>Assigned project</th><th>Project status</th><th>Last punch</th><th>Site at punch</th><th class="n">Days (${esc(ym)})</th><th class="n">Hours</th></tr></thead><tbody>
      ${rows.sort((a, b) => (b.on - a.on) || String(a.l.d.name).localeCompare(String(b.l.d.name))).map(r => `<tr><td class="small">${esc(r.l.d.empNo || '')}</td><td><b>${esc(r.l.d.name)}</b>${r.on ? ' <span class="badge green">on site</span>' : ''}</td><td class="small">${r.l.d.supervisor ? esc(supName(r.l.d.supervisor)) : ''}</td>
        <td class="small">${r.p ? esc(r.p.d.name) : '<span class="badge amber">not assigned</span>'}</td><td>${r.p ? badge(projStatus(r.p)) : ''}</td>
        <td class="small nowrap">${r.lp ? `${r.lp.kind === 'in' ? 'In' : 'Out'} ${fdate(String(r.lp.at).slice(0, 10))} ${new Date(r.lp.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })}` : ''}</td><td class="small">${esc(r.lp && r.lp.site_name || '')}</td><td class="n">${r.d || ''}</td><td class="n">${r.h || ''}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">No employees.</td></tr>'}</tbody></table></div>`;
  }
  const canManage = !!S.admin;
  const tsUsers = st().tsOnlyUsers || [], tsMgrs = st().tsManagers || [];
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Timesheet to Projects</h1><p>${esc(coName())} · project, supervisor and employees status from the timesheets, punches and project teams</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/site-projects">Projects and team</a><a class="btn" data-link href="${base()}/timesheets">Day overview</a></div></div>
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${tab('project', 'Project-wise')}${tab('supervisor', 'Supervisor-wise')}${tab('labour', 'Employees-wise')}${periodBar(PR)}</div>
    ${body}
    ${canManage ? `<details class="noprint" style="margin-top:16px"><summary><b>Timesheet to Projects (manager)</b> <span class="small muted">(${tsMgrs.length})</span></summary>
      <p class="small">A <b>Timesheet to Projects (manager)</b> login controls everything in <b>Timesheet to Projects</b>: employees and employees (add, edit, PINs), projects and teams, supervisors (and their logins), punch settings and reports, timesheet settings, approving days, overtime, and salary and overtime with payslips. No accounts, sales, purchases or reports of the company. Create the login in Supabase and give it access to this company in Logins first.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><input id="tmu" type="email" placeholder="manager@company.com" style="min-width:260px"><button class="btn" id="tmadd">Add</button></div>
      <ul>${tsMgrs.map(e => `<li>${esc(e)} <button class="btn sm" data-tmr="${esc(e)}">Remove</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul></details>
    <details class="noprint" style="margin-top:10px"><summary><b>Timesheet to Projects (helper)</b> <span class="small muted">(${tsUsers.length})</span></summary>
      <p class="small">These logins help with entries only: daily timesheets and day overview, daily report, projects and teams, punch log, site tasks, these reports, monthly register and overtime. They cannot add employees or supervisors or change settings. Create the login in Supabase (Authentication → Users) and give it access to this company in Logins first, then add its email here.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><input id="tou" type="email" placeholder="name@company.com" style="min-width:260px"><button class="btn" id="toadd">Add</button></div>
      <ul>${tsUsers.map(e => `<li>${esc(e)} <button class="btn sm" data-tor="${esc(e)}">Remove</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul></details>` : ''}`;
  bindPeriodBar(main, 'ts-projects', `by=${view}`);
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  const saveList = async list => { try { await saveSettings({ ...st(), tsOnlyUsers: list }); toast('Saved'); renderTsProjects(main, query); } catch (er) { toast(errMsg(er), true); } };
  const ad = $('#toadd', main); if (ad) ad.onclick = () => { const v = String($('#tou', main).value || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('Type a valid email.', true); if (tsUsers.includes(v)) return; saveList([...tsUsers, v]); };
  $$('[data-tor]', main).forEach(b => b.onclick = () => saveList(tsUsers.filter(e => e !== b.dataset.tor)));
  const saveM = async list => { try { await saveSettings({ ...st(), tsManagers: list }); toast('Saved'); renderTsProjects(main, query); } catch (er) { toast(errMsg(er), true); } };
  const ma = $('#tmadd', main); if (ma) ma.onclick = () => { const v = String($('#tmu', main).value || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('Type a valid email.', true); if (tsMgrs.includes(v)) return; saveM([...tsMgrs, v]); };
  $$('[data-tmr]', main).forEach(b => b.onclick = () => saveM(tsMgrs.filter(e => e !== b.dataset.tmr)));
}

/* ---------------- overtime only (no salary) ---------------- */
export function renderTsOvertime(main, query) {
  const PR = periodOf(query), from = PR.from, to = PR.to, ym = PR.label;
  const sheets = live('timesheet').filter(x => x.d.date >= from && x.d.date <= to), by = new Map(), byP = new Map(), P = new Map(projects().map(p => [p.id, p.d.name]));
  for (const x of sheets) {
    const o1 = num(x.d.ot125), o2 = num(x.d.ot150); if (!(o1 + o2 > 0)) continue;
    const r = by.get(x.d.labourerId) || { name: x.d.labourer, empNo: x.d.empNo, sup: x.d.supervisor, o1: 0, o2: 0, days: 0 }; r.o1 = r2(r.o1 + o1); r.o2 = r2(r.o2 + o2); r.days++; by.set(x.d.labourerId, r);
    const pid = x.d.projectId || (x.d.splits && x.d.splits[0] && x.d.splits[0].projectId) || ''; byP.set(pid, r2((byP.get(pid) || 0) + o1 + o2));
  }
  const rows = [...by.values()].sort((a, b) => (b.o1 + b.o2) - (a.o1 + a.o2)), T = k => r2(rows.reduce((s, r) => s + r[k], 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Overtime</h1><p>${esc(coName())} · overtime hours from the daily timesheets, ${esc(ym)}</p></div><div class="row"><button class="btn" onclick="window.print()">Print</button></div></div>
    <div class="row noprint" style="margin-bottom:10px">${periodBar(PR)}</div>
    <div class="figs"><div class="fig"><div class="v">${T('o1')}</div><div class="l">OT 125% hours</div></div><div class="fig"><div class="v">${T('o2')}</div><div class="l">OT 150% hours</div></div><div class="fig"><div class="v">${rows.length}</div><div class="l">Employees with overtime</div></div></div>
    <h2>Overtime hours by project</h2>${hbars([...byP.entries()].sort((a, b) => b[1] - a[1]).map(([pid, v]) => ({ label: P.get(pid) || 'No project', value: v })))}
    <div class="tablewrap"><table><thead><tr><th>Employee</th><th>Emp no.</th><th>Supervisor</th><th class="n">Days with OT</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total OT h</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.name || '')}</td><td class="small">${esc(r.empNo || '')}</td><td class="small">${r.sup ? esc(supName(r.sup)) : ''}</td><td class="n">${r.days}</td><td class="n">${r.o1 || ''}</td><td class="n">${r.o2 || ''}</td><td class="n"><b>${r2(r.o1 + r.o2)}</b></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No overtime in this period.</td></tr>'}
    </tbody><tfoot><tr><td colspan="4">Total</td><td class="n">${T('o1')}</td><td class="n">${T('o2')}</td><td class="n">${r2(T('o1') + T('o2'))}</td></tr></tfoot></table></div>
    <p class="small muted">Hours only; overtime pay is worked out in payroll.</p>`;
  bindPeriodBar(main, 'ts-overtime');
}

/* ---------------- daily report with supervisor and project-head confirmation ---------------- */
const hm = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' });
const toMin = t => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
export async function renderTsDaily(main, query) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today(), me = String(S.user.email || '').toLowerCase();
  const sheets = live('timesheet').filter(x => x.d.date === date), P = new Map(projects().map(p => [p.id, p]));
  const { data: pun } = await sb.from('punches').select('labourer_id,kind,at,site_name').eq('register_key', S.co.key).gte('at', `${date}T00:00:00+04:00`).lte('at', `${date}T23:59:59+04:00`).order('at');
  const pin = new Map(), pout = new Map(); for (const p of pun || []) { if (p.kind === 'in' && !pin.has(p.labourer_id)) pin.set(p.labourer_id, p); if (p.kind === 'out') pout.set(p.labourer_id, p); }
  const groups = new Map(); for (const x of sheets) { const pid = x.d.projectId || (x.d.splits && x.d.splits[0] && x.d.splits[0].projectId) || ''; (groups.get(pid) || groups.set(pid, []).get(pid)).push(x); }
  const chk = c => c ? `<span class="badge green" title="${esc(c.by)} ${esc(new Date(c.at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' }))}">✓ ${esc(c.name || c.by)}</span>` : '<span class="badge amber">pending</span>';
  const sec = [...groups.entries()].map(([pid, xs]) => {
    const p = P.get(pid), t = projTeam(pid), supKey = keyOf(t.supervisor || (xs[0] && xs[0].d.supervisor) || '');
    const T = k => r2(xs.reduce((s, x) => s + num(x.d[k]), 0)), allSup = xs.every(x => x.d.supCheck), allHead = xs.every(x => x.d.headCheck), approved = xs.every(x => x.d.approved);
    const canSup = !approved && (S.admin || (S.co.supOnly && keyOf(me) === supKey) || (!S.co.supOnly && !S.co.tsOnly)), canHead = !approved && !S.co.supOnly && allSup;
    return `<section class="panel" style="padding:12px 14px;margin-bottom:14px" data-pid="${esc(pid)}">
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><h2 style="margin:0">${esc(p ? p.d.name : 'No project')}</h2><p class="small" style="margin:2px 0 0">Project head: <b>${esc(t.head || '—')}</b> · Supervisor: <b>${esc(supKey ? supName(supKey) : '—')}</b> · ${xs.length} employees</p></div>
        <div class="small">Supervisor ${allSup ? chk(xs[0].d.supCheck) : '<span class="badge amber">pending</span>'} · Project head ${allHead ? chk(xs[0].d.headCheck) : '<span class="badge amber">pending</span>'}${approved ? ' · <span class="badge green">Approved by office</span>' : ''}</div></div>
      <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Employee</th><th>Status</th><th>Punch in</th><th>Punch out</th><th>Timesheet in–out</th><th class="n">Normal h</th><th class="n">OT 125%</th><th class="n">OT 150%</th><th>Check</th><th>Note</th></tr></thead><tbody>
      ${xs.map(x => { const d = x.d, a = pin.get(d.labourerId), b = pout.get(d.labourerId); const diff = a && d.timeIn && toMin(d.timeIn) != null ? Math.abs(toMin(hm(a.at)) - toMin(d.timeIn)) : null;
        const flag = ['present', 'halfday'].includes(d.status) && !a ? '<span class="badge red">no punch</span>' : diff != null && diff > 30 ? `<span class="badge amber">in differs ${diff} min</span>` : (a ? '<span class="badge green">ok</span>' : '');
        return `<tr><td><b>${esc(d.labourer || '')}</b> <span class="small muted">${esc(d.empNo || '')}</span></td><td class="small">${esc(d.status || '')}</td><td class="small">${a ? hm(a.at) + (a.site_name ? '<br><span class="muted">' + esc(a.site_name) + '</span>' : '') : ''}</td><td class="small">${b ? hm(b.at) : ''}</td>
          <td class="small">${esc(d.timeIn || '')}${d.timeOut ? '–' + esc(d.timeOut) : ''}</td><td class="n">${num(d.hours) || ''}</td><td class="n">${num(d.ot125) || ''}</td><td class="n">${num(d.ot150) || ''}</td><td>${flag}</td><td class="small">${esc(d.note || '')}</td></tr>`; }).join('')}
      </tbody><tfoot><tr><td colspan="5">Total</td><td class="n">${T('hours')}</td><td class="n">${T('ot125')}</td><td class="n">${T('ot150')}</td><td colspan="2"></td></tr></tfoot></table></div>
      <div class="row noprint" style="gap:8px;margin-top:8px;flex-wrap:wrap">${!allSup && canSup ? `<button class="btn primary" data-vsup="${esc(pid)}">Supervisor: confirm works, punches and overtime</button>` : ''}${allSup && !allHead && canHead ? `<button class="btn primary" data-vhead="${esc(pid)}">Project head: confirm</button>` : ''}${!allSup && !canSup ? '<span class="small muted">Waiting for the supervisor.</span>' : ''}${allSup && !allHead && !canHead && !approved ? '<span class="small muted">Waiting for the project head.</span>' : ''}</div></section>`;
  }).join('');
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Daily report</h1><p>${esc(coName())} · works, punches and overtime by project, confirmed by the supervisor and the project head</p></div><div class="row"><button class="btn" onclick="window.print()">Print / PDF</button></div></div>
    <div class="row noprint" style="gap:8px;margin-bottom:10px"><input type="date" id="tdd" value="${date}" style="max-width:170px"></div>
    ${sec || '<div class="note">No timesheets for this day yet.</div>'}
    <p class="small muted">Order: the supervisor fills the daily timesheet → confirms here → the project head confirms → the office approves the day. “No punch” = present on the timesheet but no punch in; times that differ by more than 30 minutes are flagged.</p>`;
  $('#tdd', main).onchange = e => go(`${base()}/ts-daily?date=${e.target.value}`);
  const stamp = async (pid, key, label) => {
    const name = key === 'headCheck' ? (prompt('Project head name (as confirming person)', projTeam(pid).head || '') || '').trim() : (S.co.supOnly ? supName(me) : (prompt('Supervisor name (confirming person)', supName(keyOf(projTeam(pid).supervisor || ''))) || '').trim());
    if (!name) return;
    const xs = live('timesheet').filter(x => x.d.date === date && (x.d.projectId || (x.d.splits && x.d.splits[0] && x.d.splits[0].projectId) || '') === pid);
    try { for (const x of xs) await saveDoc(x.id, { ...x.d, [key]: { by: me, name, at: new Date().toISOString() } }, x.version); toast(`${label} confirmed`); renderTsDaily(main, query); }
    catch (er) { toast(errMsg(er), true); }
  };
  $$('[data-vsup]', main).forEach(b => b.onclick = () => stamp(b.dataset.vsup, 'supCheck', 'Supervisor'));
  $$('[data-vhead]', main).forEach(b => b.onclick = () => stamp(b.dataset.vhead, 'headCheck', 'Project head'));
}


/* ---------------- timesheet report: attendance and hours per employee for a month, a day or custom dates ---------------- */
export function renderTsSummary(main, query) {
  const PR = periodOf(query), sup = String(query.get('sup') || '').toLowerCase(), pf = query.get('p') || '';
  const P = new Map(projects().map(p => [p.id, p.d.name])), sups = Object.keys((st().ts || {}).sups || {});
  const sheets = live('timesheet').filter(x => x.d.date >= PR.from && x.d.date <= PR.to && (!sup || keyOf(x.d.supervisor) === sup) && (!pf || projParts(x.d).some(q => q.projectId === pf) || x.d.projectId === pf));
  const by = new Map();
  for (const x of sheets) {
    const d = x.d, r = by.get(d.labourerId) || { name: d.labourer, empNo: d.empNo, sup: d.supervisor, P: 0, H: 0, A: 0, S: 0, L: 0, U: 0, PH: 0, off: 0, n: 0, o1: 0, o2: 0, projs: new Set(), sc: 0, hc: 0, ap: 0, rows: 0 };
    const k = { present: 'P', halfday: 'H', absent: 'A', sick: 'S', leave: 'L', unpaid: 'U', holiday: 'PH', off: 'off' }[d.status]; if (k) r[k]++;
    r.n = r2(r.n + num(d.hours)); r.o1 = r2(r.o1 + num(d.ot125)); r.o2 = r2(r.o2 + num(d.ot150)); for (const q of projParts(d)) if (q.projectId) r.projs.add(q.projectId);
    r.rows++; if (d.supCheck) r.sc++; if (d.headCheck) r.hc++; if (d.approved) r.ap++; by.set(d.labourerId, r);
  }
  const rows = [...by.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))), T = k => r2(rows.reduce((s, r) => s + r[k], 0));
  const extra = [sup && `sup=${encodeURIComponent(sup)}`, pf && `p=${encodeURIComponent(pf)}`].filter(Boolean).join('&');
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Timesheet report</h1><p>${esc(coName())} · ${esc(PR.label)}${sup ? ' · ' + esc(supName(sup)) : ''}${pf ? ' · ' + esc(P.get(pf) || '') : ''}</p></div><div class="row"><button class="btn" onclick="window.print()">Print / PDF</button></div></div>
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${periodBar(PR)}
      <select id="tss" style="max-width:220px"><option value="">All supervisors</option>${sups.map(k => `<option value="${esc(k)}" ${k === sup ? 'selected' : ''}>${esc(supName(k))}</option>`).join('')}</select>
      <select id="tsp" style="max-width:240px"><option value="">All projects</option>${[...P.entries()].map(([id, n]) => `<option value="${esc(id)}" ${id === pf ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="figs"><div class="fig"><div class="v">${rows.length}</div><div class="l">Employees</div></div><div class="fig"><div class="v">${r2(T('P') + T('H') / 2)}</div><div class="l">Days present</div></div><div class="fig"><div class="v">${T('A')}</div><div class="l">Absent days</div></div>
      <div class="fig"><div class="v">${T('n')}</div><div class="l">Normal hours</div></div><div class="fig"><div class="v">${r2(T('o1') + T('o2'))}</div><div class="l">Overtime hours</div></div><div class="fig"><div class="v">${sheets.length ? Math.round(sheets.filter(x => x.d.approved).length / sheets.length * 100) : 0}%</div><div class="l">Days approved</div></div></div>
    <h2>Hours by employee (top 20)</h2>${hbars(rows.map(r => ({ label: r.name || '', value: r2(r.n + r.o1 + r.o2) })).filter(r => r.value).sort((a, b) => b.value - a.value).slice(0, 20))}
    <div class="tablewrap"><table class="freeze2" style="--c1:170px"><thead><tr><th>Employee</th><th>Emp no.</th><th>Supervisor</th><th>Projects</th><th class="n">P</th><th class="n">H</th><th class="n">A</th><th class="n">S</th><th class="n">L</th><th class="n">U</th><th class="n">PH</th><th class="n">Normal h</th><th class="n">OT 125%</th><th class="n">OT 150%</th><th>Confirmed / approved</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.name || '')}</td><td class="small">${esc(r.empNo || '')}</td><td class="small">${r.sup ? esc(supName(r.sup)) : ''}</td><td class="small">${[...r.projs].map(id => esc(P.get(id) || '')).join(', ')}</td>
      <td class="n">${r.P || ''}</td><td class="n">${r.H || ''}</td><td class="n">${r.A || ''}</td><td class="n">${r.S || ''}</td><td class="n">${r.L || ''}</td><td class="n">${r.U || ''}</td><td class="n">${r.PH || ''}</td><td class="n">${r.n || ''}</td><td class="n">${r.o1 || ''}</td><td class="n">${r.o2 || ''}</td>
      <td class="small">Sup ${r.sc}/${r.rows} · Head ${r.hc}/${r.rows} · Office ${r.ap}/${r.rows}</td></tr>`).join('') || '<tr><td colspan="15" class="muted">No timesheets in this period.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="4">Total</td><td class="n">${T('P')}</td><td class="n">${T('H')}</td><td class="n">${T('A')}</td><td class="n">${T('S')}</td><td class="n">${T('L')}</td><td class="n">${T('U')}</td><td class="n">${T('PH')}</td><td class="n">${T('n')}</td><td class="n">${T('o1')}</td><td class="n">${T('o2')}</td><td></td></tr></tfoot></table></div>
    <p class="small muted">P present · H half day · A absent · S sick · L annual leave · U unpaid · PH public holiday. Confirmed = days confirmed by the supervisor and the project head; Office = days approved.</p>`;
  bindPeriodBar(main, 'ts-summary', extra);
  const re = () => { const q = [$('#tss', main).value && `sup=${encodeURIComponent($('#tss', main).value)}`, $('#tsp', main).value && `p=${encodeURIComponent($('#tsp', main).value)}`, PR.qs].filter(Boolean).join('&'); go(`${base()}/ts-summary?${q}`); };
  $('#tss', main).onchange = re; $('#tsp', main).onchange = re;
}


/* ---------------- employees report: every employee on one sheet, with attendance, punches, overtime and salary ---------------- */
function quickPeriod(query) {
  const t = today(), q = query.get('q') || 'month', d = new Date(t + 'T00:00:00Z');
  if (q === 'today') return { q, from: t, to: t, label: `Today, ${fdate(t)}` };
  if (q === 'week') { const dow = (d.getUTCDay() + 6) % 7, f = new Date(d.getTime() - dow * 864e5).toISOString().slice(0, 10); return { q, from: f, to: new Date(Date.parse(f) + 6 * 864e5).toISOString().slice(0, 10), label: `This week, ${fdate(f)} to ${fdate(new Date(Date.parse(f) + 6 * 864e5).toISOString().slice(0, 10))}` }; }
  if (q === 'year') return { q, from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31`, label: `This year, ${t.slice(0, 4)}` };
  if (q === 'custom') { const ok = v => /^\d{4}-\d{2}-\d{2}$/.test(v || ''); let f = ok(query.get('from')) ? query.get('from') : `${t.slice(0, 7)}-01`, e = ok(query.get('to')) ? query.get('to') : t; if (e < f) [f, e] = [e, f]; return { q, from: f, to: e, label: `${fdate(f)} to ${fdate(e)}` }; }
  return { q: 'month', from: `${t.slice(0, 7)}-01`, to: monthEnd(t.slice(0, 7)), label: `This month, ${new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}` };
}
export async function renderTsEmployees(main, query) {
  const PR = quickPeriod(query), find = String(query.get('s') || '').trim().toLowerCase(), R = rules(), P = new Map(projects().map(p => [p.id, p.d.name]));
  main.innerHTML = '<p class="muted">Loading punches…</p>';
  const pun = []; for (let off = 0; off < 50000; off += 1000) { const { data, error } = await sb.from('punches').select('labourer_id,kind,at').eq('register_key', S.co.key).gte('at', `${PR.from}T00:00:00+04:00`).lte('at', `${PR.to}T23:59:59+04:00`).order('at').range(off, off + 999); if (error || !data || !data.length) break; pun.push(...data); if (data.length < 1000) break; }
  const hm = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dubai' }), dayOf = at => new Date(new Date(at).getTime() + 4 * 3600e3).toISOString().slice(0, 10);
  const pin = new Map(); for (const p of pun) { const r = pin.get(p.labourer_id) || { days: new Set(), ins: 0, outs: 0, first: null, last: null }; if (p.kind === 'in') { r.ins++; r.days.add(dayOf(p.at)); if (!r.first) r.first = p.at; } else { r.outs++; r.last = p.at; } pin.set(p.labourer_id, r); }
  const sheets = live('timesheet').filter(x => x.d.date >= PR.from && x.d.date <= PR.to), byL = new Map();
  for (const x of sheets) { const d = x.d, r = byL.get(d.labourerId) || { P: 0, H: 0, A: 0, S: 0, L: 0, U: 0, PH: 0, n: 0, o1: 0, o2: 0 };
    const k = { present: 'P', halfday: 'H', absent: 'A', sick: 'S', leave: 'L', unpaid: 'U', holiday: 'PH' }[d.status]; if (k) r[k]++;
    r.n = r2(r.n + num(d.hours)); r.o1 = r2(r.o1 + num(d.ot125)); r.o2 = r2(r.o2 + num(d.ot150)); byL.set(d.labourerId, r); }
  const rows = labourers().map(l => { const a = byL.get(l.id) || { P: 0, H: 0, A: 0, S: 0, L: 0, U: 0, PH: 0, n: 0, o1: 0, o2: 0 }, pu = pin.get(l.id), rt = rateOn(l.id, PR.to) || {}, basic = num(rt.basic), gross = r2(basic + num(rt.allow));
      const hourly = basic ? basic / 30 / (num(l.d.normal) || R.normal || 8) : 0, otPay = r2(hourly * (a.o1 * 1.25 + a.o2 * 1.5)), pid = projectOfLabourer(l.id);
      return { l, a, pu, basic, gross, otPay, project: pid ? (P.get(pid) || '') : '' }; })
    .filter(r => !find || `${r.l.d.name} ${r.l.d.empNo || ''} ${r.l.d.trade || ''} ${supName(keyOf(r.l.d.supervisor || ''))}`.toLowerCase().includes(find))
    .sort((a, b) => String(a.l.d.empNo || '').localeCompare(String(b.l.d.empNo || ''), undefined, { numeric: true }) || String(a.l.d.name).localeCompare(String(b.l.d.name)));
  const T = f => r2(rows.reduce((s, r) => s + f(r), 0)), one = PR.from === PR.to;
  const qs = (k, extra = '') => `${base()}/ts-employees?q=${k}${find ? '&s=' + encodeURIComponent(find) : ''}${extra}`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Employees report</h1><p>${esc(coName())} · ${esc(PR.label)} · all employees on one sheet</p></div><div class="row"><button class="btn" onclick="window.print()">Print / PDF</button></div></div>
    <div class="row noprint" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Custom']].map(([k, l]) => `<a class="btn sm ${PR.q === k ? 'primary' : ''}" data-link href="${qs(k)}">${l}</a>`).join('')}
      ${PR.q === 'custom' ? `<input type="date" id="ecf" value="${PR.from}" style="max-width:160px"> to <input type="date" id="ect" value="${PR.to}" style="max-width:160px"><button class="btn sm" id="ecgo">Show</button>` : ''}
      <input id="esrch" type="search" placeholder="🔍 Search name, ID, trade, supervisor" value="${esc(query.get('s') || '')}" style="min-width:280px;flex:1"></div>
    <div class="figs"><div class="fig"><div class="v">${rows.length}</div><div class="l">Employees</div></div><div class="fig"><div class="v">${T(r => r.a.P + r.a.H / 2)}</div><div class="l">Days present</div></div><div class="fig"><div class="v">${T(r => r.a.A)}</div><div class="l">Absent days</div></div>
      <div class="fig"><div class="v">${T(r => r.a.o1 + r.a.o2)}</div><div class="l">Overtime hours</div></div><div class="fig"><div class="v">${fmtA(T(r => r.otPay))}</div><div class="l">Overtime pay (AED)</div></div><div class="fig"><div class="v">${fmtA(T(r => r.gross))}</div><div class="l">Gross salaries / month (AED)</div></div></div>
    <div class="tablewrap"><table class="freeze2"><thead><tr><th>ID</th><th>Employee</th><th>Trade</th><th>Supervisor</th>
      <th>${one ? 'Punch in' : 'Days punched'}</th><th>${one ? 'Punch out' : 'Missing punch out'}</th><th class="n">Present</th><th class="n">Half day</th><th class="n">Absent</th><th class="n">Sick</th><th class="n">Annual leave</th><th class="n">Unpaid leave</th><th class="n">Public holiday</th>
      <th class="n">Normal h</th><th class="n">OT 125% h</th><th class="n">OT 150% h</th><th class="n">Total OT h</th><th class="n">OT pay</th><th class="n">Basic salary</th><th class="n">Gross salary</th></tr></thead><tbody>
    ${rows.map(r => { const a = r.a, pu = r.pu; return `<tr><td class="small">${esc(r.l.d.empNo || '')}</td><td><b>${esc(r.l.d.name)}</b></td><td class="small">${esc(r.l.d.trade || '')}</td><td class="small">${r.l.d.supervisor ? esc(supName(keyOf(r.l.d.supervisor))) : ''}</td>      <td class="small">${one ? (pu && pu.first ? hm(pu.first) : '<span class="muted">—</span>') : (pu ? pu.days.size : '')}</td><td class="small">${one ? (pu && pu.last ? hm(pu.last) : pu ? '<span class="badge amber">not yet</span>' : '') : (pu && pu.ins > pu.outs ? pu.ins - pu.outs : '')}</td>
      <td class="n">${a.P || ''}</td><td class="n">${a.H || ''}</td><td class="n">${a.A || ''}</td><td class="n">${a.S || ''}</td><td class="n">${a.L || ''}</td><td class="n">${a.U || ''}</td><td class="n">${a.PH || ''}</td>
      <td class="n">${a.n || ''}</td><td class="n">${a.o1 || ''}</td><td class="n">${a.o2 || ''}</td><td class="n"><b>${r2(a.o1 + a.o2) || ''}</b></td><td class="n">${r.otPay ? fmtA(r.otPay) : ''}</td><td class="n">${r.basic ? fmtA(r.basic) : '<span class="muted small">not set</span>'}</td><td class="n">${r.gross ? fmtA(r.gross) : ''}</td></tr>`; }).join('') || '<tr><td colspan="20" class="muted">No employees match.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="4">Total (${rows.length})</td><td>${one ? '' : T(r => r.pu ? r.pu.days.size : 0)}</td><td></td><td class="n">${T(r => r.a.P)}</td><td class="n">${T(r => r.a.H)}</td><td class="n">${T(r => r.a.A)}</td><td class="n">${T(r => r.a.S)}</td><td class="n">${T(r => r.a.L)}</td><td class="n">${T(r => r.a.U)}</td><td class="n">${T(r => r.a.PH)}</td>
      <td class="n">${T(r => r.a.n)}</td><td class="n">${T(r => r.a.o1)}</td><td class="n">${T(r => r.a.o2)}</td><td class="n">${T(r => r.a.o1 + r.a.o2)}</td><td class="n">${fmtA(T(r => r.otPay))}</td><td class="n">${fmtA(T(r => r.basic))}</td><td class="n">${fmtA(T(r => r.gross))}</td></tr></tfoot></table></div>
    <p class="small muted">Attendance and hours come from the daily timesheets; punches from the punch log. Basic and gross salary are the monthly salary in force at the end of the period (gross = basic + allowances). Overtime pay = basic ÷ 30 ÷ normal hours a day × (OT 125% h × 1.25 + OT 150% h × 1.5).</p>`;
  const sr = $('#esrch', main); let tmr; sr.oninput = () => { clearTimeout(tmr); tmr = setTimeout(() => go(`${base()}/ts-employees?q=${PR.q}${sr.value.trim() ? '&s=' + encodeURIComponent(sr.value.trim()) : ''}${PR.q === 'custom' ? `&from=${PR.from}&to=${PR.to}` : ''}`), 500); };
  if (find) { sr.focus(); sr.setSelectionRange(sr.value.length, sr.value.length); }
  const g = $('#ecgo', main); if (g) g.onclick = () => go(qs('custom', `&from=${$('#ecf', main).value}&to=${$('#ect', main).value}`));
}
const fmtA = n => (+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
