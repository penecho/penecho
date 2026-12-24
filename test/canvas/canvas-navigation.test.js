'use strict';
require('../helpers/safety.js');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=require("../helpers/source.js").source("apps/web/canvas/app/canvas-navigation.js");
function harness(overrides={}) {
 const changes=[],widgets=[{id:'rear'},{id:'front'}];
 const state={mode:'pen',viewMode:false,viewTool:'hand',spacePan:false,interactingWidgetId:null,navigationLocked:false,scale:1,panX:0,panY:0,widgets,...overrides};
 const classList={toggle(name,value){changes.push([name,value]);}},view={classList},screen={};
 const ctx={setCanvasMode(mode){state.mode=mode;},state,view,screen,Math,Number,Boolean,document:{querySelector:()=>null,activeElement:null},window:{PenEchoStudioNavigator:{flushMcpFollow(){changes.push(['flush']);}}},syncWidgetHostStates(){},syncCanvasPlacedInputRegions(){},resetCanvasCursor(){},requestInteractionLayerRender(){},visibleWidgets:()=>widgets,clientPoint:e=>({x:e.clientX,y:e.clientY}),handObjectToolbarTargetAtPoint:()=>({kind:'widget',object:widgets[1]}),canvasViewportMetrics:()=>({width:1000,height:800}),moveCanvas:(dx,dy)=>{state.panX+=dx;state.panY+=dy;},zoomCanvasAt:(x,y,delta)=>{changes.push(['zoom',x,y,delta]);},requestCoordinatesUpdate(){},wheelNavigating(){}};
 const api=vm.runInNewContext(`${source.slice(0,source.indexOf("\n  document.querySelector('#canvasViewHand')"))};({enterWidgetInteraction,canvasWidgetSelectionEnabled,canvasWidgetInteractive,canvasWidgetAtEvent,setWidgetInteraction,setCanvasViewTool,setSpacePan,handleCanvasWheel,beginCanvasTrackpadGesture,updateCanvasTrackpadGesture,endCanvasTrackpadGesture})`,ctx);
 const wheel=(values={})=>{let prevented=false;const event={target:view,deltaX:0,deltaY:0,deltaMode:0,clientX:200,clientY:300,preventDefault(){prevented=true;},...values};api.handleCanvasWheel(event);return prevented;};
 return {api,state,changes,widgets,wheel,view,ctx};
}
test('two-axis scroll pans without scaling, follows shift and deltaMode, and ignores zero events',()=>{
 const h=harness();assert.equal(h.wheel({deltaX:20,deltaY:-30}),true);assert.equal(h.state.panX,-20);assert.equal(h.state.panY,30);assert.equal(h.changes.length,0);
 h.wheel({shiftKey:true,deltaY:4,deltaMode:1});assert.equal(h.state.panX,-84);assert.equal(h.state.panY,30);
 h.wheel({deltaY:1,deltaMode:2});assert.equal(h.state.panY,-770);
 h.wheel();assert.equal(h.changes.length,0);assert.equal(h.state.scale,1);
});
test('pinch-style Ctrl wheel, Cmd wheel and explicit preference zoom at the pointer',()=>{
 for(const options of [{ctrlKey:true},{metaKey:true}]){const h=harness();h.wheel({deltaY:-40,...options});assert.deepEqual(h.changes,[['zoom',200,300,-40]]);assert.equal(h.state.panX,0);}
 const h=harness({wheelZoom:true});h.wheel({deltaY:20});assert.deepEqual(h.changes,[['zoom',200,300,20]]);
});
test('wheel never steals panel scrolling and cannot change camera during drawing, dragging or a navigation lock',()=>{
 const h=harness();assert.equal(h.wheel({target:{closest:()=>null},deltaY:30}),false);assert.equal(h.state.panY,0);
 for(const state of [{navigationLocked:true},{drawing:{}},{widgetGesture:{}},{selectionGesture:{}},{trackpadGesture:{}}]){const h=harness(state);h.wheel({deltaY:30,ctrlKey:true});assert.equal(h.changes.length,0);assert.equal(h.state.panY,0);}
});
test('Hand and View use every Widget directly; View has no Select tool and never enlarges',()=>{
 const h=harness();assert.equal(h.api.setWidgetInteraction(h.widgets[1]),false);
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),false);
 h.state.mode='hand';assert.equal(h.api.canvasWidgetSelectionEnabled(),false);
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),true);
 assert.equal(h.state.interactingWidgetId,null,'native Hand input does not enter presentation');
 h.state.viewMode=true;h.state.mode='pen';assert.equal(h.api.canvasWidgetSelectionEnabled(),false);
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),true);
 h.api.setCanvasViewTool('select');assert.equal(h.state.viewTool,'hand');assert.equal(h.api.canvasWidgetSelectionEnabled(),false);
 assert.equal(h.api.enterWidgetInteraction(h.widgets[1],{maximized:true}),false);assert.equal(h.state.interactingWidgetId,null);
 assert.equal(h.api.setWidgetInteraction(h.widgets[1],{inPlace:true}),false);
});
test('only the hit front shell can be selected; activating it does not reorder Widgets',()=>{
 const h=harness({mode:'pen'});
 const shell={dataset:{widgetId:'front'}};const hit=h.api.canvasWidgetAtEvent({target:{closest:()=>shell}});assert.equal(hit,h.widgets[1]);
 h.api.setWidgetInteraction(h.widgets[0],{inPlace:true});h.api.setWidgetInteraction(hit,{inPlace:true});
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),false);assert.deepEqual(h.widgets.map(w=>w.id),['rear','front']);
 assert.equal(h.api.setWidgetInteraction({id:'outside'}),false);
});
test('temporary Space pan suspends and restores native Widget interaction without changing the tool',()=>{
 const h=harness({mode:'hand'});h.api.enterWidgetInteraction(h.widgets[0]);
 h.api.setSpacePan(true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),false);assert.equal(h.state.mode,'hand');
 h.api.setSpacePan(false);assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);
});
test('Safari gesture scale is cumulative, and wheel cannot double-apply the same pinch',()=>{
 const h=harness(),e=scale=>({target:h.view,scale,clientX:5,clientY:7,preventDefault(){}});
 h.api.beginCanvasTrackpadGesture(e(1));h.api.updateCanvasTrackpadGesture(e(1.5));h.wheel({ctrlKey:true,deltaY:-30});h.api.updateCanvasTrackpadGesture(e(2));
 assert.equal(h.changes.length,2);assert.ok(Math.abs(h.changes[0][3]+h.changes[1][3]+Math.log(2)/.002)<1e-8);
 h.api.endCanvasTrackpadGesture(e(2));assert.equal(h.state.trackpadGesture,null);assert.deepEqual(h.changes.at(-1),['flush']);
});
test('continuous zoom preserves its anchor, cancels on equal inverse deltas and ignores zero',()=>{
 const runtime=require("../helpers/source.js").source("apps/web/canvas/app/canvas-runtime.js");
 const start=runtime.indexOf('  function zoomCanvasAt('),end=runtime.indexOf('\n  function valid(',start);
 const state={scale:.5,panX:-400,panY:75,navigationLocked:false};
 const zoom=vm.runInNewContext(`(${runtime.slice(start,end).trim()})`,{state,canvasClientPosition:(x,y)=>({x,y}),requestCoordinatesUpdate(){},requestCanvasNavigationPreview(){},wheelNavigating(){}});
 const anchor=[(200-state.panX)/state.scale,(300-state.panY)/state.scale];
 zoom(200,300,-17);assert.ok(Math.abs((200-state.panX)/state.scale-anchor[0])<1e-9);assert.ok(Math.abs((300-state.panY)/state.scale-anchor[1])<1e-9);
 zoom(200,300,17);assert.ok(Math.abs(state.scale-.5)<1e-10);assert.ok(Math.abs(state.panX+400)<1e-9);
 const before={...state};assert.equal(zoom(200,300,0),false);assert.deepEqual(state,before);
});

test('interactive Widget shell retains plain wheel, while zoom keys and pinch zoom the Canvas as its page does',()=>{
 const h=harness({mode:'hand'});h.api.enterWidgetInteraction(h.widgets[0]);
 const target={closest:s=>s==='.canvas-widget'?{dataset:{widgetId:'rear'}}:null};
 assert.equal(h.wheel({target,deltaY:30}),false);assert.equal(h.state.panY,0);
 assert.equal(h.wheel({target,deltaY:30,ctrlKey:true}),true);assert.equal(h.changes.filter(c=>c[0]==='zoom').length,1);
 let prevented=false;h.api.beginCanvasTrackpadGesture({target,scale:1,preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(h.state.trackpadGesture.scale,1);h.state.trackpadGesture=null;
 h.wheel({deltaY:20});assert.equal(h.state.panY,-20);
});

function gestureHarness(overrides={}) {
 const calls=[],listeners={},widgets=overrides.widgets||[{id:'rear'},{id:'front'}];
 const state={mode:'pen',viewMode:false,viewTool:'hand',spacePan:false,interactingWidgetId:null,navigationLocked:false,scale:1,panX:0,panY:0,handToolbarTargets:new Map(),...overrides,widgets};
 const view={classList:{toggle(){}},clientWidth:1000,clientHeight:800,addEventListener(type,listener){(listeners[type]||(listeners[type]=[])).push(listener);}};
 const ctx={state,view,screen:{},Math,Number,Boolean,String,JSON,
  document:{querySelector:()=>null,activeElement:null},
  window:{addEventListener(){},PenEchoStudioNavigator:{flushMcpFollow(){}}},
  localStorage:{setItem(){},getItem:()=>null},
  syncWidgetHostStates(){},syncCanvasPlacedInputRegions(){},resetCanvasCursor(){},requestInteractionLayerRender(){},requestCoordinatesUpdate(){},wheelNavigating(){},
  visibleWidgets:()=>widgets,clientPoint:e=>({x:e.clientX,y:e.clientY}),
  widgetPointerHit:()=>null, // This harness exercises Widget body activation, outside resize zones.
  handObjectToolbarTargetAtPoint:()=>({kind:'widget',object:widgets[1]}),
  canvasViewportMetrics:()=>({width:1000,height:800}),
  showHandObjectToolbar:(kind,object)=>{calls.push(['toolbar',kind,object?.id]);return true;},
  setCanvasMode:(mode)=>{calls.push(['mode',mode]);state.mode=mode;}};
 vm.runInNewContext(source,ctx);
 const fire=(type,values={})=>{const event={target:{},clientX:400,clientY:300,preventDefault(){event.prevented=true;},...values};for(const listener of listeners[type]||[])listener(event);return event;};
 return {state,calls,widgets,fire};
}
test('right-click lists the Widget toolbar and double-click enters interaction in place from Hand, never in View',()=>{
 const hand=gestureHarness({mode:'hand'});
 const menu=hand.fire('contextmenu');
 assert.equal(menu.prevented,true);assert.deepEqual(hand.calls,[['toolbar','widget','front']]);
 hand.fire('dblclick');
 assert.equal(hand.calls.some(call=>call[0]==='mode'),false);
 assert.equal(hand.state.mode,'hand');assert.equal(hand.state.interactingWidgetId,'front');assert.equal(hand.state.widgetInteractionInPlace,true);

 const view=gestureHarness({viewMode:true,viewTool:'hand'});
 view.fire('dblclick');view.fire('contextmenu');
 assert.equal(view.state.viewTool,'hand');assert.equal(view.state.interactingWidgetId,null);assert.deepEqual(view.calls,[]);

 const pen=gestureHarness({mode:'pen'});
 pen.fire('dblclick');
 assert.equal(pen.state.interactingWidgetId,null);assert.deepEqual(pen.calls,[]);

 const chrome=gestureHarness({mode:'hand'});
 chrome.fire('contextmenu',{target:{closest:()=>({})}});
 assert.deepEqual(chrome.calls,[]);

 const pending=gestureHarness({mode:'hand',widgets:[{id:'rear'},{id:'front',pending:true}]});
 pending.fire('contextmenu');
 assert.deepEqual(pending.calls,[]);

 const active=gestureHarness({mode:'hand',interactingWidgetId:'front'});
 active.fire('contextmenu');
 active.fire('dblclick');
 assert.deepEqual(active.calls,[]);assert.equal(active.state.interactingWidgetId,'front');
});

test('explicit widget Use keeps the editing tool and isolates input outside Hand',()=>{
 for(const mode of ['hand','pen','select','eraser','area-eraser','text']){
  const h=harness({mode});
  assert.equal(h.api.enterWidgetInteraction(h.widgets[0]),true);
  assert.equal(h.state.mode,mode);
  assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);
  assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),mode==='hand');
  h.api.enterWidgetInteraction(h.widgets[1]);
  assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),true);
  h.api.setWidgetInteraction(null);
  assert.equal(h.state.mode,mode);
  assert.equal(h.state.interactingWidgetId,null);
  assert.equal(h.state.widgetInteractionInPlace,false);
  assert.equal(h.state.widgetInteractionReturnTool,null);
 }
});
test('implicit Hand input excludes pending, replaced and detached widgets and suspends for Space',()=>{
 const h=harness({mode:'hand'}),widget=h.widgets[0];
 assert.equal(h.api.canvasWidgetInteractive(widget),true);
 widget.pending=true;assert.equal(h.api.canvasWidgetInteractive(widget),false);
 widget.pending=false;widget.hiddenForReplacement=true;assert.equal(h.api.canvasWidgetInteractive(widget),false);
 widget.hiddenForReplacement=false;assert.equal(h.api.canvasWidgetInteractive({id:'detached'}),false);
 h.api.setSpacePan(true);assert.equal(h.api.canvasWidgetInteractive(widget),false);
 h.api.setSpacePan(false);assert.equal(h.api.canvasWidgetInteractive(widget),true);
 const target={closest:()=>({dataset:{widgetId:widget.id}})};
 assert.equal(h.wheel({target,deltaY:40}),false,'native widget scrolling does not pan the Canvas');
 assert.equal(h.state.panY,0);
});
test('in-place interaction is suspended by temporary Space pan and never enabled implicitly',()=>{
 const h=harness({mode:'pen'});
 assert.equal(h.api.setWidgetInteraction(h.widgets[0]),false);
 h.api.enterWidgetInteraction(h.widgets[0]);
 h.api.setSpacePan(true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),false);
 h.api.setSpacePan(false);assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);
});
test('View mode leaves both its own tool and the editing tool unchanged when a Widget is used',()=>{
 const h=harness({viewMode:true,viewTool:'hand',mode:'pen'});
 assert.equal(h.api.enterWidgetInteraction(h.widgets[0]),false);
 assert.equal(h.state.viewTool,'hand');
 assert.equal(h.state.mode,'pen');
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);
});

test('a front image blocks the HTML shell beneath it without blocking exposed or maximized Widgets',()=>{
 const h=harness({mode:'select'});
 const event={clientX:20,clientY:30,target:{closest:()=>({dataset:{widgetId:'front'}})}};
 h.ctx.handObjectToolbarTargetAtPoint=()=>({kind:'image',object:{id:'image-1'}});
 assert.equal(h.api.canvasWidgetAtEvent(event),null);
 h.ctx.handObjectToolbarTargetAtPoint=()=>({kind:'widget',object:h.widgets[1]});
 assert.equal(h.api.canvasWidgetAtEvent(event),h.widgets[1]);
 h.ctx.handObjectToolbarTargetAtPoint=()=>null;
 assert.equal(h.api.canvasWidgetAtEvent(event),h.widgets[1]);
 h.ctx.handObjectToolbarTargetAtPoint=()=>({kind:'image',object:{id:'image-1'}});
 h.widgets[1].maximized=true;
 assert.equal(h.api.canvasWidgetAtEvent(event),h.widgets[1]);
});

 test('Lasso only activates Widgets explicitly and returns to Lasso on exit',()=>{
  for(const mode of ['hand','pen','eraser']){
   const h=harness({mode:'select',widgetReturnMode:mode});
   assert.equal(h.api.canvasWidgetSelectionEnabled(),false);
   assert.equal(h.api.setWidgetInteraction(h.widgets[0]),false);
   assert.equal(h.api.enterWidgetInteraction(h.widgets[0]),true);
   assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);
   assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),false);
   assert.equal(h.state.mode,'select');
   h.api.setWidgetInteraction(null);
   assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),false);
   assert.equal(h.state.mode,'select');
  }
  const h=harness({viewMode:true,viewTool:'hand'});
  assert.equal(h.api.enterWidgetInteraction(h.widgets[0]),false);
  assert.equal(h.state.viewTool,'hand');
 });

test('Lasso double-click activates a Widget while context menus keep their existing behavior',()=>{
 const h=gestureHarness({mode:'select'});
 h.fire('contextmenu');
 assert.deepEqual(h.calls,[]);
 h.fire('dblclick');
 assert.equal(h.state.interactingWidgetId,'front');
 assert.equal(h.state.widgetInteractionInPlace,true);
 assert.equal(h.state.mode,'select');
});

test('Lasso double-click ignores toolbar controls, Space pan and pending Widgets',()=>{
 for(const options of [{spacePan:true},{widgets:[{id:'rear'},{id:'front',pending:true}]}]){
  const h=gestureHarness({mode:'select',...options});h.fire('dblclick');
  assert.equal(h.state.interactingWidgetId,null);
 }
 const h=gestureHarness({mode:'select'});
 h.fire('dblclick',{target:{closest:()=>({})}});
 assert.equal(h.state.interactingWidgetId,null);
});
test('View mode uses every Widget directly, alone or among other content',()=>{
 const h=harness({viewMode:true,viewTool:'hand'});
 assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),true);
 h.api.setSpacePan(true);assert.equal(h.api.canvasWidgetInteractive(h.widgets[0]),false);h.api.setSpacePan(false);
 h.widgets[1].pending=true;assert.equal(h.api.canvasWidgetInteractive(h.widgets[1]),false);
 assert.equal(h.api.canvasWidgetInteractive({id:'detached'}),false);
});
test('a live Widget forwards pinch and leftover scroll to the Canvas at the right point',()=>{
 const start=source.indexOf('  function handleWidgetCanvasWheel('),end=source.indexOf('\n  // A Canvas opens framed',start);
 const calls=[],state={},widget={frame:{clientWidth:1000,clientHeight:500,getBoundingClientRect:()=>({left:100,top:50,width:500,height:250})}};let live=true;
 const handle=vm.runInNewContext(`(${source.slice(start,end).trim()})`,{state,Math,Number,canvasWidgetInteractive:()=>live,
  zoomCanvasAt:(...a)=>(calls.push(['zoom',...a]),true),moveCanvas:(...a)=>(calls.push(['move',...a]),true),requestCoordinatesUpdate(){},wheelNavigating(){}});
 assert.equal(handle(widget,{zoom:true,x:200,y:100,dx:0,dy:-12}),true);assert.deepEqual(calls.pop(),['zoom',200,100,-12]);
 assert.equal(handle(widget,{zoom:false,x:0,y:0,dx:5,dy:30}),true);assert.deepEqual(calls.pop(),['move',-5,-30]);
 state.wheelZoom=true;handle(widget,{zoom:false,x:0,y:0,dx:0,dy:30});assert.equal(calls.pop()[0],'zoom');state.wheelZoom=false;
 state.drawing={};assert.equal(handle(widget,{zoom:true,x:0,y:0,dx:0,dy:1}),false);state.drawing=null;
 live=false;assert.equal(handle(widget,{zoom:true,x:0,y:0,dx:0,dy:1}),false);live=true;
 assert.equal(handle({...widget,maximized:true},{zoom:true,x:0,y:0,dx:0,dy:1}),false);
 assert.equal(handle(widget,{zoom:true,x:NaN,y:0,dx:0,dy:1}),false);assert.equal(calls.length,0);
});

test('Ctrl/Cmd wheel and pinch anywhere on the Canvas page never zoom the whole page',()=>{
 const mkEl=(selectors=[],insideView=true)=>({closest:s=>selectors.some(sel=>s.includes(sel))?{}:null,_insideView:insideView});
 const toolbar=mkEl([],true);
 for(const key of ['ctrlKey','metaKey']){
  const h=harness();assert.equal(h.wheel({target:toolbar,deltaY:-40,[key]:true}),true,`${key} over a viewport control prevents page zoom`);
  assert.deepEqual(h.changes,[['zoom',200,300,-40]]);
 }
 // Floating bottom dock and AI bar live under .topbar outside #viewport, yet float over Canvas.
 for(const dockSel of ['.tool-group.primary-tools','.ai-tools-section']){
  const h=harness();h.view.contains=el=>Boolean(el?._insideView);
  const dockBtn=mkEl([dockSel],false);
  assert.equal(h.wheel({target:dockBtn,deltaY:-30,metaKey:true}),true,`Cmd+wheel over ${dockSel} prevents page zoom`);
  assert.deepEqual(h.changes,[['zoom',200,300,-30]],`and zooms the Canvas over ${dockSel}`);
 }
 // Topbar chrome, dialogs, note library, popovers, and enlarged Widgets (including Safari Text-node targets) block page zoom without moving Canvas.
 for(const blocked of [
  {name:'enlarged Widget',target:mkEl(['.widget-maximized'],true)},
  {name:'Safari Text node in enlarged Widget',target:{parentElement:mkEl(['.widget-maximized'],true)}},
  {name:'dialog overlay',target:mkEl(['[role="dialog"]'],true)},
  {name:'note library',target:mkEl(['.note-library'],false)},
  {name:'dock popover',target:mkEl(['.tool-group.primary-tools','.pen-size-popover'],false)},
  {name:'topbar header outside dock',target:mkEl(['.topbar'],false)},
  {name:'studio sidebar',target:mkEl(['#studioNavigator'],false)},
 ]){
  const h=harness();h.view.contains=el=>Boolean(el?._insideView);
  assert.equal(h.wheel({target:blocked.target,deltaY:30,metaKey:true}),true,`${blocked.name} prevents page zoom`);
  assert.equal(h.changes.length,0,`${blocked.name} does not move the Canvas`);
  let startPrev=false,changePrev=false,endPrev=false;
  h.api.beginCanvasTrackpadGesture({target:blocked.target,scale:1,preventDefault(){startPrev=true;}});
  h.api.updateCanvasTrackpadGesture({target:blocked.target,scale:1.2,preventDefault(){changePrev=true;}});
  h.api.endCanvasTrackpadGesture({target:blocked.target,scale:1.2,preventDefault(){endPrev=true;}});
  assert.deepEqual([startPrev,changePrev,endPrev],[true,true,true],`${blocked.name} blocks all Safari pinch phases`);
  assert.equal(h.state.trackpadGesture,undefined);assert.equal(h.changes.length,0);
 }
 const h=harness({mode:'hand'});h.api.enterWidgetInteraction(h.widgets[0]);
 assert.equal(h.wheel({target:{closest:s=>s==='.canvas-widget'?{dataset:{widgetId:'rear'}}:null},deltaY:30,ctrlKey:true}),true);
 assert.deepEqual(h.changes.filter(c=>c[0]==='zoom'),[['zoom',200,300,30]]);
 const plain=harness();assert.equal(plain.wheel({target:toolbar,deltaY:30}),false,'plain scroll over panels stays theirs');
 let prevented=false;const g=harness();g.api.beginCanvasTrackpadGesture({target:toolbar,scale:1,preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(g.state.trackpadGesture.scale,1);
});
test('zoom-key wheel and pinch are caught at window capture before floating toolbars and panels',()=>{
 const boot=require("../helpers/source.js").source("apps/web/canvas/app/ui-bootstrap.js");
 assert.match(boot,/window\.addEventListener\("wheel", event => \{ if \(event\.ctrlKey \|\| event\.metaKey\) handleCanvasWheel\(event\); \}, \{ passive:false, capture:true \}\)/);
 assert.match(boot,/view\.addEventListener\("wheel", event => \{ if \(!event\.ctrlKey && !event\.metaKey\) handleCanvasWheel\(event\); \}, \{ passive:false \}\)/);
 assert.match(boot,/window\.addEventListener\("gesturestart", beginCanvasTrackpadGesture, \{ passive:false, capture:true \}\)/);
 assert.match(boot,/window\.addEventListener\("gesturechange", updateCanvasTrackpadGesture, \{ passive:false, capture:true \}\)/);
 assert.match(boot,/window\.addEventListener\("gestureend", endCanvasTrackpadGesture, \{ passive:false, capture:true \}\)/);
});
test('Widget iframe keeps Ctrl/Cmd wheel and Safari pinch from zooming the whole page in every state',()=>{
 const host=require("../helpers/source.js").source("apps/web/widget-host/widget-host.js");
 const start=host.indexOf('addEventListener("wheel", event => {\n      if (!widgetState.maximized');
 assert.ok(start>0);const end=host.indexOf('let presentationTouch = null;',start);assert.ok(end>start);
 const listeners={},posted=[],widgetState={maximized:true,interactive:false};
 vm.runInNewContext(host.slice(start,end),{addEventListener:(type,fn)=>(listeners[type]||(listeners[type]=[])).push(fn),widgetState,innerHeight:800,document:{scrollingElement:null,documentElement:null},getComputedStyle:()=>({overflowX:'visible',overflowY:'visible'}),parent:{postMessage:(msg)=>posted.push(msg)},nestedPresentationScroller:()=>false,runtimeVersion:1});
 const fire=(type,ev)=>{let prevented=false;for(const fn of listeners[type]||[])fn({deltaX:0,deltaY:30,deltaMode:0,clientX:10,clientY:20,scale:1.2,defaultPrevented:false,preventDefault(){prevented=true;},...ev});return prevented;};
 // Enlarged Widget: blocks Ctrl/Cmd wheel and Safari gestures, sends no scroll/zoom messages.
 for(const key of ['ctrlKey','metaKey'])assert.equal(fire('wheel',{[key]:true}),true,`maximized ${key}`);
 for(const type of ['gesturestart','gesturechange','gestureend'])assert.equal(fire(type,{}),true,`maximized ${type}`);
 assert.equal(posted.length,0);
 // Non-interactive Widget: still blocks Ctrl/Cmd wheel and Safari gestures without forwarding.
 widgetState.maximized=false;widgetState.interactive=false;
 for(const key of ['ctrlKey','metaKey'])assert.equal(fire('wheel',{[key]:true}),true,`non-interactive ${key}`);
 for(const type of ['gesturestart','gesturechange','gestureend'])assert.equal(fire(type,{}),true,`non-interactive ${type}`);
 assert.equal(posted.length,0);
 // Interactive Widget with zero-delta Ctrl+wheel still blocks browser zoom without posting.
 widgetState.interactive=true;
 assert.equal(fire('wheel',{ctrlKey:true,deltaX:0,deltaY:0}),true,'zero-delta ctrl+wheel prevented');
 assert.equal(posted.length,0);
 // Interactive Widget with real Cmd+wheel blocks page zoom and forwards canvas zoom.
 assert.equal(fire('wheel',{metaKey:true,deltaY:-24}),true);
 assert.equal(posted.length,1);assert.equal(posted[0].type,'penecho-widget-canvas-wheel');assert.equal(posted[0].zoom,true);
});
