// Customer and supplier details for Receivables and Payables ledgers: legal and trade name, TRN (format checked),
// address, emirate, country, phone, email, contact person, payment terms, credit limit and opening balance with date.
// Stored as docs rows with data.type = 'party' in the company's data path (same security rules as items and entries;
// supabase-setup/8_party_details.sql checks every field again in the database). data.name is the ledger name the
// entries use, so it never changes. The opening amount stays in Settings → openings (the one place every report reads);
// the party row keeps its date.
import { CURRENCIES, aedRate } from './fx.js';
import { S, E, $, $$, esc, fmt, fmtz, fdate, drcr, today, newId, toast, confirmBox, errMsg, modal, download,
  ctx, st, vatReg, coName, saveDoc, patchDoc, saveSettings } from './core.js';
import { base, go, periodBar, bindPeriod, tableCsv } from './ui.js';
import { vansOf } from './vans.js';
import { priceSection, bindPriceSection, readPriceSection } from './prices.js';
import { pdfButtons, bindPdf, pdfName } from './voucherpdf.js';

const { num, r2, clean, keyOf } = E;
export const PARTY_GROUPS = ['Receivables', 'Payables'];
/** statements: "Sales, Output VAT" reads as just "Sales" */
export const noVat = t => String(t || '').split(/,\s*/).filter(x => !/\b(output|input) vat\b/i.test(x)).join(', ') || String(t || '');
export const UAE = 'United Arab Emirates';
const COUNTRIES = [UAE, 'Saudi Arabia', 'Oman', 'Qatar', 'Bahrain', 'Kuwait', 'India', 'Pakistan', 'Bangladesh', 'Sri Lanka', 'Philippines',
  'Egypt', 'Jordan', 'Lebanon', 'Iran', 'Turkey', 'China', 'Hong Kong', 'Singapore', 'Malaysia', 'United Kingdom', 'Germany', 'Italy',
  'France', 'Netherlands', 'United States', 'Canada', 'Australia', 'South Africa', 'Kenya'];
const TERMS = [['', 'Not set'], ['0', 'Due on receipt'], ['7', '7 days'], ['15', '15 days'], ['30', '30 days'], ['45', '45 days'], ['60', '60 days'], ['90', '90 days'], ['custom', 'Other (days)']];

/* ---------------- rules shared with the invoice form ---------------- */
export const isUAE = c => !clean(c) || /^(united arab emirates|uae|u\.?a\.?e\.?)$/i.test(clean(c));
/** TRN format check. UAE: exactly 15 digits (spaces and dashes are ignored); a TRN that does not start with 100
 *  is allowed after a warning. Outside the UAE: the foreign tax number, letters, digits and dashes, up to 20. */
export function trnCheck(raw, country) {
  const v = String(raw ?? '').trim();
  if (!v) return { ok: true, value: '' };
  if (!isUAE(country)) {
    const t = v.toUpperCase().replace(/\s+/g, '');
    return /^[A-Z0-9-]{1,20}$/.test(t) ? { ok: true, value: t } : { ok: false, msg: 'Tax number: letters, digits and dashes only, up to 20 characters.' };
  }
  const d = v.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(d)) return { ok: false, msg: 'TRN must contain digits only.' };
  if (d.length !== 15) return { ok: false, msg: `TRN must be exactly 15 digits. This one has ${d.length}.` };
  if (!d.startsWith('100')) return { ok: true, value: d, warn: `UAE TRNs normally start with 100, but ${d} starts with ${d.slice(0, 3)}. Check it against the tax registration certificate.` };
  return { ok: true, value: d };
}
const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const phoneOk = v => /^[+0-9 ()\-/]+$/.test(v) && v.replace(/\D/g, '').length >= 7;
export const termsLabel = p => !p || p.termsDays === '' || p.termsDays == null ? '' : +p.termsDays === 0 ? 'Due on receipt' : `${+p.termsDays} days`;
/** due date from an invoice date and the payment terms, or '' */
export function dueFrom(date, p) {
  if (!date || !p || p.termsDays === '' || p.termsDays == null) return '';
  const t = new Date(date + 'T00:00:00Z'); if (isNaN(t)) return '';
  t.setUTCDate(t.getUTCDate() + (+p.termsDays || 0)); return t.toISOString().slice(0, 10);
}

/* ---------------- lookups ---------------- */
export const partiesAll = () => S.co ? E.liveDocs(S.co.docs).filter(x => x.d.type === 'party') : [];
/** the details row of a ledger, or null (limited logins never receive these rows) */
export function partyRow(name) { const k = keyOf(name); return k ? partiesAll().find(x => keyOf(x.d.name) === k) || null : null; }
export const partyOf = name => { const x = partyRow(name); return x ? x.d : null; };
const openOf = name => { const e = Object.entries(st().openings || {}).find(([k]) => keyOf(k) === keyOf(name)); return e ? num(e[1]) : 0; };
const sideOf = group => group === 'Payables' ? 'supplier' : 'customer';
const word = side => side === 'supplier' ? 'Supplier' : 'Customer';
const balOf = name => { const b = E.ledgerBalances(ctx(), '', '').get(keyOf(name)); return b ? b.close : openOf(name); };
/** amount owed on the party's normal side: customers Dr, suppliers Cr */
const owed = (name, side) => side === 'supplier' ? -balOf(name) : balOf(name);
export const countryLine = p => p && !isUAE(p.country) ? clean(p.country) : '';

/** fields an invoice or quotation takes from the party when it is picked */
export function partyFill(name) {
  const p = partyOf(name); if (!p) return null;
  const uae = isUAE(p.country);
  const addr = [clean(p.address), uae ? '' : clean(p.country)].filter(Boolean).join(', ');
  return { partyTrn: uae ? (p.trn || '') : '', partyEmirate: uae ? (p.emirate || '') : 'OUTSIDE UAE', buyerAddress: addr, attention: p.contact || '', p };
}

/** credit position after an amount is added on the customer's side. old = the amount this entry already counted. */
export function creditCheck(name, add, old = 0) {
  const p = partyOf(name); if (!p || p.creditLimit == null || p.creditLimit === '') return null;
  const limit = num(p.creditLimit), now = r2(owed(name, p.side) - old), after = r2(now + add);
  return { limit, now, after, over: after - limit > 0.004, by: r2(after - limit) };
}

/** one-line summary under the party box of a form */
export function partyHint(name) {
  const p = partyOf(name); if (!p) return '';
  const side = p.side, o = owed(name, side), parts = [];
  if (p.legalName && keyOf(p.legalName) !== keyOf(name)) parts.push(`Legal name: ${esc(p.legalName)}`);
  if (p.trn) parts.push(`${isUAE(p.country) ? 'TRN' : 'Tax no.'} ${esc(p.trn)}`);
  parts.push(`${side === 'supplier' ? 'We owe' : 'Owes us'} ${fmt(o)}`);
  if (termsLabel(p)) parts.push(`Terms: ${esc(termsLabel(p))}`);
  if (p.creditLimit !== '' && p.creditLimit != null) {
    const left = r2(num(p.creditLimit) - o);
    parts.push(left < -0.004 ? `<span class="badge red">Over credit limit ${fmt(p.creditLimit)} by ${fmt(-left)}</span>` : `Credit limit ${fmt(p.creditLimit)} (${fmt(left)} left)`);
  }
  return `<p class="small muted partyhint" style="margin:8px 0 0">${parts.join(' · ')}</p>`;
}

/* ---------------- printed party blocks ---------------- */
/** the "Bill to" / "Supplier" box contents of an invoice, bill or quotation: what was saved on it, completed from the details */
export function billToHtml(d) {
  const p = partyOf(d.party) || {};
  const legal = clean(p.legalName) || clean(d.party), trade = clean(p.tradeName);
  const uae = isUAE(p.country) && d.partyEmirate !== 'OUTSIDE UAE';
  const addr = d.buyerAddress || [clean(p.address), countryLine(p)].filter(Boolean).join(', ');
  const emirate = d.partyEmirate && d.partyEmirate !== 'OUTSIDE UAE' ? d.partyEmirate : (uae ? p.emirate : '');
  const trn = d.partyTrn || p.trn || '';
  const lines = [esc(legal)];
  if (trade && keyOf(trade) !== keyOf(legal)) lines.push(`Trading as ${esc(trade)}`);
  if (addr) lines.push(esc(addr));
  if (emirate && !String(addr).toUpperCase().includes(String(emirate).toUpperCase())) lines.push(esc(emirate));
  if (trn) lines.push(`${uae || /^\d{15}$/.test(trn) ? 'TRN' : 'Tax no.'} ${esc(trn)}`);
  const contact = [p.phone ? 'Tel ' + esc(p.phone) : '', p.email ? esc(p.email) : ''].filter(Boolean).join(' | ');
  if (contact) lines.push(contact);
  const attn = d.attention || p.contact; if (attn) lines.push(`Attn: ${esc(attn)}`);
  return lines.join('<br>');
}
/** party lines for a receipt or payment voucher (name, legal name and TRN when the details exist) */
export function voucherPartyHtml(d) {
  const name = d.party || d.account, p = partyOf(d.party);
  if (!p) return esc(name);
  const legal = clean(p.legalName) || clean(name), out = [esc(legal)];
  if (p.trn) out.push(`${isUAE(p.country) ? 'TRN' : 'Tax no.'} ${esc(p.trn)}`);
  return out.join('<br>');
}

/* ---------------- details panel (ledger statement page) ---------------- */
const dt = (l, v) => v ? `<div><dt>${l}</dt><dd>${v}</dd></div>` : '';
export function partyPanelHtml(name, group) {
  const x = partyRow(name), p = x ? x.d : null, side = sideOf(group), canEdit = !S.co.rpOnly && !S.co.ownership && !S.co.driver;
  const btns = `<div class="row noprint"><a class="btn sm" data-link href="${base()}/statement?name=${encodeURIComponent(name)}">Statement of account</a>${canEdit ? `<button class="btn sm ${p ? '' : 'primary'}" type="button" data-pedit>${p ? 'Edit details' : 'Add details'}</button>` : ''}</div>`;
  if (!p) return `<div class="panel partypanel"><div class="row"><h3 class="grow" style="margin:0">${word(side)} details</h3>${btns}</div>
    <p class="muted small" style="margin:8px 0 0">No details yet. Add the legal name, TRN, address, payment terms and credit limit so they print on invoices and statements.</p></div>`;
  const o = owed(name, p.side), open = openOf(name);
  const lim = p.creditLimit !== '' && p.creditLimit != null ? num(p.creditLimit) : null;
  const before = p.openDate ? ctx().acc.filter(a => (a.d.date || '') < p.openDate && E.postings(a.d).some(q => keyOf(q.ledger) === keyOf(name))).length : 0;
  return `<div class="panel partypanel"><div class="row"><h3 class="grow" style="margin:0">${word(p.side)} details</h3>${btns}</div>
    <dl class="pgrid">
      ${dt('Legal name', esc(p.legalName))}${dt('Trade name', esc(p.tradeName))}
      ${dt(isUAE(p.country) ? 'TRN' : 'Tax number', p.trn ? esc(p.trn) : (vatReg() ? '<span class="badge amber">Not given</span>' : ''))}
      ${dt('Address', esc(p.address))}${dt('Emirate', esc(p.emirate))}${dt('Country', esc(p.country || UAE))}
      ${dt('Phone', p.phone ? `<a href="tel:${esc(p.phone.replace(/[^+0-9]/g, ''))}">${esc(p.phone)}</a>` : '')}
      ${dt('Email', p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : '')}
      ${dt('Contact person', esc(p.contact))}${dt('Payment terms', esc(termsLabel(p)))}
      ${dt('Credit limit', lim == null ? '' : `${fmt(lim)}${o - lim > 0.004 ? ` <span class="badge red">over by ${fmt(o - lim)}</span>` : ` <span class="muted small">(${fmt(lim - o)} left)</span>`}`)}
      ${dt('Opening balance', open || p.openDate ? `${drcr(open)}${p.openDate ? ` as on ${fdate(p.openDate)}` : ''}` : '')}
    </dl>
    ${before ? `<div class="note warn" style="margin:10px 0 0">${before} entr${before === 1 ? 'y is' : 'ies are'} dated before the opening balance date (${fdate(p.openDate)}). Check whether they are already in the opening balance.</div>` : ''}</div>`;
}
export function bindPartyPanel(main, name, group, after) {
  const b = $('[data-pedit]', main); if (b) b.onclick = () => partyDialog({ name, group, onSaved: after });
}

/* ---------------- the details dialog ---------------- */
/** opts: { name (existing ledger) | newSide ('customer' | 'supplier'), group, onSaved } */
export function partyDialog(opts) {
  const c = ctx(), isNewLedger = !opts.name;
  const L = opts.name ? E.ledgerOf(c, opts.name) : null;
  const group = opts.group || (L && L.group) || (opts.newSide === 'supplier' ? 'Payables' : 'Receivables');
  const side = sideOf(group), x = opts.name ? partyRow(opts.name) : null;
  const p = x ? { ...x.d } : { country: UAE, legalName: opts.name || opts.prefill || '' };
  const open = opts.name ? openOf(opts.name) : 0;
  const tv = p.termsDays === '' || p.termsDays == null ? '' : String(p.termsDays), custom = tv !== '' && !TERMS.some(([v]) => v === tv);
  const f = (id, label, val, attrs = '', cls = '') => `<label class="f ${cls}">${label}<input id="${id}" value="${esc(val ?? '')}" ${attrs}></label>`;
  const m = modal(`<h2>${x ? 'Edit' : 'Add'} ${word(side).toLowerCase()} details</h2>
    <form id="pform" novalidate><div class="grid">
      ${isNewLedger ? `${f('p_name', `Ledger name <span class="hint">what you type on invoices and receipts; cannot be changed later</span>`, opts.prefill || '', 'required autofocus', 'full')}` : `<div class="f full" style="display:flex;flex-direction:column;gap:3px;font-size:14px;color:var(--muted);font-weight:600">Ledger<span style="font-weight:400;font-size:16px;color:var(--ink)">${esc(L.name)} <span class="badge">${esc(group)}</span></span></div>`}
      ${f('p_legal', 'Legal name <span class="hint">as on the trade licence / tax certificate</span>', p.legalName, 'required maxlength="200"', 'wide')}
      ${f('p_trade', 'Trade name', p.tradeName, 'maxlength="200"', 'wide')}
      <label class="f">Country<input id="p_country" list="p_countries" value="${esc(p.country || UAE)}" maxlength="80"></label>
      <label class="f">Currency<select id="p_cur">${CURRENCIES.map(([c, n]) => `<option value="${c}" ${(p.currency || 'AED') === c ? 'selected' : ''}>${c} · ${esc(n)}</option>`).join('')}</select><span class="hint" id="p_curmsg"></span></label>
      <label class="f" id="p_emw">Emirate<select id="p_emirate"><option value="">—</option>${E.EMIRATES.map(e => `<option ${p.emirate === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
      <label class="f" id="p_trnw"><span id="p_trnl">TRN</span><input id="p_trn" value="${esc(p.trn || '')}" autocomplete="off"><span class="hint" id="p_trnmsg"></span></label>
      <label class="f full">Address<textarea id="p_addr" rows="2" maxlength="400">${esc(p.address || '')}</textarea></label>
      ${f('p_phone', 'Phone', p.phone, 'inputmode="tel" autocomplete="off" maxlength="40"')}
      ${st().invoiceTemplate === 'grid' ? `${f('p_fax', 'Fax', p.fax, 'inputmode="tel" autocomplete="off" maxlength="40"')}${f('p_pobox', 'PO Box', p.poBox, 'autocomplete="off" maxlength="80" placeholder="e.g. 2286, Abu Dhabi, UAE"')}` : ''}
      ${f('p_email', 'Email', p.email, 'inputmode="email" autocapitalize="none" spellcheck="false" maxlength="120"')}
      ${f('p_contact', 'Contact person', p.contact, 'maxlength="120"', 'wide')}
      ${side === 'customer' && vansOf().length ? `<div class="f full" id="p_vans">Salesmen (vans) <span class="hint">tick every salesman who serves this customer</span><div class="row" style="flex-wrap:wrap;gap:6px 14px;margin-top:4px">${vansOf().map(v => `<label class="check"><input type="checkbox" value="${esc(v.code)}" ${(p.vans || []).includes(v.code) ? 'checked' : ''}> ${esc(v.code)} ${esc(v.name || '')}</label>`).join('')}</div></div>` : ''}
      ${side === 'customer' && (p.custNo || st().custNoPrefix) ? f('p_cno', 'Customer no.', p.custNo || nextCustNo(), 'maxlength="20" autocomplete="off"') : ''}
      ${p.custCode ? f('p_ccode', 'Old customer code', p.custCode, 'maxlength="40"') : ''}
      ${side === 'customer' && st().custGroupsOn ? `<label class="f wide">Group <span class="hint">for a chain with many outlets, e.g. AL MAYA GROUP; leave blank for a single shop</span><input id="p_group" list="p_groups" value="${esc(p.custGroup || '')}" maxlength="120" autocomplete="off"></label>` : ''}
      <label class="f">Payment terms<select id="p_terms">${TERMS.map(([v, l]) => `<option value="${v}" ${(custom ? v === 'custom' : v === tv) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f ${custom ? '' : 'hidden'}" id="p_daysw">Days<input id="p_days" type="number" min="0" max="365" step="1" value="${custom ? esc(tv) : ''}"></label>
      ${f('p_limit', `Credit limit (AED) <span class="hint">blank = no limit</span>`, p.creditLimit ?? '', 'type="number" min="0" step="0.01"')}
      <label class="f">Opening balance (AED)<input id="p_open" type="number" min="0" step="0.01" value="${open ? Math.abs(open) : ''}"></label>
      <label class="f">Dr / Cr<select id="p_dc"><option ${open > 0 || (!open && side === 'customer') ? 'selected' : ''}>Dr</option><option ${open < 0 || (!open && side === 'supplier') ? 'selected' : ''}>Cr</option></select></label>
      <label class="f">Opening balance date<input id="p_odate" type="date" value="${esc(p.openDate || '')}"></label>
    </div>
    <p class="muted small">Opening balance: <b>Dr</b> = the ${side === 'supplier' ? 'supplier owes you (advance paid)' : 'customer owes you'}, <b>Cr</b> = you owe ${side === 'supplier' ? 'the supplier' : 'the customer (advance received)'}. It is the same figure as in Ledgers.</p>
    ${side === 'customer' ? (() => { const mb = p.monthly || {}, on = !!mb.on || !!opts.monthly;
      return `<fieldset style="margin-top:12px;border:1px solid var(--line,#d9dee5);border-radius:10px;padding:10px 12px"><legend><b>Monthly bill</b></legend>
      <label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="p_mb" ${on ? 'checked' : ''}> This customer has a monthly bill</label>
      <div class="grid ${on ? '' : 'hidden'}" id="p_mbw">
        <label class="f">Bill date<select id="p_mbday">${[['1', '1st of the month'], ['15', '15th of the month'], ['last', 'Last day of the month']].map(([v, l]) => `<option value="${v}" ${String(mb.day || '1') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="f">Amount per month (AED${vatReg() ? ', before VAT' : ''})<input id="p_mbamt" type="number" min="0" step="0.01" value="${esc(mb.amount ?? '')}"></label>
        ${vatReg() ? `<label class="f">VAT<select id="p_mbrate">${[['5', '5% standard'], ['0', '0% zero-rated'], ['exempt', 'Exempt']].map(([v, l]) => `<option value="${v}" ${String(mb.rate || '5') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        <label class="f wide">Description on the bill<input id="p_mbdesc" maxlength="120" value="${esc(mb.desc || '')}" placeholder="Monthly fee"></label>
        <label class="f">Income account <span class="hint">optional</span><input id="p_mbacc" maxlength="120" value="${esc(mb.account || '')}" placeholder="Sales"></label>
        <label class="f">First month<input id="p_mbfrom" type="month" value="${esc(mb.from || '')}"></label>
      </div><p class="small muted" style="margin:6px 0 0">Bills are made in Sales → Monthly bills, all at once, one PDF each.</p></fieldset>`; })() : ''}
    ${priceSection(side, p)}
    <datalist id="p_groups">${groupsOf().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <datalist id="p_countries">${COUNTRIES.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;margin-top:14px">${x ? '<button class="btn danger" type="button" id="p_del" style="margin-right:auto">Remove details</button>' : ''}<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit" id="p_save">Save details</button></div></form>`, { wide: true });
  const el = m.el, g = id => $('#' + id, el);
  bindPriceSection(el);
  if (g('p_mb')) g('p_mb').onchange = () => g('p_mbw').classList.toggle('hidden', !g('p_mb').checked);
  const sync = () => {
    const uae = isUAE(g('p_country').value);
    g('p_emw').classList.toggle('hidden', !uae);
    g('p_trnl').textContent = uae ? 'TRN (15 digits)' : 'Tax number';
    g('p_trn').setAttribute('inputmode', uae ? 'numeric' : 'text');
    const r = trnCheck(g('p_trn').value, g('p_country').value), msg = g('p_trnmsg');
    msg.textContent = r.ok ? (r.warn ? 'Check: does not start with 100' : r.value ? (uae ? '✓ 15 digits' : '') : '') : r.msg;
    msg.style.color = r.ok && !r.warn ? 'var(--green-ink)' : r.ok ? 'var(--amber)' : 'var(--red)';
  };
  ['p_country', 'p_trn'].forEach(id => g(id).addEventListener('input', sync)); sync();
  const curMsg = async () => { const c = g('p_cur').value, mg = g('p_curmsg'); if (c === 'AED') { mg.textContent = ''; return; } mg.textContent = 'Getting today’s rate…'; const r = await aedRate(c); mg.textContent = r ? `Today: 1 ${c} = ${r.rate} AED (${r.source})` : 'Rate not found; it can be typed on each invoice.'; };
  g('p_cur').onchange = curMsg; curMsg();
  g('p_terms').onchange = () => g('p_daysw').classList.toggle('hidden', g('p_terms').value !== 'custom');
  const del = g('p_del');
  if (del) del.onclick = async () => {
    if (!(await confirmBox(`Remove the details of ${esc(L.name)}? The ledger, its entries and its opening balance stay.`, 'Remove', true))) return;
    try { await patchDoc(x.id, { deleted: true, updatedAt: new Date().toISOString() }); m.close(); toast('Details removed'); if (opts.onSaved) opts.onSaved(); } catch (e) { toast(errMsg(e), true); }
  };
  g('pform').onsubmit = async e => {
    e.preventDefault();
    const name = isNewLedger ? clean(g('p_name').value) : L.name;
    if (!name) return toast('Enter the ledger name.', true);
    if (isNewLedger && c.ledgers.has(keyOf(name))) {
      const ex = E.ledgerOf(c, name);
      if (partyRow(name)) return toast(`${name} already has details. Open it from the list to change them.`, true);
      if (!PARTY_GROUPS.includes(ex.group)) return toast(`${name} already exists as a ${ex.group} ledger. Use another name or change its group in Ledgers first.`, true);
    }
    const legal = clean(g('p_legal').value); if (!legal) return toast('Enter the legal name. It prints on tax invoices.', true);
    const country = clean(g('p_country').value) || UAE, uae = isUAE(country);
    const t = trnCheck(g('p_trn').value, country); if (!t.ok) { g('p_trn').focus(); return toast(t.msg, true); }
    const phone = clean(g('p_phone').value); if (phone && !phoneOk(phone)) return toast('Phone: digits, spaces, + ( ) - only, at least 7 digits.', true);
    const email = clean(g('p_email').value).toLowerCase(); if (email && !emailOk(email)) return toast('That email address does not look right.', true);
    let terms = g('p_terms').value;
    if (terms === 'custom') { const dd = g('p_days').value.trim(); if (!/^\d{1,3}$/.test(dd) || +dd > 365) return toast('Payment terms: enter 0 to 365 days.', true); terms = String(+dd); }
    const limS = g('p_limit').value.trim(); if (limS !== '' && !(num(limS) >= 0)) return toast('Credit limit must be zero or more.', true);
    const ov = g('p_open').value.trim(); if (ov !== '' && num(ov) < 0) return toast('Enter the opening balance without a minus sign and choose Dr or Cr.', true);
    const amt = ov === '' ? 0 : r2(num(ov)) * (g('p_dc').value === 'Dr' ? 1 : -1), odate = g('p_odate').value;
    if (amt && !odate) return toast('Enter the opening balance date.', true);
    if (odate && odate > today()) return toast('The opening balance date cannot be in the future.', true);
    if (t.warn && !(await confirmBox(esc(t.warn) + '<br><br>Save this TRN anyway?', 'Save anyway'))) return;
    if (t.value) { const same = partiesAll().find(o => o.d.trn && o.d.trn === t.value && keyOf(o.d.name) !== keyOf(name));
      if (same && !(await confirmBox(`TRN ${esc(t.value)} is already used by <b>${esc(same.d.name)}</b>. Save it for ${esc(name)} as well?`, 'Save anyway'))) return; }
    const d = { ...(x ? x.d : {}), type: 'party', name, side, legalName: legal, tradeName: clean(g('p_trade').value), trn: t.value, address: String(g('p_addr').value || '').trim(),
      emirate: uae ? g('p_emirate').value : '', country: uae ? UAE : country, phone, email, contact: clean(g('p_contact').value) };
    if (g('p_vans')) { const on = [...g('p_vans').querySelectorAll('input:checked')].map(i => i.value), known = new Set(vansOf().map(v => v.code));
      d.vans = [...(d.vans || []).filter(c => on.includes(c) || !known.has(c)), ...on.filter(c => !(d.vans || []).includes(c))]; if (!d.vans.length) delete d.vans; }
    if (g('p_group')) { const gr = clean(g('p_group').value).toUpperCase(); if (gr) d.custGroup = gr; else delete d.custGroup; }
    if (g('p_cno')) { const no = clean(g('p_cno').value).toUpperCase().replace(/\s+/g, '');
      if (no && partiesAll().some(o => (o.d.custNo || '').toUpperCase() === no && keyOf(o.d.name) !== keyOf(name))) return toast(`Customer no. ${no} is already used by another customer.`, true);
      if (no) d.custNo = no; else delete d.custNo; }
    if (g('p_ccode')) { const cc = clean(g('p_ccode').value); if (cc) d.custCode = cc; else delete d.custCode; }
    if (g('p_fax')) { const fx = clean(g('p_fax').value), pb = clean(g('p_pobox').value); if (fx) d.fax = fx; else delete d.fax; if (pb) d.poBox = pb; else delete d.poBox; }
    if (g('p_cur').value && g('p_cur').value !== 'AED') d.currency = g('p_cur').value; else delete d.currency;
    if (terms === '') delete d.termsDays; else d.termsDays = +terms;
    if (limS === '') delete d.creditLimit; else d.creditLimit = r2(num(limS));
    if (odate) d.openDate = odate; else delete d.openDate;
    if (side === 'customer' && g('p_mb')) {
      if (g('p_mb').checked) {
        const amt = num(g('p_mbamt').value);
        if (!(amt > 0)) { g('p_mbamt').focus(); return toast('Enter the monthly bill amount.', true); }
        d.monthly = { on: true, day: g('p_mbday').value, amount: r2(amt), rate: g('p_mbrate') ? g('p_mbrate').value : 'none',
          desc: clean(g('p_mbdesc').value), account: clean(g('p_mbacc').value), from: g('p_mbfrom').value || '' };
      } else delete d.monthly;
    }
    { const pr = readPriceSection(el); if (pr !== undefined) { if (pr.length) d.prices = pr; else delete d.prices; } }
    delete d.deleted;
    const btn = g('p_save'); btn.disabled = true;
    try {
      await saveDoc(x ? x.id : 'pt_' + newId(), d, x ? x.version : null);
      // the ledger keeps its group (an "auto" ledger is fixed so it stays a customer / supplier) and its opening balance
      const s = st(), ledgers = { ...(s.ledgers || {}) }, openings = { ...(s.openings || {}) };
      const lk = Object.keys(ledgers).find(k => keyOf(k) === keyOf(name)), ok = Object.keys(openings).find(k => keyOf(k) === keyOf(name));
      let changed = false;
      if (!lk || ledgers[lk] !== group) { ledgers[lk || name] = group; changed = true; }
      if (r2(num(ok ? openings[ok] : 0)) !== amt) { if (ok) delete openings[ok]; if (amt) openings[ok || name] = amt; changed = true; }
      if (changed) await saveSettings({ ...s, ledgers, openings });
      m.close(); toast(`${word(side)} details saved`); S.dirty = false;
      if (opts.onSaved) opts.onSaved(name);
      if (!x && side === 'customer' && (st().engage || {}).ask && !opts.noEngage
        && await confirmBox(`Make an engagement letter for <b>${esc(name)}</b> now?`, 'Make engagement letter')) go(`${base()}/engagements?id=new&party=${encodeURIComponent(name)}`);
    } catch (er) {
      btn.disabled = false;
      const msg = errMsg(er);
      toast(/docs_party_name_uq|duplicate key/i.test(msg) ? `${name} already has details (perhaps just saved on another device). Reload the page and open it again.` : msg, true);
    }
  };
}

/* customer numbers (Settings → Customer number prefix, e.g. UI → UI10001, UI10002 …) */
export function nextCustNo() {
  const pre = clean(st().custNoPrefix || ''); if (!pre) return '';
  const start = Math.max(1, Math.round(num(st().custNoStart)) || 10001), re = new RegExp('^' + pre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$', 'i');
  const max = partiesAll().reduce((m, x) => { const r = re.exec(x.d.custNo || ''); return r ? Math.max(m, +r[1]) : m; }, start - 1);
  return pre + (max + 1);
}

/* customer groups (a chain with many outlets): the names in use */
export const groupsOf = () => [...new Set(partiesAll().map(x => x.d.custGroup).filter(Boolean))].sort();
const branchesOf = gname => partiesAll().filter(x => x.d.custGroup === gname).map(x => x.d.name).sort();

/* a van code with its salesman's name, e.g. "V01 Ajmal" */
const vanName = code => { const v = vansOf().find(x => x.code === code); return v && v.name ? `${code} ${v.name}` : code; };

/* ---------------- Customers and suppliers (master list) ---------------- */
export function renderParties(main) {
  const c = ctx(), bal = E.ledgerBalances(c, '', '');
  const names = new Map();
  for (const L of c.ledgers.values()) if (PARTY_GROUPS.includes(L.group)) names.set(keyOf(L.name), { name: L.name, group: L.group });
  for (const x of partiesAll()) if (!names.has(keyOf(x.d.name))) names.set(keyOf(x.d.name), { name: x.d.name, group: x.d.side === 'supplier' ? 'Payables' : 'Receivables' });
  const want = S.partyTab || 'all', VANS = vansOf(), vw = VANS.length ? (S.partyVan || '') : '';
  const GRPS = st().custGroupsOn ? groupsOf() : [], gw = GRPS.includes(S.partyGroup) ? S.partyGroup : '';
  const list = [...names.values()].filter(r => want === 'all' || (want === 'customers') === (r.group === 'Receivables')).filter(r => !gw || (partyOf(r.name) || {}).custGroup === gw).filter(r => !vw || (vw === '-' ? !((partyOf(r.name) || {}).vans || []).length && r.group === 'Receivables' : ((partyOf(r.name) || {}).vans || []).includes(vw))).sort((a, b) => a.group.localeCompare(b.group) * -1 || a.name.localeCompare(b.name));
  const missing = list.filter(r => !partyRow(r.name)).length, noTrn = vatReg() ? list.filter(r => { const p = partyOf(r.name); return p && !p.trn && isUAE(p.country); }).length : 0;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Customers and suppliers</h1><p>Details of every Receivables and Payables ledger. They print on invoices, bills, receipts and statements.</p></div>
    <div class="row"><button class="btn" id="csv">Download CSV</button><button class="btn" id="addS">Add supplier</button><button class="btn primary" id="addC">Add customer</button></div></div>
    ${missing ? `<div class="note">${missing} ledger${missing === 1 ? ' has' : 's have'} no details yet. Click a row to add them.</div>` : ''}
    ${noTrn ? `<div class="note warn">${noTrn} UAE ${noTrn === 1 ? 'party has' : 'parties have'} no TRN. A tax invoice to a VAT registered customer should show its TRN.</div>` : ''}
    <div class="row" style="margin-bottom:10px"><input id="pf" placeholder="Filter by name, TRN, phone, email…" style="max-width:320px">
      <select id="ptab" style="max-width:200px">${[['all', 'Customers and suppliers'], ['customers', 'Customers only'], ['suppliers', 'Suppliers only']].map(([v, l]) => `<option value="${v}" ${v === want ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${VANS.length ? `<select id="pvan" style="max-width:220px"><option value="">All salesmen</option>${VANS.map(v => `<option value="${esc(v.code)}" ${vw === v.code ? 'selected' : ''}>${esc(v.code)} ${esc(v.name || '')} (${partiesAll().filter(x => (x.d.vans || []).includes(v.code)).length})</option>`).join('')}<option value="-" ${vw === '-' ? 'selected' : ''}>No salesman</option></select>` : ''}
      ${GRPS.length ? `<select id="pgrp" style="max-width:220px"><option value="">All groups</option>${GRPS.map(n => `<option ${gw === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
      <span class="muted small">${list.length} shown</span>${gw ? `<a class="btn sm" data-link href="${base()}/statement?group=${encodeURIComponent(gw)}">Group statement (${branchesOf(gw).length} outlets)</a>` : ''}</div>
    <div class="tablewrap"><table id="ptable"><thead><tr><th>Ledger</th>${VANS.length ? '<th>Salesman</th>' : ''}${GRPS.length ? '<th>Group</th>' : ''}<th>Type</th><th>Legal name</th><th>TRN / tax no.</th><th>Emirate / country</th><th>Phone</th><th>Email</th><th>Contact</th><th>Terms</th><th class="n">Credit limit</th><th class="n">Balance</th></tr></thead><tbody>
    ${list.map(r => { const p = partyOf(r.name), b = bal.get(keyOf(r.name)), close = b ? b.close : openOf(r.name), side = sideOf(r.group), o = side === 'supplier' ? -close : close;
      const over = p && p.creditLimit !== '' && p.creditLimit != null && o - num(p.creditLimit) > 0.004;
      return `<tr class="click" data-pname="${esc(r.name)}" data-pgroup="${esc(r.group)}" data-q="${esc(keyOf([r.name, p && p.legalName, p && p.tradeName, p && p.trn, p && p.phone, p && p.email, p && p.contact, p && p.custCode, p && p.custNo, p && p.custGroup, ...((p && p.vans) || []).map(vanName)].join(' ')))}">
      <td>${esc(r.name)}${p ? '' : ' <span class="badge amber">no details</span>'}${p && p.custNo ? ` <span class="badge">${esc(p.custNo)}</span>` : ''}</td>${VANS.length ? `<td class="small">${esc(((p && p.vans) || []).map(vanName).join(', '))}</td>` : ''}${GRPS.length ? `<td class="small">${esc((p && p.custGroup) || '')}</td>` : ''}<td>${word(side)}</td><td class="wrap">${esc(p ? p.legalName : '')}${p && p.tradeName && keyOf(p.tradeName) !== keyOf(p.legalName) ? `<br><span class="muted small">${esc(p.tradeName)}</span>` : ''}</td>
      <td class="small">${esc(p ? p.trn : '')}</td><td class="small">${esc(p ? (isUAE(p.country) ? p.emirate || UAE : p.country) : '')}</td><td class="small">${esc(p ? p.phone : '')}</td><td class="small wrap">${esc(p ? p.email : '')}</td><td class="small wrap">${esc(p ? p.contact : '')}</td>
      <td class="small">${esc(termsLabel(p))}</td><td class="n">${p && p.creditLimit !== '' && p.creditLimit != null ? fmt(p.creditLimit) : ''}${over ? ' <span class="badge red">over</span>' : ''}</td><td class="n"><a data-link href="${base()}/reports/ledger?name=${encodeURIComponent(r.name)}" data-stop>${drcr(close)}</a></td></tr>`; }).join('') || `<tr><td colspan="${11 + (VANS.length ? 1 : 0) + (GRPS.length ? 1 : 0)}" class="muted">No customer or supplier ledgers yet. Press Add customer or Add supplier.</td></tr>`}
    </tbody></table></div>`;
  const again = () => renderParties(main);
  $('#addC', main).onclick = () => partyDialog({ newSide: 'customer', group: 'Receivables', onSaved: again });
  $('#addS', main).onclick = () => partyDialog({ newSide: 'supplier', group: 'Payables', onSaved: again });
  $('#ptab', main).onchange = e => { S.partyTab = e.target.value; again(); };
  const pv = $('#pvan', main); if (pv) pv.onchange = e => { S.partyVan = e.target.value; again(); };
  const pg = $('#pgrp', main); if (pg) pg.onchange = e => { S.partyGroup = e.target.value; again(); };
  $('#pf', main).oninput = e => { const q = keyOf(e.target.value); $$('tr[data-pname]', main).forEach(tr => tr.classList.toggle('hidden', !!q && !tr.dataset.q.includes(q))); };
  $$('tr[data-pname]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('[data-stop]')) return; partyDialog({ name: tr.dataset.pname, group: tr.dataset.pgroup, onSaved: again }); });
  $('#csv', main).onclick = () => download(`${S.co.key}-customers-suppliers.csv`, tableCsv($('#ptable', main)), 'text/csv');
}

/* ---------------- Statement of account ---------------- */
function statementDoc(name) {
  const c = ctx(), s = st(), P = S.period, L = E.ledgerOf(c, name), x = E.ledgerStatement(c, name, P.from, P.to);
  const p = partyOf(name) || {}, side = p.side || sideOf(L.group), sup = side === 'supplier';
  const asOn = P.to || today(), vr = vatReg();
  const head = `<div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1"><div class="cn">${esc(coName())}</div>
    <div>${esc(s.address || '')}${s.city && !String(s.address || '').includes(s.city) ? ', ' + esc(s.city) : ''}</div>
    <div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div>
    ${vr && s.trn ? `<div><b>TRN ${esc(s.trn)}</b></div>` : ''}</div></div>`;
  const openLabel = p.openDate && (!P.from || P.from <= p.openDate) ? `Opening balance as on ${fdate(p.openDate)}` : `Opening balance${P.from ? ' on ' + fdate(P.from) : ''}`;
  const due = sup ? -x.close : x.close;
  const closeLabel = Math.abs(due) < 0.005 ? 'Balance' : due > 0 ? (sup ? 'Amount due to you' : 'Amount due from you') : (sup ? 'Amount due from you (advance)' : 'Amount in your favour (advance)');
  const outs = E.outstandingTied(c).filter(o => o.type === (sup ? 'purchase' : 'sales') && keyOf(o.party) === keyOf(name) && o.due_amt > 0.004 && (!P.to || (o.date || '') <= P.to)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const days = iso => iso ? Math.round((new Date(asOn + 'T00:00:00Z') - new Date(iso + 'T00:00:00Z')) / 864e5) : 0;
  const lim = p.creditLimit !== '' && p.creditLimit != null ? num(p.creditLimit) : null;
  return `<div class="doc">${head}<div class="dtitle">STATEMENT OF ACCOUNT</div>
    <div class="two"><div class="box"><b>${sup ? 'Supplier' : 'Customer'}</b>${billToHtml({ party: name })}</div>
    <div class="box"><b>Statement details</b>Period: ${P.from ? fdate(P.from) : 'start'} to ${fdate(asOn)}<br>Date: ${fdate(today())}<br>Currency: AED${termsLabel(p) ? `<br>Payment terms: ${esc(termsLabel(p))}` : ''}${lim != null ? `<br>Credit limit: ${fmt(lim)}` : ''}</div></div>
    <table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>
    <tr><td></td><td colspan="5"><b>${esc(openLabel)}</b></td><td class="n">${drcr(x.open)}</td></tr>
    ${x.rows.map(r => `<tr><td style="white-space:nowrap">${fdate(r.date)}</td><td>${E.TYPES[r.type].label}</td><td>${esc(r.number || '')}</td><td>${esc((r.type === 'sales' || r.type === 'purchase' ? '' : r.narration) || noVat(r.against))}</td><td class="n">${fmtz(r.dr)}</td><td class="n">${fmtz(r.cr)}</td><td class="n">${drcr(r.bal)}</td></tr>`).join('') || '<tr><td colspan="7" style="color:#666">No entries in this period.</td></tr>'}
    </tbody><tfoot><tr><td colspan="4">Totals</td><td class="n">${fmt(x.tdr)}</td><td class="n">${fmt(x.tcr)}</td><td class="n">${drcr(x.close)}</td></tr></tfoot></table>
    <div class="tot" style="width:auto;min-width:300px;max-width:420px"><div class="g" style="gap:24px"><span>${closeLabel}</span><span>AED ${fmt(Math.abs(due))}</span></div></div>
    ${outs.length ? `<h3 style="margin:16px 0 6px;font-size:14px">Unpaid ${sup ? 'bills' : 'invoices'}</h3><table><thead><tr><th>${sup ? 'Bill' : 'Invoice'}</th><th>Date</th><th>Due</th><th class="n">Amount</th><th class="n">Paid</th><th class="n">Balance</th><th class="n">Days overdue</th></tr></thead><tbody>
      ${outs.map(o => { const od = o.due && o.due < asOn ? days(o.due) : 0; return `<tr><td>${esc(o.number || '')}</td><td>${fdate(o.date)}</td><td>${fdate(o.due)}</td><td class="n">${fmt(o.total)}</td><td class="n">${fmtz(o.paid)}</td><td class="n">${fmt(o.due_amt)}</td><td class="n">${od || ''}</td></tr>`; }).join('')}</tbody></table>
      <p style="font-size:11px;color:#666">Payments not set against a particular ${sup ? 'bill' : 'invoice'} are not deducted in this list; the balance above is the full amount.</p>` : ''}
    <p style="font-size:12px;color:#444;margin-top:14px">Please check this statement and tell us of any difference within 15 days.</p>
    <div class="sign"><div></div><div style="text-align:right">${s.stamp ? `<img src="${esc(s.stamp)}" alt=""><br>` : ''}For ${esc(coName())}</div></div>
    <div class="dfoot"><span>${esc(coName())}${vr && s.trn ? ' | TRN ' + esc(s.trn) : ''}</span><span>Made with Basix</span></div></div>`;
}

/* statement of a customer group: one summary line per outlet, every entry of every outlet, and the unpaid invoices */
function groupStatementDoc(gname) {
  const c = ctx(), s = st(), P = S.period, asOn = P.to || today(), vr = vatReg();
  const names = branchesOf(gname).filter(n => c.ledgers.get(keyOf(n)));
  const per = names.map(n => ({ name: n, x: E.ledgerStatement(c, n, P.from, P.to) }));
  const T = per.reduce((a, b) => ({ open: a.open + b.x.open, dr: a.dr + b.x.tdr, cr: a.cr + b.x.tcr, close: a.close + b.x.close }), { open: 0, dr: 0, cr: 0, close: 0 });
  const rows = per.flatMap(b => b.x.rows.map(r => ({ ...r, branch: b.name }))).sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.number || '').localeCompare(String(b.number || '')));
  let bal = T.open; rows.forEach(r => { bal = Math.round((bal + num(r.dr) - num(r.cr)) * 100) / 100; r.gbal = bal; });
  const keys = new Set(names.map(keyOf));
  const outs = E.outstandingTied(c).filter(o => o.type === 'sales' && keys.has(keyOf(o.party)) && o.due_amt > 0.004 && (!P.to || (o.date || '') <= P.to)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const days = iso => iso ? Math.round((new Date(asOn + 'T00:00:00Z') - new Date(iso + 'T00:00:00Z')) / 864e5) : 0;
  const head = `<div class="dhead">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div style="flex:1"><div class="cn">${esc(coName())}</div>
    <div>${esc(s.address || '')}</div><div>${[s.phone ? 'Tel ' + esc(s.phone) : '', s.email ? esc(s.email) : ''].filter(Boolean).join(' | ')}</div>
    ${vr && s.trn ? `<div><b>TRN ${esc(s.trn)}</b></div>` : ''}</div></div>`;
  return `<div class="doc">${head}<div class="dtitle">STATEMENT OF ACCOUNT · GROUP</div>
    <div class="two"><div class="box"><b>Customer group</b>${esc(gname)}<br>${names.length} outlet${names.length === 1 ? '' : 's'}</div>
    <div class="box"><b>Statement details</b>Period: ${P.from ? fdate(P.from) : 'start'} to ${fdate(asOn)}<br>Date: ${fdate(today())}<br>Currency: AED</div></div>
    <h3 style="margin:10px 0 6px;font-size:14px">Summary by outlet</h3>
    <table><thead><tr><th>Outlet</th><th class="n">Opening</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>
    ${per.map(b => `<tr><td>${esc(b.name)}</td><td class="n">${drcr(b.x.open)}</td><td class="n">${fmtz(b.x.tdr)}</td><td class="n">${fmtz(b.x.tcr)}</td><td class="n">${drcr(b.x.close)}</td></tr>`).join('') || '<tr><td colspan="5" style="color:#666">No outlets in this group yet.</td></tr>'}
    </tbody><tfoot><tr><td>Group total</td><td class="n">${drcr(T.open)}</td><td class="n">${fmt(T.dr)}</td><td class="n">${fmt(T.cr)}</td><td class="n">${drcr(T.close)}</td></tr></tfoot></table>
    <div class="tot" style="width:auto;min-width:300px;max-width:420px"><div class="g" style="gap:24px"><span>${Math.abs(T.close) < 0.005 ? 'Balance' : T.close > 0 ? 'Amount due from the group' : 'Amount in the group’s favour (advance)'}</span><span>AED ${fmt(Math.abs(T.close))}</span></div></div>
    <h3 style="margin:16px 0 6px;font-size:14px">All entries</h3>
    <table><thead><tr><th>Date</th><th>Outlet</th><th>Type</th><th>No.</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>
    <tr><td></td><td colspan="5"><b>Opening balance${P.from ? ' on ' + fdate(P.from) : ''}</b></td><td class="n">${drcr(T.open)}</td></tr>
    ${rows.map(r => `<tr><td style="white-space:nowrap">${fdate(r.date)}</td><td>${esc(r.branch)}</td><td>${E.TYPES[r.type].label}</td><td>${esc(r.number || '')}</td><td class="n">${fmtz(r.dr)}</td><td class="n">${fmtz(r.cr)}</td><td class="n">${drcr(r.gbal)}</td></tr>`).join('') || '<tr><td colspan="7" style="color:#666">No entries in this period.</td></tr>'}
    </tbody></table>
    ${outs.length ? `<h3 style="margin:16px 0 6px;font-size:14px">Unpaid invoices</h3><table><thead><tr><th>Outlet</th><th>Invoice</th><th>Date</th><th>Due</th><th class="n">Amount</th><th class="n">Balance</th><th class="n">Days overdue</th></tr></thead><tbody>
      ${outs.map(o => { const od = o.due && o.due < asOn ? days(o.due) : 0; return `<tr><td>${esc(o.party)}</td><td>${esc(o.number || '')}</td><td>${fdate(o.date)}</td><td>${fdate(o.due)}</td><td class="n">${fmt(o.total)}</td><td class="n">${fmt(o.due_amt)}</td><td class="n">${od || ''}</td></tr>`; }).join('')}</tbody></table>` : ''}
    <p style="font-size:12px;color:#444;margin-top:14px">Please check this statement and tell us of any difference within 15 days.</p>
    <div class="sign"><div></div><div style="text-align:right">${s.stamp ? `<img src="${esc(s.stamp)}" alt=""><br>` : ''}For ${esc(coName())}</div></div>
    <div class="dfoot"><span>${esc(coName())}${vr && s.trn ? ' | TRN ' + esc(s.trn) : ''}</span><span>Made with Basix</span></div></div>`;
}
export function renderStatement(main, query) {
  const name = clean(query.get('name') || ''), c = ctx();
  const gname = clean(query.get('group') || '').toUpperCase();
  if (gname) {
    const bs = branchesOf(gname);
    main.innerHTML = `<div class="pagehead noprint"><div class="grow"><h1>Group statement</h1><p>${esc(gname)} | ${bs.length} outlets | ${esc(coName())}</p></div>
      <div class="row"><button class="btn primary" onclick="window.print()">Print</button>${pdfButtons()}<select id="gbr" class="btn" style="max-width:260px"><option value="">One outlet’s statement…</option>${bs.map(n => `<option>${esc(n)}</option>`).join('')}</select><a class="btn ghost" data-link href="${base()}/parties">Customers and suppliers</a></div></div>
      <div class="noprint">${periodBar()}</div>${groupStatementDoc(gname)}`;
    bindPeriod(main, () => renderStatement(main, query));
    $('#gbr', main).onchange = e => { if (e.target.value) go(`${base()}/statement?name=${encodeURIComponent(e.target.value)}`); };
    bindPdf($('.pagehead', main), () => ({ html: groupStatementDoc(gname), name: pdfName('Group statement', `${gname}-${S.period.to || today()}`), title: `Group statement ${gname}`, text: `Statement of account for ${gname} (${bs.length} outlets) from ${coName()}, to ${fdate(S.period.to || today())}` }));
    return;
  }
  const L = name && c.ledgers.get(keyOf(name));
  if (!L) { main.innerHTML = `<h1>Statement of account</h1><p>Open a customer or supplier from <a data-link href="${base()}/parties">Customers and suppliers</a> or a ledger statement.</p>`; return; }
  main.innerHTML = `<div class="pagehead noprint"><div class="grow"><h1>Statement of account</h1><p>${esc(L.name)} | ${esc(coName())}</p></div>
    <div class="row"><button class="btn primary" onclick="window.print()">Print</button>${pdfButtons()}<a class="btn" data-link href="${base()}/reports/ledger?name=${encodeURIComponent(L.name)}">Ledger</a><a class="btn ghost" data-link href="${base()}/parties">Customers and suppliers</a></div></div>
    <div class="noprint">${periodBar()}</div>${statementDoc(L.name)}`;
  bindPeriod(main, () => renderStatement(main, query));
  bindPdf($('.pagehead', main), () => ({ html: statementDoc(L.name), name: pdfName('Statement', `${L.name}-${S.period.to || today()}`), title: `Statement of account ${L.name}`,
    text: `Statement of account for ${(partyOf(L.name) || {}).legalName || L.name} from ${coName()}, to ${fdate(S.period.to || today())}` }));
}
