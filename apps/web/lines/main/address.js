// The address of a page, and going there.
function routeToHash(r) {
  const p = encodeURIComponent(S.cur || ''), e = encodeURIComponent;
  if (!S.cur) return '';
  if (r.view === 'bots') return (HOSTED ? '' : '/') + p + '/bots' + (r.botId ? '/' + e(r.botId) : '');
  if (r.view === 'code-map') return [S.cur, 'code-map', r.pageId, r.pageId && (r.live ? 'live' : r.diagramId), r.pageId && r.live && r.task].filter(Boolean).map(e).join('/');
  if (r.view === 'line') return `${p}/line/${e(r.line)}${r.step ? `/${e(r.step)}` : ''}`;
  if (r.view === 'task-map') return `${p}/line/${e(r.line)}/map${r.step ? `/${e(r.step)}` : ''}`;
  if (r.view === 'find') return `${p}/find${r.q ? `/${e(r.q)}` : ''}`;
  if (r.view === 'doc') return `${p}/doc/${e(r.doc)}`;
  if (r.view === 'markup') return `${p}/markup/${e(r.doc)}`;
  if (r.view === 'docs') return `${p}/docs${r.doc && r.doc !== 'MEMORY.md' ? `/${e(r.doc)}` : ''}`;
  if (r.view === 'topics' && r.topic) return `${p}/topics/${e(r.topic)}`;
  if (r.view === 'schedules' && r.schedule) return `${p}/schedules/${e(r.schedule)}`;
  if (r.view === 'challengers' && r.challenger) return `${p}/challengers/${e(r.challenger)}`;
  if (r.view === 'skills' && r.skill) return `${p}/skills/${e(r.skill)}`;
  if (r.view === 'ui-designs') return `${p}/ui-designs${r.template ? `/${e(r.template)}` : ''}`;
  if (r.view === 'slides') return `${p}/slides${r.template ? `/${e(r.template)}` : ''}`;
  if (r.view === 'workflows' || r.view === 'playbooks') return `${p}/workflows${r.workflow ? `/${e(r.workflow)}` : ''}`;
  return r.view === 'home' ? p : `${p}/${r.view}`;
}
const RESERVED_HASH_IDS = new Set(['new', 'start', 'cloud', 'settings', 'agents', 'archived', 'setup', 'canvas', 'quick-start', 'meetcue']);
function hashToRoute(hash, { allowUnknown = false } = {}) {
  let parts;
  try { parts = hash.replace(/^#\/?(?=[^/]+\/(?:bots|assistant)(?:\/|$))|^#/, '').split('/').map(decodeURIComponent); } catch { return null; }
  const id = parts[0];
  if (!id || (allowUnknown ? RESERVED_HASH_IDS.has(id) : (!S.projects.some(p => p.id === id) && (HOSTED || id !== 'my-canvases')))) return null;
  const v = parts[1];
  if (v === 'bots' || v === 'assistant') {
    const botId = v === 'bots' ? parts[2] || '' : !parts[2] ? 'penecho' : parts[2] === 'my-canvases' ? 'canvases' : 'p-' + parts[2];
    return { cur:id, route:HOSTED?.read || HOSTED?.shared || HOSTED?.nonOwner ? { view:'home' } : { view:'bots',botId } };
  }
  if (v === 'code-map') return { cur:id, route:HOSTED ? { view:'home' } : parts[3] === 'live' ? { view:v, pageId:parts[2], live:true, ...(parts[4] ? { task:parts[4] } : {}) } : { view:v, pageId:parts[2], diagramId:parts[3] } };
  if (!v) return { cur:id, route:{ view:'home' } };
  // Docs replaced Memory: every earlier link opens MEMORY.md on the Docs page.
  if (v === 'memory') return { cur:id, route:{ view:'docs', doc:'MEMORY.md' } };
  if (v === 'docs') return { cur:id, route:{ view:'docs', doc:parts.slice(2).join('/') || 'MEMORY.md' } };
  // A link saved before every click led to one page still opens at the right place.
  const settledId = x => (x && typeof savedId === 'function' ? savedId(x) : x);
  if (v === 'line' && (parts[3] === 'topic' || parts[3] === 'tasks' || parts[3] === 'overview')) return { cur:id, route:{ view:'line', line:settledId(parts[2]) } };
  // A Task's Live map is its sub page.
  if (v === 'line' && parts[3] === 'map') return { cur:id, route:HOSTED ? { view:'line', line:settledId(parts[2]) } : { view:'task-map', line:settledId(parts[2]), ...(parts[4] ? { step:settledId(parts[4]) } : {}) } };
  if (v === 'line') return { cur:id, route:{ view:'line', line:settledId(parts[2]), step:settledId(parts[3]) } };
  if (v === 'step') return { cur:id, route:{ view:'line', line:settledId(parts[2]), step:settledId(parts[3]) } };
  if (v === 'find') return { cur:id, route:{ view:'find', q:parts.slice(2).join('/') } };
  if (v === 'doc' || v === 'markup') return { cur:id, route:{ view:v, doc:parts[2] } };
  if (v === 'topics') return { cur:id, route:{ view:'topics', ...(parts[2] ? { topic:parts.slice(2).join('/') } : {}) } };
  if (v === 'schedules' || v === 'routines') return { cur:id, route:{ view:'schedules', ...(parts[2] ? { schedule:parts[2] } : {}) } };
  if (v === 'challengers') return { cur:id, route:{ view:'challengers', ...(parts[2] ? { challenger:parts[2] } : {}) } };
  if (v === 'skills') return { cur:id, route:{ view:'skills', ...(parts[2] ? { skill:parts[2] } : {}) } };
  if (v === 'ui-designs') return { cur:id, route:{ view:'ui-designs', ...(parts[2] ? { template:parts[2] } : {}) } };
  if (v === 'slides') return { cur:id, route:HOSTED ? { view:'home' } : { view:'slides', ...(parts[2] ? { template:parts[2] } : {}) } };
  if (v === 'workflows' || v === 'playbooks') return { cur:id, route:{ view:'workflows', ...(parts[2] ? { workflow:parts[2] } : {}) } };
  // The Personal agent is paused (legacy-flags.js personalAgent:false, so personal.js is not built): a link saved on its page opens Home.
  if (v === 'personal' && typeof personalPageHTML !== 'function') return { cur:id, route:{ view:'home' } };
  return VIEWS[v] ? { cur:id, route:{ view:v } } : { cur:id, route:{ view:'home' } };
}
// Addresses that belong to no project. These open the Settings window over the page (settings.js), each on its tab: Local providers (#setup),
// Preset agents, Canvas AI and MCP (#agents[/prices|/canvas|/apps], and bare #settings), API providers, Canvas view and General
// (#settings/canvas, #settings/general) and Archived. Older Settings AI links open Preset agents.
const OUTSIDE_PAGES = new Set(['#archived', '#agents', '#providers', '#settings', '#setup']);
const SETTINGS_TABS = new Set(['canvas', 'shortcuts', 'general', 'models', 'workflows', 'autopilot', 'plugins']);
const agentsTabFromHash = hash => ({ '#agents':'agents', '#agents/prices':'prices', '#agents/limits':'limits', '#agents/canvas':'canvas', '#agents/apps':'apps', '#agents/mcp':'apps', '#settings':'agents', '#settings/agents':'agents', '#settings/apps':'apps', '#settings/mcp':'apps' })[hash] || null;
const settingsTabFromHash = hash => {
  const m = String(hash || '').match(/^#settings\/([^/?#]+)/);
  return m && SETTINGS_TABS.has(m[1]) ? m[1] : null;
};
const settingsHash = hash => hash === '#settings' || hash.startsWith('#settings/');
const startHash = hash => typeof quickStartHash === 'function' && quickStartHash(hash);
// MeetCue also has addresses outside a project.
const outsidePage = hash => OUTSIDE_PAGES.has(hash) || agentsTabFromHash(hash) !== null || settingsHash(hash)
  || (typeof meetcueHash === 'function' && meetcueHash(hash));
const parseShelfPage = hash => {
  if (!outsidePage(hash)) return false;
  if (hash === '#setup') return 'setup';
  const agentsTab = agentsTabFromHash(hash);
  if (agentsTab) {
    if (typeof SET === 'object' && SET) SET.agentsTab = agentsTab;
    return 'agents';
  }
  if (settingsHash(hash)) {
    const tab = settingsTabFromHash(hash);
    if (typeof SET === 'object' && SET) SET.tab = tab || (SETTINGS_TABS.has(SET.tab) ? SET.tab : 'canvas');
    return 'settings';
  }
  return hash.slice(1);
};
// Text you are editing is saved before the page moves on, so nothing typed is left behind.
let savingOpenEdit = null;
function saveOpenEdit() {
  const reader = $('.reader'), area = reader && $('#rdArea', reader);
  return area && !area.hidden ? (savingOpenEdit ||= finishEdit(reader, { quiet:true }).finally(() => { savingOpenEdit = null; })) : true;
}
let lastFrom = null;
const setRailGoing = (id, opts) => { if (typeof railGoing === 'function') railGoing(id, opts); };
function fromHomeLinesClick(from, lineId) {
  if (!from || !lineId || typeof from.closest !== 'function') return false;
  const row = from.closest('.hl-row');
  return Boolean(row && row.dataset?.row === lineId && row.closest?.('#pano'));
}
function hasHomeLinesOrigin(projectId, lineId) {
  if (!projectId || !lineId) return false;
  if (typeof currentHomeLinesOrigin === 'function') return Boolean(currentHomeLinesOrigin(projectId, lineId));
  return Boolean(S.homeLinesOrigin?.project === projectId && S.homeLinesOrigin?.line === lineId);
}
// What the next page shows is read before it opens, so nothing on it changes under the hand while more comes (PE-594). Read already, as
// what you point at is (readAhead), it opens at once; a slow one opens after this long as its outline, and fills when the rest is here.
function canRenderLineNow(p, route) {
  if (!p || !route || route.view !== 'line' || !route.line) return false;
  if (p.partial !== 'light' || p.provisional) return false;
  return Boolean(lineById(p, route.line));
}
function renderableRoute(p, route) {
  if (!p || p.partial === 'rail' || p.provisional) return false;
  if (route.view === 'line') return canRenderLineNow(p, route) || Boolean(lineById(p, route.line) && !lineNeedsFull(p, route.line));
  if (route.view === 'files' || route.view === 'canvases') return listsFiles(p) || Boolean(typeof flShelfAny === 'function' && flShelfAny(p));
  if (route.view === 'stats') return p.parts?.includes('stats') || Boolean(typeof SERVER_STATS !== 'undefined' && SERVER_STATS.last.has(p.id));
  return ['home', 'code-map', 'task-map', 'docs', 'topics', 'orchestrator'].includes(route.view);
}
const HOLD_MS = 160;
const holdFor = (p, route) => {
  if (route?.view === 'line' && route.line && p && !lineById(p, route.line)
    && typeof canResolveMissingLine === 'function' && canResolveMissingLine(p, route.line)
    && typeof resolveMissingLine === 'function') {
    return Promise.race([resolveMissingLine(p, route.line).catch(() => false), new Promise(resolve => setTimeout(resolve, HOLD_MS))]);
  }
  const needs = routeNeeds(route);
  if (!lacks(p, needs)) return null;
  // A Line whose summary is already in the project's light state opens immediately and hydrates fullOut/lineFiles as /open arrives.
  if (canRenderLineNow(p, route)) { void readNeeds(p, needs).catch(() => false); return null; }
  return Promise.race([readNeeds(p, needs).catch(() => false), new Promise(resolve => setTimeout(resolve, HOLD_MS))]);
};
function go(route, options = {}) {
  const { from, back, replace, savedEdit = false, docBack = null, keepDocTrail = false, lineOrigin = null, restoredOrigin = null, restoredHomeLinesOrigin = null, projectChanged = false, read = false } = options;
  if (route?.view === 'line' && typeof savedId === 'function') {
    const settledLine = route.line ? savedId(route.line) : route.line;
    const settledStep = route.step ? savedId(route.step) : route.step;
    if (settledLine !== route.line || settledStep !== route.step) {
      route = { ...route, line:settledLine, ...(settledStep ? { step:settledStep } : {}) };
    }
  }
  if (route?.view === 'orchestrator' && typeof orchPageHidden === 'function' && orchPageHidden()) route = { view:'home' };
  if (route?.view === 'slides' && HOSTED) route = { view:'home' };
  // Beside a Canvas the panel holds one line. Anywhere else is a whole page, which the Canvas page opens once it has saved.
  if (!embedKeeps(route)) { embedTell({ leave:`/projects.html#${routeToHash(route)}` }); return; }
  const hold = read || renderableRoute(project(), route) ? null : holdFor(project(), route);
  if (hold) {
    const transition = ++navigationTransition, row = from?.closest?.('[data-row]')?.dataset.row;
    from?.classList?.add('is-opening');
    void hold.then(() => {
      from?.classList?.remove('is-opening');
      if (transition !== navigationTransition) return;
      // The list may have been drawn again meanwhile: the line leaves from its row as it stands now.
      const start = from && !from.isConnected && row ? $(`.hl-row[data-row="${CSS.escape(row)}"] .hl-main`) || from : from;
      go(route, { ...options, from:start, read:true });
    });
    return;
  }
  if (typeof window !== 'undefined' && window.PenEchoCanvasShell?.active) {
    const transition = ++navigationTransition;
    void window.PenEchoCanvasShell.close().then(closed => {
      if (transition !== navigationTransition) return;
      // Not saved, the Canvas stays open and the sidebar goes back to it.
      if (!closed) { setRailGoing(null); return; }
      if (!projectChanged && route.view === 'line' && S.route.view === 'line' && route.line === S.route.line && (!route.step || route.step === S.route.step) && $('#linePage')) {
        setRailGoing(null);
        syncHash(true);
        if (typeof recordOpenedLine === 'function') recordOpenedLine();
        return;
      }
      go(route, { from, back, replace, savedEdit, docBack, keepDocTrail, lineOrigin, restoredOrigin, restoredHomeLinesOrigin, projectChanged });
    });
    return;
  }
  ++navigationTransition;
  setRailGoing(null, { draw:false });
  if (!savedEdit) saveOpenEdit();
  if (typeof recordDocNavigation === 'function') recordDocNavigation(route, { from, back, docBack, keepDocTrail });
  const wasNewPage = Boolean(S.newPage), wasQuickStart = Boolean(S.quickStart), wasShelfPage = Boolean(S.shelfPage), wasView = S.route.view;
  const qsLaunch = S.qsLaunch;
  S.qsLaunch = null;
  S.newPage = false; S.quickStart = false; S.shelfPage = false;
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : (el?.getBoundingClientRect?.() || null);
  const prevNode = back && !projectChanged && lastFrom ? $('#view > *') : null;
  const prevRect = prevNode ? rectOf(prevNode) : null, rect = from?.getBoundingClientRect ? rectOf(from) : null;
  const wasLine = !projectChanged && !wasNewPage && !wasQuickStart && !wasShelfPage && wasView === 'line' ? S.route.line : null;
  const wasHome = !projectChanged && !wasNewPage && !wasQuickStart && !wasShelfPage && wasView === 'home';
  const fromHomeLines = route.view === 'line' && wasHome && fromHomeLinesClick(from, route.line);
  const backToHomeLines = Boolean(back && wasLine && route.view === 'home' && hasHomeLinesOrigin(S.cur, wasLine));
  const fromQuickStart = Boolean(route.view === 'line' && $('#qsRoot') && qsLaunch && qsLaunch.projectId === S.cur && qsLaunch.line === route.line);
  endFlight();
  // Only a new line launched from Quick Start animates. A Task opened from All tasks, or left for it, shows at once (owner, 2026-12-17).
  const flight = fromQuickStart && typeof flightFromQuickStart === 'function' ? flightFromQuickStart(route.line) : null;
  const nextHomeLinesOrigin = route.view === 'line'
    ? (fromHomeLines ? { project:S.cur, line:route.line } : restoredHomeLinesOrigin || docBack?.homeLinesOrigin || (wasLine === route.line && hasHomeLinesOrigin(S.cur, route.line) ? { project:S.cur, line:route.line } : null))
    : null;
  closeMenu();
  if (typeof closeReviewTreePopover === 'function') closeReviewTreePopover();
  if (typeof walkOnGo === 'function') walkOnGo(route);   // the filtered list a line was opened from (line.js)
  if (S.route.view === 'line' && (route.view !== 'line' || route.line !== S.route.line)) S.panelPopped = false;
  if (route.view === 'line' && (S.route.view !== 'line' || route.line !== S.route.line)) S.lineFolded = true;
  S.route = route;
  if (route.view !== 'home') S.homeFind = null;
  S.homeLinesOrigin = nextHomeLinesOrigin;
  if (typeof setDocRouteProject === 'function') setDocRouteProject(S.cur);
  syncHash(replace, restoredOrigin || docBack?.orchestratorOrigin || null, lineOrigin || docBack?.lineOrigin || null, nextHomeLinesOrigin);
  try {
    render();
    readOpenedLine();
    if (typeof recordOpenedLine === 'function') recordOpenedLine();
    // Home opens where it was left (renderPage); only Back to a Task opened from All tasks scrolls to its row.
    if (backToHomeLines) showRow(wasLine);
    if (docBack && typeof restoreDocOriginScroll === 'function') restoreDocOriginScroll(docBack);
  } catch (error) {
    endFlight();
    throw error;
  }
  const page = $('#view > *');
  if (flight) { lastFrom = null; flight(); return; }
  // Switching projects, clicking from the sidebar, or opening a line/home outside All lines shows the page directly without zooming out.
  // Picking another file on the Docs page stays on that page, so it swaps in place too.
  const samePage = !projectChanged && wasView === 'docs' && route.view === 'docs';
  const canZoomIn = Boolean(rect && !projectChanged && !samePage && route.view !== 'line' && route.view !== 'home' && !from?.closest?.('#rail'));
  const canZoomOut = Boolean(back && !projectChanged && !samePage && lastFrom && prevRect && (docBack || (!wasLine && route.view !== 'line')));
  if (canZoomIn) {
    lastFrom = { key:from.dataset?.step || from.dataset?.line || from.dataset?.card || from.dataset?.path || from.dataset?.doc };
    zoomIn(page, rect);
    return;
  }
  if (canZoomOut) {
    const key = CSS.escape(lastFrom.key || '');
    const target = key && $(`[data-step="${key}"],[data-line="${key}"],[data-card="${key}"],[data-path="${key}"],[data-doc="${key}"]`);
    if (target) zoomOutClone(prevRect, prevNode, rectOf(target));
  }
  if (projectChanged || route.view === 'line' || route.view === 'home' || wasLine) lastFrom = null;
}
ACT['doc-back'] = () => {
  const p = project(); if (!p) return;
  const hit = typeof docBackTarget === 'function' ? docBackTarget(p, S.route.doc) : null;
  if (!hit) { go({ view:'home' }, { back:true }); return; }
  const entry = docBackTrail(p.id).pop();
  lastFrom = entry.fromKey ? { key:entry.fromKey } : null;
  if (typeof restoreDocOriginState === 'function') restoreDocOriginState(entry);
  go(entry.route, { back:true, docBack:entry });
};
