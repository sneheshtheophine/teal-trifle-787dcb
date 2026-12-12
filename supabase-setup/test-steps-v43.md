# v43: login link, roles in the logins list, PIN-protected cash and bank reports (Al Najah only)

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.

## 1. Install
1. Supabase → SQL Editor → New query. Paste `2_cash_bank_pin_reports.sql` and press **Run**. It should finish with no error.
   (Step 1 of the earlier file, `1_receipts_payments_role.sql`, is already installed. Do not run it again.)
2. Deploy this ZIP to Netlify as before.
3. Open https://ezybill4u.netlify.app and hard-refresh (Ctrl+Shift+R; on a phone, close and reopen the app). The page now loads v43 files.

## 2. Login link and roles (as the firm manager)
1. All companies → press the **logins** button for Al Najah Pipeline Installation LLC.
2. At the top: **Login link for this company** shows `https://ezybill4u.netlify.app/r/alnajah`.
3. Press **Copy link**. Expected: “Link copied”. Paste it into a note to check.
4. The note under it says each person signs in with their own email and password.
5. The logins list has a **Role** column: entryalnajah@gmail.com shows “Receipts and payments only”, other logins show “Full company” (or “Van … driver only” / “… only” for vehicle logins).

## 3. The link opens the company after sign-in
Use a private (incognito) window for each test.
1. Paste the link. Expected: the sign-in page says “Your company opens straight after.” The address still ends in `/r/alnajah`.
2. Sign in as entryalnajah@gmail.com. Expected: Al Najah → Receipts opens directly.
3. New private window: paste the link and sign in as a login of a **different** company (not Al Najah).
   Expected: “This login can’t open that company”. No company name, figures or entries of Al Najah appear.
   Press **Sign out and use another login**: the sign-in page opens, and signing in as an Al Najah login opens Al Najah.
4. Signed in as that other-company login, open **switch company** (or Ctrl K). Expected: Al Najah is not in the list.

## 4. Set PINs (as the firm manager)
1. Open Al Najah → menu **Company → Cash and bank PIN links** (or the **Cash and bank report links (PIN)** button in the logins dialog).
2. Expected: one row per cash or bank account (for Al Najah: ADCB Bank, Cash Office (Main Cash), Sweatha Petty Cash).
3. **Set PIN** on ADCB Bank. Try `1234`. Expected: “That PIN is too easy to guess.” Enter a different 4-digit PIN twice and press **Save PIN**.
4. Expected: “PIN saved” with the link `https://ezybill4u.netlify.app/p/…` and **Copy link**. Copy it.
5. Set a **different** PIN on Cash Office (Main Cash) and copy that link too.

## 4b. PIN links are for Al Najah only
1. Open any other company (for example Zigma). Expected: no **Cash and bank PIN links** in the menu, and no PIN button in its logins dialog. Its login link and role column still show as normal.
2. The database refuses it too: typing `/r/<other company>/report-links` in the address bar shows “PIN report links are switched on for Al Najah Pipeline Installation LLC only.”
3. To add another company later: add its short name in `ezb_pin_allowed` in `2_cash_bank_pin_reports.sql` and run the file again, and add it to `PIN_COMPANIES` in `assets/pinreport.js`.

## 5. Open a report with the PIN (private window, not signed in)
1. Paste the ADCB Bank link. Expected: a PIN box only. Nothing about the company shows yet.
2. Enter a wrong PIN. Expected: “Wrong PIN. 4 tries left before the link locks.”
3. Enter the right PIN. Expected: the **ADCB Bank** statement: opening balance, money in, money out, closing balance and each entry with a running balance. No menu, no other accounts, no editing.
4. Change the dates (Quick pick → Last month, then This year). The opening balance and totals change to match.
5. Press **Print**: a clean one-account statement.
6. Enter the **Cash Office** PIN on the ADCB link. Expected: “Wrong PIN”. Each link opens only its own account with its own PIN.
7. Close the tab and paste the ADCB link again. Expected: it opens without the PIN (access lasts 12 hours on that device). Press **Lock**: the PIN is asked again.

## 6. Lock-out and changing a PIN
1. On the Sweatha Petty Cash link (set a PIN for it first), enter 5 wrong PINs. Expected: “Too many wrong PINs. This link is locked until …” (15 minutes). Even the right PIN is refused until then.
2. Manager: the PIN links page shows a red “Locked until …” badge. Press **Unlock / change PIN** to unlock it with a new PIN.
3. Open the ADCB report in one window. In the manager window press **Change PIN** on ADCB Bank and save a new PIN.
   In the report window press **Refresh**. Expected: “Your access has ended. Enter the PIN again.” The old PIN no longer works; the new one does. The link stays the same.
4. **Remove** a link. Expected: the link now says “This report link is not valid.”

## 7. Check the database enforces it
Run in Supabase SQL Editor. It changes nothing.

```sql
begin;
set local role anon;
select * from report_pins;                         -- expect: permission denied
rollback;
```
```sql
begin;
set local role anon;
select public.ezb_cash_movements('alnajah');       -- expect: permission denied (internal function)
rollback;
```
```sql
begin;
set local role anon;
select public.ezb_pin_links('alnajah');            -- expect: permission denied (staff only)
rollback;
```

## 8. Check normal logins still work
Sign in as a full-access login and as Basics Tax staff. Everything opens as before.

## Good practice
- Send the link and the PIN separately (link on WhatsApp, PIN by phone).
- Change a PIN when someone should no longer see the account. Remove the link when it is no longer needed.

## v46: cash books for the receipts and payments login, chosen in Settings
(Replaces the PIN links page and the shared /p/ links from v43–v45.)
1. Supabase → SQL Editor → New query: paste `4_cashbook_settings.sql` and Run. Expect “Success”.
2. Deploy the v46 ZIP to the teal-trifle-787dcb site, then Ctrl+Shift+R.
3. Sign in with a full-company login (or as Basics Tax staff) → Al Najah → Settings. At the bottom: **Cash books for the receipts and payments login**.
   The PINs set earlier are kept, so all three accounts start as “Shown, PIN needed”.
4. Set ADCB Bank to **Shown, no PIN** → Save. Set Sweatha Petty Cash to **Not shown** → Save. Leave Cash Office on **Shown, PIN needed** (type a new PIN to change it).
5. Sign in as rvpvnajah@gmail.com (private window) → menu **Cash books (PIN)**.
   Expected: ADCB Bank “No PIN” (opens straight away), Cash Office “PIN needed”, Sweatha not listed.
6. Cash Office: wrong PIN → “Wrong PIN. 4 tries left”. Right PIN → its cash book. **Lock** or **Sign out** closes it.
7. Full-company login: no PIN anywhere; cash and bank accounts are in Reports → Ledger statement as before.
8. Any old /p/… link now says “This link no longer works”.
