// What the Canvas holds while it is open.
  const tiles = new Map(),
    state = {
      mode: "pen",
      previousToolMode: "pen",
      widgetReturnMode: "pen",
      eraserMode: initialEraserMode,
      scale: 0.1,
      panX: 0,
      panY: 0,
      pen: 4,
      eraser: 35,
      aiFont: initialAiFont,
      illustrationStyle: PenEchoIllustrationStyle.normalize(storedIllustrationStyle),
      illustrationBackground: PenEchoIllustrationStyle.normalizeBackground(storedIllustrationBackground),
      inkColor: "#1f2937",
      aiColor: initialAiColor,
      drawing: null,
      pointers: new Map(),
      touches: new Map(),
      touchGesture: null,
      panGesture: null,
      handToolbarTargets: new Map(),
      handToolbarActiveKey: null,
      handToolbarTimer: 0,
      handHoverKey: null,
      handPointerFocusKeys: new Map(),
      handToolbarOperationPointers: new Map(),
      handWidgetPointerIds: new Set(),
      handGestureIncludesWidget: false,
      navigationLocked: false,
      viewMode: false,
      viewTool: "hand",
      interactingWidgetId: null,
      widgetInteractionInPlace: false,
      widgetInteractionReturnTool: null,
      widgetActivationTap: null,
      handToolbarTap: null,
      widgetTouchLastTap: null,
      spacePan: false,
      wheelZoom: localStorage.getItem("penecho-wheel-zoom") === "true",
      viewModeNavigationLocked: false,
      textEditors: new Map(),
      textBoxes: [],
      textEditorStyleSheet: null,
      nextTextEditorId: 1,
      nextTextBoxId: 1,
      nextTextEditorZ: 1,
      activeTextEditorId: null,
      selectedTextBoxId: null,
      textBoxHistoryBefore: null,
      animations: [],
      nextAnimationId: 1,
      selectedAnimationId: null,
      animationGesture: null,
      animationEdit: null,
      widgets: [],
      nextWidgetId: 1,
      pendingWidget: null,
      pendingWidgetReplacement: null,
      selectedWidgetId: null,
      viewerSelectedWidgetId: null,
      widgetEdit: null,
      widgetGesture: null,
      widgetHistoryBefore: null,
      widgetRefineCandidate: null,
      widgetRefineHoverCandidate: null,
      widgetRefineConfirmation: null,
      widgetRefineHoveredWidgetId: null,
      widgetRefineButtonHoverId: null,
      widgetRefineClickPulse: null,
      widgetRefinePointer: null,
      widgetRefineHoverTimer: 0,
      widgetRefineHintTimer: 0,
      widgetHeaderHoverId: null,
      widgetHeaderPendingId: null,
      widgetHeaderHoverTimer: 0,
      widgetHeaderLeaveTimer: 0,
      widgetMessageHooked: false,
      plugins: { ...initialPlugins },
      animationFrame: 0,
      animationLastFrame: 0,
      animationFullRedraw: true,
      animationScreenBoxes: new Map(),
      animationRenderedPlayheads: new Map(),
      animationControlsTimer: 0,
      animationControlsUntil: 0,
      interactionRenderQueued: false,
      animationHistoryBefore: null,
      sharpOverlays: [],
      sharpOverlayPixels: 0,
      images: [],
      nextImageId: 1,
      selectedImageId: null,
      imageEdit: null,
      imageGesture: null,
      imageHistoryBefore: null,
      imageHandReturnMode: null,
      frontCanvasObjectKind: "image",
      frontPlacedCanvasObjectKind: "image",
      imageImporting: false,
      clipboardImporting: false,
      textInputBlockedUntil: 0,
      textTap: null,
      latestTypedInput: null,
      pending: null,
      pendingGesture: null,
      aiDraftReturnMode: null,
      pendingHistoryRestored: false,
      pointerPreview: null,
      areaEraseGesture: null,
      copyGeneration: 0,
      selection: null,
      selectionGesture: null,
      hotspotTrail: [],
      // Anonymous drafts never run PenEcho AI. Signed-in companion views keep
      // normal AI preferences, without opening the Agent panel on arrival.
      autoPreference: initialAutoEnabled,
      get auto() { return this.autoPreference && !canvasGuestAiRestricted(); },
      set auto(value) { this.autoPreference = Boolean(value); },
      summonEnabled: initialSummonEnabled,
      canvasHintsEnabled: initialCanvasHintsEnabled,
      widgetShadowEnabled: initialWidgetShadowEnabled,
      summonAnchor: null,
      timer: 0,
      autoPopoverTimer: 0,
      effortPopoverTimer: 0,
      pluginCatalogLoading: false,
      pluginCatalogLoaded: false,
      pluginCatalogError: "",
      pluginCatalogNotice: null,
      pluginDeleting: "",
      pluginDialogRestoreFocus: null,
      pluginAuthoringTemplate: "simple",
      pluginAuthoringBusy: false,
      pluginAuthoringStatus: null,
      autoDelayMs: initialAutoDelay,
      reasoningEffort: initialAiEffort,
      aiRequestTimeoutMs: initialAiTimeout,
      dirty: null,
      dirtyInkTiles: new Map(),
      dirtyInkBounds: new Map(),
      dirtyImageIds: new Set(),
      dirtyTextBoxIds: new Set(),
      autoEligible: false,
      lastUserBox: null,
      history: [],
      future: [],
      historyBefore: new Map(),
      dirtyHistoryBefore: null,
      dirtyHistorySequence: 0,
      inkBounds: new Map(),
      busy: false,
      activeAI: null,
      snapshotLoadGeneration: 0,
      snapshotLocation: initialSnapshotLocation,
      currentSnapshotId: null,
      currentSnapshotName: "",
      currentSnapshotHasExplicitName: false,
      currentCanvasSuggestedName: "",
      currentSnapshotLocation: null,
      currentSnapshotProjectId: null,
      currentSnapshotRevisionId: null,
      currentSnapshotBundleExtensions: {},
      currentSnapshotManifestExtensions: {},
      currentSnapshotPreservedAssets: [],
      canvasAgentCanvasKey: "",
      preservedSnapshotAnimations: [],
      snapshotSavedRevision: 0,
      restoreGeneration: 0,
      recognitionGeneration: 0,
      userRevision: 0,
      lastRequestId: "—",
      viewInitialized: false,
      renderQueued: false,
      language: initialLanguage,
      theme: initialTheme,
      studioPalette: initialStudioPalette,
      pageScale: initialPageScale,
      gridVisible: initialGridPreference.visible,
      gridStyle: initialGridPreference.style,
      paint: { paper: "#ead9ad", paperGrid: "#c8ae7155", outside: "#090814", border: "#7f693b" },
      navigationTimer: 0,
      navigationDeadline: 0,
      // The pointers that are moving the Canvas right now. MCP waits for them before it moves the view itself.
      canvasAgentNavigationPointerIds: new Set(),
      aiOrbIdleTimer: 0,
      statusKey: "ready",
      aiProgressEvent: null,
      canvasHintKey: null,
      canvasHintValues: null,
    };
  let textHelpInvoker = null;
  let pluginStylesPreviewReady = false,
    pluginStylesPreviewPayload = null;
  const AI_CANCELLED = "AI_CANCELLED";
  const AI_REJECTED = "AI_REJECTED";
  const AI_SUPERSEDED = "AI_SUPERSEDED";
  const COLOR_CLASS = { "#2563eb": "color-blue", "#1f2937": "color-black", "#dc2626": "color-red", "#ea580c": "color-orange", "#ca8a04": "color-gold", "#16a34a": "color-green", "#0891b2": "color-cyan", "#9333ea": "color-purple" };
  const runtimeStyleRules = new Map();
  function runtimeElementStyle(element, key) {
    if (!element || !key) return null;
    let record = runtimeStyleRules.get(key);
    if (!record) {
      const className = `penecho-runtime-${String(key).replace(/[^a-z0-9_-]/gi, "-")}`,
        sheet = textEditorStyleSheet();
      if (!sheet) return null;
      try {
        const index = sheet.cssRules.length;
        sheet.insertRule(`.${className} {}`, index);
        record = { className, style:sheet.cssRules[index]?.style || null };
        if (!record.style) return null;
        runtimeStyleRules.set(key, record);
      } catch {
        return null;
      }
    }
    element.classList.add(record.className);
    return record.style;
  }
  function pageLayoutScale() {
    const value = Number.parseFloat(window.getComputedStyle?.(document.documentElement)?.zoom);
    return Number.isFinite(value) && value > 0 ? value : 1;
  }
  function pageLayoutRect(element) {
    const rect = element?.getBoundingClientRect?.();
    if (!rect) return null;
    const scale = pageLayoutScale(), left = rect.left / scale, top = rect.top / scale,
      width = rect.width / scale, height = rect.height / scale;
    return { left, top, right:left + width, bottom:top + height, width, height };
  }
  let canvasViewportMetricsCache = null;
  let canvasViewportMetricsCacheFrame = 0;
  function invalidateCanvasViewportMetrics() {
    if (canvasViewportMetricsCacheFrame) cancelAnimationFrame(canvasViewportMetricsCacheFrame);
    canvasViewportMetricsCacheFrame = 0;
    canvasViewportMetricsCache = null;
  }
  function canvasViewportMetrics() {
    if (canvasViewportMetricsCache) return canvasViewportMetricsCache;
    const rect = view.getBoundingClientRect(),
      width = Math.max(0, Number(view.clientWidth) || rect.width),
      height = Math.max(0, Number(view.clientHeight) || rect.height),
      clientScaleX = rect.width > 0 ? width / rect.width : 1,
      clientScaleY = rect.height > 0 ? height / rect.height : 1;
    canvasViewportMetricsCache = { rect, width, height, clientScaleX, clientScaleY };
    canvasViewportMetricsCacheFrame = requestAnimationFrame(() => {
      canvasViewportMetricsCacheFrame = 0;
      canvasViewportMetricsCache = null;
    });
    return canvasViewportMetricsCache;
  }
  function canvasClientPosition(clientX, clientY) {
    const metrics = canvasViewportMetrics();
    return {
      x:(Number(clientX) - metrics.rect.left) * metrics.clientScaleX,
      y:(Number(clientY) - metrics.rect.top) * metrics.clientScaleY,
    };
  }
  function canvasClientDelta(dx, dy) {
    const metrics = canvasViewportMetrics();
    return { x:Number(dx) * metrics.clientScaleX, y:Number(dy) * metrics.clientScaleY };
  }
  function canvasElementLayoutRect(element) {
    const rect = element?.getBoundingClientRect?.(), metrics = canvasViewportMetrics();
    if (!rect) return null;
    const left = (rect.left - metrics.rect.left) * metrics.clientScaleX,
      top = (rect.top - metrics.rect.top) * metrics.clientScaleY,
      width = rect.width * metrics.clientScaleX,
      height = rect.height * metrics.clientScaleY;
    return { left, top, right:left + width, bottom:top + height, width, height };
  }
  const AI_NON_PROGRESS_STATUS_KEYS = new Set(["aiBusy", "aiDone", "aiNoVisibleResponse", "aiError", "aiCancelled", "aiCancelledForInput", "aiRequestSuperseded", "aiWidgetChanged", "aiRequestFailed"]);
  const MULTILINE_STATUS_KEYS = new Set(["widgetRefinePending"]);
  // Every stroke sets the status again, mostly to the words it already shows. A new text node makes the browser re-check
  // the page's :has() rules across the whole document, so only what differs is written, and plain text changes in place.
  const setStatus = (text, key = null) => {
    const only = status.firstChild;
    if (only && only.nodeType === 3 && !only.nextSibling) { if (only.data !== text) only.data = text; }
    else if (status.firstChild || text) status.textContent = text;
    if (status.dataset.statusKey !== (key || "")) status.dataset.statusKey = key || "";
    state.statusKey = key;
    const progress=typeof key==="string"&&key.startsWith("ai")&&!AI_NON_PROGRESS_STATUS_KEYS.has(key);
    const multiline=MULTILINE_STATUS_KEYS.has(key);
    if(!progress)state.aiProgressEvent=null;
    if(status.dataset.aiProgress!==String(progress))status.dataset.aiProgress=String(progress);
    if(status.dataset.multiline!==String(multiline))status.dataset.multiline=String(multiline);
    if(status.title!==(progress||multiline?text:""))status.title=progress||multiline?text:"";
  };
  const setStatusKey = (key) => setStatus(t(key), key);
  const t = (key) => I18N[state.language]?.[key] || I18N.en[key] || key;
  window.PenEchoI18n = Object.freeze({
    t,
    currentLanguage:() => state.language,
  });
  let canvasHintTimer = null, canvasHintDeferred = false, canvasHintNativePopoverOpen = false;
