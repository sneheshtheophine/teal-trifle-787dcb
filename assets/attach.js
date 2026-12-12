// Basix attachments on every voucher: take a photo, scan several pages into one PDF, or choose any file.
// Files are stored with the entry (files table, base64 chunks) exactly like bill photos.
import { esc, toast, modal, $, $$, fileToB64 } from './core.js';
import { fileToImages } from './billreader.js';

export const MAX_FILE = 8e6;                       // 8 MB per file
const ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt';
const kb = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const iconOf = t => /pdf/.test(t) ? '📄' : /image/.test(t) ? '🖼️' : /sheet|excel|csv/.test(t) ? '📊' : /word|doc/.test(t) ? '📝' : '📎';

/* ---------- a tiny PDF writer: one JPEG per A4 page, no library needed ---------- */
export function jpegsToPdf(pages) {           // pages: [{b64, w, h}]
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const push = x => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const bin = b64 => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const pageN = 3 + i * 3, contN = pageN + 1, imgN = pageN + 2;
    const W = 595.28, H = 841.89, m = 18, s = Math.min((W - 2 * m) / p.w, (H - 2 * m) / p.h);
    const iw = +(p.w * s).toFixed(2), ih = +(p.h * s).toFixed(2), x = +((W - iw) / 2).toFixed(2), y = +((H - ih) / 2).toFixed(2);
    const content = `q ${iw} 0 0 ${ih} ${x} ${y} cm /Im${i} Do Q`;
    obj(pageN, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${imgN} 0 R >> >> /Contents ${contN} 0 R >>`));
    obj(contN, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    const data = bin(p.b64);
    obj(imgN, () => { push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`); push(data); push('\nendstream'); });
  });
  const total = 3 + n * 3, xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const all = new Uint8Array(len); let o = 0; for (const u of parts) { all.set(u, o); o += u.length; }
  let s = ''; for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
  return btoa(s);
}

/* ---------- turning picked files into attachments ---------- */
async function toAttachment(file) {
  if (/^image\//.test(file.type) || /\.(jpe?g|png|heic|webp)$/i.test(file.name)) {
    const [img] = await fileToImages(file);                    // compressed JPEG, max 1800 px
    return { name: (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', b64: img.b64 };
  }
  if (file.size > MAX_FILE) throw new Error(`${file.name} is ${kb(file.size)}. The limit is ${kb(MAX_FILE)} per file.`);
  return { name: file.name, type: file.type || 'application/octet-stream', b64: await fileToB64(file) };
}

/** Panel HTML. saved = attachments already on the entry; pend = picked, not yet uploaded. */
export function panelHtml(saved, pend) {
  const row = (a, i, isNew) => `<li class="att"><span class="ai">${iconOf(a.type || '')}</span>
      ${isNew ? `<span class="an">${esc(a.name)}</span><span class="badge green">new</span>` : `<button type="button" class="btn sm ghost an" data-att="${esc(a.id)}">${esc(a.name || 'Attachment')}</button>`}
      <span class="muted small">${a.size ? kb(a.size) : a.b64 ? kb(a.b64.length * 0.75) : ''}</span>
      <button type="button" class="btn sm ghost" ${isNew ? `data-prm="${i}"` : `data-arm="${esc(a.id)}"`} aria-label="Remove attachment">✕</button></li>`;
  const list = [...(saved || []).map((a, i) => row(a, i, false)), ...(pend || []).map((a, i) => row(a, i, true))].join('');
  return `<div class="panel noprint" id="attp"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Attachments</h3>
    <div class="row"><label class="btn sm" for="att-cam">Take photo</label><input id="att-cam" type="file" accept="image/*" capture="environment" class="hidden">
      <button type="button" class="btn sm" id="att-scan">Scan document</button>
      <label class="btn sm" for="att-file">Choose file</label><input id="att-file" type="file" accept="${ACCEPT}" multiple class="hidden"></div></div>
    ${list ? `<ul class="attlist">${list}</ul>` : '<p class="muted small" style="margin:8px 0 0">No attachments. Add a photo, a scanned document (several pages become one PDF) or a file such as PDF, Word or Excel.</p>'}</div>`;
}

/** Binds the panel. F = the open form state ({d, pend}); redraw() re-renders the panel. */
export function bindPanel(root, F, redraw, onOpen) {
  const box = $('#attp', root); if (!box) return;
  const add = async files => {
    for (const f of files) { try { F.pend.push(await toAttachment(f)); } catch (e) { toast(e.message || String(e), true); } }
    window.__ezbDirty && window.__ezbDirty(); redraw();
  };
  $('#att-cam', box).onchange = e => { add([...e.target.files]); e.target.value = ''; };
  $('#att-file', box).onchange = e => { add([...e.target.files]); e.target.value = ''; };
  $('#att-scan', box).onclick = () => scanDialog(pdf => { F.pend.push(pdf); window.__ezbDirty && window.__ezbDirty(); redraw(); });
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.prm != null) { F.pend.splice(+b.dataset.prm, 1); redraw(); }
    else if (b.dataset.arm) { F.d.attachments = (F.d.attachments || []).filter(a => a.id !== b.dataset.arm); window.__ezbDirty && window.__ezbDirty(); redraw(); toast('Removed. Press Save to keep the change.'); }
  };
}

/* ---------- multi-page scan ---------- */
function scanDialog(done) {
  const pages = [];
  const m = modal('', { wide: true });
  const draw = () => {
    m.el.innerHTML = `<h2>Scan document</h2>
      <p class="muted">Photograph each page flat, in good light. All pages are saved together as one PDF.</p>
      <div class="thumbs" style="margin:10px 0">${pages.map((p, i) => `<div style="position:relative"><img src="${p.dataUrl}" alt="Page ${i + 1}" style="height:110px"><button type="button" class="btn sm" data-rm="${i}" style="position:absolute;top:2px;right:2px" aria-label="Remove page">✕</button><div class="small muted" style="text-align:center">Page ${i + 1}</div></div>`).join('') || '<p class="muted">No pages yet.</p>'}</div>
      <label class="btn primary" for="scan-in">${pages.length ? 'Add another page' : 'Photograph page 1'}</label><input id="scan-in" type="file" accept="image/*" capture="environment" class="hidden">
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="scan-ok" ${pages.length ? '' : 'disabled'}>Save as PDF (${pages.length} page${pages.length === 1 ? '' : 's'})</button></div>`;
    $('#scan-in', m.el).onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const [img] = await fileToImages(f); pages.push(img); draw(); } catch (er) { toast(er.message, true); }
    };
    $$('[data-rm]', m.el).forEach(b => b.onclick = () => { pages.splice(+b.dataset.rm, 1); draw(); });
    $('#scan-ok', m.el).onclick = () => {
      try {
        const b64 = jpegsToPdf(pages.map(p => ({ b64: p.b64, w: p.w, h: p.h })));
        const d = new Date(); const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
        done({ name: `Scan ${stamp} (${pages.length} page${pages.length === 1 ? '' : 's'}).pdf`, type: 'application/pdf', b64 }); m.close();
      } catch (er) { toast('Could not make the PDF: ' + er.message, true); }
    };
  };
  draw();
}
