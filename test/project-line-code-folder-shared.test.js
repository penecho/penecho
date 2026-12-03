"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test, after } = require("node:test");
const { parseHTML } = require("./helpers/dom.js");
const { Store } = require("../src/server/project-lines/store.js");
const { createProjectLines } = require("../src/server/project-lines/http.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-code-shared-")));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
let counter = 0;
function fresh() {
  const root = path.join(temp, String(++counter));
  fs.mkdirSync(root);
  return { root, store:new Store({ directory:path.join(root, "state") }) };
}
const folder = (root, name) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive:true }); return dir; };
const write = (file, text = "Keep this unchanged.\n") => { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); };
function snapshot(root) {
  const out = [];
  const visit = rel => {
    const file = path.join(root, rel), stat = fs.lstatSync(file);
    out.push([rel, stat.isSymbolicLink() ? fs.readlinkSync(file) : stat.isDirectory() ? "directory" : stat.isSocket() ? "socket" : fs.readFileSync(file).toString("base64")]);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(rel, name));
  };
  visit("");
  return out;
}
function makeApi(root) {
  return createProjectLines({
    directory:path.join(root, "state"), computerRounds:0,
    agents:{ available:() => [] },
    serviceOptions:{ autoWatch:false, conversations:{ home:path.join(root, "home"), env:{} }, memory:{ home:path.join(root, "memory-home"), env:{} } },
    authorizeRead:() => null, authorizeWrite:() => null, readJson:async req => req.body || {},
    send:(res, status, body) => { Object.assign(res, { status, body, headersSent:true }); },
  });
}
async function request(api, method, route, body) {
  const res = { headersSent:false, on() {}, destroy() { this.destroyed = true; } };
  const req = { method, body, headers:{}, socket:{ remoteAddress:"127.0.0.1" }, on() {} };
  await api.handle(req, res, new URL(`http://localhost/api/lines${route}`));
  return res;
}
// One code folder can be linked to several projects (PE-1314). Only the same folder twice in one project is refused.

test("Store.create links a code folder another project already has, however it is written", () => {
  for (const kind of ["exact", "trailing slash", "symlink alias", "archived owner"]) {
    const { root, store } = fresh(), code = folder(root, "repo");
    const owner = store.create({ name:"Owner", docsPath:path.join(root, "owner-docs"), codePath:code });
    if (kind === "archived owner") store.update(owner.id, { archived:true });
    let candidate = code;
    if (kind === "trailing slash") candidate += path.sep;
    if (kind === "symlink alias") { candidate = path.join(root, "repo-alias"); fs.symlinkSync(code, candidate, "dir"); }
    const second = store.create({ name:"Second", docsPath:path.join(root, "second-docs"), codePath:candidate });
    assert.equal(second.codePaths.length, 1, kind);
    assert.deepEqual(owner.codePaths, [code], `${kind}: the first project keeps its folder`);
    assert.equal(store.projects.length, 2);
  }
});

test("Store.update changes or adds a folder another project has, and still refuses one twice in the same project", () => {
  const { root, store } = fresh(), firstCode = folder(root, "first-code"), secondCode = folder(root, "second-code"), thirdCode = folder(root, "third-code");
  const owner = store.create({ name:"Owner", docsPath:path.join(root, "owner-docs"), codePath:firstCode });
  const target = store.create({ name:"Target", docsPath:path.join(root, "target-docs"), codePath:secondCode });
  store.update(target.id, { codePath:firstCode });
  assert.deepEqual(target.codePaths, [firstCode], "Change takes another project's folder");
  store.update(target.id, { addCodePath:secondCode });
  store.update(owner.id, { addCodePath:secondCode });
  assert.deepEqual(target.codePaths, [firstCode, secondCode]);
  assert.deepEqual(owner.codePaths, [firstCode, secondCode], "Add folder takes another project's folder");
  store.update(owner.id, { archived:true });
  store.update(target.id, { addCodePath:thirdCode });
  store.update(owner.id, { addCodePath:thirdCode });
  assert.deepEqual(owner.codePaths, [firstCode, secondCode, thirdCode], "an archived project can share too");
  const registry = fs.readFileSync(store.file, "utf8");
  assert.throws(() => store.update(target.id, { addCodePath:`${secondCode}${path.sep}` }), { code:"CODE_FOLDER_IN_USE", status:409, message:"This code folder is already in this project." });
  assert.throws(() => store.update(target.id, { codePath:thirdCode }), { code:"CODE_FOLDER_IN_USE", status:409 });
  assert.equal(fs.readFileSync(store.file, "utf8"), registry, "a refused change leaves the registry untouched");
  assert.throws(() => store.update(target.id, { addCodePath:target.docsPath }), { code:"BAD_FOLDER", status:400 });
  assert.throws(() => store.update(target.id, { codePath:target.docsPath }), { code:"BAD_FOLDER", status:400 });
  store.update(target.id, { removeCodePath:secondCode });
  assert.deepEqual(owner.codePaths, [firstCode, secondCode, thirdCode], "removing it from one project leaves the other alone");
  store.update(target.id, { codePath:"" });
  assert.deepEqual(target.codePaths, [thirdCode]);
});

test("importFolder links its code folder even when another project has it", () => {
  for (const source of ["README.md", "Lines front matter"]) {
    const { root, store } = fresh(), code = folder(root, "repo"), docs = folder(root, "imported-docs");
    store.create({ name:"Owner", docsPath:path.join(root, "owner-docs"), codePath:code });
    if (source === "README.md") write(path.join(docs, "README.md"), `---\nproject: Imported\ncode: ${code}\n---\n`);
    else {
      write(path.join(docs, "README.md"), "---\nproject: Imported\ncode: none\n---\n");
      write(path.join(docs, "lines", "one.md"), `---\nid: IM-1\ncode: ${code}\n---\n\n# One\n`);
    }
    const imported = store.importFolder({ docsPath:docs });
    assert.deepEqual(imported.codePaths, [code], source);
  }
});

test("HTTP create, change, add and import accept a code folder another project has", async t => {
  const { root, store } = fresh(), code = folder(root, "repo"), other = folder(root, "other");
  const owner = store.create({ name:"Owner", docsPath:path.join(root, "owner-docs"), codePath:code });
  const api = makeApi(root);
  t.after(() => api.close());
  const posted = await request(api, "POST", "/projects", { name:"Second", docsPath:path.join(root, "second-docs"), codePath:code });
  assert.equal(posted.status, 200);
  assert.equal(posted.body.project.code, code);
  const target = api.service.store.create({ name:"Target", docsPath:path.join(root, "target-docs"), codePath:other });
  assert.equal((await request(api, "PATCH", `/projects/${target.id}`, { addCodePath:code })).status, 200);
  assert.deepEqual(api.service.store.get(target.id).codePaths, [other, code]);
  const third = api.service.store.create({ name:"Third", docsPath:path.join(root, "third-docs") });
  assert.equal((await request(api, "PATCH", `/projects/${third.id}`, { codePath:code })).status, 200);
  assert.deepEqual(api.service.store.get(third.id).codePaths, [code]);
  const docs = folder(root, "imported-docs");
  write(path.join(docs, "README.md"), `---\nproject: Imported\ncode: ${code}\n---\n`);
  const imported = await request(api, "POST", "/projects/import", { docsPath:docs });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.project.code, code);
  assert.equal(Object.hasOwn(imported.body, "codeConflict"), false);
  assert.deepEqual(api.service.store.get(owner.id).codePaths, [code]);
  for (const p of api.service.store.projects) assert.equal(Object.hasOwn(api.service.stateOf(p).project, "codeConflict"), false, "a shared folder is no warning");
});

test("missing and broken code folders on other projects never get in the way", () => {
  const { root, store } = fresh(), healthy = folder(root, "healthy");
  const missing = store.create({ name:"Missing", docsPath:path.join(root, "missing-docs") });
  missing.codePaths = [path.join(root, "not-here")];
  const broken = store.create({ name:"Broken", docsPath:path.join(root, "broken-docs") });
  const alias = path.join(root, "broken-alias");
  fs.symlinkSync(path.join(root, "missing-target"), alias, "dir");
  broken.codePaths = [alias, path.join(root, "plain-file", "child")];
  write(path.join(root, "plain-file"));
  assert.equal(store.checkCodeFolder(healthy), healthy);
  assert.deepEqual(store.create({ name:"Healthy", docsPath:path.join(root, "healthy-docs"), codePath:healthy }).codePaths, [healthy]);
});

const startSource = fs.readFileSync(path.join(__dirname, "../public/lines/start.js"), "utf8");
const pagesSource = fs.readFileSync(path.join(__dirname, "../public/lines/pages.js"), "utf8");
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
function startHarness({ lang = "en", projects = [], respond, onCreated, navigator = { platform:"MacIntel", userAgent:"Mac" } } = {}) {
  const { document, window } = parseHTML("<html><body><div id=\"host\"></div></body></html>"), calls = [], stored = new Map(), navigated = [];
  Object.defineProperty(window.HTMLElement.prototype, "elements", { configurable:true, get() {
    if (this.tagName !== "FORM") return undefined;
    const fields = [...this.querySelectorAll("input, button, select, textarea")];
    for (const field of fields) if (field.name) fields[field.name] = field;
    return fields;
  } });
  const context = vm.createContext({
    window, document, navigator,
    fetch:async (url, options = {}) => {
      calls.push({ url, options });
      const result = respond?.(url, options) || { status:200, body:{} };
      return { ok:result.status >= 200 && result.status < 300, status:result.status, json:async () => result.body };
    },
    matchMedia:() => ({ matches:true }),
    sessionStorage:{ setItem(k, v) { stored.set(k, v); }, getItem(k) { return stored.has(k) ? stored.get(k) : null; }, removeItem(k) { stored.delete(k); } },
    location:{ assign(url) { navigated.push(url); }, set href(url) { navigated.push(url); } },
    FormData:window.FormData, Event:window.Event, setTimeout, clearTimeout,
  });
  vm.runInContext(startSource, context);
  const host = document.querySelector("#host");
  window.PenEchoProjects.mount(host, { lang, projects, agents:[], showExamples:false, showTitle:false, showBenefits:false, onCreated });
  return { document, window, context, host, calls, stored, navigated, projects:window.PenEchoProjects };
}

test("New project shows no warning for another project's code folder and sends it as it is", async () => {
  const owner = { id:"old", name:"Old project", archived:true, code:"/Users/test/work/Repo", docsPath:"/Users/test/Documents/PenEcho/Old", docsParent:"/Users/test/Documents/PenEcho" };
  const h = startHarness({ projects:[owner], respond:(url, options) => {
    if (url.endsWith("/projects") && options.method === "POST") return { status:200, body:{ project:{ id:"fresh", name:"Fresh" } } };
  } });
  const code = h.document.querySelector('[name="code"]'), docs = h.document.querySelector('[name="docs"]'), hint = h.document.querySelector(".pls-code-privacy");
  const docsDesc = h.document.querySelector(".pls-docs-desc"), codeDesc = h.document.querySelector(".pls-code-desc");
  assert.match(docsDesc.textContent, /Lines.*Markdown \(\.md\) files.*read anywhere.*lifecycles/i);
  assert.match(codeDesc.textContent, /source code or repository folder/i);
  assert.deepEqual(docs.getAttribute("aria-describedby").split(/\s+/), [docsDesc.id, h.document.querySelector(".pls-folder-rule").id]);
  assert.deepEqual(code.getAttribute("aria-describedby").split(/\s+/), [codeDesc.id, hint.id]);
  h.document.querySelector('[name="name"]').value = "Fresh";
  code.value = owner.code;
  code.dispatchEvent(new h.window.Event("input", { bubbles:true }));
  assert.equal(hint.textContent, "Kept separate from your Docs folder—your code stays on the computer running PenEcho.");
  h.document.querySelector(".pls-form").reset = () => {};   // The test page has no form reset.
  h.document.querySelector(".pls-form").dispatchEvent(new h.window.Event("submit", { bubbles:true, cancelable:true }));
  await settle();
  const sent = h.calls.find(c => c.url.endsWith("/projects") && c.options.method === "POST");
  assert.equal(JSON.parse(sent.options.body).codePath, owner.code);
  assert.equal(code.getAttribute("aria-invalid"), null);
  assert.equal(h.document.querySelector(".pls-error").hidden, true);
  assert.equal(h.projects.codeFolderOwner, undefined);
});

test("whereRow shows a shared code folder like any other", () => {
  const start = pagesSource.indexOf("const folderOpens"), end = pagesSource.indexOf("const modelExplainerHTML", start);
  const context = vm.createContext({ S:{ thisComputer:false, openFolderLabel:"" }, esc:value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])), ic:() => "", p:{
    vault:{ path:"/docs/here", code:[{ path:"/code/shared" }] }, codeConflict:{ id:"other", name:"PenEcho", archived:true },
  } });
  vm.runInContext(`${pagesSource.slice(start, end)}\nthis.out = whereRow(p);`, context);
  assert.match(context.out, /\/code\/shared/);
  assert.doesNotMatch(context.out, /Already used/);
});

test("pathForm warns about nothing while typing and keeps the server's 409 in #pathError", async () => {
  const { document, window } = parseHTML("<html><body><div id=\"lightbox\" hidden></div></body></html>");
  window.HTMLElement.prototype.select = function () {};
  const start = startHarness(), projects = [
    { id:"self", name:"Current", code:"/Users/test/work/current", docsParent:"/Users/test/Documents/PenEcho" },
    { id:"old", name:"Old project", code:"/Users/test/work/Repo", docsParent:"/Users/test/Documents/PenEcho" },
  ];
  const context = vm.createContext({
    document, window, S:{ cur:"self", projects }, PenEchoProjects:start.projects,
    $:selector => document.querySelector(selector), esc:value => String(value ?? ""), ic:() => "", closeLightbox() {},
    onSave:async () => { throw Object.assign(new Error("This code folder is already in this project."), { code:"CODE_FOLDER_IN_USE" }); },
  });
  const begin = pagesSource.indexOf("function pathForm("), end = pagesSource.indexOf("async function patchProject", begin);
  vm.runInContext(`${pagesSource.slice(begin, end)}\npathForm({ title:'Code folder', label:'Code', value:'', pick:'Choose', code:true, onSave });`, context);
  const input = document.querySelector("#pathInput");
  input.value = "/Users/test/work/Repo";
  input.dispatchEvent(new window.Event("input", { bubbles:true }));
  assert.equal(document.querySelector("#pathCodeHint"), null);
  document.querySelector("#pathForm").dispatchEvent(new window.Event("submit", { bubbles:true, cancelable:true }));
  await settle();
  const error = document.querySelector("#pathError");
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, "This code folder is already in this project.");
  assert.equal(input.getAttribute("aria-invalid"), "true");
  input.dispatchEvent(new window.Event("input", { bubbles:true }));
  assert.equal(input.getAttribute("aria-invalid"), null);
  assert.equal(error.hidden, true);
});

test("Open existing docs folder hands the project on, or opens it, with no notice to store", async () => {
  let created = null;
  const respond = url => {
    if (url.endsWith("/pick-folder")) return { status:200, body:{ path:"/Users/test/Documents/Imported" } };
    if (url.endsWith("/projects/import")) return { status:200, body:{ project:{ id:"imported", name:"Imported" } } };
  };
  const withHandler = startHarness({ onCreated:(project, extra) => { created = { project, extra }; }, respond });
  withHandler.document.querySelector("[data-import]").dispatchEvent(new withHandler.window.Event("click", { bubbles:true }));
  await settle();
  assert.equal(created.project.id, "imported");
  assert.equal(created.extra, undefined);
  const standalone = startHarness({ respond });
  standalone.document.querySelector("[data-import]").dispatchEvent(new standalone.window.Event("click", { bubbles:true }));
  await settle();
  assert.equal(standalone.navigated.length, 1);
  assert.match(standalone.navigated[0], /#imported/);
  assert.equal(standalone.stored.size, 0);
});

test("dangling symlink or file-replaced docs path on another project never blocks create or import", () => {
  const { root, store } = fresh();
  const wrap = folder(root, "wrap");
  const brokenDocs = path.join(wrap, "broken-docs");
  const fileDocs = path.join(root, "file-docs");
  const goodA = store.create({ name:"BrokenA", docsPath:brokenDocs });
  const goodB = store.create({ name:"FileB", docsPath:fileDocs });
  // Turn A's docsPath into a dangling symlink and B's docsPath into a regular file.
  fs.rmSync(brokenDocs, { recursive:true, force:true });
  fs.symlinkSync(path.join(root, "nowhere"), brokenDocs, "dir");
  fs.rmSync(fileDocs, { recursive:true, force:true });
  fs.writeFileSync(fileDocs, "replaced by file\n");
  // Healthy create and import still succeed.
  const created = store.create({ name:"Healthy", docsPath:path.join(root, "healthy-docs") });
  assert.equal(created.name, "Healthy");
  const toImport = folder(root, "import-docs");
  write(path.join(toImport, "README.md"), "---\nproject: Imported\n---\n");
  const imported = store.importFolder({ docsPath:toImport });
  assert.equal(imported.name, "Imported");
  // Enclosing lexical overlap with the broken project is still refused as PROJECT_OVERLAP.
  assert.throws(() => store.create({ name:"Overlap", docsPath:wrap }), { code:"PROJECT_OVERLAP", status:409 });
  assert.ok(goodA && goodB);
});

test("Choose… asks the server, in the desktop app too, and a form with it has the dialog made ahead", async () => {
  const respond = url => (url.endsWith("/pick-folder") ? { status:200, body:{ path:"/Users/test/FromServer" } } : undefined);
  const asked = h => h.calls.filter(c => c.url.endsWith("/pick-folder"));
  const desktop = startHarness({ respond });
  // The window's own dialog is no faster (macOS takes seconds to make the first one in any process), so it is not used even if offered.
  desktop.window.penechoDesktop = { pickFolder:async () => ({ path:"/Users/test/Picked" }) };
  assert.equal(await desktop.projects.pickFolder("Choose a code folder"), "/Users/test/FromServer");
  assert.equal(asked(desktop).length, 1);

  const warmed = startHarness({ respond });
  warmed.projects.warmFolderPicker();
  warmed.projects.warmFolderPicker();
  await settle();
  assert.equal(asked(warmed).length, 1, "the dialog is made ahead once, not on every move over the form");
  assert.match(JSON.stringify(asked(warmed)[0]), /warm/);
});

test("pathForm holds Save while it saves, ignores a second click, and gives it back after a refusal", async () => {
  const { document, window } = parseHTML("<html><body><div id=\"lightbox\" hidden></div></body></html>");
  window.HTMLElement.prototype.select = function () {};
  let finish, closed = 0, saves = 0;
  const context = vm.createContext({
    document, window, S:{ cur:"self", projects:[] }, PenEchoProjects:startHarness().projects,
    $:selector => document.querySelector(selector), esc:value => String(value ?? ""), ic:() => "", closeLightbox() { closed++; },
    onSave:() => { saves++; return new Promise((resolve, reject) => { finish = { resolve, reject }; }); },
  });
  const begin = pagesSource.indexOf("function pathForm("), end = pagesSource.indexOf("async function patchProject", begin);
  vm.runInContext(`${pagesSource.slice(begin, end)}\npathForm({ title:'Add a code folder', label:'Code', value:'/Users/test/code', pick:'Choose', code:true, onSave });`, context);
  const form = document.querySelector("#pathForm"), save = form.querySelector('[type="submit"]'), submit = () => form.dispatchEvent(new window.Event("submit", { bubbles:true, cancelable:true }));
  submit(); submit();
  assert.equal(saves, 1, "a second click saved again");
  assert.equal(save.disabled, true);
  assert.equal(save.getAttribute("aria-busy"), "true");
  finish.reject(Object.assign(new Error("Nope."), { code:"X" }));
  await settle();
  assert.equal(save.disabled, false);
  assert.equal(save.getAttribute("aria-busy"), null);
  assert.equal(document.querySelector("#pathError").textContent, "Nope.");
  assert.equal(closed, 0);
  submit();
  assert.equal(saves, 2);
  finish.resolve();
  await settle();
  assert.equal(closed, 1);
});
