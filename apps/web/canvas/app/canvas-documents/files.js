// A Canvas as a file, and bringing one in.
  function canvasDocumentsFile(doc,path) {
    path=canvasDocumentsPath(path);
    const active=canvasDocumentsIsActive(doc),json=value=>JSON.stringify(value,null,2)+"\n";
    if(path==="assets/index.json")return json({images:canvasImageAssets(doc).filter(a=>a.metadata?.resourceType===CANVAS_IMAGE_ASSET_TYPE).map(canvasImageAssetMetadata)});
    if(path==="canvas.json")return json({...canvasDocumentsMetadata(doc),active,revision:active?state.userRevision:doc.revision,coordinates:{units:"canvas",width:SIZE,height:SIZE},capabilities:{virtualFiles:true,history:false,automaticWake:false,backgroundCapture:false}});
    if(path==="context.md")return doc.context||"";
    if(path==="layout.json")return json({groups:[...mcpRuntime.sessions.values()].filter(s=>s.documentId===doc.id).map(s=>({bindingKey:s.sessionKey,title:s.title,layout:s.layout,objectIds:[s.boardObjectId,...[...s.artifacts.values()].flatMap(a=>a.objectIds||[a.objectId])].filter(Boolean)})),policy:"Preserve user geometry. Place related support below; compare beside when readable. New work starts within the viewport with top breathing room. Inspect previews are temporary."});
    if(path==="view.json")return json(doc.stored?.item.view|| (active?canvasDocumentsSavedView():null));
    if(path==="runtime/viewport.json")return json(active?{active:true,documentId:doc.id,...canvasAgentViewFacts(),region:viewportRect(),zoom:state.scale}:{active:false,documentId:doc.id,region:null,savedView:doc.stored?.item.view||null});
    if(path==="runtime/selection.json")return json(active?{active:true,objectIds:canvasAgentSelectionIds(),region:state.selection?.box||null}:{active:false,objectIds:[],region:null});
    if(path==="runtime/changes.json")return json({latestCursor:doc.changeSequence,earliestCursor:doc.changes[0]?.cursor||0,entries:doc.changes});
    if(path==="runtime/messages.json")return json({latestCursor:doc.messageSequence,entries:doc.messages});
    if(path==="objects/index.json")return json(canvasDocumentsObjects(doc).map(o=>({id:o.item.id,kind:o.kind,title:o.item.title||"",bounds:canvasDocumentsBounds(o),path:`objects/${encodeURIComponent(o.item.id)}/`})));
    if(path==="ink/index.json")return json({format:"raster-tiles",editableAsText:false,operations:active?["erase_ink","draw_ink"]:["erase_ink"],activeOnlyOperations:["draw_ink"],tiles:active?[...tiles.keys()]: (doc.stored?.tileEntries||[]).map(t=>t.k)});
    const parts=canvasDocumentIdentity.parsePath(path);if(parts.length!==3||parts[0]!=="objects")throw canvasDocumentsError("FILE_NOT_FOUND","List the Canvas files and retry with an exact returned path.");
    const object=canvasDocumentsObject(doc,decodeURIComponent(parts[1]));if(!object)throw canvasDocumentsError("OBJECT_NOT_FOUND","This object was removed. List the Canvas files again.");
    const item=object.item,name=parts[2];
    if(name==="geometry.json")return json(canvasDocumentsBounds(object));
    if(object.kind==="text"&&name==="content.txt")return String(item.text||"");
    if(object.kind==="image"&&name==="image.json")return json({id:item.id,source:`penecho-ref:objects/${encodeURIComponent(item.id)}/image`,naturalW:item.naturalW,naturalH:item.naturalH,sourceName:item.sourceName||""});
    if(object.kind==="widget") {
      if(name==="widget.html"&&item.widgetType!=="diagram_source")return String(item.html||"");
      if(name==="widget.animation.json"&&(item.widgetType==="diagram_source"||item.sourceFormat==="penecho-note-card+json"))return json(item.widgetAnimation||null);
      if(name==="widget.source")return item.sourceFormat==="penecho-note-card+json"?noteCardStripMedia(item.copyText).source:String(item.widgetType==="diagram_source"?item.source||"":item.copyText||"");
      if(name==="widget.json")return json({title:item.title||"",refreshSeconds:item.refreshSeconds||0,widgetType:item.widgetType,pluginId:item.pluginId,sourceFormat:item.sourceFormat||null,frameworkVersion:item.frameworkVersion||null,copyLabel:item.copyLabel||null});
    }
    throw canvasDocumentsError("FILE_NOT_FOUND","This resource does not exist for this object. List its files first.");
  }
  function canvasDocumentsSpatial(doc) {
    const revision=canvasDocumentsIsActive(doc)?state.userRevision:doc.revision;
    if(doc.spatial?.revision===revision)return doc.spatial;
    const index={revision,cells:new Map(),boxes:new Map()};
    for(const object of canvasDocumentsObjects(doc))canvasDocumentsIndexBox(index,object.item.id,canvasDocumentsBounds(object));
    const ink=canvasDocumentsIsActive(doc)?[...tiles.keys()]:(doc.stored?.tileEntries||[]).map(t=>t.k);
    for(const k of ink){const [x,y]=k.split(",").map(Number);canvasDocumentsIndexBox(index,`ink:${k}`,{x:x*TILE,y:y*TILE,w:TILE,h:TILE});}
    doc.spatial=index;return index;
  }
  function canvasDocumentsCells(box) {
    const cells=[];for(let y=Math.floor(box.y/1024);y<=Math.floor((box.y+box.h)/1024);y++)for(let x=Math.floor(box.x/1024);x<=Math.floor((box.x+box.w)/1024);x++)cells.push(`${x},${y}`);return cells;
  }
  function canvasDocumentsIndexBox(index,id,box) {
    const previous=index.boxes.get(id);if(previous)for(const k of canvasDocumentsCells(previous))index.cells.get(k)?.delete(id);
    index.boxes.delete(id);if(!box)return;index.boxes.set(id,box);
    for(const k of canvasDocumentsCells(box)){if(!index.cells.has(k))index.cells.set(k,new Set());index.cells.get(k).add(id);}
  }
  // At most 16 bit-packed raster tiles (~512 KiB). Revision, history, document
  // epoch and the ink-bounds marker revoke masks after drawing, erasing or Undo.
  const canvasDocumentsInkMasks=new Map();
  function canvasDocumentsInkCollision(doc,k,box) {
    const canvas=tiles.get(k);if(!canvas)return null;
    const [tx,ty]=k.split(",").map(Number),origin={x:tx*TILE,y:ty*TILE},
      width=Math.min(canvas.width,TILE,SIZE-origin.x),height=Math.min(canvas.height,TILE,SIZE-origin.y),
      left=Math.max(0,Math.floor(box.x-origin.x)),top=Math.max(0,Math.floor(box.y-origin.y)),
      right=Math.min(width,Math.ceil(box.x+box.w-origin.x)),bottom=Math.min(height,Math.ceil(box.y+box.h-origin.y));
    if(right<=left||bottom<=top)return null;
    const marker=state.inkBounds.get(k),history=state.history.at(-1),revision=state.userRevision,epoch=canvasDocuments.epoch;
    let mask=canvasDocumentsInkMasks.get(k);
    if(!mask||mask.canvas!==canvas||mask.documentId!==doc.id||mask.epoch!==epoch||mask.revision!==revision||mask.history!==history||mask.marker!==marker){
      const pixels=canvas.getContext("2d",{willReadFrequently:true}).getImageData(0,0,width,height).data,stride=Math.ceil(width/32),bits=new Uint32Array(stride*height);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;if(pixels[i+3]&&!(pixels[i]>248&&pixels[i+1]>248&&pixels[i+2]>248))bits[y*stride+(x>>>5)]|=1<<(x&31);}
      mask={canvas,documentId:doc.id,epoch,revision,history,marker,bits,stride};
      canvasDocumentsInkMasks.delete(k);canvasDocumentsInkMasks.set(k,mask);
      if(canvasDocumentsInkMasks.size>16)canvasDocumentsInkMasks.delete(canvasDocumentsInkMasks.keys().next().value);
    }
    let minX=right,minY=bottom,maxX=-1,maxY=-1;
    for(let y=top;y<bottom;y++)for(let word=left>>>5;word<=(right-1)>>>5;word++){
      let value=mask.bits[y*mask.stride+word];
      if(word===(left>>>5))value&=0xffffffff<<(left&31);
      if(word===((right-1)>>>5))value&=0xffffffff>>>(31-((right-1)&31));
      if(!value)continue;
      minX=Math.min(minX,word*32+31-Math.clz32(value&-value));maxX=Math.max(maxX,word*32+31-Math.clz32(value));minY=Math.min(minY,y);maxY=y;
    }
    return maxX<0?null:{x:origin.x+minX,y:origin.y+minY,w:maxX-minX+1,h:maxY-minY+1};
  }
  function canvasDocumentsCollisions(doc,box,exclude=new Set()) {
    const index=canvasDocumentsSpatial(doc),ids=new Set(),result=[];
    for(const k of canvasDocumentsCells(box))for(const id of index.cells.get(k)||[])ids.add(id);
    for(const id of ids)if(!exclude.has(id)&&intersection(box,index.boxes.get(id))){
      const occupied=id.startsWith("ink:")&&canvasDocumentsIsActive(doc)?canvasDocumentsInkCollision(doc,id.slice(4),box):index.boxes.get(id);
      if(occupied)result.push({id,...occupied});
    }
    return result;
  }
  function canvasDocumentsPlace(doc,w,h,session=null,presentation=null,preferViewport=false,execution=null,reserved=[]) {
    if(execution)canvasAgentAssertToolExecution(execution);
    const source=canvasDocumentsIsActive(doc)?execution?.assistContext:null;
    const readingView=mcpReadingWorldRect(doc);
    const plan=mcpArrange(w,h,session,presentation,readingView,a=>{
      let bounds=null;for(const id of a.objectIds||[a.objectId]){const object=canvasDocumentsObject(doc,id);if(object)bounds=unionDirtyBounds(bounds,canvasDocumentsBounds(object));}return bounds;
    },box=>[...canvasDocumentsCollisions(doc,box),...reserved.filter(b=>intersection(box,b))],source);
    return source?{...plan,sourcePlacement:mcpSourcePlacement(source,{x:plan.placement.x,y:plan.placement.y,w,h},32/(source.scale||1))}:plan;
  }
  function canvasDocumentsValidateGeometry(doc,box,excludeId=null) {
    if(!box||![box.x,box.y,box.w,box.h].every(Number.isFinite)||box.x<0||box.y<0||box.w<1||box.h<1||box.x+box.w>SIZE||box.y+box.h>SIZE)throw canvasDocumentsError("INVALID_GEOMETRY","Geometry must stay within the Canvas bounds.");
    const previous=excludeId?canvasDocumentsObject(doc,excludeId):null,old=previous?canvasDocumentsBounds(previous):null;
    const hits=canvasDocumentsCollisions(doc,box,new Set(excludeId?[excludeId]:[])).filter(hit=>!old||!intersection(old,hit));
    if(hits.length)throw canvasDocumentsError("LAYOUT_CONFLICT","This placement overlaps existing content. Keep its position or choose a free region and retry.",{obstacles:hits.slice(0,20)});
  }
  function canvasDocumentsBeginEdit(doc,execution=null,objectIds=[]) {
    if(canvasDocumentsIsActive(doc)){const restore=canvasAgentBeginMutation(execution,objectIds);state.widgetHistoryBefore=serializedWidgets();state.imageHistoryBefore=imageHistoryState();state.textBoxHistoryBefore=textBoxHistoryState();return restore;}
    else {const item=doc.stored.item;if(!item.view){const {stage,scale,panX,panY}=mcpPresentationViewport();item.view={scale,panX,panY,readingStage:stage};}doc.pendingUndo={tiles:[],widgetsBefore:item.widgets.map(w=>({...w})),imagesBefore:item.images.map(i=>({...i})),textBoxesBefore:item.textBoxes.map(t=>({...t}))};}
    return ()=>{};
  }
  function canvasDocumentsCapacity(doc,kind,delta=1) {
    const limit=kind==="text"?50:100;
    if(canvasDocumentsObjects(doc).filter(o=>o.kind===kind).length+delta>limit)throw canvasDocumentsError("OBJECT_LIMIT",canvasDocumentsCopy("This Canvas is full. Continue on a new Canvas: penecho_open_canvas with create:true, then penecho_start_session with its documentId. Or remove unused objects and retry.","此画布已满。可新建画布继续：用 penecho_open_canvas（create:true）新建，再用它的 documentId 调用 penecho_start_session；或移除不用的对象后重试。"),{kind,limit,retryable:true});
  }
  function canvasDocumentsEndEdit(doc,kind,id=null) {
    if(canvasDocumentsIsActive(doc)){state.userRevision++;save();requestRender();canvasAgentSyncState();}
    else if(doc.pendingUndo){const item=doc.stored.item;Object.assign(doc.pendingUndo,{widgetsAfter:item.widgets.map(w=>({...w})),imagesAfter:item.images.map(i=>({...i})),textBoxesAfter:item.textBoxes.map(t=>({...t}))});doc.undo.push(doc.pendingUndo);doc.undo=doc.undo.slice(-MAX_HISTORY);doc.redo=[];doc.pendingUndo=null;}
    canvasDocumentsChanged(doc,kind,id);
    if(doc.spatial){const object=id?canvasDocumentsObject(doc,id):null;if(id)canvasDocumentsIndexBox(doc.spatial,id,object?canvasDocumentsBounds(object):null);else doc.spatial=null;if(doc.spatial)doc.spatial.revision=doc.revision;}
  }
  async function canvasDocumentsApplyFile(doc,args,execution) {
    const path=canvasDocumentsPath(args.path),before=canvasDocumentsFile(doc,path),hash=await canvasAgentHash(before);
    if(hash!==args.expectedHash)throw canvasDocumentsError("SOURCE_CONFLICT","This file changed after reading. Read it again and retry the patch with the new hash.",{currentHash:hash});
    if(typeof args.content!=="string"||new TextEncoder().encode(args.content).length>800000)throw canvasDocumentsError("INVALID_CONTENT","The source file is too large.");
    if(path==="context.md") {
      if(args.content.length>16000)throw canvasDocumentsError("CONTEXT_TOO_LARGE","Keep the task context under 16,000 characters.");
      canvasAgentAssertToolExecution(execution);
      if(canvasDocumentsFile(doc,path)!==before)throw canvasDocumentsError("SOURCE_CONFLICT","Task context changed. Read it again and retry.");
      if(canvasDocumentsIsActive(doc))state.userRevision++;
      doc.context=args.content;canvasDocumentsChanged(doc,"context");return {applied:true,contentHash:await canvasAgentHash(args.content)};
    }
    if(path.endsWith("/widget.html"))canvasImageAssetsForHtml(args.content,doc);
    const parts=canvasDocumentIdentity.parsePath(path),object=parts[0]==="objects"?canvasDocumentsObject(doc,decodeURIComponent(parts[1])):null;
    if(!object)throw canvasDocumentsError("READ_ONLY_FILE","This is a derived runtime file. Use a Canvas action instead.");
    const field=parts[2],item=object.item;let replacement={...item};
    const target=execution?.assistContext?.owner?.inputTarget;
    if(target?.variant&&target.widget===item)throw canvasDocumentsError("READ_ONLY_FILE","This action creates a separate Widget. Preserve the source Widget unchanged.");
    if(item.sourceFormat==="penecho-scene+json"&&field==="widget.html")throw canvasDocumentsError("READ_ONLY_FILE","Scene HTML is generated. Patch widget.source instead.");
    if(item.sourceFormat==="penecho-note-card+json"&&field==="widget.html")throw canvasDocumentsError("READ_ONLY_FILE","Note card HTML is generated. Patch widget.source (the note JSON) instead.");
    // Widget source commits use a source lock without waiting for gestures.
    // A selected Widget keeps widgetEdit after pointer-up; the generic mutation
    // gate would incorrectly reject every patch after a user drag/resize.
    if(canvasDocumentsIsActive(doc)&&!(object.kind==="widget"&&field!=="geometry.json"))canvasAgentMutationIdle(execution,[item.id]);
    if(field!=="geometry.json"&&!canvasDocumentsSourceEditable(object,execution))throw canvasDocumentsError("READ_ONLY_FILE","Source editing is unavailable for this Widget in the current task. Existing content is preserved.");
    if(field==="geometry.json") {
      let geometry;try{geometry=JSON.parse(args.content);}catch{throw canvasDocumentsError("INVALID_JSON","Geometry must be valid JSON.");}
      if(Object.keys(geometry).some(k=>!["x","y","w","h"].includes(k)))throw canvasDocumentsError("INVALID_GEOMETRY","Geometry contains unsupported fields.");
      canvasDocumentsValidateGeometry(doc,geometry,item.id);Object.assign(replacement,geometry);
      if(object.kind==="widget"){replacement.contentW=item.contentW*geometry.w/item.w;replacement.contentH=item.contentH*geometry.h/item.h;const minimumHeight=item.fitContent||["height","resize"].includes(item.fitContentAxes)?1:200;if(replacement.contentW<300||replacement.contentH<minimumHeight)throw canvasDocumentsError("INVALID_GEOMETRY","This size is below the object's supported content minimum.");}
    } else if(object.kind==="text"&&field==="content.txt") {
      const made=await renderedTextBoxRecord({...item,text:args.content});if(!made)throw canvasDocumentsError("INVALID_TEXT","Text could not be rendered. Shorten it and retry.");const original=await renderedTextBoxRecord(item);if(original){made.w*=item.w/original.w;made.h*=item.h/original.h;made.x=item.x;made.y=item.y;}replacement=made;
      canvasDocumentsValidateGeometry(doc,canvasDocumentsBounds({item:replacement}),item.id);
    } else if(object.kind==="widget"&&["widget.html","widget.source","widget.json","widget.animation.json"].includes(field)) {
      const htmlCopySource=field==="widget.html"&&widgetUsesHtmlCopySource(item);
      if(field==="widget.html") {replacement.html=args.content;if(htmlCopySource)delete replacement.copyText;}
      else if(field==="widget.source") {if(item.widgetType==="diagram_source")replacement.source=args.content;else replacement.copyText=item.sourceFormat==="penecho-note-card+json"?noteCardRestoreMedia(args.content,item.copyText):args.content;}
      else if(field==="widget.animation.json") {
        if(item.widgetType!=="diagram_source"&&item.sourceFormat!=="penecho-note-card+json")throw canvasDocumentsError("READ_ONLY_FILE","This Widget animates through its canonical source.");
        try { const scene=JSON.parse(args.content);replacement.widgetAnimation=scene===null?null:window.PENECHO_SCENE.normalize(scene); }
        catch { throw canvasDocumentsError("INVALID_SCENE","The animation must be null or a valid scene JSON object."); }
      } else {
        let value;try{value=JSON.parse(args.content);}catch{throw canvasDocumentsError("INVALID_JSON","widget.json must remain valid JSON.");}
        const immutable={widgetType:item.widgetType,pluginId:item.pluginId,sourceFormat:item.sourceFormat||null,frameworkVersion:item.frameworkVersion||null};
        if(Object.keys(value).some(k=>![...Object.keys(immutable),"title","refreshSeconds","copyLabel"].includes(k))||Object.entries(immutable).some(([k,v])=>value[k]!==v)||typeof value.title!=="string"||value.title.length>120||!Number.isFinite(value.refreshSeconds)||value.refreshSeconds<0||value.refreshSeconds>86400)throw canvasDocumentsError("INVALID_MANIFEST","Keep the Widget type and source format unchanged; edit only title, refreshSeconds and copyLabel.");
        Object.assign(replacement,{title:value.title,refreshSeconds:value.refreshSeconds,copyLabel:typeof value.copyLabel==="string"?value.copyLabel.slice(0,120):undefined});
      }
      const validated=canvasDocumentsWidgetRecord(replacement);if(!validated)throw canvasDocumentsError("INVALID_WIDGET","Patched Widget source was rejected. Check its format and retry.");
      replacement=validated;
      if(field==="widget.animation.json"&&!replacement.widgetAnimation)replacement.widgetAnimation=null;
      // HTML remains the canonical copy source. Clear any old mirrored field
      // when merging into an inactive record without duplicating large HTML.
      if(htmlCopySource)replacement.copyText=undefined;
      if(canvasDocumentsIsActive(doc)) {
        if(canvasDocumentsFile(doc,path)!==before)throw canvasDocumentsError("SOURCE_CONFLICT","Source changed before applying. Read it again and retry.");
        const edit=widgetEditContext(item,"agent"),sourceHash=await canvasAgentHash(canvasAgentWidgetSourceState(edit));
        if(canvasDocumentsFile(doc,path)!==before)throw canvasDocumentsError("SOURCE_CONFLICT","Source changed before applying. Read it again and retry.");
        const result=await canvasAgentReplaceWidget({objectId:item.id,expectedSourceHash:sourceHash,changeId:args.requestId,command:{...replacement,tool:replacement.widgetType}},execution);
        canvasDocumentsChanged(doc,"source",item.id);return {...result,applied:true,objectId:item.id,viewport:{width:item.contentW,height:item.contentH},contentHash:await canvasAgentHash(canvasDocumentsFile(doc,path))};
      }
    } else throw canvasDocumentsError("READ_ONLY_FILE","This file is read-only. Use replace_image or a Canvas action.");
    canvasAgentAssertToolExecution(execution);
    if(canvasDocumentsFile(doc,path)!==before)throw canvasDocumentsError("SOURCE_CONFLICT","Content changed before applying. Read it again and retry.");
    const restoreMutation=canvasDocumentsBeginEdit(doc,execution,[item.id]);try {Object.assign(item,replacement);
    if(!canvasDocumentsIsActive(doc)&&object.kind==="text")delete item.image;
    if(canvasDocumentsIsActive(doc)&&object.kind==="widget")positionWidget(item);
    canvasDocumentsEndEdit(doc,"edit",item.id);
    }finally{restoreMutation();}
    return {applied:true,objectId:item.id,revision:doc.revision,contentHash:await canvasAgentHash(canvasDocumentsFile(doc,path))};
  }
  async function canvasDocumentsReadFile(doc,args,whole=false) {
    const session=mcpRuntime.sessions.get(args.sessionId),content=canvasDocumentsPath(args.path)==="runtime/messages.json"&&session?JSON.stringify({latestCursor:doc.messageSequence,entries:doc.messages.filter(m=>m.bindingKey===session.sessionKey&&m.client===session.client)},null,2)+"\n":canvasDocumentsFile(doc,args.path),contentHash=await canvasAgentHash(content);
    if(whole)return {content,contentHash};
    const lines=content.split("\n"),start=Math.max(1,Math.min(lines.length,args.startLine||1)),requestedEnd=Math.min(lines.length,args.endLine||start+199);
    let end=start-1,selected="";
    for(let index=start-1;index<requestedEnd;index++){const next=(end>=start?"\n":"")+lines[index];if(selected.length+next.length>200000)break;selected+=next;end=index+1;}
    if(end<start)throw canvasDocumentsError("LINE_TOO_LARGE","This line exceeds the read limit. Read individual object files or use the paginated message/feedback tools.");
    return {documentId:doc.id,path:canvasDocumentsPath(args.path),revision:canvasDocumentsIsActive(doc)?state.userRevision:doc.revision,contentHash,content:selected,lineRange:{start,end,total:lines.length},nextLine:end<lines.length?end+1:null,truncated:end<lines.length,contentFormat:"raw; no line-number prefix",originalEndsWithNewline:content.endsWith("\n")};
  }
  async function canvasDocumentsFind(args={},execution=null) {
    if(execution?.kind!=="mcp")await canvasDocumentsReady();
    else canvasDocumentsCurrent();
    const canvases=canvasDocumentsCatalog().filter(doc=>!args.documentId||doc.documentId===args.documentId).map(entry=>{
      const doc=canvasDocuments.records.get(entry.documentId);
      return {...entry,open:true,dirty:(entry.active?state.userRevision:doc.revision)!==doc.savedRevision,...(doc.locator?{locator:doc.locator}:{})};
    });
    return {canvases,providers:[{location:"workspace",status:"ok"}]};
  }
