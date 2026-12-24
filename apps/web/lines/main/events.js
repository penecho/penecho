// Word from the server that something changed.
// Routing, global events, and the poll that keeps the page in step with the folder.
const VIEWS = { bots:() => typeof BotsPage !== 'undefined' ? BotsPage.page() : '', home:homeHTML, 'code-map':p => codeMapPageHTML(p), 'task-map':(p, r) => window.CodeMapImpact?.taskMapHTML ? window.CodeMapImpact.taskMapHTML(p, r) : homeHTML(p, r), topics:(p, r) => topicsPageHTML(p, r), files:canvasesHTML, canvases:canvasesHTML, stats:statsHTML, orchestrator:(p, r) => orchestratorHTML(p, r), docs:(p, r) => typeof docsHTML === 'function' ? docsHTML(p, r) : typeof memoryHTML === 'function' ? memoryHTML(p, r) : homeHTML(p, r), memory:memoryHTML, vault:vaultHTML, find:findHTML, archive:archiveHTML, deleted:deletedHTML, settings:settingsHTML, line:lineHTML, newline:newLineHTML, doc:docHTML, markup:markupHTML, schedules:(p, r) => schedulesPageHTML(p, r), challengers:(p, r) => challengersPageHTML(p, r), skills:(p, r) => skillsPageHTML(p, r), 'ui-designs':(p, r) => typeof uiDesignsPageHTML === 'function' ? uiDesignsPageHTML(p, r) : homeHTML(p, r), slides:(p, r) => typeof slidesPageHTML === 'function' ? slidesPageHTML(p, r) : homeHTML(p, r), personal:(p, r) => typeof personalPageHTML === 'function' ? personalPageHTML(p, r) : homeHTML(p, r), workflows:(p, r) => typeof workflowsPageHTML === 'function' ? workflowsPageHTML(p, r) : skillsPageHTML(p, r), playbooks:(p, r) => typeof workflowsPageHTML === 'function' ? workflowsPageHTML(p, r) : skillsPageHTML(p, r) };
// Hidden on a computer (hosted.js ORCH_PAGE): no link, saved page or button reaches it, every route to it opens Home instead.
if (typeof orchPageHidden === 'function' && orchPageHidden()) delete VIEWS.orchestrator;
const FULLSCREEN = new Set(['markup']);
const POLL_MS = 2000, LIST_MS = 15000, ACTIVITY_MS = 1200, TELEMETRY_MS = 1500;
const SSE_FALLBACK_POLL_MS = 15000, SSE_FALLBACK_ACTIVITY_MS = 10000, SSE_FALLBACK_TELEMETRY_MS = 10000;
let sseSource = null, sseConnected = false, sseRetryTimer = 0, sseRetryMs = 1500, ssePollTimer = 0, ssePollPending = false;
let sseActivityTimer = 0;
let sseLastPollAt = 0, sseLastActivityAt = 0, sseLastTelemetryAt = 0;

function triggerSsePoll() {
  if (document.hidden) return;
  if (polling) { ssePollPending = true; return; }
  if (ssePollTimer) return;
  ssePollTimer = setTimeout(() => {
    ssePollTimer = 0;
    if (polling) { ssePollPending = true; return; }
    sseLastPollAt = Date.now();
    void poll();
  }, 40);
}

// Instant single-line sync when workflow selection settles on the currently open Task Detail page (no-op for any other page or Task).
function syncVisibleLineWorkflow(pid, slug) {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || S.noLineOpenApi || document.hidden || underCanvas()
    || (typeof EMBED !== 'undefined' && EMBED?.paused) || S.newPage || S.quickStart || S.shelfPage) return false;
  if (!pid || !slug || S.cur !== pid || S.route?.view !== 'line' || !S.route.line) return false;
  const curP = project(pid);
  if (!curP || curP.provisional || typeof openLineFast !== 'function') return false;
  const routeId = S.route.line;
  const visibleLine = lineById(curP, routeId);
  const resolvedRouteId = typeof savedId === 'function' ? savedId(routeId) : routeId;
  const matches = Boolean(
    (visibleLine && (visibleLine.slug === slug || visibleLine.id === slug))
    || routeId === slug
    || resolvedRouteId === slug
  );
  if (!matches) return false;
  const targetId = visibleLine?.id || routeId;
  if (typeof isSaving === 'function' && isSaving(targetId)) return false;
  void openLineFast(curP, slug, { fast:true, fresh:true }).then(changed => {
    if (changed && S.cur === pid && S.route?.view === 'line'
      && (S.route.line === targetId || S.route.line === slug)
      && !S.newPage && !S.quickStart && !S.shelfPage) {
      refreshAfterChange();
    }
  }, error => {
    if ((error?.status === 404 && error?.code !== 'NOT_FOUND') || error?.status === 405 || error?.status === 400) S.noLineOpenApi = true;
  });
  return true;
}

function connectEventBus() {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || typeof EventSource !== 'function') return;
  if (sseSource) return;
  try {
    const es = new EventSource('/api/lines/events');
    sseSource = es;
    const parseData = e => { try { return JSON.parse(e?.data || '{}'); } catch { return {}; } };
    const onStateEvent = e => {
      const data = parseData(e);
      if (typeof BotsPage !== 'undefined') BotsPage.projectChanged?.(data.projectId || S.cur);
      if (data.projectId && S.cur && data.projectId !== S.cur) return;
      triggerSsePoll();
    };
    es.addEventListener('ready', () => {
      // Boot has just read the project. Start the safety interval here so
      // the first 2s tick doesn't race /open and replace its lifecycle.
      sseLastPollAt ||= Date.now();
      sseConnected = true;
      sseRetryMs = 1500;
    });
    es.addEventListener('open', () => {
      sseConnected = true;
      sseRetryMs = 1500;
    });
    es.addEventListener('bot-message', () => { if (typeof BotsPage !== 'undefined') BotsPage.refresh(); });
    es.addEventListener('project-changed', onStateEvent);
    for (const type of ['code-map-job', 'code-map-updated', 'code-map-live']) es.addEventListener(type, e => window.CodeMapUI?.onEvent(type, e.data));
    es.addEventListener('line-updated', e => {
      const data = parseData(e);
      if (typeof BotsPage !== 'undefined') BotsPage.projectChanged?.(data.projectId || S.cur);
      if (data.projectId && S.cur && data.projectId !== S.cur) return;
      const slug = String(data.slug || '').trim();
      if (data.workflowSync && slug) {
        syncVisibleLineWorkflow(data.projectId || S.cur, slug);
        return;
      }
      triggerSsePoll();
    });
    es.addEventListener('activity', e => {
      const data = parseData(e);
      if (data.projectId && S.cur && data.projectId !== S.cur) return;
      // One trailing read per window, even when many Tasks stream at once.
      if (document.hidden || sseActivityTimer) return;
      sseActivityTimer = setTimeout(() => {
        sseActivityTimer = 0;
        if (document.hidden) return;
        if (!shouldSkipPollActivity()) {
          sseLastActivityAt = Date.now();
          void pollActivity();
        }
        sseLastTelemetryAt = Date.now();
        void pollTelemetry();
      }, 450);
    });
    es.onerror = () => {
      sseConnected = false;
      try { es.close(); } catch {}
      if (sseSource === es) sseSource = null;
      if (!sseRetryTimer) {
        const delay = sseRetryMs;
        sseRetryMs = Math.min(30000, Math.round(sseRetryMs * 1.8));
        sseRetryTimer = setTimeout(() => { sseRetryTimer = 0; connectEventBus(); }, delay);
      }
    };
  } catch {
    sseConnected = false;
    sseSource = null;
  }
}

function disconnectEventBus() {
  sseConnected = false;
  if (sseRetryTimer) { clearTimeout(sseRetryTimer); sseRetryTimer = 0; }
  if (sseActivityTimer) { clearTimeout(sseActivityTimer); sseActivityTimer = 0; }
  if (ssePollTimer) { clearTimeout(ssePollTimer); ssePollTimer = 0; }
  if (sseSource) { try { sseSource.close(); } catch {} sseSource = null; }
}
