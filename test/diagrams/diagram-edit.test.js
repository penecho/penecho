require('../helpers/safety.js');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {validateWorkflow}=require('../../packages/diagrams/workflow/schema.js');
const {validateSequence}=require('../../packages/diagrams/sequence/schema.js');
const {validateArchitecture}=require('../../packages/diagrams/architecture/schema.js');
const VALIDATE={workflow:validateWorkflow,sequence:validateSequence,architecture:validateArchitecture};
const dir=path.join(__dirname,'../fixtures/diagrams');
const load=(kind,name)=>JSON.parse(fs.readFileSync(path.join(dir,kind,`${name}.json`),'utf8'));
function fixtures(kind) {
  const out=[];
  for(const file of fs.readdirSync(path.join(dir,kind)).filter(f=>f.endsWith('.json'))) {
    const value=JSON.parse(fs.readFileSync(path.join(dir,kind,file),'utf8'));
    if(value.version===1)out.push([file,value]);
    else if(kind==='workflow'&&!Array.isArray(value))for(const [name,v] of Object.entries(value))out.push([`${file}:${name}`,v]);
  }
  return out;
}
const edit=()=>import('../../packages/diagrams/editor/edit.mjs');
const codeOf=fn=>{try{fn();}catch(error){return error.code;}return null;};
const ids=(kind,data)=>(kind==='sequence'?data.participants:data.nodes).map(n=>n.id);

test('adding with nothing selected and after every box gives a valid diagram and never mutates the input',async()=>{
  const E=await edit();
  for(const kind of ['workflow','sequence','architecture'])for(const [name,data] of fixtures(kind)) {
    const before=JSON.stringify(data);
    const targets=[null,...ids(kind,data)];
    for(const afterId of targets) {
      let result;
      try{result=E.addEntity(kind,data,{afterId,label:'New box'});}
      catch(error){if(kind==='sequence'&&error.code==='tooMany')continue;throw new Error(`${kind} ${name} after ${afterId}: ${error.code} ${error.detail||error.message}`);}
      assert.doesNotThrow(()=>VALIDATE[kind](result.data),`${kind} ${name} after ${afterId}`);
      assert.ok(ids(kind,result.data).includes(result.id));
      assert.equal(ids(kind,result.data).length,ids(kind,data).length+1);
      if(afterId===null&&kind!=='sequence')assert.ok(!result.data.edges.some(e=>e.from===result.id||e.to===result.id),'unselected add is unconnected');
      if(afterId!==null&&kind==='architecture')assert.ok(result.data.edges.some(e=>e.from===afterId&&e.to===result.id),'joined to the selected box');
    }
    assert.equal(JSON.stringify(data),before,`${kind} ${name} input untouched`);
  }
});

test('removing every box either gives a valid diagram or is refused with a known code, never mutating input',async()=>{
  const E=await edit(),codes=new Set(['invalid','branches','noMessages','lastEntity']);
  for(const kind of ['workflow','sequence','architecture'])for(const [name,data] of fixtures(kind)) {
    const before=JSON.stringify(data);
    for(const id of ids(kind,data)) {
      let result;
      try{result=E.removeEntity(kind,data,id);}
      catch(error){assert.ok(codes.has(error.code),`${kind} ${name} remove ${id}: ${error.code} ${error.message}`);continue;}
      assert.doesNotThrow(()=>VALIDATE[kind](result.data));
      assert.ok(!ids(kind,result.data).includes(id));
      const links=kind==='sequence'?result.data.messages:result.data.edges;
      assert.ok(!links.some(e=>e.from===id||e.to===id),'its lines go with it');
    }
    assert.equal(JSON.stringify(data),before);
  }
});

test('workflow add splits the next edge and keeps a loop edge kind and label',async()=>{
  const E=await edit();
  const data={version:1,title:'Loop',nodes:[{id:'start',type:'start',label:'Start'},{id:'work',type:'process',label:'Work'},{id:'check',type:'decision',label:'OK?'},{id:'end',type:'end',label:'End'}],
    edges:[{from:'start',to:'work'},{from:'work',to:'check'},{from:'check',to:'end',label:'Yes'},{id:'again',from:'check',to:'work',label:'No',kind:'loop'}]};
  const {data:a,id}=E.addEntity('workflow',data,{afterId:'work',label:'New step'});
  assert.deepEqual(a.edges.filter(e=>e.from==='work').map(e=>e.to),[id]);
  assert.deepEqual(a.edges.filter(e=>e.from===id).map(e=>e.to),['check']);
  assert.equal(a.nodes.find(n=>n.id===id).type,'process');
  // a step after a loop source: split keeps loop kind/label/id on the returning half
  const loopSrc={...data,nodes:[...data.nodes.slice(0,2),{id:'retry',type:'process',label:'Retry'},...data.nodes.slice(2)],
    edges:[{from:'start',to:'work'},{from:'work',to:'check'},{from:'check',to:'end',label:'Yes'},{from:'check',to:'retry',label:'No'},{id:'back',from:'retry',to:'work',kind:'loop',label:'again'}]};
  const b=E.addEntity('workflow',loopSrc,{afterId:'retry',label:'Wait'});
  const back=b.data.edges.find(e=>e.id==='back');
  assert.deepEqual([back.from,back.to,back.kind,back.label],[b.id,'work','loop','again']);
  assert.deepEqual(b.data.edges.filter(e=>e.from==='retry').map(e=>[e.to,e.kind]),[[b.id,undefined]]);
});

test('workflow add after End goes before End, after a decision makes a distinct Option n branch',async()=>{
  const E=await edit(),data=load('workflow','samples').approval;
  const end=data.nodes.find(n=>n.type==='end').id;
  const a=E.addEntity('workflow',data,{afterId:end,label:'Close'});
  assert.deepEqual(a.data.edges.filter(e=>e.to===end).map(e=>e.from),[a.id]);
  assert.equal(a.data.edges.filter(e=>e.to===a.id).length,data.edges.filter(e=>e.to===end).length);
  const decision=data.nodes.find(n=>n.type==='decision').id;
  const b=E.addEntity('workflow',data,{afterId:decision,label:'Extra',branchLabel:n=>`Option ${n}`});
  const branch=b.data.edges.find(e=>e.from===decision&&e.to===b.id);
  assert.match(branch.label,/^Option \d+$/);
  const c=E.addEntity('workflow',b.data,{afterId:decision,label:'Extra 2',branchLabel:n=>`Option ${n}`});
  assert.notEqual(c.data.edges.find(e=>e.to===c.id).label,branch.label);
});

test('workflow remove heals a chain and keeps decision branches; an unhealable remove is refused',async()=>{
  const E=await edit();
  const data={version:1,title:'Branches',nodes:[{id:'s',type:'start',label:'S'},{id:'d',type:'decision',label:'D'},{id:'a',type:'process',label:'A'},{id:'b',type:'process',label:'B'},{id:'e',type:'end',label:'E'}],
    edges:[{from:'s',to:'d'},{id:'yes',from:'d',to:'a',label:'Yes'},{from:'d',to:'b',label:'No'},{from:'a',to:'e'},{from:'b',to:'e'}]};
  const r=E.removeEntity('workflow',data,'a');
  const healed=r.data.edges.find(e=>e.id==='yes');
  assert.deepEqual([healed.from,healed.to,healed.label],['d','e','Yes']);
  validateWorkflow(r.data);
  // removing a branch when the other branch already goes to the same place cannot heal
  const tight={...data,nodes:data.nodes.filter(n=>n.id!=='b'),edges:[{from:'s',to:'d'},{from:'d',to:'a',label:'Yes'},{from:'d',to:'e',label:'No'},{from:'a',to:'e'}]};
  assert.equal(codeOf(()=>E.removeEntity('workflow',tight,'a')),'branches');
});

test('sequence limits: a 17th participant and removing the only messaging participant are refused',async()=>{
  const E=await edit(),base=load('sequence','payment');
  const full={...base,participants:[...base.participants]};
  while(full.participants.length<16)full.participants.push({id:`extra${full.participants.length}`,label:`Extra ${full.participants.length}`});
  validateSequence(full);
  assert.equal(codeOf(()=>E.addEntity('sequence',full,{label:'One more'})),'tooMany');
  const two={version:1,title:'Two',participants:[{id:'a',label:'A'},{id:'b',label:'B'}],messages:[{from:'a',to:'b',label:'hi'}]};
  assert.equal(codeOf(()=>E.removeEntity('sequence',two,'a')),'noMessages');
  assert.equal(codeOf(()=>E.removeEntity('sequence',{version:1,title:'One',participants:[{id:'a',label:'A'}],messages:[{from:'a',to:'a',label:'self'}]},'a')),'lastEntity');
});

test('sequence add puts the participant after the selected one with a message; remove shrinks ranges',async()=>{
  const E=await edit(),data=load('sequence','payment');
  const first=data.participants[0].id;
  const a=E.addEntity('sequence',data,{afterId:first,label:'New participant',messageLabel:'New message'});
  assert.equal(a.data.participants[1].id,a.id);
  assert.deepEqual(a.data.messages.at(-1),{id:a.data.messages.at(-1).id,from:first,to:a.id,label:'New message'});
  const loose=E.addEntity('sequence',data,{label:'Loose'});
  assert.equal(loose.data.participants.at(-1).id,loose.id);assert.equal(loose.data.messages.length,data.messages.length);
  const shrink={version:1,title:'Ranges',participants:[{id:'a',label:'A'},{id:'b',label:'B'},{id:'c',label:'C'}],
    messages:[{id:'m1',from:'a',to:'c',label:'1'},{id:'m2',from:'a',to:'b',label:'2'},{id:'m3',from:'b',to:'a',label:'3'},{id:'m4',from:'a',to:'c',label:'4'}],
    activations:[{participant:'b',from:'m2',to:'m3'},{participant:'c',from:'m1',to:'m4'}],
    fragments:[{kind:'loop',label:'all',from:'m1',to:'m4'},{kind:'opt',label:'only c',from:'m4',to:'m4'}]};
  const r=E.removeEntity('sequence',shrink,'c');
  assert.deepEqual(r.data.messages.map(m=>m.id),['m2','m3']);
  assert.deepEqual(r.data.activations,[{participant:'b',from:'m2',to:'m3'}]);
  assert.deepEqual(r.data.fragments,[{kind:'loop',label:'all',from:'m2',to:'m3'}]);
  validateSequence(r.data);
});

test('architecture remove drops a group left empty, then its empty parents',async()=>{
  const E=await edit();
  const data={version:1,title:'Groups',groups:[{id:'outer',label:'Outer'},{id:'inner',label:'Inner',parent:'outer'}],
    nodes:[{id:'web',label:'Web'},{id:'db',label:'DB',group:'inner'}],edges:[{from:'web',to:'db'}]};
  const r=E.removeEntity('architecture',data,'db');
  assert.deepEqual(r.data.groups,[]);assert.deepEqual(r.data.edges,[]);
  validateArchitecture(r.data);
  const a=E.addEntity('architecture',data,{afterId:'db',label:'Cache'});
  assert.equal(a.data.nodes.find(n=>n.id===a.id).group,'inner');
});

test('last box, rename limits and unknown ids are refused with codes',async()=>{
  const E=await edit();
  const one={version:1,title:'One',nodes:[{id:'x',label:'X'}],edges:[]};
  assert.equal(codeOf(()=>E.removeEntity('architecture',one,'x')),'lastEntity');
  assert.equal(codeOf(()=>E.renameEntity('architecture',one,'x','   ')),'emptyName');
  assert.equal(codeOf(()=>E.renameEntity('architecture',one,'x','a'.repeat(101))),'nameTooLong');
  assert.equal(codeOf(()=>E.removeEntity('architecture',one,'nope')),'unknownEntity');
  assert.equal(E.renameEntity('architecture',one,'x','  Renamed ').data.nodes[0].label,'Renamed');
  const many={...one,nodes:Array.from({length:60},(_,i)=>({id:`n${i}`,label:`N${i}`}))};
  assert.equal(codeOf(()=>E.addEntity('architecture',many,{label:'61st'})),'tooMany');
});

test('new labels and ids never collide',async()=>{
  const E=await edit();
  let data={version:1,title:'Ids',nodes:[{id:'component-1',label:'New component'}],edges:[]};
  const a=E.addEntity('architecture',data,{label:'New component'});
  assert.equal(a.id,'component-2');assert.equal(a.data.nodes.at(-1).label,'New component 2');
  const b=E.addEntity('architecture',a.data,{label:'New component'});
  assert.equal(b.data.nodes.at(-1).label,'New component 3');
});

test('source text escapes like the schema html and its hash is stable FNV-1a',async()=>{
  const E=await edit(),{workflowHtml}=require('../../packages/diagrams/workflow/schema.js');
  const data={...load('workflow','samples').linear,title:'</script> & <b>'};
  const text=E.diagramSourceText(data);
  assert.ok(workflowHtml(data).includes(`>${text}</script>`));
  assert.match(E.sourceHash(text),/^[0-9a-f]{8}$/);
  assert.equal(E.sourceHash(text),E.sourceHash(E.diagramSourceText(JSON.parse(JSON.stringify(data)))));
  assert.equal(E.sourceHash(''),'811c9dc5');assert.equal(E.sourceHash('a'),'e40c292c');
});

test('every new editor text key exists in English and Chinese with the same type',async()=>{
  const {diagramCopy}=await import('../../packages/diagrams/architecture/i18n.mjs');
  const en=diagramCopy('en'),zh=diagramCopy('zh');
  for(const key of ['editNav','add','rename','remove','undo','redo','nameField','newEntity','newMessage','newBranch','refused']) {
    assert.ok(key in en&&key in zh,key);assert.equal(typeof en[key],typeof zh[key],key);
  }
  for(const group of ['add','newEntity'])for(const kind of ['workflow','sequence','architecture'])assert.equal(typeof zh[group][kind],'string');
  for(const code of ['tooMany','tooManyLinks','lastEntity','noMessages','emptyName','nameTooLong','branches','invalid','layoutFailed','saveFailed','unknownEntity'])
    assert.equal(typeof en.refused[code],typeof zh.refused[code],code);
  assert.equal(en.newBranch(3),'Option 3');assert.equal(zh.newBranch(3),'选项 3');
  assert.equal(en.refused.tooMany(16),'A diagram can have at most 16 boxes.');
});

test('reflow invalidate() lays out again at the same width; request() at an unchanged width stays a no-op',async()=>{
  const {createReflow}=await import('../../packages/diagrams/architecture/reflow.mjs');
  const computed=[],committed=[];
  const reflow=createReflow({compute:async width=>{computed.push(width);return {width,n:computed.length};},commit:(layout,width,{cached})=>committed.push([width,layout.n,cached]),report:error=>{throw error;},delay:0});
  await reflow.request(640,true);
  await reflow.request(640);
  assert.deepEqual(computed,[640]);
  await reflow.invalidate();
  assert.deepEqual(computed,[640,640],'recomputed, not served from cache');
  assert.deepEqual(committed.at(-1),[640,2,false]);
  reflow.dispose();
});

// --- Part A: line text, add/remove line, box text, theme ---
const LINK_CODES=new Set(['nameTooLong','labelNeeded','labelTaken','unknownLink','linkExists','selfLink','endNoOut','startNoIn','oneWayOut','noMessages','tooManyLinks','tooLarge']);
const linksOf=(kind,data)=>kind==='sequence'?data.messages:data.edges;
function tryEdit(kind,label,fn){
  let result;
  try{result=fn();}
  catch(error){assert.ok(error.name==='DiagramEditError'&&LINK_CODES.has(error.code),`${label}: ${error.code} ${error.message}`);return null;}
  assert.doesNotThrow(()=>VALIDATE[kind](result.data),label);
  return result;
}

test('every line of every fixture: new text, remove, and links between the first six boxes stay valid or are refused with a line code',async()=>{
  const E=await edit();
  for(const kind of ['workflow','sequence','architecture'])for(const [name,data] of fixtures(kind)) {
    const before=JSON.stringify(data);
    linksOf(kind,data).forEach((_,index)=>{
      const a=tryEdit(kind,`${kind} ${name} label ${index}`,()=>E.setLinkLabel(kind,data,index,'  Changed text '));
      if(a)assert.equal(linksOf(kind,a.data)[index].label,'Changed text');
      const r=tryEdit(kind,`${kind} ${name} remove ${index}`,()=>E.removeLink(kind,data,index));
      if(r)assert.equal(linksOf(kind,r.data).length,linksOf(kind,data).length-1);
    });
    const six=ids(kind,data).slice(0,6);
    for(const from of six)for(const to of six) {
      const r=tryEdit(kind,`${kind} ${name} link ${from}->${to}`,()=>E.addLink(kind,data,from,to));
      if(!r)continue;
      const link=linksOf(kind,r.data)[r.index];
      assert.deepEqual([link.from,link.to],[from,to]);
      assert.equal(linksOf(kind,r.data).length,linksOf(kind,data).length+1);
    }
    assert.equal(JSON.stringify(data),before,`${kind} ${name} input untouched`);
  }
});

const approval=()=>({version:1,title:'Approval',nodes:[{id:'s',type:'start',label:'Start'},{id:'submit',type:'process',label:'Submit'},{id:'ok',type:'decision',label:'Approved?'},
  {id:'revise',type:'process',label:'Revise'},{id:'publish',type:'process',label:'Publish'},{id:'e',type:'end',label:'End'}],
  edges:[{from:'s',to:'submit'},{from:'submit',to:'ok'},{from:'ok',to:'revise',label:'No'},{from:'ok',to:'publish',label:'Yes'},{from:'revise',to:'ok',label:'Resubmit',kind:'loop'},{from:'publish',to:'e'}]});

test('workflow addLink: a step with a way out becomes a decision with distinct labels; a cycle becomes a loop',async()=>{
  const E=await edit(),data=approval();
  const r=E.addLink('workflow',data,'submit','publish');
  assert.equal(r.data.nodes.find(n=>n.id==='submit').type,'decision');
  const out=r.data.edges.filter(e=>e.from==='submit').map(e=>e.label);
  assert.equal(out.length,2);assert.ok(out.every(Boolean));assert.equal(new Set(out).size,2);
  assert.equal(data.nodes.find(n=>n.id==='submit').type,'process','input untouched');
  // publish → submit closes a cycle; publish already goes to end, so it becomes a decision too
  const loop=E.addLink('workflow',data,'publish','submit',{loopLabel:'Again'});
  const back=loop.data.edges[loop.index];
  assert.equal(back.kind,'loop');assert.ok(back.label.trim());
  assert.equal(loop.data.nodes.find(n=>n.id==='publish').type,'decision');
  // a loop out of a step with no way out keeps the loop label
  const open={...data,nodes:[...data.nodes,{id:'note',type:'process',label:'Note'}],edges:[...data.edges,{from:'ok',to:'note',label:'Later'}]};
  const l2=E.addLink('workflow',open,'note','submit',{loopLabel:'Again'});
  assert.deepEqual([l2.data.edges[l2.index].kind,l2.data.edges[l2.index].label],['loop','Again']);
  // a decision gets the next free Option n; a fork just gets the line
  const d=E.addLink('workflow',data,'ok','e',{branchLabel:n=>`Option ${n}`});
  assert.equal(d.data.edges[d.index].label,'Option 1');
  const d2=E.addLink('workflow',{...d.data,edges:d.data.edges.map(e=>e===d.data.edges[d.index]?e:e)},'ok','submit',{branchLabel:n=>`Option ${n}`});
  assert.notEqual(d2.data.edges[d2.index].label,'Option 1');
  const fork={version:1,title:'Fork',nodes:[{id:'s',type:'start',label:'S'},{id:'f',type:'fork',label:'F'},{id:'a',type:'process',label:'A'},{id:'b',type:'process',label:'B'},{id:'c',type:'process',label:'C'},{id:'j',type:'join',label:'J'},{id:'e',type:'end',label:'E'}],
    edges:[{from:'s',to:'f'},{from:'f',to:'a'},{from:'f',to:'b'},{from:'a',to:'j'},{from:'b',to:'j'},{from:'j',to:'e'}]};
  const f=E.addLink('workflow',fork,'f','c');
  assert.deepEqual(f.data.edges[f.index],{from:'f',to:'c'});
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'j','c')),'oneWayOut');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'s','c')),'oneWayOut');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'e','c')),'endNoOut');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'c','s')),'startNoIn');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'c','c')),'selfLink');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'f','a')),'linkExists');
  assert.equal(codeOf(()=>E.addLink('workflow',fork,'f','nope')),'unknownEntity');
});

test('workflow removeLink heals types; line text rules for decisions and loops',async()=>{
  const E=await edit(),data=approval();
  const yes=data.edges.findIndex(e=>e.label==='Yes');
  const r=E.removeLink('workflow',data,yes);
  assert.equal(r.data.nodes.find(n=>n.id==='ok').type,'process');
  assert.equal(r.data.edges.length,data.edges.length-1);
  const fork={version:1,title:'Fork',nodes:[{id:'s',type:'start',label:'S'},{id:'f',type:'fork',label:'F'},{id:'a',type:'process',label:'A'},{id:'b',type:'process',label:'B'},{id:'j',type:'join',label:'J'},{id:'e',type:'end',label:'E'}],
    edges:[{from:'s',to:'f'},{from:'f',to:'a'},{from:'f',to:'b'},{from:'a',to:'j'},{from:'b',to:'j'},{from:'j',to:'e'}]};
  const rf=E.removeLink('workflow',fork,fork.edges.findIndex(e=>e.from==='b'&&e.to==='j'));
  assert.equal(rf.data.nodes.find(n=>n.id==='j').type,'process');
  const rf2=E.removeLink('workflow',fork,fork.edges.findIndex(e=>e.from==='f'&&e.to==='b'));
  assert.equal(rf2.data.nodes.find(n=>n.id==='f').type,'process');
  const no=data.edges.findIndex(e=>e.label==='No');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,no,'  ')),'labelNeeded');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,no,'Yes')),'labelTaken');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,data.edges.findIndex(e=>e.kind==='loop'),'')),'labelNeeded');
  assert.equal(E.setLinkLabel('workflow',data,no,'Rejected').data.edges[no].label,'Rejected');
  const plain=E.setLinkLabel('workflow',data,0,'Begin');
  assert.equal(plain.data.edges[0].label,'Begin');
  assert.ok(!('label' in E.setLinkLabel('workflow',plain.data,0,'').data.edges[0]),'empty text deletes a plain label');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,no,'x'.repeat(121))),'nameTooLong');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,99,'x')),'unknownLink');
  assert.equal(codeOf(()=>E.setLinkLabel('workflow',data,-1,'x')),'unknownLink');
  assert.equal(codeOf(()=>E.removeLink('workflow',data,data.edges.length)),'unknownLink');
});

test('architecture lines: add, refuse self and duplicate, label and remove',async()=>{
  const E=await edit(),data={version:1,title:'A',nodes:[{id:'web',label:'Web'},{id:'db',label:'DB'}],edges:[{from:'web',to:'db',label:'reads'}]};
  const r=E.addLink('architecture',data,'db','web');
  assert.deepEqual(r.data.edges[r.index],{from:'db',to:'web'});
  assert.equal(codeOf(()=>E.addLink('architecture',data,'web','db')),'linkExists');
  assert.equal(codeOf(()=>E.addLink('architecture',data,'web','web')),'selfLink');
  assert.ok(!('label' in E.setLinkLabel('architecture',data,0,' ').data.edges[0]));
  assert.deepEqual(E.removeLink('architecture',data,0).data.edges,[]);
});

test('sequence lines: add at the end, label needed, remove inside a fragment, the only message stays',async()=>{
  const E=await edit();
  const data={version:1,title:'Ranges',participants:[{id:'a',label:'A'},{id:'b',label:'B'}],
    messages:[{id:'m1',from:'a',to:'b',label:'1'},{id:'m2',from:'b',to:'a',label:'2'},{id:'m3',from:'a',to:'b',label:'3'},{id:'m4',from:'b',to:'a',label:'4'}],
    activations:[{participant:'b',from:'m1',to:'m2'}],
    fragments:[{kind:'alt',label:'choice',from:'m2',to:'m4',branches:[{from:'m3',label:'else'}]},{kind:'opt',label:'only 3',from:'m3',to:'m3'}]};
  const add=E.addLink('sequence',data,'b','b',{messageLabel:'Think'});
  assert.equal(add.index,4);assert.deepEqual({...add.data.messages[4],id:undefined},{id:undefined,from:'b',to:'b',label:'Think'});
  assert.ok(add.data.messages[4].id&&!data.messages.some(m=>m.id===add.data.messages[4].id));
  assert.equal(codeOf(()=>E.setLinkLabel('sequence',data,0,'')),'labelNeeded');
  const r=E.removeLink('sequence',data,2);
  assert.deepEqual(r.data.messages.map(m=>m.id),['m1','m2','m4']);
  assert.deepEqual(r.data.fragments,[{kind:'alt',label:'choice',from:'m2',to:'m4',branches:[{from:'m4',label:'else'}]}]);
  validateSequence(r.data);
  const r2=E.removeLink('sequence',data,0);
  assert.deepEqual(r2.data.activations,[{participant:'b',from:'m2',to:'m2'}]);
  validateSequence(r2.data);
  const one={version:1,title:'One',participants:[{id:'a',label:'A'}],messages:[{from:'a',to:'a',label:'self'}]};
  assert.equal(codeOf(()=>E.removeLink('sequence',one,0)),'noMessages');
});

test('sequence remove keeps each branch on its own messages and drops branches left empty',async()=>{
  const E=await edit();
  const msgs=n=>Array.from({length:n},(_,i)=>({id:`m${i+1}`,from:i%2?'b':'a',to:i%2?'a':'b',label:`${i+1}`}));
  const seq=(n,fragment)=>({version:1,title:'Branches',participants:[{id:'a',label:'A'},{id:'b',label:'B'}],messages:msgs(n),fragments:[fragment]});
  const alt={kind:'alt',label:'choice',from:'m1',to:'m4',branches:[{from:'m2',label:'B branch'},{from:'m3',label:'C branch'}]};
  // the only message of branch B goes: B goes, C stays on m3
  const r=E.removeLink('sequence',seq(4,alt),1);
  assert.deepEqual(r.data.messages.map(m=>m.id),['m1','m3','m4']);
  assert.deepEqual(r.data.fragments,[{kind:'alt',label:'choice',from:'m1',to:'m4',branches:[{from:'m3',label:'C branch'}]}]);
  validateSequence(r.data);
  // the first message of a branch with more messages goes: its boundary moves to its next message
  const wide={kind:'alt',label:'choice',from:'m1',to:'m6',branches:[{from:'m2',label:'B branch'},{from:'m5',label:'C branch'}]};
  const r2=E.removeLink('sequence',seq(6,wide),1);
  assert.deepEqual(r2.data.fragments[0].branches,[{from:'m3',label:'B branch'},{from:'m5',label:'C branch'}]);
  validateSequence(r2.data);
  // the only message of the last branch goes: the last branch goes, the earlier one keeps its place
  const r3=E.removeLink('sequence',seq(4,{...alt,to:'m3'}),2);
  assert.deepEqual(r3.data.fragments,[{kind:'alt',label:'choice',from:'m1',to:'m2',branches:[{from:'m2',label:'B branch'}]}]);
  validateSequence(r3.data);
  // the fragment start goes and the first section is empty: the first branch joins the first section, C keeps m3
  const r4=E.removeLink('sequence',seq(4,alt),0);
  assert.deepEqual(r4.data.fragments,[{kind:'alt',label:'choice',from:'m2',to:'m4',branches:[{from:'m3',label:'C branch'}]}]);
  validateSequence(r4.data);
  // removing a participant goes through the same rule
  const three={version:1,title:'P',participants:[{id:'a',label:'A'},{id:'b',label:'B'},{id:'c',label:'C'}],
    messages:[{id:'m1',from:'a',to:'b',label:'1'},{id:'m2',from:'a',to:'c',label:'2'},{id:'m3',from:'a',to:'b',label:'3'},{id:'m4',from:'b',to:'a',label:'4'}],fragments:[alt]};
  const rp=E.removeEntity('sequence',three,'c');
  assert.deepEqual(rp.data.fragments,[{kind:'alt',label:'choice',from:'m1',to:'m4',branches:[{from:'m3',label:'C branch'}]}]);
  validateSequence(rp.data);
});

test('every fixture: removing any message keeps every surviving branch label on a message of its own branch',async()=>{
  const E=await edit();
  for(const [name,data] of fixtures('sequence')) for(let index=0;index<data.messages.length;index++) {
    if(!(data.fragments||[]).some(f=>f.branches?.length))break;
    let r;try{r=E.removeLink('sequence',data,index);}catch(error){assert.ok(error.code,`${name} ${index}`);continue;}
    validateSequence(r.data);
    const pos=new Map(data.messages.map((m,i)=>[m.id,i]));
    for(const f of data.fragments||[])for(const [i,b] of (f.branches||[]).entries()) {
      const start=pos.get(b.from),end=i+1<f.branches.length?pos.get(f.branches[i+1].from)-1:pos.get(f.to);
      const after=r.data.fragments?.find(g=>g.kind===f.kind&&g.label===f.label)?.branches?.find(g=>g.label===b.label);
      if(!after)continue;
      const at=pos.get(after.from);
      assert.ok(at>=start&&at<=end,`${name} remove ${index}: branch ${b.label} moved to ${after.from}`);
    }
  }
});

test('theme: one list, ocean sets it, slate and null remove it, unknown refused by every validator',async()=>{
  const E=await edit(),{THEMES}=require('../../packages/diagrams/architecture/schema.js');
  assert.deepEqual([...E.THEME_IDS],['slate','vivid','ocean','sand']);assert.ok(Object.isFrozen(E.THEME_IDS));
  assert.deepEqual([...THEMES],[...E.THEME_IDS]);
  for(const kind of ['workflow','sequence','architecture']) {
    const [,data]=fixtures(kind)[0];
    const ocean=E.setTheme(kind,data,'ocean').data;
    assert.equal(ocean.theme,'ocean');VALIDATE[kind](ocean);
    assert.ok(!('theme' in E.setTheme(kind,ocean,'slate').data));
    assert.ok(!('theme' in E.setTheme(kind,ocean,null).data));
    assert.equal(codeOf(()=>E.setTheme(kind,data,'neon')),'invalid');
    assert.throws(()=>VALIDATE[kind]({...data,theme:'neon'}),/theme/);
    for(const id of ['slate','vivid','ocean','sand'])VALIDATE[kind]({...data,theme:id});
    assert.equal(data.theme,undefined);
  }
});

test('box text: subtitle and description lines; undefined keys untouched; limits',async()=>{
  const E=await edit();
  for(const kind of ['workflow','sequence','architecture']) {
    const [,data]=fixtures(kind)[0],id=ids(kind,data)[0],box=d=>(kind==='sequence'?d.participants:d.nodes)[0];
    const r=E.setEntityText(kind,data,id,{subtitle:'  Sub ',description:'a\n\n b \r\n'}).data;
    assert.deepEqual([box(r).subtitle,box(r).details],['Sub',['a','b']]);
    const kept=E.setEntityText(kind,r,id,{description:''}).data;
    assert.ok(!('details' in box(kept)));assert.equal(box(kept).subtitle,'Sub');
    const noSub=E.setEntityText(kind,r,id,{subtitle:''}).data;
    assert.ok(!('subtitle' in box(noSub)));assert.deepEqual(box(noSub).details,['a','b']);
    assert.equal(codeOf(()=>E.setEntityText(kind,data,id,{description:Array.from({length:13},(_,i)=>`l${i}`).join('\n')})),'tooManyLines');
    assert.equal(codeOf(()=>E.setEntityText(kind,data,id,{description:'x'.repeat(1001)})),'nameTooLong');
    assert.equal(codeOf(()=>E.setEntityText(kind,data,id,{subtitle:'x'.repeat(161)})),'nameTooLong');
    assert.equal(codeOf(()=>E.setEntityText(kind,data,'nope',{subtitle:'x'})),'unknownEntity');
  }
});

test('a diagram over 60 000 characters is refused as tooLarge',async()=>{
  const E=await edit();
  const nodes=Array.from({length:5},(_,i)=>({id:`n${i}`,label:`N${i}`,...(i<4?{details:Array.from({length:12},()=>'x'.repeat(1000))}:{})}));
  const data={version:1,title:'Big',nodes,edges:[]};
  validateArchitecture(data);
  assert.equal(codeOf(()=>E.setEntityText('architecture',data,'n4',{description:Array.from({length:12},()=>'y'.repeat(1000)).join('\n')})),'tooLarge');
});
