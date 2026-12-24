// Painting drafts and their buttons.
  function drawPending(p, context = ctx, options = null) {
    if (p.items) return drawPendingBatch(p, context, options);
    const ctx = context,
      b = draftBounds(p),
      progress = p.revealProgress ?? 1,
      logicalWidth = p.image.logicalWidth || p.image.width,
      logicalHeight = p.image.logicalHeight || p.image.height,
      rows = p.image.revealRows || [logicalWidth],
      rowHeight = p.image.revealRowHeight || logicalHeight,
      total = rows.reduce((sum, width) => sum + width, 0),
      distance = total * progress;
    let consumed = 0,
      current = 0,
      currentWidth = 0;
    while (current < rows.length && consumed + rows[current] < distance) {
      consumed += rows[current];
      current++;
    }
    if (current < rows.length) currentWidth = Math.max(0, distance - consumed);
    if (p.textCommand) drawTextDraftSurface(ctx, b);
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.beginPath();
    for (let row = 0; row < current; row++) ctx.rect(b.x, b.y + row * rowHeight * p.scaleY, b.w, rowHeight * p.scaleY);
    if (current < rows.length) ctx.rect(b.x, b.y + current * rowHeight * p.scaleY, currentWidth * p.scaleX, rowHeight * p.scaleY);
    ctx.clip();
    const imageWidth = logicalWidth * p.scaleX,
      imageHeight = logicalHeight * p.scaleY;
    if (p.animationScene) drawPendingAnimation(ctx, p.animationScene, p.animationPlayback ||= createAnimationPlayback(), b);
    else ctx.drawImage(p.image, b.x, b.y, imageWidth, imageHeight);
    ctx.restore();
    if (options?.chrome === false) return;
    if (progress < 1) {
      const tipX = b.x + currentWidth * p.scaleX,
        tipY = b.y + Math.min(current, rows.length - 1) * rowHeight * p.scaleY + rowHeight * p.scaleY * 0.72,
        unit = 1 / state.scale;
      ctx.save();
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 2 * unit;
      ctx.lineCap = "round";
      ctx.shadowColor = "#60a5fa";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(tipX - 7 * unit, tipY + 5 * unit);
      ctx.lineTo(tipX + 2 * unit, tipY - 4 * unit);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const chromeVisible = !p.animationScene || pendingAnimationChromeVisible(p);
    if (!chromeVisible) return;
    const s = 14 / state.scale;
    ctx.save();
    ctx.strokeStyle = state.paint?.muted || "#6b7280";
    ctx.lineWidth = 1.8 / state.scale;
    ctx.lineCap = "round";
    ctx.beginPath();
    drawResizeHandle(ctx, b, s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(b.x + b.w + s * 0.08, b.y + b.h / 2 - s * 0.48);
    ctx.lineTo(b.x + b.w + s * 0.08, b.y + b.h / 2 + s * 0.48);
    ctx.moveTo(b.x + b.w / 2 - s * 0.48, b.y + b.h + s * 0.08);
    ctx.lineTo(b.x + b.w / 2 + s * 0.48, b.y + b.h + s * 0.08);
    ctx.stroke();
    ctx.restore();
  }
  function drawPendingBatch(p, context = ctx, options = null) {
    const ctx = context,
      batch = batchBounds(p),
      unit = 1 / state.scale,
      s = 14 * unit,
      entries = p.items.map((item, index) => ({ item, index, box: pendingItemBounds(item), chromeVisible: !item.animationScene || pendingAnimationChromeVisible(p, index) })),
      selectedEntry = entries.find(({ index }) => index === p.selectedIndex),
      batchChromeVisible = !selectedEntry?.item.animationScene || selectedEntry.chromeVisible;
    for (const { item, index, box } of entries) {
      if (item.textCommand) drawTextDraftSurface(ctx, box, index === p.selectedIndex);
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      if (item.erase) {
        ctx.globalAlpha = 0.18;
        ctx.drawImage(item.image, box.x, box.y, box.w, box.h);
      } else if (item.animationScene) drawPendingAnimation(ctx, item.animationScene, item.animationPlayback ||= createAnimationPlayback(), box);
      else if (item.textCommand) {
        const imageWidth = (item.image.logicalWidth || item.image.width) * item.scaleX,
          imageHeight = (item.image.logicalHeight || item.image.height) * item.scaleY;
        ctx.drawImage(item.image, box.x, box.y, imageWidth, imageHeight);
      } else ctx.drawImage(item.image, box.x, box.y, box.w, box.h);
      ctx.restore();
    }
    if (options?.chrome === false) return;
    ctx.save();
    ctx.strokeStyle = state.paint?.muted || "#6b7280";
    ctx.lineWidth = 1.8 * unit;
    ctx.lineCap = "round";
    if (selectedEntry?.chromeVisible) {
      const selectedBox = selectedEntry.box;
      ctx.beginPath();
      drawResizeHandle(ctx, selectedBox, s);
      ctx.moveTo(selectedBox.x + selectedBox.w + s * 0.08, selectedBox.y + selectedBox.h / 2 - s * 0.48);
      ctx.lineTo(selectedBox.x + selectedBox.w + s * 0.08, selectedBox.y + selectedBox.h / 2 + s * 0.48);
      ctx.moveTo(selectedBox.x + selectedBox.w / 2 - s * 0.48, selectedBox.y + selectedBox.h + s * 0.08);
      ctx.lineTo(selectedBox.x + selectedBox.w / 2 + s * 0.48, selectedBox.y + selectedBox.h + s * 0.08);
      ctx.stroke();
    }
    ctx.restore();
    if (p.items.length > 1 && batchChromeVisible) {
      ctx.save();
      ctx.strokeStyle = state.paint?.muted || "#6b7280";
      ctx.lineWidth = 1.8 * unit;
      ctx.lineCap = "round";
      ctx.beginPath();
      drawResizeHandle(ctx, batch, s);
      ctx.stroke();
      ctx.restore();
    }
  }
  function drawPendingAnimation(context, scene, playback, box, now = performance.now()) {
    context.save();
    context.translate(box.x, box.y);
    context.scale(box.w / scene.w, box.h / scene.h);
    ANIMATION.render(context, scene, playbackPlayhead(scene, playback, now));
    context.restore();
  }
  function draftActionPoints(box, s, includeCopy = false, single = false) {
    const prefix = single ? "" : "item-",
      radius = s * 0.54,
      clampX = (value) => Math.max(radius, Math.min(SIZE - radius, value)),
      aboveY = box.y - s * 0.74,
      actionY = aboveY - radius >= 0 ? aboveY : Math.min(SIZE - radius, box.y + radius + s * 0.18),
      actions = {
        [prefix + "cancel"]: { x: clampX(box.x - s * 0.62), y: actionY },
        [prefix + "accept"]: { x: clampX(box.x + box.w + s * 0.62), y: actionY },
      };
    if (includeCopy) actions[prefix + "copy"] = { x: clampX(box.x + box.w / 2), y: actionY };
    return actions;
  }
  function drawDraftActions(context, box, s, includeCopy = false, single = false) {
    const actions = draftActionPoints(box, s, includeCopy, single),
      radius = s * 0.54;
    context.save();
    context.lineCap = context.lineJoin = "round";
    for (const [action, point] of Object.entries(actions)) {
      const kind = action.replace(/^item-/, ""),
        accent = kind === "cancel" ? "#fb7185" : kind === "accept" ? "#4ade80" : "#60a5fa";
      context.fillStyle = "#111827f2";
      context.strokeStyle = "#ffffffd9";
      context.lineWidth = 1.15 / state.scale;
      context.shadowColor = "#00000066";
      context.shadowBlur = 5 / state.scale;
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.shadowBlur = 0;
      context.strokeStyle = accent;
      context.lineWidth = 1.75 / state.scale;
      context.beginPath();
      if (kind === "cancel") {
        context.moveTo(point.x - radius * 0.34, point.y - radius * 0.34);
        context.lineTo(point.x + radius * 0.34, point.y + radius * 0.34);
        context.moveTo(point.x + radius * 0.34, point.y - radius * 0.34);
        context.lineTo(point.x - radius * 0.34, point.y + radius * 0.34);
      } else if (kind === "accept") {
        context.moveTo(point.x - radius * 0.42, point.y);
        context.lineTo(point.x - radius * 0.1, point.y + radius * 0.3);
        context.lineTo(point.x + radius * 0.46, point.y - radius * 0.38);
      } else {
        const size = radius * 0.72,
          offset = radius * 0.2,
          corner = radius * 0.12;
        if (typeof context.roundRect === "function") context.roundRect(point.x - size / 2 - offset, point.y - size / 2 + offset, size, size, corner);
        else context.rect(point.x - size / 2 - offset, point.y - size / 2 + offset, size, size);
        context.stroke();
        context.beginPath();
        if (typeof context.roundRect === "function") context.roundRect(point.x - size / 2 + offset, point.y - size / 2 - offset, size, size, corner);
        else context.rect(point.x - size / 2 + offset, point.y - size / 2 - offset, size, size);
      }
      context.stroke();
    }
    context.restore();
  }
  function drawResizeHandle(context, b, s) {
    context.moveTo(b.x + b.w - s * 0.52, b.y + b.h);
    context.lineTo(b.x + b.w, b.y + b.h - s * 0.52);
    context.moveTo(b.x + b.w - s * 0.28, b.y + b.h);
    context.lineTo(b.x + b.w, b.y + b.h - s * 0.28);
  }
  function drawMoveHandle(context, b, s, selected) {
    const x = b.x + b.w / 2,
      y = b.y - s * 0.46,
      radius = s * 0.34;
    context.save();
    context.fillStyle = selected ? "#eef8ff" : "#eef8ffcc";
    context.strokeStyle = selected ? "#2679b8" : "#72b7e5";
    context.lineWidth = 1.5 / state.scale;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
    context.stroke();
    context.beginPath();
    context.moveTo(x - radius * 0.55, y);
    context.lineTo(x + radius * 0.55, y);
    context.moveTo(x, y - radius * 0.55);
    context.lineTo(x, y + radius * 0.55);
    context.stroke();
    context.restore();
  }
  function pendingHit(p, e, moveOnly = false) {
    const q = clientPoint(e),
      b = draftBounds(p),
      s = 14 / state.scale;
    if (p.items) {
      const actionRadius = e.pointerType === "touch" ? 22 / state.scale : Math.max(s * 0.8, 9 / state.scale),
        handleRadius = Math.max(s * 0.72, 8 / state.scale),
        selectedControlZ = p.items.length * 10 + 50,
        controls = [],
        addControl = (hit, point, radius, itemIndex, z) => {
          const distance = Math.hypot(q.x - point.x, q.y - point.y);
          if (distance <= radius) controls.push({ hit, itemIndex, distance, z });
        };
      const selected = p.items[p.selectedIndex],
        selectedChromeVisible = !selected?.animationScene || pendingAnimationChromeVisible(p, p.selectedIndex),
        batchChromeVisible = !selected?.animationScene || selectedChromeVisible;
      if (p.items.length > 1 && !moveOnly && batchChromeVisible)
        addControl("batch-resize", { x: b.x + b.w, y: b.y + b.h }, Math.max(handleRadius, (e.pointerType === "touch" ? 16 : 10) / state.scale), null, p.items.length * 10 + 100);
      if (selected && !moveOnly && selectedChromeVisible) {
        const box = pendingItemBounds(selected),
          handles = [
            { hit: "resize", point: { x: box.x + box.w, y: box.y + box.h } },
            { hit: "width", point: { x: box.x + box.w + s * 0.08, y: box.y + box.h / 2 } },
            { hit: "height", point: { x: box.x + box.w / 2, y: box.y + box.h + s * 0.08 } },
          ];
        handles.forEach((handle, index) => addControl(handle.hit, handle.point, handleRadius, p.selectedIndex, selectedControlZ + 20 + index));
      }
      for (let index = p.items.length - 1; index >= 0; index--) {
        const item = p.items[index],
          box = pendingItemBounds(item),
          controlZ = index === p.selectedIndex ? selectedControlZ : index * 10;
        if (!moveOnly && (!item.animationScene || pendingAnimationChromeVisible(p, index))) Object.entries(draftActionPoints(box, s, pendingCopyable(item))).forEach(([hit, point], actionIndex) => addControl(hit, point, actionRadius, index, controlZ + 2 + actionIndex));
      }
      controls.sort((a, b) => a.distance - b.distance || b.z - a.z);
      if (controls[0]) return { hit: controls[0].hit, itemIndex: controls[0].itemIndex };
      if (p.items.length > 1 && batchChromeVisible) {
        const frameOuter = (e.pointerType === "touch" ? 16 : 10) / state.scale,
          frameInner = (e.pointerType === "touch" ? 6 : 4) / state.scale,
          right = b.x + b.w,
          bottom = b.y + b.h,
          insetX = Math.min(frameInner, b.w / 4),
          insetY = Math.min(frameInner, b.h / 4),
          insideOuter = q.x >= b.x - frameOuter && q.x <= right + frameOuter && q.y >= b.y - frameOuter && q.y <= bottom + frameOuter,
          insideInset = q.x > b.x + insetX && q.x < right - insetX && q.y > b.y + insetY && q.y < bottom - insetY,
          nearFrame =
            insideOuter && !insideInset;
        if (nearFrame) return { hit: "batch-move", itemIndex: null };
      }
      for (let index = p.items.length - 1; index >= 0; index--) {
        const box = pendingItemBounds(p.items[index]);
        if (q.x >= box.x && q.x <= box.x + box.w && q.y >= box.y && q.y <= box.y + box.h) return { hit: "move", itemIndex: index };
      }
      if (p.items.length > 1 && q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h) return { hit: "batch-move", itemIndex: null };
      return null;
    }
    if (moveOnly) return q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h ? "move" : null;
    if (p.animationScene && !pendingAnimationChromeVisible(p)) return q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h ? "move" : null;
    const points = {
        ...draftActionPoints(b, s, pendingCopyable(p), true),
        resize: { x: b.x + b.w, y: b.y + b.h },
      };
    points.width = { x: b.x + b.w + s * 0.08, y: b.y + b.h / 2 };
    points.height = { x: b.x + b.w / 2, y: b.y + b.h + s * 0.08 };
    const nearest = Object.entries(points)
      .map(([name, point]) => ({ name, distance: Math.hypot(q.x - point.x, q.y - point.y) }))
      .filter((control) => control.distance <= Math.max(s * 1.8, 18 / state.scale))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest) return nearest.name;
    return q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h ? "move" : null;
  }
  function pendingTextTarget(p, itemIndex = null) {
    if (!p) return null;
    if (!p.items) return itemIndex == null ? p : null;
    return Number.isInteger(itemIndex) ? p.items[itemIndex] || null : null;
  }
