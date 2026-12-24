// Opening.
  async function readDeviceSnapshot(id) {
    const db = await snapshotDb(),
      transaction = db.transaction([SNAPSHOT_STORE, SNAPSHOT_TILE_STORE], "readonly"),
      itemRequest = transaction.objectStore(SNAPSHOT_STORE).get(id),
      tilesRequest = transaction.objectStore(SNAPSHOT_TILE_STORE).index("snapshotId").getAll(id),
      [item, tileEntries] = await Promise.all([requestResult(itemRequest), requestResult(tilesRequest)]);
    return item ? { item, tileEntries } : null;
  }
  async function readSnapshotBundle(stored) {
    if (!stored || stored.bundleVersion !== 2 || stored.mode !== "snapshot" || stored.formatVersion !== 1 || stored.manifest?.format !== "penecho-raster-tiles" || stored.manifest?.formatVersion !== 1 || !Array.isArray(stored.assets)) throw Error("PenEcho returned an invalid canvas bundle");
    const previewAsset = stored.assets.find((asset) => asset.kind === "preview"),
      tileAssets = stored.assets.filter((asset) => asset.kind === "tile"),
      imageAssets = stored.assets.filter((asset) => asset.kind === "resource" && asset.metadata?.resourceType === "image"),
      widgetAssets = stored.assets.filter((asset) => asset.kind === "widget"),
      widgets = await Promise.all(widgetAssets.map(async (asset) => {
        const widget = JSON.parse(await snapshotBundleAssetBlob(asset).text());
        if (!widget?.id || widget.id !== asset.metadata?.widgetId) throw Error("Canvas bundle contains an invalid widget");
        return widget;
      })),
      imageById = new Map(imageAssets.map((asset) => [asset.metadata.resourceId, {
        ...asset.metadata,
        id:asset.metadata.resourceId,
        blob:snapshotBundleAssetBlob(asset),
      }])),
      knownAssets = new Set([previewAsset, ...tileAssets, ...imageAssets, ...widgetAssets]),
      preservedAssets = stored.assets.filter((asset) => !knownAssets.has(asset));
    // A Canvas made blank by the server (a new project Canvas on penecho.ai) has no preview until its first save: it opens empty, with a clear one-pixel preview.
    return {
      item:{
        version:2,
        id:stored.id,
        createdAt:stored.createdAt,
        updatedAt:stored.updatedAt || stored.createdAt,
        name:stored.name || "",
        theme:stored.manifest.theme,
        view:stored.manifest.view,
        animations:stored.manifest.animations || [],
        textBoxes:stored.manifest.textBoxes || [],
        projectId:stored.projectId || SERVER_DEFAULT_PROJECT_ID,
        bundleExtensions:snapshotExtensionObject(stored.extensions),
        manifestExtensions:snapshotExtensionObject(stored.manifest.extensions),
        preservedAssets:snapshotPreservedAssets(preservedAssets),
        preview:previewAsset ? snapshotBundleAssetBlob(previewAsset) : dataUrlBlob("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="),
        widgets,
        images:[...imageById.values()],
      },
      tileEntries:tileAssets.map((asset) => ({ k:asset.metadata?.tileKey, blob:snapshotBundleAssetBlob(asset) })),
    };
  }
  async function readServerSnapshot(id, onProgress = null) {
    const response = await fetch(`/api/canvases/${encodeURIComponent(id)}`, {
        credentials:"same-origin",
        cache:"no-store",
        headers:authenticatedApiHeaders(),
      }),
      body = await snapshotApiResponse(response, onProgress),
      stored = body?.canvas;
    if (!stored) throw Error("PenEcho server returned an invalid canvas");
    const storedVersion = stored.version ?? stored.bundleVersion ?? 1;
    if (storedVersion === 2) return readSnapshotBundle(stored);
    if (!Array.isArray(stored.tiles) || !Array.isArray(stored.images)) throw Error("PenEcho server returned an invalid canvas");
    return {
      item:{
        ...stored,
        version:1,
        updatedAt:stored.updatedAt || stored.createdAt,
        projectId:stored.projectId || SERVER_DEFAULT_PROJECT_ID,
        preview:dataUrlBlob(stored.preview),
        images:stored.images.map(({ data, ...image }) => ({ ...image, blob:dataUrlBlob(data) })),
      },
      tileEntries:stored.tiles.map(({ k, data }) => ({ k, blob:dataUrlBlob(data) })),
    };
  }
  async function readCloudSnapshot(id, onProgress = null) {
    const early = window.PENECHO_CONFIG?.runtime === "cloud"
      && window.PENECHO_CONFIG?.remoteCanvasNativeReads === true
      && !window.PENECHO_CONFIG?.browserDraftId ? window.PenEchoEarlyCloudSnapshot : null;
    let response = null;
    if (early?.id === id) {
      // Taking clears the unused-read timeout before consuming the response body.
      const pending = early.take();
      if (pending) {
        try { response = await pending; } catch {}
      }
    } else early?.cancel();
    // Only a network rejection of the early request retries here. HTTP failures
    // keep their response and follow the existing authorization/error handling.
    if (!response) response = await fetch(folderPageCanvasPath(id) || `/api/cloud/canvases/${encodeURIComponent(id)}`, {
        credentials:"same-origin",
        cache:"no-store",
        headers:authenticatedApiHeaders(),
      });
    const body = await snapshotApiResponse(response, onProgress);
    if (!body?.bundle || !body?.revision?.id) throw Error("PenEcho Cloud returned an invalid Canvas");
    const parsed = await readSnapshotBundle(body.bundle),
      metadata = {...snapshotItems.find((item) => item.id === id),...(body.canvas?.id===id ? body.canvas : {})};
    parsed.item = {
      ...parsed.item,
      id,
      name:metadata?.name || parsed.item.name,
      projectId:metadata?.projectId || parsed.item.projectId,
      currentRevisionId:body.revision.id,
      updatedAt:metadata?.updatedAt || parsed.item.updatedAt,
    };
    return parsed;
  }
  async function readSnapshot(location, id, onProgress = null) {
    if (location === "device") {
      onProgress?.(0, 0, 0);
      const stored = await readDeviceSnapshot(id);
      onProgress?.(1, 0, 0);
      return stored;
    }
    return location === "server" ? readServerSnapshot(id, onProgress) : readCloudSnapshot(id, onProgress);
  }
  async function loadSnapshot(id, location = state.snapshotLocation) {
    if (snapshotLoadInProgress) return false;
    if(typeof canvasDocuments!=="undefined"&&canvasDocuments.activeId) {
      const open=[...canvasDocuments.records.values()].find(doc=>doc.locator?.id===id&&doc.locator?.location===location);
      if(open){
        await canvasDocumentsShow(open.id);
        closeHistoryPanel();
        setStatusKey("snapshotLoaded");
        return true;
      }
      await canvasDocumentsPark();
    }
    const loadGeneration=++state.snapshotLoadGeneration,
      expectedRevision=state.userRevision,
      metadata=snapshotItems.find((item) => item.id === id),
      displayName=metadata ? snapshotName(metadata) : id;
    snapshotLoadInProgress = true;
    snapshotLoadingId = id;
    updateHistoryReadControls();
    setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), t("snapshotLoadRequesting"), 4);
    const loadIsCurrent = () => loadGeneration===state.snapshotLoadGeneration && state.userRevision===expectedRevision,
      loadIsApplying = () => loadGeneration===state.snapshotLoadGeneration && state.userRevision===expectedRevision+1,
      requireCurrent = () => { if (!loadIsCurrent()) throw Error(t("snapshotLoadChanged")); };
    let decodedTiles = null;
    try {
      const stored = await readSnapshot(location, id, (fraction, received) => {
        if (!loadIsCurrent()) return;
        const progress = Number.isFinite(fraction) ? 5 + fraction * 30 : 12;
        const bytes = received > 0 ? ` ${snapshotByteLabel(received)}` : "";
        setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), `${t("snapshotLoadDownloading")}${bytes}`, progress);
      });
      if (!stored) throw Error("Canvas snapshot was not found.");
      requireCurrent();
      const { item, tileEntries } = stored;
      setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), t("snapshotLoadPreparing"), 38);
      await enableSnapshotWidgetPlugins(item.widgets);
      requireCurrent();
      let tileProgress = tileEntries.length ? 0 : 1, imageProgress = item.images?.length ? 0 : 1;
      const updateDecodeProgress = () => setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), t("snapshotLoadDecoding"), 42 + (tileProgress * .7 + imageProgress * .3) * 48);
      const tileTask = decodeSnapshotTilesInBatches(tileEntries, loadIsCurrent, (progress) => { tileProgress = progress; updateDecodeProgress(); })
        .then((tilesResult) => (decodedTiles = tilesResult)),
        imageTask = decodeSnapshotImagesInBatches(item.images, loadIsCurrent, (progress) => { imageProgress = progress; updateDecodeProgress(); });
      const [tileResult, imageResult] = await Promise.allSettled([tileTask, imageTask]);
      if (tileResult.status === "rejected") throw tileResult.reason;
      if (imageResult.status === "rejected") throw imageResult.reason;
      const images = imageResult.value;
      if (!decodedTiles || !loadIsCurrent()) {
        if (decodedTiles) releaseSnapshotTileCanvases(decodedTiles);
        requireCurrent();
      }
      if (!images || !loadIsCurrent()) {
        releaseSnapshotTileCanvases(decodedTiles);
        requireCurrent();
      }
      setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), t("snapshotLoadApplying"), 94);
      if (state.selection) cancelSelection(true);
      clearTextEditors();
      state.userRevision++;
      invalidateRecognition();
      cancelPendingForRevision();
      for (const canvas of tiles.values()) canvas.width = canvas.height = 1;
      tiles.clear();
      if (typeof canvasResetTileCache === "function") canvasResetTileCache();
      clearSharpOverlays();
      state.inkBounds.clear();
      state.history = [];
      state.future = [];
      state.animationHistoryBefore = null;
      state.widgetHistoryBefore = null;
      state.historyBefore.clear();
      state.imageHistoryBefore = null;
      state.textBoxHistoryBefore = null;
      for (const [k, canvas] of decodedTiles) {
        tiles.set(k, canvas);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(k);
      }
      decodedTiles.clear();
      state.currentSnapshotPreservedAssets = snapshotPreservedAssets(item.preservedAssets);
      restoreAnimations(item.animations);
      restoreWidgets(item.widgets);
      applyTheme(item.theme);
      restoreImages(images);
      const textRestored=await restoreTextBoxes(item.textBoxes, 1, loadIsApplying);
      if(textRestored===false||!loadIsApplying()) throw Error(t("snapshotLoadChanged"));
      if(typeof canvasDocumentsApplyView==="function")canvasDocumentsApplyView(item.view);
      else if (item.view) {
        state.scale = Math.max(0.03, Math.min(2, item.view.scale));
        state.panX = item.view.panX;
        state.panY = item.view.panY;
        updateCoordinates();
      }
      setCanvasNavigationLocked(item.view?.navigationLocked === true);
      state.currentSnapshotId = item.id;
      state.currentSnapshotName = snapshotName(item);
      state.currentSnapshotHasExplicitName = Boolean(String(item.name||"").trim());
      state.currentCanvasSuggestedName = "";
      state.currentSnapshotLocation = location;
      state.currentSnapshotProjectId = item.projectId || null;
      state.currentSnapshotRevisionId = location === "cloud" ? item.currentRevisionId || null : null;
      state.currentSnapshotBundleExtensions = snapshotExtensionObject(item.bundleExtensions);
      restoreSnapshotCanvasObjectOrder(item.bundleExtensions);
      state.currentSnapshotManifestExtensions = snapshotExtensionObject(item.manifestExtensions);
      state.snapshotSavedRevision = state.userRevision;
      if(typeof canvasDocumentsAdopt==="function"&&!await canvasDocumentsAdopt(item,location,loadIsApplying))throw Error(t("snapshotLoadChanged"));
      if(!loadIsApplying())throw Error(t("snapshotLoadChanged"));
      resetCanvasDefaultMode();
      canvasAgentCanvasDidChange({ id:item.id, location });
      window.PenEchoStudioNavigator?.renderCanvases?.();
      window.PenEchoStudioNavigator?.updateDocument?.();
      window.dispatchEvent(new Event("penecho:live-share-context-changed"));
      setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), t("snapshotLoadApplying"), 100);
      render();
      void refreshVisibleTextBoxQuality();
      closeHistoryPanel();
      setStatusKey("snapshotLoaded");
      return true;
    } catch (error) {
      if (decodedTiles?.size) releaseSnapshotTileCanvases(decodedTiles);
      if (loadGeneration !== state.snapshotLoadGeneration) return false;
      const message = t("snapshotLoadFailed").replace("{message}", String(error?.message || error));
      setHistoryActivity(t("snapshotLoading").replace("{name}", displayName), message, null, "error");
      throw error;
    } finally {
      if (loadGeneration === state.snapshotLoadGeneration) {
        snapshotLoadInProgress = false;
        snapshotLoadingId = null;
        updateHistoryReadControls();
      }
    }
  }
