// Scan barcodes with the phone camera. Chrome on Android reads them with the built-in BarcodeDetector; other browsers
// (iPhone Safari) use the ZXing library. "Keep scanning" adds one item after another without closing the camera.
const ZX = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let zxLoading = null;
const loadZX = () => window.ZXing ? Promise.resolve(window.ZXing) : (zxLoading ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = ZX; s.onload = () => res(window.ZXing); s.onerror = () => { zxLoading = null; rej(new Error('Could not load the barcode reader. Check the internet.')); }; document.head.appendChild(s); }));
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'qr_code'];
const beep = () => { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(); o.frequency.value = 1200; o.connect(c.destination); o.start(); setTimeout(() => { o.stop(); c.close(); }, 90); } catch (_) { /* ignore */ } if (navigator.vibrate) navigator.vibrate(60); };

/** Opens the camera. onCode(code) is called for each barcode read; with keep = false the camera closes after the first. */
export function openScanner({ onCode, keep = false, title = 'Scan barcode' } = {}) {
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" style="max-width:520px;width:96vw;padding:12px">
    <div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${title}</h2><button class="btn sm" data-x>Close</button></div>
    <div style="position:relative;margin-top:8px;background:#000;border-radius:10px;overflow:hidden;aspect-ratio:4/3">
      <video playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
      <div style="position:absolute;left:10%;right:10%;top:38%;height:24%;border:3px solid rgba(255,255,255,.85);border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,.25)"></div></div>
    <p class="small" data-msg style="margin:8px 0 0">Point the camera at the barcode and hold steady.</p>
    <label class="check" style="margin-top:6px"><input type="checkbox" data-keep ${keep ? 'checked' : ''}> Keep scanning (add items one after another)</label>
    <div data-last class="small muted" style="margin-top:4px"></div></div>`;
  document.body.appendChild(o);
  const video = o.querySelector('video'), msg = o.querySelector('[data-msg]'), last = o.querySelector('[data-last]');
  let stream = null, stop = false, zxr = null, lastCode = '', lastAt = 0, count = 0;
  const close = () => { stop = true; try { zxr && zxr.reset(); } catch (_) { /* ignore */ } if (stream) stream.getTracks().forEach(t => t.stop()); o.remove(); };
  o.querySelector('[data-x]').onclick = close;
  const got = code => {
    code = String(code || '').trim(); if (!code) return;
    if (code === lastCode && Date.now() - lastAt < 1800) return;   // the same label held in front of the camera
    lastCode = code; lastAt = Date.now(); beep(); count++;
    try { onCode && onCode(code); } catch (_) { /* ignore */ }
    if (!o.querySelector('[data-keep]').checked) close(); else last.textContent = `Scanned ${count}: ${code}`;
  };
  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
    } catch (e) { msg.textContent = e && e.name === 'NotAllowedError' ? 'Camera blocked. Allow the camera for this site in the browser settings.' : 'Could not open the camera.'; return; }
    if ('BarcodeDetector' in window) {
      let det; try { const ok = await window.BarcodeDetector.getSupportedFormats(); det = new window.BarcodeDetector({ formats: FORMATS.filter(f => ok.includes(f)) }); } catch (_) { det = null; }
      if (det) { const tick = async () => { if (stop) return; try { const r = await det.detect(video); if (r && r[0]) got(r[0].rawValue); } catch (_) { /* next frame */ } setTimeout(tick, 180); }; tick(); return; }
    }
    try {
      const Z = await loadZX(); zxr = new Z.BrowserMultiFormatReader();
      zxr.decodeFromVideoElementContinuously ? zxr.decodeFromVideoElementContinuously(video, r => { if (r && !stop) got(r.getText()); })
        : zxr.decodeFromVideoDevice(undefined, video, r => { if (r && !stop) got(r.getText()); });
    } catch (e) { msg.textContent = e.message || 'This browser cannot read barcodes.'; }
  })();
  return close;
}
