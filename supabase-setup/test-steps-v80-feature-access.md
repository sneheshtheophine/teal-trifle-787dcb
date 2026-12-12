# Basix v80: Feature access per company (includes v60 to v79)

No SQL is needed. The choice is saved in each company's settings.

## Where
Firm logins (Basics Tax staff): **All companies → Feature access** (also in the menu under Firm).

## How it works
- One table: every company in a row, every feature in a column, with a tick box in each cell.
- The tick box under each column heading ticks or unticks that feature for every company at once.
- Press **Save changes**.
- Features: POS counter sales (Sunmi), Quotations, Monthly bills, Engagement letters, Customer leads, Items/stock/production,
  HR (timesheets, punch, site tasks), Cost centres, Number plate ownerships, Read bill from photo (AI), Bulk entry and Excel import,
  Tally export and sync, Document controller, Approvals.
- A company never changed here keeps every feature, so nothing changes until you untick something.
- An unticked feature disappears from that company's menu (empty headings are hidden too). If someone opens its page by link, they see
  "🔒 not enabled for this company" with **Request access**.
- **Requests waiting for approval** appear at the top of the Feature access page with **Approve** / **Refuse**. Requested cells are
  highlighted with ⏳.
- Firm staff see the same menu as the company, so tick a feature again if you need to use it for that company.

## Example: POS only for UNIFRESH
1. Feature access → untick the **POS** column heading (all companies off).
2. Tick POS for **UNIFRESH ICE MANUFACTURING LLC** only → Save changes.
3. Open another company: POS is gone from the menu, and …/pos shows "not enabled".
4. Press Request access there → back on Feature access the request shows → Approve → POS is back for that company.
