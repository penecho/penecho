"use strict";
// What penecho.ai shows of a project this computer syncs, built strictly from the active-tasks-v1 allowlist
// (sync-scope.js + task-sync-projection.js): only eligible Tasks and their allowed files, with no archived,
// finished, or deleted Tasks, no Run detail paths/logs/commands, no Docs/MEMORY/topics, no code-map metadata,
// no token evidence, no local Git/conversations/paths. Preserves required empty arrays and opaque takenSlugHashes.
const crypto = require("node:crypto");
const { stateSince } = require("../projects/state-delta.js");
const L = require("../projects/layout.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const { walkForCloud, snapshotVersionOf } = require("./sync-scope.js");
const {
  EMPTY_TOKENS,
  taskForSync,
  deletedIdsOf,
  isAllowedAssetPath,
  lineAssetGuardOf,
  isLineAssetAllowed,
  getScopeGuards,
  localRootsOf,
  scrubPaths,
  sanitizeInlineText,
  sanitizeStepBody,
} = require("../projects/task-sync-projection.js");

const SHARED_FILES = new Set(["canvases", "_incoming", "drawings"]);
const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{6,80}/;
const slugHash = slug => crypto.createHash("sha256").update(String(slug)).digest("hex").slice(0, 12);
function takenSlugHashesOf(state) {
  const taken = new Set();
  for (const list of [state?.lines, state?.landed, state?.backlog]) {
    for (const l of list || []) if (l?.slug) taken.add(l.slug);
  }
  for (const d of state?.deleted?.lines || []) if (d?.slug) taken.add(d.slug);
  for (const f of state?.files || []) {
    const m = /^(?:works|files)\/([^/]+)\//.exec(String(f?.path || ""));
    if (m && !SHARED_FILES.has(m[1])) taken.add(m[1]);
  }
  return [...taken].map(slugHash).sort();
}

const EMPTY_DELETED = Object.freeze({ lines:[], nodes:[], canvases:[], files:[], days:7 });
const WORDS = new Set(["text", "out", "words", "title", "summary", "excerpt", "md", "note", "why", "label", "result"]);
const HELD_REASONS = new Set(["computer", "credits", "busy"]);

// Exported helper kept for callers expecting path scrubbing on generic objects.
function scrub(value, roots, key = "") {
  const list = Array.isArray(roots) ? roots : [];
  if (typeof value === "string") return !WORDS.has(key) && list.some(root => value === root || value.startsWith(`${root}/`)) ? "" : value;
  if (Array.isArray(value)) return value.map(item => scrub(item, list, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = WORDS.has(k) ? v : scrub(v, list, k);
    return out;
  }
  return value;
}

function cleanHeld(held, roots) {
  if (!held || typeof held !== "object" || !HELD_REASONS.has(held.reason)) return null;
  const out = { reason:held.reason };
  for (const key of ["agent", "computer", "preset", "reply", "where", "since"]) {
    if (typeof held[key] === "string" && held[key]) out[key] = scrubPaths(held[key], roots);
  }
  for (const key of ["balance", "required"]) {
    if (Number.isFinite(Number(held[key]))) out[key] = Number(held[key]);
  }
  return out;
}

function cleanMake(make, roots) {
  if (!make || typeof make !== "object" || !make.kind) return null;
  return {
    kind:String(make.kind),
    sub:String(make.sub || ""),
    label:scrubPaths(String(make.label || ""), roots),
    subLabel:scrubPaths(String(make.subLabel || ""), roots),
    ...(make.pinnedId ? { pinnedId:true } : {}),
    ...(make.color ? { color:String(make.color) } : {}),
    ...(make.colorLabel ? { colorLabel:scrubPaths(String(make.colorLabel), roots) } : {}),
  };
}

function cleanQuestions(list, ctx) {
  if (!Array.isArray(list)) return [];
  return list.filter(Boolean).map(q => ({
    id:String(q.id || ""),
    ...(q.workId ? { workId:String(q.workId) } : {}),
    ...(q.source ? { source:String(q.source) } : {}),
    from:scrubPaths(String(q.from || ""), ctx.roots),
    text:sanitizeInlineText(q.text || "", ctx),
    options:Array.isArray(q.options) ? q.options.map(o => sanitizeInlineText(o, ctx)) : [],
    ...(Array.isArray(q.optionLines) ? { optionLines:q.optionLines.filter(Number.isInteger) } : {}),
  }));
}

function cleanAsking(asking, ctx) {
  if (!asking || typeof asking !== "object") return null;
  return {
    ...(asking.kind ? { kind:String(asking.kind) } : {}),
    ...(asking.stepId ? { stepId:String(asking.stepId) } : {}),
    ...(typeof asking.isBlocking === "boolean" ? { isBlocking:asking.isBlocking } : {}),
    ...(asking.text ? { text:sanitizeInlineText(asking.text, ctx) } : {}),
    ...(Array.isArray(asking.questions) ? {
      questions:asking.questions.filter(Boolean).map(q => ({
        text:sanitizeInlineText(q.text || q.question || "", ctx),
        ...(q.header ? { header:sanitizeInlineText(q.header, ctx) } : {}),
        ...(Array.isArray(q.options) ? {
          options:q.options.map(o => (typeof o === "string"
            ? sanitizeInlineText(o, ctx)
            : {
                label:sanitizeInlineText(o?.label || "", ctx),
                ...(o?.description ? { description:sanitizeInlineText(o.description, ctx) } : {}),
              })),
        } : {}),
        ...(typeof q.multiSelect === "boolean" ? { multiSelect:q.multiSelect } : {}),
      })),
    } : {}),
  };
}

function cleanTasks(list, ctx) {
  if (!Array.isArray(list) || !list.length) return null;
  return list.filter(Boolean).map((t, i) => {
    const rawLink = String(t.link || "").trim();
    const link = /^https?:\/\//i.test(rawLink) ? rawLink : "";
    return {
      index:Number.isInteger(t.index) ? t.index : i,
      text:sanitizeInlineText(t.text || "", ctx),
      copy:typeof t.copy === "string" ? scrubPaths(t.copy, ctx.roots) : "",
      state:t.state === "done" || t.state === "skipped" ? t.state : "open",
      link,
    };
  });
}

function cleanFileRefs(list, hasAsset, roots) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list) {
    if (!f || !hasAsset(f.path)) continue;
    out.push({
      name:scrubPaths(String(f.name || ""), roots),
      path:f.path,
      image:Boolean(f.image),
    });
  }
  return out;
}

function cleanPicRefs(list, hasAsset, roots) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const p of list) {
    if (!p) continue;
    const pOk = Boolean(p.path && hasAsset(p.path));
    const sOk = Boolean(p.source && hasAsset(p.source));
    if (!pOk && !sOk) continue;
    out.push({
      title:scrubPaths(String(p.title || ""), roots),
      path:pOk ? p.path : "",
      ...(sOk ? { source:p.source } : {}),
    });
  }
  return out;
}

function cleanStation(s, idx, { hasAsset, allowed, roots, fromRel, workBase }) {
  const isYours = LINE_STATUS.isYours(s);
  const textCtx = { fromRel, altFromRel:isYours ? "" : workBase, allowDocsRoot:!isYours, allowed, roots, isYours };
  const files = cleanFileRefs(s.files, hasAsset, roots);
  const pictures = cleanPicRefs(s.pictures, hasAsset, roots);
  const canvas = s.canvas?.path && hasAsset(s.canvas.path)
    ? { title:scrubPaths(String(s.canvas.title || ""), roots), href:`../${s.canvas.path}`, path:s.canvas.path }
    : null;
  const make = cleanMake(s.make, roots);
  const held = cleanHeld(s.held, roots);
  const asking = cleanAsking(s.asking, textCtx);
  const tasks = cleanTasks(s.tasks, textCtx);
  const outputs = Array.isArray(s.outputs)
    ? s.outputs.filter(o => o && !o.code && o.kind !== "line" && ((o.kind === "artifact" && ARTIFACT_URL.test(String(o.path || ""))) || hasAsset(o.path)))
        .map(o => ({ kind:String(o.kind || "file"), path:o.path, title:scrubPaths(String(o.title || ""), roots) }))
    : [];
  const refers = Array.isArray(s.refers)
    ? s.refers.filter(r => r && r.step).map(r => ({
        label:sanitizeInlineText(r.label || "", textCtx),
        words:sanitizeInlineText(r.words || "", textCtx),
        step:String(r.step),
      }))
    : [];
  const next = Array.isArray(s.next) && s.next.length
    ? s.next.filter(x => x?.label && x?.ask).slice(0, 3).map(x => ({
        label:sanitizeInlineText(x.label, textCtx),
        ask:sanitizeInlineText(x.ask, textCtx),
      }))
    : null;
  const unsent = Boolean(s.unsent);
  const hasRefs = Boolean(unsent && (files.length || pictures.length || refers.length || canvas || make));
  return {
    id:String(s.id || ""),
    index:Number.isInteger(s.index) ? s.index : idx,
    kind:String(s.kind || "work"),
    label:scrubPaths(String(s.label || ""), roots),
    canvas,
    held,
    make,
    ...(s.orchestrate ? { orchestrate:true } : {}),
    ...(s.orchestrated ? { orchestrated:true } : {}),
    state:String(s.state || ""),
    ...(Number.isFinite(Number(s.startedAt)) ? { startedAt:Number(s.startedAt) } : {}),
    ...(Number.isFinite(Number(s.endedAt)) ? { endedAt:Number(s.endedAt) } : {}),
    off:String(s.off || ""),
    asked:Boolean(s.asked),
    ...(asking ? { asking } : {}),
    ...(Array.isArray(s.questions) ? { questions:cleanQuestions(s.questions, textCtx), questionRev:String(s.questionRev || "") } : {}),
    ...(tasks ? { tasks } : {}),
    unsent,
    ...(hasRefs ? { hasRefs:true } : {}),
    canFinishUnsent:Boolean(s.canFinishUnsent),
    finishedAsk:Boolean(s.finishedAsk),
    ...(s.answered ? { answered:true } : {}),
    ...(typeof s.reviewed === "boolean" ? { reviewed:s.reviewed } : {}),
    ...(s.passed ? { passed:true } : {}),
    ...(s.byOrch ? { byOrch:true } : {}),
    agent:scrubPaths(String(s.agent || ""), roots),
    took:scrubPaths(String(s.took || ""), roots),
    when:scrubPaths(String(s.when || ""), roots),
    via:scrubPaths(String(s.via || ""), roots),
    text:typeof s.text === "string" ? sanitizeStepBody(s.text, textCtx) : "",
    out:typeof s.out === "string" ? sanitizeStepBody(s.out, { ...textCtx, isYours:false }) : "",
    wait:Boolean(s.wait),
    ...(typeof s.waitingReply === "boolean" ? { waitingReply:s.waitingReply } : {}),
    taskMode:s.taskMode === "new" || s.taskMode === "continue" ? s.taskMode : "",
    tokens:null,
    tokenEvidencePath:null,
    refers,
    files,
    pictures,
    ...(outputs.length ? { outputs } : {}),
    detail:"",
    diff:null,
    now:s.state === "active" ? "Working" : "",
    why:typeof s.why === "string" ? sanitizeInlineText(s.why, textCtx) : "",
    ...(s.isReview ? { isReview:true } : {}),
    ...(s.stopWhy ? { stopWhy:scrubPaths(String(s.stopWhy), roots) } : {}),
    ...(s.resetsAt ? { resetsAt:String(s.resetsAt) } : {}),
    ...(s.hints ? { hints:true } : {}),
    ...(s.kind === "meeting" && s.meetingId ? { meetingId:String(s.meetingId) } : {}),
    ...(s.autoPick && !unsent ? { autoPick:true } : {}),
    ...(next?.length ? { next } : {}),
  };
}

function cleanLine(l, { hasAsset, allowed, roots, parentOk }) {
  const fromRel = L.isLinePath(l.topicPath) ? l.topicPath : (l.slug ? L.linePath(l.slug) : "lines/x.md");
  const workBase = l.slug ? `works/${l.slug}/work-1.md` : "works/x/work-1.md";
  const inlineCtx = { fromRel, altFromRel:workBase, allowDocsRoot:true, allowed, roots };
  const cleanAskItem = a => ({
    text:typeof a?.text === "string" ? sanitizeStepBody(a.text, { fromRel, allowed, roots, isYours:true }) : "",
    when:scrubPaths(String(a?.when || ""), roots),
    who:scrubPaths(String(a?.who || "you"), roots),
    via:scrubPaths(String(a?.via || ""), roots),
    files:cleanFileRefs(a?.files, hasAsset, roots),
  });
  const stations = (l.stations || [])
    .filter(s => s && s.kind !== "orch-review")
    .map((s, idx) => cleanStation(s, idx, { hasAsset, allowed, roots, fromRel, workBase }));
  const asking = cleanAsking(l.asking, inlineCtx);
  const resultText = typeof l.result?.text === "string"
    ? sanitizeStepBody(l.result.text, { fromRel, altFromRel:workBase, allowDocsRoot:true, allowed, roots, isYours:false })
    : "";
  return {
    ...(l.orchestrator ? { orchestrator:true } : {}),
    ...(l.orchestratorRef ? { orchestratorRef:String(l.orchestratorRef) } : {}),
    ...(l.orchWorks ? { orchWorks:true } : {}),
    ...(l.orchOwned ? { orchOwned:true } : {}),
    ...(parentOk.by && l.orchestratedBy ? { orchestratedBy:String(l.orchestratedBy) } : {}),
    ...(parentOk.bySlug && l.orchestratedBySlug ? { orchestratedBySlug:String(l.orchestratedBySlug) } : {}),
    parent:parentOk.parent && l.parent ? String(l.parent) : "",
    id:String(l.id || l.slug || ""),
    slug:String(l.slug || l.id || ""),
    code:scrubPaths(String(l.code || ""), roots),
    title:sanitizeInlineText(l.title || "", inlineCtx),
    titleBy:scrubPaths(String(l.titleBy || ""), roots),
    topicPath:fromRel,
    topicAbsolutePath:"",
    ...(l.topicHash ? { topicHash:String(l.topicHash) } : {}),
    ...(l.readRevision ? { readRevision:String(l.readRevision) } : {}),
    ...(l.readAlso ? { readAlso:String(l.readAlso) } : {}),
    createdAt:Number(l.createdAt) || 0,
    updatedAt:Number(l.updatedAt) || 0,
    lastActivityAt:Number(l.lastActivityAt) || 0,
    statusAt:Number(l.statusAt) || 0,
    started:scrubPaths(String(l.started || ""), roots),
    pinned:Boolean(l.pinned),
    todo:Boolean(l.todo),
    queued:Boolean(l.queued),
    status:String(l.status || ""),
    why:sanitizeInlineText(l.why || "", inlineCtx),
    waitingForReply:Boolean(l.waitingForReply),
    asking,
    landed:Boolean(l.landed),
    closed:false,
    archived:false,
    outdated:false,
    running:Boolean(l.running),
    ...(l.starting ? { starting:true } : {}),
    runAgent:scrubPaths(String(l.runAgent || ""), roots),
    runStep:String(l.runStep || ""),
    runStarted:Number(l.runStarted) || 0,
    runAsking:Boolean(l.runAsking),
    runHasQuestions:Boolean(l.runHasQuestions),
    agent:scrubPaths(String(l.agent || ""), roots),
    area:scrubPaths(String(l.area || ""), roots),
    labels:Array.isArray(l.labels) ? l.labels.map(x => scrubPaths(String(x || ""), roots)).filter(Boolean) : [],
    priority:Number(l.priority) || 1,
    pageType:l.pageType === "study" ? "study" : "",
    pageTypeBy:scrubPaths(String(l.pageTypeBy || ""), roots),
    hints:Boolean(l.hints),
    arrow:scrubPaths(String(l.arrow || ""), roots),
    source:"",
    elsewhere:false,
    folder:"",
    workdir:"",
    conversation:null,
    conversations:{},
    activitySeq:0,
    diff:null,
    branch:"",
    base:"",
    newBranchFrom:"",
    noBranch:true,
    offMain:false,
    commit:"",
    combined:"",
    mergeInto:"",
    mergeOf:"",
    mergedInto:"",
    mergedFrom:[],
    parts:[],
    partList:[],
    handoffs:[],
    landedAt:"",
    tokens:null,
    size:0,
    ask:{ ...cleanAskItem(l.ask), later:Array.isArray(l.ask?.later) ? l.ask.later.map(cleanAskItem) : [] },
    stations,
    questionRev:String(l.questionRev || ""),
    questions:cleanQuestions(l.questions, inlineCtx),
    decided:Array.isArray(l.decided) ? l.decided.filter(Boolean).map(d => ({ text:sanitizeInlineText(d.text || "", inlineCtx), answer:sanitizeInlineText(d.answer || "", inlineCtx) })) : [],
    result:{ text:resultText, files:cleanFileRefs(l.result?.files, hasAsset, roots) },
    pictures:cleanPicRefs(l.pictures, hasAsset, roots),
  };
}

function cleanProject(p, roots, slugs, hasAsset) {
  const src = p && typeof p === "object" ? p : {};
  return {
    ...(src.id !== undefined ? { id:src.id } : {}),
    ...(src.name !== undefined ? { name:scrubPaths(String(src.name), roots) } : {}),
    ...(src.color !== undefined ? { color:src.color } : {}),
    ...(src.pinned !== undefined ? { pinned:Boolean(src.pinned) } : {}),
    example:typeof src.example === "string" ? src.example : "",
    trunk:"",
    here:"",
    git:undefined,
    code:Boolean(src.code),
    folders:[],
    autoWake:src.autoWake !== false,
    follow:src.follow !== false,
    defaultAgent:"",
    roles:{},
    archived:Boolean(src.archived),
    archivedAt:Number(src.archivedAt) || 0,
    myCanvases:Boolean(src.myCanvases),
    quickLines:Boolean(src.quickLines),
    createdAt:Number(src.createdAt) || 0,
    lineOrder:Array.isArray(src.lineOrder) ? src.lineOrder.filter(id => slugs.has(id)) : [],
    lineSort:typeof src.lineSort === "string" ? src.lineSort : "time",
    favoriteFiles:Array.isArray(src.favoriteFiles) ? src.favoriteFiles.filter(hasAsset) : [],
    canvasSkill:false,
    offerSkill:false,
    synced:Boolean(src.synced),
    skillFolders:0,
    projectMemory:false,
    projectTopics:false,
    topicsHidden:true,
    memorySkill:false,
    memoryFolders:0,
    memoryCommand:"",
    prompt:"",
    vault:{ path:"", code:[] },
  };
}

function sessionsFor(made, slugs, roots) {
  const cleanEntry = x => {
    if (!x || typeof x !== "object") return null;
    return {
      line:x.line,
      ...(x.ref ? { ref:String(x.ref) } : {}),
      ...(x.title !== undefined ? { title:scrubPaths(String(x.title), roots) } : {}),
      ...(x.status !== undefined ? { status:String(x.status) } : {}),
      ...(x.agent !== undefined ? { agent:scrubPaths(String(x.agent), roots) } : {}),
      running:Boolean(x.running),
      archived:false,
      ...(Number.isFinite(Number(x.askedAt)) ? { askedAt:Number(x.askedAt) } : {}),
      ...(Number.isFinite(Number(x.updatedAt)) ? { updatedAt:Number(x.updatedAt) } : {}),
      ...(x.unsent ? { unsent:true, ...(x.unsentStep ? { unsentStep:String(x.unsentStep) } : {}) } : {}),
    };
  };
  const sessions = (made?.sessions || [])
    .filter(x => x && slugs.has(x.line))
    .map(x => ({
      ...cleanEntry(x),
      ...(Array.isArray(x.waitingOn) ? { waitingOn:x.waitingOn.filter(w => w && slugs.has(w.line)).map(w => ({ line:w.line, ...(w.title ? { title:scrubPaths(String(w.title), roots) } : {}) })) } : {}),
      lines:(x.lines || []).filter(c => c && slugs.has(c.line)).map(cleanEntry).filter(Boolean),
    }));
  return { sessions, kinds:Array.isArray(made?.kinds) ? made.kinds : [] };
}

// Memoize the candidate paths referenced inside each immutable Line (from projected text) and its fallback asset guard
// so lineMemo builds a compact keep-mask per call without counting links inside stripped sections.
const lineRefsMemo = new WeakMap();
function lineRefsOf(l) {
  let hit = lineRefsMemo.get(l);
  if (hit) return hit;
  const guard = lineAssetGuardOf(l);
  const refs = new Set(guard.shown);
  const add = p => { if (typeof p === "string" && p) refs.add(p); };
  for (const p of l.pictures || []) { add(p?.path); add(p?.source); }
  for (const f of [...(l.ask?.files || []), ...(l.ask?.later || []).flatMap(x => x?.files || [])]) add(f?.path);
  for (const f of l.result?.files || []) add(f?.path);
  for (const s of l.stations || []) {
    if (!s || s.kind === "orch-review") continue;
    for (const f of [...(s.files || []), ...(s.pictures || [])]) { add(f?.path); add(f?.source); }
    add(typeof s.canvas === "string" ? s.canvas : s.canvas?.path);
    for (const o of s.outputs || []) add(o?.path);
  }
  hit = { refs:[...refs].sort(), guard };
  lineRefsMemo.set(l, hit);
  return hit;
}

const lineMemo = new WeakMap();
function memoLine(l, roots, rootsKey, allowed, hasAsset, parentOk, scopeGuard = null) {
  const { refs, guard:fallbackGuard } = lineRefsOf(l);
  const guard = scopeGuard || fallbackGuard;
  const hasLineAsset = rel => hasAsset(rel) && isLineAssetAllowed(rel, guard);
  const lineAllowed = { has:rel => (L.isLinePath(rel) ? allowed.has(rel) : hasLineAsset(rel)) };
  let mask = `${parentOk.by ? 1 : 0}${parentOk.bySlug ? 1 : 0}${parentOk.parent ? 1 : 0}${guard.unreadable ? 1 : 0}:`;
  for (let i = 0; i < refs.length; i++) mask += hasLineAsset(refs[i]) ? "1" : "0";
  const key = `${rootsKey}\u0001${mask}`;
  const hit = lineMemo.get(l);
  if (hit && hit.key === key) return hit.value;
  const value = cleanLine(l, { hasAsset:hasLineAsset, allowed:lineAllowed, roots, parentOk });
  lineMemo.set(l, { key, value });
  return value;
}

const itemMemo = new WeakMap();
function memoItem(item, key, build) {
  if (!item || typeof item !== "object") return build();
  const hit = itemMemo.get(item);
  if (hit && hit.key === key) return hit.value;
  const value = build();
  itemMemo.set(item, { key, value });
  return value;
}

function cleanFileItem(f, roots, slugs, hasAsset, rootsKey, guards = null) {
  const guard = f.line && slugs.has(f.line) ? (guards?.get(f.line) || null) : null;
  const lineOk = Boolean(f.line && slugs.has(f.line) && f.step !== "orch-review" && guard && (!f.step || !guard.orchSteps.has(f.step)) && isLineAssetAllowed(f.path, guard));
  const delFiles = Array.isArray(f.deletion?.files) ? f.deletion.files.filter(hasAsset) : null;
  const key = `f\0${rootsKey}\0${lineOk ? 1 : 0}\0${delFiles ? delFiles.join("\x01") : ""}`;
  return memoItem(f, key, () => ({
    path:f.path,
    ...(f.size !== undefined ? { size:f.size } : {}),
    ...(f.mtime !== undefined ? { mtime:f.mtime } : {}),
    ...(f.kind ? { kind:f.kind } : {}),
    ...(f.title ? { title:scrubPaths(String(f.title), roots) } : {}),
    ...(lineOk ? { line:f.line } : {}),
    ...(lineOk && f.step ? { step:f.step } : {}),
    ...(f.by ? { by:scrubPaths(String(f.by), roots) } : {}),
    ...(f.usage ? { usage:f.usage } : {}),
    ...(f.folder ? { folder:true } : {}),
    ...(delFiles ? { deletion:{ folder:"", files:delFiles } } : {}),
  }));
}

function cleanPictureItem(p, roots, slugs, hasAsset, rootsKey, guards = null) {
  const sOk = Boolean(p.source && hasAsset(p.source));
  const pOk = Boolean(p.path && hasAsset(p.path));
  const guard = p.topic && slugs.has(p.topic) ? (guards?.get(p.topic) || null) : null;
  const tOk = Boolean(p.topic && slugs.has(p.topic) && (!guard || (pOk && isLineAssetAllowed(p.path, guard)) || (sOk && isLineAssetAllowed(p.source, guard))));
  const key = `p\0${rootsKey}\0${sOk ? 1 : 0}${pOk ? 1 : 0}${tOk ? 1 : 0}`;
  return memoItem(p, key, () => ({
    source:sOk ? p.source : "",
    path:pOk ? p.path : "",
    hasPicture:Boolean(p.hasPicture && pOk),
    title:scrubPaths(String(p.title || ""), roots),
    mtime:Number(p.mtime) || 0,
    ...(p.slides ? { slides:p.slides } : {}),
    ...(tOk ? { topic:p.topic } : {}),
    ...(p.group ? { group:scrubPaths(String(p.group), roots) } : {}),
    ...(p.canvas ? { canvas:true } : {}),
  }));
}

function cleanArtifactItem(a, roots, rootsKey) {
  const key = `a\0${rootsKey}`;
  return memoItem(a, key, () => ({
    path:a.path,
    id:a.id,
    kind:"artifact",
    title:scrubPaths(String(a.title || ""), roots),
    line:a.line,
    step:a.step || "",
    by:scrubPaths(String(a.by || ""), roots),
    mtime:Number(a.mtime) || 0,
  }));
}

function cleanLatestItem(f, roots, slugs, hasAsset, rootsKey, guards = null) {
  const sOk = Boolean(f.source && hasAsset(f.source));
  const guard = f.topic && slugs.has(f.topic) ? (guards?.get(f.topic) || null) : null;
  const tOk = Boolean(f.topic && slugs.has(f.topic) && (!guard || isLineAssetAllowed(f.path, guard) || (sOk && isLineAssetAllowed(f.source, guard))));
  const key = `l\0${rootsKey}\0${sOk ? 1 : 0}${tOk ? 1 : 0}`;
  return memoItem(f, key, () => ({
    kind:f.kind,
    path:f.path,
    source:sOk ? f.source : "",
    title:scrubPaths(String(f.title || ""), roots),
    mtime:Number(f.mtime) || 0,
    topic:tOk ? f.topic : "",
  }));
}

function eligibleRaw(state, hasTask) {
  const deletedIds = deletedIdsOf(state);
  const keepLine = l => Boolean(l && L.isLinePath(l.topicPath) && hasTask(l.topicPath) && taskForSync(l, deletedIds));
  const active = (state?.lines || []).filter(keepLine);
  const queued = (state?.backlog || []).filter(keepLine);
  const slugs = new Set();
  const codes = new Set();
  for (const l of [...active, ...queued]) {
    if (l.slug) slugs.add(l.slug);
    if (l.id) slugs.add(l.id);
    if (l.code) codes.add(l.code);
  }
  return { active, queued, slugs, codes };
}

function parentAccess(l, slugs, codes) {
  const bySlug = Boolean(l.orchestratedBySlug && slugs.has(l.orchestratedBySlug));
  const by = Boolean(l.orchestratedBy && (l.orchestratedBySlug ? bySlug : codes.has(l.orchestratedBy)));
  const parent = Boolean(l.parent && slugs.has(l.parent));
  return { by, bySlug, parent };
}

function assembleView(state, { project, roots, slugs, hasAsset, lines, backlog, files, pictures, artifacts, latestFiles, orchestrator }) {
  let orchestrated = null;
  if (typeof orchestrator === "function" && [...lines, ...backlog].some(l => l.orchestratorRef)) {
    try { orchestrated = sessionsFor(orchestrator(), slugs, roots); } catch { orchestrated = null; }
  }
  return {
    format:state?.format ?? 2,
    rev:state?.rev ?? "",
    project:cleanProject(state?.project, roots, slugs, hasAsset),
    tokens:EMPTY_TOKENS,
    knowledge:[],
    areas:[],
    areaDetails:{},
    understanding:false,
    lines,
    landed:[],
    backlog,
    files,
    notes:[],
    pictures,
    artifacts,
    latestFiles,
    deleted:EMPTY_DELETED,
    deletionWarnings:[],
    conflicts:[],
    branches:{},
    takenSlugHashes:takenSlugHashesOf(state),
    ...(orchestrated ? { orchestrator:orchestrated } : {}),
  };
}

const yieldLoop = () => new Promise(resolve => setImmediate(resolve));
function makeYielder(sliceMs = 8) {
  let start = performance.now();
  return async () => {
    if (performance.now() - start >= sliceMs) {
      await yieldLoop();
      start = performance.now();
    }
  };
}

function makeAllowPredicates(keep) {
  const allowed = keep instanceof Set ? keep : new Set(keep || []);
  const hasTask = rel => typeof rel === "string" && L.isLinePath(rel) && allowed.has(rel);
  const hasAsset = rel => typeof rel === "string" && isAllowedAssetPath(rel) && allowed.has(rel);
  return { allowed, hasTask, hasAsset };
}

function buildEffectiveGuards(lists, scopeGuards) {
  const out = new Map();
  for (const arr of lists) {
    for (const l of arr) {
      const g = (l.slug && scopeGuards?.get(l.slug)) || lineRefsOf(l).guard;
      if (l.slug) out.set(l.slug, g);
      if (l.id && !out.has(l.id)) out.set(l.id, g);
    }
  }
  return out;
}

function cloudView(state, keep, { project = null, orchestrator = null } = {}) {
  const roots = localRootsOf(project, state), rootsKey = roots.join("\u0000");
  const scopeGuards = getScopeGuards(keep);
  const { allowed, hasTask, hasAsset } = makeAllowPredicates(keep);
  const { active, queued, slugs, codes } = eligibleRaw(state, hasTask);
  const lines = active.map(l => memoLine(l, roots, rootsKey, allowed, hasAsset, parentAccess(l, slugs, codes), l.slug ? scopeGuards?.get(l.slug) || null : null));
  const backlog = queued.map(l => memoLine(l, roots, rootsKey, allowed, hasAsset, parentAccess(l, slugs, codes), l.slug ? scopeGuards?.get(l.slug) || null : null));
  const guards = buildEffectiveGuards([active, queued], scopeGuards);
  const keepFile = f => f && ((hasTask(f.path) && slugs.has(L.slugOfLine(f.path))) || hasAsset(f.path));
  const keepArtifact = a => {
    if (!a || !a.line || !slugs.has(a.line) || a.step === "orch-review" || !ARTIFACT_URL.test(String(a.path || ""))) return false;
    const g = guards.get(a.line);
    return !g || (!g.unreadable && (!a.step || !g.orchSteps.has(a.step)));
  };
  const files = (state?.files || []).filter(keepFile).map(f => cleanFileItem(f, roots, slugs, hasAsset, rootsKey, guards));
  const pictures = (state?.pictures || []).filter(p => p && (hasAsset(p.source) || hasAsset(p.path))).map(p => cleanPictureItem(p, roots, slugs, hasAsset, rootsKey, guards));
  const artifacts = (state?.artifacts || []).filter(keepArtifact).map(a => cleanArtifactItem(a, roots, rootsKey));
  const latestFiles = (state?.latestFiles || []).filter(f => f && hasAsset(f.path)).map(f => cleanLatestItem(f, roots, slugs, hasAsset, rootsKey, guards));
  return assembleView(state, { project, roots, slugs, hasAsset, lines, backlog, files, pictures, artifacts, latestFiles, orchestrator });
}

async function cloudViewAsync(state, keep, { project = null, orchestrator = null, sliceMs = 8 } = {}) {
  const maybeYield = makeYielder(sliceMs);
  const roots = localRootsOf(project, state), rootsKey = roots.join("\u0000");
  const scopeGuards = getScopeGuards(keep);
  const { allowed, hasTask, hasAsset } = makeAllowPredicates(keep);
  const { active, queued, slugs, codes } = eligibleRaw(state, hasTask);
  const mapLines = async arr => {
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const l = arr[i];
      out.push(memoLine(l, roots, rootsKey, allowed, hasAsset, parentAccess(l, slugs, codes), l.slug ? scopeGuards?.get(l.slug) || null : null));
      if ((i & 63) === 63) await maybeYield();
    }
    return out;
  };
  const lines = await mapLines(active);
  const backlog = await mapLines(queued);
  const guards = buildEffectiveGuards([active, queued], scopeGuards);
  const mapList = async (src, pred, fn) => {
    const out = [], arr = src || [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (pred(item)) out.push(fn(item));
      if ((i & 511) === 511) await maybeYield();
    }
    return out;
  };
  const keepFile = f => f && ((hasTask(f.path) && slugs.has(L.slugOfLine(f.path))) || hasAsset(f.path));
  const keepArtifact = a => {
    if (!a || !a.line || !slugs.has(a.line) || a.step === "orch-review" || !ARTIFACT_URL.test(String(a.path || ""))) return false;
    const g = guards.get(a.line);
    return !g || (!g.unreadable && (!a.step || !g.orchSteps.has(a.step)));
  };
  const files = await mapList(state?.files, keepFile, f => cleanFileItem(f, roots, slugs, hasAsset, rootsKey, guards));
  const pictures = await mapList(state?.pictures, p => p && (hasAsset(p.source) || hasAsset(p.path)), p => cleanPictureItem(p, roots, slugs, hasAsset, rootsKey, guards));
  const artifacts = await mapList(state?.artifacts, keepArtifact, a => cleanArtifactItem(a, roots, rootsKey));
  const latestFiles = await mapList(state?.latestFiles, f => f && hasAsset(f.path), f => cleanLatestItem(f, roots, slugs, hasAsset, rootsKey, guards));
  await maybeYield();
  return assembleView(state, { project, roots, slugs, hasAsset, lines, backlog, files, pictures, artifacts, latestFiles, orchestrator });
}

// Check that every in-scope Work station's tokens match the project token summary built for the same view.
const TOKEN_FIELDS = ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheWriteInputTokens", "requests", "attempts", "coverage"];
function mismatchedTokenSlugs(view) {
  const bad = new Set();
  const records = view?.tokens?.records;
  if (!Array.isArray(records)) return bad;
  const byKey = new Map(), byWork = new Map();
  for (const r of records) {
    if (r?.lineId && r?.stepId) byKey.set(`${r.lineId}\u0000${r.stepId}`, r);
    if (r?.workId) byWork.set(r.workId, r);
  }
  for (const l of [...(view.lines || []), ...(view.landed || []), ...(view.backlog || [])]) {
    for (const s of l.stations || []) {
      if (!s.detail || s.unsent || s.state === "todo") continue;
      const r = byKey.get(`${l.slug}\u0000${s.id}`) || (s.tokens?.workId ? byWork.get(s.tokens.workId) : null) || null, st = s.tokens || null;
      if (!r && !st) continue;
      if (!r || !st) { bad.add(l.slug || l.id); break; }
      for (const field of TOKEN_FIELDS) {
        if ((st[field] ?? null) !== (r[field] ?? null)) { bad.add(l.slug || l.id); break; }
      }
    }
  }
  return bad;
}
function tokensMismatch(view) { return mismatchedTokenSlugs(view).size > 0; }

async function viewFor(service, project, holders, base, dbRev, scope, { keep = null, files = null } = {}) {
  const hasRealCache = service.states instanceof Map;
  const live = hasRealCache ? (service.states.get(project.id)?.state || null) : (typeof service.stateOf === "function" ? service.stateOf(project) : null);
  const isScopeVersionCurrent = s => {
    if (!s) return false;
    if (s.stateVersion != null && service.stateVersion != null && s.stateVersion !== service.stateVersion) return false;
    const curSnap = snapshotVersionOf(service, project);
    if (s.snapshotVersion != null && curSnap != null && s.snapshotVersion !== curSnap) return false;
    return true;
  };
  const keepFresh = Boolean(keep && isScopeVersionCurrent(keep) && (!keep.state || !live || keep.state.rev === live.rev || (keep.baseRev != null && keep.baseRev === live.rev)));
  const build = (scoped, fallbackState) => cloudViewAsync(scoped.state || fallbackState, scoped, {
    project,
    orchestrator:service.orchestrator?.sessions ? () => ({ sessions:service.orchestrator.sessions(project), kinds:service.orchestrator.KINDS }) : null,
  });
  const inventory = () => walkForCloud(service.store, project);
  let scoped = keepFresh ? keep : await scope(project, { files:(!keep && files) || await inventory() });
  await yieldLoop();
  for (let retry = 0; retry < 2 && !isScopeVersionCurrent(scoped); retry++) {
    scoped = await scope(project, { files:await inventory() });
    await yieldLoop();
  }
  const fallbackState = scoped.state ? null : (live || (typeof service.stateOf === "function" ? service.stateOf(project) : null));
  const state = await build(scoped, fallbackState);
  await yieldLoop();
  let holder = holders.get(project.id);
  if (!holder) holders.set(project.id, holder = { sentStates:new Map() });
  const known = base ? (holder.sentStates.get(project.id) || []).find(s => holder.tags?.get(s) === base) : null;
  const sent = stateSince(holder.sentStates, project.id, state, base || "");
  (holder.tags ||= new WeakMap()).set(state, sent.tag);
  holder.sentStates.set(project.id, known ? [known, state] : [state]);
  if (sent.same) return { same:true, tag:sent.tag, body:{ v:1, dbRev, same:true, base:sent.base || base, tag:sent.tag } };
  if (sent.delta) return { tag:sent.tag, body:{ v:1, dbRev, delta:sent } };
  return { tag:sent.tag, body:{ v:1, dbRev, state:sent } };
}

module.exports = { cloudView, cloudViewAsync, viewFor, scrub, tokensMismatch, mismatchedTokenSlugs };
