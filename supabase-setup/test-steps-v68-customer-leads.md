# Basix v68: Marketing → Customer leads (includes v60 to v67)

## Step 1: run the SQL once (needed for the salesman login)
Supabase → SQL Editor → paste **14_customer_leads.sql** → Run. It adds the "Customer leads" login role and its database rules.
It keeps every role and rule you already have (it only adds 'leads' to them). Safe to run more than once.

## Step 2: deploy the site files (this ZIP) to Netlify

## Give a salesman access
All companies → the company's **Logins** → type the salesman's email → **Customer leads only (salesman: own leads)** → Give access.
(Create the login in Supabase → Authentication → Users first, with Auto Confirm.)

## What the salesman sees
Only **Marketing → Customer leads**, and only the leads he entered. He cannot open invoices, reports, settings or other people's leads (the database refuses them).

## A new lead (at the shop)
+ New lead →
- Shop / company name*, contact person, **contact number***, area / address, **business nature**, **number of staff**, **number of office staff**, **current software**, **their problems / needs**
- This visit: **feeling** (🟢 positive / 🟡 neutral / 🔴 negative), **next visit date**, **stage**, notes
- **📷 Take photo** of the shop board / outside (back camera), or choose photos
- **Save lead**: the **date and time** and the **GPS location** are recorded automatically at that moment. If location is blocked, it asks whether to save without it.

## Later visits
Open the lead → **+ Add visit**: feeling*, move to stage (New lead → Contacted → Demo given → Proposal sent → Negotiation → Won / Lost), next visit, notes. Time and location are recorded automatically. All visits are listed, latest first, each with its map link.

## Office (full company logins)
Marketing → Customer leads: every salesman's leads, stage buttons with counts, search, "due for a visit" warning, salesman column, map links, **Download CSV**.

## Test steps
1. Run the SQL, deploy, create a test salesman login and give it Customer leads access.
2. Sign in as the salesman on a phone → only Customer leads shows → + New lead → fill in → take a photo → Save → allow location.
3. The lead shows with date, time, map link and photo.
4. + Add visit → Positive, Demo given, next visit next week → Save → stage and next visit change, visit listed.
5. Try opening …/sales on the salesman login → you are sent back to Customer leads.
6. Second salesman login → does not see the first salesman's lead.
7. Office login → sees both salesmen's leads; Download CSV.
