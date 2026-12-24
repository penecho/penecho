// Drawings and pictures in the box.
// ---------- Drawing goes as far as the box, and never further by itself ----------
const BOXES_KEY = 'penecho-lines-boxes', DRAWING_KEY = 'penecho-lines-drawing';
const storedCaret = c => (c.text && c.caret && typeof c.caret.start === 'number' && typeof c.caret.end === 'number'
  ? { start:c.caret.start, end:c.caret.end, dir:c.caret.dir || 'none', top:typeof c.caret.top === 'number' ? c.caret.top : 0 } : null);
const storedBox = c => ({ project:c.project, text:c.text || '', refers:c.refers || [], flags:c.flags || {}, cmd:c.cmd || null, ...(storedCaret(c) ? { caret:storedCaret(c) } : {}), files:c.files.filter(f => f.path || f.draftKey).map(({ blob, url, previewBlobUrl, thumbUrl, ...f }) => (thumbUrl && !String(thumbUrl).startsWith('blob:') ? { ...f, thumbUrl } : f)) });
function pendingDrawing() {
  if (typeof EMBED !== 'undefined' && EMBED) return null;
  try { return JSON.parse(sessionStorage.getItem(DRAWING_KEY) || 'null'); } catch { return null; }
}
const boxesNeedFiles = id => !EMBED && (pendingDrawing()?.project === id || Object.values(S.comp).some(c => c.project === id && c.files.some(f => f.path)));
// The Canvas can be another page, so what is in the boxes has to outlive the trip. Files only you have so far go to the folder, one trip after another.
let boxesGoing = null;
const boxFilesGoing = new WeakMap();
function uploadBoxes(p) {
  const going = (boxesGoing || Promise.resolve()).catch(() => {}).then(async () => {
    for (const [key, c] of Object.entries(S.comp)) if (key === 'quick-start' ? c.project === p.id : (!c.project || c.project === p.id)) for (const f of c.files) if (f.blob && !f.path) {
      const saving = f.uploaded ? Promise.resolve(f.uploaded) : uploadFiles(p, [f]).then(saved => saved[0]);
      boxFilesGoing.set(f, saving);
      const saved = await saving;
      // Drawn on meanwhile, it is the drawing now.
      if (f.blob && !f.path) { f.path = saved.path; f.name = saved.name; f.projectId = p.id; }
    }
  });
  const done = going.finally(() => { if (boxesGoing === done) boxesGoing = null; });
  return boxesGoing = done;
}
function rememberBoxes() {
  if (EMBED) return false;
  saveComposerCarets();
  try {
    const boxes = {}, drawingBox = pendingDrawing()?.comp;
    for (const [key, c] of Object.entries(S.comp)) {
      const p = c.project && typeof project === 'function' ? project(c.project) : null;
      const line = p && c.flags?.topic && typeof lineById === 'function' ? lineById(p, c.flags.topic) : null;
      const saved = line?.asking?.isSecret ? storedBox({ ...c, text:'' }) : storedBox(c);
      if (key === drawingBox || saved.text || saved.files.length || c.refers?.length || c.flags?.target || c.flags?.make || c.flags?.challengers?.length || c.flags?.skills?.length || c.flags?.workflow) boxes[key] = saved;
    }
    const snapshot = JSON.stringify(boxes);
    try { sessionStorage.setItem(BOXES_KEY, snapshot); } catch {
      // Give the unsent words and file references priority over the cached page picture.
      sessionStorage.removeItem('penecho-lines-page-kept');
      sessionStorage.setItem(BOXES_KEY, snapshot);
    }
    return true;
  } catch { /* It only means typing it again. */ return false; }
}
async function restoreBoxes() {
  if (EMBED) return;
  try {
    const boxes = JSON.parse(sessionStorage.getItem(BOXES_KEY) || '{}');
    // Recover the pre-Canvas draft only when the page has no newer saved box (even an empty one).
    const drawing = pendingDrawing();
    if (drawing?.box) boxes[drawing.comp] ??= drawing.box;
    const restoring = [];
    for (const [key, saved] of Object.entries(boxes)) {
      S.comp[key] = { project:saved.project, text:saved.text || '', files:saved.files || [], refers:saved.refers || [], flags:saved.flags || {}, cmd:saved.cmd || null, ...(saved.caret ? { caret:saved.caret } : {}) };
      // The New line box holds such files too when the hidden Orchestrator page's box was moved into it (orchestrator.js orchHandOver).
      if (key.startsWith('orch-') || key === 'quick-start') for (const file of S.comp[key].files) {
        if (file.draftKey && !file.path) restoring.push(restoreOrchFile(file).catch(() => toast(`Could not restore ${file.name}. Reattach it if needed.`)));
      }
    }
    await Promise.all(restoring);
  } catch { /* The boxes simply start empty. */ }
}
// A file that has gone from the folder in the meantime can no longer be sent.
function boxUrls(p) {
  const keepOptimistic = f => Boolean(f.savingSource || f.previewBlobUrl || f.optimisticDrawing);
  for (const [key, c] of Object.entries(S.comp)) {
    if (key === 'quick-start') {
      if (listsFiles(p)) c.files = c.files.filter(f => f.blob || keepOptimistic(f) || (!f.path && f.draftKey) || (f.projectId && f.projectId !== p.id) || fileEntry(p, f.path));
      for (const f of c.files) if (f.path && !f.blob && !f.savingSource && !f.previewBlobUrl && (!f.projectId || f.projectId === p.id) && fileEntry(p, f.path)) {
        const entry = fileEntry(p, f.path);
        if (!f.editedAt || entry.mtime >= f.editedAt) { f.projectId ||= p.id; f.url = assetUrl(p, f.path); f.thumbUrl = boxThumbUrl({ ...f, thumbUrl:'' }); }
      }
      continue;
    }
    if (c.project && c.project !== p.id) continue;
    if (listsFiles(p)) c.files = c.files.filter(f => f.blob || keepOptimistic(f) || (!f.path && f.draftKey) || fileEntry(p, f.path));
    for (const f of c.files) if (f.path && !f.blob && !f.savingSource && !f.previewBlobUrl && fileEntry(p, f.path)) {
      const entry = fileEntry(p, f.path);
      if (!f.editedAt || entry.mtime >= f.editedAt) { f.url = assetUrl(p, f.path); f.thumbUrl = boxThumbUrl({ ...f, thumbUrl:'' }); }
    }
  }
}
// A Canvas kept beside a picture, so it reopens as you left it. For a PNG, the picture it makes is that same file.
function sourceBeside(p, path, { keepOriginal = false } = {}) {
  const known = !keepOriginal && canvasByPath(p, path);
  if (known) return known.source;
  const slash = path.lastIndexOf('/');
  const dir = keepOriginal && !path.startsWith('files/') ? 'files/canvases' : path.slice(0, slash);
  const base = path.slice(slash + 1).replace(/\.[^.]+$/, '') + (keepOriginal ? '-edited' : '');
  let name = base, n = 2;
  while (fileEntry(p, `${dir}/${name}.penecho.json`) || (`${dir}/${name}.png` !== path && fileEntry(p, `${dir}/${name}.png`))) name = `${base}-${n++}`;
  return `${dir}/${name}.penecho.json`;
}
async function openDrawing(p, form, { seed = '', file = null, ask = null, from = null, asLine = false, toLine = '', place:customPlace = null, beforeOpen = null } = {}) {
  if (form.dataset.on === 'orchestrator' && comp(form.dataset.comp).starting) return;
  // In the shell this page stays under the Canvas with the boxes as they are: the Canvas opens now, and their files go to the folder behind it.
  const stays = !EMBED && typeof window !== 'undefined' && Boolean(window.PenEchoCanvasShell?.enabled?.()), uploads = uploadBoxes(p);
  if (!stays) await uploads;
  rememberBoxes();
  if (beforeOpen && !beforeOpen()) return;
  const noteCanvas = seed && from?.closest('.lp-note') && canvasByPath(p, seed);
  if (noteCanvas) {
    uploads.then(rememberBoxes, error => toast(error.message));
    return openCanvasPage(canvasUrl(p, { source:noteCanvas.source, title:noteCanvas.title, doc:noteCanvas.topic ? `lines/${noteCanvas.topic}.md` : '' }), from);
  }
  const key = form.dataset.comp, source = ask ? sourceBeside(p, ask.path) : file?.source || freeSource(p, 'files/_incoming', `drawing-${Date.now().toString(36)}`), picture = source.replace(/\.penecho\.json$/, '.png');
  const place = asLine ? (customPlace || targetBody(p, boxTarget(comp(key), p))) : null;
  const handoff = { project:p.id, comp:key, source, picture, before:fileEntry(p, picture)?.mtime || 0, file:file?.id || '', ask, asLine, toLine, place };
  OPTIMISTIC_DRAWINGS.delete(drawingStateKey(p.id, source));
  const keepHandoff = () => { try { sessionStorage.setItem(DRAWING_KEY, JSON.stringify({ ...handoff, box:storedBox(comp(key)) })); } catch { /* Without this the drawing is still saved in the folder. */ } };
  keepHandoff();
  // A picture you attached is what you start drawing on. One you drew reopens as it was left.
  const start = ask ? (fileEntry(p, source) ? '' : ask.path) : file && !file.source ? file.path || '' : seed;
  const given = stays && file?.blob && !file.source ? { blob:file.blob, name:file.name } : null;
  if (stays) uploads.then(() => {
    rememberBoxes();
    if (pendingDrawing()?.source === source) keepHandoff();
    if (given && file.path) window.PenEchoCanvasShell.pictureSaved(p.id, source, file.path);
  }, error => toast(error.message));
  return openCanvasPage(canvasUrl(p, { source, title:'Drawing', seed:start, draft:true }), from, { seeded:Boolean(start || given), fresh:!ask && !file?.source, picture:given });
}
// Back from the Canvas: optimistic 1-frame blob preview handoff + background save reconciliation.
const OPTIMISTIC_DRAWINGS = new Map();
// Track every created preview ObjectURL independently of S.comp so it is always revoked
// even if the chip leaves S.comp (e.g. via takeBox during Orchestrator Start) before saveFinished/saveFailed.
const PREVIEW_BLOB_URLS = new Map();
const SENT_PIC_PREVIEWS = new Map();
const SENT_PIC_PREVIEW_MAX = 48;
const sentPicKey = (projectId, filePath) => `${projectId || ''}\u0000${String(filePath || '').replace(/^(\.\.?\/)+/, '')}`;
const drawingStateKey = (projectId, source) => `${projectId || ''}\u0000${source || ''}`;
function revokeBlobUrl(url) {
  if (typeof url === 'string' && url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try { URL.revokeObjectURL(url); } catch {}
  }
}
function isSentImagePreviewRetained(url) {
  if (!url) return false;
  for (const rec of SENT_PIC_PREVIEWS.values()) if (rec.previewUrl === url) return true;
  return false;
}
function releaseSentPicRecord(rec) {
  if (!rec?.isBlob || !rec.previewUrl || isSentImagePreviewRetained(rec.previewUrl)) return;
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    for (const img of document.querySelectorAll('img')) {
      if (img.getAttribute('src') === rec.previewUrl) return;
    }
  }
  revokeBlobUrl(rec.previewUrl);
}
function forgetSentImagePreview(projectId, filePath) {
  if (!projectId || !filePath) return;
  const key = sentPicKey(projectId, filePath);
  const prev = SENT_PIC_PREVIEWS.get(key);
  if (!prev) return;
  SENT_PIC_PREVIEWS.delete(key);
  releaseSentPicRecord(prev);
}
function preloadSentServerImage(key, rec, serverUrl) {
  if (!serverUrl || rec.preloading || typeof Image !== 'function') return;
  rec.preloading = true;
  try {
    const pre = new Image();
    const finish = () => { if (SENT_PIC_PREVIEWS.get(key) === rec) SENT_PIC_PREVIEWS.delete(key); };
    pre.onload = () => {
      if (typeof pre.decode === 'function') pre.decode().then(finish, finish);
      else finish();
    };
    pre.onerror = finish;
    pre.src = serverUrl;
  } catch {
    rec.preloading = false;
  }
}
// Retain an uploaded image's already-decoded local preview URL for its saved server path so the
// optimistic -> persisted transition never blanks the preview tile while fetching over HTTP.
function rememberSentImagePreview(p, filePath, previewUrl) {
  const pid = typeof p === 'string' ? p : p?.id || '';
  const proj = p && typeof p === 'object' ? p : (pid && typeof project === 'function' ? project(pid) : null);
  const clean = String(filePath || '').replace(/^(\.\.?\/)+/, '');
  const rawUrl = String(previewUrl || '').trim();
  if (!pid || !clean || !rawUrl) return;
  const isBlob = /^blob:/i.test(rawUrl);
  const isLocal = isBlob || /^data:/i.test(rawUrl);
  if (!isLocal) {
    // A server URL pointing at files/_incoming/ is deleted as soon as the server moves the
    // attachment into files/<line>/; retaining it causes 404 broken-image flashes on remount/revalidation.
    let urlPath = '';
    try { urlPath = new URL(rawUrl, 'http://local').searchParams.get('path') || ''; }
    catch {
      const m = /[?&]path=([^&#]+)/.exec(rawUrl);
      if (m) { try { urlPath = decodeURIComponent(m[1]); } catch { urlPath = m[1]; } }
    }
    const cleanUrlPath = urlPath.replace(/^(\.\.?\/)+/, '');
    if (/^files\/_incoming\//i.test(cleanUrlPath) || (cleanUrlPath && cleanUrlPath !== clean)) return;
  }
  const key = sentPicKey(pid, clean);
  const prev = SENT_PIC_PREVIEWS.get(key);
  const entry = proj && typeof fileEntry === 'function' ? fileEntry(proj, clean) : null;
  const serverUrl = proj && typeof assetUrl === 'function' ? assetUrl(proj, clean) : '';
  const rec = {
    previewUrl:rawUrl,
    serverUrl,
    mtime:entry ? Math.round(entry.mtime || 0) : 0,
    size:entry ? Number(entry.size) || 0 : 0,
    isBlob,
    isLocal,
    preloading:false,
  };
  SENT_PIC_PREVIEWS.delete(key);
  SENT_PIC_PREVIEWS.set(key, rec);
  if (prev && prev.previewUrl !== rawUrl) releaseSentPicRecord(prev);
  while (SENT_PIC_PREVIEWS.size > SENT_PIC_PREVIEW_MAX) {
    const oldestKey = SENT_PIC_PREVIEWS.keys().next().value;
    const oldest = SENT_PIC_PREVIEWS.get(oldestKey);
    SENT_PIC_PREVIEWS.delete(oldestKey);
    releaseSentPicRecord(oldest);
  }
  if (!isLocal && serverUrl && serverUrl !== rawUrl) preloadSentServerImage(key, rec, serverUrl);
}
function upsertProjectFileEntry(projectId, filePath, mtime = 0, size = 0) {
  const p = typeof project === 'function' ? project(projectId) : null;
  const clean = String(filePath || '').replace(/^(\.\.?\/)+/, '');
  if (!p || !clean) return null;
  if (!Array.isArray(p.files)) p.files = [];
  const nextMtime = Number.isFinite(Number(mtime)) && Number(mtime) > 0 ? Math.round(Number(mtime)) : Date.now();
  const nextSize = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 0;
  const existing = p.files.find(f => f && f.path === clean);
  if (existing) {
    existing.mtime = Math.max(Number(existing.mtime) || 0, nextMtime);
    if (nextSize > 0) existing.size = nextSize;
    return existing;
  }
  const entry = { path:clean, mtime:nextMtime, size:nextSize };
  p.files.push(entry);
  return entry;
}
function syncSentImagePreviewMeta(projectId, filePath, { mtime = 0, size = 0 } = {}) {
  const clean = String(filePath || '').replace(/^(\.\.?\/)+/, '');
  if (!projectId || !clean) return;
  const rec = SENT_PIC_PREVIEWS.get(sentPicKey(projectId, clean));
  if (!rec) return;
  const p = typeof project === 'function' ? project(projectId) : null;
  const entry = p && typeof fileEntry === 'function' ? fileEntry(p, clean) : null;
  const nextMtime = Number.isFinite(Number(mtime)) && Number(mtime) > 0 ? Math.round(Number(mtime)) : (entry ? Math.round(entry.mtime || 0) : 0);
  const nextSize = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : (entry ? Number(entry.size) || 0 : 0);
  if (nextMtime > 0) rec.mtime = nextMtime;
  if (nextSize > 0) rec.size = nextSize;
  const serverUrl = p && typeof assetUrl === 'function' ? assetUrl(p, clean) : '';
  if (serverUrl) rec.serverUrl = serverUrl;
}
function sentImagePreviewUrl(p, filePath, serverUrl = '') {
  const pid = typeof p === 'string' ? p : p?.id || '';
  const clean = String(filePath || '').replace(/^(\.\.?\/)+/, '');
  if (!pid || !clean) return '';
  const key = sentPicKey(pid, clean);
  const rec = SENT_PIC_PREVIEWS.get(key);
  if (!rec) return '';
  const entry = p && typeof p === 'object' && typeof fileEntry === 'function' ? fileEntry(p, clean) : null;
  const nextMtime = entry ? Math.round(entry.mtime || 0) : 0;
  const nextSize = entry ? Number(entry.size) || 0 : 0;
  if (rec.size === 0 && nextSize > 0) {
    rec.size = nextSize;
    rec.mtime = nextMtime;
    if (serverUrl) rec.serverUrl = serverUrl;
  } else if (rec.size > 0 && entry && ((nextMtime && rec.mtime && nextMtime !== rec.mtime) || (nextSize && nextSize !== rec.size))) {
    SENT_PIC_PREVIEWS.delete(key);
    releaseSentPicRecord(rec);
    return '';
  } else if (!rec.serverUrl && serverUrl) {
    rec.serverUrl = serverUrl;
  } else if (rec.serverUrl && serverUrl && rec.serverUrl !== serverUrl && rec.size > 0) {
    SENT_PIC_PREVIEWS.delete(key);
    releaseSentPicRecord(rec);
    return '';
  }
  if (!rec.isLocal && serverUrl && serverUrl !== rec.previewUrl && !rec.preloading) {
    preloadSentServerImage(key, rec, serverUrl);
  }
  return rec.previewUrl;
}
function rememberStationImagePreviews(p, pendingStation, serverStation) {
  if (!p || !pendingStation?.pendingFiles?.length || !serverStation?.files?.length) return;
  const pendingPics = pendingStation.pendingFiles.filter(f => f?.image);
  const serverPics = serverStation.files.filter(f => f?.image);
  const count = Math.min(pendingPics.length, serverPics.length);
  for (let i = 0; i < count; i++) {
    if (pendingPics[i]?.url && serverPics[i]?.path) rememberSentImagePreview(p, serverPics[i].path, pendingPics[i].url);
  }
}
function trackPreviewBlobUrl({ saveId = '', project:projectId = '', source = '', url = '' } = {}) {
  if (!url || !url.startsWith('blob:')) return;
  const sourceKey = projectId && source ? drawingStateKey(projectId, source) : '';
  const idKey = saveId ? `save:${saveId}` : '';
  if (sourceKey) {
    const prev = PREVIEW_BLOB_URLS.get(sourceKey);
    if (prev && prev.url !== url) revokeTrackedPreviewBlobUrl({ saveId:prev.saveId, project:projectId, source, url:prev.url });
  }
  if (idKey) {
    const prev = PREVIEW_BLOB_URLS.get(idKey);
    if (prev && prev.url !== url) revokeTrackedPreviewBlobUrl({ saveId, project:prev.projectId, source:prev.source, url:prev.url });
  }
  const rec = { url, saveId:saveId || '', projectId:projectId || '', source:source || '', sourceKey, idKey };
  if (sourceKey) PREVIEW_BLOB_URLS.set(sourceKey, rec);
  if (idKey) PREVIEW_BLOB_URLS.set(idKey, rec);
}
function revokeTrackedPreviewBlobUrl({ saveId = '', project:projectId = '', source = '', url = '' } = {}) {
  const sourceKey = projectId && source ? drawingStateKey(projectId, source) : '';
  const idKey = saveId ? `save:${saveId}` : '';
  const urls = new Set();
  const clearRec = rec => {
    if (!rec) return;
    if (rec.url) urls.add(rec.url);
    if (rec.idKey && PREVIEW_BLOB_URLS.get(rec.idKey) === rec) PREVIEW_BLOB_URLS.delete(rec.idKey);
    if (rec.sourceKey && PREVIEW_BLOB_URLS.get(rec.sourceKey) === rec) PREVIEW_BLOB_URLS.delete(rec.sourceKey);
  };
  if (idKey) clearRec(PREVIEW_BLOB_URLS.get(idKey));
  if (sourceKey) {
    const srcRec = PREVIEW_BLOB_URLS.get(sourceKey);
    if (srcRec && (!saveId || !srcRec.saveId || srcRec.saveId === saveId)) clearRec(srcRec);
  }
  if (url && url.startsWith('blob:')) {
    urls.add(url);
    for (const [k, rec] of [...PREVIEW_BLOB_URLS.entries()]) {
      if (rec?.url === url) PREVIEW_BLOB_URLS.delete(k);
    }
  }
  for (const u of urls) if (!isSentImagePreviewRetained(u)) revokeBlobUrl(u);
  return urls;
}
function drawingFileUrl(p, picture, mtime = 0) {
  const cleanPath = String(picture || '').replace(/^(\.\.?\/)+/, '');
  if (!cleanPath) return '';
  const v = Math.round(Number(mtime) || 0);
  const pid = typeof p === 'string' ? p : p?.id || '';
  let base = '';
  if (typeof assetUrl === 'function' && p && typeof p === 'object') {
    base = assetUrl(p, cleanPath) || '';
  }
  if (!base && pid) {
    const pathBase = typeof pathFor === 'function' ? pathFor(pid) : `/api/lines/projects/${encodeURIComponent(pid)}`;
    const raw = `${pathBase}/file?path=${encodeURIComponent(cleanPath)}${v ? `&v=${v}` : ''}`;
    return typeof apiUrl === 'function' ? apiUrl(raw) : raw;
  }
  if (base && v) {
    if (/[?&]v=\d+/.test(base)) return base.replace(/([?&]v=)\d+/, `$1${v}`);
    return `${base}&v=${v}`;
  }
  return base;
}
function findComposerForm(compKey) {
  if (!compKey) return null;
  if (typeof $$ === 'function') {
    const live = $$('.composer').find(x => x.dataset.comp === compKey);
    if (live) return live;
  }
  return typeof $ === 'function' ? $(`.composer[data-comp="${compKey}"]`) : null;
}
