# Basix v105: Projects workflow (estimation → quotation → LPO → tax invoice), for Burj Lewa Steel Works

No SQL is needed. The feature is **off for every company** until the firm ticks it.

## Switch it on for Burj Lewa only
Master access → company **Burj Lewa Steel Works** → Special features → tick **Projects: estimation → quotation → LPO → invoice** → Save access.
Sales → **Estimations** then appears for that company only.

## The flow
1. **Enquiry → + New estimation**: customer, project / hotel, enquiry date and ref., site / rooms, scope of work.
   Costing lines: item, qty, unit, **material / labour / other per unit**, **margin %** (or type a fixed selling rate), overheads % on cost, discount.
   Live totals: total cost, selling (before VAT), VAT, quotation total, **profit and margin %**. Save → EST-0001.
2. **➜ Make quotation**: a normal quotation with the selling lines only (no costs), project as subject; check it and send to the customer.
3. **📄 LPO received**: LPO no., date, amount (warns if different from the quotation), LPO copy (PDF/photo). The LPO no. is added to the quotation.
4. **➜ Make tax invoice**: all lines in full, or a **stage** (advance / progress) as a percentage of the job; invoices print the **LPO no. and date, quotation no. and project**. The estimation tracks the % invoiced until 100%.
5. Stages on the list: Enquiry, Estimated, Quoted, LPO received, Part invoiced, Invoiced, Lost; open jobs and value at the top.

## Also changed for all companies
- New quotations start with an empty Terms box (the Basix software terms only come in when a company saved them as standard, or with **Load standard terms**).
- Invoices and quotations print **LPO no., quotation no. and project** when an entry has them.
