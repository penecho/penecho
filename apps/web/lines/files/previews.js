// Small live previews, a few at a time.
function flPreviewCreate(el, state, fit) {
  if (state.frame) return;
  const frame = document.createElement('iframe');
  frame.className = 'fl-page-frame';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('allow', "focus-without-user-activation 'none'");
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Page preview';
  frame.referrerPolicy = 'no-referrer';
  flPreviewFit(frame, fit);
  // Load is only a reveal signal: an opaque frame cannot report whether its page rendered successfully.
  frame.addEventListener('load', () => {
    flPreviewClearLoad(state, frame);
    if (state.frame !== frame) return;
    if (flScrolling) state.ready = true;
    else {
      frame.classList.add('is-ready');
      flPreviewMark(el, 'ready');
    }
    flPreviewSchedule();
  }, { once:true });
  frame.addEventListener('error', () => {
    flPreviewClearLoad(state, frame);
    if (state.frame !== frame) return;
    state.failed = true;
    flPreviewMark(el, 'failed');
    if (!flScrolling) flPreviewRemove(state);
    flPreviewSchedule();
  }, { once:true });
  state.url = el.dataset.pageUrl || '';
  frame._pageUrl = state.url;
  state.frame = frame;
  state.ready = state.failed = false;
  flPreviewMark(el, 'loading');
  if (typeof setTimeout === 'function') {
    flPreviewLoading.add(frame);
    state.loadTimer = setTimeout(() => {
      state.loadTimer = null;
      if (flPreviewLoading.delete(frame)) {
        flPreviewMark(el, 'failed');
        flPreviewSchedule();
      }
    }, 4000);
  }
  frame.src = state.url;
  el.append(frame);
}
function flPreviewSchedule() {
  if (flScrolling || flPreviewsPaused() || flPreviewScheduled || !flPreviewPending.size || flPreviewLoading.size >= FL_PREVIEW_LOAD_LIMIT) return;
  flPreviewScheduled = true;
  const load = () => {
    flPreviewScheduled = false;
    if (flScrolling || flPreviewsPaused()) return;
    const batch = [], slots = FL_PREVIEW_LOAD_LIMIT - flPreviewLoading.size;
    // Avoid firing duplicate concurrent fetches for the same URL (e.g. thread + panel cards): once the first finishes,
    // the second hits the browser's immutable /page/ cache immediately.
    const loadingUrls = new Set();
    for (const f of flPreviewLoading) if (f._pageUrl) loadingUrls.add(f._pageUrl);
    for (const el of flPreviewPending) {
      if (batch.length >= slots) break;
      const state = flPreviews.get(el);
      if (!state?.visible || state.frame || !el.isConnected) { flPreviewPending.delete(el); continue; }
      const url = el.dataset.pageUrl || '';
      if (url && loadingUrls.has(url)) continue;
      flPreviewPending.delete(el);
      if (url) loadingUrls.add(url);
      batch.push([el, state, flPreviewMeasure(el)]);
    }
    for (const [el, state, fit] of batch) flPreviewCreate(el, state, fit);
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(load, { timeout:250 });
  else setTimeout(load, 0);
}
function flPreviewForget(el) {
  const state = flPreviews.get(el);
  if (state) flPreviewRemove(state);
  flPreviewPending.delete(el);
  flPreviewFits.delete(el);
  flPreviewIntersection?.unobserve(el);
  flPreviewResize?.unobserve(el);
  flPreviews.delete(el);
}
function flPreviewUpdate(el, state) {
  if (!el.isConnected) { flPreviewForget(el); return; }
  const paused = flPreviewsPaused();
  if (!state.visible || paused || state.failed || (state.frame && state.url !== el.dataset.pageUrl)) {
    flPreviewRemove(state);
    flPreviewPending.delete(el);
    if (!state.visible) state.failed = false;
  }
  if (!state.visible || paused || state.failed || state.frame) return;
  if (typeof setTimeout !== 'function') flPreviewCreate(el, state, flPreviewMeasure(el));
  else flPreviewPending.add(el);
}
function flPreviewRetry(el) {
  const state = flPreviews.get(el);
  if (!state) return;
  flPreviewRemove(state);
  state.failed = false;
  flPreviewMark(el, 'loading');
  flPreviewUpdate(el, state);
  flPreviewSchedule();
}
function flPreviewFlush() {
  if (flScrolling) return;
  for (const [el, state] of flPreviews) {
    flPreviewUpdate(el, state);
    if (state.frame && state.ready) {
      state.ready = false;
      state.frame.classList.add('is-ready');
      flPreviewMark(el, 'ready');
    }
  }
  flPreviewScheduleFit();
  flPreviewSchedule();
}
function flWatchView() {
  const view = $('#view');
  if (!view || flPreviewDOM || typeof MutationObserver !== 'function') return;
  // Leaving Files or a Line releases even cards that never intersected.
  flPreviewDOM = new MutationObserver(() => {
    if (flFilesHost && flFilesHost !== $('#flBody')) flFilesUnmount();
    flPreviewMount();
    if (!flFilesHost && !flPreviews.size) {
      flPreviewDOM?.disconnect();
      flPreviewDOM = null;
    }
  });
  flPreviewDOM.observe(view, { childList:true });
}
function flPreviewMount(cards) {
  if (typeof IntersectionObserver !== 'function' || typeof ResizeObserver !== 'function') return;
  if (!cards) {
    for (const el of flPreviews.keys()) if (!el.isConnected) flPreviewForget(el);
    cards = $$('#flBody .fl-page-preview, #linePage .fl-page-preview');
    if (!cards.length && !flFilesHost) { flPreviewDOM?.disconnect(); flPreviewDOM = null; }
  }
  if (!cards.length) return;
  flPreviewIntersection ||= new IntersectionObserver(entries => {
    for (const entry of entries) {
      const state = flPreviews.get(entry.target);
      if (!state) continue;
      state.visible = entry.isIntersecting;
      if (!flScrolling) flPreviewUpdate(entry.target, state);
    }
    if (!flScrolling) flPreviewSchedule();
  });
  flPreviewResize ||= new ResizeObserver(entries => {
    for (const { target } of entries) if (flPreviews.get(target)?.frame) flPreviewFits.add(target);
    flPreviewScheduleFit();
  });
  flWatchView();
  for (const el of cards) {
    if (flPreviews.has(el)) continue;
    flPreviews.set(el, { visible:false, frame:null, url:'' });
    flPreviewIntersection.observe(el);
    flPreviewResize.observe(el);
  }
}
// Older browsers may ignore the iframe focus policy. Recover only from a decorative preview taking the search's focus.
let flSearchEditing = null;
const flPreviewHasFocus = el => Boolean(el?.isConnected && [...flPreviews.values()].some(state => state.frame === el));
function flSearchRecover() {
  const edit = flSearchEditing;
  if (!edit || edit.pending) return;
  const input = edit.input, selection = [input.selectionStart, input.selectionEnd, input.selectionDirection];
  edit.pending = true;
  // After the focus has finished moving: a preview that takes it does so during the blur, and a refocus inside that event does not hold.
  setTimeout(() => {
    edit.pending = false;
    if (flSearchEditing !== edit) return;
    if (!input.isConnected || $('#flQ') !== input || S.cur !== edit.project || S.route.view !== edit.view || navigationTransition !== edit.navigation || S.newPage || S.shelfPage) { flSearchEditing = null; return; }
    if (document.hidden || !document.hasFocus()) return;
    // A preview takes the focus, or only the keys: one that calls window.focus() leaves the search as this page's active element.
    const active = document.activeElement;
    if (!flPreviewHasFocus(active) && active !== input) return;
    // Focusing a box that is already this page's active element does not bring the keys back; leaving it first does.
    if (active === input) input.blur();
    input.focus({ preventScroll:true });
    input.setSelectionRange(...selection);
  }, 0);
}
document.addEventListener('focusin', e => {
  if (e.target.id === 'flQ') flSearchEditing = { input:e.target, project:S.cur, view:S.route.view, navigation:navigationTransition };
  else if (!flPreviewHasFocus(e.target)) flSearchEditing = null;
});
document.addEventListener('focusout', e => { if (e.target === flSearchEditing?.input) flSearchRecover(); });
document.addEventListener('pointerdown', e => {
  const input = flSearchEditing?.input;
  if (input && e.target !== input && !input.closest('.fl-search')?.contains(e.target)) flSearchEditing = null;
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Tab' || e.key === 'Escape') flSearchEditing = null; }, true);
addEventListener('blur', flSearchRecover);
document.addEventListener('visibilitychange', () => {
  flPreviewFlush();
  if (!document.hidden && flMoreTarget) flMoreMount(flFilesHost, { rearm:true });
});

const canvasNameKey = name => String(name || '').trim().toLowerCase().replace(/^untitled(?: canvas)?$/, 'untitled');
const sameCanvasName = (a, b) => canvasNameKey(a) === canvasNameKey(b);
function flPicUrl(p, it) {
  const src = typeof it === 'string' ? it : it?.pic;
  if (!src) return '';
  if (/^(?:data:|blob:)/i.test(src)) return src;
  const mtime = typeof it === 'object' && it ? (it.picMtime || it.mtime || 0) : 0;
  if (typeof assetUrl === 'function') {
    const resolved = assetUrl(p, src, mtime);
    if (resolved) return resolved;
  }
  if (!p?.id || typeof pathFor !== 'function') return '';
  const raw = String(src).trim();
  if (!raw || raw.startsWith('/') || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(raw) || /[\x00-\x1f\\]/.test(raw)) return '';
  const clean = raw.replace(/^(?:\.\/)+/, '');
  if (!clean || clean.split('/').some(seg => !seg || seg === '.' || seg === '..')) return '';
  const rel = `${pathFor(p.id)}/file?path=${encodeURIComponent(clean)}&v=${Math.round(Number(mtime) || 0)}`;
  if (typeof apiUrl === 'function') return apiUrl(rel);
  return (typeof HOSTED !== 'undefined' && HOSTED)
    ? `${HOSTED.base}${rel.replace(/^\/projects\/[^/]+/, '')}`
    : `/api/lines${rel}`;
}
const flThumbUrl = (p, it) => it.canvas?.libraryThumb || (it.pic ? flPicUrl(p, it) : '');
function flCardThumbUrl(p, it, width) {
  const url = flThumbUrl(p, it);
  return !HOSTED && !it.canvas?.libraryThumb && !/^(?:data|blob):/i.test(url) &&
    url.includes('/file?') && /\.(?:png|jpe?g|webp)$/i.test(it.pic || it.path)
    ? `${url}&w=${width}` : url;
}
