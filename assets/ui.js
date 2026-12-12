import { S, $, $$, esc, setPeriod, setNewestFirst, today } from './core.js';

let router = () => {};
export const setRouter = f => { router = f; };
export function go(path, replace) {
  if (S.dirty && !replace && !window.confirm('You have unsaved changes. Leave without saving?')) return;
  S.dirty = false;
  history[replace ? 'replaceState' : 'pushState']({}, '', path);
  router();
}
export const base = () => `/r/${S.co.key}`;
export const inPeriod = (date, P) => (!P.from || (date || '') >= P.from) && (!P.to || (date || '') <= P.to);

function ranges() {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const q = Math.floor(m / 3) * 3;
  return {
    'This month': [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))],
    'Last month': [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
    'This quarter': [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))],
    'Last quarter': [iso(new Date(y, q - 3, 1)), iso(new Date(y, q, 0))],
    'This year': [`${y}-01-01`, `${y}-12-31`],
    'Last year': [`${y - 1}-01-01`, `${y - 1}-12-31`],
    'All dates': ['', ''],
  };
}
export function periodBar(opts = {}) {
  const P = S.period;
  return `<div class="period">
    ${opts.asAt ? '' : `<label class="f">From<input type="date" id="pf" value="${esc(P.from)}"></label>`}
    <label class="f">${opts.asAt ? 'As at' : 'To'}<input type="date" id="pt" value="${esc(P.to || today())}"></label>
    <label class="f" style="width:170px">Quick pick<select id="pq"><option value="">Choose…</option>${Object.keys(ranges()).map(k => `<option>${k}</option>`).join('')}</select></label>
  </div>`;
}
export function bindPeriod(root, rerender) {
  const pf = $('#pf', root), pt = $('#pt', root), pq = $('#pq', root);
  const apply = () => { setPeriod(pf ? pf.value : S.period.from, pt.value); rerender(); };
  if (pf) pf.onchange = apply;
  if (pt) pt.onchange = apply;
  if (pq) pq.onchange = () => { const r = ranges()[pq.value]; if (r) { setPeriod(r[0], r[1]); rerender(); } };
}
export const orderBtn = () => `<button class="btn sm noprint" id="ordtog" title="Change the order of entries">Order: ${S.newestFirst ? 'newest first' : 'oldest first'}</button>`;
export function bindOrder(root, rerender) {
  const b = $('#ordtog', root); if (b) b.onclick = () => { setNewestFirst(!S.newestFirst); rerender(); };
}
export function tableCsv(table) {
  return $$('tr', table).map(tr => $$('th,td', tr).map(c => {
    const s = c.innerText.replace(/\s+/g, ' ').trim(); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
}
