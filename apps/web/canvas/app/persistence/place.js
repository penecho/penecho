// Where a Canvas is saved, and its name.
  function setSnapshotLocation(location, { refresh = true } = {}) {
    historyRecentView = false;
    updateHistoryNavigation();
    if (!SNAPSHOT_LOCATIONS.has(location) || state.snapshotLocation === location) {
      updateSnapshotLocationUi();
      if (snapshotItemsLocation !== location && restoreHistoryPage()) renderSnapshotList();
      return refresh ? refreshSnapshots() : Promise.resolve(false);
    }
    if (snapshotLoadInProgress) {
      state.snapshotLoadGeneration++;
      snapshotLoadInProgress = false;
      snapshotLoadingId = null;
    }
    state.snapshotLocation = location;
    snapshotListGeneration++;
    historyPageController?.abort();
    snapshotListInProgress = false;
    historyPageInfo = null;
    historyDeviceVisible = HISTORY_PAGE_SIZE;
    snapshotListFailedLocation = null;
    serverSnapshotUnavailableKey = "";
    localStorage.setItem("penecho-snapshot-location", location);
    snapshotItems = [];
    snapshotItemsLocation = null;
    if (location === "cloud") cloudCanvasProjects = [];
    else if (location === "server") serverCanvasProjects = [];
    updateSnapshotLocationUi();
    updateNewCanvasDialog();
    if (restoreHistoryPage()) renderSnapshotList();
    else renderSnapshotListLoading(location);
    if (!refresh) return Promise.resolve(true);
    const request = refreshSnapshots();
    request.catch((error) => {
      if (location !== "cloud" || !cloudHistoryRequiresSignIn(error)) setStatus(`${t("snapshotError")}${error.message}`);
    });
    return request;
  }
  function updateHistorySaveFeedbackLanguage() {
    const button = document.querySelector("#historySave"),
      currentButton = document.querySelector("#historySaveCurrent"),
      notice = document.querySelector("#historyNotice");
    if (button) button.textContent = t(snapshotSaveInProgress ? "snapshotSavingShort" : "saveSnapshot");
    if (currentButton) currentButton.textContent = t(snapshotSaveInProgress ? "snapshotSavingShort" : "saveCurrentSnapshot");
    if (notice?.dataset.messageKey) notice.textContent = t(notice.dataset.messageKey);
    updateSnapshotLocationUi();
  }
  function showHistoryNotice(text, tone = "info", { messageKey = "", duration = 2800 } = {}) {
    const notice = document.querySelector("#historyNotice");
    if (!notice) return;
    clearTimeout(historyNoticeTimer);
    notice.textContent = text;
    notice.dataset.messageKey = messageKey;
    notice.dataset.tone = tone;
    notice.classList.add("visible");
    if (duration > 0) {
      historyNoticeTimer = setTimeout(() => {
        notice.classList.remove("visible");
        notice.dataset.messageKey = "";
        notice.textContent = "";
      }, duration);
    }
  }
  function showHistoryNoticeKey(key, tone = "info", duration = 2800) {
    showHistoryNotice(t(key), tone, { messageKey: key, duration });
  }
  function closeHistorySavePanel(focusSummary = false) {
    const panel = document.querySelector("#historySavePanel");
    if (!panel?.open) return false;
    panel.open = false;
    if (focusSummary) panel.querySelector("summary")?.focus({ preventScroll:true });
    return true;
  }
  function setHistoryActivity(text, detail = "", progress = null, tone = "busy") {
    const activity = document.querySelector("#historyActivity"),
      title = document.querySelector("#historyActivityTitle"),
      description = document.querySelector("#historyActivityDetail"),
      bar = document.querySelector("#historyActivityProgress");
    if (!activity || !title || !description || !bar) return;
    clearTimeout(historyActivityTimer);
    activity.hidden = false;
    activity.dataset.tone = tone;
    title.textContent = text;
    description.textContent = detail;
    bar.hidden = tone === "error";
    if (Number.isFinite(progress)) bar.value = Math.max(0, Math.min(100, progress));
    else bar.removeAttribute("value");
  }
  function snapshotByteLabel(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  function hideHistoryActivity(delay = 0) {
    clearTimeout(historyActivityTimer);
    const hide = () => {
      const activity = document.querySelector("#historyActivity");
      if (activity && !snapshotListInProgress && !snapshotLoadInProgress) activity.hidden = true;
    };
    if (delay > 0) historyActivityTimer = setTimeout(hide, delay);
    else hide();
  }
  function historyBusy() { return snapshotSaveInProgress || snapshotLoadInProgress; }
  function updateHistoryReadControls() {
    const busy = historyBusy(), cloudBlocked = state.snapshotLocation === "cloud" && cloudHistorySignInRequired,
      currentSaveLocation = state.currentSnapshotLocation || state.snapshotLocation,
      currentSaveBlocked = currentSaveLocation === "cloud" && cloudHistorySignInRequired,
      panel = document.querySelector("#historyPanel");
    if (panel) panel.setAttribute("aria-busy", String(snapshotListInProgress || snapshotLoadInProgress));
    document.querySelectorAll('input[name="historyStorageLocation"]').forEach((control) => (control.disabled = snapshotSaveInProgress));
    document.querySelectorAll('#historyProjectSelect, #historyProjectCreate, #historyName, #historySave').forEach((control) => (control.disabled = busy || cloudBlocked));
    const projectDelete = document.querySelector("#historyProjectDelete");
    if (projectDelete) projectDelete.disabled = busy || cloudBlocked || projectDelete.dataset.projectProtected === "true";
    const currentSave = document.querySelector("#historySaveCurrent");
    if (currentSave) currentSave.disabled = busy || currentSaveBlocked;
    const topSave = document.querySelector("#saveCanvasBtn");
    if (topSave) topSave.disabled = snapshotSaveInProgress || currentSaveBlocked;
    document.querySelectorAll(".history-load, .history-delete, .history-move, .history-rename").forEach((control) => (control.disabled = busy));
    document.querySelectorAll(".history-save-current").forEach((control) => {
      control.disabled = busy || currentSaveBlocked;
      control.textContent = t(snapshotSaveInProgress ? "snapshotSavingShort" : "saveCurrentSnapshot");
      if (snapshotSaveInProgress) control.setAttribute("aria-busy", "true");
      else control.removeAttribute("aria-busy");
    });
    document.querySelectorAll(".history-card").forEach((card) => card.classList.toggle("loading", snapshotLoadInProgress && card.dataset.snapshotId === snapshotLoadingId));
    document.querySelectorAll(".history-load").forEach((button) => {
      const active = snapshotLoadInProgress && button.dataset.snapshotId === snapshotLoadingId;
      const label = button.querySelector(".history-open-label");
      if (label) label.textContent = t(active ? "snapshotLoadingShort" : "historyOpenCanvas");
      else button.textContent = t(active ? "snapshotLoadingShort" : "historyOpenNow");
      if (active) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
    });
    updateHistorySelectionUi();
  }
  function setHistorySaveBusy(busy) {
    const button = document.querySelector("#historySave"),
      currentButton = document.querySelector("#historySaveCurrent"),
      saveButton = document.querySelector("#saveCanvasBtn");
    snapshotSaveInProgress = busy;
    if (button) {
      button.disabled = busy;
      button.classList.toggle("is-saving", busy);
      button.setAttribute("aria-busy", String(busy));
      button.textContent = t(busy ? "snapshotSavingShort" : "saveSnapshot");
    }
    if (currentButton) {
      currentButton.disabled = busy;
      currentButton.classList.toggle("is-saving", busy);
      currentButton.setAttribute("aria-busy", String(busy));
      currentButton.textContent = t(busy ? "snapshotSavingShort" : "saveCurrentSnapshot");
    }
    if (saveButton) {
      saveButton.disabled = busy;
      saveButton.classList.toggle("is-saving", busy);
      saveButton.setAttribute("aria-busy", String(busy));
    }
    window.PenEchoStudioNavigator?.updateDocument?.();
    if (!busy) renderServerProjectUi();
    updateHistoryReadControls();
  }
  async function saveSnapshotFromHistory() {
    if (snapshotSaveInProgress) return;
    setHistorySaveBusy(true);
    showHistoryNoticeKey("snapshotSaving", "busy", 0);
    try {
      const selectionBusy = selectionAIBusy(),
        selectionBusyKey = selectionAIStatusKey(),
        id = await saveSnapshot();
      showHistoryNoticeKey(id ? "snapshotSaved" : selectionBusy ? selectionBusyKey : "emptyCanvas", id ? "success" : "info");
    } catch (error) {
      const message = `${t("snapshotError")}${error.message}`;
      setStatus(message);
      showHistoryNotice(message, "error", { duration: 5000 });
    } finally {
      setHistorySaveBusy(false);
    }
  }
  async function saveCurrentCanvas() {
    // A folder project page saves the way its autosave does, merging a newer save first.
    if (window.PenEchoFolderProject?.enabled()) return window.PenEchoFolderProject.saveNow();
    if (snapshotSaveInProgress) return;
    // Every guest save entry (button, Mod+S, menu) resumes the save after sign-in.
    if(window.PENECHO_CONFIG?.guestCanvas){await window.PenEchoBrowserDraft?.signIn({ intent:"save" });return;}
    const location = state.currentSnapshotLocation || (window.PENECHO_CONFIG?.browserCanvasEditing ? "cloud" : state.snapshotLocation),
      overwriteId = state.currentSnapshotId && state.currentSnapshotLocation === location ? state.currentSnapshotId : null,
      requestedName = document.querySelector("#historyName")?.value.trim(),
      name = requestedName || currentCanvasDisplayName();
    setHistorySaveBusy(true);
    showHistoryNoticeKey("snapshotSaving", "busy", 0);
    try {
      const selectionBusy = selectionAIBusy(),
        selectionBusyKey = selectionAIStatusKey(),
        id = await saveSnapshot({ overwriteId, name, location });
      showHistoryNoticeKey(id ? (overwriteId ? "snapshotOverwritten" : "snapshotSaved") : selectionBusy ? selectionBusyKey : "emptyCanvas", id ? "success" : "info");
    } catch (error) {
      const message = `${t("snapshotError")}${error.message}`;
      setStatus(message);
      showHistoryNotice(message, "error", { duration:5000 });
    } finally {
      setHistorySaveBusy(false);
    }
  }
  async function saveCurrentHistoryItem(item, location) {
    if (snapshotSaveInProgress || !item || item.id !== state.currentSnapshotId || location !== state.currentSnapshotLocation) return false;
    setHistorySaveBusy(true);
    showHistoryNoticeKey("snapshotSaving", "busy", 0);
    try {
      const selectionBusy = selectionAIBusy(),
        selectionBusyKey = selectionAIStatusKey(),
        id = await saveSnapshot({ overwriteId:item.id, name:currentCanvasDisplayName() || snapshotName(item), location });
      showHistoryNoticeKey(id ? "snapshotOverwritten" : selectionBusy ? selectionBusyKey : "emptyCanvas", id ? "success" : "info");
      return Boolean(id);
    } catch (error) {
      const message = `${t("snapshotError")}${error.message}`;
      setStatus(message);
      showHistoryNotice(message, "error", { duration:5000 });
      return false;
    } finally {
      setHistorySaveBusy(false);
    }
  }
  async function renameCurrentCanvasFromTitle(value) {
    if (snapshotSaveInProgress) return false;
    const name = String(value || "").trim().slice(0, 48),
      location = state.currentSnapshotLocation || state.snapshotLocation,
      overwriteId = state.currentSnapshotId && state.currentSnapshotLocation === location ? state.currentSnapshotId : null;
    if (!name) throw Error(t("canvasNameRequired"));
    if (typeof window.projectLinesRenameCurrent === "function") {
      const handled = await window.projectLinesRenameCurrent(name);
      if (handled !== null) return handled;
    }
    if (name === state.currentSnapshotName) return true;
    // A saved Canvas keeps its name as metadata. A content save would upload
    // the whole bundle without renaming a Cloud Canvas, so rename it directly.
    // Only an unsaved Canvas is saved here, so its name gains a stored identity.
    if (overwriteId) {
      try {
        return await renameSnapshot(overwriteId, location, name);
      } catch (error) {
        const message = `${t("snapshotError")}${error.message}`;
        setStatus(message);
        showHistoryNotice(message, "error", { duration:5000 });
        return false;
      }
    }
    setHistorySaveBusy(true);
    showHistoryNoticeKey("snapshotSaving", "busy", 0);
    try {
      const id = await saveSnapshot({ name, location, allowEmpty:true });
      if (!id) {
        showHistoryNoticeKey(selectionAIBusy() ? selectionAIStatusKey() : "emptyCanvas", "info");
        return false;
      }
      showHistoryNoticeKey("canvasRenamed", "success");
      return true;
    } catch (error) {
      const message = `${t("snapshotError")}${error.message}`;
      setStatus(message);
      showHistoryNotice(message, "error", { duration:5000 });
      return false;
    } finally {
      setHistorySaveBusy(false);
    }
  }
  function snapshotDb() {
    if (snapshotDbPromise) return snapshotDbPromise;
    snapshotDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(SNAPSHOT_DB, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) db.createObjectStore(SNAPSHOT_STORE, { keyPath: "id" });
        if (!db.objectStoreNames.contains(SNAPSHOT_TILE_STORE)) {
          const store = db.createObjectStore(SNAPSHOT_TILE_STORE, { keyPath: "id" });
          store.createIndex("snapshotId", "snapshotId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error("Could not open IndexedDB"));
    });
    return snapshotDbPromise;
  }
  function canvasBlob(canvas, type = "image/png", quality, execution = null) {
    if(execution?.kind!=="mcp") {
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("Could not encode canvas"))), type, quality));
      }

    const pending=canvasBlob.pending||(canvasBlob.pending=new Set());
    if(pending.size>=128)return Promise.reject(Object.assign(Error("Canvas image encoders are still finishing."),{code:"CANVAS_BUSY"}));
    const resource={};pending.add(resource);

    return new Promise((resolve, reject) => {
      let settled=false;
      const finish=(error,blob)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(blob);};
      const timer=setTimeout(()=>finish(Error("Canvas encoding timed out")),15_000);
      try { canvas.toBlob(blob => {pending.delete(resource);blob ? finish(null,blob) : finish(Error("Could not encode canvas"));}, type, quality); }
      catch(error){pending.delete(resource);finish(error);}
    });
  }
  function communityCanvasHasContent(canvas) {
    const sample=document.createElement("canvas"),width=Math.min(64,canvas.width),height=Math.min(64,canvas.height);
    sample.width=Math.max(1,width);
    sample.height=Math.max(1,height);
    const context=sample.getContext("2d",{willReadFrequently:true});
    context.drawImage(canvas,0,0,sample.width,sample.height);
    const pixels=context.getImageData(0,0,sample.width,sample.height).data;
    sample.width=sample.height=1;
    let visible=0,nonWhite=0,min=255,max=0;
    for(let offset=0;offset<pixels.length;offset+=4){
      const alpha=pixels[offset+3];
      if(alpha<12)continue;
      visible++;
      const luminance=(pixels[offset]*299+pixels[offset+1]*587+pixels[offset+2]*114)/1000;
      min=Math.min(min,luminance);
      max=Math.max(max,luminance);
      if(luminance<246)nonWhite++;
    }
    return visible>0&&(nonWhite>0||max-min>5);
  }
  async function communityImageForCanvas(canvas,{maximumBytes,initialQuality}) {
    if(!(canvas instanceof HTMLCanvasElement)||!Number.isInteger(canvas.width)||!Number.isInteger(canvas.height)
      ||canvas.width<1||canvas.height<1||canvas.width>2048||canvas.height>2048)throw Error("The generated community image must be between 1 and 2048 pixels on each side.");
    if(!communityCanvasHasContent(canvas))throw Error("The generated community image does not contain visible content.");
    const qualities=[initialQuality,.78,.70,.62,.54,.46,.38];
    for (const quality of qualities) {
      const blob=await canvasBlob(canvas,"image/webp",quality);
      if (blob.type !== "image/webp") throw Error("This browser could not create the required WebP community preview.");
      if (blob.size<=maximumBytes) {
        const decoded=await imageFromBlob(blob),width=decoded.naturalWidth||decoded.width,height=decoded.naturalHeight||decoded.height;
        if(width!==canvas.width||height!==canvas.height)throw Error("The generated WebP image failed dimension validation.");
        const dataUrl=await blobDataUrl(blob);
        return { contentType:"image/webp",width,height,dataBase64:dataUrl.split(",",2)[1] };
      }
    }
    throw Error("This preview is too detailed to share. Simplify the view or zoom out, then try again.");
  }
