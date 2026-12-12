# v49: labour timesheets with supervisor logins, and the Odoo connector

This folder is blocked from the website by `_redirects`, so it is safe to deploy with the site.

## SQL files, in order
| # | File | Status |
|---|------|--------|
| 1, 2, 4, 5, 6, 7 | earlier files | Installed. Do not run again. (There is no file 3.) |
| 8 | `8_party_details.sql` | Run it first if v48 was not installed yet. |
| 9 | **`9_timesheets_supervisors.sql`** | **New. Run.** |
| 10 | **`10_odoo_schedule.sql`** | **New. Run last, after the Edge Function (step 3).** |

Fresh project: 1, 2, 4, 5, 6, 7, 8, 9, 10.

## 1. Database
1. Supabase → SQL Editor → New query → paste **`9_timesheets_supervisors.sql`** → Run. Expect “Success. No rows returned”.
2. Check (new query):
   ```sql
   select policyname from pg_policies where tablename = 'docs' and policyname like 'docs_sup%' order by 1;
   -- expect 3 rows: docs_sup_insert, docs_sup_read, docs_sup_update
   select tgname from pg_trigger where tgrelid = 'public.docs'::regclass and tgname = 'ezb_timesheet_check';   -- expect 1 row
   select count(*) from public.odoo_links;   -- expect 0
   ```

## 2. Deploy the site
Deploy the v49 ZIP to Netlify, open the site and hard-refresh (Ctrl+Shift+R; phones: close and reopen the app). It loads `app.js?v=58`.

## 3. The Odoo connector (Edge Function)
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**. Name it exactly **`odoo-sync`**.
2. Replace the sample code with the whole of `supabase-setup/functions/odoo-sync/index.ts` and press **Deploy**.
3. Edge Functions → **Secrets** → add `ODOO_CRON_SECRET` = a long random text (e.g. 40 letters and digits). Keep it for step 5.
   (SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are already provided by Supabase.)

## 4. Odoo side (the customer's Odoo Online)
1. The external API needs the **Odoo Online Custom plan**. On the Standard plan the connector is refused with an “external API” message.
2. Apps installed: **Project**, **Timesheets** and **Employees**. Projects that will get hours must have **Timesheets** switched on (Project → Settings).
3. Make a user for Basix (or use the admin) with rights on Projects, Timesheets and Employees.
   Logged in as that user: avatar → **My Profile / Preferences → Account Security → New API Key** → name it “Basix” → copy the key.
4. Note the database name: for `https://acme-contracting.odoo.com` it is usually `acme-contracting` (Odoo: Settings → Activate developer mode shows it; or ask Odoo support).

## 5. Connect and schedule
1. In Basix, open the company → Settings → tick **Labour timesheets (supervisors, Odoo)** → Save settings. The menu gets a **Timesheets** section.
2. Timesheets → **Timesheet settings**:
   * Working rules: normal hours (8), weekly rest day, night overtime window (22:00–04:00) → **Save rules**.
   * Odoo connection: address `https://<name>.odoo.com`, database, login email, API key → **Save connection** → **Sync now**.
   Expected: “Odoo sync finished” and a line such as “Projects new 12 · Employees new 65 · Timesheet lines sent 0”.
   A wrong key shows “Odoo refused the login…”; the Standard plan shows the external API message.
3. Timesheets → **Projects** and **Labourers**: the Odoo projects and employees are listed with “From: Odoo”.
4. SQL Editor: open `10_odoo_schedule.sql`, replace `PUT-YOUR-CRON-SECRET-HERE` with the secret from step 3.3, Run.
   Expect the last query to show `basix-odoo-sync | */30 * * * * | true`. From now on the sync runs every 30 minutes.

## 6. Give the 8 supervisor logins (firm owner)
1. Supabase → Authentication → Users → Add user → email + password, tick Auto Confirm User. Repeat for all 8.
2. Basix → All companies → **Logins** for the company → type the email → choose **Supervisor: timesheets of own team only** → Give access.
   The login shows an amber “Supervisor: own team’s timesheets” badge.
3. Timesheets → **Labourers**: tick the labourers of one team → “Assign ticked to…” the supervisor → **Assign**. Repeat for the 8 teams.
   The amber note “… labourer(s) have no supervisor” disappears when all 65 are assigned. A labourer's own normal hours can be set by clicking him.

## 7. Supervisor test (private window, a supervisor login)
1. Sign in. It opens **Daily timesheet** straight away. The menu has only Daily timesheet and Monthly summary.
   Typing `/r/<company>/sales`, `/settings` or `/labour` goes back to the timesheet.
2. Only that supervisor's labourers are listed.
3. Choose **Project for the team**, In 07:00, Out 17:00, Break 60 → **Fill empty rows: present**. Each row: Normal 8, OT 125% 1.
4. One labourer Out 23:30 → Normal 8, OT 125% 6, OT 150% 1.5 (night hours after 22:00).
5. One labourer **Absent**: hours clear and the row greys. Footer counts present / absent / not entered and totals the hours.
6. **Save timesheet** → “Timesheet saved (n rows)”. Reload: the sheet comes back as saved.
7. Open the rest day (e.g. a Sunday) → a note says hours count as 150%; filling gives OT 150% 9, Normal 0.
8. Next day → **Copy previous day** fills project and times from the last sheet; change and save.
9. Monthly summary shows only that supervisor's team.

## 8. Office test (full-company login)
1. Timesheets → **Day overview**: one row per supervisor with team size, entered (amber “missing” when not complete), present,
   absent, sick/leave, overtime and Waiting / Approved.
2. Click a supervisor → the same sheet; correct anything → **Save and approve the day** (asks if some labourers have no status).
3. As the supervisor, reopen that day: all fields are greyed with an **Approved** badge and cannot be saved.
   **Undo approval** (office) opens it again.
4. After the next sync (or Sync now) approved rows show **Odoo ✓**. In Odoo → Timesheets the lines appear per employee, project and date,
   with hours = normal + overtime and a description “Basix: Normal 8h, OT 1h @125%”.
   A row whose labourer or project did not come from Odoo shows a red **Odoo** badge (hover for the reason) and stays in Basix only.
5. Change an approved row (office) → next sync updates the same Odoo line; set it to Absent → the Odoo line is removed.
6. Timesheets → **Monthly register**: summary per labourer (present, absent, sick, annual leave, unpaid, public holidays, rest days,
   not entered, normal, OT 125%, OT 150%, total), hours per project, and the daily register (P / A / S / L … and hours per day).
   Filter by supervisor; Summary CSV and Daily register CSV; Print fits A4 landscape best.

## 9. Check the database enforces it
Replace SUP_EMAIL with a supervisor login, COMPANY_KEY with the company key. Nothing is changed: each block rolls back.
```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = 'SUP_EMAIL'), 'role', 'authenticated')::text, true);
set local role authenticated;
select data->>'type' as type, count(*) from docs group by 1 order by 1;
-- expect only: labourer (its own team), project, timesheet (its own team). No sales, receipts, settings or other teams.
select count(*) from docs where data->>'type' = 'labourer' and lower(data->>'supervisor') <> 'SUP_EMAIL';   -- expect 0
select count(*) from odoo_links;                                    -- expect: permission denied
update docs set data = data || '{"supervisor":"SUP_EMAIL"}' where data->>'type' = 'labourer';   -- expect UPDATE 0
update docs set data = data || '{"approved":true}' where data->>'type' = 'timesheet';           -- expect: violates row-level security
delete from docs where data->>'type' = 'timesheet';                                              -- expect DELETE 0
rollback;
```
Run the first three lines with a receipts-and-payments, van or vehicle-owner login: `select count(*) from docs where data->>'type' in ('labourer','timesheet')` must be 0.

## If you ever need to stop it
* Stop the schedule: `select cron.unschedule('basix-odoo-sync');`
* Disconnect one company: Timesheet settings → untick “Sync every 30 minutes” → Save connection.
* Supervisors: remove the login in All companies → Logins. Their saved timesheets stay.
