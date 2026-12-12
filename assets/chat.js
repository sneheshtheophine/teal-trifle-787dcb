// Chat: the Basix assistant (AI) for a company, with "Talk to a person" handing the chat to the Basics Tax team.
// The AI runs through the Supabase Edge Function `chat-agent` (the key never reaches the browser). Its tools run here,
// on the books this login can already see, so the assistant can never read more than the user could on screen.
// Drafts (invoice, quotation, receipt) open as a new, unsaved form: the user checks it and presses Save.
// Chats are kept in chat_threads / chat_messages; the firm answers from the Chat inbox (/chat-inbox).
import { S, sb, E, $, $$, esc, fmt, fdate, today, toast, errMsg, ctx, coName, vatReg } from './core.js';
import { go, base } from './ui.js';
import { featureOn } from './features.js';
import { accCan } from './access.js';

const { num, r2, keyOf, clean } = E;
const POLL_OPEN = 6000, POLL_CLOSED = 60000;
let C = null;   // the open company: { key, ai: box, staff: box }; a box = { kind, thread, status, conv, msgs, drafts, busy }
const A = () => C.ai;

export const chatOn = () => !!(S.co && featureOn('chat') && !S.co.driver && !S.co.rpOnly && !S.co.tsOnly && !S.co.supOnly && !S.co.leadsOnly && !S.co.ownership);

/* ---------- tools: run on this login's own books ---------- */
const inRange = (dt, from, to) => (!from || (dt || '') >= from) && (!to || (dt || '') <= to);
const partyNames = () => {
  const c = ctx(), names = new Map();
  for (const x of E.liveDocs(S.co.docs)) if (x.d.type === 'party' && clean(x.d.name)) names.set(keyOf(x.d.name), { name: clean(x.d.name), kind: x.d.side || '' });
  for (const L of c.ledgers.values()) if (['Receivables', 'Payables'].includes(L.group) && !names.has(keyOf(L.name))) names.set(keyOf(L.name), { name: L.name, kind: L.group === 'Receivables' ? 'customer' : 'supplier' });
  return [...names.values()];
};
function resolveParty(name) {
  const all = partyNames(), k = keyOf(name);
  const exact = all.find(p => keyOf(p.name) === k); if (exact) return { p: exact };
  const hits = all.filter(p => keyOf(p.name).includes(k) || k.includes(keyOf(p.name)));
  if (hits.length === 1) return { p: hits[0] };
  return { err: hits.length ? `Several names match "${name}": ${hits.slice(0, 8).map(h => h.name).join('; ')}. Ask which one.` : `No customer or supplier named "${name}".` };
}
const sumBy = (arr, f) => r2(arr.reduce((s, x) => s + num(f(x)), 0));
const accDocs = (type, from, to) => ctx().acc.filter(x => x.d.type === type && inRange(x.d.date, from, to));

const TOOLS = {
  find_parties({ query = '' }) {
    const bal = E.ledgerBalances(ctx(), '', ''), q = keyOf(query);
    const rows = partyNames().filter(p => !q || keyOf(p.name).includes(q)).map(p => ({ name: p.name, kind: p.kind, balance: (bal.get(keyOf(p.name)) || {}).close || 0 }));
    rows.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
    return { count: rows.length, parties: rows.slice(0, 20) };
  },
  party_statement({ name, from = '', to = '' }) {
    const r = resolveParty(name); if (r.err) return { error: r.err };
    const s = E.ledgerStatement(ctx(), r.p.name, from, to);
    return { party: r.p.name, from, to, opening: s.open, closing: s.close, total_debit: s.tdr, total_credit: s.tcr, entries_shown: Math.min(s.rows.length, 40), entries_total: s.rows.length,
      entries: s.rows.slice(-40).map(x => ({ date: x.date, type: x.type, number: x.number, debit: x.dr, credit: x.cr, balance: x.bal })) };
  },
  period_summary({ from, to }) {
    const c = ctx(), pl = E.profitAndLoss(c, from, to), bal = E.ledgerBalances(c, from, to);
    const mv = n => { const b = bal.get(keyOf(n)); return b ? r2(b.dr - b.cr) : 0; };
    const sales = accDocs('sales', from, to), purch = accDocs('purchase', from, to);
    return { from, to, sales_before_vat: sumBy(sales, x => x.d.net), sales_count: sales.length, purchases_before_vat: sumBy(purch, x => x.d.net), purchases_count: purch.length,
      receipts: sumBy(accDocs('receipt', from, to), x => x.d.total), payments: sumBy(accDocs('payment', from, to), x => x.d.total),
      output_vat: -mv(E.VAT_OUT), input_vat: mv(E.VAT_IN), revenue: pl.revenue, gross_profit: pl.gross, other_income: pl.otherInc, indirect_expenses: pl.indirect, net_profit: pl.net };
  },
  list_entries({ type, from = '', to = '', party = '', limit = 30 }) {
    const q = keyOf(party), out = E.outstanding(ctx()), due = new Map(out.map(o => [o.id, o]));
    let rows = E.liveDocs(S.co.docs).filter(x => x.d.type === type && inRange(x.d.date, from, to) && (!q || keyOf(x.d.party || x.d.account).includes(q)));
    rows.sort((a, b) => String(b.d.date || '').localeCompare(String(a.d.date || '')));
    const n = rows.length; rows = rows.slice(0, Math.min(50, Math.max(1, +limit || 30)));
    return { type, count: n, shown: rows.length, entries: rows.map(x => { const o = due.get(x.id); return { date: x.d.date, number: x.d.number, party: x.d.party || x.d.account || '', description: String(x.d.description || '').slice(0, 80), before_vat: num(x.d.net), vat: num(x.d.vat), total: num(x.d.total), ...(o ? { balance_due: o.due_amt } : {}) }; }) };
  },
  unpaid_invoices({ kind, party = '' }) {
    const q = keyOf(party), t = today();
    const rows = E.outstandingTied(ctx()).filter(o => o.type === kind && o.due_amt > 0.004 && (!q || keyOf(o.party).includes(q)))
      .sort((a, b) => String(a.due || a.date).localeCompare(String(b.due || b.date)));
    return { kind, count: rows.length, total_due: sumBy(rows, o => o.due_amt), invoices: rows.slice(0, 40).map(o => ({ number: o.number, party: o.party, date: o.date, due_date: o.due || '', total: o.total, paid: o.paid, due: o.due_amt,
      days_overdue: o.due && o.due < t ? Math.round((new Date(t) - new Date(o.due)) / 864e5) : 0 })) };
  },
  cash_bank_balances() {
    const c = ctx(), bal = E.ledgerBalances(c, '', '');
    const rows = [...c.ledgers.values()].filter(L => L.group === 'Cash & bank').map(L => ({ account: L.name, balance: (bal.get(keyOf(L.name)) || {}).close || 0 }));
    return { accounts: rows, total: sumBy(rows, x => x.balance) };
  },
  find_items({ query = '' }) {
    const c = ctx(), q = keyOf(query), st = new Map(E.stockAt(S.co.docs, today()).rows.map(r => [r.item.id, r.qty]));
    const rows = c.items.filter(i => !q || keyOf(i.d.name).includes(q) || keyOf(i.d.code).includes(q));
    return { count: rows.length, items: rows.slice(0, 25).map(i => ({ name: i.d.name, kind: i.d.kind || 'product', unit: i.d.unit || '', sale_rate: num(i.d.saleRate), purchase_rate: num(i.d.purchaseRate), in_stock: st.has(i.id) ? st.get(i.id) : null })) };
  },
  list_accounts({ group = '' }) {
    const c = ctx(), bal = E.ledgerBalances(c, '', ''), g = keyOf(group);
    const rows = [...c.ledgers.values()].filter(L => !g || keyOf(L.group).includes(g)).map(L => ({ name: L.name, group: L.group, balance: (bal.get(keyOf(L.name)) || {}).close || 0 }));
    rows.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
    return { count: rows.length, accounts: rows.slice(0, 120) };
  },
  prepare_entry(a) { return makeEntry(a); },
  draft_sales_invoice(a) { return makeEntry({ ...a, type: 'sales' }); },
  draft_quotation(a) { return makeEntry({ ...a, type: 'quotation', description: a.subject }); },
  draft_receipt(a) { return makeEntry({ ...a, type: 'receipt' }); },
  talk_to_person({ reason }) { A().suggestStaff = String(reason || '').slice(0, 300); return { ok: true, note: 'A "Chat with Basix staff" button is shown under your answer. Tell the user to tap it (or the second chat button) to write to the Basics Tax team; you cannot pass messages to them yourself.' }; },
};

const MODES = ['Cash', 'Cheque', 'Bank transfer', 'Card'];
const ledgerName = name => { const k = keyOf(name); const L = [...ctx().ledgers.values()].find(x => keyOf(x.name) === k); return L ? L.name : clean(name); };
/** prepare any new entry for the user to post (or open and edit); nothing is saved here */
function makeEntry(a) {
  const type = String(a.type || ''), T = E.TYPES[type];
  if (!T) return { error: `Unknown entry type "${type}".` };
  if (!accCan('create', type)) return { error: `This login cannot create ${T.plural.toLowerCase()}. Tell the user to ask the office.` };
  const d = {}, notes = [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) d.date = a.date;
  if (a.description) d.description = String(a.description).slice(0, 200);
  const needParty = ['sales', 'purchase', 'quotation', 'delivery'].includes(type) || ((type === 'receipt' || type === 'payment') && !a.expense_account);
  if (a.party || needParty) { const r = resolveParty(a.party || ''); if (r.err && needParty) return { error: r.err }; if (!r.err) d.party = r.p.name; else d.party = clean(a.party); }
  if (type === 'journal' || type === 'contra') {
    d.lines = (a.journal_lines || []).map(l => ({ account: ledgerName(l.account), debit: r2(num(l.debit)) || '', credit: r2(num(l.credit)) || '' })).filter(l => l.account && (l.debit || l.credit));
    const dr = sumBy(d.lines, l => l.debit), cr = sumBy(d.lines, l => l.credit);
    if (d.lines.length < 2) return { error: 'A journal needs at least two account lines.' };
    if (Math.abs(dr - cr) > 0.004) return { error: `Debit ${dr} and credit ${cr} do not match.` };
    d.total = dr;
  } else if (type === 'receipt' || type === 'payment') {
    d.total = r2(num(a.amount)); if (!(d.total > 0)) return { error: 'Give the amount.' };
    if (a.expense_account) d.account = ledgerName(a.expense_account);
    d.mode = MODES.find(m => keyOf(m) === keyOf(a.mode)) || '';
    if (!d.mode) notes.push('Mode (cash, cheque, bank transfer or card) is missing.');
    if (a.cash_account) d.cashAccount = ledgerName(a.cash_account); else notes.push(`${type === 'receipt' ? 'Received into' : 'Paid from'} account (cash or bank) is missing.`);
    if (a.collected_by) d.collectedBy = clean(a.collected_by); else if (['Cash', 'Cheque'].includes(d.mode)) notes.push(`${type === 'receipt' ? 'Collected by' : 'Handed over by'} is missing (needed for cash and cheque).`);
    if (a.cheque_number) d.refNo = clean(a.cheque_number);
    if (d.party && a.settle) {   // settle invoices / bills: their numbers, or "oldest" first
      const open = E.outstanding(ctx()).filter(o => o.type === (type === 'receipt' ? 'sales' : 'purchase') && keyOf(o.party) === keyOf(d.party) && o.due_amt > 0.004).sort((x, y) => String(x.date).localeCompare(String(y.date)));
      const want = Array.isArray(a.settle) ? a.settle.map(keyOf) : null;
      let left = d.total; d.allocations = [];
      for (const o of open) { if (want && !want.includes(keyOf(o.number))) continue; if (left <= 0.004) break; const amt = r2(Math.min(left, o.due_amt)); d.allocations.push({ billId: o.id, number: o.number, amount: amt }); left = r2(left - amt); }
      if (want && d.allocations.length < want.length) notes.push('Some invoice numbers to settle were not found as unpaid.');
    }
  } else {
    d.items = (a.lines || []).slice(0, 40).map(l => { const q = num(l.qty) || 1, rt = num(l.rate); return { description: clean(l.description).slice(0, 200), details: String(l.details || '').slice(0, 500), qty: q, unit: clean(l.unit), rate: rt, amount: r2(q * rt) }; }).filter(l => l.description);
    if (type === 'purchase' && !d.items.length && num(a.amount) > 0) { d.net = r2(num(a.amount)); if (a.expense_account) d.account = ledgerName(a.expense_account); }
    else if (!d.items.length) return { error: 'Give at least one line (description, quantity, rate).' };
    if (type === 'purchase' && a.number) d.number = clean(a.number);
    if (type === 'purchase' && a.expense_account && d.items.length) d.account = ledgerName(a.expense_account);
    if (['sales', 'purchase'].includes(type) && a.mode) { d.mode = MODES.find(m => keyOf(m) === keyOf(a.mode)) || ''; if (a.cash_account) d.cashAccount = ledgerName(a.cash_account); }
  }
  if (['sales', 'purchase', 'quotation', 'delivery'].includes(type)) {
    if (type !== 'purchase' && !vatReg()) d.rate = 'none';   // a company that is not VAT registered never charges VAT
    else if (['5', '0', 'exempt', 'none'].includes(String(a.vat_rate))) d.rate = String(a.vat_rate);
  }
  const net = d.items && d.items.length ? sumBy(d.items, l => l.amount) : r2(num(d.net || d.total));
  const pct = d.items || d.net ? (String(d.rate ?? (vatReg() ? '5' : 'none')) === '5' ? 5 : 0) : 0;
  const total = type === 'receipt' || type === 'payment' || type === 'journal' || type === 'contra' ? d.total : r2(net + r2(net * pct / 100));
  const id = 'dr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const label = `${type === 'sales' ? 'Sales invoice' : type === 'purchase' ? 'Purchase bill' : T.label}${d.party ? ' · ' + d.party : d.account ? ' · ' + d.account : ''}`;
  A().drafts[id] = { type, d, label, total, postable: !['quotation', 'delivery'].includes(type) || true };
  return { draft_id: id, type, party: d.party || '', total, settles: (d.allocations || []).map(x => `${x.number}: ${x.amount}`), missing: notes,
    note: notes.length ? 'Ask the user for what is missing before they post, or tell them the form will ask.' : 'Ready. A card with "Post entry" and "Open to edit" is shown. Nothing is saved until the user taps Post entry; then it is saved through the normal form checks.' };
}
function openDraft(id, post) {
  const dr = C && A().drafts[id]; if (!dr) return toast('This entry is no longer available. Ask again.', true);
  if (dr.posted) return toast('Already posted.');
  sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type: dr.type, key: S.co.key, post: !!post, d: { ...dr.d, chatRef: id } }));
  go(`${base()}/${E.TYPES[dr.type].page}/new?draft=1${post ? '&post=1' : ''}`);
  if (post) watchPosted(id);
}
/* after Post: the form saves it with all its usual checks; report back in the chat when the entry appears */
function watchPosted(id) {
  const t0 = Date.now(), B = A(), key = C.key;
  const tick = setInterval(async () => {
    if (!C || C.key !== key) return clearInterval(tick);
    const x = E.liveDocs(S.co.docs).find(z => z.d.chatRef === id);
    if (x) {
      clearInterval(tick); B.drafts[id].posted = x.id;
      await addMsg(B, 'ai', `✅ Posted: ${B.drafts[id].label}${x.d.number ? ' · No. ' + x.d.number : ''} · AED ${fmt(num(x.d.total))}.`, { posted: { id: x.id, type: x.d.type } });
      draw('ai'); return;
    }
    if (Date.now() - t0 > 90000) { clearInterval(tick); await addMsg(B, 'system', 'Not posted yet. The form shows what is missing; fix it there and press Save.'); draw('ai'); }
  }, 1500);
}

/* ---------- storage (one thread per box: AI chat and staff chat are separate) ---------- */
async function loadThread(B) {
  const { data } = await sb.from('chat_threads').select('*').eq('register_key', C.key).eq('user_id', S.user.id).eq('kind', B.kind).neq('status', 'closed').order('last_at', { ascending: false }).limit(1);
  const t = data && data[0]; if (!t) return;
  const { data: m } = await sb.from('chat_messages').select('*').eq('thread_id', t.id).order('created_at');
  B.thread = t; B.status = t.status; B.msgs = m || []; B.msgs.forEach(x => B.seen.add(x.id));
  if (B.kind === 'ai') {   // the AI keeps the text of the conversation (not the old tool steps)
    for (const x of B.msgs) if (x.role === 'user' || x.role === 'ai') { const role = x.role === 'user' ? 'user' : 'assistant'; const last = B.conv[B.conv.length - 1]; if (last && last.role === role) last.content += '\n' + x.body; else B.conv.push({ role, content: x.body }); }
    if (B.conv.length && B.conv[B.conv.length - 1].role === 'user') B.conv.pop();
  }
}
async function ensureThread(B, firstText) {
  if (B.thread) return B.thread;
  const { data, error } = await sb.from('chat_threads').insert({ register_key: C.key, kind: B.kind, status: B.kind === 'staff' ? 'waiting' : 'ai', user_email: S.user.email, title: firstText.slice(0, 80) }).select().single();
  if (error) throw error;
  B.thread = data; B.status = data.status; return data;
}
async function addMsg(B, role, body, meta, extra) {
  const t = B.thread; if (!t) return;
  const { data, error } = await sb.from('chat_messages').insert({ thread_id: t.id, register_key: C.key, role, author_email: S.user.email, body, meta: meta || null }).select().single();
  if (error) { toast(errMsg(error), true); return; }
  B.msgs.push(data); B.seen.add(data.id);
  const now = new Date().toISOString();
  await sb.from('chat_threads').update({ last_at: now, user_seen_at: now, ...(extra || {}) }).eq('id', t.id);
}
const newBox = kind => ({ kind, thread: null, status: kind === 'staff' ? 'waiting' : 'ai', conv: [], msgs: [], drafts: {}, pendingDrafts: [], seen: new Set(), busy: false, suggestStaff: '' });

/* ---------- AI turn ---------- */
async function askAI() {
  const B = A();
  for (let round = 0; round < 7; round++) {
    const { data, error } = await sb.functions.invoke('chat-agent', { body: { register: C.key, vat_registered: vatReg(), messages: B.conv } });
    if (error || !data || data.error) {
      let code = data && data.error; try { const b = error && error.context && await error.context.json(); code = (b && b.error) || code; } catch (_) { /* ignore */ }
      const msg = { limit_reached: 'This month’s AI chat limit for your company has been used. It opens again on the 1st of next month. You can still write to Basix staff.', not_enabled: 'Chat is not switched on for this company.', rate_limited: 'Daily limit for the AI chat reached. Try again tomorrow, or write to Basix staff.', no_credit: 'The AI service is out of credit. Please write to Basix staff.', bad_key: 'The AI service is not set up correctly. Please write to Basix staff.', not_configured: 'The AI service is not set up yet.' }[code] || 'The assistant could not answer just now. Try again, or write to Basix staff.';
      return { text: msg, failed: true };
    }
    const content = data.content || [];
    B.conv.push({ role: 'assistant', content });
    const uses = content.filter(c => c.type === 'tool_use');
    if (!uses.length || data.stop_reason !== 'tool_use') return { text: content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim() };
    const results = [];
    for (const u of uses) {
      let out; try { const f = TOOLS[u.name]; out = f ? await f(u.input || {}) : { error: 'Unknown tool' }; } catch (e) { out = { error: String(e && e.message || e) }; }
      let js = JSON.stringify(out); if (js.length > 20000) js = js.slice(0, 20000) + '…(cut)';
      results.push({ type: 'tool_result', tool_use_id: u.id, content: js });
      if (out && out.draft_id) B.pendingDrafts.push(out.draft_id);   // prepare_entry and the older draft tools
    }
    B.conv.push({ role: 'user', content: results });
    draw('ai', 'thinking');
  }
  return { text: 'That took too many steps. Please ask in a simpler way.' };
}

async function send(kind, text) {
  const B = C[kind]; text = clean(text); if (!text || B.busy) return;
  B.busy = true;
  try {
    await ensureThread(B, text);
    if (kind === 'staff') {   // straight to the Basics Tax team
      await addMsg(B, 'user', text, null, { status: 'waiting' }); B.status = 'waiting'; return;
    }
    await addMsg(B, 'user', text);
    draw('ai', 'thinking');
    const mark = B.conv.length;
    B.conv.push({ role: 'user', content: text });
    B.pendingDrafts = []; B.suggestStaff = '';
    const r = await askAI();
    if (r.failed) B.conv.length = mark;   // keep the AI conversation valid after a failed turn
    const drafts = B.pendingDrafts.map(id => ({ id, label: B.drafts[id].label, total: B.drafts[id].total }));
    const meta = drafts.length || B.suggestStaff || r.failed ? { ...(drafts.length ? { drafts } : {}), ...(B.suggestStaff || r.failed ? { staff: text } : {}) } : null;
    await addMsg(B, 'ai', r.text || (drafts.length ? 'Your draft is ready.' : '…'), meta);
  } catch (e) { toast(errMsg(e), true); }
  finally { B.busy = false; draw(kind); }
}

/* ---------- view ---------- */
function md(t) {   // small, safe markdown: bold, bullet lists, pipe tables, line breaks
  const lines = esc(t).split('\n'), out = []; let tbl = null, ul = false;
  const flush = () => { if (tbl) { out.push(`<table class="chtab">${tbl.map((r, i) => `<tr>${r.map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('')}</tr>`).join('')}</table>`); tbl = null; } if (ul) { out.push('</ul>'); ul = false; } };
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^\s*\|.*\|\s*$/.test(l)) { if (/^\s*\|[\s:-]+\|[\s|:-]*$/.test(l)) continue; const cells = l.trim().slice(1, -1).split('|').map(c => c.trim()); if (ul) { out.push('</ul>'); ul = false; } (tbl = tbl || []).push(cells); continue; }
    if (/^\s*[-*•]\s+/.test(l)) { if (tbl) flush(); if (!ul) { out.push('<ul>'); ul = true; } out.push(`<li>${l.replace(/^\s*[-*•]\s+/, '')}</li>`); continue; }
    flush(); out.push(l.trim() ? `<div>${l}</div>` : '<div style="height:6px"></div>');
  }
  flush(); return out.join('');
}
const who = m => m.role === 'user' ? 'You' : m.role === 'ai' ? 'Basix AI' : m.role === 'staff' ? 'Basix staff' + (m.author_email ? '' : '') : '';
const tm = m => new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function msgHtml(B, m) {
  if (m.role === 'system') return `<div class="chsys">${esc(m.body)}</div>`;
  const drafts = (m.meta && m.meta.drafts) || [], staff = m.meta && m.meta.staff;
  return `<div class="chmsg ${m.role}"><div class="chwho">${who(m)} · ${tm(m)}</div>
    <div class="chbody">${m.role === 'user' ? esc(m.body).replace(/\n/g, '<br>') : md(m.body)}</div>
    ${drafts.map(d => { const live = B.drafts[d.id], done = live && live.posted; return `<div class="chdraft"><div><b>${esc(d.label)}</b><br><span class="small muted">AED ${fmt(d.total)} · ${done ? 'posted' : 'not saved yet'}</span></div>
      <div class="row" style="gap:6px;flex-wrap:nowrap">${done ? '<span class="badge green">Posted</span>' : live ? `<button class="btn sm" data-draft="${esc(d.id)}">Open to edit</button><button class="btn sm primary" data-post="${esc(d.id)}">Post entry</button>` : '<span class="small muted">Ask again to post</span>'}</div></div>`; }).join('')}
    ${staff ? `<div class="chdraft"><div class="small">Need a person? Write to the Basics Tax team.</div><button class="btn sm" data-tostaff="${esc(staff)}">Chat with Basix staff</button></div>` : ''}</div>`;
}
const HINT = {
  ai: 'Ask Basix AI about your books, or tell it what to record: “Received 2,000 cash from Unifresh against their oldest invoice”, “Paid DEWA 450 by bank”, “Invoice Al Shams 3 visits at 500”. It prepares the entry; tap Post entry to save it.',
  staff: 'Write to the Basics Tax team: VAT and corporate tax, corrections, questions about your account. A member of staff will reply here.',
};
function draw(kind, state) {
  const p = $(`#chpanel-${kind}`); if (!p || !C) return;
  const B = C[kind], list = $('.chlist', p);
  if (kind === 'staff') $('.chmode', p).innerHTML = B.thread ? (B.status === 'human' ? '<span class="badge green">Basix staff replied</span>' : '<span class="badge amber">Waiting for Basix staff</span>') : '<span class="badge">Basics Tax team</span>';
  list.innerHTML = (B.msgs.length ? B.msgs.map(m => msgHtml(B, m)).join('') : `<div class="chsys">${HINT[kind]}</div>`)
    + (state === 'thinking' ? '<div class="chmsg ai"><div class="chbody muted">Thinking…</div></div>' : '');
  list.scrollTop = list.scrollHeight;
  $('.chsend', p).disabled = !!B.busy;
  $$('[data-draft]', list).forEach(b => b.onclick = () => openDraft(b.dataset.draft));
  $$('[data-post]', list).forEach(b => b.onclick = () => { b.disabled = true; openDraft(b.dataset.post, true); });
  $$('[data-tostaff]', list).forEach(b => b.onclick = () => openBox('staff', b.dataset.tostaff));
}
function openBox(kind, prefill) {
  for (const k of ['ai', 'staff']) { const p = $(`#chpanel-${k}`); if (p) p.hidden = k !== kind; }
  const fab = $(`#chfab-${kind}`); if (fab) fab.classList.remove('chnew');
  draw(kind);
  const ta = $(`#chpanel-${kind} textarea`); if (ta) { if (prefill && !ta.value) ta.value = prefill; ta.focus(); }
  const B = C[kind]; if (B.thread) sb.from('chat_threads').update({ user_seen_at: new Date().toISOString() }).eq('id', B.thread.id);
}
async function poll() {   // new replies from Basix staff
  const B = C && C.staff; if (!B || !B.thread) return;
  const { data: t } = await sb.from('chat_threads').select('status').eq('id', B.thread.id).maybeSingle();
  if (t) B.status = t.status;
  const last = B.msgs.length ? B.msgs[B.msgs.length - 1].created_at : '1970-01-01';
  const { data } = await sb.from('chat_messages').select('*').eq('thread_id', B.thread.id).gt('created_at', last).order('created_at');
  const fresh = (data || []).filter(m => !B.seen.has(m.id)); if (!fresh.length) return;
  fresh.forEach(m => { B.msgs.push(m); B.seen.add(m.id); });
  const p = $('#chpanel-staff');
  if (p && !p.hidden) { draw('staff'); sb.from('chat_threads').update({ user_seen_at: new Date().toISOString() }).eq('id', B.thread.id); }
  else if (fresh.some(m => m.role === 'staff')) { const f = $('#chfab-staff'); if (f) f.classList.add('chnew'); toast('New reply from Basix staff'); }
}

const panel = (kind, title) => `<div id="chpanel-${kind}" class="chpanel ${kind}" hidden role="dialog" aria-label="${title}">
  <div class="chhead"><b>${title}</b><span class="grow"></span><button class="linkbtn" data-chnew="${kind}" title="Start a new chat">New chat</button><button class="chx" data-chclose="${kind}" aria-label="Close">×</button></div>
  <div class="chmode">${kind === 'ai' ? '<span class="badge green">Answers and records entries</span> <span class="small muted">· you tap Post to save</span>' : ''}</div>
  <div class="chlist"></div>
  <form class="chform" data-chform="${kind}"><textarea rows="2" placeholder="${kind === 'ai' ? 'Ask Basix AI…' : 'Write to Basix staff…'}" maxlength="2000"></textarea><button class="btn primary chsend">Send</button></form></div>`;

/** put the two chat buttons on the company's pages (once per page draw) */
export async function mountChat() {
  const old = $('#chwrap');
  if (!chatOn()) { if (old) old.remove(); if (C && C.timer) clearInterval(C.timer); C = null; return; }
  if (!C || C.key !== S.co.key) {
    if (C && C.timer) clearInterval(C.timer);
    if (old) old.remove();
    C = { key: S.co.key, ai: newBox('ai'), staff: newBox('staff'), timer: null };
    try { await Promise.all([loadThread(C.ai), loadThread(C.staff)]); } catch (_) { /* tables not reachable: chat still opens */ }
  }
  if ($('#chwrap')) return;
  const w = document.createElement('div'); w.id = 'chwrap'; w.className = 'noprint';
  w.innerHTML = `<div class="chfabs"><button id="chfab-staff" class="chfab staff" title="Chat with Basix staff (Basics Tax team)" aria-label="Chat with Basix staff">👤<span>Staff</span></button>
      <button id="chfab-ai" class="chfab" title="Chat with Basix AI" aria-label="Chat with Basix AI">🤖<span>AI</span></button></div>
    ${panel('ai', 'Chat with Basix AI')}${panel('staff', 'Chat with Basix staff')}`;
  document.body.appendChild(w);
  for (const kind of ['ai', 'staff']) {
    $(`#chfab-${kind}`).onclick = () => { const p = $(`#chpanel-${kind}`); if (p.hidden) openBox(kind); else p.hidden = true; };
    $(`[data-chclose="${kind}"]`).onclick = () => { $(`#chpanel-${kind}`).hidden = true; };
    $(`[data-chnew="${kind}"]`).onclick = async () => { const B = C[kind]; if (B.thread) await sb.from('chat_threads').update({ status: 'closed' }).eq('id', B.thread.id); C[kind] = newBox(kind); draw(kind); };
    const fm = $(`[data-chform="${kind}"]`), ta = $('textarea', fm);
    fm.onsubmit = e => { e.preventDefault(); const v = ta.value; ta.value = ''; send(kind, v); };
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); fm.requestSubmit(); } };
  }
  if (C.staff.msgs.some(m => m.role === 'staff' && (!C.staff.thread.user_seen_at || m.created_at > C.staff.thread.user_seen_at))) $('#chfab-staff').classList.add('chnew');
  if (C.timer) clearInterval(C.timer);
  let n = 0;
  C.timer = setInterval(() => { if (document.hidden || !C) return; n++; const open = $('#chpanel-staff') && !$('#chpanel-staff').hidden; if (open || n % 6 === 0) poll(); }, 8000);
}

/* ---------- the firm's inbox ---------- */
export async function renderChatInbox(main, query) {
  const names = new Map((S.regs || []).map(r => [r.key, r.name]));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Chat inbox</h1><p class="muted">Messages from client companies to Basix staff. “Waiting for us” means the client wrote last.</p></div>
    <div class="row"><select id="cifilter"><option value="open">Open chats</option><option value="waiting">Waiting for us</option><option value="all">All, including closed</option></select><button class="btn" id="cilimits">AI limits</button></div></div>
    <div id="cilimbox" class="card" hidden></div>
    <div class="chinbox"><div id="cilist" class="cilist"></div><div id="cithread" class="cithread"><p class="muted">Choose a chat.</p></div></div>`;
  let cur = query.get('t') || '', timer = null;
  const list = async () => {
    const f = $('#cifilter', main).value;
    let q = sb.from('chat_threads').select('*').eq('kind', 'staff').order('last_at', { ascending: false }).limit(200);
    if (f === 'open') q = q.neq('status', 'closed'); if (f === 'waiting') q = q.eq('status', 'waiting');
    const { data, error } = await q; if (error) { $('#cilist', main).innerHTML = `<p class="error">${esc(errMsg(error))}</p>`; return; }
    const rows = (data || []).sort((a, b) => (a.status === 'waiting' ? 0 : 1) - (b.status === 'waiting' ? 0 : 1));
    $('#cilist', main).innerHTML = rows.length ? rows.map(t => { const unread = !t.staff_seen_at || t.staff_seen_at < t.last_at;
      return `<button class="ciitem ${t.id === cur ? 'on' : ''}" data-t="${t.id}"><b>${esc(names.get(t.register_key) || t.register_key)}</b>${unread ? ' <span class="cnt">new</span>' : ''}<br>
        <span class="small">${esc(t.user_email || '')}</span><br><span class="small muted">${esc(t.title || '')}</span><br>
        <span class="badge ${t.status === 'waiting' ? 'amber' : t.status === 'human' ? 'green' : ''}">${{ ai: 'Open', waiting: 'Waiting for us', human: 'Replied', closed: 'Closed' }[t.status]}</span> <span class="small muted">${fdate(t.last_at.slice(0, 10))} ${new Date(t.last_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></button>`; }).join('') : '<p class="muted">No chats.</p>';
    $$('[data-t]', main).forEach(b => b.onclick = () => { cur = b.dataset.t; history.replaceState({}, '', '/chat-inbox?t=' + cur); list(); thread(); });
  };
  const thread = async () => {
    const box = $('#cithread', main); if (!cur) return;
    const [{ data: t }, { data: m }] = await Promise.all([sb.from('chat_threads').select('*').eq('id', cur).maybeSingle(), sb.from('chat_messages').select('*').eq('thread_id', cur).order('created_at')]);
    if (!t) { box.innerHTML = '<p class="muted">Chat not found.</p>'; return; }
    const keep = $('#cireply', box) ? $('#cireply', box).value : '';
    box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><div><b>${esc(names.get(t.register_key) || t.register_key)}</b> · ${esc(t.user_email || '')}</div>
        <div class="row"><a class="btn sm" data-link href="/r/${esc(t.register_key)}">Open company</a>${t.status !== 'closed' ? '<button class="btn sm" id="ciclose">Close chat</button>' : ''}</div></div>
      <div class="chlist" style="height:52vh">${(m || []).map(x => x.role === 'system' ? `<div class="chsys">${esc(x.body)}</div>` : `<div class="chmsg ${x.role === 'staff' ? 'user' : x.role === 'user' ? 'client' : x.role}"><div class="chwho">${x.role === 'staff' ? 'Basics Tax · ' + esc(x.author_email || '') : x.role === 'ai' ? 'Basix assistant (AI)' : 'Client'} · ${fdate(x.created_at.slice(0, 10))} ${new Date(x.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div><div class="chbody">${x.role === 'ai' ? md(x.body) : esc(x.body).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>
      ${t.status !== 'closed' ? `<form id="ciform" class="chform"><textarea id="cireply" rows="3" placeholder="Reply to the client…" maxlength="4000"></textarea><button class="btn primary">Send</button></form>` : '<p class="muted">This chat is closed.</p>'}`;
    const l = $('.chlist', box); l.scrollTop = l.scrollHeight;
    if ($('#cireply', box)) $('#cireply', box).value = keep;
    await sb.from('chat_threads').update({ staff_seen_at: new Date().toISOString() }).eq('id', t.id);
    const cl = $('#ciclose', box); if (cl) cl.onclick = async () => { await sb.from('chat_threads').update({ status: 'closed' }).eq('id', t.id); list(); thread(); };
    const fm = $('#ciform', box); if (fm) fm.onsubmit = async e => { e.preventDefault(); const v = clean($('#cireply', box).value); if (!v) return;
      const { error } = await sb.from('chat_messages').insert({ thread_id: t.id, register_key: t.register_key, role: 'staff', author_email: S.user.email, body: v });
      if (error) return toast(errMsg(error), true);
      const now = new Date().toISOString();
      await sb.from('chat_threads').update({ status: 'human', last_at: now, staff_seen_at: now }).eq('id', t.id);
      $('#cireply', box).value = ''; list(); thread(); };
  };
  $('#cifilter', main).onchange = list;
  // AI limits: each company's AI spend this month and its monthly limit (the firm can change it)
  const limits = async () => {
    const box = $('#cilimbox', main);
    const { data, error } = await sb.rpc('ezb_chat_limits', { p_default: 5 });
    if (error) { box.innerHTML = `<p class="error">${esc(errMsg(error))}</p>`; return; }
    const rows = (data || []).filter(r => r.chat_on || num(r.spent_aed) > 0);
    box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">AI chat limits (AED per month)</h3><button class="btn sm" id="cilimclose">Close</button></div>
      <p class="muted small">The AI stops answering for a company when its spend this month reaches its limit; it opens again on the 1st. The standard limit is AED 5. The Staff chat has no AI cost.</p>
      ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>Company</th><th>Chat</th><th class="num">Used this month</th><th class="num">Limit (AED)</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.company)}</td><td>${r.chat_on ? '<span class="badge green">On</span>' : '<span class="badge">Off</span>'}</td>
        <td class="num">${fmt(num(r.spent_aed))}${num(r.spent_aed) >= num(r.limit_aed) ? ' <span class="badge amber">limit reached</span>' : ''}</td>
        <td class="num"><input type="number" min="0" max="1000" step="0.5" style="width:90px;text-align:right" data-lim="${esc(r.register_key)}" value="${num(r.limit_aed)}"></td>
        <td><button class="btn sm primary" data-limsave="${esc(r.register_key)}">Save</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No company has Chat switched on yet. Tick Chat for a company in Feature access.</p>'}`;
    $('#cilimclose', box).onclick = () => { box.hidden = true; };
    $$('[data-limsave]', box).forEach(b => b.onclick = async () => {
      const k = b.dataset.limsave, v = num($(`[data-lim="${k}"]`, box).value);
      const { error: e } = await sb.rpc('ezb_set_chat_limit', { k, p_aed: v });
      if (e) return toast(errMsg(e), true);
      toast(`AI limit saved: AED ${fmt(v)} a month`); limits();
    });
  };
  $('#cilimits', main).onclick = () => { const box = $('#cilimbox', main); box.hidden = !box.hidden; if (!box.hidden) limits(); };
  await list(); if (cur) await thread();
  timer = setInterval(() => { if (location.pathname !== '/chat-inbox') return clearInterval(timer); if (document.hidden) return; list(); const r = $('#cireply', main); if (!r || !r.value) thread(); }, 8000);
}
