// What a Widget says.
  function handleGraphWidgetChange(widget,message) {
    if(widget.pending || !canvasWidgetInteractive(widget))return;
    const interaction=message.interaction,
      interactionId=typeof interaction?.id==="string" && /^[a-zA-Z0-9_-]{1,80}$/.test(interaction.id)
        && ["update","end"].includes(interaction.phase) ? interaction.id : null,
      transaction=widget.graphHistoryInteraction,
      coalesce=interactionId && transaction?.id===interactionId && transaction.revision===state.userRevision
        && transaction.generation===state.recognitionGeneration && state.history.at(-1)===transaction.entry
        && !state.future.length && !hasPendingHistoryChanges();
    const update=window.PENECHO_SMART_SUGGEST?.updateGraphDocument?.(widget.html,message.document);
    if(!update || update.html.length>MAX_WIDGET_HTML_LENGTH)return;
    if(update.html===widget.html){
      if(!interactionId || interaction.phase==="end" && transaction?.id===interactionId)widget.graphHistoryInteraction=null;
      return;
    }
    if(!coalesce)save();
    recordWidgetsBefore();widget.html=update.html;widget.copyText=update.copyText;
    widget.title=(message.document.expressions.find(s=>s.trim()) || (state.language==="zh"?"图形":"Graph")).slice(0,110);
    if(widget.frame)widget.frame.title=widget.title;
    widget.shell?.setAttribute("aria-label",`${widget.title}. ${t("widgetRefineHint")}`);
    const title=widget.presentationToolbar?.querySelector(".widget-presentation-title");
    if(title){title.textContent=widget.title;title.title=widget.title;}
    widget.contentVersion++;widget.snapshotDataUrl="";state.userRevision++;state.autoEligible=false;
    const entry=saveUserCanvasChange(coalesce ? {coalesceWidgetsInto:transaction.entry} : null);
    widget.graphHistoryInteraction=interactionId && interaction.phase!=="end" && entry
      ? {id:interactionId,entry,revision:state.userRevision,generation:state.recognitionGeneration} : null;
    requestRender();return;
  }
  async function handleWidgetMessage(event) {
    const widget = [...state.widgets, ...(state.pendingWidget ? [state.pendingWidget] : []), ...(typeof mcpRuntime!=="undefined"?[...(mcpRuntime?.previews?.values()||[])]:[])].find((item) => item.frame?.contentWindow === event.source);
    if (!widget || event.origin !== (widget.hostOrigin || location.origin) || !event.data || typeof event.data !== "object") return;
    const message = event.data;
    if (message.type === "penecho-widget-viewer-scroll-result") {
      finishViewerWidgetScroll(widget, message);
      return;
    }
    if (message.type === "penecho-note-image-open") {
      if (widget.maximized && noteCardWidget(widget)) noteImageOpen(noteCardSource(widget), message.index);
      return;
    }
    if (["penecho-living-ink-change", "penecho-living-ink-download"].includes(message.type) && typeof livingInkWidgetMessage === "function") {
      livingInkWidgetMessage(widget, message);return;
    }
    if (message.type === "penecho-diagram-change" && typeof diagramWidgetMessage === "function") {
      noteWidgetInput(widget);diagramWidgetMessage(widget, message);return;
    }
    if(widget.mcpEphemeral&&!["penecho-widget-host-ready","penecho-widget-capture-ready","penecho-widget-updated","penecho-widget-snapshot","penecho-widget-snapshot-error","penecho-widget-runtime-diagnostics","penecho-visual-explainer-diagnostics"].includes(message.type))return;
    if (WIDGET_INPUT_MESSAGES.has(message.type)) noteWidgetInput(widget);
    if(message.type === "penecho-graph-change") {handleGraphWidgetChange(widget,message);return;}
    if(message.type==="penecho-widget-user-action"&&typeof canvasDocumentsWidgetAction==="function") {
      canvasDocumentsWidgetAction(widget,message);return;
    }
    if (message.type === "penecho-widget-canvas-wheel") {
      handleWidgetCanvasWheel(widget, message);
      return;
    }
    if (message.type === "penecho-widget-presentation-size") {
      // Ignore reports from an older host: page content must not resize its viewport.
      return;
    }
    if (message.type === "penecho-widget-presentation-scroll") {
      if (!widget.maximized) return;
      if (message.action === "extent" && [message.width, message.height, message.viewportWidth, message.viewportHeight].every(value => Number.isFinite(value) && value > 0 && value <= 1000000)) {
        widget.presentationScrollContent = message;
        updateWidgetPresentationScroll(widget);
      } else if (message.action === "wheel" && [message.dx, message.dy].every(value => Number.isFinite(value) && Math.abs(value) <= 100000)) {
        const scale = widget.presentationScrollMetrics?.scale || 1;
        widget.shell.scrollBy(message.dx * scale, message.dy * scale);
      } else if (message.action === "position" && [message.left, message.top].every(value => Number.isFinite(value) && value >= 0 && value <= 1000000)) {
        const metrics = widget.presentationScrollMetrics;
        if (metrics) widget.shell.scrollTo(message.left * metrics.scale, metrics.outside + message.top * metrics.scale);
      } else if (message.action === "key" && ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(message.key)) {
        const shell = widget.shell;
        if (message.key === "Home" || message.key === "End") shell.scrollTo(shell.scrollLeft, message.key === "Home" ? 0 : shell.scrollHeight);
        else shell.scrollBy(0, (message.key.startsWith("Arrow") ? 40 : shell.clientHeight * .8) * (["ArrowUp", "PageUp"].includes(message.key) || message.key === " " && message.shift ? -1 : 1));
      }
      return;
    }
    if (message.type === "penecho-widget-fit-result") {
      applyWidgetContentFit(widget, message);
      return;
    }
    if (message.type === "penecho-widget-fit" && ["width", "height", "resize"].includes(message.hit)) {
      requestWidgetContentFit(widget, message.hit);
      return;
    }
    if (message.type === "penecho-widget-exit-interaction") {
      if (state.interactingWidgetId === widget.id) setWidgetInteraction(null);
      return;
    }
    if (message.type === "penecho-widget-host-ready") {
      markWidgetHostReady(widget);
      return;
    }
    if (message.type === "penecho-widget-capture-ready") {
      if (widget.autoContentHeight) widget.autoContentHeight.documentReady = true;
      requestWidgetAutomaticContentFit(widget);
      return;
    }
    if (message.type === "penecho-widget-press") {
      raiseHandWidgetFromPress(widget);
      return;
    }
    if (message.type === "penecho-widget-tap") {
      showHandWidgetToolbarFromTap(widget);
      return;
    }
    if (validWidgetHostActivate(message)) {
      if (state.mode === "select" && !state.interactingWidgetId) {
        const target = handObjectToolbarTargetFromWidgetMessage(widget, message);
        if (target) showHandObjectToolbar(target.kind, target.object);
      }
      return;
    }
    if (validWidgetHostDrag(message)) {
      if (message.type === "penecho-widget-drag-start") beginWidgetHostDrag(widget, message);
      else if (message.type === "penecho-widget-drag-move") updateWidgetHostDrag(widget, message);
      else finishWidgetHostDrag(widget, message);
      return;
    }
    if (validWidgetHostTouch(message)) {
      if (message.type === "penecho-widget-touch-start") beginWidgetHostTouch(widget, message);
      else if (message.type === "penecho-widget-touch-move") updateWidgetHostTouch(widget, message);
      else finishWidgetHostTouch(widget, message);
      return;
    }
    if (validWidgetRuntimeDiagnostics(message)) {
      widget.runtimeDiagnostics = {
        errors:message.errors.map(error => ({ ...error, stack:[...error.stack] })),
        truncated:message.truncated,
      };
      return;
    }
    if (validVisualExplainerDiagnostics(message)) {
      widget.visualDiagnostics = structuredClone(message.diagnostics);
      for (const resolve of widget.visualDiagnosticWaiters || []) resolve(widget.visualDiagnostics);
      widget.visualDiagnosticWaiters?.clear();
      return;
    }
    if (message.type === "penecho-widget-updated") {
      if(message.loaded===true){
        widget.mcpDocumentLoaded = true;
        requestWidgetAutomaticContentFit(widget);
        for(const resolve of widget.mcpLoadWaiters||[])resolve();
        widget.mcpLoadWaiters?.clear();
      }
      widget.contentVersion++;
      widget.snapshotDataUrl = "";
      // Remember that this version came from the Widget's own runtime (data
      // refresh, finished render), not from a source edit or re-initialisation.
      widget.runtimeUpdatedVersion = widget.contentVersion;
      // A pending capture that the host started only after this load event
      // (it reports afterLoad) already shows the loaded document.
      if (message.loaded === true) for (const pending of widgetSnapshotRequests.values()) if (pending.widget === widget) pending.loadedVersion = widget.contentVersion;
      return;
    }
    if (["penecho-widget-slide", "penecho-widget-slide-error"].includes(message.type)) {
      if (typeof widgetSlideMessage === "function") widgetSlideMessage(widget, message);
      return;
    }
    if (!["penecho-widget-snapshot", "penecho-widget-snapshot-error"].includes(message.type)) return;
    const pending = widgetSnapshotRequests.get(message.requestId);
    if (!pending || pending.widget !== widget) return;
    const finishPending=()=>{
      if(widgetSnapshotRequests.get(message.requestId)!==pending)return false;
      widgetSnapshotRequests.delete(message.requestId);
      clearTimeout(pending.timer);
      pending.signal?.removeEventListener("abort",pending.abort);
      return true;
    };
    if (message.type === "penecho-widget-snapshot-error" || typeof message.dataUrl !== "string" || !message.dataUrl.startsWith("data:image/png;base64,")
      || !Number.isFinite(message.width) || message.width <= 0 || !Number.isFinite(message.height) || message.height <= 0) {
      if(!finishPending())return;
      const snapshotFailure = message.type === "penecho-widget-snapshot-error"
        ? String(message.error || t("widgetExportFailed")).replace(/[\r\n\t]+/g, " ").slice(0, 300)
        : t("widgetExportFailed");
      if (message.type === "penecho-widget-snapshot-error") console.warn("PenEcho widget snapshot failed:", snapshotFailure);
      const error=Error(snapshotFailure);
      error.code=/^WIDGET_[A-Z_]{1,40}$/.test(message.code||"")?message.code:"WIDGET_CAPTURE_FAILED";
      error.details={widgetId:widget.id,stage:String(message.details?.stage||"capture").slice(0,60),
        elapsedMs:Number.isFinite(message.details?.elapsedMs)?message.details.elapsedMs:null};
      pending.reject(error);
      return;
    }
    if(pending.decoding)return;
    pending.decoding=true;
    try {
      const snapshotImage=await decodeWidgetSnapshot(message.dataUrl);
      if(pending.signal?.aborted)throw widgetSnapshotAbortError(pending.signal);
      // A lasso accepts the captured live frame across load/runtime notices;
      // source changes still invalidate it. Other captures retain their retry policy.
      const raced=widget.contentVersion!==pending.contentVersion,
        capturedLoadedDocument=message.afterLoad===true&&pending.loadedVersion===widget.contentVersion,
        capturedCurrentFrame=pending.currentFrame&&pending.frame===widget.frame&&pending.sourceHtml===widget.html,
        acceptedRace=raced&&widget.initialized&&(pending.currentFrame
          ? capturedCurrentFrame&&widget.runtimeUpdatedVersion===widget.contentVersion
          : capturedLoadedDocument||pending.acceptContentRace&&widget.runtimeUpdatedVersion===widget.contentVersion);
      if(raced&&!acceptedRace)throw Object.assign(Error(t("widgetExportFailed")),{
        code:"WIDGET_CONTENT_CHANGED",details:{widgetId:widget.id,stage:"content-version"},
      });
      if(!finishPending())return;
      if (pending.fullContent) {
        pending.resolve({ image:snapshotImage, dataUrl:message.dataUrl, contentWidth:message.contentWidth, contentHeight:message.contentHeight, overflow:message.overflow });
        return;
      }
      widget.snapshotImage = snapshotImage;
      widget.snapshotDataUrl = message.dataUrl;
      widget.snapshotHighResolution = pending.highResolution;
      widget.snapshotVersion = acceptedRace ? widget.contentVersion : pending.contentVersion;
      widget.snapshotTakenAt = performance.now();
      pending.resolve(widget.snapshotImage);
    } catch (error) {
      if(finishPending())pending.reject(error);
    }
  }
  function selectedWidget() {
    return state.widgets.find((widget) => widget.id === state.selectedWidgetId) || null;
  }
  function releaseWidgetsForDrawing() {
    // Seal edits before starting the stroke's history transaction. A previous
    // click-to-front order must survive while selection controls are cleared.
    if (state.widgetEdit || state.selectedWidgetId) acceptWidgetEdit();
    clearHandToolbarTargets("widget");
    if (state.interactingWidgetId) setWidgetInteraction(null, { restoreTool:false });
    // Remove the selected frost synchronously, before the first live sample.
    syncSelectedWidgetMaterial(null);
  }
