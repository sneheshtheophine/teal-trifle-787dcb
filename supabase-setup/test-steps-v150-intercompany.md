# v150 Intercompany manpower billing (ARMS only)

Feature switch: `icb` (off for every company unless ticked). Switched on for **armsjobs** (ARMS JOBS GROUP, main company).

1. Create each visa company on the master register (New company), open it once.
2. ARMS JOBS GROUP → Sales → Intercompany billing → Setup: name (as on visa), Basix company, TRN, service charge (% / per employee / per paid day), income ledger, VAT 5%.
3. Employees by visa company: set each employee (bulk tick + apply), or HR employee master → Visa sponsor.
4. Monthly billing: choose month → check figures (same as Salary and overtime + service charge) → Generate invoices.
   - Invoice posts in the visa company (customer = ARMS JOBS GROUP), number from its own invoice series.
   - Matching purchase bill posts here (supplier = visa company, ledger Manpower supply cost).
5. Change a timesheet → row shows "timesheet changed, generate again" → Generate updates both entries (same number).
6. Print invoice + annexure. Check Activity log in both companies.
The login generating must have access to all the companies (group login / firm).

## v151 Expenses recharged (visa renewal etc.)
1. In a visa company (after Setup has linked it): new purchase bill or payment → tick "Recharge this expense to <main company>" → description, employees, amount (blank = before VAT), VAT 5% or No VAT (paid on their behalf).
2. Main company → Intercompany billing → month: "Expenses to recharge" lists them; untick to leave one for later.
3. Generate: expense lines added to the invoice + "Annexure: expenses recharged"; the expense shows "Billed on <invoice no.>".
