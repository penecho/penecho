// The Canvas's sizes, limits and parts of the page.
// The editor. Every file from here to ui-bootstrap.js runs in one closure, which the page build puts around them: they see each
// other's names and add none to the page (tooling/build/web.cjs, closure).
  function peButton(element, type = "secondary", density = "standard") {
    if (!element) return element;
    element.dataset.peButton = type;
    if (density) element.dataset.peDensity = density;
    return element;
  }
  function peChoice(element) {
    if (element) element.dataset.peHit = "choice";
    return element;
  }
  // An AI client opened this Canvas beside its conversation (mode=companion).
  // Minimal and full views present the same document in this tab. The choice
  // lives in sessionStorage only and never changes stored Canvas preferences.
  const CANVAS_COMPANION_REQUESTED = (() => {
    try { return window.PENECHO_CONFIG?.runtime !== "viewer" && new URLSearchParams(location.search).get("mode") === "companion"; }
    catch { return false; }
  })();
  function canvasCompanionViewKey() {
    return `penecho-companion-view:${window.PENECHO_CONFIG?.browserDraftId || location.pathname}`;
  }
  let canvasCompanionView = "";
  if (CANVAS_COMPANION_REQUESTED) {
    try { canvasCompanionView = sessionStorage.getItem(canvasCompanionViewKey()) === "full" ? "full" : "minimal"; }
    catch { canvasCompanionView = "minimal"; }
    document.documentElement.dataset.penechoCompanion = canvasCompanionView;
  }
  function canvasCompanionMinimal() {
    return canvasCompanionView === "minimal";
  }
  // A visitor to penecho.ai who is not signed in. Such a guest has AI on the Canvas only while PenEcho offers a free model
  // there (GET /api/v1/guest/ai: one model, an allowance for the day); without it the Canvas is for drawing, and AI asks to sign in.
  // The free model's id is kept on PENECHO_CONFIG.guestAiModelId ("" = no free AI), beside guestCanvas.
  const canvasGuestAi = { checked:false, usedUp:false, defaultModelId:"", remaining:null, limit:null };
  function canvasGuest() {
    return window.PENECHO_CONFIG?.guestCanvas === true;
  }
  function canvasTrialDraft() {
    const config = window.PENECHO_CONFIG || {};
    return config.runtime === "cloud" && Boolean(config.browserDraftId) && config.browserCanvasEditing
      && !CANVAS_COMPANION_REQUESTED && !config.browserDraftConnected && !config.browserDraftBlocked
      && !config.folderProject && !config.liveShare && !config.playground;
  }
  function canvasGuestAiRestricted() {
    return window.PENECHO_CONFIG?.guestCanvas === true && !window.PENECHO_CONFIG.guestAiModelId;
  }
  function setCanvasGuestAi(offer) {
    const on = offer?.available === true && Boolean(offer.model?.id);
    canvasGuestAi.checked = true;
    canvasGuestAi.usedUp = !on && ["guest_limit", "network_limit", "budget"].includes(offer?.reason);
    canvasGuestAi.defaultModelId = on ? String(offer.model.id) : "";
    canvasGuestAi.remaining = Number.isFinite(Number(offer?.remaining)) ? Number(offer.remaining) : null;
    canvasGuestAi.limit = Number.isFinite(Number(offer?.limit)) ? Number(offer.limit) : null;
    if (!on) {
      window.PENECHO_CONFIG.guestAiModelId = "";
    } else {
      const stored = localStorage.getItem(`${AI_CONNECTION_STORAGE_KEY}:${location.origin}:guest:cloud:hosted`) || "";
      const match = stored.match(/^hosted:([0-9a-f]{8}-[0-9a-f-]{27})$/i);
      window.PENECHO_CONFIG.guestAiModelId = match && (!hostedSettings.models.length || hostedSettings.models.some(model => model.id === match[1]))
        ? match[1]
        : canvasGuestAi.defaultModelId;
    }
    if (on) document.documentElement.dataset.penechoGuestAiOn = "true";
    else delete document.documentElement.dataset.penechoGuestAiOn;
  }
  if (canvasGuest()) document.documentElement.dataset.penechoGuestAi = "true";
  const SIZE = 20000,
    TILE = 512,
    DIRTY_MASK_SCALE = 0.25,
    INITIAL_CANVAS_SCALE = 0.5,
    CANVAS_DOWNLOAD_RESOLUTION_SCALE = 1.5,
    EXPORT_MAX_DIMENSION = 16384,
    EXPORT_MAX_PIXELS = 64 * 1024 * 1024,
    MAX_ATLAS_WIDTH = 2048,
    MAX_ATLAS_HEIGHT = 1536,
    FOCUS_INSET_ENABLED = false,
    MAX_LASSO_POINTS = 4096,
    MAX_HISTORY = 30,
    DEFAULT_AUTO_DELAY = 5000,
    DEFAULT_AI_TIMEOUT = 260000,
    PEN_SIZE_MIN = 3,
    PEN_SIZE_MAX = 8,
    screen = document.querySelector("#screen"),
    view = document.querySelector("#viewport"),
    canvasNavigationLock = document.querySelector("#canvasNavigationLock"),
    canvasViewButton = document.querySelector("#canvasViewBtn"),
    canvasViewActions = document.querySelector("#canvasViewActions"),
    canvasViewDownloadButton = document.querySelector("#canvasViewDownloadBtn"),
    canvasViewCloseButton = document.querySelector("#canvasViewCloseBtn"),
    eraserToolControl = document.querySelector("#eraserToolControl"),
    eraserToolButton = document.querySelector("#eraserToolBtn"),
    eraserToolMenu = document.querySelector("#eraserToolMenu"),
    eraserFreehandButton = document.querySelector("#eraserFreehandBtn"),
    eraserAreaButton = document.querySelector("#eraserAreaBtn"),
    ctx = screen.getContext("2d"),
    animationLayer = document.querySelector("#animationLayer"),
    animationCtx = animationLayer.getContext("2d"),
    widgetLayer = document.querySelector("#widgetLayer"),
    selectedWidgetMaterial = document.querySelector("#selectedWidgetMaterial"),
    placedContentLayer = document.querySelector("#placedContentLayer"),
    placedContentCtx = placedContentLayer.getContext("2d"),
    textContentLayer = document.querySelector("#textContentLayer"),
    textContentCtx = textContentLayer.getContext("2d"),
    summonLayer = document.querySelector("#summonLayer"),
    inkLayer = document.querySelector("#inkLayer"),
    inkCtx = inkLayer.getContext("2d"),
    liveInkLayer = document.querySelector("#liveInkLayer"),
    liveInkCtx = liveInkLayer.getContext("2d", window.PenEchoIPadCanvas ? { desynchronized: true } : undefined) || liveInkLayer.getContext("2d"),
    interactionLayer = document.querySelector("#interactionLayer"),
    interactionCtx = interactionLayer.getContext("2d"),
    objectChromeLayer = document.querySelector("#objectChromeLayer"),
    animationControls = document.querySelector("#animationControls"),
    animationPlayPause = document.querySelector("#animationPlayPause"),
    animationRestart = document.querySelector("#animationRestart"),
    animationDelete = document.querySelector("#animationDelete"),
    pluginButton = document.querySelector("#pluginButton"),
    pluginPopover = document.querySelector("#pluginPopover"),
    pluginOptions = document.querySelector("#pluginOptions"),
    pluginClose = document.querySelector("#pluginClose"),
    pluginRefresh = document.querySelector("#pluginRefresh"),
    pluginLocalTab = document.querySelector("#pluginLocalTab"),
    pluginCreateTab = document.querySelector("#pluginCreateTab"),
    pluginServerTab = document.querySelector("#pluginServerTab"),
    pluginLocalPanel = document.querySelector("#pluginLocalPanel"),
    pluginCreatePanel = document.querySelector("#pluginCreatePanel"),
    pluginServerPanel = document.querySelector("#pluginServerPanel"),
    pluginLocalCount = document.querySelector("#pluginLocalCount"),
    pluginCatalogStatus = document.querySelector("#pluginCatalogStatus"),
    pluginCreateForm = document.querySelector("#pluginCreateForm"),
    pluginSimpleTemplate = document.querySelector("#pluginSimpleTemplate"),
    pluginTitle = document.querySelector("#pluginTitle"),
    pluginDocumentEditor = document.querySelector("#pluginDocumentEditor"),
    pluginDocumentBytes = document.querySelector("#pluginDocumentBytes"),
    pluginStylesEditor = document.querySelector("#pluginStylesEditor"),
    pluginStylesUploadButton = document.querySelector("#pluginStylesUploadButton"),
    pluginStylesUpload = document.querySelector("#pluginStylesUpload"),
    pluginStylesBytes = document.querySelector("#pluginStylesBytes"),
    pluginStylesPreview = document.querySelector("#pluginStylesPreview"),
    pluginDocumentStatus = document.querySelector("#pluginDocumentStatus"),
    pluginImprove = document.querySelector("#pluginImprove"),
    pluginSave = document.querySelector("#pluginSave"),
    status = document.querySelector("#status"),
    coords = document.querySelector("#coords"),
    canvasZoomLevel = document.querySelector("#canvasZoomLevel"),
    canvasHint = document.querySelector("#canvasHint"),
    debugList = document.querySelector("#debugEvents"),
    debugRequest = document.querySelector("#debugRequest"),
    embodiment = document.querySelector("#aiEmbodiment"),
    aiOrb = document.querySelector("#aiOrb"),
    selectionOverlayLayer = document.querySelector("#selectionOverlayLayer"),
    selectionToolbar = document.querySelector("#selectionToolbar"),
    selectionTypesetButton = document.querySelector("#selectionTypesetBtn"),
    selectionDeleteButton = document.querySelector("#selectionDeleteBtn"),
    selectionCancelButton = document.querySelector("#selectionCancelBtn"),
    imagePickerButton = document.querySelector("#imagePickerBtn"),
    clipboardCopyButton = document.querySelector("#clipboardCopyBtn"),
    imagePickerInput = document.querySelector("#imagePickerInput"),
    imageMaterialLayer = document.querySelector("#imageMaterialLayer"),
    imageSelectionMaterial = document.querySelector("#imageSelectionMaterial"),
    textEditorLayer = document.querySelector("#textEditorLayer"),
    textInputHint = document.querySelector("#textInputHint"),
    canvasMain = document.querySelector("main"),
    settingsLayer = document.querySelector("#settingsLayer"),
    settingsBackdrop = document.querySelector("#settingsBackdrop"),
    settingsPanel = document.querySelector("#settingsPanel"),
    settingsButton = document.querySelector("#settingsBtn"),
    settingsCloseButton = document.querySelector("#settingsClose"),
    settingsOpenApi = document.querySelector("#settingsOpenApi"),
    settingsOpenSearch = document.querySelector("#settingsOpenSearch"),
    settingsSearchEntryStatus = document.querySelector("#settingsSearchEntryStatus"),
    settingsOpenSystem = document.querySelector("#settingsOpenSystem"),
    configurationLayer = document.querySelector("#configurationLayer"),
    configurationBackdrop = document.querySelector("#configurationBackdrop"),
    configurationPanel = document.querySelector("#configurationPanel"),
    configurationBody = document.querySelector("#configurationBody"),
    configurationTitle = document.querySelector("#configurationTitle"),
    configurationSubtitle = document.querySelector("#configurationSubtitle"),
    configurationClose = document.querySelector("#configurationClose"),
    connectionManager = document.querySelector("#connectionManager"),
    connectionLimitText = document.querySelector("#connectionLimitText"),
    settingsConnectionList = document.querySelector("#settingsConnectionList"),
    settingsConnectionQuickList = document.querySelector("#settingsConnectionQuickList"),
    settingsConnectionStatus = document.querySelector("#settingsConnectionStatus"),
    settingsAddConnection = document.querySelector("#settingsAddConnection"),
    canvasSettingsForm = document.querySelector("#canvasSettingsForm"),
    settingsProvider = document.querySelector("#settingsProvider"),
    settingsApiFields = document.querySelector("#settingsApiFields"),
    settingsApiPresetFields = document.querySelector("#settingsApiPresetFields"),
    settingsApiRegion = document.querySelector("#settingsApiRegion"),
    settingsApiService = document.querySelector("#settingsApiService"),
    settingsKimiSignup = document.querySelector("#settingsKimiSignup"),
    settingsKimiSignupLink = document.querySelector("#settingsKimiSignupLink"),
    settingsCliFields = document.querySelector("#settingsCliFields"),
    settingsKimiCliRecommendation = document.querySelector("#settingsKimiCliRecommendation"),
    settingsCliModel = document.querySelector("#settingsCliModel"),
    settingsCliPath = document.querySelector("#settingsCliPath"),
    settingsCliStatus = document.querySelector("#settingsCliStatus"),
    settingsCliStatusTitle = document.querySelector("#settingsCliStatusTitle"),
    settingsCliStatusDetail = document.querySelector("#settingsCliStatusDetail"),
    settingsCliCommandRow = document.querySelector("#settingsCliCommandRow"),
    settingsCliCommand = document.querySelector("#settingsCliCommand"),
    settingsCliCopyCommand = document.querySelector("#settingsCliCopyCommand"),
    settingsApiFormat = document.querySelector("#settingsApiFormat"),
    settingsApiUrl = document.querySelector("#settingsApiUrl"),
    settingsApiModel = document.querySelector("#settingsApiModel"),
    settingsApiModelOptions = document.querySelector("#settingsApiModelOptions"),
    settingsApiModelPresets = document.querySelector("#settingsApiModelPresets"),
    settingsFetchModels = document.querySelector("#settingsFetchModels"),
    settingsFetchModelsLabel = settingsFetchModels?.querySelector("[data-i18n='settingsFetchModels']"),
    settingsApiKey = document.querySelector("#settingsApiKey"),
    settingsApiSaved = document.querySelector("#settingsApiSaved"),
    settingsDeepSeekSearchProvider = document.querySelector("#settingsDeepSeekSearchProvider"),
    settingsOpenCodeGoSearchSetup = document.querySelector("#settingsOpenCodeGoSearchSetup"),
    settingsDeepSeekSearchApiKey = document.querySelector("#settingsDeepSeekSearchApiKey"),
    settingsDeepSeekSearchSaved = document.querySelector("#settingsDeepSeekSearchSaved"),
    settingsTavilyApiKey = document.querySelector("#settingsTavilyApiKey"),
    settingsTavilySaved = document.querySelector("#settingsTavilySaved"),
    settingsSearchTestResults = document.querySelector("#settingsSearchTestResults"),
    settingsSearchTestFlashLabel = document.querySelector("#settingsSearchTestFlashLabel"),
    settingsEffort = document.querySelector("#settingsEffort"),
    settingsEffortCombobox = document.querySelector("#settingsEffortCombobox"),
    settingsEffortToggle = document.querySelector("#settingsEffortToggle"),
    settingsEffortOptions = document.querySelector("#settingsEffortOptions"),
    settingsMaxTokens = document.querySelector("#settingsMaxTokens"),
    settingsAgentTurnLimit = document.querySelector("#settingsAgentTurnLimit"),
    settingsTimeout = document.querySelector("#settingsTimeout"),
    settingsAutoDelay = document.querySelector("#settingsAutoDelay"),
    settingsImageFormat = document.querySelector("#settingsImageFormat"),
    settingsTraceToggle = document.querySelector("#settingsTraceToggle"),
    settingsTraceLimit = document.querySelector("#settingsTraceLimit"),
    settingsSaveButton = document.querySelector("#settingsSave"),
    settingsTestConnection = document.querySelector("#settingsTestConnection"),
    settingsTestSearch = document.querySelector("#settingsTestSearch"),
    settingsInstallCli = document.querySelector("#settingsInstallCli"),
    settingsEditorCancel = document.querySelector("#settingsEditorCancel"),
    settingsSaveStatus = document.querySelector("#settingsSaveStatus"),
    settingsAutoToggle = document.querySelector("#settingsAutoToggle"),
    settingsCanvasHintsToggle = document.querySelector("#settingsCanvasHintsToggle"),
    settingsWidgetShadowToggle = document.querySelector("#settingsWidgetShadowToggle"),
    summonToggle = document.querySelector("#summonToggle");

  function clampPenWidth(value) {
    const width = Number(value);
    if (!Number.isFinite(width)) return PEN_SIZE_MIN;
    return Math.max(PEN_SIZE_MIN, Math.min(PEN_SIZE_MAX, width));
  }
  const ZH = window.PENECHO_LOCALES?.zh || {};
  const DRAW = window.PENECHO_DRAW;
  const SELECT = window.PENECHO_SELECTION;
  const TOUR = window.PENECHO_TOUR;
  const MIXED_TEXT = window.PENECHO_MIXED_TEXT;
  const ANIMATION = window.PENECHO_ANIMATION;
  const PLUGINS = window.PENECHO_PLUGINS;
  const SUMMON = window.PENECHO_SUMMON;
  const API_PRESETS = Object.freeze({
    ...PenEchoApiPresets.presets,
    "kimi-global-api":Object.freeze({ family:"kimi", region:"global", service:"api", format:"openai", url:"https://api.moonshot.ai/v1", model:"kimi-k3" }),
    "kimi-china-api":Object.freeze({ family:"kimi", region:"china", service:"api", format:"openai", url:"https://api.moonshot.cn/v1", model:"kimi-k3" }),
    "kimi-global-coding":Object.freeze({ family:"kimi", region:"global", service:"coding", format:"openai", url:"https://api.kimi.com/coding/v1", model:"k3" }),
    "kimi-china-coding":Object.freeze({ family:"kimi", region:"china", service:"coding", format:"openai", url:"https://api.kimi.com/coding/v1", model:"k3" }),
    "minimax-global-api":Object.freeze({ family:"minimax", region:"global", service:"api", format:"openai", url:"https://api.minimax.io/v1", model:"MiniMax-M3" }),
    "minimax-china-api":Object.freeze({ family:"minimax", region:"china", service:"api", format:"openai", url:"https://api.minimaxi.com/v1", model:"MiniMax-M3" }),
    "minimax-global-coding":Object.freeze({ family:"minimax", region:"global", service:"coding", format:"anthropic", url:"https://api.minimax.io/anthropic", model:"MiniMax-M3" }),
    "minimax-china-coding":Object.freeze({ family:"minimax", region:"china", service:"coding", format:"anthropic", url:"https://api.minimaxi.com/anthropic", model:"MiniMax-M3" }),
  });
  const KIMI_SIGNUP = Object.freeze({
    api:Object.freeze({
      global:Object.freeze({ url:"https://platform.kimi.ai?aff=penecho", label:"settingsKimiApiSignupGlobal" }),
      china:Object.freeze({ url:"https://platform.kimi.com?aff=penecho", label:"settingsKimiApiSignupChina" }),
    }),
    coding:Object.freeze({ url:"https://www.kimi.com/code?aff=penecho", label:"settingsKimiCodingSignup" }),
  });
  const API_DEFAULTS = Object.freeze({
    openai:Object.freeze({ format:"openai", url:"https://api.openai.com/v1", model:"gpt-5.6-sol" }),
    anthropic:Object.freeze({ format:"anthropic", url:"https://api.anthropic.com", model:"claude-opus-4-8" }),
  });
  const API_MODELS = Object.freeze({
    openai:Object.freeze(["gpt-5.6-sol"]),
    anthropic:Object.freeze(["claude-opus-4-8"]),
    kimi:Object.freeze(["k3", "kimi-k3"]),
    minimax:Object.freeze(["MiniMax-M3", "MiniMax-M2.7"]),
  });
  const ILLUSTRATION_STYLE_STORAGE_KEY = "penecho-illustration-style", ILLUSTRATION_BACKGROUND_STORAGE_KEY = "penecho-illustration-background";
  const AI_COLOR_STORAGE_KEY = "penecho-ai-color",
    AI_COLOR_DEFAULT = "#2563eb";
  const AI_FONT_STORAGE_KEY = "penecho-ai-font",
    AI_FONT_DEFAULT = "ui-rounded, system-ui, sans-serif",
    AI_FONT_HANDWRITTEN = "Bradley Hand, Segoe Print, Comic Sans MS, cursive",
    AI_FONT_HANDWRITTEN_LEGACY = "Segoe Print, Comic Sans MS, cursive",
    AI_FONT_OPTIONS = new Set([
      AI_FONT_DEFAULT,
      AI_FONT_HANDWRITTEN,
      "Georgia, serif",
      "system-ui, sans-serif",
    ]),
    TEXT_EDITOR_DEFAULT_WIDTH = 320,
    TEXT_EDITOR_DEFAULT_HEIGHT = 168,
    TEXT_EDITOR_MIN_WIDTH = 170,
    TEXT_EDITOR_MIN_HEIGHT = 96,
    TEXT_EDITOR_FONT_CSS = 17,
    TEXT_EDITOR_PREVIEW_INTERVAL_MS = 80,
    TEXT_EDITOR_FONT_FAMILY = "ui-rounded, system-ui, sans-serif",
    TEXT_INPUT_MAX_LENGTH = 2000,
    MAX_VISIBLE_TEXT_BOXES = 50,
    MIXED_FORMULA_MAX_LENGTH = 512,
    AI_TEXT_MAX_LENGTH = 1000,
    COPY_STATUS_MS = 1600,
    NAVIGATION_HINT_VISIBLE_MS = 5000,
    ANIMATION_CONTROLS_VISIBLE_MS = 10000;
  function normalizeToolbarReasoningEffort(value) {
    if (typeof value !== "string") return "";
    const effort = value.trim().toLowerCase();
    return effort && effort.length <= 128 && !/[\r\n\0]/.test(effort) ? effort : "";
  }
  const MAX_SHARP_OVERLAY_PIXELS = 8000000,
    MAX_SHARP_OVERLAY_ITEM_PIXELS = 2500000,
    MAX_VISIBLE_ANIMATIONS = 100,
    MAX_VISIBLE_WIDGETS = 100,
    MAX_VISIBLE_IMAGES = 100,
    MAX_IMAGE_SOURCE_BYTES = 32 * 1024 * 1024,
    MAX_IMAGE_DIMENSION = 2048,
    MAX_IMAGE_PIXELS = 16 * 1024 * 1024,
    MAX_WIDGET_HTML_LENGTH = 200000,
    MAX_WIDGET_COPY_TEXT_LENGTH = 16000,
    MAX_VISUAL_EXPLAINER_SOURCE_LENGTH = 240000,
    MAX_DIAGRAM_SOURCE_BYTES = 100 * 1024,
    MAX_WIDGET_CONTENT_DIMENSION = 1000000,
    WIDGET_SNAPSHOT_TIMEOUT_MS = 20000,
    WIDGET_HISTORY_SNAPSHOT_WAIT_MS = 3000,
    // Widget hosts share one renderer; more parallel DOM renders only slow all.
    WIDGET_SNAPSHOT_CONCURRENCY = 2,
    // PenEchoLLM classification waits this long for Widget pixels before it
    // keeps the local suggestions instead of sending an incomplete image.
    WIDGET_CLASSIFY_SNAPSHOT_TIMEOUT_MS = 8000,
    // Automatic ink/result ranking may share a same-version image this recent.
    WIDGET_CLASSIFY_SNAPSHOT_REUSE_MS = 2000,
    // Canvas AI proceeds after this wait and marks unavailable Widgets.
    AI_WIDGET_SNAPSHOT_WAIT_MS = 6000;
  const PLUGIN_TEMPLATE_DOCUMENTS = Object.freeze({
    simple: `---
penecho-plugin: 1
id: air-quality
name: Air Quality
name-zh: 空气质量
version: 1
description: Show air quality for a place in a live canvas widget.
description-zh: 根据地点在画布组件中显示空气质量。
category: Environment
category-zh: 环境
source: Public web API
connect:
recommended-refresh-seconds: 900
---

# Air Quality

我需要根据地点, 显示空气质量.

## Output contract

Return exactly one html_widget command and no prose, with pluginId:"air-quality". Generate a complete responsive HTML document that uses the place from the user's request, displays the most important air-quality information clearly, matches the current PenEcho theme when host context exposes it, and keeps the outer layout transparent by default. Use a contained opaque or translucent surface only when it materially improves legibility or semantic grouping.

## Runtime rules

The generated HTML must fetch data directly in the user's browser, own its refresh timer, and show loading, error, and last-update states. Improve with AI before saving so this draft gains exact browser-accessible API origins, endpoint URLs, parameters, response fields, and instructions for constructing and using those URLs inside the HTML.

## One-shot example

User writes “我需要根据地点, 显示空气质量”, names a place, and points to an empty area. Produce one html_widget there that uses that place in its API requests and displays the resulting air-quality information in large readable type.`,
  });
  const PLUGIN_TEMPLATE_STYLES = Object.freeze({ simple:"" });
