// Making things.
  function canvasAgentMutationState() {
    // A region-only lasso holds context, not extracted ink or an Undo transaction.
    // Gesture and draft transactions still own pending snapshots until settled.
    const blockers=[], persistent=[],objectLocks=[];
    for (const [key,active] of [["drawing",state.drawing],["selection-gesture",state.selectionGesture||state.selection?.phase==="lasso"],
      ["image-gesture",state.imageGesture],
      ["widget-gesture",state.widgetGesture],["animation-gesture",state.animationGesture]]) if(active)blockers.push(key);
    if(state.selection&&!state.selection.regionOnly&&state.selection.phase!=="lasso"){blockers.push("selection-edit");persistent.push("selection-edit");}
    for(const [kind,edit,items] of [["image",state.imageEdit,state.images],["widget",state.widgetEdit,state.widgets],["animation",state.animationEdit,state.animations]]){
      const item=edit&&items.find(item=>item.id===edit.id);
      if(item&&(edit.changed||["x","y","w","h","contentW","contentH"].some(key=>key in edit.before&&item[key]!==edit.before[key])))objectLocks.push({objectId:edit.id,reason:`${kind}-edit`});
    }
    for(const editor of state.textEditors.values())if(editor.sourceTextBoxId)objectLocks.push({objectId:editor.sourceTextBoxId,reason:"text-draft"});
    const signature=JSON.stringify({blockers,objectLocks}), previous=canvasAgent.mutationObservation;
    if(!previous || previous.signature!==signature)canvasAgent.mutationObservation={signature,revision:(previous?.revision||0)+1};
    return {revision:canvasAgent.mutationObservation.revision,blockers,objectLocks,transient:blockers.length>0&&!persistent.length};
  }
  function canvasAgentMutationIdle(execution,objectIds=[]) {
    canvasAgentAssertToolExecution(execution);
    const source=execution?.assistContext?.owner?.inputTarget;
    if(source?.variant&&objectIds.includes(source.widget.id))throw canvasAgentToolError("READ_ONLY_SOURCE","This action creates a separate Widget. Preserve the source Widget unchanged.");
    const mutationState=canvasAgentMutationState();
    if(mutationState.blockers.length)throw canvasAgentToolError("CANVAS_BUSY",
      `Canvas changes are waiting for the active edit: ${mutationState.blockers.join(", ")}.`,
      {mutationGuard:"canvas-edit",mutationState,retry:mutationState.transient?"after_gesture":"after_state_change"});
    const locked=mutationState.objectLocks.filter(lock=>objectIds.includes(lock.objectId));
    if(locked.length)throw canvasAgentToolError("OBJECT_EDIT_CONFLICT","The requested object has an unfinished user edit. Other objects and new content remain writable.",{objectLocks:locked,retry:"after_object_edit",mutationState});
  }
  function canvasAgentBeginMutation(execution,objectIds=[]) {
    // Call only at a synchronous commit boundary, after asynchronous preparation.
    canvasAgentMutationIdle(execution,objectIds);
    const suspended=[];
    for(const [editKey,field,kind,snapshot] of [["widgetEdit","widgetHistoryBefore","widgets",serializedWidgets],["imageEdit","imageHistoryBefore","images",imageHistoryState],["animationEdit","animationHistoryBefore","animations",serializedAnimations]]){
      const edit=state[editKey];if(!edit)continue;
      const dirty=edit.changed||state[kind].some(item=>item.id===edit.id&&["x","y","w","h","contentW","contentH"].some(key=>key in edit.before&&item[key]!==edit.before[key]));
      const before=state[field]||(dirty?snapshot().map(item=>item.id===edit.id?{...item,...edit.before}:item):null);
      suspended.push({editKey,edit,field,kind,before,dirty});state[field]=null;
    }
    save();
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    const previous=state.agentMutationHistory,transaction={entries:[]};state.agentMutationHistory=transaction;
    return ()=>{
      state.agentMutationHistory=previous;
      if (execution && transaction.entries.length) execution.canvasWritten = true;
      for(const pending of suspended){
        if(state[pending.editKey]!==pending.edit)continue;
        let before=pending.before;
        for(const entry of transaction.entries){
          const ids=entry.objectScope?.[pending.kind]||[];
          if(before&&ids.length)before=canvasHistoryMergeObjects(before,entry[pending.kind+"After"],ids);
          if(ids.includes(pending.edit.id)){
            const item=state[pending.kind].find(item=>item.id===pending.edit.id);
            if(item){for(const key of Object.keys(pending.edit.before))if(key in item)pending.edit.before[key]=item[key];pending.edit.beforeIndex=state[pending.kind].indexOf(item);}
            else {state[pending.editKey]=null;const selected="selected"+pending.kind.slice(0,1).toUpperCase()+pending.kind.slice(1,-1)+"Id";state[selected]=null;}
          }
        }
        if(state[pending.editKey]){
          state[pending.field]=pending.dirty?before:null;
          if(pending.dirty)pending.edit.changed=true;
          pending.edit.beforeFrontCanvasObjectKind=state.frontCanvasObjectKind;
          pending.edit.beforeFrontPlacedCanvasObjectKind=state.frontPlacedCanvasObjectKind;
        }
      }
      updateHistoryButtons();
    };
  }
  function canvasAgentFinite(value,name) {
    const number = Number(value);
    if (!Number.isFinite(number)) throw canvasAgentToolError("INVALID_ARGUMENT",`${name} must be a finite number.`);
    return number;
  }
  function canvasAgentPlacementBox(width,height,placement,reserved=[],execution=null) {
    // A preplanned absolute slot needs no second global occupancy scan.
    if(placement?.mode === "absolute"){
      const w=Math.max(1,Math.min(SIZE,width)),h=Math.max(1,Math.min(SIZE,height));
      return {x:Math.max(0,Math.min(SIZE-w,canvasAgentFinite(placement.x,"placement.x"))),y:Math.max(0,Math.min(SIZE-h,canvasAgentFinite(placement.y,"placement.y"))),w,h,placement:"absolute",crowded:false};
    }
    if(execution?.assistContext && placement?.mode!=="relative") {
      canvasAgentAssertToolExecution(execution);
      const doc=canvasDocumentsCurrent(),plan=canvasDocumentsPlace(doc,width,height,null,null,true,execution,reserved);
      return {x:plan.placement.x,y:plan.placement.y,w:width,h:height,placement:"auto:source",crowded:false,sourcePlacement:plan.sourcePlacement,offViewport:plan.sourcePlacement?.inViewport===false};
    }
    const visible=viewportRect() || {x:SIZE/2-800,y:SIZE/2-600,w:1600,h:1200}, gap=Math.max(24,Math.min(400,Number(placement?.gap)||Math.max(40,24/state.scale))),
      nonObjectBounds=[visibleInkBounds({x:0,y:0,w:SIZE,h:SIZE}),animationBounds()].filter(Boolean),
      w=Math.max(1,Math.min(SIZE,width)),h=Math.max(1,Math.min(SIZE,height)), occupied=[...canvasAgentAllObjects().map(item=>canvasAgentInternalRect(item.box)),...nonObjectBounds,...reserved],
      clamp=(candidate)=>({x:Math.max(0,Math.min(SIZE-w,candidate.x)),y:Math.max(0,Math.min(SIZE-h,candidate.y)),w,h}),
      clear=(candidate)=>!occupied.some(box=>intersection({x:candidate.x-gap,y:candidate.y-gap,w:candidate.w+gap*2,h:candidate.h+gap*2},box));
    if (placement?.mode === "relative") {
      const anchor=canvasAgentObject(String(placement.anchorObjectId || ""));
      if (!anchor) throw canvasAgentToolError("ANCHOR_NOT_FOUND","Relative placement anchor was not found.",{anchorObjectId:placement.anchorObjectId});
      const box=canvasAgentBox(anchor), relation=["left","above","below"].includes(placement.relation)?placement.relation:"right", align=["start","end"].includes(placement.align)?placement.align:"center";
      let x=relation === "right" ? box.x+box.w+gap : relation === "left" ? box.x-w-gap : align === "start" ? box.x : align === "end" ? box.x+box.w-w : box.x+(box.w-w)/2,
        y=relation === "below" ? box.y+box.h+gap : relation === "above" ? box.y-h-gap : align === "start" ? box.y : align === "end" ? box.y+box.h-h : box.y+(box.h-h)/2,
        candidate=clamp({x,y});
      if (clear(candidate)) return {...candidate,placement:`relative:${relation}`,crowded:false};
    }
    const stage={x:Math.max(0,visible.x),y:Math.max(0,visible.y),w:Math.min(SIZE-visible.x,visible.w),h:Math.min(SIZE-visible.y,visible.h)}, center={x:stage.x+stage.w/2,y:stage.y+stage.h/2},autoAlign=["start","center","end"].includes(placement?.align)?placement.align:null,
      candidateDistance=candidate=>autoAlign==="start"?Math.hypot(candidate.x-stage.x,candidate.y-stage.y):autoAlign==="end"?Math.hypot(candidate.x+candidate.w-(stage.x+stage.w),candidate.y+candidate.h-(stage.y+stage.h)):Math.hypot(candidate.x+candidate.w/2-center.x,candidate.y+candidate.h/2-center.y),
      rankCandidates=(a,b)=>autoAlign?candidateDistance(a)-candidateDistance(b)||a.y-b.y||a.x-b.x:a.y-b.y||a.x-b.x,
      candidates=[],seen=new Set(),add=(x,y)=>{const candidate=clamp({x,y}),key=`${Math.round(candidate.x)}:${Math.round(candidate.y)}`;if(candidate.x<stage.x||candidate.y<stage.y||candidate.x+w>stage.x+stage.w||candidate.y+h>stage.y+stage.h||seen.has(key))return;seen.add(key);candidates.push(candidate);};
    add(stage.x,stage.y);add(stage.x+stage.w-w,stage.y);add(stage.x,stage.y+stage.h-h);add(stage.x+stage.w-w,stage.y+stage.h-h);add(stage.x+(stage.w-w)/2,stage.y+(stage.h-h)/2);
    for(const box of occupied){add(box.x+box.w+gap,box.y);add(box.x-w-gap,box.y);add(box.x,box.y+box.h+gap);add(box.x,box.y-h-gap);add(box.x+box.w+gap,box.y+(box.h-h)/2);add(box.x+(box.w-w)/2,box.y+box.h+gap);}
    candidates.sort(rankCandidates);
    for(const candidate of candidates)if(clear(candidate))return {...candidate,placement:"auto",crowded:false};
    const xs=[stage.x,stage.x+stage.w-w,...occupied.flatMap(box=>[box.x+box.w+gap,box.x-w-gap])].filter(x=>x>=stage.x&&x+w<=stage.x+stage.w).sort((a,b)=>a-b).slice(0,96),
      ys=[stage.y,stage.y+stage.h-h,...occupied.flatMap(box=>[box.y+box.h+gap,box.y-h-gap])].filter(y=>y>=stage.y&&y+h<=stage.y+stage.h).sort((a,b)=>a-b).slice(0,96);
    const gridCandidates=[];for(const y of ys)for(const x of xs)gridCandidates.push(clamp({x,y}));gridCandidates.sort(rankCandidates);
    for(const candidate of gridCandidates)if(clear(candidate))return {...candidate,placement:"auto",crowded:false};
    const canvasCandidates=[],canvasSeen=new Set(),addCanvas=(x,y)=>{const candidate=clamp({x,y}),key=`${Math.round(candidate.x)}:${Math.round(candidate.y)}`;if(canvasSeen.has(key))return;canvasSeen.add(key);canvasCandidates.push(candidate);},content=canvasAgentContentBounds();
    addCanvas(center.x-w/2,center.y-h/2);addCanvas(0,0);addCanvas(SIZE-w,0);addCanvas(0,SIZE-h);addCanvas(SIZE-w,SIZE-h);
    for(const box of [...(content?[content]:[]),...occupied]){
      for(const alignX of [box.x,box.x+(box.w-w)/2,box.x+box.w-w]){addCanvas(alignX,box.y-h-gap);addCanvas(alignX,box.y+box.h+gap);}
      for(const alignY of [box.y,box.y+(box.h-h)/2,box.y+box.h-h]){addCanvas(box.x-w-gap,alignY);addCanvas(box.x+box.w+gap,alignY);}
    }
    const fullXs=[0,SIZE-w,center.x-w/2,...occupied.flatMap(box=>[box.x-w-gap,box.x+box.w+gap])].map(x=>clamp({x,y:0}).x).filter((x,index,array)=>array.indexOf(x)===index).slice(0,128),
      fullYs=[0,SIZE-h,center.y-h/2,...occupied.flatMap(box=>[box.y-h-gap,box.y+box.h+gap])].map(y=>clamp({x:0,y}).y).filter((y,index,array)=>array.indexOf(y)===index).slice(0,128);
    for(const y of fullYs)for(const x of fullXs)addCanvas(x,y);
    canvasCandidates.sort(autoAlign?rankCandidates:(a,b)=>Math.hypot(a.x+a.w/2-center.x,a.y+a.h/2-center.y)-Math.hypot(b.x+b.w/2-center.x,b.y+b.h/2-center.y)||a.y-b.y||a.x-b.x);
    for(const candidate of canvasCandidates)if(clear(candidate))return {...candidate,placement:"auto:canvas",crowded:false,offViewport:!(candidate.x>=visible.x&&candidate.y>=visible.y&&candidate.x+w<=visible.x+visible.w&&candidate.y+h<=visible.y+visible.h)};
    return {...clamp({x:center.x-w/2,y:center.y-h/2}),placement:"auto",crowded:true,offViewport:w>visible.w||h>visible.h};
  }

  function canvasAgentPlanWidget(value) {
    value=value||{};
    const width=Math.max(300,Math.min(SIZE,Number(value.width)||1200)),height=Math.max(200,Math.min(SIZE,Number(value.height)||800)),placed=canvasAgentPlacementBox(width,height,value.placement),box={x:placed.x,y:placed.y,w:placed.w,h:placed.h},frame=canvasAgentFramePlan(box,48),scale=frame.scale,allObjects=canvasAgentAllObjects(),
      sourceTarget=screenPx=>Number((screenPx/Math.max(.03,scale)).toFixed(1)),sourceValue=(name,fallback)=>Number.isFinite(Number(value[name]))?Number(value[name]):fallback,
      bodyPx=sourceValue("bodyPx",18),captionPx=sourceValue("captionPx",15),titlePx=sourceValue("titlePx",52),screenValue=sourcePx=>Number((sourcePx*scale).toFixed(1)),
      capturePadding=Math.max(40,Math.min(240,Math.round(Math.max(width,height)*.06))),capture={x:Math.max(0,box.x-capturePadding),y:Math.max(0,box.y-capturePadding)},nearbyRegion={x:box.x-width*.25,y:box.y-height*.25,w:width*1.5,h:height*1.5},nearby=allObjects.filter(object=>intersection(canvasAgentInternalRect(object.box),nearbyRegion)).map(object=>({id:object.id,kind:object.kind,box:object.box})),overlaps=allObjects.filter(object=>intersection(canvasAgentInternalRect(object.box),box)).map(object=>object.id),inkBounds=visibleInkBounds({x:0,y:0,w:SIZE,h:SIZE}),motionBounds=animationBounds();
    capture.width=Math.min(SIZE-capture.x,width+capturePadding*2);capture.height=Math.min(SIZE-capture.y,height+capturePadding*2);
    return {
      requested:{width,height,typography:{bodyPx,captionPx,titlePx}},
      proposed:{box:canvasAgentExternalRect(box),createPlacement:{mode:"absolute",x:box.x,y:box.y},placement:placed.placement,crowded:Boolean(placed.crowded),offViewport:Boolean(placed.offViewport),overlappingObjectIds:overlaps},
      context:{canvasContentBounds:canvasAgentExternalRect(canvasAgentContentBounds()),currentViewport:canvasAgentExternalRect(viewportRect()),nearbyObjects:nearby,inkBounds:canvasAgentExternalRect(inkBounds),animationBounds:canvasAgentExternalRect(motionBounds)},
      focusedView:{padding:48,unobscuredScreenStage:{x:frame.stage.x,y:frame.stage.y,width:frame.stage.w,height:frame.stage.h},scale:Number(scale.toFixed(4)),displayedSize:{width:Number((width*scale).toFixed(1)),height:Number((height*scale).toFixed(1))}},
      sizeAssessment:{fitsLogicalCanvas:box.x>=0&&box.y>=0&&box.x+width<=SIZE&&box.y+height<=SIZE,fitsUnobscuredStageAt100Percent:scale>=1,unobscuredBoxAt100Percent:{width:Math.max(1,Math.round(frame.stage.w-96)),height:Math.max(1,Math.round(frame.stage.h-96))},guidance:"Choose width and height from semantic density. If a readable document needs more height, use empty Canvas space and pan the Canvas; do not shrink meaningful text merely to force all content into one screen."},
      typography:{basis:"Estimated screen px after the proposed Widget is automatically focused; verify the rendered Widget with diagnostics and a viewport capture.",screenPerSourcePx:Number(scale.toFixed(4)),predicted:{bodyPx:screenValue(bodyPx),captionPx:screenValue(captionPx),titlePx:screenValue(titlePx)},targets:{comfortableBodyPx:CANVAS_AGENT_COMFORT_BODY_PX,preferredBodyMinimumPx:CANVAS_AGENT_PREFERRED_BODY_MIN_PX,compactSupportingTextMinimumPx:CANVAS_AGENT_COMPACT_TEXT_MIN_PX},sourcePxTargetsAtFocusedView:{comfortableBody:sourceTarget(CANVAS_AGENT_COMFORT_BODY_PX),preferredMinimumBody:sourceTarget(CANVAS_AGENT_PREFERRED_BODY_MIN_PX),compactSupportingText:sourceTarget(CANVAS_AGENT_COMPACT_TEXT_MIN_PX)},readableAtFocusedView:screenValue(bodyPx)>=CANVAS_AGENT_PREFERRED_BODY_MIN_PX},
      suggestedCapture:{target:"region",region:capture,quality:"basic",coordinates:"grid"},
      note:"A complete-Canvas overview validates composition but may intentionally render text very small. Judge local typography from the focused viewport estimate and post-render viewport/detail evidence, not from the whole-Canvas thumbnail alone.",
    };
  }
  function canvasAgentRecordChange(changeId,historyEntry,execution=null) {
    canvasAgent.latestChange=historyEntry ? {changeId:String(changeId || ""),revision:state.userRevision,historyEntry} : null;
    if (historyEntry && execution) execution.canvasWritten = true;
  }
  function canvasAgentWidgetPluginAllowed(pluginId,widgetType) {
    if(widgetType==="diagram_source")return pluginId==="flowchart"&&pluginEnabled("flowchart")&&pluginManifests.has("flowchart");
    const definition=PLUGIN_DEFINITIONS.find(plugin=>plugin.id===pluginId),canvasAgentPlugin=pluginId==="general"||pluginId==="flowchart"||definition?.builtIn===false;
    return canvasAgentPlugin&&pluginEnabled(pluginId)&&pluginManifests.has(pluginId);
  }
  async function canvasAgentPrepareCreateItems(items,execution=null) {
    if (!Array.isArray(items)||!items.length||items.length>24) throw canvasAgentToolError("INVALID_BATCH","Provide between 1 and 24 create items.");
    // Note cards arrive as a note source; PenEcho renders the card Widget.
    items=items.map(item=>{
      if(item?.type!=="note")return item;
      try{return noteCardCreateItem(item,"agent");}
      catch(error){throw canvasAgentToolError("INVALID_NOTE_CARD",String(error?.message||error));}
    });
    const requested={widget:items.filter(item=>item?.type === "widget").length,text:items.filter(item=>item?.type === "text").length,image:items.filter(item=>["image","plot"].includes(item?.type)).length};
    if(state.widgets.length+requested.widget>MAX_VISIBLE_WIDGETS||state.textBoxes.length+requested.text>MAX_VISIBLE_TEXT_BOXES||state.images.length+requested.image>MAX_VISIBLE_IMAGES)throw canvasAgentToolError("OBJECT_LIMIT","This Canvas is full. Continue on a new Canvas, or remove unused objects first.",{requested});
    if (!state.pluginCatalogLoaded) await loadPluginDocuments();
    const visible=viewportRect() || {x:SIZE/2-800,y:SIZE/2-600,w:1600,h:1200}, prepared=[],reserved=[];
    for (const raw of items) {
      const type=String(raw?.type || "");
      if (type === "text") {
        const fontSize=Number.isFinite(Number(raw.fontSize))?Number(raw.fontSize):(execution?.assistContext?20/(execution.assistContext.scale||1):38),maxWidth=Number.isFinite(Number(raw.maxWidth))?Number(raw.maxWidth):Math.max(fontSize*3,Math.min(900,visible.w*.65));
        const record=await renderedTextBoxRecord({text:String(raw.text||""),x:0,y:0,fontSize,maxWidth,fontFamily:state.aiFont,color:typeof raw.color === "string"?raw.color:state.inkColor});
        if(!record)throw canvasAgentToolError("INVALID_TEXT","Text content or geometry was rejected.");
        const placed=canvasAgentPlacementBox(record.w,record.h,raw.placement,reserved,execution);record.x=Math.round(placed.x);record.y=Math.round(placed.y);reserved.push(canvasAgentBox({kind:"text",item:record}));prepared.push({type,kind:"text",record,placed});
      } else if (type === "widget") {
        const widgetType=String(raw.widgetType||"");
        if(!["html_widget","diagram_source"].includes(widgetType))throw canvasAgentToolError("CAPABILITY_UNAVAILABLE",`Widget type ${widgetType||"(missing)"} is unavailable to PenEcho Agent.`);
        const pluginId=String(raw.pluginId || (widgetType === "diagram_source"?"flowchart":"general")),frameworkVersion=String(raw.frameworkVersion||"").trim();
        if(widgetType === "diagram_source"||pluginId === "flowchart"||frameworkVersion.startsWith("penecho-professional-diagrams"))throw canvasAgentToolError("CAPABILITY_UNAVAILABLE","PenEcho Agent may edit an existing Professional Diagram, but it cannot create a new Professional Diagram.");
        if(!canvasAgentWidgetPluginAllowed(pluginId,widgetType))throw canvasAgentToolError("CAPABILITY_UNAVAILABLE",`Plugin ${pluginId} is unavailable, disabled, or not available to PenEcho Agent.`);
        const width=Math.max(execution?.widgetContentViewport?1:300,Math.min(SIZE,Number(raw.width)||Math.max(600,Math.min(1200,visible.w*.7)))),height=Math.max(execution?.widgetContentViewport?1:200,Math.min(SIZE,Number(raw.height)||Math.max(400,Math.min(800,visible.h*.7)))),placed=canvasAgentPlacementBox(width,height,raw.placement,reserved,execution),
          record=widgetRecord({tool:widgetType,widgetType,pluginId,x:placed.x,y:placed.y,w:width,h:height,contentW:execution?.widgetContentViewport?.width??width,contentH:execution?.widgetContentViewport?.height??height,title:String(raw.title||"Canvas widget"),refreshSeconds:Number.isFinite(Number(raw.refreshSeconds))?Number(raw.refreshSeconds):0,html:typeof raw.html === "string"?raw.html:"",source:typeof raw.source === "string"?raw.source:"",sourceFormat:raw.sourceFormat,diagramKind:raw.diagramKind,frameworkVersion:raw.frameworkVersion,copyText:raw.copyText,copyLabel:raw.copyLabel});
        if(!record)throw canvasAgentToolError("INVALID_WIDGET","Widget content or geometry was rejected. Read the plugin capability contract and retry.");
        reserved.push(canvasAgentBox({kind:"widget",item:record}));prepared.push({type,kind:"widget",record,placed});
      } else if (type === "image") {
        const match=/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(raw._imageDataUrl||""));
        if(!match)throw canvasAgentToolError("ATTACHMENT_UNAVAILABLE","Image attachment bytes were not provided by the trusted host.");
        const bytes=Uint8Array.from(atob(match[2]),character=>character.charCodeAt(0)), imported=await prepareImportedImage(new File([bytes],String(raw._imageName||"image"),{type:match[1]})), naturalRatio=imported.naturalW/imported.naturalH;
        let width=Number(raw.width),height=Number(raw.height);
        if(!Number.isFinite(width)&&!Number.isFinite(height)){const fit=importedImagePlacement(imported.naturalW,imported.naturalH);width=fit.w;height=fit.h;}
        else if(!Number.isFinite(width))width=height*naturalRatio;else if(!Number.isFinite(height))height=width/naturalRatio;
        width=Math.max(80,Math.min(SIZE,width));height=Math.max(80,Math.min(SIZE,height));const placed=canvasAgentPlacementBox(width,height,raw.placement,reserved,execution),record=imageRecord({...imported,x:placed.x,y:placed.y,w:width,h:height,sourceName:String(raw._imageName||"")});
        if(!record)throw canvasAgentToolError("INVALID_IMAGE","Image content or geometry was rejected.");
        reserved.push(canvasAgentBox({kind:"image",item:record}));prepared.push({type,kind:"image",record,placed});
      } else if (type === "plot") {
        const expression=String(raw.expression||"").trim(),preparedPlot=await plotObjectImage({expression,w:Math.max(240,Math.min(2400,Number(raw.width)||900)),h:Math.max(200,Math.min(1800,Number(raw.height)||650)),color:typeof raw.color === "string"?raw.color:state.inkColor,title:String(raw.title||raw.expression||"")}),
          width=preparedPlot.logicalWidth,height=preparedPlot.logicalHeight,placed=canvasAgentPlacementBox(width,height,raw.placement,reserved,execution),record=imageRecord({image:preparedPlot.image,blob:preparedPlot.blob,x:placed.x,y:placed.y,w:width,h:height,naturalW:preparedPlot.image.width,naturalH:preparedPlot.image.height,sourceName:"",plotExpression:expression});
        if(!record)throw canvasAgentToolError("INVALID_PLOT","Function plot content or geometry was rejected.");
        reserved.push(canvasAgentBox({kind:"image",item:record}));prepared.push({type,kind:"image",record,placed});
      } else if (["formula","drawing"].includes(type)) {
        let image,x=0,y=0;
        if(type === "formula")image=await formulaImage(String(raw.latex||""),Number(raw.fontSize)||64,typeof raw.color === "string"?raw.color:state.inkColor);
        else {const normalized=DRAW?.normalize({...raw.drawing,tool:"draw"},SIZE),made=normalized?DRAW.render(normalized,offscreen,typeof raw.color === "string"?raw.color:state.inkColor):null;if(made){image=made.image;x=made.x;y=made.y;}}
        if(!image)throw canvasAgentToolError("INVALID_INK_CONTENT",`${type} could not be rendered.`);
        const width=image.logicalWidth||image.width,height=image.logicalHeight||image.height,placed=raw.placement?canvasAgentPlacementBox(width,height,raw.placement,reserved,execution):canvasAgentPlacementBox(width,height,type==="formula"&&execution?.assistContext?null:{mode:"absolute",x,y},reserved,execution);
        reserved.push({x:placed.x,y:placed.y,w:width,h:height});prepared.push({type,kind:"ink",image,x:placed.x,y:placed.y,w:width,h:height,placed});
      } else throw canvasAgentToolError("UNSUPPORTED_CREATE_TYPE",`Unsupported create type: ${type || "(missing type)"}.`);
    }
    return prepared;
  }
  async function canvasAgentCreate(args,execution) {
    canvasAgentAssertRevision(args.baseRevision);canvasAgentMutationIdle(execution);const prepared=await canvasAgentPrepareCreateItems(args.items,execution);canvasAgentAssertRevision(args.baseRevision);canvasAgentAssertToolExecution(execution);const restoreMutation=canvasAgentBeginMutation(execution,[]);try {save();
    const kinds=new Set(prepared.map(item=>item.kind));if(kinds.has("widget"))state.widgetHistoryBefore=serializedWidgets();if(kinds.has("text"))state.textBoxHistoryBefore=textBoxHistoryState();if(kinds.has("image"))state.imageHistoryBefore=imageHistoryState();
    const receipts=[];
    for(const item of prepared){
      if(item.kind === "widget"){state.widgets.push(item.record);mountWidget(item.record);receipts.push({type:item.type,status:"created",objectId:item.record.id,box:canvasAgentExternalRect(canvasAgentBox({kind:"widget",item:item.record})),placement:item.placed.placement,crowded:item.placed.crowded,offViewport:Boolean(item.placed.offViewport),sourcePlacement:mcpSourcePlacement(execution?.assistContext,{x:item.record?.x??item.x,y:item.record?.y??item.y,w:item.record?.w??item.w,h:item.record?.h??item.h},32/(execution?.assistContext?.scale||state.scale))});}
      else if(item.kind === "text"){state.textBoxes.push(item.record);receipts.push({type:item.type,status:"created",objectId:item.record.id,box:canvasAgentExternalRect(canvasAgentBox({kind:"text",item:item.record})),placement:item.placed.placement,crowded:item.placed.crowded,offViewport:Boolean(item.placed.offViewport),sourcePlacement:mcpSourcePlacement(execution?.assistContext,{x:item.record?.x??item.x,y:item.record?.y??item.y,w:item.record?.w??item.w,h:item.record?.h??item.h},32/(execution?.assistContext?.scale||state.scale))});}
      else if(item.kind === "image"){state.images.push(item.record);receipts.push({type:item.type,status:"created",objectId:item.record.id,box:canvasAgentExternalRect(canvasAgentBox({kind:"image",item:item.record})),placement:item.placed.placement,crowded:item.placed.crowded,offViewport:Boolean(item.placed.offViewport),sourcePlacement:mcpSourcePlacement(execution?.assistContext,{x:item.record?.x??item.x,y:item.record?.y??item.y,w:item.record?.w??item.w,h:item.record?.h??item.h},32/(execution?.assistContext?.scale||state.scale))});}
      else {blitSized(item.image,item.x,item.y,item.w,item.h);receipts.push({type:item.type,status:"created",region:{x:item.x,y:item.y,width:item.w,height:item.h},placement:item.placed.placement,crowded:item.placed.crowded,offViewport:Boolean(item.placed.offViewport),sourcePlacement:mcpSourcePlacement(execution?.assistContext,{x:item.record?.x??item.x,y:item.record?.y??item.y,w:item.record?.w??item.w,h:item.record?.h??item.h},32/(execution?.assistContext?.scale||state.scale))});}
    }
    state.userRevision++;const entry=save(),changeId=String(args._changeId||canvasClientId());canvasAgentRecordChange(changeId,entry,execution);
    for (const item of prepared) if (item.kind === "widget") item.record.autoContentHeight = {
      start:widgetLayout(item.record), html:item.record.html, historyEntry:entry, documentReady:false,
      defaultContentHeight:mcpPresentationSize({}).contentHeight || item.record.contentH,
    };
    const singleWidget=prepared.length===1&&prepared[0].kind==="widget"?prepared[0]:null,viewResult=singleWidget&&!execution?.preserveView?canvasAgentFrameRegion(canvasAgentBox({kind:"widget",item:singleWidget.record}),48):null;
    if(!viewResult){requestRender();canvasAgentSyncState();}
    return{ok:true,previousRevision:args.baseRevision,revision:state.userRevision,changeId,receipts,...(viewResult?{viewport:viewResult.viewport}:{}),summary:String(args.summary||"")};
    }finally{restoreMutation();}
  }
  async function canvasAgentVisualExplainerCreate(args,execution) {
    const item=visualExplainerWidgetItem(args.plan,{title:args.title,width:args.width,height:args.height,placement:args.placement}),
      result=await canvasAgentCreate({baseRevision:args.baseRevision,items:[item],summary:args.summary,_changeId:args._changeId},execution),
      objectId=result.receipts?.[0]?.objectId,object=objectId?canvasAgentObject(objectId):null,
      diagnostics=object?.kind === "widget"?await visualExplainerWaitForDiagnostics(object.item):null;
    canvasAgentAssertToolExecution(execution);
    return {...result,visualExplainer:{objectId,frameworkVersion:VISUAL_EXPLAINER_FRAMEWORK_VERSION,diagnostics}};
  }
  async function canvasAgentVisualExplainerUpdate(args,execution) {
    canvasAgentAssertRevision(args.baseRevision);canvasAgentMutationIdle(execution);
    const object=canvasAgentObject(String(args.objectId||""));
    if(!object||object.kind!=="widget")throw canvasAgentToolError("OBJECT_NOT_FOUND","Visual Explainer Widget was not found.",{objectId:args.objectId});
    if(object.item.widgetType!=="html_widget"||object.item.pluginId!=="general"||object.item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT)throw canvasAgentToolError("KIND_MISMATCH","The target is not a PenEcho Visual Explainer Widget.",{objectId:args.objectId});
    const previousDiagnostics=object.item.visualDiagnostics?structuredClone(object.item.visualDiagnostics):await visualExplainerWaitForDiagnostics(object.item,1200),
      generated=visualExplainerWidgetItem(args.plan,{title:args.title||object.item.title}),currentEdit=widgetEditContext(object.item,"agent"),expectedHash=await canvasAgentHash(currentEdit),
      command={tool:"html_widget",widgetType:"html_widget",pluginId:"general",title:generated.title,refreshSeconds:0,html:generated.html,sourceFormat:generated.sourceFormat,frameworkVersion:generated.frameworkVersion,copyText:generated.copyText,copyLabel:generated.copyLabel,x:object.item.x,y:object.item.y,w:object.item.w,h:object.item.h};
    canvasAgentAssertToolExecution(execution);
    const result=await canvasAgentReplaceWidget({objectId:object.item.id,baseRevision:args.baseRevision,expectedHash,changeId:args._changeId,command},execution),updated=canvasAgentObject(object.item.id),
      diagnostics=updated?.kind === "widget"?await visualExplainerWaitForDiagnostics(updated.item):null;
    canvasAgentAssertToolExecution(execution);
    return {...result,summary:String(args.summary||""),visualExplainer:{objectId:object.item.id,frameworkVersion:VISUAL_EXPLAINER_FRAMEWORK_VERSION,previousDiagnostics,diagnostics}};
  }
