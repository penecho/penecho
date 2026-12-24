// Saving.
  async function saveServerSnapshot(item, tileEntries, overwriteId) {
    const response = await fetch(overwriteId ? `/api/canvases/${encodeURIComponent(overwriteId)}` : "/api/canvases", {
      method:overwriteId ? "PUT" : "POST",
      credentials:"same-origin",
      headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
      body:JSON.stringify(await serverSnapshotPayload(item, tileEntries)),
    });
    await snapshotApiResponse(response);
  }
  // A guest's folder project, and a signed-out app's, keep their Canvases with
  // the folder page's server, not in a Cloud library.
  function folderPageCanvasPath(id = "") {
    const config = window.PENECHO_CONFIG || {};
    return (config.folderProject?.guest || config.folderProject?.localProjectId) && config.browserDraftId ? `/api/v1/mcp/workspaces/${encodeURIComponent(config.browserDraftId)}/project/canvases${id ? `/${encodeURIComponent(id)}` : ""}` : "";
  }
  async function saveCloudSnapshot(item, tileEntries, overwriteId, options) {
    const bundle = await serverSnapshotPayload(item, tileEntries), { baseRevisionId:knownBase, replace = false } = options || {};
    if (overwriteId) {
      const post = (baseRevisionId) => fetch(folderPageCanvasPath(overwriteId) ? `${folderPageCanvasPath(overwriteId)}/save` : `/api/cloud/canvases/${encodeURIComponent(overwriteId)}/save`, {
          method:"POST",
          credentials:"same-origin",
          headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
          body:JSON.stringify({ baseRevisionId, bundle, ...(replace ? { replace:true } : {}) }),
        });
      // A folder project's autosave names the save its changes start from; a
      // newer save from another page comes back as a conflict to merge.
      if (knownBase) {
        const body = await snapshotApiResponse(await post(knownBase)).catch((error) => {
          throw error.status === 409 ? Object.assign(Error(t("cloudCanvasConflict")), { code:"revision_conflict", status:409 }) : error;
        });
        return { id:overwriteId, revisionId:body?.revision?.id || null };
      }
      const existing = snapshotItems.find((entry) => entry.id === overwriteId);
      let retried = false;
      const attempt = async (baseRevisionId) => snapshotApiResponse(await post(baseRevisionId)).catch(async (error) => {
        if (error.status === 409) {
          await refreshSnapshots();
          // Another live copy saved first. Live copies converge, so save on top of it once.
          const latest = snapshotItems.find((entry) => entry.id === overwriteId)?.currentRevisionId;
          if (!retried && latest && typeof liveCanvas === "object" && liveCanvas.target?.canvas === overwriteId && liveCanvas.status === "live") {
            retried = true;
            return attempt(latest);
          }
          throw Error(t("cloudCanvasConflict"));
        }
        throw error;
      });
      const body = await attempt(existing?.currentRevisionId || state.currentSnapshotRevisionId || null);
      return { id:overwriteId, revisionId:body?.revision?.id || null };
    }
    const projectId = item.projectId || selectedCloudSaveProjectId();
    if (!projectId) throw Error(t("snapshotLibraryLoadFailed").replace("{location}", snapshotLocationLabel("cloud")));
    const response = await fetch(folderPageCanvasPath() || `/api/cloud/projects/${encodeURIComponent(projectId)}/save`, {
        method:"POST",
        credentials:"same-origin",
        headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify({ name:item.name || "Untitled Canvas", bundle }),
      }),
      body = await snapshotApiResponse(response);
    if (!body?.canvas?.id || !body?.revision?.id) throw Error("PenEcho Cloud returned an invalid save confirmation");
    return { id:body.canvas.id, revisionId:body.revision.id };
  }
  // autosave: { quiet } neither announces the save nor reloads the Library;
  // { baseRevisionId, replace } save on top of a known Cloud save, replacing it.
  async function saveSnapshot({ overwriteId = null, name = null, location = state.snapshotLocation, allowEmpty = false } = {}, autosave) {
    const { quiet = false, baseRevisionId, replace = false } = autosave || {};
    if (selectionAIBusy()) {
      setStatusKey(selectionAIStatusKey());
      return null;
    }
    if (!SNAPSHOT_LOCATIONS.has(location)) throw Error("Invalid snapshot location");
    if (overwriteId && state.currentSnapshotLocation !== location) throw Error(t("noCurrentSnapshot"));
    await finalizeCanvasForSnapshot();
    // Restored Widget source is saveable content even while its renderer or
    // plugin manifest is still loading after an authentication round trip.
    if (!allowEmpty && !tiles.size && !state.images.length && !state.textBoxes.length && !state.preservedSnapshotAnimations.length && (!pluginEnabled("animation") || !state.animations.length) && !state.widgets.length) {
      setStatusKey("emptyCanvas");
      return null;
    }
    // Every new Cloud save resolves its destination here. Deep links skip the
    // Library prefetch, and title/close/copy saves may never open the Library.
    // Fetch after any storage switch so it cannot clear the resolved projects.
    if (location === "cloud" && !overwriteId && !(quiet && (window.PENECHO_CONFIG?.folderProject?.cloudProjectId || window.PENECHO_CONFIG?.folderProject?.guestProjectId || window.PENECHO_CONFIG?.folderProject?.localProjectId))) await cloudSnapshotItems();
    // Widget source is authoritative; preview failure must not prevent saving it.
    await prepareVisibleWidgetSnapshots(null, true);
    const savedUserRevision = state.userRevision,
      savedRecoveryCommitVersion = typeof canvasDocumentsDraft!=="undefined" ? canvasDocumentsDraft?.commitVersion : null;
    const nameInput = document.querySelector("#historyName"),
      existing = overwriteId ? snapshotItems.find((item) => item.id === overwriteId) : null,
      id = overwriteId || `${Date.now()}-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`,
      now = Date.now(),
      createdAt = overwriteId ? existing?.createdAt || now : now,
      updatedAt = now,
      animations = serializedAnimations(),
      widgets = serializedWidgets(),
      textBoxes = storedTextBoxes(),
      images = storedImages(),
      tileEntries = typeof canvasDocumentsTileEntries === "function" ? await canvasDocumentsTileEntries() : await Promise.all([...tiles].map(async ([k, canvas]) => ({ k, blob: await canvasBlob(canvas) }))),
      preview = location === "cloud" ? await cloudSnapshotPreviewBlob() : await snapshotPreviewBlob(),
      requestedName = String(name === null ? nameInput.value || state.currentCanvasSuggestedName : name).trim().slice(0, 48),
      item = {
        version:2,
        id,
        createdAt,
        updatedAt,
        name: requestedName || (overwriteId
          ? (existing ? existing.name : state.currentSnapshotName)
          : (state.currentSnapshotHasExplicitName ? state.currentSnapshotName : "") || (location === "cloud" ? "Untitled Canvas" : "")),
        projectId:location === "server"
          ? overwriteId
            ? existing?.projectId || state.currentSnapshotProjectId || SERVER_DEFAULT_PROJECT_ID
            : selectedServerSaveProjectId()
          : location === "cloud"
            ? overwriteId
              ? existing?.projectId || state.currentSnapshotProjectId || selectedCloudSaveProjectId()
              : selectedCloudSaveProjectId()
          : null,
        theme: state.theme,
        view: { scale: state.scale, panX: state.panX, panY: state.panY, navigationLocked:state.navigationLocked, ...(typeof canvasDocumentsSavedView==="function"?{region:canvasDocumentsSavedView().region}:{}) },
        tileCount: tileEntries.length,
        animationCount: animations.length,
        animations,
        widgetCount: widgets.length,
        widgets,
        textBoxCount:textBoxes.length,
        textBoxes,
        imageCount: images.length,
        images,
        preview,
        bundleExtensions:typeof canvasDocumentsSaveMetadata==="function"?canvasDocumentsSaveMetadata({copy:!overwriteId&&Boolean(state.currentSnapshotId)}):snapshotCanvasObjectExtensions(),
        manifestExtensions:snapshotExtensionObject(state.currentSnapshotManifestExtensions),
        preservedAssets:snapshotPreservedAssets(state.currentSnapshotPreservedAssets),
      };
    if (overwriteId && !existing && overwriteId !== state.currentSnapshotId) throw Error(t("noCurrentSnapshot"));
    let storedId = id,
      storedRevisionId = null;
    if (location === "server") await saveServerSnapshot(item, tileEntries, overwriteId);
    else if (location === "cloud") {
      const saved = await saveCloudSnapshot(item, tileEntries, overwriteId, { baseRevisionId, replace });
      storedId = saved.id;
      storedRevisionId = saved.revisionId;
    } else await saveDeviceSnapshot(item, tileEntries, overwriteId);
    nameInput.value = "";
    state.currentSnapshotId = storedId;
    state.currentSnapshotName = snapshotName(item);
    state.currentSnapshotHasExplicitName = Boolean(String(item.name||"").trim());
    state.currentCanvasSuggestedName = "";
    state.currentSnapshotLocation = location;
    state.currentSnapshotProjectId = item.projectId;
    state.currentSnapshotRevisionId = storedRevisionId;
    state.currentSnapshotBundleExtensions = snapshotExtensionObject(item.bundleExtensions);
    state.currentSnapshotManifestExtensions = snapshotExtensionObject(item.manifestExtensions);
    state.currentSnapshotPreservedAssets = snapshotPreservedAssets(item.preservedAssets);
    state.snapshotSavedRevision = savedUserRevision;
    if(typeof canvasDocumentsDidSave==="function")await canvasDocumentsDidSave(item,location,storedId,tileEntries,savedRecoveryCommitVersion);
    canvasAgentCanvasDidPersist(location, storedId);
    if (quiet) {
      const listed = snapshotItems.find((entry) => entry.id === storedId);
      if (listed) Object.assign(listed, { name:item.name, updatedAt:item.updatedAt, currentRevisionId:storedRevisionId });
    } else {
      await refreshSnapshots();
      window.PenEchoStudioNavigator?.refreshSource?.(location, { force:true });
      setStatusKey(overwriteId ? "snapshotOverwritten" : "snapshotSaved");
    }
    window.PenEchoStudioNavigator?.updateDocument?.();
    if (typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("penecho:canvas-saved", { detail:{ location, id:storedId, projectId:item.projectId || null } }));
    window.dispatchEvent(new Event("penecho:live-share-context-changed"));
    return storedId;
  }
