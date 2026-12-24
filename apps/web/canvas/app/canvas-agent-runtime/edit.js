// Changing things, and taking a change back.
  async function canvasAgentPrepareEditOperations(operations) {
    if(!Array.isArray(operations)||!operations.length||operations.length>40)throw canvasAgentToolError("INVALID_BATCH","Provide between 1 and 40 edit operations.");
    const prepared=[],touched=new Set();
    for(const raw of operations){
      const type=String(raw?.type||"");
      if(type === "erase_ink"){prepared.push({type,kind:"ink",region:canvasAgentValidatedRegion(raw.region)});continue;}
      if(type === "arrange_objects"){
        const ids=[...new Set(Array.isArray(raw.objectIds)?raw.objectIds.map(String):[])];if(!ids.length)throw canvasAgentToolError("INVALID_ARGUMENT","arrange_objects requires objectIds.");
        const objects=ids.map(id=>{const object=canvasAgentObject(id);if(!object)throw canvasAgentToolError("OBJECT_NOT_FOUND",`Canvas object ${id} was not found.`);if(touched.has(id))throw canvasAgentToolError("DUPLICATE_TARGET",`Canvas object ${id} is modified more than once.`);touched.add(id);return object;}),gap=Math.max(0,Number.isFinite(Number(raw.gap))?Number(raw.gap):48),layout=["column","grid"].includes(raw.layout)?raw.layout:"row",columns=layout === "grid"?Math.max(1,Math.min(objects.length,Number(raw.columns)||Math.ceil(Math.sqrt(objects.length)))):layout === "column"?1:objects.length,
          boxes=objects.map(canvasAgentBox),cellW=Math.max(...boxes.map(box=>box.w)),cellH=Math.max(...boxes.map(box=>box.h)),origin=raw.origin&&Number.isFinite(Number(raw.origin.x))&&Number.isFinite(Number(raw.origin.y))?{x:Number(raw.origin.x),y:Number(raw.origin.y)}:{x:Math.min(...boxes.map(box=>box.x)),y:Math.min(...boxes.map(box=>box.y))},positions=[];
        objects.forEach((object,index)=>{const row=Math.floor(index/columns),column=index%columns,box=canvasAgentBox(object),x=origin.x+column*(cellW+gap),y=origin.y+row*(cellH+gap);if(x<0||y<0||x+box.w>SIZE||y+box.h>SIZE)throw canvasAgentToolError("INVALID_GEOMETRY","Arranged objects would leave the canvas.");positions.push({object,x,y});});prepared.push({type,kind:"arrange",positions});continue;
      }
      const objectId=String(raw?.objectId||""),object=canvasAgentObject(objectId);if(!object)throw canvasAgentToolError("OBJECT_NOT_FOUND",`Canvas object ${objectId||"(missing id)"} was not found.`);if(touched.has(objectId))throw canvasAgentToolError("DUPLICATE_TARGET",`Canvas object ${objectId} is modified more than once.`);touched.add(objectId);
      if(type === "update_text"){
        if(object.kind !== "text")throw canvasAgentToolError("KIND_MISMATCH","update_text requires a text object.");const record=await renderedTextBoxRecord({...object.item,id:object.item.id,text:typeof raw.text === "string"?raw.text:object.item.text,fontSize:Number.isFinite(Number(raw.fontSize))?Number(raw.fontSize):object.item.fontSize,maxWidth:Number.isFinite(Number(raw.maxWidth))?Number(raw.maxWidth):object.item.maxWidth,color:typeof raw.color === "string"?raw.color:object.item.color});if(!record)throw canvasAgentToolError("INVALID_TEXT","Updated text was rejected.");prepared.push({type,kind:"text",object,record});
      }else if(type === "move_object"){
        const box=canvasAgentBox(object),x=canvasAgentFinite(raw.x,"x"),y=canvasAgentFinite(raw.y,"y");if(x<0||y<0||x+box.w>SIZE||y+box.h>SIZE)throw canvasAgentToolError("INVALID_GEOMETRY","Moved object would leave the canvas.");prepared.push({type,kind:object.kind,object,x,y});
      }else if(type === "resize_widget"){
        if(object.kind !== "widget")throw canvasAgentToolError("KIND_MISMATCH","resize_widget requires a widget.");const dimension=raw.dimension === "height"?"height":"width",value=canvasAgentFinite(raw.value,"value"),minimum=1,box=canvasAgentBox(object),contentRatio=dimension === "width"?object.item.contentW/object.item.w:object.item.contentH/object.item.h,contentMinimum=dimension === "width"?300:200;if(value<minimum||value*contentRatio<contentMinimum||(dimension === "width"?box.x+value:box.y+value)>SIZE)throw canvasAgentToolError("INVALID_GEOMETRY","Responsive widget size cannot preserve its current typography scale at this value.");prepared.push({type,kind:"widget",object,dimension,value});
      }else if(type === "resize_image"){
        if(object.kind !== "image")throw canvasAgentToolError("KIND_MISMATCH","resize_image requires an image.");const box=canvasAgentBox(object),ratio=box.w/box.h;let w=Number(raw.width),h=Number(raw.height);if(!Number.isFinite(w)&&!Number.isFinite(h))throw canvasAgentToolError("INVALID_ARGUMENT","resize_image requires width or height.");if(raw.preserveAspect){if(Number.isFinite(w))h=w/ratio;else w=h*ratio;}else{if(!Number.isFinite(w))w=box.w;if(!Number.isFinite(h))h=box.h;}if(w<80||h<80||box.x+w>SIZE||box.y+h>SIZE)throw canvasAgentToolError("INVALID_GEOMETRY","Image size is invalid.");prepared.push({type,kind:"image",object,w,h});
      }else if(type === "delete_object")prepared.push({type,kind:object.kind,object});
      else throw canvasAgentToolError("UNSUPPORTED_EDIT_TYPE",`Unsupported edit type: ${type||"(missing type)"}.`);
    }
    return prepared;
  }
  async function canvasAgentEdit(args,execution) {
    canvasAgentAssertRevision(args.baseRevision);canvasAgentMutationIdle(execution);const prepared=await canvasAgentPrepareEditOperations(args.operations);canvasAgentAssertRevision(args.baseRevision);canvasAgentAssertToolExecution(execution);const restoreMutation=canvasAgentBeginMutation(execution,prepared.flatMap(op=>op.positions?op.positions.map(item=>item.object.item.id):op.object?[op.object.item.id]:[]));try {save();
    const objectKinds=new Set(prepared.flatMap(op=>op.kind === "arrange"?op.positions.map(item=>item.object.kind):[op.kind]));if(objectKinds.has("widget"))state.widgetHistoryBefore=serializedWidgets();if(objectKinds.has("text"))state.textBoxHistoryBefore=textBoxHistoryState();if(objectKinds.has("image"))state.imageHistoryBefore=imageHistoryState();
    const receipts=[];
    for(const op of prepared){
      if(op.type === "update_text"){state.textBoxes[state.textBoxes.indexOf(op.object.item)]=op.record;receipts.push({type:op.type,status:"applied",objectId:op.record.id,after:canvasAgentExternalRect(canvasAgentBox({kind:"text",item:op.record}))});}
      else if(op.type === "move_object"){op.object.item.x=Math.round(op.x);op.object.item.y=Math.round(op.y);receipts.push({type:op.type,status:"applied",objectId:op.object.item.id,after:canvasAgentExternalRect(canvasAgentBox(op.object))});}
      else if(op.type === "resize_widget"){const item=op.object.item;if(op.dimension === "width"){const ratio=item.contentW/item.w;item.w=Math.round(op.value);item.contentW=item.w*ratio;}else{const ratio=item.contentH/item.h;item.h=Math.round(op.value);item.contentH=item.h*ratio;}positionWidget(item);receipts.push({type:op.type,status:"applied",objectId:item.id,dimension:op.dimension,after:{box:canvasAgentExternalRect(canvasAgentBox(op.object)),contentSize:{width:item.contentW,height:item.contentH}},note:"Responsive reflow; typography scale preserved."});}
      else if(op.type === "resize_image"){op.object.item.w=Math.round(op.w);op.object.item.h=Math.round(op.h);receipts.push({type:op.type,status:"applied",objectId:op.object.item.id,after:canvasAgentExternalRect(canvasAgentBox(op.object))});}
      else if(op.type === "arrange_objects"){for(const item of op.positions){item.object.item.x=Math.round(item.x);item.object.item.y=Math.round(item.y);if(item.object.kind === "widget")positionWidget(item.object.item);}receipts.push({type:op.type,status:"applied",objects:op.positions.map(item=>({objectId:item.object.item.id,box:canvasAgentExternalRect(canvasAgentBox(item.object))}))});}
      else if(op.type === "erase_ink"){eraseRect(op.region.x,op.region.y,op.region.w,op.region.h);receipts.push({type:op.type,status:"applied",region:{x:op.region.x,y:op.region.y,width:op.region.w,height:op.region.h}});}
      else if(op.type === "delete_object"){const item=op.object.item;if(op.object.kind === "widget"){unmountWidget(item);state.widgets.splice(state.widgets.indexOf(item),1);}else if(op.object.kind === "text")state.textBoxes.splice(state.textBoxes.indexOf(item),1);else state.images.splice(state.images.indexOf(item),1);if(state.selectedWidgetId===item.id)state.selectedWidgetId=null;if(state.selectedTextBoxId===item.id)state.selectedTextBoxId=null;if(state.selectedImageId===item.id)state.selectedImageId=null;receipts.push({type:op.type,status:"applied",objectId:item.id});}
    }
    state.userRevision++;const entry=save(),changeId=String(args._changeId||canvasClientId());canvasAgentRecordChange(changeId,entry,execution);positionTextEditors();
    const resizedVisual=prepared.length===1&&prepared[0].type==="resize_widget"&&prepared[0].object.item.sourceFormat===VISUAL_EXPLAINER_SOURCE_FORMAT,
      viewResult=resizedVisual?canvasAgentFrameRegion(canvasAgentBox(prepared[0].object),48):null;
    if(!viewResult){requestRender();canvasAgentSyncState();}
    return{ok:true,previousRevision:args.baseRevision,revision:state.userRevision,changeId,receipts,...(viewResult?{viewport:viewResult.viewport}:{}),summary:String(args.summary||"")};
    }finally{restoreMutation();}
  }
  async function canvasAgentHash(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    if (globalThis.crypto?.subtle?.digest) {
      try {
        const digest = await globalThis.crypto.subtle.digest("SHA-256",bytes);
        return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
      } catch {}
    }
    let first=0x811c9dc5,second=0x9e3779b9;
    for(const byte of bytes){first=Math.imul(first^byte,0x01000193)>>>0;second=Math.imul(second^(byte+first),0x85ebca6b)>>>0;}
    return `fallback-${first.toString(16).padStart(8,"0")}${second.toString(16).padStart(8,"0")}-${bytes.length}`;
  }
  function canvasAgentWidgetSourceState(edit) {
    // Only persisted source and its interpretation belong in the source lock.
    // Geometry, selection and live diagnostics are deliberately excluded.
    const common={tool:edit.widgetType,pluginId:edit.pluginId,title:edit.title,
      refreshSeconds:edit.widgetType==="diagram_source"?0:edit.refreshSeconds||0,
      diagramKind:edit.diagramKind||null,sourceFormat:edit.sourceFormat||null};
    const distinct=!edit.sourceMirrorsHtml&&typeof edit.source==="string"&&Boolean(edit.source);
    const manifest=edit.widgetType==="diagram_source"?{...common,sourceFile:"widget.source"}:
      {...common,frameworkVersion:edit.frameworkVersion||null,htmlFile:"widget.html",
        copyTextFile:edit.sourceMirrorsHtml?"widget.html":distinct?"widget.source":null,copyLabel:distinct?edit.copyLabel||null:null};
    const files=[{path:"widget.json",content:JSON.stringify(manifest,null,2)+"\n"}];
    const raw=value=>typeof value==="string"?value:"";
    if(edit.widgetType!=="diagram_source")files.push({path:"widget.html",content:raw(edit.html)});
    files.push({path:"widget.source",content:raw(edit.widgetType==="diagram_source"||!edit.sourceMirrorsHtml?edit.source:"")});
    if(edit.widgetAnimation)files.push({path:"widget.animation.json",content:JSON.stringify(edit.widgetAnimation,null,2)+"\n"});
    return {version:1,files};
  }
  function canvasAgentIsolateSourceHistory() {
    // Source writes must not consume an unrelated in-progress ink/image/text edit.
    const fields=["historyBefore","animationHistoryBefore","imageHistoryBefore","textBoxHistoryBefore"],pending={};
    for(const field of fields){pending[field]=state[field];state[field]=field==="historyBefore"?new Map():null;}
    return ()=>{for(const field of fields)state[field]=pending[field];};
  }
  function canvasAgentSealWidgetGeometryEdit() {
    const edit=state.widgetEdit,widget=edit&&state.widgets.find(item=>item.id===edit.id);
    if(!edit)return;
    // Seal only an existing geometry change, keeping selection and iframe alive.
    // The following source change gets its own history entry.
    if(edit.changed||widget&&JSON.stringify(widgetLayout(widget))!==JSON.stringify(edit.before)) {
      state.userRevision++;
      saveUserCanvasChange();
    }
    state.widgetHistoryBefore=null;
    if(widget) {
      edit.before=widgetLayout(widget);
      edit.beforeIndex=state.widgets.indexOf(widget);
      edit.beforeFrontCanvasObjectKind=state.frontCanvasObjectKind;
      edit.beforeFrontPlacedCanvasObjectKind=state.frontPlacedCanvasObjectKind;
      edit.changed=false;
    }
  }
  async function canvasAgentInternalWidget(args,execution) {
    const object = canvasAgentObject(String(args.objectId || ""));
    if (!object || object.kind !== "widget") throw Error("Widget was not found.");
    const revision=state.userRevision,parentWidgetEdit = widgetEditContext(object.item,"agent"),
      [hash,sourceHash]=await Promise.all([canvasAgentHash(parentWidgetEdit),object.item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT?canvasAgentHash(canvasAgentWidgetSourceState(parentWidgetEdit)):null]);
    canvasAgentAssertToolExecution(execution);
    if(object.item.sourceFormat===VISUAL_EXPLAINER_SOURCE_FORMAT&&args.artifactId){
      let plan;try{plan=JSON.parse(object.item.copyText||"");}catch{throw Error("Visual Explainer source is invalid.");}
      const widgetEdit=visualExplainerArtifactWidgetEdit(plan,args.artifactId,{x:object.item.x,y:object.item.y,w:object.item.w,h:object.item.h});
      return {revision:state.userRevision,widgetEdit,hash,containerSourceFormat:VISUAL_EXPLAINER_SOURCE_FORMAT,artifactId:String(args.artifactId)};
    }
    return { revision, widgetEdit:parentWidgetEdit, hash, ...(sourceHash?{sourceHash}:{}), containerSourceFormat:object.item.sourceFormat||null };
  }
  async function canvasAgentPatchVisualExplainer(args,execution) {
    canvasAgentAssertRevision(args.baseRevision);canvasAgentMutationIdle(execution);const object=canvasAgentObject(String(args.objectId||""));
    if(!object||object.kind!=="widget")throw Error("Visual Explainer Widget was not found.");
    if(object.item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT)throw Error("The target is not a Visual Explainer Widget.");
    const currentEdit=widgetEditContext(object.item,"agent");if(await canvasAgentHash(currentEdit)!==String(args.expectedHash||""))throw Error("Visual Explainer changed after it was read. Read it again before patching.");
    canvasAgentAssertToolExecution(execution);
    let plan;
    if(args.artifactId){let currentPlan;try{currentPlan=JSON.parse(object.item.copyText||"");}catch{throw Error("Visual Explainer source is invalid.");}plan=visualExplainerReplaceArtifact(currentPlan,args.artifactId,args.command);}
    else plan=visualExplainerNormalizePlan(args.plan);
    const generated=visualExplainerWidgetItem(plan,{title:object.item.title}),command={tool:"html_widget",widgetType:"html_widget",pluginId:"general",title:generated.title,refreshSeconds:0,html:generated.html,sourceFormat:generated.sourceFormat,frameworkVersion:generated.frameworkVersion,copyText:generated.copyText,copyLabel:generated.copyLabel,x:object.item.x,y:object.item.y,w:object.item.w,h:object.item.h};
    const result=await canvasAgentReplaceWidget({objectId:object.item.id,baseRevision:args.baseRevision,expectedHash:args.expectedHash,changeId:args.changeId,command},execution),updated=canvasAgentObject(object.item.id),diagnostics=updated?.kind==="widget"?await visualExplainerWaitForDiagnostics(updated.item):null;
    canvasAgentAssertToolExecution(execution);
    return {...result,summary:String(args.summary||""),visualExplainer:{objectId:object.item.id,frameworkVersion:VISUAL_EXPLAINER_FRAMEWORK_VERSION,patchedArtifactId:args.artifactId||null,diagnostics}};
  }
  async function canvasAgentReplaceWidget(args,execution) {
    const sourceOnly=typeof args.expectedSourceHash === "string" && Boolean(args.expectedSourceHash);
    if(sourceOnly)canvasAgentAssertToolExecution(execution);
    else {canvasAgentAssertRevision(args.baseRevision);canvasAgentMutationIdle(execution);}
    const object = canvasAgentObject(String(args.objectId || ""));
    if (!object || object.kind !== "widget") throw Error("Widget was not found.");
    const source=execution?.assistContext?.owner?.inputTarget;
    if(source?.variant&&source.widget.id===object.item.id)throw canvasAgentToolError("READ_ONLY_SOURCE","This action creates a separate Widget. Preserve the source Widget unchanged.");
    const currentEdit = widgetEditContext(object.item,"agent"),
      sourceState=sourceOnly?canvasAgentWidgetSourceState(currentEdit):null,
      sourceSignature=sourceOnly?JSON.stringify(sourceState):null;
    if (await canvasAgentHash(sourceOnly?sourceState:currentEdit) !== String(sourceOnly?args.expectedSourceHash:args.expectedHash||"")) {
      throw canvasAgentToolError(sourceOnly?"SOURCE_CONFLICT":"REVISION_CONFLICT",sourceOnly?"Widget source changed. Read the affected source before patching.":"Widget changed after it was read. Read it again before patching.");
    }
    canvasAgentAssertToolExecution(execution);
    if(sourceOnly) {
      canvasAgentAssertToolExecution(execution);
      const latest=canvasAgentObject(String(args.objectId||""));
      if(!latest||latest.item!==object.item||JSON.stringify(canvasAgentWidgetSourceState(widgetEditContext(latest.item,"agent")))!==sourceSignature) {
        throw canvasAgentToolError("SOURCE_CONFLICT","Widget source or identity changed before commit.");
      }
    } else canvasAgentAssertRevision(args.baseRevision);
    const command = args.command;
    if (!command || command.pluginId !== object.item.pluginId || !["html_widget","diagram_source"].includes(command.tool)) throw Error("Patched widget command is invalid.");
    if(!canvasAgentWidgetPluginAllowed(command.pluginId,command.tool))throw Error("The Widget plugin is unavailable, disabled, or not available to PenEcho Agent.");
    const record = widgetRecord({...command,...(sourceOnly?{x:object.item.x,y:object.item.y,w:object.item.w,h:object.item.h}:{}),id:object.item.id,widgetType:command.tool,contentW:object.item.contentW,contentH:object.item.contentH,fitContent:object.item.fitContent,fitContentAxes:object.item.fitContentAxes});
    if (!record) throw Error("Patched widget content was rejected by Canvas validation.");
    const sourceHash=sourceOnly?await canvasAgentHash(canvasAgentWidgetSourceState(widgetEditContext(record,"agent"))):null;
    if(sourceOnly) {
      canvasAgentAssertToolExecution(execution);
      const latest=canvasAgentObject(String(args.objectId||""));
      if(!latest||latest.item!==object.item||JSON.stringify(canvasAgentWidgetSourceState(widgetEditContext(latest.item,"agent")))!==sourceSignature)throw canvasAgentToolError("SOURCE_CONFLICT","Widget source changed before commit.");
      for(const field of ["x","y","w","h","contentW","contentH"])record[field]=object.item[field];
    }
    const restoreHistory=sourceOnly?canvasAgentIsolateSourceHistory():canvasAgentBeginMutation(execution,[object.item.id]);
    let result;
    try {
    if(sourceOnly)canvasAgentSealWidgetGeometryEdit();
    const previousRevision=state.userRevision;
    save();
    state.widgetHistoryBefore = serializedWidgets();
    const contentFields = ["widgetType","pluginId","x","y","w","h","contentW","contentH","title","refreshSeconds","html","source","diagramKind","sourceFormat","frameworkVersion","copyText","copyLabel","widgetAnimation"];
    for(const field of contentFields) object.item[field] = record[field];
    object.item.snapshotImage = null;
    object.item.snapshotDataUrl = "";
    object.item.snapshotVersion = -1;
    object.item.contentVersion = (object.item.contentVersion || 0) + 1;
    object.item.runtimeDiagnostics = null;
    object.item.visualDiagnostics = null;
    if(!(object.item.visualDiagnosticWaiters instanceof Set)) object.item.visualDiagnosticWaiters = new Set();
    object.item.initialized = false;
    object.item.hostStateKey = null;
    if(object.item.shell) object.item.shell.setAttribute("aria-label", `${object.item.title}. ${t("widgetRefineHint")}`);
    if(object.item.frame) object.item.frame.title = object.item.title;
    positionWidget(object.item);
    sendWidgetInit(object.item);
    sendWidgetHostState(object.item, undefined, undefined, true);
    state.userRevision++;
    const entry=save(),changeId=String(args.changeId||canvasClientId());canvasAgentRecordChange(changeId,entry,execution);
    if(sourceOnly&&state.widgetEdit)state.widgetHistoryBefore=serializedWidgets();
    requestRender();
    canvasAgentSyncState();
    result = { ok:true, previousRevision, revision:state.userRevision, changeId, ...(sourceHash?{sourceHash,geometry:{x:record.x,y:record.y,w:record.w,h:record.h,contentW:record.contentW,contentH:record.contentH}}:{}), receipts:[{type:"patch_widget",status:"applied",objectId:record.id,...(sourceHash?{sourceHash}:{}),}] };
    } finally {restoreHistory();}
    result.receipts[0].contentHash=await canvasAgentHash(widgetEditContext(record,"agent"));
    return result;
  }
  function canvasAgentFramePlan(region,padding=80) {
    const width=Math.max(0,view.clientWidth),height=Math.max(0,view.clientHeight),full={x:0,y:0,w:width,h:height},stages=[full];
    const logicalPadding=Math.max(0,Math.min(2000,Number.isFinite(Number(padding))?Number(padding):80)),framedX=Math.max(0,region.x-logicalPadding),framedY=Math.max(0,region.y-logicalPadding),framedRight=Math.min(SIZE,region.x+region.w+logicalPadding),framedBottom=Math.min(SIZE,region.y+region.h+logicalPadding),framed={x:framedX,y:framedY,w:Math.max(1,framedRight-framedX),h:Math.max(1,framedBottom-framedY)},ranked=stages.map(stage=>({...stage,scale:Math.max(.03,Math.min(1,Math.min(stage.w/framed.w,stage.h/framed.h)))})).sort((a,b)=>b.scale-a.scale||b.w*b.h-a.w*a.h),stage=ranked[0]||full,scale=stage.scale||.03;
    return{framed,stage,scale,panX:stage.x+(stage.w-framed.w*scale)/2-framed.x*scale,panY:stage.y+(stage.h-framed.h*scale)/2-framed.y*scale};
  }
  function canvasAgentFrameRegion(region,padding=80) {
    const frame=canvasAgentFramePlan(region,padding);
    state.scale=frame.scale;
    state.panX=frame.panX;
    state.panY=frame.panY;
    requestRender();
    const facts=canvasAgentViewFacts();canvasAgentSyncState();return{viewport:canvasAgentExternalRect(facts.viewport),viewRevision:facts.viewRevision};
  }
  function canvasAgentSetView(args,execution) {
    canvasAgentAssertToolExecution(execution);
    let region;
    if (args.target === "canvas") region = canvasAgentContentBounds() || {x:0,y:0,w:SIZE,h:SIZE};
    else if (args.target === "region") region = canvasAgentValidatedRegion(args.region);
    else if (args.target === "object") {
      const object = canvasAgentObject(String(args.objectId || ""));
      if (!object) throw Error("Canvas object was not found.");
      region = canvasAgentBox(object);
    } else throw Error("Canvas view target is invalid.");
    const result=canvasAgentFrameRegion(region,args.padding);return { ok:true, viewport:result.viewport, revision:state.userRevision, viewRevision:result.viewRevision };
  }
  function canvasAgentRevert(args,execution) {
    canvasAgentAssertToolExecution(execution);
    const latest=canvasAgent.latestChange;
    if(!latest||String(args.changeId||"")!==latest.changeId)throw canvasAgentToolError("REVERT_NOT_LATEST","Only the latest PenEcho Agent change can be reverted.",{latestChangeId:latest?.changeId||null});
    if(state.userRevision!==latest.revision||state.history.at(-1)!==latest.historyEntry)throw canvasAgentToolError("REVERT_CONFLICT","Canvas changed after this Agent change, so it can no longer be reverted safely.",{changeRevision:latest.revision,currentRevision:state.userRevision});
    const entry=latest.historyEntry;
    if(!entry.objectScope&&(state.widgetEdit||state.imageEdit||state.animationEdit||state.textEditors.size))throw canvasAgentToolError("REVERT_CONFLICT","This older change contains a full Canvas snapshot. Finish the active edit before reverting it.");
    const finish=canvasAgentBeginMutation(execution,Object.values(entry.objectScope||{}).flat());
    try {
      if(state.history.at(-1)!==entry)throw canvasAgentToolError("REVERT_CONFLICT","A newer user history entry precedes this revert.");
      const previousRevision=state.userRevision;state.userRevision++;undo();
      // Rebase suspended user snapshots onto the inverse Agent change as well.
      if(entry.objectScope)state.agentMutationHistory.entries.push({...entry,widgetsAfter:entry.widgetsBefore,imagesAfter:entry.imagesBefore,textBoxesAfter:entry.textBoxesBefore});
      canvasAgent.latestChange=null;requestRender();canvasAgentSyncState();return{ok:true,revertedChangeId:latest.changeId,previousRevision,revision:state.userRevision};
    }finally{finish();}
  }
