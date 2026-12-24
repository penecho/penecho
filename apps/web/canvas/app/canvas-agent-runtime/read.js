// What it is shown of the Canvas.
  function canvasAgentDrawCoordinateGrid(context,region,width,height) {
    const scaleX = width/region.w, scaleY = height/region.h, step = canvasAgentGridStep(Math.max(region.w,region.h)), fontSize = Math.max(10,Math.min(16,Math.round(Math.min(width,height)/38)));
    context.save();
    context.strokeStyle = "rgba(37,99,235,.38)";
    context.fillStyle = "rgba(30,64,175,.92)";
    context.lineWidth = 1;
    context.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    context.textBaseline = "top";
    for (let x=Math.ceil(region.x/step)*step;x<=region.x+region.w;x+=step) {
      const px=(x-region.x)*scaleX;
      context.beginPath();context.moveTo(px,0);context.lineTo(px,height);context.stroke();
      context.fillText(`x ${Number(x.toFixed(2))}`,Math.min(width-fontSize*6,px+3),3);
    }
    for (let y=Math.ceil(region.y/step)*step;y<=region.y+region.h;y+=step) {
      const py=(y-region.y)*scaleY;
      context.beginPath();context.moveTo(0,py);context.lineTo(width,py);context.stroke();
      context.fillText(`y ${Number(y.toFixed(2))}`,3,Math.min(height-fontSize-2,py+3));
    }
    context.restore();
    return step;
  }
  async function canvasAgentCompressedCanvas(source,policy,execution = null) {
    let canvas=source, encodeQuality=policy.quality, mediaType="image/webp";
    for (let attempt=0;attempt<10;attempt++) {
      let blob=await canvasAgentCanvasBlob(canvas,mediaType,mediaType === "image/webp" ? encodeQuality : undefined,execution);
      if (!blob && mediaType === "image/webp") {
        mediaType="image/png";
        blob=await canvasAgentCanvasBlob(canvas,mediaType,undefined,execution);
      }
      if (!blob) throw canvasAgentToolError("CAPTURE_ENCODING_FAILED","Canvas capture could not be encoded.");
      if (blob.type) mediaType=blob.type;
      if (blob.size<=policy.maxBytes) return {canvas,blob,encodeQuality,mediaType};
      const ratio=Math.max(.45,Math.min(.84,Math.sqrt(policy.maxBytes/blob.size)*.92)), next=document.createElement("canvas"),
        proposedWidth=Math.max(1,Math.floor(canvas.width*ratio)), proposedHeight=Math.max(1,Math.floor(canvas.height*ratio));
      next.width=canvas.width>1 ? Math.min(canvas.width-1,proposedWidth) : 1;
      next.height=canvas.height>1 ? Math.min(canvas.height-1,proposedHeight) : 1;
      if (next.width===canvas.width && next.height===canvas.height) break;
      next.getContext("2d").drawImage(canvas,0,0,next.width,next.height);
      canvas=next;
      if (mediaType === "image/webp") encodeQuality=Math.max(.5,encodeQuality-.08);
    }
    throw canvasAgentToolError("CAPTURE_TOO_LARGE","Canvas capture could not be compressed below the hard encoded-byte limit.",{maxBytes:policy.maxBytes});
  }
  async function canvasAgentCapture(args,options) {
    const {signal=null,assertCurrent=null,execution=null}=options||{};
    assertCurrent?.();
    const quality=args.quality === "detail" ? "detail" : "basic";
    if(quality === "detail"){
      if(args.target === "object"){
        const object=canvasAgentObject(String(args.objectId||""));
        if(!object)throw canvasAgentToolError("OBJECT_NOT_FOUND","Canvas object was not found.",{objectId:args.objectId});
        if(object.kind!=="widget")throw canvasAgentToolError("DETAIL_TARGET_REQUIRED","Detail capture is limited to one Widget or one explicit region.",{objectId:args.objectId,kind:object.kind});
      }else if(args.target!=="region")throw canvasAgentToolError("DETAIL_TARGET_REQUIRED","Detail capture is limited to one Widget or one explicit region.",{target:args.target});
    }
    const region = canvasAgentTargetRegion(args);
    if (!region) throw canvasAgentToolError("EMPTY_CAPTURE_REGION","The current viewport does not include the Canvas. Move back onto the Canvas, or capture an existing object or explicit region.",{target:args.target});
    const selection=args.target === "selection" ? state.selection : null,
      selectionSignature=selection ? JSON.stringify({box:selection.box,path:selectionPathFor(selection)}) : null;
    const policy=quality === "detail" ? CANVAS_AGENT_DETAIL_CAPTURE_POLICY : CANVAS_AGENT_LAYOUT_CAPTURE_POLICY,
      scale = Math.min(policy.maxLongEdge/Math.max(region.w,region.h),Math.sqrt(policy.maxPixels/(region.w*region.h))),
      width = Math.max(1,Math.floor(region.w*scale)), height = Math.max(1,Math.floor(region.h*scale)),
      canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    canvas.width = width;
    canvas.height = height;
    const widgetCaptureDeadline=performance.now()+WIDGET_SNAPSHOT_TIMEOUT_MS;
    for(let attempt=0;attempt<3;attempt++){
      const remaining=widgetCaptureDeadline-performance.now();
      if(remaining<1000)throw canvasAgentToolError("WIDGET_CAPTURE_TIMEOUT","Canvas capture could not finish while Widgets were loading.");
      try{
        await prepareVisibleWidgetSnapshots(region,false,signal,false,remaining);
      }catch(error){
        assertCurrent?.();
        if(error?.code==="WIDGET_CONTENT_CHANGED"&&attempt<2)continue;
        throw error;
      }
      assertCurrent?.();
      const unavailable=capturableWidgets(region)
        .filter(widget=>!widget.snapshotImage||widget.snapshotVersion<widget.contentVersion);
      if(!unavailable.length)break;
      if(attempt<2&&unavailable.every(widget=>widget.snapshotImage&&widget.snapshotVersion<widget.contentVersion))continue;
      throw canvasAgentToolError(
        "WIDGET_CAPTURE_UNAVAILABLE",
        "Canvas capture stopped because one or more Widgets did not become ready. Refresh the Canvas and retry.",
        {objectIds:unavailable.map(widget=>widget.id)},
      );
    }
    context.fillStyle = state.paint.paper;
    context.fillRect(0,0,width,height);
    if (selection) {
      if (state.selection !== selection || selection.phase !== "active" || selectionSignature !== JSON.stringify({box:selection.box,path:selectionPathFor(selection)})) {
        throw canvasAgentToolError("SELECTION_CHANGED","The lasso changed while preparing its capture. Retry with the current selection.");
      }
      const rendered=renderSelectionImage(selection,policy.maxLongEdge);
      if (!rendered) throw canvasAgentToolError("EMPTY_CAPTURE_REGION","The lasso contains no capturable content.");
      context.drawImage(rendered.out,0,0,width,height);
    } else {
      context.save();
      context.scale(scale,scale);
      context.translate(-region.x,-region.y);
      drawAnimationsToContext(context,region);
      drawWidgetsToContext(context,region);
      drawImagesToContext(context,region,false);
      for (const item of state.textBoxes) if (intersection(textBoxBox(item),region)) context.drawImage(item.image,item.x,item.y,item.w,item.h);
      forTiles(region.x,region.y,region.w,region.h,(tileCanvas,tx,ty)=>context.drawImage(tileCanvas,tx*TILE,ty*TILE),false);
      drawSharpOverlays(context,region);
      // Lifted lasso ink lives outside the backing tiles until committed.
      if (state.selection?.phase === "active") drawSelectionContent(state.selection,context);
      context.restore();
    }
    const coordinates=["metadata","none"].includes(args.coordinates) ? args.coordinates : "grid", gridStep=coordinates === "grid" ? canvasAgentDrawCoordinateGrid(context,region,width,height) : canvasAgentGridStep(Math.max(region.w,region.h)),
      encoded=await canvasAgentCompressedCanvas(canvas,policy,execution);
    assertCurrent?.();
    const dataUrl=await canvasAgentReadDataUrl(encoded.blob,execution);
    assertCurrent?.();
    const finalWidth=encoded.canvas.width, finalHeight=encoded.canvas.height,
      scaleX=finalWidth/region.w, scaleY=finalHeight/region.h, viewFacts=canvasAgentViewFacts();
    return {
      dataUrl, mediaType:encoded.blob.type || encoded.mediaType, encodedBytes:encoded.blob.size,
      width:finalWidth,height:finalHeight,quality,coordinates,revision:state.userRevision,viewRevision:viewFacts.viewRevision,
      logicalRegion:{x:region.x,y:region.y,width:region.w,height:region.h},
      mapping:{origin:{x:region.x,y:region.y},pixelsPerLogicalUnit:{x:scaleX,y:scaleY},logicalUnitsPerPixel:{x:1/scaleX,y:1/scaleY}},
      compression:{policy:policy.id,format:encoded.blob.type||encoded.mediaType,quality:encoded.mediaType === "image/webp" ? Number(encoded.encodeQuality.toFixed(2)) : null,maxBytes:policy.maxBytes,automatic:true},
      sampling:{maxWidth:policy.maxLongEdge,maxHeight:policy.maxLongEdge,maxPixels:policy.maxPixels,pixelsPerLogicalUnit:Math.min(scaleX,scaleY),note:"Tighter logical regions receive more image pixels per Canvas unit."},
      coordinateGrid:{step:gridStep,labels:"absolute canvas logical coordinates",rendered:coordinates === "grid"},
    };
  }
  function canvasAgentSameInitialRegion(capture, digest) {
    const actual=capture?.logicalRegion, expected=digest?.canvas?.contentBounds || digest?.viewport;
    return actual && expected && ["x","y","width","height"].every(key=>Math.abs(Number(actual[key])-Number(expected[key]))<.01);
  }
  function canvasAgentDigestHasContent(digest) {
    const counts=digest?.counts||{};
    return Boolean(digest?.canvas?.contentBounds)||["inkTiles","widgets","textBoxes","images"].some(key=>Number(counts[key])>0);
  }
  async function canvasAgentInitialTurnState(submitExecution=null) {
    for (let attempt=0;attempt<3;attempt++) {
      if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
      const before=canvasAgentDigest("objects");
      if(!canvasAgentDigestHasContent(before))return {digest:before,empty:true,...(typeof canvasDocumentsCurrent==="function"?{taskContext:canvasDocumentsCurrent().context||""}:{})};
      const capture=await canvasAgentCapture({target:"canvas",quality:"basic",coordinates:"none"},{
        signal:submitExecution?.controller.signal,
        assertCurrent:submitExecution?()=>canvasAgentAssertSubmitExecution(submitExecution):null,
      }), digest=canvasAgentDigest("objects");
      if (before.revision!==digest.revision || before.viewRevision!==digest.viewRevision || capture.revision!==digest.revision
        || capture.viewRevision!==digest.viewRevision || !canvasAgentSameInitialRegion(capture,digest)) continue;
      const match=/^data:(image\/(?:png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(capture.dataUrl||""));
      if(!match)throw canvasAgentToolError("CAPTURE_ENCODING_FAILED","The initial Canvas state could not be encoded.");
      const {dataUrl,...metadata}=capture, extension=match[1].slice("image/".length);
      return {
        digest,
        ...(typeof canvasDocumentsCurrent==="function"?{taskContext:canvasDocumentsCurrent().context||""}:{}),
        capture:{target:"canvas",...metadata},
        image:{mediaType:match[1],data:match[2],name:`penecho-initial-canvas.${extension}`},
      };
    }
    throw canvasAgentToolError("INITIAL_STATE_CHANGED","The Canvas changed while its initial state was being prepared. Try sending again.");
  }
  function canvasAgentObjectContent(object) {
    if (object.kind === "widget") return widgetEditContext(object.item,"agent");
    if (object.kind === "text") return {text:object.item.text,fontSize:object.item.fontSize,maxWidth:object.item.maxWidth,color:object.item.color};
    return canvasAgentObjectSummary(object);
  }
  async function canvasAgentInspect(args) {
    const viewFacts=canvasAgentViewFacts(), scope=["viewport","selection","region"].includes(args.scope) ? args.scope : "canvas",
      region=scope === "viewport" ? viewFacts.viewport : scope === "region" ? canvasAgentValidatedRegion(args.region) : null,
      selected=new Set(canvasAgentSelectionIds()), kinds=new Set(Array.isArray(args.kinds) ? args.kinds : []), all=canvasAgentAllObjects(), filtered=[];
    for (const summary of all) {
      if (kinds.size && !kinds.has(summary.kind)) continue;
      if (scope === "selection" && !selected.has(summary.id)) continue;
      if (region && !intersection(canvasAgentInternalRect(summary.box),region)) continue;
      const object=canvasAgentObject(summary.id), contentHash=args.detail === "metadata" ? await canvasAgentHash(canvasAgentObjectContent(object)) : null;
      filtered.push({...summary,...(contentHash ? {contentHash} : {})});
    }
    const start=Math.max(0,Number.parseInt(args.cursor,10)||0), limit=Math.max(1,Math.min(100,Number(args.limit)||60)), page=filtered.slice(start,start+limit), next=start+page.length;
    return {
      revision:state.userRevision,viewRevision:viewFacts.viewRevision,scope,
      mutationState:canvasAgentMutationState(),
      canvas:{width:SIZE,height:SIZE,contentBounds:canvasAgentExternalRect(canvasAgentContentBounds())},viewport:canvasAgentExternalRect(viewFacts.viewport),
      selection:{objectIds:[...selected],inkBounds:canvasAgentExternalRect(state.selection?.box)},counts:canvasAgentDigest("summary").counts,
      page:{cursor:String(start),nextCursor:next<filtered.length?String(next):null,returned:page.length,total:filtered.length},objects:page,
      ...(args.plannedWidget?{layoutProposal:canvasAgentPlanWidget(args.plannedWidget)}:{}),
      ...(scope !== "selection" && visibleInkBounds(region || {x:0,y:0,w:SIZE,h:SIZE}) ? {ink:{id:"ink",kind:"ink",box:canvasAgentExternalRect(visibleInkBounds(region || {x:0,y:0,w:SIZE,h:SIZE}))}} : {}),
    };
  }
  function canvasAgentLineNumberedResourceView(value,startLine=1) {
    return String(value??"").split(/\r\n|\r|\n/).map((line,index)=>`${String(startLine+index).padStart(6," ")}\t${line}`).join("\n");
  }
  function canvasAgentTerminalBoundary(raw,lines,end) {
    if (end !== lines.length || /(?:\r\n|\r|\n)$/.test(raw)) return null;
    const lastLine=String(lines.at(-1)??""), characters=Array.from(lastLine), trailing=characters.slice(-8);
    return {
      line:lines.length,
      characters:characters.length,
      trailingCodePoints:trailing.map(character=>`U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4,"0")}`),
      note:"trailingCodePoints are the exact final source characters before EOF; JSON quotes outside content are delimiters, not source characters.",
    };
  }
  async function canvasAgentRead(args) {
    const object = canvasAgentObject(String(args.objectId || ""));
    if (!object) throw canvasAgentToolError("OBJECT_NOT_FOUND","Canvas object was not found.",{objectId:args.objectId});
    const item = object.item, base = canvasAgentObjectSummary(object);
    let resource=String(args.resource || "content"), value;
    if (object.kind === "widget") {
      let bundle=widgetEditContext(item,"agent");
      if(resource==="visual.artifacts"){
        if(item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT)throw canvasAgentToolError("RESOURCE_NOT_FOUND","visual.artifacts is available only for Visual Explainers.");
        let plan;try{plan=visualExplainerNormalizePlan(JSON.parse(item.copyText||""));}catch{throw canvasAgentToolError("INVALID_VISUAL_PLAN","Visual Explainer source is invalid.");}
        value=JSON.stringify((plan.artifacts||[]).map(artifact=>({id:artifact.id,title:artifact.title,sourceFormat:artifact.sourceFormat,frameworkVersion:artifact.frameworkVersion||null,refreshSeconds:artifact.refreshSeconds,htmlCharacters:artifact.html.length,regions:plan.regions.filter(region=>region.artifactId===artifact.id).map(region=>region.id)})),null,2)+"\n";
      }else if(resource.startsWith("artifact.widget.")){
        if(item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT||!args.artifactId)throw canvasAgentToolError("RESOURCE_NOT_FOUND","An artifactId from visual.artifacts is required.");
        let plan;try{plan=JSON.parse(item.copyText||"");}catch{throw canvasAgentToolError("INVALID_VISUAL_PLAN","Visual Explainer source is invalid.");}
        bundle=visualExplainerArtifactWidgetEdit(plan,args.artifactId,{x:item.x,y:item.y,w:item.w,h:item.h});
      }
      const hasDistinctSource=!bundle.sourceMirrorsHtml&&typeof bundle.source === "string"&&Boolean(bundle.source), manifest={tool:bundle.widgetType,pluginId:bundle.pluginId,title:bundle.title,refreshSeconds:bundle.widgetType === "diagram_source"?0:bundle.refreshSeconds||0,diagramKind:bundle.diagramKind||null,sourceFormat:bundle.sourceFormat||null,...(bundle.widgetType === "diagram_source"?{sourceFile:"widget.source"}:{frameworkVersion:bundle.frameworkVersion||null,htmlFile:"widget.html",copyTextFile:bundle.sourceMirrorsHtml?"widget.html":hasDistinctSource?"widget.source":null,copyLabel:hasDistinctSource?bundle.copyLabel||null:null})};
      if (resource === "widget.json") value=JSON.stringify(manifest,null,2)+"\n";
      else if (resource === "widget.html") value=String(bundle.html || "");
      else if (resource === "widget.source") value=String(bundle.widgetType === "diagram_source"?bundle.source||"":bundle.sourceMirrorsHtml?"":bundle.source||"");
      else if(resource==="artifact.widget.json")value=JSON.stringify(manifest,null,2)+"\n";
      else if(resource==="artifact.widget.html")value=String(bundle.html||"");
      else if(resource==="artifact.widget.source")value=String(bundle.sourceMirrorsHtml?"":bundle.source||"");
      else if(resource==="visual.artifacts"){}
      else { resource="content";value=JSON.stringify(bundle,null,2); }
    } else {
      if (resource !== "content") throw canvasAgentToolError("RESOURCE_NOT_FOUND",`${resource} is only available for widgets.`);
      value=object.kind === "text" ? item.text : JSON.stringify(base,null,2);
    }
    const revision=state.userRevision,
      sourceState=object.kind === "widget" && !args.artifactId && item.sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT ? canvasAgentWidgetSourceState(widgetEditContext(item,"agent")) : null,
      raw=String(value), lines=raw.split(/\r\n|\r|\n/), start=Math.max(1,Math.min(lines.length||1,Math.round(Number(args.startLine)||1))), end=Math.max(start,Math.min(lines.length,Math.round(Number(args.endLine)||(args.startLine?start+199:raw.length<=64000?lines.length:start+199)))), selected=lines.slice(start-1,end).join("\n"), numbered=canvasAgentLineNumberedResourceView(selected,start), maximum=200000, contentTruncated=numbered.length>maximum,
      lastCompleteBreak=numbered.lastIndexOf("\n",maximum),
      content=contentTruncated?(lastCompleteBreak<0?"":numbered.slice(0,lastCompleteBreak)):numbered,
      returnedEnd=contentTruncated?(content?start+content.split("\n").length-1:start-1):end,
      terminalBoundary=!contentTruncated?canvasAgentTerminalBoundary(raw,lines,end):null,
      [contentHash,sourceHash]=await Promise.all([canvasAgentHash(raw),sourceState?canvasAgentHash(sourceState):null]);
    return {
      revision,
      object:base,
      resource,
      contentHash,
      ...(sourceHash?{sourceHash}:{}),
      lineRange:{start,end:returnedEnd,total:lines.length,truncated:end<lines.length||contentTruncated},
      ...(contentTruncated?{nextStartLine:returnedEnd+1,...(!content?{lineTooLong:true}: {})}:{}),
      content,
      contentFormat:"nl -ba -w6 -s TAB",
      numbering:"The six-column line number and first ASCII TAB are display metadata. Use the number only for diff coordinates; never include either in context, removed, or added lines.",
      originalEndsWithNewline:/(?:\r\n|\r|\n)$/.test(raw),
      ...(terminalBoundary?{terminalBoundary}:{}),
    };
  }
