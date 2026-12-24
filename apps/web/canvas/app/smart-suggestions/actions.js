// Doing what was suggested.
  function trackAssist() {
    cancelAnimationFrame(smartSuggest.frame);
    const step = () => {
      const bar = smartSuggest.bar;
      if (!bar) return;
      const now = performance.now();
      if (["result", "followup"].includes(bar.mode)) {
        const result = smartSuggestResultCluster();
        if (result && result.key !== bar.cluster?.key) { assistRefresh("result-changed"); scheduleSmartSuggest(); return; }
        if (!result && bar.mode === "followup") { hideAssist("result-changed"); scheduleAssist(); return; }
      }
      if (["suggest", "followup"].includes(bar.mode)) {
        if (!smartSuggestActive()) { hideAssist("inactive"); return; }
        // A suggestion can supersede an in-flight Canvas request. Drafts still
        // need their explicit Keep/Retry interaction.
        const blocked = Boolean(state.viewMode || state.pending || state.pendingWidget);
        if (bar.blocked !== blocked) {
          bar.blocked = blocked;
          for (const control of bar.element.querySelectorAll("button:not(.assist-close), input")) control.disabled = blocked;
        }
      }
      if (bar.mode === "suggest") {
        if (bar.target?.selection && !assistSelectionTargetValid(bar.target)) { hideAssist("selection-changed"); return; }
        if (bar.target?.strokes?.some(stroke => !state.history.includes(stroke.historyEntry))) { hideAssist("ink-changed"); return; }
      } else if (bar.mode === "working") {
        const busy = state.activeAI || aiPreparation || state.selection?.aiRequest || (typeof assistAgent!=="undefined" && (assistAgent.routeController || assistAgent.preparing));
        if (state.pending || state.pendingWidget) {
          const box = assistUnion(bar.target?.box, assistPendingBox());
          renderAssist({ mode:"result", box, target:bar.target, action:bar.action });
          return;
        }
        if (busy) bar.idleSince = 0;
        else if (!bar.idleSince) bar.idleSince = now;
        else if (now - bar.idleSince > 450) {
          if (/error|fail|timeout|rejected|novisible|cancel/i.test(String(state.statusKey || ""))) { hideAssist("failed"); if (bar.target?.selection) assistRefresh("selection-failed"); }
          else if (bar.target?.selection) { hideAssist("selection-finished"); assistRefresh("selection-finished"); }
          else if (bar.target?.resultBox) renderAssist({ mode:"followup", box:bar.target.box, target:bar.target, action:bar.action });
          else hideAssist("no-result");
          return;
        }
      } else if (bar.mode === "result") {
        if (!state.pending && !state.pendingWidget && !state.activeAI && !aiPreparation) {
          if (state.statusKey === "draftRejected") { hideAssist("rejected"); assistRefresh("after-reject"); }
          else if (bar.target?.selection) hideAssist("selection-finished");
          else if (bar.target?.resultBox) renderAssist({ mode:"followup", box:bar.target.box, target:bar.target, action:bar.action });
          else hideAssist("no-result");
          return;
        }
      } else if (bar.mode === "tool" && (!smartSuggest.shapeTool || state.mode !== "pen")) {
        stopAssistShapeTool();
        return;
      }
      positionAssist();
      smartSuggest.frame = requestAnimationFrame(step);
    };
    smartSuggest.frame = requestAnimationFrame(step);
  }

  // ---------- Executors ----------
  function assistEraseDeletionMask(mask) {
    const { width, height, region } = mask, image = offscreen(width, height), context = image.getContext("2d"), pixels = context.createImageData(width, height);
    for (let index = 0; index < mask.data.length; index++) if (mask.data[index]) pixels.data[index * 4 + 3] = 255;
    context.putImageData(pixels, 0, 0);
    eraseWithMask(image, region.x, region.y, region.w, region.h);
    forTiles(region.x, region.y, region.w, region.h, (_canvas, tx, ty) => {
      const k = key(tx, ty), current = state.dirtyInkTiles.get(k);
      const clear = canvas => {
        if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
        const target = canvas.getContext("2d");
        target.save();
        target.globalCompositeOperation = "destination-out";
        target.drawImage(image, (region.x - tx * TILE) * DIRTY_MASK_SCALE, (region.y - ty * TILE) * DIRTY_MASK_SCALE, region.w * DIRTY_MASK_SCALE, region.h * DIRTY_MASK_SCALE);
        target.restore();
      };
      if (current) { clear(current); state.dirtyInkBounds.delete(k); }
      for (const snapshot of dirtyInputSnapshots) {
        const later = snapshot.laterInk.get(k);
        if (later) clear(later);
      }
    }, false);
  }
  function executeAssistInkDeletion(deletion, widget = null) {
    const marks = deletion.marks || [], candidates = [deletion, ...marks.map(record => record.deletionGesture).filter(Boolean)],
      ids = new Set(candidates.flatMap(candidate => candidate.strokeIds || [])), masks = [...new Set(candidates.flatMap(candidate => [candidate.mask, ...candidate.masks || []].filter(Boolean)))],
      crossed = smartSuggest.strokes.filter(record => ids.has(record.id));
    if (!marks.length || crossed.length !== ids.size || [...marks, ...crossed].some(record => !state.history.includes(record.historyEntry))) { hideAssist("ink-changed"); return false; }
    if (!crossed.length && !masks.length && !widget) return false;
    if (widget && (widget.pending || !state.widgets.includes(widget))) return false;
    if (masks.some(mask => !Number.isInteger(mask.width) || !Number.isInteger(mask.height) || mask.width <= 0 || mask.height <= 0
      || mask.width * mask.height > 32768 || mask.data?.length !== mask.width * mask.height
      || !mask.region || ![mask.region.x, mask.region.y, mask.region.w, mask.region.h].every(Number.isFinite) || mask.region.w <= 0 || mask.region.h <= 0)) return false;
    // Confirmed Delete always takes the full connected stroke component,
    // including indirect connections outside the cancellation mark's bounds.
    const connected = window.PENECHO_PEN_INTEL.connectedStrokes([...crossed, ...marks], smartSuggest.strokes.filter(record => state.history.includes(record.historyEntry))),
      erased = [...new Set([...crossed, ...marks, ...connected])];
    clearTimeout(state.timer); state.timer = 0;
    cancelPenRasterDeletion();
    clearPenGesture("local-delete");
    dismissPenGestureOffer("accepted", false);
    cancelSmartSuggest("local-delete");
    save();
    for (const mask of masks) assistEraseDeletionMask(mask);
    for (const record of erased) {
      const size = record.size + 3 / Math.max(0.03, state.scale);
      for (let index = 1; index < record.points.length; index++) stroke(record.points[index - 1], record.points[index], true, size, true);
      if (record.points.length === 1) dot(record.points[0], true, size, true);
    }
    const erasedIds = new Set(erased.map(record => record.id));
    smartSuggest.strokes = smartSuggest.strokes.filter(record => !erasedIds.has(record.id));
    smartSuggest.jev = null; smartSuggest.lastKey = ""; smartSuggest.analysisKey = ""; smartSuggest.analysis = null;
    if (!smartSuggest.strokes.length) { smartSuggest.writingMs = 0; smartSuggest.localReadyAt = 0; smartSuggest.inkReadyAt = 0; }
    recomputeDirtyBounds();
    filterErasedDirtyHotspots();
    // Widget removal records its source and the erased marks in this same step.
    if (widget) deleteWidget(widget);
    else { state.userRevision++; saveUserCanvasChange(); }
    requestCommittedInkRender();
    requestRender();
    smartSuggestRecent("accepted delete");
    if (!widget) setStatus(suggestionCopy("Deleted crossed-out strokes.", "已删除划掉的笔迹。"));
    scheduleAssist();
    return true;
  }
  function executeAssistDeletion(target) {
    if (target.strokes?.some(record => !state.history.includes(record.historyEntry))) { hideAssist("ink-changed"); return false; }
    const deletion = target.deletion || assistDeletionDetails(target);
    if (!deletion) return false;
    const marks = deletion.marks || [], markBox = deletion.markBox || target.newBox || target.box,
      candidates = [deletion, ...marks.map(record => record.deletionGesture).filter(Boolean)];
    if (candidates.some(candidate => candidate.strokeIds?.length || candidate.mask || candidate.masks?.length)) return executeAssistInkDeletion(deletion);
    // A confirmed object cancellation removes the Widget itself locally.
    // Never send its source to an AI or guess at content inside the Widget.
    const widgets = (state.widgets || []).filter(widget => intersection(widgetBox(widget), markBox));
    if (widgets.length > 1) { setStatus(suggestionCopy("Cross out one widget at a time.", "请一次划掉一个 Widget。")); return false; }
    if (!widgets.length) { setStatus(suggestionCopy("No crossed-out strokes were identified.", "未识别到被划掉的笔迹。")); return false; }
    return executeAssistInkDeletion(deletion, widgets[0]);
  }
  function assistSelectionTargetValid(target) {
    return Boolean(target?.selection && state.selection === target.selection && state.selection.phase === "active"
      && !state.selectionGesture && target.selectionKey === `selection:${smartSuggest.selectionVersion}`);
  }
  async function assistSaveSidebarTask(target, instruction, actionId) {
    if (smartSuggest.savingSidebarTask) return false;
    const documentId = canvasDocumentsCurrent().id, epoch = canvasDocuments.epoch;
    const current = () => projectLinesCanAsk() && canvasDocuments.epoch === epoch && canvasDocumentsCurrent().id === documentId;
    const assertCurrent = () => {
      if (!current()) throw Error(suggestionCopy("The Canvas changed. Choose the suggestion again.", "画布已改变，请重新选择建议。"));
    };
    const assertTarget = () => {
      assertCurrent();
      if (!assistAgentTargetCurrent(target, documentId)) throw Error(suggestionCopy("The suggestion target changed.", "建议的目标已改变。"));
    };
    const owner = {}, context = assistAgentTaskContext(target), box = context.box;
    smartSuggest.savingSidebarTask = true;
    assistRequestStarted(owner, { hideSuggestions:true });
    let saved = false;
    try {
      assertTarget();
      setStatus(suggestionCopy("Saving task to sidebar…", "正在将任务保存到侧栏…"));
      const capture = async (region, name, quality) => {
        const args = target.selection ? { target:"selection" } : { target:"region", region };
        const { dataUrl } = await canvasAgentCapture({ ...args, quality, coordinates:"none" }, { assertCurrent:assertTarget });
        return { dataUrl, name };
      };
      const captures = [await capture(box, target.selection ? "selection" : "canvas-region", "basic")];
      if (context.detail) captures.push(await capture(context.detail, "widget-marks", "detail"));
      assertTarget();
      // Save the action's intent in words a sidebar agent can use with the Canvas attachment.
      const details = actionId === "vivid" ? PenEchoIllustrationStyle.policy(state.illustrationStyle, state.illustrationBackground) : ASSIST_AGENT_TASKS[actionId];
      const task = details ? `${instruction}\n${details}` : instruction;
      let scope = suggestionCopy("Use the pictured region of the Canvas.", "使用附图所示的画布区域。");
      if (target.selection) scope = suggestionCopy("Use only the masked selection in the attached image.", "仅使用附图中套索选中的内容。");
      if (target.widget) scope = target.variant
        ? suggestionCopy(`Place a separate result beside widget ${target.widget.id}.`, `在组件 ${target.widget.id} 旁创建独立结果。`)
        : suggestionCopy(`Target widget: ${target.widget.id}.`, `目标组件：${target.widget.id}。`);
      const text = `${task}\n\n${scope} ${suggestionCopy("Canvas coordinates", "画布坐标")}: x=${box.x}, y=${box.y}, w=${box.w}, h=${box.h}.`;
      await projectLinesSaveSuggestion(text, captures, { selection:target.selection, assertCurrent });
      saved = true;
      if (current()) setStatus(suggestionCopy("Task saved. Choose Run with… in the sidebar to start it.", "任务已保存。请在侧栏点击“运行方式…”开始。"));
      return true;
    } catch (error) {
      if (current()) setStatus(String(error?.message || error));
      return false;
    } finally {
      smartSuggest.savingSidebarTask = false;
      assistRequestFinished(owner, saved ? "completed" : "failed");
    }
  }
  async function executeAssistAction(item, target) {
    const id = item?.id, action = SMART_SUGGEST?.actionById(id);
    if (!target) return;
    if (target.selection && !assistSelectionTargetValid(target)) { hideAssist("selection-changed"); return; }
    if (target.accept) {
      const documentId = canvasDocumentsCurrent().id;
      const routing = target.routing;
      assistAcceptResult();
      // Let the accepted request consume its input before the next one starts.
      await target.previous?.requestPromise;
      if (canvasDocumentsCurrent().id !== documentId || !target.previous?.resultBox) return;
      target = assistFollowUpTarget(target.previous, target.box);
      target.routing = routing;
    }
    // An example canvas may run its own action, such as its known graph.
    if (action && typeof exampleCanvasesActionStarted === "function" && await exampleCanvasesActionStarted(id, target)) return;
    if (!action) return;
    if (typeof assistLearnInstantTap === "function") assistLearnInstantTap(id, target);
    if (id === "refine") { executeAssistWidgetRefinement(target.widgetRefine); return; }
    if (action.exec.type === "note") {
      if (typeof organizeSuggestAsNote !== "function") return;
      smartSuggest.cooldown[id] = 0;
      void organizeSuggestAsNote(target);
      return;
    }
    if (id === "answer" && !target.followUp) {
      invokeAIAction("auto", { fromSuggestBar:true });
      return;
    }
    clearTimeout(state.timer);
    state.timer = 0;
    cancelWidgetRefinement?.("smart-suggestion");
    supersedeActiveAI("smart-suggestion");
    if (typeof clearPenGesture === "function") clearPenGesture("smart-suggestion");
    const execution=SMART_SUGGEST.suggestionExecution(id,target.routing),
      sketchInk=id === "animate_sketch" ? assistSketchInk(target) : null;
    if ((!target.example && SMART_SUGGEST.executionRoute(id, execution) === "sidebar_task" || id === "animate_sketch" && !sketchInk) && projectLinesCanAsk()) {
      const label = SMART_SUGGEST.label(action, state.language, { illustrationStyle:state.illustrationStyle });
      if (await assistSaveSidebarTask(target, label, id)) smartSuggestRecent(`accepted ${id}`);
      return;
    }
    if (!["typeset", "ai", "animate"].includes(action.exec.type) && target.strokes?.length) smartSuggest.consumedStrokeId = Math.max(smartSuggest.consumedStrokeId, target.strokes.at(-1).id);
    smartSuggest.cooldown[id] = 0;
    smartSuggestRecent(`accepted ${id}`);
    debug("assist-accepted", { id, followUp:Boolean(target.followUp) });
    const label = SMART_SUGGEST.label(action, state.language, { illustrationStyle:state.illustrationStyle }), workingModel = { mode:"working", label, box:target.box, target, action:{ id } };
    if (target.selection) {
      if (!["typeset", "ai", "animate"].includes(action.exec.type)) return;
      const packed = buildSelectionImage(target.selection);
      if (!packed) return;
      renderAssist(workingModel);
      requestSelectionAI(action.exec.type === "typeset" ? "normalize" : action.exec.action, target.selection, packed, {
        fromSuggestBar:true,
        suggestion:action.exec.suggestion,
        ...(sketchInk ? { sketchInk } : {}),
        transformCommands:action.exec.interactivePlot ? commands => smartPlotCommandsToGraph(commands, target.box) : null,
      });
      return;
    }
    if (action.exec.type === "snap") {
      const analysis = smartSuggest.analysis, strokes = target.strokes || [];
      const groups = (analysis?.rough || []).map(fit => ({ ...fit, strokes:fit.strokeIndexes.map(index => strokes[index]).filter(Boolean) }));
      if (applySmartShapeSnap(groups)) {
        for (const group of groups) for (const record of group.strokes) record.exact = true;
        setStatusKey("smartShapesSnapped");
        renderAssist({ mode:"followup", box:target.box, action:{ id } });
      } else hideAssist("snap-empty");
      return;
    }
    if (action.exec.type === "typeset") {
      const pad = 16 / Math.max(0.03, state.scale), b = target.box,
        x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad), x1 = Math.min(SIZE, b.x + b.w + pad), y1 = Math.min(SIZE, b.y + b.h + pad);
      if (state.selection) cancelSelection(true);
      captureInkSelection([{ x:x0, y:y0 }, { x:x1, y:y0 }, { x:x1, y:y1 }, { x:x0, y:y1 }, { x:x0, y:y0 + 0.5 }]);
      if (state.selection?.phase === "active") {
        workingModel.target = { ...target, selection:state.selection, selectionKey:`selection:${smartSuggest.selectionVersion}`, box:{ ...state.selection.box } };
        updateSelectionToolbar();
        normalizeSelectionForAI({ fromSuggestBar:true });
        renderAssist(workingModel);
      } else hideAssist("typeset-empty");
      return;
    }
    renderAssist(workingModel);
    target.requestPromise = requestAI(action.exec.action, null, {
      fromSuggestBar:true,
      ...assistRequestOptions(target),
      attentionBox:{ ...(action.exec.focus === "new" && target.newBox ? target.newBox : target.box) },
      focusAttention:true,
      suggestion:action.exec.suggestion,
      ...(id === "finish_drawing" ? { sourceInk:assistFinishDrawingInk(target) } : {}),
      ...(sketchInk ? { sketchInk } : {}),
      transformCommands:action.exec.interactivePlot ? commands => smartPlotCommandsToGraph(commands, target.box) : null,
    });
  }
  // Kept for callers of the first version.
  function executeSmartSuggestion(id) {
    const cluster = smartSuggestCluster();
    if (cluster) executeAssistAction({ id }, { routing:assistView(cluster).routing, deletion:assistDeletionDetails(cluster), widgetRefine:assistWidgetRefineTarget(cluster), noteScope:assistNoteScope(cluster), box:cluster.box, newBox:cluster.newBox, strokes:cluster.strokes, selection:cluster.selection, selectionKey:cluster.selection ? cluster.key : null });
  }
  // A typed question about the ink goes to the model as typed input.
  async function assistAsk(text, target) {
    if (!target?.box) return;
    if(target.selection&&!assistSelectionTargetValid(target))return;
    clearTimeout(state.timer);
    state.timer = 0;
    cancelWidgetRefinement?.("assist-ask");
    supersedeActiveAI("assist-ask");
    if (typeof clearPenGesture === "function") clearPenGesture("assist-ask");
    if (projectLinesCanAsk()) {
      const documentId = canvasDocumentsCurrent().id, generation = ++assistAgent.generation;
      renderAssist({ mode:"working", label:t("assistRouting"), box:target.box, target, action:{ id:"ask" } });
      const execution = await assistClassifyRequest("ask", target, text);
      if (generation !== assistAgent.generation || !assistAgentTargetCurrent(target, documentId)) return;
      if (SMART_SUGGEST.executionRoute("ask", execution) === "sidebar_task") {
        await assistSaveSidebarTask(target, text);
        return;
      }
    }
    if (target.selection) {
      if (!assistSelectionTargetValid(target)) { hideAssist("selection-changed"); return; }
      const packed = buildSelectionImage(target.selection);
      if (!packed) return;
      renderAssist({ mode:"working", label:t("assistAsking"), box:target.box, target, action:{ id:"ask" } });
      requestSelectionAI("answer", target.selection, packed, { fromSuggestBar:true, suggestion:"ask", selectionQuestion:text.slice(0, 1800) });
      return;
    }
    const box = { ...target.box };
    smartSuggestRecent("asked");
    const requestTarget = { box, newBox:box, strokes:[] };
    renderAssist({ mode:"working", label:t("assistAsking"), box, target:requestTarget, action:{ id:"ask" } });
    requestTarget.requestPromise = requestAI("answer", null, { ...assistRequestOptions(requestTarget), fromSuggestBar:true, attentionBox:box, focusAttention:true, suggestion:"ask", question:text.slice(0, 1800) });
  }
  // Local graph widgets are inserted directly.
  async function insertAssistWidget(command, options = {}) {
    if (!command || typeof importCommunityWidgetArtifact !== "function") return null;
    const contentW = 900, contentH = Math.max(200, Math.round(900 * command.h / command.w));
    const result = await importCommunityWidgetArtifact({ format:"penecho-widget", formatVersion:1, widget:{
      pluginId:"general", widgetType:"html_widget", title:command.title, html:command.html, refreshSeconds:0, w:command.w, h:command.h, contentW, contentH,
      ...(command.copyText ? { copyText:command.copyText, copyLabel:command.copyLabel } : {}),
    } }, null, { assertCurrent:options.assertCurrent });
    const widget = state.widgets.find(item => item.id === result?.id);
    if (widget && options.place !== "default") {
      widget.x = command.x; widget.y = command.y;
      if (options.place === "exact") { widget.w = command.w; widget.h = command.h; }
      requestRender();
    }
    return widget || null;
  }
  // Instant graph: a live graph widget next to the ink, ready for typing.
  async function insertAssistGraph(target, options = {}) {
    let visible = null;
    try { visible = viewportRect(); } catch {}
    const box = target?.box || (visible ? { x:visible.x + visible.w * 0.3, y:visible.y + visible.h * 0.3, w:visible.w * 0.1, h:visible.h * 0.05 } : null),
      seed = options.surface ? { mode:"3d", expression:"z = a*sin(x)*cos(y)", parameters:{ a:1 } } : { mode:"2d", expression:"y = a*sin(x)", parameters:{ a:1 } },
      spec = SMART_SUGGEST.graphWidgetCommand(seed, { language:state.language, anchor:box, visible, canvasSize:SIZE });
    if (!spec) return;
    await insertAssistWidget(spec, { place:box ? "beside" : "default" });
    setStatusKey("assistGraphInserted");
  }
  // Plot → interactive graph widget with pan, zoom, trace and parameter sliders.
  function smartPlotCommandsToGraph(commands, anchor = null) {
    if (!Array.isArray(commands) || !SMART_SUGGEST) return commands;
    const plots = commands.filter(command => (command?.tool || command?.type || command?.name) === "plot_function");
    if (!plots.length) return commands;
    const merged = { ...plots[0], expressions:plots.map(command => command.expression).filter(Boolean).slice(0, 4), parameters:Object.assign({}, ...plots.map(command => command.parameters || {})) },
      widget = SMART_SUGGEST.graphWidgetCommand(merged, { language:state.language, anchor, visible:(() => { try { return viewportRect(); } catch { return null; } })(), canvasSize:SIZE });
    return widget ? [widget] : commands;
  }
  function liftStrokes(records) {
    if (!records.length) return;
    for (const record of records) {
      const erase = record.size + 3 / Math.max(0.03, state.scale);
      for (let index = 1; index < record.points.length; index++) stroke(record.points[index - 1], record.points[index], true, erase, false);
      if (record.points.length === 1) dot(record.points[0], true, erase, false);
    }
    state.userRevision++;
    saveUserCanvasChange();
    requestCommittedInkRender();
    requestRender();
  }
