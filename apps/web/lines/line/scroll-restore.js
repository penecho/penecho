// Scroll memory and layout-stable scroll holds for Task pages (#lpScroll) and Run detail panels (#lppScroll).
// Leaving a Task or Run panel remembers where you were (in memory and localStorage); returning within LINE_SCROLL_STALE_MS restores
// that exact place across async hydration, and returning after it goes stale falls back to the latest position.
const LINE_SCROLL_STALE_MS = 30 * 60 * 1000;
const LINE_SCROLL_BOTTOM_THRESHOLD = 48;
const LINE_SCROLL_STORE_KEY = 'penecho-line-scroll-v1';
const LINE_SCROLL_MAX_LINES = 80;
const LINE_SCROLL_MAX_RUNS = 120;
const LINE_BOTTOM_INPUTS = ['wheel', 'touchstart', 'pointerdown'];
const lineScrollMem = new Map();
const runScrollMem = new Map();
let scrollMemLoaded = false;
let mountedLine = null;
let lineBottomHold = null;
let lineRestoreHold = null;
let panelScrollHold = null;

function isScrollMemoryFresh(entry, now = Date.now()) {
  if (!entry || !Number.isFinite(entry.savedAt)) return false;
  const age = now - entry.savedAt;
  return age >= 0 && age < LINE_SCROLL_STALE_MS;
}
function lineScrollKey(pId, lId) { return pId && lId ? `${pId}:${lId}` : ''; }
function runScrollKey(pId, lId, sId) { return pId && lId && sId ? `${pId}:${lId}:${sId}` : ''; }
function loadScrollMemoryOnce() {
  if (scrollMemLoaded) return;
  scrollMemLoaded = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = JSON.parse(localStorage.getItem(LINE_SCROLL_STORE_KEY) || 'null');
    if (!raw || raw.v !== 1) return;
    const now = Date.now();
    if (Array.isArray(raw.lines)) {
      for (const [k, v] of raw.lines) if (typeof k === 'string' && isScrollMemoryFresh(v, now)) lineScrollMem.set(k, v);
    }
    if (Array.isArray(raw.runs)) {
      for (const [k, v] of raw.runs) if (typeof k === 'string' && isScrollMemoryFresh(v, now)) runScrollMem.set(k, v);
    }
  } catch { /* Ignore unavailable or malformed scroll cache. */ }
}
function pruneScrollMap(map, limit, now = Date.now()) {
  for (const [k, v] of map) if (!isScrollMemoryFresh(v, now)) map.delete(k);
  if (map.size <= limit) return;
  const entries = [...map.entries()].sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
  map.clear();
  for (const [k, v] of entries.slice(0, limit)) map.set(k, v);
}
function flushScrollMemory() {
  if (typeof localStorage === 'undefined') return;
  loadScrollMemoryOnce();
  const now = Date.now();
  pruneScrollMap(lineScrollMem, LINE_SCROLL_MAX_LINES, now);
  pruneScrollMap(runScrollMem, LINE_SCROLL_MAX_RUNS, now);
  try {
    localStorage.setItem(LINE_SCROLL_STORE_KEY, JSON.stringify({
      v:1,
      lines:[...lineScrollMem.entries()],
      runs:[...runScrollMem.entries()],
    }));
  } catch { /* Ignore storage quota or private mode errors. */ }
}
function getFreshLineScroll(pId, lId, now = Date.now()) {
  loadScrollMemoryOnce();
  const key = lineScrollKey(pId, lId);
  if (!key) return null;
  const entry = lineScrollMem.get(key);
  if (!entry) return null;
  if (!isScrollMemoryFresh(entry, now)) { lineScrollMem.delete(key); return null; }
  return entry;
}
function getRawRunScroll(pId, lId, sId) {
  loadScrollMemoryOnce();
  const key = runScrollKey(pId, lId, sId);
  return key ? (runScrollMem.get(key) || null) : null;
}
function getFreshRunScroll(pId, lId, sId, now = Date.now()) {
  const entry = getRawRunScroll(pId, lId, sId);
  if (!entry) return null;
  if (!isScrollMemoryFresh(entry, now)) {
    const key = runScrollKey(pId, lId, sId);
    if (key) runScrollMem.delete(key);
    return null;
  }
  return entry;
}
function getFreshRunTabScroll(pId, lId, sId, tab, now = Date.now()) {
  const entry = getFreshRunScroll(pId, lId, sId, now);
  const tabEntry = entry?.tabs?.[tab];
  return tabEntry && isScrollMemoryFresh(tabEntry, now) ? tabEntry : null;
}
function isLineScrollHeld(box = $('#lpScroll')) {
  return Boolean((lineBottomHold && (!box || lineBottomHold.box === box)) || (lineRestoreHold && (!box || lineRestoreHold.box === box)));
}
function isLineRestoringScroll(box = $('#lpScroll')) {
  return Boolean(lineRestoreHold && (!box || lineRestoreHold.box === box));
}
function nudgeLineScrollHold(box = $('#lpScroll')) {
  if (lineBottomHold && (!box || lineBottomHold.box === box)) lineBottomHold.schedule?.();
  else if (lineRestoreHold && (!box || lineRestoreHold.box === box)) lineRestoreHold.schedule?.();
}
function stopLineRestore() {
  const hold = lineRestoreHold;
  if (!hold) return;
  lineRestoreHold = null;
  if (hold.frame != null) cancelAnimationFrame(hold.frame);
  if (hold.expireTimer) clearTimeout(hold.expireTimer);
  hold.observer?.disconnect();
  hold.box.removeEventListener('scroll', hold.onScroll);
  hold.box.removeEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) hold.box.removeEventListener(type, stopLineBottom, true);
  document.removeEventListener('keydown', stopLineBottom, true);
}
function stopLineBottom() {
  stopLineRestore();
  const hold = lineBottomHold;
  if (!hold) return;
  lineBottomHold = null;
  if (hold.frame != null) cancelAnimationFrame(hold.frame);
  hold.observer?.disconnect();
  hold.box.removeEventListener('scroll', hold.onScroll);
  hold.box.removeEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) hold.box.removeEventListener(type, stopLineBottom, true);
  document.removeEventListener('keydown', stopLineBottom, true);
}
function showLineBottom(box = $('#lpScroll')) {
  if (!box) return;
  stopLineBottom();
  const hold = { box, top:box.scrollTop, height:0, viewport:0, frame:null, observer:null };
  lineBottomHold = hold;
  const sizeChanged = () => box.scrollHeight !== hold.height || box.clientHeight !== hold.viewport;
  const pin = () => {
    hold.height = box.scrollHeight;
    hold.viewport = box.clientHeight;
    box.scrollTop = Math.max(0, hold.height - hold.viewport);
    hold.top = box.scrollTop;
    if (typeof spyAskMap === 'function') spyAskMap();
  };
  const pinAfterLayout = () => { if (lineBottomHold === hold && sizeChanged()) pin(); };
  hold.schedule = () => {
    if (hold.frame != null) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      pinAfterLayout();
    });
  };
  hold.onScroll = () => {
    // Chromium can adjust scrollTop for an anchor before delivering the resize notification.
    if (sizeChanged()) pin();
    else if (Math.abs(box.scrollTop - hold.top) > 2) stopLineBottom();
  };
  hold.onLoad = e => { if (e.target.tagName === 'IMG') hold.schedule(); };
  pin();
  box.addEventListener('scroll', hold.onScroll, { passive:true });
  box.addEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) box.addEventListener(type, stopLineBottom, { capture:true, passive:true });
  document.addEventListener('keydown', stopLineBottom, true);
  if (typeof ResizeObserver === 'function') {
    hold.observer = new ResizeObserver(pinAfterLayout);
    for (const host of [box, $('#lpTasks', box), $('#lpThread', box)]) if (host) hold.observer.observe(host);
  }
  hold.schedule();
}
function scrollerZoomFactor(el) {
  try {
    const raw = el && typeof getComputedStyle === 'function' ? String(getComputedStyle(el)?.zoom || '').trim() : '';
    const v = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
    return Number.isFinite(v) && v > 0 ? v : 1;
  } catch { return 1; }
}
function computeLineAnchor(box) {
  if (!box || typeof box.getBoundingClientRect !== 'function') return null;
  const rectOf = node => (typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect());
  const boxRect = rectOf(box);
  if (!boxRect || !(boxRect.height > 0)) return null;
  const zoom = scrollerZoomFactor(box);
  const feed = $('#lpTasks', box);
  const candidates = feed && !feed.hidden
    ? $$('.lt-groups > [id], .lt-standalone[id]', feed)
    : $$('#lpThread [id^="item-"]', box);
  for (const el of candidates) {
    const r = rectOf(el);
    if (!r || !(r.height > 0)) continue;
    if (r.bottom > boxRect.top + 16) {
      return { type:feed && !feed.hidden ? 'task' : 'item', id:el.id, offset:(r.top - boxRect.top) / zoom };
    }
  }
  return null;
}
function resolveLineAnchorTop(box, anchor) {
  if (!box || !anchor?.id || typeof document === 'undefined') return null;
  const el = document.getElementById(anchor.id);
  if (!el || !box.contains(el)) return null;
  const rectOf = node => (typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect());
  const boxRect = rectOf(box), elRect = rectOf(el);
  if (!boxRect || !elRect || !(boxRect.height > 0) || !(elRect.height > 0)) return null;
  const zoom = scrollerZoomFactor(box);
  return Math.max(0, (elRect.top - boxRect.top) / zoom + box.scrollTop - (Number(anchor.offset) || 0));
}
function restoreLineScrollPosition(box = $('#lpScroll'), saved = null) {
  if (!box || !saved) return false;
  if (saved.atBottom) {
    showLineBottom(box);
    return true;
  }
  stopLineBottom();
  const hold = { box, saved, top:box.scrollTop, height:0, viewport:0, frame:null, observer:null, expireTimer:0 };
  lineRestoreHold = hold;
  const sizeChanged = () => box.scrollHeight !== hold.height || box.clientHeight !== hold.viewport;
  const targetTop = () => {
    const anchored = resolveLineAnchorTop(box, saved.anchor);
    if (anchored != null) return anchored;
    return Math.max(0, Number(saved.top) || 0);
  };
  const armExpire = () => {
    if (hold.expireTimer || typeof setTimeout !== 'function') return;
    hold.expireTimer = setTimeout(() => { if (lineRestoreHold === hold) stopLineRestore(); }, 4000);
  };
  const apply = () => {
    const want = targetTop();
    const h = Number(box.scrollHeight), v = Number(box.clientHeight);
    hold.height = box.scrollHeight;
    hold.viewport = box.clientHeight;
    const bounded = Number.isFinite(h) && Number.isFinite(v) && (h > 0 || v > 0);
    const max = bounded ? Math.max(0, h - v) : want;
    const next = Math.min(want, max);
    box.scrollTop = next;
    hold.top = box.scrollTop;
    if (max >= want - 2 && Math.abs(box.scrollTop - want) <= 2) armExpire();
    if (typeof spyLine === 'function') spyLine();
    if (typeof spyAskMap === 'function') spyAskMap();
  };
  const applyAfterLayout = () => { if (lineRestoreHold === hold && sizeChanged()) apply(); };
  hold.schedule = () => {
    if (hold.frame != null) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      if (lineRestoreHold === hold) apply();
    });
  };
  hold.onScroll = () => {
    if (sizeChanged()) apply();
    else if (Math.abs(box.scrollTop - hold.top) > 2) stopLineRestore();
  };
  hold.onLoad = e => { if (e.target.tagName === 'IMG') hold.schedule(); };
  apply();
  box.addEventListener('scroll', hold.onScroll, { passive:true });
  box.addEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) box.addEventListener(type, stopLineBottom, { capture:true, passive:true });
  document.addEventListener('keydown', stopLineBottom, true);
  if (typeof ResizeObserver === 'function') {
    hold.observer = new ResizeObserver(applyAfterLayout);
    for (const host of [box, $('#lpTasks', box), $('#lpThread', box)]) if (host) hold.observer.observe(host);
  }
  hold.schedule();
  return true;
}
function isPanelScrollHeld(scroller = $('#lppScroll')) {
  return Boolean(panelScrollHold && (!scroller || panelScrollHold.scroller === scroller));
}
function isPanelBottomHeld(scroller = $('#lppScroll')) {
  return Boolean(panelScrollHold && panelScrollHold.mode === 'bottom' && (!scroller || panelScrollHold.scroller === scroller));
}
function isPanelRestoringScroll(scroller = $('#lppScroll')) {
  return Boolean(panelScrollHold && panelScrollHold.mode === 'restore' && (!scroller || panelScrollHold.scroller === scroller));
}
function nudgePanelScrollHold(scroller = $('#lppScroll')) {
  if (panelScrollHold && (!scroller || panelScrollHold.scroller === scroller)) panelScrollHold.nudge?.();
}
function stopPanelScrollHold() {
  const hold = panelScrollHold;
  if (!hold) return;
  panelScrollHold = null;
  if (hold.frame != null) cancelAnimationFrame(hold.frame);
  if (hold.expireTimer) clearTimeout(hold.expireTimer);
  hold.observer?.disconnect();
  hold.scroller.removeEventListener('scroll', hold.onScroll);
  hold.scroller.removeEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) hold.scroller.removeEventListener(type, stopPanelScrollHold, true);
  document.removeEventListener('keydown', stopPanelScrollHold, true);
}
function showPanelBottom(scroller = $('#lppScroll')) {
  if (!scroller) return;
  stopPanelScrollHold();
  const hold = { mode:'bottom', scroller, top:scroller.scrollTop, height:0, viewport:0, frame:null, observer:null, expireTimer:0, settleFrames:0 };
  panelScrollHold = hold;
  const sizeChanged = () => scroller.scrollHeight !== hold.height || scroller.clientHeight !== hold.viewport;
  const pin = () => {
    const prevHeight = hold.height;
    hold.height = scroller.scrollHeight;
    hold.viewport = scroller.clientHeight;
    scroller.scrollTop = Math.max(0, hold.height - hold.viewport);
    hold.top = scroller.scrollTop;
    // content-visibility: auto on .act-rows > * materializes real heights as rows enter the viewport;
    // follow up for a few animation frames while scrollHeight continues growing so we always land at the true bottom.
    if (hold.height !== prevHeight && hold.settleFrames < 12) {
      hold.settleFrames += 1;
      hold.schedule();
    }
  };
  const pinAfterLayout = () => { if (panelScrollHold === hold && sizeChanged()) pin(); };
  hold.schedule = () => {
    if (hold.frame != null) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      if (panelScrollHold === hold && sizeChanged()) pin();
    });
  };
  hold.nudge = () => {
    if (panelScrollHold !== hold) return;
    hold.settleFrames = 0;
    pin();
    hold.schedule();
  };
  hold.onScroll = () => {
    if (sizeChanged()) pin();
    else if (Math.abs(scroller.scrollTop - hold.top) > 2) stopPanelScrollHold();
  };
  hold.onLoad = e => { if (e.target.tagName === 'IMG') hold.nudge(); };
  pin();
  scroller.addEventListener('scroll', hold.onScroll, { passive:true });
  scroller.addEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) scroller.addEventListener(type, stopPanelScrollHold, { capture:true, passive:true });
  document.addEventListener('keydown', stopPanelScrollHold, true);
  if (typeof ResizeObserver === 'function') {
    hold.observer = new ResizeObserver(pinAfterLayout);
    for (const host of [scroller, $('#lppRows', scroller), $('#lppResult', scroller)]) if (host) hold.observer.observe(host);
  }
  hold.schedule();
}
function computePanelAnchor(scroller, tab) {
  if (!scroller || tab !== 'steps' || typeof scroller.getBoundingClientRect !== 'function') return null;
  const rowsHost = $('#lppRows .act-rows', scroller);
  if (!rowsHost) return null;
  const rectOf = node => (typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect());
  const scrollerRect = rectOf(scroller);
  if (!scrollerRect || !(scrollerRect.height > 0)) return null;
  const zoom = scrollerZoomFactor(scroller);
  const children = [...rowsHost.children];
  for (let i = 0; i < children.length; i++) {
    const el = children[i], r = rectOf(el);
    if (!r || !(r.height > 0)) continue;
    if (r.bottom > scrollerRect.top + 12) {
      const offset = (r.top - scrollerRect.top) / zoom;
      if (el.dataset?.row) return { type:'act-row', row:el.dataset.row, offset };
      if (el.dataset?.group) return { type:'act-group', group:el.dataset.group, offset };
      return { type:'act-index', index:i, offset };
    }
  }
  return null;
}
function resolvePanelAnchorTop(scroller, anchor) {
  if (!scroller || !anchor) return null;
  const rowsHost = $('#lppRows .act-rows', scroller);
  if (!rowsHost) return null;
  let el = null;
  if (anchor.type === 'act-row' && anchor.row) {
    const escRow = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(anchor.row) : anchor.row;
    el = rowsHost.querySelector(`[data-row="${escRow}"]`);
  } else if (anchor.type === 'act-group' && anchor.group) {
    const escGrp = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(anchor.group) : anchor.group;
    el = rowsHost.querySelector(`[data-group="${escGrp}"]`);
  } else if (anchor.type === 'act-index' && Number.isInteger(anchor.index)) {
    el = rowsHost.children[anchor.index] || null;
  }
  if (!el) return null;
  const rectOf = node => (typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect());
  const scrollerRect = rectOf(scroller), elRect = rectOf(el);
  if (!scrollerRect || !elRect || !(scrollerRect.height > 0) || !(elRect.height > 0)) return null;
  const zoom = scrollerZoomFactor(scroller);
  return Math.max(0, (elRect.top - scrollerRect.top) / zoom + scroller.scrollTop - (Number(anchor.offset) || 0));
}
function restorePanelScrollPosition(scroller = $('#lppScroll'), saved = null) {
  if (!scroller || !saved) return false;
  if (saved.atBottom) {
    showPanelBottom(scroller);
    return true;
  }
  stopPanelScrollHold();
  const hold = { mode:'restore', scroller, saved, top:scroller.scrollTop, height:0, viewport:0, frame:null, observer:null, expireTimer:0 };
  panelScrollHold = hold;
  const sizeChanged = () => scroller.scrollHeight !== hold.height || scroller.clientHeight !== hold.viewport;
  const targetTop = () => {
    const anchored = resolvePanelAnchorTop(scroller, saved.anchor);
    if (anchored != null) return anchored;
    return Math.max(0, Number(saved.top) || 0);
  };
  const armExpire = () => {
    if (hold.expireTimer || typeof setTimeout !== 'function') return;
    hold.expireTimer = setTimeout(() => { if (panelScrollHold === hold) stopPanelScrollHold(); }, 4000);
  };
  const apply = () => {
    const want = targetTop();
    const h = Number(scroller.scrollHeight), v = Number(scroller.clientHeight);
    hold.height = scroller.scrollHeight;
    hold.viewport = scroller.clientHeight;
    const bounded = Number.isFinite(h) && Number.isFinite(v) && (h > 0 || v > 0);
    const max = bounded ? Math.max(0, h - v) : want;
    const next = Math.min(want, max);
    scroller.scrollTop = next;
    hold.top = scroller.scrollTop;
    if (max >= want - 2 && Math.abs(scroller.scrollTop - want) <= 2) armExpire();
  };
  const applyAfterLayout = () => { if (panelScrollHold === hold && sizeChanged()) apply(); };
  hold.schedule = () => {
    if (hold.frame != null) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      if (panelScrollHold === hold) apply();
    });
  };
  hold.nudge = () => {
    if (panelScrollHold !== hold) return;
    apply();
    hold.schedule();
  };
  hold.onScroll = () => {
    if (sizeChanged()) apply();
    else if (Math.abs(scroller.scrollTop - hold.top) > 2) stopPanelScrollHold();
  };
  hold.onLoad = e => { if (e.target.tagName === 'IMG') hold.nudge(); };
  apply();
  scroller.addEventListener('scroll', hold.onScroll, { passive:true });
  scroller.addEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) scroller.addEventListener(type, stopPanelScrollHold, { capture:true, passive:true });
  document.addEventListener('keydown', stopPanelScrollHold, true);
  if (typeof ResizeObserver === 'function') {
    hold.observer = new ResizeObserver(applyAfterLayout);
    for (const host of [scroller, $('#lppRows', scroller), $('#lppResult', scroller)]) if (host) hold.observer.observe(host);
  }
  hold.schedule();
  return true;
}
function captureLineScrollNow(pId, lId, { includeAnchor = false, flush = false } = {}) {
  const box = $('#lpScroll');
  if (!box || !pId || !lId) return null;
  loadScrollMemoryOnce();
  const key = lineScrollKey(pId, lId);
  const now = Date.now();
  const list = $('#lpList');
  if (isLineRestoringScroll(box)) {
    const prev = lineScrollMem.get(key);
    if (prev) {
      prev.savedAt = now;
      if (list) prev.listTop = list.scrollTop || 0;
      if (flush) flushScrollMemory();
      return prev;
    }
  }
  const hasOverflow = box.scrollHeight > box.clientHeight + 2;
  const atBottom = Boolean(lineBottomHold && lineBottomHold.box === box)
    || !hasOverflow
    || (box.scrollHeight - box.scrollTop - box.clientHeight <= LINE_SCROLL_BOTTOM_THRESHOLD);
  const entry = {
    top:Math.max(0, box.scrollTop || 0),
    listTop:list ? Math.max(0, list.scrollTop || 0) : 0,
    atBottom,
    anchor:includeAnchor && !atBottom && box.scrollTop > 0 ? computeLineAnchor(box) : (lineScrollMem.get(key)?.anchor || null),
    savedAt:now,
  };
  if (atBottom) entry.anchor = null;
  lineScrollMem.set(key, entry);
  if (flush) flushScrollMemory();
  return entry;
}
function capturePanelScrollNow(pId, lId, sId, { tab = '', includeAnchor = false, flush = false } = {}) {
  const scroller = $('#lppScroll');
  if (!scroller || !pId || !lId || !sId) return null;
  loadScrollMemoryOnce();
  const activeTab = tab || scroller.getAttribute('data-htab') || 'result';
  const key = runScrollKey(pId, lId, sId);
  const now = Date.now();
  const prev = runScrollMem.get(key) || { tab:activeTab, savedAt:now, tabs:{} };
  prev.tab = activeTab;
  prev.savedAt = now;
  prev.tabs ||= {};
  if (isPanelRestoringScroll(scroller)) {
    const existingTab = prev.tabs[activeTab];
    if (existingTab) {
      existingTab.savedAt = now;
      runScrollMem.set(key, prev);
      if (flush) flushScrollMemory();
      return prev;
    }
  }
  const hasOverflow = scroller.scrollHeight > scroller.clientHeight + 2;
  const atBottom = activeTab === 'steps' && (
    Boolean(isPanelBottomHeld(scroller))
    || (hasOverflow && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= LINE_SCROLL_BOTTOM_THRESHOLD)
  );
  const tabEntry = {
    top:Math.max(0, scroller.scrollTop || 0),
    atBottom,
    anchor:includeAnchor && !atBottom && scroller.scrollTop > 0 ? computePanelAnchor(scroller, activeTab) : (prev.tabs[activeTab]?.anchor || null),
    savedAt:now,
  };
  if (atBottom) tabEntry.anchor = null;
  prev.tabs[activeTab] = tabEntry;
  runScrollMem.set(key, prev);
  if (flush) flushScrollMemory();
  return prev;
}
function captureMountedLineScroll({ includeAnchor = false, flush = false } = {}) {
  if (!mountedLine || !$('#linePage')) return;
  const { projectId, lineId } = mountedLine;
  captureLineScrollNow(projectId, lineId, { includeAnchor, flush:false });
  const stepId = $('#lpPanel')?.dataset?.step || S.lineSel?.id || '';
  if (stepId && !$('#lpPanel')?.hidden) capturePanelScrollNow(projectId, lineId, stepId, { includeAnchor, flush:false });
  if (flush) flushScrollMemory();
}
function bindPanelScrollTracking(p, l, s, scroller) {
  if (!scroller || !p || !l || !s) return;
  scroller.addEventListener('scroll', () => {
    if (isPanelRestoringScroll(scroller)) return;
    capturePanelScrollNow(p.id, l.id, s.id, { includeAnchor:false, flush:false });
  }, { passive:true });
}
function panelRowsScrollState(scroller) {
  const restoring = isPanelRestoringScroll(scroller);
  const prevTop = scroller ? scroller.scrollTop : 0;
  const stick = Boolean(scroller && !restoring && (isPanelBottomHeld(scroller) || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120));
  return { scroller, restoring, prevTop, stick };
}
function applyPanelRowsScroll(state, live, { restorePrev = false } = {}) {
  const { scroller, restoring, prevTop, stick } = state || {};
  if (!scroller) return;
  if (restoring) nudgePanelScrollHold(scroller);
  else if (live && stick) showPanelBottom(scroller);
  else if (restorePrev && prevTop) scroller.scrollTop = prevTop;
}
