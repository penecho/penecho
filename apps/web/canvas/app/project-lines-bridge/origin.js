// The Line or Ask a drawing belongs to.
  function projectLinesRenderContextStrip() {
    const host = document.getElementById("projectLinesContextStrip");
    if (!host) return;
    const targetSlug = projectLinesTarget?.originLine || projectLinesStripState.attachedLine;
    if (!projectLinesTarget || projectLinesTarget.draft || !projectLinesLocal() || !targetSlug) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    const zh = projectLinesZh();
    const attachedNow = Boolean(projectLinesTarget.doc && projectLinesTarget.doc === `lines/${targetSlug}.md`);
    const lineName = projectLinesStripState.attachedLabel || projectLinesLineDisplayName(targetSlug);
    const stateName = projectLinesStripState.error ? "error" : attachedNow ? "added" : "loose";
    host.hidden = false;
    const bar = document.createElement("div");
    bar.className = "project-lines-strip-bar";
    bar.dataset.state = stateName;
    const status = document.createElement("span");
    status.className = "project-lines-strip-status";
    const dot = document.createElement("span");
    dot.className = "project-lines-strip-dot";
    dot.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.className = "project-lines-strip-text";
    text.textContent = stateName === "error"
      ? projectLinesStripState.error
      : attachedNow
        ? (zh ? `已加入任务「${lineName}」` : `Added to ${lineName}`)
        : (zh ? `尚未加入任务「${lineName}」` : `Not added to ${lineName}`);
    status.append(dot, text);
    const actions = document.createElement("div");
    actions.className = "project-lines-strip-actions";
    if (attachedNow && stateName !== "error") {
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "project-lines-strip-btn";
      undo.textContent = zh ? "撤销" : "Undo";
      undo.disabled = projectLinesStripState.busy;
      undo.addEventListener("click", () => { void projectLinesUndoAttach(targetSlug); });
      actions.append(undo);
    } else {
      const attach = document.createElement("button");
      attach.type = "button";
      attach.className = "project-lines-strip-btn primary";
      attach.textContent = projectLinesStripState.busy
        ? (zh ? "加入中…" : "Adding…")
        : stateName === "error"
          ? (zh ? "重试加入" : "Retry add")
          : (zh ? "加入任务" : "Add to Task");
      attach.disabled = projectLinesStripState.busy || projectLinesBlank();
      if (projectLinesBlank() && !projectLinesStripState.busy) {
        attach.title = zh ? "先在画布上画一些内容，再加入任务" : "Draw on the canvas first to add it to this Task";
      }
      attach.addEventListener("click", () => { void projectLinesAttachOrigin(targetSlug); });
      actions.append(attach);
    }
    bar.append(status, actions);
    host.replaceChildren(bar);
  }
  async function projectLinesAttachOrigin(slug) {
    if (!projectLinesTarget || !slug || projectLinesStripState.busy || projectLinesBlank()) return;
    const zh = projectLinesZh(), target = projectLinesTarget;
    projectLinesStripState.busy = true;
    projectLinesStripState.error = "";
    projectLinesRenderContextStrip();
    try {
      if (projectLinesCanSave()) await projectLinesSave({ picture:true, quiet:false });
      const res = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/attach`, {
        path: target.source,
        topic: slug,
      });
      if (projectLinesTarget !== target) return;
      projectLinesStripState.attachedLine = slug;
      projectLinesStripState.attachedLabel = res?.topicTitle || projectLinesLineDisplayName(slug);
      projectLinesStripState.attachedStep = res?.step ?? null;
      projectLinesAdoptLine(slug);
      projectLinesReloadPanel();
    } catch (error) {
      if (projectLinesTarget !== target) return;
      projectLinesStripState.error = String(error?.message || (zh ? "未能加入任务。" : "Could not add to Task."));
      setStatus(projectLinesStripState.error);
    } finally {
      if (projectLinesTarget === target) {
        projectLinesStripState.busy = false;
        projectLinesRenderContextStrip();
      }
    }
  }
  async function projectLinesUndoAttach(slug) {
    if (!projectLinesTarget || !slug || projectLinesStripState.busy) return;
    const zh = projectLinesZh(), target = projectLinesTarget;
    projectLinesStripState.busy = true;
    projectLinesStripState.error = "";
    projectLinesRenderContextStrip();
    try {
      await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/detach`, {
        path: target.source,
        topic: slug,
        ...(projectLinesStripState.attachedStep ? { step: projectLinesStripState.attachedStep } : {}),
      });
      if (projectLinesTarget !== target) return;
      projectLinesStripState.attachedStep = null;
      projectLinesAdoptLine("");
      projectLinesReloadPanel();
    } catch (error) {
      if (projectLinesTarget !== target) return;
      projectLinesStripState.error = String(error?.message || (zh ? "未能撤销加入。" : "Could not undo adding to Task."));
      setStatus(projectLinesStripState.error);
    } finally {
      if (projectLinesTarget === target) {
        projectLinesStripState.busy = false;
        projectLinesRenderContextStrip();
      }
    }
  }
  function projectLinesSyncMoreMenu() {
    const active = Boolean(projectLinesTarget && !projectLinesTarget.draft && projectLinesLocal());
    const hasDoc = Boolean(active && projectLinesTarget.doc);
    const newBtn = document.getElementById("headerNewCanvasBtn");
    if (newBtn) newBtn.hidden = Boolean(projectLinesTarget?.draft || window.PENECHO_CONFIG?.runtime === "viewer");
    const moveBtn = document.getElementById("moreMoveCanvasBtn");
    const moveLabel = document.getElementById("moreMoveCanvasLabel");
    const folderBtn = document.getElementById("moreOpenFolderBtn");
    const delBtn = document.getElementById("moreDeleteCanvasBtn");
    const sepDanger = document.getElementById("moreSepDanger");
    const zh = projectLinesZh();
    if (moveBtn) moveBtn.hidden = !active;
    if (moveLabel) moveLabel.textContent = hasDoc ? (zh ? "移到其他任务…" : "Move its task to…") : (zh ? "加入任务…" : "Add to a task…");
    if (folderBtn) {
      folderBtn.hidden = !active || Boolean(projectLinesHost);
      const folderSpan = folderBtn.querySelector("span");
      if (folderSpan && !/mac/i.test(navigator.platform || "")) folderSpan.textContent = zh ? "打开所在文件夹" : "Open folder";
    }
    if (delBtn && active) delBtn.hidden = false;
    if (sepDanger && delBtn) sepDanger.hidden = delBtn.hidden || document.documentElement.dataset.penechoGuestAi === "true";
  }
  function projectLinesPanelShow(open) {
    const panel = projectLinesPanel;
    if (!panel.element) return;
    open = Boolean(open) && !state.viewMode;
    const opening = open && panel.element.hidden;
    panel.open = open;
    // Opening it writes nothing: a Canvas you only open stays out of the folder until you draw, or the panel makes its line (projectLinesFileForPanel).
    if (open && !panel.frame.getAttribute("src")) panel.frame.src = projectLinesPanelAddress();
    panel.element.hidden = !open;
    document.body.classList.toggle("project-lines-panel-open", open);
    panel.button.setAttribute("aria-expanded", String(open));
    // The panel lies over the Canvas: what it would cover moves beside it.
    if (opening) projectLinesKeepClearOfPanel();
  }
  // A line needs its Canvas to be a file. The panel asks just before it sends a note or an Ask that makes this Canvas's line,
  // and the Canvas is written then, with what is on it now.
  async function projectLinesFileForPanel() {
    if (!projectLinesCanSave()) return;
    if (projectLinesNothingYet() || projectLinesBehind().file) await projectLinesSave({ picture:false });
  }
  // The Canvas now belongs to this line: its saves link their picture there, and the address says so.
  function projectLinesAdoptLine(line) {
    const doc = line ? `lines/${line}.md` : "";
    if (doc === projectLinesTarget.doc) return;
    projectLinesTarget.doc = doc;
    const address = new URL(location.href);
    if (doc) address.searchParams.set("linesDoc", doc); else address.searchParams.delete("linesDoc");
    history.replaceState(history.state, "", address);
    // The rail marks the line this Canvas is now on.
    projectLinesRail.frame?.contentWindow?.postMessage({ source:"penecho-canvas", line }, location.origin);
    projectLinesShellTell({ line, project:projectLinesTarget.project, canvas:projectLinesTarget.source });
    projectLinesSyncMoreMenu();
    projectLinesRenderContextStrip();
  }
  // An Ask from this page on the line of the Canvas in front: an example, say. The Canvas is saved first, with its picture, so the agent sees
  // what is drawn; the Ask is kept on this Canvas's line (made now if it has none), runs at once on the default agent, and the line opens beside it.
  function projectLinesCanAsk() {
    return Boolean(projectLinesTarget && !projectLinesTarget.draft && projectLinesLocal() && projectLinesRun.ready && canvasDocuments.activeId === projectLinesRun.documentId);
  }
  // Save the clicked suggestion as a normal unsent Ask. The embedded Line owns the later Run with action.
  async function projectLinesSaveSuggestion(text, captures, { selection, assertCurrent }) {
    const target = projectLinesTarget, { project, source } = target, base = `/api/lines/projects/${encodeURIComponent(project)}`;
    const canvasView = projectLinesSeenRect(), attachments = [];
    await projectLinesRun.saving;
    assertCurrent();
    if (!projectLinesRun.snapshotId || projectLinesBehind().file) {
      // The masked picture is captured first. Return lifted ink to the Canvas before writing its project file.
      if (selection && state.selection === selection) commitSelection();
      if (!projectLinesCanSave()) throw Error(projectLinesZh() ? "画布正在更新，请稍后再保存任务。" : "The Canvas is changing. Try saving the task again in a moment.");
      await projectLinesSave({ picture:false });
    }
    for (const { dataUrl, name } of captures) {
      assertCurrent();
      const blob = dataUrlBlob(dataUrl), filename = `${name}.${blob.type.split("/")[1]}`;
      const response = await projectLinesFetch(`${base}/upload?name=${encodeURIComponent(filename)}`, { method:"POST", credentials:"same-origin", body:blob });
      const file = await response.json();
      if (!response.ok || !file.path) throw Error(file.message || file.error || (projectLinesZh() ? "无法保存任务图片。" : "Could not save the task image."));
      attachments.push({ path:file.path, name:file.name, type:blob.type });
    }
    assertCurrent();
    const answer = await projectLinesJson(`${base}/unsent`, { text, canvas:source, canvasView, attachments, topic:projectLinesContextLineSlug() || "new" });
    if (!answer.slug || !answer.step) throw Error(projectLinesZh() ? "无法保存任务。" : "Could not save the task.");
    if (projectLinesTarget === target && projectLinesCanAsk()) {
      projectLinesAdoptLine(answer.slug);
      if (projectLinesPanel.frame) {
        projectLinesPanel.frame.src = projectLinesPanelAddress(answer.step);
        projectLinesPanelShow(true);
      }
    }
  }
  // Save an example's prompt as an unsent Ask on this Canvas's line so the person can review it and pick Run.
  async function projectLinesSaveExampleAsk({ text, title = "" }) {
    if (!projectLinesCanAsk()) throw Error(projectLinesZh() ? "这张画布不在项目里。" : "This Canvas is not in a project.");
    const target = projectLinesTarget;
    await canvasDocumentsSettleDraft(5000, { finalize:true });
    if (projectLinesTarget === target) await projectLinesSave({ picture:true });
    const answer = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/unsent`, {
      text,
      title,
      canvas:target.source,
      canvasView:projectLinesSeenRect(),
      topic:projectLinesContextLineSlug() || "new",
    });
    if (!answer?.slug) throw Error(answer?.error || (projectLinesZh() ? "没能把示例提示保存到任务。" : "Could not save the example prompt to the Task."));
    if (projectLinesTarget !== target) return answer;
    projectLinesAdoptLine(answer.slug);
    const panel = projectLinesPanel;
    if (panel.element) {
      panel.frame.src = projectLinesPanelAddress(answer.step || "");
      projectLinesPanelShow(true);
    }
    return answer;
  }
  async function projectLinesAskOnLine({ text, title = "", agent = "" }) {
    if (!projectLinesCanAsk()) throw Error(projectLinesZh() ? "这张画布不在项目里。" : "This Canvas is not in a project.");
    const target = projectLinesTarget;
    await canvasDocumentsSettleDraft(5000, { finalize:true });
    if (projectLinesTarget === target) await projectLinesSave({ picture:true });
    const response = await projectLinesFetch(`/api/lines/projects/${encodeURIComponent(target.project)}/topics`, { method:"POST", credentials:"same-origin", headers:{ accept:"application/json", "content-type":"application/json" }, body:JSON.stringify({ canvas:target.source, canvasView:projectLinesSeenRect(), text, title, agent }) });
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer?.slug) throw Error(answer?.error || (projectLinesZh() ? "没能把请求发给 Agent。" : "The Ask could not be sent to the agent."));
    if (projectLinesTarget !== target) return answer.slug;
    projectLinesAdoptLine(answer.slug);
    const panel = projectLinesPanel;
    if (panel.element) {
      panel.frame.src = projectLinesPanelAddress();
      projectLinesPanelShow(true);
    }
    return answer.slug;
  }
  function projectLinesPanelLabels() {
    const { button, element, frame } = projectLinesPanel, zh = projectLinesZh();
    if (!element) return;
    button.querySelector("span").textContent = zh ? "笔记与 AI" : "Notes & AI";
    button.setAttribute("aria-label", button.querySelector("span").textContent);
    button.title = zh ? "这张画布的笔记、提问和 AI 的回答" : "This Canvas's notes, Asks and what AI answered";
    element.setAttribute("aria-label", zh ? "这张画布的笔记与 AI" : "Notes and AI for this Canvas");
    frame.title = element.getAttribute("aria-label");
  }
