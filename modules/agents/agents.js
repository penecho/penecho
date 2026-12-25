"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, execFileSync } = require("node:child_process");
const { findCodexInApp } = require("../../packages/providers/codex-cli.js");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");
const { runCommand } = require("./agent-process.js");
const { findWindowsWorkBuddy } = require("./windows-workbuddy.js");
const { modelOf, defaultEffortWith } = require("./agent-model.js");
const { atLeast, openLink, isFile, electronNodeEnv, acpSupport } = require("./adapters/cli.js");
const { createAdapterCatalog } = require("../../packages/agent-core/adapter-catalog.js");
const builtins = require("./adapters/index.js");

function withLaunchEnv(launch, spec, adapter = null, platform = process.platform) {
  if (!spec) return spec;
  const merged = launch?.env && Object.keys(launch.env).length ? { ...spec, env:{ ...launch.env, ...(spec.env || {}) } } : spec;
  if (!merged.prepareEnv) {
    const sandboxWindowsPath = Boolean(merged.sandboxWindowsPath);
    const prepare = adapter?.prepareEnv
      ? (env, extra) => adapter.prepareEnv(env, extra, platform, { sandboxWindowsPath })
      : (env, extra) => prepareAgentEnv(env, extra, { platform, sandboxWindowsPath });
    return { ...merged, prepareEnv:prepare };
  }
  return merged;
}
// What each agent's Access choice in Settings means for its runs. "" is the default.
// Claude Code checks each command with its own reviewer by default, with Full access as an option.
// Codex runs with Full access (danger-full-access, approval-policy never) by default, with Reviewed (workspace-write, on-request with auto_review) as an option.
// dsh runs with Full access (danger-full-access, approval-policy never) by default, with Project folders (workspace-write) as an option.
// PenEcho keeps writes to the run's folders. The others take no choice: their command lines have no reviewer that works with nobody there, so they already run every tool, within their own settings.
const ACCESS = { claude:"reviewed", codex:"full", dsh:"full", penecho:"folders", opencode:"full", pi:"full", omp:"full", kimi:"full", antigravity:"full" };
const accessOf = id => {
  const base = { normal:ACCESS[id] || "", full:["claude", "codex", "dsh"].includes(id) };
  if (id === "codex") return { ...base, reviewed:true };
  if (id === "dsh") return { ...base, folders:true };
  return base;
};
// A conversation belongs to the folder it happened in, so a command to carry it on starts from there.
function fromFolder(command, folder) {
  if (!folder) return command;
  return process.platform === "win32" ? `cd /d "${folder}" && ${command}` : `cd '${String(folder).replace(/'/g, "'\\''")}' && ${command}`;
}
// Whether an app is open right now, from macOS's own list of running apps. Asking needs no permission.
function runningOnMac(bundle) {
  try { return Boolean(execFileSync("lsappinfo", ["find", `bundleid=${bundle}`], { encoding:"utf8", timeout:2000 }).trim()); } catch { return false; }
}
const plistValue = (text, key) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(text)?.[1] || "";
// An app counts only if it is really the one that answers these links. A plain ChatGPT.app, say, knows nothing of codex://.
function findMacApp({ names, bundle }, folders) {
  for (const folder of folders) for (const name of names) {
    const app = path.join(folder, `${name}.app`);
    let plist; try { plist = fs.readFileSync(path.join(app, "Contents", "Info.plist"), "utf8"); } catch { continue; }
    if ([bundle].flat().includes(plistValue(plist, "CFBundleIdentifier"))) return { path:app, version:plistValue(plist, "CFBundleShortVersionString") || "0" };
  }
  return {};
}
const shellWord = word => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${String(word).replace(/'/g, "'\\''")}'`);
// A stand-in used only by the test suite: it never appears unless this variable names a script.
function testAdapter(env, second = false) {
  const script = second ? env.PENECHO_LINES_TEST_AGENT_TWO : env.PENECHO_LINES_TEST_AGENT;
  if (!script) return null;
  return {
    name:second ? "Second test agent" : "Test agent", mono:second ? "T2" : "Ts", color:second ? "#b4532a" : "#3457c9", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[path.resolve(script)], ...electronNodeEnv() }),
    command:(launch, { workdir, resume }) => ({ command:launch.command, args:[...launch.prefixArgs, ...(resume ? [`--resume=${resume}`] : [])], cwd:workdir, stdin:true }),
    terminal:id => `test-agent --resume ${id}`,
    answer:launch => ({ command:launch.command, args:[...launch.prefixArgs, "--answer"] }),
  };
}
function createAgents(options = {}) {
  const platform = options.platform || process.platform, windowsAppFinder = options.windowsAppFinder || findWindowsWorkBuddy;
  const { env = process.env, extra = {}, paths = {}, appFolders = ["/Applications", path.join(env.HOME || os.homedir(), "Applications")], isRunning = env === process.env ? runningOnMac : () => false } = options;
  // A second stand-in, so a test can give parts of one plan to two agents (N6).
  const test = testAdapter(env), second = testAdapter(env, true);
  const { adapters:all, reset:resetAdapters, failure:adapterFailure } = createAdapterCatalog([...builtins, ...(options.adapters || [])], {
    overrides:{ ...(test ? { tester:test } : {}), ...(second ? { tester2:second } : {}), ...extra },
  });
  // Only the real server looks inside installed apps for a command. A list made for a test, with its own environment, never does unless explicitly requested.
  const fromApps = typeof options.fromApps === "boolean" ? options.fromApps : env === process.env;
  // Listing and running look in the same places, so an agent shown as here can also run: dsh from inside its app, say.
  const where = { ...paths, fromApps, platform, ...(Array.isArray(options.appFolders) ? { appFolders } : {}), onAppFound:() => { cached = null; found.delete("codex"); } };
  // Pre-warm Windows Codex app discovery asynchronously so app-only Windows users do not wait for a second poll.
  if (fromApps && platform === "win32" && env.NODE_ENV !== "test") {
    try { findCodexInApp(env, { platform, onFound:where.onAppFound }); } catch {}
  }
  // An agent whose app alone is enough counts the app only for the real server, as dsh's does, or for a test that names its own app folders.
  const countApps = (fromApps && env.NODE_ENV !== "test") || Array.isArray(options.appFolders) || typeof options.windowsAppFinder === "function";
  let cached = null, cachedAt = 0;
  // The model PenEcho runs an agent with, picked on Agent setup from those its own settings name. None picked is the agent's own default.
  // It is kept in PenEcho's own state, never in the agent's settings, so the agent's app goes on using its own.
  let picked = {}, pickedFile = "";
  function useModelFile(file) {
    pickedFile = file;
    try { const read = JSON.parse(fs.readFileSync(file, "utf8")); picked = read && typeof read === "object" && !Array.isArray(read) ? read : {}; } catch { picked = {}; }
  }
  // Each agent's pick is { model, effort, transport }, any field left out for the agent's own default. An older file kept the model alone.
  const pickOf = id => (typeof picked[id] === "string" ? { model:picked[id] } : picked[id] && typeof picked[id] === "object" ? picked[id] : {});
  const modelFor = id => (typeof pickOf(id).model === "string" ? pickOf(id).model : "");
  const effortFor = id => (typeof pickOf(id).effort === "string" ? pickOf(id).effort : "");
  const transportFor = id => all[id]?.normalizeTransport?.(pickOf(id).transport) || "";
  const configuredModel = id => all[id]?.configuredModel?.(env) ?? (aboutOf(id)?.name || "");
  // An agent that resolves its own models and levels (`catalog` / `levels` above) is asked for its own list now and then, since asking starts it.
  // Only the real server asks: a test's agents are not real ones, unless the test brings its own way to run them.
  const allowAcpProbe = typeof options.probeAcp === "boolean" ? options.probeAcp : (fromApps && env.NODE_ENV !== "test");
  const run = options.run || (fromApps && env.NODE_ENV !== "test" ? runCommand : null), listed = new Map();
  const runAhead = options.runAhead || (fromApps && env.NODE_ENV !== "test" ? runCommand : null);
  function listCatalog(id, { fresh = false, version = "", includeDefault = false } = {}) {
    const adapter = all[id], known = listed.get(id);
    if ((!adapter?.catalog && !adapter?.levels) || !run) return Promise.resolve(null);
    if (known && !fresh && Date.now() - known.at < 30000 && (!includeDefault || known.hasDefault)) return known.reading;
    const launch = launchOf(id);
    if (!launch || launch.app) return Promise.resolve(null);
    // A list that could not be read leaves the last one standing.
    const entry = {
      at:Date.now(),
      choices:known?.choices || null,
      effortsFor:known?.effortsFor || null,
      defaultModel:known?.defaultModel || "",
      hasDefault:Boolean(includeDefault),
      reading:null,
    };
    const snapshot = () => (entry.choices || entry.effortsFor || entry.defaultModel
      ? { choices:entry.choices || [], effortsFor:entry.effortsFor, defaultModel:entry.defaultModel }
      : null);
    const ask = adapter.catalog
      ? Promise.resolve().then(() => adapter.catalog(launch, { env, run, platform, version, includeDefault }))
      : Promise.resolve().then(() => {
          const { command:cmd, args, parse } = adapter.levels(launch);
          return run(cmd, args, { env:prepareAgentEnv(env, launch.env, { platform }), timeout:20000, maxBuffer:16 * 1024 * 1024 })
            .then(answer => {
              const read = answer?.status === 0 ? parse(answer.stdout) : null;
              return read ? { choices:[], effortsFor:read, defaultModel:"" } : null;
            });
        });
    entry.reading = ask.then(read => {
      if (read) {
        if (read.choices?.length) entry.choices = read.choices;
        if (read.effortsFor) entry.effortsFor = read.effortsFor;
        if (read.defaultModel) entry.defaultModel = read.defaultModel;
        else if (includeDefault && read.choices?.length) entry.defaultModel = "";
      } else {
        entry.hasDefault = Boolean(known?.hasDefault);
      }
      return snapshot();
    }, () => {
      entry.hasDefault = Boolean(known?.hasDefault);
      return snapshot();
    });
    listed.set(id, entry);
    return entry.reading;
  }
  function listLevels(id, options = {}) {
    return listCatalog(id, options).then(catalog => catalog?.effortsFor || null);
  }
  // While PenEcho updates an agent (agent-check.js), a Work of it starts after the update, or after a minute, whichever is first.
  const updating = new Map();
  function setUpdating(id, job) {
    const done = job.then(() => {}, () => {}).then(() => { if (updating.get(id) === done) updating.delete(id); });
    updating.set(id, done);
  }
  async function whenUpdated(id) {
    const job = updating.get(id);
    if (!job) return;
    let timer;
    await Promise.race([job, new Promise(resolve => { timer = setTimeout(resolve, 60000); })]);
    clearTimeout(timer);
  }
  // What is known of an agent's models: what its settings say, and over that what it last listed itself.
  const aboutOf = id => {
    const about = all[id]?.modelInfo?.(env, where) ?? modelOf(id, env, where[id]), known = listed.get(id);
    if (!about || !known) return about;
    const effortsFor = known.effortsFor ? { ...about.effortsFor, ...known.effortsFor } : about.effortsFor;
    if (!known.choices?.length) return { ...about, effortsFor };
    const hasConfigured = Boolean(about.name && known.choices.includes(about.name));
    const name = !hasConfigured && known.defaultModel ? known.defaultModel : about.name;
    const effort = !hasConfigured && known.defaultModel ? "" : about.effort;
    const from = !hasConfigured && known.defaultModel ? "" : about.from;
    const choices = [...new Set([name && known.choices.includes(name) ? name : "", ...known.choices].filter(Boolean))].slice(0, 300);
    return { ...about, name, effort, from, choices, effortsFor };
  };
  // A level its model is known not to take is never handed over. Pi and omp would quietly run at another level, OpenCode with none, and Kimi Code with none
  // or with a level its settings do not give the model, while PenEcho went on showing the one picked. Known means these agents' own word on that very model;
  // a model they say nothing of gets what was picked.
  // The others are left alone: Codex reports the level it ran at, dsh is checked where its command is made, and agy turns a wrong level down itself.
  function refusal(id, model, effort) {
    if (!effort || !all[id]?.reportsEfforts) return "";
    let about = null;
    try { about = aboutOf(id); } catch { return ""; }
    const name = model || about?.name || "", levels = name && Object.hasOwn(about?.effortsFor || {}, name) ? about.effortsFor[name] : null;
    if (!levels || levels.includes(effort)) return "";
    return `${name} does not take the reasoning level ${effort}. It takes ${levels.length ? levels.join(", ") : `none${about.whyNone?.[name] ? `: ${about.whyNone[name]}` : ""}`}.`;
  }
  function sure(id, model, effort) {
    const why = refusal(id, model, effort);
    if (why) throw Object.assign(Error(why), { code:"BAD_EFFORT", status:409 });
  }
  // The effort the agent's own settings give a run with `model` (its own model when empty), so a Work left on Default is still rated.
  // dsh's default effort belongs to its default model alone. The others say theirs in their settings, some of them model by model (defaultEffortWith).
  const configuredEffort = (id, model = "") => {
    try {
      return all[id]?.configuredEffort?.(env, model) ?? defaultEffortWith(model, aboutOf(id));
    } catch { return ""; }
  };
  function writePicked() {
    if (pickedFile) { fs.mkdirSync(path.dirname(pickedFile), { recursive:true }); fs.writeFileSync(pickedFile, `${JSON.stringify(picked, null, 2)}\n`); }
  }
  function pickModel(id, model, effort = effortFor(id)) {
    if (!all[id]) return false;
    const transport = transportFor(id);
    const next = { ...(String(model || "").trim() ? { model:String(model).trim() } : {}), ...(String(effort || "").trim() ? { effort:String(effort).trim() } : {}), ...(transport ? { transport } : {}) };
    if (Object.keys(next).length) picked[id] = next; else delete picked[id];
    writePicked();
    return true;
  }
  function pickTransport(id, transport = "") {
    if (!all[id]?.normalizeTransport) return false;
    const raw = String(transport || "").trim();
    const mode = all[id].normalizeTransport(raw);
    if (raw && !mode) return false;
    const model = modelFor(id), effort = effortFor(id);
    const next = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(mode ? { transport:mode } : {}) };
    if (Object.keys(next).length) picked[id] = next; else delete picked[id];
    writePicked();
    return true;
  }
  function transportInfo(id, launch = launchOf(id)) {
    if (!launch || launch.app) return null;
    return all[id]?.transportInfo?.(launch, { env, allowAcpProbe, pickedTransport:transportFor(id) }) || null;
  }
  // Asked for every line on every refresh, so it is looked up only now and then.
  const apps = new Map();
  const isHidden = id => Boolean(all[id]?.hidden?.());
  const appDefinition = id => isHidden(id) ? null : platform === "win32" ? all[id]?.windowsApp : all[id]?.macApp;
  function appReady(id, floor = "from") {
    const definition = appDefinition(id);
    if (!definition) return true;
    let known = apps.get(id);
    if (!known || Date.now() - known.at > 30000) {
      known = { at:Date.now(), ...(platform === "win32" ? windowsAppFinder(env) : findMacApp(definition, appFolders)) };
      apps.set(id, known);
    }
    return Boolean(known.path) && (!known.version || atLeast(known.version, definition[floor] || "0"));
  }
  // The terminal program inside an agent's app, the one that knows what that app holds.
  function appProgram(id) {
    const adapter = all[id];
    if (!adapter?.appProgram || platform !== "darwin" || !appReady(id)) return "";
    const file = path.join(apps.get(id).path, adapter.appProgram);
    return isFile(file) ? shellWord(file) : "";
  }
  // The agent's own command line, as a terminal would run it, for an agent whose conversations its command line opens again.
  function cliProgram(id) {
    const adapter = all[id];
    if (!adapter?.cliTerminal || platform !== "darwin") return "";
    const launch = launchOf(id);
    return launch ? [launch.command, ...launch.prefixArgs].map(shellWord).join(" ") : "";
  }
  function available() {
    if (cached && Date.now() - cachedAt < 30000) return cached;
    cached = Object.entries(all).filter(([id, adapter]) => adapter && !isHidden(id)).map(([id, adapter]) => {
      let launch = null;
      try { launch = adapter.resolve(env, where); } catch { launch = null; }
      // Its desktop app alone is enough: it is where you paste. Only a run in the background needs the command line.
      if (launch && runAhead) adapter.ahead?.(launch, env, runAhead);
      if (!launch && adapter.appCounts && countApps && ["darwin", "win32"].includes(platform) && appDefinition(id) && appReady(id)) launch = { app:true };
      return { id, name:adapter.name, mono:adapter.mono, color:adapter.color, role:adapter.role, available:Boolean(launch), runs:Boolean(launch && !launch.app), app:launch && adapter.desktop && platform === "darwin" ? adapter.desktopName || adapter.name : "", opens:Boolean(launch && (appProgram(id) || cliProgram(id) || (adapter.appFirst && openApp(id)) || (adapter.desktopNew && platform === "darwin" && appReady(id) && appReady(id, "newFrom")))), ...(adapter.appProgram || adapter.appFirst ? { opensIn:launch && openApp(id) ? "app" : "Terminal" } : {}) };
    });
    cachedAt = Date.now();
    return cached;
  }
  function command(id, options) {
    const adapter = all[id];
    if (!adapter && adapterFailure(id)) throw adapterFailure(id);
    if (!adapter?.command) return null;
    const launch = adapter.resolve(env, where);
    if (!launch) return null;
    const given = { env, model:modelFor(id), effort:effortFor(id), ...(adapter.normalizeTransport ? { transport:transportFor(id) } : {}), allowAcpProbe, ...(all[id].needsDefaultModel ? { defaultModel:aboutOf(id)?.name || "" } : {}), ...options };
    sure(id, given.model, given.effort);
    return withLaunchEnv(launch, adapter.command(launch, given), adapter, platform);
  }
  // Credits, for an agent paid with them (PenEcho's own on Cloud models): Cloud's 402 answer before a run, or the one a run got.
  async function creditsRefusal(id) { return id === "penecho" && where.penecho?.preflight ? where.penecho.preflight(modelFor(id)) : null; }
  function endRun(id, proxyRun) { return id === "penecho" && proxyRun && where.penecho?.end ? Boolean(where.penecho.end(proxyRun)) : true; }
  // Each model call of a PenEcho run that is about to be tried again: fn(proxyRun, { attempt, of, why, waitMs }).
  function onModelRetry(fn) { return where.penecho?.onRetry ? where.penecho.onRetry(fn) : () => {}; }
  function creditsRefused(id, proxyRun) { return id === "penecho" && proxyRun && where.penecho?.refused ? where.penecho.refused(proxyRun) : null; }
  function clearCreditsRefusal(id, proxyRun) { return id === "penecho" && proxyRun && where.penecho?.clearRefusal ? Boolean(where.penecho.clearRefusal(proxyRun)) : true; }
  // Where an agent's command is, for the links that open its app. Asked for every conversation of every line when a project's state is made,
  // and finding it reads every folder on the PATH, so it is looked up only now and then, as the apps are (PE-460).
  const found = new Map();
  function resolvedOf(id) {
    let known = found.get(id);
    if (!known || Date.now() - known.at > 30000) {
      let launch = null;
      try { launch = all[id].resolve(env, where); } catch { launch = null; }
      known = { at:Date.now(), launch };
      found.set(id, known);
    }
    return known.launch;
  }
  function hasResumeSession(agent, id) {
    // Other runners own their storage and report resume errors themselves.
    if (agent !== "penecho") return undefined;
    const sessions = resolvedOf(agent)?.sessions;
    if (!sessions || !/^[0-9a-f-]{36}$/i.test(id)) return false;
    try { return fs.statSync(path.join(sessions, `${id}.json`)).isFile(); } catch { return false; }
  }
  function desktop(id, session) {
    const adapter = all[id];
    if (!adapter?.desktop || !appReady(id)) return null;
    const launch = resolvedOf(id);
    return launch ? adapter.desktop(launch, session) : null;
  }
  function desktopNew(id, folder) {
    const adapter = all[id];
    if (!adapter?.desktopNew || !appReady(id) || !appReady(id, "newFrom")) return null;
    const launch = resolvedOf(id);
    return launch ? adapter.desktopNew(launch, folder) : null;
  }
  // An agent's app that takes no link to a conversation: OpenCode's while it is open, Kimi's, Antigravity's and WorkBuddy's whenever they are installed. It comes forward on whatever it was showing, so you pick the conversation there.
  // A conversation that app does not hold is not opened there.
  function openApp(id, session = "") {
    const adapter = all[id];
    if (!(adapter?.forwardWhenOpen || adapter?.appFirst) || !appDefinition(id) || !appReady(id)) return null;
    if (platform === "win32") return countApps && adapter.windowsApp ? { command:apps.get(id).path, args:[], app:adapter.name, picks:true, detached:true } : null;
    if (platform !== "darwin") return null;
    if ((session && adapter.appHolds && !adapter.appHolds(session, env)) || (adapter.appFirst ? !countApps : !isRunning(adapter.macApp.bundle))) return null;
    const app = adapter.macApp.names[0];
    return adapter.appLink ? { ...openLink(adapter.appLink), app, picks:true } : { command:"open", args:["-a", apps.get(id).path], app, picks:true };
  }
  // An app that can only be brought forward, not sent to one conversation. Never used where landing in the right conversation matters. One with no link of its own, as WorkBuddy, is opened by name.
  function appOnly(id, session = "") {
    const adapter = all[id];
    if (!(adapter?.appLink || adapter?.appFirst) || !appDefinition(id) || !appReady(id) || (adapter.appCounts && !countApps)) return null;
    if (platform === "win32") return adapter.windowsApp ? { command:apps.get(id).path, args:[], app:adapter.name, detached:true } : null;
    if (platform !== "darwin") return null;
    if (session && adapter.appHolds && !adapter.appHolds(session, env)) return null;
    return { ...(adapter.appLink ? openLink(adapter.appLink) : { command:"open", args:["-a", apps.get(id).path] }), app:adapter.macApp.names[0] };
  }
  function launchOf(id) { try { return all[id]?.resolve(env, where) || null; } catch { return null; } }
  // How to pick a conversation up yourself, for an agent with no desktop app to open.
  function terminal(id, session) { return all[id]?.terminal?.(session, appProgram(id) || undefined, env) || ""; }
  // What to run in a terminal window to open a conversation, or with none to start a new one in that folder.
  function terminalLine(id, session = "") { const program = appProgram(id) || cliProgram(id); return !program ? "" : session ? all[id].terminal(shellWord(session), program, env) || "" : program; }
  const nameOf = id => all[id]?.desktopName || all[id]?.name || id;
  // The small, cheap question of which Topic a message belongs to goes to whichever agent is here.
  function classifier() {
    for (const id of Object.keys(all)) {
      if (!all[id]?.classify) continue;
      let launch = null;
      try { launch = all[id].resolve(env, where); } catch { /* Not installed here, so another agent is asked. */ }
      if (launch) return withLaunchEnv(launch, all[id].classify(launch), all[id], platform);
    }
    return null;
  }
  // Choose workflow step: an ultra-fast, isolated, zero-tool one-shot call on the chosen agent at its lowest supported reasoning effort.
  const canChoose = id => Boolean(all[id]?.choose);
  function chooser(id, { model = "", effort = "", preserveEffort = false } = {}) {
    if (!all[id]?.choose) return null;
    const launch = launchOf(id);
    if (!launch || launch.app) return null;
    const chosenModel = model || modelFor(id);
    const baseEffort = effort !== undefined ? effort : effortFor(id);
    const adapter = all[id], defaultModel = adapter.needsDefaultModel ? (aboutOf(id)?.name || "") : "";
    let quickEffort = "";
    if (preserveEffort) quickEffort = baseEffort;
    else if (adapter.chooseEffort) quickEffort = adapter.chooseEffort({ model:chosenModel, effort:baseEffort, about:() => aboutOf(id) });
    else if (!adapter.needsDefaultModel || chosenModel || defaultModel) {
      for (const candidate of ["low", "minimal", "off", "medium", baseEffort]) {
        if (candidate && !refusal(id, chosenModel, candidate)) { quickEffort = candidate; break; }
      }
    }
    const knownEfforts = adapter.knownEfforts?.(chosenModel, listed.get(id)) || null;
    const built = all[id].choose(launch, { model:chosenModel, effort:quickEffort, env, defaultModel, knownEfforts });
    return built ? withLaunchEnv(launch, built, all[id], platform) : null;
  }
  // Ask tab: the one-off read-only command that answers a question about the project with this agent, or null when it has no such mode.
  const canAnswer = id => Boolean(all[id]?.answer);
  function answerer(id, { model = "", effort = "", resume = "", dirs = [] } = {}) {
    if (!all[id]?.answer) return null;
    const launch = launchOf(id);
    if (!launch || launch.app) return null;
    sure(id, model, effort);
    return withLaunchEnv(launch, all[id].answer(launch, { model, effort, resume, dirs, env, ...(all[id].needsDefaultModel ? { defaultModel:aboutOf(id)?.name || "" } : {}) }), all[id], platform);
  }
  // The orchestrator's reviewer: the command that reads the code folder itself (tools:true), else the plain answer with what PenEcho hands it.
  // Simple no-edit tasks pass noTools:true to run a single fast no-tool turn without launching workspace tools.
  const canReviewWithTools = id => Boolean(all[id]?.review);
  function reviewer(id, { model = "", effort = "", dirs = [], resume = "", noTools = false } = {}) {
    if (noTools) return answerer(id, { model, effort, resume });
    const launch = all[id]?.review && launchOf(id);
    if (!launch || launch.app) return answerer(id, { model, effort, resume });
    sure(id, model, effort);
    return { ...withLaunchEnv(launch, all[id].review(launch, { model, effort, dirs, resume }), all[id], platform), tools:true };
  }
  // The conversations of this agent some process holds now, or null when the agent cannot say. Only the real server asks: a test's agents are not real ones.
  let openCache = null;
  function openNow(id) {
    const adapter = all[id];
    if (!adapter?.openNow || !fromApps || env.NODE_ENV === "test") return Promise.resolve(null);
    if (openCache && openCache.id === id && Date.now() - openCache.at < 3000) return openCache.list;
    const launch = launchOf(id);
    if (!launch) return Promise.resolve(null);
    const { command:cmd, args, env:cmdEnv } = withLaunchEnv(launch, adapter.openNow(launch));
    const list = new Promise(resolve => {
      const childEnv = prepareAgentEnv(env, cmdEnv, { platform }); delete childEnv.CLAUDE_CODE_ENTRYPOINT; delete childEnv.CLAUDECODE;
      execFile(cmd, args, { encoding:"utf8", timeout:5000, maxBuffer:4 * 1024 * 1024, env:childEnv, windowsHide:true }, (error, stdout) => {
        if (error) return resolve(null);
        try { const rows = JSON.parse(stdout); resolve(Array.isArray(rows) ? new Set(rows.filter(r => r?.pid && r.sessionId).map(r => r.sessionId)) : null); } catch { resolve(null); }
      });
    });
    openCache = { id, at:Date.now(), list };
    return list;
  }
  // What the Agent setup page checks: the command PenEcho would run, the setting that names one, how to install it and how to sign in, and the agent's app.
  function describe() {
    return Object.entries(all).filter(([id, adapter]) => adapter && !isHidden(id)).map(([id, adapter]) => {
      const launch = launchOf(id);
      const definition = appDefinition(id), app = definition && ["darwin", "win32"].includes(platform) && (appReady(id), apps.get(id));
      return {
        id, name:adapter.name, mono:adapter.mono, color:adapter.color, launch, cli:adapter.cli || "", envVar:adapter.envVar || "", configured:adapter.envVar ? String(env[adapter.envVar] || "").trim() : "",
        install:adapter.install || "", installFrom:adapter.installFrom || "", builtIn:Boolean(adapter.builtIn), signIn:adapter.signIn || null, extraFolders:adapter.extraFolders || [], picked:modelFor(id), pickedEffort:effortFor(id), access:accessOf(id), transport:transportInfo(id, launch),
        app:app?.path ? { name:definition.names[0], version:app.version || "", path:app.path, ok:!app.version || atLeast(app.version, definition.from || "0"), opensNew:!app.version || atLeast(app.version, definition.newFrom || "0"), enough:Boolean(adapter.appCounts && countApps) } : null,
      };
    });
  }
  return { available, setUpdating, whenUpdated, command, hasResumeSession, creditsRefusal, creditsRefused, clearCreditsRefusal, endRun, onModelRetry, desktop, desktopNew, openApp, appOnly, terminal, terminalLine, nameOf, launch:launchOf, classifier, canChoose, chooser, canAnswer, canReviewWithTools, answerer, reviewer, openNow, describe, useModelFile, pickModel, pickTransport, modelFor, effortFor, transportFor, transportInfo, configuredModel, configuredEffort, listCatalog, listLevels, refusal, env, reset() { cached = null; apps.clear(); found.clear(); listed.clear(); openCache = null; resetAdapters(); acpSupport.clear(); } };
}

// Compatibility exports do not load a provider until its first use.
const dshInApp = (...args) => require("./adapters/dsh.js").dshInApp(...args);
const dshSavedKeys = (...args) => require("./adapters/dsh.js").dshSavedKeys(...args);
const dshTakesFolders = (...args) => require("./adapters/dsh.js").dshTakesFolders(...args);
module.exports = { createAgents, dshInApp, dshSavedKeys, dshTakesFolders, fromFolder, accessOf };
