# Basix v92: POS daily sales report (includes v60 to v91)

No SQL is needed.

## Where
- Van login: **Van → Daily sales report** (own vehicle only). The earlier report is now **Van → Monthly report**.
- Office: **Stock → POS daily sales report** (choose any vehicle).

## What it shows (one vehicle, one day)
1. **Summary**: opening stock, loaded, sold (qty), returned to store, **short**, **sales returns** (amount and count), total sales, invoices, **cash sales**, **credit sales**, card / bank, VAT, cash to hand over; for the office also cash handed over and **cash short / excess**; first and last sale time.
2. **Each sale**: time, **invoice number**, customer (and TRN), items (product × qty @ rate), qty, before VAT, VAT, total, payment (Cash / Credit / Card / Return / Void) and **📍 location** with accuracy. Totals at the bottom.
3. **Stock by product**: opening, loaded, sold, sales returns, returned to store, short, sales value.

Short = opening + loaded − sold + sales returns − returned to store.

## Buttons
⬇ Excel (same layout), 🖨 Print, 📄 PDF.

## Notes
- Locations appear for sales made with v90 or later, with location allowed on the van's Sunmi.
- Sales saved on the van without internet are included and flagged.
