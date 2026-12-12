// Basix: UAE e-invoicing readiness and the Tally (ASP) pipeline.
// The firm sends each client's sales invoices from Basix to TallyPrime (the Tally connector); Tally, as the
// Accredited Service Provider, sends them as e-invoices and receives the suppliers' e-invoices, which come back
// to Basix through the two-way connector. This module draws:
//   • the "E-invoicing" view of the firm's master register (all clients), and
//   • the "E-invoicing" card on a client's own dashboard — only for companies the firm has switched on (settings.einvOn).
import { S, sb, E, $, $$, esc, fdate, today, toast, modal, errMsg, st, einvOn } from './core.js';
import { base } from './ui.js';
import { loadSync, stateOf, tallyOn } from './tallysync.js';

// Ministerial Decision 244 of 2025: phases, last day to appoint an ASP, go-live
export const PHASES = {
  p1: { label: 'Phase 1', long: 'Phase 1 · revenue AED 50M or more', asp: '2026-10-30', live: '2027-01-01' },
  p2: { label: 'Phase 2', long: 'Phase 2 · revenue under AED 50M', asp: '2027-03-31', live: '2027-07-01' },
  gov: { label: 'Government', long: 'Government entity', asp: '2027-03-31', live: '2027-10-01' },
  vol: { label: 'Voluntary', long: 'Voluntary (early start)', asp: '', live: '' },
  out: { label: 'Out of scope', long: 'Out of scope', asp: '', live: '' },
};
export const ASP_TALLY = 'Tally Software Solutions FZCO';
const MAX_DAYS = 14;   // e-invoice to be issued and sent within 14 business days (calendar days used here, to stay on the safe side)
const days = d => d ? Math.round((Date.parse(today()) - Date.parse(String(d).slice(0, 10))) / 864e5) : null;
const until = d => d ? Math.round((Date.parse(d) - Date.parse(today())) / 864e5) : null;
const agoTime = t => { if (!t) return ''; const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

/** readiness steps of one company (settings row from the registry) */
export function steps(s) {
  const ph = PHASES[s.einvPhase];
  return [
    ['Switched on', !!s.einvOn, 'switch on'],
    ['Phase known', !!ph, 'set the phase'],
    ['ASP appointed', !!s.einvAsp, 'appoint the ASP'],
    ['Peppol ID', !!String(s.sellerEaddr || '').trim(), 'add the Peppol ID'],
    ['Seller ID', !!String(s.sellerEid || '').trim(), 'add the seller ID'],
    ['Tally company linked', !!s.tallySync && !!String(s.tallyCompany || '').trim(), 'link the Tally company'],
    ['Two-way sync on', !!s.tallyTwoWay, 'turn on two-way sync'],
  ];
}
const readyOf = s => { const x = steps(s); return { done: x.filter(y => y[1]).length, of: x.length, missing: x.filter(y => !y[1]).map(y => y[0]), next: (x.find(y => !y[1]) || [])[2] || '' }; };
/** connector heartbeat: { ok, late, text } */
export function beatState(b) {
  if (!b) return { ok: false, text: 'Not reported yet', late: true };
  const next = Date.parse(b.updated_at) + (Number(b.version) || 5) * 60000, late = Date.now() - next > 3 * 60000, problem = /^Problem/.test(b.message || '');
  return { ok: !late && !problem, late, problem, text: late ? `Offline · last report ${agoTime(b.updated_at)}` : problem ? `Problem · ${agoTime(b.updated_at)}` : `Online · ${agoTime(b.updated_at)}` };
}

/* ---------------- firm master register: E-invoicing view ---------------- */
/** ctx: { regs, shown, settingsOf(key), sumOf(key), beat, statusBar(), avOf, initials } */
export function einvKpis(c) {
  const on = c.regs.filter(r => c.settingsOf(r.key).einvOn);
  const ready = on.filter(r => { const x = readyOf(c.settingsOf(r.key)); return x.done === x.of; }).length;
  let late = 0, lateN = 0, errs = 0, rej = 0;
  for (const r of on) { const s = c.settingsOf(r.key), x = c.sumOf(r.key); if (!s.tallySync) continue; const d = days(x.oldest_waiting);
    if (Number(x.out_waiting) && d >= 3) { late++; lateN += Number(x.out_waiting); } errs += Number(x.sync_errors || 0); rej += Number(x.einv_rejected || 0); }
  const bs = beatState(c.beat);
  const next = on.map(r => PHASES[c.settingsOf(r.key).einvPhase]).filter(Boolean).flatMap(p => [[p.asp, 'Appoint ASP'], [p.live, 'Go-live']]).filter(([d]) => d && d >= today()).sort((a, b) => a[0].localeCompare(b[0]))[0];
  const card = (l, v, sub, col) => `<div class="mr-kpi" style="--k:${col}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  return card('In e-invoicing', `${on.length}<span class="of"> / ${c.regs.length}</span>`, 'clients switched on', '#1F5A74')
    + card('Fully ready', `${ready}<span class="of"> / ${on.length}</span>`, on.length - ready ? `${on.length - ready} still to set up` : 'all set up', ready === on.length && on.length ? '#2E7D32' : '#B47A0C')
    + card('Waiting 3+ days', late ? `<span class="warnt">${late}</span>` : '0', late ? `${lateN} invoices not yet in Tally` : 'nothing overdue', late ? '#B47A0C' : '#2E7D32')
    + card('Errors / rejected', errs + rej ? `<span class="neg">${errs + rej}</span>` : '0', `${errs} Tally sync · ${rej} e-invoice`, errs + rej ? '#A8322A' : '#2E7D32')
    + card('Tally connector', `<span class="${bs.ok ? '' : 'neg'}" style="font-size:19px">${bs.ok ? '● Online' : bs.late ? '● Offline' : '● Problem'}</span>`, esc(c.beat ? `${c.beat.item || 'Tally PC'} · ${agoTime(c.beat.updated_at)}` : 'no report yet'), bs.ok ? '#2E7D32' : '#A8322A')
    + card('Next deadline', next ? fdate(next[0]) : '—', next ? `${next[1]} · ${until(next[0])} days left` : 'none for clients switched on', '#6C63FF');
}
export function einvTable(c) {
  const f = document.getElementById('mfilt'); if (f) f.innerHTML = c.statusBar();
  const rows = c.shown.map(r => {
    const s = c.settingsOf(r.key), x = c.sumOf(r.key), ph = PHASES[s.einvPhase], rd = readyOf(s), on = !!s.einvOn, tl = !!s.tallySync && !!String(s.tallyCompany || '').trim();
    const w = Number(x.out_waiting || 0), od = days(x.oldest_waiting), err = Number(x.sync_errors || 0);
    const pct = Math.round(rd.done / rd.of * 100);
    const phaseCell = ph ? `<span class="ei-ph ph-${s.einvPhase}">${ph.label}</span>${ph.live ? `<div class="k">ASP by ${fdate(ph.asp)} · live ${fdate(ph.live)}</div>` : ''}` : '<span class="muted small">Not set</span>';
    const aspCell = s.einvAsp ? `<div class="ei-ok">✓ ${esc(s.einvAsp === 'tally' ? 'Tally' : s.einvAspName || 'Other ASP')}</div><div class="k">${s.sellerEaddr ? 'Peppol ' + esc(s.sellerEaddr) : '<span class="warnt">Peppol ID missing</span>'}</div>`
      : ph && ph.asp ? `<div class="${until(ph.asp) < 30 ? 'neg' : 'warnt'}">Not appointed</div><div class="k">${until(ph.asp) >= 0 ? until(ph.asp) + ' days left' : 'deadline passed'}</div>` : '<span class="muted small">—</span>';
    const tallyCell = tl ? `<div class="nm1">${esc(s.tallyCompany)}</div><div class="k">${s.tallyTwoWay ? 'Two-way' : 'One-way (to Tally)'} · ${x.last_sync ? agoTime(x.last_sync) : 'no sync yet'}</div>` : '<span class="muted small">Not linked</span>';
    const waitCell = !tl ? '<span class="muted">—</span>' : w ? `<span class="badge ${od >= 10 ? 'red' : od >= 3 ? 'amber' : ''}">${w} waiting</span><div class="k">oldest ${od} day${od === 1 ? '' : 's'}${od >= MAX_DAYS ? ' · over 14' : ''}</div>` : '<span class="badge green">All sent</span>';
    const einvCell = Number(x.einv_sent || 0) || Number(x.einv_rejected || 0) ? `${Number(x.einv_sent || 0)} sent${Number(x.einv_rejected || 0) ? ` · <span class="neg">${x.einv_rejected} rejected</span>` : ''}` : '<span class="muted small">—</span>';
    return `<tr class="click${on ? '' : ' ei-off'}" data-href="/r/${r.key}" data-find="${esc((r.name + ' ' + r.key + ' ' + (c.groupOf(r.key) || '') + ' ' + (s.tallyCompany || '') + ' ' + (s.sellerEaddr || '')).toLowerCase())}">
      <td><div class="mr-co"><span class="mr-av" style="--av:${c.avOf(r.name)}" aria-hidden="true">${esc(c.initials(r.name))}</span><div><div class="nm">${esc(r.name)}</div><div class="k">${on ? 'E-invoicing on' : 'Not switched on'}${c.groupOf(r.key) ? ' · ' + esc(c.groupOf(r.key)) : ''}</div></div></div></td>
      <td><div class="ei-bar" title="${rd.missing.length ? 'Missing: ' + esc(rd.missing.join(', ')) : 'Ready'}"><span style="width:${pct}%;background:${pct === 100 ? '#2E7D32' : pct >= 50 ? '#B47A0C' : '#A8322A'}"></span></div><div class="k">${rd.done}/${rd.of}${rd.next ? ' · next: ' + esc(rd.next) : ' · ready'}</div></td>
      <td>${phaseCell}</td><td>${aspCell}</td><td>${tallyCell}</td><td>${waitCell}</td>
      <td class="n">${err ? `<span class="neg">${err}</span>` : '0'}</td>
      <td class="n">${Number(x.out_period || 0).toLocaleString()}</td><td>${einvCell}</td><td class="n">${Number(x.received_period || 0).toLocaleString()}</td>
      <td><div class="mr-act"><button class="btn sm${rd.done === rd.of ? '' : ' primary'}" data-einv="${r.key}">${on ? 'Set up' : 'Switch on'}</button></div></td></tr>`;
  }).join('');
  return `<div class="tablewrap mr-wrap"><table class="mr-t ei-t"><thead><tr><th>Company</th><th>Readiness</th><th>Phase</th><th>ASP / Peppol</th><th>Tally company</th><th>To Tally</th><th class="n">Sync errors</th><th class="n">Sales invoices</th><th>E-invoices</th><th class="n">Received</th><th></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="11" class="muted" style="text-align:center;padding:28px">No companies with this status.</td></tr>'}</tbody></table></div>
    <p class="mr-note">"To Tally" counts sales invoices not yet uploaded to the client's Tally company; each must reach the customer as an e-invoice within ${MAX_DAYS} business days. "Sales invoices", "E-invoices" and "Received" (suppliers' e-invoices brought back from Tally) cover the dates above. E-invoice status fills in once the connector reports it from Tally.</p>`;
}
/** set-up dialog for one company: saved into its registry settings */
export function einvDialog(key, name, cur, after) {
  const s = cur || {};
  const m = modal(`<h2 style="margin-top:0">E-invoicing · ${esc(name)}</h2>
    <label class="check" style="margin-bottom:10px"><input type="checkbox" id="ei_on" ${s.einvOn ? 'checked' : ''}> Include this company in e-invoicing — shows the E-invoicing card on its dashboard and turns on the e-invoice (PINT AE) fields on its sales invoices</label>
    <div class="grid">
      <label class="f">Phase<select id="ei_ph"><option value="">Choose…</option>${Object.entries(PHASES).map(([k, p]) => `<option value="${k}" ${s.einvPhase === k ? 'selected' : ''}>${esc(p.long)}${p.live ? ` (live ${fdate(p.live)})` : ''}</option>`).join('')}</select></label>
      <label class="f">Accredited Service Provider<select id="ei_asp"><option value="">Not appointed yet</option><option value="tally" ${s.einvAsp === 'tally' ? 'selected' : ''}>${ASP_TALLY}</option><option value="other" ${s.einvAsp === 'other' ? 'selected' : ''}>Other ASP</option></select></label>
      <label class="f" id="ei_on_w" style="${s.einvAsp === 'other' ? '' : 'display:none'}">Other ASP name<input id="ei_aspn" value="${esc(s.einvAspName || '')}"></label>
      <label class="f">Appointed on (EmaraTax)<input type="date" id="ei_aspd" value="${esc(s.einvAspDate || '')}"></label>
      <label class="f">Peppol ID (seller electronic address)<span class="hint">0235 + TRN, confirmed after EmaraTax registration</span><input id="ei_pep" value="${esc(s.sellerEaddr || '')}" placeholder="e.g. 0235:1000xxxxxxxxxxx"></label>
      <label class="f">Seller legal registration ID<span class="hint">trade licence no. (or EID / passport)</span><input id="ei_eid" value="${esc(s.sellerEid || '')}"></label>
      <label class="f full">Note<input id="ei_note" value="${esc(s.einvNote || '')}" placeholder="e.g. waiting for EmaraTax login from client"></label>
    </div>
    <div class="note small" style="margin-top:10px">Tally company: <b>${esc(s.tallyCompany || 'not linked')}</b> · ${s.tallySync ? (s.tallyTwoWay ? 'two-way sync on' : 'one-way (Basix → Tally)') : 'Tally upload off'}. Set these in the company's <a data-link href="/r/${esc(key)}/tally">Settings → Tally</a>.</div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ei_save">Save</button></div>`, { wide: true });
  $('#ei_asp', m.el).onchange = e => { $('#ei_on_w', m.el).style.display = e.target.value === 'other' ? '' : 'none'; };
  $('#ei_save', m.el).onclick = async () => {
    const pep = $('#ei_pep', m.el).value.trim();
    const patch = { einvOn: $('#ei_on', m.el).checked, einvPhase: $('#ei_ph', m.el).value, einvAsp: $('#ei_asp', m.el).value, einvAspName: $('#ei_asp', m.el).value === 'other' ? $('#ei_aspn', m.el).value.trim() : '', einvAspDate: $('#ei_aspd', m.el).value, sellerEaddr: pep, sellerEid: $('#ei_eid', m.el).value.trim(), einvNote: $('#ei_note', m.el).value.trim() };
    if (!s.id) return toast('This company has no settings yet. Open it once, then try again.', true);
    const b = $('#ei_save', m.el); b.disabled = true;
    const { error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: key, p_path: 'registry', p_id: s.id, p_patch: patch });
    if (error) { b.disabled = false; return toast(errMsg(error), true); }
    Object.assign(s, patch); m.close(); toast('E-invoicing details saved'); if (after) after();
  };
}

/* ---------------- client dashboard card ---------------- */
export async function einvClientCard(el) {
  if (!el || !einvOn() || !st().einvPhase) return;
  const s = st(), b = base(), ph = PHASES[s.einvPhase], P = S.period, inP = d => (!P.from || d >= P.from) && (!P.to || d <= P.to);
  const docs = E.liveDocs(S.co.docs).filter(x => x.d.approval !== 'pending' && x.d.approval !== 'rejected');
  const sales = docs.filter(x => x.d.type === 'sales' && x.d.source !== 'tally');
  const map = tallyOn() ? await loadSync() : new Map();
  let wait = 0, err = 0, sent = 0, oldest = '';
  for (const x of sales) { const k = stateOf(x, map); if (k === 'waiting') { wait++; if (!oldest || (x.d.date || '') < oldest) oldest = x.d.date || ''; } else if (k === 'error') err++; else if (k === 'sent' && inP(x.d.date || '')) sent++; }
  const einvSent = sales.filter(x => ['sent', 'accepted', 'delivered'].includes(x.d.einvStatus) && inP(x.d.date || '')).length, rej = sales.filter(x => ['rejected', 'failed'].includes(x.d.einvStatus)).length;
  const recv = docs.filter(x => x.d.type === 'purchase' && x.d.source === 'tally' && inP(x.d.date || '')).length, od = days(oldest);
  const tile = (l, v, sub, cls = '') => `<div class="ei-tile ${cls}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  el.innerHTML = `<div class="panel ei-card"><div class="row" style="align-items:center;gap:8px;margin-bottom:10px"><h2 style="margin:0">E-invoicing</h2>
      ${ph ? `<span class="ei-ph ph-${s.einvPhase}">${ph.label}</span>` : ''}<span class="grow"></span>
      <span class="small muted">${s.einvAsp ? `ASP: ${esc(s.einvAsp === 'tally' ? ASP_TALLY : s.einvAspName || 'appointed')}` : '<span class="warnt">ASP not appointed yet</span>'}${s.sellerEaddr ? ` · Peppol ${esc(s.sellerEaddr)}` : ''}</span></div>
    ${ph && ph.live && ph.live > today() ? `<p class="small muted" style="margin:0 0 10px">${ph.long}: appoint the ASP by <b>${fdate(ph.asp)}</b>, e-invoicing starts <b>${fdate(ph.live)}</b> (${until(ph.live)} days).</p>` : ''}
    <div class="ei-tiles">
      ${tile('Sent to Tally', sent, 'sales invoices, dates above')}
      ${tile('Waiting', wait, wait ? `oldest ${od} day${od === 1 ? '' : 's'} · limit ${MAX_DAYS}` : 'nothing waiting', wait && od >= 10 ? 'bad' : wait && od >= 3 ? 'warn' : '')}
      ${tile('Errors', err + rej, `${err} upload · ${rej} e-invoice rejected`, err + rej ? 'bad' : '')}
      ${tile('E-invoices sent', einvSent || '—', 'as reported by Tally')}
      ${tile('Received from suppliers', recv, 'e-invoices brought back as bills')}
    </div>
    ${wait || err ? `<div class="row" style="gap:8px;margin-top:10px"><a class="btn sm" data-link href="${b}/sales">Open sales invoices</a>${err ? `<a class="btn sm" data-link href="${b}/tally">See upload errors</a>` : ''}</div>` : ''}
    ${!tallyOn() ? '<p class="small muted" style="margin:10px 0 0">The Tally upload is not switched on for this company yet.</p>' : ''}</div>`;
}
