// A saved Canvas read piece by piece, and sent to the community.
  function imageFromBlob(blob, execution = null) {
    if(execution?.kind!=="mcp") {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob),
        image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(Error("Could not decode snapshot tile"));
      };
      image.src = url;
    });
      }

    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob),
        image = new Image();
      let settled=false;
      const finish=(error)=>{
        if(settled)return;
        settled=true;
        clearTimeout(timer);
        image.onload=image.onerror=null;
        URL.revokeObjectURL(url);
        error?reject(error):resolve(image);
      };
      const timer=setTimeout(()=>{image.src="";finish(Error("Snapshot tile decoding timed out"));},15_000);
      image.onload = () => {
        finish();
      };
      image.onerror = () => {
        finish(Error("Could not decode snapshot tile"));
      };
      image.src = url;
    });
  }
  function releaseSnapshotTileCanvases(canvases) {
    for (const canvas of canvases.values()) canvas.width = canvas.height = 1;
    canvases.clear();
  }
  function waitForSnapshotTileFrame(signal = null) {
      if(!signal) {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
        }

    return new Promise((resolve) => {
      let frame = null, timer = null, finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (frame !== null) cancelAnimationFrame(frame);
        if (timer !== null) clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        document.removeEventListener("visibilitychange", visibilityChanged);
        resolve();
      };
      const visibilityChanged = () => { if (document.hidden) finish(); };
      if (signal?.aborted) { finish(); return; }
      signal?.addEventListener("abort", finish, { once:true });
      document.addEventListener("visibilitychange", visibilityChanged);
      // Foreground decoding yields to paint. Hidden or suspended animation
      // frames must not retain the Canvas operation queue indefinitely.
      frame = requestAnimationFrame(finish);
      timer = setTimeout(finish, document.hidden ? 0 : 100);
    });
  }
  async function decodeSnapshotTilesInBatches(tileEntries, isCurrent, onProgress = null, execution = null) {
    const decodedTiles = new Map();
    try {
      if (!tileEntries.length) onProgress?.(1);
      for (let start = 0; start < tileEntries.length; start += SNAPSHOT_TILE_DECODE_BATCH_SIZE) {
        const end = Math.min(tileEntries.length, start + SNAPSHOT_TILE_DECODE_BATCH_SIZE),
          batch = await Promise.all(tileEntries.slice(start, end).map(async ({ k, blob }) => ({ k, image:await imageFromBlob(blob, execution) })));
        if (!isCurrent()) {
          batch.length = 0;
          releaseSnapshotTileCanvases(decodedTiles);
          return null;
        }
        for (const { k, image } of batch) {
          const canvas = offscreen(TILE, TILE),
            context = canvas.getContext("2d");
          if (!context) throw Error("Could not restore snapshot tile");
          context.drawImage(image, 0, 0);
          const previous = decodedTiles.get(k);
          if (previous) previous.width = previous.height = 1;
          decodedTiles.set(k, canvas);
        }
        onProgress?.(end / tileEntries.length);
        // Drop this batch's decoded image references before yielding. The tile
        // canvases retain the pixels needed for the atomic swap below.
        batch.length = 0;
        if (end < tileEntries.length) {
          await waitForSnapshotTileFrame(execution?.kind==="mcp" ? execution.controller.signal : null);
          if (!isCurrent()) {
            releaseSnapshotTileCanvases(decodedTiles);
            return null;
          }
        }
      }
      return decodedTiles;
    } catch (error) {
      releaseSnapshotTileCanvases(decodedTiles);
      throw error;
    }
  }
  async function decodeSnapshotImagesInBatches(items, isCurrent, onProgress = null, execution = null) {
    const source = Array.isArray(items) ? items.slice(0, MAX_VISIBLE_IMAGES) : [], decoded = [];
    if (!source.length) {
      onProgress?.(1);
      return decoded;
    }
    for (let start = 0; start < source.length; start += SNAPSHOT_IMAGE_DECODE_BATCH_SIZE) {
      const end = Math.min(source.length, start + SNAPSHOT_IMAGE_DECODE_BATCH_SIZE),
        batch = (await Promise.all(source.slice(start, end).map(item=>decodeStoredImage(item,execution)))).filter(Boolean);
      if (!isCurrent()) return null;
      decoded.push(...batch);
      onProgress?.(end / source.length);
      if (end < source.length) {
        await waitForSnapshotTileFrame(execution?.kind==="mcp" ? execution.controller.signal : null);
        if (!isCurrent()) return null;
      }
    }
    return decoded;
  }
  async function finalizeCanvasForSnapshot() {
    canvasSnapshotFinalizationDepth++;
    try {
      if (state.pendingWidget) acceptPendingWidget({ restoreMode:false });
      if (state.pending) acceptPending({ restoreMode:false });
      if (state.widgetEdit) acceptWidgetEdit();
      if (state.imageEdit) acceptImageEdit();
      if (state.animationEdit) acceptAnimationEdit();
      for (const editor of [...state.textEditors.values()]) await confirmTextEditor(editor);
    } finally {
      canvasSnapshotFinalizationDepth--;
    }
    if (state.selection) commitSelection();
    finishAIDraftHandMode();
  }
  async function saveDeviceSnapshot(item, tileEntries, overwriteId) {
    const db = await snapshotDb();
    let oldTileKeys = [];
    if (overwriteId) oldTileKeys = await requestResult(db.transaction(SNAPSHOT_TILE_STORE, "readonly").objectStore(SNAPSHOT_TILE_STORE).index("snapshotId").getAllKeys(overwriteId));
    const transaction = db.transaction([SNAPSHOT_STORE, SNAPSHOT_TILE_STORE], "readwrite");
    transaction.objectStore(SNAPSHOT_STORE).put(item);
    const tileStore = transaction.objectStore(SNAPSHOT_TILE_STORE);
    oldTileKeys.forEach((key) => tileStore.delete(key));
    tileEntries.forEach(({ k, blob }) => tileStore.put({ id:`${item.id}:${k}`, snapshotId:item.id, k, blob }));
    await transactionDone(transaction);
  }
  async function snapshotBundleAsset(kind, blob, metadata = {}) {
    const encoded = await blobDataUrl(blob),
      match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(encoded);
    if (!match) throw Error("Could not encode canvas bundle asset");
    return { kind, contentType:match[1], metadata, dataBase64:match[2] };
  }
  function snapshotExtensionObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return {};
    }
  }
  function snapshotCanvasObjectExtensions() {
    const { penechoLive, ...extensions } = snapshotExtensionObject(state.currentSnapshotBundleExtensions);
    return { ...extensions, penechoObjectOrder:{
      version:1, frontKind:state.frontCanvasObjectKind, placedKind:state.frontPlacedCanvasObjectKind,
    }, ...(typeof liveCanvasSaveExtension === "function" ? liveCanvasSaveExtension() : {}) };
  }
  function restoreSnapshotCanvasObjectOrder(extensions) {
    const order = extensions?.penechoObjectOrder;
    restoreCanvasObjectFrontKinds(order?.version === 1 ? order.frontKind : "image", order?.version === 1 ? order.placedKind : "image");
  }
  function snapshotPreservedAssets(value) {
    if (!Array.isArray(value)) return [];
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return [];
    }
  }
  function snapshotBundleAssetBlob(asset) {
    if (!asset || typeof asset.contentType !== "string" || typeof asset.dataBase64 !== "string") throw Error("Canvas bundle contains an invalid asset");
    return dataUrlBlob(`data:${asset.contentType};base64,${asset.dataBase64}`);
  }
  async function serverSnapshotPayload(item, tileEntries) {
    const [previewAsset, tileAssets, imageAssets, widgetAssets] = await Promise.all([
      snapshotBundleAsset("preview", item.preview, { width:640, height:426 }),
      Promise.all(tileEntries.map(({ k, blob }) => snapshotBundleAsset("tile", blob, { tileKey:k }))),
      Promise.all(item.images.map(({ blob, ...image }) => snapshotBundleAsset("resource", blob, { resourceId:image.id, resourceType:"image", ...image }))),
      Promise.all(item.widgets.map((widget) => snapshotBundleAsset("widget", new Blob([JSON.stringify(widget)], { type:"application/json" }), { widgetId:widget.id, ...(widget.pluginId ? { pluginId:widget.pluginId } : {}) }))),
    ]);
    return {
      version:2,
      bundleVersion:2,
      mode:"snapshot",
      formatVersion:1,
      extensions:snapshotExtensionObject(item.bundleExtensions),
      id:item.id,
      createdAt:item.createdAt,
      updatedAt:item.updatedAt,
      name:item.name,
      projectId:item.projectId || SERVER_DEFAULT_PROJECT_ID,
      manifest:{
        format:"penecho-raster-tiles",
        formatVersion:1,
        canvasSize:{ width:SIZE, height:SIZE },
        tileSize:TILE,
        theme:item.theme,
        view:item.view,
        animations:item.animations,
        textBoxes:item.textBoxes,
        savedAt:new Date(item.updatedAt).toISOString(),
        extensions:snapshotExtensionObject(item.manifestExtensions),
      },
      assets:[...snapshotPreservedAssets(item.preservedAssets), ...tileAssets, ...widgetAssets, ...imageAssets, previewAsset],
    };
  }
  async function communityCanvasArtifact(name = "") {
    if (selectionAIBusy()) throw Error(t(selectionAIStatusKey()));
    await finalizeCanvasForSnapshot();
    if (!tiles.size && !state.images.length && !state.textBoxes.length && !state.preservedSnapshotAnimations.length && (!pluginEnabled("animation") || !state.animations.length) && !visibleWidgets().length) throw Error(t("emptyCanvas"));
    await prepareVisibleWidgetSnapshots(null, false);
    const previewCanvas=snapshotPreview(2048,1365),communityImages=await communityImagesForCanvas(previewCanvas,.78);
    previewCanvas.width=previewCanvas.height=1;
    const stamp=Date.now(),animations=serializedAnimations(),widgets=serializedWidgets(),textBoxes=storedTextBoxes(),images=storedImages(),
      tileEntries=typeof canvasDocumentsTileEntries === "function" ? await canvasDocumentsTileEntries() : await Promise.all([...tiles].map(async ([k, canvas]) => ({ k, blob:await canvasBlob(canvas) }))),
      preview=await snapshotPreviewBlob(),item={
        version:2,
        id:`community-${crypto.randomUUID?.() || stamp}`,
        createdAt:stamp,
        updatedAt:stamp,
        name:String(name || state.currentSnapshotName || "").trim().slice(0, 160),
        projectId:null,
        theme:state.theme,
        view:{ scale:state.scale, panX:state.panX, panY:state.panY, navigationLocked:state.navigationLocked },
        animations,
        widgets,
        textBoxes,
        images,
        preview,
        bundleExtensions:snapshotCanvasObjectExtensions(),
        manifestExtensions:snapshotExtensionObject(state.currentSnapshotManifestExtensions),
    };
    return { ...(await serverSnapshotPayload(item, tileEntries)), ...communityImages };
  }
  async function suggestCommunityMetadata({kind,artifact,current={}}) {
    const preview=artifact?.communityThumbnail||artifact?.communityPreview;
    if(!["widget","canvas"].includes(kind)||!preview)throw Error("Prepare the automatic share preview before using AI auto-fill.");
    const response=await fetch("/api/community/metadata",{
      method:"POST",
      credentials:"same-origin",
      headers:aiRequestHeaders({"Content-Type":"application/json"}),
      body:JSON.stringify({
        kind,
        preview,
        reasoningEffort:state.reasoningEffort,
        language:document.documentElement.lang==="zh"?"zh":"en",
        current:{
          name:String(current.name||"").slice(0,160),
          description:String(current.description||"").slice(0,1200),
          category:String(current.category||"productivity"),
          tags:Array.isArray(current.tags)?current.tags.slice(0,8):[],
          continuationPrompt:String(current.continuationPrompt||"").slice(0,500),
        },
        context:kind==="widget"?{title:String(artifact?.widget?.title||"").slice(0,120),pluginId:String(artifact?.widget?.pluginId||"").slice(0,64)}:{title:String(artifact?.name||"").slice(0,160)},
      }),
    }),body=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(body.message||body.error||`AI auto-fill failed (HTTP ${response.status}).`);
    return body.metadata;
  }
  async function importCommunityCanvasArtifact(artifact, origin = null) {
    const parsed = await readSnapshotBundle(artifact),stamp=Date.now(),id=`community-${crypto.randomUUID?.() || stamp}`,
      item={ ...parsed.item,id,createdAt:stamp,updatedAt:stamp,name:String(parsed.item.name || "Community Canvas").slice(0,160),projectId:null };
    const extensions=snapshotExtensionObject(item.bundleExtensions),
      sourceDocument=canvasDocumentIdentity.normalizeMetadata(extensions.penechoDocument);
    extensions.penechoWorkspace={version:1};
    if(sourceDocument) {
      extensions.penechoDocument={...sourceDocument,documentId:canvasClientId(),title:item.name,bindings:[],locators:[],processor:{kind:"penecho"}};
    }
    item.bundleExtensions=extensions;
    if (origin?.id && /^[0-9a-f-]{36}$/i.test(origin.id)) {
      item.bundleExtensions = {
        ...snapshotExtensionObject(item.bundleExtensions),
        penechoCommunity:{
          originItemId:origin.id,
          rootItemId:origin.rootItemId || origin.id,
          originName:String(origin.name || "").trim().slice(0, 160),
          originGeneration:Number.isInteger(origin.generation) && origin.generation >= 0 ? origin.generation : 0,
        },
      };
    }
    await saveDeviceSnapshot(item, parsed.tileEntries, null);
    // The imported public Canvas now has an explicit device identity. Load it
    // through that read-only store path instead of refreshing the currently
    // selected History location (which may be Cloud and unrelated to import).
    await requestLoadSnapshot(id, "device");
    return { id, name:item.name };
  }

  // The public Viewer is presentation runtime, not an import workflow. Restore
  // the published bundle directly into memory so opening a shared link never
  // writes duplicate snapshots into IndexedDB, refreshes the private history
  // library, or depends on editable-Canvas dialogs. Viewer CSS and the hand
  // tool keep the restored objects read-only while fitViewerCanvas() frames
  // the complete artifact instead of its publishing-time pan/zoom.
  async function viewCommunityCanvasArtifact(artifact) {
    if (window.PENECHO_CONFIG?.runtime !== "viewer" && !window.PENECHO_CONFIG?.liveShare) throw Error("Read-only Canvas viewing is unavailable in this runtime.");
    const parsed = await readSnapshotBundle(artifact),
      { item, tileEntries } = parsed,
      loadGeneration = ++state.snapshotLoadGeneration,
      loadIsCurrent = () => loadGeneration === state.snapshotLoadGeneration;
    if (item.widgets?.length) {
      if (!state.pluginCatalogLoaded && !state.pluginCatalogLoading) await loadPluginDocuments();
      const catalogDeadline = Date.now() + 15000;
      while (state.pluginCatalogLoading && Date.now() < catalogDeadline) await new Promise((resolve) => setTimeout(resolve, 40));
      const missingPlugin = item.widgets.find((widget) => !pluginManifests.has(widget?.pluginId));
      if (missingPlugin) throw Error(`The read-only Canvas needs the unavailable ${missingPlugin.pluginId || "Widget"} plugin.`);
    }
    await enableSnapshotWidgetPlugins(item.widgets);
    let decodedTiles = null;
    try {
      const [tileResult, imageResult] = await Promise.allSettled([
        decodeSnapshotTilesInBatches(tileEntries, loadIsCurrent).then((value) => (decodedTiles = value)),
        decodeSnapshotImagesInBatches(item.images, loadIsCurrent),
      ]);
      if (tileResult.status === "rejected") throw tileResult.reason;
      if (imageResult.status === "rejected") throw imageResult.reason;
      if (!decodedTiles || !imageResult.value || !loadIsCurrent()) throw Error("The read-only Canvas load was superseded.");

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
      for (const [key, canvas] of decodedTiles) {
        tiles.set(key, canvas);
        if (typeof canvasMarkTileDirty === "function") canvasMarkTileDirty(key);
      }
      decodedTiles.clear();
      state.currentSnapshotPreservedAssets = snapshotPreservedAssets(item.preservedAssets);
      restoreAnimations(item.animations);
      restoreWidgets(item.widgets);
      applyTheme(item.theme);
      restoreImages(imageResult.value);
      await restoreTextBoxes(item.textBoxes, 1);
      if (!loadIsCurrent()) throw Error("The read-only Canvas load was superseded.");

      // A viewer URL does not own a local snapshot. Preserve artifact extension
      // metadata for rendering, but keep the editable storage identity empty.
      state.currentSnapshotId = null;
      state.currentSnapshotName = String(item.name || "").slice(0, 160);
      state.currentSnapshotHasExplicitName = Boolean(state.currentSnapshotName.trim());
      state.currentCanvasSuggestedName = "";
      state.currentSnapshotLocation = null;
      state.currentSnapshotProjectId = null;
      state.currentSnapshotRevisionId = null;
      state.currentSnapshotBundleExtensions = snapshotExtensionObject(item.bundleExtensions);
      restoreSnapshotCanvasObjectOrder(item.bundleExtensions);
      state.currentSnapshotManifestExtensions = snapshotExtensionObject(item.manifestExtensions);
      state.dirty = null;
      state.snapshotSavedRevision = state.userRevision;
      setCanvasNavigationLocked(false);
      closeHistoryPanel();
      fitViewerCanvas();
      render();
      void refreshVisibleTextBoxQuality();
      return { id:String(item.id || ""), name:state.currentSnapshotName };
    } catch (error) {
      if (decodedTiles?.size) releaseSnapshotTileCanvases(decodedTiles);
      throw error;
    }
  }

  function communityLineageForArtifact(kind, artifact) {
    const lineage = kind === "widget"
      ? {
          originItemId:artifact?.widget?.communityOriginItemId,
          rootItemId:artifact?.widget?.communityRootItemId,
          originName:artifact?.widget?.communityOriginName,
          originGeneration:artifact?.widget?.communityOriginGeneration,
        }
      : artifact?.extensions?.penechoCommunity;
    return lineage && /^[0-9a-f-]{36}$/i.test(String(lineage.originItemId || ""))
      ? {
          parentItemId:lineage.originItemId,
          rootItemId:lineage.rootItemId || lineage.originItemId,
          parentName:String(lineage.originName || "").trim().slice(0, 160),
          parentGeneration:Number.isInteger(lineage.originGeneration) && lineage.originGeneration >= 0 ? lineage.originGeneration : null,
        }
      : null;
  }
  function publishedCommunityOrigin(item) {
    if (!item || !/^[0-9a-f-]{36}$/i.test(String(item.id || ""))) throw Error("PenEcho Cloud returned an invalid Craft confirmation.");
    return {
      originItemId:item.id,
      rootItemId:/^[0-9a-f-]{36}$/i.test(String(item.rootItemId || "")) ? item.rootItemId : item.id,
      originName:String(item.name || "").trim().slice(0, 160),
      originGeneration:Number.isInteger(item.generation) && item.generation >= 0 ? item.generation : 0,
    };
  }
  async function persistCurrentCanvasCommunityOrigin(origin) {
    state.currentSnapshotBundleExtensions = {
      ...snapshotExtensionObject(state.currentSnapshotBundleExtensions),
      penechoCommunity:origin,
    };
    if (state.currentSnapshotLocation !== "device" || !state.currentSnapshotId) return;
    const db = await snapshotDb(), transaction = db.transaction(SNAPSHOT_STORE, "readwrite"), store = transaction.objectStore(SNAPSHOT_STORE), item = await requestResult(store.get(state.currentSnapshotId));
    if (!item) return;
    item.bundleExtensions = { ...snapshotExtensionObject(item.bundleExtensions), penechoCommunity:origin };
    store.put(item);
    await transactionDone(transaction);
  }
  async function markPublishedCommunityOrigin(kind, artifact, item) {
    const origin = publishedCommunityOrigin(item);
    if (kind === "widget") {
      const widgetId = artifact?.widget?.id, widget = state.widgets.find((candidate) => candidate.id === widgetId);
      if (!widget) throw Error("The published Widget is no longer on this Canvas.");
      widget.communityOriginItemId = origin.originItemId;
      widget.communityRootItemId = origin.rootItemId;
      widget.communityOriginName = origin.originName;
      widget.communityOriginGeneration = origin.originGeneration;
      save();
      requestRender();
    } else if (kind === "canvas") await persistCurrentCanvasCommunityOrigin(origin);
    else throw Error("Unsupported Craft type.");
    return origin;
  }
