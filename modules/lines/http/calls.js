"use strict";
// What agents call while they work: a schedule, a challenger, a skill, a workflow.
const L = require("../../projects/layout.js");
const { failure } = require("../../projects/store.js");
const F = require("../../projects/format.js");
const { QUICK:SCHEDULE_QUICK } = require("../../schedules/schedules.js");
const WorkflowTalk = require("../../workflows/workflow-talk.js");

function addCalls(door) {
  // "Schedule…" on a Line: the schedule continues that Line, which says so in its front matter.
  function tagScheduleLine(s) {
    const project = s.project === SCHEDULE_QUICK ? door.store.quickLines({ create:false }) : door.store.get(s.project);
    if (!project || !door.service.isLine(project, s.line)) return;
    const rel = L.linePath(s.line), entry = door.store.readText(project, rel);
    door.store.writeText(project, rel, F.setFront(entry.text, { schedule:s.id, "schedule name":s.name || null }), { baseHash:entry.hash });
    door.service.sync(project);
  }
  // What an agent's run may do with schedules. One made in a Line shows there as a card; a scheduled run cannot make more schedules.
  async function scheduleCall(projectId, slug, body) {
    const project = door.store.get(projectId);
    if (!project || !door.service.isLine(project, slug)) throw failure("NOT_FOUND", "This run's Task is not here any more.", 404);
    const doc = F.parseLine(door.service.readDoc(project, slug)), what = String(body.do || "help");
    const brief = s => { const v = door.schedules.view(s, { withRuns:false }); return { id:v.id, name:v.shown, when:v.label, manual:v.manual, project:v.projectName, paused:v.paused, next:v.next ? new Date(v.next).toISOString() : "", mode:v.mode }; };
    const full = s => { const v = door.schedules.view(s, { withRuns:false }); return { ...brief(s), whenRule:v.when, projectId:v.project, instructions:v.instructions, preset:v.preset, presetName:v.presetName, browser:v.browser, notify:v.notify, cap:v.cap, monthCap:v.monthCap, line:v.line }; };
    if (what === "help") return { calls:{ list:"{}", get:"{ id }", create:"{ instructions, when, name?, project?: \"this\"|\"quick-lines\"|<project id>, preset?, browser?, mode?: \"new\"|\"continue\", cap?, monthCap?, notify?: \"all\"|\"needs\"|\"quiet\" }", update:"{ id, instructions?, name?, when?, project?, preset?, browser?, mode?, notify?, paused? }", pause:"{ id }", resume:"{ id }", run:"{ id }" },
      when:["{\"every\":\"manual\"}", "{\"every\":\"hour\",\"minute\":15}", "{\"every\":\"day\",\"time\":\"08:30\"}", "{\"every\":\"weekdays\",\"time\":\"08:30\"}", "{\"every\":\"weekly\",\"days\":[1,4],\"time\":\"18:15\"}", "{\"every\":\"interval\",\"minutes\":90}", "{\"every\":\"once\",\"at\":\"2026-12-05T09:00\"}"] };
    if (what === "list") return { schedules:door.schedules.all().map(brief) };
    if (what === "create") {
      const step = [...doc.steps].reverse().find(s => F.AGENT_LIKE(s) && !s.done)?.id || "";
      if (step && door.service.scheduledSteps.has(`${door.service.key(project, slug)}:${step}`)) throw failure("SCHEDULED_RUN", "A scheduled run cannot make schedules. Suggest it to the person instead.", 403);
      const where = !body.project || body.project === "this" ? (project.quickLines ? SCHEDULE_QUICK : project.id) : String(body.project);
      const made = door.schedules.create({ ...body, project:where, line:"" }, { createdBy:{ project:project.id, slug, title:F.shownTitle(doc) || doc.title || slug, step } });
      door.service.sync(project);
      const isManual = made.when?.every === "manual";
      return { schedule:brief(made), shown:isManual ? "A card for it shows in this Task, where the person can run or open it." : "A card for it shows in this Task, where the person can open or pause it." };
    }
    const s = door.schedules.get(String(body.id || ""));
    if (!s) throw failure("NOT_FOUND", "No schedule has that id. Call list.", 404);
    if (what === "get") return { schedule:full(s) };
    if (what === "pause" || what === "resume") { door.schedules.update(s.id, { paused:what === "pause" }); door.service.changedState?.(); return { schedule:full(door.schedules.get(s.id)) }; }
    if (what === "update") {
      const patch = {};
      for (const key of ["instructions", "name", "when", "project", "preset", "browser", "mode", "notify", "paused"]) if (Object.hasOwn(body, key)) patch[key] = body[key];
      if (patch.project === "this") patch.project = project.quickLines ? SCHEDULE_QUICK : project.id;
      if (!Object.keys(patch).length) throw failure("EMPTY", "Say what to change: instructions, name, when, project, preset, browser, mode, notify or paused.", 400);
      const saved = door.schedules.update(s.id, patch);
      door.service.changedState?.();
      return { schedule:full(saved), shown:"The schedule is changed. Its next run uses it." };
    }
    if (what === "run" || what === "trigger") {
      if (doc.front.schedule === s.id) throw failure("SAME_SCHEDULE", "This run is that schedule's run already.", 409);
      return { schedule:brief(s), run:await door.schedules.trigger(s.id) };
    }
    throw failure("UNKNOWN", "Calls: help, list, get, create, update, pause, resume, run.", 400);
  }
  // The first line of a brief or a Skill's words, for a list that stays short.
  function firstLine(text) { return String(text || "").split("\n").map(line => line.trim()).find(Boolean)?.slice(0, 160) || ""; }
  function callLine(projectId, slug) {
    const project = door.store.get(projectId);
    if (!project || !door.service.isLine(project, slug)) throw failure("NOT_FOUND", "This run's Task is not here any more.", 404);
    return project;
  }
  // A scheduled run has nobody watching: it may read, but a change is left to the person.
  function unwatched(project, slug) {
    const doc = F.parseLine(door.service.readDoc(project, slug));
    const step = [...doc.steps].reverse().find(s => F.AGENT_LIKE(s) && !s.done)?.id || "";
    return Boolean(step && door.service.scheduledSteps.has(`${door.service.key(project, slug)}:${step}`));
  }
  // What an agent's run may do with Challengers (challengers.js). A card shows on the Challengers page; a scheduled run cannot change them.
  async function challengerCall(projectId, slug, body) {
    const project = callLine(projectId, slug), list = door.service.challengers;
    if (!list) throw failure("NO_CHALLENGERS", "Challengers run in PenEcho on a computer.", 409);
    const what = String(body.do || "help"), where = "Challengers show on the Challengers page, and in + → Challenger in every box.";
    const brief = c => ({ id:c.id, name:c.name, stage:c.stage || "check", sub:c.sub || "", kinds:c.kinds || ["any"], auto:c.auto !== false, applies:c.applies || "", brief:firstLine(c.brief), runs:c.runs || 0, found:c.found || 0, helped:c.helped || 0 });
    const find = value => list.get(value) || list.byName(value);
    if (what === "help") return { shown:where, calls:{ list:"{}", get:"{ id } or { name }", create:"{ name, brief, stage?, sub?, kinds?, auto?, applies?, runBy?, keywords? }", update:"{ id, name?, brief?, stage?, sub?, kinds?, auto?, applies?, runBy?, keywords? }", remove:"{ id }" } };
    if (what === "list") return { challengers:list.all().map(brief), shown:where };
    if (what === "get") {
      const c = find(body.id || body.name);
      if (!c) throw failure("NOT_FOUND", "No Challenger has that id or name. Call list.", 404);
      return { challenger:list.view(c), shown:where };
    }
    if (["create", "update", "remove"].includes(what) && unwatched(project, slug)) throw failure("SCHEDULED_RUN", "A scheduled run cannot change Challengers. Suggest it to the person instead.", 403);
    if (what === "create") {
      const made = list.create({ name:body.name, brief:body.brief, runBy:body.runBy, stage:body.stage, sub:body.sub, kinds:body.kinds, auto:body.auto, applies:body.applies, practice:body.practice, example:body.example, ...(body.keywords === undefined ? {} : { keywords:body.keywords }) });
      door.service.changedState?.();
      return { challenger:list.view(made), shown:"It shows on the Challengers page now, and in + → Challenger in every box." };
    }
    const c = find(body.id || body.name);
    if (!c) throw failure("NOT_FOUND", "No Challenger has that id or name. Call list.", 404);
    if (what === "update") {
      const patch = {};
      for (const key of ["name", "brief", "stage", "sub", "kinds", "auto", "applies", "practice", "example", "runBy", "keywords"]) if (Object.hasOwn(body, key)) patch[key] = body[key];
      if (!Object.keys(patch).length) throw failure("EMPTY", "Say what to change: name, brief, stage, kinds, auto, applies, runBy or keywords.", 400);
      const saved = list.update(c.id, patch);
      door.service.changedState?.();
      return { challenger:list.view(saved), shown:"The change shows on the Challengers page and in + → Challenger in every box." };
    }
    if (what === "remove") {
      list.remove(c.id);
      door.service.changedState?.();
      return { ok:true, shown:"It is gone from the Challengers page and from + → Challenger in every box." };
    }
    throw failure("UNKNOWN", "Calls: help, list, get, create, update, remove.", 400);
  }
  // What an agent's run may do with Skills (skills.js). Always-on Skills go to every new conversation; a scheduled run only reads.
  async function skillCall(projectId, slug, body) {
    const project = callLine(projectId, slug), list = door.service.skills;
    if (!list) throw failure("NO_SKILLS", "Skills work in PenEcho on a computer.", 409);
    const what = String(body.do || "help"), where = "Skills show on the Skills page, and in + → Skill in every box. Always-on ones go to every new conversation.";
    const brief = s => ({ id:s.id, name:s.name, stage:s.stage || "make", sub:s.sub || "", kinds:s.kinds || ["any"], auto:s.auto !== false, always:Boolean(s.always), applies:s.applies || "", text:firstLine(s.text), uses:s.uses || 0, helped:s.helped || 0 });
    const find = value => list.get(value) || list.byName(value);
    const shownFor = s => s.always ? "It shows on the Skills page now, and in + → Skill in every box. It is always on, so every new conversation gets it." : "It shows on the Skills page now, and in + → Skill in every box.";
    if (what === "help") return { shown:where, calls:{ list:"{}", get:"{ id } or { name }", create:"{ name, text, stage?, sub?, kinds?, auto?, applies?, always?, keywords? }", update:"{ id, name?, text?, stage?, sub?, kinds?, auto?, applies?, always?, keywords? }", remove:"{ id }" } };
    if (what === "list") return { skills:list.all().map(brief), shown:where };
    if (what === "get") {
      const s = find(body.id || body.name);
      if (!s) throw failure("NOT_FOUND", "No Skill has that id or name. Call list.", 404);
      return { skill:list.view(s), shown:where };
    }
    if (["create", "update", "remove"].includes(what) && unwatched(project, slug)) throw failure("SCHEDULED_RUN", "A scheduled run cannot change Skills. Suggest it to the person instead.", 403);
    if (what === "create") {
      const made = list.create({ name:body.name, text:body.text, stage:body.stage, sub:body.sub, kinds:body.kinds, auto:body.auto, applies:body.applies, practice:body.practice, example:body.example, ...(body.always === undefined ? {} : { always:body.always }), ...(body.keywords === undefined ? {} : { keywords:body.keywords }) });
      door.service.changedState?.();
      return { skill:list.view(made), shown:shownFor(made) };
    }
    const s = find(body.id || body.name);
    if (!s) throw failure("NOT_FOUND", "No Skill has that id or name. Call list.", 404);
    if (what === "update") {
      const patch = {};
      for (const key of ["name", "text", "stage", "sub", "kinds", "auto", "applies", "practice", "example", "always", "keywords"]) if (Object.hasOwn(body, key)) patch[key] = body[key];
      if (!Object.keys(patch).length) throw failure("EMPTY", "Say what to change: name, text, stage, kinds, auto, applies, always or keywords.", 400);
      const saved = list.update(s.id, patch);
      door.service.changedState?.();
      return { skill:list.view(saved), shown:saved.always ? "The change shows on the Skills page and in + → Skill in every box. It is always on, so every new conversation gets it." : "The change shows on the Skills page and in + → Skill in every box." };
    }
    if (what === "remove") {
      list.remove(s.id);
      door.service.changedState?.();
      return { ok:true, shown:"It is gone from the Skills page and from + → Skill in every box. It no longer goes to any conversation." };
    }
    throw failure("UNKNOWN", "Calls: help, list, get, create, update, remove.", 400);
  }
  // What an agent's run may do with Workflows (workflow-talk.js): the same validator as the Workflows page, and a change shows there at once.
  async function workflowCall(projectId, slug, body) {
    const project = callLine(projectId, slug), wf = door.service.workflows;
    const after = () => {
      for (const p of door.store.projects || []) { if (p?.docsPath) { try { wf.syncActiveForProject(p.docsPath); } catch { /* Best effort. */ } } }
      door.service.changedState?.();
    };
    return WorkflowTalk.call({ service:door.service, project, slug, body, unwatched:unwatched(project, slug), after });
  }
  Object.assign(door, { tagScheduleLine, scheduleCall, challengerCall, skillCall, workflowCall });
}

module.exports = { addCalls };
