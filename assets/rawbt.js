// Prints a receipt on the Sunmi built-in printer (or any printer set up in RawBT) without the browser print window.
// The receipt HTML is turned into ESC/POS printer commands, and handed to the RawBT app on the same device through an
// Android intent link. RawBT must be installed and set to the printer once (RawBT → Settings → Connection method →
// the built-in / Sunmi printer). If RawBT is not installed, Android offers to install it.
const ESC = 0x1b, GS = 0x1d;

const ascii = t => String(t || '').replace(/\u00a0/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/[\u00b7\u2022]/g, '-').replace(/[^\x20-\x7e]/g, '?');
const clean = t => ascii(String(t || '').replace(/\s+/g, ' ')).trim();

function wrap(text, w) {
  const out = []; let line = '';
  for (const word of clean(text).split(' ')) {
    if (!word) continue;
    if (word.length > w) { if (line) { out.push(line); line = ''; } for (let i = 0; i < word.length; i += w) out.push(word.slice(i, i + w)); continue; }
    if ((line ? line.length + 1 : 0) + word.length > w) { out.push(line); line = word; } else line = line ? line + ' ' + word : word;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** Turns receipt HTML into ESC/POS bytes. width = characters per line (32 for 58 mm, 48 for 80 mm). */
export function htmlToEscPos(html, width, opt = {}) {
  const W = width, bytes = [], tall = !!opt.tall, feed = Math.max(1, Math.min(10, opt.feed || 4));
  const push = (...b) => bytes.push(...b);
  const text = s => { for (const ch of ascii(s)) push(ch.charCodeAt(0)); };   // keeps the spaces that line up the columns
  const lf = () => push(0x0a);
  const align = a => push(ESC, 0x61, a === 'c' ? 1 : a === 'r' ? 2 : 0);
  const bold = on => push(ESC, 0x45, on ? 1 : 0);
  const big = on => push(GS, 0x21, on || tall ? 0x01 : 0x00);   // double height only, so the line width stays the same
  const rule = () => { align('l'); text('-'.repeat(W)); lf(); };
  const lineLR = (l, r) => { l = clean(l); r = clean(r); const room = W - r.length - 1; const ls = wrap(l, Math.max(4, room));
    ls.forEach((x, i) => { text(i === ls.length - 1 ? x + ' '.repeat(Math.max(1, W - x.length - r.length)) + r : x); lf(); }); };

  push(ESC, 0x40);   // reset
  if (opt.logo) push(...opt.logo);   // the logo picture, already turned into printer dots
  if (tall) push(GS, 0x21, 0x01);
  const box = document.createElement('div'); box.innerHTML = html;

  const block = el => {
    const cls = el.classList || { contains: () => false };
    if (cls.contains('cut')) { push(0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00); return; }
    if (cls.contains('feed')) { lf(); lf(); return; }
    if (cls.contains('copy')) { [...el.children].forEach(node); return; }
    const c = cls.contains('c'), b = cls.contains('b') || el.tagName === 'B', g = cls.contains('big');
    const parts = el.innerHTML.split(/<br\s*\/?>/i).map(h => { const t = document.createElement('div'); t.innerHTML = h; return t.textContent; });
    align(c ? 'c' : 'l'); if (b) bold(true); if (g) big(true);
    for (const p of parts) for (const l of wrap(p, W)) { text(l); lf(); }
    if (g) big(false); if (b) bold(false); align('l');
  };

  const table = t => {
    for (const tr of t.querySelectorAll('tr')) {
      const cells = [...tr.children].filter(x => x.tagName === 'TD' || x.tagName === 'TH');
      if (!cells.length) continue;
      if (cells.some(x => x.querySelector('hr'))) { rule(); continue; }
      const vals = cells.map(x => clean(x.textContent));
      const tot = tr.classList.contains('tot'), head = cells[0].tagName === 'TH';
      if (tot || head) bold(true); if (tot) big(true);
      if (vals.length === 1) { for (const l of wrap(vals[0], W)) { text(l); lf(); } }
      else if (vals.length === 2) lineLR(vals[0], vals[1]);
      else {
        // first column on the left, the number columns right-aligned in equal widths
        const n = vals.length - 1, first = vals[0];
        const cw = Math.max(6, Math.floor((first ? W * 0.62 : W) / n)), fw = Math.max(0, W - cw * n);
        const nums = vals.slice(1).map(v => (v.length > cw - 1 ? v.slice(0, cw - 1) : v).padStart(cw)).join('');
        if (first && fw < 6) { for (const l of wrap(first, W)) { text(l); lf(); } text(nums.padStart(W)); lf(); }
        else { const fl = wrap(first, Math.max(1, fw)); fl.slice(0, -1).forEach(l => { text(l); lf(); }); text((fl[fl.length - 1] || '').padEnd(fw) + nums); lf(); }
      }
      if (tot) big(false); if (tot || head) bold(false);
    }
  };

  const node = el => {
    if (el.nodeType === 3) { const t = clean(el.textContent); if (t) { for (const l of wrap(t, W)) { text(l); lf(); } } return; }
    if (el.nodeType !== 1) return;
    const tag = el.tagName;
    if (tag === 'IMG' || tag === 'STYLE' || tag === 'SCRIPT') return;
    if (tag === 'HR') return rule();
    if (tag === 'TABLE') return table(el);
    if (tag === 'DIV' && el.querySelector('table,hr,div')) { [...el.childNodes].forEach(node); return; }
    block(el);
  };
  [...box.childNodes].forEach(node);
  for (let i = 0; i < feed; i++) push(0x0a);
  push(GS, 0x56, 0x42, 0x00);   // cut (ignored on printers without a cutter, like the V2s Plus)
  return bytes;
}

// turns the receipt's logo into ESC/POS raster dots: GS v 0, centred. dots = printer width (384 for 58 mm, 576 for 80 mm)
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('logo')); i.src = src; }); }
const LOGO_CACHE = new Map();
export async function logoDots(src, dots, size) {
  const key = `${dots}|${size}|${src.length}|${src.slice(-64)}`;
  if (LOGO_CACHE.has(key)) return LOGO_CACHE.get(key);
  const img = await loadImg(src);
  const w = Math.max(8, Math.floor((dots * ({ s: 0.4, m: 0.6, l: 0.85 }[size] || 0.6)) / 8) * 8);
  const h = Math.max(1, Math.min(400, Math.round(img.height * (w / img.width))));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255; lum[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) * a + 255 * (1 - a); }
  const bw = new Uint8Array(w * h);   // Floyd–Steinberg, so colour logos keep their shapes in black and white
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, old = lum[i], nw = old < 128 ? 0 : 255, err = old - nw; bw[i] = nw === 0 ? 1 : 0;
    if (x + 1 < w) lum[i + 1] += err * 7 / 16;
    if (y + 1 < h) { if (x > 0) lum[i + w - 1] += err * 3 / 16; lum[i + w] += err * 5 / 16; if (x + 1 < w) lum[i + w + 1] += err / 16; }
  }
  const rowBytes = w / 8, out = [0x1b, 0x61, 1, 0x1d, 0x76, 0x30, 0, rowBytes & 255, rowBytes >> 8, h & 255, h >> 8];
  for (let y = 0; y < h; y++) for (let bx = 0; bx < rowBytes; bx++) { let v = 0; for (let k = 0; k < 8; k++) if (bw[y * w + bx * 8 + k]) v |= 0x80 >> k; out.push(v); }
  out.push(0x0a, 0x1b, 0x61, 0);
  LOGO_CACHE.set(key, out);
  return out;
}
/** load the logo early (when the POS opens), so printing does not wait for it */
export function prepareLogo(src, paper, size) { if (src) logoDots(src, paper === '58' ? 384 : 576, size).catch(() => {}); }

// Android opens RawBT only from a tap. When the print comes later (after the sale is saved), show a big button to tap.
function sendIntent(url) {
  const ua = navigator.userActivation;
  if (!ua || ua.isActive) { window.location.href = url; return; }
  document.getElementById('rawbt-tap')?.remove();
  const o = document.createElement('div'); o.id = 'rawbt-tap'; o.className = 'overlay';
  o.innerHTML = '<div class="dialog" role="dialog" aria-modal="true" style="text-align:center"><h2>Receipt ready</h2><p>Tap to send it to the Sunmi printer.</p><button class="btn primary" id="rawbt-go" style="font-size:20px;padding:14px 26px">🖨 Print receipt</button><div style="margin-top:10px"><button class="btn" id="rawbt-x">Close</button></div></div>';
  document.body.appendChild(o);
  o.querySelector('#rawbt-go').onclick = () => { window.location.href = url; o.remove(); };
  o.querySelector('#rawbt-x').onclick = () => o.remove();
}

const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.slice(i, i + 0x8000)); return btoa(s); };

/** Sends the receipt to RawBT. paper = '58' or '80'. */
export async function printViaRawBT(html, paper, opt = {}) {
  let logo = null;
  if (opt.logo !== false) {
    const t = document.createElement('div'); t.innerHTML = html; const im = t.querySelector('img'), src = (im && im.getAttribute('src')) || opt.src || '';
    if (src) { try { logo = await logoDots(src, paper === '58' ? 384 : 576, opt.logoSize); } catch (_) { logo = null; } }   // a logo that cannot load is left out
  }
  const cols = [24, 28, 32, 42, 48].includes(+opt.cols) ? +opt.cols : (paper === '58' ? 32 : 48);   // some printers fit fewer letters per line
  const bytes = htmlToEscPos(html, cols, { logo, tall: opt.tall, feed: opt.feed });
  if (window.SunmiBridge && typeof window.SunmiBridge.printEscPos === 'function') {   // Basix Android app on a Sunmi
    const ok = window.SunmiBridge.printEscPos(b64(bytes));
    if (ok === false || ok === 'false') throw new Error(String((window.SunmiBridge.lastError && window.SunmiBridge.lastError()) || 'The Sunmi printer did not accept the receipt (paper or cover?).'));
    return;
  }
  const url = `intent:base64,${b64(bytes)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
  sendIntent(url);
}

/* ---------- picture receipts: the receipt drawn exactly as on screen, sent to the printer as dots ---------- */
const toDataUrl = async src => {
  if (!src || /^data:/.test(src)) return src;
  try { const i = await loadImg(src); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/png'); }
  catch (_) { return ''; }   // a logo that cannot load is left out
};
/** Draws one receipt (HTML + its CSS) on a canvas `dots` wide and returns ESC/POS raster bytes (GS v 0, in bands). */
async function rasterPart(html, css, dots, cssWidthPx, maxRows = 0) {
  // measure the height at the receipt's own width
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;left:-10000px;top:0;width:${cssWidthPx}px`;
  probe.innerHTML = `<style>${css}</style><div class="rcpt">${html}</div>`;
  document.body.appendChild(probe);
  // the page's own styles can change this estimate, so draw with room to spare and trim the blank end afterwards
  const h = Math.ceil(probe.querySelector('.rcpt').getBoundingClientRect().height * 1.6) + 40; probe.remove();
  const scale = dots / cssWidthPx, Hb = Math.round(h * scale);
  const xhtml = new XMLSerializer().serializeToString(Object.assign(document.createElement('div'), { innerHTML: `<style>${css}</style><div class="rcpt">${html}</div>` }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dots}" height="${Hb}" viewBox="0 0 ${cssWidthPx} ${h}"><foreignObject x="0" y="0" width="${cssWidthPx}" height="${h}">${xhtml}</foreignObject></svg>`;
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not draw the receipt.')); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  const c0 = document.createElement('canvas'); c0.width = dots; c0.height = Hb;
  const g0 = c0.getContext('2d'); g0.fillStyle = '#fff'; g0.fillRect(0, 0, dots, Hb); g0.drawImage(img, 0, 0, dots, Hb);
  const d0 = g0.getImageData(0, 0, dots, Hb).data; let last = 0;
  for (let y = Hb - 1; y >= 0 && !last; y--) for (let x = 0; x < dots; x++) { const k = (y * dots + x) * 4; if (d0[k] < 165) { last = y; break; } }
  const H0 = Math.min(Hb, last + 12);
  // too long for the company's length limit: draw the whole receipt smaller, centred (never below 60%)
  const f = maxRows && H0 > maxRows ? Math.max(0.6, maxRows / H0) : 1, H = Math.round(H0 * f), DW = Math.round(dots * f);
  const c = document.createElement('canvas'); c.width = dots; c.height = H;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, dots, H); g.drawImage(c0, 0, 0, dots, H0, Math.round((dots - DW) / 2), 0, DW, H);
  const px = g.getImageData(0, 0, dots, H).data, rowBytes = dots / 8, out = [];
  for (let y0 = 0; y0 < H; y0 += 200) {   // bands of 200 rows: every printer accepts these
    const bh = Math.min(200, H - y0); out.push(GS, 0x76, 0x30, 0, rowBytes & 255, rowBytes >> 8, bh & 255, bh >> 8);
    for (let y = y0; y < y0 + bh; y++) for (let bx = 0; bx < rowBytes; bx++) {
      let v = 0; for (let k = 0; k < 8; k++) { const i = (y * dots + bx * 8 + k) * 4; if (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114 < 165) v |= 0x80 >> k; }
      out.push(v);
    }
  }
  return out;
}
/** The whole receipt as pictures (one per copy), with feed and cut. css must style `.rcpt`. */
export async function htmlToRaster(html, css, paper, opt = {}) {
  // printable width: 48 mm on 58 mm paper, 72 mm on 80 mm paper; a company can set its own (opt.widthMm, 8 dots a mm)
  const wmm = +opt.widthMm || (paper === '58' ? 48 : 72), dots = Math.round(wmm * 8 / 8) * 8, cssW = Math.round(wmm * 196 / 48);
  const box = document.createElement('div'); box.innerHTML = html;
  for (const im of box.querySelectorAll('img')) im.setAttribute('src', await toDataUrl(im.getAttribute('src')));
  const parts = [...box.querySelectorAll('.copy')].map(x => x.innerHTML); if (!parts.length) parts.push(box.innerHTML);
  const feed = Math.max(1, Math.min(10, opt.feed || 4)), bytes = [ESC, 0x40, ESC, 0x61, 0];
  const maxRows = opt.maxMm ? Math.max(400, Math.round(opt.maxMm * 8) - 16 - feed * 30) : 0;   // 8 dots a mm; leave room for the margin and feed
  for (let n = 0; n < parts.length; n++) {
    bytes.push(...await rasterPart(parts[n], css + `.rcpt{width:${cssW}px!important;padding:0 3px!important;box-sizing:border-box!important}`, dots, cssW, maxRows));   // keep a small margin inside the printable width
    bytes.push(ESC, 0x64, feed, GS, 0x56, 0x42, 0x00);
  }
  return bytes;
}
/** Sends a picture receipt to the Sunmi printer (Basix app) or RawBT. */
export async function printRasterViaRawBT(html, css, paper, opt = {}) {
  const bytes = await htmlToRaster(html, css, paper, opt);
  if (window.SunmiBridge && typeof window.SunmiBridge.printEscPos === 'function') {
    const ok = window.SunmiBridge.printEscPos(b64(bytes));
    if (ok === false || ok === 'false') throw new Error(String((window.SunmiBridge.lastError && window.SunmiBridge.lastError()) || 'The Sunmi printer did not accept the receipt (paper or cover?).'));
    return;
  }
  sendIntent(`intent:base64,${b64(bytes)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`);
}
