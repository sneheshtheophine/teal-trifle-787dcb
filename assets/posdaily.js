// POS daily sales report: one vehicle, one day. Summary (stock, sales, cash), every POS invoice with its items, VAT,
// payment and GPS location, and stock by product. Van logins see only their own vehicle.
import { S, E, $, esc, fmt, today, toast, errMsg, ctx, vatReg, coName } from './core.js';
import { vansOf, driverVan, vanLabel, receiptsFor, loadSheetsFor, handoverBlock, bindHandover } from './vans.js';
import { makePdf, pdfName } from './voucherpdf.js';

const { num, r2 } = E;
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const q = v => { const n = r2(v); return Number.isInteger(n) ? String(n) : String(n); };
const handedOver = (code, date) => S.co.driver ? null : r2(E.liveDocs(S.co.docs).filter(x => x.d.type === 'contra' && x.d.van === code && x.d.date === date && /^Cash handover/.test(x.d.description || ''))
  .reduce((s, x) => s + num(((x.d.lines || [])[0] || {}).debit), 0));
const itemName = (id, fallback) => { const it = ctx().items.find(i => i.id === id); return it ? it.d.name : fallback || ''; };

function build(recs, loads, code, date) {
  const live = recs.filter(r => !r.data.void), sales = live.filter(r => !r.data.isReturn), rets = live.filter(r => r.data.isReturn);
  const sum = (list, f) => r2(list.reduce((s, r) => s + num(f(r.data)), 0));
  const byMode = m => sum(live.filter(r => (r.data.mode || '') === m), d => d.total);
  const stock = new Map(), row = (id, name) => { if (!stock.has(id)) stock.set(id, { name: itemName(id, name), opening: 0, loaded: 0, sold: 0, sret: 0, returned: 0, value: 0 }); return stock.get(id); };
  for (const l of loads) for (const ln of l.data.lines || []) if (ln.itemId) { const x = row(ln.itemId, ln.name); x.opening = r2(x.opening + num(ln.opening)); x.loaded = r2(x.loaded + num(ln.loaded)); x.returned = r2(x.returned + num(ln.returned)); }
  for (const r of live) for (const ln of r.data.items || []) if (ln.itemId) { const x = row(ln.itemId, ln.description); if (r.data.isReturn) x.sret = r2(x.sret + Math.abs(num(ln.qty))); else x.sold = r2(x.sold + num(ln.qty)); x.value = r2(x.value + num(ln.amount)); }
  for (const x of stock.values()) x.short = loads.length ? r2(x.opening + x.loaded - x.sold + x.sret - x.returned) : null;
  const S2 = k => r2([...stock.values()].reduce((s, x) => s + num(x[k]), 0));
  const cash = byMode('Cash'), h = handedOver(code, date);
  const times = live.map(r => r.data.time).filter(Boolean).sort();
  return { live, sales, rets, voids: recs.length - live.length, pending: recs.filter(r => r.pending).length,
    total: sum(live, d => d.total), net: sum(live, d => d.net), vat: sum(live, d => d.vat), cash, credit: byMode(''), card: r2(byMode('Card') + byMode('Bank transfer')),
    retAmt: r2(Math.abs(sum(rets, d => d.total))), stock, opening: S2('opening'), loaded: S2('loaded'), sold: S2('sold'), sret: S2('sret'), returned: S2('returned'),
    short: loads.length ? r2(S2('opening') + S2('loaded') - S2('sold') + S2('sret') - S2('returned')) : null, hasLoad: loads.length > 0,
    handed: h, diff: h == null ? null : r2(h - cash), first: times[0] || '', last: times[times.length - 1] || '' };
}

function reportHtml(f, recs, van, date) {
  const vr = vatReg(), box = (l, v, cls = '') => `<div class="c ${cls}"><div class="l">${l}</div><div class="v">${v}</div></div>`;
  const sorted = recs.slice().sort((a, b) => String(a.data.time || '').localeCompare(String(b.data.time || '')) || (a.data.seq || 0) - (b.data.seq || 0));
  const tag = d => d.void ? '<span class="tag">Void</span>' : d.isReturn ? `<span class="tag ret">Return · ${esc(d.mode || 'Credit')}</span>` : !d.mode ? '<span class="tag cr">Credit</span>' : `<span class="tag">${esc(d.mode)}</span>`;
  const itemsTxt = d => (d.items || []).map(ln => `${esc(itemName(ln.itemId, ln.description))} × ${q(ln.qty)}${num(ln.rate) ? ` @ ${fmt(Math.abs(num(ln.rate)))}` : ''}`).join('<br>');
  return `<h2>Summary · ${esc(van ? vanLabel(van) : '')} · ${dmy(date)}</h2>
    ${f.pending ? `<div class="note warn">${f.pending} sale${f.pending === 1 ? ' is' : 's are'} saved on the van machine and not uploaded yet; included here.</div>` : ''}
    <div class="sum">
      ${box('Opening stock', q(f.opening))}${box('Loaded', q(f.loaded))}${box('Sold (qty)', q(f.sold))}${box('Returned to store', q(f.returned))}
      ${box('Short (qty)', f.short == null ? '—' : q(f.short), f.short > 0 ? 'red' : '')}${box('Sales returns', `${fmt(f.retAmt)} <span style="font-size:13px">(${f.rets.length})</span>`, f.rets.length ? 'red' : '')}${box('Total sales', fmt(f.total))}${box('Invoices', f.sales.length)}
      ${box('Cash sales', fmt(f.cash), 'grn')}${box('Credit sales', fmt(f.credit))}${box('Card / bank', fmt(f.card))}${box(vr ? 'VAT 5%' : 'Before VAT', fmt(vr ? f.vat : f.net))}
      ${box('Cash to hand over', fmt(f.cash), 'grn')}${f.handed == null ? '' : box('Cash handed over', fmt(f.handed)) + box(f.diff < 0 ? 'Cash short' : f.diff > 0 ? 'Cash excess' : 'Cash difference', fmt(Math.abs(f.diff)), f.diff < 0 ? 'red' : '')}
      ${box('First / last sale', f.first ? `${esc(f.first)} – ${esc(f.last)}` : '—')}</div>
    ${f.hasLoad ? '' : '<div class="note warn">No load sheet for this vehicle and day: opening, loaded, returned and short are not known.</div>'}
    <h2>Each sale</h2><div class="tablewrap"><table><thead><tr><th>Time</th><th>Invoice no.</th><th>Customer</th><th>Items</th><th class="n">Qty</th><th class="n">Before VAT</th><th class="n">VAT</th><th class="n">Total</th><th>Payment</th><th>Location</th></tr></thead><tbody>
    ${sorted.map(({ data: d }) => { const g = d.geo, qty = r2((d.items || []).filter(l => l.itemId || l.description !== 'Discount').reduce((s, l) => s + num(l.qty), 0));
      return `<tr${d.void ? ' style="opacity:.55"' : ''}><td class="nowrap">${esc(d.time || '')}</td><td class="nowrap">${esc(d.number || '')}</td><td>${esc(d.party || '')}${d.partyTrn ? `<br><span class="small muted">TRN ${esc(d.partyTrn)}</span>` : ''}</td>
        <td><div class="items">${itemsTxt(d)}</div></td><td class="n">${d.void ? '' : q(qty)}</td><td class="n">${d.void ? '' : fmt(num(d.net))}</td><td class="n">${d.void ? '' : fmt(num(d.vat))}</td><td class="n"><b>${d.void ? '' : fmt(num(d.total))}</b></td><td>${tag(d)}</td>
        <td class="small">${d.void ? '<span class="muted">voided</span>' : g ? `<a href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">📍 Map</a> ${g.acc > 100 ? `<span class="badge amber" title="Not a GPS reading: Wi-Fi or mobile network">weak ± ${g.acc >= 1000 ? (g.acc / 1000).toFixed(1) + ' km' : g.acc + ' m'}</span>` : `<span class="muted">± ${g.acc} m</span>`}` : `<span class="muted">no location${d.geoMissing ? ` (${esc(d.geoMissing)})` : ''}</span>`}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">No POS sales for this vehicle on this day.</td></tr>'}
    </tbody>${f.live.length ? `<tfoot><tr><td colspan="4"><b>Total (${f.sales.length} sale${f.sales.length === 1 ? '' : 's'}${f.rets.length ? `, ${f.rets.length} return${f.rets.length === 1 ? '' : 's'}` : ''}${f.voids ? `, ${f.voids} void` : ''})</b></td><td class="n"><b>${q(r2(f.sold - f.sret))}</b></td><td class="n"><b>${fmt(f.net)}</b></td><td class="n"><b>${fmt(f.vat)}</b></td><td class="n"><b>${fmt(f.total)}</b></td><td colspan="2"></td></tr></tfoot>` : ''}</table></div>
    <h2>Stock by product</h2><div class="tablewrap"><table><thead><tr><th>Product</th><th class="n">Opening</th><th class="n">Loaded</th><th class="n">Sold</th><th class="n">Sales returns</th><th class="n">Returned to store</th><th class="n">Short</th><th class="n">Sales value</th></tr></thead><tbody>
    ${[...f.stock.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))).map(x => `<tr><td>${esc(x.name)}</td><td class="n">${q(x.opening)}</td><td class="n">${q(x.loaded)}</td><td class="n">${q(x.sold)}</td><td class="n">${q(x.sret)}</td><td class="n">${q(x.returned)}</td><td class="n ${x.short > 0 ? 'neg' : ''}">${x.short == null ? '—' : q(x.short)}</td><td class="n">${fmt(x.value)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No stock movements.</td></tr>'}
    </tbody></table></div>
    <p class="small muted">Short = opening + loaded − sold + sales returns − returned to store. Amounts in AED.</p>`;
}

const CSS = `<style>.sum{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:10px 0 14px}@media (max-width:760px){.sum{grid-template-columns:repeat(2,1fr)}}
.sum .c{background:var(--card,#fff);border:1px solid var(--rule,#dfe5e8);border-radius:10px;padding:10px 12px}.sum .c .l{font-size:12px;color:var(--muted,#5b6b73);text-transform:uppercase;letter-spacing:.03em}
.sum .c .v{font-size:22px;font-weight:700;margin-top:2px}.sum .c.red .v{color:#b42318}.sum .c.grn .v{color:#1E7A6E}.items{font-size:12px;color:var(--muted,#4a5a63)}
.tag{font-size:11px;padding:1px 7px;border-radius:999px;background:#e9f2f6;color:#1F5A74;font-weight:600;white-space:nowrap}.tag.cr{background:#FFE8CC;color:#A15C07}.tag.ret{background:#FFD9D2;color:#B42318}</style>`;

export function renderPosDaily(main, query) {
  const dv = driverVan(), vans = vansOf();
  let code = dv ? dv.code : (query.get('van') || (vans[0] || {}).code || '');
  let date = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : today();
  const draw = async () => {
    const van = vans.find(v => v.code === code);
    main.innerHTML = `${CSS}<div class="pagehead"><div class="grow"><h1>POS daily sales report</h1><p>${esc(coName())} · each vehicle's POS sales for one day</p></div>
      <div class="row"><button class="btn" id="pdp">🖨 Print</button><button class="btn" id="pdf">📄 PDF</button></div></div>
      <div class="period noprint"><label class="f">Vehicle<select id="pdv" ${dv ? 'disabled' : ''}>${vans.map(v => `<option value="${esc(v.code)}" ${v.code === code ? 'selected' : ''}>${esc(vanLabel(v))}</option>`).join('')}</select></label>
        <label class="f">Date<input type="date" id="pdd" value="${date}"></label></div><div id="pdb"><p class="muted">Loading…</p></div>`;
    $('#pdv', main).onchange = e => { code = e.target.value; draw(); };
    $('#pdd', main).onchange = e => { if (e.target.value) { date = e.target.value; draw(); } };
    $('#pdp', main).onclick = () => window.print();
    if (!code) { $('#pdb', main).innerHTML = '<div class="note warn">No vehicles yet. Add them in Settings → Van sales.</div>'; return; }
    let recs, loads;
    try { [recs, loads] = await Promise.all([receiptsFor(date, code), loadSheetsFor(date, code)]); }
    catch (e) { $('#pdb', main).innerHTML = `<div class="note warn">${esc(errMsg(e))}</div>`; return; }
    const f = build(recs, loads, code, date), html = reportHtml(f, recs, van, date);
    $('#pdb', main).innerHTML = html.replace('<h2>Each sale</h2>', handoverBlock(code, date, f.cash) + '<h2>Each sale</h2>');
    bindHandover(main, draw);
    $('#pdf', main).onclick = async e => {
      const b = e.target; b.disabled = true;
      try {
        const doc = `<div class="doc">${CSS}<div class="dhead"><div style="flex:1"><div class="cn">${esc(coName())}</div><div>POS daily sales report</div></div></div>${html.replace(/<a [^>]*>📍 Map<\/a>/g, '📍')}</div>`;
        const blob = await makePdf(doc), a = document.createElement('a'), url = URL.createObjectURL(blob);
        a.href = url; a.download = pdfName(`POS daily sales ${van ? van.code : ''}`, date); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      } catch (er) { toast(errMsg(er), true); }
      b.disabled = false;
    };
  };
  draw();
}
