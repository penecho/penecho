require("../helpers/safety.js");
"use strict";

// PE-2691: on penecho.ai the welcome page (projects.html with no project open) offered its example cards and name form without
// the Cloud actions the New project page gets, so tapping an example asked /api/lines/examples, which Cloud answers 404 not_found.
// These tests run the real mountWelcome() and hostedNewProject() together and check what the welcome page is mounted with.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
const readPublic = rel => require("../helpers/source.js").page(rel);

function extractBalanced(source, anchor) {
  const start = source.indexOf(anchor);
  assert.ok(start >= 0, `Could not find ${anchor}`);
  const braceStart = source.indexOf("{", start + anchor.length);
  assert.ok(braceStart >= 0, `Could not find opening brace after ${anchor}`);
  let depth = 0;
  let inSingle = false, inDouble = false, inTpl = false, escaped = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (escaped) { escaped = false; continue; }
    if (!inSingle && !inDouble && !inTpl) {
      if (ch === "/" && next === "/") { const nl = source.indexOf("\n", i + 2); i = nl < 0 ? source.length : nl; continue; }
      if (ch === "/" && next === "*") { const end = source.indexOf("*/", i + 2); i = end < 0 ? source.length : end + 1; continue; }
    }
    if (ch === "\\" && (inSingle || inDouble || inTpl)) { escaped = true; continue; }
    if (!inDouble && !inTpl && ch === "'") { inSingle = !inSingle; continue; }
    if (!inSingle && !inTpl && ch === '"') { inDouble = !inDouble; continue; }
    if (!inSingle && !inDouble && ch === "`") { inTpl = !inTpl; continue; }
    if (inSingle || inDouble || inTpl) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced block for ${anchor}`);
}

function loadWelcome({ hosted = true, read = false } = {}) {
  const pagesSrc = readPublic("pages.js");
  const hostedSrc = readPublic("hosted.js");
  const mountWelcomeFn = extractBalanced(pagesSrc, "function mountWelcome()");
  const hostedNewProjectFn = extractBalanced(hostedSrc, "function hostedNewProject()");

  const mounts = [], calls = [], opened = [], reloaded = [], examplesOpened = [];
  const ctx = {
    HOSTED: hosted ? { read, shared:false, listAt:99 } : null,
    S: { projects:[{ id:"p1", name:"Notes" }], cur:null, newPage:false },
    $: sel => ({ id:sel }),
    linesLang: () => "en",
    hostedCall: async (url, init = {}) => {
      calls.push({ url, method:init.method || "GET", body:init.body ? JSON.parse(init.body) : null });
      return { ok:true, status:200, json:async () => ({ project:{ key:"calc-1" } }) };
    },
    hostedSaid: async response => response,
    hostedGo: path => opened.push(path),
    loadProjects: async () => { reloaded.push(1); },
    switchProject: async id => { examplesOpened.push(id); },
    openMade: () => {},
    PenEchoProjects: { mount: (host, options) => mounts.push({ host, options }) },
  };
  vm.createContext(ctx);
  vm.runInContext(`${hostedNewProjectFn}\n${mountWelcomeFn}`, ctx);
  ctx.mountWelcome();
  return { ctx, mounts, calls, opened, reloaded, examplesOpened };
}

test("hosted welcome page offers Cloud examples and a Cloud project, as the New project page does (PE-2691)", async () => {
  const { mounts, calls, opened, reloaded } = loadWelcome({ hosted:true });
  assert.equal(mounts.length, 1);
  const { host, options } = mounts[0];
  assert.equal(host.id, "#welcomePanel");
  assert.equal(typeof options.create, "function", "welcome name form must make its project in Cloud");
  assert.equal(typeof options.makeExample, "function", "welcome example cards must make their example in Cloud");
  // The page's own behaviour is kept.
  assert.equal(options.showModel, true);
  assert.equal(typeof options.onExample, "function");
  assert.equal(typeof options.onCreated, "function");
  assert.deepEqual(options.projects, [{ id:"p1", name:"Notes" }]);

  await options.makeExample("class");
  assert.deepEqual(calls, [{ url:"/api/v1/line-projects", method:"POST", body:{ example:"class" } }]);
  assert.deepEqual(opened, ["/lines/calc-1"], "the new project opens in the dashboard");
  assert.equal(reloaded.length, 1, "the project list is read again before opening it");

  await options.create("Calculus notes");
  assert.deepEqual(calls[1], { url:"/api/v1/line-projects", method:"POST", body:{ name:"Calculus notes" } });

  // Nothing on this page asks the local Lines routes: /api/lines/examples is what answered not_found on penecho.ai.
  assert.equal(calls.some(c => !c.url.startsWith("/api/v1/line-projects")), false);
});

test("a hosted welcome page never falls back to the local example route", async () => {
  const { mounts, calls, opened } = loadWelcome({ hosted:true });
  const { options } = mounts[0];
  for (const kind of ["app", "class", "deck"]) await options.makeExample(kind);
  assert.deepEqual(calls.map(c => c.body), [{ example:"app" }, { example:"class" }, { example:"deck" }]);
  assert.equal(calls.some(c => /\/api\/lines\/examples|\/examples$/.test(c.url)), false);
  assert.equal(opened.length, 3);
});

test("local welcome page is left as it was: no Cloud actions", () => {
  const { mounts } = loadWelcome({ hosted:false });
  assert.equal(mounts.length, 1);
  const { options } = mounts[0];
  assert.equal("create" in options, false);
  assert.equal("makeExample" in options, false);
  assert.equal("showExamples" in options, false, "local examples keep their default offer");
  assert.equal(options.showModel, true);
  assert.equal(typeof options.onExample, "function");
  assert.equal(typeof options.onCreated, "function");
});
