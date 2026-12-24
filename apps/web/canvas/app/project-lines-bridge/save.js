// Saving it.
  // picture: also write the PNG of the whole Canvas. quiet: an autosave, which gives way as soon as you draw again.
  async function projectLinesSave({ picture = true, quiet = false } = {}) {
    const run = projectLinesRun, target = projectLinesTarget;
    while (run.saving) { const turn = await projectLinesSaveTurn(run, { picture, quiet }); if (turn) return turn.join; }
    const started = performance.now();
    // Each part is marked, so tooling/bench/measure-stroke-latency.cjs can say which part held the page up.
    const part = name => {
      performance.mark(`penecho-lines-save:${name}`);
      if (quiet && (run.inputAt > started || state.drawing)) throw PROJECT_LINES_GAVE_WAY;
    };
    // The kept copy was shown first; what is saved must start from what the folder said about it.
    if (run.revalidating) await run.revalidating.catch(() => {});
    while (run.saving) { const turn = await projectLinesSaveTurn(run, { picture, quiet }); if (turn) return turn.join; }
    run.savingAs = { picture, quiet };
    run.saving = (async () => {
      projectLinesRemember(true);
      let attempt = 0, bundled = null, answer = null;
      while (true) {
        bundled = await projectLinesBundle({ picture, part, quiet });
        part("send");
        // What was bundled is the Canvas in front. It is only ever written to that Canvas's own file.
        if (projectLinesRun !== run || projectLinesTarget !== target || !projectLinesInFront()) throw quiet ? PROJECT_LINES_GAVE_WAY : Error(projectLinesZh() ? "保存时打开了另一张画布，请重试。" : "Another Canvas was opened while this one was being saved. Try again.");
        const view = typeof projectLinesSeenRect === "function" ? projectLinesSeenRect() : null;
        try {
          answer = await projectLinesRequest("", {
            path:target.source, doc:target.doc, title:target.title || bundled.name, summary:target.summary,
            source:bundled.source, png:bundled.png,
            ...(view ? { view } : {}),
            ...(run.base === null ? {} : { base:run.base }),
            sha:run.sha || "",
            ...(run.contentSig ? { contentSig:run.contentSig } : {}),
            ...(run.widgetsSig ? { widgetsSig:run.widgetsSig } : {}),
          });
          break;
        } catch (error) {
          if (error?.code !== "canvas_agent_changed" || attempt >= 2) throw error;
          attempt++;
          if (quiet && (run.inputAt > started || state.drawing)) throw PROJECT_LINES_GAVE_WAY;
          const merged = await projectLinesReloadFromServer(error, { duringSave:true });
          if (!merged) throw quiet ? PROJECT_LINES_GAVE_WAY : error;
        }
      }
      const { key } = bundled;
      if (typeof answer.base === "string") run.base = answer.base;
      if (typeof answer.sha === "string") run.sha = answer.sha;
      if (typeof answer.contentSig === "string") run.contentSig = answer.contentSig;
      if (typeof answer.widgetsSig === "string") run.widgetsSig = answer.widgetsSig;
      performance.mark("penecho-lines-save:done");
      const pictureConfirmed = Boolean(picture && bundled.png && !bundled.pictureFailed && answer && typeof answer.picture === "string" && answer.picture);
      run.savedKey = key;
      if (picture) {
        if (!pictureConfirmed) run.redraw = true;
        else {
          run.pictureKey = key;
          run.redraw = false;
          const picMtime = (answer && Number.isFinite(answer.pictureMtime) && answer.pictureMtime > 0) ? answer.pictureMtime : Date.now();
          const picSize = (answer && Number.isFinite(answer.pictureSize) && answer.pictureSize >= 0) ? answer.pictureSize : 0;
          run.savedPicture = {
            project:target.project,
            source:target.source,
            picture:answer.picture,
            pictureMtime:picMtime,
            pictureSize:picSize,
          };
        }
      }
      const taken = await projectLinesTake(answer);
      const cacheKey = typeof projectLinesCacheKey === "function" ? projectLinesCacheKey(target.project, target.source) : "";
      const currentStored = typeof canvasDocumentsCurrent === "function" ? canvasDocumentsCurrent()?.stored : null;
      if (!taken && key === canvasDocumentsDraftKey() && currentStored?.item) {
        run.baseStored = projectLinesCloneStored(currentStored);
        if (cacheKey && typeof answer.sha === "string" && answer.sha) {
          void projectLinesCacheWrite(cacheKey, { sha:answer.sha, base:run.base || "", stored:currentStored });
        }
      } else if (taken) {
        run.baseStored = null;
        if (cacheKey) projectLinesCacheForget(cacheKey);
      }
      // What changed while this was sent starts from the version just saved.
      projectLinesRemember(key !== canvasDocumentsDraftKey());
      if (run.failed) { run.failed = false; setStatus(projectLinesZh() ? "已保存到项目文件夹。" : "Saved to the project folder."); }
      return answer;
    })().catch(error => {
      performance.mark("penecho-lines-save:done");
      if (error === PROJECT_LINES_GAVE_WAY) return;
      // Another page saved this Canvas since this one opened it. Nothing is written over it: both are kept and you choose.
      if (error.code === "canvas_changed") { run.elsewhere = true; projectLinesShowElsewhere(); throw error; }
      run.failed = true;
      const raw = String(error?.message || "").trim();
      const technical = projectLinesIsTechnicalError(raw);
      if (technical) {
        if (typeof debug === "function") debug("project-lines-save-failed", { code:error?.code || null, error:raw.slice(0, 300) });
        console.warn("PenEcho project save failed:", error);
        setStatus(projectLinesZh() ? "未能保存到项目文件夹，请重试。" : "Could not save to the project folder. Try again.");
      } else {
        setStatus(`${projectLinesZh() ? "未能保存到项目文件夹：" : "Could not save to the project folder: "}${raw}`);
      }
      throw error;
    }).finally(() => { run.saving = null; run.savingAs = null; });
    return run.saving;
  }
  // A save on its way stands for this one when it does all this one asks: { join } it. An autosave keeps the pictures of untouched
  // Widgets and may leave the Canvas picture out, so a save you ask for (Save, an Ask) waits for it to end and then goes itself (null).
  // An autosave joins any save: the next pause saves again if the folder is still behind.
  async function projectLinesSaveTurn(run, { picture, quiet }) {
    while (run.saving) {
      const as = run.savingAs;
      if (quiet || !as || ((as.picture || !picture) && !as.quiet)) return { join:run.saving };
      let failed = null;
      await run.saving.catch(error => { failed = error; });
      // Another page saved this Canvas first: that is this save's answer too.
      if (failed?.code === "canvas_changed") throw failed;
    }
    return null;
  }
  const projectLinesNothingYet = () => projectLinesBlank() && !projectLinesRun.snapshotId;
  // The project's Canvas is the one on screen. The Canvas page can hold others, and a save, its label and leaving are about this one only.
  const projectLinesInFront = () => canvasDocuments.activeId === projectLinesRun.documentId;
  // Is the folder behind what is on the Canvas: its file, or only its picture?
  function projectLinesBehind() {
    const key = canvasDocumentsDraftKey();
    return { file:projectLinesRun.savedKey !== key, picture:projectLinesRun.pictureKey !== key };
  }
  // Saves once the pen has been still for a moment and a stroke, edit or Agent turn has settled. An empty new Canvas writes nothing.
  function projectLinesAutosave() {
    if (projectLinesRun.leaving || !projectLinesCanSave() || projectLinesNothingYet()) return;
    const behind = projectLinesBehind(), still = performance.now() - projectLinesRun.inputAt;
    if (projectLinesRun.redraw && !(behind.file || behind.picture)) { void projectLinesRedraw(); return; }
    if (!(behind.file || behind.picture) || still < PROJECT_LINES_IDLE_MS) return;
    const picture = still >= PROJECT_LINES_PICTURE_IDLE_MS;
    if (behind.file || picture) projectLinesSave({ picture, quiet:true }).catch(() => {});
  }
  // The Canvas opened with its picture in the folder behind it, such as after an agent drew on it. Once you are still the picture is drawn again, and
  // only the picture is sent: opening a Canvas saves nothing on it. One that cannot be drawn now is left for the next time the Canvas opens.
  async function projectLinesRedraw() {
    const run = projectLinesRun, target = projectLinesTarget, started = performance.now(), key = canvasDocumentsDraftKey();
    run.inputAt ||= started;
    if (run.saving || document.hidden || started - run.inputAt < PROJECT_LINES_PICTURE_IDLE_MS) return;
    run.redraw = false;
    const drawnOn = () => projectLinesRun !== run || projectLinesTarget !== target || !projectLinesInFront() || Boolean(run.saving) || key !== canvasDocumentsDraftKey();
    try {
      const exported = await projectLinesRenderPicture({ quiet:true });
      if (!exported || drawnOn()) return;
      // You are moving about: it waits until you are still again.
      if (run.inputAt > started || state.drawing) { run.redraw = true; return; }
      const png = await projectLinesPng(exported);
      if (drawnOn()) return;
      const redrawn = await projectLinesRequest("", {
        path:target.source, redraw:true, png, base:run.base, sources:projectLinesSources(),
        sha:run.sha || "",
        ...(run.contentSig ? { contentSig:run.contentSig } : {}),
        ...(run.widgetsSig ? { widgetsSig:run.widgetsSig } : {}),
      });
      if (projectLinesRun === run) {
        if (redrawn?.taken) {
          if (typeof redrawn.sha === "string" && redrawn.sha) run.sha = redrawn.sha;
          if (typeof redrawn.contentSig === "string" && redrawn.contentSig) run.contentSig = redrawn.contentSig;
          if (typeof redrawn.widgetsSig === "string" && redrawn.widgetsSig) run.widgetsSig = redrawn.widgetsSig;
          const savedPic = (typeof redrawn.picture === "string" && redrawn.picture) || target.source.replace(/\.penecho\.json$/i, ".png");
          const picMtime = (Number.isFinite(redrawn.pictureMtime) && redrawn.pictureMtime > 0) ? redrawn.pictureMtime : Date.now();
          const picSize = (Number.isFinite(redrawn.pictureSize) && redrawn.pictureSize >= 0) ? redrawn.pictureSize : (run.savedPicture?.pictureSize || 0);
          run.savedPicture = { project:target.project, source:target.source, picture:savedPic, pictureMtime:picMtime, pictureSize:picSize };
        } else if (redrawn?.reload === true) {
          void projectLinesReloadFromServer(redrawn);
        }
      }
    } catch { /* The next time it opens, then. */ }
  }
  // Going to another window, often to the agent that will read the picture: the folder is brought up to date now.
  function projectLinesSaveOnHide() {
    if (!document.hidden || projectLinesRun.leaving) return;
    projectLinesRememberView(true);
    if (!projectLinesCanSave() || projectLinesNothingYet()) return;
    const behind = projectLinesBehind();
    if (behind.file || behind.picture) projectLinesSave().catch(() => {});
  }
  let projectLinesSaveLabelBound = false, projectLinesInputWatched = false, projectLinesIntervalsWired = false, projectLinesLinksBound = false;
  function projectLinesWatchInput() {
    if (projectLinesInputWatched) return;
    projectLinesInputWatched = true;
    // The Lines pages around this Canvas (the Projects page under it, the Notes & AI panel) read the project in the pauses (main.js penBusy).
    const touched = () => {
      projectLinesRun.inputAt = performance.now();
      try { window.top.__penechoCanvasInputAt = Date.now(); } catch { /* A page on another site holds this Canvas: nothing of ours to tell. */ }
      projectLinesCancelFocus?.(); projectLinesSyncStripAvailability?.();
    };
    const touchedEnd = () => { touched(); requestAnimationFrame(() => projectLinesSyncStripAvailability?.()); };
    for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, touched, { capture:true, passive:true });
    addEventListener("pointerup", touchedEnd, { capture:true, passive:true });
    addEventListener("pointerup", touchedEnd, { passive:true });
    addEventListener("pointermove", event => { if (event.buttons) touched(); }, { capture:true, passive:true });
    document.addEventListener("visibilitychange", projectLinesSaveOnHide);
    addEventListener("pagehide", () => projectLinesRememberView(true));
  }
  // The Canvas header reports its own Library saves. Here it reports the project folder instead.
  function projectLinesOwnsSaveLabel() {
    return Boolean(projectLinesRun.ready && projectLinesInFront() && !projectLinesNothingYet());
  }
  function projectLinesShowSaved() {
    projectLinesSyncStripAvailability?.();
    // While the pen is down the label waits: a change there restyles the page mid-stroke. Pen-up shows the news.
    if (state.drawing) return;
    const button = document.querySelector("#canvasDocumentSaveState"), label = document.querySelector("#canvasDocumentSaveLabel");
    if (!button || !label || !projectLinesOwnsSaveLabel()) return;
    const zh = projectLinesZh(), failed = projectLinesRun.failed, settled = !projectLinesRun.saving && projectLinesRun.savedKey === canvasDocumentsDraftKey();
    const stateKey = failed ? "unsaved" : settled ? "saved" : "saving", text = failed ? (zh ? "未保存到项目" : "Not saved to project") : settled ? (zh ? "已保存到项目" : "Saved to project") : (zh ? "正在保存…" : "Saving…");
    if (button.dataset.state !== stateKey) button.dataset.state = stateKey;
    // A new text node makes the browser re-check the page's :has() rules across the whole document: change it in place.
    const node = label.firstChild;
    if (node && node.nodeType === 3 && !node.nextSibling) { if (node.data !== text) node.data = text; }
    else if (label.textContent !== text) label.textContent = text;
  }
  function projectLinesBindSaveLabel() {
    if (projectLinesSaveLabelBound) return;
    projectLinesSaveLabelBound = true;
    const button = document.querySelector("#canvasDocumentSaveState");
    if (button) new MutationObserver(projectLinesShowSaved).observe(button, { subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:["data-state"] });
    for (const control of [button, document.querySelector("#saveCanvasBtn")]) control?.addEventListener("click", event => {
      if (!projectLinesRun.ready || !projectLinesInFront()) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (projectLinesCanSave()) projectLinesSave().catch(() => {});
    }, true);
    setInterval(projectLinesShowSaved, 500);
  }
  function projectLinesPanelPause(paused) {
    try { projectLinesPanel.frame?.contentWindow?.postMessage({ source:"penecho-canvas", paused:Boolean(paused) }, location.origin); } catch {}
  }
  const PROJECT_LINES_SETTINGS_HASH = /^#(?:settings(?:\/|$)|agents(?:\/|$)|providers$|archived$|setup$)/;
  function projectLinesSettingsHashOf(destination) {
    try {
      const url = new URL(destination, location.href);
      const isProjectsPage = url.pathname === "/projects.html" || url.pathname === "/canvas/projects.html" || url.pathname === "/" || /^\/lines\/[^/]+\/?$/.test(url.pathname);
      if (url.origin === location.origin && isProjectsPage && PROJECT_LINES_SETTINGS_HASH.test(url.hash || "")) {
        return url.hash;
      }
    } catch {}
    return "";
  }
