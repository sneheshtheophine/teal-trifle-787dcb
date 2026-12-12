// Job orders (projects workflow): made from a quotation once the customer's LPO arrives (LPO number and LPO copy are
// required). Purchase bills and expense payments are tagged to a job order (or "General"), so each job shows its costs.
// Tax invoices are made from the job order: by percentage, by milestone, or for specific quotation items and quantities.
import { S, E, $, $$, esc, fmt, today, newId, toast, confirmBox, errMsg, vatReg, coName, saveDoc, nextNumber, uploadAttachment, openAttachment, modal } from './core.js';
import { go, base } from './ui.js';
import { partyFill, dueFrom, partyOf } from './parties.js';
import { jobTiming } from './dashboard.js';

const { num, r2, clean } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const live = () => E.liveDocs(S.co.docs);
export const jobOrders = () => live().filter(x => x.d.type === 'joborder');
export const openJobOrders = () => jobOrders().filter(x => (x.d.status || 'Open') === 'Open').sort((a, b) => String(b.d.number).localeCompare(String(a.d.number)));
const byId = id => id && S.co.byId.get(id);
const nextJo = () => { let n = 0; for (const x of jobOrders()) { const m = /^JO-(\d+)$/.exec(x.d.number || ''); if (m) n = Math.max(n, +m[1]); } return `JO-${String(n + 1).padStart(4, '0')}`; };
const fileB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });

/** costs booked to a job order: purchase bills (before VAT) and expense payments without a supplier */
export function jobCosts(joId) {
  const rows = [];
  for (const x of live()) {
    const d = x.d; if (d.jobOrder !== joId) continue;
    if (d.type === 'purchase') rows.push({ x, kind: 'Purchase', who: d.party, amount: r2(num(d.net)) });
    else if (d.type === 'payment' && !clean(d.party)) rows.push({ x, kind: 'Expense', who: d.account || d.description, amount: r2(num(d.total) - num(d.vat)) });
    else if (d.type === 'matissue') rows.push({ x, kind: d.kind === 'return' ? 'Material returned' : 'Material from store', who: (d.lines || []).map(l => `${l.name || ''} ${l.qty}${l.unit ? ' ' + l.unit : ''}`).join(', '), amount: r2((d.kind === 'return' ? -1 : 1) * (d.lines || []).reduce((t, l) => t + num(l.qty) * num(l.rate), 0)) });
  }
  return rows.sort((a, b) => String(a.x.d.date).localeCompare(String(b.x.d.date)));
}
const invoicesOf = jo => (jo.d.invoices || []).map(i => ({ ...i, x: byId(i.id) })).filter(i => i.x);
const invoicedNet = jo => r2(invoicesOf(jo).reduce((s, i) => s + num(i.x.d.net), 0));

/** Create a job order from an estimation that has a quotation. LPO number and LPO copy are required. */
/** est may be null: a quotation made directly (Sales → Quotations) becomes a job order on its own. */
export function createJobOrder(main, est, q) {
  const d = est ? est.d : q.d, value = r2(num(q.d.net));
  const m = modal(`<h2>New job order</h2><p class="small">From quotation <b>${esc(q.d.number)}</b> (${esc(d.party || '')}${d.project ? ' · ' + esc(d.project) : ''}). The customer's LPO is required.</p>
    <div class="grid"><label class="f">LPO no. <span class="req" style="color:var(--red,#b42318)">*</span><input id="jo_no" maxlength="60" autofocus></label>
      <label class="f">LPO date<input id="jo_dt" type="date" value="${today()}"></label>
      <label class="f">LPO amount (AED)<input id="jo_amt" type="number" step="any" value="${r2(num(q.d.total))}"></label>
      <label class="f">LPO copy (PDF or photo) <span class="req" style="color:var(--red,#b42318)">*</span><input id="jo_f" type="file" accept="application/pdf,image/*"></label>
      <label class="f">Start date<input id="jo_start" type="date" value="${today()}"></label><label class="f">Expected duration (days)<input id="jo_days" type="number" min="1" step="1" placeholder="e.g. 45"></label>
      <label class="f">Target completion <span class="hint">or worked out from the duration</span><input id="jo_end" type="date"></label>
      <label class="f full">Milestones for invoicing <span class="hint">one per line: name, % of the job, e.g. "Advance, 30"</span><textarea id="jo_ms" rows="3" placeholder="Advance, 30&#10;Installation complete, 50&#10;Handover, 20"></textarea></label></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jo_ok">Create job order</button></div>`);
  $('#jo_ok', m.el).onclick = async e => {
    const no = clean($('#jo_no', m.el).value), fl = $('#jo_f', m.el).files[0];
    if (!no) { $('#jo_no', m.el).focus(); return toast('Enter the LPO number.', true); }
    if (!fl) return toast('Attach the LPO copy (PDF or photo). It is required.', true);
    if (fl.size > 8 * 1024 * 1024) return toast('The LPO file is larger than 8 MB.', true);
    const ms = String($('#jo_ms', m.el).value || '').split('\n').map(s => s.trim()).filter(Boolean).map(s => { const [n, p] = s.split(/,(?=[^,]*$)/); return { name: clean(n), pct: num(p) }; }).filter(x => x.name && x.pct > 0);
    const msTot = r2(ms.reduce((s, x) => s + x.pct, 0)); if (ms.length && Math.abs(msTot - 100) > 0.01 && !(await confirmBox(`The milestones add up to ${msTot}%, not 100%. Continue?`, 'Continue'))) return;
    const amt = num($('#jo_amt', m.el).value); if (Math.abs(amt - num(q.d.total)) > 0.5 && !(await confirmBox(`The LPO amount ${fmt(amt)} differs from the quotation ${fmt(num(q.d.total))}. Continue?`, 'Continue'))) return;
    e.target.disabled = true;
    try {
      const id = 'jo_' + newId();
      const att = await uploadAttachment(id, { name: fl.name, type: fl.type || 'application/octet-stream', b64: await fileB64(fl) });
      const lpo = { no, date: $('#jo_dt', m.el).value || today(), amount: amt, att };
      const jo = { type: 'joborder', number: nextJo(), date: today(), status: 'Open', party: d.party, project: d.project || '', site: d.site || '', estimateId: est ? est.id : '', estimateNo: est ? d.number : '',
        quotationId: q.id, quotationNo: q.d.number, value, items: JSON.parse(JSON.stringify(q.d.items || [])), rate: q.d.rate, lpo, start: $('#jo_start', m.el).value || today(), days: num($('#jo_days', m.el).value) || '', target: $('#jo_end', m.el).value || (num($('#jo_days', m.el).value) > 0 ? new Date(Date.parse(($('#jo_start', m.el).value || today()) + 'T00:00:00Z') + num($('#jo_days', m.el).value) * 86400000).toISOString().slice(0, 10) : ''),
        milestones: ms, invoices: [], attachments: [att] };
      await saveDoc(id, jo, null);
      if (est) await saveDoc(est.id, { ...d, lpo, joId: id, joNo: jo.number, status: 'Job order' }, est.version);
      try { await saveDoc(q.id, { ...q.d, lpoNo: no, lpoDate: lpo.date, joNo: jo.number, joId: id }, q.version); } catch (_) { /* the job order is made */ }
      m.close(); toast(`Job order ${jo.number} created`); go(`${base()}/job-orders?id=${id}`);
    } catch (er) { toast(errMsg(er), true); e.target.disabled = false; }
  };
}

export function renderJobOrders(main, query) {
  const id = query.get('id');
  if (id) { const x = byId(id); if (x && x.d.type === 'joborder') return view(main, x); }
  const f = query.get('status') || 'Open', L = jobOrders().filter(x => f === 'All' || (x.d.status || 'Open') === f).sort((a, b) => String(b.d.number).localeCompare(String(a.d.number)));
  const cnt = s => jobOrders().filter(x => (x.d.status || 'Open') === s).length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Job orders</h1><p>${esc(coName())} · created from a quotation when the LPO arrives</p></div><div class="row"><button class="btn primary" id="jonew">+ New job order</button></div></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">${['Open', 'Completed', 'Closed', 'All'].map(s => `<a class="btn sm ${f === s ? 'primary' : ''}" data-link href="${base()}/job-orders?status=${s}">${s} (${s === 'All' ? jobOrders().length : cnt(s)})</a>`).join('')}</div>
    <div class="tablewrap"><table><thead><tr><th>Job order</th><th>Date</th><th>Customer</th><th>Project / hotel</th><th>LPO</th><th class="n">Job value</th><th class="n">Costs so far</th><th class="n">Invoiced</th><th class="n">To invoice</th><th>Time</th><th>Status</th></tr></thead><tbody>
    ${L.map(x => { const d = x.d, c = r2(jobCosts(x.id).reduce((s, r) => s + r.amount, 0)), inv = invoicedNet(x);
      return `<tr class="click" data-go="${base()}/job-orders?id=${x.id}"><td><b>${esc(d.number)}</b></td><td class="nowrap">${dmy(d.date)}</td><td>${esc(d.party || '')}</td><td class="small">${esc(d.project || '')}</td><td class="small">${esc(d.lpo ? d.lpo.no : '')}</td>
        <td class="n">${fmt(num(d.value))}</td><td class="n">${fmt(c)}</td><td class="n">${fmt(inv)}</td><td class="n">${fmt(r2(num(d.value) - inv))}</td><td class="small">${(() => { const t = jobTiming(d); return t.end ? `${dmy(t.end)}<br><span class="badge ${t.state === 'Overdue' ? 'red' : t.state === 'Due soon' ? 'amber' : 'green'}">${t.state === 'Overdue' ? -t.left + ' d late' : t.state}</span>` : '<span class="muted">no target</span>'; })()}</td><td><span class="badge ${d.status === 'Completed' ? 'green' : d.status === 'Closed' ? '' : 'amber'}">${esc(d.status || 'Open')}</span></td></tr>`; }).join('') || '<tr><td colspan="11" class="muted">No job orders. Make one from an estimation that has a quotation (📋 Create job order).</td></tr>'}
    </tbody></table></div>
    <p class="small muted">Amounts before VAT. Costs = purchase bills and expense payments booked to the job order.</p>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  $('#jonew', main).onclick = () => pickQuotation(main);
}

/** "+ New job order": choose the quotation to convert (quotations that have no job order yet), then the LPO window */
function pickQuotation(main) {
  const all = E.liveDocs(S.co.docs), done = new Set(jobOrders().map(j => j.d.quotationId).filter(Boolean));
  const qs = all.filter(x => x.d.type === 'quotation' && x.d.kind !== 'manpower' && !x.d.joNo && !done.has(x.id) && x.d.qstatus !== 'Lost')
    .sort((a, b) => String(b.d.date || '').localeCompare(String(a.d.date || '')) || String(b.d.number || '').localeCompare(String(a.d.number || ''), undefined, { numeric: true }));
  if (!qs.length) return toast('No quotations waiting for a job order. Make the quotation first (Sales → Quotations or Estimations).', true);
  const m = modal(`<h2 style="margin-top:0">New job order</h2><p class="small muted">Which quotation does the customer's LPO accept?</p>
    <input id="jq_find" type="search" placeholder="Search quotation no., customer or project…" style="width:100%;margin-bottom:8px" aria-label="Search quotations">
    <div class="tablewrap" style="max-height:52vh"><table><thead><tr><th></th><th>Quotation</th><th>Date</th><th>Customer</th><th>Project / subject</th><th class="n">Amount</th></tr></thead><tbody>
      ${qs.map((x, i) => `<tr class="click" data-q="${esc(x.id)}" data-find="${esc([x.d.number, x.d.party, x.d.project, x.d.subject].join(' ').toLowerCase())}"><td><input type="radio" name="jq" value="${esc(x.id)}" ${i === 0 ? 'checked' : ''} aria-label="Choose ${esc(x.d.number || '')}"></td><td><b>${esc(x.d.number || '')}</b>${x.d.estimateNo ? `<div class="small muted">from ${esc(x.d.estimateNo)}</div>` : ''}</td><td class="nowrap">${dmy(x.d.date)}</td><td>${esc(x.d.party || '')}</td><td class="small">${esc(x.d.project || x.d.subject || '')}</td><td class="n">${fmt(num(x.d.total))}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jq_go">Next: LPO details</button></div>`, { wide: true });
  $$('tr[data-q]', m.el).forEach(tr => tr.onclick = () => { $('input', tr).checked = true; });
  $$('tr[data-q]', m.el).forEach(tr => tr.ondblclick = () => { $('input', tr).checked = true; $('#jq_go', m.el).click(); });
  $('#jq_find', m.el).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tr[data-q]', m.el).forEach(tr => { tr.style.display = !q || q.split(/\s+/).every(w => tr.dataset.find.includes(w)) ? '' : 'none'; }); };
  $('#jq_go', m.el).onclick = () => {
    const sel = $('input[name="jq"]:checked', m.el); if (!sel) return toast('Choose the quotation.', true);
    const q = byId(sel.value); if (!q) return; const est = q.d.estimateId ? byId(q.d.estimateId) : null;
    m.close(); createJobOrder(main, est && !est.d.deleted ? est : null, q);
  };
}

function view(main, x) {
  const d = x.d, costs = jobCosts(x.id), cTot = r2(costs.reduce((s, r) => s + r.amount, 0)), invs = invoicesOf(x), inv = invoicedNet(x), left = r2(num(d.value) - inv);
  const msDone = new Set(invs.filter(i => i.milestone).map(i => i.milestone));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Job order ${esc(d.number)}</h1><p>${esc(d.party || '')}${d.project ? ' · ' + esc(d.project) : ''} · <span class="badge ${d.status === 'Completed' ? 'green' : 'amber'}">${esc(d.status || 'Open')}</span></p></div>
    <div class="row" style="flex-wrap:wrap;gap:6px"><a class="btn" data-link href="${base()}/job-orders">Back</a>${d.estimateId ? `<a class="btn" data-link href="${base()}/estimates?id=${d.estimateId}">Estimation ${esc(d.estimateNo || '')}</a>` : ''}${d.quotationId ? `<a class="btn" data-link href="${base()}/quotations/${d.quotationId}">Quotation ${esc(d.quotationNo || '')}</a>` : ''}
      <button class="btn" id="jo_lpo">📎 LPO ${esc(d.lpo ? d.lpo.no : '')}</button>${left > 0.004 && d.status !== 'Closed' ? '<button class="btn primary" id="jo_inv">➜ Make tax invoice</button>' : ''}
      ${d.status === 'Open' ? '<button class="btn" id="jo_done">Mark completed</button>' : ''}${d.status !== 'Closed' ? '<button class="btn" id="jo_close">Close</button>' : '<button class="btn" id="jo_reopen">Reopen</button>'}<button class="btn ghost" id="jo_del" style="color:#B42318">Delete</button></div></div>
    <div class="figs"><div class="fig"><div class="v">${fmt(num(d.value))}</div><div class="l">Job value (before VAT)</div></div><div class="fig"><div class="v">${fmt(cTot)}</div><div class="l">Costs so far</div></div>
      <div class="fig"><div class="v">${fmt(inv)}</div><div class="l">Invoiced</div></div><div class="fig"><div class="v">${fmt(left)}</div><div class="l">To invoice</div></div></div>
    ${(() => { const t = jobTiming(d), col = t.state === 'Overdue' ? '#B42318' : t.state === 'Due soon' ? '#C46A1B' : '#1E7A6E';
      return `<div class="panel" style="padding:10px 14px;margin:8px 0"><div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div><b>Time</b> · start ${dmy(t.start)}${t.end ? ` · target ${dmy(t.end)} (${t.total} days)` : ' · <span class="muted">no target date</span>'} · <span class="badge ${t.state === 'Overdue' ? 'red' : t.state === 'Due soon' ? 'amber' : 'green'}">${t.state}</span></div>
        <button class="btn sm" id="jo_dates">Edit dates</button></div>
        ${t.end ? `<div style="height:10px;background:var(--sunk,#eef2f3);border-radius:6px;overflow:hidden;margin-top:8px"><span style="display:block;height:100%;width:${t.timePct}%;background:${col}"></span></div>
        <div class="small muted" style="margin-top:4px">${t.used} of ${t.total} days used · ${t.left < 0 ? `<b style="color:#B42318">${-t.left} days late</b>` : `${t.left} days left`} · ${num(d.value) ? Math.round(inv / num(d.value) * 100) : 0}% invoiced</div>` : ''}</div>`; })()}
    <p class="small">LPO <b>${esc(d.lpo ? d.lpo.no : '')}</b>${d.lpo && d.lpo.date ? ' dated ' + dmy(d.lpo.date) : ''}${d.lpo ? ` · AED ${fmt(num(d.lpo.amount))}` : ''}${d.start ? ` · started ${dmy(d.start)}` : ''}${d.target ? ` · target ${dmy(d.target)}` : ''}${d.site ? ` · ${esc(d.site)}` : ''}</p>
    ${(d.milestones || []).length ? `<h2>Milestones</h2><div class="tablewrap"><table><thead><tr><th>Milestone</th><th class="n">%</th><th class="n">Amount</th><th>Invoice</th></tr></thead><tbody>${d.milestones.map(ms => { const i = invs.find(v => v.milestone === ms.name);
      return `<tr><td>${esc(ms.name)}</td><td class="n">${ms.pct}%</td><td class="n">${fmt(r2(num(d.value) * ms.pct / 100))}</td><td>${i ? `<span class="badge green">${esc(i.x.d.number)}</span>` : '<span class="muted small">not invoiced</span>'}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
    <h2>Items (from the quotation)</h2><div class="tablewrap"><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Invoiced qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
      ${(d.items || []).map((it, ix) => `<tr><td>${esc(it.description)}</td><td class="n">${num(it.qty)}</td><td class="n">${r2(invs.reduce((s, v) => s + num(((v.items || []).find(z => z.i === ix) || {}).qty), 0)) || ''}</td><td class="n">${fmt(num(it.rate))}</td><td class="n">${fmt(num(it.amount))}</td></tr>`).join('')}</tbody></table></div>
    <h2>Costs <span class="small muted">(purchases, expenses and material from the store booked to this job)</span></h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Supplier / expense</th><th class="n">Amount (before VAT)</th></tr></thead><tbody>
      ${costs.map(r => `<tr class="click" data-go="${r.x.d.type === 'matissue' ? `${base()}/job-orders?id=${x.id}` : `${base()}/${r.x.d.type === 'purchase' ? 'purchases' : 'payments'}/${r.x.id}`}"><td>${dmy(r.x.d.date)}</td><td>${r.kind}</td><td>${esc(r.x.d.number || '')}</td><td>${esc(r.who || '')}</td><td class="n">${fmt(r.amount)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No costs yet. Choose this job order on purchase bills and expense payments.</td></tr>'}
      </tbody>${costs.length ? `<tfoot><tr><td colspan="4"><b>Total costs</b></td><td class="n"><b>${fmt(cTot)}</b></td></tr></tfoot>` : ''}</table></div>
    ${matSection(x)}
    <h2>Tax invoices</h2><div class="tablewrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Basis</th><th class="n">Before VAT</th><th class="n">Total</th></tr></thead><tbody>
      ${invs.map(i => `<tr class="click" data-go="${base()}/sales/${i.x.id}"><td>${esc(i.x.d.number)}</td><td>${dmy(i.x.d.date)}</td><td class="small">${esc(i.basis || '')}</td><td class="n">${fmt(num(i.x.d.net))}</td><td class="n">${fmt(num(i.x.d.total))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Not invoiced yet.</td></tr>'}</tbody></table></div>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  const save = async patch => { try { await saveDoc(x.id, { ...d, ...patch }, x.version); go(`${base()}/job-orders?id=${x.id}`); } catch (er) { toast(errMsg(er), true); } };
  $('#jo_lpo', main).onclick = () => d.lpo && d.lpo.att ? openAttachment(x.id, d.lpo.att) : toast('No LPO copy attached.', true);
  const dn = $('#jo_done', main); if (dn) dn.onclick = () => save({ status: 'Completed', completedAt: today() });
  const cl = $('#jo_close', main); if (cl) cl.onclick = async () => { if (await confirmBox(`Close ${esc(d.number)}? It disappears from the job order choice on purchases and expenses.`, 'Close')) save({ status: 'Closed' }); };
  const ro = $('#jo_reopen', main); if (ro) ro.onclick = () => save({ status: 'Open' });
  /* delete the job order: its invoices, bills, expenses and store issues stay in the accounts; the estimation goes back to Quoted */
  const jd = $('#jo_del', main); if (jd) jd.onclick = async () => {
    const mats = matDocs(x.id), est = d.estimateId && S.co.byId.get(d.estimateId);
    const linked = [invs.length ? `${invs.length} tax invoice${invs.length > 1 ? 's' : ''} (${invs.map(i => esc(i.x.d.number || '')).join(', ')})` : '', costs.filter(r => r.x.d.type !== 'matissue').length ? `${costs.filter(r => r.x.d.type !== 'matissue').length} purchase / expense entr${costs.filter(r => r.x.d.type !== 'matissue').length > 1 ? 'ies' : 'y'}` : '', mats.length ? `${mats.length} store issue${mats.length > 1 ? 's' : ''}` : ''].filter(Boolean);
    const msg = `Delete job order <b>${esc(d.number)}</b>${d.party ? ` (${esc(d.party)})` : ''}?${linked.length ? `<br><br>These stay in the accounts and are not deleted: ${linked.join(', ')}. Delete or change them separately if they were wrong.` : ''}${est ? `<br><br>Estimation ${esc(est.d.number || d.estimateNo || '')} goes back to <b>Quoted</b>, so a new job order can be made from it.` : ''}<br><br>If the job is simply finished, use <b>Close</b> instead.`;
    if (!(await confirmBox(msg, 'Delete job order', true))) return;
    try {
      await saveDoc(x.id, { ...d, deleted: true, deletedAt: new Date().toISOString(), deletedBy: S.user.email }, x.version);
      if (est && est.d.joId === x.id) { const e = { ...est.d, status: 'Quoted' }; delete e.joId; delete e.joNo; delete e.lpo; await saveDoc(est.id, e, est.version).catch(() => {}); }
      toast(`Job order ${d.number} deleted`); go(`${base()}/job-orders`, true);
    } catch (er) { toast(errMsg(er), true); }
  };
  const ib = $('#jo_inv', main); if (ib) ib.onclick = () => invoiceDialog(main, x, invs, left, msDone);
  $$('[data-mat]', main).forEach(b => b.onclick = () => matDialog(main, x, b.dataset.mat));
  $$('[data-matdel]', main).forEach(b => b.onclick = () => matDelete(main, x, b.dataset.matdel));
  $('#jo_dates', main).onclick = () => {
    const m = modal(`<h2>Dates · ${esc(d.number)}</h2><div class="grid"><label class="f">Start date<input id="jd_s" type="date" value="${esc(d.start || d.date || '')}"></label>
      <label class="f">Expected duration (days)<input id="jd_d" type="number" min="1" step="1" value="${esc(d.days || '')}"></label><label class="f">Target completion<input id="jd_e" type="date" value="${esc(d.target || '')}"></label></div>
      <p class="small muted">Change the duration and the target date follows, or type a target date.</p>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jd_ok">Save</button></div>`);
    const S1 = $('#jd_s', m.el), D1 = $('#jd_d', m.el), E1 = $('#jd_e', m.el);
    const follow = () => { if (num(D1.value) > 0 && S1.value) E1.value = new Date(Date.parse(S1.value + 'T00:00:00Z') + num(D1.value) * 86400000).toISOString().slice(0, 10); };
    D1.oninput = follow; S1.oninput = follow;
    E1.oninput = () => { if (S1.value && E1.value) D1.value = Math.max(1, Math.round((Date.parse(E1.value) - Date.parse(S1.value)) / 86400000)); };
    $('#jd_ok', m.el).onclick = () => { if (E1.value && S1.value && E1.value < S1.value) return toast('The target is before the start.', true); m.close(); save({ start: S1.value, days: num(D1.value) || '', target: E1.value }); };
  };
}

function invoiceDialog(main, x, invs, left, msDone) {
  const d = x.d, value = num(d.value), items = d.items || [];
  const doneQty = ix => r2(invs.reduce((s, v) => s + num(((v.items || []).find(z => z.i === ix) || {}).qty), 0));
  const msOpen = (d.milestones || []).filter(ms => !msDone.has(ms.name));
  const m = modal(`<h2>Make tax invoice · ${esc(d.number)}</h2><p class="small">Job value ${fmt(value)}, to invoice ${fmt(left)} (before VAT).</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <label class="check"><input type="radio" name="ivm" value="pct" checked> Percentage</label>
      <label class="check"><input type="radio" name="ivm" value="ms" ${msOpen.length ? '' : 'disabled'}> Milestone${msOpen.length ? '' : ' (none open)'}</label>
      <label class="check"><input type="radio" name="ivm" value="items"> Specific items</label></div>
    <div data-p="pct"><div class="grid"><label class="f">Percentage of the job<input id="iv_pct" type="number" step="any" min="0.01" value="${Math.min(100, r2(left / value * 100))}"></label><label class="f">Description<input id="iv_lbl" value="Progress invoice" maxlength="80"></label></div></div>
    <div data-p="ms" class="hidden"><label class="f">Milestone<select id="iv_ms">${msOpen.map(ms => `<option value="${esc(ms.name)}">${esc(ms.name)} · ${ms.pct}% · ${fmt(r2(value * ms.pct / 100))}</option>`).join('')}</select></label></div>
    <div data-p="items" class="hidden"><div class="tablewrap"><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Done</th><th>Invoice now</th><th class="n">Rate</th></tr></thead><tbody>
      ${items.map((it, ix) => { const rem = r2(num(it.qty) - doneQty(ix)); return num(it.rate) < 0 ? '' : `<tr><td>${esc(it.description)}</td><td class="n">${num(it.qty)}</td><td class="n">${doneQty(ix) || ''}</td><td><input type="number" step="any" min="0" max="${rem}" data-iq="${ix}" placeholder="0" style="width:80px" ${rem > 0 ? '' : 'disabled'}></td><td class="n">${fmt(num(it.rate))}</td></tr>`; }).join('')}
    </tbody></table></div></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="iv_go">Make invoice</button></div>`);
  const modeOf = () => ($$('input[name="ivm"]', m.el).find(r => r.checked) || {}).value;
  $$('input[name="ivm"]', m.el).forEach(r => r.onchange = () => $$('[data-p]', m.el).forEach(p => p.classList.toggle('hidden', p.dataset.p !== modeOf())));
  $('#iv_go', m.el).onclick = async e => {
    const mode = modeOf(), ref = `Job order ${d.number}${d.project ? ' – ' + d.project : ''}`;
    let lines = [], basis = '', rec = {};
    if (mode === 'pct') {
      const pct = r2(num($('#iv_pct', m.el).value)), amt = r2(value * pct / 100);
      if (!(pct > 0) || amt - left > 0.01) return toast(`Enter a percentage up to ${r2(left / value * 100)}%.`, true);
      lines = [{ description: `${clean($('#iv_lbl', m.el).value) || 'Progress invoice'}: ${pct}% of ${ref}`, qty: 1, unit: '', rate: amt, amount: amt }]; basis = `${pct}%`; rec = { pct };
    } else if (mode === 'ms') {
      const ms = msOpen.find(z => z.name === $('#iv_ms', m.el).value); if (!ms) return;
      const amt = r2(value * ms.pct / 100); if (amt - left > 0.01) return toast('This milestone is more than what is left to invoice.', true);
      lines = [{ description: `${ms.name} (${ms.pct}%) – ${ref}`, qty: 1, unit: '', rate: amt, amount: amt }]; basis = `Milestone: ${ms.name}`; rec = { milestone: ms.name };
    } else {
      const picked = $$('[data-iq]', m.el).map(i => ({ i: +i.dataset.iq, qty: num(i.value), max: num(i.max) })).filter(p => p.qty > 0);
      if (!picked.length) return toast('Enter the quantity to invoice for at least one item.', true);
      if (picked.some(p => p.qty - p.max > 0.0001)) return toast('A quantity is more than what is left for that item.', true);
      lines = picked.map(p => { const it = items[p.i]; return { description: it.description, qty: p.qty, unit: it.unit || '', rate: num(it.rate), amount: r2(p.qty * num(it.rate)) }; });
      const amt = r2(lines.reduce((s, l) => s + l.amount, 0)); if (amt - left > 0.01) return toast('These items are more than what is left to invoice.', true);
      basis = `Items (${picked.length})`; rec = { items: picked.map(p => ({ i: p.i, qty: p.qty })) };
    }
    const net = r2(lines.reduce((s, l) => s + num(l.amount), 0)), vat = vatReg() ? r2(net * 0.05) : 0, n = nextNumber('sales'), pf = partyFill(d.party) || {};
    const sd = { type: 'sales', date: today(), number: n.number, seq: n.seq, autoNumber: true, party: d.party, partyTrn: pf.partyTrn || '', partyEmirate: pf.partyEmirate || '', buyerAddress: pf.buyerAddress || '', attention: pf.attention || '',
      mode: '', cashAccount: '', account: '', rate: vatReg() ? '5' : 'none', items: lines, lines: [], net, vat, total: r2(net + vat), description: ref, project: d.project || '',
      lpoNo: d.lpo ? d.lpo.no : '', lpoDate: d.lpo ? d.lpo.date : '', quotationNo: d.quotationNo || '', jobOrder: x.id, joNo: d.number, notes: '', costCentre: '', dueDate: '', allocations: [], attachments: [] };
    try { const due = dueFrom(sd.date, partyOf(d.party)); if (due) sd.dueDate = due; } catch (_) { /* no terms */ }
    e.target.disabled = true;
    try {
      const sid = newId(); await saveDoc(sid, sd, null);
      await saveDoc(x.id, { ...d, invoices: [...(d.invoices || []), { id: sid, basis, ...rec }] }, x.version);
      m.close(); toast(`Tax invoice ${sd.number} made`); go(`${base()}/sales/${sid}?fresh=1`);   // just made: finish it without the reason-for-change question
    } catch (er) { toast(errMsg(er), true); e.target.disabled = false; }
  };
}

/* ---------------- materials: issue from the store to this job order, or return unused material to the store ----------------
   { type:'matissue', kind:'issue'|'return', number (MI-0001 / MR-0001), date, jobOrder, lines:[{ itemId, name, unit, qty, rate }] }.
   The quantity leaves (or comes back to) the store at its average cost on that day; the value is a cost of the job.
   Nothing is posted: closing stock is lower, so the cost of sales in the profit and loss is higher by the same amount. */
const matDocs = joId => live().filter(y => y.d.type === 'matissue' && y.d.jobOrder === joId).sort((a, b) => String(a.d.date).localeCompare(String(b.d.date)) || String(a.d.number).localeCompare(String(b.d.number)));
const nextMat = kind => { const pre = kind === 'return' ? 'MR-' : 'MI-'; let n = 0; for (const y of live()) if (y.d.type === 'matissue') { const m = new RegExp('^' + pre + '(\\d+)$').exec(y.d.number || ''); if (m) n = Math.max(n, +m[1]); } return pre + String(n + 1).padStart(4, '0'); };
const issuedNet = joId => { const m = new Map(); for (const y of matDocs(joId)) for (const l of y.d.lines || []) m.set(l.itemId, r2((m.get(l.itemId) || 0) + (y.d.kind === 'return' ? -1 : 1) * num(l.qty))); return m; };
const stockOn = date => new Map(E.stockAt(S.co.docs, date).rows.map(r => [r.item.id, r]));
function matSection(x) {
  const docs = matDocs(x.id), items = E.itemsOf(S.co.docs), open = x.d.status !== 'Closed';
  if (!items.length && !docs.length) return '';
  const val = y => r2(y.d.lines.reduce((t, l) => t + num(l.qty) * num(l.rate), 0)), tot = r2(docs.reduce((t, y) => t + (y.d.kind === 'return' ? -1 : 1) * val(y), 0));
  return `<h2 id="mat">Materials from the store <span class="small muted">(issued at average cost; included in the costs above)</span></h2>
    ${open ? `<div class="row" style="gap:6px;margin-bottom:8px"><button class="btn sm primary" data-mat="issue">+ Issue material</button>${docs.some(y => y.d.kind !== 'return') ? '<button class="btn sm" data-mat="return">Return to store</button>' : ''}</div>` : ''}
    ${docs.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>No.</th><th>Item</th><th class="n">Qty</th><th class="n">Avg cost</th><th class="n">Value</th><th></th></tr></thead><tbody>
      ${docs.map(y => y.d.lines.map((l, i) => `<tr><td class="nowrap">${i ? '' : dmy(y.d.date)}</td><td>${i ? '' : esc(y.d.number)}</td><td>${esc(l.name || '')}${y.d.kind === 'return' ? ' <span class="badge">returned</span>' : ''}</td><td class="n">${y.d.kind === 'return' ? '−' : ''}${esc(l.qty)} ${esc(l.unit || '')}</td><td class="n">${fmt(num(l.rate))}</td><td class="n">${fmt((y.d.kind === 'return' ? -1 : 1) * r2(num(l.qty) * num(l.rate)))}</td><td>${i || !open ? '' : `<button class="btn sm ghost" data-matdel="${esc(y.id)}" aria-label="Delete ${esc(y.d.number)}">✕</button>`}</td></tr>`).join('')).join('')}
      </tbody><tfoot><tr><td colspan="5"><b>Materials (net)</b></td><td class="n"><b>${fmt(tot)}</b></td><td></td></tr></tfoot></table></div>`
      : '<p class="small muted">No material issued from the store to this job yet.</p>'}`;
}
function matDialog(main, x, kind) {
  const ret = kind === 'return', items = E.itemsOf(S.co.docs).sort((a, b) => a.d.name.localeCompare(b.d.name)), net = issuedNet(x.id);
  const choices = ret ? items.filter(i => (net.get(i.id) || 0) > 0) : items;
  if (!choices.length) return toast(ret ? 'Nothing issued to this job to return.' : 'No items in Items and stock yet.', true);
  const lines = [{ itemId: '', qty: '' }];
  const m = modal(`<h2 style="margin-top:0">${ret ? `Return material from ${esc(x.d.number)} to the store` : `Issue material to ${esc(x.d.number)}`}</h2>
    <div class="grid"><label class="f">Date<input id="mt_d" type="date" value="${today()}"></label><label class="f wide">Note<input id="mt_n" placeholder="${ret ? 'e.g. unused, returned from site' : 'e.g. taken by Ali to site'}"></label></div>
    <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Item</th><th class="n">${ret ? 'Issued to job' : 'In store'}</th><th class="n">Avg cost</th><th class="n">Qty</th><th></th></tr></thead><tbody id="mt_rows"></tbody></table></div>
    <button type="button" class="btn sm" id="mt_add">+ Add item</button>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="mt_ok">${ret ? 'Return to store' : 'Issue to job'}</button></div>`, { wide: true });
  const draw = () => { const st = stockOn($('#mt_d', m.el).value || today());
    $('#mt_rows', m.el).innerHTML = lines.map((l, i) => { const r = st.get(l.itemId), it = items.find(z => z.id === l.itemId);
      const have = l.itemId ? (ret ? (net.get(l.itemId) || 0) : (r ? r.qty : 0)) : '';
      return `<tr data-i="${i}"><td><select data-k="itemId"><option value="">Choose…</option>${choices.map(c => `<option value="${c.id}" ${c.id === l.itemId ? 'selected' : ''}>${esc(c.d.name)}</option>`).join('')}</select></td>
        <td class="n">${l.itemId ? `${fmt(have)} ${esc((it && it.d.unit) || '')}` : ''}</td><td class="n">${r ? fmt(r2(r.avg)) : ''}</td><td class="n"><input data-k="qty" type="number" step="any" min="0" value="${esc(l.qty)}" style="width:90px;text-align:right"></td>
        <td><button type="button" class="btn sm ghost" data-rm="${i}" aria-label="Remove">✕</button></td></tr>`; }).join(''); };
  draw();
  $('#mt_rows', m.el).addEventListener('change', e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; lines[+tr.dataset.i][e.target.dataset.k] = e.target.value; if (e.target.dataset.k === 'itemId') draw(); });
  $('#mt_rows', m.el).addEventListener('input', e => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.dataset.k === 'qty') lines[+tr.dataset.i].qty = e.target.value; });
  $('#mt_rows', m.el).addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; lines.splice(+b.dataset.rm, 1); if (!lines.length) lines.push({ itemId: '', qty: '' }); draw(); });
  $('#mt_d', m.el).onchange = draw;
  $('#mt_add', m.el).onclick = () => { lines.push({ itemId: '', qty: '' }); draw(); };
  $('#mt_ok', m.el).onclick = async () => {
    const date = $('#mt_d', m.el).value; if (!date) return toast('Enter the date.', true);
    const st = stockOn(date), use = lines.filter(l => l.itemId && num(l.qty) > 0); if (!use.length) return toast('Choose an item and a quantity.', true);
    const sum = new Map(); for (const l of use) sum.set(l.itemId, r2((sum.get(l.itemId) || 0) + num(l.qty)));
    for (const [id, q] of sum) { const it = items.find(z => z.id === id), r = st.get(id);
      if (ret && q > (net.get(id) || 0) + 1e-9) return toast(`${it.d.name}: only ${fmt(net.get(id) || 0)} was issued to this job.`, true);
      if (!ret && q > (r ? r.qty : 0) + 1e-9) return toast(`${it.d.name}: only ${fmt(r ? r.qty : 0)} in the store on ${dmy(date)}.`, true); }
    const doc = { type: 'matissue', kind: ret ? 'return' : 'issue', number: nextMat(ret ? 'return' : 'issue'), date, jobOrder: x.id, joNo: x.d.number, project: x.d.project || '', note: clean($('#mt_n', m.el).value),
      lines: use.map(l => { const it = items.find(z => z.id === l.itemId), r = st.get(l.itemId); return { itemId: l.itemId, name: it.d.name, unit: it.d.unit || '', qty: r2(num(l.qty)), rate: r2(r ? r.avg : 0) }; }) };
    try { await saveDoc(newId(), doc, null); m.close(); toast(`${doc.number} saved`); go(`${base()}/job-orders?id=${x.id}`, true); } catch (er) { toast(errMsg(er), true); }
  };
}
async function matDelete(main, x, id) {
  const y = S.co.byId.get(id); if (!y) return;
  if (!(await confirmBox(`Delete ${esc(y.d.number)}? The quantity goes ${y.d.kind === 'return' ? 'back out of' : 'back into'} the store.`, 'Delete', true))) return;
  try { await saveDoc(id, { ...y.d, deleted: true }, y.version); toast(`${y.d.number} deleted`); go(`${base()}/job-orders?id=${x.id}`, true); } catch (er) { toast(errMsg(er), true); }
}
