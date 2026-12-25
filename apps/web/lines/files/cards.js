// A file as a card, a row and a sheet.
// Direction A: a calm gallery. The picture sits on a recessed paper mat, and the card keeps only what differs
// from one card to the next: its name, its line or date, who made it when that is not you, and its size when size matters.
function flCardHTML(p, it) {
  const items = it.items || [it], many = items.length > 1, st = flState(), line = flLine(p, it);
  const page = it.kind === 'page' ? flPageUrl(p, it) : '';
  const preview = page ? `<div class="fl-page-preview" data-page-url="${esc(`${page}${page.includes('?') ? '&' : '?'}v=${Math.round(it.mtime || 0)}`)}" aria-hidden="true" inert></div>` : '';
  const ext = !many && !it.pic && !it.canvas && !it.folder && it.kind !== 'artifact' ? (/\.([^./]{1,5})$/.exec(it.path) || [])[1] : '';
  const thumbUrl = flCardThumbUrl(p, it, 640);
  const thumb = thumbUrl ? `<img src="${esc(thumbUrl)}" alt="" loading="lazy" decoding="async">${preview}` : `<span class="fl-mark">${ic(FL_ICON[it.kind] || 'file', 26)}${ext ? `<small>${esc(ext)}</small>` : ''}</span>${preview}`;
  // Its line, or a Canvas's old project label in My Canvases, is shown unless it only repeats the item's own name; then its date is.
  const lineName = line && !sameCanvasName(line.title, it.title) ? line.title : '';
  const group = p.myCanvases && !S.cvGroup && it.canvas?.group && !sameCanvasName(it.canvas.group, it.title) ? it.canvas.group : '';
  const when = it.mtime ? shortWhen(it.mtime) : '';
  const where = lineName ? `${lineName}${when ? ` · ${when}` : ''}` : (group || when || (it.kind === 'artifact' ? '' : 'Project folder'));
  const ai = flMade(it) ? `<span class="fl-ai" title="Made by ${esc(agentInfo(it.by).name)}">AI</span>` : '';
  const fav = many ? '' : flFavButton(p, it, `fl-fav${flIsFav(p, it.key) ? ' on' : ''}`);
  const more = many ? '' : it.canvas
    ? `<button type="button" class="icon-btn tiny fl-more cv-more" data-act="canvas-menu" data-source="${esc(it.source)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 16)}</button>`
    : it.kind === 'artifact' || !can('files') ? '' : `<button type="button" class="icon-btn tiny fl-more" data-act="file-menu" data-key="${esc(it.key)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 16)}</button>`;
  const tags = new Set(items.map(flTag)), tag = tags.size === 1 ? [...tags][0] : 'Mixed Tasks';
  const sized = items.every(x => Number.isFinite(x.size)), size = sized && flSizesOnCards() ? flBytes(items.reduce((n, x) => n + x.size, 0)) : '';
  const picked = items.every(x => flSelected().has(x.key));
  const check = can('files') && items.every(flSelectable) ? `<button type="button" class="fl-select" data-act="file-select" data-key="${esc(it.key)}" role="checkbox" aria-checked="${picked}" aria-label="Select ${esc(many ? flStackName(it) : it.title)}">${ic('check', 14)}</button>` : '';
  const kind = st.kind === 'all' && st.by !== 'kind' ? `<span class="fl-k">${ic(FL_ICON[it.kind] || 'file', 12)}${esc(FL_LABEL[it.kind] || 'File')}</span>` : '';
  const bleed = it.kind === 'page' || it.kind === 'picture';
  return `<div class="fl-card ${it.canvas ? 'cv-card' : ''} ${many ? 'fl-stack' : ''} ${st.open === it.key ? 'on' : ''} ${check && picked ? 'picked' : ''}" data-act="file-pick" data-key="${esc(it.key)}" ${it.canvas ? `data-source="${esc(it.source)}"` : ''} role="button" tabindex="0" aria-pressed="${st.open === it.key}">
    <div class="fl-thumb ${bleed ? 'is-bleed' : ''}">
      <div class="fl-paper ${flThumbClass(it.kind)} ${thumbUrl ? 'has-pic' : ''}">${thumb}</div>
      ${many ? `<span class="fl-stack-n">${items.length}</span>` : ''}${kind}${tag ? `<span class="fl-tag">${esc(tag)}</span>` : ''}
    </div>
    ${check}
    <div class="fl-tx"><div class="fl-title-row"><b>${esc(many ? flStackName(it) : it.title)}</b><span class="fl-card-acts">${fav}${more}</span></div><div class="fl-by">${ai}<span class="fl-where">${esc(where)}</span>${size ? `<span class="fl-size" ${it.canvas || it.folder ? `title="${it.canvas ? 'The Canvas file' : 'The page’s index file'}"` : ''}>${esc(size)}</span>` : ''}</div></div>
  </div>`;
}
// Direction A's list: one row per file, with the facts the gallery hides.
function flRowHTML(p, it) {
  const items = it.items || [it], many = items.length > 1, st = flState(), line = flLine(p, it);
  const thumbUrl = flCardThumbUrl(p, it, 120);
  const thumb = thumbUrl ? `<img src="${esc(thumbUrl)}" alt="" loading="lazy" decoding="async">` : `<span class="fl-row-mark">${ic(FL_ICON[it.kind] || 'file', 17)}</span>`;
  const tags = new Set(items.map(flTag)), tag = tags.size === 1 ? [...tags][0] : 'Mixed Tasks';
  const sized = items.every(x => Number.isFinite(x.size)), size = sized ? flBytes(items.reduce((n, x) => n + x.size, 0)) : '';
  const picked = items.every(x => flSelected().has(x.key));
  const check = can('files') && items.every(flSelectable) ? `<button type="button" class="fl-select" data-act="file-select" data-key="${esc(it.key)}" role="checkbox" aria-checked="${picked}" aria-label="Select ${esc(many ? flStackName(it) : it.title)}">${ic('check', 13)}</button>` : `<span></span>`;
  const fav = many ? '' : flFavButton(p, it, `fl-fav${flIsFav(p, it.key) ? ' on' : ''}`);
  const more = many ? '' : it.canvas
    ? `<button type="button" class="icon-btn tiny fl-more cv-more" data-act="canvas-menu" data-source="${esc(it.source)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 15)}</button>`
    : it.kind === 'artifact' || !can('files') ? '' : `<button type="button" class="icon-btn tiny fl-more" data-act="file-menu" data-key="${esc(it.key)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 15)}</button>`;
  const group = p.myCanvases && it.canvas?.group && !sameCanvasName(it.canvas.group, it.title) ? it.canvas.group : '';
  const where = line ? line.title : group || '—';
  const by = it.by === 'you' ? 'You' : agentInfo(it.by).name;
  return `<div class="fl-card fl-row ${it.canvas ? 'cv-card' : ''} ${many ? 'fl-stack' : ''} ${st.open === it.key ? 'on' : ''} ${check && picked ? 'picked' : ''}" data-act="file-pick" data-key="${esc(it.key)}" ${it.canvas ? `data-source="${esc(it.source)}"` : ''} role="button" tabindex="0" aria-pressed="${st.open === it.key}">
    ${check}
    <div class="fl-row-thumb">${thumb}</div>
    <div class="fl-row-name"><b>${esc(many ? flStackName(it) : it.title)}</b><span class="fl-row-sub">${esc(FL_LABEL[it.kind] || 'File')}${tag ? ` · <em class="fl-row-tag">${esc(tag)}</em>` : ''}</span></div>
    <span class="fl-row-where fl-col-md">${esc(where)}</span>
    <span class="fl-row-by fl-col-md">${esc(by)}</span>
    <span class="fl-row-when fl-col-md">${esc(flWhen(it.mtime))}</span>
    <span class="fl-row-size">${esc(size)}</span>
    <span class="fl-row-acts">${fav}${more}</span>
  </div>`;
}
const flTableHTML = cards => `<div class="fl-rows">
  <div class="fl-thead" aria-hidden="true"><span></span><span></span><span>Name</span><span class="fl-col-md">Task</span><span class="fl-col-md">Creator</span><span class="fl-col-md">Date modified</span><span class="fl-row-size">Size</span><span></span></div>
  ${cards}</div>`;

const FL_SECTION_MOST = 60;
const FL_WALL_MOST = 120;
const FL_MORE_SELECTOR = '[data-act="file-more"]';
const FL_MORE_HTML = '<button type="button" class="btn sm fl-all" data-act="file-more">Show more</button>';
// Both Deleted lists identify an item from its preserved content, before Restore.
function deletedFileHTML(p, item, kind) {
  const image = item.preview?.kind === 'image' && item.preview.path, excerpt = item.preview?.kind === 'text' && item.preview.text;
  const title = item.title || 'File', type = item.fileType || (kind === 'canvases' ? 'Canvas' : 'File');
  const thumb = image ? `<button type="button" class="del-thumb" data-act="deleted-preview" data-kind="${kind}" data-removed="${esc(item.removed)}" aria-label="Preview ${esc(title)}"><img src="${esc(fileUrl(p, image))}" alt="" loading="lazy"><span class="del-thumb-missing" hidden>Preview unavailable</span></button>`
    : `<span class="del-kind" aria-hidden="true">${ic(kind === 'canvases' ? 'canvas' : FILE_ICON(item.path || ''), 24)}<small>${esc(type)}</small></span>`;
  const facts = [type, Number.isFinite(item.size) ? (item.size < 1024 ? `${item.size} B` : fvSize(item.size)) : '', `deleted ${agoWords(item.deletedAt)}`, daysLeft(item.goneAt)].filter(Boolean).join(' · ');
  return `<article class="del-row del-file-row">${thumb}<div class="del-main"><strong>${esc(title)}</strong>
    ${item.path || item.source ? `<span class="del-location">${esc(item.path || item.source)}</span>` : ''}
    ${excerpt ? `<p class="del-excerpt">${esc(excerpt)}</p>` : !image ? '<span class="del-unavailable">Preview unavailable</span>' : ''}
    <span>${esc(facts)}</span></div><div class="del-actions"><button type="button" class="btn sm" data-act="${kind === 'canvases' ? 'canvas-restore' : 'file-restore'}" data-removed="${esc(item.removed)}">Restore</button>
    ${!image && !excerpt && item.downloadPath ? `<a class="del-download" href="${esc(fileUrl(p, item.downloadPath, true))}" download>Download file</a>` : ''}</div></article>`;
}
let deletedPreviewAnchor = null;
function closeDeletedPreview() {
  closeLightbox();
  if (deletedPreviewAnchor?.isConnected) deletedPreviewAnchor.focus({ preventScroll:true });
  deletedPreviewAnchor = null;
}
ACT['deleted-preview'] = el => {
  const p = project(), item = ['files', 'canvases'].includes(el.dataset.kind) && p.deleted?.[el.dataset.kind]?.find(x => x.removed === el.dataset.removed);
  if (item?.preview?.kind !== 'image' || !item.preview.path) return;
  ++FV.opening;
  deletedPreviewAnchor = el;
  const b = $('#lightbox');
  b.innerHTML = `<div class="lb-card lb-image-card deleted-image-preview" role="dialog" aria-modal="true" aria-label="${esc(item.title)}"><header><strong>${esc(item.title)}</strong><button type="button" class="icon-btn" data-act="deleted-preview-close" aria-label="Close">${ic('x', 18)}</button></header>
    <div class="lb-image-viewport" tabindex="0" role="group" aria-label="Image preview. Scroll to zoom. Drag to move."><img src="${esc(fileUrl(p, item.preview.path))}" alt="${esc(item.title)}" draggable="false"></div>
    <div class="lb-image-tools"><span>Scroll to zoom · Drag to move</span><div class="lb-image-controls"><button type="button" class="btn sm" data-zoom="out" aria-label="Zoom out">${ic('minus', 16)}</button><output aria-label="Image zoom">100%</output><button type="button" class="btn sm" data-zoom="in" aria-label="Zoom in">${ic('plus', 16)}</button><button type="button" class="btn sm" data-zoom="fit">Fit</button></div></div></div>`;
  b.hidden = false;
  wireImagePreview($('.deleted-image-preview', b));
  $('[data-act="deleted-preview-close"]', b).focus();
};
ACT['deleted-preview-close'] = closeDeletedPreview;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('.deleted-image-preview')) { e.preventDefault(); e.stopPropagation(); closeDeletedPreview(); }
}, true);
document.addEventListener('pointerdown', e => {
  if (e.target.id === 'lightbox' && $('.deleted-image-preview')) { e.stopPropagation(); closeDeletedPreview(); }
}, true);
document.addEventListener('error', e => {
  if (!e.target.matches?.('.del-thumb img')) return;
  e.target.hidden = true;
  const thumb = e.target.closest('.del-thumb'); thumb.disabled = true;
  $('.del-thumb-missing', thumb).hidden = false;
}, true);
// The one toolbar stays in place while the results are drawn again, so typing in the search is never interrupted.
function flToolbarHTML(p) {
  const st = flState(), shelf = flShelfAny(p), active = flActiveFilters(st);
  let totalAll = 0;
  const counts = new Map();
  if (shelf && shelf.counts) {
    totalAll = Number(shelf.total ?? shelf.counts.all) || 0;
    for (const [k, n] of Object.entries(shelf.counts)) counts.set(k, Number(n) || 0);
  } else {
    const all = flItems(p);
    totalAll = all.length;
    for (const it of all) {
      const kind = flGroup(it.kind);
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }
  }
  const chips = FL_KINDS.map(([k, label, icon]) => { const n = k === 'all' ? totalAll : (counts.get(k) || 0); return n || k === 'all' || st.kind === k ? `<button type="button" class="fl-chip ${st.kind === k ? 'on' : ''}" data-act="file-kind" data-kind="${k}" aria-pressed="${st.kind === k}">${ic(icon, 14)}${label} <em>${n}</em></button>` : ''; }).join('');
  const search = `<label class="fl-search">${ic('search', 15)}<input id="flQ" type="text" inputmode="search" placeholder="Find a file" aria-label="Find a file" value="${esc(st.q)}" autocomplete="off" spellcheck="false">${st.q ? `<button type="button" class="fl-search-clear" data-act="file-search-clear" aria-label="Clear search">${ic('x', 12)}</button>` : ''}</label>`;
  return `<div class="fl-toolbar">
    <div class="fl-kinds" role="tablist" aria-label="Kinds">${chips}</div>
    <div class="fl-tools">${search}
      <button type="button" id="flFilters" class="fl-filter fl-filters ${active.length ? 'on' : ''}" data-act="file-filter" aria-haspopup="menu" aria-label="Filters${active.length ? `, ${active.length} active` : ''}">${ic('filters', 14)}Filters${active.length ? `<em class="fl-filter-n">${active.length}</em>` : ''}</button>
      <button type="button" id="flSort" class="fl-filter fl-sort" data-act="file-sort" aria-haspopup="menu">${esc((FL_SORTS.find(([v]) => v === st.by) || FL_SORTS[0])[1])}${ic('down', 14)}</button>
      <div class="fl-view" role="group" aria-label="Layout">
        <button type="button" data-act="file-view" data-v="grid" class="${st.view === 'list' ? '' : 'on'}" aria-pressed="${st.view === 'list' ? 'false' : 'true'}" aria-label="Gallery view" title="Gallery view">${ic('gallery', 14)}</button>
        <button type="button" data-act="file-view" data-v="list" class="${st.view === 'list' ? 'on' : ''}" aria-pressed="${st.view === 'list' ? 'true' : 'false'}" aria-label="List view" title="List view">${ic('rows', 14)}</button>
      </div>
    </div></div>`;
}

// An empty list says why: a search or filter that matched nothing is not an empty collection.
function flEmptyWords(p, allCount, hasFavs) {
  const st = flState();
  if (st.fav) return hasFavs ? 'No favourites match' : 'No favourites yet';
  return allCount ? 'No matching files' : 'No Canvases or files yet';
}
function flBodyParts(p) {
  const st = flState(), selected = flSelected(), active = flActiveFilters(st);
  const shelf = flUseShelf(p) ? flShelfDisplay(p) : null;
  const shelfLoading = !shelf && flUseShelf(p) && (flUnusedQuery(flShelfQuery(p)) || (FL_SHELF.inflight.size > 0 && p.partial && !(p.parts || []).includes('files')));
  let allCount = 0, hasFavs = false, shown = [], shownCount = 0, shownBytesText = '', list = [], hasMore = false;
  if (shelf) {
    allCount = shelf.total;
    hasFavs = shelf.hasFavorites;
    list = shelf.items;
    shown = list.flatMap(it => it.items || [it]);
    shownCount = shelf.shownTotal;
    shownBytesText = flBytes(shelf.shownBytes);
    hasMore = Boolean(shelf.hasMore);
  } else if (!shelfLoading) {
    const all = flItems(p);
    allCount = all.length;
    hasFavs = all.some(it => flIsFav(p, it.key));
    shown = flShown(p);
    shownCount = shown.length;
    shownBytesText = flTotal(shown);
    if (selected.size) {
      const matching = new Set(shown.map(it => it.key));
      for (const key of selected) if (!matching.has(key)) selected.delete(key);
    }
    list = flStacked(shown);
  }
  // What is on, as removable chips, with the count and size of what is left.
  const pickedFilters = [...active, ...(st.q.trim() ? [{ key:'q', label:`“${st.q.trim()}”` }] : [])];
  const strip = pickedFilters.length ? `<div class="fl-active">
      ${pickedFilters.map(f => `<span class="fl-chip-f">${esc(f.label)}<button type="button" data-act="file-unfilter" data-f="${f.key}" aria-label="Remove ${esc(f.label)}">${ic('x', 11)}</button></span>`).join('')}
      <button type="button" class="link fl-clear-all" data-act="file-reset-filters">Clear all</button>
      <span class="fl-strip-meta"><span><b>${shownCount}</b> ${shownCount === 1 ? 'file' : 'files'} · ${shownBytesText || flTotal(shown)}</span>${shown.some(flSelectable) ? `<button type="button" class="link" data-act="file-select-all">Select all</button>` : ''}</span>
    </div>` : '';
  // My Canvases: the names of old Canvas projects as a filter, as before (canvases.js).
  const labels = p.myCanvases ? (shelf?.canvasGroups?.length ? shelf.canvasGroups : (typeof canvasGroups === 'function' ? canvasGroups(p) : [])) : [];
  const cvGroups = labels.length && (st.kind === 'all' || st.kind === 'canvas') ? `<div class="cv-groups" role="group" aria-label="Show">
      <button type="button" class="cv-group ${S.cvGroup ? '' : 'on'}" data-act="canvas-group" data-group="" aria-pressed="${!S.cvGroup}">All</button>
      ${labels.map(g => `<button type="button" class="cv-group ${S.cvGroup === g ? 'on' : ''}" data-act="canvas-group" data-group="${esc(g)}" aria-pressed="${S.cvGroup === g}">${ic('files', 13)}${esc(g)}</button>`).join('')}
      ${S.cvGroup ? `<button type="button" class="btn sm cv-make" data-act="canvas-group-project">${ic('plus', 14)}Make ${esc(S.cvGroup)} a project</button>` : ''}</div>` : '';
  // Newest first and Largest first are one continuous wall; By kind keeps its quiet sections.
  const row = st.view === 'list', cardHTML = row ? flRowHTML : flCardHTML;
  const wrapCards = html => row ? flTableHTML(html) : `<div class="fl-grid">${html}</div>`;
  const mode = st.by === 'kind' ? '' : JSON.stringify([p.id, st.by, st.view]);
  let count = 0, content = '';
  if (shelfLoading) {
    content = '<div class="fl-empty"><p role="status">Loading files…</p></div>';
  } else if (st.by === 'kind' && shelf?.sections) {
    if (!shelf.sections.length) {
      const narrowed = pickedFilters.length || st.kind !== 'all';
      const words = !allCount ? 'Add a Canvas or some files to get started.' : narrowed ? 'Try clearing a filter or broadening your search.' : 'Nothing here.';
      content = `<div class="fl-empty"><h4>${esc(flEmptyWords(p, allCount, hasFavs))}</h4><p>${esc(words)}</p>${narrowed ? `<button type="button" class="btn sm" data-act="file-reset-filters">Reset filters</button>` : ''}</div>`;
    } else {
      content = shelf.sections.map(sec => {
        const key = sec.group, its = sec.items || [], n = sec.totalCount ?? its.reduce((sum, it) => sum + (it.items ? it.items.length : 1), 0);
        const itemCount = sec.itemCount ?? its.length;
        const name = sec.label || FL_KINDS.find(k => k[0] === key)?.[1] || key;
        return `<section class="fl-sec" data-group="${esc(key)}"><h3>${esc(name)}<em>${n}</em></h3>${wrapCards(its.map(it => cardHTML(p, it)).join(''))}${itemCount > its.length ? `<button type="button" class="btn sm fl-all" data-act="file-section" data-group="${esc(key)}">Show all ${itemCount}</button>` : ''}</section>`;
      }).join('');
    }
  } else if (!list.length) {
    const narrowed = pickedFilters.length || st.kind !== 'all';
    const words = !allCount ? 'Add a Canvas or some files to get started.' : narrowed ? 'Try clearing a filter or broadening your search.' : 'Nothing here.';
    content = `<div class="fl-empty"><h4>${esc(flEmptyWords(p, allCount, hasFavs))}</h4><p>${esc(words)}</p>${narrowed ? `<button type="button" class="btn sm" data-act="file-reset-filters">Reset filters</button>` : ''}</div>`;
  } else if (st.by === 'kind') {
    const groups = new Map(), order = FL_KINDS.map(k => k[0]);
    for (const it of list) { const key = flGroup(it.kind); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(it); }
    content = [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([key, its]) => {
      const n = its.reduce((sum, it) => sum + (it.items ? it.items.length : 1), 0), open = st.openPlace === key, shownIts = open ? its : its.slice(0, FL_SECTION_MOST);
      const name = FL_KINDS.find(k => k[0] === key)?.[1] || key;
      return `<section class="fl-sec" data-group="${esc(key)}"><h3>${esc(name)}<em>${n}</em></h3>${wrapCards(shownIts.map(it => cardHTML(p, it)).join(''))}${its.length > shownIts.length ? `<button type="button" class="btn sm fl-all" data-act="file-section" data-group="${esc(key)}">Show all ${its.length}</button>` : ''}</section>`;
    }).join('');
  } else if (shelf) {
    count = list.length;
  } else {
    // A big folder draws its newest first and the rest on Show more, as the capped sections did: thousands of cards at once take seconds.
    const wall = JSON.stringify([p.id, st.kind, st.who, st.size, st.usage, st.fav, st.q.trim(), st.by, st.view, S.cvGroup]);
    if (st.wall !== wall) Object.assign(st, { wall, more:0 });
    count = Math.min(list.length, FL_WALL_MOST * (1 + st.more));
    hasMore = count < list.length;
  }
  const goneCanvases = p.deleted?.canvases || [], goneFiles = p.deleted?.files || [];
  const gone = goneCanvases.length || goneFiles.length ? `<section class="cv-gone" aria-label="Deleted"><header class="sec-head"><h2>Deleted</h2></header>
    <p class="cv-gone-note">Each one leaves this list and is removed for good 7 days after it was deleted.</p>
    ${goneCanvases.map(g => deletedFileHTML(p, g, 'canvases')).join('')}
    ${goneFiles.map(g => deletedFileHTML(p, g, 'files')).join('')}</section>` : '';
  const picked = selected.size, deletable = picked && can('files') ? shown.filter(flSelectable) : [];
  const hasUnloaded = Boolean(shelf && (shelf.hasMore || shown.length < shelf.shownTotal));
  const selQKey = shelf ? flShelfSelectionQueryKey(flShelfQuery(p)) : '';
  const allSelHit = Boolean(FL_SHELF.allSelected && FL_SHELF.allSelected.projectId === p.id && FL_SHELF.allSelected.qKey === selQKey && FL_SHELF.allSelected.shelfRev === flEffectiveShelfRev(p));
  const selectAllCount = hasUnloaded ? Math.max(deletable.length, Number(shelf.selectableTotal ?? shelf.shownTotal) || 0) : deletable.length;
  const canSelectMore = deletable.some(it => !flSelected().has(it.key)) || (hasUnloaded && !allSelHit && picked < selectAllCount);
  const chosen = picked ? (shelf ? [...selected].map(k => flByKey(k)).filter(Boolean) : flItems(p).filter(it => selected.has(it.key))) : [];
  const chosenBytesText = allSelHit && Number.isFinite(FL_SHELF.allSelected?.bytes) ? flBytes(FL_SHELF.allSelected.bytes) : flTotal(chosen);
  const bar = picked ? `<div class="fl-selbar" role="region" aria-label="Selected files"><b>${picked} selected</b><span>${chosenBytesText}</span>
      ${canSelectMore ? `<button type="button" class="btn sm ghost-b" data-act="file-select-all">Select all ${selectAllCount}</button>` : ''}
      <button type="button" class="btn sm ghost-b" data-act="file-select-clear" ${st.deleting ? 'disabled' : ''}>Clear</button>
      <button type="button" class="btn sm fl-del" data-act="file-delete-selected" ${st.deleting ? 'disabled' : ''}>${ic('trash', 15)}${st.deleting ? 'Deleting…' : 'Delete'}</button></div>` : '';
  const error = st.deleteError ? `<p class="fl-cleanup-note" role="alert">${esc(st.deleteError)}</p>` : '';
  const today = new Date(), year = new Date(today.getFullYear(), 0, 1).getTime();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  const dates = { today:today.setHours(0, 0, 0, 0), yesterday, tomorrow, year };
  const cardState = { selected, open:st.open, kindBadge:st.kind === 'all', sizes:row || flSizesOnCards(),
    editable:can('files'), favorites:can('favorites'), group:p.myCanvases && (row || !S.cvGroup) };
  return {
    p, shelf, shown, shownCount, hasMore, list, count, mode, content, wrapCards, cardHTML, row, dates, cardState, picking:Boolean(picked),
    before:[['.fl-active', strip], ['.fl-cleanup-note', error], ['.cv-groups', cvGroups]],
    after:[['.fl-selbar', bar], ['.cv-gone', gone]],
  };
}

function flCardSignature(model, it) {
  const { p, row, cardState:s, dates:{ today, yesterday, tomorrow, year } } = model;
  const items = it.items || [it], many = items.length > 1;
  const timeLabel = row ? (it.mtime >= today ? 'today' : it.mtime >= yesterday ? 'yesterday' : it.mtime >= year ? 'date' : 'year') :
    (it.mtime >= today && it.mtime < tomorrow ? 'today' : 'date');
  // Include the inputs to the card's labels, media and actions without rendering markup for unchanged cards.
  const fields = JSON.stringify([
    it.title, it.kind, it.path, it.mtime, it.source, Boolean(it.canvas), it.folder,
    flCardThumbUrl(p, it, row ? 120 : 640), it.kind === 'page' && !row ? flPageUrl(p, it) : '',
    flLine(p, it)?.title, s.group ? it.canvas?.group : '', it.by,
    row ? (it.by === 'you' ? 'You' : agentInfo(it.by).name) : (flMade(it) ? agentInfo(it.by).name : ''),
    timeLabel, s.open === it.key, !row && s.kindBadge, items.length, items.map(flTag),
    s.sizes && items.every(x => Number.isFinite(x.size)) ? items.reduce((n, x) => n + x.size, 0) : null,
    s.editable && items.every(flSelectable), items.every(x => s.selected.has(x.key)), s.favorites && !many ? flIsFav(p, it.key) : null,
  ]);
  let hash = 2166136261;
  for (let i = 0; i < fields.length; i++) hash = Math.imul(hash ^ fields.charCodeAt(i), 16777619);
  return `${fields.length}-${(hash >>> 0).toString(36)}`;
}
function flSignedCardHTML(model, it, sig = flCardSignature(model, it)) {
  return model.cardHTML(model.p, it).replace('<div ', `<div data-sig="${sig}" `);
}
function flBodyHTML(p, model = flBodyParts(p)) {
  const { before, after, list, count, mode, wrapCards, row, picking, hasMore } = model;
  const content = mode && count ? wrapCards(list.slice(0, count).map(it => flSignedCardHTML(model, it)).join('')) +
    (hasMore ? FL_MORE_HTML : '') : model.content;
  return `${before.map(([, html]) => html).join('')}
    <div class="fl-list ${row ? 'is-list' : ''} ${picking ? 'picking' : ''}">${content}</div>
    ${after.map(([, html]) => html).join('')}`;
}

// The one chosen: as it is in the list (a stack included), or any single file, such as one picture of a stack.
function flChosen(p, list) {
  const key = flState().open; if (!key) return null;
  return (list || (flUseShelf(p) ? flShelfAny(p)?.items : null) || flStacked(flShown(p))).find(it => it.key === key)
    || FL_SHELF.itemsByKey.get(p?.id)?.get(key)
    || flItems(p).find(it => it.key === key) || null;
}
// Where the file came from on its line: its step among its neighbours, as small nodes.
function flMini(l, step) {
  const at = Math.max(0, l.stations.findIndex(s => s.id === step)), from = Math.max(0, Math.min(at - 3, l.stations.length - 7)), shown = l.stations.slice(from, from + 7);
  const colour = s => (s.kind === 'ask' || s.kind === 'note' || s.kind === 'canvas' || s.kind === 'meeting' ? 'var(--c-ask)' : 'var(--c-work)');
  return `<div class="fl-mini" aria-hidden="true">${shown.map((s, i) => `${i ? '<s></s>' : ''}<i class="${s.id === step ? 'hl' : ''}" style="border-color:${colour(s)}"></i>`).join('')}</div>`;
}
// Its kind, who made it and when, as the sheet and the viewer (files-view.js) say it.
function flMetaText(it) {
  const who = it.by === 'you' ? 'You' : agentInfo(it.by).name, verb = it.by === 'you' ? (it.kind === 'canvas' ? 'drew it' : 'added it') : 'made it';
  return `${FL_LABEL[it.kind] || 'File'} · ${who} ${verb} · ${flWhen(it.mtime)}`;
}
// The line and step it came from, a link to that step.
function flFromHTML(p, it) {
  const line = flLine(p, it), step = line?.stations && it.step && typeof stationById === 'function' ? stationById(line, it.step) : null;
  const label = step ? (typeof stepLabel === 'function' ? stepLabel(step) : step.label) : '';
  return line ? `<div class="fl-from"><span class="t">From the task</span><button type="button" class="link fl-line" data-act="file-line" data-line="${esc(line.id)}" data-step="${esc(step?.id || '')}">${esc(line.title)}</button>${step ? `${flMini(line, step.id)}<div class="fl-step">${esc(it.by === 'you' ? (step.kind === 'ask' ? 'Added with your request' : label) : `Made in ${label}`)}</div>` : ''}</div>` : '';
}
// A page opens from PenEcho at an address that keeps its folder's shape, so what it loads by relative links (media/x.webp) is there.
const flPageUrl = (p, it) => ((it.folder || it.kind === 'page') && !HOSTED ? `/api/lines/projects/${encodeURIComponent(p.id)}/page/${it.path.split('/').map(encodeURIComponent).join('/')}` : fileUrl(p, it.path));
// The sheet is for a link: what it is, where it was found, and the way to it. Everything else opens in the viewer.
function flSheetHTML(p, it) {
  const items = it.items || [it], many = items.length > 1;
  const bigUrl = flThumbUrl(p, it);
  const big = bigUrl ? `<img src="${esc(bigUrl)}" alt="">` : `<span class="fl-mark big">${ic(FL_ICON[it.kind] || 'file', 38)}</span>`;
  const opens = it.canvas || it.kind === 'page' || it.kind === 'artifact' || it.kind === 'picture' || it.kind === 'meeting' || /\.(md|txt|html?)$/i.test(it.path);
  const openWord = it.kind === 'artifact' ? 'Open on claude.ai' : it.canvas ? 'Open Canvas' : 'Open';
  const acts = many ? '' : `<div class="fl-acts">
      ${opens ? `<button type="button" class="btn primary sm" data-act="file-open" data-key="${esc(it.key)}">${ic(it.kind === 'artifact' ? 'link' : it.canvas ? 'canvas' : 'eye', 15)}${openWord}</button>` : ''}
      ${it.kind === 'artifact' ? `<button type="button" class="btn sm" data-act="file-copy-link" data-key="${esc(it.key)}">${ic('copy', 15)}Copy link</button>` : it.canvas?.library ? '' : it.canvas?.slides ? pptDownloadButton(it.canvas, 'btn sm') : `<a class="btn sm ${opens ? '' : 'primary'}" data-act="file-download" href="${esc(fileUrl(p, it.canvas ? it.canvas.path : it.path, true))}" download>${ic('download', 15)}Download</a>`}
      ${it.kind === 'artifact' || it.canvas?.library ? '' : `<button type="button" class="btn sm" data-act="file-vault" data-key="${esc(it.key)}">${ic('vault', 15)}Show in Vault</button>`}
      ${flFavButton(p, it, `fl-dots fl-fav${flIsFav(p, it.key) ? ' on' : ''}`)}
      ${it.canvas ? `<button type="button" class="icon-btn fl-dots" data-act="canvas-menu" data-source="${esc(it.source)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 17)}</button>` : it.kind === 'artifact' ? '' : `<button type="button" class="icon-btn fl-dots" data-act="file-menu" data-key="${esc(it.key)}" aria-label="More for ${esc(it.title)}" title="More">${ic('more', 17)}</button>`}
    </div>`;
  const strip = many ? `<div class="fl-strip">${items.map(x => `<button type="button" data-act="file-pick" data-key="${esc(x.key)}" title="${esc(x.title)}">${flStripThumb(p, x)}</button>`).join('')}</div>` : '';
  return `<div class="fl-big-wrap"><div class="fl-big ${bigUrl ? 'has-pic' : flThumbClass(it.kind)}">${big}</div><button type="button" class="icon-btn fl-x" data-act="file-close" aria-label="Close">${ic('x', 16)}</button></div>
    <div class="fl-in"><h3>${esc(many ? flStackName(it) : it.title)}</h3><div class="fl-meta">${esc(flMetaText(it))}</div>
    ${acts}${strip}${flFromHTML(p, it)}
    ${many ? '' : `<dl class="fl-dl"><dt>${it.kind === 'artifact' ? 'Link' : 'Where'}</dt><dd class="fl-path">${esc(it.path)}</dd><dt>Kind</dt><dd>${esc(FL_LABEL[it.kind] || 'File')}</dd></dl>`}</div>`;
}

// The header says how much is in view: "8 canvases" in My Canvases, "8 items" on the tab.
function flHeadingCount(n) {
  const st = flState();
  return `${n} ${st.kind === 'canvas' ? (n === 1 ? 'canvas' : 'canvases') : (n === 1 ? 'item' : 'items')}`;
}

const FL_SCROLL_IDLE_MS = 160;
let flFilesHost = null, flScrollTarget = null, flScrollTimer = null;
let flScrolling = false, flPendingRefresh = false;
let flMoreObserver = null, flMoreTarget = null;
const flBodyModels = new WeakMap();
let flBodyRender = 0, flInitialBody = null;

function flBodyModel(host) {
  if (!host) return null;
  if (flInitialBody && host.dataset.render === flInitialBody.render) {
    flBodyModels.set(host, flInitialBody.model);
    flInitialBody = null;
  }
  return flBodyModels.get(host);
}
const flWallContainer = host => host?.querySelector?.('.fl-list > .fl-grid, .fl-list > .fl-rows');

function flFilesUnmount() {
  flMoreObserver?.disconnect();
  flMoreObserver = flMoreTarget = null;
  if (flScrollTarget) flScrollTarget.removeEventListener('scroll', flScroll);
  if (flScrollTimer !== null) clearTimeout(flScrollTimer);
  flFilesHost = flScrollTarget = flScrollTimer = null;
  flScrolling = flPendingRefresh = false;
}
function flScroll() {
  flScrolling = true;
  if (flScrollTimer !== null) clearTimeout(flScrollTimer);
  flScrollTimer = setTimeout(() => {
    flScrollTimer = null;
    if (flFilesHost !== $('#flBody')) { flFilesUnmount(); return; }
    flScrolling = false;
    if (flPendingRefresh) refreshFiles();
    flPreviewFlush();
  }, FL_SCROLL_IDLE_MS);
}
function flFilesMount(host) {
  if (flFilesHost !== host) {
    flFilesUnmount();
    flFilesHost = host;
    if (typeof setTimeout === 'function' && typeof clearTimeout === 'function') {
      const view = $('#view');
      flScrollTarget = view?.addEventListener ? view : (typeof window !== 'undefined' ? window : null);
      flScrollTarget?.addEventListener('scroll', flScroll, { passive:true });
    }
    flWatchView();
  }
  flMoreMount(host);
}
