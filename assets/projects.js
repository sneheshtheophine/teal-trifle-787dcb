// Sales → Projects: one line per project, gathered from the estimations, quotations, job orders and invoices that name it,
// with the costs of the job orders (purchase bills and expense payments tagged to them, and LPOs still open).
// Nothing is stored here; a project is the "Project" name typed on those entries.
import { S, E, $, $$, esc, fmt, fdate, coName } from './core.js';
import { go, base } from './ui.js';
import { jobCosts } from './joborders.js';

const { num, r2, clean, keyOf } = E;
const live = () => E.liveDocs(S.co.docs);

function gather() {
  const P = new Map(), jo2p = new Map();
  const get = (name, party) => { const k = keyOf(name); if (!P.has(k)) P.set(k, { name: clean(name), party: clean(party || ''), est: [], quo: [], jo: [], inv: [], costs: 0, lpoOpen: 0, last: '' }); const p = P.get(k); if (!p.party && party) p.party = clean(party); return p; };
  for (const x of live()) { const d = x.d; if (!clean(d.project)) continue;
    const bucket = { estimate: 'est', quotation: 'quo', joborder: 'jo', sales: 'inv' }[d.type]; if (!bucket) continue;
    const p = get(d.project, d.party); p[bucket].push(x); if ((d.date || '') > p.last) p.last = d.date || '';
    if (d.type === 'joborder') jo2p.set(x.id, p); }
  for (const x of live()) { const d = x.d, p = d.jobOrder && jo2p.get(d.jobOrder);
    if (d.type === 'lpo' && d.status !== 'Cancelled' && jo2p.get(d.deliverTo)) jo2p.get(d.deliverTo).lpoOpen = r2(jo2p.get(d.deliverTo).lpoOpen + num(d.net)); }
  for (const [jid, p] of jo2p) p.costs = r2(p.costs + jobCosts(jid).reduce((t, r) => t + r.amount, 0));
  // staff accommodation charged to the project (journals posted from the accommodation company, marked accr)
  for (const x of live()) { const d = x.d; if (d.type !== 'journal' || !d.accr || !clean(d.project)) continue; const p = get(d.project, '');
    p.accom = (p.accom || []).concat([x]); p.costs = r2(p.costs + num(d.net)); if ((d.date || '') > p.last) p.last = d.date || ''; }
  return [...P.values()].sort((a, b) => b.last.localeCompare(a.last));
}
const sum = (xs, k = 'net') => r2(xs.reduce((t, x) => t + num(x.d[k] != null ? x.d[k] : x.d.total), 0));
function stage(p) {
  if (p.jo.some(j => /closed|complete/i.test(j.d.status || '')) && !p.jo.some(j => !/closed|complete|cancel/i.test(j.d.status || ''))) return ['Completed', 'green'];
  if (p.jo.length) return ['Job order', ''];
  if (p.quo.length) return ['Quoted', 'amber'];
  if (!p.est.length && !p.inv.length) return ['Costs only', ''];
  return ['Estimated', ''];
}

export function renderSalesProjects(main, query) {
  document.title = `Projects | ${coName()} | Basix`;
  const all = gather(), k = query.get('p');
  if (k) { const p = all.find(x => keyOf(x.name) === k); if (p) return projectPage(main, p); }
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Projects</h1><p>${esc(coName())} · each project with its estimations, quotations, job orders, invoices and costs</p></div></div>
    ${all.length ? `<div class="tablewrap"><table><thead><tr><th>Project</th><th>Customer</th><th>Stage</th><th class="n">Quoted</th><th class="n">Invoiced</th><th class="n">Costs</th><th class="n">Margin</th><th>Last entry</th></tr></thead><tbody>
      ${all.map(p => { const [s, c] = stage(p), inv = sum(p.inv), q = sum(p.quo); return `<tr class="click" data-go="${base()}/projects?p=${encodeURIComponent(keyOf(p.name))}"><td><b>${esc(p.name)}</b></td><td>${esc(p.party)}</td><td><span class="badge ${c}">${s}</span></td><td class="n">${fmt(q)}</td><td class="n">${fmt(inv)}</td><td class="n">${fmt(p.costs)}</td><td class="n ${inv - p.costs < 0 ? 'neg' : ''}">${fmt(r2(inv - p.costs))}</td><td class="nowrap">${p.last ? fdate(p.last) : ''}</td></tr>`; }).join('')}
      </tbody></table></div><p class="small muted">Amounts before VAT. Costs are purchase bills and expense payments tagged to the project's job orders.</p>`
      : '<div class="note">No projects yet. Type a <b>Project</b> name on an estimation, quotation, job order or invoice and it appears here.</div>'}`;
  $$('[data-go]', main).forEach(r => r.onclick = () => go(r.dataset.go));
}

function projectPage(main, p) {
  const [s, c] = stage(p), inv = sum(p.inv);
  const block = (title, xs, href, extra = () => '') => xs.length ? `<h2>${title} (${xs.length})</h2><div class="tablewrap"><table><tbody>${xs.sort((a, b) => (a.d.date || '').localeCompare(b.d.date || '')).map(x => `<tr><td><a data-link href="${href(x)}">${esc(x.d.number || '')}</a></td><td class="nowrap">${fdate(x.d.date)}</td><td>${esc(x.d.status || '')}</td><td class="n">${fmt(num(x.d.net != null ? x.d.net : x.d.total))}</td>${extra(x)}</tr>`).join('')}</tbody></table></div>` : '';
  const costs = p.jo.flatMap(j => jobCosts(j.id).map(r => r.x));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>${esc(p.name)} <span class="badge ${c}">${s}</span></h1><p>${esc(p.party)}</p></div><div class="row"><a class="btn ghost" data-link href="${base()}/projects">All projects</a></div></div>
    <div class="figs"><div class="fig"><div class="v">${fmt(sum(p.quo))}</div><div class="l">Quoted</div></div><div class="fig"><div class="v">${fmt(inv)}</div><div class="l">Invoiced</div></div><div class="fig"><div class="v">${fmt(p.costs)}</div><div class="l">Costs</div></div><div class="fig"><div class="v">${fmt(r2(inv - p.costs))}</div><div class="l">Margin</div></div>${p.lpoOpen ? `<div class="fig"><div class="v">${fmt(p.lpoOpen)}</div><div class="l">On LPO (ordered)</div></div>` : ''}</div>
    ${block('Estimations', p.est, x => `${base()}/estimates?id=${x.id}`)}${block('Quotations', p.quo, x => `${base()}/quotations/${x.id}`)}
    ${block('Job orders', p.jo, x => `${base()}/job-orders?id=${x.id}`)}${block('Invoices', p.inv, x => `${base()}/sales/${x.id}`)}
    ${block('Costs (bills and payments)', costs, x => `${base()}/${x.d.type === 'purchase' ? 'purchases' : 'payments'}/${x.id}`)}
    ${block('Staff accommodation', p.accom || [], x => `${base()}/journals/${x.id}`)}`;
}
