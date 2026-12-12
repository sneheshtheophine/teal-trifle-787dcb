// Bulk entry for receipts, payments, purchases, journals and contra: type many rows in one grid,
// or fill the grid from an Excel / CSV sheet or a PDF (read by the bill reader), check, then save all.
import { S, sb, E, $, $$, esc, fmt, toast, confirmBox, errMsg, download, ctx, vatReg, ccOn, coName, saveDoc, nextNumber, rpReviewOn } from './core.js';
import { fileToImages } from './billreader.js';
import { go, base } from './ui.js';

const { num, r2, clean, keyOf } = E;
export const BULK_TYPES = ['receipt', 'payment', 'purchase', 'journal', 'contra'];
const XLSX_LIB = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const MODES = ['Cash', 'Bank transfer', 'Card', 'Cheque'];
const RATES = [['5', '5%'], ['0', '0%'], ['exempt', 'Exempt'], ['none', 'No VAT']];
const MAX_PDF_PAGES = 12;

/* columns per voucher type: key, heading, aliases accepted in an uploaded sheet, input kind */
const C = {
  date: ['date', 'Date', ['voucher date', 'bill date', 'invoice date', 'txn date', 'transaction date', 'value date']],
  number: ['number', 'No.', ['no', 'number', 'voucher no', 'voucher number', 'voucher', 'receipt no', 'payment no', 'ref', 'reference', 'ref no', 'entry no']],
  bill: ['number', 'Bill no.', ['bill no', 'bill number', 'invoice no', 'invoice number', 'inv no', 'no', 'number', 'ref', 'reference']],
  rparty: ['party', 'Received from', ['received from', 'party', 'customer', 'name', 'from', 'payer']],
  pparty: ['party', 'Paid to', ['paid to', 'party', 'payee', 'supplier', 'vendor', 'name', 'to']],
  supplier: ['party', 'Supplier', ['supplier', 'vendor', 'party', 'name', 'seller']],
  trn: ['partyTrn', 'Supplier TRN', ['trn', 'supplier trn', 'party trn', 'vat no', 'tax registration number']],
  pacc: ['account', 'Ledger / expense', ['account', 'ledger', 'expense', 'expense head', 'head', 'category']],
  mode: ['mode', 'Mode', ['mode', 'payment mode', 'paid by', 'method', 'payment method']],
  rcash: ['cashAccount', 'Received into', ['received into', 'cash account', 'bank', 'cash bank', 'deposited to', 'cash_account']],
  pcash: ['cashAccount', 'Paid from', ['paid from', 'cash account', 'bank', 'cash bank', 'cash_account']],
  rate: ['rate', 'VAT rate', ['vat rate', 'vat_rate', 'vat %', 'tax rate', 'rate']],
  net: ['net', 'Net', ['net', 'amount before vat', 'taxable', 'taxable amount', 'net amount', 'excl vat', 'subtotal']],
  vat: ['vat', 'VAT', ['vat', 'vat amount', 'tax', 'tax amount', 'vat included']],
  total: ['total', 'Amount', ['amount', 'total', 'gross', 'total amount', 'incl vat', 'amount aed']],
  jacc: ['account', 'Ledger', ['account', 'ledger', 'particulars', 'account name', 'ledger name']],
  dr: ['debit', 'Debit', ['debit', 'dr', 'debit amount', 'dr amount']],
  cr: ['credit', 'Credit', ['credit', 'cr', 'credit amount', 'cr amount']],
  desc: ['description', 'Narration', ['description', 'narration', 'remarks', 'details', 'memo', 'notes', 'particulars']],
  cc: ['costCentre', 'Cost centre', ['cost centre', 'cost center', 'cost_centre', 'vehicle', 'plate']],
};
const LAYOUT = {
  receipt: ['date', 'number', 'rparty', 'mode', 'rcash', 'total', 'desc'],
  payment: ['date', 'number', 'pparty', 'pacc', 'mode', 'pcash', 'vat', 'total', 'desc'],
  purchase: ['date', 'bill', 'supplier', 'trn', 'pacc', 'rate', 'net', 'vat', 'total', 'mode', 'pcash', 'desc'],
  journal: ['date', 'number', 'jacc', 'dr', 'cr', 'desc'],
  contra: ['date', 'number', 'jacc', 'dr', 'cr', 'desc'],
};
const colsOf = type => [...LAYOUT[type], ...(ccOn() ? ['cc'] : [])].map(k => { const [f, label, alias] = C[k]; return { k, f, label, alias }; });
const isJ = type => type === 'journal' || type === 'contra';
const NUMERIC = new Set(['net', 'vat', 'total', 'debit', 'credit']);

const SAMPLES = {
  receipt: [['2026-10-05', '', 'Al Noor Trading LLC', 'Bank transfer', 'Bank', 1050, 'Against invoice 1001'], ['06/10/2026', '', 'Walk-in customer', 'Cash', 'Cash', 300, 'Counter sale']],
  payment: [['2026-10-06', '', 'Office rent', 'Rent', 'Cash', 'Cash', '', 3000, 'October rent'], ['07/10/2026', '', 'ENOC', 'Fuel', 'Card', 'Bank', 10, 210, 'Diesel']],
  purchase: [['2026-10-01', 'INV-778', 'ENOC', '100000000000003', 'Fuel', '5', 200, 10, 210, 'Cash', 'Cash', 'Diesel'], ['02/10/2026', 'B-1290', 'Al Futtaim', '', 'Repairs', '5', 1000, 50, 1050, '', '', 'Credit bill']],
  journal: [['2026-10-31', 'JV-1', 'Salary', 5000, '', 'Salary October'], ['2026-10-31', 'JV-1', 'Salary payable', '', 5000, 'Salary October']],
  contra: [['2026-10-10', 'CV-1', 'Bank', 2000, '', 'Cash deposited'], ['2026-10-10', 'CV-1', 'Cash', '', 2000, 'Cash deposited']],
};

const st = () => S.co.settings;
let B = null;   // { type, rows: [{...fields}], checked: [{ok,msg}] }
const blankRow = () => ({});

export function renderBulk(main, type) {
  if (!BULK_TYPES.includes(type)) return go(base(), true);
  if (S.co.ownership) return go(`${base()}/${E.TYPES[type].page}`, true);
  B = { type, rows: Array.from({ length: isJ(type) ? 4 : 5 }, blankRow) };
  S.dirty = false;
  draw(main);
}

function draw(main) {
  const { type } = B, T = E.TYPES[type], cols = colsOf(type), c = ctx();
  const cashL = E.ledgersIn(c, 'Cash & bank', 'Credit cards'), allL = [...c.ledgers.values()].map(L => L.name);
  const parties = [...new Set(E.liveDocs(S.co.docs).filter(x => ({ receipt: ['sales', 'receipt'], payment: ['purchase', 'payment'], purchase: ['purchase', 'payment'] }[type] || []).includes(x.d.type)).map(x => clean(x.d.party)).filter(Boolean))];
  const dl = (id, arr) => `<datalist id="${id}">${[...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const chk = check();
  const cell = (r, col, i) => {
    const v = r[col.f] ?? '';
    if (col.f === 'mode') return `<select data-b="mode">${type === 'purchase' ? `<option value="" ${!v ? 'selected' : ''}>Credit</option>` : ''}${MODES.map(m => `<option ${v === m ? 'selected' : ''}>${m}</option>`).join('')}</select>`;
    if (col.f === 'rate') return `<select data-b="rate">${RATES.map(([k, l]) => `<option value="${k}" ${(v || (vatReg() ? '5' : 'none')) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    if (col.f === 'date') return `<input type="date" data-b="date" value="${esc(v)}">`;
    if (NUMERIC.has(col.f)) return `<input type="number" step="any" inputmode="decimal" data-b="${col.f}" value="${v === '' ? '' : esc(v)}" placeholder="0.00" style="min-width:90px">`;
    const list = { party: 'bl-party', account: isJ(type) ? (type === 'contra' ? 'bl-cash' : 'bl-all') : 'bl-all', cashAccount: 'bl-cash', costCentre: 'bl-cc' }[col.f];
    return `<input data-b="${col.f}" value="${esc(v)}" ${list ? `list="${list}"` : ''} placeholder="${i === 0 && col.f === 'number' ? (type === 'purchase' ? '' : 'auto') : ''}" style="min-width:${['party', 'account', 'description'].includes(col.f) ? 160 : 100}px">`;
  };
  const ready = chk.filter(x => x && x.ok).length, bad = chk.filter(x => x && !x.ok).length;
  main.innerHTML = `
  <div class="pagehead"><div class="grow"><h1>Bulk entry: ${esc(T.plural.toLowerCase())}</h1><p>${esc(coName())}</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/${T.page}">Back to list</a></div></div>
  <div class="panel noprint"><h2>Fill from a file</h2>
    <p class="muted">Type rows in the grid below, or fill it from an <b>Excel</b> sheet (.xlsx, .xls or .csv) or a <b>PDF</b> (a printed list, bank statement or scanned register). Every row stays editable before saving.${isJ(type) ? ' Rows with the same number and date make one voucher; leave the number blank to continue the voucher above until it balances.' : ' Leave the number blank to number entries automatically.'}</p>
    <div class="row"><button class="btn" id="btpl">Download Excel template</button>
      <label class="btn primary" for="bxl">Upload Excel / CSV</label><input id="bxl" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" class="hidden">
      <label class="btn primary" for="bpdf">Upload PDF / photo</label><input id="bpdf" type="file" accept="application/pdf,.pdf,image/*" class="hidden">
      <span class="muted small" id="bstat"></span></div></div>
  <div class="tablewrap" style="margin-bottom:12px"><table class="lines"><thead><tr><th>#</th>${cols.map(col => `<th class="${NUMERIC.has(col.f) ? 'n' : ''}">${esc(col.label)}</th>`).join('')}<th>Check</th><th></th></tr></thead><tbody>
  ${B.rows.map((r, i) => `<tr data-i="${i}"><td class="muted small">${i + 1}</td>${cols.map(col => `<td>${cell(r, col, i)}</td>`).join('')}
    <td class="small" style="min-width:150px">${chk[i] ? (chk[i].ok ? `<span class="badge green">${esc(chk[i].msg || 'Ready')}</span>` : `<span class="badge red" style="white-space:normal">${esc(chk[i].msg)}</span>`) : '<span class="muted">—</span>'}</td>
    <td><button type="button" class="btn sm ghost" data-del="${i}" aria-label="Remove row">✕</button></td></tr>`).join('')}
  </tbody></table>
  <div class="row" style="padding:8px"><button type="button" class="btn sm" data-add="1">Add row</button><button type="button" class="btn sm" data-add="10">Add 10 rows</button><button type="button" class="btn sm ghost" id="bclr">Clear grid</button></div></div>
  ${dl('bl-party', [...parties, ...E.ledgersIn(c, ...(type === 'receipt' ? ['Receivables'] : ['Payables', 'Indirect expenses', 'Other current liabilities']))])}${dl('bl-all', allL)}${dl('bl-cash', cashL)}${dl('bl-cc', (st().costCentres || []).map(x => typeof x === 'string' ? x : x && x.name))}
  <div class="formbar row"><button class="btn primary" id="bsave" ${ready ? '' : 'disabled'}>Save ${ready || ''} ${ready === 1 ? T.label.toLowerCase() : T.plural.toLowerCase()}</button>
    <span class="muted small">${ready} ready${bad ? `, ${bad} need fixing and will be left in the grid` : ''}.${S.admin ? '' : ' Saved entries are marked for review by your accountant.'}</span></div>`;
  bind(main);
}

function bind(main) {
  let t;
  $$('[data-b]', main).forEach(el => {
    const upd = () => { const i = +el.closest('tr').dataset.i; B.rows[i][el.dataset.b] = el.value; S.dirty = true; };
    el.oninput = () => { upd(); clearTimeout(t); t = setTimeout(() => refreshChecks(main), 400); };
    el.onchange = () => { upd(); refreshChecks(main); };
  });
  $$('[data-del]', main).forEach(b => b.onclick = () => { B.rows.splice(+b.dataset.del, 1); if (!B.rows.length) B.rows.push(blankRow()); redraw(main); });
  $$('[data-add]', main).forEach(b => b.onclick = () => { for (let k = 0; k < +b.dataset.add; k++) B.rows.push(blankRow()); redraw(main); });
  $('#bclr', main).onclick = async () => { if (await confirmBox('Clear every row in the grid?', 'Clear')) { B.rows = [blankRow()]; S.dirty = false; redraw(main); } };
  $('#btpl', main).onclick = () => template().catch(e => toast(errMsg(e), true));
  $('#bxl', main).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromSheet(main, f).catch(er => toast(errMsg(er), true)); };
  $('#bpdf', main).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromPdf(main, f); };
  $('#bsave', main).onclick = () => saveAll(main);
}
function redraw(main) { const y = window.scrollY; draw(main); window.scrollTo(0, y); }
// only the check column and save button change while typing, so focus stays in the field
function refreshChecks(main) {
  const chk = check(), T = E.TYPES[B.type];
  $$('tbody tr[data-i]', main).forEach(tr => { const x = chk[+tr.dataset.i], td = tr.children[tr.children.length - 2];
    td.innerHTML = x ? (x.ok ? `<span class="badge green">${esc(x.msg || 'Ready')}</span>` : `<span class="badge red" style="white-space:normal">${esc(x.msg)}</span>`) : '<span class="muted">—</span>'; });
  const ready = chk.filter(x => x && x.ok).length, bad = chk.filter(x => x && !x.ok).length, b = $('#bsave', main);
  b.disabled = !ready; b.textContent = `Save ${ready || ''} ${ready === 1 ? T.label.toLowerCase() : T.plural.toLowerCase()}`;
  b.nextElementSibling.textContent = `${ready} ready${bad ? `, ${bad} need fixing and will be left in the grid` : ''}.${S.admin ? '' : ' Saved entries are marked for review by your accountant.'}`;
}

/* ---------------- checking and building entries ---------------- */
const empty = r => !Object.entries(r).some(([k, v]) => k !== 'mode' && k !== 'rate' && clean(v) !== '');
/** groups rows into entries; returns { docs: [{rows:[i], d}], chk: per-row {ok,msg} } */
function build() {
  const { type } = B, chk = [], docs = [];
  const fail = (idx, msg) => idx.forEach(i => chk[i] = { ok: false, msg });
  if (isJ(type)) {
    const cash = new Set(E.ledgersIn(ctx(), 'Cash & bank', 'Credit cards').map(keyOf));
    const groups = []; let cur = null;
    B.rows.forEach((r, i) => {
      if (empty(r)) return;
      const n = clean(r.number), date = isoOf(r.date);
      const bal = g => g && Math.abs(g.dr - g.cr) < 0.005 && g.dr > 0;
      if (cur && (n ? (keyOf(n) === keyOf(cur.number) && (!date || date === cur.date)) : (!bal(cur) && (!date || date === cur.date)))) cur.idx.push(i);
      else { cur = { number: n, date, idx: [i], dr: 0, cr: 0 }; groups.push(cur); }
      cur.dr = r2(cur.dr + num(r.debit)); cur.cr = r2(cur.cr + num(r.credit));
    });
    for (const g of groups) {
      const rows = g.idx.map(i => B.rows[i]);
      if (!g.date) { fail(g.idx, 'Date missing or not understood'); continue; }
      const lines = rows.map(r => ({ account: clean(r.account), debit: r2(num(r.debit)), credit: r2(num(r.credit)) }));
      if (lines.some(l => !l.account)) { fail(g.idx, 'Ledger missing'); continue; }
      if (lines.some(l => l.debit && l.credit)) { fail(g.idx, 'A line has both debit and credit'); continue; }
      if (lines.some(l => !l.debit && !l.credit)) { fail(g.idx, 'Debit or credit missing'); continue; }
      if (lines.length < 2) { fail(g.idx, 'Needs at least two ledger lines'); continue; }
      if (Math.abs(g.dr - g.cr) > 0.004) { fail(g.idx, `Does not balance (Dr ${fmt(g.dr)} / Cr ${fmt(g.cr)})`); continue; }
      if (type === 'contra') { const bad = lines.find(l => !cash.has(keyOf(l.account)) && !/cash|bank/i.test(l.account)); if (bad) { fail(g.idx, `${bad.account} is not a cash or bank ledger`); continue; } }
      const d = { type, date: g.date, number: g.number, description: clean(rows.map(r => r.description).find(x => clean(x)) || ''), costCentre: clean(rows.map(r => r.costCentre).find(x => clean(x)) || ''), lines, net: g.dr, vat: 0, total: g.dr };
      g.idx.forEach((i, k) => chk[i] = { ok: true, msg: k === 0 ? `Voucher of ${fmt(g.dr)}` : 'Same voucher' });
      docs.push({ rows: g.idx, d });
    }
    return { docs, chk };
  }
  const seen = new Set(E.liveDocs(S.co.docs).filter(x => x.d.type === 'purchase').map(x => keyOf(x.d.party) + '|' + keyOf(x.d.number)));
  B.rows.forEach((r, i) => {
    if (empty(r)) return;
    const date = isoOf(r.date);
    if (!date) return fail([i], 'Date missing or not understood');
    const d = { type, date, number: clean(r.number), party: clean(r.party), account: clean(r.account), mode: modeOf(r.mode, type), cashAccount: clean(r.cashAccount), description: clean(r.description), costCentre: clean(r.costCentre) };
    if (type === 'purchase') {
      if (!d.party) return fail([i], 'Supplier missing');
      d.partyTrn = String(r.partyTrn || '').replace(/\D/g, '');
      if (d.partyTrn && d.partyTrn.length !== 15) return fail([i], 'TRN must have 15 digits');
      d.rate = ['5', '0', 'exempt', 'none'].includes(String(r.rate)) ? String(r.rate) : (vatReg() ? '5' : 'none');
      let net = num(r.net), vat = num(r.vat), total = num(r.total);
      const hasVat = clean(r.vat) !== '';
      if (!net && total) net = r2(total - (hasVat ? vat : d.rate === '5' ? r2(total * 5 / 105) : 0));
      if (!hasVat) vat = d.rate === '5' ? r2(net * 0.05) : 0;
      if (!total) total = r2(net + vat);
      if (Math.abs(r2(net + vat) - total) > 0.05) return fail([i], `Net + VAT (${fmt(r2(net + vat))}) is not the amount ${fmt(total)}`);
      Object.assign(d, { net: r2(net), vat: r2(vat), total: r2(total) });
      if (d.number && seen.has(keyOf(d.party) + '|' + keyOf(d.number))) return fail([i], `Bill ${d.number} from this supplier is already entered`);
      if (d.number) seen.add(keyOf(d.party) + '|' + keyOf(d.number));
      if (!d.mode) d.cashAccount = ''; else if (!d.cashAccount && d.mode === 'Cash') d.cashAccount = 'Cash';
      d.status = E.settleOf(d) ? 'paid' : 'unpaid';
    } else {
      if (!d.party && !d.account) return fail([i], type === 'receipt' ? 'Received from missing' : 'Paid to missing');
      const total = r2(num(r.total)), vat = type === 'payment' ? r2(num(r.vat)) : 0;
      if (vat > total) return fail([i], 'VAT is more than the amount');
      Object.assign(d, { total, vat, net: r2(total - vat), mode: d.mode || 'Cash', against: '', allocations: [] });
      if (!d.cashAccount) d.cashAccount = d.mode === 'Cash' ? 'Cash' : '';
    }
    if (!(d.total > 0)) return fail([i], 'Amount missing');
    chk[i] = { ok: true, msg: `Ready, ${fmt(d.total)}` };
    docs.push({ rows: [i], d });
  });
  return { docs, chk };
}
const check = () => build().chk;
const modeOf = (m, type) => { m = clean(m); if (!m) return type === 'purchase' ? '' : 'Cash'; if (MODES.includes(m)) return m;
  return /bank|transfer|neft|online|wire/i.test(m) ? 'Bank transfer' : /card/i.test(m) ? 'Card' : /cheque|check|chq|pdc/i.test(m) ? 'Cheque' : /cash/i.test(m) ? 'Cash' : /credit/i.test(m) ? '' : (type === 'purchase' ? '' : 'Cash'); };
const isoOf = v => {
  if (v == null || v === '') return '';
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v))) { const s = +v; return s > 20000 && s < 80000 ? new Date(Math.round((s - 25569) * 86400000)).toISOString().slice(0, 10) : ''; }
  const s = clean(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3], mo = +m[2], da = +m[1]; return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}` : ''; }
  m = s.match(/^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-,]*(\d{2,4})$/);
  if (m) { const mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].slice(0, 3).toLowerCase()) / 3 + 1; if (mo >= 1) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return '';
};

/* ---------------- saving ---------------- */
async function saveAll(main) {
  const { docs } = build(), T = E.TYPES[B.type];
  if (!docs.length) return toast('No rows are ready to save.', true);
  if (S.co.rpOnly && !(B.type === 'receipt' || B.type === 'payment' || (B.type === 'contra' && S.co.rpContra))) return toast(`Your login can only enter receipts and payments${S.co.rpContra ? ' and contra' : ''}.`, true);
  if (!(await confirmBox(`Save ${docs.length} ${docs.length === 1 ? T.label.toLowerCase() : T.plural.toLowerCase()} for ${esc(coName())}?`, 'Save all'))) return;
  const btn = $('#bsave', main); btn.disabled = true;
  const done = new Set(); let saved = 0, failed = '';
  for (const [k, x] of docs.entries()) {
    btn.textContent = `Saving ${k + 1} of ${docs.length}…`;
    const d = { ...x.d, items: [], lines: x.d.lines || [], attachments: [], allocations: x.d.allocations || [], deleted: false, bulk: true,
      enteredByFirm: !!S.admin, reviewed: !!S.admin && !rpReviewOn(x.d.type), partyEmirate: '' };
    if (!d.number && d.type !== 'purchase') d.number = nextNumber(d.type).number;   // saved entries join the docs, so each call gives the next number
    for (const f of Object.keys(d)) if (d[f] === undefined) delete d[f];
    try { await saveDoc('bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), d, null); saved++; x.rows.forEach(i => done.add(i)); }
    catch (e) { failed = errMsg(e); break; }
  }
  B.rows = B.rows.filter((r, i) => !done.has(i) && !empty(r));
  if (!B.rows.length) { S.dirty = false; toast(`${saved} ${saved === 1 ? T.label.toLowerCase() : T.plural.toLowerCase()} saved`); return go(`${base()}/${T.page}`); }
  toast(failed ? `${saved} saved. Stopped at the next entry: ${failed}` : `${saved} saved. Rows left in the grid need fixing.`, !!failed);
  redraw(main);
}

/* ---------------- Excel / CSV ---------------- */
function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.XLSX) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the Excel reader. Check your internet connection.'));
    document.head.appendChild(s);
  });
}
async function template() {
  await loadScript(XLSX_LIB);
  const cols = colsOf(B.type), X = window.XLSX;
  const rows = [cols.map(c => c.label), ...SAMPLES[B.type].map(r => [...r, ...(ccOn() ? [''] : [])])];
  const ws = X.utils.aoa_to_sheet(rows); ws['!cols'] = cols.map(c => ({ wch: Math.max(12, c.label.length + 4) }));
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, E.TYPES[B.type].plural.slice(0, 31));
  const out = X.write(wb, { bookType: 'xlsx', type: 'array' });
  download(`Basix-bulk-${E.TYPES[B.type].page}-template.xlsx`, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
async function fromSheet(main, file) {
  let grid;
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') grid = E.parseCsv(await file.text());
  else {
    await loadScript(XLSX_LIB);
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    grid = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).filter(r => r.some(c => String(c).trim() !== ''));
  }
  if (grid.length < 2) return toast('The sheet has no rows under the headings.', true);
  const cols = colsOf(B.type), norm = h => keyOf(h).replace(/[_.:]+/g, ' ').replace(/\s+/g, ' ').trim();
  // the heading row is the first row (within the top 10) that names a date column and an amount column
  let hi = grid.slice(0, 10).findIndex(r => { const h = r.map(norm); return cols.filter(c => h.some(x => x === norm(c.label) || c.alias.includes(x))).length >= 3; });
  if (hi < 0) return toast('Headings not recognised. Download the Excel template and keep its first row.', true);
  const head = grid[hi].map(norm), map = new Map(), used = new Set();
  for (const c of cols) {   // exact template heading first, then the first unused alias in the order listed
    let j = head.findIndex((h, n) => !used.has(n) && h === norm(c.label));
    if (j < 0) for (const a of c.alias) { j = head.findIndex((h, n) => !used.has(n) && h === a); if (j >= 0) break; }
    if (j >= 0) { map.set(c.f, j); used.add(j); }
  }
  const rows = grid.slice(hi + 1).map(r => { const o = {}; for (const [f, j] of map) o[f] = cellOf(f, r[j]); if (o.rate) o.rate = rateOf(o.rate); if (o.mode) o.mode = modeOf(o.mode, B.type); return o; }).filter(o => !empty(o));
  if (!rows.length) return toast('No entries found under the headings.', true);
  addRows(main, rows, `${rows.length} rows read from ${file.name}`);
}
const cellOf = (f, v) => f === 'date' ? (isoOf(v) || String(v ?? '')) : NUMERIC.has(f) ? (v === '' || v == null ? '' : String(r2(num(typeof v === 'string' ? v.replace(/[^0-9.,\-]/g, '') : v)) || '')) : String(v ?? '').trim();
const rateOf = v => { const s = keyOf(v).replace('%', ''); return s === '5' || s === '0.05' ? '5' : s === '0' ? '0' : /exempt/.test(s) ? 'exempt' : /none|out|no/.test(s) ? 'none' : ''; };
function addRows(main, rows, msg) {
  B.rows = [...B.rows.filter(r => !empty(r)), ...rows]; S.dirty = true;
  redraw(main); toast(`${msg}. Check the rows, then press Save.`);
}

/* ---------------- PDF / photo (read by the bill reader) ---------------- */
function prompt(type) {
  const T = E.TYPES[type], co = coName();
  const shape = isJ(type)
    ? '{"date": "YYYY-MM-DD", "number": voucher number or "", "account": ledger name, "debit": number or 0, "credit": number or 0, "description": narration}'
    : type === 'purchase'
      ? '{"date": "YYYY-MM-DD", "number": bill / invoice number, "party": supplier name, "partyTrn": 15-digit TRN or "", "account": expense or ledger, "net": amount before VAT, "vat": VAT amount, "total": total including VAT, "mode": "Cash" / "Bank transfer" / "Card" / "Cheque" or "" if on credit, "description": short summary}'
      : `{"date": "YYYY-MM-DD", "number": voucher or reference number or "", "party": ${type === 'receipt' ? 'who paid us' : 'who was paid'}, ${type === 'payment' ? '"account": expense or ledger, "vat": VAT included or 0, ' : ''}"mode": "Cash" / "Bank transfer" / "Card" / "Cheque", "total": amount, "description": short summary}`;
  return `These pages list ${T.plural.toLowerCase()} of ${co} in the UAE (a register, statement, ledger print or a list of bills).
Read every row and return only this JSON object: {"entries": [${shape}]}
${isJ(type) ? 'Each ledger line is one entry; lines of the same voucher share the number and date.' : `One entry per ${type === 'purchase' ? 'bill' : type}.`}${type === 'receipt' ? ' On a bank statement take only money coming in (credits).' : type === 'payment' ? ' On a bank statement take only money going out (debits).' : ''}
Rules: numbers without commas or currency; dates in the UAE are usually day/month/year; skip totals, opening and closing balance rows; use "" for anything not visible; never invent a TRN.`;
}
async function fromPdf(main, file) {
  const stat = $('#bstat', main), set = m => { if (stat) stat.textContent = m; };
  try {
    set('Opening the file…');
    const images = await fileToImages(file, MAX_PDF_PAGES);
    if (!images.length) throw new Error('Nothing to read in this file.');
    const rows = [];
    for (let p = 0; p < images.length; p += 3) {
      set(`Reading page ${p + 1}${images.length > 1 ? ` of ${images.length}` : ''}…`);
      const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt: prompt(B.type), images: images.slice(p, p + 3).map(i => ({ type: i.type, b64: i.b64 })) } });
      if (error) {
        let code = ''; try { code = (await error.context.json()).error || ''; } catch (_) { /* ignore */ }
        throw new Error(code === 'rate_limited' ? 'Today’s reading limit is reached for your login. Use the Excel upload instead.' : code === 'not_configured' ? 'Reading PDFs is not switched on yet. Use the Excel upload instead.' : 'The PDF could not be read. Try a clearer copy, or use the Excel upload.');
      }
      const res = data && data.result, list = Array.isArray(res) ? res : res && Array.isArray(res.entries) ? res.entries : [];
      for (const e of list) {
        if (!e || typeof e !== 'object') continue;
        const o = {};
        for (const f of ['date', 'number', 'party', 'partyTrn', 'account', 'mode', 'net', 'vat', 'total', 'debit', 'credit', 'description']) if (e[f] != null && e[f] !== '') o[f] = cellOf(f, e[f]);
        if (o.date && !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) o.date = isoOf(o.date) || o.date;
        if (o.mode != null) o.mode = modeOf(o.mode, B.type);
        if (B.type === 'purchase') { o.rate = num(o.vat) ? '5' : (vatReg() ? '0' : 'none'); if (o.partyTrn && String(o.partyTrn).replace(/\D/g, '').length !== 15) delete o.partyTrn; }
        if (!isJ(B.type) && o.total === '0') delete o.total;
        if (isJ(B.type)) { if (o.debit === '0') delete o.debit; if (o.credit === '0') delete o.credit; }
        if (!empty(o)) rows.push(o);
      }
    }
    set('');
    if (!rows.length) return toast('No entries could be read from this file. Try a clearer copy, or use the Excel upload.', true);
    addRows(main, rows, `${rows.length} rows read from ${file.name}${images.length >= MAX_PDF_PAGES ? ` (first ${MAX_PDF_PAGES} pages)` : ''}`);
  } catch (e) { set(''); toast(errMsg(e), true); }
}
