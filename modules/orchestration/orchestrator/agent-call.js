"use strict";
// Calls from an agent's own session.
const F = require("../../projects/format.js");
const { failure } = require("../../projects/store.js");

function addAgentCall(orch) {
  // The agent's own call. The pass names the Line and its project; nothing else can be reached with it.
  async function agentCall(pass, args, signal, options = {}) {
    const at = {}, action = String(args?.do || "");
    let made;
    try { made = await agentOp(pass, args, signal, options, at); }
    finally {
      // Read-only helper calls (including long waits) do not invalidate any state.
      if (!orch.service.closed && at.project && orch.MUTATING_OPS.has(action)) {
        orch.service.changedState?.(action === "set-price" ? null : at.project);
      }
    }
    if (!at.project) return made;
    if (action === "decide" && Number(args.wait) > 0) {
      const lines = (made?.started || []).map(part => part.line).filter(Boolean);
      return lines.length ? { ...made, waited:await orch.waitFor(at.project, { lines, seconds:Number(args.wait) }, signal, at.session) } : made;
    }
    return ["create-line", "add-task"].includes(action) ? orch.andWait(at.project, made, args, signal, at.session) : made;
  }
  async function agentOp(pass, args, signal, { opId = "" } = {}, at = {}) {
    const token = String(pass || "");
    const action = String(args?.do || "");
    // Always consult authoritative passes.json & generations.json on disk so external revocation/removal is unconditional.
    if (token) orch.loadPasses({ strict:true });
    const held = token ? orch.passes.get(token) : null;
    if (!held && token) {
      const signed = orch.parseSignedPass(token);
      // Every active v2 pass is stored in passes.json; a verified v2 pass absent from passes.json was revoked by Stop or Delete.
      if (signed) throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
    const project = held && orch.service.store.projects.find(p => p.id === held.projectId);
    if (!project || !orch.service.isLine(project, held.slug) || !orch.isOrchestrator(project, held.slug)) throw failure("NO_PASS", "This pass is not an orchestrator's.", 403);
    const passGen = Number(held.gen) || 0;
    const passLineId = held.lineId || "";
    at.project = project; at.session = held.slug;
    if (orch.LAUNCH_OPS.has(action) && (passGen < orch.sessionGenOf(project, held.slug) || orch.service.isStoppingLine?.(project, held.slug))) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
    const cleanOpId = orch.OP_ID_OK.test(String(opId || "")) && orch.MUTATING_OPS.has(action) ? String(opId) : "";
    const run = async () => {
      const result = await orch.call(project, args, { session:held.slug, passGen, passLineId, signal });
      if (["create-line", "add-task"].includes(action) && !result?.kept) orch.usage("orchestrator-task");
      if (action === "decide") for (const part of result?.started || []) if (part.line) orch.usage("orchestrator-task");
      return result;
    };
    if (!cleanOpId) return run();
    const opKey = `${project.id}/${held.slug}/${cleanOpId}`;
    const fp = F.hashText(JSON.stringify(args || {}));
    const prior = orch.ops.get(opKey);
    if (prior) {
      if (prior.fp !== fp) throw failure("CONFLICT", "This operation ID was already used for a different request.", 409);
      if (prior.state === "done" || (!prior.state && "result" in prior)) return prior.result;
      if (prior.state === "failed") throw failure(prior.code || "ERROR", prior.message || "Operation failed.", prior.status || 500);
      const activeOp = orch.inFlightOps.get(opKey);
      if (activeOp) {
        if (activeOp.fp !== fp) throw failure("CONFLICT", "This operation ID is already in flight for a different request.", 409);
        return activeOp.promise;
      }
      // Persisted as pending from an earlier PenEcho that exited mid-operation: never re-execute blindly.
      throw failure("AMBIGUOUS_OUTCOME", "This operation was started before PenEcho restarted and its outcome is unknown. Inspect current Task state before submitting a new request.", 409);
    }
    const activeOp = orch.inFlightOps.get(opKey);
    if (activeOp) {
      if (activeOp.fp !== fp) throw failure("CONFLICT", "This operation ID is already in flight for a different request.", 409);
      return activeOp.promise;
    }
    // Write-ahead durable operation record BEFORE side effects: fail closed if the operation log cannot be written.
    orch.ops.set(opKey, { state:"pending", at:Date.now(), fp });
    try {
      orch.saveOps();
    } catch (error) {
      orch.ops.delete(opKey);
      throw failure("OP_LOG_FAILED", `Could not persist operation record before executing ${action}: ${error.message}`, 503);
    }
    const promise = (async () => {
      try {
        const result = await run();
        orch.ops.set(opKey, { state:"done", at:Date.now(), fp, result });
        try { orch.saveOps(); } catch { /* Pending WAL already prevents duplicate replay across restarts. */ }
        return result;
      } catch (error) {
        orch.ops.set(opKey, { state:"failed", at:Date.now(), fp, code:error?.code || "ERROR", status:error?.status || 500, message:error?.message || String(error) });
        try { orch.saveOps(); } catch { /* Pending WAL already prevents duplicate replay across restarts. */ }
        throw error;
      }
    })();
    orch.inFlightOps.set(opKey, { fp, promise });
    try { return await promise; }
    finally { orch.inFlightOps.delete(opKey); }
  }
  Object.assign(orch, { agentCall });
}

module.exports = { addAgentCall };
