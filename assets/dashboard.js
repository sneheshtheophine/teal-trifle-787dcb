// Company dashboard: cards and charts (KPIs, sales vs purchases, collection, cash trend, pending actions, job orders,
// top customers, recent entries, POS today). The firm chooses, per company, which cards show and in what order
// (Customise dashboard). Charts are plain SVG, so the dashboard works offline and prints.
import { S, E, $, $$, esc, fmt, fdate, today, toast, errMsg, ctx, st, vatReg, saveSettings } from './core.js';
import { base, go } from './ui.js';
import { featureOn } from './features.js';

const { num, r2 } = E;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WIDGETS = [
  ['kpis', 'Key figures (sales, purchases, VAT, receivables, payables, cash)'],
  ['jobs', 'Job orders: status and time (projects companies)'],
  ['pending', 'Pending actions'],
  ['trend', 'Sales and purchases, last 6 months'],
  ['collection', 'Collection: how much of the sales is received'],
  ['cash', 'Cash and bank, last 6 months'],
  ['top', 'Top customers'],
  ['pos', 'POS and van sales today'],
  ['recent', 'Recent entries'],
];
const defaultOrder = () => ['kpis', ...(featureOn('jobflow') ? ['jobs'] : []), 'pending', 'trend', 'collection', 'cash', 'top', ...(st().vanMode || st().groceryMode ? ['pos'] : []), 'recent'];
const chosen = () => {
  const w = st().dashWidgets, list = Array.isArray(w) && w.length ? w.filter(k => WIDGETS.some(x => x[0] === k)) : defaultOrder();
  // projects companies always see their job order status, right after the key figures
  if (featureOn('jobflow') && !list.includes('jobs')) list.splice(list[0] === 'kpis' ? 1 : 0, 0, 'jobs');
  return list;
};

const ym = d => String(d || '').slice(0, 7);
const lastMonths = n => { const out = [], t = new Date(today() + 'T00:00:00Z'); for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1)); out.push(d.toISOString().slice(0, 7)); } return out; };
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const short = v => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v));
const card = (title, body, extra = '', span = 1) => `<section class="dcard" style="grid-column:span ${span}"><div class="dhead2"><h3>${title}</h3>${extra}</div>${body}</section>`;
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/** job order timing: duration, days used, days left, and a status for the dashboard */
export function jobTiming(d) {
  const start = d.start || d.date, end = d.target || (num(d.days) > 0 && start ? new Date(Date.parse(start + 'T00:00:00Z') + num(d.days) * 86400000).toISOString().slice(0, 10) : '');
  const total = start && end ? Math.max(1, daysBetween(start, end)) : 0, used = start ? Math.max(0, daysBetween(start, today())) : 0, left = end ? daysBetween(today(), end) : null;
  const done = ['Completed', 'Closed'].includes(d.status || 'Open');
  const state = done ? (d.status || 'Completed') : left == null ? 'No target date' : left < 0 ? 'Overdue' : left <= 7 ? 'Due soon' : 'On track';
  return { start, end, total, used, left, timePct: total ? Math.min(100, Math.round(used / total * 100)) : 0, state };
}

function barChart(months, a, b) {
  const W = 520, H = 200, pad = 34, max = Math.max(1, ...a, ...b), bw = (W - pad - 10) / months.length;
  const y = v => H - 24 - (v / max) * (H - 44);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales and purchases by month" style="width:100%;height:auto">
    ${[0, 0.5, 1].map(f => `<line x1="${pad}" x2="${W - 6}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="var(--rule,#dde3e6)"/><text x="${pad - 4}" y="${y(max * f) + 4}" font-size="10" text-anchor="end" fill="var(--muted,#6b7a80)">${short(max * f)}</text>`).join('')}
    ${months.map((m, i) => { const x = pad + i * bw + bw * 0.18, w = bw * 0.3;
      return `<rect x="${x}" y="${y(a[i])}" width="${w}" height="${H - 24 - y(a[i])}" rx="3" fill="#2C7DA0" data-drill="sales" data-m="${m}"><title>Sales ${fmt(a[i])}</title></rect>
        <rect x="${x + w + 3}" y="${y(b[i])}" width="${w}" height="${H - 24 - y(b[i])}" rx="3" fill="#F4A261" data-drill="purchase" data-m="${m}"><title>Purchases ${fmt(b[i])}</title></rect>
        <text x="${x + w}" y="${H - 8}" font-size="11" text-anchor="middle" fill="var(--muted,#6b7a80)">${MON[+m.slice(5) - 1]}</text>`; }).join('')}</svg>
    <div class="dleg"><span><i style="background:#2C7DA0"></i>Sales</span><span><i style="background:#F4A261"></i>Purchases</span></div>`;
}
function lineChart(months, vals) {
  const W = 520, H = 180, pad = 40, min = Math.min(0, ...vals), max = Math.max(1, ...vals), sx = (W - pad - 14) / Math.max(1, months.length - 1);
  const y = v => H - 24 - ((v - min) / (max - min || 1)) * (H - 44), pts = vals.map((v, i) => `${pad + i * sx},${y(v)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cash and bank by month" style="width:100%;height:auto">
    ${[min, (min + max) / 2, max].map(v => `<line x1="${pad}" x2="${W - 6}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule,#dde3e6)"/><text x="${pad - 4}" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="var(--muted,#6b7a80)">${short(v)}</text>`).join('')}
    <polygon points="${pad},${y(min)} ${pts} ${pad + (vals.length - 1) * sx},${y(min)}" fill="#F4A261" opacity=".18"/>
    <polyline points="${pts}" fill="none" stroke="#E07A3A" stroke-width="2.5"/>
    ${vals.map((v, i) => `<circle cx="${pad + i * sx}" cy="${y(v)}" r="6" fill="#fff" stroke="#E07A3A" stroke-width="2" data-drill="cash" data-m="${months[i]}"><title>${fmt(v)}</title></circle><text x="${pad + i * sx}" y="${H - 8}" font-size="11" text-anchor="middle" fill="var(--muted,#6b7a80)">${MON[+months[i].slice(5) - 1]}</text>`).join('')}</svg>`;
}
function donut(pct, label) {
  const r = 52, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return `<svg viewBox="0 0 140 140" role="img" aria-label="${label} ${p}%" style="width:150px;height:150px"><circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--rule,#e3e8ea)" stroke-width="14"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="#2C7DA0" stroke-width="14" stroke-linecap="round" stroke-dasharray="${c * p / 100} ${c}" transform="rotate(-90 70 70)"/>
    <text x="70" y="76" text-anchor="middle" font-size="26" font-weight="700" fill="var(--ink,#1b1b1f)">${p}%</text></svg>`;
}
const bar = (pct, color = '#2C7DA0') => `<div class="dbar"><span style="width:${Math.max(0, Math.min(100, pct))}%;background:${color}"></span></div>`;

export function renderDashboard(main, top) {
  const c = ctx(), P = S.period, b = base(), inP = d => (!P.from || d.date >= P.from) && (!P.to || d.date <= P.to);
  const sumT = (t, k, f = inP) => r2(c.acc.filter(x => x.d.type === t && f(x.d)).reduce((s, x) => s + num(x.d[k]), 0));
  const bal = E.ledgerBalances(c, '', P.to), grp = g => r2([...bal.values()].filter(r => r.L.group === g).reduce((s, r) => s + r.close, 0));
  const months = lastMonths(6), order = chosen(), html = [];
  const outst = E.outstandingTied(c), overdue = outst.filter(o => o.type === 'sales' && o.due_amt > 0.004 && (o.due || o.date) < today());
  const billsDue = outst.filter(o => o.type === 'purchase' && o.due_amt > 0.004 && (o.due || o.date) <= today());
  const jos = featureOn('jobflow') ? E.liveDocs(S.co.docs).filter(x => x.d.type === 'joborder') : [];
  const review = S.admin ? c.acc.filter(x => x.d.reviewed === false) : [];
  for (const k of order) {
    if (k === 'kpis') {
      const v = vatReg() ? E.vat201(c, P.from, P.to) : null, sales = sumT('sales', 'total'), purch = sumT('purchase', 'total');
      const k1 = (l, val, sub = '', cls = '', dr = '') => `<div class="dkpi" ${dr ? `data-drill="${dr}" role="button" tabindex="0"` : ''}><div class="l">${l}</div><div class="v ${cls}">${val}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
      html.push(`<section class="dkpis" style="grid-column:1/-1">${k1('Sales', fmt(sales), `${c.acc.filter(x => x.d.type === 'sales' && inP(x.d)).length} invoices`, '', 'salesP')}${k1('Purchases', fmt(purch), '', '', 'purchaseP')}
        ${v ? k1(`VAT ${v.payable >= 0 ? 'payable' : 'refundable'}`, fmt(Math.abs(v.payable)), '', '', 'vat') : ''}${k1('Customers owe', fmt(grp('Receivables')), overdue.length ? `${overdue.length} overdue` : '', overdue.length ? 'warn' : '', 'owe')}
        ${k1('Owed to suppliers', fmt(-grp('Payables')), '', '', 'owed')}${k1('Cash and bank', fmt(grp('Cash & bank')), '', 'good', 'cashNow')}</section>`);
    } else if (k === 'jobs' && featureOn('jobflow')) {
      const rows = jos.map(x => ({ x, t: jobTiming(x.d), inv: r2((x.d.invoices || []).reduce((s, i) => { const iv = S.co.byId.get(i.id); return s + (iv ? num(iv.d.net) : 0); }, 0)) }));
      const n = s => rows.filter(r => r.t.state === s).length, active = rows.filter(r => !['Completed', 'Closed'].includes(r.x.d.status || 'Open')).sort((a, b) => (a.t.left ?? 9e9) - (b.t.left ?? 9e9));
      const chip = (l, v, col) => `<div class="dchip" style="border-color:${col}"><b style="color:${col}">${v}</b><span>${l}</span></div>`;
      html.push(card('Job orders', `<div class="dchips">${chip('On track', n('On track'), '#1E7A6E')}${chip('Due soon', n('Due soon'), '#C46A1B')}${chip('Overdue', n('Overdue'), '#B42318')}${chip('Completed', n('Completed'), '#2C7DA0')}${chip('No target', n('No target date'), '#6b7a80')}</div>
        <table class="dtab"><thead><tr><th>Job order</th><th>Customer / project</th><th>Time used</th><th>Invoiced</th><th>Status</th></tr></thead><tbody>
        ${active.slice(0, 6).map(r => { const v = num(r.x.d.value), ip = v ? Math.round(r.inv / v * 100) : 0, col = r.t.state === 'Overdue' ? '#B42318' : r.t.state === 'Due soon' ? '#C46A1B' : '#2C7DA0';
          return `<tr class="click" data-go="${b}/job-orders?id=${r.x.id}"><td><b>${esc(r.x.d.number)}</b></td><td class="small">${esc(r.x.d.party || '')}${r.x.d.project ? '<br>' + esc(r.x.d.project) : ''}</td>
            <td style="min-width:120px">${bar(r.t.timePct, col)}<span class="small muted">${r.t.end ? (r.t.left < 0 ? `${-r.t.left} days late` : `${r.t.left} days left`) : 'no target'}</span></td>
            <td style="min-width:110px">${bar(ip, '#1E7A6E')}<span class="small muted">${ip}%</span></td><td><span class="badge ${r.t.state === 'Overdue' ? 'red' : r.t.state === 'Due soon' ? 'amber' : 'green'}">${r.t.state}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">No open job orders.</td></tr>'}</tbody></table>`,
        `<a class="small" data-link href="${b}/job-orders">See all →</a>`, 2));
    } else if (k === 'pending') {
      const docsDue = (top.docsDue || 0);
      const items = [[`Entries to review`, review.length, `${b}/sales`], [`Overdue customer invoices`, overdue.length, `${b}/overdue`], [`Supplier bills due`, billsDue.length, `${b}/reports/suppliers`],
        [`Documents expiring or expired`, docsDue, `${b}/documents`], ...(featureOn('jobflow') ? [[`Job orders overdue`, jos.filter(x => jobTiming(x.d).state === 'Overdue').length, `${b}/job-orders`]] : []), ...(featureOn('hrcore') ? [[`Employee documents expired or due (30 days)`, E.liveDocs(S.co.docs).filter(x => x.d.type === 'labourer' && x.d.active !== false && ['passportExpiry', 'visaExpiry', 'eidExpiry', 'labourCardExpiry', 'insuranceExpiry', 'medicalExpiry'].some(k => x.d[k] && x.d[k] <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10))).length, `${b}/hr-expiry`]] : [])];
      const mx = Math.max(1, ...items.map(i => i[1]));
      html.push(card('Pending actions', `<div class="dpend">${items.map(([l, n, href]) => `<a class="dprow" data-link href="${href}"><span>${l}</span>${bar(n / mx * 100, n ? '#E07A3A' : '#cfd8dc')}<b>${n}</b></a>`).join('')}</div>`));
    } else if (k === 'trend') {
      const s = months.map(m => r2(c.acc.filter(x => x.d.type === 'sales' && ym(x.d.date) === m).reduce((t, x) => t + num(x.d.net), 0)));
      const p = months.map(m => r2(c.acc.filter(x => x.d.type === 'purchase' && ym(x.d.date) === m).reduce((t, x) => t + num(x.d.net), 0)));
      html.push(card('Sales and purchases', barChart(months, s, p), '<span class="small muted">before VAT, last 6 months</span>'));
    } else if (k === 'collection') {
      const sales = c.acc.filter(x => x.d.type === 'sales' && inP(x.d)), tot = r2(sales.reduce((s, x) => s + num(x.d.total), 0));
      const ids = new Set(sales.map(x => x.id)), due = r2(outst.filter(o => o.type === 'sales' && ids.has(o.id)).reduce((s, o) => s + o.due_amt, 0));
      const pct = tot ? Math.round((tot - due) / tot * 100) : 0, od = r2(overdue.reduce((s, o) => s + o.due_amt, 0));
      html.push(card('Collection', `<div class="ddon" data-drill="owe" role="button" tabindex="0">${donut(pct, 'Collected')}<div class="dside"><div><span class="small muted">Received</span><b>${fmt(r2(tot - due))}</b></div><div><span class="small muted">Still owed</span><b>${fmt(due)}</b></div><div><span class="small muted">Overdue (all)</span><b class="${od ? 'neg' : ''}">${fmt(od)}</b></div></div></div>`, '<span class="small muted">sales in the period</span>'));
    } else if (k === 'cash') {
      const vals = months.map(m => { const bm = E.ledgerBalances(c, '', monthEnd(m)); return r2([...bm.values()].filter(r => r.L.group === 'Cash & bank').reduce((s, r) => s + r.close, 0)); });
      html.push(card('Cash and bank', `<div data-drill="cashNow" role="button" tabindex="0" title="Click to see each account, add receipts and payments, or enter opening balances">${lineChart(months, vals)}</div>`, `<span class="small muted">month-end balance${S.admin ? ` · <a data-link href="${b}/ledgers" data-stop>opening balances</a>` : ''}</span>`));
    } else if (k === 'top') {
      const by = new Map(); for (const x of c.acc) if (x.d.type === 'sales' && inP(x.d) && x.d.party) by.set(x.d.party, r2((by.get(x.d.party) || 0) + num(x.d.net)));
      const L = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6), mx = Math.max(1, ...L.map(r => r[1]));
      html.push(card('Top customers', `<div class="dpend">${L.map(([n, v]) => `<a class="dprow" data-link href="${b}/reports/ledger?name=${encodeURIComponent(n)}"><span>${esc(n)}</span>${bar(v / mx * 100)}<b>${short(v)}</b></a>`).join('') || '<p class="muted">No sales in the period.</p>'}</div>`, '<span class="small muted">before VAT</span>'));
    } else if (k === 'pos') {
      const t = today(), ps = c.acc.filter(x => x.d.type === 'sales' && x.d.pos && x.d.date === t);
      html.push(card('POS today', `<div class="dchips"><div class="dchip"><b>${ps.length}</b><span>Bills (counter)</span></div><div class="dchip"><b>${fmt(r2(ps.reduce((s, x) => s + num(x.d.total), 0)))}</b><span>Counter sales</span></div></div><p class="small muted">Van sales: see Sales → DSR.</p>`, `<a class="small" data-link href="${b}/pos">Open POS →</a>`));
    } else if (k === 'recent') {
      const rec = [...c.acc].sort((a, b) => (b.d.updatedAt || '').localeCompare(a.d.updatedAt || '')).slice(0, 8);
      html.push(card('Recent entries', `<table class="dtab"><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Party</th><th class="n">Amount</th></tr></thead><tbody>
        ${rec.map(x => `<tr class="click" data-go="${b}/${E.TYPES[x.d.type].page}/${x.id}"><td class="nowrap">${fdate(x.d.date)}</td><td>${esc(E.TYPES[x.d.type].label)}</td><td>${esc(x.d.number || '')}</td><td>${esc(x.d.party || x.d.account || '')}</td><td class="n">${fmt(num(x.d.total))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No entries yet.</td></tr>'}</tbody></table>`, '', 2));
    }
  }
  main.innerHTML = `${DCSS}${top.head}${top.notes || ''}<div class="dgrid">${html.join('')}</div>`;
  $$('tr[data-go]', main).forEach(tr => tr.onclick = () => go(tr.dataset.go));
  if (st().dashDrill) { main.classList.add('ddrill');
    $$('[data-drill]', main).forEach(el => { const open = e => { if (e) e.stopPropagation(); drill(el.dataset.drill, el.dataset.m || '', { c, inP, outst }); }; el.addEventListener('click', open); el.addEventListener('keydown', e => { if (e.key === 'Enter') open(); }); }); }
  const cb = $('#dcust', main); if (cb) cb.onclick = () => customise(main, top);
  if (top.after) top.after();
}

function customise(main, top) {
  const cur = chosen(), all = [...cur, ...WIDGETS.map(w => w[0]).filter(k => !cur.includes(k))];
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="dialog" role="dialog" aria-modal="true"><h2>Customise dashboard</h2><p class="small muted">Tick the cards this company sees, and use ▲ ▼ to set their priority (top first).</p>
    <div id="dwl">${all.map(k => `<div class="row" data-k="${k}" style="align-items:center;gap:6px;margin:4px 0"><button class="btn sm" data-up>▲</button><button class="btn sm" data-dn>▼</button><label class="check" style="margin:0"><input type="checkbox" ${cur.includes(k) ? 'checked' : ''}> ${esc(WIDGETS.find(w => w[0] === k)[1])}</label></div>`).join('')}</div>
    <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn" id="dwr">Reset to default</button><span><button class="btn" id="dwc">Cancel</button> <button class="btn primary" id="dws">Save</button></span></div></div>`;
  document.body.appendChild(o);
  const L = o.querySelector('#dwl');
  L.onclick = e => { const r = e.target.closest('[data-k]'); if (!r) return; if (e.target.closest('[data-up]') && r.previousElementSibling) L.insertBefore(r, r.previousElementSibling); if (e.target.closest('[data-dn]') && r.nextElementSibling) L.insertBefore(r.nextElementSibling, r); };
  o.querySelector('#dwc').onclick = () => o.remove();
  const store = async v => { try { await saveSettings({ ...st(), dashWidgets: v }); o.remove(); toast('Dashboard saved'); renderDashboard(main, top); } catch (er) { toast(errMsg(er), true); } };
  o.querySelector('#dwr').onclick = () => store([]);
  o.querySelector('#dws').onclick = () => { const v = [...L.children].filter(r => r.querySelector('input').checked).map(r => r.dataset.k); if (!v.length) return toast('Tick at least one card.', true); store(v); };
}

const DCSS = `<style>
.dgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:8px}@media (max-width:900px){.dgrid{grid-template-columns:1fr}.dcard{grid-column:auto!important}}
.dcard{background:var(--surface,#fff);border:1px solid var(--rule,#e3e8ea);border-top:3px solid #E9B44C;border-radius:14px;padding:14px 16px;box-shadow:0 2px 10px rgba(0,0,0,.04);min-width:0}
.dhead2{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px}.dhead2 h3{margin:0;font-size:17px}
.dkpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.dkpi{background:var(--surface,#fff);border:1px solid var(--rule,#e3e8ea);border-radius:14px;padding:12px 14px;box-shadow:0 2px 10px rgba(0,0,0,.04)}
.dkpi .l{font-size:13px;color:var(--muted,#6b7a80)}.dkpi .v{font-size:24px;font-weight:700;margin-top:4px}.dkpi .v.good{color:#1E7A6E}.dkpi .v.warn{color:#B42318}.dkpi .s{font-size:12px;color:var(--muted,#6b7a80);margin-top:2px}
.dleg{display:flex;gap:14px;font-size:12px;color:var(--muted,#6b7a80)}.dleg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.ddon{display:flex;align-items:center;gap:18px;flex-wrap:wrap}.dside{display:grid;gap:8px}.dside div{display:flex;flex-direction:column}.dside b{font-size:18px}
.ddrill [data-drill]{cursor:pointer}.ddrill rect[data-drill]:hover,.ddrill circle[data-drill]:hover{opacity:.75}.ddrill .dkpi[data-drill]:hover{outline:2px solid var(--green,#0B7A60);outline-offset:-2px}.dkpi .go{font-size:11px}
.dbar{height:8px;background:var(--sunk,#eef2f3);border-radius:6px;overflow:hidden;flex:1;min-width:60px}.dbar span{display:block;height:100%;border-radius:6px}
.dpend{display:grid;gap:8px}.dprow{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto;gap:10px;align-items:center;text-decoration:none;color:inherit;padding:4px 2px}.dprow b{min-width:30px;text-align:right}
.dchips{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px}.dchip{border:1px solid var(--rule,#e3e8ea);border-left-width:4px;border-radius:10px;padding:6px 12px;display:flex;flex-direction:column;min-width:90px}.dchip b{font-size:20px}.dchip span{font-size:12px;color:var(--muted,#6b7a80)}
.dtab{width:100%;border-collapse:collapse;font-size:14px}.dtab th{text-align:left;font-size:12px}.dtab td,.dtab th{padding:6px 6px;border-bottom:1px solid var(--rule,#eef1f2)}
</style>`;

/* ---------------- drill down: click a chart, a bar or a figure to see what is behind it, then go deeper ----------------
   Settings → Dashboard → "Click charts to see the entries behind them" (dashDrill). Level 1 groups by customer / supplier / account,
   level 2 lists the entries, and an entry opens the invoice, bill or voucher itself. */
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = m => m ? `${MONTHS_LONG[+m.slice(5) - 1]} ${m.slice(0, 4)}` : '';
const pageOf = x => `${base()}/${E.TYPES[x.d.type] ? E.TYPES[x.d.type].page : 'sales'}/${x.id}`;
function drill(kind, m, { c, inP, outst }) {
  const b = base(), P = S.period, inM = d => m ? (d.date || '').slice(0, 7) === m : inP(d);
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = '<div class="dialog" role="dialog" aria-modal="true" style="max-width:860px;width:96vw"><div id="drb"></div></div>';
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
  document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
  const stack = [];
  const show = (title, sub, body, wire) => {
    $('#drb', ov).innerHTML = `<div class="row" style="align-items:flex-start;gap:8px"><div style="flex:1"><div class="small muted">${stack.map((s, i) => `<a href="#" data-back="${i}">${esc(s.title)}</a> › `).join('')}</div><h2 style="margin:2px 0">${esc(title)}</h2><div class="small muted">${sub}</div></div><button class="btn ghost" data-x aria-label="Close">✕</button></div>
      <div style="max-height:62vh;overflow:auto;margin-top:10px">${body}</div>`;
    $('[data-x]', ov).onclick = close;
    $$('[data-back]', ov).forEach(a => a.onclick = e => { e.preventDefault(); const i = +a.dataset.back, s = stack[i]; stack.length = i; s.fn(); });
    $$('[data-open]', ov).forEach(r => r.onclick = () => { close(); go(r.dataset.open); });
    if (wire) wire();
  };
  const level = (title, fn) => () => { stack.push({ title, fn }); };
  const docTable = (xs, kindLabel) => xs.length ? `<table class="dtab"><thead><tr><th>Date</th><th>No.</th><th>${kindLabel[0].toUpperCase() + kindLabel.slice(1)}</th><th class="n">Before VAT</th><th class="n">VAT</th><th class="n">Total</th><th class="n">Still due</th></tr></thead><tbody>
    ${xs.map(x => { const o = outst.find(z => z.id === x.id); return `<tr class="click" data-open="${pageOf(x)}"><td class="nowrap">${fdate(x.d.date)}</td><td>${esc(x.d.number || '')}</td><td>${esc(x.d.party || x.d.account || '')}</td><td class="n">${fmt(num(x.d.net))}</td><td class="n">${fmt(num(x.d.vat))}</td><td class="n">${fmt(num(x.d.total))}</td><td class="n">${o && o.due_amt > 0.004 ? fmt(o.due_amt) : '–'}</td></tr>`; }).join('')}
    </tbody><tfoot><tr><td colspan="3">${xs.length} entries</td><td class="n">${fmt(r2(xs.reduce((t, x) => t + num(x.d.net), 0)))}</td><td class="n">${fmt(r2(xs.reduce((t, x) => t + num(x.d.vat), 0)))}</td><td class="n">${fmt(r2(xs.reduce((t, x) => t + num(x.d.total), 0)))}</td><td></td></tr></tfoot></table>` : '<p class="muted">Nothing here.</p>';
  const groupTable = (rows, head, cb) => rows.length ? `<table class="dtab"><thead><tr><th>${head}</th><th class="n">Entries</th><th class="n">Amount</th><th style="width:30%"></th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="click" data-g="${i}"><td><b>${esc(r.name)}</b></td><td class="n">${r.n}</td><td class="n">${fmt(r.v)}</td><td>${bar(r.v / Math.max(1, ...rows.map(z => Math.abs(z.v))) * 100)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing here.</p>';
  const byParty = (xs, key = d => d.party || '(no name)') => { const g = new Map(); for (const x of xs) { const k = key(x.d); const r = g.get(k) || { name: k, n: 0, v: 0, xs: [] }; r.n++; r.v = r2(r.v + num(x.d.net)); r.xs.push(x); g.set(k, r); } return [...g.values()].sort((a, z) => z.v - a.v); };
  const period = m ? monthName(m) : (P.from || P.to ? `${P.from ? fdate(P.from) : 'start'} to ${P.to ? fdate(P.to) : 'today'}` : 'all dates');

  const docsView = (type, label, who) => {
    const xs = c.acc.filter(x => x.d.type === type && inM(x.d)).sort((a, z) => (a.d.date || '').localeCompare(z.d.date || ''));
    const rows = byParty(xs);
    const top = () => show(`${label} · ${period}`, `${fmt(r2(xs.reduce((t, x) => t + num(x.d.net), 0)))} before VAT · ${xs.length} entries · by ${who}`,
      `<div class="row" style="gap:6px;margin-bottom:8px"><button class="btn sm" id="drall">See all ${xs.length} entries</button></div>${groupTable(rows, who[0].toUpperCase() + who.slice(1))}`,
      () => { $('#drall', ov).onclick = () => { level(`${label} · ${period}`, top)(); show(`All ${label.toLowerCase()} · ${period}`, `${xs.length} entries`, docTable(xs, who)); };
        $$('[data-g]', ov).forEach(tr => tr.onclick = () => { const r = rows[+tr.dataset.g]; level(`${label} · ${period}`, top)();
          show(r.name, `${label} · ${period} · ${fmt(r.v)} before VAT · <a data-link href="${b}/reports/ledger?name=${encodeURIComponent(r.name)}">full ledger</a>`, docTable(r.xs, who)); }); });
    top();
  };
  const oweView = (type, label, who) => {
    const os = outst.filter(o => o.type === type && o.due_amt > 0.004), g = new Map();
    for (const o of os) { const r = g.get(o.party) || { name: o.party || '(no name)', n: 0, v: 0, late: 0, os: [] }; r.n++; r.v = r2(r.v + o.due_amt); if ((o.due || o.date) < today()) r.late = r2(r.late + o.due_amt); r.os.push(o); g.set(o.party, r); }
    const rows = [...g.values()].sort((a, z) => z.v - a.v), age = o => Math.max(0, Math.round((Date.parse(today()) - Date.parse(o.due || o.date)) / 864e5));
    const top = () => show(`${label}`, `${fmt(r2(rows.reduce((t, r) => t + r.v, 0)))} still due · ${os.length} open entries · overdue ${fmt(r2(rows.reduce((t, r) => t + r.late, 0)))}`,
      rows.length ? `<table class="dtab"><thead><tr><th>${who}</th><th class="n">Open</th><th class="n">Still due</th><th class="n">Overdue</th></tr></thead><tbody>${rows.map((r, i) => `<tr class="click" data-g="${i}"><td><b>${esc(r.name)}</b></td><td class="n">${r.n}</td><td class="n">${fmt(r.v)}</td><td class="n ${r.late ? 'neg' : ''}">${r.late ? fmt(r.late) : '–'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing outstanding.</p>',
      () => $$('[data-g]', ov).forEach(tr => tr.onclick = () => { const r = rows[+tr.dataset.g]; level(label, top)();
        show(r.name, `${fmt(r.v)} still due · <a data-link href="${b}/reports/ledger?name=${encodeURIComponent(r.name)}">full ledger</a>`, `<table class="dtab"><thead><tr><th>Date</th><th>No.</th><th>Due date</th><th class="n">Total</th><th class="n">Paid</th><th class="n">Still due</th><th class="n">Days overdue</th></tr></thead><tbody>
          ${r.os.sort((a, z) => (a.date || '').localeCompare(z.date || '')).map(o => { const x = S.co.byId.get(o.id), late = (o.due || o.date) < today() ? age(o) : 0; return `<tr class="click" data-open="${x ? pageOf(x) : '#'}"><td class="nowrap">${fdate(o.date)}</td><td>${esc(o.number || '')}</td><td class="nowrap">${o.due ? fdate(o.due) : ''}</td><td class="n">${fmt(o.total)}</td><td class="n">${fmt(o.paid)}</td><td class="n">${fmt(o.due_amt)}</td><td class="n ${late > 60 ? 'neg' : ''}">${late || '–'}</td></tr>`; }).join('')}</tbody></table>`); }));
    top();
  };
  const cashView = () => {
    const to = m ? (() => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)); return d.toISOString().slice(0, 10); })() : (P.to || today());
    const bm = E.ledgerBalances(c, '', to), rows = [...bm.values()].filter(r => r.L.group === 'Cash & bank').sort((a, z) => z.close - a.close);
    const acts = `<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><a class="btn sm" data-link href="${b}/receipts/new">+ Receipt</a><a class="btn sm" data-link href="${b}/payments/new">+ Payment</a><a class="btn sm" data-link href="${b}/contra/new">+ Cash ⇄ bank transfer</a>${S.admin ? `<a class="btn sm" data-link href="${b}/ledgers">Opening balances and bank accounts</a>` : ''}</div>`;
    show(`Cash and bank on ${fdate(to)}`, `${fmt(r2(rows.reduce((t, r) => t + r.close, 0)))} in total · click an account to see its entries`,
      (rows.length ? `<table class="dtab"><thead><tr><th>Account</th><th class="n">Balance</th></tr></thead><tbody>${rows.map(r => `<tr class="click" data-open="${b}/reports/ledger?name=${encodeURIComponent(r.L.name)}"><td><b>${esc(r.L.name)}</b></td><td class="n ${r.close < 0 ? 'neg' : ''}">${fmt(r2(r.close))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No cash or bank account yet. Add one under Opening balances and bank accounts.</p>')
      + (rows.length && rows.every(r => Math.abs(r.open || 0) < 0.005) && !Object.keys(st().openings || {}).some(k => rows.some(r => E.keyOf(r.L.name) === E.keyOf(k))) ? '<p class="small muted" style="margin-top:8px">No opening balances are entered for these accounts, so the balances start from zero. Enter today’s (or the starting date’s) balance under Opening balances.</p>' : '') + acts);
  };
  if (kind === 'sales' || kind === 'salesP') return docsView('sales', 'Sales', 'customer');
  if (kind === 'purchase' || kind === 'purchaseP') return docsView('purchase', 'Purchases', 'supplier');
  if (kind === 'owe') return oweView('sales', 'Customers owe', 'Customer');
  if (kind === 'owed') return oweView('purchase', 'Owed to suppliers', 'Supplier');
  if (kind === 'cash' || kind === 'cashNow') return cashView();
  if (kind === 'vat') { close(); go(`${b}/reports/vat201`); }
}
