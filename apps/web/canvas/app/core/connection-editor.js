// Changing and testing a connection.
  function renderConnectionLists() {
    if (!settingsConnectionList || !settingsConnectionQuickList) return;
    settingsConnectionList.replaceChildren();
    settingsConnectionQuickList.replaceChildren();
    document.getElementById("settingsLocalConnectionsEmpty").hidden = settings.connections.length > 0;
    for (const connection of settings.connections) {
      const quick = document.createElement("button"), quickMark = document.createElement("span"), quickCopy = document.createElement("span"), quickName = document.createElement("strong"), quickSummary = document.createElement("small");
      quick.type = "button";
      peChoice(quick);
      quick.className = `settings-connection-quick${connection.active ? " active" : ""}`;
      quick.dataset.connectionActivate = connection.id;
      quick.setAttribute("aria-pressed", String(connection.active));
      quickMark.setAttribute("aria-hidden", "true");
      quickMark.textContent = connection.active ? "✓" : "";
      quickName.textContent = connectionTitle(connection);
      quickSummary.textContent = connectionSummary(connection);
      quickCopy.append(quickName, quickSummary);
      quick.append(quickMark, quickCopy);
      settingsConnectionQuickList.append(quick);

      const item = document.createElement("article"), copy = document.createElement("div"), title = document.createElement("div"), name = document.createElement("strong"), summary = document.createElement("p"), actions = document.createElement("div"),
        editing = settings.editingConnectionId === connection.id;
      item.className = `settings-connection-item${editing ? " editing" : ""}`;
      copy.className = "settings-connection-copy";
      title.className = "settings-connection-title";
      name.textContent = connectionTitle(connection);
      title.append(name);
      if (connection.active) {
        const badge = document.createElement("span");
        badge.className = "settings-connection-badge";
        badge.textContent = t("settingsActive");
        title.append(badge);
      }
      summary.textContent = connectionSummary(connection);
      copy.append(title, summary);
      actions.className = "settings-connection-actions";
      if (!connection.active) {
        const use = document.createElement("button");
        use.type = "button";
        peButton(use, "secondary", "compact");
        use.dataset.connectionActivate = connection.id;
        use.textContent = t("settingsUse");
        actions.append(use);
      }
      const edit = document.createElement("button");
      edit.type = "button";
      peButton(edit, "secondary", "compact");
      edit.dataset.connectionEdit = connection.id;
      edit.textContent = t("settingsEdit");
      actions.append(edit);
      if (connection.removable) {
        const remove = document.createElement("button");
        remove.type = "button";
        peButton(remove, "danger", "compact");
        remove.className = "danger";
        remove.dataset.connectionDelete = connection.id;
        remove.textContent = t("settingsDelete");
        actions.append(remove);
      }
      item.append(copy, actions);
      settingsConnectionList.append(item);
    }
    connectionLimitText.textContent = t("settingsConnectionCount").replace("{count}", String(settings.connections.length)).replace("{limit}", String(settings.connectionLimit));
    settingsAddConnection.disabled = settings.connections.length >= settings.connectionLimit;
    renderHostedModels();
  }
  function fillConnectionEditor(connection = null) {
    settings.editingConnectionId = connection?.id || null;
    const provider = connection?.provider || "api";
    settingsProvider.value = provider;
    settings.currentProvider = provider;
    fillApiEditor(connection || { apiFormat:API_DEFAULTS.openai.format, apiUrl:API_DEFAULTS.openai.url, apiModel:API_DEFAULTS.openai.model });
    settingsApiKey.value = "";
    settingsApiSaved.dataset.saved = String(connection?.hasApiKey === true);
    settings.cli[provider] = { model:connection?.cliModel || "", path:connection?.cliPath || provider.replace("-cli", "") };
    settingsEffort.value = connection?.effort || defaultConnectionEffort(provider);
    updateSettingsEffortOptions();
    canvasSettingsForm.dataset.editorHidden = "false";
    updateSettingsProviderFields();
    renderConnectionLists();
    setSettingsStatus();
    requestAnimationFrame(() => {
      const heading = canvasSettingsForm.querySelector("#settingsApiHeading");
      if (heading && configurationBody) {
        const top = configurationBody.scrollTop + heading.getBoundingClientRect().top - configurationBody.getBoundingClientRect().top - 8;
        configurationBody.scrollTo({ top, behavior:"instant" });
      }
      settingsProvider.focus({ preventScroll:true });
    });
  }
  function hideConnectionEditor() {
    settings.editingConnectionId = null;
    canvasSettingsForm.dataset.editorHidden = "true";
    settingsApiKey.value = "";
    hideSettingsEffortOptions();
    hideApiModelOptions();
    renderConnectionLists();
    setSettingsStatus();
  }
  function setSettingsStatus(message = "", kind = "") {
    if (!settingsSaveStatus) return;
    settingsSaveStatus.textContent = message;
    settingsSaveStatus.className = `settings-save-status${kind ? ` ${kind}` : ""}`;
  }
  function connectionEditorPayload({ forModelDiscovery = false } = {}) {
    const provider = settingsProvider.value;
    if (provider !== "api") settings.cli[provider] = { model:settingsCliModel.value, path:settingsCliPath.value };
    const apiPreset = provider === "api" ? selectedApiPreset() : null;
    const route = !forModelDiscovery && apiPreset && PenEchoApiPresets.isOpenCode(apiPreset.id) && settingsApiModel.value.trim()
      ? PenEchoApiPresets.route({ apiPreset:apiPreset.id, apiUrl:settingsApiUrl.value, apiModel:settingsApiModel.value }) : null;
    return {
      provider, apiFormat:route?.apiFormat || apiPreset?.format || settingsApiFormat.value, apiPreset:apiPreset ? `${apiPreset.family}-${apiPreset.region}-${apiPreset.service}` : "", apiUrl:route?.apiUrl || settingsApiUrl.value, apiModel:settingsApiModel.value,
      apiKey:settingsApiKey.value, effort:settingsEffort.value,
      cliModel:provider === "api" ? "" : settingsCliModel.value, cliPath:provider === "api" ? "" : settingsCliPath.value,
    };
  }
  function connectionModelDiscoverySignature() {
    const connection = connectionEditorPayload({ forModelDiscovery:true });
    return JSON.stringify([settings.editingConnectionId || "", connection.provider, connection.apiFormat, connection.apiUrl, connection.apiKey, connection.apiPreset]);
  }
  function updateConnectionModelFetchState() {
    if (!settingsFetchModels) return;
    const api = settingsProvider?.value === "api" && settings.configurationMode === "api";
    settingsFetchModels.disabled = settings.connectionActionBusy || settings.fetchingApiModels || !api;
    settingsFetchModels.setAttribute("aria-busy", String(settings.fetchingApiModels && api));
    settingsFetchModelsLabel.textContent = settings.fetchingApiModels && api ? t("settingsFetchingModels") : t("settingsFetchModels");
  }
  function setConnectionTestBusy(busy) {
    settings.connectionActionBusy = busy;
    settingsTestConnection.disabled = busy;
    if (settingsTestSearch) settingsTestSearch.disabled = busy;
    settingsSaveButton.disabled = busy;
    settingsInstallCli.disabled = busy;
    if (settingsCliCopyCommand) settingsCliCopyCommand.disabled = busy;
    updateConnectionModelFetchState();
  }
  function showCliInstaller(provider, visible, repair = false) {
    settingsInstallCli.hidden = !visible || !window.penechoDesktop?.installCli || !["kimi-cli", "codex-cli", "claude-cli"].includes(provider);
    settingsInstallCli.dataset.provider = settingsInstallCli.hidden ? "" : provider;
    settingsInstallCli.textContent = t(repair ? "settingsRepairCli" : "settingsInstallCli");
  }
  function cliStatusLabel(status) {
    return status?.label || ({ "kimi-cli":"Kimi Code", "codex-cli":"Codex CLI", "claude-cli":"Claude Code" }[status?.provider] || "CLI");
  }
  function showCliCommand(command) {
    settingsCliCommand.textContent = command || "";
    settingsCliCommandRow.hidden = !command;
  }
  function renderCanvasCliStatus(status) {
    if (!settingsCliStatus || !status?.provider || settingsProvider.value !== status.provider) return;
    const label = cliStatusLabel(status), version = status.version ? ` · ${status.version}` : "";
    settings.cliStatuses[status.provider] = status;
    settingsCliStatus.hidden = false;
    settingsCliStatus.dataset.state = status.state || "repair_required";
    if (status.executable) {
      settingsCliPath.value = status.executable;
      settings.cli[status.provider] = { model:settingsCliModel.value, path:status.executable };
    }
    if (status.state === "ready") {
      settingsCliStatusTitle.textContent = t("settingsCliReady").replace("{provider}", label);
      settingsCliStatusDetail.textContent = t("settingsCliReadyDetail")
        .replace("{source}", t(status.source === "managed" ? "settingsCliManaged" : "settingsCliSystem"))
        .replace("{version}", version);
      if (status.authenticationDeferred) settingsCliStatusDetail.textContent += ` ${t("settingsCliKimiAuthDeferred")}`;
      showCliCommand("");
      showCliInstaller("", false);
    } else if (status.state === "auth_required") {
      settingsCliStatusTitle.textContent = t("settingsCliAuthRequired").replace("{provider}", label);
      settingsCliStatusDetail.textContent = t("settingsCliAuthRequiredDetail");
      showCliCommand(status.loginCommand);
      showCliInstaller("", false);
    } else if (status.state === "missing") {
      settingsCliStatusTitle.textContent = t("settingsCliMissing").replace("{provider}", label);
      settingsCliStatusDetail.textContent = t("settingsCliMissingDetail");
      showCliCommand(status.installCommand);
      showCliInstaller(status.provider, true);
    } else if (status.state === "checking") {
      settingsCliStatusTitle.textContent = t("settingsCliChecking");
      settingsCliStatusDetail.textContent = t("settingsCliCheckingDetail");
      showCliCommand("");
      showCliInstaller("", false);
    } else {
      settingsCliStatusTitle.textContent = t("settingsCliRepairRequired").replace("{provider}", label);
      settingsCliStatusDetail.textContent = t("settingsCliRepairRequiredDetail");
      showCliCommand(status.installCommand);
      showCliInstaller(status.provider, true, true);
    }
  }
  async function inspectCanvasCli(provider) {
    if (!provider?.endsWith("-cli")) return;
    const generation = ++settings.cliInspectionGeneration;
    renderCanvasCliStatus({ provider, state:"checking" });
    try {
      const response = await fetch("/api/settings/connections/inspect-cli", {
        method:"POST", headers:authenticatedApiHeaders({ "Content-Type":"application/json" }), body:JSON.stringify({ provider }),
      }), body = await response.json();
      if (!response.ok) throw new Error(body?.error || t("settingsCliInspectionFailed"));
      if (generation !== settings.cliInspectionGeneration || settingsProvider.value !== provider) return;
      renderCanvasCliStatus(body.status);
    } catch (error) {
      if (generation !== settings.cliInspectionGeneration || settingsProvider.value !== provider) return;
      settingsCliStatus.dataset.state = "repair_required";
      settingsCliStatusTitle.textContent = t("settingsCliInspectionFailed");
      settingsCliStatusDetail.textContent = error?.message || t("settingsConnectionTestFailed");
      showCliInstaller("", false);
    }
  }
  async function copyCanvasCliCommand() {
    const command = settingsCliCommand?.textContent || "";
    if (!command) return;
    const copied = await writeClipboardText(command);
    setSettingsStatus(t(copied ? "settingsCliCommandCopied" : "copyFailed"), copied ? "success" : "error");
  }
  async function testCanvasConnection() {
    if (!canvasSettingsForm || !canvasSettingsForm.reportValidity()) return;
    setConnectionTestBusy(true);
    showCliInstaller("", false);
    setSettingsStatus(t("settingsTestingConnection"));
    try {
      const connection = connectionEditorPayload(), response = await fetch("/api/settings/connections/test", {
        method:"POST", headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify({ id:settings.editingConnectionId, connection }),
      }), body = await response.json();
      if (!response.ok) {
        const failedProvider = body?.provider || connection.provider;
        if (["missing", "auth_required"].includes(body?.cliState) && failedProvider?.endsWith("-cli")) {
          const previous = settings.cliStatuses[failedProvider] || {}, status = { ...previous, provider:failedProvider, state:body.cliState, loginCommand:body.loginCommand || previous.loginCommand };
          if (body.cliState === "missing" && !status.installCommand) void inspectCanvasCli(failedProvider);
          else renderCanvasCliStatus(status);
        } else showCliInstaller(failedProvider, body?.installable === true);
        throw new Error([body?.error, body?.guidance].filter(Boolean).join(" ") || t("settingsConnectionTestFailed"));
      }
      setSettingsStatus(body?.message || t("settingsConnectionTestPassed"), "success");
    } catch (error) { setSettingsStatus(error?.message || t("settingsConnectionTestFailed"), "error"); }
    finally { setConnectionTestBusy(false); }
  }
  function normalizeFetchedApiModels(models) {
    if (!Array.isArray(models) || models.length > (PenEchoApiPresets.forFamily(settingsApiFormat?.value) ? PenEchoApiPresets.maxModels : 256)) throw new Error(t("settingsModelFetchFailed"));
    if (models.some(model => typeof model !== "string")) throw new Error(t("settingsModelFetchFailed"));
    const values = models.map(model => model.trim());
    if (values.some(model => model.length > 200 || /[\r\n\0]/.test(model)) || new Set(values).size !== values.length) throw new Error(t("settingsModelFetchFailed"));
    return [...new Set(values)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  }
  async function fetchConnectionModels() {
    if (settingsFetchModels?.disabled || settingsProvider.value !== "api") return;
    if (![settingsApiFormat, settingsApiUrl, settingsApiKey].every(control => control.checkValidity())) return;
    const connection = connectionEditorPayload({ forModelDiscovery:true }), requestSignature = connectionModelDiscoverySignature();
    setConnectionTestBusy(true);
    settings.fetchingApiModels = true;
    updateConnectionModelFetchState();
    hideApiModelOptions();
    setSettingsStatus(t("settingsFetchingModels"));
    try {
      const response = await fetch("/api/settings/connections/models", {
        method:"POST", headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify({ id:settings.editingConnectionId, connection }),
      });
      let body = null;
      try { body = await response.json(); } catch {}
      if (!response.ok) throw new Error(body?.error || t("settingsModelFetchFailed"));
      if (requestSignature !== connectionModelDiscoverySignature()) {
        setSettingsStatus();
        return;
      }
      settings.fetchedApiModels = normalizeFetchedApiModels(body?.models);
      updateApiModelChoices();
      if (!settingsApiModel.value.trim() && settings.fetchedApiModels.length) settingsApiModel.value = settings.fetchedApiModels[0];
      updateApiModelSelection();
      showApiModelOptions();
      settingsApiModel.focus({ preventScroll:true });
      setSettingsStatus(t(PenEchoApiPresets.forFamily(settingsApiFormat.value) ? "settingsPresetModelsFetched" : "settingsModelsFetched").replace("{count}", String(settings.fetchedApiModels.length)), "success");
    } catch (error) {
      hideApiModelOptions();
      setSettingsStatus(error?.message || t("settingsModelFetchFailed"), "error");
    } finally {
      settings.fetchingApiModels = false;
      setConnectionTestBusy(false);
    }
  }
  async function installCanvasCli() {
    const provider = settingsInstallCli.dataset.provider;
    if (!window.penechoDesktop?.installCli || !provider) return;
    setConnectionTestBusy(true);
    setSettingsStatus(t("settingsInstallingCli"));
    try {
      const result = await window.penechoDesktop.installCli(provider);
      if (!result?.ok) throw new Error(result?.error || t("settingsCliInstallFailed"));
      settingsCliPath.value = result.executable;
      settings.cli[provider] = { model:settingsCliModel.value, path:result.executable };
      if (result.status) renderCanvasCliStatus(result.status);
      else await inspectCanvasCli(provider);
      if ((result.status || settings.cliStatuses[provider])?.state === "auth_required") {
        setSettingsStatus(t("settingsCliAuthRequiredDetail"));
        setConnectionTestBusy(false);
        return;
      }
      setSettingsStatus(t("settingsCliInstalled"), "success");
    } catch (error) {
      setSettingsStatus(`${error?.message || t("settingsCliInstallFailed")} ${t("settingsCliManualFallback")}`, "error");
      setConnectionTestBusy(false);
      return;
    }
    setConnectionTestBusy(false);
    await testCanvasConnection();
  }
  function updateTraceToggle() {
    if (!settingsTraceToggle) return;
    settingsTraceToggle.classList.toggle("on", settings.requestTrace);
    settingsTraceToggle.setAttribute("aria-checked", String(settings.requestTrace));
  }
  function searchTestConfigured(provider) {
    if (provider === "duckduckgo") return true;
    if (provider === "flash") return Boolean(settingsDeepSeekSearchApiKey?.value.trim() || settings.hasDeepSeekSearchApiKey);
    return Boolean(settingsTavilyApiKey?.value.trim() || settings.hasTavilyApiKey);
  }
  function searchTestStatusCopy(result) {
    const state = result?.state || "request_failed", key = {
      available:"settingsSearchTestAvailable",
      not_configured:"settingsSearchTestNotConfigured",
      region_access_required:"settingsSearchTestRegionAccessRequired",
      http_error:"settingsSearchTestHttpError",
      no_results:"settingsSearchTestNoResults",
      request_failed:"settingsSearchTestRequestFailed",
      timeout:"settingsSearchTestTimeout",
      not_tested:"settingsSearchTestNotTested",
      testing:"settingsSearchTestTesting",
    }[state] || "settingsSearchTestRequestFailed";
    return { state, key, text:t(key).replace("{status}", String(result?.httpStatus || "—")) };
  }
  function renderSearchTestStatuses(results = settings.searchTestResults, testing = false) {
    if (!settingsSearchTestResults) return;
    if (Array.isArray(results)) settings.searchTestResults = results;
    const byProvider = new Map((Array.isArray(results) ? results : []).map(result => [result?.id, result]));
    const provider = settingsDeepSeekSearchProvider?.value === "opencode-go" ? "opencode-go" : "deepseek-official",
      providerLabel = t(provider === "opencode-go" ? "settingsDeepSeekSearchProviderOpenCodeGo" : "settingsDeepSeekSearchProviderOfficial");
    if (settingsSearchTestFlashLabel) settingsSearchTestFlashLabel.textContent = t("settingsSearchTestFlashLabel").replace("{provider}", providerLabel);
    for (const row of settingsSearchTestResults.querySelectorAll("[data-search-test-provider]")) {
      const id=row.dataset.searchTestProvider, configured=searchTestConfigured(id), result=byProvider.get(id), status=result || { state:configured ? testing ? "testing" : "not_tested" : "not_configured" }, copy=searchTestStatusCopy(status), output=row.querySelector("output");
      if (!output) continue;
      output.dataset.state = copy.state;
      output.dataset.i18n = copy.key;
      output.textContent = copy.text;
    }
  }
  function resetSearchTestStatuses() {
    settings.searchTestGeneration += 1;
    settings.searchTestResults = null;
    renderSearchTestStatuses();
  }
  function setSearchTestBusy(busy) {
    settings.searchTestBusy = busy;
    setConnectionTestBusy(busy);
    settingsSearchTestResults?.setAttribute("aria-busy", String(busy));
    if (settingsTestSearch) settingsTestSearch.textContent = t(busy ? "settingsTestingSearch" : "settingsTestSearch");
  }
  async function testCanvasSearch() {
    if (!settingsTestSearch || settings.searchTestBusy) return;
    const generation=++settings.searchTestGeneration;
    setSearchTestBusy(true);
    renderSearchTestStatuses(null, true);
    setSettingsStatus(t("settingsTestingSearch"));
    try {
      const response=await fetch("/api/settings/search/test",{
        method:"POST",headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify({ deepSeekSearchProvider:settingsDeepSeekSearchProvider.value, deepseekSearchApiKey:settingsDeepSeekSearchApiKey.value, tavilyApiKey:settingsTavilyApiKey.value }),
      });
      let body=null;
      try { body=await response.json(); } catch {}
      if (!response.ok || !Array.isArray(body?.results)) throw new Error(body?.error || t("settingsSearchTestFailed"));
      if (generation !== settings.searchTestGeneration) return;
      renderSearchTestStatuses(body.results);
      setSettingsStatus(t("settingsSearchTestComplete"), "success");
    } catch(error) {
      if (generation !== settings.searchTestGeneration) return;
      const failed=["flash","tavily","duckduckgo"].map(id=>({ id, state:searchTestConfigured(id)?"request_failed":"not_configured" }));
      renderSearchTestStatuses(failed);
      setSettingsStatus(error?.message || t("settingsSearchTestFailed"), "error");
    } finally { setSearchTestBusy(false); }
  }
  function updateSearchSettingsState({ provider=settings.deepSeekSearchProvider, deepseek=settings.hasDeepSeekSearchApiKey, tavily=settings.hasTavilyApiKey } = {}) {
    settings.deepSeekSearchProvider = ["deepseek-official", "opencode-go"].includes(provider) ? provider : "deepseek-official";
    settings.hasDeepSeekSearchApiKey = Boolean(deepseek);
    settings.hasTavilyApiKey = Boolean(tavily);
    if (settingsDeepSeekSearchProvider) settingsDeepSeekSearchProvider.value = settings.deepSeekSearchProvider;
    updateDeepSeekSearchProviderNotice();
    if (settingsDeepSeekSearchSaved) settingsDeepSeekSearchSaved.hidden = !settings.hasDeepSeekSearchApiKey;
    if (settingsDeepSeekSearchApiKey) settingsDeepSeekSearchApiKey.placeholder = t(settings.hasDeepSeekSearchApiKey ? "settingsDeepSeekSearchApiKeySavedPlaceholder" : "settingsDeepSeekSearchApiKey");
    if (settingsTavilySaved) settingsTavilySaved.hidden = !settings.hasTavilyApiKey;
    if (settingsTavilyApiKey) settingsTavilyApiKey.placeholder = t(settings.hasTavilyApiKey ? "settingsTavilyApiKeySavedPlaceholder" : "settingsTavilyApiKey");
    if (settingsSearchEntryStatus) {
      const key = settings.hasDeepSeekSearchApiKey && settings.hasTavilyApiKey ? "settingsSearchAllReady" : settings.hasDeepSeekSearchApiKey ? "settingsSearchDeepSeekReady" : settings.hasTavilyApiKey ? "settingsSearchTavilyReady" : "settingsSearchNotConfigured";
      settingsSearchEntryStatus.dataset.i18n = key;
      settingsSearchEntryStatus.textContent = t(key);
    }
    resetSearchTestStatuses();
  }
  function updateDeepSeekSearchProviderNotice() {
    if (settingsOpenCodeGoSearchSetup) settingsOpenCodeGoSearchSetup.hidden = settingsDeepSeekSearchProvider?.value !== "opencode-go";
  }
  function loadCanvasSettings() {
    if (settings.configurationLoad) return settings.configurationLoad;
    settings.configurationLoad = performCanvasSettingsLoad().finally(() => { settings.configurationLoad = null; });
    return settings.configurationLoad;
  }
  function routeStartupConnections(body) {
    if (settings.startupConnectionsChecked) return;
    settings.startupConnectionsChecked = true;
    if (window.PENECHO_CONFIG?.runtime === "cloud" || window.PENECHO_CONFIG?.runtime === "viewer") return;
    if (body.openConnections === true) {
      selectSettingsPage("connections");
      openSettings();
    }
  }
