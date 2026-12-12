/* global MediaRecorder, AudioContext, MediaStream */
/* Screen recorder — firm staff only (S.admin).
   Records the screen (a Basix tab, a window or the whole screen) with the microphone voice, in the browser itself.
   Afterwards: watch it, Download it, Share it (phone / computer share sheet), or make a share link that works for 7 days
   (private Storage bucket 'recordings', upload and signed links only for firm admins: policies rec_admin_*).
   Shared videos live 24 hours: the link expires after 24 h and older files are removed (purgeOld, run when a firm admin opens Basix). */
import { S, sb, esc, toast, errMsg, modal, confirmBox, coName } from './core.js';

const REC = { onDone: null, mr: null, streams: [], chunks: [], t0: 0, paused: 0, pauseAt: 0, timer: null, bar: null, ac: null, mime: '' };
const LINK_HOURS = 24;

export const recSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && window.MediaRecorder);
export const recBtn = () => (S.admin && recSupported()) ? `<button class="btn sm noprint" id="recb" title="Record the screen with your voice, then download or send the video">${REC.mr ? '■ Stop recording' : '● Record'}</button>` : '';
let purged = false;
/** delete shared videos older than 24 hours (firm admins only; once per page load) */
async function purgeOld() {
  if (purged || !S.admin || !sb) return; purged = true;
  try {
    const cut = Date.now() - LINK_HOURS * 3600000, dead = [];
    const { data: dirs } = await sb.storage.from('recordings').list('', { limit: 100 });
    for (const d of dirs || []) {
      if (d.id) { if (Date.parse(d.created_at) < cut) dead.push(d.name); continue; }   // a file at the top
      const { data: fs } = await sb.storage.from('recordings').list(d.name, { limit: 1000 });
      (fs || []).forEach(f => { if (f.id && Date.parse(f.created_at) < cut) dead.push(`${d.name}/${f.name}`); });
    }
    if (dead.length) await sb.storage.from('recordings').remove(dead);
  } catch (_) { /* try again next time */ }
}
export function bindRec() {
  purgeOld();
  const b = document.getElementById('recb'); if (!b) return;
  b.onclick = () => (REC.mr ? stopRec() : startRec());
}
/** record for another feature (video tutorials): screen only unless mic is true; onDone(blob, type, seconds) gets the video */
export function recordFor(onDone, { mic = false } = {}) {
  if (REC.mr) { toast('A recording is already running', true); return; }
  if (!recSupported()) { toast('This browser cannot record the screen. Use Chrome or Edge on a computer.', true); return; }
  startRec({ mic, onDone });
}

function pickMime() {
  const c = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (_) { return false; } }) || '';
}
const fmtT = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const secs = () => Math.max(0, ((REC.pauseAt || Date.now()) - REC.t0 - REC.paused) / 1000);

async function startRec({ mic: wantMic = true, onDone = null } = {}) {
  let screen, mic = null;
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 24 }, audio: true, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'include' });
  } catch (e) { if (e && e.name !== 'NotAllowedError') toast(errMsg(e), true); return; }
  if (wantMic) {
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (_) { toast('Microphone not allowed — recording the screen without your voice', true); }
  }
  // mix the screen's own sound (if any) with the microphone into one track
  const tracks = [...screen.getVideoTracks()];
  const audioIn = [screen, mic].filter(s => s && s.getAudioTracks().length);
  if (audioIn.length) {
    const ac = new AudioContext(), dest = ac.createMediaStreamDestination();
    audioIn.forEach(s => ac.createMediaStreamSource(s).connect(dest));
    tracks.push(...dest.stream.getAudioTracks()); REC.ac = ac;
  }
  REC.mime = pickMime();
  const mr = new MediaRecorder(new MediaStream(tracks), { ...(REC.mime ? { mimeType: REC.mime } : {}), videoBitsPerSecond: 1200000, audioBitsPerSecond: 96000 });
  REC.onDone = onDone; REC.mr = mr; REC.streams = [screen, mic].filter(Boolean); REC.chunks = []; REC.t0 = Date.now(); REC.paused = 0; REC.pauseAt = 0;
  mr.ondataavailable = e => { if (e.data && e.data.size) REC.chunks.push(e.data); };
  mr.onstop = finished;
  screen.getVideoTracks()[0].addEventListener('ended', () => { if (REC.mr) stopRec(); });   // "Stop sharing" in the browser bar
  mr.start(1000);
  showBar(); refreshBtn();
}

function showBar() {
  const bar = document.createElement('div');
  bar.className = 'noprint'; bar.id = 'recbar';
  bar.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:9999;background:#1f2937;color:#fff;border-radius:999px;padding:8px 10px 8px 14px;display:flex;gap:10px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.3);font-size:14px';
  bar.innerHTML = `<span id="recdot" style="width:10px;height:10px;border-radius:50%;background:#ef4444;display:inline-block"></span><b id="rect">00:00</b>
    <button type="button" id="recp" style="background:#374151;color:#fff;border:0;border-radius:999px;padding:5px 12px;cursor:pointer">Pause</button>
    <button type="button" id="recs" style="background:#ef4444;color:#fff;border:0;border-radius:999px;padding:5px 12px;cursor:pointer;font-weight:600">Stop</button>`;
  document.body.appendChild(bar); REC.bar = bar;
  bar.querySelector('#recs').onclick = stopRec;
  bar.querySelector('#recp').onclick = e => {
    if (!REC.mr) return;
    if (REC.mr.state === 'recording') { REC.mr.pause(); REC.pauseAt = Date.now(); e.target.textContent = 'Resume'; bar.querySelector('#recdot').style.background = '#9ca3af'; }
    else { REC.mr.resume(); REC.paused += Date.now() - REC.pauseAt; REC.pauseAt = 0; e.target.textContent = 'Pause'; bar.querySelector('#recdot').style.background = '#ef4444'; }
  };
  REC.timer = setInterval(() => { const t = bar.querySelector('#rect'); if (t) t.textContent = fmtT(secs()); }, 500);
}
function refreshBtn() { const b = document.getElementById('recb'); if (b) b.textContent = REC.mr ? '■ Stop recording' : '● Record'; }

function stopRec() {
  const mr = REC.mr; if (!mr) return;
  if (mr.state !== 'inactive') mr.stop(); else finished();
}
function cleanup() {
  REC.streams.forEach(s => s.getTracks().forEach(t => t.stop())); REC.streams = [];
  if (REC.ac) { try { REC.ac.close(); } catch (_) { /* closed */ } REC.ac = null; }
  clearInterval(REC.timer); REC.timer = null;
  if (REC.bar) { REC.bar.remove(); REC.bar = null; }
  REC.mr = null; refreshBtn();
}

function finished() {
  const dur = secs(), type = (REC.mime || 'video/webm').split(';')[0];
  const blob = new Blob(REC.chunks, { type }), done = REC.onDone; REC.chunks = []; REC.onDone = null;
  cleanup();
  if (!blob.size) { toast('Nothing was recorded', true); return; }
  if (done) done(blob, type, dur); else afterRec(blob, type, dur);
}

function afterRec(blob, type, dur) {
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  const stamp = new Date(), pad = n => String(n).padStart(2, '0');
  const co = S.co ? (coName() || S.co.key) : 'Basix';
  const def = `Basix ${co} ${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}${pad(stamp.getMinutes())}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const url = URL.createObjectURL(blob), mb = blob.size / 1048576;
  let kept = false;
  const file = () => new File([blob], `${(m.el.querySelector('#recn').value || def).trim()}.${ext}`, { type });
  const canShareFile = (() => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File([blob], 'x.' + ext, { type })] })); } catch (_) { return false; } })();
  const m = modal(`<h2 style="margin-top:0">Recording ready <span class="muted small">${fmtT(dur)} · ${mb.toFixed(1)} MB · ${ext.toUpperCase()}</span></h2>
    <video src="${url}" controls playsinline style="width:100%;max-height:52vh;background:#000;border-radius:8px"></video>
    <label class="f" style="margin-top:10px">File name<input id="recn" value="${esc(def)}"></label>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn primary" id="recdl">Download</button>
      ${canShareFile ? '<button class="btn" id="recsh">Share…</button>' : ''}
      <button class="btn" id="reclk">Make a share link (24 hours)</button>
      <span class="grow"></span><button class="btn ghost" id="recx">Close</button>
    </div>
    <div id="reclink" style="margin-top:10px"></div>
    ${ext === 'webm' ? '<p class="small muted" style="margin-top:8px">This browser saves WEBM. It plays in Chrome, Edge and on Android; for iPhone users send the share link.</p>' : ''}`);
  const close = async () => {
    if (!kept && !(await confirmBox('Close without downloading or sending? The recording will be lost.', 'Close'))) return;
    URL.revokeObjectURL(url); m.close();
  };
  m.el.querySelector('#recx').onclick = close;
  m.el.querySelector('#recdl').onclick = () => {
    const a = document.createElement('a'); a.href = url; a.download = file().name; document.body.appendChild(a); a.click(); a.remove(); kept = true;
  };
  const sh = m.el.querySelector('#recsh');
  if (sh) sh.onclick = async () => { try { await navigator.share({ files: [file()], title: file().name }); kept = true; } catch (e) { if (e && e.name !== 'AbortError') toast(errMsg(e), true); } };
  m.el.querySelector('#reclk').onclick = async e => {
    const b = e.target; b.disabled = true; b.textContent = 'Uploading…';
    try {
      const d = new Date(), id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
      const path = `${d.getFullYear()}-${pad(d.getMonth() + 1)}/${id}.${ext}`;
      const up = await sb.storage.from('recordings').upload(path, blob, { contentType: type, upsert: false });
      if (up.error) throw up.error;
      const sg = await sb.storage.from('recordings').createSignedUrl(path, LINK_HOURS * 3600, { download: false });
      if (sg.error) throw sg.error;
      kept = true; const link = sg.data.signedUrl, until = new Date(Date.now() + LINK_HOURS * 3600000);
      const msg = `${file().name.replace(/\.\w+$/, '')}: ${link}`;
      m.el.querySelector('#reclink').innerHTML = `<div class="note"><b>Share link</b> — anyone with this link can watch until ${until.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}; after that the video is deleted.
        <input id="recurl" readonly value="${esc(link)}" style="width:100%;margin:6px 0">
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" id="reccp">Copy link</button>
        <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">WhatsApp</a>
        <a class="btn sm" href="mailto:?subject=${encodeURIComponent(file().name.replace(/\.\w+$/, ''))}&body=${encodeURIComponent(msg)}">Email</a></div></div>`;
      m.el.querySelector('#reccp').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (_) { m.el.querySelector('#recurl').select(); } };
      b.textContent = 'Link made';
    } catch (er) {
      b.disabled = false; b.textContent = `Make a share link (24 hours)`;
      toast(/exceed|size|large|413/i.test(String(er && (er.message || er.statusCode))) ? 'The video is too big for a link — Download it and send the file, or record a shorter video' : errMsg(er), true);
    }
  };
}
