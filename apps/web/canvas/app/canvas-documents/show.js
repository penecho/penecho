// Putting one away and showing another.
  async function canvasDocumentsPark(execution=null) {
    window.projectLinesViewChanged?.(true);
    if (canvasDocumentsDraft?.writing) await canvasDocumentsAwait(() => canvasDocumentsDraft.writing, execution);
    const doc=canvasDocumentsCurrent();
    await canvasDocumentsAwait(()=>finalizeCanvasForSnapshot(),execution);
    if(execution)canvasAgentAssertToolExecution(execution);
    const revision=state.userRevision,epoch=canvasDocuments.epoch;
    canvasDocumentsSyncExtension(doc);
    const item=canvasDocumentsActiveSnapshot(),tileEntries=await canvasDocumentsTileEntries(execution);
    if(epoch!==canvasDocuments.epoch||revision!==state.userRevision)throw canvasDocumentsError("CANVAS_CHANGED",canvasDocumentsCopy("The Canvas changed while preparing the switch. Your edits are kept; retry when ready.","切换准备期间画布发生了变化。修改已保留，请重试。"));
    if(execution)canvasAgentAssertToolExecution(execution);
    doc.stored={item,tileEntries};doc.revision=revision;doc.savedRevision=state.snapshotSavedRevision;doc.undo=state.history;doc.redo=state.future;
    doc.feedback=mcpRuntime.feedback;doc.feedbackSequence=mcpRuntime.feedbackSequence;
    doc.hasUserHistory=Boolean(doc.hasUserHistory||doc.undo?.length||doc.redo?.length||canvasAgent.currentConversation?.items?.length||(typeof canvasAgentHistoryForCanvas==="function"&&canvasAgentHistoryForCanvas().length));
    if(canvasDocumentsIsEmptyPlaceholder(doc))return doc;
    await canvasDocumentsPersist(doc,false,execution);return doc;
  }
  async function canvasDocumentsShow(id,execution=null,options={}) {
    if(execution)canvasAgentAssertToolExecution(execution);
    const doc=canvasDocuments.records.get(id);
    if(!doc)throw canvasDocumentsError("DOCUMENT_NOT_FOUND","This Canvas is not open. Resolve its saved location and retry.");
    const replacing=options.replace||null;
    if(canvasDocumentsIsActive(doc)&&!replacing) { if(options.markSeen!==false&&doc.unseen){doc.unseen=0;canvasDocumentsRender();await canvasDocumentsPersist(doc,false,execution);} return {documentId:id,active:true}; }
    if(replacing&&!canvasDocumentsIsActive(doc))throw canvasDocumentsError("CANVAS_CHANGED","Only the Canvas in front can take a merged save.");
    if(canvasDocuments.switching||snapshotLoadInProgress||typeof snapshotSaveInProgress!=="undefined"&&snapshotSaveInProgress)throw canvasDocumentsError("CANVAS_BUSY",canvasDocumentsCopy("A Canvas is opening or saving. Retry after it finishes.","画布正在打开或保存，完成后请重试。"));
    if(state.drawing||state.widgetGesture||state.imageGesture||state.selectionGesture)throw canvasDocumentsError("CANVAS_BUSY",canvasDocumentsCopy("Finish the current gesture, then retry switching Canvas.","请完成当前操作，再重试切换画布。"));
    if(typeof canvasAgent!=="undefined"&&(canvasAgent.running||canvasAgent.requestPending))throw canvasDocumentsError("CANVAS_BUSY",canvasDocumentsCopy("PenEcho Agent is working on this Canvas. Wait or use Stop, then retry switching.","PenEcho Agent 正在处理当前画布。请等待完成或点击停止，再重试切换。"));
    if(execution?.kind==="mcp"&&state.textEditors?.size)throw canvasDocumentsError("CANVAS_BUSY","Finish editing the text before showing another Canvas. Background MCP tools remain available.");
    const switchToken={};canvasDocuments.switchToken=switchToken;
    canvasDocuments.switching=true;canvasDocumentsRender();
    let decoded=null;
    try {
      const previous=replacing?canvasDocumentsReplacing(doc,replacing,options.clean===true):await canvasDocumentsAwait(()=>canvasDocumentsPark(execution),execution);
      if(execution)canvasAgentAssertToolExecution(execution);
      const revision=state.userRevision,targetRevision=doc.revision,epoch=canvasDocuments.epoch,stored=doc.stored||{item:{widgets:[],images:[],textBoxes:[],animations:[],theme:state.theme},tileEntries:[]};
      const current=()=>epoch===canvasDocuments.epoch&&revision===state.userRevision&&targetRevision===doc.revision&&!execution?.controller?.signal.aborted;
      if(execution?.kind==="mcp") {
        if((stored.item.widgets||[]).some(item=>item.pluginId==="flowchart"&&item.widgetType==="diagram_source"))await canvasDocumentsAwait(()=>ensurePluginRuntime("flowchart"),execution);
      } else await enableSnapshotWidgetPlugins(stored.item.widgets||[]);
      const results=await canvasDocumentsAwait(()=>Promise.allSettled([decodeSnapshotTilesInBatches(stored.tileEntries||[],current,null,execution),decodeSnapshotImagesInBatches(stored.item.images||[],current,null,execution)]),execution,results=>{if(results[0].status==="fulfilled"&&results[0].value)releaseSnapshotTileCanvases(results[0].value);});
      if(results[0].status==="fulfilled")decoded=results[0].value;
      for(const result of results)if(result.status==="rejected")throw result.reason;
      // History uses decoded images. Hydrate only unique missing assets before swapping.
      const historyImages=new Map();
      if(execution?.kind==="mcp") {
        for(const entry of [...doc.undo,...doc.redo])for(const key of ["imagesBefore","imagesAfter"])for(const image of entry[key]||[])if(!image.image&&image.blob){if(!historyImages.has(image.blob))historyImages.set(image.blob,image);}
        for(const [blob,image] of historyImages)historyImages.set(blob,await canvasDocumentsAwait(()=>decodeStoredImage(image,execution),execution));
      } else {
        for(const entry of [...doc.undo,...doc.redo])for(const key of ["imagesBefore","imagesAfter"])for(const image of entry[key]||[])if(!image.image&&image.blob){if(!historyImages.has(image.blob))historyImages.set(image.blob,decodeStoredImage(image));}
        for(const [blob,pending] of historyImages)historyImages.set(blob,await pending);
      }
      const preparedText=execution?.kind==="mcp"?await canvasDocumentsAwait(()=>mcpPrepareTextBoxes(stored.item.textBoxes||[],execution),execution,items=>{for(const item of items)if(!(stored.item.textBoxes||[]).some(original=>original.image===item.image))releaseTextRaster(item.image);}):null;
      if(execution)canvasAgentAssertToolExecution(execution);
      for(const entry of [...doc.undo,...doc.redo])for(const key of ["imagesBefore","imagesAfter"])if(entry[key])entry[key]=entry[key].map(image=>image.image?image:historyImages.get(image.blob)||image);
      if(!current())throw canvasDocumentsError("CANVAS_CHANGED","The Canvas changed before switching. Your edits are kept; retry.");
      const images=results[1].value,item=stored.item;
      if(state.selection)cancelSelection(true);clearTextEditors();invalidateRecognition();cancelPendingForRevision();
      for(const c of tiles.values())c.width=c.height=1;
      tiles.clear();canvasResetTileCache();clearSharpOverlays();state.inkBounds.clear();
      for(const [k,c] of decoded)tiles.set(k,c);decoded.clear();
      mcpPauseView();canvasDocuments.activeId=id;canvasDocuments.epoch++;
      canvasResetTileCache();
      for(const entry of stored.tileEntries||[])if(entry?.k&&entry.blob instanceof Blob&&tiles.has(entry.k))tileBlobCache.set(entry.k,entry.blob);
      state.userRevision=doc.revision;state.history=doc.undo||[];state.future=doc.redo||[];state.historyBefore.clear();
      state.animationHistoryBefore=state.widgetHistoryBefore=state.imageHistoryBefore=state.textBoxHistoryBefore=null;
      state.currentSnapshotPreservedAssets=snapshotPreservedAssets(item.preservedAssets);
      restoreAnimations(item.animations||[]);restoreWidgets((item.widgets||[]).map(canvasDocumentsWidgetRecord).filter(Boolean));restoreImages(images||[]);
      if(preparedText) {
        canvasTextQualityGeneration++;clearHandToolbarTargets("text-box");
        state.textBoxes=preparedText;state.nextTextBoxId=execution.nextTextBoxId;state.selectedTextBoxId=null;
        positionTextEditors();requestRender();void refreshVisibleTextBoxQuality();
        for(const widget of item.widgets||[])if(typeof widget.pluginId==="string")state.plugins[widget.pluginId]=true;
        persistPluginSettings();syncWidgetRuntime();updatePluginControl();
        execution.documentEpoch=canvasDocuments.epoch;execution.activeDocumentId=id;execution.documentId=id;
      } else await restoreTextBoxes(item.textBoxes||[],1);
      if(item.theme)applyTheme(item.theme);
      state.currentSnapshotId=doc.locator?.id||null;state.currentSnapshotLocation=doc.locator?.location||null;state.currentSnapshotName=doc.title;state.currentSnapshotHasExplicitName=Boolean(doc.locator||doc.title&&!/^(untitled canvas|未命名画布)$/i.test(doc.title.trim()));state.currentCanvasSuggestedName="";
      state.currentSnapshotProjectId=item.projectId||null;state.currentSnapshotRevisionId=item.currentRevisionId||null;state.snapshotSavedRevision=doc.savedRevision;
      state.currentSnapshotBundleExtensions=snapshotExtensionObject(item.bundleExtensions);state.currentSnapshotManifestExtensions=snapshotExtensionObject(item.manifestExtensions);
      mcpRuntime.feedback=doc.feedback;mcpRuntime.feedbackSequence=doc.feedbackSequence;
      restoreSnapshotCanvasObjectOrder(item.bundleExtensions);
      canvasDocumentsSyncExtension(doc);canvasDocumentsApplyView(item.view);
      // A merged save changes only what the Canvas holds, not the tool or Agent in use.
      if(!replacing){resetCanvasDefaultMode();canvasAgentCanvasDidChange(doc.locator||{id:doc.id,location:"workspace"});}
      if(!replacing&&doc.locator&&!doc.base&&doc.revision===doc.savedRevision)doc.base={revisionId:item.currentRevisionId||null,stored};
      if(options.markSeen!==false)doc.unseen=0;canvasDocuments.error=null;canvasDocuments.retry=null;render();canvasAgentSyncAutomaticAIStatus();mcpRenderCanvasStatus();
      canvasDocumentsRetireEmptyPlaceholder(previous);
      window.PenEchoStudioNavigator?.updateDocument?.();window.dispatchEvent(new Event("penecho:live-share-context-changed"));await canvasDocumentsPersist(doc,false,execution);return {documentId:id,active:true};
    } finally {if(decoded?.size)releaseSnapshotTileCanvases(decoded);if(canvasDocuments.switchToken===switchToken){canvasDocuments.switching=false;canvasDocuments.switchToken=null;canvasDocumentsRender();}}
  }
  // The shown tab takes merged content in place. It keeps its Undo; entries
  // made before then undo only what still holds their change.
  function canvasDocumentsReplacing(doc,stored,clean) {
    doc.undo=state.history;doc.redo=state.future;
    doc.feedback=mcpRuntime.feedback;doc.feedbackSequence=mcpRuntime.feedbackSequence;
    for(const entry of [...doc.undo,...doc.redo])if(entry&&typeof entry==="object"&&!Array.isArray(entry))entry.rebased=true;
    doc.stored=stored;doc.title=stored.item.name||doc.title;doc.revision=state.userRevision+1;if(clean)doc.savedRevision=doc.revision;
    return null;
  }
  function canvasDocumentsApplyView(view) {
    if(view===null){state.viewInitialized=false;fit();}
    else if(view&&[view.scale,view.panX,view.panY].every(Number.isFinite)&&view.scale>0){state.scale=Math.max(.03,Math.min(2,view.scale));state.panX=Number(view.panX)||0;state.panY=Number(view.panY)||0;updateCoordinates();}
    else if(view?.region&&[view.region.x,view.region.y,view.region.w,view.region.h].every(Number.isFinite)&&view.region.w>0&&view.region.h>0)canvasAgentFrameRegion(view.region,0);
    else if(view){state.scale=Math.max(.03,Math.min(2,Number(view.scale)||1));state.panX=Number(view.panX)||0;state.panY=Number(view.panY)||0;updateCoordinates();}
    setCanvasNavigationLocked(view?.navigationLocked===true);
    if(typeof syncCompanionDiagramViewport==="function"&&syncCompanionDiagramViewport())updateCoordinates();
  }
  async function canvasDocumentsAdopt(item,location,isCurrent=()=>true) {
    const previous=canvasDocuments.records.get(canvasDocuments.activeId);
    const locator={location,id:item.id},meta=canvasDocumentIdentity.normalizeMetadata(item.bundleExtensions?.[CANVAS_DOCUMENT_EXTENSION])||{version:1,documentId:await canvasDocumentIdentity.legacyId(locator),title:item.name||""};
    if(!isCurrent())return false;
    const doc=canvasDocuments.records.get(meta.documentId)||canvasDocumentsRecord(meta,{item});
    doc.title=item.name||doc.title;doc.locator=locator;doc.savedAt=canvasDocumentsSnapshotSavedAt(item);doc.locators=[...doc.locators.filter(l=>canvasDocumentIdentity.locatorKey(l)!==canvasDocumentIdentity.locatorKey(locator)),locator].slice(-16);
    canvasDocumentsRestoreWorkspace(doc,item.bundleExtensions?.[CANVAS_WORKSPACE_EXTENSION]);
    canvasDocuments.records.set(doc.id,doc);canvasDocuments.activeId=doc.id;canvasDocuments.epoch++;
    canvasDocumentsRetireEmptyPlaceholder(previous);
    mcpRuntime.feedback=doc.feedback;mcpRuntime.feedbackSequence=doc.feedbackSequence;doc.revision=state.userRevision;doc.savedRevision=state.snapshotSavedRevision;
    canvasDocumentsSyncExtension(doc);canvasDocumentsRender();
    return true;
  }
  function canvasDocumentsSaveMetadata({copy=false}={}) {
    const doc=canvasDocumentsCurrent(),metadata=canvasDocumentsMetadata(doc);
    if(copy){metadata.documentId=canvasDocumentsId();metadata.bindings=[];metadata.locators=[];metadata.processor={kind:"penecho"};}
    return {...snapshotCanvasObjectExtensions(),[CANVAS_DOCUMENT_EXTENSION]:metadata,[CANVAS_WORKSPACE_EXTENSION]:copy?{version:1}:canvasDocumentsWorkspaceData(doc)};
  }
  async function canvasDocumentsDidSave(item,location,storedId,tileEntries=[],recoveryCommitVersion=null) {
    // A recovery write started before Save must finish before its saved identity
    // is persisted, otherwise it can put the old draft back after the save.
    if(canvasDocumentsDraft?.writing)await canvasDocumentsDraft.writing;
    const previous=canvasDocumentsCurrent(),nextId=item.bundleExtensions?.[CANVAS_DOCUMENT_EXTENSION]?.documentId;
    if(nextId&&nextId!==previous.id){
      previous.stored={item:{...item,id:previous.locator?.id||null,name:previous.title,bundleExtensions:{...item.bundleExtensions,[CANVAS_DOCUMENT_EXTENSION]:canvasDocumentsMetadata(previous),[CANVAS_WORKSPACE_EXTENSION]:canvasDocumentsWorkspaceData(previous)}},tileEntries};
      previous.undo=state.history;previous.redo=state.future;
      // An independent copy starts with its own Undo stack and external bindings.
      state.history=[];state.future=[];
    }
    await canvasDocumentsAdopt({...item,id:storedId,updatedAt:canvasDocumentsSavedAt(item.updatedAt)||Date.now()},location);
    // The stored copy names its Cloud revision, so a reopened page saves on top of it.
    const doc=canvasDocumentsCurrent();doc.savedRevision=state.snapshotSavedRevision;doc.stored={item:{...item,id:storedId,currentRevisionId:state.currentSnapshotRevisionId||null},tileEntries};canvasDocumentsSyncExtension(doc);
    doc.base={revisionId:state.currentSnapshotRevisionId||null,stored:doc.stored};
    const epoch=canvasDocuments.epoch,settled=Number.isSafeInteger(recoveryCommitVersion)&&recoveryCommitVersion===canvasDocumentsDraft.commitVersion&&state.userRevision===state.snapshotSavedRevision;
    // Save can leave userRevision unchanged, including an empty Canvas's first
    // name. Persist now rather than relying on the content-only recovery timer.
    canvasDocumentsScheduleDraft();
    const key=canvasDocumentsDraftKey();
    await canvasDocumentsPersist(doc);
    // A completed Save is already a settled recovery copy. Only acknowledge
    // it when no user edit or AI commit arrived while the content was saved.
    if(settled&&epoch===canvasDocuments.epoch&&canvasDocumentsIsActive(doc)&&key===canvasDocumentsDraftKey())canvasDocumentsDraft.savedKey=key;
  }
  async function canvasDocumentsDidRename(id,location,name) {
    if(canvasDocumentsDraft?.writing)await canvasDocumentsDraft.writing;
    for(const doc of canvasDocuments.records.values()) {
      if(doc.locator?.id!==id||doc.locator.location!==location)continue;
      const active=canvasDocumentsIsActive(doc),epoch=canvasDocuments.epoch,
        clean=active&&canvasDocumentsDraft.savedKey===canvasDocumentsDraftKey();
      doc.title=name;
      if(active){canvasDocumentsSyncExtension(doc);canvasDocumentsScheduleDraft();}
      if(doc.stored)doc.stored={...doc.stored,item:{...doc.stored.item,name,bundleExtensions:{...doc.stored.item.bundleExtensions,[CANVAS_DOCUMENT_EXTENSION]:canvasDocumentsMetadata(doc)}}};
      const key=canvasDocumentsDraftKey();
      // Reuse the settled recovery content and tile Blobs. Renaming must not
      // capture Widget previews, encode ink, or accept unfinished edits.
      await canvasDocumentsPersist(doc);
      if(clean&&epoch===canvasDocuments.epoch&&canvasDocumentsIsActive(doc)&&key===canvasDocumentsDraftKey())canvasDocumentsDraft.savedKey=key;
    }
    canvasDocumentsRender();
  }
  function canvasDocumentsObjects(doc) {
    if(canvasDocumentsIsActive(doc))return [...state.widgets.map(item=>({kind:"widget",item})),...state.textBoxes.map(item=>({kind:"text",item})),...state.images.map(item=>({kind:"image",item}))];
    const item=doc.stored?.item||{};return [...(item.widgets||[]).map(item=>({kind:"widget",item})),...(item.textBoxes||[]).map(item=>({kind:"text",item})),...(item.images||[]).map(item=>({kind:"image",item}))];
  }
  function canvasDocumentsBounds(object) { const {x,y,w,h}=object.item;return {x,y,w,h}; }
  function canvasDocumentsObject(doc,id) {return canvasDocumentsObjects(doc).find(o=>o.item.id===id);}
  function canvasDocumentsSourceEditable(object, execution = null) {
    const target = execution?.assistContext?.owner?.inputTarget;
    if (target?.variant && target.widget === object.item) return false;
    if (object.kind !== "widget" || object.item.widgetType === "html_widget" && (!object.item.pluginId || object.item.pluginId === "general")) return true;
    return Boolean(object.item.pluginId === "flowchart" && ["html_widget", "diagram_source"].includes(object.item.widgetType)
      && target?.refinement && target.widget === object.item && assistAgentToolContextCurrent(execution.assistContext));
  }
  function canvasDocumentsFilePaths(doc, execution = null) {
    const entries=[{path:"assets/index.json",writable:false},{path:"canvas.json",writable:false},{path:"context.md",writable:true},{path:"layout.json",writable:false},{path:"view.json",writable:false},{path:"objects/index.json",writable:false},{path:"runtime/viewport.json",writable:false},{path:"runtime/selection.json",writable:false},{path:"runtime/changes.json",writable:false},{path:"runtime/messages.json",writable:false},{path:"ink/index.json",writable:false}];
    for(const object of canvasDocumentsObjects(doc)) {
      const root=`objects/${encodeURIComponent(object.item.id)}`,common={objectId:object.item.id,kind:object.kind,bounds:canvasDocumentsBounds(object)};
      entries.push({...common,path:`${root}/geometry.json`,writable:!(execution?.assistContext?.owner?.inputTarget?.variant && execution.assistContext.owner.inputTarget.widget === object.item)});
      const names=object.kind==="widget"?["widget.json",...(object.item.widgetType==="diagram_source"?["widget.source"]:["widget.html",...(object.item.copyText&&object.item.copyText!==object.item.html?["widget.source"]:[])])]:object.kind==="text"?["content.txt"]:["image.json"];
      for(const name of names)entries.push({...common,path:`${root}/${name}`,writable:object.kind!=="image"&&canvasDocumentsSourceEditable(object,execution)&&!(["penecho-scene+json","penecho-note-card+json"].includes(object.item.sourceFormat)&&name==="widget.html")});
      if (object.kind === "widget" && (object.item.widgetType === "diagram_source" || object.item.sourceFormat === "penecho-note-card+json")) entries.push({...common,path:`${root}/widget.animation.json`,writable:canvasDocumentsSourceEditable(object,execution)});
    }
    return entries;
  }
  function canvasDocumentsPath(value) {return canvasDocumentIdentity.parsePath(value).join("/");}
