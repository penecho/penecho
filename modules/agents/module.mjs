// Agent operations only receive run control. No access to the project store or provider secrets.
import { defineModule } from "../../packages/kernel/kernel.mjs";

const ALL = ["http", "mcp", "cli", "ui", "plugin"], NAME = { type:"string", minLength:1, maxLength:200 };

export default defineModule({
  id:"agent-runs", title:"Agent runs", needs:["runControl"],
  setup({ services:{ runControl }, capability }) {
    const add = (id, title, description, required, properties, run) =>
      capability({ id, title, description, effect:"write", scopes:["agents:run"], doors:ALL, input:{ type:"object", required, properties, additionalProperties:false }, run });
    add("tasks.run", "Send an Ask to an agent", "Starts an agent on an Ask that is not sent yet. This uses the person's account with that agent.", ["project", "task"], { project:NAME, task:NAME, ask:{ ...NAME, description:"Which Ask. Without it, the first that is not sent." }, agent:{ type:"string", maxLength:60, description:"claude, codex … Without it, the one the project or PenEcho would pick." } }, runControl.start);
    add("tasks.stop", "Stop a Task", "Stops the agents at work on a Task. What they did so far stays.", ["project", "task"], { project:NAME, task:NAME }, runControl.stop);
  },
});
