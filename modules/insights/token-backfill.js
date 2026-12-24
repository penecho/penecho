"use strict";
// Works that ran before PenEcho saved token evidence still left the agent's own usage reports in the run log
// (runs/<project>/<line>.log). This reads them back with the same rules as a live run. No model is called.
const Tokens = require("./token-evidence.js");

const HEAD = /^--- (\d{4}-\d\d-\d\d \d\d:\d\d) (.+) \(([^()]+)\)$/;
// Only lines that can carry usage or a tool result are parsed; the rest of a large log is skipped by a cheap text test.
const USEFUL = /"(?:thread\/tokenUsage\/updated|assistant|result|init|message_end|turn\.completed|tool_result|item\/completed|status|step_finish|tool_use|tool_call|tool_call_update|step_update|acp_prompt_usage|tool_execution_start|tool_execution_end|session\.resume_hint)"/;

// Each "--- <time> <Work label> (<agent>)" header starts one run of that Work.
function sections(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || "").split("\n")) {
    const head = line.match(HEAD);
    if (head) { cur = { at:head[1], label:head[2], agent:head[3], records:[] }; out.push(cur); continue; }
    if (!cur || line[0] !== "{" || !USEFUL.test(line)) continue;
    try { cur.records.push(JSON.parse(line)); } catch { /* A cut-off line is skipped. */ }
  }
  // A Codex thread resumed in a later run counts from where its last run ended.
  const totals = new Map();
  for (const s of out) {
    const notes = s.records.filter(o => o.method === "thread/tokenUsage/updated" && o.params?.tokenUsage?.total);
    const thread = notes[0]?.params.threadId;
    if (thread && totals.has(thread)) s.priorTotal = totals.get(thread);
    if (notes.length) totals.set(thread, Tokens.normalize(notes.at(-1).params.tokenUsage.total));
  }
  // A run ends, at the latest, where the next one in the log starts.
  out.forEach((s, i) => { s.until = out[i + 1]?.at || ""; });
  return out;
}
const labelTime = label => { const t = Date.parse(String(label || "").replace(" ", "T")); return Number.isFinite(t) ? t : 0; };

// Kimi prints no usage; `kimi(sessionId, since, until)` returns the records its own log keeps for that time.
// The log gives times to the minute, so a run is read from the start of its minute.
function withKimi(run, kimi) {
  if (run.agent !== "kimi" || !kimi) return run.records;
  const id = run.records.find(o => o.type === "session.resume_hint" && o.session_id)?.session_id;
  const since = labelTime(run.at), until = labelTime(run.until) || Infinity;
  return id && since ? [...run.records, ...kimi(id, since, until)] : run.records;
}
// Kimi's records and OpenCode's usage carry their own times; for the rest, the run's start is all the log has.
const when = (o, start) => (o.type === "usage.record" && Number.isFinite(o.time) && o.time) || (o.type === "step_finish" && Number.isFinite(o.timestamp) && o.timestamp) || start;
// One evidence file for a Work, with one attempt per run of it in the log. Returns null when nothing was measured.
function evidenceFor({ workId, runs, model = "", log = "", kimi = null, cwd = "" }) {
  if (!runs.length) return null;
  const at = labelTime(runs[0].at) || Date.now();
  const e = Tokens.create({ workId, taskId:"", taskMode:"earlier", continuedFromWork:"", baseline:null, manifest:"", at });
  e.startup = { status:"earlier", reason:"Ran before PenEcho chose the context for each task", baseline:null, first:null, difference:null };
  e.backfilled = { source:"PenEcho run log", log, at:Date.now() };
  for (const run of runs) {
    const start = labelTime(run.at) || at;
    const note = run.records.find(o => o.method === "thread/tokenUsage/updated");
    const usage = note?.params?.tokenUsage, total = usage && Tokens.normalize(usage.total), last = usage && Tokens.normalize(usage.last);
    // A resumed Codex thread counts from its earlier total: from its last run in this log, or else from before its first request here.
    const before = total && last ? Object.fromEntries(Object.keys(total).map(k => [k, total[k] != null && last[k] != null ? total[k] - last[k] : null])) : null;
    const cumulative = run.priorTotal || before;
    const a = Tokens.startAttempt(e, { agent:run.agent, config:"", resumed:Boolean(cumulative), cumulative, cwd, at:start });
    // Times are the run's start: the log has no time on each line.
    for (const o of withKimi(run, kimi)) Tokens.observe(e, a, o, { threadId:note?.params?.threadId || "", turnId:"", at:when(o, start) });
    if (model) Tokens.recordModel(e, a, model);
    Tokens.finish(e, a, start);
    e.startup = { status:"earlier", reason:"Ran before PenEcho chose the context for each task", baseline:null, first:null, difference:null };
  }
  e.attempts = e.attempts.filter(a => a.requests.length || a.totals.inputTokens != null);
  return e.attempts.length ? e : null;
}

// Evidence saved before PenEcho recorded what each Work read, or all of it, gets its reads from the same log.
// Each saved attempt is matched to a run of the log by its first request, or else by its place and request count.
// Returns the evidence with reads, or null when any attempt has no clear match, or a log cut short holds fewer reads than were
// recorded: then the reads stay as they were.
function withReads(evidence, fromLog) {
  if (!evidence?.attempts?.length || !fromLog?.attempts?.length) return null;
  const used = new Set(), out = [], recorded = Tokens.readsRecorded(evidence);
  for (const [i, a] of evidence.attempts.entries()) {
    const first = a.requests[0]?.id;
    let match = fromLog.attempts.findIndex((b, j) => !used.has(j) && first && b.requests[0]?.id === first);
    if (match < 0 && fromLog.attempts[i] && !used.has(i) && fromLog.attempts[i].requests.length === a.requests.length) match = i;
    if (match < 0 || recorded && (fromLog.attempts[match].reads || []).length < a.reads.length) return null;
    used.add(match); out.push({ ...a, reads:fromLog.attempts[match].reads || [] });
  }
  return { ...evidence, attempts:out, readsVersion:Tokens.READS_VERSION };
}

// Claude evidence saved while a later turn's result replaced the Work's totals with that turn's alone (often all zero) gets the whole
// run's totals back from the same log. Each saved attempt is matched by its first request; a field only ever grows.
// Returns the evidence with its totals mended, or null when nothing changes.
function withTotals(evidence, fromLog) {
  if (!evidence?.attempts?.length || !fromLog?.attempts?.length) return null;
  let changed = false;
  const attempts = evidence.attempts.map(a => {
    const first = a.requests[0]?.id, b = first && a.agent === "claude" ? fromLog.attempts.find(x => x.requests[0]?.id === first) : null;
    if (!b?.reported) return a;
    const totals = Object.fromEntries(Object.entries(a.totals).map(([k, v]) => [k, Number.isSafeInteger(b.totals[k]) && b.totals[k] > (v ?? -1) ? b.totals[k] : v]));
    if (Object.keys(totals).every(k => totals[k] === a.totals[k])) return a;
    changed = true;
    // Period totals add up usage events, so what is mended is one more event, at the attempt's end.
    const at = a.endedAt || a.requests.at(-1)?.at || a.startedAt, gain = Object.fromEntries(Object.keys(totals).map(k => [k, Number.isSafeInteger(totals[k]) ? totals[k] - (a.totals[k] || 0) : null]));
    return { ...a, totals, reported:b.reported, events:[...(a.events || []), { at, ...gain }] };
  });
  return changed ? { ...evidence, attempts, totalsMended:{ source:"PenEcho run log", at:Date.now() } } : null;
}

// Evidence saved while PenEcho could not yet read an agent's usage (OpenCode, dsh, Antigravity, Kimi before version 3) has the Work's task
// and what it was compared with, but no request. The log's attempts fill it in, one for one, and the comparison is made again.
// Returns null when the attempts do not pair up.
function withUsage(evidence, fromLog) {
  if (!evidence?.attempts?.length || !fromLog?.attempts?.length || Tokens.hasUsage(evidence) || !Tokens.hasUsage(fromLog)) return null;
  // A run that measured nothing is not in the log's evidence, so the saved attempts that measured something must be the ones left after the same filter.
  if (evidence.attempts.length !== fromLog.attempts.length) return null;
  const attempts = evidence.attempts.map((a, i) => { const b = fromLog.attempts[i]; return { ...a, requests:b.requests.map(r => ({ ...r, at:Math.max(r.at || 0, a.startedAt || 0) })), events:b.events, reads:b.reads || [], totals:b.totals, source:b.source, complete:b.complete, firstSeen:b.firstSeen, firstMissing:b.firstMissing }; });
  return Tokens.recompare({ ...evidence, attempts, readsVersion:Tokens.READS_VERSION, backfilled:{ ...(fromLog.backfilled || {}), usage:true } });
}

// Parse Antigravity's per-step PLANNER_RESPONSE usage (and matched GENERIC tool outputs) from transcript.jsonl / transcript_full.jsonl.
// Scoped by `minStep` and `[since, until]` so resumed conversations never count an earlier Work's steps.
function antigravityTranscriptEvents(text, { sessionId = "", since = 0, until = Infinity, minStep = -1, includeReads = false, fallbackAt = 0 } = {}) {
  const planners = [], byStepIndex = new Map(), generics = includeReads ? new Map() : null;
  for (const raw of String(text || "").split("\n")) {
    if (!raw || raw[0] !== "{") continue;
    const isPlanner = raw.includes('"PLANNER_RESPONSE"');
    const isGeneric = includeReads && !isPlanner && raw.includes('"GENERIC"');
    if (!isPlanner && !isGeneric) continue;
    let o; try { o = JSON.parse(raw); } catch { continue; }
    if (!o || typeof o !== "object") continue;
    if (isGeneric) {
      if (o.type === "GENERIC" && Number.isInteger(o.step_index)) generics.set(o.step_index, o);
      continue;
    }
    const hasErrorUsage = o.status === "ERROR" && ((o.input_tokens || 0) > 0 || (o.output_tokens || 0) > 0 || (o.cache_read_tokens || 0) > 0);
    if (o.type !== "PLANNER_RESPONSE" || (o.status !== "DONE" && !hasErrorUsage)) continue;
    if (!Number.isSafeInteger(o.input_tokens) || o.input_tokens < 0) continue;
    const idx = Number.isInteger(o.step_index) ? o.step_index : -1;
    if (minStep >= 0 && idx >= 0 && idx <= minStep) continue;
    const parsedAt = Date.parse(o.created_at || "");
    const at = Number.isFinite(parsedAt) ? parsedAt : fallbackAt;
    if (since > 0 && Number.isFinite(parsedAt) && parsedAt < since) continue;
    if (Number.isFinite(until) && Number.isFinite(parsedAt) && parsedAt > until) continue;
    const entry = { o, idx, at };
    if (idx >= 0) {
      const prev = byStepIndex.get(idx);
      if (prev) { planners[prev.pos] = entry; continue; }
      byStepIndex.set(idx, { pos:planners.length });
    }
    planners.push(entry);
  }
  planners.sort((a, b) => (a.idx >= 0 && b.idx >= 0 ? a.idx - b.idx : 0));
  const out = [];
  for (const { o, idx, at } of planners) {
    const requestId = idx >= 0 ? `${sessionId}:${idx}` : "";
    out.push({
      at,
      stepIndex:idx,
      requestId,
      event:{
        type:"PLANNER_RESPONSE",
        conversation_id:sessionId,
        step_index:o.step_index,
        status:o.status === "ERROR" ? "ERROR" : "DONE",
        model:o.model,
        input_tokens:o.input_tokens,
        cache_read_tokens:o.cache_read_tokens,
        output_tokens:o.output_tokens,
      },
    });
    if (includeReads && idx >= 0 && Array.isArray(o.tool_calls)) {
      for (let ci = 0; ci < o.tool_calls.length; ci++) {
        const tc = o.tool_calls[ci], g = generics.get(idx + 1 + ci);
        if (!tc?.name || !g) continue;
        const mediaChars = Array.isArray(g.media) ? g.media.length * Tokens.IMAGE_CHARS : 0;
        const chars = mediaChars + (typeof g.content === "string" ? g.content.length : 0);
        out.push({
          at,
          stepIndex:g.step_index,
          requestId,
          event:{ type:"antigravity_transcript_read", requestId, name:tc.name, args:tc.args, chars },
        });
      }
    }
  }
  return out;
}

// Upgrade saved Antigravity ACP evidence that only recorded turn-aggregate usage (`acp:...`) using Antigravity's transcript.
// Returns the upgraded evidence, or null when nothing can be upgraded.
function withAntigravityTranscript(evidence, readTranscript, { cwd = "", detailEndedAt = 0 } = {}) {
  if (!evidence?.attempts?.length || typeof readTranscript !== "function" || Tokens.hasUsage(evidence)) return null;
  const cache = new Map(), seenSteps = new Map();
  let changed = false;
  const attempts = evidence.attempts.map(a => {
    if (a.agent !== "antigravity" || (a.requests || []).some(r => !Tokens.isAggregateRequest(r))) return a;
    const sid = a.sessionId
      || (a.requests || []).map(r => /^acp:([^:]+):/.exec(r?.id || "")?.[1]).find(Boolean)
      || (a.results || []).map(id => /^acp:([^:]+):/.exec(id || "")?.[1]).find(Boolean)
      || "";
    if (!sid) return a;
    const rawEnd = a.endedAt || Math.max(0, ...(a.requests || []).map(r => r?.at || 0)) || detailEndedAt || 0;
    if (!a.startedAt || !rawEnd) return a;
    if (!cache.has(sid)) cache.set(sid, readTranscript(sid) || "");
    const text = cache.get(sid);
    if (!text) return a;
    const used = seenSteps.get(sid) || new Set();
    seenSteps.set(sid, used);
    const items = antigravityTranscriptEvents(text, {
      sessionId:sid,
      since:a.startedAt - 2000,
      until:rawEnd + 2000,
      includeReads:true,
      fallbackAt:a.startedAt,
    }).filter(item => item.event.type !== "PLANNER_RESPONSE" || !Number.isInteger(item.stepIndex) || !used.has(item.stepIndex));
    const plannerItems = items.filter(item => item.event.type === "PLANNER_RESPONSE");
    if (!plannerItems.length) return a;
    const scratch = Tokens.create({ workId:evidence.workId, taskId:evidence.taskId, taskMode:"earlier", continuedFromWork:"", baseline:null, manifest:"", at:a.startedAt });
    const built = Tokens.startAttempt(scratch, { id:a.id, agent:"antigravity", config:a.config, sessionId:sid, resumed:Boolean(a.resumed), cwd, at:a.startedAt });
    if (a.model) built.model = a.model;
    const keptReqIds = new Set();
    for (const item of items) {
      if (item.event.type === "PLANNER_RESPONSE") {
        if (Number.isInteger(item.stepIndex) && item.stepIndex >= 0) used.add(item.stepIndex);
        if (item.requestId) keptReqIds.add(item.requestId);
      } else if (item.requestId && !keptReqIds.has(item.requestId)) {
        continue;
      }
      Tokens.observe(scratch, built, item.event, { at:item.at });
    }
    Tokens.finish(scratch, built, rawEnd);
    if (!built.requests.length) return a;
    changed = true;
    const next = {
      ...a,
      sessionId:sid,
      requests:built.requests,
      events:built.events,
      reads:built.reads,
      totals:built.totals,
      source:built.source,
      complete:true,
      firstSeen:true,
      firstMissing:false,
      endedAt:a.endedAt || rawEnd,
      ...(built.model ? { model:built.model } : {}),
    };
    delete next.results;
    delete next.reported;
    return next;
  });
  if (!changed) return null;
  const baseline = Tokens.isAggregateRef(evidence.startup?.baseline) ? null : evidence.startup?.baseline || null;
  const updated = {
    ...evidence,
    attempts,
    readsVersion:Tokens.READS_VERSION,
    startup:{ ...evidence.startup, baseline },
    backfilled:{ ...(evidence.backfilled || {}), source:"Antigravity transcript", usage:true, at:Date.now() },
  };
  return Tokens.recompare(updated);
}

// Streaming observer for a Claude app transcript (~/.claude/projects/<folder>/<id>.jsonl).
// Consumes already-parsed JSONL records one by one so multi-hundred-MB transcripts are never buffered in RAM.
function createTranscriptObserver({ workId, since, until, via = "Claude desktop" }) {
  const e = Tokens.create({ workId, taskId:"", taskMode:"app", continuedFromWork:"", baseline:null, manifest:"", at:since });
  const startup = { status:"app", reason:`Done in ${via}, which chose its own context`, baseline:null, first:null, difference:null };
  const a = Tokens.startAttempt(e, { agent:"claude", config:"", resumed:true, at:since });
  return {
    since,
    until,
    observe(o, at) {
      if (!Number.isFinite(at) || at < since || at > until) return;
      if (o.type === "assistant" && !a.sessionId) a.sessionId = o.sessionId || "";
      Tokens.observe(e, a, o, { at });
    },
    finish() {
      Tokens.finish(e, a, until);
      e.startup = startup;
      e.backfilled = { source:`${via} transcript`, at:Date.now() };
      return a.requests.length ? e : null;
    },
  };
}

// A Work done in Claude's own app (Claude desktop, or Claude Code in a terminal) is read into its line from the conversation's transcript,
// ~/.claude/projects/<folder>/<id>.jsonl, which keeps each request's usage. Only the requests made in the Work's own time are counted.
// Each content block of a reply is its own transcript line with the same message id and usage, so a request is counted once.
// Returns null when nothing in that time was measured.
function fromTranscript({ workId, text, since, until, via = "Claude desktop" }) {
  const obs = createTranscriptObserver({ workId, since, until, via });
  for (const line of String(text || "").split("\n")) {
    if (!line.includes('"assistant"') && !line.includes('"tool_result"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    obs.observe(o, Date.parse(o?.timestamp || ""));
  }
  return obs.finish();
}

// Streaming observer for a Codex rollout (~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl).
function createRolloutObserver({ workId, since, until, via = "Codex desktop", threadId = "" }) {
  const seen = [];
  let model = "", top = -1;
  return {
    observe(o) {
      if (o?.type === "turn_context" && o.payload?.model) model = o.payload.model;
      const info = o?.type === "event_msg" && o.payload?.type === "token_count" ? o.payload.info : null, at = Date.parse(o?.timestamp || "");
      const total = info && Tokens.normalize(info.total_token_usage), last = info && Tokens.normalize(info.last_token_usage);
      if (!total || total.inputTokens == null || last.inputTokens == null || total.inputTokens <= top) return;
      top = total.inputTokens;
      if (Number.isFinite(at) && at >= since && at <= until) seen.push({ at, total, last, raw:info, model });
    },
    finish() {
      if (!seen.length) return null;
      const e = Tokens.create({ workId, taskId:"", taskMode:"app", continuedFromWork:"", baseline:null, manifest:"", at:since });
      const before = Object.fromEntries(Object.keys(seen[0].total).map(k => [k, seen[0].total[k] != null && seen[0].last[k] != null ? seen[0].total[k] - seen[0].last[k] : null]));
      const a = Tokens.startAttempt(e, { agent:"codex", config:"", sessionId:threadId, resumed:true, cumulative:before, at:since });
      for (const s of seen) Tokens.observe(e, a, { method:"thread/tokenUsage/updated", model:s.model, params:{ threadId, tokenUsage:{ total:s.raw.total_token_usage, last:s.raw.last_token_usage } } }, { threadId, at:s.at });
      Tokens.finish(e, a, until);
      e.startup = { status:"app", reason:`Done in ${via}, which chose its own context`, baseline:null, first:null, difference:null };
      e.backfilled = { source:`${via} rollout`, at:Date.now() };
      return a.requests.length ? e : null;
    },
  };
}

// A Work done in the Codex app is read the same way from its rollout, ~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl. Each request leaves a
// token_count event with the thread's running total and that request's own usage; a repeated total is the same request again (PE-503).
// The total before the Work's first request is where its attempt starts. `lines` are the rollout's token_count and turn_context lines.
function fromRollout({ workId, lines, since, until, via = "Codex desktop", threadId = "" }) {
  const obs = createRolloutObserver({ workId, since, until, via, threadId });
  for (const line of lines || []) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    obs.observe(o);
  }
  return obs.finish();
}

module.exports = { sections, evidenceFor, withReads, withTotals, withUsage, antigravityTranscriptEvents, withAntigravityTranscript, labelTime, createTranscriptObserver, fromTranscript, createRolloutObserver, fromRollout };
