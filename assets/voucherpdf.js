// Save a voucher or invoice as a PDF file, or share that PDF (WhatsApp, email …) from the phone or PC.
// The PDF is made in the browser from the same layout as the printout; nothing is uploaded.
import { toast, errMsg, modal, esc } from './core.js';

const LIB = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
let libP = null;
function loadLib() {
  if (window.html2pdf) return Promise.resolve(window.html2pdf);
  if (!libP) libP = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = LIB; s.async = true;
    s.onload = () => window.html2pdf ? res(window.html2pdf) : rej(new Error('The PDF maker did not load.'));
    s.onerror = () => { libP = null; rej(new Error('The PDF maker could not be loaded. Check your internet and try again.')); };
    document.head.appendChild(s);
  });
  return libP;
}

export const pdfName = (label, number) => `${String(label || 'Voucher').replace(/\s+/g, '-')}-${String(number || '').replace(/[^a-z0-9-]+/gi, '_') || 'draft'}.pdf`;

/** html: the voucher's printable markup (one .doc block, as on the print page). Returns a PDF Blob. */
export async function makePdf(html) {
  const h2p = await loadLib();
  const el = document.createElement('div'); el.innerHTML = html;
  const doc = el.firstElementChild; doc.classList.add('pdfdoc');   // A4 layout whatever the screen size
  // letterhead: the header and footer images go on every page, in the margins kept free for them
  const lhH = doc.classList.contains('lhdoc') ? Number(doc.dataset.lhH) || 0 : 0, lhF = lhH ? Number(doc.dataset.lhF) || 0 : 0;
  if (lhH) {
    const head = doc.querySelector('.lh-h'), foot = doc.querySelector('.lh-f'), c = doc.querySelector('.lh-c');
    // a letterhead kept as a file (e.g. /assets/lh/arms-head.jpg) is read into a data URL, which the PDF library needs
    const asData = async u => { if (!u || /^data:/i.test(u)) return u; const b = await (await fetch(u)).blob(); return await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); };
    const H = await asData(head && head.getAttribute('src')), F = await asData(foot && foot.getAttribute('src'));
    doc.innerHTML = c ? c.innerHTML : doc.innerHTML;
    const w = h2p().set({
      margin: [lhH + 4, 12, lhF + 4, 12], image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.tot', '.sign'] },
    }).from(doc).toPdf();
    return w.get('pdf').then(pdf => {
      const n = pdf.internal.getNumberOfPages();
      for (let i = 1; i <= n; i++) { pdf.setPage(i); const fm = u => /^data:image\/png/i.test(u) ? 'PNG' : 'JPEG'; if (H) pdf.addImage(H, fm(H), 0, 0, 210, lhH); if (F) pdf.addImage(F, fm(F), 0, 297 - lhF, 210, lhF); }
      return pdf.output('blob');
    });
  }
  return h2p().set({
    margin: [10, 10, 10, 10], image: { type: 'jpeg', quality: 0.95 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 },   // ignore how far the page is scrolled, so nothing is cut off
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.tot', '.sign'] },
  }).from(doc).toPdf().get('pdf').then(pdf => {
    // page numbers at the foot of every page (grid invoice only)
    if (doc.classList.contains('gridinv')) { const n = pdf.internal.getNumberOfPages(); pdf.setFontSize(8); pdf.setTextColor(90);
      for (let i = 1; i <= n; i++) { pdf.setPage(i); pdf.text(`Page ${i} of ${n}`, 105, 292, { align: 'center' }); } }
    return pdf.output('blob');
  });
}

function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Some phones only open the share sheet straight after a tap; making the PDF can take longer, so then ask for one more tap
async function share(file, v) {
  const go = () => navigator.share({ files: [file], title: v.title, text: v.text }).catch(e => { if (!e || e.name !== 'AbortError') toast(errMsg(e), true); });
  try { await navigator.share({ files: [file], title: v.title, text: v.text }); }
  catch (e) {
    if (e && e.name === 'AbortError') return;
    if (!e || e.name !== 'NotAllowedError') throw e;
    const m = modal(`<p style="margin-top:0">The PDF ${esc(file.name)} is ready.</p><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Share</button></div>`);
    m.el.querySelector('[data-go]').onclick = () => { m.close(); go(); };
  }
}

export const pdfButtons = () => `<button class="btn" type="button" data-pdf="save">Save as PDF</button><button class="btn" type="button" data-pdf="share">Share</button>`;

/** wire the buttons from pdfButtons() inside root. get() returns { html, name, title, text } for the voucher. */
export function bindPdf(root, get) {
  root.querySelectorAll('[data-pdf]').forEach(b => b.onclick = async () => {
    const all = root.querySelectorAll('[data-pdf]'), was = b.textContent;
    all.forEach(x => x.disabled = true); b.textContent = 'Making PDF…';
    try {
      const v = await get(); if (!v) return;
      const blob = await makePdf(v.html);
      if (b.dataset.pdf === 'save') { saveBlob(blob, v.name); toast('PDF saved'); return; }
      const file = new File([blob], v.name, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) await share(file, v); else { saveBlob(blob, v.name); toast('This browser cannot share files, so the PDF was saved instead. Attach it to your email or WhatsApp.'); }
    } catch (e) { toast(errMsg(e), true); }
    finally { all.forEach(x => x.disabled = false); b.textContent = was; }
  });
}
