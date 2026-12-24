// A project's drawing on the Canvas: what is kept in the browser.
  // A Canvas opened from a project reads its picture from the project's folder and saves back there.
  // Drawing, history and the Agent are the same Canvas as always. This only opens, saves and comes back.
  const projectLinesInShell = window.projectLinesInShell === true || (new URLSearchParams(location.search).get("shell") === "1" && window.parent !== window);
  function projectLinesShellDormant() {
    return Boolean(projectLinesInShell && !projectLinesRun.ready);
  }
  function projectLinesShellTell(message) {
    if (projectLinesInShell && window.parent !== window) {
      window.parent.postMessage({ source:"penecho-canvas-shell", ...message }, location.origin);
    }
  }
  let projectLinesTarget = (() => {
    const q = new URLSearchParams(location.search), project = q.get("linesProject"), source = q.get("linesCanvas");
    // Started before any Canvas is asked for (project-lines-cover.js): it waits to be told which.
    if (window.projectLinesWaiting) return { project:"", source:"", doc:"", title:"", summary:"", back:"", seed:"", draft:true, originLine:"", originLabel:"", fresh:false, warm:true };
    return project && source ? { project, source, doc:q.get("linesDoc") || "", title:q.get("linesTitle") || "", summary:q.get("linesSummary") || "", back:q.get("linesBack") || "", seed:q.get("linesSeed") || "", draft:q.get("linesDraft") === "1",
      originLine:q.get("linesOriginLine") || "", originLabel:q.get("linesOriginLabel") || "",
      fresh:q.get("linesFresh") === "1" } : null;
  })();
  function projectLinesDestination() {
    const target = `/projects.html${projectLinesTarget?.back ? `#${projectLinesTarget.back}` : projectLinesTarget ? `#${encodeURIComponent(projectLinesTarget.project)}` : ""}`;
    return projectLinesInShell ? target : projectLinesAddress(target);
  }
  // A save waits until the pen has been still this long, and the picture of the whole Canvas a little longer.
  // Drawing again stops a save that has started; the next quiet moment takes it.
  const PROJECT_LINES_IDLE_MS = 2500, PROJECT_LINES_PICTURE_IDLE_MS = 6000, PROJECT_LINES_CHECK_MS = 500;
  // The folder's picture of the Canvas is kept to this many pixels (2560 × 1600), more than any agent reads; the server keeps every
  // picture to the same (project-lines/picture-size.js). Download PNG on the Canvas still renders in full.
  const PROJECT_LINES_PICTURE_PIXELS = 2560 * 1600, PROJECT_LINES_IMAGE_PADDING = 32, PROJECT_LINES_HEAVY_PICTURE = 3 * 1024 * 1024;
  const PROJECT_LINES_GAVE_WAY = Symbol("gave way");
  const projectLinesHost = window.PenEchoHostedProjectCanvas;
  const projectLinesFetch = (path, init) => projectLinesHost ? projectLinesHost.fetch(path, init) : fetch(path, init);
  const projectLinesAddress = path => projectLinesHost ? projectLinesHost.address(path) : path;
  const projectLinesLocal = () => Boolean(projectLinesHost) || !["viewer", "cloud"].includes(window.PENECHO_CONFIG?.runtime) && !window.PENECHO_CONFIG?.browserDraftId && !window.PENECHO_CONFIG?.guestCanvas;
  const projectLinesZh = () => state.language === "zh";
  // A Canvas opened after another in the same page gets its own: what the one before is still waiting for never lands here.
  const projectLinesNewRun = () => ({ documentId:"", savedKey:"", pictureKey:"", saving:null, createdAt:0, snapshotId:"", ready:false, leaving:false, failed:false, inputAt:0, pulling:false, pullAgain:false, reloading:false, noPull:false,
    // base: the version of the folder's file this page started from (null when the server does not say). elsewhere: another page saved since.
    // redraw: the picture in the folder is behind what this Canvas shows. sha/contentSig/widgetsSig: hashes of the loaded/saved Canvas bundle.
    // baseStored: last clean server-synced snapshot used as the 3-way merge base when local edits meet agent ink.
    // savedPicture: metadata of the last picture confirmed saved in this visit (used when autosave finishes before Done).
    base:null, sha:"", contentSig:"", widgetsSig:"", baseStored:null, elsewhere:false, redraw:false, revalidating:null, savedPicture:null });
  let projectLinesRun = projectLinesNewRun();
  // Bounded on-demand cache of opened Canvases (never prefetches untouched projects).
  // Keyed by project + Canvas path and validated on every open against the server's bundle SHA.
  const PROJECT_LINES_CACHE_MEM_MAX = 8, PROJECT_LINES_CACHE_IDB_MAX = 10;
  const PROJECT_LINES_CACHE_DB = "penecho-lines-canvas-cache", PROJECT_LINES_CACHE_STORE = "snapshots", PROJECT_LINES_CACHE_SHA_PREFIX = "penecho-lines-sha:";
  const projectLinesSnapshotCache = new Map();
  let projectLinesCacheDbPromise = null;
  function projectLinesCacheKey(project, source) {
    return `${projectLinesHost ? `${projectLinesHost.account || "hosted"}:` : "local:"}${project || ""}:${source || ""}`;
  }
  function projectLinesCloneStored(stored) {
    if (!stored || typeof stored !== "object" || !stored.item) return null;
    return { item:{ ...stored.item }, tileEntries:Array.isArray(stored.tileEntries) ? [...stored.tileEntries] : [] };
  }
  function projectLinesCachePeekSha(key) {
    if (!key) return null;
    const mem = projectLinesSnapshotCache.get(key);
    if (mem?.sha) return { sha:mem.sha, base:mem.base || "" };
    if (typeof localStorage === "undefined") return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(`${PROJECT_LINES_CACHE_SHA_PREFIX}${key}`) || "null");
      return parsed && typeof parsed.sha === "string" && parsed.sha ? { sha:parsed.sha, base:typeof parsed.base === "string" ? parsed.base : "" } : null;
    } catch { return null; }
  }
  function projectLinesCacheOpenDb() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (!projectLinesCacheDbPromise) {
      projectLinesCacheDbPromise = new Promise(resolve => {
        try {
          const req = indexedDB.open(PROJECT_LINES_CACHE_DB, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(PROJECT_LINES_CACHE_STORE)) db.createObjectStore(PROJECT_LINES_CACHE_STORE, { keyPath:"key" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => { projectLinesCacheDbPromise = null; resolve(null); };
        } catch { projectLinesCacheDbPromise = null; resolve(null); }
      });
    }
    return projectLinesCacheDbPromise;
  }
  function projectLinesCacheTouchMem(key, entry) {
    projectLinesSnapshotCache.delete(key);
    projectLinesSnapshotCache.set(key, entry);
    while (projectLinesSnapshotCache.size > PROJECT_LINES_CACHE_MEM_MAX) {
      const oldest = projectLinesSnapshotCache.keys().next().value;
      if (oldest === undefined) break;
      projectLinesSnapshotCache.delete(oldest);
    }
  }
  async function projectLinesCacheRead(key, expectedSha = "") {
    if (!key) return null;
    const mem = projectLinesSnapshotCache.get(key);
    if (mem && (!expectedSha || mem.sha === expectedSha)) {
      projectLinesCacheTouchMem(key, { ...mem, at:Date.now() });
      return projectLinesCloneStored(mem.stored);
    }
    const db = await projectLinesCacheOpenDb();
    if (!db) return null;
    try {
      const rec = await new Promise(resolve => {
        const tx = db.transaction(PROJECT_LINES_CACHE_STORE, "readonly");
        const req = tx.objectStore(PROJECT_LINES_CACHE_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      if (!rec?.stored || (expectedSha && rec.sha !== expectedSha)) return null;
      projectLinesCacheTouchMem(key, { sha:rec.sha || "", base:rec.base || "", stored:rec.stored, at:Date.now() });
      return projectLinesCloneStored(rec.stored);
    } catch { return null; }
  }
  async function projectLinesCacheWrite(key, { sha = "", base = "", stored = null } = {}) {
    if (!key || !sha || !stored?.item) return;
    const copy = projectLinesCloneStored(stored);
    if (!copy) return;
    const now = Date.now();
    projectLinesCacheTouchMem(key, { sha, base, stored:copy, at:now });
    if (typeof localStorage !== "undefined") {
      try { localStorage.setItem(`${PROJECT_LINES_CACHE_SHA_PREFIX}${key}`, JSON.stringify({ sha, base })); } catch {}
    }
    const db = await projectLinesCacheOpenDb();
    if (!db) return;
    try {
      await new Promise(resolve => {
        const tx = db.transaction(PROJECT_LINES_CACHE_STORE, "readwrite");
        const store = tx.objectStore(PROJECT_LINES_CACHE_STORE);
        store.put({ key, sha, base, stored:copy, at:now });
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const rows = Array.isArray(allReq.result) ? allReq.result : [];
          if (rows.length > PROJECT_LINES_CACHE_IDB_MAX) {
            rows.sort((a, b) => (a.at || 0) - (b.at || 0));
            for (const stale of rows.slice(0, rows.length - PROJECT_LINES_CACHE_IDB_MAX)) {
              store.delete(stale.key);
              if (typeof localStorage !== "undefined") {
                try { localStorage.removeItem(`${PROJECT_LINES_CACHE_SHA_PREFIX}${stale.key}`); } catch {}
              }
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }
  function projectLinesCacheForget(key) {
    if (!key) return;
    projectLinesSnapshotCache.delete(key);
    if (typeof localStorage !== "undefined") {
      try { localStorage.removeItem(`${PROJECT_LINES_CACHE_SHA_PREFIX}${key}`); } catch {}
    }
    void projectLinesCacheOpenDb().then(db => {
      if (!db) return;
      try {
        const tx = db.transaction(PROJECT_LINES_CACHE_STORE, "readwrite");
        tx.objectStore(PROJECT_LINES_CACHE_STORE).delete(key);
      } catch {}
    });
  }
  // Read ahead: a Canvas whose card is under the pointer gets its kept copy before it is opened, so the click
  // finds it on screen at once. Nothing is drawn here, and the Canvas open in this frame is not touched.
  const projectLinesPrefetchDone = new Set(), projectLinesPrefetching = new Set();
  let projectLinesPrefetchQueue = Promise.resolve();
  function projectLinesPrefetch(input) {
    if (!input?.project || !input?.source || typeof projectLinesCacheKey !== "function" || typeof projectLinesCacheRead !== "function" || typeof readSnapshotBundle !== "function") return;
    if (typeof projectLinesLocal === "function" && !projectLinesLocal()) return;
    if (typeof navigator !== "undefined" && navigator.connection?.saveData) return;
    if (projectLinesTarget?.project === input.project && projectLinesTarget?.source === input.source && projectLinesRun.ready) return;
    const mark = `${input.project}\u0000${input.source}`;
    if (projectLinesPrefetchDone.has(mark) || projectLinesPrefetching.has(mark)) return;
    const key = projectLinesCacheKey(input.project, input.source);
    const meta = typeof projectLinesCachePeekSha === "function" ? projectLinesCachePeekSha(key) : null;
    const query = new URLSearchParams({ path:input.source });
    if (input.doc) query.set("doc", input.doc);
    const url = `/api/lines/projects/${encodeURIComponent(input.project)}/canvas?${query}`;
    if (projectLinesPrefetchDone.size > 24) projectLinesPrefetchDone.clear();
    projectLinesPrefetching.add(mark);
    projectLinesPrefetchQueue = projectLinesPrefetchQueue.then(async () => {
      if (meta?.sha && await projectLinesCacheRead(key, meta.sha)) { projectLinesPrefetchDone.add(mark); return; }
      const response = await projectLinesFetch(url, { credentials:"same-origin", headers:{ accept:"application/json" } });
      if (!response.ok) return;
      const info = await response.json().catch(() => null);
      if (!info?.exists || !info.source || typeof info.sha !== "string" || !info.sha) return;
      const stored = await readSnapshotBundle(info.source);
      await projectLinesCacheWrite(key, { sha:info.sha, base:info.base || "", stored });
      projectLinesPrefetchDone.add(mark);
    }).catch(() => { /* Read ahead is best effort. */ }).finally(() => { projectLinesPrefetching.delete(mark); });
  }
  const projectLinesUnsavedKey = () => `penecho-lines-unsaved:${projectLinesRun.documentId}`;
  function projectLinesRemember(unsaved) {
    // What is kept is the version the unsaved work started from, so a page that comes back to it still knows.
    try { if (unsaved) localStorage.setItem(projectLinesUnsavedKey(), projectLinesRun.base === null ? "1" : `base:${projectLinesRun.base}`); else localStorage.removeItem(projectLinesUnsavedKey()); } catch { /* The picture itself is still saved. */ }
  }
  function projectLinesWasUnsaved() {
    try { return localStorage.getItem(projectLinesUnsavedKey()) !== null; } catch { return false; }
  }
  function projectLinesUnsavedBase() {
    try { const kept = localStorage.getItem(projectLinesUnsavedKey()); return kept && kept.startsWith("base:") ? kept.slice(5) : null; } catch { return null; }
  }
  async function projectLinesRequest(query = "", body = null, signal = null) {
    const url = `/api/lines/projects/${encodeURIComponent(projectLinesTarget.project)}/canvas${query}`;
    const opening = !body && window.projectLinesCanvasLoad?.url === url ? window.projectLinesCanvasLoad : null;
    if (opening) window.projectLinesCanvasLoad = null;
    const response = (opening && await opening.response) || await projectLinesFetch(url, { method:body ? "POST" : "GET", credentials:"same-origin", headers:{ accept:"application/json", ...(body ? { "content-type":"application/json" } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}), ...(signal ? { signal } : {}) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(result.message || result.error || (projectLinesZh() ? "无法连接这个项目。" : "PenEcho could not reach this project.")), { code:result.code || result.error || "", status:response.status });
    return result;
  }
  // A picture from a project, placed on a new Canvas to draw on. Nothing is written until something changes.
  async function projectLinesSeedFile(project, seed) {
    const response = await projectLinesFetch(`/api/lines/projects/${encodeURIComponent(project)}/file?path=${encodeURIComponent(seed)}`, { credentials:"same-origin" });
    if (!response.ok) throw Error(projectLinesZh() ? "无法打开这张图片。" : "PenEcho could not open this picture.");
    return response.blob();
  }
  async function projectLinesSeeded() {
    const { project, seed, picture } = projectLinesTarget;
    const original = picture?.blob || await projectLinesSeedFile(project, seed);
    // Only its size is wanted, and an image knows that without being decoded: showing it decodes it anyway. An SVG is refused, as before.
    const sized = /svg/i.test(original.type) ? await createImageBitmap(original) : await imageFromBlob(original), width = sized.naturalWidth || sized.width, height = sized.naturalHeight || sized.height;
    // Handed over before the folder has it, a heavy picture has not been made lighter there (picture-size.js), and every save would carry it.
    const fits = width <= MAX_IMAGE_DIMENSION && height <= MAX_IMAGE_DIMENSION && width * height <= MAX_IMAGE_PIXELS && original.size <= (picture ? PROJECT_LINES_HEAVY_PICTURE : MAX_IMAGE_SOURCE_BYTES);
    // The Canvas drops a picture over its limits without a word, so a big one is made to fit, as it is when added to a Canvas any other way.
    const { blob, naturalW, naturalH } = fits ? { blob:original, naturalW:width, naturalH:height } : await prepareImportedImage(original);
    sized.close?.();
    const x = 2000, y = 2000, w = Math.max(600, Math.min(1800, naturalW)), h = Math.round(w * naturalH / naturalW);
    return { item:{ widgets:[], textBoxes:[], animations:[], theme:state.theme, images:[{ id:"image-1", x, y, w, h, naturalW, naturalH, sourceName:(seed || picture?.name || "").split("/").pop(), blob }], view:{ region:{ x:x - 60, y:y - 60, w:w + 120, h:h + 120 }, navigationLocked:false } }, tileEntries:[] };
  }
  // The view belongs to this browser and Canvas, independently of its content saves.
  // An agent drawing or another tab saving must not reset where you were looking.
  const projectLinesView = { key:"", current:"", saved:"", timer:0 };
  function projectLinesRestoreView() {
    const kept = projectLinesView;
    kept.key = `penecho-lines-view:${projectLinesRun.documentId}`;
    let restored = false;
    try {
      const camera = JSON.parse(localStorage.getItem(kept.key) || "null");
      const staleBlank = camera?.blank === true && !projectLinesBlank();
      if (!staleBlank && camera?.version === 1 && [camera.scale, camera.panX, camera.panY].every(Number.isFinite) && camera.scale > 0 && typeof camera.navigationLocked === "boolean") {
        canvasDocumentsApplyView(camera);
        state.viewInitialized = true;
        requestRender();
        restored = true;
      }
    } catch { /* An unavailable or invalid local view leaves the file's view in place. */ }
    if (!restored && !projectLinesBlank()) {
      const box = projectLinesContentBounds();
      if (box) projectLinesFocusWidgets(box, { onlyIfOffscreen:true });
    }
    // Start from this visit's view. An unchanged older tab must not overwrite a newer tab's view when it closes.
    kept.current = kept.saved = projectLinesViewValue();
  }
  function projectLinesViewValue() {
    return JSON.stringify({ version:1, scale:state.scale, panX:state.panX, panY:state.panY, navigationLocked:state.navigationLocked === true, ...(projectLinesBlank() ? { blank:true } : {}) });
  }
  function projectLinesRememberView(flush = false) {
    const kept = projectLinesView;
    if (!kept.key || !projectLinesRun.ready || !projectLinesInFront() || !projectLinesLocal()) return;
    const value = projectLinesViewValue();
    if (!flush && value === kept.current) return;
    kept.current = value;
    clearTimeout(kept.timer);
    kept.timer = 0;
    if (value === kept.saved) return;
    if (!flush) { kept.timer = setTimeout(() => projectLinesRememberView(true), 200); return; }
    try { localStorage.setItem(kept.key, value); kept.saved = value; } catch { /* Navigation still works without browser storage. */ }
  }
