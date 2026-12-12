// Fleet and daily trip sheet (transport companies, e.g. Al Maan Transport; switched on per company with settings fleetOn).
// Vehicles live in settings.fleet.vehicles [{ no, type, basis: 'trip'|'hour'|'day', drivers: [], active }] and are also the
// company's cost centres, so every sale, purchase and expense can carry its vehicle. One trip = one doc of type 'trip':
// { date, vehicle, driver, customer, site, qty, basis, rate, amount, pay: 'credit'|'cash', diesel, litres, salik, other, note }.
// Month end: Invoice from trips (credit trips of a customer → one draft tax invoice with a trip annexure, marked so a trip
// is never invoiced twice) and Vehicle report (trip revenue, diesel, Salik and other trip costs, plus bills and expenses
// entered with the vehicle as cost centre = profit per vehicle).
import { S, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, confirmBox, st, coName, saveDoc, saveSettings, vatReg, download, insertMany, dataPath, modal, ctx } from './core.js';
import { priceOn } from './prices.js';
import { go, base } from './ui.js';
import { partyDialog } from './parties.js';

const { num, r2, clean, keyOf } = E;
const live = () => E.liveDocs(S.co.docs);
export const fleetOn = (s = st()) => !!s.fleetOn;
const fleet = () => st().fleet || { vehicles: [], drivers: [] };
const vehicles = (all = false) => (fleet().vehicles || []).filter(v => all || v.active !== false);
const vOf = no => (fleet().vehicles || []).find(v => v.no === no);
const BASIS = { trip: 'Trip', load: 'Load', gallon: 'Gallon', igallon: 'Imperial gallon', litre: 'Litre', m3: 'Cubic metre', ton: 'Ton', kg: 'Kg', hour: 'Hour', day: 'Day', km: 'Km' };
const plural = b => ({ trip: 'Trips', load: 'Loads', gallon: 'Gallons', igallon: 'Imperial gallons', litre: 'Litres', m3: 'Cubic metres', ton: 'Tons', kg: 'Kg', hour: 'Hours', day: 'Days', km: 'Km' })[b] || 'Units';
const unitSel = (attr, cur) => `<select ${attr}>${Object.entries(BASIS).map(([k, l]) => `<option value="${k}" ${(cur || 'trip') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const suppliers = () => [...new Set(live().filter(x => (x.d.type === 'party' && x.d.side === 'supplier') || x.d.type === 'purchase' || (x.d.type === 'trip' && x.d.supplier)).map(x => clean(x.d.type === 'party' ? x.d.name : x.d.type === 'trip' ? x.d.supplier : x.d.party)).filter(Boolean))].sort();
/** supplier's cost per unit (water, sand…), remembered from the last trip (settings.tripCosts[supplierKey][unit]) */
const costFor = (sup, unit) => num(((st().tripCosts || {})[keyOf(sup)] || {})[unit]);
const TYPES = ['2500 GL', '5000 GL', 'Tipper', 'Unit', 'Pickup', 'Other'];
const monthName = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthEnd = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
/* what was carried (sweet water, sand…): one per trip line; the invoice can total by product */
const PRODUCTS = ['Sweet water', 'Drinking water', 'Sewage water', 'Grey water', 'Sand', 'Gravel', 'Soil'];
const productsUsed = () => [...new Set([...PRODUCTS, ...live().filter(x => x.d.type === 'trip' && x.d.product).map(x => clean(x.d.product))])].sort((a, b) => a.localeCompare(b));
const lastProductOf = cust => { const k = keyOf(cust); if (!k) return ''; const t = live().filter(x => x.d.type === 'trip' && x.d.product && keyOf(x.d.customer) === k).sort((a, b) => b.d.date.localeCompare(a.d.date))[0]; return t ? t.d.product : ''; };
const partyNames = side => new Set(live().filter(x => x.d.type === 'party' && (side === 'supplier' ? x.d.side === 'supplier' : x.d.side !== 'supplier')).map(x => keyOf(x.d.name)));
/** a new customer from the trip sheet: name, legal name (prints on invoices), TRN, phone, email, emirate; resolves with the name or null */
function newParty(side, name0) {
  // the full customer / supplier form (same as Customers → + Customer / + Supplier); after saving, the trip sheet comes back with the name filled in
  return new Promise(res => partyDialog({ prefill: clean(name0 || ''), noEngage: true, group: side === 'supplier' ? 'Payables' : 'Receivables', newSide: side, onSaved: name => res(name || null) }));
}
const newCustomer = name0 => newParty('customer', name0);
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
const customers = () => [...new Set(live().filter(x => (x.d.type === 'party' && x.d.side !== 'supplier') || x.d.type === 'sales' || x.d.type === 'trip').map(x => clean(x.d.type === 'party' ? x.d.name : x.d.type === 'trip' ? x.d.customer : x.d.party)).filter(Boolean))].sort();
const trips = () => live().filter(x => x.d.type === 'trip');
const driversAll = () => [...new Set([...(fleet().drivers || []), ...vehicles(true).flatMap(v => v.drivers || [])].map(clean).filter(Boolean))].sort();
/** customer rate per vehicle type, remembered from the last trip (settings.tripRates[customerKey][type]) */
const rateFor = (cust, type) => num(((st().tripRates || {})[keyOf(cust)] || {})[type]);

/* ====================== Vehicles and drivers ====================== */
export function renderFleet(main) {
  document.title = `Vehicles and drivers | ${coName()} | Basix`;
  const F = JSON.parse(JSON.stringify(fleet())); F.vehicles = F.vehicles || []; F.drivers = F.drivers || [];
  const draw = () => {
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Vehicles and drivers</h1><p>${esc(coName())} · each vehicle is a cost centre, so its trips, sales, bills and expenses add up to its own profit.</p></div>
      <div class="row"><a class="btn" data-link href="${base()}/trips">Trip sheet</a></div></div>
      <div class="tablewrap"><table><thead><tr><th>#</th><th>Vehicle no.</th><th>Type</th><th>Usually charged per</th><th>Drivers (comma between names)</th><th>In use</th><th></th></tr></thead><tbody>
      ${F.vehicles.map((v, i) => `<tr data-i="${i}"><td>${i + 1}</td><td><input data-v="no" value="${esc(v.no)}" style="width:110px"></td>
        <td><input data-v="type" value="${esc(v.type || '')}" list="fl-types" style="width:120px"></td>
        <td>${unitSel('data-v="basis"', v.basis)}</td>
        <td><input data-v="drivers" value="${esc((v.drivers || []).join(', '))}" list="fl-drivers"></td>
        <td><label class="check"><input type="checkbox" data-v="active" ${v.active !== false ? 'checked' : ''}> ${v.active !== false ? 'Yes' : '<span class="muted">No' + (v.note ? ' · ' + esc(v.note) : '') + '</span>'}</label></td>
        <td><button class="btn sm ghost" data-del="${i}" aria-label="Remove">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No vehicles yet.</td></tr>'}</tbody></table></div>
      <div class="row" style="gap:8px;margin-top:10px"><button class="btn" id="fladd">+ Add vehicle</button><span class="grow"></span><button class="btn primary" id="flsave">Save vehicles</button></div>
      <datalist id="fl-types">${TYPES.map(t => `<option value="${t}">`).join('')}</datalist><datalist id="fl-drivers">${driversAll().map(d => `<option value="${esc(d)}">`).join('')}</datalist>`;
    $$('[data-v]', main).forEach(inp => inp.onchange = () => { const v = F.vehicles[+inp.closest('tr').dataset.i], k = inp.dataset.v;
      v[k] = k === 'active' ? inp.checked : k === 'drivers' ? inp.value.split(/[,&]/).map(clean).filter(Boolean) : clean(inp.value); if (k === 'active') draw(); });
    $$('[data-del]', main).forEach(b => b.onclick = () => { F.vehicles.splice(+b.dataset.del, 1); draw(); });
    $('#fladd', main).onclick = () => { F.vehicles.push({ no: '', type: '', basis: 'trip', drivers: [], active: true }); draw(); };
    $('#flsave', main).onclick = async () => {
      F.vehicles = F.vehicles.filter(v => clean(v.no));
      const dup = F.vehicles.find((v, i) => F.vehicles.findIndex(w => keyOf(w.no) === keyOf(v.no)) !== i); if (dup) return toast(`Vehicle ${dup.no} is twice in the list.`, true);
      F.drivers = [...new Set(F.vehicles.flatMap(v => v.drivers || []))].sort();
      const ccs = [...new Set([...(st().costCentres || []).map(c => typeof c === 'string' ? c : c.name), ...F.vehicles.map(v => v.no)])];
      try { await saveSettings({ ...st(), fleet: F, costCentresOn: true, costCentres: ccs }); toast(`${F.vehicles.length} vehicles saved`); renderFleet(main); } catch (er) { toast(errMsg(er), true); }
    };
  };
  draw();
}

/* ====================== Daily trip sheet ====================== */
const fmtR = v => { v = num(v); return v && Math.abs(v) < 1 ? v.toFixed(3) : fmt(v); };
const dpOf = r => num(r) && Math.abs(num(r)) < 1 ? { rateDp: 3 } : {};
/* purchase side of a trip: bought quantity (blank = same as sold), cost rate, discount / round off → net purchase */
const buyQ = d => d.buyQty !== '' && d.buyQty != null ? d.buyQty : d.qty;
// purchase side: amount, VAT (% of the amount, or the typed VAT amount), total, discount / round off, net total
const buyGross = d => r2(num(buyQ(d)) * num(d.costRate));
const buyVatOf = d => d.buyVat !== '' && d.buyVat != null && !isNaN(parseFloat(d.buyVat)) ? r2(num(d.buyVat)) : r2(buyGross(d) * num(d.buyVatPct) / 100);
const buyTot = d => r2(buyGross(d) + buyVatOf(d)), buyNet = d => r2(buyTot(d) - num(d.buyDisc));
// the trip's cost for Vehicle P&L: a VAT-registered company gets the supplier's VAT back, so it is not a cost there
const costOf = d => vatReg() ? r2(buyGross(d) - num(d.buyDisc)) : buyNet(d);
const blankTrip = (v, date) => ({ type: 'trip', date, vehicle: v.no, driver: (v.drivers || [])[0] || '', customer: '', doNo: '', site: '', qty: 1, basis: v.basis || 'trip', rate: '', amount: '', pay: 'credit', supplier: '', supDo: '', costRate: '', cost: '', diesel: '', litres: '', salik: '', other: '', note: '' });
const FSK = 'ezb-tg-fullscreen', fsOn = () => { try { return localStorage.getItem(FSK) === '1'; } catch { return false; } };   // trip sheet full screen (menus hidden), remembered on this device
const TS = { from: '', to: '', entry: '', month: '', vehicle: '', sort: null, dir: 1, f: {} };   // trip sheet: dates shown, date and vehicle for new rows, sort, filters
export function renderTrips(main, query) {
  // Trip sheet as one grid: pick the vehicle at the top, type its trips down the rows (100 empty rows), pick the next
  // vehicle, carry on. Every row has its own date, vehicle and driver. Click a heading to sort; the filter row narrows
  // by vehicle, driver, customer, supplier… Saved trips of the chosen dates are listed above the empty rows.
  document.title = `Trip sheet | ${coName()} | Basix`;
  const V = vehicles();
  if (!V.length) { main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Trip sheet</h1></div></div><div class="note">No vehicles yet. <a data-link href="${base()}/fleet">Add the vehicles and drivers</a> first.</div>`; return; }
  const qd = query.get('date'), ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  if (ok(qd)) { TS.month = qd.slice(0, 7); TS.entry = qd; TS.from = qd.slice(0, 8) + '01'; TS.to = monthEnd(qd.slice(0, 7)); }
  if (ok(query.get('from'))) TS.from = query.get('from'); if (ok(query.get('to'))) TS.to = query.get('to');
  if (!ok(TS.from)) TS.from = today().slice(0, 8) + '01'; if (!ok(TS.to)) TS.to = monthEnd(today().slice(0, 7)); if (!/^\d{4}-\d{2}$/.test(TS.month)) TS.month = today().slice(0, 7);
  // date a new row gets when its date is left empty: the last date typed in this month, else today (if in the month), else the 1st
  const defDate = () => TS.entry && TS.entry.slice(0, 7) === TS.month ? TS.entry : today().slice(0, 7) === TS.month ? today() : TS.month + '-01';
  const monLabel = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (!vOf(TS.vehicle) || vOf(TS.vehicle).active === false) TS.vehicle = V[0].no;
  const lockIds = new Map();
  for (const x of live()) { if (x.d.type === 'sales' && x.d.tripInvoice) for (const id of x.d.tripInvoice.ids || []) lockIds.set(id, 'Invoiced'); if (x.d.type === 'purchase' && x.d.tripBill) for (const id of x.d.tripBill.ids || []) if (!lockIds.has(id)) lockIds.set(id, 'Billed'); }
  const inP = d => d >= TS.from && d <= TS.to;
  const rows = trips().filter(x => inP(x.d.date || '')).sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '') || String(a.d.createdAt || '').localeCompare(String(b.d.createdAt || '')))
    .map(x => ({ id: x.id, d: { ...x.d }, lock: lockIds.get(x.id) || (x.d.invoice ? 'Invoiced' : '') }));
  const addBlanks = n => { for (let i = 0; i < n; i++) rows.push({ blank: true, d: null }); };
  addBlanks(Math.max(100 - rows.length, 20));
  const removed = [];
  let dirty = false, custSet = partyNames('customer'), supSet = partyNames('supplier');
  const drs = driversAll(), total = d => r2(num(d.qty) * num(d.rate)), cost = d => buyNet(d);
  const vLabel = v => `${v.no}${v.type ? ' · ' + v.type : ''}`;
  // dates typed as 5, 5/12 or 05/12/2026 (day first); blank → the date for new rows
  const parseD = s => { s = String(s || '').trim(); if (!s) return ''; if (ok(s)) return s; const m = s.match(/^(\d{1,2})(?:[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?)?$/); if (!m) return null;
    const y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : TS.month.slice(0, 4), mo = m[2] ? m[2].padStart(2, '0') : TS.month.slice(5, 7), d = m[1].padStart(2, '0'), iso = `${y}-${mo}-${d}`;
    return isNaN(Date.parse(iso)) || new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) !== iso ? null : iso; };
  const dow = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) : '';
  // customer DO numbers: next after the highest used anywhere (prefix and zero padding kept)
  const doTail = s => { const m = String(s || '').trim().match(/^(.*?)(\d+)$/); return m ? { pre: m[1], n: +m[2], w: m[2].length } : null; };
  const nextDo = () => { const here = new Set(rows.map(r => r.id).filter(Boolean)); let top = null; const see = s => { const t = doTail(s); if (t && (!top || t.n > top.n)) top = t; };
    for (const x of trips()) if (!here.has(x.id)) see(x.d.doNo); for (const r of rows) if (r.d) see(r.d.doNo); return top ? top.pre + String(top.n + 1).padStart(top.w, '0') : ''; };
  const driverOpts = (vno, cur) => { const v = vOf(vno) || {}; return [...new Set([cur, ...(v.drivers || []), ...drs].filter(Boolean))].map(n => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('') + `<option value="" ${cur ? '' : 'selected'}>—</option>`; };
  const COLS = [['date', 'Date'], ['vehicle', 'Vehicle'], ['driver', 'Driver'], ['customer', 'Customer'], ['doNo', 'DO no.'], ['site', 'Site'], ['product', 'Product'], ['qty', 'Qty'], ['basis', 'Unit'], ['rate', 'Rate'], ['amount', 'Amount'],
    ['supplier', 'Bought from'], ['supDo', 'Purchase DO'], ['buyQty', 'Bought qty'], ['costRate', 'Cost rate'], ['costGross', 'Purchase amt'], ['buyVatPct', 'VAT %'], ['buyVat', 'VAT'], ['buyTotal', 'Total'], ['buyDisc', 'Disc / round off'], ['cost', 'Net purchase'], ['buyPay', 'Purchase paid'], ['pay', 'Sale paid'], ['diesel', 'Diesel'], ['salik', 'Salik'], ['other', 'Other'], ['note', 'Note']];
  const hKey = 'ezb-tg-hide-' + S.co.key, HID = new Set((() => { try { return JSON.parse(localStorage.getItem(hKey) || '[]'); } catch { return []; } })());
  const saveHid = () => { try { localStorage.setItem(hKey, JSON.stringify([...HID])); } catch { /* private mode */ } };
  const VC = () => COLS.filter(([k]) => !HID.has(k));
  const NUMK = new Set(['qty', 'rate', 'amount', 'buyQty', 'costRate', 'costGross', 'buyVatPct', 'buyVat', 'buyTotal', 'buyDisc', 'cost', 'diesel', 'salik', 'other']);
  const valOf = (d, k) => k === 'amount' ? total(d) : k === 'costGross' ? buyGross(d) : k === 'buyVat' ? buyVatOf(d) : k === 'buyTotal' ? buyTot(d) : k === 'cost' ? buyNet(d) : k === 'buyQty' ? buyQ(d) : k === 'basis' ? BASIS[d.basis] || d.basis : d[k];
  const view = () => {
    const f = TS.f, has = (v, q) => !q || String(v || '').toLowerCase().includes(q.toLowerCase());
    let list = rows.map((r, i) => ({ r, i })).filter(({ r }) => !r.blank && r.d && !r.del);
    list = list.filter(({ r }) => (!f.vehicle || r.d.vehicle === f.vehicle) && (!f.driver || r.d.driver === f.driver) && (!f.pay || (r.d.pay || 'credit') === f.pay)
      && has(fdate(r.d.date), f.date) && has(r.d.customer, f.customer) && has(r.d.doNo, f.doNo) && has(r.d.site, f.site) && has(r.d.product, f.product) && has(r.d.supplier, f.supplier) && has(r.d.supDo, f.supDo) && has(r.d.note, f.note));
    if (TS.sort) { const k = TS.sort, nk = NUMK.has(k); list.sort((a, b) => { const x = valOf(a.r.d, k), y = valOf(b.r.d, k); const c = nk ? num(x) - num(y) : String(x || '').localeCompare(String(y || ''), undefined, { numeric: true }); return c * TS.dir || (a.r.d.date || '').localeCompare(b.r.d.date || ''); }); }
    return list.concat(rows.map((r, i) => ({ r, i })).filter(({ r }) => r.blank));
  };
  // what an empty row shows (and becomes when typed into) for the chosen vehicle: its last trip's driver, customer, site,
  // product, quantity, unit, rate and supplier; with no trip yet, the vehicle's driver, unit and tank size
  const vDef = vno => {
    const v = vOf(vno) || V[0], mine = [...trips().filter(x => x.d.vehicle === v.no).map(x => x.d), ...rows.filter(z => z.d && !z.blank && !z.del && z.d.vehicle === v.no).map(z => z.d)]
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    let lt = mine[mine.length - 1], own = !!lt;
    if (!lt && v.type) {   // no trip yet for this vehicle: copy the last trip of a vehicle of the same type (driver stays this vehicle's)
      const same = new Set(vehicles(true).filter(x => x.type === v.type).map(x => x.no));
      lt = [...trips().map(x => x.d), ...rows.filter(z => z.d && !z.blank && !z.del).map(z => z.d)].filter(x => same.has(x.vehicle)).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).pop();
    }
    if (lt) return { vehicle: v.no, driver: (own && lt.driver) || (v.drivers || [])[0] || '', customer: lt.customer || '', site: lt.site || '', product: lt.product || '', qty: lt.qty, basis: lt.basis || v.basis || 'trip', rate: lt.rate || '', supplier: lt.supplier || '', costRate: lt.costRate || '', pay: lt.pay || 'credit' };
    const cap = (String(v.type || '').match(/(\d[\d,]*)\s*(?:GL|gal)/i) || [])[1];
    return { vehicle: v.no, driver: (v.drivers || [])[0] || '', qty: cap && /gallon/.test(v.basis || '') ? cap.replace(/,/g, '') : 1, basis: v.basis || 'trip', pay: 'credit' };
  };
  let DEF = {};
  const newRow = r => { r.blank = false; r.fresh = true; r.d = { ...blankTrip(vOf(TS.vehicle) || V[0], defDate()), ...vDef(TS.vehicle) }; };
  const cell = (r, i, k) => {
    const ph = r.blank, d = r.d || (ph ? DEF : {}), dis = r.lock ? 'disabled' : '';
    const inp = (w, extra = '') => `<input data-k="${k}" value="${esc(d[k] ?? '')}" style="width:${w}px" ${extra} ${dis}>`;
    switch (k) {
      case 'date': return `<td class="nowrap"><input data-k="date" value="${esc(d.date ? fdate(d.date) : '')}" placeholder="${esc(fdate(defDate()))}" style="width:96px" ${dis}><span class="tg-dow">${esc(dow(d.date))}</span></td>`;
      case 'vehicle': return `<td><select data-k="vehicle" style="width:120px" ${dis}>${vehicles(true).map(v => `<option value="${esc(v.no)}" ${v.no === d.vehicle ? 'selected' : ''}>${esc(v.no)}</option>`).join('')}</select></td>`;
      case 'driver': return `<td><select data-k="driver" style="width:120px" ${dis}>${driverOpts(d.vehicle, d.driver)}</select></td>`;
      case 'customer': return `<td><input data-k="customer" list="tr-cust" value="${esc(d.customer || '')}" style="width:150px" ${dis}><a href="#" class="tg-new" data-newp="customer" ${clean(d.customer) && !custSet.has(keyOf(d.customer)) ? '' : 'hidden'}>+ Add new customer</a></td>`;
      case 'doNo': return `<td>${inp(84)}</td>`;
      case 'site': return `<td>${inp(110)}</td>`;
      case 'product': return `<td>${inp(110, 'list="tr-prod"')}</td>`;
      case 'qty': return `<td>${inp(74, 'type="number" step="any" class="n"')}</td>`;
      case 'basis': return `<td>${unitSel(`data-k="basis" style="width:96px" ${dis}`, d.basis || 'trip')}</td>`;
      case 'rate': return `<td>${inp(70, 'type="number" step="any" class="n"')}</td>`;
      case 'amount': return `<td class="n tg-amt">${r.d && total(d) ? fmt(total(d)) : ''}</td>`;
      case 'supplier': return `<td><input data-k="supplier" list="tr-sup" value="${esc(d.supplier || '')}" style="width:130px" ${dis}><a href="#" class="tg-new" data-newp="supplier" ${clean(d.supplier) && !supSet.has(keyOf(d.supplier)) ? '' : 'hidden'}>+ Add new supplier</a></td>`;
      case 'supDo': return `<td>${inp(84)}</td>`;
      case 'buyQty': return `<td><input data-k="buyQty" type="number" step="any" class="n" value="${esc(d.buyQty ?? '')}" placeholder="${esc(d.qty ?? '')}" title="Quantity bought from the supplier (blank = same as sold)" style="width:74px" ${dis}></td>`;
      case 'costRate': return `<td>${inp(70, 'type="number" step="any" class="n"')}</td>`;
      case 'costGross': return `<td class="n tg-cg">${r.d && buyGross(d) ? fmt(buyGross(d)) : ''}</td>`;
      case 'buyVatPct': return `<td><select data-k="buyVatPct" style="width:70px" ${dis}><option value="" ${num(d.buyVatPct) ? '' : 'selected'}>0%</option><option value="5" ${num(d.buyVatPct) === 5 ? 'selected' : ''}>5%</option></select></td>`;
      case 'buyVat': return `<td><input data-k="buyVat" type="number" step="any" class="n" value="${esc(d.buyVat ?? '')}" placeholder="${r.d && buyVatOf({ ...d, buyVat: '' }) ? esc(fmt(buyVatOf({ ...d, buyVat: '' }))) : ''}" title="VAT amount (blank = worked out from VAT %)" style="width:70px" ${dis}></td>`;
      case 'buyTotal': return `<td class="n tg-ct">${r.d && buyTot(d) ? fmt(buyTot(d)) : ''}</td>`;
      case 'buyPay': return `<td><select data-k="buyPay" style="width:82px" ${dis}><option value="credit" ${d.buyPay !== 'cash' ? 'selected' : ''}>Credit</option><option value="cash" ${d.buyPay === 'cash' ? 'selected' : ''}>Cash</option></select></td>`;
      case 'buyDisc': return `<td>${inp(70, 'type="number" step="any" class="n" title="Discount or round off from the supplier (minus to add)"')}</td>`;
      case 'cost': return `<td class="n tg-cn">${r.d && (buyGross(d) || num(d.buyDisc)) ? fmt(buyNet(d)) : ''}</td>`;
      case 'pay': return `<td><select data-k="pay" style="width:82px" ${dis}><option value="credit" ${d.pay !== 'cash' ? 'selected' : ''}>Credit</option><option value="cash" ${d.pay === 'cash' ? 'selected' : ''}>Cash</option></select></td>`;
      case 'diesel': case 'salik': case 'other': return `<td>${inp(64, 'type="number" step="any" class="n"')}</td>`;
      case 'note': return `<td>${inp(120)}</td>`;
    }
    return '<td></td>';
  };
  const rowHtml = ({ r, i }, n) => `<tr data-r="${i}" class="${r.blank ? 'tg-blank' : ''}${r.lock ? ' tg-lock' : ''}" ${r.lock ? `title="${esc(r.lock)}: change it on the invoice / bill"` : ''}><td class="tg-sl">${n + 1}</td>${VC().map(([k]) => cell(r, i, k)).join('')}<td>${r.lock ? `<span class="badge green">${esc(r.lock)}</span>` : r.blank ? '' : `<button class="btn sm ghost" data-rm title="Remove this trip" aria-label="Remove this trip">✕</button>`}</td></tr>`;
  const sums = () => { const L = rows.filter(r => r.d && !r.blank && !r.del && inP(r.d.date || '')); return { n: L.length, amt: r2(L.reduce((t, r) => t + total(r.d), 0)), cost: r2(L.reduce((t, r) => t + cost(r.d), 0)), diesel: r2(L.reduce((t, r) => t + num(r.d.diesel), 0)), veh: new Set(L.map(r => r.d.vehicle)).size }; };
  const draw = () => {
    DEF = vDef(TS.vehicle);
    const v = vOf(TS.vehicle) || V[0], vw = view(), fl = TS.f, sel = (k, opts) => `<select data-f="${k}" aria-label="Filter ${k}"><option value="">All</option>${opts.map(o => `<option ${fl[k] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    const txt = k => `<input data-f="${k}" value="${esc(fl[k] || '')}" placeholder="filter" aria-label="Filter ${k}">`;
    main.innerHTML = `<div class="pagehead tg-head tg-full"><div class="grow"><h1>Trip sheet</h1></div>
        <div class="row tg-acts"><button class="btn sm" id="trnewc">+ New customer</button><a class="btn sm ghost" data-link href="${base()}/trip-invoice">Invoice from trips</a><a class="btn sm ghost" data-link href="${base()}/trip-bill">Supplier bill</a><a class="btn sm ghost" data-link href="${base()}/vehicle-report">Vehicle report</a><a class="btn sm ghost" data-link href="${base()}/fleet">Vehicles</a></div></div>
      <div class="tg-top tg-full noprint">
        <label class="f tg-veh" title="New rows take this vehicle and its driver">New rows for<select id="tgv">${V.map(x => `<option value="${esc(x.no)}" ${x.no === v.no ? 'selected' : ''}>${esc(vLabel(x))}${(x.drivers || []).length ? ' — ' + esc(x.drivers.join(', ')) : ''}</option>`).join('')}</select></label>
        <label class="f" title="New rows take this month: type just the day in Date">Month<select id="tgm">${(() => { const out = [], d0 = new Date(Date.UTC(+today().slice(0, 4), +today().slice(5, 7) - 1, 1)); for (let k = 1; k >= -13; k--) { const d = new Date(d0); d.setUTCMonth(d.getUTCMonth() + k); out.push(d.toISOString().slice(0, 7)); } if (!out.includes(TS.month)) out.push(TS.month); return out.sort().reverse(); })().map(ym => `<option value="${ym}" ${ym === TS.month ? 'selected' : ''}>${esc(monLabel(ym))}</option>`).join('')}</select></label>
        <span class="tg-sep"></span>
        <label class="f">Show<input id="tgf" value="${esc(fdate(TS.from))}" style="width:106px" aria-label="Show from"></label><label class="f">to<input id="tgt" value="${esc(fdate(TS.to))}" style="width:106px"></label>
        <div class="tg-colw"><button class="btn sm" id="tgcols" aria-expanded="false">Columns${HID.size ? ` · ${HID.size} hidden` : ''} ▾</button>
          <div class="tg-colp" id="tgcolp" hidden><div class="row" style="gap:6px;margin-bottom:8px"><button class="btn sm primary" id="tgshowall">Show all columns</button><button class="btn sm" id="tghideextra" title="Hide Diesel, Salik, Other and Note">Hide diesel, Salik, other, note</button></div>
            <div class="tg-colgrid">${COLS.filter(([k]) => k !== 'date' && k !== 'customer').map(([k, l]) => `<label class="check"><input type="checkbox" data-col="${k}" ${HID.has(k) ? '' : 'checked'}> ${esc(l)}</label>`).join('')}</div>
            <p class="small muted" style="margin:8px 0 0">Hidden columns keep their figures; they are only out of sight on this device.</p></div></div>
        <span class="tg-sep"></span>
        <div class="tg-jump"><button class="btn sm" data-jump="start" title="Go to the start of the row">⇤ Start</button><button class="btn sm" data-jump="buy" title="Go to the purchase columns">Purchase</button><button class="btn sm" data-jump="end" title="Go to the end of the row">End ⇥</button></div>
        <button class="btn sm tg-fsbtn" id="tgfs" title="Hide the menus to see more rows">${fsOn() ? '✕ Exit full screen' : '⛶ Full screen'}</button>
      </div>
      <div class="tg-topscroll tg-full noprint" id="tgts" aria-label="Scroll the sheet left and right"><div></div></div>
      <div class="tablewrap tg-wrap tg-full"><table class="tg"><thead><tr><th class="tg-sl">Sl</th>${VC().map(([k, l]) => `<th class="${NUMK.has(k) ? 'n' : ''}" data-sort="${k}" role="button" tabindex="0" aria-sort="${TS.sort === k ? (TS.dir > 0 ? 'ascending' : 'descending') : 'none'}">${l}${TS.sort === k ? (TS.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th></th></tr>
        <tr class="tg-filter"><th></th>${VC().map(([k]) => `<th>${k === 'vehicle' ? sel('vehicle', vehicles(true).map(x => x.no)) : k === 'driver' ? sel('driver', drs) : k === 'pay' ? `<select data-f="pay" aria-label="Filter pay"><option value="">All</option><option value="credit" ${fl.pay === 'credit' ? 'selected' : ''}>Credit</option><option value="cash" ${fl.pay === 'cash' ? 'selected' : ''}>Cash</option></select>` : ['date', 'customer', 'doNo', 'site', 'product', 'supplier', 'supDo', 'note'].includes(k) ? txt(k) : ''}</th>`).join('')}<th>${Object.values(fl).some(Boolean) || TS.sort ? '<button class="btn sm ghost" id="tgclr" title="Clear filters and sorting">Clear</button>' : ''}</th></tr></thead>
        <tbody>${vw.map(rowHtml).join('')}</tbody><tfoot><tr id="tgfoot"></tr></tfoot></table></div>
      <div class="formbar tg-bar tg-full"><button class="btn primary" id="trsave">Save</button><button class="btn" id="tgmore">+ 50 more rows</button><span class="small muted" id="trmsg">${dirty ? 'Not saved yet' : ''}</span><div class="tg-stats" id="tgstats"></div></div>
      <datalist id="tr-cust">${customers().map(c => `<option value="${esc(c)}">`).join('')}</datalist><datalist id="tr-prod">${productsUsed().map(c => `<option value="${esc(c)}">`).join('')}</datalist><datalist id="tr-sup">${suppliers().map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
    foot(); dupMark(); bind();
    // scroll bar above the sheet (same as the one at the bottom) + jump buttons
    const wrap = $('.tg-wrap', main), ts = $('#tgts', main), tbl = $('table.tg', main);
    const size = () => { ts.firstElementChild.style.width = Math.max(0, tbl.scrollWidth - wrap.clientWidth + ts.clientWidth) + 'px'; };   // same scroll range as the sheet
    document.documentElement.classList.toggle('tg-fs', fsOn());
    $('#tgfs', main).onclick = () => { try { localStorage.setItem(FSK, fsOn() ? '0' : '1'); } catch { /* private mode */ } draw(); window.scrollTo(0, 0); };
    const h1 = $('table.tg thead tr:first-child th', main); if (h1) $$('table.tg thead tr.tg-filter th', main).forEach(th => { th.style.top = h1.offsetHeight + 'px'; });   // filter row sits right under the headings
    const fit = () => { const bar = $('.tg-bar', main), top = wrap.getBoundingClientRect().top + window.scrollY; wrap.style.maxHeight = Math.max(320, window.innerHeight - top - (bar ? bar.offsetHeight : 0) - 8) + 'px'; };   // sheet fills the window
    fit(); window.removeEventListener('resize', TS.fit || fit); TS.fit = fit; window.addEventListener('resize', fit);
    size(); requestAnimationFrame(size); if (window.ResizeObserver) new ResizeObserver(size).observe(wrap);
    let lock = false; const sync = (a, b) => () => { if (lock) return; lock = true; b.scrollLeft = a.scrollLeft; requestAnimationFrame(() => { lock = false; }); };
    ts.onscroll = sync(ts, wrap); wrap.addEventListener('scroll', sync(wrap, ts));
    $$('[data-jump]', main).forEach(b => b.onclick = () => { const j = b.dataset.jump, th = $('th[data-sort="supplier"]', main) || $('th[data-sort="buyQty"]', main), sl = $('th.tg-sl', main);
      const x = j === 'start' ? 0 : j === 'end' ? wrap.scrollWidth : th ? th.offsetLeft - (sl ? sl.offsetWidth : 0) - 8 : 0; lock = true; wrap.scrollLeft = x; ts.scrollLeft = wrap.scrollLeft; requestAnimationFrame(() => requestAnimationFrame(() => { lock = false; })); });
  };
  const foot = () => {
    const vis = $$('tbody tr[data-r]', main).map(tr => rows[+tr.dataset.r]).filter(r => r && r.d && !r.blank && !r.del), sm = k => r2(vis.reduce((t, r) => t + num(r.d[k]), 0));
    const f = $('#tgfoot', main); if (!f) return;
    const one = new Set(vis.map(r => r.d.basis)).size === 1, tsum = fn => r2(vis.reduce((t, r) => t + fn(r.d), 0));
    const FT = { qty: () => one ? fmt(sm('qty')) : '', basis: () => one && vis.length ? esc(plural(vis[0].d.basis)) : '', amount: () => `<b>${fmt(tsum(total))}</b>`, buyQty: () => one ? fmt(tsum(x => num(buyQ(x)))) : '',
      costGross: () => fmt(tsum(buyGross)), buyVat: () => fmt(tsum(buyVatOf)), buyTotal: () => fmt(tsum(buyTot)), buyDisc: () => fmt(sm('buyDisc')), cost: () => `<b>${fmt(tsum(buyNet))}</b>`, diesel: () => fmt(sm('diesel')), salik: () => fmt(sm('salik')), other: () => fmt(sm('other')) };
    f.innerHTML = `<td></td>` + VC().map(([k], i) => i === 0 ? `<td class="nowrap"><b>${vis.length}</b> trips${Object.values(TS.f).some(Boolean) ? ' (filtered)' : ''}</td>` : `<td class="${NUMK.has(k) ? 'n' : 'small'}">${FT[k] ? FT[k]() : ''}</td>`).join('') + '<td></td>';
    const msg = $('#trmsg', main); if (msg) msg.textContent = dirty ? 'Not saved yet' : '';
    const s = sums(), st2 = $('#tgstats', main); if (st2) st2.innerHTML = `<span><b>${s.n}</b> trips</span><span>Sales AED <b>${fmt(s.amt)}</b></span><span>Purchases <b>${fmt(s.cost)}</b></span><span class="${s.amt - s.cost < 0 ? 'tg-neg' : 'tg-pos'}">Margin <b>${fmt(r2(s.amt - s.cost))}</b></span><span>Diesel <b>${fmt(s.diesel)}</b></span><span><b>${s.veh}</b> / ${V.length} vehicles</span>`;
  };
  const dupMark = () => {
    const c = new Map(), here = new Set(rows.map(r => r.id).filter(Boolean)), add = s => { const k = clean(s).toLowerCase(); if (k) c.set(k, (c.get(k) || 0) + 1); };
    for (const x of trips()) if (!here.has(x.id)) add(x.d.doNo); for (const r of rows) if (r.d && !r.del) add(r.d.doNo);
    $$('input[data-k="doNo"]', main).forEach(inp => { const bad = c.get(clean(inp.value).toLowerCase()) > 1; inp.style.borderColor = bad ? '#c0392b' : ''; inp.title = bad ? 'This DO no. is used on another trip' : ''; });
  };
  // after a change: write the row's values back into its cells (no full redraw, so the cursor stays where it is)
  const paintRow = (tr, r) => {
    const d = r.d; tr.classList.remove('tg-blank');
    for (const el of $$('[data-k]', tr)) { const k = el.dataset.k; if (el === document.activeElement && k !== 'date') continue;
      if (k === 'vehicle') { el.innerHTML = vehicles(true).map(v => `<option value="${esc(v.no)}" ${v.no === d.vehicle ? 'selected' : ''}>${esc(v.no)}</option>`).join(''); continue; }
      if (k === 'driver') { el.innerHTML = driverOpts(d.vehicle, d.driver); continue; }
      if (k === 'date') { el.value = d.date ? fdate(d.date) : ''; continue; }
      el.value = d[k] ?? (k === 'pay' || k === 'buyPay' ? 'credit' : ''); }
    const dw = $('.tg-dow', tr); if (dw) dw.textContent = dow(d.date);
    const put = (c, v) => { const e = $(c, tr); if (e) e.textContent = v; };
    put('.tg-amt', total(d) ? fmt(total(d)) : ''); put('.tg-cg', buyGross(d) ? fmt(buyGross(d)) : ''); put('.tg-ct', buyTot(d) ? fmt(buyTot(d)) : ''); { const bv = $('[data-k="buyVat"]', tr); if (bv) bv.placeholder = buyVatOf({ ...d, buyVat: '' }) ? fmt(buyVatOf({ ...d, buyVat: '' })) : ''; } put('.tg-cn', buyGross(d) || num(d.buyDisc) ? fmt(buyNet(d)) : '');
    const bq = $('[data-k="buyQty"]', tr); if (bq) bq.placeholder = d.qty ?? '';
    const nc = $('[data-newp="customer"]', tr); if (nc) nc.hidden = !(clean(d.customer) && !custSet.has(keyOf(d.customer)));
    const ns = $('[data-newp="supplier"]', tr); if (ns) ns.hidden = !(clean(d.supplier) && !supSet.has(keyOf(d.supplier)));
    const last = tr.lastElementChild; if (last && !last.querySelector('[data-rm]') && !r.lock) { last.innerHTML = '<button class="btn sm ghost" data-rm title="Remove this trip" aria-label="Remove this trip">✕</button>'; last.firstChild.onclick = () => rm(tr); }
  };
  const fill = (r, k) => {
    const d = r.d, vt = (vOf(d.vehicle) || {}).type || '';
    // price lists (customer / supplier, optional): the price valid on the trip's date; replaces only an empty rate or one the list filled before
    if (['customer', 'supplier', 'basis', 'date', 'vehicle'].includes(k)) {
      const day = d.date || defDate();
      if (clean(d.customer)) { const pl = priceOn(d.customer, day, d.basis, vt); if (pl && (!num(d.rate) || num(d.rate) === r.plSale)) { d.rate = String(pl); r.plSale = pl; } }
      if (clean(d.supplier)) { const pc = priceOn(d.supplier, day, d.basis, vt); if (pc && (!num(d.costRate) || num(d.costRate) === r.plCost)) { d.costRate = String(pc); r.plCost = pc; } }
    }
    if (k === 'vehicle') { const v = vOf(d.vehicle) || {}; d.driver = (v.drivers || [])[0] || d.driver; if (!num(d.rate)) d.basis = v.basis || d.basis; }
    if (k === 'customer' && clean(d.customer)) {
      if (!clean(d.product)) d.product = lastProductOf(d.customer);
      if (!num(d.rate)) { const rt = rateFor(d.customer, vt + '|' + d.basis) || (d.basis === 'trip' ? rateFor(d.customer, vt) : 0); if (rt) d.rate = String(rt); }
      // nothing remembered for this unit: take unit, rate and supplier from this customer's last trip (same vehicle type first)
      const k2 = keyOf(d.customer), past = [...trips().map(x => x.d), ...rows.filter(z => z.d && !z.blank && z.d !== d).map(z => z.d)].filter(x => keyOf(x.customer) === k2).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      const lt = past.find(x => ((vOf(x.vehicle) || {}).type || '') === vt) || past[0];
      if (lt && !num(d.rate) && num(lt.rate)) { d.basis = lt.basis || d.basis; d.rate = String(lt.rate); if (num(d.qty) === 1 && lt.basis !== 'trip' && lt.vehicle === d.vehicle && num(lt.qty)) d.qty = String(lt.qty); }
      if (lt && !clean(d.supplier) && clean(lt.supplier)) { d.supplier = lt.supplier; if (!num(d.costRate)) d.costRate = String(lt.costRate || ''); }
      if (lt && !clean(d.site) && clean(lt.site)) d.site = lt.site;
    }
    if ((k === 'customer' || k === 'qty' || k === 'rate') && clean(d.customer) && !clean(d.doNo) && !r.noAuto && !r.lock) d.doNo = nextDo();
    if ((k === 'supplier' || k === 'basis') && clean(d.supplier) && !num(d.costRate)) { const ct = costFor(d.supplier, d.basis); if (ct) d.costRate = String(ct); }
    if (k === 'basis' && clean(d.customer) && !priceOn(d.customer, d.date || defDate(), d.basis, vt)) { const rt = rateFor(d.customer, vt + '|' + d.basis); if (rt) d.rate = String(rt); }
  };
  const rm = tr => { const r = rows[+tr.dataset.r]; if (!r || r.lock) return; if (r.id) { r.del = true; removed.push(r); } else { r.d = null; r.blank = true; } dirty = true; draw(); };
  const bind = () => {
    $('#tgv', main).onchange = e => { TS.vehicle = e.target.value; draw(); const b = $('tbody tr.tg-blank [data-k="customer"]', main); if (b) { b.scrollIntoView({ block: 'center' }); b.focus(); } };
    $('#tgm', main).onchange = e => { const ym = e.target.value; if (dirty && !confirm('Change the month without saving the changes?')) { e.target.value = TS.month; return; }
      TS.month = ym; TS.entry = ''; TS.from = ym + '-01'; TS.to = monthEnd(ym); renderTrips(main, new URLSearchParams()); };
    const per = () => { const f = parseD($('#tgf', main).value), t = parseD($('#tgt', main).value); if (!f || !t) return toast('Type the dates as DD/MM/YYYY.', true); if (dirty && !confirm('Show other dates without saving the changes?')) return draw(); TS.from = f; TS.to = t; renderTrips(main, new URLSearchParams()); };
    $('#tgf', main).onchange = per; $('#tgt', main).onchange = per;
    $$('th[data-sort]', main).forEach(th => { const go2 = () => { const k = th.dataset.sort; if (TS.sort === k) { if (TS.dir > 0) TS.dir = -1; else TS.sort = null; } else { TS.sort = k; TS.dir = 1; } draw(); }; th.onclick = go2; th.onkeydown = e => { if (e.key === 'Enter') go2(); }; });
    $$('[data-f]', main).forEach(el => { const k = el.dataset.f; const apply = () => { TS.f[k] = el.value; if (k === 'vehicle' && el.value) TS.vehicle = el.value; const pos = el.selectionStart; draw(); const n = $(`[data-f="${k}"]`, main); if (n) { n.focus(); if (n.setSelectionRange && pos != null) n.setSelectionRange(pos, pos); } };
      if (el.tagName === 'SELECT') el.onchange = apply; else { let t; el.oninput = () => { clearTimeout(t); t = setTimeout(apply, 250); }; } });
    const clr = $('#tgclr', main); if (clr) clr.onclick = () => { TS.f = {}; TS.sort = null; draw(); };
    const cb = $('#tgcols', main), cp = $('#tgcolp', main);
    cb.onclick = () => { cp.hidden = !cp.hidden; cb.setAttribute('aria-expanded', String(!cp.hidden)); };
    const reCols = () => { saveHid(); draw(); const p2 = $('#tgcolp', main); if (p2) { p2.hidden = false; $('#tgcols', main).setAttribute('aria-expanded', 'true'); } };
    $$('[data-col]', cp).forEach(x => x.onchange = () => { if (x.checked) HID.delete(x.dataset.col); else { HID.add(x.dataset.col); if (TS.f[x.dataset.col]) delete TS.f[x.dataset.col]; } reCols(); });
    $('#tgshowall', cp).onclick = () => { HID.clear(); reCols(); };
    $('#tghideextra', cp).onclick = () => { for (const k of ['diesel', 'salik', 'other', 'note']) { HID.add(k); delete TS.f[k]; } reCols(); };
    $('#tgmore', main).onclick = () => { addBlanks(50); draw(); };
    $('#trnewc', main).onclick = async () => { const n = await newCustomer(''); if (n) { custSet = partyNames('customer'); draw(); } };
    $$('[data-rm]', main).forEach(b => b.onclick = () => rm(b.closest('tr')));
    $$('[data-newp]', main).forEach(a => { a.onmousedown = e => e.preventDefault(); a.onclick = async e => { e.preventDefault(); const tr = a.closest('tr'), r = rows[+tr.dataset.r], side = a.dataset.newp, k = side === 'customer' ? 'customer' : 'supplier';
      const inp = $(`[data-k="${k}"]`, tr), n = await newParty(side, inp ? inp.value : ''); if (!n) return; custSet = partyNames('customer'); supSet = partyNames('supplier');
      if (r.blank) newRow(r); r.d[k] = n; fill(r, k); dirty = true; paintRow(tr, r); foot(); dupMark(); }; });
    const tb = $('tbody', main);
    tb.addEventListener('change', e => {
      const el = e.target.closest('[data-k]'); if (!el) return; const tr = el.closest('tr'), r = rows[+tr.dataset.r], k = el.dataset.k; if (!r || r.lock) return;
      if (r.blank) { if (el.value === '' && el.tagName !== 'SELECT') return; newRow(r); if (clean(r.d.customer) && k !== 'customer') fill(r, 'customer'); }
      if (k === 'date') { const d = parseD(el.value); if (d === null) { toast('Type the date as DD/MM/YYYY (or just the day).', true); el.value = r.d.date ? fdate(r.d.date) : ''; return; } r.d.date = d || defDate(); if (r.d.date.slice(0, 7) === TS.month) TS.entry = r.d.date; $$('tbody tr.tg-blank [data-k="date"]', main).forEach(x => { x.placeholder = fdate(defDate()); }); if (!inP(r.d.date)) toast(`Saved on ${fdate(r.d.date)}, outside the dates shown.`); }
      else if (k === 'vehicle') r.d.vehicle = el.value || TS.vehicle;
      else r.d[k] = el.value;
      if (k === 'doNo') r.noAuto = !clean(el.value);
      fill(r, k); r.changed = true; dirty = true; paintRow(tr, r); foot(); dupMark();
    });
    tb.addEventListener('input', e => { const el = e.target; if (el.dataset.k !== 'customer' && el.dataset.k !== 'supplier') return; const tr = el.closest('tr'), side = el.dataset.k, set = side === 'customer' ? custSet : supSet, a = $(`[data-newp="${side}"]`, tr); if (a) a.hidden = !(clean(el.value) && !set.has(keyOf(el.value))); });
    // Enter (and ↑ ↓ in text boxes) move to the same column in the next / previous row, like a spreadsheet
    tb.addEventListener('keydown', e => {
      const el = e.target; if (!el.dataset || !el.dataset.k) return; const isNum = el.type === 'number', isSel = el.tagName === 'SELECT';
      let dir = 0; if (e.key === 'Enter') dir = e.shiftKey ? -1 : 1; else if (!isNum && !isSel && e.key === 'ArrowDown') dir = 1; else if (!isNum && !isSel && e.key === 'ArrowUp') dir = -1; if (!dir) return;
      let tr = el.closest('tr'); do { tr = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling; } while (tr && tr.style.display === 'none');
      if (!tr) return; const nx = $(`[data-k="${el.dataset.k}"]`, tr); if (!nx || nx.disabled) return; e.preventDefault(); el.dispatchEvent(new Event('change', { bubbles: true })); nx.focus(); if (nx.select) nx.select();
    });
    $('#trsave', main).onclick = save;
  };
  const save = async () => {
    const todo = rows.filter(r => r.d && !r.blank && !r.del && !r.lock && (r.changed || !r.id));
    const empty = r => !clean(r.d.customer) && !num(r.d.rate) && !clean(r.d.doNo) && !clean(r.d.supplier) && !num(r.d.diesel) && !num(r.d.salik) && !num(r.d.other) && !clean(r.d.site);
    const keep = todo.filter(r => !(empty(r) && !r.id));
    const bad = keep.find(r => !clean(r.d.customer) && total(r.d)); if (bad) return toast(`Enter the customer for the ${fmt(total(bad.d))} trip of ${bad.d.vehicle} on ${fdate(bad.d.date)}.`, true);
    const seen = new Map(); for (const r of rows.filter(r => r.d && !r.blank && !r.del)) { const k = clean(r.d.doNo).toLowerCase(); if (!k) continue; if (seen.has(k)) { if (!(await confirmBox(`DO no. <b>${esc(r.d.doNo)}</b> is on two trips. Save anyway?`, 'Save anyway'))) return; break; } seen.set(k, 1); }
    if (!keep.length && !removed.length) { dirty = false; foot(); return toast('Nothing to save.'); }
    const b = $('#trsave', main); b.disabled = true; b.textContent = 'Saving…';
    try {
      const now = new Date().toISOString(), who = S.user.email, out = [];
      for (const r of keep) { const d = { ...r.d, amount: total(r.d), cost: costOf(r.d), costGross: buyGross(r.d), customer: clean(r.d.customer), doNo: clean(r.d.doNo || ''), supDo: clean(r.d.supDo || ''), supplier: clean(r.d.supplier || ''), product: clean(r.d.product || ''), site: clean(r.d.site || ''), note: clean(r.d.note || '') };
        r.id = r.id || 'tr_' + newId(); out.push({ register_key: S.co.key, path: dataPath(), id: r.id, data: { ...d, updatedAt: now, updatedBy: who, createdAt: d.createdAt || now, createdBy: d.createdBy || who } }); }
      for (const r of removed) out.push({ register_key: S.co.key, path: dataPath(), id: r.id, data: { ...r.d, deleted: true, updatedAt: now, updatedBy: who } });
      if (out.length) await insertMany(out);
      const R = JSON.parse(JSON.stringify(st().tripRates || {})), C = JSON.parse(JSON.stringify(st().tripCosts || {})); let ch = false;
      for (const r of keep) { const t = ((vOf(r.d.vehicle) || {}).type || '') + '|' + r.d.basis, k = keyOf(r.d.customer); if (k && num(r.d.rate) && (R[k] || {})[t] !== num(r.d.rate)) { R[k] = R[k] || {}; R[k][t] = num(r.d.rate); ch = true; }
        const sk = keyOf(r.d.supplier); if (sk && num(r.d.costRate) && (C[sk] || {})[r.d.basis] !== num(r.d.costRate)) { C[sk] = C[sk] || {}; C[sk][r.d.basis] = num(r.d.costRate); ch = true; } }
      if (ch) await saveSettings({ ...st(), tripRates: R, tripCosts: C });
      dirty = false; toast(`${keep.length} trip${keep.length === 1 ? '' : 's'} saved${removed.length ? `, ${removed.length} removed` : ''}`); renderTrips(main, new URLSearchParams());
    } catch (er) { toast(errMsg(er), true); b.disabled = false; b.textContent = 'Save'; }
  };
  draw();
}

/* ====================== Pick DOs (shared by Invoice from trips and Supplier bill from trips) ======================
   The page lists every open DO of the chosen customer / supplier (one month, or all months). Each DO has a tick box, all
   ticked to start; "Tick all" and "Untick all". Only the ticked DOs go on the draft invoice / bill and are marked so they
   are never invoiced / billed twice; the unticked ones stay open for a later invoice.
   Print choice (remembered on this computer): summary lines only, summary lines with the DO numbers under each line,
   or one line per DO (date, vehicle, site under it). The lines' details are plain text, so they can still be edited on the form. */
const PRINT = { product: 'Total by product, e.g. "Sweet water · 100,000 Gallons × 0.090" (no DO details)', productdo: 'Total by product, with the DO numbers listed under each line', each: 'Detailed: one line for each DO (DO no., date, vehicle, site, quantity)', sum: 'Total by vehicle type (e.g. Tanker 5000 GL · Trips)' };
const prGet = (k, d) => { try { return localStorage.getItem('ezb-trip-print-' + k) || d; } catch { return d; } };
const prSet = (k, v) => { try { localStorage.setItem('ezb-trip-print-' + k, v); } catch { /* private mode */ } };
const doList = xs => { const ds = xs.map(x => x.n).filter(Boolean), miss = xs.length - ds.length; return ds.length ? `DO No. ${ds.join(', ')}${miss ? ` (+ ${miss} without DO no.)` : ''}` : ''; };
function pickPage(main, query, o) {
  o = { qty: x => num(x.d.qty), gross: x => num(o.amt(x)), adj: () => 0, ...o };
  // o: { side: 'sales'|'purchase', path, title, intro, P (state), partyOf, open (ids already used), amt, rate, doOf, who }
  const P = o.P, ymQ = query.get('month'), fq = query.get('from'), tq = query.get('to'), isD = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  // period of service: a month, a from–to range, or every open DO
  if (isD(fq) && isD(tq) && fq <= tq) { P.mode = 'range'; P.from = fq; P.to = tq; }
  else if (ymQ === 'all') P.mode = 'all';
  else if (/^\d{4}-\d{2}$/.test(ymQ || '')) { P.mode = 'month'; P.ym = ymQ; }
  P.mode = P.mode || 'month'; P.ym = P.ym || today().slice(0, 7);
  const all = P.mode === 'all', pFrom = P.mode === 'range' ? P.from : P.ym + '-01', pTo = P.mode === 'range' ? P.to : monthEnd(P.ym);
  P.pkey = P.mode === 'all' ? 'all' : pFrom + '_' + pTo;
  const open = trips().filter(x => (all || (x.d.date >= pFrom && x.d.date <= pTo)) && o.ok(x) && num(o.amt(x)) && !o.used.has(x.id));
  const byP = new Map(); for (const x of open) { const k = o.partyOf(x) || 'No ' + o.who; if (!byP.has(k)) byP.set(k, []); byP.get(k).push(x); }
  const qp = query.get('p'); P.party = qp && byP.has(qp) ? qp : byP.has(P.party) ? P.party : [...byP.keys()][0] || '';
  const list = (byP.get(P.party) || []).sort((a, b) => a.d.date.localeCompare(b.d.date) || String(o.doOf(a)).localeCompare(String(o.doOf(b)), undefined, { numeric: true }) || a.d.vehicle.localeCompare(b.d.vehicle));
  if (P.key !== P.party + '|' + P.pkey) { P.key = P.party + '|' + P.pkey; P.off = new Set(); }
  let pm = prGet(o.side, 'product'); if (!PRINT[pm]) pm = pm === 'sumdo' ? 'productdo' : 'product';
  const ymLabel = all ? 'any period' : `${fdate(pFrom)} to ${fdate(pTo)}`;
  const draw = () => {
    const sel = list.filter(x => !P.off.has(x.id));
    const net = r2(sel.reduce((t, x) => t + num(o.amt(x)), 0)), vat = o.side === 'sales' && vatReg() ? r2(net * 0.05) : 0;
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${o.title}</h1><p>${esc(coName())} · ${o.intro}</p></div><div class="row"><a class="btn ghost" data-link href="${base()}/trips">Trip sheet</a></div></div>
      <div class="panel"><div class="grid"><label class="f">Period of service<select id="pkmode"><option value="month" ${P.mode === 'month' ? 'selected' : ''}>Monthly</option><option value="range" ${P.mode === 'range' ? 'selected' : ''}>From – to dates</option><option value="all" ${all ? 'selected' : ''}>All open DOs</option></select></label>
        ${P.mode === 'month' ? `<label class="f">Month<input id="pkm" type="month" value="${P.ym}"></label>` : P.mode === 'range' ? `<label class="f">From<input id="pkf" type="date" value="${pFrom}"></label><label class="f">To<input id="pkt" type="date" value="${pTo}"></label>` : ''}
        <label class="f">${o.who === 'customer' ? 'Customer' : 'Supplier'}<select id="pkp">${[...byP.entries()].map(([c, xs]) => `<option ${c === P.party ? 'selected' : ''} value="${esc(c)}">${esc(c)} · ${xs.length} DO${xs.length > 1 ? 's' : ''} · AED ${fmt(r2(xs.reduce((t, x) => t + num(o.amt(x)), 0)))}</option>`).join('') || `<option value="">Nothing open</option>`}</select></label></div></div>
      ${list.length ? `<div class="row" style="align-items:center;gap:8px;margin:12px 0 6px"><h2 style="margin:0">${o.who === 'customer' ? 'Sales DOs' : 'Purchase DOs'} of ${esc(P.party)}</h2><span class="grow"></span><button class="btn sm" id="pkon">Tick all</button><button class="btn sm" id="pkoff">Untick all</button></div>
        <div class="tablewrap"><table><thead><tr><th style="width:34px"></th><th>DO no.</th><th>Date</th><th>Vehicle</th><th>Product</th><th>${o.who === 'customer' ? 'Site' : 'Customer'}</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
        ${list.map(x => `<tr${P.off.has(x.id) ? ' style="opacity:.55"' : ''}><td><input type="checkbox" data-pk="${esc(x.id)}" ${P.off.has(x.id) ? '' : 'checked'} aria-label="Include DO ${esc(o.doOf(x) || '')}"></td><td><b>${esc(o.doOf(x) || '')}</b>${o.doOf(x) ? '' : '<span class="small muted">no DO no.</span>'}</td><td>${fdate(x.d.date)}</td><td>${esc(x.d.vehicle)}</td><td>${esc(x.d.product || '')}</td><td>${esc(o.who === 'customer' ? x.d.site || '' : x.d.customer || '')}</td><td class="n">${fmt(o.qty(x))} <span class="small muted">${esc(plural(x.d.basis))}</span></td><td class="n">${fmtR(o.rate(x))}</td><td class="n">${fmt(num(o.amt(x)))}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td></td><td colspan="6"><b>${sel.length} of ${list.length} DOs ticked</b>${vat ? ' · total before VAT' : ''}</td><td class="n"><b>${fmt(net)}</b></td></tr>${vat ? `<tr><td></td><td colspan="6">VAT 5%</td><td class="n">${fmt(vat)}</td></tr><tr><td></td><td colspan="6"><b>Total</b></td><td class="n"><b>${fmt(r2(net + vat))}</b></td></tr>` : ''}</tfoot></table></div>
        <div class="panel" style="margin-top:12px"><b>DO details in the ${o.side === 'sales' ? 'invoice' : 'bill'} print</b>
          ${Object.entries(PRINT).map(([k, t]) => `<label style="display:flex;gap:8px;align-items:center;margin-top:6px"><input type="radio" name="pkpm" value="${k}" ${pm === k ? 'checked' : ''}> ${t}</label>`).join('')}
          <div class="small muted" style="margin-top:6px">${o.side === 'sales' ? 'The full DO list can also go as an annexure: Download DO list (CSV).' : 'Check the total against the supplier\'s own bill before saving.'}</div></div>
        <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" id="pkcsv">Download DO list (CSV)</button><button class="btn primary" id="pkgo" ${sel.length ? '' : 'disabled'}>${o.side === 'sales' ? 'Create draft invoice' : 'Create draft purchase bill'} (${sel.length} DO${sel.length === 1 ? '' : 's'})</button></div>`
      : `<div class="note">${o.empty(ymLabel)}</div>`}`;
    const navQ = (q, p) => go(`${base()}/${o.path}?${q}${p ? '&p=' + encodeURIComponent(p) : ''}`, true);
    const curQ = () => P.mode === 'range' ? `from=${pFrom}&to=${pTo}` : P.mode === 'all' ? 'month=all' : `month=${P.ym}`;
    $('#pkmode', main).onchange = e => { const v = e.target.value; navQ(v === 'all' ? 'month=all' : v === 'range' ? `from=${pFrom}&to=${pTo}` : `month=${P.ym}`, P.party); };
    const pkm = $('#pkm', main); if (pkm) pkm.onchange = e => e.target.value && navQ(`month=${e.target.value}`, P.party);
    const pkf = $('#pkf', main), pkt = $('#pkt', main); if (pkf) pkf.onchange = pkt.onchange = () => { if (pkf.value && pkt.value && pkf.value <= pkt.value) navQ(`from=${pkf.value}&to=${pkt.value}`, P.party); else if (pkf.value > pkt.value) toast('"From" is after "To".', true); };
    $('#pkp', main).onchange = e => navQ(curQ(), e.target.value);
    $$('[data-pk]', main).forEach(c => c.onchange = () => { c.checked ? P.off.delete(c.dataset.pk) : P.off.add(c.dataset.pk); draw(); });
    const on = $('#pkon', main); if (on) { on.onclick = () => { P.off = new Set(); draw(); }; $('#pkoff', main).onclick = () => { P.off = new Set(list.map(x => x.id)); draw(); }; }
    $$('[name="pkpm"]', main).forEach(r => r.onchange = () => { pm = r.value; prSet(o.side, pm); });
    const cs = $('#pkcsv', main); if (cs) cs.onclick = () => download(`DOs-${P.party.replace(/[^\w-]+/g, '-')}-${P.pkey}.csv`,
      [['DO no.', 'Date', 'Vehicle', 'Type', 'Driver', o.who === 'customer' ? 'Site' : 'Customer', 'Product', 'Qty', 'Unit', 'Rate', 'Amount'], ...sel.map(x => [o.doOf(x) || '', fdate(x.d.date), x.d.vehicle, (vOf(x.d.vehicle) || {}).type || '', x.d.driver || '', o.who === 'customer' ? x.d.site || '' : x.d.customer || '', x.d.product || '', o.qty(x), BASIS[x.d.basis] || 'Trip', num(o.rate(x)), num(o.amt(x))])]
        .map(a => a.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    const gb = $('#pkgo', main); if (gb) gb.onclick = () => {
      if (!sel.length) return;
      const dts = sel.map(x => x.d.date).sort(), first = dts[0], last = dts[dts.length - 1], months = [...new Set(dts.map(x => x.slice(0, 7)))];
      const sFrom = all ? first : pFrom, sTo = all ? last : pTo;
      const date = all ? (last > today() ? last : today()) : sTo;
      const per = `${fdate(sFrom)} to ${fdate(sTo)}`;
      const prodOf = x => clean(x.d.product || '') || o.lineName(x), unitOf = (b, q) => q === 1 ? (BASIS[b] || 'Trip') : plural(b);
      let items;
      if (pm === 'each') items = sel.map(x => ({ description: `${prodOf(x)}${o.doOf(x) ? ` · DO No. ${o.doOf(x)}` : ''}`, details: `${fdate(x.d.date)} · ${x.d.vehicle}${o.who === 'customer' ? (x.d.site ? ' · ' + x.d.site : '') : (x.d.customer ? ' · for ' + x.d.customer : '')}`, qty: o.qty(x), unit: unitOf(x.d.basis, o.qty(x)), rate: num(o.rate(x)), ...dpOf(o.rate(x)), amount: r2(o.gross(x)) }));
      else { const byProd = pm !== 'sum', L = new Map();
        for (const x of sel) { const nm = byProd ? prodOf(x) : o.lineName(x), k = nm + '|' + num(o.rate(x)) + '|' + x.d.basis; const l = L.get(k) || { name: nm, rate: num(o.rate(x)), basis: x.d.basis, qty: 0, amount: 0, xs: [] }; l.qty = r2(l.qty + o.qty(x)); l.amount = r2(l.amount + o.gross(x)); l.xs.push({ n: o.doOf(x), v: x.d.vehicle }); L.set(k, l); }
        items = [...L.values()].map(l => ({ description: l.name, details: [`Period of service: ${per} · ${l.xs.length} trip${l.xs.length > 1 ? 's' : ''}`, !byProd && o.side === 'sales' ? `Vehicles ${[...new Set(l.xs.map(y => y.v))].join(', ')}` : '', pm === 'productdo' ? doList(l.xs) : ''].filter(Boolean).join('\n'), qty: l.qty, unit: unitOf(l.basis, l.qty), rate: l.rate, ...dpOf(l.rate), amount: l.amount })); }
      const adj = r2(sel.reduce((t, x) => t + num(o.adj(x)), 0));   // supplier discount / round off, one line on the bill
      const vatT = o.vat ? r2(sel.reduce((t, x) => t + num(o.vat(x)), 0)) : 0;   // VAT the supplier charged (driver reports / trip sheet VAT)
      if (vatT && !vatReg()) items.push({ description: 'VAT charged by the supplier', details: '', qty: 1, unit: '', rate: vatT, amount: vatT });
      if (adj) items.push({ description: adj > 0 ? 'Discount / round off' : 'Round off', details: '', qty: 1, unit: '', rate: -adj, amount: -adj });
      const vs = [...new Set(sel.map(x => x.d.vehicle))], dos = sel.map(o.doOf).filter(Boolean);
      const mark = { ym: months.length === 1 ? months[0] : 'several', period: { from: sFrom, to: sTo }, ids: sel.map(x => x.id), dos, print: pm };
      const d = { date, party: P.party, items, ...(vatT && vatReg() ? { rate: '5' } : {}), costCentre: o.side === 'sales' && vs.length === 1 ? vs[0] : 'Trips (several vehicles)', description: o.desc(per, sel.length), [o.side === 'sales' ? 'tripInvoice' : 'tripBill']: mark };
      if (o.side === 'sales') d.rate = vatReg() ? '5' : 'none';
      sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type: o.side, key: S.co.key, d }));
      go(`${base()}/${o.side === 'sales' ? 'sales' : 'purchases'}/new?draft=1`);
    };
  };
  draw();
}

/* ====================== Invoice from trips (customer's sales DOs) ====================== */
let TI = { ym: '', party: '', off: new Set() };
export function renderTripInvoice(main, query) {
  document.title = `Invoice from trips | ${coName()} | Basix`;
  pickPage(main, query, { side: 'sales', path: 'trip-invoice', title: 'Invoice from trips', who: 'customer', P: TI,
    intro: 'choose the customer: all their open sales DOs appear, ticked. Untick any that should wait. A DO is never invoiced twice.',
    used: new Set(live().filter(x => x.d.type === 'sales' && x.d.tripInvoice).flatMap(x => x.d.tripInvoice.ids || [])),
    ok: x => x.d.pay !== 'cash', partyOf: x => x.d.customer, amt: x => x.d.amount, rate: x => x.d.rate, doOf: x => x.d.doNo || '',
    lineName: x => `${(vOf(x.d.vehicle) || {}).type || 'Vehicle'} · ${plural(x.d.basis)}`,
    desc: (per, n) => `Transport services · period of service ${per}, as per delivery orders (${n} DO${n > 1 ? 's' : ''})`,
    empty: m => `No credit trips left to invoice for ${m}.` });
}

/* ====================== Diesel: bought (bills) → stock → issued to vehicles ======================
   Diesel bought = purchase bills / expenses whose ledger is a diesel / fuel ledger (every line), or lines whose item says
   diesel. Quantity is the line qty in litres (a line in gallons is turned into litres, imperial gallon 4.546).
   Diesel consumption = 'dieselIssue' docs { date, vehicle, driver, litres, note }. Each issue is valued at the moving average
   cost per litre of the diesel in stock at that date, so stock value = bought − issued. This is a management report: the
   accounts keep the bills as they are; vehicle and driver P&L take diesel from the issues, not from the bills. */
const IG = 4.546;
const isDieselTxt = t => /diesel|\bfuel\b|gas\s*oil/i.test(String(t || ''));
const toLitres = (q, unit) => /gal/i.test(String(unit || '')) ? r2(num(q) * IG) : num(q);
export const dieselBillOf = d => {   // { litres, amount } of the diesel in one bill / expense, or null
  if (!d || !['purchase', 'expense'].includes(d.type) || d.deleted || d.tripBill || d.drvExpense) return null;   // diesel a driver bought on the road is his vehicle's own cost, not tank stock
  const all = isDieselTxt(d.account), items = d.items || [];
  const ls = items.filter(l => all || isDieselTxt(l.description) || isDieselTxt(l.account));
  if (!ls.length) return all ? { litres: 0, amount: r2(num(d.net != null ? d.net : d.total)) } : null;
  return { litres: r2(ls.reduce((t, l) => t + toLitres(l.qty, l.unit), 0)), amount: r2(ls.reduce((t, l) => t + num(l.amount), 0)) };
};
const dieselBills = () => live().map(x => ({ x, v: dieselBillOf(x.d) })).filter(o => o.v).sort((a, b) => String(a.x.d.date).localeCompare(String(b.x.d.date)));
const issues = () => live().filter(x => x.d.type === 'dieselIssue').sort((a, b) => a.d.date.localeCompare(b.d.date));
/** moving average: walk bills and issues by date (a day's bills first); each issue takes the stock's cost per litre at that moment.
    Returns the value of every issue (by id) and the stock { l, a } after each date asked for. */
function valuation(B, I) {
  const ev = [...B.map(o => ({ d: String(o.x.d.date), k: 0, o })), ...I.map(i => ({ d: i.d.date, k: 1, i }))].sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k);
  const val = new Map(); let l = 0, a = 0; const marks = [];
  for (const e of ev) { if (e.k === 0) { l = r2(l + e.o.v.litres); a = r2(a + e.o.v.amount); }
    else { const q = num(e.i.d.litres), rt = l > 0 ? a / l : 0, v = r2(q * rt); val.set(e.i.id, v); l = r2(l - q); a = r2(a - v); }
    marks.push({ d: e.d, l, a }); }
  const at = date => { let r = { l: 0, a: 0 }; for (const m of marks) { if (m.d > date) break; r = m; } return r; };   // stock at the end of a date
  return { val, at };
}
const issueVal = (VL, i) => VL.val.get(i.id) || 0;
/** diesel value issued, by vehicle and by driver, for a month */
function dieselUse(ym) { const I = issues(), VL = valuation(dieselBills(), I), byV = new Map(), byD = new Map(), lv = new Map(), byVD = new Map(), lVD = new Map();
  for (const i of I) { if (!i.d.date.startsWith(ym)) continue; const v = issueVal(VL, i);
    byV.set(i.d.vehicle, r2((byV.get(i.d.vehicle) || 0) + v)); lv.set(i.d.vehicle, r2((lv.get(i.d.vehicle) || 0) + num(i.d.litres)));
    const dk = clean(i.d.driver || ''); if (dk) byD.set(dk, r2((byD.get(dk) || 0) + v));
    const pk = clean(i.d.vehicle || '') + '\u0001' + dk; byVD.set(pk, r2((byVD.get(pk) || 0) + v)); lVD.set(pk, r2((lVD.get(pk) || 0) + num(i.d.litres))); }
  return { byV, byD, lv, byVD, lVD }; }

export function renderDiesel(main, query) {
  document.title = `Diesel distribution | ${coName()} | Basix`;
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const from = ym + '-01', V = vehicles(), B = dieselBills(), I = issues(), VL = valuation(B, I);
  const bL = k => r2(B.filter(o => k(String(o.x.d.date))).reduce((t, o) => t + o.v.litres, 0)), bA = k => r2(B.filter(o => k(String(o.x.d.date))).reduce((t, o) => t + o.v.amount, 0));
  const iL = k => r2(I.filter(i => k(i.d.date)).reduce((t, i) => t + num(i.d.litres), 0)), iA = k => r2(I.filter(i => k(i.d.date)).reduce((t, i) => t + issueVal(VL, i), 0));
  const pre = d => d < from, inM = d => d.startsWith(ym);
  const open = { l: r2(bL(pre) - iL(pre)), a: r2(bA(pre) - iA(pre)) }, buy = { l: bL(inM), a: bA(inM) }, use = { l: iL(inM), a: iA(inM) };
  const close = { l: r2(open.l + buy.l - use.l), a: r2(open.a + buy.a - use.a) };
  const mb = B.filter(o => inM(String(o.x.d.date))), mi = I.filter(i => inM(i.d.date));
  const noQty = mb.filter(o => !o.v.litres);
  const rows = [];   // new issue lines being entered
  const draw = () => {
    const byV = new Map(); for (const i of mi) { const r = byV.get(i.d.vehicle) || { l: 0, a: 0, n: 0 }; r.l = r2(r.l + num(i.d.litres)); r.a = r2(r.a + issueVal(VL, i)); r.n++; byV.set(i.d.vehicle, r); }
    const drOpts = v => [...new Set([...((vOf(v) || {}).drivers || []), ...driversAll()])];
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Diesel distribution</h1><p>${esc(coName())} · ${monthName(ym)}: diesel bought on purchase bills goes into the diesel stock; diesel consumption gives it out to each vehicle and driver. Vehicle and driver P&amp;L take diesel from here.</p></div>
        <div class="row" style="gap:6px"><a class="btn ghost" data-link href="${base()}/vehicle-report?month=${ym}">Vehicle P&amp;L</a><a class="btn ghost" data-link href="${base()}/driver-report?month=${ym}">Driver P&amp;L</a></div></div>
      <label class="f" style="max-width:200px">Month<input id="dsm" type="month" value="${ym}"></label>
      <div class="figs" style="margin-top:10px"><div class="fig"><div class="v">${fmt(open.l)} L</div><div class="l">Opening stock · AED ${fmt(open.a)}</div></div><div class="fig"><div class="v">${fmt(buy.l)} L</div><div class="l">Bought · AED ${fmt(buy.a)}</div></div>
        <div class="fig"><div class="v">${fmt(use.l)} L</div><div class="l">Given to vehicles · AED ${fmt(use.a)}</div></div><div class="fig"><div class="v ${close.l < 0 ? 'neg' : ''}">${fmt(close.l)} L</div><div class="l">Closing stock · AED ${fmt(close.a)}</div></div>
        <div class="fig"><div class="v">${close.l > 0 ? fmt(r2(close.a / close.l)) : '—'}</div><div class="l">AED per litre in stock</div></div></div>
      ${close.l < 0 ? `<div class="note warn small">More diesel given out than bought. Enter the missing diesel bills, or check the litres.</div>` : ''}
      <h2>Diesel bought (purchase bills)</h2>
      ${mb.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Supplier</th><th>Bill no.</th><th class="n">Litres</th><th class="n">Amount</th><th class="n">Per litre</th></tr></thead><tbody>
        ${mb.map(o => `<tr><td>${fdate(o.x.d.date)}</td><td>${esc(o.x.d.party || '')}</td><td>${esc(o.x.d.number || o.x.d.refNo || '')}</td><td class="n">${o.v.litres ? fmt(o.v.litres) : '<span class="badge amber" title="Enter the litres as the quantity on the bill">no qty</span>'}</td><td class="n">${fmt(o.v.amount)}</td><td class="n">${o.v.litres ? fmt(r2(o.v.amount / o.v.litres)) : ''}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="3">Total</td><td class="n">${fmt(buy.l)}</td><td class="n">${fmt(buy.a)}</td><td></td></tr></tfoot></table></div>
        ${noQty.length ? `<div class="note small">${noQty.length} bill${noQty.length > 1 ? 's have' : ' has'} no litres. Open the bill and put the litres as the quantity on the diesel line.</div>` : ''}`
      : `<div class="note small">No diesel bills in ${monthName(ym)}. A purchase bill goes here when its ledger is Diesel / Fuel, or a line says diesel. Put the litres as the quantity.</div>`}
      <h2 style="margin-top:16px">Diesel consumption (give diesel to vehicles)</h2>
      <div class="panel"><div class="tablewrap"><table><thead><tr><th>Date</th><th>Vehicle</th><th>Driver</th><th class="n">Litres</th><th>Note (pump, km…)</th><th></th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr data-i="${i}"><td><input type="date" data-n="date" value="${esc(r.date)}" style="width:150px"></td>
          <td><select data-n="vehicle" style="min-width:120px">${V.map(v => `<option value="${esc(v.no)}" ${v.no === r.vehicle ? 'selected' : ''}>${esc(v.no)} · ${esc(v.type || '')}</option>`).join('')}</select></td>
          <td><select data-n="driver" style="min-width:130px">${drOpts(r.vehicle).map(n => `<option ${n === r.driver ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="" ${r.driver ? '' : 'selected'}>—</option></select></td>
          <td><input type="number" step="any" data-n="litres" value="${esc(r.litres)}" style="width:100px"></td><td><input data-n="note" value="${esc(r.note)}" style="min-width:160px"></td><td><button class="btn sm ghost" data-x="${i}">✕</button></td></tr>`).join('')}
        </tbody></table></div>
        <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn" id="dsadd">+ Add line</button><button class="btn" id="dsall">+ One line for every vehicle</button><span class="grow"></span>${rows.length ? `<button class="btn primary" id="dssave">Save ${rows.length} line${rows.length > 1 ? 's' : ''}</button>` : ''}</div></div>
      ${mi.length ? `<h3 style="margin-top:14px">Given out in ${monthName(ym)}</h3><div class="tablewrap"><table><thead><tr><th>Vehicle</th><th class="n">Times</th><th class="n">Litres</th><th class="n">Value AED</th></tr></thead><tbody>
          ${[...byV.entries()].sort((a, b) => b[1].l - a[1].l).map(([v, r]) => `<tr><td><b>${esc(v)}</b> <span class="small muted">${esc((vOf(v) || {}).type || '')}</span></td><td class="n">${r.n}</td><td class="n">${fmt(r.l)}</td><td class="n">${fmt(r.a)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="n">${mi.length}</td><td class="n">${fmt(use.l)}</td><td class="n">${fmt(use.a)}</td></tr></tfoot></table></div>
        <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Date</th><th>Vehicle</th><th>Driver</th><th class="n">Litres</th><th class="n">Value</th><th>Note</th><th></th></tr></thead><tbody>
          ${mi.slice().reverse().map(i => `<tr><td>${fdate(i.d.date)}</td><td>${esc(i.d.vehicle)}</td><td>${esc(i.d.driver || '')}</td><td class="n">${fmt(num(i.d.litres))}</td><td class="n">${fmt(issueVal(VL, i))}</td><td class="small">${esc(i.d.note || '')}</td><td><button class="btn sm ghost" data-del="${esc(i.id)}" aria-label="Delete">✕</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
    $('#dsm', main).onchange = e => go(`${base()}/diesel?month=${e.target.value}`, true);
    const blank = v => ({ date: inM(today()) ? today() : ym + '-01', vehicle: v.no, driver: (v.drivers || [])[0] || '', litres: '', note: '' });
    $('#dsadd', main).onclick = () => { const last = rows[rows.length - 1]; rows.push(last ? { ...blank(vOf(last.vehicle) || V[0]), date: last.date } : blank(V[0])); draw(); };
    $('#dsall', main).onclick = () => { const d = (rows[rows.length - 1] || {}).date; for (const v of V) rows.push({ ...blank(v), ...(d ? { date: d } : {}) }); draw(); };
    $$('[data-n]', main).forEach(inp => inp.onchange = () => { const r = rows[+inp.closest('tr').dataset.i], k = inp.dataset.n; r[k] = inp.value; if (k === 'vehicle') { r.driver = ((vOf(r.vehicle) || {}).drivers || [])[0] || ''; draw(); } });
    $$('[data-x]', main).forEach(b => b.onclick = () => { rows.splice(+b.dataset.x, 1); draw(); });
    $$('[data-del]', main).forEach(b => b.onclick = async () => { const x = I.find(i => i.id === b.dataset.del); if (!x || !(await confirmBox(`Delete ${fmt(num(x.d.litres))} L given to ${x.d.vehicle} on ${fdate(x.d.date)}?`, 'Delete'))) return;
      try { await insertMany([{ register_key: S.co.key, path: dataPath(), id: x.id, data: { ...x.d, deleted: true, updatedAt: new Date().toISOString(), updatedBy: S.user.email } }]); toast('Deleted'); renderDiesel(main, query); } catch (er) { toast(errMsg(er), true); } });
    const sv = $('#dssave', main); if (sv) sv.onclick = async () => {
      const ok = rows.filter(r => num(r.litres) > 0); if (!ok.length) return toast('Enter the litres.', true);
      if (ok.some(r => !/^\d{4}-\d{2}-\d{2}$/.test(r.date))) return toast('Enter the date on every line.', true);
      sv.disabled = true;
      try { const now = new Date().toISOString(), who = S.user.email;
        await insertMany(ok.map(r => ({ register_key: S.co.key, path: dataPath(), id: 'di_' + newId(), data: { type: 'dieselIssue', date: r.date, vehicle: r.vehicle, driver: clean(r.driver || ''), litres: num(r.litres), note: clean(r.note || ''), costCentre: r.vehicle, createdAt: now, createdBy: who, updatedAt: now, updatedBy: who } })));
        toast(`${ok.length} line${ok.length > 1 ? 's' : ''} saved · ${fmt(r2(ok.reduce((t, r) => t + num(r.litres), 0)))} L`); renderDiesel(main, query);
      } catch (er) { toast(errMsg(er), true); sv.disabled = false; }
    };
  };
  draw();
}

/* ====================== Vehicle P&L ====================== */
/* costs entered with a vehicle (main cost centre) and / or a driver (sub cost centre): bills, expenses, direct payments and journals.
   Only what reaches expense ledgers counts (VAT and supplier / bank sides are left out). Diesel bills reach vehicles through Diesel distribution,
   trip bills through the trip sheet, so neither is counted here. */
const COST_TYPES = ['purchase', 'expense', 'payment', 'journal'];
const costLines = ym => { const out = []; let c = null;
  for (const x of live()) { const d = x.d;
    if (!COST_TYPES.includes(d.type) || !String(d.date || '').startsWith(ym) || d.tripDiesel || d.tripBill || E.isHeld(d) || dieselBillOf(d)) continue;
    const cc = clean(d.costCentre || ''), veh = cc && cc !== 'General' ? cc : '', drv = clean(d.driver || ''); if (!veh && !drv) continue;
    let amt = 0; const led = [];
    if (d.type === 'expense') { amt = num(d.net != null ? d.net : d.total); led.push(clean(d.account) || 'Expense'); }
    else { c = c || ctx(); for (const pst of E.postings(d)) { if (E.groupInfo(E.ledgerOf(c, pst.ledger).group).nature !== 'expense') continue; amt += pst.dr - pst.cr; if (!led.includes(pst.ledger)) led.push(pst.ledger); } }
    amt = r2(amt); if (!amt) continue;
    out.push({ id: x.id, type: d.type, date: d.date, no: d.number || '', party: clean(d.party || ''), ledger: led.join(', '), veh, drv, amt, note: clean(d.description || '') }); }
  return out.sort((a, b) => a.date.localeCompare(b.date)); };
const nonDieselBills = ym => { const m = new Map(); for (const l of costLines(ym)) if (l.veh) m.set(l.veh, r2((m.get(l.veh) || 0) + l.amt)); return m; };
export function renderVehicleReport(main, query) {
  document.title = `Vehicle P&L | ${coName()} | Basix`;
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const V = vehicles(true), T = trips().filter(x => x.d.date.startsWith(ym)), DU = dieselUse(ym), cost = nonDieselBills(ym);
  const days = ym === today().slice(0, 7) ? +today().slice(8, 10) : new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();   // this month: days so far
  const rows = V.map(v => { const t = T.filter(x => x.d.vehicle === v.no), rev = r2(t.reduce((s, x) => s + num(x.d.amount), 0)), dsl = r2(t.reduce((s, x) => s + num(x.d.diesel), 0) + (DU.byV.get(v.no) || 0)), sal = r2(t.reduce((s, x) => s + num(x.d.salik) + num(x.d.other), 0)), buy = r2(t.reduce((s, x) => s + num(x.d.cost), 0)), bills = cost.get(v.no) || 0;
    return { v, n: t.length, days: new Set(t.map(x => x.d.date)).size, rev, buy, lit: DU.lv.get(v.no) || 0, dsl, sal, bills, profit: r2(rev - buy - dsl - sal - bills) }; }).sort((a, b) => b.profit - a.profit);
  const tot = k => r2(rows.reduce((s, r) => s + r[k], 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Vehicle P&amp;L</h1><p>${esc(coName())} · ${monthName(ym)}: trip revenue less what was bought for the trips (water etc.), diesel given to the vehicle (Diesel distribution) and diesel on the trip sheet, Salik and trip costs, and other bills and expenses entered with the vehicle.</p></div>
      <div class="row" style="gap:6px"><a class="btn ghost" data-link href="${base()}/diesel?month=${ym}">Diesel distribution</a><a class="btn ghost" data-link href="${base()}/driver-report?month=${ym}">Driver P&amp;L</a><a class="btn" data-link href="${base()}/vehicle-driver?month=${ym}">Vehicle + driver details</a></div></div>
    <label class="f" style="max-width:200px">Month<input id="vrm" type="month" value="${ym}"></label>
    <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Vehicle</th><th>Type</th><th class="n">Trips</th><th class="n">Days worked</th><th class="n">Idle days</th><th class="n">Revenue</th><th class="n">Bought (water etc.)</th><th class="n">Diesel L</th><th class="n">Diesel</th><th class="n">Salik / other</th><th class="n">Other bills</th><th class="n">Profit</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${esc(r.v.no)}</b>${r.v.active === false ? ' <span class="badge">Not in use</span>' : ''}</td><td>${esc(r.v.type || '')}</td><td class="n">${r.n}</td><td class="n">${r.days}</td><td class="n">${r.v.active === false ? '' : Math.max(0, days - r.days)}</td><td class="n">${fmt(r.rev)}</td><td class="n">${fmt(r.buy)}</td><td class="n">${r.lit ? fmt(r.lit) : ''}</td><td class="n">${fmt(r.dsl)}</td><td class="n">${fmt(r.sal)}</td><td class="n">${r.bills ? `<a data-link href="${base()}/vehicle-driver?month=${ym}&view=lines&v=${encodeURIComponent(r.v.no)}">${fmt(r.bills)}</a>` : fmt(r.bills)}</td><td class="n ${r.profit < 0 ? 'neg' : ''}"><b>${fmt(r.profit)}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2">Total</td><td class="n">${tot('n')}</td><td></td><td></td><td class="n">${fmt(tot('rev'))}</td><td class="n">${fmt(tot('buy'))}</td><td class="n">${fmt(tot('lit'))}</td><td class="n">${fmt(tot('dsl'))}</td><td class="n">${fmt(tot('sal'))}</td><td class="n">${fmt(tot('bills'))}</td><td class="n"><b>${fmt(tot('profit'))}</b></td></tr></tfoot></table></div>
    <p class="small muted">Other bills = bills, expenses, direct payments and journals entered with the vehicle (spares, tyres, repairs…), before VAT; click an amount for the list. Diesel bills are not counted again under "Other bills": they reach the vehicles through Diesel distribution.</p>`;
  $('#vrm', main).onchange = e => go(`${base()}/vehicle-report?month=${e.target.value}`, true);
}

/* ====================== Driver P&L ====================== */
export function renderDriverReport(main, query) {
  document.title = `Driver P&L | ${coName()} | Basix`;
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const T = trips().filter(x => x.d.date.startsWith(ym)), DU = dieselUse(ym), OC = new Map();
  for (const l of costLines(ym)) if (l.drv) OC.set(l.drv, r2((OC.get(l.drv) || 0) + l.amt));   // costs entered with the driver (sub cost centre); vehicle-only costs are not shared
  // monthly salary from HR when the driver is an employee with the same name
  const staff = new Map(live().filter(x => x.d.type === 'labourer' && !x.d.outside).map(x => [keyOf(x.d.name), r2(num(x.d.basic) + num(x.d.housing) + num(x.d.transportAllow) + num(x.d.otherAllow))]));
  const names = new Set([...T.map(x => clean(x.d.driver || '')), ...DU.byD.keys(), ...OC.keys()]); names.delete('');
  const rows = [...names].map(n => { const t = T.filter(x => clean(x.d.driver || '') === n), rev = r2(t.reduce((s, x) => s + num(x.d.amount), 0)), buy = r2(t.reduce((s, x) => s + num(x.d.cost), 0)),
      dsl = r2(t.reduce((s, x) => s + num(x.d.diesel), 0) + (DU.byD.get(n) || 0)), sal = r2(t.reduce((s, x) => s + num(x.d.salik) + num(x.d.other), 0)), pay = staff.get(keyOf(n)) || 0, oth = OC.get(n) || 0;
    return { n, trips: t.length, days: new Set(t.map(x => x.d.date)).size, vs: [...new Set(t.map(x => x.d.vehicle))], rev, buy, dsl, sal, oth, pay, profit: r2(rev - buy - dsl - sal - oth - pay) }; }).sort((a, b) => b.profit - a.profit);
  const noDrv = T.filter(x => !clean(x.d.driver || '')).length;
  const tot = k => r2(rows.reduce((s, r) => s + r[k], 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Driver P&amp;L</h1><p>${esc(coName())} · ${monthName(ym)}: each driver's trip revenue less what was bought for those trips, diesel given to the driver, Salik and trip costs, and the driver's monthly salary from HR (when the driver is in HR with the same name).</p></div>
      <div class="row" style="gap:6px"><a class="btn ghost" data-link href="${base()}/diesel?month=${ym}">Diesel distribution</a><a class="btn ghost" data-link href="${base()}/vehicle-report?month=${ym}">Vehicle P&amp;L</a><a class="btn" data-link href="${base()}/vehicle-driver?month=${ym}&view=driver">Vehicle + driver details</a></div></div>
    <label class="f" style="max-width:200px">Month<input id="drm" type="month" value="${ym}"></label>
    ${rows.length ? `<div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Driver</th><th>Vehicles</th><th class="n">Trips</th><th class="n">Days</th><th class="n">Revenue</th><th class="n">Bought (water etc.)</th><th class="n">Diesel</th><th class="n">Salik / other</th><th class="n">Other costs</th><th class="n">Salary</th><th class="n">Profit</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${esc(r.n)}</b></td><td class="small">${r.vs.map(esc).join(', ')}</td><td class="n">${r.trips}</td><td class="n">${r.days}</td><td class="n">${fmt(r.rev)}</td><td class="n">${fmt(r.buy)}</td><td class="n">${fmt(r.dsl)}</td><td class="n">${fmt(r.sal)}</td><td class="n">${r.oth ? `<a data-link href="${base()}/vehicle-driver?month=${ym}&view=lines&d=${encodeURIComponent(r.n)}">${fmt(r.oth)}</a>` : fmt(0)}</td><td class="n">${r.pay ? fmt(r.pay) : '<span class="small muted">not in HR</span>'}</td><td class="n ${r.profit < 0 ? 'neg' : ''}"><b>${fmt(r.profit)}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2">Total</td><td class="n">${tot('trips')}</td><td></td><td class="n">${fmt(tot('rev'))}</td><td class="n">${fmt(tot('buy'))}</td><td class="n">${fmt(tot('dsl'))}</td><td class="n">${fmt(tot('sal'))}</td><td class="n">${fmt(tot('oth'))}</td><td class="n">${fmt(tot('pay'))}</td><td class="n"><b>${fmt(tot('profit'))}</b></td></tr></tfoot></table></div>
    ${noDrv ? `<div class="note small">${noDrv} trip${noDrv > 1 ? 's have' : ' has'} no driver and ${noDrv > 1 ? 'are' : 'is'} not in this report.</div>` : ''}`
    : `<div class="note">No trips or diesel with a driver in ${monthName(ym)}.</div>`}`;
  $('#drm', main).onchange = e => go(`${base()}/driver-report?month=${e.target.value}`, true);
}

/* ====================== Supplier bill from trips (purchase DOs: water etc. bought for the trips) ====================== */
let TB = { ym: '', party: '', off: new Set() };
export function renderTripBill(main, query) {
  document.title = `Supplier bill from trips | ${coName()} | Basix`;
  pickPage(main, query, { side: 'purchase', path: 'trip-bill', title: 'Supplier bill from trips', who: 'supplier', P: TB,
    intro: 'choose the supplier: all their open purchase DOs appear, ticked, with amount and details. Untick any that are not on the supplier\'s bill. A DO is never billed twice.',
    used: new Set(live().filter(x => x.d.type === 'purchase' && x.d.tripBill).flatMap(x => x.d.tripBill.ids || [])),
    ok: x => !!clean(x.d.supplier), partyOf: x => clean(x.d.supplier), amt: x => x.d.cost, rate: x => x.d.costRate, doOf: x => x.d.supDo || '',
    qty: x => num(buyQ(x.d)), gross: x => r2(num(buyQ(x.d)) * num(x.d.costRate)), adj: x => num(x.d.buyDisc), vat: x => buyVatOf(x.d),
    lineName: x => plural(x.d.basis),
    desc: (per, n) => `Bought for trips · ${per}, as per delivery orders (${n} DO${n > 1 ? 's' : ''})`,
    empty: m => `Nothing bought for trips left to bill for ${m}. Fill "Bought from", "Purchase DO" and "Cost rate" on the trip sheet.` });
}

/* ====================== Vehicle + driver details ======================
   Vehicle = main cost centre, driver = sub cost centre. Three views of one month:
   pair (each vehicle, then the drivers who used it), driver (each driver, then the vehicles he used), lines (every cost entered). */
export function renderVehDriver(main, query) {
  document.title = `Vehicle + driver details | ${coName()} | Basix`;
  const ym = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const view = ['pair', 'driver', 'lines'].includes(query.get('view')) ? query.get('view') : 'pair';
  const fV = clean(query.get('v') || ''), fD = clean(query.get('d') || '');
  const T = trips().filter(x => x.d.date.startsWith(ym)), DU = dieselUse(ym), CL = costLines(ym), SEP = '\u0001';
  const P = new Map(), get = (v, d) => { const k = v + SEP + d; if (!P.has(k)) P.set(k, { v, d, trips: 0, days: new Set(), rev: 0, buy: 0, lit: 0, dsl: 0, sal: 0, oth: 0 }); return P.get(k); };
  for (const x of T) { const r = get(clean(x.d.vehicle || ''), clean(x.d.driver || '')); r.trips++; r.days.add(x.d.date); r.rev += num(x.d.amount); r.buy += num(x.d.cost); r.dsl += num(x.d.diesel); r.sal += num(x.d.salik) + num(x.d.other); }
  for (const [k, a] of DU.byVD) { const [v, d] = k.split(SEP); const r = get(v, d); r.dsl += a; r.lit += DU.lVD.get(k) || 0; }
  for (const l of CL) get(l.veh, l.drv).oth += l.amt;
  const rows = [...P.values()].map(r => { const o = { ...r, days: r.days.size }; for (const k of ['rev', 'buy', 'lit', 'dsl', 'sal', 'oth']) o[k] = r2(o[k]); o.profit = r2(o.rev - o.buy - o.dsl - o.sal - o.oth); return o; })
    .filter(r => (!fV || r.v === fV) && (!fD || r.d === fD));
  const vehs = [...new Set([...vehicles(true).map(v => v.no), ...rows.map(r => r.v)].filter(Boolean))], drvs = [...new Set([...vehicles(true).flatMap(v => (v.drivers || []).map(clean)), ...rows.map(r => r.d)].filter(Boolean))].sort();
  const sum = (L, k) => r2(L.reduce((t, r) => t + r[k], 0));
  const COLS = [['trips', 'Trips', 0], ['days', 'Days', 0], ['rev', 'Revenue', 1], ['buy', 'Bought (water etc.)', 1], ['lit', 'Diesel L', 1], ['dsl', 'Diesel', 1], ['sal', 'Salik / other', 1], ['oth', 'Other costs', 1], ['profit', 'Profit', 1]];
  const cells = (r, link) => COLS.map(([k, , m]) => { const v = r[k]; const t = m ? fmt(v) : String(v || ''); return `<td class="n ${k === 'profit' && v < 0 ? 'neg' : ''}">${k === 'oth' && v && link ? `<a data-link href="${link}">${t}</a>` : k === 'profit' ? `<b>${t}</b>` : t}</td>`; }).join('');
  const href = (v, d) => `${base()}/vehicle-driver?month=${ym}&view=lines&v=${encodeURIComponent(v)}&d=${encodeURIComponent(d)}${!v ? '&nov=1' : ''}${!d ? '&nod=1' : ''}`;
  const grouped = (by, other, head1, head2, noMain, noSub) => {
    const keys = [...new Set(rows.map(r => r[by]))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, undefined, { numeric: true }));
    if (!keys.length) return `<div class="note">Nothing for ${monthName(ym)}${fV || fD ? ' with this filter' : ''}.</div>`;
    return `<div class="tablewrap"><table class="vdt"><thead><tr><th>${head1}</th><th>${head2}</th>${COLS.map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>
      ${keys.map(k => { const L = rows.filter(r => r[by] === k).sort((a, b) => (a[other] ? 0 : 1) - (b[other] ? 0 : 1) || b.rev - a.rev); const tot = { trips: sum(L, 'trips'), days: '', ...Object.fromEntries(COLS.filter(c => c[2]).map(([c]) => [c, sum(L, c)])) };
        return L.map((r, i) => `<tr><td>${i ? '' : `<b>${esc(k || noMain)}</b>`}</td><td>${esc(r[other] || noSub)}</td>${cells(r, href(r.v, r.d))}</tr>`).join('')
          + (L.length > 1 ? `<tr class="vdsub"><td></td><td><b>Total ${esc(k || noMain)}</b></td>${cells(tot)}</tr>` : ''); }).join('')}</tbody>
      <tfoot><tr><td colspan="2">Total</td>${cells({ trips: sum(rows, 'trips'), days: '', ...Object.fromEntries(COLS.filter(c => c[2]).map(([c]) => [c, sum(rows, c)])) })}</tr></tfoot></table></div>`;
  };
  const nov = query.get('nov') === '1', nod = query.get('nod') === '1';
  const lines = CL.filter(l => (!fV || l.veh === fV) && (!fD || l.drv === fD) && (!nov || !l.veh) && (!nod || !l.drv));
  const linesHtml = lines.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Entry</th><th>No.</th><th>Vehicle</th><th>Driver</th><th>Paid to / party</th><th>Expense ledger</th><th>Narration</th><th class="n">Amount (before VAT)</th></tr></thead><tbody>
      ${lines.map(l => `<tr><td>${fdate(l.date)}</td><td>${esc((E.TYPES[l.type] || {}).label || l.type)}</td><td>${E.TYPES[l.type] ? `<a data-link href="${base()}/${E.TYPES[l.type].page}/${esc(l.id)}">${esc(l.no || 'open')}</a>` : esc(l.no)}</td><td>${l.veh ? esc(l.veh) : '<span class="muted">—</span>'}</td><td>${l.drv ? esc(l.drv) : '<span class="muted">—</span>'}</td><td>${esc(l.party)}</td><td>${esc(l.ledger)}</td><td class="small">${esc(l.note)}</td><td class="n">${fmt(l.amt)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="8">Total (${lines.length})</td><td class="n">${fmt(r2(lines.reduce((t, l) => t + l.amt, 0)))}</td></tr></tfoot></table></div>`
    : `<div class="note">No costs entered with ${fV || fD ? 'this vehicle / driver' : 'a vehicle or driver'} in ${monthName(ym)}.</div>`;
  const tab = (k, l) => `<a class="btn ${view === k ? 'primary' : 'ghost'}" data-link href="${base()}/vehicle-driver?month=${ym}&view=${k}${fV ? '&v=' + encodeURIComponent(fV) : ''}${fD ? '&d=' + encodeURIComponent(fD) : ''}">${l}</a>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Vehicle + driver details</h1><p>${esc(coName())} · ${monthName(ym)}: vehicle is the main cost centre, driver the sub cost centre. Revenue, bought and Salik come from the trip sheet, diesel from Diesel distribution and the trip sheet, other costs from bills, expenses, payments and journals entered with the vehicle and / or driver (before VAT).</p></div>
      <div class="row" style="gap:6px"><a class="btn ghost" data-link href="${base()}/vehicle-report?month=${ym}">Vehicle P&amp;L</a><a class="btn ghost" data-link href="${base()}/driver-report?month=${ym}">Driver P&amp;L</a></div></div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
      <label class="f" style="max-width:180px">Month<input id="vdm" type="month" value="${ym}"></label>
      <label class="f" style="max-width:200px">Vehicle<select id="vdv"><option value="">All vehicles</option>${vehs.map(v => `<option ${v === fV ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label class="f" style="max-width:220px">Driver<select id="vdd"><option value="">All drivers</option>${drvs.map(d => `<option ${d === fD ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <div class="row" style="gap:4px">${tab('pair', 'Vehicle → drivers')}${tab('driver', 'Driver → vehicles')}${tab('lines', 'Cost details')}</div></div>
    <div style="margin-top:10px">${view === 'lines' ? linesHtml : view === 'driver' ? grouped('d', 'v', 'Driver', 'Vehicle', 'No driver (vehicle-only costs)', '— no vehicle —') : grouped('v', 'd', 'Vehicle', 'Driver', 'No vehicle (driver-only costs)', '— no driver —')}</div>
    <p class="small muted">Costs entered with a vehicle but no driver stay on the vehicle (row "— no driver —") and are not shared between drivers. Driver salary is in Driver P&amp;L only. Click an Other costs amount to see the entries.</p>`;
  const nav = (m, v, d) => go(`${base()}/vehicle-driver?month=${m}&view=${view}${v ? '&v=' + encodeURIComponent(v) : ''}${d ? '&d=' + encodeURIComponent(d) : ''}`, true);
  $('#vdm', main).onchange = e => nav(e.target.value, fV, fD);
  $('#vdv', main).onchange = e => nav(ym, e.target.value, fD);
  $('#vdd', main).onchange = e => nav(ym, fV, e.target.value);
}
