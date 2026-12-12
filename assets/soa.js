// Statement of accounts: customer and supplier balances in one place, each with its statement, and "Settle bills":
// tick a party's pending invoices or bills (full or part amounts) and go straight to a receipt or payment that settles them.
import { S, E, $, $$, esc, fmt, fdate, today, toast, ctx, coName } from './core.js';
import { go, base } from './ui.js';
import { partyOf } from './parties.js';

const { num, r2, keyOf, clean } = E;
const SIDE = {
  customer: { grp: 'Receivables', bill: 'sales', label: 'Customer', many: 'Customers', doc: 'invoice', docs: 'invoices', act: 'Take receipt', page: 'receipts', sign: 1 },
  supplier: { grp: 'Payables', bill: 'purchase', label: 'Supplier', many: 'Suppliers', doc: 'bill', docs: 'bills', act: 'Make payment', page: 'payments', sign: -1 },
};
const pend = (side, party) => { const W = SIDE[side], pk = party ? keyOf(party) : null;
  return E.outstanding(ctx()).filter(o => o.type === W.bill && o.due_amt > 0.004 && (!pk || keyOf(o.party) === pk) && !E.settleOf((S.co.byId.get(o.id) || { d: {} }).d))
    .sort((a, b) => (a.date || '').localeCompare(b.date || '')); };

export function renderSoa(main, query) {
  const tab = ['customer', 'supplier', 'settle'].includes(query.get('tab')) ? query.get('tab') : 'customer';
  document.title = `Statement of accounts | ${coName()} | Basix`;
  const url = (t, extra = '') => `${base()}/soa?tab=${t}${extra}`;
  const tabs = `<div class="row noprint" style="gap:6px;margin-bottom:12px">${[['customer', 'Customer SOA'], ['supplier', 'Supplier SOA'], ['settle', 'Settle bills']].map(([k, l]) => `<a class="btn ${tab === k ? 'primary' : ''}" data-link href="${url(k)}">${l}</a>`).join('')}</div>`;
  const head = `<div class="pagehead"><div class="grow"><h1>Statement of accounts</h1><p>${esc(coName())} · balances as on ${fdate(today())}</p></div></div>${tabs}`;
  if (tab === 'settle') return settle(main, head, query);
  const W = SIDE[tab], bal = E.ledgerBalances(ctx(), null, today()), t0 = today();
  const outs = pend(tab), byP = new Map();
  for (const o of outs) { const k = keyOf(o.party), r = byP.get(k) || { n: 0, due: 0, over: 0 }; r.n++; r.due = r2(r.due + o.due_amt); if (o.due && o.due < t0) r.over = r2(r.over + o.due_amt); byP.set(k, r); }
  const rows = [...bal.values()].filter(r => r.L.group === W.grp && (Math.abs(r.close) > 0.004 || byP.has(keyOf(r.L.name)))).map(r => ({ name: r.L.name, close: r2(r.close * W.sign), p: byP.get(keyOf(r.L.name)) || { n: 0, due: 0, over: 0 } }))
    .sort((a, b) => b.close - a.close || a.name.localeCompare(b.name));
  const T = k => r2(rows.reduce((s, r) => s + (k === 'close' ? r.close : r.p[k]), 0));
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:8px;margin-bottom:8px"><input id="sfind" type="search" placeholder="🔍 Search ${W.many.toLowerCase()}" style="max-width:300px"><span class="small muted" id="scount"></span></div>
    <div class="tablewrap"><table><thead><tr><th>${W.label}</th><th>TRN</th><th class="n">Balance (${tab === 'customer' ? 'they owe' : 'we owe'})</th><th class="n">Pending ${W.docs}</th><th class="n">Pending amount</th><th class="n">Overdue</th><th class="noprint"></th></tr></thead><tbody>
    ${rows.map(r => `<tr data-n="${esc(r.name.toLowerCase())}"><td><b>${esc(r.name)}</b></td><td class="small">${esc((partyOf(r.name) || {}).trn || '')}</td><td class="n ${r.close < 0 ? 'neg' : ''}">${fmt(r.close)}${r.close < 0 ? ' <span class="small muted">advance</span>' : ''}</td><td class="n">${r.p.n || ''}</td><td class="n">${r.p.due ? fmt(r.p.due) : ''}</td><td class="n">${r.p.over ? `<span class="badge red">${fmt(r.p.over)}</span>` : ''}</td>
      <td class="noprint nowrap"><a class="btn sm" data-link href="${base()}/statement?name=${encodeURIComponent(r.name)}">Statement</a>${r.p.n ? ` <a class="btn sm primary" data-link href="${url('settle', `&side=${tab}&party=${encodeURIComponent(r.name)}`)}">Settle</a>` : ''}</td></tr>`).join('') || `<tr><td colspan="7" class="muted">No ${W.many.toLowerCase()} with a balance.</td></tr>`}
    </tbody><tfoot><tr><td colspan="2">Total (${rows.length})</td><td class="n">${fmt(T('close'))}</td><td class="n">${T('n') || ''}</td><td class="n">${fmt(T('due'))}</td><td class="n">${fmt(T('over'))}</td><td class="noprint"></td></tr></tfoot></table></div>
    <p class="small muted">Balance is the ledger balance (it includes opening balances and any amount received or paid on account). Pending amount is what is still open on each ${W.doc}. Press Statement for the full statement, to print or send as PDF.</p>`;
  const f = $('#sfind', main); f.oninput = () => { const q = f.value.trim().toLowerCase(); let n = 0; $$('tbody tr[data-n]', main).forEach(tr => { const h = !q || tr.dataset.n.includes(q); tr.style.display = h ? '' : 'none'; if (h) n++; }); $('#scount', main).textContent = q ? `${n} found` : ''; };
  f.focus();
}

function settle(main, head, query) {
  const side = query.get('side') === 'supplier' ? 'supplier' : 'customer', W = SIDE[side], party = clean(query.get('party') || '');
  const names = [...new Set(pend(side).map(o => o.party))].sort((a, b) => a.localeCompare(b));
  const bills = party ? pend(side, party) : [], t0 = today();
  main.innerHTML = `${head}
    <div class="panel" style="padding:12px 14px">
      <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
        <label class="f" style="max-width:220px">Settle for<select id="sside"><option value="customer" ${side === 'customer' ? 'selected' : ''}>Customer (take receipt)</option><option value="supplier" ${side === 'supplier' ? 'selected' : ''}>Supplier (make payment)</option></select></label>
        <label class="f" style="flex:1;min-width:240px">${W.label}<input id="sparty" list="dl-sp" value="${esc(party)}" placeholder="Type or choose a ${W.label.toLowerCase()} with pending ${W.docs}" autocomplete="off"></label>
        <datalist id="dl-sp">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <button class="btn" id="sshow">Show pending ${W.docs}</button></div>
      <p class="small muted" style="margin:6px 0 0">${names.length} ${W.label.toLowerCase()}${names.length === 1 ? '' : 's'} with pending ${W.docs}.</p></div>
    ${party ? (bills.length ? `<h2 style="margin-top:14px">${esc(party)}: pending ${W.docs}</h2>
      <div class="tablewrap"><table><thead><tr><th><input type="checkbox" id="sall" aria-label="Tick all"></th><th>Date</th><th>No.</th><th>Due date</th><th class="n">Amount</th><th class="n">Paid</th><th class="n">Pending</th><th class="n">Settle now</th></tr></thead><tbody>
      ${bills.map(o => `<tr><td><input type="checkbox" data-b="${esc(o.id)}"></td><td class="nowrap">${fdate(o.date)}</td><td><a data-link href="${base()}/${W.bill === 'sales' ? 'sales' : 'purchases'}/${esc(o.id)}">${esc(o.number || '')}</a></td><td class="nowrap">${o.due ? fdate(o.due) + (o.due < t0 ? ' <span class="badge red">overdue</span>' : '') : ''}</td>
        <td class="n">${fmt(o.total)}</td><td class="n">${o.paid ? fmt(o.paid) : ''}</td><td class="n">${fmt(o.due_amt)}</td><td class="n"><input type="number" step="0.01" min="0" max="${o.due_amt}" data-a="${esc(o.id)}" value="${o.due_amt}" style="width:120px;text-align:right" disabled aria-label="Amount to settle on ${esc(o.number || '')}"></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="6">Total pending</td><td class="n">${fmt(r2(bills.reduce((s, o) => s + o.due_amt, 0)))}</td><td class="n"><b id="ssum">0.00</b></td></tr></tfoot></table></div>
      <div class="row" style="justify-content:flex-end;gap:10px;margin-top:10px;align-items:center"><span class="small muted">Tick the ${W.docs} to settle. Change "Settle now" for a part payment.</span><button class="btn primary" id="sgo" disabled>${W.act}</button></div>`
      : `<div class="note" style="margin-top:12px">${esc(party)} has no pending ${W.docs}.</div>`) : ''}`;
  const show = () => { const p = clean($('#sparty', main).value); go(`${base()}/soa?tab=settle&side=${$('#sside', main).value}${p ? '&party=' + encodeURIComponent(p) : ''}`); };
  $('#sside', main).onchange = () => go(`${base()}/soa?tab=settle&side=${$('#sside', main).value}`);
  $('#sshow', main).onclick = show;
  $('#sparty', main).onchange = show;
  $('#sparty', main).onkeydown = e => { if (e.key === 'Enter') show(); };
  if (!party) { $('#sparty', main).focus(); return; }
  if (!bills.length) return;
  const sum = () => { let t = 0, n = 0; $$('[data-b]', main).forEach(c => { const a = $(`[data-a="${CSS.escape(c.dataset.b)}"]`, main); a.disabled = !c.checked; if (c.checked) { t += num(a.value); n++; } });
    $('#ssum', main).textContent = fmt(r2(t)); const b = $('#sgo', main); b.disabled = !n || t <= 0; b.textContent = n ? `${W.act} · AED ${fmt(r2(t))} for ${n} ${n === 1 ? W.doc : W.docs}` : W.act; };
  $$('[data-b]', main).forEach(c => c.onchange = sum);
  $$('[data-a]', main).forEach(a => a.oninput = () => { const o = bills.find(x => x.id === a.dataset.a); if (num(a.value) > o.due_amt) a.value = o.due_amt; sum(); });
  $('#sall', main).onchange = e => { $$('[data-b]', main).forEach(c => { c.checked = e.target.checked; }); sum(); };
  $('#sgo', main).onclick = () => {
    const pick = $$('[data-b]:checked', main).map(c => [c.dataset.b, r2(num($(`[data-a="${CSS.escape(c.dataset.b)}"]`, main).value))]).filter(([, a]) => a > 0);
    if (!pick.length) return toast(`Tick the ${W.docs} to settle`, true);
    go(`${base()}/${W.page}/new?party=${encodeURIComponent(party)}&settle=1&bills=${encodeURIComponent(pick.map(([id, a]) => `${id}:${a}`).join(','))}`);
  };
}
