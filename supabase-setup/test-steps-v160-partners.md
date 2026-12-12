# v160 Partner divisions (Afron Building Contracting Co LLC)
Company key: afron. Settings: partnerMode true, partners P1 Ravi, P2 Santhosh, invoice prefix AFR/INV/.
1. Supabase → Authentication → Users → Add user (Auto Confirm): afron1@gmail.com, afron2@gmail.com, auditafron@gmail.com.
2. Master register → Afron → Logins: afron1 → "Partner Ravi", afron2 → "Partner Santhosh", auditafron → "Auditor".
3. Sign in as afron1: top bar shows "Partner: Ravi"; enter a sale and a bill; tick "Shared cost 50/50" on rent.
4. Sign in as afron2: Ravi's sale is not visible; the shared rent shows half in Santhosh's P&L, owed to Ravi.
5. Auditor: top bar "Books: Combined / Ravi / Santhosh"; Reports → Partners; the only login that edits or deletes saved entries. Partners: try to edit a saved entry → refused.
6. Invoice numbers: one series; if both partners take the same next number, the database gives the second one the next number.
