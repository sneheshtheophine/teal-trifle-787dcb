// Cash books for "Receipts and payments only" logins. In Settings, a full-company login chooses for each
// cash or bank account: Not shown / Shown, no PIN / Shown, PIN needed. The database enforces all of it
// (supabase-setup/4_cashbook_settings.sql): only receipts-and-payments logins can open these cash books,
// PINs are checked there, and 5 wrong PINs lock the cash book. The Receipts & Payments report of the shown
// accounts has the same three choices and its own PIN (supabase-setup/7_receipts_payments_report_pin.sql).
import { S, sb, CFG, E, $, $$, esc, fmt, fmtz, fdate, drcr, ctx, st, saveSettings, toast, modal, confirmBox, errMsg } from './core.js';
import { periodBar, bindPeriod, inPeriod, base, go } from './ui.js';

// Companies with PIN report links. The database enforces the same list (ezb_pin_allowed in
// supabase-setup/2_cash_bank_pin_reports.sql); this copy only decides which menus show the page.
export const PIN_COMPANIES = ['alnajah'];
export const pinOn = key => PIN_COMPANIES.includes(key);
const NEED_SQL = 'Run supabase-setup/4_cashbook_settings.sql in Supabase first.';
const NEED_SQL7 = 'Optional: a second Receipts & Payments report, limited to the cash books shown above and checked by the database, needs supabase-setup/7_receipts_payments_report_pin.sql run in Supabase → SQL Editor. The full report and its PIN (in the panel “Receipts & Payments report PIN” on this page) work without it.';
const RP_NAME = 'Receipts & Payments';
const sqlMissing = e => /ezb_(pin|cashbook|cashreport)_|function .* does not exist|schema cache/i.test((e && e.message) || '');
const when = iso => { try { return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (_) { return iso; } };

/** Copy text; falls back to selecting an input when the clipboard API is blocked. */
export async function copyText(text, input) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); return; } catch (_) { /* fall back */ }
  if (input) { input.focus(); input.select(); try { if (document.execCommand('copy')) { toast('Link copied'); return; } } catch (_) { /* ignore */ } }
  toast('Copy did not work here. Select the link and copy it by hand.', true);
}

/* ================= old shared links (/p/...) ================= */
export function renderPinPage(app) {
  document.title = 'Basix';
  app.innerHTML = `<div class="login"><div class="login-card"><span class="wordmark lg">Basi<b>x</b></span>
    <p class="lead">This link no longer works. Cash books now open inside your Basix login: sign in, then choose <b>Cash books</b> in the menu.</p>
    <a class="btn primary" href="/">Sign in</a><p class="login-foot">Basix</p></div></div>`;
}

/* ================= cash books inside the receipts-and-payments login ================= */
const sessKey = t => `ezb.pin.${t}`;
const getSess = t => { try { const s = JSON.parse(localStorage.getItem(sessKey(t)) || 'null'); return s && Date.parse(s.exp) > Date.now() ? s : null; } catch (_) { return null; } };
const setSess = (t, s) => { try { localStorage.setItem(sessKey(t), JSON.stringify(s)); } catch (_) { /* ignore */ } };
const dropSess = t => { try { localStorage.removeItem(sessKey(t)); } catch (_) { /* ignore */ } };
/** forget every opened cash book on this device (used at sign-out) */
export function forgetPinSessions() { try { Object.keys(localStorage).filter(k => k.startsWith('ezb.pin.')).forEach(k => localStorage.removeItem(k)); } catch (_) { /* ignore */ } }
let lockTimer = null, books = null;   // books: token -> {ledger, pin}

async function loadBooks() {
  const { data, error } = await sb.rpc('ezb_pin_accounts', { k: S.co.key });
  if (error) throw error;
  const list = data || [];
  books = Object.fromEntries(list.map(x => [x.token, x]));
  return list;
}

export async function renderCashBooks(main) {
  document.title = 'Cash books | Basix';
  main.innerHTML = '<h1>Cash books</h1><p class="muted">Loading…</p>';
  let list;
  try { list = await loadBooks(); } catch (e) { main.innerHTML = `<h1>Cash books</h1><div class="note err">${esc(sqlMissing(e) ? NEED_SQL : errMsg(e))}</div>`; return; }
  const pin = !!rpPin(st());
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Cash books</h1><p>${esc(S.co.reg ? S.co.reg.name : '')}</p></div></div>
    <p class="muted">View only. Cash books and reports marked “PIN needed” ask for their own 4-digit PIN.</p>
    <div class="tablewrap"><table><thead><tr><th>Account</th><th></th></tr></thead><tbody>
    <tr class="click" data-href="${base()}/receipts-payments"><td><b>${RP_NAME}</b> (all accounts)<div class="small muted">Receipts and payments of every cash, bank and credit card account, with each account’s balance</div></td>
      <td class="n">${!pin ? '<span class="badge green">No PIN</span>' : rpOpen() ? '<span class="badge green">Open</span>' : '<span class="badge amber">PIN needed</span>'}</td></tr>
    ${list.map(x => `<tr class="click" data-href="${base()}/cashbook/${encodeURIComponent(x.token)}"><td><b>${esc(x.ledger)}</b>${x.kind === 'report' ? '<div class="small muted">All receipts and payments of the shared cash books, with each account’s balance</div>' : ''}</td>
      <td class="n">${!x.pin ? '<span class="badge green">No PIN</span>' : getSess(x.token) ? '<span class="badge green">Open</span>' : '<span class="badge amber">PIN needed</span>'}</td></tr>`).join('')
      || '<tr><td colspan="2" class="muted">No cash books are shared with this login yet. Ask the office to switch them on in Settings.</td></tr>'}</tbody></table></div>`;
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
}

export async function renderCashBook(main, token) {
  document.title = 'Cash book | Basix';
  token = decodeURIComponent(token || '').replace(/[^A-Za-z0-9_-]/g, '');
  main.innerHTML = '<p class="muted">Opening cash book…</p>';
  try {
    if (!books || !books[token]) await loadBooks();
    const info = books[token];
    if (!info) { main.innerHTML = `<h1>Cash book</h1><div class="note warn">This cash book is not shared with your login any more.</div><a class="btn" data-link href="${base()}/cashbook">Back to cash books</a>`; return; }
    const s = getSess(token);
    if (s) {
      const { data, error } = await sb.rpc('ezb_pin_report', { p_token: token, p_session: s.session });
      if (error) throw error;
      if (data && data.ok) return showReport(main, token, data.report, data.expires_at);
      dropSess(token);
    }
    if (!info.pin) {   // "Shown, no PIN": open straight away
      const { data, error } = await sb.rpc('ezb_pin_open', { p_token: token, p_pin: '' });
      if (error) throw error;
      if (data && data.ok) { setSess(token, { session: data.session, exp: data.expires_at }); return showReport(main, token, data.report, data.expires_at); }
      books = null; return renderCashBook(main, token);      // the office just changed it: reload the list
    }
    pinForm(main, token, s ? 'Your access has ended. Enter the PIN again.' : '', 'warn');
  } catch (e) { main.innerHTML = `<h1>Cash book</h1><div class="note err">${esc(sqlMissing(e) ? NEED_SQL : errMsg(e))}</div>`; }
}

function pinForm(main, token, msg = '', cls = 'err') {
  clearTimeout(lockTimer);
  const name = (books && books[token] && books[token].ledger) || 'Cash book';
  document.title = `${name} | Basix`;
  const what = books && books[token] && books[token].kind === 'report' ? 'report' : 'cash book';
  main.innerHTML = `<h1>${esc(name)}</h1><p class="muted">This ${what} is protected. Enter its 4-digit PIN.</p>
    <form class="panel" id="pinf" autocomplete="off" style="max-width:420px">
      <label class="f">PIN<input id="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autofocus autocomplete="one-time-code" style="font-size:24px;letter-spacing:10px;max-width:160px"></label><br>
      <div class="row"><button class="btn primary" type="submit">Open ${what}</button><a class="btn" data-link href="${base()}/cashbook">Back to cash books</a></div>
      <div id="pmsg">${msg ? `<div class="note ${cls}" style="margin-top:14px">${msg}</div>` : ''}</div>
      <p class="small muted" style="margin-bottom:0">View only. 5 wrong PINs lock this ${what} for a while.</p></form>`;
  const pin = $('#pin', main), say = (t, c = 'err') => { $('#pmsg', main).innerHTML = `<div class="note ${c}" style="margin-top:14px">${t}</div>`; };
  pin.oninput = () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); };
  $('#pinf', main).onsubmit = async e => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin.value)) return say('The PIN is 4 digits.', 'warn');
    const b = $('#pinf button[type=submit]', main); b.disabled = true; b.textContent = 'Checking…';
    try {
      const { data, error } = await sb.rpc('ezb_pin_open', { p_token: token, p_pin: pin.value });
      if (error) throw error;
      if (data && data.ok) { setSess(token, { session: data.session, exp: data.expires_at }); return showReport(main, token, data.report, data.expires_at); }
      pin.value = ''; pin.focus();
      const code = data && data.code;
      if (code === 'invalid') say(`This ${what} is not shared with your login any more.`);
      else if (code === 'locked') say(`Too many wrong PINs. This ${what} is locked until <b>${esc(when(data.locked_until))}</b>.`);
      else say(`Wrong PIN. ${data && data.tries_left != null ? `${data.tries_left} ${data.tries_left === 1 ? 'try' : 'tries'} left before it locks.` : ''}`);
    } catch (err) { say(esc(errMsg(err))); }
    finally { b.disabled = false; b.textContent = `Open ${what}`; }
  };
}

function showReport(main, token, rep, expires) {
  rep = rep || { rows: [] };
  document.title = `${rep.ledger} | Basix`;
  clearTimeout(lockTimer);
  const needsPin = !!(books && books[token] && books[token].pin);
  const relock = (m, c) => { dropSess(token); pinForm(main, token, m, c); };
  const ms = Date.parse(expires) - Date.now();
  if (ms > 0 && needsPin) lockTimer = setTimeout(() => { if (main.isConnected && $('#lk', main)) relock('Your access has ended. Enter the PIN again.', 'warn'); }, Math.min(ms, 2147483000));
  if (rep.kind === 'report') return showRp(main, token, rep, expires, needsPin, relock);
  const draw = () => {
    const P = S.period, rows = (rep.rows || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    let open = E.num(rep.opening);
    for (const r of rows) if (P.from && (r.date || '') < P.from) open += E.num(r.amount);
    open = E.r2(open);
    const shown = rows.filter(r => inPeriod(r.date, P));
    let run = open, tin = 0, tout = 0;
    const body = shown.map(r => {
      const a = E.r2(E.num(r.amount)); run = E.r2(run + a); if (a > 0) tin += a; else tout -= a;
      const T = E.TYPES[r.type];
      return `<tr><td>${fdate(r.date)}</td><td>${esc(r.number || '')}</td><td>${esc(T ? T.label : r.type)}</td>
        <td class="wrap">${esc(r.party || '')}${r.description ? `<div class="small muted">${esc(r.description)}</div>` : ''}</td>
        <td class="n">${a > 0 ? fmt(a) : ''}</td><td class="n">${a < 0 ? fmt(-a) : ''}</td><td class="n ${run < 0 ? 'neg' : ''}">${fmt(run)}</td></tr>`;
    }).join('');
    const per = `${P.from ? fdate(P.from) : 'the start'} to ${P.to ? fdate(P.to) : 'today'}`;
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(rep.ledger)}</h1><p>${esc(rep.company || '')} | Cash book for ${per}</p></div>
      <div class="row"><a class="btn" data-link href="${base()}/cashbook">All cash books</a><button class="btn" id="pr">Print</button><button class="btn" id="rf">Refresh</button>${needsPin ? '<button class="btn" id="lk">Lock</button>' : ''}</div></div>
      <div class="note noprint">View only.${needsPin ? ` This cash book stays open on this device until <b>${esc(when(expires))}</b>, or until you press Lock or sign out.` : ''}</div>
      ${periodBar()}
      <div class="figs"><div class="fig"><div class="v">${fmt(open)}</div><div class="l">Opening balance</div></div>
        <div class="fig"><div class="v">${fmt(E.r2(tin))}</div><div class="l">Money in</div></div>
        <div class="fig"><div class="v">${fmt(E.r2(tout))}</div><div class="l">Money out</div></div>
        <div class="fig"><div class="v ${run < 0 ? 'neg' : ''}">${fmt(run)}</div><div class="l">Closing balance</div></div></div>
      <div class="tablewrap"><table><thead><tr><th>Date</th><th>No.</th><th>Type</th><th>Particulars</th><th class="n">Money in</th><th class="n">Money out</th><th class="n">Balance</th></tr></thead>
      <tbody><tr class="grp"><td colspan="6">Opening balance</td><td class="n ${open < 0 ? 'neg' : ''}">${fmt(open)}</td></tr>${body || '<tr><td colspan="7" class="muted">No entries in these dates.</td></tr>'}</tbody>
      <tfoot><tr><td colspan="4">${shown.length} ${shown.length === 1 ? 'entry' : 'entries'}</td><td class="n">${fmt(E.r2(tin))}</td><td class="n">${fmt(E.r2(tout))}</td><td class="n ${run < 0 ? 'neg' : ''}">${fmt(run)}</td></tr></tfoot></table></div>
      <p class="printfoot">Printed ${esc(new Date().toLocaleString('en-GB'))} from Basix</p>`;
    bindPeriod(main, draw);
    $('#pr', main).onclick = () => window.print();
    $('#rf', main).onclick = () => { books = null; renderCashBook(main, token); };
    const lk = $('#lk', main); if (lk) lk.onclick = () => relock('Locked. Enter the PIN to open the cash book again.', '');
  };
  draw();
}

/* ================= Receipts & Payments report of the shared accounts ================= */
let rpPick = '';   // chosen account; '' = all shared accounts
function showRp(main, token, rep, expires, needsPin, relock) {
  const accs = rep.accounts || [], opens = rep.openings || {}, k = E.keyOf;
  if (!accs.some(n => n === rpPick)) rpPick = '';
  const draw = () => {
    const P = S.period, one = !!rpPick, keys = new Set((one ? [rpPick] : accs).map(k));
    const rows = (rep.rows || []).filter(r => keys.has(k(r.ledger))).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    let open = 0;
    for (const [n, v] of Object.entries(opens)) if (keys.has(k(n))) open += E.num(v);
    // one entry touching two of the chosen accounts (cash deposited in bank, card paid from bank) nets to its real effect
    const docs = new Map();
    for (const r of rows) {
      if (P.to && (r.date || '') > P.to) continue;
      if (P.from && (r.date || '') < P.from) { open += E.num(r.amount); continue; }
      const id = r.id || `${r.type}|${r.date}|${r.number}`, d = docs.get(id) || { ...r, amount: 0, accounts: [] };
      d.amount = E.r2(d.amount + E.num(r.amount)); if (!d.accounts.includes(r.ledger)) d.accounts.push(r.ledger);
      docs.set(id, d);
    }
    open = E.r2(open);
    const list = [...docs.values()].filter(d => Math.abs(d.amount) >= 0.005);
    const ins = list.filter(d => d.amount > 0), outs = list.filter(d => d.amount < 0);
    const tr = E.r2(ins.reduce((s, d) => s + d.amount, 0)), tp = E.r2(-outs.reduce((s, d) => s + d.amount, 0)), close = E.r2(open + tr - tp);
    const per = `${P.from ? fdate(P.from) : 'the start'} to ${P.to ? fdate(P.to) : 'today'}`;
    let accTable = '';
    if (!one && accs.length) {
      const b = Object.fromEntries(accs.map(n => [k(n), { open: 0, dr: 0, cr: 0 }]));
      for (const [n, v] of Object.entries(opens)) if (b[k(n)]) b[k(n)].open += E.num(v);
      for (const r of rows) {
        const x = b[k(r.ledger)], a = E.num(r.amount);
        if (P.to && (r.date || '') > P.to) continue;
        if (P.from && (r.date || '') < P.from) x.open += a; else if (a > 0) x.dr += a; else x.cr -= a;
      }
      accTable = `<div class="tablewrap" style="margin-bottom:18px"><table><thead><tr><th>Account</th><th class="n">Opening</th><th class="n">Receipts</th><th class="n">Payments</th><th class="n">Closing</th></tr></thead><tbody>
        ${accs.map(n => { const x = b[k(n)], c = E.r2(x.open + x.dr - x.cr); return `<tr class="click" data-acc="${esc(n)}"><td>${esc(n)}</td><td class="n ${x.open < 0 ? 'neg' : ''}">${fmt(E.r2(x.open))}</td><td class="n">${fmt(E.r2(x.dr))}</td><td class="n">${fmt(E.r2(x.cr))}</td><td class="n ${c < 0 ? 'neg' : ''}">${fmt(c)}</td></tr>`; }).join('')}
        </tbody></table></div><p class="muted small">Account receipts and payments include transfers between these accounts. The combined report below leaves those transfers out. Click an account to see only its receipts, payments and balance.</p>`;
    }
    // two-sided account: the opening and closing balances sit on whichever side keeps both totals equal
    const oDr = open > 0 ? open : 0, oCr = open < 0 ? -open : 0, cDr = close > 0 ? close : 0, cCr = close < 0 ? -close : 0, span = one ? 2 : 3;
    const head = t => `<div class="tablewrap"><table><thead><tr><th>Date</th><th>${t}</th>${one ? '' : '<th>Account</th>'}<th class="n">Amount</th></tr></thead><tbody>`;
    const line = d => { const T = E.TYPES[d.type]; return `<tr><td class="nowrap">${fdate(d.date)}</td><td class="wrap">${esc(d.party || '')}<br><span class="muted small">${esc(T ? T.label : d.type)} ${esc(d.number || '')}${d.description ? ` · ${esc(d.description)}` : ''}</span></td>${one ? '' : `<td class="wrap small">${esc(d.accounts.join(', '))}</td>`}<td class="n">${fmt(Math.abs(d.amount))}</td></tr>`; };
    const bline = (l, v) => v ? `<tr><td></td><td><b>${l}</b></td>${one ? '' : '<td></td>'}<td class="n"><b>${fmt(v)}</b></td></tr>` : '';
    const empty = t => `<tr><td colspan="${span + 1}" class="muted">No ${t} in these dates.</td></tr>`;
    const opt = n => `<option value="${esc(n)}" ${n === rpPick ? 'selected' : ''}>${esc(n)}</option>`;
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${RP_NAME}</h1><p>${esc(rep.company || '')} | ${esc(one ? rpPick : 'All shared accounts')} | ${per}</p></div>
      <div class="row"><a class="btn" data-link href="${base()}/cashbook">All cash books</a><button class="btn" id="pr">Print</button><button class="btn" id="rf">Refresh</button>${needsPin ? '<button class="btn" id="lk">Lock</button>' : ''}</div></div>
      <div class="note noprint">View only.${needsPin ? ` This report stays open on this device until <b>${esc(when(expires))}</b>, or until you press Lock or sign out.` : ''}${rep.left_out ? ` ${rep.left_out} PIN-protected ${rep.left_out === 1 ? 'account is' : 'accounts are'} not included. Open ${rep.left_out === 1 ? 'it' : 'them'} from Cash books.` : ''}</div>
      ${periodBar()}
      <div class="row noprint" style="margin-bottom:12px"><label for="rpacc" class="muted">Account</label><select id="rpacc" style="max-width:380px"><option value="">All shared accounts</option>${accs.map(opt).join('')}</select></div>
      <div class="figs"><div class="fig"><div class="v ${open < 0 ? 'neg' : ''}">${fmt(open)}</div><div class="l">Opening balance</div></div>
        <div class="fig"><div class="v">${fmt(tr)}</div><div class="l">${ins.length} receipts</div></div>
        <div class="fig"><div class="v">${fmt(tp)}</div><div class="l">${outs.length} payments</div></div>
        <div class="fig"><div class="v ruled ${close < 0 ? 'neg' : ''}">${fmt(close)}</div><div class="l">Closing balance</div></div></div>
      ${accTable}
      ${accs.length ? `<div class="rp2"><div><h3>Receipts</h3>${head('Received from')}${bline('Opening balance', oDr)}${ins.map(line).join('') || empty('receipts')}${bline('Closing balance (overdrawn / card due)', cCr)}
        </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(E.r2(oDr + tr + cCr))}</td></tr></tfoot></table></div></div>
        <div><h3>Payments</h3>${head('Paid to')}${bline('Opening balance (overdrawn / card due)', oCr)}${outs.map(line).join('') || empty('payments')}${bline('Closing balance', cDr)}
        </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(E.r2(oCr + tp + cDr))}</td></tr></tfoot></table></div></div></div>`
        : '<div class="note warn">No cash, bank or card accounts are shared with this report. Ask the office to show them in Settings.</div>'}
      <p class="printfoot">Printed ${esc(new Date().toLocaleString('en-GB'))} from Basix</p>`;
    bindPeriod(main, draw);
    $('#rpacc', main).onchange = e => { rpPick = e.target.value; draw(); };
    $$('tr[data-acc]', main).forEach(tr => tr.onclick = () => { rpPick = tr.dataset.acc; draw(); window.scrollTo(0, 0); });
    $('#pr', main).onclick = () => window.print();
    $('#rf', main).onclick = () => { books = null; renderCashBook(main, token); };
    const lk = $('#lk', main); if (lk) lk.onclick = () => relock('Locked. Enter the PIN to open the report again.', '');
  };
  draw();
}

/* ================= Settings panel (full-company logins and employees) ================= */
const MODES = [['off', 'Not shown'], ['open', 'Shown, no PIN'], ['pin', 'Shown, PIN needed']];
export async function cashBookSettings(main) {
  const box = document.createElement('div'); box.className = 'panel'; box.id = 'cashbooks';
  main.appendChild(box);
  box.innerHTML = '<h2>Cash books for the receipts and payments login</h2><p class="muted">Loading…</p>';
  const { data, error } = await sb.rpc('ezb_cashbook_settings', { k: S.co.key });
  if (error) { box.innerHTML = `<h2>Cash books for the receipts and payments login</h2><div class="note err">${esc(sqlMissing(error) ? NEED_SQL : errMsg(error))}</div>`; return; }
  if (!data.allowed) { box.remove(); return; }
  const acc = data.accounts || [];
  box.innerHTML = `<h2>Cash books for the receipts and payments login</h2>
    <p class="small muted">Choose, for each cash or bank account, whether the <b>Receipts and payments only</b> login can see its cash book, and whether it needs a PIN. This login (full company) never needs a PIN.</p>
    <div class="tablewrap"><table><thead><tr><th>Account</th><th>Receipts and payments login</th><th>PIN</th><th></th></tr></thead><tbody>
    ${acc.map((a, i) => `<tr data-i="${i}"><td><b>${esc(a.ledger)}</b>${a.locked_until ? `<div><span class="badge red">Locked until ${esc(when(a.locked_until))}</span></div>` : ''}${a.last_opened_at ? `<div class="small muted">Last opened ${esc(when(a.last_opened_at))}</div>` : ''}</td>
      <td><select data-mode aria-label="Cash book choice for ${esc(a.ledger)}">${MODES.map(([v, l]) => `<option value="${v}" ${a.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input data-pin type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" style="max-width:120px;letter-spacing:6px" placeholder="${a.mode === 'pin' ? '••••' : '4 digits'}" aria-label="PIN for ${esc(a.ledger)}" ${a.mode === 'pin' ? '' : 'disabled'}>
        <div class="small muted" data-pinhint>${a.mode === 'pin' ? `PIN set ${fdate((a.pin_changed_at || '').slice(0, 10))}. Type a new one to change it.` : ''}</div></td>
      <td><button type="button" class="btn sm primary" data-save>Save</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">This company has no cash or bank accounts yet.</td></tr>'}
    </tbody></table></div>
    <h3 style="margin-top:18px">${RP_NAME} report</h3>
    <p class="small muted">All receipts on one side and all payments on the other, for the accounts shown above, with each account’s balance. With <b>Shown, PIN needed</b> it covers every shown account. With <b>Shown, no PIN</b> it leaves out the accounts that need a PIN.</p>
    ${data.report ? (r => `<div class="tablewrap"><table><thead><tr><th>Report</th><th>Receipts and payments login</th><th>PIN</th><th></th></tr></thead><tbody>
      <tr data-rp><td><b>${RP_NAME}</b>${r.locked_until ? `<div><span class="badge red">Locked until ${esc(when(r.locked_until))}</span></div>` : ''}${r.last_opened_at ? `<div class="small muted">Last opened ${esc(when(r.last_opened_at))}</div>` : ''}</td>
      <td><select data-mode aria-label="Choice for the ${RP_NAME} report">${MODES.map(([v, l]) => `<option value="${v}" ${r.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input data-pin type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" style="max-width:120px;letter-spacing:6px" placeholder="${r.mode === 'pin' ? '••••' : '4 digits'}" aria-label="PIN for the ${RP_NAME} report" ${r.mode === 'pin' ? '' : 'disabled'}>
        <div class="small muted">${r.mode === 'pin' ? `PIN set ${fdate((r.pin_changed_at || '').slice(0, 10))}. Type a new one to change it.` : ''}</div></td>
      <td><button type="button" class="btn sm primary" data-save>Save</button></td></tr></tbody></table></div>`)(data.report) : `<div class="note warn">${NEED_SQL7}</div>`}
    <p class="small muted">Tell the PIN to the person by phone. It cannot be shown again after saving. Changing the PIN or the choice closes the cash book or report on every device at once.</p>`;
  const rows = $$('tr[data-i]', box).map(tr => [tr, acc[+tr.dataset.i]]), rpRow = $('tr[data-rp]', box);
  if (rpRow) rows.push([rpRow, { ...data.report, ledger: `the ${RP_NAME} report`, report: true }]);
  rows.forEach(([tr, a]) => {
    const sel = $('[data-mode]', tr), pin = $('[data-pin]', tr);
    pin.oninput = () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); };
    sel.onchange = () => { pin.disabled = sel.value !== 'pin'; if (!pin.disabled) pin.focus(); else pin.value = ''; };
    $('[data-save]', tr).onclick = async () => {
      const mode = sel.value, p = pin.value;
      if (mode === 'pin' && p && !/^\d{4}$/.test(p)) return toast('The PIN must be exactly 4 digits.', true);
      if (mode === 'pin' && !p && a.mode !== 'pin') { pin.focus(); return toast(`Type a 4-digit PIN for ${a.ledger}.`, true); }
      if (mode === 'pin' && p && !(await confirmBox(`Set PIN <b>${esc(p)}</b> for ${esc(a.ledger)}? Note it down: it cannot be shown again.`, 'Save PIN'))) return;
      const b = $('[data-save]', tr); b.disabled = true;
      const { error: e } = a.report ? await sb.rpc('ezb_cashreport_set', { k: S.co.key, p_mode: mode, p_pin: p || null })
        : await sb.rpc('ezb_cashbook_set', { k: S.co.key, p_ledger: a.ledger, p_mode: mode, p_pin: p || null });
      b.disabled = false;
      if (e) return toast(sqlMissing(e) ? (a.report ? NEED_SQL7 : NEED_SQL) : errMsg(e), true);
      toast(`${a.report ? RP_NAME : a.ledger}: ${MODES.find(m => m[0] === mode)[1]}${mode === 'pin' && p ? ' (new PIN saved)' : ''}`);
      box.remove(); cashBookSettings(main);
    };
  });
  if (location.hash === '#cashbooks') box.scrollIntoView();
}

/* ================= full Receipts & Payments report for the receipts-and-payments login ================= */
// Every cash, bank and credit card account, worked out from the receipts, payments and contra entries this login
// can read. The office can set a 4-digit PIN for it in Settings. The PIN is kept (hashed) in the company profile
// and checked in the app: it guards this page, while the entries themselves are the ones the login already sees.
const rpPin = s => (s && s.rpReportPin && s.rpReportPin.hash ? s.rpReportPin : null);
const RP_TRIES = 5, RP_LOCK_MIN = 15, RP_OPEN_H = 8;
const rpSessTok = () => `rpfull.${S.co.key}`, rpFailKey = () => `ezb.rpfails.${S.co.key}`;
const rpOpen = () => { const p = rpPin(st()), s = getSess(rpSessTok()); return !!(p && s && s.session === p.hash); };
async function pinHash(salt, pin) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const easyPin = p => /^(.)\1{3}$/.test(p) || ['1234', '4321', '0123', '9876', '1212', '2580', '1122'].includes(p);
let rpAcc = '', rpSortAcc = 'name', rpSortRow = 'date';

export async function renderRpReport(main) {
  document.title = `${RP_NAME} | Basix`;
  clearTimeout(lockTimer);
  main.innerHTML = `<h1>${RP_NAME}</h1><p class="muted">Loading…</p>`;
  try {   // the office may have changed the PIN since this login opened the company
    const { data, error } = await sb.rpc('ezb_rp_settings', { k: S.co.key });
    if (!error && data && data.settings) S.co.settings = { ...S.co.settings, rpReportPin: data.settings.rpReportPin || null };
  } catch (_) { /* offline: use the profile already loaded */ }
  const p = rpPin(st());
  if (p && !rpOpen()) return rpPinForm(main, p);
  drawRpFull(main, !!p);
}

function rpPinForm(main, p, msg = '', cls = 'err') {
  clearTimeout(lockTimer);
  main.innerHTML = `<h1>${RP_NAME}</h1><p class="muted">This report is protected. Enter its 4-digit PIN.</p>
    <form class="panel" id="pinf" autocomplete="off" style="max-width:420px">
      <label class="f">PIN<input id="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autofocus autocomplete="one-time-code" style="font-size:24px;letter-spacing:10px;max-width:160px"></label><br>
      <div class="row"><button class="btn primary" type="submit">Open report</button><a class="btn" data-link href="${base()}/receipts">Back</a></div>
      <div id="pmsg">${msg ? `<div class="note ${cls}" style="margin-top:14px">${msg}</div>` : ''}</div>
      <p class="small muted" style="margin-bottom:0">View only. ${RP_TRIES} wrong PINs lock this report on this device for ${RP_LOCK_MIN} minutes. Ask the office for the PIN.</p></form>`;
  const pin = $('#pin', main), say = (t, c = 'err') => { $('#pmsg', main).innerHTML = `<div class="note ${c}" style="margin-top:14px">${t}</div>`; };
  pin.oninput = () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); };
  $('#pinf', main).onsubmit = async e => {
    e.preventDefault();
    let f; try { f = JSON.parse(localStorage.getItem(rpFailKey()) || 'null') || { n: 0 }; } catch (_) { f = { n: 0 }; }
    if (f.until && f.until > Date.now()) return say(`Too many wrong PINs. Try again after <b>${esc(when(new Date(f.until).toISOString()))}</b>.`);
    if (!/^\d{4}$/.test(pin.value)) return say('The PIN is 4 digits.', 'warn');
    if (await pinHash(p.salt, pin.value) === p.hash) {
      try { localStorage.removeItem(rpFailKey()); } catch (_) { /* ignore */ }
      setSess(rpSessTok(), { session: p.hash, exp: new Date(Date.now() + RP_OPEN_H * 3600e3).toISOString() });
      return drawRpFull(main, true);
    }
    f.n = (f.n || 0) + 1; if (f.n >= RP_TRIES) { f = { n: 0, until: Date.now() + RP_LOCK_MIN * 60e3 }; }
    try { localStorage.setItem(rpFailKey(), JSON.stringify(f)); } catch (_) { /* ignore */ }
    pin.value = ''; pin.focus();
    say(f.until ? `Too many wrong PINs. Try again after <b>${esc(when(new Date(f.until).toISOString()))}</b>.` : `Wrong PIN. ${RP_TRIES - f.n} ${RP_TRIES - f.n === 1 ? 'try' : 'tries'} left.`);
  };
}

function drawRpFull(main, needsPin) {
  const c = ctx(), P = S.period, k = E.keyOf;
  const cash = E.ledgersIn(c, 'Cash & bank'), cards = E.ledgersIn(c, 'Credit cards'), all = [...cash, ...cards];
  if (!all.some(n => n === rpAcc)) rpAcc = '';
  const one = !!rpAcc, r = E.receiptsPayments(c, one ? [rpAcc] : all, P.from, P.to);
  const sess = getSess(rpSessTok());
  if (needsPin && sess) lockTimer = setTimeout(() => { if (main.isConnected && $('#lk', main)) { dropSess(rpSessTok()); renderRpReport(main); } }, Math.min(Math.max(Date.parse(sess.exp) - Date.now(), 0), 2147483000));
  const order = l => {
    const x = l.slice();
    if (rpSortRow === 'new') x.reverse();
    else if (rpSortRow === 'amt') x.sort((a, b) => b.amount - a.amount);
    else if (rpSortRow === 'party') x.sort((a, b) => (a.against || a.account || '').localeCompare(b.against || b.account || ''));
    return x;
  };
  const opt = (n, v) => `<option value="${esc(n)}" ${n === v ? 'selected' : ''}>${esc(n)}</option>`;
  const sel = (id, v, list) => `<select id="${id}">${list.map(([a, l]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  let accTable = '';
  if (!one && all.length) {
    const bal = E.ledgerBalances(c, P.from, P.to), b = n => bal.get(k(n)) || { open: 0, dr: 0, cr: 0, close: 0 };
    const srt = l => {
      const x = l.slice();
      if (rpSortAcc === 'high') x.sort((a, z) => b(z).close - b(a).close);
      else if (rpSortAcc === 'low') x.sort((a, z) => b(a).close - b(z).close);
      else if (rpSortAcc === 'in') x.sort((a, z) => b(z).dr - b(a).dr);
      else if (rpSortAcc === 'out') x.sort((a, z) => b(z).cr - b(a).cr);
      return x;
    };
    const tot = l => l.reduce((t, n) => { const x = b(n); return { open: t.open + x.open, dr: t.dr + x.dr, cr: t.cr + x.cr, close: t.close + x.close }; }, { open: 0, dr: 0, cr: 0, close: 0 });
    const grp = (g, l) => { const t = tot(l); return `<tr class="grp"><td colspan="5">${esc(g)}</td></tr>` + srt(l).map(n => { const x = b(n); return `<tr class="click" data-acc="${esc(n)}"><td>&emsp;${esc(n)}</td><td class="n">${drcr(x.open)}</td><td class="n">${fmtz(x.dr)}</td><td class="n">${fmtz(x.cr)}</td><td class="n">${drcr(x.close)}</td></tr>`; }).join('')
      + `<tr><td>&emsp;<b>Total ${esc(g.toLowerCase())}</b></td><td class="n"><b>${drcr(t.open)}</b></td><td class="n"><b>${fmtz(t.dr)}</b></td><td class="n"><b>${fmtz(t.cr)}</b></td><td class="n"><b>${drcr(t.close)}</b></td></tr>`; };
    accTable = `<div class="row noprint" style="margin-bottom:8px"><label for="rpsa" class="muted">Sort accounts by</label>${sel('rpsa', rpSortAcc, [['name', 'Name (A–Z)'], ['high', 'Closing balance, highest first'], ['low', 'Closing balance, lowest first'], ['in', 'Receipts, largest first'], ['out', 'Payments, largest first']])}</div>
      <div class="tablewrap" style="margin-bottom:18px"><table><thead><tr><th>Account</th><th class="n">Opening</th><th class="n">Receipts</th><th class="n">Payments</th><th class="n">Closing</th></tr></thead><tbody>
      ${[['Cash & bank', cash], ['Credit cards', cards]].filter(([, l]) => l.length).map(([g, l]) => grp(g, l)).join('')}
      </tbody></table></div><p class="muted small">Account receipts and payments include transfers between your own accounts. The combined report below leaves those transfers out. Click an account to see only its receipts, payments and balance.</p>`;
  }
  const oDr = r.open > 0 ? r.open : 0, oCr = r.open < 0 ? -r.open : 0, cDr = r.close > 0 ? r.close : 0, cCr = r.close < 0 ? -r.close : 0;
  const card = one && cards.includes(rpAcc), span = one ? 2 : 3;
  const head = t => `<div class="tablewrap"><table><thead><tr><th>Date</th><th>${t}</th>${one ? '' : '<th>Account</th>'}<th class="n">Amount</th></tr></thead><tbody>`;
  const page = t => (E.TYPES[t] || {}).page;
  const line = x => `<tr${page(x.type) ? ` class="click" data-go="${base()}/${page(x.type)}/${x.id}"` : ''}><td class="nowrap">${fdate(x.date)}</td><td class="wrap">${esc(x.against || x.account)}<br><span class="muted small">${esc((E.TYPES[x.type] || {}).label || x.type)} ${esc(x.number || '')}${x.narration ? ` · ${esc(x.narration)}` : ''}</span></td>${one ? '' : `<td class="wrap small">${esc(x.account)}</td>`}<td class="n">${fmt(x.amount)}</td></tr>`;
  const bline = (l, v) => v ? `<tr><td></td><td><b>${l}</b></td>${one ? '' : '<td></td>'}<td class="n"><b>${fmt(v)}</b></td></tr>` : '';
  const empty = t => `<tr><td colspan="${span + 1}" class="muted">No ${t} in these dates.</td></tr>`;
  const per = `${P.from ? fdate(P.from) : 'the start'} to ${P.to ? fdate(P.to) : 'today'}`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${RP_NAME}</h1><p>${esc(S.co.reg ? S.co.reg.name : '')} | ${esc(one ? rpAcc : 'All cash, bank and card accounts')} | ${per}</p></div>
    <div class="row"><button class="btn" id="pr">Print</button><button class="btn" id="rf">Refresh</button>${needsPin ? '<button class="btn" id="lk">Lock</button>' : ''}</div></div>
    <div class="note noprint">View only. Worked out from the receipts, payments and contra entries of this company. Opening balances and cash or card sales and purchases are kept in the office books, so the office’s balances can differ.${needsPin && sess ? ` This report stays open on this device until <b>${esc(when(sess.exp))}</b>, or until you press Lock or sign out.` : ''}</div>
    ${periodBar()}
    <div class="row noprint" style="margin-bottom:12px"><label for="rpacc" class="muted">Account</label><select id="rpacc" style="max-width:380px"><option value="">All cash, bank and card accounts</option>${cash.length ? `<optgroup label="Cash &amp; bank">${cash.map(n => opt(n, rpAcc)).join('')}</optgroup>` : ''}${cards.length ? `<optgroup label="Credit cards">${cards.map(n => opt(n, rpAcc)).join('')}</optgroup>` : ''}</select>
      <label for="rpsr" class="muted">Entries</label>${sel('rpsr', rpSortRow, [['date', 'Date, oldest first'], ['new', 'Date, newest first'], ['amt', 'Amount, largest first'], ['party', 'Name (A–Z)']])}</div>
    <h2>${esc(one ? rpAcc : 'All cash, bank and card accounts')}${one ? ` <span class="badge">${esc(E.ledgerOf(c, rpAcc).group || '')}</span>` : ''}</h2>
    <div class="figs"><div class="fig"><div class="v">${drcr(r.open)}</div><div class="l">Opening balance</div></div><div class="fig"><div class="v">${fmt(r.tr)}</div><div class="l">${r.receipts.length} receipts</div></div><div class="fig"><div class="v">${fmt(r.tp)}</div><div class="l">${r.payments.length} payments</div></div><div class="fig"><div class="v ruled">${drcr(r.close)}</div><div class="l">Closing balance</div></div></div>
    ${accTable}
    ${all.length ? `<div class="rp2"><div><h3>Receipts</h3>${head('Received from')}${bline('Opening balance', oDr)}${order(r.receipts).map(line).join('') || empty('receipts')}${bline(card ? 'Closing balance (card due)' : 'Closing balance (overdrawn)', cCr)}
      </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(E.r2(oDr + r.tr + cCr))}</td></tr></tfoot></table></div></div>
      <div><h3>Payments</h3>${head('Paid to')}${bline(card ? 'Opening balance (card due)' : 'Opening balance (overdrawn)', oCr)}${order(r.payments).map(line).join('') || empty('payments')}${bline('Closing balance', cDr)}
      </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(E.r2(oCr + r.tp + cDr))}</td></tr></tfoot></table></div></div></div>`
      : '<div class="note warn">No cash, bank or credit card accounts yet.</div>'}
    <p class="printfoot">Printed ${esc(new Date().toLocaleString('en-GB'))} from Basix</p>`;
  const redraw = () => { clearTimeout(lockTimer); drawRpFull(main, needsPin); };
  bindPeriod(main, redraw);
  $('#rpacc', main).onchange = e => { rpAcc = e.target.value; redraw(); };
  $('#rpsr', main).onchange = e => { rpSortRow = e.target.value; redraw(); };
  const sa = $('#rpsa', main); if (sa) sa.onchange = e => { rpSortAcc = e.target.value; redraw(); };
  $$('tr[data-acc]', main).forEach(tr => tr.onclick = () => { rpAcc = tr.dataset.acc; redraw(); window.scrollTo(0, 0); });
  $$('[data-go]', main).forEach(el => el.onclick = () => go(el.dataset.go));
  $('#pr', main).onclick = () => window.print();
  $('#rf', main).onclick = () => renderRpReport(main);
  const lk = $('#lk', main); if (lk) lk.onclick = () => { dropSess(rpSessTok()); rpPinForm(main, rpPin(st()), 'Locked. Enter the PIN to open the report again.', ''); };
}

/** Settings panel (full-company logins): the PIN of the full Receipts & Payments report. */
export function rpPinSettings(main) {
  const box = document.createElement('div'); box.className = 'panel'; box.id = 'rppin';
  main.appendChild(box);
  const draw = () => {
    const p = rpPin(st());
    box.innerHTML = `<h2>${RP_NAME} report PIN</h2>
      <p class="small muted">The <b>Receipts and payments only</b> login sees a ${RP_NAME} report of every cash, bank and credit card account. Set a 4-digit PIN to make that login enter it before the report opens. This login (full company) never needs it.</p>
      <p>${p ? `<span class="badge amber">PIN needed</span> <span class="small muted">PIN set ${esc(fdate((p.changedAt || '').slice(0, 10)))}.</span>` : '<span class="badge green">No PIN</span>'}</p>
      <div class="row"><input id="rpnp" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" placeholder="${p ? 'New PIN' : '4 digits'}" aria-label="PIN for the ${RP_NAME} report" style="max-width:140px;letter-spacing:6px">
        <button type="button" class="btn primary" id="rpns">${p ? 'Change PIN' : 'Set PIN'}</button>${p ? '<button type="button" class="btn" id="rpnr">Remove PIN</button>' : ''}</div>
      <p class="small muted">Tell the PIN to the person by phone. It cannot be shown again after saving. Changing or removing it closes the report on every device the next time it is opened or refreshed.</p>`;
    const inp = $('#rpnp', box);
    inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 4); };
    const save = async (val, done) => {
      try { await saveSettings({ ...st(), rpReportPin: val }); toast(done); draw(); } catch (e) { toast(errMsg(e), true); }
    };
    $('#rpns', box).onclick = async () => {
      const v = inp.value;
      if (!/^\d{4}$/.test(v)) { inp.focus(); return toast('The PIN must be exactly 4 digits.', true); }
      if (easyPin(v)) return toast('That PIN is too easy to guess. Choose another 4 digits.', true);
      if (!(await confirmBox(`Set PIN <b>${esc(v)}</b> for the ${RP_NAME} report? Note it down: it cannot be shown again.`, 'Save PIN'))) return;
      const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
      save({ salt, hash: await pinHash(salt, v), changedAt: new Date().toISOString() }, `${RP_NAME}: new PIN saved`);
    };
    const rm = $('#rpnr', box);
    if (rm) rm.onclick = async () => { if (await confirmBox(`Remove the PIN? The ${RP_NAME} report then opens without one.`, 'Remove PIN')) save(null, `${RP_NAME}: PIN removed`); };
  };
  draw();
}
