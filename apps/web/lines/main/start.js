// What the whole page listens to, and starting it.
function bindGlobal() {
  document.addEventListener('load', e => {
    const img = e.target;
    if (img?.tagName === 'IMG' && img.matches?.('.cmp-file-pic img, .orch-file-pic img') && img.naturalWidth > 0) {
      img.classList.add('is-loaded');
      if (typeof markThumbUrlLoaded === 'function') markThumbUrlLoaded(img.getAttribute('src'));
    }
  }, true);
  document.addEventListener('error', e => {
    const img = e.target;
    if (img?.tagName === 'IMG' && img.matches?.('.cmp-file-pic img, .orch-file-pic img')) img.classList.remove('is-loaded');
  }, true);
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.matches('a[data-act="preview-work-file"], a[data-act="viewer-line"], a[data-act="view-activity-pic"]') && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
    const handler = ACT[el.dataset.act];
    if (!handler) return;
    e.preventDefault();
    // Something just added and not saved yet acts once the server has named it (composer.js).
    if (typeof whenSaved === 'function' && whenSaved(el, () => handler(el, e))) return;
    const light = lightLineOf(el);
    if (light) { readLines(light.p, [light.id]).then(() => { if (project()?.id === light.p.id && !lineById(project(), light.id)?.light) handler(el, e); }, error => toast(error.message)); return; }
    handler(el, e);
    if (el.dataset.focusId) document.getElementById(el.dataset.focusId)?.focus();
  });
  document.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') readAhead(e.target); }, { passive:true });
  document.addEventListener('pointerdown', e => readAhead(e.target, 0), { passive:true });
  document.addEventListener('focusin', e => readAhead(e.target));
  // Right-click a project in the sidebar to rename or pin it; a Line opens the same menu as its three dots.
  document.addEventListener('contextmenu', e => {
    const line = e.target.closest('.rail-line[data-p][data-line]');
    if (line) {
      if (HOSTED?.read || isSaving(line.dataset.line)) return;
      e.preventDefault();
      ACT['rail-line-menu'](line, { point:{ x:e.clientX, y:e.clientY } });
      return;
    }
    const row = e.target.closest('.rail-row[data-p]'), s = row && summaryOf(row.dataset.p);
    if (!s || s.missing || s.quickLines) return;
    e.preventDefault();
    openMenu(row, [
      { label:'Rename', icon:'pen', fn:() => ACT['project-rename'](row) },
      { label:s.pinned ? 'Unpin' : 'Pin', icon:'star', fn:() => ACT['sw-pin'](row) },
      ...(typeof meetcueMenuItems === 'function' ? meetcueMenuItems(s) : []), // Use in MeetCue (meetcue.js)
    ]);
  });
  addEventListener('keydown', e => {
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const id = railOrder()[+e.code.slice(5) - 1]?.id;
      if (id) { e.preventDefault(); switchProject(id); }
      return;
    }
    if (!e.defaultPrevented && !e.isComposing && e.key === ',' && !e.altKey && !e.shiftKey) {
      const mac = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');
      const mod = mac ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey);
      const tag = e.target?.tagName;
      if (mod && tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.target?.isContentEditable && !(typeof SET === 'object' && SET.shortcutRecording)) {
        e.preventDefault();
        if (settingsUp()) closeSettings();
        else openSettings(typeof defaultSettingsTab === 'function' ? defaultSettingsTab() : 'agents');
        return;
      }
    }
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      if ($('#menu')) { closeMenu(); return; }
      if (document.querySelector('dialog[open]')) return;
      if ($('#lightbox') && !$('#lightbox').hidden) { if (typeof fvShown === 'function' && fvShown()) fvClose(); else closeLightbox(); return; }
      if ($('#switcher') && !$('#switcher').hidden) { closeSwitcher(); return; }
      if (settingsUp()) { closeSettings(); return; }
      if (S.route.view === 'line' && S.panelPopped) { if (typeof setPanelPopped === 'function') setPanelPopped(false, { focus:true }); else S.panelPopped = false; return; }
      if (S.lineSel && S.route.view === 'line' && !e.target.closest?.('.composer')) { ACT['panel-close'](); return; }
    }
  });
  const sw = $('#switcher');
  sw.addEventListener('pointerdown', e => { if (e.target === sw) closeSwitcher(); });
  sw.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); SW.i = (SW.i + 1) % Math.max(1, SW.list.length); renderSwitcher(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); SW.i = (SW.i - 1 + SW.list.length) % Math.max(1, SW.list.length); renderSwitcher(); }
  });
  $('#swList').addEventListener('pointermove', e => {
    const row = e.target.closest('.sw-row'); if (!row) return;
    const i = +row.dataset.i;
    if (i !== SW.i) { SW.i = i; $$('#swList .sw-row').forEach(r => { const on = +r.dataset.i === i; r.classList.toggle('on', on); r.setAttribute('aria-selected', on); }); $('#swPreview').innerHTML = previewHTML(SW.list[i]); }
  });
  addEventListener('hashchange', async () => {
    if (location.hash === S.hashWrite) return;
    const hash = location.hash;
    const canvasHash = window.PenEchoCanvasShell?.enabled?.() ? window.PenEchoCanvasShell.parseCanvasHash(hash) : null;
    if (canvasHash) {
      if (summaryOf(canvasHash.project) && !S.data[canvasHash.project]) {
        try { await loadState(canvasHash.project, { force:true }); } catch {}
      }
      S.hashWrite = hash;
      await window.PenEchoCanvasShell.openFromHash(hash, history.state?.canvasTarget || null);
      return;
    }
    const r = hashToRoute(hash), isStart = startHash(hash), special = hash === '#new' || isStart || outsidePage(hash);
    if (!r && !special) return;
    const transition = ++navigationTransition;
    const shelfCandidate = special && hash !== '#new' && !isStart ? parseShelfPage(hash) : false;
    const canvas = window.PenEchoCanvasShell;
    const canvasReturn = canvas?.active || canvas?.parseCanvasHash(S.hashWrite);
    const settingsOverCanvas = Boolean(canvas?.active && shelfCandidate && SETTINGS_PAGES.has(shelfCandidate));
    if (canvas?.active && !settingsOverCanvas) {
      const closed = await canvas.close();
      if (transition !== navigationTransition || !closed) return;
    }
    if (canvasReturn && r?.cur === S.cur && r.route.view === 'line' && S.route.view === 'line' && r.route.line === S.route.line && (!r.route.step || r.route.step === S.route.step) && $('#linePage')) {
      S.hashWrite = hash;
      if (typeof recordOpenedLine === 'function') recordOpenedLine();
      hostedAddress();
      return;
    }
    if (!await saveOpenEdit()) { if (transition === navigationTransition) { history.replaceState(null, '', S.hashWrite || '#' + routeToHash(S.route)); } return; }
    if (transition !== navigationTransition) return;
    captureProjectPosition(); rememberProjectRoute();
    if (special) {
      const shelf = hash !== '#new' && !isStart && parseShelfPage(hash), over = SETTINGS_PAGES.has(shelf);
      // Settings opens over New project and Quick Start too, and a link that opened it is stepped back over when it closes.
      if (over && !settingsUp()) { SET.pushed = true; SET.from = document.activeElement; }
      if (isStart && typeof parseQuickStartHash === 'function') {
        const parsed = parseQuickStartHash(hash);
        if (parsed && typeof QS === 'object') {
          const wantNone = !parsed.projectId && Boolean(history.state?.qsNoProject || QS.pendingNone);
          QS.pendingNone = false;
          const nextId = parsed.projectId || (wantNone ? '' : (typeof qsDefaultProjectId === 'function' ? qsDefaultProjectId() : ''));
          QS.projectId = nextId;
          QS.explicitNone = !nextId;
          QS.triedProject = '';
          if (QS.pendingBranch && QS.pendingBranch.projectId === nextId) {
            QS.branchTarget = QS.pendingBranch.target;
            QS.pendingBranch = null;
          } else {
            QS.pendingBranch = null;
            QS.branchTarget = null;
          }
          if (!parsed.projectId && wantNone && !history.state?.qsNoProject) {
            try { history.replaceState({ ...(history.state || {}), qsNoProject:true }, '', hash); } catch {}
          }
        }
      }
      S.newPage = hash === '#new' || (over && S.newPage);
      S.quickStart = isStart || (over && S.quickStart);
      S.shelfPage = shelf; S.hashWrite = hash; render(); return;
    }
    if (r.cur !== S.cur || !project()) {
      if (r.cur !== S.cur && !S.data[r.cur]) setRailGoing(r.cur);
      try { await loadState(r.cur, { force:true, route:r.route }); } catch (error) { if (transition === navigationTransition) { setRailGoing(null); toast(error.message); history.replaceState(null, '', S.hashWrite || '#' + routeToHash(S.route)); } return; }
    }
    if (transition !== navigationTransition) return;
    if (!renderableRoute(project(r.cur), r.route)) await holdFor(project(r.cur), r.route);
    if (transition !== navigationTransition) return;
    setRailGoing(null, { draw:false });
    S.newPage = false; S.quickStart = false; S.shelfPage = false; S.hashWrite = hash;
    // The browser's Back closes a line the same way the page's own button does.
    const wasLine = r.cur === S.cur && S.route.view === 'line' && r.route.view === 'home' ? S.route.line : null;
    const backToHomeLines = Boolean(wasLine && hasHomeLinesOrigin(S.cur, wasLine));
    endFlight();
    if (S.cur !== r.cur) S.lineFilter = null;
    if (S.cur !== r.cur || S.route.view !== 'line' || r.route.view !== 'line' || r.route.line !== S.route.line) S.panelPopped = false;
    if (r.route.view === 'line' && (S.cur !== r.cur || S.route.view !== 'line' || r.route.line !== S.route.line)) S.lineFolded = true;
    S.cur = r.cur; S.route = r.route; S.panelShut = null;
    S.homeLinesOrigin = r.route.view === 'line' && typeof lineHomeLinesOrigin === 'function' ? lineHomeLinesOrigin(r.cur, r.route.line) : null;
    if (typeof syncDocTrailOnHash === 'function') syncDocTrailOnHash(S.cur, S.route);
    if (typeof setDocRouteProject === 'function') setDocRouteProject(S.cur);
    boxUrls(project());
    if (!S.tabs.includes(S.cur)) S.tabs.push(S.cur);
    rememberTabs();
    render();
    readOpenedLine();
    if (typeof recordOpenedLine === 'function') recordOpenedLine();
    if (backToHomeLines) showRow(wasLine);
  });
  let projbarResizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(projbarResizeTimer);
    projbarResizeTimer = setTimeout(() => {
      const bar = $('#projbar');
      if (bar) { delete bar.dataset.projbarStructSig; delete bar.dataset.projbarSig; }
      S.projbarResize = (S.projbarResize || 0) + 1;
      S.statsInMore = false; S.docsInMore = false; S.orchInMore = false; S.navFold = 0;
      renderProjbar();
    }, 150);
    $$('.composer').forEach(syncComposer);
    if (S.route.view === 'line') refreshLine();
  });
  $('#lightbox').addEventListener('pointerdown', e => { if (e.target.id === 'lightbox') closeLightbox(); });
  $('#projbar')?.addEventListener('pointerdown', e => {
    if (!e.target?.closest?.('button, a, input, select, [role="button"]')) return;
    if ($('#lightbox') && !$('#lightbox').hidden) { if (typeof fvShown === 'function' && fvShown()) fvClose(); else closeLightbox(); }
    if ($('#switcher') && !$('#switcher').hidden && !e.target.closest('[data-act="open-switcher"]')) closeSwitcher();
    if (typeof settingsUp === 'function' && settingsUp()) closeSettings();
    if (S.route.view === 'line' && S.panelPopped && typeof setPanelPopped === 'function') setPanelPopped(false);
  }, true);
  document.addEventListener('change', e => {
    if (e.target.id === 'projectMemory' || e.target.id === 'projectTopics') {
      const on = e.target.checked, key = e.target.id, what = key === 'projectMemory' ? 'Project memory' : 'Project Topics';
      patchProject({ [key]:on }).then(() => {
        if (key === 'projectTopics') {
          if (!on && S.cur && Pano.topic) delete Pano.topic[S.cur];
          S.statsInMore = false; S.orchInMore = false; S.navFold = 0;
        }
        render();
      }).catch(error => toast(error.message));
      return;
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (typeof captureMountedLineScroll === 'function') captureMountedLineScroll({ includeAnchor:true, flush:true });
      clearOrchestratorResume();
      if (typeof pauseOrchestrator === 'function') pauseOrchestrator();
      return;
    }
    if (S.topicsTabFresh?.[S.cur] && !S.topicsTabFresh[S.cur].at && !S.topicsTabFresh[S.cur].done) renderProjbar();
    scheduleOrchestratorResume();
    if (typeof flResumeShelf === 'function') flResumeShelf();
    poll();
  });
  // Coming back from the Canvas restores this page from cache. Its picture may be new.
  addEventListener('pageshow', e => {
    $('#canvasZoom')?.remove();
    $('#rail')?.classList.remove('rail-leaving');
    if (!e.persisted) return;
    const drawId = S.quickStart && typeof pendingDrawing === 'function' ? (pendingDrawing()?.project || '') : '';
    const targetId = drawId || S.cur;
    if (!targetId) return;
    S.docs = {};
    loadState(targetId, { force:true }).then(async () => {
      const target = project(targetId);
      if (target) {
        await takeDrawing(target);
        boxUrls(target);
      }
      render();
      if (typeof recordOpenedLine === 'function') recordOpenedLine();
      const qsForm = S.quickStart ? $('#qsRoot .qs-composer') : null;
      if (qsForm && typeof syncComposer === 'function') syncComposer(qsForm);
    }).catch(error => toast(error.message));
  });
  addEventListener('pagehide', rememberBoxes);
  addEventListener('pagehide', () => { if (typeof captureMountedLineScroll === 'function') captureMountedLineScroll({ includeAnchor:true, flush:true }); });
  addEventListener('pagehide', keepRail);
  addEventListener('pagehide', keepPage);
  addEventListener('pagehide', disconnectEventBus);
  addEventListener('beforeunload', disconnectEventBus);
  addEventListener('beforeunload', e => {
    const reader = $('.reader'), area = reader && $('#rdArea', reader), doc = reader && docById(reader.dataset.doc);
    if (area && !area.hidden && doc && area.value !== doc.md) e.preventDefault();
  });
}
// The list of projects is enough to draw the sidebar, so it is drawn as soon as it comes, before the open project is read.
// It stays a picture until the page is ready (railLive): a click before then would be lost under what the page opens on.
function railFromList() {
  const was = { cur:S.cur, route:S.route, quickStart:S.quickStart }, r = hashToRoute(location.hash);
  if (EMBED?.rail) S.cur = summaryOf(EMBED.project) ? EMBED.project : null;
  else if (startHash(location.hash)) S.quickStart = true;
  else if (r) { S.cur = r.cur; S.route = r.route; }
  const rail = $('#rail');
  if (rail) rail.inert = true;
  railPictureOnly = false;
  try { renderRail(); } catch { /* The sidebar is drawn with the page. */ }
  finally { S.cur = was.cur; S.route = was.route; S.quickStart = was.quickStart; }
}
async function boot() {
  hostedBoot();   // Hosted: what penecho.ai cannot do is taken out before the page starts (hosted.js)
  $('#app').innerHTML = chromeHTML();
  bindRailResize();
  const hasRail = showKeptRail() || (typeof showWarmRail === 'function' && showWarmRail());
  const reloadLine = ['line', 'step'].includes(location.hash.split('/')[1])
    && window.performance?.getEntriesByType?.('navigation')[0]?.type === 'reload';
  const hasPage = showKeptPage({ reloadLine });
  if (typeof showColdSkeleton === 'function' && (!hasRail || !hasPage)) showColdSkeleton({ rail:!hasRail, view:!hasPage });
  try { if (sessionStorage.getItem('penecho-lines-zoomed')) { sessionStorage.removeItem('penecho-lines-zoomed'); document.body.classList.add('zoomed-in'); } } catch { /* Only the last part of the animation depends on this. */ }
  bindGlobal(); wireDrop();
  let earlySaved = null;
  try { earlySaved = JSON.parse(localStorage.getItem('penecho-lines') || '{}'); } catch { earlySaved = null; }
  const earlyCanvasHash = window.PenEchoCanvasShell?.enabled?.() ? window.PenEchoCanvasShell.parseCanvasHash(location.hash) : null;
  const earlyHashRoute = !earlyCanvasHash && location.hash !== '#new' && !(typeof quickStartHash === 'function' && quickStartHash(location.hash)) && !parseShelfPage(location.hash) && !/^#cloud(?:\/|$)/.test(location.hash)
    ? hashToRoute(location.hash, { allowUnknown:true })
    : null;
  const earlyId = !HOSTED && !EMBED
    ? (earlyCanvasHash?.project || earlyHashRoute?.cur || (typeof earlySaved?.cur === 'string' && earlySaved.cur ? earlySaved.cur : ''))
    : '';
  const earlyRoute = earlyCanvasHash?.project
    ? { view:'canvases' }
    : (earlyHashRoute?.route || (earlyId && earlySaved?.routes?.[earlyId] ? projectRoute(earlySaved.routes[earlyId]) : { view:'home' }));
  const earlyStateReq = earlyId ? loadState(earlyId, { force:true, route:earlyRoute }).then(() => true, () => false) : null;
  try { await Promise.all([restoreBoxes(), loadProjects({ first:true }).then(railFromList), loadAgents()]); }
  catch (error) {
    railPictureOnly = false; $('#railList').replaceChildren(); railLive();
    // Another PenEcho runs these Lines: open them there, or wait here; this page comes back by itself once this PenEcho has taken over.
    const busy = error.code === 'RUNTIME_BUSY', port = Number(error.data?.owner?.port) || 0;
    const there = busy && port && port !== Number(location.port) ? `${location.protocol}//${location.hostname}:${port}${location.pathname}${location.hash}` : '';
    renderProjbar();
    $('#view').innerHTML = `<div class="page"><p class="empty-line">${esc(error.message)}</p>${there ? `<p><a class="btn sm primary" href="${esc(there)}">Open</a></p>` : ''}</div>`;
    window.PenEchoOpening?.ready();
    if (busy) { const wait = setInterval(() => api('/projects').then(() => { clearInterval(wait); location.reload(); }, () => {}), 3000); }
    return;
  }
  S.routes = Object.create(null);
  let savedLastStay = false;
  try {
    const saved = JSON.parse(localStorage.getItem('penecho-lines') || '{}');
    S.tabs = (Array.isArray(saved.tabs) ? saved.tabs : []).filter(id => summaryOf(id)); S.cur = summaryOf(saved.cur) ? saved.cur : null;
    for (const p of S.projects) if (saved.routes?.[p.id]) S.routes[p.id] = projectRoute(saved.routes[p.id]);
    savedLastStay = Boolean(S.cur);
  } catch { /* Tabs simply start fresh. */ }
  const initialCanvasHash = window.PenEchoCanvasShell?.enabled?.() ? window.PenEchoCanvasShell.parseCanvasHash(location.hash) : null;
  if (initialCanvasHash && (summaryOf(initialCanvasHash.project) || (!HOSTED && initialCanvasHash.project === 'my-canvases'))) S.cur = initialCanvasHash.project;
  const lastProject = S.cur, r = hashToRoute(location.hash);
  if (r) { S.cur = r.cur; S.route = r.route; }
  S.newPage = location.hash === '#new';
  S.quickStart = typeof quickStartHash === 'function' && quickStartHash(location.hash);
  if (S.quickStart && typeof parseQuickStartHash === 'function') {
    const parsed = parseQuickStartHash(location.hash);
    if (parsed && typeof QS === 'object') {
      const wantNone = !parsed.projectId && Boolean(history.state?.qsNoProject);
      QS.projectId = parsed.projectId || (wantNone ? '' : (typeof qsDefaultProjectId === 'function' ? qsDefaultProjectId() : ''));
      QS.explicitNone = !QS.projectId;
      QS.branchTarget = null;
      QS.pendingBranch = null;
      QS.pendingNone = false;
      QS.triedProject = '';
    }
  }
  S.shelfPage = S.quickStart ? false : parseShelfPage(location.hash);
  if (typeof cloudPageFromHash === 'function') cloudPageFromHash();   // Cloud: #cloud/<key> is a page too (cloud.js)
  // A fresh user (no saved last-stay, no own project, no saved canvas or quick line) lands directly on a new blank Canvas in My Canvases.
  const hasOwnProject = S.projects.some(p => !p.myCanvases && !p.quickLines && !p.example && !p.archived);
  const hasSavedCanvas = S.projects.some(p => p.myCanvases && (Number(p.pictures) > 0 || (p.lines?.length || 0) > 0 || (p.landed?.length || 0) > 0));
  const hasQuickLine = S.projects.some(p => p.quickLines && ((p.lines?.length || 0) + (p.landed?.length || 0) + (p.backlog?.length || 0) > 0));
  const isFreshUser = !location.hash && !HOSTED && !EMBED && !savedLastStay && (
    S.firstOpen === true ||
    (!hasOwnProject && !hasSavedCanvas && !hasQuickLine && !S.projects.some(p => !p.myCanvases && !p.quickLines && !p.example))
  );
  const mineProjectId = S.projects.find(p => p.myCanvases)?.id || 'my-canvases';
  const firstCanvasTarget = isFreshUser && window.PenEchoCanvasShell?.enabled?.()
    ? { project:mineProjectId, source:'files/canvases/canvas-1/canvas-1.penecho.json', title:'Canvas 1', back:`${mineProjectId}/canvases`, fresh:true }
    : null;
  // Open the last project, or the next available one (own projects first, then My Canvases / Quick Tasks, then Demo examples).
  const byRecent = (a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0);
  const available = S.projects.filter(p => !p.missing && !p.archived);
  const ownRecent = available.filter(p => !p.example && !p.myCanvases && !p.quickLines).sort(byRecent);
  const specialRecent = available.filter(p => p.myCanvases || p.quickLines).sort(byRecent);
  const exampleRecent = available.filter(p => p.example).sort(byRecent);
  const recent = [...ownRecent, ...specialRecent, ...exampleRecent].map(p => p.id);
  const wanted = firstCanvasTarget ? null : S.cur;
  if (firstCanvasTarget) {
    S.cur = firstCanvasTarget.project;
    S.route = { view:'canvases' };
    try { await loadState(firstCanvasTarget.project, { force:true, route:S.route }); applyRoles(project()); } catch { /* Virtual empty state fallback when offline. */ }
  } else {
    for (const id of [...new Set([S.cur, ...recent])].filter(Boolean)) {
      const targetRoute = r?.cur === id ? r.route : lastProjectRoute(id);
      if (id === earlyId && earlyStateReq) {
        const ok = await earlyStateReq;
        const preloaded = ok ? S.data[id] : null;
        const rn = preloaded && typeof routeNeeds === 'function' ? routeNeeds(targetRoute) : null;
        const hasAll = Boolean(preloaded && (!rn || ((!lacks(preloaded, rn)) && (!rn.lines?.length || preloaded.everyLine || rn.lines.every(lid => preloaded.openLines?.includes(lid) || !lineById(preloaded, lid))))));
        if (hasAll) { S.cur = id; applyRoles(project()); break; }
      }
      try { await loadState(id, { force:true, route:targetRoute }); S.cur = id; applyRoles(project()); break; }
      catch { S.cur = null; S.route = { view:'home' }; }
    }
    if (!r || r.cur !== S.cur) S.route = lastProjectRoute(S.cur);
  }
  S.homeLinesOrigin = S.route.view === 'line' && typeof lineHomeLinesOrigin === 'function' ? lineHomeLinesOrigin(S.cur, S.route.line) : null;
  if (typeof setDocRouteProject === 'function') setDocRouteProject(S.cur);
  if (S.cur && !firstCanvasTarget && !S.tabs.includes(S.cur)) S.tabs.push(S.cur);
  // Old boxes did not include a project ID. Only the last project's explicitly open line identifies an owner.
  if (r?.cur === lastProject && S.cur === lastProject && S.route.view === 'line') {
    const name = 'conv-' + S.route.line, old = name.replace(/[^A-Za-z0-9_-]/g, ch => `_${ch.codePointAt(0).toString(36)}`);
    const nameWithProject = 'conv-' + S.cur + '-' + S.route.line, key = nameWithProject.replace(/[^A-Za-z0-9_-]/g, ch => `_${ch.codePointAt(0).toString(36)}`);
    if (S.comp[old] && !S.comp[key]) { S.comp[key] = S.comp[old]; S.comp[key].project = S.cur; delete S.comp[old]; }
  }
  const pendingDrawId = !initialCanvasHash && !firstCanvasTarget && typeof pendingDrawing === 'function' ? (pendingDrawing()?.project || '') : '';
  if (project()) {
    if (!initialCanvasHash && !firstCanvasTarget && (!pendingDrawId || pendingDrawId === S.cur)) await takeDrawing(project()).catch(error => toast(error.message));
    boxUrls(project());
  }
  if (pendingDrawId && pendingDrawId !== S.cur && S.quickStart) {
    await loadState(pendingDrawId, { force:true }).catch(() => {});
    const drawProj = project(pendingDrawId);
    if (drawProj) {
      await takeDrawing(drawProj).catch(error => toast(error.message));
      boxUrls(drawProj);
    }
  }
  if (wanted && S.cur !== wanted) toast('That project\'s folder could not be found. Choose it in the sidebar to fix it.');
  // The first paint must not put the project's own address over a Canvas's: a reload would then leave the Canvas.
  S.bootingFirstCanvas = Boolean(firstCanvasTarget || initialCanvasHash);
  try {
    render({ reloadLine });
    if (typeof linesTranslatePage === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslatePage();
    railLive();
    if (typeof saveWarmRail === 'function') saveWarmRail();
    if (firstCanvasTarget && window.PenEchoCanvasShell?.enabled?.()) {
      void window.PenEchoCanvasShell.open(firstCanvasTarget, { fresh:true, pushHistory:false, replaceHistory:true });
    } else if (initialCanvasHash && window.PenEchoCanvasShell?.enabled?.()) {
      void window.PenEchoCanvasShell.openFromHash(location.hash, history.state?.canvasTarget || null);
    } else {
      window.PenEchoOpening?.ready();
    }
  } finally {
    S.bootingFirstCanvas = false;
  }
  // Made by New project (start.js).
  try { const made = !EMBED && sessionStorage.getItem('penecho-lines-made'); if (made) { sessionStorage.removeItem('penecho-lines-made'); syncIfNew(made); } } catch { /* Sync conversations is still a click. */ }
  readOpenedLine();
  syncReads();
  if (typeof recordOpenedLine === 'function') recordOpenedLine();
  syncHash(true);
  checkAgents();
  if (!HOSTED && typeof loadCustomUiTemplates === 'function') void loadCustomUiTemplates();
  if (!HOSTED && typeof loadCustomSlideTemplates === 'function') void loadCustomSlideTemplates();
  if (!EMBED && typeof orchResume === 'function') orchResume();   // A job handed over just before the page was closed is sent now (orchestrator.js)
  if (!EMBED && typeof orchHandOver === 'function') orchHandOver();   // On a computer, what the hidden Orchestrator page still held goes to New line (orchestrator.js)
  connectEventBus();
  setInterval(() => {
    if (sseConnected && Date.now() - Math.max(polledAt || 0, sseLastPollAt) < SSE_FALLBACK_POLL_MS) return;
    sseLastPollAt = Date.now();
    void poll();
  }, POLL_MS);
  setInterval(() => {
    if (sseConnected && Date.now() - sseLastTelemetryAt < SSE_FALLBACK_TELEMETRY_MS) return;
    sseLastTelemetryAt = Date.now();
    void pollTelemetry();
  }, TELEMETRY_MS);
  setInterval(() => {
    if ((typeof HOSTED !== 'undefined' && HOSTED) || S.noTelemetryApi || document.hidden || telemetryBusy || !S.cur || S.route?.view !== 'line' || !S.route.line) return;
    const p = project(), l = p && lineById(p, S.route.line);
    if (l?.workflowChoosing && !(typeof isSaving === 'function' && isSaving(l.slug || l.id))) void pollTelemetry();
  }, 350);
  setInterval(() => {
    if (shouldSkipPollActivity()) return;
    if (sseConnected && Date.now() - sseLastActivityAt < SSE_FALLBACK_ACTIVITY_MS) return;
    sseLastActivityAt = Date.now();
    void pollActivity();
  }, ACTIVITY_MS);
  setInterval(() => { if (!document.hidden && S.route?.view === 'home' && typeof tickRecentTimes === 'function') tickRecentTimes(); }, 20000);
  window.__lines = { S, project, go, poll, pollTelemetry, lineById, lineState, sseConnected:() => sseConnected, ...(typeof shelfRevOf === 'function' ? { shelfRevOf } : {}) };
  if (!firstCanvasTarget && !initialCanvasHash) window.PenEchoCanvasShell?.warmSoon?.();
}
boot();
