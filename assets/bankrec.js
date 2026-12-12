// Bank reconciliation: upload a bank statement (Excel, CSV or PDF), match every line to Basix entries (cheques by number,
// card deposits against card takings, transfers by amount and date), create what is missing in one click, and see the
// difference explained. Also the register of post-dated cheques (clear / bounce) and card settlements (commission booked).
// Statement lines are documents { type:'bankline', bank, date, desc, chq, amt (+ in / − out), bal, key, match, ignored }.
import { S, sb, E, $, $$, esc, fmt, fdate, today, toast, errMsg, st, ctx, coName, saveDoc, saveSettings, modal, confirmBox, nextNumber } from './core.js';
import { go, base } from './ui.js';
const numFor = t => { const n = nextNumber(t); return typeof n === 'object' && n ? n : { number: String(n || ''), seq: undefined }; };
import { fileToImages } from './billreader.js';

const { num, r2, keyOf, clean } = E;
const XLSX_LIB = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const live = t => E.liveDocs(S.co.docs).filter(x => x.d.type === t);
const newId = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
const digits = s => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
const SPECIAL = () => [E.PDC_IN, E.PDC_OUT, E.CARD_CLR];
export const bankLedgers = () => [...ctx().ledgers.values()].filter(L => L.group === 'Cash & bank' && !/^cash( in hand)?$/i.test(L.name) && !SPECIAL().includes(L.name)).map(L => L.name).sort();

/* ---------------- book side: what Basix shows moving through one bank ledger ---------------- */
function movesOf(bank) {
  const out = [], bk = keyOf(bank);
  for (const x of ctx().acc) {
    let amt = 0; for (const p of E.postings(x.d)) if (keyOf(p.ledger) === bk) amt += num(p.dr) - num(p.cr);
    if (Math.abs(amt) < 0.005) continue;
    out.push({ id: x.id, d: x.d, date: x.d.date || '', amt: r2(amt), chq: digits(x.d.chequeNo), label: `${E.TYPES[x.d.type] ? E.TYPES[x.d.type].label : x.d.type} ${x.d.number || ''}`.trim(), party: clean(x.d.party || x.d.description || '') });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
const linesOf = bank => live('bankline').filter(x => keyOf(x.d.bank) === keyOf(bank)).sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '') || (a.d.seq || 0) - (b.d.seq || 0));
const pdcs = () => live('receipt').concat(live('payment')).filter(x => x.d.pdc === true && x.d.mode === 'Cheque');
const chqOfLine = d => digits(d.chq) || (String(d.desc || '').match(/(?:chq|cheque|clg|clearing|inward|outward)\D{0,12}(\d{3,9})/i) || [])[1]?.replace(/^0+/, '') || '';

/** matches: line id → { kind: 'confirmed' | 'auto' | 'pdc', move?, pdc? } */
function matchAll(lines, moves) {
  const res = new Map(), used = new Set();
  for (const l of lines) if (l.d.match && moves.some(m => m.id === l.d.match)) { res.set(l.id, { kind: 'confirmed', move: moves.find(m => m.id === l.d.match) }); used.add(l.d.match); }
  const open = lines.filter(l => !res.has(l.id) && !l.d.ignored), no = (l, m) => (l.d.notMatch || []).includes(m.id);   // "Not this" is never offered again
  // 1. cheques: number and amount
  for (const l of open) { const c = chqOfLine(l.d); if (!c) continue;
    const m = moves.find(m => !used.has(m.id) && !no(l, m) && m.chq && m.chq === c && Math.abs(m.amt - l.d.amt) < 0.01);
    if (m) { res.set(l.id, { kind: 'auto', move: m, why: `cheque ${c}` }); used.add(m.id); continue; }
    const p = pdcs().find(p => !p.d.clearedOn && !p.d.bounced && digits(p.d.chequeNo) === c && Math.abs(num(p.d.total) - Math.abs(l.d.amt)) < 0.01 && (p.d.type === 'receipt') === (l.d.amt > 0));
    if (p) res.set(l.id, { kind: 'pdc', pdc: p }); }
  // 2. same amount within 7 days, nearest date first, a name or number in the narration counts
  for (const l of open) { if (res.has(l.id)) continue; const nar = keyOf(l.d.desc);
    let best = null, bs = 1e9;
    for (const m of moves) { if (used.has(m.id) || no(l, m) || Math.abs(m.amt - l.d.amt) >= 0.01) continue; const dd = days(m.date, l.d.date); if (dd > 7) continue;
      const sc = dd - (m.d.number && nar.includes(keyOf(m.d.number)) ? 5 : 0) - (m.party && m.party.length > 3 && nar.includes(keyOf(m.party).slice(0, 12)) ? 3 : 0);
      if (sc < bs) { bs = sc; best = m; } }
    if (best) { res.set(l.id, { kind: 'auto', move: best, why: 'amount and date' }); used.add(best.id); } }
  return { res, used };
}

/* ---------------- page ---------------- */
export function renderBankRec(main, query) {
  const tab = ['rec', 'pdc', 'card'].includes(query.get('tab')) ? query.get('tab') : 'rec';
  document.title = `Bank reconciliation | ${coName()} | Basix`;
  const tabs = `<div class="row noprint" style="gap:6px;margin-bottom:12px;flex-wrap:wrap">${[['rec', 'Bank reconciliation'], ['pdc', 'Cheques (PDC)'], ['card', 'Card settlements']].map(([k, l]) => `<a class="btn ${tab === k ? 'primary' : ''}" data-link href="${base()}/bank-rec?tab=${k}">${l}</a>`).join('')}</div>`;
  const head = `<div class="pagehead"><div class="grow"><h1>Bank</h1><p>${esc(coName())} · statements, cheques and card settlements</p></div></div>${tabs}`;
  if (tab === 'pdc') return pdcTab(main, head, query);
  if (tab === 'card') return cardTab(main, head, query);
  return recTab(main, head, query);
}

function recTab(main, head, query) {
  const banks = bankLedgers(), bank = banks.includes(query.get('bank')) ? query.get('bank') : (banks[0] || '');
  if (!bank) { main.innerHTML = `${head}<div class="note">No bank account ledger yet. Add your bank in Settings → Bank accounts (or use it once on a receipt or payment), then come back.</div>`; return; }
  const allLines = linesOf(bank), moves = movesOf(bank), { res } = matchAll(allLines, moves);   // match over every line, show one period
  const firstDate = allLines[0] ? allLines[0].d.date : today(), lastDate = allLines.length ? allLines[allLines.length - 1].d.date : today();
  const pFrom = /^\d{4}-\d{2}-\d{2}$/.test(query.get('from') || '') ? query.get('from') : '', pTo = /^\d{4}-\d{2}-\d{2}$/.test(query.get('to') || '') ? query.get('to') : '';
  const lines = allLines.filter(l => (!pFrom || l.d.date >= pFrom) && (!pTo || l.d.date <= pTo));
  const asOf = pTo || lastDate;   // the reconciliation is worked out as at the period end
  const upTo = allLines.filter(l => l.d.date <= asOf), lastBal = [...upTo].reverse().find(l => l.d.bal !== '' && l.d.bal != null);
  const stmtBal = lastBal ? r2(num(lastBal.d.bal)) : null;
  const bookBal = r2(moves.filter(m => m.date <= asOf).reduce((t, m) => t + m.amt, 0) + num((st().openings || {})[bank]));
  const usedBy = new Set(upTo.filter(l => res.has(l.id) && res.get(l.id).move).map(l => res.get(l.id).move.id));   // cleared by the bank on or before the period end
  const notInStmt = moves.filter(m => !usedBy.has(m.id) && m.date <= asOf && m.date >= firstDate);
  const notInBooks = upTo.filter(l => !res.has(l.id) || res.get(l.id).kind === 'pdc' || (res.get(l.id).move && res.get(l.id).move.date > asOf)).filter(l => !l.d.ignored);
  const periodBar = (() => { const t = today(), ym = t.slice(0, 7), d0 = new Date(t.slice(0, 7) + '-01T00:00:00Z'), iso = d => d.toISOString().slice(0, 10);
    const pm = new Date(d0); pm.setUTCMonth(pm.getUTCMonth() - 1); const pmEnd = new Date(d0); pmEnd.setUTCDate(0);
    const q0 = new Date(Date.UTC(d0.getUTCFullYear(), Math.floor(d0.getUTCMonth() / 3) * 3, 1));
    const pre = [['This month', ym + '-01', t], ['Last month', iso(pm), iso(pmEnd)], ['This quarter', iso(q0), t], ['This year', t.slice(0, 4) + '-01-01', t], ['All', '', '']];
    const href = (f, to) => `${base()}/bank-rec?tab=rec&bank=${encodeURIComponent(bank)}${f ? '&from=' + f : ''}${to ? '&to=' + to : ''}`;
    return `<div class="row noprint" style="gap:6px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f" style="max-width:160px">From<input type="date" id="brfrom" value="${pFrom}"></label><label class="f" style="max-width:160px">To<input type="date" id="brto" value="${pTo}"></label>
      <button class="btn" id="brgo">Show period</button>${pre.map(([l, f, to]) => `<a class="btn sm ${f === pFrom && to === pTo ? 'primary' : 'ghost'}" data-link href="${href(f, to)}">${l}</a>`).join('')}</div>`; })();
  const perTxt = pFrom || pTo ? `${pFrom ? fdate(pFrom) : 'start'} to ${fdate(asOf)}` : 'all uploaded lines';
  const T = a => r2(a.reduce((t, x) => t + x, 0));
  const inP = new Set(lines.map(l => l.id)), cnt = { ok: lines.filter(l => res.has(l.id) && res.get(l.id).kind !== 'pdc').length, open: lines.filter(l => !l.d.ignored && (!res.has(l.id) || res.get(l.id).kind === 'pdc')).length, ign: lines.filter(l => l.d.ignored).length };
  const row = l => { const r = res.get(l.id), d = l.d, inn = d.amt > 0;
    const st8 = l.d.ignored ? '<span class="badge">ignored</span>' : !r ? '' : r.kind === 'confirmed' ? `<span class="badge green">✓ ${esc(r.move.label)}</span>` : r.kind === 'auto' ? `<span class="badge" style="background:#e7f6ec;color:#067647">≈ ${esc(r.move.label)}</span> <span class="small muted">${esc(r.why)}</span>` : `<span class="badge amber">PDC ${esc(r.pdc.d.chequeNo || '')} · ${esc(r.pdc.d.party || '')}</span>`;
    const act = l.d.ignored ? `<button class="btn sm ghost" data-unign="${esc(l.id)}">Undo</button>` : !r ? `<button class="btn sm" data-mk="${inn ? 'receipt' : 'payment'}" data-l="${esc(l.id)}">${inn ? '+ Receipt' : '+ Payment'}</button>${inn ? ` <button class="btn sm" data-card="${esc(l.id)}">Card settlement</button>` : ''} <button class="btn sm ghost" data-ign="${esc(l.id)}" title="Not an entry (e.g. duplicate line)">Ignore</button>`
      : r.kind === 'auto' ? `<button class="btn sm primary" data-ok="${esc(l.id)}" data-m="${esc(r.move.id)}">Confirm</button> <button class="btn sm ghost" data-no="${esc(l.id)}">Not this</button>`
      : r.kind === 'pdc' ? `<button class="btn sm primary" data-clr="${esc(r.pdc.id)}" data-l="${esc(l.id)}">Clear PDC</button>` : `<button class="btn sm ghost" data-un="${esc(l.id)}">Unmatch</button>`;
    return `<tr><td class="nowrap">${fdate(d.date)}</td><td>${esc(d.desc)}${d.chq ? ` <span class="small muted">chq ${esc(d.chq)}</span>` : ''}</td><td class="n">${inn ? '' : fmt(-d.amt)}</td><td class="n">${inn ? fmt(d.amt) : ''}</td><td class="n small">${d.bal !== '' && d.bal != null ? fmt(d.bal) : ''}</td><td>${st8}</td><td class="nowrap noprint">${act}</td></tr>`; };
  main.innerHTML = `${head}
    <div class="row noprint" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f" style="max-width:280px">Bank account<select id="brb">${banks.map(b => `<option ${b === bank ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
      <label class="btn primary" for="brf">Upload statement (Excel, CSV or PDF)</label><input id="brf" type="file" class="hidden" accept=".xlsx,.xls,.csv,.pdf,application/pdf,image/*">
      <span id="brstat" class="small muted"></span><span class="grow"></span>
      ${lines.some(l => res.has(l.id) && res.get(l.id).kind === 'auto') ? '<button class="btn" id="brall">Confirm all suggested</button>' : ''}
      ${allLines.length ? '<button class="btn ghost" id="brclear">Remove uploaded lines…</button>' : ''}</div>
    ${allLines.length ? periodBar : ''}
    ${allLines.length ? `<div class="figs"><div class="fig"><div class="v">${lines.length}</div><div class="l">Statement lines · ${esc(perTxt)}</div></div><div class="fig"><div class="v" style="color:#067647">${cnt.ok}</div><div class="l">Matched</div></div><div class="fig"><div class="v" style="color:#b54708">${cnt.open}</div><div class="l">To do</div></div><div class="fig"><div class="v">${stmtBal == null ? '–' : fmt(stmtBal)}</div><div class="l">Statement balance ${fdate(asOf)}</div></div><div class="fig"><div class="v">${fmt(bookBal)}</div><div class="l">Basix balance ${fdate(asOf)}</div></div></div>
    <h2>Statement lines <span class="small muted">${esc(perTxt)}</span></h2>${lines.length ? '' : '<div class="note">No statement lines in this period.</div>'}
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Description</th><th class="n">Out</th><th class="n">In</th><th class="n">Balance</th><th>Basix entry</th><th class="noprint"></th></tr></thead><tbody>${lines.map(row).join('')}</tbody></table></div>
    ${missingSection(lines, res, bank)}
    <h2>Reconciliation as at ${fdate(asOf)}</h2>
    <div class="tablewrap"><table><tbody>
      <tr><td>Balance as per bank statement</td><td class="n"><b>${stmtBal == null ? 'not on the statement' : fmt(stmtBal)}</b></td></tr>
      <tr><td>Add: entries in Basix not yet in the bank (deposits not credited)</td><td class="n">${fmt(T(notInStmt.filter(m => m.amt > 0).map(m => m.amt)))}</td></tr>
      <tr><td>Less: entries in Basix not yet in the bank (cheques and payments not presented)</td><td class="n">${fmt(T(notInStmt.filter(m => m.amt < 0).map(m => -m.amt)))}</td></tr>
      <tr><td>Less: bank lines not yet entered in Basix (net)</td><td class="n">${fmt(T(notInBooks.map(l => l.d.amt)))}</td></tr>
      <tr class="sub"><td><b>Should equal the Basix balance</b></td><td class="n"><b>${stmtBal == null ? '–' : fmt(r2(stmtBal + T(notInStmt.map(m => m.amt)) - T(notInBooks.map(l => l.d.amt))))}</b> vs <b>${fmt(bookBal)}</b></td></tr>
    </tbody></table></div>
    ${stmtBal != null ? (() => { const diff = r2(stmtBal + T(notInStmt.map(m => m.amt)) - T(notInBooks.map(l => l.d.amt)) - bookBal); return Math.abs(diff) < 0.01 ? '<div class="note" style="border-left-color:#067647">✓ Reconciled: everything is explained.</div>' : `<div class="note warn">Unexplained difference AED ${fmt(diff)}: check the opening balance of ${esc(bank)} and entries dated before ${fdate(firstDate)} (the first uploaded line).</div>`; })() : ''}
    ${notInStmt.length ? `<h3>In Basix, not on this statement (${notInStmt.length})</h3><div class="tablewrap"><table><tbody>${notInStmt.map(m => `<tr><td class="nowrap">${fdate(m.date)}</td><td><a data-link href="${base()}/${E.TYPES[m.d.type] ? E.TYPES[m.d.type].page : 'journals'}/${esc(m.id)}">${esc(m.label)}</a> ${esc(m.party)}${m.d.chequeNo ? ` <span class="small muted">chq ${esc(m.d.chequeNo)}</span>` : ''}</td><td class="n">${fmt(m.amt)}</td></tr>`).join('')}</tbody></table></div>` : ''}`
    : `<div class="note">Download the statement of <b>${esc(bank)}</b> from online banking and upload it here. Lines already uploaded are skipped, so overlapping statements are fine.</div>`}`;
  const re = () => renderBankRec(main, query);
  $('#brb', main).onchange = e => go(`${base()}/bank-rec?tab=rec&bank=${encodeURIComponent(e.target.value)}`, true);
  $('#brf', main).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(main, bank, f, re); };
  const setLine = async (id, patch) => { const x = S.co.byId.get(id); await saveDoc(id, { ...x.d, ...patch }, x.version); };
  $$('[data-ok]', main).forEach(b => b.onclick = async () => { try { await setLine(b.dataset.ok, { match: b.dataset.m }); re(); } catch (e) { toast(errMsg(e), true); } });
  $$('[data-un],[data-no]', main).forEach(b => b.onclick = async () => { const id = b.dataset.un || b.dataset.no; try { await setLine(id, { match: '', notMatch: [...((S.co.byId.get(id).d.notMatch) || []), (res.get(id) || {}).move?.id].filter(Boolean) }); re(); } catch (e) { toast(errMsg(e), true); } });
  $$('[data-ign]', main).forEach(b => b.onclick = async () => { try { await setLine(b.dataset.ign, { ignored: true }); re(); } catch (e) { toast(errMsg(e), true); } });
  $$('[data-unign]', main).forEach(b => b.onclick = async () => { try { await setLine(b.dataset.unign, { ignored: false }); re(); } catch (e) { toast(errMsg(e), true); } });
  const all = $('#brall', main); if (all) all.onclick = async () => { all.disabled = true; let n = 0; for (const [id, r] of res) if (r.kind === 'auto' && inP.has(id)) { try { await setLine(id, { match: r.move.id }); n++; } catch (e) { toast(errMsg(e), true); break; } } toast(`${n} confirmed`); re(); };
  const pg = $('#brgo', main); if (pg) pg.onclick = () => { const f = $('#brfrom', main).value, t = $('#brto', main).value; if (f && t && f > t) return toast('From must be before To.', true);
    go(`${base()}/bank-rec?tab=rec&bank=${encodeURIComponent(bank)}${f ? '&from=' + f : ''}${t ? '&to=' + t : ''}`, true); };
  const clr = $('#brclear', main); if (clr) clr.onclick = async () => { if (!(await confirmBox(`Remove all ${allLines.length} uploaded statement lines of ${esc(bank)}? Your receipts, payments and other entries are not touched.`, 'Remove lines'))) return;
    for (const l of allLines) { try { await saveDoc(l.id, { ...l.d, deleted: true }, l.version); } catch (_) { /* go on */ } } toast('Statement lines removed'); re(); };
  $$('[data-mk]', main).forEach(b => b.onclick = () => { const l = S.co.byId.get(b.dataset.l).d, t = b.dataset.mk;
    const p = new URLSearchParams({ bl: b.dataset.l, date: l.date, total: String(Math.abs(l.amt)), desc: l.desc.slice(0, 120), cash: bank });
    if (/charge|commission|fee|vat on/i.test(l.desc) && t === 'payment') p.set('acct', 'Bank charges');
    go(`${base()}/${t === 'receipt' ? 'receipts' : 'payments'}/new?${p}`); });
  $$('[data-clr]', main).forEach(b => b.onclick = async () => { const l = S.co.byId.get(b.dataset.l).d; try { const cid = await clearPdc(S.co.byId.get(b.dataset.clr), l.date, bank); await setLine(b.dataset.l, { match: cid }); toast('Cheque cleared into ' + bank); re(); } catch (e) { toast(errMsg(e), true); } });
  $$('[data-card]', main).forEach(b => b.onclick = () => cardDialog(S.co.byId.get(b.dataset.card), bank, re));
  bindMissing(main, bank, re);
}

/* ---------------- statement lines with no Basix entry: choose who / which ledger, post them all at once ---------------- */
const ruleKey = desc => keyOf(desc).replace(/[0-9]+/g, ' ').replace(/[^a-z ]/g, ' ').split(' ').filter(w => w.length > 2 && !['pos', 'ref', 'trf', 'transfer', 'the', 'and', 'from', 'for', 'dep', 'deposit', 'chq', 'cheque', 'inward', 'outward', 'clg'].includes(w)).slice(0, 3).join(' ');
const parties = side => [...new Set(live('party').filter(x => !side || x.d.side === side).map(x => x.d.name))].sort();
function guessFor(l) {
  const rules = st().bankRules || {}, k = ruleKey(l.desc); if (k && rules[k]) return rules[k];
  const nar = keyOf(l.desc), side = l.amt > 0 ? 'customer' : 'supplier';
  return parties(side).find(n => n.length > 3 && nar.includes(keyOf(n).split(' ').slice(0, 2).join(' '))) || (/charge|commission|fee/i.test(l.desc) && l.amt < 0 ? 'Bank charges' : '');
}
function missingSection(lines, res, bank) {
  const todo = lines.filter(l => !res.has(l.id) && !l.d.ignored); if (!todo.length) return '';
  const names = [...new Set([...parties(''), ...[...ctx().ledgers.values()].filter(L => !['Cash & bank', 'Receivables', 'Payables'].includes(L.group)).map(L => L.name)])].sort();
  return `<h2>Lines with no entry in Basix (${todo.length})</h2>
    <p class="small muted">Choose the customer, supplier or ledger for each line and press Post: money in becomes a receipt, money out a payment, from ${esc(bank)}. Ticked "settle" pays that party's oldest open invoices or bills. Basix remembers your choice for the same narration next time.</p>
    <datalist id="dl-bm">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="tablewrap"><table><thead><tr><th><input type="checkbox" id="bmall" checked aria-label="Tick all"></th><th>Date</th><th>Narration</th><th class="n">Amount</th><th>Becomes</th><th>Customer / supplier / ledger</th><th>Settle</th></tr></thead><tbody>
    ${todo.map(l => { const g = guessFor(l.d), inn = l.d.amt > 0; return `<tr data-bm="${esc(l.id)}"><td><input type="checkbox" data-bmt checked></td><td class="nowrap">${fdate(l.d.date)}</td><td class="small">${esc(l.d.desc)}</td><td class="n" style="color:${inn ? '#067647' : '#b42318'}">${inn ? '+' : '−'}${fmt(Math.abs(l.d.amt))}</td><td class="small">${inn ? 'Receipt' : 'Payment'}</td>
      <td><input data-bmn list="dl-bm" value="${esc(g)}" placeholder="Type a name" style="min-width:200px"></td><td><input type="checkbox" data-bms checked title="Settle oldest open ${inn ? 'invoices' : 'bills'}"></td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin:8px 0 16px"><span id="bmstat" class="small muted"></span><button class="btn primary" id="bmgo">Post ticked lines</button></div>`;
}
function bindMissing(main, bank, re) {
  const go2 = $('#bmgo', main); if (!go2) return;
  $('#bmall', main).onchange = e => $$('[data-bmt]', main).forEach(c => { c.checked = e.target.checked; });
  go2.onclick = async () => {
    const rows = $$('tr[data-bm]', main).filter(tr => $('[data-bmt]', tr).checked);
    const miss = rows.filter(tr => !clean($('[data-bmn]', tr).value)); if (miss.length) return toast(`Choose a name on ${miss.length} ticked line(s)`, true);
    if (!rows.length) return toast('Tick the lines to post', true);
    go2.disabled = true; const stat = $('#bmstat', main), rules = { ...(st().bankRules || {}) }; let n = 0;
    const partyOf = name => live('party').find(x => keyOf(x.d.name) === keyOf(name));
    for (const tr of rows) {
      const lx = S.co.byId.get(tr.dataset.bm), l = lx.d, name = clean($('[data-bmn]', tr).value), inn = l.amt > 0, type = inn ? 'receipt' : 'payment', amt = r2(Math.abs(l.amt)), p = partyOf(name);
      const chq = chqOfLine(l), d = { type, ...numFor(type), date: l.date, total: amt, cashAccount: bank, mode: chq ? 'Cheque' : 'Bank transfer', chequeNo: chq ? (l.chq || chq) : '', chequeDate: chq ? l.date : '',
        party: p ? p.d.name : (inn ? name : ''), account: p ? '' : name, description: l.desc.slice(0, 160), allocations: [], reviewed: true, bankLine: lx.id };
      if (p && $('[data-bms]', tr).checked) {   // oldest open invoices / bills of that party first
        let left = amt; const want = inn ? 'sales' : 'purchase';
        for (const o of E.outstanding(ctx()).filter(o => o.type === want && keyOf(o.party) === keyOf(p.d.name) && o.due_amt > 0.004).sort((a, b) => (a.date || '').localeCompare(b.date || ''))) {
          if (left <= 0.004) break; const a = r2(Math.min(left, o.due_amt)); d.allocations.push({ billId: o.id, number: o.number, amount: a }); left = r2(left - a); }
      }
      try { stat.textContent = `Posting ${++n} of ${rows.length}…`; const id = newId(type === 'receipt' ? 'rcp' : 'pay'); await saveDoc(id, d); await saveDoc(lx.id, { ...l, match: id }, lx.version);
        const k = ruleKey(l.desc); if (k) rules[k] = name; }
      catch (e) { toast(`Line ${fdate(l.date)} ${fmt(amt)}: ${errMsg(e)}`, true); break; }
    }
    try { await saveSettings({ ...st(), bankRules: rules }); } catch (_) { /* remembering is optional */ }
    stat.textContent = ''; toast(`${n} entries posted`); re();
  };
}

/* ---------------- reading a statement ---------------- */
function loadScript(src) { return new Promise((res, rej) => { if (window.XLSX) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the Excel reader. Check your internet connection.')); document.head.appendChild(s); }); }
const isoOf = v => {
  if (v == null || v === '') return '';
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v))) { const s = +v; return s > 20000 && s < 80000 ? new Date(Math.round((s - 25569) * 864e5)).toISOString().slice(0, 10) : ''; }
  const s = clean(v).replace(/\s+\d{1,2}:\d{2}(:\d{2})?\s*(am|pm)?$/i, '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3], mo = +m[2], da = +m[1]; return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}` : ''; }
  m = s.match(/^(\d{1,2})[\s\-\/]([A-Za-z]{3,9})[\s\-\/,]*(\d{2,4})$/);
  if (m) { const mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].slice(0, 3).toLowerCase()) / 3 + 1; if (mo >= 1) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return '';
};
const money = v => { if (v == null || v === '') return 0; if (typeof v === 'number') return v; const s = String(v).trim(), neg = /^\(.*\)$|-$|^-|\bdr\b/i.test(s); const n = num(s.replace(/[^0-9.]/g, '')); return neg ? -n : n; };
const COLS = {
  date: ['transaction date', 'txn date', 'date', 'posting date', 'trans date', 'value date', 'tran date'],
  desc: ['description', 'narration', 'particulars', 'details', 'transaction details', 'remarks', 'transaction description', 'narrative'],
  chq: ['cheque no', 'cheque number', 'chq no', 'chq', 'cheque', 'instrument no', 'ref no', 'reference', 'reference no', 'chq/ref no'],
  out: ['debit', 'withdrawal', 'withdrawals', 'debit amount', 'dr', 'money out', 'paid out', 'debits'],
  inn: ['credit', 'deposit', 'deposits', 'credit amount', 'cr', 'money in', 'paid in', 'credits'],
  amt: ['amount', 'transaction amount', 'amount (aed)', 'amount aed'],
  bal: ['balance', 'running balance', 'closing balance', 'available balance', 'balance (aed)', 'balance aed'],
};
function fromGrid(grid) {
  const norm = h => keyOf(h).replace(/[_.:#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const hi = grid.slice(0, 25).findIndex(r => { const h = r.map(norm); return COLS.date.some(a => h.includes(a)) && (COLS.out.some(a => h.includes(a)) || COLS.amt.some(a => h.includes(a))); });
  if (hi < 0) throw new Error('The statement headings were not recognised (need a Date column and Debit/Credit or Amount). Try the PDF, or send the file to support.');
  const h = grid[hi].map(norm), col = k => { for (const a of COLS[k]) { const j = h.indexOf(a); if (j >= 0) return j; } return -1; };
  const c = Object.fromEntries(Object.keys(COLS).map(k => [k, col(k)]));
  const out = [];
  for (const r of grid.slice(hi + 1)) {
    const date = isoOf(r[c.date]); if (!date) continue;
    let amt = c.inn >= 0 || c.out >= 0 ? r2(Math.abs(money(c.inn >= 0 ? r[c.inn] : 0)) - Math.abs(money(c.out >= 0 ? r[c.out] : 0))) : r2(money(r[c.amt]));
    if (!amt) continue;
    out.push({ date, desc: clean(r[c.desc] ?? ''), chq: c.chq >= 0 ? clean(r[c.chq]) : '', amt, bal: c.bal >= 0 && r[c.bal] !== '' ? r2(money(r[c.bal])) : '' });
  }
  return out;
}
async function fromPdf(file, set) {
  const images = await fileToImages(file, 12); if (!images.length) throw new Error('Nothing to read in this file.');
  const prompt = `These pages are a UAE bank statement of ${coName()}. Return only this JSON: {"lines": [{"date": "YYYY-MM-DD", "description": narration text, "cheque": cheque number or "", "debit": money out or 0, "credit": money in or 0, "balance": running balance or ""}]}
One entry per transaction line, in order. Numbers without commas or currency. Dates in the UAE are day/month/year. Skip opening balance, closing balance and total rows.`;
  const out = [];
  for (let p = 0; p < images.length; p += 3) {
    set(`Reading page ${p + 1} of ${images.length}…`);
    const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt, images: images.slice(p, p + 3).map(i => ({ type: i.type, b64: i.b64 })) } });
    if (error) { let code = ''; try { code = (await error.context.json()).error || ''; } catch (_) { /* ignore */ } throw new Error(code === 'rate_limited' ? 'Today’s reading limit is reached. Use the Excel or CSV statement instead.' : code === 'not_configured' ? 'Reading PDFs is not switched on yet. Use the Excel or CSV statement.' : 'The PDF could not be read. Try a clearer copy or the Excel statement.'); }
    const res = data && data.result, list = Array.isArray(res) ? res : res && Array.isArray(res.lines) ? res.lines : [];
    for (const e of list) { const date = isoOf(e.date); const amt = r2(Math.abs(money(e.credit)) - Math.abs(money(e.debit))); if (date && amt) out.push({ date, desc: clean(e.description || ''), chq: clean(e.cheque || ''), amt, bal: e.balance === '' || e.balance == null ? '' : r2(money(e.balance)) }); }
  }
  return out;
}
async function upload(main, bank, file, done) {
  const stat = $('#brstat', main), set = m => { if (stat) stat.textContent = m; };
  try {
    set('Reading the statement…'); let rows;
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf' || /^image\//.test(file.type)) rows = await fromPdf(file, set);
    else if (/\.csv$/i.test(file.name) || file.type === 'text/csv') rows = fromGrid(E.parseCsv(await file.text()));
    else { await loadScript(XLSX_LIB); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false }); const ws = wb.Sheets[wb.SheetNames[0]]; rows = fromGrid(window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' })); }
    if (!rows.length) throw new Error('No transaction lines found in this file.');
    const have = new Set(linesOf(bank).map(l => l.d.key)); let n = 0, skip = 0, seq = Date.now() % 1e6;
    for (const r of rows) { const key = `${r.date}|${r.amt}|${keyOf(r.desc).slice(0, 40)}|${r.bal}`; if (have.has(key)) { skip++; continue; } have.add(key);
      set(`Saving line ${++n}…`); await saveDoc(newId('bl'), { type: 'bankline', bank, ...r, key, seq: seq++, match: '', ignored: false, file: file.name }); }
    set(''); toast(`${n} lines added from ${file.name}${skip ? `, ${skip} already uploaded` : ''}`); done();
  } catch (e) { set(''); toast(errMsg(e), true); }
}

/* ---------------- post-dated cheques ---------------- */
async function clearPdc(x, date, bank) {
  const d = x.d, inn = d.type === 'receipt', amt = r2(num(d.total)); if (!bank) throw new Error('Choose the bank account');
  const id = newId('pdcclr');
  await saveDoc(id, { type: 'contra', ...numFor('contra'), date, chequeNo: d.chequeNo || '', description: `PDC ${d.chequeNo || ''} ${d.party || ''} cleared`, pdcOf: x.id,
    lines: inn ? [{ account: bank, debit: amt, credit: 0 }, { account: E.PDC_IN, debit: 0, credit: amt }] : [{ account: E.PDC_OUT, debit: amt, credit: 0 }, { account: bank, debit: 0, credit: amt }] });
  await saveDoc(x.id, { ...d, clearedOn: date, clearBank: bank, clearedId: id }, x.version);
  return id;
}
async function bouncePdc(x, date) {
  const d = x.d, inn = d.type === 'receipt', amt = r2(num(d.total)), from = d.clearedOn ? d.clearBank : (inn ? E.PDC_IN : E.PDC_OUT), who = clean(d.party || d.account);
  const id = newId('pdcbnc');
  await saveDoc(id, { type: 'journal', ...numFor('journal'), date, chequeNo: d.chequeNo || '', description: `Cheque ${d.chequeNo || ''} bounced (${d.party || ''})`, pdcOf: x.id,
    lines: inn ? [{ account: who, debit: amt, credit: 0 }, { account: from, debit: 0, credit: amt }] : [{ account: from, debit: amt, credit: 0 }, { account: who, debit: 0, credit: amt }] });
  await saveDoc(x.id, { ...d, bounced: date, bounceId: id }, x.version);
}
function pdcTab(main, head, query) {
  const show = query.get('show') || 'open', t0 = today(), banks = bankLedgers();
  const all = pdcs().sort((a, b) => (a.d.chequeDate || '').localeCompare(b.d.chequeDate || ''));
  const L = all.filter(x => show === 'all' || (show === 'open' ? !x.d.clearedOn && !x.d.bounced : show === 'in' ? x.d.type === 'receipt' && !x.d.clearedOn && !x.d.bounced : x.d.type === 'payment' && !x.d.clearedOn && !x.d.bounced));
  const sum = t => r2(all.filter(x => x.d.type === t && !x.d.clearedOn && !x.d.bounced).reduce((s, x) => s + num(x.d.total), 0));
  const stt = x => x.d.bounced ? '<span class="badge red">bounced</span>' : x.d.clearedOn ? `<span class="badge green">cleared ${fdate(x.d.clearedOn)}</span>` : x.d.chequeDate <= t0 ? '<span class="badge amber">due</span>' : '<span class="badge">not due</span>';
  main.innerHTML = `${head}
    <div class="figs"><div class="fig"><div class="v">${fmt(sum('receipt'))}</div><div class="l">PDC received, not cleared</div></div><div class="fig"><div class="v">${fmt(sum('payment'))}</div><div class="l">PDC issued, not cleared</div></div><div class="fig"><div class="v" style="color:#b54708">${all.filter(x => !x.d.clearedOn && !x.d.bounced && x.d.chequeDate <= t0).length}</div><div class="l">Due now</div></div></div>
    <div class="row noprint" style="gap:6px;margin:10px 0">${[['open', 'Not cleared'], ['in', 'Received'], ['out', 'Issued'], ['all', 'All']].map(([k, l]) => `<a class="btn sm ${show === k ? 'primary' : ''}" data-link href="${base()}/bank-rec?tab=pdc&show=${k}">${l}</a>`).join('')}</div>
    <div class="tablewrap"><table><thead><tr><th>Cheque date</th><th></th><th>Party</th><th>Cheque no.</th><th>Bank</th><th class="n">Amount</th><th>Status</th><th class="noprint"></th></tr></thead><tbody>
      ${L.map(x => `<tr><td class="nowrap">${fdate(x.d.chequeDate)}</td><td class="small">${x.d.type === 'receipt' ? 'Received' : 'Issued'}</td><td><a data-link href="${base()}/${x.d.type === 'receipt' ? 'receipts' : 'payments'}/${esc(x.id)}">${esc(x.d.party || x.d.account || '')}</a></td><td>${esc(x.d.chequeNo || '')}</td><td class="small">${esc(x.d.chequeBank || '')}${x.d.depositBank ? ` → ${esc(x.d.depositBank)}` : ''}</td><td class="n">${fmt(x.d.total)}</td><td>${stt(x)}</td>
        <td class="noprint nowrap">${!x.d.bounced ? `${!x.d.clearedOn ? `<button class="btn sm primary" data-pclr="${esc(x.id)}">Clear</button> ` : ''}<button class="btn sm ghost" data-pbnc="${esc(x.id)}">Bounced</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No post-dated cheques. A receipt or payment with mode Cheque and a cheque date after the voucher date appears here.</td></tr>'}
    </tbody></table></div>
    <p class="small muted">A post-dated cheque waits in "${E.PDC_IN}" or "${E.PDC_OUT}". Clearing moves it to the bank with a contra entry. Bounced reverses it: a received cheque goes back on the customer's account and the invoice becomes unpaid again. When a statement line shows the cheque, Bank reconciliation offers "Clear PDC" on it directly.</p>`;
  $$('[data-pclr]', main).forEach(b => b.onclick = () => { const x = S.co.byId.get(b.dataset.pclr);
    const m = modal(`<h2 style="margin-top:0">Clear cheque ${esc(x.d.chequeNo || '')}</h2><p>${esc(x.d.party || '')} · AED ${fmt(x.d.total)}</p>
      <div class="grid"><label class="f">Cleared on<input type="date" id="pcd" value="${esc(x.d.chequeDate && x.d.chequeDate <= t0 ? x.d.chequeDate : t0)}"></label><label class="f">Bank<select id="pcb">${banks.map(k => `<option ${k === x.d.depositBank ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pcgo">Clear</button></div>`);
    $('#pcgo', m.el).onclick = async () => { try { await clearPdc(x, $('#pcd', m.el).value, $('#pcb', m.el).value); m.close(); toast('Cleared'); renderBankRec(main, query); } catch (e) { toast(errMsg(e), true); } }; });
  $$('[data-pbnc]', main).forEach(b => b.onclick = async () => { const x = S.co.byId.get(b.dataset.pbnc);
    if (!(await confirmBox(`Mark cheque ${esc(x.d.chequeNo || '')} of ${esc(x.d.party || '')} (AED ${fmt(x.d.total)}) as bounced? A reversing journal is posted today${x.d.type === 'receipt' ? ' and the invoices it paid become unpaid again' : ''}. Record any bank charges as a payment.`, 'Mark bounced'))) return;
    try { await bouncePdc(x, t0); toast('Marked bounced'); renderBankRec(main, query); } catch (e) { toast(errMsg(e), true); } });
}

/* ---------------- card settlements ---------------- */
const cardOpen = () => live('receipt').concat(live('sales')).filter(x => clean(x.d.cashAccount) === E.CARD_CLR && !x.d.cardSettled && !E.isHeld(x.d)).sort((a, b) => (a.d.date || '').localeCompare(b.d.date || ''));
function cardDialog(lineX, bank, done) {
  const l = lineX ? lineX.d : null, open = cardOpen(), t0 = l ? l.date : today();
  if (!open.length) return toast(st().cardClearing ? 'No card takings are waiting in Card settlements pending.' : 'Switch on "Card takings go to Card settlements pending" in Bank → Card settlements first.', true);
  const m = modal(`<h2 style="margin-top:0">Card settlement${l ? ` · AED ${fmt(l.amt)} on ${fdate(l.date)}` : ''}</h2>
    <p class="small muted">Tick the card takings this deposit pays. The difference is the bank's commission.</p>
    <div class="tablewrap" style="max-height:45vh"><table><thead><tr><th></th><th>Date</th><th>Entry</th><th class="n">Amount</th></tr></thead><tbody>
      ${open.map(x => `<tr><td><input type="checkbox" data-cs="${esc(x.id)}" ${x.d.date <= t0 && days(x.d.date, t0) <= 7 ? 'checked' : ''}></td><td>${fdate(x.d.date)}</td><td>${esc(E.TYPES[x.d.type].label)} ${esc(x.d.number || '')} ${esc(x.d.party || '')}</td><td class="n">${fmt(x.d.total)}</td></tr>`).join('')}</tbody></table></div>
    <div class="grid" style="margin-top:8px"><label class="f">Bank<select id="csb">${bankLedgers().map(k => `<option ${k === bank ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <label class="f">Amount deposited<input type="number" step="0.01" id="csa" value="${l ? l.amt : ''}"></label><label class="f">Date<input type="date" id="csd" value="${t0}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" id="csv" checked> Commission includes 5% VAT</label></div>
    <p id="cssum" class="small"></p>
    <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="csgo">Post settlement</button></div>`, { wide: true });
  const calc = () => { const tot = r2($$('[data-cs]:checked', m.el).reduce((s, c) => s + num(S.co.byId.get(c.dataset.cs).d.total), 0)), dep = r2(num($('#csa', m.el).value)), com = r2(tot - dep), vat = $('#csv', m.el).checked ? r2(com - com / 1.05) : 0;
    $('#cssum', m.el).innerHTML = `Card takings <b>${fmt(tot)}</b> − deposited <b>${fmt(dep)}</b> = commission <b>${fmt(com)}</b>${vat ? ` (VAT ${fmt(vat)})` : ''}${com < 0 ? ' <span class="badge red">deposit is more than the takings ticked</span>' : ''}`; return { tot, dep, com, vat }; };
  $$('input', m.el).forEach(i => i.addEventListener('input', calc)); $$('input[type=checkbox]', m.el).forEach(i => i.addEventListener('change', calc)); calc();
  $('#csgo', m.el).onclick = async () => {
    const { tot, dep, com, vat } = calc(), ids = $$('[data-cs]:checked', m.el).map(c => c.dataset.cs), bk = $('#csb', m.el).value, date = $('#csd', m.el).value;
    if (!ids.length || dep <= 0) return toast('Tick the card takings and enter the amount deposited', true);
    if (com < 0) return toast('The deposit is more than the takings ticked', true);
    const id = newId('cardset'), lines = [{ account: bk, debit: dep, credit: 0 }];
    if (com > 0) { lines.push({ account: 'Card commission', debit: r2(com - vat), credit: 0 }); if (vat) lines.push({ account: E.VAT_IN, debit: vat, credit: 0 }); }
    lines.push({ account: E.CARD_CLR, debit: 0, credit: tot });
    try {
      await saveDoc(id, { type: 'journal', ...numFor('journal'), date, description: `Card settlement: ${ids.length} card takings, commission ${fmt(com)}`, lines, cardSettlement: ids });
      for (const cid of ids) { const x = S.co.byId.get(cid); await saveDoc(cid, { ...x.d, cardSettled: id }, x.version); }
      if (lineX) await saveDoc(lineX.id, { ...lineX.d, match: id }, lineX.version);
      m.close(); toast('Card settlement posted'); done();
    } catch (e) { toast(errMsg(e), true); }
  };
}
function cardTab(main, head) {
  const on = !!st().cardClearing, open = cardOpen(), tot = r2(open.reduce((s, x) => s + num(x.d.total), 0));
  const setts = live('journal').filter(x => x.d.cardSettlement).sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '')).slice(0, 30);
  main.innerHTML = `${head}
    <div class="panel" style="padding:12px 14px"><label class="check"><input type="checkbox" id="ccon" ${on ? 'checked' : ''}> <b>Card takings go to "${E.CARD_CLR}"</b> until the bank deposits them</label>
      <p class="small muted" style="margin:6px 0 0">With this on, every receipt or sale paid by card waits in ${E.CARD_CLR}. When the bank deposits the day's card sales (less commission), record the settlement here or straight from the statement line. Leave it off if the bank credits each card payment in full.</p></div>
    <div class="figs" style="margin-top:10px"><div class="fig"><div class="v">${fmt(tot)}</div><div class="l">Card takings waiting (${open.length})</div></div></div>
    <div class="row noprint" style="margin:10px 0"><button class="btn primary" id="ccnew" ${open.length ? '' : 'disabled'}>Record a card settlement</button></div>
    ${open.length ? `<h2>Waiting for the bank</h2><div class="tablewrap"><table><tbody>${open.map(x => `<tr><td>${fdate(x.d.date)}</td><td>${esc(E.TYPES[x.d.type].label)} ${esc(x.d.number || '')}</td><td>${esc(x.d.party || '')}</td><td class="n">${fmt(x.d.total)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${setts.length ? `<h2>Recent settlements</h2><div class="tablewrap"><table><tbody>${setts.map(x => `<tr><td>${fdate(x.d.date)}</td><td><a data-link href="${base()}/journals/${esc(x.id)}">${esc(x.d.number || '')}</a></td><td>${esc(x.d.description || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  $('#ccon', main).onchange = async e => { try { await saveSettings({ ...st(), cardClearing: e.target.checked }); toast(e.target.checked ? 'Card takings now wait for settlement' : 'Card takings go straight to the bank'); } catch (er) { toast(errMsg(er), true); e.target.checked = !e.target.checked; } };
  $('#ccnew', main).onclick = () => cardDialog(null, bankLedgers()[0] || '', () => renderBankRec(main, new URLSearchParams('tab=card')));
}
