// Saved ones: found, renamed, opened.
  async function canvasDocumentsFindSaved(args={}) {
    const candidates=[],providers=[];
    await Promise.all(["device","server","cloud"].map(async location=>{
      try {
        let items;
        if(location==="device")items=await canvasDocumentsBound(allSnapshots());
        else {
          const response=await fetch(location==="server"?"/api/canvases?metadataOnly=1":"/api/cloud/library",{headers:authenticatedApiHeaders(),credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(12000)});
          if(!response.ok)throw Object.assign(Error(`${location}: ${response.status}`),{status:response.status});
          const body=await response.json();items=Array.isArray(body.canvases)?body.canvases:[];
        }
        for(const item of items) {
          const locator={location,id:item.id},metadata=canvasDocumentIdentity.normalizeMetadata(item.bundleExtensions?.[CANVAS_DOCUMENT_EXTENSION]),documentId=metadata?.documentId||item.documentId||await canvasDocumentIdentity.legacyId(locator);
          if(!args.documentId||args.documentId===documentId)candidates.push({documentId,title:item.name||"",locator,updatedAt:item.updatedAt||item.createdAt||0,active:false});
        }
        providers.push({location,status:"ok"});
      } catch(error) {providers.push({location,status:[401,403].includes(error.status)?"unauthorized":error.name==="TimeoutError"||error instanceof TypeError?"offline":"unavailable",retryable:true,message:String(error.message).slice(0,200)});}
    }));
    return {canvases:candidates,providers};
  }
  // Rename metadata without capturing, saving or showing the Canvas content.
  async function canvasDocumentsRenameSaved(doc,title,execution) {
    if(!doc.locator)return false;
    // A folder project's Canvas takes its new name with its next save.
    if(window.PenEchoFolderProject?.renamed?.(doc))return true;
    const {id,location}=doc.locator,controller=new AbortController(),signal=execution?.controller?.signal;
    const abort=()=>controller.abort(signal.reason||canvasDocumentsError("REQUEST_CANCELLED","The rename was cancelled."));
    signal?.addEventListener("abort",abort,{once:true});if(signal?.aborted)abort();
    const timer=setTimeout(()=>controller.abort(canvasDocumentsError("STORAGE_TIMEOUT","The Canvas name update timed out. Retry with the same requestId.")),10000);
    const scoped={...execution,kind:"mcp",controller};
    try {
      await canvasDocumentsAwait(async()=>{
        if(location==="device") {
          const db=await snapshotDb();canvasAgentAssertToolExecution(scoped);
          const tx=db.transaction(SNAPSHOT_STORE,"readwrite"),store=tx.objectStore(SNAPSHOT_STORE);
          const cancel=()=>{try{tx.abort();}catch{}};
          const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(controller.signal.reason||tx.error||Error("Could not rename the saved Canvas."));});
          done.catch(()=>{});controller.signal.addEventListener("abort",cancel,{once:true});
          try {
            const item=await requestResult(store.get(id));canvasAgentAssertToolExecution(scoped);
            if(!item)throw canvasDocumentsError("DOCUMENT_NOT_FOUND","The saved Canvas no longer exists.");
            store.put({...item,name:title,updatedAt:Date.now()});await done;
          }catch(error){cancel();throw error;}
          finally{controller.signal.removeEventListener("abort",cancel);}
        } else {
          if(!["server","cloud"].includes(location))throw canvasDocumentsError("INVALID_LOCATION","The Canvas save location is invalid.");
          const response=await fetch(`${location==="cloud"?"/api/cloud/canvases/":"/api/canvases/"}${encodeURIComponent(id)}`,{
            method:"PATCH",credentials:"same-origin",headers:authenticatedApiHeaders({"Content-Type":"application/json"}),body:JSON.stringify({name:title}),signal:controller.signal
          });
          canvasAgentAssertToolExecution(scoped);await snapshotApiResponse(response);
        }
        canvasAgentAssertToolExecution(scoped);
      },scoped);
      return true;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
  }
  async function canvasDocumentsRename(args,execution) {
    if(typeof args.title!=="string"||args.title.length>48||/[\u0000-\u001f\u007f]/.test(args.title)||!args.title.trim())throw canvasDocumentsError("INVALID_ARGUMENTS","Use a non-empty Canvas title of at most 48 characters, without control characters.");
    await canvasDocumentsAwait(()=>canvasDocumentsReady(),execution);canvasAgentAssertToolExecution(execution);
    const doc=canvasDocuments.records.get(args.documentId);
    if(!doc)throw canvasDocumentsError("DOCUMENT_NOT_FOUND","This Canvas is not open. List the open documents and retry.");
    const before=doc.title,locator=JSON.stringify(doc.locator||null),title=args.title.trim();
    const current=()=>{
      canvasAgentAssertToolExecution(execution);
      if(canvasDocuments.records.get(doc.id)!==doc||doc.title!==before||JSON.stringify(doc.locator||null)!==locator)throw canvasDocumentsError("CANVAS_CHANGED","The Canvas name or save location changed. Read its current state and retry.");
      if(canvasDocuments.switching||snapshotLoadInProgress||canvasDocumentsIsActive(doc)&&typeof snapshotSaveInProgress!=="undefined"&&snapshotSaveInProgress)throw canvasDocumentsError("CANVAS_BUSY","A Canvas is opening or saving. Retry after it finishes.");
    };
    current();let saved=false;
    try {
      // A browser-draft MCP capability never inherits the browser's Cloud login.
      // The user can explicitly save the renamed local draft through the UI.
      if(!(execution?.kind==="mcp"&&window.PENECHO_CONFIG?.browserDraftId))saved=await canvasDocumentsRenameSaved(doc,title,execution);
      current();
      const metadata={...canvasDocumentsMetadata(doc),title};
      const stored=doc.stored?{...doc.stored,item:{...doc.stored.item,name:title,bundleExtensions:{...doc.stored.item.bundleExtensions,[CANVAS_DOCUMENT_EXTENSION]:metadata}}}:null;
      await canvasDocumentsPersist({...doc,title,stored},false,execution,current);current();
      // No content/Agent revision, history entry, view change, or full save.
      doc.title=title;if(doc.stored)doc.stored.item={...doc.stored.item,name:title,bundleExtensions:{...doc.stored.item.bundleExtensions,[CANVAS_DOCUMENT_EXTENSION]:metadata}};
      if(canvasDocumentsIsActive(doc)){
        state.currentSnapshotName=title;state.currentSnapshotHasExplicitName=true;state.currentCanvasSuggestedName="";
        canvasDocumentsSyncExtension(doc);window.PenEchoStudioNavigator?.updateDocument?.();
      }
      canvasDocumentsRender();
      return {documentId:doc.id,title,active:canvasDocumentsIsActive(doc),applied:true,saved};
    }catch(error){if(saved){error.details={...error.details,savedNameUpdated:true};error.message+=" The saved copy name was updated; retry to reconcile the workspace name.";}throw error;}
  }
  async function canvasDocumentsOpen(args,execution) {
    await canvasDocumentsAwait(()=>canvasDocumentsReady(),execution);
    canvasAgentAssertToolExecution(execution);
    const draftScope=execution?.kind==="mcp"&&window.PENECHO_CONFIG?.browserDraftId;
    if(draftScope&&args.locator)throw canvasDocumentsError("BROWSER_DRAFT_SCOPE","This connection can open only documents in its browser draft. Open saved Cloud documents yourself through the Cloud menu.");
    let doc;
    if(args.create) {
      const id=`doc-${await canvasDocumentsAwait(()=>canvasAgentHash(args.requestId),execution)}`;
      canvasAgentAssertToolExecution(execution);
      if(canvasDocuments.records.size>=CANVAS_DOCUMENT_LIMIT&&!canvasDocuments.records.has(id))throw canvasDocumentsError("DOCUMENT_LIMIT",canvasDocumentsLimitMessage());
      doc=canvasDocuments.records.get(id)||canvasDocumentsRecord({documentId:id,title:args.title||"Untitled Canvas"},{item:{version:2,name:args.title||"Untitled Canvas",theme:state.theme,view:{scale:0.5,panX:-1000,panY:-1000},widgets:[],textBoxes:[],images:[],animations:[],bundleExtensions:{},manifestExtensions:{},preservedAssets:[]},tileEntries:[]});
      canvasAgentAssertToolExecution(execution);canvasDocuments.records.set(id,doc);
    } else {
      const open=[...canvasDocuments.records.values()].filter(d=>(!args.documentId||d.id===args.documentId)&&(!args.locator||d.locator?.location===args.locator.location&&d.locator?.id===args.locator.id));
      if(open.length===1)doc=open[0];
      else {
        // Closed canvases and skipped empty startup pages remain recoverable
        // by their exact documentId without opening the entire stored workspace.
        const db=await canvasDocumentsDb(),saved=args.documentId&&!args.locator?await canvasDocumentsBound(requestResult(db.transaction("documents","readonly").objectStore("documents").get(args.documentId))):null;
        if(saved&&saved.metadata?.documentId===args.documentId) {
          if(canvasDocuments.records.size>=CANVAS_DOCUMENT_LIMIT)throw canvasDocumentsError("DOCUMENT_LIMIT",canvasDocumentsLimitMessage());
          const meta=canvasDocumentIdentity.normalizeMetadata(saved.metadata);
          if(!meta)throw canvasDocumentsError("DOCUMENT_CONFLICT","The saved workspace identity is invalid.");
          doc=canvasDocumentsRecord(meta,saved.stored);canvasDocumentsRestoreFirstSeenAt(doc,saved);canvasDocumentsRestoreWorkspace(doc,saved.workspace);
          doc.revision=saved.revision||1;doc.savedRevision=saved.savedRevision||0;doc.locator=saved.locator||null;doc.savedAt=canvasDocumentsSavedAt(saved.savedAt)||(doc.locator?canvasDocumentsSnapshotSavedAt(saved.stored?.item):0);doc.unseen=canvasDocumentsUnseen(saved.unseen);doc.agentDraft=typeof saved.agentDraft==="string"?saved.agentDraft.slice(0,16000):"";
          doc.hasUserHistory=Boolean(saved.hasUserHistory);
          canvasAgentAssertToolExecution(execution);canvasDocuments.records.set(doc.id,doc);
        }
        if(!doc) {
        if(draftScope)throw canvasDocumentsError("BROWSER_DRAFT_SCOPE","This document is outside the connected browser draft. Create a new draft document or use an existing document ID from this workspace.");
        let locator=args.locator;
        if(!locator) {
          const found=await canvasDocumentsFindSaved(args),resolved=canvasDocumentIdentity.resolveCandidates({documentId:args.documentId,candidates:found.canvases,active:[],providers:found.providers});
          if(resolved.status!=="found")throw canvasDocumentsError(resolved.status==="ambiguous"?"DOCUMENT_AMBIGUOUS":resolved.status==="not_found"?"DOCUMENT_NOT_FOUND":"STORAGE_UNAVAILABLE",resolved.status==="ambiguous"?"Several saved copies match. Choose an exact location and retry.":resolved.status==="not_found"?"No saved Canvas matches this ID. Check its ID or create a new Canvas explicitly.":"A save location is unavailable. Reconnect or sign in, then retry.",resolved);
          locator=resolved.candidate.locator;
        }
        const stored=await canvasDocumentsBound(readSnapshot(locator.location,locator.id));
        if(!stored)throw canvasDocumentsError("DOCUMENT_NOT_FOUND","The saved Canvas was not found at this location.");
        const meta=canvasDocumentIdentity.normalizeMetadata(stored.item.bundleExtensions?.[CANVAS_DOCUMENT_EXTENSION])||{version:1,documentId:await canvasDocumentIdentity.legacyId(locator),title:stored.item.name||""};
        if(args.documentId&&meta.documentId!==args.documentId)throw canvasDocumentsError("DOCUMENT_CONFLICT","The saved location contains a different Canvas. Check its ID and retry.");
        if(canvasDocuments.records.has(meta.documentId))throw canvasDocumentsError("DOCUMENT_AMBIGUOUS","This Canvas is already open from another location. Use the open document or save an independent copy first.");
        if(canvasDocuments.records.size>=CANVAS_DOCUMENT_LIMIT)throw canvasDocumentsError("DOCUMENT_LIMIT",canvasDocumentsLimitMessage());
        // Saved name metadata is authoritative after a metadata-only rename.
        doc=canvasDocumentsRecord({...meta,title:stored.item.name||meta.title},stored);doc.locator=locator;doc.savedAt=canvasDocumentsSnapshotSavedAt(stored.item);canvasDocumentsRestoreWorkspace(doc,stored.item.bundleExtensions?.[CANVAS_WORKSPACE_EXTENSION]);canvasAgentAssertToolExecution(execution);canvasDocuments.records.set(doc.id,doc);
        }
      }
    }
    canvasAgentAssertToolExecution(execution);await canvasDocumentsPersist(doc,false,execution);
    if(args.show)await canvasDocumentsShow(doc.id,execution,{markSeen:false});
    canvasDocumentsRender();return {documentId:doc.id,title:doc.title,active:canvasDocumentsIsActive(doc),locator:doc.locator||null,created:args.create===true};
  }
  // A folder project's shared tabs: open one of its saved Canvases as a tab
  // without switching to it, reusing a copy that is already open.
  async function canvasDocumentsOpenSaved(locator,{show=false}={}) {
    await canvasDocumentsReady();
    let doc=[...canvasDocuments.records.values()].find(d=>d.locator?.location===locator.location&&d.locator?.id===locator.id);
    if(!doc) {
      if(canvasDocuments.records.size>=CANVAS_DOCUMENT_LIMIT)throw canvasDocumentsError("DOCUMENT_LIMIT",canvasDocumentsLimitMessage());
      const stored=await canvasDocumentsBound(readSnapshot(locator.location,locator.id));
      if(!stored)throw canvasDocumentsError("DOCUMENT_NOT_FOUND","The saved Canvas was not found at this location.");
      const meta=canvasDocumentIdentity.normalizeMetadata(stored.item.bundleExtensions?.[CANVAS_DOCUMENT_EXTENSION])||{version:1,documentId:await canvasDocumentIdentity.legacyId(locator),title:stored.item.name||""};
      doc=canvasDocuments.records.get(meta.documentId);
      if(!doc) {
        doc=canvasDocumentsRecord({...meta,title:stored.item.name||meta.title},stored);doc.locator=locator;doc.savedAt=canvasDocumentsSnapshotSavedAt(stored.item);doc.savedRevision=doc.revision;canvasDocumentsRestoreWorkspace(doc,stored.item.bundleExtensions?.[CANVAS_WORKSPACE_EXTENSION]);
        doc.base={revisionId:stored.item.currentRevisionId||null,stored:canvasDocumentsCopyStored(stored)};
        canvasDocuments.records.set(doc.id,doc);await canvasDocumentsPersist(doc);
      }
    }
    if(show&&!canvasDocumentsIsActive(doc))await canvasDocumentsShow(doc.id,null,{markSeen:false});
    canvasDocumentsRender();
    return doc;
  }
  // The save a tab's changes start from (its base) is kept for merging a newer
  // save. A background tab's stored copy changes in place, so its base is a copy;
  // files stay shared, since merges tell images apart by the identity of their bytes.
  function canvasDocumentsCopyStored(stored) {
    const copy = value => value instanceof Blob ? value : Array.isArray(value) ? value.map(copy)
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)])) : value;
    return stored?.item ? { item:copy(stored.item), tileEntries:[...(stored.tileEntries || [])] } : null;
  }
  // A tab in front or being switched to, with unsaved changes, or in use by an
  // agent is left as it is.
  function canvasDocumentsBackgroundClean(doc) {
    const item=doc?.stored?.item,blank=Boolean(item)&&!(doc.stored.tileEntries||[]).length&&![item.widgets,item.images,item.textBoxes].some(list=>list?.length);
    return Boolean(doc)&&!canvasDocuments.switching&&!canvasDocumentsIsActive(doc)&&(blank||doc.revision===doc.savedRevision)&&![...mcpRuntime.sessions.values()].some(session=>session.documentId===doc.id&&!session.closed);
  }
  // A newer save of a background tab, made on another page of the folder,
  // replaces this page's copy. Its Undo belonged to the older copy.
  async function canvasDocumentsRefreshSaved(id) {
    const doc=canvasDocuments.records.get(id);
    if(!doc?.locator||!canvasDocumentsBackgroundClean(doc))return false;
    const stored=await canvasDocumentsBound(readSnapshot(doc.locator.location,doc.locator.id)),revision=doc.revision;
    if(!stored||canvasDocuments.records.get(id)!==doc||revision!==doc.revision||!canvasDocumentsBackgroundClean(doc))return false;
    doc.stored=stored;doc.title=stored.item.name||doc.title;doc.savedAt=canvasDocumentsSnapshotSavedAt(stored.item);doc.savedRevision=doc.revision;doc.undo=[];doc.redo=[];
    doc.base={revisionId:stored.item.currentRevisionId||null,stored:canvasDocumentsCopyStored(stored)};
    canvasDocumentsRestoreWorkspace(doc,stored.item.bundleExtensions?.[CANVAS_WORKSPACE_EXTENSION]);
    await canvasDocumentsPersist(doc);canvasDocumentsRender();
    return true;
  }
  // Drops this page's copy of a tab that another page of the folder closed, or
  // of a blank first page once the project's tabs are here.
  async function canvasDocumentsForget(id) {
    const doc=canvasDocuments.records.get(id);
    if(!canvasDocumentsBackgroundClean(doc))return false;
    const db=await canvasDocumentsDb();
    await canvasDocumentsBound(new Promise((resolve,reject)=>{const tx=db.transaction("documents","readwrite");tx.objectStore("documents").delete(id);tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);}));
    canvasDocuments.records.delete(id);canvasDocumentsRender();
    return true;
  }
  async function canvasDocumentsOnce(store,key,args,work) {
    if(!key)return work();
    const signature=JSON.stringify(args),previous=store.get(key);
    if(previous){if(previous.signature!==signature)throw canvasDocumentsError("REQUEST_ID_CONFLICT","This request ID was used for different content. Use a new request ID.");return previous.pending||previous.result;}
    if([...store.values()].filter(item=>item.pending).length>=32)throw canvasDocumentsError("CANVAS_BUSY","Canvas operations are still finishing.");
    const entry={signature,pending:Promise.resolve().then(work)};store.set(key,entry);
    try {
      const result=await entry.pending;entry.result=result;delete entry.pending;
      if(store.size>256)for(const [id,item] of store){if(!item.pending&&id!==key){store.delete(id);break;}}
      return result;
    }catch(error){if(store.get(key)===entry)store.delete(key);throw error;}
  }
  function canvasDocumentsApplySessionTitle(doc,value) {
    const title=String(value||"").replace(/\s+/g," ").trim().slice(0,48).trim();
    const active=canvasDocumentsIsActive(doc),unnamed=!doc.title||/^(untitled canvas|未命名画布)$/i.test(doc.title.trim());
    if(!title||!unnamed||doc.locator||doc.locators?.length||active&&(state.currentSnapshotId||state.currentSnapshotHasExplicitName||state.currentCanvasSuggestedName))return false;
    if(active&&!applyCurrentCanvasGeneratedName(title))return false;
    doc.title=title;
    if(doc.stored?.item)doc.stored.item.name=title;
    return true;
  }
  function canvasDocumentsSession(doc,args,{internalAgent=false}={}) {
    const existing=(internalAgent?doc.internalSessions||[]:doc.sessions||[]).find(s=>args.sessionKey&&s.sessionKey===args.sessionKey&&(s.client||"")===(args.client||""));
    const session={sessionId:args.sessionId,documentId:doc.id,slotIndex:args.slotIndex||0,title:args.title,client:args.client||"",sessionKey:args.sessionKey||"",status:"working",summary:"",steps:[],events:[],artifacts:new Map(),feedbackStart:doc.feedbackSequence,createdAt:Date.now(),...existing};
    session.sessionId=args.sessionId;session.artifacts=new Map(existing?.artifacts||[]);session.closed=false;
    if(args.sessionKey&&!internalAgent) {
      if(doc.bindings.some(b=>b.key===args.sessionKey&&b.client!==(args.client||"")))throw canvasDocumentsError("BINDING_CONFLICT","This conversation key belongs to a different client. Use that client or a new key.");
      if(doc.bindings.length>=64&&!doc.bindings.some(b=>b.key===args.sessionKey))throw canvasDocumentsError("BINDING_LIMIT","This Canvas has 64 conversation bindings. Use another Canvas.");
      const conflict=[...canvasDocuments.records.values()].find(d=>d.id!==doc.id&&d.bindings.some(b=>b.key===args.sessionKey&&b.client===(args.client||"")));
      if(conflict)throw canvasDocumentsError("BINDING_CONFLICT","This conversation is bound to another Canvas. Reopen its documentId or use a new conversation key.",{documentId:conflict.id});
      if(!doc.bindings.some(b=>b.key===args.sessionKey&&b.client===(args.client||"")))doc.bindings.push({key:args.sessionKey,client:args.client||"",documentId:doc.id});
    }
    session.internalAgent=internalAgent;
    return session;
  }
