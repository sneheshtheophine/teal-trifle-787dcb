// "+ Add new" for party and account fields in entries (sales, purchases, receipts, payments, journals, contra, quotations).
// When the typed name is not in the field's list, a button appears under the field. It opens the full details window with the
// name pre-filled: customers and suppliers use the party window (ledger name, legal name, TRN format and duplicate checks),
// ledgers use a name + group window (duplicate check), items use the item window (duplicate check). On Save the window
// closes, the new name is put into the field and added to its list, and the rest of the entry stays as it was typed.
import { S, E, $, esc, toast, errMsg, modal, ctx, st, saveSettings } from './core.js';
import { partyDialog } from './parties.js';
import { itemDialog } from './admin.js';

const { clean, keyOf } = E;

// which window each list opens, and the groups a new ledger may take
const KINDS = {
  'dl-party': { kind: 'party' },
  'dl-payee': { kind: 'party', side: 'supplier' },
  'dl-exp': { kind: 'ledger', groups: ['Indirect expenses', 'Direct costs', 'Fixed assets', 'Advances & prepayments', 'Other current assets'] },
  'dl-inc': { kind: 'ledger', groups: ['Revenue', 'Other income'] },
  'dl-cash': { kind: 'ledger', groups: ['Cash & bank', 'Credit cards'] },
  'dl-all': { kind: 'ledger', groups: null },
  'dl-items': { kind: 'item', types: ['purchase', 'sales', 'quotation'] },   // a line's item that is not in Items yet
};
const CUSTOMER_TYPES = ['sales', 'receipt', 'quotation'];

const listOf = inp => inp.getAttribute('list') || inp.dataset.mlist || inp.dataset.pick || '';
const inList = (id, v) => { const dl = document.getElementById(id); return !!dl && [...dl.options].some(o => keyOf(o.value) === keyOf(v)); };
const known = (spec, v) => spec.kind === 'item'
  ? E.itemsOf(S.co.docs).some(i => keyOf(i.d.name) === keyOf(v))
  : ctx().ledgers.has(keyOf(v));

function addOption(ids, name) {
  for (const id of ids) {
    const dl = document.getElementById(id);
    if (dl && ![...dl.options].some(o => keyOf(o.value) === keyOf(name))) { const o = document.createElement('option'); o.value = name; dl.appendChild(o); }
  }
}

function put(inp, name, ids) {
  addOption(ids, name);
  inp.value = name;
  S.dirty = true;   // keeps the entry on screen; a remote refresh only redraws when nothing is being typed
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  hint(inp);
  inp.focus();
}

function ledgerDialog(name, groups, done) {
  const all = E.GROUPS.map(g => g.name), opts = groups && groups.length ? groups : all;
  const m = modal(`<h2>Add ledger</h2><div class="grid">
      <label class="f full">Name<input id="an_name" value="${esc(name)}" autofocus maxlength="120"></label>
      <label class="f full">Group<select id="an_group">${opts.map(g => `<option>${esc(g)}</option>`).join('')}</select></label></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="an_ok">Save</button></div>`);
  $('#an_ok', m.el).onclick = async () => {
    const n = clean($('#an_name', m.el).value);
    if (!n) return toast('Enter a name.', true);
    if (ctx().ledgers.has(keyOf(n))) return toast(`${n} already exists. Choose it from the list instead.`, true);
    const s = st();
    try {
      await saveSettings({ ...s, ledgers: { ...(s.ledgers || {}), [n]: $('#an_group', m.el).value } });
      m.close(); toast('Ledger added'); done(n);
    } catch (e) { toast(errMsg(e), true); }
  };
}

function open(inp, spec, type) {
  const v = clean(inp.value);
  if (spec.kind === 'party') {
    const side = spec.side || (CUSTOMER_TYPES.includes(type) ? 'customer' : 'supplier');
    partyDialog({ prefill: v, noEngage: true, group: side === 'supplier' ? 'Payables' : 'Receivables', newSide: side,
      onSaved: name => { if (name) put(inp, name, ['dl-party', 'dl-payee', 'dl-all']); } });
  } else if (spec.kind === 'item') {
    const tr = inp.closest('tr'), val = k => { const e = tr && tr.querySelector(`[data-l="${k}"]`); return e ? clean(e.value) : ''; }, rate = +val('rate') || '';
    itemDialog(null, null, { prefill: v, unit: val('unit') || '', cost: type === 'purchase' ? rate : '', sale: type === 'purchase' ? '' : rate, onSaved: name => put(inp, name, ['dl-items']) });
  } else {
    ledgerDialog(v, spec.groups, name => put(inp, name, [listOf(inp), 'dl-all', 'dl-exp', 'dl-inc', 'dl-cash'].filter((x, i, a) => x && a.indexOf(x) === i)));
  }
}

// show or hide the "+ Add new" button under one field
function hint(inp) {
  const id = listOf(inp), spec = KINDS[id];
  let btn = inp.parentNode.querySelector(':scope > .addnew');
  const v = clean(inp.value), type = (inp.closest('[data-ftype]') || {}).dataset ? (inp.closest('[data-ftype]') || {}).dataset.ftype : '';
  // an item line: past lines also fill the list, so only Items decides; offered only where stock items make sense
  const show = !!spec && !!v && (spec.kind === 'item' ? (!spec.types || spec.types.includes(type)) && !known(spec, v) : !inList(id, v) && !known(spec, v));
  if (!show) { if (btn) btn.remove(); return; }
  if (!btn) { btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn small addnew'; btn.style.marginTop = '4px'; inp.after(btn); }
  btn.textContent = spec.kind === 'item' ? `+ Add "${v.length > 40 ? v.slice(0, 40) + '…' : v}" as a new item` : `+ Add new "${v.length > 40 ? v.slice(0, 40) + '…' : v}"`;
  btn.dataset.for = '1';
}

/** Call once after an entry form is drawn. type = the voucher type of the form. */
export function bindAddNew(form, type) {
  if (!form || !S.co) return;
  form.dataset.ftype = type || '';
  const fields = () => [...form.querySelectorAll('input[list], input[data-mlist], input[data-pick]')].filter(i => KINDS[listOf(i)]);
  const isField = t => t && t.tagName === 'INPUT' && KINDS[listOf(t)];
  form.addEventListener('input', e => { if (isField(e.target)) hint(e.target); });
  form.addEventListener('change', e => { if (isField(e.target)) hint(e.target); });
  form.addEventListener('click', e => {
    const b = e.target.closest('.addnew'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const inp = b.previousElementSibling && b.previousElementSibling.tagName === 'INPUT' ? b.previousElementSibling : b.parentNode.querySelector('input');
    if (inp && isField(inp)) open(inp, KINDS[listOf(inp)], type);
  });
  fields().forEach(hint);   // an entry opened from a bill can already hold a new name
}
