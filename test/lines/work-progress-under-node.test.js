"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// The words under a running node on the Line page (PE: "show at most 2 lines under the node that is working now"). They come from the activity rows
// the page already loads: the agent's own plain narration, else the last thing it did. The page is run against hand-made data in the server's shape.

function loadLineUi({ line, rows = [], withLive = true, onActivity = null } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files:[], pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const WF = {
    loaded:true, canRun:true,
    rules:{ enabled:true, showSteps:true, showTrail:false, allowChange:true },
    list:[{ id:"design", name:"Design thinking", description:"Look, design, check.", enabled:true, valid:true }],
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, WF, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""), wordsMd:s => String(s ?? ""), replaceMarkdownLinks:s => String(s ?? ""), holdMath:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ claude:"Claude Code", codex:"Codex" }[id] || id || "Agent", mono:"C", color:"#8a4b2d" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:() => null, fileUrl:(p, rel) => `/f/${rel}`, assetUrl:(p, rel) => `/f/${rel}`, pathFor:id => `/projects/${id}`, apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""), copyText:() => {},
    api:async url => {
      calls.push(String(url));
      if (String(url).includes("/activity")) return onActivity ? onActivity(String(url)) : { rows:[], seq:0, running:false, started:0, now:"", nows:{}, reviews:{} };
      if (String(url).includes("/diff")) return { files:[] };
      return { ok:true };
    },
    act:async () => ({ ok:true }), toast:() => {},
    renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }),
    openQuestions:() => [], isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"claude" }],
    composerHTML:() => '<div class="composer"></div>', syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => false,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    workRunning:LINE_STATUS.workRunning,
    lineNeedsYou:LINE_STATUS.lineNeedsYou, orchAnswers:LINE_STATUS.orchAnswers, orchOwned:LINE_STATUS.orchOwned,
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("packages/shared/work-pricing.js"), ctx, { filename:"work-pricing.js" });
  if (withLive) vm.runInContext(require("../helpers/source.js").source("apps/web/lines/live.js"), ctx, { filename:"live.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });
  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  const activity = vm.runInContext("activityOf", ctx)(proj, line);
  if (rows.length) {
    activity.loaded = true;
    activity.started = Date.now() - 60000;
    rows.forEach((r, n) => { activity.seq = n + 1; activity.rows.set(r.i ?? n, { i:r.i ?? n, at:Date.now() - 1000 * (rows.length - n), step:"work-1", ...r }); });
  }
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, window, S, proj, line, calls, activity };
}

const T0 = Date.now() - 95_000;
const words = el => String(el?.textContent || "").replace(/\s+/g, " ").trim();
const START = { kind:"start", agent:"claude", label:"Work 1" };
const say = (text, over = {}) => ({ kind:"say", text, ...over });
const tool = (verb, target, over = {}) => ({ kind:"tool", verb, target, state:"done", ...over });

// A running Work with no workflow.
function plainLine(over = {}) {
  return {
    id:"l1", slug:"fix-menu", title:"Fix the menu", status:"working", running:true, pictures:[],
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix the menu." },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"active", agent:"claude", now:"Thinking", pictures:[], files:[], startedAt:T0, ...over },
    ],
  };
}
// A running workflow: its first step is the Work now going on.
function flowLine({ now = "Thinking", helpers } = {}) {
  const steps = [
    { id:"design", name:"Design", state:"running", why:"", workId:"work-1", agent:"Claude Code", agentId:"claude", cond:"", startedAt:T0, helpers },
    { id:"walk", name:"Walk through it", state:"next", why:"", workId:"", agent:"Claude Code", agentId:"claude", cond:"" },
  ];
  return {
    id:"l1", slug:"fix-menu", title:"Fix the menu", status:"working", running:true, pictures:[],
    workflow:{ id:"design", name:"Design thinking", run:1, state:"running", canChange:false, step1WorkId:"work-1", startedAt:T0, steps },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Design the menu." },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"active", agent:"claude", now, pictures:[], files:[], startedAt:T0 },
    ],
  };
}
const progOf = ui => [...ui.document.querySelectorAll("#lpTasks .ln-prog")];

test("a running workflow step says what the agent last told you, under its row and above its helpers", () => {
  const helpers = { skills:[{ id:"follow", name:"Follow what is there" }], opinions:[] };
  const ui = loadLineUi({ line:flowLine({ helpers }), rows:[
    START,
    say("I've read the current menu and its code. Next I'm pulling today's real work so the three designs show your actual content."),
    tool("Read", "/Users/x/proj/public/lines/menu.js"),
  ] });
  const prog = progOf(ui);
  assert.equal(prog.length, 1, "one block under the working node");
  assert.equal(words(prog[0]), "I've read the current menu and its code. Next I'm pulling today's real work so the three designs show your actual content.");
  const node = prog[0].closest(".ln-n");
  const kids = [...node.querySelector(".ln-bd").children].map(el => el.className.split(" ")[0]);
  assert.ok(kids.indexOf("ln-prog") > kids.indexOf("ln-row"), "it stands under the row");
  assert.ok(kids.indexOf("ln-prog") < kids.indexOf("wf-helpers"), "and above the helpers");
  assert.equal(prog[0].closest("button"), null, "it is outside the button that opens the Work");
  assert.ok(prog[0].hasAttribute("data-no-i18n"), "the agent's words are not run through the translator");
});

test("a plain running Work shows prose and stays quiet during tool-only activity", () => {
  const spoke = loadLineUi({ line:plainLine(), rows:[START, say("The markup is rewritten; next is the stylesheet: drawn lines, no card frames.")] });
  assert.equal(words(progOf(spoke)[0]), "The markup is rewritten; next is the stylesheet: drawn lines, no card frames.");
  const quiet = loadLineUi({ line:plainLine(), rows:[START, tool("Read", "/a/b/c.js"), tool("Edited", "/a/b/line.css"), tool("Ran", "node --test test/x.test.js")] });
  assert.equal(progOf(quiet).length, 0);
});

test("nothing useful yet shows nothing, and no empty gap is left", () => {
  for (const rows of [[], [START], [START, tool("Ran", "somecustomtool --flag value && other")], [START, tool("Used mcp__thing__go", "")]]) {
    const ui = loadLineUi({ line:plainLine(), rows });
    assert.equal(progOf(ui).length, 0, `no block for ${JSON.stringify(rows.map(r => r.kind))}`);
  }
});

test("thought summaries appear as prose while commands, paths and raw code are omitted", () => {
  const raw = loadLineUi({ line:plainLine(), rows:[START,
    say("PLAYWRIGHT_PATH=/tmp/x node scripts/shot.js --wide; shell variable not exported, so retry with env.", { thinking:true }),
    say("I found the layout problem. The composer will keep its position as the input grows.", { thinking:true }),
    say("{\"command\": \"cat fixture.json\"}", { thinking:true }), tool("Read", "menu.js")] });
  assert.equal(words(progOf(raw)[0]), "I found the layout problem. The composer will keep its position as the input grows.");
  const cmd = loadLineUi({ line:plainLine(), rows:[START,
    say("Checking what the page does now."),
    say("Running `node --test test/lines/line-detail-redesign.test.js --test-name-pattern foo` now."),
    say("The log is at /Users/someone/.penecho/project-lines/runs/p1/fix.activity.jsonl and /private/var/folders/x/y.")] });
  assert.equal(words(progOf(cmd)[0]), "Checking what the page does now.", "a sentence with a command or a long path is passed over for an earlier plain one");
  const mixed = loadLineUi({ line:plainLine(), rows:[START, say("I'll fix the margin first. Then run `git diff --stat` to see the change, and rebuild.")] });
  assert.equal(words(progOf(mixed)[0]), "I'll fix the margin first.", "the clean sentence stays, the one with a command is dropped");
  const code = loadLineUi({ line:plainLine(), rows:[START, say("```sh\nnpm run build:lines\n```")] });
  assert.equal(progOf(code).length, 0, "a code block alone says nothing");
});

test("Markdown, headings, comments and tags come out as clean plain words", () => {
  const ui = loadLineUi({ line:plainLine(), rows:[START, say([
    "## Where it stands",
    "",
    "**Both pages** now use the [new style](https://example.com/x) and `line.css` has the clamp. <!-- penecho: next=\"Ship | Ship it\" -->",
    "",
    "- second paragraph never shown",
  ].join("\n"))] });
  const text = words(progOf(ui)[0]);
  assert.equal(text, "Both pages now use the new style and line.css has the clamp.");
  assert.doesNotMatch(text, /[#*`<>]|penecho|https?:/);
  const html = loadLineUi({ line:plainLine(), rows:[START, say("<div class=\"x\">Rebuilding the <b>bundles</b> now so the page picks the change up.</div>")] });
  assert.equal(words(progOf(html)[0]), "Rebuilding the bundles now so the page picks the change up.");
  assert.equal(progOf(html)[0].querySelector("b, div"), null, "no markup is drawn");
});

test("the running row stays quiet while its latest prose is visible below", () => {
  const sentence = "The cause is found, and the fix comes next.";
  for (const make of [plainLine, flowLine]) {
    for (const now of [sentence, "Running tests", "Reading menu.js", "Running sed -n 400,440p core.js"]) {
      const ui = loadLineUi({ line:make({ now }), rows:[START, say(sentence), tool("Read", "menu.js")] });
      assert.equal(ui.document.querySelector("#lpTasks .is-live .ln-say, #lpTasks .wf-live-more"), null, now);
      assert.equal(words(progOf(ui)[0]), sentence);
    }
  }
});

test("a Work that is done, stopped, waiting, being reviewed or has a question shows no progress", () => {
  const rows = [START, say("The markup is rewritten and the stylesheet is next.")];
  for (const over of [{ state:"done" }, { state:"error" }, { state:"wait" }, { state:"active", reviewing:true }]) {
    const ui = loadLineUi({ line:plainLine(over), rows });
    assert.equal(progOf(ui).length, 0, `no progress for ${JSON.stringify(over)}`);
  }
  const old = loadLineUi({ line:plainLine(), rows:[START, say("I started on the old request."), { ...START, resumed:true }] });
  assert.equal(progOf(old).length, 0, "words from before this run of the Work started belong to the earlier run");
  const other = loadLineUi({ line:plainLine(), rows:[say("Another Work's sentence about something else entirely.", { step:"work-2" })] });
  assert.equal(progOf(other).length, 0, "another Work's words are not this one's");
});

test("the first prose paragraph can keep several sentences and is bounded", () => {
  const long = "I am working through " + "a very long list of small things that each need a look, ".repeat(12) + "then I will stop.";
  const ui = loadLineUi({ line:plainLine(), rows:[START, say(long)] });
  const text = words(progOf(ui)[0]);
  assert.ok(text.length <= 300, `bounded text (${text.length})`);
  assert.doesNotMatch(text, /…|\.\.\.$/, "no ellipsis added by the code");
  const two = loadLineUi({ line:plainLine(), rows:[START, say("Menu fixed. Now checking the phone width, then dark mode. A third thing follows after those.")] });
  assert.equal(words(progOf(two)[0]), "Menu fixed. Now checking the phone width, then dark mode. A third thing follows after those.");
});

test("Chinese narration is read as sentences too", () => {
  const ui = loadLineUi({ line:plainLine(), rows:[START, say("我先读完了现有的页面代码。接下来把三个设计放进真实内容里。再检查手机宽度。")] });
  assert.equal(words(progOf(ui)[0]), "我先读完了现有的页面代码。接下来把三个设计放进真实内容里。再检查手机宽度。");
});

test("the words are drawn again only when they change, for a Line with no workflow too", async () => {
  const line = plainLine();
  let batch = { rows:[{ i:0, at:Date.now() - 5000, kind:"start", step:"work-1", seq:1 }], seq:1 };
  const ui = loadLineUi({ line, onActivity:() => ({ ...batch, running:true, started:Date.now() - 5000, now:"Thinking", nows:{ "work-1":"Thinking" }, reviews:{} }) });
  assert.equal(progOf(ui).length, 0);
  const pollActivity = ui.ctx.pollActivity;
  assert.equal(typeof pollActivity, "function");
  await pollActivity();
  assert.equal(progOf(ui).length, 0, "nothing said yet, nothing drawn");
  const painted = [];
  const feed = ui.document.querySelector("#lpTasks");
  new ui.window.MutationObserver(() => painted.push(1)).observe(feed, { childList:true, subtree:true, characterData:true });
  batch = { rows:[{ i:1, at:Date.now() - 1000, kind:"say", step:"work-1", seq:2, text:"The markup is rewritten; next is the stylesheet." }], seq:2 };
  await pollActivity();
  assert.equal(words(progOf(ui)[0]), "The markup is rewritten; next is the stylesheet.", "a new sentence reaches the page at the next activity poll");
  const html = feed.innerHTML;
  batch = { rows:[{ i:2, at:Date.now(), kind:"tool", step:"work-1", seq:3, verb:"Ran", target:"ls", state:"done" }], seq:3 };
  await pollActivity();
  assert.equal(feed.innerHTML, html, "a tool row that changes no words redraws nothing");
});

test("a shared page with no activity to read draws no empty gap and breaks nothing", () => {
  const ui = loadLineUi({ line:flowLine(), rows:[], withLive:false });
  assert.equal(progOf(ui).length, 0);
  assert.ok(ui.document.querySelector("#lpTasks .wf-step-row.is-live"), "the running step is still drawn");
  const noLive = loadLineUi({ line:plainLine(), rows:[START, tool("Edited", "/a/b/c.css")], withLive:false });
  assert.equal(progOf(noLive).length, 0, "without live.js there are no plain tool words, and no error");
});

test("a long run of commands with nothing to say, or one very long word, costs next to nothing", () => {
  const rows = [START, tool("Read", "/a/b/early.js"), ...Array.from({ length:3000 }, (_, n) => tool("Ran", `custom${n} --flag value`))];
  const ui = loadLineUi({ line:plainLine(), rows });
  assert.equal(progOf(ui).length, 0, "tool rows contribute no prose");
  vm.runInContext("globalThis.__asked = 0; liveKind = (orig => row => { globalThis.__asked++; return orig(row); })(liveKind);", ui.ctx);
  ui.activity.prog.clear();
  const station = ui.line.stations.find(s => s.id === "work-1");
  assert.equal(ui.ctx.lnProgressOf(ui.proj, ui.line, station), "");
  assert.equal(ui.ctx.__asked, 0, "tool descriptions are never read");
  const again = ui.ctx.__asked;
  ui.ctx.lnProgressOf(ui.proj, ui.line, station);
  assert.equal(ui.ctx.__asked, again, "the same rows are not worked out again");

  const t0 = Date.now();
  const word = loadLineUi({ line:plainLine(), rows:[START, say(`${"a/b".repeat(4000)} fixed`), say("x".repeat(20000))] });
  assert.equal(progOf(word).length, 0, "a wall of one word is not progress");
  assert.ok(Date.now() - t0 < 3000, "and it is not weighed slowly");
});
