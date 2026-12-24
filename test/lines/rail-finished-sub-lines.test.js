"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const LINE_STATUS = require("../../packages/shared/line-status.js");

const pages = require("../helpers/source.js").source("apps/web/lines/pages.js");
const source = pages.slice(pages.indexOf("const railLineKey ="), pages.indexOf("// Give only the moved row a position"));

function pick(lines, { live = false, hosted = null, extra = {}, route = "" } = {}) {
  const p = { id:"p1", lines, backlog:[], landed:[], ...extra };
  const ctx = vm.createContext({
    LINE_STATUS, HOSTED:hosted, EMBED:null, RAIL_LINES:5, railChoice:{}, railSubsOpen:{}, railLinePositions:{}, lineReads:{},
    S:{ cur:live ? "p1" : "other", projects:[p], route:{ view:"line", line:route } }, project:() => (live ? p : null), linePins:() => [],
    shownState:LINE_STATUS.shownState, needsLook:() => false, lineUnread:() => false, readCounts:() => true, railLineMode:() => null,
  });
  vm.runInContext(`${source}\nthis.railPick = railPick;`, ctx);
  return ctx.railPick(p);
}
const tree = rows => JSON.parse(JSON.stringify(rows.map(f => (f.children?.length ? { [f.id]:tree(f.children) } : f.id))));
const rows = res => tree([...res.pinned, ...res.rest]);
let n = 0;
const line = (id, front = {}, state = "done") => {
  const live = { id, slug:id, code:`PE-${++n}`, title:id, status:state, createdAt:1000 - n, questions:[], stations:[{ kind:"work", state:"done", reviewed:true, agent:"claude" }], ...front };
  return live;
};
const summary = l => ({ ...l, questions:l.questions.length, shown:LINE_STATUS.shownState(l) });
const family = parentState => [
  line("parent", { orchestratorRef:"PE-X" }, parentState), line("sub-a", { orchestratedBy:"PE-X" }), line("sub-b", { orchestratedBy:"PE-X" }),
  line("nested", { orchestratedBy:"PE-Y" }), line("plain"),
];

for (const live of [true, false]) test(`PE-1894: finished sub-Lines stay under their listed parent (${live ? "open project" : "background project"})`, () => {
  const show = (lines, o) => rows(pick(live ? lines : lines.map(summary), { live, ...o }));
  assert.deepEqual(show(family("working")), [{ parent:["sub-a", "sub-b"] }], "reviewed sub-Lines stay, a finished normal Line does not");
  assert.deepEqual(show(family("done")), [], "a reviewed parent leaves with its finished sub-Lines");

  const gone = family("working");
  Object.assign(gone[1], { archived:true, closed:true, status:"closed" });
  assert.deepEqual(show(gone), [{ parent:["sub-b"] }], "an archived sub-Line leaves");

  const landed = family("working");
  landed[1].status = "landed";
  assert.deepEqual(show(landed), [{ parent:["sub-a", "sub-b"] }]);

  const nested = family("working");
  nested[1].orchestratorRef = "PE-Y";
  assert.deepEqual(show(nested), [{ parent:[{ "sub-a":["nested"] }, "sub-b"] }]);

  // A working sub-Line of a reviewed parent was already listed on its own; its finished siblings do not join it.
  const busy = family("done");
  busy[1].status = "working";
  assert.deepEqual(show(busy), ["sub-a"]);

  const twice = [...family("working"), line("other", { orchestratorRef:"PE-X" }, "working")];
  assert.deepEqual(show(twice), ["parent", "other"], "no finished sub-Line is listed when two Lines claim to be its parent");
  assert.deepEqual(show(family("working"), { hosted:{} }), ["parent"], "a flat hosted sidebar stays as it was");
});

test("PE-1894: sidebar actions reach a listed finished sub-Line, and no finished normal Line", async () => {
  const code = require("../helpers/source.js").source("apps/web/lines/line.js");
  const run = code.slice(code.indexOf("const railArchiveChecks ="), code.indexOf("function setLineUnreadState("));
  const act = async (name, l, hosted = null) => {
    const calls = [], p = { id:"p1", lines:[{ topicHash:"h", ...l }] };
    const ctx = vm.createContext({
      LINE_STATUS, HOSTED:hosted, railChoice:{}, railSubsOpen:{}, railLinePositions:{}, lineReads:{}, ACT:{}, S:{ cur:"p1", route:{} }, document:{ body:{} },
      project:() => p, lineById:(x, id) => x.lines.find(y => y.id === id), shownState:LINE_STATUS.shownState, isSaving:() => false,
      railLineActionAnchor:() => null, toast:m => calls.push(m), renderRail:() => calls.push("hidden"),
      archiveLine:x => calls.push(`archive ${x.id}`), toggleLinePin:(_, x) => calls.push(`pin ${x.id}`),
    });
    vm.runInContext(`${source}\n${run}`, ctx);
    await ctx.ACT[name]({ dataset:{ p:"p1", line:l.id } });
    return calls;
  };
  const sub = line("sub", { orchestratedBy:"PE-X" });
  assert.deepEqual(await act("rail-line-archive", sub), ["archive sub"]);
  assert.deepEqual(await act("rail-line-pin", sub), ["pin sub"]);
  assert.deepEqual(await act("rail-line-archive", line("plain")), ["hidden"]);
  assert.deepEqual(await act("rail-line-archive", line("gone", { orchestratedBy:"PE-X", archived:true })), ["hidden"]);
  assert.deepEqual(await act("rail-line-archive", line("hosted", { orchestratedBy:"PE-X" }), {}), ["hidden"], "a flat hosted sidebar stays as it was");
});
