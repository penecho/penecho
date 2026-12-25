// Projects in the Library.
  function renderServerProjectUi() {
    const manager = document.querySelector("#serverProjectManager"),
      select = document.querySelector("#historyProjectSelect"),
      nav = document.querySelector("#historyProjectNav"),
      remove = document.querySelector("#historyProjectDelete"),
      dialogField = document.querySelector("#newCanvasProjectField"),
      dialogSelect = document.querySelector("#newCanvasProjectSelect");
    if (!manager || !select || !nav || !remove) return;
    const location = state.snapshotLocation,
      visible = location === "server" || location === "cloud";
    manager.hidden = !visible;
    if (dialogField) dialogField.hidden = !visible;
    if (!visible) return;
    const isCloud = location === "cloud",
      projects = isCloud ? cloudCanvasProjects : serverCanvasProjects.length
        ? serverCanvasProjects
        : [{ id:SERVER_DEFAULT_PROJECT_ID, name:"Uncategorized", system:true }],
      allProjectId = isCloud ? CLOUD_ALL_PROJECTS_ID : SERVER_ALL_PROJECTS_ID,
      selectedProjectId = isCloud ? selectedCloudProjectId : selectedServerProjectId;
    select.replaceChildren();
    const all = document.createElement("option");
    all.value = allProjectId;
    all.textContent = t("historyAllCanvases");
    select.append(all);
    for (const project of projects) {
      const option = document.createElement("option");
      option.value = project.id;
      option.textContent = serverProjectName(project);
      select.append(option);
    }
    if (projects.length && ![...select.options].some((option) => option.value === selectedProjectId)) {
      if (isCloud) rememberSelectedCloudProject(cloudDefaultProjectId() || CLOUD_ALL_PROJECTS_ID);
      else rememberSelectedServerProject(SERVER_DEFAULT_PROJECT_ID);
    }
    select.value = isCloud ? selectedCloudProjectId : selectedServerProjectId;
    if (!select.value) select.value = allProjectId;
    const selected = projects.find((project) => project.id === select.value),
      projectProtected = !selected || selected.id === SERVER_DEFAULT_PROJECT_ID || selected.system === true || selected.systemKey === "uncategorized";
    remove.dataset.projectProtected = String(projectProtected);
    remove.disabled = historyBusy() || isCloud && cloudHistorySignInRequired || projectProtected;
    nav.replaceChildren();
    for (const option of select.options) {
      const button = document.createElement("button"), icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
        path = document.createElementNS("http://www.w3.org/2000/svg", "path"), label = document.createElement("span"), count = document.createElement("small"),
        isAll = option.value === allProjectId,
        itemCount = historyPageInfo ? (isAll ? historyPageInfo.totalAll : historyPageInfo.projectCounts[option.value] || 0) : isAll ? snapshotItems.length : snapshotItems.filter((item) => (item.projectId || (isCloud ? "" : SERVER_DEFAULT_PROJECT_ID)) === option.value).length;
      button.className = "history-project-nav-item";
      button.type = "button";
      peButton(button, "menu-item", "");
      button.dataset.projectId = option.value;
      button.setAttribute("aria-current", option.value === select.value ? "page" : "false");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      path.setAttribute("d", isAll ? "M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z" : "M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5Z");
      icon.append(path);
      label.textContent = isAll ? t("all") : option.textContent;
      count.textContent = String(itemCount);
      count.hidden = snapshotItemsLocation !== location;
      button.append(icon, label, count);
      button.onclick = () => {
        if (button.disabled || select.value === option.value && !historyRecentView) return;
        historyRecentView = false;
        updateHistoryNavigation();
        select.value = option.value;
        if (isCloud) rememberSelectedCloudProject(option.value);
        else rememberSelectedServerProject(option.value);
        historyFiltersChanged({immediate:true});
      };
      nav.append(button);
    }
    if (dialogSelect) {
      dialogSelect.replaceChildren();
      for (const project of projects) {
        const option = document.createElement("option");
        option.value = project.id;
        option.textContent = serverProjectName(project);
        dialogSelect.append(option);
      }
      dialogSelect.value = isCloud ? selectedCloudSaveProjectId() : selectedServerSaveProjectId();
      if (!dialogSelect.value) dialogSelect.value = isCloud ? cloudDefaultProjectId() || "" : SERVER_DEFAULT_PROJECT_ID;
    }
  }
  function openServerProjectDialog() {
    const dialog = document.querySelector("#projectDialog"),
      input = document.querySelector("#projectName");
    input.value = "";
    input.setCustomValidity("");
    dialog.dataset.busy = "false";
    if (!dialog.open) dialog.showModal();
    queueMicrotask(() => input.focus());
  }
  async function createServerProject() {
    const dialog = document.querySelector("#projectDialog"),
      input = document.querySelector("#projectName"),
      name = input.value.trim().slice(0, 48);
    if (!name) {
      input.setCustomValidity(t("canvasProjectName"));
      input.reportValidity();
      return false;
    }
    input.setCustomValidity("");
    const isCloud = state.snapshotLocation === "cloud",
      response = await fetch(isCloud ? "/api/cloud/projects" : "/api/canvas-projects", {
        method:"POST",
        credentials:"same-origin",
        headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
        body:JSON.stringify({ name }),
      }),
      body = await snapshotApiResponse(response);
    if (isCloud) rememberSelectedCloudProject(body.project.id);
    else rememberSelectedServerProject(body.project.id);
    await refreshSnapshots();
    if (dialog.open) dialog.close("created");
    showHistoryNoticeKey("canvasProjectCreated", "success");
    return true;
  }
  async function deleteSelectedServerProject(pending = historyDeletePending) {
    if (!pending || pending.type !== "project") return false;
    const isCloud = pending.location === "cloud",
      response = await fetch(isCloud ? `/api/cloud/projects/${encodeURIComponent(pending.id)}` : `/api/canvas-projects/${encodeURIComponent(pending.id)}`, {
      method:"DELETE",
      credentials:"same-origin",
      headers:authenticatedApiHeaders(),
    });
    await snapshotApiResponse(response);
    if (isCloud) rememberSelectedCloudProject(CLOUD_ALL_PROJECTS_ID);
    else rememberSelectedServerProject(SERVER_DEFAULT_PROJECT_ID);
    await refreshSnapshots();
    showHistoryNoticeKey("canvasProjectDeleted", "success", 4200);
    return true;
  }
  async function moveServerSnapshot(id, projectId) {
    const isCloud = state.snapshotLocation === "cloud",
      response = await fetch(isCloud ? `/api/cloud/canvases/${encodeURIComponent(id)}` : `/api/canvases/${encodeURIComponent(id)}/project`, {
      method:isCloud ? "PATCH" : "PUT",
      credentials:"same-origin",
      headers:authenticatedApiHeaders({ "Content-Type":"application/json" }),
      body:JSON.stringify({ projectId }),
    });
    await snapshotApiResponse(response);
    if (state.currentSnapshotId === id && state.currentSnapshotLocation === state.snapshotLocation) state.currentSnapshotProjectId = projectId;
    await refreshSnapshots();
    showHistoryNoticeKey("canvasProjectMoved", "success");
  }
  function snapshotItemsForCurrentView() {
    const location = state.snapshotLocation;
    return location === "server" && selectedServerProjectId !== SERVER_ALL_PROJECTS_ID
      ? snapshotItems.filter((item) => (item.projectId || SERVER_DEFAULT_PROJECT_ID) === selectedServerProjectId)
      : location === "cloud" && selectedCloudProjectId !== CLOUD_ALL_PROJECTS_ID
        ? snapshotItems.filter((item) => item.projectId === selectedCloudProjectId)
        : snapshotItems;
  }
  function historySearchQuery() {
    return String(document.querySelector("#historySearch")?.value || "").trim().toLocaleLowerCase(state.language === "zh" ? "zh-CN" : "en");
  }
  function historySortItems(items) {
    const mode = document.querySelector("#historySort")?.value || "modified",
      locale = state.language === "zh" ? "zh-CN" : "en";
    return items.slice().sort((a, b) => mode === "name"
      ? snapshotName(a).localeCompare(snapshotName(b), locale, { numeric:true, sensitivity:"base" })
      : mode === "created"
        ? Number(b.createdAt || 0) - Number(a.createdAt || 0)
        : Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0));
  }
  function updateHistoryNavigation() {
    const panel = document.querySelector("#historyPanel");
    if (panel) panel.dataset.historyScope = historyRecentView ? "recent" : "location";
    document.querySelector("#historyRecentNav")?.setAttribute("aria-current", historyRecentView && !panel?.dataset.libraryView ? "page" : "false");
    document.querySelector("#historyCanvasNav")?.setAttribute("aria-current", !historyRecentView && !panel?.dataset.libraryView ? "page" : "false");
  }
  function openHistoryCanvas() {
    historyRecentView = false;
    rememberSelectedServerProject(SERVER_ALL_PROJECTS_ID);
    rememberSelectedCloudProject(CLOUD_ALL_PROJECTS_ID);
    updateHistoryNavigation();
    historyFiltersChanged({ immediate:true });
  }
  function openHistoryRecent() {
    historyRecentView = true;
    rememberSelectedServerProject(SERVER_ALL_PROJECTS_ID);
    rememberSelectedCloudProject(CLOUD_ALL_PROJECTS_ID);
    document.querySelector("#historySort").value = "modified";
    updateHistoryNavigation();
    historyFiltersChanged({ immediate:true });
  }
  function historyModifiedLabel(value) {
    const elapsed = Math.max(0, Date.now() - Number(value)), minutes = Math.floor(elapsed / 60000);
    if (minutes < 1) return t("historyEditedJustNow");
    if (minutes < 60) return t("historyEditedMinutes").replace("{count}", String(minutes));
    if (minutes < 1440) return t("historyEditedHours").replace("{count}", String(Math.floor(minutes / 60)));
    if (minutes < 2880) return t("historyEditedYesterday");
    return new Intl.DateTimeFormat(state.language === "zh" ? "zh-CN" : "en", { month:"short", day:"numeric" }).format(value);
  }
