// Loading the shelf.
function flLoadShelf(p, { reset = false, more = false, preserveCount = false, redrawOnHit = true, query } = {}) {
  if (!flUseShelf(p)) return null;
  const projectId = p.id;
  const q = query || flShelfQuery(p), qKey = flShelfQueryKey(q), shelfRev = flEffectiveShelfRev(p);
  const cKey = `${projectId}|${shelfRev}|${qKey}`;
  const reqKey = flRequestKey(projectId, qKey);
  const active = FL_SHELF.inflight.get(reqKey);
  if (active) {
    if (active.revAtStart !== shelfRev) active.pendingRefresh = true;
    return active.promise;
  }
  const existing = FL_SHELF.cache.get(cKey);
  if (existing && !more && !(existing.warming && (reset || flUnusedQuery(q)))) {
    FL_SHELF.byProject.set(projectId, existing);
    FL_SHELF.byQuery.set(`${projectId}|${qKey}`, existing);
    if (redrawOnHit && $('#flBody') && project()?.id === projectId) flRedraw();
    return Promise.resolve(existing);
  }
  if (more && existing && !existing.hasMore) return Promise.resolve(existing);
  const prevSameQuery = FL_SHELF.byQuery.get(`${projectId}|${qKey}`);
  const shouldPreserve = !more && q.by !== 'kind' && Boolean(prevSameQuery?.items?.length > FL_SHELF_LIMIT) && (preserveCount || prevSameQuery.shelfRev !== shelfRev);
  const targetCount = shouldPreserve ? prevSameQuery.items.length : FL_SHELF_LIMIT;
  const offset = more && existing ? existing.nextOffset : 0;
  const flight = { promise:null, revAtStart:shelfRev, pendingRefresh:false };
  const isCurrentActive = () => {
    const curP = typeof project === 'function' ? project() : null;
    return Boolean(
      curP && curP.id === projectId &&
      flShelfQueryKey(flShelfQuery(curP)) === qKey &&
      flEffectiveShelfRev(curP) === shelfRev
    );
  };
  const page = async (start, limit) => {
    const url = flShelfUrl(p, q, start, limit);
    const data = await api(url);
    if (!data?.warming || !flUnusedQuery(q) || flight.pendingRefresh) return data;
    // Review also includes archived and deleted files. Wait for enrichment without
    // intersecting the review results with the narrower unused filter.
    if (q.usage === 'review') {
      await flLoadShelf(p, { query:{ ...q, usage:'unused' }, reset:true, redrawOnHit:false });
      if (!flUseShelf(p) || !isCurrentActive()) return null;
    }
    return flight.pendingRefresh ? null : api(url);
  };
  const run = async () => {
    if (more && existing && offset > 0) {
      const data = await page(offset, FL_SHELF_LIMIT);
      if (!data || typeof data !== 'object' || flight.pendingRefresh || (data.warming && flUnusedQuery(q))) return null;
      if (!isCurrentActive() || FL_SHELF.cache.get(cKey) !== existing) return null;
      const limit = Number(data.limit) || FL_SHELF_LIMIT;
      const incoming = Array.isArray(data.items) ? data.items : [];
      const seen = new Set(existing.items.map(it => it.key));
      for (const it of incoming) if (!seen.has(it.key)) { seen.add(it.key); existing.items.push(it); }
      const off = Number(data.offset ?? offset);
      existing.offset = off;
      existing.limit = limit;
      existing.nextOffset = off + (incoming.length || limit);
      existing.hasMore = Boolean(data.hasMore);
      if (data.total != null) existing.total = Number(data.total);
      if (data.shownTotal != null) existing.shownTotal = Number(data.shownTotal);
      if (data.shownBytes != null) existing.shownBytes = Number(data.shownBytes);
      if (data.counts) existing.counts = data.counts;
      if (data.hasFavorites != null) existing.hasFavorites = Boolean(data.hasFavorites);
      if (Array.isArray(data.canvasGroups)) existing.canvasGroups = data.canvasGroups;
      if (Array.isArray(data.sections)) existing.sections = data.sections;
      FL_SHELF.byProject.set(projectId, existing);
      FL_SHELF.byQuery.set(`${projectId}|${qKey}`, existing);
      flShelfIndex(projectId, existing);
      return existing;
    }
    const collected = [];
    const seen = new Set();
    let curOffset = 0;
    let lastData = null;
    let hasMore = false;
    while (collected.length < targetCount) {
      const remaining = targetCount - collected.length;
      const pageLimit = Math.min(FL_SHELF_PAGE_MAX, remaining);
      const data = await page(curOffset, pageLimit);
      if (!data || typeof data !== 'object' || flight.pendingRefresh || (data.warming && flUnusedQuery(q))) return null;
      const curP = typeof project === 'function' ? project() : null;
      if (curP && curP.id === projectId && flEffectiveShelfRev(curP) !== shelfRev) return null;
      lastData = data;
      const incoming = Array.isArray(data.items) ? data.items : [];
      for (const it of incoming) {
        if (!it?.key || seen.has(it.key)) continue;
        seen.add(it.key);
        collected.push(it);
      }
      const off = Number(data.offset ?? curOffset);
      const step = incoming.length || (Number(data.limit) || pageLimit);
      curOffset = off + step;
      hasMore = Boolean(data.hasMore);
      if (!hasMore || incoming.length === 0) break;
    }
    if (!lastData) return null;
    const returnedShelfRev = lastData.shelfRev != null && lastData.shelfRev !== '' ? String(lastData.shelfRev) : '';
    const effectiveReturnedRev = returnedShelfRev || shelfRev;
    const entry = {
      projectId,
      rev:lastData.rev ?? p.rev ?? '',
      shelfRev:effectiveReturnedRev,
      warming:Boolean(lastData.warming),
      qKey,
      cKey,
      query:q,
      total:Number(lastData.total) || 0,
      shownTotal:Number(lastData.shownTotal ?? lastData.total) || 0,
      shownBytes:Number(lastData.shownBytes) || 0,
      counts:lastData.counts || {},
      hasFavorites:Boolean(lastData.hasFavorites),
      canvasGroups:Array.isArray(lastData.canvasGroups) ? lastData.canvasGroups : [],
      offset:0,
      limit:Number(lastData.limit) || FL_SHELF_LIMIT,
      nextOffset:curOffset,
      hasMore,
      items:collected,
      sections:Array.isArray(lastData.sections) ? lastData.sections : null,
    };
    FL_SHELF.cache.set(cKey, entry);
    if (returnedShelfRev && returnedShelfRev !== shelfRev) {
      if (typeof noteShelfRev === 'function') noteShelfRev(projectId, returnedShelfRev, { notify:false });
      FL_SHELF.cache.set(`${projectId}|${returnedShelfRev}|${qKey}`, entry);
    }
    while (FL_SHELF.cache.size > FL_SHELF_MAX_CACHE) FL_SHELF.cache.delete(FL_SHELF.cache.keys().next().value);
    FL_SHELF.byQuery.set(`${projectId}|${qKey}`, entry);
    flShelfIndex(projectId, entry);
    const curPNow = typeof project === 'function' ? project() : null;
    const stillActive = Boolean(
      curPNow && curPNow.id === projectId &&
      flShelfQueryKey(flShelfQuery(curPNow)) === qKey &&
      (flEffectiveShelfRev(curPNow) === shelfRev || flEffectiveShelfRev(curPNow) === effectiveReturnedRev)
    );
    if (stillActive) {
      FL_SHELF.byProject.set(projectId, entry);
      if (flScrolling && $('#flBody')) flPendingRefresh = true;
      else if ($('#flBody')) {
        flRedraw();
        if (typeof fvRefresh === 'function') fvRefresh();
      }
    }
    return entry;
  };
  const req = run().catch(error => {
    if (error?.status === 404) {
      FL_SHELF.unsupported = true;
      if (typeof S !== 'undefined' && S) S.noShelfApi = true;
      FL_SHELF.cache.clear();
      FL_SHELF.byProject.clear();
      FL_SHELF.byQuery.clear();
      FL_SHELF.itemsByKey.clear();
      FL_SHELF.allSelected = null;
      if (typeof readNeeds === 'function') {
        readNeeds(p, { parts:['files'] }).then(() => { if ($('#flBody') && project()?.id === projectId) flRedraw(); }).catch(() => {});
      } else if ($('#flBody') && project()?.id === projectId) flRedraw();
    }
    return null;
  }).finally(() => {
    if (FL_SHELF.inflight.get(reqKey) !== flight) return;
    FL_SHELF.inflight.delete(reqKey);
    if (flight.pendingRefresh && !FL_SHELF.refreshTimers.has(reqKey)) flRefreshQuery(projectId, qKey);
  });
  flight.promise = req;
  FL_SHELF.inflight.set(reqKey, flight);
  return req;
}

// The tab's count: everything the page shows. The Home's lighter state has no list of files, only this count (filesShown).
const flCount = p => {
  const shelf = flUseShelf(p) ? FL_SHELF.byProject.get(p.id) : null;
  if (shelf && shelf.shelfRev === flEffectiveShelfRev(p) && Number.isFinite(shelf.total)) return shelf.total;
  return p.partial && p.filesShown !== undefined ? p.filesShown : (shelf && Number.isFinite(shelf.total) ? shelf.total : flItems(p).length);
};
const flLineMaps = new WeakMap();
function flLineMap(p) {
  const cached = flLineMaps.get(p);
  if (cached && cached.lines === p.lines && cached.landed === p.landed && cached.backlog === p.backlog) return cached.map;
  const map = new Map();
  for (const lines of [p.lines, p.landed, p.backlog]) {
    for (const line of lines || []) if (!map.has(line.id)) map.set(line.id, line);
  }
  flLineMaps.set(p, { lines:p.lines, landed:p.landed, backlog:p.backlog, map });
  return map;
}
const flLine = (p, it) => (it.line ? (flLineMap(p).get(it.line) || (it.lineTitle ? { id:it.line, title:it.lineTitle } : null)) : null);
const flMade = it => it.by && it.by !== 'you';
function flShown(p) {
  if (flUseShelf(p) && p?.partial && !(p.parts || []).includes('files')) {
    const shelf = flShelfDisplay(p);
    if (shelf) return shelf.items.flatMap(it => it.items || [it]);
  }
  const st = flState(), q = st.q.trim().toLowerCase();
  const shown = flItems(p).filter(it => (st.kind === 'all' || flGroup(it.kind) === st.kind)
    && (st.who === 'all' || (st.who === 'ai' ? flMade(it) : !flMade(it)))
    && (!st.size || (Number.isFinite(it.size) && it.size >= Number(st.size)))
    && (!st.fav || flIsFav(p, it.key))
    && (st.filter !== 'unused' || ['unlinked', 'unused'].includes(it.usage))
    && (!st.usage || (st.usage === 'review' ? ['archived', 'deleted', 'unlinked'].includes(it.usage) : it.usage === st.usage))
    && (!p.myCanvases || !S.cvGroup || it.canvas?.group === S.cvGroup)
    && (!q || `${it.title} ${flLine(p, it)?.title || ''}`.toLowerCase().includes(q)));
  return st.by === 'size' ? shown.sort((a, b) => (b.size ?? -1) - (a.size ?? -1) || a.path.localeCompare(b.path)) : shown;
}
// Pictures pasted into one line on one day are one card with a count, so All stays readable, and so are other files (a build's
// .zip, .json and logs). Pictures alone, Other, a size or Line status filter and Largest first show them one by one.
function flStacked(list) {
  const st = flState();
  if (st.by === 'size' || st.size || st.usage || st.fav || flSelected().size) return list;
  const out = [], seen = new Map();
  for (const it of list) {
    if (!(it.kind === 'picture' && st.kind !== 'picture') && !(it.kind === 'file' && st.kind !== 'other')) { out.push(it); continue; }
    const date = new Date(it.mtime), day = date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
    const key = `${it.kind}|${it.line}|${day}`, had = seen.get(key);
    if (had) { had.items.push(it); continue; }
    const stack = { ...it, key:`stack:${key}`, items:[it] };
    seen.set(key, stack); out.push(stack);
  }
  return out.map(it => (it.items?.length === 1 ? it.items[0] : it));
}
const flDay = ms => new Date(new Date(ms).toDateString()).getTime();
function flWhen(ms) {
  if (!ms) return '';
  const days = Math.round((flDay(Date.now()) - flDay(ms)) / 864e5), time = new Date(ms).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' });
  return days <= 0 ? `Today ${time}` : days === 1 ? `Yesterday ${time}` : new Date(ms).toLocaleDateString([], { day:'numeric', month:'short', ...(new Date(ms).getFullYear() !== new Date().getFullYear() ? { year:'numeric' } : {}) });
}
const flThumbClass = kind => ({ artifact:'fl-art', page:'fl-pagek', document:'fl-docs', slides:'fl-docs', meeting:'fl-meet' }[kind] || '');

// A page is drawn at desktop size, then fitted into its card. Only visible cards run their pages,
// loading at most FL_PREVIEW_LOAD_LIMIT concurrently so scrolling and painting stay smooth.
// Keep the same opaque sandbox as the viewer: a preview cannot take focus or handle a card click.
const flPreviews = new Map(), flPreviewPending = new Set(), flPreviewLoading = new Set(), flPreviewFits = new Set();
const FL_PREVIEW_LOAD_LIMIT = 2;
const flPreviewsPaused = () => Boolean(document.hidden || (typeof fvShown === 'function' && fvShown()));
const flPreviewBusy = () => Boolean(flPreviewLoading.size || flPreviewPending.size);
let flPreviewIntersection = null, flPreviewResize = null, flPreviewDOM = null;
let flPreviewScheduled = false, flPreviewFitScheduled = false;
function flPreviewMeasure(el) {
  const scale = el.clientWidth / 1280;
  return scale ? { scale, height:Math.max(720, Math.ceil(el.clientHeight / scale)) } : null;
}
function flPreviewFit(frame, fit) {
  if (!fit) return;
  frame.style.transform = `scale(${fit.scale})`;
  frame.style.height = `${fit.height}px`;
}
function flPreviewFitBatch() {
  flPreviewFitScheduled = false;
  if (flScrolling) return;
  const sizes = [];
  for (const el of flPreviewFits) {
    const state = flPreviews.get(el);
    if (state?.frame && state.visible && el.isConnected && !flPreviewsPaused()) sizes.push([state.frame, flPreviewMeasure(el)]);
  }
  flPreviewFits.clear();
  for (const [frame, fit] of sizes) flPreviewFit(frame, fit);
}
function flPreviewScheduleFit() {
  if (flScrolling || flPreviewFitScheduled || !flPreviewFits.size) return;
  if (typeof requestAnimationFrame !== 'function') { flPreviewFitBatch(); return; }
  flPreviewFitScheduled = true;
  requestAnimationFrame(flPreviewFitBatch);
}
function flPreviewClearLoad(state, frame) {
  if (state.loadTimer != null && typeof clearTimeout === 'function') clearTimeout(state.loadTimer);
  state.loadTimer = null;
  flPreviewLoading.delete(frame);
}
function flPreviewMark(el, status) {
  if (el?.hasAttribute('data-preview-state')) el.dataset.previewState = status;
}
function flPreviewRemove(state) {
  if (!state.frame) return;
  flPreviewClearLoad(state, state.frame);
  if (!state.failed) flPreviewMark(state.frame.parentElement, 'loading');
  state.frame.remove();
  state.frame = null;
}
