// A Widget's frame: made, placed, shown and hidden.
  function widgetHostUrl(manifest) {
    const url = new URL(canvasAssetUrl("widget-host.html")),
      runtime = window.PENECHO_CONFIG?.runtime;
    // The editable local app isolates Widget code on the other loopback host.
    // Cloud shells serve a host with frame-ancestors 'self', so changing only
    // the hostname there would make the iframe cross-origin and CSP-blocked.
    if (runtime !== "cloud" && runtime !== "viewer") {
      if (url.hostname === "localhost") {
        url.hostname = "127.0.0.1";
        url.searchParams.set("parent-origin", location.origin);
      } else if (url.hostname === "127.0.0.1") {
        url.hostname = "localhost";
        url.searchParams.set("parent-origin", location.origin);
      }
    }
    if (configuredAccessSession) url.searchParams.set("access-session", configuredAccessSession);
    if (runtime === "cloud" || runtime === "viewer") url.searchParams.set("remote-canvas", "1");
    // General HTML and Professional Diagram renderers load pinned CDN code; data
    // plugins stay limited to the origins their manifest declares.
    if ((runtime === "cloud" || runtime === "viewer") && (manifest.id === "general" || manifest.id === "flowchart")) url.searchParams.set("public-https", "1");
    for (const origin of manifest.connect) url.searchParams.append("connect", origin);
    return url.href;
  }
  function createWidgetResizeHandle(widget, hit) {
    const handle = document.createElement("div");
    handle.className = `canvas-widget-resize-handle ${hit === "width" ? "width" : hit === "height" ? "height" : hit.startsWith("resize-") ? `corner ${hit}` : "corner resize-se"}`;
    handle.addEventListener("pointerdown", (event) => {
      if (state.viewMode || state.spacePan || !["hand", "select"].includes(state.mode) || Number(event.button) !== 0) return;
      const pending = widget === state.pendingWidget && widget.pending === true;
      if (!pending && state.interactingWidgetId !== widget.id && !showHandObjectToolbar("widget", widget)) return;
      event.preventDefault();
      event.stopPropagation();
      finishStaleWidgetHostGesture(event);
      // Move focus out of the live iframe before capturing its border gesture.
      handle.tabIndex = -1;
      handle.focus({ preventScroll:true });
      if (!beginWidgetGesture(event, clientPoint(event), { widget, hit, pending })) return;
      widget.shell?.classList.add("is-resizing");
      try { handle.setPointerCapture(event.pointerId); } catch {}
      if (!pending) beginHandToolbarOperation(event.pointerId, handToolbarKey("widget", widget.id));
    });
    handle.addEventListener("dblclick", (event) => {
      if (state.viewMode || state.spacePan || !["hand", "select"].includes(state.mode)) return;
      event.preventDefault();
      event.stopPropagation();
      requestWidgetContentFit(widget, hit);
    });
    handle.addEventListener("pointermove", (event) => {
      if (finishReleasedWidgetGesture(event) || state.widgetGesture?.id !== event.pointerId) return;
      event.preventDefault();
      updateWidgetGesture(event);
    });
    const finish = (event) => {
      if (state.widgetGesture?.id !== event.pointerId) return;
      event.preventDefault();
      finishWidgetGesture(event);
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
    return handle;
  }
  function updateWidgetHostForFrameLoad(widget, loadState) {
    const reload = loadState.observed;
    loadState.observed = true;
    if (!reload) return false;
    const waitingForHost = !widget.hostReady && widget.resolveHostReady && widget.hostReadyPromise;
    widget.initialized = false;
    widget.hostReady = false;
    widget.hostStateKey = null;
    // A capture may already wait for the previous host. Keep that unresolved
    // promise, so the reloaded host's readiness releases the existing waiter
    // instead of stranding it until the capture deadline.
    if (!waitingForHost) widget.hostReadyPromise = new Promise((resolve) => (widget.resolveHostReady = resolve));
    return true;
  }
  function mountWidget(widget) {
    if (!widget.pending && typeof noteCardWidget === "function" && noteCardWidget(widget)) void noteLibraryUpsertWidget(widget).catch(error => debug("note-backup-pending", {error:String(error.message).slice(0,160)}));
    if (widget.shell || !pluginEnabled(widget.pluginId)) return;
    const manifest = pluginManifests.get(widget.pluginId);
    if (!manifest) return;
    if (widget.widgetType === "diagram_source") {
      const runtime = diagramRuntime(),
        html = runtime?.documentFor({ sourceFormat:widget.sourceFormat, source:widget.source, title:widget.title, diagramKind:widget.diagramKind }) || "";
      if (!html || html.length > MAX_WIDGET_HTML_LENGTH) return;
      widget.html = html;
      widget.frameworkVersion = runtime.VERSION;
      widget.copyText = widget.source;
      widget.copyLabel = runtime.copyLabel(widget.sourceFormat);
    }
    const shell = document.createElement("section"),
      frame = document.createElement("iframe"),
      hostLoadState = { observed:false };
    shell.className = `canvas-widget${widget.pending ? " pending" : ""}${typeof noteCardWidget === "function" && noteCardWidget(widget) ? " canvas-note-card" : ""}`;
    shell.dataset.widgetId = widget.id;
    shell.tabIndex = widget.pending ? -1 : 0;
    shell.setAttribute("aria-label", `${widget.title}. ${t("widgetRefineHint")}`);
    shell.classList.add(`canvas-widget-instance-${widget.id.replace(/[^a-z0-9-]/g, "")}`);
    shell.addEventListener("pointerdown", (event) => {
      if (event.target === shell) handleCanvasPointerDown(event);
    });
    shell.addEventListener("keydown", (event) => {
      if (event.target === shell && event.key === "Enter") {
        event.preventDefault();
        enterWidgetInteraction(widget);
      }
    });
    frame.className = "canvas-widget-frame";
    frame.title = widget.title;
    frame.referrerPolicy = "no-referrer";
    frame.src = widgetHostUrl(manifest);
    frame.addEventListener("load", () => {
      if (widget.frame !== frame) return;
      updateWidgetHostForFrameLoad(widget, hostLoadState);
      probeWidgetHost(widget);
    });
    frame.addEventListener("focus", () => {
      if (state.viewMode) return;
      // Hand: pressing into a live Widget is using it. Only a plain click or
      // tap shows the toolbar; while it is shown, focus keeps it.
      if (state.mode === "hand" && state.interactingWidgetId !== widget.id) {
        const key = handToolbarKey("widget", widget.id);
        if (state.handToolbarTargets.has(key)) setHandToolbarHold(key, "widget-focus", true);
        return;
      }
      focusHandObject("widget", widget, "widget-focus");
    });
    frame.addEventListener("blur", () => releaseHandObjectFocus(handToolbarKey("widget", widget.id), "widget-focus"));
    shell.append(
      frame,
      createWidgetResizeHandle(widget, "width"),
      createWidgetResizeHandle(widget, "height"),
      createWidgetResizeHandle(widget, "resize"),
      ...["nw", "ne", "sw"].map(corner => createWidgetResizeHandle(widget, `resize-${corner}`)),
    );
    widgetLayer.append(shell);
    widget.shell = shell;
    widget.frame = frame;
    widget.inputPolicyKey = null;
    widget.hostOrigin = new URL(frame.src).origin;
    widget.runtimeDiagnostics = null;
    widget.visualDiagnostics = null;
    if (!(widget.visualDiagnosticWaiters instanceof Set)) widget.visualDiagnosticWaiters = new Set();
    widget.initialized = false;
    widget.hostReady = false;
    widget.hostReadyPromise = new Promise((resolve) => (widget.resolveHostReady = resolve));
    widget.hostStateKey = null;
    addWidgetStyleRule(widget);
    syncWidgetLayerOrder();
    syncCanvasWidgetCarrier();
    positionWidget(widget);
  }
  function unmountWidget(widget) {
    widget.graphHistoryInteraction = null;
    if (state.interactingWidgetId === widget.id) setWidgetInteraction(null);
    clearWidgetOwnedHandGestures(widget);
    clearHandToolbarTarget("widget", widget.id, { preserveInactive:false });
    removeWidgetStyleRule(widget);
    widget.shell?.remove();
    widget.shell = null;
    widget.frame = null;
    widget.hostOrigin = null;
    widget.initialized = false;
    widget.hostReady = false;
    // Wake a capture that is waiting for this host; it then fails immediately
    // because the host is gone, rather than blocking until its deadline.
    const releaseHostWaiters = widget.resolveHostReady;
    widget.resolveHostReady = null;
    widget.hostReadyPromise = null;
    releaseHostWaiters?.();
    for (const [requestId, pending] of widgetSnapshotRequests) {
      if (pending.widget !== widget) continue;
      clearTimeout(pending.timer);
      pending.signal?.removeEventListener("abort",pending.abort);
      pending.reject(Object.assign(Error(t("widgetExportFailed")), { code:"WIDGET_UNMOUNTED", details:{ widgetId:widget.id, stage:"unmount" } }));
      widgetSnapshotRequests.delete(requestId);
    }
  }
  function addWidgetStyleRule(widget) {
    const sheet = textEditorStyleSheet(), className = `canvas-widget-instance-${widget.id.replace(/[^a-z0-9-]/g, "")}`;
    if (!sheet) return;
    widget.styleTransformKey = null;
    try {
      sheet.insertRule(`.${className} { width: ${widget.contentW}px; height: ${widget.contentH}px; }`, sheet.cssRules.length);
      widget.styleRule = [...sheet.cssRules].find((rule) => rule.selectorText === `.${className}`) || null;
    } catch {
      widget.styleRule = null;
    }
  }
  function removeWidgetStyleRule(widget) {
    const sheet = textEditorStyleSheet(), rule = widget?.styleRule;
    if (!sheet || !rule) return;
    const index = [...sheet.cssRules].indexOf(rule);
    if (index >= 0) {
      try { sheet.deleteRule(index); } catch {}
    }
    widget.styleRule = null;
  }
  const RESPONSIVE_DIAGRAM_MARKER = /data-penecho-(?:architecture|sequence|workflow)\b/;
  let lastCompanionDiagramFit = { widgetId:null, active:false, width:0, height:0 };
  function isResponsiveDiagramWidget(widget) {
    return Boolean(widget && typeof widget.html === "string" && RESPONSIVE_DIAGRAM_MARKER.test(widget.html));
  }
  function soleResponsiveDiagramWidget() {
    if (tiles.size || state.images.length || state.textBoxes.length || state.animations.length || state.preservedSnapshotAnimations.length) return null;
    const widgets = visibleWidgets();
    if (widgets.length !== 1) return null;
    return isResponsiveDiagramWidget(widgets[0]) ? widgets[0] : null;
  }
  function companionResponsiveDiagramFrame(widget, metrics = null) {
    if (!widget || widget.maximized === true || widget.snapshotCaptureActive === true) return null;
    if (typeof canvasCompanionMinimal !== "function" || !canvasCompanionMinimal()) return null;
    if (soleResponsiveDiagramWidget() !== widget) return null;
    const rect = metrics || canvasViewportMetrics();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
    const inset = Math.max(8, Math.min(16, Math.round(rect.width * .03)));
    const availableW = Math.floor(rect.width - inset * 2);
    if (availableW >= widget.contentW - 1) return null;
    return {
      w: Math.max(240, availableW),
      h: Math.max(260, Math.floor(rect.height - inset * 2)),
      inset,
    };
  }
  function syncCompanionDiagramViewport(metrics = null) {
    if (state.drawing || state.navigationLocked || viewerAutoFitWidgetId || viewerAutoFitCanvas) return false;
    const rect = metrics || canvasViewportMetrics();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
    const minimal = typeof canvasCompanionMinimal === "function" && canvasCompanionMinimal();
    const soleDiagram = minimal ? soleResponsiveDiagramWidget() : null;
    const frame = soleDiagram ? companionResponsiveDiagramFrame(soleDiagram, rect) : null;
    if (frame) {
      const changed = lastCompanionDiagramFit.widgetId !== soleDiagram.id
        || !lastCompanionDiagramFit.active
        || Math.abs(lastCompanionDiagramFit.width - rect.width) >= 1
        || Math.abs(lastCompanionDiagramFit.height - rect.height) >= 1;
      if (changed) {
        state.scale = 1;
        state.panX = frame.inset - soleDiagram.x;
        state.panY = frame.inset - soleDiagram.y;
        lastCompanionDiagramFit = { widgetId:soleDiagram.id, active:true, width:rect.width, height:rect.height };
        return true;
      }
      return false;
    }
    if (lastCompanionDiagramFit.active) {
      const target = soleResponsiveDiagramWidget();
      lastCompanionDiagramFit = { widgetId:target?.id || null, active:false, width:rect.width, height:rect.height };
      if (target) {
        const padding = Math.max(12, Math.min(48, Math.round(Math.min(rect.width, rect.height) * .04)));
        const box = widgetBox(target);
        state.scale = Math.max(.03, Math.min(1, (rect.width - padding * 2) / Math.max(1, box.w), (rect.height - padding * 2) / Math.max(1, box.h)));
        state.panX = (rect.width - box.w * state.scale) / 2 - box.x * state.scale;
        state.panY = (rect.height - box.h * state.scale) / 2 - box.y * state.scale;
        return true;
      }
    } else if (!soleDiagram) {
      lastCompanionDiagramFit = { widgetId:null, active:false, width:rect.width, height:rect.height };
    }
    return false;
  }
  function updateWidgetRenderVisibility(widget, screenX, screenY, renderedW = widget.w * state.scale, renderedH = widget.h * state.scale) {
    if (!widget.shell) return;
    // The size kept for this frame: reading the viewport after the Widget before was moved made the browser lay out the page again, once per Widget.
    const { width:viewportWidth, height:viewportHeight } = canvasViewportMetrics(),
      displayWidth = renderedW,
      displayHeight = renderedH,
      dragging = state.widgetGesture?.widget === widget,
      intersectsViewport = viewportWidth <= 0 || viewportHeight <= 0
        || (screenX < viewportWidth && screenY < viewportHeight && screenX + displayWidth > 0 && screenY + displayHeight > 0),
      active = widget.maximized === true || widget.snapshotCaptureActive === true || dragging || intersectsViewport;
    widget.renderActive = active;
    widget.shell.classList.toggle("widget-offscreen", !active);
    if (active) sendWidgetInit(widget);
    return active;
  }
  let canvasWidgetCarrierPanX = Number.NaN;
  let canvasWidgetCarrierPanY = Number.NaN;
  let canvasWidgetCarrierPreviewScale = Number.NaN;
  function syncCanvasWidgetCarrier(previewScale = 1) {
    if (canvasWidgetCarrierPanX === state.panX && canvasWidgetCarrierPanY === state.panY && canvasWidgetCarrierPreviewScale === previewScale) return;
    const style = runtimeElementStyle(view, "canvas-widget-carrier");
    if (!style) return;
    style.setProperty("--canvas-widget-pan-x", `${state.panX}px`);
    style.setProperty("--canvas-widget-pan-y", `${state.panY}px`);
    style.setProperty("--canvas-widget-preview-scale", String(previewScale));
    canvasWidgetCarrierPanX = state.panX;
    canvasWidgetCarrierPanY = state.panY;
    canvasWidgetCarrierPreviewScale = previewScale;
  }
  function positionWidget(widget) {
    if (!widget.shell) return;
    // Entry, read-only Live Clay, and narrow companion semantic diagrams resize
    // the existing iframe without rewriting persisted Canvas geometry.
    const liveClayEntry = document.body.classList.contains("playground-entry") && widget.sourceFormat === "penecho-liveclay+json" && state.interactingWidgetId === widget.id,
      liveClayViewer = window.PENECHO_CONFIG?.runtime === "viewer" && widget.sourceFormat === "penecho-liveclay+json",
      entryMetrics = liveClayEntry ? canvasViewportMetrics() : null,
      companionDiagram = !liveClayEntry && !liveClayViewer ? companionResponsiveDiagramFrame(widget) : null,
      displayW = entryMetrics ? Math.max(1, entryMetrics.width - 24) : liveClayViewer ? Math.max(1, widget.w * state.scale) : companionDiagram ? companionDiagram.w : widget.contentW,
      displayH = entryMetrics ? Math.max(160, entryMetrics.height - 64 - (playground.open ? Math.min(300, entryMetrics.height * .4) : 64)) : liveClayViewer ? Math.max(1, widget.h * state.scale) : companionDiagram ? companionDiagram.h : widget.contentH;
    const localX = entryMetrics ? 12 - state.panX : widget.x * state.scale,
      localY = entryMetrics ? 64 - state.panY : widget.y * state.scale,
      screenX = state.panX + localX,
      screenY = state.panY + localY,
      scaleX = entryMetrics || liveClayViewer ? 1 : companionDiagram ? state.scale : state.scale * widget.w / widget.contentW,
      scaleY = entryMetrics || liveClayViewer ? 1 : companionDiagram ? state.scale : state.scale * widget.h / widget.contentH,
      declaration = widget.styleRule?.style;
    if (!declaration) return;
    const sizeKey = `${displayW}x${displayH}`;
    if (widget.styleSizeKey !== sizeKey) {
      widget.styleSizeKey = sizeKey;
      declaration.width = `${displayW}px`;
      declaration.height = `${displayH}px`;
      declaration.setProperty("--widget-natural-width", `${displayW}px`);
      declaration.setProperty("--widget-natural-height", `${displayH}px`);
    }
    const transformKey = `${localX}:${localY}:${scaleX}:${scaleY}`;
    if (widget.styleTransformKey !== transformKey) {
      widget.styleTransformKey = transformKey;
      declaration.transform = `translate3d(${localX}px,${localY}px,0) scale(${scaleX},${scaleY})`;
      declaration.setProperty?.("--widget-resize-edge-x", `${28 / scaleX}px`);
      declaration.setProperty?.("--widget-resize-edge-y", `${28 / scaleY}px`);
      declaration.setProperty?.("--widget-resize-corner-x", `${36 / scaleX}px`);
      declaration.setProperty?.("--widget-resize-corner-y", `${36 / scaleY}px`);
    }
    updateWidgetRenderVisibility(widget, screenX, screenY, displayW * scaleX, displayH * scaleY);
    sendWidgetHostState(widget, scaleX, scaleY);
  }
  function positionWidgets() {
    if (!widgetRuntimeEnabled()) return;
    syncCanvasWidgetCarrier();
    for (const widget of [...state.widgets, ...(state.pendingWidget ? [state.pendingWidget] : [])]) positionWidget(widget);
  }
  function probeWidgetHost(widget) {
    if (!widget.frame?.contentWindow) return false;
    widget.frame.contentWindow.postMessage({ type:"penecho-widget-host-probe" }, widget.hostOrigin || location.origin);
    return true;
  }
