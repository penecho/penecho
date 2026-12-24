// A note made from ink or a Widget.
  // ---------- Capturing a selection ----------
  function noteEncodeCanvas(source, { maxSide = 1720, budget = 360000, alpha = true } = {}) {
    if (!source?.width || !source?.height) return null;
    let scale = Math.min(1, maxSide / Math.max(source.width, source.height));
    for (let attempt = 0; attempt < 7; attempt++, scale *= 0.78) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const context = canvas.getContext("2d");
      if (!alpha) { context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height); }
      context.imageSmoothingQuality = "high";
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const [type, quality] of alpha ? [["image/png"], ["image/webp", 0.96]] : [["image/webp", 0.92], ["image/jpeg", 0.92]]) {
        const url = canvas.toDataURL(type, quality);
        if (url.startsWith(`data:${type}`) && url.length <= budget) return { src:url, w:canvas.width, h:canvas.height };
      }
    }
    return null;
  }
  function noteInsidePath(path, box) {
    return path?.length >= 3 && SELECT.pointInPolygon({ x:box.x + box.w / 2, y:box.y + box.h / 2 }, path);
  }
  // Ink inside the lasso as a transparent image, cropped to the strokes.
  function noteSelectionInk(selection, path) {
    const box = selection.regionOnly ? { ...selection.box } : selectionContentBounds(selection) || { ...selection.box };
    if (!box || box.w < 2 || box.h < 2) return null;
    const scale = Math.min(2, 4800 / Math.max(box.w, box.h)), canvas = offscreen(box.w * scale, box.h * scale, true), context = canvas.getContext("2d", { willReadFrequently:true });
    context.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale);
    if (selection.regionOnly) {
      context.save();
      traceSelectionPath(context, path);
      context.clip("evenodd");
      forTiles(box.x, box.y, box.w, box.h, (tile, tx, ty) => context.drawImage(tile, tx * TILE, ty * TILE), false);
      drawSharpOverlays(context, box);
      context.restore();
    } else {
      for (const fragment of selection.fragments || []) {
        const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
        context.drawImage(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
      }
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    const ink = inkBox(canvas);
    if (!ink || ink.w < 3 || ink.h < 3) return null;
    const pad = Math.ceil(Math.max(ink.w, ink.h) * 0.03) + Math.ceil(8 * scale), crop = offscreen(ink.w + pad * 2, ink.h + pad * 2);
    crop.getContext("2d").drawImage(canvas, ink.x, ink.y, ink.w, ink.h, pad, pad, ink.w, ink.h);
    const encoded = noteEncodeCanvas(crop, { maxSide:1760, budget:380000, alpha:true });
    return encoded ? { ...encoded, y:box.y + ink.y / scale, x:box.x + ink.x / scale, worldBox:{ x:box.x + ink.x / scale, y:box.y + ink.y / scale, w:ink.w / scale, h:ink.h / scale } } : null;
  }
  async function noteWidgetPart(widget) {
    const NOTE = noteCardRuntime(), box = widgetBox(widget);
    if (noteCardWidget(widget)) { const note = noteCardSource(widget); return note ? { kind:"note", note, x:box.x, y:box.y } : null; }
    if (widget.sourceFormat === "penecho-graph") {
      const data = SMART_SUGGEST?.graphDocumentData?.(widget.html)?.data;
      const expressions = (data?.expressions || []).filter(value => typeof value === "string" && value.trim()).slice(0, 4);
      if (expressions.length && data?.mode !== "3d") return { kind:"graph", expressions, parameters:data.parameters || undefined, x:box.x, y:box.y };
    }
    try {
      const image = await requestWidgetSnapshot(widget, 6000, true, null, true);
      if (!image) return null;
      const canvas = offscreen(image.width || image.naturalWidth || widget.contentW, image.height || image.naturalHeight || widget.contentH);
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const encoded = noteEncodeCanvas(canvas, { maxSide:1520, budget:240000, alpha:false });
      return encoded ? { kind:"widget", ...encoded, title:widget.title, x:box.x, y:box.y } : null;
    } catch { return NOTE ? { kind:"text", text:`**${widget.title}**`, x:box.x, y:box.y } : null; }
  }
  // A captured Note carries media inside its blocks. Fit all copied media as
  // one card, keeping the source cards untouched and retaining every picture.
  async function noteFitCapturedMedia(parts) {
    const NOTE = noteCardRuntime(), captured = structuredClone(parts), media = [];
    for (const item of [...captured.items, captured.ink].filter(Boolean)) {
      for (const block of item.kind === "note" ? item.note?.blocks || [] : [item]) {
        if (block.src?.startsWith("data:")) media.push(block);
      }
    }
    const total = media.reduce((sum, block) => sum + block.src.length, 0),
      overhead = JSON.stringify(captured).length - total,
      budget = Math.min(NOTE.MAX_MEDIA_CHARS - 4000, NOTE.MAX_SOURCE_CHARS - overhead - 8000);
    if (total <= budget) return captured;
    for (const block of media) {
      const share = Math.max(256, Math.floor(budget * block.src.length / total));
      if (block.src.length <= share) continue;
      try {
        const image = new Image();
        image.src = block.src;
        await image.decode();
        const canvas = offscreen(image.naturalWidth, image.naturalHeight);
        canvas.getContext("2d").drawImage(image, 0, 0);
        const encoded = noteEncodeCanvas(canvas, { budget:share, alpha:block.type === "ink" || block === captured.ink });
        if (encoded) Object.assign(block, encoded);
      } catch (error) { debug("note-capture-media-fit-failed", { error:String(error?.message || error).slice(0, 160) }); }
    }
    return captured;
  }
  // Everything the lasso holds, in reading order.
  async function noteCaptureSelection(selection) {
    const path = selectionPathFor(selection), items = [], lifted = !selection.regionOnly;
    const objects = lifted ? (selection.objects || []).map(object => ({ kind:object.kind, item:object.item }))
      : [...(state.textBoxes || []).filter(item => noteInsidePath(path, textBoxBox(item))).map(item => ({ kind:"textBoxes", item })),
        ...(state.images || []).filter(item => noteInsidePath(path, imageBox(item))).map(item => ({ kind:"images", item }))];
    for (const { kind, item } of objects) {
      if (kind === "textBoxes" && String(item.text || "").trim()) items.push({ kind:"text", text:String(item.text).slice(0, 6000), x:item.x, y:item.y });
      else if (kind === "images" && item.image) {
        if (item.plotExpression) { items.push({ kind:"graph", expression:`y = ${item.plotExpression}`, x:item.x, y:item.y }); continue; }
        const width = item.naturalW || item.w, height = item.naturalH || item.h, scale = Math.min(1, 3200 / Math.max(width, height));
        const canvas = offscreen(width * scale, height * scale);
        try { canvas.getContext("2d").drawImage(item.image, 0, 0, canvas.width, canvas.height); } catch { continue; }
        const encoded = noteEncodeCanvas(canvas, { maxSide:1520, budget:240000, alpha:false });
        if (encoded) items.push({ kind:"image", ...encoded, alt:item.sourceName || "", x:item.x, y:item.y });
      }
    }
    for (const widget of (state.widgets || []).filter(widget => !widget.pending && noteInsidePath(path, widgetBox(widget))).slice(0, 4)) {
      const part = await noteWidgetPart(widget);
      if (part) items.push(part);
    }
    const ink = noteSelectionInk(selection, path);
    return noteFitCapturedMedia({ items, ink, box:{ ...selection.box }, path });
  }

  // ---------- Organize as Note ----------
  function noteCategoryHint(parts) {
    const categories = noteCategories().map(item => `${item.id}=${item.label}`).join(", "),
      typed = parts.items.filter(item => item.kind === "text").map(item => item.text).join("\n").slice(0, 900);
    return `${noteCopy("Organize the selection as one PenEcho note card.", "将所选内容整理为一张 PenEcho 笔记卡片。")} Categories (id=label): ${categories}.${typed ? ` Typed text in the selection: ${typed}` : ""}`.slice(0, 1800);
  }
  // Keep the original handwriting, pictures and graphs from the request scope.
  function noteMergeModelNote(modelNote, parts) {
    const NOTE = noteCardRuntime(), note = structuredClone(modelNote), now = Date.now();
    let hasInk = false;
    note.blocks = note.blocks.map(block => {
      if (block.type !== "ink") return block;
      if (block.src) return block;
      if (!parts.ink || hasInk) return null;
      hasInk = true;
      return { ...block, src:parts.ink.src, w:parts.ink.w, h:parts.ink.h };
    }).filter(Boolean);
    const graphs = new Set(note.blocks.filter(block => block.type === "graph").flatMap(block => block.expressions.map(value => value.replace(/\s+/g, ""))));
    for (const item of parts.items) {
      if (note.blocks.length >= NOTE.MAX_BLOCKS - 1) break;
      if (item.kind === "image" || item.kind === "widget") note.blocks.push({ type:"image", src:item.src, w:item.w, h:item.h, ...(item.title || item.alt ? { alt:item.title || item.alt } : {}), ...(item.title ? { caption:item.title } : {}) });
      else if (item.kind === "graph") {
        const expressions = item.expressions || [item.expression];
        if (!expressions.some(value => graphs.has(String(value).replace(/\s+/g, "")))) note.blocks.push({ type:"graph", expressions, ...(item.parameters ? { parameters:item.parameters } : {}) });
      } else if (item.kind === "note") {
        for (const block of item.note.blocks) {
          if (note.blocks.length >= NOTE.MAX_BLOCKS - 1) break;
          if (block.src && !note.blocks.some(existing => existing.src === block.src)) note.blocks.push({ ...block });
        }
      }
    }
    if (parts.ink && !hasInk && note.blocks.length < NOTE.MAX_BLOCKS) note.blocks.push({ type:"ink", src:parts.ink.src, w:parts.ink.w, h:parts.ink.h });
    note.created = note.created || now;
    note.updated = now;
    note.source = { kind:"canvas-ai" };
    return NOTE.normalize(note, { categories:noteCategories(), language:state.language });
  }
  function noteTransformModelCommands(commands, parts, placement) {
    const NOTE = noteCardRuntime();
    for (const command of commands) {
      if (!command || command.tool !== "html_widget" || !NOTE.isNoteFormat(command.sourceFormat)) continue;
      try {
        const note = noteMergeModelNote(NOTE.parseSource(command.copyText, { categories:noteCategories(), language:state.language }), parts);
        return [{ tool:"html_widget", ...noteCardWidgetFields(note), x:placement.x, y:placement.y, w:placement.w, h:placement.h }];
      } catch (error) { debug("note-card-model-rejected", { error:String(error?.message || error).slice(0, 160) }); }
    }
    return [];
  }
  async function organizeSuggestAsNote(target) {
    if (!target || state.drawing || state.viewMode) return false;
    target = { ...target, fromSuggestBar:true };
    if (target.selection) return organizeSelectionAsNote(target);
    if (!noteCardRuntime() || state.selection || target.strokes?.some(stroke => !state.history.includes(stroke.historyEntry))) return false;
    supersedeActiveAI("organize-note");
    clearTimeout(state.timer);
    state.timer = 0;
    clearPenGesture("organize-note");
    dismissPenGestureOffer("organize-note");
    // A handwritten enclosure suggests Note; it does not create a lasso.
    // Capture source media for the complete pending input, matching requestAI.
    const box = { ...(state.dirty || target.box) },
      path = [{ x:box.x, y:box.y }, { x:box.x + box.w, y:box.y }, { x:box.x + box.w, y:box.y + box.h }, { x:box.x, y:box.y + box.h }],
      documentId = canvasDocumentsCurrent().id, generation = aiPreparationGeneration,
      inputSnapshot = captureDirtyInput(box);
    target = { ...target, box, canvasInput:true };
    renderAssist({ mode:"working", label:noteCopy("Organizing as note", "正在整理为笔记"), box, target, action:{ id:"note" } });
    let parts;
    try { parts = await noteCaptureSelection({ regionOnly:true, box, originalPath:path }); }
    catch (error) { releaseDirtyInput(inputSnapshot); hideAssist("note-failed"); setStatus(String(error?.message || error)); return false; }
    if (canvasDocumentsCurrent().id !== documentId || generation !== aiPreparationGeneration) { releaseDirtyInput(inputSnapshot); return false; }
    return organizeCapturedAsNote(target, parts, null, inputSnapshot);
  }
  async function organizeSelectionAsNote(target) {
    const NOTE = noteCardRuntime(), selection = target?.selection;
    if (!NOTE || !selection || selection !== state.selection || selection.phase !== "active") return false;
    const documentId = canvasDocumentsCurrent().id, generation = aiPreparationGeneration, inputSnapshot = captureSelectionDirtyInput(selection);
    renderAssist({ mode:"working", label:noteCopy("Organizing as note", "正在整理为笔记"), box:target.box, target, action:{ id:"note" } });
    let parts;
    try { parts = await noteCaptureSelection(selection); }
    catch (error) { releaseDirtyInput(inputSnapshot); hideAssist("note-failed"); setStatus(String(error?.message || error)); return false; }
    if (canvasDocumentsCurrent().id !== documentId || state.selection !== selection || generation !== aiPreparationGeneration) { releaseDirtyInput(inputSnapshot); return false; }
    return organizeCapturedAsNote(target, parts, () => buildSelectionImage(selection), inputSnapshot);
  }
  // Capture only this widget, even when other objects or new ink overlap it.
  // The temporary image scope never replaces or lifts the user's lasso.
  async function organizeWidgetAsNote(widget) {
    if (!noteCardRuntime() || !widget || widget.pending || noteCardWidget(widget)
      || !state.widgets.includes(widget) || state.drawing || state.viewMode) return false;
    const documentId = canvasDocumentsCurrent().id, revision = state.userRevision,
      box = { ...widgetBox(widget) }, target = { widget, box };
    renderAssist({ mode:"working", label:noteCopy("Organizing as note", "正在整理为笔记"), box, target, action:{ id:"note" } });
    let part;
    try { part = await noteWidgetPart(widget); }
    catch (error) { hideAssist("note-failed"); setStatus(String(error?.message || error)); return false; }
    if (canvasDocumentsCurrent().id !== documentId || state.userRevision !== revision || !state.widgets.includes(widget)) return false;
    const parts = { items:part ? [part] : [], ink:null, box };
    return organizeCapturedAsNote(target, parts, () => {
      if (!widget.snapshotImage) return null;
      const path = [{ x:box.x, y:box.y }, { x:box.x + box.w, y:box.y }, { x:box.x + box.w, y:box.y + box.h }, { x:box.x, y:box.y + box.h }];
      return buildSelectionImage({ phase:"active", regionOnly:false, box, originalBox:box, path, originalPath:path,
        fragments:[], objects:[{ kind:"images", box, item:{ ...box, image:widget.snapshotImage } }] });
    });
  }
  // All entry points share note creation, source media preservation and the
  // local fallback. Widget captures use an isolated request without dirty ink.
  function organizeCapturedAsNote(target, parts, packImage, inputSnapshot = null) {
    const NOTE = noteCardRuntime(), selection = target.selection || null,
      documentId = canvasDocumentsCurrent().id;
    if (!parts.ink && !parts.items.length) { if (inputSnapshot) releaseDirtyInput(inputSnapshot); hideAssist("note-empty"); setStatusKey("selectionEmpty"); return false; }
    const placement = noteCardPlacement(parts.box);
    // Local serialization is a fallback, never a prerequisite for sending AI.
    const finishLocal = (selected = selection, message = "", consumeInput = true) => {
      try {
        const local = NOTE.noteFromParts({ ...parts, language:state.language, categories:noteCategories() });
        return noteFinishLocal(local, placement, selected, message, inputSnapshot, documentId, consumeInput);
      } catch (error) {
        if (inputSnapshot) releaseDirtyInput(inputSnapshot);
        hideAssist("note-failed");
        setStatus(String(error?.message || error));
        return false;
      }
    };
    smartSuggestRecent("accepted note");
    if (!hasSelectedAiConnection() || window.PENECHO_CONFIG?.runtime === "viewer") return finishLocal();
    const packed = packImage?.();
    if (!target.canvasInput && !packed) return finishLocal();
    let produced = false;
    noteCards.awaiting = { documentId, since:Date.now(), before:new Set((state.widgets || []).map(widget => widget.id)), placement };
    const options = {
      fromSuggestBar:Boolean(target.fromSuggestBar),
      suggestion:"note",
      ...(inputSnapshot ? { inputSnapshot } : {}),
      ...(target.canvasInput ? { question:noteCategoryHint(parts) } : { selectionQuestion:noteCategoryHint(parts) }),
      transformCommands:commands => { const out = noteTransformModelCommands(commands, parts, placement); produced = out.length > 0; return out; },
      onSettled:outcome => {
        if (produced && outcome?.completed) { if (inputSnapshot) releaseDirtyInput(inputSnapshot); noteWatchAccepted(); return; }
        noteCards.awaiting = null;
        if (outcome?.superseded || canvasDocumentsCurrent().id !== documentId) { if (inputSnapshot) releaseDirtyInput(inputSnapshot); return; }
        // A request stopped before it started leaves no working bar behind.
        if (outcome?.started === false && smartSuggest.bar?.action?.id !== "note") { if (inputSnapshot) releaseDirtyInput(inputSnapshot); return; }
        // A local fallback is not a successful AI request. Preserve its dirty
        // input even when the fallback card itself is committed.
        void finishLocal(state.selection === selection ? selection : null, noteCopy("Made a quick note card from the captured content.", "已根据所选内容生成快速笔记卡片。"), false);
      },
    };
    if (selection) requestSelectionAI("answer", selection, packed, options);
    else {
      if (!target.canvasInput) supersedeActiveAI("widget-note");
      let settled = false;
      const request = requestAI("answer", target.canvasInput ? null : packed, { ...options,
        ...(target.canvasInput ? assistRequestOptions(target) : { isolatedSelection:true, thinkingBox:{ ...parts.box } }),
        onSettled:outcome => { settled = true; options.onSettled(outcome); },
      }), generation = aiPreparationGeneration;
      target.requestPromise = request.finally(() => {
        if (!settled) options.onSettled({ completed:false, superseded:generation !== aiPreparationGeneration, started:false });
      });
    }
    return true;
  }
  async function noteFinishLocal(note, placement, selection, message = "", inputSnapshot = null, documentId = canvasDocumentsCurrent().id, consumeInput = true) {
    try {
      if (canvasDocumentsCurrent().id !== documentId) return false;
      if (selection && state.selection === selection) cancelSelection(true);
      hideAssist("note-created");
      const widget = await noteCardInsert(note, placement, { inputSnapshot:consumeInput ? inputSnapshot : null, documentId, inputGeneration:aiPreparationGeneration });
      if (!widget) return false;
      setStatus(message || noteCopy("Note card created. Pick a category or bookmark it.", "已创建笔记卡片，可选择分类或收藏。"));
      showNoteChooser(widget, { fresh:true });
      return true;
    } catch (error) { setStatus(String(error?.message || error)); return false; }
    finally { if (inputSnapshot) releaseDirtyInput(inputSnapshot); }
  }
  // A Canvas AI card arrives as a draft; when it is kept, offer the chooser.
  function noteWatchAccepted() {
    const awaiting = noteCards.awaiting;
    if (!awaiting) return;
    clearInterval(noteCards.awaitTimer);
    noteCards.awaitTimer = setInterval(() => {
      const current = noteCards.awaiting;
      if (!current || Date.now() - current.since > 10 * 60000 || canvasDocumentsCurrent().id !== current.documentId) { clearInterval(noteCards.awaitTimer); noteCards.awaiting = null; return; }
      if (state.pendingWidget && noteCardWidget(state.pendingWidget)) return;
      const widget = (state.widgets || []).find(item => noteCardWidget(item) && !current.before.has(item.id));
      clearInterval(noteCards.awaitTimer);
      noteCards.awaiting = null;
      if (!widget) return;
      noteCards.knownIds.add(widget.id);
      noteLibraryUpsertWidget(widget);
      showNoteChooser(widget, { fresh:true });
    }, 400);
  }
  // A blank card for the Tools menu and for typing a note by hand.
  async function insertBlankNoteCard() {
    const NOTE = noteCardRuntime(), now = Date.now();
    const note = NOTE.normalize({ title:noteCopy("Untitled note", "未命名笔记"), style:"note", category:"idea", blocks:[{ type:"markdown", text:noteCopy("Write here, or ask PenEcho to refine this card.", "在这里书写，或让 PenEcho 完善这张卡片。") }], created:now, updated:now, source:{ kind:"manual" } }, { categories:noteCategories(), language:state.language });
    const widget = await noteCardInsert(note, noteCardPlacement(null));
    showNoteChooser(widget, { fresh:true });
    return widget;
  }

  // ---------- The chooser: category, bookmark and look ----------
  function closeNoteChooser() {
    const chooser = noteCards.chooser;
    if (!chooser) return;
    noteCards.chooser = null;
    cancelAnimationFrame(chooser.frame);
    clearTimeout(chooser.timer);
    chooser.element.remove();
  }
  function noteChip(label, icon, className, onClick, title = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    if (icon) { const glyph = document.createElement("span"); glyph.className = "note-chip-icon"; glyph.setAttribute("aria-hidden", "true"); glyph.textContent = icon; button.append(glyph); }
    if (label) { const text = document.createElement("span"); text.textContent = label; button.append(text); }
    if (title) { button.title = title; button.setAttribute("aria-label", title); }
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", event => { event.stopPropagation(); onClick(event); });
    return button;
  }
