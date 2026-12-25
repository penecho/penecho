// The buttons on an object's toolbar.
  const OBJECT_CHROME_ICONS = Object.freeze({
    askagent:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z"/></svg>',
    delete:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg>',
    interact:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 3 6 17 3-7 7-3L4 3Z"/></svg>',
    maximize:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5"/></svg>',
    move:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9V3M9 6l3-3 3 3M12 15v6M9 18l3 3 3-3M9 12H3M6 9l-3 3 3 3M15 12h6M18 9l3 3-3 3"/></svg>',
    accept:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>',
    cancel:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    merge:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="11" rx="2"/><path d="m6.5 12 3.2-3.2 2.8 2.8 1.8-1.8 3.2 3.2M8 19c2-1.6 6-1.6 8 0"/></svg>',
    copy:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    refine:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.3 4.2L17.5 8.5l-4.2 1.3L12 14l-1.3-4.2-4.2-1.3 4.2-1.3L12 3Z"/><path d="m18.5 14 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3Z"/></svg>',
    favorite:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.6 2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L12 16.2 6.9 19l1.1-5.6-4.2-3.9 5.7-.7Z"/></svg>',
    echo:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="1.5"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>',
    share:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5"/></svg>',
    download:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 15v5h14v-5"/></svg>',
    pptx:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8 20h8M7 12l3-3 2 2 4-4"/></svg>',
    downloadpdf:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4M12 10v7M9 14l3 3 3-3"/></svg>',
    notecategory:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12.5 11 5h8.5v8.5L12 21Z"/><circle cx="15.5" cy="9" r="1.6"/></svg>',
    notebookmark:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h11v17L12 16.6l-5.5 3.9Z"/></svg>',
    notelibrary:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="7" height="9.5" rx="1.6"/><rect x="13.5" y="4.5" width="7" height="9.5" rx="1.6"/><path d="M3.5 18h17M3.5 21h11"/></svg>',
  });
  function setWidgetCopyButtonState(button, copied = false) {
    if (!button) return;
    clearTimeout(button._copyIconResetTimer);
    button._copyIconResetTimer = 0;
    if (copied) button.dataset.copyState = "copied";
    else delete button.dataset.copyState;
    button.innerHTML = OBJECT_CHROME_ICONS[copied ? "accept" : "copy"];
    button.setAttribute("aria-label", copied ? t("widgetSourceCopied") : objectChromeLabel("copy", button.penechoSpec));
    if (!copied) return;
    button._copyIconResetTimer = setTimeout(() => {
      button._copyIconResetTimer = 0;
      if (!button.isConnected || button.dataset.copyState !== "copied") return;
      setWidgetCopyButtonState(button, false);
    }, WIDGET_COPY_ICON_FEEDBACK_MS);
  }
  function screenObjectBox(box) {
    return {
      left:state.panX + box.x * state.scale,
      top:state.panY + box.y * state.scale,
      width:box.w * state.scale,
      height:box.h * state.scale,
    };
  }
  function addWidgetToolSpecs(specs, widget, options = {}) {
    if (!widget) return;
    const box = widgetBox(widget),
      items = [],
      copyLabel = widgetCopySourceLabel(widget);
    // No tool's Widget toolbar has an Interact action: Hand and View Widgets
    // are always live, and Pen and Lasso keep Enlarge.
    if (["select", "hand", "pen"].includes(state.mode) && !widget.pending && options.objectToolbarKey) items.push({
      key:`widget:${widget.id}:maximize`, kind:"maximize", label:t("widgetMaximize"),
      baseWidth:28, iconOnly:true, activate:() => { enterWidgetInteraction(widget, { maximized:true }); },
    });
    if (options.copy && copyLabel) items.push({
      key:`widget:${widget.id}:tool-copy`,
      kind:"copy",
      label:copyLabel,
      baseWidth:28,
      iconOnly:true,
      activate:(button) => void copyWidgetSource(widget, button),
    });
    if (options.header && !widget.pending) {
      for (const suggestion of widgetAssistHeaderSuggestions(widget)) items.push({
        key:`widget:${widget.id}:suggest:${suggestion.id}`,
        kind:"suggest",
        icon:suggestion.icon,
        label:suggestion.label,
        tooltip:suggestion.tooltip || suggestion.label,
        baseWidth:widgetAssistChipWidth(suggestion.label),
        iconOnly:false,
        suggestion,
        activate:() => void runWidgetAssistAction(widget, suggestion, "header"),
      });
      const refineCandidate = widgetHeaderRefineCandidate(widget),
        panelOpen = state.widgetRefineConfirmation?.widgetId === widget.id,
        refining = activeWidgetRefinement()?.target === widget || activeWidgetRefinement()?.targetId === widget.id;
      items.push({
        key:`widget:${widget.id}:tool-refine`,
        kind:"refine",
        label:t("widgetRefine"),
        baseWidth:widgetAssistChipWidth(t("widgetRefine")) + (refineCandidate?.instructionMode === "nearby-dirty" ? 12 : 0),
        iconOnly:false,
        refineCandidate,
        pressed:panelOpen,
        busy:refining,
        marks:refineCandidate?.instructionMode === "nearby-dirty",
        activate:(button) => {
          if (panelOpen) cancelWidgetRefineConfirmation();
          else beginWidgetRefineConfirmation(refineCandidate, objectChromeAnchor(button));
        },
      });
    }
    if (options.community && window.PenEchoCommunityUI) {
      const liveShared = window.PenEchoLiveShareStatus?.widgetShared?.(widget.id, widget.shareSourceId) === true;
      items.push({
        key:`widget:${widget.id}:tool-share`,
        kind:"share",
        label:liveShared
          ? t("sharedWidget")
          : window.PenEchoCommunityUI.label?.("shareWidget") || "Share",
        shared:liveShared,
        baseWidth:28,
        iconOnly:true,
        activate:() => {
          const note = typeof noteCardWidget === "function" && noteCardWidget(widget) ? noteCardSource(widget) : null;
          window.dispatchEvent(new CustomEvent("penecho:community-widget-action", { detail:{
            action:"share", widgetId:widget.id, title:String(note?.title || widget.title || ""),
            ...(note ? { noteKind:note.style === "card" ? "card" : "note" } : {}),
          } }));
        },
      });
    }
    if (options.download) items.push({
      key:`widget:${widget.id}:tool-download`,
      kind:"download",
      label:t("downloadWidget"),
      baseWidth:28,
      iconOnly:true,
      busy:widget.downloadBusy === true,
      activate:() => void downloadWidgetImage(widget),
    }, {
      key:`widget:${widget.id}:tool-download-pdf`,
      kind:"downloadpdf",
      label:t("downloadPdf"),
      baseWidth:28,
      iconOnly:true,
      busy:widget.pdfBusy === true,
      activate:() => void downloadWidgetPdf(widget),
    });
    if (options.download && typeof slideWidget === "function" && slideWidget(widget)) items.push({
      key:`widget:${widget.id}:tool-pptx`,
      kind:"pptx",
      label:slideToolbarLabel(widget),
      baseWidth:28,
      iconOnly:true,
      busy:widget.pptxBusy === true,
      activate:() => void downloadSlidesPptx(widget),
    });
    if (options.objectToolbarKey && !widget.pending) {
      if (typeof noteCardWidget === "function" && noteCardWidget(widget)) items.push(...noteCardToolbarItems(widget));
      items.push({key:`widget:${widget.id}:delete`, kind:"delete", label:t("widgetDelete"), baseWidth:28, iconOnly:true, activate:() => deleteWidget(widget)});
      const order = ["suggest", "refine", "notecategory", "notebookmark", "notelibrary", "favorite", "maximize", "copy", "echo", "share", "download", "pptx", "downloadpdf", "delete"];
      items.sort((a,b) => order.indexOf(a.kind)-order.indexOf(b.kind));
    }
    if (!items.length) return;
    const gap = 4,
      groupHorizontalWidth = items.reduce((sum, item) => sum + item.baseWidth, 0) + gap * (items.length - 1),
      groupVerticalWidth = Math.max(...items.map(item => item.baseWidth)),
      groupVerticalHeight = items.length * 34 + gap * (items.length - 1),
      widgetToolGroup = `widget-${widget.id}-tools`;
    let horizontalOffset = 0;
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      specs.push({
        ...item,
        box,
        widget,
        widgetTool:true,
        objectToolbarItem:Boolean(options.objectToolbarKey),
        objectToolbarKey:options.objectToolbarKey || "",
        toolbarHasDecisions:options.decisions !== false,
        toolbarSlot:"tool",
        toolbarOrder:index,
        toolbarItemCount:items.length,
        widgetToolGroup,
        groupRefineCandidate:options.refine || null,
        groupItemCount:items.length,
        groupHorizontalWidth,
        groupVerticalWidth,
        groupVerticalHeight,
        groupHorizontalOffset:horizontalOffset,
        groupVerticalOffset:index * (34 + gap),
        controlScale:1,
        baseHeight:(options.objectToolbarKey || item.kind === "refine") ? 28 : 34,
        handToolbar:Boolean(options.handToolbar),
        handToolbarKey:options.handToolbarKey || "",
        handToolbarHiding:Boolean(options.handToolbarHiding),
        priority:6,
      });
      horizontalOffset += item.baseWidth + gap;
    }
  }
  function objectToolbarMinimumWidth(toolCount = 0, decisions = true) {
    const itemSize = 28,
      itemGap = 4,
      inset = 4,
      itemCount = (decisions ? 2 : 0) + Math.max(0, Math.floor(Number(toolCount) || 0));
    if (itemCount <= 0) return inset * 2;
    return itemCount * itemSize + (itemCount - 1) * itemGap + inset * 2;
  }
  function finalizeObjectToolbarWidths(specs) {
    const toolCounts = new Map(), centeredToolbars = new Map(), trailingTools = new Map();
    for (const spec of specs) {
      if (!spec.objectToolbarItem || spec.toolbarSlot !== "tool") continue;
      toolCounts.set(spec.objectToolbarKey, (toolCounts.get(spec.objectToolbarKey) || 0) + 1);
      if (spec.kind === "interact") centeredToolbars.set(spec.objectToolbarKey, spec);
      else {
        const items = trailingTools.get(spec.objectToolbarKey) || [];
        items.push(spec);
        trailingTools.set(spec.objectToolbarKey, items);
      }
    }
    for (const spec of specs) {
      if (!spec.objectToolbar) continue;
      const decisions = spec.toolbarHasDecisions !== false;
      if (spec.target === "widget" && !decisions) {
        const items = specs.filter(item => item.objectToolbarKey === spec.key);
        const inset = 6, itemGap = 4, groupGap = 16, gripWidth = 18;
        let offset = inset + gripWidth, row = 0;
        const maxWidth = Math.max(160, canvasViewportMetrics().width - 12);
        for (const item of items) {
          const groupStart = ["askagent", "interact", "favorite", "echo", "delete"].includes(item.kind),
            gap = offset === inset ? 0 : groupStart ? groupGap : itemGap;
          // Include the entire group gap before wrapping, and start each new
          // row at the outer inset without an orphaned leading divider.
          if (offset + gap + item.baseWidth + inset > maxWidth) { row++; offset = inset; }
          else offset += gap;
          item.toolbarCompactOffset = offset;
          item.toolbarCompactRow = row;
          item.toolbarDivider = groupStart && offset > inset;
          offset += item.baseWidth;
        }
        spec.floatingWidgetToolbar = true;
        spec.minimumWidth = row ? maxWidth : offset + inset;
        spec.baseHeight = 40 + row * 34;
        continue;
      }
      spec.minimumWidth = objectToolbarMinimumWidth(toolCounts.get(spec.key) || 0, decisions);
      if (centeredToolbars.has(spec.key)) {
        // Keep the labeled action at screen size even when its Widget is tiny.
        // Reserve actual trailing widths, mirrored on the left for true centering.
        const center = centeredToolbars.get(spec.key),
          items = trailingTools.get(spec.key) || [],
          groupWidth = items.reduce((sum, item) => sum + item.baseWidth + 4, 0),
          sideWidth = (decisions ? 4 + 28 : 0) + 4 + groupWidth;
        spec.minimumWidth = center.baseWidth + 2 * sideWidth;
        let offset = 0;
        for (const item of items) {
          item.toolbarGroupWidth = Math.max(0, groupWidth - 4);
          item.toolbarGroupOffset = offset;
          offset += item.baseWidth + 4;
        }
      }
    }
    return specs;
  }
  function addObjectToolbarSpecs(specs, options) {
    const toolbarKey = `${options.prefix}:toolbar`,
      shared = options.shared || {},
      decisions = options.decisions !== false,
      priority = Number(options.priority) || 4;
    specs.push({
      key:toolbarKey,
      kind:"toolbar",
      label:t("objectToolbarMove"),
      box:options.box,
      target:options.target,
      object:options.object,
      objectToolbar:true,
      toolbarHasDecisions:decisions,
      minimumWidth:objectToolbarMinimumWidth(0, decisions),
      baseHeight:34,
      ...shared,
      priority,
    });
    if (!decisions) return toolbarKey;
    specs.push({
      key:`${options.prefix}:cancel`,
      kind:"cancel",
      label:options.cancelLabel,
      box:options.box,
      objectToolbarItem:true,
      objectToolbarKey:toolbarKey,
      toolbarSlot:"leading",
      baseWidth:28,
      baseHeight:28,
      activate:options.cancel,
      ...shared,
      priority:priority + 1,
    });
    specs.push({
      key:`${options.prefix}:accept`,
      kind:"accept",
      label:options.acceptLabel,
      tooltip:options.acceptTooltip || "",
      box:options.box,
      objectToolbarItem:true,
      objectToolbarKey:toolbarKey,
      toolbarSlot:"trailing",
      baseWidth:28,
      baseHeight:28,
      activate:options.accept,
      ...shared,
      priority:priority + 1,
    });
    return toolbarKey;
  }
  function objectChromePosition(box, kind, ignoreKey = "", spec = null, knownPositions = null) {
    const baseWidth = spec?.baseWidth || (kind === "move" ? 34 : kind === "refine" ? 92 : 36),
      baseHeight = spec?.baseHeight || 34,
      controlScale = spec?.controlScale || 1,
      width = baseWidth * controlScale,
      height = baseHeight * controlScale,
      // The size kept for this frame. Each control's styles are written before the next is placed, so reading the viewport here laid the page out again per control.
      { width:viewportWidth, height:viewportHeight } = canvasViewportMetrics(),
      screenBox = screenObjectBox(box),
      right = screenBox.left + screenBox.width,
      bottom = screenBox.top + screenBox.height,
      chromeGap = 7;
    if (viewportWidth <= 0 || viewportHeight <= 0 || right < -8 || bottom < -8 || screenBox.left > viewportWidth + 8 || screenBox.top > viewportHeight + 8) return null;
    const clampX = (value) => Math.max(6, Math.min(Math.max(6, viewportWidth - width - 6), value)),
      clampY = (value) => Math.max(6, Math.min(Math.max(6, viewportHeight - height - 6), value));
    if (spec?.widgetMaximizeControl) {
      return { x:clampX(right - width - 8), y:clampY(screenBox.top + 8), scale:1, baseWidth, baseHeight };
    }
    if (spec?.standaloneDraftControl) {
      const count=spec.draftControlCount || 3, slotWidth=36,
        groupWidth=count*slotWidth+(count-1)*chromeGap,
        left=Math.max(6,Math.min(screenBox.left+screenBox.width/2-groupWidth/2,viewportWidth-groupWidth-6)),
        index={cancel:0,move:1,accept:2,copy:3}[kind],
        above=screenBox.top-height-chromeGap;
      return {x:left+index*(slotWidth+chromeGap)+(slotWidth-width)/2,y:clampY(above>=6?above:screenBox.top+chromeGap),scale:1,baseWidth,baseHeight};
    }
    if (spec?.objectToolbar) {
      if (spec.floatingWidgetToolbar) {
        const toolbarWidth = spec.minimumWidth;
        return { x:Math.max(6, Math.min(screenBox.left, viewportWidth - toolbarWidth - 6)), y:Math.max(6, screenBox.top - baseHeight - 10), scale:1, baseWidth:toolbarWidth, baseHeight };
      }
      const toolbarWidth = Math.max(spec.minimumWidth || 100, screenBox.width);
      return { x:screenBox.left, y:screenBox.top - baseHeight, scale:1, baseWidth:toolbarWidth, baseHeight };
    }
    if (spec?.objectToolbarItem) {
      const toolbar = knownPositions?.get?.(spec.objectToolbarKey);
      if (!toolbar) return null;
      if (spec.toolbarCompactOffset !== undefined) return { x:toolbar.x + spec.toolbarCompactOffset, y:toolbar.y + 6 + spec.toolbarCompactRow * 34, scale:1, baseWidth, baseHeight };
      const hasDecisions = spec.toolbarHasDecisions !== false,
        toolbarWidth = toolbar.baseWidth * (toolbar.scale || 1),
        toolbarHeight = toolbar.baseHeight * (toolbar.scale || 1),
        itemGap = 4,
        inset = 4,
        itemY = toolbar.y + (toolbarHeight - height) / 2,
        leadingX = toolbar.x + inset,
        leadingInset = hasDecisions ? 28 + itemGap : 0,
        trailingInset = hasDecisions ? (spec.toolbarSlot === "trailing" ? width : 28) : 0,
        trailingX = toolbar.x + toolbarWidth - inset - trailingInset;
      let itemX;
      if (spec.toolbarSlot === "leading") itemX = leadingX;
      else if (spec.toolbarSlot === "trailing") itemX = trailingX;
      else if (spec.kind === "interact") itemX = toolbar.x + (toolbarWidth - width) / 2;
      else {
        const itemCount = Math.max(1, Number(spec.toolbarItemCount) || 1),
          itemOrder = Math.max(0, Math.min(itemCount - 1, Number(spec.toolbarOrder) || 0)),
          groupWidth = spec.toolbarGroupWidth ?? (itemCount * width + (itemCount - 1) * itemGap),
          groupLeft = Math.max(leadingX + leadingInset, trailingX - itemGap - groupWidth);
        itemX = groupLeft + (spec.toolbarGroupOffset ?? itemOrder * (width + itemGap));
        if (itemX + width > trailingX - itemGap) return null;
      }
      return { x:itemX, y:itemY, scale:controlScale, baseWidth, baseHeight };
    }
    if (spec?.widgetTool) {
      const horizontalWidth = spec.groupHorizontalWidth * controlScale,
        verticalWidth = spec.groupVerticalWidth * controlScale,
        verticalHeight = spec.groupVerticalHeight * controlScale,
        gap = chromeGap * controlScale,
        inset = 8,
        insideLeft = screenBox.left + inset,
        insideRight = right - inset,
        insideTop = screenBox.top + inset;
      const horizontalFits = horizontalWidth <= Math.max(0, insideRight - insideLeft),
        groupPosition = horizontalFits
          ? { side:"inside-top", layout:"horizontal", x:insideRight - horizontalWidth, y:insideTop, w:horizontalWidth, h:height }
          : { side:"inside-right", layout:"vertical", x:Math.max(insideLeft, insideRight - verticalWidth), y:insideTop, w:verticalWidth, h:verticalHeight },
        vertical = groupPosition.layout === "vertical";
      return {
        x:groupPosition.x + (vertical ? groupPosition.w - width : spec.groupHorizontalOffset * controlScale),
        y:groupPosition.y + (vertical ? spec.groupVerticalOffset * controlScale : 0),
        scale:controlScale,
        baseWidth,
        baseHeight,
      };
    }
    const above = screenBox.top - height - chromeGap,
      y = clampY(above >= 6 ? above : screenBox.top + chromeGap);
    let x;
    if (kind === "move") x = clampX(screenBox.left + screenBox.width / 2 - width / 2);
    else if (kind === "cancel") x = clampX(screenBox.left - width - chromeGap);
    else if (kind === "accept") x = clampX(right + chromeGap);
    else x = clampX(screenBox.left + screenBox.width / 2 + 38);
    return { x, y, scale:1, baseWidth, baseHeight };
  }
  function objectChromeLabel(kind, spec = null) {
    if (spec?.label) return spec.label;
    if (kind === "accept") return t("widgetAccept");
    if (kind === "cancel") return t("cancel");
    if (kind === "copy") return t("copyText");
    if (kind === "merge") return t("imageMerge");
    if (kind === "refine") return t("widgetRefine");
    if (kind === "favorite") return window.PenEchoCommunityUI?.label?.("favoriteWidget") || "Favorite Widget";
    if (kind === "share") return window.PenEchoCommunityUI?.label?.("shareWidget") || "Share Widget";
    if (kind === "download") return t("downloadWidget");
    if (kind === "downloadpdf") return t("downloadPdf");
    return t("hand");
  }
  // The Refine panel replaces the former yes/no confirmation. It drops down
  // from the Widget header and lists marks, specific suggestions and Ask.
  function syncWidgetRefineConfirmation() {
    const confirmation = currentWidgetRefineConfirmation(),
      widget = confirmation ? widgetRefineOutlineTarget(confirmation.widgetId) : null;
    if (!confirmation || !widget) {
      if (widgetRefineConfirmationElement) {
        widgetRefineConfirmationElement.remove();
        widgetRefineConfirmationElement = null;
      }
      return;
    }
    if (!widgetRefineConfirmationElement) {
      widgetRefineConfirmationElement = createWidgetRefinePanel();
      objectChromeLayer.append(widgetRefineConfirmationElement);
    }
    const element = widgetRefineConfirmationElement,
      width = Math.max(240, Math.min(380, view.clientWidth - 24)),
      declaration = runtimeElementStyle(element, "widget-refine-confirmation");
    renderWidgetRefinePanel(element, confirmation, widget);
    declaration?.setProperty("--widget-refine-confirm-width", `${width.toFixed(1)}px`);
    const button = objectChromeButtons.get(`widget:${widget.id}:tool-refine`),
      buttonAnchor = button?.isConnected ? objectChromeAnchor(button) : null,
      screenBox = screenObjectBox(widgetBox(widget)),
      anchor = buttonAnchor || confirmation.anchor || { x:screenBox.left, y:Math.max(8, screenBox.top - 34), width:92, height:28 },
      height = Math.max(60, element.offsetHeight || 160),
      x = Math.max(8, Math.min(Math.max(8, view.clientWidth - width - 8), anchor.x + anchor.width / 2 - width / 2)),
      below = anchor.y + anchor.height + 8,
      y = below + height <= view.clientHeight - 8 ? below : Math.max(8, anchor.y - height - 8);
    declaration?.setProperty("--widget-refine-confirm-x", `${x.toFixed(1)}px`);
    declaration?.setProperty("--widget-refine-confirm-y", `${y.toFixed(1)}px`);
  }
  function beginObjectChromeMove(event, spec) {
    const handObjectMove = ["hand", "pen"].includes(state.mode) && ["widget", "image", "animation"].includes(spec.target);
    if ((state.mode !== "select" && !handObjectMove) || state.viewMode || state.spacePan || Number(event.button) !== 0) return false;
    const point = clientPoint(event);
    let started = false;
    if (spec.target === "pending") {
      beginPendingGesture(event, "move", spec.itemIndex);
      started = true;
    } else if (spec.target === "pending-widget") {
      started = beginWidgetGesture(event, point, { widget:spec.object, hit:"move", pending:true });
    } else if (spec.target === "widget") {
      started = beginWidgetGesture(event, point, { widget:spec.object, hit:"move", pending:false });
    } else if (spec.target === "image") {
      started = beginImageGesture(event, point, { image:spec.object, hit:"move" });
    } else if (spec.target === "animation") {
      started = beginAnimationGesture(event, point, { animation:spec.object, hit:"move" });
    }
    if (!started) return false;
    try { objectChromeLayer.setPointerCapture(event.pointerId); } catch {}
    return true;
  }
  function finishObjectChromeGesture(event) {
    finishHandToolbarOperation(event.pointerId);
    if (state.pendingGesture?.id === event.pointerId && !state.pendingGesture.copy) {
      state.pendingGesture = null;
      resetCanvasCursor();
      requestRender();
      return true;
    }
    if (state.widgetGesture?.id === event.pointerId) return finishWidgetGesture(event);
    if (state.imageGesture?.id === event.pointerId) return finishImageGesture(event);
    if (state.animationGesture?.id === event.pointerId) return finishAnimationGesture(event);
    return false;
  }
  function createObjectChromeButton(key, kind, spec = null) {
    const button = document.createElement("button");
    button.type = "button";
    if (kind !== "toolbar" && !spec?.standaloneDraftControl) peButton(button, kind === "delete" ? "danger" : kind === "refine" ? "secondary" : "toolbar", "compact");
    button.className = kind === "toolbar" ? "object-chrome-button" : `object-chrome-button ${kind}`;
    button.dataset.objectChromeKey = key;
    button.innerHTML = kind === "suggest"
      ? WIDGET_ASSIST_ICONS[spec?.icon] || OBJECT_CHROME_ICONS[spec?.icon] || OBJECT_CHROME_ICONS.refine
      : OBJECT_CHROME_ICONS[kind] || "";
    if (kind === "interact" || kind === "askagent" || kind === "suggest") {
      const label = document.createElement("span");
      label.className = "widget-interact-label";
      button.append(label);
    }
    if (kind === "refine") {
      const label = document.createElement("span"),
        hint = document.createElement("span");
      button.dataset.peMaterial = "control-glass";
      button.dataset.peState = "default";
      label.className = "widget-refine-button-label";
      hint.className = "widget-refine-hint";
      hint.hidden = true;
      button.append(label, hint);
    }
    ensureObjectChromeStyleRule(button);
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      finishStaleWidgetHostGesture(event);
      const dragSurface = kind === "move" || kind === "toolbar";
      if (button.penechoSpec?.handToolbar) {
        beginHandToolbarOperation(event.pointerId, button.penechoSpec.handToolbarKey);
        if (dragSurface) activateHandObjectToolbar(button.penechoSpec.handToolbarKey);
        refreshHandObjectToolbar(button.penechoSpec.handToolbarKey);
      }
      if (!dragSurface) {
        try { button.setPointerCapture(event.pointerId); } catch {}
        return;
      }
      beginObjectChromeMove(event, button.penechoSpec);
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (kind === "move" || kind === "toolbar" || button.disabled) return;
      if (kind === "refine") triggerWidgetRefineClickPulse(button.penechoSpec?.refineCandidate?.widgetId);
      button.penechoSpec?.activate?.(button);
    });
    button.addEventListener("pointerenter", (event) => {
      const key = button.penechoSpec?.handToolbarKey;
      if (key) setHandToolbarHold(key, `chrome-hover:${event.pointerId}:${key}`, true);
    });
    button.addEventListener("pointerleave", (event) => {
      const key = button.penechoSpec?.handToolbarKey;
      if (key) setHandToolbarHold(key, `chrome-hover:${event.pointerId}:${key}`, false);
    });
    button.addEventListener("focus", () => {
      const key = button.penechoSpec?.handToolbarKey;
      if (key) setHandToolbarHold(key, `chrome-focus:${key}`, true);
    });
    button.addEventListener("blur", () => {
      const key = button.penechoSpec?.handToolbarKey;
      if (key) setHandToolbarHold(key, `chrome-focus:${key}`, false);
    });
    if (kind === "refine") {
      button.addEventListener("pointerenter", () => {
        const candidate = button.penechoSpec?.refineCandidate;
        if (!candidate) return;
        state.widgetRefineButtonHoverId = candidate.widgetId;
        if (state.widgetRefineHoverCandidate === candidate) {
          clearTimeout(state.widgetRefineHoverTimer);
          state.widgetRefineHoverTimer = 0;
          candidate.expiresAt = 0;
        }
        scheduleWidgetRefineHintRender();
        requestInteractionLayerRender();
      });
      button.addEventListener("pointerleave", () => {
        const candidate = button.penechoSpec?.refineCandidate;
        if (state.widgetRefineButtonHoverId === candidate?.widgetId) state.widgetRefineButtonHoverId = null;
        if (state.widgetRefineHoverCandidate === candidate) scheduleWidgetRefineHoverClear();
        scheduleWidgetRefineHintRender();
        requestInteractionLayerRender();
      });
    }
    objectChromeLayer.append(button);
    objectChromeButtons.set(key, button);
    return button;
  }
  function ensureObjectChromeStyleRule(button) {
    if (!button || button.penechoStyleRule) return button?.penechoStyleRule || null;
    const sheet = textEditorStyleSheet(),
      className = button.penechoStyleClass || `object-chrome-position-${nextObjectChromeStyleId++}`;
    button.penechoStyleClass = className;
    button.classList.add(className);
    if (!sheet) return null;
    try {
      sheet.insertRule(`.${className} { --object-control-x: 0px; --object-control-y: 0px; z-index: 1; }`, sheet.cssRules.length);
      button.penechoStyleRule = [...sheet.cssRules].find((rule) => rule.selectorText === `.${className}`) || null;
    } catch {
      button.penechoStyleRule = null;
    }
    return button.penechoStyleRule;
  }
  function removeObjectChromeStyleRule(button) {
    const rule = button?.penechoStyleRule,
      sheet = textEditorStyleSheet();
    if (!rule || !sheet) return;
    const index = [...sheet.cssRules].indexOf(rule);
    if (index >= 0) {
      try { sheet.deleteRule(index); } catch {}
    }
    button.penechoStyleRule = null;
  }
