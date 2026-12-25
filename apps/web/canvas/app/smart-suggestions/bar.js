// The bar of suggestions.
  function assistButton(label, icon, className, onClick, title = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    if (icon) {
      const glyph = document.createElement("span");
      glyph.className = "assist-icon";
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = icon;
      button.append(glyph);
    }
    if (label) {
      const text = document.createElement("span");
      text.className = "assist-label";
      text.textContent = label;
      button.append(text);
    }
    if (title) { button.title = title; button.setAttribute("aria-label", title); }
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", event => { event.stopPropagation(); onClick(event); });
    return button;
  }
  function assistActionButton(item, primary, target) {
    const action = SMART_SUGGEST.actionById(item.id), icon = SMART_SUGGEST_ICONS[action?.icon] || "•";
    const button = assistButton(assistLabel(item), icon, `assist-action${primary ? " primary" : ""}`, () => executeAssistAction(item, target),
      item.id === "answer" && !target.followUp ? t("triggerAutoAI") : `${assistLabel(item)} · ${item.source === "penecho-llm" ? t("assistSourcePenEchoLLM") : t("assistSourceLocal")}`);
    button.dataset.suggestion = item.id;
    button.dataset.source = item.source || "local";
    return button;
  }
  function assistEnsureElement() {
    let bar = smartSuggest.bar;
    if (bar) return bar;
    const element = document.createElement("div");
    element.className = "assist-bar";
    element.setAttribute("role", "toolbar");
    element.setAttribute("aria-label", t("smartSuggestions"));
    bar = { element, mode:"", hovered:false, deferred:null, box:null };
    element.addEventListener("pointerenter", () => {
      bar.hovered = true;
      // Reading the options should not race Auto AI.
      clearTimeout(state.timer);
      state.timer = 0;
    });
    element.addEventListener("pointerleave", () => {
      if (element.querySelector("input") === document.activeElement) return;
      bar.hovered = false;
      if (bar.deferred) { bar.deferred = null; assistRefresh("pointerleave"); }
      if (state.auto && state.dirty && state.autoEligible && !state.activeAI && typeof schedule === "function") schedule();
    });
    element.addEventListener("pointerdown", event => event.stopPropagation());
    element.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.stopPropagation(); if (bar.mode === "tool") stopAssistShapeTool(); else dismissAssist("escape"); }
    });
    smartSuggestLayer.append(element);
    smartSuggest.bar = bar;
    return bar;
  }
  function renderAssist(model) {
    if (!smartSuggestLayer || !SMART_SUGGEST) return;
    const bar = assistEnsureElement(), element = bar.element,
      previousRank = bar.mode === "suggest" ? element.dataset.rank || "" : "";
    if (model.mode === "working" && bar.mode !== "working") bar.requestRestoreModel = assistRequestModel(bar);
    else if (model.mode !== "working") bar.requestRestoreModel = null;
    if (model.mode !== "suggest" || bar.mode !== "suggest" || bar.cluster?.key !== model.cluster?.key) bar.info = false;
    Object.assign(bar, { reopenedKey:model.reopenedKey || (model.mode === "suggest" && bar.cluster?.key === model.cluster?.key ? bar.reopenedKey : null), mode:model.mode, box:model.box || bar.box, cluster:model.cluster || null, view:model.view || null, target:model.target || null, action:model.action || null, deferred:null, menu:false, idleSince:0, blocked:null });
    if (!["result", "followup"].includes(model.mode)) bar.resultCluster = null;
    if (model.mode === "followup" && !bar.target?.followUp) bar.target = assistFollowUpTarget(model.target, model.box);
    const resultCluster = smartSuggestResultCluster();
    if (resultCluster) { bar.cluster = resultCluster; bar.view = model.view || assistView(resultCluster); }
    if (model.mode !== "suggest" && model.mode !== "followup") bar.hovered = false;
    element.textContent = "";
    bar.suggestionLayout = null;
    runtimeElementStyle(element, "assist-bar")?.removeProperty("--assist-action-max-width");
    element.dataset.mode = model.mode;
    element.dataset.source = model.view?.source || "";
    element.dataset.scope = model.cluster?.selection || model.target?.selection ? "selection" : "canvas";
    if (model.mode === "suggest" || resultCluster) element.dataset.rank = penechoLLMRankState(bar.cluster, bar.view);
    else delete element.dataset.rank;
    element.classList.remove("assist-menu-shown", "has-access-notice");
    if (model.mode === "followup" && !bar.view?.items.length) {
      // Keep the result target alive for background ranking and invalidation,
      // but display no Next label, Ask control, badge or loading placeholder.
      element.classList.remove("visible");
      smartSuggestLayer.hidden = true;
      bar.hovered = false;
      if (resultCluster && resultCluster.key !== smartSuggest.lastKey && !smartSuggest.timer) scheduleSmartSuggest();
      trackAssist();
      return;
    }
    if (model.mode === "suggest") {
      const target = { routing:model.view.routing, deletion:model.view.deletion, widgetRefine:model.view.widgetRefine, noteScope:model.view.noteScope, box:model.cluster.box, newBox:model.cluster.newBox, strokes:model.cluster.strokes, selection:model.cluster.selection, selectionKey:model.cluster.selection ? model.cluster.key : null };
      bar.target = target;
      element.append(assistSparkControl(element.dataset.rank));
      model.view.items.forEach((item, index) => element.append(assistActionButton(item, index === 0 && model.view.confident, target)));
      const buttons = [...element.querySelectorAll(":scope > .assist-action")],
        ask = assistAskControl(target), more = assistMoreControl(model.view.more, target), close = assistCloseButton(model);
      element.append(ask, more, close);
      bar.suggestionLayout = { buttons, ask, more, close };
      const accessNotice=suggestionAccessNotice();
      element.classList.toggle("has-access-notice",Boolean(accessNotice));
      if(accessNotice)element.append(accessNotice);
      if (bar.info) syncAssistLlmInfo(bar);
    } else if (model.mode === "working") {
      const spinner = document.createElement("span"), text = document.createElement("span");
      spinner.className = "assist-spinner";
      spinner.setAttribute("aria-hidden", "true");
      text.className = "assist-status";
      text.textContent = `${model.label}…`;
      element.append(spinner, text, assistButton(t("assistStop"), "■", "assist-quiet", () => { if(typeof assistAgent!=="undefined"){assistAgent.generation++;assistAgent.routeController?.abort();} stopActiveAIRequests(); hideAssist("stopped"); assistRefresh("stopped"); }));
      if (bar.target?.selection) element.append(assistCloseButton(model));
    } else if (model.mode === "result") {
      element.append(assistButton(t("assistKeep"), "✓", "assist-action primary", () => assistAcceptResult()));
      if (bar.action?.id !== "ask" && SMART_SUGGEST.actionById(bar.action?.id)) element.append(
        assistButton(t("assistRetry"), "↻", "assist-action assist-retry", () => { const again = bar.action, target = bar.target; assistRejectResult(); executeAssistAction(again, { ...target, resultBox:null }); }, t("assistRetry")));
      if (resultCluster && bar.view.items.length) {
        const divider = document.createElement("span");
        divider.className = "assist-divider";
        element.append(divider, assistSparkControl(element.dataset.rank));
        const target = assistFollowUpTarget(bar.target, resultCluster.box, true);
        target.routing = bar.view.routing;
        bar.nextTarget = target;
        for (const item of bar.view.items.slice(0, assistInAiBar(bar) ? 3 : 2)) element.append(assistActionButton(item, false, target));
      }
      element.append(assistCloseButton(model));
    } else if (model.mode === "followup") {
      const label = document.createElement("span");
      label.className = "assist-status";
      label.textContent = t("assistNext");
      element.append(label);
      const target = bar.target;
      bar.target = target;
      bar.box = target.box;
      target.routing = bar.view?.routing;
      bar.nextTarget = target;
      if (resultCluster) element.append(assistSparkControl(element.dataset.rank));
      for (const item of bar.view?.items || []) element.append(assistActionButton(item, false, target));
      element.append(assistAskControl(target), assistCloseButton(model));
    } else if (model.mode === "hold") {
      const badge = document.createElement("span");
      badge.className = "assist-hold";
      badge.textContent = `${SMART_SUGGEST_ICONS.shape} ${t(`smartShape_${model.fit.type}`)}`;
      element.append(badge);
    } else if (model.mode === "tool") {
      const text = document.createElement("span");
      text.className = "assist-status";
      text.textContent = `${ASSIST_TOOL_ICONS[model.kind] || ""} ${t(`shapeTool_${model.kind}`)} · ${t("assistToolHint")}`;
      element.append(text, assistButton(t("assistDone"), "", "assist-action primary", () => stopAssistShapeTool()));
    } else if (model.mode === "tools") {
      element.append(assistToolsList(model.target), assistCloseButton(model));
    }
    if (element.dataset.rank) {
      const scan = document.createElement("span");
      scan.className = "assist-scan";
      scan.setAttribute("aria-hidden", "true");
      element.append(scan);
    }
    element.classList.add("visible");
    smartSuggestLayer.hidden = false;
    positionAssist();
    if (model.mode === "suggest") assistAnimateRanking(element, previousRank);
    if (resultCluster && resultCluster.key !== smartSuggest.lastKey && !smartSuggest.timer) scheduleSmartSuggest();
    trackAssist();
  }
  function assistCloseButton(model) {
    const selection = model.cluster?.selection || model.target?.selection;
    return assistButton("", "×", "assist-close", () => {
      if (selection && state.selection === selection) { cancelSelection(); return; }
      dismissAssist("dismissed", true);
    }, t(selection ? "selectionCancel" : "smartSuggestDismiss"));
  }
  function assistAskControl(target) {
    const wrap = document.createElement("span");
    wrap.className = "assist-ask";
    const open = assistButton(t("assistAsk"), "↳", "assist-quiet", () => {
      wrap.textContent = "";
      const input = document.createElement("input");
      const submit = () => { const text = input.value.trim(); if (text) assistAsk(text, target); };
      const send = assistButton("", "➤", "assist-send", submit, t("assistSend"));
      input.type = "text";
      input.maxLength = 1800;
      input.placeholder = t("assistAskPlaceholder");
      input.setAttribute("aria-label", t("assistAskPlaceholder"));
      input.addEventListener("pointerdown", event => event.stopPropagation());
      input.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); submit(); }
        if (event.key === "Escape") {
          if (target.selection) { hideAssist("escape"); assistRefresh("question-closed"); }
          else dismissAssist("escape");
        }
      });
      wrap.append(input, send);
      if (smartSuggest.bar) smartSuggest.bar.hovered = true;
      input.focus();
      positionAssist();
    });
    wrap.append(open);
    return wrap;
  }
  function assistMoreControl(more, target) {
    const wrap = document.createElement("span");
    wrap.className = "assist-more";
    const toggle = assistButton("", "⋯", "assist-quiet", () => {
      const bar = smartSuggest.bar;
      if (!bar) return;
      bar.menu = !bar.menu;
      toggle.setAttribute("aria-expanded", String(bar.menu));
      bar.element.classList.toggle("assist-menu-shown", bar.menu);
      positionAssist();
    }, t("smartSuggestMore"));
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-haspopup", "true");
    const menu = document.createElement("div");
    menu.className = "assist-menu";
    if (target?.selection) {
      // A fixed local menu control, independent of the LLM action registry and ranking.
      const download = assistButton(t("selectionDownload"), "", "assist-action", () => {
        void exportSelectionPng(target, download);
      });
      download.dataset.selectionAction = "download";
      menu.append(download);
    }
    for (const item of more || []) menu.append(assistActionButton(item, false, target));
    if (![...(smartSuggest.bar?.view?.items || []), ...(more || [])].some(item => item.id === "note")
      && target?.widgetRefine?.widget?.sourceFormat !== "penecho-note-card+json") {
      menu.append(assistActionButton({ id:"note", source:"local" }, false, target));
    }
    if (target?.selection) {
      if (![...(smartSuggest.bar?.view?.items || []), ...(more || [])].some(item => item.id === "typeset")) {
        menu.append(assistActionButton({ id:"typeset", source:"local" }, false, target));
      }
      if (!target.selection.regionOnly) {
        const remove = assistButton(t("selectionDelete"), "", "assist-action", () => {
          if (assistSelectionTargetValid(target) && !selectionAIBusy(target.selection)) deleteSelection();
        });
        remove.dataset.selectionAction = "delete";
        menu.append(remove);
      }
      const cancel = assistButton(t("selectionCancel"), "", "assist-action", () => {
        if (state.selection === target.selection) cancelSelection();
      });
      cancel.dataset.selectionAction = "cancel";
      menu.append(cancel);
    } else menu.append(assistToolsList(target));
    wrap.append(toggle, menu);
    return wrap;
  }
  function assistToolsList(target) {
    const list = document.createElement("div");
    list.className = "assist-tools";
    for (const kind of SMART_SUGGEST.SHAPE_TOOLS) {
      const button = assistButton(t(`shapeTool_${kind}`), ASSIST_TOOL_ICONS[kind], `assist-tool${smartSuggest.shapeTool?.kind === kind ? " active" : ""}`, () => startAssistShapeTool(kind));
      button.dataset.tool = kind;
      list.append(button);
    }
    const graph = assistButton(t("assistGraph"), ASSIST_TOOL_ICONS.graph, "assist-tool", () => { hideAssist("graph"); void insertAssistGraph(target).catch(error => setStatus(String(error?.message || error))); });
    graph.dataset.tool = "graph";
    const surface = assistButton(t("assistGraph3d"), ASSIST_TOOL_ICONS.graph3d, "assist-tool", () => { hideAssist("graph-3d"); void insertAssistGraph(target, { surface:true }).catch(error => setStatus(String(error?.message || error))); });
    surface.dataset.tool = "graph3d";
    list.append(graph, surface);
    if (typeof openNoteLibrary === "function") {
      const library = assistButton(state.language === "zh" ? "笔记库" : "Notes library", "▦", "assist-tool", () => { hideAssist("note-library"); void openNoteLibrary(); });
      library.dataset.tool = "notes";
      list.append(library);
    }
    // Canvas content search is deferred; keep it out of the tools menu.
    return list;
  }
  function showSmartHoldPreview(drawing, fit) {
    if (!smartSuggestLayer || !SMART_SUGGEST) return;
    if (smartSuggest.bar && !["suggest", "followup", "hold"].includes(smartSuggest.bar.mode)) return;
    renderAssist({ mode:"hold", fit, box:fit.bounds });
  }
  function hideAssist(reason = "") {
    const bar = smartSuggest.bar;
    if (!bar) return;
    if (bar.mode === "tool" && smartSuggest.shapeTool && reason !== "tool-stopped") return;
    smartSuggest.bar = null;
    smartSuggest.dismissTap = null;
    bar.element.remove();
    if (smartSuggestLayer && !smartSuggestLayer.querySelector(".assist-bar, .assist-shape-preview")) smartSuggestLayer.hidden = true;
    cancelAnimationFrame(smartSuggest.frame);
    smartSuggest.frame = 0;
    if (reason) debug("assist-hidden", { reason });
  }
  function dismissAssist(reason, feedback = false) {
    const bar = smartSuggest.bar;
    if (!bar) return;
    if (["suggest", "followup"].includes(bar.mode)) {
      if (feedback && bar.mode === "suggest") {
        for (const item of bar.view.items) smartSuggest.cooldown[item.id] = SMART_SUGGEST.dismissAction(smartSuggest.cooldown[item.id], performance.now());
        smartSuggestRecent(`dismissed ${bar.view.items.map(item => item.id).join("+")}`);
      }
      if (bar.target?.selection) smartSuggest.dismissedSelection = bar.target.selection;
      else {
        smartSuggest.dismissedStrokeId = Math.max(smartSuggest.dismissedStrokeId, smartSuggest.strokes.at(-1)?.id || 0);
        smartSuggest.dismissedObjectKey = bar.cluster?.objectKey || smartSuggestObjectInput().objectKey;
      }
      // A late ranking reply must not reopen help the user just dismissed.
      cancelSmartSuggest(reason);
    } else hideAssist(reason);
  }
  function assistBlankPoint(point, bar) {
    if (!valid(point) || handObjectToolbarTargetAtPoint(point)) return false;
    const box = bar.box, pad = 6 / Math.max(0.03, state.scale);
    if (box && point.x >= box.x - pad && point.x <= box.x + box.w + pad && point.y >= box.y - pad && point.y <= box.y + box.h + pad) return false;
    // Check raster ink too, including ink loaded without a recent stroke log.
    const x = Math.floor(point.x - pad), y = Math.floor(point.y - pad), size = Math.ceil(pad * 2) + 1;
    let ink = false;
    forTiles(x, y, size, size, (canvas, tx, ty) => {
      if (ink) return;
      const left = Math.max(0, x - tx * TILE), top = Math.max(0, y - ty * TILE),
        right = Math.min(TILE, x + size - tx * TILE), bottom = Math.min(TILE, y + size - ty * TILE),
        pixels = canvas.getContext("2d").getImageData(left, top, right - left, bottom - top).data;
      for (let index = 3; index < pixels.length; index += 4) if (pixels[index]) { ink = true; break; }
    }, false);
    return !ink;
  }
  function beginAssistDismissTap(event) {
    smartSuggest.dismissTap = null;
    const bar = smartSuggest.bar;
    if (!bar || !["suggest", "followup"].includes(bar.mode) || bar.target?.selection || event.target !== screen
        || event.button !== 0 || event.pointerType === "pen" || event.isPrimary === false
        || state.spacePan || event.altKey || state.drawing || state.touches.size) return;
    if (!assistBlankPoint(clientPoint(event), bar)) return;
    smartSuggest.dismissTap = { id:event.pointerId, x:event.clientX, y:event.clientY, bar };
  }
  function moveAssistDismissTap(event) {
    const tap = smartSuggest.dismissTap;
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 6) smartSuggest.dismissTap = null;
  }
  function finishAssistDismissTap(event) {
    const tap = smartSuggest.dismissTap;
    if (!tap || tap.id !== event.pointerId) return;
    smartSuggest.dismissTap = null;
    if (event.type === "pointerup" && smartSuggest.bar === tap.bar && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 6) dismissAssist("blank-tap");
  }
  // Dismissal suppresses automatic offers; it does not consume the dirty ink.
  // Explicitly revisiting that region restores help and immediately requests
  // PenEchoLLM ranking when the current ink has no completed verdict.
  function assistDirtyClusterAtPoint(point) {
    smartSuggestSyncDocument();
    if (!smartSuggestActive() || smartSuggest.bar || !valid(point) || state.viewMode
        || !["pen", "hand"].includes(state.mode) || state.spacePan || state.drawing || state.activeAI
        || state.pending || state.pendingWidget || state.selection || state.selectionGesture || state.panGesture
        || state.touchGesture || state.touches.size || state.widgetRefineConfirmation || smartSuggest.shapeTool
        || document.visibilityState === "hidden" || handObjectToolbarTargetAtPoint(point)) return null;
    const contains = box => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
    const cluster = smartSuggestCluster(true);
    if (!cluster || cluster.selection || !contains(cluster.box)
        || cluster.box.w * state.scale < 14 && cluster.box.h * state.scale < 14) return null;
    return cluster;
  }
  function reopenAssistAtPoint(point) {
    const cluster = assistDirtyClusterAtPoint(point);
    if (!cluster) return;
    const view = assistView(cluster);
    if (!view.items.length) return;
    smartSuggest.dismissedStrokeId = 0;
    smartSuggest.dismissedObjectKey = "";
    renderAssist({ mode:"suggest", cluster, view, box:cluster.box, reopenedKey:cluster.key, reason:"dirty-revisited" });
    if (view.source !== "penecho-llm" || smartSuggest.jev?.key !== cluster.key) {
      // Cancellation leaves lastKey behind. Release that deduplication guard
      // and the writing/backoff delay for this explicit revisit only.
      clearTimeout(smartSuggest.timer);
      smartSuggest.timer = 0;
      if (!smartSuggest.controller) {
        smartSuggest.lastKey = "";
        smartSuggest.retryKey = "";
        smartSuggest.retries = 0;
      }
      smartSuggest.pausedUntil = 0;
      void runSmartSuggest().catch(error => debug("smart-suggest-error", { error:String(error?.message || error).slice(0, 160) })).finally(() => assistRefreshRank());
    }
  }
  function beginAssistReopenTap(event) {
    smartSuggest.reopenTap = null;
    if (event.target !== screen || event.button !== 0 || event.isPrimary === false || event.altKey
        || state.mode !== "hand" && event.pointerType !== "touch") return;
    if (assistDirtyClusterAtPoint(clientPoint(event))) smartSuggest.reopenTap = { id:event.pointerId, x:event.clientX, y:event.clientY };
  }
  function moveAssistReopenPointer(event) {
    const tap = smartSuggest.reopenTap;
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 6) smartSuggest.reopenTap = null;
    clearTimeout(smartSuggest.reopenHoverTimer);
    smartSuggest.reopenHoverTimer = 0;
    if (event.target === screen && event.pointerType === "mouse" && Number(event.buttons) === 0 && !event.altKey) {
      const point = clientPoint(event);
      smartSuggest.reopenHoverTimer = setTimeout(() => {
        smartSuggest.reopenHoverTimer = 0;
        if (!state.drawing) reopenAssistAtPoint(point);
      }, 220);
    }
  }
  function finishAssistReopenTap(event) {
    const tap = smartSuggest.reopenTap;
    if (!tap || tap.id !== event.pointerId) return;
    smartSuggest.reopenTap = null;
    if (event.type === "pointerup" && event.target === screen && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 6) reopenAssistAtPoint(clientPoint(event));
  }
  function assistScreenBox(box) {
    return box ? { x:box.x * state.scale + state.panX, y:box.y * state.scale + state.panY, w:box.w * state.scale, h:box.h * state.scale } : null;
  }
  let assistPlacementMask = null;
