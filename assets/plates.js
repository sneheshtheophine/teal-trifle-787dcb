// Number plate ownerships (Zigma Diesel Trading LLC and any company with plateMode on).
// An ownership is one owner (one optional login) with one or more vehicles. Each vehicle's plate is a
// cost centre with its own page: entries, Profit & Loss and VAT. The ownership page shows the same
// for all its vehicles together. An ownership login (members.role = 'plate', members.ownership = id)
// opens only its own ownership and vehicles; the database enforces that, this file only draws it.
import { S, sb, E, $, $$, esc, fmt, fdate, toast, modal, confirmBox, errMsg, newId, st, vatReg, platesOf, ownershipsOf, ownershipById, platesIn, ownCashOf, saveSettings, coName } from './core.js';
import { periodBar, bindPeriod, inPeriod, go, base, orderBtn, bindOrder } from './ui.js';
import { printHead, printFoot, approveEntry, rejectEntry } from './forms.js';

const { num, r2 } = E;
const FLEETS = [['own', 'Own fleet'], ['third', 'Third-party fleet']];
const fleetName = f => (FLEETS.find(x => x[0] === f) || FLEETS[1])[1];
const plateHref = code => `${base()}/plates/${encodeURIComponent(code)}`;
const ownHref = id => `${base()}/ownerships/${encodeURIComponent(id)}`;
const normCode = s => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();
const office = () => !S.co.ownership;
const nVeh = n => `${n} ${n === 1 ? 'vehicle' : 'vehicles'}`;
const EMI = { 'ABU DHABI': '1a Abu Dhabi', 'DUBAI': '1b Dubai', 'SHARJAH': '1c Sharjah', 'AJMAN': '1d Ajman', 'UMM AL QUWAIN': '1e Umm Al Quwain', 'RAS AL KHAIMAH': '1f Ras Al Khaimah', 'FUJAIRAH': '1g Fujairah' };

/** Books of a set of vehicles: their entries only, no company opening balances, no stock. */
export function platesContext(codes) {
  const set = new Set(codes);
  return E.buildContext({ ...st(), openings: {} }, S.co.docs.filter(x => x.d && set.has(x.d.costCentre)));
}
// Purchases = stock bought for resale (bills booked to a purchases ledger, e.g. Diesel Purchases), with VAT.
// Expenses = every other expense ledger (salaries, vehicle expenses, insurance, mulkiya…), before VAT, from
// bills, payments and journals alike, so nothing is counted twice.
const isPurch = name => /purchase/i.test(String(name || ''));
function figures(codes, P) {
  const c = platesContext(codes), inP = d => inPeriod(d.date, P);
  const sum = (t, ok = () => true) => r2(c.acc.filter(x => x.d.type === t && inP(x.d) && ok(x.d)).reduce((s, x) => s + num(x.d.total), 0));
  const pl = E.profitAndLoss(c, P.from, P.to), v = vatReg() ? E.vat201(c, P.from, P.to) : null;
  const expenses = r2([...pl.sec['Direct costs'], ...pl.sec['Indirect expenses']].filter(r => !isPurch(r.name)).reduce((s, r) => s + r.amount, 0));
  return { c, pl, v, sales: sum('sales'), purchases: sum('purchase', d => !E.clean(d.account) || isPurch(d.account)), expenses, received: sum('receipt'), paid: sum('payment'),
    profit: pl.net, vat: v ? v.payable : null, outVat: v ? v.due : null, inVat: v ? v.rec : null, entries: c.acc.filter(x => inP(x.d)).length, all: c.acc.length };
}
const figCards = f => `<div class="figs">
    <div class="fig"><div class="v">${fmt(f.sales)}</div><div class="l">Sales</div></div>
    <div class="fig"><div class="v">${fmt(f.purchases)}</div><div class="l">Purchases</div></div>
    <div class="fig"><div class="v">${fmt(f.expenses)}</div><div class="l">Expenses</div></div>
    <div class="fig"><div class="v">${fmt(f.received)}</div><div class="l">Received</div></div>
    <div class="fig"><div class="v">${fmt(f.paid)}</div><div class="l">Paid</div></div>
    <div class="fig"><div class="v ruled ${f.profit < 0 ? 'neg' : ''}">${fmt(f.profit)}</div><div class="l">${f.profit < 0 ? 'Net loss' : 'Net profit'}</div></div>
    ${f.v ? `<div class="fig"><div class="v">${fmt(f.vat)}</div><div class="l">VAT ${f.vat >= 0 ? 'payable' : 'refundable'}</div></div>` : ''}</div>`;
const newButtons = q => `<a class="btn primary" data-link href="${base()}/sales/new${q}">New sales invoice</a><a class="btn" data-link href="${base()}/purchases/new${q}">New purchase bill</a><a class="btn" data-link href="${base()}/receipts/new${q}">New receipt</a><a class="btn" data-link href="${base()}/payments/new${q}">New payment</a>`;
const moneyHead = () => `<th class="n">Sales</th><th class="n">Purchases</th><th class="n">Expenses</th><th class="n">Received</th><th class="n">Paid</th><th class="n">Profit</th>${vatReg() ? '<th class="n">Output VAT</th><th class="n">Input VAT</th><th class="n">VAT payable</th>' : ''}`;
const moneyCells = f => `<td class="n">${fmt(f.sales)}</td><td class="n">${fmt(f.purchases)}</td><td class="n">${fmt(f.expenses)}</td><td class="n">${fmt(f.received)}</td><td class="n">${fmt(f.paid)}</td><td class="n ${f.profit < 0 ? 'neg' : ''}">${fmt(f.profit)}</td>${vatReg() ? `<td class="n">${fmt(f.outVat)}</td><td class="n">${fmt(f.inVat)}</td><td class="n ${f.vat < 0 ? 'neg' : ''}">${fmt(f.vat)}</td>` : ''}`;
const moneyFoot = list => { const t = k => r2(list.reduce((s, r) => s + (r.f[k] || 0), 0)); return `<td class="n">${fmt(t('sales'))}</td><td class="n">${fmt(t('purchases'))}</td><td class="n">${fmt(t('expenses'))}</td><td class="n">${fmt(t('received'))}</td><td class="n">${fmt(t('paid'))}</td><td class="n">${fmt(t('profit'))}</td>${vatReg() ? `<td class="n">${fmt(t('outVat'))}</td><td class="n">${fmt(t('inVat'))}</td><td class="n">${fmt(t('vat'))}</td>` : ''}`; };

/* ---------------- shared views: entries, Profit & Loss, VAT ---------------- */
function entriesView(c, P, q, withVehicle) {
  const outs = new Map(E.outstanding(c).map(o => [o.id, o]));
  const rows = c.acc.filter(x => inPeriod(x.d.date, P)).sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '') || String(b.d.number).localeCompare(String(a.d.number), undefined, { numeric: true }));
  if (!S.newestFirst) rows.reverse();
  return `<div class="tablewrap"><table><thead><tr><th>Date</th>${withVehicle ? '<th>Vehicle</th>' : ''}<th>Type</th><th>No.</th><th>Party</th><th class="n">Net</th><th class="n">VAT</th><th class="n">Total</th><th>Status</th></tr></thead><tbody>
  ${rows.map(x => { const T = E.TYPES[x.d.type], s2 = E.statusOf(outs.get(x.id));
    return `<tr class="click" data-href="${base()}/${T.page}/${x.id}${q}"><td>${fdate(x.d.date)}</td>${withVehicle ? `<td style="white-space:nowrap">${esc(x.d.costCentre)}</td>` : ''}<td>${T.label}</td><td style="white-space:nowrap">${esc(x.d.number || '')}</td><td class="wrap">${esc(x.d.party || x.d.account || x.d.description || '')}${x.d.reviewed === false && office() ? ' <span class="badge amber">Review</span>' : ''}</td>
    <td class="n">${fmt(num(x.d.net) || num(x.d.total) - num(x.d.vat))}</td><td class="n">${fmt(num(x.d.vat))}</td><td class="n">${fmt(num(x.d.total))}</td><td style="white-space:nowrap">${s2 ? `<span class="badge ${s2 === 'Paid' ? 'green' : s2 === 'Unpaid' ? 'amber' : ''}">${s2}</span>` : ''}</td></tr>`; }).join('')
    || `<tr><td colspan="${withVehicle ? 9 : 8}" class="muted">No entries in this period. Use the buttons above to add a sale, purchase, receipt or payment.</td></tr>`}
  </tbody><tfoot><tr><td colspan="${withVehicle ? 9 : 8}">${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}</td></tr></tfoot></table></div>`;
}
function plView(pl, scope) {
  const sec = (name, list) => list.length ? `<tr class="grp"><td colspan="2">${name}</td></tr>` + list.map(r => `<tr><td>&emsp;${esc(r.name)}</td><td class="n">${fmt(r.amount)}</td></tr>`).join('') : '';
  const line = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="n ${v < 0 ? 'neg' : ''}">${fmt(v)}</td></tr>`;
  return `<div class="tablewrap"><table><thead><tr><th>Particulars</th><th class="n">AED</th></tr></thead><tbody>
    ${sec('Revenue', pl.sec['Revenue'])}${line('Total revenue', pl.revenue, 'total')}
    ${sec('Direct costs', pl.sec['Direct costs'])}${line('Gross profit', pl.gross, 'total')}
    ${sec('Other income', pl.sec['Other income'])}${sec('Indirect expenses', pl.sec['Indirect expenses'])}
    ${line(pl.net >= 0 ? 'Net profit' : 'Net loss', pl.net, 'total')}</tbody></table></div>
    <p class="muted small">Only entries tagged to ${esc(scope)}. Company costs without a vehicle (office rent, salaries) are not shared out here.</p>`;
}
function vatView(f, P, q, scope) {
  if (!vatReg()) return `<div class="note warn">${esc(coName())} is not VAT registered, so there is no VAT here.</div>`;
  const v = f.v, row = (l, a, t, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="n">${a === null ? '' : fmt(a)}</td><td class="n">${t === null ? '' : fmt(t)}</td></tr>`;
  const det = E.vatDetails(f.c, P.from, P.to), cat = { standard: 'Standard 5%', zero: 'Zero-rated', exempt: 'Exempt', out: 'Out of scope' };
  return `<div class="tablewrap"><table><thead><tr><th>VAT on sales and outputs</th><th class="n">Amount (AED)</th><th class="n">VAT (AED)</th></tr></thead><tbody>
    ${E.EMIRATES.filter(e => v.box1[e].amount || v.box1[e].vat).map(e => row(`Standard rated supplies in ${EMI[e]}`, v.box1[e].amount, v.box1[e].vat)).join('') || row('1 Standard rated supplies', 0, 0)}
    ${v.zero ? row('4 Zero rated supplies', v.zero, null) : ''}${v.exempt ? row('5 Exempt supplies', v.exempt, null) : ''}
    ${row('8 Totals', v.total8.amount, v.total8.vat, 'total')}
    <tr class="grp"><td colspan="3">VAT on expenses and inputs</td></tr>
    ${row('9 Standard rated expenses', v.exp9.amount, v.exp9.vat)}${row('11 Totals', v.exp9.amount, v.exp9.vat, 'total')}
    <tr class="grp"><td colspan="3">Net VAT</td></tr>
    ${row('12 Due tax', null, v.due)}${row('13 Recoverable tax', null, v.rec)}${row(v.payable >= 0 ? '14 Payable' : '14 Refundable', null, Math.abs(v.payable), 'total')}
    </tbody></table></div>
    <h2>VAT details</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Vehicle</th><th>Type</th><th>No.</th><th>Party</th><th>TRN</th><th>Category</th><th class="n">Net</th><th class="n">VAT</th><th class="n">Total</th></tr></thead><tbody>
    ${det.map(r => { const x = S.co.byId.get(r.id); return `<tr class="click" data-href="${base()}/${E.TYPES[r.type].page}/${r.id}${q}"><td>${fdate(r.date)}</td><td style="white-space:nowrap">${esc(x ? x.d.costCentre : '')}</td><td>${E.TYPES[r.type].label}</td><td>${esc(r.number || '')}</td><td class="wrap">${esc(r.party)}</td><td class="small">${esc(r.trn)}</td><td>${cat[r.cat]}</td><td class="n">${fmt(r.net)}</td><td class="n">${fmt(r.vat)}</td><td class="n">${fmt(r.total)}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">Nothing in this period.</td></tr>'}
    </tbody></table></div>
    <p class="muted small">This is ${esc(scope)}’s share of the VAT. ${esc(coName())} files one VAT return for all vehicles under its TRN.</p>`;
}
const tabsRow = (href, view, extra = '') => {
  const tab = (k, l) => `<a class="btn sm ${view === k ? 'primary' : ''}" data-link href="${href}${k === 'entries' ? '' : '?view=' + k}" ${view === k ? 'aria-current="page"' : ''}>${l}</a>`;
  return `<div class="row noprint" style="margin:18px 0 14px">${tab('entries', 'Entries')}${tab('profit-loss', 'Profit & Loss')}${tab('vat', 'VAT')}<span class="grow"></span>${view === 'entries' ? orderBtn() : ''}${extra}<button class="btn sm" onclick="window.print()">Print</button></div>`;
};
const viewOf = query => ['entries', 'profit-loss', 'vat'].includes(query.get('view')) ? query.get('view') : 'entries';
const EXP_NOTE = 'Purchases are bills for diesel and other stock, with VAT. Expenses are everything else: salaries, vehicle expenses, insurance, mulkiya and any other expense ledger, before VAT. Profit is sales less both, before VAT.';
const TITLES = { entries: 'Entries', 'profit-loss': 'Profit & Loss', vat: 'VAT' };

/* ---------------- entries waiting for approval (owner used a company account) ---------------- */
function heldIn(codes) { const set = new Set(codes); return E.liveDocs(S.co.docs).filter(x => E.isHeld(x.d) && set.has(x.d.costCentre)).sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '')); }
function heldBlock(list, withOwner) {
  if (!list.length) return '';
  const pend = list.filter(x => x.d.approval === 'pending').length;
  return `<div class="panel noprint"><h2>${office() ? `Waiting for your approval <span class="badge amber">${pend}</span>` : `Waiting for ${esc(coName())}’s approval`}</h2>
    <p class="muted small" style="margin-top:0">${office() ? 'The vehicle owner put these into a company account. They count in the books only after you approve them.' : 'These use a company account, so they count only after the accountant approves them.'}</p>
    <div class="tablewrap"><table class="dense"><thead><tr><th>Date</th>${withOwner ? '<th>Ownership</th>' : ''}<th>Vehicle</th><th>Type</th><th>No.</th><th>Party</th><th>Into / from</th><th class="n">Amount</th><th></th></tr></thead><tbody>
    ${list.map(x => { const T = E.TYPES[x.d.type], o = ownershipById((platesOf().find(p => p.code === x.d.costCentre) || {}).ownership);
      return `<tr><td>${fdate(x.d.date)}</td>${withOwner ? `<td>${esc(o ? o.name : '')}</td>` : ''}<td style="white-space:nowrap">${esc(x.d.costCentre)}</td><td>${T.label}</td><td style="white-space:nowrap"><a data-link href="${base()}/${T.page}/${x.id}">${esc(x.d.number || 'open')}</a></td><td class="wrap">${esc(x.d.party || x.d.account || '')}</td><td><b>${esc(x.d.cashAccount || '')}</b>${x.d.mode ? `<br><span class="small muted">${esc(x.d.mode)}${x.d.refNo ? ' ' + esc(x.d.refNo) : ''}</span>` : ''}</td><td class="n">${fmt(num(x.d.total))}</td>
      <td style="white-space:nowrap">${x.d.approval === 'rejected' ? `<span class="badge red" title="${esc(x.d.rejectedReason || '')}">Rejected</span> <span class="small">${esc(x.d.rejectedReason || '')}</span>` : office() ? `<button class="btn sm primary" data-ap="${x.id}">Approve</button> <button class="btn sm danger" data-rj="${x.id}">Reject</button>` : '<span class="badge amber">Waiting</span>'}</td></tr>`; }).join('')}
    </tbody></table></div></div>`;
}
function bindHeld(main, again) {
  $$('[data-ap]', main).forEach(bt => bt.onclick = async () => { bt.disabled = true; if (await approveEntry(bt.dataset.ap)) again(); else bt.disabled = false; });
  $$('[data-rj]', main).forEach(bt => bt.onclick = async () => { if (await rejectEntry(bt.dataset.rj)) again(); });
}

/* ---------------- dashboard board ---------------- */
export function platesBoard(el) {
  if (!el) return;
  const owns = ownershipsOf(), P = S.period, b = base();
  if (!owns.length) { el.innerHTML = `<h2>Number plate ownerships</h2><div class="note">No ownerships yet. <a data-link href="${b}/ownerships">Add the owners and their vehicles</a> to give each vehicle its own entries, Profit & Loss and VAT.</div>`; return; }
  const rows = owns.map(o => ({ o, codes: platesIn(o.id).map(p => p.code) })).map(r => ({ ...r, f: figures(r.codes, P) }));
  const pend = heldIn(platesOf().map(p => p.code)).filter(x => x.d.approval === 'pending').length;
  el.innerHTML = `${pend ? `<div class="note warn"><b>${pend} ${pend === 1 ? 'entry' : 'entries'} from vehicle owners ${pend === 1 ? 'waits' : 'wait'} for your approval</b> (put into a company account). <a data-link href="${b}/ownerships">Review them</a></div>` : ''}<div class="row" style="align-items:baseline"><h2 class="grow" style="margin-bottom:8px">Number plate ownerships</h2><a class="btn sm" data-link href="${b}/ownerships">All ownerships with figures</a></div>
  ${FLEETS.map(([k, label]) => { const list = rows.filter(r => (r.o.fleet || 'third') === k); if (!list.length) return '';
    return `<h3>${label} <span class="muted small" style="font-weight:400">sales and profit for the dates above</span></h3><div class="tiles vboard" style="margin-bottom:14px">${list.map(({ o, codes, f }) => `
      <a class="tile" data-link href="${ownHref(o.id)}"><b>${esc(o.name)}</b><small class="muted">${nVeh(codes.length)}</small>
      <span class="num">${f.entries ? fmt(f.sales) : '<span class="muted">no entries</span>'}</span>
      ${f.entries ? `<small class="${f.profit < 0 ? 'neg' : 'muted'}">${f.profit < 0 ? 'Loss' : 'Profit'} ${fmt(Math.abs(f.profit))}</small>` : ''}</a>`).join('')}</div>`; }).join('')}`;
}

/* ---------------- all ownerships ---------------- */
export function renderOwnerships(main) {
  const owns = ownershipsOf(), P = S.period, b = base();
  document.title = `Number plate ownerships | ${coName()} | Basix`;
  const rows = owns.map(o => ({ o, codes: platesIn(o.id).map(p => p.code) })).map(r => ({ ...r, f: figures(r.codes, P) }));
  const known = new Set(owns.map(o => o.id)), orphans = platesOf().filter(p => !known.has(p.ownership));
  const codes = new Set(platesOf().map(p => p.code));
  const loose = E.liveDocs(S.co.docs).filter(x => E.TYPES[x.d.type] && x.d.type !== 'quotation' && inPeriod(x.d.date, P) && !codes.has(x.d.costCentre)).length;
  const vehicles = platesOf().length;
  const table = (label, list) => !list.length ? '' : `<h2>${label}</h2><div class="tablewrap"><table class="dense"><thead><tr><th>Ownership</th><th>Vehicles</th>${moneyHead()}</tr></thead><tbody>
    ${list.map(({ o, codes: cs, f }) => `<tr class="click" data-href="${ownHref(o.id)}"><td><b>${esc(o.name)}</b>${S.admin ? `<br><span class="small muted noprint" data-login="${esc(o.id)}"></span>` : ''}</td><td class="small" style="white-space:nowrap">${cs.map(esc).join('<br>') || '<span class="muted">none yet</span>'}</td>${moneyCells(f)}</tr>`).join('')}
    </tbody><tfoot><tr><td style="white-space:nowrap">${list.length} ${list.length === 1 ? 'ownership' : 'ownerships'}</td><td style="white-space:nowrap">${nVeh(list.reduce((s, r) => s + r.codes.length, 0))}</td>${moneyFoot(list)}</tr></tfoot></table></div>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Number plate ownerships</h1><p>${esc(coName())} | ${owns.length} ${owns.length === 1 ? 'ownership' : 'ownerships'}, ${nVeh(vehicles)}</p></div>
    <div class="row"><button class="btn" onclick="window.print()">Print</button><button class="btn primary" id="oadd">Add ownership</button></div></div>
  ${heldBlock(heldIn(platesOf().map(p => p.code)), true)}
  ${periodBar()}${printHead('Number plate ownerships')}
  ${owns.length ? '' : `<div class="note">Add each owner as an ownership and list their vehicles inside it. Every vehicle gets its own page for sales, purchases, receipts and payments, with its own Profit & Loss and VAT, and the ownership shows all its vehicles together. An ownership can have one login that sees only its own vehicles.</div>`}
  ${table('Own fleet', rows.filter(r => r.o.fleet === 'own'))}${table('Third-party fleet', rows.filter(r => r.o.fleet !== 'own'))}
  ${owns.length ? `<p class="muted small">${EXP_NOTE}</p>` : ''}
  ${orphans.length ? `<div class="note warn">${nVeh(orphans.length)} not in any ownership: ${orphans.map(p => `<a data-link href="${plateHref(p.code)}">${esc(p.code)}</a>`).join(', ')}. Open each and choose its ownership.</div>` : ''}
  ${loose ? `<p class="small"><span class="badge amber">${loose} ${loose === 1 ? 'entry has' : 'entries have'} no vehicle</span> in this period, so ${loose === 1 ? 'it counts' : 'they count'} only in the company totals. Open the entry and pick a vehicle to move it.</p>` : ''}
  ${printFoot()}`;
  bindPeriod(main, () => renderOwnerships(main)); bindHeld(main, () => renderOwnerships(main));
  $('#oadd', main).onclick = () => ownershipDialog(main, null);
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
  if (S.admin && owns.length) fillLogins(main);
}
async function fillLogins(main) {
  const { data, error } = await sb.from('members').select('email,ownership,role').eq('register_key', S.co.key).eq('role', 'plate');
  if (error) return;
  $$('[data-login]', main).forEach(td => { const m = (data || []).find(x => x.ownership === td.dataset.login); td.textContent = m ? `Login: ${m.email}` : 'No login'; });
}
/** Plate numbers typed one per line: returns new codes, or toasts why not. */
function readCodes(text, exceptOwnership) {
  const codes = [...new Set(String(text || '').split(/\n|,/).map(normCode).filter(Boolean))];
  const taken = codes.map(c => platesOf().find(p => p.code === c)).filter(p => p && p.ownership !== exceptOwnership);
  if (taken.length) { toast(`${taken.map(p => p.code).join(', ')} already ${taken.length === 1 ? 'belongs' : 'belong'} to ${[...new Set(taken.map(p => (ownershipById(p.ownership) || { name: 'another ownership' }).name))].join(', ')}. Move ${taken.length === 1 ? 'it' : 'them'} from that vehicle’s page instead.`, true); return null; }
  return codes.filter(c => !platesOf().some(p => p.code === c));
}
async function saveOwn(o, plates, ownerships) {
  const s = st(), cc = (s.costCentres || []).map(x => typeof x === 'string' ? x : x.name).filter(Boolean);
  ownerships = ownerships.map(x => x.cashAccount ? x : { ...x, cashAccount: `${x.name} Cash` });   // each owner's cash ledger
  const ledgers = { ...(s.ledgers || {}) }; for (const x of ownerships) ledgers[x.cashAccount] = 'Cash & bank';
  await saveSettings({ ...s, plateMode: true, costCentresOn: true, ownerships, plates, ledgers, costCentres: [...new Set([...cc, ...plates.map(p => p.code)])] });
}
function ownershipDialog(main, o) {
  const m = modal(`<h2>${o ? 'Edit ownership' : 'Add ownership'}</h2><div class="grid">
    <label class="f wide">Owner / operator name<input id="oname" value="${esc(o ? o.name : '')}" autofocus placeholder="e.g. Rashid Transport"></label>
    <label class="f">Fleet<select id="ofleet">${FLEETS.map(([k, l]) => `<option value="${k}" ${((o && o.fleet) || 'third') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f" id="oprewrap">Bill prefix<span class="hint">outside owners’ bills: prefix then 1001</span><input id="opre" maxlength="4" value="${esc(o ? o.prefix || '' : '')}" style="text-transform:uppercase"></label></div>
    <label class="f" style="margin-top:12px">${o ? 'Add more vehicles' : 'Vehicles'}<span class="hint">plate numbers, one per line, written as on the mulkiya</span><textarea id="ocodes" rows="5" placeholder="DXB A 12345&#10;SHJ 3 45678"></textarea></label>
    ${o ? `<p class="muted small">Vehicles now: ${platesIn(o.id).map(p => esc(p.code)).join(', ') || 'none'}. To move a vehicle to another ownership, open the vehicle and press Edit vehicle.</p>` : ''}
    <div class="row" style="margin-top:16px">${o && !platesIn(o.id).length ? '<button class="btn danger" id="orm">Remove ownership</button>' : ''}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="ogo">${o ? 'Save' : 'Add ownership'}</button></div>`);
  // suggest the first two letters of the name; if another ownership has them, try other letter pairs
  const suggest = name => { const L = name.toUpperCase().replace(/[^A-Z]/g, ''); if (!L) return '';
    const used = new Set(ownershipsOf().filter(x => !o || x.id !== o.id).map(x => String(x.prefix || '').toUpperCase()));
    for (let j = 1; j < L.length; j++) { const c = L[0] + L[j]; if (!used.has(c)) return c; }
    for (let n = 2; n < 100; n++) { const c = L.slice(0, 2) + n; if (!used.has(c)) return c; } return L.slice(0, 2); };
  const pre = $('#opre', m.el), fl = $('#ofleet', m.el); let preTouched = !!(o && o.prefix);
  const showPre = () => { $('#oprewrap', m.el).classList.toggle('hidden', fl.value !== 'third'); };
  pre.oninput = () => { preTouched = true; };
  $('#oname', m.el).addEventListener('input', e => { if (!preTouched) pre.value = suggest(e.target.value); });
  fl.onchange = showPre; showPre();
  $('#ogo', m.el).onclick = async () => {
    const name = $('#oname', m.el).value.trim(), fleet = $('#ofleet', m.el).value;
    const prefix = (pre.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || suggest(name));
    if (fleet === 'third' && ownershipsOf().some(x => (!o || x.id !== o.id) && String(x.prefix || '').toUpperCase() === prefix)) return toast(`Prefix ${prefix} is already used by ${ownershipsOf().find(x => String(x.prefix || '').toUpperCase() === prefix).name}. Bill numbers must never repeat; choose another prefix.`, true);
    if (o && o.prefix && o.prefix !== prefix && platesIn(o.id).length && !(await confirmBox(`Change the bill prefix from ${esc(o.prefix)} to ${esc(prefix)}? Bills already made keep their numbers; new bills start at ${esc(prefix)}1001.`, 'Change prefix'))) return;
    if (!name) return toast('Enter the owner or operator name.', true);
    if (ownershipsOf().some(x => x.name.toLowerCase() === name.toLowerCase() && (!o || x.id !== o.id))) return toast(`${name} is already an ownership.`, true);
    const fresh = readCodes($('#ocodes', m.el).value, o ? o.id : null); if (!fresh) return;
    if (!o && !fresh.length && !(await confirmBox('Add this ownership without vehicles for now?', 'Add without vehicles'))) return;
    const id = o ? o.id : 'o' + newId();
    const ownerships = o ? ownershipsOf().map(x => x.id === id ? { ...x, name, fleet, prefix } : x) : [...ownershipsOf(), { id, name, fleet, prefix, cashAccount: `${name} Cash` }];
    try {
      await saveOwn(o, [...platesOf(), ...fresh.map(code => ({ code, ownership: id }))], ownerships);
      m.close(); toast(o ? `${name} saved${fresh.length ? `, ${nVeh(fresh.length)} added` : ''}` : `${name} added with ${nVeh(fresh.length)}`);
      o ? renderOwnership(main, id, new URLSearchParams(location.search)) : go(ownHref(id));
    } catch (e) { toast(errMsg(e), true); }
  };
  const rm = $('#orm', m.el);
  if (rm) rm.onclick = async () => {
    if (!(await confirmBox(`Remove ${esc(o.name)}? Remove its login first if it has one.`, 'Remove', true))) return;
    try { await saveOwn(o, platesOf(), ownershipsOf().filter(x => x.id !== o.id)); m.close(); toast('Ownership removed'); go(`${base()}/ownerships`); } catch (e) { toast(errMsg(e), true); }
  };
}

/* ---------------- one ownership ---------------- */
export function renderOwnership(main, id, query) {
  const o = ownershipById(id), b = base();
  if (!o) { main.innerHTML = `<h1>Ownership not found</h1><p>It may have been removed. <a data-link href="${b}/ownerships">See all ownerships</a></p>`; return; }
  document.title = `${o.name} | ${coName()} | Basix`;
  const plates = platesIn(id), codes = plates.map(p => p.code), P = S.period, f = figures(codes, P), view = viewOf(query);
  const q = `?ownership=${encodeURIComponent(id)}`;
  const per = plates.map(p => ({ p, f: figures([p.code], P) }));
  const vehicles = `<h2>Vehicles</h2><div class="tablewrap"><table class="dense"><thead><tr><th>Vehicle</th>${moneyHead()}</tr></thead><tbody>
    ${per.map(({ p, f: g }) => `<tr class="click" data-href="${plateHref(p.code)}"><td style="white-space:nowrap"><b>${esc(p.code)}</b></td>${moneyCells(g)}</tr>`).join('') || `<tr><td colspan="10" class="muted">No vehicles in this ownership yet.${office() ? ' Press Edit ownership to add them.' : ''}</td></tr>`}
    </tbody>${per.length > 1 ? `<tfoot><tr><td>${nVeh(per.length)}</td>${moneyFoot(per)}</tr></tfoot>` : ''}</table></div><p class="muted small">${EXP_NOTE}</p>`;
  const inner = view === 'entries' ? `<h2>All entries</h2>${entriesView(f.c, P, q, true)}` : view === 'profit-loss' ? plView(f.pl, `${o.name}’s vehicles`) : vatView(f, P, q, `${o.name}’s vehicles`);
  const cashName = ownCashOf(o), cb = E.ledgerBalances(f.c, '', P.to).get(E.keyOf(cashName)), cashBal = cb ? cb.close : 0;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(o.name)}</h1><p>${fleetName(o.fleet)}${o.fleet === 'third' && o.prefix ? ` | bills ${esc(o.prefix)}1001 onwards` : ''} | ${nVeh(plates.length)} | Cash account ${esc(cashName)}: <b>${fmt(cashBal)}</b>${office() ? ` | <a data-link href="${b}/ownerships">all ownerships</a>` : ''}</p></div>
    <div class="row">${plates.length ? newButtons(q) : ''}${office() ? '<button class="btn ghost" id="oedit">Edit ownership</button>' : ''}</div></div>
  ${heldBlock(heldIn(codes), false)}
  ${periodBar()}${figCards(f)}
  ${view === 'entries' ? vehicles : ''}
  ${tabsRow(ownHref(id), view)}
  ${printHead(`${o.name} | ${TITLES[view]}`)}${inner}${printFoot()}`;
  const again = () => renderOwnership(main, id, query);
  bindPeriod(main, again); bindOrder(main, again); bindHeld(main, again);
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
  const oe = $('#oedit', main); if (oe) oe.onclick = () => ownershipDialog(main, o);
}

/* ---------------- one vehicle ---------------- */
function vehicleDialog(main, p, hasEntries) {
  const owns = ownershipsOf();
  const m = modal(`<h2>Vehicle ${esc(p.code)}</h2>
    <label class="f">Ownership<select id="vown">${owns.map(o => `<option value="${esc(o.id)}" ${p.ownership === o.id ? 'selected' : ''}>${esc(o.name)} (${fleetName(o.fleet).toLowerCase()})</option>`).join('')}</select></label>
    <p class="muted small">Moving a vehicle moves all its entries with it: the new owner’s login sees them, the old owner’s login no longer does.</p>
    <div class="row" style="margin-top:16px">${hasEntries ? '<span class="muted small grow">A vehicle with entries cannot be removed.</span>' : '<button class="btn danger" id="vrm">Remove vehicle</button><span class="grow"></span>'}<button class="btn" data-close>Cancel</button><button class="btn primary" id="vsave">Save</button></div>`);
  const save = async plates => { try { await saveOwn(null, plates, ownershipsOf()); m.close(); return true; } catch (e) { toast(errMsg(e), true); return false; } };
  $('#vsave', m.el).onclick = async () => {
    const to = $('#vown', m.el).value;
    if (to !== p.ownership && hasEntries && !(await confirmBox(`Move ${esc(p.code)} and all its entries to ${esc((ownershipById(to) || {}).name || '')}?`, 'Move vehicle'))) return;
    if (await save(platesOf().map(x => x.code === p.code ? { ...x, ownership: to } : x))) { toast('Vehicle saved'); renderPlate(main, p.code, new URLSearchParams(location.search)); }
  };
  const rm = $('#vrm', m.el);
  if (rm) rm.onclick = async () => {
    if (!(await confirmBox(`Remove ${esc(p.code)} from its ownership?`, 'Remove', true))) return;
    if (await save(platesOf().filter(x => x.code !== p.code))) { toast('Vehicle removed'); go(p.ownership ? ownHref(p.ownership) : `${base()}/ownerships`); }
  };
}
export function renderPlate(main, code, query) {
  const p = platesOf().find(x => x.code === code), b = base();
  if (!p) { main.innerHTML = `<h1>Vehicle not found</h1><p>${esc(code)} is not in any number plate ownership. <a data-link href="${b}/ownerships">See all ownerships</a></p>`; return; }
  document.title = `${p.code} | ${coName()} | Basix`;
  const o = ownershipById(p.ownership), P = S.period, f = figures([code], P), view = viewOf(query);
  const q = `?plate=${encodeURIComponent(code)}`;
  const inner = view === 'entries' ? entriesView(f.c, P, q, false) : view === 'profit-loss' ? plView(f.pl, code) : vatView(f, P, q, code);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(p.code)}</h1><p>${o ? `<a data-link href="${ownHref(o.id)}">${esc(o.name)}</a> | ${fleetName(o.fleet)}` : 'Not in an ownership'}</p></div>
    <div class="row">${newButtons(q)}${office() ? '<button class="btn ghost" id="vedit">Edit vehicle</button>' : ''}</div></div>
  ${heldBlock(heldIn([code]), false)}
  ${periodBar()}${figCards(f)}${tabsRow(plateHref(code), view)}
  ${printHead(`${p.code} | ${TITLES[view]}`)}${inner}${printFoot()}`;
  const again = () => renderPlate(main, code, query);
  bindPeriod(main, again); bindOrder(main, again); bindHeld(main, again);
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
  const ve = $('#vedit', main); if (ve) ve.onclick = () => vehicleDialog(main, p, f.all > 0);
}
