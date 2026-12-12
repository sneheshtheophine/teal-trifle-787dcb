// "⬇ Excel" on every page that shows a table: reports, ledgers, statements, projects, punch log, leads, lists…
// The Excel file has the same layout as the screen: company, report title, period, then each table with its heading,
// header row and rows in the same order, totals included. Amounts become real numbers (Excel can add them); amounts with
// Dr / Cr keep the Dr / Cr. Button-only columns (PDF, ✕, Map…) are left out. Uses SheetJS, as the Excel upload does.
const XLSX_LIB = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
let loading = null;
function lib() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!loading) loading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = XLSX_LIB; s.onload = () => res(window.XLSX); s.onerror = () => { loading = null; rej(new Error('Could not load the Excel library. Check the internet and try again.')); }; document.head.appendChild(s); });
  return loading;
}

const txt = el => (el ? el.innerText || el.textContent || '' : '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
// "1,234.56" → 1234.56; "(1,234.56)" → -1234.56; "-5" → -5; anything else stays text
function cellVal(s) {
  const t = s.replace(/^AED\s*/i, '');
  const dc = t.match(/^([\d,]+(?:\.\d+)?)\s*(Dr|Cr)$/i);   // balances: a number that still shows Dr / Cr in Excel (Cr kept as minus)
  if (dc) { const n = parseFloat(dc[1].replace(/,/g, '')); if (isFinite(n)) return { n: /dr/i.test(dc[2]) ? n : -n, dec: true, z: '#,##0.00 "Dr";#,##0.00 "Cr";0.00' }; }
  let m = t.match(/^\(?(-?)([\d,]+(?:\.\d+)?)\)?$/);
  if (m && /\d/.test(m[2]) && !/^0\d/.test(m[2].replace(/,/g, '')) && (m[2].includes(',') || m[2].includes('.') || m[2].length <= 12)) {
    const n = parseFloat(m[2].replace(/,/g, '')); if (isFinite(n)) return { n: (m[1] || t.startsWith('(')) ? -n : n, dec: m[2].includes('.') };
  }
  return s;
}
const isNum = v => v && typeof v === 'object' && 'n' in v;
const onlyControls = td => !txt(td) || ([...td.childNodes].every(n => n.nodeType === 1 ? /^(BUTTON|INPUT|SELECT|LABEL)$/.test(n.tagName) || (n.tagName === 'A' && /📍|Map|PDF|✕/.test(txt(n))) : !n.textContent.trim()));

function tableRows(table) {
  const rows = [...table.querySelectorAll('tr')].filter(tr => tr.offsetParent !== null || tr.closest('thead,tfoot'));
  const grid = rows.map(tr => [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName)).map(c => ({ c, span: Math.max(1, +c.colSpan || 1) })));
  const width = Math.max(0, ...grid.map(r => r.reduce((s, x) => s + x.span, 0)));
  // drop columns where every body cell holds only buttons / inputs / links like PDF or Map
  const keep = Array.from({ length: width }, () => false);
  grid.forEach((r, ri) => { let col = 0; for (const { c, span } of r) { const head = rows[ri].closest('thead') || c.tagName === 'TH'; if (span === 1 && (head ? txt(c) : !onlyControls(c))) keep[col] = keep[col] || !head || !!txt(c); if (span > 1) for (let k = 0; k < span; k++) keep[col + k] = true; col += span; } });
  // a header-only column (e.g. an empty "Map" column) is kept only if some body cell has text
  const bodyHas = Array.from({ length: width }, () => false);
  grid.forEach((r, ri) => { if (rows[ri].closest('thead')) return; let col = 0; for (const { c, span } of r) { if (span === 1 && !onlyControls(c)) bodyHas[col] = true; if (span > 1) for (let k = 0; k < span; k++) bodyHas[col + k] = true; col += span; } });
  const use = keep.map((k, i) => k && (bodyHas[i] || !grid.some((r, ri) => !rows[ri].closest('thead'))));
  return grid.map(r => { const out = []; let col = 0; for (const { c, span } of r) { for (let k = 0; k < span; k++) { if (use[col + k]) out.push(k === 0 ? cellVal(txt(c)) : ''); } col += span; } return out; });
}

function headingFor(table) {
  // the nearest heading above the table (h2 / h3), skipping the page title
  let el = table.closest('.tablewrap') || table;
  for (let i = 0; i < 6 && el; i++) {
    let p = el.previousElementSibling;
    while (p) { if (/^H[23]$/.test(p.tagName)) return txt(p); if (p.querySelector && p.querySelector('table')) break; p = p.previousElementSibling; }
    el = el.parentElement; if (el && el.tagName === 'MAIN') break;
  }
  return '';
}

export async function exportExcel(main) {
  const X = await lib();
  const company = txt(document.querySelector('.top .co')).split(/Not VAT|TRN|switch company/)[0].trim() || document.title;
  const h1 = txt(main.querySelector('.pagehead h1, h1')) || 'Report';
  const sub = txt(main.querySelector('.pagehead p'));
  const from = main.querySelector('#pf, [data-period="from"]'), to = main.querySelector('#pt, [data-period="to"]');
  const dmy = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}/${m[2]}/${m[1]}` : v || ''; };
  const period = from && to && (from.value || to.value) ? `Period: ${dmy(from.value) || 'start'} to ${dmy(to.value) || 'today'}` : '';
  const aoa = [[company], [h1], ...(sub && sub !== company ? [[sub]] : []), ...(period ? [[period]] : []), [`Downloaded ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}`], []];
  const merges = [];
  const tables = [...main.querySelectorAll('table')].filter(t => !t.closest('.dialog,.overlay,.noprint-x') && t.offsetParent !== null && t.querySelector('tr'));
  if (!tables.length) throw new Error('There is no table on this page to download.');
  let maxW = 1; const headerRows = [];
  for (const t of tables) {
    const head = headingFor(t), rows = tableRows(t).filter(r => r.some(v => v !== ''));
    if (!rows.length) continue;
    if (head && tables.length > 1) aoa.push([head]);
    const firstBody = t.querySelector('thead') ? t.querySelectorAll('thead tr').length : 0;
    rows.forEach((r, i) => { if (i < firstBody) headerRows.push(aoa.length); aoa.push(r); maxW = Math.max(maxW, r.length); });
    aoa.push([]);
  }
  for (let r = 0; r < 5; r++) if (aoa[r] && aoa[r].length === 1 && aoa[r][0]) merges.push({ s: { r, c: 0 }, e: { r, c: Math.max(0, maxW - 1) } });
  const plain = aoa.map(row => row.map(v => isNum(v) ? v.n : v));
  const ws = X.utils.aoa_to_sheet(plain);
  ws['!merges'] = merges;
  // amounts keep two decimals and thousands separators; whole numbers (qty, days, staff) stay whole
  const widths = Array.from({ length: maxW }, () => 8);
  aoa.forEach((row, r) => row.forEach((v, c) => {
    const cell = ws[X.utils.encode_cell({ r, c })]; if (!cell) return;
    if (isNum(v)) cell.z = v.z || (v.dec ? '#,##0.00' : '#,##0');
    if (!(r < 6 && row.length === 1)) widths[c] = Math.min(60, Math.max(widths[c], String(isNum(v) ? v.n.toFixed(2) : v).length + 2));
  }));
  ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, h1.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report');
  const name = `${company} - ${h1}${period ? ' - ' + period.replace(/^Period: /, '').replace(/\//g, '-') : ''}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 150) + '.xlsx';
  X.writeFile(wb, name);
}

// adds the button to every page that has a table (not entry forms, print pages or dialogs)
function addButton(main) {
  if (!main || main.querySelector('.xlsbtn')) return;
  if (main.querySelector('#vf, form#lf, form#ef, .doc:not(.el)')) return;
  const hasTable = [...main.querySelectorAll('table')].some(t => !t.closest('.dialog,.overlay') && t.querySelector('tbody tr, tr td'));
  if (!hasTable) return;
  const head = main.querySelector('.pagehead'); if (!head) return;
  let row = head.querySelector(':scope > .row'); if (!row) { row = document.createElement('div'); row.className = 'row'; head.appendChild(row); }
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn xlsbtn noprint'; b.textContent = '⬇ Excel'; b.title = 'Download this page as an Excel file, in the same layout';
  b.onclick = async () => { b.disabled = true; const t = b.textContent; b.textContent = 'Making Excel…'; try { await exportExcel(main); } catch (e) { alert(e.message || e); } b.disabled = false; b.textContent = t; };
  row.insertBefore(b, row.firstChild);
}
if (typeof document !== 'undefined') {
  const scan = () => { const m = document.querySelector('main#main, main'); if (m) addButton(m); };
  const start = () => { scan(); let t = null; new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 120); }).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}
