"use strict";
// An agent that asks in the middle of its turn: a question, or leave to run something.
const fs = require("node:fs");
const path = require("node:path");
const { failure, clip } = require("../../projects/store.js");
const { piRpcSteer, piRpcUiResponse, claudeControlResponse, richQuestionsOf, oneLine } = require("../../agents/activity.js");
const { declined, approvalReply, APPROVAL_METHODS } = require("../../agents/codex-server.js");
const { escalationReason } = require("../../agents/permission-escalation.js");

module.exports = class AgentQuestions {
  canInterruptResume(run) {
    return Boolean(run && !run.stopping && !this.hasPendingPrompt(run) && ["dsh", "kimi", "opencode", "codex", "claude", "antigravity", "pi", "omp", "penecho"].includes(run.agent));
  }
  answeredRequestIdsFromInput(dir) {
    const ids = new Set();
    if (!dir) return ids;
    let raw = "";
    try { raw = fs.readFileSync(path.join(dir, "input"), "utf8"); } catch { return ids; }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (!msg || typeof msg !== "object") continue;
      if (msg.type === "extension_ui_response" && msg.id !== undefined && msg.id !== null) ids.add(String(msg.id));
      else if (msg.type === "control_response" && msg.response?.request_id !== undefined && msg.response?.request_id !== null) ids.add(String(msg.response.request_id));
      else if (msg.id !== undefined && msg.id !== null && !msg.method && ("result" in msg || "error" in msg)) ids.add(String(msg.id));
    }
    return ids;
  }
  serializePendingRequests(run) {
    if (!run?.pendingRequests?.size) return [];
    const out = [];
    for (const req of run.pendingRequests.values()) {
      if (req.isSecret) continue;
      out.push({
        id:req.id,
        ...(req.rawId !== undefined ? { rawId:req.rawId } : {}),
        protocol:req.protocol || "",
        kind:req.kind || "tool",
        requestType:req.requestType || "question",
        rowId:req.rowId || "",
        at:req.at || Date.now(),
        ...(req.method ? { method:req.method } : {}),
        ...(req.toolName ? { toolName:req.toolName } : {}),
        ...(req.toolInput ? { toolInput:req.toolInput } : {}),
        ...(req.why ? { why:req.why } : {}),
        ...(req.input !== undefined ? { input:req.input } : {}),
        ...(req.expiresAt ? { expiresAt:req.expiresAt } : {}),
        isBlocking:req.isBlocking !== false,
        questions:req.questions || [],
      });
    }
    return out;
  }
  syncRunAsking(run) {
    const list = run?.pendingRequests?.size ? [...run.pendingRequests.values()] : [];
    const primary = list.find(r => r.isBlocking !== false) || list[0] || null;
    if (!primary) {
      run.asking = null;
      run.answerTool = null;
      return;
    }
    run.asking = {
      id:primary.id,
      kind:primary.kind || "tool",
      requestType:primary.requestType || "question",
      ...(primary.requestType === "approval" ? { approval:true } : {}),
      ...(primary.toolName ? { toolName:primary.toolName } : {}),
      ...(primary.toolInput ? { toolInput:primary.toolInput } : {}),
      ...(primary.why ? { why:primary.why } : {}),
      ...(primary.isSecret ? { isSecret:true } : {}),
      isBlocking:primary.isBlocking !== false,
      agent:run.agent,
      stepId:run.stepId,
      at:primary.at,
      rowId:primary.rowId,
      questions:primary.questions,
    };
    run.answerTool = primary.answer;
  }
  hasBlockingAsking(run) {
    if (run?.pendingRequests?.size) {
      for (const req of run.pendingRequests.values()) if (req.isBlocking !== false) return true;
      return false;
    }
    return Boolean(run?.asking && run.asking.isBlocking !== false);
  }
  addPendingRequest(project, slug, run, req, { silent = false } = {}) {
    run.pendingRequests ||= new Map();
    const id = String(req.id);
    const prev = run.pendingRequests.get(id);
    if (prev?.timer) clearTimeout(prev.timer);
    const at = Number(req.at) || Date.now();
    const expiresAt = Number(req.expiresAt) > 0 ? Number(req.expiresAt) : (Number(req.timeoutMs) > 0 ? at + Number(req.timeoutMs) : 0);
    if (expiresAt > 0 && expiresAt <= Date.now()) {
      run.answeredRequestIds ||= new Set();
      run.answeredRequestIds.add(id);
      if (req.rowId) this.activity.patch(project, slug, req.rowId, { state:"done", output:"Timed out" }, run.stepId);
      if (!silent) { this.keepNote(project, slug, run, true); this.sync(project); }
      return;
    }
    const entry = { ...req, id, at, ...(expiresAt ? { expiresAt } : {}) };
    if (expiresAt > 0) {
      const remaining = Math.max(1, expiresAt - Date.now());
      entry.timer = setTimeout(() => {
        this.resolvePendingRequest(project, slug, run, id, { state:"done", output:"Timed out" });
      }, remaining);
      entry.timer.unref?.();
    }
    run.pendingRequests.set(id, entry);
    this.syncRunAsking(run);
    if (!silent) {
      this.keepNote(project, slug, run, true);
      this.sync(project);
      // The Personal agent may answer it for the person meanwhile (personal.js); the card is there either way.
      this.personalLive(project, slug, run, entry);
      // The bot tells the person now, unless the Personal agent is deciding: then only if it leaves the question to them.
      if (!this.personalTakes(entry)) this.botAsked(project, slug, run, entry);
    }
  }
  resolvePendingRequest(project, slug, run, requestId, { state = "done", output = "", clearRow = true } = {}) {
    const id = String(requestId || "");
    const req = run?.pendingRequests?.get(id);
    if (!req) return false;
    if (req.timer) clearTimeout(req.timer);
    run.pendingRequests.delete(id);
    run.answeredRequestIds ||= new Set();
    run.answeredRequestIds.add(id);
    this.syncRunAsking(run);
    if (clearRow && req.rowId) this.activity.patch(project, slug, req.rowId, { state, ...(output ? { output } : {}) }, run.stepId);
    this.keepNote(project, slug, run, true);
    this.sync(project);
    return true;
  }
  clearAllPendingRequests(project, slug, run, { output = "" } = {}) {
    if (!run) return;
    if (run.pendingRequests?.size) {
      for (const req of run.pendingRequests.values()) {
        if (req.timer) clearTimeout(req.timer);
        if (output && req.rowId) this.activity.patch(project, slug, req.rowId, { state:"done", output }, run.stepId);
      }
      run.pendingRequests.clear();
    }
    run.asking = null;
    run.answerTool = null;
    this.keepNote(project, slug, run, true);
  }
  rejectPiRpcWaiters(run, message) {
    if (!run?.piRpcWaiters?.size) return;
    const err = Error(message || "Pi RPC closed.");
    for (const waiter of run.piRpcWaiters.values()) waiter.reject(err);
    run.piRpcWaiters.clear();
  }
  sendPiRpcSteer(run, child, text) {
    if (!child?.stdin?.writable || child.stdin.writableEnded || run.inputClosed) return Promise.reject(failure("STEER_UNAVAILABLE", "Its turn has ended.", 409));
    run.piRpcWaiters ||= new Map();
    run._piRpcSeq = (run._piRpcSeq || 0) + 1;
    const id = `steer-${run._piRpcSeq}`;
    return new Promise((resolve, reject) => {
      run.piRpcWaiters.set(id, { resolve, reject });
      try {
        child.stdin.write(piRpcSteer(text, Boolean(run.rpcStreaming), id));
      } catch (err) {
        run.piRpcWaiters.delete(id);
        reject(err);
      }
    });
  }
  summarizeToolInput(toolName, input) {
    const o = input && typeof input === "object" ? input : {};
    if (toolName === "Bash" && o.command) return clip(String(o.command).trim(), 1200);
    if ((toolName === "Edit" || toolName === "Write" || toolName === "Read" || toolName === "MultiEdit") && (o.file_path || o.path)) {
      const target = String(o.file_path || o.path);
      const preview = toolName === "Edit" && (o.old_string || o.new_string)
        ? `\n${clip(String(o.old_string || ""), 250)}\n→\n${clip(String(o.new_string || ""), 250)}`
        : toolName === "Write" && o.content
          ? `\n${clip(String(o.content), 400)}`
          : "";
      return clip(`${target}${preview}`, 1000);
    }
    try {
      const s = JSON.stringify(o);
      return s && s !== "{}" ? clip(s, 800) : "";
    } catch { return ""; }
  }
  restorePendingRequests(project, slug, run, list, server = null) {
    if (!Array.isArray(list) || !list.length) return;
    for (const item of list) {
      const id = String(item?.id || "");
      if (!id || run.answeredRequestIds?.has(id)) continue;
      const expiresAt = Number(item.expiresAt) > 0 ? Number(item.expiresAt) : 0;
      if (expiresAt > 0 && expiresAt <= Date.now()) {
        run.answeredRequestIds ||= new Set();
        run.answeredRequestIds.add(id);
        if (item.rowId) this.activity.patch(project, slug, item.rowId, { state:"done", output:"Timed out" }, run.stepId);
        continue;
      }
      if (item.protocol === "codex" && server) {
        const rawId = item.rawId !== undefined ? item.rawId : item.id;
        server.pendingServerRequests.set(id, { id:rawId, method:"item/tool/requestUserInput" });
        this.bindCodexPending(project, slug, run, server, { id:rawId, params:{ isBlocking:item.isBlocking } }, item.questions || [], { restored:true, rowId:item.rowId, at:item.at, expiresAt, silent:true });
      } else if (item.protocol === "codex-approval" && server) {
        const rawId = item.rawId !== undefined ? item.rawId : item.id;
        const method = item.method || "item/commandExecution/requestApproval";
        const params = item.input && typeof item.input === "object" ? item.input : {};
        server.pendingServerRequests.set(id, { id:rawId, method, params });
        this.bindCodexApprovalPending(project, slug, run, server, { id, rawId, method, params, toolName:item.toolName || "Codex action", toolInput:item.toolInput || "", why:item.why || "" }, { restored:true, rowId:item.rowId, at:item.at, expiresAt, silent:true });
      } else if (item.protocol === "pi") {
        this.bindPiPending(project, slug, run, { id, method:item.method, rowId:item.rowId, questions:item.questions || [] }, { restored:true, at:item.at, expiresAt, silent:true });
      } else if (item.protocol === "claude") {
        this.bindClaudePending(project, slug, run, { id, toolName:item.toolName || "", input:item.input || {}, requestType:item.requestType || "question", questions:item.questions || [], toolInput:item.toolInput || "", why:item.why || "" }, { restored:true, rowId:item.rowId, at:item.at, expiresAt, silent:true });
      }
    }
    this.syncRunAsking(run);
    this.keepNote(project, slug, run, true);
    this.sync(project);
  }
  extractMultiAnswers(questions, { question = "", answer = "", answers = null } = {}, { asArray = false } = {}) {
    const out = new Map();
    const hasMap = Boolean(answers && typeof answers === "object");
    if (questions.length > 1 && !hasMap) {
      throw failure("INCOMPLETE_ANSWERS", "Please answer all questions in this prompt before submitting.", 400);
    }
    for (const q of questions) {
      let val = undefined;
      if (hasMap) {
        val = answers[q.id] ?? answers[q.key] ?? answers[q.text] ?? answers[q.header];
      }
      // For multi-question prompts, never silently fill missing map entries with a scalar answer.
      if (val === undefined && questions.length === 1 && (!question || question === q.id || question === q.key || question === q.text)) {
        val = answer;
      }
      const list = Array.isArray(val) ? val.map(String).map(s => s.trim()).filter(Boolean) : [String(val ?? "").trim()].filter(Boolean);
      const resolved = list.map(item => {
        if (!Array.isArray(q.optionValues)) return item;
        const idx = (q.options || []).indexOf(item);
        return idx >= 0 && q.optionValues[idx] !== undefined ? q.optionValues[idx] : item;
      });
      if (questions.length > 1 && !resolved.length) {
        throw failure("INCOMPLETE_ANSWERS", `Missing answer for: ${q.text}`, 400);
      }
      out.set(q, asArray ? resolved : resolved.join(", "));
    }
    return out;
  }
  handleCodexServerRequest(project, slug, run, server, msg) {
    if (!msg || msg.method !== "item/tool/requestUserInput") return;
    const id = String(msg.id);
    if (run.answeredRequestIds?.has(id)) return;
    const questions = richQuestionsOf(msg.params || {});
    if (!questions.length) { server.replyServer(msg.id, { answers:{} }); return; }
    const hasSecret = questions.some(q => q.isSecret);
    // Keeper-backed runs persist stdin frames to <dir>/input on disk: fail closed for secret inputs rather than writing plaintext to disk.
    if (hasSecret && (run.child?.kept || run.keepDir)) {
      const empty = Object.fromEntries(questions.map(q => [q.id, { answers:[] }]));
      server.replyServer(msg.id, { answers:empty });
      this.activity.add(project, slug, { kind:"note", text:"Declined a secret input request because this Codex session logs stdin to disk.", step:run.stepId });
      this.sync(project);
      return;
    }
    this.bindCodexPending(project, slug, run, server, msg, questions, { restored:false });
  }
  bindCodexPending(project, slug, run, server, msg, questions, { restored = false, rowId:savedRowId = "", at = Date.now(), expiresAt = 0, silent = false } = {}) {
    const id = String(msg.id);
    const rowId = savedRowId || this.scopeActivityId(run, `codex-ask-${id}`);
    const isSecret = questions.some(q => q.isSecret);
    const isBlocking = msg.params?.isBlocking !== false;
    const timeoutMs = Number(msg.params?.autoResolutionMs) > 0 ? Number(msg.params.autoResolutionMs) : 0;
    if (!restored) {
      this.activity.add(project, slug, { kind:"tool", id:rowId, state:"running", verb:"Asked you", target:"", questions:questions.map(q => ({ text:q.text, options:q.options })), step:run.stepId });
    }
    const answer = async ({ question = "", answer:ans = "", answers = null } = {}) => {
      const extracted = this.extractMultiAnswers(questions, { question, answer:ans, answers }, { asArray:true });
      const formatted = {};
      for (const [q, list] of extracted.entries()) formatted[q.id] = { answers:list };
      const ok = server.replyServer(msg.id, { answers:formatted });
      if (!ok) throw failure("NOT_RUNNING", "That question is no longer open.", 409);
      run.heardAt = Date.now();
      this.resolvePendingRequest(project, slug, run, id, { state:"done", output:isSecret ? "[secret answer omitted]" : JSON.stringify(formatted) });
    };
    this.addPendingRequest(project, slug, run, { id, rawId:msg.id, protocol:"codex", kind:"tool", requestType:"question", rowId, at, isSecret, isBlocking, timeoutMs, expiresAt, questions, answer }, { silent });
  }
  summarizeCodexApproval(method, params) {
    const p = params && typeof params === "object" ? params : {};
    const reason = String(p.reason || "").trim();
    if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
      const cmd = Array.isArray(p.command) ? p.command.join(" ") : String(p.command || "").trim();
      const cwd = String(p.cwd || "").trim();
      const outside = /sandbox|escalat/i.test(reason);
      const toolName = outside ? "Run command outside sandbox" : "Shell command";
      const toolInput = clip([reason, cmd, cwd ? `Folder: ${cwd}` : ""].filter(Boolean).join("\n"), 1200);
      return { toolName, toolInput };
    }
    if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
      const root = String(p.grantRoot || "").trim();
      const files = p.fileChanges && typeof p.fileChanges === "object" ? Object.keys(p.fileChanges).slice(0, 12) : [];
      const toolName = "File changes";
      const toolInput = clip([reason, root ? `Folder: ${root}` : "", files.length ? `Files: ${files.join(", ")}` : ""].filter(Boolean).join("\n"), 1200);
      return { toolName, toolInput };
    }
    if (method === "item/permissions/requestApproval") {
      const perms = p.permissions && typeof p.permissions === "object" ? p.permissions : {};
      const lines = [reason];
      const fsPerms = perms.fileSystem && typeof perms.fileSystem === "object" ? perms.fileSystem : null;
      if (fsPerms) {
        if (Array.isArray(fsPerms.read) && fsPerms.read.length) lines.push(`Read: ${fsPerms.read.join(", ")}`);
        if (Array.isArray(fsPerms.write) && fsPerms.write.length) lines.push(`Write: ${fsPerms.write.join(", ")}`);
        if (Array.isArray(fsPerms.entries) && fsPerms.entries.length) {
          lines.push(...fsPerms.entries.slice(0, 10).map(e => `${e?.access || "access"}: ${e?.path?.path || e?.path?.pattern || e?.path?.value?.kind || JSON.stringify(e?.path || "")}`));
        }
      }
      if (perms.network?.enabled || perms.network === true) lines.push("Network access");
      return { toolName:"Additional permissions", toolInput:clip(lines.filter(Boolean).join("\n"), 1200) };
    }
    return { toolName:"Codex action", toolInput:clip(reason || JSON.stringify(p), 800) };
  }
  handleCodexApprovalRequest(project, slug, run, server, msg) {
    if (!msg || !APPROVAL_METHODS.has(msg.method)) return;
    const id = String(msg.id);
    if (run.answeredRequestIds?.has(id)) return;
    // Unattended sub-agent runs fail closed, matching Claude Code's residual approval handling.
    // On full access PenEcho allows it by itself unless it is very dangerous, as for Claude Code.
    const why = this.fullAccessRun(run) ? escalationReason(msg.method, msg.params) : "";
    if (this.fullAccessRun(run) && !why) {
      server.replyServer(msg.id, approvalReply(msg.method, "allow", msg.params || {}));
      run.answeredRequestIds ||= new Set();
      run.answeredRequestIds.add(id);
      run.heardAt = Date.now();
      return;
    }
    if (run.unattended || run.keepMode?.unattended) {
      server.replyServer(msg.id, declined(msg.method));
      return;
    }
    const { toolName, toolInput } = this.summarizeCodexApproval(msg.method, msg.params);
    this.bindCodexApprovalPending(project, slug, run, server, { id, rawId:msg.id, method:msg.method, params:msg.params || {}, toolName, toolInput, why }, { restored:false });
  }
  bindCodexApprovalPending(project, slug, run, server, req, { restored = false, rowId:savedRowId = "", at = Date.now(), expiresAt = 0, silent = false } = {}) {
    const id = String(req.id);
    const rowId = savedRowId || this.scopeActivityId(run, `codex-perm-${id}`);
    const toolName = req.toolName || "Codex action";
    const toolInput = req.toolInput || "";
    const approvalQuestion = {
      id:`approve-${id}`,
      text:`Allow ${toolName}${toolInput ? `: ${oneLine(toolInput, 200)}` : "?"}`,
      multiSelect:false,
      options:["Allow", "Allow for session", "Deny"],
      optionValues:["allow", "allow_session", "deny"],
    };
    if (!restored) {
      this.activity.add(project, slug, {
        kind:"tool", id:rowId, state:"running",
        verb:`Asked permission for ${toolName}`,
        target:oneLine(toolInput, 200),
        questions:[{ text:approvalQuestion.text, options:approvalQuestion.options }],
        step:run.stepId,
      });
    }
    const answer = async ({ answer:ans = "", answers = null, cancelled = false } = {}) => {
      const raw = cancelled ? "deny" : answers && typeof answers === "object" ? Object.values(answers).flat().map(String).join(" ").trim() : String(ans ?? "").trim();
      const low = raw.toLowerCase();
      const decision = low === "allow_session" || low === "allow for session" || low === "acceptforsession" || low === "session"
        ? "allow_session"
        : /^(?:allow|yes|approve|approved|accept|ok|true)$/.test(low) ? "allow" : "deny";
      const ok = server.replyServer(req.rawId, approvalReply(req.method, decision, req.params));
      if (!ok) throw failure("NOT_RUNNING", "That permission request is no longer open.", 409);
      run.heardAt = Date.now();
      this.resolvePendingRequest(project, slug, run, id, { state:"done", output:decision === "allow_session" ? "Allowed for session" : decision === "allow" ? "Allowed" : "Denied" });
    };
    this.addPendingRequest(project, slug, run, { id, rawId:req.rawId, protocol:"codex-approval", method:req.method, kind:"tool", requestType:"approval", toolName, toolInput, ...(req.why ? { why:req.why } : {}), input:req.params || {}, rowId, at, expiresAt, isBlocking:true, questions:[approvalQuestion], answer }, { silent });
  }
  handlePiAsking(project, slug, run, req) {
    if (!req?.id) return;
    if (run.answeredRequestIds?.has(String(req.id))) return;
    this.bindPiPending(project, slug, run, req, { restored:false });
  }
  bindPiPending(project, slug, run, req, { restored = false, at = Date.now(), expiresAt = 0, silent = false } = {}) {
    const id = String(req.id);
    const rowId = req.rowId || this.scopeActivityId(run, `ui-${id}`);
    const questions = req.questions || [];
    const timeoutMs = Number(req.timeout) > 0 ? Number(req.timeout) : 0;
    const answer = async ({ answer:ans = "", answers = null, cancelled = false } = {}) => {
      if (!run.child?.stdin?.writable || run.child.stdin.writableEnded || run.inputClosed) throw failure("NOT_RUNNING", "That question is no longer open.", 409);
      const chosen = answers && typeof answers === "object" ? Object.values(answers).flat().map(String).join(", ") : Array.isArray(ans) ? ans.map(String).join(", ") : String(ans ?? "");
      run.child.stdin.write(piRpcUiResponse(id, req.method, chosen, cancelled));
      run.heardAt = Date.now();
      this.resolvePendingRequest(project, slug, run, id, { state:"done", output:cancelled ? "Cancelled" : chosen });
    };
    this.addPendingRequest(project, slug, run, { id, protocol:"pi", kind:"tool", requestType:"question", method:req.method || "input", rowId, at, isBlocking:true, timeoutMs, expiresAt, questions, answer }, { silent });
  }
  handleClaudeControlRequest(project, slug, run, req) {
    if (!req?.id || req.subtype !== "can_use_tool") return;
    const id = String(req.id);
    if (run.answeredRequestIds?.has(id)) return;
    if (!run.child?.stdin?.writable || run.child.stdin.writableEnded || run.inputClosed) return;
    if (/^ask_?user_?question$/i.test(req.toolName)) {
      const questions = richQuestionsOf(req.input || {});
      this.bindClaudePending(project, slug, run, { id, toolName:req.toolName, input:req.input || {}, requestType:"question", questions }, { restored:false });
      return;
    }
    // Residual non-question permission request. On full access PenEcho allows it by itself unless it is very dangerous;
    // a dangerous one (or any one without full access) fails closed when unattended, else waits on an Allow/Deny card that says why.
    const why = this.fullAccessRun(run) ? escalationReason(req.toolName, req.input) : "";
    if (this.fullAccessRun(run) && !why) {
      run.child.stdin.write(claudeControlResponse(id, { behavior:"allow", updatedInput:req.input || {} }));
      run.answeredRequestIds ||= new Set();
      run.answeredRequestIds.add(id);
      run.heardAt = Date.now();
      return;
    }
    if (run.unattended || run.keepMode?.unattended) {
      run.child.stdin.write(claudeControlResponse(id, { behavior:"deny", message:why ? `PenEcho did not allow this on its own: ${why} Unattended runs cannot ask the person.` : "Unattended PenEcho run cannot approve residual tool permission requests." }));
      return;
    }
    const toolInput = this.summarizeToolInput(req.toolName, req.input);
    const approvalQuestion = {
      id:`approve-${id}`,
      text:`Allow ${req.toolName || "tool"}${toolInput ? `: ${toolInput}` : "?"}`,
      multiSelect:false,
      options:["Allow", "Deny"],
      optionValues:["allow", "deny"],
    };
    this.bindClaudePending(project, slug, run, { id, toolName:req.toolName, input:req.input || {}, requestType:"approval", toolInput, why, questions:[approvalQuestion] }, { restored:false });
  }
  // Full access: Claude Code in bypassPermissions, or a Codex app-server thread with approvalPolicy "never".
  fullAccessRun(run) {
    return run?.permissionMode === "bypassPermissions" || run?.keepMode?.thread?.approvalPolicy === "never";
  }
  bindClaudePending(project, slug, run, req, { restored = false, rowId:savedRowId = "", at = Date.now(), expiresAt = 0, silent = false } = {}) {
    const id = String(req.id);
    const isApproval = req.requestType === "approval";
    const rowId = savedRowId || this.scopeActivityId(run, isApproval ? `claude-perm-${id}` : `claude-ask-${id}`);
    const questions = req.questions || [];
    if (!restored) {
      this.activity.add(project, slug, {
        kind:"tool", id:rowId, state:"running",
        verb:isApproval ? `Asked permission for ${req.toolName || "tool"}` : "Asked you",
        target:isApproval ? (req.toolInput || "") : "",
        questions:questions.map(q => ({ text:q.text, options:q.options })),
        step:run.stepId,
      });
    }
    const answer = async ({ question = "", answer:ans = "", answers = null, cancelled = false } = {}) => {
      if (!run.child?.stdin?.writable || run.child.stdin.writableEnded || run.inputClosed) throw failure("NOT_RUNNING", "That question is no longer open.", 409);
      if (isApproval) {
        const raw = answers && typeof answers === "object" ? Object.values(answers).flat().map(String).join(" ") : String(ans ?? "");
        const approved = !cancelled && /^(?:allow|yes|approve|ok|true)$/i.test(raw.trim());
        run.child.stdin.write(claudeControlResponse(id, approved
          ? { behavior:"allow", updatedInput:req.input || {} }
          : { behavior:"deny", message:"Denied by user in PenEcho." }));
        run.heardAt = Date.now();
        this.resolvePendingRequest(project, slug, run, id, { state:"done", output:approved ? "Allowed" : "Denied" });
        return;
      }
      const extracted = this.extractMultiAnswers(questions, { question, answer:ans, answers }, { asArray:false });
      const map = {};
      for (const [q, val] of extracted.entries()) {
        if (val) map[q.key || q.text] = val;
      }
      run.child.stdin.write(claudeControlResponse(id, { behavior:"allow", updatedInput:{ ...(req.input || {}), answers:map } }));
      run.heardAt = Date.now();
      this.resolvePendingRequest(project, slug, run, id, { state:"done", output:JSON.stringify(map) });
    };
    this.addPendingRequest(project, slug, run, { id, protocol:"claude", kind:"tool", requestType:req.requestType || "question", toolName:req.toolName || "", toolInput:req.toolInput || "", ...(req.why ? { why:req.why } : {}), input:req.input || {}, rowId, at, expiresAt, isBlocking:true, questions, answer }, { silent });
  }
};
