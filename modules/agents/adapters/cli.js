"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { prepareAgentEnv } = require("../../../packages/providers/agent-env.js");
const { managedCliPath } = require("../../../packages/providers/cli-installer.js");
const { spawnSync:launchSync } = require("../agent-process.js");

// The command-line agents PenEcho can start: the same ones you run yourself, with your sign-in and your settings.
// Each prints what it is doing as JSON lines, and can pick the same conversation up again later.
function firstLaunch(resolve, candidates) {
  for (const candidate of candidates) {
    try { return resolve(candidate); } catch { /* Try the next place this agent might be installed. */ }
  }
  return null;
}
// On Linux the agents' own installers use the same places as on macOS.
function managed(provider, paths) {
  const platform = paths?.platform || process.platform;
  try { const file = managedCliPath(provider, { ...paths, platform:platform === "win32" ? platform : "darwin" }); return file && fs.existsSync(file) ? file : null; } catch { return null; }
}
const electronNodeEnv = () => (process.versions?.electron ? { env:{ ELECTRON_RUN_AS_NODE:"1" } } : {});
function launchForFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".js" || ext === ".cjs" || ext === ".mjs") return { command:process.execPath, prefixArgs:[file], ...electronNodeEnv() };
  // The shared launcher handles Windows batch quoting, including spaces and metacharacters.
  if (ext === ".cmd" || ext === ".bat") return { command:file, prefixArgs:[] };
  return { command:file, prefixArgs:[] };
}
// Agents with their own installers put themselves in folders that a PenEcho started from a desktop app may not have on its PATH.
function findAllClis(env, variable, name, folders = [], platform = process.platform) {
  const home = env.HOME || env.USERPROFILE;
  const wanted = String(env[variable] || "").trim();
  if (wanted) {
    const file = path.resolve(wanted);
    return isFile(file) ? [launchForFile(file)] : [];
  }
  const delimiter = platform === "win32" ? ";" : ":";
  const dirs = [...String(env.PATH || env.Path || "").split(delimiter).filter(Boolean), ...(home ? folders.map(folder => path.join(home, folder)) : [])];
  const names = platform === "win32" ? [".exe", ".cmd", ".bat"].map(ext => `${name}${ext}`) : [name];
  const seen = new Set(), out = [];
  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"|"$/g, "");
    for (const n of names) {
      const file = path.join(cleanDir, n);
      if (!isFile(file)) continue;
      const resolved = physical(file), key = platform === "win32" ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(launchForFile(file));
    }
  }
  return out;
}
function findCli(env, variable, name, folders = []) {
  return findAllClis(env, variable, name, folders)[0] || null;
}
// Asked through the same launcher a run uses: Node will not run a Windows .cmd shim directly (EINVAL), and every Windows dsh
// was taken as new enough and refused its run (PE-692).
const askLaunch = (launch, args, env, timeout = 15000, cwd, { includeStderr = false } = {}) => {
  const result = launchSync(launch.command, [...launch.prefixArgs, ...args], { encoding:"utf8", timeout, cwd, env:prepareAgentEnv(env, launch.env, { platform:process.platform }), stdio:["ignore", "pipe", includeStderr ? "pipe" : "ignore"], windowsHide:true });
  if (result.status !== 0) return "";
  return includeStderr ? `${result.stdout || ""}\n${result.stderr || ""}` : String(result.stdout || "");
};
const versionIn = text => /\d+\.\d+\.\d+/.exec(text)?.[0] || "";
// The same question asked ahead of a run and in the background, so its answer is there when the run starts: the desktop app's window waits for whatever its server waits for.
const askingAhead = new Set();
function askAhead(answers, launch, args, env, read, ask, key = [launch.command, ...launch.prefixArgs].join("\0"), { includeStderr = false } = {}) {
  if (answers.has(key) || askingAhead.has(key)) return;
  askingAhead.add(key);
  // No answer leaves it to be asked when the run starts, and it is not asked ahead again.
  Promise.resolve().then(() => ask(launch.command, [...launch.prefixArgs, ...args], { env:prepareAgentEnv(env, launch.env, { platform:process.platform }) }))
    .then(result => { if (result?.status === 0 && !answers.has(key)) answers.set(key, read(includeStderr ? `${result.stdout || ""}\n${result.stderr || ""}` : String(result.stdout || ""))); }, () => {});
}
const acpSupport = new Map(), offersAcp = text => /\b(?:Agent Client Protocol|ACP)\b/i.test(String(text || ""));
function normalizeAgyTransport(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v === "acp") return "acp";
  if (v === "stream-json" || v === "stream_json" || v === "streamjson") return "stream-json";
  return "";
}
function agyEnvTransport(env) {
  const explicit = normalizeAgyTransport(env?.PENECHO_AGY_PROTOCOL);
  if (explicit) return explicit;
  if (env?.PENECHO_ACP === "0") return "stream-json";
  return "";
}
function openCodeKey(launch) {
  const at = [launch.command, ...launch.prefixArgs].map(file => { try { const { mtimeMs, size } = fs.statSync(file); return `${mtimeMs}:${size}`; } catch { return ""; } });
  return [launch.command, ...launch.prefixArgs, ...at].join("\0");
}
const acpKey = launch => `${openCodeKey(launch)}\0acp`;
function probeAcpSupport(launch, env, { allowProbe = false } = {}) {
  if (!allowProbe) return false;
  const key = acpKey(launch);
  if (!acpSupport.has(key)) {
    let text = "";
    try { text = askLaunch(launch, ["acp", "--help"], env, 5000, undefined, { includeStderr:true }); } catch { /* Older CLI without ACP. */ }
    acpSupport.set(key, offersAcp(text));
  }
  return acpSupport.get(key);
}
function supportsAcp(launch, env, { allowProbe = false } = {}) {
  if (env?.PENECHO_ACP === "0") return false;
  return probeAcpSupport(launch, env, { allowProbe });
}
const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const physical = folder => { try { return fs.realpathSync(folder); } catch { return folder; } };
const openLink = url => (process.platform === "darwin" ? { command:"open", args:[url] } : null);
function atLeast(version, floor) {
  const have = version.split(".").map(Number), want = floor.split(".").map(Number);
  for (let i = 0; i < want.length; i++) if ((have[i] || 0) !== want[i]) return (have[i] || 0) > want[i];
  return true;
}

module.exports = { firstLaunch, managed, electronNodeEnv, launchForFile, findAllClis, findCli, askLaunch, versionIn, askAhead, acpSupport, offersAcp, normalizeAgyTransport, agyEnvTransport, openCodeKey, acpKey, probeAcpSupport, supportsAcp, isFile, physical, openLink, atLeast };
