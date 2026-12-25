// Query handlers are read-only. They do not receive the Task store, agent launcher or command handlers.
import { defineModule } from "../../packages/kernel/kernel.mjs";
import LINE_STATUS from "../../packages/shared/line-status.js";

const ALL = ["http", "mcp", "cli", "ui", "plugin"], NAME = { type:"string", minLength:1, maxLength:200 };
const STATES = { working:"working", wait:"needs-you", todo:"not-started", review:"to-review", error:"stopped" };
// A Task whose only Ask is still not sent waits for nobody's answer: it has not started.
const waitsToStart = line => (line.unsent ?? line.stations.some(one => one.unsent)) && !line.stations.some(LINE_STATUS.isWork), stateOf = line => waitsToStart(line) ? "not-started" : STATES[LINE_STATUS.shownState(line)] || "finished";
const shown = line => {
  const work = [...line.stations].reverse().find(LINE_STATUS.isWork);
  return { task:line.id, code:line.code || "", title:line.title, state:stateOf(line), agent:line.runAgent || work?.agent || "", ...(line.why ? { why:line.why } : {}), branch:line.branch || "", updatedAt:new Date(line.lastActivityAt || line.statusAt || line.createdAt || 0).toISOString() };
};

export default defineModule({
  id:"project-queries", title:"Project and Task queries", needs:["projectQueries"],
  setup({ services:{ projectQueries:queries }, capability }) {
    const add = (id, title, description, required, properties, run) =>
      capability({ id, title, description, effect:"read", scopes:["projects:read"], doors:ALL, input:{ type:"object", required, properties, additionalProperties:false }, run });
    add("projects.list", "List projects", "The projects on this computer, with how many Tasks wait for the person, are being worked on, or are to review.", [], { archived:{ type:"boolean", default:false, description:"Also the archived ones." } }, async ({ archived }) => {
      const projects = [];
      for (const project of await queries.projects(archived)) {
        const one = await queries.summary(project.id), tasks = {};
        for (const line of [...one.lines, ...one.backlog, ...one.landed]) { const state = waitsToStart(line) ? "not-started" : STATES[line.shown]; if (state) tasks[state] = (tasks[state] || 0) + 1; }
        projects.push({ project:project.id, name:project.name, folder:project.docsPath, code:project.codePaths?.[0] || "", ...(project.archived ? { archived:true } : {}), ...(one.missing ? { missing:true } : {}), tasks });
      }
      return { projects };
    });
    add("tasks.list", "List Tasks", "The Tasks of one project, the one that changed last first.", ["project"], { project:NAME, state:{ enum:["needs-you", "working", "to-review", "not-started", "stopped", "finished"] }, limit:{ type:"integer", minimum:1, maximum:500, default:50 } }, async ({ project:id, state, limit }) => {
      const project = await queries.list(id), all = project.lines.map(shown).filter(one => !state || one.state === state).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return { project:project.id, name:project.name, total:all.length, tasks:all.slice(0, limit) };
    });
    add("tasks.get", "Read a Task", "One Task: what was asked, what each agent did, its newest result in full, and any open question.", ["project", "task"], { project:NAME, task:NAME }, async ({ project:id, task }) => {
      const project = await queries.task(id, task), line = project.line;
      return {
        project:project.id, ...shown(line), questions:(line.questions || []).map(one => ({ text:one.text, options:(one.options || []).map(option => option.text || option.label || String(option)) })),
        steps:line.stations.map(one => ({ id:one.id, kind:one.kind, ...(one.agent ? { agent:one.agent } : {}), state:one.unsent ? "not-sent" : one.state, text:String(one.text || one.out || "").slice(0, 4000) })),
        ...(project.result !== undefined ? { result:project.result } : {}),
      };
    });
  },
});
