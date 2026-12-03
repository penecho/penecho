"use strict";
require("./helpers/safety.js");
// Quick Start: the new Line is on the page as soon as it is saved, as the home's box shows it. It used to wait for the list of projects
// and then the project to be read again (a second or more on a big project) with "Sending…" on the button the whole time.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { parseHTML } = require("./helpers/dom.js");

const project = { id:"p1", name:"Alpha", color:"#2563eb", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
function load({ read = true, showFails = false, saveFails = false } = {}) {
  const { document, window } = parseHTML(`<!doctype html><html><body><main id="view"></main></body></html>`);
  const order = [], shown = [], settled = [], switched = [], toasts = [];
  const S = { projects:[project], data:read ? { p1:{ ...project, git:false, lines:[], landed:[], backlog:[], branches:{} } } : {}, cur:null, route:{ view:"home" }, comp:{}, quickStart:true, shelfPage:false };
  const comp = key => (S.comp[key] ||= { text:"", files:[], refers:[], flags:{}, cmd:null });
  const ctx = vm.createContext({
    window, document, S, ACT:{}, HOSTED:false, EMBED:null, QS_PICK:null,
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)], esc:v => String(v ?? ""), comp,
    pathFor:id => `/projects/${id}`, targetBody:() => ({}), uploadFiles:async () => [],
    api:async (route, opts = {}) => {
      order.push(`api ${opts.method || "GET"} ${route}`);
      if (saveFails && route.endsWith("/unsent")) throw new Error("The folder is full");
      if (route.endsWith("/unsent")) return { slug:"a-new-job", step:"ask-1" };
      if (route.endsWith("/yours")) return { slug:"a-note", step:"note-1" };
      return {};
    },
    loadProjects:async () => { order.push("loadProjects"); },
    loadState:async () => { order.push("loadState"); },
    switchProject:async (id, opts) => { order.push("switchProject"); switched.push({ id, opts }); },
    showAtOnce:(p, opts) => { order.push("showAtOnce"); if (showFails) throw new Error("no page"); shown.push({ p, opts }); return { id:"saving-1" }; },
    settleSaving:(e, saved, key) => { order.push("settleSaving"); settled.push({ e, saved, key }); },
    rememberBoxes:() => {}, syncComposer:() => {}, closeMenu:() => {}, toast:msg => { toasts.push(msg); },
    location:{ hash:"#start" }, history:{ replaceState:() => {} }, localStorage:{ getItem:() => null, setItem:() => {} },
    URL, setTimeout:() => 0, clearTimeout, Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.js"), "utf8"), ctx);
  vm.runInContext('QS.projectId = "p1"; QS.explicitNone = false; QS.orchOn = false;', ctx);
  const form = { dataset:{ comp:"quick-start" }, querySelector:() => null };
  return { ctx, S, comp, form, order, shown, settled, switched, toasts, submit:(opts) => ctx.quickStartSubmit(form, opts) };
}

test("a saved Ask is on the page and opened at once; the project and the list are read behind it", async () => {
  const env = load();
  env.comp("quick-start").text = "  Add quick search to the header  ";
  env.comp("quick-start").flags.make = "slides";
  await env.submit();
  assert.deepEqual(env.order, ["api POST /projects/p1/unsent", "showAtOnce", "settleSaving", "switchProject"]);
  const { p, opts } = env.shown[0];
  assert.equal(p, env.S.data.p1);
  assert.deepEqual({ kind:opts.kind, text:opts.text, here:opts.here, open:opts.open, offMain:opts.offMain, make:opts.took.make }, { kind:"ask", text:"Add quick search to the header", here:null, open:false, offMain:false, make:"slides" });
  assert.equal(env.settled[0].saved.slug, "a-new-job");
  assert.equal(env.settled[0].key, "quick-start");
  assert.equal(env.switched[0].id, "p1");
  assert.equal(env.switched[0].opts.route.line, "a-new-job");
  assert.equal(env.switched[0].opts.fresh, false, "the project is not read again before it opens");
  assert.equal(env.S.quickStart, false);
  assert.equal(env.comp("quick-start").text, "");
  assert.equal(env.comp("quick-start").sending, undefined);
});

test("a note is shown as a note", async () => {
  const env = load();
  env.comp("quick-start").text = "Remember the license check";
  await env.submit({ alt:true });
  assert.deepEqual(env.order, ["api POST /projects/p1/yours", "showAtOnce", "settleSaving", "switchProject"]);
  assert.equal(env.shown[0].opts.kind, "note");
  assert.equal(env.switched[0].opts.route.line, "a-note");
});

test("a project this page has not read yet is read first, as before", async () => {
  const env = load({ read:false });
  env.comp("quick-start").text = "First job in a project not opened yet";
  await env.submit();
  assert.deepEqual(env.order, ["loadState", "api POST /projects/p1/unsent", "loadProjects", "switchProject"]);
  assert.equal(env.shown.length, 0);
  assert.equal(env.switched[0].opts.fresh, true);
});

test("if the page cannot show it at once, it is read and opened as before, with no error shown", async () => {
  const env = load({ showFails:true });
  env.comp("quick-start").text = "Job whose page cannot be drawn early";
  await env.submit();
  assert.deepEqual(env.order, ["api POST /projects/p1/unsent", "showAtOnce", "loadProjects", "switchProject"]);
  assert.equal(env.switched[0].opts.fresh, true);
  assert.deepEqual(env.toasts, []);
});

test("a save that fails shows nothing and keeps what was written", async () => {
  const env = load({ saveFails:true });
  env.comp("quick-start").text = "Job that cannot be saved";
  await env.submit();
  assert.deepEqual(env.order, ["api POST /projects/p1/unsent"]);
  assert.deepEqual(env.toasts, ["The folder is full"]);
  assert.equal(env.comp("quick-start").text, "Job that cannot be saved");
  assert.equal(env.comp("quick-start").sending, undefined);
  assert.equal(env.switched.length, 0);
});
