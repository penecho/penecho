"use strict";
const { findCli, askAhead, acpSupport, offersAcp, acpKey, normalizeAgyTransport, agyEnvTransport, probeAcpSupport, supportsAcp } = require("./cli.js");
const { antigravityInDesktop } = require("../antigravity-sessions.js");

// Google's Antigravity: the agy command runs in the background, and its desktop app is where you paste.
module.exports = {
  normalizeTransport:normalizeAgyTransport,
  chooseEffort:({ effort }) => effort,
  knownEfforts(model, catalog) {
    const base = model?.match(/^(.*)-(low|medium|high|xhigh|max)$/i)?.[1] || model;
    return base && Object.hasOwn(catalog?.effortsFor || {}, base) ? catalog.effortsFor[base] : null;
  },
  transportInfo(launch, { env, allowAcpProbe, pickedTransport }) {
    const acpSupported = probeAcpSupport(launch, env, { allowProbe:allowAcpProbe });
    const envOverride = agyEnvTransport(env);
    const def = acpSupported ? "acp" : "stream-json";
    let current = def;
    if (envOverride) current = envOverride === "acp" ? (acpSupported || !allowAcpProbe ? "acp" : "stream-json") : "stream-json";
    else if (pickedTransport === "stream-json") current = "stream-json";
    else if (pickedTransport === "acp") current = acpSupported || !allowAcpProbe ? "acp" : "stream-json";
    return {
      current,
      picked:pickedTransport,
      default:def,
      acpSupported,
      envOverride,
      choices:[
        { id:"acp", label:"ACP", note:"Real mid-turn steering & live thoughts", supported:acpSupported },
        { id:"stream-json", label:"stream-json", note:"Classic NDJSON stream", supported:true },
      ],
    };
  },
  name:"Antigravity", mono:"Ag", color:"#1a73e8", role:"Build", desktopName:"Antigravity",
  cli:"agy", envVar:"AGY_CLI_PATH", install:process.platform === "win32" ? "irm https://antigravity.google/cli/install.ps1 | iex" : "curl -fsSL https://antigravity.google/cli/install.sh | bash", extraFolders:[".local/bin", "AppData/Local/agy/bin"],
  resolve(env) {
    const launch = findCli(env, this.envVar, this.cli, this.extraFolders);
    // On Windows, agy spawns a detached background self-updater without CREATE_NO_WINDOW whenever its check timestamp is missing or stale, popping up a visible Terminal window.
    // agy's updater (auto_updater.go) specifically requires the literal string "true" (not "1").
    return launch ? { ...launch, env:{ ...(launch.env || {}), AGY_CLI_DISABLE_AUTO_UPDATE:"true" } } : null;
  },
  // Supports both `agy acp` (1.5.17+, default when available for real mid-turn steering & live thoughts)
  // and `--input-format stream-json --output-format stream-json` (selectable in Settings, via PENECHO_AGY_PROTOCOL, PENECHO_ACP=0, or older `agy` / `plain: true` fallback).
  ahead(launch, env, ask) {
    askAhead(acpSupport, launch, ["acp", "--help"], env, offersAcp, ask, acpKey(launch), { includeStderr:true });
  },
  command(launch, { workdir, docs, gitDir, also = [], resume, plain, acp, transport = "", allowAcpProbe = false, model, effort, env = process.env }) {
    const extraDirs = [docs, ...(gitDir ? [gitDir] : []), ...also].filter(Boolean);
    const folders = extraDirs.flatMap(folder => ["--add-dir", folder]);
    // `agy` fails if a tier-suffixed model (`gemini-4-hydrogen-xhigh`) is passed alongside `--effort`; split to its base model whenever an effort is supplied.
    const tier = effort && model?.match(/^(.*)-(low|medium|high|xhigh|max)$/i);
    const agyModel = tier ? tier[1] : model;
    const pickedTransport = normalizeAgyTransport(transport);
    const envOverride = agyEnvTransport(env);
    let useAcp = false;
    if (!plain) {
      if (acp === true) useAcp = true;
      else if (acp === false) useAcp = false;
      else if (envOverride === "stream-json") useAcp = false;
      else if (envOverride === "acp") useAcp = !allowAcpProbe || probeAcpSupport(launch, env, { allowProbe:true });
      else if (pickedTransport === "stream-json") useAcp = false;
      else if (pickedTransport === "acp") useAcp = !allowAcpProbe || probeAcpSupport(launch, env, { allowProbe:true });
      else useAcp = supportsAcp(launch, env, { allowProbe:allowAcpProbe });
    }
    if (useAcp) {
      return {
        command:launch.command,
        args:[...launch.prefixArgs, "acp", "--dangerously-skip-permissions", ...folders],
        cwd:workdir,
        protocol:"acp",
        acp:{ agent:"antigravity", cwd:workdir, resume:resume || null, additionalDirectories:extraDirs, model:agyModel || "", effort:effort || "", mode:"", autoApprovePermissions:true },
        dialect:"antigravity",
        steerMode:"live",
      };
    }
    return { command:launch.command, args:[...launch.prefixArgs, "--input-format", "stream-json", "--output-format", "stream-json", "--dangerously-skip-permissions", ...(resume ? ["--conversation", resume] : []), ...(agyModel ? ["--model", agyModel] : []), ...(effort ? ["--effort", effort] : []), ...folders], cwd:workdir, stdin:true, input:"stream-json", dialect:"antigravity", steerMode:"live" };
  },
  // Its app's antigravity:// links only bring its window forward (read in 2.28), and it lists only its own conversations, not agy's. So the app holds its own conversations and new Asks,
  // and a conversation agy had opens again in a terminal.
  macApp:{ names:["Antigravity"], bundle:"com.google.antigravity", from:"2.0" },
  appCounts:true, appFirst:true,
  appHolds:(id, agentEnv) => antigravityInDesktop(id, agentEnv),
  cliTerminal:true,
  terminal:(id, program = "agy", agentEnv) => (id && !antigravityInDesktop(id, agentEnv) ? `${program} --conversation ${id}` : ""),
  // Ask tab: without --dangerously-skip-permissions edits and shell tools need approval and are turned down, while read tools inside --add-dir folders work. Its -p takes the words last, and it runs in an isolated folder because it keeps the conversation.
  answer(launch, { model, effort, resume, dirs = [] } = {}) {
    const tier = effort && model?.match(/^(.*)-(low|medium|high|xhigh|max)$/i);
    const extra = [...new Set((dirs || []).filter(Boolean))].flatMap(folder => ["--add-dir", folder]);
    return { command:launch.command, args:[...launch.prefixArgs, "--output-format", "stream-json", "--disable-slash-commands", ...(resume ? ["--conversation", resume] : []), ...((tier ? tier[1] : model) ? ["--model", tier ? tier[1] : model] : []), ...(effort ? ["--effort", effort] : []), ...extra, "-p"], promptLast:true, dialect:"antigravity", keeps:true, resumes:true };
  },
  choose(launch, { model, effort, knownEfforts = null } = {}) {
    const tier = model?.match(/^(.*)-(low|medium|high|xhigh|max)$/i);
    const baseModel = tier ? tier[1] : model;
    let eff = "";
    if (Array.isArray(knownEfforts)) {
      eff = knownEfforts.includes("low") ? "low" : (knownEfforts[0] || "");
    } else if (tier || effort) {
      eff = "low";
    }
    return { command:launch.command, args:[...launch.prefixArgs, "--output-format", "stream-json", "--disable-slash-commands", ...(baseModel ? ["--model", baseModel] : []), ...(eff ? ["--effort", eff] : []), "-p"], promptLast:true, dialect:"antigravity", keeps:true, earlyExitOnResult:true, acpChoose:{ prefixArgs:launch.prefixArgs, model:baseModel || "", effort:eff || "" } };
  },
};
