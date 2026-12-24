"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);

function loadSchedulesUi({ hosted = false, thisComputer = true, zh = false, list = [], cur = "p1", lines = [] } = {}) {
  const { window, document } = parseHTML("<!doctype html><html><body><div id='view'><div class='lp-dock'><form class='composer' data-comp='conv-p1-t1' data-on='step'><textarea class='cmp-input' id='cmp-conv-p1-t1'></textarea></form></div></div><div id='hmRoutines'></div></body></html>");
  const ACT = {};
  const S = {
    cur,
    thisComputer,
    route: { view: "line", line: "t1" },
    quickStart: false,
    newPage: false,
    shelfPage: "",
    railSchedules: null,
    projects: [
      { id: "p1", name: "Alpha", quickLines: false, readOnly: false },
      { id: "q1", name: "Quick Tasks", quickLines: true, readOnly: false },
    ],
    data: {
      p1: { id: "p1", name: "Alpha", readOnly: false, lines },
      q1: { id: "q1", name: "Quick Tasks", quickLines: true, readOnly: false, lines: [] },
    },
    comp: {},
  };
  const calls = [];
  const toasts = [];
  let remembered = 0;
  let synced = 0;
  let rendered = 0;
  const context = {
    window,
    document,
    globalThis: null,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    URL,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    HOSTED: hosted ? { read: false } : undefined,
    ACT,
    S,
    $: (sel, root = document) => root.querySelector(sel),
    $$: (sel, root = document) => [...root.querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic: name => `<svg data-ic="${name}"></svg>`,
    project: id => S.data[id || S.cur] || null,
    allLines: p => p?.lines || [],
    lineById: (p, id) => (p?.lines || []).find(l => l.id === id || l.slug === id) || null,
    comp: key => (S.comp[key] ||= { text: "", files: [], refers: [], flags: {}, cmd: null }),
    syncComposer: () => { synced++; },
    rememberBoxes: () => { remembered++; },
    render: () => { rendered++; },
    renderRail: () => {},
    toast: msg => toasts.push(msg),
    linesIsZh: () => zh,
    lineWorking: l => Boolean(l?.running || l?.status === "working"),
    canReview: s => Boolean(s && s.kind === "work" && (s.state === "done" || (s.state === "off" && s.off === "stopped"))),
    api: async (url, opts = {}) => { calls.push({ url, opts }); return { schedules: list, canRun: true }; },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    console,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("schedules.js"), context, { filename: "schedules.js" });
  if (list.length) {
    vm.runInContext(`SCH.list = ${JSON.stringify(list)}; SCH.loaded = true; SCH.canRun = true;`, context);
  }
  return { context, document, S, ACT, calls, toasts, getRemembered: () => remembered, getSynced: () => synced, getRendered: () => rendered };
}

test("canSaveAsRoutine and saveAsRoutineButtonHTML follow visibility rules and switch to Update routine from Task", () => {
  const finished = {
    id: "t1", slug: "t1", status: "done", archived: false, closed: false, running: false,
    stations: [{ id: "a1", kind: "ask", text: "Find bugs" }, { id: "w1", kind: "work", state: "done", reviewed: false }],
  };
  const ui = loadSchedulesUi({ lines: [finished] });
  const p = ui.S.data.p1;

  assert.equal(ui.context.canSaveAsRoutine(p, finished), true);
  assert.match(ui.context.saveAsRoutineButtonHTML(p, finished), /Create routine from Task/);
  assert.match(ui.context.saveAsRoutineButtonHTML(p, finished), /data-act="save-as-routine"/);

  // Hidden when working, archived, readOnly, Subtask, or no finished run.
  assert.equal(ui.context.canSaveAsRoutine(p, { ...finished, running: true }), false);
  assert.equal(ui.context.canSaveAsRoutine(p, { ...finished, archived: true }), false);
  assert.equal(ui.context.canSaveAsRoutine(p, { ...finished, orchestratedBy: "PE-1" }), false);
  assert.equal(ui.context.canSaveAsRoutine(p, { ...finished, workflow: { state: "running" } }), false);
  assert.equal(ui.context.canSaveAsRoutine({ ...p, readOnly: true }, finished), false);
  assert.equal(ui.context.canSaveAsRoutine(p, { ...finished, stations: [{ id: "a1", kind: "ask", text: "Hi" }] }), false);

  // Switches to Update routine from Task when the Task came from an active Routine or already made one.
  const fromRoutine = { ...finished, schedule: { id: "sch_abc", name: "Bug sweep", label: "Manual", off: false } };
  assert.match(ui.context.saveAsRoutineButtonHTML(p, fromRoutine), /Update routine from Task/);
  const madeRoutine = { ...finished, schedulesMade: [{ id: "sch_xyz", name: "Code review", label: "Weekdays 09:00", step: "w1" }] };
  assert.match(ui.context.saveAsRoutineButtonHTML(p, madeRoutine), /Update routine from Task/);
  // Turned-off routine falls back to Create routine from Task.
  const offRoutine = { ...finished, schedule: { id: "sch_old", name: "Old", label: "Manual", off: true } };
  assert.match(ui.context.saveAsRoutineButtonHTML(p, offRoutine), /Create routine from Task/);
});

test("clicking save-as-routine fills the composer with editable fields, defaults, grill-if-needed guidance, and selects the trigger", () => {
  const finished = {
    id: "t1", slug: "t1", status: "done",
    stations: [{ id: "a1", kind: "ask", text: "Find bugs" }, { id: "w1", kind: "work", state: "done", reviewed: false }],
  };
  const ui = loadSchedulesUi({ lines: [finished] });
  const ta = ui.document.getElementById("cmp-conv-p1-t1");
  let sel = null;
  ta.focus = () => {};
  ta.setSelectionRange = (start, end) => { sel = { start, end, text: ta.value.slice(start, end) }; };

  ui.ACT["save-as-routine"]({ dataset: { line: "t1" } });

  assert.match(ta.value, /Create a reusable Routine from this Task/);
  assert.match(ta.value, /clarifying questions|Ask brief/i, "prompt contains grill-if-needed instruction");
  assert.match(ta.value, /^Trigger: Manual/m);
  assert.match(ta.value, /^Scope: Same as this Task/m);
  assert.match(ta.value, /^Extra rules: None/m);
  assert.equal(ui.S.comp["conv-p1-t1"].text, ta.value);
  assert.equal(sel?.text, "Manual", "selects Manual for quick editing");
  assert.ok(ui.getSynced() >= 1 && ui.getRemembered() >= 1);

  // Clicking again does not duplicate the prompt.
  const firstText = ta.value;
  ui.ACT["save-as-routine"]({ dataset: { line: "t1" } });
  assert.equal(ta.value, firstText);

  // Preserves user's pre-typed draft inside Extra rules.
  ui.S.comp["conv-p1-t1"].text = "Only check src/server";
  ta.value = "Only check src/server";
  ui.ACT["save-as-routine"]({ dataset: { line: "t1" } });
  assert.match(ta.value, /^Extra rules: Only check src\/server/m);
});

test("manual routine cards show Run now + Open (no Pause), Project Home renders one-click routine triggers, New does not", () => {
  const list = [
    { id: "sch_1", name: "Bug sweep", shown: "Bug sweep", named: true, label: "Manual", when: { every: "manual" }, manual: true, project: "p1", paused: false, ended: false, runs: [] },
    { id: "sch_2", name: "Morning review", shown: "Morning review", named: true, label: "Weekdays 09:00", when: { every: "weekdays", time: "09:00" }, manual: false, project: "p1", paused: false, ended: false, runs: [] },
    { id: "sch_3", name: "Paused job", shown: "Paused job", named: true, label: "Every day 08:00", when: { every: "day", time: "08:00" }, manual: false, project: "p1", paused: true, ended: false, runs: [] },
  ];
  const ui = loadSchedulesUi({ list });

  // Inline card for manual routine shows Run now + Open, never Pause.
  const line = {
    schedulesMade: [
      { id: "sch_1", name: "Bug sweep", shown: "Bug sweep", label: "Manual", manual: true, paused: false, project: "p1", step: "w1" },
      { id: "sch_2", name: "Morning review", shown: "Morning review", label: "Weekdays 09:00", manual: false, paused: false, project: "p1", step: "w2" },
    ],
  };
  const manualCard = ui.context.schedulesMadeHTML(line, "w1");
  assert.match(manualCard, /data-act="sch-run"/);
  assert.match(manualCard, /Run now/);
  assert.doesNotMatch(manualCard, /data-act="sch-pause"/);

  const timedCard = ui.context.schedulesMadeHTML(line, "w2");
  assert.match(timedCard, /data-act="sch-pause"/);

  // Detail view for manual routine hides Pause button; New/Edit sheet supports manual cadence.
  const detail = ui.context.scheduleDetailHTML(list[0]);
  assert.doesNotMatch(detail, /data-act="sch-pause"/);
  assert.match(detail, /data-act="sch-run"/);
  const sheet = ui.context.scheduleSheetHTML(ui.context.scheduleSheetDraft({ schedule: list[0] }));
  assert.match(sheet, /<option value="manual" selected>/);
  assert.equal(ui.context.scheduleCadenceFieldsHTML({ cadence: "manual" }), "");
  assert.deepEqual(JSON.parse(JSON.stringify(ui.context.scheduleWhenFromDraft({ cadence: "manual" }))), { every: "manual" });

  // Project Home surfaces active routines for the project (skipping paused ones); New (#start) does not.
  const homeHtml = ui.context.homeRoutinesHTML(ui.S.data.p1);
  assert.match(homeHtml, /Bug sweep/);
  assert.match(homeHtml, /Morning review/);
  assert.doesNotMatch(homeHtml, /Paused job/);
  assert.match(homeHtml, /data-act="sch-run" data-sch="sch_1"/);

  ui.context.paintRoutineShortcuts();
  assert.match(ui.document.getElementById("hmRoutines").innerHTML, /Bug sweep/);
  assert.equal(typeof ui.context.qsRoutinesHTML, "undefined");
  assert.doesNotMatch(read("quick-line.js"), /qsRoutines|qs-routines/);
});

test("Create routine from Task lives in the header More menu (inHeader) and fills the composer when clicked", () => {
  const finished = {
    id: "t1", slug: "t1", status: "done", archived: false, closed: false, running: false,
    stations: [{ id: "a1", kind: "ask", text: "Find bugs" }, { id: "w1", kind: "work", state: "done", reviewed: false }],
  };
  const ui = loadSchedulesUi({ lines: [finished] });
  const p = ui.S.data.p1;

  const headerItems = ui.context.scheduleMenuItems(p, finished, { inHeader: true });
  assert.deepEqual(Array.from(headerItems, i => i.label), ["Create routine from Task"]);
  assert.equal(headerItems[0].cls, "is-featured");
  assert.match(headerItems[0].note, /manual or timed routine/i);
  headerItems[0].fn();
  assert.match(ui.document.getElementById("cmp-conv-p1-t1").value, /Create a reusable Routine from this Task/);

  const railItems = ui.context.scheduleMenuItems(p, finished, { inHeader: false });
  assert.deepEqual(Array.from(railItems, i => i.label), ["Create routine from Task", "New routine…"]);

  const fromRoutine = { ...finished, schedule: { id: "sch_abc", name: "Bug sweep", label: "Manual", off: false } };
  assert.deepEqual(Array.from(ui.context.scheduleMenuItems(p, fromRoutine, { inHeader: true }), i => i.label), ["Update routine from Task"]);

  assert.doesNotMatch(read("schedules.css"), /qs-routines/);
});

test("openMenu supports quick-toggle tiles, headerless groups, and 2D arrow navigation for task-more-menu", () => {
  const { window, document } = parseHTML("<!doctype html><html><body><button id='more' aria-expanded='false'>More</button></body></html>");
  const anchor = document.getElementById("more");
  const anchorRect = { left: 800, right: 860, top: 10, bottom: 40, width: 60, height: 30 };
  anchor.getBoundingClientRect = () => anchorRect;
  anchor.getClientRects = () => [anchorRect];
  const origCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = origCreate(tag);
    el.getBoundingClientRect = () => ({ left: 0, right: 276, top: 0, bottom: 360, width: 276, height: 360 });
    return el;
  };
  const context = {
    window,
    document,
    globalThis: null,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    Element: window.Element,
    Math,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Set,
    Map,
    Error,
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280,
    innerHeight: 800,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ zoom: "1" }),
    performance: { now: () => 0 },
    console,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("core.js"), context, { filename: "core.js" });

  let clicked = "";
  context.openMenu(anchor, [
    {
      tiles: [
        { label: "Pin", icon: "pin", checked: false, fn: () => { clicked = "pin"; } },
        { label: "Brief", icon: "doc", checked: true, fn: () => { clicked = "brief"; } },
      ],
      ariaLabel: "Quick controls",
    },
    {
      group: "Routine",
      quietHead: true,
      items: [
        { label: "Create routine from Task", note: "Reuse as a manual or timed routine", icon: "schedule", cls: "is-featured", fn: () => { clicked = "routine"; } },
      ],
    },
    {
      group: "Archive and delete",
      quietHead: true,
      items: [
        { label: "Delete", icon: "trash", cls: "is-danger", fn: () => { clicked = "delete"; } },
      ],
    },
  ], { align: "right", className: "task-more-menu" });

  const menu = document.getElementById("menu");
  assert.ok(menu && menu.classList.contains("task-more-menu"));
  assert.equal(anchor.getAttribute("aria-expanded"), "true");
  const tiles = [...menu.querySelectorAll(".menu-tile")];
  assert.equal(tiles.length, 2);
  assert.equal(tiles[0].getAttribute("role"), "menuitemcheckbox");
  assert.equal(tiles[0].getAttribute("aria-checked"), "false");
  assert.equal(tiles[1].getAttribute("aria-checked"), "true");
  assert.ok(tiles[1].classList.contains("on"));

  // Headerless groups omit redundant .menu-head while preserving role="group" + aria-label.
  assert.equal(menu.querySelectorAll(".menu-head").length, 0);
  const groups = [...menu.querySelectorAll('[role="group"]')];
  assert.deepEqual(groups.map(g => g.getAttribute("aria-label")), ["Quick controls", "Routine", "Archive and delete"]);

  // Featured & danger classes applied.
  assert.ok(menu.querySelector("button.is-featured"));
  assert.ok(menu.querySelector("button.is-danger"));

  // 2D keyboard navigation: ArrowRight moves across tiles, ArrowDown jumps to first body row.
  const focused = [];
  for (const btn of menu.querySelectorAll("button[data-i]")) {
    btn.focus = () => {
      Object.defineProperty(document, "activeElement", { value: btn, configurable: true });
      focused.push(btn.textContent.trim());
    };
  }
  const fireKey = key => {
    const ev = new window.Event("keydown", { bubbles: true, cancelable: true });
    ev.key = key;
    menu.dispatchEvent(ev);
  };
  tiles[0].focus();
  fireKey("ArrowRight");
  assert.equal(document.activeElement, tiles[1]);
  fireKey("ArrowDown");
  assert.ok(document.activeElement.classList.contains("is-featured"));
  fireKey("ArrowUp");
  assert.equal(document.activeElement, tiles[0]);

  // Clicking an item closes menu and invokes handler.
  menu.querySelector("button.is-featured").click();
  assert.equal(clicked, "routine");
  assert.equal(document.getElementById("menu"), null);
  assert.equal(anchor.getAttribute("aria-expanded"), "false");

  const lineCss = read("line.css");
  const darkCss = read("dark.css");
  assert.match(lineCss, /\.menu\.task-more-menu\s*\{/);
  assert.match(lineCss, /\.menu\.task-more-menu \.menu-tiles\s*\{/);
  assert.match(lineCss, /\.menu\.task-more-menu button\.is-danger\s*\{/);
  assert.match(darkCss, /:root\[data-mode="dark"\] \.menu\.task-more-menu\s*\{/);
});
