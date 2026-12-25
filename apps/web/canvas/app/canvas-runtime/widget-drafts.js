// A Widget the AI made and the person has not kept yet.
  function acceptPendingWidget(options) {
    options ||= {};
    const restoreMode = options?.restoreMode !== false;
    const widget = state.pendingWidget;
    if (!widget) return;
    const replacement = state.pendingWidgetReplacement;
    const pendingBefore = options.recordDraftHistory === false ? null : capturePendingHistoryState();
    if ((widget.recognitionGeneration !== undefined && widget.recognitionGeneration !== state.recognitionGeneration) || aiWidgetEditChanged(replacement?.edit)) {
      rejectPendingWidget(AI_CANCELLED);
      setStatusKey(replacement ? "aiWidgetChanged" : "canvasChanged");
      return;
    }
    recordWidgetsBefore();
    state.pendingWidget = null;
    state.pendingWidgetReplacement = null;
    widget.pending = false;
    const resolve = widget.resolve;
    widget.resolve = null;
    if (replacement) {
      unmountWidget(widget);
      const index = state.widgets.indexOf(replacement.target);
      if (index < 0 || replacement.target.id !== widget.id || replacement.target.pluginId !== widget.pluginId) {
        replacement.target.hiddenForReplacement = false;
        mountWidget(replacement.target);
        resolve?.(AI_CANCELLED);
        state.widgetHistoryBefore = null;
        if (restoreMode) finishAIDraftHandMode();
        return;
      }
      state.widgets.splice(index, 1, widget);
      if (replacement.edit) replacement.edit.committed = true;
      mountWidget(widget);
    } else {
      state.widgets.push(widget);
      if (widget.shell) {
        widget.shell.classList.remove("pending");
        widget.shell.tabIndex = 0;
        widget.hostStateKey = null;
        sendWidgetHostState(widget, undefined, undefined, true);
      } else mountWidget(widget);
    }
    if (replacement) state.activeAI?.beforeWidgetReplacementSave?.();
    const historyEntry = save();
    if (!replacement) recordPendingHistory(historyEntry, pendingBefore, capturePendingHistoryState());
    // Commit input consumption synchronously with the Widget. A new stroke or
    // action can supersede the request before its async continuation resumes.
    consumeAIRequestInput(state.activeAI);
    state.activeAI?.onResultCommitted?.(widgetBox(widget));
    requestInteractionLayerRender();
    setStatusKey("merged");
    resolve?.(true);
    if (restoreMode) finishAIDraftHandMode();
    if (options.showHint) showHandStatusHint("widget-draft-confirmed", ["handWidgetConfirmedHint", "handAutoAIManual"]);
    if (!replacement && restoreMode) showCanvasHint(widgetInteractionPresentation() === "maximized" ? "canvasHintWidgetFullscreen" : "canvasHintWidgetInline");
  }
  function rejectPendingWidget(result = AI_REJECTED, options) {
    options ||= {};
    const restoreMode = options?.restoreMode !== false,
      updateStatus = options?.status !== false;
    const widget = state.pendingWidget;
    if (!widget) return;
    state.pendingWidget = null;
    const replacement = state.pendingWidgetReplacement;
    state.pendingWidgetReplacement = null;
    const resolve = widget.resolve;
    widget.resolve = null;
    unmountWidget(widget);
    if (replacement?.target && state.widgets.includes(replacement.target)) {
      replacement.target.hiddenForReplacement = false;
      mountWidget(replacement.target);
    }
    requestInteractionLayerRender();
    if (updateStatus) setStatusKey(result === AI_CANCELLED ? "canvasChanged" : "draftRejected");
    resolve?.(result);
    if (restoreMode) finishAIDraftHandMode();
  }
  function cancelWidgetRefinement(reason = "widget-refine-cancelled", options) {
    let cancelled = false;
    if (activeWidgetRefinement()) {
      supersedeActiveAI(reason);
      cancelled = true;
    }
    if (state.pendingWidgetReplacement) {
      rejectPendingWidget(AI_CANCELLED, options);
      cancelled = true;
    }
    clearWidgetRefineCandidate();
    return cancelled;
  }
  function startPendingWidget(command, revision) {
    if (state.pendingWidget || state.widgets.length >= MAX_VISIBLE_WIDGETS) return Promise.resolve(false);
    const widget = widgetRecord({ ...command, id:`widget-${state.nextWidgetId++}` });
    if (!widget || !pluginEnabled(widget.pluginId)) return Promise.resolve(false);
    widget.pending = true;
    widget.revision = revision;
    widget.recognitionGeneration = state.recognitionGeneration;
    state.pendingWidget = widget;
    releaseSelectionAITransformLock();
    // Widgets remain editable objects: insert them as one Undo step and expose
    // their normal tools immediately. Canvas ink/text still uses draft approval.
    acceptPendingWidget({ restoreMode:false, recordDraftHistory:false });
    if (!state.widgets.includes(widget)) return Promise.resolve(false);
    showWidgetHeader(widget, null);
    if (widget.widgetType === "html_widget") showCanvasHint([widgetInteractionPresentation() === "maximized" ? "canvasHintWidgetFullscreen" : "canvasHintWidgetInline", "canvasHintWidgetAdded"]);
    setStatusKey("aiDone");
    return Promise.resolve(true);
  }
  function widgetReplacementRecordInput(command, target) {
    return {
      ...command,
      id:target.id,
      x:target.x,
      y:target.y,
      w:target.w,
      h:target.h,
      contentW:target.contentW,
      contentH:target.contentH,
      communityOriginItemId:target.communityOriginItemId,
      communityRootItemId:target.communityRootItemId,
      communityOriginName:target.communityOriginName,
      communityOriginGeneration:target.communityOriginGeneration,
      favorite:false,
    };
  }
  function startPendingWidgetReplacement(command, target, revision, edit = aiWidgetEditSnapshot(target, revision)) {
    if (state.pendingWidget || state.pendingWidgetReplacement || !target || !state.widgets.includes(target) || target.hiddenForReplacement || target.pluginId !== command.pluginId) return Promise.resolve(false);
    const widget = widgetRecord(widgetReplacementRecordInput(command, target));
    if (!widget || !pluginEnabled(widget.pluginId) || aiWidgetEditChanged(edit)) return Promise.resolve(false);
    widget.pending = true;
    widget.revision = revision;
    widget.recognitionGeneration = state.recognitionGeneration;
    target.hiddenForReplacement = true;
    unmountWidget(target);
    state.pendingWidget = widget;
    state.pendingWidgetReplacement = { target, targetId:target.id, pluginId:target.pluginId, revision, edit };
    acceptPendingWidget({ restoreMode:false });
    return Promise.resolve(state.widgets.includes(widget));
  }
  function widgetBounds(region = null) {
    let bounds = null;
    for (const widget of capturableWidgets(region)) bounds = unionLocalBounds(bounds, region ? intersection(widgetBox(widget), region) : widgetBox(widget));
    return bounds;
  }
  function drawWidgetsToContext(context, region = null) {
    for (const widget of capturableWidgets(region)) {
      if (widget.snapshotImage) context.drawImage(widget.snapshotImage, widget.x, widget.y, widget.w, widget.h);
      // Never leave a silent white hole. Strict captures verify every Widget
      // before drawing, so this marker appears only in best-effort images.
      else drawWidgetSnapshotPlaceholder(context, widget);
    }
  }
  function drawWidgetSnapshotPlaceholder(context, widget) {
    if (!(widget.w > 0 && widget.h > 0)) return;
    context.save();
    context.fillStyle = "#e4e7ec";
    context.fillRect(widget.x, widget.y, widget.w, widget.h);
    context.strokeStyle = "#8f98a6";
    context.lineWidth = Math.max(1, Math.min(widget.w, widget.h) * 0.006);
    context.setLineDash?.([context.lineWidth * 4, context.lineWidth * 3]);
    context.strokeRect(widget.x, widget.y, widget.w, widget.h);
    const size = Math.max(10, Math.min(42, Math.min(widget.w, widget.h) * 0.08)),
      title = String(widget.title || "Widget").replace(/\s+/g, " ").trim().slice(0, 80) || "Widget";
    context.setLineDash?.([]);
    context.fillStyle = "#4a5361";
    context.font = `600 ${size}px system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(title, widget.x + widget.w / 2, widget.y + widget.h / 2, Math.max(1, widget.w * 0.9));
    context.restore();
  }
  // True when a Widget rectangle meets the lasso polygon itself, not only its
  // bounding box. Only those Widgets contribute pixels to a masked capture.
  function selectionPathIntersectsBox(path, box) {
    if (!box || !(box.w > 0 && box.h > 0)) return false;
    if (!Array.isArray(path) || path.length < 3) return true;
    const right = box.x + box.w, bottom = box.y + box.h,
      inside = point => point.x >= box.x && point.x <= right && point.y >= box.y && point.y <= bottom;
    if (path.some(inside)) return true;
    const corners = [{ x:box.x, y:box.y }, { x:right, y:box.y }, { x:right, y:bottom }, { x:box.x, y:bottom }];
    if (corners.some(point => SELECT.pointInPolygon(point, path))) return true;
    const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x),
      segmentsMeet = (a, b, c, d) => {
        const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
        return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0);
      };
    for (let index = 0; index < path.length; index++) {
      const a = path[index], b = path[(index + 1) % path.length];
      for (let edge = 0; edge < 4; edge++) if (segmentsMeet(a, b, corners[edge], corners[(edge + 1) % 4])) return true;
    }
    return false;
  }
  // The Widgets whose pixels a capture of this region (and optional lasso)
  // actually contains.
  function widgetsRequiredForCapture(region, path = null) {
    if (!region) return [];
    return capturableWidgets(region).filter(widget => !path || selectionPathIntersectsBox(path, intersection(widgetBox(widget), region)));
  }
  // Capture each Widget now, a bounded number at a time, under one total
  // deadline. All Widget hosts share a renderer, so unbounded parallel DOM
  // renders only make every capture slower. The result says exactly which
  // Widgets still lack a current image; callers decide whether that blocks.
  // Every Widget is captured as it looks now: many Widgets change visually
  // (animation, interaction, timers) without announcing a new content version.
  // reuseWithinMs only lets a burst of automatic classifications share an image
  // of the current content version that was taken moments ago.
  // reuseUntouched (an autosave) keeps the picture of a Widget nobody touched since; a high-resolution one keeps it only when it is
  // sharp enough at pictureScale, the scale the Canvas picture is drawn at.
  async function ensureWidgetSnapshots(widgets, { signal = null, timeoutMs = WIDGET_SNAPSHOT_TIMEOUT_MS, highResolution = false, reuseWithinMs = 0, currentFrame = false, reuseUntouched = false, pictureScale = NaN } = {}) {
    if (signal?.aborted) throw widgetSnapshotAbortError(signal);
    const list = [...new Set(widgets || [])], errors = new Map(), now = performance.now(),
      queue = list.filter(widget => !(reuseWithinMs > 0 && widgetSnapshotFresh(widget, highResolution) && now - (widget.snapshotTakenAt || -Infinity) <= reuseWithinMs)
        && !(reuseUntouched && !currentFrame && widgetSnapshotUntouched(widget, now) && (!highResolution || widgetSnapshotSharpEnough(widget, pictureScale)))),
      deadline = performance.now() + Math.max(250, Math.min(WIDGET_SNAPSHOT_TIMEOUT_MS, Number(timeoutMs) || WIDGET_SNAPSHOT_TIMEOUT_MS));
    let next = 0;
    const worker = async () => {
      while (next < queue.length && !signal?.aborted) {
        const widget = queue[next++], remaining = deadline - performance.now();
        if (remaining < 50) { errors.set(widget, widgetSnapshotDeadlineError(widget, "caller-deadline", 0)); continue; }
        try { await requestWidgetSnapshot(widget, remaining, true, signal, highResolution, false, currentFrame); }
        catch (error) {
          if (signal?.aborted) return;
          errors.set(widget, error);
          debug("widget-snapshot-unavailable", { widgetId:widget.id, code:error?.code || null, stage:error?.details?.stage || null, error:String(error?.message || error).slice(0, 200) });
        }
      }
    };
    await Promise.all(Array.from({ length:Math.min(WIDGET_SNAPSHOT_CONCURRENCY, queue.length) }, worker));
    if (signal?.aborted) throw widgetSnapshotAbortError(signal);
    // Ordinary exports retain their existing same-version fallback. A lasso
    // must not present an old cached image as the frame just captured.
    const missingWidgets = list.filter(widget => !widgetSnapshotFresh(widget) || currentFrame && errors.has(widget)),
      firstError = missingWidgets.map(widget => errors.get(widget)).find(Boolean) || null;
    return {
      total:list.length,
      captured:list.length - missingWidgets.length,
      missing:missingWidgets.length,
      missingWidgets,
      complete:missingWidgets.length === 0,
      error:firstError,
      failures:[...errors.values()],
      pending:missingWidgets.map(widget => widget.snapshotPromise).filter(Boolean),
    };
  }
  function widgetSnapshotsUnavailableError(result) {
    const first = result?.error, ids = (result?.missingWidgets || []).map(widget => widget.id),
      raw = String(first?.message || "").trim(),
      technical = /Failed to execute '|CanvasRenderingContext2D|DOMException|HTMLCanvasElement|^(?:TypeError|RangeError|ReferenceError|SyntaxError|SecurityError|InvalidStateError|IndexSizeError|QuotaExceededError)\b|Cannot read propert|is not a function|of null|of undefined/i.test(raw);
    return Object.assign(Error(raw && !technical && first.code !== "WIDGET_CAPTURE_TIMEOUT" ? raw : t("widgetExportFailed")), {
      code:first?.code || "WIDGET_CAPTURE_UNAVAILABLE",
      details:{ ...(first?.details || {}), widgetIds:ids, ...(technical ? { rawError:raw } : {}) },
    });
  }
  async function prepareVisibleWidgetSnapshots(region = null, bestEffort = true, signal = null, highResolution = false, timeoutMs = WIDGET_SNAPSHOT_TIMEOUT_MS, reuseUntouched = false) {
    const widgets = capturableWidgets(region),
      result = await ensureWidgetSnapshots(widgets, { signal, highResolution, reuseUntouched, timeoutMs:bestEffort ? Math.min(timeoutMs, WIDGET_HISTORY_SNAPSHOT_WAIT_MS) : timeoutMs });
    if (!bestEffort && !result.complete) throw widgetSnapshotsUnavailableError(result);
    if (result.missing) debug("widget-snapshot-degraded", { missing:result.missing, total:result.total });
    return result;
  }

  function animationBox(animation) {
    return { x: animation.x, y: animation.y, w: animation.w, h: animation.h };
  }
  function createAnimationPlayback(now = performance.now()) {
    return { playheadMs: 0, paused: false, startedAt: now };
  }
  function playbackPlayhead(scene, playback, now = performance.now()) {
    const base = Math.max(0, playback?.playheadMs || 0),
      elapsed = playback?.paused ? 0 : Math.max(0, now - (playback?.startedAt || now)),
      total = base + elapsed,
      duration = Math.max(1, scene.durationMs);
    return scene.loop ? total % duration : Math.min(duration, total);
  }
  function selectedAnimation() {
    return state.animations.find((animation) => animation.id === state.selectedAnimationId) || null;
  }
  function animationPlayhead(animation, now = performance.now()) {
    return playbackPlayhead(animation.scene, animation, now);
  }
  function pendingAnimationEntries(pending = state.pending) {
    if (!pending) return [];
    if (!pending.items) {
      if (!pending.animationScene) return [];
      pending.animationPlayback ||= createAnimationPlayback();
      return [{ kind: "pending", owner: pending, pending, itemIndex: null, scene: pending.animationScene, playback: pending.animationPlayback, box: draftBounds(pending) }];
    }
    return pending.items.flatMap((item, itemIndex) => {
      if (!item.animationScene) return [];
      item.animationPlayback ||= createAnimationPlayback();
      return [{ kind: "pending", owner: item, pending, itemIndex, scene: item.animationScene, playback: item.animationPlayback, box: pendingItemBounds(item) }];
    });
  }
  function pendingAnimationControlTarget() {
    const entries = pendingAnimationEntries();
    if (!entries.length) return null;
    if (!state.pending?.items) return entries[0];
    return entries.find((entry) => entry.itemIndex === state.pending.selectedIndex) || null;
  }
  function animationControlTarget() {
    const pending = pendingAnimationControlTarget();
    if (pending) return pending;
    const animation = selectedAnimation();
    return animation ? { kind: "confirmed", animation, scene: animation.scene, playback: animation, box: animationBox(animation) } : null;
  }
  function animationTargetPlayhead(target, now = performance.now()) {
    return target?.kind === "confirmed" ? animationPlayhead(target.animation, now) : playbackPlayhead(target.scene, target.playback, now);
  }
