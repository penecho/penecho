// Auto, effort and the small windows of the toolbar.
  function updateAutoControl() {
    const button = document.querySelector("#auto"),
      badge = document.querySelector("#autoDelayBadge"),
      range = document.querySelector("#autoDelayRange"),
      value = document.querySelector("#autoDelayValue"),
      pausedInHand = state.mode === "hand" && state.auto;
    button.classList.toggle("active", state.auto);
    button.setAttribute("aria-pressed", String(state.auto));
    button.disabled = false;
    button.setAttribute("aria-disabled", "false");
    button.dataset.paused = pausedInHand ? "hand" : "false";
    const autoLabel = document.querySelector("#autoLabel");
    if (autoLabel) autoLabel.textContent = t(state.auto ? "aiModeAuto" : "aiModeManual");
    if (badge) {
      badge.hidden = !state.auto;
      badge.disabled = false;
      badge.setAttribute("aria-disabled", "false");
      badge.textContent = state.auto ? t("aiModeAutoDelay").replace("{delay}", autoDelayText()) : "";
    }
    const autoTitle = pausedInHand
      ? `${t("autoEnabled").replace("{delay}", autoDelayText())} · ${t("handAutoAIManual")}`
      : t(state.auto ? "autoEnabled" : "autoAI").replace("{delay}", autoDelayText());
    button.setAttribute("title", autoTitle);
    button.setAttribute("aria-label", autoTitle);
    range.value = String(state.autoDelayMs / 1000);
    value.textContent = `${autoDelayText()} s`;
    const delaySelect = document.querySelector("#settingsCanvasAutoDelay");
    if (delaySelect) {
      const seconds = String(state.autoDelayMs / 1000);
      if (![...delaySelect.options].some(option => option.value === seconds)) delaySelect.add(new Option(`${seconds} s`, seconds));
      delaySelect.value = seconds;
    }
    if (settingsAutoToggle) {
      settingsAutoToggle.classList.toggle("on", state.autoPreference);
      settingsAutoToggle.setAttribute("aria-checked", String(state.autoPreference));
    }
  }
  function positionToolbarPopover(controlSelector, popoverSelector, options) {
    options ||= {};
    const control = document.querySelector(controlSelector),
      popover = document.querySelector(popoverSelector),
      host = document.querySelector(".topbar"),
      toolbar = host?.querySelector(".toolbar");
    if (!control || !popover || !host || popover.hidden) return;
    if (popover.parentElement !== host) host.append(popover);
    const controlRect = control.getBoundingClientRect(),
      hostRect = host.getBoundingClientRect(),
      toolbarRect = toolbar?.getBoundingClientRect(),
      anchorBottom = document.body.classList.contains("studio-toolbar-two-row") && toolbarRect
        ? Math.max(controlRect.bottom, toolbarRect.bottom)
        : controlRect.bottom,
      scaleX = host.offsetWidth > 0 && hostRect.width > 0 ? hostRect.width / host.offsetWidth : 1,
      scaleY = host.offsetHeight > 0 && hostRect.height > 0 ? hostRect.height / host.offsetHeight : scaleX,
      inset = 6,
      popoverStyle = runtimeElementStyle(popover, `toolbar-popover-${popover.id}`);
    popover.classList.add("toolbar-anchored-popover");
    if (document.body.dataset.shellDockLayout === "left-rail") {
      const rail = control.closest(".primary-tools, #aiToolsSection") || control,
        railRect = rail.getBoundingClientRect(),
        gap = Number(options.gap) || 10,
        popW = popover.offsetWidth || 0,
        popH = popover.offsetHeight || 0,
        minTop = (hostRect.bottom - hostRect.top) / scaleY + 8,
        maxTop = Math.max(minTop, window.innerHeight / scaleY - popH - 12),
        desiredLeft = (railRect.right - hostRect.left) / scaleX + gap,
        maxLeft = Math.max(inset, host.offsetWidth - popW - inset),
        desiredTop = (controlRect.top + controlRect.height / 2 - hostRect.top) / scaleY - popH / 2;
      popoverStyle?.setProperty("left", `${Math.max(inset, Math.min(desiredLeft, maxLeft))}px`);
      popoverStyle?.setProperty("top", `${Math.max(minTop, Math.min(desiredTop, maxTop))}px`);
      return;
    }
    const controlLeft = (controlRect.left - hostRect.left) / scaleX,
      controlWidth = controlRect.width / scaleX,
      desiredLeft = options.align === "center" ? controlLeft + (controlWidth - popover.offsetWidth) / 2 : controlLeft,
      // A popover of the Canvas AI bar ends at the bar's right edge, so it never goes under a panel beside the bar.
      bar = control.closest("#aiToolsSection")?.getBoundingClientRect(),
      maxLeft = Math.max(inset, Math.min(host.offsetWidth - popover.offsetWidth - inset, bar ? (bar.right - hostRect.left) / scaleX - popover.offsetWidth : Infinity));
    popoverStyle?.setProperty("left", `${Math.max(inset, Math.min(desiredLeft, maxLeft))}px`);
    popoverStyle?.setProperty("top", `${(anchorBottom - hostRect.top) / scaleY + (Number(options.gap) || 8)}px`);
  }
  function positionOpenToolbarPopovers() {
    positionToolbarPopover("#autoControl", "#autoDelayPopover");
    positionToolbarPopover("#effortControl", "#effortPopover");
    positionToolbarPopover("#eraserToolControl", "#eraserToolMenu", { align:"center", gap:6 });
    positionToolbarPopover('[data-color-control="ink"]', "#inkColorPopover", { align:"center", gap:6 });
  }
  function updateEffortControl() {
    state.reasoningEffort = normalizeToolbarReasoningEffort(state.reasoningEffort) || "config";
    const control = document.querySelector("#effortControl"),
      button = document.querySelector("#aiEffortButton"),
      label = document.querySelector("#aiEffortLabel"),
      fullLabel = label.querySelector(".effort-label-full"),
      shortLabel = label.querySelector(".effort-label-short"),
      customInput = document.querySelector("#aiEffortCustomInput"),
      defaultEffort = activeModelDefaultEffort(),
      defaultEffortName = effortLevelLabel(defaultEffort),
      defaultEffortShort = effortLevelLabel(defaultEffort, { short:true }),
      levelKey = { config:"effortConfigured", none:"effortNone", minimal:"effortMinimal", low:"effortLow", medium:"effortMedium", high:"effortHigh", xhigh:"effortXhigh", max:"effortMaximum" }[state.reasoningEffort],
      level = state.reasoningEffort === "config" && defaultEffortShort
        ? defaultEffortShort
        : levelKey ? t({ config:"effortConfiguredShort", medium:"effortMediumShort" }[state.reasoningEffort] || levelKey) : state.reasoningEffort,
      shortLevel = state.reasoningEffort === "config" && defaultEffortShort
        ? defaultEffortShort
        : levelKey ? t({ config:"effortConfiguredShort", medium:"effortMediumShort" }[state.reasoningEffort] || levelKey) : state.reasoningEffort,
      text = t("reasoningEffortDisplay").replace("{level}", level),
      titleText = state.reasoningEffort === "config" && defaultEffortName
        ? t("reasoningEffortDisplay").replace("{level}", t("effortConfiguredDefault").replace("{level}", defaultEffortName))
        : text;
    fullLabel.textContent = text;
    shortLabel.textContent = shortLevel;
    button.setAttribute("aria-label", titleText);
    button.setAttribute("title", titleText);
    button.setAttribute("aria-expanded", String(!document.querySelector("#effortPopover").hidden));
    control.dataset.effort = state.reasoningEffort === "config" && defaultEffort ? defaultEffort : state.reasoningEffort;
    const bars = document.querySelector("#effortBars");
    if (bars) {
      const effective = control.dataset.effort || "medium";
      bars.dataset.level = effective === "none"
        ? "none"
        : ["high", "xhigh", "max"].includes(effective)
          ? "high"
          : ["minimal", "low"].includes(effective) ? "low" : "medium";
    }
    if (customInput && document.activeElement !== customInput) customInput.value = levelKey ? "" : state.reasoningEffort;
    document.querySelectorAll("#effortOptions .effort-option").forEach((option) => {
      const optionKey = { config:"effortConfigured", none:"effortNone", minimal:"effortMinimal", low:"effortLow", medium:"effortMedium", high:"effortHigh", xhigh:"effortXhigh", max:"effortMaximum" }[option.dataset.effort] || "effortConfigured";
      option.querySelector("[data-effort-label]").textContent = option.dataset.effort === "config" && defaultEffortName
        ? t("effortConfiguredDefault").replace("{level}", defaultEffortName)
        : t(optionKey);
      option.setAttribute("aria-selected", String(option.dataset.effort === state.reasoningEffort));
      option.classList.toggle("active", option.dataset.effort === state.reasoningEffort);
    });
    if (typeof canvasAgentScheduleToolbarLayout === "function") canvasAgentScheduleToolbarLayout();
  }
  function hideAutoDelayControl() {
    clearTimeout(state.autoPopoverTimer);
    state.autoPopoverTimer = 0;
    // Every Canvas pointerdown closes these: when they are closed already, touch nothing, so a pen-down restyles nothing.
    const popover = document.querySelector("#autoDelayPopover");
    if (popover.hidden) return;
    popover.hidden = true;
    document.querySelector("#auto").setAttribute("aria-expanded", "false");
    document.querySelector("#autoDelayBadge")?.setAttribute("aria-expanded", "false");
  }
  function keepAutoDelayControlOpen() {
    clearTimeout(state.autoPopoverTimer);
    state.autoPopoverTimer = setTimeout(hideAutoDelayControl, 5000);
  }
  function showAutoDelayControl() {
    document.querySelector("#autoDelayPopover").hidden = false;
    document.querySelector("#auto").setAttribute("aria-expanded", "true");
    document.querySelector("#autoDelayBadge")?.setAttribute("aria-expanded", "true");
    positionToolbarPopover("#autoControl", "#autoDelayPopover");
    requestAnimationFrame(positionOpenToolbarPopovers);
    keepAutoDelayControlOpen();
  }
  function hideEffortControl() {
    clearTimeout(state.effortPopoverTimer);
    state.effortPopoverTimer = 0;
    // Every Canvas pointerdown closes these: when they are closed already, touch nothing, so a pen-down restyles nothing.
    const popover = document.querySelector("#effortPopover");
    if (popover.hidden) return;
    popover.hidden = true;
    document.querySelector("#aiEffortButton").setAttribute("aria-expanded", "false");
    document.querySelector("#aiEffortCustomInput")?.setAttribute("aria-expanded", "false");
  }
  function keepEffortControlOpen() {
    clearTimeout(state.effortPopoverTimer);
    state.effortPopoverTimer = setTimeout(hideEffortControl, 5000);
  }
  function showEffortControl() {
    document.querySelector("#effortPopover").hidden = false;
    document.querySelector("#aiEffortButton").setAttribute("aria-expanded", "true");
    document.querySelector("#aiEffortCustomInput")?.setAttribute("aria-expanded", "true");
    updateEffortControl();
    positionToolbarPopover("#effortControl", "#effortPopover");
    requestAnimationFrame(positionOpenToolbarPopovers);
    keepEffortControlOpen();
  }
  function pluginEnabled(pluginId) {
    return pluginId === "general" || state.plugins[pluginId] === true;
  }
  function diagramRuntime() {
    return window.PENECHO_DIAGRAM_RUNTIME || null;
  }
  function canonicalStoredDiagramFormat(value) {
    const format = String(value || "").trim().toLowerCase();
    return DIAGRAM_SOURCE_FORMATS.has(format) ? format : "";
  }
  function diagramSourceFits(value) {
    return typeof value === "string" && value.trim() && new TextEncoder().encode(value).length <= MAX_DIAGRAM_SOURCE_BYTES;
  }
  function loadDiagramRuntime() {
    if (diagramRuntime()) return Promise.resolve(diagramRuntime());
    if (diagramRuntimePromise) return diagramRuntimePromise;
    diagramRuntimePromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "plugins/flowchart/runtime.js";
      script.async = true;
      script.onload = () => {
        const runtime = diagramRuntime();
        if (runtime) resolve(runtime);
        else reject(Error("Professional diagram runtime did not initialize"));
      };
      script.onerror = () => reject(Error("Professional diagram runtime could not be loaded"));
      document.head.append(script);
    }).catch((error) => {
      diagramRuntimePromise = null;
      throw error;
    });
    return diagramRuntimePromise;
  }
  function ensurePluginRuntime(pluginId) {
    return pluginId === "flowchart" ? loadDiagramRuntime() : Promise.resolve(null);
  }
  async function enableSnapshotWidgetPlugins(items) {
    const pluginIds = [...new Set((Array.isArray(items) ? items : [])
      .map((item) => typeof item?.pluginId === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.pluginId) ? item.pluginId : "")
      .filter(Boolean))];
    if (!pluginIds.length) return;
    for (const pluginId of pluginIds) state.plugins[pluginId] = true;
    if (pluginIds.includes("flowchart") && items.some((item) => item?.pluginId === "flowchart" && item?.widgetType === "diagram_source")) {
      try { await ensurePluginRuntime("flowchart"); }
      catch (error) { state.pluginCatalogError = error.message; }
    }
    persistPluginSettings();
    syncWidgetRuntime();
    updatePluginControl();
  }
  function dataPluginDefinitions() {
    return PLUGIN_DEFINITIONS.filter((plugin) => plugin.documentPath);
  }
  function widgetRuntimeEnabled() {
    return state.widgetMessageHooked;
  }
  function syncWidgetRuntime() {
    const enabled = dataPluginDefinitions().some((plugin) => pluginEnabled(plugin.id) && pluginManifests.has(plugin.id));
    widgetLayer.hidden = !enabled;
    if (enabled === state.widgetMessageHooked) return;
    state.widgetMessageHooked = enabled;
    window[enabled ? "addEventListener" : "removeEventListener"]("message", handleWidgetMessage);
  }
  function enabledPluginDescriptors() {
    return dataPluginDefinitions().filter((plugin) => pluginEnabled(plugin.id))
      .map((plugin) => pluginManifests.get(plugin.id))
      .filter(Boolean)
      .sort((a, b) => {
        const priority = (id) => id === "general" ? 0 : id === "flowchart" ? 1 : 2,
          difference = priority(a.id) - priority(b.id);
        return difference || a.id.localeCompare(b.id);
      })
      .map((manifest) => ({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        connect: [...manifest.connect],
        recommendedRefreshSeconds: manifest.recommendedRefreshSeconds,
        document: manifest.document,
      }));
  }
  function canvasAgentWidgetCapabilities() {
    const privatePluginIds = dataPluginDefinitions()
      .filter((plugin) => plugin.builtIn === false && pluginEnabled(plugin.id) && pluginManifests.has(plugin.id))
      .map((plugin) => plugin.id)
      .sort();
    return {
      version:1,
      professionalEnabled:pluginEnabled("flowchart") && pluginManifests.has("flowchart"),
      privatePluginIds,
    };
  }
  function pluginRequestPayload() {
    const payload = Object.fromEntries(PLUGIN_DEFINITIONS.filter((plugin) => plugin.requestField && pluginEnabled(plugin.id)).map((plugin) => [plugin.requestField, true])),
      plugins = enabledPluginDescriptors();
    if (plugins.length) payload.plugins = plugins;
    return payload;
  }
  function validPluginCatalogPath(value, extension) {
    if (typeof value !== "string") return null;
    const suffix = extension === "css" ? "styles\\.css" : "plugin\\.md",
      legacy = extension === "md" ? "|[a-z0-9][a-z0-9-]{0,63}\\.md" : "";
    // PenEcho Cloud appends a content-version query (?v=<sha>) for cache
    // busting; accept it alongside the plain paths the local server returns.
    return new RegExp(`^plugins/(?:private/)?(?:[a-z0-9][a-z0-9-]{0,63}/${suffix}${legacy})(?:\\?v=[a-f0-9]{6,16})?$`).test(value) ? value : null;
  }
  function pluginDocumentCacheMode(path, builtIn) {
    return builtIn && /\?v=[a-f0-9]{6,16}$/.test(path) ? "force-cache" : "no-store";
  }
