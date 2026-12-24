// Asking for suggestions.
  async function runSmartSuggest() {
    smartSuggestSyncDocument();
    if (!smartSuggest.available && !smartSuggestBlocked({ recoverAvailability:true })) {
      const cluster = smartSuggestCluster(), sequence = smartSuggest.sequence;
      if (!cluster || cluster.key === smartSuggest.lastKey || cluster.box.w * state.scale < 14 && cluster.box.h * state.scale < 14) return;
      // A due Suggest is fresh demand. Recheck failed availability, then rank
      // this input in the same attempt if the service has recovered.
      await refreshSmartSuggestAvailability({ reason:"input" });
      if (sequence !== smartSuggest.sequence || smartSuggestCluster()?.key !== cluster.key) return;
    }
    if (smartSuggestBlocked()) {
      if (state.activeAI || state.pending) smartSuggest.deferred = true;
      const blockedCluster = smartSuggest.failures && smartSuggestCluster();
      if (blockedCluster && smartSuggestRemote() && document.visibilityState!=="hidden" && blockedCluster.key !== smartSuggest.lastKey) scheduleSmartSuggest(2000);
      return;
    }
    const cluster = smartSuggestCluster();
    if (!cluster || cluster.key === smartSuggest.lastKey) return;
    smartSuggest.deferred = false;
    // One current request at a time; pen-down releases its slot immediately.
    if (smartSuggest.controller) { smartSuggest.rerun = true; return; }
    if (!cluster.selection && !cluster.result && !smartSuggestReopenedInk(cluster) && performance.now() < smartSuggest.inkReadyAt) {
      scheduleSmartSuggest(0);
      return;
    }
    if (cluster.key !== smartSuggest.retryKey) { smartSuggest.retryKey = cluster.key; smartSuggest.retries = 0; }
    const tiny = cluster.box.w * state.scale < 14 && cluster.box.h * state.scale < 14;
    if (tiny) return;
    smartSuggest.lastKey = cluster.key;
    const analysis = assistAnalyze(cluster),
      documentId = canvasDocumentsCurrent().id,
      sequence = ++smartSuggest.sequence,
      controller = new AbortController(),
      ink = !cluster.selection && !cluster.result,
      request = { key:cluster.key, sequence, controller, ink, tier:ink ? smartSuggestWritingTier() : null, epoch:smartSuggest.inkEpoch, documentId, strokes:cluster.strokes, objects:cluster.objects, objectKey:cluster.objectKey, interrupted:false };
    smartSuggest.controller = controller;
    smartSuggest.request = request;
    smartSuggest.status = { key:cluster.key, state:"pending" };
    assistRefreshRank();
    const started = performance.now();
    // The model deadline starts when the request is sent. Widget preparation
    // has its own deadline, and cancellation aborts either phase immediately.
    let timeout = 0, timedOut = false;
    try {
      const region = cluster.selection ? cluster.selection.regionOnly ? cluster.selection.box : null : smartSuggestCropRegion(cluster);
      if (!cluster.selection && !region) return;
      const stale = () => sequence !== smartSuggest.sequence || controller.signal.aborted || canvasDocumentsCurrent().id !== documentId || cluster.result && smartSuggestResultCluster()?.key !== cluster.key
        || cluster.selection && (state.selection !== cluster.selection || smartSuggestCluster()?.key !== cluster.key);
      if (stale()) return;
      // Every Widget inside the image must contribute current pixels. An image
      // with a missing Widget would misrepresent the selection to the model.
      const required = smartSuggestRequiredWidgets(cluster, region);
      if (required.length) {
        const prepared = await ensureWidgetSnapshots(required, { signal:controller.signal, timeoutMs:WIDGET_CLASSIFY_SNAPSHOT_TIMEOUT_MS, reuseWithinMs:cluster.selection ? 0 : WIDGET_CLASSIFY_SNAPSHOT_REUSE_MS, currentFrame:Boolean(cluster.selection) });
        if (stale()) return;
        if (!prepared.complete || smartSuggestRequiredWidgets(cluster, region).some(widget => !widgetSnapshotFresh(widget))) {
          smartSuggestSnapshotUnavailable(cluster, sequence, prepared);
          return;
        }
      }
      const image = smartSuggestCrop(cluster, region);
      if (!image) return;
      // Preserve the pen-up deadline and the request's current input scope.
      if (ink && (state.drawing || !smartSuggestReopenedInk(cluster) && performance.now() < smartSuggest.inkReadyAt || smartSuggestCluster()?.key !== cluster.key)) {
        smartSuggest.lastKey = "";
        smartSuggest.rerun = true;
        return;
      }
      const widgetRefine = !cluster.selection && !cluster.result ? assistWidgetRefineContext(assistWidgetRefineTarget(cluster), region) : null,
        noteScope = assistNoteScope(cluster);
      timeout = setTimeout(() => { timedOut = true; controller.abort(); }, SMART_SUGGEST_TIMEOUT_MS);
      const response = await fetch(suggestionApiPath(), {
        method:"POST",
        credentials:"same-origin",
        signal:controller.signal,
        headers:authenticatedApiHeaders({ "Content-Type":"application/json", Accept:"application/json", "X-PenEcho-Suggest":"1" }),
        body:JSON.stringify({ version:1, mode:cluster.result?"result":cluster.selection?"selection":"ink", image,
          context:cluster.result ? { ...(SMART_SUGGEST.actionById(cluster.previousAction) || cluster.previousAction === "ask" ? { previousAction:cluster.previousAction } : {}) } : {shapesFit:analysis.rough.length>0, ...(noteScope ? { noteScope:noteScope.kind } : {}), ...(widgetRefine ? { widgetRefine } : {}), ...(!cluster.selection && assistDeletionDetails(cluster) ? { deletionMark:true } : {})} }),
      });
      const data = await response.json().catch(() => null);
      const current = sequence === smartSuggest.sequence && !controller.signal.aborted,
        candidateReply = ink && !current && request.interrupted && smartSuggestCandidateValid(request);
      if (!current && !candidateReply || cluster.result && smartSuggestResultCluster()?.key !== cluster.key || cluster.selection && (state.selection !== cluster.selection || smartSuggestCluster()?.key !== cluster.key)) return;
      if (ink && !smartSuggestCandidateValid(request)) return;
      updateSuggestionAccess(data);
      if (!response.ok || !data?.ok) {
        if (!current) return;
        smartSuggest.status = { key:cluster.key, state:suggestionAccessBlocked() ? "blocked" : "failed", reason:data?.reason || `http-${response.status}` };
        if(suggestionAccessBlocked()){assistRefresh("allowance");return;}
        smartSuggestFailure(data?.reason || data?.error || `http-${response.status}`);
        return;
      }
      const verdict = { key:cluster.key, result:cluster.result, selection:cluster.selection, strokeIds:new Set(cluster.strokes.map(stroke => stroke.id)), answers:data.answers, latencyMs:Math.round(performance.now() - started),
        tier:request.tier, sequence, epoch:request.epoch, documentId, strokes:cluster.strokes, objects:cluster.objects, objectKey:cluster.objectKey };
      if (current) {
        smartSuggest.failures = 0;
        smartSuggest.pausedUntil = 0;
        smartSuggest.status = { key:cluster.key, state:candidateReply ? "ready" : "ranked" };
        smartSuggest.lastResult = { latencyMs:Math.round(performance.now() - started), cached:data.cached === true, chargedCredits:Number(data.chargedCredits) || 0, at:Date.now() };
      }
      verdict.lastResult = current ? smartSuggest.lastResult : { latencyMs:verdict.latencyMs, cached:data.cached === true, chargedCredits:Number(data.chargedCredits) || 0, at:Date.now() };
      if (ink && current) {
        smartSuggest.evaluatedStrokeId = Math.max(smartSuggest.evaluatedStrokeId, cluster.strokes.at(-1)?.id || 0);
        smartSuggest.profile = SMART_SUGGEST.updateProfile(smartSuggest.profile, data.answers.kind);
        assistLearnInstantRanking(cluster, data.answers);
      }
      if (canvasDocumentsCurrent().id !== documentId) return;
      // Ranking only analyzes input. Dirty ownership remains with the existing
      // Canvas action lifecycle, including Stop, failure and successful commit.
      if (candidateReply) {
        // Retain late reply metadata without applying it to newer pending input.
        if (sequence > Math.max(smartSuggest.nextCandidate?.sequence || 0, smartSuggest.jev?.sequence || 0)) smartSuggest.nextCandidate = verdict;
        if (smartSuggestUseNextCandidate()) assistRefresh("penecho-llm-default");
      } else {
        smartSuggest.jev = verdict;
        if ((smartSuggest.nextCandidate?.sequence || 0) <= sequence) smartSuggest.nextCandidate = null;
        assistRefresh("penecho-llm");
      }
      debug("smart-suggest", { latencyMs:verdict.latencyMs, tier:request.tier, candidate:candidateReply, model:data.model, kind:data.answers.kind?.choice, action:data.answers.action?.choice, confidence:Number(data.answers.action?.confidence || 0).toFixed(2) });
      if (ink && current) {
        // The same classification labels the ink for Canvas search, and a
        // derivation line may get a (suggest-only) step check.
        if (typeof canvasIndexInk === "function") void canvasIndexInk(cluster, data.answers).catch(() => {});
        if (typeof stepCheckerConsider === "function") void stepCheckerConsider(cluster, data.answers, region).catch(() => {});
      }
    } catch (error) {
      if (sequence === smartSuggest.sequence && (!controller.signal.aborted || timedOut)) smartSuggestFailure(timedOut || error?.name === "AbortError" ? "timeout" : "network");
    } finally {
      clearTimeout(timeout);
      if (smartSuggest.controller === controller) smartSuggest.controller = null;
      if (smartSuggest.request === request) smartSuggest.request = null;
      if (sequence === smartSuggest.sequence && smartSuggest.status?.key === cluster.key && smartSuggest.status.state === "pending") smartSuggest.status = { key:cluster.key, state:"failed", reason:"cancelled" };
      if (sequence === smartSuggest.sequence && smartSuggest.rerun) { smartSuggest.rerun = false; scheduleSmartSuggest(0); }
      // The spark must never keep spinning for a request that has ended.
      else assistRefreshRank();
    }
  }
  // Updates only the ranking badge (the bar may be hovered or unchanged).
  function assistRefreshRank(cluster = null, view = null) {
    const bar = smartSuggest.bar;
    if (!bar || !["suggest", "result", "followup"].includes(bar.mode) || !bar.cluster) return;
    const rank = penechoLLMRankState(cluster || bar.cluster, view || bar.view);
    if (bar.element.dataset.rank === rank) return;
    bar.element.dataset.rank = rank;
    bar.element.querySelector(".assist-spark")?.replaceWith(assistSparkControl(rank));
    if (bar.info) syncAssistLlmInfo(bar);
  }
  // The Widgets whose pixels this classification image contains: for a lasso
  // the Widgets touching the polygon, otherwise the Widgets in the crop
  // (including the pending-ink bounds smartSuggestCrop adds).
  function smartSuggestRequiredWidgets(cluster, region, includeDirty = true) {
    if (cluster.selection) return cluster.selection.regionOnly ? widgetsRequiredForCapture(cluster.selection.box, selectionPathFor(cluster.selection)) : [];
    const box = includeDirty && !cluster.result ? unionLocalBounds(region, smartSuggestDirtyBox()) : region;
    return box ? capturableWidgets(box) : [];
  }
  // Keep the local suggestions, end the pending state, and retry once when a
  // capture that missed the deadline completes in the background.
  function smartSuggestSnapshotUnavailable(cluster, sequence, prepared) {
    smartSuggest.status = { key:cluster.key, state:"failed", reason:"snapshot-unavailable" };
    debug("smart-suggest-snapshot-unavailable", { missing:prepared?.missing || 0, widgetIds:(prepared?.missingWidgets || []).map(widget => widget.id), code:prepared?.error?.code || null });
    const pending = prepared?.pending || [];
    if (smartSuggest.retries >= 1 || !pending.length) return;
    smartSuggest.retries++;
    void Promise.allSettled(pending).then(() => {
      if (sequence !== smartSuggest.sequence || smartSuggest.controller || smartSuggest.lastKey !== cluster.key || smartSuggestCluster()?.key !== cluster.key) return;
      smartSuggest.lastKey = "";
      scheduleSmartSuggest(0);
    });
  }
  function smartSuggestFailure(reason) {
    smartSuggest.failures++;
    const delay = reason === "rate_limited" || reason === "http-429" ? 30000 : Math.min(10000, 2000 * 2 ** Math.min(3, smartSuggest.failures - 1));
    smartSuggest.pausedUntil = performance.now() + delay;
    if (smartSuggest.status) smartSuggest.status = { ...smartSuggest.status, state:"failed", reason };
    // Retry unchanged input once. Keep lastKey after the second failure so
    // status recovery and automatic scheduling cannot restart the same input.
    if (smartSuggest.retries < 1 && !/^(invalid|invalid_action_space|forbidden|http-40[013])$/.test(reason)) {
      smartSuggest.retries++;
      smartSuggest.lastKey = "";
      scheduleSmartSuggest(delay);
    }
    debug("smart-suggest-silent-failure", { reason, failures:smartSuggest.failures });
  }

  // Keep the manual shortcut in a ranked first/second slot, or default third.
  // Result/Next suggestions keep their own classification-based actions.
  function assistAnswerView(view) {
    // Preserve a ranked Answer (PenEchoLLM or the calibrated instant order) in
    // first or second place; otherwise keep the shortcut in third/last place.
    const answerIndex = view.items.findIndex(item => item.id === "answer"),
      rankedAnswer = answerIndex >= 0 && answerIndex < 2;
    const ranked = [...view.items, ...view.more].filter(item => item.id !== "answer"),
      items = ranked.filter(item => item.mainEligible !== false).slice(0, 2);
    items.splice(rankedAnswer ? answerIndex : items.length, 0, rankedAnswer ? view.items[answerIndex] : { id:"answer", source:"local" });
    return { ...view, items, more:ranked.filter(item => !items.includes(item)), confident:view.confident && items[0].id === view.items[0]?.id };
  }
  // What the bar should offer for the current cluster.
  function assistView(cluster) {
    if (cluster.result) {
      // No guessed next actions while waiting; Ask and Keep remain available.
      return SMART_SUGGEST.rankResultActions(smartSuggest.jev?.key === cluster.key ? smartSuggest.jev.answers : null, { previousAction:cluster.previousAction });
    }
    if (cluster.selection && !smartSuggest.enabled) return assistAnswerView({ items:[{ id:"typeset", source:"local" }], more:[], confident:false, source:"local" });
    const analysis = assistAnalyze(cluster),
      local = SMART_SUGGEST.localPredict(assistLocalFeatures(cluster, analysis)),
      ids = new Set(cluster.strokes.map(stroke => stroke.id)),
      jev = smartSuggest.jev && !smartSuggest.jev.result && (cluster.selection ? smartSuggest.jev.key === cluster.key : !smartSuggest.jev.selection && (smartSuggest.jev.objectKey || "") === (cluster.objectKey || "") && [...smartSuggest.jev.strokeIds].every(id => ids.has(id))) ? smartSuggest.jev : null;
    const routing=jev && (cluster.selection || jev.strokeIds.size===ids.size) ? jev.answers : null;
    const deletion = assistDeletionDetails(cluster), widgetRefine = assistWidgetRefineTarget(cluster);
    const view = {...assistAnswerView(SMART_SUGGEST.rankActions({ local, answers:jev?.answers, cooldown:smartSuggest.cooldown, now:performance.now(), exclude:[...(analysis.rough.length && !deletion && !widgetRefine ? [] : ["snap_shapes"]), ...(widgetRefine ? [] : ["refine"])] })),routing,deletion,widgetRefine};
    view.noteScope = assistNoteScope(cluster);
    // Example canvases lead with, and highlight, the action they teach.
    return typeof exampleCanvasesAssistView === "function" ? exampleCanvasesAssistView(view, cluster) : view;
  }
  function assistSuggestBlocked() {
    const selected = smartSuggest.selection && smartSuggest.selection === state.selection && state.selection.phase === "active";
    // Keep the current bar while requests pause automatic suggestion refreshes.
    return !smartSuggestActive() || state.drawing || state.selectionGesture || state.selection && !selected
      || !selected && (!smartSuggestInputModeAllowed() || smartSuggestObjectEditing()) || state.viewMode || document.visibilityState === "hidden" || smartSuggest.shapeTool
      || assistRequestsActive()
      || (!selected && typeof penDeleteOfferVisible === "function" && penDeleteOfferVisible());
  }
  function assistRequestsActive() {
    const documentId = canvasDocumentsCurrent().id;
    return [...smartSuggest.requests.values()].some(request => request.documentId === documentId && request.blocksSuggestions !== false);
  }
  function assistRequestsHideBar() {
    const documentId = canvasDocumentsCurrent().id;
    return [...smartSuggest.requests.values()].some(request => request.documentId === documentId && request.hideSuggestions);
  }
  function assistRequestModel(bar) {
    return bar && ["suggest", "followup"].includes(bar.mode)
      ? { mode:bar.mode, box:bar.box, cluster:bar.cluster, view:bar.view, target:bar.target, action:bar.action } : null;
  }
  function assistRequestStarted(owner, { blocksSuggestions = true, hideSuggestions = false } = {}) {
    const previous = smartSuggest.requests.get(owner);
    if (previous?.documentId === canvasDocumentsCurrent().id) return;
    for (const snapshot of previous?.inputSnapshots || []) releaseDirtyInput(snapshot);
    const bar = smartSuggest.bar;
    smartSuggest.requests.set(owner, {
      documentId:canvasDocumentsCurrent().id,
      recognitionGeneration:state.recognitionGeneration,
      blocksSuggestions,
      hideSuggestions,
      strokeId:smartSuggest.strokes.at(-1)?.id || 0,
      selection:state.selection,
      restore:assistRequestModel(bar) || bar?.requestRestoreModel || null,
    });
    if (bar) positionAssist();
  }
  function assistRequestInputCaptured(owner, snapshot) {
    const request = smartSuggest.requests.get(owner);
    if (!request || request.documentId !== canvasDocumentsCurrent().id) { releaseDirtyInput(snapshot); return; }
    (request.inputSnapshots ||= []).push(snapshot);
  }
  function assistRequestFinished(owner, outcome) {
    const request = smartSuggest.requests.get(owner);
    if (!request) return;
    smartSuggest.requests.delete(owner);
    for (const snapshot of request.inputSnapshots || []) releaseDirtyInput(snapshot);
    if (request.documentId !== canvasDocumentsCurrent().id) return;
    // Canvas AI and Suggest-to-Agent commit paths own their cleanup. Ordinary
    // Agent turns finish here, only after an actual Canvas write.
    if (outcome === "completed" && request.recognitionGeneration === state.recognitionGeneration
      && request.canvasWritten && !assistAgent.resultTarget) consumeAllDirtyInput();
    const bar = smartSuggest.bar;
    // Explicitly nonblocking observers leave the current presentation intact.
    if (request.blocksSuggestions === false) {
      if (bar) positionAssist();
      return;
    }
    if (outcome === "completed") {
      smartSuggest.dismissedStrokeId = Math.max(smartSuggest.dismissedStrokeId, request.strokeId);
      if (request.selection && state.selection === request.selection) smartSuggest.dismissedSelection = request.selection;
      if (bar?.mode === "suggest" || bar?.mode === "followup" && bar.target === request.restore?.target) hideAssist("request-completed");
      if (bar?.mode === "working" && !assistRequestsActive()) {
        if (!bar.target?.selection && bar.target?.resultBox) renderAssist({ mode:"followup", box:bar.target.box, target:bar.target, action:bar.action });
        else hideAssist("request-completed");
      }
      if (!assistRequestsActive() && ((smartSuggest.strokes.at(-1)?.id || 0) > request.strokeId || smartSuggestObjectInput().objects.length)) scheduleAssist();
    } else if (!assistRequestsActive() && outcome !== "superseded") {
      if (bar?.mode === "working") hideAssist("request-stopped");
      const restore = request.restore,
        selection = restore?.cluster?.selection || restore?.target?.selection,
        strokes = restore?.cluster?.strokes || [];
      if (restore && smartSuggestActive() && !state.drawing && !state.pending && !state.pendingWidget
        && (smartSuggest.strokes.at(-1)?.id || 0) <= request.strokeId
        && (!selection || selection === state.selection && smartSuggest.dismissedSelection !== selection)
        && strokes.every(stroke => state.history.includes(stroke.historyEntry) && !stroke.inputConsumed && stroke.id > Math.max(smartSuggest.consumedStrokeId, smartSuggest.dismissedStrokeId))) {
        renderAssist(restore);
      } else assistRefresh("request-stopped");
    }
    if (smartSuggest.bar) positionAssist();
  }
  function assistRefresh(reason = "") {
    const bar = smartSuggest.bar;
    if (!smartSuggestActive()) { hideAssist("inactive"); return; }
    if (assistRequestsActive() && bar?.mode !== "result") return;
    const result = smartSuggestResultCluster();
    if (result) {
      const view = assistView(result);
      if (bar.hovered && bar.cluster?.key === result.key && view.items.length) { if (bar.nextTarget) bar.nextTarget.routing = view.routing; bar.deferred = { cluster:result, view }; assistRefreshRank(result, view); return; }
      renderAssist({ mode:bar.mode, box:bar.box, target:bar.target, action:bar.action, cluster:result, view, reason });
      return;
    }
    if (bar && ["working", "result", "tool", "tools", "hold"].includes(bar.mode)) return;
    if (state.drawing) return;
    if (!smartSuggest.selection && !smartSuggestReopenedInk() && performance.now() < smartSuggest.localReadyAt) return;
    // A temporary pause in prediction does not dismiss already useful help.
    if (assistSuggestBlocked()) return;
    const cluster = smartSuggestCluster();
    if (!cluster) { if (bar?.mode === "suggest") hideAssist("no-ink"); return; }
    const view = assistView(cluster);
    if (cluster.selection && !view.items.length) view.items.push({ id:"typeset", source:"local" });
    if (!view.items.length) return;
    const rankingReply = reason === "penecho-llm" || reason === "penecho-llm-default",
      localTargetChanged = reason === "local" && bar?.cluster?.key !== cluster.key;
    if (bar?.hovered && !localTargetChanged && !(rankingReply && bar.mode === "suggest" && bar.cluster?.key === cluster.key && !bar.element.querySelector("input"))) {
      // Preserve button positions under the pointer, but use the verdict that
      // just arrived for this exact target when an existing button is clicked.
      if (bar.cluster?.key === cluster.key && bar.target) bar.target.routing = view.routing;
      bar.deferred = { cluster, view }; assistRefreshRank(cluster, view); return;
    }
    renderAssist({ mode:"suggest", cluster, view, box:cluster.box, reason });
  }
  // Compatibility for callers of the first version.
  function hideSmartSuggestions(reason = "") { hideAssist(reason); }
  function positionSmartSuggestions() { positionAssist(); }
  function trackSmartSuggestions() { trackAssist(); }

  // ---------- Assist bar ----------
  const SMART_SUGGEST_ICONS = Object.freeze({ refine:"✦", plot:"∿", typeset:"∑", solve:"=", check:"✓", next:"↓", hint:"?", practice:"✎", shape:"◯", diagram:"⇄", prototype:"▣", organize:"≡", answer:"↳", explain:"i", interactive:"✦", animate:"▶", finish:"✎", vivid:"✺", animate_sketch:"✧", note:"▤" });
  const ASSIST_TOOL_ICONS = Object.freeze({ rectangle:"▭", ellipse:"◯", line:"╱", arrow:"→", triangle:"△", axes:"⊥", graph:"∿", graph3d:"⛰" });
  function assistLabel(item) {
    if (item.label) return typeof item.label === "string" ? item.label : item.label[state.language === "zh" ? "zh" : "en"] || item.label.en;
    return SMART_SUGGEST.label(SMART_SUGGEST.actionById(item.id), state.language, { illustrationStyle:state.illustrationStyle });
  }
