// Renaming in the Library.
  async function renameDeviceSnapshot(id, name) {
    const db = await snapshotDb(),
      transaction = db.transaction(SNAPSHOT_STORE, "readwrite"),
      store = transaction.objectStore(SNAPSHOT_STORE),
      item = await requestResult(store.get(id));
    if (!item) throw Error(t("noCurrentSnapshot"));
    item.name = name;
    item.updatedAt = Date.now();
    store.put(item);
    await transactionDone(transaction);
  }
  async function renameSnapshot(id, location, value) {
    const name = String(value || "").trim().slice(0, 48);
    if (!name) throw Error(t("canvasNameRequired"));
    if (historyBusy()) throw Error(t("snapshotSaving"));
    setHistorySaveBusy(true);
    try {
      if (location === "device") await renameDeviceSnapshot(id, name);
      else {
        const response = await fetch(location === "cloud" ? `/api/cloud/canvases/${encodeURIComponent(id)}` : `/api/canvases/${encodeURIComponent(id)}`, {
          method:"PATCH",
          credentials:"same-origin",
          headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
          body:JSON.stringify({ name }),
        });
        await snapshotApiResponse(response);
      }
      if (state.currentSnapshotId === id && state.currentSnapshotLocation === location) {
        state.currentSnapshotName = name;
        state.currentSnapshotHasExplicitName = true;
        state.currentCanvasSuggestedName = "";
        canvasAgentCanvasDidPersist(location, id);
        if(typeof canvasDocumentsSyncExtension==="function"){canvasDocumentsSyncExtension();canvasDocumentsRender();}
        window.PenEchoStudioNavigator?.updateDocument?.();
      }
      if(typeof canvasDocumentsDidRename==="function")await canvasDocumentsDidRename(id,location,name);
      if(snapshotItemsLocation===location) {
        snapshotItems=snapshotItems.map(item=>item.id===id?{...item,name}:item);
        if(location==="cloud")cacheCloudHistory(snapshotItems);
        if(typeof clearHistoryPages==="function")clearHistoryPages(location);
        renderSnapshotList();
      }
      // The metadata write is complete. A slow Library read must not keep the
      // title editor busy or turn a successful rename into a reported failure.
      void refreshSnapshots().catch(()=>{});
      showHistoryNoticeKey("canvasRenamed", "success");
      return true;
    } finally {
      setHistorySaveBusy(false);
    }
  }
  function beginSnapshotRename(item, location, titleRow, title, renameButton) {
    if (historyBusy()) return;
    const form = document.createElement("form"), input = document.createElement("input"),
      confirm = document.createElement("button"), cancel = document.createElement("button"),
      originalName = snapshotName(item), restore = () => titleRow.replaceChildren(title);
    form.className = "history-rename-form";
    form.setAttribute("aria-label", t("canvasRenameNamed").replace("{name}", originalName));
    input.className = "history-rename-input";
    input.type = "text";
    input.maxLength = 48;
    input.value = originalName;
    input.setAttribute("aria-label", t("canvasNamePlaceholder"));
    confirm.type = "submit";
    peButton(confirm, "primary", "compact");
    confirm.textContent = "✓";
    confirm.setAttribute("aria-label", t("saveCurrentSnapshot"));
    cancel.type = "button";
    peButton(cancel, "secondary", "compact");
    cancel.textContent = "×";
    cancel.setAttribute("aria-label", t("cancel"));
    cancel.addEventListener("click", restore);
    input.addEventListener("input", () => input.setCustomValidity(""));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        restore();
        renameButton.focus({ preventScroll:true });
      }
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = input.value.trim().slice(0, 48);
      if (!name) {
        input.setCustomValidity(t("canvasNameRequired"));
        input.reportValidity();
        return;
      }
      if (name === originalName) {
        restore();
        renameButton.focus({ preventScroll:true });
        return;
      }
      input.disabled = confirm.disabled = cancel.disabled = true;
      try {
        await renameSnapshot(item.id, location, name);
      } catch (error) {
        const message = `${t("snapshotError")}${error.message}`;
        setStatus(message);
        showHistoryNotice(message, "error", { duration:5000 });
        input.disabled = confirm.disabled = cancel.disabled = false;
        input.focus({ preventScroll:true });
      }
    });
    form.append(input, confirm, cancel);
    titleRow.replaceChildren(form);
    input.focus({ preventScroll:true });
    input.select();
  }
  function renderSnapshotListLoading(location = state.snapshotLocation) {
    const list = document.querySelector("#historyList");
    if (!list) return;
    cancelHistoryListRender();
    releaseHistoryPreviewUrls();
    const loading = document.createElement("div");
    loading.className = "history-list-loading";
    loading.setAttribute("role", "status");
    renderServerProjectUi();
    updateHistoryLibrarySummary(null);
    loading.textContent = t("snapshotLibraryLoading").replace("{location}", snapshotLocationLabel(location));
    list.replaceChildren(loading);
    updateHistorySelectionUi(null);
    window.PenEchoStudioNavigator?.renderCanvases?.();
  }
  function renderSnapshotListError(location = state.snapshotLocation, retainItems = false) {
    const list = document.querySelector("#historyList");
    if (!list) return;
    cancelHistoryListRender();
    if (!retainItems) releaseHistoryPreviewUrls();
    list.querySelector(".history-library-error")?.remove();
    const error = document.createElement("div"), copy = document.createElement("div"),
      title = document.createElement("strong"), detail = document.createElement("p"), retry = document.createElement("button");
    error.className = `history-library-error${retainItems ? " with-cache" : ""}`;
    error.setAttribute("role", "alert");
    title.textContent = t("snapshotLibraryUnavailable").replace("{location}", snapshotLocationLabel(location));
    detail.textContent = t(location === "server" && serverSnapshotUnavailableKey || (retainItems ? "snapshotLibraryCacheRetained" : "snapshotLibraryRetryDetail"));
    retry.type = "button";
    peButton(retry, "secondary", "standard");
    retry.textContent = t("snapshotLibraryRetry");
    retry.onclick = () => {
      if (snapshotListInProgress || location !== state.snapshotLocation) return;
      retry.disabled = true;
      void refreshSnapshots().catch(() => {});
    };
    copy.append(title, detail, retry);
    error.append(copy);
    if (retainItems) list.prepend(error);
    else {
      list.replaceChildren(error);
      renderServerProjectUi();
      updateHistoryLibrarySummary(null);
      updateHistorySelectionUi(null);
    }
    window.PenEchoStudioNavigator?.renderCanvases?.();
  }
  function renderCloudHistorySignIn() {
    const list = document.querySelector("#historyList");
    if (!list) return;
    cancelHistoryListRender();
    releaseHistoryPreviewUrls();
    const empty = document.createElement("div"), title = document.createElement("strong"),
      description = document.createElement("p"), action = document.createElement("button");
    empty.className = "history-cloud-auth";
    title.textContent = cloudHistoryCopy("title");
    description.textContent = cloudHistoryCopy("description");
    action.type = "button";
    peButton(action, "primary", "standard");
    action.textContent = cloudHistoryCopy("action");
    action.onclick = () => {
      closeHistoryPanel();
      document.querySelector("#cloudAccountBtn")?.click();
    };
    empty.append(title, description, action);
    list.replaceChildren(empty);
    updateHistorySelectionUi(null);
    window.PenEchoStudioNavigator?.renderCanvases?.();
  }
  function serverProjectName(project) {
    return project?.id === SERVER_DEFAULT_PROJECT_ID || project?.system || project?.systemKey === "uncategorized" ? t("canvasProjectUncategorized") : project?.name || t("canvasProjectUncategorized");
  }
