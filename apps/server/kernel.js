"use strict";
// The kernel of the running PenEcho. main.js makes the long-lived parts; here they become services, and the modules add what
// PenEcho can do (capabilities), what happens in it (events) and its plugins. It starts after the server listens, so it never
// holds up the first page.
const path = require("node:path");
const { version } = require("../../package.json");
const { CLOUD_STATE_DIRECTORY, ROOT, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { isLoopbackAddress, tokensMatch } = require("../../packages/platform/instance-control.js");
const { app } = require("./app.js");
const { log } = require("./log.js");
const { browserRequestError, cloudBrowserRequestError, isThisComputer } = require("./access.js");

let starting = null, stopped = false;

// Who is asking. The command line, and an agent's MCP bridge it started, hold the token of this very server from a file only this
// person can read. Everything else must be a PenEcho page; one on another device decides nothing about plugins.
function identify(KernelError) {
  return req => {
    const token = req.headers["x-penecho-control-token"];
    if (token !== undefined) {
      if (!isLoopbackAddress(req.socket?.remoteAddress) || !tokensMatch(app.instanceControl.getToken(), token)) throw new KernelError("wrong_token", "That is not this PenEcho's token.", { status:401 });
      return { kind:"person", id:"this-computer", scopes:["*"], door:req.headers["x-penecho-door"] === "mcp" ? "mcp" : "cli" };
    }
    const error = req.method === "GET" || req.method === "HEAD" ? cloudBrowserRequestError(req) : browserRequestError(req);
    if (error) throw new KernelError("refresh", error, { status:403 });
    return { kind:"person", id:"page", door:"ui", scopes:isThisComputer(req) ? ["*"] : ["projects:*", "canvas:*", "agents:run", "plugins:use"] };
  };
}

function startKernel() {
  return starting ||= (async () => {
    const [{ KernelError, coreRoutes, createHttpDoor, createKernel }, { createTaskPorts }, ...parts] = await Promise.all([
      import("../../packages/kernel/index.mjs"), import("../../modules/lines/task-ports.mjs"),
      import("../../modules/projects/module.mjs"), import("../../modules/lines/module.mjs"), import("../../modules/agents/module.mjs"),
      import("../../modules/canvas/module.mjs"), import("../../modules/plugins/module.mjs"),
    ]);
    const told = level => (entry, words) => log({ type:`kernel-${level}`, ...(words ? { words } : {}), ...entry, ...(entry?.error instanceof Error ? { error:String(entry.error.message).slice(0, 500), code:entry.error.code } : {}) });
    const kernel = createKernel({
      name:"penecho", version, log:{ info:entry => log(entry), warn:told("warning"), error:told("error") },
      config:{ plugins:{ folder:path.join(STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, "plugins"), builtIn:path.join(ROOT, "plugins") } },
    });
    const { service, openFolders } = app.projectLines;
    const tasks = createTaskPorts({ service, open:openFolders });
    kernel.use({ id:"server", title:"The running server", provides:[...Object.keys(tasks), "drawing", "skills"], setup:() => ({ services:{
      ...tasks,
      drawing:Object.fromEntries(["draw", "look"].map(name => [name, async input => { await openFolders(); return app.drawRoutes[name](input); }])),
      skills:service.skills,
    } }) }, ...parts.map(one => one.default));
    for (const route of coreRoutes(kernel)) kernel.router.add({ ...route, owner:"kernel" });
    await kernel.start();
    if (stopped) await kernel.stop();
    return { kernel, handle:createHttpDoor(kernel, { identify:identify(KernelError), maxBody:12 * 1024 * 1024 }) };
  })();
}
async function stopKernel() {
  stopped = true;
  await (await starting?.catch(() => null))?.kernel.stop();
}

module.exports = { startKernel, stopKernel };
