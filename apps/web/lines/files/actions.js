// What can be done with files.
// Filters live in one collapsed menu: who made it, favourites, size and what its line says about it.
// Every choice is also a chip under the toolbar, so it can be taken off without opening the menu again.
ACT['file-filter'] = el => {
  const st = flState(), set = (field, value) => () => { st[field] = value; flClearSelection(); st.openPlace = ''; flQueryChanged(); $('#flFilters')?.focus({ preventScroll:true }); };
  const items = [
    { head:'Creator' },
    ...FL_WHOS.map(([v, label]) => ({ label, on:st.who === v, fn:set('who', v) })),
    { sep:true },
    { head:'File size' },
    ...FL_SIZES.map(([v, label]) => ({ label, on:String(st.size || '') === v, fn:set('size', v) })),
    { sep:true },
    { head:'Task status & cleanup' },
    ...FL_USAGES.map(([v, label]) => ({ label, note:FL_USAGE_NOTES[v] || '', on:String(st.usage || '') === v, fn:set('usage', v) })),
  ];
  if (can('favorites')) items.push({ sep:true }, { label:'Favourites only', icon:'star', on:Boolean(st.fav), fn:() => { st.fav = !st.fav; flClearSelection(); st.openPlace = ''; flQueryChanged(); $('#flFilters')?.focus({ preventScroll:true }); } });
  if (flActiveFilters(st).length || st.q.trim()) items.push({ sep:true }, { label:'Reset filters', icon:'undo', fn:() => ACT['file-reset-filters']() });
  openMenu(el, items, { align:'right', resolveAnchor:() => $('#flFilters') });
};
ACT['file-sort'] = el => openMenu(el, FL_SORTS.map(([v, label]) => ({ label, on:flState().by === v, fn:() => { flState().by = v; flQueryChanged(); $('#flSort')?.focus({ preventScroll:true }); } })), { align:'right', resolveAnchor:() => $('#flSort') });
ACT['file-view'] = el => {
  const st = flState();
  st.view = el.dataset.v === 'list' ? 'list' : 'grid';
  st.openPlace = '';
  flRedraw();
  $(`[data-act="file-view"][data-v="${st.view}"]`)?.focus({ preventScroll:true });
};
ACT['file-unfilter'] = el => {
  const st = flState(), key = el.dataset.f;
  if (key === 'who') st.who = 'all';
  else if (key === 'fav') st.fav = false;
  else if (key === 'size') st.size = '';
  else if (key === 'usage') st.usage = '';
  else if (key === 'q') st.q = '';
  flClearSelection();
  st.openPlace = '';
  flQueryChanged();
  (key === 'q' ? $('#flQ') : $('#flFilters'))?.focus({ preventScroll:true });
};
ACT['file-reset-filters'] = () => {
  const st = flState();
  Object.assign(st, { who:'all', fav:false, size:'', usage:'', q:'', openPlace:'', open:null });
  flClearSelection();
  flQueryChanged();
  $('#flQ')?.focus({ preventScroll:true });
};
ACT['file-search-clear'] = () => {
  const st = flState();
  st.q = ''; flClearSelection(); flQueryChanged();
  $('#flQ')?.focus({ preventScroll:true });
};
ACT['file-select'] = el => {
  if (!can('files') || flState().deleting) return;
  const p = project(), shelf = flUseShelf(p) ? flShelfDisplay(p) : null;
  const it = (shelf ? shelf.items : flStacked(flShown(p))).find(x => x.key === el.dataset.key) || flByKey(el.dataset.key);
  if (!it) return;
  const items = (it.items || [it]).filter(flSelectable), selected = flSelected(), remove = items.every(x => selected.has(x.key));
  for (const item of items) { if (remove) selected.delete(item.key); else selected.add(item.key); }
  FL_SHELF.selectAllSeq++;
  FL_SHELF.allSelected = null;
  flQueryChanged(); $(`.fl-select[data-key="${CSS.escape(items[0]?.key || '')}"]`)?.focus();
};
ACT['file-select-all'] = () => {
  if (!can('files') || flState().deleting) return;
  const p = project(), shelf = flUseShelf(p) ? flShelfDisplay(p) : null;
  if (!shelf) {
    for (const it of flShown(p).filter(flSelectable)) flSelected().add(it.key);
    flQueryChanged();
    return;
  }
  const loaded = shelf.items.flatMap(it => it.items || [it]);
  for (const it of loaded.filter(flSelectable)) flSelected().add(it.key);
  const needsAllKeys = Boolean(shelf.hasMore || loaded.length < shelf.shownTotal);
  if (!needsAllKeys) {
    flQueryChanged();
    return;
  }
  const projectId = p.id;
  const q = flShelfQuery(p);
  const qKey = flShelfSelectionQueryKey(q);
  const shelfRev = flEffectiveShelfRev(p);
  const seq = ++FL_SHELF.selectAllSeq;
  flRedraw({ sheet:false });
  const promise = Promise.resolve(api(flShelfKeysUrl(p, q))).then(data => {
    const curP = project();
    const curQKey = curP ? flShelfSelectionQueryKey(flShelfQuery(curP)) : '';
    if (!curP || curP.id !== projectId || curQKey !== qKey || flEffectiveShelfRev(curP) !== shelfRev || FL_SHELF.selectAllSeq !== seq) {
      return null;
    }
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    const selected = flSelected();
    for (const entry of keys) {
      const k = typeof entry === 'string' ? entry : entry?.key;
      if (k) selected.add(k);
    }
    if (Array.isArray(data?.items)) flShelfIndex(projectId, { items:data.items });
    FL_SHELF.allSelected = {
      projectId,
      qKey,
      shelfRev,
      count:selected.size,
      bytes:Number.isFinite(data?.shownBytes) ? data.shownBytes : shelf.shownBytes,
    };
    if ($('#flBody')) flRedraw({ sheet:false });
    return keys;
  }).catch(() => null).finally(() => {
    if (FL_SHELF.selectAllPromise === promise) FL_SHELF.selectAllPromise = null;
  });
  FL_SHELF.selectAllPromise = promise;
  return promise;
};
ACT['file-select-clear'] = () => { if (!flState().deleting) { flClearSelection(); flQueryChanged(); } };
// A successful operation can include another selected card (Canvas sources or page contents).
const flCovers = (operation, file) => operation.deletion?.folder
  ? file === operation.deletion.folder || file.startsWith(`${operation.deletion.folder}/`)
  : (operation.deletion?.files || [operation.path]).includes(file);
async function flUndoBatch(p, removed) {
  const failed = [];
  for (const item of [...removed].reverse()) {
    try { await api(`${pathFor(p.id)}/${item.kind}/restore`, { method:'POST', body:{ removed:item.removed } }); }
    catch (error) { failed.push(error.message); }
  }
  await afterCanvasChange(p);
  if (failed.length) toast(`Some items could not be restored: ${failed.join('; ')}`);
}
// The page's own dialog, not the browser's: it looks like the rest of PenEcho and does not stop the page while it is open.
function flConfirmDelete(title, body) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    let sure = false;
    dialog.className = 'line-command-dialog';
    dialog.setAttribute('aria-labelledby', 'flDeleteTitle');
    dialog.innerHTML = `<form><h2 id="flDeleteTitle">${esc(title)}</h2><p>${esc(body)}</p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">Delete</button></footer></form>`;
    $('[data-cancel]', dialog).onclick = () => dialog.close();
    $('form', dialog).onsubmit = event => { event.preventDefault(); sure = true; dialog.close(); };
    dialog.addEventListener('close', () => { dialog.remove(); resolve(sure); });
    document.body.append(dialog);
    dialog.showModal();
    // Enter pressed by habit never deletes.
    $('[data-cancel]', dialog).focus();
  });
}
ACT['file-delete-selected'] = async () => {
  const st = flState();
  if (!can('files') || st.deleting) return;
  if (FL_SHELF.selectAllPromise) {
    try { await FL_SHELF.selectAllPromise; } catch { /* ignore */ }
  }
  const p = project();
  if (!p || !can('files') || st.deleting) return;
  const items = flUseShelf(p)
    ? [...flSelected()].map(k => flByKey(k) || (typeof k === 'string' && k.startsWith('files/') ? { key:k, path:k, title:flBase(k), kind:/\.canvas$/i.test(k) ? 'canvas' : 'file', canvas:/\.canvas$/i.test(k) ? { path:k, source:k } : null } : null)).filter(it => it && flSelectable(it))
    : flItems(p).filter(it => flSelected().has(it.key) && flSelectable(it));
  const inUse = items.filter(it => it.usage === 'active').length;
  const them = inUse === 1 ? 'it' : 'them';
  const warn = !inUse ? 'Links from other files may stop working.' : `${items.length === 1 ? 'It is' : `${inUse} of ${items.length} ${inUse === 1 ? 'is' : 'are'}`} in use: Tasks, Runs and Topics that show ${them} will lose ${them}.`;
  if (!items.length || !await flConfirmDelete(`Delete ${items.length} selected item${items.length === 1 ? '' : 's'}?`, `Associated Canvas source files and page-folder contents are included. Files remain recoverable in Deleted for 7 days. ${warn}`)) return;
  items.sort((a, b) => (a.canvas ? 0 : a.folder ? 1 : 2) - (b.canvas ? 0 : b.folder ? 1 : 2));
  st.deleting = true; st.deleteError = ''; flRedraw();
  const done = [], removed = []; let failure = '';
  try {
    for (const it of items) {
      const members = it.deletion?.files || [it.path];
      if (!it.folder && members.every(file => done.some(operation => flCovers(operation, file)))) { st.selected.delete(it.key); continue; }
      const kind = it.canvas ? 'canvases' : 'files';
      try {
        const result = await api(`${pathFor(p.id)}/${kind}/delete`, { method:'POST', body:{ path:it.path } });
        done.push(it); st.selected.delete(it.key);
        if (result.removed) removed.push({ kind, removed:result.removed });
      } catch (error) { failure = `${it.title}: ${needsNewServer(error)} Remaining items were not deleted.`; break; }
    }
    st.deleteError = failure;
    await afterCanvasChange(p);
    toast(failure || `${items.length} selected item${items.length === 1 ? '' : 's'} deleted`, removed.length ? { label:'Undo', fn:() => flUndoBatch(p, removed) } : null);
  } catch (error) { st.deleteError = `Refresh failed: ${error.message}`; }
  finally { st.deleting = false; flRedraw(); }
};
async function flFavToggle(p, key) {
  if (!p || !key || !can('favorites')) return;
  const id = `${p.id}\n${key}`, on = !flIsFav(p, key), mark = { on, done:false };
  flFavPending.set(id, mark);
  flRedraw(); fvRefresh(); lbFavRefresh(p);
  try {
    await api(pathFor(p.id), { method:'PATCH', body:{ favorite:{ path:key, on } } });
    mark.done = true;
    flShelfInvalidateProject(p.id);
    if (flUseShelf(p) && flState().fav && $('#flBody')) flLoadShelf(p, { reset:true });
  } catch (error) { if (flFavPending.get(id) === mark) flFavPending.delete(id); flRedraw(); fvRefresh(); lbFavRefresh(p); toast(needsNewServer(error)); }
}
// The star you pressed keeps the focus after the page is drawn again.
ACT['file-fav'] = el => {
  const scope = el.closest('.fv-side') ? '#lightbox .fv-side' : el.closest('.lb-fav') ? '#lightbox .lb-card > header' : el.closest('.fl-sheet') ? '#flSheet' : '#flBody', key = el.dataset.key;
  flFavToggle(project(), key);
  $(`${scope} [data-act="file-fav"][data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll:true });
};
ACT['file-kind'] = el => {
  const kind = el.dataset.kind;
  flClearSelection(); flState().kind = kind; flState().openPlace = '';
  flQueryChanged();
  $(`[data-act="file-kind"][data-kind="${CSS.escape(kind)}"]`)?.focus({ preventScroll:true });
};
ACT['file-section'] = el => { flState().openPlace = el.dataset.group; flQueryChanged({ sheet:false }); };
// The next cards take the focus, so the keyboard carries on where they begin.
ACT['file-more'] = () => flLoadMore({ focus:true });
ACT['file-pick'] = (el, e) => {
  if (e?.target?.closest?.('.fl-more, .fl-select, .fl-fav')) return;
  const p = project(), st = flState(), shelf = flUseShelf(p) ? flShelfDisplay(p) : null;
  const it = (shelf ? shelf.items : flStacked(flShown(p))).find(x => x.key === el.dataset.key) || flByKey(el.dataset.key);
  // While choosing files, a click on a card chooses it too, as in a photo library.
  if (flSelected().size && it && can('files') && (it.items || [it]).every(flSelectable)) { ACT['file-select'](el); return; }
  // On My Canvases a Canvas opens at once; a project's listing still looks at it in the viewer first.
  if (p.myCanvases && it?.canvas && !it.items) { flOpen(p, it, el); return; }
  // Anything but a link is looked at in the viewer, over the page (files-view.js); a stack opens on its first picture.
  if (it && it.kind !== 'artifact') {
    if (st.open) { st.open = null; flRedraw(); }
    fvOpen(p, (it.items?.[0] || it).key);
    return;
  }
  st.open = st.open === el.dataset.key && el.closest('.fl-grid') ? null : el.dataset.key;
  flRedraw();
  $('#flSheet:not([hidden]) .fl-x')?.focus({ preventScroll:true });
};
ACT['file-close'] = () => { const key = flState().open; flState().open = null; flRedraw(); if (key) $(`.fl-card[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll:true }); };
const flByKey = key => {
  const p = project();
  if (!p || !key) return null;
  const indexed = FL_SHELF.itemsByKey.get(p.id)?.get(key);
  if (indexed) return indexed;
  const shelf = flUseShelf(p) ? flShelfAny(p) : null;
  if (shelf) {
    for (const it of shelf.items || []) {
      if (it.key === key) return it;
      if (it.items) { const found = it.items.find(x => x.key === key); if (found) return found; }
    }
    for (const sec of shelf.sections || []) {
      for (const it of sec.items || []) {
        if (it.key === key) return it;
        if (it.items) { const found = it.items.find(x => x.key === key); if (found) return found; }
      }
    }
  }
  return flItems(p).find(it => it.key === key) || flChosen(p);
};
function flOpen(p, it, from) {
  if (!it) return;
  if (it.canvas?.libraryHref) {
    if (typeof HOSTED !== 'undefined' && HOSTED && typeof hostedGo === 'function') hostedGo(it.canvas.libraryHref);
    else location.assign(it.canvas.libraryHref);
    return;
  }
  if (it.canvas) { openCanvasPage(canvasUrl(p, { source:it.source, doc:it.canvas.topic ? `lines/${it.canvas.topic}.md` : '', title:it.title }), from); return; }
  if (it.kind === 'artifact') { window.open(it.url, '_blank', 'noopener'); return; }
  if (it.kind === 'page') { window.open(flPageUrl(p, it), '_blank', 'noopener'); return; }
  if (/\.md$/i.test(it.path)) { openDoc(it.path, from); return; }
  openLightbox(p, it.pic || it.path);
}
ACT['file-open'] = el => flOpen(project(), flByKey(el.dataset.key), el);
ACT['file-copy-link'] = el => { const it = flByKey(el.dataset.key); if (it?.url) writeClipboard(it.url).then(ok => toast(ok ? 'Copied the link' : 'Could not copy')); };
// A double-click on a card opens it, as on a desktop.
document.addEventListener('dblclick', e => {
  const card = e.target.closest?.('.fl-card'); if (!card || e.target.closest('button')) return;
  const p = project(), it = flByKey(card.dataset.key);
  if (it && !it.items) flOpen(p, it, card);
});
document.addEventListener('keydown', e => {
  const card = e.target.closest?.('.fl-card');
  if (card && (e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); ACT['file-pick'](card, e); }
  if (e.key === 'Escape' && flState().open && $('#flSheet') && !$('#menu') && $('#lightbox').hidden && !$('dialog[open]')) { e.preventDefault(); ACT['file-close'](); }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'flQ') return;
  flClearSelection(); flState().q = e.target.value;
  const p = project();
  if (flUseShelf(p)) {
    flShelfClearSearchTimer();
    FL_SHELF.searchTimer = setTimeout(() => {
      FL_SHELF.searchTimer = null;
      const cur = project();
      if (cur && flUseShelf(cur)) flLoadShelf(cur, { reset:true });
    }, 150);
    return;
  }
  flRedraw();
});
ACT['file-vault'] = el => {
  const p = project(), it = flByKey(el.dataset.key); if (!it) return;
  S.vaultSel[p.id] = it.canvas ? it.canvas.path : it.path;
  go({ view:'vault' });
  // The folders down to it open, and it comes into sight.
  const row = $(`#vaultTree .tree-file[data-path="${CSS.escape(S.vaultSel[p.id])}"]`);
  const dirs = ((S.vaultDirs ||= Object.create(null))[p.id] ||= Object.create(null));
  for (let d = row?.parentElement; d && d.id !== 'vaultTree'; d = d.parentElement) if (d.tagName === 'DETAILS') { d.open = true; if (d.dataset.dir) dirs[d.dataset.dir] = true; }
  row?.scrollIntoView({ block:'center' });
};
ACT['file-line'] = el => go({ view:'line', line:el.dataset.line, ...(el.dataset.step ? { step:el.dataset.step } : {}) });
ACT['file-download'] = () => {};   // The link downloads by itself; this only keeps the click from being taken for something else.
ACT['file-add'] = () => {
  const input = document.createElement('input');
  input.type = 'file'; input.multiple = true; input.hidden = true;
  input.onchange = async () => {
    const p = project(), picked = [...input.files].map(f => ({ name:f.name, blob:f, type:f.type }));
    input.remove();
    if (!picked.length) return;
    try {
      const saved = await uploadFiles(p, picked, 'files/added');
      await afterCanvasChange(p);
      if (saved.length === 1 && fvItem(project(), saved[0].path)) fvOpen(project(), saved[0].path);
    } catch (error) { toast(error.message); }
  };
  document.body.append(input);
  input.click();
};
function fileRename(p, it, anchor) {
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'fileCommandTitle');
  const ext = it.folder ? '' : (/\.[^./]+$/.exec(it.path) || [''])[0], stem = it.folder ? it.title : flBase(it.path).slice(0, flBase(it.path).length - ext.length);
  dialog.innerHTML = `<form><h2 id="fileCommandTitle">Rename</h2><label for="fileNameInput">Name</label><div class="fl-name-row"><input id="fileNameInput" maxlength="140" value="${esc(stem)}" autocomplete="off" required>${ext ? `<span class="fl-ext">${esc(ext)}</span>` : ''}</div><p class="command-error" role="alert" hidden></p><div class="command-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Save</button></div></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (anchor?.isConnected) anchor.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault(); const submit = $('button[type="submit"]', dialog); submit.disabled = true;
    try {
      const done = await api(`${pathFor(p.id)}/files/rename`, { method:'POST', body:{ path:it.path, name:$('input', dialog).value } });
      dialog.close();
      // Renamed from the viewer, the viewer stays on it under its new name.
      if (fvShown() && FV.key === it.path) FV.key = done.path; else if (flState().open) flState().open = done.path;
      await afterCanvasChange(p);
    } catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = needsNewServer(error); submit.disabled = false; }
  };
  dialog.showModal();
  $('input', dialog).select();
}
async function restoreFile(p, removed) {
  try { await api(`${pathFor(p.id)}/files/restore`, { method:'POST', body:{ removed } }); await afterCanvasChange(p); }
  catch (error) { toast(needsNewServer(error)); }
}
ACT['file-restore'] = el => restoreFile(project(), el.dataset.removed);
ACT['file-menu'] = el => {
  const p = project(), it = flByKey(el.dataset.key); if (!it) return;
  if (!can('files')) return;
  openMenu(el, [
    { label:'Rename', icon:'pen', fn:() => fileRename(p, it, el) },
    { sep:true },
    { label:'Delete', icon:'trash', fn:() => fileDelete(p, it) },
  ], { align:'right' });
};
async function fileDelete(p, it) {
  try {
    const { removed } = await api(`${pathFor(p.id)}/files/delete`, { method:'POST', body:{ path:it.path } });
    flState().open = null;
    await afterCanvasChange(p);
    toast(`${it.title} deleted`, removed ? { label:'Undo', fn:() => restoreFile(p, removed) } : null);
  } catch (error) { toast(needsNewServer(error)); }
}
// The sheet sits under the project bar, as tall as the page that scrolls beside it.
const flTop = () => { const v = $("#view"); if (v) document.documentElement.style.setProperty("--fl-top", `${Math.round((typeof pageRect === "function" ? pageRect(v) : v.getBoundingClientRect()).top)}px`); };
addEventListener("resize", flTop);
addEventListener("penecho:page-scale-change", flTop);
