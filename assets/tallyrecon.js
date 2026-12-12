// Basix: Tally reconciliation (two-way Tally companies). Entries that look like the same invoice entered twice, once in Basix
// and once in Tally (e.g. a bill typed here and the same supplier e-invoice received through Tally as ASP), side by side.
// Keep one: payments, cost centre, project, attachments and notes move to the kept entry, the other is archived (never lost:
// Archived tab, Undo). A Tally entry that pairs with a Basix one waits (dupHold) and does not count until this is decided.
import { S, E, $$, esc, fmt, fdate, toast, errMsg, st, saveDoc, confirmBox } from './core.js';
import { go, base } from './ui.js';

const { num, r2, clean } = E;
const CARRY = ['costCentre', 'project', 'notes', 'attachments'];
const who = () => String((S.user && S.user.email) || '');
const label = x => `${E.TYPES[x.d.type] ? E.TYPES[x.d.type].label : x.d.type} ${x.d.number || ''}`.trim();
const side = x => x.d.source === 'tally' ? 'Tally' : 'Basix';
const sideNote = x => x.d.source === 'tally' ? `${esc((x.d.tally || {}).vchType || 'Voucher')} ${esc((x.d.tally || {}).number || '')}${x.d.dupHold ? ' · on hold' : ''}` : `entered by ${esc(String(x.d.createdBy || '').split('@')[0] || '—')}`;
const accounts = d => d.type === 'purchase' ? E.costSplit(d, num(d.net)).map(([a]) => a).join(', ') : E.incomeSplit(d, num(d.net)).map(([a]) => a).join(', ');
const allocs = id => E.liveDocs(S.co.docs).filter(x => (x.d.type === 'payment' || x.d.type === 'receipt') && (x.d.allocations || []).some(a => a.billId === id));
const paidText = id => { const l = allocs(id); if (!l.length) return '—'; const t = l.reduce((s, x) => s + (x.d.allocations || []).filter(a => a.billId === id).reduce((u, a) => u + num(a.amount), 0), 0); return `${fmt(r2(t))} (${l.map(x => esc(x.d.number || '')).join(', ')})`; };
export const reconOn = (s = st()) => !!(S.admin && s.tallySync && s.tallyTwoWay);
export const openDupCount = () => reconOn() ? E.dupPairs(E.liveDocs(S.co.docs)).length : 0;

function pairHtml(p, i) {
  const { a, b } = p;
  const rows = [
    ['Date', fdate(a.d.date), fdate(b.d.date), a.d.date === b.d.date],
    ['Number', esc(a.d.number || '—'), esc(b.d.number || '—'), E.invKey(a.d.number) === E.invKey(b.d.number)],
    ['Net', fmt(num(a.d.net)), fmt(num(b.d.net)), Math.abs(num(a.d.net) - num(b.d.net)) < 0.01],
    ['VAT', fmt(num(a.d.vat)), fmt(num(b.d.vat)), Math.abs(num(a.d.vat) - num(b.d.vat)) < 0.01],
    ['Total', fmt(num(a.d.total)), fmt(num(b.d.total)), Math.abs(num(a.d.total) - num(b.d.total)) < 0.01],
    [a.d.type === 'purchase' ? 'Cost account' : 'Income account', esc(accounts(a.d)), esc(accounts(b.d)), accounts(a.d) === accounts(b.d)],
    ['Paid / received', paidText(a.id), paidText(b.id), true],
    ['Cost centre', esc(a.d.costCentre || '—'), esc(b.d.costCentre || '—'), (a.d.costCentre || '') === (b.d.costCentre || '')],
  ];
  const diffs = rows.filter(r => !r[3]).length;
  const tKeep = p.mixed ? (b.d.source === 'tally' ? b : a) : null;
  const href = x => `${base()}/${E.TYPES[x.d.type].page}/${x.id}`;
  return `<div class="panel rc" data-i="${i}">
    <div class="rch"><b>${esc(clean(a.d.party))} · ${esc(a.d.number || '')}${E.invKey(a.d.number) !== E.invKey(b.d.number) ? ` vs ${esc(b.d.number || '')}` : ''}</b>
      <span class="badge ${p.strength === 'same' ? 'green' : ''}">${p.strength === 'same' ? 'Same invoice number' : 'Same party and total'}</span>${diffs ? `<span class="badge amber">${diffs} difference${diffs > 1 ? 's' : ''}</span>` : '<span class="badge">Identical</span>'}</div>
    <div class="tablewrap"><table class="rct"><thead><tr><th></th><th><a data-link href="${href(a)}">${side(a)}</a> <span class="muted small">${sideNote(a)}</span></th><th><a data-link href="${href(b)}">${side(b)}</a> <span class="muted small">${sideNote(b)}</span></th></tr></thead>
    <tbody>${rows.map(r => `<tr${r[3] ? '' : ' class="rcd"'}><td class="muted">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn ${tKeep === b ? 'primary' : ''}" data-keep="b">Keep ${side(b)}, archive ${side(a)}</button>
      <button class="btn" data-keep="a">Keep ${side(a)}, archive ${side(b)}</button>
      <button class="btn ghost" data-notdup>Not a duplicate</button></div>
    ${tKeep ? `<p class="small muted" style="margin:6px 0 0">Keeping the Tally e-invoice moves the Basix entry's payments, cost centre, project, attachments and notes onto it. The archived Basix entry is also removed from Tally by the connector.</p>` : ''}</div>`;
}

async function save(x, data) { return saveDoc(x.id, data, x.version); }
/** Keep one entry, archive the other. Payments and allocations move to the kept entry. */
async function keepOne(keep, drop) {
  const moved = [];
  for (const y of allocs(drop.id)) {
    const al = (y.d.allocations || []).map(a => a.billId === drop.id ? { ...a, billId: keep.id, number: keep.d.number || a.number } : a);
    await save(y, { ...y.d, allocations: al }); moved.push(y.id);
  }
  const carried = [];
  const kd = { ...keep.d };
  for (const k of CARRY) {
    const v = drop.d[k]; if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (k === 'attachments') { kd.attachments = [...(kd.attachments || []), ...v.filter(a => !(kd.attachments || []).some(b => b.id === a.id))]; carried.push(k); }
    else if (k === 'notes') { if (!String(kd.notes || '').includes(v)) { kd.notes = [kd.notes, v].filter(Boolean).join(' | '); carried.push(k); } }
    else if (!kd[k]) { kd[k] = v; carried.push(k); }
  }
  delete kd.dupHold;
  kd.dupKept = { other: drop.id, by: who(), at: new Date().toISOString() };
  await save(S.co.byId.get(keep.id) || keep, kd);
  const dd = { ...drop.d, deleted: true, archived: { reason: 'duplicate', keptId: keep.id, by: who(), at: new Date().toISOString(), moved, carried } };
  delete dd.dupHold;
  await save(S.co.byId.get(drop.id) || drop, dd);
  return drop.d.source === 'tally';
}
async function notDup(a, b) {
  for (const [x, y] of [[a, b], [b, a]]) {
    const cur = S.co.byId.get(x.id) || x, d = { ...cur.d, dupOk: [...new Set([...(cur.d.dupOk || []), y.id])] };
    delete d.dupHold; await save(cur, d);
  }
}
async function undo(x) {
  const ar = x.d.archived || {}, keep = S.co.byId.get(ar.keptId);
  for (const id of ar.moved || []) {
    const y = S.co.byId.get(id); if (!y) continue;
    await save(y, { ...y.d, allocations: (y.d.allocations || []).map(a => a.billId === ar.keptId ? { ...a, billId: x.id, number: x.d.number || a.number } : a) });
  }
  const d = { ...x.d }; delete d.deleted; delete d.archived;
  if (d.source === 'tally') d.dupHold = true;
  await save(x, d);
  if (keep) { const kd = { ...keep.d }; delete kd.dupKept; if (kd.source === 'tally') kd.dupHold = true; await save(keep, kd); }
}

export function renderTallyRecon(main, query) {
  const b = base(), tab = query.get('tab') === 'archived' ? 'archived' : 'open';
  if (!reconOn()) { main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Tally reconciliation</h1></div></div><div class="note">Available for companies with <b>Two-way</b> switched on in <a data-link href="${b}/settings">Settings → Tally</a> (firm staff only).</div>`; return; }
  const pairs = E.dupPairs(E.liveDocs(S.co.docs));
  const arch = S.co.docs.filter(x => x.d && x.d.deleted === true && x.d.archived && x.d.archived.reason === 'duplicate').sort((p, q) => String(q.d.archived.at).localeCompare(String(p.d.archived.at)));
  const heldVat = r2(E.liveDocs(S.co.docs).filter(x => x.d.dupHold).reduce((s, x) => s + num(x.d.vat), 0));
  const month = new Date().toISOString().slice(0, 7);
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Tally reconciliation</h1><p class="muted small">Entries that look like the same invoice entered twice: once in Basix and once in Tally (for example a bill typed here and the same supplier e-invoice received through Tally). Keep the right one; the other is archived.</p></div></div>
    <div class="figs"><div class="fig"><div class="v ${pairs.length ? 'neg' : ''}">${pairs.length}</div><div class="l">Possible duplicates</div></div>
      <div class="fig"><div class="v">${fmt(heldVat)}</div><div class="l">VAT on hold</div></div>
      <div class="fig"><div class="v">${arch.filter(x => String(x.d.archived.at).startsWith(month)).length}</div><div class="l">Resolved this month</div></div></div>
    <div class="row noprint" style="gap:6px;margin:10px 0"><a data-link class="btn sm ${tab === 'open' ? 'primary' : ''}" href="${b}/tally-recon">To check (${pairs.length})</a><a data-link class="btn sm ${tab === 'archived' ? 'primary' : ''}" href="${b}/tally-recon?tab=archived">Archived (${arch.length})</a></div>
    <div id="rcl">${tab === 'open'
      ? (pairs.length ? pairs.map(pairHtml).join('') : '<div class="note">No possible duplicates. Every invoice is in Basix once.</div>')
      : (arch.length ? `<div class="tablewrap"><table><thead><tr><th>Archived entry</th><th>Date</th><th>Party</th><th class="r">Total</th><th>Kept instead</th><th>By</th><th></th></tr></thead><tbody>${arch.map(x => { const k = S.co.byId.get(x.d.archived.keptId); return `<tr><td>${side(x)}: ${esc(label(x))}${x.d.source === 'tally' ? '<div class="small neg">Cancel this voucher in Tally as well.</div>' : ''}</td><td>${fdate(x.d.date)}</td><td>${esc(clean(x.d.party))}</td><td class="r">${fmt(num(x.d.total))}</td><td>${k ? `<a data-link href="${b}/${E.TYPES[k.d.type].page}/${k.id}">${side(k)}: ${esc(label(k))}</a>` : '—'}</td><td class="small">${esc(String(x.d.archived.by || '').split('@')[0])}<div class="muted">${fdate(String(x.d.archived.at).slice(0, 10))}</div></td><td><button class="btn sm" data-undo="${esc(x.id)}">Undo</button></td></tr>`; }).join('')}</tbody></table></div>` : '<div class="note">Nothing archived yet.</div>')}</div>`;

  $$('.rc', main).forEach(card => {
    const p = pairs[+card.dataset.i];
    card.addEventListener('click', async e => {
      const btn = e.target.closest('button'); if (!btn) return;
      try {
        if (btn.hasAttribute('data-notdup')) {
          if (!await confirmBox(`Treat ${side(p.a)} ${label(p.a)} and ${side(p.b)} ${label(p.b)} as two different invoices? Both will count.`)) return;
          btn.disabled = true; await notDup(p.a, p.b); toast('Marked as two different invoices.');
        } else if (btn.dataset.keep) {
          const keep = btn.dataset.keep === 'a' ? p.a : p.b, drop = keep === p.a ? p.b : p.a;
          if (!await confirmBox(`Keep ${side(keep)} ${label(keep)} and archive ${side(drop)} ${label(drop)}?${allocs(drop.id).length ? ' Its payments move to the kept entry.' : ''}`)) return;
          btn.disabled = true;
          const tallySideArchived = await keepOne(keep, drop);
          toast(tallySideArchived ? `Kept the Basix entry. Cancel ${(drop.d.tally || {}).vchType || 'the voucher'} ${(drop.d.tally || {}).number || ''} in Tally as well.` : 'Kept. The archived entry is removed from Tally on the next upload.');
        }
        go(`${b}/tally-recon`, true);
      } catch (err) { btn.disabled = false; toast(errMsg(err), true); }
    });
  });
  $$('[data-undo]', main).forEach(btn => btn.addEventListener('click', async () => {
    const x = S.co.byId.get(btn.dataset.undo); if (!x) return;
    if (!await confirmBox(`Bring back ${side(x)} ${label(x)}? The pair goes back to the To check list.`)) return;
    try { btn.disabled = true; await undo(x); toast('Brought back.'); go(`${b}/tally-recon?tab=archived`, true); }
    catch (err) { btn.disabled = false; toast(errMsg(err), true); }
  }));
}
