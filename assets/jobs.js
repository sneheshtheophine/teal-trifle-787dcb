// Projects (for companies like Burj Lewa Steel Works): Enquiry → Estimation (internal costing) → Quotation → LPO → Tax invoice.
// Switched on per company in Master access ("Projects"), off for everyone else. An estimation is a docs row
// { type: 'estimate' } (no accounting effect). Its selling lines become a normal quotation; after the LPO, the quotation
// becomes a normal sales invoice (all at once, or in stages by percentage), each linked back to the estimation.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, st, vatReg, coName, saveDoc, nextNumber, uploadAttachment, openAttachment, modal } from './core.js';
import { go, base } from './ui.js';
import { partyFill, dueFrom, partyOf } from './parties.js';
import { makePdf, pdfName } from './voucherpdf.js';
import { createJobOrder } from './joborders.js';
import { formHireEst, isHireEst } from './manpower.js';

const { num, r2, clean, keyOf } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const STAGES = ['Enquiry', 'Estimated', 'Quoted', 'Job order', 'LPO received', 'Part invoiced', 'Invoiced', 'Lost'];
const tagCls = s => s === 'Invoiced' ? 'green' : s === 'Lost' ? 'red' : s === 'LPO received' || s === 'Part invoiced' ? 'amber' : '';
const ests = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'estimate');
const custs = () => E.liveDocs(S.co.docs).filter(x => x.d.type === 'party' && x.d.side === 'customer').map(x => x.d.name).sort();
const nextEst = () => { let n = 0; for (const x of ests()) { const m = /^EST-(\d+)$/.exec(x.d.number || ''); if (m) n = Math.max(n, +m[1]); } return `EST-${String(n + 1).padStart(4, '0')}`; };
const byId = id => id && S.co.byId.get(id);

/** costing of one line: cost per unit = material + labour + other; selling rate = cost × (1 + margin%), unless typed */
function calcLine(l, overhead) {
  const unitCost = r2(num(l.material) + num(l.labour) + num(l.other));
  const withOh = r2(unitCost * (1 + num(overhead) / 100));
  const rate = l.rateFixed ? r2(num(l.rate)) : r2(withOh * (1 + num(l.margin) / 100));
  return { ...l, unitCost, withOh, rate, cost: r2(withOh * num(l.qty)), amount: r2(rate * num(l.qty)) };
}
function totals(d) {
  const lines = (d.lines || []).map(l => calcLine(l, d.overhead));
  const cost = r2(lines.reduce((s, l) => s + l.cost, 0)), sell = r2(lines.reduce((s, l) => s + l.amount, 0));
  const disc = r2(num(d.discount)), net = r2(sell - disc), vat = vatReg() ? r2(net * 0.05) : 0;
  return { lines, cost, sell, disc, net, vat, total: r2(net + vat), profit: r2(net - cost), pct: net ? r2((net - cost) / net * 100) : 0 };
}

export function renderEstimates(main, query) {
  const id = query.get('id');
  // manpower companies (settings mpLpoDefault, the ARMS companies): a new estimation is a manpower costing unless ?kind=std
  if (id === 'new') return query.get('kind') === 'manpower' || (st().mpLpoDefault && query.get('kind') !== 'std') ? formHireEst(main, null) : form(main, null);
  if (id) { const x = byId(id); if (x && isHireEst(x.d)) return formHireEst(main, x); if (x && x.d.type === 'estimate') return view(main, x); }
  const f = query.get('stage') || '', L = ests().filter(x => !f || (x.d.status || 'Estimated') === f).sort((a, b) => String(b.d.date).localeCompare(String(a.d.date)) || String(b.d.number).localeCompare(String(a.d.number)));
  const cnt = s => ests().filter(x => (x.d.status || 'Estimated') === s).length;
  const open = ests().filter(x => !['Invoiced', 'Lost'].includes(x.d.status || 'Estimated'));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Estimations</h1><p>${esc(coName())} · enquiry → estimation → quotation → LPO → tax invoice</p></div>
    <div class="row">${st().mpLpoDefault ? `<a class="btn primary" data-link href="${base()}/estimates?id=new&kind=manpower">+ Manpower estimation</a><a class="btn" data-link href="${base()}/estimates?id=new&kind=std">+ Standard estimation</a>` : `<a class="btn primary" data-link href="${base()}/estimates?id=new">+ New estimation</a>`}</div></div>
    <div class="figs"><div class="fig"><div class="v">${open.length}</div><div class="l">Open jobs</div></div><div class="fig"><div class="v">${fmt(r2(open.reduce((s, x) => s + totals(x.d).net, 0)))}</div><div class="l">Open value (before VAT)</div></div>
      <div class="fig"><div class="v">${cnt('Quoted')}</div><div class="l">Waiting for LPO</div></div><div class="fig"><div class="v">${cnt('LPO received') + cnt('Part invoiced')}</div><div class="l">To invoice</div></div></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0"><a class="btn sm ${f ? '' : 'primary'}" data-link href="${base()}/estimates">All (${ests().length})</a>${STAGES.map(s => `<a class="btn sm ${f === s ? 'primary' : ''}" data-link href="${base()}/estimates?stage=${encodeURIComponent(s)}">${s} (${cnt(s)})</a>`).join('')}</div>
    <div class="tablewrap"><table><thead><tr><th>Estimation</th><th>Date</th><th>Customer</th><th>Project / hotel</th><th class="n">Cost</th><th class="n">Selling (before VAT)</th><th>Stage</th><th>Quotation</th><th>Job order / LPO</th><th>Invoices</th></tr></thead><tbody>
    ${L.map(x => { const d = x.d, t = isHireEst(d) ? { cost: num(d.costMonth), net: num(d.net) } : totals(d), q = byId(d.quotationId), inv = (d.invoices || []).map(i => byId(i.id)).filter(Boolean);
      return `<tr class="click" data-go="${base()}/estimates?id=${x.id}"><td><b>${esc(d.number)}</b>${isHireEst(d) ? ' <span class="badge blue">Manpower</span>' : ''}</td><td class="nowrap">${dmy(d.date)}</td><td>${esc(d.party || '')}</td><td class="small">${esc(d.project || '')}</td>
        <td class="n">${fmt(t.cost)}</td><td class="n">${fmt(t.net)}</td><td><span class="badge ${tagCls(d.status)}">${esc(d.status || 'Estimated')}</span></td>
        <td class="small">${q ? esc(q.d.number) : ''}</td><td class="small">${d.joNo ? esc(d.joNo) + '<br>' : ''}${d.lpo ? esc(d.lpo.no) : ''}</td><td class="small">${inv.map(i => esc(i.d.number)).join(', ')}</td></tr>`; }).join('') || '<tr><td colspan="11" class="muted">No estimations yet. Press + New estimation when an enquiry comes in.</td></tr>'}
    </tbody></table></div>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
}

/* ------------------------------ new / edit estimation ------------------------------ */
function form(main, x) {
  const d = x ? JSON.parse(JSON.stringify(x.d)) : { type: 'estimate', number: nextEst(), date: today(), status: 'Estimated', overhead: 10, discount: '', lines: [{ description: '', qty: 1, unit: 'nos', material: '', labour: '', other: '', margin: 20 }] };
  const row = (l, i) => `<tr data-i="${i}"><td><input data-l="description" value="${esc(l.description || '')}" placeholder="e.g. SS 304 wardrobe frame, room 1201" style="min-width:220px"></td>
    <td><input data-l="qty" type="number" step="any" value="${esc(l.qty ?? '')}" style="width:70px"></td><td><input data-l="unit" value="${esc(l.unit || '')}" style="width:60px"></td>
    <td><input data-l="material" type="number" step="any" value="${esc(l.material ?? '')}" style="width:90px"></td><td><input data-l="labour" type="number" step="any" value="${esc(l.labour ?? '')}" style="width:90px"></td><td><input data-l="other" type="number" step="any" value="${esc(l.other ?? '')}" style="width:80px"></td>
    <td class="n" data-c="unitCost"></td><td><input data-l="margin" type="number" step="any" value="${esc(l.margin ?? '')}" style="width:60px"></td>
    <td><input data-l="rate" type="number" step="any" value="${l.rateFixed ? esc(l.rate) : ''}" placeholder="auto" style="width:90px" title="Leave empty to use cost + margin"></td><td class="n" data-c="amount"></td><td><button type="button" class="btn sm" data-del aria-label="Remove line">✕</button></td></tr>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${x ? 'Edit' : 'New'} estimation ${esc(d.number)}</h1><p>Internal costing. The customer sees only the quotation.</p></div>
    <div class="row"><a class="btn ghost" data-link href="${base()}/estimates${x ? '?id=' + x.id : ''}">Cancel</a></div></div>
    <form id="esf" novalidate class="panel" style="padding:14px"><div class="grid">
      <label class="f wide">Customer <span class="req" style="color:var(--red,#b42318)">*</span><input id="e_party" list="e_cust" value="${esc(d.party || '')}" autocomplete="off"></label>
      <label class="f wide">Project / hotel<input id="e_project" value="${esc(d.project || '')}" maxlength="150" placeholder="e.g. Hotel name, tower, floors"></label>
      <label class="f">Estimation date<input id="e_date" type="date" value="${esc(d.date)}"></label>
      <label class="f">Enquiry date<input id="e_enqd" type="date" value="${esc(d.enquiryDate || '')}"></label>
      <label class="f">Enquiry ref.<input id="e_enq" value="${esc(d.enquiryRef || '')}" maxlength="60"></label>
      <label class="f">Site / rooms<input id="e_site" value="${esc(d.site || '')}" maxlength="150" placeholder="e.g. Rooms 1201–1224"></label>
      <label class="f full">Scope of work<textarea id="e_scope" rows="2" maxlength="1500">${esc(d.scope || '')}</textarea></label></div>
    <h3>Costing (per unit, AED)</h3>
    <div class="tablewrap"><table><thead><tr><th>Item / work</th><th>Qty</th><th>Unit</th><th>Material</th><th>Labour</th><th>Other</th><th class="n">Cost / unit</th><th>Margin %</th><th>Selling rate</th><th class="n">Amount</th><th></th></tr></thead><tbody id="e_lines">${d.lines.map(row).join('')}</tbody></table></div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0"><button type="button" class="btn sm" id="e_add">+ Add line</button>
      <label class="f">Overheads % (on cost)<input id="e_oh" type="number" step="any" value="${esc(d.overhead ?? 0)}" style="width:90px"></label>
      <label class="f">Discount (AED)<input id="e_disc" type="number" step="any" value="${esc(d.discount ?? '')}" style="width:110px"></label></div>
    <div class="figs" id="e_tot"></div>
    <label class="f full">Internal notes<textarea id="e_notes" rows="2" maxlength="1500">${esc(d.notes || '')}</textarea></label>
    <datalist id="e_cust">${custs().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" type="submit">Save estimation</button></div></form>`;
  const tb = $('#e_lines', main);
  const read = () => {
    const lines = $$('tr[data-i]', tb).map(tr => { const g = k => $(`[data-l="${k}"]`, tr).value; const rateTyped = String(g('rate')).trim() !== '';
      return { description: clean(g('description')), qty: num(g('qty')), unit: clean(g('unit')), material: num(g('material')), labour: num(g('labour')), other: num(g('other')), margin: num(g('margin')), rate: rateTyped ? num(g('rate')) : 0, rateFixed: rateTyped }; });
    return { ...d, party: clean($('#e_party', main).value), project: clean($('#e_project', main).value), date: $('#e_date', main).value || today(), enquiryDate: $('#e_enqd', main).value, enquiryRef: clean($('#e_enq', main).value),
      site: clean($('#e_site', main).value), scope: String($('#e_scope', main).value || '').trim(), overhead: num($('#e_oh', main).value), discount: $('#e_disc', main).value === '' ? '' : num($('#e_disc', main).value), notes: String($('#e_notes', main).value || '').trim(), lines };
  };
  const paint = () => {
    const nd = read(), t = totals(nd);
    $$('tr[data-i]', tb).forEach((tr, i) => { const l = t.lines[i]; $('[data-c="unitCost"]', tr).textContent = fmt(l.unitCost); $('[data-c="amount"]', tr).textContent = fmt(l.amount); const r = $('[data-l="rate"]', tr); if (!l.rateFixed) r.placeholder = fmt(l.rate); });
    $('#e_tot', main).innerHTML = `<div class="fig"><div class="v">${fmt(t.cost)}</div><div class="l">Total cost (with overheads)</div></div><div class="fig"><div class="v">${fmt(t.net)}</div><div class="l">Selling, before VAT</div></div>
      ${vatReg() ? `<div class="fig"><div class="v">${fmt(t.vat)}</div><div class="l">VAT 5%</div></div>` : ''}<div class="fig"><div class="v">${fmt(t.total)}</div><div class="l">Quotation total</div></div>
`;
  };
  const bindRows = () => $$('[data-del]', tb).forEach(b => b.onclick = () => { if ($$('tr[data-i]', tb).length > 1) { b.closest('tr').remove(); paint(); } });
  $('#e_add', main).onclick = () => { tb.insertAdjacentHTML('beforeend', row({ qty: 1, unit: 'nos', margin: num(($$('[data-l="margin"]', tb).pop() || {}).value) || 20 }, tb.children.length)); bindRows(); paint(); };
  $('#esf', main).addEventListener('input', () => { S.dirty = true; paint(); });
  bindRows(); paint();
  $('#esf', main).onsubmit = async e => {
    e.preventDefault();
    const nd = read(); nd.lines = nd.lines.filter(l => l.description || l.qty);
    if (!nd.party) return toast('Enter the customer.', true);
    if (!nd.lines.length) return toast('Add at least one line.', true);
    if (nd.lines.some(l => !l.description)) return toast('Every line needs a description.', true);
    if (!x && !nd.status) nd.status = 'Estimated';
    try { const id = x ? x.id : 'es_' + newId(); await saveDoc(id, nd, x ? x.version : null); S.dirty = false; toast('Estimation saved'); go(`${base()}/estimates?id=${id}`); }
    catch (er) { toast(errMsg(er), true); }
  };
}

/* ------------------------------ one estimation and its next steps ------------------------------ */
function view(main, x) {
  const d = x.d, t = totals(d), q = byId(d.quotationId), inv = (d.invoices || []).map(i => ({ ...i, x: byId(i.id) })).filter(i => i.x);
  const invPct = r2(inv.reduce((s, i) => s + num(i.pct), 0)), st = d.status || 'Estimated';
  const step = (n, label, done, now) => `<div style="display:flex;align-items:center;gap:8px"><span class="badge ${done ? 'green' : now ? 'amber' : ''}" style="min-width:24px;text-align:center">${done ? '✓' : n}</span><span class="${now ? '' : 'muted'}">${label}</span></div>`;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Estimation ${esc(d.number)}</h1><p>${esc(d.party || '')}${d.project ? ' · ' + esc(d.project) : ''} · <span class="badge ${tagCls(st)}">${esc(st)}</span></p></div>
    <div class="row" style="flex-wrap:wrap;gap:6px"><a class="btn" data-link href="${base()}/estimates">Back</a>${!q ? '<button class="btn" id="j_edit">Edit</button>' : ''}<button class="btn" id="j_pdf">📄 Costing PDF</button>${st !== 'Lost' && st !== 'Invoiced' ? '<button class="btn danger" id="j_lost">Mark lost</button>' : ''}</div></div>
    <div class="panel" style="padding:12px 14px;display:flex;gap:18px;flex-wrap:wrap">
      ${step(1, `Enquiry${d.enquiryDate ? ' ' + dmy(d.enquiryDate) : ''}`, true)}${step(2, `Estimation ${esc(d.number)}`, true)}
      ${step(3, q ? `Quotation ${esc(q.d.number)}` : 'Quotation', !!q, !q)}${step(4, d.joId ? `Job order ${esc(d.joNo || '')} · LPO ${esc(d.lpo ? d.lpo.no : '')}` : 'Job order + LPO', !!d.lpo, !!q && !d.lpo)}
      ${step(5, inv.length ? `Invoiced ${invPct}%` : 'Tax invoice', invPct >= 99.99, !!d.lpo && invPct < 99.99)}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin:12px 0">
      ${!q && st !== 'Lost' ? '<button class="btn primary" id="j_quote">➜ Make quotation</button>' : ''}
      ${q ? `<a class="btn" data-link href="${base()}/quotations/${q.id}">Open quotation ${esc(q.d.number)}</a>` : ''}
      ${q && !d.joId && !d.lpo && st !== 'Lost' ? '<button class="btn primary" id="j_jo">📋 Create job order (LPO required)</button>' : ''}
      ${d.joId ? `<a class="btn primary" data-link href="${base()}/job-orders?id=${d.joId}">Open job order ${esc(d.joNo || '')}</a>` : ''}
      ${d.lpo && !d.joId && invPct < 99.99 ? `<button class="btn primary" id="j_inv">➜ Make tax invoice${invPct ? ` (${r2(100 - invPct)}% left)` : ''}</button>` : ''}
      ${d.lpo && d.lpo.att ? '<button class="btn" id="j_lpoatt">📎 LPO copy</button>' : ''}</div>
    <div class="figs"><div class="fig"><div class="v">${fmt(t.cost)}</div><div class="l">Cost</div></div><div class="fig"><div class="v">${fmt(t.net)}</div><div class="l">Selling (before VAT)</div></div>${d.lpo ? `<div class="fig"><div class="v">${fmt(num(d.lpo.amount))}</div><div class="l">LPO amount</div></div>` : ''}</div>
    ${d.scope ? `<p><b>Scope:</b> ${esc(d.scope)}</p>` : ''}${d.site ? `<p class="small">Site / rooms: ${esc(d.site)}</p>` : ''}
    <div class="tablewrap"><table><thead><tr><th>Item / work</th><th class="n">Qty</th><th>Unit</th><th class="n">Material</th><th class="n">Labour</th><th class="n">Other</th><th class="n">Cost / unit</th><th class="n">Margin</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
    ${t.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="n">${l.qty}</td><td>${esc(l.unit || '')}</td><td class="n">${fmt(l.material)}</td><td class="n">${fmt(l.labour)}</td><td class="n">${fmt(l.other)}</td><td class="n">${fmt(l.unitCost)}</td><td class="n">${l.rateFixed ? '<span class="small muted">set</span>' : l.margin + '%'}</td><td class="n">${fmt(l.rate)}</td><td class="n">${fmt(l.amount)}</td></tr>`).join('')}
    </tbody><tfoot>${t.disc ? `<tr><td colspan="9">Discount</td><td class="n">−${fmt(t.disc)}</td></tr>` : ''}<tr><td colspan="9"><b>Selling total (before VAT), overheads ${num(d.overhead)}%</b></td><td class="n"><b>${fmt(t.net)}</b></td></tr></tfoot></table></div>
    ${inv.length ? `<h2>Tax invoices</h2><div class="tablewrap"><table><thead><tr><th>Invoice</th><th>Date</th><th class="n">%</th><th class="n">Total</th></tr></thead><tbody>${inv.map(i => `<tr class="click" data-go="${base()}/sales/${i.x.id}"><td>${esc(i.x.d.number)}</td><td>${dmy(i.x.d.date)}</td><td class="n">${num(i.pct)}%</td><td class="n">${fmt(num(i.x.d.total))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${d.notes ? `<p class="small muted">Notes: ${esc(d.notes)}</p>` : ''}`;
  const save = async patch => { await saveDoc(x.id, { ...d, ...patch }, x.version); };
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  const ed = $('#j_edit', main); if (ed) ed.onclick = () => form(main, x);
  const lo = $('#j_lost', main); if (lo) lo.onclick = async () => { if (await confirmBox(`Mark ${esc(d.number)} as lost?`, 'Mark lost', true)) { try { await save({ status: 'Lost' }); go(`${base()}/estimates?id=${x.id}`); } catch (er) { toast(errMsg(er), true); } } };
  $('#j_pdf', main).onclick = async e => { e.target.disabled = true; try { const blob = await makePdf(`<div class="doc"><div class="dhead"><div style="flex:1"><div class="cn">${esc(coName())}</div><div>Estimation (internal costing)</div></div></div>${main.querySelector('.tablewrap').outerHTML}<p>${esc(d.party || '')} · ${esc(d.project || '')} · ${dmy(d.date)}</p></div>`); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = pdfName(`Estimation ${d.party}`, d.number); a.click(); } catch (er) { toast(errMsg(er), true); } e.target.disabled = false; };

  // ➜ quotation: the selling lines only (no costs), normal quotation the customer receives
  const qb = $('#j_quote', main); if (qb) qb.onclick = async () => {
    const n = nextNumber('quotation'), pf = partyFill(d.party) || {};
    const items = t.lines.map(l => ({ description: l.description, qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount }));
    if (t.disc) items.push({ description: 'Discount', qty: 1, unit: '', rate: -t.disc, amount: -t.disc });
    const qd = { type: 'quotation', date: today(), number: n.number, seq: n.seq, autoNumber: true, party: d.party, partyTrn: pf.partyTrn || '', partyEmirate: pf.partyEmirate || '', buyerAddress: pf.buyerAddress || '', attention: pf.attention || '',
      description: d.project ? `${d.project}${d.site ? ' – ' + d.site : ''}` : (d.scope || '').slice(0, 120), project: d.project || '', rate: vatReg() ? '5' : 'none', items, lines: [], net: t.net, vat: t.vat, total: t.total,
      terms: st_terms(), notes: d.scope || '', estimateId: x.id, estimateNo: d.number, attachments: [] };
    try { const qid = 'qt_' + newId(); await saveDoc(qid, qd, null); await save({ quotationId: qid, status: 'Quoted' }); toast(`Quotation ${qd.number} made. Check it and send it to the customer.`); go(`${base()}/quotations/${qid}`); }
    catch (er) { toast(errMsg(er), true); }
  };
  // 📄 LPO received
  const lb = $('#j_lpo', main); if (lb) lb.onclick = () => {
    const m = modal(`<h2>LPO received</h2><div class="grid"><label class="f">LPO no. <input id="lp_no" maxlength="60" autofocus></label><label class="f">LPO date<input id="lp_dt" type="date" value="${today()}"></label>
      <label class="f">LPO amount (AED)<input id="lp_amt" type="number" step="any" value="${t.total}"></label><label class="f">LPO copy (PDF or photo)<input id="lp_f" type="file" accept="application/pdf,image/*"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lp_ok">Save LPO</button></div>`);
    $('#lp_ok', m.el).onclick = async () => {
      const no = clean($('#lp_no', m.el).value); if (!no) return toast('Enter the LPO number.', true);
      const amt = num($('#lp_amt', m.el).value);
      if (Math.abs(amt - t.total) > 0.5 && !(await confirmBox(`The LPO amount ${fmt(amt)} differs from the quotation ${fmt(t.total)}. Save anyway?`, 'Save'))) return;
      let att = null; const fl = $('#lp_f', m.el).files[0];
      try {
        if (fl) { const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(fl); }); att = await uploadAttachment(x.id, { name: fl.name, type: fl.type || 'application/octet-stream', b64 }); }
        await save({ lpo: { no, date: $('#lp_dt', m.el).value || today(), amount: amt, att }, status: 'LPO received' });
        if (q) await saveDoc(q.id, { ...q.d, lpoNo: no, lpoDate: $('#lp_dt', m.el).value || today() }, q.version);
        m.close(); toast('LPO saved'); go(`${base()}/estimates?id=${x.id}`);
      } catch (er) { toast(errMsg(er), true); }
    };
  };
  const la = $('#j_lpoatt', main); if (la) la.onclick = () => openAttachment(d.joId || x.id, d.lpo.att);
  const jb = $('#j_jo', main); if (jb) jb.onclick = () => createJobOrder(main, x, q);
  // ➜ tax invoice: all of it, or a stage (advance / progress) by percentage
  const ib = $('#j_inv', main); if (ib) ib.onclick = () => {
    const left = r2(100 - invPct);
    const m = modal(`<h2>Make tax invoice</h2><p class="small">From quotation ${q ? esc(q.d.number) : ''} and LPO ${esc(d.lpo.no)}. ${invPct ? `${invPct}% already invoiced.` : ''}</p>
      <div class="grid"><label class="f">Invoice<select id="iv_mode"><option value="full">The remaining ${left}% in full (all lines)</option><option value="pct">A stage: percentage of the job</option></select></label>
      <label class="f hidden" id="iv_pw">Percentage<input id="iv_pct" type="number" step="any" min="1" max="${left}" value="${Math.min(30, left)}"></label>
      <label class="f hidden" id="iv_lw">Stage name<input id="iv_lbl" value="Advance" maxlength="60"></label></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="iv_ok">Make invoice</button></div>`);
    $('#iv_mode', m.el).onchange = e => { const p = e.target.value === 'pct'; $('#iv_pw', m.el).classList.toggle('hidden', !p); $('#iv_lw', m.el).classList.toggle('hidden', !p); };
    $('#iv_ok', m.el).onclick = async () => {
      const stage = $('#iv_mode', m.el).value === 'pct', pct = stage ? r2(num($('#iv_pct', m.el).value)) : left;
      if (!(pct > 0) || pct - left > 0.001) return toast(`Enter a percentage between 1 and ${left}.`, true);
      const n = nextNumber('sales'), pf = partyFill(d.party) || {}, src = q ? q.d : null;
      let items;
      if (!stage && !invPct && src) items = (src.items || []).map(l => ({ ...l }));
      else { const amt = r2(t.net * pct / 100); items = [{ description: `${stage ? clean($('#iv_lbl', m.el).value) || 'Stage' : 'Balance'}: ${pct}% of ${q ? 'quotation ' + q.d.number : 'estimation ' + d.number}${d.project ? ' – ' + d.project : ''}`, qty: 1, unit: '', rate: amt, amount: amt }]; }
      const net = r2(items.reduce((s, l) => s + num(l.amount), 0)), vat = vatReg() ? r2(net * 0.05) : 0;
      const sd = { type: 'sales', date: today(), number: n.number, seq: n.seq, autoNumber: true, party: d.party, partyTrn: pf.partyTrn || '', partyEmirate: pf.partyEmirate || '', buyerAddress: pf.buyerAddress || '', attention: pf.attention || '',
        mode: '', cashAccount: '', account: '', rate: vatReg() ? '5' : 'none', items, lines: [], net, vat, total: r2(net + vat), description: d.project || (q ? q.d.description : ''), project: d.project || '',
        lpoNo: d.lpo.no, lpoDate: d.lpo.date, quotationNo: q ? q.d.number : '', estimateId: x.id, estimateNo: d.number, notes: '', costCentre: '', dueDate: '', allocations: [], attachments: [] };
      try { const due = dueFrom(sd.date, partyOf(d.party)); if (due) sd.dueDate = due; } catch (_) { /* no terms */ }
      try {
        const sid = newId(); await saveDoc(sid, sd, null);
        const invs = [...(d.invoices || []), { id: sid, pct }], tot = r2(invs.reduce((s, i) => s + num(i.pct), 0));
        await save({ invoices: invs, status: tot >= 99.99 ? 'Invoiced' : 'Part invoiced' });
        m.close(); toast(`Tax invoice ${sd.number} made`); go(`${base()}/sales/${sid}?fresh=1`);   // just made: finish it without the reason-for-change question
      } catch (er) { toast(errMsg(er), true); }
    };
  };
}
const st_terms = () => st().quoteTerms || '';
/** estimations that can still become a quotation */
export const openEstimates = () => ests().filter(x => !x.d.quotationId && !['Lost', 'Invoiced'].includes(x.d.status || 'Estimated'));
/** the quotation fields filled from an estimation (selling lines only, never costs) */
export function quoteFromEstimate(x) {
  const d = x.d, t = totals(d), pf = partyFill(d.party) || {};
  const items = t.lines.map(l => ({ description: l.description, qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount }));
  if (t.disc) items.push({ description: 'Discount', qty: 1, unit: '', rate: -t.disc, amount: -t.disc });
  return { party: d.party, partyTrn: pf.partyTrn || '', partyEmirate: pf.partyEmirate || '', buyerAddress: pf.buyerAddress || '', attention: pf.attention || '',
    description: d.project ? `${d.project}${d.site ? ' – ' + d.site : ''}` : (d.scope || '').slice(0, 120), project: d.project || '', rate: vatReg() ? '5' : 'none',
    items, net: t.net, vat: t.vat, total: t.total, notes: d.scope || '', estimateId: x.id, estimateNo: d.number };
}
