// Van sales report, daily and monthly. A van login sees only its own van; office logins choose any van (or all vans).
// Daily: sales by payment type, stock (opening, loaded, sold, returned to store, short) per product, credit sales by
// customer, cash to hand over, and for the office the cash actually handed over and the cash short or excess.
// Monthly: one line per day with the same totals, plus product totals for the month.
import { S, sb, E, $, $$, esc, fmt, today, toast, errMsg, ctx, vatReg, coName } from './core.js';
import { vansOf, driverVan, vanLabel, posPath, receiptsFor, loadSheetsFor, queued, handoverBlock, bindHandover } from './vans.js';

const { num, r2, keyOf } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const MODES = [['Cash', 'Cash'], ['', 'Credit'], ['Card', 'Card'], ['Bank transfer', 'Bank transfer']];
const modeOf = d => d.mode || '';
const pad = n => String(n).padStart(2, '0');

async function fetchRange(type, from, to, code) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    let q = sb.from('docs').select('id,data').eq('register_key', S.co.key).eq('path', posPath()).eq('data->>type', type).gte('data->>date', from).lte('data->>date', to);
    if (code) q = q.eq('data->>van', code);
    const { data, error } = await q.range(off, off + 999); if (error) throw error;
    out.push(...data); if (data.length < 1000) break;
  }
  // sales still waiting on this machine (no internet) count too
  for (const r of queued()) if (r.data.type === type && r.data.date >= from && r.data.date <= to && (!code || r.data.van === code) && !out.some(x => x.id === r.id)) out.push({ id: r.id, data: r.data, pending: true });
  return out;
}
// office only: cash handed over (contra entries made from Van sales → Cash handover)
const handed = (code, date) => S.co.driver ? null : r2(E.liveDocs(S.co.docs).filter(x => x.d.type === 'contra' && x.d.van && (!code || x.d.van === code) && x.d.date === date && /^Cash handover/.test(x.d.description || ''))
  .reduce((s, x) => s + num(((x.d.lines || [])[0] || {}).debit), 0));

function dayFigures(recs, loads) {
  const live = recs.filter(r => !r.data.void);
  const by = Object.fromEntries(MODES.map(([k]) => [k, 0]));
  for (const { data: d } of live) by[modeOf(d)] = r2((by[modeOf(d)] || 0) + num(d.total));
  const items = new Map(); const add = (id, name, k, v) => { if (!id) return; const x = items.get(id) || { name, opening: 0, loaded: 0, sold: 0, value: 0, returned: 0 }; x[k] = r2(x[k] + num(v)); if (name && !x.name) x.name = name; items.set(id, x); };
  for (const l of loads) for (const ln of l.data.lines || []) { add(ln.itemId, ln.name, 'opening', ln.opening); add(ln.itemId, ln.name, 'loaded', ln.loaded); add(ln.itemId, ln.name, 'returned', ln.returned); }
  for (const { data: d } of live) for (const ln of d.items || []) if (ln.itemId) { add(ln.itemId, ln.description || ln.name, 'sold', ln.qty); add(ln.itemId, ln.description || ln.name, 'value', ln.amount); }
  for (const [id, x] of items) { const it = ctx().items.find(i => i.id === id); if (it) x.name = it.d.name; x.short = loads.length ? r2(x.opening + x.loaded - x.sold - x.returned) : null; }
  const credit = new Map(); for (const { data: d } of live) if (!modeOf(d)) credit.set(d.party || 'Cash customer', r2((credit.get(d.party || 'Cash customer') || 0) + num(d.total)));
  const ret = live.filter(r => r.data.isReturn);
  return { returns: ret.length, returnsAmt: r2(ret.reduce((s, r) => s + Math.abs(num(r.data.total)), 0)), count: live.length - ret.length, voids: recs.length - live.length, pending: recs.filter(r => r.pending).length, by, total: r2(live.reduce((s, r) => s + num(r.data.total), 0)), vat: r2(live.reduce((s, r) => s + num(r.data.vat), 0)), items, credit, hasLoad: loads.length > 0 };
}

export function renderVanReport(main, query) {
  const dv = driverVan(), vans = vansOf();
  let code = dv ? dv.code : (query.get('van') ?? (vans[0] || {}).code ?? '');
  let mode = query.get('view') === 'month' ? 'month' : 'day';
  let day = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  let month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : today().slice(0, 7);
  const office = !S.co.driver, vr = vatReg();
  const van = () => vans.find(v => v.code === code);
  const head = () => `<div class="pagehead"><div class="grow"><h1>Van sales report</h1><p>${esc(coName())}${code ? ` · ${esc(vanLabel(van() || { code }))}` : ' · all vans'}</p></div>
    <div class="row"><button class="btn" id="vrp">🖨 Print</button></div></div>
    <div class="period noprint"><label class="f">Van<select id="vrv" ${dv ? 'disabled' : ''}>${office ? `<option value="" ${!code ? 'selected' : ''}>All vans</option>` : ''}${vans.map(v => `<option value="${esc(v.code)}" ${v.code === code ? 'selected' : ''}>${esc(vanLabel(v))}</option>`).join('')}</select></label>
      <label class="f">Report<select id="vrm"><option value="day" ${mode === 'day' ? 'selected' : ''}>Daily</option><option value="month" ${mode === 'month' ? 'selected' : ''}>Monthly</option></select></label>
      ${mode === 'day' ? `<label class="f">Date<input type="date" id="vrd" value="${day}"></label>` : `<label class="f">Month<input type="month" id="vrmo" value="${month}"></label>`}</div><div id="vrbody"><p class="muted">Loading…</p></div>`;
  const draw = async () => {
    main.innerHTML = head();
    $('#vrp', main).onclick = () => window.print();
    const sv = $('#vrv', main); if (sv) sv.onchange = e => { code = e.target.value; draw(); };
    $('#vrm', main).onchange = e => { mode = e.target.value; draw(); };
    const dd = $('#vrd', main); if (dd) dd.onchange = e => { if (e.target.value) { day = e.target.value; draw(); } };
    const mm = $('#vrmo', main); if (mm) mm.onchange = e => { if (e.target.value) { month = e.target.value; draw(); } };
    const body = $('#vrbody', main);
    try { body.innerHTML = mode === 'day' ? await dayHtml() : await monthHtml(); bindHandover(main, draw); }
    catch (e) { body.innerHTML = `<div class="note warn">${esc(errMsg(e))}</div>`; }
  };
  const fig = (v, l, cls = '') => `<div class="fig"><div class="v ${cls}">${v}</div><div class="l">${l}</div></div>`;
  const stockTable = (items, hasLoad) => `<h2>Stock</h2>${hasLoad ? '' : '<div class="note warn">No load sheet for this day: loaded, returned and short are not known.</div>'}
    <div class="tablewrap"><table><thead><tr><th>Product</th><th class="n">Opening</th><th class="n">Loaded</th><th class="n">Total</th><th class="n">Sold</th><th class="n">Returned to store</th><th class="n">Short</th><th class="n">Sales value</th></tr></thead><tbody>
    ${[...items.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))).map(x => `<tr><td>${esc(x.name || '')}</td><td class="n">${x.opening || ''}</td><td class="n">${x.loaded || ''}</td><td class="n">${r2(x.opening + x.loaded) || ''}</td><td class="n">${x.sold || ''}</td><td class="n">${x.returned || ''}</td><td class="n ${x.short > 0 ? 'neg' : ''}">${x.short == null ? '' : x.short}</td><td class="n">${fmt(x.value)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No stock movements.</td></tr>'}
    </tbody>${items.size ? (() => { const t = k => r2([...items.values()].reduce((s, x) => s + num(x[k]), 0)); return `<tfoot><tr><td><b>Total</b></td><td class="n">${t('opening')}</td><td class="n">${t('loaded')}</td><td class="n">${r2(t('opening') + t('loaded'))}</td><td class="n">${t('sold')}</td><td class="n">${t('returned')}</td><td class="n">${hasLoad ? r2(t('opening') + t('loaded') - t('sold') - t('returned')) : ''}</td><td class="n">${fmt(t('value'))}</td></tr></tfoot>`; })() : ''}</table></div>
    <p class="small muted">Short = opening + loaded − sold − returned to store (melted, damaged or missing). Sales value is before VAT.</p>`;

  async function dayHtml() {
    const [recs, loads] = await Promise.all([receiptsFor(day, code || undefined), loadSheetsFor(day, code || undefined)]);
    const f = dayFigures(recs, loads), h = handed(code, day), diff = h == null ? null : r2(h - f.by.Cash);
    return `${f.pending ? `<div class="note warn">${f.pending} sale${f.pending === 1 ? ' is' : 's are'} saved on this machine and not uploaded yet; they are included here.</div>` : ''}
      <div class="figs">${fig(f.count, 'Sales')}${fig(fmt(f.total), 'Total sales')}${fig(fmt(f.by.Cash), 'Cash sales')}${fig(fmt(f.by['']), 'Credit sales')}${fig(fmt(r2(f.by.Card + f.by['Bank transfer'])), 'Card and bank')}${vr ? fig(fmt(f.vat), 'VAT') : ''}${f.returns ? fig(fmt(f.returnsAmt), `Sales returns (${f.returns})`, 'neg') : ''}</div>
      <h2>Cash</h2><div class="tablewrap"><table><tbody>
        <tr><td>Cash sales (to hand over)</td><td class="n"><b>${fmt(f.by.Cash)}</b></td></tr>
        ${h == null ? '' : `<tr><td>Cash handed over to the office</td><td class="n">${fmt(h)}</td></tr><tr><td><b>Cash ${diff < 0 ? 'short' : diff > 0 ? 'excess' : 'difference'}</b></td><td class="n ${diff < 0 ? 'neg' : ''}"><b>${fmt(Math.abs(diff))}</b></td></tr>`}
        <tr><td>Voided receipts</td><td class="n">${f.voids}</td></tr></tbody></table></div>
      ${(code ? [code] : [...new Set(recs.filter(r => !r.data.void && r.data.mode === 'Cash').map(r => r.data.van))]).map(c => handoverBlock(c, day, r2(recs.filter(r => !r.data.void && r.data.van === c && r.data.mode === 'Cash').reduce((s, r) => s + num(r.data.total), 0)))).join('')}
      ${stockTable(f.items, f.hasLoad)}
      <h2>Sales and locations</h2><div class="tablewrap"><table><thead><tr><th>Time</th><th>Receipt</th><th>Customer</th><th>Payment</th><th class="n">Amount</th><th>Location</th></tr></thead><tbody>
      ${recs.filter(r => !r.data.void).sort((a, b) => String(a.data.time || '').localeCompare(String(b.data.time || ''))).map(r => { const d = r.data, g = d.geo;
        return `<tr><td class="nowrap">${esc(d.time || '')}</td><td>${esc(d.number || '')}${d.isReturn ? ' <span class="badge red">return</span>' : ''}</td><td>${esc(d.party || '')}</td><td class="small">${esc(d.mode || 'Credit')}</td><td class="n">${fmt(num(d.total))}</td>
          <td class="small">${g ? `<a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">📍 Map</a> <span class="muted">± ${g.acc} m</span>` : `<span class="muted">${esc(d.geoMissing || 'no location')}</span>`}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No sales.</td></tr>'}
      </tbody></table></div>
      <h2>Credit sales by customer</h2><div class="tablewrap"><table><thead><tr><th>Customer</th><th class="n">Amount</th></tr></thead><tbody>
      ${[...f.credit.entries()].sort((a, b) => b[1] - a[1]).map(([n, v]) => `<tr><td>${esc(n)}</td><td class="n">${fmt(v)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">No credit sales.</td></tr>'}
      </tbody>${f.credit.size ? `<tfoot><tr><td><b>Total credit</b></td><td class="n"><b>${fmt(f.by[''])}</b></td></tr></tfoot>` : ''}</table></div>`;
  }

  async function monthHtml() {
    const [y, m] = month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const from = `${month}-01`, to = `${month}-${pad(last)}`;
    const [recs, loads] = await Promise.all([fetchRange('vanreceipt', from, to, code || ''), fetchRange('vanload', from, to, code || '')]);
    const days = [], all = { items: new Map() };
    for (let d = 1; d <= last; d++) {
      const ds = `${month}-${pad(d)}`; if (ds > today()) break;
      const f = dayFigures(recs.filter(r => r.data.date === ds), loads.filter(l => l.data.date === ds));
      const h = handed(code, ds);
      if (!f.count && !f.hasLoad && !h) continue;
      const it = [...f.items.values()], t = k => r2(it.reduce((s, x) => s + num(x[k]), 0));
      days.push({ ds, f, h, loaded: r2(t('opening') + t('loaded')), sold: t('sold'), returned: t('returned'), short: f.hasLoad ? r2(t('opening') + t('loaded') - t('sold') - t('returned')) : null });
      for (const [id, x] of f.items) { const a = all.items.get(id) || { name: x.name, opening: 0, loaded: 0, sold: 0, value: 0, returned: 0, short: 0 }; for (const k of ['opening', 'loaded', 'sold', 'value', 'returned']) a[k] = r2(a[k] + num(x[k])); a.short = r2(a.short + num(x.short)); all.items.set(id, a); }
    }
    const T = k => r2(days.reduce((s, d) => s + num(typeof k === 'function' ? k(d) : d[k]), 0));
    const cash = T(d => d.f.by.Cash), credit = T(d => d.f.by['']), card = T(d => d.f.by.Card + d.f.by['Bank transfer']), total = T(d => d.f.total);
    const hand = office ? T(d => d.h || 0) : null;
    return `<div class="figs">${fig(T(d => d.f.count), 'Sales')}${fig(fmt(total), 'Total sales')}${fig(fmt(cash), 'Cash sales')}${fig(fmt(credit), 'Credit sales')}${fig(fmt(card), 'Card and bank')}${office ? fig(fmt(r2(hand - cash)), hand - cash < 0 ? 'Cash short' : 'Cash difference', hand - cash < 0 ? 'neg' : '') : ''}</div>
      <h2>Day by day</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th class="n">Sales</th><th class="n">Cash</th><th class="n">Credit</th><th class="n">Card / bank</th><th class="n">Total</th>${vr ? '<th class="n">VAT</th>' : ''}<th class="n">Loaded</th><th class="n">Sold</th><th class="n">Returned</th><th class="n">Short (qty)</th>${office ? '<th class="n">Cash handed</th><th class="n">Cash short (−) / excess</th>' : ''}</tr></thead><tbody>
      ${days.slice().reverse().map(d => `<tr><td class="nowrap">${dmy(d.ds)}</td><td class="n">${d.f.count}</td><td class="n">${fmt(d.f.by.Cash)}</td><td class="n">${fmt(d.f.by[''])}</td><td class="n">${fmt(r2(d.f.by.Card + d.f.by['Bank transfer']))}</td><td class="n">${fmt(d.f.total)}</td>${vr ? `<td class="n">${fmt(d.f.vat)}</td>` : ''}
        <td class="n">${d.loaded || ''}</td><td class="n">${d.sold || ''}</td><td class="n">${d.returned || ''}</td><td class="n ${d.short > 0 ? 'neg' : ''}">${d.short == null ? '—' : d.short}</td>
        ${office ? `<td class="n">${fmt(d.h || 0)}</td><td class="n ${r2((d.h || 0) - d.f.by.Cash) < 0 ? 'neg' : ''}">${fmt(r2((d.h || 0) - d.f.by.Cash))}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${office ? (vr ? 13 : 12) : (vr ? 11 : 10)}" class="muted">No van sales in this month.</td></tr>`}
      </tbody>${days.length ? `<tfoot><tr><td><b>Total</b></td><td class="n">${T(d => d.f.count)}</td><td class="n">${fmt(cash)}</td><td class="n">${fmt(credit)}</td><td class="n">${fmt(card)}</td><td class="n">${fmt(total)}</td>${vr ? `<td class="n">${fmt(T(d => d.f.vat))}</td>` : ''}<td class="n">${T('loaded')}</td><td class="n">${T('sold')}</td><td class="n">${T('returned')}</td><td class="n">${T(d => d.short || 0)}</td>${office ? `<td class="n">${fmt(hand)}</td><td class="n">${fmt(r2(hand - cash))}</td>` : ''}</tr></tfoot>` : ''}</table></div>
      ${stockTable(all.items, days.some(d => d.f.hasLoad))}`;
  }
  draw();
}
