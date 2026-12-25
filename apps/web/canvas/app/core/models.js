// Which model answers on the Canvas.
  function renderHostedModels() {
    const section = document.getElementById("settingsHostedSection"), list = document.getElementById("settingsHostedList"), status = document.getElementById("settingsHostedStatus"), rates = document.getElementById("settingsHostedRates");
    if (!section || !list) return;
    const cloudSetupLink = document.getElementById("settingsCloudSetupLink");
    if (cloudSetupLink) cloudSetupLink.href = `${String(window.PENECHO_CONFIG?.cloudOrigin || (window.PENECHO_CONFIG?.runtime === "cloud" ? location.origin : "https://penecho.ai")).replace(/\/$/, "")}/auth.html`;
    const browserEditing = window.PENECHO_CONFIG?.browserCanvasEditing === true,
      // On penecho.ai a Canvas works with PenEcho's models; a person's own connections are in PenEcho on their computer.
      hostUnavailable = browserEditing,
      notice = document.getElementById("settingsHostedBrowserNotice");
    notice.hidden = !hostUnavailable;
    notice.textContent = t("settingsHostedBrowserNotice");
    document.getElementById("settingsLocalConnectionsEmpty").hidden = hostUnavailable || settings.connections.length > 0;
    for (const control of settingsConnectionQuickList.querySelectorAll("button")) control.disabled = hostUnavailable;
    for (const control of [settingsOpenApi, settingsOpenSearch, settingsOpenSystem]) {
      control.disabled = hostUnavailable;
      if (hostUnavailable) control.setAttribute("aria-describedby", "settingsHostedBrowserNotice");
      else control.removeAttribute("aria-describedby");
    }
    section.hidden = !hostedSettings.signedIn && !hostedSettings.models.length && !hostedSettings.loading && !hostedSettings.error;
    document.getElementById("settingsCloudAccount").hidden = !hostedSettings.signedIn;
    document.getElementById("settingsCloudSetup").hidden = hostedSettings.signedIn || hostedSettings.loading;
    document.getElementById("settingsCloudAccountStatus").textContent = t("settingsCloudSignedIn").replace("{balance}", t("settingsHostedBalance").replace("{count}", Number(hostedSettings.credits || 0).toLocaleString()));
    status.hidden = !hostedSettings.loading && !hostedSettings.error && hostedSettings.models.length > 0;
    const selected = selectedAiConnectionId();
    status.textContent = hostedSettings.loading ? t("settingsHostedLoading") : hostedSettings.error ? t("settingsHostedError") : hostedSettings.models.length ? t("settingsHostedBalance").replace("{count}", Number(hostedSettings.credits || 0).toLocaleString()) : t("settingsHostedEmpty");
    document.getElementById("settingsHostedRefresh").disabled = hostedSettings.loading;
    list.replaceChildren();
    rates.replaceChildren();
    const pricing = document.getElementById("settingsHostedPricing");
    if (pricing) pricing.hidden = hostedSettings.models.length === 0;
    for (const model of hostedSettings.models) {
      const button = document.createElement("button"), mark = document.createElement("span"), copy = document.createElement("span"), name = document.createElement("strong"), detail = document.createElement("small");
      button.type = "button";
      peChoice(button);
      button.className = `settings-connection-quick${selected === `hosted:${model.id}` ? " active" : ""}`;
      button.dataset.connectionActivate = `hosted:${model.id}`;
      button.setAttribute("aria-pressed", String(selected === button.dataset.connectionActivate));
      mark.textContent = selected === button.dataset.connectionActivate ? "✓" : "";
      mark.setAttribute("aria-hidden", "true");
      const cloudIcon = document.createElement("span");
      cloudIcon.className = "settings-model-cloud-icon";
      cloudIcon.setAttribute("aria-hidden", "true");
      cloudIcon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .6-8 6 6 0 0 0-11.5-1A4.5 4.5 0 0 0 7 18Z"/></svg>';
      name.textContent = model.displayName;
      const rateText = typeof canvasGuest === "function" && canvasGuest() && Number(model.multiplier || 0) === 0 ? "Free" : hostedMultiplierLabel(model.multiplier);
      const effortText = effortLevelLabel(model.defaultEffort);
      detail.textContent = [effortText, rateText].filter(Boolean).join(" · ");
      detail.className = "settings-model-multiplier";
      copy.append(name); button.append(mark, cloudIcon, copy, detail); list.append(button);
    }
    if (hostedSettings.models.length) {
      const table = document.createElement("table");
      table.className = "settings-hosted-rates-table";
      const caption = document.createElement("caption");
      table.append(caption);
      caption.textContent = t("settingsHostedRateUnit");
      const head = document.createElement("thead"), heading = document.createElement("tr");
      head.append(heading); table.append(head);
      for (const key of ["settingsHostedRateModel", "settingsHostedRateMultiplier", "settingsHostedRateInput", "settingsHostedRateRead", "settingsHostedRateOutput"]) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = t(key);
        heading.append(cell);
      }
      const body = document.createElement("tbody");
      table.append(body);
      const number = value => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value)) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "—";
      for (const model of hostedSettings.models) {
        const row = document.createElement("tr"), name = document.createElement("th");
        body.append(row);
        name.scope = "row";
        name.textContent = model.displayName;
        row.append(name);
        for (const value of [hostedMultiplierLabel(model.multiplier), number(model.inputCreditsPerMillion), number(model.cacheReadInputCreditsPerMillion), number(model.outputCreditsPerMillion)]) {
          const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
        }
      }
      rates.append(table);
    }
    document.getElementById("settingsHostedBilling").href = `${String(window.PENECHO_CONFIG?.cloudOrigin || (window.PENECHO_CONFIG?.runtime === "cloud" ? location.origin : "https://penecho.ai")).replace(/\/$/, "")}/dashboard.html#billing`;
    if (typeof renderCanvasAiSelector === "function") renderCanvasAiSelector();
    if (document.querySelector("#effortControl")) updateEffortControl();
  }
  // The model picker in the Canvas AI bar (top right): the same choice as Agents › Canvas AI, one click to switch, and a way to those settings.
  function canvasAiPickable() {
    return allAiConnections().filter(item => item.hosted || (item.provider === "api" && item.hasApiKey));
  }
  function renderAiModelControl() {
    const button = document.getElementById("aiModelButton"), label = document.getElementById("aiModelLabel"), menu = document.getElementById("aiModelMenu");
    if (!button || !label || !menu) return;
    wireAiModelControl();
    const list = canvasAiPickable(), selected = selectedAiConnectionId(), active = list.find(item => item.id === selected) || null,
      name = item => item.apiModel || item.name || item.id;
    label.textContent = active ? name(active) : t(hostedSettings.loading && !list.length ? "settingsHostedLoading" : "aiModelChoose");
    button.classList.toggle("is-empty", !active);
    button.title = active ? `${t("aiModelPick")}: ${name(active)}` : t("aiModelPick");
    const nodes = [];
    for (const [heading, items] of [["aiModelCloud", list.filter(item => item.hosted)], ["aiModelKeys", list.filter(item => !item.hosted)]]) {
      if (!items.length) continue;
      const head = document.createElement("div");
      head.className = "ai-model-group";
      head.setAttribute("role", "presentation");
      head.textContent = t(heading);
      nodes.push(head);
      for (const item of items) {
        const option = document.createElement("button"), mark = document.createElement("span"), text = document.createElement("span");
        option.type = "button";
        option.className = "ai-model-option";
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("aria-checked", String(item.id === selected));
        option.dataset.aiModel = item.id;
        mark.className = "ai-model-check";
        mark.setAttribute("aria-hidden", "true");
        mark.innerHTML = item.id === selected ? '<svg viewBox="0 0 20 20"><path d="m4.5 10.3 3.4 3.4 7.8-8"/></svg>' : "";
        const defaultEffortText = item.hosted ? effortLevelLabel(item.defaultEffort) : "";
        text.textContent = defaultEffortText ? `${name(item)} · ${defaultEffortText}` : name(item);
        option.append(mark, text);
        nodes.push(option);
      }
    }
    if (!list.length) {
      const none = document.createElement("p");
      none.className = "ai-model-none";
      none.textContent = t(hostedSettings.loading ? "settingsHostedLoading" : "aiModelNone");
      nodes.push(none);
    }
    const settingsLink = document.createElement("button");
    settingsLink.type = "button";
    settingsLink.className = "ai-model-settings";
    settingsLink.setAttribute("role", "menuitem");
    settingsLink.dataset.aiModelSettings = "";
    settingsLink.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>';
    settingsLink.append(document.createTextNode(t("aiModelSettings")));
    nodes.push(settingsLink);
    menu.replaceChildren(...nodes);
    if (document.querySelector("#effortControl")) updateEffortControl();
  }
  function showAiModelMenu(open) {
    const button = document.getElementById("aiModelButton"), menu = document.getElementById("aiModelMenu");
    if (!button || !menu) return;
    if (open) {
      hideAutoDelayControl();
      hideEffortControl();
      renderAiModelControl();
      void loadHostedModels();
    }
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button"))?.focus({ preventScroll:true });
  }
  function openCanvasAiSettings() {
    showAiModelMenu(false);
    if (typeof window.projectLinesOpenCanvasAiSettings === "function" && window.projectLinesOpenCanvasAiSettings()) return;
    if (typeof window.PenEchoOpenSettingsPage === "function") window.PenEchoOpenSettingsPage("canvas-ai");
    else { selectSettingsPage("canvas-ai"); openSettings(); }
  }
  function wireAiModelControl() {
    const control = document.getElementById("aiModelControl");
    if (!control || control.dataset.wired === "true") return;
    control.dataset.wired = "true";
    const button = document.getElementById("aiModelButton"), menu = document.getElementById("aiModelMenu");
    button.addEventListener("click", () => showAiModelMenu(menu.hidden));
    menu.addEventListener("click", (event) => {
      if (event.target.closest("[data-ai-model-settings]")) { openCanvasAiSettings(); return; }
      const option = event.target.closest("button[data-ai-model]");
      if (!option) return;
      const id = option.dataset.aiModel, chosen = canvasAiPickable().find(item => item.id === id);
      if (!chosen) return;
      storeAiConnectionSelection(id);
      syncLocalConnectionSelection();
      renderConnectionLists();
      renderAiModelControl();
      canvasAgentConnectionDidChange(false, chosen.provider || "");
      showAiModelMenu(false);
      button.focus({ preventScroll:true });
    });
    menu.addEventListener("keydown", (event) => {
      const items = [...menu.querySelectorAll("button")], index = items.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); showAiModelMenu(false); button.focus({ preventScroll:true }); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !items.length) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus({ preventScroll:true });
    });
    document.addEventListener("pointerdown", (event) => { if (!menu.hidden && !control.contains(event.target)) showAiModelMenu(false); }, true);
    // Settings on the Projects page share this browser's storage: a model or effort chosen there shows here at once.
    window.addEventListener("storage", (event) => {
      if (event.key?.startsWith(AI_CONNECTION_STORAGE_KEY)) renderAiModelControl();
      else if (event.key === "penecho-ai-effort" && normalizeToolbarReasoningEffort(event.newValue)) { state.reasoningEffort = normalizeToolbarReasoningEffort(event.newValue); updateEffortControl(); }
    });
  }
  function renderCanvasAiSelector() {
    if (typeof renderAiModelControl === "function") renderAiModelControl();
    const select = document.getElementById("settingsCanvasAiSelect"),
      tag = document.getElementById("settingsCanvasAiModelTag"),
      status = document.getElementById("settingsCanvasAiStatus"),
      signIn = document.getElementById("settingsCanvasAiSignIn");
    if (!select) return;
    const list = allAiConnections(), selected = selectedAiConnectionId(), cloudOrigin = String(window.PENECHO_CONFIG?.cloudOrigin || (window.PENECHO_CONFIG?.runtime === "cloud" ? location.origin : "https://penecho.ai")).replace(/\/$/, "");
    if (signIn) {
      signIn.href = `${cloudOrigin}/auth.html`;
      signIn.hidden = hostedSettings.signedIn || (!canvasGuest() && list.some(c => !c.hosted && c.hasApiKey));
    }
    const cloudModels = list.filter(c => c.hosted), ownModels = list.filter(c => !c.hosted);
    select.replaceChildren();
    if (!list.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = hostedSettings.loading ? t("settingsHostedLoading") : "No Canvas AI model selected";
      select.append(opt);
      select.disabled = true;
    } else {
      select.disabled = false;
      const appendGroup = (label, items) => {
        if (!items.length) return;
        const grp = document.createElement("optgroup");
        grp.label = label;
        for (const item of items) {
          const opt = document.createElement("option");
          opt.value = item.id;
          opt.textContent = item.apiModel || item.name || item.id;
          opt.selected = item.id === selected;
          grp.append(opt);
        }
        select.append(grp);
      };
      appendGroup("PenEcho Cloud", cloudModels);
      appendGroup("Your connections", ownModels);
      if (list.some(item => item.id === selected)) select.value = selected;
    }
    const activeItem = list.find(item => item.id === selected) || null;
    if (tag) {
      tag.hidden = !activeItem;
      tag.textContent = activeItem ? (activeItem.apiModel || activeItem.name || "") : "";
    }
    if (status) {
      if (canvasGuest()) {
        const quota = Number.isFinite(canvasGuestAi.remaining) && Number.isFinite(canvasGuestAi.limit)
          ? ` (${canvasGuestAi.remaining} / ${canvasGuestAi.limit} left today)`
          : "";
        status.textContent = canvasGuestAiRestricted()
          ? t("settingsCanvasAiEmptyHint")
          : t("settingsCanvasAiGuestHint").replace("{quota}", quota);
      } else if (activeItem) {
        status.textContent = t("settingsCanvasAiUsing").replace("{name}", activeItem.apiModel || activeItem.name || activeItem.id);
      } else {
        status.textContent = t("settingsCanvasAiEmptyHint");
      }
    }
  }
  function loadHostedModels(options = {}) {
    if (hostedSettings.loadPromise && !options.accountChanged) return hostedSettings.loadPromise;
    const pending = loadHostedModelsOnce(options);
    const wrapped = pending.finally(() => { if (hostedSettings.loadPromise === wrapped) hostedSettings.loadPromise = null; });
    hostedSettings.loadPromise = wrapped;
    return wrapped;
  }
  function combineAbortSignals(signals) {
    const active = signals.filter(Boolean);
    if (active.length <= 1) return active[0];
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") return AbortSignal.any(active);
    const merged = new AbortController();
    const abort = signal => {
      if (!merged.signal.aborted) merged.abort(signal?.reason);
    };
    for (const signal of active) {
      if (signal.aborted) { abort(signal); return merged.signal; }
      signal.addEventListener("abort", () => abort(signal), { once:true });
    }
    return merged.signal;
  }
  async function loadHostedModelsOnce({ accountChanged = false, force = false } = {}) {
    if (window.PENECHO_CONFIG?.runtime === "viewer" || (hostedSettings.loading && !accountChanged)) return;
    if (accountChanged) { hostedSettings.models = []; hostedSettings.credits = null; hostedSettings.signedIn = false; }
    hostedSettings.controller?.abort();
    const controller = new AbortController();
    hostedSettings.controller = controller;
    const generation = ++hostedSettings.generation, cloud = window.PENECHO_CONFIG?.runtime === "cloud";
    hostedSettings.loading = true; hostedSettings.error = false; renderHostedModels();
    try {
      if (cloud && window.PENECHO_CONFIG?.guestCanvas === true) {
        // The free model and what is left of today's allowance. This call also gives a new guest its token, which the model list needs.
        const offer = await fetch("/api/v1/guest/ai", { headers:{ accept:"application/json" }, credentials:"same-origin", cache:"no-store", signal:combineAbortSignals([controller.signal, AbortSignal.timeout(12_000)]) })
          .then(answer => answer.ok ? answer.json() : null).catch(() => null);
        if (generation !== hostedSettings.generation) return;
        setCanvasGuestAi(offer);
        if (!window.PENECHO_CONFIG.guestAiModelId) { hostedSettings.signedIn = false; hostedSettings.models = []; return; }
      }
      const response = await fetch(cloud ? "/api/v1/models" : `/api/cloud/models${force ? "?refresh=1" : ""}`, { headers:authenticatedApiHeaders(), signal:combineAbortSignals([controller.signal, AbortSignal.timeout(12_000)]) });
      if (generation !== hostedSettings.generation) { await response.body?.cancel(); return; }
      if ([401, 403].includes(response.status)) { await response.body?.cancel(); window.PENECHO_CONFIG.connectionAccountId = ""; hostedSettings.signedIn = false; hostedSettings.models = []; if (window.PENECHO_CONFIG.guestCanvas === true) setCanvasGuestAi(null); return; }
      if (!response.ok) { await response.body?.cancel(); throw new Error("catalog_unavailable"); }
      const body = await response.json();
      if (generation !== hostedSettings.generation) return;
      if (body.guest === true) {
        hostedSettings.signedIn = false;
        hostedSettings.models = (Array.isArray(body.models) ? body.models : [])
          .filter(model => model.available === true && model.enabled !== false && !model.retiredAt
            && (model.freeForGuest === true || Number(model.multiplier) === 0 || model.id === canvasGuestAi.defaultModelId || model.id === window.PENECHO_CONFIG.guestAiModelId))
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        if (!hostedSettings.models.length) {
          setCanvasGuestAi(null);
        } else {
          const chosen = selectedAiConnectionId();
          const chosenId = chosen.startsWith("hosted:") ? chosen.slice(7) : "";
          const valid = hostedSettings.models.find(m => m.id === chosenId) || hostedSettings.models.find(m => m.id === canvasGuestAi.defaultModelId) || hostedSettings.models[0];
          window.PENECHO_CONFIG.guestAiModelId = String(valid.id);
        }
        return;
      }
      window.PENECHO_CONFIG.connectionAccountId = String(body.accountId || window.PENECHO_CONFIG.connectionAccountId || "");
      if (!cloud && body.origin) window.PENECHO_CONFIG.cloudOrigin = body.origin;
      hostedSettings.signedIn = true;
      hostedSettings.models = (Array.isArray(body.models) ? body.models : [])
        .filter(model => model.available === true && model.enabled !== false && !model.retiredAt && Number(model.multiplier) > 0)
        .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)).slice(0, 100);
      const hostedKey = aiConnectionStorageKey(true), localKey = aiConnectionStorageKey(), legacy = localStorage.getItem(AI_CONNECTION_STORAGE_KEY);
      // Initialize only before a scoped choice exists. A catalog arriving
      // after the user selects a connection must never replace that choice.
      if (hostedKey && !localStorage.getItem(hostedKey) && localStorage.getItem(`${hostedKey}:selected`) === null
        && !(localKey && localStorage.getItem(localKey))) {
        if (legacy?.startsWith("hosted:")) {
          if (hostedSettings.models.some(model => `hosted:${model.id}` === legacy)) storeAiConnectionSelection(legacy);
        } else if (cloud && !legacy && !window.PENECHO_CONFIG?.guestCanvas && hostedSettings.models.length) {
          // First-time Cloud users can start immediately with the lowest-order
          // available model. Saved selections, including unavailable ones, stay put.
          storeAiConnectionSelection(`hosted:${hostedSettings.models[0].id}`);
        }
      }
      if (body.credits) hostedSettings.credits = body.credits.availableCredits ?? body.credits.available ?? body.credits.balance ?? 0;
      else {
        const balance = await fetch("/api/v1/credits", { headers:authenticatedApiHeaders(), signal:combineAbortSignals([controller.signal, AbortSignal.timeout(8_000)]) });
        if (balance.ok && generation === hostedSettings.generation) { const payload = await balance.json(); if (generation === hostedSettings.generation) hostedSettings.credits = payload.credits?.availableCredits ?? payload.credits?.available ?? payload.credits?.balance ?? 0; }
        else await balance.body?.cancel();
      }
    } catch { if (generation === hostedSettings.generation) { hostedSettings.error = true; hostedSettings.models = []; if (window.PENECHO_CONFIG?.guestCanvas === true) setCanvasGuestAi(null); } }
    finally { if (generation === hostedSettings.generation) { hostedSettings.controller = null; hostedSettings.loading = false; renderHostedModels(); } }
  }
  function hasSelectedAiConnection() {
    const selected = selectedAiConnectionId();
    // A remembered ID is not a usable selection if its model was removed,
    // disabled, or belongs to a device that is no longer connected.
    if (selected.startsWith("hosted:")) return hostedSettings.models.some(model => `hosted:${model.id}` === selected);
    if (window.PENECHO_CONFIG?.runtime === "cloud" && (selected === "default" || window.PENECHO_CONFIG?.linkedDeviceOnline !== true)) return false;
    const localScope = aiConnectionScope();
    const connection = !canvasGuest() && localScope && settings.connectionScope === localScope && settings.connections.find(item => item.id === selected);
    return Boolean(connection && (connection.provider === "api"
      ? connection.hasApiKey && connection.apiUrl && connection.apiModel
      : ["kimi-cli", "codex-cli", "claude-cli"].includes(connection.provider)));
  }
  function promptForAiConnectionSelection(expected = null) {
    // A late failure must not interrupt a different account/model selection.
    if (expected && (selectedAiConnectionId() !== expected.id || aiConnectionScope(expected.id.startsWith("hosted:")) !== expected.scope)) return false;
    if (window.PENECHO_CONFIG?.runtime === "viewer" || window.PENECHO_CONFIG?.guestCanvas || settings.configurationMode) return false;
    selectSettingsPage("connections");
    openSettings();
    return true;
  }
  function requireAiConnectionSelection() {
    if (hasSelectedAiConnection()) return true;
    promptForAiConnectionSelection();
    return false;
  }
  function syncLocalConnectionSelection() {
    const scope = aiConnectionScope(), key = aiConnectionStorageKey();
    if (settings.connectionScope && settings.connectionScope !== scope) settings.connections = [];
    settings.connectionScope = scope;
    let selected = selectedAiConnectionId();
    // Migrate only a UUID proven to belong to this exact host. Never substitute
    // a different model when a Cloud selection disappears.
    if (key && !localStorage.getItem(key) && !selected.startsWith("hosted:")) {
      const legacy = localStorage.getItem(AI_CONNECTION_STORAGE_KEY);
      if (legacy && settings.connections.some(connection => connection.id === legacy)) {
        storeAiConnectionSelection(legacy);
        selected = legacy;
      }
    }
    settings.activeConnectionId = selected;
    settings.connections = settings.connections.map(connection => ({ ...connection, active:connection.id === selected }));
  }
  function setConfigurationSection(section, visible) {
    if (!section) return;
    section.hidden = !visible;
    for (const control of section.querySelectorAll("input, select, button")) control.disabled = !visible;
  }
