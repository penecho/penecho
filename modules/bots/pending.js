"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../../packages/shared/bots-core.js");
const F = require("../projects/format.js");
const { publish } = require("./watcher.js");
const { createWarmer } = require("./pending-warm.js");
const { stepRevision } = require("./step-revision");

const MAX_ITEMS = 50;
const HANDLED_TTL_MS = 30_000;
const HANDLED_MAX = 500;
const DISMISSED_MAX_PER_BOT = 200;
const DISMISSED_MAX_TOTAL = 500;
const STALE_CODES = new Set(["STALE_REQUEST", "STALE_QUESTION", "STALE_STEP"]);
const NON_HUMAN_WHY_RE = /^(?:Not sent|Out of credits|Working on |Waiting for an available model|Waiting until about |Waiting for your computer|Only you merge)/i;

function httpError(code, message, status, extra = null) {
  return Object.assign(new Error(message), { code, status, ...(extra || {}) });
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function compareItems(a, b) {
  return a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

// Max-heap bounded at `limit` under `compareItems`, keeping the `limit` smallest (oldest) items.
// Returns true iff the candidate overflowed past `limit` (either discarded or displaced the worst).
function heapPushTopK(heap, item, limit) {
  if (limit <= 0) return true;
  if (heap.length < limit) {
    let i = heap.length;
    heap.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (compareItems(heap[i], heap[p]) > 0) {
        const tmp = heap[p];
        heap[p] = heap[i];
        heap[i] = tmp;
        i = p;
      } else {
        break;
      }
    }
    return false;
  }
  if (compareItems(item, heap[0]) >= 0) return true;
  heap[0] = item;
  let i = 0;
  const n = heap.length;
  for (;;) {
    const l = (i << 1) + 1;
    const r = l + 1;
    let best = i;
    if (l < n && compareItems(heap[l], heap[best]) > 0) best = l;
    if (r < n && compareItems(heap[r], heap[best]) > 0) best = r;
    if (best === i) break;
    const tmp = heap[i];
    heap[i] = heap[best];
    heap[best] = tmp;
    i = best;
  }
  return true;
}

function lineKeyFromItemKey(key) {
  const first = key.indexOf("/");
  if (first <= 0) return "";
  const second = key.indexOf("/", first + 1);
  return second > first + 1 ? key.slice(0, second) : "";
}

function reqKey(projectId, slug, work, reqId, qid = "") {
  const base = `${projectId}/${slug}/req:${work}:${reqId}`;
  return qid ? `${base}:${qid}` : base;
}

function reqGroup(work, reqId) {
  return `req:${work}:${reqId}`;
}

function hasAnswerValue(v) {
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return v != null && String(v).trim().length > 0;
}

function hasSecretAsking(asking) {
  if (!asking || typeof asking !== "object") return false;
  if (asking.isSecret) return true;
  return Array.isArray(asking.questions) && asking.questions.some((q) => Boolean(q?.isSecret));
}

function isNonHumanWhy(why) {
  const text = String(why || "").trim();
  return text.length > 0 && NON_HUMAN_WHY_RE.test(text);
}

function isRunStation(station) {
  return Boolean(station && F.AGENT_LIKE(station) && station.kind !== "sketch" && station.who !== "you");
}

function isUnfinishedStep(station) {
  return Boolean(
    station &&
    station.kind !== "orch-review" &&
    !station.done &&
    !station.finished &&
    station.state !== "done" &&
    station.state !== "off"
  );
}

function extractOptionsAndValues(rawOptions, rawOptionValues, { lowercaseFallback = false } = {}) {
  const arr = Array.isArray(rawOptions) ? rawOptions : [];
  const options = arr.map((o) => (typeof o === "string" ? o : String(o?.label ?? o?.value ?? o ?? "")));
  let values;
  if (Array.isArray(rawOptionValues) && rawOptionValues.length === options.length) {
    values = rawOptionValues.map(String);
  } else {
    values = arr.map((o, i) => {
      if (o && typeof o === "object" && o.value != null) return String(o.value);
      return lowercaseFallback ? options[i].toLowerCase() : options[i];
    });
  }
  return { options, values };
}

function pendingRequestEntries(pr) {
  if (!pr) return null;
  if (pr instanceof Map) return pr.size ? pr.entries() : null;
  if (Array.isArray(pr)) return pr.length ? pr.map((r, i) => [String(r?.id ?? i), r]) : null;
  if (typeof pr === "object") {
    const entries = Object.entries(pr);
    return entries.length ? entries : null;
  }
  return null;
}

function findMatchingAsking(line, stations, reqId, work, getStationById) {
  if (work) {
    if (getStationById) {
      const s = getStationById().get(work);
      const a = s?.asking;
      if (a && String(a.id || a.requestId || "") === reqId) return a;
    } else {
      for (let i = 0; i < stations.length; i++) {
        const s = stations[i];
        const a = s?.asking;
        if (s?.id === work && a && String(a.id || a.requestId || "") === reqId) return a;
      }
    }
  }
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    const a = s?.asking;
    if ((!work || !s?.id) && a && String(a.id || a.requestId || "") === reqId) return a;
  }
  const top = line.asking;
  if (top && String(top.id || top.requestId || "") === reqId && (!work || !top.step || top.step === work)) return top;
  return null;
}

function lineTimestamp(line) {
  return Number(line.statusAt || line.lastActivityAt || line.updatedAt || line.createdAt) || 0;
}

function createBotPending({ directory, service, store, push } = {}) {
  let closed = false;

  const recentlyHandled = new Map();
  const questionAtCache = new WeakMap(); // questions[] -> { len, hasAt }
  const stationSpecialCache = new WeakMap(); // stations[] -> { len, hasSpecial }

  function questionsHaveExplicitAt(lq) {
    const cached = questionAtCache.get(lq);
    if (cached && cached.len === lq.length) return cached.hasAt;
    let hasAt = false;
    for (let i = 0; i < lq.length; i++) {
      if (lq[i]?.at) { hasAt = true; break; }
    }
    questionAtCache.set(lq, { len: lq.length, hasAt });
    return hasAt;
  }

  function stationsHaveSpecialWait(stations) {
    const cached = stationSpecialCache.get(stations);
    if (cached && cached.len === stations.length) return cached.hasSpecial;
    let hasSpecial = false;
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      if (!s) continue;
      if ((s.wait && (s.kind === "grill" || s.kind === "prototype")) || (s.questions && s.questions.length > 0)) {
        hasSpecial = true;
        break;
      }
    }
    stationSpecialCache.set(stations, { len: stations.length, hasSpecial });
    return hasSpecial;
  }
  const dir = directory || service?.store?.directory || "";
  const dismissFile = dir ? path.join(dir, "bots", "pending-dismissed.json") : "";
  const dismissedByBot = new Map();
  let writeChain = Promise.resolve();

  function capDismissed() {
    let total = 0;
    for (const [botId, map] of dismissedByBot) {
      if (!map.size) {
        dismissedByBot.delete(botId);
        continue;
      }
      if (map.size > DISMISSED_MAX_PER_BOT) {
        const sorted = [...map.entries()].sort((a, b) => a[1].at - b[1].at);
        const drop = map.size - DISMISSED_MAX_PER_BOT;
        for (let i = 0; i < drop; i++) map.delete(sorted[i][0]);
      }
      total += map.size;
    }
    if (total > DISMISSED_MAX_TOTAL) {
      const all = [];
      for (const [botId, map] of dismissedByBot) {
        for (const [key, entry] of map) all.push([botId, key, entry.at]);
      }
      all.sort((a, b) => a[2] - b[2]);
      const drop = total - DISMISSED_MAX_TOTAL;
      for (let i = 0; i < drop; i++) {
        const [botId, key] = all[i];
        const map = dismissedByBot.get(botId);
        if (!map) continue;
        map.delete(key);
        if (!map.size) dismissedByBot.delete(botId);
      }
    }
  }

  function loadDismissed() {
    if (!dismissFile) return;
    try {
      const raw = fs.readFileSync(dismissFile, "utf8");
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return;
      for (const [botId, entries] of Object.entries(parsed)) {
        if (!botId || !isPlainObject(entries)) continue;
        const map = new Map();
        for (const [k, v] of Object.entries(entries)) {
          if (!k || !isPlainObject(v)) continue;
          map.set(k, {
            rev: String(v.rev ?? ""),
            work: String(v.work ?? ""),
            at: Number(v.at) || 0,
          });
        }
        if (map.size) dismissedByBot.set(botId, map);
      }
      capDismissed();
    } catch (err) {
      if (err?.code !== "ENOENT") {
        // Ignore corrupt dismiss state file on startup.
      }
    }
  }

  function serializeDismissed() {
    const out = {};
    for (const [botId, map] of dismissedByBot) {
      if (!map.size) continue;
      const obj = {};
      for (const [k, v] of map) obj[k] = { rev: v.rev, work: v.work, at: v.at };
      out[botId] = obj;
    }
    return JSON.stringify(out);
  }

  function persistDismissed() {
    if (!dismissFile) return Promise.resolve();
    const task = async () => {
      const payload = serializeDismissed();
      await fs.promises.mkdir(path.dirname(dismissFile), { recursive: true, mode: 0o700 });
      const temp = `${dismissFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        await fs.promises.writeFile(temp, payload, { mode: 0o600 });
        await fs.promises.rename(temp, dismissFile);
      } catch (err) {
        try { await fs.promises.unlink(temp); } catch {}
        throw err;
      }
    };
    const next = writeChain.then(task, task);
    writeChain = next.catch(() => {});
    return next;
  }

  loadDismissed();

  function emitBotMessage(botId, message) {
    if (message && typeof store?.unread === "function") {
      publish(service, store, botId, message);
      return;
    }
    service?.eventBus?.publish?.("bot-message", {
      botId,
      ...(message ? { id: message.id, role: message.role } : { role: "pending" }),
      unread: typeof store?.unread === "function" ? store.unread(botId) : 0,
    });
  }

  const warm = createWarmer({ service, tell:botId => emitBotMessage(botId, null) }), { warmProject } = warm;

  function close() {
    closed = true;
    warm.close();
  }

  function markHandled(key, { stateRef, reqRef, rev, work }) {
    if (recentlyHandled.size >= HANDLED_MAX) {
      const oldestKey = recentlyHandled.keys().next().value;
      if (oldestKey !== undefined) recentlyHandled.delete(oldestKey);
    }
    recentlyHandled.set(key, { stateRef, reqRef: reqRef || null, rev: String(rev || ""), work: String(work || ""), at: Date.now() });
  }

  function isSuppressed(key, stateRef, reqRef, rev, work, now) {
    const entry = recentlyHandled.get(key);
    if (!entry) return false;
    if (now - entry.at > HANDLED_TTL_MS) {
      recentlyHandled.delete(key);
      return false;
    }
    if (entry.reqRef) {
      if (entry.reqRef === reqRef) return true;
      recentlyHandled.delete(key);
      return false;
    }
    if (entry.stateRef === stateRef && entry.rev === String(rev || "") && entry.work === String(work || "")) return true;
    recentlyHandled.delete(key);
    return false;
  }

  function collectLine(project, cached, l, slug, runs, baseAt, ctx) {
    const projectId = project.id;
    const projectName = project.name || projectId;
    const stations = Array.isArray(l.stations) ? l.stations : [];
    const {
      now,
      botDismissed,
      withRecords,
      recordsByKey,
      allRecords,
      includeDismissed,
      limit,
      useHeap,
      heap,
      items,
      hasRecentlyHandled,
    } = ctx;
    const taskHasDismissed = Boolean(
      ctx.hasDismissed &&
      (!ctx.dismissedLineKeys || ctx.dismissedLineKeys.has(`${projectId}/${slug}`))
    );

    let ref = "";
    let title = "";
    let lineInfoReady = false;
    let firstText = null;
    let seenText = null;
    let hadStructured = false;
    let hadSkippedSecret = hasSecretAsking(l.asking);
    let stationById = null;
    let stationByQid = null;

    const getStationById = () => {
      if (stationById) return stationById;
      stationById = new Map();
      for (let si = 0; si < stations.length; si++) {
        const s = stations[si];
        if (s && s.id && !stationById.has(s.id)) stationById.set(s.id, s);
      }
      return stationById;
    };

    const getStationByQid = () => {
      if (stationByQid) return stationByQid;
      stationByQid = new Map();
      for (let si = 0; si < stations.length; si++) {
        const s = stations[si];
        const sq = s?.questions;
        if (Array.isArray(sq) && sq.length) {
          for (let qi = 0; qi < sq.length; qi++) {
            const sqItem = sq[qi];
            if (sqItem && sqItem.id != null) {
              const sqId = String(sqItem.id);
              if (!stationByQid.has(sqId)) stationByQid.set(sqId, s);
            }
          }
        }
      }
      return stationByQid;
    };

    const ensureLineInfo = () => {
      if (lineInfoReady) return;
      ref = String(l.ref || l.code || "");
      title = String(l.title || slug);
      lineInfoReady = true;
    };

    const recordTextDedup = (text) => {
      const norm = text.trim();
      if (!norm) return true;
      if (firstText === null) {
        firstText = norm;
        return true;
      }
      if (seenText === null) {
        if (norm === firstText) return false;
        seenText = new Set([firstText, norm]);
        return true;
      }
      if (seenText.has(norm)) return false;
      seenText.add(norm);
      return true;
    };

    const addItem = (item, meta) => {
      if (hasRecentlyHandled && isSuppressed(item.key, cached, meta.reqRef, item.rev, item.work, now)) return;
      let itemDismissed = false;
      if (taskHasDismissed) {
        const d = botDismissed.get(item.key);
        if (d && d.rev === String(item.rev ?? "") && d.work === String(item.work ?? "")) {
          itemDismissed = true;
          if (!ctx.dismissedSet) {
            ctx.dismissedSet = new Set();
            ctx.dismissedKeys = [];
          }
          if (!ctx.dismissedSet.has(item.key)) {
            ctx.dismissedSet.add(item.key);
            ctx.dismissedKeys.push(item.key);
          }
        }
      }
      const rec = recordsByKey && (!itemDismissed || includeDismissed) ? { item, meta } : null;
      const existingKeyBucket = rec ? recordsByKey.get(item.key) : null;
      if (existingKeyBucket) {
        existingKeyBucket.push(rec);
        allRecords.push(rec);
      }
      if (!recordTextDedup(item.text)) return;
      if (itemDismissed && !includeDismissed) return;
      if (useHeap) {
        if (heapPushTopK(heap, item, limit)) ctx.partial = true;
      } else {
        items.push(item);
      }
      if (rec && !existingKeyBucket) {
        allRecords.push(rec);
        recordsByKey.set(item.key, [rec]);
      }
    };

    // 1) Running requests from heldWorks(project, slug).pendingRequests (source of truth).
    if (Array.isArray(runs) && runs.length) {
      for (let ri = 0; ri < runs.length; ri++) {
        const run = runs[ri];
        const entries = pendingRequestEntries(run?.pendingRequests);
        if (!entries) continue;
        for (const [mapKey, rawReq] of entries) {
          if (!rawReq || typeof rawReq !== "object") continue;
          const reqId = String(rawReq.id ?? mapKey ?? "").trim();
          if (!reqId) continue;
          if (Number(rawReq.expiresAt) > 0 && Number(rawReq.expiresAt) <= now) continue;
          if (rawReq.isSecret) {
            hadSkippedSecret = true;
            continue;
          }
          if (rawReq.isBlocking === false) continue;

          const work = String(run.stepId || rawReq.stepId || rawReq.step || "");
          const stateAsking = findMatchingAsking(l, stations, reqId, work, getStationById);
          const req = stateAsking ? { ...stateAsking, ...rawReq, id: reqId } : rawReq;
          if (req.isSecret) {
            hadSkippedSecret = true;
            continue;
          }
          if (req.isBlocking === false) continue;

          const questions = Array.isArray(req.questions) ? req.questions : [];
          if (questions.some((q) => q?.isSecret)) {
            hadSkippedSecret = true;
            continue;
          }

          ensureLineInfo();
          hadStructured = true;

          const isApproval = req.requestType === "approval" || Boolean(req.approval);
          const launchId = String(run.launchId || req.launchId || "");
          const at = Number(req.at || req.since) || baseAt;
          const rev = launchId || reqId;

          if (isApproval) {
            const q0 = questions[0] || {};
            const rawOpts = Array.isArray(q0.options) && q0.options.length
              ? q0.options
              : Array.isArray(req.options) && req.options.length
                ? req.options
                : ["Allow", "Deny"];
            const rawVals = Array.isArray(q0.optionValues) && q0.optionValues.length === rawOpts.length
              ? q0.optionValues
              : Array.isArray(req.optionValues) && req.optionValues.length === rawOpts.length
                ? req.optionValues
                : null;
            const { options, values } = extractOptionsAndValues(rawOpts, rawVals, { lowercaseFallback: true });
            const qid = String(q0.id || `approve-${reqId}`);
            const detail = String(req.toolInput || req.detail || req.toolName || "");
            const text = String(q0.text || req.text || `Allow ${req.toolName || "tool"}${detail ? `: ${detail}` : "?"}`);
            const key = reqKey(projectId, slug, work, reqId);
            addItem(
              {
                key,
                kind: "confirm",
                projectId,
                projectName,
                line: slug,
                ref,
                title,
                work,
                text,
                options,
                values,
                multi: false,
                group: "",
                detail,
                confirmOf: "approval",
                rev,
                at,
              },
              {
                source: "req",
                isApproval: true,
                project,
                line: l,
                slug,
                reqId,
                qid,
                work,
                launchId,
                questions,
                group: "",
                reqRef: rawReq,
                stateRef: cached,
              }
            );
          } else {
            const listQs = questions.length
              ? questions
              : [{ id: reqId, text: String(req.text || req.why || "Waiting for your reply"), options: req.options || [] }];
            const activeQs = [];
            for (let qi = 0; qi < listQs.length; qi++) {
              const q = listQs[qi];
              if (!q) continue;
              if (q.isSecret) {
                hadSkippedSecret = true;
                continue;
              }
              const text = String(q.text || "").trim();
              if (!text) continue;
              activeQs.push({ q, qid: String(q.id || q.key || qi), text });
            }
            const group = reqGroup(work, reqId);
            const metaQuestions = activeQs.map(({ q, qid }) => ({ ...q, id: qid }));
            for (let qi = 0; qi < activeQs.length; qi++) {
              const { q, qid, text } = activeQs[qi];
              const { options, values } = extractOptionsAndValues(q.options, q.optionValues);
              const key = activeQs.length === 1
                ? reqKey(projectId, slug, work, reqId)
                : reqKey(projectId, slug, work, reqId, qid);
              addItem(
                {
                  key,
                  kind: "reply",
                  projectId,
                  projectName,
                  line: slug,
                  ref,
                  title,
                  work,
                  text,
                  options,
                  values,
                  multi: Boolean(q.multiSelect),
                  group,
                  detail: "",
                  confirmOf: "",
                  rev,
                  at,
                },
                {
                  source: "req",
                  isApproval: false,
                  project,
                  line: l,
                  slug,
                  reqId,
                  qid,
                  work,
                  launchId,
                  questions: metaQuestions,
                  group,
                  reqRef: rawReq,
                  stateRef: cached,
                }
              );
            }
          }
        }
      }
    }

    // Single quick scan over stations so done/idle tasks skip Sections 2-4 with zero allocations.
    let hasStationQuestions = false;
    let hasWaitStation = false;
    for (let si = 0; si < stations.length; si++) {
      const s = stations[si];
      if (!s) continue;
      if (!hadSkippedSecret && hasSecretAsking(s.asking)) hadSkippedSecret = true;
      if (Array.isArray(s.questions) && s.questions.length) {
        hasStationQuestions = true;
        if (!hadSkippedSecret) {
          for (let qi = 0; qi < s.questions.length; qi++) {
            const sq = s.questions[qi];
            if (sq && !sq.ticked && sq.isSecret) {
              hadSkippedSecret = true;
              break;
            }
          }
        }
      }
      if (!hasWaitStation && s.state === "wait") hasWaitStation = true;
    }

    // 2) Open Markdown questions (l.questions or station.questions fallback).
    let rawQuestions = Array.isArray(l.questions) && l.questions.length ? l.questions : null;
    if (!rawQuestions && hasStationQuestions) {
      rawQuestions = [];
      for (let si = 0; si < stations.length; si++) {
        const sq = stations[si]?.questions;
        if (Array.isArray(sq) && sq.length) {
          for (let qi = 0; qi < sq.length; qi++) {
            const q = sq[qi];
            rawQuestions.push(q?.workId ? q : { ...q, workId: stations[si].id });
          }
        }
      }
    }
    if (rawQuestions) {
      const canPruneQuestions = useHeap && !withRecords && !taskHasDismissed && !hasRecentlyHandled;
      for (let qi = 0; qi < rawQuestions.length; qi++) {
        const q = rawQuestions[qi];
        if (!q || q.ticked) continue;
        if (q.isSecret) {
          hadSkippedSecret = true;
          continue;
        }
        const text = String(q.text || "").trim();
        if (!text) continue;

        hadStructured = true;
        const qid = String(q.id || qi);
        const at = Number(q.at) || baseAt;
        const key = `${projectId}/${slug}/q:${qid}`;

        if (canPruneQuestions && heap.length === limit && ctx.partial) {
          const worst = heap[0];
          if (at > worst.at || (at === worst.at && key >= worst.key)) {
            recordTextDedup(text);
            continue;
          }
        }

        ensureLineInfo();
        let station = null;
        if (q.workId) {
          station = getStationById().get(q.workId) || null;
        } else if (hasStationQuestions) {
          station = getStationByQid().get(qid) || null;
        }
        const work = String(q.workId || station?.id || "");
        const rev = String(station?.questionRev || l.questionRev || "");
        const { options, values } = extractOptionsAndValues(q.options, q.optionValues);

        addItem(
          {
            key,
            kind: "reply",
            projectId,
            projectName,
            line: slug,
            ref,
            title,
            work,
            text,
            options,
            values,
            multi: Boolean(q.multiSelect),
            group: "",
            detail: "",
            confirmOf: "",
            rev,
            at,
          },
          {
            source: "q",
            project,
            line: l,
            slug,
            qid,
            work,
            rev,
            reqRef: null,
            stateRef: cached,
          }
        );
      }
    }

    // 3) Waiting grill / prototype confirm steps.
    if (!hasWaitStation) return;
    const lineNonHuman = isNonHumanWhy(l.why);
    if (!lineNonHuman) {
      for (let si = 0; si < stations.length; si++) {
        const s = stations[si];
        if (
          !s ||
          s.state !== "wait" ||
          !s.wait ||
          s.done ||
          s.finished ||
          s.off ||
          s.asked ||
          (s.kind !== "grill" && s.kind !== "prototype")
        ) {
          continue;
        }
        if (isNonHumanWhy(s.why)) continue;

        ensureLineInfo();
        hadStructured = true;

        const confirmOf = s.kind === "grill" ? "grill" : "prototype";
        const options = s.kind === "grill" ? ["Go ahead"] : ["Approve and continue"];
        const values = ["approve"];
        const text = String(s.why || s.out || l.why || s.label || options[0]).trim();
        const at = Number(s.endedAt || s.startedAt) || baseAt;
        const key = `${projectId}/${slug}/step:${s.id}`;
        const rev = stepRevision(s);

        addItem(
          {
            key,
            kind: "confirm",
            projectId,
            projectName,
            line: slug,
            ref,
            title,
            work: String(s.id),
            text,
            options,
            values,
            multi: false,
            group: "",
            detail: "",
            confirmOf,
            rev,
            at,
          },
          {
            source: "step",
            project,
            line: l,
            slug,
            stepId: String(s.id),
            work: String(s.id),
            rev,
            reqRef: null,
            stateRef: cached,
          }
        );
      }
    }

    // 4) Run waiting for free-text reply (last Run station in state === "wait", no questions/requests/confirm step/skipped secret).
    if (!hadStructured && !hadSkippedSecret && !lineNonHuman) {
      let lastRun = null;
      for (let si = stations.length - 1; si >= 0; si--) {
        if (isRunStation(stations[si])) {
          lastRun = stations[si];
          break;
        }
      }
      if (
        lastRun &&
        lastRun.state === "wait" &&
        !lastRun.done &&
        !lastRun.finished &&
        !lastRun.off &&
        !lastRun.asked &&
        lastRun.asking?.kind !== "tool" &&
        !(l.asking?.kind === "tool" && (!l.asking.step || l.asking.step === lastRun.id)) &&
        !(lastRun.wait && (lastRun.kind === "grill" || lastRun.kind === "prototype")) &&
        !isNonHumanWhy(lastRun.why)
      ) {
        const waitText = String(l.why || lastRun.why || (l.waitingForReply ? "Needs your reply" : "")).trim();
        if (waitText) {
          ensureLineInfo();
          const work = String(lastRun.id || "");
          const rev = String(lastRun.questionRev || l.questionRev || "");
          const key = `${projectId}/${slug}/q:__waiting__`;
          addItem(
            {
              key,
              kind: "reply",
              projectId,
              projectName,
              line: slug,
              ref,
              title,
              work,
              text: waitText,
              options: [],
              values: [],
              multi: false,
              group: "",
              detail: "",
              confirmOf: "",
              rev,
              at: baseAt,
            },
            {
              source: "q",
              project,
              line: l,
              slug,
              qid: "__waiting__",
              work,
              rev,
              reqRef: null,
              stateRef: cached,
            }
          );
        }
      }
    }
  }

  function collect(bot, {
    limit = MAX_ITEMS,
    warmMissing = true,
    withRecords = false,
    includeDismissed = false,
    targetLineKeys = null,
    checkMissingState = false,
  } = {}) {
    const projects = Core.projectsOf(bot, service?.store?.projects || []);
    const states = service?.states;
    const hasLocalRunEntries = typeof service?.localRunEntries === "function" && typeof service?.key === "function";
    let runsByLineKey = null;
    if (hasLocalRunEntries) {
      const entries = service.localRunEntries();
      if (Array.isArray(entries) && entries.length) {
        runsByLineKey = new Map();
        for (let i = 0; i < entries.length; i++) {
          const [at, run] = entries[i];
          const bucket = runsByLineKey.get(at);
          if (bucket) bucket.push(run);
          else runsByLineKey.set(at, [run]);
        }
      }
    }
    const hasHeldWorks = !hasLocalRunEntries && typeof service?.heldWorks === "function";
    const now = Date.now();
    const useHeap = !withRecords && Number.isFinite(limit);
    const botDismissed = bot?.id ? dismissedByBot.get(bot.id) : null;
    const hasDismissed = Boolean(botDismissed && botDismissed.size > 0);
    let dismissedLineKeys = null;
    if (hasDismissed) {
      dismissedLineKeys = new Set();
      for (const k of botDismissed.keys()) {
        const lk = lineKeyFromItemKey(k);
        if (lk) dismissedLineKeys.add(lk);
      }
    }

    const ctx = {
      now,
      hasDismissed,
      botDismissed,
      dismissedLineKeys,
      dismissedSet: null,
      dismissedKeys: null,
      withRecords,
      recordsByKey: withRecords ? new Map() : null,
      allRecords: withRecords ? [] : null,
      includeDismissed,
      limit,
      useHeap,
      heap: useHeap ? [] : null,
      items: useHeap ? null : [],
      partial: false,
      hasRecentlyHandled: recentlyHandled.size > 0,
    };

    let hasMissingState = false;

    if (targetLineKeys) {
      const targetProjectIds = new Set();
      for (const lk of targetLineKeys) {
        const slash = lk.indexOf("/");
        if (slash > 0) targetProjectIds.add(lk.slice(0, slash));
      }
      for (let pi = 0; pi < projects.length; pi++) {
        const project = projects[pi];
        const cached = states?.get?.(project.id)?.state;
        if (!cached) {
          if (checkMissingState) {
            ctx.partial = true;
            hasMissingState = true;
          }
          continue;
        }
        if (!targetProjectIds.has(project.id)) continue;
        const lines = cached.lines;
        if (!Array.isArray(lines) || !lines.length) continue;
        const projectId = project.id;
        for (let li = 0; li < lines.length; li++) {
          const l = lines[li];
          if (!l || l.archived || l.closed || l.orchestratedBySlug || l.orchOwned || l.isSecret) continue;
          const slug = String(l.id || l.slug || "");
          if (!slug || !targetLineKeys.has(`${projectId}/${slug}`)) continue;
          const runs = hasLocalRunEntries
            ? (runsByLineKey ? runsByLineKey.get(service.key(project, slug)) : null)
            : (hasHeldWorks ? service.heldWorks(project, slug) : null);
          collectLine(project, cached, l, slug, runs, lineTimestamp(l), ctx);
        }
      }
    } else if (useHeap) {
      // Bounded list mode: gather only candidate tasks (zero allocations for idle/done tasks),
      // process oldest baseAt tasks first so the top-K max-heap cutoff skips later dense tasks in O(1).
      const candidates = [];
      let prevPriority = -1;
      let prevBaseAt = -Infinity;
      let needsSort = false;

      for (let pi = 0; pi < projects.length; pi++) {
        const project = projects[pi];
        const cached = states?.get?.(project.id)?.state;
        if (!cached) {
          ctx.partial = true;
          hasMissingState = true;
          if (warmMissing) warmProject(bot, project);
          continue;
        }
        const lines = cached.lines;
        if (!Array.isArray(lines) || !lines.length) continue;

        for (let li = 0; li < lines.length; li++) {
          const l = lines[li];
          if (!l || l.archived || l.closed || l.orchestratedBySlug || l.orchOwned || l.isSecret) continue;
          const rawSlug = l.id || l.slug;
          if (!rawSlug) continue;
          const slug = typeof rawSlug === "string" ? rawSlug : String(rawSlug);

          const runs = hasLocalRunEntries
            ? (runsByLineKey ? runsByLineKey.get(service.key(project, slug)) : null)
            : (hasHeldWorks ? service.heldWorks(project, slug) : null);
          const hasRuns = Boolean(runs && runs.length > 0);
          const hasLineQuestions = Boolean(l.questions && l.questions.length > 0);
          if (!hasRuns && !hasLineQuestions) {
            const stations = l.stations;
            let maybeActive = false;
            if (stations && stations.length > 0) {
              for (let si = 0; si < stations.length; si++) {
                const s = stations[si];
                if (!s) continue;
                if (s.state === "wait" || (s.questions && s.questions.length > 0)) {
                  maybeActive = true;
                  break;
                }
              }
            }
            if (!maybeActive) continue;
          }

          const baseAt = lineTimestamp(l);
          const priority = hasRuns ? 0 : 1;
          if (priority < prevPriority || (priority === prevPriority && baseAt < prevBaseAt)) {
            needsSort = true;
          }
          prevPriority = priority;
          prevBaseAt = baseAt;
          candidates.push({ project, cached, l, slug, runs: hasRuns ? runs : null, baseAt, priority, hasLineQuestions });
        }
      }

      if (needsSort && candidates.length > 1) {
        candidates.sort((a, b) => (a.priority - b.priority) || (a.baseAt - b.baseAt));
      }

      const heap = ctx.heap;
      for (let ci = 0; ci < candidates.length; ci++) {
        const c = candidates[ci];
        const projectId = c.project.id;
        const taskHasDismissed = Boolean(hasDismissed && dismissedLineKeys.has(`${projectId}/${c.slug}`));

        if (heap.length === limit && ctx.partial && !taskHasDismissed && !c.runs) {
          const worst = heap[0];
          if (c.baseAt > worst.at || (c.baseAt === worst.at && `${projectId}/${c.slug}/` > worst.key)) {
            let maybeBeats = false;
            if (c.hasLineQuestions && questionsHaveExplicitAt(c.l.questions)) {
              const lq = c.l.questions;
              for (let qi = 0; qi < lq.length; qi++) {
                const q = lq[qi];
                if (q && q.at && Number(q.at) <= worst.at && !q.ticked && !q.isSecret) {
                  maybeBeats = true;
                  break;
                }
              }
            }
            if (!maybeBeats) {
              const stations = c.l.stations;
              if (stations && stations.length > 0 && stationsHaveSpecialWait(stations)) {
                for (let si = 0; si < stations.length; si++) {
                  const s = stations[si];
                  if (!s) continue;
                  if (
                    s.wait &&
                    s.state === "wait" &&
                    (s.kind === "grill" || s.kind === "prototype") &&
                    (s.endedAt || s.startedAt) &&
                    Number(s.endedAt || s.startedAt) <= worst.at
                  ) {
                    maybeBeats = true;
                    break;
                  }
                  if (!c.hasLineQuestions && s.questions && s.questions.length) {
                    const sq = s.questions;
                    for (let qi = 0; qi < sq.length; qi++) {
                      const q = sq[qi];
                      if (q && q.at && Number(q.at) <= worst.at && !q.ticked && !q.isSecret) {
                        maybeBeats = true;
                        break;
                      }
                    }
                    if (maybeBeats) break;
                  }
                }
              }
            }
            if (!maybeBeats) continue;
          }
        }

        collectLine(c.project, c.cached, c.l, c.slug, c.runs, c.baseAt, ctx);
      }
    } else {
      for (let pi = 0; pi < projects.length; pi++) {
        const project = projects[pi];
        const cached = states?.get?.(project.id)?.state;
        if (!cached) {
          ctx.partial = true;
          hasMissingState = true;
          if (warmMissing) warmProject(bot, project);
          continue;
        }
        const lines = cached.lines;
        if (!Array.isArray(lines) || !lines.length) continue;
        for (let li = 0; li < lines.length; li++) {
          const l = lines[li];
          if (!l || l.archived || l.closed || l.orchestratedBySlug || l.orchOwned || l.isSecret) continue;
          const slug = String(l.id || l.slug || "");
          if (!slug) continue;
          const runs = hasLocalRunEntries
            ? (runsByLineKey ? runsByLineKey.get(service.key(project, slug)) : null)
            : (hasHeldWorks ? service.heldWorks(project, slug) : null);
          collectLine(project, cached, l, slug, runs, lineTimestamp(l), ctx);
        }
      }
    }

    if (hasDismissed && !hasMissingState && !targetLineKeys) {
      for (const k of [...botDismissed.keys()]) {
        if (!ctx.dismissedSet || !ctx.dismissedSet.has(k)) botDismissed.delete(k);
      }
      if (!botDismissed.size) dismissedByBot.delete(bot.id);
    }

    let outItems;
    if (useHeap) {
      ctx.heap.sort(compareItems);
      outItems = ctx.heap;
    } else {
      ctx.items.sort(compareItems);
      if (ctx.items.length > limit) {
        outItems = ctx.items.slice(0, limit);
        ctx.partial = true;
      } else {
        outItems = ctx.items;
      }
    }
    const dismissed = ctx.dismissedKeys || [];
    return withRecords
      ? { items: outItems, partial: ctx.partial, dismissed, allRecords: ctx.allRecords, recordsByKey: ctx.recordsByKey, hasMissingState }
      : { items: outItems, partial: ctx.partial, dismissed };
  }

  function list(bot) {
    warm.refreshChanged(bot, Core.projectsOf(bot, service?.store?.projects || []));
    return collect(bot, { limit: MAX_ITEMS, warmMissing: true, withRecords: false });
  }

  function checkStepStillFirst(meta, throwStale) {
    const stations = Array.isArray(meta.line?.stations) ? meta.line.stations : [];
    const firstStation = stations.find(isUnfinishedStep);
    if (firstStation && (firstStation.id !== meta.stepId || stepRevision(firstStation) !== meta.rev)) {
      throwStale("That step is no longer the first unfinished step.");
    }
    if (typeof service?.readDoc === "function") {
      let md = "";
      try { md = service.readDoc(meta.project, meta.slug); } catch { md = ""; }
      if (typeof md === "string" && md.trim()) {
        const parsed = F.parseLine(md);
        if (parsed.steps.length) {
          const firstStep = parsed.steps.find((s) => !s.done && s.kind !== "orch-review");
          if (!firstStep || firstStep.id !== meta.stepId) {
            throwStale("That step is no longer the first unfinished step.");
          }
        }
      }
    }
  }

  function normalizeReqAnswers(meta, rawAnswers, projectId, slug) {
    const out = {};
    const qs = Array.isArray(meta.questions) ? meta.questions : [];
    const consumed = new Set();
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i];
      if (!q) continue;
      const qid = String(q.id || q.key || i);
      const itemKey = reqKey(projectId, slug, meta.work, meta.reqId, qs.length === 1 ? "" : qid);
      for (const candidate of [qid, q.key, itemKey, q.text]) {
        if (candidate != null && Object.prototype.hasOwnProperty.call(rawAnswers, candidate)) {
          if (out[qid] === undefined) out[qid] = rawAnswers[candidate];
          consumed.add(String(candidate));
        }
      }
    }
    for (const [k, v] of Object.entries(rawAnswers)) {
      if (!consumed.has(k) && out[k] === undefined) out[k] = v;
    }
    return out;
  }

  function extractTargetQuestionAnswer(meta, item, rawAnswers) {
    let qidVal;
    let hasQid = false;
    let keyVal;
    let hasKey = false;
    for (const [k, v] of Object.entries(rawAnswers)) {
      if (k === meta.qid) {
        qidVal = v;
        hasQid = true;
      } else if (k === item.key) {
        keyVal = v;
        hasKey = true;
      } else {
        throw httpError("BOT_INVALID_ARGS", "Answers must match the target question.", 400);
      }
    }
    const matchedVal = hasQid ? qidVal : keyVal;
    if ((!hasQid && !hasKey) || !hasAnswerValue(matchedVal)) {
      throw httpError("BOT_INVALID_ARGS", "Provide an answer for the target question.", 400);
    }
    return matchedVal;
  }

  function labelForValue(item, value) {
    const str = String(value ?? "");
    const idx = item.values.indexOf(str);
    return idx >= 0 ? (item.options[idx] || str) : str;
  }

  async function resolve(bot, body = {}, options = {}) {
    if (!isPlainObject(body) || typeof body.key !== "string" || !body.key.trim()) {
      throw httpError("NOT_PENDING", "That pending item is no longer open.", 404);
    }
    const key = body.key.trim();
    const allowedProjectIds = options?.projectIds == null ? null : new Set(options.projectIds);
    const slash = key.indexOf("/");
    if (allowedProjectIds && slash > 0 && !allowedProjectIds.has(key.slice(0, slash))) {
      throw httpError("BOT_SCOPE", "Choose a project this bot can access.", 400);
    }

    const isDismiss = body.kind === "dismiss";
    const keyLineKey = lineKeyFromItemKey(key);
    let targetLineKeys = null;
    if (keyLineKey) {
      targetLineKeys = new Set([keyLineKey]);
      if (isDismiss && bot?.id) {
        const existingBotMap = dismissedByBot.get(bot.id);
        if (existingBotMap) {
          for (const k of existingBotMap.keys()) {
            const lk = lineKeyFromItemKey(k);
            if (lk) targetLineKeys.add(lk);
          }
        }
      }
    }

    const { allRecords, recordsByKey, hasMissingState } = collect(bot, {
      limit: Infinity,
      warmMissing: false,
      withRecords: true,
      includeDismissed: isDismiss,
      targetLineKeys,
      checkMissingState: isDismiss,
    });

    const matches = recordsByKey.get(key);
    const staleCode = matches?.[0]?.meta.source === "step" ? "STALE_STEP" : "STALE";
    const throwStale = (message) => {
      const fresh = list(bot);
      throw httpError(staleCode, message || "That pending item has changed.", 409, {
        items: fresh.items,
        partial: fresh.partial,
        dismissed: fresh.dismissed,
      });
    };

    if (!matches || matches.length === 0) {
      throw httpError("NOT_PENDING", "That pending item is no longer open.", 404);
    }
    if (matches.length > 1) {
      throwStale("Multiple pending items match that key.");
    }
    const record = matches[0];
    const { item, meta } = record;

    if (allowedProjectIds && !allowedProjectIds.has(item.projectId)) {
      throw httpError("BOT_SCOPE", "Choose a project this bot can access.", 400);
    }

    if (meta.source === "step" && (isDismiss || body.kind === "confirm") && !body.rev) {
      throwStale("Refresh the step before acting on it.");
    }
    if (body.work !== undefined && body.work !== null && String(body.work) !== String(item.work ?? "")) {
      throwStale("That pending item belongs to a different Run.");
    }
    if (body.rev !== undefined && body.rev !== null && String(body.rev) !== String(item.rev ?? "")) {
      throwStale("That pending item has changed.");
    }

    if (isDismiss) {
      const dismissTargets = [record];
      if (item.group) {
        for (const rec of allRecords) {
          if (
            rec !== record &&
            rec.item.group === item.group &&
            rec.item.projectId === item.projectId &&
            rec.item.line === item.line
          ) {
            dismissTargets.push(rec);
          }
        }
      }
      const nowMs = Date.now();
      let botMap = dismissedByBot.get(bot.id);
      const hadBotMap = Boolean(botMap);
      const prevEntries = new Map();
      if (!botMap) {
        botMap = new Map();
        dismissedByBot.set(bot.id, botMap);
      }
      for (const rec of dismissTargets) {
        prevEntries.set(rec.item.key, botMap.has(rec.item.key) ? botMap.get(rec.item.key) : undefined);
        botMap.set(rec.item.key, {
          rev: String(rec.item.rev ?? ""),
          work: String(rec.item.work ?? ""),
          at: nowMs,
        });
      }
      if (!hasMissingState) {
        const liveKeys = new Map();
        for (const rec of allRecords) {
          liveKeys.set(rec.item.key, { rev: String(rec.item.rev ?? ""), work: String(rec.item.work ?? "") });
        }
        for (const [k, entry] of [...botMap.entries()]) {
          const live = liveKeys.get(k);
          if (!live || live.rev !== entry.rev || live.work !== entry.work) {
            botMap.delete(k);
          }
        }
      }
      capDismissed();
      try {
        await persistDismissed();
      } catch (err) {
        for (const [k, prev] of prevEntries) {
          if (prev === undefined) botMap.delete(k);
          else botMap.set(k, prev);
        }
        if (!hadBotMap && !botMap.size) dismissedByBot.delete(bot.id);
        throw err;
      }
      const fresh = list(bot);
      return { ok: true, items: fresh.items, partial: fresh.partial, dismissed: fresh.dismissed };
    }

    const hasText = typeof body.text === "string" && body.text.trim().length > 0;
    const hasAnswers = isPlainObject(body.answers) && Object.keys(body.answers).length > 0;

    if (item.kind === "confirm") {
      if (body.kind !== "confirm" || body.text != null || body.answers != null) {
        throw httpError("CONFIRM_NEEDS_CLICK", "Confirmations must be clicked directly and cannot be answered with text.", 409);
      }
      if (typeof body.value !== "string" || !item.values.includes(body.value)) {
        throw httpError("BOT_INVALID_ARGS", "Choose one of the confirmation options.", 400);
      }
    } else {
      if (body.kind != null && body.kind !== "reply") {
        throw httpError("BOT_INVALID_ARGS", "Reply items require kind:\"reply\".", 400);
      }
      if (!hasText && !hasAnswers) {
        throw httpError("BOT_INVALID_ARGS", "Provide text or answers to reply.", 400);
      }
    }

    let messageText = "";
    const handledRecords = [record];

    try {
      if (meta.source === "step") {
        checkStepStillFirst(meta, throwStale);
        await service.act(meta.project, meta.slug, "approve", { step: meta.stepId, rev: meta.rev });
        messageText = labelForValue(item, body.value);
      } else if (meta.source === "req" && meta.isApproval) {
        const answers = { [meta.qid]: body.value };
        const res = await service.answer(meta.project, meta.slug, meta.qid, body.value, {
          requestId: meta.reqId,
          stepId: meta.work,
          launchId: meta.launchId,
          answers,
        });
        if (res && res.ok === false) throwStale();
        messageText = labelForValue(item, body.value);
      } else if (meta.source === "req") {
        const groupQs = Array.isArray(meta.questions) ? meta.questions : [];
        const isMultiGroup = groupQs.length > 1;
        const answers = hasAnswers
          ? normalizeReqAnswers(meta, body.answers, item.projectId, item.line)
          : {};
        if (hasText) {
          answers[meta.qid] = body.text.trim();
        }
        if (isMultiGroup) {
          const incomplete = groupQs.some((q, i) => {
            const qid = String(q.id || q.key || i);
            return !hasAnswerValue(answers[qid]);
          });
          if (incomplete) {
            throw httpError("GROUP_INCOMPLETE", "Answer every question in this request before submitting.", 409);
          }
        }
        const scalar = hasText ? body.text.trim() : String(answers[meta.qid] ?? Object.values(answers)[0] ?? "");
        const res = await service.answer(meta.project, meta.slug, meta.qid, scalar, {
          requestId: meta.reqId,
          stepId: meta.work,
          launchId: meta.launchId,
          answers,
        });
        if (res && res.ok === false) throwStale();
        if (meta.group) {
          for (const rec of allRecords) {
            if (
              rec !== record &&
              rec.meta.reqRef === meta.reqRef &&
              rec.item.group === meta.group &&
              rec.item.work === item.work &&
              rec.item.line === item.line &&
              rec.item.projectId === item.projectId
            ) {
              handledRecords.push(rec);
            }
          }
        }
        if (isMultiGroup) {
          messageText = groupQs.map((q, i) => {
            const qid = String(q.id || q.key || i);
            const sibKey = reqKey(item.projectId, item.line, meta.work, meta.reqId, qid);
            const sibRec = recordsByKey.get(sibKey)?.[0];
            return labelForValue(sibRec?.item || item, answers[qid]);
          }).join(", ");
        } else {
          messageText = hasText
            ? body.text.trim()
            : Object.values(answers).map((v) => labelForValue(item, v)).join(", ");
        }
      } else if (meta.source === "q" && meta.qid === "__waiting__") {
        let text = "";
        if (hasAnswers) {
          const matchedVal = extractTargetQuestionAnswer(meta, item, body.answers);
          text = hasText
            ? body.text.trim()
            : (Array.isArray(matchedVal) ? matchedVal.map(String).join(", ").trim() : String(matchedVal).trim());
        } else {
          text = body.text.trim();
        }
        const res = await service.answer(meta.project, meta.slug, "__waiting__", text, {
          stepId: meta.work,
          questionRev: meta.rev,
          note: text,
        });
        if (res && res.ok === false) throwStale();
        messageText = text;
      } else {
        // source === "q" for a specific Markdown question: only accept the target question id/key
        // and never suppress other questions or Runs.
        if (hasAnswers) {
          const matchedVal = extractTargetQuestionAnswer(meta, item, body.answers);
          const normalized = { [meta.qid]: matchedVal };
          const firstVal = Array.isArray(matchedVal) ? matchedVal.map(String).join(", ") : String(matchedVal);
          const extra = {
            stepId: meta.work,
            ...(meta.rev ? { questionRev: meta.rev } : {}),
            ...(meta.rev || Array.isArray(matchedVal) ? { answers: normalized } : {}),
          };
          const res = await service.answer(meta.project, meta.slug, meta.qid, firstVal, extra);
          if (res && res.ok === false) throwStale();
          messageText = Array.isArray(matchedVal)
            ? matchedVal.map((v) => labelForValue(item, v)).join(", ")
            : labelForValue(item, matchedVal);
        } else {
          const text = body.text.trim();
          const hasOptions = item.options.length > 0;
          const res = await service.answer(
            meta.project,
            meta.slug,
            meta.qid,
            hasOptions ? "" : text,
            {
              stepId: meta.work,
              ...(meta.rev ? { questionRev: meta.rev } : {}),
              ...(hasOptions ? { note: text } : {}),
            }
          );
          if (res && res.ok === false) throwStale();
          messageText = text;
        }
      }
    } catch (err) {
      if (err?.code === "STALE" || (err?.code === "STALE_STEP" && err.items)) throw err;
      if (STALE_CODES.has(err?.code)) throwStale(err.message);
      throw err;
    }

    for (const hr of handledRecords) {
      markHandled(hr.item.key, { stateRef: hr.meta.stateRef, reqRef: hr.meta.reqRef, rev: hr.item.rev, work: hr.item.work });
    }
    if (typeof service?.cachedStateAsync === "function") {
      Promise.resolve(service.cachedStateAsync(meta.project)).catch(() => {});
    }

    if (store?.append) {
      const card = {
        type: "handled",
        key: item.key,
        projectId: item.projectId,
        line: item.line,
        title: item.title,
        ref: item.ref,
      };
      const message = store.append(bot.id, { role: "user", text: messageText, card });
      emitBotMessage(bot.id, message);
      if (bot.sync) push?.(bot.id);
    }

    const fresh = list(bot);
    return { ok: true, items: fresh.items, partial: fresh.partial, dismissed: fresh.dismissed };
  }

  return { list, resolve, close };
}

module.exports = { createBotPending };
