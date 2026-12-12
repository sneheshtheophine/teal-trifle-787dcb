import { S, E, $, $$, esc, fmt, fmtz, fdate, drcr, ctx, st, vatReg, ccOn, coName, download, partnersOn, partnerList, partnerName, ctxFor, invalidate } from './core.js';
import { periodBar, bindPeriod, inPeriod, go, base, tableCsv, orderBtn, bindOrder } from './ui.js';
import { printHead, printFoot } from './forms.js';
import { partyPanelHtml, bindPartyPanel, partyOf, PARTY_GROUPS, noVat } from './parties.js';

const { num, r2 } = E;
export const REPORTS = [
  ['daybook', 'Day Book'], ['trial-balance', 'Trial Balance'], ['profit-loss', 'Profit & Loss'], ['balance-sheet', 'Balance Sheet'],
  ['customers', 'Customer ledgers'], ['suppliers', 'Supplier ledgers'], ['ledger', 'Ledger statement'], ['receipts-payments', 'Receipts & Payments'],
  ['vat201', 'VAT 201'], ['vat-details', 'VAT details'], ['stock', 'Stock summary'], ['cost-centres', 'Cost centre report'],
];
const titleOf = k => (REPORTS.find(r => r[0] === k) || [k, k])[1];

/* partner books (Biju / Reju / Company, or Afron's partners): pick whose P&L or balance sheet, or all side by side */
const ptOn = key => partnersOn() && !S.co.partner && (key === 'profit-loss' || key === 'balance-sheet');
const ptSide = () => new URLSearchParams(location.search).get('cols') === '1';
function ptBar(key) {
  if (!ptOn(key)) return '';
  const cur = ptSide() ? '*' : (S.partnerView || ''), b = (v, l) => `<button class="btn sm ${cur === v ? 'primary' : ''}" data-ptv="${esc(v)}">${esc(l)}</button>`;
  return `<div class="row noprint" style="gap:6px;margin:0 0 10px;flex-wrap:wrap"><span class="small muted">Books:</span>${b('', 'Combined')}${partnerList().map(p => b(p.code, p.name)).join('')}${b('*', 'All side by side')}</div>`;
}
function bindPtBar(main, key) {
  $$('[data-ptv]', main).forEach(x => x.onclick = () => { const v = x.dataset.ptv;
    if (v === '*') return go(`${base()}/reports/${key}?cols=1`);
    S.partnerView = v; invalidate(); const sel = document.getElementById('ptview'); if (sel) sel.value = v; go(`${base()}/reports/${key}`); });
}
const ptViews = () => [...partnerList().map(p => [p.code, p.name]), ['', 'Combined']];
function sideBySide(key) {   // one column per partner, plus combined
  const P = S.period, V = ptViews(), C = V.map(([v]) => ctxFor(v));
  const cell = (x, cls = '') => `<td class="n ${x < 0 ? 'neg' : ''} ${cls}">${fmt(x)}</td>`;
  const headRow = first => `<tr><th>${first}</th>${V.map(([, n]) => `<th class="n">${esc(n)}</th>`).join('')}</tr>`;
  if (key === 'profit-loss') {
    const pl = C.map(c => E.profitAndLoss(c, P.from, P.to));
    const sec = name => { const names = [...new Set(pl.flatMap(p => p.sec[name].map(r => r.name)))]; if (!names.length) return '';
      const val = (p, n) => (p.sec[name].find(r => r.name === n) || { amount: 0 }).amount;
      return `<tr class="grp"><td colspan="${V.length + 1}">${name}</td></tr>` + names.map(n => `<tr class="click" data-go="${lnk(n)}"><td>&emsp;${esc(n)}</td>${pl.map(p => cell(val(p, n))).join('')}</tr>`).join(''); };
    const line = (l, f, cls = 'total') => `<tr class="${cls}"><td>${l}</td>${pl.map(p => cell(f(p))).join('')}</tr>`;
    const stock = pl.some(p => p.hasStock);
    return `<div class="tablewrap"><table><thead>${headRow('Particulars')}</thead><tbody>
      ${sec('Revenue')}${line('Total revenue', p => p.revenue)}${stock ? line('Opening stock', p => p.Sf, '') : ''}${sec('Direct costs')}${stock ? line('Less closing stock', p => -p.St, '') : ''}
      ${line('Gross profit', p => p.gross)}${sec('Other income')}${sec('Indirect expenses')}${line('Net profit / (loss)', p => p.net)}</tbody></table></div>`;
  }
  const bs = C.map(c => E.balanceSheet(c, P.to));
  const part = k => { const keyOf = r => r.group + '\u0001' + r.name, seen = new Map();
    for (const b of bs) for (const r of b[k]) if (!seen.has(keyOf(r))) seen.set(keyOf(r), r);
    let g = ''; return [...seen.values()].map(r => { const h = r.group !== g ? `<tr class="grp"><td colspan="${V.length + 1}">${esc(r.group)}</td></tr>` : ''; g = r.group;
      return h + `<tr class="click" data-go="${lnk(r.name)}"><td>&emsp;${esc(r.name)}</td>${bs.map(b => cell((b[k].find(x => keyOf(x) === keyOf(r)) || { amount: 0 }).amount)).join('')}</tr>`; }).join(''); };
  return `<div class="tablewrap"><table><thead>${headRow('Liabilities and capital')}</thead><tbody>${part('liabilities')}${part('equity')}</tbody><tfoot><tr><td>Total</td>${bs.map(b => cell(b.tl)).join('')}</tr></tfoot></table></div><br>
    <div class="tablewrap"><table><thead>${headRow('Assets')}</thead><tbody>${part('assets')}</tbody><tfoot><tr><td>Total</td>${bs.map(b => cell(b.ta)).join('')}</tr></tfoot></table></div>`;
}
function shell(main, key, inner, opts = {}) {
  if (ptOn(key) && ptSide()) inner = sideBySide(key);
  const who = ptOn(key) ? (ptSide() ? ' · all books side by side' : ` · ${S.partnerView ? esc(partnerName(S.partnerView)) + "'s books" : 'combined'}`) : '';
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(titleOf(key))}</h1><p>${esc(coName())}${who}</p></div>
    <div class="row"><button class="btn" onclick="window.print()">Print</button>${opts.csv === false ? '' : '<button class="btn" id="csv">Download CSV</button>'}</div></div>
    ${opts.noPeriod ? '' : periodBar({ asAt: opts.asAt })}${ptBar(key)}${printHead(titleOf(key) + (who ? ' — ' + (ptSide() ? 'side by side' : S.partnerView ? partnerName(S.partnerView) : 'combined') : ''))}${inner}${printFoot()}`;
  bindPeriod(main, () => renderReport(main, key, opts.query)); bindPtBar(main, key);
  const c = $('#csv', main); if (c) c.onclick = () => { if (typeof opts.csv === 'function') return download(`${S.co.key}-${key}-${S.period.to || 'all'}.csv`, opts.csv(), 'text/csv'); const t = $('table', main); if (t) download(`${S.co.key}-${key}-${S.period.to || 'all'}.csv`, tableCsv(t), 'text/csv'); };
  $$('[data-go]', main).forEach(el => el.onclick = () => go(el.dataset.go));
}
const lnk = name => `${base()}/reports/ledger?name=${encodeURIComponent(name)}`;
/* New-entry buttons on a ledger. Each entry opens pre-filled and Save comes back to this ledger. */
function ledgerActions(L) {
  if (!L || !L.name || S.co.rpOnly || S.co.ownership) return '';
  const n = encodeURIComponent(L.name), led = `ledger=${n}`;
  const b = (href, label, primary) => `<a class="btn ${primary ? 'primary' : ''} sm" data-link href="${base()}${href}">${label}</a>`;
  let h = '';
  if (L.group === 'Receivables') h = b(`/sales/new?party=${n}&${led}`, '+ Invoice') + b(`/receipts/new?party=${n}&${led}`, '+ Receipt')
    + b(`/journals/new?jl=${n}&${led}`, '+ Credit note') + b(`/engagements?id=new&party=${n}`, '+ Engagement letter') + b(`/receipts/new?party=${n}&settle=1&${led}`, 'Settle', true);
  else if (L.group === 'Payables') h = b(`/purchases/new?party=${n}&${led}`, '+ Bill') + b(`/payments/new?party=${n}&${led}`, '+ Payment')
    + b(`/journals/new?jl=${n}&${led}`, '+ Debit note') + b(`/payments/new?party=${n}&settle=1&${led}`, 'Settle', true);
  else if (L.group === 'Cash & bank' || L.group === 'Credit cards') h = b(`/receipts/new?cash=${n}&${led}`, '+ Receipt') + b(`/payments/new?cash=${n}&${led}`, '+ Payment')
    + b(`/contra/new?cash=${n}&${led}`, '+ Contra');
  else h = b(`/journals/new?jl=${n}&${led}`, '+ Journal');
  return `<div class="row noprint ledacts" style="gap:8px;flex-wrap:wrap;margin:6px 0 12px">${h}</div>`;
}

export function renderReport(main, key, query) {
  const c = ctx(), P = S.period;
  switch (key) {
    case 'daybook': {
      const docs = c.acc.filter(x => inPeriod(x.d.date, P)).sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '') || a.d.type.localeCompare(b.d.type));
      let dr = 0, cr = 0;
      const rows = docs.map(x => {
        const ps = E.postings(x.d); dr += ps.reduce((s, p) => s + p.dr, 0); cr += ps.reduce((s, p) => s + p.cr, 0);
        return `<tr class="click" data-go="${base()}/${E.TYPES[x.d.type].page}/${x.id}"><td>${fdate(x.d.date)}</td><td>${E.TYPES[x.d.type].label}</td><td>${esc(x.d.number)}</td><td class="wrap">${esc(x.d.party || x.d.description || '')}</td><td></td><td></td></tr>`
          + ps.map(p => `<tr class="sub"><td></td><td></td><td></td><td>${p.dr ? '' : '&emsp;'}${esc(p.ledger)}</td><td class="n">${fmtz(p.dr)}</td><td class="n">${fmtz(p.cr)}</td></tr>`).join('');
      }).join('');
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">No entries in this period.</td></tr>'}</tbody><tfoot><tr><td colspan="4">${docs.length} entries</td><td class="n">${fmt(dr)}</td><td class="n">${fmt(cr)}</td></tr></tfoot></table></div>`);
    }
    case 'trial-balance': {
      const tb = E.trialBalance(c, P.from, P.to); let g = '';
      const rows = tb.rows.map(r => { const h = r.group !== g ? `<tr class="grp"><td colspan="3">${esc(r.group)}</td></tr>` : ''; g = r.group; return h + `<tr class="click" data-go="${lnk(r.name)}"><td>${esc(r.name)}</td><td class="n">${fmtz(r.dr)}</td><td class="n">${fmtz(r.cr)}</td></tr>`; }).join('');
      const ok = Math.abs(tb.tdr - tb.tcr) < 0.01;
      return shell(main, key, `${ok ? '' : `<div class="note err">Debit and credit differ by ${fmt(Math.abs(tb.tdr - tb.tcr))}. Check opening balances in Ledgers.</div>`}<div class="tablewrap"><table><thead><tr><th>Ledger</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Total</td><td class="n">${fmt(tb.tdr)}</td><td class="n">${fmt(tb.tcr)}</td></tr></tfoot></table></div>`);
    }
    case 'profit-loss': {
      const p = E.profitAndLoss(c, P.from, P.to);
      const sec = (name, list) => list.length ? `<tr class="grp"><td colspan="2">${name}</td></tr>` + list.map(r => `<tr class="click" data-go="${lnk(r.name)}"><td>&emsp;${esc(r.name)}</td><td class="n">${fmt(r.amount)}</td></tr>`).join('') : '';
      const line = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="n ${v < 0 ? 'neg' : ''}">${fmt(v)}</td></tr>`;
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>Particulars</th><th class="n">AED</th></tr></thead><tbody>
        ${sec('Revenue', p.sec['Revenue'])}${line('Total revenue', p.revenue, 'total')}
        ${p.hasStock ? line('Opening stock', p.Sf) : ''}${sec('Direct costs', p.sec['Direct costs'])}${p.hasStock ? line('Less closing stock', -p.St) : ''}
        ${line('Gross profit', p.gross, 'total')}
        ${sec('Other income', p.sec['Other income'])}${sec('Indirect expenses', p.sec['Indirect expenses'])}
        ${line(p.net >= 0 ? 'Net profit' : 'Net loss', p.net, 'total')}</tbody></table></div>`);
    }
    case 'balance-sheet': {
      const b = E.balanceSheet(c, P.to);
      const part = (list) => { let g = ''; return list.map(r => { const h = r.group !== g ? `<tr class="grp"><td colspan="2">${esc(r.group)}</td></tr>` : ''; g = r.group; return h + `<tr class="click" data-go="${lnk(r.name)}"><td>&emsp;${esc(r.name)}</td><td class="n ${r.amount < 0 ? 'neg' : ''}">${fmt(r.amount)}</td></tr>`; }).join(''); };
      const ok = Math.abs(b.ta - b.tl) < 0.01;
      return shell(main, key, `${ok ? '' : `<div class="note err">The balance sheet is out by ${fmt(Math.abs(b.ta - b.tl))}. Set opening balances in Ledgers.</div>`}
      <div class="tablewrap"><table><thead><tr><th>Liabilities and capital</th><th class="n">AED</th></tr></thead><tbody>${part(b.liabilities)}${part(b.equity)}</tbody><tfoot><tr><td>Total</td><td class="n">${fmt(b.tl)}</td></tr></tfoot></table></div><br>
      <div class="tablewrap"><table><thead><tr><th>Assets</th><th class="n">AED</th></tr></thead><tbody>${part(b.assets)}</tbody><tfoot><tr><td>Total</td><td class="n">${fmt(b.ta)}</td></tr></tfoot></table></div>`, { asAt: true });
    }
    case 'customers': case 'suppliers': {
      const grp = key === 'customers' ? 'Receivables' : 'Payables';
      const bal = E.ledgerBalances(c, P.from, P.to);
      const outs = E.outstandingTied(c).filter(o => o.type === (key === 'customers' ? 'sales' : 'purchase') && o.due_amt > 0.004);
      const rows = [...bal.values()].filter(r => r.L.group === grp && (Math.abs(r.close) > 0.004 || r.dr || r.cr)).sort((a, b) => a.L.name.localeCompare(b.L.name));
      const tot = k => r2(rows.reduce((s, r) => s + r[k], 0));
      const over = name => { const t = new Date().toISOString().slice(0, 10); const o = outs.filter(x => E.keyOf(x.party) === E.keyOf(name) && x.due && x.due < t); return o.length ? ` <span class="badge red">${o.length} overdue</span>` : ''; };
      const lim = name => { const p = partyOf(name); if (!p || p.creditLimit === '' || p.creditLimit == null) return ''; const o = key === 'customers' ? bal.get(E.keyOf(name)).close : -bal.get(E.keyOf(name)).close; return `${fmt(p.creditLimit)}${o - num(p.creditLimit) > 0.004 ? ' <span class="badge red">over</span>' : ''}`; };
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>${key === 'customers' ? 'Customer' : 'Supplier'}</th><th>TRN</th><th class="n">Credit limit</th><th class="n">Opening</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Closing</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="click" data-go="${lnk(r.L.name)}"><td>${esc(r.L.name)}${over(r.L.name)}</td><td class="small">${esc((partyOf(r.L.name) || {}).trn || '')}</td><td class="n">${lim(r.L.name)}</td><td class="n">${drcr(r.open)}</td><td class="n">${fmtz(r.dr)}</td><td class="n">${fmtz(r.cr)}</td><td class="n">${drcr(r.close)}</td></tr>`).join('') || `<tr><td colspan="7" class="muted">No ${key} with credit transactions.</td></tr>`}
      </tbody><tfoot><tr><td colspan="3">Total</td><td class="n">${drcr(tot('open'))}</td><td class="n">${fmt(tot('dr'))}</td><td class="n">${fmt(tot('cr'))}</td><td class="n">${drcr(tot('close'))}</td></tr></tfoot></table></div>
      <p class="muted small">Cash ${key === 'customers' ? 'sales' : 'purchases'} go straight to cash or bank, so they do not appear here. Open a name for the full statement. Names, TRNs, terms and credit limits are kept in <a data-link href="${base()}/parties">Customers and suppliers</a>.</p>`);
    }
    case 'ledger': {
      const name = query.get('name') || '';
      const names = [...c.ledgers.values()].map(L => L.name).sort((a, b) => a.localeCompare(b));
      let inner = `<div class="row noprint" style="margin-bottom:12px"><input id="lname" list="dl-led" value="${esc(name)}" placeholder="Type a ledger name" style="max-width:380px"><button class="btn primary" id="lgo">Show</button>${name ? orderBtn() : ''}</div><datalist id="dl-led">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
      if (name) {
        const s = E.ledgerStatement(c, name, P.from, P.to);
        inner += `<h2>${esc(s.L.name)} <span class="badge">${esc(s.L.group || '')}</span></h2>${ledgerActions(s.L)}${PARTY_GROUPS.includes(s.L.group) ? partyPanelHtml(s.L.name, s.L.group) : ''}<div class="tablewrap"><table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>
        ${S.newestFirst ? `<tr><td colspan="6"><b>Closing balance</b></td><td class="n"><b>${drcr(s.close)}</b></td></tr>` : `<tr><td colspan="6"><b>Opening balance</b></td><td class="n">${drcr(s.open)}</td></tr>`}
        ${(S.newestFirst ? [...s.rows].reverse() : s.rows).map(r => `<tr class="click" data-go="${base()}/${E.TYPES[r.type].page}/${r.id}?ledger=${encodeURIComponent(s.L.name)}"><td>${fdate(r.date)}</td><td>${E.TYPES[r.type].label}</td><td>${esc(r.number)}</td><td class="wrap">${esc(PARTY_GROUPS.includes(s.L.group) ? noVat(r.against) : r.against)}${r.narration && !(PARTY_GROUPS.includes(s.L.group) && (r.type === 'sales' || r.type === 'purchase')) ? `<br><span class="muted small">${esc(r.narration)}</span>` : ''}</td><td class="n">${fmtz(r.dr)}</td><td class="n">${fmtz(r.cr)}</td><td class="n">${drcr(r.bal)}</td></tr>`).join('')}
        ${S.newestFirst ? `<tr><td colspan="6"><b>Opening balance</b></td><td class="n">${drcr(s.open)}</td></tr>` : ''}
        </tbody><tfoot><tr><td colspan="4">${S.newestFirst ? 'Totals and closing balance' : 'Closing balance'}</td><td class="n">${fmt(s.tdr)}</td><td class="n">${fmt(s.tcr)}</td><td class="n">${drcr(s.close)}</td></tr></tfoot></table></div>`;
      }
      shell(main, key, inner, { query });
      bindOrder(main, () => renderReport(main, key, query));
      if (name) { const Lg = E.ledgerOf(c, name); if (PARTY_GROUPS.includes(Lg.group)) bindPartyPanel(main, Lg.name, Lg.group, () => renderReport(main, key, query)); }
      const show = () => go(lnk($('#lname', main).value.trim()));
      $('#lgo', main).onclick = show; $('#lname', main).onkeydown = e => { if (e.key === 'Enter') show(); };
      return;
    }
    case 'receipts-payments': {
      const cash = E.ledgersIn(c, 'Cash & bank'), cards = E.ledgersIn(c, 'Credit cards'), all = [...cash, ...cards];
      const want = query.get('account') || '', pick = all.find(n => E.keyOf(n) === E.keyOf(want)) || '';
      const one = !!pick, r = E.receiptsPayments(c, one ? [pick] : all, P.from, P.to);
      const opt = n => `<option value="${esc(n)}" ${n === pick ? 'selected' : ''}>${esc(n)}</option>`;
      let inner = `<div class="row noprint" style="margin-bottom:12px"><label for="rpacc" class="muted">Account</label><select id="rpacc" style="max-width:380px"><option value="">All cash, bank and card accounts</option>${cash.length ? `<optgroup label="Cash &amp; bank">${cash.map(opt).join('')}</optgroup>` : ''}${cards.length ? `<optgroup label="Credit cards">${cards.map(opt).join('')}</optgroup>` : ''}</select></div>`;
      inner += `<h2>${esc(one ? pick : 'All cash, bank and card accounts')}${one ? ` <span class="badge">${esc(E.ledgerOf(c, pick).group || '')}</span>` : ''}</h2>
      <div class="figs"><div class="fig"><div class="v">${drcr(r.open)}</div><div class="l">Opening balance</div></div><div class="fig"><div class="v">${fmt(r.tr)}</div><div class="l">${r.receipts.length} receipts</div></div><div class="fig"><div class="v">${fmt(r.tp)}</div><div class="l">${r.payments.length} payments</div></div><div class="fig"><div class="v ruled">${drcr(r.close)}</div><div class="l">Closing balance</div></div></div>`;
      if (!one && all.length) {
        const bal = E.ledgerBalances(c, P.from, P.to), b = n => bal.get(E.keyOf(n)) || { open: 0, dr: 0, cr: 0, close: 0 };
        inner += `<div class="tablewrap" style="margin-bottom:18px"><table><thead><tr><th>Account</th><th class="n">Opening</th><th class="n">Receipts</th><th class="n">Payments</th><th class="n">Closing</th></tr></thead><tbody>
        ${[['Cash & bank', cash], ['Credit cards', cards]].filter(([, l]) => l.length).map(([g, l]) => `<tr class="grp"><td colspan="5">${esc(g)}</td></tr>` + l.map(n => { const x = b(n); return `<tr class="click" data-go="${base()}/reports/receipts-payments?account=${encodeURIComponent(n)}"><td>&emsp;${esc(n)}</td><td class="n">${drcr(x.open)}</td><td class="n">${fmtz(x.dr)}</td><td class="n">${fmtz(x.cr)}</td><td class="n">${drcr(x.close)}</td></tr>`; }).join('')).join('')}
        </tbody></table></div><p class="muted small">Account receipts and payments include transfers between your own accounts. The combined report below leaves those transfers out. Open an account to see its receipts, payments and balance.</p>`;
      }
      // Two-sided account: the opening and closing balances sit on whichever side keeps both totals equal.
      const oDr = r.open > 0 ? r.open : 0, oCr = r.open < 0 ? -r.open : 0, cDr = r.close > 0 ? r.close : 0, cCr = r.close < 0 ? -r.close : 0;
      const side = (list, title) => `<div class="tablewrap"><table><thead><tr><th>Date</th><th>${title}</th>${one ? '' : '<th>Account</th>'}<th class="n">Amount</th></tr></thead><tbody>`;
      const ret = `ret=${encodeURIComponent('/reports/receipts-payments' + (one ? `?account=${encodeURIComponent(pick)}` : ''))}`;
      const line = x => `<tr class="click" data-go="${base()}/${E.TYPES[x.type].page}/${x.id}?${ret}"><td class="nowrap">${fdate(x.date)}</td><td class="wrap">${esc(x.against || x.account)}<br><span class="muted small">${E.TYPES[x.type].label} ${esc(x.number || '')}${x.narration ? ` · ${esc(x.narration)}` : ''}</span></td>${one ? '' : `<td class="wrap small">${esc(x.account)}</td>`}<td class="n">${fmt(x.amount)}</td></tr>`;
      const bline = (l, v) => v ? `<tr><td></td><td><b>${l}</b></td>${one ? '' : '<td></td>'}<td class="n"><b>${fmt(v)}</b></td></tr>` : '';
      const span = one ? 2 : 3, empty = t => `<tr><td colspan="${span + 1}" class="muted">No ${t} in this period.</td></tr>`;
      const nf = S.newestFirst, rv = a => nf ? [...a].reverse() : a;
      const recOpen = bline('Opening balance', oDr), recClose = bline(one && cards.includes(pick) ? 'Closing balance (card due)' : 'Closing balance (overdrawn)', cCr);
      const payOpen = bline(one && cards.includes(pick) ? 'Opening balance (card due)' : 'Opening balance (overdrawn)', oCr), payClose = bline('Closing balance', cDr);
      if (one && !S.co.ownership) {
        const p = encodeURIComponent(pick), bb = (t, l) => `<a class="btn sm" data-link href="${base()}/${t}/new?cash=${p}&${ret}">${l}</a>`;
        inner += `<div class="row noprint" style="gap:8px;flex-wrap:wrap;margin:0 0 12px">${bb('receipts', '+ Receipt')}${bb('payments', '+ Payment')}${S.co.rpOnly && !S.co.rpContra ? '' : bb('contra', '+ Contra')}${orderBtn()}</div>`;
      } else inner += `<div class="row noprint" style="margin:0 0 12px">${orderBtn()}</div>`;
      inner += `<div class="rp2"><div><h3>Receipts</h3>${side(r.receipts, 'Received from')}${nf ? recClose : recOpen}${rv(r.receipts).map(line).join('') || empty('receipts')}${nf ? recOpen : recClose}
        </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(r2(oDr + r.tr + cCr))}</td></tr></tfoot></table></div></div>
        <div><h3>Payments</h3>${side(r.payments, 'Paid to')}${nf ? payClose : payOpen}${rv(r.payments).map(line).join('') || empty('payments')}${nf ? payOpen : payClose}
        </tbody><tfoot><tr><td colspan="${span}">Total</td><td class="n">${fmt(r2(oCr + r.tp + cDr))}</td></tr></tfoot></table></div></div></div>
        ${all.length ? '' : '<p class="muted">No cash, bank or credit card ledgers yet. Set their group in Ledgers.</p>'}`;
      const csvRow = a => a.map(v => { const t = String(v ?? ''); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(',');
      const csv = () => [csvRow(['Side', 'Date', 'Type', 'No.', 'Particulars', 'Account', 'Narration', 'Amount']), csvRow(['', '', '', '', 'Opening balance', one ? pick : 'All', '', r.open]),
        ...r.receipts.map(x => csvRow(['Receipt', x.date, E.TYPES[x.type].label, x.number, x.against, x.account, x.narration, x.amount])),
        ...r.payments.map(x => csvRow(['Payment', x.date, E.TYPES[x.type].label, x.number, x.against, x.account, x.narration, -x.amount])),
        csvRow(['', '', '', '', 'Closing balance', one ? pick : 'All', '', r.close])].join('\r\n');
      shell(main, key, inner, { query, csv });
      bindOrder(main, () => renderReport(main, key, query));
      $('#rpacc', main).onchange = e => go(`${base()}/reports/receipts-payments${e.target.value ? `?account=${encodeURIComponent(e.target.value)}` : ''}`);
      return;
    }
    case 'vat201': {
      if (!vatReg()) return shell(main, key, `<div class="note warn">${esc(coName())} is not VAT registered, so there is no VAT return. Switch on “VAT registered” in Settings if that has changed.</div>`, { csv: false });
      const v = E.vat201(c, P.from, P.to);
      const names = { 'ABU DHABI': '1a Abu Dhabi', 'DUBAI': '1b Dubai', 'SHARJAH': '1c Sharjah', 'AJMAN': '1d Ajman', 'UMM AL QUWAIN': '1e Umm Al Quwain', 'RAS AL KHAIMAH': '1f Ras Al Khaimah', 'FUJAIRAH': '1g Fujairah' };
      const row = (l, a, t, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="n">${a === null ? '' : fmt(a)}</td><td class="n">${t === null ? '' : fmt(t)}</td></tr>`;
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>VAT on sales and all other outputs</th><th class="n">Amount (AED)</th><th class="n">VAT (AED)</th></tr></thead><tbody>
      ${E.EMIRATES.map(e => row(`Standard rated supplies in ${names[e]}`, v.box1[e].amount, v.box1[e].vat)).join('')}
      ${row('2 Tax refunds provided to tourists', 0, 0)}${row('3 Supplies subject to reverse charge', 0, 0)}
      ${row('4 Zero rated supplies', v.zero, null)}${row('5 Exempt supplies', v.exempt, null)}
      ${row('6 Goods imported into the UAE', 0, 0)}${row('7 Adjustments to goods imported', 0, 0)}
      ${row('8 Totals', v.total8.amount, v.total8.vat, 'total')}
      <tr class="grp"><td colspan="3">VAT on expenses and all other inputs</td></tr>
      ${row('9 Standard rated expenses', v.exp9.amount, v.exp9.vat)}${row('10 Supplies subject to reverse charge', 0, 0)}
      ${row('11 Totals', v.exp9.amount, v.exp9.vat, 'total')}
      <tr class="grp"><td colspan="3">Net VAT due</td></tr>
      ${row('12 Total value of due tax for the period', null, v.due)}${row('13 Total value of recoverable tax for the period', null, v.rec)}
      ${row(v.payable >= 0 ? '14 Payable tax for the period' : '14 Refundable tax for the period', null, Math.abs(v.payable), 'total')}
      </tbody></table></div><p class="muted small">Box 1 uses the customer’s emirate on each invoice, or ${esc(E.emirateOf(st().emirate) || 'the company’s emirate')} when blank. Boxes 2, 3, 6, 7 and 10 need manual figures if they apply. Check against the FTA portal before filing.</p>`);
    }
    case 'vat-details': {
      const rows = E.vatDetails(c, P.from, P.to); let g = '';
      const sub = t => rows.filter(r => t.includes(r.type));
      const tot = (list, k) => r2(list.reduce((s, r) => s + r[k], 0));
      const cat = { standard: 'Standard 5%', zero: 'Zero-rated', exempt: 'Exempt', out: 'Out of scope' };
      const body = rows.map(r => { const h = r.type !== g ? `<tr class="grp"><td colspan="9">${r.type === 'sales' ? 'Sales (output VAT)' : r.type === 'purchase' ? 'Purchases (input VAT)' : 'Expenses paid directly (input VAT)'}</td></tr>` : ''; g = r.type; return h + `<tr class="click" data-go="${base()}/${E.TYPES[r.type].page}/${r.id}"><td>${fdate(r.date)}</td><td>${esc(r.number)}</td><td class="wrap">${esc(r.party)}</td><td>${esc(r.trn)}</td><td>${esc(r.emirate)}</td><td>${cat[r.cat]}</td><td class="n">${fmt(r.net)}</td><td class="n">${fmtz(r.vat)}</td><td class="n">${fmt(r.total)}</td></tr>`; }).join('');
      const s = sub(['sales']), p = sub(['purchase', 'payment']);
      return shell(main, key, `<div class="figs"><div class="fig"><div class="v">${fmt(tot(s, 'vat'))}</div><div class="l">Output VAT on ${s.length} sales</div></div><div class="fig"><div class="v">${fmt(tot(p, 'vat'))}</div><div class="l">Input VAT on ${p.length} bills</div></div><div class="fig"><div class="v ruled">${fmt(tot(s, 'vat') - tot(p, 'vat'))}</div><div class="l">Net VAT</div></div></div>
      <div class="tablewrap"><table><thead><tr><th>Date</th><th>No.</th><th>Party</th><th>TRN</th><th>Emirate</th><th>Category</th><th class="n">Net</th><th class="n">VAT</th><th class="n">Total</th></tr></thead><tbody>${body || '<tr><td colspan="9" class="muted">Nothing in this period.</td></tr>'}</tbody></table></div>
      ${p.filter(r => r.vat > 0 && !r.trn).length ? `<p class="small"><span class="badge amber">${p.filter(r => r.vat > 0 && !r.trn).length} bills with VAT have no supplier TRN.</span> Input VAT is only recoverable with a valid tax invoice.</p>` : ''}`);
    }
    case 'stock': {
      const s = E.stockAt(S.co.docs, P.to);
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>Item</th><th>Unit</th><th class="n">Opening</th><th class="n">In</th><th class="n">Out</th><th class="n">Closing</th><th>In packs</th><th class="n">Avg cost</th><th class="n">Value</th></tr></thead><tbody>
      ${s.rows.sort((a, b) => a.item.d.name.localeCompare(b.item.d.name)).map(r => `<tr class="click ${num(r.item.d.reorder) && r.qty <= num(r.item.d.reorder) ? 'neg' : ''}" data-go="${base()}/items"><td>${esc(r.item.d.name)}${num(r.item.d.reorder) && r.qty <= num(r.item.d.reorder) ? ' <span class="badge red">Reorder</span>' : ''}</td><td>${esc(r.item.d.unit || '')}</td><td class="n">${r2(r.open)}</td><td class="n">${r2(r.inQ)}</td><td class="n">${r2(r.outQ)}</td><td class="n">${r.qty}</td><td>${esc(E.packText(r.qty, r.item.d))}</td><td class="n">${fmt(r.avg)}</td><td class="n">${fmt(r.value)}</td></tr>`).join('') || `<tr><td colspan="9" class="muted">No stock items yet. Add them under Items.</td></tr>`}
      </tbody><tfoot><tr><td colspan="8">Closing stock value (average cost)</td><td class="n">${fmt(s.total)}</td></tr></tfoot></table></div>`, { asAt: true });
    }
    case 'cost-centres': {
      if (!ccOn()) return shell(main, key, `<div class="note">Cost centres are off for this company. Switch them on in Settings.</div>`, { csv: false });
      const rows = E.costCentreReport(c, P.from, P.to);
      return shell(main, key, `<div class="tablewrap"><table><thead><tr><th>Cost centre</th><th class="n">Income</th><th class="n">Expenses</th><th class="n">Net</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.name)}</td><td class="n">${fmt(r.income)}</td><td class="n">${fmt(r.expense)}</td><td class="n ${r.net < 0 ? 'neg' : ''}">${fmt(r.net)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No income or expenses in this period.</td></tr>'}
      </tbody></table></div>`);
    }
    default: main.innerHTML = '<h1>Report not found</h1>';
  }
}
