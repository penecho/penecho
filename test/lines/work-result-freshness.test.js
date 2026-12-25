"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadLineUi } = require("../helpers/line-page.js");

const OLD_RESULT = "我先看活动日志的写入处，以及 Steps 面板怎么渲染这些条目。";
const NEW_RESULT = [
  "改好了：Steps 里较长的 `You steered` / `You replied` 现在先显示约 300 字，以 `…` 结尾，后面有 **Show all**。",
  "",
  "**现在的表现**",
  "- `You decided`、`You answered` 这次一起改了。",
  "- 展开后有新步骤进来，不会自动收起。",
  "",
  "主要改动在 `sent-words.js` 和 `names.js`。",
].join("\n");

function makeMd(result, earlier = "") {
  return [
    "---",
    "step: Work 2",
    "---",
    "# Work 2: 排查 steer 显示截断原因",
    "",
    "## Result",
    "",
    "<!-- result: the agent's last message -->",
    result,
    "<!-- /result -->",
    ...(earlier ? ["", "## Earlier results", "", `> ${earlier}`] : []),
    "",
  ].join("\n");
}

function makeLine(workOverrides = {}) {
  return {
    id:"steer-line",
    slug:"steer-line",
    title:"排查 steer 显示截断原因",
    status:"done",
    topicPath:"lines/steer-line.md",
    ask:{ text:"给 Steps 里 You steered 补上折叠展开", when:"2026-12-24 17:50", files:[] },
    pictures:[],
    stations:[
      { id:"ask-1", kind:"ask", index:0, text:"给 Steps 里 You steered 补上折叠展开", when:"2026-12-24 17:50", files:[], pictures:[] },
      {
        id:"work-2",
        kind:"work",
        label:"Work 2",
        index:1,
        agent:"claude",
        state:"off",
        off:"stopped",
        detail:"works/steer-line/work-2.md",
        out:OLD_RESULT,
        endedAt:1000,
        pictures:[],
        outputs:[],
        ...workOverrides,
      },
    ],
  };
}

function mountView(ui, line) {
  ui.S.route = { view:"line", line:line.id };
  ui.document.getElementById("view").innerHTML = ui.context.lineHTML(ui.proj, ui.S.route);
  ui.context.mountLine(ui.proj, ui.S.route);
}

test("resumed Work with new fullOut overrides stale LINE_LIFE.docs cache in Task feed", async () => {
  const line = makeLine();
  const ui = loadLineUi({
    line,
    files:[{ path:"works/steer-line/work-2.md", mtime:1000, size:200 }],
  });
  let docReads = 0;
  ui.context.loadDoc = async () => {
    docReads++;
    return { path:"works/steer-line/work-2.md", md:makeMd(OLD_RESULT), mtime:1000 };
  };

  // Initial load while Work 2 was stopped with its earlier partial result.
  const model1 = ui.context.lineStepsModel(ui.proj, line);
  ui.context.loadTaskDocs(ui.proj, line, model1.tasks);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(docReads, 1);
  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), OLD_RESULT);

  // Work 2 resumes and finishes with the complete result (old text moved to Earlier results).
  Object.assign(line.stations[1], {
    state:"done",
    off:"",
    out:"改好了：Steps 里较长的 `You steered` / `You replied` 现在先显示约 300 字",
    fullOut:NEW_RESULT,
    endedAt:5000,
  });
  ui.proj.files[0] = { path:"works/steer-line/work-2.md", mtime:5000, size:1200 };

  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), NEW_RESULT);
  mountView(ui, line);
  const feedText = ui.document.querySelector("#lpTasks")?.textContent || "";
  assert.ok(feedText.includes("改好了：Steps 里较长的"), "Task feed shows updated lead");
  assert.ok(feedText.includes("展开后有新步骤进来"), "Task feed shows full result body");
  assert.ok(!feedText.includes(OLD_RESULT), "Task feed does not show stale earlier result");
});

test("without fullOut, loadTaskDocs invalidates stale cache and force-fetches updated Work result", async () => {
  const line = makeLine();
  const ui = loadLineUi({
    line,
    files:[{ path:"works/steer-line/work-2.md", mtime:1000, size:200 }],
  });
  let currentMd = makeMd(OLD_RESULT);
  let currentMtime = 1000;
  const calls = [];
  ui.context.loadDoc = async (_p, path, opts) => {
    calls.push({ path, force:Boolean(opts?.force) });
    return { path, md:currentMd, mtime:currentMtime };
  };

  mountView(ui, line);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].force, false);
  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), OLD_RESULT);

  // Work 2 resumes and finishes; no fullOut yet (light state / Cloud path).
  currentMd = makeMd(NEW_RESULT, OLD_RESULT);
  currentMtime = 5000;
  Object.assign(line.stations[1], {
    state:"done",
    off:"",
    out:"改好了：Steps 里较长的 `You steered` / `You replied` 现在先显示约 300 字",
    endedAt:5000,
  });
  ui.proj.files[0] = { path:"works/steer-line/work-2.md", mtime:5000, size:1200 };

  // Before the async doc fetch resolves, stale OLD_RESULT must not be returned.
  assert.notEqual(ui.context.workResultText(ui.proj, line.stations[1]), OLD_RESULT);

  ui.context.paintLineLifecycle(ui.proj, line);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.length, 2, "loadTaskDocs re-fetches updated Work doc");
  assert.equal(calls[1].force, true, "loadTaskDocs forces refresh when station signature changed");
  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), NEW_RESULT);
  const feedText = ui.document.querySelector("#lpTasks")?.textContent || "";
  assert.ok(feedText.includes("展开后有新步骤进来"), "Task feed repaints with complete fetched result");
});

test("opening Run detail panel refreshes stale cached doc and syncs the Task feed", async () => {
  const line = makeLine({
    state:"done",
    off:"",
    out:"改好了：Steps 里较长的 `You steered` / `You replied`",
    endedAt:5000,
  });
  const ui = loadLineUi({
    line,
    files:[{ path:"works/steer-line/work-2.md", mtime:1000, size:200 }],
  });
  const staleDoc = { path:"works/steer-line/work-2.md", md:makeMd(OLD_RESULT), mtime:1000 };
  const freshDoc = { path:"works/steer-line/work-2.md", md:makeMd(NEW_RESULT, OLD_RESULT), mtime:5000 };
  let storedDoc = staleDoc;
  const panelCalls = [];
  ui.context.S.cur = ui.proj.id;
  ui.context.sayHTML = t => ui.context.esc(t);
  ui.context.docById = () => storedDoc;
  ui.context.loadDoc = async (_p, path, opts) => {
    panelCalls.push({ path, force:Boolean(opts?.force) });
    if (opts?.force) storedDoc = freshDoc;
    return storedDoc;
  };

  mountView(ui, line);
  await new Promise(r => setTimeout(r, 10));
  ui.context.pickStep(line, line.stations[1], { scroll:false });
  await new Promise(r => setTimeout(r, 20));
  assert.ok(panelCalls.some(c => c.force), "fillPanel forces refresh when cached doc mtime predates endedAt");
  const panelText = ui.document.querySelector("#lppResult")?.textContent || "";
  const feedText = ui.document.querySelector("#lpTasks")?.textContent || "";
  assert.ok(panelText.includes("展开后有新步骤进来"), "Run panel shows fresh full result");
  assert.ok(feedText.includes("展开后有新步骤进来"), "Task feed syncs to fresh full result");
});

test("workResultText ignores stale docById and honors fresh recovered workResult", () => {
  const line = makeLine({
    state:"done",
    off:"",
    out:"改好了",
    fullOut:NEW_RESULT,
    endedAt:5000,
  });
  const ui = loadLineUi({
    line,
    files:[{ path:"works/steer-line/work-2.md", mtime:5000, size:1200 }],
  });
  let cachedDoc = { path:"works/steer-line/work-2.md", md:makeMd(OLD_RESULT), mtime:1000 };
  ui.context.docById = () => cachedDoc;

  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), NEW_RESULT, "stale docById does not shadow fresh fullOut");

  cachedDoc = { path:"works/steer-line/work-2.md", md:makeMd(NEW_RESULT), workResult:"Recovered Claude answer", mtime:5000 };
  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), "Recovered Claude answer", "fresh recovered workResult is preferred");
});

test("transient loadDoc failure recovers when Work state changes", async () => {
  const line = makeLine();
  const ui = loadLineUi({
    line,
    files:[{ path:"works/steer-line/work-2.md", mtime:1000, size:200 }],
  });
  let shouldFail = true;
  let attempts = 0;
  ui.context.loadDoc = async (_p, path) => {
    attempts++;
    if (shouldFail) throw new Error("network hiccup");
    return { path, md:makeMd(NEW_RESULT), mtime:5000 };
  };

  const model1 = ui.context.lineStepsModel(ui.proj, line);
  ui.context.loadTaskDocs(ui.proj, line, model1.tasks);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(attempts, 1);

  shouldFail = false;
  Object.assign(line.stations[1], { state:"done", off:"", out:"改好了", endedAt:5000 });
  ui.proj.files[0] = { path:"works/steer-line/work-2.md", mtime:5000, size:1200 };
  const model2 = ui.context.lineStepsModel(ui.proj, line);
  ui.context.loadTaskDocs(ui.proj, line, model2.tasks);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(attempts, 2);
  assert.equal(ui.context.workResultText(ui.proj, line.stations[1]), NEW_RESULT);
});
