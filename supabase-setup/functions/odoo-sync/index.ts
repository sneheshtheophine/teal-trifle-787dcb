// Basix ↔ Odoo connector (Supabase Edge Function "odoo-sync"), v54: one Odoo line per project when a day is split.
// Brings Odoo projects and employees into Basix, and sends every saved timesheet day to Odoo as a timesheet line
// (account.analytic.line) as soon as the supervisor saves it. Runs every 30 minutes as a safety net
// (10_odoo_schedule.sql), when the office presses "Sync now", and after every timesheet save.
// The Odoo API key is read from public.odoo_links and the line links from public.odoo_ts_map; browsers can read neither.
//
// Called with:  { "register_key": "<company>" }                by the office (Sync now): projects, employees, timesheets
//               { "register_key": "<company>", "push": true }  after a timesheet save (office or supervisor): timesheets of the last 62 days
//               { "all": true }  with header x-basix-cron = ODOO_CRON_SECRET   by the schedule.
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase; set ODOO_CRON_SECRET yourself.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CRON = Deno.env.get('ODOO_CRON_SECRET') || '';
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-basix-cron', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Link = { register_key: string; url: string; db: string; login: string; api_key: string; enabled: boolean };
type Row = { id: string; version?: number; data: Record<string, any> };

/* ---------------- Odoo JSON-RPC ---------------- */
async function rpc(url: string, service: string, method: string, args: unknown[]) {
  const r = await fetch(`${url}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: Date.now(), params: { service, method, args } }) });
  if (!r.ok) throw new Error(`Odoo answered HTTP ${r.status}. Check the Odoo address.`);
  const j = await r.json();
  if (j.error) {
    const m = (j.error.data && (j.error.data.message || j.error.data.name)) || j.error.message || 'Odoo error';
    throw new Error(/access|denied|api/i.test(m) && /external/i.test(m) ? `${m} (Odoo Online allows the external API only on the Custom plan.)` : m);
  }
  return j.result;
}
async function odoo(L: Link) {
  const uid = await rpc(L.url, 'common', 'login', [L.db, L.login, L.api_key]);
  if (!uid) throw new Error('Odoo refused the login. Check the database name, login email and API key.');
  return (model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}) =>
    rpc(L.url, 'object', 'execute_kw', [L.db, uid, L.api_key, model, method, args, kw]);
}

/* ---------------- Basix rows ---------------- */
async function companyPath(k: string) {
  const { data, error } = await admin.from('docs').select('id,data').eq('register_key', k).eq('path', 'registry');
  if (error) throw error;
  const rd = (data || []).find((r: any) => r.data && r.data.primary) || (data || [])[0];
  return { path: `data/users/${rd ? rd.id : 'c_' + k}`, settings: rd ? rd.data || {} : {} };
}
async function rowsOf(k: string, path: string, type: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('docs').select('id,version,data').eq('register_key', k).eq('path', path).eq('data->>type', type).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...(data as Row[])); if (data.length < 1000) break;
  }
  return out;
}
const same = (a: Record<string, any>, b: Record<string, any>) => Object.keys(b).every(key => JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null));
async function upsert(k: string, path: string, rows: { id: string; data: Record<string, any> }[]) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await admin.from('docs').upsert(rows.slice(i, i + 200).map(r => ({ register_key: k, path, id: r.id, data: r.data })), { onConflict: 'register_key,path,id' });
    if (error) throw error;
  }
}
const m2o = (v: any) => Array.isArray(v) ? v[1] : '';
const hashOf = (o: unknown) => { const s = JSON.stringify(o); let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); };

type Part = { projectId: string; project: string; total: number; n: number; o1: number; o2: number };
const r2 = (v: number) => Math.round(v * 100) / 100;
/** a day's hours per project: normal first, then 125%, then 150% overtime, in the listed order (overtime goes to the project worked last) */
function projParts(d: Record<string, any>): Part[] {
  if (!['present', 'halfday', 'holiday'].includes(d.status)) return [];
  const t = r2(Number(d.hours || 0) + Number(d.ot125 || 0) + Number(d.ot150 || 0)); if (!(t > 0)) return [];
  const sp = Array.isArray(d.splits) && d.splits.length ? d.splits : [{ projectId: d.projectId, project: d.project, hours: t }];
  let n = Number(d.hours || 0), a = Number(d.ot125 || 0), b = Number(d.ot150 || 0);
  return sp.map((x: any) => { let left = Number(x.hours || 0); const tn = Math.min(left, n); n -= tn; left -= tn; const ta = Math.min(left, a); a -= ta; left -= ta; const tb = Math.min(left, b); b -= tb;
    return { projectId: String(x.projectId || ''), project: String(x.project || ''), total: r2(Number(x.hours || 0)), n: r2(tn), o1: r2(ta), o2: r2(tb) }; });
}

/* ---------------- one company ---------------- */
type MapRow = { register_key: string; doc_id: string; line_id: number | null; hash: string | null; error: string | null; sent_at: string | null };
const daysAgo = (n: number) => { const t = new Date(Date.now() + 4 * 3600e3); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };

async function syncOne(L: Link, pushOnly: boolean) {
  const k = L.register_key, started = new Date().toISOString();
  const counts = { projectsNew: 0, projectsChanged: 0, employeesNew: 0, employeesChanged: 0, sent: 0, updated: 0, removed: 0, failed: 0 };
  try {
    const call = await odoo(L);
    const { path } = await companyPath(k);

    if (!pushOnly) {
      // 1. projects
      const projs: any[] = await call('project.project', 'search_read', [[]], { fields: ['id', 'name', 'active', 'partner_id'], context: { active_test: false } });
      const pRows = await rowsOf(k, path, 'project'), pBy = new Map(pRows.filter(r => r.data.odooId).map(r => [Number(r.data.odooId), r]));
      const pOut: { id: string; data: Record<string, any> }[] = [];
      for (const p of projs) {
        const want = { type: 'project', name: String(p.name || '').trim(), customer: m2o(p.partner_id), active: p.active !== false, odooId: p.id, source: 'odoo' };
        const ex = pBy.get(p.id);
        if (!ex) { pOut.push({ id: `pj_o${p.id}`, data: want }); counts.projectsNew++; }
        else if (!same(ex.data, want) || ex.data.deleted) { pOut.push({ id: ex.id, data: { ...ex.data, ...want, deleted: false } }); counts.projectsChanged++; }
      }
      await upsert(k, path, pOut);

      // 2. employees → labourers (the supervisor, normal hours and anything set in Basix are kept)
      const emps: any[] = await call('hr.employee', 'search_read', [[]], { fields: ['id', 'name', 'job_title', 'active', 'department_id', 'barcode'], context: { active_test: false } });
      const lRows = await rowsOf(k, path, 'labourer'), lBy = new Map(lRows.filter(r => r.data.odooId).map(r => [Number(r.data.odooId), r]));
      const lOut: { id: string; data: Record<string, any> }[] = [];
      for (const e of emps) {
        const want: Record<string, any> = { type: 'labourer', name: String(e.name || '').trim(), trade: e.job_title || '', department: m2o(e.department_id), active: e.active !== false, odooId: e.id, source: 'odoo' };
        if (e.barcode) want.empNo = String(e.barcode);
        const ex = lBy.get(e.id);
        if (!ex) { lOut.push({ id: `lb_o${e.id}`, data: { ...want, supervisor: '' } }); counts.employeesNew++; }
        else if (!same(ex.data, want) || ex.data.deleted) { lOut.push({ id: ex.id, data: { ...ex.data, ...want, deleted: false } }); counts.employeesChanged++; }
      }
      await upsert(k, path, lOut);
    }

    // 3. saved timesheets → Odoo timesheet lines (links kept in odoo_ts_map, never in the rows supervisors save)
    const labs = new Map((await rowsOf(k, path, 'labourer')).map(r => [r.id, r.data]));
    const prjs = new Map((await rowsOf(k, path, 'project')).map(r => [r.id, r.data]));
    const from = pushOnly ? daysAgo(62) : '';
    const ts = (await rowsOf(k, path, 'timesheet')).filter(r => !from || String(r.data.date || '') >= from);
    const maps = new Map<string, MapRow>();
    for (let i = 0; ; i += 1000) {
      const { data, error } = await admin.from('odoo_ts_map').select('*').eq('register_key', k).range(i, i + 999);
      if (error) throw new Error(`${error.message} (run supabase-setup/11_odoo_send_on_save.sql)`);
      for (const m of data as MapRow[]) maps.set(m.doc_id, m); if (data.length < 1000) break;
    }
    const put = async (row: Partial<MapRow> & { doc_id: string }) => { const { error } = await admin.from('odoo_ts_map').upsert({ register_key: k, ...row }, { onConflict: 'register_key,doc_id' }); if (error) throw error; };
    const byRow = new Map<string, MapRow[]>();
    for (const m of maps.values()) { const base = m.doc_id.split('#')[0]; if (!byRow.has(base)) byRow.set(base, []); byRow.get(base)!.push(m); }
    const del = async (key: string) => { const { error } = await admin.from('odoo_ts_map').delete().eq('register_key', k).eq('doc_id', key); if (error) throw error; };
    for (const r of ts) {
      const d = r.data, lab = labs.get(d.labourerId), links = byRow.get(r.id) || [];
      const parts = d.deleted === true ? [] : projParts(d);
      const split = Array.isArray(d.splits) && d.splits.length > 0;
      const want = new Map<string, Part>();                  // one Odoo line per project: key "<row id>" or "<row id>#<project id>"
      for (const q of parts) want.set(split ? `${r.id}#${q.projectId}` : r.id, q);
      try {                                                  // lines no longer wanted (absent now, project removed, split changed)
        for (const m of links) if (!want.has(m.doc_id)) { if (m.line_id) { await call('account.analytic.line', 'unlink', [[Number(m.line_id)]]); counts.removed++; } await del(m.doc_id); }
      } catch (e) { counts.failed++; }
      for (const [key, q] of want) {
        const m = maps.get(key), prj = prjs.get(q.projectId);
        try {
          if (!lab || !lab.odooId) { if (!m || m.error !== 'labourer') await put({ doc_id: key, line_id: m ? m.line_id : null, hash: m ? m.hash : null, error: 'labourer' }); continue; }
          if (!prj || !prj.odooId) { if (!m || m.error !== 'project') await put({ doc_id: key, line_id: m ? m.line_id : null, hash: m ? m.hash : null, error: 'project' }); continue; }
          const txt = [`Normal ${q.n}h`]; if (q.o1) txt.push(`OT ${q.o1}h @125%`); if (q.o2) txt.push(`OT ${q.o2}h @150%`);
          const vals = { date: d.date, employee_id: Number(lab.odooId), project_id: Number(prj.odooId), unit_amount: q.total,
            name: `Basix: ${txt.join(', ')}${d.note ? ' – ' + String(d.note).slice(0, 200) : ''}` };
          const h = hashOf(vals);
          if (m && m.line_id && m.hash === h && !m.error) continue;   // already in Odoo as it is
          if (m && m.line_id) { await call('account.analytic.line', 'write', [[Number(m.line_id)], vals]); counts.updated++; await put({ doc_id: key, line_id: m.line_id, hash: h, error: null, sent_at: new Date().toISOString() }); }
          else { const id = await call('account.analytic.line', 'create', [vals]); counts.sent++; await put({ doc_id: key, line_id: Number(id), hash: h, error: null, sent_at: new Date().toISOString() }); }
        } catch (e) {
          counts.failed++; const msg = String((e as Error).message || e).slice(0, 300);
          if (!m || m.error !== msg) await put({ doc_id: key, line_id: m ? m.line_id : null, hash: m ? m.hash : null, error: msg }).catch(() => {});
        }
      }
    }

    const upd: Record<string, unknown> = { last_run: started, last_error: counts.failed ? `${counts.failed} timesheet line(s) could not be sent; see Timesheets` : null };
    if (!pushOnly) { upd.last_ok = new Date().toISOString(); upd.last_counts = counts; }
    await admin.from('odoo_links').update(upd).eq('register_key', k);
    return { register_key: k, ok: true, counts };
  } catch (e) {
    const msg = String((e as Error).message || e).slice(0, 500);
    await admin.from('odoo_links').update({ last_run: started, last_error: msg }).eq('register_key', k);
    return { register_key: k, ok: false, error: msg, counts };
  }
}

/** one run per company at a time; a save during a run asks that run to go round once more */
async function runLocked(L: Link, pushOnly: boolean) {
  const now = new Date().toISOString(), until = new Date(Date.now() + 140000).toISOString();
  const { data: got, error } = await admin.from('odoo_links').update({ running_until: until, rerun: false })
    .eq('register_key', L.register_key).or(`running_until.is.null,running_until.lt."${now}"`).select('register_key');
  if (error) return { register_key: L.register_key, ok: false, error: `${error.message} (run supabase-setup/11_odoo_send_on_save.sql)` };
  if (!got || !got.length) { await admin.from('odoo_links').update({ rerun: true }).eq('register_key', L.register_key); return { register_key: L.register_key, ok: true, queued: true }; }
  let res: any, full = !pushOnly;
  try {
    for (let pass = 0; pass < 4; pass++) {
      const r = await syncOne(L, !full);
      res = pass === 0 ? r : { ...r, counts: Object.fromEntries(Object.entries(r.counts).map(([a, b]) => [a, (b as number) + ((res.counts || {})[a] || 0)])) };
      full = false;
      const { data: again } = await admin.from('odoo_links').update({ rerun: false, running_until: new Date(Date.now() + 140000).toISOString() }).eq('register_key', L.register_key).eq('rerun', true).select('register_key');
      if (!again || !again.length) break;
    }
  } finally { await admin.from('odoo_links').update({ running_until: null }).eq('register_key', L.register_key); }
  return res;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body: any = {}; try { body = await req.json(); } catch (_) { /* empty body */ }
  const isCron = !!CRON && req.headers.get('x-basix-cron') === CRON;
  let keys: string[] = [];
  if (isCron && body.all) {
    const { data, error } = await admin.from('odoo_links').select('register_key').eq('enabled', true);
    if (error) return json({ error: error.message }, 500);
    keys = (data || []).map((r: any) => r.register_key);
  } else {
    const k = String(body.register_key || '');
    const auth = req.headers.get('Authorization') || '';
    if (!k || !auth) return json({ error: 'Sign in and choose a company.' }, 400);
    const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: ok, error } = await asUser.rpc('ezb_odoo_can', { k });
    if (error || !ok) return json({ error: 'Your login cannot start the Odoo sync for this company.' }, 403);
    keys = [k];
  }
  const { data: links, error } = await admin.from('odoo_links').select('*').in('register_key', keys.length ? keys : ['-']);
  if (error) return json({ error: error.message }, 500);
  if (!links || !links.length) return json(body.push === true ? { results: [], notConnected: true } : { error: 'Odoo is not connected for this company yet. Save the connection first.' }, body.push === true ? 200 : 404);
  const results = [];
  for (const L of links as Link[]) results.push(L.enabled || (!isCron && body.push !== true) ? await runLocked(L, !isCron && body.push === true) : { register_key: L.register_key, ok: true, skipped: 'switched off' });
  return json({ results });
});
