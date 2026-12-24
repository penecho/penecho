"use strict";
// Orchestrator (PE-613): one saved agent the person picks plans a job, gives its parts to other saved agents as Lines or as tasks on one
// Line (which can run at the same time), checks their Works and reports. It does this through PenEcho's own functions, listed in TOOLS:
// the Orchestrator tab calls them for the person, and the orchestrator's agent calls them over HTTP with a pass only its run is given.
// What each agent did on each kind of job, the orchestrator's scores and the person's model prices are kept on this computer, so the
// next plan picks agents by demonstrated quality and completion time.
const path = require("node:path");
const { randomBytes, randomUUID } = require("node:crypto");
const { createOrchReview } = require("./orch-review.js");
const { KINDS } = require("../../packages/language/job-kind.js");
const { TOOLS, isWork } = require("./orchestrator/words.js");
const { KIND_RULES } = require("./orchestrator/kinds.js");
const { RATING_RULES, handoffGuidance } = require("./orchestrator/rules.js");
const { readJson, writeAtomic } = require("./orchestrator/files.js");
const { addPasses } = require("./orchestrator/passes.js");
const { addRecords } = require("./orchestrator/records.js");
const { addPrices } = require("./orchestrator/prices.js");
const { addLines } = require("./orchestrator/lines.js");
const { addHistory } = require("./orchestrator/history.js");
const { addStatistics } = require("./orchestrator/statistics.js");
const { addAgentRecord } = require("./orchestrator/agent-record.js");
const { addJudging } = require("./orchestrator/judging.js");
const { addChoosing } = require("./orchestrator/choosing.js");
const { addParts } = require("./orchestrator/parts.js");
const { addSubLines } = require("./orchestrator/sub-lines.js");
const { addQuestions } = require("./orchestrator/questions.js");
const { addWaiting } = require("./orchestrator/waiting.js");
const { addCall } = require("./orchestrator/call.js");
const { addBrowser } = require("./orchestrator/browser.js");
const { addStart } = require("./orchestrator/start.js");
const { addSessions } = require("./orchestrator/sessions.js");
const { addBrief } = require("./orchestrator/brief.js");
const { addAgentCall } = require("./orchestrator/agent-call.js");


function createOrchestrator({ service, directory, onUsage = () => {}, dice = Math.random, getBrowserWorkspace = () => service.browserWorkspace || null }) {
  const orch = { service, dice, getBrowserWorkspace };
  addPasses(orch); addRecords(orch); addPrices(orch); addLines(orch); addHistory(orch); addStatistics(orch); addAgentRecord(orch); addJudging(orch); addChoosing(orch); addParts(orch); addSubLines(orch); addQuestions(orch); addWaiting(orch); addCall(orch); addBrowser(orch); addStart(orch); addSessions(orch); addBrief(orch); addAgentCall(orch);
  const { loadPasses, loadOps, prices, writePrices, record, recordsOf, lineOf, rankReviewers, agents, loadRecords, historyAsync, orderRoleModelsAsync, indexAsync, readerRows, autopilotAgent, indexPick, autoCandidates, recordChoice, guessKind, guessScope, orderRoleModels, runningPresetCounts, pickRoleCandidate, ROLE_SPLIT_AT, scoresByLine, scoresForLine, assignedByLine, call, agentCall, start, autoPreset, rankFor, sessions, stats, history, index, agentRecord, agentDays, pricesKept, lineCost, setPrice, modelPrices, env, briefMode, briefTag, brief, workStarted, workFinished, subLineAsked, isOrchestrator, assignedBy, isWaiting, isWaitGrace, announce, identity, invalidateSession, purgeLine, inheritAssignment, reload, recordedModelRow } = orch;

  const usage = key => { try { onUsage(key); } catch {} };
  orch.usage = usage;
  const dir = path.join(directory, "orchestrator"), pricesFile = path.join(dir, "model-prices.json"), recordsFile = path.join(dir, "records.json");
  Object.assign(orch, { pricesFile, recordsFile });
  // One pass per orchestrator Line: the agent's env carries it, and it opens only that Line's project. Kept in the state folder
  // (only this user can read it), so an orchestrator that keeps working through a restart of PenEcho can still call it.
  const passesFile = path.join(dir, "passes.json"), passSecretFile = path.join(dir, "pass-secret"), gensFile = path.join(dir, "generations.json"), opsFile = path.join(dir, "ops.json"), endpointFile = path.join(dir, "endpoint.json");
  Object.assign(orch, { passesFile, passSecretFile, gensFile, opsFile, endpointFile });
  const passes = new Map(), passOf = new Map(), sessionGens = new Map(), ops = new Map(), inFlightOps = new Map();
  Object.assign(orch, { passes, passOf, sessionGens, ops, inFlightOps });
  orch.genSeq = 0;
  orch.passSecret = "";
  const NONCE_OK = /^[a-zA-Z0-9_-]{8,128}$/;
  orch.NONCE_OK = NONCE_OK;
  const OP_ID_OK = /^[a-zA-Z0-9_-]{8,128}$/;
  orch.OP_ID_OK = OP_ID_OK;
  const MUTATING_OPS = new Set([
    "decide", "set-price", "create-line", "start-line", "add-task",
    "stop", "retry", "rate", "review", "answer", "todo", "status", "rename", "rebuild-topics",
  ]);
  orch.MUTATING_OPS = MUTATING_OPS;
  const LAUNCH_OPS = new Set(["create-line", "add-task", "start-line", "retry", "rebuild-topics"]);
  orch.LAUNCH_OPS = LAUNCH_OPS;
  const OPS_MOST = 500;
  orch.OPS_MOST = OPS_MOST;
  const instanceId = randomUUID();
  orch.instanceId = instanceId;
  const orchToken = randomBytes(32).toString("base64url");
  orch.orchToken = orchToken;
  orch.announcedPort = 0;
  loadPasses();
  loadOps();
  // An agent on this computer that was given the prices prompt leaves its answer in this file. It is taken in when the list is next
  // read, then removed; one that cannot be read stays, and the page says so.
  const inboxFile = path.join(dir, "new-prices.json");
  orch.inboxFile = inboxFile;
  const reviews = createOrchReview({ service, dir, prices, writePrices, record, recordsOf, lineOf, isWork, rank:rankReviewers, writeAtomic, readJson,
    recordOf:(project, line, work) => recordsOf(project).find(r => r.line === line && r.work === work),
    eligibleAgents:() => agents().agents,
    // The models this computer's agents run: its saved agents', each agent app's default, and those its Works are recorded with.
    models:() => [...(service.presets?.list().presets || []).flatMap(p => [p.model, service.agents?.configuredModel?.(p.agent)]), ...loadRecords().flatMap(r => [r.model, r.selectedModel])] });
  orch.reviews = reviews;
  const api = { historyAsync, orderRoleModelsAsync, indexAsync, readerRows, autopilotAgent, indexPick, autoCandidates, recordChoice, guessKind, guessScope, orderRoleModels, runningPresetCounts, pickRoleCandidate, ROLE_SPLIT_AT, settings:reviews.settings, setSettings:reviews.setSettings, sync:reviews.sync, requestReview:reviews.requestReview, stopReview:reviews.stopReview, stopReviewsForLine:reviews.stopReviewsForLine, continueReview:reviews.continueReview, resendReview:reviews.resendReview, ignoreReview:reviews.ignoreReview, close:reviews.close, reviews, TOOLS, KINDS, KIND_RULES, RATING_RULES, handoffGuidance, scoresByLine, scoresForLine, assignedByLine, call, agentCall, start, autoPreset, rankFor, sessions, stats, history, index, agentRecord, agentDays, prices, pricesKept, lineCost, setPrice, modelPrices, env, briefMode, briefTag, brief, workStarted, workFinished, subLineAsked, isOrchestrator, assignedBy, isWaiting, isWaitGrace, announce, identity, invalidateSession, purgeLine, inheritAssignment, reload, records:project => recordsOf(project).map(recordedModelRow), setBase:url => { orch.base = url; } };
  orch.api = api;
  return api;
}

module.exports = { createOrchestrator, TOOLS, KINDS, KIND_RULES, RATING_RULES, handoffGuidance };
