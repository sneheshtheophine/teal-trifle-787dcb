// EZB-CONNECTOR (Basix ⇄ Tally: automatic upload, and for two-way companies entries made in Tally come back). Updated automatically from the Basix website. Runs on the PC where TallyPrime runs.
// Reads entries from Basix (Supabase) with a read-only connector login, posts them into TallyPrime's
// XML port, and records the result so Basix shows "Sent to Tally" or the error per entry.
import { readFileSync, appendFileSync } from 'node:fs';
import { hostname } from 'node:os';
import * as E from './engine.js';

const dir = new URL('.', import.meta.url);
const CFG = JSON.parse(readFileSync(new URL('config.json', dir), 'utf8'));
const ONCE = process.argv.includes('--once');
const PC = (CFG.pcName || hostname()).slice(0, 60);
const log = (...a) => { const line = `${new Date().toISOString()} ${a.join(' ')}`; console.log(line); try { appendFileSync(new URL('connector.log', dir), line + '\n'); } catch (_) { /* ignore */ } };

/* ---------- Supabase (REST, no extra packages) ---------- */
let token = null, refresh = null, expires = 0;
async function auth() {
  if (token && Date.now() < expires - 60000) return token;
  const grant = refresh ? 'refresh_token' : 'password';
  const body = refresh ? { refresh_token: refresh } : { email: CFG.email, password: CFG.password };
  const r = await fetch(`${CFG.supabaseUrl}/auth/v1/token?grant_type=${grant}`, { signal: AbortSignal.timeout(60000), method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { if (refresh) { refresh = null; return auth(); } throw new Error('Basix login failed: ' + (await r.text()).slice(0, 200)); }
  const j = await r.json(); token = j.access_token; refresh = j.refresh_token; expires = Date.now() + (j.expires_in || 3600) * 1000;
  return token;
}
async function rest(path, opts = {}) {
  const r = await fetch(`${CFG.supabaseUrl}/rest/v1/${path}`, { signal: AbortSignal.timeout(60000), ...opts, headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + await auth(), 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`Basix ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
async function restAll(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const d = await rest(path, { headers: { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
    out.push(...d); if (d.length < 1000) break;
  }
  return out;
}
const q = encodeURIComponent;
async function saveRows(rows) {
  for (let i = 0; i < rows.length; i += 200)
    await rest('tally_sync?on_conflict=register_key,item', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 200)) });
}

/* ---------- TallyPrime XML port ---------- */
async function tally(xml) {
  let r;
  const wait = (Number(CFG.tallyTimeoutSeconds) || 120) * 1000;
  try {
    r = await fetch(CFG.tallyUrl, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, body: xml, signal: AbortSignal.timeout(wait) });
    return E.parseTallyResponse(await r.text());
  } catch (e) {
    const slow = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    const err = new Error(slow
      ? `TallyPrime did not answer for ${wait / 1000} seconds. In TallyPrime press Esc until you are back at the Gateway of Tally (close any message or open screen); uploads continue by themselves.`
      : `TallyPrime not reachable at ${CFG.tallyUrl}. Open TallyPrime and switch on its XML server (port 9000).`);
    err.tallyDown = true; throw err;
  }
}
const why = res => (res.messages.join(' | ') || (res.errors ? 'Tally reported an error' : res.ignored ? 'Tally ignored it' : 'Tally did not accept it')).slice(0, 500);

/* ---------- one company ---------- */
async function syncCompany(reg) {
  const key = reg.register_key, s = reg.data || {}, company = String(s.tallyCompany || '').trim();
  const now = new Date().toISOString(), rows = [];
  if (!company) return { key, skipped: 'no Tally company name in Settings' };
  const docs = (await restAll(`docs?register_key=eq.${q(key)}&path=eq.${q('data/users/' + reg.id)}&select=id,version,data&order=id`)).map(r => ({ id: r.id, version: r.version, d: r.data || {} }));
  const ctx = E.buildContext(s, docs);
  const sync = new Map((await restAll(`tally_sync?register_key=eq.${q(key)}&select=item,version,status,in_tally`)).map(r => [r.item, r]));
  const from = s.tallyFrom || '';
  let sent = 0, failed = 0, removed = 0;

  // 1. ledgers (once each)
  for (const L of E.tallyUsedLedgers(ctx)) {
    const item = 'L:' + E.keyOf(L.name); if ((sync.get(item) || {}).status === 'sent') continue;
    const res = await tally(E.tallyEnvelope(company, 'All Masters', E.tallyLedgerMsg(ctx, L)));
    const ok = res.ok || /already exists|duplicate/i.test(res.messages.join(' '));
    rows.push({ register_key: key, item, version: 0, status: ok ? 'sent' : 'error', in_tally: ok, message: ok ? null : `Ledger ${L.name}: ${why(res)}`, tally_company: company, updated_at: now });
    if (!ok) failed++;
  }
  // 2. new and changed entries
  const live = ctx.acc.filter(x => E.TYPES[x.d.type]?.tally && x.d.source !== 'tally' && (!from || (x.d.date || '') >= from))   // entries that came from Tally never go back
    .sort((a, b) => (a.d.date || '').localeCompare(b.d.date || ''));
  for (const x of live) {
    const prev = sync.get(x.id);
    if (prev && prev.status === 'sent' && prev.version === x.version) continue;
    const rid = E.tallyRemoteId(key, x.id);
    let action = prev && prev.in_tally ? 'Alter' : 'Create';
    let res = await tally(E.tallyEnvelope(company, 'Vouchers', E.tallyVoucherMsg(x.id, x.d, action, rid)));
    if (!res.ok && action === 'Alter' && /not exist|cannot find|could not find|not found/i.test(res.messages.join(' '))) { action = 'Create'; res = await tally(E.tallyEnvelope(company, 'Vouchers', E.tallyVoucherMsg(x.id, x.d, action, rid))); }
    if (!res.ok && action === 'Create' && /already exists|duplicate/i.test(res.messages.join(' '))) { action = 'Alter'; res = await tally(E.tallyEnvelope(company, 'Vouchers', E.tallyVoucherMsg(x.id, x.d, action, rid))); }
    rows.push({ register_key: key, item: x.id, version: x.version, status: res.ok ? 'sent' : 'error', in_tally: res.ok || !!(prev && prev.in_tally), message: res.ok ? null : why(res), tally_company: company, updated_at: now });
    res.ok ? sent++ : failed++;
  }
  // 3. entries deleted in Basix that are in Tally
  const liveIds = new Set(live.map(x => x.id)), byId = new Map(docs.map(x => [x.id, x]));
  for (const [item, r] of sync) {
    if (!r.in_tally || item.startsWith('L:') || liveIds.has(item)) continue;
    const doc = byId.get(item);
    if (doc && doc.d.deleted !== true && (from && (doc.d.date || '') < from)) continue;   // only out of date range
    if (!doc) { rows.push({ register_key: key, item, version: r.version, status: 'error', in_tally: true, message: 'Entry no longer exists in Basix. Delete it in Tally by hand.', tally_company: company, updated_at: now }); continue; }
    const res = await tally(E.tallyEnvelope(company, 'Vouchers', E.tallyDeleteMsg(doc.d, E.tallyRemoteId(key, item))));
    rows.push({ register_key: key, item, version: doc.version, status: res.ok ? 'deleted' : 'error', in_tally: !res.ok, message: res.ok ? null : 'Delete in Tally: ' + why(res), tally_company: company, updated_at: now });
    res.ok ? removed++ : failed++;
  }
  await saveRows(rows);
  // 4. two-way: entries made in Tally (e.g. purchase e-invoices received through Tally as ASP) come into Basix
  let pulled = 0, pullDeleted = 0;
  if (s.tallyTwoWay) ({ pulled, pullDeleted } = await pullFromTally(key, s, company, docs));
  return { key, company, sent, failed, removed, pulled, pullDeleted };
}

/* ---------- Tally → Basix ---------- */
const isoDay = t => new Date(t - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
async function pullFromTally(key, s, company, docs) {
  const days = Math.min(400, Math.max(7, Number(s.tallyPullDays) || 60));
  let from = isoDay(Date.now() - days * 86400000); if ((s.tallyFrom || '') > from) from = s.tallyFrom;
  const to = isoDay(Date.now() + 86400000);
  let txt;
  try { txt = await (await fetch(CFG.tallyUrl, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, body: E.tallyDayBookXml(company, from, to), signal: AbortSignal.timeout((Number(CFG.tallyTimeoutSeconds) || 120) * 1000) })).text(); }
  catch (e) { const err = new Error(`TallyPrime did not send its Day Book (${e.message}).`); err.tallyDown = true; throw err; }
  if (/<LINEERROR>/i.test(txt)) throw new Error('Tally: ' + (txt.match(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/i) || [])[1]);
  const vs = E.parseTallyVouchers(txt).filter(v => v.guid && v.date && !E.tallyFromBasix(v));
  const mine = new Map(docs.filter(x => x.id.startsWith('tl_')).map(x => [x.id, x]));
  const put = new Map(), seen = new Set();
  // fields Tally owns; everything else (cost centre, project, attachments, notes, reconciliation marks) is kept from Basix
  const OWN = ['type', 'date', 'number', 'refNo', 'party', 'net', 'vat', 'total', 'rate', 'account', 'costLines', 'lines', 'description', 'tally', 'source', 'deleted', 'dupHold', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt', 'edits'];
  const keep = d => Object.fromEntries(Object.entries(d || {}).filter(([k]) => !OWN.includes(k)));
  for (const v of vs) {
    const id = E.tallyDocId(v.guid); seen.add(id);
    const cur = mine.get(id);
    if (cur && cur.d.archived) continue;                        // archived on Tally reconciliation: stays archived
    if (v.cancelled || v.optional) { if (cur && cur.d.deleted !== true) put.set(id, { ...cur.d, deleted: true }); continue; }
    if (cur && cur.d.deleted !== true && String((cur.d.tally || {}).alterId) === String(v.alterId)) continue;   // unchanged in Tally
    put.set(id, { ...keep(cur && cur.d), ...E.tallyToDoc(v) });
  }
  let pullDeleted = 0;
  for (const [id, x] of mine) {   // deleted in Tally (only inside the dates just read)
    if (seen.has(id) || x.d.deleted === true || x.d.archived || (x.d.date || '') < from || (x.d.date || '') > to) continue;
    put.set(id, { ...x.d, deleted: true }); pullDeleted++;
  }
  // a Tally entry that looks like a Basix one (same invoice number, or same party and total) waits on Tally reconciliation:
  // it does not count in VAT, profit or balances until someone keeps one of the two
  const after = new Map(docs.map(x => [x.id, x]));
  for (const [id, data] of put) after.set(id, { id, d: data });
  const held = E.dupHeldIds(E.liveDocs([...after.values()]));
  for (const [id, x] of after) {
    if (!id.startsWith('tl_') || x.d.deleted === true) continue;
    const want = held.has(id);
    if (!!x.d.dupHold === want) continue;
    const data = put.get(id) || { ...x.d }; if (want) data.dupHold = true; else delete data.dupHold; put.set(id, data);
  }
  const rows = [...put].map(([id, data]) => ({ id, data }));
  for (let i = 0; i < rows.length; i += 100)
    await rest('rpc/ezb_tally_pull', { method: 'POST', body: JSON.stringify({ p_key: key, p_docs: rows.slice(i, i + 100) }) });
  return { pulled: rows.length - pullDeleted, pullDeleted, held: held.size };
}

/* ---------- loop ---------- */
async function cycle(only) {
  const regs = await restAll(`docs?path=eq.registry&select=register_key,id,data&data->>tallySync=eq.true`);
  const seen = new Set(), list = regs.filter(r => (!only || only.includes(r.register_key)) && !seen.has(r.register_key) && seen.add(r.register_key));
  const out = [];
  for (const reg of list) {
    try { const r = await syncCompany(reg); out.push(r); if (r.sent || r.failed || r.removed || r.pulled || r.pullDeleted) log(`${r.key} (${r.company}): ${r.sent} sent, ${r.removed} deleted, ${r.failed} errors${r.pulled || r.pullDeleted ? `, from Tally ${r.pulled} in, ${r.pullDeleted} removed` : ''}`); }
    catch (e) { if (e.tallyDown) throw e; log(`${reg.register_key}: ${e.message}`); out.push({ key: reg.register_key, error: e.message }); }
  }
  return out;
}
const INTERVAL = Math.max(1, Number(CFG.intervalMinutes) || 2), POLL = Math.max(1, Number(CFG.pollSeconds) || 15);
async function heartbeat(msg) {
  try { await saveRows([{ register_key: '_connector', item: PC, version: INTERVAL, status: 'alive', in_tally: false, message: msg.slice(0, 500), updated_at: new Date().toISOString() }]); } catch (e) { log('heartbeat: ' + e.message); }
}
const sleep = ms => new Promise(res => setTimeout(res, ms));
/* Self-update: start.bat downloads the newest version on every start. While running, check every 30 minutes
   and exit with code 3 when the website has a newer version; start.bat then downloads it and starts again. */
const SITE = (process.env.EZB_SITE || CFG.updateUrl || '').replace(/\/+$/, '');
let lastUpdateCheck = Date.now();
async function newerVersionOnline() {
  if (!SITE || Date.now() - lastUpdateCheck < (Number(process.env.EZB_UPDATE_MINUTES) || 30) * 60000) return false;
  lastUpdateCheck = Date.now();
  try {
    const r = await fetch(`${SITE}/connector/connector.mjs?t=${Date.now()}`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) return false;
    const remote = await r.text();
    if (!remote.includes('EZB-CONNECTOR')) return false;            // not the connector (e.g. a web page): ignore
    return remote.replace(/\r/g, '') !== readFileSync(new URL('connector.mjs', dir), 'utf8').replace(/\r/g, '');
  } catch (_) { return false; }
}
async function runOnce(only, label) {
  try {
    const r = await cycle(only);
    const t = r.reduce((a, x) => ({ s: a.s + (x.sent || 0), f: a.f + (x.failed || 0) }), { s: 0, f: 0 });
    await heartbeat(`OK${label ? ' (' + label + ')' : ''}: ${r.length} companies, ${t.s} sent, ${t.f} errors in last run`);
  } catch (e) { log(e.message); await heartbeat('Problem: ' + e.message); }
}
async function main() {
  log(`Basix Tally connector started on ${PC}. Tally: ${CFG.tallyUrl}. Every ${INTERVAL} min, and within ${POLL} s when "Send to Tally now" is pressed.`);
  let since = new Date().toISOString();
  await runOnce();
  if (ONCE) return;
  for (;;) {
    const until = Date.now() + INTERVAL * 60000;
    while (Date.now() < until) {
      await sleep(POLL * 1000);
      try {
        const req = await rest(`tally_requests?select=register_key,requested_by&requested_at=gt.${q(since)}`);
        if (req.length) {
          since = new Date().toISOString();
          log(`Send now: ${req.map(r => r.register_key + (r.requested_by ? ' by ' + r.requested_by : '')).join(', ')}`);
          await runOnce(req.map(r => r.register_key), 'send now');
        }
      } catch (e) { /* offline for a moment: try again next poll */ }
      if (await newerVersionOnline()) { log('A newer connector is on the Basix website. Restarting to update…'); process.exit(3); }
    }
    since = new Date().toISOString();
    await runOnce();
    if (await newerVersionOnline()) { log('A newer connector is on the Basix website. Restarting to update…'); process.exit(3); }
  }
}
main();
