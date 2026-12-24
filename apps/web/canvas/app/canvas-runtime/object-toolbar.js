// An object's toolbar: which buttons, and where.
  function pendingChromeSpecs(specs, pending) {
    if (!pending) return;
    const add = (key, box, itemIndex = null, target = pending) => {
      const plotExpression = target?.command?.tool === "plot_function" && typeof target.command.expression === "string"
        ? target.command.expression.trim()
        : "",
        contentCommand = target?.command || target?.textCommand || {},
        standaloneDraftControl = ["write_text", "draw_formula", "draw"].includes(contentCommand.tool),
        draftControlCount = pendingCopyable(target) ? 4 : 3;
      if (plotExpression) {
        const toolbarKey = addObjectToolbarSpecs(specs, {
          prefix:key,
          box,
          target:"pending",
          object:target,
          cancelLabel:t("cancel"),
          acceptLabel:t("widgetAccept"),
          cancel:() => itemIndex === null ? rejectPending() : rejectPendingItem(itemIndex),
          accept:() => itemIndex === null ? acceptPending({ showHint:true }) : acceptPendingItem(itemIndex),
          shared:{ itemIndex },
          priority:4,
        });
        specs.push({
          key:`${key}:copy`,
          kind:"copy",
          label:t("copyText"),
          box,
          objectToolbarItem:true,
          objectToolbarKey:toolbarKey,
          toolbarSlot:"tool",
          toolbarOrder:0,
          toolbarItemCount:1,
          baseWidth:28,
          baseHeight:28,
          activate:() => void copyPendingText(itemIndex),
          priority:6,
        });
        return;
      }
      specs.push({ key:`${key}:move`, kind:"move", box, target:"pending", itemIndex, object:target, standaloneDraftControl, draftControlCount, priority:4 });
      specs.push({ key:`${key}:cancel`, kind:"cancel", box, standaloneDraftControl, draftControlCount, activate:() => itemIndex === null ? rejectPending() : rejectPendingItem(itemIndex), priority:5 });
      specs.push({ key:`${key}:accept`, kind:"accept", box, standaloneDraftControl, draftControlCount, activate:() => itemIndex === null ? acceptPending({ showHint:true }) : acceptPendingItem(itemIndex), priority:5 });
      if (draftControlCount === 4) specs.push({ key:`${key}:copy`, kind:"copy", box, standaloneDraftControl, draftControlCount, activate:() => void copyPendingText(itemIndex), priority:5 });
    };
    if (pending.items) pending.items.forEach((item, index) => add(`pending-item:${index}`, pendingItemBounds(item), index, item));
    else add("pending", draftBounds(pending));
  }
  function selectedWidgetMaximizeSpec() {
    if (window.PENECHO_CONFIG?.runtime !== "viewer" || state.spacePan || state.drawing || state.interactingWidgetId) return null;
    const id = state.viewerSelectedWidgetId,
      widget = id && state.widgets.find(item => item.id === id);
    if (!widget || widget.pending || widget.maximized || widget.hiddenForReplacement || widget.renderActive === false) return null;
    const size = window.matchMedia?.("(pointer: coarse)").matches ? 44 : 28;
    return {
      key:`widget:${widget.id}:maximize`, kind:"maximize", label:t("widgetMaximize"),
      box:widgetBox(widget), widget, widgetMaximizeControl:true,
      baseWidth:size, baseHeight:size, controlScale:1, priority:7,
      handToolbar:false,
      activate:() => { if (enterWidgetInteraction(widget)) switchWidgetPresentation(widget, true); },
    };
  }
  function objectChromeSpecs() {
    // The selected-widget corner action belongs only to public share viewers.
    // Editing canvases keep their existing object toolbars.
    if (window.PENECHO_CONFIG?.runtime === "viewer") {
      const maximize = selectedWidgetMaximizeSpec();
      return maximize ? [maximize] : [];
    }
    if (state.viewMode || state.interactingWidgetId || !["select", "hand", "pen"].includes(state.mode)) return [];
    const specs = [];
    for (const [key, record] of state.handToolbarTargets) {
      const handTarget = handToolbarObject(record),
        shared = { handToolbar:true, handToolbarKey:key, handToolbarHiding:Boolean(record.hiding) };
      if (!handTarget) continue;
      if (record.kind === "image") {
        if (!record.expanded || state.handToolbarActiveKey !== key || state.pendingWidget) continue;
        const box = imageBox(handTarget),
          plotExpression = typeof handTarget.plotExpression === "string" ? handTarget.plotExpression : "",
          toolbarKey = addObjectToolbarSpecs(specs, {
            prefix:`image:${handTarget.id}`,
            box,
            target:"image",
            object:handTarget,
            cancelLabel:t("imageDelete"),
            acceptLabel:t("imagePlace"),
            acceptTooltip:t("imagePlaceHint"),
            cancel:() => deleteImage(handTarget),
            accept:() => {
              if (state.imageEdit?.id !== handTarget.id) beginImageEdit(handTarget);
              return acceptImageEdit({ showHint:true });
            },
            shared,
            priority:2,
          });
        if (plotExpression) {
          specs.push({
            key:`image:${handTarget.id}:copy`,
            kind:"copy",
            label:t("copyText"),
            box,
            objectToolbarItem:true,
            objectToolbarKey:toolbarKey,
            toolbarSlot:"tool",
            toolbarOrder:0,
            toolbarItemCount:1,
            baseWidth:28,
            baseHeight:28,
            activate:() => void copyPlotExpression(handTarget),
            ...shared,
            priority:3,
          });
        } else {
          specs.push({
            key:`image:${handTarget.id}:merge`,
            kind:"merge",
            label:t("imageMerge"),
            tooltip:t("imageMergeHint"),
            box,
            objectToolbarItem:true,
            objectToolbarKey:toolbarKey,
            toolbarSlot:"tool",
            toolbarOrder:0,
            toolbarItemCount:1,
            baseWidth:28,
            baseHeight:28,
            activate:() => mergeImage(handTarget, { showHint:true }),
            ...shared,
            priority:3,
          });
        }
      } else if (record.kind === "animation") {
        const box = animationBox(handTarget);
        specs.push({ key:`animation:${handTarget.id}:move`, kind:"move", box, target:"animation", object:handTarget, ...shared, priority:2 });
        if (record.expanded && state.handToolbarActiveKey === key && state.animationEdit?.id === handTarget.id) {
          specs.push({ key:`animation:${handTarget.id}:cancel`, kind:"cancel", box, activate:cancelAnimationEdit, ...shared, priority:3 });
          specs.push({ key:`animation:${handTarget.id}:accept`, kind:"accept", box, activate:() => acceptAnimationEdit({ showHint:true }), ...shared, priority:3 });
        }
      } else if (record.kind === "widget") {
        if (!record.expanded || state.handToolbarActiveKey !== key || state.pendingWidget) continue;
        const box = widgetBox(handTarget),
          toolbarKey = addObjectToolbarSpecs(specs, {
            prefix:`widget:${handTarget.id}`,
            box,
            target:"widget",
            object:handTarget,
            // An existing Widget keeps its tools but never offers draft-style
            // accept/cancel decisions; Delete and Escape still apply.
            decisions:false,
            shared,
            priority:2,
          });
        addWidgetToolSpecs(specs, handTarget, {
          copy:true,
          community:true,
          download:true,
          decisions:false,
          header:true,
          handToolbar:true,
          handToolbarKey:key,
          handToolbarHiding:Boolean(record.hiding),
          objectToolbarKey:toolbarKey,
        });
      }
    }
    if (state.mode !== "pen") pendingChromeSpecs(specs, state.pending);
    if (state.mode !== "pen" && state.pendingWidget) {
      const widget = state.pendingWidget,
        box = widgetBox(widget),
        toolbarKey = addObjectToolbarSpecs(specs, {
          prefix:`pending-widget:${widget.id}`,
          box,
          target:"pending-widget",
          object:widget,
          cancelLabel:t("widgetDiscard"),
          acceptLabel:t("widgetAccept"),
          cancel:rejectPendingWidget,
          accept:() => acceptPendingWidget({ showHint:true }),
          priority:4,
        });
      addWidgetToolSpecs(specs, widget, {
        copy:true,
        download:true,
        objectToolbarKey:toolbarKey,
      });
    }
    return finalizeObjectToolbarWidths(specs);
  }
  function syncObjectChrome() {
    if (!objectChromeLayer) return;
    const active = new Set();
    const knownPositions = new Map();
    const attachedWidgetShells = new Set();
    let selectedWidgetMaterialRecord = null;
    let removedHoveredRefineButton = false;
    for (const spec of objectChromeSpecs()) {
      const button = objectChromeButtons.get(spec.key) || createObjectChromeButton(spec.key, spec.kind, spec),
        position = objectChromePosition(spec.box, spec.kind, spec.key, spec, knownPositions);
      if (!position) continue;
      knownPositions.set(spec.key, position);
      if (spec.objectToolbar && spec.object?.shell) {
        attachedWidgetShells.add(spec.object.shell);
        if (["widget", "pending-widget"].includes(spec.target)) selectedWidgetMaterialRecord = { spec, position };
      }
      active.add(spec.key);
      const label = objectChromeLabel(spec.kind, spec),
        copyConfirmed = spec.kind === "copy" && button.dataset.copyState === "copied",
        declaration = (button.penechoStyleRule || ensureObjectChromeStyleRule(button))?.["style"];
      button.penechoSpec = spec;
      if (spec.objectToolbar || spec.standaloneDraftControl) {
        button.removeAttribute("data-pe-button");
        button.removeAttribute("data-pe-density");
      } else peButton(button, spec.kind === "delete" ? "danger" : spec.kind === "refine" ? "secondary" : "toolbar", "compact");
      button.classList.toggle("standalone-draft-control", Boolean(spec.standaloneDraftControl));
      button.classList.toggle("widget-tool", Boolean(spec.widgetTool));
      button.classList.toggle("widget-maximize-control", Boolean(spec.widgetMaximizeControl));
      button.classList.toggle("widget-chrome-control", Boolean(spec.widgetTool || spec.objectToolbar || spec.objectToolbarItem));
      button.classList.toggle("object-toolbar-surface", Boolean(spec.objectToolbar));
      button.classList.toggle("object-toolbar-shell", Boolean(spec.objectToolbar));
      button.classList.toggle("widget-object-toolbar", Boolean(spec.objectToolbar && ["widget", "pending-widget"].includes(spec.target)));
      button.classList.toggle("has-decisions", Boolean(spec.objectToolbar && spec.toolbarHasDecisions !== false));
      button.classList.toggle("object-toolbar-item", Boolean(spec.objectToolbarItem));
      button.classList.toggle("icon-only", Boolean(spec.iconOnly || (spec.objectToolbarItem && !["interact", "askagent", "suggest", "refine"].includes(spec.kind))));
      button.classList.toggle("toolbar-group-start", Boolean(spec.toolbarDivider));
      button.classList.toggle("floating-widget-toolbar", Boolean(spec.floatingWidgetToolbar));
      button.classList.toggle("solo-widget-tool", Boolean(spec.widgetTool && spec.groupItemCount === 1));
      button.classList.toggle("hand-toolbar-control", Boolean(spec.handToolbar));
      button.classList.toggle("hand-toolbar-hiding", Boolean(spec.handToolbar && spec.handToolbarHiding));
      button.classList.toggle("is-favorite", Boolean(spec.kind === "favorite" && spec.pressed));
      button.classList.toggle("is-note-bookmarked", Boolean(spec.kind === "notebookmark" && spec.pressed));
      if (spec.kind === "share") {
        button.dataset.peState = "default";
        button.classList.remove("active");
        button.classList.toggle("is-shared", Boolean(spec.shared));
      }
      button.classList.toggle("loading", Boolean(spec.busy));
      button.classList.toggle("refine-has-marks", Boolean(spec.kind === "refine" && spec.marks));
      button.classList.toggle("is-open", Boolean(spec.kind === "refine" && spec.pressed));
      button.classList.toggle("widget-header-item", Boolean(spec.objectToolbarItem && spec.widgetTool));
      button.classList.toggle("refine-hovered", Boolean(spec.refineCandidate && widgetRefineHintHovered(spec.refineCandidate)));
      if (spec.widgetToolGroup) button.dataset.widgetToolGroup = spec.widgetToolGroup;
      else delete button.dataset.widgetToolGroup;
      button.setAttribute("aria-label", copyConfirmed ? t("widgetSourceCopied") : label);
      button.disabled = Boolean(spec.busy);
      if (spec.kind === "favorite" || spec.kind === "refine") button.setAttribute("aria-pressed", String(Boolean(spec.pressed)));
      else if (spec.kind === "notebookmark") button.setAttribute("aria-pressed", String(Boolean(spec.pressed)));
      else button.removeAttribute("aria-pressed");
      if (spec.busy) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
      if (spec.objectToolbar || spec.kind === "refine" && !spec.objectToolbarItem) button.removeAttribute("title");
      else button.title = spec.tooltip || label;
      if (spec.kind === "askagent") button.querySelector(".widget-interact-label").textContent = t("widgetAskAgent");
      if (spec.kind === "interact") button.querySelector(".widget-interact-label").textContent = t("widgetInteractShort");
      if (spec.kind === "suggest") {
        button.querySelector(".widget-interact-label").textContent = label;
        // PenEchoLLM-ranked chips carry its spark; the switch from local order glows once.
        const source = spec.suggestion?.source || "local";
        if (button.dataset.source === "local" && source === "penecho-llm") {
          button.classList.remove("just-ranked");
          void button.offsetWidth;
          button.classList.add("just-ranked");
        }
        button.dataset.source = source;
      }
      if (spec.kind === "refine") {
        const buttonLabel = button.querySelector(".widget-refine-button-label"),
          hint = button.querySelector(".widget-refine-hint"),
          // Only fresh marks near the Widget earn the explanatory bubble;
          // hovering the header never pops extra text.
          visible = !spec.pressed && spec.refineCandidate?.instructionMode === "nearby-dirty" && spec.refineCandidate.hintUntil > Date.now(),
          viewportWidth = canvasViewportMetrics().width,
          hintWidth = Math.min(320, Math.max(120, viewportWidth - 24)),
          hintLeft = Math.max(12, Math.min(Math.max(12, viewportWidth - hintWidth - 12), position.x)) - position.x;
        buttonLabel.textContent = label;
        hint.textContent = t(spec.refineCandidate?.hintKey || "widgetRefineHint");
        hint.hidden = !visible;
        declaration?.setProperty("--refine-hint-left", `${hintLeft.toFixed(1)}px`);
      }
      declaration?.setProperty("--object-control-x", `${position.x.toFixed(1)}px`);
      declaration?.setProperty("--object-control-y", `${position.y.toFixed(1)}px`);
      declaration?.setProperty("--object-control-scale", String(position.scale || 1));
      declaration?.setProperty("--object-control-width", `${position.baseWidth}px`);
      declaration?.setProperty("--object-control-height", `${position.baseHeight}px`);
      if (spec.floatingWidgetToolbar) {
        const bridge = widgetHeaderBridgeRect({ left:position.x, top:position.y, width:position.baseWidth, height:position.baseHeight }, screenObjectBox(spec.box));
        declaration?.setProperty("--widget-header-bridge-x", `${bridge ? bridge.left - position.x : 0}px`);
        declaration?.setProperty("--widget-header-bridge-width", `${bridge?.width || 0}px`);
        declaration?.setProperty("--widget-header-bridge-height", `${bridge?.height || 0}px`);
      }
      declaration?.setProperty("z-index", String(spec.priority || 1));
    }
    for (const widget of [...state.widgets, ...(state.pendingWidget ? [state.pendingWidget] : [])]) {
      widget.shell?.classList.toggle("object-toolbar-attached", attachedWidgetShells.has(widget.shell));
    }
    syncSelectedWidgetMaterial(selectedWidgetMaterialRecord);
    for (const [key, button] of objectChromeButtons) {
      if (active.has(key)) continue;
      if (button.penechoSpec?.kind === "refine"
        && state.widgetRefineButtonHoverId === button.penechoSpec.refineCandidate?.widgetId) {
        state.widgetRefineButtonHoverId = null;
        removedHoveredRefineButton = true;
      }
      removeObjectChromeStyleRule(button);
      button._copyGeneration = (button._copyGeneration || 0) + 1;
      clearTimeout(button._copyIconResetTimer);
      button.remove();
      objectChromeButtons.delete(key);
    }
    if (removedHoveredRefineButton) requestInteractionLayerRender();
    syncWidgetRefineConfirmation();
  }
  function syncSelectedWidgetMaterial(record) {
    if (!selectedWidgetMaterial) return;
    if (!record) {
      if (!selectedWidgetMaterial.hidden) selectedWidgetMaterial.hidden = true;
      selectedWidgetMaterial.classList.remove("hand-toolbar-hiding");
      syncWidgetLayerOrder();
      syncCanvasObjectLayerOrder();
      return;
    }
    const { spec, position } = record,
      screenBox = screenObjectBox(spec.box),
      toolbarWidth = spec.floatingWidgetToolbar ? screenBox.width : Math.max(screenBox.width, position.baseWidth || 0),
      toolbarHeight = spec.floatingWidgetToolbar ? 0 : position.baseHeight || 34,
      materialX = (spec.floatingWidgetToolbar ? screenBox.left : position.x) - state.panX,
      materialY = (spec.floatingWidgetToolbar ? screenBox.top : position.y) - state.panY,
      widgetStackIndex = state.widgets.length + (state.pendingWidget ? 2 : 1),
      declaration = runtimeElementStyle(selectedWidgetMaterial, "selected-widget-material");
    selectedWidgetMaterial.hidden = false;
    selectedWidgetMaterial.classList.toggle("floating-toolbar-selection", Boolean(spec.floatingWidgetToolbar));
    selectedWidgetMaterial.classList.toggle("hand-toolbar-hiding", Boolean(spec.handToolbar && spec.handToolbarHiding));
    syncWidgetLayerOrder();
    if (spec.object?.styleRule?.style) spec.object.styleRule.style.zIndex = String(widgetStackIndex);
    syncCanvasObjectLayerOrder();
    declaration?.setProperty("--selected-widget-material-x", `${materialX.toFixed(1)}px`);
    declaration?.setProperty("--selected-widget-material-y", `${materialY.toFixed(1)}px`);
    declaration?.setProperty("--selected-widget-material-width", `${toolbarWidth.toFixed(1)}px`);
    declaration?.setProperty("--selected-widget-material-height", `${(toolbarHeight + screenBox.height).toFixed(1)}px`);
    declaration?.setProperty("--selected-widget-body-width", `${screenBox.width.toFixed(1)}px`);
    declaration?.setProperty("--selected-widget-toolbar-height", `${toolbarHeight.toFixed(1)}px`);
    declaration?.setProperty("z-index", String(widgetStackIndex));
  }
  function syncWidgetInteractionStatus() {
    const widget = state.interactingWidgetId
      ? state.widgets.find(item => item.id === state.interactingWidgetId && item.shell)
      : null;
    if (!widget || widget.maximized || !widgetRuntimeEnabled() || widget.renderActive === false) {
      if (widgetInteractionStatusElement) widgetInteractionStatusElement.hidden = true;
      return;
    }
    if (!widgetInteractionStatusElement) {
      const element = document.createElement("div"),
        label = document.createElement("span");
      element.className = "widget-interaction-status";
      element.setAttribute("role", "status");
      element.setAttribute("aria-live", "polite");
      label.className = "widget-interaction-status-label";
      const maximize = document.createElement("button");
      maximize.type = "button";
      maximize.title = t("widgetMaximize");
      maximize.setAttribute("aria-label", t("widgetMaximize"));
      maximize.innerHTML = OBJECT_CHROME_ICONS.maximize;
      maximize.addEventListener("click", () => {
        const current = state.widgets.find(item => item.id === state.interactingWidgetId);
        if (current) switchWidgetPresentation(current, true);
      });
      element.append(label, maximize);
      view.append(element);
      widgetInteractionStatusElement = element;
    }
    const element = widgetInteractionStatusElement,
      label = element.querySelector(".widget-interaction-status-label"),
      screenBox = screenObjectBox(widgetBox(widget)),
      viewportWidth = Math.max(0, canvasViewportMetrics().width),
      height = 30,
      width = Math.max(180, Math.min(Math.max(180, viewportWidth - 12), screenBox.width)),
      x = Math.max(6, Math.min(Math.max(6, viewportWidth - width - 6), screenBox.left + (screenBox.width - width) / 2)),
      y = Math.max(6, screenBox.top - height - 6),
      declaration = runtimeElementStyle(element, "widget-interaction-status");
    label.textContent = t("widgetInteracting");
    declaration?.setProperty("--widget-interaction-status-x", `${x.toFixed(1)}px`);
    declaration?.setProperty("--widget-interaction-status-y", `${y.toFixed(1)}px`);
    declaration?.setProperty("--widget-interaction-status-width", `${width.toFixed(1)}px`);
    element.hidden = false;
  }
  objectChromeLayer?.addEventListener("pointermove", (event) => {
    if (finishReleasedWidgetGesture(event)) return;
    const overChromeControl = event.target?.closest?.(".object-chrome-button, .widget-refine-confirmation, .widget-refine-panel"),
      overWidgetHeader = overChromeControl?.penechoSpec?.handToolbarKey?.startsWith("widget:");
    if (event.pointerType !== "touch" && (!overChromeControl || overWidgetHeader)) updateWidgetRefinePointer(clientPoint(event));
    if (state.pendingGesture?.id === event.pointerId) updatePendingGesture(event);
    else if (state.widgetGesture?.id === event.pointerId) updateWidgetGesture(event);
    else if (state.imageGesture?.id === event.pointerId) updateImageGesture(event);
    else if (state.animationGesture?.id === event.pointerId) updateAnimationGesture(event);
  });
  objectChromeLayer?.addEventListener("pointerup", finishObjectChromeGesture);
  objectChromeLayer?.addEventListener("pointercancel", finishObjectChromeGesture);
  function drawPointerPreview(context) {
    const preview = state.pointerPreview;
    if (!preview || state.mode !== "eraser" && !state.drawing?.erase || !valid(preview)) return;
    const radius = logicalWidth(state.eraser) / 2,
      unit = 1 / state.scale;
    context.save();
    context.strokeStyle = `${state.inkColor}cc`;
    context.lineWidth = 1.2 * unit;
    context.setLineDash([3.5 * unit, 3 * unit]);
    context.beginPath();
    context.arc(preview.x, preview.y, radius, 0, Math.PI * 2);
    context.stroke();
    context.restore();
  }
  function drawAreaEraseSelection(context) {
    const box = areaEraseBox();
    if (!box) return;
    const unit = 1 / state.scale;
    context.save();
    context.fillStyle = "rgba(220, 38, 38, .1)";
    context.strokeStyle = "rgba(220, 38, 38, .92)";
    context.lineWidth = 1.5 * unit;
    context.setLineDash([6 * unit, 4 * unit]);
    context.fillRect(box.x, box.y, box.w, box.h);
    context.strokeRect(box.x, box.y, box.w, box.h);
    context.restore();
  }
