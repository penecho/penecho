// Deleting, with a question first.
  async function deleteDeviceSnapshot(id) {
    const db = await snapshotDb(),
      readTransaction = db.transaction(SNAPSHOT_TILE_STORE, "readonly"),
      tileKeys = await requestResult(readTransaction.objectStore(SNAPSHOT_TILE_STORE).index("snapshotId").getAllKeys(id)),
      transaction = db.transaction([SNAPSHOT_STORE, SNAPSHOT_TILE_STORE], "readwrite");
    transaction.objectStore(SNAPSHOT_STORE).delete(id);
    const tileStore = transaction.objectStore(SNAPSHOT_TILE_STORE);
    tileKeys.forEach((key) => tileStore.delete(key));
    await transactionDone(transaction);
  }
  async function deleteServerSnapshot(id) {
    const response = await fetch(`/api/canvases/${encodeURIComponent(id)}`, {
      method:"DELETE",
      credentials:"same-origin",
      headers:authenticatedApiHeaders(),
    });
    await snapshotApiResponse(response);
  }
  async function deleteCloudSnapshot(id) {
    const response = await fetch(`/api/cloud/canvases/${encodeURIComponent(id)}`, {
      method:"DELETE",
      credentials:"same-origin",
      headers:authenticatedApiHeaders(),
    });
    if (!response.ok) await snapshotApiResponse(response);
  }
  async function deleteSnapshot(id, location = state.snapshotLocation) {
    if (location === "server") await deleteServerSnapshot(id);
    else if (location === "cloud") await deleteCloudSnapshot(id);
    else await deleteDeviceSnapshot(id);
    if (state.currentSnapshotId === id && state.currentSnapshotLocation === location) {
      state.currentSnapshotId = null;
      state.currentSnapshotName = "";
      state.currentSnapshotHasExplicitName = false;
      state.currentCanvasSuggestedName = "";
      state.currentSnapshotLocation = null;
      state.currentSnapshotProjectId = null;
      state.currentSnapshotRevisionId = null;
      state.currentSnapshotBundleExtensions = {};
      state.currentSnapshotManifestExtensions = {};
      state.currentSnapshotPreservedAssets = [];
    }
    await refreshSnapshots();
    window.PenEchoStudioNavigator?.refreshSource?.(location, { force:true });
    window.PenEchoStudioNavigator?.updateDocument?.();
    window.dispatchEvent(new Event("penecho:live-share-context-changed"));
    setStatusKey("snapshotDeleted");
  }
  function requestSnapshotDelete(item, location = state.snapshotLocation) {
    if (!item || historyBusy()) return false;
    const dialog = document.querySelector("#historyDeleteDialog"),
      title = document.querySelector("#historyDeleteTitle"),
      description = document.querySelector("#historyDeleteDescription"),
      cancel = document.querySelector("#historyDeleteCancel"),
      confirm = document.querySelector("#historyDeleteConfirm"),
      detailKey = location === "server" ? "deleteSnapshotConfirmServer" : location === "cloud" ? "deleteSnapshotConfirmCloud" : "deleteSnapshotConfirmDevice";
    historyDeletePending = { type:"snapshot", id:item.id, location, name:snapshotName(item) };
    title.textContent = t("historyDeleteTitle");
    description.textContent = `${historyDeletePending.name} · ${snapshotLocationLabel(location)}. ${t(detailKey)}`;
    confirm.textContent = t("deleteSnapshot");
    confirm.disabled = false;
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => cancel.focus({ preventScroll:true }));
    return true;
  }
  function requestSelectedProjectDelete() {
    if (historyBusy()) return false;
    const isCloud = state.snapshotLocation === "cloud",
      projects = isCloud ? cloudCanvasProjects : serverCanvasProjects,
      selectedProjectId = isCloud ? selectedCloudProjectId : selectedServerProjectId,
      project = projects.find((item) => item.id === selectedProjectId);
    if (!project || project.id === SERVER_DEFAULT_PROJECT_ID || project.system || project.systemKey === "uncategorized") return false;
    const dialog = document.querySelector("#historyDeleteDialog"),
      title = document.querySelector("#historyDeleteTitle"),
      description = document.querySelector("#historyDeleteDescription"),
      cancel = document.querySelector("#historyDeleteCancel"),
      confirm = document.querySelector("#historyDeleteConfirm"),
      name = project.name || t("canvasProjectUncategorized");
    historyDeletePending = { type:"project", id:project.id, location:state.snapshotLocation, name };
    title.textContent = t("canvasProjectDelete");
    description.textContent = t("deleteCloudProjectConfirm").replace("{name}", name);
    confirm.textContent = t("canvasProjectDelete");
    confirm.disabled = false;
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => cancel.focus({ preventScroll:true }));
    return true;
  }
  async function confirmSnapshotDelete() {
    if (!historyDeletePending) return false;
    const pending = historyDeletePending,
      dialog = document.querySelector("#historyDeleteDialog"),
      description = document.querySelector("#historyDeleteDescription"),
      confirm = document.querySelector("#historyDeleteConfirm");
    confirm.disabled = true;
    confirm.setAttribute("aria-busy", "true");
    try {
      if (pending.type === "project") await deleteSelectedServerProject(pending);
      else await deleteSnapshot(pending.id, pending.location);
      dialog.close("deleted");
      return true;
    } catch (error) {
      const message = `${t("snapshotError")}${String(error?.message || error)}`;
      setStatus(message);
      description.textContent = message;
      confirm.disabled = false;
      return false;
    } finally {
      confirm.removeAttribute("aria-busy");
    }
  }
