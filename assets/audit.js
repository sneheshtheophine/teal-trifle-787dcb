// Audit trail: who entered and who changed each entry (stamped by the database), the change log
// of one entry (History) and the company's Activity screen. Set up by supabase-setup/5_audit_trail.sql.
import { S, sb, E, $, $$, esc, fmt, fdate, modal, errMsg, download, coName } from './core.js';
import { base, go, tableCsv } from './ui.js';

const PAGE = 200;
const ACTIONS = { created: ['Entered', 'green'], changed: ['Changed', ''], deleted: ['Deleted', 'red'], restored: ['Restored', 'amber'], removed: ['Removed', 'red'] };
const KINDS = { ...Object.fromEntries(Object.entries(E.TYPES).map(([k, v]) => [k, v.label])), item: 'Item', document: 'Document', settings: 'Settings', party: 'Customer / supplier' };
const FIELDS = {
  date: 'Date', number: 'Number', party: 'Party', account: 'Ledger', total: 'Amount', net: 'Net', vat: 'VAT', rate: 'VAT rate',
  mode: 'Mode', cashAccount: 'Cash / bank account', description: 'Description', items: 'Lines', lines: 'Ledger lines',
  allocations: 'Settled against', against: 'Against', attachments: 'Attachments', status: 'Status', reviewed: 'Reviewed', reviewedBy: 'Reviewed by',
  deleted: 'Deleted', approval: 'Approval', costCentre: 'Cost centre', partyTrn: 'Party TRN', refNo: 'Reference', dueDate: 'Due date',
  name: 'Name', saleRate: 'Sale rate', purchaseRate: 'Purchase rate', unit: 'Unit',
  legalName: 'Legal name', tradeName: 'Trade name', trn: 'TRN', address: 'Address', emirate: 'Emirate', country: 'Country', phone: 'Phone',
  email: 'Email', contact: 'Contact person', termsDays: 'Payment terms (days)', creditLimit: 'Credit limit', openDate: 'Opening balance date', side: 'Customer / supplier',
};
const NOT_SET_UP = /doc_changes|does not exist|schema cache/i;
const setupNote = () => `<div class="note warn">The audit trail is not switched on yet. Run <b>supabase-setup/5_audit_trail.sql</b> in Supabase → SQL Editor, then reload this page.</div>`;

/** may this login read the change log? (the database enforces the same rule) */
export const canAudit = () => !!S.co && !S.co.driver && !S.co.rpOnly && !S.co.ownership && !S.co.supOnly && !S.co.leadsOnly && !S.co.tsOnly;

const localIso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const whenLocal = iso => { const d = new Date(iso); return isNaN(d) ? esc(iso || '') : `${fdate(localIso(d))} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };

/** "Entered by … | Last changed by …" under a saved entry */
export function whoLine(d) {
  const ed = d.edits || [];
  const by = d.createdBy || (ed.length && d.createdAt && ed[0].at === d.createdAt ? ed[0].by : '');
  const upBy = d.updatedBy || (ed.length ? ed[ed.length - 1].by : '');
  const parts = [];
  parts.push(by ? `Entered by <b>${esc(by)}</b>${d.createdAt ? ' on ' + whenLocal(d.createdAt) : ''}` : d.createdAt ? `Entered on ${whenLocal(d.createdAt)}` : '');
  if (d.updatedAt && d.updatedAt !== d.createdAt) parts.push(`Last changed${upBy ? ` by <b>${esc(upBy)}</b>` : ''} on ${whenLocal(d.updatedAt)}`);
  return parts.filter(Boolean).join(' | ');
}

/* ---------------- showing a change ---------------- */
function val(k, v) {
  if (v == null || v === '') return '<span class="muted">empty</span>';
  if (k === 'deleted' || k === 'reviewed') return v === true ? 'Yes' : 'No';
  if (k === 'date' || k === 'dueDate' || k === 'openDate') return fdate(v);
  if (typeof v === 'number') return fmt(v);
  if (Array.isArray(v)) {
    if (k === 'items') return v.length ? v.map(l => `${esc(l.description || '')} ${l.qty !== '' && l.qty != null ? '× ' + esc(l.qty) : ''} = ${fmt(+l.amount || 0)}`).join('<br>') : '<span class="muted">none</span>';
    if (k === 'lines') return v.length ? v.map(l => `${esc(l.account || '')} ${+l.debit ? 'Dr ' + fmt(+l.debit) : 'Cr ' + fmt(+l.credit || 0)}`).join('<br>') : '<span class="muted">none</span>';
    if (k === 'allocations') return v.length ? v.map(a => `${esc(a.number || '')} (${fmt(+a.amount || 0)})`).join(', ') : '<span class="muted">none</span>';
    if (k === 'attachments') return v.length ? v.map(a => esc(a.name || 'file')).join(', ') : '<span class="muted">none</span>';
    return esc(v.length + ' item' + (v.length === 1 ? '' : 's'));
  }
  if (typeof v === 'object') return esc(JSON.stringify(v).slice(0, 200));
  const s = String(v);
  return /^data:/.test(s) ? 'image' : esc(s.length > 200 ? s.slice(0, 200) + '…' : s);
}
const label = k => FIELDS[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
function diffHtml(c) {
  if (c.action === 'created') return '<span class="muted">New entry</span>';
  if (c.action === 'removed') return '<span class="muted">Removed from the database</span>';
  const ch = Object.entries(c.changed || {}).filter(([k]) => k !== 'deleted');
  if (!ch.length) return '';
  return `<table class="diff"><tbody>${ch.map(([k, v]) => `<tr><th>${esc(label(k))}</th><td class="from">${val(k, v.from)}</td><td>→</td><td class="to">${val(k, v.to)}</td></tr>`).join('')}</tbody></table>`;
}
const fieldList = c => c.action === 'changed' ? Object.keys(c.changed || {}).map(label).join(', ') : '';
const actBadge = a => { const [t, cls] = ACTIONS[a] || [a, '']; return `<span class="badge ${cls}">${esc(t)}</span>`; };
const entryLink = c => {
  const T = E.TYPES[c.doc_type], what = `${esc(KINDS[c.doc_type] || c.doc_type || 'Entry')} ${esc(c.doc_number || '')}`;
  return T && S.co.byId.has(c.doc_id) && c.path !== 'registry' ? `<a data-link data-close href="${base()}/${T.page}/${encodeURIComponent(c.doc_id)}">${what}</a>` : what;
};

/* ---------------- History of one entry ---------------- */
export async function showHistory(id) {
  const x = S.co.byId.get(id); if (!x) return;
  const T = E.TYPES[x.d.type] || { label: 'Entry' };
  const m = modal(`<h2 style="margin-top:0">History of ${esc(T.label.toLowerCase())} ${esc(x.d.number || '')}</h2><div id="hbody"><p class="muted">Loading…</p></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`, { wide: true });
  const { data, error } = await sb.from('doc_changes').select('*').eq('register_key', S.co.key).eq('doc_id', id).order('changed_at', { ascending: false }).limit(500);
  const body = $('#hbody', m.el); if (!body) return;
  if (error) { body.innerHTML = NOT_SET_UP.test(error.message || '') ? setupNote() : `<div class="note err">${esc(errMsg(error))}</div>`; return; }
  const rows = data || [];
  const older = !rows.some(c => c.action === 'created') ? (x.d.edits || []).slice().reverse() : [];
  body.innerHTML = `<p class="small">${whoLine(x.d) || 'No record of who entered this entry.'}</p>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>
      ${rows.map(c => `<tr><td class="nowrap">${whenLocal(c.changed_at)}</td><td>${esc(c.user_email || '')}</td><td>${actBadge(c.action)}</td><td>${diffHtml(c)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">No changes recorded since the audit trail was switched on.</p>'}
    ${older.length ? `<h3>Earlier saves</h3><p class="muted small">Recorded before the audit trail was switched on: who saved, not what changed.</p>
      <ul class="small">${older.map(e => `<li>${whenLocal(e.at)}, ${esc(e.by || '')}</li>`).join('')}</ul>` : ''}`;
}

/* ---------------- Activity screen ---------------- */
const A = { from: '', to: '', who: '', kind: '', act: '' };
export async function renderActivity(main) {
  if (!canAudit()) return go(base(), true);
  document.title = `Activity | ${coName()} | Basix`;
  const t = new Date(), iso = d => localIso(d);
  if (!A.from && !A.to) { A.from = iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 30)); A.to = iso(t); }
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Activity</h1><p>${esc(coName())} | who entered, changed or deleted what, newest first</p></div>
    <div class="row"><button class="btn sm" id="acsv">Download CSV</button><button class="btn sm" onclick="window.print()">Print</button></div></div>
  <div class="period noprint">
    <label class="f">From<input type="date" id="af" value="${esc(A.from)}"></label>
    <label class="f">To<input type="date" id="at" value="${esc(A.to)}"></label>
    <label class="f">Login<input id="aw" list="dl-who" value="${esc(A.who)}" placeholder="Everyone"></label>
    <label class="f">Entry<select id="ak"><option value="">All entries</option>${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${A.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <label class="f">What<select id="aa"><option value="">Everything</option>${Object.entries(ACTIONS).map(([k, [l]]) => `<option value="${k}" ${A.act === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
  </div>
  <div class="printhead"><div class="cn">${esc(coName())}</div><div><b>Activity</b> | ${fdate(A.from)} to ${fdate(A.to)}</div></div>
  <div id="abody"><p class="muted">Loading…</p></div><datalist id="dl-who"></datalist>`;
  const apply = () => { A.from = $('#af', main).value; A.to = $('#at', main).value; A.who = $('#aw', main).value.trim(); A.kind = $('#ak', main).value; A.act = $('#aa', main).value; load(main, true); };
  for (const id of ['af', 'at', 'ak', 'aa', 'aw']) $('#' + id, main).onchange = apply;
  $('#acsv', main).onclick = () => { const tb = $('#abody table', main); if (tb) download(`activity-${S.co.key}-${A.from || 'start'}-${A.to || 'today'}.csv`, tableCsv(tb), 'text/csv'); };
  load(main, true);
}
let rowsNow = [];
async function load(main, fresh) {
  const body = $('#abody', main); if (!body) return;
  if (fresh) rowsNow = [];
  let q = sb.from('doc_changes').select('*').eq('register_key', S.co.key);
  if (A.from) q = q.gte('changed_at', new Date(A.from + 'T00:00:00').toISOString());
  if (A.to) q = q.lt('changed_at', new Date(new Date(A.to + 'T00:00:00').getTime() + 864e5).toISOString());
  if (A.who) q = q.ilike('user_email', `%${A.who.replace(/[%_]/g, '')}%`);
  if (A.kind) q = q.eq('doc_type', A.kind);
  if (A.act) q = q.eq('action', A.act);
  if (rowsNow.length) q = q.lt('id', rowsNow[rowsNow.length - 1].id);
  const { data, error } = await q.order('id', { ascending: false }).limit(PAGE);
  if (error) { body.innerHTML = NOT_SET_UP.test(error.message || '') ? setupNote() : `<div class="note err">${esc(errMsg(error))}</div>`; return; }
  rowsNow.push(...(data || []));
  const dl = $('#dl-who', main); if (dl) dl.innerHTML = [...new Set(rowsNow.map(c => c.user_email).filter(Boolean))].sort().map(e => `<option value="${esc(e)}">`).join('');
  body.innerHTML = rowsNow.length ? `<div class="tablewrap"><table class="activity"><thead><tr><th>When</th><th>Login</th><th>What</th><th>Entry</th><th>Party</th><th class="n">Amount</th><th>Fields changed</th><th class="noprint"></th></tr></thead><tbody>
      ${rowsNow.map((c, i) => `<tr><td class="nowrap">${whenLocal(c.changed_at)}</td><td class="wrap">${esc(c.user_email || '')}</td><td>${actBadge(c.action)}</td><td>${entryLink(c)}</td><td class="wrap">${esc(c.party || '')}</td><td class="n">${c.amount != null ? fmt(c.amount) : ''}</td><td class="wrap small">${esc(fieldList(c))}</td>
        <td class="noprint">${c.action === 'changed' || c.action === 'removed' ? `<button class="btn sm ghost" data-det="${i}">Details</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted small">${rowsNow.length} change${rowsNow.length === 1 ? '' : 's'} shown.</p>
    ${data.length === PAGE ? '<button class="btn noprint" id="amore">Show older</button>' : ''}`
    : '<p class="muted">Nothing was entered or changed in these dates.</p>';
  const more = $('#amore', body); if (more) more.onclick = () => { more.disabled = true; load(main, false); };
  $$('[data-det]', body).forEach(b => b.onclick = () => {
    const c = rowsNow[+b.dataset.det];
    const snap = c.action === 'removed' && c.snapshot ? `<table class="diff"><tbody>${Object.entries(c.snapshot).filter(([k]) => FIELDS[k]).map(([k, v]) => `<tr><th>${esc(label(k))}</th><td>${val(k, v)}</td></tr>`).join('')}</tbody></table>` : '';
    modal(`<h2 style="margin-top:0">${entryLink(c)}</h2><p class="small">${actBadge(c.action)} by <b>${esc(c.user_email || '')}</b> on ${whenLocal(c.changed_at)}</p>${snap || diffHtml(c)}
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`, { wide: true });
  });
}
