// Changing a Canvas that is not on the screen.
  async function canvasDocumentsBackground(doc,name,args,execution) {
    const session=mcpRuntime.sessions.get(args.sessionId),item=doc.stored.item;
    if(!session||session.closed)throw canvasDocumentsError("SESSION_EXPIRED","Reconnect this Canvas session and retry.");
    if(name==="mcp_read_feedback") {
      const after=Math.max(session.feedbackStart,args.after??session.feedbackStart);if(after>doc.feedbackSequence)throw canvasDocumentsError("INVALID_CURSOR","Read feedback with the last cursor from this Canvas.");
      const pending=doc.feedback.filter(e=>e.cursor>after),entries=pending.slice(0,args.limit||20);
      if(entries.length&&args.capture!==false)throw canvasDocumentsError("CANVAS_NOT_VISIBLE","Feedback is retained. Show this Canvas to capture it, or retry with capture:false and read its files.",{documentId:doc.id,retryable:true});
      return {sessionId:session.sessionId,after,nextCursor:entries.at(-1)?.cursor||after,latestCursor:doc.feedbackSequence,hasMore:pending.length>entries.length,truncated:after<(doc.feedback[0]?.cursor||doc.feedbackSequence+1)-1,entries};
    }
    if(name==="mcp_inspect_session")return {sessionId:session.sessionId,boardObjectId:session.boardObjectId,...mcpProgressData(session),revision:doc.revision,visible:false,artifacts:[...session.artifacts].map(([artifactId,a])=>({artifactId,...a,bounds:canvasDocumentsObject(doc,a.objectId)?canvasDocumentsBounds(canvasDocumentsObject(doc,a.objectId)):null}))};
    if(name.startsWith("mcp_capture_"))throw canvasDocumentsError("CANVAS_NOT_VISIBLE","The content is applied in its Canvas. Show that Canvas and retry capture; no need to recreate it.",{documentId:doc.id,retryable:true,applied:true});
    if(name==="mcp_update_session"||name==="mcp_close_session") {
      const board=canvasDocumentsObject(doc,session.boardObjectId);
      for(const key of ["title","status","summary","steps"])if(args[key]!==undefined)session[key]=args[key];
      if(args.events){const events=new Map(session.events.map(e=>[e.id,e]));args.events.forEach(e=>events.set(e.id,e));session.events=[...events.values()].slice(-40);}
      if(name==="mcp_close_session"){session.status="done";session.closed=true;}
      if(board){board.item.html=mcpBoardHtml(session);board.item.title=session.title;}
      session.updatedAt=Date.now();
      if(board)canvasDocumentsChanged(doc,"progress",session.boardObjectId);
      else{doc.unseen++;canvasDocumentsSyncExtension(doc);canvasDocumentsRender();}
      return name==="mcp_close_session"?{closed:true,retainedOnCanvas:true}:{sessionId:session.sessionId,revision:doc.revision,applied:true,visible:false};
    }
    if(name==="mcp_present_widget") {
      const previous=session.artifacts.get(args.artifactId),object=previous?canvasDocumentsObject(doc,previous.objectId):null;
      if(previous&&!object)throw canvasDocumentsError("OBJECT_REMOVED","The user removed this artifact. Use a new artifact ID.");
      if(object&&object.kind!=="widget")throw canvasDocumentsError("KIND_MISMATCH","Use a new artifact ID for this Widget.");
      let widget=object?.item;
      if(!widget)canvasDocumentsCapacity(doc,"widget");
      const presentation=mcpPresentation(args,previous),size=mcpPresentationSize(args,doc);
      const plan=widget?null:canvasDocumentsPlace(doc,size.width,size.height,session,presentation);
      const record=canvasDocumentsWidgetRecord({id:widget?.id||canvasDocumentsObjectId(doc,"widget"),widgetType:"html_widget",pluginId:"general",...mcpWidgetSource(args),title:args.title,x:widget?.x??plan.placement.x,y:widget?.y??plan.placement.y,w:widget?.w||size.width,h:widget?.h||size.height,contentW:widget?.contentW||size.contentWidth||size.width,contentH:widget?.contentH||size.contentHeight||size.height,fitContent:widget?.fitContent,fitContentAxes:widget?.fitContentAxes,refreshSeconds:0});
      if(!record)throw canvasDocumentsError("INVALID_WIDGET","Widget source is invalid. Correct it and retry.");
      canvasAgentAssertToolExecution(execution);canvasDocumentsBeginEdit(doc);
      if(widget)Object.assign(widget,record);else{widget=record;item.widgets.push(widget);session.layout=plan.layout;}
      session.artifacts.set(args.artifactId,{objectId:widget.id,title:args.title,presentation});canvasDocumentsEndEdit(doc,"widget",widget.id);
      return {artifactId:args.artifactId,objectId:widget.id,revision:doc.revision,feedbackCursor:doc.feedbackSequence,visible:false,presentation,viewport:{width:widget.contentW,height:widget.contentH}};
    }
    if(name==="mcp_draw"||name==="mcp_plot")return canvasDocumentsBackgroundPrimitives(doc,session,args,name==="mcp_plot"?"plot":"drawing",execution);
    throw canvasDocumentsError("UNSUPPORTED_OPERATION",`Unsupported Canvas operation: ${name}`);
  }
  async function canvasDocumentsBackgroundPrimitives(doc,session,args,kind,execution) {
    const previous=session.artifacts.get(args.artifactId),old=new Map(previous?.elements||[]),prepared=[],worldPerPixel=previous?(previous.worldPerPixel||1):1/mcpPresentationViewport(doc).scale;
    if(previous&&previous.kind!==kind)throw canvasDocumentsError("KIND_MISMATCH","Use a new artifact ID for a different type of content.");
    for(const entry of old.values())if(!canvasDocumentsObject(doc,entry.objectId))throw canvasDocumentsError("OBJECT_REMOVED","An artifact object was removed. Use a new artifact ID.");
    let scene;
    if(kind==="plot") {
      const view=mcpPlotView(args),made=await plotObjectImage({expression:args.expression,title:args.title,w:args.width||900,h:args.height||600,color:args.color||state.inkColor,_mcpView:view});
      prepared.push({id:"plot",kind:"image",blob:made.blob,naturalW:made.image.width,naturalH:made.image.height,box:{x:0,y:0,w:made.logicalWidth,h:made.logicalHeight},plotExpression:args.expression});scene={bounds:prepared[0].box};
    } else {
      const inputs=[];
      for(const input of args.items) {
        let value={...input};const former=old.get(input.id),object=former&&canvasDocumentsObject(doc,former.objectId);
        if(object&&(input.type==="text")!==(object.kind==="text"))throw canvasDocumentsError("KIND_MISMATCH","Keep each element's type or use a new element ID.");
        if(input.type==="text") {const record=await renderedTextBoxRecord({text:input.text,x:0,y:0,fontSize:input.fontSize||20,maxWidth:input.width||260,fontFamily:state.aiFont,color:input.color||state.inkColor});if(!record)throw canvasDocumentsError("INVALID_TEXT","The text could not be rendered.");value={...value,width:record.w,height:record.h,record};}
        if(object&&!["line","arrow","path"].includes(input.type)){value.x=(object.item.x-previous.origin.x)/worldPerPixel;value.y=(object.item.y-previous.origin.y)/worldPerPixel;value.width=object.item.w/worldPerPixel;value.height=object.item.h/worldPerPixel;if(input.type==="text")value.align="start";}
        inputs.push(value);
      }
      scene=mcpPrimitiveLayout(inputs);
      for(const value of scene.items) {
        if(value.type==="text")prepared.push({id:value.id,kind:"text",record:value.record,box:value.box,source:JSON.stringify(args.items.find(i=>i.id===value.id))});
        else {const image=mcpPrimitiveRaster(value),blob=await canvasBlob(image,"image/png",undefined,execution);prepared.push({id:value.id,kind:"image",blob,naturalW:image.width,naturalH:image.height,box:value.box,preserveFrame:!value.from});image.width=image.height=1;}
      }
    }
    canvasAgentAssertToolExecution(execution);
    const worldBounds=mcpPrimitiveWorldBox(scene.bounds,worldPerPixel),plan=previous?null:canvasDocumentsPlace(doc,worldBounds.w,worldBounds.h,session,mcpPresentation(args,previous)),origin=previous?.origin||{x:plan.placement.x-worldBounds.x,y:plan.placement.y-worldBounds.y},records=[],elements=new Map(),exclude=new Set(previous?.objectIds||[]);
    for(const entry of prepared) {
      const former=old.get(entry.id),object=former&&canvasDocumentsObject(doc,former.objectId),id=object?.item.id||canvasDocumentsObjectId(doc,entry.kind),box=mcpPrimitiveWorldBox(entry.box,worldPerPixel,origin);
      if(object&&(kind==="plot"||entry.preserveFrame))Object.assign(box,canvasDocumentsBounds(object));
      if(box.x<0||box.y<0||box.x+box.w>SIZE||box.y+box.h>SIZE)throw canvasDocumentsError("INVALID_GEOMETRY","Drawing would leave the Canvas. Use a smaller artifact.");
      const collisions=canvasDocumentsCollisions(doc,box,exclude).filter(hit=>!object||!intersection(canvasDocumentsBounds(object),hit));
      if(collisions.length)throw canvasDocumentsError("LAYOUT_CONFLICT","The updated drawing needs more space. Move it or use a new artifact, then retry.");
      const record=entry.kind==="text"?{...entry.record,id,...box}:{id,...box,blob:entry.blob,naturalW:entry.naturalW,naturalH:entry.naturalH,sourceName:"",...(entry.plotExpression?{plotExpression:entry.plotExpression}:{})};
      if(entry.kind==="text")delete record.image;
      records.push({kind:entry.kind,record});elements.set(entry.id,{objectId:id,kind:entry.kind,...(entry.source?{source:entry.source}:{})});
    }
    for(const kind of ["text","image"])canvasDocumentsCapacity(doc,kind,records.filter(r=>r.kind===kind).length-canvasDocumentsObjects(doc).filter(o=>o.kind===kind&&exclude.has(o.item.id)).length);
    canvasDocumentsBeginEdit(doc);const item=doc.stored.item;
    item.images=item.images.filter(i=>!exclude.has(i.id));item.textBoxes=item.textBoxes.filter(t=>!exclude.has(t.id));
    for(const entry of records)item[entry.kind==="text"?"textBoxes":"images"].push(entry.record);
    // Store the same new-text foreground rule without touching the visible Canvas.
    if(!previous&&records.some(entry=>entry.kind==="text"))item.bundleExtensions={...snapshotExtensionObject(item.bundleExtensions),penechoObjectOrder:{version:1,frontKind:"text-box",placedKind:"text-box"}};
    const objectIds=records.map(r=>r.record.id);session.artifacts.set(args.artifactId,{kind,title:args.title,objectId:objectIds[0],objectIds,origin,worldPerPixel,presentation:mcpPresentation(args,previous),elements:[...elements]});if(plan)session.layout=plan.layout;
    canvasDocumentsEndEdit(doc,kind);return {artifactId:args.artifactId,objectId:objectIds[0],objectIds,kind,revision:doc.revision,feedbackCursor:doc.feedbackSequence,visible:false};
  }
  async function canvasDocumentsEdit(doc,args,execution) {
    if(args.action==="show") {
      await canvasDocumentsShow(doc.id,execution,{markSeen:false});
      canvasAgentAssertToolExecution(execution);
      execution.activeDocumentId=doc.id;execution.documentEpoch=canvasDocuments.epoch;
      const box=args.region||(args.objectId?canvasDocumentsBounds(canvasDocumentsObject(doc,args.objectId)):null);
      if(box)mcpRevealRegion(box);return {documentId:doc.id,active:true};
    }
    if(canvasDocumentsIsActive(doc))canvasAgentMutationIdle(execution);
    if(!["create_text","show"].includes(args.action)&&args.baseRevision!==(canvasDocumentsIsActive(doc)?state.userRevision:doc.revision))throw canvasDocumentsError("REVISION_CONFLICT","The Canvas changed. Read canvas.json and retry with its current revision.");
    if(args.action==="create_text") {
      canvasDocumentsCapacity(doc,"text");
      const record=await renderedTextBoxRecord({id:canvasDocumentsObjectId(doc,"text"),text:args.text,x:0,y:0,fontSize:20,maxWidth:args.width||400,fontFamily:state.aiFont,color:state.inkColor});
      if(!record)throw canvasDocumentsError("INVALID_TEXT","Text could not be rendered. Shorten it and retry.");
      if(!args.region){const scale=execution?.assistContext?.scale||mcpPresentationViewport(doc).scale;record.w/=scale;record.h/=scale;}
      const session=mcpRuntime.sessions.get(args.sessionId),placement=args.region||canvasDocumentsPlace(doc,record.w,record.h,session,null,true,execution).placement;
      record.x=placement.x;record.y=placement.y;canvasDocumentsValidateGeometry(doc,canvasDocumentsBounds({item:record}));
      canvasAgentAssertToolExecution(execution);const restoreMutation=canvasDocumentsBeginEdit(doc,execution);try {
      if(canvasDocumentsIsActive(doc))state.textBoxes.push(record);else {const {image,...stored}=record;doc.stored.item.textBoxes.push(stored);}
      canvasDocumentsEndEdit(doc,"create_text",record.id);
      }finally{restoreMutation();}
      if(!args.region&&session&&canvasDocumentsIsActive(doc))mcpQueueView(session,record);
      return {applied:true,objectId:record.id,revision:doc.revision,box:canvasDocumentsBounds({item:record}),sourcePlacement:mcpSourcePlacement(execution?.assistContext,record,32/(execution?.assistContext?.scale||state.scale))};
    }
    if(args.action==="draw_ink") {
      // Validate the browser boundary too: linked clients must not bypass resource limits.
      if(!canvasDocumentsIsActive(doc))throw canvasDocumentsError("ACTIVE_CANVAS_REQUIRED","draw_ink requires this Canvas to be visible. Use show explicitly, then read the revision and retry.");
      let count=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      if(!Array.isArray(args.strokes)||args.strokes.length<1||args.strokes.length>16)throw canvasDocumentsError("INVALID_INK","Use 1–16 strokes.");
      for(const entry of args.strokes){
        if(!entry||!/^#[0-9a-fA-F]{6}$/.test(entry.color)||!Number.isFinite(entry.width)||entry.width<1||entry.width>64||!Array.isArray(entry.points)||entry.points.length<1||entry.points.length>256)throw canvasDocumentsError("INVALID_INK","Each stroke needs #RRGGBB color, width 1–64, and 1–256 points.");
        count+=entry.points.length;
        for(const point of entry.points){if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<entry.width/2||point.y<entry.width/2||point.x+entry.width/2>SIZE||point.y+entry.width/2>SIZE)throw canvasDocumentsError("INVALID_INK","Stroke points and brush radius must remain inside the Canvas.");minX=Math.min(minX,point.x);minY=Math.min(minY,point.y);maxX=Math.max(maxX,point.x);maxY=Math.max(maxY,point.y);}
      }
      if(count>1024||maxX-minX>2048||maxY-minY>2048)throw canvasDocumentsError("INVALID_INK","Use at most 1024 total points inside a 2048 × 2048 region.");
      canvasAgentAssertToolExecution(execution);const restoreMutation=canvasAgentBeginMutation(execution);try {save();
      for(const entry of args.strokes){
        if(entry.points.length===1)dot(entry.points[0],false,entry.width,false,entry.color);
        else for(let index=1;index<entry.points.length;index++)stroke(entry.points[index-1],entry.points[index],false,entry.width,false,entry.color);
      }
      canvasDocumentsEndEdit(doc,"draw_ink");
      }finally{restoreMutation();}
      return {applied:true,revision:doc.revision,strokeCount:args.strokes.length};
    }
    if(args.action==="erase_ink") {
      if(canvasDocumentsIsActive(doc))return canvasAgentEdit({baseRevision:state.userRevision,operations:[{type:"erase_ink",region:{x:args.region.x,y:args.region.y,width:args.region.w,height:args.region.h}}],_changeId:args.requestId},execution);
      const changed=[],tileEntries=[];
      for(const entry of doc.stored.tileEntries) {
        const [tx,ty]=entry.k.split(",").map(Number),box={x:tx*TILE,y:ty*TILE,w:TILE,h:TILE};
        if(!intersection(box,args.region)){tileEntries.push(entry);continue;}
        const bitmap=await createImageBitmap(entry.blob),canvas=offscreen(TILE,TILE);canvas.getContext("2d").drawImage(bitmap,0,0);bitmap.close();
        const before=cloneCanvas(canvas);canvas.getContext("2d").clearRect(args.region.x-box.x,args.region.y-box.y,args.region.w,args.region.h);
        tileEntries.push({k:entry.k,blob:await canvasBlob(canvas,"image/png",undefined,execution)});changed.push({k:entry.k,before,after:canvas});
      }
      canvasAgentAssertToolExecution(execution);doc.stored.tileEntries=tileEntries;doc.undo.push({tiles:changed});doc.redo=[];canvasDocumentsChanged(doc,"erase_ink");doc.spatial=null;return {applied:true,revision:doc.revision};
    }
    const object=canvasDocumentsObject(doc,args.objectId);if(!object)throw canvasDocumentsError("OBJECT_NOT_FOUND","This object was removed. List the Canvas files and retry.");
    if(args.action==="move"||args.action==="resize") {
      const path=`objects/${encodeURIComponent(args.objectId)}/geometry.json`,box=canvasDocumentsBounds(object);
      if(args.action==="move"){box.x=args.region.x;box.y=args.region.y;}else{if(args.width!==undefined)box.w=args.width;if(args.height!==undefined)box.h=args.height;}
      return canvasDocumentsApplyFile(doc,{path,expectedHash:await canvasAgentHash(canvasDocumentsFile(doc,path)),content:JSON.stringify(box),requestId:args.requestId},execution);
    }
    let replacement=null;
    if(args.action==="replace_image") {
      if(object.kind!=="image")throw canvasDocumentsError("KIND_MISMATCH","replace_image requires an image object.");
      replacement=await canvasImageSource(doc,args.source);
    }
    canvasAgentAssertToolExecution(execution);
    if(args.baseRevision!==(canvasDocumentsIsActive(doc)?state.userRevision:doc.revision))throw canvasDocumentsError("REVISION_CONFLICT","The Canvas changed while preparing the edit. Read canvas.json and retry.");
    const restoreMutation=canvasDocumentsBeginEdit(doc,execution,[args.objectId]);try {
    if(args.action==="delete") {
      const collection=object.kind==="widget"?"widgets":object.kind==="text"?"textBoxes":"images",container=canvasDocumentsIsActive(doc)?state:doc.stored.item;
      if(canvasDocumentsIsActive(doc)&&object.kind==="widget")unmountWidget(object.item);
      container[collection]=container[collection].filter(i=>i.id!==args.objectId);
    } else if(replacement){Object.assign(object.item,replacement);if(!canvasDocumentsIsActive(doc)){delete object.item.image;replacement.image.close();}}
    else throw canvasDocumentsError("UNSUPPORTED_OPERATION","This Canvas action is not supported.");
    canvasDocumentsEndEdit(doc,args.action,args.objectId);return {applied:true,objectId:args.objectId,revision:doc.revision};
    }finally{restoreMutation();}
  }
