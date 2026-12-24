  // Bounded MCP content preparation. Native text/image records share Canvas history and capture.
  // Authoring pixels remain raster pixels; only the placed frame enters world space.
  var MCP_LABEL_MAX=18,MCP_LABEL_SHARED_MIN=14,MCP_LABEL_MIN=11,MCP_LABEL_LEADING=1.4,MCP_ARROW_LABEL_SIZE=14;
  var MCP_LABEL_WIDE=/[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
  var MCP_LABEL_WORDS=new RegExp(`\\s+|${MCP_LABEL_WIDE.source}|(?:(?!${MCP_LABEL_WIDE.source})\\S)+`,'gu');
  var mcpLabelContext=null;
  // Same measurement as the raster: shape labels wrap, shrink to 11px and only then fail.
  function mcpTextWidth(text,size) {
    if(mcpLabelContext===null){
      try{mcpLabelContext=offscreen(8,8).getContext('2d')||false;}catch{mcpLabelContext=false;}
    }
    if(!mcpLabelContext||typeof mcpLabelContext.measureText!=='function'){
      let width=0;for(const ch of String(text))width+=MCP_LABEL_WIDE.test(ch)?size:size*.55;return width;
    }
    mcpLabelContext.font=`${size}px system-ui, sans-serif`;
    return mcpLabelContext.measureText(String(text)).width;
  }
  function mcpWidestWord(text,size) {
    let widest=0;
    for(const word of String(text).match(/[^\s\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff00-\uffef]+/gu)||[])widest=Math.max(widest,mcpTextWidth(word,size));
    return widest;
  }
  function mcpLabelLines(text,size,maxWidth) {
    const lines=[];
    for(const paragraph of String(text).replace(/\r/g,'').split('\n')){
      let line='';
      for(const part of paragraph.match(MCP_LABEL_WORDS)||[]){
        if(mcpTextWidth(line+part,size)<=maxWidth){line+=part;continue;}
        if(/^\s+$/.test(part)){lines.push(line.trimEnd());line='';continue;}
        if(line.trim())lines.push(line.trimEnd());
        line='';
        for(const ch of part){
          if(line&&mcpTextWidth(line+ch,size)>maxWidth){lines.push(line);line='';}
          line+=ch;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function mcpLabelFit(text,width,height,max=MCP_LABEL_MAX) {
    for(let size=Math.min(max,64);size>=MCP_LABEL_MIN;size--){
      if(mcpWidestWord(text,size)>width)continue;
      if(mcpLabelLines(text,size,width).length*size*MCP_LABEL_LEADING<=height)return size;
    }
    return null;
  }
  function mcpShapeLabelArea(item,box) {
    // The raster draws shapes 8px inside their frame (mcpPrimitiveRaster's pad).
    return item.type==='ellipse'
      ? {w:Math.max(16,(box.w-16)*.7),h:Math.max(12,(box.h-16)*.7)}
      : {w:Math.max(16,box.w-32),h:Math.max(12,box.h-24)};
  }
  // Where a ray from o along d leaves a rectangle or ellipse, pushed out by gap.
  function mcpRayExit(box,round,o,d,gap) {
    const length=Math.hypot(d.x,d.y)||1,cx=box.x+box.w/2,cy=box.y+box.h/2,rx=box.w/2,ry=box.h/2;
    let t;
    if(round){
      const ux=(o.x-cx)/rx,uy=(o.y-cy)/ry,vx=d.x/rx,vy=d.y/ry,a=vx*vx+vy*vy,b=2*(ux*vx+uy*vy),c=ux*ux+uy*uy-1;
      t=(-b+Math.sqrt(Math.max(0,b*b-4*a*c)))/(2*a);
    }else{
      const tx=d.x>0?(cx+rx-o.x)/d.x:d.x<0?(cx-rx-o.x)/d.x:Infinity;
      const ty=d.y>0?(cy+ry-o.y)/d.y:d.y<0?(cy-ry-o.y)/d.y:Infinity;
      t=Math.min(tx,ty);
    }
    return {x:o.x+d.x*t+d.x/length*gap,y:o.y+d.y*t+d.y/length*gap};
  }
  function mcpPrimitiveWorldBox(box, worldPerPixel, origin = {x:0,y:0}) {
    return {x:origin.x+box.x*worldPerPixel,y:origin.y+box.y*worldPerPixel,w:box.w*worldPerPixel,h:box.h*worldPerPixel};
  }
  function mcpPrimitiveLayout(items) {
    const nodes=new Map(),result=[],occupied=[];
    for(const item of items.filter(item=>!['line','arrow','path'].includes(item.type))){
      const w=item.width||260,h=item.height||100;
      let x=item.x,y=item.y;
      if(x===undefined){
        x=24;y=24;
        for(let attempt=0;attempt<256;attempt++){
          const hit=occupied.find(b=>intersection({x:x-16,y:y-16,w:w+32,h:h+32},b));
          if(!hit)break;
          x=hit.x+hit.w+48;if(x+w>1000){x=24;y=Math.max(y+148,hit.y+hit.h+48);}
        }
      }else if(item.type==='text'&&item.align){
        if(item.align==='middle')x-=w/2;
        else if(item.align==='end')x-=w;
      }
      const box={x,y,w,h},entry={...item,box};nodes.set(item.id,entry);result.push(entry);occupied.push(box);
    }
    // Labels without their own size share one size, so rows of boxes read evenly.
    const labelled=[];
    for(const entry of nodes.values()){
      if(!entry.text||!['rect','ellipse'].includes(entry.type))continue;
      const area=mcpShapeLabelArea(entry,entry.box),own=entry.fontSize??null,fit=mcpLabelFit(entry.text,area.w,area.h,own??MCP_LABEL_MAX);
      if(fit===null)throw Error('Node label is too long. Increase its height or shorten the text.');
      labelled.push({entry,area,own,fit});
    }
    const sharedFits=labelled.filter(label=>label.own===null&&label.fit>=MCP_LABEL_SHARED_MIN).map(label=>label.fit);
    const shared=sharedFits.length?Math.min(...sharedFits):MCP_LABEL_SHARED_MIN;
    for(const label of labelled){
      const size=label.own===null?Math.min(shared,label.fit):label.fit;
      label.entry.fontSize=size;
      label.entry.label={size,lines:mcpLabelLines(label.entry.text,size,label.area.w)};
    }
    const groups=new Map(),connectors=items.filter(item=>['line','arrow','path'].includes(item.type));
    for(const item of connectors){
      if(item.from===undefined)continue;
      const key=[item.from,item.to].sort().join('\u0000');
      groups.set(key,[...(groups.get(key)||[]),item]);
    }
    for(const item of connectors){
      let points=item.points,label=null,shift=0;
      if(item.from!==undefined){
        const a=nodes.get(item.from),b=nodes.get(item.to);
        if(!a||!b)throw Error('Connector endpoints must reference nodes in this drawing.');
        const ax=a.box.x+a.box.w/2,ay=a.box.y+a.box.h/2,bx=b.box.x+b.box.w/2,by=b.box.y+b.box.h/2,dx=bx-ax,dy=by-ay;
        if(!dx&&!dy)throw Error('Connector endpoints overlap. Move the nodes apart.');
        // Connectors between the same two shapes run side by side rather than on top of each other.
        const group=groups.get([item.from,item.to].sort().join('\u0000')),length=Math.hypot(dx,dy),nx=-dy/length,ny=dx/length;
        const sign=item.from<=item.to?1:-1,gap=4+(item.strokeWidth||2)/2;
        shift=(group.indexOf(item)-(group.length-1)/2)*14*sign;
        const drawn=box=>({x:box.x+8,y:box.y+8,w:Math.max(1,box.w-16),h:Math.max(1,box.h-16)});
        points=[
          mcpRayExit(drawn(a.box),a.type==='ellipse',{x:ax+nx*shift,y:ay+ny*shift},{x:dx,y:dy},gap),
          mcpRayExit(drawn(b.box),b.type==='ellipse',{x:bx+nx*shift,y:by+ny*shift},{x:-dx,y:-dy},gap),
        ];
      }
      if(!points||points.length<2)throw Error('A path needs at least two points.');
      if(item.text){
        const size=item.fontSize||MCP_ARROW_LABEL_SIZE,lines=mcpLabelLines(item.text,size,Math.max(220,mcpWidestWord(item.text,size)));
        const first=points[0],last=points.at(-1),dx=last.x-first.x,dy=last.y-first.y,length=Math.hypot(dx,dy)||1,nx=-dy/length,ny=dx/length;
        // Above a level connector, to the right of an upright one; clear by the label's half-extent.
        // One of a side-by-side pair puts its label on its outer side, clear of the other.
        const side=shift?Math.sign(shift):Math.abs(ny)>=Math.abs(nx)?(ny<0?1:-1):(nx>0?1:-1);
        const halfW=Math.max(0,...lines.map(line=>mcpTextWidth(line,size)))/2,halfH=size*MCP_LABEL_LEADING*lines.length/2;
        const offset=6+Math.abs(nx)*halfW+Math.abs(ny)*halfH;
        label={size,lines,w:halfW*2,h:halfH*2,x:(first.x+last.x)/2+nx*offset*side,y:(first.y+last.y)/2+ny*offset*side};
      }
      let left=Math.min(...points.map(p=>p.x))-20,top=Math.min(...points.map(p=>p.y))-20,right=Math.max(...points.map(p=>p.x))+20,bottom=Math.max(...points.map(p=>p.y))+20;
      if(label){left=Math.min(left,label.x-label.w/2-20);top=Math.min(top,label.y-label.h/2-20);right=Math.max(right,label.x+label.w/2+20);bottom=Math.max(bottom,label.y+label.h/2+20);}
      const entry={...item,points,box:{x:left,y:top,w:Math.max(80,right-left),h:Math.max(80,bottom-top)}};
      if(label){entry.fontSize=label.size;entry.connectorLabel=label;}
      result.push(entry);
    }
    let bounds=null;
    for(const item of result)bounds=unionDirtyBounds(bounds,item.box);
    if(!bounds||bounds.w>3600||bounds.h>3600||result.reduce((sum,item)=>sum+item.box.w*item.box.h,0)>8_000_000)throw Error('Drawing is too large. Split it into smaller artifacts.');
    return {items:result,bounds};
  }
  function mcpPrimitiveRaster(item) {
    const {box}=item,canvas=offscreen(Math.ceil(Math.max(80,box.w)),Math.ceil(Math.max(80,box.h))),q=canvas.getContext('2d'),pad=8;
    q.strokeStyle=item.color||state.inkColor||'#375b68';q.fillStyle=item.fill||'transparent';q.lineWidth=item.strokeWidth||2;q.lineCap=q.lineJoin='round';q.beginPath();
    if(item.type==='rect')q.rect(pad,pad,box.w-pad*2,box.h-pad*2);
    else if(item.type==='ellipse')q.ellipse(box.w/2,box.h/2,Math.max(1,box.w/2-pad),Math.max(1,box.h/2-pad),0,0,Math.PI*2);
    else {
      item.points.forEach((p,i)=>q[i?'lineTo':'moveTo'](p.x-box.x,p.y-box.y));
      if(item.type==='arrow'){
        const b=item.points.at(-1),a=item.points.at(-2),angle=Math.atan2(b.y-a.y,b.x-a.x),length=12+(item.strokeWidth||2);
        for(const offset of [-.5,.5]){q.moveTo(b.x-box.x,b.y-box.y);q.lineTo(b.x-box.x-length*Math.cos(angle+offset),b.y-box.y-length*Math.sin(angle+offset));}
      }
    }
    if(['rect','ellipse'].includes(item.type))q.fill();q.stroke();
    const label=item.connectorLabel||item.label;
    if(label&&label.lines.length){
      const x=item.connectorLabel?label.x-box.x:box.w/2,y=item.connectorLabel?label.y-box.y:box.h/2;
      q.font=`${label.size}px system-ui, sans-serif`;q.fillStyle=item.color||state.inkColor||'#375b68';q.textAlign='center';q.textBaseline='middle';
      label.lines.forEach((text,index)=>q.fillText(text,x,y+(index-(label.lines.length-1)/2)*label.size*MCP_LABEL_LEADING));
    }
    return canvas;
  }
  function mcpPlotView(args) {
    const evaluate=compileExpression(args.expression);
    if(args.xMin===undefined)args={...args,...plotView(evaluate)};
    const values=[];
    for(let i=0;i<=480;i++){const y=evaluate(args.xMin+(args.xMax-args.xMin)*i/480);if(Number.isFinite(y))values.push(y);}
    if(!values.length)throw Error('The function has no finite samples in this domain.');
    let yMin=args.yMin,yMax=args.yMax;
    if(yMin===undefined){values.sort((a,b)=>a-b);yMin=values[Math.floor((values.length-1)*.02)];yMax=values[Math.ceil((values.length-1)*.98)];const pad=Math.max(1e-6,(yMax-yMin)*.12,Math.abs(yMin)*.01);yMin-=pad;yMax+=pad;}
    if(!Number.isFinite(yMax-yMin)||yMax<=yMin)throw Error('Function range is too large to draw. Specify a smaller domain or range.');
    return {xMin:args.xMin,xMax:args.xMax,yMin,yMax};
  }
  async function mcpPresentPrimitives(session,args,kind,execution) {
    canvasAgentMutationIdle(execution);
    const revision=state.userRevision,previous=session.artifacts.get(args.artifactId),textExecution=execution?.kind==="mcp"?{...execution,nextTextBoxId:state.nextTextBoxId}:execution;
    if(previous&&previous.kind!==kind)throw Error('This artifact belongs to a different tool. Use a new artifactId.');
    // An artifact keeps its original mapping even when the user later zooms.
    const worldPerPixel=previous?(previous.worldPerPixel||1):1/(execution?.assistContext?.scale||(Number.isFinite(state.scale)&&state.scale>0?state.scale:1));
    const old=new Map(previous?.elements||[]);
    for(const value of old.values())if(!canvasAgentObject(value.objectId))throw Error('An object in this artifact was removed. Use a new artifactId.');
    const prepared=[];let scene;
    if(kind==='plot'){
      const view=mcpPlotView(args),made=await plotObjectImage({expression:args.expression,title:args.title,w:args.width||900,h:args.height||600,color:args.color||state.inkColor||'#375b68',...(view?{_mcpView:view}:{})});
      canvasAgentAssertToolExecution(execution);
      prepared.push({id:'plot',kind:'image',image:made.image,blob:made.blob,box:{x:0,y:0,w:made.logicalWidth,h:made.logicalHeight},plotExpression:args.expression});
      scene={bounds:prepared[0].box};
    }else{
      const items=[];
      for(const input of args.items){
        let item={...input};
        const former=old.get(item.id),object=former&&canvasAgentObject(former.objectId),source=JSON.stringify(input);
        if(item.type==='text'){
          const record=former?.source===source&&object?.kind==='text'&&object.item.text===input.text?{...object.item}:await renderedTextBoxRecord({text:item.text,x:0,y:0,fontSize:item.fontSize||20,maxWidth:item.width||260,fontFamily:state.aiFont,color:item.color||state.inkColor||'#375b68'},undefined,textExecution);
          canvasAgentAssertToolExecution(execution);
          if(!record)throw Error('Text could not be rendered.');item={...item,width:record.w,height:record.h,record,source};
        }else if(['rect','ellipse'].includes(item.type))item={...item,width:Math.max(80,item.width||260),height:Math.max(80,item.height||100)};
        if(object&&!['line','arrow','path'].includes(item.type)){
          if((item.type==='text')!==(object.kind==='text'))throw Error('Changing a text object into a shape requires a new element id.');
          item.x=(object.item.x-previous.origin.x)/worldPerPixel;item.y=(object.item.y-previous.origin.y)/worldPerPixel;
          item.width=object.item.w/worldPerPixel;item.height=object.item.h/worldPerPixel;
          // The stored frame is already the aligned left edge; aligning again would drift it.
          if(item.type==='text')item.align='start';
        }
        items.push(item);
      }
      scene=mcpPrimitiveLayout(items);
      for(const item of scene.items){
        if(item.type==='text')prepared.push({id:item.id,kind:'text',record:item.record,box:item.box,source:item.source});
        else {
          const renderKey=JSON.stringify({type:item.type,text:item.text,font:item.fontSize,color:item.color||state.inkColor,fill:item.fill,stroke:item.strokeWidth,w:item.box.w,h:item.box.h,points:item.points?.map(p=>({x:p.x-item.box.x,y:p.y-item.box.y})),label:item.label?.lines,connectorLabel:item.connectorLabel?{size:item.connectorLabel.size,lines:item.connectorLabel.lines,x:item.connectorLabel.x,y:item.connectorLabel.y}:undefined}),former=old.get(item.id),object=former&&canvasAgentObject(former.objectId),reuse=former?.renderKey===renderKey&&object?.kind==='image';
          const image=reuse?object.item.image:mcpPrimitiveRaster(item),blob=reuse?object.item.blob:await canvasBlob(image,undefined,undefined,execution);
          canvasAgentAssertToolExecution(execution);
          prepared.push({id:item.id,kind:'image',image,blob,box:item.box,preserveFrame:!item.from,renderKey});
        }
      }
    }
    canvasAgentAssertRevision(revision);canvasAgentMutationIdle(execution);
    const worldBounds=mcpPrimitiveWorldBox(scene.bounds,worldPerPixel),plan=previous?null:mcpPlanPlacement(worldBounds.w,worldBounds.h,session,mcpPresentation(args,previous),execution),origin=previous?.origin||{x:plan.placement.x-worldBounds.x,y:plan.placement.y-worldBounds.y},elements=new Map(),records=[];
    for(const item of prepared){
      const former=old.get(item.id),object=former&&canvasAgentObject(former.objectId),box=mcpPrimitiveWorldBox(item.box,worldPerPixel,origin);
      if(object&&(kind==='plot'||item.preserveFrame))Object.assign(box,canvasAgentBox(object));
      if(box.x<0||box.y<0||box.x+box.w>SIZE||box.y+box.h>SIZE)throw Error('This drawing extends beyond the Canvas. Move it inward or split the content.');
      const record=item.kind==='text'?{...item.record,...box,...(object?{id:object.item.id}:{})}:imageRecord({...box,...(object?{id:object.item.id}:{}),image:item.image,blob:item.blob,naturalW:item.image.width,naturalH:item.image.height,sourceName:args.title,...(item.plotExpression?{plotExpression:item.plotExpression}:{})});
      if(!record)throw Error('Canvas rejected the drawing geometry.');records.push({kind:item.kind,record,object});elements.set(item.id,{objectId:record.id,kind:item.kind,...(item.source?{source:item.source}:{}),...(item.renderKey?{renderKey:item.renderKey}:{})});
    }
    const removed=new Set([...old].filter(([id])=>!elements.has(id)).map(([,value])=>value.objectId));
    for(const [kind,key,max] of [['text','textBoxes',MAX_VISIBLE_TEXT_BOXES],['image','images',MAX_VISIBLE_IMAGES]])if(state[key].filter(item=>!removed.has(item.id)).length+records.filter(item=>item.kind===kind&&!item.object).length>max)throw Error('This Canvas is full. Continue on a new Canvas: penecho_open_canvas with create:true, then penecho_start_session with its documentId. Or remove unused objects first.');
    // Prepare fully before one synchronous history transaction; never mark AI output as user feedback.
    if(textExecution?.kind==="mcp")state.nextTextBoxId=Math.max(state.nextTextBoxId,textExecution.nextTextBoxId);
    const restoreMutation=canvasAgentBeginMutation(execution,[...old.values()].map(item=>item.objectId));try {
    save();state.textBoxHistoryBefore=textBoxHistoryState();state.imageHistoryBefore=imageHistoryState();
    for(const key of ['textBoxes','images'])state[key]=state[key].filter(item=>!removed.has(item.id));
    for(const item of records){if(item.object)Object.assign(item.object.item,item.record);else state[item.kind==='text'?'textBoxes':'images'].push(item.record);}
    // Match normal new-text creation: opaque native shapes must not cover labels.
    // Existing artifacts retain the user's later foreground choice.
    if(!previous&&records.some(item=>item.kind==='text'))setCanvasObjectFrontKind('text-box');
    const objectIds=records.map(item=>item.record.id);session.artifacts.set(args.artifactId,{kind,title:args.title,objectId:objectIds[0],objectIds,origin,worldPerPixel,presentation:mcpPresentation(args,previous),elements:[...elements]});
    if(plan)session.layout=plan.layout;
    state.userRevision++;save();requestRender();canvasAgentSyncState();
    const presentation=mcpPresentation(args,previous);
    for(const item of records.filter(item=>!item.object||presentation.attention==='request'))mcpQueueView(session,item.record,presentation);
    return {artifactId:args.artifactId,objectId:objectIds[0],objectIds,kind,revision:state.userRevision,feedbackCursor:mcpRuntime.feedbackSequence,box:mcpTaskBounds(session,objectIds),sourcePlacement:mcpSourcePlacement(execution?.assistContext,mcpTaskBounds(session,objectIds),32/(execution?.assistContext?.scale||state.scale))};
    }finally{restoreMutation();}
  }
