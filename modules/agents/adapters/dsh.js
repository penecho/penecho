"use strict";
const { findAllClis, physical, askAhead, versionIn, isFile, launchForFile, askLaunch, atLeast } = require("./cli.js");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { dshHome, dshPlan, stageDshPatch, yamlRows, validDshModel, DEFAULT_PLUGIN } = require("../dsh-models.js");
const { execFileSync } = require("node:child_process");
const DSH_CHOOSE_DISABLE_PATCH = [
  "session-title-llm",
  "agent-instructions",
  "skill-filesystem",
  "tool-working-directory",
  "tool-bash",
  "tool-pwsh",
  "tool-jobs",
  "tool-fs",
  "tool-fs-search",
  "tool-skill",
  "tool-subagent-control",
  "tool-subagent",
  "tool-subagent-fork",
  "tool-workflow",
  "tool-todo",
  "tool-goal",
  "tool-web",
].map(id => ({ id, disabled:true }));
// The dsh command inside DeepSeek Harness's desktop app. The official app keeps it under resources\runtime\cli\bin, the
// community packaging under bin; the install directory can be anywhere, so the Windows uninstall registry is asked when the
// usual folders do not have it. Tests and an explicit DSH_CLI_PATH never fall back to it.
let windowsDshRoot = { at: 0, root: "" };
function windowsDshInstallRoot(env) {
  if (process.platform !== "win32") return "";
  if (Date.now() - windowsDshRoot.at < 10 * 60 * 1000) return windowsDshRoot.root;
  const shell = env.SystemRoot ? path.join(env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
  const script = String.raw`
$ErrorActionPreference='SilentlyContinue'
$paths=@('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
$record=Get-ItemProperty $paths | Where-Object { $_.DisplayName -match '^DeepSeek Harness' -and $_.DisplayName -notmatch 'Updater' } | Select-Object -First 1
if(-not $record){ exit 1 }
$root=$record.InstallLocation
if(-not $root -and $record.DisplayIcon){
  $icon=($record.DisplayIcon -split ',')[0].Trim('"')
  $root=Split-Path -Parent $icon
}
if($root){ $root.TrimEnd('\') }
`;
  try {
    const out = execFileSync(shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding:"utf8", timeout:8000, windowsHide:true, env });
    const root = String(out || "").trim();
    let directory = false;
    try { directory = Boolean(root) && fs.statSync(root).isDirectory(); } catch {}
    windowsDshRoot = { at: Date.now(), root: directory ? root : "" };
  } catch { windowsDshRoot = { at: Date.now(), root: "" }; }
  return windowsDshRoot.root;
}
function dshInApp(env, platform = process.platform) {
  if (env.DSH_CLI_PATH || env.NODE_ENV === "test") return null;
  if (platform === "darwin") {
    const apps = ["/Applications", ...(env.HOME ? [path.join(env.HOME, "Applications")] : [])];
    const file = apps.map(dir => path.join(dir, "DeepSeek Harness.app", "Contents", "Resources", "runtime", "cli", "bin", "dsh")).find(isFile);
    return file ? { command:file, prefixArgs:[] } : null;
  }
  if (platform !== "win32") return null;
  const home = env.HOME || env.USERPROFILE, local = env.LOCALAPPDATA || (home ? path.join(home, "AppData", "Local") : ""),
    programFiles = env.ProgramFiles || env.PROGRAMFILES, programFilesX86 = env["ProgramFiles(x86)"] || env.PROGRAMFILES_X86;
  const roots = [
    local && path.join(local, "DeepSeek Harness"),
    local && path.join(local, "Programs", "DeepSeek Harness"),
    local && path.join(local, "deepseek-harness"),
    programFiles && path.join(programFiles, "DeepSeek Harness"),
    programFilesX86 && path.join(programFilesX86, "DeepSeek Harness"),
  ].filter(Boolean);
  const findIn = root => [path.join(root, "resources", "runtime", "cli", "bin"), path.join(root, "bin")]
    .flatMap(dir => ["dsh.cmd", "dsh.exe", "dsh.bat"].map(name => path.join(dir, name))).find(isFile);
  let file = roots.map(findIn).find(Boolean);
  if (!file) {
    const custom = windowsDshInstallRoot(env);
    if (custom) file = findIn(custom);
  }
  return file ? launchForFile(file) : null;
}
// The keys DeepSeek Harness's Models page saved, which its desktop app uses. dsh's headless mode turns that store off and reads keys
// only from the environment it starts in (read in 0.2.2), so PenEcho passes along each saved key the environment does not already have.
function dshSavedKeys(env) {
  const home = dshHome(env);
  let text = "";
  try { text = fs.readFileSync(path.join(home, ".credentials.yaml"), "utf8"); } catch { return {}; }
  const keys = {};
  let inRefs = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) { inRefs = /^refs:\s*$/.test(line); continue; }
    const m = inRefs && line.match(/^\s+([A-Za-z_][A-Za-z0-9_]*):\s*(.*?)\s*$/);
    if (!m) continue;
    let value = m[2];
    if (/^"(.*)"$/.test(value)) { try { value = JSON.parse(value); } catch { continue; } }
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1).replace(/''/g, "'");
    else value = value.replace(/\s+#.*$/, "");
    if (value && !env[m[1]]) keys[m[1]] = value;
  }
  return keys;
}
// dsh's headless mode takes --permission-mode, --approval-policy and --add-dir from 0.2.2 (read in 0.2.1-rc.2 and 0.2.2-rc.1). An older one stops
// at the first with "unknown option", so those are left out for it. A version that cannot be read is taken as new enough.
const dshVersions = new Map();
function dshVersion(launch, env) {
  const key = [launch.command, ...launch.prefixArgs].join("\0");
  if (!dshVersions.has(key)) {
    let text = "";
    try { text = askLaunch(launch, ["--version"], env); } catch { /* No answer, so nothing is left out. */ }
    dshVersions.set(key, versionIn(text));
  }
  return dshVersions.get(key);
}
const dshTakesFolders = version => !version || atLeast(version, "0.2.2");
const knownDshVersion = version => version && atLeast(version, "0.1.7") && !atLeast(version, "0.2.3");
function dshDefaultRow(rows, depth = 0, seen = new Set()) {
  if (!Array.isArray(rows) || depth > 10 || seen.has(rows)) return null;
  seen.add(rows);
  for (const row of rows) {
    if (!row || row.disabled) continue;
    if (row.id === "agent-default-model" && row.name === DEFAULT_PLUGIN) return row;
    const nested = row.group && dshDefaultRow(row.config, depth + 1, seen);
    if (nested) return nested;
  }
  return null;
}
function dshSelectionFromDump(launch, env, cwd, runtimeDirectory, patch) {
  // Check the effective configuration for this launch. A profile can change between runs.
  // Neither the dump nor launcher diagnostics should leave this function.
  let directory;
  try {
    let args = ["--profile", "headless"];
    if (patch) {
      directory = fs.mkdtempSync(path.join(runtimeDirectory, "dsh-verify-"));
      args = stageDshPatch({ args, dshPatch:patch }, directory);
    }
    const dumped = yamlRows(askLaunch(launch, [...args, "--dump-config"], env, 2500, cwd));
    const target = dshDefaultRow(dumped);
    const { provider, model, reasoningEffort } = target?.config || {};
    if (typeof provider === "string" && /^[\w.-]+$/.test(provider) && typeof model === "string" && model && validDshModel(`${provider}/${model}`)) {
      return { provider, model, effort:typeof reasoningEffort === "string" ? reasoningEffort : "" };
    }
  } catch { /* This launch cannot establish the model selected by dsh. */ }
  finally { if (directory) try { fs.rmSync(directory, { recursive:true, force:true }); } catch { /* Leave launch and failure reporting intact. */ } }
  return null;
}

module.exports = {
  configuredModel(env) {
    const plan = dshPlan(env, "", "");
    return plan.verify ? "" : plan.selection?.model || "";
  },
  configuredEffort(env, model) {
    const plan = dshPlan(env, "", ""), d = plan.verify ? null : plan.selection;
    return d && (!model || model === d.model || model === d.provider+"/"+d.model) ? d.effort || "" : "";
  },
  chooseEffort({ model, effort, about }) {
    let levels;
    try {
      const info = about(), target = model || info?.name || "";
      if (target && Object.hasOwn(info?.effortsFor || {}, target)) levels = info.effortsFor[target];
    } catch { /* Unknown levels use the CLI default below. */ }
    return Array.isArray(levels) && levels.length
      ? ["off", "minimal", "low", "medium", effort, ...levels].find(c => c && levels.includes(c)) || ""
      : "low";
  },
  reset() { dshVersions.clear(); windowsDshRoot = { at:0, root:"" }; },
  dshInApp, dshSavedKeys, dshTakesFolders,
  name:"dsh", mono:"Ds", color:"#3457c9", role:"Build",
  cli:"dsh", envVar:"DSH_CLI_PATH", install:"npm install -g @deepseek-ai/dsh@latest", extraFolders:[".local/bin", "AppData/Roaming/npm", "AppData/Local/DeepSeek Harness/resources/runtime/cli/bin", "AppData/Local/DeepSeek Harness/bin", "AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin", "AppData/Local/Programs/DeepSeek Harness/bin", "AppData/Local/deepseek-harness/resources/runtime/cli/bin", "AppData/Local/deepseek-harness/bin"], installFrom:"the DeepSeek Harness app",
  // DeepSeek Harness's own app carries the command, so dsh counts as here even with nothing on the PATH.
  // When multiple dsh binaries exist (for example an older 0.2.1 from DeepSeek Harness on PATH plus a newly updated 0.2.2+ from npm),
  // prefer the first one supporting 0.2.2+ headless flags unless DSH_CLI_PATH pins a specific binary.
  resolve(env, paths = {}) {
    const candidates = findAllClis(env, this.envVar, this.cli, this.extraFolders, paths.platform);
    if (!env[this.envVar] && paths.fromApps) {
      const app = dshInApp(env, paths.platform);
      if (app && !candidates.some(c => physical(c.command) === physical(app.command))) candidates.push(app);
    }
    if (candidates.length <= 1) return candidates[0] || null;
    return candidates.find(candidate => { const v = dshVersion(candidate, env); return Boolean(v) && dshTakesFolders(v); }) || candidates[0];
  },
  // Full access (dsh's danger-full-access preset with approval-policy never) is the default on 0.2.2+, matching Claude's bypassPermissions.
  // Picking Project folders in Settings restricts writes to the workspace and --add-dir folders via workspace-write.
  // Before 0.2.2 none of those flags exist, so they are omitted and dsh's own defaults hold.
  ahead(launch, env, ask) { askAhead(dshVersions, launch, ["--version"], env, versionIn, ask); },
  command(launch, { workdir, docs, gitDir, also = [], resume, access, env = process.env, model, effort, runtimeDirectory = os.tmpdir() }) {
    const version = dshVersion(launch, env);
    const overrides = { ...launch.env, ...dshSavedKeys(env), ...(env.DSH_HOME ? { DSH_HOME:dshHome(env) } : {}) };
    const probeEnv = { ...env, ...overrides };
    const readSelection = patch => dshSelectionFromDump(launch, probeEnv, workdir, runtimeDirectory, patch);
    const supportedVersion = knownDshVersion(version);
    const plan = dshPlan(env, model, effort, (selection, verify) => {
      if (!verify && supportedVersion) return selection;
      return effort && model?.includes("/") ? null : readSelection();
    });
    if (plan.patch && (plan.verify || !supportedVersion)) {
      const expected = plan.patch.at(-1).config, actual = readSelection(plan.patch);
      if (actual?.provider !== expected.provider || actual.model !== expected.model || expected.reasoningEffort && actual.effort !== expected.reasoningEffort) {
        throw Error("This dsh installation could not apply a headless model selection. Update dsh or choose its default.");
      }
    }
    const folders = [docs, ...(gitDir ? [gitDir] : []), ...also].flatMap(folder => ["--add-dir", physical(folder)]);
    const sandboxed = access === "folders";
    const policy = !dshTakesFolders(version) ? [] : sandboxed ? ["--permission-mode", "workspace-write", "--approval-policy", "never", ...folders] : ["--permission-mode", "danger-full-access", "--approval-policy", "never"];
    return { command:launch.command, args:[...launch.prefixArgs, "--profile", "headless", "--json", ...(resume ? ["--session-id", resume] : []), ...policy], cwd:workdir, stdin:true,
      env:overrides, dialect:"dsh", steerMode:"interrupt-resume", sandboxWindowsPath:sandboxed, dshSelection:plan.selection, ...(plan.patch ? { dshPatch:plan.patch } : {}) };
  },
  // dsh's web app lists a folder's conversations. It ships no terminal app, and has no way to open one conversation by name.
  choose(launch, { env = process.env, model, effort } = {}) {
    const version = dshVersion(launch, env);
    const overrides = { ...launch.env, ...dshSavedKeys(env), ...(env.DSH_HOME ? { DSH_HOME:dshHome(env) } : {}) };
    let plan = { selection:null, patch:null };
    try { plan = dshPlan(env, model, effort, selection => selection); } catch { plan = { selection:null, patch:null }; }
    const dshPatch = (dshTakesFolders(version) || Boolean(plan.patch))
      ? [...(plan.patch || []), ...DSH_CHOOSE_DISABLE_PATCH]
      : null;
    const policy = dshTakesFolders(version) ? ["--permission-mode", "workspace-write", "--approval-policy", "never"] : [];
    return { command:launch.command, args:[...launch.prefixArgs, "--profile", "headless", "--json", ...policy], stdin:true, env:overrides, dialect:"dsh", keeps:true, earlyExitOnResult:true, sandboxWindowsPath:true, ...(dshPatch ? { dshPatch } : {}) };
  },
  terminal:() => "dsh web",
  // Its desktop app takes only dsh://open, which brings it forward with its own conversations listed. It needs no dsh on the PATH.
  macApp:{ names:["DeepSeek Harness"], bundle:"com.deepseek.dsh", from:"0.2" },
  appLink:"dsh://open",
};
