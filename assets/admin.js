import { S, sb, E, $, $$, esc, fmt, fdate, drcr, today, newId, toast, confirmBox, errMsg, modal, download,
  ctx, st, vatReg, einvOn, ccOn, coName, saveDoc, patchDoc, saveSettings, insertMany, dataPath, imageToDataUrl, invalidate, rpReviewOn, UNITS } from './core.js';
import { periodBar, bindPeriod, go, base } from './ui.js';
import { featureOn } from './features.js';
import { vanSettingsBlock, bindVanSettings, checkVanSettings, posPath } from './vans.js';
import { autoPanel } from './tallysync.js';
import { testReceipt } from './pos.js';
import { partyDialog, partyOf, PARTY_GROUPS } from './parties.js';
import { docReadButton } from './docreader.js';
import { bankDialog } from './bankacc.js';

const { num, r2, clean, keyOf } = E;

/* ====================== settings ====================== */
export function renderSettings(main) {
  const s = JSON.parse(JSON.stringify(st()));
  const f = (k, label, cls = '', type = 'text', hint = '') => `<label class="f ${cls}">${label}${hint ? `<span class="hint">${hint}</span>` : ''}<input type="${type}" data-s="${k}" value="${esc(s[k] ?? '')}"></label>`;
  const t = (k, label) => `<label class="f full">${label}<textarea data-s="${k}">${esc(s[k] ?? '')}</textarea></label>`;
  const c = (k, label, on) => `<label class="check"><input type="checkbox" data-s="${k}" ${on ? 'checked' : ''}> ${label}</label>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Settings</h1><p>How ${esc(coName())} appears on invoices and reports. Link for this company: <a href="${base()}">${location.origin}${base()}</a></p></div></div>
  <form id="sf">
  <div class="panel"><h2>Company</h2><div class="grid">
    ${f('companyName', 'Company name', 'wide')}${f('trn', 'TRN', '', 'text', '15 digits')}<div class="f" id="trndoc" style="justify-content:flex-end"></div>
    <label class="f wide">Address<span class="hint">press Enter for a new line on the invoice</span><textarea data-s="address" rows="2">${esc(s.address || '')}</textarea></label>${f('city', 'City')}
    <label class="f">Emirate<select data-s="emirate"><option value="">—</option>${E.EMIRATES.map(e => `<option ${E.emirateOf(s.emirate) === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
    ${f('phone', 'Phone')}${f('email', 'Email', '', 'email')}
  </div>
  <div class="row" style="margin-top:14px;gap:24px">${c('vatRegistered', 'VAT registered (invoices titled TAX INVOICE)', vatReg(s))}${c('costCentresOn', 'Use cost centres', ccOn(s))}${c('einvOn', 'E-invoice fields (PINT AE)', einvOn(s))}${c('productionOn', 'Production (factory store, wastage)', !!s.productionOn || !!s.vanMode)}${c('timesheetsOn', 'Employee timesheets (supervisors, Odoo)', !!s.timesheetsOn)}${c('newItemBtn', '"+ Create stock item" button on bill and invoice lines', !!s.newItemBtn)}${c('deliveryOn', 'Delivery orders / delivery notes (convert to tax invoice)', featureOn('delivery', s))}${c('proformaOn', 'Proforma invoice from quotations (printed, not saved)', !!s.proformaOn)}</div></div>
  <div class="panel"><h2>Logo and stamp</h2><div class="row" style="gap:30px;align-items:flex-start">
    <div><div class="muted small">Logo (top of invoices and reports)</div><div id="logoPrev" style="margin:8px 0">${s.logo ? `<img src="${esc(s.logo)}" style="max-height:70px">` : '<span class="muted">No logo</span>'}</div>
      <label class="btn sm" for="logoIn">Upload logo</label><input id="logoIn" type="file" accept="image/*" class="hidden"> <button type="button" class="btn sm ghost" data-clear="logo">Remove</button></div>
    <div><div class="muted small">Stamp or signature (bottom of invoices)</div><div id="stampPrev" style="margin:8px 0">${s.stamp ? `<img src="${esc(s.stamp)}" style="max-height:70px">` : '<span class="muted">None</span>'}</div>
      <label class="btn sm" for="stampIn">Upload stamp</label><input id="stampIn" type="file" accept="image/*" class="hidden"> <button type="button" class="btn sm ghost" data-clear="stamp">Remove</button>
      <label class="check" style="margin-top:10px"><input type="checkbox" data-s="askStamp" ${s.askStamp ? 'checked' : ''}> Ask "with stamp or without" each time an invoice or voucher is printed or saved as PDF</label>
      <label class="f" style="max-width:260px;margin-top:8px">Stamp size on printouts<select data-s="stampSize">${[['', 'Standard'], ['90', 'Medium'], ['120', 'Large'], ['150', 'Extra large'], ['188', 'Extra large + 25%']].map(([v, l]) => `<option value="${v}" ${String(s.stampSize || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
  </div></div>
  ${s.letterhead ? `<div class="panel" id="lhset"><h2>Letterhead</h2>
    <label class="check"><input type="checkbox" id="lhOn" ${s.letterhead.on ? 'checked' : ''}> Print invoices, credit notes, quotations and receipts on the company letterhead (also on the PDF)</label>
    <label class="check"><input type="checkbox" id="lhCo" ${s.letterhead.showCo ? 'checked' : ''}> The letterhead has only a logo: also print the company name, address and TRN under it</label>
    <div class="row" style="gap:30px;align-items:flex-start;margin-top:10px;flex-wrap:wrap">
      <div style="flex:1 1 320px"><div class="muted small">Letterhead top (header)</div><div id="lhHeadPrev" style="margin:8px 0">${s.letterhead.head ? `<img src="${esc(s.letterhead.head)}" style="max-width:100%;border:1px solid #ddd">` : '<span class="muted">None</span>'}</div>
        <label class="btn sm" for="lhHeadIn">Upload header</label><input id="lhHeadIn" type="file" accept="image/*" class="hidden">
        <label class="f" style="max-width:200px;margin-top:8px">Header height (mm)<input id="lhH" type="number" min="10" max="90" value="${esc(s.letterhead.headMm || 43)}"></label></div>
      <div style="flex:1 1 320px"><div class="muted small">Letterhead bottom (footer)</div><div id="lhFootPrev" style="margin:8px 0">${s.letterhead.foot ? `<img src="${esc(s.letterhead.foot)}" style="max-width:100%;border:1px solid #ddd">` : '<span class="muted">None</span>'}</div>
        <label class="btn sm" for="lhFootIn">Upload footer</label><input id="lhFootIn" type="file" accept="image/*" class="hidden"> <button type="button" class="btn sm ghost" id="lhFootX">Remove</button>
        <label class="f" style="max-width:200px;margin-top:8px">Footer height (mm)<input id="lhF" type="number" min="8" max="60" value="${esc(s.letterhead.footMm || 30)}"></label></div>
    </div><p class="small muted">Upload the top and bottom strips of the letterhead as images, full page width. The company name and address heading of Basix is left out, because the letterhead has it, unless the box above is ticked. Press Save.</p></div>` : ''}
  <div class="panel"><h2>Invoices</h2><div class="grid">
    ${f('invPrefix', 'Invoice number prefix')}${f('invStart', 'First invoice number', '', 'number')}${f('invFrom', 'New series from (date)', '', 'date')}${f('invFormat', 'Invoice number format (monthly)', '', 'text', 'e.g. RF/{MM}/{YY}/INV{N}')}${f('invFormatStart', 'Format: first number', '', 'number')}${f('invFormatStartYm', 'Format: first number is for month', '', 'month')}
    ${f('bankAccountName', 'Bank account name', 'wide')}${f('bankName', 'Bank')}${f('bankAccountNo', 'Account no.')}${f('bankIban', 'IBAN', 'wide')}${f('bankSwift', 'SWIFT')}
    ${t('paymentDetails', 'Other payment details')}${t('invoiceClosing', 'Closing line on invoices')}
  </div></div>
  <div class="panel ${einvOn(s) ? '' : 'hidden'}" id="einvSet"><h2>E-invoice (seller)</h2><div class="grid">
    ${f('sellerEaddr', 'Seller electronic address', '', 'text', 'e.g. 0235:1050181187')}${f('sellerEid', 'Seller legal registration ID')}
    <label class="f">Registration type<select data-s="legalRegType">${[['TL', 'TL Trade licence'], ['EID', 'EID Emirates ID'], ['PAS', 'PAS Passport'], ['CD', 'CD Cabinet decision']].map(([v, l]) => `<option value="${v}" ${(s.legalRegType || 'TL') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${f('txnType', 'Default transaction type code', '', 'text', '8 digits')}${f('payMeans', 'Default payment means code')}
  </div></div>
  <div class="panel"><h2>POS (counter sale)</h2>
    <div class="row" style="gap:24px;margin-bottom:12px">${c('posPricesIncludeVat', 'Counter prices include VAT', s.posPricesIncludeVat !== false)}${c('posAutoPrint', 'Print receipt automatically after each sale', !!s.posAutoPrint)}${c('sunmiSlip', 'Show "Print to Sunmi" on sales invoices, receipts and payment vouchers', !!s.sunmiSlip)}${c('custGroupsOn', 'Customer groups (chains with many outlets) and group statements', !!s.custGroupsOn)}${c('stockMgmt', 'Stock management (stock out for damaged, warranty, gift, scrap)', !!s.stockMgmt)}</div>
    <div class="grid" style="margin-bottom:12px">${f('custNoPrefix', 'Customer number prefix', '', 'text', 'e.g. UI gives UI10001, UI10002 … blank = no numbers')}${f('custNoStart', 'First customer number', '', 'number', 'default 10001')}</div>
    <div class="grid">${f('posCashAccount', 'Cash sales go to', '', 'text', 'default Cash')}${f('posCardAccount', 'Card and bank sales go to', '', 'text', 'default Bank')}
    <label class="f">Receipt paper<select data-s="posPaper"><option value="80" ${s.posPaper !== '58' ? 'selected' : ''}>80 mm</option><option value="58" ${s.posPaper === '58' ? 'selected' : ''}>58 mm</option></select></label>
    <label class="f">Text size<select data-s="posFont">${[['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']].map(([v, l]) => `<option value="${v}" ${(s.posFont || 'normal') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Copies per sale<select data-s="posCopies">${['1', '2', '3'].map(v => `<option ${String(s.posCopies || '1') === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${f('posFeed', 'Blank lines at the end', '', 'number', 'so the receipt clears the tear bar, 0 to 10')}
    ${c('posGps', 'Record the location (GPS) of each POS sale', s.posGps !== false)}
    <label class="f wide">Extra header text<span class="hint">below the company name, e.g. branch or opening hours</span><textarea data-s="posHeader" rows="2">${esc(s.posHeader || '')}</textarea></label>
    ${f('posFooter', 'Receipt footer', 'wide', 'text', 'e.g. Thank you. No refund without receipt.')}</div>
    <div class="row" style="gap:24px;margin-top:12px">${c('posBold', 'Bold text (darker print)', !!s.posBold)}${c('posShowLogo', 'Logo', s.posShowLogo !== false)}${c('posShowAddress', 'Address', s.posShowAddress !== false)}${c('posShowPhone', 'Phone', s.posShowPhone !== false)}${c('posShowBrand', '“Made with Basix” line', s.posShowBrand !== false)}</div>
    <p class="small muted">The TRN always prints on a tax invoice. Copies: the first is marked CUSTOMER COPY, the second SHOP COPY. A POS machine can use its own paper, text size and copies under POS &gt; Printer.</p>
    <div class="row"><button type="button" class="btn" id="posPrev">Preview receipt</button><button type="button" class="btn" id="posTest">Test print</button></div></div>
  <div class="panel" id="grocset"><h2>Grocery / retail shop</h2>
    <p class="small muted">Switch on what this shop needs. Each choice changes the POS and adds its report.</p>
    ${c('groceryMode', '<b>Grocery mode</b>: the POS opens ready to scan, and the cursor returns to the scan box after each item', !!s.groceryMode)}
    <div style="margin-left:22px">
    ${c('grocWeighed', 'Weighed items (kg): items marked "sold by weight" ask for the weight; scale barcodes (starting with 2) are read', !!s.grocWeighed)}
    ${c('grocHold', 'Hold and recall bills (serve the next customer while one waits)', !!s.grocHold)}
    ${c('grocCredit', 'Customer credit book: allow credit sales on the POS (monthly account customers)', s.grocCredit !== false)}
    ${c('grocLow', 'Low-stock alerts (set a reorder level on each item)', !!s.grocLow)}
    ${c('grocExpiry', 'Expiry dates (set the nearest expiry date on each item; report of items expiring soon)', !!s.grocExpiry)}
    <label class="f" style="max-width:260px">Number of counters<select data-s="grocCounters">${['1', '2', '3', '4', '5', '6', '8', '10'].map(v => `<option ${String(s.grocCounters || '1') === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <p class="small muted">With more than one counter, each POS machine chooses its counter (POS → Printer), and the day-end report shows each counter and cashier.</p></div></div>
  <div class="panel"><h2>Look</h2>
    <label class="f" style="max-width:340px">Screen look for this company<select data-s="look"><option value="" ${s.look !== 'classic' ? 'selected' : ''}>Standard (Ocean teal, menu across the top)</option><option value="classic" ${s.look === 'classic' ? 'selected' : ''}>Classic (side menu)</option></select></label>
    <label class="check" style="margin-top:8px"><input type="checkbox" data-s="dashDrill" ${s.dashDrill ? 'checked' : ''}> Dashboard: click a chart, bar or figure to see the entries behind it (customer → invoices → the invoice)</label>
    <p class="small muted">Changes only the screens of this company, for everyone who opens it. Classic keeps the old burgundy and sky-blue side menu. Invoices, vouchers and reports print the same as before. Press Save, then reload the page.</p></div>
  <div class="panel"><h2>LPO (purchase orders)</h2>
    <label class="check"><input type="checkbox" data-s="lpoOn" ${s.lpoOn ? 'checked' : ''}> Use LPO: order from suppliers, then convert the LPO to a purchase bill (stock comes in with the bill)</label>
    <div class="grid" style="margin-top:8px">${f('lpoPrefix', 'LPO number prefix', '', 'text', 'LPO-')}${f('lpoStart', 'First LPO number', '', 'number')}${f('lpoPayTerms', 'Default payment terms')}${f('lpoDeliveryPlace', 'Default delivery place')}${t('lpoTerms', 'Default terms printed on the LPO')}</div>
    <p class="small muted">Adds <b>Purchases → LPO</b>. Press Save, then reload the page.</p></div>
  <div class="panel"><h2>Bank reconciliation</h2>
    <label class="check"><input type="checkbox" data-s="bankRecOn" ${s.bankRecOn ? 'checked' : ''}> Use bank reconciliation, cheques (PDC) and card settlements</label>
    <p class="small muted">Adds <b>Accounts → Bank reconciliation</b> and <b>Cheques (PDC)</b>: upload a bank statement (Excel, CSV or PDF), match it to Basix entries, post the missing ones, and clear or bounce post-dated cheques. Press Save, then reload the page.</p></div>
  <div class="panel"><h2>Tally</h2>
    <label class="check"><input type="checkbox" data-s="tallySync" ${s.tallySync ? 'checked' : ''}> Send to Tally automatically</label>
    <div class="grid" style="margin-top:10px">${f('tallyCompany', 'Company name in Tally', 'wide', 'text', 'exactly as shown in TallyPrime')}${f('tallyFrom', 'Send entries from', '', 'date', 'earlier entries are not sent')}</div>
    ${S.admin ? `<label class="check" style="margin-top:10px"><input type="checkbox" data-s="tallyTwoWay" ${s.tallyTwoWay ? 'checked' : ''}> Two-way: bring entries made in Tally into Basix (purchase e-invoices received through Tally as ASP, and anything else entered in Tally)</label>
    <div class="grid" style="margin-top:6px">${f('tallyPullDays', 'Read Tally entries of the last (days)', '', 'number', 'default 60')}</div>` : ''}
    <p class="small muted">The Tally connector on the office Tally PC uploads new, changed and deleted entries about every 5 minutes.${s.tallyTwoWay ? ' With two-way on, it also reads Tally and brings in entries made there: purchase bills as purchases (they count in VAT 201), other vouchers as journals.' : ''}</p></div>
  ${vanSettingsBlock(s)}
  <div class="panel"><h2>Quotations</h2><div class="grid">
    ${f('quotePrefix', 'Number prefix')}${f('quoteStart', 'First number', '', 'number')}${f('quoteSuffix', 'Number suffix')}${f('quoteAttention', 'Default attention')}
    ${f('quoteFormat', 'Number format (replaces prefix / suffix)', '', 'text', 'e.g. RF/{MM}/{YY}/Q{N}')}${f('quoteFormatStart', 'Format: first number', '', 'number')}${f('quoteFormatStartYm', 'Format: first number is for month', '', 'month')}
    <p class="small muted full" style="grid-column:1/-1;margin:0">Number format: {MM} month, {YY} year, {YYYY} 4-digit year, {N} the running number. With {MM} the number starts from 1 again every month; "first number" is used only in the month chosen. Example RF/{MM}/{YY}/Q{N} gives RF/12/26/Q19, then RF/01/27/Q1 in January.</p>
    ${f('quoteSignName', 'Signed by')}${f('quoteSignTitle', 'Title')}${f('quoteSignPhone', 'Phone')}
    ${t('quoteTerms', 'Default terms')}${t('quoteClosing', 'Closing paragraph')}
  </div></div>
  <div class="formbar"><button class="btn primary" type="submit">Save settings</button></div></form>`;
  const prev = (k, url) => { s[k] = url; $(`#${k}Prev`, main).innerHTML = url ? `<img src="${esc(url)}" style="max-height:70px">` : '<span class="muted">None</span>'; S.dirty = true; };
  for (const k of ['logo', 'stamp']) $(`#${k}In`, main).onchange = async e => { const fl = e.target.files[0]; if (!fl) return; try { prev(k, await imageToDataUrl(fl, 420)); } catch (er) { toast(er.message, true); } };
  $$('[data-clear]', main).forEach(b => b.onclick = () => prev(b.dataset.clear, ''));
  if (s.letterhead) {   // letterhead (only companies we switch it on for)
    const L = s.letterhead = { ...s.letterhead }, mark = () => { S.dirty = true; };
    const jpg = fl => new Promise((res, rej) => { const u = URL.createObjectURL(fl), img = new Image(); img.onload = () => { const k = Math.min(1, 1240 / img.naturalWidth), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res({ url: c.toDataURL('image/jpeg', 0.86), mm: Math.round(c.height / c.width * 210 * 10) / 10 }); };
      img.onerror = () => rej(new Error('That image could not be opened.')); img.src = u; });
    const show = (k, url) => { $(`#lh${k}Prev`, main).innerHTML = url ? `<img src="${esc(url)}" style="max-width:100%;border:1px solid #ddd">` : '<span class="muted">None</span>'; };
    $('#lhOn', main).onchange = e => { L.on = e.target.checked; mark(); };
    $('#lhCo', main).onchange = e => { L.showCo = e.target.checked; mark(); };
    $('#lhH', main).oninput = e => { L.headMm = Number(e.target.value) || 43; mark(); };
    $('#lhF', main).oninput = e => { L.footMm = Number(e.target.value) || 30; mark(); };
    $('#lhHeadIn', main).onchange = async e => { const fl = e.target.files[0]; if (!fl) return; try { const r = await jpg(fl); L.head = r.url; L.headMm = r.mm; $('#lhH', main).value = r.mm; show('Head', r.url); mark(); } catch (er) { toast(er.message, true); } };
    $('#lhFootIn', main).onchange = async e => { const fl = e.target.files[0]; if (!fl) return; try { const r = await jpg(fl); L.foot = r.url; L.footMm = r.mm; $('#lhF', main).value = r.mm; show('Foot', r.url); mark(); } catch (er) { toast(er.message, true); } };
    $('#lhFootX', main).onclick = () => { L.foot = ''; show('Foot', ''); mark(); };
  }
  { const td = $('#trndoc', main); if (td) td.appendChild(docReadButton('📄 Read TRN certificate', 'trn', r => {
      const set = (k, v) => { const el = $(`[data-s="${k}"]`, main); if (el && v != null && v !== '') { if (el.type === 'checkbox') el.checked = !!v; else el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
      set('trn', r.trn); set('vatRegistered', true); if (r.effectiveDate) s.vatFrom = r.effectiveDate;
      if (r.legalName && s.companyName && r.legalName.toUpperCase().replace(/[^A-Z0-9]/g, '') !== String(s.companyName).toUpperCase().replace(/[^A-Z0-9]/g, '')) toast(`The certificate is for "${r.legalName}". Check it is this company.`, true);
      toast(`TRN ${r.trn}${r.effectiveDate ? `, VAT from ${r.effectiveDate.split('-').reverse().join('/')}` : ''}. Press Save to keep it.`);
    })); }
  $('#sf', main).addEventListener('input', e => { const k = e.target.dataset.s; if (!k) return; s[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (k === 'einvOn') $('#einvSet', main).classList.toggle('hidden', !e.target.checked); S.dirty = true; });
  $('#posPrev', main).onclick = () => testReceipt(s, true);
  $('#posTest', main).onclick = () => testReceipt(s);
  const redrawVans = () => { const box = $('#vanset', main); const tmp = document.createElement('div'); tmp.innerHTML = vanSettingsBlock(s); box.replaceWith(tmp.firstElementChild); bindVanSettings(main, s, redrawVans); };
  bindVanSettings(main, s, redrawVans);
  $('#sf', main).onsubmit = async e => {
    e.preventDefault();
    const vErr = checkVanSettings(s); if (vErr) return toast(vErr, true);
    if (s.tallySync && !String(s.tallyCompany || '').trim()) return toast('Enter the company name exactly as it appears in Tally.', true);
    if (s.trn && !/^\d{15}$/.test(String(s.trn).replace(/\s/g, ''))) return toast('TRN must be 15 digits.', true);
    if (s.vatRegistered && !s.trn) return toast('A VAT registered company needs its TRN.', true);
    s.trn = String(s.trn || '').replace(/\s/g, ''); s.emirate = s.emirate || ''; s.primary = true;
    try {
      await saveSettings(s);
      if (S.isManager && clean(s.companyName) && S.co.reg.preset_company !== s.companyName.toUpperCase()) {
        await sb.from('registers').update({ preset_company: s.companyName.toUpperCase() }).eq('key', S.co.key);
      }
      S.dirty = false; toast('Settings saved'); renderSettings(main);
    } catch (er) { toast(errMsg(er), true); }
  };
}

/* ====================== items ====================== */
/** Sale rate with 5% VAT added. */
const inclOf = rate => r2(num(rate) * 1.05);
export function renderItems(main) {
  const s = E.stockAt(S.co.docs, ''), vr = vatReg();
  const svc = E.itemsOf(S.co.docs).filter(i => i.d.kind === 'service').sort((a, b) => a.d.name.localeCompare(b.d.name));
  const sold = new Map(); if (svc.length) for (const x of E.liveDocs(S.co.docs)) if (x.d.type === 'sales') for (const l of [...(x.d.items || []), ...(x.d.lines || [])]) { const it = E.matchItem(l, svc); if (it) sold.set(it.id, (sold.get(it.id) || 0) + num(l.qty)); }
  const svcSold = x => r2(sold.get(x.id) || 0);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Items and stock</h1><p>Items with a pack (for example CTN of 12 KG) can be entered by packs on invoices.</p></div><div class="row"><button class="btn primary" id="newItem">New item</button></div></div>
  <div class="tablewrap"><table><thead><tr><th>Item</th><th>Code / barcode</th><th>Unit</th><th>Pack</th><th class="n">Sale rate</th>${vr ? '<th class="n">Sale rate incl. VAT</th>' : ''}<th class="n">Purchase rate</th><th class="n">In stock</th><th>In packs</th></tr></thead><tbody>
  ${s.rows.sort((a, b) => a.item.d.name.localeCompare(b.item.d.name)).map(r => `<tr class="click" data-id="${r.item.id}"><td>${esc(r.item.d.name)}${r.item.d.kind === 'packing' ? ' <span class="badge">packing</span>' : ''}</td><td>${esc([r.item.d.code, r.item.d.barcode].filter(Boolean).join(' / '))}</td><td>${esc(r.item.d.unit || '')}</td><td>${r.item.d.altUnit ? `${esc(r.item.d.altUnit)} of ${esc(r.item.d.altFactor)}` : ''}</td><td class="n">${num(r.item.d.saleRate) ? fmt(r.item.d.saleRate) : ''}</td>${vr ? `<td class="n">${num(r.item.d.saleRate) ? fmt(inclOf(r.item.d.saleRate)) : ''}</td>` : ''}<td class="n">${num(r.item.d.purchaseRate) ? fmt(r.item.d.purchaseRate) : ''}</td><td class="n">${r.qty}</td><td>${esc(E.packText(r.qty, r.item.d))}</td></tr>`).join('') || (svc.length ? '' : '<tr><td colspan="${vr ? 9 : 8}" class="muted">No items yet. Service businesses can skip this; invoices work with free-text lines.</td></tr>')}
  ${svc.map(x => `<tr class="click" data-id="${x.id}"><td>${esc(x.d.name)} <span class="badge blue">service</span></td><td>${esc([x.d.code, x.d.barcode].filter(Boolean).join(' / '))}</td><td>${esc(x.d.unit || '')}</td><td></td><td class="n">${num(x.d.saleRate) ? fmt(x.d.saleRate) : ''}</td>${vr ? `<td class="n">${num(x.d.saleRate) ? fmt(inclOf(x.d.saleRate)) : ''}</td>` : ''}<td class="n">${num(x.d.purchaseRate) ? fmt(x.d.purchaseRate) : ''}</td><td class="n muted">—</td><td class="small muted">Service · ${svcSold(x)} sold</td></tr>`).join('')}
  </tbody></table></div>
  <p class="small muted">Services (fitting, alignment, puncture repair, air filling) are sold on invoices like any item but never hold stock. ${st().stockMgmt ? `Damaged, warranty, gift or scrap stock goes out on <a data-link href="${base()}/stock-manage">Stock management</a>.` : ''}</p>`;
  $('#newItem', main).onclick = () => itemDialog(main, null);
  $$('tr[data-id]', main).forEach(tr => tr.onclick = () => itemDialog(main, S.co.byId.get(tr.dataset.id)));
}
export function itemDialog(main, x, opts = {}) {
  const d = x ? { ...x.d } : { type: 'item', kind: 'product', costRate: opts.cost || '', packingItemId: '', packingPerUnit: '', name: opts.prefill || '', code: '', barcode: '', posPrice: '', posPackPrice: '', unit: opts.unit || 'PCS', altUnit: '', altFactor: '', openQty: 0, openRate: 0, saleRate: opts.sale || '', purchaseRate: opts.cost || '', reorder: 0 };
  const f = (k, l, type = 'text', cls = '') => `<label class="f ${cls}">${l}<input type="${type}" step="any" data-k="${k}" value="${esc(d[k] ?? '')}"></label>`;
  const packs = E.itemsOf(S.co.docs).filter(i => i.d.kind === 'packing' && (!x || i.id !== x.id));
  const m = modal(`<h2>${x ? 'Edit item' : 'New item'}</h2><div class="grid">${f('name', 'Name', 'text', 'full')}
    <label class="f">Kind<select data-k="kind"><option value="product" ${d.kind !== 'packing' && d.kind !== 'service' ? 'selected' : ''}>Product (stock)</option><option value="service" ${d.kind === 'service' ? 'selected' : ''}>Service (no stock)</option><option value="packing" ${d.kind === 'packing' ? 'selected' : ''}>Packing material</option></select></label>
    ${f('costRate', 'Cost per unit (for stock value)', 'number')}
    <label class="f">Packing used<select data-k="packingItemId"><option value="">None</option>${packs.map(p => `<option value="${p.id}" ${d.packingItemId === p.id ? 'selected' : ''}>${esc(p.d.name)}</option>`).join('')}</select></label>
    ${f('packingPerUnit', 'Packing per unit produced', 'number')}${f('code', 'Code')}<label class="f ">Unit<input type="text" list="dl-units" placeholder="Select or type" data-k="unit" value="${esc(d.unit ?? '')}"><datalist id="dl-units">${UNITS.map(u => `<option value="${esc(u)}">`).join('')}</datalist></label>
    ${f('altUnit', 'Pack name', 'text')}${f('altFactor', 'Units per pack', 'number')}${f('openQty', 'Opening quantity (units)', 'number')}${f('openRate', 'Opening rate', 'number')}
    ${f('barcode', 'Barcode')}${st().grocWeighed ? `<label class="f">Sold by weight<select data-k="byWeight"><option value="" ${d.byWeight ? '' : 'selected'}>No (per piece)</option><option value="1" ${d.byWeight ? 'selected' : ''}>Yes: ask the weight (kg)</option></select></label>` : ''}${st().grocLow ? f('reorderLevel', 'Reorder level (low-stock alert)', 'number') : ''}${st().grocExpiry ? `<label class="f">Nearest expiry date<input type="date" data-k="expiry" value="${esc(d.expiry || '')}"></label>` : ''}${f('posPrice', 'Counter (POS) price per unit', 'number')}${f('posPackPrice', 'Counter price per pack', 'number')}${f('saleRate', 'Sale rate (invoices, before VAT)', 'number')}${vatReg() ? `<label class="f">Sale rate incl. VAT 5%<input type="number" step="any" id="srIncl" value="${num(d.saleRate) ? inclOf(d.saleRate) : ''}"></label>` : ''}${f('purchaseRate', 'Purchase rate', 'number')}${f('reorder', 'Reorder level', 'number')}</div>
    <div class="row" style="justify-content:flex-end;margin-top:16px">${x ? '<button class="btn danger" data-del>Delete</button><span style="flex:1"></span>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save item</button></div>`, { wide: true });
  { const bc = m.el.querySelector('[data-k="barcode"]'); if (bc) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.textContent = '📷 Scan'; b.style.marginTop = '4px';
    b.onclick = async () => { const { openScanner } = await import('./camscan.js'); openScanner({ title: 'Scan the product barcode', onCode: c => { bc.value = c; bc.dispatchEvent(new Event('input', { bubbles: true })); } }); }; bc.after(b); } }
  const sr = m.el.querySelector('[data-k="saleRate"]'), si = m.el.querySelector('#srIncl');
  if (si) { // either box can be typed; the other follows. Sale rate is kept to 4 decimals so the VAT-inclusive price comes back exact.
    sr.oninput = () => { si.value = sr.value === '' ? '' : inclOf(sr.value); };
    si.oninput = () => { sr.value = si.value === '' ? '' : Math.round(num(si.value) / 1.05 * 10000) / 10000; };
  }
  m.el.querySelector('[data-ok]').onclick = async () => {
    $$('[data-k]', m.el).forEach(i => { d[i.dataset.k] = i.type === 'number' ? (i.value === '' ? '' : num(i.value)) : clean(i.value); });
    if (d.packingItemId && !(num(d.packingPerUnit) > 0)) d.packingPerUnit = 1;
    if (!d.name) return toast('Enter the item name.', true);
    if (d.altUnit && !(num(d.altFactor) > 0)) return toast('Enter how many units are in one pack.', true);
    const dup = E.itemsOf(S.co.docs).find(i => i.id !== (x && x.id) && keyOf(i.d.name) === keyOf(d.name));
    if (dup) return toast('An item with this name already exists.', true);
    try { await saveDoc(x ? x.id : 'it_' + newId(), d, x ? x.version : null); m.close(); toast('Item saved'); if (opts.onSaved) opts.onSaved(d.name); else renderItems(main); } catch (e) { toast(errMsg(e), true); }
  };
  const del = m.el.querySelector('[data-del]');
  if (del) del.onclick = async () => { if (!(await confirmBox(`Delete ${esc(d.name)}? Past invoices keep their lines.`, 'Delete', true))) return; try { await patchDoc(x.id, { deleted: true }); m.close(); renderItems(main); } catch (e) { toast(errMsg(e), true); } };
}

/* ====================== ledgers ====================== */
export function renderLedgers(main) {
  const c = ctx(), bal = E.ledgerBalances(c, '', '');
  const openings = st().openings || {};
  const openOf = n => num((Object.entries(openings).find(([k]) => keyOf(k) === keyOf(n)) || [])[1]);
  const all = [...c.ledgers.values()].sort((a, b) => E.GROUPS.findIndex(g => g.name === a.group) - E.GROUPS.findIndex(g => g.name === b.group) || a.name.localeCompare(b.name));
  // many customers (e.g. 1,000+ van customers) make this table too heavy: they are hidden here unless asked for, and kept on Customers and suppliers
  const nParty = all.filter(L => PARTY_GROUPS.includes(L.group)).length, hideParties = nParty > 150 && !S.ledgerShowParties;
  const list = hideParties ? all.filter(L => !PARTY_GROUPS.includes(L.group)) : all;
  const sumOpen = r2(all.reduce((s, L) => s + openOf(L.name), 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Ledgers</h1><p>Groups decide where each ledger appears in the Trial Balance, P&amp;L and Balance Sheet. Ledgers marked “auto” were grouped from how they are used; check them once.</p></div>
    <div class="row"><button class="btn" id="addB">+ Bank account</button><button class="btn" id="addL">Add ledger</button><button class="btn primary" id="saveL">Save changes</button></div></div>
  ${Math.abs(sumOpen) > 0.004 ? `<div class="note warn">Opening balances differ by ${drcr(sumOpen)}. The difference shows under Capital as “${E.DIFF}”.</div>` : ''}
  <div class="row" style="margin-bottom:10px;gap:12px;align-items:center"><input id="lf" placeholder="Filter ledgers…" style="max-width:300px">
    ${nParty > 150 ? `<label class="check"><input type="checkbox" id="lsp" ${hideParties ? '' : 'checked'}> Show the ${nParty} customer and supplier ledgers</label><span class="muted small">${hideParties ? `Customers and suppliers are on <a data-link href="${base()}/parties">Customers and suppliers</a>.` : ''}</span>` : ''}</div>
  <div class="tablewrap"><table><thead><tr><th>Ledger</th><th>Group</th><th class="n" style="width:150px">Opening</th><th style="width:80px">Dr/Cr</th><th class="n">Closing (all dates)</th></tr></thead><tbody>
  ${list.map(L => { const o = openOf(L.name), b = bal.get(keyOf(L.name)); return `<tr data-name="${esc(L.name)}"><td><a data-link href="${base()}/reports/ledger?name=${encodeURIComponent(L.name)}">${esc(L.name)}</a>${L.fixed ? '' : ' <span class="badge amber">auto</span>'}${PARTY_GROUPS.includes(L.group) ? ` <button class="btn sm" type="button" data-pd title="Legal name, TRN, address, terms, credit limit">${partyOf(L.name) ? 'Details' : 'Add details'}</button>` : ''}</td>
    <td><select data-g>${E.GROUPS.map(g => `<option ${g.name === L.group ? 'selected' : ''}>${g.name}</option>`).join('')}</select></td>
    <td><input type="number" step="0.01" data-o value="${o ? Math.abs(o) : ''}"></td><td><select data-dc><option ${o >= 0 ? 'selected' : ''}>Dr</option><option ${o < 0 ? 'selected' : ''}>Cr</option></select></td>
    <td class="n">${drcr(b ? b.close : o)}</td></tr>`; }).join('')}
  </tbody></table></div>`;
  const lsp = $('#lsp', main); if (lsp) lsp.onchange = e => { if (S.dirty) { e.target.checked = !e.target.checked; return toast('Save your changes in this table first.', true); } S.ledgerShowParties = e.target.checked; renderLedgers(main); };
  $('#lf', main).oninput = e => { const q = keyOf(e.target.value); $$('tr[data-name]', main).forEach(tr => tr.classList.toggle('hidden', q && !keyOf(tr.dataset.name).includes(q))); };
  $('table', main).addEventListener('input', () => { S.dirty = true; });
  $$('[data-pd]', main).forEach(b => b.onclick = () => {
    if (S.dirty) return toast('Save your changes in this table first, then open the details.', true);
    const n = b.closest('tr').dataset.name, L = c.ledgers.get(keyOf(n));
    partyDialog({ name: L.name, group: L.group, onSaved: () => renderLedgers(main) });
  });
  $('#addB', main).onclick = () => { if (S.dirty) return toast('Save your changes in this table first.', true); bankDialog({ onSaved: () => renderLedgers(main) }); };
  $$('tr[data-name]', main).forEach(tr => { const L = c.ledgers.get(keyOf(tr.dataset.name)); if (!L || L.group !== 'Cash & bank' || /cash|petty/i.test(L.name)) return;
    const td = tr.querySelector('td'), bk = (st().bankAccounts || {})[L.name];
    td.insertAdjacentHTML('beforeend', ` <button class="btn sm" data-bk title="Bank details, IBAN, bank letter">${bk ? '🏦 ' + (bk.showOnInvoice ? 'on invoice' : 'details') : '🏦 add IBAN'}</button>`);
    td.querySelector('[data-bk]').onclick = e => { e.preventDefault(); if (S.dirty) return toast('Save your changes in this table first.', true); bankDialog({ name: L.name, onSaved: () => renderLedgers(main) }); }; });
  $('#addL', main).onclick = () => {
    const m = modal(`<h2>Add ledger</h2><div class="grid"><label class="f full">Name<input id="nl" autofocus></label><label class="f full">Group<select id="ng">${E.GROUPS.map(g => `<option>${g.name}</option>`).join('')}</select></label></div><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="okL">Add ledger</button></div>`);
    $('#okL', m.el).onclick = async () => {
      const n = clean($('#nl', m.el).value); if (!n) return toast('Enter a name.', true);
      if ($('#ng', m.el).value === 'Cash & bank' && !/cash|petty/i.test(n)) { m.close(); return bankDialog({ prefill: n, onSaved: () => renderLedgers(main) }); }   // bank accounts need their IBAN
      if (c.ledgers.has(keyOf(n))) return toast('That ledger already exists.', true);
      const s = { ...st(), ledgers: { ...(st().ledgers || {}), [n]: $('#ng', m.el).value } };
      try {
        await saveSettings(s); m.close(); toast('Ledger added'); renderLedgers(main);
        if ($('#ng', m.el).value === 'Receivables' && await confirmBox(`Does <b>${esc(n)}</b> have a monthly bill?<br><span class="small">Yes opens the customer details to set the bill date (1st, 15th or last day) and amount.</span>`, 'Yes, monthly bill'))
          partyDialog({ name: n, group: 'Receivables', newSide: 'customer', monthly: true, onSaved: () => renderLedgers(main) });
      } catch (e) { toast(errMsg(e), true); }
    };
  };
  $('#saveL', main).onclick = async () => {
    const ledgers = { ...(st().ledgers || {}) }, shown = new Set($$('tr[data-name]', main).map(tr => keyOf(tr.dataset.name)));
    const op = Object.fromEntries(Object.entries(st().openings || {}).filter(([k]) => !shown.has(keyOf(k))));   // openings of hidden ledgers are kept
    for (const tr of $$('tr[data-name]', main)) {
      const n = tr.dataset.name, g = $('[data-g]', tr).value, L = c.ledgers.get(keyOf(n));
      const existing = Object.keys(ledgers).find(k => keyOf(k) === keyOf(n));
      if (L.fixed || g !== L.group || existing) ledgers[existing || n] = g;
      const v = num($('[data-o]', tr).value); if (v) op[n] = $('[data-dc]', tr).value === 'Dr' ? r2(v) : -r2(v);
    }
    try { await saveSettings({ ...st(), ledgers, openings: op }); S.dirty = false; toast('Ledgers saved'); renderLedgers(main); } catch (e) { toast(errMsg(e), true); }
  };
}

/* ====================== cost centres ====================== */
export function renderCostCentres(main) {
  const list = (st().costCentres || []).map(x => typeof x === 'string' ? x : x.name).filter(Boolean);
  const used = new Map(); for (const { d } of ctx().acc) if (d.costCentre) used.set(d.costCentre, (used.get(d.costCentre) || 0) + 1);
  const all = [...new Set([...list, ...used.keys()])].sort();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Cost centres</h1><p>${ccOn() ? 'Pick a cost centre on any sale, bill, payment or journal. The Cost centre report shows income and expenses for each.' : 'Cost centres are off. Switch them on in Settings to use them on entries.'}</p></div></div>
  <div class="panel"><div class="row"><input id="ccn" placeholder="New cost centre, e.g. Project Al Nuaimiya" style="max-width:360px"><button class="btn primary" id="cca">Add cost centre</button></div></div>
  <div class="tablewrap"><table><thead><tr><th>Cost centre</th><th class="n">Entries</th><th></th></tr></thead><tbody>
  ${all.map(n => `<tr><td>${esc(n)}</td><td class="n">${used.get(n) || 0}</td><td>${used.get(n) ? '' : `<button class="btn sm ghost" data-rm="${esc(n)}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None yet.</td></tr>'}
  </tbody></table></div>`;
  const savel = async l => { try { await saveSettings({ ...st(), costCentres: l }); renderCostCentres(main); } catch (e) { toast(errMsg(e), true); } };
  $('#cca', main).onclick = () => { const n = clean($('#ccn', main).value); if (n && !all.includes(n)) savel([...list, n]); };
  $$('[data-rm]', main).forEach(b => b.onclick = () => savel(list.filter(x => x !== b.dataset.rm)));
}

/* ====================== backups ====================== */
export function renderBackups(main) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Backups</h1><p>A backup file holds this company’s settings and every entry. Keep one each month outside the portal.</p></div></div>
  <div class="panel"><h2>Download a backup</h2><label class="check"><input type="checkbox" id="withFiles"> Include attached bills (larger file)</label>
    <div style="margin-top:12px"><button class="btn primary" id="dl">Download backup</button></div></div>
  <div class="panel"><h2>Restore a backup</h2>${S.admin ? `<p>Restoring adds the entries from the file and replaces entries with the same ID. Nothing else is deleted.</p>
    <label class="btn" for="rf">Choose backup file</label><input type="file" id="rf" accept=".json,application/json" class="hidden"><div id="rprev"></div>` : '<p class="muted">Only your administrator can restore backups. Send the file to them if you need one restored.</p>'}</div>`;
  $('#dl', main).onclick = async () => {
    const b = $('#dl', main); b.disabled = true; b.textContent = 'Preparing…';
    try {
      let files = [];
      if ($('#withFiles', main).checked) {
        for (let from = 0; ; from += 200) {
          const { data, error } = await sb.from('files').select('path,id,data').eq('register_key', S.co.key).like('path', dataPath() + '/%').range(from, from + 199);
          if (error) throw error; files.push(...data); if (data.length < 200) break;
        }
      }
      const posDocs = [];
      for (let from = 0; ; from += 1000) { const { data, error } = await sb.from('docs').select('id,data').eq('register_key', S.co.key).eq('path', posPath()).range(from, from + 999); if (error) throw error; posDocs.push(...data); if (data.length < 1000) break; }
      const out = { app: 'Basix', format: 1, posDocs, exportedAt: new Date().toISOString(), exportedBy: S.user.email, register: S.co.reg, registry: { id: S.co.cid, data: st() }, path: dataPath(), docs: S.co.docs.map(x => ({ id: x.id, data: x.d })), files };
      download(`Basix-${S.co.key}-${today()}.json`, JSON.stringify(out), 'application/json'); toast('Backup downloaded');
    } catch (e) { toast(errMsg(e), true); } finally { b.disabled = false; b.textContent = 'Download backup'; }
  };
  const rf = $('#rf', main);
  if (rf) rf.onchange = async () => {
    const file = rf.files[0]; if (!file) return;
    let j; try { j = JSON.parse(await file.text()); } catch (_) { return toast('That file is not an Basix backup.', true); }
    if (!j || !Array.isArray(j.docs)) return toast('That file is not an Basix backup.', true);
    const other = j.register && j.register.key !== S.co.key;
    $('#rprev', main).innerHTML = `<div class="note ${other ? 'warn' : ''}" style="margin-top:12px">Backup of <b>${esc(j.registry?.data?.companyName || j.register?.name || 'unknown')}</b> from ${fdate((j.exportedAt || '').slice(0, 10))}: ${j.docs.length} entries${(j.files || []).length ? `, ${j.files.length} file parts` : ''}.${other ? ` It belongs to another company; restoring copies it into ${esc(coName())}.` : ''}</div>
      <label class="check"><input type="checkbox" id="rset"> Also restore settings (name, TRN, logo)</label><div style="margin-top:12px"><button class="btn primary" id="rgo">Restore ${j.docs.length} entries</button></div>`;
    $('#rgo', main).onclick = async () => {
      if (!(await confirmBox(`Restore ${j.docs.length} entries into ${esc(coName())}?`, 'Restore'))) return;
      try {
        await insertMany(j.docs.filter(d => d && d.id && d.data).map(d => ({ register_key: S.co.key, path: dataPath(), id: d.id, data: d.data })));
        if ((j.posDocs || []).length) await insertMany(j.posDocs.map(d => ({ register_key: S.co.key, path: posPath(), id: d.id, data: d.data })));
        const oldPath = j.path || '';
        const fr = (j.files || []).map(f => ({ register_key: S.co.key, path: oldPath ? f.path.replace(oldPath, dataPath()) : f.path, id: f.id, data: f.data }));
        for (let i = 0; i < fr.length; i += 20) { const { error } = await sb.from('files').upsert(fr.slice(i, i + 20), { onConflict: 'register_key,path,id' }); if (error) throw error; }
        if ($('#rset', main).checked && j.registry && j.registry.data) await saveSettings({ ...j.registry.data });
        toast('Backup restored'); invalidate(); go(base());
      } catch (e) { toast(errMsg(e), true); }
    };
  };
}

/* ====================== CSV import ====================== */
const COLS = ['type', 'date', 'number', 'party', 'party_trn', 'party_emirate', 'account', 'mode', 'cash_account', 'net', 'vat_rate', 'vat', 'total', 'debit', 'credit', 'description', 'cost_centre'];
const SAMPLE = [COLS,
  ['sales', '2026-10-01', '1001', 'Al Noor Trading LLC', '100000000000003', 'DUBAI', 'Sales', '', '', '1000', '5', '50', '1050', '', '', 'October services', ''],
  ['purchase', '01/10/2026', 'INV-778', 'ENOC', '', 'AJMAN', 'Fuel', 'Cash', 'Cash', '200', '5', '10', '210', '', '', 'Diesel', ''],
  ['receipt', '2026-10-05', '1', 'Al Noor Trading LLC', '', '', '', 'Bank transfer', 'WIO Bank', '', '', '', '1050', '', '', 'Against 1001', ''],
  ['payment', '2026-10-06', '1', 'Office rent', '', '', 'Rent', 'Cash', 'Cash', '', '', '', '3000', '', '', 'October rent', ''],
  ['journal', '2026-10-31', '1', '', '', '', 'Salary', '', '', '', '', '', '', '5000', '', 'Salary October', ''],
  ['journal', '2026-10-31', '1', '', '', '', 'Salary payable', '', '', '', '', '', '', '', '5000', 'Salary October', ''],
];
const isoOf = s => { s = clean(s); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };

export function renderImport(main) {
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Import entries</h1><p>Bring entries from Excel or another system into ${esc(coName())}. Entries already in the portal stay as they are.</p></div></div>
  <div class="panel"><h2>Steps</h2><ol>
    <li>Press <b>Download CSV template</b>.</li><li>Open it in Excel, keep the first row, and type one row per entry. Journals and contra use one row per ledger line with the same number and date.</li>
    <li>In Excel use <b>File → Save As → CSV UTF-8</b>.</li><li>Press <b>Choose CSV file</b> below, check the preview, then press <b>Import entries</b>.</li></ol>
    <div class="row"><button class="btn" id="tpl">Download CSV template</button><label class="btn primary" for="cf">Choose CSV file</label><input id="cf" type="file" accept=".csv,text/csv" class="hidden"></div></div>
  <div id="prev"></div>`;
  $('#tpl', main).onclick = () => download('Basix-import-template.csv', E.toCsv(SAMPLE), 'text/csv');
  $('#cf', main).onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    const rows = E.parseCsv(await file.text()); if (rows.length < 2) return toast('The file has no entries.', true);
    const head = rows[0].map(h => keyOf(h).replace(/\s+/g, '_'));
    const miss = ['type', 'date'].filter(c => !head.includes(c)); if (miss.length) return toast(`Missing columns: ${miss.join(', ')}. Use the template.`, true);
    const get = (r, c) => { const i = head.indexOf(c); return i < 0 ? '' : clean(r[i]); };
    const errs = [], groups = new Map();
    rows.slice(1).forEach((r, n) => {
      const line = n + 2, type = keyOf(get(r, 'type')), date = isoOf(get(r, 'date'));
      if (!E.TYPES[type] || type === 'quotation' || type === 'delivery') return errs.push(`Row ${line}: type must be sales, purchase, receipt, payment, journal or contra.`);
      if (!date) return errs.push(`Row ${line}: date not understood (use 2026-10-31 or 31/10/2026).`);
      const k = ['journal', 'contra'].includes(type) ? `${type}|${get(r, 'number')}|${date}` : `row${line}`;
      if (!groups.has(k)) groups.set(k, { type, date, rows: [], line });
      groups.get(k).rows.push(r);
    });
    const docs = [], existing = new Set(E.liveDocs(S.co.docs).map(x => [x.d.type, keyOf(x.d.number), keyOf(x.d.party), x.d.date].join('|')));
    let dups = 0;
    for (const g of groups.values()) {
      const r = g.rows[0], d = { type: g.type, date: g.date, number: get(r, 'number'), description: get(r, 'description'), costCentre: get(r, 'cost_centre'), imported: 'csv', reviewed: !!S.admin && !rpReviewOn(g.type), enteredByFirm: !!S.admin, deleted: false, items: [], lines: [], allocations: [] };
      if (['journal', 'contra'].includes(g.type)) {
        d.lines = g.rows.map(x => ({ account: get(x, 'account'), debit: r2(num(get(x, 'debit'))), credit: r2(num(get(x, 'credit'))) }));
        const dr = r2(d.lines.reduce((s, l) => s + l.debit, 0)), cr = r2(d.lines.reduce((s, l) => s + l.credit, 0));
        if (Math.abs(dr - cr) > 0.004 || !dr) { errs.push(`Row ${g.line}: ${g.type} ${d.number} does not balance (${fmt(dr)} / ${fmt(cr)}).`); continue; }
        d.net = d.total = dr; d.vat = 0;
      } else {
        Object.assign(d, { party: get(r, 'party'), partyTrn: get(r, 'party_trn').replace(/\D/g, ''), partyEmirate: E.emirateOf(get(r, 'party_emirate')), account: get(r, 'account'), mode: get(r, 'mode'), cashAccount: get(r, 'cash_account') });
        if (d.mode && !['Cash', 'Bank transfer', 'Card', 'Cheque'].includes(d.mode)) d.mode = /bank|transfer/i.test(d.mode) ? 'Bank transfer' : /card/i.test(d.mode) ? 'Card' : /cheque|check/i.test(d.mode) ? 'Cheque' : /cash/i.test(d.mode) ? 'Cash' : '';
        const rate = keyOf(get(r, 'vat_rate')); d.rate = ['5', '0', 'exempt', 'none'].includes(rate) ? rate : (vatReg() ? '5' : 'none');
        let net = num(get(r, 'net')), vat = num(get(r, 'vat')), total = num(get(r, 'total'));
        if (g.type === 'sales' || g.type === 'purchase') {
          if (!net && total) net = r2(total - vat); if (!get(r, 'vat') && d.rate === '5') vat = r2(net * 0.05); if (!total) total = r2(net + vat);
          if (!d.party) { errs.push(`Row ${g.line}: ${g.type} needs a party.`); continue; }
          d.status = E.settleOf(d) ? 'paid' : 'unpaid';
        } else { if (!total) total = net; net = r2(total - vat); if (!d.mode) d.mode = 'Cash'; }
        if (!(total > 0)) { errs.push(`Row ${g.line}: amount missing.`); continue; }
        Object.assign(d, { net: r2(net), vat: r2(vat), total: r2(total) });
      }
      const sig = [d.type, keyOf(d.number), keyOf(d.party), d.date].join('|');
      if (d.number && existing.has(sig)) { dups++; continue; }
      d.createdAt = d.updatedAt = new Date().toISOString();
      docs.push({ register_key: S.co.key, path: dataPath(), id: 'im_' + newId() + docs.length, data: d });
    }
    const cnt = t => docs.filter(x => x.data.type === t).length;
    $('#prev', main).innerHTML = `<div class="panel"><h2>Preview</h2><p>${docs.length} entries ready: ${Object.keys(E.TYPES).filter(cnt).map(t => `${cnt(t)} ${E.TYPES[t].plural.toLowerCase()}`).join(', ') || 'none'}.${dups ? ` ${dups} already in the portal will be skipped.` : ''}</p>
      ${errs.length ? `<div class="note err"><b>${errs.length} rows need fixing</b> and will not be imported:<br>${errs.slice(0, 15).map(esc).join('<br>')}${errs.length > 15 ? '<br>…' : ''}</div>` : ''}
      ${docs.length ? `<div class="tablewrap"><table><thead><tr><th>Type</th><th>Date</th><th>No.</th><th>Party / ledgers</th><th class="n">Total</th></tr></thead><tbody>${docs.slice(0, 12).map(x => `<tr><td>${x.data.type}</td><td>${fdate(x.data.date)}</td><td>${esc(x.data.number)}</td><td>${esc(x.data.party || x.data.lines.map(l => l.account).join(', '))}</td><td class="n">${fmt(x.data.total)}</td></tr>`).join('')}</tbody></table></div>
      <div style="margin-top:12px"><button class="btn primary" id="imp">Import entries</button></div>` : ''}</div>`;
    const ib = $('#imp', main);
    if (ib) ib.onclick = async () => { ib.disabled = true; ib.textContent = 'Importing…'; try { await insertMany(docs); toast(`${docs.length} entries imported`); go(base() + '/reports/daybook'); } catch (er) { toast(errMsg(er), true); ib.disabled = false; ib.textContent = 'Import entries'; } };
  };
}

/* ====================== Tally ====================== */
export function renderTally(main) {
  const c = ctx(), P = S.period;
  const n = c.acc.filter(({ d }) => E.TYPES[d.type].tally && (!P.from || d.date >= P.from) && (!P.to || d.date <= P.to)).length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Export to Tally</h1><p>Creates XML files that TallyPrime and Tally.ERP 9 import directly.</p></div></div>
  ${periodBar()}
  <div id="autotally"></div>
  <div class="panel"><h2>Manual export</h2><p><b>${n}</b> vouchers in this period.</p><div class="row"><button class="btn" id="tm">Download ledgers XML</button><button class="btn primary" id="tv">Download vouchers XML</button></div></div>
  <div class="panel"><h2>Import into Tally</h2><ol>
    <li>In Tally, open the company with exactly this name: <b>${esc(coName())}</b>. Create it first if needed.</li>
    <li>TallyPrime: press <b>Alt+O</b> (Import) → <b>Masters</b>. Tally.ERP 9: <b>Gateway of Tally → Import Data → Masters</b>.</li>
    <li>Enter the full path of the ledgers XML file, set <b>Behaviour of import</b> to <b>Combine opening balance</b>, press <b>Enter</b> to import.</li>
    <li>Then import <b>Transactions</b> (TallyPrime) or <b>Vouchers</b> (Tally.ERP 9) with the vouchers XML file.</li>
    <li>Check the Tally trial balance against <a data-link href="${base()}/reports/trial-balance">Basix Trial Balance</a> for the same dates.</li></ol>
    <p class="muted small">VAT goes to the ledgers “${E.VAT_OUT}” and “${E.VAT_IN}” under Duties &amp; Taxes. Credit sales and bills carry bill-wise references so Tally’s outstanding reports match.</p></div>`;
  bindPeriod(main, () => renderTally(main));
  autoPanel($('#autotally', main));
  const name = coName(), tag = `${S.co.key}-${P.from || 'start'}-to-${P.to || 'end'}`;
  $('#tm', main).onclick = () => download(`Tally-ledgers-${S.co.key}.xml`, E.tallyMastersXml(c, name), 'application/xml');
  $('#tv', main).onclick = () => { const r = E.tallyVouchersXml(c, name, P.from, P.to, S.co.key); download(`Tally-vouchers-${tag}.xml`, r.xml, 'application/xml'); toast(`${r.count} vouchers exported`); };
}
