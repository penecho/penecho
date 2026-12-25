#!/usr/bin/env node
"use strict";

const fs = require("fs");
const http = require("http");

const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { isPidAlive, listRegisteredServers, readActiveRunsFallback } = require("../../packages/platform/instance-control.js");

const { cliCandidates, cliDefinition } = require("../../packages/providers/cli-discovery.js");
const { MINIMUM_NODE_VERSION, isSupportedNodeVersion, unsupportedNodeMessage } = require("./node-version.js");
const { CONNECTION_STORE_VERSION, connectionEnvironment, readConnectionStore } = require("../../modules/models/connection-store.js");
const { maybeUpdateOnStart } = require("./update.js");
const { browserUrl, canOpenBrowser, openBrowser } = require("./open-browser.js");
const { readStartupAnswer } = require("./startup-prompt.js");

const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const PACKAGE_JSON = require("../../package.json");
const { CLI_LOGIN_COMMANDS, cliUpgradeCommand, codexBundledModels, resolveCliPreflight, runClaudePreflight, runCodexPreflight, runKimiPreflight } = require("../../packages/providers/cli-preflight.js");
const { DEFAULT_TIMEOUT_SECONDS, PROVIDER_OPTIONS, apiConfigurationIssues, configuredTimeoutSeconds, resolveDefaultCodexConfiguration, testApiConnection, testConfiguredProvider } = require("../../modules/models/connection-test.js");
const DEFAULT_PORT = 3888;
const UAT_CLOUD_ORIGIN = "https://internaltest.penecho.ai";
// One file of every part a start needs: enough to notice an installation that is not whole.
const REQUIRED_ASSETS = [
  "server.js",
  "apps/server/main.js", "modules/canvas/typeset.js", "modules/models/api-config.js",
  "modules/canvas-agent/http.js", "modules/canvas-agent/protocol.mjs", "modules/canvas-agent/runtime.mjs",
  "apps/cli/update.js", "apps/cli/configure-ui.js", "apps/cli/node-version.js",
  "packages/providers/agent-env.js", "packages/providers/cli-discovery.js", "packages/providers/cli-inspection.js", "packages/providers/kimi-cli.js", "packages/providers/kimi-acp.js", "packages/providers/codex-cli.js", "packages/providers/claude-cli.js",
  "packages/kernel/index.mjs", "packages/shared/draw.js", "modules/lines/service.js", "modules/lines/http.js",
  "public/index.html", "public/projects.html", "public/access.html", "public/widget-host.html",
  "public/vendor/penecho-dom-renderer.js", "public/vendor/architecture-runtime.js", "public/vendor/sequence-runtime.js", "public/vendor/workflow-runtime.js",
  "public/vendor/mathjax-3.2.2/es5/tex-svg.js",
  "apps/web/widget-host/scene-runtime.js", "apps/web/widget-host/visual-explainer-runtime.js",
];

function parsePort(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) throw new Error("--port must be an integer from 0 to 65535.");
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be an integer from 0 to 65535.");
  return port;
}

function parseTextOption(name, value) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${name} requires a non-empty value.`);
  if (/[\r\n\0]/.test(text)) throw new Error(`${name} contains invalid characters.`);
  return text;
}

function parseArgs(argv = []) {
  const result = { command: "start", provider: null, port: null, model: null, effort: null, config: null, uat: false, open: true, help: false, version: false };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === "doctor" || argument === "configure" || argument === "restart") {
      if (result.command !== "start") throw new Error("Only one command may be specified.");
      result.command = argument;
    } else if (argument === "--api") {
      if (result.provider && result.provider !== "api") throw new Error("--api, --kimi, --codex, and --claude cannot be used together.");
      result.provider = "api";
    } else if (argument === "--kimi") {
      if (result.provider && result.provider !== "kimi-cli") throw new Error("--api, --kimi, --codex, and --claude cannot be used together.");
      result.provider = "kimi-cli";
    } else if (argument === "--codex") {
      if (result.provider && result.provider !== "codex-cli") throw new Error("--api, --kimi, --codex, and --claude cannot be used together.");
      result.provider = "codex-cli";
    } else if (argument === "--claude") {
      if (result.provider && result.provider !== "claude-cli") throw new Error("--api, --kimi, --codex, and --claude cannot be used together.");
      result.provider = "claude-cli";
    } else if (argument === "--port") {
      if (index + 1 >= argv.length) throw new Error("--port requires a value.");
      result.port = parsePort(argv[++index]);
    } else if (argument.startsWith("--port=")) {
      result.port = parsePort(argument.slice("--port=".length));
    } else if (argument === "--model") {
      if (index + 1 >= argv.length || argv[index + 1].startsWith("--")) throw new Error("--model requires a value.");
      result.model = parseTextOption("--model", argv[++index]);
    } else if (argument.startsWith("--model=")) {
      result.model = parseTextOption("--model", argument.slice("--model=".length));
    } else if (argument === "--effort") {
      if (index + 1 >= argv.length || argv[index + 1].startsWith("--")) throw new Error("--effort requires a value.");
      result.effort = parseTextOption("--effort", argv[++index]);
    } else if (argument.startsWith("--effort=")) {
      result.effort = parseTextOption("--effort", argument.slice("--effort=".length));
    } else if (argument === "--config") {
      if (index + 1 >= argv.length || argv[index + 1].startsWith("--")) throw new Error("--config requires a file path.");
      result.config = parseTextOption("--config", argv[++index]);
    } else if (argument.startsWith("--config=")) {
      result.config = parseTextOption("--config", argument.slice("--config=".length));
    } else if (argument === "--uat") {
      result.uat = true;
    } else if (argument === "--no-open") {
      result.open = false;
    } else if (argument === "--help" || argument === "-h") {
      result.help = true;
    } else if (argument === "--version" || argument === "-v") {
      result.version = true;
    } else if (argument.startsWith("-")) {
      throw new Error(`Unknown option: ${argument}`);
    } else {
      throw new Error(`Unknown command: ${argument}`);
    }
  }
  if (result.uat && result.command !== "start" && result.command !== "restart") throw new Error("--uat is only supported when starting PenEcho.");
  return result;
}

function parseEnvText(text) {
  const values = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/i);
    if (!match) continue;
    let value = match[2];
    if (value.startsWith('"') && value.endsWith('"')) {
      try { value = JSON.parse(value); } catch { value = value.slice(1, -1); }
    } else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

function loadEnvFile(file) {
  try { return parseEnvText(fs.readFileSync(file, "utf8")); } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function normalizeProvider(value) {
  const provider = String(value || "").trim().toLowerCase();
  if (!provider) return null;
  if (provider === "api") return "api";
  if (provider === "kimi" || provider === "kimi-cli") return "kimi-cli";
  if (provider === "codex" || provider === "codex-cli") return "codex-cli";
  if (provider === "claude" || provider === "claude-cli") return "claude-cli";
  return null;
}

function resolveConfiguration(args, options = {}) {
  const sourceEnv = options.env || process.env,
    cwd = path.resolve(options.cwd || process.cwd()),
    home = path.resolve(options.home || os.homedir()),
    packageRoot = path.resolve(options.packageRoot || PACKAGE_ROOT),
    defaultStateDir = sourceEnv.PENECHO_STATE_DIR ? path.resolve(cwd, sourceEnv.PENECHO_STATE_DIR) : path.join(home, ".penecho"),
    configFile = args.config ? path.resolve(cwd, args.config) : path.join(defaultStateDir, "config.env"),
    fileEnv = loadEnvFile(configFile),
    configuredStateDir = sourceEnv.PENECHO_STATE_DIR || fileEnv.PENECHO_STATE_DIR,
    stateDir = configuredStateDir ? path.resolve(cwd, configuredStateDir) : defaultStateDir;
  const env = { ...fileEnv, ...sourceEnv };
  // Only consume migrated stores here; the server owns the one-time import.
  const connectionFile = path.join(stateDir, "connections.json");
  try {
    const store = JSON.parse(fs.readFileSync(connectionFile, "utf8"));
    if (store.version !== undefined && store.version !== CONNECTION_STORE_VERSION) throw new Error("unsupported version");
    if (store.version === CONNECTION_STORE_VERSION) {
      Object.assign(env, connectionEnvironment(readConnectionStore(connectionFile).connections[0]));
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Cannot read connections.json. Restore or repair the connection store before starting PenEcho; the existing file has been preserved.");
  }
  const providerBaseline = Object.fromEntries(Object.keys(connectionEnvironment(null)).map(key => [key, env[key] ?? ""]));
  if (args.provider) env.AI_PROVIDER = args.provider;
  if (args.port !== null) env.PORT = String(args.port);
  const provider = normalizeProvider(env.AI_PROVIDER);
  if (args.model !== null || args.effort !== null) {
    if (provider === "kimi-cli") {
      if (args.model !== null) env.KIMI_CLI_MODEL = args.model;
    } else if (provider === "codex-cli") {
      if (args.model !== null) env.CODEX_CLI_MODEL = args.model;
    } else if (provider === "claude-cli") {
      if (args.model !== null) env.CLAUDE_CLI_MODEL = args.model;
    } else {
      throw new Error("--model and --effort are only supported with Kimi, Codex, or Claude CLI mode.");
    }
    if (args.effort !== null) env.AI_EFFORT = args.effort;
  }
  // Explicit command-line choices survive the server's canonical hydration.
  const connectionOverride = {};
  if (args.provider) connectionOverride.AI_PROVIDER = args.provider;
  if (args.model !== null) connectionOverride[{ "kimi-cli":"KIMI_CLI_MODEL", "codex-cli":"CODEX_CLI_MODEL", "claude-cli":"CLAUDE_CLI_MODEL" }[provider]] = args.model;
  if (args.effort !== null) connectionOverride.AI_EFFORT = args.effort;
  env.PENECHO_CONNECTION_OVERRIDE = JSON.stringify(connectionOverride);
  if (args.uat) {
    env.PENECHO_CLOUD_ENV = "uat";
    env.PENECHO_CLOUD_ORIGIN = UAT_CLOUD_ORIGIN;
    env.PENECHO_CLOUD_STATE_DIR = path.join(stateDir, "cloud-uat");
  }
  env.PENECHO_STATE_DIR = stateDir;
  return {
    env,
    serverEnv:{ ...env, ...providerBaseline },
    cwd,
    home,
    packageRoot,
    stateDir,
    configFile,
    configExplicit:Boolean(args.config),
    configExists:fs.existsSync(configFile),
    provider,
    port: env.PORT === undefined || env.PORT === "" ? DEFAULT_PORT : parsePort(env.PORT),
  };
}

function checkAssets(packageRoot = PACKAGE_ROOT) {
  return REQUIRED_ASSETS.filter(relative => {
    try { return !fs.statSync(path.join(packageRoot, relative)).isFile(); } catch { return true; }
  });
}

function checkPortAvailable(port, host = "0.0.0.0") {
  return new Promise(resolve => {
    const server = net.createServer();
    server.unref();
    server.once("error", error => resolve({ ok: false, error: error.code || error.message }));
    server.listen({ port, host, exclusive: true }, () => server.close(error => resolve(error ? { ok: false, error: error.message } : { ok: true })));
  });
}

function serializeEnvValue(value) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9_./:@+\-=]+$/.test(text) ? text : JSON.stringify(text);
}

function writeConfigFile(file, values) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const lines = Object.keys(values).sort().map(key => `${key}=${serializeEnvValue(values[key])}`), temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch (error) { if (process.platform !== "win32") throw error; }
}

function saveConfiguration(configuration, updates = {}) {
  const saved = { ...loadEnvFile(configuration.configFile) }, legacyMappings = {
    OPENAI_API_FORMAT:"AI_API_FORMAT",
    OPENAI_API_KEY:"AI_API_KEY",
    OPENAI_API_URL:"AI_API_URL",
    OPENAI_MODEL:"AI_API_MODEL",
  };
  for (const [legacy, canonical] of Object.entries(legacyMappings)) {
    if (saved[canonical] === undefined && saved[legacy] !== undefined) saved[canonical] = saved[legacy];
  }
  const defaults = {
    AI_TIMEOUT_SECONDS:String(saved.AI_TIMEOUT_SECONDS || configuration.env.AI_TIMEOUT_SECONDS || saved.CODEX_CLI_TIMEOUT_SECONDS || saved.CLAUDE_CLI_TIMEOUT_SECONDS || configuration.env.CODEX_CLI_TIMEOUT_SECONDS || configuration.env.CLAUDE_CLI_TIMEOUT_SECONDS || DEFAULT_TIMEOUT_SECONDS),
    PENECHO_AI_IMAGE_FORMAT:String(configuration.env.PENECHO_AI_IMAGE_FORMAT || "webp"),
    AUTO_AI_DELAY_SECONDS:String(configuration.env.AUTO_AI_DELAY_SECONDS || "5"),
    HOST:String(configuration.env.HOST || "0.0.0.0"),
    PORT:String(configuration.env.PORT || configuration.port || DEFAULT_PORT),
    PENECHO_REQUEST_TRACE:String(configuration.env.PENECHO_REQUEST_TRACE || "false"),
    PENECHO_REQUEST_TRACE_LIMIT:String(configuration.env.PENECHO_REQUEST_TRACE_LIMIT || "100"),
  };
  for (const [name, value] of Object.entries(defaults)) if (saved[name] === undefined) saved[name] = value;
  for (const [name, value] of Object.entries(updates)) {
    if (value === null || value === undefined) delete saved[name];
    else {
      const text = String(value);
      if (/[\r\n\0]/.test(text)) throw new Error(`${name} contains invalid characters.`);
      saved[name] = text;
    }
  }
  for (const legacy of ["OPENAI_API_FORMAT", "OPENAI_API_KEY", "OPENAI_API_URL", "OPENAI_MODEL", "CODEX_CLI_TIMEOUT_SECONDS", "CLAUDE_CLI_TIMEOUT_SECONDS"]) delete saved[legacy];
  writeConfigFile(configuration.configFile, saved);
  for (const name of ["OPENAI_API_FORMAT", "OPENAI_API_KEY", "OPENAI_API_URL", "OPENAI_MODEL", "CODEX_CLI_TIMEOUT_SECONDS", "CLAUDE_CLI_TIMEOUT_SECONDS"]) delete configuration.env[name];
  Object.assign(configuration.env, saved);
  configuration.provider = normalizeProvider(saved.AI_PROVIDER);
  configuration.port = parsePort(saved.PORT);
  configuration.configExists = true;
  return saved;
}

async function runDoctor(args, configuration, options = {}) {
  const output = options.output || process.stdout;
  let ready = true;
  const report = (ok, message) => { output.write(`[${ok ? "ok" : "fail"}] ${message}\n`); if (!ok) ready = false; };
  report(isSupportedNodeVersion(), `Node.js ${process.versions.node} (${MINIMUM_NODE_VERSION}+ required)`);
  const missingAssets = checkAssets(configuration.packageRoot);
  report(missingAssets.length === 0, missingAssets.length ? `Missing PenEcho assets: ${missingAssets.join(", ")}` : "PenEcho assets are present");
  const port = await (options.portChecker || checkPortAvailable)(configuration.port, configuration.env.HOST || "0.0.0.0");
  report(port.ok, port.ok ? `Port ${configuration.port} is available` : `Port ${configuration.port} is unavailable (${port.error})`);
  try { report(true, `Unified model timeout is ${configuredTimeoutSeconds(configuration.env)} seconds`); }
  catch (error) { report(false, error.message); }
  report(true, `Reasoning effort is ${configuration.env.AI_EFFORT || "medium (PenEcho default)"}`);
  if (configuration.provider === "kimi-cli") report(true, `Model is ${configuration.env.KIMI_CLI_MODEL || "the Kimi Code CLI configured default"}`);
  if (configuration.provider === "codex-cli") report(true, `Model is ${configuration.env.CODEX_CLI_MODEL || "the Codex CLI default for PenEcho's isolated session"}`);
  if (configuration.provider === "claude-cli") report(true, `Model is ${configuration.env.CLAUDE_CLI_MODEL || "the Claude CLI default"}`);

  if (!configuration.provider) {
    report(false, `AI_PROVIDER must be ${PROVIDER_OPTIONS}`);
  } else if (configuration.provider === "api") {
    const issues = apiConfigurationIssues(configuration.env);
    report(issues.length === 0, issues.length ? `API configuration is incomplete: ${issues.join(", ")}. Run \`penecho\` and open Settings → Connections.` : "API configuration is ready (no paid request was made)");
  } else if (configuration.provider === "kimi-cli") {
    const kimi = await runKimiPreflight(configuration, { runner:options.runner });
    report(kimi.ok, kimi.ok ? `${kimi.version}; executable is ready (authentication is checked when Kimi handles the first request)` : kimi.error);
  } else if (configuration.provider === "codex-cli") {
    const codex = await runCodexPreflight(resolveDefaultCodexConfiguration(configuration, options), { runner: options.runner });
    report(codex.ok, codex.ok ? `${codex.version}; login is ready (no model request was made)` : codex.error);
  } else {
    const claude = await runClaudePreflight(configuration, { runner: options.runner });
    report(claude.ok, claude.ok
      ? `${claude.version}; Claude CLI reports an authenticated session, but no model request was made. If a request fails, run \`claude auth login\` and try again.`
      : claude.error);
  }
  return ready;
}

function applyConfiguration(env) {
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== null) process.env[key] = String(value);
  }
}
function closeStartedServer(server) {
  if (!server || typeof server.close !== "function" || !server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeIdleConnections?.();
  });
}

async function runPostStartUpdate(server, argv, options, output, errorOutput) {
  const updateOptions = { ...options, output, errorOutput };
  if (!updateOptions.updateFinalizer && server && typeof server.close === "function") {
    updateOptions.updateFinalizer = () => closeStartedServer(server);
  }
  return maybeUpdateOnStart(argv, updateOptions);
}

function schedulePostStartPrompts(server, argv, args, options, output, errorOutput) {
  const task = async () => {
    const update = await runPostStartUpdate(server, argv, options, output, errorOutput).catch(error => {
      errorOutput.write(`PenEcho update check failed: ${error.message}\n`);
    });
    if (!update?.updated) {
      await openStartedPage(server, args, options, output).catch(error => {
        errorOutput.write(`PenEcho browser prompt failed: ${error.message}\n`);
      });
    }
    return update;
  };
  if (options.awaitUpdateCheck) return task();
  (options.updateScheduler || setImmediate)(() => { void task(); });
  return Promise.resolve(null);
}

function cliDisplayLabel(provider) {
  return provider === "kimi-cli" ? "Kimi Code CLI" : provider === "codex-cli" ? "Codex CLI" : "Claude Code";
}

function cliRecovery(provider, issue, platform) {
  if (issue === "authentication") return { action:`Authenticate ${cliDisplayLabel(provider)}`, command:CLI_LOGIN_COMMANDS[provider] };
  return { action:`Upgrade or repair ${cliDisplayLabel(provider)}`, command:cliUpgradeCommand(provider, platform) };
}

function applyResolvedCli(configuration, server, result) {
  const item = cliDefinition(configuration.provider);
  configuration.env[item.envName] = result.executable;
  process.env[item.envName] = result.executable;
  if (typeof server?.applyCliResolution === "function") server.applyCliResolution(configuration.provider, result.executable);
}

async function runPostStartCliPreflight(server, configuration, options, output, errorOutput) {
  const result = await resolveCliPreflight(configuration, options), label = cliDisplayLabel(configuration.provider), item = cliDefinition(configuration.provider);
  if (result.ok) {
    applyResolvedCli(configuration, server, result);
    const source = result.source === "managed" ? "PenEcho-managed" : result.source === "system" ? "system" : "configured";
    output.write(`PenEcho is using the ${source} ${label} (${result.version}).\n`);
    return result;
  }
  const recovery = cliRecovery(configuration.provider, result.issue, options.platform);
  errorOutput.write(`PenEcho ${item.label} check warning: ${result.error}\n${recovery.action}:\n  ${recovery.command}\nPenEcho has started, but ${item.label} requests may fail until this is resolved. Run \`penecho doctor --${item.doctor}\` for full diagnostics.\n`);
  return result;
}

function schedulePostStartCliPreflight(server, configuration, options, output, errorOutput) {
  if (!configuration.provider?.endsWith("-cli")) return Promise.resolve(null);
  const task = runPostStartCliPreflight(server, configuration, options, output, errorOutput).catch(error => {
    const item = cliDefinition(configuration.provider), recovery = cliRecovery(configuration.provider, "execution", options.platform);
    errorOutput.write(`PenEcho ${item.label} check warning: ${error.message}\n${recovery.action}:\n  ${recovery.command}\nPenEcho has started, but ${item.label} requests may fail until this is resolved.\n`);
    return { ok:false, issue:"execution", error:error.message };
  });
  if (typeof server?.setCliResolutionTask === "function") server.setCliResolutionTask(configuration.provider, task);
  if (options.awaitCliPreflight) return task;
  return Promise.resolve(null);
}

function requestInstanceControl(record, method, pathname, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname:"127.0.0.1",
      port:Number(record.port),
      path:pathname,
      method,
      headers:{ "x-penecho-control-token":String(record.token || "") },
      timeout:timeoutMs,
    }, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { raw += chunk; });
      res.on("end", () => {
        let body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch {}
        resolve({ status:res.statusCode || 0, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("Timed out contacting the running PenEcho server.")));
    req.on("error", reject);
    req.end();
  });
}

function formatRunningJob(job) {
  if (!job || typeof job !== "object") return "- Active PenEcho job";
  if (job.kind === "canvas-ai") {
    const label = [job.agent, job.stepLabel].filter(Boolean).join(", ");
    return `- ${job.title || "Canvas AI request"}${label ? ` [${label}]` : ""}`;
  }
  const title = job.title && job.title !== job.slug ? `${job.title} (${job.key || job.slug})` : (job.key || job.slug || "Active task");
  const details = [job.stepLabel, job.agent, job.pid ? `PID ${job.pid}` : ""].filter(Boolean).join(", ");
  return `- ${title}${details ? ` [${details}]` : ""}`;
}

function mergeRunningJobs(serverRunning = [], fallbackRuns = []) {
  const merged = [], seenPids = new Set(), seenKeys = new Set();
  for (const job of [...(serverRunning || []), ...(fallbackRuns || [])]) {
    if (!job || typeof job !== "object") continue;
    const pid = Number(job.pid) || 0, key = String(job.key || "");
    if ((pid > 0 && seenPids.has(pid)) || (key && seenKeys.has(key))) continue;
    if (pid > 0) seenPids.add(pid);
    if (key) seenKeys.add(key);
    merged.push(job);
  }
  return merged;
}

function formatRunningJobsError(running) {
  const count = running.length, noun = count === 1 ? "job is" : "jobs are", pronoun = count === 1 ? "it" : "them";
  return `PenEcho cannot restart: ${count} ${noun} still running:\n${running.map(formatRunningJob).join("\n")}\nWait for ${pronoun} to finish before restarting.\n`;
}

function selectRestartTarget(servers, args, configuration) {
  if (args.port !== null) {
    return { target:servers.find(server => Number(server.port) === Number(args.port)) || null, ambiguous:false };
  }
  if (servers.length === 1) return { target:servers[0], ambiguous:false };
  if (servers.length > 1) {
    const match = servers.find(server => Number(server.port) === Number(configuration.port)) || null;
    return match ? { target:match, ambiguous:false } : { target:null, ambiguous:true };
  }
  return { target:null, ambiguous:false };
}

function stripCliOption(argv, optionNames) {
  const cleaned = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = String(argv[index] || "");
    if (optionNames.includes(arg)) { index++; continue; }
    if (optionNames.some(name => arg.startsWith(`${name}=`))) continue;
    cleaned.push(arg);
  }
  return cleaned;
}

function buildRestartArgv(targetArgv = [], restartArgs = {}, targetPort = DEFAULT_PORT) {
  let next = (Array.isArray(targetArgv) ? targetArgv : [])
    .map(String)
    .filter(arg => arg !== "restart" && arg !== "start" && arg !== "configure");
  const effectivePort = restartArgs.port !== null && restartArgs.port !== undefined ? restartArgs.port : targetPort;
  next = stripCliOption(next, ["--port"]);
  if (effectivePort !== null && effectivePort !== undefined) next.push("--port", String(effectivePort));
  if (restartArgs.config) next = [...stripCliOption(next, ["--config"]), "--config", restartArgs.config];
  if (restartArgs.provider) {
    next = next.filter(arg => !["--api", "--kimi", "--codex", "--claude"].includes(arg));
    const providerFlag = { api:"--api", "kimi-cli":"--kimi", "codex-cli":"--codex", "claude-cli":"--claude" }[restartArgs.provider];
    if (providerFlag) next.push(providerFlag);
  }
  if (restartArgs.model) next = [...stripCliOption(next, ["--model"]), "--model", restartArgs.model];
  if (restartArgs.effort) next = [...stripCliOption(next, ["--effort"]), "--effort", restartArgs.effort];
  if (restartArgs.open === false && !next.includes("--no-open")) next.push("--no-open");
  if (restartArgs.uat && !next.includes("--uat")) next.push("--uat");
  return next;
}

async function openStartedPage(server, args, options, output) {
  const url = args.open ? browserUrl(server?.address?.()) : "";
  if (!url || !canOpenBrowser({ ...options, output })) return;
  const answer = await readStartupAnswer("Open PenEcho in your browser?", { ...options, output });
  if (answer === null || !/^(?:y|yes)?$/i.test(answer)) {
    output.write(`PenEcho is running at ${url}.\n`);
    return;
  }
  if (!await (options.openBrowser || openBrowser)(url)) output.write(`Open ${url} in your browser.\n`);
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForServerStop(target, checkPortFn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pidStopped = [target.pid, target.appPid].every(pid => !pid || Number(pid) === process.pid || !isPidAlive(pid));
    const portFree = await checkPortFn(Number(target.port));
    if (pidStopped && portFree) return true;
    await delay(50);
  }
  return false;
}

async function spawnReplacementServer({ execPath, entry, argv, cwd, env, stateDir, port, timeoutMs = 15000 }) {
  return new Promise(resolve => {
    let settled = false, stderr = "";
    const finish = result => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(execPath || process.execPath, [entry, ...argv], {
      cwd:cwd || process.cwd(),
      env:{ ...env, PENECHO_EXIT_ON_SHUTDOWN:"1" },
      detached:true,
      stdio:["ignore", "ignore", "pipe"],
      windowsHide:true,
    });
    child.stderr?.on("data", chunk => {
      if (stderr.length < 4096) stderr += String(chunk);
    });
    child.once("error", error => finish({ ok:false, error:error.message }));
    child.once("exit", (code, signal) => finish({ ok:false, error:stderr.trim() || `PenEcho exited during restart (${signal || code}).` }));

    const deadline = Date.now() + timeoutMs;
    const poll = async () => {
      while (!settled && Date.now() < deadline) {
        const servers = listRegisteredServers(stateDir);
        const started = servers.find(server => [server.pid, server.appPid].some(pid => Number(pid) === Number(child.pid)) && (Number(port) === 0 || Number(server.port) === Number(port)));
        if (started) {
          child.stderr?.destroy();
          child.unref();
          return finish({ ok:true, pid:started.pid, port:started.port });
        }
        await delay(50);
      }
      if (!settled) {
        child.stderr?.destroy();
        child.unref();
        finish({ ok:false, error:stderr.trim() || "Timed out waiting for the restarted PenEcho server to become ready." });
      }
    };
    void poll();
  });
}

function readLegacyDrawPid(configuration) {
  const drawPath = process.env.PENECHO_DRAW_FILE || path.join(configuration.home || os.homedir(), ".penecho", "draw.json");
  try {
    const data = JSON.parse(fs.readFileSync(drawPath, "utf8"));
    return data && isPidAlive(data.pid) ? { pid:Number(data.pid), port:Number(data.port) } : null;
  } catch {
    return null;
  }
}

async function runRestart(args, configuration, options = {}) {
  const output = options.output || process.stdout;
  const errorOutput = options.errorOutput || process.stderr;
  const listServers = options.listRegisteredServers || listRegisteredServers;
  const readFallbackRuns = options.readActiveRunsFallback || readActiveRunsFallback;
  const controlRequest = options.controlRequest || requestInstanceControl;
  const checkPortFn = options.checkPortAvailable || checkPortAvailable;
  const spawnRestart = options.spawnRestart || spawnReplacementServer;

  const fallbackRuns = readFallbackRuns(configuration.stateDir);
  const servers = listServers(configuration.stateDir);
  const selection = selectRestartTarget(servers, args, configuration);

  if (selection.ambiguous) {
    errorOutput.write(`PenEcho has multiple running servers (ports ${servers.map(s => s.port).join(", ")}). Re-run with --port <port> to choose which one to restart.\n`);
    return 1;
  }

  const target = selection.target;
  if (!target) {
    if (fallbackRuns.length > 0) {
      errorOutput.write(formatRunningJobsError(fallbackRuns));
      return 1;
    }
    const legacy = readLegacyDrawPid(configuration);
    if (legacy && (args.port === null || Number(legacy.port) === Number(args.port))) {
      errorOutput.write(`PenEcho (PID ${legacy.pid}) is running on port ${legacy.port} without restart control registration. Stop it manually once idle and start PenEcho again.\n`);
      return 1;
    }
    const probePort = args.port !== null ? args.port : configuration.port;
    const free = probePort > 0 ? await checkPortFn(probePort) : true;
    if (!free) {
      errorOutput.write(`Port ${probePort} is already in use, but no registered PenEcho server instance was found for it.\n`);
      return 1;
    }
    errorOutput.write("No running PenEcho server was found to restart. Run `penecho` to start it.\n");
    return 1;
  }

  let statusResponse;
  try {
    statusResponse = await controlRequest(target, "GET", "/api/server/running-jobs");
  } catch (error) {
    if (fallbackRuns.length > 0) {
      errorOutput.write(formatRunningJobsError(fallbackRuns));
      return 1;
    }
    errorOutput.write(`PenEcho cannot contact the running server on port ${target.port}: ${error.message}\n`);
    return 1;
  }

  if (statusResponse.status !== 200 || !statusResponse.body?.ok) {
    if (fallbackRuns.length > 0) {
      errorOutput.write(formatRunningJobsError(fallbackRuns));
      return 1;
    }
    errorOutput.write(`PenEcho could not verify running jobs on port ${target.port}: ${statusResponse.body?.error || `HTTP ${statusResponse.status}`}\n`);
    return 1;
  }

  const running = mergeRunningJobs(statusResponse.body.running, fallbackRuns);
  if (running.length > 0) {
    errorOutput.write(formatRunningJobsError(running));
    return 1;
  }

  let shutdownResponse;
  try {
    shutdownResponse = await controlRequest(target, "POST", "/api/server/shutdown");
  } catch (error) {
    errorOutput.write(`PenEcho could not stop the running server on port ${target.port}: ${error.message}\n`);
    return 1;
  }

  if (shutdownResponse.status === 409 && shutdownResponse.body?.code === "JOBS_RUNNING") {
    errorOutput.write(formatRunningJobsError(mergeRunningJobs(shutdownResponse.body.running, fallbackRuns)));
    return 1;
  }
  if (shutdownResponse.status !== 200 || !shutdownResponse.body?.ok) {
    errorOutput.write(`PenEcho failed to stop the running server on port ${target.port}: ${shutdownResponse.body?.error || `HTTP ${shutdownResponse.status}`}\n`);
    return 1;
  }

  const stopped = options.waitForStop
    ? await options.waitForStop(target)
    : await waitForServerStop(target, checkPortFn, options.stopTimeoutMs);
  if (!stopped) {
    errorOutput.write(`PenEcho timed out waiting for the previous server (PID ${target.pid}) on port ${target.port} to stop.\n`);
    return 1;
  }

  const restartArgv = buildRestartArgv(target.argv, { ...args, config:args.config ? configuration.configFile : null }, target.port);
  const effectivePort = args.port !== null ? args.port : target.port;
  const restartEnv = {
    ...(options.env || process.env),
    PENECHO_STATE_DIR:configuration.stateDir,
    PENECHO_CONFIG_FILE:args.config ? configuration.configFile : (target.configFile || configuration.configFile),
    PENECHO_CLI_ARGV:JSON.stringify(restartArgv),
  };
  const spawned = await spawnRestart({
    execPath:target.execPath || process.execPath,
    entry:target.entry || path.join(configuration.packageRoot || PACKAGE_ROOT, "cli.js"),
    argv:restartArgv,
    cwd:target.cwd || configuration.cwd || process.cwd(),
    env:restartEnv,
    stateDir:configuration.stateDir,
    port:effectivePort,
    target,
  });
  if (!spawned?.ok) {
    errorOutput.write(`PenEcho stopped the previous server on port ${target.port}, but could not start the new one: ${spawned?.error || "unknown error"}\n`);
    return 1;
  }
  output.write(`PenEcho restarted on http://127.0.0.1:${spawned.port || effectivePort} (PID ${spawned.pid}).\n`);
  return 0;
}

function helpText() {
  return `PenEcho ${PACKAGE_JSON.version}

Usage:
  penecho [options]
  penecho bot [list|say BOT MESSAGE|watch [BOT]] [--port PORT]
  penecho restart [--port PORT] [--config FILE]
  penecho doctor [--api|--kimi|--codex|--claude] [--config FILE]
  penecho call [WHAT] [name=value …]     anything PenEcho can do, as JSON
  penecho plugin [list|new|check|pack|add|on|off|remove]
  penecho mcp tasks                      projects and Tasks as tools for an agent
  penecho mcp connect --host-id ID
  penecho mcp discover [--import FILE] [--host-id ID] [--client codex|claude|hermes|json]

Options:
  --config <file>   Read general settings from this file instead of ~/.penecho/config.env
  --api             Use API mode for this launch (set up in Settings → Connections)
  --kimi            Use the authenticated Kimi Code CLI
  --codex           Use the authenticated Codex CLI
  --claude          Use the authenticated Claude CLI
  --model <model>   Override the model for a CLI mode for this launch
  --effort <level>  Override reasoning effort for a CLI mode for this launch
  --port <port>     Override the listening port (0–65535; 0 selects a free port)
  --no-open         Skip the browser prompt
  -h, --help        Show help
  -v, --version     Show version

Run penecho, then manage AI connections in Settings → Connections.
If no usable connection exists, the connection settings open automatically.
Saved AI connections live in the state directory's connections.json.
Doctor checks configuration and CLI readiness without making a model request.
Use penecho mcp connect --help or penecho mcp discover --help for MCP options.

Examples:
  penecho
  penecho --port 3999
  penecho --config ./team.env
  penecho --codex --model gpt-5.6-sol --effort xhigh
  penecho doctor
`;
}

async function main(argv = process.argv.slice(2), options = {}) {
  if(argv[0]==="mcp"&&argv[1]==="connect")return require("../../modules/mcp/session-client.js").main(argv.slice(2),options);
  if(argv[0]==="mcp"&&argv[1]==="discover")return require("../../modules/mcp/discovery-client.js").main(argv.slice(2),options);
  if (argv[0] === "mcp" && argv.slice(1).some(argument => /^--(?:remote|host-id|fingerprint|invitation)(?:=|$)/.test(argument))) {
    (options.errorOutput || process.stderr).write("PenEcho: Invitation-based LAN MCP has been removed. Use `penecho mcp connect --host-id ID`.\n");
    return 1;
  }
  if (argv[0] === "mcp" && argv[1] === "tasks") return require("./mcp-tasks.js").serveTasks(argv.slice(2), options);
  if (argv[0] === "mcp") { require("../../modules/mcp/stdio.js").main(argv.slice(1)); return 0; }
  const output = options.output || process.stdout, errorOutput = options.errorOutput || process.stderr;
  if (argv[0] === "call" || argv[0] === "plugin") {
    try { return await (argv[0] === "call" ? require("./call.js").call : require("./plugin.js").plugin)(argv.slice(1), { output, errorOutput }); }
    catch (error) { errorOutput.write(`PenEcho: ${error.message}\n`); return 1; }
  }
  if (argv[0] === "bot" || argv[0] === "assistant") {
    if (argv[0] === "assistant") errorOutput.write("penecho assistant is now penecho bot.\n");
    try {
      return await require("./bot.js").bot(argv.slice(1), { output,server:flags => {
        const args = parseArgs(flags);
        if (args.port) return args.port;
        const config = resolveConfiguration(args,options);
        const servers = (options.listRegisteredServers || listRegisteredServers)(config.stateDir);
        const { target,ambiguous } = selectRestartTarget(servers,args,config);
        if (ambiguous) throw Error("Choose a running server with --port PORT.");
        return target?.port || config.port;
      } });
    } catch (error) { errorOutput.write(`PenEcho: ${error.message}\n`); return 1; }
  }
  let args;
  try { args = parseArgs(argv); }
  catch (error) { errorOutput.write(`PenEcho: ${error.message}\nRun \`penecho --help\` for usage.\n`); return 1; }
  if (args.help) { output.write(helpText()); return 0; }
  if (args.version) { output.write(`${PACKAGE_JSON.version}\n`); return 0; }
  if (!isSupportedNodeVersion()) {
    errorOutput.write(`${unsupportedNodeMessage()}\n`);
    return 1;
  }
  if (args.command === "start") {
    output.write(`PenEcho v${PACKAGE_JSON.version}\n`);
    if (args.uat) output.write(`PenEcho Cloud target: UAT (${UAT_CLOUD_ORIGIN})\n`);
  }
  let configuration;
  try { configuration = resolveConfiguration(args, options); }
  catch (error) { errorOutput.write(`PenEcho configuration error: ${error.message}\n`); return 1; }

  if (args.command === "doctor") return (await runDoctor(args, configuration, options)) ? 0 : 1;
  if (args.command === "restart") return runRestart(args, configuration, options);

  // Connection setup belongs to the Canvas UI and must never gate startup.
  if (args.command === "configure") configuration.env.PENECHO_OPEN_CONNECTIONS = "true";
  configuration.env.PENECHO_CONFIG_FILE = configuration.configFile;
  Object.assign(configuration.serverEnv, {
    PENECHO_CONFIG_FILE:configuration.configFile,
    PENECHO_OPEN_CONNECTIONS:configuration.env.PENECHO_OPEN_CONNECTIONS || "",
    PENECHO_CLI_ARGV:JSON.stringify(argv),
  });
  applyConfiguration(configuration.serverEnv);
  let startedServer;
  if (options.startServer) {
    startedServer = await options.startServer({ ...configuration, env:configuration.serverEnv });
    await schedulePostStartCliPreflight(startedServer, configuration, options, output, errorOutput);
    const update = await schedulePostStartPrompts(startedServer, argv, args, options, output, errorOutput);
    if (update?.exitCode) return update.exitCode;
  } else {
    startedServer = require("../../server.js");
    // A port already taken (often by PenEcho Desktop) is said plainly instead of crashing with a stack trace.
    if (typeof startedServer?.on === "function") {
      const onStartError = error => {
        if (startedServer.listening) { errorOutput.write(`PenEcho server error: ${error?.message || error}\n`); return; }
        const port = process.env.PORT || 3888;
        const reason = error?.code === "EADDRINUSE" ? `Port ${port} is already in use. Another PenEcho (or PenEcho Desktop) may be running; open it, or start this one with --port <port>.`
          : error?.code === "EACCES" ? `PenEcho is not allowed to use port ${port}. Start it with --port <port>.`
          : `PenEcho could not start: ${error?.message || error}`;
        errorOutput.write(`${reason}\n`);
        process.exit(1);
      };
      startedServer.on("error", onStartError);
    }
    const schedule = () => {
      void schedulePostStartCliPreflight(startedServer, configuration, options, output, errorOutput);
      void schedulePostStartPrompts(startedServer, argv, args, options, output, errorOutput);
    };
    if (startedServer?.listening) schedule();
    else if (typeof startedServer?.once === "function") startedServer.once("listening", schedule);
  }
  return 0;
}

if (require.main === module) {
  main().then(code => { if (code) process.exitCode = code; }).catch(error => {
    console.error(`PenEcho: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  apiConfigurationIssues,
  buildRestartArgv,
  checkAssets,
  checkPortAvailable,
  cliCandidates,
  codexBundledModels,
  configuredTimeoutSeconds,
  helpText,
  loadEnvFile,
  main,
  parseArgs,
  parseEnvText,
  resolveConfiguration,
  resolveCliPreflight,
  runCodexPreflight,
  runClaudePreflight,
  runKimiPreflight,
  runDoctor,
  runRestart,
  saveConfiguration,
  testConfiguredProvider,
  testApiConnection,
  writeConfigFile,
};
