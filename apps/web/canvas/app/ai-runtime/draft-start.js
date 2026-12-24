// Starting drafts, one or several.
  function appendPendingItems(p, items, revision, meta, resolve) {
    if (!p.items) {
      p.items = [pendingSingleItem(p)];
      p.selectedIndex = 0;
      p.revealProgress = 1;
    }
    const firstAddedIndex = p.items.length,
      additions = items.map((item) => ({ ...item, x: item.erase ? item.bounds.x : item.x, y: item.erase ? item.bounds.y : item.y, scaleX: item.scaleX || 1, scaleY: item.scaleY || 1, animationPlayback: item.animationScene ? item.animationPlayback || createAnimationPlayback() : null })),
      addedAnimationIndex = additions.findIndex((item) => item.animationScene);
    p.items.push(...additions);
    if (addedAnimationIndex >= 0) p.selectedIndex = firstAddedIndex + addedAnimationIndex;
    if (!p.selection && state.activeAI?.isolatedSelection) p.selection = state.activeAI.selection || null;
    if (state.activeAI?.isolatedSelection) p.isolatedSelection = true;
    p.latestUserRevision = state.userRevision;
    if (!p.isolatedSelection) {
      p.latestBox = state.activeAI?.dirtySnapshot || state.lastUserBox || p.latestBox;
      p.hotspotEnd = state.hotspotTrail.at(-1) || p.hotspotEnd;
    }
    p.meta = meta || p.meta;
    p.revision = revision;
    queuePendingResolve(p, resolve);
    updateBatchActions();
    setStatusKey("batchDraftReady");
    render();
    requestAnimationLayerRender();
    if (pendingAnimationControlTarget()) showAnimationControls();
    releaseSelectionAITransformLock();
  }
  function startPending(image, x, y, revision, meta, command, plotBlob = null) {
    return new Promise((resolve) => {
      enterAIDraftHandMode();
      const textCommand = command.tool === "write_text" ? { ...command } : null,
        animationScene = command.tool === "animate_scene" ? command : null,
        copyText = copyTextForCommand(command),
        layoutWidth = textCommand ? command.maxWidth : image.logicalWidth || image.width,
        layoutHeight = image.logicalHeight || image.height;
      if (state.pending) {
        appendPendingItems(state.pending, [{ command: { ...command }, image, textCommand, animationScene, copyText, plotBlob, x, y, layoutWidth, layoutHeight }], revision, meta, resolve);
        return;
      }
      const rows = image.revealRows || [image.logicalWidth || image.width],
        distance = rows.reduce((sum, width) => sum + width, 0),
        duration = Math.max(900, Math.min(6200, distance * 0.7));
      state.pending = {
        command: { ...command },
        image,
        x,
        y,
        scaleX: 1,
        scaleY: 1,
        textCommand,
        copyText,
        plotBlob,
        animationScene,
        animationPlayback: animationScene ? createAnimationPlayback() : null,
        layoutWidth,
        layoutHeight,
        heightLocked: false,
        revealProgress: animationScene ? 1 : 0,
        revision,
        recognitionGeneration:state.recognitionGeneration,
        meta,
        isolatedSelection: Boolean(state.activeAI?.isolatedSelection),
        selection: state.activeAI?.isolatedSelection ? state.activeAI.selection || null : null,
        resolves: [resolve],
      };
      releaseSelectionAITransformLock();
      updateBatchActions();
      const p = state.pending,
        started = performance.now();
      if (animationScene) {
        setStatusKey("draftReady");
        render();
        showAnimationControls();
        requestAnimationLayerRender();
        return;
      }
      function step(now) {
        if (!state.pending || state.pending !== p) return;
        p.revealProgress = Math.min(1, (now - started) / duration);
        render();
        if (p.revealProgress < 1) requestAnimationFrame(step);
        else setStatusKey("draftReady");
      }
      requestAnimationFrame(step);
    });
  }
  function startPendingBatch(items, revision, meta) {
    return new Promise((resolve) => {
      enterAIDraftHandMode();
      if (state.pending) {
        appendPendingItems(state.pending, items, revision, meta, resolve);
        return;
      }
      state.pending = {
        items: items.map((item) => ({ ...item, x: item.erase ? item.bounds.x : item.x, y: item.erase ? item.bounds.y : item.y, scaleX: 1, scaleY: 1, animationPlayback: item.animationScene ? item.animationPlayback || createAnimationPlayback() : null })),
        selectedIndex: Math.max(0, items.findIndex((item) => item.animationScene)),
        revealProgress: 1,
        revision,
        recognitionGeneration:state.recognitionGeneration,
        meta,
        isolatedSelection: Boolean(state.activeAI?.isolatedSelection),
        selection: state.activeAI?.isolatedSelection ? state.activeAI.selection || null : null,
        latestBox: state.activeAI?.isolatedSelection ? null : state.activeAI?.dirtySnapshot || state.lastUserBox,
        hotspotEnd: state.activeAI?.isolatedSelection ? null : state.hotspotTrail.at(-1) || null,
        resolves: [resolve],
      };
      releaseSelectionAITransformLock();
      updateBatchActions();
      setStatusKey("batchDraftReady");
      render();
      requestAnimationLayerRender();
      if (pendingAnimationControlTarget()) showAnimationControls();
    });
  }
  function commitPendingBatch(p) {
    for (const item of p.items) commitPendingItem(item);
  }
  function addPendingPlotImage(item, box = pendingItemBounds(item)) {
    const expression = typeof item?.command?.expression === "string" ? item.command.expression.trim() : "";
    if (!expression || !(item.plotBlob instanceof Blob) || state.images.length >= MAX_VISIBLE_IMAGES) throw Error("Plot object could not be committed");
    recordImagesBefore();
    const record = imageRecord({
      image:item.image,
      blob:item.plotBlob,
      x:box.x,
      y:box.y,
      w:box.w,
      h:box.h,
      naturalW:item.image.width,
      naturalH:item.image.height,
      sourceName:"",
      plotExpression:expression,
    });
    if (!record) throw Error("Plot object could not be committed");
    state.images.push(record);
    return record;
  }
  function commitPendingItem(item) {
    const box = pendingItemBounds(item);
    if (item.erase) eraseWithMask(item.image, box.x, box.y, box.w, box.h);
    else if (item.textCommand) blitClipped(item.image, item.x, item.y, (item.image.logicalWidth || item.image.width) * item.scaleX, (item.image.logicalHeight || item.image.height) * item.scaleY, box.w, box.h);
    else if (item.animationScene) addAnimation(item.animationScene, box, item.animationPlayback);
    else if (item.command?.tool === "plot_function") addPendingPlotImage(item, box);
    else blitSized(item.image, box.x, box.y, (item.image.logicalWidth || item.image.width) * item.scaleX, (item.image.logicalHeight || item.image.height) * item.scaleY);
    state.activeAI?.onResultCommitted?.(box);
  }
  function armPendingCopy(e, hit, itemIndex = null) {
    const pending = state.pending;
    if (!pending) return false;
    state.pendingGesture = {
      id: e.pointerId,
      hit,
      itemIndex,
      pending,
      armed: true,
      copy: true,
    };
    return true;
  }
  function pendingCopyMatches(gesture, event) {
    const pending = state.pending;
    if (!gesture?.copy || pending !== gesture.pending) return false;
    const result = pendingHit(pending, event, pending.revealProgress < 1),
      hit = typeof result === "string" ? result : result?.hit,
      itemIndex = result && typeof result === "object" ? result.itemIndex : null;
    return hit === gesture.hit && itemIndex === gesture.itemIndex;
  }
  function finishPendingCopy(event) {
    const gesture = state.pendingGesture;
    if (!gesture?.copy || gesture.id !== event.pointerId) return false;
    const shouldCopy = event.type !== "pointercancel" && gesture.armed && pendingCopyMatches(gesture, event);
    state.pendingGesture = null;
    resetCanvasCursor();
    if (shouldCopy) void copyPendingText(gesture.itemIndex);
    return true;
  }
  function beginPendingGesture(e, hit, itemIndex = null) {
    const p = state.pending,
      q = clientPoint(e);
    if (p.items && itemIndex != null) {
      p.selectedIndex = itemIndex;
      if (p.items[itemIndex]?.animationScene) showAnimationControls();
      else hideAnimationControls();
    } else if (!p.items && p.animationScene) showAnimationControls();
    const gesture = {
      id: e.pointerId,
      hit,
      itemIndex,
      last: q,
      armed: true,
      startX: q.x,
      startY: q.y,
    };
    if (p.items && (hit === "batch-move" || hit === "batch-resize")) {
      gesture.batchStartBounds = batchBounds(p);
      gesture.itemStarts = p.items.map((item) => ({ x: item.x, y: item.y, scaleX: item.scaleX, scaleY: item.scaleY }));
    }
    state.pendingGesture = gesture;
    setCanvasCursor(hit === "resize" || hit === "batch-resize" ? "nwse-resize" : hit === "width" ? "ew-resize" : hit === "height" ? "ns-resize" : "grabbing");
    render();
  }
  function resizePendingBatchItems(items, startBox, itemStarts, point, minimum, limit) {
    const target = SELECT.resizeBox(startBox, point, minimum, limit),
      scale = startBox.w > 0 ? target.w / startBox.w : startBox.h > 0 ? target.h / startBox.h : 1;
    items.forEach((item, index) => {
      const start = itemStarts[index];
      if (!start) return;
      item.x = startBox.x + (start.x - startBox.x) * scale;
      item.y = startBox.y + (start.y - startBox.y) * scale;
      item.scaleX = start.scaleX * scale;
      item.scaleY = start.scaleY * scale;
    });
    return target;
  }
  function updatePendingGesture(e) {
    const g = state.pendingGesture,
      p = state.pending;
    if (!g || !p || g.id !== e.pointerId) return false;
    if (g.copy) {
      g.armed = pendingCopyMatches(g, e);
      return true;
    }
    const q = clientPoint(e);
    if (p.items) {
      if (g.hit === "batch-move") {
        if (g.armed) {
          const box = g.batchStartBounds,
            dx = Math.max(-box.x, Math.min(SIZE - box.x - box.w, q.x - g.startX)),
            dy = Math.max(-box.y, Math.min(SIZE - box.y - box.h, q.y - g.startY));
          p.items.forEach((item, index) => {
            item.x = g.itemStarts[index].x + dx;
            item.y = g.itemStarts[index].y + dy;
          });
        }
        g.last = q;
        if (g.armed) render();
        return true;
      }
      if (g.hit === "batch-resize") {
        if (g.armed) resizePendingBatchItems(p.items, g.batchStartBounds, g.itemStarts, q, 40, SIZE);
        g.last = q;
        if (g.armed) render();
        return true;
      }
      const item = p.items[g.itemIndex],
        box = item ? pendingItemBounds(item) : null;
      if (!item || !box) return false;
      if (g.hit === "move" && g.armed) {
        item.x = Math.max(0, Math.min(SIZE - box.w, item.x + q.x - g.last.x));
        item.y = Math.max(0, Math.min(SIZE - box.h, item.y + q.y - g.last.y));
      } else if (g.hit === "resize" && g.armed) {
        const baseWidth = box.w / item.scaleX,
          baseHeight = box.h / item.scaleY,
          minimum = Math.max(40 / baseWidth, 40 / baseHeight),
          maximum = Math.min((SIZE - item.x) / baseWidth, (SIZE - item.y) / baseHeight),
          next = Math.max(minimum, Math.min(maximum, Math.max((q.x - item.x) / baseWidth, (q.y - item.y) / baseHeight)));
        item.scaleX = item.scaleY = next;
      } else if (g.hit === "width" && g.armed) {
        if (item.textCommand) {
          const layoutWidth=Math.max(item.textCommand.fontSize,Math.min((SIZE-item.x)/item.scaleX,(q.x-item.x)/item.scaleX));
          item.layoutWidth=layoutWidth;
          item.image=textImage(item.textCommand.text,item.textCommand.fontSize,item.textCommand.color,item.layoutWidth,item.textCommand.lineHeight);
          if(!item.heightLocked)item.layoutHeight=item.image.logicalHeight||item.image.height;
        } else {
          const baseWidth = box.w / item.scaleX;
          item.scaleX = Math.max(40 / baseWidth, Math.min((SIZE - item.x) / baseWidth, (q.x - item.x) / baseWidth));
        }
      } else if (g.hit === "height" && g.armed) {
        if (item.textCommand) {
          item.layoutHeight = Math.max(item.textCommand.fontSize * item.textCommand.lineHeight + 8, Math.min((SIZE - item.y) / item.scaleY, (q.y - item.y) / item.scaleY));
          item.heightLocked = true;
        } else {
          const baseHeight = box.h / item.scaleY;
          item.scaleY = Math.max(40 / baseHeight, Math.min((SIZE - item.y) / baseHeight, (q.y - item.y) / baseHeight));
        }
      }
      g.last = q;
      if (g.armed) render();
      return true;
    }
    if (g.hit === "move" && g.armed) {
      const b = draftBounds(p);
      p.x = Math.max(0, Math.min(SIZE - b.w, p.x + q.x - g.last.x));
      p.y = Math.max(0, Math.min(SIZE - b.h, p.y + q.y - g.last.y));
    } else if (g.hit === "resize" && g.armed) {
      const minimum = 40,
        baseWidth = p.textCommand ? p.layoutWidth : p.image.logicalWidth || p.image.width,
        baseHeight = p.textCommand ? p.layoutHeight : p.image.logicalHeight || p.image.height,
        ratio = Math.max(minimum / baseWidth, minimum / baseHeight),
        maxScale = Math.max(ratio, Math.min((SIZE - p.x) / baseWidth, (SIZE - p.y) / baseHeight)),
        next = Math.max(ratio, Math.min(maxScale, Math.max((q.x - p.x) / baseWidth, (q.y - p.y) / baseHeight)));
      p.scaleX = p.scaleY = next;
    } else if (g.hit === "width" && g.armed) {
      if (p.textCommand) {
        const layoutWidth=Math.max(p.textCommand.fontSize,Math.min((SIZE-p.x)/p.scaleX,(q.x-p.x)/p.scaleX));
        p.layoutWidth=layoutWidth;
        p.image=textImage(p.textCommand.text,p.textCommand.fontSize,p.textCommand.color,p.layoutWidth,p.textCommand.lineHeight);
        if(!p.heightLocked)p.layoutHeight=p.image.logicalHeight||p.image.height;
      } else {
        const baseWidth = draftBounds(p).w / p.scaleX;
        p.scaleX = Math.max(40 / baseWidth, Math.min((SIZE - p.x) / baseWidth, (q.x - p.x) / baseWidth));
      }
    } else if (g.hit === "height" && g.armed) {
      if (p.textCommand) {
        p.layoutHeight = Math.max(p.textCommand.fontSize * p.textCommand.lineHeight + 8, Math.min((SIZE - p.y) / p.scaleY, (q.y - p.y) / p.scaleY));
        p.heightLocked = true;
      } else {
        const baseHeight = draftBounds(p).h / p.scaleY;
        p.scaleY = Math.max(40 / baseHeight, Math.min((SIZE - p.y) / baseHeight, (q.y - p.y) / baseHeight));
      }
    }
    g.last = q;
    if (g.armed) render();
    return true;
  }
  function eraseRect(x, y, w, h) {
    invalidateSharpOverlays({ x, y, w, h });
    forTiles(
      x,
      y,
      w,
      h,
      (t, tx, ty) => {
        recordBefore(tx, ty);
        t.getContext("2d").clearRect(x - tx * TILE, y - ty * TILE, w, h);
        state.inkBounds.delete(key(tx, ty));
      },
      false,
    );
  }
  function eraseMask(c, bounds) {
    const image = offscreen(Math.max(1, bounds.w), Math.max(1, bounds.h)),
      context = image.getContext("2d");
    context.fillStyle = "#dc2626";
    context.strokeStyle = "#dc2626";
    if (c.mode === "path") {
      context.lineWidth = c.size;
      context.lineCap = context.lineJoin = "round";
      context.beginPath();
      c.points.forEach(([x, y], index) => {
        const px = x - bounds.x,
          py = y - bounds.y;
        if (index) context.lineTo(px, py);
        else context.moveTo(px, py);
      });
      if (c.points.length === 1) context.lineTo(c.points[0][0] - bounds.x + 0.01, c.points[0][1] - bounds.y + 0.01);
      context.stroke();
    } else context.fillRect(0, 0, image.width, image.height);
    return image;
  }
  function eraseWithMask(image, x, y, w, h) {
    invalidateSharpOverlays({ x, y, w, h });
    forTiles(
      x,
      y,
      w,
      h,
      (canvas, tx, ty) => {
        recordBefore(tx, ty);
        const context = canvas.getContext("2d");
        context.save();
        context.globalCompositeOperation = "destination-out";
        context.drawImage(image, x - tx * TILE, y - ty * TILE, w, h);
        context.restore();
        state.inkBounds.delete(key(tx, ty));
      },
      false,
    );
  }
  function eraseBounds(c) {
    if (c.mode !== "path") return { x: c.x, y: c.y, w: c.w, h: c.h };
    const xs = c.points.map((p) => p[0]),
      ys = c.points.map((p) => p[1]),
      pad = c.size / 2;
    return {
      x: Math.max(0, Math.min(...xs) - pad),
      y: Math.max(0, Math.min(...ys) - pad),
      w: Math.min(SIZE, Math.max(...xs) + pad) - Math.max(0, Math.min(...xs) - pad),
      h: Math.min(SIZE, Math.max(...ys) + pad) - Math.max(0, Math.min(...ys) - pad),
    };
  }
  async function previewErase(c, revision) {
    const b = eraseBounds(c);
    for (let i = 1; i <= 12; i++) {
      checkAI(revision);
      render();
      ctx.save();
      ctx.translate(state.panX, state.panY);
      ctx.scale(state.scale, state.scale);
      ctx.fillStyle = "rgba(220,38,38,.16)";
      ctx.fillRect(b.x, b.y, (b.w * i) / 12, b.h);
      ctx.restore();
      await wait(22);
    }
  }
  function commitErasePath(c) {
    const pts = c.points.map(([x, y]) => ({ x, y }));
    if (pts.length === 1) pts.push({ ...pts[0] });
    for (let i = 1; i < pts.length; i++) stroke(pts[i - 1], pts[i], true, c.size, false);
  }
