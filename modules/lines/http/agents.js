"use strict";
// Agents on this computer: checks, models, saved agents, prices and quotas.
const { NEXT } = require("./next.js");
const { normalizeManualAllowKey } = require("../../agents/agent-quotas.js");
const { failure } = require("../../projects/store.js");
const UserSkill = require("../../canvas/draw.js");
const WorkflowRun = require("../../workflows/workflow-run.js");

function addAgents(door) {
  async function readPreset(req, previous) {
    const body = await door.readJson(req, 4096);
    const agent = String(body.agent ?? previous?.agent ?? "").trim(), model = String(body.model ?? previous?.model ?? "").trim();
    if (agent === "penecho" && model && (agent !== previous?.agent || model !== previous?.model)) {
      const source = door.agentList.launch(agent)?.source;
      if (!source?.models().choices.includes(model)) await source?.refresh();
      if (!source?.models().choices.includes(model)) throw failure("BAD_PRESET", "Choose a model from PenEcho Cloud.", 400);
    }
    // A level the agent says this model does not take is turned down here, where it is picked or typed, and not only when a Work starts with it.
    // Only when one of the three is changed, so a saved agent from before can still be renamed.
    const effort = String(body.effort ?? previous?.effort ?? "").trim();
    if (effort && (agent !== previous?.agent || model !== (previous?.model || "") || effort !== (previous?.effort || ""))) {
      await door.agentList.listLevels?.(agent).catch(() => null);
      const refused = door.agentList.refusal?.(agent, model, effort);
      if (refused) throw failure("BAD_PRESET", refused, 400);
    }
    return body;
  }
  // Agents on this computer: checks, models, saved agents, prices and quotas.
  async function agentRoutes(req, res, url, parts, method) {
    // Agent setup's checks, a short Try and the model an agent runs with: they run on this computer, and answer any device that may use
    // PenEcho, a tablet included (F5). The access checks above already decided who that is.
    if (parts[0] === "agents" && parts[1] === "check" && method === "GET") return door.send(res, 200, await door.agentCheck.check({ fresh:url.searchParams.get("fresh") === "1" }));
    if (parts[0] === "agents" && parts[1] === "try" && parts[2] && method === "POST") {
      // A body picks the model and effort to try, from a saved agent's form; none tries the agent as it is set up.
      const body = Number(req.headers["content-length"]) > 0 ? await door.readJson(req, 4096) : null, text = value => (typeof value === "string" ? value : "");
      const result = await door.agentCheck.tryRun(decodeURIComponent(parts[2]), body ? { model:text(body.model), effort:text(body.effort) } : undefined);
      if (result.error) throw failure("BAD_MODEL", result.error, 400);
      return door.send(res, 200, result);
    }
    // A click runs the agent's own updater.
    if (parts[0] === "agents" && parts[1] === "update" && parts[2] && method === "POST") {
      const result = await door.agentCheck.update(decodeURIComponent(parts[2]));
      if (result.error) throw failure("NO_UPDATES", result.error, 400);
      return door.send(res, 200, result);
    }
    if (parts[0] === "agents" && parts[1] === "model" && parts[2] && method === "POST") {
      const body = await door.readJson(req, 4096), text = value => (typeof value === "string" ? value : undefined);
      const result = await door.agentCheck.pickModel(decodeURIComponent(parts[2]), { model:text(body.model), effort:text(body.effort) });
      if (result.error) throw failure("BAD_MODEL", result.error, 400);
      return door.send(res, 200, result);
    }
    if (parts[0] === "agents" && parts[1] === "transport" && parts[2] && method === "POST") {
      const body = await door.readJson(req, 4096), value = typeof body?.transport === "string" ? body.transport : "";
      const result = await door.agentCheck.pickTransport(decodeURIComponent(parts[2]), value);
      if (result.error) throw failure("BAD_TRANSPORT", result.error, 400);
      return door.send(res, 200, result);
    }
    // Saved agents (F1): runner, model and effort under a name, and the one PenEcho uses when nothing else is picked.
    if (parts[0] === "agent-presets") {
      const id = decodeURIComponent(parts[1] || "");
      const list = () => door.presets.list({ pickerDetails:true });
      try {
        if (!id && method === "GET") return door.send(res, 200, list());
        if (!id && method === "POST") { const made = door.presets.add(await readPreset(req)); return door.send(res, 200, { preset:made, ...list() }); }
        if (id === "order" && method === "POST") { door.presets.order((await door.readJson(req, 16384))?.ids); return door.send(res, 200, list()); }
        if (id === "default" && method === "POST") { door.presets.setDefault((await door.readJson(req, 4096))?.id || ""); return door.send(res, 200, list()); }
        if (id === "jobs" && method === "POST") { const body = await door.readJson(req, 4096); door.presets.setJob(String(body?.job || ""), body?.id || ""); return door.send(res, 200, list()); }
        if (id && !parts[2] && method === "PATCH") { door.presets.update(id, await readPreset(req, door.presets.get(id))); return door.send(res, 200, list()); }
        if (id && !parts[2] && method === "DELETE") { door.presets.remove(id); return door.send(res, 200, list()); }
      } catch (error) { if (error.code && !error.status) error.status = 400; throw error; }
      return door.send(res, 405, { error:"Method Not Allowed" });
    }
    // Model prices, kept once for this computer: Settings → Agents → Model prices, and Statistics (apps/web/lines/prices.js). Syncing is only ever a click.
    if (parts[0] === "model-prices") {
      if (!parts[1] && method === "GET") return door.send(res, 200, door.orchestrator.modelPrices());
      if (!parts[1] && method === "POST") { door.orchestrator.setPrice(await door.readJson(req, 65536)); return door.send(res, 200, door.orchestrator.modelPrices()); }
      if (parts[1] === "sync" && !parts[2] && method === "POST") { const done = await door.syncFromCloud(); return door.send(res, 200, { ...door.orchestrator.modelPrices(), addedPrices:done.addedPrices, missed:done.missed }); }
      return door.send(res, 405, { error:"Method Not Allowed" });
    }
    // Autopilot / Orchestrator settings belong to this computer, not to one project: works even with no project open (Settings → Autopilot).
    if (parts[0] === "orchestrator" && (parts[1] === "settings" || parts[1] === "sync") && !parts[2]) {
      if (parts[1] === "settings" && method === "GET") return door.send(res, 200, door.orchestrator.settings());
      if (parts[1] === "settings" && method === "POST") return door.send(res, 200, door.orchestrator.setSettings(await door.readJson(req, 4096)));
      if (parts[1] === "sync" && method === "POST") return door.send(res, 200, await door.syncFromCloud());
      return door.send(res, 405, { error:"Method Not Allowed" });
    }
    // The drawing skill once for every project, in this user's own skill folders: what is there, add it ({ install:true }) or take it out ({ install:false }).
    if (parts[0] === "agents" && parts[1] === "skill" && !parts[2] && (method === "GET" || method === "POST")) {
      const home = door.userHome;
      if (method === "GET") return door.send(res, 200, UserSkill.userSkillStatus(home));
      const body = await door.readJson(req, 4096);
      if (typeof body?.install !== "boolean") throw failure("BAD_REQUEST", "Send { install: true } or { install: false }.");
      if (!home) throw failure("NO_HOME", "No user home folder is configured for user-level skills.", 400);
      const status = body.install ? UserSkill.installUserSkill(home, { force:true }) : UserSkill.removeUserSkill(home);
      door.service.changedState();
      return door.send(res, 200, status);
    }
    if (parts[0] === "agents" && parts[1] === "quotas" && !parts[2] && method === "GET") {
      if (url.searchParams.get("refresh") === "1") door.agentQuotas.refreshStale();
      return door.send(res, 200, door.agentQuotas.snapshot());
    }
    if (parts[0] === "agents" && parts[1] === "quotas" && parts[2] === "refresh" && !parts[3] && method === "POST") {
      const hasBody = Number(req.headers["content-length"]) > 0 || Boolean(req.headers["transfer-encoding"]);
      const body = hasBody ? await door.readJson(req, 4096) : {};
      await door.agentQuotas.refresh({ providers:Array.isArray(body?.providers) ? body.providers : undefined, wait:Boolean(body?.wait), manual:true });
      await WorkflowRun.checkWaitingWorkflows(door.service).catch(() => { /* Best effort. */ });
      return door.send(res, 200, door.agentQuotas.snapshot());
    }
    if (parts[0] === "agents" && parts[1] === "quotas" && parts[2] === "prefs" && !parts[3] && (method === "PATCH" || method === "POST")) {
      const body = await door.readJson(req, 4096);
      const snap = door.agentQuotas.updatePrefs(body);
      if (body?.autoSkipExhausted === false || body?.autoSkipCredits === false) {
        await WorkflowRun.checkWaitingWorkflows(door.service).catch(() => { /* Best effort. */ });
      }
      return door.send(res, 200, snap);
    }
    if (parts[0] === "agents" && parts[1] === "quotas" && parts[2] === "manual-allow" && !parts[3] && (method === "PATCH" || method === "POST")) {
      const body = await door.readJson(req, 4096);
      const key = normalizeManualAllowKey(body?.key);
      if (!key || typeof body?.allowed !== "boolean") {
        throw failure("BAD_REQUEST", "Send { key, allowed: true|false }.");
      }
      const snap = door.agentQuotas.setManualAllow(key, body.allowed);
      if (body.allowed) {
        await WorkflowRun.checkWaitingWorkflows(door.service, { force:true }).catch(() => { /* Best effort. */ });
      }
      return door.send(res, 200, snap);
    }
    if (parts[0] === "agents" && method === "GET") return door.send(res, 200, { agents:door.agentList.available(), thisComputer:door.isThisComputer(req), openFolderLabel:door.isThisComputer(req) ? door.folderOpener.label : "", revealFileLabel:door.isThisComputer(req) ? (door.folderOpener.revealLabel || "") : "" });
    return NEXT;
  }
  Object.assign(door, { agentRoutes });
}

module.exports = { addAgents };
