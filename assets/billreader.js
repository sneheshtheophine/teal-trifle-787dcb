// Reads a bill photo / PDF through the Supabase Edge Function `read-bill`.
// The Anthropic key stays inside Supabase; the browser only sends the signed-in user's session.

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const MAX_B64 = 4_500_000;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF reader. Check your internet connection.'));
    document.head.appendChild(s);
  });
}

function canvasToJpeg(canvas) {
  let q = 0.85, url = canvas.toDataURL('image/jpeg', q);
  while (url.length > MAX_B64 && q > 0.4) { q -= 0.15; url = canvas.toDataURL('image/jpeg', q); }
  return { type: 'image/jpeg', b64: url.split(',')[1], dataUrl: url, w: canvas.width, h: canvas.height };
}

function imageToJpeg(file, maxSide = 1800) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(canvasToJpeg(c));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('This image format can’t be opened. Save it as JPG or PNG and try again.')); };
    img.src = url;
  });
}

async function pdfToJpegs(file, maxPages = 3) {
  await loadScript(PDFJS + 'pdf.min.js');
  const lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let p = 1; p <= Math.min(pdf.numPages, maxPages); p++) {
    const page = await pdf.getPage(p), v0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(2.2, 1700 / Math.max(v0.width, v0.height)) });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    out.push(canvasToJpeg(c));
  }
  return out;
}

export async function fileToImages(file, maxPages = 3) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  return isPdf ? pdfToJpegs(file, maxPages) : [await imageToJpeg(file)];
}

function prompt(kind, company) {
  const other = kind === 'sales' ? 'the customer (buyer). The seller is our company' : 'the supplier (seller). The buyer is our company';
  return `This is a ${kind === 'sales' ? 'sales invoice issued by' : 'purchase bill / tax invoice received by'} ${company} in the UAE.
Read it and return only this JSON object:
{"party": name of ${other} "${company}", "partyTrn": 15-digit TRN of that party or "", "partyEmirate": emirate of that party or "",
 "date": "YYYY-MM-DD", "number": the invoice / bill number, "net": amount before VAT, "vat": VAT amount, "total": total including VAT,
 "vatRate": 5 or 0 or null, "description": a short plain summary of what was bought or sold,
 "lines": [{"description": "", "qty": 0, "unit": "", "rate": 0, "amount": 0}]}
Rules: numbers without commas or currency; dates on UAE bills are usually day/month/year; use null for anything not visible; never invent a TRN.`;
}

const isoDate = s => {
  if (!s) return '';
  s = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  const t = Date.parse(s); return isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
};
const n = v => { const x = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(x) ? Math.round(x * 100) / 100 : null; };

export function normalise(r) {
  r = r || {};
  let net = n(r.net), vat = n(r.vat), total = n(r.total);
  if (net == null && total != null && vat != null) net = Math.round((total - vat) * 100) / 100;
  if (vat == null && total != null && net != null) vat = Math.round((total - net) * 100) / 100;
  if (total == null && net != null) total = Math.round((net + (vat || 0)) * 100) / 100;
  const trn = String(r.partyTrn || '').replace(/\D/g, '');
  return {
    party: String(r.party || '').trim(), partyTrn: trn.length === 15 ? trn : '', partyEmirate: String(r.partyEmirate || '').trim(),
    date: isoDate(r.date), number: String(r.number ?? '').trim(),
    net, vat, total, vatRate: r.vatRate == null ? null : String(r.vatRate),
    description: String(r.description || '').trim(),
    lines: Array.isArray(r.lines) ? r.lines.filter(l => l && (l.description || l.amount)).map(l => ({
      description: String(l.description || '').trim(), qty: n(l.qty) ?? 1, unit: String(l.unit || '').trim(), rate: n(l.rate) ?? n(l.amount) ?? 0, amount: n(l.amount) ?? 0,
    })) : [],
  };
}

export const FRIENDLY = {
  rate_limited: 'Today’s bill-reading limit is reached for your login. Enter this bill by hand or try again tomorrow.',
  too_large: 'The picture is too large. Take the photo a little further away or choose a smaller file.',
  not_configured: 'Bill reading is not switched on yet (ANTHROPIC_API_KEY secret missing in Supabase).',
  unreadable: 'The bill couldn’t be read clearly. Retake the photo flat and in good light, or enter it by hand.',
  reader_failed: 'The bill reader is busy. Try again in a minute.',
  no_credit: 'Bill reading is paused: the AI service account has run out of credit. Ask your Basix administrator to top it up.',
  bad_key: 'Bill reading is paused: the AI service key is not valid any more. Ask your Basix administrator to renew ANTHROPIC_API_KEY.',
  bad_model: 'Bill reading is paused: the reading model is not available. Ask your Basix administrator to check the bill reader settings.',
};

/** files: File[]; returns {result, images} */
export async function readBill(sb, files, kind, company) {
  const images = [];
  for (const f of files) images.push(...await fileToImages(f));
  if (!images.length) throw new Error('Choose a photo or PDF of the bill.');
  const { data, error } = await sb.functions.invoke('read-bill', {
    body: { prompt: prompt(kind, company), images: images.slice(0, 3).map(i => ({ type: i.type, b64: i.b64 })) },
  });
  if (error) {
    let code = '';
    try { const j = await error.context.json(); code = j.error || ''; } catch (_) { /* ignore */ }
    if (error.context && error.context.status === 401) throw new Error('Your login has no access to bill reading. Ask your administrator to add you to the company.');
    throw new Error(FRIENDLY[code] || code || 'The bill reader could not be reached. Check your internet connection.');
  }
  if (!data || !data.result) throw new Error(FRIENDLY.unreadable);
  return { result: normalise(data.result), images };
}
