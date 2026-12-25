// The bar above a project's pages.
function renderProjbar() {
  const bar = $('#projbar'); if (!bar) return;
  const p = project(), schedulesPage = S.route?.view === 'schedules' && !S.quickStart && !S.newPage && Boolean(p);
  const challengersPage = S.route?.view === 'challengers' && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const skillsPage = S.route?.view === 'skills' && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const workflowsPage = (S.route?.view === 'workflows' || S.route?.view === 'playbooks') && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const uiDesignsPage = S.route?.view === 'ui-designs' && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const slidesPage = S.route?.view === 'slides' && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const personalPage = S.route?.view === 'personal' && !S.quickStart && !S.newPage && !S.shelfPage && Boolean(p);
  const standalone = S.route?.view === 'bots' || !p || Boolean(S.newPage) || Boolean(S.quickStart) || !underPage() || schedulesPage || challengersPage || skillsPage || workflowsPage || uiDesignsPage || slidesPage || personalPage;
  const toggle = projectsToggleHTML(), railHidden = typeof lineProjectsHidden !== 'undefined' && lineProjectsHidden;
  const signature = (html, ...inputs) => JSON.stringify([standalone, railHidden, S.statsInMore, S.docsInMore, S.orchInMore, S.navFold, S.projbarResize || 0, ...inputs, html]);
  // Every standalone page keeps the same top header bar with consistent Back/Forward buttons and its page title.
  if (standalone) {
    const title = S.quickStart ? 'New'
      : S.newPage ? 'New project'
      : S.route?.view === 'bots' && !S.shelfPage && typeof BotsPage !== 'undefined' ? BotsPage.title()
      : schedulesPage ? 'Routines'
      : challengersPage ? 'Challengers'
      : skillsPage ? 'Skills'
      : uiDesignsPage ? 'UI Designs'
      : slidesPage ? 'Slides'
      : workflowsPage ? 'Workflows'
      : personalPage ? 'Personal agent'
      : typeof S.shelfPage === 'string' && (S.shelfPage === 'meetcue' || S.shelfPage.startsWith('meetcue/')) ? 'MeetCue'
      : typeof S.shelfPage === 'string' && S.shelfPage.startsWith('cloud/') ? ((typeof cloudList === 'function' ? cloudList().find(x => x.key === S.shelfPage.slice(6))?.name : '') || 'PenEcho Cloud')
      : !p ? 'Projects' : '';
    const newSchedule = schedulesPage ? `<button type="button" class="btn sm primary projbar-sch-new" data-act="new-schedule">${ic('plus', 14)}<span>New routine</span></button>`
      : challengersPage && typeof challengersHere === 'function' && challengersHere() ? `<button type="button" class="btn sm primary projbar-sch-new" data-act="new-challenger">${ic('plus', 14)}<span>New challenger</span></button>`
      : skillsPage && typeof skillsHere === 'function' && skillsHere() ? `<button type="button" class="btn sm primary projbar-sch-new" data-act="new-skill">${ic('plus', 14)}<span>New skill</span></button>`
      : uiDesignsPage && typeof customUiTemplatesHere === 'function' && customUiTemplatesHere() ? `<button type="button" class="btn sm primary projbar-sch-new" data-act="new-ui-template">${ic('plus', 14)}<span>Add template</span></button>`
      : slidesPage && typeof customSlideTemplatesHere === 'function' && customSlideTemplatesHere() ? `<button type="button" class="btn sm primary projbar-sch-new" data-act="new-slide-template">${ic('plus', 14)}<span>Add template</span></button>` : '';
    const kitNav = (schedulesPage || challengersPage || skillsPage || workflowsPage || uiDesignsPage || slidesPage || personalPage) && typeof kitProjbarNavHTML === 'function' ? kitProjbarNavHTML() : '';
    const titleEl = title ? `<span class="projbar-title${kitNav ? ' kit-phone-title' : ''}" title="${esc(title)}">${esc(title)}</span>` : '';
    const html = `${toggle}${typeof historyHTML === 'function' ? historyHTML() : ''}${kitNav}${titleEl}${newSchedule}`;
    const sig = signature(html, title);
    if (bar.dataset.projbarSig === sig) return;
    delete bar.dataset.projbarStructSig;
    bar.classList.add('bare');
    bar.innerHTML = html;
    if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(bar);
    bar.dataset.projbarSig = sig;
    return;
  }
  const v = S.route.view, hasWork = allLines(p).length > 0;
  // Canvases & files (files.js); My Canvases opens it on its Canvases.
  const canvases = [p.myCanvases ? 'canvases' : 'files', 'Canvases & files', 'navCanvases'], bare = p.myCanvases && !hasWork;
  const showTopics = topicsViewAvailable(p, hasWork);
  // My Canvases is its Canvases: no map or archive of its own until one of them becomes a line.
  const items = bare ? [canvases, ['deleted', 'Deleted', 'navDeleted']]
    : [['home', 'Home', 'navHome'], ...(window.CodeMapUI?.isEligible(p) ? [['code-map', 'Code map', 'code']] : []), ...(orchOnBar(p) ? [['orchestrator', 'Orchestrator', 'orchestrate']] : []), ...(docsOnBar(p) ? [['docs', 'Docs', 'navDocs']] : []), ...(showTopics ? [['topics', 'Topics', 'navTopics']] : []), canvases, ...(statsOnBar(p) ? [['stats', 'Statistics', 'navStats']] : [])]
      .filter(([k]) => !foldedOff(k));
  // The pages visited less sit under More (grouped with dividers); on one of them, More says its name.
  const moreItems = moreViews();
  const more = moreItems.find(([k]) => k === v || isFilesView(k) && isFilesView(v));
  const moreBtn = moreItems.length ? `<button type="button" data-act="more-views" class="subnav-more${more ? ' on' : ''}" aria-haspopup="menu"${more ? ' aria-current="page"' : ''}>${more ? ic(more[2], 17) : ''}<span>${more ? more[1] : 'More'}</span>${ic('down', 13)}</button>` : '';
  const tabHint = items.some(([k]) => k === 'topics') ? topicsTabHint(p, v === 'topics') : (v === 'topics' ? topicsTabHint(p, true) : null);
  const name = esc(p.name), identity = HOSTED?.shared
    ? `<span class="project-name" title="${name}"><span>${name}</span></span>`
    : `<button type="button" class="project-name proj-switch" data-act="open-switcher" aria-label="Switch project, current project ${name}" title="${name}"><span>${name}</span>${ic('down', 14)}</button>`;
  const findLabel = HOSTED ? 'Search' : 'Ask AI', findTitle = HOSTED ? 'Search project' : 'Ask AI about this project';
  const keep = typeof keepable === 'function' && keepable(p);
  const syncedAt = HOSTED?.onComputer && !HOSTED.shared ? Number((HOSTED.list || []).find(c => c.key === HOSTED.key)?.computerSyncedAt) || 0 : 0;
  const syncAge = syncedAt && typeof cloudAgo === 'function' ? cloudAgo(syncedAt) : '';
  const struct = signature(toggle, p.id, identity, items, moreItems, tabHint?.at, keep, keep && isKept(p),
    syncedAt, syncAge, bare, p.quickLines, findTitle, typeof linesIsZh === 'function' && linesIsZh());
  const sig = JSON.stringify([struct, v]);
  // The browser button comes and goes without redrawing the bar, unless the tabs no longer fit beside it.
  if (paintBarBrowser() && barTabsFull(bar)) { delete bar.dataset.projbarSig; delete bar.dataset.projbarStructSig; }
  if (bar.dataset.projbarSig === sig) return;
  if (bar.dataset.projbarStructSig === struct && !more && !bar.querySelector('.subnav-more.on')) {
    for (const button of bar.querySelectorAll('[data-act="go-view"]')) {
      const k = button.dataset.view, on = v === k || isFilesView(k) && isFilesView(v);
      if (k !== 'find') button.classList.toggle('on', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    bar.dataset.projbarSig = sig;
    return;
  }
  delete bar.dataset.projbarSig;
  delete bar.dataset.projbarStructSig;
  const html = `${toggle}${typeof historyHTML === 'function' ? historyHTML() : ''}${identity}
    <nav class="subnav" aria-label="${esc(p.name)}">${items.map(([k, label, icon]) => { const on = v === k || (k === 'files' || k === 'canvases') && (v === 'files' || v === 'canvases'); const grewHere = k === 'topics' && !on && Boolean(tabHint); return `<button type="button" data-act="go-view" data-view="${k}" class="${[on ? 'on' : '', grewHere ? 'grew' : ''].filter(Boolean).join(' ')}" ${on ? 'aria-current="page"' : ''}>${ic(icon, 17)}<span>${label}</span>${grewHere ? `<i class="grew-spark" aria-label="Topics changed">${ic('spark', 13)}</i>` : ''}</button>`; }).join('')}${moreBtn}</nav>
    <div class="bar-right"><button type="button" class="canvas-link bar-search" data-act="go-view" data-view="find" aria-label="${findTitle}" title="${findTitle}"${v === 'find' ? ' aria-current="page"' : ''}>${ic('navSearch', 16)}<span>${findLabel}</span></button>${p.quickLines ? '' : `<button type="button" class="canvas-link bar-share" data-act="project-share" aria-label="Share project" title="Share project">${ic('navShare', 16)}<span>Share</span></button>`}<span class="bar-browser" id="barBrowser"></span></div>`;
  bar.classList.remove('bare');
  bar.innerHTML = html;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(bar);
  if (tabHint) $('.subnav .grew', bar)?.setAttribute('style', `--grew-ms:${tabHint.duration}ms;--grew-delay:-${tabHint.elapsed}ms`);
  if (typeof cloudBar === 'function') cloudBar(bar, p);   // Cloud: Keep in Cloud, before Share (cloud.js)
  paintBarBrowser();
  // Statistics, then Docs, then Orchestrator, go back under More when the bar has no room for them (PE-431, PE-613, PE-1619).
  const full = barTabsFull(bar);
  if (full && statsOnBar(p)) { S.statsInMore = true; renderProjbar(); }
  else if (full && docsOnBar(p)) { S.docsInMore = true; renderProjbar(); }
  else if (full && orchOnBar(p)) { S.orchInMore = true; renderProjbar(); }
  // A narrow window (a side panel, a phone): Canvases & files, then Topics, go under More too, so More itself never leaves the bar.
  else if (full && !bare && (S.navFold || 0) < FOLDABLE.length) { S.navFold = (S.navFold || 0) + 1; renderProjbar(); }
  else { bar.dataset.projbarStructSig = struct; bar.dataset.projbarSig = sig; scheduleProjectNameFade(bar); }
}
function barTabsFull(bar) {
  const nav = $('.subnav', bar);
  return Boolean(nav) && nav.scrollWidth > nav.clientWidth + 1;
}
// The open Task's browser, right of Share (browser-pane.js draws the button). True when the button has just appeared.
function paintBarBrowser() {
  const slot = $('#barBrowser'); if (!slot) return false;
  const p = project(), l = p && S.route?.view === 'line' ? lineById(p, S.route.line) : null;
  const html = l && typeof lineBrowserHeadHTML === 'function' ? lineBrowserHeadHTML(p, l) : '', was = slot.dataset.h || '';
  if (was === html) return false;
  const focused = slot.contains(document.activeElement);
  slot.dataset.h = html; slot.innerHTML = html;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(slot);
  if (focused) $('button', slot)?.focus({ preventScroll:true });
  return !was;
}
let projNameFadeFrame = 0, projNameObserver = null, projNameObservedBar = null;
function syncProjectNameFade(bar = $('#projbar')) {
  const nameEl = bar && $('.project-name', bar), textEl = nameEl && $('span', nameEl);
  if (!textEl || !textEl.clientWidth) return;
  nameEl.classList.toggle('is-overflow', textEl.scrollWidth > textEl.clientWidth + 1);
}
function scheduleProjectNameFade(bar) {
  if (!bar) return;
  if (typeof ResizeObserver === 'function' && projNameObservedBar !== bar) {
    projNameObserver?.disconnect();
    projNameObserver = new ResizeObserver(() => syncProjectNameFade(bar));
    projNameObserver.observe(bar);
    projNameObservedBar = bar;
  }
  if (typeof requestAnimationFrame !== 'function') return;
  if (projNameFadeFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(projNameFadeFrame);
  projNameFadeFrame = requestAnimationFrame(() => {
    projNameFadeFrame = 0;
    syncProjectNameFade(bar);
  });
}
const TOPIC_TAB_FADE_MS = 10000;
let topicsTabTimer = 0;
// The Topics tab's pink highlight gradually fades back to normal instead of staying lit forever; redraws keep the same elapsed time.
function topicsTabHint(p, onTopics) {
  if (!p) return null;
  const fresh = S.topicsTabFresh;
  if (onTopics) {
    if (fresh?.[p.id]) fresh[p.id] = { at:0, done:true };
    if (typeof clearTimeout === 'function') { clearTimeout(topicsTabTimer); topicsTabTimer = 0; }
    return null;
  }
  if (!topicsGrew(p)) {
    if (fresh) delete fresh[p.id];
    if (typeof clearTimeout === 'function') { clearTimeout(topicsTabTimer); topicsTabTimer = 0; }
    return null;
  }
  const store = (S.topicsTabFresh ||= {});
  const entry = (store[p.id] ||= { at:0, done:false });
  if (entry.done) return null;
  if (!entry.at) {
    if (document.hidden) return { at:0, elapsed:0, duration:TOPIC_TAB_FADE_MS };
    entry.at = Date.now();
  }
  const elapsed = Math.max(0, Date.now() - entry.at);
  if (elapsed >= TOPIC_TAB_FADE_MS) {
    entry.done = true;
    return null;
  }
  if (typeof clearTimeout === 'function' && typeof setTimeout === 'function') {
    clearTimeout(topicsTabTimer);
    const id = p.id;
    topicsTabTimer = setTimeout(() => {
      topicsTabTimer = 0;
      if (S.topicsTabFresh?.[id] !== entry) return;
      entry.done = true;
      if (project()?.id === id) renderProjbar();
    }, TOPIC_TAB_FADE_MS - elapsed + 50);
  }
  return { at:entry.at, elapsed, duration:TOPIC_TAB_FADE_MS };
}
const FOLDABLE = ['files', 'topics'], isFilesView = k => k === 'files' || k === 'canvases';
const foldedOff = k => FOLDABLE.slice(0, S.navFold || 0).some(f => f === k || f === 'files' && isFilesView(k));
function refreshChrome() { if (typeof BotsPage !== 'undefined') BotsPage.chrome(); refreshProjectsVisibility(); applyRoles(project()); renderRail(); renderProjbar(); renderExamplesOffer(); }
