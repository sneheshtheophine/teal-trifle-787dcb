// Reads company documents through the same AI reader as bills (Supabase Edge Function `read-bill`):
//  - a trade licence (or any company document) → company name, trade name, licence no. and expiry, legal form,
//    emirate, address, phone, email, activities, and TRN if it is printed;
//  - a VAT (TRN) certificate → TRN, registered name, effective date of registration.
// Every value goes into the form for checking; nothing is saved until the person presses Save / Create.
import { sb, toast } from './core.js';
import { fileToImages } from './billreader.js';

const EMIRATES = ['ABU DHABI', 'DUBAI', 'SHARJAH', 'AJMAN', 'UMM AL QUWAIN', 'RAS AL KHAIMAH', 'FUJAIRAH'];
const D = '"YYYY-MM-DD"';
const PROMPTS = {
  passport: `You read a passport copy (photo page, and possibly the last page with the address and family details; up to 3 pages).
Reply with ONLY a JSON object, no other text, empty string when not shown:
{"name":"full name as printed (given names then surname)","passportNo":"","nationality":"country name in English, e.g. India","dob":${D},"gender":"Male or Female","birthPlace":"","passportIssue":${D},"passportExpiry":${D},"passportPlace":"place of issue","fatherName":"","motherName":"","spouseName":"","homeAddress":"the permanent address printed on the last page, one line","fileNo":"passport file number if printed"}`,
  eid: `You read a UAE Emirates ID card (front and back).
Reply with ONLY a JSON object, no other text, empty string when not shown:
{"name":"name in English","eidNo":"ID number as 784-YYYY-NNNNNNN-N","eidExpiry":${D},"eidIssue":${D},"nationality":"","dob":${D},"gender":"Male or Female","occupation":"","employer":"employer / sponsor name","issuingPlace":""}`,
  visa: `You read a UAE residence visa / entry permit / residence permit (e-visa).
Reply with ONLY a JSON object, no other text, empty string when not shown:
{"name":"","visaNo":"file number or entry permit number","uidNo":"U.I.D number","visaIssue":${D},"visaExpiry":${D},"profession":"","sponsor":"sponsor / employer name","passportNo":"","nationality":"","visaType":"e.g. Residence, Employment entry permit"}`,
  insurance: `You read a UAE medical insurance card or policy certificate.
Reply with ONLY a JSON object, no other text, empty string when not shown:
{"name":"member name","insuranceNo":"member / card number","policyNo":"","insuranceProvider":"insurance company","tpa":"TPA / network administrator if printed","insuranceExpiry":${D},"insuranceStart":${D},"network":"plan / network name"}`,
  homeid: `You read a home-country identity document (Indian Aadhaar card, driving licence, national ID card, voter ID, or similar).
Reply with ONLY a JSON object, no other text, empty string when not shown:
{"homeIdType":"Aadhaar, Driving licence, National ID, Voter ID or Other","homeIdNo":"the ID number as printed","homeIdExpiry":${D},"name":"","dob":${D},"homeAddress":"address printed on the card, one line"}`,
  company: `You read a UAE company document (usually a trade licence; it may also be a VAT certificate, a Memorandum of Association or a letterhead).
Reply with ONLY a JSON object, no other text, with these keys (empty string when not shown):
{"companyName":"legal name in English, exactly as printed","tradeName":"","licenseNo":"","licenseIssue":"YYYY-MM-DD","licenseExpiry":"YYYY-MM-DD","legalForm":"e.g. LLC, Sole Establishment, FZE","emirate":"one of ABU DHABI, DUBAI, SHARJAH, AJMAN, UMM AL QUWAIN, RAS AL KHAIMAH, FUJAIRAH","address":"","poBox":"","phone":"","email":"","activities":"main business activities, comma separated","managers":"names of owners or managers, comma separated","trn":"15-digit TRN if printed, digits only"}`,
  bank: `You read a bank letter, account certificate, IBAN letter or cheque from a UAE bank.
Reply with ONLY a JSON object, no other text (empty string when not shown):
{"bankName":"","accountName":"account holder name","accountNumber":"","iban":"IBAN without spaces","swift":"SWIFT / BIC code","branch":"","currency":"e.g. AED"}`,
  trn: `You read a UAE Federal Tax Authority VAT registration certificate (TRN certificate).
Reply with ONLY a JSON object, no other text:
{"trn":"the 15-digit Tax Registration Number, digits only","legalName":"registered legal name in English","effectiveDate":"effective date of registration YYYY-MM-DD","address":"registered address","issueDate":"YYYY-MM-DD"}`,
};

function tidy(r, kind) {
  const o = {}; for (const [k, v] of Object.entries(r || {})) o[k] = typeof v === 'string' ? v.trim() : v;
  if (o.trn) o.trn = String(o.trn).replace(/\D/g, '');
  if (o.iban) o.iban = String(o.iban).replace(/\s+/g, '').toUpperCase();
  if (o.trn && o.trn.length !== 15) o.trnWarn = `The TRN read is ${o.trn.length} digits, not 15. Check it.`;
  if (kind === 'company' && o.emirate) { const e = EMIRATES.find(x => x === String(o.emirate).toUpperCase().trim()) || EMIRATES.find(x => String(o.emirate).toUpperCase().includes(x)); o.emirate = e || ''; }
  for (const k of ['licenseIssue', 'licenseExpiry', 'effectiveDate', 'issueDate', 'dob', 'passportIssue', 'passportExpiry', 'eidExpiry', 'eidIssue', 'visaIssue', 'visaExpiry', 'insuranceExpiry', 'insuranceStart', 'homeIdExpiry']) if (o[k] && !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) o[k] = '';
  if (o.gender && !/^(Male|Female)$/.test(o.gender)) o.gender = /^f/i.test(o.gender) ? 'Female' : /^m/i.test(o.gender) ? 'Male' : '';
  if (o.eidNo) { const dg = String(o.eidNo).replace(/\D/g, ''); if (dg.length === 15) o.eidNo = `${dg.slice(0, 3)}-${dg.slice(3, 7)}-${dg.slice(7, 14)}-${dg.slice(14)}`; }
  return o;
}

/** kind: 'company' (trade licence or company document) or 'trn' (VAT certificate). Returns the fields read. */
export async function readCompanyDoc(file, kind) {
  const pages = kind === 'passport' || kind === 'eid' || kind === 'homeid' ? 3 : 2;   // passport copy: photo page + last page (up to 3 pages); ID cards: front + back
  const images = await fileToImages(file, pages);
  if (!images.length) throw new Error('Choose a photo or PDF of the document.');
  const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt: PROMPTS[kind], images: images.slice(0, pages).map(i => ({ type: i.type, b64: i.b64 })) } });
  if (error) {
    let code = ''; try { const j = await error.context.json(); code = j.error || ''; } catch (_) { /* ignore */ }
    throw new Error(code === 'not_configured' ? 'Document reading is not switched on (ANTHROPIC_API_KEY missing in Supabase).' : code === 'rate_limited' ? 'Today’s reading limit is reached. Fill it in by hand or try tomorrow.' : 'The document reader could not be reached. Check the internet and try again.');
  }
  let r = data && data.result;
  if (typeof r === 'string') { try { r = JSON.parse(r.replace(/```json|```/g, '').trim()); } catch (_) { r = null; } }
  if (!r || typeof r !== 'object') throw new Error('The document could not be read clearly. Use a clear, straight photo or the PDF.');
  return tidy(r, kind);
}

/** a file-picker button: onRead(fields, file) is called with what was read */
export function docReadButton(label, kind, onRead) {
  const wrap = document.createElement('label'); wrap.className = 'btn sm'; wrap.style.cursor = 'pointer';
  wrap.innerHTML = `${label}<input type="file" accept="image/*,application/pdf" hidden>`;
  const inp = wrap.querySelector('input');
  inp.onchange = async () => {
    const f = inp.files[0]; inp.value = ''; if (!f) return;
    const t = wrap.firstChild.textContent; wrap.firstChild.textContent = 'Reading the document…'; wrap.style.pointerEvents = 'none';
    try { const r = await readCompanyDoc(f, kind); onRead(r, f); toast('Document read. Check every field before saving.'); if (r.trnWarn) toast(r.trnWarn, true); }
    catch (e) { toast(e.message || String(e), true); }
    wrap.firstChild.textContent = t; wrap.style.pointerEvents = '';
  };
  return wrap;
}
