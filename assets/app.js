import './datefmt.js';
import './xlsxexport.js';   // ⬇ Excel on every page with a table   // every date field shows DD/MM/YYYY
import { OFFLINE, S, sb, CFG, E, $, $$, esc, fmt, fdate, today, toast, modal, confirmBox, errMsg, slug, drcr,
  loadIdentity, resolveSlug, openCompany, ctx, st, vatReg, ccOn, platesOn, platesOf, ownershipsOf, ownershipById, coName, invalidate, partnersOn, partnerList, partnerName, einvOn, signOutNow } from './core.js';
import { renderOwnerships, renderOwnership, renderPlate, platesBoard } from './plates.js';
import { setRouter, go, base, periodBar, bindPeriod } from './ui.js';
import { renderList, renderForm, renderPrint, renderProforma, typeOfPage } from './forms.js';
import { renderLpo, lpoOn } from './lpo.js';
import { renderOutsideStaff, renderTsInvoice, formHireQuote, isHireQuote } from './manpower.js';
import { fleetOn, renderFleet, renderTrips, renderTripInvoice, renderTripBill, renderVehicleReport, renderDiesel, renderDriverReport, renderVehDriver } from './trips.js';
import { renderSalesProjects } from './projects.js';
import { renderReport, REPORTS } from './reports.js';
import { renderPOS } from './pos.js';
import { renderProduction, renderWastage, renderDailyStock, renderStoreRegister, productionOn } from './factory.js';
import { renderStockManage } from './stockmgmt.js';
import { renderVanSales, renderVanLoad, vanMode, allPendingCount, renderVehicles, vehiclesBoard, vansOf, vanLogins } from './vans.js';
import { renderDocuments, renderAllDocuments, companyDocs, alertBanner, remindOnce, loadAllDocuments, alertsOf, docState } from './doccontrol.js';
import { renderBulk, BULK_TYPES } from './bulkentry.js';
import { renderSettings, renderItems, renderLedgers, renderCostCentres, renderBackups, renderImport, renderTally } from './admin.js';
import { renderActivity, canAudit } from './audit.js';
import { renderParties, renderStatement } from './parties.js';
import { renderPunchPublic, renderPunchLog, renderSiteTasks } from './punch.js';
import { renderMonthly } from './monthly.js';
import { renderLeads } from './leads.js';
import { renderEngagements } from './engage.js';
import { renderVanReport } from './vanreport.js';
import { renderOverdue, renderCashClose } from './credit.js';
import { renderPosDaily } from './posdaily.js';
import { renderDayEnd, renderLowStock, renderExpiry } from './grocery.js';
import { renderEstimates } from './jobs.js';
import { renderJobOrders } from './joborders.js';
import { renderDashboard } from './dashboard.js';
import { renderOpsGuide } from './opsguide.js';
import { renderTutorials } from './tutorials.js';
import { renderTsProjects, renderTsOvertime, renderTsDaily, renderTsSummary, renderTsEmployees } from './tsprojects.js';
import { renderHrEmployees, renderHrExpiry } from './hrcore.js';
import { renderLeave, renderAdvances, renderPayroll, renderGratuity } from './payroll.js';
import { renderIcb, icbCompanies } from './icb.js';
import { renderSoa } from './soa.js';
import { renderPartners } from './partners.js';
import { renderAccom, renderAccomDash } from './accom.js';
import { renderWorkshop, wsOn } from './workshop.js';
import { renderBankRec } from './bankrec.js';
import { renderTallyRecon, reconOn, openDupCount } from './tallyrecon.js';
import { docReadButton } from './docreader.js';
import { einvKpis, einvTable, einvDialog, einvClientCard } from './einvoice.js';
import { renderAccessController } from './access.js';
import { mountChat, renderChatInbox } from './chat.js';
import { featureOn, featureOfPath, featureOfHref, lockedBy, lockedHref, renderLocked, renderFeatureMatrix, renderMasterAccess, BUSINESS_TYPES, featuresFor } from './features.js';
import { renderSheet, renderTsDay, renderTsReport, renderTsPay, renderPayslips, renderProjectReport, renderLabour, renderSupervisors, renderProjects, renderTsSettings, tsOn } from './timesheets.js';
import { renderApprovals, approvalSettings, waitingForMe, pendingAll } from './approvals.js';
import { recBtn, bindRec } from './recorder.js';
import { renderDriverApp, renderDriverReports, driverReportsOn } from './drivers.js';
import { renderPinPage, renderCashBooks, renderCashBook, renderRpReport, cashBookSettings, rpPinSettings, forgetPinSessions, copyText, pinOn } from './pinreport.js';

const app = $('#app');
const FIRM = CFG.firm;
const footer = () => `<div class="foot">Basix | Signed in as ${esc(S.user ? S.user.email : '')}</div>`;   // no firm name anywhere
setRouter(route);

/* ---------------- install as an app ---------------- */
let installEvt = null;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canInstall = () => !standalone() && (installEvt || isIOS() || /android/i.test(navigator.userAgent));
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $$('.instbtn').forEach(b => b.classList.remove('hidden')); });
window.addEventListener('appinstalled', () => { installEvt = null; $$('.instbtn').forEach(b => b.classList.add('hidden')); toast('Basix is installed. Open it from your home screen.'); });
async function installApp() {
  if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice; if (r.outcome === 'accepted') installEvt = null; return; }
  const steps = isIOS()
    ? `<ol><li>Open this page in <b>Safari</b> (not Chrome or WhatsApp's browser).</li><li>Tap the <b>Share</b> button (square with an arrow) at the bottom.</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. Basix now appears on your home screen.</li></ol>`
    : `<ol><li>Open this page in <b>Chrome</b>.</li><li>Tap the <b>⋮</b> menu at the top right.</li><li>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then tap <b>Install</b>.</li><li>Basix now appears on your home screen and in your app list.</li></ol>`;
  modal(`<h2>Install Basix</h2>${steps}<p class="muted small">It opens full screen with its own icon. You stay signed in, and bill photos use your phone's camera.</p><div class="row" style="justify-content:flex-end"><button class="btn primary" data-close>Done</button></div>`);
}
const installBtn = (cls = '') => `<button type="button" class="btn sm instbtn ${cls} ${canInstall() ? '' : 'hidden'}">Install app</button>`;
document.addEventListener('click', e => { if (e.target.closest('.instbtn')) installApp(); });

/* ---------------- boot ---------------- */
(async function boot() {
  if (OFFLINE) { app.innerHTML = `<div class="login"><div class="login-card"><span class="wordmark lg">Basi<b>x</b></span><p class="lead">You’re offline. Basix needs the internet to load your company’s figures. Connect, then tap Try again.</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div>`; window.addEventListener('online', () => location.reload()); return; }
  const { data } = await sb.auth.getSession();
  S.session = data.session; S.user = data.session ? data.session.user : null;
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'PASSWORD_RECOVERY') { S.session = session; S.user = session && session.user; history.replaceState({}, '', '/reset'); route(); return; }
    if (ev === 'SIGNED_OUT') { forgetPinSessions(); S.session = null; S.user = null; S.booted = false; S.co = null; route(); }
    if (ev === 'TOKEN_REFRESHED' || ev === 'USER_UPDATED') { S.session = session; }
  });
  window.addEventListener('popstate', () => { S.dirty = false; route(); });
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('click', e => {
    const a = e.target.closest('a[data-link]');
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.target !== '_blank') { e.preventDefault(); go(a.getAttribute('href')); }
  });
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.user) { e.preventDefault(); openFind(); } });
  route();
})();

async function ensureBoot() {
  if (S.booted) return;
  await loadIdentity(); S.booted = true;
}

async function route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(location.search);
  document.title = 'Basix';
  if (path.startsWith('/p/')) return renderPinPage(app);   // old shared cash book links: no longer open anything
  if (path === '/reset') return renderReset();
  { const pm = path.match(/^\/punch\/([^/]+)$/); if (pm) return renderPunchPublic(app, decodeURIComponent(pm[1])); }   // employee punch here without a login
  if (!S.session) { S.after = ['/login', '/none', '/reset'].includes(path) ? '/' : path + location.search; return renderLogin(); }
  try { await ensureBoot(); } catch (e) { return fatal(e); }
  { const dk = !S.admin && Object.keys(S.drvOf || {})[0];   // a driver login only ever opens its driver screen
    const dm = path.match(/^\/drv\/([^/]+)$/);
    if (dm && (S.admin || (S.drvOf || {})[dm[1]])) { if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return renderDriverApp(app, dm[1]); }
    if (dk) return go(`/drv/${dk}`, true); }
  if (path === '/' || path === '/login') {
    const vk = Object.keys(S.vanOf || {})[0], pk = !vk && Object.keys(S.ownershipOf || {})[0];
    const lock = vk || pk;
    if (S.after && S.after !== '/' && S.after !== '/login' && (!lock || S.after.startsWith(`/r/${lock}`))) { const a = S.after; S.after = null; return go(a, true); }
    S.after = null;
    if (S.docCtl && !lock && !(S.memberOf || []).length) return go('/documents', true);   // document controller login: the documents of every company
    if (!S.admin && !lock && S.regs.length > 1 && (await myGroups()).size) return go('/group', true);   // a group login lands on its group page
    return go(S.admin ? '/master' : vk ? `/r/${vk}/pos` : pk ? ownHome(pk) : (S.regs[0] ? '/r/' + S.regs[0].key : '/none'), true);
  }
  if (path === '/master') return S.admin ? renderMaster() : go('/', true);
  { const gm = path.match(/^\/g\/([^/]+)$/); if (gm) { document.title = 'Group | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderGroupPage(main, query, decodeURIComponent(gm[1])), false); } }
  if (path === '/group') { document.title = 'Group companies | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderGroupPage(main, query), false); }
  if (path === '/ops-guide') { if (!S.admin) return go('/', true); document.title = 'Client Operations Guide | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderOpsGuide(main, new URLSearchParams(location.search)), false); }
  if (path === '/access-control') { if (!S.admin) return go('/', true); document.title = 'Access controller | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderAccessController(main, new URLSearchParams(location.search)), false); }
  if (path === '/tutorials') { if (!S.admin) return go('/', true); document.title = 'Video tutorials | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderTutorials(main, new URLSearchParams(location.search)), false); }
  if (path === '/master-access') { if (!S.admin) return go('/', true); document.title = 'Master access | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderMasterAccess(main, new URLSearchParams(location.search)), false); }
  if (path === '/chat-inbox') { if (!S.admin) return go('/', true); document.title = 'Chat inbox | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderChatInbox(main, query), false); }
  if (path === '/features') { if (!S.admin) return go('/', true); document.title = 'Feature access | Basix'; if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; } return shell(main => renderFeatureMatrix(main), false); }
  if (path === '/none') return (S.admin || S.regs.length || Object.keys(S.vanOf || {}).length || Object.keys(S.ownershipOf || {}).length) ? go('/', true) : renderNone();
  if (path === '/documents') return (S.admin || S.docCtl) ? (document.title = 'Document controller | Basix', shell(main => renderAllDocuments(main), false)) : go('/', true);
  const m = path.match(/^\/r\/([^/]+)(?:\/(.*))?$/);
  if (!m) return shell(main => { main.innerHTML = `<h1>Page not found</h1><p><a data-link href="/">Go to your home page</a></p>`; }, false);
  const key = resolveSlug(m[1]);
  if (!key) return shell(main => {   // same answer whether the company exists or not: nothing is revealed
    main.innerHTML = `<h1>This login can’t open that company</h1><p>You are signed in as <b>${esc(S.user.email)}</b>. This login has no access to the company in this link, or the link is wrong.</p>
      <p>If you were given a different login for this company, sign out and sign in with it.</p>
      <div class="row"><a class="btn" data-link href="/">Go to my home page</a><button class="btn primary" id="soalt">Sign out and use another login</button></div>`;
    $('#soalt').onclick = () => signOutNow();   // the address stays, so the sign-in page reopens this link after sign-in
  }, false);
  if (key !== m[1]) return go(`/r/${key}${m[2] ? '/' + m[2] : ''}${location.search}`, true);
  const myVan = !S.admin && Object.keys(S.vanOf || {})[0];
  if (myVan && key !== myVan) return go(`/r/${myVan}/pos`, true);   // a van login only ever opens its own van
  const myOwn = !S.admin && !myVan && Object.keys(S.ownershipOf || {})[0];
  if (myOwn && key !== myOwn) return go(ownHome(myOwn), true);   // an ownership login only ever opens its own vehicles
  try {
    if (!S.co || S.co.key !== key) { app.innerHTML = loading('Opening company…'); await openCompany(key); }
  } catch (e) { return fatal(e); }
  document.title = `${coName()} | Basix`;
  const sub = m[2] || '';
  S.onRemote = null;
  shell(main => companyPage(main, sub, query), true, sub);
  if (!S.admin) remindOnce(companyDocs().map(x => ({ ...x, coName: coName() })), S.co.key, base() + '/documents');
}

const ownHome = key => `/r/${key}/ownerships/${encodeURIComponent(S.ownershipOf[key])}`;
function companyPage(main, sub, query) {
  const [a, b] = sub.split('/');
  if (S.co.driver && !['pos', 'van-load', 'van-report', 'pos-daily', 'documents'].includes(a)) return go(base() + '/pos', true);
  if (S.co.dcOnly && a !== 'documents') return go(base() + '/documents', true);   // document controller login: documents only
  const t = typeOfPage(a);
  if (S.co.rpOnly && !(t === 'receipt' || t === 'payment' || (t === 'contra' && S.co.rpContra) || (a === 'print' && b) || ((a === 'cashbook' || a === 'receipts-payments') && pinOn(S.co.key)))) return go(base() + '/receipts', true);   // receipts-and-payments login
  if (S.co.leadsOnly && a !== 'leads') return go(base() + '/leads', true);
  if (S.co.tsOnly && !['ts-projects', 'ts-daily', 'ts-summary', 'ts-overtime', 'site-projects', 'timesheets', 'timesheet', 'punch-log', 'site-tasks', 'project-report', 'timesheet-report', ...(S.co.tsManager ? ['labour', 'supervisors', 'timesheet-settings', 'timesheet-pay', 'payslips', 'ts-employees', ...(featureOn('hrcore') ? ['hr-employees', 'hr-expiry', 'hr-leave', 'hr-advances', 'payroll', 'hr-gratuity'] : [])] : [])].includes(a)) return go(base() + '/ts-projects', true);   // timesheet-to-projects login   // customer leads login: Marketing only
  if (S.co.supOnly && !['timesheet', 'timesheet-report', 'punch-log', 'ts-daily'].includes(a)) return go(base() + '/timesheet', true);   // supervisor login: its team's timesheets only
  if (S.co.ownership) {   // ownership login: its ownership page, its vehicles, and entries for those vehicles
    const own = (a === 'ownerships' && b && decodeURIComponent(b) === S.co.ownership) || (a === 'plates' && b && S.co.plates.includes(decodeURIComponent(b)));
    const entry = b && ['sales', 'purchase', 'receipt', 'payment'].includes(t);
    if (!own && !entry && !(a === 'print' && b)) return go(ownHome(S.co.key), true);
  }
  const live = fn => { S.onRemote = debounce(() => { if (!S.dirty) fn(); }, 600); fn(); };
  { const fk = lockedBy(a, b); if (fk) { document.title = `Not enabled | ${coName()} | Basix`; return renderLocked(main, fk); } }   // feature locked for this company
  if (a === 'ownerships' && platesOn()) return b ? live(() => renderOwnership(main, decodeURIComponent(b), query)) : live(() => renderOwnerships(main));
  if (a === 'plates' && platesOn()) return b ? live(() => renderPlate(main, decodeURIComponent(b), query)) : go(base() + '/ownerships', true);
  if (st().accomOnly && !['', 'accommodation', 'settings', 'backups', 'documents', 'activity'].includes(a)) return go(base(), true);   // staff-accommodation company: accommodation only
  if (!a) return st().accomOnly ? live(() => renderAccomDash(main)) : live(() => renderHome(main));
  if (t && !b) return live(() => renderList(main, t));
  if (t && b === 'bulk' && BULK_TYPES.includes(t)) return renderBulk(main, t);
  if (t === 'quotation' && b && lpoOn() && ((b === 'new' && (query.get('kind') === 'manpower' || (st().mpLpoDefault && !query.get('kind') && !query.get('est') && !query.get('copy') && !query.get('draft')))) || isHireQuote((S.co.byId.get(b) || {}).d))) { S.onRemote = () => toast('Someone else just changed this company’s data.'); return formHireQuote(main, b === 'new' ? null : S.co.byId.get(b), query.get('fromest')); }
  if (t && b) { S.onRemote = () => toast('Someone else just changed this company’s data.'); return renderForm(main, t, b, query); }
  if (a === 'print' && b) return renderPrint(main, b);
  if (a === 'proforma' && b) return renderProforma(main, b);
  if (a === 'reports' && b === 'daily-stock') return renderDailyStock(main);
  if (a === 'store-register') return renderStoreRegister(main);
  if (a === 'reports') return live(() => renderReport(main, b || 'daybook', query));
  if (a === 'activity') { if (!canAudit()) return go(base(), true); return renderActivity(main); }   // every company's full-access logins
  if (a === 'parties') { const sd = query.get('side'); if (sd) S.partyTab = sd === 'supplier' ? 'suppliers' : 'customers'; return live(() => renderParties(main)); }
  if (a === 'timesheet') { S.onRemote = () => { if (!S.dirty) renderSheet(main, query); }; return renderSheet(main, query); }
  if (a === 'timesheet-report') return live(() => renderTsReport(main, query));
  if (a === 'timesheets' && !S.co.supOnly) return live(() => renderTsDay(main, query));
  if (a === 'labour') return renderLabour(main);
  if (a === 'punch-log') return renderPunchLog(main, query);
  if (a === 'monthly-bills') return live(() => renderMonthly(main, query));
  if (a === 'leads') return live(() => renderLeads(main, query));
  if (a === 'van-report') return renderVanReport(main, query);
  if (a === 'pos-daily') return renderPosDaily(main, query);
  if (a === 'day-end') return live(() => renderDayEnd(main, query));
  if (a === 'estimates') return live(() => renderEstimates(main, query));
  if (a === 'hr-employees') return live(() => renderHrEmployees(main, query));
  if (a === 'hr-expiry') return live(() => renderHrExpiry(main, query));
  if (a === 'hr-leave') return live(() => renderLeave(main, query));
  if (a === 'hr-advances') return live(() => renderAdvances(main));
  if (a === 'payroll') return renderPayroll(main, query);
  if (a === 'hr-gratuity') return live(() => renderGratuity(main, query));
  if (a === 'icb') { if (S.co.tsOnly || S.co.supOnly || S.co.rpOnly || S.co.leadsOnly) return go(base(), true); return live(() => renderIcb(main, query)); }
  if (a === 'job-orders') return live(() => renderJobOrders(main, query));
  if (a === 'lpo') return live(() => renderLpo(main, b, query));
  if (a === 'trips') return live(() => renderTrips(main, query));
  if (a === 'fleet') return live(() => renderFleet(main));
  if (a === 'trip-invoice') return live(() => renderTripInvoice(main, query));
  if (a === 'trip-bill') return live(() => renderTripBill(main, query));
  if (a === 'vehicle-report') return live(() => renderVehicleReport(main, query));
  if (a === 'diesel') return live(() => renderDiesel(main, query));
  if (a === 'driver-report') return live(() => renderDriverReport(main, query));
  if (a === 'vehicle-driver') return live(() => renderVehDriver(main, query));
  if (a === 'driver-reports' && driverReportsOn()) return live(() => renderDriverReports(main));
  if (a === 'outside-staff') return live(() => renderOutsideStaff(main));
  if (a === 'ts-invoice') return live(() => renderTsInvoice(main, query));
  if (a === 'projects') return live(() => renderSalesProjects(main, query));
  if (a === 'low-stock') return live(() => renderLowStock(main));
  if (a === 'expiring') return live(() => renderExpiry(main, query));
  if (a === 'overdue') return live(() => renderOverdue(main, query));
  if (a === 'cash-closing') return live(() => renderCashClose(main, query));
  if (a === 'engagements') return live(() => renderEngagements(main, query));
  if (a === 'site-tasks') return live(() => renderSiteTasks(main, query));
  if (a === 'supervisors') return renderSupervisors(main);
  if (a === 'timesheet-pay') return live(() => renderTsPay(main, query));
  if (a === 'payslips') return live(() => renderPayslips(main, query));
  if (a === 'project-report') return live(() => renderProjectReport(main, query));
  if (a === 'site-projects') return live(() => renderProjects(main));
  if (a === 'ts-projects') return live(() => renderTsProjects(main, query));
  if (a === 'ts-overtime') return live(() => renderTsOvertime(main, query));
  if (a === 'ts-daily') return live(() => renderTsDaily(main, query));
  if (a === 'ts-summary') return live(() => renderTsSummary(main, query));
  if (a === 'ts-employees') return live(() => renderTsEmployees(main, query));
  if (a === 'timesheet-settings') return renderTsSettings(main);
  if (a === 'statement') return live(() => renderStatement(main, query));
  if (a === 'soa') return live(() => renderSoa(main, query));
  if (a === 'partners') return live(() => renderPartners(main, query));
  if (a === 'tally-recon') { if (!S.admin) return go(base(), true); document.title = `Tally reconciliation | ${coName()} | Basix`; return live(() => renderTallyRecon(main, query)); }
  if (a === 'bank-rec') { if (S.co.tsOnly || S.co.supOnly || S.co.leadsOnly) return go(base(), true);
    if (!st().bankRecOn) { main.innerHTML = `<div class="pagehead"><div class="grow"><h1>Bank reconciliation</h1></div></div><div class="note">Bank reconciliation is not switched on for this company. Turn it on in <a data-link href="${base()}/settings">Settings → Bank reconciliation</a>.</div>`; return; } return live(() => renderBankRec(main, query)); }
  if (a === 'workshop') { if (!wsOn() || S.co.tsOnly || S.co.supOnly || S.co.rpOnly || S.co.leadsOnly) return go(base(), true); return live(() => renderWorkshop(main, query, b)); }
  if (a === 'accommodation') { if (S.co.tsOnly || S.co.supOnly || S.co.rpOnly || S.co.leadsOnly || S.co.partner) return go(base(), true); return live(() => renderAccom(main, query)); }
  if (S.co.partner && ['settings', 'backups', 'import', 'tally', 'approvals', 'icb', 'documents'].includes(a)) return go(base(), true);   // partner logins: own books only
  if (a === 'approvals') return live(() => renderApprovals(main));
  if (a === 'production') return renderProduction(main);
  if (a === 'wastage') return live(() => renderWastage(main));
  if (a === 'stock-manage') return live(() => renderStockManage(main));
  if (a === 'vans') return renderVanSales(main);
  if (a === 'vehicles') return renderVehicles(main);
  if (a === 'van-load') return renderVanLoad(main, query);
  if (a === 'pos') { document.title = `POS | ${coName()} | Basix`; return renderPOS(main); }
  if (a === 'documents') { S.onRemote = debounce(() => { if (!S.dirty && !$('.overlay')) renderDocuments(main); }, 600); return renderDocuments(main, query); }
  if (a === 'report-links') return go(base() + '/settings#cashbooks', true);   // moved into Settings
  if (a === 'receipts-payments' && S.co.rpOnly && pinOn(S.co.key)) return renderRpReport(main);   // straight to the shared R&P report
  if (a === 'cashbook' && pinOn(S.co.key)) return b ? renderCashBook(main, b) : renderCashBooks(main);   // PIN cash books
  const pages = { settings: renderSettings, items: renderItems, ledgers: renderLedgers, 'cost-centres': renderCostCentres, backups: renderBackups, import: renderImport, tally: renderTally };
  if (pages[a]) { pages[a](main); if (a === 'settings') approvalSettings(main); if (a === 'settings' && pinOn(S.co.key)) { rpPinSettings(main); cashBookSettings(main); } return; }
  main.innerHTML = '<h1>Page not found</h1>';
}
const debounce = (f, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(f, ms); }; };
const loading = msg => `<div class="login"><div class="login-card"><span class="wordmark lg">Basi<b>x</b></span><p class="lead">${esc(msg)}</p></div></div>`;
function fatal(e) {
  app.innerHTML = `<div class="login"><div class="login-card"><span class="wordmark lg">Basi<b>x</b></span><div class="note err" style="margin-top:18px">${esc(errMsg(e))}</div><div class="row"><button class="btn primary" onclick="location.reload()">Try again</button><button class="btn" id="so">Sign out</button></div></div></div>`;
  $('#so').onclick = () => signOutNow();
}

/* ---------------- login / reset ---------------- */
function renderLogin() {
  document.title = 'Sign in | Basix';
  app.innerHTML = `<div class="login"><form class="login-card" id="lf">
    <span class="wordmark lg">Basi<b>x</b></span>
    <p class="lead">${/^\/r\/[^/]/.test(S.after || '') ? 'Sign in with your own email and password. Your company opens straight after.' : 'Accounts, VAT, POS and van sales in one place.'}</p>
    <label class="f">Email<input type="email" id="em" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="email" required autofocus></label><br>
    <label class="f">Password<input type="password" id="pw" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label class="small muted" style="display:inline-flex;align-items:center;gap:6px;margin-top:6px"><input type="checkbox" id="pwshow"> Show password</label><br>
    <div class="row"><button class="btn primary" type="submit">Sign in</button><button class="btn ghost" type="button" id="fp">Forgot password?</button></div>
    <div id="lmsg"></div>
    ${canInstall() ? `<div class="note" style="margin-top:18px">Use Basix like an app on this phone. ${installBtn()}</div>` : ''}
    <p class="login-foot">Basix. Need a login? Ask your administrator.</p></form></div>`;
  const msg = (t, cls = 'err') => { $('#lmsg').innerHTML = `<div class="note ${cls}" style="margin-top:14px">${t}</div>`; };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const b = $('#lf button[type=submit]'); b.disabled = true; b.textContent = 'Signing in…';
    // POS and phone keyboards often capitalise the email or add a space after the password; both look right but fail
    const email = $('#em').value.trim().toLowerCase(), pw = $('#pw').value;
    let { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error && /invalid/i.test(error.message) && pw.trim() && pw.trim() !== pw) ({ data, error } = await sb.auth.signInWithPassword({ email, password: pw.trim() }));
    b.disabled = false; b.textContent = 'Sign in';
    if (error) return msg(/invalid/i.test(error.message) ? 'Email or password is wrong. Check both, or press “Forgot password?”.' : esc(error.message));
    S.session = data.session; S.user = data.user; S.booted = false; route();
  };
  $('#pwshow').onchange = e => { $('#pw').type = e.target.checked ? 'text' : 'password'; };
  $('#fp').onclick = async () => {
    const em = $('#em').value.trim().toLowerCase(); if (!em) return msg('Type your email first, then press “Forgot password?”.', 'warn');
    const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + '/reset' });
    msg(error ? esc(error.message) : `If ${esc(em)} has a login, an Basix email with a reset link is on its way.`, error ? 'err' : '');
  };
}
function renderReset() {
  document.title = 'Set password | Basix';
  app.innerHTML = `<div class="login"><form class="login-card" id="rf"><span class="wordmark lg">Basi<b>x</b></span>
    ${S.session ? `<p class="lead">Choose a new password for ${esc(S.user.email)}.</p>
    <label class="f">New password<input type="password" id="p1" minlength="8" autocomplete="new-password" required autofocus></label><br>
    <label class="f">Type it again<input type="password" id="p2" minlength="8" autocomplete="new-password" required></label><br>
    <button class="btn primary" type="submit">Save password</button><div id="rmsg"></div>` : `<p class="lead">This reset link has expired or was already used. Go to <a href="/login">Sign in</a> and press “Forgot password?” again.</p>`}</form></div>`;
  const f = $('#rf'); if (!S.session) return;
  f.onsubmit = async e => {
    e.preventDefault();
    if ($('#p1').value !== $('#p2').value) { $('#rmsg').innerHTML = '<div class="note err" style="margin-top:12px">The two passwords are different.</div>'; return; }
    const { error } = await sb.auth.updateUser({ password: $('#p1').value });
    if (error) { $('#rmsg').innerHTML = `<div class="note err" style="margin-top:12px">${esc(error.message)}</div>`; return; }
    toast('Password saved'); history.replaceState({}, '', '/'); S.booted = false; route();
  };
}
function renderNone() {
  shell(main => { main.innerHTML = `<h1>No company linked yet</h1><p>Your login <b>${esc(S.user.email)}</b> isn’t linked to a company. Ask your administrator to add it, then sign in again.</p><button class="btn" id="so2">Sign out</button>`; $('#so2').onclick = () => signOutNow(); }, false);
}

/* ---------------- shell ---------------- */
/* Menu groups fold: only the headings show, each with + ; tap a heading to open its items. The group of the page that is
   open starts open, and the groups a person opened stay open on that device. Short menus (two groups or fewer) stay open. */
function foldMenu() {
  const nav = document.getElementById('side'); if (!nav) return;
  const heads = [...nav.querySelectorAll(':scope > h4')]; if (heads.length <= 2) return;
  let kept = []; try { kept = JSON.parse(localStorage.getItem('basix.menuopen') || '[]'); } catch (_) { kept = []; }
  const save = () => { try { localStorage.setItem('basix.menuopen', JSON.stringify(kept)); } catch (_) { /* ignore */ } };
  for (const h of heads) {
    const box = document.createElement('div'); box.className = 'gitems';
    let n = h.nextElementSibling; while (n && n.tagName !== 'H4') { const next = n.nextElementSibling; box.appendChild(n); n = next; }
    h.after(box);
    if (!box.children.length) { h.remove(); box.remove(); continue; }
    const name = h.textContent.trim(), on = !!box.querySelector('a.on, a.active, a[aria-current]') || kept.includes(name);
    h.classList.add('gfold'); h.setAttribute('role', 'button'); h.tabIndex = 0;
    const set = open => { box.hidden = !open; h.setAttribute('aria-expanded', open ? 'true' : 'false'); h.dataset.sign = open ? '−' : '+'; };
    set(on);
    const toggle = () => { const open = box.hidden; set(open); kept = kept.filter(k => k !== name); if (open) kept.push(name); save(); };
    h.onclick = toggle; h.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
  }
}
try { document.documentElement.classList.add('look-a'); } catch (_) { /* no DOM */ }
/* ---------------- standard look (Ocean teal): menu across the top, app tiles, phone tab bar. A company can go back to the classic side menu: Settings → Look ---------------- */
const lookA = () => !(S.co && S.co.settings && S.co.settings.look === 'classic');
const ICONS = { sales: '<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>', purch: '<path d="M3 5h2l2 11h11l2-8H7"/><circle cx="9" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>',
  pos: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M8 15h2M12 15h2"/>', bank: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18"/>',
  stock: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>', hr: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2"/><path d="M16 15c3 0 5 2 5 5"/>',
  proj: '<path d="M4 6h6l2 2h8v11H4z"/>', rep: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>', buy: '<path d="M3 5h2l2 11h11l2-8H7"/>', cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>' };
const svgI = (k, n = 22) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ''}</svg>`;
function lookAShell() {
  const nav = $('#side'), top = $('#topnav'), b = base(); if (!nav) return;
  const has = h => [...nav.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === b + h || a.getAttribute('href').startsWith(b + h + '?'));
  // 1. the side menu's groups become a menu bar across the top, each opening its links (desktop); on a phone the side menu stays the drawer
  if (top) {
    const heads = [...nav.querySelectorAll(':scope > h4')];
    const linksOf = h => { const box = h.nextElementSibling; if (box && box.classList.contains('gitems')) return [...box.querySelectorAll('a')];
      const out = []; for (let n = h.nextElementSibling; n && n.tagName !== 'H4'; n = n.nextElementSibling) if (n.tagName === 'A') out.push(n); return out; };   // menus that are not folded (limited logins)
    top.innerHTML = heads.map((h, i) => { const links = linksOf(h); if (!links.length) return '';
      const on = links.some(a => a.classList.contains('on'));
      if (links.length === 1) { const a = links[0]; return `<a data-link class="tn ${on ? 'on' : ''}" href="${a.getAttribute('href')}">${esc(h.textContent.trim())}</a>`; }
      return `<div class="tg"><button type="button" class="tn ${on ? 'on' : ''}" data-tg="${i}" aria-expanded="false">${esc(h.textContent.trim())} <span aria-hidden="true">▾</span></button><div class="tdrop" hidden>${links.map(a => `<a data-link class="${a.classList.contains('on') ? 'on' : ''}" href="${a.getAttribute('href')}">${a.innerHTML}</a>`).join('')}</div></div>`; }).join('');
    const closeAll = () => $$('.tg .tdrop', top).forEach(d => { d.hidden = true; d.previousElementSibling.setAttribute('aria-expanded', 'false'); });
    $$('[data-tg]', top).forEach(bt => bt.onclick = e => { e.stopPropagation(); const d = bt.nextElementSibling, open = d.hidden; closeAll(); d.hidden = !open; bt.setAttribute('aria-expanded', open ? 'true' : 'false'); });
    $$('.tdrop a', top).forEach(a => a.addEventListener('click', closeAll));
    document.onclick = e => { if (!e.target.closest || !e.target.closest('#topnav')) closeAll(); };
    document.onkeydown = e => { if (e.key === 'Escape') closeAll(); };
  }
  // 2. app tiles on the overview (only apps this login can open)
  const tiles = $('#apptiles');
  if (tiles && location.pathname.replace(/\/$/, '') === b) {
    const T = [['sales', 'Sales', ['/sales']], ['purch', 'Purchases', ['/purchases']], ['pos', 'POS', ['/pos']], ['bank', 'Bank', ['/bank-rec', '/reports/receipts-payments']],
      ['stock', 'Stock', ['/items']], ['hr', 'HR', ['/hr-employees']], ['proj', 'Projects', ['/projects', '/job-orders', '/site-projects']], ['rep', 'Reports', ['/reports/profit-loss', '/reports/daybook']]];
    const list = T.map(([k, n, hs]) => { const h = hs.find(x => has(x) || (x === '/pos' && !lockedHref('/pos'))); return h ? `<a data-link class="atile at-${k}" href="${b}${h}"><span class="ai">${svgI(k, 26)}</span>${n}</a>` : ''; }).join('');
    tiles.innerHTML = list ? `<section class="apps" aria-label="Apps">${list}</section>` : '';
  }
  // 3. phone tab bar
  const tb = $('#tabbar');
  if (tb) {
    const bankH = has('/bank-rec') ? '/bank-rec' : '/reports/receipts-payments', cur = location.pathname;
    const T = (h, k, n) => `<a data-link href="${b}${h}" class="${(h === '' ? cur.replace(/\/$/, '') === b : cur.startsWith(b + h)) ? 'on' : ''}">${svgI(k)}<span>${n}</span></a>`;
    tb.innerHTML = `${T('', 'home', 'Home')}${has('/sales') ? T('/sales', 'sales', 'Sales') : T('/purchases', 'buy', 'Bills')}
      <a data-link href="${b}${has('/sales') ? '/sales/new' : '/purchases/new'}" class="tnew" aria-label="New entry">${svgI('plus', 26)}</a>
      ${T(bankH, 'bank', 'Bank')}<button type="button" id="tbmenu">${svgI('menu')}<span>Menu</span></button>`;
    $('#tbmenu').onclick = () => $('#side').classList.toggle('open');
  }
}
function shell(fill, withSide, sub = '') {
  const co = S.co && withSide;
  const isActive = href => { const cur = location.pathname; return cur === href || (href !== base() && cur.startsWith(href + '/')) ? 'on' : ''; };
  let side = '';
  if (co) {
    const review = S.admin ? E.liveDocs(S.co.docs).filter(x => x.d.reviewed === false && E.TYPES[x.d.type]).length : 0;
    const L = (href, label, extra = '') => { return lockedHref(href) ? '' : `<a data-link href="${base()}${href}" class="${isActive(base() + href)}">${label}${extra}</a>`; };
    if (S.co.driver) side = `<nav class="side" id="side" aria-label="Van menu"><h4>Van</h4>${L('/pos', 'POS')}${L('/van-load', 'Load sheet')}${L('/pos-daily', 'Daily sales report')}${L('/van-report', 'Monthly report')}${L('/documents', 'Documents')}</nav>`;
    else if (S.co.dcOnly) side = `<nav class="side" id="side" aria-label="Documents menu"><h4>Documents</h4>${L('/documents', 'This company')}<a data-link href="/documents">All companies</a></nav>`;
    else if (S.co.rpOnly) side = `<nav class="side" id="side" aria-label="Receipts and payments menu"><h4>Entries</h4>${L('/receipts', 'Receipts')}${L('/payments', 'Payments')}${S.co.rpContra ? L('/contra', 'Contra') : ''}
      <h4>New entry</h4>${L('/receipts/new', 'Receipt')}${L('/payments/new', 'Payment')}${S.co.rpContra ? L('/contra/new', 'Contra') : ''}${pinOn(S.co.key) ? `<h4>Reports</h4>${L('/receipts-payments', 'Receipts & Payments')}<h4>Cash books</h4>${L('/cashbook', 'Cash books (PIN)')}` : ''}</nav>`;
    else if (S.co.tsOnly) side = `<nav class="side" id="side" aria-label="Timesheet to Projects menu"><h4>Timesheet to Projects${S.co.tsManager ? ' (manager)' : ''}</h4>${L('/ts-projects', 'Project status and reports')}${L('/ts-daily', 'Daily report (confirm)')}${L('/timesheet?sup=*', 'Daily timesheet (all employees)')}${L('/ts-summary', 'Timesheet report')}${S.co.tsManager ? `${L('/ts-employees', 'Employees report')}` : ''}${L('/site-projects', 'Projects and team')}${L('/timesheets', 'Day overview')}${S.co.tsManager && featureOn('hrcore') ? '' : L('/punch-log', 'Punch log')}${L('/site-tasks', 'Site tasks')}${L('/project-report', 'Project hours report')}${L('/timesheet-report', 'Monthly register')}${S.co.tsManager ? `${L('/timesheet-pay', 'Salary and overtime')}` : ''}${L('/ts-overtime', 'Overtime')}${S.co.tsManager ? `${L('/labour', 'Employees')}` : ''}${S.co.tsManager ? `${L('/supervisors', 'Supervisors')}` : ''}${S.co.tsManager ? `${L('/timesheet-settings', 'Timesheet settings')}` : ''}${L('/timesheet-report', 'Monthly register')}${S.co.tsManager && featureOn('hrcore') ? `<h4 class="g-hr">HR</h4>${L('/punch-log', 'Punch log')}${L('/hr-employees', 'Employees (HR master)')}${L('/hr-expiry', 'Expiries and alerts')}${L('/hr-leave', 'Leave')}${L('/payroll', 'Payroll and WPS')}${L('/hr-advances', 'Advances and loans')}${L('/hr-gratuity', 'Gratuity and settlement')}` : ''}</nav>`;
    else if (st().accomOnly) { const A = (t, l) => `<a data-link href="${base()}/accommodation?tab=${t}" class="${location.pathname.endsWith('/accommodation') && (new URLSearchParams(location.search).get('tab') || 'board') === t ? 'on' : ''}">${l}</a>`;
      side = `<nav class="side" id="side" aria-label="Accommodation menu"><h4 class="g-dash">Dashboard</h4>${L('', 'Overview')}
      <h4 class="g-hr">Accommodation</h4>${A('board', 'Bed board')}${A('staff', 'Employee list')}${A('summary', 'All camps')}${A('transfer', 'Transfer')}${A('project', 'Rent by project')}${A('soon', 'Going vacant')}${A('setup', 'Camps, rooms and beds')}
      <h4 class="g-admin">Admin</h4>${L('/documents', 'Documents')}${canAudit() ? L('/activity', 'Activity log') : ''}${L('/settings', 'Settings')}${L('/backups', 'Backups')}
      ${S.admin ? `<h4 class="g-firm">Firm</h4><a data-link href="/master">All companies and logins</a><a data-link href="/master-access">Master access</a><a data-link href="/access-control">Access controller</a><a data-link href="/features">Feature access</a>` : ''}</nav>`; }
    else if (S.co.leadsOnly) side = `<nav class="side" id="side" aria-label="Marketing menu"><h4>Marketing</h4>${L('/leads', 'Customer leads')}</nav>`;
    else if (S.co.supOnly) side = `<nav class="side" id="side" aria-label="Timesheet menu"><h4>Timesheets</h4>${L('/timesheet', 'Daily timesheet')}${L('/ts-daily', 'Daily report (confirm)')}${L('/timesheet-report', 'Monthly summary')}${L('/punch-log', 'Punch log')}</nav>`;
    else if (S.co.ownership) { const o = ownershipById(S.co.ownership) || { name: 'My vehicles' }, q = '?ownership=' + encodeURIComponent(S.co.ownership);
      side = `<nav class="side" id="side" aria-label="Vehicles menu"><h4>My vehicles</h4>${L('/ownerships/' + encodeURIComponent(S.co.ownership), esc(o.name))}${S.co.plates.map(c => L('/plates/' + encodeURIComponent(c), esc(c))).join('')}
      <h4>New entry</h4>${L('/sales/new' + q, 'Sales invoice')}${L('/purchases/new' + q, 'Purchase bill')}${L('/receipts/new' + q, 'Receipt')}${L('/payments/new' + q, 'Payment')}</nav>`; }
    else {
      // grouped like the work: sales, purchases, accounts, stock, HR, reports, admin (other logins keep their own short menus above)
      const R = k => { const r = REPORTS.find(x => x[0] === k); return r && (k !== 'cost-centres' || ccOn()) && (k !== 'vat201' || vatReg()) ? L('/reports/' + k, r[1]) : ''; };
      const appr = (() => { const n = pendingAll().length, w = waitingForMe().length; return n || (S.co.settings.approveAll || {}).on ? L('/approvals', 'Approvals', n ? `<span class="cnt" title="${w} waiting for you">${w || n}</span>` : '') : ''; })();
      const docs = (() => { const a = alertsOf(companyDocs()), ex = a.filter(x => docState(x.d).k === 'expired').length; return L('/documents', 'Documents', a.length ? `<span class="cnt ${ex ? 'red' : ''}" title="${a.length} need updating">${a.length}</span>` : ''); })();
      const stock = `${L('/items', 'Items and stock')}${st().stockMgmt ? L('/stock-manage', 'Stock management') : ''}${R('stock')}${st().grocLow ? L('/low-stock', 'Low stock') : ''}${st().grocExpiry ? L('/expiring', 'Expiring soon') : ''}${productionOn() ? L('/production', 'Production') + L('/wastage', 'Wastage') + L('/store-register', 'Store register') + L('/reports/daily-stock', 'Daily stock') : ''}${vanMode() ? L('/van-load', 'Van load sheet') + L('/vans', 'Van sales') + L('/van-report', 'Van sales report') + L('/vehicles', 'Vehicles') : ''}`;
      side = `<nav class="side" id="side" aria-label="Company menu">
      <h4 class="g-dash">Dashboard</h4>${L('', 'Overview', review ? `<span class="cnt">${review}</span>` : '')}${appr}
      ${wsOn() ? `<h4 class="g-sales">Workshop</h4>${L('/workshop', 'Workshop dashboard')}${L('/workshop?tab=list', 'Job cards')}${L('/workshop/new', 'New job card')}${L('/workshop?tab=vehicles', 'Vehicles')}` : ''}
      ${fleetOn() ? `<h4 class="g-sales">Trips</h4>${L('/trips', 'Trip sheet')}${driverReportsOn() ? L('/driver-reports', 'Drivers\u2019 own reports') : ''}${L('/trip-invoice', 'Invoice from trips')}${L('/trip-bill', 'Supplier bill from trips')}${L('/diesel', 'Diesel distribution')}${L('/vehicle-report', 'Vehicle P&L')}${L('/driver-report', 'Driver P&L')}${L('/vehicle-driver', 'Vehicle + driver details')}${L('/fleet', 'Vehicles and drivers')}` : ''}
      <h4 class="g-sales">Sales</h4>${L('/estimates', 'Estimations')}${L('/quotations', 'Quotations')}${featureOn('delivery') ? L('/delivery-orders', 'Delivery orders') : ''}${L('/job-orders', 'Job orders')}${L('/projects', 'Projects')}${L('/sales', 'Invoices')}${featureOn('icb') ? L('/icb', 'Intercompany billing') : ''}${L('/monthly-bills', 'Monthly bills')}${L('/engagements', 'Engagement letters')}${L('/pos', vanMode() ? 'POS sales' : 'POS (counter sale)')}${vanMode() ? L('/pos-daily', 'DSR (daily sales report)') : ''}${st().groceryMode ? L('/day-end', 'Day-end (Z) report') : ''}${L('/receipts', 'Receipts')}${L('/parties?side=customer', 'Customers')}${R('customers')}${L('/soa', 'Statement of accounts')}${partnersOn() ? L('/partners', 'Partners (P&L by partner)') : ''}
      <h4 class="g-mkt">Marketing</h4>${L('/leads', 'Customer leads')}
      <h4 class="g-pur">Purchases</h4>${lpoOn() ? L('/lpo', 'LPO (purchase orders)') : ''}${L('/purchases', 'Bills')}${L('/payments', 'Payments')}${L('/parties?side=supplier', 'Suppliers')}${R('suppliers')}${L('/soa?tab=supplier', 'Statement of accounts')}
      <h4 class="g-acc">Accounts</h4>${st().bankRecOn ? L('/bank-rec', 'Bank reconciliation') + L('/bank-rec?tab=pdc', 'Cheques (PDC)') : ''}${reconOn() ? L('/tally-recon', `Tally reconciliation${openDupCount() ? ' (' + openDupCount() + ')' : ''}`) : ''}${L('/journals', 'Journals')}${L('/contra', 'Contra')}${R('receipts-payments').replace('>Receipts &amp; Payments<', '>Cash and bank<').replace('>Receipts & Payments<', '>Cash and bank<')}${L('/ledgers', 'Ledgers')}${L('/cash-closing', 'Cash closing')}${pinOn(S.co.key) ? L('/cashbook', 'Cash books (PIN)') : ''}${ccOn() ? L('/cost-centres', 'Cost centres') : ''}${platesOn() ? L('/ownerships', 'Number plate ownerships') : ''}
      <h4 class="g-stock">Stock</h4>${stock}
      ${!tsOn() && featureOn('hrcore') ? `<h4 class="g-hr">HR</h4>${L('/hr-employees', 'Employees')}${L('/hr-expiry', 'Expiries and alerts')}${L('/hr-leave', 'Leave')}${L('/payroll', 'Payroll and WPS')}${L('/hr-advances', 'Advances and loans')}${L('/hr-gratuity', 'Gratuity and settlement')}${lpoOn() ? L('/outside-staff', 'Outside staff (hired)') : ''}${featureOn('accom') ? L('/accommodation', 'Employee accommodation') : ''}` : ''}${tsOn() ? `<h4 class="g-hr">Timesheet to Projects</h4>${L('/ts-projects', 'Project status and reports')}${L('/ts-daily', 'Daily report (confirm)')}${L('/timesheet?sup=*', 'Daily timesheet (all employees)')}${L('/ts-summary', 'Timesheet report')}${lpoOn() ? L('/ts-invoice', 'Invoice from timesheet') : ''}${L('/ts-employees', 'Employees report')}${L('/site-projects', 'Projects and team')}${L('/timesheets', 'Day overview')}${L('/site-tasks', 'Site tasks')}${L('/project-report', 'Project hours report')}${L('/timesheet-report', 'Monthly register')}${L('/timesheet-pay', 'Salary and overtime')}${L('/ts-overtime', 'Overtime')}${L('/labour', 'Employees')}${L('/supervisors', 'Supervisors')}${L('/timesheet-settings', 'Timesheet settings')}` : ''}${tsOn() ? `<h4 class="g-hr">HR</h4>${L('/punch-log', 'Punch log')}${L('/hr-employees', 'Employees')}${L('/hr-expiry', 'Expiries and alerts')}${L('/hr-leave', 'Leave')}${L('/payroll', 'Payroll and WPS')}${L('/hr-advances', 'Advances and loans')}${L('/hr-gratuity', 'Gratuity and settlement')}${lpoOn() ? L('/outside-staff', 'Outside staff (hired)') : ''}${featureOn('accom') ? L('/accommodation', 'Employee accommodation') : ''}` : ''}
      <h4 class="g-rep">Reports</h4>${R('daybook')}${L('/overdue', 'Overdue and credit control')}${R('trial-balance')}${R('profit-loss')}${R('balance-sheet')}${R('vat201')}${R('vat-details')}${R('ledger').replace('>Ledger statement<', '>Statements (any ledger)<')}${R('cost-centres')}
      <h4 class="g-admin">Admin</h4>${docs}${canAudit() ? L('/activity', 'Activity log') : ''}${L('/settings', 'Settings')}${L('/backups', 'Backups')}${L('/import', 'Import')}${L('/tally', 'Export to Tally')}
      ${S.admin ? `<h4 class="g-firm">Firm</h4><a data-link href="/master">All companies and logins</a><a data-link href="/master-access">Master access</a><a data-link href="/access-control">Access controller</a><a data-link href="/ops-guide">Client Operations Guide</a><a data-link href="/features">Feature access</a><a data-link href="/documents">Document controller</a>` : ''}
    </nav>`;
    }
  }
  side = String(side || '').replace(/<h4[^>]*>[^<]*<\/h4>\s*(?=<h4|<\/nav>)/g, '');   // a heading whose items are all locked
  const others = S.regs.length > 1;
  app.innerHTML = `<header class="top">
    ${co ? '<button class="btn sm menubtn" id="mb" aria-label="Menu">☰</button>' : ''}
    <a class="wordmark" data-link href="${S.admin ? '/master' : '/'}">Basi<b>x</b></a>
    ${co ? `<div class="co">${esc(coName())}<small>${S.co.supOnly ? 'Timesheets' : vatReg() && st().trn ? 'TRN ' + esc(st().trn) : 'Not VAT registered'}${others ? ` | <a href="#" id="sw">switch company</a>` : ''}</small></div><span id="grpsel" class="noprint"></span><span id="ptsel" class="noprint"></span>` : '<div class="co"></div>'}
    <span class="grow"></span>
    <button class="findbtn" id="fb" aria-label="Find (Ctrl K)">🔍 <span>Find</span><kbd>Ctrl K</kbd></button>
    <span class="who muted small">${esc(S.user.email)}</span>
    ${recBtn()}
    ${installBtn()}
    <button class="btn sm" id="so">Sign out</button>
  </header>
  ${co && lookA() ? '<nav class="topnav noprint" id="topnav" aria-label="Main menu"></nav>' : ''}
  <div class="layout ${co ? '' : 'nosidebar'}">${side}<div>${co && lookA() ? '<div id="apptiles" class="noprint"></div>' : ''}<main id="main"></main>${footer()}</div></div>
  ${co && lookA() ? '<nav class="tabbar noprint" id="tabbar" aria-label="Quick tabs"></nav>' : ''}`;
  foldMenu();
  document.documentElement.classList.toggle('look-a', lookA());
  if (co && lookA()) lookAShell();
  $('#so').onclick = async () => {
    if (S.dirty && !(await confirmBox('Sign out without saving?', 'Sign out'))) return;
    const pend = allPendingCount();
    if (pend && !(await confirmBox(`${pend} van sale${pend === 1 ? ' is' : 's are'} not uploaded yet. They stay safe on this machine, but ${navigator.onLine ? 'it is better to upload first' : 'without internet you cannot sign in again until the signal returns'}. Sign out anyway?`, 'Sign out anyway', true))) return;
    S.dirty = false; signOutNow();
  };
  $('#fb').onclick = openFind;
  bindRec();
  const mb = $('#mb'); if (mb) mb.onclick = () => $('#side').classList.toggle('open');
  if (co && others) groupPicker();
  if (co) partnerPicker();
  const sw = $('#sw'); if (sw) sw.onclick = async e => { e.preventDefault(); if (!S.admin && (await myGroups()).size) go('/group'); else openFind(true); };
  $$('#side a').forEach(a => a.addEventListener('click', () => $('#side').classList.remove('open')));
  fill($('#main'));
  window.scrollTo(0, 0);
  mountChat().catch(() => {});   // chat button on company pages that have Chat switched on
}

/* ---------------- find (Ctrl+K) ---------------- */
function openFind(companiesOnly) {
  if ($('.find')) return;
  const items = [];
  for (const r of S.regs) items.push({ label: r.name, hint: 'Company', href: '/r/' + r.key, text: r.name + ' ' + r.key });
  if (S.admin) { items.push({ label: 'All companies', hint: 'Master', href: '/master', text: 'master all companies' }); items.push({ label: 'Document controller (all companies)', hint: 'Firm', href: '/documents', text: 'document controller expiry licence visa emirates id' }); }
  if (S.co && !companiesOnly) {
    const b = base();
    const pages = [['', 'Overview'], ['/pos', 'POS counter sale (till)'], ['/production', 'Production (factory)'], ['/wastage', 'Wastage / write off'], ['/reports/daily-stock', 'Daily stock (store and vans)'], ['/vehicles', 'Vehicles (all vans)'], ['/vans', 'Van sales (all vans, post to books)'], ['/van-load', 'Van load sheet'], ['/store-register', 'Store register (stock, loaded, returned, wastage)'], ['/sales/new', 'New sales invoice'], ['/purchases/new', 'New purchase bill (take photo)'], ['/receipts/new', 'New receipt'], ['/payments/new', 'New payment'], ['/receipts/bulk', 'Bulk entry: receipts'], ['/payments/bulk', 'Bulk entry: payments'], ['/journals/new', 'New journal'], ['/contra/new', 'New contra'], ['/quotations/new', 'New quotation'],
      ['/sales', 'Sales'], ['/purchases', 'Purchases'], ['/receipts', 'Receipts'], ['/payments', 'Payments'], ['/journals', 'Journals'], ['/contra', 'Contra'], ['/quotations', 'Quotations'], ['/receipts/bulk', 'Bulk entry: receipts (Excel / PDF)'], ['/payments/bulk', 'Bulk entry: payments (Excel / PDF)'], ['/purchases/bulk', 'Bulk entry: purchases (Excel / PDF)'], ['/journals/bulk', 'Bulk entry: journals (Excel / PDF)'], ['/contra/bulk', 'Bulk entry: contra (Excel / PDF)'], ['/parties', 'Customers and suppliers (TRN, address, terms, credit limit)'], ['/items', 'Items and stock'], ['/ledgers', 'Ledgers'],
      ...REPORTS.map(([k, l]) => ['/reports/' + k, l]), ['/documents', 'Documents and expiry reminders'], ['/approvals', 'Voucher approvals (pending)'], ['/settings', 'Settings'], ['/backups', 'Backups'], ['/import', 'Import'], ['/tally', 'Export to Tally']];
    const rpPages = [['/receipts', 'Receipts'], ['/payments', 'Payments'], ['/receipts/new', 'New receipt'], ['/payments/new', 'New payment'], ...(S.co.rpContra ? [['/contra', 'Contra'], ['/contra/new', 'New contra']] : []), ...(pinOn(S.co.key) ? [['/receipts-payments', 'Receipts & Payments report'], ['/cashbook', 'Cash books (PIN)']] : [])];
    const supPages = [['/timesheet', 'Daily timesheet'], ['/timesheet-report', 'Monthly summary']];
    if (!S.co.supOnly && tsOn()) pages.push(['/timesheets', 'Timesheets: day overview'], ['/timesheet-report', 'Timesheets: monthly register'], ['/labour', 'Employees (assign supervisors)'], ['/supervisors', 'Supervisors (logins, teams, today)'], ['/timesheet-pay', 'Salary and overtime payable (salary + overtime − absent and unpaid days)'], ['/payslips', 'Payslips for all employees (print or PDF)'], ['/project-report', 'Project report (daily and monthly employees per project)'], ['/site-projects', 'Timesheet projects'], ['/timesheet-settings', 'Timesheet settings and Odoo connection']);
    for (const [h, l] of (S.co.dcOnly ? [['/documents', 'Documents']] : S.co.supOnly ? supPages : S.co.rpOnly ? rpPages : S.co.ownership ? [] : pages)) items.push({ label: l, hint: 'Page', href: b + h, text: l });
    if (platesOn()) {
      if (!S.co.ownership) items.push({ label: 'Number plate ownerships', hint: 'Page', href: b + '/ownerships', text: 'number plate ownerships owners vehicles fleet' });
      for (const o of ownershipsOf()) items.push({ label: o.name, hint: 'Ownership', href: `${b}/ownerships/${encodeURIComponent(o.id)}`, text: `${o.name} ownership owner` });
      for (const p of platesOf()) items.push({ label: p.code, hint: 'Vehicle', href: `${b}/plates/${encodeURIComponent(p.code)}`, text: `${p.code} ${(ownershipById(p.ownership) || {}).name || ''} plate vehicle` }); }
    if (!S.co.ownership && !S.co.rpOnly && !S.co.supOnly && !S.co.dcOnly) for (const L of S.co.ctx ? S.co.ctx.ledgers.values() : ctx().ledgers.values()) items.push({ label: L.name, hint: 'Ledger', href: `${b}/reports/ledger?name=${encodeURIComponent(L.name)}`, text: L.name });
    for (const x of E.liveDocs(S.co.docs)) { const T = E.TYPES[x.d.type]; if (!T) continue;
      items.push({ label: `${T.label} ${x.d.number || ''} ${x.d.party ? '| ' + x.d.party : ''}`, hint: `${fdate(x.d.date)} | ${fmt(E.num(x.d.total))}`, href: `${b}/${T.page}/${x.id}`, text: [T.label, x.d.number, x.d.party, x.d.description, x.d.total, x.d.partyTrn, x.d.date].join(' '), doc: true }); }
  }
  const m = modal(`<div class="find"><input id="fq" placeholder="${companiesOnly ? 'Find a company' : 'Find entries, ledgers, pages or companies'}" autofocus aria-label="Find"><ul id="fr" role="listbox"></ul></div>`, { wide: true });
  let sel = 0, shown = [];
  const draw = () => {
    const q = E.keyOf($('#fq', m.el).value), words = q.split(' ').filter(Boolean);
    const pool = companiesOnly ? items.filter(i => i.hint === 'Company' || i.hint === 'Master') : items;
    shown = (words.length ? pool.filter(i => { const t = E.keyOf(i.text); return words.every(w => t.includes(w)); }) : pool.filter(i => !i.doc)).slice(0, 40);
    sel = Math.min(sel, Math.max(shown.length - 1, 0));
    $('#fr', m.el).innerHTML = shown.map((i, n) => `<li class="${n === sel ? 'on' : ''}" data-n="${n}" role="option"><span>${esc(i.label)}</span><small>${esc(i.hint)}</small></li>`).join('') || '<li class="muted">Nothing found</li>';
  };
  const pick = n => { const i = shown[n]; if (!i) return; m.close(); go(i.href); };
  $('#fq', m.el).oninput = () => { sel = 0; draw(); };
  $('#fq', m.el).onkeydown = e => {
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, shown.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(sel); e.preventDefault(); }
  };
  $('#fr', m.el).onclick = e => { const li = e.target.closest('li[data-n]'); if (li) pick(+li.dataset.n); };
  m.el.parentElement.classList.add('find-overlay');
  draw();
}

/* ---------------- company overview ---------------- */
/* ---------------- group companies (a login with access to several companies of one group) ---------------- */
async function myGroups() {   // group name → companies of that group this login can open (2 or more)
  if (S.grpCache && S.grpCache.n === S.regs.length) return S.grpCache.g;
  const keys = S.regs.map(r => r.key), g = new Map();
  if (keys.length > 1) {
    const { data } = await sb.from('docs').select('register_key,group:data->>group,primary:data->>primary,trn:data->>trn,address:data->>address,accom:data->accom->>groupWide').eq('path', 'registry').in('register_key', keys);
    const by = new Map(); for (const r of data || []) if (!by.has(r.register_key) || r.primary === 'true') by.set(r.register_key, r);
    for (const r of S.regs) { const x = by.get(r.key), gn = x && (x.group || '').trim(); if (!gn) continue; if (!g.has(gn)) g.set(gn, []); g.get(gn).push({ ...r, trn: x.trn || '', address: x.address || '', accom: x.accom === 'true' }); }
    for (const [k, v] of g) if (v.length < 2 && !S.admin) g.delete(k);
  }
  S.grpCache = { n: S.regs.length, g };
  return g;
}
// partner divisions: a partner login sees its name; office and auditor logins choose whose books the reports show
function partnerPicker() {
  const el = $('#ptsel'); if (!el || !partnersOn()) return;
  if (S.co.partner) { el.innerHTML = `<span class="badge amber" style="margin-left:10px">Partner: ${esc(partnerName(S.co.partner))}</span>`; return; }
  el.innerHTML = `<label style="display:inline-flex;align-items:center;gap:6px;margin-left:10px;font-size:13px"><b>Books</b><select id="ptview" aria-label="Whose books" style="padding:5px 8px">
    <option value="">Combined</option>${partnerList().map(p => `<option value="${esc(p.code)}" ${S.partnerView === p.code ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>${S.co.auditor ? ' <span class="badge">Auditor</span>' : ''}`;
  $('#ptview', el).onchange = e => { S.partnerView = e.target.value; invalidate(); go(location.pathname + location.search, true); };
}
// inside a company of a group: a list of the group's companies in the top bar, to move between them
async function groupPicker() {
  const el = $('#grpsel'); if (!el || !S.co) return;
  const G = await myGroups(); let gname = '', cos = null;
  for (const [g, v] of G) if (v.some(c => c.key === S.co.key) && v.length > 1) { gname = g; cos = v; break; }
  if (!cos || !document.body.contains(el)) return;
  el.innerHTML = `<label style="display:inline-flex;align-items:center;gap:6px;margin-left:10px;font-size:13px"><b>${esc(gname)}</b>
    <select id="grpco" aria-label="Company of ${esc(gname)}" style="padding:5px 8px;max-width:260px">${cos.map(c => `<option value="${esc(c.key)}" ${c.key === S.co.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`;
  $('#grpco', el).onchange = e => { const k = e.target.value; if (k === S.co.key) return; if (S.dirty && !confirm('Leave this entry without saving?')) { e.target.value = S.co.key; return; } S.dirty = false; go(`/r/${k}`); };
}
async function renderGroupPage(main, query, only) {
  main.innerHTML = '<p class="muted">Loading your companies…</p>';
  let G = await myGroups();
  if (only) { G = new Map([...G].filter(([g]) => slug(g) === only)); document.title = `${[...G.keys()][0] || 'Group'} | Basix`;
    if (!G.size) { main.innerHTML = `<h1>This login can’t open that group</h1><p>You are signed in as <b>${esc(S.user.email)}</b>. Ask for group access, or sign out and use the group login.</p><div class="row"><a class="btn" data-link href="/">Go to my home page</a><button class="btn primary" id="gso">Sign out</button></div>`; $('#gso', main).onclick = () => signOutNow(); return; } }
  const inG = new Set([...G.values()].flat().map(c => c.key)), rest = S.regs.filter(r => !inG.has(r.key));
  const card = c => `<a class="panel" data-link href="/r/${esc(c.key)}" style="display:block;padding:14px 16px;text-decoration:none;color:inherit;border-left:4px solid #0f6e6e">
      <div style="font-size:16px;font-weight:700">${esc(c.name)}</div>${c.trn ? `<div class="small muted">TRN ${esc(c.trn)}</div>` : ''}${c.address ? `<div class="small muted">${esc(c.address)}</div>` : ''}
      <div style="margin-top:8px"><span class="btn sm primary">Open</span></div></a>`;
  main.innerHTML = `${[...G.entries()].map(([g, all]) => { const acc = all.find(c => c.accom), cos = all.filter(c => !c.accom);
      return `<div class="pagehead"><div class="grow"><h1>${esc(g)}</h1><p>${cos.length} companies · each with its own books, VAT and logins. Choose a company to open.</p></div>${acc ? `<a class="btn primary" data-link href="/r/${esc(acc.key)}/accommodation">🛏 Employee accommodation (all companies)</a>` : ''}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin-bottom:22px">${cos.map(card).join('')}</div>`; }).join('')}
    ${rest.length && !only ? `<h2>Other companies</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px">${rest.map(card).join('')}</div>` : ''}
    ${!G.size && !rest.length ? '<p>This login has no companies yet.</p>' : ''}`;
}

function renderHome(main) {
  const c = ctx(), b = base();
  const review = S.admin ? c.acc.filter(x => x.d.reviewed === false) : [];
  const head = `<div class="pagehead"><div class="grow"><h1>${esc(coName())}</h1><p>${esc(st().address || '')}</p></div>
    <div class="row"><a class="btn" data-link href="${b}/pos">POS</a><a class="btn primary" data-link href="${b}/purchases/new">New purchase bill</a><a class="btn" data-link href="${b}/sales/new">New sales invoice</a><a class="btn" data-link href="${b}/receipts/new">New receipt</a><a class="btn" data-link href="${b}/payments/new">New payment</a>${S.admin ? '<button class="btn" id="dcust" title="Choose the cards and their order for this company">⚙ Customise dashboard</button>' : ''}</div></div>
  ${periodBar()}`;
  const notes = `${review.length ? `<div class="note warn"><b>${review.length} ${review.length === 1 ? 'entry' : 'entries'} from the client ${review.length === 1 ? 'needs' : 'need'} review.</b> ${review.slice(0, 6).map(x => `<a data-link href="${b}/${E.TYPES[x.d.type].page}/${x.id}">${E.TYPES[x.d.type].label} ${esc(x.d.number || '')}</a>`).join(', ')}${review.length > 6 ? '…' : ''}</div>` : ''}
  ${alertBanner(companyDocs(), `${b}/documents`)}
  ${einvOn() && st().einvPhase ? '<div id="einvcard"></div>' : ''}
  ${platesOn() ? '<div id="pboard"></div>' : ''}
  ${vanMode() ? '<div id="vboard"><p class="muted">Loading vehicles…</p></div>' : ''}
  ${!E.liveDocs(S.co.docs).length ? `<div class="note">This company has no entries yet. Start with <a data-link href="${b}/settings">Settings</a> (name, TRN, logo), then add a bill, or bring in old entries with <a data-link href="${b}/import">Import</a>.</div>` : ''}`;
  renderDashboard(main, { head, notes, docsDue: alertsOf(companyDocs()).length, after: () => {
    bindPeriod(main, () => renderHome(main));
    if (platesOn()) platesBoard($('#pboard', main));
    if (vanMode()) vehiclesBoard($('#vboard', main));
    if (einvOn() && st().einvPhase) einvClientCard($('#einvcard', main)).catch(() => {});
  } });
}

/* ---------------- master ---------------- */
let masterChan = null;
async function renderMaster() {
  document.title = 'All companies | Basix';
  if (S.co && S.co.chan) { sb.removeChannel(S.co.chan); S.co = null; }
  shell(async main => {
    main.innerHTML = `<div class="mreg">
      <header class="pagehead mr-head">
        <div><div class="mr-eyebrow">Firm console · Master register</div><h1>All companies</h1>
          <p class="mr-live"><span class="dot" aria-hidden="true"></span><span id="livetag">Loading live figures…</span></p></div>
        <div class="row mr-actions"><a class="btn" data-link href="/chat-inbox">Chat inbox</a>${S.isManager ? '<button class="btn primary" id="nc">+ New company</button>' : ''}</div>
      </header>
      <nav class="mr-tools" aria-label="Firm tools"><a data-link href="/ops-guide">Operations guide</a><a data-link href="/tutorials">Video tutorials</a><a data-link href="/master-access">Master access</a><a data-link href="/access-control">Access controller</a><a data-link href="/features">Feature access</a><a data-link href="/documents">Document controller</a></nav>
      <div id="mdocs"></div>
      <div class="mr-tabs" role="tablist" aria-label="Register view"><button type="button" role="tab" data-mview="companies">Companies</button><button type="button" role="tab" data-mview="einv">E-invoicing <span class="mr-new">Tally ASP</span></button></div>
      <div id="mkpi" class="mr-kpis" aria-live="polite"></div>
      <section class="mr-card"><div class="mr-filters">${periodBar()}<div id="mfilt" class="mr-filt"></div></div><div id="mt"></div></section>
      <div class="mr-two">
        <div class="panel mr-panel"><h2>Where the data is stored</h2>
          <p>All companies are stored in one Supabase project, <b>${esc(CFG.project.ref)}</b>, in the <b>${esc(CFG.project.region)}</b> region on the <b>${esc(CFG.project.plan)}</b> plan. Logins are Supabase Auth; each client sees only the company linked to their login. Bill photos are kept with their entries; the AI key that reads bills stays inside Supabase and never reaches the browser.</p>
          <div id="store" class="muted small"></div></div>
        <div class="panel mr-panel" id="tconn"><h2>Tally connector</h2><p class="muted">Loading…</p></div>
      </div></div>`;
    bindPeriod(main, () => loadMaster(main));
    const nc = $('#nc', main); if (nc) nc.onclick = newCompany;
    connectorPanel($('#tconn', main));
    await loadMaster(main);
    if (masterChan) sb.removeChannel(masterChan);
    const refresh = debounce(() => { if (location.pathname === '/master') loadMaster(main); }, 1500);
    masterChan = sb.channel('master').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, refresh).subscribe();
  }, false);
}
async function loadMaster(main) {
  const P = S.period;
  const [sum, sto, mem, dl, ei, bt] = await Promise.all([
    sb.rpc('ezb_company_summary', { p_from: P.from || null, p_to: P.to || null }),
    sb.rpc('ezb_storage_summary'),
    sb.from('members').select('register_key,email,user_id'),
    loadAllDocuments().catch(() => []),
    sb.rpc('ezb_einv_summary', { p_from: P.from || null, p_to: P.to || null }),
    sb.from('tally_sync').select('item,message,updated_at,version').eq('register_key', '_connector').order('updated_at', { ascending: false }).limit(1),
  ]);
  const eiBy = new Map(((ei && !ei.error && ei.data) || []).map(r => [r.register_key, r]));
  const eCtx = () => ({ regs: S.regs, shown: S.regs.filter(r => MSTAT.show === 'all' || statusOf(r.key) === MSTAT.show), settingsOf: k => MSTAT.map.get(k) || {}, sumOf: k => eiBy.get(k) || {},
    beat: ((bt && bt.data) || [])[0] || null, statusBar, avOf, initials, groupOf });
  const md = $('#mdocs', main); if (md) md.innerHTML = alertBanner(dl, '/documents', true);
  remindOnce(dl, 'firm', '/documents', true);
  const mt = $('#mt', main); if (!mt) return;
  await loadStatuses();
  const kp = $('#mkpi', main);
  const paint = () => {
    $$('[data-mview]', main).forEach(b => { const on = b.dataset.mview === MSTAT.view; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    if (MSTAT.view === 'einv') { if (kp) kp.innerHTML = einvKpis(eCtx()); mt.innerHTML = (ei && ei.error ? `<div class="note warn">E-invoicing figures are not available: ${esc(ei.error.message)}</div>` : '') + einvTable(eCtx()); return; }
    mt.innerHTML = (sum.error ? `<div class="note warn">Live figures need the setup SQL (Step 1 in the setup guide). ${esc(sum.error.message)}</div>` : '') + table(sum.error ? [] : sum.data || [], mem.data || [], dl);
    if (kp) kp.innerHTML = kpis(sum.error ? [] : sum.data || [], mem.data || [], dl);
  };
  paint();
  const tag = $('#livetag', main); if (tag) tag.textContent = `Live figures, updated ${new Date().toLocaleTimeString()}`;
  if (!sto.error && sto.data) {
    const t = sto.data.reduce((a, r) => ({ docs: a.docs + Number(r.docs), files: a.files + Number(r.files), bytes: a.bytes + Number(r.file_bytes) }), { docs: 0, files: 0, bytes: 0 });
    const db = sto.data[0] && sto.data[0].db_bytes ? ` Database size ${(Number(sto.data[0].db_bytes) / 1048576).toFixed(1)} MB.` : '';
    $('#store', main).textContent = `${t.docs.toLocaleString()} entries and ${t.files.toLocaleString()} attachment parts (${(t.bytes / 1048576).toFixed(1)} MB of bill files) across ${sto.data.length} ${sto.data.length === 1 ? 'company' : 'companies'}.${db}`;
  }
  const wire = () => {
    $$('[data-logins]', main).forEach(b => b.onclick = () => loginsDialog(b.dataset.logins, main));
    $$('tr[data-href]', main).forEach(tr => tr.onclick = e => { if (!e.target.closest('button,a,select')) go(tr.dataset.href); });
    const redraw = () => { paint(); wire(); };
    $$('[data-mview]', main).forEach(b => b.onclick = () => { MSTAT.view = b.dataset.mview; try { localStorage.setItem('ezb-mview', MSTAT.view); } catch (_) { /* private mode */ } redraw(); });
    $$('[data-einv]', main).forEach(b => b.onclick = e => { e.stopPropagation(); const k = b.dataset.einv, reg = S.regs.find(r => r.key === k); einvDialog(k, reg ? reg.name : k, MSTAT.map.get(k), redraw); });
    $$('[data-gtoggle]', main).forEach(tr => tr.onclick = e => { if (e.target.closest('a,button')) return; const g = tr.dataset.gtoggle; if (MSTAT.open.has(g)) MSTAT.open.delete(g); else MSTAT.open.add(g); redraw(); });
    $$('[data-group]', main).forEach(b => b.onclick = e => { e.stopPropagation(); groupDialog(b.dataset.group, redraw); });
    $$('[data-glogin]', main).forEach(b => b.onclick = e => { e.stopPropagation(); groupLoginsDialog(b.dataset.glogin, mem.data || [], () => loadMaster(main)); });
    $$('[data-delco]', main).forEach(b => b.onclick = e => { e.stopPropagation(); deleteCompanyDialog(b.dataset.delco, redraw); });
    bindStatus(main, redraw);
  };
  wire();
}
const CO_STATUS = [['running', 'Running'], ['testing', 'For testing'], ['order', 'Under order processing'], ['demo', 'Demo given'], ['prospect', 'Not approached yet']];
const MSTAT = { map: new Map(), show: 'running', view: (() => { try { return localStorage.getItem('ezb-mview') === 'einv' ? 'einv' : 'companies'; } catch (_) { return 'companies'; } })() };
async function loadStatuses() {
  const { data } = await sb.from('docs').select('register_key,id,status:data->>companyStatus,group:data->>group,primary:data->>primary,einvOn:data->einvOn,einvPhase:data->>einvPhase,einvAsp:data->>einvAsp,einvAspName:data->>einvAspName,einvAspDate:data->>einvAspDate,sellerEaddr:data->>sellerEaddr,sellerEid:data->>sellerEid,einvNote:data->>einvNote,tallySync:data->tallySync,tallyCompany:data->>tallyCompany,tallyTwoWay:data->tallyTwoWay').eq('path', 'registry');
  MSTAT.map = new Map();
  for (const r of data || []) if (!MSTAT.map.has(r.register_key) || r.primary === 'true') MSTAT.map.set(r.register_key, { id: r.id, status: r.status || 'running', group: (r.group || '').trim(),
    einvOn: r.einvOn != null ? r.einvOn === true : !!r.sellerEid, einvPhase: r.einvPhase || '', einvAsp: r.einvAsp || '', einvAspName: r.einvAspName || '', einvAspDate: r.einvAspDate || '', sellerEaddr: r.sellerEaddr || '', sellerEid: r.sellerEid || '', einvNote: r.einvNote || '',
    tallySync: r.tallySync === true, tallyCompany: r.tallyCompany || '', tallyTwoWay: r.tallyTwoWay === true });
}
const statusOf = key => (MSTAT.map.get(key) || {}).status || 'running';
const groupOf = key => (MSTAT.map.get(key) || {}).group || '';
MSTAT.open = MSTAT.open || new Set();   // group cards opened on the master register
// a group card: one row for the group (totals of its companies), its companies listed inside when opened
// Delete a company for good (master manager logins). The database checks the role and the typed name, and keeps a record of the deletion.
async function deleteCompanyDialog(key, redraw) {
  const reg = S.regs.find(r => r.key === key); if (!reg) return;
  const m = modal(`<h2 style="margin-top:0;color:#b42318">Delete ${esc(reg.name)}?</h2><p class="muted">Checking what this company holds…</p>`);
  const { data: c, error } = await sb.rpc('ezb_company_counts', { k: key });
  if (error) { m.el.innerHTML = `<h2 style="margin-top:0">Cannot delete</h2><div class="note warn">${esc(errMsg(error))}</div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Close</button></div>`; return; }
  const n = v => Number(v || 0).toLocaleString();
  m.el.innerHTML = `<h2 style="margin-top:0;color:#b42318">Delete ${esc(reg.name)} for good?</h2>
    <p>This removes the company and <b>everything in it</b>. It cannot be undone.</p>
    <table><tbody><tr><td>Entries (invoices, bills, receipts, payments, journals, timesheets…)</td><td class="n"><b>${n(c.entries)}</b></td></tr>
      <tr><td>Customers and suppliers</td><td class="n">${n(c.parties)}</td></tr><tr><td>Items</td><td class="n">${n(c.items)}</td></tr><tr><td>Employees</td><td class="n">${n(c.employees)}</td></tr>
      <tr><td>Attachment parts</td><td class="n">${n(c.files)}</td></tr><tr><td>Punches</td><td class="n">${n(c.punches)}</td></tr><tr><td>Logins (lose access)</td><td class="n">${n(c.logins)}</td></tr></tbody></table>
    ${Number(c.entries) ? `<div class="note warn" style="margin-top:10px">This company has entries. Take a backup first: <a data-link href="/r/${esc(key)}/backups">open its Backups</a>.</div>` : ''}
    <p style="margin-top:10px">Only if you are sure, type the company name <b>${esc(reg.name)}</b> to confirm:</p>
    <input id="delname" autocomplete="off" placeholder="${esc(reg.name)}" style="width:100%">
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn" id="delgo" disabled style="background:#b42318;color:#fff;border-color:#b42318">Delete company</button></div>`;
  const inp = $('#delname', m.el), go2 = $('#delgo', m.el), norm = v => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
  inp.focus(); inp.oninput = () => { go2.disabled = norm(inp.value) !== norm(reg.name); };
  go2.onclick = async () => {
    go2.disabled = true; go2.textContent = 'Deleting…';
    const { error: e2 } = await sb.rpc('ezb_delete_company', { k: key, p_name: inp.value });
    if (e2) { toast(errMsg(e2), true); go2.disabled = false; go2.textContent = 'Delete company'; return; }
    S.regs = S.regs.filter(r => r.key !== key); MSTAT.map.delete(key); m.close(); toast(`${reg.name} deleted`); redraw();
  };
}
// group logins: one email given full access to every company of the group; it then sees the group page with all of them
async function groupLoginsDialog(g, mem, redraw) {
  const cos = S.regs.filter(r => groupOf(r.key) === g), keys = new Set(cos.map(c => c.key)), link = `${location.origin}/g/${slug(g)}`;
  const per = new Map(); for (const m of mem.filter(m => keys.has(m.register_key))) { const e = String(m.email || '').toLowerCase(); if (!per.has(e)) per.set(e, new Set()); per.get(e).add(m.register_key); }
  const all = [...per.entries()].filter(([, s2]) => s2.size === keys.size).map(([e]) => e).sort();
  const some = [...per.entries()].filter(([, s2]) => s2.size < keys.size).sort((a, b) => a[0].localeCompare(b[0]));
  const details = em => `Basix login for ${g}\n\nLink: ${link}\nEmail: ${em}\nPassword: (the password set for you)\n\nAfter signing in you see ${g} with its ${cos.length} companies:\n${cos.map(c => '• ' + c.name).join('\n')}\nChoose a company to open it. Inside a company, the list at the top switches to another company of the group.\nForgot the password? Press "Forgot password?" on the sign-in page.`;
  const copy = async (t, what) => { try { await navigator.clipboard.writeText(t); toast(`${what} copied`); } catch (_) { toast('Copy not allowed here: select the text and copy it', true); } };
  const m = modal(`<h2 style="margin-top:0">Group login for ${esc(g)}</h2>
    <div class="panel"><h3>Group login link</h3>
      <div class="row"><input readonly id="glink" value="${esc(link)}" style="max-width:420px" aria-label="Group login link"><button class="btn primary" id="glcopy">Copy link</button></div>
      <p class="small muted" style="margin-bottom:0">After signing in, this link opens the ${esc(g)} page with all ${cos.length} companies to choose from: ${cos.map(c => esc(c.name)).join(', ')}. A login without group access cannot see it.</p></div>
    <h3>Group logins (all ${cos.length} companies)</h3>
    ${all.length ? `<table><tbody>${all.map(e => `<tr><td>${esc(e)}</td><td class="nowrap" style="text-align:right"><button class="btn sm" data-det="${esc(e)}">Copy access details</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">None yet.</p>'}
    ${some.length ? `<p class="small" style="margin-top:8px"><b>Single-company logins</b> (accountants): ${some.map(([e, s2]) => `${esc(e)} (${[...s2].map(k => esc((cos.find(c => c.key === k) || {}).name || k)).join(', ')})`).join('; ')}</p>` : ''}
    ${S.isManager ? `<h3>Add a group login</h3><ol class="small"><li>In Supabase open <b>Authentication → Users → Add user → Create new user</b>, enter the email and a password, tick <b>Auto Confirm User</b>, press <b>Create user</b>.</li><li>Type the same email here and press <b>Give group access</b>. It gets full access to every company of ${esc(g)}.</li></ol>
    <div class="row"><input id="gle" type="email" autocomplete="off" placeholder="name@company.com" style="max-width:300px" aria-label="Group login email"><button class="btn primary" id="glgo">Give group access</button></div>` : ''}
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`, { wide: true });
  $('#glcopy', m.el).onclick = () => copy(link, 'Link');
  $$('[data-det]', m.el).forEach(b => b.onclick = () => copy(details(b.dataset.det), 'Access details'));
  const go2 = $('#glgo', m.el);
  if (go2) go2.onclick = async () => {
    const em = $('#gle', m.el).value.trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return toast('Type a valid email', true);
    if (!(await confirmBox(`Give <b>${esc(em)}</b> full access to all ${cos.length} companies of ${esc(g)}?`, 'Give group access'))) return;
    go2.disabled = true; const bad = [];
    for (const c of cos) { if (per.get(em) && per.get(em).has(c.key)) continue; go2.textContent = `Giving access to ${c.name}…`;
      const { error } = await sb.rpc('grant_access', { p_email: em, p_register: c.key, p_role: 'contributor' });
      if (error) bad.push(`${c.name}: ${/No login/i.test(error.message) ? 'this email has no login yet. Create the user in Supabase first (step 1).' : errMsg(error)}`); }
    m.close();
    if (bad.length) { modal(`<h2 style="margin-top:0">Not all access given</h2><ul>${bad.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="row" style="justify-content:flex-end"><button class="btn primary" data-close>OK</button></div>`); return; }
    const d = modal(`<h2 style="margin-top:0">Group access given</h2><p><b>${esc(em)}</b> can now open all ${cos.length} companies of ${esc(g)}. Send these details:</p>
      <textarea readonly rows="11" style="width:100%;font-size:13px">${esc(details(em))}</textarea>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" data-close>Close</button><button class="btn primary" id="gdcopy">Copy access details</button></div>`, { wide: true });
    $('#gdcopy', d.el).onclick = () => copy(details(em), 'Access details');
    redraw();
  };
}
async function groupDialog(key, redraw) {
  const reg = S.regs.find(r => r.key === key), cur = MSTAT.map.get(key);
  if (!cur) return toast('This company has no settings yet. Open it once, then try again.', true);
  const groups = [...new Set([...MSTAT.map.values()].map(v => v.group).filter(Boolean))].sort();
  const m = modal(`<h2 style="margin-top:0">Group of ${esc(reg ? reg.name : key)}</h2>
    <p class="small muted">Companies with the same group name sit inside one group card on this register. Each stays a separate company with its own books and logins.</p>
    <label class="f">Group name<input id="gname" list="dl-groups" value="${esc(cur.group)}" placeholder="e.g. ARMS GROUP"></label><datalist id="dl-groups">${groups.map(g => `<option value="${esc(g)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px">${cur.group ? '<button class="btn" id="gnone">Remove from group</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="gsave">Save</button></div>`);
  const save = async g => { const { error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: key, p_path: 'registry', p_id: cur.id, p_patch: { group: g } });
    if (error) return toast(errMsg(error), true); cur.group = g; if (g) MSTAT.open.add(g); m.close(); toast(g ? `Added to ${g}` : 'Removed from the group'); redraw(); };
  $('#gsave', m.el).onclick = () => save($('#gname', m.el).value.trim().toUpperCase());
  const gn = $('#gnone', m.el); if (gn) gn.onclick = () => save('');
}
const statusBar = () => `<div class="mr-search"><input id="mfind" type="search" placeholder="Search companies, groups or links…  (Enter opens)" value="${esc(MSTAT.q || '')}" autocomplete="off" aria-label="Search companies"></div>
  <div class="mr-chips noprint" role="group" aria-label="Show companies by status">${[['all', 'All'], ...CO_STATUS].map(([k, l]) => { const n = k === 'all' ? S.regs.length : S.regs.filter(r => statusOf(r.key) === k).length;
    return `<button type="button" class="mr-chip ${MSTAT.show === k ? 'on' : ''}" data-mshow="${k}" aria-pressed="${MSTAT.show === k}">${l}<span class="n">${n}</span></button>`; }).join('')}</div>`;
const AV = ['#1F5A74', '#2A9D8F', '#6C63FF', '#B5651D', '#8338EC', '#C2185B', '#2E7D32', '#455A64', '#0077B6', '#9C6B00'];
const avOf = name => { let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };
const initials = name => { const w = String(name || '').replace(/[^A-Za-z0-9& ]+/g, ' ').replace(/\b(LLC|LTD|L L C|FZ|FZE|FZCO|SPS|CO|TRADING|THE|AND)\b/gi, ' ').trim().split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); };
const ago = d => { if (!d) return ''; const n = Math.round((Date.parse(today()) - Date.parse(d)) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 31 ? `${n} days ago` : n < 365 ? `${Math.round(n / 30)} mo ago` : `${Math.round(n / 365)} yr ago`; };
const money = v => { const n = Number(v || 0), a = Math.abs(n); return (n < 0 ? '−' : '') + (a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (a / 1e3).toFixed(1) + 'K' : fmt(a)); };
function kpis(rows, members, dl) {
  const tot = k => E.r2(rows.reduce((s, r) => s + Number(r[k] || 0), 0)), run = S.regs.filter(r => statusOf(r.key) === 'running').length;
  const al = alertsOf(dl), ex = al.filter(z => docState(z.d).k === 'expired').length, rev = rows.reduce((t, r) => t + Number(r.unreviewed || 0), 0), vat = E.r2(tot('sales_vat') - tot('purchase_vat'));
  const card = (l, v, sub, col, title) => `<div class="mr-kpi" style="--k:${col}" ${title ? `title="${esc(title)}"` : ''}><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  return card('Clients', `${run}<span class="of"> / ${S.regs.length}</span>`, `running · ${new Set(members.map(m => String(m.email || '').toLowerCase())).size} logins`, '#1F5A74')
    + card('Sales', 'AED ' + money(tot('sales_total')), 'for the dates chosen', '#2A9D8F', 'AED ' + fmt(tot('sales_total')))
    + card('Purchases', 'AED ' + money(tot('purchase_total')), 'for the dates chosen', '#F4A261', 'AED ' + fmt(tot('purchase_total')))
    + card('Net VAT', `<span class="${vat < 0 ? 'neg' : ''}">AED ${money(vat)}</span>`, vat < 0 ? 'refundable overall' : 'payable overall', '#6C63FF', 'AED ' + fmt(vat))
    + card('Entries', Number(tot('entries')).toLocaleString(), rev ? `<span class="warnt">${rev} waiting for review</span>` : 'all reviewed', rev ? '#B47A0C' : '#3A86FF')
    + card('Documents', ex ? `<span class="neg">${ex}</span>` : String(al.length), ex ? `expired · ${al.length - ex} due soon` : al.length ? 'due soon' : 'all valid', ex ? '#A8322A' : al.length ? '#B47A0C' : '#2E7D32');
}
function bindStatus(main, redraw) {
  const fi = $('#mfind', main);
  if (fi) {
    const apply = () => { const q = fi.value.trim().toLowerCase(); MSTAT.q = fi.value; let n = 0;
      $$('tr[data-find]', main).forEach(tr => { const hit = !q || q.split(/\s+/).every(w => tr.dataset.find.includes(w)), closed = !q && tr.dataset.grp && !MSTAT.open.has(tr.dataset.grp);
        tr.style.display = hit && !closed ? '' : 'none'; if (hit && !tr.dataset.gtoggle) n++; });
      const c = $('#mfindn', main); if (c) c.textContent = q ? `${n} found` : ''; };
    fi.insertAdjacentHTML('afterend', '<span id="mfindn" class="small muted"></span>');
    fi.oninput = () => {   // searching looks through every client, whatever status is shown
      if (fi.value.trim() && MSTAT.show !== 'all') { MSTAT.show = 'all'; MSTAT.q = fi.value; redraw(); const f2 = $('#mfind', main); if (f2) { f2.focus(); f2.setSelectionRange(f2.value.length, f2.value.length); } return; }
      apply();
    };
    fi.onkeydown = e => { if (e.key === 'Enter') { const tr = $$('tr[data-find][data-href]', main).find(t => t.style.display !== 'none'); if (tr) go(tr.dataset.href); } if (e.key === 'Escape') { fi.value = ''; apply(); } };
    apply();
    if (!MSTAT.focused) { MSTAT.focused = true; setTimeout(() => fi.focus(), 50); }
  }
  $$('[data-mshow]', main).forEach(b => b.onclick = () => { MSTAT.show = b.dataset.mshow; redraw(); });
  $$('[data-mstat]', main).forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    sel.onchange = async e => {
      const key = sel.dataset.mstat, cur = MSTAT.map.get(key);
      if (!cur) return toast('This company has no settings yet. Open it once, then try again.', true);
      sel.disabled = true;
      const { error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: key, p_path: 'registry', p_id: cur.id, p_patch: { companyStatus: e.target.value } });
      sel.disabled = false;
      if (error) { toast(errMsg(error), true); e.target.value = cur.status; return; }
      cur.status = e.target.value; toast(`Status: ${(CO_STATUS.find(s => s[0] === cur.status) || [])[1]}`); redraw();
    };
  });
}
function table(rows, members, dl = []) {
  const by = new Map(rows.map(r => [r.register_key, r]));
  const tot = k => E.r2(rows.reduce((s, r) => s + Number(r[k] || 0), 0));
  const f = document.getElementById('mfilt'); if (f) f.innerHTML = statusBar();
  const nShown = S.regs.filter(r => MSTAT.show === 'all' || statusOf(r.key) === MSTAT.show).length;
  return `<div class="tablewrap mr-wrap"><table class="mr-t"><thead><tr><th>Company</th><th>Status</th><th class="n">Sales</th><th class="n">Purchases</th><th class="n">Net VAT</th><th class="n">Entries</th><th>Last entry</th><th>Documents</th><th class="r">Access</th></tr></thead><tbody>
  ${(() => { const shown = S.regs.filter(r => MSTAT.show === 'all' || statusOf(r.key) === MSTAT.show), seen = new Set(), out = [];
    const row = (r, inGroup) => { const x = by.get(r.key) || {}; const vat = E.r2(Number(x.sales_vat || 0) - Number(x.purchase_vat || 0)); const ms = members.filter(m => m.register_key === r.key), stt = statusOf(r.key);
    return `<tr class="click ${inGroup ? 'grpchild' : ''}" data-href="/r/${r.key}" ${inGroup ? `data-grp="${esc(inGroup)}" ${MSTAT.open.has(inGroup) || MSTAT.q ? '' : 'style="display:none"'}` : ''} data-find="${esc((r.name + ' ' + r.key + ' ' + groupOf(r.key)).toLowerCase())}">
    <td><div class="mr-co${inGroup ? ' kid' : ''}"><span class="mr-av" style="--av:${avOf(r.name)}" aria-hidden="true">${esc(initials(r.name))}</span><div><div class="nm">${esc(r.name)}${Number(x.unreviewed || 0) ? ` <span class="badge amber">${x.unreviewed} to review</span>` : ''}</div><div class="k"><a data-link href="/r/${r.key}">/r/${esc(r.key)}</a></div></div></div></td>
    <td><select class="mr-st st-${stt}" data-mstat="${r.key}" aria-label="Status of ${esc(r.name)}">${CO_STATUS.map(([k, l]) => `<option value="${k}" ${stt === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td class="n">${fmt(Number(x.sales_total || 0))}</td><td class="n">${fmt(Number(x.purchase_total || 0))}</td><td class="n ${vat < 0 ? 'neg' : ''}">${x.sales_vat != null ? fmt(vat) : ''}</td>
    <td class="n">${Number(x.entries || 0).toLocaleString()}</td><td class="nowrap">${x.last_date ? `${fdate(x.last_date)}<div class="k">${ago(x.last_date)}</div>` : '<span class="muted">—</span>'}</td>
    <td>${(() => { const mine = dl.filter(z => z.key === r.key), a = alertsOf(mine), ex = a.filter(z => docState(z.d).k === 'expired').length; return `<a data-link href="/r/${r.key}/documents" class="badge ${ex ? 'red' : a.length ? 'amber' : mine.length ? 'green' : ''}">${ex ? ex + ' expired' : a.length ? a.length + ' due' : mine.length ? mine.length + ' valid' : 'none'}</a>`; })()}</td>
    <td><div class="mr-act"><button class="btn sm" data-logins="${r.key}">${ms.length ? ms.length + ' login' + (ms.length > 1 ? 's' : '') : '+ Add login'}</button><button class="btn sm ghost mr-ic${groupOf(r.key) ? ' on' : ''}" data-group="${r.key}" title="${groupOf(r.key) ? 'Group: ' + esc(groupOf(r.key)) : 'Put this company in a group'}" aria-label="Group of ${esc(r.name)}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></button>${S.isManager ? `<button class="btn sm ghost mr-ic mr-del" data-delco="${r.key}" title="Delete this company" aria-label="Delete ${esc(r.name)}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg></button>` : ''}</div></td></tr>`; };
    for (const r of shown) {
      const g = groupOf(r.key);
      if (!g) { out.push(row(r, '')); continue; }
      if (seen.has(g)) continue; seen.add(g);
      const kids = shown.filter(z => groupOf(z.key) === g), xs = kids.map(z => by.get(z.key) || {}), sum = k => E.r2(xs.reduce((t, x) => t + Number(x[k] || 0), 0));
      const vatG = E.r2(sum('sales_vat') - sum('purchase_vat')), open = MSTAT.open.has(g) || !!MSTAT.q;
      out.push(`<tr class="mr-grp" data-gtoggle="${esc(g)}" data-find="${esc((g + ' ' + kids.map(z => z.name + ' ' + z.key).join(' ')).toLowerCase())}">
        <td colspan="2"><div class="mr-co"><span class="mr-av grp" aria-hidden="true">${open ? '▾' : '▸'}</span><div><div class="nm">${esc(g)}</div><div class="k">${kids.length} compan${kids.length === 1 ? 'y' : 'ies'} · ${open ? 'click to close' : 'click to open'}</div></div></div></td>
        <td class="n"><b>${fmt(sum('sales_total'))}</b></td><td class="n"><b>${fmt(sum('purchase_total'))}</b></td><td class="n ${vatG < 0 ? 'neg' : ''}">${fmt(vatG)}</td><td class="n">${xs.reduce((t, x) => t + Number(x.entries || 0), 0).toLocaleString()}</td><td colspan="2"></td><td><div class="mr-act"><a class="btn sm" data-link href="/g/${esc(slug(g))}">Open group</a><button class="btn sm primary" data-glogin="${esc(g)}">Group login</button></div></td></tr>`);
      for (const k of kids) out.push(row(k, g));
    }
    return out.join('') || '<tr><td colspan="9" class="muted" style="text-align:center;padding:28px">No companies with this status.</td></tr>'; })()}
  </tbody><tfoot><tr><td colspan="2">Total · ${nShown} of ${S.regs.length} companies shown${MSTAT.show === 'all' ? '' : '<div class="k">totals are for all companies</div>'}</td><td class="n">${fmt(tot('sales_total'))}</td><td class="n">${fmt(tot('purchase_total'))}</td><td class="n">${fmt(E.r2(tot('sales_vat') - tot('purchase_vat')))}</td><td class="n">${tot('entries').toLocaleString()}</td><td colspan="3"></td></tr></tfoot></table></div>
  <p class="mr-note">Figures cover the dates above and refresh by themselves when anyone saves an entry. Click a row to open the company.</p>`;
}
async function loginsDialog(key, main) {
  const reg = S.regs.find(r => r.key === key);
  const load = async () => { let r = await sb.from('members').select('user_id,email,created_at,role,van,ownership,partner').eq('register_key', key); if (r.error) r = await sb.from('members').select('user_id,email,created_at,role,van,ownership').eq('register_key', key); if (r.error) r = await sb.from('members').select('user_id,email,created_at,role,van').eq('register_key', key); if (r.error) r = await sb.from('members').select('user_id,email,created_at').eq('register_key', key); return r.data || []; };
  const { data: regDocs } = await sb.from('docs').select('id,data').eq('register_key', key).eq('path', 'registry');
  const rsRow = (regDocs || []).find(r => r.data && r.data.primary) || (regDocs || [])[0] || { data: {} }, rs = rsRow.data;
  const tsList = async (field, email, add) => {   // Timesheet to Projects (manager / helper) lists in the company settings
    const cur = (rs[field] || []).filter(e => e !== email), next = add ? [...cur, email] : cur; rs[field] = next;
    if (rsRow.id) { const { error } = await sb.rpc('doc_patch', { p_table: 'docs', p_register: key, p_path: 'registry', p_id: rsRow.id, p_patch: { [field]: next } }); if (error) throw error; }
  };
  const vans = rs.vanMode ? (rs.vans || []).filter(v => v && v.code) : [];
  const owns = rs.plateMode ? (rs.ownerships || []).filter(o => o && o.id) : [], ownName = id => ((owns.find(o => o.id === id) || {}).name || 'an ownership');
  const nPl = id => (rs.plates || []).filter(p => p && p.ownership === id).length;
  const RP_LABEL = 'Receipts and payments only (enter and view)';
  const roleBadge = x => x.role === 'van' ? `<span class="badge green">Van ${esc(x.van)} driver only</span>`
    : x.role === 'plate' ? `<span class="badge green">${esc(ownName(x.ownership))} only</span>`
    : x.role === 'receipts' ? '<span class="badge amber">Receipts and payments only</span>'
    : x.role === 'partner' ? `<span class="badge amber">Partner ${esc(((rs.partners || []).find(p => p.code === x.partner) || {}).name || x.partner)} only</span>`
    : x.role === 'auditor' ? '<span class="badge">Auditor (edits and deletes)</span>'
    : x.role === 'supervisor' ? '<span class="badge amber">Supervisor: own team’s timesheets</span>'
    : x.role === 'leads' ? '<span class="badge amber">Customer leads: own leads only</span>'
    : x.role === 'driver' ? '<span class="badge green">Driver: own trip reports only</span>'
    : (rs.tsManagers || []).includes(String(x.email || '').toLowerCase()) ? '<span class="badge amber">Timesheet to Projects (manager)</span>'
    : (rs.tsOnlyUsers || []).includes(String(x.email || '').toLowerCase()) ? '<span class="badge amber">Timesheet to Projects (helper)</span>'
    : '<span class="badge">Full company</span>';
  const loginUrl = `${location.origin}/r/${key}`;   // the address the app is opened on
  const m = modal(`<h2>Logins for ${esc(reg.name)}</h2>
    <div class="panel"><h3>Login link for this company</h3>
      <div class="row"><input readonly id="llink" value="${esc(loginUrl)}" style="max-width:420px" aria-label="Login link for this company"><button class="btn primary" id="lcopy">Copy link</button></div>
      <p class="small muted" style="margin-bottom:0">Each person signs in with their own email and password. After signing in, this link opens ${esc(reg.name)} directly. A login without access to this company cannot see it, even with this link.</p></div>
    <div id="ml"></div>
    ${S.isManager ? `<h3>Add a login</h3><ol class="small"><li>In Supabase open <b>Authentication → Users → Add user → Create new user</b>, enter the client’s email and a password, tick <b>Auto Confirm User</b>, press <b>Create user</b>.</li><li>Type the same email here, choose what the login can do, and press <b>Give access</b>.</li></ol>
    <div class="row"><input type="email" id="ne" placeholder="client@example.com" style="max-width:300px" aria-label="Login email">
      <select id="nrole" style="max-width:340px" aria-label="Access">
        <option value="" selected disabled>Choose access…</option>
        <option value="full">Office: full company</option>
        <option value="rp">${esc(RP_LABEL)}</option>
        <option value="sup">Supervisor: timesheets of own team only</option>
        <option value="tsm">Timesheet to Projects (manager)</option>
        <option value="tsh">Timesheet to Projects (helper)</option>
        <option value="leads">Customer leads only (salesman: own leads)</option>
        ${rs.driverReportsOn ? '<option value="drv">Driver: own purchase / delivery reports only</option>' : ''}
        ${vans.length ? `<optgroup label="Van drivers">${vans.map(v => `<option value="van:${esc(v.code)}">Van ${esc(v.code)} driver only${v.name ? ' (' + esc(v.name) + ')' : ''}</option>`).join('')}</optgroup>` : ''}
        ${rs.partnerMode && (rs.partners || []).length ? `<optgroup label="Partners (one company, separate books)">${rs.partners.map(p => `<option value="pt:${esc(p.code)}">Partner ${esc(p.name)}: own entries and reports only</option>`).join('')}<option value="aud">Auditor: all partners and combined; the only login that edits or deletes saved entries</option></optgroup>` : ''}
        ${owns.length ? `<optgroup label="Number plate ownerships">${owns.map(o => `<option value="own:${esc(o.id)}">${esc(o.name)} only (${nPl(o.id)} ${nPl(o.id) === 1 ? 'vehicle' : 'vehicles'})</option>`).join('')}</optgroup>` : ''}
      </select><button class="btn primary" id="ga">Give access</button></div>
    <p class="small muted" id="rolehelp">Choose the access before giving it. Nothing is granted until you confirm.</p>` : '<p class="muted">Only the firm owner (manager) can add or remove logins.</p>'}
    <div class="row" style="justify-content:${pinOn(key) ? 'space-between' : 'flex-end'};margin-top:16px">${pinOn(key) ? '<button class="btn" id="pinlinks">Cash book settings (PIN)</button>' : ''}<button class="btn" data-close>Close</button></div>`, { wide: true });
  $('#lcopy', m.el).onclick = () => copyText(loginUrl, $('#llink', m.el));
  const pl = $('#pinlinks', m.el); if (pl) pl.onclick = () => { m.close(); go(`/r/${key}/settings#cashbooks`); };
  const HELP = {
    leads: 'A salesman login: it opens only Marketing → Customer leads, and sees and adds only the leads it entered itself (run 14_customer_leads.sql once first).',
    '': 'Choose the access before giving it. Nothing is granted until you confirm.',
    full: 'Full company: sees and changes every entry, report and setting of this company.',
    tsm: 'Timesheet to Projects (manager): everything in Timesheet to Projects (employees and employees, PINs, projects and teams, supervisors and their logins, punch settings and reports, timesheet settings, approvals, overtime, salary and overtime with payslips). No accounts, sales, purchases, financial reports or company settings.',
    tsh: 'Timesheet to Projects (helper): helps with entries only (daily timesheets, day overview, daily report, projects and teams, punch log, site tasks, reports, overtime). Cannot add employees or supervisors or change settings.',
    sup: 'Sees only the employees the office assigns to it, the projects, and their timesheets. Enters and changes the daily timesheet until the office approves the day. Cannot see accounts, other teams or settings. The database enforces this.',
    pt: 'A partner login sees and enters only that partner’s entries, customers, suppliers and items, with its own P&L, ledgers, statements and VAT figures, plus its half of shared 50/50 costs. It can add entries but cannot change or delete a saved one: only the auditor can. The database enforces this.',
    aud: 'An auditor login sees every entry of both partners, each partner’s reports and the combined P&L, balance sheet, trial balance and VAT return. It is the only client login that can change or delete a saved entry (date, amount or anything else); partners can only add new entries.',
    rp: 'Sees only this company’s receipts and payments, and can enter new ones. Cannot change or delete them, settle invoices or bills, or open sales, purchases, reports or settings. The database enforces this.',
    drv: 'A driver login opens only the driver screen on the phone: choose the vehicle, then PURCHASE or DELIVERY with location and photo. It cannot see any accounts, rates it did not type, or even its own earlier reports. The office approves each report in Trips → Drivers’ own reports. The database enforces this. One login per driver.',
    van: 'A van driver login sees only its own van’s POS, load sheet and van documents. Use one login per van, and never a login that opens another company.',
    own: 'An ownership login sees and enters only that owner’s vehicles: sales, purchases, receipts and payments, with Profit & Loss and VAT for each vehicle and for all of them together. Use one login per ownership.',
  };
  const roleSel = $('#nrole', m.el);
  if (roleSel) roleSel.onchange = () => { $('#rolehelp', m.el).textContent = HELP[roleSel.value.split(':')[0]] || HELP['']; };
  const draw = async () => {
    const list = await load();
    const vanRows = vans.length ? `<h3>Vehicles</h3><table><tbody>${vans.map(v => { const l = list.find(x => x.role === 'van' && x.van === v.code); return `<tr><td><b>${esc(v.code)}</b> ${esc(v.name || '')}</td><td>${l ? esc(l.email) : '<span class="badge red">not linked</span>'}</td></tr>`; }).join('')}</tbody></table><h3>All logins</h3>` : '';
    $('#ml', m.el).innerHTML = vanRows + (list.length ? `<div class="tablewrap"><table><thead><tr><th>Login</th><th>Role</th><th>Added</th><th></th></tr></thead><tbody>${list.map(x => `<tr><td>${esc(x.email || x.user_id)}</td><td>${roleBadge(x)}</td><td class="small muted">${fdate((x.created_at || '').slice(0, 10))}</td><td>${S.isManager ? `<button class="btn sm danger" data-rm="${x.user_id}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">Firm staff can always open every company.</p>` : '<p class="muted">No client logins yet. Firm staff can always open every company.</p>');
    $$('[data-rm]', m.el).forEach(b => b.onclick = async () => {
      if (!(await confirmBox('Remove this login from the company?', 'Remove', true))) return;
      const { error } = await sb.from('members').delete().eq('register_key', key).eq('user_id', b.dataset.rm);
      if (error) return toast(errMsg(error), true);
      const ex = String((b.closest('tr').querySelector('td') || {}).textContent || '').trim().toLowerCase();
      if (ex && ((rs.tsManagers || []).includes(ex) || (rs.tsOnlyUsers || []).includes(ex))) { try { await tsList('tsManagers', ex, false); await tsList('tsOnlyUsers', ex, false); } catch (_) { /* list tidied next time */ } }
      draw();
    });
  };
  draw();
  const ga = $('#ga', m.el);
  const noLogin = (em, e) => /No login/i.test(e.message) ? `${em} has no login yet. Create the user in Supabase first (step 1 above).` : null;
  if (ga) ga.onclick = async () => {
    const em = $('#ne', m.el).value.trim();
    if (!em) return toast('Type the login’s email first.', true);
    const role = roleSel.value;
    if (!role) { roleSel.focus(); return toast('Choose what this login can do before giving access.', true); }
    const [kind, arg] = role.includes(':') ? [role.slice(0, role.indexOf(':')), role.slice(role.indexOf(':') + 1)] : [role, ''];
    const ptName = c => ((rs.partners || []).find(p => p.code === c) || {}).name || c;
    const what = kind === 'pt' ? `partner ${esc(ptName(arg))} access (own entries only, add but not change) to ${esc(reg.name)}` : kind === 'aud' ? `auditor access (all partners, can change and delete entries) to ${esc(reg.name)}` : kind === 'tsm' ? `Timesheet to Projects (manager) access to ${esc(reg.name)}` : kind === 'tsh' ? `Timesheet to Projects (helper) access to ${esc(reg.name)}` : kind === 'full' ? `full access to ${esc(reg.name)}` : kind === 'sup' ? `supervisor (timesheets of own team) access to ${esc(reg.name)}` : kind === 'leads' ? `customer leads (own leads only) access to ${esc(reg.name)}` : kind === 'rp' ? `${esc(RP_LABEL.toLowerCase())} for ${esc(reg.name)}`
      : kind === 'van' ? `van ${esc(arg)} driver access` : kind === 'drv' ? `driver access (own purchase / delivery reports only) to ${esc(reg.name)}` : `${esc(ownName(arg))}’s vehicles only`;
    if (!(await confirmBox(`Give <b>${esc(em)}</b> ${what}?`, 'Give access'))) return;
    ga.disabled = true;
    try {
      let error;
      if (kind === 'full' || kind === 'tsm' || kind === 'tsh') {
        ({ error } = await sb.rpc('grant_access', { p_email: em, p_register: key, p_role: 'contributor' }));
        if (!error) { const e2 = em.toLowerCase(); try { await tsList('tsManagers', e2, kind === 'tsm'); await tsList('tsOnlyUsers', e2, kind === 'tsh'); } catch (er) { error = er; } }
      }
      else if (kind === 'pt' || kind === 'aud') ({ error } = await sb.rpc('ezb_grant_partner', { p_email: em, p_register: key, p_partner: kind === 'pt' ? arg : '' }));
      else if (kind === 'rp') ({ error } = await sb.rpc('ezb_grant_receipts', { p_email: em, p_register: key }));
      else if (kind === 'sup') ({ error } = await sb.rpc('ezb_grant_supervisor', { p_email: em, p_register: key }));
      else if (kind === 'leads') ({ error } = await sb.rpc('ezb_grant_leads', { p_email: em, p_register: key }));
      else if (kind === 'drv') ({ error } = await sb.rpc('ezb_grant_driver', { p_email: em, p_register: key }));
      else if (kind === 'van') ({ error } = await sb.rpc('ezb_grant_van', { p_email: em, p_register: key, p_van: arg }));
      else ({ error } = await sb.rpc('ezb_grant_ownership', { p_email: em, p_register: key, p_ownership: arg }));
      if (error) return toast(noLogin(em, error) || (/ezb_grant_van/.test(error.message) ? 'Run setup Step 3 (van driver security) in Supabase first.'
        : /ezb_grant_supervisor/.test(error.message) ? 'Run supabase-setup/9_timesheets_supervisors.sql in Supabase first.' : kind === 'leads' && /ezb_grant_leads|does not exist|schema cache/i.test(error.message) ? 'Run supabase-setup/14_customer_leads.sql in Supabase first (SQL Editor → paste → Run), then press Give access again.' : /ezb_grant_receipts|function .* does not exist|schema cache/i.test(error.message) ? 'Run supabase-setup/1_receipts_payments_role.sql in Supabase first.' : errMsg(error)), true);
      toast(kind === 'drv' ? `${em} is now a driver login of ${reg.name}. On the phone they sign in at ${location.origin} and see only the driver screen.` : kind === 'sup' ? `${em} is now a supervisor of ${reg.name}. Assign its employees in Timesheets → Employees. They sign in at ${location.origin}/r/${key}` : kind === 'rp' ? `${em} can now enter and view receipts and payments of ${reg.name} only. They sign in at ${location.origin}/r/${key}`
        : kind === 'pt' ? `${em} is now the login of partner ${ptName(arg)} in ${reg.name}. They sign in at ${location.origin}/r/${key}`
        : kind === 'aud' ? `${em} is now the auditor of ${reg.name}. They sign in at ${location.origin}/r/${key}`
        : kind === 'own' ? `${em} can now open ${ownName(arg)}’s vehicles only. They sign in at ${location.origin}`
        : kind === 'tsm' || kind === 'tsh' ? `${em} now has Timesheet to Projects (${kind === 'tsm' ? 'manager' : 'helper'}) access to ${reg.name}. They sign in at ${location.origin}/r/${key}`
        : `${em} can now open ${reg.name}. They sign in at ${location.origin}/r/${key}`);
      $('#ne', m.el).value = ''; roleSel.value = ''; roleSel.onchange(); draw(); loadMaster(main);
    } finally { ga.disabled = false; }
  };
}
function newCompany() {
  setTimeout(() => {
    const el = (document.getElementById('cdoc') || document.body).closest('.dialog') || document; const g = id => el.querySelector('#' + id);
    const setv = (id, v) => { const i = g(id); if (i && v) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } };
    const extra = window.__newCoExtra = {};
    const fillTrn = r => { if (r.trn) { setv('ct', r.trn); const v = g('cv'); if (v) v.checked = true; } if (r.effectiveDate) extra.vatFrom = r.effectiveDate; if (r.legalName && !g('cn').value) setv('cn', r.legalName); };
    const b1 = docReadButton('📄 Trade licence / company document', 'company', (r, f) => {
      setv('cn', r.companyName || r.tradeName); setv('clic', r.licenseNo); setv('clexp', r.licenseExpiry); setv('cadr', [r.address, r.poBox && 'P.O. Box ' + r.poBox].filter(Boolean).join(', ')); setv('cph', r.phone); setv('cem', r.email);
      if (r.emirate) { const e = g('ce'); if (e) e.value = r.emirate; }
      Object.assign(extra, { tradeName: r.tradeName || '', legalForm: r.legalForm || '', activities: r.activities || '', managers: r.managers || '', licenseIssue: r.licenseIssue || '' });
      fillTrn(r); g('cdocn').textContent = `Read: ${f.name}`;
    });
    const b2 = docReadButton('📄 TRN certificate', 'trn', (r, f) => { fillTrn(r); g('cdocn').textContent = `Read: ${f.name}${r.effectiveDate ? ` · VAT from ${r.effectiveDate.split('-').reverse().join('/')}` : ''}`; });
    const s1 = g('cdoc'), s2 = g('ctrnr'); if (s1) s1.appendChild(b1); if (s2) s2.appendChild(b2);
  }, 0);
  const m = modal(`<h2>New company</h2>
    <div class="note" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><span>Fill from a document:</span><span id="cdoc"></span><span id="ctrnr"></span><span class="small muted" id="cdocn"></span></div>
    <div class="grid">
    <label class="f full">Company name<input id="cn" autofocus placeholder="e.g. Al Noor General Trading LLC"></label>
    <label class="f">Trade licence no.<input id="clic" maxlength="40"></label><label class="f">Licence expiry<input id="clexp" type="date"></label>
    <label class="f full">Address<input id="cadr" maxlength="200"></label>
    <label class="f">Phone<input id="cph" maxlength="40"></label><label class="f">Email<input id="cem" maxlength="120" type="email"></label>
    <label class="f">Short link<span class="hint">used in ${location.host}/r/…</span><input id="ck"></label>
    <label class="f">TRN<input id="ct" maxlength="15" inputmode="numeric"></label>
    <label class="f">Emirate<select id="ce">${E.EMIRATES.map(e => `<option ${e === 'AJMAN' ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
    <label class="f full">Type of business <span class="req" style="color:var(--red,#b42318)">*</span><select id="cbt"><option value="">Choose…</option>${BUSINESS_TYPES.map(([k, l, h]) => `<option value="${k}">${esc(l)} — ${esc(h)}</option>`).join('')}</select></label>
    <label class="f">Status<select id="cst"><option value="running">Running</option><option value="testing">For testing</option><option value="order">Under order processing</option><option value="demo">Demo given</option><option value="prospect">Not approached yet</option></select></label>
    <label class="f">Group (optional)<input id="cgrp" list="dl-cgrp" placeholder="e.g. ARMS GROUP"></label><datalist id="dl-cgrp">${[...new Set([...MSTAT.map.values()].map(v => v.group).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join('')}</datalist></div>
    <div class="row" style="gap:20px;margin-top:12px"><label class="check"><input type="checkbox" id="cv"> VAT registered</label><label class="check"><input type="checkbox" id="cc"> Cost centres</label><label class="check"><input type="checkbox" id="ci"> E-invoice fields</label></div>
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cgo">Create company</button></div>`);
  const cn = $('#cn', m.el), ck = $('#ck', m.el); let touched = false;
  cn.oninput = () => { if (!touched) ck.value = slug(cn.value.replace(/\b(llc|l\.l\.c|fze|fzc|est|establishment|co|company|spc|trading)\b/gi, '')).slice(0, 20); };
  ck.oninput = () => { touched = true; };
  $('#ct', m.el).oninput = e => { if (e.target.value.length === 15) $('#cv', m.el).checked = true; };
  $('#cgo', m.el).onclick = async () => {
    const name = cn.value.trim(), key = slug(ck.value), trn = $('#ct', m.el).value.replace(/\D/g, '');
    if (!name) return toast('Enter the company name.', true);
    const btype = $('#cbt', m.el).value; if (!btype) { $('#cbt', m.el).focus(); return toast('Choose the type of business.', true); }
    if (!/^[a-z0-9_-]{2,40}$/.test(key)) return toast('The short link needs 2 to 40 letters or numbers.', true);
    if (S.regs.some(r => r.key === key)) return toast('That short link is taken. Choose another.', true);
    if (trn && trn.length !== 15) return toast('TRN must be 15 digits.', true);
    const sort = Math.max(0, ...S.regs.map(r => r.sort || 0)) + 10;
    const initials = name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 3).map(w => w[0].toUpperCase()).join('');
    const r1 = await sb.from('registers').insert({ key, name, initials, preset_company: name.toUpperCase(), sort });
    if (r1.error) return toast(errMsg(r1.error), true);
    const r2 = await sb.from('docs').insert({ register_key: key, path: 'registry', id: 'c_' + key, data: { companyName: name.toUpperCase(), trn, vatRegistered: $('#cv', m.el).checked, costCentresOn: $('#cc', m.el).checked, einvOn: $('#ci', m.el).checked, emirate: $('#ce', m.el).value, primary: true, address: $('#cadr', m.el).value.trim(), phone: $('#cph', m.el).value.trim(), email: $('#cem', m.el).value.trim(), licenseNo: $('#clic', m.el).value.trim(), licenseExpiry: $('#clexp', m.el).value, ...(window.__newCoExtra || {}), businessType: btype, features: featuresFor(btype), companyStatus: $('#cst', m.el).value, group: ($('#cgrp', m.el).value || '').trim().toUpperCase(), joinedAt: new Date().toISOString() } });
    if (r2.error) return toast(errMsg(r2.error), true);
    m.close(); await loadIdentity(); toast(`${name} created`); go(`/r/${key}/settings`);
  };
}

async function connectorPanel(el) {
  if (!el) return;
  const [{ data: beats }, { data: cons }] = await Promise.all([
    sb.from('tally_sync').select('item,message,updated_at').eq('register_key', '_connector').order('updated_at', { ascending: false }),
    sb.from('tally_connectors').select('email,created_at')]);
  const b = (beats || [])[0], age = b ? (Date.now() - Date.parse(b.updated_at)) / 60000 : null;
  el.innerHTML = `<h2>Tally connector</h2>
    ${b ? `<p class="${age > 20 || /Problem/.test(b.message) ? 'neg' : ''}">Last report from <b>${esc(b.item)}</b> ${age < 1 ? 'just now' : Math.round(age) + ' minutes ago'}: ${esc(b.message || '')}</p>` : '<p class="neg">No Tally connector has reported yet.</p>'}
    <p class="small muted">Connector logins: ${(cons || []).map(c => esc(c.email)).join(', ') || 'none yet'}. Each company is switched on in its Settings → Tally.</p>
    ${S.isManager ? `<div class="row"><input type="email" id="tce" placeholder="tally-connector@yourfirm.ae" style="max-width:300px"><button class="btn" id="tcadd">Register connector login</button></div>
      <p class="small muted">Create this login first in Supabase (Authentication → Users → Add user). Use it only for the connector: it can read entries and record upload status, nothing else.</p>` : ''}`;
  const add = $('#tcadd', el);
  if (add) add.onclick = async () => {
    const em = $('#tce', el).value.trim(); if (!em) return;
    const { error } = await sb.rpc('ezb_add_tally_connector', { p_email: em });
    if (error) return toast(errMsg(error), true);
    toast('Connector login registered'); connectorPanel(el);
  };
}
