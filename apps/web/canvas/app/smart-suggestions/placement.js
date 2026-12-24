// Where the bar fits.
  function assistContentMask(width, height) {
    const chrome = [document.querySelector(".topbar"), document.querySelector(".primary-tools"),
      ...document.querySelectorAll(".widget-object-toolbar, #assistAgentMini:not([hidden])")]
        .filter(Boolean).map(canvasElementLayoutRect).filter(box => box?.width && box.height),
      region = viewportRect(), objects = [
      ...visibleWidgets(region).map(widgetBox),
      ...visibleImages(region).map(imageBox),
      ...visibleTextBoxes(region).map(textBoxBox),
      ...visibleAnimations(region).map(animationBox),
      assistPendingBox(),
      state.selection?.phase === "active" ? state.selection.box : null,
    ].filter(Boolean).map(assistScreenBox).concat(chrome.map(box => ({ x:box.left, y:box.top, w:box.width, h:box.height }))),
      key = JSON.stringify([canvasDocumentsCurrent().id, state.userRevision, tiles.size, width, height, state.scale, state.panX, state.panY, objects]),
      history = state.history.at(-1);
    if (assistPlacementMask?.key === key && assistPlacementMask.history === history) return assistPlacementMask;
    // Use all rendered raster ink, not the bounded recent/dirty stroke log.
    // One capture and summed-area table are reused across stationary frames.
    // Navigation postpones this work until the view settles. The capture is
    // made of ASSIST_MASK_CELL-pixel cells: it is rebuilt after every stroke,
    // and at screen resolution that read-back and scan held the pen for
    // 50-230 ms each time on a well-filled Canvas.
    const cell = ASSIST_MASK_CELL, canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width / cell)); canvas.height = Math.max(1, Math.floor(height / cell));
    const context = canvas.getContext("2d", { willReadFrequently:true });
    // Filtered downscaling keeps a thin stroke inside the cell it crosses.
    context.imageSmoothingQuality = "high";
    if (region) forTiles(region.x, region.y, region.w, region.h, (tile, tx, ty) => {
      context.drawImage(tile, (tx * TILE * state.scale + state.panX) / cell, (ty * TILE * state.scale + state.panY) / cell, TILE * state.scale / cell, TILE * state.scale / cell);
    }, false);
    context.fillStyle = "#000";
    for (const box of objects) context.fillRect(Math.floor(box.x / cell), Math.floor(box.y / cell), Math.ceil((box.x + box.w) / cell) - Math.floor(box.x / cell), Math.ceil((box.y + box.h) / cell) - Math.floor(box.y / cell));
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data,
      stride = canvas.width + 1, sums = new Uint32Array(stride * (canvas.height + 1));
    for (let y = 0; y < canvas.height; y++) {
      let row = 0;
      for (let x = 0; x < canvas.width; x++) {
        row += pixels[(y * canvas.width + x) * 4 + 3] > 0 ? 1 : 0;
        sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
      }
    }
    // Only full-width top chrome raises the placement floor. A docked Agent
    // starts at the top too, but reserves its own rectangle rather than the
    // entire viewport height.
    return assistPlacementMask = { key, history, cell, width:canvas.width, height:canvas.height, stride, sums,
      minY:chrome.filter(box => box.top <= 8 && box.left <= 8 && box.right >= width - 8)
        .reduce((min, box) => Math.max(min, Math.ceil(box.top + box.height) + 8), 8) };
  }
  // Screen pixels in, covered screen pixels out, whatever the mask's cell size.
  function assistOccupiedArea(mask, x, y, w, h) {
    const cell = mask.cell || 1;
    return assistOccupiedCells(mask, x / cell, y / cell, w / cell, h / cell) * cell * cell;
  }
  function assistOccupiedCells(mask, x, y, w, h) {
    const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y)),
      right = Math.min(mask.width, Math.ceil(x + w)), bottom = Math.min(mask.height, Math.ceil(y + h)),
      { sums, stride } = mask;
    if (right <= left || bottom <= top) return 0;
    return sums[bottom * stride + right] - sums[top * stride + right] - sums[bottom * stride + left] + sums[top * stride + left];
  }
  // Takes and returns screen pixels. The search itself runs over the mask's cells.
  function assistFindPlacement(mask, w, h, preferred, anchor, options = {}) {
    const cell = mask.cell || 1;
    if (cell === 1) return assistFindPlacementInCells(mask, w, h, preferred, anchor, options, 1);
    const shrink = box => box && { x:box.x / cell, y:box.y / cell, w:box.w / cell, h:box.h / cell },
      found = assistFindPlacementInCells(mask, w / cell, h / cell, { x:preferred.x / cell, y:preferred.y / cell }, shrink(anchor),
        { ...options, inkGap:(options.inkGap ?? 64) / cell, obstacles:(options.obstacles || []).map(shrink) }, cell);
    return { x:found.x * cell, y:found.y * cell };
  }
  function assistFindPlacementInCells(mask, w, h, preferred, anchor, options, cell) {
    const edge = 8 / cell, minY = Math.ceil((mask.minY || 8) / cell),
      maxX = Math.max(edge, Math.floor(mask.width - w - edge)),
      maxY = Math.max(minY, Math.floor(mask.height - h - 84 / cell)),
      origin = { x:Math.max(edge, Math.min(maxX, Math.round(preferred.x))), y:Math.max(minY, Math.min(maxY, Math.round(preferred.y))) },
      gap = 8 / cell, inkGap = options.inkGap ?? 64,
      nearInk = anchor ? { x:anchor.x - inkGap, y:anchor.y - inkGap, w:anchor.w + inkGap * 2, h:anchor.h + inkGap * 2 } : null;
    const overlayArea = (x, y, width, height) => (options.obstacles || []).reduce((area, box) => area
      + Math.max(0, Math.min(x + width, box.x + box.w) - Math.max(x, box.x))
        * Math.max(0, Math.min(y + height, box.y + box.h) - Math.max(y, box.y)), 0),
      score = (x, y) => [
      assistOccupiedCells(mask, x, y, w, h) + overlayArea(x, y, w, h),
      assistOccupiedCells(mask, x - gap, y - gap, w + gap * 2, h + gap * 2) + overlayArea(x - gap, y - gap, w + gap * 2, h + gap * 2),
      nearInk ? Math.max(0, Math.min(x + w, nearInk.x + nearInk.w) - Math.max(x, nearInk.x))
        * Math.max(0, Math.min(y + h, nearInk.y + nearInk.h) - Math.max(y, nearInk.y)) : 0,
      (x - origin.x) ** 2 + (y - origin.y) ** 2,
    ];
    const writingPenalty = (x, y) => anchor ? Math.max(0, inkGap - Math.max(
      anchor.x - x - w, x - anchor.x - anchor.w, anchor.y - y - h, y - anchor.y - anchor.h, 0)) : 0,
      ordered = (costs, x, y) => options.prioritizeInkGap ? [writingPenalty(x, y), costs[2], costs[0], costs[1], costs[3]] : costs,
      idealScore = costs => costs.slice(0, -1).every(cost => !cost);
    let best = origin, bestScore = ordered(score(origin.x, origin.y), origin.x, origin.y);
    if (idealScore(bestScore)) return best;
    // Search every cell-aligned position. Ink prompts protect the current
    // writing gap first; other surfaces prefer a complete content-free slot.
    // A crowded viewport still gets the least-obstructing visible fallback.
    const { sums, stride } = mask, spanW = Math.ceil(w), spanH = Math.ceil(h),
      rows = Array.from({ length:maxY - minY + 1 }, (_, index) => index + minY).sort((a, b) => Math.abs(a - origin.y) - Math.abs(b - origin.y));
    for (const y of rows) {
      const dy = (y - origin.y) ** 2,
        ideal = idealScore(bestScore), bestDistance = bestScore.at(-1);
      if (ideal && dy > bestDistance) continue;
      const radius = ideal ? Math.ceil(Math.sqrt(bestDistance - dy)) : maxX,
        minX = Math.max(edge, origin.x - radius), limitX = Math.min(maxX, origin.x + radius),
        top = y * stride, bottom = Math.min(mask.height, y + spanH) * stride,
        gapTop = Math.max(0, y - gap) * stride, gapBottom = Math.min(mask.height, y + spanH + gap) * stride,
        nearHeight = nearInk ? Math.max(0, Math.min(y + h, nearInk.y + nearInk.h) - Math.max(y, nearInk.y)) : 0;
      for (let x = minX; x <= limitX; x++) {
        const near = nearHeight ? Math.max(0, Math.min(x + w, nearInk.x + nearInk.w) - Math.max(x, nearInk.x)) * nearHeight : 0,
          penalty = options.prioritizeInkGap ? writingPenalty(x, y) : 0;
        if (options.prioritizeInkGap && (penalty > bestScore[0] || penalty === bestScore[0] && near > bestScore[1])) continue;
        const right = Math.min(mask.width, x + spanW),
          overlap = sums[bottom + right] - sums[top + right] - sums[bottom + x] + sums[top + x] + overlayArea(x, y, w, h);
        if (!options.prioritizeInkGap && overlap > bestScore[0]) continue;
        const leftGap = Math.max(0, x - gap), rightGap = Math.min(mask.width, right + gap),
          clearance = sums[gapBottom + rightGap] - sums[gapTop + rightGap] - sums[gapBottom + leftGap] + sums[gapTop + leftGap]
            + overlayArea(x - gap, y - gap, w + gap * 2, h + gap * 2);
        if (!options.prioritizeInkGap && overlap === bestScore[0] && clearance > bestScore[1]) continue;
        const distance = (x - origin.x) ** 2 + dy;
        const costs = ordered([overlap, clearance, near, distance], x, y);
        for (let index = 0; index < costs.length; index++) {
          if (costs[index] === bestScore[index]) continue;
          if (costs[index] < bestScore[index]) { best = { x, y }; bestScore = costs; }
          break;
        }
      }
    }
    return best;
  }
  // studio-shell.js reserves the open line panel's width on the right; the docked
  // shelf and its menu keep left of that strip instead of running under the panel.
  function assistDockRightInset(element) {
    const value = parseFloat(getComputedStyle(element).getPropertyValue("--pe-shell-right"));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  // Below 901 px studio-shell.js reserves nothing: the line panel lies over the
  // Canvas. Measure its left edge in Canvas coordinates so the floating shelf,
  // its actions and its menus stop at the panel at every width. A panel that
  // leaves too little Canvas keeps the shelf at a usable width instead.
  const ASSIST_CANVAS_MIN_WIDTH = 240;
  function assistFloatingRightInset() {
    const panel = document.querySelector("#projectLinesPanel");
    if (!panel || panel.hidden) return 0;
    const { rect, width, clientScaleX } = canvasViewportMetrics(), panelRect = panel.getBoundingClientRect();
    if (!width || !panelRect.width) return 0;
    const left = (panelRect.left - rect.left) * clientScaleX;
    return Math.max(0, Math.min(width - ASSIST_CANVAS_MIN_WIDTH, width - left));
  }
  function assistFloatingWidth() {
    return Math.max(0, canvasViewportMetrics().width - assistFloatingRightInset());
  }
  function assistFloatX(x, w, canvasWidth) {
    return Math.max(8, Math.min(canvasWidth - w - 8, x));
  }
  function fitDockedAssistMenu(bar) {
    const menu = bar.menu ? bar.element.querySelector(".assist-menu") : null;
    if (!menu) return;
    const style = runtimeElementStyle(bar.element, "assist-bar");
    // Measure from the CSS anchor, then move only when either viewport edge clips the menu.
    style?.setProperty("--assist-menu-shift", "0px");
    const rect = pageLayoutRect(menu);
    if (!rect) return;
    const viewport = Math.max(0, window.innerWidth / pageLayoutScale() - assistDockRightInset(bar.element)),
      left = Math.max(8, Math.min(viewport - rect.width - 8, rect.left)),
      shift = Math.round((left - rect.left) * 100) / 100;
    style?.setProperty("--assist-menu-shift", `${shift}px`);
  }
  function positionAssist() {
    const bar = smartSuggest.bar;
    if (!bar) return;
    // Suggest clicks hide their bar; Auto AI and ordinary Agent requests keep it.
    // Draft approval remains usable while Canvas AI waits for Keep or Reject.
    const hidden = assistRequestsHideBar() && bar.mode !== "result";
    bar.element.classList.toggle("is-request-hidden", hidden);
    bar.element.inert = hidden;
    const inAiBar = assistPlaceBar(bar);
    if (hidden) { bar.hovered = false; return; }
    // Rendering a late request/result must not reveal help under a moving pen.
    if (assistSyncWriting(bar)) return;
    fitAssistSuggestions(bar);
    if (inAiBar) { fitDockedAssistMenu(bar); return; }
    const { width, height } = canvasViewportMetrics(), canvasWidth = assistFloatingWidth(), element = bar.element,
      w = element.offsetWidth || 320, h = element.offsetHeight || 40, screen = assistScreenBox(bar.box), inkGap = ASSIST_INK_CLEARANCE_PX,
      docked = ["tools", "tool"].includes(bar.mode) && assistToolsButton && !assistToolsButton.hidden,
      toolbarRect = docked ? pageLayoutRect(assistToolsButton) : null,
      viewRect = docked ? pageLayoutRect(smartSuggestLayer) : null;
    let x, y;
    if (toolbarRect?.width && viewRect) {
      if (document.body.dataset.shellDockLayout === "left-rail") {
        x = toolbarRect.right - viewRect.left + 12;
        y = toolbarRect.top - viewRect.top + toolbarRect.height / 2 - h / 2;
      } else {
        x = toolbarRect.left - viewRect.left + toolbarRect.width / 2 - w / 2;
        y = toolbarRect.top - viewRect.top - h - 12;
      }
    } else if (!screen || screen.x > width || screen.y > height || screen.x + screen.w < 0 || screen.y + screen.h < 0) {
      // The ink is off-screen: dock the help above the bottom toolbar.
      x = (canvasWidth - w) / 2;
      y = height - h - 96;
    } else {
      // Start beside the ink's right edge to leave the next line's writing area clear.
      x = screen.x + screen.w;
      y = screen.y + screen.h + inkGap;
      if (y + h > height - 84) y = screen.y - h - inkGap;
      if (y < 8) y = Math.min(height - h - 84, screen.y + screen.h + inkGap);
    }
    // Stop at the free Canvas edge: the open line panel covers the rest.
    x = assistFloatX(x, w, canvasWidth);
    y = Math.max(8, Math.min(height - h - 8, y));
    if (!docked && bar.mode !== "hold") {
      const now = performance.now(), navigation = bar.navigation, previous = bar.placement,
        changed = navigation && (navigation.scale !== state.scale || navigation.panX !== state.panX || navigation.panY !== state.panY),
        navigating = Boolean(state.panGesture || state.touchGesture),
        until = changed || navigating ? now + ASSIST_NAVIGATION_SETTLE_MS : navigation?.until || 0;
      bar.navigation = { scale:state.scale, panX:state.panX, panY:state.panY, until };
      if (navigating || now < until) {
        // Keep the existing clear position attached to its world point. Do not
        // read pixels, allocate an occupancy table or search on a moving frame.
        // Wheel/trackpad navigation also uses this path without a pan gesture.
        if (previous && screen && screen.x <= width && screen.y <= height && screen.x + screen.w >= 0 && screen.y + screen.h >= 0) {
          x = assistFloatX((previous.x - previous.panX) * state.scale / previous.scale + state.panX, w, canvasWidth);
          y = Math.max(8, Math.min(height - h - 84, (previous.y - previous.panY) * state.scale / previous.scale + state.panY));
        }
      } else {
        const mask = assistContentMask(canvasWidth, height),
          anchorKey = JSON.stringify([bar.box, canvasWidth, height, state.scale, state.panX, state.panY]);
        if (previous?.mask === mask && previous.w === w && previous.h === h && previous.anchorKey === anchorKey) ({ x, y } = previous);
        else {
          const preferred = previous?.anchorKey === anchorKey ? previous : { x, y };
          ({ x, y } = assistFindPlacement(mask, w, h, preferred, screen,
            { inkGap, prioritizeInkGap:bar.mode === "suggest" && !bar.target?.selection }));
          bar.placement = { x, y, w, h, mask, anchorKey, scale:state.scale, panX:state.panX, panY:state.panY };
        }
      }
    }
    const style = runtimeElementStyle(element, "assist-bar");
    const roundedX = Math.round(x), roundedY = Math.round(y);
    if (bar.screenX !== roundedX) { style?.setProperty("--assist-x", `${roundedX}px`); bar.screenX = roundedX; }
    if (bar.screenY !== roundedY) { style?.setProperty("--assist-y", `${roundedY}px`); bar.screenY = roundedY; }
    // Reposition against the completed stroke before becoming visible again.
    assistSyncWriting(bar);
    if (bar.target?.selection && bar.menu) {
      const menu = element.querySelector(".assist-menu"), wrap = menu?.parentElement;
      if (menu && wrap) {
        const menuStyle = runtimeElementStyle(menu, "selection-assist-menu"),
          left = x + wrap.offsetLeft + wrap.offsetWidth - menu.offsetWidth,
          desired = assistFloatX(left, menu.offsetWidth, canvasWidth),
          above = y + wrap.offsetTop + wrap.offsetHeight + menu.offsetHeight + 8 > height;
        menuStyle?.setProperty("transform", `translateX(${desired - left}px)`);
        menuStyle?.setProperty("top", above ? "auto" : "calc(100% + 8px)");
        menuStyle?.setProperty("bottom", above ? "calc(100% + 8px)" : "auto");
      }
    }
  }
  // Keep the ranked actions and dismissal on one row. Overflow retains the
  // same action buttons and execution targets in More, in their ranked order.
  function fitAssistSuggestions(bar) {
    const layout = bar.suggestionLayout;
    if (bar.mode !== "suggest" || !layout) return;
    const { element } = bar, { buttons, ask, more, close } = layout,
      spark = element.querySelector(".assist-spark"),
      docked = element.classList.contains("in-ai-bar"),
      viewport = Math.max(0, canvasViewportMetrics().width - (docked ? assistDockRightInset(element) : assistFloatingRightInset())),
      // Below the AI bar, keep the attached shelf within the Canvas viewport.
      // Beside the left rail the shelf starts right of the AI pill, not under it.
      railInset = document.body.dataset.shellDockLayout === "left-rail" ? 88 : 24,
      width = docked ? Math.min(560, Math.max(0, viewport - railInset))
        : Math.min(640, Math.max(0, viewport - 16)),
      anchor = ask.parentElement === element ? ask : more,
      // Ask inside ⋯ takes no room on the bar, even with its box open.
      fixed = [spark, anchor === ask ? ask : null, more, close].map(control => control?.offsetWidth || 0),
      key = [docked, width, ...fixed].join(":");
    if (layout.key === key) return;
    if (!layout.widths) {
      // Measure every action on the bar itself, in ranked order.
      for (const button of buttons) element.insertBefore(button, anchor);
      layout.widths = buttons.map(button => button.getBoundingClientRect().width);
      const style = getComputedStyle(element);
      layout.inset = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
        .reduce((total, value) => total + (parseFloat(value) || 0), 0);
      layout.gap = parseFloat(style.columnGap) || 0;
    }
    const available = width - layout.inset, fixedWidth = fixed.reduce((sum, value) => sum + value, 0),
      minimum = anchor === ask && ask.querySelector("input") ? 0 : Math.min(1, buttons.length);
    let count = buttons.length;
    while (count > minimum && fixedWidth + layout.widths.slice(0, count).reduce((sum, value) => sum + value, 0)
      + layout.gap * (count + 3) > available) count--;
    const menu = more.querySelector(".assist-menu");
    for (let index = count - 1; index >= 0; index--) {
      if (buttons[index].parentElement !== element) element.insertBefore(buttons[index], buttons[index + 1]?.parentElement === element ? buttons[index + 1] : anchor);
    }
    for (let index = buttons.length - 1; index >= count; index--) {
      if (buttons[index].parentElement !== menu) menu.insertBefore(buttons[index], ask.parentElement === menu ? ask.nextSibling : menu.firstChild);
    }
    runtimeElementStyle(element, "assist-bar")?.setProperty("--assist-action-max-width", `${Math.max(40, available - fixedWidth - layout.gap * (count + 3))}px`);
    layout.key = key;
  }
  // On a wide Canvas, suggestions for new ink and their results dock in an
  // attached shelf directly beneath the Canvas AI bar, keeping model,
  // reasoning, Auto, colour and Favorites visible. Selections, shape tools,
  // allowance notices and narrow screens keep the floating bar beside the ink.
  function assistInAiBar(bar) {
    if (!assistAiBar || !bar || !["suggest", "working", "result", "followup"].includes(bar.mode)) return false;
    if (bar.target?.selection || bar.cluster?.selection || bar.element.classList.contains("has-access-notice")) return false;
    return document.body.dataset.theme === "studio" && Boolean(assistAiBarWide?.matches)
      && !(document.body.classList.contains("project-lines-panel-open") && !assistAiBarBesidePanel?.matches)
      && !assistAiBar.classList.contains("studio-auto-paused");
  }
  function assistPlaceBar(bar) {
    const docked = assistInAiBar(bar), parent = docked ? assistAiBar : smartSuggestLayer, layout = bar.suggestionLayout;
    if (bar.element.parentElement !== parent) {
      parent.insertBefore(bar.element, docked ? assistAiRun ?? null : null);
      bar.placement = null;
      bar.screenX = bar.screenY = null;
      if (layout) { layout.widths = null; layout.key = ""; }
    }
    bar.element.classList.toggle("in-ai-bar", docked);
    if (layout) {
      // Ask is the first row of ⋯ inside the AI bar.
      const menu = layout.more.querySelector(".assist-menu");
      if (docked && layout.ask.parentElement !== menu) { menu.prepend(layout.ask); layout.key = ""; }
      else if (!docked && layout.ask.parentElement !== bar.element) { bar.element.insertBefore(layout.ask, layout.more); layout.key = ""; }
    }
    return docked;
  }
  // AI results wait as a draft (ink/text) or as a pending Widget (graphs, prototypes).
  function assistAcceptResult() {
    if (state.pendingWidget) acceptPendingWidget();
    else if (state.pending) acceptPending();
  }
  function assistRejectResult() {
    if (state.pendingWidget) rejectPendingWidget();
    else if (state.pending) rejectPending();
  }
  function assistPendingBox() {
    const widget = state.pendingWidget;
    if (widget && [widget.x, widget.y, widget.w, widget.h].every(Number.isFinite)) return { x:widget.x, y:widget.y, w:widget.w, h:widget.h };
    const pending = state.pending;
    if (!pending) return null;
    try { return pending.items ? batchBounds(pending) : draftBounds(pending); } catch { return null; }
  }
  function assistUnion(a, b) {
    if (!a) return b;
    if (!b) return a;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w:Math.max(a.x + a.w, b.x + b.w) - x, h:Math.max(a.y + a.h, b.y + b.h) - y };
  }
  function assistFollowUpTarget(previous, fallbackBox, accept = false) {
    const box = assistUnion(previous?.box, previous?.resultBox) || fallbackBox;
    return { box, newBox:box, strokes:[], followUp:true, accept, previous };
  }
  function assistRequestOptions(target) {
    return {
      onResultCommitted:box => { target.resultBox = assistUnion(target.resultBox, box); },
    };
  }
  function assistFinishDrawingInk(target) {
    // A masked or moved selection may contain only part of a stroke. Its raster
    // is authoritative; the recent vector cache must not unmask excluded ink.
    if (!target || target.selection || target.widget) return null;
    const records = [...new Set([...(smartSuggest.strokes || []), ...(target.strokes || [])])]
      .filter(record => state.history.includes(record.historyEntry));
    return PenEchoFinishDrawing.sourceInk(records, target.box);
  }
  function assistSketchInk(target) {
    // Animate sketch rigs the user's actual strokes. A moved or region-only
    // lasso has no reliable vector source for the puppet animation.
    if (!target || target.widget || target.followUp) return null;
    let records = [...new Set([...(smartSuggest.strokes || []), ...(target.strokes || [])])]
        .filter(record => state.history.includes(record.historyEntry)),
      scope = target.box;
    const selection = target.selection;
    if (selection) {
      const original = selection.originalBox || selection.box, box = selection.box;
      if (selection.regionOnly || !original || !box || ["x", "y", "w", "h"].some(key => Math.abs(original[key] - box[key]) > 0.5)) return null;
      const path = selection.originalPath || selectionPathFor(selection);
      records = records.filter(record => record.points.every(point => SELECT.pointInPolygon(point, path)));
      scope = box;
    }
    return PenEchoSketchPuppet.sketchInk(records, scope);
  }
  function assistTrackAIResult(run, box, suggestion) {
    if (!smartSuggest.enabled || !smartSuggestActive() || run.isolatedSelection || run.onResultCommitted || !box) return;
    smartSuggestSyncDocument();
    const target = { box:{ ...box }, newBox:{ ...box }, strokes:[] }, id = suggestion || run.action;
    target.requestPromise = new Promise(resolve => { run.resolveAssistResult = resolve; });
    run.onResultCommitted = assistRequestOptions(target).onResultCommitted;
    renderAssist({ mode:"working", box, target, action:{ id }, label:SMART_SUGGEST.label(SMART_SUGGEST.actionById(id), state.language, { illustrationStyle:state.illustrationStyle }) || t("assistAsking") });
  }
