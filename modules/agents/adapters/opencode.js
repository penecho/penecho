"use strict";
const { findCli, askAhead, versionIn, openCodeKey, acpSupport, offersAcp, acpKey, supportsAcp, atLeast, askLaunch } = require("./cli.js");
const os = require("node:os");
const { prepareAgentEnv } = require("../../../packages/providers/agent-env.js");
const { modelOf, parseOpenCodeCatalog, parseOpenCodeModels, parseOpenCodeDefault } = require("../agent-model.js");
// OpenCode 2 takes a model's reasoning level as provider/model#level, and its `run` stops at the older --variant, --dir and --pure with "Unrecognized flag".
// Its background service would also run a Work with the service's own environment, and go on with it after a stop, so a run has a private server.
// An update replaces the program under the same name, so what it said holds only for that file. A version that cannot be read is asked again, and is taken as 1.
const openCodeVersions = new Map();
function openCode2(launch, env, knownVersion = "") {
  const parsed = versionIn(knownVersion);
  if (parsed) return atLeast(parsed, "2.0.0");
  const key = openCodeKey(launch);
  if (!openCodeVersions.get(key)) {
    let text = "";
    try { text = askLaunch(launch, ["--version"], env); } catch { /* No answer, so it is taken as 1. */ }
    openCodeVersions.set(key, versionIn(text));
  }
  const version = openCodeVersions.get(key);
  return Boolean(version) && atLeast(version, "2.0.0");
}
// What `run` takes for the model, its level, the conversation and its own extras, in either version.
function openCodeRun(launch, env, { model, effort, resume, older, defaultModel = "" }) {
  if (!openCode2(launch, env)) return ["run", "--format", "json", ...older, ...(model ? ["--model", model] : []), ...(effort ? ["--variant", effort] : []), ...(resume ? ["--session", resume] : [])];
  const name = model || (effort ? defaultModel || modelOf("opencode", env)?.name || "" : "");
  if (effort && !name) throw Object.assign(Error("OpenCode 2 takes a reasoning level only together with a model. Pick a model too."), { code:"BAD_EFFORT", status:409 });
  return ["run", "--standalone", "--format", "json", ...(older.includes("--auto") ? ["--auto"] : []), ...(name ? ["--model", `${name}${effort ? `#${effort}` : ""}`] : []), ...(resume ? ["--session", resume] : [])];
}

module.exports = {
  reportsEfforts:true,
  needsDefaultModel:true,
  reset() { openCodeVersions.clear(); },
  name:"OpenCode", mono:"Oc", color:"#3f4754", role:"Build",
  cli:"opencode", envVar:"OPENCODE_CLI_PATH", install:process.platform === "win32" ? "npm install -g @opencode/cli" : "curl -fsSL https://opencode.ai/v2/install | bash", extraFolders:[".opencode/bin", ".local/bin", "AppData/Roaming/npm"],
  resolve(env) { return findCli(env, this.envVar, this.cli, this.extraFolders); },
  // Nobody is there to answer a permission prompt. Anything your own OpenCode settings deny stays denied.
  // OpenCode 2 exposes its active models and variants via `api --standalone get /api/model` (falling back to `models --standalone`),
  // and its default model via `api --standalone get /api/model/default`. OpenCode 1 uses `models --verbose`.
  async catalog(launch, { env, run, platform, version = "", includeDefault = false }) {
    const childEnv = prepareAgentEnv(env, { ...(launch.env || {}), OPENCODE_DISABLE_AUTOUPDATE:"1" }, { platform });
    const ask = args => run(launch.command, [...launch.prefixArgs, ...args], { env:childEnv, cwd:os.tmpdir(), timeout:20000, maxBuffer:16 * 1024 * 1024 });
    const v2 = openCode2(launch, env, version);
    let parsed = null, usedV2Api = false;
    const askV2 = async () => {
      const apiRes = await ask(["api", "--standalone", "get", "/api/model"]);
      if (apiRes?.status === 0) {
        parsed = parseOpenCodeCatalog(apiRes.stdout);
        if (parsed) usedV2Api = true;
      }
      if (!parsed) {
        const listRes = await ask(["models", "--standalone"]);
        if (listRes?.status === 0) parsed = parseOpenCodeCatalog(listRes.stdout);
      }
    };
    if (v2) {
      await askV2();
    } else {
      const verboseRes = await ask(["models", "--verbose"]);
      if (verboseRes?.status === 0) parsed = parseOpenCodeCatalog(verboseRes.stdout);
      // If version detection assumed 1.x on a 2.x CLI, `--verbose` fails as unrecognized: retry with v2 commands.
      if (!parsed && /unrecognized flag/i.test(`${verboseRes?.stdout || ""}\n${verboseRes?.stderr || ""}`)) {
        await askV2();
      } else if (!parsed) {
        const plainRes = await ask(["models"]);
        if (plainRes?.status === 0) parsed = parseOpenCodeCatalog(plainRes.stdout);
      }
    }
    if (!parsed) return null;
    let defaultModel = "";
    if (includeDefault && (usedV2Api || v2)) {
      const configured = modelOf("opencode", env)?.name || "";
      if (!configured || !parsed.choices.includes(configured)) {
        const defRes = await ask(["api", "--standalone", "get", "/api/model/default"]);
        if (defRes?.status === 0) defaultModel = parseOpenCodeDefault(defRes.stdout);
      }
    }
    return { ...parsed, defaultModel };
  },
  levels(launch) { return { command:launch.command, args:[...launch.prefixArgs, "models", "--verbose"], parse:parseOpenCodeModels }; },
  ahead(launch, env, ask) {
    askAhead(openCodeVersions, launch, ["--version"], env, versionIn, ask, openCodeKey(launch));
    if (env?.PENECHO_ACP !== "0") askAhead(acpSupport, launch, ["acp", "--help"], env, offersAcp, ask, acpKey(launch), { includeStderr:true });
  },
  command(launch, { workdir, docs, gitDir, also = [], resume, plain, acp, allowAcpProbe = false, model, effort, env = process.env, defaultModel = "" }) {
    const useAcp = !plain && (acp === true || supportsAcp(launch, env, { allowProbe:allowAcpProbe }));
    if (useAcp) {
      const folders = [docs, ...(gitDir ? [gitDir] : []), ...also].filter(Boolean);
      return {
        command:launch.command,
        args:[...launch.prefixArgs, "acp"],
        cwd:workdir,
        env:{ OPENCODE_DISABLE_AUTOUPDATE:"1" },
        protocol:"acp",
        acp:{ agent:"opencode", cwd:workdir, resume:resume || null, additionalDirectories:folders, model:model || "", effort:effort || "", mode:"", autoApprovePermissions:true },
        dialect:"opencode",
        steerMode:"live",
      };
    }
    return { command:launch.command, args:[...launch.prefixArgs, ...openCodeRun(launch, env, { model, effort, resume, older:["--auto", "--dir", workdir], defaultModel })], cwd:workdir, stdin:true, dialect:"opencode", steerMode:"interrupt-resume" };
  },
  // Its desktop app takes no link to a conversation or a folder: 2.2.5 and 2.2.6 pass `opencode://` to the window, and only the sign-in link is acted on. The terminal program inside it opens either, from the same store. An older `opencode` on the PATH may not: 1.19.5 says "Session not found" for what the app holds.
  macApp:{ names:["OpenCode"], bundle:"ai.opencode.desktop", from:"2.2.5" },
  appProgram:"Contents/Resources/opencode-cli",
  // While its app is open, that is where you work, so the app comes forward instead of a terminal, on whatever it was showing.
  forwardWhenOpen:true,
  terminal:(id, program = "opencode") => `${program} --session ${id}`,
  // A quick answer (the Ask tab). Without --auto a permission it would ask for is turned down, and it keeps the conversation, so it runs outside the project's folders.
  // Claude Code's own instructions are left out: what they send it to read, outside that folder, would be turned down and end the turn with no answer.
  // Passing --dir ensures OpenCode binds the session to the isolated cwd rather than an inherited PWD from the server process.
  // OpenCode 2 has no --dir and works in the folder it is started in.
  answer(launch, { model, effort, resume, env = process.env, defaultModel = "" } = {}) { return { command:launch.command, args:[...launch.prefixArgs, ...openCodeRun(launch, env, { model, effort, resume, older:["--pure"], defaultModel })], env:{ OPENCODE_DISABLE_CLAUDE_CODE:"1", OPENCODE_DISABLE_AUTOUPDATE:"1" }, dialect:"opencode", keeps:true, resumes:true, ...(openCode2(launch, env) ? {} : { dirFlag:"--dir" }) }; },
  choose(launch, { model, effort, env = process.env, defaultModel = "" } = {}) {
    const hasName = Boolean(model || defaultModel || modelOf("opencode", env)?.name);
    return { ...this.answer(launch, { model, effort:hasName ? effort : "", env, defaultModel }), earlyExitOnResult:true };
  },
};
