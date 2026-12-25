require('../helpers/safety.js');
// The in-diagram editor (packages/diagrams/editor/editor.mjs) driven in a small DOM, with a fake
// Canvas host that accepts or refuses each save.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {parseHTML}=require('../helpers/dom.js');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../fixtures/diagrams/workflow/wf-09-ml-pipeline.json'),'utf8'));

async function setup({refuse=()=>false}={}) {
  const {bindDiagramEditor}=await import('../../packages/diagrams/editor/editor.mjs');
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  const {diagramSourceText}=await import('../../packages/diagrams/editor/edit.mjs');
  const {document,Event:DomEvent}=parseHTML('<html><head></head><body><div class="root"><header class="pa-header"><nav></nav></header><div class="pa-map" tabindex="0"></div></div></body></html>');
  document.defaultView.HTMLInputElement.prototype.select??=function(){};
  globalThis.CSS??={escape:s=>String(s).replace(/["\\]/g,'\\$&')};
  const root=document.querySelector('.root');
  root.getBoundingClientRect=()=>({left:0,top:0,width:800,height:600});
  let data=structuredClone(fixture),selected=null;
  const saved=[];
  const draw=()=>{
    const map=root.querySelector('.pa-map');map.innerHTML='';
    for(const node of data.nodes){const el=document.createElement('div');el.dataset.nodeId=node.id;el.tabIndex=0;el.getBoundingClientRect=()=>({left:0,top:0,width:160,height:40});map.append(el);}
  };
  draw();
  const target=new EventTarget(),host={postMessage(message){
    const ok=!refuse(message);if(ok)saved.push(message.source);
    queueMicrotask(()=>{const event=new Event('message');Object.assign(event,{data:{type:'penecho-diagram-saved',kind:message.kind,index:message.index,revision:message.revision,ok,code:ok?undefined:'conflict'},source:host});target.dispatchEvent(event);});
  }};
  const interactions={selectedId:()=>selected,select:id=>{selected=id;},setData(){},close(){selected=null;}};
  const editor=bindDiagramEditor({root,kind:'workflow',index:0,copyFor:()=>diagramCopy('en'),getData:()=>data,setData:next=>{data=next;},relayout:async()=>{draw();return true;},interactions,initialSourceText:diagramSourceText(fixture),host,target});
  const state=new Event('message');Object.assign(state,{data:{type:'penecho-widget-state',editable:true},source:host});target.dispatchEvent(state);
  const click=action=>{const button=root.querySelector(`[data-edit-action="${action}"]`);button.dispatchEvent(new DomEvent("mousedown",{bubbles:true,cancelable:true}));button.dispatchEvent(new DomEvent("click",{bubbles:true,cancelable:true}));};
  const idle=async()=>{for(let i=0;i<50&&(editor.state.busy||root.dataset.diagramEditBusy);i++)await new Promise(r=>setTimeout(r,1));await new Promise(r=>setTimeout(r,1));};
  return {root,editor,click,idle,saved,data:()=>data,field:()=>root.querySelector('.pa-edit-name')};
}
const labels=data=>data.nodes.map(n=>n.label);

test('a name typed into a new box is kept when Add is clicked again without Enter',async()=>{
  const t=await setup();
  t.click('add');await t.idle();
  assert.ok(t.field(),'name field opens on the new box');
  t.field().value='Prepare data';
  t.click('add');await t.idle();
  assert.ok(labels(t.data()).includes('Prepare data'),'typed name is in the diagram');
  assert.ok(t.saved.at(-1).nodes.some(n=>n.label==='Prepare data'),'typed name is in the last saved source');
  assert.equal(t.saved.at(-1).nodes.filter(n=>/^New step/.test(n.label)).length,1,'only the second box keeps the default name');
});

test('a pending name is also kept before Remove and Undo run',async()=>{
  for(const action of ['remove','undo']) {
    const t=await setup();
    t.click('add');await t.idle();
    const id=t.field().dataset.entityId;
    t.field().value='Kept name';
    t.click(action);await t.idle();
    // The rename is its own step: it is saved before the next action runs.
    assert.ok(t.saved.some(source=>source.nodes.find(n=>n.id===id)?.label==='Kept name'),`${action}: rename was saved first`);
  }
});

test('a refused save of a pending name keeps the typed text in the field and skips the next action',async()=>{
  let refuseRename=false;
  const t=await setup({refuse:message=>refuseRename&&message.source.nodes.some(n=>n.label==='Prepare data')});
  t.click('add');await t.idle();
  const before=t.data().nodes.length;
  refuseRename=true;
  t.field().value='Prepare data';
  t.click('add');await t.idle();
  assert.equal(t.data().nodes.length,before,'the second Add did not run');
  assert.equal(t.field()?.value,'Prepare data','typed text is still in the field');
  assert.equal(t.root.dataset.diagramEditCode,'saveFailed');
});
