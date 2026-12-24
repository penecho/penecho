// The Library's window.
  function openHistoryPanel(refresh = true) {
    const panel = document.querySelector("#historyPanel"),
      backdrop = document.querySelector("#historyBackdrop"),
      button = document.querySelector("#historyBtn");
    window.PenEchoStudioNavigator?.historyManagerWillOpen?.();
    backdrop.hidden = false;
    panel.inert = false;
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    button.setAttribute("aria-expanded", "true");
    if (snapshotItemsLocation !== state.snapshotLocation) restoreHistoryPage();
    updateSnapshotLocationUi();
    historyGridSelectionActivated = false;
    setHistoryView(localStorage.getItem(HISTORY_VIEW_STORAGE_KEY) === "list" ? "list" : "grid");
    const generation = ++historyOpenWorkGeneration;
    requestAnimationFrame(() => {
      if (generation !== historyOpenWorkGeneration || !panel.classList.contains("open")) return;
      panel.focus({ preventScroll:true });
      requestAnimationFrame(() => {
        if (generation !== historyOpenWorkGeneration || !panel.classList.contains("open")) return;
        renderSnapshotList();
        if (refresh) refreshSnapshots().catch((error) => {
          if (state.snapshotLocation !== "cloud" || !cloudHistoryRequiresSignIn(error)) setStatus(`${t("snapshotError")}${error.message}`);
        });
      });
    });
  }
  function closeHistoryPanel() {
    const panel = document.querySelector("#historyPanel"),
      backdrop = document.querySelector("#historyBackdrop"),
      button = document.querySelector("#historyBtn");
    closeHistoryRowActions();
    closeHistorySavePanel();
    historyOpenWorkGeneration++;
    cancelHistoryListRender();
    if (panel.contains(document.activeElement)) button.focus({ preventScroll:true });
    panel.inert = true;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    button.setAttribute("aria-expanded", "false");
    setTimeout(() => {
      if (!panel.classList.contains("open")) {
        backdrop.hidden = true;
        document.querySelector("#historyList")?.replaceChildren();
        releaseHistoryPreviewUrls();
      }
    }, 220);
  }
  function trapHistoryPanelFocus(event) {
    const panel = document.querySelector("#historyPanel");
    if (event.key !== "Tab" || !panel?.classList.contains("open") || document.querySelector("dialog[open]")) return false;
    const controls = [...panel.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')].filter((control) => !control.hidden && control.getClientRects().length);
    if (!controls.length) {
      event.preventDefault();
      panel.focus({ preventScroll:true });
      return true;
    }
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll:true });
      return true;
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll:true });
      return true;
    }
    if (!panel.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll:true });
      return true;
    }
    return false;
  }
  function recordBefore(tx, ty) {
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    const k = key(tx, ty);
    if (!state.historyBefore.has(k)) state.historyBefore.set(k, cloneCanvas(tiles.get(k)));
    if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
  }
  function unionLocalBounds(current, next) {
    if (!current) return next;
    if (!next) return current;
    const x = Math.min(current.x, next.x),
      y = Math.min(current.y, next.y),
      right = Math.max(current.x + current.w, next.x + next.w),
      bottom = Math.max(current.y + current.h, next.y + next.h);
    return { x, y, w: right - x, h: bottom - y };
  }
  function extendInkBounds(k, next) {
    if (!state.inkBounds.has(k)) return;
    state.inkBounds.set(k, unionLocalBounds(state.inkBounds.get(k), next));
  }
