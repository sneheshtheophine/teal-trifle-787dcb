/* Drivers' own reports (transport companies with settings.driverReportsOn; Al Maan Transport first, 10 Dec 2026).
   DRIVER PHONE (login role 'driver', /drv/<key>): asks the vehicle number, then two big buttons, PURCHASE and DELIVERY.
   Both take the phone's GPS location (required). Purchase: take / attach a photo of the supplier receipt, it is read
   automatically and fills the form. Date and time are automatic and the driver cannot change them. The driver may type
   the rate if he knows it. After Save the report is gone from his phone: he cannot see or change earlier reports.
   The database lets a driver ONLY insert his own reports (docs path data/users/<cid>/drv, type 'drvreport', status
   'pending'), upload photos (bucket driver-photos) and read names (ezb_driver_lists): see 20_driver_reports.sql.
   OFFICE (Trips → Drivers' own reports): check each report with its photo and map location, edit anything (date, rates,
   gallons, names), then Approve: a delivery becomes a trip in the trip sheet; a purchase fills the supplier side of
   that vehicle's trip of the same day (or a new trip line). Reject keeps it out of the trip sheet. */
import { S, E, sb, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, modal, confirmBox, st, saveDoc, vatReg, signOutNow, nextNumber, saveSettings } from './core.js';
import { base } from './ui.js';
import { priceOn } from './prices.js';

const { num, r2, clean, keyOf } = E;
export const driverReportsOn = (s = st()) => !!(s && s.driverReportsOn);
const BUCKET = 'driver-photos';
const dubaiNow = () => new Date(Date.now() + 4 * 3600000).toISOString();          // 2026-12-10T18:30:00.000Z in Dubai time
const dubaiDate = () => dubaiNow().slice(0, 10);
const hhmm = iso => { const d = new Date(iso); return d.toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
/* amount → VAT → total → discount / round off → net total */
/* driver expenses (spares, tyres, repairs, Salik, fines, diesel on the road…): kind 'expense' */
const EXP_TYPES = [['diesel', 'Diesel', 'Diesel (on road)'], ['spares', 'Spares', 'Vehicle spares'], ['tyres', 'Tyres', 'Tyres'], ['repair', 'Repair', 'Vehicle repairs'], ['salik', 'Salik', 'Salik'], ['fine', 'Fine', 'Traffic fines'], ['other', 'Other', 'Driver expenses']];
const EXP_PAY = [['own', 'My own cash'], ['card', 'Company card'], ['credit', 'On credit (shop bills us)']];
const expLabel = t => (EXP_TYPES.find(x => x[0] === t) || EXP_TYPES[6])[1];
const expLedger = t => (EXP_TYPES.find(x => x[0] === t) || EXP_TYPES[6])[2];
const expPayLabel = p => (EXP_PAY.find(x => x[0] === p) || EXP_PAY[0])[1];
const expMoney = d => { const amt = r2(num(d.amount)), vat = d.vat !== '' && d.vat != null && !isNaN(parseFloat(d.vat)) ? r2(num(d.vat)) : r2(amt * num(d.vatPct) / 100); return { amt, vat, tot: r2(amt + vat) }; };
const driverCashLedger = n => `Driver cash - ${clean(n)}`;
const money = d => { const amt = r2(num(d.gallons) * num(d.rate)), vat = d.vat !== '' && d.vat != null && !isNaN(parseFloat(d.vat)) ? r2(num(d.vat)) : r2(amt * num(d.vatPct) / 100), tot = r2(amt + vat);
  return { amt, vat, tot, net: r2(tot - num(d.roundOff)) }; };
const mapLink = g => g && g.lat != null ? `<a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">📍 Map</a>${g.acc > 100 ? ` <span class="badge red">± ${g.acc} m</span>` : ''}` : '<span class="badge red">no location</span>';

/* ---------- GPS (best reading within 20 s) ---------- */
function gps() {
  return new Promise(res => {
    if (!navigator.geolocation) return res({ err: 'This phone cannot give a location.' });
    let best = null, done = false, wid = null;
    const finish = r => { if (done) return; done = true; if (wid != null) navigator.geolocation.clearWatch(wid); clearTimeout(t); res(r); };
    const t = setTimeout(() => finish(best || { err: 'No location in 20 seconds. Turn on Location (high accuracy) and try again.' }), 20000);
    wid = navigator.geolocation.watchPosition(p => {
      const r = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) };
      if (!best || r.acc < best.acc) best = r;
      if (best.acc <= 30) finish(best);
    }, e => finish(best || { err: e.code === 1 ? 'Location is blocked. Allow location for Basix in the phone settings, then try again.' : 'Could not get the location. Turn on Location and try again.' }),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}
/* photo → JPEG (max 1400 px) as base64 + blob */
function shrink(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      const b64 = c.toDataURL('image/jpeg', 0.8).split(',')[1];
      c.toBlob(blob => res({ b64, blob, url: URL.createObjectURL(blob) }), 'image/jpeg', 0.8);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a photo.')); };
    img.src = url;
  });
}
/* read the receipt / delivery note photo */
async function readPhoto(kind, photos, L) {
  if (kind === 'expense') {
    const prompt = `This is a photo of a bill / receipt a lorry driver paid on the road in the UAE (spare parts, tyres, repair, diesel, Salik, a fine, or similar).
Reply with only this JSON: {"party": "shop / garage / company name or empty", "trn": "seller TRN (15 digits) or empty", "docNo": "bill / invoice / receipt number or empty", "amount": amount before VAT in AED or null, "vatPct": VAT percent (5 or 0) or null, "vat": VAT amount in AED or null, "total": total paid in AED or null, "type": one of "diesel", "spares", "tyres", "repair", "salik", "fine", "other", "pay": "card" if paid by card, "cash" if cash, "credit" if on credit / account, else ""}.
${(L.suppliers || []).length ? `Known shop names (use the exact spelling when it is one of them): ${L.suppliers.slice(0, 200).join('; ')}` : ''}`;
    const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt, images: photos.slice(0, 3).map(p => ({ type: 'image/jpeg', b64: p.b64 })) } });
    if (error) throw error;
    return (data && data.result) || {};
  }
  const names = kind === 'purchase' ? L.suppliers : L.customers;
  const prompt = `This is a photo of a ${kind === 'purchase' ? 'receipt from a water supplier (a water tanker bought water)' : 'delivery note given to a customer (a water tanker delivered water)'} in the UAE.
Reply with only this JSON: {"party": "${kind === 'purchase' ? 'supplier' : 'customer'} company name or empty", "gallons": number or null, "rate": price per gallon in AED before VAT or null, "amount": amount before VAT in AED or null, "vatPct": VAT percent (5 or 0) or null, "vat": VAT amount in AED or null, "total": total including VAT or null, "roundOff": discount or round off taken off the total (positive number) or null, "net": final amount to pay or null, "pay": "cash" if it says cash / paid, "credit" if it says credit / on account, else "", "docNo": "receipt or delivery note number or empty", "site": "site / location written on it or empty"}.
${names.length ? `Known names (use the exact spelling when it is one of them): ${names.slice(0, 200).join('; ')}` : ''}`;
  const { data, error } = await sb.functions.invoke('read-bill', { body: { prompt, images: photos.slice(0, 3).map(p => ({ type: 'image/jpeg', b64: p.b64 })) } });
  if (error) throw error;
  return (data && data.result) || {};
}

/* =================== DRIVER PHONE =================== */
export async function renderDriverApp(app, key) {
  document.title = 'Driver | Basix';
  app.innerHTML = '<div class="drv"><p class="muted" style="text-align:center;margin-top:40px">Loading…</p></div>';
  let L;
  try { const { data, error } = await sb.rpc('ezb_driver_lists', { p_register: key }); if (error) throw error; L = data; }
  catch (e) { app.innerHTML = `<div class="drv"><div class="note warn">${esc(errMsg(e))}</div><button class="btn" id="dso">Sign out</button></div>`; $('#dso', app).onclick = () => signOutNow(); return; }
  const css = `<style>.drv{max-width:520px;margin:0 auto;padding:14px 14px 40px;font-size:17px}.drv .top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px}
    .drv .big{display:block;width:100%;padding:34px 10px;margin:14px 0;font-size:26px;font-weight:800;border:0;border-radius:18px;color:#fff;letter-spacing:.5px}
    .drv .bp{background:#1d6fb8}.drv .bd{background:#0f8a5f}.drv .be{background:#b45309;padding:22px 10px;font-size:22px}.drv .br{background:#6d28d9;padding:22px 10px;font-size:22px}.drv label.f{display:block;margin:12px 0}.drv label.f input,.drv label.f select{width:100%;font-size:18px;padding:12px}
    .drv .vg{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.drv .vg button{padding:16px 4px;font-size:18px;font-weight:700;border-radius:12px;border:2px solid #cbd5e1;background:#fff}
    .drv .vg button.on{border-color:#0f8a5f;background:#e8f7f0}.drv .ph{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.drv .ph img{width:92px;height:92px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1}
    .drv .pb{flex:1;padding:16px 6px;font-size:17px;font-weight:700;border-radius:12px;border:2px dashed #94a3b8;background:#f8fafc;text-align:center;cursor:pointer}
    .drv .loc{padding:10px 12px;border-radius:10px;margin:10px 0;font-size:15px}.drv .save{width:100%;padding:18px;font-size:21px;font-weight:800;border-radius:14px;margin-top:16px}</style>`;
  const VK = `ezb-drv-${key}`;
  let me = {}; try { me = JSON.parse(localStorage.getItem(VK) || '{}'); } catch (_) { me = {}; }
  if (me.day !== dubaiDate()) me = { driver: me.driver || '' };          // ask the vehicle again each new day
  const VEH = (L.vehicles || []).map(v => v.no);
  if (L.locked) { me.driver = L.me || me.driver; if (me.vehicle && !VEH.includes(me.vehicle)) me.vehicle = ''; if (!me.vehicle && VEH.length === 1) me.vehicle = VEH[0]; }
  const keep = () => { try { localStorage.setItem(VK, JSON.stringify({ ...me, day: dubaiDate() })); } catch (_) { /* private mode */ } };
  const top = sub => `<div class="top"><div><b>${esc(L.company)}</b><div class="small muted">${esc(S.user.email)}${sub ? ' · ' + sub : ''}</div></div><button class="btn sm" id="dso">Sign out</button></div>`;
  const bindTop = () => { $('#dso', app).onclick = () => signOutNow(); };

  const askVehicle = () => {
    let pick = me.vehicle || '';
    if (L.locked && !VEH.length) {
      app.innerHTML = `${css}<div class="drv">${top('')}<div class="note warn" style="font-size:18px">No vehicle is given to your login yet. Ask the office to add your name to your vehicle in Basix (Fleet).</div></div>`;
      bindTop(); return;
    }
    const draw = () => {
      const v = (L.vehicles || []).find(x => x.no === pick), drs = v ? (v.drivers || []) : [];
      app.innerHTML = `${css}<div class="drv">${top('')}<h2 style="margin:6px 0">${L.super ? 'Which vehicle?' : 'Your vehicle number today'}</h2>${L.super ? '<div class="small muted">Supervisor: choose the vehicle, then the driver who is on it.</div>' : ''}
        <div class="vg">${(L.vehicles || []).map(x => `<button type="button" data-v="${esc(x.no)}" class="${x.no === pick ? 'on' : ''}">${esc(x.no)}</button>`).join('')}</div>
        ${L.locked ? '' : `<label class="f">Or type the vehicle number<input id="dvn" inputmode="numeric" value="${esc(pick)}"></label>`}
        <label class="f">Your name<input id="ddn" list="ddl" value="${esc(L.super ? (drs.includes(me.driver) ? me.driver : drs[0] || '') : me.driver || drs[0] || '')}" autocomplete="name" ${L.locked && !L.super ? 'readonly style="background:#f1f5f9"' : ''}><datalist id="ddl">${[...new Set([...drs, ...(L.vehicles || []).flatMap(x => x.drivers || [])])].map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
        <button class="btn primary save" id="dgo">Continue</button></div>`;
      bindTop();
      $$('[data-v]', app).forEach(b => b.onclick = () => { pick = b.dataset.v; const keepName = $('#ddn', app).value; draw(); if (keepName && !L.super) $('#ddn', app).value = keepName; });
      $('#dgo', app).onclick = () => {
        const vn = (L.locked ? '' : clean($('#dvn', app).value)) || pick, dn = clean($('#ddn', app).value);
        if (L.locked && !VEH.includes(vn)) return toast('Choose one of your vehicles', true);
        if (!vn) return toast('Choose your vehicle number', true);
        if (!dn) return toast('Type your name', true);
        me.vehicle = vn; me.driver = dn; keep(); home();
      };
    };
    draw();
  };

  /* the open LOAD (last purchase of this vehicle) lives on the phone: deliveries are linked to it */
  const LK = `ezb-drv-load-${key}`;
  const loads = () => { try { return JSON.parse(localStorage.getItem(LK) || '{}'); } catch (_) { return {}; } };
  const loadOf = vn => { const l = loads()[vn]; return l && l.id ? l : null; };
  const setLoad = (vn, l) => { const all = loads(); if (l) all[vn] = l; else delete all[vn]; try { localStorage.setItem(LK, JSON.stringify(all)); } catch (_) { /* private mode */ } };
  const loadLine = l => `${esc(l.party)} · ${fmt(l.gallons)} gal · <b>left ${fmt(l.left)}</b>`;
  const home = (flash = '') => {
    const ld = loadOf(me.vehicle);
    app.innerHTML = `${css}<div class="drv">${top(`Vehicle <b>${esc(me.vehicle)}</b> · ${esc(me.driver)}`)}
      ${flash ? `<div class="note" style="background:#e8f7f0;border-color:#0f8a5f;font-size:18px">✓ ${esc(flash)}</div>` : ''}
      ${ld ? `<div class="note" style="font-size:16px">🚚 Load in the tank: ${loadLine(ld)}<div class="small muted">from ${esc(hhmm(ld.at))} · <a href="#" id="dldx">tank is empty</a></div></div>` : ''}
      <button class="big bp" id="dpur">PURCHASE<div style="font-size:15px;font-weight:600;margin-top:6px">Water taken from the supplier</div></button>
      <button class="big bd" id="ddel">DELIVERY<div style="font-size:15px;font-weight:600;margin-top:6px">Water given to the customer</div></button>
      <button class="big be" id="dexp">EXPENSE / BILL<div style="font-size:14px;font-weight:600;margin-top:4px">Spares, tyres, repair, Salik, fine… you paid</div></button>
      <button class="big br" id="drv">RV · RECEIPT<div style="font-size:14px;font-weight:600;margin-top:4px">Money received from a customer</div></button>
      ${!L.locked || VEH.length > 1 ? `<p style="text-align:center"><a href="#" id="dchg">${L.super ? 'Change vehicle / driver' : 'Change vehicle'}</a></p>` : ''}</div>`;
    bindTop();
    $('#dpur', app).onclick = () => form('purchase');
    $('#ddel', app).onclick = () => form('delivery');
    $('#dexp', app).onclick = () => expenseForm();
    $('#drv', app).onclick = () => receiptForm();
    const ch = $('#dchg', app); if (ch) ch.onclick = e => { e.preventDefault(); askVehicle(); };
    const lx = $('#dldx', app); if (lx) lx.onclick = async e => { e.preventDefault(); if (await confirmBox('Is the tank empty? The next deliveries will not be linked to this load.', 'Tank is empty')) { setLoad(me.vehicle, null); home(); } };
  };

  const form = kind => {
    const pur = kind === 'purchase', photos = [], f = { party: '', gallons: '', rate: '', vatPct: pur ? '5' : '', vat: '', roundOff: '', pay: 'credit', docNo: '', site: '', product: (L.products || [])[0] || 'Sweet water', note: '' };
    const typed = new Set();        // what the driver typed himself (the photo reading does not overwrite it)
    let loc = null, reading = false, saving = false;
    const names = pur ? (L.suppliers || []) : (L.customers || []);
    app.innerHTML = `${css}<div class="drv">${top(`Vehicle <b>${esc(me.vehicle)}</b> · ${esc(me.driver)}`)}
      <h2 style="margin:4px 0;color:${pur ? '#1d6fb8' : '#0f8a5f'}">${pur ? 'PURCHASE' : 'DELIVERY'}</h2>
      <div class="small muted">Date and time: <b>${esc(hhmm(new Date().toISOString()))}</b> (automatic)</div>
      <div class="loc" id="dloc" style="background:#fff8e6">📍 Getting your location…</div>
      <div class="ph" id="dph"></div>
      <div style="display:flex;gap:8px"><label class="pb">📷 Take photo<input type="file" accept="image/*" capture="environment" id="dcam" hidden></label>
        <label class="pb">📎 Attach photo<input type="file" accept="image/*" multiple id="datt" hidden></label></div>
      <div id="drd" class="small muted" style="min-height:1.2em;margin-top:6px">${pur ? 'Take a photo of the supplier receipt: the form fills itself.' : 'A photo of the signed delivery note is good proof (optional).'}</div>
      ${pur ? '' : (() => { const ld = loadOf(me.vehicle); return `<label class="f">From load<select id="dload">${ld ? `<option value="${esc(ld.id)}" selected>${esc(ld.party)} · ${fmt(ld.gallons)} gal · left ${fmt(ld.left)}</option>` : ''}<option value="">Not from a recorded purchase</option></select></label>`; })()}
      <label class="f">${pur ? 'Supplier' : 'Customer'}<input data-f="party" list="dpl" autocomplete="off"><datalist id="dpl">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
      ${pur ? '' : `<label class="f">Site / location name (optional)<input data-f="site"></label>`}
      <label class="f">Gallons ${pur ? 'taken' : 'delivered'}<input data-f="gallons" type="number" inputmode="decimal" step="any"></label>
      <label class="f">${pur ? 'Receipt' : 'Delivery note'} number (optional)<input data-f="docNo"></label>
      <label class="f">Rate per gallon, AED <span class="small muted">(only if you know it)</span><input data-f="rate" type="number" inputmode="decimal" step="any"></label>
      ${pur ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="f">VAT %<select data-f="vatPct"><option value="5">5%</option><option value="">No VAT</option></select></label>
        <label class="f">VAT amount<input data-f="vat" type="number" inputmode="decimal" step="any" placeholder="auto"></label></div>
        <label class="f">Discount / round off <span class="small muted">(taken off the total)</span><input data-f="roundOff" type="number" inputmode="decimal" step="any"></label>` : ''}
      <div id="dsum" class="small" style="background:#f8fafc;border-radius:10px;padding:8px 12px;margin:6px 0"></div>
      <div style="margin:10px 0"><div class="small muted" style="margin-bottom:4px">${pur ? 'Paid to the supplier' : 'Customer paid'}</div>
        <div style="display:flex;gap:8px"><button type="button" class="pb" data-pay="cash" style="border-style:solid">💵 Cash</button><button type="button" class="pb" data-pay="credit" style="border-style:solid">🧾 Credit</button></div></div>
      ${pur ? '' : `<label class="f">Product<input data-f="product" list="dprl"><datalist id="dprl">${['Sweet water', 'Drinking water', ...(L.products || [])].filter((v, i, a) => a.indexOf(v) === i).map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>`}
      <label class="f">Note (optional)<input data-f="note"></label>
      <button class="btn primary save" id="dsave" disabled>Save ${pur ? 'purchase' : 'delivery'}</button>
      <button class="btn ghost save" id="dback" style="margin-top:8px">Cancel</button></div>`;
    bindTop();
    const put = () => $$('[data-f]', app).forEach(i => { i.value = f[i.dataset.f] ?? ''; });
    put();
    const sumUp = () => { const m = money(f), b = $('#dsum', app); if (!b) return;
      b.innerHTML = num(f.rate) || num(f.vat) ? `Amount <b>${fmt(m.amt)}</b>${pur ? ` · VAT <b>${fmt(m.vat)}</b> · Total <b>${fmt(m.tot)}</b>${num(f.roundOff) ? ` · less <b>${fmt(num(f.roundOff))}</b>` : ''}` : ''} · <b>Net AED ${fmt(m.net)}</b>` : '<span class="muted">Amounts show when the rate is known (the office can add it).</span>'; };
    const payBtns = () => $$('[data-pay]', app).forEach(b => { const on = b.dataset.pay === f.pay; b.style.background = on ? '#0f8a5f' : '#f8fafc'; b.style.color = on ? '#fff' : ''; b.style.borderColor = on ? '#0f8a5f' : '#94a3b8'; });
    $$('[data-pay]', app).forEach(b => b.onclick = () => { f.pay = b.dataset.pay; typed.add('pay'); payBtns(); });
    payBtns(); sumUp();
    $$('[data-f]', app).forEach(i => { i.oninput = i.onchange = () => { f[i.dataset.f] = i.value; typed.add(i.dataset.f); sumUp(); }; });
    const canSave = () => { $('#dsave', app).disabled = !loc || reading || saving; };
    const getLoc = async () => {
      const box = $('#dloc', app); box.style.background = '#fff8e6'; box.textContent = '📍 Getting your location…';
      const g = await gps(); if (!document.body.contains(box)) return;
      if (g.err) { loc = null; box.style.background = '#fdecea'; box.innerHTML = `📍 ${esc(g.err)} <button class="btn sm" id="dlr">Try again</button>`; $('#dlr', app).onclick = getLoc; }
      else { loc = g; box.style.background = '#e8f7f0'; box.innerHTML = `📍 Location OK${g.acc > 100 ? ` (rough, ± ${g.acc} m — go outside for a better fix) <button class="btn sm" id="dlr">Try again</button>` : ''}`; const r = $('#dlr', app); if (r) r.onclick = getLoc; }
      canSave();
    };
    getLoc();
    const drawPh = () => { $('#dph', app).innerHTML = photos.map((p, i) => `<div style="position:relative"><img src="${p.url}" alt=""><button type="button" data-rm="${i}" style="position:absolute;top:2px;right:2px;border:0;border-radius:50%;width:26px;height:26px;background:#0009;color:#fff">✕</button></div>`).join('');
      $$('[data-rm]', app).forEach(b => b.onclick = () => { photos.splice(+b.dataset.rm, 1); drawPh(); }); };
    const addFiles = async files => {
      for (const fl of [...files].slice(0, 3 - photos.length)) { try { photos.push(await shrink(fl)); } catch (e) { toast(errMsg(e), true); } }
      drawPh();
      if (!photos.length) return;
      reading = true; canSave(); $('#drd', app).textContent = 'Reading the photo…';
      try {
        const r = await readPhoto(kind, photos, L);
        const set = (k, v) => { if (v != null && v !== '' && !typed.has(k)) f[k] = String(v); };
        set('party', r.party); set('gallons', r.gallons); set('rate', r.rate); set('docNo', r.docNo); if (!pur) set('site', r.site);
        if (pur) { if (r.vatPct != null && !typed.has('vatPct')) f.vatPct = num(r.vatPct) ? String(num(r.vatPct)) : ''; set('vat', r.vat); set('roundOff', r.roundOff != null ? Math.abs(num(r.roundOff)) || '' : ''); }
        if (!num(f.rate) && num(r.amount) && num(f.gallons)) f.rate = String(r2(num(r.amount) / num(f.gallons) * 10000) / 10000);
        if ((r.pay === 'cash' || r.pay === 'credit') && !typed.has('pay')) f.pay = r.pay;
        f.read = r; put(); payBtns(); sumUp(); $('#drd', app).textContent = '✓ Read from the photo. Check the numbers before saving.';
      } catch (_) { $('#drd', app).textContent = 'Could not read the photo. Please type the details.'; }
      reading = false; canSave();
    };
    $('#dcam', app).onchange = e => addFiles(e.target.files);
    $('#datt', app).onchange = e => addFiles(e.target.files);
    $('#dback', app).onclick = () => home();
    $('#dsave', app).onclick = async () => {
      if (!loc) return toast('Location is needed. Turn on Location and press Try again.', true);
      if (!clean(f.party)) return toast(`Type the ${pur ? 'supplier' : 'customer'}`, true);
      if (!(num(f.gallons) > 0)) return toast('Type the gallons', true);
      if (pur && !photos.length && !(await confirmBox('No photo of the supplier receipt. Save without a photo?', 'Save anyway'))) return;
      saving = true; canSave(); $('#dsave', app).textContent = 'Saving…';
      try {
        const id = newId(), at = new Date().toISOString(), day = dubaiDate(), paths = [];
        for (let i = 0; i < photos.length; i++) {
          const p = `${key}/${day.slice(0, 7)}/${id}-${i + 1}.jpg`;
          const up = await sb.storage.from(BUCKET).upload(p, photos[i].blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error; paths.push(p);
        }
        const data = { type: 'drvreport', kind, status: 'pending', by: S.user.email, at, date: day, vehicle: me.vehicle, driver: me.driver,
          party: clean(f.party), gallons: num(f.gallons), rate: f.rate === '' ? '' : num(f.rate), docNo: clean(f.docNo),
          vatPct: pur && f.vatPct !== '' ? num(f.vatPct) : '', vat: pur && f.vat !== '' ? num(f.vat) : '', roundOff: pur && f.roundOff !== '' ? num(f.roundOff) : '', pay: f.pay === 'cash' ? 'cash' : 'credit', site: clean(f.site || ''), product: pur ? '' : clean(f.product), note: clean(f.note),
          loc, photos: paths, read: f.read || null, loadId: pur ? id : (($('#dload', app) || {}).value || '') };
        const { error } = await sb.from('docs').insert({ register_key: key, path: `data/users/${L.cid}/drv`, id, data });
        if (error) throw error;
        if (pur) setLoad(me.vehicle, { id, party: clean(f.party), gallons: num(f.gallons), left: num(f.gallons), at });
        else if (data.loadId) { const ld = loadOf(me.vehicle); if (ld && ld.id === data.loadId) setLoad(me.vehicle, { ...ld, left: r2(ld.left - num(f.gallons)) }); }
        const ld2 = loadOf(me.vehicle);
        home(`${pur ? 'Purchase' : 'Delivery'} saved: ${fmt(num(f.gallons))} gallons ${pur ? 'from' : 'to'} ${clean(f.party)}${!pur && data.loadId && ld2 ? ` · left in the tank ${fmt(ld2.left)}` : ''}`);
      } catch (e) { saving = false; $('#dsave', app).textContent = `Save ${pur ? 'purchase' : 'delivery'}`; canSave(); toast(`Not saved: ${errMsg(e)}. Check the internet and press Save again.`, true); }
    };
  };

  /* EXPENSE / BILL: a bill the driver paid or brought (photo required); the office approves it into the accounts */
  const expenseForm = () => {
    const photos = [], f = { expType: '', party: '', docNo: '', amount: '', vatPct: '5', vat: '', pay: 'own', note: '' };
    const typed = new Set(); let loc = null, reading = false, saving = false;
    app.innerHTML = `${css}<div class="drv">${top(`Vehicle <b>${esc(me.vehicle)}</b> · ${esc(me.driver)}`)}
      <h2 style="margin:4px 0;color:#b45309">EXPENSE / BILL</h2>
      <div class="small muted">Date and time: <b>${esc(hhmm(new Date().toISOString()))}</b> (automatic)</div>
      <div class="loc" id="dloc" style="background:#fff8e6">📍 Getting your location…</div>
      <div class="ph" id="dph"></div>
      <div style="display:flex;gap:8px"><label class="pb">📷 Take photo<input type="file" accept="image/*" capture="environment" id="dcam" hidden></label>
        <label class="pb">📎 Attach photo<input type="file" accept="image/*" multiple id="datt" hidden></label></div>
      <div id="drd" class="small muted" style="min-height:1.2em;margin-top:6px">Take a clear photo of the bill: it is needed, and the form fills itself.</div>
      <div style="margin:10px 0"><div class="small muted" style="margin-bottom:4px">What is it for?</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">${EXP_TYPES.map(([k, l]) => `<button type="button" class="pb" data-xt="${k}" style="border-style:solid">${l}</button>`).join('')}</div></div>
      <label class="f">Shop / garage<input data-f="party" list="dxl" autocomplete="off"><datalist id="dxl">${(L.suppliers || []).map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
      <label class="f">Bill number<input data-f="docNo"></label>
      <label class="f">Amount before VAT, AED<input data-f="amount" type="number" inputmode="decimal" step="any"></label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="f">VAT %<select data-f="vatPct"><option value="5">5%</option><option value="">No VAT</option></select></label>
        <label class="f">VAT amount<input data-f="vat" type="number" inputmode="decimal" step="any" placeholder="auto"></label></div>
      <div id="dsum" class="small" style="background:#f8fafc;border-radius:10px;padding:8px 12px;margin:6px 0"></div>
      <div style="margin:10px 0"><div class="small muted" style="margin-bottom:4px">Who paid?</div>
        <div style="display:grid;gap:6px">${EXP_PAY.map(([k, l]) => `<button type="button" class="pb" data-xp="${k}" style="border-style:solid">${k === 'own' ? '💵' : k === 'card' ? '💳' : '🧾'} ${l}</button>`).join('')}</div></div>
      <label class="f">Note (what was done / why)<input data-f="note"></label>
      <button class="btn primary save" id="dsave" disabled>Save expense</button>
      <button class="btn ghost save" id="dback" style="margin-top:8px">Cancel</button></div>`;
    bindTop();
    const put = () => $$('[data-f]', app).forEach(i => { i.value = f[i.dataset.f] ?? ''; });
    const sumUp = () => { const m = expMoney(f); $('#dsum', app).innerHTML = m.amt ? `Amount <b>${fmt(m.amt)}</b> · VAT <b>${fmt(m.vat)}</b> · <b>Total AED ${fmt(m.tot)}</b>` : '<span class="muted">Type the amount (or take the photo).</span>'; };
    const paint = (sel, attr, cur, col) => $$(sel, app).forEach(b => { const on = b.dataset[attr] === cur; b.style.background = on ? col : '#f8fafc'; b.style.color = on ? '#fff' : ''; b.style.borderColor = on ? col : '#94a3b8'; });
    const btns = () => { paint('[data-xt]', 'xt', f.expType, '#b45309'); paint('[data-xp]', 'xp', f.pay, '#0f8a5f'); };
    $$('[data-xt]', app).forEach(b => b.onclick = () => { f.expType = b.dataset.xt; typed.add('expType'); btns(); });
    $$('[data-xp]', app).forEach(b => b.onclick = () => { f.pay = b.dataset.xp; typed.add('pay'); btns(); });
    put(); btns(); sumUp();
    $$('[data-f]', app).forEach(i => { i.oninput = i.onchange = () => { f[i.dataset.f] = i.value; typed.add(i.dataset.f); sumUp(); }; });
    const canSave = () => { $('#dsave', app).disabled = !loc || reading || saving; };
    const getLoc = async () => {
      const box = $('#dloc', app); box.style.background = '#fff8e6'; box.textContent = '📍 Getting your location…';
      const g = await gps(); if (!document.body.contains(box)) return;
      if (g.err) { loc = null; box.style.background = '#fdecea'; box.innerHTML = `📍 ${esc(g.err)} <button class="btn sm" id="dlr">Try again</button>`; $('#dlr', app).onclick = getLoc; }
      else { loc = g; box.style.background = '#e8f7f0'; box.innerHTML = '📍 Location OK'; }
      canSave();
    };
    getLoc();
    const drawPh = () => { $('#dph', app).innerHTML = photos.map((p, i) => `<div style="position:relative"><img src="${p.url}" alt=""><button type="button" data-rm="${i}" style="position:absolute;top:2px;right:2px;border:0;border-radius:50%;width:26px;height:26px;background:#0009;color:#fff">✕</button></div>`).join('');
      $$('[data-rm]', app).forEach(b => b.onclick = () => { photos.splice(+b.dataset.rm, 1); drawPh(); }); };
    const addFiles = async files => {
      for (const fl of [...files].slice(0, 3 - photos.length)) { try { photos.push(await shrink(fl)); } catch (e) { toast(errMsg(e), true); } }
      drawPh(); if (!photos.length) return;
      reading = true; canSave(); $('#drd', app).textContent = 'Reading the bill…';
      try {
        const r = await readPhoto('expense', photos, L);
        const set = (k, v) => { if (v != null && v !== '' && !typed.has(k)) f[k] = String(v); };
        set('party', r.party); set('docNo', r.docNo);
        if (num(r.amount)) set('amount', r.amount); else if (num(r.total)) set('amount', r2(num(r.total) - num(r.vat)));
        if (r.vatPct != null && !typed.has('vatPct')) f.vatPct = num(r.vatPct) ? '5' : '';
        set('vat', r.vat);
        if (EXP_TYPES.some(x => x[0] === r.type) && !typed.has('expType')) f.expType = r.type;
        if (r.pay === 'card' && !typed.has('pay')) f.pay = 'card';
        if (r.pay === 'credit' && !typed.has('pay')) f.pay = 'credit';
        f.read = r; put(); btns(); sumUp(); $('#drd', app).textContent = '✓ Read from the photo. Check the numbers before saving.';
      } catch (_) { $('#drd', app).textContent = 'Could not read the photo. Please type the details.'; }
      reading = false; canSave();
    };
    $('#dcam', app).onchange = e => addFiles(e.target.files);
    $('#datt', app).onchange = e => addFiles(e.target.files);
    $('#dback', app).onclick = () => home();
    $('#dsave', app).onclick = async () => {
      if (!loc) return toast('Location is needed. Turn on Location and press Try again.', true);
      if (!photos.length) return toast('Take a photo of the bill first', true);
      if (!f.expType) return toast('Choose what the expense is for', true);
      if (!(num(f.amount) > 0)) return toast('Type the amount', true);
      saving = true; canSave(); $('#dsave', app).textContent = 'Saving…';
      try {
        const id = newId(), at = new Date().toISOString(), day = dubaiDate(), paths = [];
        for (let i = 0; i < photos.length; i++) {
          const p = `${key}/${day.slice(0, 7)}/${id}-${i + 1}.jpg`;
          const up = await sb.storage.from(BUCKET).upload(p, photos[i].blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error; paths.push(p);
        }
        const m = expMoney(f);
        const data = { type: 'drvreport', kind: 'expense', status: 'pending', by: S.user.email, at, date: day, vehicle: me.vehicle, driver: me.driver,
          expType: f.expType, party: clean(f.party), docNo: clean(f.docNo), amount: m.amt, vatPct: f.vatPct !== '' ? num(f.vatPct) : '', vat: f.vat !== '' ? num(f.vat) : '',
          pay: EXP_PAY.some(x => x[0] === f.pay) ? f.pay : 'own', note: clean(f.note), loc, photos: paths, read: f.read || null };
        const { error } = await sb.from('docs').insert({ register_key: key, path: `data/users/${L.cid}/drv`, id, data });
        if (error) throw error;
        home(`Expense saved: ${expLabel(f.expType)} AED ${fmt(m.tot)}${clean(f.party) ? ' · ' + clean(f.party) : ''}`);
      } catch (e) { saving = false; $('#dsave', app).textContent = 'Save expense'; canSave(); toast(`Not saved: ${errMsg(e)}. Check the internet and press Save again.`, true); }
    };
  };

  /* RV: money received from a customer (cash, cheque or bank transfer); the office approves it into a receipt voucher */
  const receiptForm = () => {
    const photos = [], f = { party: '', amount: '', mode: 'cash', chqNo: '', chqDate: '', docNo: '', note: '' };
    let loc = null, saving = false;
    app.innerHTML = `${css}<div class="drv">${top(`Vehicle <b>${esc(me.vehicle)}</b> · ${esc(me.driver)}`)}
      <h2 style="margin:4px 0;color:#6d28d9">RV · RECEIPT</h2>
      <div class="small muted">Date and time: <b>${esc(hhmm(new Date().toISOString()))}</b> (automatic)</div>
      <div class="loc" id="dloc" style="background:#fff8e6">📍 Getting your location…</div>
      <label class="f">Received from (customer)<input data-f="party" list="dcl" autocomplete="off"><datalist id="dcl">${(L.customers || []).map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
      <label class="f">Amount received, AED<input data-f="amount" type="number" inputmode="decimal" step="any"></label>
      <div style="margin:10px 0"><div class="small muted" style="margin-bottom:4px">How?</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">${[['cash', '💵 Cash'], ['cheque', '🧾 Cheque'], ['bank', '🏦 Transfer']].map(([k, l]) => `<button type="button" class="pb" data-rm="${k}" style="border-style:solid">${l}</button>`).join('')}</div></div>
      <div id="dchq" style="display:none;grid-template-columns:1fr 1fr;gap:10px"><label class="f">Cheque no.<input data-f="chqNo"></label><label class="f">Cheque date<input data-f="chqDate" type="date"></label></div>
      <label class="f">Customer's invoice / reference (optional)<input data-f="docNo"></label>
      <div class="ph" id="dph"></div>
      <div style="display:flex;gap:8px"><label class="pb">📷 Photo of cheque / slip<input type="file" accept="image/*" capture="environment" id="dcam" hidden></label></div>
      <label class="f">Note (optional)<input data-f="note"></label>
      <button class="btn primary save" id="dsave" disabled>Save receipt</button>
      <button class="btn ghost save" id="dback" style="margin-top:8px">Cancel</button></div>`;
    bindTop();
    const modes = () => { $$('[data-rm]', app).forEach(b => { const on = b.dataset.rm === f.mode; b.style.background = on ? '#6d28d9' : '#f8fafc'; b.style.color = on ? '#fff' : ''; b.style.borderColor = on ? '#6d28d9' : '#94a3b8'; }); $('#dchq', app).style.display = f.mode === 'cheque' ? 'grid' : 'none'; };
    $$('[data-rm]', app).forEach(b => b.onclick = () => { f.mode = b.dataset.rm; modes(); }); modes();
    $$('[data-f]', app).forEach(i => { i.oninput = i.onchange = () => { f[i.dataset.f] = i.value; }; });
    const canSave = () => { $('#dsave', app).disabled = !loc || saving; };
    const getLoc = async () => { const box = $('#dloc', app); const g = await gps(); if (!document.body.contains(box)) return;
      if (g.err) { loc = null; box.style.background = '#fdecea'; box.innerHTML = `📍 ${esc(g.err)} <button class="btn sm" id="dlr">Try again</button>`; $('#dlr', app).onclick = getLoc; }
      else { loc = g; box.style.background = '#e8f7f0'; box.innerHTML = '📍 Location OK'; } canSave(); };
    getLoc();
    const drawPh = () => { $('#dph', app).innerHTML = photos.map(p => `<div><img src="${p.url}" alt=""></div>`).join(''); };
    $('#dcam', app).onchange = async e => { for (const fl of [...e.target.files].slice(0, 2 - photos.length)) { try { photos.push(await shrink(fl)); } catch (er) { toast(errMsg(er), true); } } drawPh(); };
    $('#dback', app).onclick = () => home();
    $('#dsave', app).onclick = async () => {
      if (!loc) return toast('Location is needed. Turn on Location and press Try again.', true);
      if (!clean(f.party)) return toast('Type the customer', true);
      if (!(num(f.amount) > 0)) return toast('Type the amount received', true);
      if (f.mode === 'cheque' && !clean(f.chqNo)) return toast('Type the cheque number', true);
      if (!(await confirmBox(`Received <b>AED ${fmt(num(f.amount))}</b> ${f.mode === 'cash' ? 'in cash' : f.mode === 'cheque' ? 'by cheque' : 'by transfer'} from <b>${esc(clean(f.party))}</b>?`, 'Save receipt'))) return;
      saving = true; canSave(); $('#dsave', app).textContent = 'Saving…';
      try {
        const id = newId(), at = new Date().toISOString(), day = dubaiDate(), paths = [];
        for (let i = 0; i < photos.length; i++) {
          const p = `${key}/${day.slice(0, 7)}/${id}-${i + 1}.jpg`;
          const up = await sb.storage.from(BUCKET).upload(p, photos[i].blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error; paths.push(p);
        }
        const data = { type: 'drvreport', kind: 'receipt', status: 'pending', by: S.user.email, at, date: day, vehicle: me.vehicle, driver: me.driver,
          collector: L.super ? String(S.user.email || '').split('@')[0].toUpperCase() : me.driver,   // who holds the money: the supervisor himself, or the driver
          party: clean(f.party), amount: r2(num(f.amount)), mode: f.mode, chqNo: clean(f.chqNo), chqDate: f.chqDate || '', docNo: clean(f.docNo), note: clean(f.note), loc, photos: paths };
        const { error } = await sb.from('docs').insert({ register_key: key, path: `data/users/${L.cid}/drv`, id, data });
        if (error) throw error;
        home(`Receipt saved: AED ${fmt(num(f.amount))} from ${clean(f.party)}`);
      } catch (e) { saving = false; $('#dsave', app).textContent = 'Save receipt'; canSave(); toast(`Not saved: ${errMsg(e)}. Check the internet and press Save again.`, true); }
    };
  };

  if (me.vehicle) home(); else askVehicle();
}

/* =================== OFFICE: Trips → Drivers' own reports =================== */
const drvPath = () => `data/users/${S.co.cid}/drv`;
async function loadReports(from, to) {
  const { data, error } = await sb.from('docs').select('id,data,version').eq('register_key', S.co.key).eq('path', drvPath())
    .gte('data->>date', from).lte('data->>date', to).order('id', { ascending: false }).limit(2000);
  if (error) throw error;
  return (data || []).filter(r => r.data && r.data.type === 'drvreport');
}
async function patch(r, p) {
  const { error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: S.co.key, p_path: drvPath(), p_id: r.id, p_patch: p });
  if (error) throw error;
  Object.assign(r.data, p);
}
const PAGE = { status: 'pending', from: '', to: '' };
export async function renderDriverReports(main) {
  if (!PAGE.from) { const d = new Date(); PAGE.to = today(); d.setDate(d.getDate() - 31); PAGE.from = d.toISOString().slice(0, 10); }
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Drivers' own reports</h1><p>Purchases, deliveries and expenses entered by the drivers on their phones. Check the photo and location, correct anything, then Approve: purchases and deliveries go into the trip sheet, expenses into the accounts (with vehicle and driver).</p></div>
    <div class="row" style="gap:6px"><a class="btn ghost" data-link href="${base()}/trips">Trip sheet</a></div></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
      <label class="f">Show<select id="drs"><option value="pending">Waiting for approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option></select></label>
      <label class="f">From<input type="date" id="drf" value="${PAGE.from}"></label><label class="f">To<input type="date" id="drt" value="${PAGE.to}"></label>
      <span class="grow"></span><button class="btn primary" id="drall" style="display:none">Approve all shown</button></div>
    <div id="drl"><p class="muted">Loading…</p></div>${S.isManager ? '<div id="dlog" style="margin-top:22px"></div>' : ''}`;
  $('#drs', main).value = PAGE.status;
  let rows = [];
  const show = () => {
    const L0 = rows.filter(r => !PAGE.status || (r.data.status || 'pending') === PAGE.status).sort((a, b) => String(a.data.at).localeCompare(String(b.data.at)));
    const out = [], used = new Set();
    for (const r of L0) { if (used.has(r.id)) continue;
      if (r.data.kind === 'purchase') { out.push(r); used.add(r.id); L0.filter(x => x.data.kind !== 'purchase' && x.data.loadId === r.id).forEach(x => { out.push(x); used.add(x.id); }); }
      else if (!(r.data.loadId && L0.some(x => x.id === r.data.loadId))) { out.push(r); used.add(r.id); } }
    return groupNewestFirst(out);
  };
  const groupNewestFirst = out => { const g = []; let cur = null; for (const r of out) { if (r.data.kind === 'purchase' || !r.data.loadId || !cur || cur[0].id !== r.data.loadId) { cur = [r]; g.push(cur); } else cur.push(r); } return g.reverse().flat(); };
  const loadInfo = r => { const d = r.data;
    if (d.kind === 'purchase') { const ds = rows.filter(x => x.data.loadId === r.id && x.data.kind !== 'purchase' && x.data.status !== 'rejected'), del = r2(ds.reduce((t, x) => t + num(x.data.gallons), 0)), left = r2(num(d.gallons) - del);
      return ` <span class="small" title="Load: ${ds.length} deliver${ds.length === 1 ? 'y' : 'ies'}, ${fmt(del)} gal delivered" style="font-weight:700;color:${left < 0 ? '#b42318' : left > 0 ? '#9a6700' : '#0f8a5f'}">${left < 0 ? 'over ' + fmt(-left) : left > 0 ? 'left ' + fmt(left) : '✓'}</span>`; }
    const p = d.loadId && rows.find(x => x.id === d.loadId);
    return p ? ` <span class="small muted" title="From the ${esc(p.data.party)} load of ${esc(hhmm(p.data.at))}">↳</span>` : ''; };
  const draw = () => {
    const list = show();
    $('#drall', main).style.display = PAGE.status === 'pending' && list.length ? '' : 'none';
    if (!list.length) { $('#drl', main).innerHTML = '<p class="muted">No reports here.</p>'; return; }
    $('#drl', main).innerHTML = `<style>.drt td,.drt th{white-space:nowrap;padding-top:6px;padding-bottom:6px}.drt .cut{max-width:190px;overflow:hidden;text-overflow:ellipsis}.drt tr[data-id]{cursor:pointer}</style><div class="tablewrap"><table class="drt"><thead><tr><th>Date / time</th><th>Vehicle</th><th>Driver</th><th>Type</th><th>Supplier / customer</th><th class="n">Gallons</th><th class="n">Rate</th><th class="n">Amount</th><th class="n">VAT</th><th class="n" title="Discount / round off">Disc</th><th class="n">Net total</th><th>Paid</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map(r => { if (r.data.kind === 'expense') return expRow(r); if (r.data.kind === 'receipt') return rvRow(r); const d0 = r.data, auto = !num(d0.rate) && d0.status !== 'approved' ? guessRate(d0) : 0, d = auto ? { ...d0, rate: auto } : d0, pur = d.kind === 'purchase', m = money(d), amt = m.amt;
        return `<tr data-id="${esc(r.id)}" style="${pur ? 'border-top:2px solid #cbd5e1' : d.loadId ? 'background:#fbfdff' : ''}"><td>${esc(hhmm(d.at))}${d.date !== String(d.at || '').slice(0, 10) ? ` <span class="small muted">(${fdate(d.date)})</span>` : ''}</td><td>${esc(d.vehicle)}</td><td class="cut" title="${esc(d.by || '')}">${esc(d.driver)}</td>
        <td><span class="badge ${pur ? 'blue' : 'green'}">${pur ? 'Purchase' : 'Delivery'}</span>${loadInfo(r)}</td><td class="cut" title="${esc(d.party)}${d.site ? ' · ' + esc(d.site) : ''}${d.docNo ? ' · No. ' + esc(d.docNo) : ''}">${(d.photos || []).length ? '📷 ' : ''}${esc(d.party)}</td>
        <td class="n">${fmt(num(d.gallons))}</td><td class="n">${auto ? `<span title="Not typed by the driver: from the ${pur ? 'supplier' : 'customer'}'s price list / last rate. Saved when you approve." style="color:#1d6fb8">${fmt(auto)}*</span>` : num(d.rate) ? fmt(num(d.rate)) : '<span class="badge amber">rate?</span>'}</td><td class="n">${amt ? fmt(amt) : ''}</td><td class="n" title="${num(d.vatPct) ? num(d.vatPct) + '%' : ''}">${m.vat ? fmt(m.vat) : ''}</td><td class="n">${num(d.roundOff) ? fmt(num(d.roundOff)) : ''}</td><td class="n"><b>${m.net ? fmt(m.net) : ''}</b></td>
        <td>${d.pay === 'cash' ? '<span class="badge green">Cash</span>' : '<span class="badge">Credit</span>'}</td>
        <td>${d.status === 'approved' ? `<span class="badge green" title="by ${esc(d.approvedBy || '')}">Approved</span>` : d.status === 'rejected' ? `<span class="badge red" title="${esc(d.rejectWhy || '')}">Rejected</span>` : '<span class="badge amber">Waiting</span>'}</td>
        <td><a href="#" data-ed="${esc(r.id)}" title="${d.status === 'approved' ? 'View' : 'Check / edit'}" style="font-weight:700;text-decoration:none">${d.status === 'approved' ? 'View' : 'Open'} ›</a></td></tr>`; }).join('')}</tbody></table></div>`;
  };
  const expRow = r => { const d = r.data, m = expMoney(d);
    return `<tr data-id="${esc(r.id)}" style="border-top:2px solid #cbd5e1"><td>${esc(hhmm(d.at))}${d.date !== String(d.at || '').slice(0, 10) ? ` <span class="small muted">(${fdate(d.date)})</span>` : ''}</td><td>${esc(d.vehicle)}</td><td class="cut" title="${esc(d.by || '')}">${esc(d.driver)}</td>
      <td><span class="badge amber">Expense</span> <span class="small">${esc(expLabel(d.expType))}</span></td><td class="cut" title="${esc(d.party)}${d.docNo ? ' · No. ' + esc(d.docNo) : ''}${d.note ? ' · ' + esc(d.note) : ''}">${(d.photos || []).length ? '📷 ' : ''}${esc(d.party || '—')}</td>
      <td class="n"></td><td class="n"></td><td class="n">${fmt(m.amt)}</td><td class="n">${m.vat ? fmt(m.vat) : ''}</td><td class="n"></td><td class="n"><b>${fmt(m.tot)}</b></td>
      <td><span class="badge ${d.pay === 'credit' ? '' : d.pay === 'card' ? 'blue' : 'green'}">${esc(expPayLabel(d.pay).replace(' (shop bills us)', ''))}</span></td>
      <td>${d.status === 'approved' ? `<span class="badge green" title="by ${esc(d.approvedBy || '')}">Approved</span>` : d.status === 'rejected' ? `<span class="badge red" title="${esc(d.rejectWhy || '')}">Rejected</span>` : '<span class="badge amber">Waiting</span>'}</td>
      <td><a href="#" data-ed="${esc(r.id)}" style="font-weight:700;text-decoration:none">${d.status === 'approved' ? 'View' : 'Open'} ›</a></td></tr>`; };
  const rvRow = r => { const d = r.data;
    return `<tr data-id="${esc(r.id)}" style="border-top:2px solid #cbd5e1"><td>${esc(hhmm(d.at))}</td><td>${esc(d.vehicle)}</td><td class="cut" title="${esc(d.by || '')}">${esc(d.driver)}</td>
      <td><span class="badge" style="background:#ede9fe;color:#5b21b6">RV · Receipt</span></td><td class="cut" title="${esc(d.party)}${d.chqNo ? ' · cheque ' + esc(d.chqNo) : ''}${d.note ? ' · ' + esc(d.note) : ''}">${(d.photos || []).length ? '📷 ' : ''}${esc(d.party)}</td>
      <td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td><td class="n"><b>${fmt(num(d.amount))}</b></td>
      <td><span class="badge ${d.mode === 'cash' ? 'green' : 'blue'}">${d.mode === 'cash' ? 'Cash' : d.mode === 'cheque' ? 'Cheque' : 'Transfer'}</span></td>
      <td>${d.status === 'approved' ? `<span class="badge green" title="by ${esc(d.approvedBy || '')}">Approved</span>` : d.status === 'rejected' ? `<span class="badge red" title="${esc(d.rejectWhy || '')}">Rejected</span>` : '<span class="badge amber">Waiting</span>'}</td>
      <td><a href="#" data-ed="${esc(r.id)}" style="font-weight:700;text-decoration:none">${d.status === 'approved' ? 'View' : 'Open'} ›</a></td></tr>`; };
  const reload = async () => { try { rows = await loadReports(PAGE.from, PAGE.to); draw(); } catch (e) { $('#drl', main).innerHTML = `<div class="note warn">${esc(errMsg(e))}</div>`; } };
  $('#drs', main).onchange = e => { PAGE.status = e.target.value; draw(); };
  $('#drf', main).onchange = e => { PAGE.from = e.target.value; reload(); };
  $('#drt', main).onchange = e => { PAGE.to = e.target.value; reload(); };
  $('#drl', main).onclick = async e => {
    const ph = e.target.closest('[data-ph]');
    if (ph) { e.preventDefault(); const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(ph.dataset.ph, 600); if (error) return toast(errMsg(error), true); window.open(data.signedUrl, '_blank', 'noopener'); return; }
    if (e.target.closest('a') && !e.target.closest('[data-ed]')) return;
    if (e.target.closest('[data-ed]')) e.preventDefault();
    const ed = e.target.closest('[data-ed]') || e.target.closest('tr[data-id]'); if (!ed) return;
    const r = rows.find(x => x.id === (ed.dataset.ed || ed.dataset.id)); if (r) (r.data.kind === 'expense' ? editExpense : r.data.kind === 'receipt' ? editReceipt : editReport)(r, draw, rows);
  };
  $('#drall', main).onclick = async () => {
    const list = show(), noRate = list.filter(r => !['expense', 'receipt'].includes(r.data.kind) && !num(r.data.rate)).length;
    if (!(await confirmBox(`Approve ${list.length} report${list.length === 1 ? '' : 's'} (trips into the trip sheet, expenses into the accounts)?${noRate ? `<br><b>${noRate}</b> have no rate: the trip sheet takes the usual rate where it knows one.` : ''}`, 'Approve all'))) return;
    let ok = 0; for (const r of [...list].sort((a, b) => String(a.data.at).localeCompare(String(b.data.at)))) { if (r.data.status === 'approved') continue; try { ok += await approve(r, rows); } catch (er) { toast(errMsg(er), true); break; } }
    toast(`${ok} approved`); draw();
  };
  reload();
  if (S.isManager) driverLogins($('#dlog', main));
}

/* ---------- Driver logins (firm owner): one login per driver name of the fleet, created by the office ---------- */
const loginOf = name => `${String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '')}@${st().driverLoginDomain || S.co.key + '.ae'}`;
async function driverLogins(box) {
  const seen = new Map();
  for (const v of ((st().fleet || {}).vehicles || []).filter(x => x.active !== false)) for (const n of (v.drivers || [])) {
    const k = keyOf(n); if (!k) continue; const g = seen.get(k) || { name: clean(n), vehicles: [] }; g.vehicles.push(v.no); seen.set(k, g);
  }
  const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  const { data: mem } = await sb.from('members').select('email,role').eq('register_key', S.co.key);
  const has = new Map((mem || []).map(m => [String(m.email || '').toLowerCase(), m.role]));
  const dupLogin = new Map(); list.forEach(g => dupLogin.set(loginOf(g.name), (dupLogin.get(loginOf(g.name)) || 0) + 1));
  const link = `${location.origin}/drv/${S.co.key}`;
  const waMsg = lg => `Basix driver app (${st().companyName || S.co.key})\nOpen: ${link}\nLogin: ${lg}\nThen tap the menu ⋮ → "Add to Home screen".`;
  box.innerHTML = `<h2>Driver logins</h2>
    <div class="panel" style="margin:8px 0 12px"><b>Driver login link</b> <span class="small muted">(drivers open this on their phone, sign in, and see only the driver screen)</span>
      <div class="row" style="gap:8px;margin-top:6px;flex-wrap:wrap"><input readonly id="dllink" value="${esc(link)}" style="max-width:420px;flex:1" aria-label="Driver login link">
        <button class="btn primary" id="dlcopy">Copy link</button><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Basix driver app (${st().companyName || S.co.key})\nOpen: ${link}\nSign in with your login, then tap the menu ⋮ → "Add to Home screen".`)}">Send on WhatsApp</a></div></div>
    <p class="small muted"><b>Vehicles:</b> a driver can enter reports only for the vehicles that list his name in <a data-link href="${base()}/fleet">Fleet</a> (each vehicle's drivers). Only the office changes this there. Names must match the login (e.g. AKASH = akash@…).</p>
    <p class="small muted">One login per driver (names from Fleet → vehicles). Type a password for each driver, or tick "Password = login". Only the firm owner sees this. A driver login opens only the driver screen.</p>
    <label class="check small"><input type="checkbox" id="dlsame"> Password = login (easy to remember, but anyone who knows the name can sign in as that driver)</label>
    <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Driver</th><th>Vehicles</th><th>Login</th><th>Password</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map((g, i) => { const lg = loginOf(g.name), st0 = has.get(lg);
      return `<tr data-i="${i}"><td><b>${esc(g.name)}</b></td><td class="small">${esc(g.vehicles.join(', '))}</td><td><code>${esc(lg)}</code>${dupLogin.get(lg) > 1 ? ' <span class="badge red">same login as another driver</span>' : ''}</td>
        <td>${st0 === 'driver' ? `<input data-rpw="${i}" type="text" autocomplete="off" placeholder="new password (to reset)" style="width:170px">` : st0 ? '' : `<input data-pw="${i}" type="text" autocomplete="off" placeholder="min. 6 characters" style="width:170px">`}</td>
        <td>${st0 === 'driver' ? '<span class="badge green">Login ready</span>' : st0 ? `<span class="badge red">used as ${esc(st0)}</span>` : '<span class="badge amber">No login yet</span>'}</td>
        <td style="white-space:nowrap">${st0 === 'driver' ? `<button class="btn sm" data-rs="${i}" title="Set a new password for this driver">Reset password</button> ` : ''}${st0 ? `<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waMsg(lg))}" title="Send the link and login to this driver">WhatsApp</a>` : `<button class="btn sm primary" data-mk="${i}">Create login</button>`}</td></tr>`; }).join('')}</tbody></table></div>
    ${list.some(g => !has.get(loginOf(g.name))) ? '<button class="btn primary" id="dlall" style="margin-top:8px">Create all logins with a password</button>' : ''}`;
  $('#dlcopy', box).onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (_) { $('#dllink', box).select(); } };
  const pw = i => { const inp = $(`[data-pw="${i}"]`, box); if (!inp) return ''; if ($('#dlsame', box).checked && !inp.value) inp.value = loginOf(list[i].name); return inp.value; };
  $('#dlsame', box).onchange = e => { if (e.target.checked) list.forEach((g, i) => { const inp = $(`[data-pw="${i}"]`, box); if (inp && !inp.value) inp.value = loginOf(g.name); }); };
  const make = async i => {
    const g = list[i], p = pw(i);
    if (p.length < 6) throw new Error(`${g.name}: type a password of at least 6 characters`);
    const { data, error } = await sb.functions.invoke('ezb-create-driver', { body: { email: loginOf(g.name), password: p, register: S.co.key, name: g.name } });
    if (error) { let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch (_) { /* plain */ } throw new Error(`${g.name}: ${msg}`); }
    return data;
  };
  $$('[data-rs]', box).forEach(b => b.onclick = async () => {
    const i = +b.dataset.rs, g = list[i], inp = $(`[data-rpw="${i}"]`, box);
    if (inp && !inp.value && $('#dlsame', box).checked) inp.value = loginOf(g.name);
    const p = inp ? inp.value : '';
    if (p.length < 6) return toast('Type the new password (at least 6 characters) in the box first', true);
    if (!(await confirmBox(`Set a new password for <b>${esc(g.name)}</b> (${esc(loginOf(g.name))})? The old password stops working.`, 'Reset password'))) return;
    b.disabled = true;
    try {
      const { error } = await sb.functions.invoke('ezb-create-driver', { body: { email: loginOf(g.name), password: p, register: S.co.key, name: g.name, reset: true } });
      if (error) { let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch (_) { /* plain */ } throw new Error(msg); }
      toast(`New password set for ${g.name}`); inp.value = '';
    } catch (e) { toast(errMsg(e), true); } finally { b.disabled = false; }
  });
  $$('[data-mk]', box).forEach(b => b.onclick = async () => { b.disabled = true; try { await make(+b.dataset.mk); toast('Login created'); driverLogins(box); } catch (e) { b.disabled = false; toast(errMsg(e), true); } });
  const all = $('#dlall', box);
  if (all) all.onclick = async () => {
    const todo = list.map((g, i) => i).filter(i => $(`[data-pw="${i}"]`, box) && pw(i));
    if (!todo.length) return toast('Type the passwords first (or tick "Password = login")', true);
    if (!(await confirmBox(`Create ${todo.length} driver login${todo.length === 1 ? '' : 's'} for ${esc(st().companyName || S.co.key)}?`, 'Create logins'))) return;
    all.disabled = true; let ok = 0;
    for (const i of todo) { try { await make(i); ok++; } catch (e) { toast(errMsg(e), true); } }
    toast(`${ok} login${ok === 1 ? '' : 's'} created`); driverLogins(box);
  };
  fieldSupervisors(box, has);
}

/* Field supervisors: a driver-type login that may choose ANY vehicle (and its driver) on the phone.
   The list lives in settings.drvSupervisors; the database (ezb_driver_vehicles / ezb_drv_is_super) gives them every active vehicle. */
function fieldSupervisors(box, has) {
  const el = document.createElement('div'); box.appendChild(el);
  const draw = () => {
    const L = st().drvSupervisors || [];
    el.innerHTML = `<h2 style="margin-top:26px">Field supervisors</h2>
      <p class="small muted">A field supervisor signs in on the same driver link, chooses <b>any vehicle</b> and its driver, and enters purchases, deliveries, expenses and RV receipts for them. You approve them above like the drivers' reports. You type the password; it is not kept anywhere.</p>
      <div class="tablewrap"><table><thead><tr><th>Login</th><th>Status</th><th></th></tr></thead><tbody>
      ${L.length ? L.map(e => `<tr><td><code>${esc(e)}</code></td><td>${has.get(e) === 'driver' ? '<span class="badge green">Login ready</span>' : has.get(e) ? `<span class="badge red">used as ${esc(has.get(e))}</span>` : '<span class="badge amber">No login</span>'}</td>
        <td style="white-space:nowrap"><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Basix field supervisor (${st().companyName || S.co.key})\nOpen: ${location.origin}/drv/${S.co.key}\nLogin: ${e}\nThen tap the menu ⋮ → "Add to Home screen".`)}">WhatsApp</a> <button class="btn sm ghost" data-rmsup="${esc(e)}" style="color:#b42318">Remove</button></td></tr>`).join('') : '<tr><td colspan="3" class="muted">No field supervisors yet.</td></tr>'}</tbody></table></div>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px">
        <label class="f">Supervisor name<input id="fsn" placeholder="e.g. RASHID"></label>
        <label class="f">Login<input id="fse" placeholder="name@${esc(st().driverLoginDomain || S.co.key + '.ae')}"></label>
        <label class="f">Password<input id="fsp" type="text" autocomplete="off" placeholder="min. 6 characters"></label>
        <button class="btn primary" id="fsadd">Create supervisor login</button></div>`;
    $('#fsn', el).oninput = e => { const lg = $('#fse', el); if (!lg.dataset.typed) lg.value = clean(e.target.value) ? loginOf(e.target.value) : ''; };
    $('#fse', el).oninput = e => { e.target.dataset.typed = '1'; };
    $('#fsadd', el).onclick = async () => {
      const name = clean($('#fsn', el).value), email = clean($('#fse', el).value).toLowerCase(), pw = $('#fsp', el).value;
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast('Type the supervisor name and login', true);
      if (pw.length < 6) return toast('Type a password of at least 6 characters', true);
      if (!(await confirmBox(`Create the field supervisor login <b>${esc(email)}</b> for ${esc(st().companyName || S.co.key)}? It can enter reports for every vehicle.`, 'Create login'))) return;
      $('#fsadd', el).disabled = true;
      try {
        const { error } = await sb.functions.invoke('ezb-create-driver', { body: { email, password: pw, register: S.co.key, name } });
        if (error) { let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch (_) { /* plain */ } throw new Error(msg); }
        await saveSettings({ ...st(), drvSupervisors: [...new Set([...(st().drvSupervisors || []), email])] });
        has.set(email, 'driver'); toast(`Field supervisor ${email} ready`); draw();
      } catch (e) { toast(errMsg(e), true); $('#fsadd', el).disabled = false; }
    };
    $$('[data-rmsup]', el).forEach(b => b.onclick = async () => {
      const e = b.dataset.rmsup;
      if (!(await confirmBox(`Remove <b>${esc(e)}</b> as field supervisor? The login stays, but sees only the vehicles that list its name in Fleet.`, 'Remove'))) return;
      try { await saveSettings({ ...st(), drvSupervisors: (st().drvSupervisors || []).filter(x => x !== e) }); draw(); } catch (er) { toast(errMsg(er), true); }
    });
  };
  draw();
}

function editReport(r, redraw, rows) {
  const d = r.data, pur = d.kind === 'purchase', near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 3 * 86400000;
  const loadsOk = pur ? [] : rows.filter(x => x.data.kind === 'purchase' && x.data.status !== 'rejected' && x.data.vehicle === d.vehicle && near(x.data.date, d.date));
  const done = d.status === 'approved', mm = money(d);
  const m = modal(`<h2 style="margin-top:0">${pur ? 'Purchase' : 'Delivery'} · ${esc(d.vehicle)} · ${esc(d.driver)}${done ? ' <span class="badge green">Approved</span>' : ''}</h2>
    <p class="small muted">Entered ${esc(hhmm(d.at))} by ${esc(d.by)} · ${mapLink(d.loc)}${(d.photos || []).map((p, i) => ` · <a href="#" data-mph="${esc(p)}">📷 photo${(d.photos || []).length > 1 ? ' ' + (i + 1) : ''}</a>`).join('')}${d.read ? ' · read from the photo' : ''}${num(d.rate) ? ` · Amount ${fmt(mm.amt)}${mm.vat ? ` · VAT ${fmt(mm.vat)}` : ''} · <b>Net ${fmt(mm.net)}</b>` : ''}${done && d.approvedBy ? ` · approved by ${esc(d.approvedBy)}` : ''}${d.rejectWhy ? ` · rejected: ${esc(d.rejectWhy)}` : ''}</p>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:8px 12px">
      <label class="f">Date<input type="date" data-e="date" value="${esc(d.date)}"></label>
      <label class="f">Vehicle<input data-e="vehicle" value="${esc(d.vehicle)}"></label>
      <label class="f">Driver<input data-e="driver" value="${esc(d.driver)}"></label>
      <label class="f">${pur ? 'Supplier' : 'Customer'}<input data-e="party" value="${esc(d.party)}"></label>
      <label class="f">Gallons<input type="number" step="any" data-e="gallons" value="${esc(d.gallons)}"></label>
      <label class="f">Rate per gallon (AED)<input type="number" step="any" data-e="rate" value="${esc(d.rate ?? '')}" placeholder="${esc(String(guessRate(d) || ''))}"></label>
      ${pur ? `<label class="f">VAT %<select data-e="vatPct"><option value="5" ${num(d.vatPct) === 5 ? 'selected' : ''}>5%</option><option value="" ${num(d.vatPct) ? '' : 'selected'}>No VAT</option></select></label>
      <label class="f">VAT amount<input type="number" step="any" data-e="vat" value="${esc(d.vat ?? '')}" placeholder="auto from VAT %"></label>
      <label class="f">Discount / round off<input type="number" step="any" data-e="roundOff" value="${esc(d.roundOff ?? '')}"></label>` : ''}
      <label class="f">${pur ? 'Paid to the supplier' : 'Customer paid'}<select data-e="pay"><option value="credit" ${d.pay !== 'cash' ? 'selected' : ''}>Credit</option><option value="cash" ${d.pay === 'cash' ? 'selected' : ''}>Cash</option></select></label>
      <label class="f">${pur ? 'Receipt' : 'Delivery note / DO'} no.<input data-e="docNo" value="${esc(d.docNo || '')}"></label>
      ${pur ? '' : `<label class="f" style="grid-column:1/-1">From load (purchase)<select data-e="loadId"><option value="">Not from a recorded purchase</option>${loadsOk.map(x => `<option value="${esc(x.id)}" ${x.id === d.loadId ? 'selected' : ''}>${esc(fdate(x.data.date))} ${esc(hhmm(x.data.at))} · ${esc(x.data.party)} · ${fmt(num(x.data.gallons))} gal${x.data.status === 'approved' ? ' (approved)' : ''}</option>`).join('')}</select></label>`}
      ${pur ? '' : `<label class="f">Site<input data-e="site" value="${esc(d.site || '')}"></label><label class="f">Product<input data-e="product" value="${esc(d.product || '')}"></label>`}
      <label class="f" style="grid-column:1/-1">Note<input data-e="note" value="${esc(d.note || '')}"></label></div>
    <div class="row" style="gap:8px;justify-content:space-between;margin-top:12px;flex-wrap:wrap">
      <div class="row" style="gap:8px"><button class="btn ghost" id="erj" style="color:#b42318">Reject</button><button class="btn" id="esv">Save changes</button></div>
      <div class="row" style="gap:8px"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="eap">Approve → trip sheet</button></div></div>`, { wide: true });
  $$('[data-mph]', m.el).forEach(a => a.onclick = async e => { e.preventDefault(); const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(a.dataset.mph, 600); if (error) return toast(errMsg(error), true); window.open(data.signedUrl, '_blank', 'noopener'); });
  if (done) { $$('[data-e]', m.el).forEach(i => { i.disabled = true; }); ['#erj', '#esv', '#eap'].forEach(q => { const b = $(q, m.el); if (b) b.style.display = 'none'; }); }
  const vals = () => { const o = {}; $$('[data-e]', m.el).forEach(i => { o[i.dataset.e] = ['gallons', 'rate', 'vatPct', 'vat', 'roundOff'].includes(i.dataset.e) ? (i.value === '' ? '' : num(i.value)) : clean(i.value); }); o.edited = true; o.editedBy = S.user.email; o.editedAt = new Date().toISOString(); return o; };
  $('#esv', m.el).onclick = async () => { try { await patch(r, vals()); toast('Saved'); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); } };
  $('#eap', m.el).onclick = async () => {
    try { await patch(r, vals()); if (!num(r.data.rate) && !guessRate(r.data) && !(await confirmBox('No rate yet. Approve without a rate? You can type it later in the trip sheet.', 'Approve'))) return;
      const inLoad = pur ? rows.filter(x => x.data.loadId === r.id && x.data.kind !== 'purchase' && x.data.status === 'pending') : (r.data.loadId ? rows.filter(x => (x.id === r.data.loadId || x.data.loadId === r.data.loadId) && x.id !== r.id && x.data.status === 'pending') : []);
      if (inLoad.length && !(await confirmBox(`This load is approved together: the purchase and its ${inLoad.length + (pur ? 0 : 1)} report${inLoad.length ? 's' : ''} go to the trip sheet now, with the purchase cost shared by gallons delivered. Check the other reports of this load first if needed.`, 'Approve the load'))) return;
      const n = await approve(r, rows); toast(`${n} report${n === 1 ? '' : 's'} approved into the trip sheet`); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); }
  };
  $('#erj', m.el).onclick = async () => {
    const why = prompt('Reason for rejecting (the driver does not see it):', '') ?? null; if (why === null) return;
    try { await patch(r, { status: 'rejected', rejectWhy: clean(why), rejectedBy: S.user.email, rejectedAt: new Date().toISOString() }); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); }
  };
}

/* ---------- driver EXPENSE: check, then approve into the accounts as a purchase bill with vehicle + driver ----------
   paid by the driver's own cash → settled from the ledger "Driver cash - NAME" (the company owes him);
   company card → settled from the card ledger (settings.driverCardAccount, default "Company card"); on credit → the shop's supplier ledger. */
function editExpense(r, redraw) {
  const d = r.data, done = d.status === 'approved', m0 = expMoney(d), led = d.ledger || expLedger(d.expType);
  const noTrn = d.read && !String(d.read.trn || '').trim() && num(m0.vat);
  const m = modal(`<h2 style="margin-top:0">Expense · ${esc(d.vehicle)} · ${esc(d.driver)}${done ? ' <span class="badge green">Approved</span>' : ''}</h2>
    <p class="small muted">Entered ${esc(hhmm(d.at))} by ${esc(d.by)} · ${mapLink(d.loc)}${(d.photos || []).map((p, i) => ` · <a href="#" data-mph="${esc(p)}">📷 bill${(d.photos || []).length > 1 ? ' ' + (i + 1) : ''}</a>`).join('')}${d.read ? ' · read from the photo' : ''} · <b>Total ${fmt(m0.tot)}</b>${done && d.entryId ? ` · <a data-link href="${base()}/purchases/${esc(d.entryId)}">open the bill entry</a>` : ''}${d.rejectWhy ? ` · rejected: ${esc(d.rejectWhy)}` : ''}</p>
    ${noTrn ? '<div class="note warn small">VAT is on this bill but no seller TRN was read from the photo. Input VAT can be claimed only on a tax invoice with the seller’s TRN: check the photo, or set VAT to “No VAT”.</div>' : ''}
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:8px 12px">
      <label class="f">Date<input type="date" data-e="date" value="${esc(d.date)}"></label>
      <label class="f">For<select data-e="expType">${EXP_TYPES.map(([k, l]) => `<option value="${k}" ${k === d.expType ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Vehicle (cost centre)<input data-e="vehicle" value="${esc(d.vehicle)}"></label>
      <label class="f">Driver (sub cost centre)<input data-e="driver" value="${esc(d.driver)}"></label>
      <label class="f">Shop / garage (supplier)<input data-e="party" list="dl-party" value="${esc(d.party)}"></label>
      <label class="f">Bill no.<input data-e="docNo" value="${esc(d.docNo || '')}"></label>
      <label class="f">Expense ledger<input data-e="ledger" value="${esc(led)}"></label>
      <label class="f">Who paid<select data-e="pay">${EXP_PAY.map(([k, l]) => `<option value="${k}" ${k === d.pay ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Amount before VAT<input type="number" step="any" data-e="amount" value="${esc(d.amount ?? '')}"></label>
      <label class="f">VAT %<select data-e="vatPct"><option value="5" ${num(d.vatPct) === 5 ? 'selected' : ''}>5%</option><option value="" ${num(d.vatPct) ? '' : 'selected'}>No VAT</option></select></label>
      <label class="f">VAT amount<input type="number" step="any" data-e="vat" value="${esc(d.vat ?? '')}" placeholder="auto from VAT %"></label>
      <label class="f">Note<input data-e="note" value="${esc(d.note || '')}"></label></div>
    <p class="small muted">Approve makes a purchase bill: <b>${esc(led)}</b>, vehicle <b>${esc(d.vehicle)}</b>, driver <b>${esc(d.driver)}</b>${d.pay === 'own' ? `, owed to the driver in <b>${esc(driverCashLedger(d.driver))}</b>` : d.pay === 'card' ? `, paid from <b>${esc(st().driverCardAccount || 'Company card')}</b>` : ', owed to the shop'}.</p>
    <div class="row" style="gap:8px;justify-content:space-between;margin-top:12px;flex-wrap:wrap">
      <div class="row" style="gap:8px"><button class="btn ghost" id="erj" style="color:#b42318">Reject</button><button class="btn" id="esv">Save changes</button></div>
      <div class="row" style="gap:8px"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="eap">Approve → accounts</button></div></div>`, { wide: true });
  $$('[data-mph]', m.el).forEach(a => a.onclick = async e => { e.preventDefault(); const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(a.dataset.mph, 600); if (error) return toast(errMsg(error), true); window.open(data.signedUrl, '_blank', 'noopener'); });
  if (done) { $$('[data-e]', m.el).forEach(i => { i.disabled = true; }); ['#erj', '#esv', '#eap'].forEach(q => { const b = $(q, m.el); if (b) b.style.display = 'none'; }); }
  const vals = () => { const o = {}; $$('[data-e]', m.el).forEach(i => { o[i.dataset.e] = ['amount', 'vatPct', 'vat'].includes(i.dataset.e) ? (i.value === '' ? '' : num(i.value)) : clean(i.value); }); o.edited = true; o.editedBy = S.user.email; o.editedAt = new Date().toISOString(); return o; };
  $('#esv', m.el).onclick = async () => { try { await patch(r, vals()); toast('Saved'); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); } };
  $('#eap', m.el).onclick = async () => { try { await patch(r, vals()); const n = await approveExpense(r); if (n) { toast('Expense approved into the accounts'); m.close(); redraw(); } } catch (e) { toast(errMsg(e), true); } };
  $('#erj', m.el).onclick = async () => {
    const why = prompt('Reason for rejecting (the driver does not see it):', '') ?? null; if (why === null) return;
    try { await patch(r, { status: 'rejected', rejectWhy: clean(why), rejectedBy: S.user.email, rejectedAt: new Date().toISOString() }); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); }
  };
}
async function approveExpense(r) {
  const d = r.data, m = expMoney(d), led = clean(d.ledger) || expLedger(d.expType), shop = clean(d.party) || (d.pay === 'own' ? `Cash purchase - ${clean(d.driver)}` : '');
  if (!(m.amt > 0)) throw new Error('Type the amount first.');
  if (d.pay === 'credit' && !shop) throw new Error('Type the shop / garage: the bill is owed to it.');
  // the same bill entered twice? (same shop, bill no. and total)
  const dup = d.docNo ? E.liveDocs(S.co.docs).find(x => x.d.type === 'purchase' && keyOf(x.d.party) === keyOf(shop) && clean(x.d.number) === clean(d.docNo) && Math.abs(num(x.d.total) - m.tot) < 0.01) : null;
  if (dup && !(await confirmBox(`A bill from ${esc(shop)} no. ${esc(d.docNo)} for ${fmt(m.tot)} is already in the accounts (${fdate(dup.d.date)}). Enter it again?`, 'Enter again'))) return 0;
  const id = newId();
  const bill = { type: 'purchase', date: d.date, number: clean(d.docNo), party: shop, partyTrn: clean((d.read && d.read.trn) || ''), account: led,
    net: m.amt, vat: m.vat, total: m.tot, rate: m.vat ? '5' : '', costCentre: clean(d.vehicle) || 'General', driver: clean(d.driver), items: [], attachments: [],
    description: `Driver expense: ${expLabel(d.expType)}${d.note ? ' · ' + clean(d.note) : ''} (${clean(d.driver)}, ${clean(d.vehicle)})`,
    status: d.pay === 'credit' ? 'unpaid' : 'paid', reviewed: true, drvExpense: r.id, drvPhotos: d.photos || [] };
  if (d.pay === 'own') bill.cashAccount = driverCashLedger(d.driver);
  if (d.pay === 'card') bill.cashAccount = clean(st().driverCardAccount) || 'Company card';
  await saveDoc(id, bill);
  await patch(r, { ...stamp(), entryId: id, ledger: led });
  return 1;
}

/* ---------- RV from the phone: approve into a receipt voucher ----------
   cash → received into "Driver cash - NAME" (the cash is with the driver / supervisor until he hands it over: a Contra into the office cash);
   cheque / transfer → received into Bank (the office can choose another cash or bank ledger). Settle it against invoices in the receipt itself. */
const rvBy = d => clean(d.collector) || clean(d.driver);
const rvInto = d => clean(d.into) || (d.mode === 'cash' ? driverCashLedger(rvBy(d)) : 'Bank');
function editReceipt(r, redraw) {
  const d = r.data, done = d.status === 'approved';
  const m = modal(`<h2 style="margin-top:0">RV · Receipt · ${esc(d.driver)}${done ? ' <span class="badge green">Approved</span>' : ''}</h2>
    <p class="small muted">Entered ${esc(hhmm(d.at))} by ${esc(d.by)} · vehicle ${esc(d.vehicle)} · ${mapLink(d.loc)}${(d.photos || []).map((p, i) => ` · <a href="#" data-mph="${esc(p)}">📷 photo${(d.photos || []).length > 1 ? ' ' + (i + 1) : ''}</a>`).join('')}${done && d.entryId ? ` · <a data-link href="${base()}/receipts/${esc(d.entryId)}">open the receipt voucher</a>` : ''}${d.rejectWhy ? ` · rejected: ${esc(d.rejectWhy)}` : ''}</p>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:8px 12px">
      <label class="f">Date<input type="date" data-e="date" value="${esc(d.date)}"></label>
      <label class="f">Received from (customer)<input data-e="party" value="${esc(d.party)}"></label>
      <label class="f">Amount (AED)<input type="number" step="any" data-e="amount" value="${esc(d.amount ?? '')}"></label>
      <label class="f">Mode<select data-e="mode"><option value="cash" ${d.mode === 'cash' ? 'selected' : ''}>Cash</option><option value="cheque" ${d.mode === 'cheque' ? 'selected' : ''}>Cheque</option><option value="bank" ${d.mode === 'bank' ? 'selected' : ''}>Bank transfer</option></select></label>
      <label class="f">Cheque no.<input data-e="chqNo" value="${esc(d.chqNo || '')}"></label>
      <label class="f">Cheque date<input type="date" data-e="chqDate" value="${esc(d.chqDate || '')}"></label>
      <label class="f">Received into <span class="hint">cash / bank ledger</span><input data-e="into" value="${esc(rvInto(d))}"></label>
      <label class="f">Collected by<input data-e="collector" value="${esc(rvBy(d))}"></label>
      <label class="f" style="grid-column:1/-1">Reference / note<input data-e="note" value="${esc([d.docNo, d.note].filter(Boolean).join(' · '))}"></label></div>
    <p class="small muted">Approve makes a receipt voucher (RV) from <b>${esc(d.party)}</b> into <b>${esc(rvInto(d))}</b>. Then open it to settle it against the customer's invoices.${d.mode === 'cash' ? ` The cash stays in <b>${esc(driverCashLedger(rvBy(d)))}</b> until it is handed over (a Contra into the office cash).` : ''}</p>
    <div class="row" style="gap:8px;justify-content:space-between;margin-top:12px;flex-wrap:wrap">
      <div class="row" style="gap:8px"><button class="btn ghost" id="erj" style="color:#b42318">Reject</button><button class="btn" id="esv">Save changes</button></div>
      <div class="row" style="gap:8px"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="eap">Approve → receipt voucher</button></div></div>`, { wide: true });
  $$('[data-mph]', m.el).forEach(a => a.onclick = async e => { e.preventDefault(); const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(a.dataset.mph, 600); if (error) return toast(errMsg(error), true); window.open(data.signedUrl, '_blank', 'noopener'); });
  if (done) { $$('[data-e]', m.el).forEach(i => { i.disabled = true; }); ['#erj', '#esv', '#eap'].forEach(q => { const b = $(q, m.el); if (b) b.style.display = 'none'; }); }
  const vals = () => { const o = {}; $$('[data-e]', m.el).forEach(i => { o[i.dataset.e] = i.dataset.e === 'amount' ? (i.value === '' ? '' : num(i.value)) : clean(i.value); }); o.edited = true; o.editedBy = S.user.email; o.editedAt = new Date().toISOString(); return o; };
  $('#esv', m.el).onclick = async () => { try { await patch(r, vals()); toast('Saved'); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); } };
  $('#eap', m.el).onclick = async () => { try { await patch(r, vals()); const n = await approveReceipt(r); if (n) { toast('Receipt voucher made'); m.close(); redraw(); } } catch (e) { toast(errMsg(e), true); } };
  $('#erj', m.el).onclick = async () => {
    const why = prompt('Reason for rejecting (the driver does not see it):', '') ?? null; if (why === null) return;
    try { await patch(r, { status: 'rejected', rejectWhy: clean(why), rejectedBy: S.user.email, rejectedAt: new Date().toISOString() }); m.close(); redraw(); } catch (e) { toast(errMsg(e), true); }
  };
}
async function approveReceipt(r) {
  const d = r.data, amt = r2(num(d.amount));
  if (!(amt > 0)) throw new Error('Type the amount first.');
  if (!clean(d.party)) throw new Error('Type the customer.');
  const id = newId(), n = nextNumber('receipt');
  const rv = { type: 'receipt', date: d.date, number: n.number, seq: n.seq, autoNumber: true, party: clean(d.party), net: amt, vat: 0, total: amt, rate: '',
    mode: d.mode === 'cash' ? 'Cash' : d.mode === 'cheque' ? 'Cheque' : 'Bank transfer', cashAccount: rvInto(d), collectedBy: rvBy(d),
    refNo: d.mode === 'cheque' ? clean(d.chqNo) : clean(d.docNo), chequeDate: d.mode === 'cheque' ? (d.chqDate || '') : '', allocations: [], attachments: [],
    description: `Collected by ${rvBy(d)} (vehicle ${clean(d.vehicle)}, driver ${clean(d.driver)})${d.note ? ' · ' + clean(d.note) : ''}`, reviewed: true, drvReceipt: r.id, drvPhotos: d.photos || [] };
  await saveDoc(id, rv);
  await patch(r, { ...stamp(), entryId: id, number: n.number });
  return 1;
}

/* the usual rate: the last trip of the same customer (sale) or supplier (cost) */
const liveTrips = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'trip');
function guessRate(d) {
  const k = keyOf(d.party), pur = d.kind === 'purchase', vv = vehOf(d.vehicle), u = drvUnit(vv);
  // price list valid on that date: the drivers report gallons, so the gallon price (imperial first, then US), whatever the vehicle's usual unit
  const pl = priceOn(d.party, d.date, u, vv.type || '') || priceOn(d.party, d.date, u === 'igallon' ? 'gallon' : 'igallon', vv.type || '');
  if (pl) return pl;
  const t = liveTrips().filter(x => keyOf(pur ? x.d.supplier : x.d.customer) === k && num(pur ? x.d.costRate : x.d.rate)).sort((a, b) => String(b.d.date).localeCompare(String(a.d.date)))[0];
  if (t) return num(pur ? t.d.costRate : t.d.rate);
  if (pur) { const c = ((st().tripCosts || {})[k] || {}).gallon; if (num(c)) return num(c); }
  return 0;
}
const vehOf = no => ((st().fleet || {}).vehicles || []).find(v => v.no === no) || {};
/** drivers report water in gallons: the trip line's unit (a vehicle billed per trip still gets gallons here) */
const drvUnit = v => (['gallon', 'igallon'].includes(v && v.basis) ? v.basis : (st().driverUnit || 'igallon'));

/* purchase side of a trip: amount → VAT (not a cost when VAT registered) → less discount */
const netOf = x => { const g = r2(num(x.buyQty !== '' && x.buyQty != null ? x.buyQty : x.qty) * num(x.costRate)), v = x.buyVat !== '' && x.buyVat != null ? num(x.buyVat) : r2(g * num(x.buyVatPct) / 100); return r2(g + (vatReg() ? 0 : v) - num(x.buyDisc)); };
const supOf = (P, rate) => ({ supplier: P.party, supDo: P.docNo || '', costRate: rate ? String(rate) : '', buyVatPct: num(P.vatPct) ? String(num(P.vatPct)) : '', buyPay: P.pay === 'cash' ? 'cash' : 'credit' });
const custOf = (d, rate, id) => ({ customer: d.party, doNo: d.docNo || '', site: d.site || '', product: d.product || '', qty: num(d.gallons), rate: rate ? String(rate) : '', amount: r2(num(d.gallons) * rate), pay: d.pay === 'cash' ? 'cash' : 'credit', drvDelivery: id });
const baseTrip = (d, v) => ({ type: 'trip', date: d.date, vehicle: d.vehicle, driver: d.driver, basis: drvUnit(v), diesel: '', litres: '', salik: '', other: '', note: d.note || '', fromDriver: true });
const stamp = () => ({ status: 'approved', approvedBy: S.user.email, approvedAt: new Date().toISOString() });

/** approve one report; a report that belongs to a LOAD approves the whole pending load. Returns how many reports were approved. */
async function approve(r, rows = []) {
  const d = r.data;
  if (d.kind === 'expense') return approveExpense(r);
  if (d.kind === 'receipt') return approveReceipt(r);
  const P = d.kind === 'purchase' ? r : (d.loadId ? rows.find(x => x.id === d.loadId) : null);
  if (P && P.data.kind === 'purchase') {
    const Ds = rows.filter(x => x.data.kind !== 'purchase' && x.data.loadId === P.id && x.data.status !== 'rejected');
    if (Ds.length) return approveLoad(P, Ds);
  }
  return approveOne(r);
}

/** a purchase with its deliveries: one trip line per delivery; the purchase (gallons, VAT, discount) is shared by gallons delivered */
async function approveLoad(P, Ds) {
  const p = P.data, prate = num(p.rate) || guessRate(p), m = money({ ...p, rate: prate }), v = vehOf(p.vehicle);
  const todo = Ds.filter(x => x.data.status !== 'approved');
  const D = r2(Ds.reduce((t, x) => t + num(x.data.gallons), 0)) || 1;
  // shares by gallons delivered; the last delivery takes the rounding so the load adds up to the supplier's receipt
  const share = Ds.map(x => num(x.data.gallons) / D), part = (tot, i) => i === Ds.length - 1 ? r2(tot - Ds.slice(0, -1).reduce((t, _, j) => t + r2(tot * share[j]), 0)) : r2(tot * share[i]);
  let n = 0;
  for (const x of todo) {
    const i = Ds.indexOf(x), d = x.data, srate = num(d.rate) || guessRate(d), tripId = newId();
    // purchase already approved earlier (a late delivery of that load): its own gallons at the purchase rate, VAT %, no share of the discount
    const late = p.status === 'approved';
    const sup = late ? { ...supOf(p, prate), buyQty: num(d.gallons), buyVat: '', buyDisc: '', drvPurchase: P.id, loadId: P.id }
      : { ...supOf(p, prate), buyQty: part(num(p.gallons), i), buyVat: m.vat ? String(part(m.vat, i)) : '', buyDisc: num(p.roundOff) ? String(part(num(p.roundOff), i)) : '', drvPurchase: P.id, loadId: P.id };
    await saveDoc(tripId, { ...baseTrip(d, vehOf(d.vehicle) || v), ...custOf(d, srate, x.id), ...sup, cost: netOf(sup) });
    await patch(x, { ...stamp(), tripId, rate: srate || d.rate, loadShare: r2(share[i] * 100) });
    n++;
  }
  if (p.status !== 'approved') { await patch(P, { ...stamp(), tripIds: Ds.map(x => x.data.tripId).filter(Boolean), rate: prate || p.rate, delivered: D }); n++; }
  return n;
}

/** a report without a load (or a purchase with no deliveries yet) */
async function approveOne(r) {
  const d = r.data, pur = d.kind === 'purchase', rate = num(d.rate) || guessRate(d), v = vehOf(d.vehicle);
  let tripId = '';
  if (pur) {
    const sup = { ...supOf(d, rate), buyQty: num(d.gallons), buyVat: d.vat !== '' && d.vat != null ? String(num(d.vat)) : '', buyDisc: num(d.roundOff) ? String(num(d.roundOff)) : '', drvPurchase: r.id };
    tripId = newId();
    await saveDoc(tripId, { ...baseTrip(d, v), customer: '', doNo: '', site: '', qty: num(d.gallons), rate: '', amount: '', pay: 'credit', ...sup, cost: netOf({ ...sup, qty: num(d.gallons) }) });
  } else {
    tripId = newId();
    await saveDoc(tripId, { ...baseTrip(d, v), ...custOf(d, rate, r.id), supplier: '', supDo: '', costRate: '', cost: '' });
  }
  await patch(r, { ...stamp(), tripId, rate: rate || d.rate });
  return 1;
}

/** for the dashboard: how many reports wait */
export async function pendingDriverReports() {
  if (!S.co || !driverReportsOn()) return 0;
  const { count } = await sb.from('docs').select('id', { count: 'exact', head: true }).eq('register_key', S.co.key).eq('path', drvPath()).eq('data->>status', 'pending');
  return count || 0;
}
