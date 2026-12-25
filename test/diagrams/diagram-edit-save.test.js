"use strict";
require("../helpers/safety.js");
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const ROOT=path.resolve(__dirname,"../..");
const {architectureHtml}=require("../../packages/diagrams/architecture/schema.js");
const {workflowHtml}=require("../../packages/diagrams/workflow/schema.js");
const arch=JSON.parse(fs.readFileSync(path.join(ROOT,"test/fixtures/diagrams/architecture/mcp.json"),"utf8"));
const flow=require("../fixtures/diagrams/workflow/samples.json").linear;

function load(overrides={}) {
  const source=require("../helpers/source.js").source("apps/web/canvas/app/diagram-edit.js");
  const calls={before:0,save:0,render:0};
  const context={
    state:{viewMode:false,userRevision:0,autoEligible:true},
    location:{origin:"http://localhost"},
    MAX_WIDGET_HTML_LENGTH:200000,
    canvasWidgetInteractive:()=>true,
    recordWidgetsBefore:()=>calls.before++,saveUserCanvasChange:()=>calls.save++,requestRender:()=>calls.render++,
    ...overrides,
  };
  vm.createContext(context);vm.runInContext(source,context);
  return {context,calls};
}
const scriptOf=(html,kind,n)=>[...html.matchAll(new RegExp(`<script\\b[^>]*data-${kind}-source[^>]*>([\\s\\S]*?)</script>`,"g"))][n][1];
async function hashOf(text){const E=await import("../../packages/diagrams/editor/edit.mjs");return E.sourceHash(text);}

test("app and runtime agree on source text and hash for every fixture",async()=>{
  const E=await import("../../packages/diagrams/editor/edit.mjs"),{context}=load();
  for(const kind of ["workflow","sequence","architecture"])for(const file of fs.readdirSync(path.join(ROOT,"test/fixtures/diagrams",kind))) {
    const value=JSON.parse(fs.readFileSync(path.join(ROOT,"test/fixtures/diagrams",kind,file),"utf8"));
    const text=E.diagramSourceText(value);
    assert.equal(context.diagramSourceText(value),text);assert.equal(context.diagramSourceHash(text),E.sourceHash(text));
  }
});

test("only the target script in a mixed document changes; every other byte stays",async()=>{
  const {context}=load();
  const one=architectureHtml(arch).match(/<section[\s\S]*<\/section>/)[0],two=one.replace(arch.title,"Second");
  const html=`<!doctype html><html><body><h1>Intro & notes</h1>${one}<p>between</p>${two}<footer>end</footer></body></html>`;
  const target=scriptOf(html,"architecture",1),next={...JSON.parse(target),title:"Edited </script>"};
  const result=context.replaceDiagramSource(html,"architecture",1,await hashOf(target),next);
  assert.ok(result.html,result.code);
  const start=html.indexOf(target,html.indexOf("Second")-2000);
  assert.equal(result.html.slice(0,start),html.slice(0,start));
  assert.equal(result.html.slice(start+context.diagramSourceText(next).length),html.slice(start+target.length));
  assert.deepEqual(JSON.parse(scriptOf(result.html,"architecture",1)),next);
  assert.equal(scriptOf(result.html,"architecture",0),scriptOf(html,"architecture",0));
  assert.ok(!scriptOf(result.html,"architecture",1).includes("</script"));
  // A wrong index still finds the one script whose hash matches.
  assert.deepEqual(JSON.parse(scriptOf(context.replaceDiagramSource(html,"architecture",0,await hashOf(target),next).html,"architecture",1)),next);
});

test("stale, oversized and malformed changes are refused",async()=>{
  const {context}=load(),html=workflowHtml(flow),text=scriptOf(html,"workflow",0),hash=await hashOf(text);
  assert.equal(context.replaceDiagramSource(html,"workflow",0,"00000000",flow).code,"stale");
  assert.equal(context.replaceDiagramSource(html,"workflow",0,hash,{...flow,notes:["x".repeat(70000)]}).code,"tooLarge");
  assert.equal(context.replaceDiagramSource(html,"workflow",0,hash,{...flow,version:2}).code,"invalid");
  assert.equal(context.replaceDiagramSource(html,"workflow",0,hash,{...flow,nodes:"no"}).code,"invalid");
  assert.equal(context.replaceDiagramSource(html,"sequence",0,hash,{version:1,title:"S",participants:[],messages:[]}).code,"stale");
  const small=load({MAX_WIDGET_HTML_LENGTH:html.length+5}).context;
  assert.equal(small.replaceDiagramSource(html,"workflow",0,hash,{...flow,title:"A much longer title than before"}).code,"tooLarge");
});

test("an accepted change is one Canvas history step and the reply carries the revision",async()=>{
  const {context,calls}=load(),html=workflowHtml(flow),replies=[];
  const widget={id:"w1",html,contentVersion:3,snapshotDataUrl:"x",frame:{contentWindow:{postMessage:(m,origin)=>replies.push([m,origin])}},hostOrigin:"http://widgets.local"};
  const next={...flow,nodes:flow.nodes.map(n=>n.id==="start"?{...n,label:"Begin"}:n)};
  context.diagramWidgetMessage(widget,{type:"penecho-diagram-change",kind:"workflow",index:0,revision:7,baseHash:await hashOf(scriptOf(html,"workflow",0)),source:next});
  assert.deepEqual(calls,{before:1,save:1,render:1});
  assert.equal(widget.contentVersion,4);assert.equal(widget.snapshotDataUrl,"");
  assert.deepEqual(JSON.parse(scriptOf(widget.html,"workflow",0)),next);
  assert.deepEqual(JSON.parse(JSON.stringify(replies)),[[{type:"penecho-diagram-saved",kind:"workflow",index:0,revision:7,ok:true},"http://widgets.local"]]);
  assert.equal(context.state.userRevision,1);assert.equal(context.state.autoEligible,false);
  // A second change built on the old hash is stale and changes nothing.
  context.diagramWidgetMessage(widget,{type:"penecho-diagram-change",kind:"workflow",index:0,revision:8,baseHash:await hashOf(scriptOf(html,"workflow",0)),source:flow});
  assert.deepEqual(calls,{before:1,save:1,render:1});assert.equal(replies.at(-1)[0].ok,false);assert.equal(replies.at(-1)[0].code,"stale");
});

test("every edit guard answers notEditable and leaves the widget alone",async()=>{
  const html=workflowHtml(flow),baseHash=await hashOf(scriptOf(html,"workflow",0));
  const cases={
    viewMode:{state:{viewMode:true}},
    viewer:{PENECHO_CONFIG:{runtime:"viewer"}},
    notInteractive:{canvasWidgetInteractive:()=>false},
    liveViewer:{liveCanvasActive:()=>true,liveCanvasCanEdit:()=>false},
  };
  const widgetCases={mcpEphemeral:{mcpEphemeral:true},pending:{pending:true},hidden:{hiddenForReplacement:true}};
  for(const [name,overrides] of [...Object.entries(cases),...Object.entries(widgetCases).map(([n])=>[n,{}])]) {
    const {context,calls}=load(overrides),replies=[];
    const widget={html,contentVersion:0,...(widgetCases[name]||{}),frame:{contentWindow:{postMessage:m=>replies.push(m)}}};
    assert.equal(context.canvasDiagramEditable(widget),false,name);
    context.diagramWidgetMessage(widget,{type:"penecho-diagram-change",kind:"workflow",index:0,revision:1,baseHash,source:flow});
    assert.equal(widget.html,html,name);assert.equal(calls.save,0,name);
    assert.equal(replies[0].ok,false,name);assert.equal(replies[0].code,"notEditable",name);
  }
  const {context}=load({liveCanvasActive:()=>true,liveCanvasCanEdit:()=>true});
  assert.equal(context.canvasDiagramEditable({html}),true);
});

test("widget-host forwards diagram changes only from the inner frame while editable, and carries editable down",()=>{
  const host=require("../helpers/source.js").source("apps/web/widget-host/widget-host.js"),app=require("../helpers/source.js").source("apps/web/canvas/app/canvas-runtime.js");
  const forward=host.slice(host.indexOf('message.type === "penecho-diagram-change"')-200,host.indexOf('message.type === "penecho-diagram-change"')+400);
  assert.match(forward,/widgetState\.interactive && widgetState\.editable/);
  assert.match(forward,/widgetLocalDiagrams\.includes\(message\.kind\)/);
  assert.ok(host.indexOf('message.type === "penecho-diagram-change"')>host.indexOf("if (event.source !== inner.contentWindow"),"guarded by the inner frame source check");
  assert.equal((host.match(/editable:(?:event\.data|message)\.editable === true/g)||[]).length,2);
  assert.match(app,/editable = typeof canvasDiagramEditable === "function" && canvasDiagramEditable\(widget\)/);
  assert.match(app,/"penecho-diagram-change"/);
  const { files }=require("../../tooling/build/web.cjs").OUTPUTS["app.js"];
  assert.equal(files.indexOf("apps/web/canvas/app/diagram-edit.js"),files.indexOf("apps/web/canvas/app/living-ink.js")+1);
});

test("a CRLF source saves: hashes ignore line-ending style, as the browser parser does",async()=>{
  const E=await import("../../packages/diagrams/editor/edit.mjs"),{context}=load();
  const crlf=JSON.stringify(flow,null,2).replace(/\n/g,"\r\n"),html=`<!doctype html><section><script type="application/json" data-workflow-source>\r\n${crlf}\r\n</script></section>`;
  // The diagram hashes script.textContent, where the HTML parser has already turned \r\n into \n.
  const parsed=`\n${crlf}\n`.replace(/\r\n?/g,"\n");
  assert.equal(E.sourceHash(`\r\n${crlf}\r\n`),E.sourceHash(parsed));
  assert.equal(context.diagramSourceHash(`\r\n${crlf}\r\n`),E.sourceHash(parsed));
  const next={...flow,title:"After CRLF"},result=context.replaceDiagramSource(html,"workflow",0,E.sourceHash(parsed),next);
  assert.ok(result.html,result.code);
  assert.deepEqual(JSON.parse(scriptOf(result.html,"workflow",0)),next);
});

test("a selected but unmoved Widget does not hold back the recovery copy (Hand-mode diagram edits)",()=>{
  const src=require("../helpers/source.js").source("apps/web/canvas/app/canvas-documents.js");
  const fn=name=>{const start=src.indexOf(`function ${name}(`);let depth=0;for(let i=src.indexOf("{",start);i<src.length;i++){if(src[i]==="{")depth++;else if(src[i]==="}"&&--depth===0)return src.slice(start,i+1);}};
  const context={state:{widgetEdit:{id:"w1",changed:false},textEditors:new Set(),widgets:[{}],images:[],textBoxes:[],animations:[],history:[],future:[],userRevision:2},
    canvasDocuments:{switching:false,activeId:"d1"},canvasDocumentsDraft:{savedKey:"d1:1:0",commitVersion:0},snapshotLoadInProgress:false,snapshotSaveInProgress:false,tiles:new Map(),window:{}};
  vm.createContext(context);
  vm.runInContext(`${fn("canvasDocumentsDraftKey")}\n${fn("canvasDocumentsDraftHasContent")}\n${fn("canvasDocumentsDraftBusy")}\n${fn("canvasDocumentsDraftUnsaved")}\nglobalThis.api={busy:canvasDocumentsDraftBusy,unsaved:canvasDocumentsDraftUnsaved};`,context);
  assert.equal(context.api.busy(),false);
  context.canvasDocumentsDraft.savedKey="d1:2:0";
  assert.equal(context.api.unsaved(),false);
  // A Widget being moved or resized still holds the copy back until it is accepted.
  context.state.widgetEdit.changed=true;
  assert.equal(context.api.busy(),true);assert.equal(context.api.unsaved(),true);
});
