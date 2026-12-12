// Voucher approval: when switched on in Settings, every new or changed receipt, payment, journal and contra
// stays "Pending" (and out of the books) until every approver login listed in Settings has approved it.
// Each approval is kept on the voucher under its own key ("apr:<email>"), so two people approving at once
// cannot overwrite each other. The rules for saving are in core.js (stampApproval).
import { S, sb, E, $, $$, esc, fmt, fdate, toast, modal, confirmBox, errMsg, st, saveSettings, patchDoc, coName,
  APPROVE_TYPES, approversOf, aprKey, approvalState } from './core.js';
import { base, go } from './ui.js';

const me = () => String(S.user.email || '').toLowerCase();
const nowIso = () => new Date().toISOString();
const entered = d => d.createdBy || ((d.edits || [])[0] || {}).by || '';
export const needsAll = d => !!d.approveAll && APPROVE_TYPES.includes(d.type);
/** may this login approve vouchers? (full-company logins that are listed as approvers) */
export const canApprove = () => !!S.co && !S.co.rpOnly && !S.co.driver && !S.co.ownership && approversOf().includes(me());
/** vouchers still pending */
export const pendingAll = () => E.liveDocs(S.co.docs).filter(x => needsAll(x.d) && x.d.approval === 'pending');
/** vouchers waiting for this login's approval */
export const waitingForMe = () => pendingAll().filter(x => approvalState(x.d).need.includes(me()));

/** badge in lists: "Pending 1 of 3 approved", plus who entered it */
export function listBadge(d) {
  const by = entered(d), who = by ? `<div class="small muted">by ${esc(by)}</div>` : '';
  if (!needsAll(d)) return who;
  const a = approvalState(d), n = (d.approvers || []).length;
  if (d.approval === 'approved') return ` <span class="badge green">Approved</span>${who}`;
  if (d.approval === 'rejected') return ` <span class="badge red" title="${esc(d.rejectedReason || '')}">Rejected</span>${who}`;
  return ` <span class="badge amber" title="Waiting for ${esc(a.need.join(', '))}">Pending ${a.done.length} of ${n}</span>${who}`;
}

export async function approveVoucher(id) {
  try {
    let x = await patchDoc(id, { [aprKey(me())]: nowIso(), ...(S.co.byId.get(id).d.approval === 'rejected' ? { approval: 'pending', rejectedReason: null, rejectedBy: null, rejectedAt: null } : {}) });
    if (approvalState(x.d).all && x.d.approval !== 'approved') x = await patchDoc(id, { approval: 'approved', approvedAt: nowIso(), reviewed: true });
    toast(x.d.approval === 'approved' ? 'Approved by everyone: it now counts in the books' : `Approved. Still waiting for ${approvalState(x.d).need.join(', ')}`);
    return true;
  } catch (e) { toast(errMsg(e), true); return false; }
}
// an approver left the list in Settings: the voucher can be marked approved once all remaining approvers have
async function finishVoucher(id) {
  try { await patchDoc(id, { approval: 'approved', approvedAt: nowIso(), reviewed: true }); toast('Approved: it now counts in the books'); return true; }
  catch (e) { toast(errMsg(e), true); return false; }
}
export function rejectVoucher(id) {
  return new Promise(res => {
    const m = modal(`<h2>Reject this voucher</h2><label class="f">Reason<input id="rjr" autofocus placeholder="e.g. amount does not match the bank"></label>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn danger" id="rjgo">Reject</button></div>`);
    m.el.closest('.overlay').addEventListener('click', e => { if (e.target.closest('[data-close]')) res(false); });
    $('#rjgo', m.el).onclick = async () => {
      const r = $('#rjr', m.el).value.trim(); if (!r) return toast('Write the reason.', true);
      try { await patchDoc(id, { approval: 'rejected', rejectedReason: r, rejectedBy: me(), rejectedAt: nowIso() }); m.close(); toast('Rejected. It stays out of the books.'); res(true); }
      catch (e) { toast(errMsg(e), true); }
    };
  });
}

/** note at the top of a saved voucher: who entered it, who approved, who still has to */
export function approvalBox(d) {
  if (!needsAll(d)) return '';
  const a = approvalState(d), mine = canApprove(), live = approversOf();
  const stillNeed = a.need.filter(e => live.includes(e));
  const list = (d.approvers || []).map(e => `<li>${esc(e)}: ${a.done.includes(e) ? `<span class="badge green">Approved</span> <span class="small muted">${esc(fdate(String(d[aprKey(e)] || '').slice(0, 10)))}</span>` : live.includes(e) ? '<span class="badge amber">Waiting</span>' : '<span class="badge">No longer an approver</span>'}</li>`).join('');
  const btns = mine && d.approval !== 'approved' ? `${a.need.includes(me()) || d.approval === 'rejected' ? '<button type="button" class="btn sm primary" id="apyes">Approve</button> ' : ''}${!stillNeed.length && d.approval === 'pending' ? '<button type="button" class="btn sm primary" id="apfin">Mark approved</button> ' : ''}${d.approval === 'pending' ? '<button type="button" class="btn sm danger" id="apno">Reject</button>' : ''}` : '';
  const head = d.approval === 'approved' ? `<b>Approved by every approver</b>${d.approvedAt ? ` on ${fdate(d.approvedAt.slice(0, 10))}` : ''}. It counts in the books.`
    : d.approval === 'rejected' ? `<b>Rejected</b> by ${esc(d.rejectedBy || '')}: ${esc(d.rejectedReason || 'no reason given')}. It stays out of the books.`
    : `<b>Pending:</b> ${a.done.length} of ${(d.approvers || []).length} approved. It counts in the books only after every approver has approved it.`;
  return `<div class="note ${d.approval === 'approved' ? '' : d.approval === 'rejected' ? 'err' : 'warn'}">${head}${entered(d) ? ` Entered by <b>${esc(entered(d))}</b>.` : ''}
    <ul style="margin:8px 0 ${btns ? '10px' : '0'}">${list}</ul>${btns}</div>`;
}
export function bindApprovalBox(root, id, redraw) {
  const y = $('#apyes', root), f = $('#apfin', root), n = $('#apno', root);
  if (y) y.onclick = async () => { if (await approveVoucher(id)) redraw(); };
  if (f) f.onclick = async () => { if (await finishVoucher(id)) redraw(); };
  if (n) n.onclick = async () => { if (await rejectVoucher(id)) redraw(); };
}

/** Approvals page: every pending or rejected voucher */
export function renderApprovals(main) {
  document.title = `Approvals | ${coName()} | Basix`;
  const list = E.liveDocs(S.co.docs).filter(x => needsAll(x.d) && x.d.approval !== 'approved')
    .sort((a, b) => (a.d.approval === 'rejected') - (b.d.approval === 'rejected') || (a.d.date || '').localeCompare(b.d.date || ''));
  const ap = approversOf(), mine = canApprove(), wait = waitingForMe().length;
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Voucher approvals</h1><p>${esc(coName())}${mine && wait ? ` <span class="badge amber">${wait} waiting for you</span>` : ''}</p></div>
    <div class="row"><a class="btn" data-link href="${base()}/settings#approvals">Approval settings</a></div></div>
    ${!ap.length ? '<div class="note warn">Voucher approval is switched off. Switch it on in Settings → Voucher approval.</div>'
      : `<p class="muted">Receipts, payments, journals and contra entries count in the books only after all ${ap.length} approvers have approved them: ${esc(ap.join(', '))}.${mine ? '' : ' Your login is not an approver, so it can only view this list.'}</p>`}
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th class="n">Amount</th><th>Entered by</th><th>Approved by</th><th>Waiting for</th><th></th></tr></thead><tbody>
    ${list.map(x => { const d = x.d, T = E.TYPES[d.type], a = approvalState(d), amt = E.num(d.total) || E.r2((d.lines || []).reduce((s, l) => s + E.num(l.debit), 0));
      return `<tr><td class="nowrap">${fdate(d.date)}</td><td class="click" data-go="${base()}/${T.page}/${x.id}"><b>${esc(T.label)} ${esc(d.number || '')}</b></td>
        <td class="wrap">${esc(d.party || d.account || d.description || '')}${d.cashAccount ? `<br><span class="small muted">${esc(d.cashAccount)}</span>` : ''}</td><td class="n">${fmt(amt)}</td>
        <td class="small">${esc(entered(d))}${d.createdAt ? `<br><span class="muted">${esc(fdate(d.createdAt.slice(0, 10)))}</span>` : ''}</td>
        <td class="small">${esc(a.done.join(', ')) || '<span class="muted">nobody yet</span>'}</td>
        <td class="small">${d.approval === 'rejected' ? `<span class="badge red">Rejected</span> ${esc(d.rejectedReason || '')}` : esc(a.need.join(', '))}</td>
        <td class="nowrap">${mine && (a.need.includes(me()) || d.approval === 'rejected') ? `<button class="btn sm primary" data-ap="${x.id}">Approve</button> ` : ''}${mine && d.approval === 'pending' && !a.need.filter(e => ap.includes(e)).length ? `<button class="btn sm primary" data-fin="${x.id}">Mark approved</button> ` : ''}${mine && d.approval === 'pending' ? `<button class="btn sm danger" data-rj="${x.id}">Reject</button>` : ''}</td></tr>`; }).join('')
      || '<tr><td colspan="8" class="muted">Nothing is waiting for approval.</td></tr>'}</tbody></table></div>`;
  $$('[data-go]', main).forEach(el => el.onclick = () => go(el.dataset.go));
  $$('[data-ap]', main).forEach(b => b.onclick = async () => { b.disabled = true; if (await approveVoucher(b.dataset.ap)) renderApprovals(main); else b.disabled = false; });
  $$('[data-fin]', main).forEach(b => b.onclick = async () => { b.disabled = true; if (await finishVoucher(b.dataset.fin)) renderApprovals(main); else b.disabled = false; });
  $$('[data-rj]', main).forEach(b => b.onclick = async () => { if (await rejectVoucher(b.dataset.rj)) renderApprovals(main); });
}

/** Settings panel (full-company logins): switch approval on and choose the approver logins */
export async function approvalSettings(main) {
  const box = document.createElement('div'); box.className = 'panel'; box.id = 'approvals';
  main.appendChild(box);
  box.innerHTML = '<h2>Voucher approval</h2><p class="muted">Loading…</p>';
  // the company's full-company logins (the database shows the list to the firm; otherwise type the logins)
  let logins = [];
  try {
    const { data, error } = await sb.from('members').select('email,role').eq('register_key', S.co.key);
    if (!error) logins = (data || []).filter(m => m.email && !['van', 'plate', 'receipts'].includes(m.role)).map(m => m.email.toLowerCase());
  } catch (_) { /* typed by hand */ }
  const cur = st().approveAll || {}, on = !!cur.on;
  const chosen = new Set(on ? approversOf() : logins.length ? logins : [me()]);
  const all = [...new Set([...logins, ...chosen])].sort();
  box.innerHTML = `<h2>Voucher approval</h2>
    <p class="small muted">When this is on, every new or changed receipt, payment, journal and contra entry, from any login, shows <b>Pending</b> and stays out of the books until <b>every</b> approver below has approved it. Saving a voucher counts as the saver’s own approval. Changing a voucher needs everyone’s approval again. Vouchers saved before this was switched on are not affected. Pending vouchers are listed under <b>Approvals</b> in the menu.</p>
    <label class="check"><input type="checkbox" id="apon" ${on ? 'checked' : ''}> Vouchers need approval from every approver</label>
    <div id="apwho" style="margin-top:10px">
      <div class="small muted" style="margin-bottom:6px">Approvers (full-company logins)</div>
      <div id="aplist">${all.map(e => `<label class="check" style="display:block"><input type="checkbox" data-ap="${esc(e)}" ${chosen.has(e) ? 'checked' : ''}> ${esc(e)}</label>`).join('')}</div>
      <div class="row" style="margin-top:8px"><input id="apadd" type="email" placeholder="Add a login’s email" style="max-width:300px"><button type="button" class="btn sm" id="apaddb">Add</button></div>
    </div>
    <div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="apsave">Save voucher approval</button></div>`;
  const add = () => {
    const v = $('#apadd', box).value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('Type the login’s email address.', true);
    if (!$(`[data-ap="${CSS.escape(v)}"]`, box)) $('#aplist', box).insertAdjacentHTML('beforeend', `<label class="check" style="display:block"><input type="checkbox" data-ap="${esc(v)}" checked> ${esc(v)}</label>`);
    $('#apadd', box).value = '';
  };
  $('#apaddb', box).onclick = add;
  $('#apadd', box).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  $('#apsave', box).onclick = async () => {
    const turnOn = $('#apon', box).checked, approvers = $$('[data-ap]', box).filter(c => c.checked).map(c => c.dataset.ap);
    if (turnOn && !approvers.length) return toast('Tick at least one approver.', true);
    if (turnOn && !(await confirmBox(`From now on, receipts, payments, journals and contra entries count in the books only after all ${approvers.length} approvers have approved them:<br><b>${approvers.map(esc).join('<br>')}</b>`, 'Switch on'))) return;
    try {
      await saveSettings({ ...st(), approveAll: { on: turnOn, approvers, changedAt: nowIso(), changedBy: me() } });
      toast(turnOn ? 'Voucher approval is on' : 'Voucher approval is off');
      box.remove(); approvalSettings(main);
    } catch (e) { toast(errMsg(e), true); }
  };
  if (location.hash === '#approvals') box.scrollIntoView();
}
