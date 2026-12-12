// Partner divisions: each partner's profit, the combined figures, partners' capital and current accounts,
// and what one partner owes the other for shared 50/50 costs.
import { S, E, $, esc, fmt, fdate, today, coName, ctxFor, partnerList, partnerName, partnerAcc, st } from './core.js';
import { periodBar, bindPeriod, base, go } from './ui.js';

const { r2, keyOf } = E;
export function renderPartners(main) {
  const P = S.period, mine = S.co.partner, list = partnerList(), views = mine ? [mine] : [...list.map(p => p.code), ''];
  document.title = `Partners | ${coName()} | Basix`;
  const C = new Map(views.map(v => [v, ctxFor(v)]));
  const pl = new Map(views.map(v => [v, E.profitAndLoss(C.get(v), P.from, P.to)]));
  const bal = new Map(views.map(v => [v, E.ledgerBalances(C.get(v), '', P.to)]));
  const head = v => v ? esc(partnerName(v)) : 'Combined';
  const tagMode = !!st().partnerDefault;   // tags (Great Fuel): people plus a Company column; nothing shared 50/50
  const inP = d => (!P.from || d.date >= P.from) && (!P.to || d.date <= P.to);
  const tot = (v, t) => r2(C.get(v).acc.filter(x => x.d.type === t && !x.d.isReturn && inP(x.d)).reduce((s, x) => s + E.num(x.d.net != null ? x.d.net : x.d.total), 0));
  const waiting = () => {   // entries and invoice lines whose tag is still to be decided
    const L = [];
    for (const x of S.co.docs) { const d = x.d; if (!d || d.deleted === true || !E.TYPES[d.type]) continue;
      if (d.partner === 'TBD') L.push([x, d.total]);
      else if (d.partner === 'MIX' && (d.items || []).some(l => !l.partner || l.partner === 'TBD')) L.push([x, r2((d.items || []).filter(l => !l.partner || l.partner === 'TBD').reduce((s, l) => s + E.num(l.amount), 0))]); }
    L.sort((a, b) => String(b[0].d.date).localeCompare(String(a[0].d.date)));
    return `<h2>Waiting for a tag (${L.length})</h2>${L.length ? `<p class="small muted">Counted under ${esc(partnerName(st().partnerDefault))} until you choose the person. Open the entry and set the tag.</p><div class="tablewrap"><table><thead><tr><th>Date</th><th>Entry</th><th>Party</th><th class="n">Amount to tag</th></tr></thead><tbody>${L.map(([x, a]) => `<tr class="click" data-href="${base()}/${E.TYPES[x.d.type].page}/${x.id}"><td>${fdate(x.d.date)}</td><td>${esc(E.TYPES[x.d.type].label)} ${esc(x.d.number || '')}</td><td>${esc(x.d.party || '')}</td><td class="n">${fmt(E.num(a))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Every entry has its tag.</p>'}`;
  };
  const row = (label, f, cls = '') => `<tr class="${cls}"><td>${label}</td>${views.map(v => `<td class="n">${fmt(f(v))}</td>`).join('')}</tr>`;
  const close = (v, name) => { const b = bal.get(v).get(keyOf(name)); return b ? r2(-b.close) : 0; };   // credit balance shown positive
  const owe = list.filter(p => !mine || p.code === mine).map(p => { const o = list.find(q => q.code !== p.code); if (!o) return '';
    const b = bal.get(p.code) && bal.get(p.code).get(keyOf(partnerAcc(o.code))); const v = b ? r2(b.close) : 0;
    return Math.abs(v) < 0.005 ? `<li>${esc(p.name)} and ${esc(o.name)}: nothing owed for shared costs.</li>` : `<li><b>${esc(v > 0 ? o.name : p.name)}</b> owes <b>${esc(v > 0 ? p.name : o.name)}</b> AED ${fmt(Math.abs(v))} for shared costs.</li>`; });
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Partners</h1><p>${esc(coName())} · ${mine ? `your books (${esc(partnerName(mine))})` : 'each partner and combined'} · ${P.from ? fdate(P.from) : 'start'} to ${fdate(P.to || today())}</p></div></div>
    <div class="noprint">${periodBar()}</div>
    <h2>Profit and loss</h2>
    <div class="tablewrap"><table><thead><tr><th></th>${views.map(v => `<th class="n">${head(v)}</th>`).join('')}</tr></thead><tbody>
      ${row('Revenue', v => pl.get(v).revenue)}${row('Direct costs', v => pl.get(v).direct)}${row('<b>Gross profit</b>', v => pl.get(v).gross, 'sub')}
      ${tagMode ? row('Sales invoices (before VAT)', v => tot(v, 'sales')) + row('Purchase bills (before VAT)', v => tot(v, 'purchase')) : ''}
      ${row('Other income', v => pl.get(v).otherInc)}${row('Indirect expenses', v => pl.get(v).indirect)}${row('<b>Net profit</b>', v => pl.get(v).net, 'sub')}
    </tbody></table></div>
    ${tagMode ? '' : `<h2>Partners' accounts</h2>`}
    ${tagMode ? '' : `<div class="tablewrap"><table><thead><tr><th>Partner</th><th class="n">Capital account</th><th class="n">Current account</th><th class="n">Profit (this period)</th></tr></thead><tbody>
      ${list.filter(p => !mine || p.code === mine).map(p => `<tr><td><b>${esc(p.name)}</b></td><td class="n">${fmt(close(p.code, `${p.name} - Capital`))}</td><td class="n">${fmt(close(p.code, `${p.name} - Current account`))}</td><td class="n">${fmt(pl.get(p.code).net)}</td></tr>`).join('')}
    </tbody></table></div>`}
    ${tagMode ? waiting() : `<h2>Shared 50/50 costs</h2><ul>${owe.join('')}</ul>`}
    <p class="small muted">${mine ? 'Your reports (P&L, balance sheet, ledgers, VAT figures) show only your books, with your half of shared costs.' : 'Every report can be shown for one partner or combined: choose "Books" in the top bar.'} Capital and current account openings are entered by the office.</p>`;
  bindPeriod(main, () => renderPartners(main));
  main.querySelectorAll('tr[data-href]').forEach(tr => tr.onclick = () => go(tr.dataset.href));
}
