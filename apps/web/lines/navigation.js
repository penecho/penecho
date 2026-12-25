// A project opens where you left it. Only routes and the line-sidebar choice outlive this page.
const PROJECTS_HIDDEN_KEY = 'penecho-lines-projects-hidden';
let lineProjectsHidden = false, navigationTransition = 0;
const projectPositions = new Map();
try { lineProjectsHidden = !EMBED?.rail && localStorage.getItem(PROJECTS_HIDDEN_KEY) === '1'; } catch { /* Keep this visit's choice. */ }
function projectRoute(route) {
  if (!route || typeof route.view !== 'string' || !Object.hasOwn(VIEWS, route.view)) return { view:'home' };
  const r = { view:route.view };
  for (const key of r.view === 'bots' ? ['botId'] : r.view === 'line' ? ['line', 'step'] : r.view === 'doc' || r.view === 'markup' || r.view === 'docs' ? ['doc'] : r.view === 'find' ? ['q'] : r.view === 'ui-designs' || r.view === 'slides' ? ['template'] : []) {
    if (typeof route[key] === 'string') r[key] = route[key];
  }
  return r;
}
const lastProjectRoute = id => {
  const r = projectRoute(S.routes?.[id]);
  if (r.view === 'line' && typeof savedId === 'function') {
    if (r.line) r.line = savedId(r.line);
    if (r.step) r.step = savedId(r.step);
  }
  return r;
};
// A Line can be visited from Home, Orchestrator, or a parent Orchestrator Line. Its return belongs to this history entry.
function lineOrchestratorOrigin(projectId, line) {
  if (typeof HOSTED !== 'undefined' && HOSTED) return null;
  // Back from a Line opened on that page (an older history entry) lands on Home when the page is hidden (hosted.js ORCH_PAGE).
  if (typeof orchPageHidden === 'function' && orchPageHidden()) return null;
  const origin = history.state?.orchestratorOrigin;
  return origin && origin.project === projectId && origin.line === line ? origin : null;
}
function lineParentOrigin(projectId, line) {
  const origin = history.state?.lineOrigin;
  return origin && origin.project === projectId && origin.line === line && origin.fromLine ? origin : null;
}
function lineHomeLinesOrigin(projectId, line) {
  const origin = history.state?.homeLinesOrigin;
  return origin && origin.project === projectId && origin.line === line ? origin : null;
}
function currentHomeLinesOrigin(projectId, line) {
  if (!projectId || !line) return null;
  if (S.homeLinesOrigin?.project === projectId && S.homeLinesOrigin?.line === line) return S.homeLinesOrigin;
  return lineHomeLinesOrigin(projectId, line);
}
function copyLineFilter(filter, line) {
  return filter?.line === line ? { ...filter, known:new Set(filter.known || []), kept:new Set(filter.kept || []) } : null;
}
function projectLineFilter(id, route) {
  const saved = projectPositions.get(id);
  return route.view === 'line' && saved?.route.line === route.line ? copyLineFilter(saved.lineFilter, route.line) : null;
}
function rememberProjectRoute() {
  if (!S.cur || S.newPage || S.quickStart || S.shelfPage || EMBED) return;
  (S.routes ||= Object.create(null))[S.cur] = projectRoute(S.route);
  rememberTabs();
}
function captureProjectPosition() {
  if (!S.cur || S.newPage || S.quickStart || S.shelfPage || S.route.view !== 'line' || !$('#linePage')) return;
  if (typeof captureMountedLineScroll === 'function') captureMountedLineScroll({ includeAnchor:true, flush:true });
  const mainEl = $('#lpScroll'), panelEl = $('#lppScroll');
  const mainAtBottom = Boolean(typeof isLineScrollHeld === 'function' && !isLineRestoringScroll(mainEl) && isLineScrollHeld(mainEl))
    || Boolean(mainEl && (mainEl.scrollHeight <= mainEl.clientHeight + 2 || mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight <= 48));
  const panelTab = panelEl?.getAttribute('data-htab') || 'result';
  const panelAtBottom = panelTab === 'steps' && (
    Boolean(typeof isPanelBottomHeld === 'function' && isPanelBottomHeld(panelEl))
    || Boolean(panelEl && panelEl.scrollHeight > panelEl.clientHeight + 2 && panelEl.scrollHeight - panelEl.scrollTop - panelEl.clientHeight <= 48)
  );
  projectPositions.set(S.cur, { route:projectRoute(S.route), panelShut:S.panelShut === S.route.line, lineFilter:copyLineFilter(S.lineFilter, S.route.line),
    main:mainEl?.scrollTop || 0, mainAtBottom, list:$('#lpList')?.scrollTop || 0, panel:panelEl?.scrollTop || 0, panelAtBottom, savedAt:Date.now() });
}
function projectPosition(id, route) {
  const saved = projectPositions.get(id);
  return saved && route.view === 'line' && saved.route.line === route.line && saved.route.step === route.step ? saved : null;
}
function restoreProjectPosition(saved) {
  if (!saved || !projectPosition(S.cur, S.route)) return;
  if (saved.savedAt && typeof isScrollMemoryFresh === 'function' && !isScrollMemoryFresh(saved)) return;
  const mainEl = $('#lpScroll'), panelEl = $('#lppScroll');
  if (mainEl) {
    if (typeof restoreLineScrollPosition === 'function') {
      if (!isLineScrollHeld(mainEl)) restoreLineScrollPosition(mainEl, { top:saved.main || 0, atBottom:Boolean(saved.mainAtBottom) });
    } else {
      if (typeof stopLineBottom === 'function') stopLineBottom();
      mainEl.scrollTop = saved.main;
    }
  }
  if (panelEl) {
    if (typeof restorePanelScrollPosition === 'function') {
      if (!isPanelScrollHeld(panelEl)) restorePanelScrollPosition(panelEl, { top:saved.panel || 0, atBottom:Boolean(saved.panelAtBottom) });
    } else {
      panelEl.scrollTop = saved.panel;
    }
  }
  spyLine();
  const list = $('#lpList'); if (list && !saved.mainAtBottom) list.scrollTop = saved.list;
}
const DOC_RETURN_LABELS = {
  files:'Canvases & files', canvases:'Canvases & files', stats:'Statistics', orchestrator:'Orchestrator',
  topics:'Topics', docs:'Docs', memory:'Docs', vault:'Vault', find:'Ask AI', archive:'Archive', deleted:'Deleted',
  settings:'Project settings', newline:'New task', 'ui-designs':'UI Designs', slides:'Slides',
};
let docRouteProject = null;
function setDocRouteProject(id) { docRouteProject = id; }
const docBackTrail = (id = S.cur) => (id ? ((S.docTrails ||= Object.create(null))[id] ||= []) : []);
function docOriginEntry(toDoc, fromKey) {
  if (!S.cur || S.newPage || S.quickStart || S.shelfPage || (docRouteProject && docRouteProject !== S.cur)) return null;
  const route = projectRoute(S.route);
  if (route.view === 'markup' || (route.view === 'doc' && route.doc === toDoc)) return null;
  const entry = { toDoc, route, fromKey, viewTop:$('#view')?.scrollTop || 0 };
  if (route.view === 'line') {
    entry.orchestratorOrigin = lineOrchestratorOrigin(S.cur, route.line);
    entry.lineOrigin = lineParentOrigin(S.cur, route.line);
    entry.homeLinesOrigin = currentHomeLinesOrigin(S.cur, route.line);
    entry.panelShut = S.panelShut === route.line;
    entry.lineFilter = copyLineFilter(S.lineFilter, route.line);
    entry.main = $('#lpScroll')?.scrollTop || 0;
    entry.list = $('#lpList')?.scrollTop || 0;
    entry.panel = $('#lppScroll')?.scrollTop || 0;
  }
  return entry;
}
// Remember where each document was opened from so top-left return goes back there rather than Home.
function recordDocNavigation(nextRoute, { from, back = false, docBack = null, keepDocTrail = false } = {}) {
  if (keepDocTrail || docBack) return;
  const trail = docBackTrail(), prevView = S.route?.view;
  if (nextRoute.view === 'doc') {
    if (prevView === 'markup' || back) return;
    const fromKey = from?.dataset?.step || from?.dataset?.line || from?.dataset?.card || from?.dataset?.path || from?.dataset?.doc;
    const entry = docOriginEntry(nextRoute.doc, fromKey);
    if (!entry) return;
    if (prevView !== 'doc') trail.length = 0;
    trail.push(entry);
    return;
  }
  if (nextRoute.view !== 'markup') trail.length = 0;
}
function syncDocTrailOnHash(cur, route) {
  const trail = docBackTrail(cur);
  if (!trail.length || (route.view !== 'doc' && route.view !== 'markup')) return;
  while (trail.length && trail[trail.length - 1].toDoc !== route.doc) trail.pop();
}
function docBackTarget(p, docPath) {
  const trail = docBackTrail(p.id);
  while (trail.length) {
    const entry = trail[trail.length - 1], rt = entry.route;
    if (entry.toDoc !== docPath) { trail.pop(); continue; }
    if (rt.view === 'line') {
      const l = typeof lineById === 'function' && lineById(p, rt.line);
      if (l) return { entry, label:l.title || p.name };
    } else if (rt.view === 'doc') {
      if (typeof fileEntry === 'function' && (fileEntry(p, rt.doc) || (typeof listsFiles === 'function' && !listsFiles(p)))) {
        const d = typeof docById === 'function' && docById(rt.doc, p);
        return { entry, label:d?.title || rt.doc.split('/').pop() || rt.doc };
      }
    } else if (rt.view === 'home') {
      return { entry, label:p.name };
    } else if (rt.view === 'docs') {
      return { entry, label:DOC_RETURN_LABELS.docs };
    } else if (rt.view === 'topics' && p.projectTopics === false) {
      trail.pop(); continue;
    } else if (typeof VIEWS === 'object' && Object.hasOwn(VIEWS, rt.view)) {
      const label = rt.view === 'find' && typeof HOSTED !== 'undefined' && HOSTED ? 'Search' : DOC_RETURN_LABELS[rt.view] || p.name;
      return { entry, label };
    }
    trail.pop();
  }
  return null;
}
function restoreDocOriginState(entry) {
  if (!entry || entry.route.view !== 'line') return;
  S.panelShut = entry.panelShut ? entry.route.line : null;
  S.lineFilter = copyLineFilter(entry.lineFilter, entry.route.line);
}
function restoreDocOriginScroll(entry) {
  if (!entry) return;
  if (entry.route.view === 'line') {
    const mainEl = $('#lpScroll'), panelEl = $('#lppScroll');
    if (mainEl) {
      if (typeof restoreLineScrollPosition === 'function') restoreLineScrollPosition(mainEl, { top:entry.main || 0, atBottom:false });
      else { if (typeof stopLineBottom === 'function') stopLineBottom(); mainEl.scrollTop = entry.main || 0; }
    }
    if (panelEl) {
      if (typeof restorePanelScrollPosition === 'function') restorePanelScrollPosition(panelEl, { top:entry.panel || 0, atBottom:false });
      else panelEl.scrollTop = entry.panel || 0;
    }
    if (typeof spyLine === 'function') spyLine();
    const list = $('#lpList'); if (list) list.scrollTop = entry.list || 0;
  } else if (entry.route.view !== 'home') {
    const view = $('#view'); if (view) view.scrollTop = entry.viewTop || 0;
  }
}
// Projects hide from the top of their own sidebar on every page, and come back from the left edge, where the sidebar was: atop the line, or at the start of the bar above.
const projectsToggleHTML = (hide = false) => {
  const label = hide ? 'Hide projects' : 'Show projects';
  return `<button type="button" class="icon-btn ${hide ? 'rail-hide' : 'projects-show'}" data-act="toggle-projects" aria-controls="rail" aria-expanded="${hide}" aria-label="${label}" title="${label}">${ic('panel', 18)}${(hide ? ic('x', 20) : ic('menu', 20)).replace('class="ic"', 'class="ic ic-phone"')}</button>`;
};
function refreshProjectsVisibility() {
  document.body.classList.toggle('projects-hidden', lineProjectsHidden);
  window.PenEchoCanvasShell?.syncChrome?.();
}
// On a phone the projects are a drawer over the page: it opens and closes for this visit only, and any move to another page closes it.
const PHONE_RAIL = typeof matchMedia === 'function' ? matchMedia('(max-width: 600px)') : null;
function setRailDrawer(open) {
  const on = Boolean(open && PHONE_RAIL?.matches);
  if (document.body.classList.contains('rail-drawer') === on) return;
  document.body.classList.toggle('rail-drawer', on);
  for (const b of document.querySelectorAll('[data-act="toggle-projects"]')) b.setAttribute('aria-expanded', String(on || b.classList.contains('rail-hide')));
}
const RAIL_DRAWER_GOES = new Set(['switch-project', 'open-line', 'open-my-canvases', 'my-new-canvas', 'open-quick-start', 'open-schedules', 'new-schedule', 'open-challengers', 'open-skills', 'open-ui-designs', 'open-slides', 'open-workflows', 'open-playbooks', 'open-personal', 'quick-new-line', 'new-project', 'rail-new-line', 'open-cloud-project', 'open-meetcue', 'open-settings']);
if (PHONE_RAIL && typeof addEventListener === 'function') {
  addEventListener('hashchange', () => setRailDrawer(false));
  addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('rail-drawer')) setRailDrawer(false); });
  // The dimmed page beside the drawer closes it, and takes no click of its own.
  addEventListener('click', event => {
    if (!document.body.classList.contains('rail-drawer')) return;
    if (event.target === document.body) { event.preventDefault(); event.stopPropagation(); setRailDrawer(false); return; }
    // A project, line or page picked in the drawer opens beneath it; folds, pins and menus keep it open.
    const pick = event.target.closest?.('#rail [data-act]');
    if (pick && RAIL_DRAWER_GOES.has(pick.dataset.act)) setTimeout(() => setRailDrawer(false), 0);
  }, true);
  PHONE_RAIL.addEventListener?.('change', () => { if (!PHONE_RAIL.matches) setRailDrawer(false); });
}
ACT['toggle-projects'] = () => {
  // Beside a Canvas the rail is all this page shows: the Canvas page hides it, and brings it back.
  if (EMBED?.rail) { embedTell({ hide:true }); return; }
  if (PHONE_RAIL?.matches) { setRailDrawer(!document.body.classList.contains('rail-drawer')); return; }
  lineProjectsHidden = !lineProjectsHidden;
  try { localStorage.setItem(PROJECTS_HIDDEN_KEY, lineProjectsHidden ? '1' : '0'); } catch { /* Keep this visit's choice. */ }
  refreshProjectsVisibility();
};
