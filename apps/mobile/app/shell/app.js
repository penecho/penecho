// PenEcho for iPad: the frame every page shares (50 pt top bar with Back/Forward, the rail with Dashboard, My Canvases,
// pinned lines and projects grouped by where they live, the ≤720 px drawer), the router, sheets and the account pill.
// Pages live in home.js (Dashboard, Canvases, Notes, MeetCue), pages.js (projects), line.js, account.js.
import { $, $$, esc, ic, toast, credits } from './util.js';
import { store, loadProjects, projectByRef, railView, prefs, isLocal, isUnread, cachedProject, ensureStarterProject, quickCanvasProject, newCanvasPath } from './data.js';
import { refreshAccount, currentAccount, onAccount, guestStatus, signedIn } from '../shared/cloud.js';
import { on as onNative, native, isNative } from '../shared/native.js';
import { fs } from '../shared/fs.js';
import { GUEST_FREE_LIMIT, GUEST_DAILY_LIMIT } from '../shared/config.js';
import { renderPage, openSearch, acts as pageActs } from './pages.js';
import { acts as homeActs } from './home.js';
import { acts as lineActs } from './line.js';
import { acts as accountActs, signInSheet, newProjectSheet, takeShareInbox } from './account.js';

export const ui = { route:{ name:'home', parts:[] }, drawer:false, guest:null, popover:null, compact:false, pageCleanup:null };
const COMPACT = 900;   // iPad portrait and Split View: the sidebar becomes a drawer, as in Apple's own apps

// ---------- routes ----------
// #/ Dashboard · #/canvases · #/notes · #/meetcue[/<id>] · #/p/<ref>[/<tab>] · #/p/<ref>/line/<slug> · #/p/<ref>/doc/<path>
// · #/p/<ref>/file/<path> · #/new · #/plan · #/settings
export function parseRoute(hash = location.hash) {
  const [raw, search = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = raw ? raw.split('/').map(decodeURIComponent) : [];
  const query = new URLSearchParams(search);
  if (!parts.length) return { name:'home', parts };
  if (parts[0] === 'signin') return { name:'signin', parts, back:query.get('back') || '' };
  if (parts[0] === 'meetcue' && parts[1]) return { name:'meeting', id:parts[1], parts };
  if (parts[0] === 'p' && parts[1]) {
    const ref = parts[1];
    if (parts[2] === 'line' && parts[3]) return { name:'line', ref, slug:parts[3], parts };
    if (parts[2] === 'doc' && parts[3]) return { name:'doc', ref, path:parts.slice(3).join('/'), parts };
    if (parts[2] === 'file' && parts[3]) return { name:'file', ref, path:parts.slice(3).join('/'), parts };
    return { name:'project', ref, tab:parts[2] || '', parts };
  }
  if (parts[0] === 'welcome') return { name:'home', parts:[] };
  return { name:parts[0], parts };
}
export const href = {
  home:() => '#/',
  project:(ref, tab) => `#/p/${encodeURIComponent(ref)}${tab ? `/${tab}` : ''}`,
  line:(ref, slug) => `#/p/${encodeURIComponent(ref)}/line/${encodeURIComponent(slug)}`,
  doc:(ref, path) => `#/p/${encodeURIComponent(ref)}/doc/${path.split('/').map(encodeURIComponent).join('/')}`,
  file:(ref, path) => `#/p/${encodeURIComponent(ref)}/file/${path.split('/').map(encodeURIComponent).join('/')}`,
  page:name => `#/${name}`,
};
export function go(hash, { replace = false } = {}) {
  if (replace) { history.replaceState(null, '', hash); route(); } else if (location.hash === hash) route(); else location.hash = hash;
}

// The Canvas is its own page (canvas/index.html). Its back link returns to the page it was opened from.
// ref is a project ref; a Cloud library Canvas opens with { cloudId }.
export async function openCanvas(ref, path, { create = false, line = '', cloudId = '' } = {}) {
  const back = encodeURIComponent(location.hash || '#/');
  if (cloudId) { location.href = `canvas/index.html?cloud=${encodeURIComponent(cloudId)}&back=${back}`; return; }
  const p = projectByRef(ref);
  if (!p) return;
  const query = isLocal(ref)
    ? `root=${p.root}&project=${encodeURIComponent(p.folder)}&${create ? 'new' : 'path'}=${encodeURIComponent(path)}`
    : `cloudProject=${encodeURIComponent(p.key)}&path=${encodeURIComponent(path)}`;
  prefs.set('lastProject', ref);
  location.href = `canvas/index.html?${query}${line ? `&line=${encodeURIComponent(line)}` : ''}&back=${back}`;
}

// One tap: a blank Canvas in an iPad project (free, offline, no account).
export async function quickNewCanvas(ref = '') {
  const target = ref && isLocal(ref) && projectByRef(ref) ? ref : await quickCanvasProject();
  const stamp = new Date().toLocaleDateString('en-US', { month:'short', day:'numeric' });
  const { path } = await newCanvasPath(target, `Canvas ${stamp}`);
  openCanvas(target, path, { create:true });
}

// ---------- the frame ----------
// The sidebar runs the full height on the left (brand row, places, projects, account); the top bar sits over the page,
// so the sidebar's brand row and the top bar read as one 52 pt bar, as on penecho.ai.
function frameHTML() {
  return `
  <div class="frame">
    <aside class="rail" id="rail" aria-label="Navigation"></aside>
    <div class="rail-scrim" data-act="close-drawer"></div>
    <div class="column">
      <header class="topbar" aria-label="Top bar">
        <button class="tb-icon" data-act="back" aria-label="Back" title="Back">${ic('back', 20)}</button>
        <button class="tb-icon" data-act="forward" aria-label="Forward" title="Forward">${ic('forward', 20)}</button>
        <button class="tb-icon drawer-toggle" data-act="rail" aria-label="Sidebar" title="Sidebar" aria-expanded="false" aria-controls="rail">${ic('sidebar', 20)}</button>
        <div class="tb-mid" id="tbMid"></div>
        <div class="tb-right" id="tbRight"></div>
      </header>
      <div class="title-detail" id="titleDetail" aria-hidden="true" hidden></div>
      <nav class="tabs-row" id="tabsRow" aria-label="Sections" hidden></nav>
      <main class="main" id="main"></main>
    </div>
  </div>
  <div class="sheet-layer" id="sheetLayer" hidden></div>`;
}

// title is HTML (escaped by the caller). tabs: [{ label, href, current, count }] sit in the top bar when there is room,
// else in a row under it. find:false leaves Find out (pages with their own search).
export function setTop({ crumb = '', title = '', after = '', right = '', find = true, tabs = null } = {}) {
  const tabHTML = tabs ? tabs.map(t => `<a class="tb-tab" href="${t.href}" role="tab" aria-selected="${t.current ? 'true' : 'false'}">${t.label}${t.count ? `<span class="tab-n">${t.count}</span>` : ''}</a>`).join('') : '';
  $('#tbMid').innerHTML = `${crumb ? `<span class="tb-crumb">${crumb}</span><span class="tb-slash" aria-hidden="true">/</span>` : ''}<h1 class="tb-title">${title}</h1>${after}${tabs ? `<span class="tb-sep" aria-hidden="true"></span><span class="tb-tabs" role="tablist">${tabHTML}</span>` : ''}`;
  $('#tbRight').innerHTML = `${find ? `<button class="tb-action search-btn" data-act="search" aria-label="Find" title="Find (⌘F)">${ic('search', 18)}<span class="tb-label">Find</span></button>` : ''}${right}`;
  const row = $('#tabsRow');
  row.innerHTML = tabs ? `<span class="tb-tabs" role="tablist">${tabHTML}</span>` : '';
  row.hidden = !tabs;
  fitTitle();
}

function fitTitle() {
  const title = $('.tb-title');
  if (!title) return;
  const detail = $('#titleDetail');
  // Tabs leave the top bar for their own row when the bar is too narrow for them.
  const app = $('#app'), mid = $('#tbMid');
  app.classList.remove('tabs-below');
  if ($('.tb-tabs', mid) && (mid.scrollWidth > mid.clientWidth + 1 || title.scrollHeight > title.clientHeight + 2)) app.classList.add('tabs-below');
  const clipped = title.scrollHeight > title.clientHeight + 2 || title.clientWidth < 24;
  title.classList.toggle('is-expanded', clipped);
  detail.hidden = !clipped;
  if (clipped) detail.textContent = title.textContent;
}

function glyphFor(p) {
  if (p.kind === 'mac') return ic('laptop', 17);
  if (p.kind === 'cloud') return p.system === 'my-canvases' ? ic('canvas', 17) : ic('cloud', 17);
  if (p.kind === 'icloud') return ic('cloud', 17);
  return ic('tablet', 17);
}
export { glyphFor };

// One quiet mark beside a project: only when something needs attention.
function projectMark(p) {
  if (p.group === 'ipad') return '';
  const lines = railView(p), working = lines.filter(l => l.running).length, waiting = lines.filter(l => l.state === 'wait').length;
  if (waiting) return `<span class="rail-mark wait" title="Needs you"><span class="dot amber" aria-hidden="true"></span>${waiting}</span>`;
  if (working) return `<span class="rail-mark run" title="Working"><span class="calm-dot" aria-hidden="true"></span>${working}</span>`;
  return '';
}
function lineMark(ref, l) {
  if (l.state === 'wait') return '<span class="dot amber" aria-label="Needs you"></span>';
  if (l.running || l.state === 'run') return '<span class="calm-dot" aria-label="Working"></span>';
  if (!l.local && isUnread(ref, l)) return '<span class="dot violet" aria-label="Unread"></span>';
  return '';
}

export function guestAllowance() {
  const status = ui.guest;
  const left = status?.remaining;
  const total = status?.total ?? GUEST_FREE_LIMIT;
  const dailyLimit = status?.todayLimit ?? GUEST_DAILY_LIMIT;
  const today = Number.isFinite(status?.todayRemaining)
    ? Math.max(0, Number.isFinite(left) ? Math.min(left, status.todayRemaining) : status.todayRemaining)
    : null;
  const parts = [today == null ? '' : `${credits(today)} today`, Number.isFinite(left) ? `${credits(left)} left` : ''].filter(Boolean);
  return {
    label:parts.length ? `Free AI ${parts.join(' · ')}` : 'Free AI',
    balance:parts.join(' · '),
    limits:`${credits(dailyLimit)} free AI requests a day, ${credits(total)} total`,
    today,
    left,
    resetsAt:status?.resetsAt,
  };
}

function railRow({ hrefTo = '', act = '', label, icon = '', current = false, extra = '', data = '', mark = '', cls = '' }) {
  const inner = `${icon ? `<span class="rail-ic">${ic(icon, 18)}</span>` : ''}<span class="rail-name">${label}</span>${mark ? `<span class="rail-end">${mark}</span>` : ''}`;
  const row = hrefTo
    ? `<a class="rail-item${cls ? ` ${cls}` : ''}" href="${hrefTo}" aria-current="${current ? 'page' : 'false'}">${inner}</a>`
    : `<button class="rail-item${cls ? ` ${cls}` : ''}" data-act="${act}" ${data} aria-current="${current ? 'page' : 'false'}">${inner}</button>`;
  return extra ? `<div class="rail-row">${row}${extra}</div>` : row;
}

const locationIcon = p => p.kind === 'mac' ? 'laptop' : p.kind === 'cloud' ? 'cloud' : p.kind === 'icloud' ? 'cloud' : 'tablet';

// The lines a project shows under itself in the sidebar while it is open (as penecho.ai does).
function railLines(p) {
  const state = cachedProject(p.ref);
  const lines = state && !state.provisional ? state.lines : railView(p);
  return [...lines].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 8);
}

export function renderRail() {
  const rail = $('#rail');
  if (!rail) return;
  const r = ui.route, current = r.ref || '';
  const account = currentAccount();
  const projects = store.projects.filter(p => p.system !== 'my-canvases');
  const ipad = projects.filter(p => p.group === 'ipad'), cloud = projects.filter(p => p.group === 'cloud'), mac = projects.filter(p => p.group === 'mac');
  const freeCloud = account && !account.membership && !/plus|pro|max|starter/i.test(account.workspace?.planCode || '');
  const pinned = projects.filter(p => p.group !== 'ipad').flatMap(p => railView(p).filter(l => l.pinned).map(l => ({ ...l, ref:p.ref })));
  const several = [ipad, cloud, mac].filter(x => x.length).length > 1;
  const projRow = p => {
    const open = p.ref === current;
    const lines = open ? railLines(p) : [];
    return `${railRow({ hrefTo:href.project(p.ref), icon:locationIcon(p), label:esc(p.name), mark:projectMark(p), current:open && r.name === 'project', cls:open ? 'is-open' : '' })}
      ${lines.length ? `<div class="rail-tree">${lines.map(l => railRow({ hrefTo:href.line(p.ref, l.id), label:esc(l.title), mark:lineMark(p.ref, l), current:r.name === 'line' && r.slug === l.id, cls:'rail-line' })).join('')}</div>` : ''}`;
  };
  const group = (label, items, note = '', tail = '') => (items.length || tail)
    ? `<div class="rail-group">${several || note ? `<div class="rail-group-label"><span>${label}</span>${note ? `<span class="rail-group-note">${esc(note)}</span>` : ''}</div>` : ''}${items.map(projRow).join('')}${tail}</div>` : '';
  const allowance = guestAllowance();
  const who = account
    ? { initials:(account.name || 'P').split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase(), name:account.name || 'Your account',
      badge:account.membership?.name || (/plus|pro|max|starter/i.exec(account.workspace?.planCode || '') || [])[0] || `${credits(account.credits)} credits` }
    : { initials:'G', name:'Guest', badge:allowance.today == null ? 'Free AI' : `${credits(allowance.today)} free` };
  rail.innerHTML = `
    <div class="rail-brand">
      <a class="brand" href="${href.home()}" aria-label="PenEcho Home"><img src="penecho-mark.png" alt="" width="24" height="24"><span>PenEcho</span></a>
      <button class="tb-icon rail-collapse" data-act="rail" aria-label="Hide sidebar" title="Hide sidebar">${ic('sidebar', 20)}</button>
    </div>
    <div class="rail-scroll">
      <div class="rail-top">
        ${railRow({ hrefTo:href.home(), icon:'home', label:'Home', current:r.name === 'home' })}
        ${railRow({ hrefTo:href.page('canvases'), icon:'canvas', label:'Canvases', current:r.name === 'canvases',
          extra:`<button class="rail-plus" data-act="quick-canvas" aria-label="New Canvas" title="New Canvas">${ic('plus', 18)}</button>` })}
        ${railRow({ hrefTo:href.page('notes'), icon:'note', label:'Notes', current:r.name === 'notes' })}
        ${account ? railRow({ hrefTo:href.page('meetcue'), icon:'mic', label:'MeetCue', current:r.name === 'meetcue' || r.name === 'meeting' }) : ''}
      </div>
      ${pinned.length ? `<div class="rail-group"><div class="rail-group-label"><span>Pinned</span></div>${pinned.slice(0, 8).map(l => railRow({ hrefTo:href.line(l.ref, l.id), icon:'pin', label:esc(l.title), mark:lineMark(l.ref, l), current:r.name === 'line' && r.ref === l.ref && r.slug === l.id })).join('')}</div>` : ''}
      <div class="rail-head"><span class="rail-heading">Projects</span><button class="rail-plus rail-new-btn" data-act="new-project" aria-label="New project" title="New project">${ic('plus', 18)}</button></div>
      ${group('On this iPad', ipad, '', ipad.length ? '' : railRow({ act:'new-project', icon:'plus', label:'New project', cls:'is-quiet' }))}
      ${group('In Cloud', cloud, freeCloud ? `${cloud.filter(p => !p.system && !p.example).length}/3 free` : '', account ? '' : railRow({ act:'sign-in', icon:'cloud', label:'Sign in for Cloud', cls:'is-quiet' }))}
      ${group('On my Mac', mac)}
      ${store.cloudError ? `<p class="rail-error">${esc(store.cloudError)}</p>` : ''}
    </div>
    <div class="rail-foot">
      <a class="acct-pill" href="${href.page('plan')}" aria-current="${r.name === 'plan' ? 'page' : 'false'}" aria-label="${esc(`${who.name}, ${who.badge}`)}">
        <span class="avatar${account ? ' is-signed' : ''}">${esc(who.initials)}</span>
        <span class="acct-name">${esc(who.name)}</span><span class="acct-badge">${esc(who.badge)}</span>
      </a>
      <a class="tb-icon acct-gear" href="${href.page('settings')}" aria-label="Settings" title="Settings" aria-current="${r.name === 'settings' ? 'page' : 'false'}">${ic('gear', 19)}</a>
    </div>`;
}

// ---------- sheets: every PenEcho sheet starts below the top bar ----------
export function openSheet(html, { wide = false, onClose = null, label = '' } = {}) {
  const layer = $('#sheetLayer');
  closePopover();
  if (ui.drawer) setDrawer(false);
  if (layer.hidden) layer._returnFocus = document.activeElement;
  const previous = layer._onClose; layer._onClose = null;
  previous?.();
  layer.hidden = false;
  layer.innerHTML = `<div class="sheet-scrim" data-act="close-sheet"></div><div class="sheet-card${wide ? ' is-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div>`;
  layer._onClose = onClose;
  requestAnimationFrame(() => layer.classList.add('open'));
  const card = $('.sheet-card', layer);
  const field = !ui.compact && $('input:not([type=hidden]):not([type=radio]),textarea', card);
  $('#main').inert = true;
  $('#rail').inert = true;
  (field || $('.sheet-close', card) || card).focus({ preventScroll:true });
  field?.select?.();
  return card;
}
export function closeSheet() {
  const layer = $('#sheetLayer');
  if (!layer || layer.hidden) return;
  layer.classList.remove('open');
  layer.hidden = true;
  layer.innerHTML = '';
  $('#main').inert = ui.drawer;
  $('#rail').inert = ui.compact && !ui.drawer;
  const done = layer._onClose; layer._onClose = null;
  const target = layer._returnFocus; layer._returnFocus = null;
  if (target?.isConnected) target.focus({ preventScroll:true });
  done?.();
}
export function sheetHead(title, sub = '') {
  return `<div class="sh-head"><div class="sh-title"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div><button class="sheet-close" data-act="close-sheet" aria-label="Close">${ic('close', 18)}</button></div>`;
}

// A short question with a text field. Resolves the text, or null.
export function askText({ title, label = '', value = '', action = 'Save', placeholder = '' }) {
  return new Promise(resolve => {
    let done = false;
    const card = openSheet(`${sheetHead(title)}<form class="sh-form"><label class="field"><span>${esc(label)}</span><input name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" maxlength="80"></label>
      <div class="sh-actions"><button type="button" class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn primary" type="submit">${esc(action)}</button></div></form>`,
    { label:title, onClose:() => { if (!done) resolve(null); } });
    $('form', card).addEventListener('submit', e => { e.preventDefault(); done = true; const v = $('input', card).value.trim(); closeSheet(); resolve(v || null); });
  });
}
export function confirmSheet({ title, body = '', action = 'OK', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const card = openSheet(`${sheetHead(title)}<div class="sh-body">${body}</div><div class="sh-actions"><button type="button" class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(action)}</button></div>`,
      { label:title, onClose:() => { if (!done) resolve(false); } });
    $('[data-ok]', card).addEventListener('click', () => { done = true; closeSheet(); resolve(true); });
  });
}
// A list of choices in a sheet (More menus). items: [{ id, label, icon, danger, sep }]. Resolves the id, or null.
export function menuSheet(title, items, sub = '') {
  return new Promise(resolve => {
    let done = false;
    const card = openSheet(`${sheetHead(title, sub)}<div class="menu-list">${items.map(x => x.sep ? '<div class="menu-sep"></div>'
      : `<button class="menu-item${x.danger ? ' danger' : ''}" data-m="${esc(x.id)}">${x.icon ? ic(x.icon, 17) : ''}<span>${esc(x.label)}</span></button>`).join('')}</div>`,
    { label:title.replace(/<[^>]+>/g, ''), onClose:() => { if (!done) resolve(null); } });
    card.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; done = true; closeSheet(); resolve(b.dataset.m); });
  });
}

// ---------- popovers (search) ----------
export function closePopover({ restore = true } = {}) {
  if (!ui.popover) return;
  const target = ui.popover._returnFocus;
  const hadFocus = ui.popover.contains(document.activeElement);
  ui.popover.remove();
  ui.popover = null;
  if (restore && hadFocus && target?.isConnected) target.focus({ preventScroll:true });
}
export function popover(html, cls) {
  closePopover();
  const el = document.createElement('div');
  el.className = cls;
  el._returnFocus = document.activeElement === document.body ? $('.search-btn') : document.activeElement;
  el.innerHTML = html;
  $('#app').append(el);
  ui.popover = el;
  return el;
}

// ---------- routing ----------
let routing = 0;
export async function route() {
  const ticket = ++routing;
  ui.route = parseRoute();
  closePopover();
  closeSheet();
  if (ui.compact) setDrawer(false);
  if (ui.pageCleanup) { try { ui.pageCleanup(); } catch { /* Gone with the page. */ } ui.pageCleanup = null; }
  if (ui.route.ref) prefs.set('lastProject', ui.route.ref);
  renderRail();
  const main = $('#main');
  main.dataset.page = ui.route.name;
  try {
    const cleanup = await renderPage(ui.route, main, () => ticket === routing);
    if (ticket === routing && typeof cleanup === 'function') ui.pageCleanup = cleanup;
  } catch (error) {
    if (ticket !== routing) return;
    console.error(error);
    main.innerHTML = `<div class="content-scroll"><div class="content"><div class="empty-page"><b>${esc(error.code === 'gone' ? 'This is no longer here' : 'This page could not open')}</b><p>${esc(error.message)}</p><a class="btn" href="#/">Go to Dashboard</a></div></div></div>`;
    setTop({ title:'PenEcho' });
  }
}

export async function refreshAll({ quiet = false } = {}) {
  try {
    await Promise.all([loadProjects({ force:true }), refreshAccount().catch(() => null)]);
    if (!(await signedIn())) ui.guest = await guestStatus();
  } catch (error) { if (!quiet) toast(error.message); }
  renderRail();
}

// ---------- compact layout (portrait Split View, Slide Over: ≤720 px): the rail is a drawer ----------
export function setDrawer(open, { projects = false } = {}) {
  const rail = $('#rail'), toggle = $('.drawer-toggle');
  const wasOpen = ui.drawer;
  const hadFocus = rail.contains(document.activeElement);
  const sheetOpen = !$('#sheetLayer').hidden;
  ui.drawer = open;
  $('#app').classList.toggle('drawer-open', open);
  rail.inert = sheetOpen || (ui.compact && !open);
  $('#main').inert = sheetOpen || open;
  toggle.setAttribute('aria-expanded', String(open));
  if (open && (!wasOpen || projects)) {
    const dest = projects ? $('.rail-new-btn', rail) : $('[aria-current=page]', rail) || $('a,button', rail);
    dest?.focus();
  } else if (!open && ui.compact && wasOpen && hadFocus) toggle.focus();
}
function measure() {
  const compact = window.innerWidth <= COMPACT;
  ui.compact = compact;
  const app = $('#app');
  app.classList.toggle('is-compact', compact);
  app.classList.toggle('is-phone', window.innerWidth <= 480);
  app.classList.toggle('rail-hidden', !compact && Boolean(prefs.get('railHidden', false)));
  setDrawer(compact && ui.drawer);
  fitTitle();
}

// ---------- one listener for every button ----------
const ACT = {
  back:() => history.back(),
  forward:() => history.forward(),
  rail:() => {
    if (!ui.compact) {   // wide: hide or show the sidebar, remembered
      const hidden = !$('#app').classList.contains('rail-hidden');
      prefs.set('railHidden', hidden);
      $('#app').classList.toggle('rail-hidden', hidden);
      fitTitle();
      if (!hidden) $('.rail-collapse')?.focus();
      return;
    }
    if (!ui.drawer) { closeSheet(); closePopover(); }
    setDrawer(!ui.drawer);
  },
  'close-drawer':() => setDrawer(false),
  'close-sheet':() => closeSheet(),
  'new-project':() => newProjectSheet(),
  'quick-canvas':el => quickNewCanvas(el.dataset.ref || ''),
  'sign-in':() => signInSheet(),
  search:() => { closeSheet(); if (ui.drawer) setDrawer(false); openSearch(); },
};

document.addEventListener('click', event => {
  const el = event.target.closest('[data-act]');
  if (el && ACT[el.dataset.act]) {
    event.preventDefault();
    Promise.resolve(ACT[el.dataset.act](el, event)).catch(error => { console.error(error); toast(error.message || 'That did not work.'); });
    return;
  }
  if (ui.compact && ui.drawer && event.target.closest('.rail a[href]')) setDrawer(false);
  if (ui.popover && !event.target.closest('.search-pop,[data-act=search]')) closePopover({ restore:false });
});
document.addEventListener('keydown', event => {
  const cmd = event.metaKey || event.ctrlKey;
  const layer = $('#sheetLayer');
  if (event.key === 'Tab' && layer && !layer.hidden) {
    const card = $('.sheet-card', layer);
    const controls = $$('a[href],button,input,select,textarea,[tabindex="0"]', card)
      .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    const active = document.activeElement;
    if (!controls.includes(active) || active === (event.shiftKey ? first : last)) {
      event.preventDefault();
      ((event.shiftKey ? last : first) || card).focus();
    }
    return;
  }
  if (event.key === 'Escape') { if (!$('#sheetLayer').hidden) closeSheet(); else if (ui.drawer) setDrawer(false); else closePopover(); return; }
  if (cmd && event.key === '[') { event.preventDefault(); history.back(); }
  else if (cmd && event.key === ']') { event.preventDefault(); history.forward(); }
  else if (cmd && event.key.toLowerCase() === 'f') { event.preventDefault(); ACT.search(); }
  else if (cmd && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    const box = $('#askInput');
    if (box) box.focus(); else ACT['quick-canvas']({ dataset:{ ref:ui.route.ref || '' } });
  }
});

// ---------- start ----------
async function start() {
  globalThis.Capacitor?.Plugins?.StatusBar?.show?.().catch?.(() => {});
  Object.assign(ACT, pageActs, homeActs, lineActs, accountActs);
  $('#app').innerHTML = frameHTML();
  measure();
  window.addEventListener('resize', measure);
  window.addEventListener('hashchange', route);
  onAccount(() => renderRail());
  await fs.refreshAvailability();
  await Promise.allSettled([loadProjects(), refreshAccount()]);
  // First launch with nothing anywhere: a starter project, so nothing waits on an account.
  try { if (await ensureStarterProject()) await loadProjects({ force:true }); } catch { /* Made next time. */ }
  renderRail();
  await route();
  refreshAll({ quiet:true }).then(() => {
    if (['home', 'canvases', 'settings'].includes(ui.route.name) && !ui.drawer && !ui.popover && $('#sheetLayer').hidden) route();
  });
  // Back from the background: read again, gently.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll({ quiet:true }); });
  window.addEventListener('online', () => refreshAll({ quiet:true }));
  if (isNative) wireNative();
}

// The keyboard covers the bottom of the page; the composer and sheets move up by its height (the web view itself never
// resizes, so a keyboard shown in a system sheet cannot leave the app shrunk).
function wireKeyboard() {
  const kb = globalThis.Capacitor?.Plugins?.Keyboard;
  if (!kb?.addListener) return;
  const set = h => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(h || 0))}px`);
  kb.addListener('keyboardWillShow', info => set(info?.keyboardHeight));
  kb.addListener('keyboardWillHide', () => set(0));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.activeElement?.matches?.('input,textarea,[contenteditable]')) set(0); });
}

function wireNative() {
  wireKeyboard();
  onNative('pushOpened', ({ data } = {}) => {
    if (data?.project && data?.line) go(href.line(`cloud:${data.project}`, data.line));
  });
  onNative('openUrl', ({ url } = {}) => {
    const m = /^ai\.penecho\.mobile:\/\/open\/(.+)$/.exec(url || '');
    if (m) go(`#/${m[1]}`);
  });
  onNative('shareInbox', () => takeShareInbox());
  takeShareInbox();
  onNative('pencil', ({ kind } = {}) => { if (kind === 'doubleTap') $('#askInput')?.focus(); });
  native.pushPermission().catch(() => {});
}

start();
