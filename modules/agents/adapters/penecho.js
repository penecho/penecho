"use strict";
const { electronNodeEnv } = require("./cli.js");
const os = require("node:os");
const path = require("node:path");
const Memory = require("../../projects/memory.js");
const PENECHO_RUNNER = path.join(__dirname, "..", "penecho-runner.mjs");
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|^PENECHO_ORCH/i;

// PenEcho's own agent, which needs nothing installed. It is here once this computer is signed in to PenEcho Cloud, whose models are paid with credits.
// It comes last, so an agent you installed yourself stays the first choice.
module.exports = {
  name:"PenEcho", mono:"Pe", color:"#2563eb", role:"Build", builtIn:true,
  resolve(env, paths = {}) {
    const source = paths.penecho;
    if (!source?.ready()) return null;
    const state = paths.stateDir || path.join(paths.home || env.HOME || env.USERPROFILE || os.homedir(), ".penecho");
    // Inside the desktop app, the program that runs PenEcho is the app itself, told to act as Node.
    return { command:process.execPath, prefixArgs:[PENECHO_RUNNER], source, sessions:path.join(state, "project-lines", "penecho-sessions"), ...electronNodeEnv() };
  },
  // It prints what Claude Code prints and reads its words the same way, so the thread, words said while it works and Stop need nothing of their own.
  // Its files are kept to the folders named here and its commands to the list unattended Claude runs get, plus the project's memory command.
  // The model is reached through PenEcho's own proxy with a secret made for this run. No key and no account token is handed over:
  // whatever in PenEcho's own environment is named like one is blanked for it, the first AI connection's key among them.
  command(launch, { workdir, docs, also = [], gitDir = "", resume, exactResume, instructions, model, effort, env = process.env }) {
    const run = launch.source.open({ pick:model, effort });
    if (!run) return null;
    const blank = Object.fromEntries(Object.keys(env).filter(name => SECRET_NAME.test(name)).map(name => [name, ""]));
    const folders = [...(docs ? ["--docs", docs] : []), ...also.flatMap(folder => ["--add-dir", folder]), ...(gitDir ? ["--git-dir", gitDir] : [])];
    const memoryCommand = docs ? (process.platform === "win32" ? `sh '${path.join(docs, ".penecho", "memory").replaceAll("\\", "/").replaceAll("'", `'\\''`)}'` : Memory.commandFor(docs)) : "";
    return { command:launch.command, args:[...launch.prefixArgs, ...(resume ? ["--resume", resume] : []), ...(exactResume ? ["--require-session"] : []), "--sessions", launch.sessions, ...folders, ...(memoryCommand ? ["--allow-command", memoryCommand] : []), ...(instructions ? ["--instructions", instructions] : [])],
      cwd:workdir, stdin:true, input:"stream-json", ownInstructions:true, steerMode:"live", proxyRun:run.id, env:{ ...blank, ...launch.env, PENECHO_MODEL_PROXY_URL:run.url, PENECHO_MODEL_PROXY_SECRET:run.secret, ...(run.endpointFile ? { PENECHO_MODEL_PROXY_ENDPOINT:run.endpointFile } : {}), ...(run.proxyToken ? { PENECHO_MODEL_PROXY_TOKEN:run.proxyToken } : {}), ...(run.instanceId ? { PENECHO_MODEL_PROXY_INSTANCE:run.instanceId } : {}) } };
  },
  choose(launch, { model, effort, env = process.env } = {}) {
    const run = launch.source.open({ pick:model, effort:effort || "low" });
    if (!run) return null;
    const blank = Object.fromEntries(Object.keys(env).filter(name => SECRET_NAME.test(name)).map(name => [name, ""]));
    return { command:launch.command, args:[...launch.prefixArgs, "--no-tools"], stdin:true, input:"stream-json", json:true, keeps:true, earlyExitOnResult:true, proxyRun:run.id, env:{ ...blank, ...launch.env, PENECHO_MODEL_PROXY_URL:run.url, PENECHO_MODEL_PROXY_SECRET:run.secret, ...(run.endpointFile ? { PENECHO_MODEL_PROXY_ENDPOINT:run.endpointFile } : {}), ...(run.proxyToken ? { PENECHO_MODEL_PROXY_TOKEN:run.proxyToken } : {}), ...(run.instanceId ? { PENECHO_MODEL_PROXY_INSTANCE:run.instanceId } : {}) } };
  },
};
