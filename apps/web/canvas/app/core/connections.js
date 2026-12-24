// The connection to a model.
  function openConfiguration(mode, restoreTarget = null) {
    if (window.PENECHO_CONFIG?.browserCanvasEditing && window.PENECHO_CONFIG?.linkedDeviceOnline !== true) return false;
    if (!configurationLayer || !canvasSettingsForm) return false;
    closeSettings(false);
    settings.configurationMode = mode;
    settings.configurationRestoreFocus = restoreTarget || (mode === "api" ? settingsOpenApi : mode === "search" ? settingsOpenSearch : settingsOpenSystem);
    configurationTitle.textContent = t(mode === "api" ? "settingsApiDialogTitle" : mode === "search" ? "settingsSearchDialogTitle" : "settingsSystemDialogTitle");
    configurationSubtitle.textContent = t(mode === "api" ? "settingsApiDialogSubtitle" : mode === "search" ? "settingsSearchDialogSubtitle" : "settingsSystemDialogSubtitle");
    setConfigurationSection(canvasSettingsForm.querySelector(".settings-api-group"), mode === "api");
    setConfigurationSection(canvasSettingsForm.querySelector(".settings-system-group"), mode === "system");
    setConfigurationSection(canvasSettingsForm.querySelector(".settings-search-group"), mode === "search");
    connectionManager.hidden = mode !== "api";
    canvasSettingsForm.dataset.editorHidden = String(mode === "api");
    settingsEditorCancel.hidden = mode !== "api";
    settingsTestConnection.hidden = mode !== "api";
    settingsTestSearch.hidden = mode !== "search";
    settingsInstallCli.hidden = true;
    settingsSaveButton.textContent = t(mode === "api" ? "settingsSaveConnection" : mode === "search" ? "settingsSaveSearch" : "settingsSave");
    canvasSettingsForm.hidden = false;
    configurationLayer.hidden = false;
    configurationLayer.setAttribute("aria-hidden", "false");
    setSettingsStatus();
    void loadCanvasSettings();
    requestAnimationFrame(() => configurationPanel.focus({ preventScroll:true }));
    return true;
  }
  function closeConfiguration(restore = true) {
    if (!settings.configurationMode) return false;
    const restoreFocus = settings.configurationRestoreFocus,
      restoreTarget = focusTargetAvailableOutsideLayer(configurationLayer, restoreFocus) ? restoreFocus : settingsButton;
    settings.configurationMode = "";
    settings.configurationRestoreFocus = null;
    hideSettingsEffortOptions();
    hideLayerWithoutRetainedFocus(configurationLayer, restore ? restoreTarget : settingsButton, settingsButton);
    canvasSettingsForm.hidden = true;
    if (restore && document.activeElement !== restoreTarget) requestAnimationFrame(() => restoreTarget?.focus({ preventScroll:true }));
    return true;
  }
  function updateSettingsProviderFields() {
    const provider = settingsProvider?.value || "api", api = provider === "api";
    if (settings.currentProvider !== "api" && settings.currentProvider !== provider) settings.cli[settings.currentProvider] = { model:settingsCliModel.value, path:settingsCliPath.value };
    settings.currentProvider = provider;
    settingsApiFields.hidden = !api;
    settingsCliFields.hidden = api;
    settingsKimiCliRecommendation.hidden = provider !== "kimi-cli";
    for (const control of settingsApiFields.querySelectorAll("input, select")) control.disabled = !api || settings.configurationMode !== "api";
    for (const control of settingsCliFields.querySelectorAll("input, select")) control.disabled = api || settings.configurationMode !== "api";
    clearFetchedApiModels();
    settingsApiSaved.hidden = !api || settingsApiSaved.dataset.saved !== "true";
    updateConnectionModelFetchState();
    showCliInstaller("", false);
    if (!api) {
      const values = settings.cli[provider] || {};
      settingsCliModel.value = values.model || "";
      settingsCliPath.value = values.path || ({ "kimi-cli":"kimi", "codex-cli":"codex", "claude-cli":"claude" }[provider] || "");
      void inspectCanvasCli(provider);
    } else if (settingsCliStatus) {
      settingsCliStatus.hidden = true;
    }
    updateApiPresetFields(false);
  }
  function defaultConnectionEffort(provider = settingsProvider?.value || "api") {
    return "medium";
  }
  function updateSettingsEffortOptions() {
    const selected = settingsEffort.value.trim();
    settingsEffortOptions?.querySelectorAll("[data-effort-value]").forEach((option) => option.setAttribute("aria-selected", String(option.dataset.effortValue === selected)));
  }
  function hideSettingsEffortOptions() {
    if (!settingsEffortOptions) return;
    settingsEffortOptions.hidden = true;
    settingsEffort.setAttribute("aria-expanded", "false");
    settingsEffortToggle?.setAttribute("aria-expanded", "false");
  }
  function showSettingsEffortOptions() {
    if (!settingsEffortOptions || settingsEffort.disabled || settingsEffortToggle?.disabled) return;
    updateSettingsEffortOptions();
    settingsEffortOptions.hidden = false;
    settingsEffort.setAttribute("aria-expanded", "true");
    settingsEffortToggle?.setAttribute("aria-expanded", "true");
  }
  function chooseSettingsEffort(value) {
    settingsEffort.value = String(value || "");
    updateSettingsEffortOptions();
    hideSettingsEffortOptions();
    settingsEffort.focus({ preventScroll:true });
  }
  function handleSettingsEffortKeydown(event) {
    if (event.key === "Escape") {
      if (settingsEffortOptions?.hidden) return;
      event.preventDefault();
      hideSettingsEffortOptions();
      return;
    }
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    showSettingsEffortOptions();
    const options = [...settingsEffortOptions.querySelectorAll("[data-effort-value]")], selected = options.find(option => option.getAttribute("aria-selected") === "true");
    (selected || options[0])?.focus({ preventScroll:true });
  }
  function handleSettingsEffortOptionKeydown(event) {
    const option = event.target.closest("[data-effort-value]");
    if (!option) return;
    const options = [...settingsEffortOptions.querySelectorAll("[data-effort-value]")], index = options.indexOf(option);
    if (event.key === "Escape") {
      event.preventDefault();
      hideSettingsEffortOptions();
      settingsEffort.focus({ preventScroll:true });
      return;
    }
    const next = event.key === "ArrowDown" ? options[(index + 1) % options.length] : event.key === "ArrowUp" ? options[(index - 1 + options.length) % options.length] : event.key === "Home" ? options[0] : event.key === "End" ? options.at(-1) : null;
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll:true });
  }
  function selectDefaultConnectionEffort() {
    settingsEffort.value = defaultConnectionEffort();
    updateSettingsEffortOptions();
  }
  function apiPresetForConnection(connection = {}) {
    if (connection.apiPreset && API_PRESETS[connection.apiPreset]) return [connection.apiPreset, API_PRESETS[connection.apiPreset]];
    const url = String(connection.apiUrl || "").trim().replace(/\/+$/, ""), format = String(connection.apiFormat || "").trim().toLowerCase();
    return Object.entries(API_PRESETS).find(([id, preset]) => !PenEchoApiPresets.get(id) && preset.url === url && (!format || preset.format === format)) || null;
  }
  function selectedApiPreset() {
    const family = settingsApiFormat?.value || "openai";
    return PenEchoApiPresets.forFamily(family) || API_PRESETS[`${family}-${settingsApiRegion?.value || "global"}-${settingsApiService?.value || "api"}`] || null;
  }
  function updateKimiSignup() {
    if (!settingsKimiSignup || !settingsKimiSignupLink) return;
    const isKimi = settingsApiFormat?.value === "kimi";
    settingsKimiSignup.hidden = !isKimi;
    if (!isKimi) return;
    const service = settingsApiService?.value === "coding" ? "coding" : "api",
      destination = service === "coding" ? KIMI_SIGNUP.coding : KIMI_SIGNUP.api[settingsApiRegion?.value === "china" ? "china" : "global"];
    settingsKimiSignupLink.href = destination.url;
    settingsKimiSignupLink.dataset.i18n = destination.label;
    settingsKimiSignupLink.textContent = t(destination.label);
  }
  function apiModelSuggestions() {
    const presets = API_MODELS[settingsApiFormat?.value || "openai"] || [], presetValues = new Set(presets);
    return [...new Set([...presets, ...settings.fetchedApiModels.filter(model => !presetValues.has(model))])];
  }
  function updateApiModelChoices() {
    if (!settingsApiModelPresets) return;
    const models = apiModelSuggestions();
    settingsApiModelPresets.replaceChildren(...models.map(model => {
      const option = document.createElement("option");
      option.value = model;
      return option;
    }));
    settingsApiModelOptions?.replaceChildren(...models.map(model => {
      const option = document.createElement("button");
      option.type = "button";
      option.role = "option";
      peButton(option, "menu-item", "");
      option.dataset.apiModelValue = model;
      option.textContent = model;
      return option;
    }));
    updateApiModelSelection();
  }
  function updateApiModelSelection() {
    const selected = settingsApiModel?.value.trim() || "";
    settingsApiModelOptions?.querySelectorAll("[data-api-model-value]").forEach(option => option.setAttribute("aria-selected", String(option.dataset.apiModelValue === selected)));
  }
  function clearFetchedApiModels() {
    settings.fetchedApiModels = [];
    hideApiModelOptions();
    updateApiModelChoices();
  }
  function hideApiModelOptions() {
    if (!settingsApiModelOptions) return;
    settingsApiModelOptions.hidden = true;
    settingsApiModel?.setAttribute("aria-expanded", "false");
  }
  function showApiModelOptions() {
    if (!settingsApiModelOptions || settingsApiModel?.disabled || !settingsApiModelOptions.firstElementChild) return;
    updateApiModelSelection();
    settingsApiModelOptions.hidden = false;
    settingsApiModel.setAttribute("aria-expanded", "true");
  }
  function chooseApiModel(value) {
    settingsApiModel.value = String(value || "");
    updateApiModelSelection();
    hideApiModelOptions();
    settingsApiModel.focus({ preventScroll:true });
  }
  function handleApiModelKeydown(event) {
    if (event.key === "Escape") {
      if (settingsApiModelOptions?.hidden) return;
      event.preventDefault();
      hideApiModelOptions();
      return;
    }
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    showApiModelOptions();
    const options = [...settingsApiModelOptions.querySelectorAll("[data-api-model-value]")], selected = options.find(option => option.getAttribute("aria-selected") === "true");
    (selected || options[0])?.focus({ preventScroll:true });
  }
  function handleApiModelOptionKeydown(event) {
    const option = event.target.closest("[data-api-model-value]");
    if (!option) return;
    const options = [...settingsApiModelOptions.querySelectorAll("[data-api-model-value]")], index = options.indexOf(option);
    if (event.key === "Escape") {
      event.preventDefault();
      hideApiModelOptions();
      settingsApiModel.focus({ preventScroll:true });
      return;
    }
    const next = event.key === "ArrowDown" ? options[(index + 1) % options.length] : event.key === "ArrowUp" ? options[(index - 1 + options.length) % options.length] : event.key === "Home" ? options[0] : event.key === "End" ? options.at(-1) : null;
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll:true });
  }
  function updateApiPresetFields(applyDefaults = false, resetModel = false) {
    if (!settingsApiFormat || !settingsApiPresetFields) return;
    const family = settingsApiFormat.value, presetFamily = family === "kimi" || family === "minimax",
      enabled = presetFamily && settingsProvider?.value === "api" && settings.configurationMode === "api";
    settingsApiPresetFields.hidden = !presetFamily;
    for (const control of settingsApiPresetFields.querySelectorAll("select")) control.disabled = !enabled;
    const additional = PenEchoApiPresets.forFamily(family), hint = document.getElementById("settingsApiPresetHint");
    settingsApiModel.readOnly = false;
    settingsApiModel.placeholder = additional ? t("settingsPresetModelPlaceholder") : "gpt-5.6-sol";
    if (hint) {
      hint.hidden = !additional;
      hint.textContent = additional ? t(PenEchoApiPresets.isOpenCode(additional.id) ? "settingsOpenCodePresetHelp" : family.startsWith("qwen-") ? "settingsQwenPresetHelp" : "settingsPresetHelp") : "";
    }
    updateKimiSignup();
    if (resetModel) clearFetchedApiModels();
    updateApiModelChoices();
    const defaults = selectedApiPreset() || API_DEFAULTS[family];
    if (!applyDefaults || !defaults) return;
    settingsApiUrl.value = defaults.url;
    if (resetModel || !settingsApiModel.value.trim()) settingsApiModel.value = defaults.model;
  }
  function fillApiEditor(connection = {}) {
    const matched = apiPresetForConnection(connection), preset = matched?.[1] || null;
    settings.fetchedApiModels = [];
    hideApiModelOptions();
    settingsApiFormat.value = preset?.family || (connection.apiFormat === "anthropic" ? "anthropic" : "openai");
    settingsApiRegion.value = preset?.region || "global";
    settingsApiService.value = preset?.service || "api";
    updateApiPresetFields(false);
    settingsApiUrl.value = PenEchoApiPresets.editorUrl(connection) || API_DEFAULTS[connection.apiFormat === "anthropic" ? "anthropic" : "openai"].url;
    settingsApiModel.value = connection.apiModel || "";
  }
  function connectionProviderLabel(connection) {
    return { "kimi-cli":"Kimi CLI", "codex-cli":"Codex CLI", "claude-cli":"Claude CLI" }[connection.provider] || connection.provider;
  }
  function connectionTitle(connection) {
    const title = connection.provider === "api" ? connection.apiModel || "API" : connection.cliModel || t("settingsCliDefaultModel");
    return connection.hosted ? `☁️ ${title}` : title;
  }
  function connectionSummary(connection) {
    return connection.provider === "api" ? connection.apiUrl || "" : connectionProviderLabel(connection);
  }
  function setConnectionStatus(message = "", kind = "") {
    if (!settingsConnectionStatus) return;
    settingsConnectionStatus.textContent = message;
    settingsConnectionStatus.className = `settings-save-status${kind ? ` ${kind}` : ""}`;
  }
