// Bank accounts: a Cash & bank ledger with its bank details (bank, account name and number, IBAN, SWIFT, branch),
// the bank letter attached, read by the document reader to fill the details, and a tick to print it on tax invoices.
// Kept in the company settings: ledgers[name] = 'Cash & bank' and bankAccounts[name] = { … }.
import { S, E, $, esc, toast, errMsg, modal, st, saveSettings, uploadAttachment, openAttachment } from './core.js';
import { readCompanyDoc } from './docreader.js';

const { clean, keyOf } = E;

/** UAE IBAN: AE + 2 check digits + 19 digits (23 characters), checked with the standard mod-97 test */
export function ibanOk(v) {
  const s = String(v || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  if (s.startsWith('AE') && s.length !== 23) return false;
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  let m = 0; for (const ch of r) m = (m * 10 + +ch) % 97;
  return m === 1;
}
const fmtIban = v => String(v || '').replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();

/** bank accounts to print on tax invoices (ticked ones); the older single bank fields in Settings when none is ticked */
export function invoiceBanks(s = st()) {
  const list = Object.entries(s.bankAccounts || {}).filter(([, b]) => b && b.showOnInvoice).map(([, b]) => b);
  if (list.length) return list.map(b => [b.accountName && 'Account name: ' + b.accountName, b.bankName && 'Bank: ' + b.bankName, b.accountNo && 'Account no.: ' + b.accountNo, b.iban && 'IBAN: ' + fmtIban(b.iban), b.swift && 'SWIFT: ' + b.swift, b.branch && 'Branch: ' + b.branch].filter(Boolean));
  const old = [s.bankAccountName && 'Account name: ' + s.bankAccountName, s.bankName && 'Bank: ' + s.bankName, s.bankAccountNo && 'Account no.: ' + s.bankAccountNo, s.bankIban && 'IBAN: ' + s.bankIban, s.bankSwift && 'SWIFT: ' + s.bankSwift, s.paymentDetails].filter(Boolean);
  return old.length ? [old] : [];
}

/** add or edit a bank account ledger. opts: { name, onSaved } */
export function bankDialog(opts = {}) {
  const s0 = st(), old = (s0.bankAccounts || {})[opts.name] || {}, isNew = !opts.name || !(s0.ledgers || {})[opts.name];
  const b = { ...old }, pend = [];
  const m = modal(`<h2>${isNew ? 'New bank account' : 'Bank account: ' + esc(opts.name)}</h2>
    <div class="note" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>Fill from the bank letter or account certificate:</span>
      <label class="btn sm">📄 Read bank letter<input type="file" id="bkread" accept="image/*,application/pdf" hidden></label><span class="small muted" id="bkmsg"></span></div>
    <div class="grid">
      <label class="f full">Ledger name <span class="req" style="color:var(--red,#b42318)">*</span><input id="bk_name" value="${esc(opts.name || opts.prefill || '')}" placeholder="e.g. Emirates NBD - Current A/c" ${isNew ? '' : 'disabled'}></label>
      <label class="f">Bank name<input id="bk_bank" value="${esc(b.bankName || '')}"></label>
      <label class="f">Account name<input id="bk_acn" value="${esc(b.accountName || '')}"></label>
      <label class="f">Account number<input id="bk_no" value="${esc(b.accountNo || '')}"></label>
      <label class="f">IBAN <span class="req" style="color:var(--red,#b42318)">*</span><input id="bk_iban" value="${esc(fmtIban(b.iban || ''))}" placeholder="AE07 0331 2345 6789 0123 456" style="font-family:monospace"></label>
      <label class="f">SWIFT / BIC<input id="bk_swift" value="${esc(b.swift || '')}" maxlength="11"></label>
      <label class="f">Branch<input id="bk_branch" value="${esc(b.branch || '')}"></label>
      <label class="f">Currency<input id="bk_cur" value="${esc(b.currency || 'AED')}" maxlength="3"></label>
      <label class="check full" style="margin-top:4px"><input type="checkbox" id="bk_show" ${b.showOnInvoice ? 'checked' : ''}> Show this bank account on tax invoices</label></div>
    <div style="margin-top:8px"><b>Documents</b> <span class="small muted">bank letter, account certificate, cheque copy</span>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:4px" id="bkatts">${(b.attachments || []).map((a, i) => `<button class="btn sm" data-batt="${i}">📎 ${esc(a.name || 'file')}</button>`).join('')}</div>
      <label class="btn sm" style="margin-top:6px">📎 Attach document<input type="file" id="bkfile" accept="image/*,application/pdf" hidden></label></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="bk_ok">Save bank account</button></div>`);
  const g = id => $('#' + id, m.el), set = (id, v) => { if (v) g(id).value = v; };
  const fileB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
  const addPend = f => { pend.push(f); g('bkatts').insertAdjacentHTML('beforeend', `<span class="badge">📎 ${esc(f.name)} (on save)</span>`); };
  g('bkfile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addPend(f); };
  g('bkread').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    g('bkmsg').textContent = 'Reading the document…';
    try {
      const r = await readCompanyDoc(f, 'bank');
      set('bk_bank', r.bankName); set('bk_acn', r.accountName); set('bk_no', r.accountNumber); if (r.iban) g('bk_iban').value = fmtIban(r.iban); set('bk_swift', r.swift); set('bk_branch', r.branch); set('bk_cur', r.currency);
      if (isNew && !clean(g('bk_name').value) && r.bankName) g('bk_name').value = `${r.bankName}${r.accountNumber ? ' - ' + String(r.accountNumber).slice(-4) : ''}`;
      addPend(f); g('bkmsg').textContent = 'Read. Check every field.';
      if (r.iban && !ibanOk(r.iban)) toast('The IBAN read does not pass the IBAN check. Compare it with the letter.', true);
    } catch (er) { g('bkmsg').textContent = ''; toast(errMsg(er), true); }
  };
  m.el.querySelectorAll('[data-batt]').forEach(btn => btn.onclick = () => openAttachment(old.attId || 'bank_' + keyOf(opts.name), (old.attachments || [])[+btn.dataset.batt]));
  g('bk_ok').onclick = async e => {
    const name = isNew ? clean(g('bk_name').value) : opts.name, iban = g('bk_iban').value.replace(/\s+/g, '').toUpperCase();
    if (!name) return toast('Enter the ledger name.', true);
    if (isNew && Object.keys(st().ledgers || {}).some(k => keyOf(k) === keyOf(name))) return toast('A ledger with that name already exists.', true);
    if (!iban) { g('bk_iban').focus(); return toast('Enter the IBAN.', true); }
    if (!ibanOk(iban)) { g('bk_iban').focus(); return toast('This IBAN is not valid. A UAE IBAN is AE + 21 digits (23 characters).', true); }
    e.target.disabled = true;
    try {
      const attId = old.attId || 'bank_' + keyOf(name).replace(/[^a-z0-9]/g, '').slice(0, 30), atts = [...(old.attachments || [])];
      for (const f of pend) atts.push(await uploadAttachment(attId, { name: f.name, type: f.type || 'application/octet-stream', b64: await fileB64(f) }));
      const acct = { bankName: clean(g('bk_bank').value), accountName: clean(g('bk_acn').value), accountNo: clean(g('bk_no').value), iban, swift: clean(g('bk_swift').value).toUpperCase(), branch: clean(g('bk_branch').value), currency: clean(g('bk_cur').value).toUpperCase() || 'AED', showOnInvoice: g('bk_show').checked, attId, attachments: atts };
      const s = { ...st(), ledgers: { ...(st().ledgers || {}), [name]: 'Cash & bank' }, bankAccounts: { ...(st().bankAccounts || {}), [name]: acct } };
      await saveSettings(s); m.close(); toast(isNew ? 'Bank account added' : 'Bank account saved'); if (opts.onSaved) opts.onSaved(name);
    } catch (er) { toast(errMsg(er), true); e.target.disabled = false; }
  };
}
