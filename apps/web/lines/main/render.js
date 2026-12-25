// Painting the page that is open.
function syncHash(replace, restoredOrigin, restoredLineOrigin, restoredHomeLinesOrigin) {
  if (S.newPage || S.quickStart || S.shelfPage || S.underSettings || S.bootingFirstCanvas || (typeof window !== 'undefined' && window.PenEchoCanvasShell?.active)) return;
  rememberProjectRoute();
  const h = '#' + routeToHash(S.route);
  if (location.hash === h || h === '#') return;
  let origin = null, parentOrigin = null, homeLinesOrigin = null;
  if (S.route.view === 'line') {
    const hosted = Boolean(HOSTED && !HOSTED.onComputer);
    origin = !hosted && !(typeof orchPageHidden === 'function' && orchPageHidden()) && location.hash === '#' + routeToHash({ view:'orchestrator' })
      ? { project:S.cur, line:S.route.line, top:$('#view').scrollTop }
      : (!hosted && restoredOrigin) || lineOrchestratorOrigin(S.cur, S.route.line);
    parentOrigin = restoredLineOrigin || (typeof lineParentOrigin === 'function' ? lineParentOrigin(S.cur, S.route.line) : null);
    homeLinesOrigin = restoredHomeLinesOrigin || (typeof currentHomeLinesOrigin === 'function' ? currentHomeLinesOrigin(S.cur, S.route.line) : null);
  }
  S.hashWrite = h;
  if (!replace) location.hash = h;
  const state = origin || parentOrigin || homeLinesOrigin
    ? { ...(origin ? { orchestratorOrigin:origin } : {}), ...(parentOrigin ? { lineOrigin:parentOrigin } : {}), ...(homeLinesOrigin ? { homeLinesOrigin } : {}) }
    : null;
  if (replace || state) history.replaceState(state, '', h);
  hostedAddress();   // Hosted: the dashboard around the page keeps its address in step (hosted.js)
}
// The home keeps its place, so coming back from a line lands where you left it.
const homeTop = {};
let outsideShown = {};
// What #view holds now: a project's page or New project, or '' for anything else. Settings opens over it and leaves it be.
let viewShows = '';
function resetViewCache() { viewShows = ''; }
const viewKey = () => (S.newPage ? 'new' : S.quickStart ? `start:${typeof QS === 'object' ? QS.projectId || '' : ''}` : `${S.cur || ''}#${routeToHash(S.route)}`);
function render({ reloadLine = false } = {}) {
  if (embedRailOnly()) return;
  if (settingsUp()) {
    // Opened by its address alone, the page beneath is drawn first, without taking the address.
    if (viewShows !== viewKey()) {
      const page = S.shelfPage;
      S.shelfPage = false; S.underSettings = true;
      try { renderPage(); } finally { S.shelfPage = page; S.underSettings = false; }
      viewShows = viewKey();
    }
    renderSettingsModal();
    renderRail();
    if (typeof linesTranslatePage === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslatePage();
    return;
  }
  // Closing Settings uncovers the page as it was, brought up to date rather than drawn again.
  const covered = Boolean(document.getElementById('sysModal'));
  dropSettingsModal();
  if (covered && viewShows && viewShows === viewKey() && !S.shelfPage) { refreshAfterChange(); syncHash(true); if (typeof linesTranslatePage === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslatePage(); return; }
  renderPage({ reloadLine });
  viewShows = S.shelfPage ? '' : viewKey();
  if (typeof linesIsZh === 'function' && linesIsZh()) {
    if (covered && typeof linesTranslatePage === 'function') linesTranslatePage();
    else if (typeof linesTranslateTree === 'function') {
      linesTranslateTree($('#view'));
      const tray = $('#planTray');
      if (tray && !tray.hidden) linesTranslateTree(tray);
      if (typeof linesTranslateTitle === 'function') document.title = linesTranslateTitle(document.title);
    }
  }
}
function renderPage({ reloadLine = false } = {}) {
  window.CodeMapUI?.unmount();
  const p = project(), view = $('#view');
  if (Pano.sheet?.isConnected) homeTop[Pano.owner] = view.scrollTop;
  if (typeof captureMountedLineScroll === 'function') captureMountedLineScroll({ includeAnchor:true, flush:true });
  if (typeof saveComposerCarets === 'function') saveComposerCarets(view);
  // New pages with a server still running the old code would only show errors.
  if (S.needsRestart) { refreshChrome(); view.innerHTML = '<div class="page"><p class="empty-line">Restart PenEcho to finish this update, then reload this page.</p></div>'; return; }
  if (typeof cloudPageRender === 'function' && cloudPageRender(view)) return;   // Cloud: a project that is only in PenEcho Cloud (cloud.js)
  // MeetCue's pages draw themselves (meetcue.js).
  if (typeof renderMeetcue === 'function' && renderMeetcue(view)) return;
  if (S.shelfPage) { S.shelfPage = false; S.hashWrite = ''; }   // no such page any more: the page beneath
  outsideShown = {};
  if (S.newPage) {
    document.body.classList.remove('is-full', 'on-line');
    unmountLine(); SHEET?.destroy(); SHEET = null;
    refreshChrome();
    document.title = 'New project · PenEcho';
    // What you type into this form is yours, so a redraw for something else leaves it be.
    if (!view.querySelector('.np-page')) {
      view.innerHTML = newProjectHTML();
      view.scrollTop = 0;
      mountNewProject();
    }
    return;
  }
  if (typeof renderQuickStart === 'function' && renderQuickStart(view)) return;
  if (S.loadingProject && S.loadingProject === S.cur) {
    document.body.classList.remove('is-full', 'on-line');
    unmountLine(); SHEET?.destroy(); SHEET = null;
    S.outline = '';
    refreshChrome();
    document.title = `${summaryOf(S.cur)?.name || 'Projects'} · PenEcho`;
    view.innerHTML = outlineHTML({ lines:[], landed:[], backlog:[] }, S.route);
    view.scrollTop = 0;
    return;
  }
  if (!p) {
    document.body.classList.remove('is-full', 'on-line');
    unmountLine(); SHEET?.destroy(); SHEET = null;
    refreshChrome();
    document.title = 'Projects · PenEcho';
    view.innerHTML = welcomeHTML();
    mountWelcome();
    return;
  }
  const r = S.route;
  // An old link never strands you: fall back to the nearest thing that still exists.
  if ((r.view === 'doc' || r.view === 'markup') && !fileEntry(p, r.doc) && listsFiles(p)) S.route = { view:'home' };
  if (r.view === 'topics' && p.projectTopics === false) S.route = { view:'home' };
  if (r.view === 'slides' && HOSTED) S.route = { view:'home' };
  if (r.view === 'stats' && ((typeof statsAvailable === 'function' && !statsAvailable(p)) || HOSTED)) {
    S.route = { view:p.myCanvases && !allLines(p).length ? 'canvases' : 'home' };
  }
  let resolvingLine = false;
  if (r.view === 'line') {
    const settledLine = r.line && typeof savedId === 'function' ? savedId(r.line) : r.line;
    const settledStep = r.step && typeof savedId === 'function' ? savedId(r.step) : r.step;
    if (settledLine !== r.line || settledStep !== r.step) {
      S.route = { view:'line', line:settledLine, ...(settledStep ? { step:settledStep } : {}) };
    }
    const lineId = S.route.line;
    const l = lineById(p, lineId);
    if (!l) {
      if (typeof canResolveMissingLine === 'function' && canResolveMissingLine(p, lineId) && typeof resolveMissingLine === 'function') {
        resolvingLine = true;
      } else {
        S.route = { view:'home' }; S.lineFilter = null; projectPositions.delete(S.cur);
      }
    }
    else if (S.route.step && !l.light && !stationById(l, S.route.step)) S.route = { view:'line', line:lineId };
  }
  // Memory is Docs with MEMORY.md open. Docs always has a file chosen.
  if (S.route.view === 'memory') S.route = { view:'docs', doc:'MEMORY.md' };
  if (S.route.view === 'docs' && !S.route.doc) S.route = { view:'docs', doc:'MEMORY.md' };
  if (S.route.view !== 'line') unmountLine();
  if (S.route.view !== 'line' && S.route.view !== 'orchestrator' && typeof unmountPageBrowser === 'function') unmountPageBrowser();
  if (!VIEWS[S.route.view] || (S.route.view === 'code-map' && !window.CodeMapUI?.isEligible(p))) S.route = { view:'home' };
  // Beside a Canvas there is the line, or the start of one.
  if (!embedKeeps(S.route)) S.route = { view:'newline' };
  // What this page shows that is not read yet is on its way: its outline stands until it is here.
  const needs = routeNeeds(S.route);
  const missing = resolvingLine ? null : lacks(p, needs);
  const ready = missing && renderableRoute(p, S.route);
  const key = viewKey();
  S.outline = resolvingLine || (missing && !ready) ? key : '';
  if (resolvingLine && !S.switchRoute) {
    const wantId = S.route.line;
    void resolveMissingLine(p, wantId).then(() => {
      if (S.cur !== p.id || S.route.view !== 'line' || S.shelfPage) return;
      const nowId = typeof savedId === 'function' ? savedId(wantId) : wantId;
      if (S.route.line !== wantId && S.route.line !== nowId) return;
      if (S.outline === key) render({ reloadLine });
    }, () => {
      if (S.cur === p.id && S.route.view === 'line' && S.route.line === wantId && S.outline === key && !S.shelfPage) render({ reloadLine });
    });
  } else if (missing && !S.switchRoute) void readNeeds(p, needs).then(loaded => {
    if (!loaded || key !== viewKey() || S.shelfPage) return;
    if (S.outline === key) render({ reloadLine });
    else if (ready) refreshAfterChange();
  }, () => { /* The next look asks again. */ });
  embedShown(p, S.route);
  // My Canvases opens on its Canvases until one of them has become a line.
  if (p.myCanvases && S.route.view === 'home' && !allLines(p).length) S.route = { view:'canvases' };
  syncHash(true);
  document.body.classList.toggle('on-line', S.route.view === 'line' || (S.route.view === 'newline' && Boolean(EMBED)));
  hideStopCard();
  const full = FULLSCREEN.has(S.route.view);
  document.body.classList.toggle('is-full', full);
  S.shapeShown = S.route.view === 'home' ? homeShape(p) : null;
  if (!full) { SHEET?.destroy(); SHEET = null; }
  refreshChrome();
  document.title = S.route.view === 'bots' && typeof BotsPage !== 'undefined' ? BotsPage.title() + ' · PenEcho' : S.route.view === 'schedules' ? 'Routines · PenEcho' : S.route.view === 'challengers' ? 'Challengers · PenEcho' : S.route.view === 'skills' ? 'Skills · PenEcho' : S.route.view === 'ui-designs' ? 'UI Designs · PenEcho' : S.route.view === 'slides' ? 'Slides · PenEcho' : (S.route.view === 'workflows' || S.route.view === 'playbooks') ? 'Workflows · PenEcho' : S.route.view === 'personal' ? 'Personal agent · PenEcho' : `${p.name} · PenEcho`;
  if (S.outline) { unmountLine(); view.innerHTML = outlineHTML(p, S.route); view.scrollTop = 0; return; }
  const forcedOrchGoal = Boolean(S.focusOrchGoal && S.route.view === 'orchestrator' && !S.underSettings);
  const focusOrchGoal = forcedOrchGoal || (S.route.view === 'orchestrator' && !S.underSettings &&
    (viewShows !== viewKey() || !$('#orchGoal', view) || document.activeElement?.id === 'orchGoal'));
  if (forcedOrchGoal) S.focusOrchGoal = false;
  if (S.route.view === 'line') { if (typeof clearMissedFiles === 'function') clearMissedFiles(p.id); else missedFiles.delete(p.id); }
  view.innerHTML = VIEWS[S.route.view](p, S.route);
  if (S.route.view === 'code-map') void window.CodeMapUI?.mount(p, S.route);
  if (S.route.view === 'task-map') window.CodeMapImpact?.mountTaskMap?.(p, S.route);
  // Home restores its position after the lanes are mounted. Avoid laying it out twice.
  if (S.route.view !== 'home') view.scrollTop = 0;
  afterRender(p, S.route, { reloadLine });
  if (S.route.view === 'line') readLineFiles(p, S.route.line);
  if (focusOrchGoal) {
    const scroll = $('#orchScroll', view); if (scroll) scroll.scrollTop = 0;
    const goal = $('#orchGoal', view);
    if (typeof focusComposerInput === 'function') focusComposerInput(goal, { preventScroll:true });
    else goal?.focus({ preventScroll:true });
  }
  if (S.route.view === 'home') view.scrollTop = homeTop[p.id] || 0;
}
// An open line shows its own files; when its words link to another relative file of the folder, resolve only those paths via /files/lookup instead of pulling parts=files.
let filesSoon = 0;
function readLineFiles(p, id) {
  clearTimeout(filesSoon);
  if (S.noViews) return;
  const here = () => S.cur === p.id && S.route.view === 'line' && S.route.line === id && !S.newPage && !S.shelfPage;
  const show = changed => { if (changed && here()) { if (typeof clearMissedFiles === 'function') clearMissedFiles(p.id); else missedFiles.delete(p.id); refreshAfterChange(); } };
  const arm = () => {
    const cur = project();
    if (!here() || !cur || !cur.partial || listsFiles(cur)) return;
    filesSoon = setTimeout(() => {
      const now = project();
      if (here() && !document.hidden && now && !listsFiles(now) && (now.everyLine || now.openLines?.includes(id)) && missedFiles.has(now.id) && typeof lookupMissedFiles === 'function') {
        lookupMissedFiles(now).then(show, () => { /* Opened again, it is asked again. */ });
      }
    }, 1500);
  };
  if (p.partial && !p.everyLine && !p.openLines.includes(id)) {
    readLines(p, [id]).then(changed => { show(changed); arm(); }, () => { /* The next look asks again. */ });
  } else if (!(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi && !p.provisional && typeof openLineFast === 'function' && !(typeof isSaving === 'function' && isSaving(id))) {
    const fast = Boolean(typeof lineById === 'function' && lineById(p, id)?.workflowChoosing);
    openLineFast(p, id, fast ? { fast:true } : undefined).then(changed => { show(changed); arm(); }, error => {
      if ((error?.status === 404 && error?.code !== 'NOT_FOUND') || error?.status === 405 || error?.status === 400) S.noLineOpenApi = true;
      arm();
    });
  } else {
    arm();
  }
}
// A page still being read: its line's name, and plain shapes with nothing to press.
function outlineHTML(p, r) {
  let l = r.view === 'line' ? lineById(p, r.line) : null;
  if (!l && r.view === 'line' && r.line && typeof summaryOf === 'function') {
    const sum = summaryOf(p?.id || S.cur);
    l = [...(sum?.lines || []), ...(sum?.backlog || [])].find(x => x?.id === r.line) || null;
  }
  return `<div class="page sk-page is-outline" aria-busy="true">${l ? `<h1 class="sk-title">${esc(l.title)}</h1>` : ''}<div class="sk-sheet" aria-hidden="true">${Array.from({ length:6 }, (_, i) => `<div class="sk-row"><i></i><b${i % 2 ? ' class="is-mid"' : ''}></b><span></span></div>`).join('')}</div></div>`;
}
function afterRender(p, r, { reloadLine = false } = {}) {
  if (typeof BotsPage !== 'undefined') BotsPage.mount();
  wireComposers($('#view'));
  if (r.view === 'settings' && typeof mountProjectCloudSettings === 'function') mountProjectCloudSettings(p);
  if (r.view === 'home') {
    const root = $('#pano');
    if (root) Pano.mount(root); else Pano.sheet = null;
    if (root && S.homeFind) requestAnimationFrame(findOnHome);
    renderTray();
    refreshDesk({ initial:true });
  }
  if (r.view === 'stats') {
    bindStatsPage($('#statsBody'));
    if (typeof refreshStatsPrices === 'function') refreshStatsPrices(p, true);
  }
  $$('#view .reader').forEach(el => {
    const doc = docById(el.dataset.doc, p);
    if (!doc) return;
    Reader.bind(el, doc, p, () => {});
    el._md = doc.md;
    if (S.freshDoc === doc.path) { S.freshDoc = null; ACT['reader-edit']($('#rdEdit', el)); }
  });
  if (r.view === 'topics' && typeof seeChangedTopics === 'function') seeChangedTopics();
  if (r.view === 'vault') vaultPreview(p);
  if (S.route.view === 'line') mountLine(p, S.route, { reload:reloadLine });
  if (S.route.view === 'orchestrator' && typeof mountPageBrowser === 'function') mountPageBrowser();
  // Beside a Canvas the panel opens with it, and the keys stay with the Canvas: P is still the pen.
  if (r.view === 'newline' && !EMBED) {
    if ($('#qsRoot .qs-composer') && typeof mountQuickStart === 'function') mountQuickStart();
    else {
      const qsRoot = $('#qsRoot');
      if (qsRoot && $('#qsAdd', qsRoot) && typeof qsSyncAddShells === 'function') {
        qsSyncAddShells(qsRoot);
        if (typeof QS === 'object' && QS?.addOpen && typeof qsRefreshAddPanel === 'function') {
          qsRefreshAddPanel($('.composer', qsRoot));
        }
      }
      const ta = $('#view .lp-dock .cmp-input, #view .qs-dock .cmp-input, #view .qs-input');
      if (typeof focusComposerInput === 'function') focusComposerInput(ta);
      else ta?.focus();
    }
  }
  if (r.view === 'markup') mountMarkup(p, r);
  if ((r.view === 'workflows' || r.view === 'playbooks') && typeof mountWorkflowsPage === 'function') mountWorkflowsPage();
}
// What you point at is read before you press it: a line not read yet, or another project in the rail. One at a time, the last one pointed at.
const AHEAD_MS = 180;
const ahead = { timer:0, busy:false, next:null };
function aheadOf(target) {
  if (EMBED?.rail || S.noViews) return null;
  const row = target.closest?.('[data-line]'), at = target.closest?.('.rail-row[data-p]'), other = row?.dataset.p || at?.dataset.p || '', p = project();
  const id = row?.dataset.line && typeof savedId === 'function' ? savedId(row.dataset.line) : row?.dataset.line;
  if (other && other !== S.cur) return summaryOf(other)?.missing || S.data[other] ? null : () => loadState(other, { route:id ? { view:'line', line:id } : lastProjectRoute(other) });
  return p && id && (typeof lineNeedsFull === 'function' ? lineNeedsFull(p, id) : lineById(p, id)?.light) ? () => readLines(p, [id]) : null;
}
function readAhead(target, wait = AHEAD_MS) {
  clearTimeout(ahead.timer);
  ahead.timer = setTimeout(async () => {
    const read = document.hidden ? null : aheadOf(target);
    if (!read) return;
    ahead.next = read;
    if (ahead.busy) return;
    ahead.busy = true;
    try { while (ahead.next) { const now = ahead.next; ahead.next = null; await now(); } } catch { ahead.next = null; /* It is read when it is opened. */ } finally { ahead.busy = false; }
  }, wait);
}
// These open or fold something by themselves, or need no more than the line's name and marks. Anything else done to a line first reads it whole.
const LIGHT_ACTS = new Set(['open-line', 'open-step', 'peek-line', 'row-open', 'session-fold', 'find-open', 'file-line', 'viewer-line', 'line-pin', 'switch-project', 'rail-line-menu', 'reopen-line', 'orch-open', 'next-open', 'plan-remove']);
const lightLineOf = el => { const p = project(), id = el.dataset.line; return id && !LIGHT_ACTS.has(el.dataset.act) && (!el.dataset.p || el.dataset.p === S.cur) && p && lineById(p, id)?.light ? { p, id } : null; };
let polling = false, listed = 0, offline = false, outageSince = null, redrawProblem = '', resumeOrchestrator = false, resumeOrchestratorTimer = 0;
const ORCH_RESUME_MS = 1000;
function clearOrchestratorResume() {
  resumeOrchestrator = false;
  if (resumeOrchestratorTimer) { clearTimeout(resumeOrchestratorTimer); resumeOrchestratorTimer = 0; }
}
function finishOrchestratorResume(refreshed = false) {
  if (!resumeOrchestrator || document.hidden) { clearOrchestratorResume(); return; }
  clearOrchestratorResume();
  if (!refreshed && !S.newPage && !S.shelfPage && (S.route.view === 'orchestrator' || S.route.view === 'stats') && typeof loadOrchestrator === 'function') loadOrchestrator(project(), false);
}
function scheduleOrchestratorResume() {
  clearOrchestratorResume();
  if (document.hidden || (S.route.view !== 'orchestrator' && S.route.view !== 'stats')) return;
  resumeOrchestrator = true;
  // Do not stay paused behind a slow or hung /state poll; a normal fast poll cancels this timer and coalesces into one refresh.
  resumeOrchestratorTimer = setTimeout(() => {
    resumeOrchestratorTimer = 0;
    finishOrchestratorResume(false);
  }, ORCH_RESUME_MS);
}
// The pen comes first (PE-1782). The Canvas page notes in the window on top when it was last drawn on, panned or typed on
// (project-lines-bridge.js). This page, the Projects page under a Canvas or the Notes & AI panel beside it, then reads the
// project in the pauses: reading and drawing a big project mid-stroke held the pen up to a tenth of a second at a time.
const PEN_QUIET_MS = 1200, PEN_WAIT_MAX_MS = 8000, UNDER_CANVAS_POLL_MS = 6000;
function penInputAt() { try { return Number(window.top.__penechoCanvasInputAt) || 0; } catch { return 0; } }
const penBusy = (now = Date.now()) => now - penInputAt() < PEN_QUIET_MS;
// Under an open Canvas this page shows only its rail.
const underCanvas = () => !(typeof EMBED !== 'undefined' && EMBED) && typeof window !== 'undefined' && Boolean(window.PenEchoCanvasShell?.active);
// One wait for the read and the redraw together: from the first poll the pen held back, the page is drawn within PEN_WAIT_MAX_MS.
let polledAt = 0, penHeldSince = 0;
function pollWaits(now = Date.now()) {
  if (underCanvas() && now - polledAt < UNDER_CANVAS_POLL_MS) {
    S.underCanvasMissed = true;
    return true;
  }
  if (!penBusy(now)) return false;
  penHeldSince ||= now;
  return now - penHeldSince < PEN_WAIT_MAX_MS;
}
