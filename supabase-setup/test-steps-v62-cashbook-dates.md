# Basix v62: voucher buttons on Cash and bank, newest first, DD/MM/YYYY dates (includes v60 and v61)

No SQL is needed.

## What changed
1. **Reports → Cash and bank (Receipts & Payments)**: choose one account, for example Shibu Petty Cash. Buttons **+ Receipt**, **+ Payment** and **+ Contra** open the entry with that account filled in. After Save you come back to the same account page.
2. **Newest first**: the closing balance is at the top, then entries from the latest date down to the earliest, and the opening balance at the bottom. The **Order** button switches to oldest first; the choice is remembered on that device.
3. **Clicking an entry** on this page and saving it also returns to the page.
4. **Every date field shows DD/MM/YYYY**, whatever language the phone or computer uses (reports, entry forms, filters). Type 05102026 or 5/10/26, or press 📅 to pick from the calendar. An impossible date (31/02/2026) turns red and is not used.

## Test steps
1. Reports → Cash and bank → choose Shibu Petty Cash. Check the closing balance is the first line and the dates go down from the latest.
2. Press **Order** → oldest first, opening balance on top. Press again to go back.
3. Press **+ Payment** → "Paid from" shows Shibu Petty Cash → enter a test payment → Save → you are back on Shibu Petty Cash and the closing balance has dropped.
4. Repeat with **+ Receipt** and **+ Contra**.
5. Click any entry in the list → change the narration → Save → back on the same page.
6. Dates: on a computer set to English (US) and on a phone, check the From/To boxes and the date in a new sale show DD/MM/YYYY. Type 31/12/2026, press Tab, and check the report period changes. Press 📅 and pick a date.
7. Type 31/02/2026 → the box turns red and the old date stays.
8. Delete the test entries.
9. Phones: remove the home-screen icon and add it again (app version changed).
