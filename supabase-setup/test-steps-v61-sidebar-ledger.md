# Basix v61: sidebar, ledger buttons, Settle, stay in the ledger (includes v60 "+ Add new")

No SQL is needed.

## 1. Sidebar
Main company menu (other logins such as receipts-only, supervisors, vans and vehicle owners keep their own short menus):
- **Dashboard:** Overview, Approvals (when used)
- **Sales:** Quotations, Invoices, POS, Receipts, Customers, Customer ledgers
- **Purchases:** Bills, Payments, Suppliers, Supplier ledgers
- **Accounts:** Journals, Contra, Cash and bank, Ledgers, Cost centres*, Number plate ownerships*
- **Stock:** Items and stock, Stock summary, Production / Wastage / Store register / Daily stock*, Van load sheet / Van sales / Vehicles*
- **HR*:** Day overview, Monthly register, Salary and overtime, Employees, Supervisors, Site projects, Project report, Timesheet settings
- **Reports:** Day Book, Trial Balance, Profit & Loss, Balance Sheet, VAT 201*, VAT details, Statements (any ledger), Cost centre report*
- **Admin:** Documents, Activity log, Settings, Backups, Import, Export to Tally
- **Firm** (firm admins only): All companies and logins, Document controller

\* shown only when that feature is switched on for the company.

Not in this build because these entry types do not exist yet: Sales orders, Delivery notes, Purchase orders, Goods received notes, Stock adjustments, Ageing report.

## 2. Ledger buttons (Reports → Statements, or click any name in a report)
| Ledger group | Buttons |
|---|---|
| Customer (Receivables) | + Invoice, + Receipt, + Credit note (journal), **Settle** |
| Supplier (Payables) | + Bill, + Payment, + Debit note (journal), **Settle** |
| Cash and bank / credit cards | + Receipt, + Payment, + Contra |
| Any other ledger | + Journal |

Each button opens the entry with the party, bank or ledger filled in.

## 3. Settle
Settle opens a new receipt (customer) or payment (supplier) with **every open invoice or bill ticked** and the amount set to their total. Untick what was not paid; tick boxes also work in any receipt or payment.

## 4. Stay in the ledger after Save
An entry opened from a ledger (with a button, or by clicking one of its vouchers) goes back to the same ledger after Save, with the new balance. "Save and new" keeps the same ledger and party.

## Test steps (test company first)
1. Open the menu: check the groups above, and that receipts-only and supervisor logins still see only their short menus.
2. Customers / Suppliers links open the list filtered to that side.
3. Open a customer ledger → **+ Invoice** → the customer is filled in → Save → you are back on the ledger and the invoice shows with the new balance.
4. Same ledger → **Settle** → all open invoices are ticked, the amount is their total → untick one → enter the bank → Save → back on the ledger; the invoice you unticked stays open.
5. Same ledger → **+ Receipt** → tick one invoice in the table → the amount fills in → Save → back on the ledger.
6. Same ledger → **+ Credit note** → a journal opens with the customer on the first line → enter the credit and the other side → Save → back on the ledger.
7. Supplier ledger → repeat 3–6 with + Bill, Settle, + Payment, + Debit note.
8. Bank ledger → **+ Receipt**, **+ Payment** and **+ Contra** open with the bank filled in → Save returns to the bank ledger.
9. In a ledger, click an existing voucher → change the narration → Save → back on the ledger.
10. Open an entry from the normal menu (not a ledger) → Save → it returns to the list as before.
11. "+ Add new" checks from test-steps-v60-add-new.md.
12. On phones, remove the home-screen icon and add it again so the new version loads.
