"use strict";
// Is an agent's command line program installed, new enough and signed in? Asked by the command line, the server and Settings.
const { spawn } = require("child_process");
const { prepareCodexEnv, resolveCodexLaunch } = require("./codex-cli.js");
const { prepareAgentEnv } = require("./agent-env.js");
const { resolveClaudeLaunch } = require("./claude-cli.js");
const { resolveKimiLaunch } = require("./kimi-cli.js");
const { cliCandidates, cliDefinition } = require("./cli-discovery.js");

const MAX_COMMAND_OUTPUT = 1024 * 1024;
const CLI_UPGRADE_COMMANDS = Object.freeze({
  "kimi-cli":Object.freeze({ posix:"curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash", win32:"irm https://code.kimi.com/kimi-code/install.ps1 | iex" }),
  "codex-cli":Object.freeze({ posix:"curl -fsSL https://chatgpt.com/codex/install.sh | sh", win32:"irm https://chatgpt.com/codex/install.ps1 | iex" }),
  "claude-cli":Object.freeze({ posix:"curl -fsSL https://claude.ai/install.sh | bash", win32:"irm https://claude.ai/install.ps1 | iex" }),
});
const CLI_LOGIN_COMMANDS = Object.freeze({ "kimi-cli":"kimi login", "codex-cli":"codex login", "claude-cli":"claude auth login" });
const CLI_PREFLIGHT_TIMEOUT_MS = 30000;
function cliUpgradeCommand(provider, platform = process.platform) {
  const commands = CLI_UPGRADE_COMMANDS[provider];
  if (!commands) throw new Error("Choose Kimi CLI, Codex CLI, or Claude CLI.");
  return platform === "win32" ? commands.win32 : commands.posix;
}
function runCaptured(launch, args, options = {}) {
  const timeoutMs = options.timeoutMs || CLI_PREFLIGHT_TIMEOUT_MS;
  const baseEnv = options.env || process.env;
  const env = launch.env ? { ...baseEnv, ...launch.env } : baseEnv;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(launch.command, [...launch.prefixArgs, ...args], {
        cwd: options.cwd || process.cwd(), env,
        stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false,
      });
    } catch (error) { reject(error); return; }
    let stdout = "", stderr = "", overflow = false, settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`Command timed out after ${timeoutMs} ms.`));
    }, timeoutMs);
    const capture = (target) => chunk => {
      if (overflow) return;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) + chunk.length > MAX_COMMAND_OUTPUT) {
        overflow = true;
        try { child.kill(); } catch {}
        return;
      }
      if (target === "stdout") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
    };
    child.stdout.on("data", capture("stdout"));
    child.stderr.on("data", capture("stderr"));
    child.once("error", error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (overflow) reject(new Error("Command produced too much output."));
      else resolve({ code, stdout, stderr });
    });
  });
}
async function runCodexPreflight(configuration, options = {}) {
  const runner = options.runner || runCaptured;
  let launch;
  try { launch = resolveCodexLaunch(configuration.env.CODEX_CLI_PATH || "codex", configuration.env); }
  catch (error) { return { ok:false, issue:/not found|not a file/i.test(error.message) ? "missing" : "execution", error:error.message }; }
  let versionText = "";
  const codexEnv = prepareCodexEnv(configuration.env, null, { platform:process.platform });
  try {
    const version = await runner(launch, ["--version"], { cwd: configuration.cwd, env: codexEnv, timeoutMs: CLI_PREFLIGHT_TIMEOUT_MS });
    if (version.code !== 0) return { ok:false, issue:"execution", error:"Codex CLI could not report its version." };
    versionText = (version.stdout || version.stderr).trim().split(/\r?\n/, 1)[0] || "Codex CLI";
    const login = await runner(launch, ["login", "status"], { cwd: configuration.cwd, env: codexEnv, timeoutMs: CLI_PREFLIGHT_TIMEOUT_MS });
    if (login.code !== 0) {
      const diagnostic = `${login.stdout || ""}\n${login.stderr || ""}`;
      if (/not logged in|not authenticated|authentication required|login required/i.test(diagnostic)) return { ok:false, issue:"authentication", error:"Codex CLI is not logged in.", version:versionText };
      return { ok:false, issue:"execution", error:"Codex CLI could not complete its login check.", version:versionText };
    }
    return { ok:true, version:versionText };
  } catch (error) { return { ok:false, issue:"execution", error:`Codex CLI check failed: ${error.message}`, ...(versionText ? { version:versionText } : {}) }; }
}
async function codexBundledModels(configuration, options = {}) {
  const runner = options.runner || runCaptured;
  let launch;
  try { launch = resolveCodexLaunch(configuration.env.CODEX_CLI_PATH || "codex", configuration.env); }
  catch (error) { throw new Error(error.message); }
  const codexEnv = prepareCodexEnv(configuration.env, null, { platform:process.platform });
  const result = await runner(launch, ["debug", "models", "--bundled"], { cwd:configuration.cwd, env:codexEnv, timeoutMs:CLI_PREFLIGHT_TIMEOUT_MS });
  if (result.code !== 0) throw new Error("Codex CLI could not read its bundled model catalog. Upgrade Codex with `npm install -g @openai/codex@latest`.");
  let catalog;
  try { catalog = JSON.parse(result.stdout); }
  catch { throw new Error("Codex CLI returned an invalid bundled model catalog. Upgrade Codex with `npm install -g @openai/codex@latest`."); }
  if (!Array.isArray(catalog?.models)) throw new Error("Codex CLI bundled model catalog is missing its model list.");
  return catalog.models.map(item => String(item?.slug || "").trim()).filter(Boolean);
}
async function runClaudePreflight(configuration, options = {}) {
  const runner = options.runner || runCaptured;
  let launch;
  try { launch = resolveClaudeLaunch(configuration.env.CLAUDE_CLI_PATH || "claude", configuration.env); }
  catch (error) { return { ok:false, issue:/not found|not a file/i.test(error.message) ? "missing" : "execution", error:error.message }; }
  const claudeEnv = prepareAgentEnv(configuration.env, null, { platform:process.platform });
  try {
    const version = await runner(launch, ["--version"], { cwd: configuration.cwd, env: claudeEnv, timeoutMs: CLI_PREFLIGHT_TIMEOUT_MS });
    if (version.code !== 0) return { ok:false, issue:"execution", error:"Claude CLI could not report its version." };
    const login = await runner(launch, ["auth", "status"], { cwd: configuration.cwd, env: claudeEnv, timeoutMs: CLI_PREFLIGHT_TIMEOUT_MS });
    const authOutputs = [login.stdout, login.stderr].map(value => String(value || "").trim()).filter(Boolean);
    const loggedOut = authOutputs.some(output => {
      try {
        const parsed = JSON.parse(output);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.loggedIn === false;
      } catch { return false; }
    });
    if (loggedOut) return { ok:false, issue:"authentication", error:"Claude CLI is not logged in." };
    if (login.code !== 0) {
      const diagnostic = `${login.stdout || ""}\n${login.stderr || ""}`;
      if (/not logged in|not authenticated|authentication required|login required/i.test(diagnostic)) return { ok:false, issue:"authentication", error:"Claude CLI is not logged in." };
      return { ok:false, issue:"execution", error:"Claude CLI could not complete its authentication check." };
    }
    return { ok: true, version: (version.stdout || version.stderr).trim().split(/\r?\n/, 1)[0] || "Claude CLI" };
  } catch (error) { return { ok:false, issue:"execution", error:`Claude CLI check failed: ${error.message}` }; }
}
async function runKimiPreflight(configuration, options = {}) {
  const runner = options.runner || runCaptured;
  let launch;
  try { launch = resolveKimiLaunch(configuration.env.KIMI_CLI_PATH || "kimi", configuration.env); }
  catch (error) { return { ok:false, issue:/not found|not a file/i.test(error.message) ? "missing" : "execution", error:error.message }; }
  try {
    const env = prepareAgentEnv(configuration.env, { KIMI_CODE_NO_AUTO_UPDATE:"1" }, { platform:process.platform }),
      version = await runner(launch, ["--version"], { cwd:configuration.cwd, env, timeoutMs:CLI_PREFLIGHT_TIMEOUT_MS });
    if (version.code !== 0) return { ok:false, issue:"execution", error:"Kimi Code CLI could not report its version." };
    return { ok:true, version:(version.stdout || version.stderr).trim().split(/\r?\n/, 1)[0] || "Kimi Code CLI" };
  } catch (error) {
    return { ok:false, issue:"execution", error:`Kimi Code CLI check failed: ${error.message}` };
  }
}
function providerPreflight(provider) {
  if (provider === "kimi-cli") return runKimiPreflight;
  if (provider === "codex-cli") return runCodexPreflight;
  if (provider === "claude-cli") return runClaudePreflight;
  throw new Error("Choose Kimi CLI, Codex CLI, or Claude CLI.");
}
async function resolveCliPreflight(configuration, options = {}) {
  const provider = configuration.provider, item = cliDefinition(provider), candidates = options.candidates || cliCandidates(provider, {
    env:configuration.env, home:configuration.home, stateDir:configuration.stateDir, platform:options.platform,
    configuredPath:configuration.env[item.envName],
  }), failures = [], preflight = providerPreflight(provider);
  if (!candidates.length) return { ok:false, issue:"missing", error:`${item.label} CLI was not found.`, failures };
  for (const candidate of candidates) {
    const candidateConfiguration = { ...configuration, env:{ ...configuration.env, [item.envName]:candidate.executable } },
      result = await preflight(candidateConfiguration, { runner:options.runner });
    if (result.ok) return { ...result, executable:candidate.executable, source:candidate.source, failures };
    failures.push({ ...result, executable:candidate.executable, source:candidate.source });
  }
  const selected = failures.find(failure => failure.issue === "authentication") || failures[0];
  return { ...selected, failures };
}

module.exports = { CLI_UPGRADE_COMMANDS, CLI_LOGIN_COMMANDS, CLI_PREFLIGHT_TIMEOUT_MS, MAX_COMMAND_OUTPUT, cliUpgradeCommand, runCaptured, runCodexPreflight, codexBundledModels, runClaudePreflight, runKimiPreflight, providerPreflight, resolveCliPreflight };
