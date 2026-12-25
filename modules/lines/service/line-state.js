"use strict";
// One Line as the page shows it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const CodeMapImpact = require("../../code-map/impact.js");
const L = require("../../projects/layout.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const CA = require("../../projects/computer-asks.js");
const { writeAtomic } = require("../../projects/store.js");
const ClaudeResults = require("../../agents/claude-results.js");
const { fromFolder } = require("../../agents/agents.js");
const { workOutputs } = require("../../projects/work-outputs.js");
const Workflows = require("../../workflows/workflows.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const { HOME_WORK, homeWorkFacts } = require("../../insights/home-statistics.js");
const Autopilot = require("../../workflows/autopilot.js");
const WorkflowTalk = require("../../workflows/workflow-talk.js");
const AlwaysYours = require("../../projects/always-yours.js");
const Tokens = require("../../insights/token-evidence.js");
const { LINE_DEPS, LINKED, REVIEW_DEADLINE, STALE_REVIEW_MS } = require("./state-inputs.js");
const { conversationSize, lineCostOf } = require("./state-views.js");
const { AGENT_STEPS, ARCHIVED, REVIEW_NODE, STATION_TOKEN_RECORD, challengesOf, draftChoiceOf, draftStarter, isChallengerWork, labelTime, offMainDoc, savedAskPreset, workFacts, workTimes } = require("./steps.js");
const { heldMode } = require("./prompts.js");
const { BACKFILL_MAX_BYTES, fileVersion, pictureOf } = require("./names.js");

// What the file list takes from a Work's result: where its links go, and its words only when they name a Claude Artifact.
// Written out anew, since a piece cut from a text keeps the whole text in memory.
const SHELF_RESULT = new WeakMap();
function shelfResultOf({ text, links } = {}) {
  const named = /claude\.ai\//i.test(text || "");
  return JSON.parse(JSON.stringify({ text:named ? text : "", links:(links || []).map(link => ({ href:link.href })) }));
}

module.exports = class LineState {
  formatToolAsking(waiting, stepId = "") {
    if (!waiting?.asking) return null;
    return {
      kind:"tool",
      ...(waiting.asking.id ? { id:waiting.asking.id } : {}),
      ...(waiting.asking.requestType ? { requestType:waiting.asking.requestType } : {}),
      ...(waiting.asking.approval ? { approval:true } : {}),
      ...(waiting.asking.toolName ? { toolName:waiting.asking.toolName } : {}),
      ...(waiting.asking.toolInput ? { toolInput:waiting.asking.toolInput } : {}),
      ...(waiting.asking.why ? { why:waiting.asking.why } : {}),
      ...(waiting.asking.isSecret ? { isSecret:true } : {}),
      ...(waiting.asking.isBlocking === false ? { isBlocking:false } : {}),
      agent:waiting.agent, since:waiting.asking.at, step:stepId || waiting.stepId || "",
      ...(waiting.launchId ? { launchId:waiting.launchId } : {}),
      answerable:Boolean(waiting.answerTool || (waiting.steer && !waiting.inputClosed && !waiting.stopping)),
      questions:waiting.asking.questions,
    };
  }
  stampUntaggedLineQuestions(project, slug, step, { excludeIds = null } = {}) {
    if (!step?.id) return false;
    let md; try { md = this.readDoc(project, slug); } catch { return false; }
    const doc = F.parseLine(md);
    const writers = this.heldWorks(project, slug).filter(r => r.stepId !== step.id);
    const needsStamp = q => !q.workId && (q.inlineWorkId || (!writers.some(r => !q.explicitAuthor || q.explicitAuthor === r.agent) && !doc.steps.some(w => F.AGENT_LIKE(w) && w.id !== step.id && !w.done && !w.off && (!q.explicitAuthor || w.who === q.explicitAuthor)))) && (!q.explicitAuthor || q.explicitAuthor === step.who) && (!q.inlineWorkId || q.inlineWorkId === step.id) && !(excludeIds && excludeIds.has(q.id));
    if (!doc.questions.some(needsStamp)) return false;
    const stamped = doc.questions.map(q => needsStamp(q) ? { ...q, workId:step.id, explicitAuthor:q.explicitAuthor || (step.who && step.who !== "you" ? step.who : q.from) } : q);
    const next = F.setAbove(md, F.QUESTIONS, F.renderQuestions(stamped));
    if (next === md) return false;
    this.writeDoc(project, slug, next);
    return true;
  }
  // True when a Line saved `status: waiting` only because of an earlier Work's question that a newer turn already superseded.
  isStaleQuestionWait(doc, qsState) {
    if (!doc || doc.status !== "waiting" || !qsState) return false;
    if (qsState.allQuestions.some(q => !q.ticked) || !qsState.supersededQuestions?.length) return false;
    if (doc.steps.some(s => !s.done && F.AGENT_LIKE(s))) return false;
    if (doc.asks.some(s => F.isUnsent(s) && s.held?.reason === "credits")) return false;
    if (Autopilot.waitsForModel(doc.front) || doc.front.why === CA.WAITING) return false;
    if (String(doc.front["workflow state"] || "").trim().toLowerCase() === "waiting") return false;
    const why = String(doc.front.why || "").trim();
    return !why || why === "Your answer" || qsState.supersededQuestions.some(q => q.text === why);
  }
  // Fast read-only check for watchProject: avoids building revByStep SHA-256 hashes for thousands of Works with no ticked question (PE-988).
  hasTickedQuestions(project, slug, doc, { trust = false, detailEntries = null, facts = null } = {}) {
    if (ARCHIVED.has(doc.status)) return false;
    const superseded = F.supersededQuestionWorks(doc.steps);
    const agentWorks = doc.steps.filter(F.AGENT_LIKE);
    if (doc.questions.some(q => {
      if (!q.ticked) return false;
      const ownerId = F.questionOwnerId(q, agentWorks);
      return !(ownerId && superseded.has(ownerId));
    })) return true;
    // What the pass just made of this Line's Work files (store.js detailQuestions), when it is of this very Line.
    if (facts?.doc === doc) return facts.ticked;
    for (const s of agentWorks) {
      if (superseded.has(s.id)) continue;
      const dKey = detailEntries ? `${slug}\0${s.id}` : "";
      let entry;
      if (detailEntries && detailEntries.has(dKey)) entry = detailEntries.get(dKey);
      else {
        const detail = this.stepDetail(project, slug, s, { trust });
        entry = detail ? this.store.readIfThere(project, detail, { trust }) : null;
      }
      if (!entry) continue;
      const ticked = entry.tickedQuestions || (entry.tickedQuestions = new Map());
      if (!ticked.has(s.id)) ticked.set(s.id, F.parseDetailQuestions(entry.text, { workId:s.id }).some(q => q.ticked));
      if (ticked.get(s.id)) return true;
    }
    return false;
  }
  // `trust`: for a caller that only reads (the page's state, the 3-second look); answering a question reads the files again.
  lineQuestionsState(project, slug, doc, { strict = false, trust = false, worksMap = null } = {}) {
    const agentWorks = doc.steps.filter(F.AGENT_LIKE);
    const superseded = F.supersededQuestionWorks(doc.steps);
    const byStep = new Map(agentWorks.map(s => [s.id, []])), detailByStep = new Map();
    const supersededQuestions = [];
    trust &&= !strict;
    const ownWorksPrefix = `works/${slug}/`;
    for (const s of agentWorks) {
      const detail = this.stepDetail(project, slug, s, { strict, trust });
      const missingInMap = Boolean(!strict && worksMap && detail && detail.startsWith(ownWorksPrefix) && !worksMap.has(detail));
      const entry = !detail || missingInMap ? null : strict ? (this.store.strictExists(project, detail) ? this.store.readText(project, detail) : null) : this.store.readIfThere(project, detail, { trust });
      detailByStep.set(s.id, { detail, entry });
      if (!entry) continue;
      for (const q of this.detailOf(project, detail, { entry }).questions || []) {
        const item = { ...q, rawId:q.id, id:`work:${s.id}:${q.id}`, workId:s.id, source:"work", from:q.from !== "agent" ? q.from : (s.who || "agent") };
        if (superseded.has(s.id)) supersededQuestions.push(item);
        else byStep.get(s.id).push(item);
      }
    }
    const lineQuestions = [], unattributedLineQs = [];
    for (const q of doc.questions) {
      const rawWorkId = q.workId || "";
      const ownerId = F.questionOwnerId(q, agentWorks);
      const entry = { ...q, rawId:q.id, id:`line:${q.id}`, rawWorkId, ...(ownerId ? { workId:ownerId } : {}), source:"line" };
      if (ownerId && superseded.has(ownerId)) {
        supersededQuestions.push(entry);
        continue;
      }
      lineQuestions.push(entry);
      if (ownerId) byStep.get(ownerId).push(entry);
      else unattributedLineQs.push(entry);
    }
    const revByStep = new Map();
    for (const s of agentWorks) {
      const list = byStep.get(s.id) || [];
      revByStep.set(s.id, F.hashText(JSON.stringify([s.id, s.who, list.map(q => [q.id, q.source, q.workId, q.text, q.explicitAuthor, q.options, q.checkedOptions])])));
    }
    const allQuestions = [...agentWorks.flatMap(s => byStep.get(s.id) || []), ...unattributedLineQs];
    const hasWorkDetailQs = allQuestions.some(q => q.source === "work");
    const combinedRev = hasWorkDetailQs
      ? F.hashText(JSON.stringify([doc.questionRev, allQuestions.map(q => [q.workId || "", q.source || "", q.id, q.text, q.options, q.checkedOptions || []])]))
      : doc.questionRev;
    return { byStep, revByStep, lineQuestions, allQuestions, supersededQuestions, combinedRev, detailByStep };
  }
  // ---------- Reading it all back for the page ----------
  // A line made here is kept between states until its key changes (keptLines). Something new that a line shows, read from memory
  // or from a file outside its line, Works and own folder, must go in that key too, or the page sees it only 15 to 30 minutes later (never for archived lines).
  lineFrom(project, t, scores = this.orchestrator?.scoresForLine?.(project, t.slug) || [], { strict = false, fileMap = null, realOf = null, assigned, workflows = this.workflows, batch = null, preview = false, local = this.heldWorks(project, t.slug) } = {}) {
    const { doc, slug } = t, orphans = this.orphansOf(project, slug), others = [...(this.live.get(this.key(project, slug))?.values() || [])], live = others[others.length - 1], own = this.runs.get(this.key(project, slug)), run = own || local[0] || orphans[0] || live;
    const liveOn = id => local.find(e => e.stepId === id) || orphans.find(e => e.stepId === id) || others.find(e => e.stepId === id), waiting = ARCHIVED.has(doc.status) ? null : (own?.asking ? own : local.find(e => e.asking) || others.find(e => e.asking));
    const worksMap = !strict && fileMap && batch?.completeWorks && !ARCHIVED.has(doc.status) ? fileMap : null;
    const tokenWorksMap = worksMap && !local.length && !orphans.length && !live ? worksMap : null;
    const ownWorksPrefix = `works/${slug}/`;
    const qsState = this.lineQuestionsState(project, slug, doc, { strict, trust:!strict, worksMap:tokenWorksMap });
    const staleWaiting = !waiting && this.isStaleQuestionWait(doc, qsState);
    const status = staleWaiting ? (doc.front["merge into"] ? "ready" : "done") : doc.status;
    const effectiveWhy = staleWaiting ? "" : (doc.front.why || "");
    const waitingForModel = Autopilot.waitingStepOf(doc);
    const detailEntries = new Map();
    for (const item of qsState.detailByStep?.values() || []) if (item.detail && item.entry) detailEntries.set(item.detail, item.entry);
    const readDetail = rel => {
      const entry = detailEntries.get(rel);
      return entry?.detail || this.detailOf(project, rel, { trust:!strict, entry });
    };
    // The Works something is on now: PenEcho's own run, verified live orphans from a prior PenEcho, and each conversation in another app.
    const localIds = new Set([...local.map(e => e.stepId), ...orphans.map(e => e.stepId)].filter(Boolean)), declared = new Set([...localIds, ...others.map(e => e.stepId)].filter(Boolean));
    const finished = F.FINISHED.has(status), curIndex = finished ? -1 : doc.steps.findIndex(s => !s.done && s.kind !== "orch-review");
    const defaultContinue = this.defaultStoppedWork(doc);
    const continueBlocked = ARCHIVED.has(status) || orphans.length || this.isStoppingLine(project, slug, local) || this.startsNow.has(this.key(project, slug));
    const resolve = href => L.fromLine(href), outside = href => /^[a-z]+:/i.test(href);
    const fileOf = link => ({ name:link.name, path:resolve(link.href), image:link.image });
    const asked = s => [...s.pictures, ...s.files].filter(link => !outside(link.href)).map(fileOf);
    // What a Work made, as its result points to it (work-outputs.js): a Canvas of its own shows under that Work with the line's pictures,
    // unless the line already shows it (an agent that drew without naming the line made it there, and only its detail file says so);
    // a page, a document, a picture, a Claude Artifact, another line or a prototype page in the code is one of its outputs.
    // What you put on the line yourself, and what it shows already, is not said again.
    const stepMedia = s => [...s.pictures.filter(p => !outside(p.href)).map(p => resolve(p.href)), ...(s.canvas?.path ? [pictureOf(s.canvas.path)] : [])];
    const askedShown = doc.steps.flatMap(s => (F.AGENT_LIKE(s) ? [] : [...stepMedia(s), ...s.files.filter(f => !outside(f.href)).map(f => resolve(f.href))]));
    const drawn = [], shown = new Set([...askedShown, ...doc.steps.flatMap(stepMedia)]), lineShown = new Set(shown);
    let codeRoots = null;
    const lineDeps = new Map();
    const resolveReal = realOf || (file => { try { return (fs.realpathSync.native || fs.realpathSync)(file); } catch { return ""; } });
    const mtimeOf = rel => {
      const listed = !strict ? fileMap?.get(rel) : null;
      if (listed && Number.isFinite(listed.mtime) && listed.mtime > 0) return listed.mtime;
      try { return fs.statSync(this.store.full(project, rel)).mtimeMs; } catch { return 0; }
    };
    const madeIn = (step, detail, startedAt = 0, { endedAt = 0, includeHow = false } = {}) => {
      codeRoots ||= [...project.codePaths, ...(doc.front.branch ? [this.worktreeFor(project, slug)] : [])].map(resolveReal).filter(Boolean);
      const det = readDetail(detail);
      const stepShown = new Set([...askedShown, ...stepMedia(step)]);
      const made = workOutputs({ detail, result:det.result, ...(includeHow && det.how ? { how:det.how } : {}), docs:project.docsPath, home:os.homedir(), exists:rel => (!strict && fileMap?.has(rel)) || this.store.exists(project, rel, { trust:!strict }), isFile:file => { try { return fs.statSync(file).isFile(); } catch { return false; } }, real:file => resolveReal(file) || file, codeRoots, shown, stepShown, self:slug, isLine:other => { const is = this.isLine(project, other); lineDeps.set(other, is); return is; }, startedAt, endedAt, mtimeOf });
      for (const c of made.canvases) if (!lineShown.has(c.path)) { lineShown.add(c.path); drawn.push(c); }
      return made;
    };
    const ratings = new Map(scores.map(r => [r.work, r]));
    let reviewDeadline = Infinity;
    const stepById = new Map(doc.steps.map(step => [step.id, step]));
    const storedReviews = new Map(), reviewsDeleted = new Set(String(doc.front["reviews deleted"] || "").split(/[\s,]+/).filter(Boolean));
    const orchReviewDetailByStep = new Map();
    for (const s of doc.steps) {
      if (s.kind !== "orch-review") continue;
      const rel = this.stepDetail(project, slug, s, { strict, trust:!strict });
      const found = rel && !strict ? this.store.readIfThere(project, rel, { trust:true }) : null;
      const det = !rel ? null : strict ? (this.store.strictExists(project, rel) ? this.detailOf(project, rel) : null) : found ? this.detailOf(project, rel, { entry:found }) : null;
      if (found) detailEntries.set(rel, found);
      const parsed = det?.orchReview || null;
      const targetId = s.reviewOf || parsed?.work || (s.id.endsWith("--review") ? s.id.slice(0, -8) : "");
      orchReviewDetailByStep.set(s.id, { rel:det ? rel : "", parsed, targetId });
      if (targetId && parsed) storedReviews.set(targetId, parsed);
    }
    const mergedReviewFor = (workId, workStation = null) => {
      let score = ratings.get(workId) || null;
      const stored = storedReviews.get(workId) || null;
      // A review you deleted is not shown from the rating kept of it.
      if (score && !stored && !score.reviewing && !score.isReview && reviewsDeleted.has(workId)) score = { ...score, review:null, reviewStopped:null, score:null, note:"" };
      if (!score && !stored) return null;
      const isReview = Boolean(score?.isReview);
      if (isReview) return { isReview:true };
      let reviewing = false, reviewPending = null, reviewStopped = null, review = null;
      if (score?.reviewing) {
        reviewing = true;
        reviewPending = score.reviewPending || stored?.reviewPending || null;
      } else if (stored?.state === "reviewing" && stored.reviewPending) {
        const startedAt = Date.parse(stored.reviewPending.startedAt || "");
        const newerRecordDone = score?.review?.at && stored.reviewPending.startedAt && String(score.review.at) >= String(stored.reviewPending.startedAt);
        const newerRecordStopped = score?.reviewStopped?.stoppedAt && stored.reviewPending.startedAt && String(score.reviewStopped.stoppedAt) >= String(stored.reviewPending.startedAt);
        if (!newerRecordDone && !newerRecordStopped) {
          if (Number.isFinite(startedAt) && Date.now() - startedAt <= STALE_REVIEW_MS) {
            reviewing = true;
            reviewPending = stored.reviewPending;
            const deadline = startedAt + STALE_REVIEW_MS + 1;
            if (deadline < reviewDeadline) reviewDeadline = deadline;
          } else {
            reviewStopped = {
              ...stored.reviewPending,
              stoppedAt:new Date(Number.isFinite(startedAt) ? startedAt + STALE_REVIEW_MS : Date.now()).toISOString(),
              stopWhy:"error",
              reason:"Review stopped before finishing.",
            };
          }
        }
      }
      if (!reviewing) {
        const localStopped = score?.reviewStopped && typeof score.reviewStopped === "object" ? score.reviewStopped : null;
        const diskStopped = stored?.state === "stopped" && stored.reviewStopped && typeof stored.reviewStopped === "object" ? stored.reviewStopped : null;
        const diskDoneAfterLocalStop = Boolean(
          localStopped && stored?.state === "done" && stored.review?.at
          && (!localStopped.stoppedAt || String(stored.review.at) >= String(localStopped.stoppedAt))
        );
        const activeLocalStopped = diskDoneAfterLocalStop ? null : localStopped;
        const rawStopped = activeLocalStopped && diskStopped
          ? (String(diskStopped.stoppedAt || "") >= String(activeLocalStopped.stoppedAt || "") ? diskStopped : activeLocalStopped)
          : (activeLocalStopped || diskStopped || reviewStopped);
        if (rawStopped && typeof rawStopped === "object") {
          const canCont = typeof rawStopped.canContinue === "boolean"
            ? rawStopped.canContinue
            : Boolean(this.orchestrator?.reviews?.canContinueStopped?.(rawStopped, workStation));
          reviewStopped = { ...rawStopped, canContinue:canCont };
        }
      }
      if (!reviewing && !reviewStopped) {
        const recRev = score?.review && typeof score.review === "object" ? score.review : null;
        const diskRev = stored?.review && typeof stored.review === "object" ? stored.review : null;
        if (diskRev && recRev) {
          const diskAt = String(diskRev.at || ""), recAt = String(recRev.at || "");
          review = diskAt >= recAt ? diskRev : recRev;
        } else {
          review = diskRev || recRev || null;
        }
      }
      const reviewIgnored = Boolean(review?.ignored ?? score?.ignored);
      const revScoreNum = review && !reviewIgnored && review.verdict !== "unverified" && typeof review.score === "number" && review.score >= 1 && review.score <= 5
        ? Math.round(review.score * 10) / 10
        : null;
      const effScore = review ? revScoreNum : (score?.score ?? null);
      const orchNote = review ? String(review.note || score?.note || "") : String(score?.note || "");
      const orchScoredAt = review ? String(review.at || score?.scoredAt || "") : String(score?.scoredAt || "");
      const orchBy = review ? String(review.by || score?.by || "") : String(score?.by || "");
      const orchSource = review ? String(review.source || score?.source || "reviewer") : String(score?.source || "");
      return {
        isReview:false,
        reviewing,
        reviewPending,
        reviewStopped,
        review,
        score:effScore,
        ignored:reviewIgnored,
        note:orchNote,
        scoredAt:orchScoredAt,
        by:orchBy,
        source:orchSource,
        scope:score?.scope || "",
        scopeSource:score?.scopeSource || "",
      };
    };
    const stations = doc.steps.map((s, i) => {
      if (s.kind === "orch-review") {
        const meta = orchReviewDetailByStep.get(s.id) || { rel:"", parsed:null, targetId:s.reviewOf || "" };
        const workId = meta.targetId || (s.id.endsWith("--review") ? s.id.slice(0, -8) : "");
        const workStep = workId ? stepById.get(workId) : null;
        const merged = (workId && mergedReviewFor(workId, workStep ? { id:workStep.id, agent:workStep.who } : null)) || null;
        const reviewing = Boolean(merged?.reviewing);
        const pending = reviewing ? (merged.reviewPending || meta.parsed?.reviewPending || null) : null;
        const stopped = !reviewing ? (merged?.reviewStopped || (meta.parsed?.state === "stopped" ? meta.parsed.reviewStopped : null) || null) : null;
        const rev = !reviewing && !stopped ? (merged?.review || meta.parsed?.review || null) : null;
        const info = rev || pending || stopped || {};
        const unexpected = Boolean(stopped && stopped.stopWhy !== "stopped");
        // What the reviewer used is kept beside the review's detail file, as a Work's is.
        const rvTokens = meta.rel && !preview && (!tokenWorksMap || !meta.rel.startsWith(ownWorksPrefix) || tokenWorksMap.has(meta.rel.replace(/\.md$/, ".tokens.json"))) ? this.tokenRecord(project, meta.rel, { strict, trust:!strict }) : null;
        const rvState = reviewing ? "active" : stopped ? (unexpected ? "error" : "off") : s.off ? "off" : (rev || s.done ? "done" : "error");
        const rvOff = stopped && !unexpected ? "stopped" : (s.off || "");
        const rvOut = rev
          ? (String(rev.note || "").trim() || (rev.verdict === "unverified" ? "Unverified" : rev.score != null ? `${rev.score}/5` : s.out))
          : stopped
            ? (stopped.reason || s.out || "Stopped")
            : reviewing
              ? "Reviewing…"
              : s.out;
        const rvStation = {
          id:s.id,
          index:i,
          kind:"orch-review",
          isOrchReview:true,
          workId,
          workLabel:workStep?.label || workId || "Work",
          workAgent:workStep?.who || "",
          workTook:workStep?.took || "",
          label:s.label || "Orchestrator review",
          state:rvState,
          ...(rvOff ? { off:rvOff } : {}),
          ...(stopped?.stopWhy ? { stopWhy:stopped.stopWhy } : {}),
          ...(stopped?.reason ? { why:stopped.reason } : {}),
          ...(stopped?.resetsAt ? { resetsAt:stopped.resetsAt } : {}),
          ...(stopped?.canContinue ? { canContinue:true } : {}),
          reviewing,
          review:rev,
          reviewPending:pending,
          reviewStopped:stopped,
          agent:info.agent || s.who || "",
          took:rev?.took || s.took || "",
          when:rev?.at || stopped?.stoppedAt || pending?.startedAt || s.when || "",
          out:rvOut,
          text:s.text,
          files:[],
          pictures:[],
          refers:[],
          detail:meta.rel || "",
          ...(meta.rel ? { tokens:this.tokenSummary(rvTokens), tokenEvidencePath:meta.rel.replace(/\.md$/, ".tokens.json") } : {}),
        };
        if (meta.rel) Object.defineProperty(rvStation, STATION_TOKEN_RECORD, { value:this.stationTokenSnapshot(rvTokens) });
        return rvStation;
      }
      const score = F.AGENT_LIKE(s) ? mergedReviewFor(s.id, { id:s.id, agent:s.who }) : null;
      const isReview = s.kind === "review" || score?.isReview;
      const unsent = F.isUnsent(s), finishedAsk = F.isFinishedAsk(s), savedPreset = savedAskPreset(s);
      let state = s.off ? "off" : s.done && !unsent ? "done" : "todo";
      // Stopped or discarded work is done, so nothing below makes it current again. It counts for nothing.
      if (i === curIndex) {
        // While PenEcho's own run is on a later Work, an earlier one waits its turn, unless a conversation in another app has it (PE-503).
        if (status === "working") state = local.length && !declared.has(s.id) && AGENT_STEPS.has(s.kind) && !this.appOwner(project, slug, s.id) ? "todo" : "active";
        else if (status === "waiting" || status === "ready") state = "wait";
        else if (status === "stopped") state = "error";
      } else if (status === "working" && !s.done && declared.has(s.id)) state = "active";
      if (!s.done && localIds.has(s.id)) state = "active";
      const followed = !localIds.has(s.id) && others.find(entry => entry.stepId === s.id);
      const liveEntry = liveOn(s.id);
      const ownAsking = !ARCHIVED.has(status) && liveEntry?.asking ? this.formatToolAsking(liveEntry, s.id) : (!ARCHIVED.has(status) && waiting && !waiting.stepId && i === curIndex ? this.formatToolAsking(waiting, s.id) : null);
      const isAsked = Boolean(ownAsking && ownAsking.isBlocking !== false);
      if (isAsked) state = "wait";
      const cachedDetail = F.AGENT_LIKE(s) ? qsState.detailByStep?.get(s.id) : null;
      const detail = !F.AGENT_LIKE(s) ? "" : cachedDetail ? cachedDetail.detail : this.stepDetail(project, slug, s, { strict, trust:!strict });
      const found = !detail ? null : cachedDetail ? cachedDetail.entry : (!strict ? this.store.readIfThere(project, detail, { trust:true }) : null);
      if (detail && found && !detailEntries.has(detail)) detailEntries.set(detail, found);
      const info = !detail ? null : found ? this.detailOf(project, detail, { entry:found }).front : (strict && !cachedDetail && this.store.strictExists(project, detail) ? this.detailOf(project, detail).front : null);
      let stepTasks = [];
      if (detail) { try { stepTasks = readDetail(detail).tasks || []; } catch { /* No file to read yet. */ } }
      const changed = String(info?.changes || "").match(/^\+(\d+) -(\d+) (\d+)$/);
      const includeHow = (state === "off" || state === "error" || Boolean(info?.["stop why"])) && s.off !== "discarded";
      const times = F.AGENT_LIKE(s) ? workTimes(info, s) : null, made = info && !preview ? madeIn(s, detail, times?.startedAt || 0, { endedAt:times?.endedAt || 0, includeHow }) : null;
      const stepQs = F.AGENT_LIKE(s) ? (qsState.byStep.get(s.id) || []).map(q => ({ id:q.id, ...(q.workId ? { workId:q.workId } : {}), ...(q.source ? { source:q.source } : {}), from:q.from, text:q.text, options:q.options, optionLines:q.optionLines })) : null;
      const stepQRev = F.AGENT_LIKE(s) ? (qsState.revByStep.get(s.id) || doc.questionRev) : "";
      const session = !continueBlocked && !liveEntry && (!run || s !== defaultContinue) && this.stoppedWork(doc, s)
        && detail === F.detailPath(slug, s.id) && this.workSession(project, slug, s, info);
      const canContinue = session && !this.isSessionRunning(s.who, session.id) && !this.appOwner(project, slug, s.id)
        && this.agents.hasResumeSession?.(s.who, session.id) !== false;
      const tokenRecord = detail && !preview && (!tokenWorksMap || !detail.startsWith(ownWorksPrefix) || tokenWorksMap.has(detail.replace(/\.md$/, ".tokens.json"))) ? this.tokenRecord(project, detail, { strict, trust:!strict }) : null;
      const facts = workFacts(info);
      // A quota gate can stop a Work before launch, before there is a
      // completion record. Do not attribute that pause to the person.
      if (s === waitingForModel && s.off === "stopped" && !facts.stopWhy) {
        facts.stopWhy = "limit";
        if (/back about /.test(effectiveWhy)) facts.resetsAt = doc.front["autopilot retry"];
      }
      if (!facts.agentSelection && !facts.autopilot && F.AGENT_LIKE(s) && !s.replaces && doc.steps[i - 1]?.manualStep1) facts.agentSelection = "manual";
      const diskOrch = !isReview && !reviewsDeleted.has(s.id) ? facts.diskOrchRating || null : null;
      const useDiskOrch = Boolean(
        diskOrch && !score?.review && (
          !score
          || (score.score == null && !score.ignored)
          || (diskOrch.scoredAt && (!score.scoredAt || String(diskOrch.scoredAt) >= String(score.scoredAt)))
        )
      );
      const effOrchScore = useDiskOrch ? (!diskOrch.ignored && diskOrch.verdict !== "unverified" ? (diskOrch.score ?? null) : null) : (score?.score ?? null);
      const effOrchNote = useDiskOrch ? (diskOrch.note || "") : (score?.note || "");
      const effOrchScoredAt = useDiskOrch ? (diskOrch.scoredAt || "") : (score?.scoredAt || "");
      const effOrchBy = useDiskOrch ? (diskOrch.by || "") : (score?.by || "");
      const effOrchSource = useDiskOrch ? (diskOrch.source || "") : (score?.source || "");
      const effOrchIgnored = useDiskOrch ? Boolean(diskOrch.ignored) : Boolean(score?.ignored);
      const effOrchScope = score?.scope || diskOrch?.scope || "";
      const effOrchScopeSource = score?.scope ? (score.scopeSource || "") : (diskOrch?.scopeSource || "");
      const station = { id:s.id, index:i, kind:s.kind, label:s.label, ...(info?.["continued from work"] ? { continuedFromWork:info["continued from work"] } : {}), canvas:this.stepCanvas(doc, s), held:savedPreset ? null : s.held || null, ...(savedPreset ? { savedAgentId:savedPreset } : {}), make:s.make || null, ...(s.orchestrate ? { orchestrate:true } : {}), ...(doc.front[F.ORCH_WORKS] && F.AGENT_LIKE(s) && F.asksFor(doc.steps, s).some(a => a.orchestrate) ? { orchestrated:true } : {}), state, ...(times ? times : {}), off:s.off || "", asked:isAsked, ...(ownAsking ? { asking:ownAsking } : {}), ...(stepQs ? { questions:stepQs, questionRev:stepQRev } : {}), ...(stepTasks.length ? { tasks:stepTasks } : {}), unsent, ...(unsent && F.linkLines(s.body).length ? { hasRefs:true } : {}), canFinishUnsent:unsent && !ARCHIVED.has(status), finishedAsk, ...(s.answered ? { answered:true } : {}), reviewed:finishedAsk || Boolean(F.AGENT_LIKE(s) && s.done && info?.reviewed), agent:liveEntry?.autopilotChoosing ? (liveEntry.agent || "") : (liveEntry?.agent || s.who || ""), took:s.took || (s.off && s.off !== "discarded" ? info?.took || "" : ""), when:s.when || s.took || (s.off && s.off !== "discarded" ? info?.took || "" : ""), via:s.via, text:s.text, out:s.out, wait:s.wait, taskMode:s.taskMode || "", ...(detail ? { tokens:this.tokenSummary(tokenRecord), tokenEvidencePath:detail.replace(/\.md$/, ".tokens.json") } : {}), refers:s.refers.map(ref => ({ label:ref.label.split(" · ")[0], words:ref.words, step:F.referTarget(doc, ref)?.id || "" })), files:asked(s), pictures:[...s.pictures.filter(p => !outside(p.href)).map(p => ({ title:p.name, path:resolve(p.href) })), ...(made?.canvases || [])], ...(made?.outputs.length ? { outputs:made.outputs } : {}), detail:info ? detail : "", diff:changed ? { add:+changed[1], del:+changed[2], files:+changed[3] } : null, ...facts,
        ...(canContinue ? { canContinue:true } : {}),
        ...(followed ? { stopIn:this.followedStopTarget(followed) } : {}),
        // A run of this PenEcho: Stop on this Work alone ends it (stopOneWork). A server without this says nothing, and then the page offers no Stop on a Work.
        ...(!s.done && localIds.has(s.id) ? { stopOne:true } : {}),
        ...(isReview ? { isReview:true } : {}),
        ...(!isReview && (effOrchScore != null || score?.review || effOrchIgnored) ? { ...(effOrchScore != null ? { orchScore:effOrchScore } : {}), orchNote:effOrchNote, orchScoredAt:effOrchScoredAt, orchBy:effOrchBy, ...(effOrchSource ? { orchSource:effOrchSource } : {}), ...(effOrchIgnored ? { orchIgnored:true } : {}), ...(score?.review ? { review:score.review } : {}) } : {}),
        ...(!isReview && effOrchScope ? { orchScope:effOrchScope, ...(effOrchScopeSource ? { orchScopeSource:effOrchScopeSource } : {}) } : {}),
        ...(!isReview && score?.reviewing ? { reviewing:true, ...(score.reviewPending ? { reviewPending:score.reviewPending } : {}) } : {}),
        ...(!isReview && !score?.reviewing && score?.reviewStopped ? { reviewStopped:score.reviewStopped } : {}),
        ...(state === "active" && liveOn(s.id)?.saying ? { saying:liveOn(s.id).saying } : {}),
        now:state === "active" ? liveOn(s.id)?.now || (!run?.stepId || run.stepId === s.id ? run?.now : "") || "Working" : "", why:isAsked ? ownAsking.questions[0]?.text || "" : i === curIndex && ["waiting", "stopped", "ready"].includes(status) ? doc.front.why || (status === "ready" ? "Only you merge" : "") : "",
        ...(s.kind === "meeting" ? { meetingId:s.meetingId || String(doc.front.meeting || "").trim() } : {}),
        // Challengers picked on an Ask; an Ask or Work that is part of a challenge, and what the Challenger found.
        ...(s.kind === "ask" && s.challengers?.length ? { challengers:s.challengers } : {}),
        ...(s.kind === "ask" && s.skills?.length ? { skills:s.skills } : {}),
        ...(s.kind === "ask" && s.workflowPick ? { workflowPick:s.workflowPick } : {}),
        ...(s.kind === "ask" && s.challenge ? { challenge:s.challenge } : {}),
        ...(s.kind === "ask" && s.workflow ? { workflow:s.workflow } : {}),
        // Sent for PenEcho Auto to pick the model: what ran next was not the person's own keep-or-move (M15 k).
        ...(s.kind === "ask" && s.autoPick && !unsent ? { autoPick:true } : {}),
        ...(challengesOf(doc).get(s.id) ? { challenge:{ role:challengesOf(doc).get(s.id).role, work:challengesOf(doc).get(s.id).work, names:challengesOf(doc).get(s.id).names, ...(info?.challenge ? { verdict:String(info.challenge) } : {}) } } : {}),
        // Merged in from another line (P4): which one.
        ...(s.from ? { from:s.from } : {}) };
      if (detail) Object.defineProperty(station, STATION_TOKEN_RECORD, { value:this.stationTokenSnapshot(tokenRecord) });
      let detailDoc = null;
      if (info && detail) {
        try { detailDoc = readDetail(detail); } catch { /* Detail file unavailable. */ }
      }
      if (F.AGENT_LIKE(s)) Object.defineProperty(station, HOME_WORK, { value:homeWorkFacts(doc.steps, s, info, detailDoc?.result?.text || "") });
      if (detailDoc) SHELF_RESULT.set(station, shelfResultOf(detailDoc.result));
      return station;
    });
    // A sub-Line's first Ask is the Orchestrator's, which made the Line (PE-1779); later ones it sends say so (ORCH_VIA).
    const subLine = Boolean(doc.front["orchestrated by"] || doc.front["orchestrated by slug"]);
    if (subLine) {
      // The Orchestrator's Asks: its first, and any before a Work it gave out (its records), also from before Asks said so.
      const first = stations.find(s => s.kind === "ask" && !s.unsent && !s.finishedAsk);
      if (first) first.byOrch = true;
      const gave = assigned === undefined ? this.orchestrator?.assignedByLine?.(project)?.get(t.slug) : assigned;
      if (gave?.size) {
        stations.forEach((s, i) => {
          if (s.kind !== "ask" || s.byOrch || s.unsent) return;
          const next = stations.slice(i + 1).find(x => x.kind === "ask" || LINE_STATUS.isWork(x));
          if (next && next.kind !== "ask" && gave.has(next.id)) s.byOrch = true;
        });
      }
    }
    // What you moved past: finished before an Ask you sent later, or folded into the fix of a Challenger (line-status.js passedIds).
    for (const id of LINE_STATUS.passedIds(stations, s => (s.kind === "ask" ? labelTime(s.when) : s.endedAt || 0))) {
      const s = stations.find(x => x.id === id);
      if (s) s.passed = true;
    }
    // Run by the Orchestrator while its latest Ask is: the person's own Ask hands it back to them.
    const lastAsk = [...stations].reverse().find(s => s.kind === "ask" && !s.unsent && !s.finishedAsk && !s.challenge && !/^Answered for you by your Personal agent\b/.test(String(s.text || "")));
    const orchOwned = subLine && Boolean(lastAsk) && !LINE_STATUS.ownAsk(lastAsk);
    const gitState = this.gitCache.get(this.key(project, slug)), asks = stations.filter(s => s.kind === "ask");
    const askOf = s => ({ text:s?.text ?? "", when:s?.when || doc.front.created || "", who:"you", via:s?.via || "", files:s?.files || [] });
    // What came of the latest work, whole, for the places that show a result without opening the Topic.
    const wfAll = workflows
      ? WorkflowRun.allStatesOf(doc, {
          service:this,
          workflows,
          project,
          slug,
          readDetail:w => {
            const st = stations.find(x => x.id === w.id);
            if (!st?.detail) return null;
            const d = readDetail(st.detail);
            return { rel:st.detail, front:d.front || {}, resultText:d.result?.text || "" };
          },
        })
      : [];
    const wfHeaderRun = doc.front.workflow ? (Number(doc.front["workflow run"]) || 1) : 0;
    const wfRun = wfHeaderRun ? (wfAll.find(r => r.run === wfHeaderRun) || null) : null;
    const wfPayload = wfRun ? WorkflowRun.linePayload(wfRun) : null;
    const wfRunsPayload = wfAll.length > 1 || (wfAll.length === 1 && !wfRun)
      ? wfAll.map(r => (r === wfRun ? wfPayload : WorkflowRun.linePayload(r)))
      : null;
    let workflowChoosing = null;
    let workflowNone = null;
    if (!wfRun && this.workflows) {
      const isCanvasStep = stepId => Boolean(stepId && this.stepCanvas(doc, doc.steps.find(s => s.id === stepId)));
      const choosingRun = local.find(r => (r.workflowChoosing || r.autopilotChoosing) && !r.workflowMarker && !r.onCanvas && !isCanvasStep(r.stepId));
      const noneRun = local.find(r => r.workflowMarker?.id === "none" && !r.onCanvas && !isCanvasStep(r.stepId));
      if (choosingRun && WorkflowRun.isEnabledForLine(this, doc)) {
        workflowChoosing = { workId:choosingRun.stepId || "", ...(choosingRun.autopilotChoosing ? { reader:choosingRun.agent || "" } : !choosingRun.agent ? { reader:"" } : {}) };
      } else if (doc.front["workflow cleared"] === "user") {
        const latestActiveOrDone = [...stations].reverse().find(s => F.AGENT_LIKE(s) && s.state !== "off");
        if (latestActiveOrDone && !latestActiveOrDone.canvas) {
          workflowNone = {
            workId:latestActiveOrDone.id || "",
            by:"user",
            prevWorkflowId:String(doc.front["workflow prev"] || "").trim(),
          };
        }
      } else if (noneRun) {
        workflowNone = { workId:noneRun.stepId || "", by:"agent", prevWorkflowId:"" };
      } else {
        const latestWorkSt = [...stations].reverse().find(s => F.AGENT_LIKE(s) && s.state !== "off" && s.detail);
        const latestDetFront = latestWorkSt?.detail ? readDetail(latestWorkSt.detail).front : null;
        const latestMarker = latestDetFront?.["workflow marker"] ? Workflows.markerOf(latestDetFront["workflow marker"]) : null;
        const canInferChoosing = WorkflowRun.isEnabledForLine(this, doc) && !doc.front["orchestrated by"] && !doc.front["orchestrated by slug"];
        const lineKey = this.key(project, slug);
        const externalWork = s => Boolean(
          others.some(e => e.stepId === s.id)
          || this.appOwner(project, slug, s.id)
          || (live && !localIds.has(s.id))
          || ((doc.front.source || doc.front["import session"]) && !localIds.has(s.id) && !this.startsNow.has(lineKey))
        );
        const activePlain = canInferChoosing
          ? stations.find(s => F.AGENT_LIKE(s) && s.state === "active" && !s.canvas && !s.challenge && !s.isReview && !local.some(r => r.stepId === s.id) && !externalWork(s))
          : null;
        const activePlainStep = activePlain ? stepById.get(activePlain.id) : null;
        const activePlainPick = activePlainStep ? String(F.asksFor(doc.steps, activePlainStep).findLast(a => a.workflowPick)?.workflowPick || "").trim() : "";
        const activePlainDet = activePlain?.detail ? readDetail(activePlain.detail).front : null;
        const activePlainMarker = activePlainDet?.["workflow marker"] ? Workflows.markerOf(activePlainDet["workflow marker"]) : null;
        if (activePlain && !activePlainPick && !activePlainMarker && !activePlainDet?.["workflow checked"] && !activePlainDet?.["workflow pick"]) {
          workflowChoosing = { workId:activePlain.id, ...(!activePlain.agent ? { reader:"" } : {}) };
        } else if (canInferChoosing && !local.length && this.startsNow.has(lineKey) && status === "working" && lastAsk && !lastAsk.canvas && !lastAsk.workflowPick && !lastAsk.challenge && !stations.slice(lastAsk.index + 1).some(F.AGENT_LIKE)) {
          workflowChoosing = { workId:"", askId:lastAsk.id, ...(F.isAutopilotLine(doc.front) || lastAsk.autoPick || lastAsk.orchestrate ? { reader:"" } : {}) };
        } else if (latestMarker?.id === "none" && !latestWorkSt.canvas) {
          workflowNone = { workId:latestWorkSt.id, by:"agent", prevWorkflowId:"" };
        }
      }
    }
    const wfResultStation = wfRun && wfRun.state === "done" && !wfRun.superseded && wfRun.resultStepId
      ? stations.find(s => s.id === wfRun.resultStepId && !s.off && (s.detail || s.out))
      : null;
    const latestFinishedWork = [...stations].reverse().find(s => F.AGENT_LIKE(s) && !s.off && (s.detail || s.out));
    const wfOwnsWork = (r, workId) => Boolean(r && workId && (r.steps || []).some(st => st.workId === workId || st.attempts?.some(a => a.workId === workId)));
    const latestFinishedWf = latestFinishedWork && !wfResultStation
      ? wfAll.find(r => (r.state === "done" || r.historical) && wfOwnsWork(r, latestFinishedWork.id))
      : null;
    const settledEmptyWf = Boolean(
      (wfRun && (wfRun.state === "done" || wfRun.historical) && !wfRun.superseded && !(wfRun.resultSteps?.length) && (!latestFinishedWork || wfOwnsWork(wfRun, latestFinishedWork.id)))
      || (latestFinishedWf && !(latestFinishedWf.resultSteps?.length))
    );
    const last = settledEmptyWf
      ? null
      : (wfResultStation
        || (latestFinishedWf?.resultStepId ? stations.find(s => s.id === latestFinishedWf.resultStepId && !s.off && (s.detail || s.out)) : null)
        || latestFinishedWork);
    const stationResultText = st => (st?.detail ? readDetail(st.detail).result.text || st.out : st?.out || "");
    const operationalResultText = stationResultText(last);
    const activeWf = wfResultStation ? wfRun : (latestFinishedWf?.resultStepId ? latestFinishedWf : null);
    const mainWfStep = activeWf
      ? (activeWf.mainResultStepId
          ? { workId:activeWf.mainResultStepId }
          : WorkflowRun.mainResultStepOf(doc, activeWf))
      : null;
    const mainWfStation = mainWfStep?.workId
      ? stations.find(s => s.id === mainWfStep.workId && !s.off && (s.detail || s.out))
      : null;
    const resultText = settledEmptyWf
      ? ""
      : (mainWfStation ? (stationResultText(mainWfStation) || operationalResultText) : operationalResultText);
    const askingDoc = staleWaiting ? { ...doc, status, front:{ ...doc.front, why:"" } } : doc;
    const asking = this.askingOn(askingDoc, stations, waiting, operationalResultText, t.mtime, qsState.allQuestions);
    const waitingForReply = !staleWaiting && this.isWaitingForReply(doc, qsState.allQuestions) && this.replyExecution(project, slug, doc, local).canContinue;
    const waitReplyOwnerId = waitingForReply && asking?.kind !== "tool" && !qsState.allQuestions.some(q => !q.ticked)
      ? (stations.find(s => F.AGENT_LIKE(s) && !s.off && (s.state === "wait" || (doc.steps[s.index] && !doc.steps[s.index].done)))?.id
        || [...stations].reverse().find(s => F.AGENT_LIKE(s) && !s.off && !s.unsent)?.id
        || "")
      : "";
    for (const st of stations) {
      if (F.AGENT_LIKE(st)) st.waitingReply = st.id === waitReplyOwnerId;
    }
    // Read receipts concern words and outcomes, not a tool heartbeat or generated status banner.
    const details = stations.filter(s => s.detail).map(s => readDetail(s.detail));
    const content = F.splitFront(t.text).body.replace(/<!-- status: PenEcho keeps this current -->[\s\S]*?<!-- \/status -->/g, "").replace(/^(## \[[ xX]\] .+?) · (?:\d+ min|\d{4}-\d\d-\d\d[^\n]*)$/gm, "$1").trim();
    // Every file this line links to, its Works and its Canvases too, looked up by its link: the folder's list stops at its count, and
    // a line must still show its own files past it (PE-549). makeState adds the ones the list left out.
    const statOf = relative => {
      const listed = !strict ? fileMap?.get(relative) : null;
      if (listed && typeof listed.size === "number") return { path:relative, size:listed.size, mtime:listed.mtime };
      if (!strict) {
        const hit = this.store.statIfThere(project, relative, { trust:true });
        return hit ? { path:relative, size:hit.stat.size, mtime:hit.stat.mtimeMs } : null;
      }
      try { const stat = fs.statSync(this.store.resolve(project, relative)); return stat.isFile() ? { path:relative, size:stat.size, mtime:stat.mtimeMs } : null; } catch { return null; }
    };
    const artifacts = [...new Set([...stations.flatMap(s => s.files.map(f => f.path)), ...doc.pictures.filter(p => !outside(p.href)).map(p => resolve(p.href))])].sort().map(relative => {
      const hit = statOf(relative);
      return hit ? [relative, hit.mtime, hit.size] : [relative, null];
    });
    // An Orchestrator review is about a Work, not news on the Line: its node and its report are left out, so a review starting or ending
    // does not make a Line read at its Work unread again (PE-1494). A Line with no review keeps the version it always had.
    const reviewed = stations.some(s => s.kind === "orch-review");
    const versionOf = (body, texts) => F.hashText(JSON.stringify([body, status, effectiveWhy, texts, artifacts]));
    const revision = reviewed
      ? versionOf(content.replace(REVIEW_NODE, "").trim(), stations.filter(s => s.detail && s.kind !== "orch-review").map(s => readDetail(s.detail).result.text))
      : versionOf(content, details.map(d => d.result.text));
    const outputPaths = stations.flatMap(s => (s.outputs || []).filter(o => o && !o.code && o.kind !== "artifact" && o.kind !== "line" && o.path?.startsWith("files/")).map(o => o.path));
    const resultLinked = [];
    for (const s of stations) {
      if (!s.detail || resultLinked.length >= 64) continue;
      for (const link of readDetail(s.detail).result?.links || []) {
        if (resultLinked.length >= 64) break;
        let href = String(link?.href || "").trim().replace(/^<|>$/g, "");
        if (!href || (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href))) continue;
        href = href.replace(/^file:\/\//i, "").split(/[?#]/)[0];
        try { href = decodeURI(href); } catch { /* Kept as written. */ }
        const abs = path.isAbsolute(href);
        let rel = abs ? (href.startsWith(project.docsPath + path.sep) ? path.relative(project.docsPath, href).split(path.sep).join("/") : "") : L.resolveFrom(s.detail, href);
        if (!abs) {
          const fromDocs = path.posix.normalize(href);
          if (/^files\//.test(fromDocs) && !/^files\//.test(rel)) rel = fromDocs;
        }
        if (rel && rel.startsWith("files/") && !rel.startsWith("files/_incoming/") && !rel.split("/").includes("..") && path.posix.extname(rel)) resultLinked.push(rel);
      }
    }
    const artifactPaths = new Set(artifacts.filter(a => a[1] !== null).map(a => a[0]));
    const extraLinked = [...new Set([...stations.map(s => s.detail), ...doc.steps.flatMap(s => (s.canvas?.path ? [s.canvas.path, pictureOf(s.canvas.path)] : [])), ...drawn.flatMap(d => [d.path, d.source]), ...outputPaths, ...resultLinked].filter(rel => rel && !artifactPaths.has(rel)))];
    const linked = [...artifacts.filter(a => a[1] !== null).map(([relative, mtime, size]) => ({ path:relative, size, mtime })),
      ...extraLinked.map(statOf).filter(Boolean)];
    const key = this.key(project, slug), previous = this.updates[key];
    // Older imports may lack a created field. Keep the first observed date for undated records across edits.
    const recordedAt = labelTime(doc.front.created);
    const createdAt = recordedAt || previous?.addedAt || stations.map(s => labelTime(s.when) || s.startedAt).find(Boolean) || previous?.updatedAt || t.mtime;
    if (previous?.revision !== revision || (!recordedAt && !previous?.addedAt)) {
      // A Line with a review read before reviews were left out was read at the version that counted them: that one still reads it,
      // until the Line next changes. Worked out only when the version moves, so once a Line.
      const was = previous?.revision === revision ? previous.readAlso || ""
        : reviewed && previous?.revision && !previous.readAlso && versionOf(content, details.map(d => d.result.text)) === previous.revision ? previous.revision : "";
      this.updates[key] = { revision, ...(!recordedAt && { addedAt:createdAt }), ...(was ? { readAlso:was } : {}), updatedAt:was && previous.updatedAt ? previous.updatedAt : Math.max(t.mtime, ...details.map(d => d.mtime), ...artifacts.map(a => a[1] || 0)) };
      if (batch) batch.updates = true;
      else writeAtomic(this.updatesFile, JSON.stringify(this.updates));
    }
    // A new task is compared with the conversation its agent would otherwise have resumed: that agent's latest measured Work here.
    // A finished Work with no saved usage is read back from the run log, in the background.
    // The same pass collects what each agent's conversation has read, so a fresh start is not credited for re-reading it.
    const lastBy = new Map(), readBy = new Map(), rawTokens = new Map(stations.map(s => [s.id, s.tokens]));
    for (const s of stations) {
      if (preview || !s.tokenEvidencePath) continue;
      // A review is no Work's conversation: it is not compared, is not compared with, and has no run log to read back.
      if (s.kind === "orch-review") { if (s.tokens) s.tokens = Tokens.forPage(s.tokens); continue; }
      if (!s.tokens) { if (s.state === "done" && s.detail) this.queueTokenBackfill(project, slug, s.id); continue; }
      if (s.state === "done" && (!s.tokens.readsKnown || (s.tokens.inputTokens != null && !s.tokens.requests))) this.queueTokenBackfill(project, slug, s.id);
      // Keyed by the agent the usage reports, which is the one that ran, even when the step names another.
      const role = who => `${who}:${s.kind === "review" ? "review" : "work"}`, mine = role(s.tokens.startup?.first?.agent || s.agent);
      const prior = readBy.has(mine) ? { keys:readBy.get(mine) } : null;
      const targetId = doc.steps[s.index]?.replaces || s.continuedFromWork || s.tokens.continuedFromWork;
      const target = rawTokens.get(targetId), targetLast = target?.lastRequest;
      if (targetId && s.tokens.taskMode === "new") {
        const conversation = [...rawTokens.values()].filter(row => row && (row === target || (targetLast?.sessionId && row.lastRequest?.agent === targetLast.agent && row.lastRequest.sessionId === targetLast.sessionId && row.lastRequest.at <= targetLast.at)));
        const keys = target && conversation.every(row => row.readsKnown) ? new Set(conversation.flatMap(row => [...Tokens.readKeysOf(row)])) : null;
        s.tokens = Tokens.withBaseline(s.tokens, targetLast, { keys }, true);
      } else s.tokens = Tokens.withBaseline(s.tokens, lastBy.get(mine), prior);
      if (s.tokens.lastRequest) {
        const by = role(s.tokens.lastRequest.agent || s.agent), keys = Tokens.readKeysOf(s.tokens);
        // A fresh start begins a new conversation; any other Work adds to the one it continued. Unknown reads make the whole conversation unknown.
        readBy.set(by, s.tokens.taskMode === "new" ? keys : keys && readBy.get(by) !== null ? new Set([...(readBy.get(by) || []), ...keys]) : null);
        // A Work read back from the run log has only its start time on each request; its end is when its conversation was last used.
        const last = s.tokens.lastRequest, ended = s.tokens.backfilled && s.endedAt > (last.at || 0) ? s.endedAt : 0;
        lastBy.set(by, ended ? { ...last, at:ended } : last);
      }
      // A fresh start pays at its first request and earns it back over the rest of the Work, so part-way its cost reads far too
      // high (several times resuming after one request). A Work still going is compared when it ends (PE-974).
      if ((s.state === "active" || s.state === "wait") && s.tokens.startup?.status === "compared") {
        const { cost, taskEstimate, ...startup } = s.tokens.startup;
        s.tokens = { ...s.tokens, startup:{ ...startup, status:"running", reason:"Compared with resuming when this Work ends" } };
      }
      // Its reads were recorded before PenEcho found all the files a command reads: they are read from the run log once more.
      else if (s.state === "done" && s.tokens.startup?.status === "compared" && s.tokens.readsKnown && s.tokens.readsVersion !== Tokens.READS_VERSION) this.queueTokenBackfill(project, slug);
      s.tokens = Tokens.forPage(s.tokens);
    }
    // The time of the line's last note, Ask, Work start or Work end (H1). A Work running now counts from its start.
    const lastActivityAt = Math.max(0, ...stations.map(s => (s.kind === "merge" || s.kind === "deliver" ? 0 : s.kind === "orch-review" ? (Date.parse(s.when) || 0) : F.AGENT_LIKE(s) ? Math.max(s.startedAt || 0, s.endedAt || 0) : labelTime(s.when))), run?.started || 0) || labelTime(doc.front.created) || t.mtime;
    const ownHasMarkdownQs = Boolean(own && qsState.byStep.get(own.stepId)?.some(q => !q.ticked));
    const ownCanSteerHeld = !ownHasMarkdownQs || heldMode(own).mode === "continue";
    const ownEligibleForSteer = Boolean(own && !own.stopping && !live && ownCanSteerHeld && local.every(r => r === own && !this.hasPendingPrompt(r)) && doc.steps.some(s => s.id === own.stepId && !s.done && !doc.steps.slice(s.index + 1).some(F.isSentAsk)));
    const runSteers = Boolean(ownEligibleForSteer && own.steer && !own.inputClosed);
    const runSteerMode = runSteers ? "live" : (ownEligibleForSteer && !own.steer && !own.inputClosed && !own.turnOver && this.canInterruptResume(own) ? "interrupt-resume" : "none");
    const runAsking = Boolean((this.hasBlockingAsking(own) || local.some(r => this.hasBlockingAsking(r))) || (status === "waiting" && qsState.allQuestions.some(q => !q.ticked)));
    const isOrch = /^(?:yes|true)$/i.test(doc.front.orchestrator);
    const orchRoute = isOrch && (doc.front.route === "self" || doc.front.route === "delegate" || doc.front.route === "split")
      ? {
          route:doc.front.route,
          ...(doc.front["route why"] ? { routeWhy:doc.front["route why"] } : {}),
          ...(doc.front["route parts"] ? { routeParts:doc.front["route parts"] } : {}),
        }
      : {};
    // A regular Line with Works sent to the Orchestrator has sub-lines as an Orchestrator Line has (orchWorks), and stays a regular Line.
    const frontOfStation = w => {
      const rel = stations[w.index]?.detail;
      return rel ? readDetail(rel).front : null;
    };
    const latest = stations.findLast(s => F.AGENT_LIKE(s) && s.state !== "todo" && !isChallengerWork(doc, s));
    const starter = draftStarter(doc, latest && doc.steps[latest.index], frontOfStation);
    const draftChoice = draftChoiceOf(doc, frontOfStation);
    const orchWorks = !isOrch && F.orchestratorHost(doc.front);
    const line = {
      // An Orchestrator Line itself (M15 stratum context "o"); orchWorks Lines stay regular Lines.
      ...(isOrch ? { orchestrator:true } : {}),
      ...((isOrch || orchWorks) && doc.front.id ? { orchestratorRef:doc.front.id } : {}),
      ...(doc.front["orchestrator request"] ? { orchestratorRequest:doc.front["orchestrator request"] } : {}),
      ...(orchWorks ? { orchWorks:true } : {}),
      ...orchRoute,
      ...(doc.front["orchestrated by"] ? { orchestratedBy:doc.front["orchestrated by"] } : {}),
      ...(doc.front["orchestrated by slug"] ? { orchestratedBySlug:doc.front["orchestrated by slug"] } : {}),
      ...(subLine ? { orchestratorWork:doc.front["orchestrator work"] || "", orchestratedCreatedAt:recordedAt } : {}),
      // A sub-Line the Orchestrator runs (line-status.js orchOwned): its questions are always handled via its parent (PE-1779, PE-1829).
      ...(orchOwned ? { orchOwned:true } : {}),
      workflows:doc.front.workflows === "off" ? false : doc.front.workflows === "on" ? true : null,
      ...((WorkflowTalk.isTalk(doc.front) || WorkflowTalk.talkOf(doc.front)) ? { workflowTalk:this.workflowTalkOf(doc) } : {}),
      ...(starter ? { draftStarterId:starter.id } : {}),
      ...(draftChoice ? { draftChoice } : {}),
      ...(wfPayload ? { workflow:wfPayload } : {}),
      ...(wfRunsPayload ? { workflowRuns:wfRunsPayload } : {}),
      ...(workflowChoosing ? { workflowChoosing } : {}),
      ...(workflowNone ? { workflowNone } : {}),
      ...(ARCHIVED.has(status) && doc.front["archive operation"] ? { archiveOperation:doc.front["archive operation"], ...(doc.front["archived with"] ? { archivedWith:doc.front["archived with"] } : {}) } : {}),
      ...(ARCHIVED.has(status) ? { archivedAt:F.archiveTime(doc.front, t.mtime) } : {}),
      readRevision:revision, ...(this.updates[key].readAlso ? { readAlso:this.updates[key].readAlso } : {}), createdAt, updatedAt:this.updates[key].updatedAt, lastActivityAt, pinned:/^(?:yes|true)$/i.test(String(doc.front.pinned || "")),
      ...CodeMapImpact.lineFields(project, doc.front, batch?.mapVersion),
      pageType:String(doc.front.page || "").trim().toLowerCase() === "study" ? "study" : "", pageTypeBy:doc.front["page by"] || "", hints:/^first$/i.test(String(doc.front.hints || "").trim()),
      ...this.scheduleOf(project, slug, doc, { full:true }),
      id:slug, slug, code:doc.front.id || slug, title:F.shownTitle(doc) || t.title, parent:doc.parent || "", parts:doc.parts.map(p => p.slug).filter(Boolean), partList:doc.parts, mergedInto:doc.front["merged into"] || "", mergedFrom:String(doc.front["merged from"] || "").split(",").map(x => x.trim()).filter(Boolean), titleBy:doc.front["title by"] || "", topicHash:F.hashText(t.text), topicAbsolutePath:this.store.full(project, t.path, { trust:!strict }), job:doc.front.job || "", area:doc.front.area || "General", priority:Number(doc.front.priority) || 1,
      labels:String(doc.front.labels || "").split(",").map(x => x.trim()).filter(Boolean), agent:run?.autopilotChoosing ? (run.agent || "") : (run?.autopilotPicked && run.agent ? run.agent : ((doc.front.who || "").replace(/^@/, "") || run?.agent || "")), branch:this.lineBranch(project, doc), ...((project.codePaths || []).length > 1 ? { codeFolder:this.folderOfDoc(project, doc), ...this.touchedFolders(project, doc, qsState.detailByStep) } : {}), noBranch:!doc.front.branch, offMain:Boolean(this.codePath(project)) && offMainDoc(doc), base:doc.front.branch ? doc.front.base || "" : "", newBranchFrom:doc.front["new branch from"] || "",
      commit:doc.front.commit || "", combined:doc.front["combined into"] || "", mergeInto:doc.front["merge into"] || "", mergeOf:doc.front["merge of"] || "", landed:finished, closed:status === "closed", archived:ARCHIVED.has(status), outdated:F.isOutdated(doc), todo:/^(?:yes|true)$/i.test(String(doc.front.todo || "")), queued:status === "not-started", status:asking?.kind === "tool" && asking.isBlocking !== false && status === "working" ? "waiting" : status, why:effectiveWhy, waitingForReply, statusAt:t.mtime, asking,
      diff:gitState?.diff || null, running:Boolean(run), ...(this.startsNow.has(key) ? { starting:true } : {}), runAgent:run?.agent || "", runSetup:run?.setup || "", runStep:own?.stepId || "", runLaunch:own?.launchId || "", runHasQuestions:ownHasMarkdownQs, runSteers, runSteerMode, runAsking, runStarted:run?.started || 0, workdir:this.workdirOf(project, slug, doc, run), folder:this.workdirOf(project, slug, doc, run) || this.codePath(this.lineGit(project, doc)) || project.docsPath, activitySeq:this.activity.seqOf(project, slug),
      started:[...stations.map(s => s.when), doc.front.created].find(when => /^\d{4}-\d\d-\d\d/.test(when || "")) || new Date(t.mtime).toISOString().slice(0, 16).replace("T", " "),
      source:doc.front.source || "", elsewhere:Boolean(live), conversation:this.conversationOf(project, slug, doc), conversations:Object.fromEntries(Object.keys(this.sessions[this.key(project, slug)] || {}).filter(k => !k.includes(":")).map(k => [k, this.conversationOf(project, slug, doc, k)])),
      ask:{ ...askOf(asks[0]), later:asks.slice(1).map(askOf) },
      stations, tokens:Tokens.aggregate(stations.map(s=>s.tokens)), size:conversationSize(stations), ...lineCostOf(this, project, slug, stations), questionRev:qsState.combinedRev, questions:qsState.allQuestions.map(q => ({ id:q.id, ...(q.workId ? { workId:q.workId } : {}), ...(q.source ? { source:q.source } : {}), from:q.from, text:q.text, options:q.options, optionLines:q.optionLines })), decided:doc.decided, handoffs:doc.handoffs,
      ...(stations[defaultContinue?.index]?.canContinue ? { canContinue:true, continueStep:defaultContinue.id } : {}),
      result:{ text:resultText, files:[] },
      pictures:[...doc.pictures.filter(pic => !outside(pic.href)).map(pic => ({ title:pic.name, path:resolve(pic.href) })), ...drawn], topicPath:t.path, landedAt:doc.front.landed || doc.front.finished || "", arrow:doc.front.arrow || "",
    };
    LINKED.set(line, linked);
    if (lineDeps.size) LINE_DEPS.set(line, lineDeps);
    if (Number.isFinite(reviewDeadline)) REVIEW_DEADLINE.set(line, reviewDeadline);
    return line;
  }
  // Where a Work's detail file is: beside its line, or, for a Work merged in from another line (P4), where its own link says.
  stepDetail(project, slug, step, options) { return this.store.stepDetail(project, slug, step, options); }
  // A step's whole Work result, read through the bounded TextCache rather than kept with its Line. The file list takes shelfResult.
  stationResult(project, s) {
    if (!s?.detail) return null;
    try { return this.detailOf(project, s.detail, { trust:true }).result; } catch { return null; }
  }
  // The same result as the file list reads it, kept with its step (a Line whose Work file changed is made again, with new steps).
  // The cache holds 400 Works: a list that asked it for each of 5,600 read nearly all of them from the disk again, every time.
  shelfResult(project, s) {
    if (!s?.detail) return null;
    let kept = SHELF_RESULT.get(s);
    if (!kept) {
      const result = this.stationResult(project, s);
      if (!result) return null; // Not there now: looked for again next time.
      SHELF_RESULT.set(s, kept = shelfResultOf(result));
    }
    return kept;
  }
  // A Work's detail file, read and taken apart once for each time it changes.
  // `entry`: the file's entry when the caller has just read it.
  // The other code folders a line's Works wrote in, as each Work's "How it was done" says (Edited, Wrote): the line shows in those folders' trees too.
  // A Work's file is read for it once for each version, so nothing is worked out again until a Work adds to it. A step that failed wrote nothing.
  touchedFolders(project, doc, details) {
    const home = Boolean(this.codePath(project)) && offMainDoc(doc) ? "" : this.folderOfDoc(project, doc), found = new Set();
    for (const { entry } of details?.values() || []) {
      if (!entry) continue;
      entry.wrote ||= [...new Set([...(F.sectionText(entry.text, "How it was done") || "").matchAll(/^- (?:Edited|Wrote) `([^`\n]+)`(?! \(failed\))/gm)].map(m => m[1]).filter(file => path.isAbsolute(file)))];
      for (const file of entry.wrote) { const folder = this.folderMatch(project, file); if (folder && folder !== home) found.add(folder); }
    }
    return found.size ? { touched:project.codePaths.filter(folder => found.has(folder)) } : {};
  }
  detailOf(project, detail, { trust = false, entry = null } = {}) {
    entry ||= this.store.readText(project, detail, { trust });
    if (!entry.detail) {
      const { front } = F.splitFront(entry.text);
      const workMatch = /\/([a-z0-9-]+)\.md$/i.exec(detail);
      const orchReview = front.kind === "orch-review" ? F.parseOrchReviewDetail(entry.text) : null;
      const result = F.resultOf(F.sectionText(entry.text, "Result"));
      const how = F.sectionText(entry.text, "How it was done");
      entry.detail = { front, result, how, tasks:F.parseTasks(result.text), questions:entry.text.includes("## " + F.QUESTIONS) ? F.parseDetailQuestions(entry.text, { workId:workMatch?.[1] || "", fallbackFrom:front.who }) : [], orchReview, mtime:entry.mtime };
    }
    return entry.detail;
  }
  // Older Claude runs could save only the last background reply. Recover the answer
  // when the person opens that Work, using the recorded launch as proof. No file is changed.
  async recoveredWorkResult(project, detail, entry = null) {
    const work = /^works\/([^/]+)\/([a-z][a-z0-9-]+)\.md$/.exec(detail || "");
    if (!work) return null;
    try {
      entry ||= this.store.readText(project, detail);
      const { front, result } = this.detailOf(project, detail, { entry });
      if (front.who !== "@claude" || !front.ended || !front["launch id"] || !result.text) return null;
      const [, slug, id] = work, evidence = this.tokenRecord(project, detail)?.evidence;
      const attempt = evidence?.attempts?.at(-1);
      if (evidence?.workId !== `${project.id}/${slug}/${id}` || attempt?.id !== front["launch id"] || attempt.agent !== "claude" || attempt.workResultSelected
          || !attempt.endedAt || !attempt.sessionId || !Array.isArray(attempt.results) || attempt.results.length < 2
          || new Set(attempt.results).size !== attempt.results.length) return null;
      const line = this.store.parsed(project, L.linePath(slug)), step = line.steps.find(step => step.id === id);
      if (!step?.done || step.off || !AGENT_STEPS.has(step.kind) || step.who !== "claude" || this.stepDetail(project, slug, step) !== detail
          || F.asksFor(line.steps, step).length !== 1) return null;
      const file = this.runLogOf(project, slug), stat = await fs.promises.stat(file);
      if (!stat.isFile() || !stat.size || stat.size > BACKFILL_MAX_BYTES) return null;
      const version = fileVersion(stat), key = this.key(project, slug) + "/" + id;
      const cache = this.recoveredResults ||= new Map();
      let cached = cache.get(key);
      if (cached?.entry !== entry || cached.evidence !== evidence || cached.version !== version) {
        const pending = ClaudeResults.recover(file, stat.size, { ...attempt, label:step.label }, F.takeMeta(result.text).text.trim())
          .catch(() => null);
        cached = { entry, evidence, version, pending };
      }
      cache.delete(key); cache.set(key, cached);
      if (cache.size > 32) cache.delete(cache.keys().next().value);
      const text = await cached.pending;
      if (!text || this.store.readText(project, detail) !== entry || this.tokenRecord(project, detail)?.evidence !== evidence
          || this.store.parsed(project, L.linePath(slug)) !== line || fileVersion(await fs.promises.stat(file)) !== version
          || this.activity.load(project, slug, { keepRunning:true }).rows.some(row => row.step === id && row.kind === "note" && /^You steered:/.test(row.text))) return null;
      return { text, recovered:true };
    } catch { return null; /* Missing or ambiguous records leave the saved result in place. */ }
  }
  // What you are being asked on this line, if anything. Only when it is really waiting for you: a reply that merely ends in "Want me to…?" has stopped nothing.
  // A sub-Line's question that stays the person's when the Orchestrator runs the Line: publishing, money, sign-ins, deleting, access,
  // or one on their Always yours list (personal.js isYours). Any other the Orchestrator answers (PE-1779).
  subLineAsksYou(doc, asking) {
    if (ARCHIVED.has(doc.status)) return false;
    const asked = [...(asking?.questions || []), ...(doc.status === "waiting" && doc.front.why ? [{ text:String(doc.front.why) }] : [])].filter(q => q?.text);
    return asked.some(q => (this.personal ? this.personal.isYours(q) : AlwaysYours.isYours(q)));
  }
  askingOn(doc, stations, waiting, resultText, at, openQuestionsList = doc.questions) {
    if (ARCHIVED.has(doc.status)) return null;
    if (waiting) return this.formatToolAsking(waiting, stations.find(s => s.asked)?.id || waiting.stepId || "");
    const open = (openQuestionsList || []).filter(q => !q.ticked);
    if (open.length) return { kind:"topic", agent:open[0].from, since:at, step:open[0].workId || stations.find(s => s.state === "active" || s.state === "wait")?.id || "", answerable:true, questions:open.map(q => ({ text:q.text, options:q.options })) };
    const cur = stations.find(s => s.state === "wait"), words = F.questionIn(resultText);
    if (doc.status === "waiting" && cur?.kind === "grill") return { kind:"grill", agent:cur.agent, since:at, step:cur.id, questions:[{ text:words || cur.why || cur.out || "", options:[] }] };
    const tail = [...stations].reverse().find(s => s.kind !== "merge" && s.kind !== "deliver" && s.kind !== "note" && s.kind !== "canvas" && s.kind !== "orch-review"), lastAsk = [...stations].reverse().find(s => s.kind === "ask");
    const askText = lastAsk?.text || "", asksGrill = /\bgrill(?:[\s-]*me)?\b|\bask\s+(?:me\s+)?questions?\b|反问|先问我|提问/i.test(askText);
    // A real choice: the verb takes the prototype itself ("pick a prototype", "choose between the prototypes"), or the person keeps the pick for themselves
    // ("make two prototypes. Let me choose one"). A UI list ("model select … an unobtrusive prototype", "a prototype and select a model") is no choice.
    const asksChoice = /\b(?:choose|pick|select|prefer|decide(?:\s+on)?)\s+(?:(?:between|from|among|one\s+of|which)\s+)?(?:(?:the|a|an|my|your|these|those|each|all|one|which)\s+)?(?:\w+\s+)?prototypes?\b|\bprototypes?\b[\s\S]{0,120}?\b(?:let\s+me|so\s+(?:that\s+)?(?:i|we)\s+can|for\s+me\s+to|i(?:'ll|\s+will|\s+can|\s+want\s+to|\s+get\s+to)|you\s+can\s+let\s+me)\s+(?:then\s+)?(?:choose|pick|select|decide|prefer|compare)\b|原型[\s\S]{0,60}(?:选|挑|决定)/i.test(askText);
    const isTodoFront = /^(?:yes|true)$/i.test(String(doc.front.todo || ""));
    if (F.FINISHED.has(doc.status) && !isTodoFront && tail && tail.kind !== "ask" && !tail.reviewed && !stations.some(s => s.unsent)) {
      if (words && (asksGrill || asksChoice)) return { kind:"reply", agent:tail.agent, since:at, step:tail.id, questions:[{ text:words, options:[] }] };
      if (asksChoice && (tail.outputs?.length || /\b(?:which|option|prototype)\b|选|哪个|方案/i.test(resultText))) {
        return { kind:"reply", agent:tail.agent, since:at, step:tail.id, questions:[{ text:words || "Choose which prototype or option to go with", options:[] }] };
      }
    }
    return null;
  }
  conversationOf(project, slug, doc, agent = "") {
    const entry = this.sessions[this.key(project, slug)] || {}, who = agent || (doc.front.who || "").replace(/^@/, ""), found = entry[who] ? who : Object.keys(entry).find(k => !k.includes(":"));
    if (agent && !entry[agent]?.id) return null;
    if (!found || !entry[found]?.id) return null;
    const id = entry[found].id, canOpen = Boolean(this.agents.desktop?.(found, id)), terminal = this.agents.terminal?.(found, id) || "", folder = entry[found].cwd;
    // An app that opens only itself, as dsh's and Kimi's do, is still where that conversation is, if that app holds it.
    const app = canOpen ? null : this.agents.appOnly?.(found, id);
    return { agent:found, canOpen, app:canOpen ? this.agents.nameOf?.(found) || found : "", ...(app ? { opensApp:app.app } : {}), terminal, ...(terminal ? { terminalFull:fromFolder(terminal, folder && fs.existsSync(folder) ? folder : "") } : {}) };
  }
};
