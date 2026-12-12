# Basix v65: "Received into" / "Paid from" is required (includes v60 to v64)

No SQL is needed.

## What changed
- On every **Receipt** and **Payment**, the **Received into** / **Paid from** field is marked with a red * and is required.
- It no longer shows "Cash" as a grey hint. An empty box used to fall back to Cash or Bank silently; now you must choose the account.
- If you click **Amount**, **Cheque / reference no.**, **Cost centre**, **Narration** or the invoices table before choosing it, the cursor goes back to it with the message "Choose the Received into account first".
- **Save** is refused until an account is chosen, and the account must be a cash, bank or card account. A new one can be added with **+ Add new**.
- Receipts-only and vehicle-owner logins that have their own default cash account are not stopped: their default is used as before.
- Old entries are not changed.

## Test steps
1. New receipt → fill Date, Received from, Mode → click Amount → you are sent back to Received into with the message.
2. Press Save with Received into empty → "Choose the Received into account (cash or bank) before saving."
3. Type an expense ledger name (for example Rent) in Received into → Save → "… is not a cash, bank or card account".
4. Choose Cash or the bank → the red border clears → enter the amount → Save works.
5. Repeat for a payment (Paid from).
6. From a bank ledger, + Receipt → the bank is already filled in → no message.
7. Phones: remove the home-screen icon and add it again (app version changed).
