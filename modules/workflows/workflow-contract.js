"use strict";

// Single Authoritative Workflow Run Contract + Tracked Active-Run Reconciler.
//
// Every active Workflow v2 Run persists one durable contract at:
//   works/<slug>/wf-run-<n>.contract.json
// and mirrors it into the local rebuildable SQLite projection (`projectIndex.upsertContract`).
//
// Invariant:
//   Any workflow with state === "running" has either:
//     (a) an active work / keeper / starting work / scheduled retry timer, OR
//     (b) is reconciled within one Tracked Active-Run Reconciler tick in O(active)
//         without scanning all Tasks/Lines on disk.
//
// Duplicate paid CLI spawns are fenced by:
//   1. Per-Line async mutex (`withLineLock`)
//   2. In-flight dispatch Set (`inFlightDispatches`)
//   3. Durable `activeDispatchId` written to the contract BEFORE calling `service.next`
//   4. Bounded automatic recovery nudges (`DEFAULT_MAX_NUDGES = 2`) per `(step, round)`
//      before transitioning to a visible stalled state (`stalledReason`).

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../projects/format.js");
const L = require("../projects/layout.js");
const { writeAtomic } = require("../projects/store.js");

const CONTRACT_VERSION = 1;
const VALID_STATES = new Set(["running", "waiting", "paused", "stopping", "done", "stopped"]);
const ACTIVE_STATES = new Set(["running", "waiting", "stopping"]);
const TERMINAL_STATES = new Set(["done", "stopped"]);
const VALID_STOP_INTENTS = new Set(["", "after-current", "immediate"]);
const DEFAULT_MAX_NUDGES = 2;

const lineLocksByService = new WeakMap();
const inFlightByService = new WeakMap();
// A non-working Task cannot be nudged. Keep its contract resumable, and
// revisit on a Task/contract change or after a bounded safety interval.
const idleChecks = new WeakMap();

function getServiceMap(wm, service) {
  if (!service || typeof service !== "object") return new Map();
  let map = wm.get(service);
  if (!map) {
    map = new Map();
    wm.set(service, map);
  }
  return map;
}

function getServiceSet(wm, service) {
  if (!service || typeof service !== "object") return new Set();
  let set = wm.get(service);
  if (!set) {
    set = new Set();
    wm.set(service, set);
  }
  return set;
}

function contractRelPath(slug, run) {
  return `${L.worksDir(slug)}/wf-run-${Math.max(1, Number(run) || 1)}.contract.json`;
}

function isContractFile(rel) {
  return /(?:^|\/)wf-run-\d+\.contract\.json$/.test(String(rel || "").replace(/\\/g, "/"));
}

function toInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function normalizeStepRounds(rawSteps) {
  const out = {};
  if (!rawSteps || typeof rawSteps !== "object" || Array.isArray(rawSteps)) return out;
  for (const [stepId, stepVal] of Object.entries(rawSteps)) {
    const sid = String(stepId || "").trim();
    if (!sid || !stepVal || typeof stepVal !== "object") continue;
    const rawRounds = stepVal.rounds && typeof stepVal.rounds === "object" ? stepVal.rounds : {};
    const rounds = {};
    for (const [rKey, rVal] of Object.entries(rawRounds)) {
      const rn = Math.max(1, toInt(rKey, 1));
      if (!rVal || typeof rVal !== "object") continue;
      rounds[String(rn)] = {
        workId: String(rVal.workId || ""),
        status: String(rVal.status || ""),
        verdict: String(rVal.verdict || ""),
        checkedWork: String(rVal.checkedWork || ""),
        attempts: Math.max(0, toInt(rVal.attempts, 0)),
        triedPresets: Array.isArray(rVal.triedPresets) ? rVal.triedPresets.map(x => String(x || "")).filter(Boolean) : [],
      };
    }
    out[sid] = { rounds };
  }
  return out;
}

function normalizeRecoveryNudges(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    const count = Math.max(0, toInt(v, 0));
    if (key && count > 0) out[key] = count;
  }
  return out;
}

function normalizeContract(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawState = String(src.state || "running").trim().toLowerCase();
  const state = VALID_STATES.has(rawState) ? rawState : "running";
  const rawStop = String(src.stopIntent || "").trim().toLowerCase();
  const stopIntent = VALID_STOP_INTENTS.has(rawStop) ? rawStop : "";
  const updatedAt = toInt(src.updatedAt, 0) || Date.now();
  return {
    version: CONTRACT_VERSION,
    workflowId: String(src.workflowId || "").trim(),
    workflowVersion: String(src.workflowVersion || "").trim(),
    run: Math.max(1, toInt(src.run, 1)),
    gen: Math.max(1, toInt(src.gen, 1)),
    state,
    currentStep: String(src.currentStep || "").trim(),
    currentLoop: String(src.currentLoop || "").trim(),
    currentRound: Math.max(1, toInt(src.currentRound, 1)),
    stopIntent,
    activeDispatchId: String(src.activeDispatchId || "").trim(),
    activeWorkId: String(src.activeWorkId || "").trim(),
    steps: normalizeStepRounds(src.steps),
    criteriaWorkId: String(src.criteriaWorkId || "").trim(),
    stalledReason: String(src.stalledReason || "").trim(),
    recoveryNudges: normalizeRecoveryNudges(src.recoveryNudges),
    nextCheckAt: Math.max(0, toInt(src.nextCheckAt, 0)),
    updatedAt,
  };
}

function readContractFromDisk(service, project, slug, run) {
  if (!service?.store || !project || !slug || !(Number(run) > 0)) return null;
  const rel = contractRelPath(slug, run);
  try {
    if (!service.store.exists(project, rel)) return null;
    const raw = service.store.readText(project, rel).text;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return normalizeContract(parsed);
  } catch {
    return null;
  }
}

function readContract(service, project, slug, run = null) {
  if (!service || !project || !slug) return null;
  const resolvedRun = Number(run) > 0 ? Number(run) : 0;
  if (resolvedRun > 0) {
    const disk = readContractFromDisk(service, project, slug, resolvedRun);
    if (disk) return disk;
  }
  const indexed = service.projectIndex?.getContract?.(project.id, slug, resolvedRun || null);
  if (indexed?.contract) {
    const disk = readContractFromDisk(service, project, slug, indexed.runNum || indexed.contract.run);
    return disk || normalizeContract(indexed.contract);
  }
  return null;
}

function writeContract(service, project, slug, contractInput) {
  if (!service?.store || !project || !slug) return null;
  const contract = normalizeContract({
    ...contractInput,
    updatedAt: Date.now(),
  });
  const rel = contractRelPath(slug, contract.run);
  try {
    const abs = service.store.resolve(project, rel, { forWrite: true });
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    writeAtomic(abs, `${JSON.stringify(contract, null, 2)}\n`);
    service.store.cache?.delete?.(abs);
  } catch {
    // Best effort if project folder is missing or read-only.
  }
  try {
    service.projectIndex?.upsertContract?.(project.id, slug, contract);
  } catch {
    // Projection is strictly rebuildable; never fail execution on index write.
  }
  return contract;
}

function removeContract(service, project, slug, run = null) {
  if (!service?.store || !project || !slug) return false;
  let removed = false;
  if (Number(run) > 0) {
    const rel = contractRelPath(slug, run);
    try {
      if (service.store.exists(project, rel)) {
        const abs = service.store.resolve(project, rel, { forWrite: true });
        fs.rmSync(abs, { force: true });
        service.store.cache?.delete?.(abs);
        removed = true;
      }
    } catch { /* Best effort. */ }
  }
  try {
    if (service.projectIndex?.removeContract?.(project.id, slug, run)) removed = true;
  } catch { /* Best effort. */ }
  return removed;
}

function buildStepsSnapshot(runState, existingSteps = {}) {
  const steps = normalizeStepRounds(existingSteps);
  if (!runState) return steps;
  const doneSteps = runState.steps || [];
  for (const s of doneSteps) {
    const sid = String(s?.id || "").trim();
    if (!sid) continue;
    const rn = String(Math.max(1, Number(s?.round) || Number(runState.round) || 1));
    if (!steps[sid]) steps[sid] = { rounds: {} };
    const prev = steps[sid].rounds[rn] || { workId: "", status: "", verdict: "", checkedWork: "", attempts: 0, triedPresets: [] };
    steps[sid].rounds[rn] = {
      ...prev,
      workId: String(s.workId || s.stepId || prev.workId || ""),
      status: String(s.state || s.status || prev.status || ""),
      verdict: String(s.verdict || prev.verdict || ""),
      checkedWork: String(s.checkedWork || prev.checkedWork || ""),
      attempts: Math.max(prev.attempts || 0, Number(s.attempts) || (s.workId ? 1 : 0)),
      triedPresets: Array.isArray(s.triedPresets) ? s.triedPresets : prev.triedPresets,
    };
  }
  return steps;
}

function parseHeaderBasic(front = {}) {
  const raw = String(front?.workflow || "").trim();
  if (!raw) return null;
  const at = raw.lastIndexOf("@");
  const id = (at > 0 ? raw.slice(0, at) : raw).trim().toLowerCase();
  const version = at > 0 ? raw.slice(at + 1).trim() : "";
  const run = Math.max(1, Number(front["workflow run"]) || 1);
  const gen = Math.max(1, Number(front["workflow gen"]) || 1);
  const state = String(front["workflow state"] || "running").trim().toLowerCase();
  const stop = String(front["workflow stop"] || "").trim().toLowerCase();
  const loop = String(front["workflow loop"] || "").trim();
  const round = Math.max(1, Number(front["workflow round"]) || 1);
  return { id, version, run, gen, state, stop, loop, round };
}

function deriveContractFromDoc(service, project, slug, doc, runState = null) {
  const front = doc?.front || {};
  const header = parseHeaderBasic(front);
  if (!header && !runState) return null;
  const run = Math.max(1, Number(runState?.run || header?.run) || 1);
  const existing = readContractFromDisk(service, project, slug, run) || {};
  const openWork = (doc?.steps || []).find(s => F.AGENT_LIKE(s) && !s.done && !s.off);
  const held = service?.heldWorks?.(project, slug)?.[0] || null;
  const currentStep = String(
    runState?.currentStep?.id
    || runState?.currentStepId
    || runState?.nextStep?.id
    || existing.currentStep
    || ""
  ).trim();
  const currentLoop = String(runState?.loop?.id || runState?.loopId || header?.loop || existing.currentLoop || "").trim();
  const currentRound = Math.max(1, Number(runState?.round || header?.round || existing.currentRound) || 1);
  const rawState = String(runState?.state || header?.state || existing.state || "running").trim().toLowerCase();
  const state = VALID_STATES.has(rawState) ? rawState : "running";
  const stopIntent = header?.stop === "after-current"
    ? "after-current"
    : (existing.stopIntent === "immediate" && state !== "running" ? "immediate" : (header?.stop === "immediate" ? "immediate" : (existing.stopIntent || "")));
  return normalizeContract({
    ...existing,
    workflowId: String(runState?.workflow?.id || runState?.workflowId || header?.id || existing.workflowId || ""),
    workflowVersion: String(runState?.workflow?.version || runState?.workflowVersion || header?.version || existing.workflowVersion || ""),
    run,
    gen: Math.max(1, Number(runState?.gen || header?.gen || existing.gen) || 1),
    state,
    currentStep,
    currentLoop,
    currentRound,
    stopIntent: TERMINAL_STATES.has(state) ? (stopIntent === "immediate" ? "immediate" : "") : stopIntent,
    activeWorkId: TERMINAL_STATES.has(state) ? "" : String(held?.stepId || openWork?.id || existing.activeWorkId || ""),
    activeDispatchId: TERMINAL_STATES.has(state) ? "" : String(existing.activeDispatchId || ""),
    steps: buildStepsSnapshot(runState, existing.steps),
    criteriaWorkId: String(runState?.criteriaWorkId || existing.criteriaWorkId || ""),
    stalledReason: TERMINAL_STATES.has(state) ? "" : String(existing.stalledReason || ""),
    recoveryNudges: existing.recoveryNudges || {},
  });
}

function syncContract(service, project, slug, doc, runState = null, patch = {}) {
  const derived = deriveContractFromDoc(service, project, slug, doc, runState);
  if (!derived && !patch?.workflowId) return null;
  const base = derived || normalizeContract(patch);
  const merged = normalizeContract({
    ...base,
    ...patch,
    steps: patch.steps ? normalizeStepRounds(patch.steps) : base.steps,
    recoveryNudges: patch.recoveryNudges ? normalizeRecoveryNudges(patch.recoveryNudges) : base.recoveryNudges,
  });
  return writeContract(service, project, slug, merged);
}

// Per-Line async mutex so concurrent reconcile ticks or lifecycle callbacks cannot race.
function withLineLock(service, project, slug, fn) {
  const key = `${project?.id || ""}:${slug || ""}`;
  const locks = getServiceMap(lineLocksByService, service);
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const tail = prev.catch(() => {}).then(() => gate);
  locks.set(key, tail);
  return prev.catch(() => {}).then(async () => {
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === tail) locks.delete(key);
    }
  });
}

function makeDispatchId() {
  return crypto.randomUUID();
}

function stepRoundKey(contract) {
  return `${contract.currentStep || "next"}:${Math.max(1, Number(contract.currentRound) || 1)}`;
}

// Reconcile ONLY tracked active contracts from `projectIndex.listActiveContracts()` in O(active).
// Zero folder walks, zero scanning of inactive/archived Lines, and strictly fenced against duplicate launches.
async function reconcileTracked(service, {
  projectId = "",
  maxNudges = DEFAULT_MAX_NUDGES,
  hasRetryTimer = null,
  stateOfFn = null,
  onStalled = null,
} = {}) {
  if (!service?.workflows || service.closing || service.closed || service.foldersHeld) {
    return { checked: 0, nudged: 0, stalled: 0, adopted: 0, active: 0, skipped: service?.foldersHeld ? "held" : "unavailable" };
  }
  const index = service.projectIndex;
  if (!index || typeof index.listActiveContracts !== "function") {
    return { checked: 0, nudged: 0, stalled: 0, adopted: 0, active: 0, skipped: "no-index" };
  }

  let activeRows;
  try {
    activeRows = index.listActiveContracts(projectId ? { projectId } : {});
  } catch {
    return { checked: 0, nudged: 0, stalled: 0, adopted: 0, active: 0, skipped: "index-error" };
  }

  if (!activeRows.length) {
    return { checked: 0, nudged: 0, stalled: 0, adopted: 0, active: 0 };
  }

  const projectsById = new Map((service.store?.projects || []).map(p => [p.id, p]));
  const inFlight = getServiceSet(inFlightByService, service);
  let checked = 0;
  let nudged = 0;
  let stalled = 0;
  let adopted = 0;

  for (const row of activeRows) {
    if (service.closing || service.closed || service.foldersHeld) break;
    const project = projectsById.get(row.projectId);
    const slug = row.slug;
    if (!project || project.archived) {
      try { index.removeContract(row.projectId, slug, row.runNum); } catch { /* Best effort. */ }
      continue;
    }

    await withLineLock(service, project, slug, async () => {
      if (service.closing || service.closed || service.foldersHeld) return;
      const dispatchKey = `${project.id}:${slug}:${row.runNum}`;
      if (inFlight.has(dispatchKey)) return;

      const lineRel = L.linePath(slug);
      let doc;
      try {
        doc = service.store.parsedIfThere(project, lineRel);
      } catch { return; }
      if (!doc) {
        try { index.removeContract(project.id, slug, row.runNum); } catch { /* Best effort. */ }
        return;
      }
      // Check live execution / scheduled retry ownership.
      const held = service.heldWorks?.(project, slug) || [];
      const orphans = service.orphansOf?.(project, slug) || [];
      const lineKey = service.key?.(project, slug) || `${project.id}:${slug}`;
      const starting = Boolean(
        service.startingWorks?.has?.(lineKey)
        || (service.startingWorks && typeof service.startingWorks.keys === "function"
          && [...service.startingWorks.keys()].some(k => k === lineKey || String(k).startsWith(`${lineKey}:`)))
      );
      const openAgent = (doc.steps || []).find(s => F.AGENT_LIKE(s) && !s.done && !s.off);
      const retryScheduled = Boolean(
        (typeof hasRetryTimer === "function" && hasRetryTimer(service, project, slug))
        || doc.front["workflow retry"]
      );

      // Contracts may be edited outside the app without changing the index.
      let diskHash;
      if (doc.status !== "working") {
        try { diskHash = service.store.readIfThere(project, contractRelPath(slug, row.runNum), { trust:true })?.hash; }
        catch { /* A failed lookup cannot authorize reuse. */ }
      }
      const idle = diskHash && idleChecks.get(doc);
      if (idle && idle.diskHash === diskHash && idle.key === dispatchKey && idle.until > Date.now()
        && !held.length && !orphans.length && !starting && !openAgent && !retryScheduled
        && row.state === "running" && !row.stopIntent && idle.gen === row.gen && idle.updatedAt === row.updatedAt) return;
      idleChecks.delete(doc);
      checked++;

      if (L.ARCHIVED.has(doc.status)) {
        const existing = readContract(service, project, slug, row.runNum) || row.contract || {};
        writeContract(service, project, slug, { ...existing, state: "done", activeDispatchId: "", activeWorkId: "" });
        return;
      }

      // Leave legacy panel runs untouched on startup/reconcile without spawning seats or runs.
      if (doc.front?.["workflow panel"]) return;

      const header = parseHeaderBasic(doc.front);
      const latestContract = readContract(service, project, slug, row.runNum) || normalizeContract(row.contract || {});

      // If Markdown frontmatter says the workflow is already finished/stopped or superseded by a newer run, converge contract.
      if (!header || header.run !== latestContract.run || TERMINAL_STATES.has(header.state)) {
        const finalState = header && header.run === latestContract.run && VALID_STATES.has(header.state)
          ? header.state
          : "done";
        writeContract(service, project, slug, {
          ...latestContract,
          state: TERMINAL_STATES.has(finalState) ? finalState : "done",
          activeDispatchId: "",
          activeWorkId: "",
        });
        return;
      }

      // Immediate stop intent MUST suppress all automatic recovery nudges/retries.
      if (latestContract.stopIntent === "immediate" || latestContract.state === "stopping" || doc.status === "stopped") {
        writeContract(service, project, slug, {
          ...latestContract,
          state: "stopped",
          stopIntent: "immediate",
          activeDispatchId: "",
          activeWorkId: "",
        });
        return;
      }

      // Waiting or paused workflows are waiting on human input or explicit retry schedule, not stalled.
      if (latestContract.state === "waiting" || latestContract.state === "paused" || header.state !== "running") {
        if (latestContract.state !== header.state && VALID_STATES.has(header.state)) {
          writeContract(service, project, slug, { ...latestContract, state: header.state });
        }
        return;
      }

      if (held.length || orphans.length || starting || openAgent || retryScheduled) {
        const liveWorkId = held[0]?.stepId || orphans[0]?.stepId || openAgent?.id || latestContract.activeWorkId || "";
        if (liveWorkId && liveWorkId !== latestContract.activeWorkId) {
          writeContract(service, project, slug, { ...latestContract, activeWorkId: liveWorkId, stalledReason: "" });
        }
        if (held.length || orphans.length) adopted++;
        return;
      }

      // Only nudge when Line is actively working and genuinely stranded between steps (0 live works/orphans/open steps).
      if (doc.status !== "working") {
        if (diskHash) idleChecks.set(doc, { diskHash, key:dispatchKey, gen:row.gen, updatedAt:row.updatedAt, until:Date.now() + 60_000 });
        return;
      }

      const runState = typeof stateOfFn === "function" ? stateOfFn(doc, { service, project, slug }) : null;
      const refreshed = deriveContractFromDoc(service, project, slug, doc, runState) || latestContract;
      const srKey = stepRoundKey(refreshed);
      const priorNudges = refreshed.recoveryNudges[srKey] || 0;

      if (priorNudges >= Math.max(1, Number(maxNudges) || DEFAULT_MAX_NUDGES)) {
        const reason = refreshed.stalledReason || "Workflow stalled between steps after automatic recovery attempts.";
        if (refreshed.stalledReason !== reason) {
          writeContract(service, project, slug, {
            ...refreshed,
            activeDispatchId: "",
            activeWorkId: "",
            stalledReason: reason,
          });
          try {
            service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
              "workflow note": `Stalled: ${reason}`,
            }));
          } catch { /* Best effort. */ }
          if (typeof onStalled === "function") {
            try { onStalled(project, slug, reason, refreshed); } catch { /* Best effort. */ }
          }
        }
        stalled++;
        return;
      }

      // Persist activeDispatchId and incremented nudge counter BEFORE launching so concurrent ticks/restarts cannot double-spawn.
      const dispatchId = makeDispatchId();
      const nextNudges = { ...refreshed.recoveryNudges, [srKey]: priorNudges + 1 };
      const fenced = writeContract(service, project, slug, {
        ...refreshed,
        activeDispatchId: dispatchId,
        recoveryNudges: nextNudges,
        stalledReason: "",
      });

      inFlight.add(dispatchKey);
      nudged++;
      try {
        await service.next(project, slug);
      } catch {
        // Best effort; contract remains tracked for bounded retry or stall transition.
      } finally {
        inFlight.delete(dispatchKey);
        try {
          const postDoc = F.parseLine(service.readDoc(project, slug));
          const postState = typeof stateOfFn === "function" ? stateOfFn(postDoc, { service, project, slug }) : null;
          const postOpen = (postDoc.steps || []).find(s => F.AGENT_LIKE(s) && !s.done && !s.off);
          const postHeld = service.heldWorks?.(project, slug)?.[0] || null;
          const latest = readContract(service, project, slug, fenced.run) || fenced;
          const clearDispatch = latest.activeDispatchId === dispatchId ? "" : latest.activeDispatchId;
          syncContract(service, project, slug, postDoc, postState, {
            activeDispatchId: clearDispatch,
            activeWorkId: postHeld?.stepId || postOpen?.id || latest.activeWorkId || "",
            recoveryNudges: latest.recoveryNudges,
          });
        } catch { /* Best effort. */ }
      }
    });
  }

  return { checked, nudged, stalled, adopted, active: activeRows.length };
}

// Re-index active workflow contracts from disk for a single project ONLY during an explicit rebuild
// (e.g., after SQLite deletion/corruption). Never runs on normal ticks!
function scanProjectContracts(service, project, topics = []) {
  if (!service?.projectIndex || !project) return 0;
  let count = 0;
  for (const t of topics) {
    const doc = t?.doc;
    const slug = t?.slug;
    if (!doc || !slug || L.ARCHIVED.has(doc.status) || doc.front?.["workflow panel"]) continue;
    const header = parseHeaderBasic(doc.front);
    if (!header || !ACTIVE_STATES.has(header.state)) continue;
    const disk = readContractFromDisk(service, project, slug, header.run);
    const contract = disk || deriveContractFromDoc(service, project, slug, doc, null);
    if (contract && ACTIVE_STATES.has(contract.state)) {
      try {
        service.projectIndex.upsertContract(project.id, slug, contract);
        count++;
      } catch { /* Best effort. */ }
    }
  }
  return count;
}

module.exports = {
  CONTRACT_VERSION,
  VALID_STATES,
  ACTIVE_STATES,
  TERMINAL_STATES,
  DEFAULT_MAX_NUDGES,
  contractRelPath,
  isContractFile,
  normalizeContract,
  readContractFromDisk,
  readContract,
  writeContract,
  removeContract,
  deriveContractFromDoc,
  syncContract,
  withLineLock,
  makeDispatchId,
  reconcileTracked,
  scanProjectContracts,
};
