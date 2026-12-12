# Basix v82: Van sales report (includes v60 to v81)

No SQL is needed.

## Where
- **Van login** (salesman): menu **Van → Sales report**. He sees only his own van.
- **Office**: **Stock → Van sales report** (choose a van or All vans).

## Daily report
- Figures: number of sales, total sales, **cash sales**, **credit sales**, card and bank, VAT.
- **Cash**: cash sales to hand over; for the office also **cash handed over** (from Van sales → Cash handover) and **cash short or excess**; voided receipts.
- **Stock** per product: **opening**, **loaded**, total, **sold**, **returned to store**, **short** (melted, damaged or missing) and sales value.
- **Credit sales by customer**.
- Sales saved on the van machine without internet are included and flagged.

## Monthly report
- One line per day (latest first): sales, cash, credit, card / bank, total, VAT, loaded, sold, returned, stock short; the office also sees cash handed and cash short / excess. Totals at the bottom.
- Product totals for the month.

## Load sheet: new Opening column
Van load sheet now has **Opening** (bags already in the van in the morning, carried from yesterday) before Loaded.
Short = opening + loaded − sold − returned.

## Print and Excel
🖨 Print and ⬇ Excel at the top of the report.

## Not included
Customer sales returns (a customer giving goods back) are not recorded on van receipts today; "Returned" means good stock returned to the store in the evening. Ask if customer returns are needed.

## Test steps
1. Office: load sheet for a van today with Opening 5, Loaded 20 for one product.
2. Van login: make a cash sale and a credit sale.
3. Van login → Sales report → Daily: sales, cash, credit and stock show; only this van in the list.
4. Evening: enter Returned on the load sheet → Short updates in the report.
5. Office: Van sales → Cash handover → the report shows cash handed and short / excess.
6. Monthly: choose this month → the day line and totals.
