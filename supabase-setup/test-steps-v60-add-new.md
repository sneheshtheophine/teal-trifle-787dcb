# Basix v60: "+ Add new" in entries

No SQL is needed. Customers and suppliers use the existing party details table (8_party_details.sql); ledgers and items use the existing settings and items.

## How it works
In any entry, type a name that is not in the list. A **+ Add new "name"** button appears under the field. It opens the details window with the name filled in. Save closes the window, puts the new name in the field, and keeps everything else you typed.

| Field | Window that opens | Checks |
|---|---|---|
| Customer (Sales, Receipt, Quotation) | Customer details | Ledger name not already used, legal name required, TRN 15 digits, TRN already used by another party (warning) |
| Supplier (Purchase, Payment) | Supplier details | Same as customer |
| Expense / purchase ledger | Add ledger (expense groups) | Name not already used |
| Income ledger | Add ledger (Revenue, Other income) | Name not already used |
| Cash / bank account | Add ledger (Cash & bank, Credit cards) | Name not already used |
| Journal and contra account lines | Add ledger (all groups) | Name not already used |
| Item lines | New item | Item name not already used |

## Test steps (do each on a test company first)
1. **Sales, new customer:** New sale → type "Test Customer A" → press + Add new → check the ledger and legal name are filled in → enter TRN 12345 → Save → expect "TRN must be 15 digits" → enter a valid 15-digit TRN → Save. Expect: window closes, customer is in the field, date and items you typed are still there, and the TRN fills in on the invoice.
2. **Duplicate customer:** New sale → type the same name with different capitals → the + Add new button should **not** appear (already exists). Type a new name, Add new, and use the TRN of Test Customer A → expect a "TRN already used" warning.
3. **Purchase, new supplier:** New purchase → type "Test Supplier B" → Add new → Supplier details opens → Save. Expect the supplier is in the field.
4. **Purchase, new expense ledger:** in Expense / purchase ledger type "Test Expense C" → Add new → group list shows expense groups only → Save. Expect it in the field.
5. **Receipt / payment, new bank:** in Received into / Paid from type "Test Bank D" → Add new → group Cash & bank → Save.
6. **Journal:** in an account line type "Test Ledger E" → Add new → choose any group → Save. Debit and credit you typed must stay.
7. **Item:** in a sales line type "Test Item F" → Add new → New item opens with the name → Save. Expect the line keeps its qty and rate.
8. **Cancel:** open any Add new window and press Cancel. The entry must be unchanged and nothing is created.
9. **Phone / home-screen app:** remove the home-screen icon and add it again (the app version changed), then repeat step 1.
10. **Clean up:** remove the test parties, ledgers and items afterwards.
