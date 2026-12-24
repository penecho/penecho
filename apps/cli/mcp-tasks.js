"use strict";
// penecho mcp tasks: projects, Tasks, Canvases and what plugins add, as MCP tools over a pipe. An agent program starts it, for
// example `claude mcp add penecho-tasks -- penecho mcp tasks`. It is a list of its own, so nobody's agent reads more words than asked for.
const readline = require("node:readline");
const { callCapability, listCapabilities, runningServer } = require("./server-call.js");
const { version } = require("../../package.json");

async function serveTasks(argv = [], { input = process.stdin, output = process.stdout } = {}) {
  const at = argv.indexOf("--port"), port = at < 0 ? null : argv[at + 1], { answerMcp, asMcpTool, toolName } = await import("../../packages/kernel/index.mjs");
  const list = async () => (await listCapabilities(runningServer(port), "mcp"));
  const tools = {
    name:"penecho-tasks", version, list:async () => (await list()).map(asMcpTool),
    async call(name, args) {
      try {
        const one = (await list()).find(item => toolName(item.id) === name);
        if (!one) return { isError:true, content:[{ type:"text", text:`There is no tool "${name}".` }] };
        const result = await callCapability(runningServer(port), one.id, args, "mcp");
        return { content:[{ type:"text", text:JSON.stringify(result) }], ...(result && typeof result === "object" && !Array.isArray(result) ? { structuredContent:result } : {}) };
      } catch (error) { return { isError:true, content:[{ type:"text", text:error.message }] }; }
    },
  };
  for await (const line of readline.createInterface({ input, crlfDelay:Infinity })) {
    if (!line.trim()) continue;
    let message = null; try { message = JSON.parse(line); } catch { /* Answered as a wrong request. */ }
    void answerMcp(message, tools).then(answer => { if (answer) output.write(`${JSON.stringify(answer)}\n`); });
  }
  return 0;
}

module.exports = { serveTasks };
