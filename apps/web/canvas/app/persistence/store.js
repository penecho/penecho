// Saved Canvases: the browser's own store.
// Canvas snapshots, export, drawing history, strokes, and lasso selection.
  const dirtyHistoryMaskCopies = new WeakMap();
  const SNAPSHOT_DB = "penecho-canvas-history"+(window.PENECHO_CONFIG?.browserDraftId?`:${window.PENECHO_CONFIG.browserDraftId}`:""),
    SNAPSHOT_STORE = "snapshots",
    SNAPSHOT_TILE_STORE = "snapshot-tiles",
    SNAPSHOT_TILE_DECODE_BATCH_SIZE = 8,
    SNAPSHOT_IMAGE_DECODE_BATCH_SIZE = 4,
    SNAPSHOT_LOCATIONS = new Set(["device", "server", "cloud"]),
    SERVER_DEFAULT_PROJECT_ID = "uncategorized",
    SERVER_ALL_PROJECTS_ID = "all",
    SERVER_PROJECT_SESSION_KEY = "penecho-selected-canvas-project",
    CLOUD_ALL_PROJECTS_ID = "all",
    CLOUD_PROJECT_SESSION_KEY = "penecho-selected-cloud-project",
    HISTORY_VIEW_STORAGE_KEY = "penecho-history-view-v2";
  let snapshotDbPromise = null,
    snapshotItems = [],
    snapshotSaveInProgress = false,
    canvasSnapshotFinalizationDepth = 0,
    snapshotListGeneration = 0,
    historyListRenderGeneration = 0,
    historyListRenderFrame = 0,
    historyOpenWorkGeneration = 0,
    historyNoticeTimer = 0,
    historyActivityTimer = 0,
    historyPreviewUrls = new Map(),
    historyPreviewLoader = null,
    snapshotListInProgress = false,
    snapshotLoadInProgress = false,
    snapshotLoadingId = null,
    snapshotItemsLocation = null,
    snapshotListFailedLocation = null,
    snapshotLocationCountCache = new Map(),
    serverSnapshotUnavailableKey = "",
    serverCanvasProjects = [],
    selectedServerProjectId = storedServerProjectId(),
    cloudCanvasProjects = [],
    cloudHistoryCache = null,
    selectedCloudProjectId = storedCloudProjectId(),
    cloudHistorySignInRequired = false,
    pendingCanvasTransition = null,
    historyDeletePending = null,
    historySelectedSnapshotId = null,
    historySelectedSnapshotLocation = null,
    historyGridSelectionActivated = false,
    historyRecentView = false;
  function currentCanvasDisplayName() {
    return state.currentCanvasSuggestedName || state.currentSnapshotName;
  }
  function currentCanvasNeedsAgentName() {
    const name=String(state.currentCanvasSuggestedName||state.currentSnapshotName||"").trim();
    // Saving or restoring a default title does not make the Canvas named.
    return !name || /^(untitled canvas|未命名画布)$/i.test(name) || (!state.currentSnapshotHasExplicitName && !state.currentCanvasSuggestedName);
  }
  function applyCurrentCanvasGeneratedName(value) {
    const name=String(value||"").replace(/\s+/g," ").trim().slice(0,48).trim();
    if(!name||!currentCanvasNeedsAgentName())return false;
    state.currentCanvasSuggestedName=name;
    window.PenEchoStudioNavigator?.updateDocument?.();
    return true;
  }
  function validServerProjectSelection(projectId) {
    return projectId === SERVER_DEFAULT_PROJECT_ID || projectId === SERVER_ALL_PROJECTS_ID || /^project-[a-zA-Z0-9-]{8,64}$/.test(projectId || "");
  }
  function storedServerProjectId() {
    try {
      const projectId = sessionStorage.getItem(SERVER_PROJECT_SESSION_KEY);
      return validServerProjectSelection(projectId) ? projectId : SERVER_DEFAULT_PROJECT_ID;
    } catch {
      return SERVER_DEFAULT_PROJECT_ID;
    }
  }
  function rememberSelectedServerProject(projectId) {
    selectedServerProjectId = validServerProjectSelection(projectId) ? projectId : SERVER_DEFAULT_PROJECT_ID;
    try { sessionStorage.setItem(SERVER_PROJECT_SESSION_KEY, selectedServerProjectId); } catch {}
    return selectedServerProjectId;
  }
  function selectedServerSaveProjectId() {
    return selectedServerProjectId === SERVER_ALL_PROJECTS_ID ? SERVER_DEFAULT_PROJECT_ID : selectedServerProjectId;
  }
  function validCloudProjectSelection(projectId) {
    return projectId === CLOUD_ALL_PROJECTS_ID || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId || "");
  }
  function storedCloudProjectId() {
    try {
      const projectId = sessionStorage.getItem(CLOUD_PROJECT_SESSION_KEY);
      return validCloudProjectSelection(projectId) ? projectId : CLOUD_ALL_PROJECTS_ID;
    } catch {
      return CLOUD_ALL_PROJECTS_ID;
    }
  }
  function rememberSelectedCloudProject(projectId) {
    selectedCloudProjectId = validCloudProjectSelection(projectId) ? projectId : CLOUD_ALL_PROJECTS_ID;
    try { sessionStorage.setItem(CLOUD_PROJECT_SESSION_KEY, selectedCloudProjectId); } catch {}
    return selectedCloudProjectId;
  }
  function cloudDefaultProjectId() {
    return cloudCanvasProjects.find((project) => project.systemKey === "uncategorized")?.id || cloudCanvasProjects[0]?.id || null;
  }
  function selectedCloudSaveProjectId() {
    // A folder page saves into its folder's project (a guest's, or a signed-out app's, stays with its page).
    if (window.PENECHO_CONFIG?.folderProject?.localProjectId) return window.PENECHO_CONFIG.folderProject.localProjectId;
    const folderProject = window.PENECHO_CONFIG?.folderProject?.cloudProjectId || window.PENECHO_CONFIG?.folderProject?.guestProjectId;
    if (folderProject !== CLOUD_ALL_PROJECTS_ID && validCloudProjectSelection(folderProject)) return folderProject;
    return selectedCloudProjectId === CLOUD_ALL_PROJECTS_ID ? cloudDefaultProjectId() : selectedCloudProjectId;
  }
  function snapshotLocationLabel(location = state.snapshotLocation) {
    return t(location === "server" ? "storagePenEchoServer" : location === "cloud" ? "storagePenEchoCloud" : "storageThisDevice");
  }
  function cloudHistoryCopy(key) {
    return t({
      title:"snapshotCloudSignInRequired",
      description:"snapshotCloudSignInHint",
      action:"openPenEchoCloud",
      confirmExternalOpen:"openCloudCanvasUnsaved",
    }[key] || key);
  }
  function cloudHistoryRequiresSignIn(error) {
    // Only the connector's explicit session-invalid contract may turn Cloud
    // History into a signed-out state. A generic 401 can come from a proxy or
    // an unrelated request and must remain an ordinary recoverable error.
    return String(error?.code || "") === "cloud_sign_in_required";
  }
  function cacheCloudHistory(items) {
    cloudHistoryCache = {
      items:Array.isArray(items) ? items.slice() : [],
      projects:cloudCanvasProjects.slice(),
    };
  }
  function restoreCloudHistoryCache() {
    if (!cloudHistoryCache) return false;
    snapshotItems = cloudHistoryCache.items.slice();
    cloudCanvasProjects = cloudHistoryCache.projects.slice();
    snapshotItemsLocation = "cloud";
    return true;
  }
  function clearCloudHistoryCache() {
    cloudHistoryCache = null;
  }
  function updateSnapshotLocationUi() {
    const location = SNAPSHOT_LOCATIONS.has(state.snapshotLocation) ? state.snapshotLocation : "device",
      descriptionKey = location === "server" ? "storagePenEchoServerDescription" : location === "cloud" ? "storagePenEchoCloudDescription" : "storageThisDeviceDescription";
    document.querySelectorAll('input[name="historyStorageLocation"], input[name="newCanvasStorageLocation"]').forEach((input) => {
      input.checked = input.value === location;
    });
    for (const id of ["historyStorageDescription", "newCanvasStorageDescription"]) {
      const description = document.querySelector(`#${id}`);
      if (description) description.textContent = t(descriptionKey);
    }
    renderServerProjectUi();
  }
