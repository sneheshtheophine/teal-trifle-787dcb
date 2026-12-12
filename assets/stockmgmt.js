// Stock management: take stock out without a sale — damaged, warranty replacement, gift / free sample, scrap, lost, own use.
// Each entry is a 'wastage' document (the engine already lowers stock for it), so the cost reaches Profit & Loss through
// the lower closing stock. Several items can go out in one entry. Services never hold stock, so they are not offered.
import { S, E, $, $$, esc, fmt, fdate, today, newId, toast, errMsg, modal, confirmBox, saveDoc, patchDoc } from './core.js';
import { periodBar, bindPeriod, inPeriod, base } from './ui.js';

const { num, r2, clean } = E;
export const STOCK_REASONS = ['Damaged', 'Warranty replacement', 'Gift / free sample', 'Scrap', 'Lost / missing', 'Own use', 'Expired', 'Other'];
let RF = '';   // reason filter

export function renderStockManage(main) {
  const P = S.period, b = base();
  const st0 = E.stockAt(S.co.docs, '');
  const byId = new Map(st0.rows.map(r => [r.item.id, r]));
  const avgOf = id => { const r = byId.get(id); return r ? num(r.avg) || num(r.item.d.costRate) : 0; };
  const all = E.liveDocs(S.co.docs).filter(x => x.d.type === 'wastage' && inPeriod(x.d.date, P)).sort((a, z) => (z.d.date || '').localeCompare(a.d.date || ''));
  const rows = all.flatMap(x => (x.d.lines || []).map(l => ({ x, l, reason: l.reason || x.d.reason || 'Other', cost: r2(num(l.qty) * (num(l.cost) || avgOf(l.itemId))) })));
  const shown = RF ? rows.filter(r => r.reason === RF) : rows;
  const sum = new Map(); rows.forEach(r => { const s = sum.get(r.reason) || { q: 0, c: 0, n: 0 }; s.q += num(r.l.qty); s.c += r.cost; s.n++; sum.set(r.reason, s); });
  const total = r2(rows.reduce((t, r) => t + r.cost, 0));
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Stock management</h1><p>Take stock out without a sale: damaged, warranty replacement, gift or free sample, scrap, lost, own use. Stock goes down at once and the cost shows in Profit &amp; Loss through the stock value.</p></div>
    <div class="row"><button class="btn primary" id="smNew">Stock out</button><a class="btn" data-link href="${b}/items">Items and stock</a><a class="btn" data-link href="${b}/reports/stock">Stock summary</a></div></div>
    ${periodBar()}
    <div class="kpis" style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0">
      <div class="kpi click" data-rf="" style="min-width:150px;padding:10px 14px;border:1px solid var(--line,#ddd);border-radius:10px;${RF ? '' : 'outline:2px solid var(--brand,#0b6)'}"><div class="small muted">All reasons</div><div class="big b">AED ${fmt(total)}</div><div class="small muted">${rows.length} line${rows.length === 1 ? '' : 's'}</div></div>
      ${STOCK_REASONS.filter(r => sum.has(r)).map(r => { const s = sum.get(r); return `<div class="kpi click" data-rf="${esc(r)}" style="min-width:150px;padding:10px 14px;border:1px solid var(--line,#ddd);border-radius:10px;${RF === r ? 'outline:2px solid var(--brand,#0b6)' : ''}"><div class="small muted">${esc(r)}</div><div class="big b">AED ${fmt(r2(s.c))}</div><div class="small muted">${r2(s.q)} units</div></div>`; }).join('')}
    </div>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Ref</th><th>Item</th><th class="n">Qty</th><th>Reason</th><th>Customer / note</th><th class="n">Cost (AED)</th><th></th></tr></thead><tbody>
    ${shown.map(r => `<tr><td>${fdate(r.x.d.date)}</td><td>${esc(r.x.d.number || '')}</td><td>${esc(r.l.name || (S.co.byId.get(r.l.itemId) || { d: {} }).d.name || '')}</td><td class="n">${r2(num(r.l.qty))}</td>
      <td><span class="badge">${esc(r.reason)}</span></td><td class="small">${esc([r.x.d.party, r.x.d.refInvoice ? 'Inv ' + r.x.d.refInvoice : '', r.x.d.description].filter(Boolean).join(' · '))}</td>
      <td class="n">${fmt(r.cost)}</td><td>${S.admin || !r.x.d.reviewed ? `<button class="btn sm ghost" data-del="${r.x.id}" title="Delete this stock-out entry">✕</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No stock taken out in this period. Press Stock out to record damaged, warranty, gift or scrap stock.</td></tr>'}
    </tbody>${shown.length ? `<tfoot><tr><td colspan="6">Total${RF ? ' · ' + esc(RF) : ''}</td><td class="n">${fmt(r2(shown.reduce((t, r) => t + r.cost, 0)))}</td><td></td></tr></tfoot>` : ''}</table></div>`;
  bindPeriod(main, () => renderStockManage(main));
  $$('[data-rf]', main).forEach(k => k.onclick = () => { RF = k.dataset.rf; renderStockManage(main); });
  $$('[data-del]', main).forEach(btn => btn.onclick = async () => {
    if (!(await confirmBox('Delete this stock-out entry? The items come back into stock.', 'Delete', true))) return;
    try { await patchDoc(btn.dataset.del, { deleted: true }); renderStockManage(main); } catch (e) { toast(errMsg(e), true); }
  });
  $('#smNew', main).onclick = () => stockOutDialog(main, st0, avgOf);
}

function stockOutDialog(main, st0, avgOf) {
  const items = st0.rows.slice().sort((a, z) => a.item.d.name.localeCompare(z.item.d.name));
  if (!items.length) return toast('Add stock items first (Items and stock → New item).', true);
  const opt = items.map(r => `<option value="${r.item.id}">${esc(r.item.d.name)} · in stock ${r2(r.qty)} ${esc(r.item.d.unit || '')}</option>`).join('');
  const lineRow = () => `<tr><td><select data-sm="item" style="min-width:240px"><option value="">Choose item…</option>${opt}</select></td><td><input data-sm="qty" type="number" step="any" min="0" inputmode="decimal" style="width:90px"></td><td class="n small" data-sm="cost"></td><td><button type="button" class="btn sm ghost" data-sm="rm">✕</button></td></tr>`;
  const n = E.liveDocs(S.co.docs).filter(x => x.d.type === 'wastage').length + 1;
  const m = modal(`<h2>Stock out</h2><div class="grid">
      <label class="f">Date<input type="date" id="smD" value="${today()}"></label>
      <label class="f">Reason<select id="smR">${STOCK_REASONS.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>
      <label class="f">Reference<input id="smNo" value="SO-${String(n).padStart(4, '0')}"></label>
      <label class="f wide" id="smCustW" style="display:none">Customer (warranty / gift)<input id="smP" list="dl-smparty" autocomplete="off"></label>
      <label class="f" id="smInvW" style="display:none">Original invoice no.<input id="smInv"></label>
      <label class="f full">Note<input id="smN" placeholder="e.g. sidewall cut found on delivery, replaced under warranty"></label></div>
    <datalist id="dl-smparty">${[...E.liveDocs(S.co.docs).filter(x => x.d.type === 'party' && x.d.side === 'customer').map(x => x.d.name)].map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Item</th><th>Qty out</th><th class="n">Cost</th><th></th></tr></thead><tbody id="smL">${lineRow()}</tbody></table></div>
    <div class="row" style="margin-top:6px"><button type="button" class="btn sm" id="smAdd">+ Add item</button><span class="grow"></span><b id="smT"></b></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="smOk">Take out of stock</button></div>`, { wide: true });
  const L = $('#smL', m.el);
  const showCust = () => { const r = $('#smR', m.el).value, on = r === 'Warranty replacement' || r === 'Gift / free sample'; $('#smCustW', m.el).style.display = on ? '' : 'none'; $('#smInvW', m.el).style.display = r === 'Warranty replacement' ? '' : 'none'; };
  const recalc = () => { let t = 0; $$('tr', L).forEach(tr => { const id = $('[data-sm="item"]', tr).value, q = num($('[data-sm="qty"]', tr).value), c = r2(q * avgOf(id)); t += c; $('[data-sm="cost"]', tr).textContent = id && q ? fmt(c) : ''; }); $('#smT', m.el).textContent = t ? `Cost AED ${fmt(r2(t))}` : ''; };
  $('#smR', m.el).onchange = showCust;
  $('#smAdd', m.el).onclick = () => { L.insertAdjacentHTML('beforeend', lineRow()); };
  L.addEventListener('input', recalc); L.addEventListener('change', recalc);
  L.addEventListener('click', e => { if (e.target.dataset.sm === 'rm') { if ($$('tr', L).length > 1) e.target.closest('tr').remove(); else { $('[data-sm="item"]', L).value = ''; $('[data-sm="qty"]', L).value = ''; } recalc(); } });
  $('#smOk', m.el).onclick = async () => {
    const reason = $('#smR', m.el).value, lines = [];
    for (const tr of $$('tr', L)) {
      const id = $('[data-sm="item"]', tr).value, q = num($('[data-sm="qty"]', tr).value);
      if (!id && !q) continue;
      const it = S.co.byId.get(id); if (!it) return toast('Choose the item on every line.', true);
      if (!(q > 0)) return toast(`Enter the quantity for ${it.d.name}.`, true);
      const have = (st0.rows.find(r => r.item.id === id) || {}).qty || 0;
      if (q > have + 1e-9 && !(await confirmBox(`${it.d.name}: only ${r2(have)} in stock, taking out ${r2(q)}. Stock will go below zero. Continue?`, 'Continue'))) return;
      lines.push({ itemId: id, name: it.d.name, qty: q, reason, cost: r2(avgOf(id)) });
    }
    if (!lines.length) return toast('Add at least one item.', true);
    const d = { type: 'wastage', adj: true, date: $('#smD', m.el).value || today(), number: clean($('#smNo', m.el).value), location: 'STORE', reason, lines,
      party: clean($('#smP', m.el).value), refInvoice: clean($('#smInv', m.el).value), description: clean($('#smN', m.el).value), reviewed: !!S.admin };
    try { await saveDoc('so_' + newId(), d, null); m.close(); toast('Taken out of stock'); renderStockManage(main); } catch (e) { toast(errMsg(e), true); }
  };
  showCust();
}
