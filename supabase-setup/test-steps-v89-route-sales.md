# Basix v89: van sales returns, credit limit block, overdue report, cash closing (includes v60 to v88)

No SQL is needed.

## 1. Van / POS sales returns
POS → **↩ Sales return** (turns red) → add the items the customer gives back → choose Cash (refund) or Credit (taken off the customer's balance) → **Return …** → confirm.
- Saved as the same receipt series with minus quantities and amounts; prints as **SALES RETURN** (VAT companies: **TAX CREDIT NOTE**).
- The items go back into the van stock; sales and VAT go down when the office posts the day; credit returns reduce the customer's ledger.
- The van sales report shows **Sales returns** (count and amount).

## 2. Credit limit block
Reports → **Overdue and credit control** → tick **Block credit sales that take a customer over its credit limit**.
- Invoices (and office POS credit sales) over the limit are refused for company logins. Basics Tax staff can still save with a confirmation; the override is recorded on the invoice.
- Not ticked: Basix only warns (as before).
- Set each customer's credit limit and payment terms in their customer details.
- Van logins cannot see customer balances, so the block applies when the office posts the van's credit sales; check the overdue report daily.

## 3. Overdue and credit control (Reports)
Totals and per customer: **Not due · 1–30 · 31–60 · 61–90 · Over 90 days**, total owed, credit limit (red when over, with "over by"), oldest days late, phone, and **Invoices** to see each open invoice (date, due date, days late, paid, owed). Show: overdue only / all who owe / over their limit. As-at date. ⬇ Excel and print.

## 4. Cash closing (Accounts)
Choose the cash account and date → type the count for each note and coin (1000 … 25 fils) → **Cash counted**, **Cash book balance** and **Cash short / excess** update as you type → note the reason for any difference → **Save cash closing**. Previous closings are listed; click one to open it. Print for signature.

## Test steps
1. POS: sell 10 bags cash, then a return of 2 bags cash → van report: sold 8, returns 1 (amount of 2 bags); cash = 8 bags.
2. Customer with credit limit 1,000 and 900 owed → new credit invoice 200 → refused with the block on; warns with it off.
3. Overdue report: an invoice 40 days past due shows under 31–60.
4. Cash closing: count notes; the difference matches the cash book; save with a note.
