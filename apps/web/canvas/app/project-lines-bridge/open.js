// Opening it.
  // stop: another Canvas was asked for meanwhile (projectLinesTurn). This one then goes no further than it must, and shows nothing.
  async function projectLinesOpen(stop = null) {
    const { source, doc:docPath, title } = projectLinesTarget, wanted = () => stop?.throwIfAborted();
    const hasCache = typeof projectLinesCacheKey === "function";
    const cacheKey = hasCache ? projectLinesCacheKey(projectLinesTarget.project, source) : "";
    const cachedMeta = hasCache && !projectLinesTarget.fresh ? projectLinesCachePeekSha(cacheKey) : null;
    // A copy this browser holds is shown at once; the folder is asked after it is on screen, and a changed one is swapped in.
    // A new Canvas, one opened to draw a picture on, and unsaved work in this browser still take the full path below.
    const quickMcp = projectLinesTarget.quickMcp === true || (typeof location !== "undefined" && new URLSearchParams(location.search).get("quickMcp") === "1");
    const keptMeta = cachedMeta?.sha && !projectLinesTarget.fresh && !projectLinesTarget.draft && !projectLinesTarget.seed && !projectLinesTarget.picture && !quickMcp ? cachedMeta : null;
    if (keptMeta && typeof projectLinesCacheRead === "function") {
      const kept = await projectLinesCacheRead(cacheKey, keptMeta.sha);
      wanted();
      if (kept) {
        await canvasDocumentsStartDraft(false);
        await canvasDocumentsSettleDraft(5000, { finalize:true });
        wanted();
        projectLinesRun.documentId = `doc-${await canvasAgentHash(`lines:${projectLinesHost ? projectLinesHost.account + ":" : ""}${projectLinesTarget.project}:${source}`)}`;
        wanted();
        projectLinesRememberDoc(projectLinesRun.documentId);
        const existing = canvasDocuments.records.get(projectLinesRun.documentId);
        if (!(existing && projectLinesWasUnsaved())) {
          if (existing && canvasDocumentsIsActive(existing)) await canvasDocumentsClose(existing.id);
          else if (existing) canvasDocuments.records.delete(existing.id);
          projectLinesRun.base = typeof keptMeta.base === "string" ? keptMeta.base : null;
          projectLinesRun.sha = keptMeta.sha;
          const record = canvasDocumentsRecord({ documentId:projectLinesRun.documentId, title:title || kept.item.name || (projectLinesZh() ? "项目画布" : "Project Canvas"), context:"" }, kept);
          await canvasDocumentsPersist(record);
          wanted();
          canvasDocuments.records.set(record.id, record);
          await canvasDocumentsShow(record.id, null);
          projectLinesRun.baseStored = projectLinesCloneStored(kept);
          projectLinesRun.createdAt = kept.item.createdAt || 0;
          projectLinesRun.snapshotId = kept.item.id || "";
          projectLinesRun.savedKey = projectLinesRun.pictureKey = canvasDocumentsDraftKey();
          canvasDocumentsDraft.savedKey = projectLinesRun.savedKey;
          canvasDocumentsRender();
          projectLinesRestoreView();
          projectLinesRun.ready = true;
          projectLinesTarget.fresh = false; projectLinesTarget.picture = null;
          window.projectLinesViewChanged = (flush = false) => projectLinesRememberView(flush);
          // Unchanged: take its version tags. Changed: the new copy is swapped in unless something was drawn here
          // meanwhile; then the next pull or save merges it.
          const task = projectLinesRevalidateCache(cacheKey, keptMeta).catch(() => null).finally(() => {
            if (projectLinesRun.revalidating === task) projectLinesRun.revalidating = null;
          });
          projectLinesRun.revalidating = task;
          return;
        }
      }
    }
    const query = new URLSearchParams({ path:source, doc:docPath });
    if (cachedMeta?.sha) query.set("haveSha", cachedMeta.sha);
    if (cachedMeta?.base) query.set("haveRev", cachedMeta.base);
    // A new Canvas is not in the folder yet, and there is nothing to read.
    let info = projectLinesTarget.fresh ? { exists:false, source:null, base:"", context:"" } : await projectLinesRequest(`?${query}`, null, stop);
    wanted();
    // Load the recovery records, but do not decode and show the previous Canvas
    // only to replace it. The selected Canvas's unsaved copy is restored below.
    await canvasDocumentsStartDraft(false);
    await canvasDocumentsSettleDraft(5000, { finalize:true });
    wanted();
    projectLinesRun.documentId = `doc-${await canvasAgentHash(`lines:${projectLinesHost ? projectLinesHost.account + ":" : ""}${projectLinesTarget.project}:${source}`)}`;
    wanted();
    projectLinesRememberDoc(projectLinesRun.documentId);
    const existing = canvasDocuments.records.get(projectLinesRun.documentId);
    projectLinesRun.base = typeof info.base === "string" ? info.base : null;
    projectLinesRun.sha = typeof info.sha === "string" ? info.sha : "";
    projectLinesRun.contentSig = typeof info.contentSig === "string" ? info.contentSig : "";
    projectLinesRun.widgetsSig = typeof info.widgetsSig === "string" ? info.widgetsSig : "";
    // A picture that never reached the folder stays as you left it. Otherwise the file in the folder is what opens.
    if (existing && projectLinesWasUnsaved()) {
      // It started from the version it remembers, not from the one in the folder now: if another page saved since, the first save says so.
      const started = projectLinesUnsavedBase();
      if (started !== null && projectLinesRun.base !== null) projectLinesRun.base = started;
      projectLinesRun.baseStored = null;
      await canvasDocumentsShow(existing.id, null);
      projectLinesRun.savedKey = projectLinesRun.pictureKey = "";
    } else {
      if (existing && canvasDocumentsIsActive(existing)) await canvasDocumentsClose(existing.id);
      else if (existing) canvasDocuments.records.delete(existing.id);
      projectLinesRun.seeded = !info.exists && Boolean(projectLinesTarget.seed || projectLinesTarget.picture);
      let stored = null;
      if (hasCache && info.exists && info.unchanged === true) {
        stored = await projectLinesCacheRead(cacheKey, info.sha || cachedMeta?.sha || "");
        wanted();
        if (!stored) {
          // Local browser cache was evicted; transparently re-fetch full bundle without haveSha.
          projectLinesCacheForget(cacheKey);
          info = await projectLinesRequest(`?${new URLSearchParams({ path:source, doc:docPath })}`, null, stop);
          wanted();
          projectLinesRun.base = typeof info.base === "string" ? info.base : projectLinesRun.base;
          projectLinesRun.sha = typeof info.sha === "string" ? info.sha : "";
          projectLinesRun.contentSig = typeof info.contentSig === "string" ? info.contentSig : "";
          projectLinesRun.widgetsSig = typeof info.widgetsSig === "string" ? info.widgetsSig : "";
        }
      }
      if (!stored) {
        stored = info.exists ? await readSnapshotBundle(info.source) : projectLinesRun.seeded ? await projectLinesSeeded() : { item:{ widgets:[], textBoxes:[], images:[], animations:[], theme:state.theme }, tileEntries:[] };
        wanted();
        if (hasCache && info.exists && typeof info.sha === "string" && info.sha) {
          void projectLinesCacheWrite(cacheKey, { sha:info.sha, base:info.base || "", stored });
        }
      }
      const record = canvasDocumentsRecord({ documentId:projectLinesRun.documentId, title:title || stored.item.name || (projectLinesZh() ? "项目画布" : "Project Canvas"), context:info.context || "" }, stored);
      await canvasDocumentsPersist(record);
      wanted();
      canvasDocuments.records.set(record.id, record);
      await canvasDocumentsShow(record.id, null);
      projectLinesRun.baseStored = projectLinesCloneStored(stored);
      projectLinesRun.createdAt = stored.item.createdAt || 0;
      projectLinesRun.snapshotId = stored.item.id || "";
      projectLinesRun.savedKey = projectLinesRun.pictureKey = canvasDocumentsDraftKey();
      canvasDocumentsDraft.savedKey = projectLinesRun.savedKey;
      projectLinesRun.redraw = info.behind === true;
    }
    canvasDocumentsRender();
    // Opened to draw on, whatever it holds: the pen is in your hand.
    if (projectLinesTarget.draft) setCanvasMode("pen");
    projectLinesRestoreView();
    projectLinesRun.ready = true;
    // Opened again from here (Try again), it is read from the folder.
    projectLinesTarget.fresh = false; projectLinesTarget.picture = null;
    window.projectLinesViewChanged = (flush = false) => projectLinesRememberView(flush);
  }
  // The kept copy is on screen. The folder now says whether it is still the file there; when it is not, the same
  // careful swap a pull makes brings the new one in, keeping anything drawn here meanwhile.
  async function projectLinesRevalidateCache(cacheKey, cachedMeta) {
    const run = projectLinesRun, target = projectLinesTarget;
    let info = null;
    // The page already asked the folder on its way in; that answer is the one to use.
    const early = window.projectLinesCanvasLoad;
    if (early?.url) {
      try {
        const url = new URL(early.url, location.origin);
        if (url.searchParams.get("path") === target.source && decodeURIComponent(url.pathname) === `/api/lines/projects/${target.project}/canvas`) {
          window.projectLinesCanvasLoad = null;
          const response = await early.response;
          if (response?.ok) info = await response.json().catch(() => null);
        }
      } catch { /* Ask again below. */ }
    }
    if (!info) {
      const query = new URLSearchParams({ path:target.source, doc:target.doc, haveSha:cachedMeta.sha });
      if (cachedMeta.base) query.set("haveRev", cachedMeta.base);
      try { info = await projectLinesRequest(`?${query}`); } catch { return false; }
    }
    if (projectLinesRun !== run || projectLinesTarget !== target || !run.ready) return false;
    const adopt = () => {
      if (typeof info.base === "string") run.base = info.base;
      if (typeof info.sha === "string" && info.sha) run.sha = info.sha;
      if (typeof info.contentSig === "string") run.contentSig = info.contentSig;
      if (typeof info.widgetsSig === "string") run.widgetsSig = info.widgetsSig;
      if (info.behind === true) run.redraw = true;
    };
    if (info?.unchanged === true) { adopt(); return true; }
    if (!info?.exists) return false;
    if (typeof projectLinesReloadFromServer !== "function") return false;
    return projectLinesReloadFromServer(info, { quiet:true, stale:true, info });
  }
  // The picture a new Canvas was opened to draw on, where it is on screen: the cover carries the picture you clicked onto it.
  function projectLinesLanding() {
    const image = projectLinesRun.seeded && projectLinesRun.ready && state.images[0];
    if (!image) return null;
    const box = view.getBoundingClientRect();
    return { left:box.left + state.panX + image.x * state.scale, top:box.top + state.panY + image.y * state.scale, width:image.w * state.scale, height:image.h * state.scale };
  }
  function projectLinesBlank() {
    return !tiles.size && !state.images.length && !state.textBoxes.length && !state.preservedSnapshotAnimations.length && !state.animations.length && !state.widgets.length;
  }
  function projectLinesCanSave() {
    return projectLinesRun.ready && !projectLinesRun.elsewhere && canvasDocuments.activeId === projectLinesRun.documentId && !canvasDocumentsDraftBusy() && !selectionAIBusy()
      && !(typeof canvasAgent !== "undefined" && (canvasAgent.running || canvasAgent.requestPending));
  }
  const projectLinesPng = exported => new Promise((resolve, reject) => { canvasBlob(exported).then(blob => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); }, reject); });
  // quiet: a picture drawn on its own (an autosave, a redraw), which keeps the pictures of Widgets nobody touched.
  function projectLinesRenderPicture({ quiet = false } = {}) {
    const padding = state.images.length ? PROJECT_LINES_IMAGE_PADDING : undefined;
    return renderExportCanvas(null, null, PROJECT_LINES_PICTURE_PIXELS, padding, quiet);
  }
  // Fast 320px preview Blob using existing canvas tiles + cached widget snapshots (skips 2560x1600 rasterization and non-quiet widget re-capture).
  async function projectLinesQuickPreviewBlob(maxWidth = 320) {
    let preview = null;
    try {
      let width = maxWidth, height = Math.round(maxWidth * 2 / 3);
      const bounds = typeof projectLinesContentBounds === "function" ? projectLinesContentBounds() : null;
      if (bounds && bounds.w > 0 && bounds.h > 0) {
        const aspect = bounds.w / bounds.h;
        if (aspect >= 1) {
          width = maxWidth;
          height = Math.max(64, Math.min(maxWidth, Math.round(maxWidth / aspect)));
        } else {
          height = maxWidth;
          width = Math.max(64, Math.min(maxWidth, Math.round(maxWidth * aspect)));
        }
      }
      preview = typeof snapshotPreview === "function" ? snapshotPreview(width, height) : null;
      if (preview) {
        try {
          const blob = await canvasBlob(preview, "image/webp", 0.82);
          if (blob) return blob;
        } catch {}
        const blob = await canvasBlob(preview, "image/png");
        if (blob) return blob;
      }
    } catch {}
    finally {
      if (preview) { try { preview.width = preview.height = 1; } catch {} }
    }
    return typeof dataUrlBlob === "function"
      ? dataUrlBlob("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
      : new Blob([], { type:"image/png" });
  }
  // This Canvas as the folder keeps it: the bundle, and its picture when asked for. fresh: as a new Canvas of its own.
  async function projectLinesBundle({ picture = true, part = () => {}, fresh = false, quiet = false } = {}) {
    const key = canvasDocumentsDraftKey();
    part("widgets");
    // An autosave keeps the pictures of untouched Widgets (widgetSnapshotUntouched); a save you ask for draws them all again.
    await prepareVisibleWidgetSnapshots(null, true, null, false, undefined, quiet);
    part("tiles");
    // The draft copy of this Canvas has every tile encoded already. Reuse cached tile blobs when draft copy is behind.
    await canvasDocumentsFlushDraft().catch(() => {});
    const kept = canvasDocumentsDraft.savedKey === key && key === canvasDocumentsDraftKey() ? canvasDocumentsCurrent()?.stored?.tileEntries : null;
    const tileEntries = kept?.length === tiles.size
      ? kept
      : (typeof canvasDocumentsTileEntries === "function"
        ? await canvasDocumentsTileEntries()
        : await Promise.all([...tiles].map(async ([k, canvas]) => ({ k, blob:await canvasBlob(canvas) }))));
    part("preview");
    const now = Date.now(), name = String(currentCanvasDisplayName() || projectLinesTarget.title || "").slice(0, 48);
    const animations = serializedAnimations(), widgets = serializedWidgets(), textBoxes = storedTextBoxes(), images = storedImages();
    if (!fresh) { projectLinesRun.snapshotId ||= `lines-${now}`; projectLinesRun.createdAt ||= now; }
    const manifestExtensions = snapshotExtensionObject(state.currentSnapshotManifestExtensions);
    const seenRect = typeof projectLinesSeenRect === "function" ? projectLinesSeenRect() : null;
    if (seenRect) manifestExtensions["penecho.lines"] = { ...(manifestExtensions["penecho.lines"] || {}), viewBox:seenRect };
    const item = { version:2, id:fresh ? `lines-${now}` : projectLinesRun.snapshotId, createdAt:fresh ? now : projectLinesRun.createdAt, updatedAt:now, name, projectId:SERVER_DEFAULT_PROJECT_ID, theme:state.theme,
      view:{ scale:state.scale, panX:state.panX, panY:state.panY, navigationLocked:state.navigationLocked },
      tileCount:tileEntries.length, animationCount:animations.length, animations, widgetCount:widgets.length, widgets, textBoxCount:textBoxes.length, textBoxes, imageCount:images.length, images,
      preview:await snapshotPreviewBlob(), bundleExtensions:snapshotCanvasObjectExtensions(), manifestExtensions, preservedAssets:snapshotPreservedAssets(state.currentSnapshotPreservedAssets) };
    part("bundle");
    const source = await serverSnapshotPayload(item, tileEntries);
    let png = null, pictureFailed = false;
    if (picture) {
      part("picture");
      try {
        const exported = await projectLinesRenderPicture({ quiet });
        part("picture-encode");
        png = exported ? await projectLinesPng(exported) : null;
        if (!png && !projectLinesBlank()) pictureFailed = true;
      } catch (error) {
        if (error === PROJECT_LINES_GAVE_WAY) throw error;
        pictureFailed = true;
        if (typeof debug === "function") debug("project-lines-picture-failed", { error:String(error?.message || error).slice(0, 300) });
        console.warn("PenEcho project picture capture failed:", error);
      }
    }
    return { key, name, source, png, ...(pictureFailed ? { pictureFailed:true } : {}) };
  }
  // This page's work as a new Canvas of its own in the project, next to the one another page saved.
  async function projectLinesKeepCopy() {
    const zh = projectLinesZh(), { name, source, png } = await projectLinesBundle({ fresh:true });
    const response = await projectLinesFetch(`/api/lines/projects/${encodeURIComponent(projectLinesTarget.project)}/canvases`, { method:"POST", credentials:"same-origin", headers:{ accept:"application/json", "content-type":"application/json" },
      body:JSON.stringify({ title:`${name || (zh ? "画布" : "Canvas")} ${zh ? "副本" : "copy"}`, source, png }) });
    const made = await response.json().catch(() => ({}));
    if (!response.ok || !made.source) throw Error(made.message || made.error || (zh ? "未能另存。" : "The copy could not be made."));
    projectLinesRemember(false);
    return made;
  }
  function projectLinesIsTechnicalError(raw) {
    return !raw || /Failed to execute '|CanvasRenderingContext2D|DOMException|HTMLCanvasElement|^(?:TypeError|RangeError|ReferenceError|SyntaxError|SecurityError|InvalidStateError|IndexSizeError|QuotaExceededError)\b|Cannot read propert|is not a function|of null|of undefined/i.test(raw);
  }
  // Two pages had this Canvas open and the other one saved. This page's work is not written over it and is not thrown away:
  // it stays here until you open the saved one, or keep this one as a Canvas of its own.
  function projectLinesShowElsewhere() {
    if (document.getElementById("projectLinesElsewhere")) return;
    const zh = projectLinesZh(), bar = document.createElement("div");
    bar.id = "projectLinesElsewhere"; bar.className = "project-lines-elsewhere"; bar.setAttribute("role", "alert");
    const say = document.createElement("span"), keep = document.createElement("button"), open = document.createElement("button");
    say.textContent = zh ? "这张画布已在另一个页面保存过。" : "This Canvas was saved from another page.";
    keep.type = open.type = "button"; open.className = "primary";
    keep.textContent = zh ? "把我的另存为副本" : "Keep mine as a copy";
    open.textContent = zh ? "打开已保存的" : "Open the saved one";
    open.addEventListener("click", () => { projectLinesRemember(false); location.reload(); });
    keep.addEventListener("click", async () => {
      keep.disabled = open.disabled = true;
      try {
        const made = await projectLinesKeepCopy();
        if (projectLinesInShell) {
          projectLinesRun.ready = false;
          await canvasDocumentsClose(projectLinesRun.documentId).catch(() => {});
          projectLinesShellTell({ open:{ project:projectLinesTarget.project, source:made.source, title:made.title || "", back:projectLinesTarget.back || "" } });
          return;
        }
        const address = new URL(location.href);
        address.searchParams.set("linesCanvas", made.source); address.searchParams.set("linesTitle", made.title || "");
        for (const gone of ["linesDoc", "linesDraft"]) address.searchParams.delete(gone);
        location.href = address;
      } catch (error) {
        keep.disabled = open.disabled = false;
        const raw = String(error?.message || "").trim();
        const technical = projectLinesIsTechnicalError(raw);
        if (technical) console.warn("PenEcho keep copy failed:", error);
        setStatus(technical ? (zh ? "未能另存副本，请重试。" : "The copy could not be made. Try again.") : raw);
      }
    });
    bar.append(say, keep, open);
    document.body.append(bar);
    setStatus(say.textContent);
  }
