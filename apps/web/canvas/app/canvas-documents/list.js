// The list of open Canvases.
  function canvasDocumentsRender() {
    canvasDocumentsRememberActive();
    const root=document.getElementById("canvasWorkspace"),doc=canvasDocuments.records.get(canvasDocuments.activeId);
    if(doc)doc.title=(typeof currentCanvasDisplayName==="function"?currentCanvasDisplayName():state.currentSnapshotName)||doc.title;
    window.PenEchoStudioNavigator?.workspaceChanged?.();
    if(typeof mcpPublishCanvasCatalog==="function")mcpPublishCanvasCatalog();
    window.PenEchoCompanionCanvases?.changed?.();
    if(!root||!doc)return;
    root.hidden=false;
    const close=document.getElementById("canvasWorkspaceClose");
    close.textContent=canvasDocumentsCopy("Close current canvas","关闭当前画布");close.title=canvasDocumentsCopy("Close Canvas","关闭画布");close.setAttribute("aria-label",close.title);close.disabled=canvasDocuments.switching;
    const status=document.getElementById("canvasWorkspaceStatus"),retry=document.getElementById("canvasWorkspaceRetry");
    status.classList.toggle("sr-only",!canvasDocuments.error&&canvasDocuments.switching);
    status.textContent=canvasDocuments.error||(canvasDocuments.switching?canvasDocumentsCopy("Opening…","正在打开…"):canvasDocuments.records.size>=CANVAS_DOCUMENT_LIMIT?canvasDocumentsLimitMessage():"");
    retry.hidden=!canvasDocuments.retry;retry.textContent=canvasDocumentsCopy("Retry","重试");
  }
  function canvasDocumentsUiAction(work) {
    canvasDocuments.error=null;canvasDocuments.retry=null;
    void work().catch(error=>canvasDocumentsReport(error,work));
  }
  function canvasDocumentHasUnsavedChanges(doc) {
    if(!doc)return false;
    if(canvasDocumentsIsActive(doc))return typeof canvasHasUnsavedChanges==="function"?canvasHasUnsavedChanges():false;
    if(doc.revision===doc.savedRevision)return false;
    const item=doc.stored?.item,hasContent=Boolean(doc.stored?.tileEntries?.length||item?.images?.length||item?.textBoxes?.length||item?.animations?.length||item?.widgets?.length);
    return Boolean(doc.locator?.id||item?.id||hasContent);
  }
  async function canvasDocumentsClose(id,sourceDocumentId=null,options={}) {
    const doc=canvasDocuments.records.get(id);
    if(!doc)return false;
    const active=canvasDocumentsIsActive(doc);
    if(!active&&!options?.allowInactive)throw canvasDocumentsError("CANVAS_CHANGED",canvasDocumentsCopy("The active Canvas changed. Close it again when ready.","当前画布已切换，请重新选择要关闭的画布。"));
    const closingIds=new Set([id,...(sourceDocumentId?[sourceDocumentId]:[])]);
    if(active||closingIds.has(canvasDocuments.activeId)){
      let next=[...canvasDocuments.records.values()].find(d=>!closingIds.has(d.id)),created=false;
      if(!next){next=canvasDocumentsRecord({documentId:canvasDocumentsId(),title:canvasDocumentsCopy("Untitled Canvas","未命名画布")},{item:{widgets:[],textBoxes:[],images:[],animations:[],theme:state.theme},tileEntries:[]});canvasDocuments.records.set(next.id,next);created=true;}
      try{await canvasDocumentsShow(next.id,null,{markSeen:false});}catch(error){if(created&&!canvasDocumentsIsActive(next))canvasDocuments.records.delete(next.id);throw error;}
    }
    const retained=new Set();
    for(const closingId of closingIds){const closing=canvasDocuments.records.get(closingId);if(closing?.bindings?.length){await canvasDocumentsPersist(closing,true);retained.add(closingId);}}
    const deleted=[...closingIds].filter(id=>!retained.has(id));
    if(deleted.length){const db=await canvasDocumentsDb();
      await canvasDocumentsBound(new Promise((resolve,reject)=>{const tx=db.transaction("documents","readwrite");for(const closingId of deleted)tx.objectStore("documents").delete(closingId);tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error("Could not close the Canvas. Retry."));}));
    }
    for(const session of mcpRuntime.sessions.values())if(closingIds.has(session.documentId))session.closed=true;
    // A folder project closes the same tab on its other pages.
    const closedLocators=[...closingIds].map(closingId=>canvasDocuments.records.get(closingId)?.locator).filter(Boolean);
    for(const closingId of closingIds)canvasDocuments.records.delete(closingId);canvasDocumentsRender();
    if(typeof window.dispatchEvent==="function"&&typeof CustomEvent==="function")window.dispatchEvent(new CustomEvent("penecho:canvas-documents-closed",{detail:{locators:closedLocators}}));
    return true;
  }
  document.getElementById("canvasWorkspaceClose")?.addEventListener("click",()=>{const documentId=canvasDocumentsCurrent().id;canvasDocumentsUiAction(()=>requestCanvasTransition({type:"close",documentId}));});
  document.getElementById("canvasWorkspaceRetry")?.addEventListener("click",()=>{const retry=canvasDocuments.retry;if(retry)canvasDocumentsUiAction(retry);});

  // Recovery drafts persist settled edits without accepting AI previews or
  // committing an editor/selection on the user's behalf. Saved Canvas files
  // and their explicit Save revision remain separate from this recovery copy.
  var canvasDocumentsDraft = { ready:false, opening:null, writing:null, timer:0, savedKey:"", activeId:null, commitVersion:0 };
  function canvasDocumentsDraftStorageKey() {
    return "penecho-workspace-active" + (window.PENECHO_CONFIG?.browserDraftId ? `:${window.PENECHO_CONFIG.browserDraftId}` : "");
  }
  function canvasDocumentsRememberActive() {
    if (!canvasDocumentsDraft?.ready || canvasDocumentsDraft.activeId === canvasDocuments.activeId) return;
    canvasDocumentsDraft.activeId = canvasDocuments.activeId;
    try { sessionStorage.setItem(canvasDocumentsDraftStorageKey(), canvasDocuments.activeId || ""); } catch {}
  }
  function canvasDocumentsDraftKey() { return `${canvasDocuments.activeId}:${state.userRevision}:${canvasDocumentsDraft.commitVersion}`; }
  function canvasDocumentsDraftBusy() {
    return Boolean(canvasDocuments.switching || snapshotLoadInProgress || typeof snapshotSaveInProgress !== "undefined" && snapshotSaveInProgress
      || state.drawing || state.widgetGesture || state.imageGesture || state.selectionGesture || state.areaEraseGesture
      || state.pending || state.pendingWidget || state.widgetEdit?.changed || state.imageEdit || state.animationEdit
      || state.selection || state.textEditors?.size || state.agentMutationHistory);
  }
  function canvasDocumentsDraftHasContent() {
    return Boolean(tiles.size || state.widgets.length || state.images.length || state.textBoxes.length
      || state.animations.length || state.preservedSnapshotAnimations?.length || state.history.length || state.future.length);
  }
  async function canvasDocumentsStartDraft(restore = true) {
    if (canvasDocumentsDraft.ready) return;
    if (canvasDocumentsDraft.opening) return canvasDocumentsDraft.opening;
    canvasDocumentsDraft.opening = (async () => {
      const revision = state.userRevision, epoch = canvasDocuments.epoch;
      let activeId = "";
      try { activeId = sessionStorage.getItem(canvasDocumentsDraftStorageKey()) || ""; } catch {}
      await canvasDocumentsReady();
      if (restore && revision === state.userRevision && epoch === canvasDocuments.epoch
        && !canvasDocumentsDraftHasContent() && !canvasDocumentsDraftBusy()) {
        // A tab restores its own active document. Browser drafts also support
        // reopening their explicit, namespaced URL in a fresh tab.
        const saved = canvasDocuments.records.get(activeId) || (window.PENECHO_CONFIG?.browserDraftId
          ? [...canvasDocuments.records.values()].filter(doc => doc.stored && !canvasDocumentsIsEmptyPlaceholder(doc)).sort((a,b) => (b.firstSeenAt || 0) - (a.firstSeenAt || 0))[0] : null);
        if (saved?.stored) {
          await canvasDocumentsShow(saved.id);
          canvasDocumentsDraft.savedKey = canvasDocumentsDraftKey();
        }
      }
      canvasDocumentsDraft.ready = true;
      canvasDocumentsRememberActive();
      canvasDocumentsScheduleDraft(false);
    })().finally(() => { canvasDocumentsDraft.opening = null; });
    return canvasDocumentsDraft.opening;
  }
  function canvasDocumentsScheduleDraft(committed = true) {
    window.PenEchoFolderProject?.changed?.();
    if (!canvasDocumentsDraft?.ready || window.PENECHO_CONFIG?.runtime === "viewer") return;
    // AI commits and coalesced Widget changes can save history without changing
    // userRevision. Track them separately from the user-edit conflict guard.
    if (committed) canvasDocumentsDraft.commitVersion++;
    canvasDocumentsRememberActive();
    clearTimeout(canvasDocumentsDraft.timer);
    canvasDocumentsDraft.timer = setTimeout(() => { void canvasDocumentsFlushDraft().catch(error => canvasDocumentsReport(error, canvasDocumentsFlushDraft)); }, 750);
  }
  async function canvasDocumentsFlushDraft() {
    if (!canvasDocumentsDraft?.ready || window.PENECHO_CONFIG?.runtime === "viewer") return;
    if (canvasDocumentsDraft.writing) return canvasDocumentsDraft.writing;
    canvasDocumentsRememberActive();
    const key = canvasDocumentsDraftKey();
    if (canvasDocumentsDraftBusy() || key === canvasDocumentsDraft.savedKey || !canvasDocumentsDraftHasContent()) return;
    const doc = canvasDocumentsCurrent(), epoch = canvasDocuments.epoch, revision = state.userRevision;
    canvasDocumentsDraft.writing = (async () => {
      canvasDocumentsSyncExtension(doc);
      const item = canvasDocumentsActiveSnapshot(), tileEntries = await canvasDocumentsTileEntries();
      // A stroke, document switch or edit during encoding invalidates the copy.
      if (epoch !== canvasDocuments.epoch || key !== canvasDocumentsDraftKey() || canvasDocumentsDraftBusy()) return;
      doc.stored = { item, tileEntries }; doc.revision = revision; doc.savedRevision = state.snapshotSavedRevision;
      doc.undo = state.history; doc.redo = state.future; doc.hasUserHistory = true;
      await canvasDocumentsPersist(doc);
      if (epoch === canvasDocuments.epoch && key === canvasDocumentsDraftKey()) canvasDocumentsDraft.savedKey = key;
    })().finally(() => { canvasDocumentsDraft.writing = null; });
    return canvasDocumentsDraft.writing;
  }
  function canvasDocumentsDraftUnsaved() {
    if (window.PENECHO_CONFIG?.runtime === "viewer") return false;
    // A selected Widget that has not been moved or resized holds nothing back:
    // its in-Widget edits (diagram boxes) are already committed Canvas changes.
    if (state.textEditors?.size || state.pending || state.pendingWidget || state.widgetEdit?.changed || state.imageEdit || state.animationEdit || state.selection || state.drawing) return true;
    return canvasDocumentsDraftHasContent() && canvasDocumentsDraftKey() !== canvasDocumentsDraft?.savedKey;
  }
  setInterval(() => { void canvasDocumentsFlushDraft().catch(error => canvasDocumentsReport(error, canvasDocumentsFlushDraft)); }, 3000);
  document.addEventListener("visibilitychange", () => { if (document.hidden) void canvasDocumentsFlushDraft().catch(error => canvasDocumentsReport(error, canvasDocumentsFlushDraft)); });
  addEventListener("pagehide", () => { void canvasDocumentsFlushDraft().catch(() => {}); });
  addEventListener("beforeunload", event => {
    if (typeof projectLinesShellDormant === "function" && projectLinesShellDormant()) return;
    if (!canvasDocumentsDraftUnsaved()) return;
    void canvasDocumentsFlushDraft().catch(() => {});
    event.preventDefault(); event.returnValue = "";
  });
  // A guest draft signs in or registers in this same tab. returnTo keeps the
  // exact workspace URL, including mode=companion. An explicit Save leaves a
  // short-lived intent for this tab that is resumed once, signed in, for the
  // same document; Cloud documents are never created without that Save.
  const BROWSER_DRAFT_INTENT_TTL_MS = 30 * 60 * 1000;
  function canvasDocumentsIntentKey() {
    return `penecho-browser-draft-intent:${window.PENECHO_CONFIG?.browserDraftId || ""}`;
  }
  function canvasDocumentsPeekIntent(now = Date.now()) {
    let intent = null;
    try { intent = JSON.parse(sessionStorage.getItem(canvasDocumentsIntentKey()) || "null"); } catch { return null; }
    const age = now - Number(intent?.createdAt);
    return ["save", "keep", "promote_to_project"].includes(intent?.action) && age >= 0 && age < BROWSER_DRAFT_INTENT_TTL_MS ? intent : null;
  }
  function canvasDocumentsClearIntent() {
    try { sessionStorage.removeItem(canvasDocumentsIntentKey()); } catch {}
  }
  function canvasDocumentsTakeIntent(now = Date.now()) {
    const intent = canvasDocumentsPeekIntent(now);
    if (intent?.action !== "promote_to_project") canvasDocumentsClearIntent();
    return intent;
  }
  async function canvasDocumentsSettleDraft(timeoutMs = 5000, { finalize = false } = {}) {
    if (canvasDocumentsDraft.opening) await canvasDocumentsDraft.opening;
    // Leaving the page must not drop an open editor or selection.
    if (finalize) await finalizeCanvasForSnapshot();
    const deadline = Date.now() + timeoutMs;
    while (canvasDocumentsDraftBusy()) {
      if (Date.now() >= deadline) throw canvasDocumentsError("CANVAS_BUSY", canvasDocumentsCopy("The Canvas is still updating. Try again in a moment; your draft is kept.", "画布仍在更新，请稍后重试；草稿会保留。"));
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await canvasDocumentsFlushDraft();
    if (canvasDocumentsDraft.ready && canvasDocumentsDraftUnsaved()) throw canvasDocumentsError("DRAFT_NOT_SAVED", canvasDocumentsCopy("The browser draft could not be stored. Try again before signing in.", "无法保存浏览器草稿，请重试后再登录。"));
  }
  async function canvasDocumentsResumeIntent() {
    const intent = canvasDocumentsTakeIntent();
    if (!intent) return false;
    if (window.PENECHO_CONFIG?.guestCanvas) {
      if (intent.action === "promote_to_project") {
        canvasDocumentsClearIntent();
        setStatus(canvasDocumentsCopy("Sign-in was not completed. Your draft is kept here; choose Save to Project again when ready.", "未完成登录。草稿仍保留在此浏览器中，准备好后可再次保存到项目。"));
        return false;
      }
      setStatus(canvasDocumentsCopy("Sign-in was not completed. Your draft is kept in this browser; choose Save again when ready.", "未完成登录。草稿仍保留在此浏览器中，准备好后可再次保存。"));
      return false;
    }
    if (intent.action === "promote_to_project") {
      if (window.PenEchoCompanionProjectBridge?.resumePromote) return Boolean(await window.PenEchoCompanionProjectBridge.resumePromote(intent));
      canvasDocumentsClearIntent();
      return false;
    }
    // Signed in from a guest's folder page: keep its Canvases in this account.
    if (intent.action === "keep") return Boolean(await window.PenEchoFolderProject?.keep?.());
    if (intent.documentId && intent.documentId !== canvasDocuments.activeId) {
      setStatus(canvasDocumentsCopy("Signed in. Open the Canvas you were saving and choose Save.", "已登录。请打开要保存的画布，然后选择保存。"));
      return false;
    }
    await saveCurrentCanvas();
    return true;
  }
  function saveCurrentCanvasFromUser() {
    // A folder project saves by itself, a guest's too.
    if (window.PenEchoFolderProject?.enabled()) return window.PenEchoFolderProject.saveNow();
    if (window.PENECHO_CONFIG?.guestCanvas && window.PenEchoBrowserDraft) return window.PenEchoBrowserDraft.signIn({ intent:"save" });
    // Edits on a shared Canvas are already kept live; Save makes your own copy.
    if (window.PENECHO_CONFIG?.liveShare && !state.currentSnapshotId) {
      if (window.PENECHO_CONFIG.guestCanvas) { location.assign(`/auth.html?returnTo=${encodeURIComponent(location.pathname)}`); return null; }
      setStatus(canvasDocumentsCopy("Your edits are already shared live. Saving your own copy…", "你的改动已实时共享。正在保存你自己的副本…"));
    }
    return saveCurrentCanvas();
  }
  // A guest signs in, or signs up, and keeps what they made here: a folder page's Canvases, or this draft.
  function canvasGuestSignIn({ signup = false } = {}) {
    if (window.PenEchoBrowserDraft) return window.PenEchoBrowserDraft.signIn({ intent:window.PenEchoFolderProject?.guest?.() ? "keep" : "save", signup });
    location.assign(`/auth.html?returnTo=${encodeURIComponent(location.pathname + location.search)}${signup ? "#signup" : ""}`);
    return null;
  }
  if (window.PENECHO_CONFIG?.browserDraftId) window.PenEchoBrowserDraft = {
    open:() => canvasDocumentsStartDraft(true),
    flush:canvasDocumentsFlushDraft,
    clearIntent:canvasDocumentsClearIntent,
    resumeIntent:() => canvasDocumentsResumeIntent().catch(error => { setStatus(String(error?.message || error)); return false; }),
    async signIn({ intent = "", signup = false, projectName = "", createStarterLine = false, operationId = "", guestProjectId = "" } = {}) {
      // A draft that cannot be stored keeps the user here, with nothing lost.
      try { await canvasDocumentsSettleDraft(5000, { finalize:true }); }
      catch (error) { setStatus(String(error?.message || error)); return false; }
      if (intent === "save" || intent === "keep" || intent === "promote_to_project") {
        const record = {
          action:intent,
          documentId:canvasDocuments.activeId,
          createdAt:Date.now(),
          ...(intent === "promote_to_project" ? {
            projectName:String(projectName || "").trim().slice(0, 160),
            createStarterLine:Boolean(createStarterLine),
            operationId:String(operationId || crypto.randomUUID()),
            ...(guestProjectId ? { guestProjectId:String(guestProjectId) } : {})
          } : {})
        };
        try { sessionStorage.setItem(canvasDocumentsIntentKey(), JSON.stringify(record)); } catch {}
      }
      location.assign(`/auth.html?returnTo=${encodeURIComponent(location.pathname + location.search)}${signup ? "#signup" : ""}`);
      return true;
    }
  };
  // Returning with Back from the sign-in page restores this page from cache.
  addEventListener("pageshow", event => { if (event.persisted && window.PenEchoBrowserDraft) void window.PenEchoBrowserDraft.resumeIntent(); });
