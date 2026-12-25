// Drafts kept while they are not saved.
  function canvasDocumentsIsEmptyPlaceholder(doc) {
    const meta=doc.metadata||doc,item=doc.stored?.item,workspace=doc.workspace||(doc.metadata?item?.bundleExtensions?.[CANVAS_WORKSPACE_EXTENSION]||{}:canvasDocumentsWorkspaceData(doc));
    // The first document in an explicit browser draft is a durable MCP target,
    // even before its first edit. Ordinary website placeholders stay disposable.
    if(window.PENECHO_CONFIG?.browserDraftId&&doc.browserDraftInitial===true)return false;
    // Only positively identified, unused blank pages are disposable. Saved,
    // named, bound, edited or partially recovered documents remain open.
    if(!item||!Array.isArray(doc.stored.tileEntries)||doc.stored.tileEntries.length)return false;
    if(doc.locator||doc.savedAt||item.id||item.projectId||item.currentRevisionId||meta.locators?.length||meta.bindings?.length||meta.context||doc.agentDraft||doc.hasUserHistory||doc.undo?.length||doc.redo?.length)return false;
    if([meta.title,item.name].some(title=>title&&!/^(untitled canvas|未命名画布)$/i.test(String(title).trim())))return false;
    if(["widgets","images","textBoxes","animations","preservedAssets"].some(key=>item[key]!=null&&(!Array.isArray(item[key])||item[key].length)))return false;
    if(["sessions","internalSessions","messages","feedback","changes"].some(key=>workspace[key]?.length))return false;
    if([...mcpRuntime.sessions.values()].some(session=>!session.closed&&session.documentId===doc.id))return false;
    if(Object.keys(item.manifestExtensions||{}).length||Object.keys(item.bundleExtensions||{}).some(key=>![CANVAS_DOCUMENT_EXTENSION,CANVAS_WORKSPACE_EXTENSION,"penechoObjectOrder"].includes(key)))return false;
    return true;
  }
  function canvasDocumentsRetireEmptyPlaceholder(doc) {
    if(doc&&!canvasDocumentsIsActive(doc)&&canvasDocumentsIsEmptyPlaceholder(doc))canvasDocuments.records.delete(doc.id);
  }
  async function canvasDocumentsDb() {
    if(canvasDocuments.db)return canvasDocuments.db;
    const request=indexedDB.open("penecho-workspace-documents"+(window.PENECHO_CONFIG?.browserDraftId?`:${window.PENECHO_CONFIG.browserDraftId}`:""),1);
    request.onupgradeneeded=()=>request.result.createObjectStore("documents",{keyPath:"id"});
    canvasDocuments.db=await canvasDocumentsBound(requestResult(request));return canvasDocuments.db;
  }
  async function canvasDocumentsInitializeBrowserDraft(db,active) {
    if(!window.PENECHO_CONFIG?.browserDraftId)return;
    let activeId="";try{activeId=sessionStorage.getItem(canvasDocumentsDraftStorageKey())||"";}catch{}
    // A read/write transaction serializes simultaneous first opens across tabs.
    // Persist an actual document, rather than deriving its ID from a workspace
    // URL: another browser profile must not impersonate a missing original draft.
    await canvasDocumentsBound(new Promise((resolve,reject)=>{
      const tx=db.transaction("documents","readwrite"),store=tx.objectStore("documents"),request=store.getAll();
      request.onsuccess=()=>{
        const items=request.result.filter(item=>!item.closed&&canvasDocumentIdentity.normalizeMetadata(item.metadata)&&item.stored),
          saved=items.find(item=>item.id===activeId)||items.filter(item=>item.browserDraftInitial===true||!canvasDocumentsIsEmptyPlaceholder(item)).sort((a,b)=>(b.firstSeenAt||0)-(a.firstSeenAt||0))[0];
        if(saved){if(saved.browserDraftInitial!==true&&!items.some(item=>item.browserDraftInitial===true))store.put({...saved,browserDraftInitial:true});return;}
        const metadata=canvasDocumentsMetadata(active),workspace=canvasDocumentsWorkspaceData(active);
        store.put({id:active.id,metadata,workspace,browserDraftInitial:true,revision:active.revision,savedRevision:0,firstSeenAt:active.firstSeenAt,
          stored:{item:{version:2,id:null,name:active.title,theme:state.theme,widgets:[],textBoxes:[],images:[],animations:[],bundleExtensions:{[CANVAS_DOCUMENT_EXTENSION]:metadata,[CANVAS_WORKSPACE_EXTENSION]:workspace}},tileEntries:[]}});
      };
      tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error("Could not store the browser draft. Free device storage, then retry."));
    }));
  }
  async function canvasDocumentsReady() {
    const active=canvasDocumentsCurrent();
    if(state.canvasAgentCanvasKey?.startsWith("draft:"))canvasAgentCanvasDidPersist("workspace",active.id);
    if(!canvasDocuments.ready)canvasDocuments.ready=(async()=>{
      const db=await canvasDocumentsDb();await canvasDocumentsInitializeBrowserDraft(db,active);
      const items=await canvasDocumentsBound(requestResult(db.transaction("documents","readonly").objectStore("documents").getAll()));
      const conversationKeys=new Set(typeof canvasAgentStoredHistoryGroups==="function"?canvasAgentStoredHistoryGroups().map(group=>group.canvasKey):[]);
      const candidates=new Map();
      for(const item of items) {
        const meta=!item.closed&&canvasDocumentIdentity.normalizeMetadata(item.metadata);
        if(meta&&canvasDocuments.records.has(meta.documentId)){
          const doc=canvasDocuments.records.get(meta.documentId);canvasDocumentsRestoreFirstSeenAt(doc,item);
          if(window.PENECHO_CONFIG?.browserDraftId&&item.browserDraftInitial===true){doc.browserDraftInitial=true;doc.stored||=item.stored;}
        }
        if(meta&&!canvasDocuments.records.has(meta.documentId)&&(!canvasDocumentsIsEmptyPlaceholder(item)||conversationKeys.has(`workspace:${meta.documentId}`)))candidates.set(meta.documentId,{item,meta});
      }
      const available=Math.max(0,CANVAS_DOCUMENT_LIMIT-canvasDocuments.records.size);
      for(const {item,meta} of available?[...candidates.values()].slice(-available):[]) {
        const doc=canvasDocumentsRecord(meta,item.stored);canvasDocumentsRestoreFirstSeenAt(doc,item);canvasDocumentsRestoreWorkspace(doc,item.workspace);
        doc.revision=item.revision||1;doc.savedRevision=item.savedRevision||0;doc.unseen=canvasDocumentsUnseen(item.unseen);doc.locator=item.locator||null;doc.savedAt=canvasDocumentsSavedAt(item.savedAt)||(doc.locator?canvasDocumentsSnapshotSavedAt(item.stored?.item):0);doc.agentDraft=typeof item.agentDraft==="string"?item.agentDraft.slice(0,16000):"";
        doc.hasUserHistory=Boolean(item.hasUserHistory||conversationKeys.has(`workspace:${doc.id}`));
        doc.browserDraftInitial=Boolean(window.PENECHO_CONFIG?.browserDraftId&&item.browserDraftInitial===true);
        canvasDocuments.records.set(doc.id,doc);
      }
      canvasDocumentsRender();
    })().catch(error=>{canvasDocuments.ready=null;throw error;});
    return canvasDocuments.ready;
  }
  async function canvasDocumentsPersist(doc,closed=false,execution=null,beforeWrite=null) {
    const db=await canvasDocumentsAwait(()=>canvasDocumentsDb(),execution);
    if(execution)canvasAgentAssertToolExecution(execution);
    beforeWrite?.();
    const payload={id:doc.id,metadata:canvasDocumentsMetadata(doc),stored:doc.stored,workspace:canvasDocumentsWorkspaceData(doc),revision:doc.revision,savedRevision:doc.savedRevision,savedAt:doc.savedAt,firstSeenAt:doc.firstSeenAt,unseen:canvasDocumentsUnseen(doc.unseen),locator:doc.locator||null,agentDraft:String(doc.agentDraft||"").slice(0,16000),hasUserHistory:Boolean(doc.hasUserHistory),closed,...(doc.browserDraftInitial?{browserDraftInitial:true}:{})};
    if(execution?.kind!=="mcp") {
      await canvasDocumentsBound(new Promise((resolve,reject)=>{const tx=db.transaction("documents","readwrite");tx.objectStore("documents").put(payload);tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error("Could not save the workspace. Free device storage, then retry."));}));
      return;
    }
    await canvasDocumentsAwait(()=>new Promise((resolve,reject)=>{
      beforeWrite?.();
      const tx=db.transaction("documents","readwrite"),signal=execution.controller.signal;
      const abort=()=>{try{tx.abort();}catch{}};
      const timer=setTimeout(()=>{execution.controller.abort(canvasDocumentsError("STORAGE_TIMEOUT","The MCP workspace save timed out."));abort();},15_000);
      const finish=error=>{clearTimeout(timer);signal.removeEventListener("abort",abort);error?reject(error):resolve();};
      signal.addEventListener("abort",abort,{once:true});
      if(signal.aborted){abort();finish(canvasDocumentsError("REQUEST_CANCELLED","The MCP save was cancelled."));return;}
      tx.objectStore("documents").put(payload);
      tx.oncomplete=()=>finish(signal.aborted?signal.reason:null);
      tx.onabort=tx.onerror=()=>finish(signal.reason||tx.error||Error("Could not save the workspace."));
    }),execution);
  }
  function canvasDocumentsReport(error,retry=null) {
    canvasDocuments.error=String(error?.message||error);canvasDocuments.retry=retry;canvasDocumentsRender();
  }
  function canvasDocumentsChanged(doc,kind,objectId=null) {
    if(canvasDocumentsIsActive(doc))doc.revision=state.userRevision;else {doc.revision++;window.PenEchoFolderProject?.changed?.(doc.id);}
    doc.changes.push({cursor:++doc.changeSequence,kind,objectId,at:Date.now()});
    if(doc.changes.length>200)doc.changes.splice(0,doc.changes.length-200);
    doc.unseen=Math.min(Number.MAX_SAFE_INTEGER,canvasDocumentsUnseen(doc.unseen)+1);
    canvasDocumentsSyncExtension(doc);canvasDocumentsRender();
  }
  function canvasDocumentsActiveSnapshot() {
    return {version:2,id:state.currentSnapshotId,name:state.currentSnapshotName,theme:state.theme,view:canvasDocumentsSavedView(),widgets:serializedWidgets(),textBoxes:storedTextBoxes(),images:storedImages(),animations:serializedAnimations(),
      projectId:state.currentSnapshotProjectId,currentRevisionId:state.currentSnapshotRevisionId,bundleExtensions:snapshotCanvasObjectExtensions(),manifestExtensions:snapshotExtensionObject(state.currentSnapshotManifestExtensions),preservedAssets:snapshotPreservedAssets(state.currentSnapshotPreservedAssets)};
  }
  function canvasDocumentsSavedView() {
    // A camera outside the finite Canvas has no visible Canvas intersection.
    // Preserve its exact camera without requiring a nonempty clipped region.
    const view=viewportRect();return {scale:state.scale,panX:state.panX,panY:state.panY,readingStage:mcpReadingScreenStage(),navigationLocked:state.navigationLocked,region:view?{x:view.x,y:view.y,w:view.w,h:view.h}:null};
  }
