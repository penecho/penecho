'use strict';
require('./helpers/safety.js');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function harness(){
 let next=0;const saved=[];
 const context=vm.createContext({state:{scale:1,userRevision:1,textBoxes:[],images:[],aiFont:'sans-serif',frontCanvasObjectKind:'image',frontPlacedCanvasObjectKind:'image'},SIZE:32768,MAX_VISIBLE_TEXT_BOXES:100,MAX_VISIBLE_IMAGES:100,
 intersection:(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y,
 unionDirtyBounds:(a,b)=>!a?{...b}:{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.max(a.x+a.w,b.x+b.w)-Math.min(a.x,b.x),h:Math.max(a.y+a.h,b.y+b.h)-Math.min(a.y,b.y)},
 offscreen:(w,h)=>({width:w,height:h,getContext:()=>new Proxy({measureText:s=>({width:s.length*10})},{get:(o,k)=>o[k]||(()=>{})})}),
 renderedTextBoxRecord:async raw=>({id:`text-${++next}`,w:raw.maxWidth,h:40,...raw,image:{width:raw.maxWidth,height:40}}),canvasBlob:async()=>({size:100}),
 imageRecord:raw=>({id:raw.id||`image-${++next}`,...raw}),canvasAgentBox:o=>({x:o.item.x,y:o.item.y,w:o.item.w,h:o.item.h}),
 canvasAgentObject:id=>{for(const [key,kind]of [['textBoxes','text'],['images','image']]){const item=context.state[key].find(i=>i.id===id);if(item)return{item,kind};}return null;},
 setCanvasObjectFrontKind:kind=>{context.state.frontCanvasObjectKind=kind;context.state.frontPlacedCanvasObjectKind=kind;},canvasAgentMutationIdle:()=>{},canvasAgentBeginMutation:()=>()=>{},canvasAgentAssertRevision:r=>assert.equal(context.state.userRevision,r),canvasAgentAssertToolExecution:()=>{},
 plotView:()=>({xMin:-5,xMax:5,yMin:-10,yMax:10}),mcpPresentation:(args,previous)=>args.presentation||previous?.presentation||{intent:"deliver",role:"primary",attention:"normal"},mcpPlanPlacement:()=>({placement:{x:1000,y:1000},layout:{}}),save:()=>saved.push(true),textBoxHistoryState:()=>[],imageHistoryState:()=>[],requestRender:()=>{},canvasAgentSyncState:()=>{},mcpQueueView:()=>{},mcpRuntime:{feedbackSequence:0},
 });
 const source=fs.readFileSync('src/client/app/ai-runtime.js','utf8'),start=source.indexOf('  function compileExpression('),end=source.indexOf('  async function plotObjectImage',start);
 const runtime=fs.readFileSync('src/client/app/mcp-runtime.js','utf8'),bounds=runtime.slice(runtime.indexOf('  function mcpTaskBounds('),runtime.indexOf('  const MCP_PRESENTATION_SIZES')),placement=runtime.slice(runtime.indexOf('  function mcpSourcePlacement('),runtime.indexOf('  function mcpArrange('));
 vm.runInContext(bounds+placement+source.slice(start,end)+fs.readFileSync('src/client/app/mcp-primitives.js','utf8')+';globalThis.api={mcpPrimitiveLayout,mcpPrimitiveRaster,mcpPlotView,mcpPresentPrimitives};',context);
 return {context,...context.api,saved};
}
test('node layout and ID connectors require no client coordinates',()=>{
 const h=harness(),r=h.mcpPrimitiveLayout([{id:'a',type:'rect'},{id:'b',type:'ellipse'},{id:'edge',type:'arrow',from:'a',to:'b'}]);
 assert.ok(r.items[1].box.x>r.items[0].box.x+r.items[0].box.w);assert.equal(r.items[2].points.length,2);
 assert.throws(()=>h.mcpPrimitiveLayout([{id:'edge',type:'arrow',from:'missing',to:'other'}]),/endpoints/);
 assert.throws(()=>h.mcpPrimitiveLayout([{id:'a',type:'rect',width:4000}]),/too large/);
});
test('expression parsing is restricted and domains are sampled locally',()=>{
 const h=harness();assert.throws(()=>h.mcpPlotView({expression:'globalThis.alert(1)'}),/Unsupported|Unknown|Expression too complex/);
 assert.throws(()=>h.mcpPlotView({expression:'sqrt(-1)',xMin:0,xMax:2}),/no finite/);
 const view=h.mcpPlotView({expression:'sin(x)',xMin:-Math.PI,xMax:Math.PI});assert.ok(view.yMin<-1&&view.yMax>1);
 assert.equal(h.mcpPlotView({expression:'x^2',xMin:0,xMax:3,yMin:0,yMax:10}).yMax,10);
});
test('native plot parsing shares supported provider Math notation with live graphs',()=>{
 const h=harness();h.context.SMART_SUGGEST=require('../public/smart-suggest.js');
 for(const [source,x,expected]of [['x*Math.sin(x)',2,2*Math.sin(2)],['Math.log(Math.E)',0,1],['Math.log10(100)',0,2],['Math.sqrt(9)',0,3]])assert.equal(h.context.compileExpression(source)(x),expected,source);
 for(const source of ['Math.random()','Math.sin.constructor(x)','window.Math.sin(x)'])assert.throws(()=>h.context.compileExpression(source),undefined,source);
});
test('native batches replace owned stable objects and preserve user moves without creating Widgets',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'flow',title:'Flow',items:[{id:'a',type:'rect',text:'Plan'},{id:'b',type:'text',text:'Verify'}]};
 const first=await h.mcpPresentPrimitives(session,args,'drawing',{});assert.equal(first.objectIds.length,2);assert.equal(h.context.state.images.length,1);assert.equal(h.context.state.textBoxes.length,1);assert.equal(h.saved.length,2);
 const shape=h.context.state.images[0];shape.x+=50;const moved=shape.x;
 const second=await h.mcpPresentPrimitives(session,{...args,items:[{id:'a',type:'ellipse',text:'Done'}]},'drawing',{});
 assert.equal(second.objectIds[0],first.objectIds[0]);assert.equal(shape.x,moved);assert.equal(h.context.state.textBoxes.length,0);
 const stranger={id:'image-999',x:0,y:0,w:100,h:100};h.context.state.images.push(stranger);
 await h.mcpPresentPrimitives(session,args,'drawing',{});assert.ok(h.context.state.images.includes(stranger));
 assert.equal(first.feedbackCursor,0);
});
test('invalid batch and revoked asynchronous preparation leave Canvas untouched',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'bad',title:'Bad',items:[{id:'a',type:'text',text:'Ready'},{id:'b',type:'rect',text:'x'.repeat(1000)}]};
 await assert.rejects(h.mcpPresentPrimitives(session,args,'drawing',{}),/label is too long/);assert.equal(h.saved.length,0);assert.equal(h.context.state.textBoxes.length,0);assert.equal(session.artifacts.size,0);
 h.context.renderedTextBoxRecord=async raw=>{h.context.state.userRevision++;return {id:'t',w:100,h:40,...raw};};
 await assert.rejects(h.mcpPresentPrimitives(session,{...args,items:[args.items[0]]},'drawing',{}));assert.equal(h.saved.length,0);
});
test('shape labels wrap by word, share a readable size and shrink alone when needed',()=>{
 const h=harness(),short='alpha bravo',medium='alpha bravo charlie delta echo foxtrot golf hotel india juliet',
  long='alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november';
 const scene=h.mcpPrimitiveLayout([
  {id:'a',type:'rect',x:0,y:0,width:216,height:116,text:short},
  {id:'b',type:'rect',x:0,y:200,width:216,height:116,text:medium},
  {id:'c',type:'rect',x:0,y:400,width:216,height:116,text:long},
  {id:'d',type:'rect',x:0,y:600,width:216,height:116,text:'One\nTwo'}]);
 const [a,b,c,d]=scene.items;
 assert.equal(a.fontSize,16);assert.equal(b.fontSize,16);assert.equal(c.fontSize,13);assert.equal(d.fontSize,16);
 assert.equal(d.label.lines.join('|'),'One|Two');
 assert.equal(b.label.lines.length,4);assert.equal(b.label.lines.join(' '),medium,'whole words stay together');
 assert.equal(c.label.lines.length,5);assert.equal(c.label.lines.join(' '),long);
 assert.throws(()=>h.mcpPrimitiveLayout([{id:'x',type:'rect',width:216,height:116,text:'x'.repeat(1000)}]),/label is too long/);
});
test('ellipse labels use about 0.7 of the box and CJK breaks between characters',()=>{
 const h=harness(),text='alpha bravo charlie delta echo foxtrot';
 assert.equal(h.mcpPrimitiveLayout([{id:'r',type:'rect',x:0,y:0,width:216,height:116,text}]).items[0].fontSize,18);
 assert.equal(h.mcpPrimitiveLayout([{id:'e',type:'ellipse',x:0,y:0,width:216,height:116,text}]).items[0].fontSize,16);
 const cjk=h.mcpPrimitiveLayout([{id:'c',type:'rect',x:0,y:0,width:216,height:116,text:'中文'.repeat(15)}]).items[0];
 assert.equal(cjk.fontSize,18);assert.equal(cjk.label.lines.map(line=>line.length).join(','),'18,12');
});
test('connectors meet the drawn rectangle and ellipse edges with a small gap',()=>{
 const h=harness(),scene=h.mcpPrimitiveLayout([
  {id:'a',type:'rect',x:0,y:0,width:200,height:100},
  {id:'b',type:'ellipse',x:400,y:0,width:200,height:100},
  {id:'e',type:'arrow',from:'a',to:'b'}]);
 assert.equal(scene.items[2].points.map(point=>`${point.x},${point.y}`).join(' '),'197,50 403,50');
});
test('connectors between the same pair run side by side and clear a labelled one',()=>{
 const h=harness(),scene=h.mcpPrimitiveLayout([
  {id:'a',type:'rect',x:0,y:0,width:200,height:100},
  {id:'b',type:'rect',x:400,y:0,width:200,height:100},
  {id:'ab',type:'arrow',from:'a',to:'b',text:'calls',fontSize:14},
  {id:'ba',type:'arrow',from:'b',to:'a'}]);
 const [out,back]=scene.items.slice(2),label=out.connectorLabel;
 assert.equal(Math.abs(out.points[0].y-back.points[0].y),14);
 assert.equal(label.size,14);assert.equal(label.lines.join('|'),'calls');assert.equal(label.x,300);assert.ok(label.y<out.points[0].y-6);
 assert.ok(out.box.y<=label.y-label.h/2&&out.box.y+out.box.h>=label.y+label.h/2);
 assert.ok(out.box.x<=label.x-label.w/2&&out.box.x+out.box.w>=label.x+label.w/2);
 const upright=h.mcpPrimitiveLayout([{id:'a',type:'rect',x:0,y:0,width:100,height:100},{id:'b',type:'rect',x:0,y:300,width:100,height:100},{id:'e',type:'arrow',from:'a',to:'b',text:'writes'}]).items[2];
 assert.ok(upright.connectorLabel.x>upright.points[0].x+6);assert.equal(upright.connectorLabel.y,200);
 // A labelled return connector puts its label on its own outer side, not across the other line.
 const pair=h.mcpPrimitiveLayout([{id:'a',type:'rect',x:0,y:0,width:200,height:100},{id:'b',type:'rect',x:400,y:0,width:200,height:100},{id:'ab',type:'arrow',from:'a',to:'b',text:'calls'},{id:'ba',type:'arrow',from:'b',to:'a',text:'replies'}]).items.slice(2);
 assert.ok(pair[0].connectorLabel.y<pair[0].points[0].y&&pair[0].points[0].y<pair[1].points[0].y&&pair[1].points[0].y<pair[1].connectorLabel.y-pair[1].connectorLabel.h/2);
 const vertical=h.mcpPrimitiveLayout([{id:'s',type:'rect',x:0,y:0,width:200,height:100},{id:'q',type:'ellipse',x:0,y:300,width:200,height:100},{id:'sq',type:'arrow',from:'s',to:'q',text:'events'},{id:'qs',type:'arrow',from:'q',to:'s'}]).items.slice(2);
 const otherX=vertical[1].points[0].x,labelBox=vertical[0].connectorLabel;
 assert.ok(otherX<labelBox.x-labelBox.w/2||otherX>labelBox.x+labelBox.w/2,'the label does not cross the return connector');
});
test('text alignment treats x as the start, centre or end edge',()=>{
 const h=harness();
 for(const [align,x] of [['start',500],['middle',450],['end',400]]){
  const item=h.mcpPrimitiveLayout([{id:'t',type:'text',text:'Heading',x:500,y:40,width:100,height:40,align}]).items[0];
  assert.equal(item.box.x,x,align);
 }
 assert.equal(h.mcpPrimitiveLayout([{id:'t',type:'text',text:'Heading',x:500,y:40,width:100,height:40}]).items[0].box.x,500);
});
test('middle-aligned text keeps x as its centre across updates',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'head',title:'Head',items:[{id:'h',type:'text',text:'Heading',x:500,y:40,width:100,align:'middle'}]};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 const text=h.context.state.textBoxes[0],origin=session.artifacts.get(args.artifactId).origin.x;
 assert.equal(text.x-origin,450);
 const frame={x:text.x,y:text.y};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 assert.deepEqual([h.context.state.textBoxes[0].x,h.context.state.textBoxes[0].y],[frame.x,frame.y]);
});
test('native raster draws wrapped label lines instead of characters',()=>{
 const h=harness(),calls=[],base=h.context.offscreen;
 h.context.offscreen=(w,height)=>{const canvas=base(w,height),context=canvas.getContext;canvas.getContext=()=>{const q=context();return new Proxy(q,{get:(target,key)=>key==='fillText'?(text=>calls.push(text)):target[key]||(()=>{})});};return canvas;};
 const item=h.mcpPrimitiveLayout([{id:'a',type:'rect',x:0,y:0,width:216,height:116,text:'alpha bravo charlie delta echo foxtrot golf hotel india juliet'}]).items[0];
 h.mcpPrimitiveRaster(item);
 assert.equal(calls.join('|'),item.label.lines.join('|'));assert.equal(calls.length,4);
});
test('updating one label reuses unchanged text and raster content',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'flow',title:'Flow',items:[{id:'a',type:'rect',text:'Plan'},{id:'b',type:'ellipse',text:'Build'},{id:'c',type:'text',text:'Review'}]};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 let encodes=0;h.context.canvasBlob=async()=>{encodes++;return{size:100};};h.context.renderedTextBoxRecord=async()=>{throw Error('unchanged text must not rerender');};
 await h.mcpPresentPrimitives(session,{...args,items:args.items.map(item=>item.id==='a'?{...item,text:'Done'}:item)},'drawing',{});
 assert.equal(encodes,1,'only the changed shape encodes a raster');
});


test('new native labels use text foreground while updates preserve the user foreground',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'hello',title:'Hello',items:[
  {id:'box',type:'rect',x:200,y:200,width:280,height:120,fill:'#ffffff'},
  {id:'label',type:'text',x:200,y:230,width:280,text:'Hello'}]};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 assert.equal(h.context.state.frontPlacedCanvasObjectKind,'text-box');
 assert.equal(h.context.state.frontCanvasObjectKind,'text-box');
 h.context.state.frontCanvasObjectKind=h.context.state.frontPlacedCanvasObjectKind='image';
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 assert.equal(h.context.state.frontPlacedCanvasObjectKind,'image');
 const shapes=harness();
 await shapes.mcpPresentPrimitives({artifacts:new Map()},{...args,items:[args.items[0]]},'drawing',{});
 assert.equal(shapes.context.state.frontPlacedCanvasObjectKind,'image');
});

for(const scale of [.1,.5,1,2])test(`native drawing uses author pixels at zoom ${scale} and keeps mapping on update`,async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'viewport',title:'Viewport',items:[
  {id:'a',type:'rect',x:0,y:0,width:200,height:100,strokeWidth:3},
  {id:'b',type:'text',x:300,y:0,width:200,fontSize:20,text:'Readable'},
  {id:'edge',type:'arrow',from:'a',to:'b',strokeWidth:3}]};
 h.context.state.scale=scale;
 const allocations=[];const offscreen=h.context.offscreen;
 h.context.offscreen=(w,h)=>{const canvas=offscreen(w,h),q=canvas.getContext('2d');canvas.getContext=()=>q;allocations.push(canvas);return canvas;};
 let placement;
 h.context.mcpPlanPlacement=(w,h)=>{placement={w,h};return {placement:{x:1000,y:1000},layout:{}};};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 const shape=h.context.state.images[0],edge=h.context.state.images[1],text=h.context.state.textBoxes[0],artifact=session.artifacts.get(args.artifactId);
 assert.equal(h.context.state.scale,scale);assert.equal(artifact.worldPerPixel,1/scale);
 assert.equal(placement.w*scale,500);assert.equal(shape.w*scale,200);assert.equal(shape.h*scale,100);
 assert.equal((text.x-shape.x)*scale,300);assert.equal(text.w*scale,200);assert.equal(text.h*scale,40);
 assert.equal(text.fontSize*text.w/text.image.width*scale,20);assert.equal(allocations[0].width,200);
 assert.equal(allocations[0].getContext('2d').lineWidth*shape.w/allocations[0].width*scale,3);
 const image=shape.image,textImage=text.image,origin={...artifact.origin};
 shape.x+=40/scale;text.x+=40/scale;const movedEdgeX=edge.x+40/scale;
 const frame={x:text.x,y:text.y,w:text.w,h:text.h};
 h.context.state.scale=2.5;
 h.context.renderedTextBoxRecord=async()=>{throw Error('unchanged text must be reused');};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 assert.equal(h.context.state.scale,2.5);assert.equal(session.artifacts.get(args.artifactId).worldPerPixel,1/scale);
 assert.deepEqual({...session.artifacts.get(args.artifactId).origin},origin);
 assert.deepEqual({x:text.x,y:text.y,w:text.w,h:text.h},frame);
 assert.equal(edge.x,movedEdgeX);assert.equal(shape.image,image);assert.equal(text.image,textImage);
 assert.equal(allocations.length,2,'translating both endpoints reuses connector raster');
});
test('legacy native artifacts keep world-unit geometry when updated at another zoom',async()=>{
 const h=harness(),session={artifacts:new Map()},args={artifactId:'legacy',items:[{id:'a',type:'text',text:'Legacy'}]};
 await h.mcpPresentPrimitives(session,args,'drawing',{});delete session.artifacts.get(args.artifactId).worldPerPixel;
 const text=h.context.state.textBoxes[0];text.w=350;text.h=60;h.context.state.scale=.1;
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 assert.equal(text.w,350);assert.equal(text.h,60);assert.equal(session.artifacts.get(args.artifactId).worldPerPixel,1);
});
for(const scale of [.1,.5,1,2])test(`native plot uses a bounded raster at zoom ${scale}`,async()=>{
 const h=harness(),session={artifacts:new Map()};h.context.state.scale=scale;
 h.context.plotObjectImage=async args=>({image:{width:args.w,height:args.h},blob:{size:100},logicalWidth:args.w,logicalHeight:args.h});
 const args={artifactId:'plot',expression:'x^2',width:900,height:600};
 await h.mcpPresentPrimitives(session,args,'plot',{});
 const plot=h.context.state.images[0];assert.equal(plot.w*scale,900);assert.equal(plot.h*scale,600);assert.equal(plot.image.width,900);
 plot.x+=20;plot.w*=1.2;const frame={x:plot.x,y:plot.y,w:plot.w,h:plot.h};h.context.state.scale=3;
 await h.mcpPresentPrimitives(session,{...args,expression:'x^3'},'plot',{});
 assert.deepEqual({x:plot.x,y:plot.y,w:plot.w,h:plot.h},frame);
});
test('small shapes retain author size and connectors follow a single moved node',async()=>{
 const h=harness(),session={artifacts:new Map()};h.context.state.scale=2;
 const args={artifactId:'small',items:[{id:'a',type:'rect',x:0,y:0,width:80,height:80},{id:'b',type:'rect',x:200,y:0,width:80,height:80},{id:'edge',type:'arrow',from:'a',to:'b'}]};
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 const [a,b,edge]=h.context.state.images,oldImage=edge.image;
 assert.equal(a.w,40);assert.equal(a.image.width,80);
 a.x+=10;b.h=60;h.context.state.scale=.1;
 await h.mcpPresentPrimitives(session,args,'drawing',{});
 const scene=h.mcpPrimitiveLayout([{...args.items[0],x:20},{...args.items[1],height:120},args.items[2]]),origin=session.artifacts.get(args.artifactId).origin;
 const expected=scene.items[2].box;
 assert.equal(edge.x,origin.x+expected.x*.5);assert.equal(edge.y,origin.y+expected.y*.5);
 assert.equal(edge.w,expected.w*.5);assert.equal(edge.h,expected.h*.5);
 assert.notEqual(edge.image,oldImage);assert.equal(a.w,40);assert.equal(b.h,60);
});


test('MCP native text stages IDs and passes execution independently of raster scale',async()=>{
 const h=harness(),session={artifacts:new Map()},execution={kind:'mcp',controller:new AbortController()};h.context.state.nextTextBoxId=7;
 h.context.canvasAgentAssertToolExecution=value=>{if(value.controller.signal.aborted)throw Error('cancelled');};
 h.context.renderedTextBoxRecord=async(raw,pixelRatio,owner)=>{
   assert.equal(pixelRatio,undefined);assert.equal(owner.controller,execution.controller);assert.equal(h.context.state.nextTextBoxId,7);
   return {...raw,id:`text-box-${owner.nextTextBoxId++}`,w:100,h:40,image:{width:100,height:40}};
 };
 const result=await h.mcpPresentPrimitives(session,{artifactId:'text',items:[{id:'label',type:'text',text:'Ready'}]},'drawing',execution);
 assert.equal(result.objectIds[0],'text-box-7');assert.equal(h.context.state.nextTextBoxId,8);
});
test('canceling native text preparation does not allocate live IDs or continue the batch',async()=>{
 const h=harness(),session={artifacts:new Map()},execution={kind:'mcp',controller:new AbortController()};h.context.state.nextTextBoxId=7;let calls=0;
 h.context.canvasAgentAssertToolExecution=value=>{if(value.controller.signal.aborted)throw Error('cancelled');};
 h.context.renderedTextBoxRecord=async(raw,pixelRatio,owner)=>{calls++;execution.controller.abort();return {...raw,id:`text-box-${owner.nextTextBoxId++}`,w:100,h:40};};
 await assert.rejects(h.mcpPresentPrimitives(session,{artifactId:'text',items:[{id:'one',type:'text',text:'One'},{id:'two',type:'text',text:'Two'}]},'drawing',execution),/cancelled/);
 assert.equal(calls,1);assert.equal(h.context.state.nextTextBoxId,7);assert.equal(h.saved.length,0);assert.equal(session.artifacts.size,0);
});
