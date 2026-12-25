// Taking in what others changed.
  // Reload the open foreground Canvas when an agent modified non-widget content (native ink tiles, text boxes,
  // images, or object edits). Called when /canvas/pull signals `reload: true` or when a save hits `canvas_agent_changed`.
  async function projectLinesReloadFromServer(answer, { duringSave = false, quiet = false, stale = false, info:givenInfo = null } = {}) {
    const run = projectLinesRun, target = projectLinesTarget;
    if (!run.ready || (!duringSave && run.saving) || run.reloading || canvasDocuments.activeId !== run.documentId || projectLinesBusyForReload()) return false;
    run.reloading = true;
    try {
      const beforeKey = canvasDocumentsDraftKey();
      const hadUnsaved = projectLinesBehind().file;
      const before = projectLinesCaptureContentState();
      const prevCamera = { scale:state.scale, panX:state.panX, panY:state.panY, navigationLocked:state.navigationLocked === true };
      const info = givenInfo || await projectLinesRequest(`?${new URLSearchParams({ path:target.source, doc:target.doc })}`);
      if (projectLinesRun !== run || projectLinesTarget !== target || !run.ready || (!duringSave && run.saving) || canvasDocuments.activeId !== run.documentId || projectLinesBusyForReload()) return false;
      if (!info?.exists || !info.source) return false;
      // Another browser tab saved a newer revision while we were fetching: leave conflict handling to save.
      // A kept older copy is not that: the caller knows it is stale, and nothing here was drawn meanwhile.
      if (!stale && typeof info.base === "string" && info.base && run.base && info.base !== run.base) return false;
      const remote = await readSnapshotBundle(info.source);
      if (projectLinesRun !== run || projectLinesTarget !== target || !run.ready || (!duringSave && run.saving) || canvasDocuments.activeId !== run.documentId || projectLinesBusyForReload()) return false;
      // If the user started editing while fetching, abort so the next pull merges from the latest strokes.
      if (canvasDocumentsDraftKey() !== beforeKey) return false;
      const doc = canvasDocuments.records.get(run.documentId);
      if (!doc) return false;
      let stored = remote, mergedChanged = false;
      if (hadUnsaved) {
        if (typeof canvasMergeSaves !== "function" || typeof canvasMergeStored !== "function" || typeof canvasDocumentsActiveSnapshot !== "function") return false;
        const baseStored = run.baseStored?.item ? run.baseStored : null;
        const base = baseStored ? { item:baseStored.item, tiles:canvasMergeTileMap(baseStored.tileEntries) } : null;
        const local = { item:canvasDocumentsActiveSnapshot(), tiles:new Map([...tiles].map(([k, canvas]) => [k, { canvas }])) };
        const merged = await canvasMergeSaves({ base, local, remote:{ item:remote.item, tiles:canvasMergeTileMap(remote.tileEntries) }, pixels:canvasMergePixels });
        stored = await canvasMergeStored(merged);
        mergedChanged = Boolean(merged.changed);
        if (projectLinesRun !== run || projectLinesTarget !== target || !run.ready || (!duringSave && run.saving) || canvasDocuments.activeId !== run.documentId || projectLinesBusyForReload() || canvasDocumentsDraftKey() !== beforeKey) return false;
      }
      await canvasDocumentsShow(doc.id, null, { markSeen:false, replace:stored, clean:!mergedChanged });
      if (projectLinesRun !== run || projectLinesTarget !== target) return false;
      if (typeof info.base === "string") run.base = info.base;
      if (typeof info.sha === "string" && info.sha) run.sha = info.sha;
      else if (typeof answer?.sha === "string" && answer.sha) run.sha = answer.sha;
      if (typeof info.contentSig === "string" && info.contentSig) run.contentSig = info.contentSig;
      else if (typeof answer?.contentSig === "string" && answer.contentSig) run.contentSig = answer.contentSig;
      if (typeof info.widgetsSig === "string" && info.widgetsSig) run.widgetsSig = info.widgetsSig;
      else if (typeof answer?.widgetsSig === "string" && answer.widgetsSig) run.widgetsSig = answer.widgetsSig;
      run.baseStored = projectLinesCloneStored(remote);
      run.snapshotId = remote.item?.id || run.snapshotId || `lines-${Date.now()}`;
      run.createdAt = remote.item?.createdAt || run.createdAt || Date.now();
      run.redraw = info.behind === true;
      if (mergedChanged) {
        run.savedKey = run.pictureKey = "";
      } else {
        run.savedKey = run.pictureKey = canvasDocumentsDraftKey();
        canvasDocumentsDraft.savedKey = run.savedKey;
        projectLinesRemember(false);
      }
      const cacheKey = typeof projectLinesCacheKey === "function" ? projectLinesCacheKey(target.project, target.source) : "";
      if (cacheKey && !mergedChanged && run.sha) {
        void projectLinesCacheWrite(cacheKey, { sha:run.sha, base:run.base || "", stored:remote });
      } else if (cacheKey) {
        projectLinesCacheForget(cacheKey);
      }
      // Keep the user's current camera, then smoothly pan/zoom only if newly drawn AI content landed off-screen or illegible.
      canvasDocumentsApplyView(prevCamera);
      const focusBox = projectLinesDiffFocusBox(before, remote.tileEntries);
      if (focusBox) projectLinesFocusWidgets(focusBox, { onlyIfOffscreen:true });
      if (typeof window !== "undefined") window.projectLinesWelcomeSync?.();
      projectLinesSyncStripAvailability?.();
      requestRender();
      if (!quiet) setStatus(projectLinesZh() ? "AI 在这张画布上画了新内容。" : "AI drew on this Canvas.");
      return true;
    } catch { return false; }
    finally { run.reloading = false; }
  }
  async function projectLinesPull({ immediate = false } = {}) {
    const run = projectLinesRun;
    if (!run.ready || run.leaving || run.noPull || run.saving || run.reloading || document.hidden || state.drawing || canvasDocuments.activeId !== run.documentId) return;
    if (!immediate && !run.snapshotId) return;
    if (run.pulling) { if (immediate) run.pullAgain = true; return; }
    if (!immediate && performance.now() - run.inputAt < 1500) return;
    run.pulling = true;
    run.pullAgain = false;
    try {
      const payload = {
        path:projectLinesTarget.source,
        sources:projectLinesSources(),
        view:projectLinesSeenRect(),
        sha:run.sha || "",
        ...(run.base !== null ? { base:run.base } : {}),
        ...(run.contentSig ? { contentSig:run.contentSig } : {}),
        ...(run.widgetsSig ? { widgetsSig:run.widgetsSig } : {}),
      };
      const response = await projectLinesFetch(`/api/lines/projects/${encodeURIComponent(projectLinesTarget.project)}/canvas/pull`, { method:"POST", credentials:"same-origin", headers:{ accept:"application/json", "content-type":"application/json" }, body:JSON.stringify(payload) });
      // A server from before this could be asked, or a Canvas that has moved: either way there is nothing to take.
      // For a brand-new blank Canvas whose file is not on disk yet, a 404 is transient until the first save or agent draw.
      if (response.status === 409 || response.status === 410 || (response.status === 404 && run.snapshotId)) { run.noPull = true; return; }
      if (!response.ok) return;
      const answer = await response.json().catch(() => null);
      // What an agent drew on this Canvas is not for the one opened since.
      if (projectLinesRun !== run || !run.ready) return;
      if (typeof answer?.capture === "string" && answer.capture) void projectLinesSendView(answer.capture);
      if (answer?.reload === true) await projectLinesReloadFromServer(answer);
      else await projectLinesTake(answer);
    } catch { /* The next look tries again. */ }
    finally {
      run.pulling = false;
      if (run.pullAgain && projectLinesRun === run && run.ready) {
        run.pullAgain = false;
        void projectLinesPull({ immediate:true });
      }
    }
  }

  // ---------- The line beside the Canvas ----------
  // Every Canvas in a project has a panel that is its line: notes, Asks, what agents answered, Run with. It is the Projects page itself,
  // shown in its panel mode (apps/web/lines/embed.js), so the line reads and works here exactly as it does there.
  const projectLinesPanel = { element:null, frame:null, button:null, open:false, leaving:false };
  const projectLinesStripState = { attachedLine:"", attachedLabel:"", attachedStep:null, error:"", busy:false };
  const projectLinesMeta = { loaded:false, loading:null, projectTitle:"", lineTitle:"", topics:[] };
  function projectLinesActiveLineSlug() {
    return (/^(?:lines|topics)\/([^/]+)\.md$/.exec(projectLinesTarget?.doc || "") || [])[1] || "";
  }
  function projectLinesContextLineSlug() {
    return projectLinesActiveLineSlug() || projectLinesTarget?.originLine || "";
  }
  async function projectLinesEnsureMeta() {
    if (!projectLinesTarget || !projectLinesLocal()) return null;
    if (projectLinesMeta.loaded) return projectLinesMeta;
    if (projectLinesMeta.loading) return projectLinesMeta.loading;
    const target = projectLinesTarget;
    projectLinesMeta.loading = projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/state?for=rail`).then(data => {
      if (projectLinesTarget !== target) return null;
      projectLinesMeta.projectTitle = data?.project?.name || data?.project?.title || projectLinesTarget.project;
      const merged = [
        ...(Array.isArray(data?.lines) ? data.lines : []),
        ...(Array.isArray(data?.backlog) ? data.backlog : []),
        ...(Array.isArray(data?.landed) ? data.landed : []),
      ];
      projectLinesMeta.topics = merged.filter(item => item?.slug && !item.archived);
      const slug = projectLinesContextLineSlug();
      const matched = projectLinesMeta.topics.find(item => item.slug === slug);
      projectLinesMeta.lineTitle = matched?.title || projectLinesTarget.originLabel || slug || "";
      projectLinesMeta.loaded = true;
      projectLinesRenderContextStrip();
      return projectLinesMeta;
    }).catch(() => null).finally(() => { if (projectLinesTarget === target) projectLinesMeta.loading = null; });
    return projectLinesMeta.loading;
  }
  function projectLinesPanelAddress(step = "") {
    const { project, source, doc, originLine } = projectLinesTarget, line = (/^(?:lines|topics)\/([^/]+)\.md$/.exec(doc) || [])[1] || originLine || "";
    // A newly saved Ask may be absent from an open panel's cached Line. Load the specific Ask from fresh Line state.
    const query = new URLSearchParams({ embed:"panel", canvas:source, ...(step ? { ask:step } : {}) });
    return projectLinesAddress(`/projects.html?${query}#${encodeURIComponent(project)}/${line ? `line/${encodeURIComponent(line)}` : "newline"}${step ? `/${encodeURIComponent(step)}` : ""}`);
  }
  function projectLinesReloadPanel(step = "") {
    const frame = projectLinesPanel.frame;
    if (!frame || !projectLinesTarget) return;
    if (frame.getAttribute("src") && frame.contentWindow) {
      try {
        frame.contentWindow.postMessage({
          source:"penecho-canvas",
          switchPanel:{ project:projectLinesTarget.project, canvas:projectLinesTarget.source, line:projectLinesContextLineSlug(), step },
        }, location.origin);
        return;
      } catch {}
    }
    const nextSrc = projectLinesPanelAddress(step);
    if (frame.getAttribute("src") !== nextSrc) { frame.src = nextSrc; return; }
    try { frame.contentWindow?.location.reload(); } catch { frame.src = nextSrc; }
  }
  function projectLinesSyncStripAvailability() {
    const btn = document.querySelector("#projectLinesContextStrip .project-lines-strip-btn.primary");
    if (!btn || projectLinesStripState.busy) return;
    const isAdded = Boolean(projectLinesTarget?.doc) && projectLinesTarget.doc === `lines/${projectLinesTarget?.originLine || projectLinesStripState.attachedLine}.md`;
    if (!isAdded) btn.disabled = projectLinesBlank();
  }
  function projectLinesLineDisplayName(slug) {
    const matched = projectLinesMeta.topics.find(item => item.slug === slug);
    return matched?.title || projectLinesTarget?.originLabel || projectLinesMeta.lineTitle || slug || "";
  }
