# Basix v107: Job orders (projects workflow) — Burj Lewa Steel Works

No SQL is needed. Only companies with **Projects** ticked in Master access see this.

## Flow
Enquiry → **Estimation** → **Quotation** → **Job order (LPO required)** → purchases and expenses booked to the job → **Tax invoices** (percentage, milestone or items).

## 1. Create the job order
Estimation page → **📋 Create job order (LPO required)**:
- LPO no.* and **LPO copy (PDF or photo)*** are required; LPO date and amount (warns if different from the quotation).
- Start date, target completion.
- Milestones (optional), one per line: `Advance, 30` / `Installation complete, 50` / `Handover, 20`.
Creates **JO-0001**; the quotation gets the LPO no.; the estimation moves to "Job order".

## 2. Costs on the job
Every **purchase bill** and every **expense payment** (a payment without a supplier) now asks **Job order***:
choose an open job order, or **General (not for a job)**. Payments to suppliers settle bills, so they are not asked (the bill already carries the job).

## 3. Job order page (Sales → Job orders)
Job value, **costs so far**, invoiced, to invoice; milestones and which are invoiced; quotation items with invoiced quantities; the list of costs (click to open); tax invoices. Mark completed / Close / Reopen. 📎 opens the LPO copy.

## 4. Tax invoice from the job order
**➜ Make tax invoice** →
- **Percentage**: e.g. 30% of the job (with a description such as "Advance").
- **Milestone**: choose an open milestone; its % of the job is invoiced.
- **Specific items**: enter the quantity to invoice for each quotation item (up to what is left).
The invoice prints LPO no. and date, quotation no. and project; it can never exceed what is left to invoice.
