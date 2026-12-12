// Client Operations Guide (firm logins only): choose a company, press Generate, and get a plain-language guide to how
// that company works in Basix: its main workflow, every entry it uses (what it is, how to do it, good to know), its
// reports, and daily / monthly routines. The guide follows the company's business type and the features switched on
// for it in Master access, so each client gets only what applies to it.
import { S, sb, E, $, esc, errMsg, today } from './core.js';
import { featureOn, BUSINESS_TYPES } from './features.js';

const dmy = d => d.split('-').reverse().join('/');
const steps = list => `<ol>${list.map(s => `<li>${s}</li>`).join('')}</ol>`;
const tip = t => `<p class="og-tip"><b>Good to know:</b> ${t}</p>`;

/* each topic: [id, title, when(on), what, steps, tip] — on(k) says whether feature or page k is on for the company */
export const TOPICS = [
  ['est', 'Estimations', on => on('jobflow'), 'The internal costing of a job before the customer sees a price.',
    ['Sales → <b>Estimations</b> → <b>+ New estimation</b>.', 'Enter the customer, project / hotel, site or rooms, and the scope of work.', 'Add each line: item, quantity, unit, <b>material, labour and other cost per unit</b>, and the <b>margin %</b> (or type a fixed selling rate).', 'Set overheads % and any discount, then <b>Save estimation</b>.'],
    'The customer never sees costs or margin; only the quotation made from the estimation goes to the customer.'],
  ['quote', 'Quotations', on => on('quotations') && on('p:quotations'), 'The price offer sent to the customer.',
    ['Sales → <b>Quotations</b> → <b>New</b>.', 'Choose the customer, add the lines (or, for projects, use <b>Convert from estimation</b> to fill the selling lines).', 'Check the terms and conditions box, then <b>Save</b>.', '<b>🖨 Print → Save as PDF</b> and send it to the customer.'],
    'A quotation does not affect the accounts; it becomes an invoice only when the customer confirms.'],
  ['jo', 'Job orders (LPO required)', on => on('jobflow'), 'The confirmed job, opened when the customer’s LPO arrives. All costs and invoices of the job follow it.',
    ['Open the estimation → <b>📋 Create job order</b>.', 'Enter the <b>LPO number</b> and attach the <b>LPO copy</b> (both required), the LPO date and amount.', 'Enter the start date and the <b>expected duration (days)</b> or the target date.', 'Add milestones if the job is billed in stages (e.g. Advance 30, Installation 50, Handover 20), then <b>Create job order</b>.'],
    'The Overview shows each job’s time used, days left or late, and % invoiced. Use <b>Edit dates</b> if the plan changes.'],
  ['jobcost', 'Job costs (purchases and expenses)', on => on('jobflow'), 'Every purchase bill and expense payment is booked to a job order, or to General.',
    ['When entering a purchase bill or an expense payment, choose <b>Job order</b> (or <b>General</b> if it is not for a job).', 'Save as usual. The cost appears on that job order’s page.'],
    'Payments to suppliers are not asked again, because the supplier’s bill already carries the job.'],
  ['jobinv', 'Tax invoices from a job order', on => on('jobflow'), 'Billing the customer for the job, in full or in stages.',
    ['Sales → <b>Job orders</b> → open the job → <b>➜ Make tax invoice</b>.', 'Choose <b>Percentage</b> (e.g. 25%), <b>Milestone</b> (e.g. Installation complete), or <b>Specific items</b> (quantities of quotation items).', '<b>Make invoice</b>; it opens ready to check and print. It shows the LPO, quotation and project.'],
    'Several invoices can be made against one LPO. Basix never allows invoicing more than what is left on the job.'],
  ['sales', 'Sales invoices', on => on('p:sales'), 'Billing a customer for goods or services sold on credit or for cash.',
    ['Sales → <b>Invoices</b> → <b>New</b>.', 'Choose the customer (TRN and address fill in), the date and payment (on credit or cash).', 'Add the lines: item or service, quantity, rate. VAT is added when the company is VAT registered.', '<b>Save</b> or <b>Save and print</b>.'],
    'Changing or deleting a saved invoice asks for a reason, which is kept with the invoice.'],
  ['monthly', 'Monthly bills', on => on('monthly') && on('p:monthly-bills'), 'Recurring invoices (fees, AMC, rent) made in one click each month.',
    ['Set <b>Monthly bill</b> in each customer’s details: bill day (1st, 15th or last day) and amount.', 'Sales → <b>Monthly bills</b> → choose the month → <b>Create selected bills</b>.', '<b>Download PDFs</b> to send each bill.'],
    'Each customer gets only one monthly bill per month, so running it twice is safe.'],
  ['engage', 'Engagement letters', on => on('engage') && on('p:engagements'), 'The signed terms of work with each client.',
    ['Sales → <b>Engagement letters</b> → <b>+ New</b>, or from a customer ledger.', 'Choose the package, services and fee lines, then <b>Save</b>.', 'Print or PDF, send, then <b>Mark as signed</b> and attach the signed copy.'],
    'The list shows clients without a letter, and letters ending within 30 days.'],
  ['pos', 'POS counter sales', on => on('pos') && on('p:pos'), 'Fast sales at the counter, with the receipt printed on the spot.',
    ['Open <b>POS</b>. Tap items or scan barcodes (📷 Scan uses the phone camera).', 'Choose the payment: cash, card, bank transfer or credit (credit needs the customer).', 'Press <b>Pay</b>; the receipt prints. Use <b>↩ Sales return</b> for goods given back.'],
    'Each sale records its GPS location. In grocery mode, bills can be held and recalled, and weighed items ask for the weight.'],
  ['vans', 'Van sales and load sheet', on => on('pos') && on('p:van-load'), 'Selling from vehicles: what each van takes out, sells and brings back.',
    ['Morning: Stock → <b>Van load sheet</b> → for each van, enter <b>opening</b> and <b>loaded</b> quantities.', 'During the day the salesman sells on the van’s POS (works without internet and uploads later).', 'Evening: enter <b>returned to store</b>; Basix shows the <b>short</b> quantity.', 'Stock → <b>Van sales</b> → <b>Post to books</b> for the day.'],
    'Short = opening + loaded − sold + sales returns − returned. Check it every evening.'],
  ['dsr', 'Daily sales report (DSR) and cash handover', on => on('pos') && on('p:pos-daily'), 'One page per vehicle per day: stock, every sale with its location, cash, credit and shortages.',
    ['Sales → <b>DSR</b> → choose the vehicle and date.', 'Check the summary, each sale and the stock by product.', 'Press <b>💵 Cash handover to office</b>, enter the cash counted, choose Cash or Bank → Save.'],
    'The report shows cash still to hand over, or the shortage, in red.'],
  ['receipts', 'Receipts (money received)', on => on('p:receipts'), 'Recording money received from customers and settling their invoices.',
    ['Sales → <b>Receipts</b> → <b>New</b>.', 'Choose the customer, mode (cash, cheque, bank transfer, card), <b>received into</b> (cash or bank) and <b>collected by</b>.', 'Type the amount; the customer’s open invoices appear. <b>Tick</b> an invoice to settle it fully, or type a smaller amount to settle it partly.', 'Save. Money not set against an invoice is kept on account only after you confirm.'],
    'Linking receipts to the right invoices keeps the overdue report equal to the customer’s ledger.'],
  ['purchases', 'Purchase bills', on => on('p:purchases'), 'Recording what the company buys from suppliers.',
    ['Purchases → <b>Bills</b> → <b>New</b> (or <b>Read bill (photo)</b> to fill it from a photo).', 'Choose the supplier, bill number and date, the lines and VAT.', 'Save. The supplier’s ledger and stock (for stock items) update at once.'],
    'Attach the bill copy so the auditor and VAT checks can see it.'],
  ['payments', 'Payments (money paid)', on => on('p:payments'), 'Paying suppliers and expenses.',
    ['Purchases → <b>Payments</b> → <b>New</b>.', 'For a supplier: choose the supplier; the open bills appear; tick or part-settle them.', 'For an expense: leave the supplier empty and choose the expense account (rent, salary, fuel…).', 'Choose mode, <b>paid from</b> (cash or bank) and <b>paid by</b>, then Save.'],
    'Cheque payments ask for the cheque number.'],
  ['journals', 'Journals and contra', on => on('p:journals'), 'Adjustments (journals) and moving money between cash and bank (contra).',
    ['Accounts → <b>Journals</b> for adjustments such as credit notes, accruals or corrections: debit and credit lines must be equal.', 'Accounts → <b>Contra</b> for cash deposited to bank, bank withdrawals and transfers between accounts.'],
    'Ask the accountant before posting journals; they change balances directly.'],
  ['cashclose', 'Cash closing', on => on('p:cash-closing'), 'Counting the cash at the end of the day and comparing it with the cash book.',
    ['Accounts → <b>Cash closing</b> → choose the cash account and date.', 'Type the number of each note and coin.', 'Basix shows the cash book balance and the shortage or excess; write the reason for any difference and Save.'],
    'Print the closing for signature when cash changes hands.'],
  ['stock', 'Items and stock', on => on('stock') && on('p:items'), 'The list of products and services with prices, VAT and stock.',
    ['Stock → <b>Items and stock</b> → add each item: name, unit, sale and purchase rate, VAT, barcode.', 'Stock goes in with purchase bills and out with sales; see Stock → <b>Stock summary</b>.'],
    'Set a reorder level to get low-stock alerts.'],
  ['production', 'Production', on => on('stock') && on('p:production'), 'Turning raw materials into finished goods.',
    ['Stock → <b>Production</b> → choose the finished item and quantity produced.', 'Basix takes the raw materials out of stock and adds the finished goods.', 'Record damaged or melted goods in <b>Wastage</b>.'], ''],
  ['hr', 'Employee attendance (punch) and timesheets', on => on('hr') && on('p:punch-log'), 'Employee punch in and out on their phones; hours are counted every month.',
    ['Each employee opens the punch link, types the employee ID and PIN, and presses <b>Punch in</b> / <b>Punch out</b>.', 'HR → <b>Punch log</b> shows every punch with time and location, and hours by person.', 'HR → <b>Site tasks</b> sets which site each worker is at each day.'],
    'Location is recorded only at the moment of punching.'],
  ['leads', 'Customer leads (marketing)', on => on('leads') && on('p:leads'), 'Salesmen record each prospect visit with photo, location and next visit.',
    ['Marketing → <b>Customer leads</b> → <b>+ New lead</b> at the shop: name, phone, business, employees, current software, problems, photo.', 'Each later visit: <b>+ Add visit</b> with the feeling, stage and next visit date.'],
    'A salesman login sees only its own leads.'],
  ['docs', 'Documents (licences, ID, insurance)', on => on('docs') && on('p:documents'), 'Expiry tracking for trade licence, visas, Emirates IDs, insurance and other documents.',
    ['Admin → <b>Documents</b> → add each document with its expiry date and a copy.', 'The Overview warns before documents expire.'], ''],
  ['vat', 'VAT', on => true, 'VAT on sales and purchases, and the VAT return.',
    ['Make sure Settings has the <b>TRN</b> and <b>VAT registered</b> ticked (if registered).', 'Every invoice and bill carries its VAT; Reports → <b>VAT 201</b> gives the return figures for the quarter.'],
    'Keep tax invoices and bills attached; the FTA can ask for them.'],
];
const REPORTS = [
  ['p:reports/daybook', 'Day Book', 'every entry of a day or period, in order'],
  ['p:reports/customers', 'Customer ledgers', 'what each customer was billed, paid and still owes'],
  ['p:reports/suppliers', 'Supplier ledgers', 'what the company owes each supplier'],
  ['p:overdue', 'Overdue and credit control', 'invoices not paid on time, by age, with credit limits'],
  ['p:reports/receipts-payments', 'Cash and bank', 'money in and out of each cash and bank account'],
  ['p:reports/trial-balance', 'Trial Balance', 'all account balances; debits equal credits'],
  ['p:reports/profit-loss', 'Profit and Loss', 'income less expenses: the profit of the period'],
  ['p:reports/balance-sheet', 'Balance Sheet', 'what the company owns and owes on a date'],
  ['p:reports/vat201', 'VAT 201', 'the figures for the VAT return'],
  ['p:reports/stock', 'Stock summary', 'quantity and value of each item'],
  ['p:pos-daily', 'DSR (daily sales report)', 'each vehicle’s sales, stock and cash for a day'],
  ['p:job-orders', 'Job orders', 'each job’s value, costs, invoiced amount and time'],
];
const FLOWS = {
  construction: ['Enquiry from the customer', 'Estimation (internal costing)', 'Quotation to the customer', 'LPO received → Job order', 'Purchases and expenses booked to the job', 'Tax invoices (percentage, milestone or items)', 'Receipts settle the invoices', 'Job completed and closed'],
  maintenance: ['Enquiry or AMC contract', 'Estimation and quotation (for jobs)', 'LPO → Job order', 'Spares and expenses booked to the job', 'Tax invoice for the job, or monthly AMC bill', 'Receipts settle the invoices'],
  trading: ['Purchase bill from the supplier (stock in)', 'Quotation to the customer (if asked)', 'Sales invoice or POS sale (stock out)', 'Receipt from the customer', 'Payment to the supplier', 'Monthly: VAT and reports'],
  manufacturing: ['Raw material purchases', 'Production (raw materials → finished goods)', 'Van load sheet each morning', 'Van and counter POS sales; returns', 'Evening: returned stock, DSR, cash handover', 'Post the day to the books', 'Receipts from credit customers; supplier payments'],
  services: ['Engagement letter with the client', 'Monthly bills or invoices', 'Receipts settle the invoices', 'Expenses paid', 'Monthly: overdue follow-up and reports'],
  other: ['Purchases and expenses', 'Sales invoices or POS sales', 'Receipts and payments', 'Monthly: VAT and reports'],
};

export async function renderOpsGuide(main, query) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Client Operations Guide</h1><p>Loading companies…</p></div></div>`;
  const { data, error } = await sb.from('docs').select('register_key,data').eq('path', 'registry');
  if (error) { main.innerHTML = `<div class="note warn">${esc(errMsg(error))}</div>`; return; }
  const name = r => (S.regs.find(x => x.key === r.register_key) || {}).name || r.data.companyName || r.register_key;
  const rows = (data || []).filter(r => S.regs.some(x => x.key === r.register_key)).sort((a, b) => String(name(a)).localeCompare(String(name(b))));
  const pre = query.get('co') || '';
  main.innerHTML = `<style>
    .og h2{margin:22px 0 6px;color:#65081F}.og h3{margin:16px 0 4px}.og ol{margin:4px 0 6px 20px;padding:0}.og li{margin:3px 0}.og-tip{font-size:14px;background:#FBF3E4;border-left:4px solid #E9B44C;padding:6px 10px;border-radius:6px}
    .og-flow{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}.og-flow span{background:#E3F3FC;border:1px solid #BFE3F5;border-radius:8px;padding:6px 10px;font-size:14px}.og-flow i{color:#65081F;font-style:normal;font-weight:700}
    .og table{width:100%;border-collapse:collapse}.og td,.og th{padding:5px 8px;border-bottom:1px solid #e3e8ea;text-align:left;vertical-align:top}
    @media print{.noprint{display:none!important}.og h2{break-after:avoid}.og section{break-inside:avoid}}</style>
    <div class="pagehead noprint"><div class="grow"><h1>Client Operations Guide</h1><p>Firm staff only. A plain-language guide to how a client works in Basix, written from its business type and the features switched on for it.</p></div></div>
    <div class="row noprint" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
      <label class="f" style="min-width:280px">Company<select id="ogco"><option value="">Choose a company…</option>${rows.map(r => `<option value="${esc(r.register_key)}" ${r.register_key === pre ? 'selected' : ''}>${esc(name(r))}</option>`).join('')}</select></label>
      <button class="btn primary" id="oggo">Generate operations guide</button><button class="btn" id="ogpr" disabled>🖨 Print / PDF</button></div>
    <div id="ogout" class="og"></div>`;
  const gen = () => {
    const key = $('#ogco', main).value; if (!key) return;
    const r = rows.find(x => x.register_key === key), s = r.data, on = k => featureOn(k, s);
    const bt = s.businessType || (on('jobflow') ? 'construction' : on('pos') ? 'manufacturing' : 'other'), btl = (BUSINESS_TYPES.find(b => b[0] === bt) || [])[1] || 'Business';
    const flow = FLOWS[bt] || FLOWS.other, topics = TOPICS.filter(t => t[2](on)), reports = REPORTS.filter(x => on(x[0]) && (x[0] !== 'p:job-orders' || on('jobflow')) && (x[0] !== 'p:pos-daily' || on('pos')));
    const daily = [on('pos') && 'Check POS sales and print receipts; record sales returns', on('pos') && on('p:van-load') && 'Van load sheet in the morning; returned stock and shortages in the evening; DSR and cash handover', 'Enter all receipts and payments of the day, settling the right invoices and bills', on('p:cash-closing') && 'Cash closing: count the cash and explain any difference', on('hr') && 'Check the punch log for missing punches'].filter(Boolean);
    const monthly = [on('monthly') && 'Create monthly bills (Sales → Monthly bills)', 'Overdue and credit control: follow up customers who are late', 'Supplier ledgers: plan payments of bills due', on('jobflow') && 'Job orders: check jobs due soon or late, and invoice completed stages', 'Profit and Loss and Balance Sheet review with the accountant', vatRegOf(s) && 'Every quarter: VAT 201 figures for the VAT return'].filter(Boolean);
    $('#ogout', main).innerHTML = `<section><h1 style="margin:0">${esc(name(r))}</h1><p class="muted">Operations guide · ${esc(btl)} · prepared ${dmy(today())}</p>
      <p>This guide explains, step by step and without technical terms, how ${esc(name(r))} records its daily work in Basix: the main workflow, every entry it uses, the reports it reads, and the routine to follow.</p></section>
      <section><h2>1. The main workflow</h2><div class="og-flow">${flow.map((f, i) => `${i ? '<i>→</i>' : ''}<span>${i + 1}. ${esc(f)}</span>`).join('')}</div></section>
      <section><h2>2. How to do each entry</h2>${topics.map((t, i) => `<section><h3>2.${i + 1} ${esc(t[1])}</h3><p>${t[3]}</p>${steps(t[4])}${t[5] ? tip(t[5]) : ''}</section>`).join('')}</section>
      <section><h2>3. Reports and what they tell you</h2><table><thead><tr><th>Report</th><th>What it shows</th></tr></thead><tbody>${reports.map(x => `<tr><td><b>${esc(x[1])}</b></td><td>${esc(x[2])}</td></tr>`).join('')}</tbody></table>
        <p class="small">Every report has <b>⬇ Excel</b> and print. The <b>Overview</b> shows the key figures, pending actions${on('jobflow') ? ' and job order status' : ''}.</p></section>
      <section><h2>4. Routine</h2><h3>Every day</h3>${steps(daily)}<h3>Every month</h3>${steps(monthly)}</section>
      <section><h2>5. Controls that protect the books</h2>${steps(['Changing or deleting a saved entry asks <b>why</b> (duplicate, wrong date, wrong amount…), and the reason is kept.', 'Receipts and payments must say the cash or bank account and who collected or paid.', on('jobflow') ? 'A job order cannot be opened without the customer’s LPO number and copy.' : 'Attach supporting documents to bills and invoices.', 'Each login sees only what its role allows; features not needed are switched off.'])}</section>`;
    $('#ogpr', main).disabled = false;
  };
  const vatRegOf = s => !!s.vatRegistered;
  $('#oggo', main).onclick = () => { if (!$('#ogco', main).value) return; history.replaceState(null, '', `/ops-guide?co=${encodeURIComponent($('#ogco', main).value)}`); gen(); };
  $('#ogpr', main).onclick = () => window.print();
  if (pre) gen();
}
