# Basix v63: Sunmi built-in printer through RawBT (includes v60, v61 and v62)

No SQL is needed. This is set per device, so other machines keep printing as before.

## How it works
Basix turns the receipt into printer commands and hands it to the **RawBT** app on the same Sunmi. RawBT prints it on the built-in printer straight away, without Chrome's print window. Receipts, reprints, test prints and the day summary all use it.

## One-time setup on each Sunmi
1. Install **RawBT** (Google Play: "RawBT ESC/POS thermal printer driver", or from the RawBT website if the device has no Play Store).
2. Open RawBT → **Settings → Connection method** → choose the **built-in / Sunmi** printer. Press RawBT's own **Test** to check paper comes out.
3. Open Basix → **POS (counter sale)** → **Printer** button → **Print with: Sunmi built-in printer (RawBT app)**.
4. Set **Paper: 58 mm** (the V2s Plus roll), then press **Test print**.
5. The first time, Android may ask which app opens the receipt: choose **RawBT → Always**.

## Test steps
1. Test print: the sample receipt prints with the company name centred, columns lined up, and TOTAL in bold.
2. Make a real POS sale → the receipt prints automatically (if "auto print" is on) or with **Print receipt**.
3. **Reprint last** prints one copy marked COPY.
4. With 2 copies per sale set, both copies print one after the other.
5. Day summary prints.
6. On a computer or phone without RawBT, keep "Print with" on **Print window (Chrome)**; nothing changes there.

## Limits
- Text only: the logo is not printed, and characters outside English (for example Arabic) print as "?".
- If nothing prints: open RawBT and check the connection method, then press Test print again in Basix.

## v81: logo and print settings on the Sunmi
POS → **Printer** (set on each device):
- **Logo on Sunmi receipt**: Print the logo / No logo. "Company setting" prints it when the company's receipt shows the logo.
- **Logo size**: Small / Medium / Large (medium = 60% of the paper width).
- **Text size**: Normal / Tall (double height, easier to read; same characters per line).
- **Blank lines after receipt**: 2, 4, 6 or 8 (more lines = easier to tear off).
The logo is printed in black and white dots, centred. A logo on a white background prints best; a dark logo background prints as a solid block.
Press **Test print** after changing.
