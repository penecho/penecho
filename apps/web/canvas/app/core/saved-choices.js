// What the person chose last time.
  const storedPrimaryLanguage = localStorage.getItem("penecho-language"),
    storedLegacyLanguage = localStorage.getItem("ghostboard-language"),
    storedTheme = localStorage.getItem("penecho-theme") || localStorage.getItem("ghostboard-theme"),
    storedStudioPalette = localStorage.getItem("penecho-studio-palette"),
    storedAutoEnabled = localStorage.getItem("penecho-auto-ai"),
    storedAutoDelayText = localStorage.getItem("penecho-auto-delay-ms"),
    storedSummonEnabled = localStorage.getItem("penecho-summon-enabled"),
    storedCanvasHintsEnabled = localStorage.getItem("penecho-canvas-hints-enabled"),
    storedWidgetShadowEnabled = localStorage.getItem("penecho-widget-shadow"),
    storedAiFont = localStorage.getItem(AI_FONT_STORAGE_KEY),
    storedAiColor = localStorage.getItem(AI_COLOR_STORAGE_KEY),
    storedIllustrationStyle = localStorage.getItem(ILLUSTRATION_STYLE_STORAGE_KEY),
    storedIllustrationBackground = localStorage.getItem(ILLUSTRATION_BACKGROUND_STORAGE_KEY),
    storedSnapshotLocation = localStorage.getItem("penecho-snapshot-location"),
    storedEraserMode = localStorage.getItem(ERASER_MODE_STORAGE_KEY),
    storedAiEffort = normalizeToolbarReasoningEffort(localStorage.getItem("penecho-ai-effort")),
    storedAutoDelay = storedAutoDelayText === null ? NaN : Number(storedAutoDelayText),
    initialLanguage = TOUR.resolveInitialLanguage(storedPrimaryLanguage, storedLegacyLanguage),
    initialTheme = normalizeTheme(storedTheme),
    initialStudioPalette = normalizeStudioPaletteForTheme(storedTheme, storedStudioPalette),
    initialPageScale = window.PenEchoPageScale?.current?.() || 1,
    initialGridPreference = loadCanvasGridPreference(),
    configuredAutoDelay = Number(window.PENECHO_CONFIG?.autoAiDelayMs),
    configuredAiTimeout = Number(window.PENECHO_CONFIG?.aiRequestTimeoutMs),
    configuredAiEffort = normalizeToolbarReasoningEffort(window.PENECHO_CONFIG?.aiEffort),
    configuredAccessSession = String(window.PENECHO_CONFIG?.accessSessionToken || sessionStorage.getItem("penecho-access-session") || ""),
    serverAutoDelay = Number.isFinite(configuredAutoDelay) && configuredAutoDelay >= 0 ? configuredAutoDelay : DEFAULT_AUTO_DELAY,
    initialAutoDelay = Number.isFinite(storedAutoDelay) && storedAutoDelay >= 0 && storedAutoDelay <= 10000 ? storedAutoDelay : Math.min(10000, serverAutoDelay),
    initialAutoEnabled = storedAutoEnabled !== "false",
    initialSummonEnabled = storedSummonEnabled === null ? true : storedSummonEnabled === "true",
    initialCanvasHintsEnabled = storedCanvasHintsEnabled !== "false",
    initialWidgetShadowEnabled = storedWidgetShadowEnabled === "true",
    initialAiFont = normalizeAiFont(storedAiFont),
    initialAiColor = normalizeAiColor(storedAiColor) || AI_COLOR_DEFAULT,
    initialEraserMode = ["eraser", "area-eraser"].includes(storedEraserMode) ? storedEraserMode : "eraser",
    // The public viewer shares the Cloud origin (and therefore localStorage)
    // with editable Cloud Canvases. Never inherit their last-selected Cloud
    // history location: the read-only shell has no /api/cloud/library route.
    initialSnapshotLocation = window.PENECHO_CONFIG?.browserDraftId ? "device" : window.PENECHO_CONFIG?.runtime === "viewer"
      ? "device"
      : ["device", "server", "cloud"].includes(storedSnapshotLocation) ? storedSnapshotLocation : window.PENECHO_CONFIG?.runtime === "cloud" ? "cloud" : "server",
    initialAiEffort = storedAiEffort || configuredAiEffort || "config",
    initialAiTimeout = Number.isFinite(configuredAiTimeout) && configuredAiTimeout >= 10000 ? configuredAiTimeout : DEFAULT_AI_TIMEOUT;
  function canvasClientId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const AI_CONNECTION_STORAGE_KEY = "penecho-ai-connection-id",
    AI_CLIENT_ID = canvasClientId();
  function aiConnectionScope(hosted = false) {
    const config = window.PENECHO_CONFIG || {}, cloud = config.runtime === "cloud";
    const account = String(config.connectionAccountId || "");
    if (cloud || hosted) {
      // A guest with free AI has one connection, the free model; nothing is chosen and nothing is stored.
      if (!account) return cloud && hosted && config.guestCanvas === true && config.guestAiModelId ? `${location.origin}:guest:cloud:hosted` : "";
      const origin = cloud ? location.origin : String(config.cloudOrigin || "https://penecho.ai");
      const owner = `${origin}:${account}:${cloud ? "cloud" : "local"}`;
      return hosted ? `${owner}:hosted` : config.linkedDeviceId ? `${owner}:device:${config.linkedDeviceId}` : "";
    }
    return `local:${location.origin}`;
  }
  function aiConnectionStorageKey(hosted = false) {
    const scope = aiConnectionScope(hosted);
    return scope ? `${AI_CONNECTION_STORAGE_KEY}:${scope}` : "";
  }
  function selectedAiConnectionId() {
    if (window.PENECHO_CONFIG?.guestCanvas === true) {
      const key = aiConnectionStorageKey(true), stored = key ? String(localStorage.getItem(key) || "").trim() : "";
      if (/^hosted:[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(stored)
        && (!hostedSettings.models.length || hostedSettings.models.some(model => `hosted:${model.id}` === stored))) {
        return stored;
      }
      return window.PENECHO_CONFIG.guestAiModelId ? `hosted:${window.PENECHO_CONFIG.guestAiModelId}` : "default";
    }
    const hostedKey = aiConnectionStorageKey(true), localKey = aiConnectionStorageKey();
    const hosted = hostedKey && localStorage.getItem(`${hostedKey}:selected`) === "true";
    const key = hosted ? hostedKey : localKey;
    const legacy = window.PENECHO_CONFIG?.runtime !== "cloud" ? localStorage.getItem(AI_CONNECTION_STORAGE_KEY) : null;
    const id = String((key && localStorage.getItem(key)) || (!hosted && legacy && !legacy.startsWith("hosted:") ? legacy : "default")).trim();
    return id === "default" || id === "cli-override" || /^(?:hosted:)?[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id) ? id : "default";
  }
  function storeAiConnectionSelection(id) {
    const hosted = id.startsWith("hosted:"), key = aiConnectionStorageKey(hosted), hostedKey = aiConnectionStorageKey(true);
    if (!key) return false;
    localStorage.setItem(key, id);
    if (hostedKey) localStorage.setItem(`${hostedKey}:selected`, String(hosted));
    if (window.PENECHO_CONFIG?.guestCanvas === true && hosted) window.PENECHO_CONFIG.guestAiModelId = id.slice(7);
    return true;
  }
  function aiConnectionSelectionError() {
    return Object.assign(Error(t("canvasAgentConnectionStale")), { code:"CONNECTION_STALE" });
  }
  async function validateAiConnectionSelection(connectionId, scope) {
    const hosted = connectionId.startsWith("hosted:");
    if (!scope || aiConnectionScope(hosted) !== scope || selectedAiConnectionId() !== connectionId) throw aiConnectionSelectionError();
    if (hosted) {
      await loadHostedModels();
      if (aiConnectionScope(true) !== scope || selectedAiConnectionId() !== connectionId || !hostedSettings.models.some(model => `hosted:${model.id}` === connectionId)) throw aiConnectionSelectionError();
      return;
    }
    await window.PenEchoLinkedDevice?.refresh({ ifNeeded:true });
    if (aiConnectionScope() !== scope || selectedAiConnectionId() !== connectionId) throw aiConnectionSelectionError();
    const response = await fetch("/api/settings/connections", { headers:authenticatedApiHeaders(), signal:AbortSignal.timeout(12000) });
    const body = await response.json();
    if (aiConnectionScope() !== scope || selectedAiConnectionId() !== connectionId) throw aiConnectionSelectionError();
    if (!response.ok) throw Object.assign(Error(body.message || body.error || t("settingsLoadFailed")), { code:body.code || body.error });
    settings.connections = Array.isArray(body.connections) ? body.connections : [];
    settings.connectionScope = scope;
    syncLocalConnectionSelection();
    renderConnectionLists();
    const valid = settings.connections.some(connection => connection.id === connectionId);
    if (!valid) throw aiConnectionSelectionError();
  }
  function authenticatedApiHeaders(headers = {}) {
    const csrf = window.PENECHO_CONFIG?.runtime === "cloud"
      ? document.cookie.split(";").map(value => value.trim()).find(value => value.startsWith("penecho_csrf="))?.slice("penecho_csrf=".length) || ""
      : "";
    return configuredAccessSession
      ? { ...headers, "X-PenEcho-Client":AI_CLIENT_ID, "X-PenEcho-Session":configuredAccessSession, ...(csrf ? { "X-PenEcho-CSRF":decodeURIComponent(csrf) } : {}) }
      : { ...headers, "X-PenEcho-Client":AI_CLIENT_ID, ...(csrf ? { "X-PenEcho-CSRF":decodeURIComponent(csrf) } : {}) };
  }
  function aiRequestHeaders(headers = {}) {
    const id = selectedAiConnectionId();
    if (id === "default" && (window.PENECHO_CONFIG?.runtime === "cloud" || settings.connectionScope !== aiConnectionScope()
      || !settings.connections.some(connection => connection.id === "default"))) throw aiConnectionSelectionError();
    return { ...authenticatedApiHeaders(headers), "X-PenEcho-Connection":id };
  }
  function canvasAssetUrl(name) {
    // Cloud-served shells (remote canvas + read-only viewer) live under nested
    // routes (/canvas/community/:id, /canvas/view/:id), so assets must resolve
    // against the canvas root rather than the page URL.
    const runtime = window.PENECHO_CONFIG?.runtime;
    const base = runtime === "cloud" || runtime === "viewer" ? new URL("/canvas/", location.origin) : location.href;
    return new URL(name, base).href;
  }
