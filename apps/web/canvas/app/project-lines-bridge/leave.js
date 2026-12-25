// Leaving it.
  async function projectLinesFlushAndDeactivate({ showCover = false } = {}) {
    projectLinesRememberView(true);
    // A Canvas opened from its kept copy has not asked the folder yet. Leaving must not save over a newer file.
    if (projectLinesRun.revalidating) await projectLinesRun.revalidating.catch(() => {});
    if (projectLinesRun.ready && !projectLinesInFront()) {
      // Another Canvas is in front (one opened here from the Library, say). It is never written into the project's file:
      // the browser keeps it as it keeps any Canvas, and the project's Canvas is as it was last saved.
      await canvasDocumentsSettleDraft(5000, { finalize:true });
      projectLinesRun.ready = false;
      if (showCover) window.projectLinesCover?.show();
    } else if (projectLinesRun.ready) {
      let unsaved = "";
      try {
        await canvasDocumentsSettleDraft(5000, { finalize:true });
        if (projectLinesRun.saving) await projectLinesRun.saving.catch(() => {});
        // The Canvas can still be drawn on while it is saved: a stroke made meanwhile is saved too.
        for (let round = 0; round < 3; round++) {
          const behind = projectLinesBehind();
          if (!(behind.file || behind.picture) || projectLinesNothingYet()) break;
          await projectLinesSave();
        }
      } catch (error) {
        // A Canvas that cannot be saved never holds you here. Another window saved it first: this page's work becomes a Canvas of its own.
        const zh = projectLinesZh(), copy = error?.code === "canvas_changed" ? await projectLinesKeepCopy().catch(() => null) : null;
        if (!copy) {
          // Otherwise the work stays in this browser and comes back when the Canvas opens again, where its first save tries once more.
          projectLinesRemember(true);
          await canvasDocumentsSettleDraft(5000, { finalize:true }).catch(() => {});
          projectLinesRun.ready = false;
          projectLinesPanelPause(true);
          const raw = String(error?.message || error || "").trim();
          const technical = projectLinesIsTechnicalError(raw);
          if (technical) console.warn("PenEcho project flush save failed:", error);
          document.getElementById("projectLinesElsewhere")?.remove();
          return technical
            ? (zh ? "这张画布未能保存。你的改动保留在这个浏览器里，再次打开时会回来。" : "This Canvas could not be saved. Your changes are kept in this browser and come back when you open it again.")
            : (zh ? `这张画布未能保存：${raw} 你的改动保留在这个浏览器里，再次打开时会回来。` : `This Canvas could not be saved: ${raw} Your changes are kept in this browser and come back when you open it again.`);
        }
        unsaved = zh ? `另一个窗口先保存了这张画布。你的改动已另存为“${copy.title || copy.source}”。` : `Another window saved this Canvas first. Your changes were kept as “${copy.title || copy.source}”.`;
      }
      // The picture lives in the folder now, so a plain Canvas page will not bring this one back.
      projectLinesRemember(false);
      projectLinesRun.ready = false;
      document.getElementById("projectLinesElsewhere")?.remove();
      // Closing it brings up another Canvas underneath, which you never need to see.
      if (showCover) window.projectLinesCover?.show();
      if (!projectLinesInShell) {
        try { sessionStorage.setItem("penecho-lines-zoomed", "1"); } catch { /* It only skips the last part of the animation. */ }
      }
      await canvasDocumentsClose(projectLinesRun.documentId).catch(() => {});
      // Everything is in the folder by now, and closing it brought up another Canvas that has not changed. Nothing is unsaved, so the browser has nothing to ask.
      canvasDocumentsDraft.savedKey = canvasDocumentsDraftKey();
      projectLinesPanelPause(true);
      return unsaved;
    } else if (!projectLinesTarget) await canvasDocumentsSettleDraft(5000, { finalize:true });
    document.getElementById("projectLinesElsewhere")?.remove();
    projectLinesPanelPause(true);
  }
  // In the shell this page stays for every Canvas. Opening one, switching to another and leaving take turns, so no two of them ever
  // hold the Canvas at once: a newer turn stops the one before it where that can still stop, and starts once it has let go.
  let projectLinesTurns = Promise.resolve(), projectLinesTurnStop = null;
  function projectLinesTurn(work) {
    projectLinesTurnStop?.abort();
    const { signal } = projectLinesTurnStop = new AbortController();
    const turn = projectLinesTurns.then(() => signal.aborted ? undefined : work(signal));
    projectLinesTurns = turn.catch(() => {});
    return turn;
  }
  // Let go of without being saved where it was: the shell says where the work is once you are on the next page.
  function projectLinesTellUnsaved(said) {
    if (said) projectLinesShellTell({ unsaved:said });
  }
  // The Canvas could not be let go of, so it stays open. The shell is told which one that is, and why; a failed save has already said so here.
  function projectLinesTellStayed(error, requestId) {
    const raw = String(error?.message || error || "").trim();
    const technical = projectLinesIsTechnicalError(raw);
    if (technical) {
      if (typeof debug === "function") debug("project-lines-stayed-error", { code:error?.code || null, error:raw.slice(0, 300) });
      console.warn("PenEcho canvas stayed error:", error);
    }
    const why = technical ? (projectLinesZh() ? "未能切换画布，请重试。" : "Could not switch Canvas. Try again.") : raw;
    if (!projectLinesRun.failed && !projectLinesRun.elsewhere) setStatus(why);
    projectLinesShellTell({ stayed:true, requestId, error:why, project:projectLinesTarget?.project || "", canvas:projectLinesTarget?.source || "" });
  }
  function projectLinesLeaveInShell({ destination, requestId = "" } = {}) {
    let resolveHandoff, rejectHandoff;
    const handoffDone = new Promise((resolve, reject) => { resolveHandoff = resolve; rejectHandoff = reject; });
    const doneHandoff = (val = true) => { if (resolveHandoff) { const fn = resolveHandoff; resolveHandoff = rejectHandoff = null; fn(val); } };
    const failHandoff = error => { if (rejectHandoff) { const fn = rejectHandoff; resolveHandoff = rejectHandoff = null; fn(error); } };
    const turnPromise = projectLinesTurn(async stop => {
      try {
        projectLinesRememberView(true);
        if (!projectLinesRun.ready || !projectLinesInFront() || !projectLinesTarget?.project || !projectLinesTarget?.source) {
          const unsaved = await projectLinesFlushAndDeactivate({ showCover:false });
          if (stop.aborted) { doneHandoff(false); return false; }
          projectLinesTellUnsaved(unsaved);
          projectLinesShellTell({
            left:true,
            requestId,
            ...(typeof destination === "string" ? { leave:destination } : {}),
          });
          doneHandoff(true);
          return true;
        }
        // Do not swallow finalization errors: keep the Canvas open with the editor draft intact and report the error.
        if (typeof finalizeCanvasForSnapshot === "function") {
          await finalizeCanvasForSnapshot();
        }
        if (stop.aborted) { doneHandoff(false); return false; }
        const target = { ...projectLinesTarget };
        const run = projectLinesRun;
        const behind = projectLinesBehind();
        const blank = projectLinesNothingYet();
        const unchanged = !(behind.file || behind.picture) && !run.saving && !run.failed && !run.redraw;
        if (blank || unchanged) {
          const savedPicture = !blank && run.savedPicture ? { ...run.savedPicture } : null;
          projectLinesRemember(false);
          run.ready = false;
          run.leaving = false;
          document.getElementById("projectLinesElsewhere")?.remove();
          await canvasDocumentsClose(run.documentId).catch(() => {});
          canvasDocumentsDraft.savedKey = canvasDocumentsDraftKey();
          projectLinesPanelPause(true);
          projectLinesShellTell({
            left:true,
            requestId,
            ...(typeof destination === "string" ? { leave:destination } : {}),
            ...(savedPicture ? { savedPicture } : {}),
          });
          doneHandoff(true);
          return true;
        }
        const blob = await projectLinesQuickPreviewBlob(320);
        if (stop.aborted) { doneHandoff(false); return false; }
        const saveId = `save-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const picture = target.source.replace(/\.penecho\.json$/i, ".png");
        const mtime = Date.now();
        run.leaving = true;
        projectLinesShellTell({
          previewReady:{ saveId, project:target.project, source:target.source, picture, blob, mtime },
          ...(typeof destination === "string" ? { leave:destination } : {}),
          left:true,
          requestId,
        });
        doneHandoff(true);
        // Full save runs asynchronously in the background while remaining serialized inside projectLinesTurn.
        let answer = null;
        try {
          if (run.revalidating) await run.revalidating.catch(() => {});
          await canvasDocumentsSettleDraft(5000, { finalize:false }).catch(() => {});
          if (run.saving) {
            let joinErr = null;
            const joined = await run.saving.catch(err => { joinErr = err; return null; });
            if (joinErr?.code === "canvas_changed") throw joinErr;
            if (joined) answer = joined;
          }
          for (let round = 0; round < 3; round++) {
            const curBehind = projectLinesBehind();
            if (!(curBehind.file || curBehind.picture || run.redraw) || projectLinesNothingYet()) break;
            answer = await projectLinesSave({ picture:true, quiet:false });
            if (!projectLinesNothingYet() && (projectLinesBehind().picture || run.redraw)) {
              throw Error(projectLinesZh() ? "未能保存画布图片，请重新打开画布再试。" : "Could not capture the Canvas picture. Reopen the Canvas and try again.");
            }
          }
          const finalBehind = projectLinesBehind();
          if (!projectLinesNothingYet()) {
            const confirmedPicture = Boolean(
              run.savedPicture?.picture
              && !finalBehind.file
              && !finalBehind.picture
              && !run.redraw
              && (!answer || (typeof answer.picture === "string" && answer.picture.length > 0))
            );
            if (!confirmedPicture) {
              throw Error(projectLinesZh() ? "未能保存画布图片，请重新打开画布再试。" : "Could not save the Canvas picture. Reopen the Canvas and try again.");
            }
          }
          const savedPicture = (answer && typeof answer.picture === "string" && answer.picture) || run.savedPicture?.picture || picture;
          const pictureMtime = (answer && Number.isFinite(answer.pictureMtime) && answer.pictureMtime > 0)
            ? answer.pictureMtime
            : (run.savedPicture?.pictureMtime || Date.now());
          const pictureSize = (answer && Number.isFinite(answer.pictureSize) && answer.pictureSize >= 0)
            ? answer.pictureSize
            : (run.savedPicture?.pictureSize || 0);
          const base = (answer && typeof answer.base === "string") ? answer.base : (run.base || "");
          projectLinesRemember(false);
          run.ready = false;
          run.leaving = false;
          document.getElementById("projectLinesElsewhere")?.remove();
          await canvasDocumentsClose(run.documentId).catch(() => {});
          canvasDocumentsDraft.savedKey = canvasDocumentsDraftKey();
          projectLinesPanelPause(true);
          projectLinesShellTell({
            saveFinished:{ saveId, project:target.project, source:target.source, picture:savedPicture, pictureMtime, pictureSize, base },
          });
          return true;
        } catch (error) {
          const zh = projectLinesZh();
          const copy = error?.code === "canvas_changed" ? await projectLinesKeepCopy().catch(() => null) : null;
          if (copy) {
            projectLinesRemember(false);
            run.ready = false;
            run.leaving = false;
            document.getElementById("projectLinesElsewhere")?.remove();
            await canvasDocumentsClose(run.documentId).catch(() => {});
            canvasDocumentsDraft.savedKey = canvasDocumentsDraftKey();
            projectLinesPanelPause(true);
            const msg = zh
              ? `另一个窗口先保存了这张画布。你的改动已另存为“${copy.title || copy.source}”。`
              : `Another window saved this Canvas first. Your changes were kept as “${copy.title || copy.source}”.`;
            projectLinesShellTell({
              saveFailed:{ saveId, project:target.project, source:target.source, picture, error:msg, copy },
            });
            return false;
          }
          projectLinesRemember(true);
          await canvasDocumentsSettleDraft(5000, { finalize:false }).catch(() => {});
          run.ready = false;
          run.leaving = false;
          projectLinesPanelPause(true);
          document.getElementById("projectLinesElsewhere")?.remove();
          const raw = String(error?.message || error || "").trim();
          const technical = projectLinesIsTechnicalError(raw);
          if (technical) console.warn("PenEcho project background save failed:", error);
          const msg = technical
            ? (zh ? "这张画布未能保存。你的改动保留在这个浏览器里，再次打开时会回来。" : "This Canvas could not be saved. Your changes are kept in this browser and come back when you open it again.")
            : (zh ? `这张画布未能保存：${raw} 你的改动保留在这个浏览器里，再次打开时会回来。` : `This Canvas could not be saved: ${raw} Your changes are kept in this browser and come back when you open it again.`);
          projectLinesShellTell({
            saveFailed:{ saveId, project:target.project, source:target.source, picture, error:msg, copy:null },
          });
          return false;
        }
      } catch (error) {
        if (!stop.aborted) projectLinesTellStayed(error, requestId);
        failHandoff(error);
        throw error;
      }
    });
    turnPromise.catch(() => {}).finally(() => doneHandoff(false));
    return handoffDone;
  }
  async function projectLinesLeave(destination) {
    if (projectLinesInShell) {
      const settingsTarget = projectLinesSettingsHashOf(destination);
      if (settingsTarget) {
        // Settings opens directly over the live Canvas in the persistent shell — flush quietly without closing.
        if (projectLinesCanSave() && !projectLinesNothingYet() && (projectLinesBehind().file || projectLinesBehind().picture)) {
          void projectLinesSave({ picture:false, quiet:true }).catch(() => {});
        }
        projectLinesShellTell({ openSettings:settingsTarget });
        return;
      }
      return projectLinesLeaveInShell({ destination, requestId:"" });
    }
    await projectLinesFlushAndDeactivate({ showCover:true });
    location.assign(projectLinesAddress(destination));
  }
  // Companion mode sidebar hook: render Projects in the companion drawer when enabled, otherwise keep #projectLinesSide hidden.
  function projectLinesRenderEntry() {
    const side = document.querySelector("#projectLinesSide");
    if (!side) return;
    if (window.PenEchoCompanionProjectBridge?.enabled?.()) window.PenEchoCompanionProjectBridge.renderSidebar();
    else side.hidden = true;
  }
  // ---------- An agent's drawing on the open Canvas ----------
  // The Canvas file says which text each agent-made Widget was last drawn from. The page hands that back with every save,
  // and asks now and then whether an agent has drawn since, so what it draws shows without a reload.
  const PROJECT_LINES_PULL_MS = 4000;
  const projectLinesSources = () => snapshotExtensionObject(state.currentSnapshotManifestExtensions)["penecho.lines"]?.sources || {};
  let projectLinesFocusAnim = 0, projectLinesFocusBox = null;
  function projectLinesCancelFocus() {
    if (!projectLinesFocusAnim) return;
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(projectLinesFocusAnim);
    projectLinesFocusAnim = 0;
  }
