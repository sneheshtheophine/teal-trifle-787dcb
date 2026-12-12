# v47: audit trail (who entered / who changed, change log, Activity screen) and Save as PDF / Share on vouchers

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.

## 1. Install, in this order
1. **Do not run** `1_receipts_payments_role.sql`, `2_cash_bank_pin_reports.sql` or `4_cashbook_settings.sql` again. They are already installed.
2. Supabase → SQL Editor → New query. Paste **`5_audit_trail.sql`** and press **Run**. Expect “Success. No rows returned”.
3. Check it is installed (same SQL Editor, new query):
   ```sql
   select tgname from pg_trigger where tgrelid = 'public.docs'::regclass and tgname like 'ezb_audit%' order by 1;
   -- expect 2 rows: ezb_audit_log, ezb_audit_stamp
   select count(*) from public.doc_changes;
   -- expect 0 (the log starts empty and fills from now on)
   ```
4. Deploy the v47 ZIP to Netlify as before.
5. Open the site and hard-refresh (Ctrl+Shift+R; on a phone, close and reopen the app). The page now loads v47 files.

If you deploy the ZIP before running the SQL, the app still works: the Activity screen and History say
“The audit trail is not switched on yet” until step 2 is done.

## 2. Who entered / who changed (full-company login)
1. Open any company → Receipts → New receipt. Enter it and Save.
2. Open it again. Under the title: “Entered by **your email** on <date time>”.
3. Change the amount and Save. Open it again: “Entered by … | Last changed by **your email** on <date time>”.
4. Sign in as a different full-company login, change the description and Save. The line now shows the other email as “Last changed by”;
   “Entered by” still shows the first login.

## 3. History of one entry
1. On that receipt press **History**. Expected, newest first:
   * Changed by the second login: Description, old value (struck through) → new value.
   * Changed by you: Amount, old → new.
   * Entered by you: “New entry”.
2. Open an entry saved **before** v47 and press History. Expected: “No changes recorded since the audit trail was switched on”
   and, under **Earlier saves**, the dates and logins of its last saves from before.

## 4. Activity screen
1. Menu → Company → **Activity**. Expected: the last 30 days of changes, newest first: when, login, what (Entered / Changed / Deleted / Restored / Removed),
   the entry (click to open it), party, amount and the fields changed.
2. Filter by **Login** (type part of an email), **Entry** (e.g. Receipts) and **What** (e.g. Deleted). The list follows each filter.
3. Delete a test entry, then reload Activity. Expected: a red “Deleted” row with your email.
4. Press **Details** on a Changed row: each field's old → new value. **Download CSV** saves the list; **Print** prints it.
5. Change something in **Settings** and Save. Activity shows a “Settings” row with the fields changed (logos and stamps show as “long value”).

## 5. Limited logins cannot see the log
1. Sign in as a receipts-and-payments login (e.g. rvpvnajah@gmail.com). Expected: no Activity in the menu, no History button.
   Typing `/r/alnajah/activity` goes back to Receipts. Its own new receipts still show “Entered by” with its email.
2. Same for a van login and a vehicle-owner login: no Activity, no History.

## 6. Check the database enforces it
Run in Supabase SQL Editor. Replace TEST_EMAIL with a receipts-and-payments or van login's email. It changes nothing: the last line rolls everything back.
```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email = 'TEST_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;
select count(*) from doc_changes;                                                   -- expect 0 (cannot read the log)
insert into doc_changes (register_key, path, doc_id, action) values ('alnajah', 'x', 'x', 'created');   -- expect: permission denied
rollback;
```
```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email = 'FULL_LOGIN_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;
select count(*) from doc_changes;                                                   -- expect the rows of that login's companies
update doc_changes set user_email = 'someone@else' ;                                -- expect: permission denied
delete from doc_changes;                                                            -- expect: permission denied
rollback;
```

## 7. Save as PDF and Share
1. Open a saved receipt, payment, journal, contra, sales invoice, purchase bill or quotation. The top row has **Save as PDF** and **Share**
   (also on its Print page).
2. **Save as PDF**: after “Making PDF…”, a file such as `Receipt-voucher-RV-0012.pdf` downloads. It looks like the printout: logo, A4, stamp.
3. **Share** on a phone (Android Chrome or iPhone Safari): the share sheet opens with the PDF attached. Pick WhatsApp or Mail and check the PDF arrives.
   If the phone asks for one more tap, a box says “The PDF … is ready” with a **Share** button.
4. **Share** on a PC browser that cannot share files: the PDF downloads instead, with a note to attach it.
5. As a receipts-and-payments login: open one of its receipts → Save as PDF and Share work the same.

## If you ever need to switch the audit trail off
```sql
drop trigger if exists ezb_audit_log on public.docs;
drop trigger if exists ezb_audit_stamp on public.docs;
```
The log table stays (nothing is lost). Running `5_audit_trail.sql` again switches it back on.
