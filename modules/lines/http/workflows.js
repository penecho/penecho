"use strict";
// Workflows and playbooks.
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");
const LegacyFlags = require("../../projects/legacy-flags.js");
const Workflows = require("../../workflows/workflows.js");
const { loadWorkflowMarket } = require("./market.js");

function addWorkflows(door) {
  // Workflows and playbooks.
  async function workflowRoutes(req, res, url, parts, method) {
    // Workflows (workflows.js, workflow-run.js, and optional workflow-market.js)
    if (parts[0] === "workflows") {
      const wf = door.service.workflows, id = parts[1] ? decodeURIComponent(parts[1]) : "", sub = parts[2] || "";
      const isMarketRoute = id === "market" || id === "import" || id === "updates" || (parts.length === 3 && (sub === "export" || sub === "publish"));
      if (isMarketRoute) {
        const mod = loadWorkflowMarket();
        if (mod) {
          if (!door.service._workflowMarket) {
            door.service._workflowMarket = typeof mod.createWorkflowMarket === "function"
              ? mod.createWorkflowMarket({ service:door.service, send:door.send, readJson:door.readJson, failure, cloudShare:door.cloudShare })
              : typeof mod === "function"
                ? mod({ service:door.service, send:door.send, readJson:door.readJson, failure, cloudShare:door.cloudShare })
                : mod;
          }
          if (typeof door.service._workflowMarket?.handle === "function") {
            return await door.service._workflowMarket.handle(parts, method, req, res, url);
          }
        }
        throw failure("NOT_READY", "Workflow market is not available yet.", 501);
      }
      if (parts.length === 1 && method === "GET") {
        return door.send(res, 200, wf
          ? wf.snapshot()
          : { canRun:false, rules:{ ...Workflows.DEFAULT_RULES }, roles:{}, roleTimes:{}, roleFallback:{}, customRoles:[], roleNames:{ ...Workflows.BUILT_IN_ROLE_NAMES }, workflows:[], shownToAgent:0, limits:{ ...Workflows.LIMITS } });
      }
      if (!wf) throw failure("NO_WORKFLOWS", "Workflows run in PenEcho on a computer.", 409);
      const syncActive = () => {
        for (const p of door.store.projects || []) {
          if (p?.docsPath) { try { wf.syncActiveForProject(p.docsPath); } catch { /* Best effort. */ } }
        }
        door.service.changedState?.();
      };
      if (parts.length === 2 && id === "rules" && method === "PATCH") {
        const snap = wf.setRules(await door.readJson(req, 8 * 1024) || {});
        syncActive();
        return door.send(res, 200, snap);
      }
      if (parts.length === 2 && id === "roles" && method === "PUT") {
        const snap = wf.setRoles(await door.readJson(req, 16 * 1024) || {});
        door.service.changedState?.();
        return door.send(res, 200, snap);
      }
      if (parts.length === 2 && id === "order" && method === "PUT") {
        const body = await door.readJson(req, 16 * 1024) || {};
        const snap = wf.setOrder(body.ids);
        door.service.changedState?.();
        return door.send(res, 200, snap);
      }
      if (parts.length === 1 && method === "POST") {
        const created = wf.create(await door.readJson(req, 64 * 1024) || {});
        syncActive();
        return door.send(res, 200, { ...created, ...wf.snapshot() });
      }
      if (parts.length === 2 && method === "GET") {
        return door.send(res, 200, wf.detail(id));
      }
      if (parts.length === 2 && method === "PUT") {
        const saved = wf.save(id, await door.readJson(req, 600 * 1024) || {});
        syncActive();
        return door.send(res, 200, { ...saved, ...wf.snapshot() });
      }
      if (parts.length === 2 && method === "PATCH") {
        const updated = wf.patch(id, await door.readJson(req, 32 * 1024) || {});
        syncActive();
        return door.send(res, 200, updated);
      }
      if (parts.length === 2 && method === "DELETE") {
        const snap = wf.remove(id);
        syncActive();
        return door.send(res, 200, { ok:true, ...snap });
      }
      if (parts.length === 3 && sub === "restore" && method === "POST") {
        const snap = wf.restore(id);
        syncActive();
        return door.send(res, 200, { ok:true, ...snap });
      }
      return false;
    }
    // Auto Playbooks & Autopilot Rules (playbooks.js)
    if (parts[0] === "playbooks") {
      const pb = door.service.playbooks, id = parts[1] || "";
      if (parts.length === 1 && method === "GET") {
        return door.send(res, 200, pb ? { playbooks:pb.views(), rules:pb.getRules(), canRun:true } : { playbooks:[], rules:{ autoEquip:false, selfFix:false, autoFormLines:false }, canRun:false });
      }
      if (!pb) throw failure("NO_PLAYBOOKS", "Auto playbooks run in PenEcho on a computer.", 409);
      if (parts.length === 2 && id === "rules" && method === "PATCH") {
        const rawPatch = await door.readJson(req, 4096) || {};
        const patch = LegacyFlags.playbookAutoFill
          ? rawPatch
          : Object.fromEntries(Object.entries(rawPatch).filter(([k]) => k === "relevantDocs" || k === "suggestTemplates"));
        const rules = pb.setRules(patch);
        if (LegacyFlags.helperMatching && patch.semanticMatch !== undefined && door.service.semanticEncoder?.setEnabled) {
          door.service.semanticEncoder.setEnabled(rules.semanticMatch !== false);
        }
        door.service.helperDb?.markDirty?.();
        door.service.askIntent?.clear?.();
        door.service.changedState?.();
        return door.send(res, 200, { rules, playbooks:pb.views() });
      }
      if (parts.length === 2 && id === "dismiss" && method === "POST") {
        if (!LegacyFlags.playbookAutoFill) return door.send(res, 410, { code:"RETIRED", error:"Playbook dismiss has been retired." });
        pb.dismissHelper(await door.readJson(req, 4096) || {});
        return door.send(res, 200, { ok:true });
      }
      if (parts.length === 2 && method === "PATCH") {
        const updated = pb.update(id, await door.readJson(req, 16 * 1024) || {});
        door.service.helperDb?.markDirty?.();
        door.service.askIntent?.clear?.();
        door.service.changedState?.();
        return door.send(res, 200, { playbook:updated, playbooks:pb.views() });
      }
      return false;
    }
    return NEXT;
  }
  Object.assign(door, { workflowRoutes });
}

module.exports = { addWorkflows };
