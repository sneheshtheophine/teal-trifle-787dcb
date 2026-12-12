# v48: customer and supplier details (Receivables and Payables ledgers), shown on invoices and statements

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.

## SQL files, in order

| # | File | Status |
|---|------|--------|
| 1 | `1_receipts_payments_role.sql` | Installed. Do not run again. |
| 2 | `2_cash_bank_pin_reports.sql` | Installed. Do not run again. |
| 3 | (none) | There has never been a file 3. |
| 4 | `4_cashbook_settings.sql` | Installed. Do not run again. |
| 5 | `5_audit_trail.sql` | Installed. Do not run again. |
| 6 | `6_contra_for_receipts_login.sql` | Installed. Do not run again. |
| 7 | `7_receipts_payments_report_pin.sql` | Installed. Do not run again. |
| 8 | **`8_party_details.sql`** | **New. Run this one only.** |

If you ever have to set up a fresh Supabase project, run 1, 2, 4, 5, 6, 7, 8 in that order.

## 1. Install
1. Supabase → SQL Editor → New query. Paste **`8_party_details.sql`** and press **Run**. Expect “Success. No rows returned”.
2. Check it is installed (same SQL Editor, new query):
   ```sql
   select tgname from pg_trigger where tgrelid = 'public.docs'::regclass and tgname = 'ezb_party_check';
   -- expect 1 row: ezb_party_check
   select indexname from pg_indexes where tablename = 'docs' and indexname = 'docs_party_name_uq';
   -- expect 1 row: docs_party_name_uq
   select public.ezb_trn_ok('100234567890003') as good, public.ezb_trn_ok('12345') as bad;
   -- expect good = true, bad = false
   ```
3. Deploy the v48 ZIP to Netlify as before.
4. Open the site and hard-refresh (Ctrl+Shift+R; on a phone, close and reopen the app). The page now loads v48 files (`app.js?v=57`).

If you deploy before running the SQL the app still works and checks every field itself; step 1 adds the same checks
in the database, so nothing wrong can be saved by any route.

## 2. Customers and suppliers page (full-company login)
1. Menu → Masters → **Customers and suppliers**. Every Receivables and Payables ledger is listed; those without details show
   an amber “no details” badge and a note at the top counts them.
2. Click a customer. The dialog shows the ledger name (fixed) and the fields: legal name, trade name, country, emirate, TRN,
   address, phone, email, contact person, payment terms, credit limit, opening balance with Dr/Cr and date.
3. **TRN format check** (country United Arab Emirates):
   * Type `12345` → the hint under the box turns red: “TRN must be exactly 15 digits. This one has 5.” Save is refused with the same message.
   * Type `100A23456789000` → “TRN must contain digits only.”
   * Type `100-2345-6789-0003` → “✓ 15 digits”. It is saved as `100234567890003` (dashes and spaces removed).
   * Type `300123456700003` (15 digits, not starting with 100) → amber “Check: does not start with 100”; Save asks
     “Save this TRN anyway?”. Cancel keeps the dialog open.
4. Change the country to `India`. The emirate box disappears and the TRN box becomes **Tax number** (letters allowed, up to 20).
5. Other checks, each refused with a clear message: email `bad@`; phone `12ab`; opening balance 2000 with no date;
   opening balance date in the future; custom payment terms of 400 days; empty legal name.
6. Fill everything correctly (e.g. terms 30 days, credit limit 10,000, opening 1,500 Dr as on 01/01/2026) and Save.
   Expected toast “Customer details saved”; the row shows legal name, TRN, emirate, phone, email, contact, terms, limit and balance.
7. **Add supplier** → type a new ledger name, legal name, details → Save. The new ledger appears in the list, in Ledgers
   (group Payables) and in the supplier list on new purchase bills. Try adding the same name again → “already has details”.
8. Filter box: type part of a TRN, phone or email; the list follows. **Download CSV** saves the list.

## 3. The panel on the ledger statement
1. Reports → Customer ledgers → click the customer (or Ledgers → click its name).
   Expected: a **Customer details** panel above the statement with all the details, “Credit limit 10,000.00 (… left)”
   and “Opening balance 1,500.00 Dr as on 01/01/2026”.
2. **Edit details** opens the same dialog; change the phone and Save. The panel updates at once.
3. A Payables ledger shows **Supplier details** instead. A ledger in any other group (e.g. Rent) shows no panel.
4. Enter an old receipt dated before the opening balance date for that customer. The panel shows an amber note that
   1 entry is dated before the opening balance date.
5. Menu → Ledgers: Receivables and Payables rows have a **Details** (or **Add details**) button opening the same dialog.
   The opening balance typed in the dialog is the same figure as the Opening column in Ledgers (change one, the other follows).

## 4. Invoices and bills
1. New sales invoice → pick the customer. Expected: TRN, emirate and buyer address fill in from the details; the due date
   is the invoice date + payment terms (e.g. 01/10/2026 + 30 days = 31/10/2026). Changing the invoice date moves the due date
   (unless you typed your own due date). Under the fields: “Legal name … · TRN … · Owes us … · Terms: 30 days · Credit limit … (… left)”.
2. Make the invoice big enough to pass the credit limit and press Save (on credit). Expected:
   “This invoice takes … over its credit limit. Limit … | owed before this invoice … | after it … (… over). Save anyway?”
   Cancel keeps the invoice open; Save anyway saves it. A cash invoice (Payment: Cash) never asks.
3. Type a wrong TRN directly on an invoice (e.g. 12 digits) and Save → “Customer TRN: TRN must be exactly 15 digits…”.
   With Emirate “Outside UAE” the TRN box is not checked.
4. Print / Save as PDF the invoice. The **Bill to** box shows: legal name, “Trading as …” (if different), address, emirate,
   TRN, phone | email, Attn: contact person. Invoice details show “Payment: credit, 30 days” and the due date.
5. A purchase bill from the foreign supplier prints “Tax no. …” and the country in the Supplier box.
6. Print a receipt or payment voucher for a party with details: “Received from” shows the legal name and TRN.
7. Old invoices saved before v48 also print the legal name, address and TRN from the details where the invoice itself had none.

## 5. Statement of account
1. On the ledger panel press **Statement of account** (or open `/r/<company>/statement?name=<ledger>`).
2. Expected: company logo, address and TRN; “STATEMENT OF ACCOUNT”; the customer box (legal name, trade name, address,
   emirate, TRN, phone, email, contact); statement details (period, date, AED, payment terms, credit limit);
   “Opening balance as on 01/01/2026”, every entry with running balance, totals, and “Amount due from you AED …”
   (for a supplier: “Amount due to you”); unpaid invoices with due date and days overdue; stamp and footer.
3. Change the period (From / To / Quick pick); the statement follows. When From is after the opening date the first line reads
   “Opening balance on <From>” and includes earlier entries.
4. **Print**, **Save as PDF** (file `Statement-<ledger>-<date>.pdf`) and **Share** work as on vouchers.

## 6. Reports and other screens
1. Reports → Customer ledgers / Supplier ledgers now have **TRN** and **Credit limit** columns; a red “over” badge shows
   when the balance is above the limit.
2. POS → customer search shows the TRN from the details for that customer.
3. Activity: saving details shows a “Customer / supplier” row with the fields changed (TRN, Credit limit, Opening balance date …).
   History on the entry is not shown for details (they are not vouchers); Activity → Details shows old → new values.
4. Remove details (button in the dialog) → the ledger, its entries and its opening balance stay; the row shows “no details” again.

## 7. Limited logins cannot see the details
1. Sign in as a receipts-and-payments login: no Customers and suppliers menu; typing `/r/<company>/parties` or
   `/statement?name=…` goes back to Receipts. Its receipts print the plain party name (no TRN from the details).
2. Van login and vehicle-owner login: no Customers and suppliers menu; the addresses above go back to their home page.
3. Database check (changes nothing; the last line rolls back). Replace TEST_EMAIL with a receipts-and-payments login,
   then run again with a van login and a vehicle-owner login:
   ```sql
   begin;
   select set_config('request.jwt.claims',
     json_build_object('sub', (select id from auth.users where email = 'TEST_EMAIL'), 'role', 'authenticated')::text, true);
   set local role authenticated;
   select count(*) from docs where data->>'type' = 'party';     -- expect 0 for every limited login
   rollback;
   ```
   If a van or vehicle-owner login returns more than 0, tell Basics Tax before giving that login out; its older read rule
   needs one line added.

## 8. Check the database enforces it
Run in Supabase SQL Editor with a full-company login. It changes nothing: the last line rolls everything back.
```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email = 'FULL_LOGIN_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into docs (register_key, path, id, data) values ('COMPANY_KEY', 'data/users/c_COMPANY_KEY', 'pt_test1',
  '{"type":"party","name":"Test Party","side":"customer","legalName":"Test Party LLC","trn":"12345"}');
-- expect: ERROR  Details of Test Party: TRN must be exactly 15 digits (got "12345").
rollback;
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email = 'FULL_LOGIN_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into docs (register_key, path, id, data) values ('COMPANY_KEY', 'data/users/c_COMPANY_KEY', 'pt_test2',
  '{"type":"party","name":"Test  Party","side":"customer","legalName":"Test Party LLC","trn":"100 2345 6789 0003","country":"UAE"}')
  returning data->>'name' as name, data->>'trn' as trn;
-- expect: name = Test Party, trn = 100234567890003 (spaces tidied)
insert into docs (register_key, path, id, data) values ('COMPANY_KEY', 'data/users/c_COMPANY_KEY', 'pt_test3',
  '{"type":"party","name":"test party","side":"customer","legalName":"Copy"}');
-- expect: ERROR  duplicate key value violates unique constraint "docs_party_name_uq"
rollback;
```
Replace COMPANY_KEY with the company's key from its link (e.g. `alnajah`). If its settings row id is not `c_<key>`,
use the id shown by `select id from docs where register_key = 'COMPANY_KEY' and path = 'registry';`.

## If you ever need to switch the database checks off
```sql
drop trigger if exists ezb_party_check on public.docs;
drop index if exists public.docs_party_name_uq;
```
The details stay (nothing is lost) and the app keeps checking them. Running `8_party_details.sql` again switches the checks back on.
