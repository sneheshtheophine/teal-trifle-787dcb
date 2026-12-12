# Basix v64: Punch log and Site tasks rebuilt (includes v60 to v63)

No SQL is needed. The screens use the punch functions and tables already in your Supabase project
(ezb_punch, ezb_punch_info, ezb_punch_pins, ezb_punch_set_pin, tables punches and punch_pins). All existing punches and PINs keep working.

## Where things are
- **Labourers punch at:** https://<your site>/punch/<company key>, for example https://teal-trifle-787dcb.netlify.app/punch/basicstax
  The link is shown at the top of Punch log with a Copy button. If your staff used a different link before, give them this one (or a QR code of it).
- **HR → Punch log:** hours by labourer, every punch (latest first) with site, distance, accuracy and a map link, CSV download, delete a wrong punch.
  Inside it: **Punch settings** (on/off, PIN, GPS, offline, daily site tasks, strict site check, accuracy limits) and **Labourer PINs** (set or clear a 4-digit PIN).
- **HR → Site tasks:** pick the site for each labourer per day (copy from yesterday, set everyone at once), and set each site's location and radius ("Use my location" at the site).
- Supervisor logins see Punch log for their own team only (the existing database rule).

## Test steps (test company first)
1. HR → Punch log → Punch settings: tick "Punching switched on" and "Record location", Save. The punch link appears at the top.
2. Labourer PINs: set PIN 1234 for one test labourer (the labourer needs an Emp no.).
3. Open the punch link on a phone (no login). Type the Emp no., Punch in → allow location → "Punched in at …" with the nearest site.
4. Punch in again straight away → "You punched in a moment ago" (or "already punched in").
5. After a few minutes, Punch out → "Worked … h".
6. Back in Punch log: both punches show, with time in UAE time, site, accuracy and map link; Hours by labourer shows the hours.
7. Tick "Ask for a 4-digit PIN", Save, punch with a wrong PIN → "Wrong PIN".
8. Site tasks: give the labourer a site for today, set that site's location, tick "Use daily site tasks", punch → Today's site and distance show.
9. Old punches from before this build still show in Punch log for their dates.
10. Delete the test punches (✕) and test site tasks afterwards.
