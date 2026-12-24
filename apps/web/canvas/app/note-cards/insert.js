// Note cards on the Canvas.
  // ---------- Note cards: Organize as Note, the Notes library and ranking ----------
  //
  // A note card is a General HTML Widget whose document PenEcho builds from a
  // compact note source (packages/shared/note-card.js), like scenes. It always renders
  // in the same portrait 3:4 frame, has a title, a category and an optional
  // bookmark, and comes in two looks from one type:
  //   • "card" — a knowledge card for study material (concepts, formulas…);
  //   • "note" — a work note (meetings, ideas, plans, to-dos).
  // The look follows the category and can be switched at any time; both share
  // one library, one size and one source format.
  //
  //   • Organize as Note (Suggest Bar, any lasso selection) gathers the selected
  //     ink, text, images and widgets into a card. With Canvas AI it also
  //     transcribes handwriting, names the card and picks the category; the
  //     original handwriting is kept on the card.
  //   • Canvas AI, PenEcho Agent and MCP create cards from the same source.
  //   • Notes & Cards keeps independent server snapshots with a durable Cloud
  //     outbox. IndexedDB is a recovery cache, not the authoritative backup.
  const NOTE_CATEGORY_STORAGE_KEY = "penecho-note-categories-v1",
    NOTE_LIBRARY_DB = "penecho-note-library",
    NOTE_LIBRARY_STORE = "notes",
    NOTE_LIBRARY_PAGE_STORE = "pages",
    NOTE_LIBRARY_PENDING_INDEX = "pending",
    NOTE_LIBRARY_CACHE_VIEWS = 8,
    NOTE_LIBRARY_CACHE_ROWS = 120,
    NOTE_LIBRARY_PAGE_SIZE = 12,
    NOTE_THUMB_W = 900,
    NOTE_THUMB_MAX_CHARS = 700 * 1024,
    noteCards = { entries:null, loading:null, entryLoads:new Map(), loadedIds:new Set(), pageCache:new Map(), lastView:null, cachePersist:Promise.resolve(), total:null, accountId:null, dirty:new Set(), removed:new Set(), timer:0, panel:null, chooser:null, rankBusy:false, rankKey:"", rankAgain:false, relevanceKey:"", awaiting:null, knownIds:new Set(), mathHooked:false, review:null, persist:null, reader:null, thumbTasks:new Map(), thumbQueue:Promise.resolve() };

  function noteCardRuntime() { return window.PENECHO_NOTE_CARD || null; }
  function noteCardWidget(widget) { return Boolean(widget && noteCardRuntime()?.isNoteFormat(widget.sourceFormat)); }
  function noteCopy(en, zh) { return state.language === "zh" ? zh : en; }

  // ---------- Rendering ----------
  function noteCardMathRenderer() {
    const mathJax = window.MathJax;
    if (typeof mathJax?.tex2svg !== "function") return null;
    return (latex, display) => {
      const node = mathJax.tex2svg(String(latex), { display });
      if (node?.querySelector?.("mjx-merror, [data-mjx-error]")) return "";
      const svg = node?.querySelector?.("svg");
      return svg ? svg.outerHTML : "";
    };
  }
  function noteCardDocument(source, options = {}) {
    const NOTE = noteCardRuntime();
    if (!NOTE) return "";
    const note = typeof source === "string" ? NOTE.parseSource(source, { categories:noteCategories(), language:state.language }) : source;
    const renderMath = noteCardMathRenderer();
    let html = NOTE.documentFor(note, { ...options, language:state.language, renderMath });
    if (!renderMath && NOTE.documentNeedsMath(html)) noteCardsHookMath();
    // Rendered math is the largest optional part; drop it before the media.
    if (html.length > NOTE.MAX_DOCUMENT_CHARS) html = NOTE.documentFor(note, { ...options, language:state.language });
    if (html.length > NOTE.MAX_DOCUMENT_CHARS) throw Error(noteCopy("This note is too large. Remove an image and try again.", "笔记过大，请删除一张图片后重试。"));
    return html;
  }
  function noteCardWidgetDocument(widget, source = widget.copyText) {
    const html = noteCardDocument(source);
    return widget.widgetAnimation ? widgetAnimationDocument(html, widget.widgetAnimation, window.PENECHO_SCENE) : html;
  }
  // The first card with a formula brings MathJax. Then the cards that showed
  // LaTeX source are drawn again, without touching history or the saved revision.
  function noteCardsHookMath() {
    if (noteCards.mathHooked || !window.loadMathJax) return;
    noteCards.mathHooked = true;
    window.loadMathJax().then(() => noteCardsRefreshMath()).catch(() => { noteCards.mathHooked = false; });
  }
  function noteCardsRefreshMath() {
    const NOTE = noteCardRuntime();
    if (!NOTE || !noteCardMathRenderer()) return;
    for (const widget of [...(state.widgets || []), ...(state.pendingWidget ? [state.pendingWidget] : [])]) {
      if (!noteCardWidget(widget) || !NOTE.documentNeedsMath(widget.html)) continue;
      try {
        const html = noteCardWidgetDocument(widget);
        if (html === widget.html) continue;
        widget.html = html;
        noteCardInvalidate(widget);
      } catch {}
    }
    requestRender();
    if (noteCards.panel) noteLibraryRender();
  }
  function noteCardInvalidate(widget) {
    widget.contentVersion = (widget.contentVersion || 0) + 1;
    widget.snapshotImage = null;
    widget.snapshotDataUrl = "";
    widget.snapshotVersion = -1;
    widget.initialized = false;
    widget.hostStateKey = null;
    if (widget.frame) widget.frame.title = widget.title;
    widget.shell?.setAttribute("aria-label", `${widget.title}. ${t("widgetRefineHint")}`);
    positionWidget(widget);
  }
  function noteCardSource(widget) {
    const NOTE = noteCardRuntime();
    try { return NOTE && widget?.copyText ? NOTE.parseSource(widget.copyText, { categories:noteCategories(), language:state.language }) : null; } catch { return null; }
  }
  // Fields shared by every path that creates a card Widget.
  function noteCardWidgetFields(note) {
    note.libraryId ||= canvasClientId();
    const NOTE = noteCardRuntime(), copyText = NOTE.formatSource(note);
    return { widgetType:"html_widget", pluginId:"general", title:note.title.slice(0, 120), refreshSeconds:0, sourceFormat:NOTE.FORMAT, frameworkVersion:NOTE.FRAMEWORK_VERSION, copyText, copyLabel:NOTE.COPY_LABEL, html:noteCardDocument(note), contentW:NOTE.CONTENT.w, contentH:NOTE.CONTENT.h };
  }
  function noteCardOccupied(except = null) {
    return [...(state.widgets || []).filter(widget => widget !== except).map(widgetBox), ...(state.images || []).map(imageBox), ...(state.textBoxes || []).map(textBoxBox)];
  }
  function noteCardDeckSize() {
    const NOTE = noteCardRuntime();
    return NOTE.cardSize((state.widgets || []).filter(noteCardWidget).map(widgetBox), viewportRect(), SIZE);
  }
  function noteCardPlacement(sourceBox) {
    const NOTE = noteCardRuntime(), size = noteCardDeckSize(), visible = viewportRect(), occupied = noteCardOccupied(), ink = visible && visibleInkBounds(visible);
    if (sourceBox) occupied.push(sourceBox);
    if (ink) occupied.push(ink);
    return NOTE.placeBeside(sourceBox || (visible ? { x:visible.x + visible.w * 0.35, y:visible.y + visible.h * 0.15, w:0, h:0 } : null), size, occupied, SIZE, null, visible);
  }
  // Pictures are large; edits by Canvas AI, the Agent or MCP read and patch the
  // note source with short media references that PenEcho restores.
  const NOTE_MEDIA_REF = /^penecho-note-media:(\d{1,3})$/;
  function noteCardStripMedia(copyText) {
    const media = [];
    try {
      const value = JSON.parse(String(copyText || ""));
      for (const block of Array.isArray(value?.blocks) ? value.blocks : []) {
        if (typeof block?.src === "string" && block.src.startsWith("data:")) { media.push(block.src); block.src = `penecho-note-media:${media.length - 1}`; }
      }
      return { source:JSON.stringify(value, null, 2), media };
    } catch { return { source:String(copyText || ""), media }; }
  }
  function noteCardRestoreMedia(copyText, originalCopyText) {
    const { media } = noteCardStripMedia(originalCopyText);
    try {
      const value = JSON.parse(String(copyText || ""));
      const original = JSON.parse(String(originalCopyText || "{}"));
      if (original.libraryId) value.libraryId = original.libraryId;
      for (const block of Array.isArray(value?.blocks) ? value.blocks : []) {
        const match = typeof block?.src === "string" ? NOTE_MEDIA_REF.exec(block.src) : null;
        if (match) { if (media[Number(match[1])]) block.src = media[Number(match[1])]; else delete block.src; }
      }
      return JSON.stringify(value);
    } catch { return String(copyText || ""); }
  }
  // Insert a committed (undoable) card. Returns the Widget.
  async function noteCardInsert(note, box = null, { inputSnapshot = null, documentId = canvasDocumentsCurrent().id, inputGeneration = null } = {}) {
    const NOTE = noteCardRuntime();
    if (!NOTE) throw Error("Note cards are unavailable.");
    await noteLibraryLoad();
    if (canvasDocumentsCurrent().id !== documentId) throw Error("The source canvas changed before the note could be created.");
    if (inputGeneration !== null && inputGeneration !== aiPreparationGeneration) return null;
    if (state.widgets.length >= MAX_VISIBLE_WIDGETS) throw Error(t("widgetLimitReached"));
    if (state.pendingWidget) acceptPendingWidget({ restoreMode:false });
    if (state.widgetEdit) acceptWidgetEdit();
    await enableSnapshotWidgetPlugins([{ pluginId:"general" }]);
    if (canvasDocumentsCurrent().id !== documentId) throw Error("The source canvas changed before the note could be created.");
    if (inputGeneration !== null && inputGeneration !== aiPreparationGeneration) return null;
    const placed = box && [box.x, box.y, box.w, box.h].every(Number.isFinite) ? box : noteCardPlacement(null),
      widget = widgetRecord({ ...noteCardWidgetFields(note), x:placed.x, y:placed.y, w:placed.w, h:placed.h });
    if (!widget) throw Error(noteCopy("The note card could not be created.", "无法创建笔记卡片。"));
    recordWidgetsBefore();
    state.widgets.push(widget);
    if (pluginEnabled(widget.pluginId)) mountWidget(widget);
    state.userRevision++;
    state.autoEligible = false;
    saveUserCanvasChange();
    // Consume only after the card is committed, before library I/O can fail or
    // yield to newer handwriting. This also updates the card's Undo snapshot.
    if (inputSnapshot) consumeDirtyInput(inputSnapshot);
    requestRender();
    noteCards.knownIds.add(widget.id);
    await noteLibraryUpsertWidget(widget);
    await noteLibraryPersist();
    return widget;
  }
  // Change a card's source in place (one undo step).
  function noteCardUpdate(widget, mutate) {
    const NOTE = noteCardRuntime(), note = noteCardSource(widget);
    if (!NOTE || !note || !state.widgets.includes(widget)) return null;
    const draft = structuredClone(note), next = mutate(draft) || draft;
    next.updated = Date.now();
    const copyText = NOTE.formatSource(next), html = noteCardWidgetDocument(widget, next);
    if (copyText === widget.copyText && html === widget.html) return widget;
    recordWidgetsBefore();
    widget.copyText = copyText;
    widget.html = html;
    widget.title = next.title.slice(0, 120);
    noteCardInvalidate(widget);
    state.userRevision++;
    state.autoEligible = false;
    saveUserCanvasChange();
    requestRender();
    noteLibraryUpsertWidget(widget);
    if (noteCards.panel) noteLibraryRender();
    return widget;
  }

  // ---------- Categories ----------
  function noteCategories() {
    const NOTE = noteCardRuntime();
    if (!NOTE) return [];
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(NOTE_CATEGORY_STORAGE_KEY) || "[]"); } catch {}
    const list = NOTE.CATEGORIES.map(item => ({ ...item, label:state.language === "zh" ? item.zh : item.en }));
    for (const item of Array.isArray(custom) ? custom.slice(0, 24) : []) {
      const category = NOTE.normalizeCategory(item, { categories:[] });
      if (category && !list.some(existing => existing.id === category.id)) list.push({ ...category, en:category.label, zh:category.label, style:item.style === "note" ? "note" : "card", custom:true });
    }
    return list;
  }
  function noteCategoryLabel(category) { return category?.label || noteCardRuntime()?.categoryLabel(category, state.language) || ""; }
  function addNoteCategory(label, color, style = "card") {
    const NOTE = noteCardRuntime(), category = NOTE?.normalizeCategory({ id:label, label, color }, { categories:[] });
    if (!category) return null;
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(NOTE_CATEGORY_STORAGE_KEY) || "[]"); } catch {}
    if (!Array.isArray(custom)) custom = [];
    if (!noteCategories().some(item => item.id === category.id)) custom.push({ ...category, style });
    try { localStorage.setItem(NOTE_CATEGORY_STORAGE_KEY, JSON.stringify(custom.slice(0, 24))); } catch {}
    return category;
  }
  function removeNoteCategory(id) {
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(NOTE_CATEGORY_STORAGE_KEY) || "[]"); } catch {}
    try { localStorage.setItem(NOTE_CATEGORY_STORAGE_KEY, JSON.stringify((Array.isArray(custom) ? custom : []).filter(item => item?.id !== id))); } catch {}
  }
