"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const F = require("../../modules/projects/format.js");

const nodeFetch = globalThis.fetch;

function makeServerHarness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-unqueue-draft-"));
  const startedSteps = [];
  const agents = {
    available:() => [
      { id:"antigravity", name:"Antigravity", available:true, runs:true },
      { id:"codex", name:"Codex", available:true, runs:true },
    ],
    describe:() => [
      { id:"antigravity", name:"Antigravity", available:true, runs:true },
      { id:"codex", name:"Codex", available:true, runs:true },
    ],
    nameOf:id => ({ antigravity:"Antigravity", codex:"Codex" }[id] || id),
    desktop:() => null,
    terminal:() => "",
  };
  const pl = createProjectLines({
    directory:path.join(root, "state"),
    agents,
    serviceOptions:{ autoWatch:false, memory:{ home:path.join(root, "home"), env:{} } },
    isThisComputer:() => true,
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson:async req => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const s = Buffer.concat(chunks).toString("utf8");
      return s ? JSON.parse(s) : {};
    },
    send:(res, code, body) => {
      res.writeHead(code, { "content-type":"application/json" });
      res.end(JSON.stringify(body));
    },
  });
  const svc = pl.service;
  svc.startWork = async (_proj, _slug, step) => {
    startedSteps.push(step?.id || step);
    return { ok:true };
  };
  const prAgy = svc.presets.add({
    name:"Antigravity · neon",
    agent:"antigravity",
    model:"gemini-4-neon",
    effort:"xhigh",
    allowDelegation:true,
    showInPicker:true,
  });
  const prCodex = svc.presets.add({
    name:"Codex · xhigh",
    agent:"codex",
    model:"gpt-6.2-sol",
    effort:"xhigh",
    allowDelegation:true,
    showInPicker:true,
  });
  const project = svc.store.create({ name:"Demo", docsPath:path.join(root, "docs") });
  return {
    root,
    pl,
    svc,
    project,
    prAgy,
    prCodex,
    startedSteps,
    cleanup:() => {
      try { pl.close(); } catch {}
      fs.rmSync(root, { recursive:true, force:true });
    },
  };
}

test("unqueueWork restores queued Ask to clean Not sent draft, preserves user helpers, clears queued settings, and respects lane/choosing runs", async () => {
  const h = makeServerHarness();
  try {
    const { svc, project, prAgy, prCodex } = h;
    const slug = "autopilot-queue";
    svc.writeDoc(project, slug, [
      "---",
      "id: PE-100",
      "status: working",
      "orchestrator: yes",
      "orchestrator request: req100",
      "workflows: on",
      `auto agent: ${prAgy.id}`,
      "who: \"@antigravity\"",
      "---",
      "",
      "# Autopilot queue test",
      "",
      "## Ask · 2026-12-12 16:41",
      "",
      "First ask",
      "",
      "<!-- penecho-autopilot -->",
      "",
      "<!-- penecho-task: new -->",
      "",
      "## [ ] Work 1 · @antigravity",
    ].join("\n"));
    const key = svc.key(project, slug);
    svc.runs.set(key, { stepId:"work-1", agent:"antigravity", setup:"gemini-4-neon|xhigh", started:Date.now() });

    const saved = await svc.saveUnsent(project, {
      topic:slug,
      text:"I mean should be the first agent's result",
      workflow:"study",
    });
    const justSentMd = svc.readDoc(project, slug);
    assert.match(justSentMd, /## Ask · .* · Not sent/);
    assert.match(justSentMd, /<!-- penecho-workflow-pick: study -->/);
    assert.doesNotMatch(justSentMd.split("## [ ] Work 1")[1], /<!-- penecho-autopilot -->/);

    const queued = await svc.runUnsent(project, slug, {
      step:saved.step,
      agent:"codex",
      preset:prCodex.id,
      expectedMode:"next",
    });
    assert.equal(queued.mode, "queued");
    assert.equal(F.parseLine(svc.readDoc(project, slug)).asks.at(-1).manualStep1, true);
    assert.equal(svc.presetPicks.get(key), prCodex.id);
    assert.ok(svc.workSettings.get(svc.workSettingsKey(project, slug, "work-2")));

    // If Work 2 is actively starting/choosing in startingWorks or running in lanes, unqueueWork must refuse with NOT_QUEUED.
    svc.startingWorks.set(`${key}:work-2`, { stepId:"work-2", agent:"codex", autopilotChoosing:true, started:Date.now() });
    await assert.rejects(
      () => svc.unqueueWork(project, slug, { step:"work-2" }),
      err => err.code === "NOT_QUEUED"
    );
    svc.startingWorks.delete(`${key}:work-2`);

    const unqueued = await svc.unqueueWork(project, slug, { step:"work-2" });
    assert.deepEqual(unqueued, { ok:true, steps:["ask-2"] });

    const afterMd = svc.readDoc(project, slug);
    const parsed = F.parseLine(afterMd);
    assert.equal(parsed.front.who, "@antigravity", "restores Line owner to active runner");
    assert.equal(svc.presetPicks.has(key), false, "clears queued preset override that mismatched active runner");
    assert.equal(svc.workSettings.get(svc.workSettingsKey(project, slug, "work-2")), undefined, "clears pinned settings for removed Work id");
    assert.equal(parsed.steps.some(s => s.id === "work-2"), false, "queued Work 2 is removed");

    const draftAsk = parsed.steps.find(s => s.id === "ask-2");
    assert.ok(draftAsk && F.isUnsent(draftAsk), "Ask 2 is marked Not sent");
    assert.equal(draftAsk.manualStep1, false, "returning to draft clears the previous manual pin");
    assert.equal(draftAsk.autoPick, false, "strips runtime penecho-autopilot tag");
    assert.equal(draftAsk.workflowPick, "study", "preserves user-selected workflow pick on draft");

    // If Work 1 had already finished before unqueueWork ran, Line status stays settled (done), not forced to waiting.
    svc.runs.delete(key);
    svc.writeDoc(project, slug, [
      "---",
      "id: PE-100",
      "status: done",
      "who: \"@antigravity\"",
      "---",
      "",
      "# Finished task",
      "",
      "## Ask · 2026-12-12 16:41",
      "",
      "First ask",
      "",
      "## [x] Work 1 · @antigravity · 2 min",
      "",
      "Done.",
      "",
      "## Ask · 2026-12-12 16:45",
      "",
      "Follow-up ask",
      "",
      "## [ ] Work 2 · @antigravity",
    ].join("\n"));
    await svc.unqueueWork(project, slug, { step:"work-2" });
    const settledDoc = F.parseLine(svc.readDoc(project, slug));
    assert.equal(settledDoc.status, "done", "finished Line keeps done status with trailing draft, matching saveUnsent");
    assert.ok(F.isUnsent(settledDoc.steps.at(-1)));
  } finally {
    h.cleanup();
  }
});

test("clicking Remove from queue in Lines UI optimistically and permanently restores exact just-sent draft card, including during in-flight queueing", async () => {
  const h = makeServerHarness();
  let server = null;
  try {
    const { pl, svc, project, prCodex } = h;
    const slug = "ui-unqueue-line";
    svc.writeDoc(project, slug, [
      "---",
      "id: PE-200",
      "status: working",
      "workflows: on",
      "who: \"@antigravity\"",
      "---",
      "",
      "# UI unqueue task",
      "",
      "## Ask · 2026-12-12 16:41",
      "",
      "First ask",
      "",
      "## [ ] Work 1 · @antigravity",
    ].join("\n"));
    svc.runs.set(svc.key(project, slug), {
      stepId:"work-1",
      agent:"antigravity",
      setup:"gemini-4-neon|xhigh",
      started:Date.now(),
    });

    let delayRunUnsentMs = 0;
    server = http.createServer(async (req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (delayRunUnsentMs > 0 && u.pathname.endsWith("/run-unsent")) {
        await new Promise(r => setTimeout(r, delayRunUnsentMs));
      }
      if (u.pathname.startsWith("/api/lines/")) {
        const parts = u.pathname.slice("/api/lines/".length).split("/").filter(Boolean).map(decodeURIComponent);
        await pl.handle(req, res, u, parts);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;

    const html = fs.readFileSync(path.join(__dirname, "../../public/projects.html"), "utf8");
    const { window, document } = parseHTML(html);
    const rect = { left:10, top:10, right:100, bottom:30, width:90, height:20, x:10, y:10 };
    const scrollCalls = [];
    window.Element.prototype.scrollTo = opts => { scrollCalls.push({ kind:"scrollTo", opts }); };
    window.Element.prototype.scrollIntoView = opts => { scrollCalls.push({ kind:"scrollIntoView", opts }); };
    window.Element.prototype.getClientRects = () => [rect];
    window.Element.prototype.getBoundingClientRect = () => rect;
    window.HTMLElement.prototype.focus ||= () => {};
    const storage = new Map(), sstorage = new Map();
    const loc = {
      origin,
      href:`${origin}/projects.html#${project.id}/line/${slug}`,
      hash:`#${project.id}/line/${slug}`,
      protocol:"http:",
      host:`127.0.0.1:${server.address().port}`,
      hostname:"127.0.0.1",
      port:String(server.address().port),
      pathname:"/projects.html",
      assign(v) { this.href = v; },
      replace(v) { this.href = v; },
      reload() {},
    };
    const realFetch = async (url, init = {}) => {
      const full = String(url).startsWith("http") ? url : origin + (String(url).startsWith("/") ? url : "/" + url);
      return nodeFetch(full, init);
    };
    const ctx = vm.createContext({
      window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, WeakSet,
      Promise, RegExp, Error, URL, URLSearchParams, AbortController, Uint8Array, TextEncoder, TextDecoder,
      encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isFinite, isNaN,
      setTimeout, clearTimeout, queueMicrotask,
      setInterval:() => 1, clearInterval:() => {},
      requestAnimationFrame:fn => { setTimeout(fn, 0); return 1; }, cancelAnimationFrame:() => {},
      getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"8px", paddingBottom:"8px", paddingRight:"8px", getPropertyValue:() => "" }),
      matchMedia:() => ({ matches:false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver:class { observe() {} disconnect() {} unobserve() {} },
      MutationObserver:class { observe() {} disconnect() {} },
      IntersectionObserver:class { observe() {} disconnect() {} unobserve() {} },
      CustomEvent:window.CustomEvent || window.Event, Event:window.Event,
      navigator:{ platform:"MacIntel", userAgent:"Mac", clipboard:{ writeText:async () => {} } },
      location:loc,
      history:{ state:null, pushState() {}, replaceState() {} },
      localStorage:{ getItem:k => storage.get(k) ?? null, setItem:(k, v) => storage.set(k, String(v)), removeItem:k => storage.delete(k) },
      sessionStorage:{ getItem:k => sstorage.get(k) ?? null, setItem:(k, v) => sstorage.set(k, String(v)), removeItem:k => sstorage.delete(k) },
      innerWidth:1440, innerHeight:900, devicePixelRatio:2,
      performance:{ now:() => Date.now(), getEntriesByType:() => [] },
      CSS:{ escape:s => String(s) },
      fetch:realFetch,
      statsHTML:() => "",
      addEventListener:(...a) => window.addEventListener(...a),
      removeEventListener:(...a) => window.removeEventListener(...a),
    });
    ctx.globalThis = ctx;
    Object.assign(window, {
      location:loc,
      localStorage:ctx.localStorage,
      sessionStorage:ctx.sessionStorage,
      fetch:realFetch,
      getComputedStyle:ctx.getComputedStyle,
      matchMedia:ctx.matchMedia,
      innerWidth:1440,
      innerHeight:900,
    });
    vm.runInContext(require("../../tooling/build/web.cjs").readable("lines-first.js"), ctx);
    vm.runInContext(require("../../tooling/build/web.cjs").readable("lines.js"), ctx);

    await new Promise(r => setTimeout(r, 450));

    // 1. Send new Ask in composer ("just sent" -> listed as draft)
    const form = document.querySelector(".lp-dock form.composer");
    const ta = form.querySelector("textarea.cmp-input");
    ta.value = "I mean should be the first agent's result";
    ta.dispatchEvent(new window.Event("input", { bubbles:true }));
    form.dispatchEvent(new window.Event("submit", { bubbles:true, cancelable:true }));
    const until = async (done, what) => {
      for (const end = Date.now() + 10000; !done();) { assert.ok(Date.now() < end, `in time: ${what}`); await new Promise(r => setTimeout(r, 20)); }
    };
    // The card is there at once under an id of the page's own, and takes the saved Ask's id when the server answered.
    await until(() => vm.runInContext(`stationById(lineById(project(), "${slug}"), "ask-2")?.unsent`, ctx), "the new Ask is saved");
    await new Promise(r => setTimeout(r, 350));

    const lastRow = () => [...document.querySelectorAll("#lpTasks .lt-row")].at(-1);
    assert.match(lastRow().className, /\bs-unsent\b/);
    const justSentText = lastRow().textContent.replace(/\s+/g, " ").trim();
    assert.match(justSentText, /Not sent/);

    // 2. Queue with Codex preset ("Runs next"), then click Remove from queue
    await vm.runInContext(
      `runUnsent(project(), lineById(project(), "${slug}"), "ask-2", "codex", "${prCodex.id}", { expectedMode:"next" })`,
      ctx
    );
    await until(() => /\bs-queued\b/.test(lastRow().className) && document.querySelector('#lpTasks [data-act="unqueue-work"]')?.dataset.step === "work-2", "the Ask is queued");
    assert.match(lastRow().className, /\bs-queued\b/);
    assert.match(lastRow().textContent, /Starts when the active Run has saved its result/);

    scrollCalls.length = 0;
    const unqBtn = document.querySelector('#lpTasks [data-act="unqueue-work"]');
    assert.ok(unqBtn);
    unqBtn.dispatchEvent(new window.Event("click", { bubbles:true, cancelable:true }));

    // Optimistic 0ms update: immediately back to draft card!
    assert.match(lastRow().className, /\bs-unsent\b/, "optimistically renders as s-unsent draft immediately on click");
    await new Promise(r => setTimeout(r, 350));

    assert.equal(
      lastRow().textContent.replace(/\s+/g, " ").trim(),
      justSentText,
      "settled draft card after Remove from queue matches just-sent draft card word for word"
    );
    assert.equal(
      scrollCalls.some(c => c.kind === "scrollIntoView" && c.opts?.block === "center"),
      false,
      "does not yank scroll upward with block:'center' when draft is already visible"
    );
    const railCls = document.querySelector(`.rail-line[data-line="${slug}"]`)?.className || "";
    assert.doesNotMatch(railCls, /\bunread\b/, "does not mark currently open Line unread");

    // 3. Fast click on Remove from queue while POST /run-unsent is still in flight (starting-ask-2)!
    delayRunUnsentMs = 120;
    vm.runInContext(
      `runUnsent(project(), lineById(project(), "${slug}"), "ask-2", "codex", "${prCodex.id}", { expectedMode:"next" })`,
      ctx
    );
    const fastBtn = document.querySelector('#lpTasks [data-act="unqueue-work"]');
    assert.equal(fastBtn?.dataset?.step, "starting-ask-2");
    fastBtn.dispatchEvent(new window.Event("click", { bubbles:true, cancelable:true }));
    assert.match(lastRow().className, /\bs-unsent\b/, "immediately reverts optimistic queue back to draft");

    await new Promise(r => setTimeout(r, 500));
    delayRunUnsentMs = 0;

    assert.match(lastRow().className, /\bs-unsent\b/);
    assert.equal(lastRow().textContent.replace(/\s+/g, " ").trim(), justSentText);
    assert.equal(document.querySelector("#toast")?.hidden, true);
    const diskDoc = F.parseLine(svc.readDoc(project, slug));
    assert.equal(diskDoc.steps.some(s => s.id === "work-2"), false, "in-flight queued Work 2 was unqueued on disk");
    assert.ok(F.isUnsent(diskDoc.steps.at(-1)), "Ask 2 is Not sent on disk");
  } finally {
    if (server) server.close();
    h.cleanup();
  }
});
