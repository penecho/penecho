// A new Canvas.
  function updateNewCanvasDialog() {
    const label = document.querySelector("#currentSnapshotLabel"),
      overwrite = document.querySelector("#newOverwrite"),
      title = document.querySelector("#newCanvasTitle"),
      description = document.querySelector("#newCanvasDialog .pe-dialog-body > p:not(.current-snapshot)"),
      discard = document.querySelector("#newDiscard"),
      saveCopy = document.querySelector("#newSaveCopy"),
      loading = pendingCanvasTransition?.type === "load",
      closing = pendingCanvasTransition?.type === "close",
      cloudBlocked = state.snapshotLocation === "cloud" && cloudHistorySignInRequired;
    if (!label || !overwrite) return;
    if (title) title.textContent = t(closing ? "closeCanvasTitle" : loading ? "loadCanvasTitle" : "newCanvasTitle");
    if (description) description.textContent = t(closing ? "closeCanvasDescription" : loading ? "loadCanvasDescription" : "newCanvasDescription");
    if (discard) discard.textContent = t(closing ? "closeWithoutSave" : loading ? "loadWithoutSave" : "newWithoutSave");
    if (saveCopy) saveCopy.textContent = t(closing ? "saveAsNewAndClose" : loading ? "saveAsNewAndLoad" : "saveAsNewAndCreate");
    overwrite.textContent = t(closing ? "overwriteAndClose" : loading ? "overwriteAndLoad" : "overwriteAndCreate");
    const hasCurrentSnapshot = Boolean(state.currentSnapshotId);
    label.hidden = !hasCurrentSnapshot;
    overwrite.hidden = !hasCurrentSnapshot;
    if (hasCurrentSnapshot) {
      const sameLocation = state.currentSnapshotLocation === state.snapshotLocation,
        key = sameLocation ? "currentSnapshot" : "currentSnapshotOtherLocation";
      label.textContent = t(key)
        .replace("{name}", state.currentSnapshotName || state.currentSnapshotId)
        .replace("{location}", snapshotLocationLabel(state.currentSnapshotLocation));
    }
    overwrite.disabled = cloudBlocked || !hasCurrentSnapshot || state.currentSnapshotLocation !== state.snapshotLocation;
    if (saveCopy) saveCopy.disabled = cloudBlocked;
    const project = document.querySelector("#newCanvasProjectSelect");
    if (project) project.disabled = cloudBlocked;
    updateSnapshotLocationUi();
  }
  function setNewCanvasDialogBusy(busy) {
    const dialog = document.querySelector("#newCanvasDialog");
    dialog.dataset.busy = String(busy);
    dialog.querySelectorAll("button, input, select").forEach((control) => (control.disabled = busy));
    if (!busy) updateNewCanvasDialog();
  }
  function resetCanvasDefaultMode() {
    const hasContent = tiles.size || state.images.length || state.textBoxes.length || state.preservedSnapshotAnimations.length || (pluginEnabled("animation") && state.animations.length) || visibleWidgets().length;
    setCanvasMode(hasContent ? "hand" : "pen", {
      preserveSelection:true,
      skipDraftFinalize:true,
      preserveWidgetRefinement:true,
    });
  }
  function startBlankCanvas() {
    const previousDocument=typeof canvasDocuments!=="undefined"?canvasDocuments.records.get(canvasDocuments.activeId):null;
    const dialog = document.querySelector("#newCanvasDialog");
    if (state.selection) cancelSelection(true);
    clearTextEditors();
    state.snapshotLoadGeneration++;
    snapshotLoadInProgress = false;
    snapshotLoadingId = null;
    if(typeof updateHistoryReadControls==="function")updateHistoryReadControls();
    state.userRevision++;
    invalidateRecognition();
    cancelPendingForRevision();
    tiles.clear();
    if (typeof canvasResetTileCache === "function") canvasResetTileCache();
    clearSharpOverlays();
    state.inkBounds.clear();
    state.history = [];
    state.future = [];
    state.animationHistoryBefore = null;
    restoreAnimations([]);
    state.widgetHistoryBefore = null;
    restoreWidgets([]);
    state.imageHistoryBefore = null;
    restoreImages([]);
    state.textBoxHistoryBefore = null;
    void restoreTextBoxes([]);
    state.historyBefore.clear();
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
    if(typeof canvasDocuments!=="undefined"){canvasDocuments.activeId=null;canvasDocuments.epoch++;canvasDocumentsCurrent();mcpRuntime.feedback=[];mcpRuntime.feedbackSequence=0;canvasDocumentsRetireEmptyPlaceholder(previousDocument);canvasDocumentsRender();}
    canvasAgentCanvasDidChange();
    window.PenEchoStudioNavigator?.renderCanvases?.();
    window.PenEchoStudioNavigator?.updateDocument?.();
    window.dispatchEvent(new Event("penecho:live-share-context-changed"));
    state.viewInitialized = false;
    state.aiDraftReturnMode = null;
    state.pendingHistoryRestored = false;
    setCanvasNavigationLocked(false);
    resetCanvasDefaultMode();
    state.snapshotSavedRevision = state.userRevision;
    pendingCanvasTransition = null;
    document.querySelector("#newSnapshotName").value = "";
    if (dialog.open) dialog.close();
    if (document.querySelector("#historyPanel").classList.contains("open")) closeHistoryPanel();
    fit();
    setStatusKey("newCanvasReady");
  }
  function openNewCanvasDialog() {
    return requestCanvasTransition({ type:"new" });
  }
  async function completeNewCanvas(saveMode) {
    const name = document.querySelector("#newSnapshotName").value;
    setNewCanvasDialogBusy(true);
    try {
      if(pendingCanvasTransition?.type==="close"&&canvasDocumentsCurrent().id!==pendingCanvasTransition.documentId)throw canvasDocumentsError("CANVAS_CHANGED",canvasDocumentsCopy("The active Canvas changed. Close it again when ready.","当前画布已切换，请重新选择要关闭的画布。"));
      let saved = true;
      if (saveMode === "new") saved = await saveSnapshot({ name, location:state.snapshotLocation });
      else if (saveMode === "overwrite") saved = await saveSnapshot({ overwriteId:state.currentSnapshotId, name, location:state.snapshotLocation });
      if (saved === null) {
        setNewCanvasDialogBusy(false);
        return;
      }
      const transition = pendingCanvasTransition;
      if(transition?.type==="close"&&canvasDocumentsCurrent().id!==transition.documentId){transition.sourceDocumentId=transition.documentId;transition.documentId=canvasDocumentsCurrent().id;}
      pendingCanvasTransition = null;
      if (transition?.type === "load" || transition?.type === "close") {
        const dialog = document.querySelector("#newCanvasDialog");
        if (dialog.open) dialog.close();
      }
      await performCanvasTransition(transition);
    } catch (error) {
      setStatus(`${t("snapshotError")}${error.message}`);
      setNewCanvasDialogBusy(false);
    }
  }
  function canvasHasUnsavedChanges() {
    const nameChanged = Boolean(state.currentSnapshotId && state.currentCanvasSuggestedName);
    if (!nameChanged && state.userRevision === state.snapshotSavedRevision) return false;
    const hasContent = tiles.size || state.images.length || state.textBoxes.length || state.preservedSnapshotAnimations.length || (pluginEnabled("animation") && state.animations.length) || visibleWidgets().length;
    return Boolean(state.currentSnapshotId || hasContent);
  }
  async function performCanvasTransition(transition) {
    if (transition?.type === "close") {
      const closed=await canvasDocumentsClose(transition.documentId,transition.sourceDocumentId,{allowInactive:transition.allowInactive===true});
      if(closed)await transition.onComplete?.();
      return closed;
    }
    if (transition?.type === "load") return loadSnapshot(transition.id, transition.location);
    if(typeof canvasDocuments!=="undefined"&&canvasDocuments.activeId)await canvasDocumentsPark();
    startBlankCanvas();
    return true;
  }
  function requestCanvasTransition(transition) {
    if (transition?.type === "new" && typeof canvasDocuments !== "undefined" && canvasDocuments.records.size >= (typeof CANVAS_DOCUMENT_LIMIT === "number" ? CANVAS_DOCUMENT_LIMIT : 32)) {
      setStatus(typeof canvasDocumentsLimitMessage === "function" ? canvasDocumentsLimitMessage() : "32 Canvases are already open. Close an unused Canvas before opening another.");
      return Promise.resolve(false);
    }
    // New and Load park the current document in the workspace. Only closing
    // removes that document and needs a save/discard decision.
    const inactiveClose = transition?.type === "close" && transition.allowInactive === true && typeof canvasDocuments !== "undefined" && transition.documentId !== canvasDocuments.activeId;
    const unsaved = inactiveClose
      ? (typeof canvasDocumentHasUnsavedChanges === "function" ? canvasDocumentHasUnsavedChanges(canvasDocuments.records.get(transition.documentId)) : false)
      : canvasHasUnsavedChanges();
    if (transition?.type !== "close" || !unsaved) return performCanvasTransition(transition);
    pendingCanvasTransition = transition;
    const dialog = document.querySelector("#newCanvasDialog");
    document.querySelector("#newSnapshotName").value = transition?.type === "close" ? currentCanvasDisplayName() || "" : "";
    setNewCanvasDialogBusy(false);
    updateNewCanvasDialog();
    if (!dialog.open) dialog.showModal();
    return Promise.resolve(false);
  }
  function confirmExternalCanvasOpen() {
    return !canvasHasUnsavedChanges() || window.confirm(cloudHistoryCopy("confirmExternalOpen"));
  }
  function requestLoadSnapshot(id, location = state.snapshotLocation) {
    return requestCanvasTransition({ type:"load", id, location });
  }
  async function openCloudProjectHistory(projectId = null) {
    if (projectId && validCloudProjectSelection(projectId)) rememberSelectedCloudProject(projectId);
    setSnapshotLocation("cloud", { refresh:false });
    await refreshSnapshots();
    // The explicit refresh above verifies the selected project before the
    // panel becomes visible. Do not immediately issue the same Cloud library
    // request again from openHistoryPanel(); duplicated requests can race and
    // used to surface a misleading 502 after an otherwise successful load.
    openHistoryPanel(false);
    return true;
  }
  async function saveLiveShareToCloud(widgetId = null) {
    await finalizeCanvasForSnapshot();
    // An empty Canvas can be shared or opened for collaboration and filled in live.
    const currentId = state.currentSnapshotLocation === "cloud" ? state.currentSnapshotId : null;
    if (currentId && !widgetId && !canvasHasUnsavedChanges()) return currentId;
    setSnapshotLocation("cloud", { refresh:false });
    const id = await saveSnapshot({ location:"cloud", overwriteId:currentId, name:currentCanvasDisplayName(), allowEmpty:true });
    if (!id) throw Error("The Canvas could not be saved to Cloud.");
    return id;
  }
  // This Canvas as it is now, to start a link Canvas from it without an account.
  async function liveLinkCanvasBundle() {
    await finalizeCanvasForSnapshot();
    const stamp = Date.now(), tileEntries = typeof canvasDocumentsTileEntries === "function" ? await canvasDocumentsTileEntries() : await Promise.all([...tiles].map(async ([k, canvas]) => ({ k, blob:await canvasBlob(canvas) })));
    return serverSnapshotPayload({
      version:2, id:`link-${crypto.randomUUID?.() || stamp}`, createdAt:stamp, updatedAt:stamp, name:currentCanvasDisplayName(), projectId:null, theme:state.theme,
      view:{ scale:state.scale, panX:state.panX, panY:state.panY, navigationLocked:state.navigationLocked },
      animations:serializedAnimations(), widgets:serializedWidgets(), textBoxes:storedTextBoxes(), images:storedImages(), preview:await snapshotPreviewBlob(),
      bundleExtensions:snapshotCanvasObjectExtensions(), manifestExtensions:{},
    }, tileEntries);
  }
  function canvasHasShareableContent() {
    return Boolean(tiles.size || state.images.length || state.textBoxes.length || state.preservedSnapshotAnimations.length || (pluginEnabled("animation") && state.animations.length) || visibleWidgets().length);
  }
  async function saveEchoToCloud(name) {
    if (window.PENECHO_CONFIG?.runtime !== "cloud" || !window.PENECHO_CONFIG?.browserCanvasEditing) throw Error("Cloud browser editing is unavailable");
    setSnapshotLocation("cloud", { refresh:false });
    const id = await saveSnapshot({ location:"cloud", overwriteId:null, name:String(name || currentCanvasDisplayName() || "Untitled Canvas"), allowEmpty:true });
    if (!id) throw Error("The Cloud copy could not be saved");
    return id;
  }
  async function openCloudCanvas(canvasId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(canvasId || ""))) throw Error("Invalid Cloud Canvas");
    setSnapshotLocation("cloud", { refresh:false });
    // Cloud Center already resolved this explicit Canvas id. Load that bundle
    // through the local Cloud proxy without refreshing the unrelated library.
    return requestLoadSnapshot(canvasId, "cloud");
  }
  function discardCanvasTransition() {
    const transition = pendingCanvasTransition;
    pendingCanvasTransition = null;
    const dialog = document.querySelector("#newCanvasDialog");
    if (dialog.open) dialog.close();
    return performCanvasTransition(transition);
  }
  function snapshotName(item) {
    return item.name || new Intl.DateTimeFormat(state.language === "zh" ? "zh-CN" : "en", { dateStyle: "medium", timeStyle: "short" }).format(item.createdAt);
  }
