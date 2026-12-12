// Access controller (firm page): per-login rules inside one company. For every kind of entry a login may be allowed to
// open the page, make new entries, see earlier entries (all / only its own / none), change and delete them (its own only).
// Other pages are ticked one by one. A login without rules is not limited at all. The database enforces the same rules
// (ezb_access table, docs_acc_read policy and ezb_acc_guard trigger); the menu and buttons here only follow them.
import { S, sb, $, $$, esc, toast, errMsg, confirmBox } from './core.js';
import { PAGES, ACC_TX_PAGES } from './features.js';

export const ACC_TX = [
  ['Sales', [['sales', 'Sales invoices'], ['quotation', 'Quotations'], ['receipt', 'Receipts']]],
  ['Purchases', [['purchase', 'Purchase bills'], ['lpo', 'LPO'], ['payment', 'Payments and expenses']]],
  ['Accounts', [['journal', 'Journals'], ['contra', 'Contra']]],
  ['Masters', [['party', 'Customers and suppliers'], ['item', 'Items']]],
  ['Other entries', [['other', 'Job orders, estimates, timesheets and other entries']]],
];
const TXKEYS = ACC_TX.flatMap(([, l]) => l.map(([k]) => k));
const TXPAGES = new Set(Object.keys(ACC_TX_PAGES));
const OTHER_PAGES = PAGES.map(([g, l]) => [g, l.filter(([p]) => !TXPAGES.has(p))]).filter(([, l]) => l.length);
const R = (open, create, view, edit, del) => ({ open, create, view, edit, del });
const NONE = () => Object.fromEntries(TXKEYS.map(k => [k, R(false, false, 'none', false, false)]));
export const ACC_TEMPLATES = [
  ['inv', 'Invoicing only', () => ({ tx: { ...NONE(), sales: R(true, true, 'own', false, false), party: R(true, true, 'all', false, false), item: R(true, false, 'all', false, false) }, pages: {} })],
  ['salesteam', 'Sales team: quotations, invoices, receipts', () => ({ tx: { ...NONE(), sales: R(true, true, 'all', true, false), quotation: R(true, true, 'all', true, false), receipt: R(true, true, 'all', false, false), party: R(true, true, 'all', true, false), item: R(true, false, 'all', false, false) }, pages: { 'p:reports/customers': true, 'p:soa': true } })],
  ['purch', 'Purchases only', () => ({ tx: { ...NONE(), purchase: R(true, true, 'own', false, false), lpo: R(true, true, 'own', false, false), party: R(true, true, 'all', false, false), item: R(true, false, 'all', false, false) }, pages: {} })],
  ['rp', 'Receipts and payments', () => ({ tx: { ...NONE(), receipt: R(true, true, 'all', false, false), payment: R(true, true, 'all', false, false), party: R(true, false, 'all', false, false) }, pages: { 'p:reports/receipts-payments': true } })],
  ['hr', 'HR only: employees, leave, payroll, payslips and WPS (office approves payroll)', () => ({ tx: { ...NONE(), other: { ...R(true, true, 'all', true, false), any: true } }, pages: { 'p:hr-employees': true, 'p:hr-expiry': true, 'p:hr-leave': true, 'p:payroll': true, 'p:hr-advances': true, 'p:hr-gratuity': true } })],
  ['all', 'Everything (own entries only for change and delete)', () => ({ tx: Object.fromEntries(TXKEYS.map(k => [k, R(true, true, 'all', true, true)])), pages: Object.fromEntries(OTHER_PAGES.flatMap(([, l]) => l.map(([p]) => ['p:' + p, true]))) })],
];

/** the access key of an entry (or of an entry type) */
export const accKey = d => { const t = typeof d === 'string' ? d : (d && d.type) || ''; return TXKEYS.includes(t) && t !== 'other' ? t : 'other'; };
/** may this login do op ('open' | 'create' | 'edit' | 'del') on this entry or entry type? Firm staff and unlimited logins: yes */
export function accCan(op, d) {
  const r = S.co && !S.admin && S.co.acc; if (!r) return true;
  const t = (r.tx || {})[accKey(d)]; if (!t || !t.open) return false;
  if (op === 'open') return true;
  if (op === 'create') return !!t.create;
  if (!t[op]) return false;
  const me = String(S.user && S.user.email || '').toLowerCase();
  return typeof d !== 'object' || t.any === true || String(d.createdBy || '').toLowerCase() === me;   // t.any: may also change entries made by others (set per login)   // changes and deletes: its own entries only
}
export const accLimited = () => !!(S.co && !S.admin && S.co.acc);

const summary = r => {
  if (!r) return '<span class="badge">Full company</span>';
  const on = TXKEYS.filter(k => r.tx && r.tx[k] && r.tx[k].open), n = Object.values(r.pages || {}).filter(Boolean).length;
  const nm = Object.fromEntries(ACC_TX.flatMap(([, l]) => l));
  return `<span class="badge amber">Limited</span> <span class="small muted">${esc(on.map(k => nm[k]).join(', ') || 'nothing')}${n ? ` + ${n} page${n === 1 ? '' : 's'}` : ''}</span>`;
};

/** the firm's page */
export async function renderAccessController(main, query) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Access controller</h1><p>Loading…</p></div></div>`;
  const regs = [...S.regs].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (!regs.length) { main.innerHTML = '<div class="note warn">No companies.</div>'; return; }
  let key = regs.some(r => r.key === query.get('co')) ? query.get('co') : regs[0].key;
  let mode = 'one', picked = new Set(), logins = [], rows = new Map(), cur = null, dirty = false;
  const load = async () => {
    const [m, a] = await Promise.all([sb.from('members').select('user_id,email,role').eq('register_key', key), sb.from('ezb_access').select('user_id,email,rules,updated_at,updated_by').eq('register_key', key)]);
    if (a.error) throw a.error; if (m.error) throw m.error;
    logins = (m.data || []).filter(x => x.email).sort((x, y) => String(x.email).localeCompare(String(y.email)));
    rows = new Map((a.data || []).map(r => [r.user_id, r]));
    picked = new Set(logins.length ? [logins[0].user_id] : []); mode = 'one';
    cur = startRules(); dirty = false;
  };
  const startRules = () => { const ids = [...picked]; const r = ids.length && rows.get(ids[0]); return JSON.parse(JSON.stringify(r ? r.rules : ACC_TEMPLATES[0][2]())); };
  const targets = () => mode === 'all' ? logins.map(l => l.user_id) : [...picked];
  const draw = () => {
    const reg = regs.find(r => r.key === key), T = targets();
    const tx = k => cur.tx[k] || (cur.tx[k] = R(false, false, 'none', false, false));
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Access controller</h1><p>What each login of <b>${esc(reg.name)}</b> may open and do. Logins you don't set here keep full access.</p></div>
      <div class="row"><a class="btn" data-link href="/master">All companies</a><button class="btn danger" id="acfull">Remove limits</button><button class="btn primary" id="acsave">Save access</button></div></div>
      <div class="row noprint" style="gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
        <label class="f">Company<select id="acco">${regs.map(r => `<option value="${esc(r.key)}" ${r.key === key ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
        <div class="f"><span>Apply to</span><div class="row" style="gap:6px">${[['all', 'All logins'], ['sel', 'Selected logins'], ['one', 'One login']].map(([k, l]) => `<button class="btn sm ${mode === k ? 'primary' : ''}" data-mode="${k}">${l}</button>`).join('')}</div></div>
        <label class="f">Start from a template<select id="actpl"><option value="">Choose…</option>${ACC_TEMPLATES.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label></div>
      <div class="panel" style="padding:10px 12px">${logins.length ? `<table><tbody>${logins.map(l => `<tr><td style="width:36px"><input type="${mode === 'one' ? 'radio' : 'checkbox'}" name="aclg" data-lg="${l.user_id}" ${mode === 'all' || picked.has(l.user_id) ? 'checked' : ''} ${mode === 'all' ? 'disabled' : ''} aria-label="${esc(l.email)}"></td><td><b>${esc(l.email)}</b></td><td>${summary(rows.get(l.user_id) && rows.get(l.user_id).rules)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">This company has no client logins yet. Add them on All companies → Logins.</p>'}</div>
      <h2>Entries</h2>
      <div class="tablewrap"><table><thead><tr><th>Kind of entry</th><th>Open</th><th>Make new</th><th>See earlier entries</th><th>Change (own)</th><th>Delete (own)</th></tr></thead><tbody>
      ${ACC_TX.map(([g, l]) => `<tr><td colspan="6" style="background:var(--surface-2,#f4f6f8)"><b>${esc(g)}</b></td></tr>${l.map(([k, nm]) => { const t = tx(k), dis = t.open ? '' : 'disabled';
        return `<tr><td>${esc(nm)}</td><td><input type="checkbox" data-tx="${k}" data-op="open" ${t.open ? 'checked' : ''} aria-label="${esc(nm)}: open"></td>
        <td><input type="checkbox" data-tx="${k}" data-op="create" ${t.create ? 'checked' : ''} ${dis} aria-label="${esc(nm)}: make new"></td>
        <td><select data-tx="${k}" data-op="view" ${dis} aria-label="${esc(nm)}: see earlier entries" style="max-width:150px"><option value="all" ${t.view === 'all' ? 'selected' : ''}>All</option><option value="own" ${t.view === 'own' ? 'selected' : ''}>Only own</option><option value="none" ${t.view === 'none' ? 'selected' : ''}>None</option></select></td>
        <td><input type="checkbox" data-tx="${k}" data-op="edit" ${t.edit ? 'checked' : ''} ${dis} aria-label="${esc(nm)}: change"></td>
        <td><input type="checkbox" data-tx="${k}" data-op="del" ${t.del ? 'checked' : ''} ${dis} aria-label="${esc(nm)}: delete"></td></tr>`; }).join('')}`).join('')}
      </tbody></table></div>
      <p class="small muted">See earlier entries: <b>All</b> sees every entry of that kind; <b>Only own</b> sees only the entries this login made; <b>None</b> sees only the entry it has just saved (for 20 minutes, to print or share it). Change and delete always apply to the login's own entries only.</p>
      <h2>Other pages</h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px">
      ${OTHER_PAGES.map(([g, l]) => `<div class="panel" style="padding:10px 12px"><label class="check" style="font-weight:700;margin-bottom:6px"><input type="checkbox" data-pg="${esc(g)}"> ${esc(g)}</label>
        ${l.map(([p, nm]) => `<label class="check" style="display:block;margin:3px 0 3px 18px"><input type="checkbox" data-p="p:${esc(p)}" data-g="${esc(g)}" ${(cur.pages || {})['p:' + p] ? 'checked' : ''}> ${esc(nm)}</label>`).join('')}</div>`).join('')}</div>
      <label class="check" style="margin-top:10px"><input type="checkbox" id="acset" ${cur.settings ? 'checked' : ''}> May change the company settings</label>
      <p class="small muted">Pages switched off for the whole company in Master access stay off for every login. Reports show only the entries the login is allowed to see. The database enforces these limits, so typing a page address does not get around them.</p>`;
    const syncG = () => $$('[data-pg]', main).forEach(gb => { const it = $$(`[data-g="${gb.dataset.pg}"]`, main), n = it.filter(i => i.checked).length; gb.checked = n === it.length; gb.indeterminate = n > 0 && n < it.length; });
    syncG();
    $('#acco', main).onchange = async e => { if (dirty && !(await confirmBox('Leave without saving the changes?', 'Leave'))) { e.target.value = key; return; } key = e.target.value; history.replaceState(null, '', `/access-control?co=${encodeURIComponent(key)}`); await load(); draw(); };
    $$('[data-mode]', main).forEach(b => b.onclick = () => { mode = b.dataset.mode; if (mode === 'one' && picked.size > 1) picked = new Set([...picked].slice(0, 1)); draw(); });
    $$('[data-lg]', main).forEach(i => i.onchange = () => { if (mode === 'one') { picked = new Set([i.dataset.lg]); if (!dirty) cur = startRules(); } else if (i.checked) picked.add(i.dataset.lg); else picked.delete(i.dataset.lg); draw(); });
    $('#actpl', main).onchange = e => { const t = ACC_TEMPLATES.find(x => x[0] === e.target.value); if (t) { cur = t[2](); dirty = true; draw(); toast(`${t[1]}: check the ticks and press Save access.`); } };
    $$('[data-tx]', main).forEach(i => i.onchange = () => { const t = tx(i.dataset.tx), op = i.dataset.op; t[op] = op === 'view' ? i.value : i.checked;
      if (op === 'open' && !i.checked) Object.assign(t, R(false, false, 'none', false, false)); if (op === 'open' && i.checked && !t.view) t.view = 'all'; dirty = true; if (op === 'open') draw(); });
    $$('[data-p]', main).forEach(i => i.onchange = () => { cur.pages = cur.pages || {}; if (i.checked) cur.pages[i.dataset.p] = true; else delete cur.pages[i.dataset.p]; dirty = true; syncG(); });
    $$('[data-pg]', main).forEach(gb => gb.onchange = () => { cur.pages = cur.pages || {}; $$(`[data-g="${gb.dataset.pg}"]`, main).forEach(i => { i.checked = gb.checked; if (gb.checked) cur.pages[i.dataset.p] = true; else delete cur.pages[i.dataset.p]; }); dirty = true; syncG(); });
    $('#acset', main).onchange = e => { cur.settings = e.target.checked; dirty = true; };
    const who = ids => ids.map(id => (logins.find(l => l.user_id === id) || {}).email).filter(Boolean);
    $('#acsave', main).onclick = async e => {
      const ids = targets(); if (!ids.length) return toast('Choose at least one login.', true);
      if (!(await confirmBox(`Save these limits for <b>${who(ids).map(esc).join(', ')}</b> in ${esc(reg.name)}?`, 'Save access'))) return;
      e.target.disabled = true;
      const recs = ids.map(id => ({ register_key: key, user_id: id, email: (logins.find(l => l.user_id === id) || {}).email || '', rules: cur, updated_by: S.user.email, updated_at: new Date().toISOString() }));
      const { error } = await sb.from('ezb_access').upsert(recs);
      e.target.disabled = false;
      if (error) return toast(/ezb_access|schema cache/i.test(error.message) ? 'The Access controller table is missing in Supabase.' : errMsg(error), true);
      for (const r of recs) rows.set(r.user_id, r); dirty = false; toast(`Access saved for ${ids.length} login${ids.length === 1 ? '' : 's'}. It applies the next time they open the company.`); draw();
    };
    $('#acfull', main).onclick = async () => {
      const ids = targets().filter(id => rows.has(id)); if (!ids.length) return toast('These logins have no limits.', true);
      if (!(await confirmBox(`Give <b>${who(ids).map(esc).join(', ')}</b> full access to ${esc(reg.name)} again?`, 'Remove limits', true))) return;
      const { error } = await sb.from('ezb_access').delete().eq('register_key', key).in('user_id', ids);
      if (error) return toast(errMsg(error), true);
      ids.forEach(id => rows.delete(id)); cur = startRules(); dirty = false; toast('Limits removed'); draw();
    };
  };
  try { await load(); draw(); } catch (er) { main.innerHTML = `<div class="note warn">${esc(errMsg(er))}</div>`; }
}
