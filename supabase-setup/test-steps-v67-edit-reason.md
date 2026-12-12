# Basix v67: reason for changing or deleting a saved entry (includes v60 to v66)

No SQL is needed. Applies to every saved entry: sales, purchases, receipts, payments, journals, contra, quotations.

## What happens
- Open a saved entry and change anything (a field, a line, add or delete a line): a window asks
  **"Change or delete a saved entry"** with a **Reason**: Duplicate entry, Wrong date, Wrong amount, Wrong customer / supplier,
  Wrong account / cash or bank, Wrong VAT, Wrong item or description, Wrong entry, Other (details).
  - **Edit the saved entry**: carry on editing; the reason is saved with the entry when you press Save.
  - **Delete the saved entry**: deletes it at once, with the reason.
  - **Cancel** (or Esc): your change is undone and the entry stays as saved.
- **Delete** button: asks for the reason before deleting.
- **Save** on a saved entry without a reason (for example only the date picker was used): the same window appears first.
- Each change is kept on the entry: editReason, and editLog (last 20: when, who, reason). Deletes keep deleteReason, deletedBy, deletedAt. The database activity log (doc_changes) also records every change and delete.
- New entries are not asked anything.

## Test steps
1. Open a saved test invoice → change the amount → the window appears → choose "Wrong amount" → Edit → Save. Reopen: it saved.
2. Open it again → change the date → Cancel → the old date is back.
3. Open it → Delete → choose "Duplicate entry" → Delete the saved entry → it is gone from Sales.
4. Open a saved receipt → change the narration → choose "Other" → Edit without details → "Write the reason".
5. New sale → no window.
