import * as E from './engine.js';

export const CFG = window.EZB_CONFIG;
export const OFFLINE = !window.supabase;
export const sb = OFFLINE ? null : window.supabase.createClient(CFG.url, CFG.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
export { E };

/* ---------------- state ---------------- */
export const S = {
  session: null, user: null, admin: null, isManager: false,
  regs: [], vanOf: {}, ownershipOf: {}, rpOf: {}, supOf: {}, leadOf: {}, co: null, dirty: false, booted: false, onRemote: null,
  period: loadPeriod(),
  newestFirst: loadNewest(),
};

function loadNewest() {
  try { return localStorage.getItem('ezb.newest') !== '0'; } catch (_) { return true; }
}
export function setNewestFirst(v) { S.newestFirst = !!v; try { localStorage.setItem('ezb.newest', v ? '1' : '0'); } catch (_) { /* ignore */ } }

function loadPeriod() {
  const y = new Date().getFullYear();
  const def = { from: `${y}-01-01`, to: `${y}-12-31` };
  try { const p = JSON.parse(localStorage.getItem('ezb.period') || 'null'); if (p && 'from' in p && 'to' in p) return p; } catch (_) { /* ignore */ }
  return def;
}
export function setPeriod(from, to) { S.period = { from: from || '', to: to || '' }; try { localStorage.setItem('ezb.period', JSON.stringify(S.period)); } catch (_) { /* ignore */ } }

/* ---------------- helpers ---------------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = n => (n === '' || n == null || isNaN(n)) ? '' : (Math.abs(Number(n)) < 0.005 ? 0 : Number(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtz = n => Math.abs(n) < 0.005 ? '' : fmt(n);
export const fdate = iso => { if (!iso) return ''; const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(iso); };
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const drcr = n => Math.abs(n) < 0.005 ? '0.00' : `${fmt(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`;
export const slug = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '').slice(0, 40);

let toastT;
export function toast(msg, err) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); document.body.appendChild(t); }
  t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; t.setAttribute('role', 'status');
  clearTimeout(toastT); toastT = setTimeout(() => t.remove(), err ? 6000 : 3000);
}
export function modal(html, opts = {}) {
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="dialog ${opts.wide ? 'wide' : ''} ${opts.cls || ''}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(o);
  const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  o.addEventListener('mousedown', e => { if (e.target === o) close(); });
  o.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  setTimeout(() => { const f = o.querySelector('[autofocus], input, select, textarea, button.primary'); if (f) f.focus(); }, 30);
  return { el: o.firstElementChild, close };
}
export function confirmBox(msg, ok = 'OK', danger) {
  return new Promise(res => {
    const m = modal(`<p style="margin-top:0">${msg}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div>`);
    m.el.querySelector('[data-no]').onclick = () => { m.close(); res(false); };
    m.el.querySelector('[data-yes]').onclick = () => { m.close(); res(true); };
  });
}
export function download(name, text, mime = 'text/plain') {
  const b = text instanceof Blob ? text : new Blob([text], { type: mime + ';charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
export const errMsg = e => {
  const m = (e && (e.message || e.error_description || e.details)) || String(e);
  if (/row-level security|permission denied|42501/i.test(m)) return 'Your login is not allowed to change this company. Ask your administrator for access.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'No connection to the server. Check your internet and try again.';
  return m;
};

/* ---------------- session & registers ---------------- */
export async function loadIdentity() {
  const uid = S.user.id, ck = `ezb.ident.${uid}`;
  try {
    const [{ data: adm, error: e0 }, { data: regs, error }] = await Promise.all([
      sb.from('admins').select('user_id,role,email').eq('user_id', uid).maybeSingle(),
      sb.from('registers').select('*').order('sort').order('name'),
    ]);
    if (error || e0) throw (error || e0);
    S.admin = adm || null; S.isManager = !!(adm && adm.role === 'manager');
    S.regs = regs || [];
    let mem = await sb.from('members').select('register_key,role,van,ownership').eq('user_id', uid);
    if (mem.error && /ownership/.test(mem.error.message || '')) mem = await sb.from('members').select('register_key,role,van').eq('user_id', uid);
    if (mem.error && /van/.test(mem.error.message || '')) mem = { data: [] };          // before setup Step 3
    if (mem.error) throw mem.error;
    S.memberOf = (mem.data || []).map(m => m.register_key);
    // document controller logins (firm-wide): the database shows them only control documents (licences, IDs, visas...) of every company
    { const dc = await sb.from('doc_controllers').select('user_id').eq('user_id', uid).maybeSingle(); S.docCtl = !S.admin && !dc.error && !!dc.data; }
    S.vanOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'van' && m.van).map(m => [m.register_key, m.van]));
    S.ownershipOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'plate' && m.ownership).map(m => [m.register_key, m.ownership]));
    // receipts-and-payments-only logins: the database shows them only receipts and payments, insert-only
    S.rpOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'receipts').map(m => [m.register_key, true]));
    // supervisor logins: the database shows them only projects, their own staff and those staff' timesheets
    S.supOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'supervisor').map(m => [m.register_key, true]));
    // driver logins (transport): the database lets them only add their own purchase / delivery reports
    S.drvOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'driver').map(m => [m.register_key, true]));
    // customer leads logins (Marketing): the database shows them only the leads they entered
    S.leadOf = Object.fromEntries((mem.data || []).filter(m => m.role === 'leads').map(m => [m.register_key, true]));
    // partner logins (partner divisions) and view-only auditor logins
    { const pm = await sb.from('members').select('register_key,role,partner').eq('user_id', uid).in('role', ['partner', 'auditor']);
      S.partnerOf = Object.fromEntries((pm.data || []).filter(m => m.role === 'partner' && m.partner).map(m => [m.register_key, m.partner]));
      S.auditOf = Object.fromEntries((pm.data || []).filter(m => m.role === 'auditor').map(m => [m.register_key, true])); }
    try { localStorage.setItem(ck, JSON.stringify({ admin: S.admin, regs: S.regs, vanOf: S.vanOf, ownershipOf: S.ownershipOf, rpOf: S.rpOf, supOf: S.supOf, drvOf: S.drvOf, leadOf: S.leadOf, partnerOf: S.partnerOf, auditOf: S.auditOf, docCtl: S.docCtl, memberOf: S.memberOf })); } catch (_) { /* ignore */ }
  } catch (e) {
    let c = null; try { c = JSON.parse(localStorage.getItem(ck) || 'null'); } catch (_) { /* ignore */ }
    if (!(c && isNetErr(e))) throw e;
    S.admin = c.admin; S.isManager = !!(c.admin && c.admin.role === 'manager'); S.regs = c.regs; S.vanOf = c.vanOf || {}; S.ownershipOf = c.ownershipOf || {}; S.rpOf = c.rpOf || {}; S.supOf = c.supOf || {}; S.drvOf = c.drvOf || {}; S.leadOf = c.leadOf || {}; S.partnerOf = c.partnerOf || {}; S.auditOf = c.auditOf || {}; S.docCtl = !!c.docCtl; S.memberOf = c.memberOf || []; S.offline = true;
  }
}
export function resolveSlug(s) {
  s = String(s || '').toLowerCase();
  const exact = S.regs.find(r => r.key === s); if (exact) return exact.key;
  const pre = S.regs.filter(r => r.key.startsWith(s)); if (pre.length === 1) return pre[0].key;
  const nm = S.regs.filter(r => slug(r.name).startsWith(slug(s))); if (nm.length === 1) return nm[0].key;
  return null;
}

/* ---------------- company data ---------------- */
export const dataPath = () => `data/users/${S.co.cid}`;
export function ctx() { if (!S.co.ctx) { const v = partnerView(); S.co.ctx = E.buildContext(partnerSettings(v), partnerDocs(v)); } return S.co.ctx; }
/* ---------------- partner divisions (settings.partnerMode): one company, partners with separate books ----------------
 * A partner login sees its own entries (the database sends no others); office and auditor logins choose a view:
 * '' = combined, or one partner. A cost marked "shared 50/50" (split: '50') is entered once by the partner who pays it:
 * in that partner's books half of it is moved to "Partner account - <other>", and the other partner's books get the
 * other half against "Partner account - <payer>". In the combined books the two partner accounts cancel out. */
export const partnersOn = () => !!(S.co && S.co.settings && S.co.settings.partnerMode && (S.co.settings.partners || []).length);
export const partnerList = () => partnersOn() ? S.co.settings.partners : [];
export const partnerName = c => ((partnerList().find(p => p.code === c) || {}).name || c || '');
export const partnerView = () => !partnersOn() ? '' : (S.co.partner || S.partnerView || '');
export const partnerAcc = c => `Partner account - ${partnerName(c)}`;
export const ctxFor = v => E.buildContext(partnerSettings(v), partnerDocs(v));
function partnerSettings(v) {
  let s = S.co.settings; if (!partnersOn()) return s;
  const po = s.partnerOpenings || {}, led = { ...(s.ledgers || {}) };
  for (const p of s.partners) if (!led[`Partner account - ${p.name}`]) led[`Partner account - ${p.name}`] = 'Advances & prepayments';   // what one partner owes the other
  s = { ...s, ledgers: led };
  if (!v) { const o = { ...(s.openings || {}) }; for (const k of Object.keys(po)) for (const [n, a] of Object.entries(po[k] || {})) o[n] = E.r2((Number(o[n]) || 0) + (Number(a) || 0)); return { ...s, openings: o }; }
  return { ...s, openings: { ...(po[v] || {}) } };
}
function partnerDocs(v) {
  if (!partnersOn() || !v) return S.co.docs;
  const out = [], def = st().partnerDefault || '', codes = partnerList().map(p => p.code), memo = new Map();
  for (const x of S.co.docs) {
    const d = x.d; if (!d) continue;
    if (d.partner === 'MIX') { const pt = E.mixParts(d, S.co.byId, codes, def, memo), pd = pt && pt.get(v); if (pd) out.push({ ...x, d: pd }); continue; }   // split line by line
    if (!E.TYPES[d.type] || d.type === 'quotation' || d.type === 'delivery') { if (!d.partner || E.effPartner(d.partner, def) === v) out.push(x); continue; }
    if (d.split !== '50') { if (E.effPartner(d.partner, def) === v) out.push(x); continue; }
    if (d.deleted === true) continue;
    const deb = E.postings(d).filter(p => p.dr > 0), half = deb.map(p => ({ account: p.ledger, amt: E.r2(p.dr / 2) })), tot = E.r2(half.reduce((t, h) => t + h.amt, 0));
    const other = (partnerList().find(p => p.code !== d.partner) || {}).code;
    const j = { type: 'journal', date: d.date, number: `${d.number || ''} (50%)`, description: `Shared 50/50: ${d.party || d.description || ''}`, partner: v, autoShare: true };
    if (d.partner === v) {   // the payer: the whole entry, less the other partner's half
      out.push(x);
      out.push({ id: x.id + '~half', version: 0, d: { ...j, lines: [{ account: partnerAcc(other), debit: tot, credit: 0 }, ...half.map(h => ({ account: h.account, debit: 0, credit: h.amt }))] } });
    } else {                  // the other partner: its half of the cost, owed to the payer
      out.push({ id: x.id + '~half', version: 0, d: { ...j, lines: [...half.map(h => ({ account: h.account, debit: h.amt, credit: 0 })), { account: partnerAcc(d.partner), debit: 0, credit: tot }] } });
    }
  }
  return out;
}
/* Sign out that always works: on a phone with an old or expired session the server call can fail and the
   app stayed signed in. Then sign out on this device only, and as a last resort clear the stored session and reload. */
export async function signOutNow() {
  try { const { error } = await sb.auth.signOut(); if (!error) return; } catch { /* network or expired session */ }
  try { const { error } = await sb.auth.signOut({ scope: 'local' }); if (!error) return; } catch { /* fall through */ }
  try { Object.keys(localStorage).filter(k => /^sb-.*-auth-token/.test(k)).forEach(k => localStorage.removeItem(k)); } catch { /* private mode */ }
  location.reload();
}
export function invalidate() { if (S.co) S.co.ctx = null; }
export const st = () => S.co.settings;
/* units offered on every item line and on Items (any other unit can still be typed) */
export const UNITS = ['Pcs', 'Nos', 'Each', 'Unit', 'Set', 'Pair', 'Dozen', 'Box', 'Carton', 'Pack', 'Packet', 'Bundle', 'Roll', 'Sheet', 'Bag', 'Bottle', 'Can', 'Drum', 'Tin', 'Tube', 'Pallet', 'Kg', 'Gram', 'Ton', 'Ltr', 'ML', 'Gallon', 'Meter', 'CM', 'MM', 'KM', 'Feet', 'Inch', 'Yard', 'Running meter', 'Sq meter', 'Sq feet', 'Cubic meter', 'Cubic feet', 'Hourly', 'Hour', 'Daily', 'Day', 'Weekly', 'Week', 'Monthly', 'Month', 'Yearly', 'Year', 'Shift', 'Trip', 'Visit', 'Job', 'Lot', 'Lump sum', 'Service', 'Person', 'Room', 'Night', 'Seat', 'License', 'User'];
export const vatReg = (s = st()) => s.vatRegistered != null ? !!s.vatRegistered : !!String(s.trn || '').trim();
export const einvOn = (s = st()) => s.einvOn != null ? !!s.einvOn : !!s.sellerEid;
export const ccOn = (s = st()) => !!s.costCentresOn;
/* number plate ownerships (Zigma Diesel Trading): an ownership is one owner with one optional login and
   one or more vehicles; each vehicle (plate) is a cost centre with its own page */
export const platesOn = (s = st()) => !!s.plateMode;
export const platesOf = (s = st()) => (s.plates || []).filter(p => p && p.code);
export const ownershipsOf = (s = st()) => (s.ownerships || []).filter(o => o && o.id);
export const ownershipById = (id, s = st()) => ownershipsOf(s).find(o => o.id === id) || null;
export const platesIn = (id, s = st()) => platesOf(s).filter(p => p.ownership === id);
/** an ownership's own cash ledger: its receipts and payments land here unless the owner picks a company account */
export const ownCashOf = o => o ? (o.cashAccount || `${o.name} Cash`) : '';
export const ownershipOfPlate = (code, s = st()) => { const p = platesOf(s).find(x => x.code === code); return p ? ownershipById(p.ownership, s) : null; };
export const plateTag = code => String(code || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
export const coName = () => (st().companyName || S.co.reg.preset_company || S.co.reg.name || '').trim();

export const isNetErr = e => !navigator.onLine || /Failed to fetch|NetworkError|Load failed|network|ERR_INTERNET|fetch failed/i.test((e && (e.message || e.details)) || String(e));
// Companies whose "Receipts and payments only" login may also enter contra (cash and bank transfers).
// The database enforces the same list (ezb_rp_contra_allowed in supabase-setup/6_contra_for_receipts_login.sql);
// this copy only decides which menus and forms show contra.
export const RP_CONTRA_COMPANIES = ['alnajah'];
// Companies whose receipts and payments show a Reviewed / Not reviewed status. Only the listed full-company
// login may mark them reviewed, once the cash or cheque has been handed over to it. Any later change by
// another login sends the entry back to "Not reviewed".
export const RP_REVIEWERS = { alnajah: ['accounts@gmail.com'] };
export const rpReviewOn = type => !!(S.co && RP_REVIEWERS[S.co.key]) && (type === 'receipt' || type === 'payment');
export const rpReviewers = () => (S.co && RP_REVIEWERS[S.co.key]) || [];
export const isRpReviewer = () => !!S.co && !S.co.rpOnly && !S.co.driver && !S.co.ownership && rpReviewers().includes(String(S.user.email || '').trim().toLowerCase());
const coCacheKey = key => `ezb.co.${S.user.id}.${key}`;
export async function openCompany(key) {
  if (S.co && S.co.key === key) return S.co;
  if (S.co && S.co.chan) sb.removeChannel(S.co.chan);
  const reg = S.regs.find(r => r.key === key);
  try {
    const vanCode = !S.admin && S.vanOf ? S.vanOf[key] : null;
    const ownId = !S.admin && !vanCode && S.ownershipOf ? S.ownershipOf[key] : null;
    const rpOnly = !S.admin && !vanCode && !ownId && !!(S.rpOf && S.rpOf[key]);
    const supOnly = !S.admin && !vanCode && !ownId && !rpOnly && !!(S.supOf && S.supOf[key]);
    const leadsOnly = !S.admin && !vanCode && !ownId && !rpOnly && !supOnly && !!(S.leadOf && S.leadOf[key]);
    const dcOnly = !S.admin && !vanCode && !ownId && !rpOnly && !supOnly && !leadsOnly && !!S.docCtl && !(S.memberOf || []).includes(key);
    let settings, cid, ver = null, supEmail = '';
    if (dcOnly) {   // document controller login: reduced profile; the database returns only control documents
      const { data: ds, error: ed } = await sb.rpc('ezb_dc_settings', { k: key });
      if (ed) throw ed;
      settings = ds.settings || {}; cid = ds.cid || 'c_' + key;
    } else if (leadsOnly) {   // customer leads login: reduced profile; the database returns only its own leads
      const { data: ls, error: el } = await sb.rpc('ezb_lead_settings', { k: key });
      if (el) throw el;
      settings = ls.settings || {}; cid = ls.cid || 'c_' + key;
    } else if (supOnly) {   // supervisor login: reduced profile; the database returns only projects, its staff and their timesheets
      const { data: ss, error: es } = await sb.rpc('ezb_sup_settings', { k: key });
      if (es) throw es;
      settings = ss.settings || {}; cid = ss.cid || 'c_' + key; supEmail = ss.email || String(S.user.email || '').toLowerCase();
    } else if (rpOnly) {   // receipts-and-payments login: reduced profile; the database returns only receipts and payments
      const { data: rs, error: er } = await sb.rpc('ezb_rp_settings', { k: key });
      if (er) throw er;
      settings = rs.settings || {}; cid = rs.cid || 'c_' + key;
    } else if (ownId) {   // ownership login: reduced profile, and the database returns only its own vehicles' entries
      const { data: ps, error: ep } = await sb.rpc('ezb_plate_settings', { k: key });
      if (ep) throw ep;
      settings = ps.settings || {}; cid = ps.cid || 'c_' + key;
    } else if (vanCode) {   // van login: the database only hands out a reduced profile
      const { data: vs, error: ev } = await sb.rpc('ezb_van_settings', { k: key });
      if (ev) throw ev;
      settings = vs.settings || {}; cid = vs.cid || 'c_' + key;
    } else {
      const { data: rrows, error: e1 } = await sb.from('docs').select('id,data,version').eq('register_key', key).eq('path', 'registry');
      if (e1) throw e1;
      const rd = (rrows || []).find(r => r.data && r.data.primary) || (rrows || [])[0];
      settings = rd ? (rd.data || {}) : { companyName: reg.preset_company || reg.name, primary: true };
      cid = rd ? rd.id : 'c_' + key; ver = rd ? rd.version : null;
    }
    const driver = !!vanCode;
    S.co = { key, reg, cid, settings, settingsVersion: ver, docs: [], byId: new Map(), ctx: null, chan: null, driver, vanCode, ownership: ownId || null, rpOnly, supOnly, leadsOnly, dcOnly, supEmail, rpContra: rpOnly && RP_CONTRA_COMPANIES.includes(key), plates: ownId ? (settings.plates || []).map(p => p.code).filter(Boolean) : null };
    { const me = String(S.user && S.user.email || '').trim().toLowerCase(), plain = !S.admin && !driver && !ownId && !rpOnly && !supOnly && !leadsOnly && !dcOnly;
      S.co.tsManager = plain && (settings.tsManagers || []).includes(me);   // timesheet manager: all of Timesheet to Projects, no accounts
      S.co.tsOnly = S.co.tsManager || (plain && (settings.tsOnlyUsers || []).includes(me));
      S.co.partner = !S.admin && S.partnerOf && S.partnerOf[key] || null;      // partner login: its own books only
      S.co.auditor = !S.admin && !!(S.auditOf && S.auditOf[key]); }              // auditor: sees all partners; the only client login that can change or delete saved entries   // timesheet helper: entries only
    S.co.acc = null;   // Access controller: this login's limits inside the company (the database enforces them too)
    if (!S.admin && !driver) try { const { data: ar } = await sb.from('ezb_access').select('rules').eq('register_key', key).eq('user_id', S.user.id).maybeSingle(); S.co.acc = ar && ar.rules ? ar.rules : null; } catch (_) { /* not set up yet */ }
    const path = dataPath();
    for (let from = 0; ; from += 1000) {
      let q = sb.from('docs').select('id,data,version').eq('register_key', key).eq('path', path);
      if (driver) q = q.in('data->>type', ['item', 'document', 'party']);   // van machines: only what POS needs (customers: the database hands out this van's own and those with no salesman)
      const { data, error } = await q.order('id').range(from, from + 999);
      if (error) throw error;
      for (const r of data) putLocal(r);
      if (data.length < 1000) break;
    }
    if (driver) try { localStorage.setItem(coCacheKey(key), JSON.stringify({ cid: S.co.cid, vanCode, settings, settingsVersion: S.co.settingsVersion, rows: S.co.docs.map(x => ({ id: x.id, version: x.version, data: x.d })) })); } catch (_) { /* ignore */ }
  } catch (e) {
    let c = null; try { c = JSON.parse(localStorage.getItem(coCacheKey(key)) || 'null'); } catch (_) { /* ignore */ }
    if (!(c && isNetErr(e))) throw e;
    S.co = { key, reg, cid: c.cid, settings: c.settings, settingsVersion: c.settingsVersion, docs: [], byId: new Map(), ctx: null, chan: null, driver: true, vanCode: c.vanCode || (S.vanOf || {})[key], offline: true };
    for (const r of c.rows) putLocal(r);
    return S.co;
  }
  subscribeCompany();
  return S.co;
}
function putLocal(r) {
  const x = { id: r.id, version: r.version, d: r.data || {} };
  const i = S.co.docs.findIndex(y => y.id === r.id);
  if (i >= 0) S.co.docs[i] = x; else S.co.docs.push(x);
  S.co.byId.set(r.id, x); invalidate(); return x;
}
function subscribeCompany() {
  const key = S.co.key;
  S.co.chan = sb.channel('docs-' + key)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: `register_key=eq.${key}` }, p => {
      if (!S.co || S.co.key !== key) return;
      const row = p.new && p.new.id ? p.new : p.old;
      if (!row) return;
      if (p.eventType === 'DELETE') {
        const i = S.co.docs.findIndex(y => y.id === row.id); if (i >= 0) { S.co.docs.splice(i, 1); S.co.byId.delete(row.id); invalidate(); }
      } else if (row.path === dataPath()) {
        const cur = S.co.byId.get(row.id); if (cur && cur.version >= row.version) return;
        putLocal(row);
      } else if (row.path === 'registry' && row.id === S.co.cid) {
        if (S.co.settingsVersion && S.co.settingsVersion >= row.version) return;
        S.co.settings = row.data; S.co.settingsVersion = row.version; invalidate();
      } else return;
      if (S.onRemote) S.onRemote();
    }).subscribe();
}

/* ---------------- vouchers approved by every full-company login (Settings → Voucher approval) ---------------- */
export const APPROVE_TYPES = ['receipt', 'payment', 'journal', 'contra'];
export const approversOf = (s = S.co.settings) => (s && s.approveAll && s.approveAll.on ? (s.approveAll.approvers || []).map(e => String(e).trim().toLowerCase()).filter(Boolean) : []);
export const aprKey = email => 'apr:' + String(email || '').trim().toLowerCase();
/** who has approved a voucher, and who still has to */
export function approvalState(d) {
  const done = Object.keys(d).filter(k => k.startsWith('apr:')).map(k => k.slice(4));
  const need = (d.approvers || []).filter(e => !done.includes(e));
  return { done, need, all: (d.approvers || []).length > 0 && !need.length };
}
// A new or changed voucher waits until every approver has approved it. Saving counts as the saver's own
// approval when the saver is one of the approvers. A changed voucher needs everyone's approval again.
function stampApproval(data) {
  const ap = approversOf();
  if (!APPROVE_TYPES.includes(data.type) || data.deleted === true || S.co.ownership || (!ap.length && !data.approveAll)) return;
  for (const k of Object.keys(data)) if (k.startsWith('apr:')) delete data[k];
  delete data.approvedBy; delete data.approvedAt; delete data.rejectedReason; delete data.rejectedBy; delete data.rejectedAt;
  if (!ap.length) { delete data.approveAll; delete data.approvers; delete data.approval; return; }   // switched off since
  const me = String(S.user.email || '').toLowerCase(), now = new Date().toISOString();
  data.approveAll = true; data.approvers = ap; data.approval = 'pending'; data.approvalAsked = now;
  if (!S.co.rpOnly && ap.includes(me)) data[aprKey(me)] = now;
  if (approvalState(data).all) { data.approval = 'approved'; data.approvedAt = now; }
}

export async function saveDoc(id, data, version) {
  if (partnersOn() && S.co.partner) {                                            // the database stamps and enforces it too
    const old = S.co.byId.get(id);
    if (old && E.TYPES[old.d.type] && version != null) throw new Error('A saved entry can be changed or deleted only by the auditor login.');
    data.partner = S.co.partner;
  }
  if (partnersOn() && (E.TYPES[data.type] && data.type !== 'quotation' && data.type !== 'delivery') && !data.partner && data.deleted !== true) {
    const v = S.partnerView || (st().partnerDefault ? 'TBD' : ''); if (v) data.partner = v; else throw new Error(`Choose the partner (${partnerList().map(p => p.name).join(' or ')}) for this entry.`);
  }
  // cheques: a cheque dated after the voucher is post-dated and waits in PDC received / issued until it clears
  if (S.co && S.co.settings && S.co.settings.bankRecOn && (data.type === 'receipt' || data.type === 'payment') && data.mode === 'Cheque' && data.chequeDate && !data.clearedOn) data.pdc = data.chequeDate > (data.date || '');
  else if (data.mode !== 'Cheque' && data.pdc && !data.clearedOn) delete data.pdc;
  // card takings go to the card clearing account until the bank deposits them (only where the company chose this)
  if (S.co && S.co.settings && S.co.settings.cardClearing && (data.type === 'receipt' || data.type === 'sales') && data.mode === 'Card' && !E.clean(data.cashAccount)) data.cashAccount = E.CARD_CLR;
  stampApproval(data);
  data.updatedAt = new Date().toISOString();
  data.edits = [...(data.edits || []).slice(-19), { at: data.updatedAt, by: S.user.email }];
  data.updatedBy = S.user.email;   // the audit trail in the database stamps the real login over these
  let res;
  if (version != null) {
    res = await sb.from('docs').update({ data }).eq('register_key', S.co.key).eq('path', dataPath()).eq('id', id).eq('version', version).select('id,data,version');
    if (res.error) throw res.error;
    if (!res.data.length) throw new Error('Someone else changed this entry while you were editing. Reload the page, then make your change again.');
  } else {
    data.createdAt = data.createdAt || data.updatedAt; data.createdBy = S.user.email;
    res = await sb.from('docs').insert({ register_key: S.co.key, path: dataPath(), id, data }).select('id,data,version');
    if (res.error) throw res.error;
  }
  return putLocal(res.data[0]);
}
export async function patchDoc(id, patch) {
  const { data, error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: S.co.key, p_path: dataPath(), p_id: id, p_patch: patch });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return putLocal({ id, data: row.data, version: row.version });
}
export async function insertMany(rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { data, error } = await sb.from('docs').upsert(chunk, { onConflict: 'register_key,path,id' }).select('id,data,version,path');
    if (error) throw error;
    for (const r of data) if (r.path === dataPath()) putLocal(r);
  }
}
export async function saveSettings(data) {
  if (S.co && S.co.partner) throw new Error('Company settings are kept by the office and the auditor.');
  data.lastUpdate = new Date().toISOString();
  let res;
  if (S.co.settingsVersion != null) {
    res = await sb.from('docs').update({ data }).eq('register_key', S.co.key).eq('path', 'registry').eq('id', S.co.cid).eq('version', S.co.settingsVersion).select('data,version');
    if (res.error) throw res.error;
    if (!res.data.length) throw new Error('Settings were changed by someone else. Reload the page and try again.');
  } else {
    res = await sb.from('docs').insert({ register_key: S.co.key, path: 'registry', id: S.co.cid, data }).select('data,version');
    if (res.error) throw res.error;
  }
  S.co.settings = res.data[0].data; S.co.settingsVersion = res.data[0].version; invalidate();
}

/* ---------------- attachments (files table, base64 chunks like the old register) ---------------- */
const CHUNK = 500000;
export async function uploadAttachment(docId, { name, type, b64 }) {
  const attId = newId(), path = `${dataPath()}/${docId}/files`, rows = [];
  for (let i = 0, c = 0; i < b64.length; i += CHUNK, c++) rows.push({ register_key: S.co.key, path, id: `${attId}-${c}`, data: { d: b64.slice(i, i + CHUNK) } });
  const { error } = await sb.from('files').insert(rows);
  if (error) throw error;
  return { id: attId, name, type, size: Math.round(b64.length * 0.75), chunks: rows.length, addedAt: new Date().toISOString() };
}
export async function openAttachment(docId, att) {
  const w = window.open('', '_blank');
  try {
    const ids = Array.from({ length: att.chunks || 1 }, (_, i) => `${att.id}-${i}`);
    const { data, error } = await sb.from('files').select('id,data').eq('register_key', S.co.key).eq('path', `${dataPath()}/${docId}/files`).in('id', ids);
    if (error) throw error;
    const b64 = ids.map(id => (data.find(r => r.id === id) || { data: { d: '' } }).data.d).join('');
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([u8], { type: att.type || 'application/octet-stream' }));
    if (w) w.location = url; else window.open(url, '_blank');
  } catch (e) { if (w) w.close(); toast(errMsg(e), true); }
}
export function fileToB64(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
}
export function imageToDataUrl(file, max = 420) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/png'));
    };
    img.onerror = () => rej(new Error('That image could not be opened.')); img.src = u;
  });
}

/* ---------------- numbering ---------------- */
// Outside (third-party) owners number their bills in one series per ownership: the ownership's prefix
// (first two letters of the owner's name, e.g. RA) then 1001, 1002 … across all their vehicles.
// Receipts and payments follow the same counter with RV- / PV- in front (RV-RA1001).
const OWN_PRE = { sales: '', receipt: 'RV-', payment: 'PV-', journal: 'JV-', contra: 'CV-', quotation: 'Q-', delivery: 'DO-' };
export const ownerSeries = o => !!(o && o.fleet === 'third' && o.prefix);
function ownerSeriesRe(o, type) { return new RegExp('^' + (OWN_PRE[type] || '') + o.prefix.replace(/[^A-Za-z0-9]/g, '') + '(\\d+)$', 'i'); }
export function nextNumber(type, plate, ownId) {
  const s = st();
  const own = type !== 'purchase' ? (ownId ? ownershipById(ownId) : plate ? ownershipOfPlate(plate) : null) : null;
  if (ownerSeries(own)) {
    const codes = new Set(platesIn(own.id).map(p => p.code)), re = ownerSeriesRe(own, type);
    let max = 1000;
    for (const { d } of E.liveDocs(S.co.docs)) {
      if (d.type !== type || !codes.has(d.costCentre)) continue;
      const m = String(d.number || '').match(re); if (m && +m[1] > max) max = +m[1];
    }
    return { seq: max + 1, number: (OWN_PRE[type] || '') + own.prefix.toUpperCase() + (max + 1) };
  }
  if (plate && type !== 'purchase') {   // each plate has its own series, e.g. INV-DXBA12345-0001, so numbers never clash
    const PRE = { sales: s.invPrefix || 'INV-', quotation: s.quotePrefix || 'Q-', receipt: 'RV-', payment: 'PV-', journal: 'JV-', contra: 'CV-' };
    const prefix = (PRE[type] || '') + plateTag(plate) + '-';
    let max = 0;
    for (const { d } of E.liveDocs(S.co.docs)) {
      if (d.type !== type || !String(d.number || '').startsWith(prefix)) continue;
      const n = parseInt(String(d.number).slice(prefix.length), 10) || 0; if (n > max) max = n;
    }
    return { seq: max + 1, number: prefix + String(max + 1).padStart(4, '0') };
  }
  const plateSer = d => {   // vehicle and owner series stay out of the company's own series
    if (!d.costCentre) return false;
    if (String(d.number || '').includes(plateTag(d.costCentre) + '-')) return true;
    const o = ownershipOfPlate(d.costCentre); return ownerSeries(o) && ownerSeriesRe(o, d.type).test(String(d.number || ''));
  };
  let docs = E.liveDocs(S.co.docs).filter(x => x.d.type === type && !x.d.van && !plateSer(x.d));
  // a new invoice series from a date (Settings → "New series from"): numbers before that date are not counted
  if (type === 'sales' && /^\d{4}-\d{2}-\d{2}$/.test(s.invFrom || '')) docs = docs.filter(x => (x.d.date || '') >= s.invFrom);
  // a number format with a monthly series (Settings → Quotations / Invoices → "Number format"), e.g. RF/{MM}/{YY}/Q{N}:
  // {MM} month, {YY} / {YYYY} year, {N} the running number. With {MM} in it, the number starts again from 1 each month
  // ("First number" applies only to the month it was set for).
  const fmtKey = type === 'quotation' ? 'quoteFormat' : type === 'sales' ? 'invFormat' : '';
  if (fmtKey && /\{N\}/.test(s[fmtKey] || '')) {
    const t = today(), f = String(s[fmtKey]).trim().replace(/\{MM\}/g, t.slice(5, 7)).replace(/\{YYYY\}/g, t.slice(0, 4)).replace(/\{YY\}/g, t.slice(2, 4));
    const [pre, post] = f.split('{N}'), ym = t.slice(0, 7);
    let max = 0;
    for (const { d } of docs) { const n0 = String(d.number || ''); if (!n0.startsWith(pre) || !n0.endsWith(post || '')) continue; const mid = n0.slice(pre.length, n0.length - (post || '').length); if (/^\d+$/.test(mid) && +mid > max) max = +mid; }
    const startKey = fmtKey + 'Start', start = s[fmtKey + 'StartYm'] === ym || !/\{MM\}/.test(s[fmtKey]) ? (parseInt(s[startKey], 10) || 1) : 1;
    const n = Math.max(max + 1, start);
    return { seq: n, number: pre + n + (post || '') };
  }
  if (type === 'sales' || type === 'quotation') {
    const prefix = type === 'sales' ? (s.invPrefix || '') : (s.quotePrefix || 'Q-');
    const suffix = type === 'quotation' ? (s.quoteSuffix || '') : '';
    const start = parseInt(type === 'sales' ? s.invStart : s.quoteStart, 10) || 1;
    // Follow the company's own pattern: take the latest number and add one to its last number part,
    // e.g. Q-11/26/103 → Q-11/26/104, BTS-1205 → BTS-1206. A month/year part (11/26) follows today's month and year.
    const withNo = docs.filter(x => /\d+\D*$/.test(String(x.d.number || ''))).sort((a, b) => ((+b.d.seq || 0) - (+a.d.seq || 0)) || String(b.d.createdAt || '').localeCompare(String(a.d.createdAt || '')));
    if (withNo.length) {
      const last = String(withNo[0].d.number), m = last.match(/^(.*?)(\d+)(\D*)$/);
      let maxTail = 0; for (const { d } of docs) { const t = String(d.number || '').match(/^(.*?)(\d+)(\D*)$/); if (t && t[1].replace(/\d{2}\/\d{2}/, '') === m[1].replace(/\d{2}\/\d{2}/, '') && +t[2] > maxTail) maxTail = +t[2]; }
      const nextTail = Math.max(maxTail + 1, start), t = today();
      const head = m[1].replace(/(^|\D)(0[1-9]|1[0-2])\/(\d{2})(?=\/)/, (all, a) => `${a}${t.slice(5, 7)}/${t.slice(2, 4)}`);
      const seq = Math.max((+withNo[0].d.seq || 0) + 1, nextTail);
      return { seq, number: head + String(nextTail).padStart(m[2].length, '0') + m[3] };
    }
    let max = 0, pad = 0;
    for (const { d } of docs) {
      const n = d.seq || parseInt(String(d.number || '').replace(prefix, '').replace(suffix, '').replace(/\D+/g, ''), 10) || 0;
      if (n > max) { max = n; pad = String(d.number || '').replace(prefix, '').replace(suffix, '').replace(/\D+/g, '').length; }
    }
    const seq = Math.max(max + 1, start);
    return { seq, number: prefix + String(seq).padStart(pad, '0') + suffix };
  }
  // Follow the company's own series (PV-0001, RV-0012, 45 …). Long card / bank references such as
  // "261019134006516 15640" are not voucher numbers and are ignored.
  const DEF = { payment: 'PV-', receipt: 'RV-', journal: 'JV-', contra: 'CV-', delivery: 'DO-' };
  const series = [];
  for (const { d } of docs) {
    const m = String(d.number || '').trim().match(/^([A-Za-z]{1,4}[-\/]?)?(\d{1,6})$/);
    if (m) series.push({ prefix: (m[1] || '').toUpperCase(), n: parseInt(m[2], 10), pad: m[2].length, date: d.date || '' });
  }
  // plain numbers longer than 4 digits are usually a supplier's or bank's reference, not our series
  const cand = series.filter(x => x.prefix || x.pad <= 4), pref = cand.filter(x => x.prefix), pool = pref.length ? pref : cand;
  if (!pool.length) return { seq: 1, number: (DEF[type] || '') + '0001' };
  const latest = pool.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.n - a.n)[0];
  const same = pool.filter(x => x.prefix === latest.prefix);
  const next = Math.max(...same.map(x => x.n)) + 1, pad = Math.max(...same.map(x => x.pad));
  return { seq: next, number: latest.prefix + String(next).padStart(latest.prefix ? Math.max(pad, 4) : 0, '0') };
}
