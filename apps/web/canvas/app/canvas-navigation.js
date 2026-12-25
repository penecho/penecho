// One owner for canvas navigation and explicit, native Widget interaction.
// Iframes retain their identity. Selecting a Widget never replays the selecting
// click into its document, and inactive front shells block underlying Widgets.

  function widgetInteractionPresentation() {
    try { return localStorage.getItem("penecho.widgetInteractionPresentation") || "maximized"; }
    catch { return "maximized"; }
  }
  function selectViewerWidget(widget) {
    if (window.PENECHO_CONFIG?.runtime !== "viewer") return false;
    state.viewerSelectedWidgetId = widget && !widget.pending && state.widgets.includes(widget) ? widget.id : null;
    requestInteractionLayerRender();
    return true;
  }
  function switchWidgetPresentation(widget, maximized) {
    if (!setWidgetMaximized(widget, maximized)) return false;
    try { localStorage.setItem("penecho.widgetInteractionPresentation", maximized ? "maximized" : "canvas"); } catch {}
    requestInteractionLayerRender();
    return true;
  }
  function widgetPresentationFitZoom(widget) {
    const shell = widget.shell, style = getComputedStyle(shell),
      width = Math.max(1, shell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
      available = Math.max(1, shell.clientHeight - parseFloat(style.paddingBottom)),
      pageWidth = Math.max(widget.contentW, widget.presentationScrollContent?.width || 0);
    return Math.min(100, available / widget.contentH * pageWidth / width * 100);
  }
  function updateWidgetPresentationZoomControls(widget, zoom) {
    widget.presentationZoom = zoom;
    widget.shell.setAttribute("data-presentation-zoom", String(zoom));
    const controls = widget.presentationZoomControls;
    if (controls) {
      controls.label.textContent = `${Math.round(zoom * 10) / 10}%`;
      controls.zoomOut.disabled = zoom <= (widget.presentationViewport ? 40 : Math.min(40, widgetPresentationFitZoom(widget)));
      controls.zoomIn.disabled = zoom === 100;
    }
  }
  function setWidgetPresentationZoom(widget, percent, notifyHost = true) {
    if (!widget?.shell) return;
    const value = Number(percent), fitPage = !widget.presentationViewport,
      fitZoom = fitPage ? widgetPresentationFitZoom(widget) : 100,
      minimum = fitPage ? Math.min(40, fitZoom) : 40,
      zoom = Math.max(minimum, Math.min(100, Number.isFinite(value) ? value : 100));
    widget.presentationAutoFit = fitPage && Math.abs(zoom - fitZoom) < 1e-9;
    updateWidgetPresentationZoomControls(widget, zoom);
    if (notifyHost) sendWidgetHostState(widget);
    if (widget.maximized) updateWidgetPresentationScroll(widget);
  }
  function widgetPresentationScale(widget) {
    const style = getComputedStyle(widget.shell),
      width = Math.max(1, widget.shell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
      contentWidth = widget.presentationScrollContent?.width;
    // Fit the full page, including horizontal overflow reported by its host.
    const pageWidth = Math.max(widget.contentW, Number.isFinite(contentWidth) ? contentWidth : 0);
    return width / pageWidth * ((widget.presentationZoom || 100) / 100);
  }
  function syncWidgetPresentationScroll(widget) {
    if (!widget.maximized || !widget.presentationScrollMetrics) return;
    const { scale, outside } = widget.presentationScrollMetrics;
    widget.frame.contentWindow?.postMessage({ type:"penecho-widget-presentation-scroll-to",
      left:widget.shell.scrollLeft / scale, top:Math.max(0, widget.shell.scrollTop - outside) / scale }, widget.hostOrigin || location.origin);
  }
  function updateWidgetPresentationScroll(widget) {
    if (!widget.maximized || !widget.presentationScrollExtent) return;
    if (widget.presentationAutoFit) updateWidgetPresentationZoomControls(widget, widgetPresentationFitZoom(widget));
    const shell = widget.shell, style = getComputedStyle(shell),
      scale = widgetPresentationScale(widget),
      available = Math.max(1, shell.clientHeight - parseFloat(style.paddingBottom)),
      content = widget.presentationScrollContent,
      // A page taller than its Canvas box fills the window, rather than ending
      // at the box height above an empty band. Once filled it stays taller
      // than the box, so this cannot oscillate.
      filled = available / scale,
      height = widget.presentationViewport ? filled
        : content && content.height > widget.contentH + 1 && filled > widget.contentH + 1 ? filled : widget.contentH,
      outside = Math.max(0, height * scale - available),
      extraY = content ? Math.max(0, content.height - content.viewportHeight) : 0,
      width = Math.max(1, shell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    widget.presentationScrollMetrics = { scale, outside };
    const declaration = widget.styleRule.style;
    declaration.setProperty("--widget-page-scale", String(scale));
    declaration.setProperty("--widget-presentation-frame-height", `${height}px`);
    declaration.setProperty("--widget-presentation-frame-top", `${-outside / scale}px`);
    // Keep the authored page viewport stable while fitting both axes. Reported
    // overflow extends scrolling, never the iframe height (which would feed the
    // viewport floor back into layouts using vh or percentage heights).
    widget.presentationScrollExtent.style.height = `${(height + extraY) * scale}px`;
    widget.presentationScrollExtent.style.width = `${Math.max(width, (content?.width || 0) * scale)}px`;
    syncWidgetPresentationScroll(widget);
    sendWidgetHostState(widget);
  }
  function setViewerWidgetPresentationScrolling(widget, enabled) {
    const shell = widget.shell;
    for (const [type, listener] of Object.entries(widget.viewerPresentationScrollListeners || {})) shell.removeEventListener(type, listener);
    widget.viewerPresentationScrollListeners = null;
    if (!enabled || typeof window === "undefined" || window.PENECHO_CONFIG?.runtime !== "viewer") return;
    let touch = null;
    const toolbarTarget = event => event.target?.closest?.(".widget-presentation-toolbar"),
      scroll = (event, dx, dy) => {
        const fallback = () => { if (widget.maximized) shell.scrollBy(dx, dy); };
        if (!requestViewerWidgetScroll(event, dx, dy, fallback)) fallback();
      };
    const listeners = {
      wheel:event => {
        if (!widget.maximized || event.ctrlKey || event.metaKey || toolbarTarget(event)) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? widget.frame.clientHeight : 1;
        let dx = event.deltaX * unit, dy = event.deltaY * unit;
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || !dx && !dy) return;
        if (event.shiftKey && !dx) { dx = dy; dy = 0; }
        event.preventDefault();
        event.stopPropagation();
        scroll(event, dx, dy);
      },
      touchstart:event => {
        const point = event.touches[0];
        touch = widget.maximized && event.touches.length === 1 && !toolbarTarget(event)
          ? { x:point.clientX, y:point.clientY, lastX:point.clientX, lastY:point.clientY } : null;
      },
      touchmove:event => {
        if (!widget.maximized || !touch || event.touches.length !== 1) { touch = null; return; }
        const point = event.touches[0], dx = touch.lastX - point.clientX, dy = touch.lastY - point.clientY;
        touch.lastX = point.clientX; touch.lastY = point.clientY;
        event.preventDefault();
        event.stopPropagation();
        scroll({ target:event.target, pointerType:"touch", clientX:touch.x, clientY:touch.y }, dx, dy);
      },
      touchend:() => { touch = null; },
      touchcancel:() => { touch = null; },
    };
    widget.viewerPresentationScrollListeners = listeners;
    for (const [type, listener] of Object.entries(listeners)) shell.addEventListener(type, listener, { passive:!["wheel", "touchmove"].includes(type) });
  }
  function setWidgetPresentationScrolling(widget, enabled) {
    setViewerWidgetPresentationScrolling(widget, enabled);
    if (!enabled) {
      widget.presentationScrollObserver?.disconnect();
      widget.presentationScrollObserver = null;
      widget.shell.removeEventListener("scroll", widget.presentationScrollListener);
      widget.presentationScrollExtent?.remove();
      widget.presentationScrollExtent = widget.presentationScrollContent = widget.presentationScrollMetrics = null;
      for (const name of ["frame-height", "frame-top"]) widget.styleRule?.style?.removeProperty(`--widget-presentation-${name}`);
      widget.styleRule?.style?.removeProperty("--widget-page-scale");
      return;
    }
    const extent = document.createElement("div");
    extent.className = "widget-presentation-scroll-extent";
    extent.setAttribute("aria-hidden", "true");
    widget.shell.append(extent);
    widget.presentationScrollExtent = extent;
    widget.presentationScrollListener = () => syncWidgetPresentationScroll(widget);
    widget.shell.addEventListener("scroll", widget.presentationScrollListener, { passive:true });
    widget.presentationScrollObserver = new ResizeObserver(() => updateWidgetPresentationScroll(widget));
    widget.presentationScrollObserver.observe(widget.shell);
    updateWidgetPresentationScroll(widget);
  }
  function clearWidgetPresentation(widget) {
    const shell = widget.shell;
    widget.maximized = false;
    setWidgetPresentationScrolling(widget, false);
    // A disconnected or browser-dismissed popover may already be closed.
    // Always remove presentation styles, even when native hiding fails.
    try { if (shell.matches(":popover-open")) shell.hidePopover(); } catch {}
    shell.removeAttribute("popover");
    shell.classList.remove("widget-maximized");
    shell.removeAttribute("data-presentation-zoom");
    widget.presentationZoom = 100;
    widget.presentationAutoFit = false;
  }
  function setWidgetMaximized(widget, maximized) {
    const shell = widget?.shell;
    if (!shell) return false;
    const open = typeof shell.showPopover === "function" && shell.matches(":popover-open");
    if (widget.maximized === maximized && open === maximized) return true;
    if (maximized && typeof shell.showPopover !== "function") return false;
    if (maximized) {
      if (widget.maximized && !open) clearWidgetPresentation(widget);
      if (!widget.presentationToolbar) {
        const toolbar = document.createElement("div");
        toolbar.className = "widget-presentation-toolbar";
        toolbar.setAttribute("role", "toolbar");
        toolbar.setAttribute("aria-label", widget.title || t("widgetMaximize"));
        const title = document.createElement("span");
        title.className = "widget-presentation-title";
        title.textContent = widget.title;
        title.title = widget.title;
        toolbar.append(title);
        const action = (label, icon, activate) => {
          const button = document.createElement("button");
          button.type = "button";
          button.title = label;
          button.setAttribute("aria-label", label);
          button.innerHTML = icon;
          button.addEventListener("click", activate);
          toolbar.append(button);
          return button;
        };
        const zoomOut = action(t("imageZoomOut"), '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>', () => setWidgetPresentationZoom(widget, widget.presentationZoom - 10)),
          label = document.createElement("output");
        label.className = "image-presentation-zoom";
        label.setAttribute("aria-live", "polite");
        toolbar.append(label);
        const zoomIn = action(t("imageZoomIn"), '<svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>', () => setWidgetPresentationZoom(widget, widget.presentationZoom + 10));
        widget.presentationZoomControls = { zoomOut, zoomIn, label };
        action(t("widgetReturnToCanvas"), '<svg viewBox="0 0 24 24"><path d="M4 9h5V4m11 11h-5v5M9 9 3 3m12 12 6 6"/></svg>', () => switchWidgetPresentation(widget, false));
        action(t("downloadWidget"), OBJECT_CHROME_ICONS.download, async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try { await downloadWidgetImage(widget); }
          finally { button.disabled = false; }
        });
        action(t("widgetExitInteraction"), '<svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>', () => setWidgetInteraction(null));
        toolbar.addEventListener("pointerdown", event => event.stopPropagation());
        toolbar.addEventListener("dblclick", (event) => {
          if (!widget.maximized || event.target.closest("button")) return;
          event.preventDefault();
          event.stopPropagation();
          setWidgetInteraction(null);
        });
        shell.prepend(toolbar);
        widget.presentationToolbar = toolbar;
      }
      if (!shell.penechoPresentationToggleListener) {
        shell.penechoPresentationToggleListener = () => {
          if (widget.shell !== shell || !widget.maximized || shell.matches(":popover-open")) return;
          setWidgetMaximized(widget, false);
          requestInteractionLayerRender();
        };
        shell.addEventListener("toggle", shell.penechoPresentationToggleListener);
      }
      try {
        shell.setAttribute("popover", "manual");
        shell.classList.add("widget-maximized");
        if (!open) shell.showPopover();
        if (!shell.matches(":popover-open")) throw Error("Widget presentation did not open");
        // Commit only after native top-layer entry succeeds. Interrupted entry
        // must leave the same live iframe usable on the Canvas.
        widget.maximized = true;
        setWidgetPresentationZoom(widget, 100, false);
        widget.presentationAutoFit = !widget.presentationViewport;
        shell.scrollTop = shell.scrollLeft = 0;
        setWidgetPresentationScrolling(widget, true);
      } catch {
        clearWidgetPresentation(widget);
        positionWidget(widget);
        widget.frame?.focus({ preventScroll:true });
        requestInteractionLayerRender();
        return false;
      }
    } else {
      clearWidgetPresentation(widget);
    }
    positionWidget(widget);
    // Keep presentation shortcuts available immediately, while the host's
    // asynchronous state message is still in flight. Clicking the content
    // transfers focus into its existing iframe normally.
    if (maximized) shell.focus({ preventScroll:true });
    else widget.frame?.focus({ preventScroll:true });
    return true;
  }

  function showImagePresentation(item) {
    if (!item || !state.images.includes(item) || !(item.blob instanceof Blob)) return false;
    const previous = document.querySelector(".canvas-image-presentation");
    if (previous) previous.close();
    const dialog = document.createElement("dialog"),
      toolbar = document.createElement("div"),
      title = document.createElement("span"),
      close = document.createElement("button"),
      zoomOut = document.createElement("button"),
      zoomIn = document.createElement("button"),
      zoomLabel = document.createElement("output"),
      image = document.createElement("img"),
      sourceUrl = URL.createObjectURL(item.blob);
    dialog.className = "canvas-image-presentation widget-maximized";
    dialog.setAttribute("aria-label", item.sourceName || t("widgetMaximize"));
    toolbar.className = "widget-presentation-toolbar";
    toolbar.setAttribute("role", "toolbar");
    title.className = "widget-presentation-title";
    title.textContent = item.sourceName || "";
    title.title = item.sourceName || "";
    close.type = "button";
    close.title = t("widgetReturnToCanvas");
    close.setAttribute("aria-label", close.title);
    close.innerHTML = '<svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>';
    close.addEventListener("click", () => dialog.close());
    let zoomPercent = 100;
    const updateZoom = (change = 0) => {
      zoomPercent = Math.max(50, Math.min(100, zoomPercent + change));
      image.setAttribute("data-zoom", String(zoomPercent));
      zoomLabel.textContent = `${zoomPercent}%`;
      zoomOut.disabled = zoomPercent === 50;
      zoomIn.disabled = zoomPercent === 100;
    };
    zoomOut.type = zoomIn.type = "button";
    zoomOut.title = t("imageZoomOut");
    zoomIn.title = t("imageZoomIn");
    zoomOut.setAttribute("aria-label", zoomOut.title);
    zoomIn.setAttribute("aria-label", zoomIn.title);
    zoomOut.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>';
    zoomIn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>';
    zoomOut.addEventListener("click", () => updateZoom(-10));
    zoomIn.addEventListener("click", () => updateZoom(10));
    zoomLabel.className = "image-presentation-zoom";
    zoomLabel.setAttribute("aria-live", "polite");
    updateZoom();
    image.alt = item.sourceName || "";
    image.src = sourceUrl;
    image.draggable = false;
    image.addEventListener("dblclick", () => dialog.close());
    dialog.addEventListener("close", () => {
      URL.revokeObjectURL(sourceUrl);
      dialog.remove();
    }, { once:true });
    toolbar.append(title, zoomOut, zoomLabel, zoomIn, close);
    dialog.append(toolbar, image);
    document.body.append(dialog);
    dialog.showModal();
    return true;
  }

  function canvasNavigationTextTarget(target) {
    return keyboardShortcutTextEditingTarget(target);
  }
  function canvasLassoToolActive() {
    // The persisted Select mode now exposes Lasso. Automatic placement still
    // uses its existing draft/image/animation controls until they are committed.
    return !state.viewMode && state.mode === "select" && !state.pending && !state.pendingWidget
      && !state.imageEdit && !state.animationEdit;
  }
  function canvasWidgetSelectionEnabled() {
    return !state.spacePan && (state.viewMode ? state.viewTool === "select" : state.mode === "select" && !canvasLassoToolActive());
  }
  // View and Hand use native Widget input immediately: clicks, scrolling and
  // the Widget's own zoom reach it at once. Explicit interaction also works in
  // drawing tools. View mode has no Widget toolbar and never enlarges a Widget.
  function canvasWidgetInteractive(widget) {
    if (widget.hiddenForReplacement || state.spacePan) return false;
    if ((state.viewMode || state.mode === "hand") && !widget.pending && visibleWidgets().includes(widget)) return true;
    if (state.viewMode || state.interactingWidgetId !== widget.id) return false;
    return canvasWidgetSelectionEnabled() || state.widgetInteractionInPlace === true;
  }
  function canvasWidgetAtEvent(event) {
    const shell = event.target?.closest?.('.canvas-widget');
    const widget = shell ? visibleWidgets().find(widget => widget.id === shell.dataset.widgetId) : null;
    if (widget?.maximized) return widget;
    const target = handObjectToolbarTargetAtPoint(clientPoint(event));
    // The painted image layer has pointer-events:none, so a DOM shell hit can
    // belong to a Widget covered by the front image.
    if (target?.kind === "image") return null;
    if (shell) return widget || null;
    return target?.kind === "widget" ? target.object : null;
  }
  function syncCanvasNavigation() {
    view.classList.toggle("select-mode", !state.viewMode && state.mode === "select");
    view.classList.toggle("widget-selection-enabled", canvasWidgetSelectionEnabled());
    view.classList.toggle("temporary-hand", state.spacePan);
    view.classList.toggle("widget-interacting", Boolean(state.interactingWidgetId));
    document.querySelector('#canvasViewHand')?.setAttribute('aria-pressed', String(state.viewTool === 'hand'));
    document.querySelector('#canvasViewSelect')?.setAttribute('aria-pressed', String(state.viewTool === 'select'));
    const exit = document.querySelector('#canvasWidgetExit');
    if (exit) exit.hidden = !state.interactingWidgetId;
    syncCanvasPlacedInputRegions();
    syncWidgetHostStates();
    resetCanvasCursor();
  }
  function setWidgetInteraction(widget, options = {}) {
    const inPlace = options.inPlace === true && !state.viewMode;
    if (widget && ((!canvasWidgetSelectionEnabled() && !inPlace) || !visibleWidgets().includes(widget))) return false;
    const next = widget?.id || null;
    if (state.interactingWidgetId === next) {
      if (next && inPlace && !state.widgetInteractionInPlace) {
        state.widgetInteractionInPlace = true;
        syncCanvasNavigation();
      }
      return true;
    }
    const previous = state.widgets.find(item => item.id === state.interactingWidgetId);
    // A Widget used directly may look different now: its next autosave pictures it again (widgetSnapshotUntouched).
    const touchedAt = globalThis.performance?.now?.() ?? 0;
    if (previous) previous.inputAt = touchedAt;
    if (widget) widget.inputAt = touchedAt;
    if (previous?.frame && document.activeElement === previous.frame) document.activeElement.blur();
    if (previous) setWidgetMaximized(previous, false);
    state.interactingWidgetId = next;
    state.widgetInteractionInPlace = Boolean(next) && inPlace;
    if (!next) {
      const returnTool = state.widgetInteractionReturnTool;
      state.widgetInteractionReturnTool = null;
      if (options.restoreTool !== false && returnTool && returnTool.viewMode === state.viewMode) {
        if (state.viewMode) setCanvasViewTool(returnTool.mode);
        else setCanvasMode(returnTool.mode);
      }
    }
    syncCanvasNavigation();
    if (widget?.frame) widget.frame.focus({ preventScroll:true });
    requestInteractionLayerRender();
    return true;
  }
  // One entry point for every explicit activation gesture (header Use,
  // double-click, context menu). In the editor the Widget becomes live in
  // place without changing the current editing tool, including Lasso.
  // View mode keeps its own Select tool.
  function enterWidgetInteraction(widget, options) {
    // View mode Widgets are already live and are never enlarged.
    if (state.viewMode || !widget || widget.pending || !visibleWidgets().includes(widget)) return false;
    state.widgetInteractionReturnTool = null;
    const entered = setWidgetInteraction(widget, { inPlace:true });
    if (entered) {
      const maximized = typeof options?.maximized === "boolean"
        ? options.maximized
        : widgetInteractionPresentation() === "maximized";
      setWidgetMaximized(widget, maximized);
    }
    return entered;
  }
  function canvasWidgetInteractionChromeTarget(target) {
    return Boolean(target?.closest?.("#canvasViewActions, #canvasNavigationActions, .canvas-fit-contents, .canvas-navigation-lock, .object-chrome-button, .widget-interaction-status, .widget-presentation-toolbar"));
  }
  function showWidgetContextToolbar(event) {
    event.preventDefault();
    if (state.viewMode || state.spacePan || state.interactingWidgetId || canvasLassoToolActive()) return false;
    if (!["pen", "hand", "select"].includes(state.mode)) return false;
    if (canvasWidgetInteractionChromeTarget(event.target)) return false;
    const widget = canvasWidgetAtEvent(event);
    if (!widget || widget.pending || !state.widgets.includes(widget)) return false;
    return showHandObjectToolbar("widget", widget);
  }
  // View mode has one tool: drag the empty Canvas, use Widgets directly.
  function setCanvasViewTool(tool) {
    if (!state.viewMode || tool !== 'hand') return;
    setWidgetInteraction(null, { restoreTool:false });
    state.widgetActivationTap = null;
    state.viewTool = tool;
    syncCanvasNavigation();
  }
  function setSpacePan(enabled) {
    enabled = Boolean(enabled);
    if (state.spacePan === enabled) return;
    if (enabled) {
      state.touchPenStart = null;
      if (state.drawing && ["pen", "touch"].includes(state.drawing.pointerType)) finishDrawing(state.drawing.pointerType);
    }
    state.spacePan = enabled;
    syncCanvasNavigation();
  }
  function beginCanvasObjectSelection(event, point) {
    if (canvasLassoToolActive()) return false;
    if (!point || !valid(point) || event.button !== 0) return false;
    // Existing ink lasso takes priority when a lasso is already active.
    if (state.selection) return false;
    if (state.pending) {
      const result = pendingHit(state.pending, event, state.pending.revealProgress < 1);
      const hit = typeof result === 'string' ? result : result?.hit;
      if (hit) { beginPendingGesture(event, hit, result?.itemIndex ?? null); return true; }
    }
    const widget = canvasWidgetAtEvent(event);
    const target = handObjectToolbarTargetAtPoint(point) || (widget ? { kind:'widget', object:widget } : null);
    if (state.pendingWidget && !target) {
      const result = widgetPointerHit(point, event.pointerType, true);
      if (result?.pending) return beginWidgetGesture(event, point, result);
    }
    if (!target) {
      hideHandObjectToolbar({ all:true });
      if (state.widgetEdit) acceptWidgetEdit();
      if (state.imageEdit) acceptImageEdit();
      return false;
    }
    if (target.kind === 'text-box') return editTextBox(target.object);
    showHandObjectToolbar(target.kind, target.object);
    if (target.kind === 'widget') {
      const hit = state.selectedWidgetId === target.object.id ? widgetResizeHit(widgetBox(target.object), point, event.pointerType) : null;
      return beginWidgetGesture(event, point, { widget:target.object, hit:hit || 'move', pending:false });
    }
    if (target.kind === 'image') {
      const result = imagePointerHit(point, event.pointerType, true);
      return beginImageGesture(event, point, result || { image:target.object, hit:'move' });
    }
    if (target.kind === 'animation') return beginAnimationGesture(event, point, animationPointerHit(point, event.pointerType) || { animation:target.object, hit:'move' });
    return false;
  }
  function canvasNavigationSurface(target) {
    if (!target || target === view || target === screen) return true;
    if (target.classList?.contains('placed-content-input-region')) return true;
    const shell = target.closest?.('.canvas-widget');
    const widget = shell && visibleWidgets().find(widget => widget.id === shell.dataset.widgetId);
    return Boolean(shell && (!widget || !canvasWidgetInteractive(widget)));
  }
  let viewerWidgetScrollSequence = 0;
  function requestViewerWidgetScroll(event, dx, dy, fallback) {
    if (window.PENECHO_CONFIG?.runtime !== "viewer" || state.spacePan || event.ctrlKey || event.metaKey) return false;
    const widget = canvasWidgetAtEvent(event), frame = widget?.frame;
    if (!widget?.maximized || !widget.hostReady || !frame?.contentWindow) return false;
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height || event.clientX < rect.left || event.clientX >= rect.right
      || event.clientY < rect.top || event.clientY >= rect.bottom) return false;
    const requestId = `viewer-scroll-${++viewerWidgetScrollSequence}`,
      scaleX = (frame.clientWidth || widget.contentW) / rect.width, scaleY = (frame.clientHeight || widget.contentH) / rect.height,
      requests = widget.viewerScrollRequests ||= new Map();
    const finish = handled => {
      const pending = requests.get(requestId);
      if (!pending) return;
      requests.delete(requestId);
      clearTimeout(pending.timer);
      if (!handled && state.widgets.includes(widget) && widget.html === pending.html && widget.maximized === pending.maximized) fallback();
    };
    requests.set(requestId, { html:widget.html, maximized:widget.maximized, finish, timer:setTimeout(() => finish(false), 500) });
    frame.contentWindow.postMessage({ type:"penecho-widget-viewer-scroll", requestId,
      x:(event.clientX - rect.left) * scaleX, y:(event.clientY - rect.top) * scaleY,
      dx:dx * (event.pointerType === "touch" ? scaleX : 1), dy:dy * (event.pointerType === "touch" ? scaleY : 1) }, widget.hostOrigin || location.origin);
    return true;
  }
  function finishViewerWidgetScroll(widget, message) {
    if (window.PENECHO_CONFIG?.runtime !== "viewer" || typeof message.handled !== "boolean") return;
    widget.viewerScrollRequests?.get(message.requestId)?.finish(message.handled);
  }
  // Overlays and chrome outside the Canvas still block browser page zoom on
  // Ctrl/Cmd + wheel or pinch, without moving the Canvas behind them.
  const CANVAS_ZOOM_BLOCKED_SELECTOR = '.widget-maximized, [role="dialog"], dialog, [aria-modal="true"], .plugin-modal-layer, .settings-layer, .configuration-layer, #historyPanel, #settingsPanel, #studioNavigator, #projectLinesPanel, .note-library, .canvas-search-panel, .canvas-more-menu, .eraser-tool-menu, .color-orbit, .pen-size-popover, .auto-delay-popover, .companion-canvas-menu, .companion-tab-menu';
  function canvasEventElement(target) {
    if (!target) return null;
    if (typeof target.closest === 'function') return target;
    return target.parentElement && typeof target.parentElement.closest === 'function' ? target.parentElement : null;
  }
  function canvasAllowsZoomAt(target) {
    const element = canvasEventElement(target);
    if (!element) return true;
    if (element.closest(CANVAS_ZOOM_BLOCKED_SELECTOR)) return false;
    if (element === view || element === screen) return true;
    if (typeof view?.contains === 'function' && view.contains(element)) return true;
    if (element.closest('.tool-group.primary-tools, .ai-tools-section')) return true;
    if (typeof view?.contains !== 'function') return !element.closest('.topbar, footer');
    return false;
  }
  // Ctrl/Cmd + wheel (a trackpad pinch arrives as Ctrl + wheel) anywhere on the
  // Canvas page must never zoom the whole page: it zooms the Canvas over the
  // viewport and floating Canvas toolbars, and only blocks page zoom over
  // dialogs, sidebars, topbar chrome, and enlarged Widgets. Plain scroll still
  // belongs to panels and Widgets.
  function handleCanvasWheel(event) {
    const zoomKey = event.ctrlKey || event.metaKey;
    if (!zoomKey && !canvasNavigationSurface(event.target)) return;
    event.preventDefault();
    if (zoomKey && !canvasAllowsZoomAt(event.target)) return;
    if (state.navigationLocked || state.drawing || state.widgetGesture || state.imageGesture || state.selectionGesture || state.trackpadGesture) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvasViewportMetrics().height : 1;
    let dx = event.deltaX * unit, dy = event.deltaY * unit;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !dx && !dy) return;
    const zoomDelta = dy;
    if (event.shiftKey && !dx && !event.ctrlKey && !event.metaKey) { dx = dy; dy = 0; }
    if (event.ctrlKey || event.metaKey || state.wheelZoom) zoomCanvasAt(event.clientX, event.clientY, zoomDelta);
    else {
      moveCanvas(-dx, -dy);
      requestCoordinatesUpdate();
      wheelNavigating();
    }
  }
  function beginCanvasTrackpadGesture(event) {
    event.preventDefault();
    if (!canvasAllowsZoomAt(event.target)) return;
    if (state.navigationLocked || state.drawing) return;
    state.trackpadGesture = { scale:Number(event.scale) || 1 };
  }
  function updateCanvasTrackpadGesture(event) {
    event.preventDefault();
    const gesture = state.trackpadGesture;
    if (!gesture) return;
    const scale = Number(event.scale);
    if (!Number.isFinite(scale) || scale <= 0) return;
    zoomCanvasAt(event.clientX, event.clientY, -Math.log(scale / gesture.scale) / .002);
    gesture.scale = scale;
  }
  function endCanvasTrackpadGesture(event) {
    event.preventDefault();
    if (!state.trackpadGesture) return;
    state.trackpadGesture = null;
    void window.PenEchoStudioNavigator?.flushMcpFollow?.();
  }
  function canvasFitViewportSize() {
    const { width, height } = canvasViewportMetrics();
    const panel = document.querySelector('#projectLinesPanel:not([hidden])'),
      panelRect = panel && canvasElementLayoutRect(panel);
    // The line panel overlays the Canvas. Fit into the area before its actual
    // left edge, using Canvas coordinates so page scaling is accounted for.
    if (panelRect && panelRect.width > 0 && panelRect.height > 0
      && panelRect.left < width && panelRect.right > 0 && panelRect.top < height && panelRect.bottom > 0) {
      return { width:Math.max(1, panelRect.left), height };
    }
    return { width, height };
  }
  function canvasContentsBounds() {
    let bounds = visibleInkBounds({ x:0, y:0, w:SIZE, h:SIZE });
    for (const next of [imageBounds(), textBoxBounds(), animationBounds(), widgetBounds()]) bounds = unionLocalBounds(bounds, next);
    // Until the plugins are loaded no Widget counts as shown, but its place on the Canvas is already known.
    if (!widgetRuntimeEnabled()) for (const widget of state.widgets) if (!widget.hiddenForReplacement && widget.w > 0 && widget.h > 0) bounds = unionLocalBounds(bounds, widgetBox(widget));
    return bounds;
  }
  // The tools standing at the left edge cover the Canvas too. Where what is clear of them begins, or 0.
  function canvasLeftToolsEdge(clearWidth) {
    const rect = canvasElementLayoutRect(document.querySelector('.primary-tools'));
    return rect && rect.height > rect.width && rect.right > 0 && rect.right < clearWidth / 4 ? rect.right + 12 : 0;
  }
  // A live Widget passes up pinch, Ctrl/Cmd + wheel and any scroll its page
  // cannot use, so zooming and panning work over it as over the Canvas.
  function handleWidgetCanvasWheel(widget, message) {
    if (widget.maximized || !canvasWidgetInteractive(widget)
      || ![message.x, message.y, message.dx, message.dy].every(value => Number.isFinite(value) && Math.abs(value) <= 100000)) return false;
    if (state.drawing || state.widgetGesture || state.imageGesture || state.selectionGesture || state.trackpadGesture) return false;
    const frame = widget.frame, rect = frame?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return false;
    const clientX = rect.left + message.x * rect.width / (frame.clientWidth || rect.width),
      clientY = rect.top + message.y * rect.height / (frame.clientHeight || rect.height);
    if (message.zoom === true || state.wheelZoom) return zoomCanvasAt(clientX, clientY, message.dy);
    if (!moveCanvas(-message.dx, -message.dy)) return false;
    requestCoordinatesUpdate();
    wheelNavigating();
    return true;
  }
  // A Canvas opens framed in the whole window, and its line panel then covers the right of it.
  // Content that was wholly in view moves into the part the panel leaves, smaller only if it
  // must; a view zoomed in on a detail stays as it is.
  function keepCanvasContentsClearOfPanel() {
    if (state.drawing || state.navigationLocked) return false;
    const { width, height } = canvasViewportMetrics(), clear = canvasFitViewportSize().width, bounds = canvasContentsBounds();
    if (!bounds || clear >= width) return false;
    const left = state.panX + bounds.x * state.scale, top = state.panY + bounds.y * state.scale,
      right = left + bounds.w * state.scale, bottom = top + bounds.h * state.scale, slack = 1;
    if (right <= clear || left < -slack || top < -slack || right > width + slack || bottom > height + slack) return false;
    const padding = Math.min(64, clear * .05), previousPanX = state.panX, previousPanY = state.panY, previousScale = state.scale,
      centerY = (top + bottom) / 2, start = Math.max(padding, canvasLeftToolsEdge(clear)),
      room = clear - start - padding;
    state.scale = Math.max(.03, Math.min(state.scale, room / Math.max(1, bounds.w), (height - padding * 2) / Math.max(1, bounds.h)));
    state.panX = start + (room - bounds.w * state.scale) / 2 - bounds.x * state.scale;
    state.panY = centerY - (bounds.y + bounds.h / 2) * state.scale;
    requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale);
    requestCoordinatesUpdate();
    return true;
  }
  function fitCanvasContents() {
    if (state.drawing) return;
    setWidgetInteraction(null);
    if (state.navigationLocked) setCanvasNavigationLocked(false);
    const metrics = canvasFitViewportSize();
    const soleDiagram = typeof soleResponsiveDiagramWidget === "function" && typeof canvasCompanionMinimal === "function" && canvasCompanionMinimal() ? soleResponsiveDiagramWidget() : null;
    const companionDiagram = soleDiagram && typeof companionResponsiveDiagramFrame === "function" ? companionResponsiveDiagramFrame(soleDiagram, metrics) : null;
    const previousPanX = state.panX, previousPanY = state.panY, previousScale = state.scale;
    if (companionDiagram) {
      state.scale = 1;
      state.panX = companionDiagram.inset - soleDiagram.x;
      state.panY = companionDiagram.inset - soleDiagram.y;
      requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale);
      requestCoordinatesUpdate();
      return;
    }
    const bounds = canvasContentsBounds() || { x:SIZE / 2 - 1500, y:SIZE / 2 - 1000, w:3000, h:2000 };
    const padding = metrics.width < 640 || metrics.height < 480 ? Math.max(12, Math.min(24, Math.round(Math.min(metrics.width, metrics.height) * .035))) : 64;
    state.scale = Math.max(.03, Math.min(2, (metrics.width - padding * 2) / Math.max(1,bounds.w), (metrics.height - padding * 2) / Math.max(1,bounds.h)));
    state.panX = (metrics.width - bounds.w * state.scale) / 2 - bounds.x * state.scale;
    state.panY = (metrics.height - bounds.h * state.scale) / 2 - bounds.y * state.scale;
    requestCanvasNavigationPreview(previousPanX, previousPanY, previousScale);
    requestCoordinatesUpdate();
  }
  document.querySelector('#canvasViewHand')?.addEventListener('click', () => setCanvasViewTool('hand'));
  document.querySelector('#canvasViewSelect')?.addEventListener('click', () => setCanvasViewTool('select'));
  document.querySelector('#canvasWidgetExit')?.addEventListener('click', () => {
    setWidgetInteraction(null);
    if (!state.viewMode) document.querySelector('#lassoToolBtn')?.focus({ preventScroll:true });
  });
  document.querySelector('.topbar')?.addEventListener('pointerdown', (event) => {
    if (!state.interactingWidgetId) return;
    if (!event.target?.closest?.('button, a, input, select, summary, [role="button"]')) return;
    const active = state.widgets.find(item => item.id === state.interactingWidgetId);
    if (active?.maximized) setWidgetInteraction(null);
  }, true);
  view.addEventListener('dblclick', (event) => {
    if (state.spacePan || state.interactingWidgetId) return;
    const tool = state.viewMode ? state.viewTool : state.mode;
    if (tool !== 'hand' && tool !== 'select') return;
    if (canvasWidgetInteractionChromeTarget(event.target)) return;
    // Canvas resize zones extend beyond the DOM handles. Use the same hit
    // test as the resize cursor and drag gesture before body activation.
    const point = clientPoint(event);
    const resize = !state.viewMode && !canvasLassoToolActive() && widgetPointerHit(point, event.pointerType || 'mouse', false);
    if (resize && ['width', 'height', 'resize'].includes(resize.hit)) {
      event.preventDefault();
      event.stopPropagation();
      requestWidgetContentFit(resize.widget, resize.hit);
      return;
    }
    const target = handObjectToolbarTargetAtPoint(point);
    if (target?.kind === "image" && !canvasLassoToolActive()) {
      event.preventDefault();
      showImagePresentation(target.object);
    } else if (target?.kind === "widget") enterWidgetInteraction(target.object);
  });
  view.addEventListener('contextmenu', (event) => { showWidgetContextToolbar(event); });
  document.querySelector('#canvasFitContents')?.addEventListener('click', fitCanvasContents);
  document.querySelector('#canvasZoomOut')?.addEventListener('click', () => zoomCanvasBy(1 / 1.25));
  document.querySelector('#canvasZoomIn')?.addEventListener('click', () => zoomCanvasBy(1.25));
  document.querySelector('#canvasZoomLevel')?.addEventListener('click', () => zoomCanvasBy(1 / state.scale));
  const wheelZoomSetting = document.querySelector('#settingsWheelZoom');
  function setWheelZoom(enabled, remember = true) {
    state.wheelZoom = Boolean(enabled);
    wheelZoomSetting?.setAttribute('aria-checked', String(state.wheelZoom));
    wheelZoomSetting?.classList.toggle('on', state.wheelZoom);
    if (remember) localStorage.setItem('penecho-wheel-zoom', String(state.wheelZoom));
  }
  setWheelZoom(state.wheelZoom, false);
  wheelZoomSetting?.addEventListener('click', () => setWheelZoom(!state.wheelZoom));
  window.addEventListener('keydown', (event) => {
    if (state.interactingWidgetId && event.key !== 'Escape') return;
    if (event.defaultPrevented || event.isComposing || canvasNavigationTextTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== 'Escape' && !keyboardShortcutCanvasContext(event, keyboardShortcutChordFromEvent(event))) return;
    if (keyboardShortcutBlockingSurfaceOpen()) return;
    if (event.code === 'Space' && !event.target?.closest?.('button') && !state.drawing) {
      event.preventDefault();
      setSpacePan(true);
    } else if (event.key === 'Escape' && state.interactingWidgetId) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setWidgetInteraction(null);
    } else if (event.key === 'Escape' && state.viewerSelectedWidgetId) {
      event.preventDefault();
      event.stopImmediatePropagation();
      selectViewerWidget(null);
    } else if (!event.repeat && !state.drawing && !state.widgetGesture && !state.selectionGesture && ['h','v','p'].includes(event.key.toLowerCase())) {
      if (state.viewMode) return;
      event.preventDefault();
      selectCanvasToolMode({ h:'hand', v:'select', p:'pen' }[event.key.toLowerCase()], { showHint:true });
    }
  }, true);
  window.addEventListener('keyup', (event) => { if (event.code === 'Space') setSpacePan(false); }, true);
  window.addEventListener('blur', () => { setSpacePan(false); state.trackpadGesture = null; state.widgetActivationTap = null; });
