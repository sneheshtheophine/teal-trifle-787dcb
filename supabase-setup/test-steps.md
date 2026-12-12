# Receipts and payments only (enter and view): setup and test steps

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.
Do not give alnajahpipes@gmail.com access until these tests pass.

## 1. Install
1. Supabase → SQL Editor → New query. Paste `1_receipts_payments_role.sql` and press Run. It should finish with no error.
2. Deploy this ZIP to Netlify as before. Open https://ezybill4u.netlify.app and hard-refresh (Ctrl+Shift+R; on a phone, close and reopen the app).
   The page now loads v42 files.

## 2. Check the logins dialog (as the firm manager)
1. Supabase → Authentication → Users → Add user → Create new user. Use a throwaway test email (not alnajahpipes@gmail.com), set a password, tick Auto Confirm User.
2. In Basix: All companies → Logins for Al Najah Pipeline Installation LLC.
3. The dialog has an access menu starting on “Choose access…”. Existing logins show a “Full company” badge.
4. Type the test email and press Give access without choosing access. Expected: “Choose what this login can do before giving access.” Nothing is granted.
5. Choose “Receipts and payments only (enter and view)”, press Give access, then Give access in the confirm box.
   Expected: the login appears with an amber “Receipts and payments only” badge.

## 3. Check the app as the test login (private window)
1. Sign in as the test login. Expected: it opens Al Najah → Receipts. The menu shows only Receipts, Payments, and New receipt / New payment.
2. Type `/r/alnajah/sales`, then `/r/alnajah/settings`, then `/r/alnajah/reports/daybook` in the address bar. Each one goes back to Receipts.
3. New receipt: enter a party and an amount, attach a photo, and press Save. Expected: it saves and appears in the list with a “Review” badge.
4. Open that receipt. Expected: a “View only” note, no Save or Delete buttons, all fields greyed out. The attachment still opens.
5. Do the same for a new payment.

## 4. Check the database enforces it (not just the screens)
Run in Supabase SQL Editor. Replace TEST_EMAIL with the test login's email. It changes nothing: the last line rolls everything back.

```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email = 'TEST_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;

select count(*) as companies_visible from registers;                                       -- expect 1
select data->>'type' as type, count(*) from docs group by 1;                               -- only receipt / payment
select count(*) as settings_rows from docs where path = 'registry';                        -- expect 0
update docs set data = data || '{"total":1}' where register_key = 'alnajah';               -- expect UPDATE 0
delete from docs where register_key = 'alnajah';                                           -- expect DELETE 0
insert into docs (register_key, path, id, data)
  values ('alnajah', 'data/users/' || cid_of('alnajah'), 'test_sales', '{"type":"sales"}'); -- expect: violates row-level security
rollback;
```

## 5. Check a normal login still works
Sign in as an existing full-access login (or as Basics Tax staff). Al Najah shows every page and entry as before.

## 6. Finish
1. Logins dialog → Remove the test login. In Supabase Authentication you can delete the test user too.
2. When you are satisfied, create the alnajahpipes@gmail.com user in Supabase (step 2.1) and give it “Receipts and payments only (enter and view)”.

## Changing or removing access later
- Upgrade to full access: Give access again with “Office: full company” (it now changes the existing login's role).
- Remove: Logins → Remove.
