# Basix v97: Grocery / retail mode (includes v60 to v96)

No SQL is needed. Everything is switched on per company in **Settings → Grocery / retail shop**.

| Setting | What it adds |
|---|---|
| **Grocery mode** | POS opens with the cursor in the scan box and returns there after each item; **Sales → Day-end (Z) report** |
| Weighed items (kg) | Items with "Sold by weight: Yes" ask for the weight (amount shown); **scale barcodes** 2 + 5-digit item code + 5-digit grams + check digit are read automatically (item code = the item's Code) |
| Hold and recall bills | **Hold** and **Recall (n)** buttons on the POS; up to 10 held bills per machine |
| Customer credit book | Credit button on the POS (untick to hide credit sales at the counter) |
| Low-stock alerts | Reorder level on each item; **Stock → Low stock** with the quantity to order |
| Expiry dates | Nearest expiry date on each item; **Stock → Expiring soon** (7 to 90 days) |
| Number of counters | Each POS machine chooses its counter (POS → Printer); every sale records counter and cashier |

Barcode scanning already works: put the barcode on each item; the Sunmi scanner or a USB scanner types it into the POS box and presses Enter.

## Day-end (Z) report
Per counter and cashier: bills, returns, cash, card, bank transfer, credit, VAT, total, first and last bill time; totals at the top. Use Accounts → Cash closing to count each counter's cash.

## Test steps
1. Settings → tick Grocery mode, Weighed items, Hold, Low stock, Expiry; counters 2 → Save.
2. Item "Tomato": code 00123, sold by weight Yes, POS price 4.50, reorder level 10, expiry next week.
3. POS → Printer → this machine is Counter 1.
4. Scan or type 2001230075008 + Enter → Tomato 0.750 kg added (3.38).
5. Add another item, Hold; start a new bill; Recall the held one.
6. Pay → Sales → Day-end report shows Counter 1 with the bill.
7. Stock → Low stock and Expiring soon list Tomato.
