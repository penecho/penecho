"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.join(__dirname, "../..");
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const turn = () => new Promise(resolve => setImmediate(resolve));

// Run the real state loader and send handlers. Hold each response independently to
// check what the user sees while the folder is still being written.
function harness({ sending = false, here = false, hosted = false, stubPreview = true } = {}) {
  const requests = [], events = [], errors = [], notices = [], saved = deferred(), state = deferred(), list = deferred();
  const input = { value:"Fix the slow handoff", focus() {} };
  const form = { dataset:{ comp:"home-p", on:here ? "step" : "home", preview:"1" }, classList:{ add() {}, remove() {} } };
  const line = { id:"saved-line", slug:"saved-line", title:"Saved line", status:"waiting", stations:[{ id:"ask-1", kind:"ask", unsent:true, text:input.value }], ask:{ text:input.value, files:[] }, result:{ text:"", files:[] }, questions:[], pictures:[], labels:[] };
  const response = data => ({ ok:true, status:200, json:async () => data });
  const fetch = async (url, init) => {
    requests.push({ url, method:init.method, body:init.body && JSON.parse(init.body) });
    if (url.endsWith(sending ? "/topics" : "/unsent")) return response(await saved.promise);
    if (/\/state(?:\?|$)/.test(url)) return response(await state.promise);
    if (url === "/api/lines/projects") return response(await list.promise);
    throw new Error(`Unexpected request: ${url}`);
  };
  const context = vm.createContext({
    LINE_STATUS:require('../../packages/shared/line-status.js'),
    ACT:{}, HOSTED:hosted ? {} : null, EMBED:null, navigationTransition:0,
    navigator:{ platform:"MacIntel" }, localStorage:{ getItem:key => sending && key === "penecho-lines-test-run" ? "1" : null }, window:{}, addEventListener() {}, location:{ hash:"#p" },
    document:{ getElementById:() => null, addEventListener() {}, documentElement:{ addEventListener() {} } },
    fetch, hostedFetch:(url, init) => fetch(`/api/lines${url}`, init),
    $:selector => selector === ".cmp-input" ? input : null, $$:() => [form],
    isWork:s => s.kind === "work", isEnd:s => ["merge", "deliver"].includes(s.kind), canReview:() => false,
    homeShape:() => "code", embedCanvas:() => ({}), embedShown() {}, closeMenu() {},
    toast:(message, options) => { errors.push(message); notices.push(options); }, syncComposer() {},
    refreshAfterChange:() => events.push("refresh"), refreshChrome:() => events.push("chrome"), renderRail() {}, renderSwitcher() {},
    scrollToItem:step => events.push(`scroll:${step}`), scrollToLatest:() => events.push("latest"),
    syncHash() {}, pollActivity:async () => events.push("activity"),
    go:route => {
      context.route = route;
      events.push(`open:${route.line || route.view}`);
      // Render asks for what the page shows when navigation was given only a projection.
      vm.runInContext("S.route = route; if (lacks(project(), routeNeeds(S.route))) readNeeds(project(), routeNeeds(S.route)).catch(() => {});", context);
    },
  });
  const ui = Object.fromEntries(["syncComposer", "refreshAfterChange", "refreshChrome", "renderRail", "renderSwitcher"].map(name => [name, context[name]]));
  for (const name of ["state", "composer", "pages"]) vm.runInContext(require("../helpers/source.js").source(`apps/web/lines/${name}.js`), context, { filename:name });
  Object.assign(context, ui);
  context.form = form;
  context.line = line;
  vm.runInContext(`
    S.cur = 'p'; S.data.p = { id:'p', code:true, defaultAgent:'codex', lines:${here ? "[line]" : "[]"}, landed:[], backlog:[], partial:'home', notes:[], pictures:[], files:[] };
    S.route = ${here ? "{view:'line',line:'saved-line'}" : "{view:'home'}"};
    S.agents = [{id:'codex',available:true}];
    Object.assign(comp('home-p'), {text:'Fix the slow handoff',defaults:${here ? "{topic:'saved-line'}" : "{}"},flags:${here ? "{topic:'saved-line'}" : "{}"}});
    ${stubPreview ? "renderPathPreview = () => {};" : ""}
  `, context);
  const start = () => vm.runInContext(sending ? "SEND.home({text:comp('home-p').text,files:comp('home-p').files||[],refers:(comp('home-p').refers||[]).map(r=>r.step),quotes:[...(comp('home-p').refers||[])],box:'home-p',flags:comp('home-p').flags}, " + (here ? "line" : "null") + ")" : "saveToTopic(form,{agent:{id:'codex'}})", context);
  const accept = async () => { saved.resolve({ slug:line.id, step:"ask-1" }); await turn(); await turn(); };
  const showState = async () => {
    state.resolve({ format:2, rev:"new", project:{ id:"p", code:true }, lines:[line], landed:[], backlog:[], files:[], pictures:[] });
    await turn(); await turn();
  };
  const posts = () => requests.filter(r => r.method === "POST");
  return { context, requests, posts, events, errors, notices, saved, state, list, input, form, start, accept, showState, read:code => vm.runInContext(code, context) };
}

for (const sending of [false, true]) {
  const mode = sending ? "run" : "save for an agent";
  test(`home send (${mode}) is on a new line at once, before the folder is written`, async () => {
    const h = harness({ sending });
    h.start();
    // Nothing has been answered, and the line is already open with what you wrote.
    assert.ok(h.events.some(e => /^open:saving-/.test(e)), "the new line opens straight away");
    assert.match(h.read("S.route.line"), /^saving-/);
    assert.equal(h.read("project().lines[0].title"), "Fix the slow handoff");
    assert.equal(h.read("project().lines[0].stations[0].text"), "Fix the slow handoff");
    if (!sending) assert.equal(h.read("comp('home-p').text"), "", "the box is free for the next thing");
    assert.equal(h.form.dataset.busy, undefined);
    await turn();
    assert.equal(h.posts().length, 1, "the folder is written behind the page");
    await h.accept();
    // The server's names take over, on the page and in the address.
    assert.equal(h.read("S.route.line"), "saved-line");
    assert.equal(h.read("project().lines[0].id"), "saved-line");
    if (!sending) assert.equal(h.read("S.askFor['saved-line/ask-1']"), "codex");
    await h.showState();
    assert.equal(h.read("project().lines.length"), 1, "the server's line replaces the one shown, with no copy left");
    assert.equal(h.read("project().lines[0].ask.text"), "Fix the slow handoff");
    h.list.reject(new Error("Summary refresh failed"));
    await turn();
    assert.deepEqual(h.errors, [], "a background list failure must not turn a saved Ask into a send failure");
  });
}

for (const sending of [false, true]) test(`a new line ${sending ? "sent" : "saved"} with Off main chosen stands off main at once and asks for it`, async () => {
  const h = harness({ sending });
  h.read("Object.assign(project(),{git:true,trunk:'main'}); comp('home-p').flags.target = {off:true}");
  h.start();
  assert.equal(h.read("project().lines[0].offMain"), true, "never drawn on main while it is saved");
  await turn();
  assert.equal(h.posts()[0].body.offMain, true);
});

for (const sending of [false, true]) test(`a follow-up (${sending ? "run" : "save"}) is on its line at once`, async () => {
  const h = harness({ here:true, sending });
  const before = h.read("line.stations.length");
  h.start();
  assert.equal(h.read("lineById(project(),'saved-line').stations.length"), before + 1, "the new node is there before any answer");
  assert.ok(h.events.includes("refresh"));
  assert.ok(h.events.some(e => /^scroll:saving-/.test(e)));
  assert.ok(!h.events.some(e => e.startsWith("open:")), "you stay where you are");
  await turn();
  assert.equal(h.posts()[0].body.topic, "saved-line");
  await h.accept();
  if (sending) assert.ok(h.events.includes("activity"));
  h.list.resolve({ projects:[] });
});

test("a failed save takes its line off the page and puts your words back in the box", async () => {
  const h = harness();
  h.start();
  assert.equal(h.read("comp('home-p').text"), "");
  h.saved.reject(new Error("Save failed"));
  await turn(); await turn();
  assert.equal(h.read("comp('home-p').text"), "Fix the slow handoff");
  assert.equal(h.read("project().lines.length"), 0);
  assert.equal(h.read("S.route.view"), "home");
  assert.equal(h.posts().length, 1);
  assert.equal(h.errors.length, 1, "it says once that it was not saved");
});

test("a file on its own goes to Canvases & files and starts no agent", async () => {
  const h = harness({ sending:true }), uploads = [];
  h.context.uploadFiles = async (p, files, dir) => {
    uploads.push({ project:p.id, files:[...files], dir });
    return files.map(f => ({ path:`files/${f.name}`, name:f.name, type:f.type }));
  };
  h.context.loadState = async () => { h.events.push("state"); };
  h.read("comp('home-p').text = ''; comp('home-p').files = [{ name:'test.csv', type:'text/csv', blob:{ size:10 } }]");
  await h.start();
  assert.equal(uploads.length, 1, "the file is uploaded");
  assert.equal(uploads[0].dir, "files", "into Canvases & files, not a Line's folder");
  assert.equal(h.posts().length, 0, "no Ask is saved or run");
  assert.match(h.errors[0], /added to Canvases & files/);
  // Words with the same file are still an Ask, so a line is started.
  h.read("comp('home-p').text = 'Use test.csv'");
  const asked = h.start();
  await turn();
  assert.equal(h.posts().length, 1);
  await h.accept();
  await asked;
  h.list.resolve({ projects:[] });
});

test("a poll that arrives before the folder is written keeps what you just added", async () => {
  const h = harness();
  h.start();
  const shown = h.read("S.route.line");
  // A state read before the save holds nothing new.
  h.state.resolve({ format:2, rev:"old", project:{ id:"p", code:true }, lines:[], landed:[], backlog:[], files:[], pictures:[] });
  await h.read("loadState('p',{force:true,whole:true})");
  assert.equal(h.read("project().lines[0]?.id"), shown);
  assert.equal(h.read("project().lines[0].stations[0].text"), "Fix the slow handoff");
});

test("an older home poll cannot replace the saved line after its complete state arrives", async () => {
  const h = harness();
  const old = deferred();
  const fetch = h.context.fetch;
  h.context.fetch = (url, init) => url.includes("for=home") ? old.promise : fetch(url, init);
  const poll = h.read("loadState('p')");
  const full = h.read("loadState('p',{force:true,whole:true})");
  await h.showState(); await full;
  old.resolve({ ok:true, status:200, json:async () => ({ format:2, view:"home", rev:"old", project:{ id:"p", code:true }, lines:[], landed:[], backlog:[] }) });
  await poll;
  assert.equal(h.read("project().partial"), "");
  assert.equal(h.read("project().lines[0]?.id"), "saved-line");
});

test("a second Ask on a line still being saved goes to the name the server gave it", async () => {
  const h = harness();
  h.start();
  const first = h.read("S.route.line");
  h.read(`form.dataset.on = 'step'; Object.assign(comp('home-p'), {text:'And the tests'})`);
  h.start();
  assert.equal(h.read(`lineById(project(), '${first}').stations.filter(s => s.kind === 'ask').length`), 2);
  await turn();
  assert.equal(h.posts().length, 1, "the second waits for the first");
  await h.accept();
  assert.equal(h.posts().length, 2);
  assert.equal(h.posts()[1].body.topic, "saved-line");
});

test("a box opened on a line while it was being saved still sends to that line once it has its name", async () => {
  const h = harness({ sending:true });
  h.start();
  const first = h.read("S.route.line");
  // The line page's box was drawn while the line had its first name.
  h.read(`Object.assign(comp('home-p'), {text:'Next step', flags:{topic:'${first}'}, defaults:{topic:'${first}'}})`);
  await h.accept();
  assert.equal(h.read("comp('home-p').flags.topic"), "saved-line");
  h.read(`comp('home-p').flags.topic = '${first}'`);
  h.read("SEND.home({text:'Next step',files:[],flags:comp('home-p').flags,box:'home-p'}, lineById(project(), 'saved-line'))");
  assert.ok(!h.events.slice(-3).some(e => /^open:saving-/.test(e)), "no new line is started");
  await turn();
  assert.equal(h.posts()[1].body.topic, "saved-line");
});

test("attachments, references and source line are captured before upload completes", async () => {
  const h = harness({ here:true }), upload = deferred();
  h.context.uploadFiles = async () => upload.promise;
  h.read("Object.assign(comp('home-p'),{files:[{name:'notes.txt'}],refers:[{step:'note-1'}]})");
  h.start();
  h.read("navigationTransition++; S.route = {view:'line',line:'other'}; comp('home-p').refers = []");
  upload.resolve([{ path:"files/_incoming/notes.txt", name:"notes.txt" }]);
  await turn();
  const [post] = h.posts();
  assert.equal(post.body.topic, "saved-line");
  assert.deepEqual(post.body.refers, ["note-1"]);
  assert.equal(post.body.attachments[0].path, "files/_incoming/notes.txt");
  await h.accept();
  h.list.resolve({ projects:[] });
});

test("the new-line branch choice stays with the submitted request during upload", async () => {
  const h = harness(), upload = deferred();
  h.context.uploadFiles = async () => upload.promise;
  h.read("Object.assign(project(),{git:true,trunk:'main'}); Object.assign(comp('home-p'),{files:[{name:'notes.txt'}],flags:{target:{branch:'feature'}}})");
  h.start();
  h.read("comp('home-p').flags.target = {off:true}");
  upload.resolve([{ path:"files/_incoming/notes.txt", name:"notes.txt" }]);
  await turn();
  const [post] = h.posts();
  assert.equal(post.body.branch, "feature");
  assert.equal(post.body.offMain, undefined);
  await h.accept();
  h.list.resolve({ projects:[] });
});

test("the explicit test-run mode also opens at once on a hosted page", async () => {
  const h = harness({ sending:true, hosted:true });
  h.start();
  assert.ok(h.events.some(e => /^open:saving-/.test(e)));
  await turn();
  assert.equal(h.posts().length, 1);
  await h.accept();
  assert.equal(h.read("S.route.line"), "saved-line");
  h.list.resolve({ projects:[] });
});

test("PE-911: the Cloud composer only opens the acknowledged Line, not a temporary one", async () => {
  const h = harness({ hosted:true });
  h.start(); h.start();
  assert.equal(h.read("S.route.view"), "home");
  assert.equal(h.read("comp('home-p').text"), "Fix the slow handoff");
  assert.ok(h.read("comp('home-p').sending"));
  await turn(); assert.equal(h.posts().length, 1);
  await h.accept();
  assert.deepEqual(h.events.filter(event => event.startsWith("open:")), ["open:saved-line"]);
  assert.equal(h.read("lineById(project(), 'saved-line').stations[0].id"), "ask-1");
  h.list.resolve({ projects:[] });
});

for (const here of [false, true]) test(`${here ? 'follow-up' : 'new-Line'} attachments reserve their space before upload and through save acknowledgement`, async () => {
  const h = harness({ here }), upload = deferred();
  h.context.uploadFiles = async () => upload.promise;
  h.read(`comp('home-p').files = [
    {name:'screen.png',type:'image/png',url:'blob:local-preview',blob:{private:true}},
    {name:'no-mime.svg',type:'',url:''},
    {name:'notes.txt',type:'text/plain'}
  ]`);
  h.start();
  const attachments = () => JSON.parse(h.read("JSON.stringify(project().lines[0].stations.find(s => s.pendingFiles).pendingFiles)"));
  const expected = [
    { name:'screen.png', image:true, url:'blob:local-preview' },
    { name:'no-mime.svg', image:true, url:'' },
    { name:'notes.txt', image:false, url:'' }
  ];
  assert.deepEqual(attachments(), expected, 'presentation is available in the first synchronous render');
  assert.equal(h.read("project().lines[0].stations.find(s => s.pendingFiles).files.length"), 0, 'local URLs never become authoritative paths');
  assert.equal(h.read("project().files.length"), 0, 'the file catalog contains no fabricated entries');
  upload.resolve([{ path:'files/_incoming/screen.png', name:'screen.png', type:'image/png' }]);
  await turn(); await h.accept();
  assert.deepEqual(attachments(), expected, 'acknowledgement must not remove local presentation before refreshed state arrives');
  assert.equal(h.posts()[0].body.attachments[0].path, 'files/_incoming/screen.png');
  assert.equal(h.posts()[0].body.pendingFiles, undefined, 'presentation is never persisted');
  h.list.resolve({ projects:[] });
});

test('a failed image upload restores the original preview for retry', async () => {
  const h = harness(), upload = deferred();
  h.context.uploadFiles = async () => upload.promise;
  h.read("comp('home-p').files = [{name:'screen.png',type:'image/png',url:'blob:keep-for-retry',blob:{bytes:true}}]");
  const file = h.read("comp('home-p').files[0]");
  const saving = h.start();
  upload.reject(new Error('Upload failed')); await saving;
  assert.equal(h.read("project().lines.length"), 0);
  assert.equal(h.read("comp('home-p').files[0]"), file, 'rollback returns the original attachment object');
  assert.equal(file.url, 'blob:keep-for-retry');
  assert.equal(h.posts().length, 0, 'no incomplete Ask is persisted');
});

for (const sending of [false, true]) test(`Canvas sidebar follow-up waits for the Canvas save before ${sending ? "running" : "saving the Ask"}`, async () => {
  const h = harness({ here:true, sending }), ready = deferred(), target = "files/panned/canvas.penecho.json";
  h.context.embedCanvas = () => ({ canvas:target });
  h.context.embedCanvasReady = () => ready.promise;
  h.start();
  await turn();
  assert.equal(h.posts().length, 0);
  const viewport = { x:7440, y:8458, w:3640, h:3084 };
  ready.resolve(viewport);
  await turn();
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.posts()[0].body.canvasView, viewport);
  assert.equal(h.posts()[0].body.topic, "saved-line");
  assert.equal(h.posts()[0].body.canvas, target);
  await h.accept();
});

test("the sidebar accepts viewport data only from its matching Canvas save reply", async () => {
  const handlers = new Map();
  const parent = { postMessage() {} }, target = "files/sketch/canvas.penecho.json";
  const c = { URLSearchParams, setTimeout, clearTimeout, window:{ parent }, location:{ origin:"http://localhost", search:"?embed=panel&canvas=" + encodeURIComponent(target), hash:"#p/line/l" },
    document:{ documentElement:{ classList:{ add() {} } } }, addEventListener:(type, fn) => handlers.set(type, fn), removeEventListener:type => handlers.delete(type) };
  const source = require("../helpers/source.js").source("apps/web/lines/embed.js");
  vm.runInNewContext(source.slice(0, source.indexOf("const embedKeeps")), c);
  let ask;
  parent.postMessage = message => { ask = message.ask; };
  const respond = fields => handlers.get("message")({ source:parent, origin:c.location.origin, data:{ source:"penecho-canvas", file:ask, canvas:target, ...fields } });
  const first = c.embedCanvasReady(), view = { x:800, y:900, w:500, h:300 };
  respond({ file:"different-handshake", view });
  assert.ok(handlers.has("message"));
  respond({ view });
  assert.deepEqual(await first, view);
  const changed = c.embedCanvasReady();
  respond({ canvas:"files/other/canvas.penecho.json", view });
  await assert.rejects(changed, /open Canvas changed/);
  const failed = c.embedCanvasReady();
  respond({ error:"Save failed" });
  await assert.rejects(failed, /Save failed/);
});

test("sent image retains its decoded blob preview across save landing, upgrades placeholder metadata, and invalidates on disk edits", async () => {
  const h = harness({ here:true }), upload = deferred();
  const revoked = [];
  h.context.URL = { revokeObjectURL:u => revoked.push(u) };
  h.context.uploadFiles = async () => upload.promise;
  h.read(`
    comp('home-p').text = 'Check the screenshot';
    comp('home-p').files = [{ name:'shot.png', type:'image/png', url:'blob:http://localhost/shot-1', blob:{ bytes:true } }];
  `);
  h.start();
  upload.resolve([{ path:'files/_incoming/shot.png', name:'shot.png', type:'image/png' }]);
  await turn();
  h.saved.resolve({ slug:"saved-line", step:"ask-2" });
  await turn(); await turn();

  // First refreshed state lands with real file metadata; keepSaving pairs pendingFiles -> files.
  const serverLine = {
    id:"saved-line", slug:"saved-line", title:"Saved line", status:"waiting",
    stations:[
      { id:"ask-1", kind:"ask", unsent:true, text:"Fix the slow handoff", files:[] },
      { id:"ask-2", kind:"ask", unsent:true, text:"Check the screenshot", files:[{ path:"files/saved-line/shot-2.png", name:"shot-2.png", image:true }] },
    ],
    ask:{ text:"Fix the slow handoff", files:[] }, result:{ text:"", files:[] }, questions:[], pictures:[], labels:[],
  };
  h.state.resolve({
    format:2, rev:"r2", project:{ id:"p", code:true },
    lines:[serverLine], landed:[], backlog:[],
    files:[{ path:"files/saved-line/shot-2.png", size:0, mtime:1000 }], pictures:[],
  });
  await turn(); await turn();

  assert.equal(h.read("sentImagePreviewUrl(project(), 'files/saved-line/shot-2.png', assetUrl(project(), 'files/saved-line/shot-2.png'))"), "blob:http://localhost/shot-1", "saved image keeps local blob preview seamlessly");
  assert.equal(h.read("isSentImagePreviewRetained('blob:http://localhost/shot-1')"), true);

  // Real file metadata arriving (size 0 -> 12400) does not invalidate the retained preview.
  h.read("project().files = [{ path:'files/saved-line/shot-2.png', size:12400, mtime:2000 }];");
  assert.equal(h.read("sentImagePreviewUrl(project(), 'files/saved-line/shot-2.png', assetUrl(project(), 'files/saved-line/shot-2.png'))"), "blob:http://localhost/shot-1", "placeholder metadata upgrade preserves retained blob preview");

  // Later edit on disk (e.g. Canvas edit changing mtime/size) invalidates and revokes the stale blob.
  h.read("project().files = [{ path:'files/saved-line/shot-2.png', size:15800, mtime:3500 }];");
  assert.equal(h.read("sentImagePreviewUrl(project(), 'files/saved-line/shot-2.png', assetUrl(project(), 'files/saved-line/shot-2.png'))"), "", "disk edit invalidates retained local preview");
  assert.equal(h.read("isSentImagePreviewRetained('blob:http://localhost/shot-1')"), false);
  assert.deepEqual(revoked, ["blob:http://localhost/shot-1"]);
  h.list.resolve({ projects:[] });
});

test("a racing state poll before settleSaving does not duplicate the unsent Ask or drop its local image preview", async () => {
  const h = harness({ here:true }), upload = deferred();
  h.context.uploadFiles = async () => upload.promise;
  h.read(`
    comp('home-p').text = 'Steer with screenshot';
    comp('home-p').files = [{ name:'shot.png', type:'image/png', url:'blob:http://localhost/steer-shot', blob:{ bytes:true } }];
  `);
  h.start();
  // Simulate a poll arriving after server wrote ask-2 to disk but BEFORE POST /unsent resolves into settleSaving.
  h.read(`adoptState({
    format:2, rev:'race-1', project:{ id:'p', code:true },
    lines:[{
      id:'saved-line', slug:'saved-line', title:'Saved line', status:'waiting',
      stations:[
        { id:'ask-1', kind:'ask', unsent:true, text:'Fix the slow handoff', files:[] },
        { id:'ask-2', kind:'ask', unsent:true, text:'Steer with screenshot', files:[{ path:'files/saved-line/shot.png', name:'shot.png', image:true }] },
      ],
      ask:{ text:'Fix the slow handoff', files:[] }, result:{ text:'', files:[] }, questions:[], pictures:[], labels:[],
    }],
    landed:[], backlog:[],
    files:[{ path:'files/saved-line/shot.png', size:8192, mtime:5000 }], pictures:[],
  })`);
  const stationIdsDuringRace = h.read("project().lines[0].stations.filter(s => s.kind === 'ask').map(s => s.id)");
  assert.equal(stationIdsDuringRace.length, 2, "racing poll hides the server twin so no duplicate card flashes");
  assert.match(stationIdsDuringRace[1], /^saving-/, "optimistic station stays mounted until settleSaving");
  assert.equal(h.read("sentImagePreviewUrl(project(), 'files/saved-line/shot.png', assetUrl(project(), 'files/saved-line/shot.png'))"), "blob:http://localhost/steer-shot", "preview mapping is captured even from the racing poll");

  upload.resolve([{ path:'files/_incoming/shot.png', name:'shot.png', type:'image/png' }]);
  await turn();
  h.saved.resolve({ slug:"saved-line", step:"ask-2" });
  await turn(); await turn();
  const afterSettle = JSON.parse(h.read("JSON.stringify(project().lines[0].stations.filter(s => s.kind === 'ask').map(s => s.id))"));
  assert.deepEqual(afterSettle, ["ask-1", "ask-2"], "settleSaving promotes cleanly with no duplicate ask-2");
  h.list.resolve({ projects:[] });
});

test("rememberSentImagePreview ignores moved _incoming server URLs and preserves Canvas draft edits without revoking or reloading", async () => {
  const h = harness({ here:true });
  const revoked = [];
  let blobSeq = 0;
  h.context.URL = {
    createObjectURL: () => `blob:http://localhost/canvas-edit-${++blobSeq}`,
    revokeObjectURL: url => revoked.push(url),
  };

  // 1. A server URL pointing at files/_incoming/ must never be cached as the preview for files/<line>/...,
  // because the server moves/deletes the _incoming file on save (which would cause a 404 broken image flash).
  h.read(`
    project().files = [
      { path:'files/saved-line/drawing-2.png', size:4200, mtime:1000 },
      { path:'files/saved-line/drawing-3.png', size:5300, mtime:1000 },
    ];
    rememberSentImagePreview(project(), 'files/saved-line/drawing-2.png', '/api/lines/projects/p/file?path=files%2F_incoming%2Fdrawing-abc.png&v=999');
  `);
  assert.equal(
    h.read("sentImagePreviewUrl(project(), 'files/saved-line/drawing-2.png', assetUrl(project(), 'files/saved-line/drawing-2.png'))"),
    "",
    "moved _incoming server URL is not retained as preview for saved line image"
  );

  // 2. Editing a draft image in Canvas immediately retains its decoded blob preview, updates file metadata on save,
  // and keeps the blob intact through reconcileSavedDrawing without revoking it.
  const saveGate = deferred();
  const store = new Map();
  let uidSeq = 0;
  h.context.uid = p => `${p}-${++uidSeq}`;
  h.context.sessionStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };
  h.context.window.PenEchoCanvasShell = {
    awaitSave: () => saveGate.promise,
  };
  h.read(`
    sessionStorage.setItem(DRAWING_KEY, JSON.stringify({
      project:'p',
      comp:'home-p',
      source:'files/saved-line/drawing-2.penecho.json',
      picture:'files/saved-line/drawing-2.png',
      ask:{ line:'saved-line', step:'ask-1', path:'files/saved-line/drawing-2.png' },
      before:1000,
    }));
    applyOptimisticDrawingPreview({
      saveId:'save-edit-1',
      project:'p',
      source:'files/saved-line/drawing-2.penecho.json',
      picture:'files/saved-line/drawing-2.png',
      blob:{ png:true },
      mtime:2500,
    });
  `);
  assert.equal(
    h.read("sentImagePreviewUrl(project(), 'files/saved-line/drawing-2.png', assetUrl(project(), 'files/saved-line/drawing-2.png'))"),
    "blob:http://localhost/canvas-edit-1",
    "draft Canvas edit immediately retains fresh blob preview"
  );

  // Background Canvas save finishes and reconciles metadata.
  h.read(`
    reconcileSavedDrawing({
      saveId:'save-edit-1',
      project:'p',
      source:'files/saved-line/drawing-2.penecho.json',
      picture:'files/saved-line/drawing-2.png',
      pictureMtime:2600,
      pictureSize:6100,
    });
  `);
  saveGate.resolve({ ok:true, failed:false, picture:'files/saved-line/drawing-2.png', pictureMtime:2600, pictureSize:6100 });
  await turn(); await turn();

  assert.equal(h.read("fileEntry(project(), 'files/saved-line/drawing-2.png')?.mtime"), 2600, "p.files mtime is updated immediately on Canvas save");
  assert.equal(h.read("fileEntry(project(), 'files/saved-line/drawing-2.png')?.size"), 6100, "p.files size is updated immediately on Canvas save");
  assert.equal(
    h.read("sentImagePreviewUrl(project(), 'files/saved-line/drawing-2.png', assetUrl(project(), 'files/saved-line/drawing-2.png'))"),
    "blob:http://localhost/canvas-edit-1",
    "retained blob preview survives Canvas save reconciliation without reloading"
  );
  assert.deepEqual(revoked, [], "retained Canvas edit blob URL is not prematurely revoked");
});

test("client sendComposer / saveToTopic strips leading /goal for AI asks but leaves saveNote untouched", async () => {
  const h = harness({ sending:false });
  h.read("comp('home-p').text = '/goal Build a reliable cache'");
  h.start();
  assert.equal(h.read("project().lines[0].title"), "Build a reliable cache", "optimistic title strips /goal");
  assert.equal(h.read("project().lines[0].stations[0].text"), "Build a reliable cache", "optimistic ask text strips /goal");
  await turn();
  assert.equal(h.posts()[0].body.text, "Build a reliable cache");
  assert.equal(h.posts()[0].body.workflows, true);
  assert.equal(h.posts()[0].body.workflow, "goal-loop");
  await h.accept();
  h.list.resolve({ projects:[] });

  // Saving as note keeps /goal literal and does not inject workflow flags.
  const noteH = harness({ sending:false });
  noteH.read("comp('home-p').text = '/goal Keep this literal note'");
  noteH.context.embedCanvasReady = async () => {};
  noteH.context.fetch = async (url, init) => {
    noteH.requests.push({ url, method:init.method, body:init.body && JSON.parse(init.body) });
    return { ok:true, status:200, json:async () => ({ slug:"note-line", step:"note-1" }) };
  };
  noteH.read("saveNote(form)");
  await turn();
  const notePost = noteH.posts()[0];
  assert.equal(notePost.url, "/api/lines/projects/p/yours");
  assert.equal(notePost.body.text, "/goal Keep this literal note");
  assert.equal(notePost.body.workflow, undefined);

  // Bare /goal in sendComposer toasts and focuses input without sending.
  const emptyH = harness({ sending:false });
  let focused = false;
  emptyH.input.focus = () => { focused = true; };
  emptyH.read("comp('home-p').text = '/goal   '");
  emptyH.read("sendComposer(form)");
  await turn();
  assert.equal(emptyH.posts().length, 0);
  assert.equal(focused, true);
  assert.ok(emptyH.errors.some(msg => msg.includes("/goal")));
});

test("client sendComposer does not intercept /roundtable and removes it from COMMANDS while keeping /goal", async () => {
  const h = harness({ sending:false });
  h.read("comp('home-p').text = '/roundtable Should PenEcho ship Windows first?'");
  h.start();
  await turn();
  assert.equal(h.posts()[0].body.text, "/roundtable Should PenEcho ship Windows first?");
  assert.equal(h.posts()[0].body.workflow || "", "", "/roundtable must not stamp workflow: round-table");
  await h.accept();
  h.list.resolve({ projects:[] });

  const wfCmds = JSON.parse(h.read("JSON.stringify(COMMANDS.filter(k => k.workflow).map(k => k.cmd))"));
  assert.deepEqual(wfCmds, ["/goal"], "the palette offers /goal only and not /roundtable");
  assert.deepEqual(JSON.parse(h.read("JSON.stringify(parseSlashWorkflow('/roundtable x'))")), { matched:false, workflow:"", text:"/roundtable x" });
});

test("hosted composer submitting /goal strips the command, posts goal-loop workflow, and clears the composer", async () => {
  const h = harness({ hosted:true });
  h.read("comp('home-p').text = '/goal Should we split the API?'");
  h.start();
  assert.equal(h.read("comp('home-p').text"), "/goal Should we split the API?");
  assert.ok(h.read("comp('home-p').sending"));
  await turn();
  assert.equal(h.posts().length, 1);
  assert.equal(h.posts()[0].body.text, "Should we split the API?");
  assert.equal(h.posts()[0].body.workflows, true);
  assert.equal(h.posts()[0].body.workflow, "goal-loop");
  await h.accept();
  assert.equal(h.read("comp('home-p').text"), "", "hosted composer clears after save succeeds");
  assert.deepEqual(h.events.filter(event => event.startsWith("open:")), ["open:saved-line"]);
  h.list.resolve({ projects:[] });
});

test("notes-only home submitting /goal starts a Goal Loop ask instead of saving a note", async () => {
  for (const sending of [false, true]) {
    const h = harness({ sending });
    let noted = false;
    h.context.homeShape = () => "notes";
    h.context.quickNote = async () => { noted = true; };
    h.context.newNote = async () => { noted = true; };
    h.read("comp('home-p').text = '/goal Compare caching options'");
    h.read("sendComposer(form)");
    await turn();
    assert.equal(noted, false, `sending=${sending}: must not save as a note`);
    assert.equal(h.posts().length, 1);
    assert.equal(h.posts()[0].body.text, "Compare caching options");
    assert.equal(h.posts()[0].body.workflows, true);
    assert.equal(h.posts()[0].body.workflow, "goal-loop");
    await h.accept();
    h.list.resolve({ projects:[] });
  }

  // Live preview on a notes-only home does not show "Adds a note" for /goal.
  const preview = harness({ sending:false, stubPreview:false });
  const pathHost = { dataset:{}, innerHTML:"" };
  preview.context.homeShape = () => "notes";
  preview.context.$ = selector => selector === ".cmp-input" ? preview.input : selector === "#path-home-p" ? pathHost : null;
  preview.context.ic = () => "";
  preview.context.esc = s => String(s);
  preview.context.branchPicker = () => "";
  preview.read("comp('home-p').text = 'Just a plain note'; renderPathPreview(form, comp('home-p'));");
  assert.match(pathHost.innerHTML, /Adds a note/, "plain text on notes-only home previews as a note");
  preview.read("comp('home-p').text = '/goal Compare caching options'; renderPathPreview(form, comp('home-p'));");
  assert.equal(pathHost.innerHTML, "", "/goal on notes-only home does not preview as a note");
  assert.equal(preview.read("detectPath('note: keep this', { flags:{ workflow:'goal-loop', workflows:true } }, project()).kind"), "line");
});

test("docs Ask an agent submits /goal with workflow metadata while docs Add note leaves text untouched", async () => {
  const h = harness({ sending:false });
  h.form.dataset.on = "docs";
  h.form.dataset.preview = "0";
  h.read("S.route = { view:'docs', doc:'docs/plan.md' }; comp('home-p').text = '/goal Review the rollout plan'");
  const asking = h.read("sendComposer(form, 'docs-agent')");
  await turn();
  assert.equal(h.posts().length, 1);
  assert.equal(h.posts()[0].url, "/api/lines/projects/p/unsent");
  assert.equal(h.posts()[0].body.text, "Update docs/plan.md.\n\nReview the rollout plan");
  assert.equal(h.posts()[0].body.workflows, true);
  assert.equal(h.posts()[0].body.workflow, "goal-loop");
  h.saved.resolve({ slug:"saved-line", step:"ask-1" });
  await turn();
  await h.showState();
  await asking;

  // Docs "Add note" (on === "docs") leaves /goal untouched.
  const noteH = harness({ sending:false });
  const docNotes = [];
  noteH.form.dataset.on = "docs";
  noteH.form.dataset.preview = "0";
  noteH.context.loadDocs = async () => null;
  noteH.context._onDoc = payload => { docNotes.push(payload); };
  noteH.read("S.route = { view:'docs', doc:'docs/plan.md' }; SEND.doc = async payload => _onDoc(payload);");
  noteH.read("comp('home-p').text = '/goal Keep this literal doc note'");
  await noteH.read("sendComposer(form, 'docs')");
  assert.equal(noteH.posts().length, 0);
  assert.equal(docNotes.length, 1);
  assert.equal(docNotes[0].text, "/goal Keep this literal doc note");
});
