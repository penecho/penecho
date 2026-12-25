"use strict";
// Talking a workflow into being (PE-1879). A Line that starts from "New workflow" or "Change with AI" is a talk: its agent interviews the
// person, then makes or changes the workflow through the call below (PENECHO_WORKFLOW_URL / PENECHO_WORKFLOW_PASS), which goes through the
// same validator as the Workflows page. Only these Lines are given the interview instructions (workflow-talk.md); every other Line pays
// nothing for it, and its agent reads about the call in agent-help.md only when it needs it.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../projects/format.js");
const Workflows = require("./workflows.js");

const TALK = "workflow talk", OF = "workflow of";
const FILE = path.join(__dirname, "workflow-talk.md");
// Largest body of a call: a workflow with its helper files may be 512 KB, with the JSON around it.
const BODY_LIMIT = 600 * 1024;
const PLACEHOLDERS = [
  /^describe what kind of request should use this workflow\.?$/i,
  /^requests better handled by another workflow or a plain (?:work|task)\.?$/i,
  /^one or two sentences for (?:people|the person)\.?$/i,
];

let text = null;
const instructions = () => (text ??= fs.readFileSync(FILE, "utf8").trim());
const isTalk = front => /^(?:yes|true)$/i.test(String(front?.[TALK] || ""));
const talkOf = front => String(front?.[OF] || "").trim();

// What the agent of a talk Line is told with each Work. A conversation that was told the whole text already gets a short reminder of it.
function says({ resumed = false, id = "", name = "" } = {}) {
  const about = id ? `This talk is about the workflow “${name || id}” (id ${id}): get it first and change that one; make no other.` : "";
  if (resumed) {
    return ["Workflow talk (still on): asking is the job in this Task. Ask one to three questions a round as <!-- penecho: ask=\"Question? | Option A | Option B\" --> tags; \"just make it\" ends the questions. When you know enough, show the plan in a few lines, save it with $PENECHO_WORKFLOW_URL (create; after that update the same workflow, never a second one), and say it is on. A refused save lists errors: fix them and send again.", about].filter(Boolean).join(" ");
  }
  return [instructions(), about].filter(Boolean).join("\n\n");
}

const failure = (code, message, status = 400, extra = null) => Object.assign(new Error(message), { code, status }, extra || {});
const clip = (value, n) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const brief = view => ({ id:view.id, format:view.format || 1, name:view.name, description:view.description, notFor:view.notFor, enabled:view.enabled, valid:view.valid, source:view.source, customised:Boolean(view.customised), steps:(view.chain || []).map(s => `${s.name} (${s.role === "second-opinion" ? "challenger" : s.role}${s.type === "review" ? ", check" : s.type === "grill" ? ", grill" : ""}${s.loopName ? `, loop: ${s.loopName}` : ""})`), ...(view.error ? { error:view.error } : {}) });

// Skills and Challengers a workflow may name, by id: the shared ones PenEcho ships, then the person's own.
function helpers(service) {
  const shared = Workflows.loadSharedHelpers(), about = x => clip(x.description || x.applies || x.text || x.brief, 110);
  const skills = new Map(), opinions = new Map();
  for (const [id, s] of shared.skills) skills.set(id, { id, name:s.name, about:about(s) });
  for (const [id, s] of shared.secondOpinions) opinions.set(id, { id, name:s.name, about:about(s) });
  for (const s of service.skills?.all?.() || []) if (s?.id && !skills.has(s.id)) skills.set(s.id, { id:s.id, name:s.name, about:about(s) });
  for (const c of service.challengers?.all?.() || []) if (c?.id && !opinions.has(c.id)) opinions.set(c.id, { id:c.id, name:c.name, about:about(c) });
  const challengers = [...opinions.values()];
  return { skills:[...skills.values()], challengers, secondOpinions:challengers };
}

// The files a call carries: workflow.md as `markdown`, helpers as `skills` / `challengers` maps (id → text), or any `files` the editor would save.
function filesOf(body, existing = []) {
  const files = [];
  const add = (file, value) => {
    if (typeof value !== "string" || !value.trim()) throw failure("BAD_FILES", `${file} must be text.`, 400);
    files.push({ path:file, text:value.endsWith("\n") ? value : `${value}\n` });
  };
  if (body.markdown !== undefined) add("workflow.md", body.markdown);
  const paths = new Set(existing.map(f => f.path));
  const challengers = new Map();
  for (const key of ["skills", "secondOpinions", "challengers"]) {
    const map = body[key];
    if (map === undefined) continue;
    if (!map || typeof map !== "object" || Array.isArray(map)) throw failure("BAD_FILES", `${key} is an object of id: text.`, 400);
    for (const [id, value] of Object.entries(map)) {
      if (key === "skills") add(`skills/${id}.md`, value);
      else challengers.set(id, { value, modern:key === "challengers" });
    }
  }
  for (const [id, { value, modern }] of challengers) {
    const preferred = `challengers/${id}.md`, legacy = `second-opinions/${id}.md`;
    const file = paths.has(preferred) || (modern && !paths.has(legacy)) ? preferred : legacy;
    add(file, value);
  }
  if (body.files !== undefined) {
    if (!Array.isArray(body.files)) throw failure("BAD_FILES", "files is a list of { path, text }.", 400);
    for (const f of body.files) {
      if (!f || typeof f.path !== "string" || typeof f.text !== "string") throw failure("BAD_FILES", "Each file needs a string path and text.", 400);
      files.push({ path:f.path, text:f.text });
    }
  }
  return files;
}
// What the validator cannot know: a description or "not for" that was never written, or a step with nothing to do.
function hollow(wf) {
  const errors = [];
  if (!wf) return errors;
  const add = (key, message) => errors.push({ path:"workflow.md", key, message });
  if (PLACEHOLDERS.some(re => re.test(wf.description))) add("description", "description is still the template's. Say what kind of request should pick this workflow, in the words a request would use.");
  else if (wf.description && wf.description.length < 25) add("description", "description is too short to choose by: say what kind of request this is for.");
  if (PLACEHOLDERS.some(re => re.test(wf.notFor))) add("not for", "not for is still the template's. Say what to use instead.");
  else if (wf.notFor && wf.notFor.length < 10) add("not for", "not for is too short: name what this workflow is not for.");
  if (PLACEHOLDERS.some(re => re.test(wf.summary))) add("summary", "Replace the line under the title (\u201cOne or two sentences for people.\u201d) with a real one, or remove it.");
  for (const step of wf.steps) {
    const hasPromptSource = Boolean(step.brief || step.skills.length);
    if (step.type !== "review" && !hasPromptSource) add(`steps.${step.id}.brief`, `Step "${step.id}" has no brief and no Skill: say what its agent does.`);
  }
  for (const blk of wf.blocks || []) {
    if (blk.kind === "loop" && !blk.steps?.some(s => s.type !== "review")) {
      add(`loops.${blk.id}`, `Loop "${blk.id}" should have at least one work step before its review step.`);
    }
  }
  return errors;
}
// Everything save() would check, and the hollow words, before anything is written: a refusal leaves nothing behind.
function check(wf, id, files) {
  const main = files.find(f => f.path === "workflow.md");
  if (!main) return [{ path:"workflow.md", key:"workflow.md", message:"workflow.md is required." }];
  const own = folder => new Map(files.filter(f => f.path.startsWith(`${folder}/`)).map(f => [path.posix.basename(f.path, ".md"), f.text]));
  const skillFiles = own("skills"), opinionFiles = Workflows.bundledChallengerFiles(files);
  const parsed = Workflows.parse(main.text, {
    expectedId:id,
    resolveSkill:sid => skillFiles.has(sid) ? Workflows.parseHelperFile(skillFiles.get(sid), { kind:"skill", expectedId:sid }) : wf.resolveHelper("", "skill", sid),
    resolveSecondOpinion:soid => opinionFiles.has(soid) ? Workflows.parseHelperFile(opinionFiles.get(soid), { kind:"second-opinion", expectedId:soid }) : wf.resolveHelper("", "second-opinion", soid),
  });
  return [...parsed.errors, ...hollow(parsed.workflow)];
}
const refuse = errors => failure("INVALID_WORKFLOW", errors[0].message, 400, { errors });

// What an agent's run may do with Workflows. `unwatched` is true for a scheduled run, which may read but not change.
// `after()` runs once a change is on disk: the active copies in every project's .penecho folder and the page's state follow.
function call({ service, project, slug, body, unwatched = false, after = () => {} }) {
  const wf = service.workflows;
  if (!wf) throw failure("NO_WORKFLOWS", "Workflows run in PenEcho on a computer.", 409);
  const what = String(body.do || "help"), where = "Workflows show on the Workflows page, and are offered to the agent of every new Ask while they are on.";
  if (what === "help") {
    return { shown:where, calls:{ list:"{} (workflows, with the Skills and Challengers you may name by id)", get:"{ id }", create:"{ markdown, skills?, challengers? }  markdown is the whole workflow.md; its id: names the workflow", update:"{ id, markdown?, skills?, challengers? }  what you send replaces that file; the others stay", remove:"{ id }" }, format:"The workflow.md format is in the instructions of the workflow talk." };
  }
  if (what === "list") return { workflows:wf.views().map(brief), ...helpers(service), roles:wf.roleNames(), shown:where };
  if (what === "get") {
    const id = String(body.id || "").trim(), view = wf.get(id) ? wf.detail(id).workflow : null;
    if (!view) throw failure("NOT_FOUND", `No workflow has the id "${id}". Call list.`, 404);
    return { workflow:{ ...brief(view), files:view.files }, shown:where };
  }
  if (!["create", "update", "remove"].includes(what)) throw failure("UNKNOWN", "Calls: help, list, get, create, update, remove.", 400);
  if (unwatched) throw failure("SCHEDULED_RUN", "A scheduled run cannot change Workflows. Suggest the change to the person instead.", 403);
  const mark = id => {
    if (!project || !slug) return;
    try { service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { [OF]:id })); } catch { /* The Line is gone: the workflow is saved all the same. */ }
  };
  if (what === "remove") {
    const id = String(body.id || "").trim();
    if (!wf.get(id)) throw failure("NOT_FOUND", `No workflow has the id "${id}". Call list.`, 404);
    wf.remove(id);
    after();
    return { ok:true, shown:"It is gone from the Workflows page." };
  }
  if (what === "create") {
    const sent = filesOf(body);
    const main = sent.find(f => f.path === "workflow.md");
    if (!main) throw failure("INVALID_WORKFLOW", "create needs markdown: the whole workflow.md.", 400, { errors:[{ path:"workflow.md", key:"workflow.md", message:"create needs markdown: the whole workflow.md." }] });
    const id = String(F.splitFront(main.text).front.id || "").trim();
    const have = id && wf.get(id);
    if (have) throw failure("EXISTS", `A workflow with the id "${id}" already exists (${have.source}). Use update to change it, or choose another id.`, 409, { errors:[{ path:"workflow.md", key:"id", message:`id "${id}" is taken.` }] });
    const errors = check(wf, id, sent);
    if (errors.length) throw refuse(errors);
    const saved = wf.save(id, { files:sent });
    wf.patch(id, { enabled:true });
    mark(id);
    after();
    return { workflow:brief(wf.views().find(v => v.id === id) || saved.workflow), shown:"It is saved and on. It shows on the Workflows page; this Task shows an Open button for it." };
  }
  // update: what is sent replaces that file; the files not sent stay as they are (a default workflow is customised, as the editor does).
  const id = String(body.id || "").trim(), current = wf.get(id) ? wf.detail(id).workflow : null;
  if (!current) throw failure("NOT_FOUND", `No workflow has the id "${id}". Call list.`, 404);
  const sent = filesOf(body, current.files);
  if (!sent.length) throw failure("EMPTY", "Say what to change: markdown, skills, challengers or files.", 400);
  const merged = new Map(current.files.map(f => [f.path, f]));
  for (const f of sent) merged.set(f.path, f);
  for (const gone of Array.isArray(body.remove) ? body.remove : []) merged.delete(String(gone));
  const files = [...merged.values()], main = merged.get("workflow.md");
  const errors = main ? check(wf, id, files) : [];
  if (errors.length) throw refuse(errors);
  const saved = wf.save(id, { files });
  mark(id);
  after();
  return { workflow:brief(wf.views().find(v => v.id === id) || saved.workflow), shown:current.enabled ? "The change is saved. Its next run uses it." : "The change is saved. This workflow is off: the person turns it on in Workflows." };
}

module.exports = { TALK, OF, BODY_LIMIT, instructions, isTalk, talkOf, says, call, helpers };
