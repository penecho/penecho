// Several Canvases at once: tiles and pictures.
  // One visible Canvas; inactive documents contain data, never hidden iframe trees.
  // Ordinary saves carry this extension in bundle V2. This is not version history.
  var canvasDocuments = { records:new Map(), activeId:null, ready:null, db:null, switching:false, epoch:0, firstSeenClock:0, error:null, retry:null, receipts:new Map(), write:Promise.resolve() };
  const dirtyTiles = new Set();
  const tileBlobCache = new Map();
  let tileBlobCacheEpoch = -1;
  let tileDirtySeq = 0;
  const tileDirtyVersions = new Map();
  function canvasMarkTileDirty(k) {
    if (typeof k !== "string" || !k) return;
    dirtyTiles.add(k);
    tileBlobCache.delete(k);
    tileDirtyVersions.set(k, ++tileDirtySeq);
  }
  function canvasResetTileCache() {
    dirtyTiles.clear();
    tileBlobCache.clear();
    tileDirtyVersions.clear();
    tileBlobCacheEpoch = canvasDocuments ? canvasDocuments.epoch : -1;
  }
  async function canvasDocumentsTileEntries(execution = null) {
    const epoch = canvasDocuments.epoch;
    if (tileBlobCacheEpoch !== epoch) {
      dirtyTiles.clear();
      tileBlobCache.clear();
      tileDirtyVersions.clear();
      tileBlobCacheEpoch = epoch;
    }
    for (const k of [...tileBlobCache.keys()]) {
      if (!tiles.has(k)) {
        tileBlobCache.delete(k);
        dirtyTiles.delete(k);
        tileDirtyVersions.delete(k);
      }
    }
    const source = [...tiles];
    const encodeOne = async ([k, c]) => {
      const needsEncode = dirtyTiles.has(k) || !tileBlobCache.has(k);
      if (!needsEncode) return { k, blob:tileBlobCache.get(k) };
      const startVer = tileDirtyVersions.get(k) || 0;
      const blob = execution?.kind === "mcp"
        ? await canvasBlob(c, "image/png", undefined, execution)
        : await canvasBlob(c);
      if (epoch === canvasDocuments.epoch && tiles.get(k) === c && (tileDirtyVersions.get(k) || 0) === startVer) {
        tileBlobCache.set(k, blob);
        dirtyTiles.delete(k);
      }
      return { k, blob };
    };
    if (execution?.kind === "mcp") {
      const entries = [];
      for (let start = 0; start < source.length; start += 4) {
        canvasAgentAssertToolExecution(execution);
        entries.push(...await canvasDocumentsAwait(() => Promise.all(source.slice(start, start + 4).map(encodeOne)), execution));
      }
      return entries;
    }
    return Promise.all(source.map(encodeOne));
  }
  const CANVAS_DOCUMENT_EXTENSION = "penechoDocument", CANVAS_WORKSPACE_EXTENSION = "penechoWorkspace", CANVAS_DOCUMENT_LIMIT = 64;
  const CANVAS_IMAGE_ASSET_TYPE="image-attachment", CANVAS_IMAGE_ASSET_LIMIT=64, CANVAS_IMAGE_ASSET_BYTES=16000000;
  function canvasImageAssets(doc=canvasDocumentsCurrent()) {
    return (canvasDocumentsIsActive(doc)?state.currentSnapshotPreservedAssets:doc.stored?.item?.preservedAssets)||[];
  }
  function canvasImageAssetMetadata(asset) {
    return {assetId:asset.metadata.resourceId,source:`penecho-asset:${asset.metadata.resourceId}`,name:asset.metadata.name,mediaType:asset.contentType,bytes:asset.metadata.bytes,width:asset.metadata.width,height:asset.metadata.height};
  }
  function canvasImageAsset(doc,source) {
    const id=/^penecho-asset:([a-f0-9]{64})$/.exec(source)?.[1];
    const asset=id&&canvasImageAssets(doc).find(a=>a.kind==="resource"&&a.metadata?.resourceType===CANVAS_IMAGE_ASSET_TYPE&&a.metadata.resourceId===id);
    if(!asset)throw canvasDocumentsError("RESOURCE_NOT_FOUND","Image attachment is not in this Canvas. Upload it to this session first.");
    return asset;
  }
  function canvasImageAssetsForHtml(html,doc=canvasDocumentsCurrent()) {
    const sources=[...new Set(String(html||"").match(/penecho-asset:[a-f0-9]{64}/g)||[])],result={};
    let total=0;
    for(const source of sources){const asset=canvasImageAsset(doc,source),data=`data:${asset.contentType};base64,${asset.dataBase64}`;
      if(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data)||data.length>800000||(total+=data.length)>CANVAS_IMAGE_ASSET_BYTES)throw canvasDocumentsError("INVALID_IMAGE","The Widget image attachments exceed the supported limits.");
      result[source]=data;
    }
    let expanded=String(html||"").length;
    for(const source of String(html||"").match(/penecho-asset:[a-f0-9]{64}/g)||[])if((expanded+=result[source].length-source.length)>CANVAS_IMAGE_ASSET_BYTES)throw canvasDocumentsError("ASSET_LIMIT","Widget image expansion exceeds the supported limit.");
    return result;
  }
  async function canvasImageSource(doc,source) {
    let blob;
    if(typeof source!=="string")throw canvasDocumentsError("INVALID_IMAGE","An image source is required.");
    if(source.startsWith("penecho-asset:")){const asset=canvasImageAsset(doc,source);blob=dataUrlBlob(`data:${asset.contentType};base64,${asset.dataBase64}`);}
    else if(source.startsWith("penecho-ref:")){const match=/^penecho-ref:objects\/([^/]+)\/image$/.exec(source),object=match&&canvasDocumentsObject(doc,decodeURIComponent(match[1]));if(object?.kind!=="image")throw canvasDocumentsError("RESOURCE_NOT_FOUND","Use an image reference from this Canvas.");blob=object.item.blob;}
    else {if(source.length>800000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(source))throw canvasDocumentsError("INVALID_IMAGE","Use a bounded PNG, JPEG or WebP Data URL.");blob=dataUrlBlob(source);}
    if(!blob||!["image/png","image/jpeg","image/webp"].includes(blob.type)||blob.size>MAX_IMAGE_SOURCE_BYTES)throw canvasDocumentsError("INVALID_IMAGE","Image attachment exceeds the 800000-byte Data URL limit. Resize it before upload.");
    const signature=new Uint8Array(await blob.slice(0,12).arrayBuffer()),matches=blob.type==="image/png"?[137,80,78,71,13,10,26,10].every((value,index)=>signature[index]===value):blob.type==="image/jpeg"?signature[0]===255&&signature[1]===216&&signature[2]===255:[82,73,70,70].every((value,index)=>signature[index]===value)&&[87,69,66,80].every((value,index)=>signature[index+8]===value);
    if(!matches)throw canvasDocumentsError("INVALID_IMAGE","Image bytes do not match their PNG, JPEG or WebP media type.");
    const image=await createImageBitmap(blob);
    if(image.width<1||image.height<1||image.width>MAX_IMAGE_DIMENSION||image.height>MAX_IMAGE_DIMENSION||image.width*image.height>MAX_IMAGE_PIXELS){image.close();throw canvasDocumentsError("INVALID_IMAGE","Image dimensions exceed Canvas limits.");}
    return {blob,image,naturalW:image.width,naturalH:image.height};
  }
  async function canvasDocumentsUploadImage(doc,args,execution) {
    const assertUploadTarget=()=>{if(args.requireActiveDocument&&(!canvasDocumentsIsActive(doc)||canvasDocuments.switching||snapshotLoadInProgress))throw canvasDocumentsError("CANVAS_NOT_VISIBLE","The target Canvas is no longer the current open document. Reopen it and retry the same upload.");};
    assertUploadTarget();
    canvasAgentAssertToolExecution(execution);
    const decoded=await canvasImageSource(doc,args.source);
    try {
      const id=await canvasDocumentIdentity.sha256Hex(await decoded.blob.arrayBuffer());
      canvasAgentAssertToolExecution(execution);
      assertUploadTarget();
      const assets=canvasImageAssets(doc),existing=assets.find(a=>a.metadata?.resourceType===CANVAS_IMAGE_ASSET_TYPE&&a.metadata.resourceId===id);
      if(existing)return {...canvasImageAssetMetadata(existing),revision:canvasDocumentsIsActive(doc)?state.userRevision:doc.revision};
      const data=await canvasAgentReadDataUrl(decoded.blob,execution),entries=assets.filter(a=>a.metadata?.resourceType===CANVAS_IMAGE_ASSET_TYPE);
      canvasAgentAssertToolExecution(execution);
      if(data.length>800000||entries.length>=CANVAS_IMAGE_ASSET_LIMIT||entries.reduce((sum,a)=>sum+(a.dataBase64?.length||0),0)+data.length>CANVAS_IMAGE_ASSET_BYTES)throw canvasDocumentsError("ASSET_LIMIT","This Canvas has reached its image attachment limit.");
      const asset={kind:"resource",contentType:decoded.blob.type,dataBase64:data.slice(data.indexOf(",")+1),metadata:{resourceType:CANVAS_IMAGE_ASSET_TYPE,resourceId:id,name:String(args.name||"image").slice(0,255),bytes:decoded.blob.size,width:decoded.naturalW,height:decoded.naturalH}};
      assertUploadTarget();
      canvasAgentAssertToolExecution(execution);
      // Immutable attachments remain available to objects restored by Undo.
      if(canvasDocumentsIsActive(doc))state.currentSnapshotPreservedAssets=[...assets,asset];else doc.stored.item.preservedAssets=[...assets,asset];
      // Immutable resources do not consume the user's pending edit history.
      if(canvasDocumentsIsActive(doc))state.userRevision++;
      canvasDocumentsChanged(doc,"image_attachment",id);
      return {...canvasImageAssetMetadata(asset),revision:doc.revision};
    }finally{decoded.image.close();}
  }
  async function canvasDocumentsPlaceImage(doc,args,execution) {
    if(canvasDocumentsIsActive(doc))canvasAgentMutationIdle(execution);
    canvasDocumentsCapacity(doc,"image");
    const decoded=await canvasImageSource(doc,args.source);let retained=false;
    try {
      canvasAgentAssertToolExecution(execution);
      const ratio=decoded.naturalW/decoded.naturalH,defaultScale=Math.max(80/decoded.naturalW,80/decoded.naturalH,Math.min(1,800/Math.max(decoded.naturalW,decoded.naturalH))),
        sourceW=args.width??(args.height?args.height*ratio:decoded.naturalW*defaultScale),sourceH=args.height??sourceW/ratio,scale=args.region?1:mcpPresentationViewport(doc).scale,w=sourceW/scale,h=sourceH/scale;
      if(![sourceW,sourceH].every(value=>Number.isFinite(value)&&value>=80)||![w,h].every(value=>Number.isFinite(value)&&value>0&&value<=SIZE))throw canvasDocumentsError("INVALID_GEOMETRY","Both image dimensions must be at least 80 Canvas units and within the Canvas. Supply compatible width/height.");
      const session=mcpRuntime.sessions.get(args.sessionId),placement=args.region||canvasDocumentsPlace(doc,w,h,session,null,true,execution).placement,
        record=imageRecord({id:canvasDocumentsObjectId(doc,"image"),x:placement.x,y:placement.y,w,h,...decoded,sourceName:args.source.startsWith("data:")?"image":args.source});
      if(!record)throw canvasDocumentsError("INVALID_IMAGE","Image content or geometry was rejected.");
      if(canvasDocumentsIsActive(doc))canvasAgentMutationIdle(execution);
      canvasDocumentsCapacity(doc,"image");
      canvasDocumentsValidateGeometry(doc,record);const restoreMutation=canvasDocumentsBeginEdit(doc,execution);try {
      if(canvasDocumentsIsActive(doc)){state.images.push(record);retained=true;}else {const {image,...stored}=record;doc.stored.item.images.push(stored);}
      canvasDocumentsEndEdit(doc,"image",record.id);
      }finally{restoreMutation();}
      if(!args.region&&session&&canvasDocumentsIsActive(doc))mcpQueueView(session,record);
      return {applied:true,objectId:record.id,source:args.source.startsWith("data:")?`penecho-ref:objects/${encodeURIComponent(record.id)}/image`:args.source,revision:doc.revision,box:{x:record.x,y:record.y,w,h},sourcePlacement:mcpSourcePlacement(execution?.assistContext,record,32/(execution?.assistContext?.scale||state.scale))};
    }finally{if(!retained)decoded.image.close();}
  }
  function canvasDocumentsCopy(en,zh) { return state.language === "zh" ? zh : en; }
  function canvasDocumentsLimitMessage() { return canvasDocumentsCopy(`${CANVAS_DOCUMENT_LIMIT} Canvases are already open. Close an unused Canvas before opening another.`,`已打开 ${CANVAS_DOCUMENT_LIMIT} 个画布，请先关闭不用的画布，再打开新的画布。`); }
  function canvasDocumentsError(code,message,details=null) { return Object.assign(Error(message),{code,details}); }
  async function canvasDocumentsBound(promise,ms=15000) {
    let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(canvasDocumentsError("STORAGE_TIMEOUT","This save location did not respond. Your Canvas is unchanged; reconnect and retry.",{retryable:true})),ms);})]);}finally{clearTimeout(timer);}
  }
  // Only MCP waits may be abandoned. Keep the real outstanding preparations
  // charged until settlement, including across reconnects; a timeout is not cleanup.
  async function canvasDocumentsAwait(work,execution,release=null) {
    if(execution?.kind!=="mcp")return work();
    canvasAgentAssertToolExecution(execution);
    const pending=canvasDocuments.pendingPreparations||(canvasDocuments.pendingPreparations=new Set());
    if(pending.size>=32)throw canvasDocumentsError("CANVAS_BUSY","Canvas preparations are still finishing. Retry after they settle.");
    const promise=Promise.resolve().then(()=>{canvasAgentAssertToolExecution(execution);return work();});
    pending.add(promise);promise.then(()=>pending.delete(promise),()=>pending.delete(promise));
    let abandoned=false;
    try {return await mcpWaitForExecution(promise,execution);}
    catch(error){abandoned=true;throw error;}
    finally {if(abandoned&&release)promise.then(release,()=>{});}
  }
  function canvasDocumentsId() { return canvasClientId(); }
  function canvasDocumentsObjectId(doc,kind) {
    const prefix=kind==="text"?"text-box":kind,indexKey=kind==="text"?"nextTextBoxId":kind==="image"?"nextImageId":"nextWidgetId";
    doc.nextIds||={};
    // Visible and parked documents have separate counters. Reconcile against
    // canonical objects on every allocation, including after activation/Undo.
    const active=canvasDocumentsIsActive(doc),existing=canvasDocumentsObjects(doc).filter(o=>o.kind===kind);
    const next=Math.max(active?state[indexKey]||1:1,doc.nextIds[kind]||1,
      ...existing.map(o=>(Number(o.item.id.split("-").at(-1))||0)+1));
    doc.nextIds[kind]=next+1;
    if(active)state[indexKey]=next+1;
    return `${prefix}-${next}`;
  }
  function canvasDocumentsWidgetRecord(value) {
    const input={...value};if(!input.copyText)delete input.copyText;if(!input.copyLabel)delete input.copyLabel;
    const record=widgetRecord(input);
    // Stored records pass through widgetRecord again when shown. Its runtime
    // defaults use empty copy fields, but serialized optional fields must omit them.
    if(record&&!record.copyText)delete record.copyText;if(record&&!record.copyLabel)delete record.copyLabel;
    return record;
  }
  function canvasDocumentsMetadata(doc) {
    return {version:1,documentId:doc.id,title:doc.title,context:doc.context||"",bindings:doc.bindings||[],locators:doc.locators||[],processor:doc.processor||{kind:"penecho"}};
  }
  function canvasDocumentsCurrent() {
    if (canvasDocuments.activeId && canvasDocuments.records.has(canvasDocuments.activeId)) return canvasDocuments.records.get(canvasDocuments.activeId);
    const meta=canvasDocumentIdentity.normalizeMetadata(state.currentSnapshotBundleExtensions?.[CANVAS_DOCUMENT_EXTENSION]), id=meta?.documentId||canvasDocumentsId();
    const doc=canvasDocumentsRecord(meta||{version:1,documentId:id,title:state.currentSnapshotName||canvasDocumentsCopy("Untitled Canvas","未命名画布")});
    canvasDocuments.records.set(id,doc);canvasDocuments.activeId=id;
    return doc;
  }
  function canvasDocumentsCatalog() {
    const documents=[...canvasDocuments.records.values()];
    return documents.sort((a,b)=>(b.savedAt||b.firstSeenAt||0)-(a.savedAt||a.firstSeenAt||0)||a.id.localeCompare(b.id)).map(doc=>({documentId:doc.id,title:doc.title||canvasDocumentsCopy("Untitled Canvas","未命名画布"),active:doc.id===canvasDocuments.activeId}));
  }
  function canvasDocumentsRecord(meta,stored=null) {
    return {id:meta.documentId,title:meta.title||canvasDocumentsCopy("Untitled Canvas","未命名画布"),context:meta.context||"",bindings:meta.bindings||[],locators:meta.locators||[],processor:{kind:"penecho"},stored,firstSeenAt:canvasDocumentsFirstSeenAt(stored?.item?.createdAt),
      revision:1,savedRevision:0,savedAt:0,feedback:[],feedbackSequence:0,messages:[],messageSequence:0,changes:[],changeSequence:0,sessions:[],internalSessions:[],unseen:0,undo:[],redo:[],receipts:new Map()};
  }
  function canvasDocumentsFirstSeenAt(value) {
    const timestamp=canvasDocumentsSavedAt(value)||Math.max(Date.now(),canvasDocuments.firstSeenClock+1);
    canvasDocuments.firstSeenClock=Math.max(canvasDocuments.firstSeenClock,timestamp);return timestamp;
  }
  function canvasDocumentsRestoreFirstSeenAt(doc,item) {
    // Legacy drafts retain their first observed restore order until persisted.
    doc.firstSeenAt=canvasDocumentsSavedAt(item.firstSeenAt)||canvasDocumentsSavedAt(item.stored?.item?.createdAt)||doc.firstSeenAt||canvasDocumentsFirstSeenAt();
    canvasDocuments.firstSeenClock=Math.max(canvasDocuments.firstSeenClock,doc.firstSeenAt);
  }
  function canvasDocumentsSavedAt(value) { return Number.isFinite(value) && value > 0 ? value : 0; }
  function canvasDocumentsSnapshotSavedAt(item) { return canvasDocumentsSavedAt(item?.updatedAt)||canvasDocumentsSavedAt(item?.createdAt); }
  function canvasDocumentsUnseen(value) { return Number.isSafeInteger(value) && value >= 0 ? value : 0; }
  function canvasDocumentsIsActive(doc) { return doc.id === canvasDocuments.activeId; }
  function canvasDocumentsExternal() {
    // Agent controls query this during boot, before the workspace is initialized.
    // Reading their state must not create a document or interrupt theme setup.
    return typeof canvasDocuments!=="undefined" && canvasDocuments.records.get(canvasDocuments.activeId)?.processor.kind === "external";
  }
  function canvasDocumentsSyncExtension(doc=canvasDocumentsCurrent()) {
    if (!canvasDocumentsIsActive(doc)) return;
    doc.title=(typeof currentCanvasDisplayName==="function"?currentCanvasDisplayName():state.currentSnapshotName)||doc.title;
    state.currentSnapshotBundleExtensions={...state.currentSnapshotBundleExtensions,[CANVAS_DOCUMENT_EXTENSION]:canvasDocumentsMetadata(doc),[CANVAS_WORKSPACE_EXTENSION]:canvasDocumentsWorkspaceData(doc)};
  }
  function canvasDocumentsWorkspaceData(doc) {
    const runtime=typeof mcpRuntime!=="undefined"?[...mcpRuntime.sessions.values()].filter(s=>s.documentId===doc.id):[];
    const binding=s=>JSON.stringify([s.sessionKey,s.client||""]);
    // Unresumed bindings remain durable. Runtime entries, including explicit
    // closure, replace the saved version of their own conversation only.
    const overridden=new Set(runtime.filter(s=>s.sessionKey).map(binding));
    const retained=(doc.sessions||[]).filter(s=>s.sessionKey&&!overridden.has(binding(s)));
    const current=[...new Map(runtime.map(s=>[s.sessionKey?binding(s):s.sessionId,s])).values()];
    const live=current.filter(s=>!s.closed).map(s=>({sessionKey:s.sessionKey||"",client:s.client||"",title:s.title,status:s.status,summary:s.summary,steps:s.steps,events:s.events,boardObjectId:s.boardObjectId,layout:s.layout,artifacts:[...s.artifacts],feedbackStart:s.feedbackStart}));
    // Keyless sessions remain transient and never acquire a reconnect binding.
    const internalBindings=new Set(runtime.filter(s=>s.internalAgent).map(binding));
    const sessions=[...retained,...live.filter(s=>!internalBindings.has(binding(s)))].slice(-64);
    const internalSessions=[...(doc.internalSessions||[]).filter(s=>!overridden.has(binding(s))),...live.filter(s=>internalBindings.has(binding(s)))].slice(-64);
    return {version:1,sessions,...(internalSessions.length?{internalSessions}:{}),feedback:doc.feedback.slice(-200),feedbackSequence:doc.feedbackSequence,messages:doc.messages.slice(-100),messageSequence:doc.messageSequence,changes:doc.changes.slice(-200),changeSequence:doc.changeSequence};
  }
  function canvasDocumentsRestoreWorkspace(doc,value) {
    const normalized=canvasDocumentIdentity.normalizeWorkspace(value,canvasDocumentsMetadata(doc));if(!normalized)return;
    for(const field of ["feedback","messages","changes","sessions","internalSessions","feedbackSequence","messageSequence","changeSequence"])doc[field]=normalized[field];
  }
