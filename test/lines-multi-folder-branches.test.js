"use strict";
require("./helpers/safety.js");
// Two code folders can have a branch of the same name. On the line page, in the merge plan and in Archive on a branch, each is its own.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(p) {
  const posts = [], ctx = { ACT:{}, S:{ plan:[], mapFilter:{} }, console };
  Object.assign(ctx, {
    project:() => p, esc:x => String(x), ic:name => `<i>${name}</i>`, pathFor:id => `/p/${id}`, STATE_TEXT:{}, lineState:() => "ready", toReview:() => false, lineHint:() => "",
    api:async (url, opts) => { posts.push([opts.method, url]); }, loadState:async () => {}, toast:() => {}, refreshAfterChange:() => {}, Pano:{ update:() => {} }, $:() => null,
    archiveWarning:async () => ({ choice:"archive" }), openMergeFor:() => {}, renderTray:() => {},
  });
  vm.createContext(ctx);
  const state = fs.readFileSync(path.join(__dirname, "../public/lines/state.js"), "utf8");
  vm.runInContext(state.slice(state.indexOf("const allLines ="), state.indexOf("\n}", state.indexOf("function archiveScope")) + 2), ctx);
  vm.runInContext(state.slice(state.indexOf("// With more than one code folder"), state.indexOf("const needsLook")), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/panorama.js"), "utf8"), ctx);
  // Top-level const bindings are not properties of the context; hand over the ones the tests call.
  vm.runInContext("Object.assign(globalThis, { lineMates, mergeTarget, mergeOutcome, mergeOutcomeHTML, toTrunk, arrowGoal })", ctx);
  return { ctx, posts };
}
const line = (id, branch, codeFolder, extra = {}) => ({ id, slug:id, title:id, branch, codeFolder, status:"ready", started:"2026-11-01 09:00", stations:[], ...extra });
const project = () => ({
  id:"p", trunk:"main", landed:[], backlog:[],
  folders:[{ path:"/app", name:"app", trunk:"main", git:true, branches:{ feature:{ parent:"" } } }, { path:"/api", name:"api", trunk:"develop", git:true, branches:{ feature:{ parent:"" }, sub:{ parent:"feature" } } }],
  lines:[line("app-f", "feature", "/app"), line("api-f", "feature", "/api"), line("api-s", "sub", "/api"), line("api-d", "", "/api", { base:"develop" })],
  branches:{ feature:{ parent:"" } },
});

test("the lines on a branch and its merge target are the line's own folder's", () => {
  const { ctx } = load(project()), p = ctx.project(), [app, api, sub] = p.lines;
  assert.equal(ctx.lineMates(p, app), 1);
  assert.equal(ctx.lineMates(p, api), 1);
  assert.equal(ctx.mergeTarget(p, app).name, "main");
  assert.equal(ctx.mergeTarget(p, api).name, "develop");
  // A branch off a branch merges into the line on the parent branch in its own folder.
  assert.equal(ctx.mergeTarget(p, sub).to, "api-f");
  assert.deepEqual(Array.from(ctx.mergeOutcome(p, api).goes, l => l.id), ["api-f"]);
  assert.match(ctx.mergeOutcomeHTML(p, api), /is in <code>develop<\/code>/);
});

test("a planned merge goes to the trunk of its own folder", () => {
  const { ctx } = load(project()), p = ctx.project();
  ctx.ACT["merge-line"]({ dataset:{ line:"api-f" } });
  ctx.ACT["merge-line"]({ dataset:{ line:"app-f" } });
  assert.deepEqual(Array.from(ctx.S.plan, x => [x.from, x.to]), [["api-f", "develop"], ["app-f", "main"]]);
  assert.ok(ctx.toTrunk(p, ctx.S.plan[0]));
  assert.equal(ctx.arrowGoal(p, ctx.S.plan[0]), "develop");
  assert.equal(ctx.arrowGoal(p, ctx.S.plan[1]), "main");
});

test("Archive on a branch takes only the lines of that branch in its folder", async () => {
  const { ctx, posts } = load(project());
  await ctx.ACT["archive-branch"]({ dataset:{ branch:"feature", folder:"/api" } });
  assert.deepEqual(posts.map(x => x[1]).sort(), ["/p/p/topics/api-f/close", "/p/p/topics/api-s/close"]);
});

test("a line that wrote in another folder's code stands in that folder's tree too, on its trunk", () => {
  const p = project();
  p.lines.push(line("app-guest", "feature", "/app", { touched:["/api"], lastActivityAt:Date.parse("2026-11-01T09:00:00") }), line("off-guest", "", "", { offMain:true, touched:["/app"] }));
  const { ctx } = load(p);
  Object.assign(ctx, { plainOut:x => String(x || ""), stopWords:() => "", isEnd:() => false, isYours:() => false, isWork:() => false, plural:(n, a, b) => `${n} ${n === 1 ? a : b}`, shortWhen:() => "", agentInfo:() => ({}), LANE_MIN:60000, boxTarget:() => null, homeBox:() => null });
  vm.runInContext("Object.assign(globalThis, { visits, inFolderTree, homeProject, folderProject, homeDayParts })", ctx);
  const guest = p.lines.find(l => l.id === "app-guest"), off = p.lines.find(l => l.id === "off-guest");
  assert.deepEqual(["/app", "/api"].map(f => [ctx.inFolderTree(p, guest, f), ctx.visits(p, guest, f)]), [[true, false], [true, true]]);
  assert.deepEqual(["/app", "/api"].map(f => ctx.inFolderTree(p, off, f)), [true, false]);
  // Its own folder's branches, merges and Archive never see it in the other folder.
  assert.deepEqual(ctx.folderProject(p, "/api").lines.map(l => l.id), ["api-f", "api-s", "api-d"]);
  assert.equal(ctx.homeProject(p, guest).folder, "/app");
  assert.equal(ctx.homeProject(p, off), p);
  // In the other folder's tree it is a lane on the trunk, not under a branch of the same name there.
  const api = ctx.folderProject(p, "/api"), away = l => ctx.visits(p, l, "/api");
  const got = ctx.homeDayParts(api, [guest, p.lines[1]], { now:Date.now(), W:600, split:false, shownDone:true, opened:null, all:Infinity, collapsedIds:new Set(), rootOf:l => l, away });
  const lanes = got.parts.filter(x => x.l).map(x => [x.l.id, x.branch || "", x.visit || ""]);
  assert.deepEqual(JSON.parse(JSON.stringify(lanes.sort())), [["api-f", "feature", ""], ["app-guest", "", "/api"]]);
  assert.deepEqual(JSON.parse(JSON.stringify(got.parts.filter(x => x.bhead).map(x => x.bhead))), ["feature"]);
});
