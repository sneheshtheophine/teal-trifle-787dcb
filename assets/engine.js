// EzyBill4u accounting engine. Works on the existing register documents
// (docs.data with type sales/purchase/receipt/payment/journal/contra/quotation/item).
// Pure functions only: no network, no DOM.

export const VAT_OUT = 'Output VAT', VAT_IN = 'Input VAT', SALES = 'Sales', PURCH = 'Purchases',
  ROUND = 'Rounding off', SUSP = 'Suspense', DIFF = 'Difference in opening balances',
  PLBF = 'Profit & loss account (brought forward)';

export const TYPES = {
  sales: { label: 'Sales', plural: 'Sales invoices', tally: 'Sales', page: 'sales' },
  purchase: { label: 'Purchase', plural: 'Purchase bills', tally: 'Purchase', page: 'purchases' },
  receipt: { label: 'Receipt', plural: 'Receipts', tally: 'Receipt', page: 'receipts' },
  payment: { label: 'Payment', plural: 'Payments', tally: 'Payment', page: 'payments' },
  journal: { label: 'Journal', plural: 'Journals', tally: 'Journal', page: 'journals' },
  contra: { label: 'Contra', plural: 'Contra entries', tally: 'Contra', page: 'contra' },
  quotation: { label: 'Quotation', plural: 'Quotations', tally: null, page: 'quotations' },
  delivery: { label: 'Delivery order', plural: 'Delivery orders', tally: null, page: 'delivery-orders' },
};

export const GROUPS = [
  ['Cash & bank', 'asset', 'Cash-in-Hand'],
  ['Receivables', 'asset', 'Sundry Debtors'],
  ['Advances & prepayments', 'asset', 'Loans & Advances (Asset)'],
  ['Other current assets', 'asset', 'Current Assets'],
  ['Inventory', 'asset', 'Stock-in-Hand'],
  ['Fixed assets', 'asset', 'Fixed Assets'],
  ['Payables', 'liability', 'Sundry Creditors'],
  ['Credit cards', 'liability', 'Bank OD A/c'],
  ['Duties & taxes', 'liability', 'Duties & Taxes'],
  ['Other current liabilities', 'liability', 'Current Liabilities'],
  ['Loans', 'liability', 'Loans (Liability)'],
  ['Capital', 'equity', 'Capital Account'],
  ['Drawings', 'equity', 'Capital Account'],
  ['Revenue', 'income', 'Sales Accounts'],
  ['Other income', 'income', 'Indirect Incomes'],
  ['Direct costs', 'expense', 'Direct Expenses'],
  ['Indirect expenses', 'expense', 'Indirect Expenses'],
].map(([name, nature, tally]) => ({ name, nature, tally }));
const GI = Object.fromEntries(GROUPS.map(g => [g.name.toLowerCase(), g]));
export const groupInfo = g => GI[String(g || '').toLowerCase()] || { name: g, nature: 'asset', tally: 'Current Assets' };
export const isPL = g => ['income', 'expense'].includes(groupInfo(g).nature);

export const EMIRATES = ['ABU DHABI', 'DUBAI', 'SHARJAH', 'AJMAN', 'UMM AL QUWAIN', 'RAS AL KHAIMAH', 'FUJAIRAH'];
export function emirateOf(s) {
  const u = String(s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!u) return '';
  if (/ABU ?DHABI|AL AIN/.test(u)) return 'ABU DHABI';
  if (/DUBAI|DXB/.test(u)) return 'DUBAI';
  if (/SHARJAH|SHJ/.test(u)) return 'SHARJAH';
  if (/AJMAN/.test(u)) return 'AJMAN';
  if (/UMM|UAQ/.test(u)) return 'UMM AL QUWAIN';
  if (/RAS|RAK|KHAIMAH/.test(u)) return 'RAS AL KHAIMAH';
  if (/FUJ/.test(u)) return 'FUJAIRAH';
  return '';
}

export const r2 = n => Math.round((+n + Number.EPSILON) * 100) / 100;
export const num = v => {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return isFinite(n) ? n : 0;
};
export const keyOf = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const clean = s => String(s ?? '').trim().replace(/\s+/g, ' ');

/** Live (not deleted) accounting docs. docs: [{id, version, d}] */
export const liveDocs = docs => docs.filter(x => x.d && x.d.type && x.d.deleted !== true);
export const isHeld = d => d.approval === 'pending' || d.approval === 'rejected' || d.dupHold === true;   // dupHold: a Tally entry that may duplicate a Basix one waits on Tally reconciliation

// post-dated cheques sit in these until they clear (a contra moves them to the bank); card takings in the clearing account
export const PDC_IN = 'PDC received', PDC_OUT = 'PDC issued', CARD_CLR = 'Card settlements pending';
export function settleOf(d) {
  if (d.pdc === true && d.mode === 'Cheque') return d.type === 'receipt' || d.type === 'sales' ? PDC_IN : PDC_OUT;
  if (clean(d.cashAccount)) return clean(d.cashAccount);
  if (d.mode) return d.mode === 'Cash' ? 'Cash' : 'Bank';
  return '';
}

export function incomeSplit(d, net) {
  const lines = (d.incomeLines || []).filter(l => clean(l.account));
  if (!lines.length) return [[clean(d.account) || SALES, net]];
  if (lines.length === 1 && !num(lines[0].amount)) return [[clean(lines[0].account), net]];
  const out = []; let used = 0;
  for (const l of lines) { const a = r2(num(l.amount)); if (a) { out.push([clean(l.account), a]); used += a; } }
  const rest = r2(net - used);
  if (rest) out.push([clean(lines[0].account) || SALES, rest]);
  return out;
}

/** Cost accounts of a purchase: one account, or costLines [{account, amount}] (bills brought in from Tally). */
export function costSplit(d, net) {
  const lines = (d.costLines || []).filter(l => clean(l.account) && num(l.amount));
  if (!lines.length) return [[clean(d.account) || PURCH, net]];
  const out = lines.map(l => [clean(l.account), r2(num(l.amount))]);
  const rest = r2(net - out.reduce((a, [, v]) => a + v, 0));
  if (rest) out[0][1] = r2(out[0][1] + rest);
  return out;
}

/** Double-entry lines for one register document. */
/* ---------- partner divisions: entries split between partners ----------
 * An entry with partner 'MIX' belongs to several partners: an invoice or bill line by line (line.partner), a receipt or
 * payment by the invoices or bills it settles. 'TBD' (tag to decide later) and no tag count as the default partner.
 * mixParts gives each partner's part as a normal entry with the same id, so its own allocations still match; the parts
 * always add up to the whole entry to the fils (the last partner takes the rounding). */
export const effPartner = (c, def) => (!c || c === 'TBD') ? (def || '') : c;
function splitBy(total, w, codes) {
  const ks = codes.filter(c => w.get(c)), W = ks.reduce((s, c) => s + w.get(c), 0), out = new Map(); let left = r2(total);
  ks.forEach((c, i) => { const a = i === ks.length - 1 ? left : W ? r2(total * w.get(c) / W) : 0; out.set(c, a); left = r2(left - a); });
  return out;
}
export function mixParts(d, byId, codes, def, memo = new Map()) {
  if (!d || d.partner !== 'MIX') return null;
  if (memo.has(d)) return memo.get(d);
  const out = new Map(); memo.set(d, out);
  const all = [...codes, ...(codes.includes(def) ? [] : [def])].filter(Boolean);
  if (Array.isArray(d.items) && d.items.length && ['sales', 'purchase', 'quotation', 'delivery'].includes(d.type)) {
    const w = new Map();
    for (const l of d.items) { const p = effPartner(l.partner, def); w.set(p, (w.get(p) || 0) + Math.abs(num(l.amount)) + 1e-9); }
    const nets = splitBy(num(d.net), w, all), vats = splitBy(num(d.vat), w, all), outs = splitBy(num(d.outNet), w, all);
    const il = (d.incomeLines || []).map(x => x.amount === '' || x.amount == null ? null : splitBy(num(x.amount), w, all));
    for (const p of all) { if (!w.get(p)) continue;
      const n = nets.get(p) || 0, v = vats.get(p) || 0;
      out.set(p, { ...d, partner: p, items: d.items.filter(l => effPartner(l.partner, def) === p), net: n, vat: v, total: r2(n + v),
        ...(d.outNet ? { outNet: outs.get(p) || 0 } : {}), ...(d.incomeLines ? { incomeLines: d.incomeLines.map((x, i) => il[i] ? { ...x, amount: il[i].get(p) || 0 } : x) } : {}) });
    }
    return out;
  }
  if (['receipt', 'payment'].includes(d.type)) {
    const tot = new Map(), al = new Map(); let used = 0;
    for (const a of d.allocations || []) {
      const b = byId.get(a.billId), bd = b && (b.d || b), w = new Map();
      if (bd && bd.partner === 'MIX') { const bp = mixParts(bd, byId, codes, def, memo); for (const [p, x] of bp || []) w.set(p, Math.abs(num(x.total)) + 1e-9); }
      else w.set(effPartner(bd && bd.partner, def), 1);
      const sp = splitBy(num(a.amount), w, all); used = r2(used + num(a.amount));
      for (const [p, amt] of sp) { tot.set(p, r2((tot.get(p) || 0) + amt)); if (!al.has(p)) al.set(p, []); al.get(p).push({ ...a, amount: amt }); }
    }
    const rest = r2(num(d.total) - used); if (Math.abs(rest) > 0.004) tot.set(def, r2((tot.get(def) || 0) + rest));
    const vats = splitBy(num(d.vat), new Map([...tot].map(([p, t]) => [p, Math.abs(t) + 1e-9])), all);
    for (const [p, t] of tot) { const v = vats.get(p) || 0;
      out.set(p, { ...d, partner: p, total: t, ...(d.net != null ? { net: r2(t - v) } : {}), ...(d.vat != null ? { vat: v } : {}), allocations: al.get(p) || [] }); }
    return out;
  }
  out.set(effPartner('', def), { ...d, partner: effPartner('', def) });   // anything else: the default partner
  return out;
}

export function postings(d) {
  const L = [], cc = clean(d.costCentre);
  const add = (ledger, dr, cr) => {
    ledger = clean(ledger) || SUSP;
    const v = r2(num(dr) - num(cr));
    if (Math.abs(v) < 0.005) return;
    L.push({ ledger, dr: v > 0 ? v : 0, cr: v < 0 ? -v : 0, cc });
  };
  const net = r2(num(d.net)), vat = r2(num(d.vat));
  const total = d.total === '' || d.total == null ? r2(net + vat) : r2(num(d.total));
  const s = settleOf(d);
  switch (d.type) {
    case 'sales': {
      add(s || clean(d.party) || 'Cash customer', total, 0);
      for (const [a, amt] of incomeSplit(d, net)) add(a, 0, amt);
      add(VAT_OUT, 0, vat);
      const diff = r2(total - net - vat); add(ROUND, diff < 0 ? -diff : 0, diff > 0 ? diff : 0);
      break;
    }
    case 'purchase': {
      for (const [a, amt] of costSplit(d, net)) add(a, amt, 0);
      add(VAT_IN, vat, 0);
      const diff = r2(total - net - vat); add(ROUND, diff > 0 ? diff : 0, diff < 0 ? -diff : 0);
      add(s || clean(d.party) || 'Cash supplier', 0, total);
      break;
    }
    case 'receipt':
      add(s || 'Cash', total, 0);
      add(clean(d.party) || clean(d.account), 0, total);
      break;
    case 'payment':
      if (vat) { add(clean(d.account) || clean(d.party), net, 0); add(VAT_IN, vat, 0); }
      else add(clean(d.account) || clean(d.party), total, 0);
      add(s || 'Cash', 0, total);
      break;
    case 'journal': case 'contra':
      for (const l of d.lines || []) add(l.account, l.debit, l.credit);
      break;
    default: break;
  }
  return L;
}

/* ---------------- stock ---------------- */
export const itemsOf = docs => liveDocs(docs).filter(x => x.d.type === 'item');

function lineBaseQty(line, item) {
  const q = num(line.qty);
  if (item && item.altUnit && line.unit && keyOf(line.unit) === keyOf(item.altUnit) && num(item.altFactor) > 0)
    return q * num(item.altFactor);
  return q;
}
export function matchItem(line, items) {
  if (line.itemId) { const f = items.find(i => i.id === line.itemId); if (f) return f; }
  const k = keyOf(line.description);
  return k ? items.find(i => keyOf(i.d.name) === k) : null;
}
/** Stock per item up to and including `upto` (YYYY-MM-DD, '' = all). */
export const stockItems = items => items.filter(i => i.d.kind !== 'service');   // services never hold stock
export function stockAt(docs, upto) {
  const items = stockItems(itemsOf(docs));
  const S = new Map(items.map(i => [i.id, {
    item: i, open: num(i.d.openQty), openVal: num(i.d.openQty) * num(i.d.openRate),
    inQ: 0, inV: 0, outQ: 0,
  }]));
  for (const x of liveDocs(docs)) {
    const d = x.d;
    if (upto && (d.date || '') > upto) continue;
    if (d.type === 'production') {            // factory output adds stock at the product's cost per unit; packing used goes out
      for (const ln of d.lines || []) { const r = S.get(ln.itemId); if (!r) continue; const q = num(ln.qty); r.inQ += q; r.inV += q * num(r.item.d.costRate); r.prodQ = (r.prodQ || 0) + q; }
      for (const pk of d.packing || []) { const r = S.get(pk.itemId); if (r) { r.outQ += num(pk.qty); r.usedQ = (r.usedQ || 0) + num(pk.qty); } }
      continue;
    }
    if (d.type === 'matissue') {               // material issued from the store to a job order (out), or returned to the store (back)
      for (const ln of d.lines || []) { const r = S.get(ln.itemId); if (!r) continue; const q = num(ln.qty); if (d.kind === 'return') { r.outQ -= q; r.retQ = (r.retQ || 0) + q; } else { r.outQ += q; r.issQ = (r.issQ || 0) + q; } }
      continue;
    }
    if (d.type === 'wastage') { for (const ln of d.lines || []) { const r = S.get(ln.itemId); if (r) { r.outQ += num(ln.qty); r.wasteQ = (r.wasteQ || 0) + num(ln.qty); } } continue; }
    if (!['sales', 'purchase'].includes(d.type)) continue;
    for (const ln of d.items || []) {
      const it = matchItem(ln, items); if (!it) continue;
      const r = S.get(it.id), q = lineBaseQty(ln, it.d);
      if (d.type === 'purchase') { r.inQ += q; r.inV += num(ln.amount) || q * num(ln.rate); }
      else r.outQ += q;
    }
  }
  let total = 0;
  for (const r of S.values()) {
    const qAvail = r.open + r.inQ;
    r.avg = qAvail > 0 ? (r.openVal + r.inV) / qAvail : num(r.item.d.openRate);
    r.qty = r2(r.open + r.inQ - r.outQ);
    r.value = r2(Math.max(r.qty, 0) * r.avg);
    total += r.value;
  }
  return { rows: [...S.values()], total: r2(total) };
}
export function packText(qty, item) {
  const f = num(item.altFactor), u = item.unit || '', au = item.altUnit || '';
  if (!(f > 0) || !au) return `${fmtQ(qty)} ${u}`.trim();
  const sign = qty < 0 ? '-' : '', a = Math.abs(qty), packs = Math.floor(a / f + 1e-9), loose = r2(a - packs * f);
  return sign + [packs ? `${packs} ${au}` : '', loose ? `${fmtQ(loose)} ${u}` : ''].filter(Boolean).join(' + ') || `0 ${u}`;
}
const fmtQ = q => (Math.round(q * 1000) / 1000).toString();
const dayBefore = iso => { if (!iso) return ''; const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

/* ---------------- ledgers ---------------- */
/** Builds the company's chart of ledgers from settings + usage. Returns ctx used by all reports. */
export function buildContext(settings, docs) {
  settings = settings || {};
  const all = liveDocs(docs);
  // entries a vehicle owner put into a company account wait for the office's approval before they count
  // vouchers waiting for every approver (Settings → Voucher approval) count only once approved; switching
  // that setting off lets them count again
  const allOff = !(settings.approveAll && settings.approveAll.on);
  const acc = all.filter(x => TYPES[x.d.type] && x.d.type !== 'quotation' && x.d.type !== 'delivery' && !(isHeld(x.d) && !(x.d.approveAll && allOff)));
  const map = new Map();
  const put = (name, group, fixed) => {
    const k = keyOf(name); if (!k) return null;
    let L = map.get(k);
    if (!L) { L = { name: clean(name), group: null, fixed: false, hints: {} }; map.set(k, L); }
    if (group && (!L.group || (!L.fixed && fixed))) { L.group = group; L.fixed = !!fixed; }
    return L;
  };
  for (const [n, g] of Object.entries(settings.ledgers || {})) put(n, g, true);
  for (const n of Object.keys(settings.openings || {})) put(n);
  put(VAT_OUT, 'Duties & taxes'); put(VAT_IN, 'Duties & taxes');
  if (acc.some(x => x.d.pdc === true)) { put(PDC_IN, 'Other current assets'); put(PDC_OUT, 'Other current liabilities'); }
  if (settings.cardClearing || acc.some(x => clean(x.d.cashAccount) === CARD_CLR)) put(CARD_CLR, 'Other current assets');
  const hint = (n, h) => { const L = put(n); if (L) L.hints[h] = (L.hints[h] || 0) + 1; };
  for (const { d } of acc) {
    const s = settleOf(d);
    if (d.type === 'sales') { s ? hint(s, 'cash') : hint(clean(d.party) || 'Cash customer', 'debtor'); incomeSplit(d, num(d.net)).forEach(([a]) => hint(a, 'income')); }
    else if (d.type === 'purchase') { s ? hint(s, 'cash') : hint(clean(d.party) || 'Cash supplier', 'creditor'); costSplit(d, num(d.net)).forEach(([a]) => hint(a, 'cost')); }
    else if (d.type === 'receipt') { hint(s || 'Cash', 'cash'); hint(clean(d.party) || clean(d.account), 'debtor'); }
    else if (d.type === 'payment') { hint(s || 'Cash', 'cash'); hint(clean(d.account) || clean(d.party), 'paid'); }
    else (d.lines || []).forEach(l => hint(l.account, d.type === 'contra' ? 'cash' : 'journal'));
  }
  const pending = [];
  for (const L of map.values()) {
    if (L.group) continue;
    const h = L.hints, k = keyOf(L.name);
    if (k === keyOf(SALES)) L.group = 'Revenue';
    else if (k === keyOf(PURCH)) L.group = 'Direct costs';
    else if (k === keyOf(ROUND)) L.group = 'Indirect expenses';
    else if (k === keyOf(SUSP)) L.group = 'Other current liabilities';
    else if (h.cash) L.group = 'Cash & bank';
    else if (h.debtor) L.group = 'Receivables';
    else if (h.creditor) L.group = 'Payables';
    else if (h.income) L.group = 'Revenue';
    else if (h.cost) L.group = 'Direct costs';
    else if (h.paid) L.group = 'Indirect expenses';
    else pending.push(L);
  }
  const ctx = { settings, docs: all, acc, ledgers: map };
  if (pending.length) {
    const bal = ledgerBalances(ctx, '', '');
    for (const L of pending) {
      const b = bal.get(keyOf(L.name)); const c = b ? b.close : 0;
      L.group = c < 0 ? 'Other current liabilities' : 'Indirect expenses';
    }
  }
  const items = itemsOf(docs);
  ctx.items = items;
  ctx.openingStock = r2(stockItems(items).reduce((s, i) => s + num(i.d.openQty) * num(i.d.openRate), 0));
  return ctx;
}
export const ledgerOf = (ctx, name) => ctx.ledgers.get(keyOf(name)) || { name: clean(name), group: 'Other current assets' };
export const ledgersIn = (ctx, ...groups) => [...ctx.ledgers.values()].filter(L => groups.includes(L.group)).map(L => L.name).sort((a, b) => a.localeCompare(b));

/** Map key -> {L, open, dr, cr, close} (Dr positive). Settings openings count as opening. */
export function ledgerBalances(ctx, from, to) {
  const out = new Map();
  const row = name => {
    const k = keyOf(name); let r = out.get(k);
    if (!r) { r = { L: ctx.ledgers.get(k) || { name: clean(name), group: 'Other current assets' }, open: 0, dr: 0, cr: 0 }; out.set(k, r); }
    return r;
  };
  for (const [n, v] of Object.entries(ctx.settings.openings || {})) row(n).open += num(v);
  for (const { d } of ctx.acc) {
    const dt = d.date || '';
    if (to && dt > to) continue;
    for (const p of postings(d)) {
      const r = row(p.ledger);
      if (from && dt < from) r.open += p.dr - p.cr; else { r.dr += p.dr; r.cr += p.cr; }
    }
  }
  for (const r of out.values()) { r.open = r2(r.open); r.dr = r2(r.dr); r.cr = r2(r.cr); r.close = r2(r.open + r.dr - r.cr); }
  return out;
}

const openingsSum = ctx => r2(Object.values(ctx.settings.openings || {}).reduce((s, v) => s + num(v), 0));

export function trialBalance(ctx, from, to) {
  const bal = ledgerBalances(ctx, from, to);
  const rows = []; let plOpen = 0;
  for (const r of bal.values()) {
    let open = r.open;
    if (isPL(r.L.group)) { plOpen += open; open = 0; }
    const c = r2(open + r.dr - r.cr);
    if (Math.abs(c) >= 0.005) rows.push({ name: r.L.name, group: r.L.group, dr: c > 0 ? c : 0, cr: c < 0 ? -c : 0 });
  }
  const Sf = from ? stockAt(ctx.docs, dayBefore(from)).total : ctx.openingStock;
  const S0 = ctx.openingStock, O = openingsSum(ctx);
  if (Sf) rows.push({ name: 'Opening stock', group: 'Inventory', dr: Sf, cr: 0 });
  const diff = r2(-(O + S0)); // Dr positive
  if (Math.abs(diff) >= 0.005) rows.push({ name: DIFF, group: 'Capital', dr: diff > 0 ? diff : 0, cr: diff < 0 ? -diff : 0 });
  const plbf = r2(plOpen - (Sf - S0));
  if (Math.abs(plbf) >= 0.005) rows.push({ name: PLBF, group: 'Capital', dr: plbf > 0 ? plbf : 0, cr: plbf < 0 ? -plbf : 0 });
  rows.sort((a, b) => GROUPS.findIndex(g => g.name === a.group) - GROUPS.findIndex(g => g.name === b.group) || a.name.localeCompare(b.name));
  const tdr = r2(rows.reduce((s, r) => s + r.dr, 0)), tcr = r2(rows.reduce((s, r) => s + r.cr, 0));
  return { rows, tdr, tcr };
}

export function profitAndLoss(ctx, from, to) {
  const bal = ledgerBalances(ctx, from, to);
  const sec = { 'Revenue': [], 'Direct costs': [], 'Other income': [], 'Indirect expenses': [] };
  for (const r of bal.values()) {
    const g = r.L.group, nat = groupInfo(g).nature;
    if (nat !== 'income' && nat !== 'expense') continue;
    const mv = r2(r.dr - r.cr); if (Math.abs(mv) < 0.005) continue;
    const key = sec[g] ? g : (nat === 'income' ? 'Other income' : 'Indirect expenses');
    sec[key].push({ name: r.L.name, amount: nat === 'income' ? -mv : mv });
  }
  for (const k in sec) sec[k].sort((a, b) => b.amount - a.amount);
  const sum = a => r2(a.reduce((s, x) => s + x.amount, 0));
  const hasStock = stockItems(ctx.items).length > 0;
  const Sf = hasStock ? (from ? stockAt(ctx.docs, dayBefore(from)).total : ctx.openingStock) : 0;
  const St = hasStock ? stockAt(ctx.docs, to).total : 0;
  const revenue = sum(sec['Revenue']), direct = sum(sec['Direct costs']);
  const gross = r2(revenue - direct - Sf + St);
  const otherInc = sum(sec['Other income']), indirect = sum(sec['Indirect expenses']);
  const net = r2(gross + otherInc - indirect);
  return { sec, revenue, direct, Sf, St, hasStock, gross, otherInc, indirect, net };
}

export function balanceSheet(ctx, to) {
  const bal = ledgerBalances(ctx, '', to);
  const assets = [], liabilities = [], equity = [];
  let plAll = 0;
  for (const r of bal.values()) {
    const nat = groupInfo(r.L.group).nature;
    if (nat === 'income' || nat === 'expense') { plAll += r.close; continue; }
    if (Math.abs(r.close) < 0.005) continue;
    const row = { name: r.L.name, group: r.L.group, amount: nat === 'asset' ? r.close : -r.close };
    (nat === 'asset' ? assets : nat === 'liability' ? liabilities : equity).push(row);
  }
  const St = stockItems(ctx.items).length ? stockAt(ctx.docs, to).total : 0;
  if (St) assets.push({ name: 'Closing stock', group: 'Inventory', amount: St });
  const O = openingsSum(ctx), S0 = ctx.openingStock;
  if (Math.abs(O + S0) >= 0.005) equity.push({ name: DIFF, group: 'Capital', amount: r2(O + S0) });
  const profit = r2(-plAll + St - S0);
  equity.push({ name: 'Profit & loss account', group: 'Capital', amount: profit });
  const by = arr => arr.sort((a, b) => GROUPS.findIndex(g => g.name === a.group) - GROUPS.findIndex(g => g.name === b.group) || b.amount - a.amount);
  const sum = a => r2(a.reduce((s, x) => s + x.amount, 0));
  return { assets: by(assets), liabilities: by(liabilities), equity: by(equity), ta: sum(assets), tl: r2(sum(liabilities) + sum(equity)), profit };
}

/** Statement for one ledger. */
export function ledgerStatement(ctx, name, from, to) {
  const k = keyOf(name);
  let open = num((Object.entries(ctx.settings.openings || {}).find(([n]) => keyOf(n) === k) || [])[1]);
  const rows = [];
  const sorted = [...ctx.acc].sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '') || String(a.d.number).localeCompare(String(b.d.number), undefined, { numeric: true }));
  for (const x of sorted) {
    const d = x.d, dt = d.date || '';
    if (to && dt > to) continue;
    const ps = postings(d), mine = ps.filter(p => keyOf(p.ledger) === k);
    if (!mine.length) continue;
    const dr = r2(mine.reduce((s, p) => s + p.dr, 0)), cr = r2(mine.reduce((s, p) => s + p.cr, 0));
    if (from && dt < from) { open += dr - cr; continue; }
    const others = [...new Set(ps.filter(p => keyOf(p.ledger) !== k).map(p => p.ledger))];
    rows.push({ id: x.id, date: dt, type: d.type, number: d.number, against: others.join(', '), narration: d.description || d.notes || '', dr, cr });
  }
  let run = r2(open);
  for (const r of rows) { run = r2(run + r.dr - r.cr); r.bal = run; }
  const L = ledgerOf(ctx, name);
  if (isPL(L.group) && from) { /* P&L ledgers restart each period */ }
  return { L, open: r2(open), rows, close: run, tdr: r2(rows.reduce((s, r) => s + r.dr, 0)), tcr: r2(rows.reduce((s, r) => s + r.cr, 0)) };
}

/** Receipts (money in) and payments (money out) of a set of cash, bank and card ledgers.
 *  Each entry is netted across the set, so transfers between two of the accounts cancel out. */
export function receiptsPayments(ctx, names, from, to) {
  const keys = new Set(names.map(keyOf));
  let open = 0;
  for (const [n, v] of Object.entries(ctx.settings.openings || {})) if (keys.has(keyOf(n))) open += num(v);
  const receipts = [], payments = [];
  const sorted = [...ctx.acc].sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '') || String(a.d.number).localeCompare(String(b.d.number), undefined, { numeric: true }));
  for (const x of sorted) {
    const d = x.d, dt = d.date || '';
    if (to && dt > to) continue;
    const ps = postings(d), mine = ps.filter(p => keys.has(keyOf(p.ledger)));
    if (!mine.length) continue;
    const net = r2(mine.reduce((s, p) => s + p.dr - p.cr, 0));
    if (from && dt < from) { open += net; continue; }
    if (Math.abs(net) < 0.005) continue;
    const accounts = [...new Set(mine.map(p => p.ledger))];
    const others = [...new Set(ps.filter(p => !keys.has(keyOf(p.ledger))).map(p => p.ledger))];
    (net > 0 ? receipts : payments).push({ id: x.id, date: dt, type: d.type, number: d.number, account: accounts.join(', '), against: others.join(', '), narration: d.description || d.notes || '', amount: Math.abs(net) });
  }
  open = r2(open);
  const tr = r2(receipts.reduce((s, r) => s + r.amount, 0)), tp = r2(payments.reduce((s, r) => s + r.amount, 0));
  return { open, receipts, payments, tr, tp, close: r2(open + tr - tp) };
}

/** Outstanding per invoice (credit sales / credit purchases), using receipt/payment allocations. */
export function outstanding(ctx) {
  const paid = new Map();
  for (const { d } of ctx.acc) if ((d.type === 'receipt' || d.type === 'payment') && !d.bounced)   // a bounced cheque settles nothing
    for (const a of d.allocations || []) if (a.billId) paid.set(a.billId, r2((paid.get(a.billId) || 0) + num(a.amount)));
  const out = [];
  for (const x of ctx.acc) {
    const d = x.d; if (d.type !== 'sales' && d.type !== 'purchase') continue;
    const total = r2(num(d.total)), settled = settleOf(d) ? total : (paid.get(x.id) || 0);
    out.push({ id: x.id, type: d.type, party: clean(d.party), number: d.number, date: d.date, due: d.dueDate || '', total, paid: r2(settled), due_amt: r2(total - settled) });
  }
  return out;
}
/** Outstanding that always ties to the ledger: per customer / supplier the open amounts add up to the ledger balance.
 *  Money not matched to bills (receipts or credit notes without allocation, journals) settles the oldest bills first;
 *  a balance that no bill explains (opening balance, journals) shows as one "Opening / other balance" line. */
export function outstandingTied(ctx) {
  const raw = outstanding(ctx).map(o => ({ ...o })), bal = ledgerBalances(ctx, '', '');
  let first = ''; for (const { d } of ctx.acc) if (d.date && (!first || d.date < first)) first = d.date;
  const extra = [], by = new Map();   // party key -> { name, sales: [], purchase: [] }
  const slot = (k, name) => { if (!by.has(k)) by.set(k, { name, sales: [], purchase: [] }); return by.get(k); };
  for (const o of raw) slot(keyOf(o.party), o.party)[o.type].push(o);
  for (const b of bal.values()) if (b.L.group === 'Receivables' || b.L.group === 'Payables') slot(keyOf(b.L.name), b.L.name);
  const openOf = rows => r2(rows.reduce((t, o) => t + Math.max(0, o.due_amt), 0));
  const adjust = (g, type, amount) => {   // amount > 0: more due than the bills show; amount < 0: more paid than matched
    if (amount < -0.004) {
      let credit = -amount;
      for (const o of g[type].filter(o => o.due_amt > 0.004).sort((a, z) => String(a.due || a.date || '').localeCompare(String(z.due || z.date || '')))) {
        if (credit <= 0.004) break; const take = r2(Math.min(credit, o.due_amt));
        o.due_amt = r2(o.due_amt - take); o.paid = r2(o.paid + take); o.onAccount = take; credit = r2(credit - take);
      }
      amount = credit > 0.004 ? -credit : 0;
    }
    if (Math.abs(amount) > 0.004) extra.push({ id: `bal:${type}:${keyOf(g.name)}`, type, party: g.name, number: amount > 0 ? 'Opening / other balance' : 'Advance / unadjusted', date: first || '', due: '', total: amount, paid: 0, due_amt: amount, synthetic: true });
  };
  for (const [k, g] of by) {
    const b = bal.get(k); if (!b) continue;   // no ledger of this name: leave its bills as they are
    // the ledger (Dr +) should equal open sales minus open purchases for this name
    const diff = r2(b.close - (openOf(g.sales) - openOf(g.purchase)));
    if (Math.abs(diff) <= 0.004) continue;
    const side = b.L.group === 'Payables' ? 'purchase' : b.L.group === 'Receivables' ? 'sales' : (g.purchase.length && !g.sales.length ? 'purchase' : 'sales');
    if (side === 'sales') adjust(g, 'sales', diff); else adjust(g, 'purchase', -diff);
  }
  return raw.concat(extra);
}
export function statusOf(o) { if (!o) return ''; if (o.due_amt <= 0.004) return 'Paid'; if (o.paid > 0) return 'Part paid'; return 'Unpaid'; }

/* ---------------- VAT ---------------- */
export function vatCategory(d) {
  const r = String(d.rate ?? '').toLowerCase();
  if (r === 'exempt') return 'exempt';
  if (r === 'none' || r === 'out') return 'out';
  if (r === '0' || r === 'zero') return 'zero';
  if (num(d.vat) > 0 || r === '5') return 'standard';
  return 'out';
}
export function vat201(ctx, from, to) {
  const inRange = d => (!from || (d.date || '') >= from) && (!to || (d.date || '') <= to);
  const home = emirateOf(ctx.settings.emirate) || 'DUBAI';
  const box1 = Object.fromEntries(EMIRATES.map(e => [e, { amount: 0, vat: 0 }]));
  const b = { zero: 0, exempt: 0, exp: { amount: 0, vat: 0 } };
  for (const { d } of ctx.acc) {
    if (!inRange(d)) continue;
    const cat = vatCategory(d), net = num(d.net), vat = num(d.vat);
    if (d.type === 'sales') {
      if (cat === 'standard') { const e = emirateOf(d.partyEmirate) || home; box1[e].amount += r2(net - num(d.outNet)); box1[e].vat += vat; }   // outNet: lines outside the scope of VAT on a standard-rated invoice (e.g. tolls passed on), not reported
      else if (cat === 'zero') b.zero += net; else if (cat === 'exempt') b.exempt += net;
    } else if ((d.type === 'purchase' || d.type === 'payment') && vat > 0) { b.exp.amount += net; b.exp.vat += vat; }
  }
  for (const e of EMIRATES) { box1[e].amount = r2(box1[e].amount); box1[e].vat = r2(box1[e].vat); }
  const s8a = r2(EMIRATES.reduce((s, e) => s + box1[e].amount, 0) + b.zero + b.exempt);
  const s8v = r2(EMIRATES.reduce((s, e) => s + box1[e].vat, 0));
  const due = s8v, rec = r2(b.exp.vat);
  return { box1, zero: r2(b.zero), exempt: r2(b.exempt), total8: { amount: s8a, vat: s8v }, exp9: { amount: r2(b.exp.amount), vat: rec }, due, rec, payable: r2(due - rec) };
}
export function vatDetails(ctx, from, to) {
  return ctx.acc.filter(({ d }) => ['sales', 'purchase', 'payment'].includes(d.type) && (!from || d.date >= from) && (!to || d.date <= to) && (d.type !== 'payment' || num(d.vat) > 0))
    .map(({ id, d }) => ({ id, type: d.type, date: d.date, number: d.number, party: clean(d.party), trn: d.partyTrn || '', emirate: emirateOf(d.partyEmirate), cat: vatCategory(d), net: r2(num(d.net)), vat: r2(num(d.vat)), total: r2(num(d.total)) }))
    .sort((a, b) => a.type.localeCompare(b.type) || (a.date || '').localeCompare(b.date || ''));
}

/* ---------------- cost centres ---------------- */
export function costCentreReport(ctx, from, to) {
  const m = new Map();
  for (const { d } of ctx.acc) {
    if ((from && d.date < from) || (to && d.date > to)) continue;
    for (const p of postings(d)) {
      const g = ledgerOf(ctx, p.ledger).group, nat = groupInfo(g).nature;
      if (nat !== 'income' && nat !== 'expense') continue;
      const c = p.cc || '(none)';
      const r = m.get(c) || { name: c, income: 0, expense: 0 };
      if (nat === 'income') r.income += p.cr - p.dr; else r.expense += p.dr - p.cr;
      m.set(c, r);
    }
  }
  return [...m.values()].map(r => ({ ...r, income: r2(r.income), expense: r2(r.expense), net: r2(r.income - r.expense) })).sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------------- words ---------------- */
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n) {
  n = Math.floor(n); if (n === 0) return 'zero';
  const three = x => {
    const h = Math.floor(x / 100), t = x % 100, out = [];
    if (h) out.push(ONES[h] + ' hundred');
    if (t) out.push(t < 20 ? ONES[t] : TENS[Math.floor(t / 10)] + (t % 10 ? '-' + ONES[t % 10] : ''));
    return out.join(' and ');
  };
  const parts = []; const scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
  for (const [v, w] of scales) if (n >= v) { parts.push(three(Math.floor(n / v)) + ' ' + w); n %= v; }
  if (n) parts.push(three(n));
  return parts.join(' ');
}
export function amountInWords(v) {
  const a = Math.abs(r2(v)), d = Math.floor(a), f = Math.round((a - d) * 100);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  return `UAE Dirhams ${cap(words(d))}${f ? ' and ' + words(f) + ' fils' : ''} only`;
}

/* ---------------- Tally XML ---------------- */
export const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tAmt = n => r2(n).toFixed(2);
const tDate = iso => String(iso || '').replace(/-/g, '');
function tallyParent(L) {
  if (L.group === 'Cash & bank') return /bank|wio|mashreq|enbd|adcb|fab|rak|cbd|nbf|ajman bank/i.test(L.name) ? 'Bank Accounts' : 'Cash-in-Hand';
  if (keyOf(L.name) === keyOf(PURCH)) return 'Purchase Accounts';
  if (L.group === 'Drawings') return 'Capital Account';
  return groupInfo(L.group).tally;
}
const envelope = (company, report, body) => `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>${report}</REPORTNAME>
    <STATICVARIABLES><SVCURRENTCOMPANY>${xmlEsc(company)}</SVCURRENTCOMPANY></STATICVARIABLES>
   </REQUESTDESC>
   <REQUESTDATA>
${body}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
export const tallyEnvelope = envelope;
/** Stable id that ties a Tally voucher to its Basix entry (used for update / delete). */
export const tallyRemoteId = (key, id) => `EZB-${key}-${id}`;
export function tallyUsedLedgers(ctx) {
  const used = new Set();
  for (const { d } of ctx.acc) for (const p of postings(d)) used.add(keyOf(p.ledger));
  for (const n of Object.keys(ctx.settings.openings || {})) used.add(keyOf(n));
  return [...ctx.ledgers.values()].filter(L => used.has(keyOf(L.name))).sort((a, b) => a.name.localeCompare(b.name));
}
export function tallyLedgerMsg(ctx, L) {
  const parent = tallyParent(L), billwise = ['Sundry Debtors', 'Sundry Creditors'].includes(parent);
  const open = num((Object.entries(ctx.settings.openings || {}).find(([n]) => keyOf(n) === keyOf(L.name)) || [])[1]);
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <LEDGER NAME="${xmlEsc(L.name)}" ACTION="Create">
      <NAME.LIST><NAME>${xmlEsc(L.name)}</NAME></NAME.LIST>
      <PARENT>${xmlEsc(parent)}</PARENT>
      <ISBILLWISEON>${billwise ? 'Yes' : 'No'}</ISBILLWISEON>
      <AFFECTSSTOCK>No</AFFECTSSTOCK>${parent === 'Duties & Taxes' ? '\n      <TAXTYPE>VAT</TAXTYPE>' : ''}
      <OPENINGBALANCE>${tAmt(-open)}</OPENINGBALANCE>
     </LEDGER>
    </TALLYMESSAGE>`;
}
export function tallyMastersXml(ctx, company) {
  return envelope(company, 'All Masters', tallyUsedLedgers(ctx).map(L => tallyLedgerMsg(ctx, L)).join('\n'));
}
/** One voucher. action: Create | Alter. remoteId optional (automatic sync always sets it). */
export function tallyVoucherMsg(id, d, action = 'Create', remoteId = '') {
  const ps = postings(d); if (!ps.length || !TYPES[d.type]?.tally) return '';
  const vt = TYPES[d.type].tally, party = clean(d.party);
  const partyPosted = party && ps.some(p => keyOf(p.ledger) === keyOf(party));
  const entries = ps.map(p => {
    const isParty = partyPosted && keyOf(p.ledger) === keyOf(party);
    const amt = p.dr ? -p.dr : p.cr;
    let bills = '';
    if (isParty && (d.type === 'sales' || d.type === 'purchase'))
      bills = `\n       <BILLALLOCATIONS.LIST><NAME>${xmlEsc(d.number || id)}</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>${tAmt(amt)}</AMOUNT></BILLALLOCATIONS.LIST>`;
    else if (isParty && (d.allocations || []).length)
      bills = d.allocations.map(a => `\n       <BILLALLOCATIONS.LIST><NAME>${xmlEsc(a.number || a.billId)}</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>${tAmt(p.dr ? -num(a.amount) : num(a.amount))}</AMOUNT></BILLALLOCATIONS.LIST>`).join('');
    return `      <ALLLEDGERENTRIES.LIST>
       <LEDGERNAME>${xmlEsc(p.ledger)}</LEDGERNAME>
       <ISDEEMEDPOSITIVE>${p.dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
       <ISPARTYLEDGER>${isParty ? 'Yes' : 'No'}</ISPARTYLEDGER>
       <AMOUNT>${tAmt(amt)}</AMOUNT>${bills}
      </ALLLEDGERENTRIES.LIST>`;
  }).join('\n');
  const narr = [d.description, d.notes, d.refNo ? 'Ref ' + d.refNo : ''].filter(Boolean).join(' | ');
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <VOUCHER${remoteId ? ` REMOTEID="${xmlEsc(remoteId)}"` : ''} VCHTYPE="${vt}" ACTION="${action}" OBJVIEW="Accounting Voucher View">
      <DATE>${tDate(d.date)}</DATE>
      <EFFECTIVEDATE>${tDate(d.date)}</EFFECTIVEDATE>
      <VOUCHERTYPENAME>${vt}</VOUCHERTYPENAME>
      <VOUCHERNUMBER>${xmlEsc(d.number || '')}</VOUCHERNUMBER>${d.type === 'purchase' && d.number ? `\n      <REFERENCE>${xmlEsc(d.number)}</REFERENCE>` : ''}${partyPosted ? `\n      <PARTYLEDGERNAME>${xmlEsc(party)}</PARTYLEDGERNAME>` : ''}
      <NARRATION>${xmlEsc(narr)}</NARRATION>
      <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
      <ISINVOICE>No</ISINVOICE>
${entries}
     </VOUCHER>
    </TALLYMESSAGE>`;
}
export function tallyDeleteMsg(d, remoteId) {
  const vt = (TYPES[d.type] || {}).tally || 'Journal';
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <VOUCHER REMOTEID="${xmlEsc(remoteId)}" VCHTYPE="${vt}" ACTION="Delete">
      <DATE>${tDate(d.date)}</DATE>
      <VOUCHERTYPENAME>${vt}</VOUCHERTYPENAME>
      <VOUCHERNUMBER>${xmlEsc(d.number || '')}</VOUCHERNUMBER>
     </VOUCHER>
    </TALLYMESSAGE>`;
}
export function tallyVouchersXml(ctx, company, from, to, key = '') {
  const list = ctx.acc.filter(({ d }) => TYPES[d.type]?.tally && (!from || d.date >= from) && (!to || d.date <= to))
    .sort((a, b) => (a.d.date || '').localeCompare(b.d.date || ''));
  const body = list.map(({ id, d }) => tallyVoucherMsg(id, d, 'Create', key ? tallyRemoteId(key, id) : '')).filter(Boolean).join('\n');
  return { xml: envelope(company, 'Vouchers', body), count: list.length };
}
/* ---------- Tally → Basix (two-way): entries made in Tally, e.g. purchase e-invoices received through Tally as ASP ---------- */
/** Asks TallyPrime for its Day Book between two dates (ISO). */
export function tallyDayBookXml(company, from, to) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
 <BODY>
  <EXPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>Day Book</REPORTNAME>
    <STATICVARIABLES>
     <SVCURRENTCOMPANY>${xmlEsc(company)}</SVCURRENTCOMPANY>
     <SVFROMDATE>${tDate(from)}</SVFROMDATE>
     <SVTODATE>${tDate(to)}</SVTODATE>
     <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
    </STATICVARIABLES>
   </REQUESTDESC>
  </EXPORTDATA>
 </BODY>
</ENVELOPE>
`;
}
const xDec = s => String(s ?? '').replace(/&#(\d+);/g, (_, n) => { const c = +n; return c < 32 ? '' : String.fromCharCode(c); })
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const LISTRE = /<([A-Z0-9.]+?)\.LIST(?:\s[^>]*)?>[\s\S]*?<\/\1\.LIST>/g;
const flat = blk => { let t = blk, prev; do { prev = t; t = t.replace(LISTRE, ''); } while (t !== prev); return t; };
const tag = (blk, n) => { const m = blk.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`)); return m ? xDec(m[1]) : ''; };
const tAmtIn = v => { const m = String(v || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? r2(+m[0]) : 0; };
/** Splits a Day Book export into vouchers: {guid, remoteId, alterId, vchType, number, reference, date, party, narration, cancelled, optional, entries:[{ledger, dr, cr, party}]} */
export function parseTallyVouchers(txt) {
  const out = [];
  for (const m of String(txt).matchAll(/<VOUCHER(\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/g)) {
    const attrs = m[1] || '', body = m[2], top = flat(body);
    const attr = n => { const a = attrs.match(new RegExp(`${n}="([^"]*)"`)); return a ? xDec(a[1]) : ''; };
    const entries = [];
    for (const e of body.matchAll(/<(ALLLEDGERENTRIES|LEDGERENTRIES|ACCOUNTINGALLOCATIONS)\.LIST(?:\s[^>]*)?>([\s\S]*?)<\/\1\.LIST>/g)) {
      const f = flat(e[2]), ledger = tag(f, 'LEDGERNAME'), amt = tAmtIn(tag(f, 'AMOUNT'));
      if (!ledger || !amt) continue;
      entries.push({ ledger, dr: amt < 0 ? -amt : 0, cr: amt > 0 ? amt : 0, party: /^yes$/i.test(tag(f, 'ISPARTYLEDGER')) });
    }
    const d = tag(top, 'DATE');
    out.push({ guid: tag(top, 'GUID') || attr('REMOTEID'), remoteId: attr('REMOTEID'), alterId: tag(top, 'ALTERID'),
      vchType: tag(top, 'VOUCHERTYPENAME') || attr('VCHTYPE'), number: tag(top, 'VOUCHERNUMBER'), reference: tag(top, 'REFERENCE'),
      date: d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '', party: tag(top, 'PARTYLEDGERNAME'), narration: tag(top, 'NARRATION'),
      cancelled: /^yes$/i.test(tag(top, 'ISCANCELLED')), optional: /^yes$/i.test(tag(top, 'ISOPTIONAL')) || /^yes$/i.test(tag(top, 'ISDELETED')), entries });
  }
  return out;
}
/** True for vouchers Basix itself put into Tally (they must not come back). */
export const tallyFromBasix = v => /^EZB-/i.test(v.remoteId || '') || /^EZB-/i.test(v.guid || '');
export const tallyDocId = guid => 'tl_' + String(guid).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 80);
const isVatL = n => /\bvat\b|\btax\b/i.test(n);
const vatName = (n, dr) => !isVatL(n) ? n : /input|recover/i.test(n) ? VAT_IN : /output|payable/i.test(n) ? VAT_OUT : (dr ? VAT_IN : VAT_OUT);
/** One Tally voucher as a Basix entry: a purchase bill (counts in VAT 201 box 9) when it is a plain purchase, otherwise a journal. */
export function tallyToDoc(v) {
  const merged = new Map();
  for (const e of v.entries) { const k = keyOf(e.ledger); const m = merged.get(k) || { ledger: e.ledger, dr: 0, cr: 0, party: false }; m.dr = r2(m.dr + e.dr); m.cr = r2(m.cr + e.cr); m.party = m.party || e.party || keyOf(e.ledger) === keyOf(v.party); merged.set(k, m); }
  const L = [...merged.values()].map(e => { const net = r2(e.dr - e.cr); return { ...e, dr: net > 0 ? net : 0, cr: net < 0 ? -net : 0 }; }).filter(e => e.dr || e.cr);
  const tally = { guid: v.guid, alterId: v.alterId, vchType: v.vchType, number: v.number };
  const base = { date: v.date, source: 'tally', tally, description: v.narration || '' };
  const purch = /purchase/i.test(v.vchType) && !/order|return/i.test(v.vchType);
  if (purch) {
    const party = L.find(e => e.party && e.cr), cost = L.filter(e => e !== party && e.dr && !isVatL(e.ledger) && !/round/i.test(e.ledger));
    const vatL = L.filter(e => isVatL(e.ledger)), round = L.filter(e => /round/i.test(e.ledger) && !isVatL(e.ledger));
    const others = L.filter(e => e !== party && !cost.includes(e) && !vatL.includes(e) && !round.includes(e));
    const vat = r2(vatL.reduce((a, e) => a + e.dr - e.cr, 0));
    if (party && cost.length && !others.length && vat >= 0 && !vatL.some(e => e.cr)) {
      const net = r2(cost.reduce((a, e) => a + e.dr, 0));
      return { ...base, type: 'purchase', number: v.reference || v.number, refNo: v.number, party: party.ledger, net, vat, total: party.cr,
        rate: vat > 0 ? '5' : 'none', account: cost[0].ledger, ...(cost.length > 1 ? { costLines: cost.map(e => ({ account: e.ledger, amount: e.dr })) } : {}) };
    }
  }
  return { ...base, type: 'journal', number: `${v.vchType || 'Tally'} ${v.number || ''}`.trim(), refNo: v.reference || '',
    description: [v.vchType && `From Tally: ${v.vchType}${v.number ? ' ' + v.number : ''}`, v.narration].filter(Boolean).join(' | '),
    lines: L.map(e => ({ account: vatName(e.ledger, e.dr > 0), debit: e.dr || '', credit: e.cr || '' })) };
}

/* ---------- duplicates between Basix and Tally (Accounts → Tally reconciliation) ---------- */
/** Invoice number for matching: case, spaces and punctuation ignored, leading zeros of the number dropped (GP/01204 = gp-1204). */
export const invKey = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^([a-z]*)0+(?=\d)/, '$1');
const DUP_TYPES = ['purchase', 'sales'];
/** Pairs that look like the same invoice entered twice. docs = live docs [{id, d}]. Same: same party and invoice number.
 *  Similar: same party and total within 7 days (only when one side came from Tally). Dismissed pairs (dupOk) are left out.
 *  In a Basix/Tally pair, a is the Basix entry and b the Tally one. */
export function dupPairs(docs) {
  const groups = new Map();
  for (const x of docs) {
    if (!DUP_TYPES.includes(x.d.type) || x.d.deleted === true) continue;
    const pk = keyOf(x.d.party); if (!pk) continue;
    const g = `${x.d.type}|${pk}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x);
  }
  const out = [];
  const ok = (x, y) => (x.d.dupOk || []).includes(y.id) || (y.d.dupOk || []).includes(x.id);
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      let a = list[i], b = list[j];
      const ta = a.d.source === 'tally', tb = b.d.source === 'tally';
      if (ta && tb) continue;                                    // two Tally vouchers: Tally's own business
      if (ta && !tb) [a, b] = [b, a];
      if (ok(a, b)) continue;
      const ka = invKey(a.d.number), kb = invKey(b.d.number);
      let strength = '';
      if (ka && ka === kb) strength = 'same';
      else if ((ta || tb) && Math.abs(num(a.d.total) - num(b.d.total)) < 0.01 && num(a.d.total) > 0 && Math.abs(Date.parse(a.d.date) - Date.parse(b.d.date)) <= 7 * 864e5) strength = 'similar';
      if (strength) out.push({ a, b, strength, mixed: ta || tb });
    }
  }
  return out.sort((x, y) => (x.strength === y.strength ? 0 : x.strength === 'same' ? -1 : 1) || (y.a.d.date || '').localeCompare(x.a.d.date || ''));
}
/** Tally entries that must wait (dupHold) because they pair with a Basix entry. */
export function dupHeldIds(docs) {
  const held = new Set();
  for (const p of dupPairs(docs)) if (p.mixed && p.b.d.source === 'tally') held.add(p.b.id);
  return held;
}

/** Reads Tally's import reply. */
export function parseTallyResponse(txt) {
  const n = tag => { const m = String(txt).match(new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`, 'i')); return m ? +m[1] : 0; };
  const errs = [...String(txt).matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/gi)].map(m => m[1].trim());
  const r = { created: n('CREATED'), altered: n('ALTERED'), deleted: n('DELETED'), combined: n('COMBINED'), ignored: n('IGNORED'), errors: n('ERRORS'), exceptions: n('EXCEPTIONS'), messages: errs };
  r.ok = r.errors === 0 && r.exceptions === 0 && (r.created + r.altered + r.deleted + r.combined) > 0;
  return r;
}

/* ---------------- PINT AE e-invoice (51 mandatory fields) ---------------- */
export const TAXCAT = { standard: ['S', 5], zero: ['Z', 0], exempt: ['E', 0], out: ['O', 0] };
const UNIT = { KG: 'KGM', KGS: 'KGM', G: 'GRM', L: 'LTR', LTR: 'LTR', LITRE: 'LTR', M: 'MTR', MTR: 'MTR', CTN: 'CT', CARTON: 'CT', BOX: 'BX', PCS: 'H87', PC: 'H87', NOS: 'H87', NO: 'H87', EA: 'EA', HR: 'HUR', HRS: 'HUR', HOUR: 'HUR', DAY: 'DAY', DAYS: 'DAY', TRIP: 'E54', TON: 'TNE', SET: 'SET', LOT: 'LO', JOB: 'E48' };
export const unitCode = u => UNIT[String(u || '').toUpperCase().replace(/\./g, '').trim()] || 'C62';
export const PAYMEANS = { Cash: '10', Cheque: '20', 'Bank transfer': '30', Card: '48' };
export function einvLines(d) {
  const lines = (d.items || []).filter(l => num(l.amount) || clean(l.description));
  if (lines.length) return lines;
  return [{ description: clean(d.description) || 'Supply', qty: 1, unit: '', rate: num(d.net), amount: num(d.net) }];
}
/** Returns [{no, group, name, value, need}] — need=true means the value must be filled. */
export function einvFields(d, st) {
  const [cat, pct] = TAXCAT[vatCategory(d)] || TAXCAT.standard;
  const net = r2(num(d.net)), vat = r2(num(d.vat)), total = r2(num(d.total));
  const ln = einvLines(d)[0] || {};
  const lnVat = r2(num(ln.amount) * pct / 100);
  const F = [
    ['Invoice details', 'Invoice number', d.number],
    ['Invoice details', 'Invoice issue date', d.date],
    ['Invoice details', 'Invoice type code', d.invTypeCode || '380'],
    ['Invoice details', 'Invoice currency code', 'AED'],
    ['Invoice details', 'Invoice transaction type code', d.txnType || st.txnType || '00000000'],
    ['Invoice details', 'Payment due date', d.dueDate || d.date],
    ['Invoice details', 'Business process type', 'urn:peppol:bis:billing'],
    ['Invoice details', 'Specification identifier', 'urn:peppol:pint:billing-1@ae-1'],
    ['Invoice details', 'Payment means type code', d.payMeans || PAYMEANS[d.mode] || st.payMeans || '30'],
    ['Seller details', 'Seller name', st.companyName],
    ['Seller details', 'Seller electronic address', st.sellerEaddr],
    ['Seller details', 'Seller electronic address scheme', '0235'],
    ['Seller details', 'Seller legal registration identifier', st.sellerEid],
    ['Seller details', 'Seller legal registration identifier type', st.legalRegType || 'TL'],
    ['Seller details', 'Seller tax identifier (TRN)', st.trn],
    ['Seller details', 'Seller tax scheme code', 'VAT'],
    ['Seller details', 'Seller address line 1', st.address],
    ['Seller details', 'Seller city', st.city],
    ['Seller details', 'Seller country subdivision', emirateOf(st.emirate)],
    ['Seller details', 'Seller country code', 'AE'],
    ['Buyer details', 'Buyer name', d.party],
    ['Buyer details', 'Buyer electronic address', d.buyerEaddr],
    ['Buyer details', 'Buyer electronic address scheme', '0235'],
    ['Buyer details', 'Buyer legal registration identifier', d.buyerEid],
    ['Buyer details', 'Buyer tax identifier (TRN)', d.partyTrn],
    ['Buyer details', 'Buyer address line 1', d.buyerAddress],
    ['Buyer details', 'Buyer city', d.buyerCity],
    ['Buyer details', 'Buyer country subdivision', emirateOf(d.partyEmirate)],
    ['Buyer details', 'Buyer country code', d.buyerCountry || 'AE'],
    ['Document totals', 'Sum of invoice line net amount', net.toFixed(2)],
    ['Document totals', 'Invoice total amount without tax', net.toFixed(2)],
    ['Document totals', 'Invoice total tax amount', vat.toFixed(2)],
    ['Document totals', 'Invoice total amount with tax', total.toFixed(2)],
    ['Document totals', 'Amount due for payment', total.toFixed(2)],
    ['Tax breakdown', 'Tax category taxable amount', net.toFixed(2)],
    ['Tax breakdown', 'Tax category tax amount', vat.toFixed(2)],
    ['Tax breakdown', 'Tax category code', cat],
    ['Tax breakdown', 'Tax category rate', String(pct)],
    ['Invoice line (each line)', 'Invoice line identifier', '1'],
    ['Invoice line (each line)', 'Invoiced quantity', ln.qty],
    ['Invoice line (each line)', 'Unit of measure code', unitCode(ln.unit)],
    ['Invoice line (each line)', 'Invoice line net amount', r2(num(ln.amount)).toFixed(2)],
    ['Invoice line (each line)', 'Item net price', String(num(ln.rate))],
    ['Invoice line (each line)', 'Item gross price', String(num(ln.rate))],
    ['Invoice line (each line)', 'Item price base quantity', '1'],
    ['Invoice line (each line)', 'Invoiced item tax category code', cat],
    ['Invoice line (each line)', 'Invoiced item tax rate', String(pct)],
    ['Invoice line (each line)', 'VAT line amount in AED', lnVat.toFixed(2)],
    ['Invoice line (each line)', 'Item name', clean(ln.description).slice(0, 80)],
    ['Invoice line (each line)', 'Item description', clean(ln.description)],
    ['Invoice line (each line)', 'Invoice line amount in AED', r2(num(ln.amount) + lnVat).toFixed(2)],
  ];
  return F.map(([group, name, value], i) => ({ no: i + 1, group, name, value: value == null ? '' : String(value), need: value == null || String(value).trim() === '' }));
}
export function einvXml(d, st) {
  const [cat, pct] = TAXCAT[vatCategory(d)] || TAXCAT.standard;
  const a = n => r2(num(n)).toFixed(2), E = xmlEsc, cur = 'currencyID="AED"';
  const tax = (c, p) => `<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`;
  const party = (name, eaddr, eid, trn, addr, city, emi) => `<cac:Party>
   <cbc:EndpointID schemeID="0235">${E(eaddr)}</cbc:EndpointID>
   <cac:PostalAddress><cbc:StreetName>${E(addr)}</cbc:StreetName><cbc:CityName>${E(city)}</cbc:CityName><cbc:CountrySubentity>${E(emi)}</cbc:CountrySubentity><cac:Country><cbc:IdentificationCode>AE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
   <cac:PartyTaxScheme><cbc:CompanyID>${E(trn)}</cbc:CompanyID>${tax()}</cac:PartyTaxScheme>
   <cac:PartyLegalEntity><cbc:RegistrationName>${E(name)}</cbc:RegistrationName><cbc:CompanyID schemeAgencyID="${E(st.legalRegType || 'TL')}">${E(eid)}</cbc:CompanyID></cac:PartyLegalEntity>
  </cac:Party>`;
  const lines = einvLines(d).map((l, i) => {
    const lv = r2(num(l.amount) * pct / 100);
    return ` <cac:InvoiceLine>
  <cbc:ID>${i + 1}</cbc:ID>
  <cbc:InvoicedQuantity unitCode="${unitCode(l.unit)}">${num(l.qty) || 1}</cbc:InvoicedQuantity>
  <cbc:LineExtensionAmount ${cur}>${a(l.amount)}</cbc:LineExtensionAmount>
  <cac:Item><cbc:Description>${E(l.description)}</cbc:Description><cbc:Name>${E(clean(l.description).slice(0, 80))}</cbc:Name>
   <cac:ClassifiedTaxCategory><cbc:ID>${cat}</cbc:ID><cbc:Percent>${pct}</cbc:Percent>${tax()}</cac:ClassifiedTaxCategory></cac:Item>
  <cac:Price><cbc:PriceAmount ${cur}>${num(l.rate)}</cbc:PriceAmount><cbc:BaseQuantity>1</cbc:BaseQuantity><cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount ${cur}>0.00</cbc:Amount><cbc:BaseAmount ${cur}>${num(l.rate)}</cbc:BaseAmount></cac:AllowanceCharge></cac:Price>
  <cac:ItemPriceExtension><cbc:Amount ${cur}>${a(num(l.amount) + lv)}</cbc:Amount><cac:TaxTotal><cbc:TaxAmount ${cur}>${a(lv)}</cbc:TaxAmount></cac:TaxTotal></cac:ItemPriceExtension>
 </cac:InvoiceLine>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Draft PINT AE invoice generated by Basix. Your Accredited Service Provider validates and transmits it. -->
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
 <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>
 <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>
 <cbc:ProfileExecutionID>${E(d.txnType || st.txnType || '00000000')}</cbc:ProfileExecutionID>
 <cbc:ID>${E(d.number)}</cbc:ID>
 <cbc:IssueDate>${E(d.date)}</cbc:IssueDate>
 <cbc:DueDate>${E(d.dueDate || d.date)}</cbc:DueDate>
 <cbc:InvoiceTypeCode>${E(d.invTypeCode || '380')}</cbc:InvoiceTypeCode>
 <cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>
 <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>
 <cac:AccountingSupplierParty>${party(st.companyName, st.sellerEaddr, st.sellerEid, st.trn, st.address, st.city, emirateOf(st.emirate))}</cac:AccountingSupplierParty>
 <cac:AccountingCustomerParty>${party(d.party, d.buyerEaddr, d.buyerEid, d.partyTrn, d.buyerAddress, d.buyerCity, emirateOf(d.partyEmirate))}</cac:AccountingCustomerParty>
 <cac:PaymentMeans><cbc:PaymentMeansCode>${E(d.payMeans || PAYMEANS[d.mode] || st.payMeans || '30')}</cbc:PaymentMeansCode></cac:PaymentMeans>
 <cac:TaxTotal>
  <cbc:TaxAmount ${cur}>${a(d.vat)}</cbc:TaxAmount>
  <cac:TaxSubtotal><cbc:TaxableAmount ${cur}>${a(d.net)}</cbc:TaxableAmount><cbc:TaxAmount ${cur}>${a(d.vat)}</cbc:TaxAmount>
   <cac:TaxCategory><cbc:ID>${cat}</cbc:ID><cbc:Percent>${pct}</cbc:Percent>${tax()}</cac:TaxCategory></cac:TaxSubtotal>
 </cac:TaxTotal>
 <cac:LegalMonetaryTotal>
  <cbc:LineExtensionAmount ${cur}>${a(d.net)}</cbc:LineExtensionAmount>
  <cbc:TaxExclusiveAmount ${cur}>${a(d.net)}</cbc:TaxExclusiveAmount>
  <cbc:TaxInclusiveAmount ${cur}>${a(d.total)}</cbc:TaxInclusiveAmount>
  <cbc:PayableAmount ${cur}>${a(d.total)}</cbc:PayableAmount>
 </cac:LegalMonetaryTotal>
${lines}
</Invoice>
`;
}

/* ---------------- CSV ---------------- */
export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  text = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}
export const toCsv = rows => rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
