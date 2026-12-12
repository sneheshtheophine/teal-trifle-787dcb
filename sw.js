// Basix service worker: makes the portal installable and opens fast.
// Company data always comes live from Supabase and is never stored here.
const VERSION = 'ezb-v316';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg?v=b1', '/icons/icon-192.png?v=b1',
  '/assets/app.css?v=92', '/assets/config.js?v=70', '/assets/app.js?v=125', '/assets/core.js', '/assets/engine.js', '/assets/recorder.js', '/assets/tutorials.js', '/assets/armsquote.js', '/assets/drivers.js', '/assets/prices.js',
  '/assets/forms.js', '/assets/reports.js', '/assets/admin.js', '/assets/ui.js', '/assets/billreader.js', '/assets/doccontrol.js', '/assets/manpower.js', '/assets/trips.js', '/assets/pos.js', '/assets/vans.js', '/assets/tallysync.js', '/assets/factory.js', '/assets/stockmgmt.js', '/assets/chat.js', '/assets/attach.js', '/assets/plates.js', '/assets/pinreport.js', '/assets/audit.js', '/assets/voucherpdf.js', '/assets/bulkentry.js', '/assets/approvals.js', '/assets/parties.js', '/assets/timesheets.js', '/assets/addnew.js', '/assets/datefmt.js', '/assets/rawbt.js', '/assets/punch.js', '/assets/monthly.js', '/assets/leads.js', '/assets/engage.js', '/assets/xlsxexport.js', '/assets/features.js', '/assets/vanreport.js', '/assets/mobilepick.js', '/assets/credit.js', '/assets/posdaily.js', '/assets/grocery.js', '/assets/camscan.js', '/assets/jobs.js', '/assets/joborders.js', '/assets/dashboard.js', '/assets/opsguide.js', '/assets/docreader.js', '/assets/hrcore.js', '/assets/bankacc.js', '/assets/payroll.js', '/assets/tsprojects.js', '/assets/fx.js', '/assets/icb.js', '/assets/soa.js', '/assets/partners.js', '/assets/accom.js', '/assets/bankrec.js', '/assets/lpo.js', '/assets/projects.js', '/assets/access.js', '/assets/workshop.js', '/assets/tallyrecon.js', '/assets/einvoice.js'];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com)\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;                       // saves, logins, bill reading: always live
  if (/supabase\.co$/.test(url.hostname)) return;         // never cache company data
  if (req.mode === 'navigate') {                          // pages: newest version, offline fallback
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put('/index.html', c)); return r; })
      .catch(() => caches.match('/index.html')));
    return;
  }
  if (url.origin === location.origin) {            // app files: newest from the web; saved copy only when offline
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; })
      .catch(() => caches.match(req).then(hit => hit || caches.match(req, { ignoreSearch: true }))));
    return;
  }
  if (CDN.test(req.url)) {                           // pinned libraries never change: saved copy first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; })));
  }
});
