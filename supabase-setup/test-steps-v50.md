# v50: timesheets go to Odoo as soon as they are saved

Before v50 a timesheet went to Odoo only after the office approved the day. Now every save by a supervisor (or the office)
is sent to Odoo within seconds. The 30-minute schedule stays as a safety net (it also brings new Odoo projects and employees).
Office approval still locks the day for the supervisor.

## SQL files, in order
| # | File | Status on the live project (checked 1 Nov 2026) |
|---|------|------|
| 1, 2, 4, 5, 6, 7, 8, 9 | earlier files | Installed. (There is no file 3.) |
| 10 | `10_odoo_schedule.sql` | Not yet. Run after the first successful Sync now, with your ODOO_CRON_SECRET. |
| 11 | **`11_odoo_send_on_save.sql`** | Installed on 1 Nov 2026. Fresh project: run after 9. |

Edge Function `odoo-sync`: version 3 (send on save) is deployed. The code is `supabase-setup/functions/odoo-sync/index.ts`.

## What changed
* `odoo_ts_map` keeps which Odoo timesheet line belongs to which Basix row (browsers cannot read it). A supervisor saving the
  same day again updates the same Odoo line; it never makes a second one.
* Only one sync runs per company at a time; saves made during a run are picked up by a second pass.
* Supervisors may start the push of their company's timesheets (they still cannot see the Odoo connection or key).
* Badges on the daily sheet: green **Odoo ✓** (in Odoo), red **Odoo ✗** (hover for the reason, e.g. the labourer or project
  did not come from Odoo). The Day overview shows "n not in Odoo" per supervisor.
* Unticking "Sync every 30 minutes" in Timesheet settings also pauses sending on save.

## Test
1. Deploy the v50 ZIP to **both** Netlify sites (ezybill4u and teal-trifle-787dcb); hard-refresh (app loads `app.js?v=59`).
2. With Odoo connected (Timesheet settings → Save connection → Sync now), sign in as a supervisor, fill a day, **Save timesheet**.
   Expected within a few seconds: toast “Sent to Odoo (n lines)”, rows show **Odoo ✓**; in Odoo → Timesheets the lines are there.
3. Change one labourer's Out time and save again → toast “Sent to Odoo (1 line)”; in Odoo the same line shows the new hours (no duplicate).
4. Mark that labourer Absent and save → the Odoo line is removed.
5. A labourer added by hand in Basix (not from Odoo) → red **Odoo ✗** “not linked to an Odoo employee”; the row stays in Basix.
6. Without an Odoo connection, saving works as before and shows no Odoo message.

# v51: Supervisors page (Timesheets → Supervisors, next to Labourers)
No SQL needed. Deploy to both Netlify sites; the app loads `app.js?v=60`.
1. Timesheets → **Supervisors**: one row per supervisor login (and a red “no login” badge for an email that has labourers but no login),
   with name, phone, number of labourers, today's state (Not entered / n of m / Entered / Approved) and the last entry date.
2. **Edit** → give the supervisor a name and phone. The name then shows in the Day overview, Labourers, the daily sheet and reports.
3. **Today** opens its sheet for today; **Team** opens Labourers filtered to its team; **Month** opens its monthly register.
4. Firm owner only: **Add a supervisor** (after creating the login in Supabase → Authentication → Users) and **Remove**.

# v52: annual leave with start and rejoin dates
SQL `12_leave_periods.sql` (installed on the live project 2 Nov 2026; fresh project: run after 11). App loads `app.js?v=61`.
1. Supervisor sets a labourer to **Annual leave** → a box asks **Leave starts** and **Rejoins on** (first day back). Both are required;
   the box shows the number of days. Cancel puts the old status back.
2. On every later day up to the day before the rejoin date the labourer is already set to Annual leave, with an amber
   “Annual leave dd/mm · rejoins dd/mm” label under his name. Click the label to change the dates or delete the leave.
3. Back early: set him **Present** on that day → “Did he rejoin on …?” → Yes ends the leave the day before.
4. Monthly register counts every leave day, even days nobody saved (daily grid shows L). Day overview and Supervisors count
   labourers on leave as entered, not missing. Labourers shows “On leave · rejoins dd/mm”.

# v53: separate Sick / Annual leave / Unpaid columns, and the Overtime payable report
No SQL needed. App loads `app.js?v=62`.
1. Day overview: columns Present · Absent · Sick · Annual leave · Unpaid, and figures for Sick leave and Annual leave at the top.
2. Timesheets → **Overtime payable** (office only): choose the month and supervisor; type each labourer's Basic salary and Allowances once
   → **Save salaries**. Salaries are kept in company settings, never shown to supervisors.
   * Hourly rate = basic ÷ 30 ÷ normal hours (8, or the labourer's own).
   * Overtime pay = hourly × (OT 125% h × 1.25 + OT 150% h × 1.5).
   * Deduction = total salary ÷ 30 (or basic ÷ 30, choose above the table) × (absent days + unpaid leave days [+ ½ × half days if ticked]).
   * Net payable = overtime pay − deduction. Totals at the top and foot; Download CSV; Print.
   Check: basic 1,500, allowances 500, 1 h OT at 125% and 1 unpaid day → 7.81 − 66.67 = −58.86.

# v54: one labourer on several projects in one day
SQL `13_project_splits.sql` (installed on the live project 2 Nov 2026; fresh project: run after 12). Edge Function `odoo-sync` version 4.
App loads `app.js?v=63`.
1. On the daily sheet, a present labourer has **+ another project** under his project. It adds a line “also worked on ↳ [project] Hours on this project [ ]”.
   Up to 6 projects a day; ✕ removes a line.
2. The first project gets the rest of the day automatically (“7 h on this project” under it); it turns red if the lines add up to more than the day.
3. Overtime is still worked out on the whole day (in/out times). Hours per project: normal first, then overtime, in the listed order —
   overtime goes to the project worked last. Example: 9 h day (8 + 1 OT), Villa 7 h + Warehouse 2 h → Villa 7 normal, Warehouse 1 normal + 1 OT.
4. Monthly register → Hours per project, and Projects → Hours this month, use the split. Attendance, leave and Overtime payable count the day once.
5. Odoo gets one timesheet line per project (badge “Odoo ✓ ×2”). Removing a project line removes its Odoo line.

# v56: salary on the labourer, with increments and effective dates
No SQL needed. App loads `app.js?v=65`. Salaries stay in company settings (tsPay), never sent to supervisors.
1. Timesheets → Labourers → click a labourer → **Salary**: Basic and Allowances (first line, date blank = from the start).
   Hourly rate for OT (basic ÷ 30 ÷ normal hours, with the 125% and 150% rates) and Daily rate for deductions show as you type.
2. **+ Salary increment** → effective date, new basic, new allowances. Several increments are allowed; ✕ removes one.
3. Labourers list: column “Salary (basic + allow.)” with today's salary, and “↑ … from dd/mm” for an increment still to come.
4. Overtime payable works day by day at the salary in force on each day. Example: basic 1,500 + 500 allowances, increment to 1,800 from 28/10;
   1 h OT on 27/10 = 7.81 (old rate); unpaid day on 28/10 = 76.67 (new salary) → net −68.86. The row shows “from 28/10/2026” under the basic.
   Press **Salary** on a row to edit that labourer's salary from the report.

# v57: Salary and overtime payable (net = salary + overtime − deductions)
No SQL needed. App loads `app.js?v=66`. Menu item renamed “Salary and overtime”.
* New column **Salary this month** = basic + allowances; when an increment starts during the month the two salaries are shared by calendar days.
* **Net payable = salary this month + overtime pay − absent/unpaid deduction.** Top figures: Salaries · Overtime pay · Deductions · Net payable.
* Columns renamed: Hourly rate (OT) · Daily rate (per absent / unpaid day) — the daily rate is only the rate; the Deduction column is what is taken off.
* Check: basic 1,500, no increment, 2 h OT at 125%, no absence → 1,500.00 + 15.63 − 0 = 1,515.63.

# v58: monthly payslips
No SQL needed. App loads `app.js?v=67`.
1. Timesheets → Salary and overtime: **Payslips for all: print or PDF** at the top (follows the month and supervisor chosen),
   and a **Payslip** button on every row (after Net payable) for one labourer.
2. Each payslip: company header and logo; employee (name, emp no., trade, department, supervisor); pay details (period, basic,
   allowances, normal hours, hourly OT rate); attendance (days, present, absent, sick, annual, unpaid, holidays, rest days, OT hours);
   Earnings (basic, allowances, OT 125%, OT 150%) and Deductions (absent, unpaid, half days); Net salary payable with the amount
   in words; employee signature and company stamp.
3. **Print or save as PDF** → choose “Save as PDF” as the printer. One payslip per A4 page (5 labourers = 5 pages).
   Check: basic 1,500 + 500 allowances, 1 h OT at 125%, 1 unpaid day → 2,007.81 − 66.67 = AED 1,941.14
   (“AED One Thousand Nine Hundred Forty One and Fils 14 Only”).

# v59: Project report and project start date
No SQL needed. App loads `app.js?v=68`.
1. Timesheets → Projects: new columns Start date and First labour day, and a Report button. Click a project to set its
   **Project start date** (Odoo projects: only the start date is editable; it stays in Basix and survives the sync).
2. Timesheets → **Project report**: choose the project and the view.
   * Top: project start date, first labour day, days since start, labourers to date, man-days to date, hours to date (with OT).
   * **Daily (one month)**: day by day (labourers, normal, OT 125%, OT 150%, total), labourers on the project that month,
     and a grid of daily hours per labourer.
   * **Monthly (since start)**: one line per month from the start date (labourers, man-days, hours) with a Daily button per month.
   Split days count only the hours on this project. Print and Download CSV.
