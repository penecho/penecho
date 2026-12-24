require('../helpers/safety.js');
// Arranging the three diagrams by hand: direction, moved boxes, participant order,
// keeping the arrangement on resize, and the lines drawn around a moved box.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {parseHTML}=require('../helpers/dom.js');
const {validateWorkflow}=require('../../packages/diagrams/workflow/schema.js');
const {validateSequence}=require('../../packages/diagrams/sequence/schema.js');
const {validateArchitecture}=require('../../packages/diagrams/architecture/schema.js');
const dir=path.join(__dirname,'../fixtures/diagrams');
const first=kind=>{
  for(const file of fs.readdirSync(path.join(dir,kind)).filter(f=>f.endsWith('.json')).sort()){
    const value=JSON.parse(fs.readFileSync(path.join(dir,kind,file),'utf8'));
    if(value.version===1)return value;
  }
  throw new Error(`no ${kind} fixture`);
};
const workflow=JSON.parse(fs.readFileSync(path.join(dir,'workflow/wf-07-onboarding-groups.json'),'utf8'));
const edit=()=>import('../../packages/diagrams/editor/edit.mjs');
const codeOf=fn=>{try{fn();}catch(error){return error.code;}return null;};

test('the schemas accept a saved arrangement and refuse a broken one',()=>{
  const id=workflow.nodes[1].id;
  validateWorkflow({...workflow,direction:'DOWN',arrange:{moved:{[id]:[40,-12]},width:640}});
  const arch=first('architecture');validateArchitecture({...arch,arrange:{moved:{[arch.nodes[0].id]:[5,5]}}});
  validateSequence({...first('sequence'),arrange:{width:960}});
  assert.throws(()=>validateWorkflow({...workflow,arrange:{moved:{nobody:[1,1]}}}),/unknown node/);
  assert.throws(()=>validateWorkflow({...workflow,arrange:{moved:{[id]:[1]}}}),/\[dx, dy\]/);
  assert.throws(()=>validateWorkflow({...workflow,arrange:{width:3.5}}),/arrange\.width/);
  assert.throws(()=>validateWorkflow({...workflow,arrange:{pinned:true}}),/not supported/);
  assert.throws(()=>validateSequence({...first('sequence'),arrange:{moved:{}}}),/not supported/);
});

test('moving, direction, reset and keep-on-resize change only the arrangement and never the input',async()=>{
  const E=await edit(),before=JSON.stringify(workflow),id=workflow.nodes[2].id;
  let {data}=E.moveEntity('workflow',workflow,id,[30.4,-18.6]);
  assert.deepEqual(data.arrange,{moved:{[id]:[30,-19]}});
  assert.deepEqual(data.nodes,workflow.nodes);assert.deepEqual(data.edges,workflow.edges);
  ({data}=E.setArrangeWidth('workflow',data,640));
  assert.deepEqual(data.arrange,{moved:{[id]:[30,-19]},width:640});
  const back=E.moveEntity('workflow',data,id,[0,0]).data;
  assert.deepEqual(back.arrange,{width:640},'a box moved back to its own place is no longer saved as moved');
  const down=E.setDirection('workflow',data,'DOWN').data;
  assert.equal(down.direction,'DOWN');assert.deepEqual(down.arrange,{width:640},'a new direction puts moved boxes back');
  const auto=E.setDirection('workflow',down,null).data;assert.equal('direction' in auto,false);
  assert.equal('arrange' in E.setArrangeWidth('workflow',E.resetArrangement('workflow',data).data,null).data,false,'an empty arrangement leaves no trace');
  assert.equal(JSON.stringify(workflow),before);
  assert.equal(codeOf(()=>E.moveEntity('workflow',workflow,'nobody',[1,1])),'unknownEntity');
  assert.equal(codeOf(()=>E.setDirection('workflow',workflow,'LEFT')),'invalid');
  assert.equal(codeOf(()=>E.setDirection('sequence',first('sequence'),'DOWN')),'invalid');
  assert.equal(codeOf(()=>E.moveEntity('sequence',first('sequence'),first('sequence').participants[0].id,[1,1])),'invalid');
});

test('removing a moved box forgets its place, and the result is still valid',async()=>{
  const E=await edit(),arch=first('architecture'),id=arch.nodes[0].id,other=arch.nodes[1].id;
  const moved=E.moveEntity('architecture',E.moveEntity('architecture',arch,id,[10,10]).data,other,[5,0]).data;
  const {data}=E.removeEntity('architecture',moved,id);
  assert.deepEqual(data.arrange,{moved:{[other]:[5,0]}});
  validateArchitecture(data);
});

test('a participant can be moved to any place in a sequence',async()=>{
  const E=await edit(),seq=first('sequence'),ids=seq.participants.map(p=>p.id),last=ids.at(-1);
  const {data}=E.moveParticipant(seq,last,0);
  assert.deepEqual(data.participants.map(p=>p.id),[last,...ids.slice(0,-1)]);
  assert.deepEqual(data.messages,seq.messages);
  assert.deepEqual(E.moveParticipant(seq,ids[0],99).data.participants.map(p=>p.id),[...ids.slice(1),ids[0]]);
  assert.equal(codeOf(()=>E.moveParticipant(seq,'nobody',0)),'unknownEntity');
});

test('a moved box takes its lines and its frame with it, and nothing else moves',async()=>{
  const ELK=require('elkjs/lib/elk.bundled.js'),{layoutWorkflow}=await import('../../packages/diagrams/workflow/layout.mjs');
  const {applyMoved}=await import('../../packages/diagrams/editor/arrange.mjs'),{renderSvg}=await import('../../packages/diagrams/workflow/render.mjs');
  const layout=await layoutWorkflow(workflow,new ELK(),undefined,{width:1280});
  assert.equal(applyMoved(layout,undefined).nodes,layout.nodes,'no arrangement leaves the automatic layout as it is');
  const node=layout.nodes.find(n=>n.group)||layout.nodes[1],offset=[140,90];
  const view=applyMoved(layout,{[node.id]:offset}),[sx,sy]=view.shift;
  for(const n of layout.nodes){
    const now=view.nodes.find(v=>v.id===n.id),[dx,dy]=n.id===node.id?offset:[0,0];
    assert.deepEqual([now.x,now.y],[n.x+dx+sx,n.y+dy+sy],n.id);
  }
  const now=view.nodes.find(n=>n.id===node.id);assert.equal(now.moved,true);
  const inside=(p,r)=>p[0]>=r.x-1&&p[0]<=r.x+r.width+1&&p[1]>=r.y-1&&p[1]<=r.y+r.height+1;
  for(const edge of view.edges){
    const old=layout.edges.find(e=>e.id===edge.id);
    if(edge.from!==node.id&&edge.to!==node.id){assert.deepEqual(edge.sections,old.sections.map(points=>points.map(([x,y])=>[x+sx,y+sy])));continue;}
    const points=edge.sections.flat(),from=view.nodes.find(n=>n.id===edge.from),to=view.nodes.find(n=>n.id===edge.to);
    assert.ok(inside(points[0],from),`${edge.id} starts on its source`);assert.ok(inside(points.at(-1),to),`${edge.id} ends on its target`);
    for(const section of edge.sections)for(let i=1;i<section.length;i++)assert.ok(Math.abs(section[i][0]-section[i-1][0])<.01||Math.abs(section[i][1]-section[i-1][1])<.01,`${edge.id} keeps right angles`);
  }
  for(const group of view.groups)for(const n of view.nodes.filter(n=>n.group===group.id&&!layout.staged))
    assert.ok(n.x>=group.x&&n.y>=group.y&&n.x+n.width<=group.x+group.width&&n.y+n.height<=group.y+group.height,`${group.id} still holds ${n.id}`);
  const everything=[...view.nodes,...view.groups];
  assert.ok(everything.every(r=>r.x>=0&&r.y>=0&&r.x+r.width<=view.width&&r.y+r.height<=view.height),'the drawing grows to hold the moved box');
  assert.match(renderSvg(view,'t'),/data-moved-mark/);
  const far=applyMoved(layout,{[node.id]:[-2000,-900]});
  assert.ok(far.nodes.every(n=>n.x>=0&&n.y>=0),'a box dragged past the top-left corner is still inside the drawing');
  const preview=applyMoved(layout,{[node.id]:offset},{normalize:false,shift:[0,0]});
  assert.deepEqual([preview.width,preview.height],[layout.width,layout.height]);
});

async function setup({kind='workflow',fixture=workflow,width=640}={}) {
  const {bindDiagramEditor}=await import('../../packages/diagrams/editor/editor.mjs');
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  const {diagramSourceText}=await import('../../packages/diagrams/editor/edit.mjs');
  const {document,Event:DomEvent}=parseHTML('<html><head></head><body><div class="root"><header class="pa-header"><nav></nav></header><div class="pa-map" tabindex="0"></div></div></body></html>');
  document.defaultView.HTMLInputElement.prototype.select??=function(){};
  globalThis.CSS??={escape:s=>String(s).replace(/["\\]/g,'\\$&')};
  const root=document.querySelector('.root');
  root.getBoundingClientRect=()=>({left:0,top:0,width:800,height:600});
  let data=structuredClone(fixture),selected=null,language='en';const saved=[],box={width};
  const list=()=>kind==='sequence'?data.participants:data.nodes;
  const draw=()=>{
    const map=root.querySelector('.pa-map');map.innerHTML='';
    for(const node of list()){const el=document.createElement('div');el.dataset.nodeId=node.id;el.tabIndex=0;el.getBoundingClientRect=()=>({left:0,top:0,width:160,height:40});map.append(el);}
  };
  draw();
  const target=new EventTarget(),host={postMessage(message){
    saved.push(message.source);
    queueMicrotask(()=>{const event=new Event('message');Object.assign(event,{data:{type:'penecho-diagram-saved',kind:message.kind,index:message.index,revision:message.revision,ok:true},source:host});target.dispatchEvent(event);});
  }};
  const interactions={selectedId:()=>selected,select:id=>{selected=id;},setData(){},close(){selected=null;}};
  const editor=bindDiagramEditor({root,kind,index:0,copyFor:()=>diagramCopy(language),getData:()=>data,setData:next=>{data=next;},relayout:async()=>{draw();return true;},interactions,
    initialSourceText:diagramSourceText(data),arrange:{currentWidth:()=>box.width},host,target});
  const send=editable=>{const state=new Event('message');Object.assign(state,{data:{type:'penecho-widget-state',editable},source:host});target.dispatchEvent(state);};
  send(true);
  const press=element=>{element.dispatchEvent(new DomEvent('mousedown',{bubbles:true,cancelable:true}));element.dispatchEvent(new DomEvent('click',{bubbles:true,cancelable:true}));};
  const idle=async()=>{for(let i=0;i<50&&(editor.state.busy||root.dataset.diagramEditBusy);i++)await new Promise(r=>setTimeout(r,1));await new Promise(r=>setTimeout(r,1));};
  const q=selector=>root.querySelector(selector);
  return {root,editor,q,press,idle,saved,send,box,DomEvent,select:id=>{selected=id;},data:()=>data,setLanguage:value=>{language=value;editor.refreshCopy();}};
}

test('the arrange row offers Auto, Across and Down, and a choice is saved and undone',async()=>{
  const t=await setup();
  assert.equal(t.q('.pa-arrange').hidden,false);
  assert.deepEqual([...t.root.querySelectorAll('[data-direction]')].map(b=>[b.textContent,b.getAttribute('aria-pressed')]),[['Auto','true'],['Across','false'],['Down','false']]);
  t.press(t.q('[data-direction="DOWN"]'));await t.idle();
  assert.equal(t.data().direction,'DOWN');assert.equal(t.saved.at(-1).direction,'DOWN');
  assert.equal(t.q('[data-direction="DOWN"]').getAttribute('aria-pressed'),'true');
  t.press(t.q('[data-edit-action="undo"]'));await t.idle();
  assert.equal('direction' in t.data(),false);assert.equal(t.q('[data-direction="auto"]').getAttribute('aria-pressed'),'true');
  t.setLanguage('zh');
  assert.deepEqual([...t.root.querySelectorAll('[data-direction]')].map(b=>b.textContent),['自动','横向','纵向']);
  assert.equal(t.q('.pa-fit').textContent,'适应宽度');
  t.send(false);assert.equal(t.q('.pa-arrange').hidden,true,'view only shows no arrange controls');
});

test('a moved box can be put back with Reset, and arrow keys move the focused box',async()=>{
  const t=await setup(),id=workflow.nodes[1].id,reset=t.q('[data-edit-action="reset"]');
  assert.equal(reset.disabled,true);
  await t.editor.actions.move(id,[24,12]);await t.idle();
  assert.deepEqual(t.data().arrange,{moved:{[id]:[24,12]}});assert.equal(reset.disabled,false);
  const node=t.q(`[data-node-id="${id}"]`);node.focus();
  const key=new t.DomEvent('keydown',{bubbles:true,cancelable:true});Object.assign(key,{key:'ArrowRight'});node.dispatchEvent(key);await t.idle();
  assert.deepEqual(t.data().arrange.moved[id],[36,12]);
  t.press(reset);await t.idle();
  assert.equal('arrange' in t.data(),false);assert.equal(reset.disabled,true);
});

test('with Every time I resize off, a resized box offers Arrange to fit',async()=>{
  const t=await setup(),check=t.q('[data-arrange-resize]'),fit=t.q('[data-edit-action="fit"]'),note=t.q('.pa-stale');
  assert.equal(check.checked,true);assert.equal(fit.disabled,true);assert.equal(fit.hidden,true,'Auto-fit on: no Fit button');assert.equal(note.hidden,true);
  // A real click arrives before the change event; it must not put the old state back.
  check.checked=false;check.dispatchEvent(new t.DomEvent('click',{bubbles:true}));await Promise.resolve();
  assert.equal(check.checked,false);
  check.dispatchEvent(new t.DomEvent('change',{bubbles:true}));await t.idle();
  assert.deepEqual(t.data().arrange,{width:640});assert.equal(fit.hidden,false);assert.equal(fit.disabled,true,'nothing to fit until the box changes size');assert.equal(fit.title,'The diagram already fits this width');
  t.box.width=960;t.editor.refresh();
  assert.equal(fit.disabled,false);assert.equal(note.hidden,false);assert.equal(note.textContent,'The Widget changed width');assert.ok(fit.hasAttribute('data-stale'),'Fit to width is the highlighted action');
  t.press(fit);await t.idle();
  assert.deepEqual(t.data().arrange,{width:960});assert.equal(fit.disabled,true);assert.equal(note.hidden,true);
  check.checked=true;check.dispatchEvent(new t.DomEvent('change',{bubbles:true}));await t.idle();
  assert.equal('arrange' in t.data(),false);
});

test('a sequence has no direction to choose, and arrow keys change a participant\'s place',async()=>{
  const seq=first('sequence'),t=await setup({kind:'sequence',fixture:seq}),ids=seq.participants.map(p=>p.id);
  assert.equal(t.q('[data-direction]'),null,'a sequence always reads across: no direction to choose');
  assert.equal(t.q('[data-edit-action="reset"]'),null);
  const node=t.q(`[data-node-id="${ids[0]}"]`);node.focus();
  const key=new t.DomEvent('keydown',{bubbles:true,cancelable:true});Object.assign(key,{key:'ArrowRight'});node.dispatchEvent(key);await t.idle();
  assert.deepEqual(t.data().participants.map(p=>p.id).slice(0,2),[ids[1],ids[0]]);
});

test('a name being typed is kept when Rename is clicked on the same box',async()=>{
  const t=await setup();
  t.press(t.q('[data-edit-action="add"]'));await t.idle();
  const field=t.q('.pa-edit-name');assert.ok(field);field.value='Keep this name';
  t.press(t.q('[data-edit-action="rename"]'));await t.idle();
  assert.equal(t.q('.pa-edit-name')?.value,'Keep this name','the field keeps what was typed');
  t.press(t.q('[data-edit-action="add"]'));await t.idle();
  assert.ok(t.data().nodes.some(n=>n.label==='Keep this name'),'and the name is saved by the next action');
});

test('a corner drag on a diagram Widget changes its page width at the same zoom; other Widgets still scale',()=>{
  const fs=require('node:fs'),path=require('node:path'),source=require("../helpers/source.js").source("apps/web/canvas/app/canvas-runtime.js");
  const start=source.indexOf('function resizeWidgetBox('),body=source.indexOf('{',start);let depth=0,end=body;
  for(;end<source.length;end++){if(source[end]==='{')depth++;else if(source[end]==='}'&&--depth===0)break;}
  const resizeWidgetBox=new Function('SIZE',`${source.slice(start,end+1)};return resizeWidgetBox;`)(100000);
  const box={x:100,y:100,w:600,h:400,contentW:1200,contentH:800};
  const reflowed=resizeWidgetBox(box,{x:900,y:450},'resize',300,200,100000,true);
  assert.deepEqual([reflowed.w,reflowed.h,reflowed.contentW,reflowed.contentH],[800,350,1600,700],'wider page, zoom kept');
  const west=resizeWidgetBox(box,{x:300,y:600},'resize-sw',300,200,100000,true);
  assert.deepEqual([west.x,west.w,west.contentW,west.h,west.contentH],[300,400,800,500,1000]);
  const small=resizeWidgetBox(box,{x:110,y:110},'resize',300,200,100000,true);
  assert.deepEqual([small.contentW,small.contentH],[300,200],'never below the smallest page');
  const scaled=resizeWidgetBox(box,{x:1300,y:500},'resize',300,200,100000,false);
  assert.deepEqual([scaled.w,scaled.h,scaled.contentW],[1200,800,1200],'other Widgets scale as before');
  assert.match(source,/resizeWidgetBox\(gesture\.start, point, gesture\.hit, 300, 200, SIZE, isResponsiveDiagramWidget\(widget\)\)/);
});
