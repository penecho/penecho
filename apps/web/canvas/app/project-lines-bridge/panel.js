// Its menu and moving it elsewhere.
  function projectLinesBindPanel() {
    const link = document.querySelector("[data-project-lines-link]"), frameHost = document.querySelector(".canvas-frame");
    // A Canvas opened only to draw something for the box has no line of its own.
    if (!link || !frameHost || projectLinesTarget.draft) return;
    const panel = projectLinesPanel;
    const button = panel.button = document.createElement("button");
    button.type = "button"; button.className = "project-lines-panel-button"; button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", "projectLinesPanel");
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H10l-5 4z"/></svg><span></span>`;
    link.closest(".top-row").append(button);
    const element = panel.element = document.createElement("aside");
    element.id = "projectLinesPanel"; element.className = "project-lines-panel"; element.hidden = true;
    const frame = panel.frame = document.createElement("iframe");
    projectLinesPanelLabels();
    element.append(frame);
    frameHost.append(element);
    button.addEventListener("click", () => projectLinesPanelShow(!panel.open));
    addEventListener("message", event => {
      const said = event.data;
      if (event.origin !== location.origin || event.source !== frame.contentWindow || said?.source !== "penecho-lines-panel") return;
      if (said.want === "file" && typeof said.ask === "string") {
        const reply = data => frame.contentWindow?.postMessage({ source:"penecho-canvas", file:said.ask, canvas:projectLinesTarget.source, ...data }, location.origin);
        projectLinesFileForPanel().then(() => reply({ view:projectLinesSeenRect() }), error => reply({ error:String(error.message || error) }));
        return;
      }
      const keepOriginLoose = !projectLinesTarget.doc && projectLinesTarget.originLine && said.line === projectLinesTarget.originLine;
      // The panel may still be answering for the Canvas that was open before this one.
      const ours = said.project === projectLinesTarget.project && (said.canvas === undefined || said.canvas === projectLinesTarget.source);
      if (said.canvasUpdated === true && ours) { void projectLinesPull({ immediate:true }); return; }
      if (typeof said.line === "string" && ours && !keepOriginLoose) projectLinesAdoptLine(said.line);
      // Anything outside the line is a whole page: the Canvas is saved, then it opens.
      if (typeof said.leave === "string" && said.leave.startsWith("/") && !said.leave.startsWith("//") && !panel.leaving) {
        panel.leaving = true;
        if (projectLinesIsSettingsLeave(said.leave)) projectLinesSettingsReturnUrl();
        // In the shell this page stays, and its panel can be left from again.
        projectLinesLeave(said.leave).then(() => { if (projectLinesInShell) panel.leaving = false; }, error => { panel.leaving = false; setStatus(String(error.message || error)); });
      }
    });
    addEventListener("pageshow", event => { if (event.persisted && panel.leaving) location.reload(); });
    // Every visit starts with this Canvas's line (or originating line for a new canvas) visible when wide enough to sit beside the Canvas;
    // at 900px and below CSS treats the panel as an overlay that hides Canvas tools, so the Canvas comes first and Notes & AI is a tap away.
    projectLinesPanelShow(!matchMedia("(max-width: 900px)").matches);
  }

  function projectLinesIsSettingsLeave(leave) {
    return typeof leave === "string" && /^\/projects\.html#(?:agents(?:\/(?:canvas|apps|mcp))?|settings(?:\/(?:agents|apps|mcp|canvas|shortcuts|general))?|providers|archived|setup)$/.test(leave);
  }
  function projectLinesSettingsReturnUrl() {
    try {
      sessionStorage.setItem("penecho-settings-return", JSON.stringify({
        url: location.pathname + location.search + location.hash,
        label: projectLinesTarget?.title || document.querySelector("#canvasDocumentNameLabel")?.textContent?.trim() || (projectLinesZh() ? "画布" : "Canvas"),
      }));
    } catch {}
  }
  let projectLinesMenuWired = false;
  function projectLinesOpenMoveDialog() {
    if (!projectLinesTarget || !projectLinesLocal()) return;
    const zh = projectLinesZh(), currentLine = projectLinesActiveLineSlug(), target = projectLinesTarget;
    void projectLinesEnsureMeta().then(meta => {
      if (projectLinesTarget !== target) return;
      const candidates = (meta?.topics || []).filter(item => item.slug && item.slug !== currentLine);
      const dialog = document.createElement("dialog");
      dialog.className = "project-lines-move-dialog";
      dialog.setAttribute("aria-label", zh ? "选择任务" : "Choose a Task");
      const h = document.createElement("h3");
      h.textContent = currentLine ? (zh ? "移动到其他任务" : "Move Canvas to another Task") : (zh ? "将画布加入任务" : "Add Canvas to a Task");
      const p = document.createElement("p");
      p.textContent = candidates.length
        ? (zh ? "选择一个任务作为这张画布的新去处：" : "Pick the Task where this Canvas belongs:")
        : (zh ? "当前项目中没有其他可选任务。" : "No other Tasks are available in this project.");
      const list = document.createElement("div");
      list.className = "project-lines-move-list";
      for (const item of candidates) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = item.title || item.slug;
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            if (projectLinesCanSave() && !projectLinesBlank()) await projectLinesSave({ picture:true, quiet:false });
            if (currentLine) {
              await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/detach`, {
                path: target.source,
                topic: currentLine,
              });
            }
            const res = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/attach`, {
              path: target.source,
              topic: item.slug,
            });
            if (projectLinesTarget !== target) { dialog.close(); return; }
            projectLinesStripState.attachedLine = item.slug;
            projectLinesStripState.attachedLabel = res?.topicTitle || item.title || item.slug;
            projectLinesStripState.attachedStep = res?.step ?? null;
            projectLinesTarget.originLine = item.slug;
            projectLinesTarget.originLabel = res?.topicTitle || item.title || item.slug;
            projectLinesAdoptLine(item.slug);
            projectLinesReloadPanel();
            dialog.close();
          } catch (error) {
            btn.disabled = false;
            setStatus(String(error?.message || error));
          }
        });
        list.append(btn);
      }
      const foot = document.createElement("div");
      foot.className = "project-lines-move-foot";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = zh ? "取消" : "Cancel";
      cancel.addEventListener("click", () => dialog.close());
      foot.append(cancel);
      dialog.append(h, p, list, foot);
      dialog.addEventListener("close", () => dialog.remove());
      document.body.append(dialog);
      dialog.showModal();
    });
  }
  function projectLinesBindMenuActions() {
    if (projectLinesMenuWired) return;
    projectLinesMenuWired = true;
    document.getElementById("moreOpenFolderBtn")?.addEventListener("click", () => {
      if (!projectLinesTarget || !projectLinesLocal()) return;
      void projectLinesJson(`/api/lines/projects/${encodeURIComponent(projectLinesTarget.project)}/open-folder`, {
        which: "canvas",
        path: projectLinesTarget.source,
      }).catch(error => setStatus(String(error?.message || error)));
    });
    document.getElementById("moreMoveCanvasBtn")?.addEventListener("click", () => {
      projectLinesOpenMoveDialog();
    });
    window.projectLinesRenameCurrent = async (name) => {
      if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal()) return null;
      const clean = String(name || "").trim().slice(0, 48), target = projectLinesTarget;
      if (!clean) return false;
      try {
        await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/rename`, {
          path: target.source,
          title: clean,
        });
      } catch (error) {
        // If a brand-new loose Canvas was never written to disk yet, write it once and retry rename.
        if (projectLinesTarget === target && projectLinesCanSave()) {
          await projectLinesSave({ picture:false, quiet:false });
          await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/rename`, {
            path: target.source,
            title: clean,
          });
        } else throw error;
      }
      target.title = clean;
      if (projectLinesTarget !== target) return true;
      const nameLabel = document.querySelector("#canvasDocumentNameLabel");
      if (nameLabel) nameLabel.textContent = clean;
      state.currentSnapshotName = clean;
      state.currentSnapshotHasExplicitName = true;
      projectLinesShellTell({ title:clean, project:target.project, canvas:target.source });
      setStatus(t("canvasRenamed"));
      return true;
    };
    window.projectLinesNewFromMenu = () => {
      if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal()) return false;
      // Beside the sidebar, New canvas is the sidebar's + of My Canvases: a blank Canvas there, opened at once with its own empty panel.
      // The shell saves this one before the new one takes its place.
      if (projectLinesInShell) { projectLinesShellTell({ newCanvas:true }); return true; }
      const target = projectLinesTarget;
      void (async () => {
        try {
          if (projectLinesCanSave() && !projectLinesNothingYet() && (projectLinesBehind().file || projectLinesBehind().picture)) {
            await projectLinesSave({ picture:true, quiet:false });
          }
          if (projectLinesTarget !== target) return;
          const created = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases`, { title:"" });
          const params = new URLSearchParams({
            linesProject: projectLinesTarget.project,
            linesCanvas: created.source,
          });
          if (created.title) params.set("linesTitle", created.title);
          if (projectLinesTarget.back) params.set("linesBack", projectLinesTarget.back);
          projectLinesRun.ready = false;
          window.projectLinesCover?.show?.();
          location.assign(projectLinesAddress(`/index.html?${params.toString()}`));
        } catch (error) {
          setStatus(String(error?.message || error));
        }
      })();
      return true;
    };
    window.projectLinesOpenSettings = (page = "canvas") => {
      if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal()) return false;
      const key = String(page || "canvas").trim().toLowerCase();
      const hash = {
        canvas:"#settings/canvas",
        appearance:"#settings/canvas",
        view:"#settings/canvas",
        shortcuts:"#settings/shortcuts",
        general:"#settings/general",
        "canvas-ai":"#agents/canvas",
        ai:"#agents/canvas",
        mcp:"#agents/apps",
        apps:"#agents/apps",
        connections:"#agents/apps",
        providers:"#providers",
        agents:"#agents",
        setup:"#setup",
        archived:"#archived",
      }[key] || "#settings/canvas";
      projectLinesSettingsReturnUrl();
      projectLinesLeave(`/projects.html${hash}`).catch(error => setStatus(String(error?.message || error)));
      return true;
    };
    window.projectLinesOpenCanvasSettings = () => window.projectLinesOpenSettings("canvas");
    window.projectLinesOpenCanvasAiSettings = () => window.projectLinesOpenSettings("canvas-ai");
    window.PenEchoOpenAppSettings = () => {
      if (window.projectLinesOpenSettings("apps")) return;
      if (typeof window.PenEchoOpenSettingsPage === "function") window.PenEchoOpenSettingsPage("mcp");
      else { selectSettingsPage("mcp"); openSettings(); }
    };
    window.projectLinesDeleteFromMenu = async () => {
      if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal()) return false;
      const title = projectLinesTarget.title || document.querySelector("#canvasDocumentNameLabel")?.textContent?.trim() || (projectLinesZh() ? "此画布" : "this Canvas");
      const msg = projectLinesZh() ? `确定永久删除「${title}」吗？这不会删除任务中的文字内容。` : `Delete "${title}" from this project?`;
      if (!window.confirm(msg)) return true;
      const target = projectLinesTarget;
      await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/delete`, {
        path: target.source,
      });
      // The Canvas opened since is not the one that was deleted.
      if (projectLinesTarget !== target) return true;
      projectLinesRemember(false);
      projectLinesRun.ready = false;
      if (projectLinesInShell) {
        await canvasDocumentsClose(projectLinesRun.documentId).catch(() => {});
        projectLinesPanelPause(true);
        projectLinesShellTell({ deleted:true, leave:projectLinesDestination() });
        return true;
      }
      location.assign(projectLinesAddress(projectLinesDestination()));
      return true;
    };
    document.getElementById("newCanvasBtn")?.addEventListener("click", event => {
      if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.projectLinesNewFromMenu?.();
    }, true);
  }

  // ---------- The rail beside the Canvas ----------
  // One rail everywhere: search, My Canvases, the projects and their lines, Agent setup, the account. Beside a project's Canvas it is the Projects page
  // itself, drawn with only its rail (apps/web/lines/embed.js, ?embed=rail), in a frame to the left. The frame is as large as the window, so the rail is
  // exactly as wide as on the Projects page, and only the rail's part of it shows until a menu or a dialog opened from it needs the whole window.
  // The Canvas's own sidebar is not shown here. A direct return to the originating line or Files stays in the header.
  const projectLinesRail = { element:null, frame:null, button:null, open:false, leaving:false };
  // The Projects page's own choice, so the rail is hidden or shown everywhere at once.
  const PROJECT_LINES_RAIL_HIDDEN_KEY = "penecho-lines-projects-hidden";
  // A Canvas opened only to draw something for the box has no rail: Done takes it back.
  function projectLinesHasRail() { return Boolean(projectLinesTarget && !projectLinesTarget.draft) && projectLinesLocal(); }
  // The Canvas's own sidebar asks this before it opens (studio-navigator.js).
  window.projectLinesRailed = projectLinesHasRail();
  const projectLinesNarrow = () => matchMedia("(max-width: 899px)").matches;
  function projectLinesRailAddress() {
    const { project, source, doc } = projectLinesTarget, line = (/^(?:lines|topics)\/([^/]+)\.md$/.exec(doc) || [])[1];
    return projectLinesAddress(`/projects.html?${new URLSearchParams({ embed:"rail", canvas:source })}#${encodeURIComponent(project)}${line ? `/line/${encodeURIComponent(line)}` : ""}`);
  }
  function projectLinesRailFrame() {
    const rail = projectLinesRail, frame = rail.frame = document.createElement("iframe");
    frame.title = rail.element.getAttribute("aria-label");
    frame.src = projectLinesRailAddress();
    rail.element.replaceChildren(frame);
  }
