// A picture in full size.
function openLightbox(p, target, { list = [], from = null, editImage = null } = {}) {
  ++FV.opening;
  const options = { list, from, editImage };
  const b = $('#lightbox'), item = lightboxItem(p, target), { name, image, html, ready, src, download, downloadName } = item;
  const photo = image && ready;
  const text = ready && !image && !html && typeof target === 'string' && fvIsText(item.key);
  const i = photo ? list.findIndex(x => lbItemKey(p, x) === item.key) : -1, many = i >= 0 && list.length > 1;
  Object.assign(LB, { list:many ? list : [], i:Math.max(0, i), options, edit:null });
  const count = many ? `<span class="lb-count" aria-label="Image ${i + 1} of ${list.length}">${i + 1} / ${list.length}</span>` : '';
  const favorite = lbFavHTML(p, item);
  const close = `<button type="button" class="icon-btn lb-close" data-act="lb-close" aria-label="Close preview" title="Close preview">${ic('x', 18)}</button>`;
  const dl = download ? `<a class="btn${photo ? ' ghost-b lb-file-action' : ' sm'}" href="${esc(download)}"${downloadName ? ` download="${esc(downloadName)}"` : ''} aria-label="Download ${photo ? 'image' : 'file'}" title="Download">${ic('download', 16)}${photo ? '<span>Download</span>' : 'Download'}</a>` : '';
  if (photo) {
    const edit = lbImageEdit(p, target, item, options);
    const copy = canWriteImageClipboard() ? `<button type="button" class="btn ghost-b lb-file-action" data-copy-image aria-label="Copy image" title="Copy image" disabled>${ic('copy', 16)}<span>Copy image</span></button>` : '';
    const app = $('#app');
    if (app && !app.inert) {
      app.inert = true;
      b.addEventListener('penecho-lightbox-closed', () => {
        app.inert = false;
        const key = from?.dataset.resultFocus;
        const anchor = from?.isConnected ? from : key ? resultFocusControl(key) : null;
        anchor?.focus({ preventScroll:true });
      }, { once:true });
    }
    b.innerHTML = lbImageHTML({ name, src, many, edit, copy, download:dl, favorite, close, count });
    b.hidden = false;
    const card = $('.lb-photo-preview', b);
    wireImagePreview(card, { copyImage:true });
    card.addEventListener('keydown', e => {
      if (e.key !== 'Tab' || $('#menu')) return;
      const controls = $$('button:not(:disabled), a[href], [tabindex="0"]', card), end = e.shiftKey ? controls[0] : controls.at(-1);
      if (e.target === end) { e.preventDefault(); (e.shiftKey ? controls.at(-1) : controls[0]).focus(); }
    });
    if (edit) LB.edit = button => launchLightboxEdit(button, card, p, target, options);
  } else {
    if (from?.matches('.lt-page-thumb, .lt-out-open, .lt-out-chip')) b.addEventListener('penecho-lightbox-closed', () => {
      const anchor = from.isConnected ? from : resultFocusControl(from.dataset.resultFocus);
      anchor?.focus({ preventScroll:true });
    }, { once:true });
    const body = !ready ? `<div class="lb-file">${ic('file', 44)}<p class="muted">This file is no longer in the project.</p></div>` : html ? `<iframe class="lb-frame" sandbox="${target?.workFile ? '' : 'allow-scripts'}" src="${esc(src)}" title="${esc(name)}"></iframe>` : text ? `<pre class="lb-text fv-text" tabindex="0" aria-label="${esc(name)}"></pre>` : `<div class="lb-file">${ic(FILE_ICON(name), 44)}<p class="muted">Download this file to open it.</p></div>`;
    b.innerHTML = `<div class="lb-card" role="dialog" aria-label="${esc(name)}"><header><strong>${esc(name)}</strong>${favorite}${dl}${close}</header>${body}</div>`;
  }
  b.hidden = false;
  ($('[data-act="lb-edit"]', b) || $('[data-act="lb-close"]', b)).focus({ preventScroll:true });
  const pre = text && $('.lb-text', b);
  if (pre) fvLoadText(p, item.key).then(({ text:t, cut }) => { if (pre.isConnected) pre.textContent = cut ? `${t}\n\n… Only the first 1 MB is shown. Download the file to read all of it.` : t; }, error => { if (pre.isConnected) pre.textContent = error.message; });
}
async function launchLightboxEdit(button, card, p, target, options) {
  const current = project();
  const item = current?.id === p.id && lightboxItem(current, target);
  const edit = item?.ready && lbImageEdit(current, target, item, options);
  if (!edit) { toast('This image is no longer available to edit.'); return; }
  const opening = FV.opening;
  let closed = false;
  button.disabled = true;
  try {
    await edit(() => {
      if (!card.isConnected || project()?.id !== p.id) return false;
      closeLightbox(); closed = true;
      return true;
    });
  } catch (error) {
    if (closed && FV.opening === opening && $('#lightbox').hidden && project()?.id === p.id) {
      openLightbox(project(), target, options);
      $('#lightbox [data-act="lb-edit"]')?.focus({ preventScroll:true });
    }
    toast(error.message || 'Couldn’t open this image on canvas.');
  } finally { button.disabled = false; }
}
ACT['lb-edit'] = el => LB.edit?.(el);
// A file of the folder gets the same star as on Canvases & files; a Canvas's picture stars its Canvas.
const lbFavKey = (p, item) => (item.ready && p?.files?.some(f => f.path === item.path) ? canvasByPath(p, item.path)?.source || item.path : '');
const lbFavHTML = (p, item, key = lbFavKey(p, item)) => (key && typeof flFavButton === 'function' && typeof flIsFav === 'function' ? flFavButton(p, { key }, `lb-fav fl-fav${flIsFav(p, key) ? ' on' : ''}`) : '');
function lbFavRefresh(p) {
  const star = $('#lightbox > .lb-card > header .lb-fav');
  if (star && p) star.outerHTML = lbFavHTML(p, null, star.dataset.key);
}
function lbStep(d) {
  const p = project(), { list, i, options } = LB;
  if (!p || list.length < 2) return;
  openLightbox(p, list[(i + d + list.length) % list.length], options);
  $(`#lightbox [data-act="lb-step"][data-d="${d}"]`)?.focus({ preventScroll:true });
}
ACT['lb-step'] = el => lbStep(+el.dataset.d);
// ← and → go to the other pictures while there are several, before the picture takes them to move.
document.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || $('#lightbox').hidden || !$('#lightbox > .lb-card[data-many]') || $('#menu') || $('dialog[open]') || e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  e.preventDefault(); e.stopPropagation(); lbStep(e.key === 'ArrowLeft' ? -1 : 1);
}, true);
function wireImagePreview(card, { copyImage = false } = {}) {
  const viewport = $('.lb-image-viewport', card), image = $('img', viewport), output = $('output', card);
  const zoomOut = $('[data-zoom="out"]', card), zoomIn = $('[data-zoom="in"]', card), zoomFit = $('[data-zoom="fit"]', card);
  const copyButton = $('[data-copy-image]', card), errorMessage = $('.lb-image-error', card);
  const copy = async () => {
    const copied = image.naturalWidth && await writeImageClipboard(image.currentSrc || image.src);
    toast(copied ? 'Copied the image' : 'Could not copy the image');
  };
  let zoom = 1, x = 0, y = 0, drag = null;
  const fitScale = () => Math.min(1, viewport.clientWidth / image.naturalWidth, viewport.clientHeight / image.naturalHeight);
  const paint = () => {
    if (!image.naturalWidth || !viewport.clientWidth || !viewport.clientHeight) return;
    const scale = fitScale() * zoom, width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    const maxX = Math.max(0, (width - viewport.clientWidth) / 2), maxY = Math.max(0, (height - viewport.clientHeight) / 2);
    x = clamp(x, -maxX, maxX); y = clamp(y, -maxY, maxY);
    image.style.width = width + 'px'; image.style.height = height + 'px';
    image.style.transform = `translate(${x - width / 2}px, ${y - height / 2}px)`;
    output.value = `${Math.round(scale * 100)}%`;
    zoomOut.disabled = zoom <= .25;
    zoomIn.disabled = zoom >= 8;
    if (zoomFit) zoomFit.disabled = false;
    if (copyButton) copyButton.disabled = false;
  };
  const changeZoom = (next, px = 0, py = 0) => {
    next = clamp(next, .25, 8);
    const ratio = next / zoom;
    x = px - (px - x) * ratio; y = py - (py - y) * ratio;
    zoom = next; paint();
  };
  const fit = () => { zoom = 1; x = 0; y = 0; paint(); };
  viewport.addEventListener('wheel', e => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1);
    const rect = typeof pageRect === 'function' ? pageRect(viewport) : viewport.getBoundingClientRect();
    const pt = typeof pagePoint === 'function' ? pagePoint(e.clientX, e.clientY) : { x:e.clientX, y:e.clientY };
    changeZoom(zoom * Math.exp(clamp(-delta * .002, -.6, .6)), pt.x - rect.left - rect.width / 2, pt.y - rect.top - rect.height / 2);
  }, { passive:false });
  card.addEventListener('click', e => {
    if (e.target.closest('[data-copy-image]')) { void copy(); return; }
    const button = e.target.closest('[data-zoom]'); if (!button) return;
    if (button.dataset.zoom === 'fit') fit(); else changeZoom(zoom * (button.dataset.zoom === 'in' ? 1.25 : .8));
  });
  if (copyImage) viewport.addEventListener('contextmenu', e => {
    if (!image.naturalWidth || !canWriteImageClipboard()) return;
    e.preventDefault();
    const point = e.clientX || e.clientY ? { x:e.clientX, y:e.clientY } : null;
    openMenu(viewport, [{ label:'Copy image', icon:'copy', fn:copy }], { className:'lb-image-menu', point });
  });
  viewport.addEventListener('pointerdown', e => {
    if (e.button !== 0 || drag) return;
    if (copyImage && $('#menu.lb-image-menu')) closeMenu();
    e.preventDefault(); viewport.focus(); viewport.setPointerCapture(e.pointerId);
    drag = { id:e.pointerId, clientX:e.clientX, clientY:e.clientY, x, y }; viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const z = typeof pageZoomScale === 'function' ? pageZoomScale() : 1;
    x = drag.x + (e.clientX - drag.clientX) / z; y = drag.y + (e.clientY - drag.clientY) / z; paint();
  });
  viewport.addEventListener('pointerup', e => { if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId); });
  viewport.addEventListener('lostpointercapture', () => { drag = null; viewport.classList.remove('dragging'); });
  viewport.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') changeZoom(zoom * 1.25);
    else if (e.key === '-') changeZoom(zoom * .8);
    else if (e.key === '0') fit();
    else if (e.key === 'ArrowLeft') { x += 40; paint(); }
    else if (e.key === 'ArrowRight') { x -= 40; paint(); }
    else if (e.key === 'ArrowUp') { y += 40; paint(); }
    else if (e.key === 'ArrowDown') { y -= 40; paint(); }
    else return;
    e.preventDefault();
  });
  image.addEventListener('load', fit, { once:true });
  if (errorMessage) {
    const showError = () => { image.hidden = true; errorMessage.hidden = false; };
    image.addEventListener('error', showError, { once:true });
    if (image.complete && !image.naturalWidth) showError();
  }
  const resize = new ResizeObserver(() => { if (viewport.isConnected) paint(); else resize.disconnect(); });
  resize.observe(viewport);
  paint();
}
ACT['lb-close'] = () => { closeLightbox(); };

function docMtimeOf(p, path) {
  const entry = fileEntry(p, path);
  if (entry && Number.isFinite(entry.mtime)) return entry.mtime;
  const info = typeof docsInfoOf === 'function' ? docsInfoOf(p) : null;
  const listed = info?.docs?.find(d => d.path === path);
  return listed && Number.isFinite(listed.mtime) ? listed.mtime : 0;
}
async function refreshReaders() {
  const p = project(); if (!p) return;
  for (const el of $$('.reader')) {
    const path = el.dataset.doc, doc = docById(path, p), mtime = docMtimeOf(p, path);
    if (!doc || !mtime || mtime <= doc.mtime) continue;
    const area = $('#rdArea', el);
    if (area && !area.hidden) continue;
    try { const fresh = await loadDoc(p, path, { force:true }); Reader.refresh(el, fresh, p); } catch { /* It may have been removed. */ }
  }
}
function refreshAfterChange() {
  // A line on its way across the page finishes first. Its own end catches up with whatever changed.
  if (S.flying) { S.flyMissed = true; return; }
  refreshChrome();
  // Under an open Canvas only the rail shows. The page below is drawn again when the Canvas closes (canvas-shell.js), not on
  // every change while you draw: its Home chart, map and lines ran on the same thread as the pen.
  if (typeof underCanvas === 'function' && underCanvas()) { S.underCanvasMissed = true; return; }
  // The New project, Quick Start and Archived pages are no project's page, so a change in the open project leaves them as they are.
  if (S.quickStart) { if (typeof refreshQuickStart === 'function') refreshQuickStart(); return; }
  if (S.newPage || S.shelfPage) return;
  // A Canvas can select a project before its data arrives, leaving no project page to refresh.
  if ($('#welcomePanel') && project()) { render(); return; }
  // A page still an outline is drawn once what it shows is here.
  if (S.outline) {
    const p = project();
    const waitingMissingLine = S.route.view === 'line' && S.route.line && (!p || !lineById(p, typeof savedId === 'function' ? savedId(S.route.line) : S.route.line));
    if (S.outline === viewKey() && !waitingMissingLine && !lacks(p, routeNeeds(S.route))) render();
    return;
  }
  const v = S.route.view;
  if (v === 'bots') { if (typeof BotsPage !== 'undefined') BotsPage.refresh(); return; }
  if (v === 'archive' && S.archiveReadChanged === S.cur) { refreshArchiveDisplay(S.cur); return; }
  // Background refreshes from other pages leave More's pages (Docs, Vault, Archive, Deleted) and Search alone.
  if (v === 'find' || v === 'memory' || v === 'docs' || v === 'vault' || v === 'archive' || v === 'deleted') return;
  refreshReaders();
  if (v === 'home') {
    const p = project();
    refreshEmptyAgents();
    // What the folder holds decides what the home shows, so a change there redraws it.
    const shape = homeShape(p);
    if (S.shapeShown !== shape || (shape !== 'empty' && showsMap(p)) !== !!$('#pano')) render();
    else {
      if ($('#pano')) { Pano.update(); renderTray(); }
      else {
        const box = $(`.composer[data-comp="home-${p.id}"]`);
        if (box) renderPathPreview(box, comp(box.dataset.comp));
      }
      refreshBelow(); refreshDesk();
    }
    fvRefresh();
  }
  if (v === 'topics') {
    if (project()?.projectTopics === false) { render(); return; }
    if (typeof refreshTopicsPage === 'function') refreshTopicsPage();
  }
  let orchRefreshed = false;
  if (v === 'stats') { refreshStats(); if (typeof refreshStatsPrices === 'function') orchRefreshed = refreshStatsPrices(); }
  if (v === 'orchestrator' && typeof refreshOrchestrator === 'function') { refreshOrchestrator(); orchRefreshed = true; }
  if (v === 'line') { refreshLine(); if (typeof fvRefresh === 'function') fvRefresh(); }
  if (v === 'task-map') window.CodeMapImpact?.taskMapNews?.();
  if (v === 'canvases' || v === 'files') refreshFiles();   // Canvases & files: what an agent made since shows where you are (files.js)
  if (typeof cloudRefresh === 'function') cloudRefresh();   // Cloud: the banners for a file with two versions (cloud.js)
  return orchRefreshed;
}
