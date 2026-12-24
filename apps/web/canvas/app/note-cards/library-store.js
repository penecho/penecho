// Saved notes, kept in the browser and on the server.
  function noteLibrarySetAccount(id) {
    if (noteCards.accountId !== id) {
      const revoke = noteCards.accountId !== null;
      noteCards.entries = []; noteCards.loading = null; noteCards.entryLoads.clear(); noteCards.loadedIds.clear();
      noteCards.pageCache.clear(); noteCards.lastView = null; noteCards.total = null; noteCards.dirty.clear(); noteCards.rankKey = "";
      noteCards.review = null;
      if (revoke) noteCards.reader?.close();
      const panel = noteCards.panel;
      if (panel) {
        panel.page.ids = []; panel.tiles?.clear();
        if (revoke) panel.selectedId = panel.focusId = "";
        panel.page.total = panel.page.totalSaved = null; panel.page.categories = []; panel.page.tags = [];
        panel.count.textContent = ""; panel.categoryNav?.replaceChildren(); panel.tagNav?.replaceChildren();
        panel.grid.replaceChildren(); panel.detail.hidden = true;
      }
    }
    noteCards.accountId = id;
  }
  function noteLibraryDb(accountId = noteCards.accountId) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(NOTE_LIBRARY_DB+(window.PENECHO_CONFIG?.runtime==="cloud"?`:${accountId||"anonymous"}`:""), 2);
      request.onupgradeneeded = event => {
        for (const store of [NOTE_LIBRARY_STORE, NOTE_LIBRARY_PAGE_STORE]) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath:"id" });
        const notes = request.transaction.objectStore(NOTE_LIBRARY_STORE);
        if (!notes.indexNames.contains(NOTE_LIBRARY_PENDING_INDEX)) notes.createIndex(NOTE_LIBRARY_PENDING_INDEX, "cachePending");
        // Migrate the existing recovery copies once; later opens read only the
        // indexed outbox instead of scanning every source and preview.
        if (event.oldVersion === 1) {
          const cursor = notes.openCursor();
          cursor.onsuccess = () => { const row = cursor.result; if (row) { row.update({...row.value,cachePending:row.value.localDirty ? 1 : 0}); row.continue(); } };
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error("Notes library storage is unavailable."));
    });
  }
  async function noteLibraryLoad(id = "") {
    await noteLibraryBindAccount();
    noteCards.entries ||= [];
    // Canvas saves recover only their own card, never the entire library.
    if (!id || noteCards.loadedIds.has(id) || noteCards.entries.some(entry => entry.id === id)) return noteCards.entries;
    if (!noteCards.entryLoads.has(id)) {
      const accountId = noteCards.accountId;
      const pending = (async () => {
        let cached = null;
        try {
          const db = await noteLibraryDb(accountId);
          try { cached = await requestResult(db.transaction(NOTE_LIBRARY_STORE, "readonly").objectStore(NOTE_LIBRARY_STORE).get(id)); }
          finally { db.close(); }
        } catch {}
        let entry = cached;
        try {
          const result = await noteLibraryFetch(noteLibraryApi(id));
          if (!cached?.localDirty) entry = result.note || { ...result.entry, version:result.version, storage:{server:false,cloud:"saved"} };
        } catch (error) { if (error.status === 404 && !cached?.localDirty) entry = null; }
        if (accountId !== noteCards.accountId) return;
        if (entry && !noteCards.entries.some(item => item.id === id)) noteCards.entries.push(entry);
        if (entry?.localDirty) { noteCards.dirty.add(id); void noteLibraryPersist().catch(() => {}); }
        noteCards.loadedIds.add(id);
      })().finally(() => { if (accountId === noteCards.accountId) noteCards.entryLoads.delete(id); });
      noteCards.entryLoads.set(id, pending);
    }
    await noteCards.entryLoads.get(id);
    return noteCards.entries;
  }
  function noteLibraryPersistSoon() {
    void noteLibraryPersist().catch(error => {
      setStatus(noteCopy("Notes & Cards backup is pending. Keep PenEcho open and retry when the service is available.", "Notes & Cards 尚未完成备份，请保留 PenEcho，并在服务恢复后重试。"));
      debug("note-library-save-failed", {error:String(error.message).slice(0,160)});
    });
  }
  async function noteLibraryRecoverPending() {
    const panel = noteCards.panel, accountId = noteCards.accountId;
    if (!panel) return;
    let pending = [];
    try {
      const db = await noteLibraryDb(accountId);
      try {
        pending = await requestResult(db.transaction(NOTE_LIBRARY_STORE,"readonly").objectStore(NOTE_LIBRARY_STORE).index(NOTE_LIBRARY_PENDING_INDEX).getAll(1));
      } finally { db.close(); }
    } catch { return; }
    if (noteCards.panel !== panel || noteCards.accountId !== accountId || !pending.length) return;
    const entries = new Map(noteCards.entries.map(entry => [entry.id,entry]));
    for (const entry of pending) {
      if (!entries.get(entry.id)?.localDirty) entries.set(entry.id,entry);
      noteCards.dirty.add(entry.id);
    }
    noteCards.entries = [...entries.values()];
    // A new offline snapshot may not appear in any server page yet. Retry the
    // outbox only when its library opens, then refresh the bounded first page.
    void noteLibraryPersist().catch(() => {}).finally(() => {
      if (noteCards.panel === panel && noteCards.accountId === accountId) void noteLibraryRequestPage({reset:true});
    });
  }
  async function noteLibraryCachePut(entry, accountId = noteCards.accountId) {
    const db = await noteLibraryDb(accountId);
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(NOTE_LIBRARY_STORE, "readwrite"), store = tx.objectStore(NOTE_LIBRARY_STORE);
        store.put({...entry,cachePending:entry.localDirty ? 1 : 0});
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function noteLibraryPersist() {
    if (noteCards.persist) return noteCards.persist;
    noteCards.persist = (async () => {
      const failed = new Set(); let failure;
      while (noteCards.entries && [...noteCards.dirty].some(id => !failed.has(id))) {
        const id = [...noteCards.dirty].find(id => !failed.has(id)), current = noteCards.entries.find(entry => entry.id === id);
        if (!current) { noteCards.dirty.delete(id); continue; }
        const entry = noteCardRuntime().libraryEntry(current), snapshot = JSON.stringify(entry), accountId=noteCards.accountId;
        // Attempt recovery caching independently: a failed browser quota must
        // not prevent the complete snapshot from reaching the server.
        await noteLibraryCachePut(current,accountId).catch(() => {});
        const body = JSON.stringify({ entry, expectedVersion:current.version || 0, ...(window.PENECHO_CONFIG?.runtime==="cloud"?{accountId}:{}) });
        let result;
        try { result = await noteLibraryFetch(noteLibraryApi(id), { method:"PUT", body, ...(body.length < 60000 ? {keepalive:true} : {}) }); }
        catch (error) {
          current.storage = { ...(current.storage || {}), pending:true, ...(error.status === 409 ? {cloud:"conflict"} : {}) }; noteLibraryRender();
          if (error.status !== 409) throw error;
          failed.add(id); failure = error; continue;
        }
        if(accountId!==noteCards.accountId)continue;
        const saved = result.note || { ...result.entry, version:result.version, storage:{server:false,cloud:"saved"} }, latest = noteCards.entries.find(item => item.id === id);
        if (!latest) continue;
        latest.version = saved.version;
        if (JSON.stringify(noteCardRuntime().libraryEntry(latest)) === snapshot) {
          latest.localDirty = false; latest.storage = saved.storage; noteCards.dirty.delete(id);
        }
        await noteLibraryCachePut(latest,accountId).catch(() => {});
        if (noteCards.chooser && noteLibraryId(canvasDocumentsCurrent().id, noteCards.chooser.widget.id) === id) renderNoteChooser();
        if (noteCards.panel) noteLibraryRender();
      }
      if (failure) throw failure;
    })().finally(() => { noteCards.persist = null; });
    return noteCards.persist;
  }
  async function noteLibraryRefreshServer() {
    if (noteCards.panel) await noteLibraryRequestPage({ reset:true });
  }
  function noteLibraryDocument() {
    if (typeof canvasIndexDocument === "function") return canvasIndexDocument();
    const doc = canvasDocumentsCurrent();
    return { documentId:doc.id, documentTitle:doc.title || noteCopy("Untitled Canvas", "未命名画布"), locator:doc.locator || null };
  }
  function noteLibraryPut(entry) {
    if (!noteCards.entries) return;
    const index = noteCards.entries.findIndex(item => item.id === entry.id);
    if (index >= 0) noteCards.entries[index] = entry;
    else noteCards.entries.unshift(entry);
    entry.localDirty = true;
    entry.storage = { ...(entry.storage || {}), pending:true };
    noteCards.dirty.add(entry.id);
    noteLibraryPersistSoon();
  }
  async function noteLibraryUpsertWidget(widget, { restore = false, document:documentInfo = null, sourceChanged = false } = {}) {
    if (window.PENECHO_CONFIG?.runtime === "viewer") return;
    const NOTE = noteCardRuntime(), note = noteCardSource(widget);
    if (!NOTE || !note) return;
    const doc = documentInfo || noteLibraryDocument(), id = note.libraryId || `${doc.documentId}:${widget.id}`, digest = NOTE.digest(note),
      changed = sourceChanged || widget.noteObservedDigest && widget.noteObservedDigest !== digest;
    widget.noteObservedDigest = digest;
    await noteLibraryLoad(id);
    const previous = noteCards.entries.find(entry => entry.id === id);
    if (previous?.saved === false && !restore) return;
    if (previous && !changed && previous.digest !== digest && (note.updated || 0) < (previous.updatedAt || 0) && !restore) return;
    if (previous && previous.saved !== false && previous.digest === digest && previous.documentTitle === doc.documentTitle && previous.box?.x === widget.x && previous.box?.y === widget.y && previous.box?.w === widget.w) return;
    noteLibraryPut({
      ...(previous || {}), id, ...doc, objectId:widget.id, note, saved:true, digest:NOTE.digest(note),
      box:widgetBox(widget), createdAt:previous?.createdAt || note.created || Date.now(), updatedAt:changed ? Date.now() : previous?.updatedAt || note.updated || Date.now(),
      // Metadata changes invalidate the shared ranking result.
      llm:previous?.digest === digest ? previous.llm : previous?.llm ? { ...previous.llm, stale:true } : null,
      thumb:previous?.digest === digest ? previous.thumb : previous?.thumb || "",
    });
    if (state.widgets.includes(widget)) noteCardThumbSoon(widget);
  }
  // A Canvas can update linked snapshots, but cannot delete them by omission.
  async function noteLibrarySyncCurrent() {
    if (!(state.widgets || []).some(noteCardWidget)) return;
    await noteLibraryLoad();
    const doc = noteLibraryDocument(), seen = new Set();
    for (const widget of state.widgets || []) {
      if (!noteCardWidget(widget)) continue;
      seen.add(noteLibraryId(doc.documentId, widget.id));
      noteCards.knownIds.add(widget.id);
      const entry = noteCards.entries.find(item => item.id === noteLibraryId(doc.documentId, widget.id));
      // A bookmark changed in the library while this Canvas was closed.
      if (entry?.pendingBookmark !== undefined) {
        const wanted = entry.pendingBookmark;
        delete entry.pendingBookmark;
        if (Boolean(noteCardSource(widget)?.bookmarked) !== wanted) noteCardUpdate(widget, note => { if (wanted) note.bookmarked = true; else delete note.bookmarked; });
      }
      if (entry?.pendingCategory) {
        const pending = entry.pendingCategory, note = noteCardSource(widget);
        delete entry.pendingCategory;
        if (note && (pending.source === "user" || note.categorySource !== "user")) noteSetCategory(widget, pending.id, { quiet:true, source:pending.source });
      }
      await noteLibraryUpsertWidget(widget);
    }
  }
  // Render library previews from the saved source, independently of the open
  // Canvas and its scroll position. Old previews migrate as they become visible.
  function noteCardThumbSoon(widget) {
    clearTimeout(widget.noteThumbTimer);
    widget.noteThumbTimer = setTimeout(() => void noteCardThumb(widget), 1600);
  }
  function noteThumbKey(entry) {
    const NOTE = noteCardRuntime();
    return `${NOTE.digest(entry.note)}:${NOTE.LOOK}:preview-900-webp96-v3:${noteCardMathRenderer() ? "math" : "plain"}`;
  }
  // `pdf` captures the whole note at high resolution: the card grows with its
  // body instead of scrolling it, and the result carries its content size.
  async function noteLibrarySnapshot(note, { pdf = false } = {}) {
    const NOTE = noteCardRuntime(), card = noteCardDocument(note),
      expanded = pdf ? card.replace("</head>", "<style>html,body{height:auto!important;overflow:visible!important;scrollbar-width:none!important}html::-webkit-scrollbar{display:none!important}.nc{position:relative!important;inset:auto!important;min-height:100vh}.nc-scroll{flex:1 0 auto!important}.nc-scroll::after{display:none!important}.nc-body{overflow:visible!important}</style></head>") : card,
      html = expanded.length <= NOTE.MAX_DOCUMENT_CHARS ? expanded : card, frame = document.createElement("iframe"),
      hostUrl = widgetHostUrl({ id:"general", connect:[] }), hostOrigin = new URL(hostUrl).origin,
      requestId = `note-${pdf ? "pdf" : "preview"}-${canvasClientId()}`;
    frame.title = note.title;
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.inert = true;
    Object.assign(frame.style, { position:"fixed", left:"-20000px", top:"0", width:`${NOTE.CONTENT.w}px`, height:`${NOTE.CONTENT.h}px`, border:"0", pointerEvents:"none" });
    let receive, timer;
    try {
      const snapshot = await new Promise((resolve, reject) => {
        let requested = false;
        receive = event => {
          if (event.source !== frame.contentWindow || event.origin !== hostOrigin) return;
          const message = event.data;
          if (message?.type === "penecho-widget-host-ready") {
            frame.contentWindow.postMessage({ type:"penecho-widget-init", html, title:note.title, sourceFormat:NOTE.FORMAT, language:state.language }, hostOrigin);
            frame.contentWindow.postMessage({ type:"penecho-widget-state", active:true, selected:false, interactive:false, maximized:false, scaleX:1, scaleY:1 }, hostOrigin);
          } else if (message?.type === "penecho-widget-capture-ready" && !requested) {
            requested = true;
            frame.contentWindow.postMessage({ type:"penecho-widget-snapshot-request", requestId, width:NOTE.CONTENT.w, height:NOTE.CONTENT.h, waitForViewport:true, timeoutMs:pdf ? 17000 : 10000, ...(pdf ? { highResolution:true, fullContent:true } : {}) }, hostOrigin);
          } else if (message?.requestId === requestId && message.type === "penecho-widget-snapshot") {
            if ((pdf ? !(message.width > 0 && message.height > 0 && message.contentWidth >= NOTE.CONTENT.w && message.contentHeight >= NOTE.CONTENT.h) : message.width !== NOTE.CONTENT.w || message.height !== NOTE.CONTENT.h) || typeof message.dataUrl !== "string"
              || !message.dataUrl.startsWith("data:image/png;base64,") || message.dataUrl.length > (pdf ? 64 : 24) * 1024 * 1024) reject(Error("Invalid note preview snapshot."));
            else resolve(message);
          } else if (message?.requestId === requestId && message.type === "penecho-widget-snapshot-error") reject(Error(message.error || "Note preview capture failed."));
        };
        timer = setTimeout(() => reject(Error("Note preview capture timed out.")), pdf ? 30000 : 15000);
        window.addEventListener("message", receive);
        frame.src = hostUrl;
        document.body.append(frame);
      });
      const image = await decodeWidgetSnapshot(snapshot.dataUrl);
      return pdf ? { image, contentWidth:snapshot.contentWidth, contentHeight:snapshot.contentHeight } : image;
    } finally {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      frame.remove();
    }
  }
  function noteCardPdfSnapshot(note) {
    return noteLibrarySnapshot(note, { pdf:true });
  }
  async function noteEncodeThumbnail(image) {
    let canvas = offscreen(NOTE_THUMB_W, Math.round(NOTE_THUMB_W * noteCardRuntime().ASPECT));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const maxBytes = Math.floor((NOTE_THUMB_MAX_CHARS - 40) * 3 / 4),
      encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    // Prefer quality-0.96 WebP for both text and image previews. Preserve full
    // resolution through bounded encodings before reducing pixels as a last resort.
    for (let attempt = 0; attempt < 5; attempt++) {
      for (const type of ["image/webp", "image/jpeg"]) for (const quality of [0.96, 0.9, 0.84]) {
        const blob = await encode(type, quality);
        if (blob && blob.type === type && blob.size <= maxBytes) return canvasAgentReadDataUrl(blob);
      }
      const next = offscreen(Math.round(canvas.width * 0.8), Math.round(canvas.height * 0.8));
      next.getContext("2d").imageSmoothingQuality = "high";
      next.getContext("2d").drawImage(canvas, 0, 0, next.width, next.height);
      canvas = next;
    }
    throw Error("Note preview exceeds the encoded size limit.");
  }
  function noteLibraryThumb(entry, { force = false } = {}) {
    if (!entry || entry.saved === false || window.PENECHO_CONFIG?.runtime === "viewer") return Promise.resolve("");
    const accountId = noteCards.accountId, key = noteThumbKey(entry), taskKey = JSON.stringify([accountId, entry.id, key]);
    if (entry.thumb && entry.thumbDigest === key && !force) return Promise.resolve(entry.thumb);
    if (noteCards.thumbTasks.has(taskKey)) return noteCards.thumbTasks.get(taskKey);
    const currentEntry = () => noteCards.accountId === accountId ? noteCards.entries?.find(item => item.id === entry.id && item.saved !== false && noteThumbKey(item) === key) : null;
    const task = noteCards.thumbQueue.then(async () => {
      const current = currentEntry();
      if (!current) return "";
      if (current.thumb && current.thumbDigest === key && !force) return current.thumb;
      const image = await noteLibrarySnapshot(structuredClone(current.note)), thumb = await noteEncodeThumbnail(image), latest = currentEntry();
      // Edits, deletion and account changes while rendering invalidate this job.
      if (!latest) return "";
      latest.thumb = thumb;
      latest.thumbDigest = key;
      noteLibraryPut(latest);
      if (noteCards.panel) noteLibraryRender();
      return thumb;
    }).catch(error => {
      debug("note-card-thumb-failed", { error:String(error?.message || error).slice(0, 160) });
      return "";
    }).finally(() => noteCards.thumbTasks.delete(taskKey));
    noteCards.thumbTasks.set(taskKey, task);
    noteCards.thumbQueue = task;
    return task;
  }
  async function noteCardThumb(widget, { force = false } = {}) {
    if (!noteCards.entries || !state.widgets.includes(widget)) return "";
    const doc = noteLibraryDocument(), entry = noteCards.entries.find(item => item.id === noteLibraryId(doc.documentId, widget.id));
    return noteLibraryThumb(entry, { force });
  }

  // ---------- PenEchoLLM ranking ----------
  function noteLibraryHasFilters(query = noteCards.panel?.input.value || "") {
    return Boolean(String(query || "").trim() || noteCards.panel?.category || noteCards.panel?.tag || noteCards.panel?.bookmarked);
  }
  // One text-only request evaluates bounded library candidates. Question ids map
  // to the immutable request snapshot, so edits during inference cannot receive
  // stale scores. Images remain presentation assets only.
  async function noteRankLibrary(query = "", { background = true } = {}) {
    const NOTE = noteCardRuntime(), key = String(query || "").trim().toLowerCase();
    if (!noteLibraryHasFilters(key)) return;
    await noteCards.panel?.page?.pending;
    if (noteCards.panel?.page && key !== String(noteCards.panel.input.value || "").trim().toLowerCase()) return;
    if (!NOTE || !noteCards.entries || typeof penechoLLMRequest !== "function" || !penIntelRemote()) return;
    if (noteCards.rankBusy) { noteCards.rankAgain = true; return; }
    const visibleIds = noteCards.panel?.page?.ids,
      entries = NOTE.rankCandidates(visibleIds ? noteCards.entries.filter(entry => visibleIds.includes(entry.id)) : noteCards.entries,key),
      metadata = entries.map(entry => NOTE.rankMetadata(entry));
    if (!metadata.length) return;
    const rankKey = JSON.stringify({ query:key, day:Math.floor(Date.now()/86400000), notes:metadata });
    if (noteCards.rankKey === rankKey) return;
    noteCards.rankBusy = true;
    try {
      const answers = await penechoLLMRequest("note_rank", null, {notes:metadata, ...(key ? {query:key.slice(0,160)} : {})}, {background});
      if (!answers) return;
      for (let index = 0; index < entries.length; index++) {
        const priority = answers[`note_${index}`]?.noul, current = noteCards.entries.find(entry => entry.id === entries[index].id);
        if (!current || current.saved === false || !Number.isFinite(priority) || priority < 0 || priority > 1
          || JSON.stringify(NOTE.rankMetadata(current)) !== JSON.stringify(metadata[index])) continue;
        current.llm = { ...(current.llm || {}), stale:false, basis:"metadata", digest:current.digest, at:Date.now(),
          ...(key ? {relevance:{...(current.llm?.relevance || {}), [key]:priority}} : {priority}) };
        noteLibraryPut(current);
      }
      noteCards.rankKey = rankKey;
      noteLibraryRender();
    } finally {
      noteCards.rankBusy = false;
      if (noteCards.rankAgain) { noteCards.rankAgain = false; void noteRankLibrary(noteCards.panel?.input.value || ""); }
    }
  }
  async function noteRankWidget(widget) {
    await noteLibraryUpsertWidget(widget);
    // Creation already has a category from its source. Library ranking is
    // shared across cards and only requested while filters are active.
    return noteCards.entries?.find(entry => entry.id === noteLibraryId(canvasDocumentsCurrent().id, widget.id))?.llm || null;
  }
  async function noteRankPending() { return noteRankLibrary(); }
  // Library reads also assign categories the person has not chosen. Cards on
  // a closed Canvas receive the category when that Canvas opens.
  function noteLibraryAutoCategory(entry, signals) {
    if (!signals?.category) return;
    const widget = entry.documentId === canvasDocumentsCurrent().id ? (state.widgets || []).find(item => item.id === entry.objectId && noteCardWidget(item)) : null;
    if (widget) { noteApplyAutoCategory(widget, signals); return; }
    const current = noteCards.entries.find(item => item.id === entry.id), category = noteCategories().find(item => item.id === signals.category);
    if (!current || !category || current.note.categorySource === "user" || current.note.category?.id === category.id || (signals.categoryConfidence ?? 1) < 0.35) return;
    if (current.note.categorySource === "model" && current.note.category && (signals.categoryConfidence ?? 0) < 0.85) return;
    current.note = { ...current.note, category:noteCardRuntime().normalizeCategory(category, { categories:noteCategories() }), categorySource:"penecho-llm" };
    current.pendingCategory = { id:category.id, source:"penecho-llm" };
    noteLibraryPut(current);
  }
  function noteLibrarySetCategory(entry, id) {
    const widget = entry.documentId === canvasDocumentsCurrent().id ? (state.widgets || []).find(item => item.id === entry.objectId && noteCardWidget(item)) : null;
    if (widget) { noteSetCategory(widget, id); return; }
    const current = noteCards.entries.find(item => item.id === entry.id), category = noteCategories().find(item => item.id === id);
    if (!current || !category) return;
    current.note = { ...current.note, category:noteCardRuntime().normalizeCategory(category, { categories:noteCategories() }), categorySource:"user" };
    current.pendingCategory = { id, source:"user" };
    noteLibraryPut(current);
    noteLibraryRender();
  }
  async function noteRankQuery(query) {
    noteCards.relevanceKey = String(query || "").trim().toLowerCase();
    return noteRankLibrary(query, {background:false});
  }

  // ---------- The Notes library ----------
  // The Notes view lives in the Library, beside Recent and Favorites. Without
  // a Library (the read-only viewer) it opens as a floating panel instead.
  function noteLibraryHost() {
    const library = document.getElementById("historyPanel"), view = document.getElementById("historyNotesView");
    return library && view ? { library, view, nav:document.getElementById("historyNotesNav") } : null;
  }
