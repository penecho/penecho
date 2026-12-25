// Choosing the kind of note.
  function showNoteChooser(widget, { fresh = false } = {}) {
    if (!widget || !noteCardWidget(widget)) return;
    closeNoteChooser();
    const layer = typeof penIntelLayer === "function" ? penIntelLayer() : null;
    if (!layer) return;
    const element = document.createElement("div");
    element.className = "note-chooser";
    element.setAttribute("role", "toolbar");
    element.setAttribute("aria-label", noteCopy("Note card", "笔记卡片"));
    element.addEventListener("pointerdown", event => event.stopPropagation());
    element.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); closeNoteChooser(); } });
    element.addEventListener("pointerenter", () => clearTimeout(noteCards.chooser?.timer));
    element.addEventListener("pointerleave", () => noteChooserIdle());
    layer.append(element);
    const chooser = { element, widget, frame:0, timer:0, reading:false, fresh };
    noteCards.chooser = chooser;
    renderNoteChooser();
    noteChooserTrack();
    noteChooserIdle(fresh ? 26000 : 18000);
    // Keep creation separate from the library's shared metadata ranking.
    chooser.reading = true;
    renderNoteChooser();
    void noteRankWidget(widget).then(signals => {
      const current = noteCards.chooser;
      if (current === chooser) chooser.reading = false;
      if (signals?.category) noteApplyAutoCategory(widget, signals);
      if (current === chooser) renderNoteChooser();
    });
  }
  function noteApplyAutoCategory(widget, signals) {
    const note = noteCardSource(widget), category = noteCategories().find(item => item.id === signals?.category);
    if (!note || !category || note.categorySource === "user" || (signals.categoryConfidence ?? 1) < 0.35) return false;
    if (note.category?.id === category.id && note.categorySource === "penecho-llm") return false;
    // A model-chosen category (Canvas AI, Agent, MCP) changes only on a clear read.
    if (note.categorySource === "model" && note.category && note.category.id !== category.id && (signals.categoryConfidence ?? 0) < 0.85) return false;
    noteSetCategory(widget, category.id, { quiet:true, source:"penecho-llm" });
    return true;
  }
  function noteChooserIdle(delay = 14000) {
    const chooser = noteCards.chooser;
    if (!chooser) return;
    clearTimeout(chooser.timer);
    chooser.timer = setTimeout(() => { if (noteCards.chooser === chooser && !chooser.element.matches(":hover, :focus-within")) closeNoteChooser(); }, delay);
  }
  function renderNoteChooser() {
    const chooser = noteCards.chooser;
    if (!chooser) return;
    const { element, widget } = chooser, note = noteCardSource(widget);
    if (!note || !state.widgets.includes(widget)) { closeNoteChooser(); return; }
    element.textContent = "";
    const head = document.createElement("span"), auto = note.category && note.categorySource !== "user";
    head.className = "note-chooser-label";
    head.textContent = chooser.reading && !note.category ? noteCopy("Category · PenEchoLLM is reading the card…", "分类 · PenEchoLLM 正在识别……")
      : auto ? noteCopy(`Category · set automatically${note.categorySource === "penecho-llm" ? " by PenEchoLLM" : note.categorySource === "model" ? " by Canvas AI" : ""} — tap to change`, `分类 · ${note.categorySource === "penecho-llm" ? "PenEchoLLM " : note.categorySource === "model" ? "Canvas AI " : ""}自动设置，点按可更改`)
      : noteCopy("Category", "分类");
    element.append(head);
    const chips = document.createElement("div");
    chips.className = "note-chooser-chips";
    for (const category of noteCategories()) {
      const active = note.category?.id === category.id,
        chip = noteChip(category.label, category.icon, `note-chip${active ? " active" : ""}${active && auto ? " auto" : ""}`, () => { noteSetCategory(widget, category.id); renderNoteChooser(); noteChooserIdle(); },
          active && auto ? noteCopy(`${category.label} · assigned automatically`, `${category.label} · 自动分配`) : category.label);
      chip.style.setProperty("--note-chip-color", category.color);
      chip.setAttribute("aria-pressed", String(active));
      chips.append(chip);
    }
    element.append(chips);
    const actions = document.createElement("div");
    actions.className = "note-chooser-actions";
    const bookmark = noteChip(note.bookmarked ? noteCopy("Bookmarked", "已收藏") : noteCopy("Bookmark", "收藏"), note.bookmarked ? "★" : "☆", `note-chip note-bookmark${note.bookmarked ? " active" : ""}`, () => { noteToggleBookmark(widget); renderNoteChooser(); });
    bookmark.setAttribute("aria-pressed", String(Boolean(note.bookmarked)));
    const look = noteChip(note.style === "card" ? noteCopy("Knowledge card", "知识卡片") : noteCopy("Work note", "工作笔记"), note.style === "card" ? "◆" : "▤", "note-chip note-look", () => { noteCardUpdate(widget, value => { value.style = value.style === "card" ? "note" : "card"; value.styleChosen = true; }); renderNoteChooser(); },
      noteCopy("Switch between knowledge card and work note", "在知识卡片与工作笔记之间切换"));
    const library = noteChip(noteCopy("Library", "笔记库"), "▦", "note-chip note-open-library", () => { closeNoteChooser(); void openNoteLibrary({ focusId:noteLibraryId(canvasDocumentsCurrent().id, widget.id) }); });
    const done = noteChip("", "×", "note-chip note-close", () => closeNoteChooser(), noteCopy("Close", "关闭"));
    const entry = noteCards.entries?.find(item => item.id === noteLibraryId(canvasDocumentsCurrent().id, widget.id)), included = Boolean(entry && entry.saved !== false),
      saved = included && !entry.storage?.pending && Boolean(entry.storage?.server || entry.storage?.cloud === "saved"),
      backup = noteChip(saved ? noteCopy("Saved to Notes & Cards", "已保存到 Notes & Cards") : included ? noteCopy("Saving to Notes & Cards…", "正在保存到 Notes & Cards……") : noteCopy("Save to Notes & Cards", "保存到 Notes & Cards"), "▦", "note-chip", () => void noteLibrarySaveWidget(widget),
        noteCopy("Keep an independent backup that remains available after this Canvas closes", "独立保存；关闭或删除画布后仍可浏览"));
    backup.setAttribute("aria-pressed", String(saved));
    actions.append(bookmark, look, backup, library, done);
    element.append(actions);
  }
  function noteChooserTrack() {
    const chooser = noteCards.chooser;
    if (!chooser) return;
    const step = () => {
      if (noteCards.chooser !== chooser) return;
      if (!state.widgets.includes(chooser.widget) || canvasDocumentsCurrent().id && chooser.documentId && chooser.documentId !== canvasDocumentsCurrent().id) { closeNoteChooser(); return; }
      const screen = assistScreenBox(widgetBox(chooser.widget)), { width, height } = canvasViewportMetrics(), element = chooser.element;
      if (screen) {
        const now = performance.now(), navigation = chooser.navigation, previous = chooser.placement,
          changed = navigation && (navigation.width !== width || navigation.height !== height
            || ["x", "y", "w", "h"].some(key => navigation.screen[key] !== screen[key])),
          interacting = Boolean(state.drawing || state.panGesture || state.touchGesture || state.widgetGesture
            || state.imageGesture || state.animationGesture || state.selectionGesture || state.pendingGesture),
          until = changed || interacting ? now + ASSIST_NAVIGATION_SETTLE_MS : navigation?.until || 0,
          moving = interacting || now < until;
        chooser.navigation = { screen, width, height, until };
        // Wrap the existing controls into a usable side column when the full
        // toolbar would overlap a centered card. Narrow screens keep full width.
        // Keep its wrapping stable during input, and avoid forcing layout by
        // writing the same width before measuring it on every animation frame.
        const sideWidth = Math.max(screen.x - 24, width - screen.x - screen.w - 24),
          nextWidth = Math.floor(Math.min(560, sideWidth >= 300 ? sideWidth : width - 16)),
          targetWidth = moving && navigation?.width === width && chooser.width != null ? chooser.width : nextWidth;
        if (chooser.width !== targetWidth) { element.style.width = `${targetWidth}px`; chooser.width = targetWidth; }
        const w = element.offsetWidth || 420, h = element.offsetHeight || 80;
        // Beside the card first, clear of the floating tool dock at the bottom.
        const top = 12, bottom = height - 84, gap = 16,
          spots = [{ x:screen.x + screen.w + gap, y:screen.y + 12 }, { x:screen.x - w - gap, y:screen.y + 12 }, { x:screen.x + screen.w / 2 - w / 2, y:screen.y - h - gap }, { x:screen.x + screen.w / 2 - w / 2, y:screen.y + screen.h + gap }],
          fits = spot => spot.x >= 8 && spot.x + w <= width - 8 && spot.y >= top && spot.y + h <= bottom,
          fallback = spots.find(fits) || { x:screen.x + screen.w / 2 - w / 2, y:Math.min(bottom - h, screen.y + screen.h + gap) };
        let point = fallback;
        if (moving) {
          // Follow the card during pan, zoom and dragging without reading ink
          // pixels or searching every viewport position on the input path.
          if (previous) {
            const ratio = state.scale / previous.scale;
            point = { x:screen.x + (previous.point.x - previous.screen.x) * ratio,
              y:screen.y + (previous.point.y - previous.screen.y) * ratio };
          }
        } else {
          const mask = assistContentMask(width, height),
            spot = spots.find(spot => fits(spot) && !assistOccupiedArea(mask, spot.x, spot.y, w, h)) || fallback,
            key = JSON.stringify([w, h, screen, spot]);
          // Reuse the complete placement until content or layout changes.
          if (previous?.mask !== mask || previous.key !== key) chooser.placement = {
            mask, key, screen, scale:state.scale, point:assistFindPlacement(mask, w, h, spot, screen, { inkGap:0 }),
          };
          point = chooser.placement.point;
        }
        const x = Math.round(Math.max(8, Math.min(width - w - 8, point.x))),
          y = Math.round(Math.max(top, Math.min(bottom - h, point.y)));
        if (chooser.screenX !== x) { element.style.setProperty("--note-x", `${x}px`); chooser.screenX = x; }
        if (chooser.screenY !== y) { element.style.setProperty("--note-y", `${y}px`); chooser.screenY = y; }
      }
      chooser.frame = requestAnimationFrame(step);
    };
    chooser.documentId = canvasDocumentsCurrent().id;
    step();
  }
  function noteSetCategory(widget, id, { quiet = false, source = "user" } = {}) {
    const category = noteCategories().find(item => item.id === id);
    if (!category) return;
    noteCardUpdate(widget, note => {
      const NOTE = noteCardRuntime(), previous = note.category?.id;
      note.category = NOTE.normalizeCategory({ id:category.id, label:category.label, color:category.color, icon:category.icon }, { categories:noteCategories() });
      note.categorySource = source;
      // A card follows its category's look until the person picks a look.
      if (!note.styleChosen && (!previous || NOTE.categoryById(previous, noteCategories())?.style === note.style)) note.style = category.style || note.style;
    });
    if (!quiet) setStatus(noteCopy(`Category: ${category.label}`, `分类：${category.label}`));
  }
  function noteToggleBookmark(widget) {
    let bookmarked = false;
    noteCardUpdate(widget, note => { note.bookmarked = !note.bookmarked; bookmarked = note.bookmarked; if (!bookmarked) delete note.bookmarked; });
    setStatus(bookmarked ? noteCopy("Bookmarked", "已收藏") : noteCopy("Bookmark removed", "已取消收藏"));
  }
  // Object toolbar entries for a selected card.
  function noteCardToolbarItems(widget) {
    if (!noteCardWidget(widget)) return [];
    const note = noteCardSource(widget), entry = noteCards.entries?.find(item => item.id === noteLibraryId(canvasDocumentsCurrent().id, widget.id));
    return [
      { key:`widget:${widget.id}:note-category`, kind:"notecategory", label:noteCopy("Category and look", "分类与样式"), baseWidth:28, iconOnly:true, activate:() => showNoteChooser(widget) },
      { key:`widget:${widget.id}:note-bookmark`, kind:"notebookmark", label:note?.bookmarked ? noteCopy("Remove bookmark", "取消收藏") : noteCopy("Bookmark note", "收藏笔记"), baseWidth:28, iconOnly:true, pressed:Boolean(note?.bookmarked), activate:() => noteToggleBookmark(widget) },
      { key:`widget:${widget.id}:note-library`, kind:"notelibrary", label:noteCopy("Notes library", "笔记库"), baseWidth:28, iconOnly:true, activate:() => void openNoteLibrary({ focusId:noteLibraryId(canvasDocumentsCurrent().id, widget.id) }) },
      ...(entry?.saved === false ? [{ key:`widget:${widget.id}:note-save`, kind:"notelibrary", label:noteCopy("Save to Notes & Cards", "保存到 Notes & Cards"), baseWidth:28, iconOnly:true, activate:() => void noteLibrarySaveWidget(widget) }] : []),
    ];
  }

  // ---------- Independent library snapshots and browser recovery cache ----------
  function noteLibraryId(documentId, widgetId) {
    const widget = (state.widgets || []).find(item => item.id === widgetId);
    return noteCardSource(widget)?.libraryId || `${documentId}:${widgetId}`;
  }
  function noteLibraryApi(id = "") {
    const root = window.PENECHO_CONFIG?.runtime === "cloud" ? "/api/v1/notes" : "/api/notes";
    return `${root}${id ? `/${encodeURIComponent(id)}` : ""}`;
  }
  async function noteLibraryFetch(url, options = {}) {
    const response = await fetch(url, { credentials:"same-origin", ...options,
      headers:authenticatedApiHeaders({ "Content-Type":"application/json", Accept:"application/json", ...(options.headers || {}) }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(data.error || data.message || "Notes & Cards could not be saved."), {status:response.status});
    return data;
  }
  async function noteLibraryBindAccount() {
    if(window.PENECHO_CONFIG?.runtime!=="cloud")return;
    const session=await noteLibraryFetch("/api/v1/auth/session");
    noteLibrarySetAccount(session.account?.id||"anonymous");
  }
