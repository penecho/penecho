"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const I18N_PATH = path.join(__dirname, "../../apps/web/lines/i18n.js");

function loadI18n(lang = "zh") {
  const { window, document } = parseHTML("<!doctype html><html><body><div id=\"host\"></div></body></html>");
  const store = new Map([["penecho-language", lang]]);
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const src = fs.readFileSync(I18N_PATH, "utf8");
  vm.runInContext(src, ctx, { filename: "i18n.js" });
  return { ctx, window, document, store, src };
}

test("i18n.js preserves window.PenEchoLinesI18n API and penecho-language key", () => {
  const { ctx, window, store } = loadI18n("en");
  assert.ok(window.PenEchoLinesI18n, "window.PenEchoLinesI18n is exported");
  assert.equal(ctx.linesLang(), "en");
  assert.equal(ctx.linesT("Quick Tasks"), "Quick Tasks", "EN mode leaves strings untouched");
  assert.equal(ctx.linesTranslateTitle("Projects · PenEcho"), "Projects · PenEcho");
  window.PenEchoLinesI18n.setLanguage("zh");
  assert.equal(store.get("penecho-language"), "zh");
  assert.equal(ctx.linesLang(), "zh");
});

test("audit: zero Chinese output values in PHRASES, PATTERNS, MIXED_HTML, or titles contain legacy Line/Work/PenEcho Lines terms", () => {
  const src = fs.readFileSync(I18N_PATH, "utf8");

  // Extract PHRASES object block
  const phrasesMatch = src.match(/const PHRASES = Object\.freeze\(\{([\s\S]*?)\n  \}\);/);
  assert.ok(phrasesMatch, "PHRASES block found");
  const phrasesBody = phrasesMatch[1];

  const badLegacyRe = /PenEcho Lines|Project Lines|Quick Lines|条 Line|子 Line|新建 Line|个 Work|\b(?:Line|Lines|Sub-Lines?|Work|Works)\b/;
  const phraseOffenders = [];
  for (const line of phrasesBody.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    const m = trimmed.match(/^(["'])((?:\\.|(?!\1).)*)\1\s*:\s*(["'])((?:\\.|(?!\3).)*)\3/);
    if (!m) continue;
    const key = m[2];
    const val = m[4];
    if (badLegacyRe.test(val)) {
      phraseOffenders.push(`${JSON.stringify(key)} => ${JSON.stringify(val)}`);
    }
  }
  assert.deepEqual(phraseOffenders, [], `Found legacy Line/Work/PenEcho Lines nouns in PHRASES ZH values:\n${phraseOffenders.join("\n")}`);

  // Extract PATTERNS array block
  const patternsMatch = src.match(/const PATTERNS = \[([\s\S]*?)\n  \];/);
  assert.ok(patternsMatch, "PATTERNS block found");
  const patternOffenders = [];
  for (const line of patternsMatch[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    // Inspect replacement side after the regex literal ", "
    const sep = trimmed.indexOf("/, ");
    const sepI = trimmed.indexOf("/i, ");
    const idx = sep >= 0 ? sep + 3 : sepI >= 0 ? sepI + 4 : -1;
    const rhs = idx >= 0 ? trimmed.slice(idx) : trimmed;
    // Ignore helper key lookups like `st === 'Stopped'` or `k === 'Skill'` or English identifiers inside comments
    const stripped = rhs
      .replace(/\b(?:WorkBuddy|Worktree|Markdown|Offline)\b/gi, "")
      .replace(/['"](?:Stopped|Finished|Skill|Code|Chat|Design|Research|Docs|Previous|Next|Show|Hide|Today|Tomorrow|Yesterday|This project|Example project|Class notes|Excel to PPT)['"]/g, "");
    if (/PenEcho Lines|Project Lines|Quick Lines|条 Line|子 Line|新建 Line|个 Work|\b(?:Line|Lines|Sub-Lines?|Work|Works)\b/.test(stripped)) {
      patternOffenders.push(trimmed);
    }
  }
  assert.deepEqual(patternOffenders, [], `Found legacy Line/Work/PenEcho Lines nouns in PATTERNS ZH values:\n${patternOffenders.join("\n")}`);

  // Extract MIXED_HTML block
  const mixedMatch = src.match(/const MIXED_HTML = \[([\s\S]*?)\n  \];/);
  assert.ok(mixedMatch, "MIXED_HTML block found");
  const mixedOffenders = [];
  for (const line of mixedMatch[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/^")) continue;
    if (/PenEcho Lines|Project Lines|Quick Lines|条 Line|子 Line|新建 Line|个 Work|\b(?:Line|Lines|Sub-Lines?|Work|Works)\b/.test(trimmed)) {
      mixedOffenders.push(trimmed);
    }
  }
  assert.deepEqual(mixedOffenders, [], `Found legacy Line/Work/PenEcho Lines nouns in MIXED_HTML ZH values:\n${mixedOffenders.join("\n")}`);

  // Extract translateTitle block
  const titleMatch = src.match(/function translateTitle\(title\) \{([\s\S]*?)\n  \}/);
  assert.ok(titleMatch, "translateTitle found");
  assert.doesNotMatch(titleMatch[1], /PenEcho Lines/, "translateTitle should not output or expect 'PenEcho Lines'");
});

test("translateTitle translates PenEcho titles in ZH mode", () => {
  const { ctx } = loadI18n("zh");
  assert.equal(ctx.linesTranslateTitle("Projects · PenEcho"), "项目 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("New project · PenEcho"), "新建项目 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("New · PenEcho"), "新建 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Schedules · PenEcho"), "定时任务 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Routines · PenEcho"), "例行任务 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Challengers · PenEcho"), "挑战者 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Skills · PenEcho"), "技能 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Workflows · PenEcho"), "工作流 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Personal agent · PenEcho"), "个人助理 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Quick Tasks · PenEcho"), "快速任务 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("My Canvases · PenEcho"), "我的画布 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("General · Settings · PenEcho"), "通用 · 设置 · PenEcho");
  assert.equal(ctx.linesTranslateTitle("Preset agents · Settings · PenEcho"), "预设 Agent · 设置 · PenEcho");
  // User project title stays intact
  assert.equal(ctx.linesTranslateTitle("MyApp · PenEcho"), "MyApp · PenEcho");
});

test("exact PHRASES and PATTERNS cover Parts 2-4 Task, Subtask, Quick Tasks, and Run terminology", () => {
  const { ctx } = loadI18n("zh");

  const expectedExact = {
    "Quick Tasks": "快速任务",
    "Quick Task": "快速任务",
    "Quick Tasks settings": "快速任务设置",
    "Quick Tasks folder": "快速任务文件夹",
    "Standalone Tasks": "独立任务",
    "New task": "新建任务",
    "Subtask": "子任务",
    "Subtasks": "子任务",
    "Back to Subtasks": "返回子任务",
    "Open Subtask": "打开子任务",
    "This Run": "本次运行",
    "Stop this Run": "停止此次运行",
    "Rated from next Run": "下次运行起计分",
    "Run 1": "运行 1",
    "Work 1": "运行 1", // fallback for cached data
    "Rate 3 Runs": "评价 3 次运行",
    "Rate 1 Run": "评价 1 次运行",
    "2 of 5 Runs priced": "2 / 5 次运行已计价",
    "4 Runs by agent": "4 次运行（按 Agent）",
    "4 Runs by kind of job": "4 次运行（按任务类型）",
    "4 Runs by step": "4 次运行（按步骤）",
    "This project · Runs by day": "本项目 · 每日运行",
    "Example project · Runs by day": "示例项目 · 每日运行",
    "3 runs": "3 次运行",
    "3 Runs": "3 次运行",
    "Run took 2m 10s": "运行用时 2m 10s",
    "4 subtasks": "4 个子任务",
    "4 Subtasks": "4 个子任务",
    "Subtasks of Build UI": "Build UI 的子任务",
    "With 4 Subtasks": "含 4 个子任务",
    "Tasks in Demo": "Demo 中的任务",
    "Start a new task in Demo": "在 Demo 中新建任务",
    "3 tasks open": "3 个进行中任务",
    "5 tasks": "5 个任务",
    "Available: 12 tasks": "当前可用：12 个任务",
    "3 of 10 tasks": "3 / 10 个任务",
    "Starts a new Task in Demo · Press Enter to start": "将在 Demo 中新建任务 · 按 Enter 开始",
    "Saves a note on a new Task in Demo · Press Enter to save": "将在 Demo 中保存为一条笔记 · 按 Enter 保存",
    "Start Task and run with Codex (Enter)": "创建任务并用 Codex 运行 (Enter)",
    "2 of 4 Subtasks done": "已完成 2 / 4 个子任务",
    "2 of 4 Runs reviewed": "已审阅 2 / 4 次运行",
    "Show all 7 Subtasks": "显示全部 7 个子任务",
    "2 archived Subtasks": "2 个已归档子任务",
    "Mark 3 Tasks reviewed": "将 3 个任务标为已审阅",
    "2 Tasks stopped": "2 个任务已停止",
    "Mark unreviewed": "标为未审阅",
    "Moved back to To review": "已移回待审阅",
    "2 Tasks with errors": "2 个任务出错",
    "Stopped · Run still running": "已停止 · 运行仍在进行",
    "Agents read this in 5 Runs": "Agent 在 5 次运行中读过它",
    "Agents used this line in 5 Runs": "Agent 在 5 次运行中用过这一行",
    "Pinned 2 agents. Their jobs are rated from the next Run.": "已固定 2 个 Agent，将从下一次运行起记录评分。",
    "Pinned Codex. Its jobs are rated from the next Run.": "已固定 Codex，将从下一次运行起记录评分。",
    "All · 3 of 10 tasks shown": "全部 · 显示 3 / 10 个任务",
    "Working · 2 tasks": "进行中 · 2 个任务",
    "All · No tasks match these filters": "全部 · 没有符合筛选条件的任务",
    "Code · 3 tasks": "代码 · 3 个任务",
  };
  for (const [en, zh] of Object.entries(expectedExact)) {
    assert.equal(ctx.linesT(en), zh, `Expected "${en}" -> "${zh}"`);
  }

  // Must translate (not fall back to English) across Parts 2, 3, and 4
  const mustTranslate = [
    // Part 2 server errors & copy
    "Waiting on parent Task",
    "Subtask questions are handled by the parent Task.",
    "Subtask questions are handled by the parent Task. Answer on the parent Task instead.",
    "Quick Tasks stays where it is.",
    "Quick Tasks stays where it is. It cannot be archived.",
    "Quick Tasks stays where it is. It cannot be removed.",
    "Quick Tasks is for standalone Tasks without a project. Move a Task to a project to link a code folder.",
    "Quick Tasks stays on this computer. Move a Task to a project to sync or share it.",
    "Quick Tasks stays on this computer. Move a Task to a project to share it.",
    "There are no Quick Tasks yet.",
    "Task not found.",
    "This Task no longer exists.",
    "This Run no longer links to an available project file.",
    "That is not something this Run made.",
    "That is not a page this Run made.",
    "Reopen this Task before reviewing its Run.",
    "Choose a finished Run on this Task to review.",
    "Wait for this Run to finish before reviewing it.",
    "This Run is already being reviewed.",
    "Choose a different agent from the one that did this Run.",
    "No review is running on this Task.",
    "Reopen this Task before continuing this review.",
    "There is no stopped review to continue for this Run.",
    "Choose a Run on this Task.",
    "This Run has no review or score to update.",
    "That Task does not exist.",
    "That Task is not in Deleted any more.",
    "A Task with this file name is already here.",
    "This Task has already been deleted.",
    "This Task changed. Close this dialog and try again.",
    "The Task could not be moved. It has not been deleted.",
    "This Task was deleted. Create a new Task to continue.",
    "The Task was removed during its status refresh.",
    "Delete outside the Task",
    "Quick request · Standalone",
    "in Task",
    "new Task",

    // Part 3 Projects shell, rail, home, stats, settings, workflows, schedules, files, find, cloud, meetcue
    "Handwriting canvas & AI Tasks workspace.",
    "Moved to New task",
    "All tasks",
    "Recent tasks",
    "Filter tasks",
    "Show all tasks",
    "Open task",
    "Back to tasks",
    "No open tasks.",
    "No tasks about this.",
    "No deleted tasks.",
    "Restore its task first",
    "Task restored",
    "The Task could not be created.",
    "Task created. Its request is a draft, not sent yet.",
    "Runs finished",
    "Runs by model",
    "Runs finished over time",
    "No Runs yet",
    "No Runs yet.",
    "No finished Runs yet",
    "No Runs in this period.",
    "Tokens / Run",
    "Cost / Run",
    "Time / Run",
    "Rate Runs yourself",
    "Not enough rated Runs yet",
    "Intelligence score against time per Run",
    "Median time per Run (log scale)",
    "Open Run",
    "No measured Run in this period yet.",
    "Show workflow steps inside the Run box",
    "Split large steps into subtasks",
    "Split into subtasks",
    "The Task’s own agent",
    "The Run’s own agent",
    "Always on (every chat & direct Task)",
    "The agent follows it in this Run",
    "Challenger on the finished Run",
    "Independent Challenger checks the Run when it is done",
    "Challengers are reusable independent checks attached to a request or workflow step. Reviewer is the agent used by the manual Review action on a finished Run, not an auto-review setting.",
    "A step marked “Subtasks” is split into subtasks, worked on by several agents.",
    "New Task each run",
    "Continue one Task",
    "No project → Quick Tasks",
    "This run’s Task is gone",
    "Open a New task with this schedule attached",
    "It will not run again. Its Tasks stay where they are.",
    "Archived Task",
    "Deleted Task",
    "No Task",
    "Archived Tasks",
    "Deleted Task leftovers",
    "No Task link",
    "Task status",
    "Task status & cleanup",
    "Mixed Tasks",
    "From the task",
    "Open its task",
    "Move its task to…",
    "Take off its task",
    "Search all tasks",
    "Your requests",
    "Filter tasks by status",
    "No matching tasks with this status.",
    "Run requests sent from penecho.ai",
    "Runs requests sent from penecho.ai",
    "Cloud requests off",
    "This task changed here and on penecho.ai, and the two could not be joined.",
    "You are out of credits. This request is kept, not sent.",
    "Send this task to MeetCue",
    "Move to another Task (PenEcho learns for next time)",
    "Keep loose (no Task)",
    "Autopilot queued after this Run.",
    "Queued after this Run.",
    "Steered into the running Run.",
    "Send to an agent, on this task",
    "Send to an agent, on a new task",
    "Save as note: your words on the task, read by no agent",
    "Add a note to this task",
    "Start a task with a note",
    "Quick Tasks is not available here.",
    "Saved locally in Quick Tasks",
    "Start a new Quick Task",
    "New Quick Task",
    "Start immediately & open the new Task",
    "Save deferred task & open the new Task",
    "Start an agent on a new Task",
    "Keep on a new Task without AI",
    "Personal agent turned off for this Task",
    "Personal agent turned on for this Task",
    "This Task ignores your usual style",
    "This Task uses your usual style",
    "Told the Task to leave it as it was",
    "Reopen this Task to edit it.",
    "Reopen this Task to save your edits.",
    "Reopen this Task to add a picture.",

    // Part 4 Task detail view (line.js)
    "Delete task?",
    "Rename task",
    "Delete task",
    "Task deleted",
    "This Task",
    "Open Task file",
    "Copy Task reference",
    "Copy Task file path",
    "Task reference copied",
    "Task file path copied",
    "Open Run file",
    "Copy Run and Task file paths",
    "Copied the Run and Task file paths",
    "Run & Task .md",
    "Task .md",
    "Delete this Run",
    "Refer to this Run",
    "Open Run details",
    "Rate this Run",
    "Was this Run helpful?",
    "Run output previews",
    "Run progress summary",
    "This Task only",
    "This Task + Subtasks",
    "Mark this Task reviewed",
    "Mark with Subtasks…",
    "Filter Subtasks",
    "Finished Subtasks",
    "Filter the Runs",
    "Nothing on this Task yet",
    "Working on this Task…",
    "Question on this Task",
    "No Challenger has run on this Task yet.",
    "More for this Task",
    "Next task",
    "Tasks in this filter",
    "Requests in this Task",
    "Task destination",
    "Show timeline",
    "Expand timeline",
    "Fold timeline",
    "Close timeline",
    "Timeline",
    "Subtask of",
    "Parent Orchestrator Task",
    "Handled by parent — Subtask questions are answered or asked on the parent Task.",
    "Stops every agent working on this Task",
    "Starts now, beside the active Run. Both run at once.",
    "It starts when the active Run ends. Start now runs both at once.",
    "Starts when the active Run has saved its result",
    "Clear the pick and run it as one Run",
    "Clears this Task from To review once marked.",
    "Add to this Task. Type / for quick starts.",
    "Start a new Task. Type / for quick starts.",
    "Reopen this Task to mark the Ask finished.",
    "Reopen this Task to send an Ask.",
    "Wait for the Run to finish before deleting this.",
    "Wait for the Run to finish before deleting this Task.",
    "Available when its Run finishes",
    "Delete (wait for Run to finish)",
    "Restore Task items",
    "Jump to Task",
    "Only this Task",
    "Keep this Task pending without marking any Run reviewed",
    "No finished unreviewed Tasks right now.",
    "Ready in the box — press Enter to start on this Task.",
  ];

  const missed = [];
  for (const phrase of mustTranslate) {
    const out = ctx.linesT(phrase);
    if (out === phrase) missed.push(phrase);
  }
  assert.deepEqual(missed, [], `Untranslated English phrases in ZH mode:\n${missed.join("\n")}`);
});

test("translateContextualText and MIXED_HTML translate Subtasks/Task/Run cleanly while preserving geometry, verbs, and diff line counts", () => {
  const { ctx, document } = loadI18n("zh");
  const host = document.querySelector("#host");

  // Contextual tabs + [data-grid="lines"] preservation
  host.innerHTML = [
    '<div role="tablist">',
    '<button class="lpp-tab">Result</button>',
    '<button class="lpp-tab">Helpers</button>',
    '<button class="lpp-tab">Challengers</button>',
    '<button class="lpp-tab">Skills</button>',
    '<button class="lpp-tab">Subtasks</button>',
    '<button class="lpp-tab">Run</button>',
    '</div>',
    '<button data-grid="lines">Lines</button>',
    '<p class="m1">Starts a new Task in <strong>Demo</strong> · Press Enter to start</p>',
    '<p class="m2">Saves a note on a new Task in <strong>Demo</strong> · Press Enter to save</p>',
    '<p class="m3">PenEcho chooses whether to handle this directly or send parts to subtasks · <button type="button" class="qs-how-link" data-act="orch-how-models" aria-haspopup="dialog">How it works</button></p>',
    '<p class="m4">Saved <strong>provider + model + effort</strong> profiles used by Tasks, PenEcho Auto, and Orchestrator. Save the same model at several efforts (e.g. high and medium) so Auto learns which fits each job.</p>',
  ].join("");

  ctx.linesTranslateTree(host);

  assert.deepEqual(
    [...host.querySelectorAll(".lpp-tab")].map(b => b.textContent),
    ["结果", "助手", "挑战者", "技能", "子任务", "运行"]
  );
  assert.equal(host.querySelector('[data-grid="lines"]').textContent, "线条", "Canvas grid Lines stays 线条");
  assert.equal(host.querySelector(".m1").innerHTML, "将在 <strong>Demo</strong> 中新建任务 · 按 Enter 开始");
  assert.equal(host.querySelector(".m2").innerHTML, "将在 <strong>Demo</strong> 中保存为一条笔记 · 按 Enter 保存");
  assert.match(host.querySelector(".m3").innerHTML, /拆分到子任务/);
  assert.match(host.querySelector(".m3").innerHTML, /工作原理/);
  assert.match(host.querySelector(".m4").innerHTML, /供任务、PenEcho Auto 和调度器使用/);

  // Preserved verbs, worktree, and text/diff line counts
  assert.equal(ctx.linesT("Working"), "进行中");
  assert.equal(ctx.linesT("Working…"), "进行中…");
  assert.equal(ctx.linesT("How it works"), "工作原理");
  assert.equal(ctx.linesT("New worktree"), "新建 Worktree");
  assert.equal(ctx.linesT("12 / 40 lines"), "12 / 40 行");
  assert.equal(ctx.linesT("Unused lines are the first to replace when the file is full."), "文件写满时，优先替换未使用的行。");
});

test("renamed server failure(...) strings (131 static + 12 templates) translate cleanly to Simplified Chinese", () => {
  const { ctx, src } = loadI18n("zh");
  const zhCharRe = /[\u4e00-\u9fff]/;
  const badLegacyRe = /PenEcho Lines|Project Lines|Quick Lines|条 Line|子 Line|新建 Line|个 Work|\b(?:Line|Lines|Sub-Lines?|Work|Works)\b/;

  const renamedServerStaticFailures = [
    "A Canvas on this Task is being saved. Try again in a moment.",
    "A new Run arrived while finishing the Ask. Refresh and try again.",
    "A session in this unfinished archive moved or was removed. The remaining Tasks were not archived.",
    "An agent from an earlier PenEcho is still running on this Task. Stop it first, or wait for it to finish.",
    "Answer questions only on the Subtasks you run.",
    "Answer the pending request before restarting this Run.",
    "Answer the pending request on its Run card.",
    "Check the target Run before editing or discarding this previously submitted draft.",
    "Choose a stopped Run to continue.",
    "Confirm the Task you want to delete.",
    "Could not transfer the embedded browser to the new Task.",
    "Delivery is unconfirmed. Check the active Run before sending again.",
    "Delivery is unconfirmed. Check the active Run.",
    "Merging Tasks has been removed. Tasks on one Topic stay separate Tasks.",
    "Multiple active Runs share that request ID; specify stepId.",
    "Name the Tasks to wait for.",
    "Only a Run that stopped can be carried on by another agent.",
    "Only a Run that stopped can be discarded.",
    "Only a Run that stopped can be sent again.",
    "Only a stopped Run can be continued.",
    "Only a stopped Task can be retried.",
    "Only a stopped or waiting Run can be started by step id.",
    "Only an orchestrator answers its Subtasks' questions.",
    "Only non-working Tasks with Runs and no pending Asks can be marked Todo.",
    "Only the latest Run can be sent again.",
    "Open the exact waiting Run to reply.",
    "Open this Task before continuing a stopped Run.",
    "Out of credits. Add credits to continue this Run.",
    "Queue attachments after the active Runs.",
    "Quick Tasks stays on this computer. Move a Task to a project to share it.",
    "Quick Tasks stays on this computer. Move a Task to a project to sync or share it.",
    "Quick Tasks stays where it is. It cannot be removed.",
    "Read the current Task and send its revision with the Ask.",
    "Reopen this Task before marking the Ask finished and reviewed.",
    "Reopen this Task before saving an Ask.",
    "Reopen this Task before sending an Ask.",
    "Resolve the active Run or its tool prompt before replying.",
    "Resolve the other active Runs first.",
    "Review Runs cannot be rated.",
    "Review Runs cannot have a difficulty tier.",
    "Send attachments with a reply to the Run.",
    "Specify a Run, a task index, and open, done or skipped.",
    "Split jobs have been removed. Existing work is still available as separate Tasks.",
    "Stop this Run in the app or terminal where it is running.",
    "Subtask questions are handled by the parent Task.",
    "Subtask questions are handled by the parent Task. Answer on the parent Task instead.",
    "Task not found.",
    "That Run is already running or stopping.",
    "That Run is not on this Task any more.",
    "That Run is not on this Task.",
    "That Run is not on this Task. Use line for its Runs.",
    "That Task does not exist.",
    "That Task has an orchestrator of its own, which only the person starts. Put the work on a new Subtask with create-line.",
    "That Task is not in this project any more.",
    "That active Run is no longer ready to steer. Refresh and send again.",
    "That is not a page this Run made.",
    "That is not on this Task any more.",
    "That is not something this Run made.",
    "That item is not on this Task any more.",
    "That note is not on this Task any more.",
    "That question has no options to pick from: send your decision with add-task on that Task.",
    "That task is not in this Run's result any more.",
    "The PenEcho service has closed.",
    "The Task changed. Read it again before starting the Ask.",
    "The Task must be open and idle.",
    "The active Run list could not be read.",
    "The agent could not find this Run's saved session.",
    "The agent that did this Run is unavailable on this computer.",
    "The imported Ask's Run is missing; its history has been preserved.",
    "The owner has not stopped. Check the active Run.",
    "The person reviews these Runs themselves: it is not a Subtask you run. Rate them instead.",
    "The previous runtime recorded active Runs. Open PenEcho to recover them.",
    "The reply could not be delivered. Resolve the active Run before replying.",
    "The reply was delivered but could not be recorded. Check the Run; do not resend it.",
    "The reply was delivered but its Run is missing.",
    "The reply was delivered, but its draft changed. Check the Run; do not resend it.",
    "The reserved conversation Task has changed. Its history has been preserved.",
    "The waiting Run changed. Review it before sending.",
    "There are no Tasks to build Topics from yet.",
    "There is no Run to stop on this Task.",
    "This Ask is no longer waiting to be sent. Refresh the Task and check its status.",
    "This Orchestrator is running Off main (no Git), so Subtasks cannot create a new branch.",
    "This Run cannot start while it has another owner or is stopping.",
    "This Run changed before it could continue.",
    "This Run has already ended.",
    "This Run has no Ask of its own to send again.",
    "This Run has no saved session to continue on this computer.",
    "This Run has not finished yet, so it cannot be rated yet.",
    "This Run has not finished yet, so there is nothing to review.",
    "This Run has started. Stop it instead.",
    "This Run is no longer running in that app.",
    "This Run is not running.",
    "This Run is not waiting behind another one. Start the Task instead.",
    "This Run is running in another app. Stop it there.",
    "This Run no longer links to an available project file.",
    "This Run or its Task is still running. Wait for it to finish before continuing.",
    "This Run stopped before its session could continue.",
    "This Run was stopped before it could continue.",
    "This Run's saved session changed before it could continue.",
    "This Task can no longer continue from that reply.",
    "This Task changed before the draft could be removed. Refresh and try again.",
    "This Task changed before the draft could be taken back. Refresh and try again.",
    "This Task changed while finishing the Ask. Refresh and try again.",
    "This Task changed. Close this dialog and try again.",
    "This Task has a branch of its own in this project's code, so it stays in this project.",
    "This Task has already been deleted.",
    "This Task has no open question.",
    "This Task is archived.",
    "This Task is archived. Reopen it first.",
    "This Task is not in the folder any more.",
    "This Task is still running or stopping. Wait for its agent to finish before starting again.",
    "This Task is still running. Stop it first, or wait for it to finish.",
    "This Task is still running. Wait for it to finish before deleting this.",
    "This Task is still running. Wait for it to finish.",
    "This Task is still running. Wait for its agent to finish before closing it.",
    "This Task is still running. Wait for its agents to finish before copying it.",
    "This Task is still running. Wait for its agents to finish before deleting it.",
    "This Task is still running. Wait for its agents to finish before moving it.",
    "This Task is still stopping. Wait for its agent processes to finish before starting again.",
    "This Task no longer exists.",
    "This Task started another Run before this session could continue.",
    "This archive has changed. Use Back to tasks on its current Archive entry.",
    "This operation was started before PenEcho restarted and its outcome is unknown. Inspect current Task state before submitting a new request.",
    "This run's Task is not here any more.",
    "This session is held by another app or Task.",
    "Topics are being built. Stop that Task first.",
    "Wait for the Task's agents to finish stopping before continuing.",
    "Wait for the assigned Runs before starting a saved Ask.",
    "Wait for this Run to finish before rating it.",
    "Wait until the current Topics Run finishes, then try again.",
    "Your own Task holds only your work. Start the first related part on a new Subtask with create-line, then add the others to that Subtask with add-task.",
  ];
  assert.equal(renamedServerStaticFailures.length, 131);

  // Confirm all 131 static strings still appear verbatim in the 4 server files and translate cleanly
  const serverSources = [
    "../../modules/lines/service.js",
    "../../modules/lines/http.js",
    "../../modules/orchestration/orchestrator.js",
    "../../modules/cloud/cloud-share.js",
  ].map(rel => require("../helpers/source.js").source(path.join(__dirname, rel))).join("\n");

  const missingFromServer = [];
  const untranslated = [];
  const legacyLeaks = [];
  for (const s of renamedServerStaticFailures) {
    if (!serverSources.includes(JSON.stringify(s))) missingFromServer.push(s);
    const out = ctx.linesT(s);
    if (out === s || !zhCharRe.test(out)) untranslated.push(`${s} => ${out}`);
    if (badLegacyRe.test(out)) legacyLeaks.push(`${s} => ${out}`);
  }
  assert.deepEqual(missingFromServer, [], `Static strings missing from server files:\n${missingFromServer.join("\n")}`);
  assert.deepEqual(untranslated, [], `Untranslated server failure strings:\n${untranslated.join("\n")}`);
  assert.deepEqual(legacyLeaks, [], `Legacy nouns found in ZH failure translations:\n${legacyLeaks.join("\n")}`);

  // Confirm none of the 131 static failure keys are duplicated in PHRASES
  const phrasesBody = src.match(/const PHRASES = Object\.freeze\(\{([\s\S]*?)\n  \}\);/)[1];
  const keyCounts = new Map();
  for (const line of phrasesBody.split("\n")) {
    const m = line.trim().match(/^(["'])((?:\\.|(?!\1).)*)\1\s*:/);
    if (!m) continue;
    const key = m[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
    keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
  }
  const duplicated = renamedServerStaticFailures.filter(s => (keyCounts.get(s) || 0) > 1);
  assert.deepEqual(duplicated, [], `Duplicate server failure keys in PHRASES:\n${duplicated.join("\n")}`);

  // All 12 dynamic server failure template patterns (plus variant forms)
  const templateCases = [
    [
      "PenEcho on port 3888 is running these Tasks. Open them there; this PenEcho takes over when that one closes.",
      "端口 3888 上的 PenEcho 正在运行这些任务。请在那里打开；待其关闭后，当前 PenEcho 会自动接管。",
    ],
    [
      "Another PenEcho (process 4321) is running these Tasks. Open them there; this PenEcho takes over when that one closes.",
      "另一个 PenEcho（进程 4321）正在运行这些任务。请在那里打开；待其关闭后，当前 PenEcho 会自动接管。",
    ],
    [
      "Another PenEcho is running these Tasks. Open them there; this PenEcho takes over when that one closes.",
      "另一个 PenEcho 正在运行这些任务。请在那里打开；待其关闭后，当前 PenEcho 会自动接管。",
    ],
    [
      'Answer "Which database?" with one of its options: Postgres | SQLite. For anything else, send it with add-task on that Task.',
      '请从选项中回答“Which database?”：Postgres | SQLite。如需其他回复，请用 add-task 在该任务上发送。',
    ],
    [
      "No open question q-1 on this Task. Read it again with line.",
      "此任务上没有编号为 q-1 的待回答问题，请用 line 重新读取。",
    ],
    [
      "Stopped parent, but could not stop Subtask(s): sub-1: busy; sub-2: locked",
      "已停止父任务，但未能停止子任务：sub-1: busy; sub-2: locked",
    ],
    [
      "Stopped the Run, but could not stop Subtask(s): sub-1: busy",
      "已停止此次运行，但未能停止子任务：sub-1: busy",
    ],
    [
      "The Task could not be copied to Demo, so nothing was moved.",
      "无法将任务复制到 Demo，因此未执行移动。",
    ],
    [
      "The Task could not be copied to Demo.",
      "无法将任务复制到 Demo。",
    ],
    [
      "The Task could not be saved. Recover these attachments from a.png, b.pdf.",
      "无法保存此任务。请从以下位置找回附件：a.png, b.pdf。",
    ],
    [
      "The continuation target run-42 is missing. Restore it before starting this Run.",
      "续接目标 run-42 已缺失，请先恢复后再启动此次运行。",
    ],
    [
      'There is no Task "missing-task". Use overview for the Tasks.',
      '不存在名为“missing-task”的任务，请用 overview 查看任务列表。',
    ],
    [
      "This project's Tasks and what they show come to 1200 files. PenEcho Cloud holds up to 1000 files per project. Nothing was synced or removed. Reduce the number of project files before syncing again.",
      "此项目的任务及相关展示内容共包含 1200 个文件，而 PenEcho Cloud 每个项目最多容纳 1000 个文件。未同步也未移除任何内容，请先减少项目文件数量后再试。",
    ],
    [
      "This question is the person's (publishing, pushing or merging; spending money; sign-ins, keys or secrets; deleting outside the Task; giving an agent more access; or a choice that changes what gets built). Ask them on your own Task, then send their answer with personSaid:true.",
      "此问题需由用户决定（发布、推送或合并；涉及费用；登录、密钥或机密；删除任务外的文件；授予 Agent 更高权限；或改变要构建内容的决策）。请在你自己的任务中向用户询问，然后使用 personSaid:true 提交其回答。",
    ],
  ];

  for (const [en, expectedZh] of templateCases) {
    const out = ctx.linesT(en);
    assert.notEqual(out, en, `Template failed to translate: ${en}`);
    assert.match(out, zhCharRe, `Template output lacks Chinese characters: ${out}`);
    assert.doesNotMatch(out, badLegacyRe, `Template output has legacy noun: ${out}`);
    assert.equal(out, expectedZh, `Unexpected ZH output for template: ${en}`);
  }
});
