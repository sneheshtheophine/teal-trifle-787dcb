// Every date field shows and takes DD/MM/YYYY, whatever language the phone or computer uses.
// The original <input type="date"> stays in the page (hidden) and keeps its id, name and value in YYYY-MM-DD, so all
// existing code that reads or listens to it works unchanged. A text box shows the date as DD/MM/YYYY, and the 📅
// button opens the device's own date picker on the hidden field.
const pad = n => String(n).padStart(2, '0');
const toDmy = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
function toIso(dmy) {
  const m = String(dmy || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/);
  if (!m) return null;
  let [, d, mo, y] = m; d = +d; mo = +mo; y = +y; if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function upgrade(inp) {
  if (inp.dataset.dmy) return;
  inp.dataset.dmy = '1';
  const box = document.createElement('span');
  box.className = 'dmybox';
  box.style.cssText = 'display:flex;gap:4px;align-items:center;width:100%;position:relative';
  const txt = document.createElement('input');
  txt.type = 'text'; txt.inputMode = 'numeric'; txt.placeholder = 'DD/MM/YYYY'; txt.autocomplete = 'off'; txt.maxLength = 10;
  txt.className = 'dmytext'; txt.style.cssText = 'flex:1;min-width:0';
  txt.setAttribute('aria-label', (inp.closest('label') ? inp.closest('label').textContent.trim() + ' ' : '') + '(DD/MM/YYYY)');
  if (inp.disabled) txt.disabled = true;
  if (inp.readOnly) txt.readOnly = true;
  const pick = document.createElement('button');
  pick.type = 'button'; pick.className = 'btn sm dmypick'; pick.textContent = '📅'; pick.title = 'Choose a date'; pick.setAttribute('aria-label', 'Choose a date');
  if (inp.disabled || inp.readOnly) pick.disabled = true;
  inp.parentNode.insertBefore(box, inp);
  box.appendChild(txt); box.appendChild(pick); box.appendChild(inp);
  // the real field stays usable by the picker and by code, but is not seen
  inp.style.cssText += ';position:absolute;right:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0;padding:0';
  inp.tabIndex = -1;
  const show = () => { if (document.activeElement !== txt) txt.value = toDmy(inp.value); };
  show();
  // the code may set .value without an event; keep the text box in step
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(inp, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); show(); } });
  inp.addEventListener('change', show);
  inp.addEventListener('input', show);
  const fire = () => { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); };
  txt.addEventListener('input', () => {
    // type 05102026 or 5/10/26 — slashes are added as you type
    let v = txt.value.replace(/[^\d\/.\-]/g, '');
    if (/^\d{3,}$/.test(v)) v = v.replace(/^(\d{2})(\d{1,2})?(\d{0,4})?$/, (_, a, b, c) => a + (b ? '/' + b : '') + (c ? '/' + c : ''));
    if (v !== txt.value) txt.value = v;
    txt.style.borderColor = '';
    const iso = toIso(v);
    if (iso && iso !== desc.get.call(inp)) { desc.set.call(inp, iso); fire(); }
  });
  txt.addEventListener('blur', () => {
    const v = txt.value.trim();
    if (!v) { if (desc.get.call(inp)) { desc.set.call(inp, ''); fire(); } return; }
    const iso = toIso(v);
    if (!iso) { txt.style.borderColor = 'var(--red, #b42318)'; txt.title = 'Use DD/MM/YYYY, for example 05/10/2026'; return; }
    txt.title = ''; txt.value = toDmy(iso);
  });
  pick.addEventListener('click', () => {
    inp.style.pointerEvents = 'auto';
    try { if (inp.showPicker) inp.showPicker(); else { inp.focus(); inp.click(); } } catch (_) { inp.focus(); inp.click(); }
    setTimeout(() => { inp.style.pointerEvents = 'none'; }, 400);
  });
}

function scan(root) {
  if (!root || !root.querySelectorAll) return;
  if (root.matches && root.matches('input[type="date"]')) upgrade(root);
  root.querySelectorAll('input[type="date"]').forEach(upgrade);
}

if (typeof document !== 'undefined') {
  const start = () => {
    scan(document.body);
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n); })
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}
export { toIso, toDmy };
