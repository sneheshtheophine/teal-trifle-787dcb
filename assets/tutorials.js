/* global SpeechSynthesisUtterance */
/* Video tutorials — firm staff only (master register → Video tutorials).
   Choose a company (e.g. ABK Trading): the entries that company uses are listed (same list as the Operations guide).
   Each entry type has ONE tutorial shared by all companies: a screen video (no sound) + a voice script that a female
   voice reads while the video plays (the browser's own speech voice — free, no API key), with captions.
   Files: private Storage bucket 'tutorials' (admin only, policies tut_admin_*): <topic>.mp4|webm and <topic>.json
   { ext, script: [{ t: seconds, x: text }], updated, by }. Kept until replaced (not the 24-hour rule of shared recordings). */
import { S, sb, $, esc, errMsg, toast, modal, confirmBox } from './core.js';
import { featureOn } from './features.js';
import { TOPICS } from './opsguide.js';
import { recordFor, recSupported } from './recorder.js';

const B = () => sb.storage.from('tutorials');
const plain = h => String(h || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s*→\s*/g, ', then ').replace(/\s+/g, ' ').trim();
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const toSec = v => { const m = String(v).trim().match(/^(\d+):(\d{1,2})$/); return m ? +m[1] * 60 + +m[2] : (isFinite(+v) ? +v : NaN); };

/** default narration: the topic's description and steps, timed by reading speed (≈2.5 words a second + a pause) */
function defaultScript(t) {
  const lines = [`${t[1]}. ${plain(t[3])}`, ...t[4].map((s, i) => `Step ${i + 1}. ${plain(s)}`), ...(t[5] ? [`Good to know: ${plain(t[5])}`] : [])];
  return autoTime(lines.map(x => ({ t: 0, x })), 1);
}
function autoTime(script, start = 1) {
  let at = start;
  return script.map(l => { const r = { t: Math.round(at), x: l.x }; at += l.x.split(/\s+/).length / 2.5 + 1.2; return r; });
}
const scriptText = sc => sc.map(l => `${mmss(l.t)} | ${l.x}`).join('\n');
function parseScript(txt) {
  return txt.split('\n').map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(\d+:\d{1,2}|\d+)\s*\|\s*(.+)$/);
    return m ? { t: toSec(m[1]), x: m[2].trim() } : { t: NaN, x: s };
  }).map((l, i, a) => ({ ...l, t: isFinite(l.t) ? l.t : (i ? (a[i - 1].t || 0) + 6 : 1) }));
}

/* ---------- female voice ---------- */
let voices = [];
const loadVoices = () => new Promise(res => {
  if (!window.speechSynthesis) return res([]);
  const v = speechSynthesis.getVoices(); if (v.length) return res(v);
  speechSynthesis.onvoiceschanged = () => res(speechSynthesis.getVoices()); setTimeout(() => res(speechSynthesis.getVoices()), 1500);
});
const FEMALE = /female|woman|samantha|victoria|karen|moira|tessa|fiona|serena|susan|zira|hazel|aria|jenny|libby|sonia|natasha|emma|ava|allison|kate|catherine|google uk english female|google us english/i;
function femaleVoice() {
  const en = voices.filter(v => /^en(-|_|$)/i.test(v.lang));
  const pref = localStorage.getItem('ezb-tut-voice');
  return en.find(v => v.name === pref) || en.find(v => FEMALE.test(v.name) && /GB|AE|IN|AU/i.test(v.lang)) || en.find(v => FEMALE.test(v.name)) || en[0] || voices[0] || null;
}
function say(text, voice) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = 0.98; u.pitch = 1.08;
  speechSynthesis.speak(u);
}

/* ---------- the page ---------- */
export async function renderTutorials(main, query) {
  main.innerHTML = '<div class="pagehead"><div class="grow"><h1>Video tutorials</h1><p>Loading…</p></div></div>';
  voices = await loadVoices();
  const [{ data, error }, files] = await Promise.all([sb.from('docs').select('register_key,data').eq('path', 'registry'), B().list('', { limit: 500 })]);
  if (error) { main.innerHTML = `<div class="note warn">${esc(errMsg(error))}</div>`; return; }
  const have = new Set((files.data || []).map(f => f.name));
  const name = r => (S.regs.find(x => x.key === r.register_key) || {}).name || r.data.companyName || r.register_key;
  const rows = (data || []).filter(r => S.regs.some(x => x.key === r.register_key)).sort((a, b) => String(name(a)).localeCompare(String(name(b))));
  const en = voices.filter(v => /^en(-|_|$)/i.test(v.lang)), fv = femaleVoice();
  main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Video tutorials</h1><p>Firm staff only. Choose a company, then the entry: the tutorial plays with a female voice explaining each step. One tutorial per entry, shared by every company.</p></div></div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
      <label class="f" style="min-width:280px">Company<select id="tuco"><option value="">All entries (no company)</option>${rows.map(r => `<option value="${esc(r.register_key)}" ${r.register_key === (query.get('co') || '') ? 'selected' : ''}>${esc(name(r))}</option>`).join('')}</select></label>
      <label class="f" style="min-width:240px">Voice<select id="tuvo">${en.length ? en.map(v => `<option ${fv && v.name === fv.name ? 'selected' : ''}>${esc(v.name)}</option>`).join('') : '<option>No voice on this computer</option>'}</select></label>
      <button class="btn" id="tutest">▶ Test voice</button>
    </div>
    <div id="tulist"></div>`;
  const draw = () => {
    const key = $('#tuco', main).value, r = rows.find(x => x.register_key === key);
    const on = k => (r ? featureOn(k, r.data) : true), list = TOPICS.filter(t => t[2](on));
    $('#tulist', main).innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">${list.map(t => {
      const vid = [...have].some(n => n.startsWith(t[0] + '.') && !n.endsWith('.json'));
      return `<div class="panel" style="margin:0;display:flex;flex-direction:column;gap:6px"><b>${esc(t[1])}</b><span class="small muted" style="flex:1">${t[3]}</span>
        <div class="row" style="gap:6px;flex-wrap:wrap">${vid ? `<button class="btn primary sm" data-play="${t[0]}">▶ Play tutorial</button>` : '<span class="badge">No video yet</span>'}
        <button class="btn sm" data-make="${t[0]}">${vid ? 'Replace / edit' : '+ Make tutorial'}</button></div></div>`;
    }).join('')}</div>`;
  };
  $('#tuco', main).onchange = () => { history.replaceState(null, '', `/tutorials${$('#tuco', main).value ? '?co=' + encodeURIComponent($('#tuco', main).value) : ''}`); draw(); };
  $('#tuvo', main).onchange = e => { try { localStorage.setItem('ezb-tut-voice', e.target.value); } catch (_) { /* private mode */ } };
  $('#tutest', main).onclick = () => { if (!window.speechSynthesis) return toast('This browser has no speech voice', true); speechSynthesis.cancel(); say('Hello! I will guide you through each entry in Basix, step by step.', femaleVoice()); };
  $('#tulist', main).onclick = async e => {
    const p = e.target.closest('[data-play]'), m = e.target.closest('[data-make]');
    const t = TOPICS.find(x => x[0] === (p || m || {}).dataset?.[p ? 'play' : 'make']); if (!t) return;
    const r = rows.find(x => x.register_key === $('#tuco', main).value);
    if (p) play(t, r ? name(r) : ''); else make(t, have, draw);
  };
  draw();
}

async function meta(t) {
  const { data } = await B().download(`${t[0]}.json`);
  if (!data) return null;
  try { return JSON.parse(await data.text()); } catch (_) { return null; }
}

async function play(t, coLabel) {
  const mt = await meta(t);
  if (!mt) { toast('This tutorial has no video yet', true); return; }
  const sg = await B().createSignedUrl(`${t[0]}.${mt.ext}`, 3600);
  if (sg.error) { toast(errMsg(sg.error), true); return; }
  const script = (mt.script && mt.script.length ? mt.script : defaultScript(t)).slice().sort((a, b) => a.t - b.t);
  const voice = femaleVoice();
  const m = modal(`<h2 style="margin-top:0">${esc(t[1])}${coLabel ? ` <span class="muted small">· ${esc(coLabel)}</span>` : ''}</h2>
    <video id="tuv" src="${esc(sg.data.signedUrl)}" controls playsinline muted style="width:100%;max-height:60vh;background:#000;border-radius:8px"></video>
    <div id="tucap" style="min-height:3.2em;margin-top:8px;padding:8px 12px;background:#F4F6F8;border-radius:8px;font-size:15px"></div>
    <div class="row" style="justify-content:space-between;margin-top:8px"><label class="check small"><input type="checkbox" id="tuvoice" checked> Voice</label><button class="btn ghost" id="tux">Close</button></div>`);
  const v = m.el.querySelector('#tuv'), cap = m.el.querySelector('#tucap'), vOn = () => m.el.querySelector('#tuvoice').checked;
  let next = 0;
  const reset = () => { if (window.speechSynthesis) speechSynthesis.cancel(); next = script.findIndex(l => l.t >= v.currentTime - 0.2); if (next < 0) next = script.length; };
  v.addEventListener('timeupdate', () => {
    while (next < script.length && v.currentTime >= script[next].t) {
      cap.textContent = script[next].x;
      if (vOn()) say(script[next].x, voice);
      next++;
    }
  });
  v.addEventListener('seeking', reset);
  v.addEventListener('pause', () => { if (window.speechSynthesis) speechSynthesis.pause(); });
  v.addEventListener('play', () => { if (window.speechSynthesis) speechSynthesis.resume(); });
  v.addEventListener('ended', () => { cap.textContent = 'End of the tutorial.'; });
  const close = () => { if (window.speechSynthesis) speechSynthesis.cancel(); v.pause(); m.close(); };
  m.el.querySelector('#tux').onclick = close;
  v.play().catch(() => { /* the user presses play */ });
}

async function make(t, have, redraw) {
  const mt = await meta(t);
  let blob = null, type = '', ext = mt ? mt.ext : '';
  const m = modal(`<h2 style="margin-top:0">${mt ? 'Replace / edit' : 'Make'} tutorial: ${esc(t[1])}</h2>
    <ol class="small" style="margin:0 0 10px 18px;padding:0"><li>Open a test company (e.g. Abc Test) in another tab, then press <b>● Record screen</b> and choose that tab. Do the entry slowly, without speaking (the female voice is added from the script).</li>
      <li>Or upload a video you already have (MP4 / WEBM).</li><li>Check the voice script: one line per step, <b>time | words</b>. The voice reads each line when the video reaches its time.</li></ol>
    <div class="row" style="gap:8px;flex-wrap:wrap">${recSupported() ? '<button class="btn primary" id="tmrec">● Record screen</button>' : ''}<label class="btn">Upload video<input type="file" id="tmup" accept="video/mp4,video/webm" hidden></label><span id="tmvid" class="small muted">${mt ? 'Current video kept unless you record or upload a new one.' : 'No video yet.'}</span></div>
    <label class="f" style="margin-top:10px">Voice script (time | words)<textarea id="tmsc" rows="10" style="font-family:inherit">${esc(scriptText(mt && mt.script && mt.script.length ? mt.script : defaultScript(t)))}</textarea></label>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" id="tmauto">Re-time from reading speed</button><button class="btn sm" id="tmdef">Reset to the standard steps</button><button class="btn sm" id="tmhear">▶ Hear the script</button>
      <span class="grow"></span><button class="btn ghost" id="tmx">Cancel</button><button class="btn primary" id="tmsave">Save tutorial</button></div>`);
  const sc = m.el.querySelector('#tmsc'), info = m.el.querySelector('#tmvid');
  const got = (b, ty) => { blob = b; type = ty; ext = ty.includes('mp4') ? 'mp4' : 'webm'; info.textContent = `New video ready: ${(b.size / 1048576).toFixed(1)} MB (${ext.toUpperCase()})`; };
  const rec = m.el.querySelector('#tmrec');
  if (rec) rec.onclick = () => recordFor((b, ty) => got(b, ty));
  m.el.querySelector('#tmup').onchange = e => { const f = e.target.files[0]; if (f) got(f, f.type || (f.name.endsWith('.mp4') ? 'video/mp4' : 'video/webm')); };
  m.el.querySelector('#tmauto').onclick = () => { sc.value = scriptText(autoTime(parseScript(sc.value), 1)); };
  m.el.querySelector('#tmdef').onclick = () => { sc.value = scriptText(defaultScript(t)); };
  m.el.querySelector('#tmhear').onclick = () => { if (!window.speechSynthesis) return; speechSynthesis.cancel(); const v = femaleVoice(); parseScript(sc.value).forEach(l => say(l.x, v)); };
  m.el.querySelector('#tmx').onclick = () => { if (window.speechSynthesis) speechSynthesis.cancel(); m.close(); };
  m.el.querySelector('#tmsave').onclick = async e => {
    if (!blob && !mt) { toast('Record or upload the video first', true); return; }
    const script = parseScript(sc.value); if (!script.length) { toast('Write at least one line of the voice script', true); return; }
    const b = e.target; b.disabled = true; b.textContent = 'Saving…';
    try {
      if (blob) {
        const up = await B().upload(`${t[0]}.${ext}`, blob, { contentType: type, upsert: true }); if (up.error) throw up.error;
        const old = mt && mt.ext !== ext ? `${t[0]}.${mt.ext}` : ''; if (old) await B().remove([old]);
      }
      const js = new Blob([JSON.stringify({ ext, script, updated: new Date().toISOString(), by: S.user && S.user.email })], { type: 'application/json' });
      const u2 = await B().upload(`${t[0]}.json`, js, { contentType: 'application/json', upsert: true }); if (u2.error) throw u2.error;
      have.add(`${t[0]}.${ext}`); have.add(`${t[0]}.json`);
      if (window.speechSynthesis) speechSynthesis.cancel();
      m.close(); toast('Tutorial saved'); redraw();
    } catch (er) {
      b.disabled = false; b.textContent = 'Save tutorial';
      toast(/exceed|size|large|413/i.test(String(er && (er.message || er.statusCode))) ? 'The video is too big — record a shorter tutorial (under about 5 minutes)' : errMsg(er), true);
    }
  };
  if (!mt) return;
  m.el.querySelector('#tmx').insertAdjacentHTML('beforebegin', '<button class="btn sm ghost" id="tmdel" style="color:#b42318">Delete tutorial</button>');
  m.el.querySelector('#tmdel').onclick = async () => {
    if (!(await confirmBox(`Delete the ${t[1]} tutorial (video and script)?`, 'Delete'))) return;
    await B().remove([`${t[0]}.${mt.ext}`, `${t[0]}.json`]); have.delete(`${t[0]}.${mt.ext}`); have.delete(`${t[0]}.json`); m.close(); toast('Tutorial deleted'); redraw();
  };
}
