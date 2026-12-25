// From one drawing to another, and starting.
  async function projectLinesSwitch(next, requestId, stop) {
    // The Canvas in front is saved before another takes its place. When it cannot be, it stays.
    try { projectLinesTellUnsaved(await projectLinesFlushAndDeactivate({ showCover:false })); }
    catch (error) { if (!stop.aborted) projectLinesTellStayed(error, requestId); return; }
    if (stop.aborted) return;
    document.querySelectorAll("#projectLinesElsewhere, .project-lines-error").forEach(el => el.remove());
    projectLinesTarget = {
      project:String(next.project),
      source:String(next.source),
      doc:String(next.doc || ""),
      title:String(next.title || ""),
      summary:String(next.summary || ""),
      back:String(next.back || ""),
      seed:String(next.seed || ""),
      draft:Boolean(next.draft),
      originLine:String(next.originLine || ""),
      originLabel:String(next.originLabel || ""),
      first:false,
      fresh:next.fresh === true,
      picture:next.picture?.blob ? next.picture : null,
    };
    const nextUrl = new URL(projectLinesHost ? "/canvas/project" : "/index.html", location.origin);
    nextUrl.searchParams.set("shell", "1");
    nextUrl.searchParams.set("linesProject", projectLinesTarget.project);
    nextUrl.searchParams.set("linesCanvas", projectLinesTarget.source);
    if (projectLinesTarget.doc) nextUrl.searchParams.set("linesDoc", projectLinesTarget.doc);
    if (projectLinesTarget.title) nextUrl.searchParams.set("linesTitle", projectLinesTarget.title);
    if (projectLinesTarget.summary) nextUrl.searchParams.set("linesSummary", projectLinesTarget.summary);
    if (projectLinesTarget.back) nextUrl.searchParams.set("linesBack", projectLinesTarget.back);
    if (projectLinesTarget.seed) nextUrl.searchParams.set("linesSeed", projectLinesTarget.seed);
    if (projectLinesTarget.draft) nextUrl.searchParams.set("linesDraft", "1");
    if (projectLinesTarget.originLine) nextUrl.searchParams.set("linesOriginLine", projectLinesTarget.originLine);
    if (projectLinesTarget.originLabel) nextUrl.searchParams.set("linesOriginLabel", projectLinesTarget.originLabel);
    try { history.replaceState(history.state, "", nextUrl); } catch {}
    projectLinesRun = projectLinesNewRun();
    Object.assign(projectLinesMeta, { loaded:false, loading:null, projectTitle:"", lineTitle:"", topics:[] });
    Object.assign(projectLinesStripState, { attachedLine:"", attachedLabel:"", attachedStep:null, error:"", busy:false });
    document.body.classList.toggle("project-lines-draft", Boolean(projectLinesTarget.draft));
    document.body.classList.add("project-lines-canvas");
    if (typeof updatePaint === "function") { updatePaint(); if (typeof requestRender === "function") requestRender(); }
    const railed = projectLinesBindRail();
    projectLinesSyncLinks(railed);
    projectLinesSyncMoreMenu();
    projectLinesRenderContextStrip();
    projectLinesBindMenuActions();
    if (!projectLinesTarget.draft) void projectLinesEnsureMeta();
    try {
      await projectLinesOpen(stop);
      projectLinesBindSaveLabel();
      projectLinesWatchInput();
      if (!projectLinesIntervalsWired) {
        projectLinesIntervalsWired = true;
        setInterval(projectLinesAutosave, PROJECT_LINES_CHECK_MS);
        setInterval(projectLinesPull, projectLinesHost ? 15000 : PROJECT_LINES_PULL_MS);
      }
      if (projectLinesTarget.draft) {
        if (projectLinesPanel.button) projectLinesPanel.button.hidden = true;
        if (projectLinesPanel.element) projectLinesPanelShow(false);
        projectLinesPanelPause(true);
      } else {
        if (!projectLinesPanel.element) {
          projectLinesBindPanel();
        } else {
          if (projectLinesPanel.button) projectLinesPanel.button.hidden = false;
          projectLinesReloadPanel();
          projectLinesPanelShow(!matchMedia("(max-width: 900px)").matches);
          // A panel that stayed open covers this Canvas too.
          projectLinesKeepClearOfPanel();
        }
      }
      projectLinesRenderContextStrip();
      const example = String(next.example || "");
      if (example) {
        requestAnimationFrame(() => { void window.PenEchoExamples?.open(example, { here:true }); });
      }
    } catch (error) {
      if (stop.aborted) return;
      const banner = document.createElement("div"), message = document.createElement("span"), back = document.createElement("a"), retry = document.createElement("button");
      banner.className = "project-lines-error"; banner.setAttribute("role", "alert");
      message.textContent = `${projectLinesZh() ? "项目画布未打开：" : "This project Canvas did not open: "}${error.message}`;
      back.textContent = projectLinesZh() ? "返回项目" : "Back to project"; back.href = projectLinesDestination();
      back.addEventListener("click", event => { event.preventDefault(); void projectLinesLeave(projectLinesDestination()); });
      retry.textContent = projectLinesZh() ? "重试" : "Try again"; retry.type = "button"; retry.onclick = () => projectLinesSwitchTarget(projectLinesTarget, requestId);
      banner.append(message, back, retry); document.body.append(banner); setStatus(message.textContent);
    } finally {
      if (!stop.aborted) projectLinesShellTell({ ready:true, requestId, landing:projectLinesLanding(), project:projectLinesTarget.project, canvas:projectLinesTarget.source, line:projectLinesActiveLineSlug() });
    }
  }

  let projectLinesShellListenerBound = false;
  function projectLinesBindShellHost() {
    if (!projectLinesInShell || projectLinesShellListenerBound) return;
    projectLinesShellListenerBound = true;
    addEventListener("message", event => {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || msg.source !== "penecho-shell") return;
      if (msg.action === "shell-ui") {
        projectLinesShellSyncUi(msg);
        return;
      }
      if (msg.action === "leave") {
        const requestId = msg.requestId || "";
        // In shell mode, modified canvases hand off an immediate 320px preview Blob and finish saving asynchronously in projectLinesTurn.
        void projectLinesLeaveInShell({ requestId }).catch(() => {});
        return;
      }
      if (msg.action === "open" && msg.target) {
        projectLinesShellSyncUi(msg);
        window.projectLinesWaiting = false;
        projectLinesSwitchTarget({ ...msg.target, fresh:msg.handed?.fresh === true, picture:msg.handed?.picture || null }, msg.requestId || "");
        // Opening a Canvas was once a new page, which read the settings afresh.
        applySettingsFromStorage();
        return;
      }
      // The picture this Canvas was handed is in the folder now: loaded again, the page finds it there.
      if (msg.action === "picture-saved" && projectLinesTarget?.project === msg.project && projectLinesTarget.source === msg.canvas && typeof msg.path === "string") {
        projectLinesTarget.seed = msg.path;
        const here = new URL(location.href);
        here.searchParams.set("linesSeed", msg.path);
        try { history.replaceState(history.state, "", here); } catch {}
        return;
      }
      if (msg.action === "prefetch" && msg.target) {
        if (typeof projectLinesPrefetch === "function") projectLinesPrefetch(msg.target);
        return;
      }
      if (msg.action === "sync-settings") applySettingsFromStorage();
    });
    // Loaded again ("Open the saved one", a sign-in), this page cannot answer until it has started. What it says on its way out
    // can be lost with it, so the new one says it too.
    addEventListener("pagehide", event => { if (!event.persisted) projectLinesShellTell({ gone:true }); });
    projectLinesShellTell({ gone:true });
  }

  async function projectLinesStart() {
    projectLinesBindShellHost();
    const links = [...document.querySelectorAll("[data-project-lines-link]")];
    // Opened to draw on, so a blank Canvas is only a blank Canvas.
    if (projectLinesTarget?.draft) document.body.classList.add("project-lines-draft");
    // A Canvas that belongs to a project has its line beside it, where the Agent was.
    if (projectLinesTarget) {
      document.body.classList.add("project-lines-canvas");
      if (typeof updatePaint === "function") { updatePaint(); if (typeof requestRender === "function") requestRender(); }
    }
    projectLinesRenderEntry();
    if (!projectLinesLocal()) { links.forEach(link => { link.hidden = true; }); window.projectLinesCover?.lift(); return; }
    // The rail is there from the start, so there is a way out even when the Canvas does not open.
    const railed = projectLinesBindRail();
    projectLinesSyncLinks(railed);
    if (!projectLinesTarget) return;
    if (projectLinesTarget.warm) {
      await projectLinesTurn(() => canvasDocumentsStartDraft(false)).catch(() => {});
      projectLinesShellTell({ ready:true, warm:true, project:"", canvas:"" });
      return;
    }
    projectLinesSyncMoreMenu();
    projectLinesRenderContextStrip();
    projectLinesBindMenuActions();
    if (!projectLinesTarget.draft) void projectLinesEnsureMeta();
    let stopped = null;
    try {
      await projectLinesTurn(stop => { stopped = stop; return projectLinesOpen(stop); });
      projectLinesBindSaveLabel();
      projectLinesWatchInput();
      if (!projectLinesIntervalsWired) {
        projectLinesIntervalsWired = true;
        setInterval(projectLinesAutosave, PROJECT_LINES_CHECK_MS);
        setInterval(projectLinesPull, projectLinesHost ? 15000 : PROJECT_LINES_PULL_MS);
      }
      projectLinesBindPanel();
      projectLinesRenderContextStrip();
      window.dispatchEvent(new CustomEvent("penecho:canvas-open"));
      // Opened to try an example (one that needs a line, from a page that had none): it opens here, once.
      const example = new URLSearchParams(location.search).get("linesExample");
      if (example) {
        const address = new URL(location.href);
        address.searchParams.delete("linesExample");
        history.replaceState(history.state, "", address);
        requestAnimationFrame(() => { void window.PenEchoExamples?.open(example, { here:true }); });
      }
    } catch (error) {
      if (stopped?.aborted) return;
      const banner = document.createElement("div"), message = document.createElement("span"), back = document.createElement("a"), retry = document.createElement("button");
      banner.className = "project-lines-error"; banner.setAttribute("role", "alert");
      message.textContent = `${projectLinesZh() ? "项目画布未打开：" : "This project Canvas did not open: "}${error.message}`;
      back.textContent = projectLinesZh() ? "返回项目" : "Back to project"; back.href = projectLinesDestination();
      if (projectLinesInShell) back.addEventListener("click", event => { event.preventDefault(); void projectLinesLeave(projectLinesDestination()); });
      retry.textContent = projectLinesZh() ? "重试" : "Try again"; retry.type = "button"; retry.onclick = () => (projectLinesInShell ? projectLinesSwitchTarget(projectLinesTarget) : location.reload());
      banner.append(message, back, retry); document.body.append(banner); setStatus(message.textContent);
    } finally {
      window.projectLinesCover?.lift(projectLinesLanding());
      projectLinesShellTell({ ready:true, landing:projectLinesLanding(), project:projectLinesTarget?.project || "", canvas:projectLinesTarget?.source || "", line:projectLinesActiveLineSlug() });
    }
  }
  // Editing a picture needs the initialized editor, not every preview image or
  // the Projects iframe's load event. Those may take much longer than this Canvas.
  if (projectLinesTarget && projectLinesLocal()) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { void projectLinesStart(); }, { once:true });
    else queueMicrotask(() => { void projectLinesStart(); });
  } else window.addEventListener("load", () => { void projectLinesStart(); }, { once:true });
  // The rail comes with the page, not once every picture on it has loaded: it is beside the Canvas from the first moment, as on the Projects page.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { projectLinesBindRail(); }, { once:true });
  else projectLinesBindRail();
