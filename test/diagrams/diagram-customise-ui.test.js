require('../helpers/safety.js');
// Customising a diagram on the diagram itself (packages/diagrams/editor/editor.mjs + line-select.mjs):
// line text, line selection, Link, Describe and Theme, driven in a small DOM with the real
// popover code and a fake Canvas host that answers each save.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {parseHTML}=require('../helpers/dom.js');
const fixture=file=>JSON.parse(fs.readFileSync(path.join(__dirname,'../fixtures/diagrams',file),'utf8'));
const FIXTURES={workflow:'workflow/wf-09-ml-pipeline.json',architecture:'architecture/mcp.json',sequence:'sequence/payment.json'};
const linksOf=(kind,data)=>kind==='sequence'?data.messages:data.edges;
const entitiesOf=(kind,data)=>kind==='sequence'?data.participants:data.nodes;

// The markup Part B draws, without the layout: one group per box, and per line a hit path,
// a route path and a label group (sequence: one group per message with a title rect).
// messagesFirst draws a sequence's messages before its participant headers, as the runtime does.
function markup(kind,data,{messagesFirst=false}={}){
  const box=entity=>`<g data-node-id="${entity.id}" tabindex="0"><rect data-node-box=""></rect></g>`;
  if(kind==='sequence'){
    const boxes=entitiesOf(kind,data).map(box).join(''),messages=data.messages.map((m,i)=>`<g data-message-id="message-${i}" tabindex="0"><path stroke="transparent"></path><path data-message-route=""></path><rect data-message-box="" data-message-label=""></rect></g>`).join('');
    return messagesFirst?messages+boxes:boxes+messages;
  }
  return data.edges.map((e,i)=>`<path data-edge-hit="${i}" data-edit-only=""></path><path data-edge-id="e${i}" data-edge-index="${i}"></path><g data-edge-label="e${i}" data-edge-index="${i}"${e.label?'':' data-edge-empty=""'}><rect></rect></g>`).join('')+entitiesOf(kind,data).map(box).join('');
}

async function setup({kind='workflow',data:initial=fixture(FIXTURES[kind]),refuse=()=>false,editable=true,messagesFirst=false}={}){
  const {bindDiagramEditor}=await import('../../packages/diagrams/editor/editor.mjs');
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  const {diagramSourceText}=await import('../../packages/diagrams/editor/edit.mjs');
  const {bindInteractions}=await import(kind==='workflow'?'../../packages/diagrams/workflow/interactions.mjs':'../../packages/diagrams/architecture/interactions.mjs');
  const {document,Event:DomEvent}=parseHTML(`<html><head></head><body><div class="root"><header class="pa-header"><nav></nav></header>
    <nav class="pa-view-controls"><select><option value=""></option></select><button data-view="fit"></button><button data-view="out"></button><output></output><button data-view="in"></button></nav>
    <div class="pa-map" tabindex="0"></div><div class="pa-popover" hidden></div><p class="pa-status"></p></div></body></html>`);
  const view=document.defaultView;
  view.HTMLInputElement.prototype.select??=function(){};
  // linkedom has no focus model: keep one focused element by hand.
  let active=null;
  Object.defineProperty(document,'activeElement',{configurable:true,get:()=>active});
  view.HTMLElement.prototype.focus=function(){active=this;};
  view.Element.prototype.getBoundingClientRect=()=>({left:0,top:0,right:120,bottom:24,width:120,height:24});
  globalThis.CSS??={escape:s=>String(s).replace(/["\\]/g,'\\$&')};
  globalThis.innerWidth??=1200;globalThis.innerHeight??=900;
  const root=document.querySelector('.root');
  let data=structuredClone(initial),editor=null;
  const posted=[];
  let language='en';
  const copyFor=()=>diagramCopy(language);
  const interactions=bindInteractions(root,data,copyFor);
  const draw=()=>{root.querySelector('.pa-map').innerHTML=markup(kind,data,{messagesFirst});interactions.refresh();editor?.refresh();};
  draw();
  const target=new EventTarget(),host={postMessage(message){
    posted.push(message);
    const ok=!refuse(message);
    queueMicrotask(()=>{const event=new Event('message');Object.assign(event,{data:{type:'penecho-diagram-saved',kind:message.kind,index:message.index,revision:message.revision,ok,code:ok?undefined:'conflict'},source:host});target.dispatchEvent(event);});
  }};
  editor=bindDiagramEditor({root,kind,index:0,copyFor,getData:()=>data,setData:next=>{data=next;},relayout:async()=>{draw();return true;},
    arrange:{currentWidth:()=>800},initialSourceText:diagramSourceText(initial),host,target,
    // The same adapter the three runtimes pass.
    interactions:{selectedId:()=>interactions.selectedId(),select:(id,options)=>interactions.select(id,options),setData:next=>interactions.setData(next),close:()=>interactions.close()}});
  const state=new Event('message');Object.assign(state,{data:{type:'penecho-widget-state',editable},source:host});target.dispatchEvent(state);
  const fire=(element,type,props={})=>{const event=new DomEvent(type,{bubbles:true,cancelable:true});for(const [k,v] of Object.entries(props))Object.defineProperty(event,k,{value:v});element.dispatchEvent(event);return event;};
  const click=element=>{fire(element,'mousedown');fire(element,'click');};
  const dbl=element=>{fire(element,'click');fire(element,'click');fire(element,'dblclick');};
  const key=(element,k)=>fire(element,'keydown',{key:k});
  const button=selector=>root.querySelector(selector);
  const idle=async()=>{for(let i=0;i<200&&(editor.state.busy||root.dataset.diagramEditBusy);i++)await new Promise(r=>setTimeout(r,1));await new Promise(r=>setTimeout(r,1));};
  const labelOf=i=>kind==='sequence'?root.querySelector(`[data-message-id="message-${i}"] [data-message-label]`):root.querySelector(`[data-edge-label][data-edge-index="${i}"]`);
  const node=id=>root.querySelector(`[data-node-id="${id}"]`);
  const selectBox=id=>{interactions.select(id,{popover:false});editor.refresh();};
  const changes=()=>posted.filter(m=>m.type==='penecho-diagram-change');
  return {setLanguage:next=>{language=next;},root,editor,interactions,fire,click,dbl,key,button,idle,posted,changes,labelOf,node,selectBox,data:()=>data,field:()=>root.querySelector('.pa-edit-name'),focus:element=>{active=element;},map:()=>root.querySelector('.pa-map')};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

for(const kind of ['workflow','architecture','sequence']) {
  test(`${kind}: double-click a line's text, type, Enter saves it as one step; Escape saves nothing`,async()=>{
    const t=await setup({kind});
    const links=linksOf(kind,t.data()),i=Math.max(0,links.findIndex(link=>link.label));
    t.dbl(t.labelOf(i));
    assert.ok(t.field(),'the text field opens on the line');
    assert.equal(t.field().maxLength,120);
    assert.equal(t.field().value,links[i].label||'');
    t.field().value='Rejected';
    t.key(t.field(),'Enter');await t.idle();
    assert.equal(linksOf(kind,t.data())[i].label,'Rejected');
    assert.equal(t.editor.state.undo,1,'one undo step');
    assert.equal(t.changes().length,1);
    assert.equal(t.field(),null,'the field closes');

    const before=t.posted.length;
    t.dbl(t.labelOf(i));t.field().value='Something else';
    t.key(t.field(),'Escape');await t.idle();
    assert.equal(t.field(),null);
    assert.equal(t.posted.length,before,'Escape posts no save');
    assert.equal(linksOf(kind,t.data())[i].label,'Rejected');
    if(kind==='sequence'){
      await sleep(300);
      assert.equal(t.root.querySelector('.pa-popover').hidden,true,'a double-click does not open the message popover');
    }
  });
}

test('sequence: a single click on a message still opens its popover (after a short wait while editable)',async()=>{
  const t=await setup({kind:'sequence'});
  t.click(t.root.querySelector('[data-message-id="message-1"]'));
  await sleep(300);
  assert.equal(t.root.querySelector('.pa-popover').hidden,false);
  const viewer=await setup({kind:'sequence',editable:false});
  viewer.click(viewer.root.querySelector('[data-message-id="message-1"]'));
  assert.equal(viewer.root.querySelector('.pa-popover').hidden,false,'viewers see it at once');
});

test('a line text being typed when Link is pressed is saved first, then link mode starts',async()=>{
  const t=await setup({kind:'architecture'});
  t.dbl(t.labelOf(0));t.field().value='Typed';
  const from=t.data().nodes[0].id;
  t.selectBox(from);
  t.click(t.button('[data-edit-action="link"]'));await t.idle();
  assert.equal(t.changes().length,1,'one save, for the text');
  assert.equal(t.changes()[0].source.edges[0].label,'Typed');
  assert.equal(t.root.dataset.diagramLinking,from);
});

test('select a line and press Delete: only that line goes; with a box focused, Delete removes the box',async()=>{
  const t=await setup({kind:'architecture'});
  const before=t.data().edges.length,gone=JSON.stringify(t.data().edges[2]);
  t.click(t.root.querySelector('[data-edge-hit="2"]'));
  assert.ok(t.root.querySelector('[data-edge-id="e2"][data-edge-selected]'),'the route shows as selected');
  assert.equal(t.root.querySelector('[data-edge-hit="2"][data-edge-selected]'),null,'the hit path is not marked');
  t.key(t.map(),'Delete');await t.idle();
  assert.equal(t.data().edges.length,before-1);
  assert.ok(!t.data().edges.some(e=>JSON.stringify(e)===gone));
  assert.equal(t.root.querySelector('[data-edge-selected]'),null,'nothing stays selected after the removal');

  const u=await setup({kind:'architecture'});
  u.click(u.root.querySelector('[data-edge-hit="0"]'));
  const id=u.data().nodes.at(-1).id,box=u.node(id);u.focus(box);
  const kept=u.data().edges.filter(e=>e.from!==id&&e.to!==id).length;
  u.key(box,'Delete');await u.idle();
  assert.ok(!u.data().nodes.some(n=>n.id===id),'the focused box is removed');
  assert.equal(u.data().edges.length,kept,'only the lines of that box go');

  const s=await setup({kind:'sequence'});
  const messages=s.data().messages.length,label=s.data().messages.at(-1).label;
  s.click(s.root.querySelector(`[data-message-id="message-${messages-1}"]`));
  s.key(s.map(),'Delete');await s.idle();
  assert.equal(s.data().messages.length,messages-1);
  assert.ok(!s.data().messages.some(m=>m.label===label));
});

test('a click elsewhere clears the selected line',async()=>{
  const t=await setup({kind:'workflow'});
  t.click(t.root.querySelector('[data-edge-label][data-edge-index="1"]'));
  assert.ok(t.root.querySelector('[data-edge-id="e1"][data-edge-selected]'));
  t.click(t.map());
  assert.equal(t.root.querySelector('[data-edge-selected]'),null);
});

test('Link from A, then click B: one new line A→B; Escape in link mode posts nothing',async()=>{
  const t=await setup({kind:'architecture'});
  const nodes=t.data().nodes,has=(a,b)=>t.data().edges.some(e=>e.from===a&&e.to===b);
  const [a,b]=nodes.flatMap(x=>nodes.map(y=>[x.id,y.id])).find(([x,y])=>x!==y&&!has(x,y));
  const count=t.data().edges.length;
  t.selectBox(a);
  t.click(t.button('[data-edit-action="link"]'));await t.idle();
  assert.equal(t.root.dataset.diagramLinking,a);
  assert.match(t.root.querySelector('.pa-edit-status').textContent,/box/i,'the hint says to click a box');
  t.click(t.node(b));await t.idle();
  assert.equal(t.data().edges.length,count+1);
  assert.ok(has(a,b));
  assert.equal(t.root.dataset.diagramLinking,undefined);
  assert.equal(t.root.querySelector('.pa-popover').hidden,true,'the click that links opens no popover');
  assert.equal(t.changes().length,1);
  assert.equal(t.editor.state.undo,1);

  const u=await setup({kind:'architecture'});
  u.selectBox(a);
  u.click(u.button('[data-edit-action="link"]'));await u.idle();
  u.key(u.map(),'Escape');await u.idle();
  assert.equal(u.root.dataset.diagramLinking,undefined);
  assert.equal(u.posted.length,0);
  assert.equal(u.root.querySelector('.pa-edit-status').textContent,'');
});

test('L starts Link from the focused box, and a new sequence message opens its text field',async()=>{
  const t=await setup({kind:'sequence'});
  const [a,b]=t.data().participants.map(p=>p.id),count=t.data().messages.length;
  const box=t.node(a);t.focus(box);
  t.key(box,'l');await t.idle();
  assert.equal(t.root.dataset.diagramLinking,a);
  t.click(t.node(b));await t.idle();
  assert.equal(t.data().messages.length,count+1);
  assert.deepEqual([t.data().messages.at(-1).from,t.data().messages.at(-1).to],[a,b]);
  assert.equal(t.data().messages.at(-1).label,'New message');
  assert.ok(t.field(),'the new message opens its text field');
});

test('a refused line edit leaves the diagram unchanged and names the reason',async()=>{
  const t=await setup({kind:'workflow'});
  const decisions=new Set(t.data().nodes.filter(n=>n.type==='decision').map(n=>n.id));
  const i=t.data().edges.findIndex(e=>decisions.has(e.from)&&e.label);
  assert.ok(i>=0,'fixture has a labelled decision line');
  const before=JSON.stringify(t.data());
  t.dbl(t.labelOf(i));t.field().value='';
  t.key(t.field(),'Enter');await t.idle();
  assert.equal(JSON.stringify(t.data()),before);
  assert.equal(t.root.dataset.diagramEditCode,'labelNeeded');
  assert.equal(t.root.querySelector('.pa-edit-status').textContent,'This line needs a text.');
  assert.equal(t.posted.length,0);
});

test('Theme buttons set the theme and move the pressed state',async()=>{
  const t=await setup({kind:'workflow'});
  const buttons=[...t.root.querySelectorAll('.pa-arrange [data-theme]')];
  assert.deepEqual(buttons.map(b=>b.dataset.theme),['slate','vivid','ocean','sand']);
  assert.deepEqual(buttons.map(b=>b.textContent),['Slate','Vivid','Ocean','Sand']);
  assert.equal(t.button('[data-theme="slate"]').getAttribute('aria-pressed'),'true');
  t.click(t.button('[data-theme="ocean"]'));await t.idle();
  assert.equal(t.data().theme,'ocean');
  assert.equal(t.button('[data-theme="ocean"]').getAttribute('aria-pressed'),'true');
  assert.equal(t.button('[data-theme="slate"]').getAttribute('aria-pressed'),'false');
});

test('Describe saves a subtitle and description lines, and the popover lists them',async()=>{
  const t=await setup({kind:'workflow'});
  const id=t.data().nodes[1].id;
  t.click(t.node(id));await t.idle();
  assert.ok(t.root.querySelector('.pa-popover [data-describe]'),'the popover has a pencil when editable');
  t.click(t.button('[data-edit-action="describe"]'));
  const popover=t.root.querySelector('.pa-popover');
  const subtitle=popover.querySelector('input[data-describe-subtitle]'),text=popover.querySelector('textarea[data-describe-text]');
  assert.ok(subtitle&&text,'the popover turns into a subtitle and a description field');
  subtitle.value='Cleans the raw rows';text.value='one\n\n two ';
  t.click(popover.querySelector('[data-describe-save]'));await t.idle();
  const saved=t.data().nodes.find(n=>n.id===id);
  assert.equal(saved.subtitle,'Cleans the raw rows');
  assert.deepEqual(saved.details,['one','two']);
  assert.equal(popover.hidden,false);
  assert.deepEqual([...popover.querySelectorAll('li')].map(li=>li.textContent).slice(0,2),['one','two']);

  t.click(popover.querySelector('[data-describe]'));
  assert.equal(popover.querySelector('textarea[data-describe-text]').value,'one\ntwo','prefilled from the details');
  const posted=t.posted.length;
  t.click(popover.querySelector('[data-describe-cancel]'));await t.idle();
  assert.equal(t.posted.length,posted);
  assert.equal(popover.querySelector('textarea'),null);
});

test('not editable: no new controls, and a double-click does nothing',async()=>{
  const t=await setup({kind:'workflow',editable:false});
  assert.equal(t.root.querySelector('.pa-arrange').hidden,true,'the row with Link, Describe and Theme is hidden');
  t.dbl(t.labelOf(0));
  assert.equal(t.field(),null);
  t.click(t.node(t.data().nodes[0].id));
  assert.equal(t.root.querySelector('.pa-popover').hidden,false);
  assert.equal(t.root.querySelector('.pa-popover [data-describe]'),null,'no pencil for viewers');
  t.click(t.root.querySelector('[data-edge-hit="0"]'));
  assert.equal(t.root.querySelector('[data-edge-selected]'),null,'lines cannot be selected');
  t.key(t.map(),'Delete');await t.idle();
  assert.equal(t.posted.length,0);
});

test('every new word is in English and Chinese',async()=>{
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  for(const language of ['en','zh']){
    const copy=diagramCopy(language);
    for(const key of ['link','linkHint','describe','describeSubtitle','describeText','save','cancel','themeGroup','lineField','newLoop'])assert.equal(typeof copy[key],'string',`${language}.${key}`);
    for(const theme of ['slate','vivid','ocean','sand'])assert.ok(copy.themeName[theme],`${language}.themeName.${theme}`);
    for(const code of ['labelNeeded','labelTaken','unknownLink','linkExists','selfLink','endNoOut','startNoIn','oneWayOut','tooManyLines','tooLarge'])assert.ok(copy.refused[code],`${language}.refused.${code}`);
  }
  assert.deepEqual(Object.values(diagramCopy('zh').themeName),['石墨','缤纷','海蓝','暖沙']);
  assert.equal(diagramCopy('en').refused.endNoOut,'Nothing can follow an end.');
});

// Fixes found by the real-Canvas check (tooling/verify/verify-diagram-customise.cjs).
test('Link keeps the focus on the diagram, so Escape stays in the diagram',async()=>{
  const t=await setup({kind:'workflow'});
  const id=t.data().nodes[0].id;
  t.click(t.node(id));await t.idle();
  assert.equal(t.root.querySelector('.pa-popover').hidden,false,'the click opened the popover');
  t.click(t.button('[data-edit-action="link"]'));await t.idle();
  assert.equal(t.root.dataset.diagramLinking,id);
  const focused=t.root.ownerDocument.activeElement;
  assert.ok(focused&&t.root.contains(focused)&&!focused.closest('.pa-popover'),'focus is on the diagram, not lost with the popover');
  const escape=t.key(focused,'Escape');await t.idle();
  assert.equal(escape.defaultPrevented,true,'the diagram claims that Escape');
  assert.equal(t.root.dataset.diagramLinking,undefined);
});

test('the Describe form is placed again once it has grown, and Escape cancels it inside the diagram',async()=>{
  const t=await setup({kind:'workflow'});
  const id=t.data().nodes[1].id,popover=t.root.querySelector('.pa-popover');
  // The box sits low; the popover is short until the form fills it.
  t.node(id).getBoundingClientRect=()=>({left:100,top:500,right:220,bottom:524,width:120,height:24});
  Object.defineProperty(popover,'offsetWidth',{configurable:true,get:()=>340});
  Object.defineProperty(popover,'offsetHeight',{configurable:true,get:()=>popover.querySelector('[data-describe-form]')?600:100});
  t.click(t.node(id));await t.idle();
  assert.equal(popover.style.top,'500px');
  t.click(popover.querySelector('[data-describe]'));
  assert.ok(popover.querySelector('[data-describe-form]'));
  assert.equal(popover.style.top,`${innerHeight-600-12}px`,'Save and Cancel stay inside the frame');

  const posted=t.posted.length;
  const escape=t.key(popover.querySelector('textarea[data-describe-text]'),'Escape');await t.idle();
  assert.equal(escape.defaultPrevented,true,'the diagram claims that Escape');
  assert.equal(popover.querySelector('[data-describe-form]'),null,'the form is gone');
  assert.equal(popover.hidden,false,'the box details show again');
  assert.equal(t.posted.length,posted,'nothing saved');
  assert.equal(t.root.ownerDocument.activeElement,t.node(id),'focus goes back to the box');
});

test('Escape that closes a popover stays in the diagram',async()=>{
  const t=await setup({kind:'architecture'});
  const id=t.data().nodes[0].id;
  t.click(t.node(id));await t.idle();
  const escape=t.key(t.root.querySelector('.pa-popover [data-close]'),'Escape');
  assert.equal(escape.defaultPrevented,true);
  assert.equal(t.root.querySelector('.pa-popover').hidden,true);
  const next=t.key(t.node(id),'Escape');
  assert.equal(next.defaultPrevented,false,'with nothing open, Escape is left for the Canvas');
});

test('a too-long description line names no wrong limit',async()=>{
  const t=await setup({kind:'workflow'});
  const id=t.data().nodes[1].id;
  t.click(t.node(id));await t.idle();
  t.click(t.root.querySelector('.pa-popover [data-describe]'));
  const popover=t.root.querySelector('.pa-popover');
  popover.querySelector('textarea[data-describe-text]').value='x'.repeat(1001);
  t.click(popover.querySelector('[data-describe-save]'));await t.idle();
  assert.equal(t.root.dataset.diagramEditCode,'nameTooLong');
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  for(const language of ['en','zh'])assert.doesNotMatch(diagramCopy(language).refused.nameTooLong,/100/,`${language}: the sentence fits names, line texts, subtitles and description lines`);
  assert.equal(t.root.querySelector('.pa-edit-status').textContent,diagramCopy('en').refused.nameTooLong);
});

// Review fixes (work-13).
test('a participant whose id is message-0 is the one Describe and Remove act on, not the first message',async()=>{
  const data=fixture(FIXTURES.sequence),old=data.participants[0].id;
  data.participants[0].id='message-0';
  for(const m of data.messages){if(m.from===old)m.from='message-0';if(m.to===old)m.to='message-0';}
  for(const finish of ['cancel','save']){
    const t=await setup({kind:'sequence',data,messagesFirst:true});
    assert.ok(t.root.querySelector('[data-message-id="message-0"]').compareDocumentPosition(t.node('message-0'))&4,'messages are drawn before the participants');
    const messages=JSON.stringify(t.data().messages.filter(m=>m.from!=='message-0'&&m.to!=='message-0'));
    t.selectBox('message-0');
    assert.equal(t.interactions.selectedId(),'message-0','the participant is selected');
    t.click(t.button('[data-edit-action="describe"]'));
    const popover=t.root.querySelector('.pa-popover');
    assert.equal(popover.querySelector('[data-describe-form]')?.dataset.entityId,'message-0');
    t.click(popover.querySelector(finish==='save'?'[data-describe-save]':'[data-describe-cancel]'));await t.idle();
    assert.equal(t.interactions.selectedId(),'message-0',`${finish}: the participant stays selected`);
    assert.equal(t.root.querySelector('[data-message-id][data-selected]'),null,`${finish}: no message is selected`);
    t.click(t.button('[data-edit-action="remove"]'));await t.idle();
    assert.ok(!t.data().participants.some(p=>p.id==='message-0'),`${finish}: the participant goes`);
    assert.equal(JSON.stringify(t.data().messages),messages,`${finish}: the other messages are unchanged`);
  }
  // Selecting a message by its index finds the message, even with that participant id.
  const t=await setup({kind:'sequence',data,messagesFirst:false});
  t.click(t.root.querySelector('[data-message-id="message-1"]'));
  const {bindLineSelect}=await import('../../packages/diagrams/editor/line-select.mjs');
  const lines=bindLineSelect({root:t.root,kind:'sequence',interactions:t.interactions});
  lines.select(0);
  assert.equal(lines.selectedIndex(),0,'message 0 is selected, not the participant');
  assert.equal(t.interactions.selectedId(),null);
  assert.equal(t.node('message-0').hasAttribute('data-selected'),false);
  lines.dispose();
});

test('Enter that confirms a Chinese input candidate neither saves nor closes the text field',async()=>{
  const t=await setup({kind:'architecture'});
  t.dbl(t.labelOf(0));t.field().value='pinyin';
  const composing=t.fire(t.field(),'keydown',{key:'Enter',isComposing:true,keyCode:229});
  t.fire(t.field(),'keydown',{key:'Escape',isComposing:true,keyCode:229});
  await t.idle();
  assert.equal(composing.defaultPrevented,false);
  assert.ok(t.field(),'the field stays open');
  assert.equal(t.posted.length,0,'nothing saved');
  t.field().value='拼音';
  t.key(t.field(),'Enter');await t.idle();
  assert.equal(t.data().edges[0].label,'拼音');
  assert.equal(t.field(),null);

  const u=await setup({kind:'workflow'});
  const id=u.data().nodes[1].id;
  u.click(u.node(id));await u.idle();
  u.click(u.root.querySelector('.pa-popover [data-describe]'));
  const subtitle=u.root.querySelector('[data-describe-subtitle]');subtitle.value='pinyin';
  u.fire(subtitle,'keydown',{key:'Enter',isComposing:true,keyCode:229});
  u.fire(subtitle,'keydown',{key:'Escape',keyCode:229});
  await u.idle();
  assert.ok(u.root.querySelector('[data-describe-form]'),'the Describe form stays open');
  assert.equal(u.posted.length,0);
});

test('changing the language keeps an open Describe form and its draft',async()=>{
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  const zh=diagramCopy('zh');
  const t=await setup({kind:'workflow'});
  const id=t.data().nodes[1].id,popover=t.root.querySelector('.pa-popover');
  t.click(t.node(id));await t.idle();
  t.click(popover.querySelector('[data-describe]'));
  const subtitle=popover.querySelector('[data-describe-subtitle]'),text=popover.querySelector('[data-describe-text]');
  subtitle.value='草稿 subtitle';text.value='line one\nline two';
  t.setLanguage('zh');t.interactions.refreshCopy();t.editor.refreshCopy();
  const form=popover.querySelector('[data-describe-form]');
  assert.ok(form,'the form is still open');
  assert.equal(popover.querySelector('[data-describe-subtitle]'),subtitle,'the same inputs');
  assert.equal(subtitle.value,'草稿 subtitle');assert.equal(text.value,'line one\nline two');
  assert.deepEqual([...form.querySelectorAll('label > span')].map(s=>s.textContent),[zh.describeSubtitle,zh.describeText]);
  assert.equal(form.querySelector('[data-describe-save]').textContent,zh.save);
  assert.equal(form.querySelector('[data-describe-cancel]').textContent,zh.cancel);
  assert.equal(popover.querySelector('[data-close]').getAttribute('aria-label'),zh.closeDetails);
  assert.equal(popover.getAttribute('aria-label'),zh.nodeDetails);
  t.click(form.querySelector('[data-describe-save]'));await t.idle();
  const saved=t.data().nodes.find(n=>n.id===id);
  assert.equal(saved.subtitle,'草稿 subtitle');
  assert.deepEqual(saved.details,['line one','line two']);
});
