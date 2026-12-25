// What a Widget is told, and the picture kept of it.
  function sendWidgetInit(widget) {
    if (!widget.frame?.contentWindow || !widget.hostReady || widget.initialized || widget.renderActive === false) return;
    const manifest = pluginManifests.get(widget.pluginId);
    if (!manifest) return;
    let imageAssets={};
    try {if(typeof canvasImageAssetsForHtml==="function")imageAssets=canvasImageAssetsForHtml(widget.html,widget.mcpAssetDocumentId?canvasDocuments.records.get(widget.mcpAssetDocumentId):canvasDocumentsCurrent());}
    catch { /* The host reports missing attachments without aborting Canvas rendering. */ }
    widget.initialized = true;
    widget.mcpDocumentLoaded = false;
    widget.frame.contentWindow.postMessage({
      type:"penecho-widget-init",
      title:widget.title,
      html:widget.html,
      language:state.language === "zh" ? "zh" : "en",
      imageAssets,
      pluginStyles:manifest.styles || "",
      ...(widget.sourceFormat ? { sourceFormat:widget.sourceFormat } : {}),
      ...(widget.frameworkVersion ? { frameworkVersion:widget.frameworkVersion } : {}),
    }, widget.hostOrigin || location.origin);
  }
  function syncWidgetHostLanguages(language=state.language) {
    const widgets=[...state.widgets,...(state.pendingWidget?[state.pendingWidget]:[]),...(typeof mcpRuntime!=="undefined"?[...mcpRuntime.previews.values()]:[])];
    for(const widget of new Set(widgets))if(widget.hostReady&&widget.frame?.contentWindow)widget.frame.contentWindow.postMessage({type:"penecho-widget-language",language:language==="zh"?"zh":"en"},widget.hostOrigin||location.origin);
  }
  window.addEventListener("penecho:languagechange",event=>syncWidgetHostLanguages(event.detail?.language));
  function sendWidgetHostState(widget, scaleX, scaleY, force = false) {
    if (scaleX === undefined || scaleY === undefined) {
      const companionDiagram = companionResponsiveDiagramFrame(widget);
      scaleX = companionDiagram ? state.scale : state.scale * widget.w / widget.contentW;
      scaleY = companionDiagram ? state.scale : state.scale * widget.h / widget.contentH;
    }
    // Presentation uses its page scale independently of Canvas zoom.
    if (widget.maximized) scaleX = scaleY = widgetPresentationScale(widget);
    const interactive = canvasWidgetInteractive(widget),
      explicit = interactive && state.interactingWidgetId === widget.id,
      selectable = canvasWidgetSelectionEnabled() || (!state.viewMode && state.mode === "hand" && !state.spacePan),
      selected = !state.viewMode && ["hand", "select"].includes(state.mode) && !explicit && (widget.pending === true || (state.widgetEdit?.id === widget.id && state.selectedWidgetId === widget.id)),
      inputKey = `${interactive}:${explicit}:${selectable}:${selected}`;
    if (widget.inputPolicyKey !== inputKey) {
      widget.inputPolicyKey = inputKey;
      widget.shell?.classList.toggle("is-live", interactive);
      widget.shell?.classList.toggle("is-interacting", explicit);
      widget.shell?.classList.toggle("is-selected", selected);
      if (widget.frame) widget.frame.inert = !interactive;
      if (widget.shell) widget.shell.tabIndex = selectable && !widget.pending ? 0 : -1;
    }
    if (!widget.frame?.contentWindow || !widget.hostReady || !Number.isFinite(scaleX) || scaleX <= 0 || !Number.isFinite(scaleY) || scaleY <= 0) return;
    const active = widget.renderActive !== false,
      editable = typeof canvasDiagramEditable === "function" && canvasDiagramEditable(widget),
      key = `${interactive ? 1 : 0}:${editable ? 1 : 0}:${selected ? 1 : 0}:${active ? 1 : 0}:${state.navigationLocked ? 1 : 0}:${scaleX.toFixed(6)}:${scaleY.toFixed(6)}:${widget.fitContent ? 1 : 0}:${widget.fitContentAxes || ""}:${widget.maximized ? 1 : 0}`;
    syncMcpWidgetProgress(widget);
    if (!force && widget.hostStateKey === key) return;
    widget.hostStateKey = key;
    widget.frame.contentWindow.postMessage({ type:"penecho-widget-state", maximized:widget.maximized === true, fitContent:widget.fitContent === true, fitContentAxes:widget.fitContentAxes || null, selected, interactive, editable, active, navigationLocked:state.navigationLocked, scaleX, scaleY }, widget.hostOrigin || location.origin);
  }
  function markWidgetHostReady(widget) {
    widget.hostReady = true;
    widget.resolveHostReady?.();
    widget.resolveHostReady = null;
    sendWidgetInit(widget);
    sendWidgetHostState(widget, undefined, undefined, true);
  }
  function syncWidgetHostStates() {
    for (const widget of [...state.widgets, ...(state.pendingWidget ? [state.pendingWidget] : [])]) sendWidgetHostState(widget);
  }
  function decodeWidgetSnapshot(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(Error("Widget snapshot could not be decoded"));
      image.src = dataUrl;
    });
  }
  function widgetSnapshotAbortError(signal) {
    return signal?.reason instanceof Error ? signal.reason : Error("Widget snapshot request was cancelled");
  }
  function waitForWidgetSnapshot(promise,signal) {
    if(!signal)return promise;
    if(signal.aborted)return Promise.reject(widgetSnapshotAbortError(signal));
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(widgetSnapshotAbortError(signal));
      signal.addEventListener("abort",abort,{once:true});
      if(signal.aborted)abort();
      Promise.resolve(promise).then(
        value=>{signal.removeEventListener("abort",abort);resolve(value);},
        error=>{signal.removeEventListener("abort",abort);reject(error);},
      );
    });
  }
  async function requestWidgetSnapshot(widget, timeoutMs = WIDGET_SNAPSHOT_TIMEOUT_MS, requireFresh = true, signal = null, highResolution = false, fullContent = false, currentFrame = false) {
    if(signal?.aborted)throw widgetSnapshotAbortError(signal);
    highResolution = highResolution === true;
    fullContent = fullContent === true;
    timeoutMs = Math.max(250, Math.min(WIDGET_SNAPSHOT_TIMEOUT_MS, Number(timeoutMs) || WIDGET_SNAPSHOT_TIMEOUT_MS));
    const deadline = performance.now() + timeoutMs;
    // A capture that is already running is shared. Its result is accepted when
    // it still matches the Widget's current content; otherwise capture again.
    for (let joined = 0; widget.snapshotPromise && joined < 4; joined++) {
      const inFlight = widget.snapshotPromise,
        compatible = !fullContent && !widget.snapshotPromiseFullContent && (!highResolution || widget.snapshotPromiseHighResolution);
      // A lasso may join an export that is still waiting for document load.
      // Release that wait without starting a second render in the same host.
      if (currentFrame && widget.snapshotCaptureOptions) {
        widget.snapshotCaptureOptions.currentFrame = true;
        for (const [requestId, pending] of widgetSnapshotRequests) if (pending.widget === widget) {
          pending.currentFrame = true;
          widget.frame?.contentWindow?.postMessage({ type:"penecho-widget-snapshot-current-frame", requestId }, widget.hostOrigin || location.origin);
        }
      }
      if (compatible && !requireFresh) return waitForWidgetSnapshotUntil(inFlight, signal, deadline, widget);
      let captured = false;
      try { await waitForWidgetSnapshotUntil(inFlight, signal, deadline, widget); captured = true; }
      catch (error) { if (signal?.aborted || error?.details?.stage === "caller-deadline") throw error; }
      if (captured && !fullContent && widgetSnapshotFresh(widget, highResolution)) return widget.snapshotImage;
      if (widget.snapshotPromise === inFlight) break;
    }
    if (performance.now() >= deadline) throw widgetSnapshotDeadlineError(widget, "caller-deadline", timeoutMs);
    return waitForWidgetSnapshotUntil(startWidgetSnapshotCapture(widget, highResolution, fullContent, currentFrame), signal, deadline, widget);
  }
  // Freshness is measured against the Widget's content version, never against
  // whether some older image happens to exist.
  function widgetSnapshotFresh(widget, highResolution = false) {
    return Boolean(widget?.snapshotImage) && widget.snapshotVersion >= widget.contentVersion && (!highResolution || widget.snapshotHighResolution === true);
  }
  // A Widget nobody has touched since its last picture, with the same content, still looks like that picture. An autosave after ink
  // takes it as it is instead of rendering every Widget again: each render held the page 50-100 ms, and a Canvas of 20 slides
  // rendered all 20 whenever the pen paused (PE-1782). A Widget being used, focused, enlarged, or pictured long ago is drawn again.
  const WIDGET_SNAPSHOT_UNTOUCHED_MS = 120000;
  function widgetSnapshotUntouched(widget, now = performance.now()) {
    return widgetSnapshotFresh(widget) && !widget.maximized && state.interactingWidgetId !== widget.id
      && !(widget.frame && document.activeElement === widget.frame)
      && Number.isFinite(widget.snapshotTakenAt) && widget.snapshotTakenAt > (Number(widget.inputAt) || -Infinity)
      && now - widget.snapshotTakenAt < WIDGET_SNAPSHOT_UNTOUCHED_MS;
  }
  // Is that picture sharp enough for a drawing of the Canvas at this scale? A high-resolution one is the sharpest the host makes;
  // a plain one is taken at the Widget's own size, which a whole-Canvas picture of many Widgets seldom needs more than.
  function widgetSnapshotSharpEnough(widget, scale) {
    if (widget?.snapshotHighResolution === true) return true;
    const image = widget?.snapshotImage, wide = Number(image?.naturalWidth || image?.width) || 0;
    return Number.isFinite(scale) && scale > 0 && wide > 0 && wide >= Math.floor((Number(widget.w) || 0) * scale);
  }
  // What the person did inside a Widget: its host reports pointer use, and clicking into its page takes the focus from this one.
  const WIDGET_INPUT_MESSAGES = new Set(["penecho-widget-canvas-wheel", "penecho-widget-press", "penecho-widget-tap", "penecho-widget-activate",
    "penecho-widget-drag-start", "penecho-widget-drag-move", "penecho-widget-drag-end", "penecho-widget-touch-start", "penecho-widget-touch-move",
    "penecho-widget-touch-end", "penecho-widget-presentation-scroll", "penecho-widget-user-action", "penecho-graph-change", "penecho-living-ink-change", "penecho-diagram-change"]);
  function noteWidgetInput(widget) { if (widget) widget.inputAt = performance.now(); }
  globalThis.addEventListener?.("blur", () => setTimeout(() => noteWidgetInput(state.widgets.find(widget => widget.frame && widget.frame === document.activeElement)), 0));
  function widgetSnapshotDeadlineError(widget, stage, elapsedMs) {
    return Object.assign(Error("Widget snapshot timed out"), { code:"WIDGET_CAPTURE_TIMEOUT", details:{ widgetId:widget?.id || null, stage, elapsedMs:Math.round(Math.max(0, elapsedMs || 0)) } });
  }
  // A caller stops waiting at its own deadline or cancellation. The shared
  // capture continues under its own budget and still fills the cache, so a
  // cancelled request never leaves an orphaned render behind that makes the
  // Widget host refuse the next capture.
  function waitForWidgetSnapshotUntil(promise, signal, deadline, widget) {
    if (signal?.aborted) return Promise.reject(widgetSnapshotAbortError(signal));
    const started = performance.now(), timeoutMs = deadline - started;
    if (!(timeoutMs > 0)) return Promise.reject(widgetSnapshotDeadlineError(widget, "caller-deadline", 0));
    return new Promise((resolve, reject) => {
      let settled = false, timer = 0;
      const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          callback(value);
        },
        abort = () => finish(reject, widgetSnapshotAbortError(signal));
      timer = setTimeout(() => finish(reject, widgetSnapshotDeadlineError(widget, "caller-deadline", performance.now() - started)), timeoutMs);
      signal?.addEventListener("abort", abort, { once:true });
      Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error));
    });
  }
  const WIDGET_SNAPSHOT_RETRY_CODES = new Set(["WIDGET_CONTENT_CHANGED", "WIDGET_RENDER_BUSY"]),
    WIDGET_SNAPSHOT_ATTEMPTS = 3;
  function startWidgetSnapshotCapture(widget, highResolution, fullContent, currentFrame = false) {
    const options = { currentFrame };
    widget.snapshotCaptureOptions = options;
    const capture = (async () => {
      const previousActive = widget.renderActive,
        deadline = performance.now() + WIDGET_SNAPSHOT_TIMEOUT_MS;
      widget.snapshotCaptureActive = true;
      try {
        for (let attempt = 0; ; attempt++) {
          // The last attempt accepts a Widget that reported its own update
          // while rendering: continuously refreshing Widgets never settle.
          const last = attempt >= WIDGET_SNAPSHOT_ATTEMPTS - 1 || deadline - performance.now() < 4000;
          try {
            return await widgetSnapshotAttempt(widget, deadline, highResolution, fullContent, last, options);
          } catch (error) {
            if (last || !WIDGET_SNAPSHOT_RETRY_CODES.has(error?.code) || deadline - performance.now() < 1000) throw error;
            debug("widget-snapshot-retry", { widgetId:widget.id, code:error.code, attempt:attempt + 1 });
            await new Promise(resolve => setTimeout(resolve, error.code === "WIDGET_RENDER_BUSY" ? 200 : 50));
          }
        }
      } finally {
        widget.snapshotCaptureActive = false;
        if (previousActive === false && widget.shell) {
          // Recompute visibility: the person may have scrolled the Widget into
          // view while it was being captured.
          if (widget.styleRule?.style && !widget.mcpEphemeral) positionWidget(widget);
          else {
            widget.renderActive = false;
            widget.shell.classList.add("widget-offscreen");
            sendWidgetHostState(widget, undefined, undefined, true);
          }
        }
      }
    })();
    widget.snapshotPromise = capture;
    widget.snapshotPromiseFullContent = fullContent;
    widget.snapshotPromiseHighResolution = highResolution;
    const release = () => {
      if (widget.snapshotPromise !== capture) return;
      widget.snapshotPromise = null;
      widget.snapshotPromiseFullContent = false;
      widget.snapshotPromiseHighResolution = false;
      widget.snapshotCaptureOptions = null;
    };
    capture.then(release, release);
    return capture;
  }
  // One host round trip. Content races and a host that is still draining an
  // earlier render report retryable codes to startWidgetSnapshotCapture.
  async function widgetSnapshotAttempt(widget, deadline, highResolution, fullContent, acceptContentRace, options = null) {
    options ||= {};
    const started = performance.now(),
      remaining = () => Math.max(1, deadline - performance.now()),
      unavailable = stage => Object.assign(Error(t("widgetExportFailed")), { code:"WIDGET_UNMOUNTED", details:{ widgetId:widget.id, stage } }),
      captureFailure = (code, stage) => Object.assign(Error("Widget snapshot timed out"), { code, details:{ widgetId:widget.id, stage, elapsedMs:Math.round(performance.now() - started) } });
    if (!widget.frame?.contentWindow) throw unavailable("frame");
    if (!widget.hostReady) {
      if (!widget.hostReadyPromise) throw unavailable("host-ready");
      let timer = 0;
      try {
        await Promise.race([
          widget.hostReadyPromise,
          new Promise((_, reject) => { timer = setTimeout(() => reject(captureFailure("WIDGET_READY_TIMEOUT", "host-ready")), remaining()); }),
        ]);
      } finally { clearTimeout(timer); }
    }
    widget.renderActive = true;
    widget.shell?.classList.remove("widget-offscreen");
    if (!widget.initialized) sendWidgetInit(widget);
    if (!widget.frame?.contentWindow || !widget.hostReady || !widget.initialized) throw unavailable("init");
    sendWidgetHostState(widget, undefined, undefined, true);
    const requestId = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        widgetSnapshotRequests.delete(requestId);
        reject(captureFailure("WIDGET_CAPTURE_TIMEOUT", "host-response"));
      }, remaining());
      widgetSnapshotRequests.set(requestId, { widget, resolve, reject, timer, contentVersion:widget.contentVersion, highResolution, fullContent, acceptContentRace:acceptContentRace === true, currentFrame:options.currentFrame === true, sourceHtml:widget.html, frame:widget.frame });
      widget.frame.contentWindow.postMessage({ type:"penecho-widget-snapshot-request", requestId, width:widget.contentW, height:widget.contentH, timeoutMs:remaining(), highResolution, fullContent, currentFrame:options.currentFrame === true }, widget.hostOrigin || location.origin);
    });
  }
