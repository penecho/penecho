// Keeping, copying and moving a draft.
  function fallbackCopyText(text) {
    const field = document.createElement("textarea"),
      activeElement = document.activeElement,
      selection = document.getSelection();
    const ranges = [];
    try {
      for (let index = 0; selection && index < selection.rangeCount; index++) ranges.push(selection.getRangeAt(index).cloneRange());
    } catch {}
    field.className = "clipboard-copy-fallback";
    field.value = text;
    field.setAttribute("readonly", "");
    field.setAttribute("tabindex", "-1");
    field.setAttribute("aria-hidden", "true");
    document.body.append(field);
    try {
      field.focus({ preventScroll: true });
    } catch {
      field.focus();
    }
    field.select();
    field.setSelectionRange(0, field.value.length);
    let copied = false;
    try {
      copied = Boolean(document.execCommand?.("copy"));
    } catch {}
    field.remove();
    try {
      activeElement?.focus?.({ preventScroll: true });
    } catch {}
    try {
      selection?.removeAllRanges();
      for (const range of ranges) selection?.addRange(range);
    } catch {}
    return copied;
  }
  async function writeClipboardText(text) {
    // Keep the synchronous fallback inside the trusted pointer event. This is
    // required for LAN HTTP and embedded browsers, and avoids losing transient
    // user activation while waiting for an asynchronous Clipboard API failure.
    if (fallbackCopyText(text)) return true;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      debug("clipboard-copy-failed", {
        name: error?.name || "UnknownError",
        secureContext: Boolean(window.isSecureContext),
        focused: Boolean(document.hasFocus?.()),
      });
    }
    return false;
  }
  async function copyPendingText(itemIndex = null) {
    const pending = state.pending,
      target = pendingTextTarget(pending, itemIndex),
      text = pendingCopyValue(target);
    if (typeof text !== "string") return false;
    const generation = ++state.copyGeneration,
      stillPending = () => state.copyGeneration === generation && state.pending === pending && (pending?.items ? pending.items.includes(target) : target === pending);
    setStatusKey("copyText");
    const copied = await writeClipboardText(text);
    if (!stillPending()) return copied;
    if (!copied) {
      setStatusKey("textCopyFailed");
      return false;
    }
    setStatusKey("textCopied");
    setTimeout(() => {
      if (!stillPending()) return;
      if (state.statusKey === "textCopied") setStatusKey(state.pending?.items ? "batchDraftReady" : state.pending ? "draftReady" : "ready");
    }, COPY_STATUS_MS + 30);
    return true;
  }
  function acceptPending(options) {
    options ||= {};
    const restoreMode = options?.restoreMode !== false;
    const p = state.pending;
    if (!p) return;
    const pendingBefore = capturePendingHistoryState();
    resetCanvasCursor();
    if (p.recognitionGeneration !== undefined && p.recognitionGeneration !== state.recognitionGeneration) {
      rejectPending();
      setStatusKey("canvasChanged");
      return;
    }
    const acceptedCount = p.items ? (p.acceptedItems || 0) + p.items.length : 1;
    if (p.items) {
      commitPendingBatch(p);
    }
    else if (p.animationScene) {
      const box = draftBounds(p);
      addAnimation(p.animationScene, box, p.animationPlayback);
    }
    else if (p.command?.tool === "plot_function") addPendingPlotImage(p, draftBounds(p));
    else if (p.textCommand) {
      const box = draftBounds(p);
      blitClipped(p.image, p.x, p.y, (p.image.logicalWidth || p.image.width) * p.scaleX, (p.image.logicalHeight || p.image.height) * p.scaleY, box.w, box.h);
    }
    else blitSized(p.image, p.x, p.y, (p.image.logicalWidth || p.image.width) * p.scaleX, (p.image.logicalHeight || p.image.height) * p.scaleY);
    consumePendingInput(p);
    if (!p.items) state.activeAI?.onResultCommitted?.(draftBounds(p));
    state.pending = null;
    state.pendingGesture = null;
    hideAnimationControls();
    updateBatchActions();
    const historyEntry = save();
    recordPendingHistory(historyEntry, pendingBefore, capturePendingHistoryState());
    render();
    setStatusKey("merged");
    resolvePending(p, p.items ? { acceptedCount } : true);
    if (restoreMode) finishAIDraftHandMode();
    if (options.showHint) showHandStatusHint("ai-draft-confirmed", ["handDraftConfirmedHint", "handAutoAIManual"]);
  }
  function acceptPendingItem(index) {
    const p = state.pending,
      item = p?.items?.[index];
    if (!item) return;
    const pendingBefore = capturePendingHistoryState();
    resetCanvasCursor();
    if (p.recognitionGeneration !== undefined && p.recognitionGeneration !== state.recognitionGeneration) {
      rejectPending();
      setStatusKey("canvasChanged");
      return;
    }
    commitPendingItem(item);
    p.acceptedItems = (p.acceptedItems || 0) + 1;
    consumePendingInput(p);
    removePendingItem(p, index);
    const historyEntry = save();
    finishPendingItemAction(p, "itemAccepted");
    recordPendingHistory(historyEntry, pendingBefore, capturePendingHistoryState());
  }
  function rejectPendingItem(index) {
    const p = state.pending;
    if (!p?.items?.[index]) return;
    resetCanvasCursor();
    removePendingItem(p, index);
    finishPendingItemAction(p, "itemDiscarded");
  }
  function removePendingItem(p, index) {
    const selected = p.items[p.selectedIndex],
      removedSelected = selected === p.items[index];
    p.items.splice(index, 1);
    if (removedSelected) p.selectedIndex = Math.max(0, Math.min(index, p.items.length - 1));
    else p.selectedIndex = Math.max(0, p.items.indexOf(selected));
    state.pendingGesture = null;
  }
  function consumePendingInput(p) {
    if (p.inputConsumed) return;
    p.inputConsumed = true;
    if (state.activeAI) {
      state.activeAI.dirtyRestored = true;
      state.activeAI.inputConsumed = true;
    }
    if (p.isolatedSelection) {
      if (p.selection) p.selection.acceptedDraft = true;
    }
    state.lastUserBox = p.latestBox;
    consumeAllDirtyInput();
  }
  function finishPendingItemAction(p, statusKey) {
    if (p.items.length) {
      setStatusKey(statusKey);
      updateBatchActions();
      render();
      if (pendingAnimationControlTarget()) showAnimationControls();
      else hideAnimationControls();
      return;
    }
    state.pending = null;
    state.pendingGesture = null;
    hideAnimationControls();
    updateBatchActions();
    render();
    const accepted = Boolean(p.acceptedItems);
    setStatusKey(accepted ? "merged" : "draftRejected");
    resolvePending(p, p.acceptedItems ? { acceptedCount: p.acceptedItems } : false);
    finishAIDraftHandMode();
  }
  function rejectPending(options) {
    options ||= {};
    const restoreMode = options?.restoreMode !== false;
    if (!state.pending) return;
    resetCanvasCursor();
    const p = state.pending;
    state.pending = null;
    state.pendingGesture = null;
    hideAnimationControls();
    updateBatchActions();
    render();
    const accepted = Boolean(p.acceptedItems);
    setStatusKey(accepted ? "merged" : "draftRejected");
    resolvePending(p, p.items && p.acceptedItems ? { acceptedCount: p.acceptedItems } : false);
    if (restoreMode) finishAIDraftHandMode();
  }
  function notePendingContinuedInput(drawing) {
    const p = state.pending;
    if (!p) return;
    p.latestUserRevision = state.userRevision;
    p.continuedDistance = (p.continuedDistance || 0) + drawing.screenDistance;
  }
  function cancelPendingForRevision() {
    if (state.pendingWidget) rejectPendingWidget(AI_CANCELLED);
    if (!state.pending) return;
    const p = state.pending;
    state.pending = null;
    state.pendingGesture = null;
    hideAnimationControls();
    updateBatchActions();
    render();
    resolvePending(p, AI_CANCELLED);
    finishAIDraftHandMode();
  }
  function resolvePending(p, result) {
    if (!p) return;
    const callbacks = Array.isArray(p.resolves) ? p.resolves.splice(0) : p.resolve ? [p.resolve] : [];
    p.resolve = null;
    callbacks.forEach((callback) => callback(result));
    if (typeof resumeSmartSuggest === "function") resumeSmartSuggest();
  }
  function queuePendingResolve(p, resolve) {
    if (typeof resolve !== "function") return;
    if (!Array.isArray(p.resolves)) p.resolves = [];
    if (p.resolve) {
      p.resolves.push(p.resolve);
      p.resolve = null;
    }
    p.resolves.push(resolve);
  }
  function pendingSingleItem(p) {
    return {
      command: p.command || p.textCommand || {},
      image: p.image,
      textCommand: p.textCommand ? { ...p.textCommand } : null,
      animationScene: p.animationScene || null,
      animationPlayback: p.animationPlayback || null,
      copyText: pendingCopyValue(p),
      plotBlob:p.plotBlob || null,
      x: p.x,
      y: p.y,
      scaleX: p.scaleX || 1,
      scaleY: p.scaleY || 1,
      layoutWidth: p.layoutWidth || p.image.logicalWidth || p.image.width,
      layoutHeight: p.layoutHeight || p.image.logicalHeight || p.image.height,
    };
  }
