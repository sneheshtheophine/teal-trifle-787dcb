// Workshop job cards (vehicle repair garages, e.g. MRS Auto Maintenance): switched on per company with settings.workshop.
// Docs: { type: 'vehicle' } (plate, make, model, owner) and { type: 'jobcard' } (vehicle, customer, stage, bay, parts and
// labour lines, stage history). A job card makes a normal quotation (estimate) or a normal sales invoice through the
// usual forms (prefilled draft), so VAT, numbering and accounting stay the standard ones. No accounting effect itself.
import { S, E, $, $$, esc, fmt, fdate, today, toast, errMsg, st, coName, saveDoc, modal, confirmBox, vatReg } from './core.js';
import { go, base } from './ui.js';

const { num, r2, clean, keyOf } = E;
export const wsOn = () => !!(S.co && st().workshop);
export const STAGES = ['Vehicle In', 'Inspection', 'Awaiting Approval', 'Work in Progress', 'Waiting for Parts', 'Road Testing', 'Washing', 'Ready for Delivery', 'Vehicle Out', 'Awaiting Payment', 'Closed', 'No Action'];
const OPEN = s => !['Closed', 'No Action'].includes(s || 'Vehicle In');
const COLORS = { 'Vehicle In': '#1d4ed8', Inspection: '#7a5af8', 'Awaiting Approval': '#b54708', 'Work in Progress': '#0e9384', 'Waiting for Parts': '#c11574', 'Road Testing': '#2e90fa', Washing: '#9e77ed', 'Ready for Delivery': '#067647', 'Vehicle Out': '#344054', 'Awaiting Payment': '#b42318', Closed: '#667085', 'No Action': '#98a2b3' };
const FUEL = ['', 'Empty', '1/4', '1/2', '3/4', 'Full'];
const live = t => E.liveDocs(S.co.docs).filter(x => x.d.type === t);
const cards = () => live('jobcard').sort((a, b) => String(b.d.number || '').localeCompare(String(a.d.number || ''), undefined, { numeric: true }));
const vehicles = () => live('vehicle').sort((a, b) => clean(a.d.plate).localeCompare(clean(b.d.plate), undefined, { numeric: true }));
const bays = () => (st().workshopBays && st().workshopBays.length ? st().workshopBays : ['Bay 1', 'Bay 2', 'Bay 3']);
const plateOf = v => v ? `${v.d.emirate ? v.d.emirate + ' / ' : ''}${v.d.plate || ''}` : '';
const nid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const nextNo = () => { const n = Math.max(0, ...cards().map(x => +(String(x.d.number || '').match(/(\d+)$/) || [0, 0])[1])); return `JC-${String(n + 1).padStart(5, '0')}`; };
const badge = s => `<span class="badge" style="background:${COLORS[s] || '#667085'}1a;color:${COLORS[s] || '#667085'};border:1px solid ${COLORS[s] || '#667085'}55">${esc(s || 'Vehicle In')}</span>`;
const invoicesOf = id => E.liveDocs(S.co.docs).filter(x => x.d.jobCard === id && (x.d.type === 'sales' || x.d.type === 'quotation'));
const tabs = (cur) => `<div class="row noprint" style="gap:6px;flex-wrap:wrap;margin:6px 0 12px">${[['', 'Dashboard'], ['list', 'Job cards'], ['vehicles', 'Vehicles']].map(([k, l]) => `<a class="btn ${cur === k ? 'primary' : ''}" data-link href="${base()}/workshop${k ? '?tab=' + k : ''}">${l}</a>`).join('')}<a class="btn" data-link href="${base()}/workshop/new">+ New job card</a></div>`;

export function renderWorkshop(main, query, id) {
  if (!wsOn()) { main.innerHTML = '<div class="note">Workshop job cards are not switched on for this company.</div>'; return; }
  document.title = `Workshop | ${coName()} | Basix`;
  if (id) return jobForm(main, id === 'new' ? null : id, query);
  const tab = query.get('tab') || '';
  if (tab === 'vehicles') return vehicleList(main, query);
  if (tab === 'list') return jobList(main, query);
  return dashboard(main);
}

function dashboard(main) {
  const all = cards(), open = all.filter(x => OPEN(x.d.stage)), t = today();
  const cnt = s => all.filter(x => (x.d.stage || 'Vehicle In') === s).length;
  const tile = (l, n, col, href) => `<a data-link href="${href}" class="fig" style="text-decoration:none;color:inherit;border-left:4px solid ${col};border-radius:0"><div class="v">${n}</div><div class="l">${esc(l)}</div></a>`;
  const L = s => `${base()}/workshop?tab=list&stage=${encodeURIComponent(s)}`;
  const bayUse = Object.fromEntries(bays().map(b => [b, open.find(x => x.d.bay === b)]));
  const row = x => { const v = vehicles().find(y => y.id === x.d.vehicleId); return `<tr class="click" data-href="${base()}/workshop/${x.id}"><td><b>${esc(x.d.number)}</b></td><td>${esc(x.d.plate || plateOf(v))}</td><td>${esc(x.d.customer || '')}</td><td class="small">${esc(x.d.advisor || '')}</td><td class="small">${esc(x.d.technician || '')}</td><td class="nowrap">${x.d.promise ? fdate(x.d.promise) : ''}</td><td>${badge(x.d.stage)}${x.d.urgent ? ' <span class="badge red">Urgent</span>' : ''}</td></tr>`; };
  const head = '<thead><tr><th>Job card</th><th>Vehicle</th><th>Customer</th><th>Advisor</th><th>Technician</th><th>Promise date</th><th>Status</th></tr></thead>';
  const todays = all.filter(x => (x.d.date || '').slice(0, 10) === t), late = open.filter(x => x.d.promise && x.d.promise < t);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Workshop</h1><p>${esc(coName())} · ${open.length} open job cards · ${vehicles().length} vehicles</p></div></div>${tabs('')}
    <div class="figs">${tile('Open job cards', open.length, '#1d4ed8', `${base()}/workshop?tab=list&stage=open`)}${tile('Urgent', open.filter(x => x.d.urgent).length, '#b42318', `${base()}/workshop?tab=list&stage=urgent`)}${STAGES.map(s => tile(s, cnt(s), COLORS[s], L(s))).join('')}</div>
    <div class="panel" style="padding:12px 14px;margin-top:12px"><h3 style="margin:0 0 8px">Bay occupancy</h3><div class="row" style="gap:10px;flex-wrap:wrap">${bays().map(b => { const x = bayUse[b]; return `<${x ? `a data-link href="${base()}/workshop/${x.id}"` : 'div'} style="min-width:120px;padding:10px;border-radius:8px;text-align:center;text-decoration:none;background:${x ? '#fef3f2' : '#ecfdf3'};color:${x ? '#b42318' : '#067647'};border:1px solid ${x ? '#fecdca' : '#abefc6'}"><b>${esc(b)}</b><div class="small">${x ? esc(x.d.plate || '') + ' · ' + esc(x.d.number) : 'Free'}</div></${x ? 'a' : 'div'}>`; }).join('')}</div></div>
    <div class="panel" style="padding:12px 14px;margin-top:12px"><h3 style="margin:0 0 8px">Today's job cards</h3><div class="tablewrap"><table>${head}<tbody>${todays.map(row).join('') || '<tr><td colspan="7" class="muted">No job cards today.</td></tr>'}</tbody></table></div></div>
    <div class="panel" style="padding:12px 14px;margin-top:12px"><h3 style="margin:0 0 8px">Overdue (past promise date)</h3><div class="tablewrap"><table>${head}<tbody>${late.map(row).join('') || '<tr><td colspan="7" class="muted">Nothing overdue.</td></tr>'}</tbody></table></div></div>`;
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
}

function jobList(main, query) {
  const sf = query.get('stage') || '', q0 = query.get('q') || '';
  let L = cards();
  if (sf === 'open') L = L.filter(x => OPEN(x.d.stage)); else if (sf === 'urgent') L = L.filter(x => x.d.urgent && OPEN(x.d.stage)); else if (sf) L = L.filter(x => (x.d.stage || 'Vehicle In') === sf);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Job cards</h1><p>${L.length} shown</p></div></div>${tabs('list')}
    <div class="row noprint" style="gap:8px;margin-bottom:8px;flex-wrap:wrap"><select id="jsf" style="max-width:220px"><option value="">All statuses</option><option value="open" ${sf === 'open' ? 'selected' : ''}>Open</option><option value="urgent" ${sf === 'urgent' ? 'selected' : ''}>Urgent</option>${STAGES.map(s => `<option ${s === sf ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select><input id="jq" placeholder="Search number, plate, customer" value="${esc(q0)}" style="max-width:300px"></div>
    <div class="tablewrap"><table><thead><tr><th>Job card</th><th>Date</th><th>Vehicle</th><th>Customer</th><th>Repair</th><th>Bay</th><th class="n">Estimate</th><th>Status</th><th>Invoice</th></tr></thead><tbody>
    ${L.map(x => { const inv = invoicesOf(x.id).filter(i => i.d.type === 'sales'); return `<tr class="click" data-href="${base()}/workshop/${x.id}" data-n="${esc(`${x.d.number} ${x.d.plate} ${x.d.customer} ${x.d.phone || ''}`.toLowerCase())}"><td><b>${esc(x.d.number)}</b></td><td class="nowrap">${fdate((x.d.date || '').slice(0, 10))}</td><td>${esc(x.d.plate || '')} <span class="small muted">${esc([x.d.make, x.d.model].filter(Boolean).join(' '))}</span></td><td>${esc(x.d.customer || '')}</td><td class="small">${esc(x.d.repairCategory || '')}</td><td class="small">${esc(x.d.bay || '')}</td><td class="n">${fmt(num(x.d.total))}</td><td>${badge(x.d.stage)}${x.d.urgent ? ' <span class="badge red">Urgent</span>' : ''}</td><td class="small">${inv.map(i => esc(i.d.number)).join(', ')}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">No job cards.</td></tr>'}</tbody></table></div>`;
  $('#jsf', main).onchange = e => go(`${base()}/workshop?tab=list${e.target.value ? '&stage=' + encodeURIComponent(e.target.value) : ''}`, true);
  $('#jq', main).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tbody tr[data-n]', main).forEach(tr => { tr.style.display = !q || tr.dataset.n.includes(q) ? '' : 'none'; }); };
  if (q0) $('#jq', main).oninput({ target: $('#jq', main) });
  $$('tr[data-href]', main).forEach(tr => tr.onclick = () => go(tr.dataset.href));
}

function vehicleList(main, query) {
  const V = vehicles(), q0 = query.get('q') || '';
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Vehicles</h1><p>${V.length} vehicles</p></div><div class="row noprint"><button class="btn primary" id="vadd">+ Add vehicle</button></div></div>${tabs('vehicles')}
    <input id="vq" class="noprint" placeholder="Search plate, owner, make, VIN" value="${esc(q0)}" style="max-width:320px;margin-bottom:8px">
    <div class="tablewrap"><table><thead><tr><th>Plate</th><th>Make / model</th><th>Year</th><th>Colour</th><th>Owner</th><th>Phone</th><th>VIN</th><th class="n">Job cards</th></tr></thead><tbody>
    ${V.slice(0, 3000).map(v => `<tr class="click" data-v="${esc(v.id)}" data-n="${esc(`${plateOf(v)} ${v.d.owner || ''} ${v.d.make || ''} ${v.d.model || ''} ${v.d.vin || ''} ${v.d.phone || ''}`.toLowerCase())}"><td><b>${esc(plateOf(v))}</b></td><td>${esc([v.d.make, v.d.model].filter(Boolean).join(' '))}</td><td>${esc(v.d.year || '')}</td><td>${esc(v.d.color || '')}</td><td>${esc(v.d.owner || '')}</td><td class="small">${esc(v.d.phone || '')}</td><td class="small">${esc(v.d.vin || '')}</td><td class="n">${cards().filter(x => x.d.vehicleId === v.id).length || ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No vehicles yet.</td></tr>'}</tbody></table></div>`;
  $('#vq', main).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tbody tr[data-n]', main).forEach(tr => { tr.style.display = !q || tr.dataset.n.includes(q) ? '' : 'none'; }); };
  if (q0) $('#vq', main).oninput({ target: $('#vq', main) });
  $('#vadd', main).onclick = () => vehicleDialog(null, () => vehicleList(main, query));
  $$('tr[data-v]', main).forEach(tr => tr.onclick = () => vehicleDialog(S.co.byId.get(tr.dataset.v), () => vehicleList(main, query)));
}

function vehicleDialog(x, done, prefill = {}) {
  const d = x ? { ...x.d } : { type: 'vehicle', emirate: 'DXB', plate: '', make: '', model: '', year: '', color: '', vin: '', owner: '', phone: '', odometer: '', ...prefill };
  const hist = x ? cards().filter(j => j.d.vehicleId === x.id) : [];
  const f = (k, l, extra = '') => `<label class="f">${l}<input data-k="${k}" value="${esc(d[k] ?? '')}" ${extra}></label>`;
  const m = modal(`<h2>${x ? 'Vehicle ' + esc(plateOf(x)) : 'Add vehicle'}</h2>
    <div class="grid">${f('emirate', 'Emirate code (DXB, SHJ, AUH…)', 'maxlength="6"')}${f('plate', 'Plate number')}${f('make', 'Make')}${f('model', 'Model')}${f('year', 'Year', 'inputmode="numeric" maxlength="4"')}${f('color', 'Colour')}${f('vin', 'VIN / chassis')}${f('owner', 'Owner (customer)', 'list="ws-cust"')}${f('phone', 'Phone')}${f('odometer', 'Last odometer (km)', 'inputmode="numeric"')}</div>
    <datalist id="ws-cust">${live('party').filter(p => p.d.side !== 'supplier').slice(0, 4000).map(p => `<option value="${esc(p.d.name)}">`).join('')}</datalist>
    ${hist.length ? `<h3>Job cards</h3><ul class="small">${hist.map(j => `<li><a data-link href="${base()}/workshop/${j.id}">${esc(j.d.number)}</a> · ${fdate((j.d.date || '').slice(0, 10))} · ${esc(j.d.stage || '')}</li>`).join('')}</ul>` : ''}
    <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" id="vsave">Save</button>${x ? `<a class="btn" data-link href="${base()}/workshop/new?vehicle=${x.id}">New job card for this vehicle</a>` : ''}<button class="btn" data-close>Cancel</button></div>`, { wide: true });
  m.el.addEventListener('click', e => { if (e.target.closest('a[data-link]')) m.close(); });
  $('#vsave', m.el).onclick = async () => {
    $$('[data-k]', m.el).forEach(i => { d[i.dataset.k] = i.value.trim(); }); d.emirate = d.emirate.toUpperCase(); d.plate = d.plate.toUpperCase();
    if (!d.plate) return toast('Enter the plate number', true);
    const dup = vehicles().find(v => v.id !== (x && x.id) && keyOf(v.d.plate) === keyOf(d.plate) && keyOf(v.d.emirate) === keyOf(d.emirate));
    if (dup) return toast(`${plateOf(dup)} is already saved`, true);
    try { const id = x ? x.id : nid('vh_'); await saveDoc(id, d, x ? x.version : null); toast('Vehicle saved'); m.close(); done && done(id); } catch (e) { toast(errMsg(e), true); }
  };
}

function jobForm(main, id, query) {
  const x = id ? S.co.byId.get(id) : null;
  if (id && !x) { main.innerHTML = '<div class="note">This job card was not found.</div>'; return; }
  const pv = query.get('vehicle') ? S.co.byId.get(query.get('vehicle')) : null;
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'jobcard', number: nextNo(), date: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16), stage: 'Vehicle In', payType: 'Paid', lines: [], stageLog: [] };
  if (!x && pv) Object.assign(d, { vehicleId: pv.id, plate: plateOf(pv), make: pv.d.make || '', model: pv.d.model || '', customer: pv.d.owner || '', phone: pv.d.phone || '' });
  const V = vehicles(), items = E.itemsOf(S.co.docs).filter(i => i.d.kind !== 'packing');
  const vat = vatReg() ? 5 : 0;
  const totals = () => { const net = r2(d.lines.reduce((s, l) => s + r2(num(l.qty) * num(l.rate)), 0)); const tax = r2(net * vat / 100); return { net, tax, total: r2(net + tax) }; };
  const inv = x ? invoicesOf(x.id) : [];
  const sel = (k, opts, lab) => `<label class="f">${lab}<select data-k="${k}">${opts.map(o => `<option ${String(d[k] || '') === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
  const inp = (k, lab, extra = '') => `<label class="f">${lab}<input data-k="${k}" value="${esc(d[k] ?? '')}" ${extra}></label>`;
  const lineRow = (l, i) => `<tr data-i="${i}"><td><select data-l="kind"><option ${l.kind !== 'Labour' ? 'selected' : ''}>Part</option><option ${l.kind === 'Labour' ? 'selected' : ''}>Labour</option></select></td><td><input data-l="description" list="ws-items" value="${esc(l.description || '')}" style="min-width:240px"></td><td><input data-l="qty" inputmode="decimal" value="${esc(l.qty ?? 1)}" style="width:70px"></td><td><input data-l="rate" inputmode="decimal" value="${esc(l.rate ?? '')}" style="width:100px"></td><td class="n">${fmt(r2(num(l.qty) * num(l.rate)))}</td><td><button class="btn" data-del="${i}" title="Remove line">✕</button></td></tr>`;
  const draw = () => {
    const T = totals();
    main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? 'Job card ' + esc(d.number) : 'New job card'}</h1><p>${badge(d.stage)}${d.urgent ? ' <span class="badge red">Urgent</span>' : ''} ${inv.map(i => `<a data-link href="${base()}/${E.TYPES[i.d.type].page}/${i.id}" class="small">${i.d.type === 'sales' ? 'Invoice' : 'Quotation'} ${esc(i.d.number)}</a>`).join(' · ')}</p></div>
      <div class="row noprint" style="gap:6px;flex-wrap:wrap"><button class="btn primary" id="jsave">Save</button>${x ? '<button class="btn" id="jquo">Make quotation</button><button class="btn" id="jinv">Make invoice</button><button class="btn" onclick="window.print()">Print job card</button><button class="btn" id="jdel">Delete</button>' : ''}<a class="btn" data-link href="${base()}/workshop?tab=list">Back</a></div></div>
      <div class="panel" style="padding:12px 14px">
        <div class="grid">${inp('number', 'Job card no.')}${inp('date', 'Date and time in', 'type="datetime-local"')}
          <label class="f">Vehicle (plate)<input data-k="plate" list="ws-plates" value="${esc(d.plate || '')}" placeholder="DXB / 12345"></label>
          ${inp('make', 'Make')}${inp('model', 'Model')}${inp('customer', 'Customer', 'list="ws-cust"')}${inp('phone', 'Phone')}
          ${inp('odometer', 'Odometer (km)', 'inputmode="numeric"')}${sel('fuel', FUEL, 'Fuel level')}${inp('repairCategory', 'Repair category', 'list="ws-cat"')}${sel('payType', ['Paid', 'Free', 'Warranty'], 'Payment type')}
          ${inp('advisor', 'Service advisor')}${inp('technician', 'Technician')}${sel('bay', ['', ...bays()], 'Bay')}${inp('promise', 'Promise date', 'type="date"')}${sel('stage', STAGES, 'Status')}
          <label class="f">Insurance claim<select data-k="insurance"><option value="">No</option><option value="yes" ${d.insurance ? 'selected' : ''}>Yes</option></select></label>${d.insurance ? inp('insurer', 'Insurance company') + inp('claimNo', 'Claim no.') : ''}
        </div>
        <label class="check" style="margin-top:6px"><input type="checkbox" data-k="urgent" ${d.urgent ? 'checked' : ''}> Urgent</label>
        <div class="grid" style="margin-top:8px"><label class="f full">Customer complaint / work requested<textarea data-k="complaint" rows="3">${esc(d.complaint || '')}</textarea></label><label class="f full">Inspection notes (damage, items in vehicle)<textarea data-k="inspection" rows="3">${esc(d.inspection || '')}</textarea></label></div>
      </div>
      <div class="panel" style="padding:12px 14px;margin-top:10px"><h3 style="margin:0 0 8px">Parts and labour</h3>
        <div class="tablewrap"><table><thead><tr><th>Type</th><th>Description</th><th>Qty</th><th>Rate</th><th class="n">Amount</th><th></th></tr></thead><tbody>${d.lines.map(lineRow).join('')}</tbody></table></div>
        <button class="btn noprint" id="jadd" style="margin-top:6px">+ Add line</button>
        <div style="margin-left:auto;width:260px;margin-top:8px"><div class="row" style="justify-content:space-between"><span>Total excluding VAT</span><b>${fmt(T.net)}</b></div>${vat ? `<div class="row" style="justify-content:space-between"><span>VAT ${vat}%</span><span>${fmt(T.tax)}</span></div>` : ''}<div class="row" style="justify-content:space-between;border-top:1px solid #ccc;padding-top:4px"><b>Estimate total</b><b>${fmt(T.total)}</b></div></div>
      </div>
      ${(d.stageLog || []).length ? `<div class="panel" style="padding:12px 14px;margin-top:10px"><h3 style="margin:0 0 8px">Status history</h3><ul class="small">${d.stageLog.map(s => `<li>${esc(s.at.replace('T', ' ').slice(0, 16))} · ${esc(s.stage)} · ${esc(s.by || '')}</li>`).join('')}</ul></div>` : ''}
      <datalist id="ws-plates">${V.slice(0, 5000).map(v => `<option value="${esc(plateOf(v))}">${esc([v.d.make, v.d.model, v.d.owner].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>
      <datalist id="ws-cust">${live('party').filter(p => p.d.side !== 'supplier').slice(0, 4000).map(p => `<option value="${esc(p.d.name)}">`).join('')}</datalist>
      <datalist id="ws-items">${items.slice(0, 10000).map(i => `<option value="${esc(i.d.name)}">`).join('')}</datalist>
      <datalist id="ws-cat">${[...new Set(cards().map(c => clean(c.d.repairCategory)).filter(Boolean)), 'General service', 'Engine', 'Gearbox', 'Brakes', 'Suspension', 'AC', 'Electrical', 'Body and paint', 'Tyres', 'Diagnosis'].filter((v, i, a) => a.indexOf(v) === i).map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
    bind();
  };
  const read = () => {
    $$('[data-k]', main).forEach(i => { const k = i.dataset.k; d[k] = i.type === 'checkbox' ? i.checked : i.value; });
    d.insurance = d.insurance === 'yes' || d.insurance === true;
    $$('tr[data-i]', main).forEach(tr => { const l = d.lines[+tr.dataset.i]; $$('[data-l]', tr).forEach(i => { l[i.dataset.l] = i.value; }); });
  };
  const bind = () => {
    $('[data-k="plate"]', main).onchange = e => { const v = V.find(y => keyOf(plateOf(y)) === keyOf(e.target.value) || keyOf(y.d.plate) === keyOf(e.target.value)); if (!v) return; read(); Object.assign(d, { vehicleId: v.id, plate: plateOf(v), make: d.make || v.d.make || '', model: d.model || v.d.model || '', customer: d.customer || v.d.owner || '', phone: d.phone || v.d.phone || '' }); draw(); };
    $('[data-k="insurance"]', main).onchange = () => { read(); draw(); };
    $$('[data-l="description"]', main).forEach(i => i.onchange = () => { read(); const tr = i.closest('tr'), l = d.lines[+tr.dataset.i], it = items.find(t => keyOf(t.d.name) === keyOf(i.value)); if (it && !num(l.rate)) l.rate = num(it.d.saleRate) || ''; draw(); });
    $$('[data-l="qty"],[data-l="rate"],[data-l="kind"]', main).forEach(i => i.onchange = () => { read(); draw(); });
    $('#jadd', main).onclick = () => { read(); d.lines.push({ kind: 'Part', description: '', qty: 1, rate: '' }); draw(); };
    $$('[data-del]', main).forEach(b => b.onclick = () => { read(); d.lines.splice(+b.dataset.del, 1); draw(); });
    $('#jsave', main).onclick = () => save(false);
    const q = $('#jquo', main); if (q) q.onclick = () => makeDoc('quotation');
    const iv = $('#jinv', main); if (iv) iv.onclick = () => makeDoc('sales');
    const dl = $('#jdel', main); if (dl) dl.onclick = async () => { if (!(await confirmBox(`Delete job card ${esc(d.number)}?`, 'Delete', true))) return; try { await saveDoc(x.id, { ...x.d, deleted: true }, x.version); toast('Deleted'); go(`${base()}/workshop?tab=list`); } catch (e) { toast(errMsg(e), true); } };
  };
  const save = async (quiet) => {
    read();
    if (!clean(d.plate)) { toast('Enter the vehicle plate', true); return null; }
    if (!clean(d.customer)) { toast('Enter the customer', true); return null; }
    d.lines = d.lines.filter(l => clean(l.description));
    Object.assign(d, totals());
    const prev = x ? x.d.stage : null;
    if (!x || prev !== d.stage) d.stageLog = [...(d.stageLog || []), { stage: d.stage, at: new Date().toISOString(), by: S.user && S.user.email }];
    // keep the vehicle list in step: a new plate becomes a vehicle, and the vehicle remembers its owner and odometer
    let v = V.find(y => y.id === d.vehicleId) || V.find(y => keyOf(plateOf(y)) === keyOf(d.plate));
    try {
      const m = String(d.plate).toUpperCase().match(/^\s*([A-Z]{2,4})\s*\/\s*(.+)$/);
      const vd = { type: 'vehicle', emirate: m ? m[1] : (v ? v.d.emirate : ''), plate: m ? m[2].trim() : clean(d.plate).toUpperCase(), make: d.make, model: d.model, owner: d.customer, phone: d.phone, odometer: d.odometer || (v && v.d.odometer) || '' };
      if (!v) { const vid = nid('vh_'); await saveDoc(vid, vd, null); d.vehicleId = vid; }
      else { d.vehicleId = v.id; if (vd.owner !== v.d.owner || vd.odometer !== v.d.odometer || vd.phone !== v.d.phone) await saveDoc(v.id, { ...v.d, owner: vd.owner || v.d.owner, phone: vd.phone || v.d.phone, odometer: vd.odometer || v.d.odometer, make: vd.make || v.d.make, model: vd.model || v.d.model }, v.version); }
      const jid = x ? x.id : nid('jc_');
      await saveDoc(jid, d, x ? x.version : null);
      if (!quiet) toast(`Job card ${d.number} saved`);
      if (!x) { go(`${base()}/workshop/${jid}`, true); return jid; }
      return jid;
    } catch (e) { toast(errMsg(e), true); return null; }
  };
  const makeDoc = async type => {
    const jid = await save(true); if (!jid) return;
    if (!d.lines.length) return toast('Add parts or labour lines first', true);
    const desc = `Job card ${d.number} · ${d.plate}${d.make || d.model ? ' · ' + [d.make, d.model].filter(Boolean).join(' ') : ''}${d.odometer ? ' · ' + d.odometer + ' km' : ''}`;
    sessionStorage.setItem('ezb-chat-draft', JSON.stringify({ type, key: S.co.key, post: false, d: { party: d.customer, description: desc, jobCard: jid, items: d.lines.map(l => ({ description: clean(l.description), details: l.kind === 'Labour' ? 'Labour' : '', qty: num(l.qty) || 1, unit: l.kind === 'Labour' ? 'Job' : 'Pcs', rate: num(l.rate), amount: r2((num(l.qty) || 1) * num(l.rate)) })) } }));
    go(`${base()}/${E.TYPES[type].page}/new?draft=1`);
  };
  draw();
}
