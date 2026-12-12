# Basix v66: Monthly bills (includes v60 to v65)

No SQL is needed. Monthly bill settings are stored in the customer's details; the bills are normal sales invoices.

## Set up a customer
- **New customer ledger** (Accounts → Ledgers → Add ledger, group Receivables): after Add ledger you are asked "Does … have a monthly bill?". Yes opens the customer details with Monthly bill ticked.
- **Any customer**: open its details (Sales → Customers, or Customer details on the ledger) → **Monthly bill** box:
  - Bill date: **1st**, **15th** or **last day of the month**
  - Amount per month (before VAT), VAT 5% / 0% / exempt (VAT-registered companies only)
  - Description on the bill (default "Monthly fee"), income account (optional), first month (optional)

## Make the bills: Sales → Monthly bills
1. Choose the month. Every monthly customer is listed with its bill date for that month, amount, VAT and total.
2. Tick who to bill (all are ticked) → **Create selected bills**. Each becomes a sales invoice with the next number, dated the 1st / 15th / last day, item "Monthly fee – November 2026", with the customer's TRN, address and payment terms.
3. **Download PDFs of created bills** saves one PDF per invoice (allow multiple downloads in the browser if asked). Each row also has its own **PDF** button.
4. A customer gets only one monthly bill per month; running it again only offers the ones not yet made.

## Test steps
1. Set Monthly bill on two test customers (one 15th, one last day), amounts 1,000 and 500.
2. Sales → Monthly bills → this month → both show with the right dates (for February, last day = 28 or 29).
3. Create selected bills → both show "created" with their invoice numbers; check the invoices in Sales and the customer ledgers.
4. Download PDFs → two separate PDF files.
5. Press Create again → nothing new is created.
6. Untick Monthly bill on a customer → it no longer appears.
7. Delete the test invoices.
