// Name lists on phones and tablets. Many phone browsers (iPhone Safari especially) do not show the dropdown of a
// <input list="…">, so "Received from", "Paid to", ledgers and items showed no names. On touch screens, Basix shows its
// own list under the field instead: all names when the field is empty, matching names while typing; tap one to choose.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const key = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
export const touchScreen = () => typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || matchMedia('(hover: none)').matches);
const MAX = 60;

export function bindMobilePick(form) {
  if (!form || !touchScreen()) return;
  // take over the browser list on touch screens, so two lists never show together
  const take = root => { for (const i of root.querySelectorAll('input[list]')) { i.dataset.mlist = i.getAttribute('list'); i.removeAttribute('list'); } };
  take(form);
  new MutationObserver(() => take(form)).observe(form, { childList: true, subtree: true });   // new item lines get the same list
  let ul = null, inp = null;
  const close = () => { if (ul) ul.remove(); ul = inp = null; };
  const open = (t, all) => {
    const dl = document.getElementById(t.dataset.mlist); if (!dl) return;
    const q = all ? '' : key(t.value), opts = [...dl.options].map(o => ({ v: o.value, l: o.label && o.label !== o.value ? o.label : '' }));
    const hit = q ? opts.filter(o => key(o.v).includes(q) || key(o.l).includes(q)) : opts;
    hit.sort((a, b) => (q && key(a.v).startsWith(q) ? 0 : 1) - (q && key(b.v).startsWith(q) ? 0 : 1));
    if (inp !== t) { close(); inp = t; ul = document.createElement('ul'); ul.className = 'picklist mpick'; ul.setAttribute('role', 'listbox'); ul.style.maxHeight = '45vh'; ul.style.overflow = 'auto'; t.parentNode.style.position = 'relative'; t.after(ul); }
    ul.innerHTML = hit.slice(0, MAX).map(o => `<li role="option" data-v="${esc(o.v)}" class="${o.v === t.value ? 'on' : ''}"><span class="pn">${esc(o.v)}</span>${o.l ? `<span class="pb">${esc(o.l)}</span>` : ''}</li>`).join('')
      + (hit.length > MAX ? `<li class="muted small">Type to find more (${hit.length - MAX} more)</li>` : '')
      + (!hit.length ? `<li class="muted small">${opts.length ? 'No match. Keep typing, or use + Add new.' : 'No names yet.'}</li>` : '');
  };
  form.addEventListener('focusin', e => { if (e.target.dataset && e.target.dataset.mlist) open(e.target, !e.target.value); });
  form.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.mlist) open(e.target, false); });
  form.addEventListener('focusout', e => { if (e.target === inp) setTimeout(() => { if (document.activeElement !== inp) close(); }, 200); });
  form.addEventListener('keydown', e => { if (e.key === 'Escape' && ul) close(); });
  form.addEventListener('pointerdown', e => {
    const li = e.target.closest('.mpick li[data-v]'); if (!li) { if (e.target.closest('.mpick')) e.preventDefault(); return; }
    e.preventDefault();
    const t = inp; t.value = li.dataset.v; close();
    t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true }));
    t.blur();
  });
}
