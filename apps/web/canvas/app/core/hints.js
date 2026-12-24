// Hints for someone new.
  function syncCanvasHintVisibility(restart = false) {
    if (!canvasHint) return;
    const blocked = canvasHintNativePopoverOpen || Boolean(document.querySelector(
      "#eraserToolMenu:not([hidden]), #inkColorPopover:not([hidden]), " +
      "#autoDelayPopover:not([hidden]), #effortPopover:not([hidden]), " +
      '#smartSuggestLayer > .assist-bar:is([data-mode="tools"], [data-mode="tool"])'
    ));
    document.querySelector("#pageHintSlot")?.setAttribute("data-toolbar-popover-open", String(blocked));
    if (!state.canvasHintsEnabled) {
      clearTimeout(canvasHintTimer);
      canvasHintTimer = null;
      canvasHintDeferred = false;
      canvasHint.hidden = true;
      return;
    }
    if (restart || blocked && canvasHintTimer !== null) {
      canvasHintDeferred = true;
      clearTimeout(canvasHintTimer);
      canvasHintTimer = null;
    }
    if (blocked) {
      canvasHint.hidden = true;
      return;
    }
    if (!canvasHintDeferred) return;
    // Give deferred guidance its full reading time after the last panel closes.
    canvasHintDeferred = false;
    canvasHint.hidden = false;
    canvasHintTimer = setTimeout(() => {
      canvasHint.hidden = true;
      canvasHintTimer = null;
    }, 5000);
  }
  function renderCanvasHint(restart = false) {
    if (!canvasHint || !state.canvasHintKey) return;
    const values = state.canvasHintValues || (state.canvasHintKey === "canvasHintHandAlt" ? { shortcut:"Space" } : {}),
      content = document.createDocumentFragment();
    for (const part of t(state.canvasHintKey).split(/(\{\w+\})/g)) {
      const key = /^\{(\w+)\}$/.exec(part)?.[1] || "";
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        const keycap = document.createElement(["shortcut", "undo", "redo"].includes(key) ? "kbd" : "span");
        keycap.textContent = String(values[key]);
        content.append(keycap);
      } else content.append(part);
    }
    if (["canvasHintGuestAi", "canvasHintGuestAiUsed"].includes(state.canvasHintKey)) {
      const signIn = document.createElement("button");
      signIn.type = "button";
      signIn.className = "canvas-hint-signin";
      signIn.textContent = state.language === "zh" ? "登录" : "Sign in";
      signIn.addEventListener("click", () => void window.PenEchoBrowserDraft?.signIn());
      content.append(signIn);
    }
    canvasHint.replaceChildren(content);
    if (restart) syncCanvasHintVisibility(true);
  }
  function showCanvasHint(keys) {
    if (!state.canvasHintsEnabled) return;
    const candidates = (Array.isArray(keys) ? keys : [keys])
      .map((candidate) => typeof candidate === "string" ? { key:candidate, values:null } : candidate)
      .filter((candidate) => candidate?.key && (I18N[state.language][candidate.key] || I18N.zh[candidate.key]));
    if (!candidates.length) return;
    const alternatives = candidates.filter((candidate) => candidate.key !== state.canvasHintKey),
      choices = alternatives.length ? alternatives : candidates;
    const choice = choices[Math.floor(Math.random() * choices.length)];
    state.canvasHintKey = choice.key;
    state.canvasHintValues = choice.values || null;
    renderCanvasHint(true);
  }
  let canvasGuestAiHintSeen = false;
  function showCanvasGuestAiHint({ explicit = false } = {}) {
    if (!canvasGuestAiRestricted()) return false;
    // Until PenEcho has said whether this guest has free AI, only an AI request itself is answered with the hint.
    if (explicit || canvasGuestAi.checked && !canvasGuestAiHintSeen) {
      canvasGuestAiHintSeen = true;
      showCanvasHint(canvasGuestAi.usedUp ? "canvasHintGuestAiUsed" : "canvasHintGuestAi");
    }
    return true;
  }
  let lassoFirstUseHintSeen = false;
  function showLassoGuidance(key) {
    showCanvasHint(key);
    if (canvasHint && !canvasHint.hidden && canvasHint.scrollWidth > canvasHint.clientWidth) showCanvasHint(`${key}Compact`);
  }
  function showLassoCanvasHint(shortcutHint) {
    if (!state.canvasHintsEnabled) return;
    try { lassoFirstUseHintSeen ||= localStorage.getItem("penecho-lasso-guidance-seen-v1") === "true"; }
    catch {}
    if (!lassoFirstUseHintSeen) {
      showLassoGuidance("canvasHintLassoFirstUse");
      lassoFirstUseHintSeen = true;
      try { localStorage.setItem("penecho-lasso-guidance-seen-v1", "true"); }
      catch {}
      return;
    }
    showCanvasHint(["canvasHintLasso", "canvasHintLassoAlt", shortcutHint]);
  }
  const statusHintRotation = new Map();
  function showHandStatusHint(action, keys) {
    if (state.mode !== "hand" || state.busy) return false;
    const candidates = (Array.isArray(keys) ? keys : [keys]).filter((key) => key && (I18N[state.language][key] || I18N.zh[key]));
    if (!candidates.length) return false;
    const index = ((statusHintRotation.get(action) ?? -1) + 1) % candidates.length;
    statusHintRotation.set(action, index);
    setStatusKey(candidates[index]);
    return true;
  }
  const summonFX = SUMMON?.create({
    fxCanvas:summonLayer,
    textLayer: document.querySelector("#summonTextLayer"),
    t,
    getTransform: () => ({ scale: state.scale, panX: state.panX, panY: state.panY, width: view.clientWidth, height: view.clientHeight, dpr: devicePixelRatio || 1 }),
    getAiColor: () => state.aiColor,
    getReducedMotion: () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
    styleFor: (element) => runtimeElementStyle(element, "summon-copy"),
  });
  function showSummon() {
    if (!summonFX || !state.summonEnabled) return;
    summonFX.show(state.summonAnchor);
  }
  function hideSummon() {
    summonFX?.hide();
  }
  function canvasOverlayViewport() {
    const visual = window.visualViewport,
      scale = pageLayoutScale();
    return visual
      ? { left: visual.offsetLeft / scale, top: visual.offsetTop / scale, width: visual.width / scale, height: visual.height / scale }
      : { left: 0, top: 0, width: window.innerWidth / scale, height: window.innerHeight / scale };
  }
  function focusTargetAvailableOutsideLayer(layer, target) {
    return Boolean(target?.isConnected && typeof target.focus === "function" && target.disabled !== true && target !== document.body && !layer?.contains(target) && !target.closest?.('[hidden], [inert], [aria-hidden="true"]'));
  }
  function hideLayerWithoutRetainedFocus(layer, ...focusTargets) {
    if (!layer) return false;
    const active = document.activeElement;
    if (layer.contains(active)) {
      const target = focusTargets.find((candidate) => focusTargetAvailableOutsideLayer(layer, candidate));
      target?.focus({ preventScroll:true });
      if (layer.contains(document.activeElement)) active?.blur?.();
    }
    layer.hidden = true;
    layer.setAttribute("aria-hidden", "true");
    return true;
  }
  // Legacy preferences only identify existing installations for the small Canvas AI hint.
  function usedEarlierVersion() {
    try {
      return ["penecho-tour-progress", "penecho-examples-v1", "penecho-changelog-seen"].some(key => localStorage.getItem(key) !== null);
    } catch {
      return false;
    }
  }
  if (configurationBody && canvasSettingsForm) configurationBody.append(canvasSettingsForm);
  const settings = { open:false, activePage:"appearance", restoreFocus:null, requestTrace:false, cli:{}, cliStatuses:{}, cliInspectionGeneration:0, currentProvider:"api", configurationMode:"", startupConnectionsChecked:false, configurationLoad:null, configurationRestoreFocus:null, connections:[], activeConnectionId:"default", connectionLimit:10, editingConnectionId:null, deepSeekSearchProvider:"deepseek-official", hasDeepSeekSearchApiKey:false, hasTavilyApiKey:false, searchTestResults:null, searchTestGeneration:0, searchTestBusy:false, fetchedApiModels:[], fetchingApiModels:false, connectionActionBusy:false };
  const hostedSettings = { models:[], credits:null, loading:false, generation:0, signedIn:false, error:false };
  function hostedMultiplierLabel(value) {
    return `${Number(value).toLocaleString(undefined, { maximumFractionDigits:1 })}×`;
  }
  function allAiConnections() {
    const localScope = aiConnectionScope();
    const localConnections = !canvasGuest() && localScope && settings.connectionScope === localScope ? settings.connections : [];
    return [...hostedSettings.models.map(model => ({ id:`hosted:${model.id}`, provider:"api", apiModel:model.displayName, hosted:true, modelId:model.id, multiplier:model.multiplier, defaultEffort:model.defaultEffort || "", supportsThinking:model.supportsThinking })), ...localConnections];
  }
  function effortLevelLabel(value, { short = false } = {}) {
    const normalized = String(value || "").trim().toLowerCase();
    if (!normalized || normalized === "config" || normalized === "default") return "";
    const keys = { none:"effortNone", minimal:"effortMinimal", low:"effortLow", medium:short ? "effortMediumShort" : "effortMedium", high:"effortHigh", xhigh:"effortXhigh", max:"effortMaximum" };
    return keys[normalized] ? t(keys[normalized]) : normalized;
  }
  function activeModelDefaultEffort() {
    const selected = selectedAiConnectionId();
    const active = allAiConnections().find(item => item.id === selected) || null;
    const raw = String(active?.defaultEffort || (active?.hosted ? "" : active?.effort) || "").trim().toLowerCase();
    return raw && raw !== "config" && raw !== "default" ? raw : "";
  }
