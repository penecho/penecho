// The Canvas's settings: loaded, saved, painted.
  async function performCanvasSettingsLoad() {
    if (!canvasSettingsForm) return;
    void loadHostedModels();
    setSettingsStatus(t("settingsLoading"));
    try {
      await window.PenEchoLinkedDevice?.refresh({ ifNeeded:true });
      const connectionScope = aiConnectionScope();
      const response = await fetch("/api/settings", { headers:authenticatedApiHeaders(), signal:AbortSignal.timeout(12000) }), body = await response.json();
      if (!response.ok) throw new Error(body?.error || t("settingsLoadFailed"));
      if (connectionScope !== aiConnectionScope()) return;
      settings.connectionScope = connectionScope;
      settings.connections = Array.isArray(body.connections) ? body.connections : [];
      syncLocalConnectionSelection();
      settings.connectionLimit = Number(body.connectionLimit) || 10;
      settingsProvider.value = body.provider;
      settings.currentProvider = body.provider;
      fillApiEditor({ apiPreset:body.apiPreset, apiFormat:body.apiFormat, apiUrl:body.apiUrl, apiModel:body.apiModel });
      settingsApiKey.value = "";
      settingsApiSaved.dataset.saved = String(body.hasApiKey);
      settingsDeepSeekSearchApiKey.value = "";
      settingsTavilyApiKey.value = "";
      updateSearchSettingsState({ provider:body.deepSeekSearchProvider, deepseek:body.hasDeepSeekSearchApiKey === true, tavily:body.hasTavilyApiKey === true });
      canvasAgentSetSearchConfigured(body.webSearchAvailable === true);
      settings.cli = {
        "kimi-cli":{ model:body.kimiCliModel, path:body.kimiCliPath },
        "codex-cli":{ model:body.codexModel, path:body.codexPath },
        "claude-cli":{ model:body.claudeModel, path:body.claudePath },
      };
      settingsEffort.value = body.effort || defaultConnectionEffort(body.provider);
      updateSettingsEffortOptions();
      settingsMaxTokens.value = String(body.maxTokens);
      settingsAgentTurnLimit.value = String(body.canvasAgentTurnLimit);
      settingsTimeout.value = String(body.timeoutSeconds);
      settingsAutoDelay.value = String(body.autoDelaySeconds);
      settingsImageFormat.value = body.imageFormat;
      settingsTraceLimit.value = String(body.requestTraceLimit);
      settings.requestTrace = body.requestTrace === true;
      updateTraceToggle();
      updateSettingsProviderFields();
      renderConnectionLists();
      setSettingsStatus();
      routeStartupConnections(body);
    } catch (error) { setSettingsStatus(error?.message || t("settingsLoadFailed"), "error"); }
  }
  async function saveCanvasSettings(event) {
    event?.preventDefault();
    if (!canvasSettingsForm || !canvasSettingsForm.reportValidity()) return;
    setConnectionTestBusy(true);
    setSettingsStatus(t("settingsSaving"));
    try {
      const provider = settingsProvider.value, scope = settings.configurationMode, connectionPayload = connectionEditorPayload(), apiPreset = provider === "api" ? selectedApiPreset() : null,
        deepseekProviderChanged = scope === "search" && settingsDeepSeekSearchProvider.value !== settings.deepSeekSearchProvider,
        deepseekKeyChanged = scope === "search" && Boolean(settingsDeepSeekSearchApiKey.value.trim()),
        tavilyKeyChanged = scope === "search" && Boolean(settingsTavilyApiKey.value.trim()),
        searchNeedsNewSession = deepseekProviderChanged || (deepseekKeyChanged && !settings.hasDeepSeekSearchApiKey) || (tavilyKeyChanged && !settings.hasTavilyApiKey);
      const connectionScope = aiConnectionScope();
      const endpoint = scope === "api" ? "/api/settings/connections" : "/api/settings", payload = scope === "api" ? { action:"save", id:settings.editingConnectionId, connection:connectionPayload } : scope === "search" ? {
        scope, deepSeekSearchProvider:settingsDeepSeekSearchProvider.value, deepseekSearchApiKey:settingsDeepSeekSearchApiKey.value, tavilyApiKey:settingsTavilyApiKey.value,
      } : {
        scope, provider, apiFormat:apiPreset?.format || settingsApiFormat.value, apiPreset:apiPreset ? `${apiPreset.family}-${apiPreset.region}-${apiPreset.service}` : "", apiUrl:settingsApiUrl.value, apiModel:settingsApiModel.value,
        apiKey:settingsApiKey.value, effort:settingsEffort.value, maxTokens:Number(settingsMaxTokens.value), canvasAgentTurnLimit:Number(settingsAgentTurnLimit.value), timeoutSeconds:Number(settingsTimeout.value),
        autoDelaySeconds:Number(settingsAutoDelay.value), imageFormat:settingsImageFormat.value,
        requestTrace:settings.requestTrace, requestTraceLimit:Number(settingsTraceLimit.value),
      };
      const response = await fetch(endpoint, {
        method:"POST",
        headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify(payload),
      }), body = await response.json();
      if (!response.ok) throw new Error(body?.error || t("settingsLoadFailed"));
      if (settingsApiKey.value.trim()) settingsApiSaved.dataset.saved = "true";
      settingsApiKey.value = "";
      if (scope === "api") {
        if (connectionScope !== aiConnectionScope()) return;
        settings.connectionScope = connectionScope;
        settings.connections = body.connections || settings.connections;
        syncLocalConnectionSelection();
        renderConnectionLists();
        if (body.savedId === selectedAiConnectionId()) {
          const selected=settings.connections.find(connection=>connection.id===body.savedId);
          canvasAgentConnectionDidChange(true,selected?.provider || "");
        }
        hideConnectionEditor();
        setConnectionStatus(t("settingsConnectionSaved"), "success");
      } else if (scope === "search") {
        settingsDeepSeekSearchApiKey.value = "";
        settingsTavilyApiKey.value = "";
        updateSearchSettingsState({ provider:body.deepSeekSearchProvider, deepseek:body.hasDeepSeekSearchApiKey === true, tavily:body.hasTavilyApiKey === true });
        canvasAgentSearchConfigurationDidChange(body.webSearchAvailable === true, searchNeedsNewSession);
        setSettingsStatus(t("settingsSearchSaved"), "success");
      } else setSettingsStatus(t("settingsSystemSaved"), "success");
    } catch (error) { setSettingsStatus(error?.message || t("settingsLoadFailed"), "error"); }
    finally { setConnectionTestBusy(false); }
  }
  async function updateConnection(action, id) {
    setConnectionStatus(t("settingsSaving"));
    const connectionScope = aiConnectionScope();
    try {
      const response = await fetch("/api/settings/connections", { method:"POST", headers:authenticatedApiHeaders({ "Content-Type":"application/json" }), body:JSON.stringify({ action, id }) }), body = await response.json();
      if (!response.ok) throw new Error(body?.error || t("settingsLoadFailed"));
      if (connectionScope !== aiConnectionScope()) return;
      settings.connectionScope = connectionScope;
      settings.connections = body.connections || [];
      syncLocalConnectionSelection();
      renderConnectionLists();
      const nextId=selectedAiConnectionId(),nextConnection=settings.connections.find(connection=>connection.id===nextId);
      canvasAgentConnectionDidChange(false,nextConnection?.provider || "");
      setConnectionStatus(t(action === "delete" ? "settingsConnectionDeleted" : "settingsConnectionActivated"), "success");
    } catch (error) { setConnectionStatus(error?.message || t("settingsLoadFailed"), "error"); }
  }
  function handleConnectionAction(event) {
    const button = event.target.closest("button[data-connection-activate],button[data-connection-edit],button[data-connection-delete]");
    if (!button) return;
    if (button.dataset.connectionActivate) {
      const id = button.dataset.connectionActivate,
        closeAfterActivation = settingsConnectionQuickList?.contains(button) === true || document.getElementById("settingsHostedList")?.contains(button) === true;
      if (!allAiConnections().some(connection => connection.id === id)) return;
      storeAiConnectionSelection(id);
      syncLocalConnectionSelection();
      renderConnectionLists();
      canvasAgentConnectionDidChange(false,allAiConnections().find(connection=>connection.id===id)?.provider || "");
      setConnectionStatus(t("settingsConnectionActivated"), "success");
      if (closeAfterActivation) closeSettings();
      return;
    }
    const connection = settings.connections.find(item => item.id === button.dataset.connectionEdit || item.id === button.dataset.connectionDelete);
    if (!connection) return;
    if (button.dataset.connectionEdit) fillConnectionEditor(connection);
    else if (window.confirm(t("settingsDeleteConfirm"))) void updateConnection("delete", connection.id);
  }
  function selectSettingsPage(page, { focus = false } = {}) {
    if (!settingsPanel) return false;
    // Global AI configuration lives on the Projects page. Save this Canvas and retain its return address.
    const projectsPage = page === "connections" ? "#providers" : page === "canvas-ai" ? "#agents/canvas" : "";
    if (projectsPage && projectLinesLocal()) {
      settings.leaving = true;
      try {
        sessionStorage.setItem("penecho-settings-return", JSON.stringify({
          url: location.pathname + location.search + location.hash,
          label: document.querySelector("#canvasDocumentNameLabel")?.textContent?.trim() || "Canvas",
        }));
      } catch {}
      closeSettings(false);
      // In the shell this page stays under Settings, so its own panel opens again afterwards.
      projectLinesLeave(`/projects.html${projectsPage}`).then(() => { if (projectLinesInShell) settings.leaving = false; }, (error) => { settings.leaving = false; setStatus(String(error?.message || error)); });
      return false;
    }
    // Cloud/guest Canvases retain their model picker when Projects settings navigation is unavailable.
    if (page === "canvas-ai") page = "canvas";
    const tabs = [...settingsPanel.querySelectorAll("[data-settings-page-target]")],
      pages = [...settingsPanel.querySelectorAll("[data-settings-page]")],
      available = new Set(pages.map((node) => node.dataset.settingsPage)),
      nextPage = available.has(page) ? page : "appearance",
      pageChanged = settings.activePage !== nextPage;
    settings.activePage = nextPage;
    if (nextPage === "mcp") { void mcpRefreshSettings(); window.PenEchoMcpSettings?.open(); }
    tabs.forEach((tab) => {
      const selected = tab.dataset.settingsPageTarget === settings.activePage;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus({ preventScroll:true });
    });
    pages.forEach((node) => {
      const selected = node.dataset.settingsPage === settings.activePage;
      node.classList.toggle("active", selected);
      node.hidden = !selected;
      if (selected && pageChanged) node.scrollTop = 0;
    });
    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("penecho:settings-page", { detail:{ page:settings.activePage } }));
    return true;
  }
  function handleSettingsNavigationKeydown(event) {
    const current = event.target.closest("[data-settings-page-target]");
    if (!current || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return false;
    const tabs = [...settingsPanel.querySelectorAll("[data-settings-page-target]")];
    let index = tabs.indexOf(current);
    if (event.key === "Home") index = 0;
    else if (event.key === "End") index = tabs.length - 1;
    else index = (index + (event.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    selectSettingsPage(tabs[index]?.dataset.settingsPageTarget, { focus:true });
    return true;
  }
  function updateSettingsPanel() {
    if (!settingsPanel) return;
    selectSettingsPage(settings.activePage);
    settingsAutoToggle.classList.toggle("on", state.autoPreference);
    settingsAutoToggle.setAttribute("aria-checked", String(state.autoPreference));
    settingsCanvasHintsToggle.classList.toggle("on", state.canvasHintsEnabled);
    settingsCanvasHintsToggle.setAttribute("aria-checked", String(state.canvasHintsEnabled));
    summonToggle.classList.toggle("on", state.summonEnabled);
    summonToggle.setAttribute("aria-checked", String(state.summonEnabled));
    settingsWidgetShadowToggle.classList.toggle("on", state.widgetShadowEnabled);
    settingsWidgetShadowToggle.setAttribute("aria-checked", String(state.widgetShadowEnabled));
    document.querySelector("#aiFont").value = state.aiFont;
    syncAiColorControls();
    const illustrationStyle = document.querySelector("#illustrationStyle");
    if (illustrationStyle) illustrationStyle.value = state.illustrationStyle;
    const illustrationBackground = document.querySelector("#illustrationBackground");
    if (illustrationBackground) illustrationBackground.value = state.illustrationBackground;
    wireCanvasAiSettingsUi();
    if (typeof renderCanvasAiSelector === "function") renderCanvasAiSelector();
    void loadCanvasSettings();
  }
  function wireCanvasAiSettingsUi() {
    if (!settingsPanel || settingsPanel.dataset.canvasAiWired === "true") return;
    settingsPanel.dataset.canvasAiWired = "true";
    const select = document.getElementById("settingsCanvasAiSelect");
    select?.addEventListener("change", () => {
      const id = select.value;
      if (!id || !allAiConnections().some(connection => connection.id === id)) return;
      storeAiConnectionSelection(id);
      syncLocalConnectionSelection();
      renderConnectionLists();
      const chosen = allAiConnections().find(connection => connection.id === id);
      canvasAgentConnectionDidChange(false, chosen?.provider || "");
      setConnectionStatus(t("settingsConnectionActivated"), "success");
    });
    const which = document.getElementById("settingsCanvasWhichAi");
    which?.addEventListener("click", (event) => {
      const card = event.target.closest("button[data-settings-page-jump]");
      if (!card) return;
      selectSettingsPage(card.dataset.settingsPageJump, { focus:true });
    });
    const aiColor = document.getElementById("settingsAiColor");
    aiColor?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-ai-color]");
      if (button) setAiColor(button.dataset.aiColor);
    });
    document.getElementById("settingsAiColorCustom")?.addEventListener("change", (event) => setAiColor(event.target.value));
    window.addEventListener("storage", (event) => {
      if (!event.key) return;
      if (event.key === "penecho-summon-enabled") setSummonEnabled(event.newValue !== "false");
      else if (event.key === AI_FONT_STORAGE_KEY) setAiFont(event.newValue);
      else if (event.key === AI_COLOR_STORAGE_KEY) setAiColor(event.newValue);
      else if (event.key === ILLUSTRATION_STYLE_STORAGE_KEY) setIllustrationStyle(event.newValue);
      else if (event.key === ILLUSTRATION_BACKGROUND_STORAGE_KEY) setIllustrationBackground(event.newValue);
      else if (event.key === "penecho-canvas-hints-enabled") setCanvasHintsEnabled(event.newValue !== "false");
      else if (event.key === "penecho-widget-shadow") setWidgetShadowEnabled(event.newValue === "true");
      else if (event.key === "penecho-auto-ai") setAutoEnabled(event.newValue !== "false", false);
      else if (event.key === "penecho-language") {
        const next = event.newValue === "zh" ? "zh" : "en";
        if (next !== state.language) { state.language = next; applyLanguage(); }
      }
      else if (event.key.startsWith(AI_CONNECTION_STORAGE_KEY)) { renderConnectionLists(); syncLocalConnectionSelection(); }
    });
  }
  // Settings on the Projects page write this browser's storage, and a Canvas kept open beside them never loads again. This reads what
  // the page reads when it starts, and applies what is different now. A Canvas in the Projects shell calls it when Settings closes
  // and each time a Canvas opens (project-lines-bridge.js).
  function applySettingsFromStorage() {
    const stored = key => { try { return localStorage.getItem(key); } catch { return null; } }, on = (key, missing) => { const value = stored(key); return value === null ? missing : value === "true"; };
    const language = stored("penecho-language");
    if (["en", "zh"].includes(language) && language !== state.language) { state.language = language; applyLanguage(); }
    window.PenEchoPageScale?.syncFromStorage();
    const grid = loadCanvasGridPreference();
    if (grid.visible !== state.gridVisible || grid.style !== state.gridStyle) {
      state.gridVisible = grid.visible;
      state.gridStyle = grid.style;
      updateGridButton();
      requestRender();
    }
    setWheelZoom(on("penecho-wheel-zoom", false), false);
    const delayText = stored("penecho-auto-delay-ms"), delay = delayText === null ? NaN : Number(delayText);
    if (Number.isFinite(delay) && delay >= 0 && delay <= 10000 && delay !== state.autoDelayMs) { state.autoDelayMs = delay; updateAutoControl(); }
    if (on("penecho-auto-ai", true) !== state.autoPreference) setAutoEnabled(!state.autoPreference);
    if (on("penecho-summon-enabled", true) !== state.summonEnabled) setSummonEnabled(!state.summonEnabled);
    if ((stored("penecho-canvas-hints-enabled") !== "false") !== state.canvasHintsEnabled) setCanvasHintsEnabled(!state.canvasHintsEnabled);
    if (on("penecho-widget-shadow", false) !== state.widgetShadowEnabled) setWidgetShadowEnabled(!state.widgetShadowEnabled);
    const font = stored(AI_FONT_STORAGE_KEY), aiColor = normalizeAiColor(stored(AI_COLOR_STORAGE_KEY)), style = stored(ILLUSTRATION_STYLE_STORAGE_KEY), background = stored(ILLUSTRATION_BACKGROUND_STORAGE_KEY);
    if (normalizeAiFont(font) !== state.aiFont) setAiFont(font);
    if (aiColor && aiColor !== state.aiColor) setAiColor(aiColor);
    if (PenEchoIllustrationStyle.normalize(style) !== state.illustrationStyle) setIllustrationStyle(style);
    if (PenEchoIllustrationStyle.normalizeBackground(background) !== state.illustrationBackground) setIllustrationBackground(background);
    const effort = normalizeToolbarReasoningEffort(stored("penecho-ai-effort"));
    if (effort && effort !== state.reasoningEffort) { state.reasoningEffort = effort; updateEffortControl(); }
    if ((stored(SMART_SUGGEST_STORAGE_KEY) === "true") !== smartSuggest.enabled) setSmartSuggestEnabled(!smartSuggest.enabled);
    const pen = penIntelStoredSettings();
    for (const name of ["gestures", "stepCheck"]) if ((pen[name] !== false) !== penIntelSetting(name)) setPenIntelSetting(name, pen[name] !== false);
    void mcpSyncWakeLock();
    mcpRenderSettings();
    if (typeof keyboardShortcutLoadBindings === "function") {
      keyboardShortcutBindings = keyboardShortcutLoadBindings();
      keyboardShortcutRecordingId = "";
      renderKeyboardShortcuts();
    }
    // The model Canvas AI answers with, and the keys and sign-in it is picked from.
    renderConnectionLists();
    syncLocalConnectionSelection();
    canvasAgentConnectionDidChange();
    window.PenEchoExamples?.refresh?.();
    void loadCanvasSettings();
  }
  window.PenEchoOpenSettingsPage = (page = "canvas") => {
    if (typeof window.projectLinesOpenSettings === "function" && window.projectLinesOpenSettings(page)) return;
    if (page === "canvas") selectSettingsPage("canvas");
    else if (page) settings.activePage = page;
    if (!openSettings()) selectSettingsPage(page);
    else selectSettingsPage(page);
  };
  function openSettings() {
    if (settings.open || settings.leaving || !settingsLayer) return false;
    hideAutoDelayControl();
    hideEffortControl();
    hidePluginControl();
    settings.open = true;
    settings.restoreFocus = document.activeElement?.isConnected && document.activeElement !== document.body ? document.activeElement : settingsButton;
    settingsLayer.hidden = false;
    settingsLayer.setAttribute("aria-hidden", "false");
    settingsButton.setAttribute("aria-expanded", "true");
    updateSettingsPanel();
    if (!hostedSettings.models.length && !hostedSettings.loading && window.PENECHO_CONFIG?.runtime === "cloud") void loadHostedModels();
    requestAnimationFrame(() => settingsPanel.focus({ preventScroll: true }));
    return true;
  }
  function closeSettings(restore = true) {
    if (!settings.open) return false;
    const restoreTarget = restore && settings.restoreFocus?.isConnected ? settings.restoreFocus : settingsButton;
    if (settingsLayer.contains(document.activeElement)) restoreTarget?.focus({ preventScroll:true });
    settings.open = false;
    settingsLayer.hidden = true;
    settingsLayer.setAttribute("aria-hidden", "true");
    settingsButton.setAttribute("aria-expanded", "false");
    if (restore && document.activeElement !== restoreTarget) requestAnimationFrame(() => restoreTarget?.focus({ preventScroll:true }));
    settings.restoreFocus = null;
    return true;
  }
  function setSummonEnabled(enabled) {
    state.summonEnabled = Boolean(enabled);
    localStorage.setItem("penecho-summon-enabled", String(state.summonEnabled));
    if (!state.summonEnabled) hideSummon();
    updateSettingsPanel();
  }
  function setAiFont(value) {
    state.aiFont = normalizeAiFont(value);
    localStorage.setItem(AI_FONT_STORAGE_KEY, state.aiFont);
    document.querySelector("#aiFont").value = state.aiFont;
  }
  function syncAiColorControls() {
    const control = document.querySelector("#settingsAiColor");
    if (!control) return;
    control.querySelectorAll("[data-ai-color]").forEach((button) => {
      const active = button.dataset.aiColor === state.aiColor;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
    });
    const custom = control.querySelector("[data-ai-color-custom]");
    if (custom) custom.value = state.aiColor;
  }
  function setAiColor(value) {
    const color = normalizeAiColor(value);
    if (!color) return false;
    state.aiColor = color;
    try { localStorage.setItem(AI_COLOR_STORAGE_KEY, color); } catch {}
    syncAiColorControls();
    return true;
  }
  // Selects the look of sketch illustrations (Canvas AI, Agent and Widget Refine).
  function setIllustrationStyle(value) {
    state.illustrationStyle = PenEchoIllustrationStyle.normalize(value);
    try { localStorage.setItem(ILLUSTRATION_STYLE_STORAGE_KEY, state.illustrationStyle); } catch {}
    const select = document.querySelector("#illustrationStyle");
    if (select) select.value = state.illustrationStyle;
  }
  // Auto adds a fitting scene only when none was drawn; None illustrates only the drawing.
  function setIllustrationBackground(value) {
    state.illustrationBackground = PenEchoIllustrationStyle.normalizeBackground(value);
    try { localStorage.setItem(ILLUSTRATION_BACKGROUND_STORAGE_KEY, state.illustrationBackground); } catch {}
    const select = document.querySelector("#illustrationBackground");
    if (select) select.value = state.illustrationBackground;
  }
  function setCanvasHintsEnabled(enabled) {
    state.canvasHintsEnabled = Boolean(enabled);
    localStorage.setItem("penecho-canvas-hints-enabled", String(state.canvasHintsEnabled));
    settingsCanvasHintsToggle.classList.toggle("on", state.canvasHintsEnabled);
    settingsCanvasHintsToggle.setAttribute("aria-checked", String(state.canvasHintsEnabled));
    syncCanvasHintVisibility();
  }
  function setWidgetShadowEnabled(enabled) {
    state.widgetShadowEnabled = Boolean(enabled);
    localStorage.setItem("penecho-widget-shadow", String(state.widgetShadowEnabled));
    view.classList.toggle("widget-shadows", state.widgetShadowEnabled);
    settingsWidgetShadowToggle.classList.toggle("on", state.widgetShadowEnabled);
    settingsWidgetShadowToggle.setAttribute("aria-checked", String(state.widgetShadowEnabled));
    requestRender();
  }
  function maybeStartOnboarding() {
    if (window.PENECHO_CONFIG?.runtime === "viewer" || settings.open) return false;
    // Only the small first-use Canvas AI hint remains.
    maybeShowCanvasHint();
  }
  // ---------- The one hint on a new install ----------
  // "new" from the first start of a new install until Got it or the first stroke, then "done". Someone who used an earlier version never gets it.
  const CANVAS_HINT_STORAGE_KEY = "penecho-canvas-ai-hint";
  try { if (!localStorage.getItem(CANVAS_HINT_STORAGE_KEY) && !usedEarlierVersion()) localStorage.setItem(CANVAS_HINT_STORAGE_KEY, "new"); } catch { /* No hint, then. */ }
  const canvasAiHint = document.querySelector("#canvasAiHint");
  function canvasHintDue() {
    try { return localStorage.getItem(CANVAS_HINT_STORAGE_KEY) === "new"; } catch { return false; }
  }
  function placeCanvasHint() {
    if (!canvasAiHint || canvasAiHint.hidden) return;
    const button = [document.querySelector("#aiToolbarRun"), document.querySelector("#aiOrb")].find(element => element?.getClientRects().length),
      at = button && pageLayoutRect(button), card = pageLayoutRect(canvasAiHint), style = runtimeElementStyle(canvasAiHint, "canvas-ai-hint");
    if (!at || !card) { canvasAiHint.hidden = true; return; }
    const viewport = canvasOverlayViewport(), left = Math.max(viewport.left + 8, Math.min(at.right - card.width, viewport.left + viewport.width - card.width - 8));
    // Above the button, or under it where the button sits near the top (the floating AI button on a phone).
    const below = at.top - card.height - 12 < viewport.top + 64;
    canvasAiHint.classList.toggle("below", below);
    style?.setProperty("left", `${Math.round(left)}px`);
    style?.setProperty("top", `${Math.round(below ? at.bottom + 12 : at.top - card.height - 12)}px`);
    style?.setProperty("--canvas-ai-hint-arrow", `${Math.round(Math.max(14, Math.min(card.width - 26, at.left + at.width / 2 - left - 6)))}px`);
  }
  function maybeShowCanvasHint() {
    const config = window.PENECHO_CONFIG || {};
    if (!canvasAiHint || !canvasHintDue() || config.runtime === "viewer" || config.browserDraftId || CANVAS_COMPANION_REQUESTED || state.viewMode) return false;
    canvasAiHint.hidden = false;
    placeCanvasHint();
    return !canvasAiHint.hidden;
  }
  function doneCanvasHint() {
    if (canvasAiHint) canvasAiHint.hidden = true;
    try { if (canvasHintDue()) localStorage.setItem(CANVAS_HINT_STORAGE_KEY, "done"); } catch { /* It may show once more. */ }
  }
  if (canvasAiHint) {
    document.querySelector("#canvasAiHintDone")?.addEventListener("click", doneCanvasHint);
    // The first stroke on the Canvas puts it away for good.
    document.querySelector("#viewport")?.addEventListener("pointerdown", () => { if (!canvasAiHint.hidden) doneCanvasHint(); }, true);
    window.addEventListener("resize", placeCanvasHint);
  }
  function autoDelayText() {
    const seconds = state.autoDelayMs / 1000;
    return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(1)));
  }
