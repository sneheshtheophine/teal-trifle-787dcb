/* Price lists on customers (selling price) and suppliers (purchase price), optional, transport companies (settings.fleetOn).
   Each party may carry prices: [{ unit, vtype, rate, from }] — unit = trip unit (gallon, imperial gallon, trip…), vtype = a
   vehicle type or '' for any, from = first date (YYYY-MM-DD) or '' for always. The trip sheet and the drivers' reports take
   the price valid on the trip's DATE, so a price change from a date never changes older trips. No price → old behaviour
   (the last rate used). User request 10 Dec 2026 (Al Maan). */
import { S, E, esc, st } from './core.js';

const { num, clean, keyOf } = E;
export const PRICE_UNITS = { gallon: 'Gallon', igallon: 'Imperial gallon', trip: 'Trip', load: 'Load', litre: 'Litre', m3: 'Cubic metre', ton: 'Ton', kg: 'Kg', hour: 'Hour', day: 'Day', km: 'Km' };
export const pricesOn = (s = st()) => !!(s && s.fleetOn);
const vtypes = () => [...new Set(((st().fleet || {}).vehicles || []).map(v => clean(v.type)).filter(Boolean))].sort();

const partyDoc = name => { const k = keyOf(name); if (!k || !S.co) return null; return E.liveDocs(S.co.docs).find(x => x.d.type === 'party' && keyOf(x.d.name) === k) || null; };

/** the price of this party valid on `date` for this unit (and vehicle type: a line for that type wins over an "any" line); 0 = none */
export function priceOn(name, date, unit, vtype = '') {
  const p = partyDoc(name), L = (p && Array.isArray(p.d.prices) ? p.d.prices : []).filter(x => num(x.rate) && x.unit === unit && (!x.vtype || x.vtype === vtype) && (!x.from || !date || x.from <= date));
  if (!L.length) return 0;
  L.sort((a, b) => String(b.from || '').localeCompare(String(a.from || '')) || (b.vtype ? 1 : 0) - (a.vtype ? 1 : 0));
  // the newest "from" first; for the same date a line for this vehicle type beats an "any" line
  const top = L[0].from || '', same = L.filter(x => (x.from || '') === top);
  return num((same.find(x => x.vtype === vtype) || same[0]).rate);
}

/** the form part for the customer / supplier dialog */
export function priceSection(side, p) {
  if (!pricesOn()) return '';
  const rows = Array.isArray(p.prices) && p.prices.length ? p.prices : [];
  const row = (x = {}) => `<tr><td><select data-pu style="width:150px">${Object.entries(PRICE_UNITS).map(([k, l]) => `<option value="${k}" ${x.unit === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><select data-pv style="width:150px"><option value="">Any vehicle</option>${vtypes().map(t => `<option ${x.vtype === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></td>
    <td><input data-pr type="number" step="any" min="0" value="${esc(x.rate ?? '')}" style="width:100px" class="n"></td>
    <td><input data-pf type="date" value="${esc(x.from || '')}"></td><td><button type="button" class="btn sm ghost" data-pdel aria-label="Remove price">✕</button></td></tr>`;
  return `<fieldset style="margin-top:12px;border:1px solid var(--line,#d9dee5);border-radius:10px;padding:10px 12px"><legend><b>${side === 'supplier' ? 'Purchase prices' : 'Selling prices'}</b> <span class="small muted">(optional)</span></legend>
    <p class="small muted" style="margin:0 0 6px">The trip sheet and the drivers' reports take the price valid on the trip's date. For a new price, add a line with its "From" date: older trips keep the old price.</p>
    <table class="small" id="p_prices"><thead><tr><th>Unit</th><th>Vehicle type</th><th class="n">Price (AED${side === 'customer' ? ', before VAT' : ''})</th><th>From</th><th></th></tr></thead>
      <tbody>${rows.map(row).join('')}</tbody></table>
    <button type="button" class="btn sm" id="p_padd" style="margin-top:6px">+ Add price</button>
    <template id="p_prow">${row({ unit: 'igallon' })}</template></fieldset>`;
}
export function bindPriceSection(el) {
  const t = el.querySelector('#p_prices'); if (!t) return;
  const tb = t.querySelector('tbody'), tpl = el.querySelector('#p_prow');
  el.querySelector('#p_padd').onclick = () => { tb.insertAdjacentHTML('beforeend', tpl.innerHTML); };
  t.addEventListener('click', e => { const b = e.target.closest('[data-pdel]'); if (b) b.closest('tr').remove(); });
}
/** read the price lines from the dialog (undefined = this company has no price lists) */
export function readPriceSection(el) {
  const t = el.querySelector('#p_prices'); if (!t) return undefined;
  return [...t.querySelectorAll('tbody tr')].map(tr => ({ unit: tr.querySelector('[data-pu]').value, vtype: tr.querySelector('[data-pv]').value, rate: num(tr.querySelector('[data-pr]').value), from: tr.querySelector('[data-pf]').value || '' }))
    .filter(x => x.rate > 0).sort((a, b) => a.unit.localeCompare(b.unit) || String(a.from).localeCompare(String(b.from)));
}
