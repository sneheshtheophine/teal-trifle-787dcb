// Feature access per company. The firm (Basics Tax staff) decides, on one page, which features each company gets.
// The choice is kept in each company's settings as features: { pos: false, … }. A company with no choice yet keeps every
// feature (nothing changes for existing companies until a box is unticked). A locked feature disappears from the menu,
// its pages show "not enabled" with a Request access button, and requests appear on the firm's page to approve or refuse.
import { S, sb, $, $$, esc, toast, errMsg, st, saveSettings } from './core.js';

export const FEATURES = [
  ['pos', 'POS counter sales (Sunmi)', ['pos', 'van-load', 'van-report', 'pos-daily', 'day-end', 'vans', 'vehicles']],
  ['quotations', 'Quotations', ['quotations']],
  ['delivery', 'Delivery orders (convert to invoice; off unless ticked)', ['delivery-orders']],
  ['monthly', 'Monthly bills', ['monthly-bills']],
  ['engage', 'Engagement letters', ['engagements']],
  ['leads', 'Customer leads (Marketing)', ['leads']],
  ['stock', 'Items, stock and production', ['items', 'production', 'wastage', 'store-register', 'reports/stock', 'reports/daily-stock']],
  ['hr', 'HR: timesheets, punch, site tasks', ['timesheets', 'timesheet', 'timesheet-report', 'timesheet-pay', 'labour', 'supervisors', 'site-projects', 'project-report', 'timesheet-settings', 'punch-log', 'site-tasks']],
  ['cc', 'Cost centres', ['cost-centres', 'reports/cost-centres']],
  ['plates', 'Number plate ownerships', ['ownerships', 'plates']],
  ['billread', 'Read bill from photo (AI)', []],
  ['bulk', 'Bulk entry and Excel import', ['import', '*/bulk']],
  ['tally', 'Tally export and sync', ['tally']],
  ['docs', 'Document controller', ['documents']],
  ['approvals', 'Approvals', ['approvals']],
  ['jobflow', 'Projects: estimation → quotation → job order → invoice (off unless ticked)', ['estimates', 'job-orders']],
  ['accom', 'Employee accommodation: camps, rooms and numbered beds, vacancies (off unless ticked)', ['accommodation']],
  ['icb', 'Intercompany manpower billing: visa companies billed monthly as per timesheet (off unless ticked)', ['icb']],
  ['chat', 'Chat: Basix assistant (AI) and chat with the Basics Tax team (off unless ticked)', []],
  ['hrcore', 'HR core and payroll: employees, expiries, leave, payroll, WPS, gratuity (off unless ticked)', ['hr-employees', 'hr-expiry', 'hr-leave', 'hr-advances', 'payroll', 'hr-gratuity']],
];
// features that stay OFF until the firm ticks them for a company
const DEFAULT_OFF = new Set(['jobflow', 'hrcore', 'icb', 'accom', 'delivery', 'chat']);
/** Every page of the company menu, by group. key = 'p:' + its address after /r/<company>/ */
export const PAGES = [
  ['Sales', [['quotations', 'Quotations'], ['delivery-orders', 'Delivery orders'], ['estimates', 'Estimations (projects)'], ['job-orders', 'Job orders (projects)'], ['sales', 'Invoices'], ['icb', 'Intercompany billing'], ['monthly-bills', 'Monthly bills'], ['engagements', 'Engagement letters'], ['pos', 'POS sales'], ['pos-daily', 'DSR (daily sales report)'], ['day-end', 'Day-end (Z) report'], ['receipts', 'Receipts'], ['parties', 'Customers and suppliers'], ['reports/customers', 'Customer ledgers'], ['soa', 'Statement of accounts'], ['partners', 'Partners (P&L by partner)']]],
  ['Marketing', [['leads', 'Customer leads']]],
  ['Purchases', [['purchases', 'Bills'], ['payments', 'Payments'], ['reports/suppliers', 'Supplier ledgers']]],
  ['Accounts', [['bank-rec', 'Bank reconciliation'], ['journals', 'Journals'], ['contra', 'Contra'], ['reports/receipts-payments', 'Cash and bank'], ['ledgers', 'Ledgers'], ['cash-closing', 'Cash closing'], ['cashbook', 'Cash books (PIN)'], ['cost-centres', 'Cost centres'], ['ownerships', 'Number plate ownerships']]],
  ['Stock', [['items', 'Items and stock'], ['reports/stock', 'Stock summary'], ['low-stock', 'Low stock'], ['expiring', 'Expiring soon'], ['production', 'Production'], ['wastage', 'Wastage'], ['store-register', 'Store register'], ['reports/daily-stock', 'Daily stock'], ['van-load', 'Van load sheet'], ['vans', 'Van sales'], ['van-report', 'Van sales report'], ['vehicles', 'Vehicles']]],
  ['Timesheet to Projects', [['ts-projects', 'Project status and reports'], ['ts-daily', 'Daily report (confirm)'], ['ts-summary', 'Timesheet report'], ['ts-employees', 'Employees report'], ['site-projects', 'Projects and team'], ['timesheets', 'Day overview'], ['punch-log', 'Punch log'], ['site-tasks', 'Site tasks'], ['project-report', 'Project hours report'], ['timesheet-report', 'Monthly register'], ['timesheet-pay', 'Salary and overtime'], ['ts-overtime', 'Overtime'], ['labour', 'Employees'], ['supervisors', 'Supervisors'], ['timesheet-settings', 'Timesheet settings']]],
  ['HR', [['hr-employees', 'Employees (HR master)'], ['hr-expiry', 'Expiries and alerts'], ['hr-leave', 'Leave'], ['payroll', 'Payroll and WPS'], ['hr-advances', 'Advances and loans'], ['hr-gratuity', 'Gratuity and final settlement'], ['accommodation', 'Employee accommodation']]],
  ['Reports', [['reports/daybook', 'Day Book'], ['reports/trial-balance', 'Trial Balance'], ['reports/profit-loss', 'Profit and Loss'], ['reports/balance-sheet', 'Balance Sheet'], ['reports/vat201', 'VAT 201'], ['reports/vat-details', 'VAT details'], ['reports/ledger', 'Statements (any ledger)'], ['reports/cost-centres', 'Cost centre report'], ['overdue', 'Overdue and credit control']]],
  ['Admin', [['documents', 'Documents'], ['activity', 'Activity log'], ['approvals', 'Approvals'], ['settings', 'Settings'], ['backups', 'Backups'], ['import', 'Import'], ['tally', 'Export to Tally']]],
];
const pageKeyOf = (a, b) => {
  const p = [a, b].filter(Boolean).join('/');
  for (const [, list] of PAGES) for (const [path] of list) if (path.includes('/') ? p === path || p.startsWith(path + '/') : a === path) return 'p:' + path;
  return null;
};
/** the switch that blocks this page, or null: a single page switch, or the feature it belongs to */
// Admin pages that firm staff always keep, even when they are unticked for the company's own users
const FIRM_KEEPS = new Set(['p:activity', 'p:settings', 'p:backups', 'p:import', 'p:tally', 'p:documents', 'p:approvals']);
// Access controller: pages of each kind of entry. key = the entry kind in the per-login rules
export const ACC_TX_PAGES = { sales: 'sales', quotations: 'quotation', receipts: 'receipt', purchases: 'purchase', lpo: 'lpo', payments: 'payment', journals: 'journal', contra: 'contra', parties: 'party', items: 'item' };
/** a page this login may not open (rules set in the Access controller), or null */
export function accLockedBy(a, b) {
  const r = S.co && !S.admin && S.co.acc; if (!r || !a) return null;
  const k = ACC_TX_PAGES[a];
  if (k) { const t = (r.tx || {})[k] || {}; if (!t.open) return 'acc:' + k; if (b === 'new' && !t.create) return 'acc:' + k + ':new'; if (b === 'bulk' && !t.create) return 'acc:' + k + ':new'; return null; }
  if (a === 'print' || a === 'settings' && r.settings) return null;
  const pk = pageKeyOf(a, b); if (pk && !(r.pages || {})[pk]) return 'acc:' + pk;
  return null;
}
export function lockedBy(a, b, s) {
  if (!s) { const ak = accLockedBy(a, b); if (ak) return ak; }
  const pk = pageKeyOf(a, b); if (pk && !featureOn(pk, s) && !(S.admin && FIRM_KEEPS.has(pk))) return pk;
  const fk = featureOfPath(a, b); if (fk && !featureOn(fk, s)) return fk;
  return null;
}
export const lockedHref = href => { const parts = String(href || '').split('?')[0].replace(/^\/+/, '').split('/'); return lockedBy(parts[0], parts[1]); };
const label = k => k.startsWith('acc:') ? accLabel(k) : k.startsWith('p:') ? (PAGES.flatMap(g => g[1]).find(x => 'p:' + x[0] === k) || [k, k])[1] : (FEATURES.find(f => f[0] === k) || [k, k])[1];

/** business types: the features a new company of that kind gets */
export const BUSINESS_TYPES = [
  ['trading', 'Trading company', 'Buying and selling goods: stock, POS counter sales, quotations', { jobflow: false, plates: false, hr: true, engage: false, monthly: false, leads: true }],
  ['construction', 'Construction / contracting company', 'Projects: estimations, quotations, job orders with LPO, costs per job; no POS', { jobflow: true, pos: false, plates: false, monthly: false, engage: false, cc: true, hr: true, 'p:production': false, 'p:wastage': false, 'p:day-end': false, 'p:low-stock': false, 'p:expiring': false }],
  ['manufacturing', 'Production / manufacturing company', 'Production, stock, van and POS sales, HR', { jobflow: false, plates: false, engage: false, monthly: false, hr: true, pos: true, stock: true }],
  ['maintenance', 'Maintenance / service company', 'Job orders for service jobs, monthly (AMC) bills, spares stock; no POS', { jobflow: true, pos: false, plates: false, engage: false, monthly: true, hr: true, 'p:production': false, 'p:wastage': false, 'p:store-register': false, 'p:day-end': false }],
  ['services', 'Services / consultancy', 'Invoices, monthly bills, engagement letters; no stock or POS', { jobflow: false, pos: false, stock: false, plates: false, monthly: true, engage: true, hr: false }],
  ['manpower', 'Manpower supply / HR services', 'Employee master, visa and document expiries, punch and timesheets, monthly bills; no POS or stock', { hrcore: true, hr: true, jobflow: false, pos: false, stock: false, plates: false, monthly: true, engage: false, cc: true }],
  ['other', 'Other (all features)', 'Every feature on; switch off what is not needed in Master access', { jobflow: false }],
];
export const featuresFor = type => ({ ...((BUSINESS_TYPES.find(b => b[0] === type) || BUSINESS_TYPES[BUSINESS_TYPES.length - 1])[3]) });

/** is feature k on for the open company (or for the given settings)? */
export function featureOn(k, s) {
  const ss = s || (S.co ? st() : {}), f = ss.features;
  if (k === 'delivery' && ss.deliveryOn != null) return !!ss.deliveryOn;   // company Settings → "Delivery orders" switch
  if (DEFAULT_OFF.has(k)) return !!(f && f[k] === true);
  return !f || f[k] !== false;
}
/** the feature a page belongs to: a = first part of the path after /r/<key>/, b = second part */
export function featureOfPath(a, b) {
  const p = [a, b].filter(Boolean).join('/');
  for (const [k, , paths] of FEATURES) for (const x of paths) {
    if (x === p || x === a || (x.startsWith('*/') && b === x.slice(2)) || (x.includes('/') && p.startsWith(x))) return k;
  }
  return null;
}
export const featureOfHref = href => { const parts = String(href || '').split('?')[0].replace(/^\/+/, '').split('/'); return featureOfPath(parts[0], parts[1]); };

const ACC_NAMES = { sales: 'Sales invoices', quotation: 'Quotations', receipt: 'Receipts', purchase: 'Purchase bills', lpo: 'LPO', payment: 'Payments', journal: 'Journals', contra: 'Contra', party: 'Customers and suppliers', item: 'Items' };
function accLabel(k) { const rest = k.slice(4); if (rest.startsWith('p:')) return label(rest); const [x, nw] = rest.split(':'); return (nw ? 'New: ' : '') + (ACC_NAMES[x] || x); }
/** a locked page, with a request button for company logins */
export function renderLocked(main, k) {
  if (k.startsWith('acc:')) { main.innerHTML = `<div class="pagehead"><div class="grow"><h1>🔒 ${esc(label(k))}</h1><p>Not allowed for your login.</p></div></div>
    <div class="panel" style="padding:16px"><p>Your login is not allowed to ${k.endsWith(':new') ? 'make new entries here' : 'open this page'}. Ask your administrator if you need it.</p></div>`; return; }
  const req = (st().featureRequests || {})[k];
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>🔒 ${esc(label(k))}</h1><p>This feature is not enabled for this company.</p></div></div>
    <div class="panel" style="padding:16px"><p>${esc(label(k))} is not enabled for this company. Ask your administrator if you need it.</p>
    ${req ? `<div class="note">Requested on ${esc(new Date(req.at).toLocaleDateString('en-GB'))} by ${esc(req.by)}. It will be reviewed.</div>`
      : `<button class="btn primary" id="freq">Request access</button>`}</div>`;
  const b = $('#freq', main); if (b) b.onclick = async () => {
    b.disabled = true;
    try { await saveSettings({ ...st(), featureRequests: { ...(st().featureRequests || {}), [k]: { at: new Date().toISOString(), by: S.user.email } } }); toast('Request sent'); renderLocked(main, k); }
    catch (e) { toast(errMsg(e), true); b.disabled = false; }
  };
}

/** the firm's page: every company in rows, every feature in columns */
export async function renderFeatureMatrix(main) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Feature access</h1><p>Tick the features each company may use. Unticked features disappear from that company's menu.</p></div></div><p class="muted">Loading companies…</p>`;
  const { data, error } = await sb.from('docs').select('register_key,id,version,data').eq('path', 'registry');
  if (error) { main.querySelector('p.muted').outerHTML = `<div class="note warn">${esc(errMsg(error))}</div>`; return; }
  const name = r => (S.regs.find(x => x.key === r.register_key) || {}).name || r.data.companyName || r.register_key;
  const rows = (data || []).filter(r => S.regs.some(x => x.key === r.register_key)).sort((a, b) => String(name(a)).localeCompare(String(name(b))));
  const reqs = rows.flatMap(r => Object.entries(r.data.featureRequests || {}).map(([k, v]) => ({ r, k, v })));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Feature access</h1><p>Tick the features each company may use. Unticked features disappear from that company's menu and its pages show “not enabled”.</p></div>
    <div class="row"><button class="btn primary" id="fsave">Save changes</button></div></div>
    ${reqs.length ? `<h2>Requests waiting for approval (${reqs.length})</h2><div class="tablewrap"><table><thead><tr><th>Company</th><th>Feature</th><th>Requested</th><th></th></tr></thead><tbody>
      ${reqs.map(({ r, k, v }, i) => `<tr><td>${esc(name(r))}</td><td>${esc(label(k))}</td><td class="small">${esc(new Date(v.at).toLocaleDateString('en-GB'))} by ${esc(v.by || '')}</td>
        <td class="nowrap"><button class="btn sm primary" data-ok="${i}">Approve</button> <button class="btn sm danger" data-no="${i}">Refuse</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="tablewrap"><table class="fmx"><thead><tr><th>Company</th>${FEATURES.map(([k, l]) => `<th style="text-align:center;min-width:86px"><span class="small">${esc(l)}</span><br><input type="checkbox" data-col="${k}" title="Tick or untick for every company" aria-label="${esc(l)} for every company"></th>`).join('')}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-ri="${i}"><td><b>${esc(name(r))}</b><br><span class="small muted">/r/${esc(r.register_key)}</span></td>${FEATURES.map(([k]) => {
      const on = featureOn(k, r.data), want = !!(r.data.featureRequests || {})[k];
      return `<td style="text-align:center;${want ? 'background:#FFF4D6' : ''}"><input type="checkbox" data-k="${k}" ${on ? 'checked' : ''} aria-label="${esc(label(k))} for ${esc(name(r))}">${want ? '<br><span class="small" title="Requested">⏳</span>' : ''}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">A company that was never changed here has every feature. Firm staff see the same menu as the company, so untick only what the company should not use. ⏳ = the company asked for it.</p>`;
  $$('[data-col]', main).forEach(c => c.onchange = () => { $$(`input[data-k="${c.dataset.col}"]`, main).forEach(x => { x.checked = c.checked; }); });
  const write = async (r, features, requests) => {
    const data = { ...r.data, features: { ...(r.data.features || {}), ...features } }; if (requests) data.featureRequests = requests;   // keep the page-by-page switches
    const { data: out, error: e } = await sb.from('docs').update({ data }).eq('register_key', r.register_key).eq('path', 'registry').eq('id', r.id).eq('version', r.version).select('data,version');
    if (e) throw e; if (!out || !out.length) throw new Error(`${name(r)} was changed by someone else. Reload this page and try again.`);
    r.data = out[0].data; r.version = out[0].version;
    if (S.co && S.co.key === r.register_key) { S.co.settings = out[0].data; S.co.settingsVersion = out[0].version; }
  };
  const fromRow = (tr) => Object.fromEntries($$('input[data-k]', tr).map(x => [x.dataset.k, x.checked]));
  $('#fsave', main).onclick = async e => {
    const b = e.target; b.disabled = true; let n = 0;
    try {
      for (const tr of $$('tr[data-ri]', main)) {
        const r = rows[+tr.dataset.ri], f = fromRow(tr), cur = Object.fromEntries(FEATURES.map(([k]) => [k, featureOn(k, r.data)]));
        if (FEATURES.every(([k]) => cur[k] === f[k])) continue;
        const rq = { ...(r.data.featureRequests || {}) }; for (const k of Object.keys(rq)) if (f[k]) delete rq[k];
        await write(r, f, rq); n++;
      }
      toast(n ? `Saved for ${n} compan${n === 1 ? 'y' : 'ies'}` : 'Nothing changed'); renderFeatureMatrix(main);
    } catch (er) { toast(errMsg(er), true); b.disabled = false; }
  };
  const decide = async (i, ok) => {
    const { r, k } = reqs[i], f = Object.fromEntries(FEATURES.map(([x]) => [x, featureOn(x, r.data)])); if (ok) f[k] = true;
    const rq = { ...(r.data.featureRequests || {}) }; delete rq[k];
    try { await write(r, f, rq); toast(ok ? `${label(k)} enabled for ${name(r)}` : 'Request refused'); renderFeatureMatrix(main); } catch (er) { toast(errMsg(er), true); }
  };
  $$('[data-ok]', main).forEach(b => b.onclick = () => decide(+b.dataset.ok, true));
  $$('[data-no]', main).forEach(b => b.onclick = () => decide(+b.dataset.no, false));
}


/** Master access: one company at a time, every page and feature with a tick box. Firm logins only. */
export async function renderMasterAccess(main, query) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Master access</h1><p>Loading companies…</p></div></div>`;
  const { data, error } = await sb.from('docs').select('register_key,id,version,data').eq('path', 'registry');
  if (error) { main.innerHTML = `<div class="note warn">${esc(errMsg(error))}</div>`; return; }
  const name = r => (S.regs.find(x => x.key === r.register_key) || {}).name || r.data.companyName || r.register_key;
  const rows = (data || []).filter(r => S.regs.some(x => x.key === r.register_key)).sort((a, b) => String(name(a)).localeCompare(String(name(b))));
  if (!rows.length) { main.innerHTML = '<div class="note warn">No companies.</div>'; return; }
  let cur = rows.find(r => r.register_key === query.get('co')) || rows[0];
  const allKeys = [...PAGES.flatMap(([, l]) => l.map(([p]) => 'p:' + p)), ...FEATURES.map(f => f[0])];
  const draw = () => {
    const s = cur.data, on = k => featureOn(k, s), cnt = allKeys.filter(on).length;
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Master access</h1><p>Tick what <b>${esc(name(cur))}</b> may use. Unticked pages disappear from its menu and show “not enabled”.</p></div>
      <div class="row"><a class="btn" data-link href="/features">All companies table</a><button class="btn primary" id="masave">Save access</button></div></div>
      <div class="row noprint" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
        <label class="f">Company<select id="maco">${rows.map(r => `<option value="${esc(r.register_key)}" ${r === cur ? 'selected' : ''}>${esc(name(r))}</option>`).join('')}</select></label>
        <label class="f">Copy access from<select id="macopy"><option value="">Choose a company…</option>${rows.filter(r => r !== cur).map(r => `<option value="${esc(r.register_key)}">${esc(name(r))}</option>`).join('')}</select></label>
        <label class="f">Business type<select id="mabt"><option value="">Choose…</option>${BUSINESS_TYPES.map(([k, l]) => `<option value="${k}" ${cur.data.businessType === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <button class="btn" id="mabtgo" title="Tick the features that suit this business type">Apply type</button>
        <button class="btn" id="maall">Tick everything</button><button class="btn" id="manone">Untick everything</button>
        <span class="small muted" id="macnt">${cnt} of ${allKeys.length} ticked</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">
      ${PAGES.map(([g, list]) => `<div class="panel" style="padding:10px 12px"><label class="check" style="font-weight:700;margin-bottom:6px"><input type="checkbox" data-grp="${esc(g)}"> ${esc(g)}</label>
        ${list.map(([p, l]) => `<label class="check" style="display:block;margin:3px 0 3px 18px"><input type="checkbox" data-k="p:${esc(p)}" data-g="${esc(g)}" ${on('p:' + p) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`).join('')}
      <div class="panel" style="padding:10px 12px"><label class="check" style="font-weight:700;margin-bottom:6px"><input type="checkbox" data-grp="Special"> Special features</label>
        ${FEATURES.map(([k, l]) => `<label class="check" style="display:block;margin:3px 0 3px 18px"><input type="checkbox" data-k="${esc(k)}" data-g="Special" ${on(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>
      <p class="small muted">A special feature switches off all its pages at once (for example POS also hides DSR and van sales). Firm staff see the same menu as the company, except the Admin pages (Settings, Backups, Import, Export to Tally, Documents, Approvals), which firm staff always keep. Changes apply the next time the company's pages are opened.</p>`;
    const sync = () => { $$('[data-grp]', main).forEach(gb => { const items = $$(`[data-g="${gb.dataset.grp}"]`, main), n = items.filter(i => i.checked).length; gb.checked = n === items.length; gb.indeterminate = n > 0 && n < items.length; });
      $('#macnt', main).textContent = `${$$('[data-k]', main).filter(i => i.checked).length} of ${allKeys.length} ticked`; };
    sync();
    $$('[data-grp]', main).forEach(gb => gb.onchange = () => { $$(`[data-g="${gb.dataset.grp}"]`, main).forEach(i => { i.checked = gb.checked; }); sync(); });
    $$('[data-k]', main).forEach(i => i.onchange = sync);
    $('#maall', main).onclick = () => { $$('[data-k]', main).forEach(i => { i.checked = true; }); sync(); };
    $('#mabtgo', main).onclick = () => { const t = $('#mabt', main).value; if (!t) return toast('Choose the business type.', true);
      const f = featuresFor(t); $$('[data-k]', main).forEach(i => { const k = i.dataset.k; i.checked = k in f ? !!f[k] : !DEFAULT_OFF.has(k); }); cur.data.businessType = t; sync();
      toast('Ticked for this business type. Check and press Save access.'); };
    $('#manone', main).onclick = () => { $$('[data-k]', main).forEach(i => { i.checked = false; }); sync(); };
    $('#maco', main).onchange = e => { cur = rows.find(r => r.register_key === e.target.value) || cur; history.replaceState(null, '', `/master-access?co=${encodeURIComponent(cur.register_key)}`); draw(); };
    $('#macopy', main).onchange = e => { const src = rows.find(r => r.register_key === e.target.value); if (!src) return; $$('[data-k]', main).forEach(i => { i.checked = featureOn(i.dataset.k, src.data); }); sync(); toast(`Copied from ${name(src)}. Press Save access.`); };
    $('#masave', main).onclick = async e => {
      const b = e.target; b.disabled = true;
      const features = Object.fromEntries($$('[data-k]', main).map(i => [i.dataset.k, i.checked]));
      const rq = { ...(cur.data.featureRequests || {}) }; for (const k of Object.keys(rq)) if (features[k]) delete rq[k];
      try {
        const nd = { ...cur.data, features, featureRequests: rq, businessType: $('#mabt', main).value || cur.data.businessType || '' };
        const { data: out, error: er } = await sb.from('docs').update({ data: nd }).eq('register_key', cur.register_key).eq('path', 'registry').eq('id', cur.id).eq('version', cur.version).select('data,version');
        if (er) throw er; if (!out || !out.length) throw new Error('This company was changed by someone else. Reload the page and try again.');
        cur.data = out[0].data; cur.version = out[0].version;
        if (S.co && S.co.key === cur.register_key) { S.co.settings = out[0].data; S.co.settingsVersion = out[0].version; }
        toast(`Access saved for ${name(cur)}`); draw();
      } catch (er) { toast(errMsg(er), true); b.disabled = false; }
    };
  };
  draw();
}
