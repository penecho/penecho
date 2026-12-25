// The page put together.
function canvasesHTML(p) {
  const st = flState(), place = `${p.id}:${S.route.view}`;
  // Coming in, not drawn again in place: #canvases opens on Canvases, the tab on everything.
  // Coming back to a file you were looking at (files-view.js), the page is as you left it and the viewer opens on it again.
  if (st.entered !== place || !$('#flBody')) {
    const back = fvBackTo(place);
    if (back && st.entered === place) st.open = null;
    else {
      Object.assign(st, { kind:S.route.view === 'canvases' ? 'canvas' : 'all', open:null, q:'', openPlace:'', entered:place, selected:new Set(), size:'', usage:'', fav:false, deleteError:'' });
      FL_SHELF.selectAllSeq++;
      FL_SHELF.allSelected = null;
    }
  }
  if (flUseShelf(p)) flLoadShelf(p, { reset:true, redrawOnHit:false });
  requestAnimationFrame(fvPendingTry);
  const model = flBodyParts(p), chosen = flChosen(p, model.list);
  const body = flBodyHTML(p, model), toolbar = flToolbarHTML(p), render = String(++flBodyRender);
  flInitialBody = { render, model };
  requestAnimationFrame(() => {
    const host = $('#flBody');
    if (!host || host.dataset.render !== render) return;
    flBodyModel(host);
    if ($('#flToolbar')) $('#flToolbar').dataset.h ||= toolbar;
    if ((!model.mode || !model.count) && flBodyModels.get(host) === model) host.dataset.h ||= body;
    flFilesMount(host);
    flPreviewMount();
  });
  requestAnimationFrame(flTop);
  if (!chosen) st.open = null;
  return `<div class="page canvases-page fl-page"><div class="fl-wrap">
    <div class="fl-main">
      <header class="fl-bar"><div class="fl-heading"><h2>${p.myCanvases ? 'My Canvases' : 'Canvases &amp; files'}</h2><span class="fl-count">${esc(flHeadingCount(model.shownCount))}</span></div><span class="fl-sp"></span>
        ${can('files') && !(HOSTED && p.myCanvases) ? `<button type="button" class="btn sm" data-act="file-add">${ic('plus', 15)}Add files</button>` : ''}
        <button type="button" class="btn primary sm" data-act="new-canvas">${ic('plus', 15)}New canvas</button></header>
      <div id="flToolbar">${toolbar}</div>
      <div id="flBody" data-render="${render}">${body}</div>
    </div>
    <aside class="fl-sheet" id="flSheet" ${chosen ? '' : 'hidden'} aria-label="${esc(chosen?.title || 'File')}">${chosen ? flSheetHTML(p, chosen) : ''}</aside>
  </div></div>`;
}
function flRedraw(opts = {}) {
  const isProj = Boolean(opts && typeof opts === 'object' && 'id' in opts && !('body' in opts) && !('sheet' in opts));
  const { body = true, sheet = true } = isProj ? {} : (opts || {});
  const p = isProj ? opts : project(), host = $('#flBody'); if (!p || !host) return;
  if (flItems.cache && !(flItems.cache.p === p && flItems.cache.files === p.files && flItems.cache.pictures === p.pictures && flItems.cache.artifacts === p.artifacts)) {
    flItems.cache = null;
  }
  let model;
  if (body) {
    const previous = flBodyModel(host);
    model = flBodyParts(p);
    const scrollEl = $('#view');
    const keepScroll = Boolean(scrollEl && typeof scrollEl.scrollTop === 'number' && previous && previous.p?.id === p.id && previous.shelf?.qKey != null && previous.shelf.qKey === model.shelf?.qKey);
    const savedScrollTop = keepScroll ? scrollEl.scrollTop : null;
    // A poll while the search is being typed in must leave the input in place.
    const input = $('#flQ'), editing = document.activeElement === input, toolbar = $('#flToolbar');
    if (toolbar && !editing) {
      const chrome = flToolbarHTML(p);
      if (toolbar.dataset.h !== chrome) { toolbar.innerHTML = chrome; toolbar.dataset.h = chrome; }
    }
    const wall = flWallContainer(host);
    if (wall && model.mode && previous?.mode === model.mode) {
      flReconcileWall(host, wall, previous, model);
      if (model.count) delete host.dataset.h;
      else host.dataset.h = flBodyHTML(p, model);
    } else {
      const next = flBodyHTML(p, model);
      if (host.dataset.h !== next) { host.innerHTML = next; host.dataset.h = next; }
      flPreviewMount();
    }
    if (savedScrollTop != null && scrollEl.scrollTop !== savedScrollTop) scrollEl.scrollTop = savedScrollTop;
    flBodyModels.set(host, model);
    const count = $('.fl-count'), label = flHeadingCount(model.shownCount);
    if (count && count.textContent !== label) count.textContent = label;
    flFilesMount(host);
    flPreviewSchedule();
  }
  if (sheet) {
    const el = $('#flSheet'), it = flChosen(p, model?.list);
    if (!it) flState().open = null;
    const next = it ? flSheetHTML(p, it) : '';
    if (el && el.dataset.h !== next) { el.innerHTML = next; el.dataset.h = next; }
    if (el) {
      el.hidden = !it;
      if (it) el.setAttribute('aria-label', it.title);
    }
  }
}
function flQueryChanged({ sheet = true } = {}) {
  const p = project();
  flShelfClearSearchTimer();
  if (flUseShelf(p)) flLoadShelf(p, { reset:true, redrawOnHit:false });
  flRedraw({ sheet });
}
function refreshFiles() {
  if (flScrolling) { flPendingRefresh = true; return; }
  flPendingRefresh = false;
  const p = project();
  if ($('#flBody') && p) {
    const exact = flShelfExact(p);
    if (flUseShelf(p) && !FL_SHELF.refreshTimers.has(flRequestKey(p.id, flShelfQueryKey(flShelfQuery(p)))) && (!exact || exact.warming)) {
      flLoadShelf(p, { reset:true, preserveCount:true, redrawOnHit:false });
    }
    flRedraw();
    fvRefresh();
  }
}
