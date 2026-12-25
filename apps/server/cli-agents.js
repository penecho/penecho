"use strict";
// Finding a coding agent's program on this computer, and again when it moved.
const os = require("os");
const { callCodexCli } = require("../../packages/providers/codex-cli.js");
const { inspectCli } = require("../../packages/providers/cli-inspection.js");
const { CLOUD_STATE_DIRECTORY, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { log } = require("./log.js");

const CLI_RESOLUTION_TASKS = new Map();
const CLI_RUNTIME_RESOLUTIONS = new Map();
const CLI_RECOVERY_TASKS = new Map();
function setCliResolutionTask(provider, task) {
  if (!["kimi-cli", "codex-cli", "claude-cli"].includes(provider) || !task?.then) return;
  const tracked = Promise.resolve(task), forget = () => { if (CLI_RESOLUTION_TASKS.get(provider) === tracked) CLI_RESOLUTION_TASKS.delete(provider); };
  CLI_RESOLUTION_TASKS.set(provider, tracked);
  tracked.then(forget, forget);
}
function cliProviderExecutable(provider) {
  if (provider?.provider === "kimi-cli") return String(provider.kimi?.executable || "kimi").trim() || "kimi";
  if (provider?.provider === "codex-cli") return String(provider.codex?.executable || "codex").trim() || "codex";
  if (provider?.provider === "claude-cli") return String(provider.claude?.executable || "claude").trim() || "claude";
  return "";
}
function cliRuntimeResolutionKey(provider) {
  const executable = cliProviderExecutable(provider);
  return provider?.local && executable ? `${provider.provider}\0${executable}` : "";
}
function cliProviderWithExecutable(provider, executable) {
  const selected = String(executable || "").trim();
  if (!provider?.local || !selected) return provider;
  const key = provider.provider === "kimi-cli" ? "kimi" : provider.provider === "codex-cli" ? "codex" : provider.provider === "claude-cli" ? "claude" : "";
  return key ? { ...provider, [key]:{ ...provider[key], executable:selected }, local:{ ...provider.local, executable:selected } } : provider;
}
function rememberCliRuntimeResolution(provider, executable) {
  const key = cliRuntimeResolutionKey(provider), selected = String(executable || "").trim();
  if (key && selected) CLI_RUNTIME_RESOLUTIONS.set(key, selected);
}
function forgetCliRuntimeResolution(provider) {
  const key = cliRuntimeResolutionKey(provider);
  if (key) CLI_RUNTIME_RESOLUTIONS.delete(key);
}
async function resolvedCliProvider(provider) {
  if (!provider?.local) return provider;
  const runtimeExecutable = CLI_RUNTIME_RESOLUTIONS.get(cliRuntimeResolutionKey(provider));
  if (runtimeExecutable) return cliProviderWithExecutable(provider, runtimeExecutable);
  const task = CLI_RESOLUTION_TASKS.get(provider.provider);
  if (!task) return provider;
  const result = await task.catch(() => null);
  if (!result?.ok || !result.executable) return provider;
  rememberCliRuntimeResolution(provider, result.executable);
  return cliProviderWithExecutable(provider, result.executable);
}
function cliExecutableUnavailable(error) {
  const message = String(error?.message || "");
  return ["ENOENT", "EACCES", "ENOEXEC"].includes(error?.code)
    || /CLI was not found|CLI path is not a file|Windows batch wrappers are unsupported|spawn[^\r\n]*\b(?:ENOENT|EACCES|ENOEXEC)\b|no such file or directory|permission denied/i.test(message);
}
function cliRecoveryFailure(provider, status) {
  const label = provider?.local?.label || "CLI";
  const state = String(status?.state || "repair_required");
  const message = state === "auth_required"
    ? `${label} is not logged in. Run \`${provider?.local?.doctor || provider?.provider?.replace("-cli", "") || "codex"} login\` first.`
    : state === "missing"
      ? `${label} was not found.`
      : `${label} could not pass its executable and login checks.`;
  return Object.assign(new Error(message), { code:"PENECHO_CLI_RECOVERY_FAILED", cliState:state });
}
async function recoverDirectCliProvider(provider) {
  const key = cliRuntimeResolutionKey(provider);
  if (!key || provider.provider !== "codex-cli") throw cliRecoveryFailure(provider, { state:"missing" });
  let task = CLI_RECOVERY_TASKS.get(key);
  if (!task) {
    task = (async () => {
      const status = await inspectConnectionCli(provider.provider, { configuredPath:cliProviderExecutable(provider) });
      if (status?.state !== "ready" || !status.executable) {
        log({ type:"cli-auto-recovery-failed", provider:provider.provider, state:String(status?.state || "repair_required") });
        throw cliRecoveryFailure(provider, status);
      }
      rememberCliRuntimeResolution(provider, status.executable);
      log({ type:"cli-auto-recovery", provider:provider.provider, source:status.source || "discovered", version:String(status.version || "").slice(0, 120) });
      return cliProviderWithExecutable(provider, status.executable);
    })();
    CLI_RECOVERY_TASKS.set(key, task);
  }
  try { return await task; }
  finally { if (CLI_RECOVERY_TASKS.get(key) === task) CLI_RECOVERY_TASKS.delete(key); }
}
async function callCodexCliWithRecovery(provider, options) {
  let selectedProvider = await resolvedCliProvider(provider);
  try { return await callCodexCli({ ...selectedProvider.codex, ...options }); }
  catch (error) {
    if (!cliExecutableUnavailable(error) || options?.signal?.aborted) throw error;
    forgetCliRuntimeResolution(provider);
    try { selectedProvider = await recoverDirectCliProvider(provider); }
    catch (recoveryError) {
      if (recoveryError?.cliState && recoveryError.cliState !== "missing") throw recoveryError;
      throw error;
    }
    if (options?.signal?.aborted) throw error;
    return callCodexCli({ ...selectedProvider.codex, ...options });
  }
}
function cliInstallationGuidance(provider) {
  if (provider === "kimi-cli") return "Install Kimi Code CLI, then run `kimi login`. macOS/Linux: curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash. Windows PowerShell: irm https://code.kimi.com/kimi-code/install.ps1 | iex.";
  if (provider === "codex-cli") return "Install Codex CLI, then run `codex login`. macOS/Linux: curl -fsSL https://chatgpt.com/codex/install.sh | sh. Windows PowerShell: irm https://chatgpt.com/codex/install.ps1 | iex.";
  if (provider === "claude-cli") return "Install Claude Code, then run `claude auth login`. macOS/Linux: curl -fsSL https://claude.ai/install.sh | bash. Windows PowerShell: irm https://claude.ai/install.ps1 | iex.";
  return "";
}
async function inspectConnectionCli(provider, options = {}) {
  return inspectCli(provider, { env:process.env, home:process.env.HOME || process.env.USERPROFILE || os.homedir(), stateDir:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, cwd:process.cwd(), ...options });
}
function cliConnectionIssue(error) {
  const message = String(error?.message || "");
  if (/not found|not available|path is not a file|does not exist|no such file|executable.*(?:missing|not)|\bENOENT\b/i.test(message)) return "missing";
  if (/unauthorized|unauthenticated|authentication|not logged|log in|login required|invalid api key|\b401\b/i.test(message)) return "auth_required";
  return "request_failed";
}

module.exports = { setCliResolutionTask, resolvedCliProvider, callCodexCliWithRecovery, inspectConnectionCli, cliInstallationGuidance, cliConnectionIssue };
