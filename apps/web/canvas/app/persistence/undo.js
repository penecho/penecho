// Undo and redo.
  function pendingWidgetHistoryRecord(widget) {
    if (!widget) return null;
    return {
      id:widget.id,
      pluginId:widget.pluginId,
      x:widget.x,
      y:widget.y,
      w:widget.w,
      h:widget.h,
      contentW:widget.contentW,
      contentH:widget.contentH,
      title:widget.title,
      refreshSeconds:widget.refreshSeconds,
      widgetType:widget.widgetType,
      ...(widget.widgetType === "diagram_source" ? { source:widget.source } : { html:widget.html }),
      ...(widget.diagramKind ? { diagramKind:widget.diagramKind } : {}),
      ...(widget.sourceFormat ? { sourceFormat:widget.sourceFormat } : {}),
      ...(widget.frameworkVersion ? { frameworkVersion:widget.frameworkVersion } : {}),
      ...(widget.copyText ? { copyText:widget.copyText, copyLabel:widget.copyLabel } : {}),
      revision:widget.revision,
    };
  }
  function capturePendingHistoryState() {
    if (!state.pending && !state.pendingWidget) return null;
    return {
      pending:clonePendingHistoryDraft(state.pending),
      pendingWidget:pendingWidgetHistoryRecord(state.pendingWidget),
      returnMode:state.aiDraftReturnMode,
    };
  }
  function recordPendingHistory(entry, before, after = null) {
    if (!entry || !before) return;
    entry.pendingBefore = before;
    entry.pendingAfter = after;
    entry.aiDraftReturnMode = before.returnMode;
  }
  function clearPendingHistoryState() {
    const returnMode = state.aiDraftReturnMode;
    state.pending = null;
    state.pendingGesture = null;
    if (state.pendingWidget) rejectPendingWidget(AI_CANCELLED, { restoreMode:false, status:false });
    state.pendingWidgetReplacement = null;
    state.pendingHistoryRestored = false;
    state.aiDraftReturnMode = null;
    hideAnimationControls();
    updateBatchActions();
    return returnMode;
  }
  function restorePendingHistoryState(entry, side) {
    const returnMode = clearPendingHistoryState(),
      hasPendingTransition = !Array.isArray(entry) && Object.prototype.hasOwnProperty.call(entry || {}, "pendingBefore");
    if (!hasPendingTransition) {
      if (returnMode && state.mode === "select") setCanvasMode(returnMode, { preserveSelection:true, skipDraftFinalize:true });
      return;
    }
    const snapshot = side === "before" ? entry.pendingBefore : entry.pendingAfter;
    if (!snapshot) {
      const mode = entry.aiDraftReturnMode;
      if (mode && state.mode === "select") setCanvasMode(mode, { preserveSelection:true, skipDraftFinalize:true });
      return;
    }
    state.aiDraftReturnMode = snapshot.returnMode;
    if (snapshot.pending) {
      state.pending = clonePendingHistoryDraft(snapshot.pending);
      state.pending.revision = state.userRevision;
      state.pending.latestUserRevision = state.userRevision;
      // Undo/redo invalidates the old request, but its restored draft is now
      // current Canvas content. Confirmation must not reject that old generation.
      state.pending.recognitionGeneration = state.recognitionGeneration;
    }
    if (snapshot.pendingWidget) {
      const widget = widgetRecord(snapshot.pendingWidget);
      if (widget) {
        widget.pending = true;
        widget.revision = state.userRevision;
        widget.recognitionGeneration = state.recognitionGeneration;
        const numbered = /^widget-(\d+)$/.exec(widget.id);
        if (numbered) state.nextWidgetId = Math.max(state.nextWidgetId, Number(numbered[1]) + 1);
        state.pendingWidget = widget;
        mountWidget(widget);
      }
    }
    state.pendingHistoryRestored = Boolean(state.pending || state.pendingWidget);
    if (state.pendingHistoryRestored) {
      setCanvasMode("select", { preserveSelection:true, skipDraftFinalize:true });
      updateBatchActions();
      setStatusKey(state.pending?.items ? "batchDraftReady" : "draftReady");
    }
  }
  function updateHistoryButtons() {
    const pending = state.historyBefore.size || state.animationHistoryBefore || state.widgetHistoryBefore || state.imageHistoryBefore || state.textBoxHistoryBefore;
    for (const action of ["undo", "redo"]) {
      const button = document.querySelector(`[data-action="${action}"]`);
      if (button) button.disabled = action === "undo" ? !(state.history.length || pending) : !state.future.length;
    }
  }
  function hasPendingHistoryChanges() {
    return Boolean(state.historyBefore.size || state.animationHistoryBefore || state.widgetHistoryBefore || state.imageHistoryBefore || state.textBoxHistoryBefore);
  }
  // Input ownership belongs to the same transaction as Canvas content. Keep
  // mask-sized copies: cloneCanvas is for full raster tiles and changes size.
  function cloneDirtyHistoryMask(source) {
    const copy = offscreen(source.width, source.height);
    copy.getContext("2d").drawImage(source, 0, 0);
    return copy;
  }
  function invalidateDirtyHistoryMask(canvas) {
    dirtyHistoryMaskCopies.delete(canvas);
  }
  function captureDirtyHistoryMask(canvas) {
    // Share immutable copies of untouched tiles between history snapshots.
    // Writing, erasure and input consumption invalidate only the changed tile.
    if (!dirtyHistoryMaskCopies.has(canvas)) dirtyHistoryMaskCopies.set(canvas, cloneDirtyHistoryMask(canvas));
    return dirtyHistoryMaskCopies.get(canvas);
  }
  function dirtyHistoryEntryId(entry) {
    if (!entry) return null;
    if (!entry.dirtyHistoryId) entry.dirtyHistoryId = state.dirtyHistorySequence = (state.dirtyHistorySequence || 0) + 1;
    return entry.dirtyHistoryId;
  }
  function captureDirtyHistorySuggest() {
    if (typeof smartSuggest !== "object") return null;
    return {
      // IDs prevent snapshots from retaining an unbounded chain of evicted
      // history entries through each stroke's historyEntry reference.
      strokes:smartSuggest.strokes.map(({ historyEntry, ...record }) => ({ ...record, historyId:dirtyHistoryEntryId(historyEntry) })),
      consumedStrokeId:smartSuggest.consumedStrokeId, dismissedStrokeId:smartSuggest.dismissedStrokeId,
      dismissedObjectKey:smartSuggest.dismissedObjectKey, writingMs:smartSuggest.writingMs,
    };
  }
  function captureDirtyHistoryState() {
    return {
      dirty:state.dirty ? { ...state.dirty } : null,
      ink:new Map([...state.dirtyInkTiles || []].map(([k, canvas]) => [k, captureDirtyHistoryMask(canvas)])),
      inkBounds:new Map([...state.dirtyInkBounds || []].map(([k, box]) => [k, box ? { ...box } : box])),
      images:new Set(state.dirtyImageIds), texts:new Set(state.dirtyTextBoxIds),
      hotspots:(state.hotspotTrail || []).map(point => ({ ...point })),
      typed:state.latestTypedInput ? { ...state.latestTypedInput, box:{ ...state.latestTypedInput.box } } : null,
      lastUserBox:state.lastUserBox ? { ...state.lastUserBox } : null,
      autoEligible:Boolean(state.autoEligible),
      suggest:captureDirtyHistorySuggest(),
    };
  }
  function recordDirtyHistoryBefore() {
    if (state.dirtyHistoryBefore && hasPendingHistoryChanges()) return;
    // A response temporarily hides global attention before inserting its
    // result. Its first commit still owns the input from before that clearing.
    const run = state.activeAI;
    state.dirtyHistoryBefore = run?.inputCleared && !run.inputConsumed && run.dirtyHistoryBefore
      ? run.dirtyHistoryBefore : captureDirtyHistoryState();
  }
  function refreshDirtyHistoryAfter(entry = state.history.at(-1)) {
    if (!entry || state.history.at(-1) !== entry || !entry.dirtyBefore) return;
    entry.dirtyAfter = captureDirtyHistoryState();
  }
  function finishDirtyHistoryConsumption() {
    // Raster drafts consume before save; Widgets and Agent results consume
    // after save. Update the latter synchronously, before async continuations.
    if (!hasPendingHistoryChanges()) refreshDirtyHistoryAfter();
  }
  function restoreDirtyHistoryState(snapshot) {
    if (!snapshot) return;
    state.dirtyHistoryBefore = null;
    state.dirtyInkTiles = new Map([...snapshot.ink].map(([k, canvas]) => {
      const live = cloneDirtyHistoryMask(canvas);
      dirtyHistoryMaskCopies.set(live, canvas);
      return [k, live];
    }));
    state.dirtyInkBounds = new Map([...snapshot.inkBounds].map(([k, box]) => [k, box ? { ...box } : box]));
    state.dirtyImageIds = new Set(snapshot.images);
    state.dirtyTextBoxIds = new Set(snapshot.texts);
    state.hotspotTrail = snapshot.hotspots.map(point => ({ ...point }));
    state.latestTypedInput = snapshot.typed ? { ...snapshot.typed, box:{ ...snapshot.typed.box } } : null;
    state.lastUserBox = snapshot.lastUserBox ? { ...snapshot.lastUserBox } : null;
    state.dirty = snapshot.dirty ? { ...snapshot.dirty } : null;
    state.autoEligible = Boolean(state.dirty && snapshot.autoEligible);
    if (typeof smartSuggest === "object" && snapshot.suggest) {
      if (typeof smartSuggestSyncDocument === "function") smartSuggestSyncDocument();
      if (typeof cancelSmartSuggest === "function") cancelSmartSuggest("history-changed");
      const input = snapshot.suggest, entries = new Map(state.history.map(entry => [entry.dirtyHistoryId, entry]));
      smartSuggest.strokes = input.strokes.filter(record => entries.has(record.historyId)).map(({ historyId, ...record }) => ({ ...record, historyEntry:entries.get(historyId) }));
      Object.assign(smartSuggest, { consumedStrokeId:input.consumedStrokeId, dismissedStrokeId:input.dismissedStrokeId,
        dismissedObjectKey:input.dismissedObjectKey, writingMs:input.writingMs,
        evaluatedStrokeId:0, jev:null, analysis:null, analysisKey:"", lastKey:"", retryKey:"", retries:0 });
      const now = performance.now();
      smartSuggest.localReadyAt = now + ASSIST_LOCAL_DELAY_MS;
      smartSuggest.inkReadyAt = smartSuggest.localReadyAt + SMART_SUGGEST_RANK_DELAY_MS;
    }
  }
  function canvasHistoryChangedObjectIds(before,after) {
    const a=new Map((before||[]).map(item=>[item.id,item])),b=new Map((after||[]).map(item=>[item.id,item]));
    return [...new Set([...a.keys(),...b.keys()])].filter(id=>{
      const left=a.get(id),right=b.get(id);if(!left||!right)return true;
      return [...new Set([...Object.keys(left),...Object.keys(right)])].some(key=>
        ["image","blob"].includes(key)?left[key]!==right[key]:JSON.stringify(left[key])!==JSON.stringify(right[key]));
    });
  }
  function canvasHistoryMergeObjects(current,desired,ids) {
    const selected=new Set(ids),result=current.filter(item=>!selected.has(item.id));
    for(const [index,item] of (desired||[]).entries())if(selected.has(item.id))result.splice(Math.min(index,result.length),0,item);
    return result;
  }
  async function canvasHistoryRestoreObjects(entry,side) {
    const revision=state.userRevision;
    for(const kind of ["widgets","images","textBoxes"]){
      const ids=entry.objectScope[kind]||[];if(!ids.length)continue;
      const wanted=entry[kind+(side==="before"?"Before":"After")]||[],records=[];
      for(const item of wanted.filter(item=>ids.includes(item.id))){
        const record=kind==="widgets"?widgetRecord(item):kind==="images"?imageRecord(item):item.image?textBoxHistoryRecord(item):await renderedTextBoxRecord(item);
        if(state.userRevision!==revision)return;
        if(record)records.push(record);
      }
      // Preserve unrelated live iframe instances and open text drafts.
      for(const item of state[kind].filter(item=>ids.includes(item.id))){
        if(kind==="widgets")unmountWidget(item);
        clearHandToolbarTarget(kind==="textBoxes"?"text-box":kind.slice(0,-1),item.id);
      }
      if(kind==="textBoxes")for(const editor of [...state.textEditors.values()])if(ids.includes(editor.sourceTextBoxId))removeTextEditor(editor);
      state[kind]=canvasHistoryMergeObjects(state[kind],wanted.filter(item=>!ids.includes(item.id)||records.some(record=>record.id===item.id)).map(item=>records.find(record=>record.id===item.id)||item),ids);
      if(kind==="widgets")for(const record of records)if(pluginEnabled(record.pluginId))mountWidget(record);
      const singular=kind==="textBoxes"?"TextBox":kind==="widgets"?"Widget":"Image",editKey=kind==="widgets"?"widgetEdit":kind==="images"?"imageEdit":null;
      if(editKey&&ids.includes(state[editKey]?.id)){state[editKey]=null;state[editKey.replace("Edit","HistoryBefore")]=null;}
      if(ids.includes(state["selected"+singular+"Id"]))state["selected"+singular+"Id"]=null;
      // Never reuse an ID held by an unrelated draft or a future redo entry.
      for(const record of records){const number=Number(record.id.split("-").at(-1));if(Number.isSafeInteger(number))state["next"+singular+"Id"]=Math.max(state["next"+singular+"Id"],number+1);}
    }
    requestRender();
  }
  function save(options = null) {
    if (!hasPendingHistoryChanges()) return null;
    // A native Widget interaction keeps its original before-state and updates
    // its live after-state. Only the current entry may be extended: another
    // action or Undo/Redo must never mutate an older or detached entry.
    const coalesced = options?.coalesceWidgetsInto;
    if (coalesced && state.history.at(-1) === coalesced && !state.future.length && state.widgetHistoryBefore
      && !state.historyBefore.size && !state.animationHistoryBefore && !state.imageHistoryBefore && !state.textBoxHistoryBefore) {
      const previousWidgets = coalesced.widgetsAfter;
      coalesced.widgetsAfter = serializedWidgets();
      if (typeof liveCanvasCaptureWidgets === "function") liveCanvasCaptureWidgets(previousWidgets, coalesced.widgetsAfter);
      state.widgetHistoryBefore = null;
      state.dirtyHistoryBefore = null;
      if (typeof refreshDirtyHistoryAfter === "function") refreshDirtyHistoryAfter(coalesced);
      updateHistoryButtons();
      window.PenEchoStudioNavigator?.updateDocument?.();
      if (typeof canvasDocumentsScheduleDraft === "function") canvasDocumentsScheduleDraft();
      return coalesced;
    }
    const changes = [];
    const animationsBefore = state.animationHistoryBefore,
      animationsAfter = animationsBefore ? serializedAnimations() : null,
      widgetsBefore = state.widgetHistoryBefore,
      widgetsAfter = widgetsBefore ? serializedWidgets() : null,
      imagesBefore = state.imageHistoryBefore,
      imagesAfter = imagesBefore ? imageHistoryState() : null,
      textBoxesBefore = state.textBoxHistoryBefore,
      textBoxesAfter = textBoxesBefore ? textBoxHistoryState() : null;
    for (const [k, before] of state.historyBefore) {
      let current = tiles.get(k);
      if (current && state.inkBounds.get(k) === undefined) {
        const [tx, ty] = k.split(",").map(Number),
          ink = inkBox(current, Math.min(TILE, SIZE - tx * TILE), Math.min(TILE, SIZE - ty * TILE));
        if (ink) state.inkBounds.set(k, ink);
        else {
          tiles.delete(k);
          state.inkBounds.delete(k);
          if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
          current = null;
        }
      }
      changes.push({ k, before, after: cloneCanvas(current) });
    }
    state.historyBefore.clear();
    const entry = { tiles: changes, animationsBefore, animationsAfter, widgetsBefore, widgetsAfter, imagesBefore, imagesAfter, textBoxesBefore, textBoxesAfter };
    if (typeof captureDirtyHistoryState === "function") {
      dirtyHistoryEntryId(entry);
      entry.dirtyBefore = state.dirtyHistoryBefore || captureDirtyHistoryState();
      entry.dirtyAfter = captureDirtyHistoryState();
      state.dirtyHistoryBefore = null;
    }
    if(state.agentMutationHistory){
      entry.objectScope={};
      for(const kind of ["widgets","images","textBoxes"])entry.objectScope[kind]=canvasHistoryChangedObjectIds(entry[kind+"Before"],entry[kind+"After"]);
      state.agentMutationHistory.entries.push(entry);
    }
    state.history.push(entry);
    state.animationHistoryBefore = null;
    state.widgetHistoryBefore = null;
    state.imageHistoryBefore = null;
    state.textBoxHistoryBefore = null;
    if (state.history.length > MAX_HISTORY) state.history.shift();
    state.future = [];
    if (typeof liveCanvasCapture === "function") liveCanvasCapture(entry);
    updateHistoryButtons();
    window.PenEchoStudioNavigator?.updateDocument?.();
    if (typeof canvasDocumentsScheduleDraft === "function") canvasDocumentsScheduleDraft();
    return entry;
  }
  function saveUserCanvasChange(options = null) {
    if (typeof noteLibraryUpsertWidget === "function") for (const widget of state.widgets || []) {
      if (noteCardWidget(widget)) void noteLibraryUpsertWidget(widget).catch(error => debug("note-backup-pending", {error:String(error.message).slice(0,160)}));
    }
    return save(options);
  }
  function applyHistory(entry, side, fallbackDirty = null) {
    const live = typeof liveCanvasApplyHistory === "function" ? liveCanvasApplyHistory(entry, side) : null;
    const changes = live ? [] : Array.isArray(entry) ? entry : entry?.tiles || [];
    for (const change of changes) {
      const value = change[side];
      if (value) tiles.set(change.k, cloneCanvas(value));
      else tiles.delete(change.k);
      state.inkBounds.delete(change.k);
      if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(change.k);
    }
    const animationState = !Array.isArray(entry) ? entry?.[side === "before" ? "animationsBefore" : "animationsAfter"] : null;
    if (animationState) restoreAnimations(animationState);
    const wholeLists = !Array.isArray(entry) && !entry?.objectScope && !live;
    let objectsRestored = live ? live.objects : entry?.objectScope ? canvasHistoryRestoreObjects(entry,side) : null;
    const widgetState = wholeLists ? entry?.[side === "before" ? "widgetsBefore" : "widgetsAfter"] : null;
    if (widgetState) restoreWidgets(widgetState);
    const imageState = wholeLists ? entry?.[side === "before" ? "imagesBefore" : "imagesAfter"] : null;
    if (imageState) restoreImages(imageState);
    const textBoxState = wholeLists ? entry?.[side === "before" ? "textBoxesBefore" : "textBoxesAfter"] : null;
    if (textBoxState) objectsRestored = restoreTextBoxes(textBoxState);
    restorePendingHistoryState(entry, side);
    const dirty = entry?.[side === "before" ? "dirtyBefore" : "dirtyAfter"] || fallbackDirty;
    if (typeof restoreDirtyHistoryState === "function") {
      restoreDirtyHistoryState(dirty);
      // Text rasterization can finish asynchronously. Reconcile object IDs
      // only after restoration, and never touch a newer edit or history action.
      const generation = state.recognitionGeneration, revision = state.userRevision;
      const reconcile = () => {
        if (generation !== state.recognitionGeneration || revision !== state.userRevision) return;
        if (typeof recomputeDirtyBounds === "function") recomputeDirtyBounds();
        if (typeof scheduleAssist === "function") scheduleAssist();
        if (state.dirty && state.autoEligible && typeof schedule === "function") schedule();
        requestRender();
      };
      if (objectsRestored) void objectsRestored.then(reconcile);
      else reconcile();
    }
    clearSharpOverlays();
    requestAnimationLayerRender();
    render();
    window.PenEchoStudioNavigator?.updateDocument?.();
  }
  function undo() {
    save();
    const change = state.history.pop();
    if (!change) return;
    const dirty = !change.dirtyBefore && typeof captureDirtyHistoryState === "function" ? captureDirtyHistoryState() : null;
    invalidateRecognition();
    state.future.push(change);
    applyHistory(change, "before", dirty);
  }
  function redo() {
    const change = state.future.pop();
    if (!change) return;
    const dirty = !change.dirtyAfter && typeof captureDirtyHistoryState === "function" ? captureDirtyHistoryState() : null;
    invalidateRecognition();
    state.history.push(change);
    applyHistory(change, "after", dirty);
  }
  function sameBox(a, b) {
    return a && b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01;
  }
  function selectionHasChanges(selection) {
    return Boolean(selection?.color) || !sameBox(selection?.box, selection?.originalBox);
  }
  function invalidateSelectionInkTracking(selection) {
    if (!selection.fragments.length || typeof smartSuggest !== "object") return;
    // Raster cuts can split strokes. Discard their old vector hints so later
    // local gestures use the current pixels rather than stale source positions.
    smartSuggest.strokes = smartSuggest.strokes.filter(record => !intersection(record.box, selection.originalBox));
    smartSuggest.jev = null;
    smartSuggest.analysis = null;
    smartSuggest.analysisKey = "";
    smartSuggest.lastKey = "";
    if (!smartSuggest.strokes.length) {
      smartSuggest.writingMs = 0;
      smartSuggest.localReadyAt = 0;
      smartSuggest.inkReadyAt = 0;
    }
  }
  function recolorSelectionImage(image, color) {
    const recolored = offscreen(image.width, image.height),
      context = recolored.getContext("2d");
    context.drawImage(image, 0, 0);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, recolored.width, recolored.height);
    return recolored;
  }
  function traceSelectionPath(context, points, offsetX = 0, offsetY = 0, close = true) {
    if (!points.length) return;
    context.beginPath();
    context.moveTo(points[0].x - offsetX, points[0].y - offsetY);
    for (let index = 1; index < points.length; index++) context.lineTo(points[index].x - offsetX, points[index].y - offsetY);
    if (close) context.closePath();
  }
  function selectionPathFor(selection, box = selection.box) {
    const source = selection.originalPath || selection.points || [];
    return selection.originalBox && box ? SELECT.mapPath(source, selection.originalBox, box) : source.map((point) => ({ ...point }));
  }
  function selectionContentBounds(selection) {
    let bounds = null;
    for (const fragment of selection.fragments || []) {
      const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
      bounds = SELECT.unionBox(bounds, target);
    }
    for (const object of selection.objects || []) bounds = SELECT.unionBox(bounds, SELECT.mapFragment(object.box, selection.originalBox, selection.box));
    return bounds || (selection.box ? { ...selection.box } : null);
  }
  function movableSelectionObjects(points) {
    const objects = [];
    // Keep editable content as objects. Widgets are context only and never move with a lasso.
    for (const kind of ["images", "textBoxes", "animations"]) {
      for (const item of state[kind] || []) {
        const box = { x:item.x, y:item.y, w:item.w, h:item.h };
        if (!SELECT.pointInPolygon({ x:box.x + box.w / 2, y:box.y + box.h / 2 }, points)) continue;
        objects.push({ kind, item, box, ...(kind === "textBoxes" ? { maxWidth:item.maxWidth, fontSize:item.fontSize } : {}) });
      }
    }
    return objects;
  }
  function updateSelectionObjects(selection) {
    for (const object of selection.objects || []) {
      Object.assign(object.item, SELECT.mapFragment(object.box, selection.originalBox, selection.box));
      if (object.kind === "textBoxes") {
        object.item.maxWidth = object.maxWidth * selection.box.w / selection.originalBox.w;
        object.item.fontSize = object.fontSize * selection.box.h / selection.originalBox.h;
      }
    }
    if (selection.objects?.some(object => object.kind === "animations")) requestAnimationLayerRender();
  }
  function drawSelectionAxisHandles(context, box, size) {
    context.moveTo(box.x + box.w, box.y + box.h / 2 - size * 0.48);
    context.lineTo(box.x + box.w, box.y + box.h / 2 + size * 0.48);
    context.moveTo(box.x + box.w / 2 - size * 0.48, box.y + box.h);
    context.lineTo(box.x + box.w / 2 + size * 0.48, box.y + box.h);
  }
  function drawSelectionContent(selection, context = ctx) {
    if (selection?.phase !== "active") return;
    for (const fragment of selection.fragments) {
      const target = SELECT.mapFragment(fragment, selection.originalBox, selection.box);
      context.drawImage(fragment.renderImage || fragment.image, target.x, target.y, target.w, target.h);
    }
  }
