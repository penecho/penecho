// Asking the AI on the Canvas.
// AI requests, validation, generated drafts, plotting, and draft interaction.
  let aiPreparationGeneration = 0,
    aiPreparation = null;
  const AI_STREAM_IDLE_GRACE_MS = 10_000;
  function aiTimeoutMultiplier(effort) {
    return ["xhigh", "max"].includes(String(effort || "").trim().toLowerCase()) ? 2 : 1;
  }
  function activeAiRequestTimeoutMs() {
    const effort = state.reasoningEffort === "config"
      ? (typeof activeModelDefaultEffort === "function" && activeModelDefaultEffort()) || configuredAiEffort
      : state.reasoningEffort;
    return state.aiRequestTimeoutMs * aiTimeoutMultiplier(effort);
  }
  function createActivityAwareAbortTimeout(controller, totalTimeoutMs, idleGraceMs = AI_STREAM_IDLE_GRACE_MS) {
    const deadline = Date.now() + totalTimeoutMs;
    let lastActivityAt = null, timer = 0, cleared = false;
    const schedule = delay => { timer = setTimeout(check, Math.max(1, Math.ceil(delay))); };
    const check = () => {
      if (cleared || controller.signal.aborted) return;
      const now = Date.now();
      if (now < deadline) return schedule(deadline - now);
      if (lastActivityAt !== null && now - lastActivityAt < idleGraceMs) return schedule(idleGraceMs - (now - lastActivityAt));
      controller.abort();
    };
    schedule(totalTimeoutMs);
    return {
      activity() { if (!cleared && !controller.signal.aborted) lastActivityAt = Date.now(); },
      clear() { cleared = true; clearTimeout(timer); timer = 0; },
    };
  }
  function activeWidgetRefinement() {
    return aiPreparation?.widgetEdit || state.activeAI?.widgetEdit
      || (assistAgent.resultTarget?.inputTarget?.refinement ? assistAgent.resultTarget.inputTarget.widget : null);
  }
  function finishAIPreparation(preparation) {
    if (aiPreparation !== preparation) return false;
    aiPreparation = null;
    if (!state.activeAI) {
      setBusy(false);
      state.summonAnchor = null;
    }
    if (typeof assistRequestFinished === "function") assistRequestFinished(preparation, "failed");
    return true;
  }
  // Canvas AI creates new objects or replaces one Widget source. Other virtual
  // files and geometry are independent writes; the canvas revision is not a lock.
  function aiWidgetSourceSignature(widget) {
    return JSON.stringify(canvasAgentWidgetSourceState(widgetEditContext(widget, "refine")));
  }
  function aiWidgetEditSnapshot(target, revision) {
    return target ? { target, targetId:target.id, pluginId:target.pluginId, revision, sourceSignature:aiWidgetSourceSignature(target) } : null;
  }
  function aiWidgetEditChanged(edit) {
    return Boolean(edit && !edit.committed && (!state.widgets.includes(edit.target)
      || edit.target.id !== edit.targetId || aiWidgetSourceSignature(edit.target) !== edit.sourceSignature));
  }
  function aiInputInvalid(run) {
    return run.recognitionGeneration !== state.recognitionGeneration;
  }
  function aiPreparationInvalid(preparation, generation, revision) {
    if (generation !== aiPreparationGeneration || preparation.superseded || aiPreparation !== preparation) return true;
    if (!aiInputInvalid(preparation) && !aiWidgetEditChanged(preparation.widgetEdit)) return false;
    preparation.superseded = true;
    preparation.controller.abort();
    finishAIPreparation(preparation);
    setStatusKey(aiWidgetEditChanged(preparation.widgetEdit) ? "aiWidgetChanged" : "deferred");
    return true;
  }
  function supersedeActiveAI(reason) {
    aiPreparationGeneration++;
    const preparation = aiPreparation;
    let cancelled = false;
    if (preparation && !preparation.superseded) {
      preparation.superseded = true;
      preparation.controller.abort();
      if (aiPreparation === preparation) aiPreparation = null;
      cancelled = true;
      debug("ai-deferred", { requestId:state.lastRequestId, reason, phase:"preparing" });
    }
    const active = state.activeAI;
    if (active && !active.superseded) {
      const wasCurrent = state.activeAI === active;
      active.superseded = true;
      active.controller.abort();
      if (wasCurrent) {
        state.activeAI = null;
        setBusy(false);
        setStatusKey(reason === "user-input-started" ? "aiCancelledForInput" : "aiCancelled");
      }
      if (!active.isolatedSelection && (reason === "user-stop" || !active.dirtyRestored) && !active.inputConsumed && !active.oneShotInput && active.recognitionGeneration === state.recognitionGeneration) {
        if (active.inputCleared) restoreDirty(active.dirtySnapshot);
        active.dirtyRestored = true;
        state.autoEligible = Boolean(state.dirty);
        if (reason === "user-stop") refreshWidgetRefineHoverCandidate();
      }
      debug("ai-deferred", { requestId: state.lastRequestId, reason });
    }
    if (cancelled && !state.activeAI) {
      setBusy(false);
      state.summonAnchor = null;
      setStatusKey(reason === "user-input-started" ? "aiCancelledForInput" : "aiCancelled");
      if (reason === "user-stop") refreshWidgetRefineHoverCandidate();
    }
    const outcome = reason === "user-stop" ? "stopped" : "superseded";
    if (typeof assistRequestFinished === "function") {
      if (preparation) assistRequestFinished(preparation, outcome);
      if (active) assistRequestFinished(active.assistRequestOwner, outcome);
    }
  }
  function stopActiveAIRequests() {
    const active = state.activeAI || aiPreparation;
    if (!active || active.superseded) return false;
    supersedeActiveAI("user-stop");
    return true;
  }
  function stopActiveAutomaticAI(reason = "automatic-ai-cancelled") {
    const preparation = aiPreparation,
      active = state.activeAI;
    if (preparation?.action !== "auto" && active?.action !== "auto") return false;
    supersedeActiveAI(reason);
    return true;
  }
  function consumeAIRequestInput(run) {
    if (!run || run.inputConsumed || run.superseded || run.recognitionGeneration !== state.recognitionGeneration) return;
    run.inputConsumed = true;
    run.dirtyRestored = true;
    state.lastUserBox = run.requestBox;
    consumeAllDirtyInput();
  }
  function hasUnsettledToolbox() {
    return Boolean(state.pending || state.pendingWidget || state.pendingGesture || state.widgetEdit || state.widgetGesture || state.imageEdit || state.imageGesture || state.imageImporting || state.selection || state.selectionGesture || state.textEditors.size);
  }
  const AI_PROGRESS_STATUS_KEYS = Object.freeze({
    received:"aiRequestReceived",
    "preparing-image":"aiPreparingImage",
    connecting:"aiConnecting",
    waiting:"aiWaitingResponse",
    receiving:"aiReceivingResponse",
    validating:"aiValidatingResponse",
    retrying:"aiRetrying",
    "image-fallback":"aiImageFallback",
    slow:"aiStillWaiting",
  });
  function aiProgressText(event) {
    const key=AI_PROGRESS_STATUS_KEYS[event?.phase];
    if(!key)return "";
    return t(key)
      .replace("{attempt}",String(Math.max(1,Number(event.attempt)||1)))
      .replace("{seconds}",String(Math.max(10,Number(event.timeoutSeconds)||10)));
  }
  function applyAiProgress(run,event) {
    if(!run||run.superseded||state.activeAI!==run)return;
    const previous=state.aiProgressEvent;
    if(event?.phase==="waiting"&&["retrying","image-fallback"].includes(previous?.phase)&&previous.attempt===event.attempt)return;
    const text=aiProgressText(event);
    if(!text)return;
    if(event.requestId)run.requestId=event.requestId;
    state.aiProgressEvent={phase:event.phase,attempt:event.attempt||null,requestId:event.requestId||null,timeoutSeconds:event.timeoutSeconds||null};
    setStatus(text,AI_PROGRESS_STATUS_KEYS[event.phase]);
  }
  async function readAiCommandResponse(response,onProgress,onActivity) {
    onActivity?.();
    const contentType=String(response.headers.get("content-type")||"").split(";",1)[0].trim().toLowerCase();
    if(contentType!=="application/x-ndjson")return{ok:response.ok,status:response.status,data:await response.json()};
    if(!response.body)throw new Error("PenEcho returned an empty progress stream.");
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer="",terminal=null;
    const consume=(line)=>{
      if(!line.trim())return;
      let event;
      try{event=JSON.parse(line)}catch{throw new Error("PenEcho returned an invalid progress event.")}
      if(event?.type==="progress")onProgress?.(event);
      else if(event?.type==="result"||event?.type==="error")terminal=event;
    };
    while(true){
      const{done,value}=await reader.read();
      if(value?.byteLength)onActivity?.();
      buffer+=decoder.decode(value||new Uint8Array(),{stream:!done});
      let newline;
      while((newline=buffer.indexOf("\n"))>=0){consume(buffer.slice(0,newline));buffer=buffer.slice(newline+1)}
      if(done)break;
    }
    if(buffer.trim())consume(buffer);
    if(!terminal)throw new Error("PenEcho progress stream ended before the model response arrived.");
    const status=Number.isInteger(terminal.status)?terminal.status:terminal.type==="result"?200:500;
    return{ok:terminal.type==="result"&&status>=200&&status<300,status,data:terminal.data||{}};
  }
  function aiCommandFailure(data,status) {
    const error=typeof data?.error==="string"?data.error:"";
    const code=typeof data?.errorCode==="string"?data.errorCode:typeof data?.code==="string"?data.code:error;
    const detail=typeof data?.message==="string"?data.message.trim():"";
    const fallback=error&&!/^[a-z][a-z0-9_]*$/i.test(error)?error:"";
    return Object.assign(Error(detail||fallback||`${t("aiRequestFailed")} (HTTP ${status})`),{code,status});
  }
  function launchAutomaticAI(reason) {
    if (canvasAgentSuppressesAutomaticAI()) return;
    if (state.mode === "hand" || !state.auto || !state.dirty || !state.autoEligible || state.drawing || state.widgetRefineConfirmation) return;
    if (aiPreparation || state.activeAI) return;
    if (currentWidgetRefineCandidate()) {
      if (state.statusKey !== "widgetRefinePending") setStatusKey("widgetRefinePending");
      return;
    }
    if (hasUnsettledToolbox()) {
      if (state.statusKey !== "autoToolboxPending") setStatusKey("autoToolboxPending");
      return;
    }
    // The user's Auto AI deadline takes priority over optional pen analysis.
    if (typeof clearPenGesture === "function") clearPenGesture("auto-ai");
    if (typeof dismissPenGestureOffer === "function") dismissPenGestureOffer("auto-ai", false);
    clearWidgetRefineCandidate();
    supersedeActiveAI(reason);
    requestAI("auto");
  }
  // A dot or a tiny tick is not something to answer: Auto AI waits for more ink (Run AI still sends it). A dot's box is
  // about the pen's width plus 4, so anything under twice the width plus 6 is no longer than the pen is wide.
  function autoInkTooSmall() {
    const box = state.dirty;
    if (!box || state.latestTypedInput || state.textEditors?.size || state.dirtyImageIds?.size || state.dirtyTextBoxIds?.size) return false;
    return Math.max(Number(box.w) || 0, Number(box.h) || 0) < Math.max(14, (Number(state.pen) || 4) * 2 + 6);
  }
  function schedule(delay = state.autoDelayMs) {
    clearTimeout(state.timer);
    state.timer = 0;
    if (canvasAgentSuppressesAutomaticAI()) return;
    if (state.mode === "hand" || !state.auto || !state.dirty || !state.autoEligible) return;
    if (autoInkTooSmall()) return;
    if (activeWidgetRefinement() || state.widgetRefineConfirmation) return;
    if (currentWidgetRefineCandidate()) {
      if (state.statusKey !== "widgetRefinePending") setStatusKey("widgetRefinePending");
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = 0;
      launchAutomaticAI("new-stroke-deadline");
    }, Math.max(0, delay));
  }
  function inkBox(c, scanWidth = c.width, scanHeight = c.height) {
    const width = Math.max(0, Math.min(c.width, Math.floor(scanWidth))),
      height = Math.max(0, Math.min(c.height, Math.floor(scanHeight)));
    if (!width || !height) return null;
    const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    let x0 = width,
      y0 = height,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (d[i + 3] && !(d[i] > 248 && d[i + 1] > 248 && d[i + 2] > 248)) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  function intersection(a, b) {
    const x = Math.max(a.x, b.x),
      y = Math.max(a.y, b.y),
      right = Math.min(a.x + a.w, b.x + b.w),
      bottom = Math.min(a.y + a.h, b.y + b.h);
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
  }
  function containsRect(outer, inner) {
    return Boolean(outer && inner
      && inner.x >= outer.x && inner.y >= outer.y
      && inner.x + inner.w <= outer.x + outer.w
      && inner.y + inner.h <= outer.y + outer.h);
  }
  function aiFinishDrawingInk(action, packed, options) {
    if (action !== "continue" || options.suggestion !== "finish_drawing" || packed.selectionContext || !options.sourceInk) return null;
    // Capture can clip an offscreen target. Omit geometry that no longer fits
    // the actual attention region rather than transmit invisible anchors.
    return PenEchoFinishDrawing.canonicalInk(options.sourceInk, packed.changedBox) || null;
  }
  function aiSketchInk(action, packed, options) {
    if (action !== "plot" || options.suggestion !== "animate_sketch" || !options.sketchInk) return null;
    // Only ink inside the captured attention region can be rigged.
    return PenEchoSketchPuppet.canonicalInk(options.sketchInk, packed.changedBox) || null;
  }
  async function requestAI(action, packedOverride = null, requestOptions = null) {
    requestOptions = requestOptions || {};
    if (canvasGuestAiRestricted()) {
      clearTimeout(state.timer);
      state.timer = 0;
      state.autoEligible = false;
      if (action !== "auto") showCanvasGuestAiHint({ explicit:true });
      return false;
    }
    const automatic = action === "auto",
      returnToHand = state.mode === "select" && !state.viewMode && !state.selection
        && !state.pending && !state.pendingWidget && !state.imageEdit && !state.animationEdit;
    if (!requireAiConnectionSelection()) {
      clearTimeout(state.timer);
      state.timer = 0;
      // Keep the ink, but do not retry the same automatic request after dismissal.
      state.autoEligible = false;
      setStatusKey("canvasAgentChooseConnection");
      return false;
    }
    if (!automatic) {
      clearTimeout(state.timer);
      state.timer = 0;
    }
    const preparationGeneration = ++aiPreparationGeneration;
    clearWidgetRefineCandidate();
    const isolatedSelection = Boolean(requestOptions.isolatedSelection),
      oneShotInput = Boolean(requestOptions.oneShotInput),
      captureCurrentViewport = Boolean(requestOptions.captureCurrentViewport),
      widgetEditTarget = requestOptions.widgetEditTarget || null,
      widgetEditContext = requestOptions.widgetEditContext || null,
      requestedAttentionBox = requestOptions.attentionBox || null,
      revision = state.userRevision,
      recognitionGeneration = state.recognitionGeneration,
      aiColor = state.aiColor,
      dirtySnapshot = state.dirty ? { ...state.dirty } : null,
      latestBox = dirtySnapshot || state.lastUserBox,
      hotspotCount = isolatedSelection ? 0 : state.hotspotTrail.length,
      controller = new AbortController(),
      preparation = {
        controller,
        generation:preparationGeneration,
        recognitionGeneration,
        superseded:false,
        action,
        widgetEdit:aiWidgetEditSnapshot(widgetEditTarget, revision),
      };
    let attentionBox = dirtySnapshot || (captureCurrentViewport ? null : latestBox);
    if (requestedAttentionBox) attentionBox = requestedAttentionBox;
    aiPreparation = preparation;
    if (typeof assistRequestStarted === "function") assistRequestStarted(preparation, { hideSuggestions:Boolean(requestOptions.fromSuggestBar) });
    // Follow the request's explicit target or its complete pending input.
    const thinkingBox = requestOptions.thinkingBox || requestedAttentionBox || dirtySnapshot || state.lastUserBox;
    state.summonAnchor = thinkingBox ? { ...thinkingBox } : null;
    // Typeset already reports progress beside the selection; it is not a
    // general Canvas-understanding request and should not show a spatial echo.
    setBusy(true, action !== "normalize");
    setStatusKey("aiPreparingCanvas");
    if (pluginEnabled("flowchart")) {
      try { await ensurePluginRuntime("flowchart"); }
      catch (error) {
        if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
        debug("ai-preparation-degraded", { stage:"flowchart-runtime", error:String(error?.message || error).slice(0, 300) });
      }
    }
    if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
    // Suggest actions focus their complete pending input target.
    const focusBox = requestOptions.focusAttention && requestedAttentionBox ? requestedAttentionBox : null,
      focusMargin = focusBox ? Math.max(24, Math.min(focusBox.w, focusBox.h) * 0.1) : 0,
      hotspotPoints = state.hotspotTrail.slice(0, hotspotCount).filter(point => !focusBox || point.x >= focusBox.x - focusMargin && point.x <= focusBox.x + focusBox.w + focusMargin && point.y >= focusBox.y - focusMargin && point.y <= focusBox.y + focusBox.h + focusMargin);
    let capturePlan = null,
      packed = packedOverride;
    if (isolatedSelection && requestOptions.selection?.regionOnly) {
      const selection = requestOptions.selection;
      try {
        // Every Widget the lasso touches must have current pixels; a masked
        // image with a missing Widget would misrepresent the selection.
        const prepared = await ensureWidgetSnapshots(widgetsRequiredForCapture(selection.box, selectionPathFor(selection)), { signal:controller.signal, currentFrame:true });
        if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
        if (!prepared.complete) throw widgetSnapshotsUnavailableError(prepared);
        packed = state.selection === selection ? buildSelectionImage(selection) : null;
        if (!packed) {
          finishAIPreparation(preparation);
          setStatusKey("selectionEmpty");
          return false;
        }
      } catch (error) {
        if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
        finishAIPreparation(preparation);
        debug("selection-snapshot-failed", { error:String(error?.message || error).slice(0, 300) });
        setStatusKey("widgetExportFailed");
        return false;
      }
    }
    if (!packed) {
      try {
        capturePlan = captureCurrentViewport || attentionBox ? planViewportImage(attentionBox, captureCurrentViewport, requestOptions.captureRegion, requestOptions.captureWholeInput) : null;
      } catch (error) {
        debug("ai-preparation-degraded", { stage:"capture-plan", error:String(error?.message || error).slice(0, 300) });
      }
      let snapshotRegion = capturePlan?.sourceRect || null;
      if (!snapshotRegion) {
        try { snapshotRegion = viewportRect(); } catch {}
      }
      // Best effort: the request proceeds after this wait, and any Widget that
      // is still unavailable is drawn as a labelled placeholder, never as blank.
      let snapshots = null;
      try { snapshots = await ensureWidgetSnapshots(capturableWidgets(snapshotRegion), { signal:controller.signal, timeoutMs:AI_WIDGET_SNAPSHOT_WAIT_MS }); }
      catch (error) {
        if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
        debug("ai-preparation-degraded", { stage:"widget-snapshot", error:String(error?.message || error).slice(0, 300) });
      }
      if (snapshots?.missing) debug("ai-preparation-degraded", { stage:"widget-snapshot", total:snapshots.total, captured:snapshots.captured, missing:snapshots.missing, widgetIds:snapshots.missingWidgets.map(widget => widget.id) });
      if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
      try {
        packed = captureCurrentViewport || attentionBox
          ? buildViewportImage(hotspotPoints, attentionBox, captureCurrentViewport, capturePlan, requestOptions.captureRegion, requestOptions.captureWholeInput)
          : null;
      } catch (error) {
        debug("ai-preparation-degraded", { stage:"viewport-atlas", error:String(error?.message || error).slice(0, 300) });
      }
      if (!packed) {
        packed = emergencyViewportImage(hotspotPoints, attentionBox, requestOptions.captureRegion, requestOptions.captureWholeInput);
        if (!packed) {
          finishAIPreparation(preparation);
          setStatusKey("widgetExportFailed");
          return false;
        }
        debug("ai-preparation-degraded", { stage:"viewport-atlas-fallback", sourceRect:packed.sourceRect, atlasSize:packed.atlasSize });
      }
    }
    if (aiPreparationInvalid(preparation, preparationGeneration, revision)) return;
    const
      typedInput = !isolatedSelection && requestOptions.question ? { text:requestOptions.question, box:{ ...packed.changedBox } }
        : !isolatedSelection && state.latestTypedInput && containsRect(packed?.sourceRect, state.latestTypedInput.box)
        ? state.latestTypedInput
        : isolatedSelection && requestOptions.selectionQuestion ? { text:requestOptions.selectionQuestion, box:{ ...packed.sourceRect } } : null;
    const requestBox = packed.changedBox;
    // Preserve all pending input until a successful result is committed.
    // A masked lasso still sends only its captured selection.
    const run = { controller, dirtySnapshot, recognitionGeneration, superseded: false, dirtyRestored: true, inputCleared:false, inputSnapshot:requestOptions.inputSnapshot, inputConsumed:false, isolatedSelection, oneShotInput, selection: requestOptions.selection || null, selectionRequestToken: requestOptions.selectionRequestToken || null, widgetEdit:preparation.widgetEdit, action, onResultCommitted:requestOptions.onResultCommitted, beforeWidgetReplacementSave:requestOptions.beforeWidgetReplacementSave,
        requestBox, hotspotCount, typedInput, assistRequestOwner:preparation, strokeId:typeof smartSuggest === "object" ? smartSuggest.strokes.at(-1)?.id || 0 : 0 };
    if (aiPreparation !== preparation) return;
    aiPreparation = null;
    state.activeAI = run;
    setStatusKey("aiSendingRequest");
    const requestTimeoutMs=activeAiRequestTimeoutMs(),slowNoticeDelay=Math.min(60000,Math.max(10000,Math.floor(requestTimeoutMs/3)));
    run.slowNoticeTimer=setTimeout(()=>{
      if(run.superseded||state.activeAI!==run)return;
      const phase=state.aiProgressEvent?.phase;
      if(!phase||["received","preparing-image","connecting","waiting","slow"].includes(phase))
        applyAiProgress(run,{phase:"slow",requestId:run.requestId||null,timeoutSeconds:Math.ceil(requestTimeoutMs/1000)});
    },slowNoticeDelay);
    const timeout = createActivityAwareAbortTimeout(controller,requestTimeoutMs);
    try {
      const connectionId = selectedAiConnectionId(), sourceInk = aiFinishDrawingInk(action, packed, requestOptions), sketchInk = !automatic ? aiSketchInk(action, packed, requestOptions) : null;
      run.connectionSelection = { id:connectionId, scope:aiConnectionScope(connectionId.startsWith("hosted:")) };
      const res = await fetch("/api/ai/command", {
          signal: controller.signal,
          method: "POST",
          credentials: "same-origin",
          headers: aiRequestHeaders({ "Content-Type": "application/json", Accept:"application/x-ndjson, application/json" }),
          body: JSON.stringify({
            ...packed,
            trigger: automatic ? "user_paused" : "manual",
            userAction: action,
            ...(state.reasoningEffort === "config" ? {} : { reasoningEffort: state.reasoningEffort }),
            ...pluginRequestPayload(),
            ...(widgetEditContext ? { widgetEdit:widgetEditContext } : {}),
            ...(typedInput ? { typedInput } : {}),
            ...(!automatic && typeof requestOptions.suggestion === "string" ? { suggestion:requestOptions.suggestion } : {}),
            ...(!automatic && requestOptions.suggestion === "vivid" ? { illustrationStyle:PenEchoIllustrationStyle.normalize(state.illustrationStyle), illustrationBackground:PenEchoIllustrationStyle.normalizeBackground(state.illustrationBackground) } : {}),
            ...(sourceInk ? { sourceInk } : {}),
            ...(sketchInk ? { sketchInk } : {}),
            canvasSize: { w: SIZE, h: SIZE },
            uiTheme: state.theme,
            persona: {
              research: "Rigorous mathematical-physics research and teaching mentor. Prioritize assumptions, derivations, units, physical interpretation, proofs, and verifiable code or numerical checks when useful. Be concise but academically precise; never claim to literally be Einstein unless asked for roleplay.",
              scifi: "Pragmatic futuristic engineering copilot. Prioritize programming, debugging, algorithms, architecture, systems thinking, quantitative tradeoffs, and plausible emerging technology. Give concise, actionable answers rather than decorative sci-fi prose.",
              arcane: "Warm interdisciplinary knowledge guide. Favor intuition, memorable analogies, creative synthesis, conceptual connections across science and humanities, and exploratory alternatives while keeping facts and reasoning precise.",
              studio: "Minimal, well-organized general-purpose studio assistant. Prioritize clear structure, legible formatting, concise step-by-step reasoning, and practical actionable answers. Keep visual output clean and uncluttered; avoid decorative flourishes.",
            }[state.theme],
          }),
        }),
        streamed = await readAiCommandResponse(res,event=>applyAiProgress(run,event),timeout.activity),
        data = streamed.data;
      if (run.superseded || state.activeAI !== run) throw Error(AI_SUPERSEDED);
      rememberRequest(data.requestId);
      if (!streamed.ok) {
        throw aiCommandFailure(data,streamed.status);
      }
      // Draft confirmation is a separate interaction after the model request has
      // ended. Stop request-only timers now so they cannot report a slow model
      // while the user is deciding whether to keep the completed draft.
      timeout.clear();
      clearTimeout(run.slowNoticeTimer);
      run.slowNoticeTimer = 0;
      if (state.activeAI === run) setBusy(false);
      if (typeof requestOptions.transformCommands === "function") data.commands = requestOptions.transformCommands(Array.isArray(data.commands) ? data.commands : []);
      const rawCommands = Array.isArray(data.commands) ? data.commands : [],
        rawCount = rawCommands.length,
        widgetLimitReached = !widgetEditTarget && state.widgets.length >= MAX_VISIBLE_WIDGETS && rawCommands.some((command) => ["html_widget", "diagram_source"].includes(command?.tool || command?.type || command?.name)),
        commands = normalizeCommandPlacements(validate(rawCommands, aiColor, widgetEditTarget, packed.visibleRect), packed, requestBox),
        meta = { requestId: data.requestId };
      if (action === "normalize")
        for (let index = commands.length - 1; index >= 0; index--)
          if (!["write_text", "draw_formula", "plot_function"].includes(commands[index].tool)) commands.splice(index, 1);
      debug("ai-response", {
        ...meta,
        intent: data.intent || "none",
        rawCount,
        attempts: data.attempts || 1,
      });
      debug("commands-validated", {
        ...meta,
        rawCount,
        validCount: commands.length,
        rejectedCount: rawCount - commands.length,
        tools: commands.map((c) => c.tool),
      });
      checkAI(revision, run);
      if (state.images.length + commands.filter((command) => command.tool === "plot_function").length > MAX_VISIBLE_IMAGES) {
        setStatusKey("imageLimitReached");
        throw Error(t("imageLimitReached"));
      }
      if (commands.length) {
        if (typeof assistTrackAIResult === "function") assistTrackAIResult(run, requestBox, requestOptions.suggestion);
        setStatusKey("writing");
        // Live Widgets use their existing insertion path rather than raster drafts.
        if (commands.every(command => ["html_widget", "diagram_source"].includes(command.tool))
          || commands.length === 1 && !["draw", "erase"].includes(commands[0].tool)) {
          for (const command of commands) {
            checkAI(revision, run);
            await animate(command, revision, meta, run);
            checkAI(revision, run);
          }
        } else {
          const items = [];
          for (const c of commands) {
            checkAI(revision, run);
            const item = await preparePendingItem(c, revision, meta, run);
            if (item) items.push(item);
            checkAI(revision, run);
          }
          const activeItems = pluginEnabled("animation") ? items : items.filter((item) => !item.animationScene);
          if (!activeItems.length) throw Error("AI response tools could not be prepared");
          resolvePendingItemOverlaps(activeItems, meta);
          checkAI(revision, run);
          const outcome = await startPendingBatch(activeItems, revision, meta);
          checkAI(revision, run);
          if (outcome === AI_CANCELLED) throw Error(AI_CANCELLED);
          if (outcome === AI_SUPERSEDED) throw Error(AI_SUPERSEDED);
          if (!outcome?.acceptedCount) throw Error(AI_REJECTED);
          debug("tool-complete", { ...meta, batch: true, acceptedCount: outcome.acceptedCount, discardedCount: commands.length - outcome.acceptedCount });
        }
        consumeAIRequestInput(run);
        run.completed = true;
        if (!isolatedSelection) save();
        if (widgetLimitReached) setStatusKey("widgetLimitReached");
        else if (data.message) setStatus(data.message);
        else setStatusKey("aiDone");
      } else {
        if (widgetLimitReached) setStatusKey("widgetLimitReached");
        // Model prose can claim success even when all commands were rejected.
        // Completion must reflect the commands that can actually be displayed.
        else setStatusKey("aiNoVisibleResponse");
      }
    } catch (e) {
      if (run.superseded || state.activeAI !== run) {
        debug("ai-deferred", { requestId: state.lastRequestId, reason: "request-superseded" });
      } else if (e.message === AI_REJECTED) {
        setStatusKey("draftRejected");
      } else if (e.message === AI_SUPERSEDED) {
        setStatusKey("ready");
      } else if (e.code === "SOURCE_CONFLICT") {
        if (!isolatedSelection && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          run.dirtyRestored = true;
          run.inputCleared = false;
          state.autoEligible = false;
        }
        setStatusKey("aiWidgetChanged");
        debug("ai-deferred", { requestId:state.lastRequestId, reason:"target-source-changed", targetId:run.widgetEdit?.targetId });
      } else if (aiInputInvalid(run)) {
        if (!isolatedSelection && !oneShotInput && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          state.autoEligible = Boolean(state.dirty);
          schedule();
        }
        setStatusKey("deferred");
        debug("ai-deferred", { requestId: state.lastRequestId, reason: "stale-request-error" });
      } else if (e.message === AI_CANCELLED) {
        if (!isolatedSelection && !oneShotInput && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          state.autoEligible = Boolean(state.dirty);
          schedule();
        }
        setStatusKey("deferred");
        debug("ai-deferred", {
          requestId: state.lastRequestId,
          reason: "animation-cancelled",
        });
      } else if (globalThis.PENECHO_CONFIG?.guestCanvas === true && ["guest_limit","guest_ai_unavailable","guest_token_required"].includes(e.code)) {
        // The day's free AI is used up, or PenEcho stopped offering it: the ink stays, and the Canvas asks to sign in.
        if (!isolatedSelection && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          run.dirtyRestored = true;
          run.inputCleared = false;
        }
        state.autoEligible = false;
        setCanvasGuestAi({ available:false, reason:e.code === "guest_limit" ? "guest_limit" : "no_model" });
        setStatusKey("ready");
        showCanvasGuestAiHint({ explicit:true });
        debug("ai-deferred", { requestId:state.lastRequestId, reason:e.code });
      } else if (["hosted_request_superseded","hosted_execution_session_stale"].includes(e.code)) {
        if (!isolatedSelection && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          run.dirtyRestored = true;
          run.inputCleared = false;
          state.autoEligible = false;
        }
        setStatusKey("aiRequestSuperseded");
        debug("ai-deferred", { requestId:state.lastRequestId, reason:e.code });
      } else {
        const timedOut = e.name === "AbortError",
          message = timedOut ? t("timeout") : e.message;
        if (!isolatedSelection && !run.inputConsumed && state.recognitionGeneration === recognitionGeneration) {
          if (run.inputCleared) restoreDirty(run.dirtySnapshot);
          run.dirtyRestored = true;
          run.inputCleared = false;
          state.autoEligible = false;
        }
        if (e.code === "CONNECTION_STALE") {
          if (promptForAiConnectionSelection(run.connectionSelection)) setStatusKey("canvasAgentChooseConnection");
        } else setStatus(`${t("aiError")}${message}`);
        debug("ai-error", {
          requestId: state.lastRequestId,
          action,
          error: timedOut ? "timeout" : Number.isInteger(e.status) ? "http-error" : "request-error",
        });
      }
    } finally {
      timeout.clear();
      clearTimeout(run.slowNoticeTimer);
      if (state.activeAI === run) {
        state.activeAI = null;
        setBusy(false);
      }
      if (!state.activeAI) state.summonAnchor = null;
      if (returnToHand && run.completed && !run.superseded && state.mode === "select" && !state.viewMode
        && !state.selection && !state.selectionGesture && !state.drawing && !state.pending && !state.pendingWidget) setCanvasMode("hand");
      if (typeof assistRequestFinished === "function") assistRequestFinished(run.assistRequestOwner, run.completed ? "completed" : "failed");
      run.resolveAssistResult?.();
      if (typeof requestOptions.onSettled === "function") {
        try { requestOptions.onSettled({ completed:Boolean(run.completed), superseded:Boolean(run.superseded) }); } catch (error) { debug("ai-settled-callback-failed", { error:String(error?.message || error).slice(0, 160) }); }
      }
    }
  }
  function viewportRect() {
    const { width, height } = canvasViewportMetrics(),
      x = Math.max(0, -state.panX / state.scale),
      y = Math.max(0, -state.panY / state.scale),
      right = Math.min(SIZE, (width - state.panX) / state.scale),
      bottom = Math.min(SIZE, (height - state.panY) / state.scale);
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
  }
