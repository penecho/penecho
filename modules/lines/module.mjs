// Task writes and lifecycle events. Run control has a separate permission and owner.
import { defineModule } from "../../packages/kernel/kernel.mjs";

const ALL = ["http", "mcp", "cli", "ui", "plugin"], NAME = { type:"string", minLength:1, maxLength:200 }, WORDS = { type:"string", minLength:1, maxLength:200_000 };
const about = { type:"object", required:["project", "task"], properties:{ project:NAME, projectName:{ type:"string" }, task:NAME, title:{ type:"string" }, work:{ type:"string" }, agent:{ type:"string" } } };
const event = (description, more = {}) => ({ visibility:"public", description, schema:{ ...about, properties:{ ...about.properties, ...more } } });

export default defineModule({
  id:"tasks", title:"Task commands", needs:["taskCommands", "taskEvents"],
  events:{
    "task.added":event("A Task was made."),
    "task.started":event("An agent began a Work."),
    "task.finished":event("A Work ended.", { result:{ enum:["done", "stopped"] }, minutes:{ type:"integer" }, summary:{ type:"string" }, why:{ type:"string" } }),
    "task.asked":event("An agent stopped to ask a person something.", { question:{ type:"string" } }),
  },
  setup({ services:{ taskCommands, taskEvents }, emit, capability }) {
    const add = (id, title, description, required, properties, run) =>
      capability({ id, title, description, effect:"write", scopes:["projects:write"], doors:ALL, input:{ type:"object", required, properties, additionalProperties:false }, run });
    add("tasks.add", "Add an Ask", "Writes an Ask into a project: on a Task, or on a new one. Nothing starts until somebody sends it (tasks.run, or the person in PenEcho).", ["project", "text"], { project:NAME, text:WORDS, title:{ type:"string", maxLength:120 }, task:{ ...NAME, description:"A Task that is already there. Without it a new one is made." } }, taskCommands.add);
    const stop = taskEvents.subscribe((name, payload) => emit(name, payload, { key:`${payload.project}/${payload.task}` }));
    return { stop };
  },
});
