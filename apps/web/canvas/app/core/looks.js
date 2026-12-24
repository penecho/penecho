// Language and theme.
  function applyLanguage() {
    mcpRenderSettings();
    if(typeof canvasDocuments!=="undefined")canvasDocumentsRender();
    document.documentElement.lang = state.language === "zh" ? "zh-CN" : "en";
    document.title = t("title");
    document.querySelectorAll("[data-i18n]").forEach((node) => (node.textContent = t(node.dataset.i18n)));
    document.querySelectorAll("[data-i18n-aria]").forEach((node) => node.setAttribute("aria-label", t(node.dataset.i18nAria)));
    document.querySelectorAll("[data-i18n-title]").forEach((node) => node.setAttribute("title", t(node.dataset.i18nTitle)));
    // Lasso guidance shares the existing hint line rather than a separate tooltip.
    document.querySelector("#lassoToolBtn")?.removeAttribute("title");
    document.querySelectorAll("[data-i18n-placeholder]").forEach((node) => node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder)));
    document.querySelectorAll("[data-language]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.language === state.language)));
    updateAutoControl();
    updateEffortControl();
    updatePluginControl();
    updatePluginAuthoringUi();
    updateFullscreenButton();
    updateAppearanceControls();
    updateEmbodimentLabel();
    updateGridButton();
    updateHistorySaveFeedbackLanguage();
    renderSnapshotList();
    renderConnectionLists();
    renderSearchTestStatuses();
    if (settings.searchTestBusy && settingsTestSearch) settingsTestSearch.textContent = t("settingsTestingSearch");
    updateNewCanvasDialog();
    renderCanvasHint(false);
    if (state.aiProgressEvent) setStatus(aiProgressText(state.aiProgressEvent),AI_PROGRESS_STATUS_KEYS[state.aiProgressEvent.phase]);
    else if (state.statusKey) setStatusKey(state.statusKey);
    updateSelectionToolbar();
    updateCanvasAgentLanguage();
    summonFX?.refreshText();
    positionAnimationControls();
    requestInteractionLayerRender();
    window.dispatchEvent(new CustomEvent("penecho:languagechange", { detail:{ language:state.language } }));
  }
  function updateAppearanceControls() {
    document.querySelectorAll(".studio-palette-option[data-studio-palette]").forEach((button) => {
      const selected = button.dataset.studioPalette === state.studioPalette;
      button.setAttribute("aria-checked", String(selected));
      button.classList.toggle("selected", selected);
    });
    document.querySelectorAll("[data-page-scale]").forEach((button) => {
      const selected = Math.abs(Number(button.dataset.pageScale) - state.pageScale) < 0.0001;
      button.setAttribute("aria-checked", String(selected));
      button.classList.toggle("selected", selected);
    });
  }
  function updateEmbodimentLabel() {
    const label = t("guideStudio");
    embodiment.setAttribute("aria-label", label);
    const orbLabel = state.busy ? t("stopAIRequest") : t("triggerAutoAI");
    aiOrb.setAttribute("aria-label", orbLabel);
    aiOrb.setAttribute("title", orbLabel);
  }
  function currentFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  async function enterDocumentFullscreen() {
    const root = document.documentElement;
    if (typeof root.requestFullscreen === "function") {
      try {
        await root.requestFullscreen({ navigationUI: "hide" });
        return;
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
      await root.requestFullscreen();
      return;
    }
    if (typeof root.webkitRequestFullscreen === "function") {
      await root.webkitRequestFullscreen();
      return;
    }
    throw new Error("Fullscreen is not supported in this browser");
  }
  async function exitDocumentFullscreen() {
    if (typeof document.exitFullscreen === "function") {
      await document.exitFullscreen();
      return;
    }
    if (typeof document.webkitExitFullscreen === "function") {
      await document.webkitExitFullscreen();
    }
  }
  function updateFullscreenButton() {
    const button = document.querySelector("#fullscreenBtn");
    if (!button) return;
    const active = Boolean(currentFullscreenElement());
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", t(active ? "exitFullscreen" : "fullscreen"));
    button.setAttribute("title", t(active ? "exitFullscreen" : "fullscreen"));
    document.body.classList.toggle("is-fullscreen", active);
  }
  function updateBatchActions() {
    const actions = document.querySelector("#batchActions");
    if (actions) actions.hidden = !state.pending?.items || state.pending.fading;
  }
  function updateGridButton() {
    const button = document.querySelector("#gridToggle"),
      visible = state.gridVisible,
      label = t(visible ? "gridOff" : "gridOn");
    button.disabled = false;
    for (const option of document.querySelectorAll("[data-grid-style]")) option.setAttribute("aria-pressed", String(option.dataset.gridStyle === (visible ? state.gridStyle : "none")));
    button.classList.toggle("active", visible);
    button.setAttribute("aria-pressed", String(visible));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }
  function applyTheme(theme) {
    const removedTheme = REMOVED_THEMES.has(theme),
      studioPalette = normalizeStudioPaletteForTheme(theme, state.studioPalette),
      studioPaletteChanged = studioPalette !== state.studioPalette;
    theme = normalizeTheme(theme);
    state.theme = theme;
    state.studioPalette = studioPalette;
    document.body.dataset.theme = theme;
    document.body.dataset.studioPalette = studioPalette;
    embodiment.dataset.theme = theme;
    localStorage.setItem("penecho-theme", theme);
    if (removedTheme || studioPaletteChanged) {
      localStorage.setItem("penecho-studio-palette", studioPalette);
      updateAppearanceControls();
    }
    updateEmbodimentLabel();
    updateGridButton();
    syncStudioWorkbench(theme);
    updatePaint();
    requestRender();
  }
  function applyStudioPalette(palette) {
    state.studioPalette = normalizeStudioPalette(palette);
    document.body.dataset.studioPalette = state.studioPalette;
    localStorage.setItem("penecho-studio-palette", state.studioPalette);
    updateAppearanceControls();
    updatePaint();
    requestRender();
  }
  function applyPageScale(scale) {
    window.PenEchoPageScale?.apply(scale);
  }
  window.addEventListener("penecho:page-scale-change", () => {
    state.pageScale = window.PenEchoPageScale.current();
    updateAppearanceControls();
    fit();
    window.dispatchEvent(new Event("resize"));
  });
  function setBusy(value, showThinking = true) {
    state.busy = Boolean(value);
    embodiment.classList.toggle("working", state.busy);
    embodiment.setAttribute("aria-busy", String(state.busy));
    if (state.busy) {
      revealAIOrb();
      if (showThinking) showSummon();
      else hideSummon();
    } else {
      hideSummon();
      scheduleAIOrbIdle();
      if (typeof resumeSmartSuggest === "function") resumeSmartSuggest();
    }
    updateEmbodimentLabel();
  }
  function canvasAgentNavigationPointerDidEnd(pointerId) {
    return state.canvasAgentNavigationPointerIds.delete(pointerId);
  }
  function setNavigating(value) {
    const now = performance.now();
    state.navigationDeadline = now + NAVIGATION_HINT_VISIBLE_MS;
    if (value) view.classList.add("is-navigating");
    if (!view.classList.contains("is-navigating")) return;
    if (state.navigationTimer) return;
    const hide = () => {
      const remaining = state.navigationDeadline - performance.now();
      if (remaining > 16) {
        state.navigationTimer = setTimeout(hide, remaining);
        return;
      }
      state.navigationTimer = 0;
      state.navigationDeadline = 0;
      view.classList.remove("is-navigating", "is-wheel-navigating");
      void window.PenEchoStudioNavigator?.flushMcpFollow?.();
    };
    state.navigationTimer = setTimeout(hide, NAVIGATION_HINT_VISIBLE_MS);
  }
  function wheelNavigating() {
    view.classList.add("is-wheel-navigating");
    setNavigating(true);
  }
  function setCanvasNavigationLocked(locked) {
    state.navigationLocked = Boolean(locked);
    state.panGesture = null;
    state.touchGesture = null;
    const label = t(state.navigationLocked ? "canvasUnlockNavigation" : "canvasLockNavigation");
    view.classList.toggle("navigation-locked", state.navigationLocked);
    canvasNavigationLock.classList.toggle("locked", state.navigationLocked);
    canvasNavigationLock.setAttribute("aria-pressed", String(state.navigationLocked));
    canvasNavigationLock.setAttribute("aria-label", label);
    canvasNavigationLock.setAttribute("title", label);
    syncWidgetHostStates();
    resetCanvasCursor();
    setNavigating(true);
  }
  function selectionAIRequest(selection = state.selection) {
    return selection?.aiRequest || null;
  }
  function selectionAIBusy(selection = state.selection) {
    return Boolean(selectionAIRequest(selection));
  }
  function selectionIsTypesetting(selection = state.selection) {
    return selectionAIRequest(selection)?.action === "normalize";
  }
  function selectionAIStatusKey(selection = state.selection) {
    return selectionIsTypesetting(selection) ? "selectionTypesetting" : "observing";
  }
  function requestSelectionAI(action, selection, packed, options = null) {
    if (!selection || selection.phase !== "active" || !packed) return false;
    const token = {}, returnToHand = state.mode === "select" && !state.viewMode;
    selection.aiRequest = { token, action };
    supersedeActiveAI("selection-scoped-action");
    // Callers with a captured source own its lifetime, including local fallback
    // commits after the model request settles.
    const inputSnapshot=options?.inputSnapshot || captureSelectionDirtyInput(selection);
    setStatusKey(selectionAIStatusKey(selection));
    updateSelectionToolbar();
    renderInteractionLayer();
    // onSettled always runs once, also when the request never started.
    const onSettled = typeof options?.onSettled === "function" ? options.onSettled : null;
    let settled = false, result = null;
    const request = requestAI(action, packed, {
      ...(options || {}), isolatedSelection: true, selection, selectionRequestToken: token, inputSnapshot,
      // The thinking frame follows the captured lasso, including saved ink
      // with no recent input and selections away from the latest strokes.
      thinkingBox: { ...packed.sourceRect },
      onSettled:outcome => { settled = true; result = outcome; onSettled?.(outcome); },
    }), generation = aiPreparationGeneration;
    request.finally(() => {
      if (!options?.inputSnapshot) releaseDirtyInput(inputSnapshot);
      if (selection.aiRequest?.token === token) selection.aiRequest = null;
      if (returnToHand && result?.completed && !result.superseded && state.mode === "select" && !state.viewMode
        && !selection.aiRequest && !state.pending && !state.pendingWidget && !state.drawing && !state.selectionGesture
        && (!state.selection || state.selection === selection)) setCanvasMode("hand");
      if (state.selection === selection) {
        updateSelectionToolbar();
        renderInteractionLayer();
      }
      if (onSettled && !settled) { settled = true; try { onSettled({ completed:false, superseded:generation !== aiPreparationGeneration, started:false }); } catch {} }
    });
    return true;
  }
  function invokeAIAction(action, options = null) {
    if (action === "auto" && !options?.fromSuggestBar && state.selection?.phase !== "active"
      && typeof exampleCanvasesRunCurrent === "function" && exampleCanvasesRunCurrent()) {
      return;
    }
    cancelWidgetRefinement("manual-action");
    clearTimeout(state.timer);
    state.timer = 0;
    if (state.selection?.phase === "active") {
      const selection = state.selection,
        packed = buildSelectionTypesetRequest(selection);
      if (!packed) return;
      requestSelectionAI(action, selection, packed, options);
      return;
    }
    supersedeActiveAI("manual-action");
    requestAI(action, null, { ...options, captureCurrentViewport: true });
  }
  const AI_ORB_IDLE_DELAY_MS = 5000;
  function revealAIOrb() {
    clearTimeout(state.aiOrbIdleTimer);
    state.aiOrbIdleTimer = 0;
    embodiment.classList.remove("idle-dim");
  }
  function scheduleAIOrbIdle() {
    revealAIOrb();
    if (state.busy) return;
    state.aiOrbIdleTimer = setTimeout(() => {
      state.aiOrbIdleTimer = 0;
      if (!state.busy) embodiment.classList.add("idle-dim");
    }, AI_ORB_IDLE_DELAY_MS);
  }
  function debug(event, details = {}) {
    const item = document.createElement("li");
    item.textContent = `${new Date().toLocaleTimeString()} ${event} ${JSON.stringify(details)}`;
    debugList.prepend(item);
    while (debugList.children.length > 30) debugList.lastChild.remove();
  }
  function rememberRequest(id) {
    if (!id) return;
    state.lastRequestId = id;
    debugRequest.textContent = `request: ${id}`;
  }
  const key = (x, y) => `${x},${y}`;
