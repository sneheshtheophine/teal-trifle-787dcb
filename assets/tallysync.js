// Basix: status of the automatic upload to Tally (written by the Tally connector on the office PC).
import { S, sb, E, $, $$, esc, fdate, toast, errMsg, st, ctx } from './core.js';
import { base, go } from './ui.js';

export const tallyOn = (s = st()) => !!s.tallySync && !!String(s.tallyCompany || '').trim();
let cache = { key: '', at: 0, map: new Map() };
export async function loadSync(force) {
  if (!force && cache.key === S.co.key && Date.now() - cache.at < 15000) return cache.map;
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('tally_sync').select('item,version,status,in_tally,message,updated_at').eq('register_key', S.co.key).range(from, from + 999);
    if (error) return new Map();
    out.push(...data); if (data.length < 1000) break;
  }
  cache = { key: S.co.key, at: Date.now(), map: new Map(out.map(r => [r.item, r])) };
  return cache.map;
}
const hm = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
let beatCache = { at: 0, row: null };
async function lastBeat() {
  if (!S.admin) return null;                       // only firm staff can see the Tally PC's reports
  if (Date.now() - beatCache.at < 20000) return beatCache.row;
  const { data } = await sb.from('tally_sync').select('item,message,updated_at,version').eq('register_key', '_connector').order('updated_at', { ascending: false }).limit(1);
  beatCache = { at: Date.now(), row: (data || [])[0] || null };
  return beatCache.row;
}
const PER_ENTRY_MS = 250;   // measured pace of one voucher into TallyPrime, with margin
/** Estimated time the waiting entries reach Tally, or null when unknown. */
export async function eta(waiting) {
  const b = await lastBeat(); if (!b) return null;
  const next = Date.parse(b.updated_at) + (b.version || 5) * 60000;
  if (Date.now() - next > 3 * 60000) return null;               // connector late: no promise
  return new Date(Math.max(next, Date.now() + 30000) + waiting * PER_ENTRY_MS);
}
/** "Tally: last upload 11:13, next upload about 11:18." */
export async function timingHtml(waiting = 0) {
  if (!tallyOn()) return '';
  const b = await lastBeat();
  const btn = waiting ? ' <button type="button" class="btn sm" data-sendnow>Send to Tally now</button>' : '';
  if (!S.admin) return `<div class="note tnote small">Sent to Tally (${esc(st().tallyCompany)}) automatically every few minutes while the office Tally PC is on.${waiting ? ` ${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} waiting.` : ''}${btn}</div>`;
  if (!b) return `<div class="note err tnote small">Tally: the connector on the Tally PC has not reported yet. Start it there (double-click <b>start</b>).</div>`;
  const last = new Date(b.updated_at), next = new Date(last.getTime() + (b.version || 5) * 60000), late = Date.now() - next.getTime() > 3 * 60000;
  const problem = /^Problem/.test(b.message || '');
  if (late) return `<div class="note err tnote small">Tally: last upload ${hm(last)} from ${esc(b.item)}. Nothing since, so the connector or the Tally PC is off. Check the black window on that PC.</div>`;
  const done = waiting ? await eta(waiting) : null;
  return `<div class="note ${problem ? 'warn' : ''} tnote small">Tally (${esc(st().tallyCompany)}): last upload <b>${hm(last)}</b>, next upload about <b>${hm(next)}</b>.${waiting ? ` <b>${waiting}</b> ${waiting === 1 ? 'entry' : 'entries'} waiting, expected in Tally by about <b>${hm(done)}</b>.` : ' Everything is in Tally.'}${problem ? '' : btn}${problem ? ' Last run reported: ' + esc((b.message || '').replace(/^Problem:\s*/, '')) : ''}</div>`;
}

/** waiting | sent | error | '' (not in scope) */
export function stateOf(x, map, s = st()) {
  if (!tallyOn(s) || !E.TYPES[x.d.type] || !E.TYPES[x.d.type].tally) return '';
  if (x.d.source === 'tally') return 'fromtally';
  if (s.tallyFrom && (x.d.date || '') < s.tallyFrom) return '';
  const r = map.get(x.id);
  if (!r) return 'waiting';
  if (r.status === 'error') return 'error';
  return r.status === 'sent' && r.version === x.version ? 'sent' : 'waiting';
}
export const badgeHtml = (k, r, when) => k === 'sent' ? '<span class="badge green" title="In Tally">Tally ✓</span>'
  : k === 'error' ? `<span class="badge red" title="${esc((r && r.message) || '')}">Tally error</span>`
  : k === 'fromtally' ? '<span class="badge blue" title="Made in Tally and brought into Basix by the Tally connector">From Tally</span>'
  : k === 'waiting' ? `<span class="badge" title="Goes to Tally on the next upload">To Tally${when ? ' ~' + hm(when) : ''}</span>` : '';

/** Adds Tally badges to register rows (rows carry data-href ending in the entry id). */
export async function decorateList(main) {
  if (!tallyOn()) return;
  const map = await loadSync();
  const waiting = ctx().acc.filter(x => stateOf(x, map) === 'waiting').length;   // whole company, oldest first
  const [line, when] = await Promise.all([timingHtml(waiting), waiting ? eta(waiting) : null]);
  const tw = main.querySelector('.tablewrap'); if (tw && line && !main.querySelector('.tnote')) tw.insertAdjacentHTML('beforebegin', line);
  $$('tr[data-href]', main).forEach(tr => {
    const id = tr.dataset.href.split('/').pop(), x = S.co.byId.get(id); if (!x) return;
    const k = stateOf(x, map); if (!k) return;
    const cell = tr.querySelector('td:last-child'); if (cell && !cell.querySelector('.tbadge')) cell.insertAdjacentHTML('afterbegin', `<span class="tbadge">${badgeHtml(k, map.get(id), when)} </span>`);
  });
}
/** Note at the top of an entry that is already in Tally. */
export async function formNote(main, id) {
  if (!tallyOn()) return;
  const x0f = S.co.byId.get(id);
  if (x0f && x0f.d.source === 'tally') { const h = $('#fw', main); if (h) h.querySelector('.pagehead').insertAdjacentHTML('afterend', `<div class="note">This entry was made in Tally (${esc(st().tallyCompany)}${x0f.d.tally && x0f.d.tally.vchType ? ', ' + esc(x0f.d.tally.vchType) + ' ' + esc(x0f.d.tally.number || '') : ''}) and comes into Basix automatically. Change or delete it in Tally: the next upload brings the change here. A change saved here is not sent back to Tally.</div>`); return; }
  const map = await loadSync();
  const x0 = S.co.byId.get(id), waiting = x0 && stateOf(x0, map) === 'waiting' ? 1 : 0;
  const line = await timingHtml(waiting);
  const r = map.get(id);
  const host = $('#fw', main); if (!host) return;
  if (!r || (r.status === 'sent' && r.version !== (S.co.byId.get(id) || {}).version)) { if (line) host.querySelector('.pagehead').insertAdjacentHTML('afterend', line.replace('tnote', 'tnote') ); return; }
  const html = r.status === 'error' ? `<div class="note err">Tally refused this entry: ${esc(r.message || '')}. Fix it here or in Tally; it is retried on the next upload.</div>`
    : r.in_tally ? `<div class="note">This entry is already in Tally (${esc(st().tallyCompany)}). Saving a change updates it in Tally automatically. If Tally has already issued its e-invoice, Tally will refuse the change: use a credit note instead.</div>` : '';
  if (html) host.querySelector('.pagehead').insertAdjacentHTML('afterend', html);
}
/** Panel on the Export to Tally page. */
export async function autoPanel(el) {
  const s = st(), b = base();
  if (!tallyOn(s)) { el.innerHTML = `<div class="panel"><h2>Automatic upload</h2><p>Off for this company. Switch on <b>Send to Tally automatically</b> in <a data-link href="${b}/settings">Settings</a> and enter the company name exactly as it appears in Tally.</p></div>`; return; }
  const map = await loadSync(true), list = ctx().acc;
  const st2 = list.map(x => ({ x, k: stateOf(x, map) })).filter(r => r.k);
  const n = k => st2.filter(r => r.k === k).length;
  const errs = st2.filter(r => r.k === 'error'), led = [...map.entries()].filter(([k, r]) => k.startsWith('L:') && r.status === 'error');
  let beat = null; if (S.admin) { const { data } = await sb.from('tally_sync').select('item,message,updated_at').eq('register_key', '_connector').order('updated_at', { ascending: false }).limit(1); beat = data && data[0]; }
  const age = beat ? (Date.now() - Date.parse(beat.updated_at)) / 60000 : null;
  const tline = await timingHtml(n('waiting'));
  el.innerHTML = `<div class="panel"><h2>Automatic upload to “${esc(s.tallyCompany)}”</h2>${tline}
    ${beat ? `<p class="small ${age > 20 || /Problem/.test(beat.message) ? 'neg' : 'muted'}">Tally connector on ${esc(beat.item)}: ${esc(beat.message || '')}, ${age < 1 ? 'just now' : Math.round(age) + ' min ago'}${age > 20 ? '. It has not reported for a while: check the Tally PC.' : ''}</p>` : S.admin ? '<p class="small neg">No Tally connector has reported yet. Set it up on the Tally PC.</p>' : ''}
    <div class="figs"><div class="fig"><div class="v">${n('sent')}</div><div class="l">In Tally</div></div><div class="fig"><div class="v">${n('waiting')}</div><div class="l">Waiting for next upload</div></div><div class="fig"><div class="v ${errs.length ? 'neg' : ''}">${errs.length + led.length}</div><div class="l">Refused by Tally</div></div>${s.tallyTwoWay ? `<div class="fig"><div class="v">${n('fromtally')}</div><div class="l">Brought in from Tally</div></div>` : ''}</div>
    ${errs.length || led.length ? `<div class="tablewrap"><table><thead><tr><th>Entry</th><th>Date</th><th>Tally says</th></tr></thead><tbody>
      ${led.map(([k, r]) => `<tr><td>Ledger</td><td></td><td class="wrap">${esc(r.message || '')}</td></tr>`).join('')}
      ${errs.map(({ x }) => `<tr><td><a data-link href="${b}/${E.TYPES[x.d.type].page}/${x.id}">${E.TYPES[x.d.type].label} ${esc(x.d.number || '')}</a></td><td>${fdate(x.d.date)}</td><td class="wrap">${esc((map.get(x.id) || {}).message || '')}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    <p class="small muted">Entries from ${s.tallyFrom ? fdate(s.tallyFrom) : 'all dates'} go to Tally about every 5 minutes while the Tally PC is on. Edits update the same voucher; deletions remove it.${s.tallyTwoWay ? ` Two-way is on: entries made in Tally in the last ${Number(s.tallyPullDays) || 60} days (such as purchase e-invoices received through Tally) come into Basix on the same upload; purchase bills arrive as purchases, other vouchers as journals.` : ''}</p></div>`;
}

/* "Send to Tally now": the connector on the Tally PC checks for this every 15 seconds. */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-sendnow]'); if (!b || !S.co) return;
  b.disabled = true; b.textContent = 'Asking the Tally PC…';
  const { error } = await sb.rpc('ezb_tally_send_now', { k: S.co.key });
  if (error) { b.disabled = false; b.textContent = 'Send to Tally now'; return toast(errMsg(error), true); }
  b.textContent = 'Sending…'; toast('The Tally PC will send within about 15 seconds.');
  const key = S.co.key, page = location.pathname + location.search;
  setTimeout(() => { cache.at = 0; beatCache.at = 0; if (S.co && S.co.key === key && location.pathname + location.search === page && !S.dirty && !document.querySelector('.overlay')) go(page, true); }, 25000);
});
