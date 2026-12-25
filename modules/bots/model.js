"use strict";
const fs = require("node:fs");
const { answeringPreset } = require("../agents/ask.js");
const { spawnSync: launchSync } = require("../agents/agent-process.js");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");
const { acpBotCapability, ACP_BOT_AGENTS } = require("./acp-session.js");
const { codexBotCapability } = require("./codex-session.js");
const { claudeBotCapability, piBotCapability } = require("./cli-session.js");

const acpProbeCache = new Map();

function normalizeAgent(value) {
  return String(value || "").trim().toLowerCase();
}

function binaryKey(agent, launch) {
  const parts = [launch.command, ...(launch.prefixArgs || [])];
  const stats = parts.map(file => {
    try {
      const s = fs.statSync(file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  });
  return [agent, ...parts, ...stats].join("\0");
}

function probeAcpHelp(agent, launch, options = {}) {
  if (typeof options.helpText === "string") return options.helpText;
  if (typeof options.probe === "function") {
    return String(options.probe(launch, ["acp", "--help"]) || "");
  }
  const key = binaryKey(agent, launch);
  if (acpProbeCache.has(key)) return acpProbeCache.get(key);
  const env = prepareAgentEnv(options.env || process.env, launch.env, { platform: process.platform });
  let text = "";
  try {
    const res = launchSync(launch.command, [...(launch.prefixArgs || []), "acp", "--help"], {
      encoding: "utf8",
      timeout: 6000,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    text = `${res.stdout || ""}\n${res.stderr || ""}`;
  } catch {
    text = "";
  }
  acpProbeCache.set(key, text);
  return text;
}

function directCapability(options = {}, launch = null) {
  const hasDirectConn = Boolean(options?.connection && typeof options.connection === "object");
  const source = options?.penechoSource || launch?.source || null;
  const signedIn = source ? source.signedIn?.() !== false : false;
  const hasProvider = hasDirectConn || (signedIn && typeof source?.connection === "function");
  if (!hasProvider) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "enforced",
      reason: "Sign in to PenEcho Cloud to use this agent.",
    };
  }
  return {
    supported: true,
    transport: "direct",
    images: true,
    isolation: "enforced",
  };
}

function acpCapabilityFor(agent, launch, options = {}) {
  if (!launch || launch.app || !launch.command) {
    return {
      supported: false,
      transport: null,
      agent,
      images: false,
      isolation: "unsupported",
      reason: `${agent} ACP executable is not available on this computer.`,
    };
  }

  const initPayload = options.acpInit || (launch.agentCapabilities || launch.agent_capabilities || launch.initResult ? launch : null);
  if (initPayload) {
    const cap = acpBotCapability(agent, initPayload);
    if (!cap.supported) return cap;
    const effectiveIsolation = initPayload.isolation === "enforced" ? "enforced" : cap.isolation;
    if (effectiveIsolation !== "enforced") {
      return {
        supported: false,
        transport: null,
        agent,
        httpMcp: cap.httpMcp,
        images: cap.images,
        isolation: effectiveIsolation,
        reason: `${agent} ACP currently provides ${effectiveIsolation} isolation and cannot enforce Bot tool isolation on this installed version.`,
      };
    }
    return { ...cap, isolation: "enforced" };
  }

  const help = probeAcpHelp(agent, launch, options);
  const supportsAcp = /\b(?:Agent Client Protocol|ACP)\b/i.test(help);
  if (!supportsAcp) {
    return {
      supported: false,
      transport: null,
      agent,
      images: false,
      isolation: "unsupported",
      reason: `Installed ${agent} CLI does not advertise ACP support.`,
    };
  }

  if (agent === "antigravity") {
    return {
      supported: true,
      transport: "acp-mcp",
      agent,
      httpMcp: true,
      images: true,
      isolation: "enforced",
    };
  }

  return {
    supported: false,
    transport: null,
    agent,
    httpMcp: false,
    images: false,
    isolation: "permission-only",
    reason: `${agent} ACP currently provides permission-only isolation and cannot enforce Bot tool isolation on this installed version.`,
  };
}

function botCapability(preset = {}, launch = null, options = {}) {
  const agent = normalizeAgent(preset?.runner || preset?.agent || "");
  let effectiveLaunch = launch;
  if (!effectiveLaunch && agent && typeof options?.service?.agents?.launch === "function") {
    try { effectiveLaunch = options.service.agents.launch(agent); } catch { effectiveLaunch = null; }
  }

  if (agent === "penecho") {
    return directCapability(options, effectiveLaunch);
  }
  if (ACP_BOT_AGENTS.includes(agent)) {
    return acpCapabilityFor(agent, effectiveLaunch, options);
  }
  if (agent === "codex") {
    return codexBotCapability(preset, effectiveLaunch, options);
  }
  if (agent === "claude") {
    return claudeBotCapability(preset, effectiveLaunch, options);
  }
  if (agent === "pi" || agent === "omp") {
    return piBotCapability(agent, preset, effectiveLaunch, options);
  }

  return {
    supported: false,
    transport: null,
    images: false,
    isolation: "unsupported",
    reason: `Agent "${agent || "unknown"}" does not support native isolated Bot tools.`,
  };
}

function selection(bot, { presets, penechoSource, service } = {}) {
  presets ||= service?.presets;
  // Chat answers at low effort: measured 2026-12-18, first words 2.4 s at the default medium, 1.5 s at low.
  if (!bot.agent && penechoSource?.signedIn()) return { agent: "penecho", name: "PenEcho Cloud", effort: "low" };
  const preset = bot.agent ? presets?.get(bot.agent) : presets && answeringPreset(presets);
  if (!preset || preset.available === false || (preset.answers === false && (preset.runner || preset.agent) !== "penecho")) {
    throw Object.assign(Error("Choose an available answering agent."), { code: "BOT_NO_AGENT", status: 409 });
  }
  return preset;
}

function pickModel(bot, options) {
  const preset = selection(bot, options);
  const slow = (preset.runner || preset.agent) !== "penecho";
  return { backend: slow ? "cli" : "direct", label: preset.name || preset.agent, slow };
}

function resolveBotPreset(bot, options = {}) {
  return selection(bot, options);
}

function checkBotEligibility(bot, options = {}) {
  const preset = resolveBotPreset(bot, options);
  const agent = normalizeAgent(preset.runner || preset.agent);
  const launch = options.launch
    || (typeof options.service?.agents?.launch === "function" ? options.service.agents.launch(agent) : null);
  const capability = botCapability(preset, launch, options);
  if (!capability.supported) {
    const error = Object.assign(
      new Error(capability.reason || `${preset.name || agent || "Selected agent"} cannot run with isolated Bot tools.`),
      { code: "BOT_TOOLS_UNAVAILABLE", status: 409 },
    );
    if (options.throwOnUnsupported) throw error;
    return { ok: false, preset, launch, capability, error };
  }
  const hasImages = Boolean(options.hasImages);
  if (hasImages && capability.images === false) {
    const error = Object.assign(
      new Error(`${preset.name || agent || "Selected agent"} cannot accept image attachments.`),
      { code: "BOT_ATTACHMENT_UNSUPPORTED", status: 400 },
    );
    if (options.throwOnUnsupported) throw error;
    return { ok: false, preset, launch, capability, error };
  }
  return { ok: true, preset, launch, capability };
}

module.exports = {
  pickModel,
  selection,
  resolveBotPreset,
  checkBotEligibility,
  botCapability,
};
