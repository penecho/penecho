// The Files page: what is on the shelf.
// Canvases & files (N3): everything a project holds on one page. Kinds to filter by, who made it, by time or by kind,
// cards with a picture where there is one. A card opens in the viewer over the page (files-view.js); a link opens in a sheet on the right.
// The server says what each file is, which line and step hold it and who made it (project-files.js). A Canvas keeps its own card menu (canvases.js).
// The design: docs/design/next/files.html.
Object.assign(ICONS, {
  page:'<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 8.5h17M6 6.5h.01M8 6.5h.01"/>',
  meeting:'<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
  data:'<rect x="4" y="4.5" width="16" height="15" rx="1.5"/><path d="M4 9.5h16M4 14.5h16M10 4.5v15"/>',
  vault:'<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M12 9v-1M15 12h1"/>',
  gallery:'<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
  rows:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  filters:'<path d="M4 6h16M7 12h10M10 18h4"/>',
});
const FL_KINDS = [['all', 'All', 'files'], ['canvas', 'Canvases', 'canvas'], ['page', 'Pages and prototypes', 'page'], ['artifact', 'Claude Artifacts', 'link'], ['slides', 'Slides', 'slides'], ['document', 'Documents', 'doc'], ['picture', 'Pictures', 'image'], ['meeting', 'Meetings', 'meeting'], ['other', 'Other', 'data']];
const FL_LABEL = { canvas:'Canvas', page:'Page', artifact:'Claude Artifact', slides:'Slides', document:'Document', picture:'Picture', data:'Spreadsheet', media:'Media', meeting:'Meeting', file:'File' };
const FL_ICON = { canvas:'canvas', page:'page', artifact:'link', slides:'slides', document:'doc', picture:'image', data:'data', media:'play', meeting:'meeting' };
// Spreadsheets, media and any other file (a .zip, .dmg, .json…) are counted under Other.
const flGroup = kind => (kind === 'data' || kind === 'media' || kind === 'file' ? 'other' : kind);
const flState = () => (S.fl ||= { kind:'all', who:'all', by:'time', view:'grid', q:'', open:null, openPlace:'', entered:'' });
const flBytes = bytes => {
  if (!Number.isFinite(bytes)) return 'Size unavailable';
  const units = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return `${i ? Number(bytes.toFixed(1)) : bytes} ${units[i]}`;
};
// Only files worth a second look carry a word about their line; a file on a current line says nothing.
const flTag = it => ({ archived:'Archived Task', deleted:'Deleted Task', unlinked:'No Task' }[it.usage] || '');
const FL_SIZES = [['', 'Any size'], ['1048576', '1 MB or larger'], ['10485760', '10 MB or larger'], ['104857600', '100 MB or larger']];
const FL_USAGES = [['', 'All files'], ['review', 'Could be cleaned up'], ['archived', 'Archived Tasks'], ['deleted', 'Deleted Task leftovers'], ['unlinked', 'No Task link'], ['active', 'In use']];
// What each Task status means, shown in its menu. A file is in use while a current Task or Run, a Topic, understanding.md or MEMORY.md
// links it or names its path, or while it is a Canvas of its own (project-files.js).
const FL_USAGE_NOTES = { review:'Nothing current links to it or names it', archived:'Only archived Tasks use it', deleted:'Its Task was deleted; nothing else uses it', unlinked:'Nothing links to it or names it', active:'In current work, or a Canvas of its own' };
const FL_SORTS = [['time', 'Newest first'], ['kind', 'By kind'], ['size', 'Largest first']];
const FL_WHOS = [['all', 'Everyone'], ['ai', 'Made by AI'], ['you', 'From you']];
// The filters that are on, as the strip under the toolbar names them.
const flActiveFilters = st => [
  st.who !== 'all' ? { key:'who', label:st.who === 'ai' ? 'Made by AI' : 'From you' } : null,
  st.fav ? { key:'fav', label:'Favourites' } : null,
  st.size ? { key:'size', label:(FL_SIZES.find(([v]) => v === String(st.size)) || [])[1] || 'Size' } : null,
  st.usage ? { key:'usage', label:(FL_USAGES.find(([v]) => v === st.usage) || [])[1] || 'Task status' } : null,
].filter(Boolean);
// Sizes stay off the gallery cards until they are worth reading: choosing files, looking for big ones,
// or filtering by size or Line status.
const flSizesOnCards = () => {
  const st = flState();
  return st.by === 'size' || Boolean(st.size) || Boolean(st.usage) || flSelected().size > 0;
};
const flTotal = list => flBytes(list.reduce((n, it) => n + (Number.isFinite(it.size) ? it.size : 0), 0));
const flSelected = () => (flState().selected ||= new Set());
const flSelectable = it => it.kind !== 'artifact' && it.path?.startsWith('files/');
const flBase = file => file.split('/').pop();
// Favourites: the server keeps them with the project. A star shows at once; until the folder's next state agrees, the click wins.
const flFavPending = new Map();
function flIsFav(p, key) {
  const id = `${p.id}\n${key}`, saved = (p.favoriteFiles || []).includes(key);
  if (!flFavPending.has(id)) return saved;
  if (flFavPending.get(id).done && flFavPending.get(id).on === saved) { flFavPending.delete(id); return saved; }
  return flFavPending.get(id).on;
}
const flFavButton = (p, it, cls) => (can('favorites') ? `<button type="button" class="icon-btn ${cls}" data-act="file-fav" data-key="${esc(it.key)}" aria-pressed="${flIsFav(p, it.key)}" aria-label="${flIsFav(p, it.key) ? 'Remove from favourites' : 'Add to favourites'}" title="${flIsFav(p, it.key) ? 'Remove from favourites' : 'Add to favourites'}">${ic('star', cls.includes('tiny') ? 15 : 17)}</button>` : '');
const flStackName = it => `${it.items.length} ${it.kind === 'file' ? 'files' : 'pictures'}`;
// One file in a stack's strip: its picture, or its kind's mark and its name.
const flStripThumb = (p, x) => (x.pic ? `<img src="${esc(flCardThumbUrl(p, x, 120))}" alt="${esc(x.title)}" loading="lazy" decoding="async">` : `<span class="fl-strip-file">${ic(FILE_ICON(x.path), 16)}<small>${esc(x.title)}</small></span>`);

// Everything the page shows, newest first. A server that does not say what files are (an older PenEcho, or penecho.ai) still shows its Canvases.
function flItems(p) {
  if (flUseShelf(p) && p?.partial && !(p.parts || []).includes('files')) {
    const indexed = FL_SHELF.itemsByKey.get(p.id);
    if (indexed?.size) {
      const ver = FL_SHELF.indexVersion;
      if (flItems.shelfCache?.p === p && flItems.shelfCache.ver === ver) return flItems.shelfCache.items;
      const items = [...indexed.values()].filter(it => it && !it.items).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
      flItems.shelfCache = { p, ver, items };
      return items;
    }
  }
  const cache = flItems.cache;
  if (cache?.p === p && cache.files === p?.files && cache.pictures === p?.pictures && cache.artifacts === p?.artifacts) return cache.items;
  const items = [], canvases = new Map((p.pictures || []).filter(c => c.source).map(c => [c.source, c])), told = (p.files || []).some(f => f.kind);
  for (const f of p.files || []) {
    if (!f.kind) continue;
    const c = canvases.get(f.path);
    if (c) { items.push({ key:f.path, path:f.path, kind:f.kind, title:c.title, pic:c.hasPicture ? c.path : '', source:c.source, canvas:c, by:f.by, line:f.line, step:f.step, mtime:c.mtime || f.mtime, size:f.size, usage:f.usage, deletion:f.deletion }); canvases.delete(f.path); continue; }
    items.push({ key:f.path, path:f.path, kind:f.kind, title:f.title || flBase(f.path), pic:f.kind === 'picture' ? f.path : '', by:f.by, line:f.line, step:f.step, mtime:f.mtime, size:f.size, usage:f.usage, deletion:f.deletion, folder:Boolean(f.folder) });
  }
  for (const c of canvases.values()) {
    if (!told || c.library) items.push({ key:c.source, path:c.source, kind:c.slides ? 'slides' : 'canvas', title:c.title, pic:c.hasPicture ? (c.libraryThumb || c.path) : '', source:c.source, canvas:c, by:'you', line:c.topic || '', step:'', mtime:c.mtime });
  }
  for (const a of p.artifacts || []) items.push({ key:a.path, path:a.path, url:a.path, kind:'artifact', title:a.title, pic:'', by:a.by, line:a.line, step:a.step, mtime:a.mtime });
  items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  flItems.cache = { p, files:p?.files, pictures:p?.pictures, artifacts:p?.artifacts, items };
  return items;
}

// ---------- Paginated server GET /shelf?limit=120 cache (local servers, HOSTED/404 fallback) ----------
const FL_SHELF_LIMIT = 120;
const FL_SHELF_PAGE_MAX = 500;
const FL_SHELF_MAX_CACHE = 24;
const FL_SHELF = {
  cache:new Map(),
  inflight:new Map(),
  refreshTimers:new Map(),
  unsupported:false,
  byProject:new Map(),
  byQuery:new Map(),
  itemsByKey:new Map(),
  indexVersion:0,
  searchTimer:null,
  selectAllSeq:0,
  selectAllPromise:null,
  allSelected:null,
};
const flUseShelf = p => Boolean(
  p && p.id && !FL_SHELF.unsupported &&
  !(typeof HOSTED !== 'undefined' && HOSTED) &&
  !(typeof S !== 'undefined' && S?.noShelfApi) &&
  typeof api === 'function' && typeof pathFor === 'function'
);
function flEffectiveShelfRev(p) {
  if (!p) return '';
  if (typeof shelfRevOf === 'function') return String(shelfRevOf(p) ?? '');
  const fromState = typeof S !== 'undefined' && S?.shelfRev && p.id ? S.shelfRev[p.id] : '';
  return String(fromState || p.shelfRev || p.rev || '');
}
function flClearSelection() {
  flSelected().clear();
  FL_SHELF.selectAllSeq++;
  FL_SHELF.allSelected = null;
}
function flShelfQuery(p) {
  const st = flState();
  const stack = !(st.filter === 'unused' || st.by === 'size' || st.size || st.usage || st.fav || flSelected().size);
  return {
    kind:st.kind || 'all',
    who:st.who || 'all',
    size:String(st.size || ''),
    fav:st.fav ? '1' : '0',
    usage:st.filter === 'unused' ? 'unused' : st.usage || '',
    group:p?.myCanvases ? (S.cvGroup || '') : '',
    q:st.q.trim(),
    by:st.by || 'time',
    stack:stack ? '1' : '0',
    openPlace:st.by === 'kind' ? (st.openPlace || '') : '',
  };
}
const flShelfQueryKey = q => JSON.stringify([q.kind, q.who, q.size, q.fav, q.usage, q.group, q.q, q.by, q.stack, q.openPlace]);
const flShelfSelectionQueryKey = q => JSON.stringify([q.kind, q.who, q.size, q.fav, q.usage, q.group, q.q, q.by, q.openPlace]);
const flShelfCacheKey = (p, qKey) => `${p.id}|${flEffectiveShelfRev(p)}|${qKey}`;
const flUnusedQuery = q => q.usage === 'review' || q.usage === 'unused';
const flRequestKey = (id, qKey) => `${id}\u0000${qKey}`;
function flShelfUrl(p, q, offset, limit = FL_SHELF_LIMIT) {
  const pairs = [
    ['kind', q.kind], ['who', q.who], ['size', q.size], ['fav', q.fav],
    ['usage', q.usage], ...(q.usage === 'unused' ? [['filter', 'unused']] : []), ['group', q.group], ['q', q.q], ['by', q.by],
    ['stack', q.stack], ...(q.openPlace ? [['openPlace', q.openPlace]] : []),
    ['offset', String(offset)], ['limit', String(limit)],
  ];
  return `${pathFor(p.id)}/shelf?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}
function flShelfKeysUrl(p, q) {
  const pairs = [
    ['kind', q.kind], ['who', q.who], ['size', q.size], ['fav', q.fav],
    ['usage', q.usage], ...(q.usage === 'unused' ? [['filter', 'unused']] : []), ['group', q.group], ['q', q.q], ['by', q.by],
    ['stack', '0'], ['keysOnly', '1'],
  ];
  return `${pathFor(p.id)}/shelf?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}
function flShelfIndex(projectId, entry) {
  let map = FL_SHELF.itemsByKey.get(projectId);
  if (!map) FL_SHELF.itemsByKey.set(projectId, map = new Map());
  const add = it => {
    if (!it?.key) return;
    map.set(it.key, it);
    if (Array.isArray(it.items)) for (const sub of it.items) if (sub?.key) map.set(sub.key, sub);
  };
  for (const it of entry.items || []) add(it);
  for (const sec of entry.sections || []) for (const it of sec.items || []) add(it);
  FL_SHELF.indexVersion++;
}
function flShelfExact(p) {
  if (!flUseShelf(p)) return null;
  const q = flShelfQuery(p);
  const hit = FL_SHELF.cache.get(flShelfCacheKey(p, flShelfQueryKey(q)));
  return hit?.warming && flUnusedQuery(q) ? null : hit || null;
}
function flShelfDisplay(p) {
  if (!flUseShelf(p)) return null;
  const exact = flShelfExact(p);
  if (exact) return exact;
  const q = flShelfQuery(p);
  const prior = FL_SHELF.byQuery.get(`${p.id}|${flShelfQueryKey(q)}`);
  if (flUnusedQuery(q)) return prior && !prior.warming ? prior : null;
  return prior || FL_SHELF.byProject.get(p.id) || null;
}
function flShelfAny(p) {
  if (!flUseShelf(p)) return null;
  return flShelfExact(p) || FL_SHELF.byProject.get(p.id) || null;
}
function flShelfInvalidateProject(projectId) {
  for (const key of [...FL_SHELF.cache.keys()]) if (key.startsWith(`${projectId}|`)) FL_SHELF.cache.delete(key);
}
function flShelfClearSearchTimer() {
  if (FL_SHELF.searchTimer != null && typeof clearTimeout === 'function') clearTimeout(FL_SHELF.searchTimer);
  FL_SHELF.searchTimer = null;
}
function flRefreshQuery(projectId, qKey) {
  const p = project();
  if (p?.id !== projectId || !$('#flBody') || flShelfQueryKey(flShelfQuery(p)) !== qKey) return;
  if (flScrolling) { flPendingRefresh = true; return; }
  return flLoadShelf(p, { reset:true, preserveCount:true, redrawOnHit:false });
}
// After returning from another app the immediate state poll can beat the
// filesystem notification. Revalidate the visible page once, unless the poll
// already refreshed it. The SSE fallback would otherwise wait up to 15 s.
let flResumeTimer;
function flResumeShelf() {
  clearTimeout(flResumeTimer);
  const p = project();
  if (!p || !$('#flBody') || !flUseShelf(p)) return;
  const shown = flShelfExact(p);
  if (!shown) return;
  flResumeTimer = setTimeout(() => {
    const cur = project();
    if (document.hidden || cur?.id !== p.id || !$('#flBody') || flShelfExact(cur) !== shown) return;
    FL_SHELF.cache.delete(flShelfCacheKey(cur, shown.qKey));
    flRefreshQuery(cur.id, shown.qKey);
  }, 250);
}
function flOnShelfRevChange(target, nextRev) {
  const p = typeof target === 'string' ? project(target) : target || project();
  if (!p?.id || !flUseShelf(p)) return;
  const id = p.id;
  if (nextRev && String(nextRev) !== flEffectiveShelfRev(p) && typeof noteShelfRev === 'function') {
    noteShelfRev(id, nextRev, { notify:false });
  }
  flShelfInvalidateProject(id);
  if (project()?.id !== id || !$('#flBody')) return;
  const qKey = flShelfQueryKey(flShelfQuery(p)), key = flRequestKey(id, qKey);
  const active = FL_SHELF.inflight.get(key);
  const trailing = Boolean(active || FL_SHELF.refreshTimers.has(key) || flScrolling);
  if (active) active.pendingRefresh = true;
  clearTimeout(FL_SHELF.refreshTimers.get(key));
  FL_SHELF.refreshTimers.set(key, setTimeout(() => {
    FL_SHELF.refreshTimers.delete(key);
    // A slow read owns its follow-up until it settles.
    if (trailing && !FL_SHELF.inflight.has(key)) flRefreshQuery(id, qKey);
  }, 250));
  if (!trailing) return flRefreshQuery(id, qKey);
  return active?.promise;
}
