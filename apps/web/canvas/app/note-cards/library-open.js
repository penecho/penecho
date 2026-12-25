// Opening the notes and loading their pages.
  function closeNoteLibrary({ library = false } = {}) {
    const panel = noteCards.panel;
    if (!panel) return;
    noteLibraryCachePage(panel);
    noteCards.panel = null;
    panel.page?.controller?.abort();
    noteCards.review = null;
    document.querySelector(".note-remove-dialog")?.close();
    panel.thumbObserver?.disconnect();
    panel.reviewCleanup?.();
    panel.categorySidebar?.remove();
    panel.tagSidebar?.remove();
    panel.element.remove();
    const host = noteLibraryHost();
    if (panel.embedded && host) {
      if (host.library.dataset.libraryView === "notes") delete host.library.dataset.libraryView;
      host.view.hidden = true;
      host.nav?.setAttribute("aria-current", "false");
      updateHistoryNavigation();
      if (library && host.library.classList.contains("open") && typeof closeHistoryPanel === "function") closeHistoryPanel();
    }
  }
  // Library wiring: sidebar entry, other destinations, and closing.
  function noteLibraryWire() {
    const host = noteLibraryHost();
    if (!host || host.library.dataset.notesWired) return;
    host.library.dataset.notesWired = "1";
    host.nav?.addEventListener("click", () => void openNoteLibrary());
    host.library.querySelector(".history-library-sidebar")?.addEventListener("click", event => {
      if (noteCards.panel?.embedded && event.target?.closest?.(".shell-library-link:not(#historyNotesNav), .snapshot-location-options label, .history-project-nav-item, #historyProjectCreate")) closeNoteLibrary();
    });
    new MutationObserver(() => {
      if (noteCards.panel?.embedded && (!host.library.classList.contains("open") || host.library.dataset.libraryView !== "notes")) closeNoteLibrary();
    }).observe(host.library, { attributes:true, attributeFilter:["class", "data-library-view"] });
    noteLibraryCount();
  }
  function noteLibraryCount() {
    const count = document.getElementById("historyNotesCount"), total = noteCards.total ?? noteCards.entries?.filter(entry => entry.saved !== false).length ?? 0;
    if (!count) return;
    count.hidden = !total;
    count.textContent = total ? String(total) : "";
  }
  function noteLibraryViewKey(panel) {
    return JSON.stringify([panel.input.value, panel.sort.value, panel.category, panel.tag || "", panel.bookmarked]);
  }
  function noteLibraryPageInfo(page) {
    const { ids, nextOffset, total, totalSaved, categories, categoryTotal, tags, tagTotal, dueCount } = page;
    return { ids:ids.slice(), nextOffset, total, totalSaved, categories:categories || [], categoryTotal, tags:tags || [], tagTotal, dueCount };
  }
  function noteLibraryCachePage(panel = noteCards.panel) {
    if (!panel || panel.initializing || panel.page.total == null || !panel.page.key) return;
    const key = panel.page.key, accountId = noteCards.accountId,
      cached = { id:key, page:noteLibraryPageInfo(panel.page), scrollTop:panel.grid.scrollTop, selectedId:panel.selectedId, updatedAt:Date.now() };
    noteCards.pageCache.delete(key); noteCards.pageCache.set(key, cached); noteCards.lastView = key;
    while (noteCards.pageCache.size > NOTE_LIBRARY_CACHE_VIEWS) noteCards.pageCache.delete(noteCards.pageCache.keys().next().value);
    // Persist a bounded set of view IDs, together with their complete sources
    // and previews. Restoring a view reads only its cached IDs.
    const persisted = { ...cached, page:{ ...cached.page, ids:cached.page.ids.slice(0, NOTE_LIBRARY_CACHE_ROWS) } };
    if (cached.page.ids.length > persisted.page.ids.length) {
      persisted.page.nextOffset = persisted.page.ids.length;
      persisted.scrollTop = 0;
    }
    const entries = persisted.page.ids.map(id => noteCards.entries.find(entry => entry.id === id)).filter(Boolean);
    noteCards.cachePersist = noteCards.cachePersist.catch(() => {}).then(async () => {
      const db = await noteLibraryDb(accountId);
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction([NOTE_LIBRARY_STORE, NOTE_LIBRARY_PAGE_STORE], "readwrite"), pages = tx.objectStore(NOTE_LIBRARY_PAGE_STORE);
          const notes = tx.objectStore(NOTE_LIBRARY_STORE);
          for (const entry of entries) {
            const read = notes.get(entry.id);
            read.onsuccess = () => {
              if (!read.result || !read.result.localDirty && (read.result.version || 0) <= (entry.version || 0)) notes.put({...entry,cachePending:entry.localDirty ? 1 : 0});
            };
          }
          pages.put(persisted); pages.put({id:"last", key});
          const request = pages.getAll();
          request.onsuccess = () => {
            const views = request.result.filter(view => view.id !== "last" && view.id !== key).sort((a,b) => b.updatedAt - a.updatedAt);
            for (const stale of views.slice(NOTE_LIBRARY_CACHE_VIEWS - 1)) pages.delete(stale.id);
          };
          tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally { db.close(); }
    }).catch(() => {});
  }
  async function noteLibraryRestorePage(panel, { last = false } = {}) {
    const accountId = noteCards.accountId, generation = panel.page.generation, originalKey = noteLibraryViewKey(panel);
    let key = last ? noteCards.lastView : originalKey, cached = key && noteCards.pageCache.get(key), entries = [];
    if (!cached) try {
      const db = await noteLibraryDb(accountId);
      try {
        if (last) key = (await requestResult(db.transaction(NOTE_LIBRARY_PAGE_STORE,"readonly").objectStore(NOTE_LIBRARY_PAGE_STORE).get("last")))?.key;
        if (key) cached = await requestResult(db.transaction(NOTE_LIBRARY_PAGE_STORE,"readonly").objectStore(NOTE_LIBRARY_PAGE_STORE).get(key));
        if (cached?.page?.ids?.length <= NOTE_LIBRARY_CACHE_ROWS) {
          const store = db.transaction(NOTE_LIBRARY_STORE,"readonly").objectStore(NOTE_LIBRARY_STORE);
          entries = (await Promise.all(cached.page.ids.map(id => requestResult(store.get(id))))).filter(Boolean);
        } else cached = null;
      } finally { db.close(); }
    } catch { return false; }
    if (!cached || !Array.isArray(cached.page?.ids) || noteCards.panel !== panel || panel.page.generation !== generation
      || accountId !== noteCards.accountId || originalKey !== noteLibraryViewKey(panel)) return false;
    if (last) {
      const [query, sort, category, tag, bookmarked] = JSON.parse(key);
      panel.input.value = query; panel.sort.value = sort; panel.category = category; panel.tag = tag; panel.bookmarked = bookmarked;
    }
    const byId = new Map(noteCards.entries.map(entry => [entry.id,entry]));
    for (const entry of entries) if (!byId.has(entry.id) || entry.localDirty && !byId.get(entry.id).localDirty) byId.set(entry.id,entry);
    noteCards.entries = [...byId.values()];
    Object.assign(panel.page, cached.page, {ids:cached.page.ids.slice(), key, error:""});
    noteCards.total = cached.page.totalSaved;
    if (!panel.selectedId) panel.selectedId = cached.selectedId || "";
    panel.restoreScrollTop = cached.scrollTop;
    return true;
  }
  async function noteLibraryRequestPage({ reset = false } = {}) {
    const panel = noteCards.panel;
    if (!panel) return;
    const page = panel.page;
    if (!reset && (page.pending || page.nextOffset === null)) return page.pending;
    if (reset) {
      page.controller?.abort();
      const key = noteLibraryViewKey(panel);
      if (page.key !== key) {
        noteLibraryCachePage(panel);
        Object.assign(page, { ids:[], nextOffset:0, total:null, totalSaved:null, categories:[], tags:[] });
        panel.grid.scrollTop = 0;
      }
      Object.assign(page, {key, error:""});
    }
    const generation = ++page.generation, controller = new AbortController();
    page.controller = controller;
    const offset = reset ? 0 : page.nextOffset, key = page.key, timeout = setTimeout(() => controller.abort(), 15000);
    const pending = (async () => {
      let accountId = noteCards.accountId;
      const params = new URLSearchParams({ limit:String(NOTE_LIBRARY_PAGE_SIZE), offset:String(offset), sort:panel.sort.value,
        query:panel.input.value.trim().slice(0,160), category:panel.category, tag:panel.tag || "", bookmarked:panel.bookmarked ? "1" : "0" });
      try {
        await noteLibraryLoad();
        accountId = noteCards.accountId;
        if (controller.signal.aborted || noteCards.panel !== panel || page.generation !== generation || key !== noteLibraryViewKey(panel)) return;
        if (reset && !page.ids.length) {
          await noteLibraryRestorePage(panel);
          if (controller.signal.aborted || noteCards.panel !== panel || page.generation !== generation || key !== noteLibraryViewKey(panel) || accountId !== noteCards.accountId) return;
          noteLibraryRender();
        }
        // Refresh only the prefix already opened by the user, in bounded
        // requests. Keep that prefix visible until the fresh IDs are complete.
        const target = reset ? Math.max(NOTE_LIBRARY_PAGE_SIZE, page.ids.length) : NOTE_LIBRARY_PAGE_SIZE, fresh = [];
        let body, next = offset;
        do {
          params.set("offset", String(next));
          body = await noteLibraryFetch(`${noteLibraryApi()}?${params}`, { signal:controller.signal });
          if (controller.signal.aborted || noteCards.panel !== panel || page.generation !== generation || key !== noteLibraryViewKey(panel) || accountId !== noteCards.accountId) return;
          if (!Array.isArray(body.notes) || body.notes.length > NOTE_LIBRARY_PAGE_SIZE || !body.notes.length && body.nextOffset !== null) throw Error("Invalid Notes & Cards page.");
          fresh.push(...body.notes);
          next = Number.isInteger(body.nextOffset) && body.nextOffset > next ? body.nextOffset : null;
        } while (reset && next !== null && fresh.length < target);
        if (noteCards.panel !== panel || page.generation !== generation || key !== noteLibraryViewKey(panel) || accountId !== noteCards.accountId) return;
        const entries = new Map(noteCards.entries.map(entry => [entry.id, entry]));
        // Read recovery copies only for this page. A pending offline edit must
        // survive an older server response and retry with its original version.
        try {
          const db = await noteLibraryDb(accountId);
          try {
            const store = db.transaction(NOTE_LIBRARY_STORE,"readonly").objectStore(NOTE_LIBRARY_STORE);
            const cached = await Promise.all(fresh.map(entry => requestResult(store.get(entry.id))));
            for (const entry of cached) if (entry?.localDirty && !entries.get(entry.id)?.localDirty) entries.set(entry.id, entry);
          } finally { db.close(); }
        } catch {}
        if (controller.signal.aborted || noteCards.panel !== panel || page.generation !== generation || accountId !== noteCards.accountId) return;
        const ids = reset ? [] : page.ids.slice();
        for (const entry of fresh) {
          if (!entry?.id || !entry.note?.title || entry.saved === false) continue;
          if (!entries.get(entry.id)?.localDirty) {
            entries.set(entry.id, entry);
            void noteLibraryCachePut(entry, accountId).catch(() => {});
          }
          if (entries.get(entry.id)?.localDirty) noteCards.dirty.add(entry.id);
          if (!ids.includes(entry.id)) ids.push(entry.id);
          noteCards.loadedIds.add(entry.id);
        }
        noteCards.entries = [...entries.values()];
        if (noteCards.dirty.size) noteLibraryPersistSoon();
        Object.assign(page, { ids, total:body.total, totalSaved:body.totalSaved, categories:body.categories || [], categoryTotal:body.categoryTotal ?? body.totalSaved,
          tags:body.tags || [], tagTotal:body.tagTotal ?? body.totalSaved, dueCount:body.dueCount || 0,
          nextOffset:next, error:"" });
        noteCards.total = body.totalSaved;
        noteLibraryCachePage(panel);
        if (panel.focusId && !entries.has(panel.focusId)) await noteLibraryLoad(panel.focusId);
      } catch (error) {
        if (noteCards.panel !== panel || page.generation !== generation || accountId !== noteCards.accountId || key !== noteLibraryViewKey(panel)) return;
        if (error.status === 401 || error.status === 403) {
          noteLibrarySetAccount("anonymous"); page.error = noteCopy("Sign in to read your notes.", "请登录后读取笔记。"); return;
        }
        page.error = noteCopy("Could not load notes. Try again.", "未能读取笔记，请重试。");
        // Recovery is opened only with the library, and is displayed in pages.
        if (!page.ids.length || !reset) {
          try {
            const db = await noteLibraryDb(accountId);
            let cached;
            try { cached = await requestResult(db.transaction(NOTE_LIBRARY_STORE,"readonly").objectStore(NOTE_LIBRARY_STORE).getAll()); }
            finally { db.close(); }
            if (noteCards.panel !== panel || page.generation !== generation || accountId !== noteCards.accountId) return;
            const byId = new Map((cached || []).map(entry => [entry.id, entry]));
            for (const entry of noteCards.entries) byId.set(entry.id, entry);
            noteCards.entries = [...byId.values()];
            const fallback = noteCardRuntime().libraryPage(noteCards.entries, Object.fromEntries(params));
            page.ids = [...new Set([...page.ids, ...fallback.notes.map(entry => entry.id)])];
            Object.assign(page, { total:fallback.total, totalSaved:fallback.totalSaved, categories:fallback.categories, categoryTotal:fallback.categoryTotal,
              tags:fallback.tags, tagTotal:fallback.tagTotal, dueCount:fallback.dueCount, nextOffset:fallback.nextOffset });
            noteLibraryCachePage(panel);
          } catch {}
        }
      } finally {
        clearTimeout(timeout);
        if (noteCards.panel === panel && page.generation === generation) {
          page.pending = null;
          noteLibraryRender();
        }
      }
    })();
    page.pending = pending;
    noteLibraryRender();
    return pending;
  }
  function noteLibraryLoadMore() {
    const panel = noteCards.panel;
    if (!panel || panel.initializing || noteCards.review || panel.grid.scrollTop + panel.grid.clientHeight < panel.grid.scrollHeight - 160) return;
    void noteLibraryRequestPage();
  }
  async function openNoteLibrary(options = {}) {
    const NOTE = noteCardRuntime();
    if (!NOTE) return;
    if (noteCards.panel) { if (options.focusId) { noteCards.panel.focusId = noteCards.panel.selectedId = options.focusId; noteLibraryRender(); } return; }
    hideAssist("note-library");
    closeNoteChooser();
    noteLibraryWire();
    const host = window.PENECHO_CONFIG?.runtime === "viewer" ? null : noteLibraryHost();
    if (host) {
      if (!host.library.classList.contains("open")) openHistoryPanel();
      host.library.dataset.libraryView = "notes";
      updateHistoryNavigation();
      // Leave the Favorites view if it was showing.
      document.getElementById("historyFavoritesView")?.setAttribute("hidden", "");
      document.getElementById("historyFavoritesNav")?.setAttribute("aria-current", "false");
      host.view.hidden = false;
      host.nav?.setAttribute("aria-current", "page");
    }
    const element = document.createElement("section"), header = document.createElement("header"), title = document.createElement("h2"), count = document.createElement("span"),
      input = document.createElement("input"), filters = document.createElement("div"), toolbar = document.createElement("div"), sort = document.createElement("select"),
      status = document.createElement("p"), grid = document.createElement("div"), detail = document.createElement("div");
    element.className = `note-library${host ? " is-embedded" : ""}`;
    if (!host) element.setAttribute("role", "dialog");
    element.setAttribute("aria-label", noteCopy("Notes library", "笔记库"));
    header.className = "note-library-header";
    title.textContent = noteCopy("Notes & knowledge cards", "笔记与知识卡片");
    count.className = "note-library-count";
    const close = noteChip("", "×", "note-library-close", () => closeNoteLibrary({ library:true }), noteCopy("Close", "关闭")),
      review = noteChip(noteCopy("Review", "复习"), "↻", "note-library-review", () => noteReviewStart(), noteCopy("Review knowledge cards that are due", "复习到期的知识卡片")),
      blank = noteChip(noteCopy("New note", "新建笔记"), "+", "note-library-new", () => { closeNoteLibrary({ library:true }); void insertBlankNoteCard().catch(error => setStatus(String(error?.message || error))); });
    const titleWrap = document.createElement("div");
    titleWrap.className = "note-library-title";
    titleWrap.append(title, count);
    header.append(titleWrap, blank, review, ...(host ? [] : [close]));
    input.type = "search";
    input.className = "note-library-search";
    input.placeholder = noteCopy("Search titles, tags, formulas…", "搜索标题、标签、公式……");
    input.setAttribute("aria-label", noteCopy("Search notes", "搜索笔记"));
    filters.className = "note-library-filters";
    filters.setAttribute("role", "toolbar");
    toolbar.className = "note-library-toolbar";
    for (const [value, en, zh] of [["recent", "Recently edited", "最近编辑"], ["smart", "Smart · PenEchoLLM", "智能 · PenEchoLLM"], ["review", "Due for review", "待复习"], ["category", "By category", "按分类"], ["title", "Title A–Z", "标题 A–Z"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = noteCopy(en, zh);
      sort.append(option);
    }
    sort.className = "note-library-sort";
    sort.value = "recent";
    sort.setAttribute("aria-label", noteCopy("Sort notes", "笔记排序"));
    status.className = "note-library-status";
    toolbar.append(status, sort);
    grid.className = "note-library-grid";
    grid.setAttribute("role", "list");
    grid.addEventListener("scroll", noteLibraryLoadMore, { passive:true });
    // A short first page can fit without a scrollbar. Downward input still
    // requests the next page; opening the panel itself never drains all pages.
    grid.addEventListener("wheel", event => { if (event.deltaY > 0) noteLibraryLoadMore(); }, { passive:true });
    grid.addEventListener("keydown", event => { if (["PageDown", "End", "ArrowDown"].includes(event.key)) noteLibraryLoadMore(); });
    detail.className = "note-library-detail";
    detail.hidden = true;
    element.append(header, input, filters, toolbar, grid, detail);
    element.addEventListener("pointerdown", event => event.stopPropagation());
    element.addEventListener("wheel", event => event.stopPropagation(), { passive:true });
    element.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); if (noteCards.review) noteReviewStop(); else if (!detail.hidden) { detail.hidden = true; noteCards.panel.selectedId = ""; noteLibraryRender(); } else closeNoteLibrary({ library:true }); }
    });
    let debounce = 0;
    input.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { noteLibraryRender(); if (sort.value === "smart") void noteRankQuery(input.value); }, 160); });
    sort.addEventListener("change", () => { noteLibraryRender(); if (sort.value === "smart") void noteRankQuery(input.value); });
    (host ? host.view : document.body).append(element);
    noteCards.panel = { initializing:true, embedded:Boolean(host), element, input, filters, sort, status, grid, detail, count, category:"", tag:"", bookmarked:false, focusId:options.focusId || "", selectedId:options.focusId || "",
      page:{ ids:[], nextOffset:0, key:"", generation:0, pending:null, controller:null, error:"", total:null, categories:[], tags:[] } };
    noteCards.panel.thumbObserver = new IntersectionObserver(items => {
      for (const item of items) if (item.isIntersecting) {
        noteCards.panel?.thumbObserver?.unobserve(item.target);
        const entry = noteCards.entries?.find(entry => entry.id === item.target.dataset.noteId);
        if (entry) void noteLibraryThumb(entry);
      }
    }, { root:grid, rootMargin:"200px" });
    if (host) {
      const sidebar = document.createElement("section"), heading = document.createElement("div"), label = document.createElement("span"), nav = document.createElement("nav");
      sidebar.className = "note-category-sidebar history-sidebar-section";
      heading.className = "note-category-heading";
      label.textContent = noteCopy("Categories", "分类");
      const add = noteChip("", "+", "note-category-add", () => noteLibraryAddCategory(), noteCopy("Add a category", "添加分类"));
      add.setAttribute("aria-label", noteCopy("Add a category", "添加分类"));
      nav.className = "note-category-nav";
      nav.setAttribute("aria-label", noteCopy("Filter notes by category", "按分类筛选笔记"));
      heading.append(label, add); sidebar.append(heading, nav);
      const navigation = host.library.querySelector(".history-library-sidebar");
      navigation.insertBefore(sidebar, navigation.querySelector(":scope > .crafts-echoes-link"));
      Object.assign(noteCards.panel, { categorySidebar:sidebar, categoryNav:nav });
      const tagSidebar = document.createElement("section"), tagHeading = document.createElement("div"), tagNav = document.createElement("nav");
      tagSidebar.className = "note-category-sidebar note-tag-sidebar history-sidebar-section";
      tagHeading.className = "note-category-heading";
      tagHeading.textContent = noteCopy("Tags", "标签");
      tagNav.className = "note-category-nav note-tag-nav";
      tagNav.setAttribute("aria-label", noteCopy("Filter notes by tag", "按标签筛选笔记"));
      tagSidebar.append(tagHeading, tagNav);
      navigation.insertBefore(tagSidebar, navigation.querySelector(":scope > .crafts-echoes-link"));
      Object.assign(noteCards.panel, { tagSidebar, tagNav });
    }
    status.textContent = noteCopy("Loading…", "正在读取……");
    const panel = noteCards.panel;
    try {
      await noteLibraryLoad();
    } catch (error) {
      if (error.status === 401 || error.status === 403) noteLibrarySetAccount("anonymous");
    }
    if (noteCards.entries && (window.PENECHO_CONFIG?.runtime !== "cloud" || noteCards.accountId && noteCards.accountId !== "anonymous")) {
      await noteLibraryRestorePage(panel, {last:!options.focusId});
    }
    if (noteCards.panel !== panel) return;
    panel.initializing = false;
    panel.page.key = noteLibraryViewKey(panel);
    noteLibraryRender();
    // Canvas synchronization and recovery run alongside the visible cache and
    // list refresh. Neither may hold up opening the library.
    void noteLibraryRecoverPending().catch(() => {});
    void noteLibrarySyncCurrent().then(async () => {
      await noteLibraryPersist();
      if (noteCards.panel === panel && (state.widgets || []).some(widget => {
        const entry = noteCards.entries?.find(entry => entry.id === noteLibraryId(canvasDocumentsCurrent().id,widget.id));
        return noteCardWidget(widget) && entry?.saved !== false && entry && !panel.page.ids.includes(entry.id);
      })) await noteLibraryRefreshServer();
    }).catch(() => {});
    await noteLibraryRequestPage({ reset:true });
    void noteRankPending();
    for (const widget of (state.widgets || []).filter(noteCardWidget)) void noteCardThumb(widget);
  }
  function noteLibraryFilterButton(label, icon, active, onClick, color = "") {
    const button = noteChip(label, icon, `note-filter${active ? " active" : ""}`, onClick);
    button.setAttribute("aria-pressed", String(active));
    if (color) button.style.setProperty("--note-chip-color", color);
    return button;
  }
  function noteLibraryChooseCategory(id) {
    const panel = noteCards.panel;
    if (!panel) return;
    panel.category = id;
    panel.selectedId = "";
    if (noteCards.review) noteReviewStop(); else noteLibraryRender();
  }
  function noteLibraryChooseTag(id) {
    const panel = noteCards.panel;
    if (!panel) return;
    panel.tag = panel.tag === id ? "" : id;
    panel.selectedId = "";
    if (noteCards.review) noteReviewStop(); else noteLibraryRender();
  }
