# Receipts & Payments report for the "Receipts and payments only" login (Al Najah)

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.

## 1. Install
1. **Do not run** files 1, 2, 4, 5 or 6 again. They are already installed.
2. Supabase → SQL Editor → New query. Paste **`7_receipts_payments_report_pin.sql`** and press **Run**. Expect “Success. No rows returned”.
3. Deploy the site, then hard-refresh (Ctrl+Shift+R; on a phone, close and reopen the app).

Nobody gets new access from step 2: the report starts as **Not shown**.

## 2. Settings (full-company login)
1. Settings → **Cash books for the receipts and payments login**. Under the accounts there is now a
   **Receipts & Payments report** row with Not shown / Shown, no PIN / Shown, PIN needed and a PIN box.
2. Choose **Shown, PIN needed**, type a PIN (not 1234 or 1111), Save, confirm. Expected toast: “Receipts & Payments: Shown, PIN needed (new PIN saved)”.

## 3. Receipts-and-payments login
1. Menu → **Cash books (PIN)**. The first row is **Receipts & Payments** with “PIN needed”.
2. Open it, enter the PIN. Expected: receipts on the left, payments on the right, for every account shown in Settings,
   an account table with opening / receipts / payments / closing, and the totals of both sides equal.
3. Pick **Cash Office (Main Cash)** in the Account list (or click its row). Only that account's receipts, payments and balance show.
4. Press **Lock**. The PIN is asked again. 5 wrong PINs lock the report.

## 4. Which accounts it covers
1. In Settings set one account to **Not shown**. Refresh the report: that account is gone.
2. Set the report to **Shown, no PIN**. Refresh: it opens without a PIN, and accounts that need their own PIN
   are left out (a note says how many). Accounts shown with no PIN are still in it.
