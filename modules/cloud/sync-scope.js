"use strict";
// Which of a project's files go to PenEcho Cloud (active-tasks-v1).
//
// In scope (today's names, layout 2):
//   - Task files (lines/<slug>.md) for Tasks shown in the expanded local left panel (before folding/pagination/search),
//     excluding finished (done) Tasks including finished subtasks, archived and deleted Tasks (shared railLineHidden rule);
//   - explicit first-sync date limits (syncSince) as an extra restriction on eligible Tasks;
//   - the files those eligible Tasks display or output under files/ (pictures in Asks/results, output files linked from
//     results/stations, Canvas resources referenced by an eligible Task, and the real local dependencies of a displayed
//     HTML output such as relative images/css/js strictly inside that HTML's folder).
// Not in scope: works/ Run files, docs/, runbooks/, code map, MEMORY.md, README.md, understanding.md, topics/, notes/,
// standalone Canvases, finished/archived/deleted Tasks, unrelated siblings, scratch files, files/_incoming/, traversal,
// and symlinks. They stay on the computer as they are; sync only removes them from Cloud (sync/plan.js).
const fs = require("node:fs");
const path = require("node:path");
const L = require("../projects/layout.js");
const {
  EMPTY_TASK_LINKS,
  CANVAS_EXT,
  CANVAS_SOURCE_EXT,
  canvasStemOf,
  cachedEntryParse,
  taskForSync,
  deletedIdsOf,
  isSafeRel,
  isAllowedAssetPath,
  assetLinksIn,
  taskAssetLinksOf,
  workResultLinksFromText,
  workResultAssetLinksOf,
  lineAssetGuardOf,
  mergeWorkLinksIntoGuard,
  isStrippedAsset,
  isLineAssetAllowed,
  setScopeGuards,
  rawHtmlRefs,
  rawCssRefs,
  resolveRefsInRoot,
} = require("../projects/task-sync-projection.js");

const PAGE = /\.html?$/i;
const CSS = /\.css$/i;
const MARKDOWN = /\.md$/i;
const PNG = /\.png$/i;

function lineSyncTime(line) {
  for (const value of [line?.lastActivityAt, line?.updatedAt, line?.statusAt, line?.createdAt]) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

const parentOf = rel => { const cut = rel.lastIndexOf("/"); return cut < 0 ? "." : rel.slice(0, cut); };
const isWorkDetailPath = rel => typeof rel === "string" && isSafeRel(rel) && rel.startsWith("works/") && MARKDOWN.test(rel);

function hasSymlinkSegment(full, root) {
  let cur = full;
  while (cur && cur !== root && cur.length > root.length) {
    if (fs.lstatSync(cur).isSymbolicLink()) return true;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

function pathHasSymlink(full, root) {
  let cur = full;
  while (cur && cur !== root && cur.length > root.length) {
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch (err) {
      if (err?.code === "ELOOP") return true;
      if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") return false;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

function makeRootSymlinkChecker(docsPath, place = null) {
  if (!docsPath) return null;
  let root = "";
  try { root = fs.realpathSync(docsPath); } catch { return null; }
  const cache = new Map();
  return rel => {
    if (cache.has(rel)) return cache.get(rel);
    let bad = false;
    try {
      const placed = typeof place === "function" ? place(rel) : rel;
      const full = path.resolve(root, placed);
      bad = (full !== root && !full.startsWith(root + path.sep)) || pathHasSymlink(full, root);
    } catch (err) {
      bad = err?.code === "ELOOP";
    }
    cache.set(rel, bad);
    return bad;
  };
}

function selectEligibleLines(state, { syncSince = 0, syncStartedAt = 0, knownRemote = null } = {}) {
  const deletedIds = deletedIdsOf(state);
  const allCurrent = [...(state?.lines || []), ...(state?.backlog || [])];
  const cutoff = Number(syncSince) > 0 ? Number(syncSince) : 0;
  const startedAt = Number(syncStartedAt) > 0 ? Number(syncStartedAt) : 0;
  const inWindow = l => !cutoff
    || Boolean(knownRemote && l.topicPath && knownRemote.has(l.topicPath))
    || lineSyncTime(l) >= cutoff
    || (startedAt > 0 && Number(l.updatedAt) > startedAt);
  const out = [];
  const seen = new Set();
  for (const l of allCurrent) {
    if (!taskForSync(l, deletedIds)) continue;
    if (cutoff && !inWindow(l)) continue;
    const key = l.topicPath || (l.slug ? L.linePath(l.slug) : "");
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(l);
  }
  return out;
}

function makeCollector(all, byDir, isSymlink) {
  const keep = new Set();
  const taskTexts = new Set();
  const pages = []; // [{ rel, rootDir }]
  const seenPages = new Set();
  const docs = new Set(); // kept files/**/*.md (1-hop local asset links)
  const canvases = []; // [{ rel, guard, companions }]
  const seenCanvasesByGuard = new Map();
  const dirCanvasIndex = new Map();
  let allShown = null;
  let allStripped = null;

  const safeCheck = rel => isSafeRel(rel) && all.has(rel) && !(isSymlink && isSymlink(rel));

  const setGlobalGuard = (shown, stripped) => {
    allShown = shown;
    allStripped = stripped;
  };

  const canExpand = (other, guard) => {
    if (!isAllowedAssetPath(other) || !safeCheck(other)) return false;
    if (guard && isStrippedAsset(other, guard)) return false;
    if (allStripped && allStripped.has(other) && !(allShown && allShown.has(other))) return false;
    if (CANVAS_EXT.test(other)) {
      const png = `${other.slice(0, -".penecho.json".length)}.png`;
      if (allStripped && allStripped.has(png) && !(allShown && allShown.has(png)) && !(allShown && allShown.has(other))) return false;
    }
    return true;
  };

  const companionsFor = (dir, stem) => {
    let byStem = dirCanvasIndex.get(dir);
    if (!byStem) {
      byStem = new Map();
      for (const other of byDir.get(dir) || []) {
        if (CANVAS_EXT.test(other)) continue;
        const s = canvasStemOf(other);
        if (!s) continue;
        let list = byStem.get(s);
        if (!list) byStem.set(s, list = []);
        list.push(other);
      }
      dirCanvasIndex.set(dir, byStem);
    }
    return byStem.get(stem) || null;
  };

  const addTask = rel => {
    if (!L.isLinePath(rel) || !safeCheck(rel)) return false;
    keep.add(rel);
    taskTexts.add(rel);
    return true;
  };

  const queueCanvas = (rel, guard, companions) => {
    const key = guard || null;
    let seen = seenCanvasesByGuard.get(key);
    if (!seen) seenCanvasesByGuard.set(key, seen = new Set());
    if (seen.has(rel)) return;
    seen.add(rel);
    canvases.push({ rel, guard, companions });
  };

  const addAsset = (rel, { rootDir = "", followDoc = true, followPage = true, expand = true, guard = null, companions = null } = {}) => {
    if (!isAllowedAssetPath(rel) || !safeCheck(rel)) return false;
    const isNew = !keep.has(rel);
    keep.add(rel);
    if (expand) {
      if (CANVAS_EXT.test(rel)) {
        queueCanvas(rel, guard, companions);
      } else if (PNG.test(rel)) {
        const canvasSrc = rel.replace(PNG, ".penecho.json");
        if (all.has(canvasSrc) && canExpand(canvasSrc, guard)) {
          if (companions) companions.add(canvasSrc);
          addAsset(canvasSrc, { guard, companions });
        }
      } else if (CANVAS_SOURCE_EXT.test(rel)) {
        const stem = canvasStemOf(rel);
        const canvasSrc = stem ? `${stem}.penecho.json` : "";
        if (canvasSrc && all.has(canvasSrc) && canExpand(canvasSrc, guard)) {
          if (companions) companions.add(canvasSrc);
          addAsset(canvasSrc, { guard, companions });
        }
      }
    }
    if (followPage && PAGE.test(rel)) {
      const bound = rootDir || parentOf(rel);
      const key = `${rel}\0${bound}`;
      if (!seenPages.has(key)) {
        seenPages.add(key);
        pages.push({ rel, rootDir:bound });
      }
    } else if (followDoc && MARKDOWN.test(rel)) {
      docs.add(rel);
    }
    return isNew;
  };

  const expandCanvases = () => {
    while (canvases.length) {
      const { rel, guard, companions } = canvases.shift();
      const stem = rel.slice(0, -".penecho.json".length);
      const list = companionsFor(parentOf(rel), stem);
      if (!list) continue;
      for (const other of list) {
        if (!canExpand(other, guard)) continue;
        if (companions) companions.add(other);
        addAsset(other, { expand:false, guard, companions });
      }
    }
  };

  return { keep, taskTexts, pages, docs, setGlobalGuard, addTask, addAsset, expandCanvases };
}

function hasCanvasRoot(shown, all) {
  for (const rel of shown) {
    if (CANVAS_EXT.test(rel) || CANVAS_SOURCE_EXT.test(rel)) return true;
    if (PNG.test(rel) && all.has(rel.replace(PNG, ".penecho.json"))) return true;
  }
  return false;
}

// Build a strict per-Task guard anchored to projected Task Markdown plus lazily verified projected Run results.
// Derived metadata (pictures, station files/outputs/canvas, state.files) never directly enters scope; it only
// triggers lazy verification of the owning non-orch-review Run's `## Result` when not yet in `guard.shown`.
function buildLineGuardEntry(l, taskPath, taskInfo, unreadable, stateFilesForLine, pictureSourceByPath, loadWork) {
  if (unreadable || !taskInfo) {
    const guard = { ...lineAssetGuardOf(l, EMPTY_TASK_LINKS), strict:true, unreadable:true, companions:null };
    return { l, taskPath, getGuard:() => guard, allDetails:[], loadedDetails:new Set(), ensureAllDetails:() => guard };
  }
  let guard = lineAssetGuardOf(l, taskInfo);
  const stationDetailById = new Map();
  const allDetails = [];
  const seenDetails = new Set();
  for (const s of l.stations || []) {
    if (!s || s.kind === "orch-review" || !isWorkDetailPath(s.detail)) continue;
    if (s.id) stationDetailById.set(s.id, s.detail);
    if (!seenDetails.has(s.detail)) {
      seenDetails.add(s.detail);
      allDetails.push(s.detail);
    }
  }
  const loadedDetails = new Set();
  const ensureDetail = detail => {
    if (!detail || loadedDetails.has(detail)) return;
    loadedDetails.add(detail);
    const info = loadWork(detail, taskPath);
    if (info) guard = mergeWorkLinksIntoGuard(guard, info);
  };
  const ensureAllDetails = () => {
    for (const d of allDetails) ensureDetail(d);
    return guard;
  };
  if (allDetails.length) {
    const candidates = new Map();
    const note = (rel, stepId = "") => {
      if (!rel || !isAllowedAssetPath(rel) || guard.shown.has(rel)) return;
      let steps = candidates.get(rel);
      if (!steps) candidates.set(rel, steps = new Set());
      steps.add(stepId);
    };
    const noteWithSource = (itemPath, itemSource, stepId = "") => {
      if (itemPath) {
        note(itemPath, stepId);
        const src = itemSource || pictureSourceByPath.get(itemPath);
        if (src) note(src, stepId);
      } else if (itemSource) {
        note(itemSource, stepId);
      }
    };
    for (const pic of l.pictures || []) noteWithSource(pic?.path, pic?.source);
    for (const f of [...(l.ask?.files || []), ...(l.ask?.later || []).flatMap(x => x?.files || [])]) note(f?.path);
    for (const s of l.stations || []) {
      if (!s || s.kind === "orch-review") continue;
      const sid = s.id || "";
      for (const f of [...(s.files || []), ...(s.pictures || [])]) noteWithSource(f?.path, f?.source, sid);
      note(typeof s.canvas === "string" ? s.canvas : s.canvas?.path, sid);
      for (const o of s.outputs || []) {
        if (!o || o.code || o.kind === "artifact" || o.kind === "line") continue;
        note(o.path, sid);
      }
    }
    for (const f of l.result?.files || []) note(f?.path);
    for (const f of stateFilesForLine || []) {
      if (!guard.orchSteps.has(f.step)) note(f.path, f.step);
    }
    for (const [rel, stepIds] of candidates) {
      if (guard.shown.has(rel)) continue;
      for (const sid of stepIds) {
        if (!sid) continue;
        const detail = stationDetailById.get(sid);
        if (detail) {
          ensureDetail(detail);
          if (guard.shown.has(rel)) break;
        }
      }
      if (!guard.shown.has(rel) && loadedDetails.size < allDetails.length) {
        for (const detail of allDetails) {
          ensureDetail(detail);
          if (guard.shown.has(rel)) break;
        }
      }
    }
  }
  return { l, taskPath, getGuard:() => guard, allDetails, loadedDetails, ensureAllDetails };
}

function resolveSymlinkOption({ isSymlink = null, root = "", docsPath = "" } = {}) {
  if (typeof isSymlink === "function") return isSymlink;
  return makeRootSymlinkChecker(root || docsPath);
}

function makeScopeReaders(read, onUnreadable, { taskLinksOf = null, workLinksOf = null, linksOf = null, depsOf = null } = {}) {
  const readTaskLinks = rel => {
    if (taskLinksOf) {
      try { return taskLinksOf(rel); } catch { onUnreadable(rel); return null; }
    }
    if (linksOf) {
      try { return { links:new Set(linksOf(rel) || []), stripped:new Set() }; } catch { onUnreadable(rel); return null; }
    }
    try { return taskAssetLinksOf(rel, read(rel)); } catch { onUnreadable(rel); return null; }
  };
  const readWorkLinks = (rel, lineRel = "") => {
    if (workLinksOf) {
      try { return workLinksOf(rel, lineRel); } catch { onUnreadable(rel); return null; }
    }
    try { return workResultAssetLinksOf(rel, read(rel), lineRel); } catch { onUnreadable(rel); return null; }
  };
  const readMdLinks = rel => {
    if (linksOf) {
      try { return linksOf(rel); } catch { onUnreadable(rel); return null; }
    }
    try { return L.isLinePath(rel) ? taskAssetLinksOf(rel, read(rel)).links : assetLinksIn(read(rel), rel, { skipFences:true, skipInlineCode:true }); }
    catch { onUnreadable(rel); return null; }
  };
  const readRawRefs = (kind, rel) => {
    if (depsOf) {
      try { return depsOf(kind, rel); } catch { onUnreadable(rel); return null; }
    }
    try {
      const text = read(rel);
      return kind === "css" ? rawCssRefs(text) : rawHtmlRefs(text);
    } catch {
      onUnreadable(rel);
      return null;
    }
  };
  return { readTaskLinks, readWorkLinks, readMdLinks, readRawRefs };
}

function canAddStateFile(f, slugs, guardsBySlug) {
  if (!f?.step || !f.line || !slugs.has(f.line) || f.step === "orch-review") return false;
  const guard = guardsBySlug.get(f.line);
  if (!guard) return false;
  return !guard.orchSteps.has(f.step) && isLineAssetAllowed(f.path, guard);
}

// state: the Lines service's state of the project (service.stateOf); names: every file of the project, today's names; read(rel) → text.
// syncSince: fixed cutoff timestamp (ms) chosen on first sync; 0 means all eligible Tasks.
// syncStartedAt: timestamp (ms) when first sync was configured; any manual edit/status change after it brings an older eligible Task into sync.
// knownRemote: layout-2 paths already present in Cloud (or in the agreed sync base); eligible Tasks already synced stay in scope so
// old uploaded data is never cleared from Cloud as days grow (finished/archived/deleted Tasks are still excluded).
function scopeOf(state, names, read, onUnreadable = () => {}, { syncSince = 0, syncStartedAt = 0, knownRemote = null, taskLinksOf = null, workLinksOf = null, linksOf = null, depsOf = null, isSymlink = null, root = "", docsPath = "" } = {}) {
  const all = new Set();
  const byDir = new Map();
  for (const rel of names || []) {
    if (!isSafeRel(rel) || all.has(rel)) continue;
    all.add(rel);
    const dir = parentOf(rel);
    let list = byDir.get(dir);
    if (!list) byDir.set(dir, list = []);
    list.push(rel);
  }
  const symlink = resolveSymlinkOption({ isSymlink, root, docsPath });
  const current = selectEligibleLines(state, { syncSince, syncStartedAt, knownRemote });
  const slugs = new Set(current.map(l => l.slug).filter(Boolean));
  const pictureSourceByPath = new Map();
  for (const p of state?.pictures || []) {
    if (p?.path && p?.source && isAllowedAssetPath(p.path) && isAllowedAssetPath(p.source) && !pictureSourceByPath.has(p.path)) {
      pictureSourceByPath.set(p.path, p.source);
    }
  }
  const stateFilesBySlug = new Map();
  for (const f of state?.files || []) {
    if (!f?.step || !f.line || !slugs.has(f.line) || f.step === "orch-review" || !f.path) continue;
    let list = stateFilesBySlug.get(f.line);
    if (!list) stateFilesBySlug.set(f.line, list = []);
    list.push(f);
  }

  const col = makeCollector(all, byDir, symlink);
  const { readTaskLinks, readWorkLinks, readMdLinks, readRawRefs } = makeScopeReaders(read, onUnreadable, { taskLinksOf, workLinksOf, linksOf, depsOf });
  for (const l of current) col.addTask(l.topicPath || (l.slug ? L.linePath(l.slug) : ""));

  const taskLinksByPath = new Map();
  const unreadableTasks = new Set();
  for (const rel of col.taskTexts) {
    const info = readTaskLinks(rel);
    if (!info) unreadableTasks.add(rel);
    else taskLinksByPath.set(rel, info);
  }

  const workCache = new Map();
  const loadWork = (detail, lineRel) => {
    if (!all.has(detail) || (symlink && symlink(detail))) return null;
    const key = `${detail}\0${lineRel}`;
    if (workCache.has(key)) return workCache.get(key);
    const info = readWorkLinks(detail, lineRel);
    workCache.set(key, info);
    return info;
  };

  const lineEntries = [];
  for (const l of current) {
    const taskPath = l.topicPath || (l.slug ? L.linePath(l.slug) : "");
    const present = col.taskTexts.has(taskPath);
    const entry = buildLineGuardEntry(
      l,
      taskPath,
      present ? taskLinksByPath.get(taskPath) || null : null,
      !present || unreadableTasks.has(taskPath),
      l.slug ? stateFilesBySlug.get(l.slug) || null : null,
      pictureSourceByPath,
      loadWork,
    );
    lineEntries.push(entry);
  }
  for (const entry of lineEntries) {
    const g = entry.getGuard();
    if (!g.unreadable && entry.loadedDetails.size < entry.allDetails.length && hasCanvasRoot(g.shown, all)) {
      entry.ensureAllDetails();
    }
  }

  const allShown = new Set();
  const allStripped = new Set();
  for (const entry of lineEntries) {
    const g = entry.getGuard();
    if (g.unreadable) continue;
    for (const rel of g.shown) allShown.add(rel);
  }
  for (const entry of lineEntries) {
    const g = entry.getGuard();
    if (g.unreadable) continue;
    for (const rel of g.stripped) if (!allShown.has(rel)) allStripped.add(rel);
  }
  col.setGlobalGuard(allShown, allStripped);

  const guardsBySlug = new Map();
  for (const entry of lineEntries) {
    const baseGuard = entry.getGuard();
    if (baseGuard.unreadable) {
      if (entry.l.slug) guardsBySlug.set(entry.l.slug, baseGuard);
      continue;
    }
    const companions = new Set();
    const finalGuard = { ...baseGuard, companions };
    if (entry.l.slug) guardsBySlug.set(entry.l.slug, finalGuard);
    for (const rel of finalGuard.shown) col.addAsset(rel, { guard:finalGuard, companions });
  }
  for (const f of state?.files || []) {
    if (canAddStateFile(f, slugs, guardsBySlug)) col.addAsset(f.path, { expand:false });
  }

  col.expandCanvases();

  // 1-hop local asset links from kept Markdown outputs under files/ (bounded to each document's folder).
  for (const rel of [...col.docs]) {
    const dir = parentOf(rel);
    const prefix = `${dir}/`;
    for (const p of readMdLinks(rel) || []) {
      if (isAllowedAssetPath(p) && p.startsWith(prefix)) col.addAsset(p, { followDoc:false, expand:false });
    }
  }

  // Follow real local subresource dependencies of displayed HTML outputs and referenced CSS (bounded to each HTML's folder).
  const seenCss = new Set();
  const cssQueue = [];
  const drainCss = () => {
    while (cssQueue.length) {
      const { rel, rootDir } = cssQueue.shift();
      const raw = readRawRefs("css", rel);
      if (!raw) continue;
      for (const dep of resolveRefsInRoot(raw, rel, rootDir)) {
        if (!col.addAsset(dep, { rootDir, followDoc:false, followPage:false, expand:false }) && !col.keep.has(dep)) continue;
        if (CSS.test(dep)) {
          const key = `${dep}\0${rootDir}`;
          if (!seenCss.has(key)) { seenCss.add(key); cssQueue.push({ rel:dep, rootDir }); }
        }
      }
    }
  };

  while (col.pages.length) {
    const { rel, rootDir } = col.pages.shift();
    const raw = readRawRefs("html", rel);
    if (!raw) continue;
    for (const dep of resolveRefsInRoot(raw, rel, rootDir)) {
      if (!col.addAsset(dep, { rootDir, followDoc:false, followPage:false, expand:false }) && !col.keep.has(dep)) continue;
      if (CSS.test(dep)) {
        const key = `${dep}\0${rootDir}`;
        if (!seenCss.has(key)) { seenCss.add(key); cssQueue.push({ rel:dep, rootDir }); }
      }
    }
    drainCss();
  }

  setScopeGuards(col.keep, guardsBySlug);
  return col.keep;
}

// makeState() appends LINKED files (including symlinks) to current.files, whereas store.walk() skips symlinks.
// A file in current.files missing from walked is only stale if it is NOT an unchanged symlink still present on disk.
function isUnchangedSymlink(store, project, file) {
  if (!file?.path || !project?.docsPath) return false;
  let full, root;
  try {
    if (typeof store?.resolve === "function") {
      full = store.resolve(project, file.path);
      root = fs.realpathSync(project.docsPath);
    } else {
      root = path.resolve(project.docsPath);
      full = path.resolve(root, file.path);
    }
  } catch { return false; }
  try {
    const lstat = fs.lstatSync(full);
    const linked = lstat.isSymbolicLink() || hasSymlinkSegment(path.dirname(full), root);
    if (!linked) return false;
    const stat = lstat.isSymbolicLink() ? fs.statSync(full) : lstat;
    if (!stat.isFile() || stat.mtimeMs !== file.mtime || stat.size !== file.size) return false;
    if (file.gen && file.gen !== `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`) return false;
    return true;
  } catch { return false; }
}

// A sync inventory must include every file. Custom stores can override walk for their own inventory rules.
function walkForCloud(store, project, options = {}) {
  const opts = { limit:Infinity, ...options };
  return typeof store.walkAsync === "function" && !Object.hasOwn(store, "walk")
    ? store.walkAsync(project, opts)
    : store.walk(project, opts);
}

const yieldLoop = () => new Promise(resolve => setImmediate(resolve));
const YIELD_EVERY = 150;
const YIELD_SLICE_MS = 8;

function makeYielder(sliceMs = YIELD_SLICE_MS) {
  let start = performance.now();
  return async () => {
    if (performance.now() - start >= sliceMs) {
      await yieldLoop();
      start = performance.now();
    }
  };
}

function snapshotVersionOf(service) {
  const sv = service?.stateVersion ?? null;
  const wv = service?.writeVersion ?? null;
  if (sv == null && wv == null) return null;
  return `${sv ?? ""}:${wv ?? ""}`;
}

function prepareScopeState(service, project, walked, { state = null } = {}) {
  const hasRealCache = !state && service.states instanceof Map;
  const held = hasRealCache ? (service.states.get(project.id) || null) : null;
  const initial = state || (hasRealCache ? (held?.state || null) : service.stateOf(project));
  let current = initial;
  if (hasRealCache) {
    const everyday = held?.everyday ? service.store.everydayOf?.(walked) : null;
    const lists = everyday || walked;
    let stale = !current || !Array.isArray(current.files);
    if (!stale) {
      const known = new Map(current.files.map(file => [file.path, file])), names = new Set(walked.map(file => file.path));
      stale = lists.some(file => {
        const old = known.get(file.path);
        return !old || old.mtime !== file.mtime || old.size !== file.size || (file.gen && old.gen !== file.gen);
      })
        || current.files.some(file => !names.has(file.path) && !isUnchangedSymlink(service.store, project, file))
        || [...(current.lines || []), ...(current.backlog || []), ...(current.landed || [])].some(line => line.topicPath && !names.has(line.topicPath))
        || (current.notes || []).some(note => note.path && !names.has(note.path));
    }
    if (everyday) current = stale ? service.makeState(project, walked, { whole:true }).state : service.wholeOf(project, held, walked).state;
    else if (stale) current = service.makeState(project, walked).state;
  }
  return { current, initial };
}

async function prepareScopeStateAsync(service, project, walked, { state = null } = {}, maybeYield = null) {
  const hasRealCache = !state && service.states instanceof Map;
  let held = hasRealCache ? (service.states.get(project.id) || null) : null;
  // Wait for an active first-paint startup preview and share the single-flight state build
  // instead of launching a duplicate full makeStateAsync across all project files (PE-2608).
  if (hasRealCache && !held?.state && !Object.hasOwn(service, "makeState") && !Object.hasOwn(service, "makeStateAsync") && !Object.hasOwn(service, "wholeOf") && typeof service.cachedStateAsync === "function") {
    const opening = service.inflightStartup?.get?.(project.id);
    if (opening) await opening.catch(() => {});
    if (!service.closing && !service.closed && !service.states.get(project.id)?.state) {
      // Use want:"sync" (neither "summary" nor "state") so we require a populated state without bumping LRU wantedAt.
      await service.cachedStateAsync(project, { want:"sync" });
    }
    held = service.states.get(project.id) || null;
  }
  const initial = state || (hasRealCache ? (held?.state || null) : service.stateOf(project));
  let current = initial;
  if (hasRealCache) {
    const everyday = held?.everyday ? service.store.everydayOf?.(walked) : null;
    const lists = everyday || walked;
    let stale = !current || !Array.isArray(current.files);
    if (!stale) {
      const known = new Map(), names = new Set();
      for (let i = 0; i < current.files.length; i++) {
        const file = current.files[i];
        known.set(file.path, file);
        if ((i & 511) === 511 && maybeYield) await maybeYield();
      }
      for (let i = 0; i < walked.length; i++) {
        names.add(walked[i].path);
        if ((i & 511) === 511 && maybeYield) await maybeYield();
      }
      for (let i = 0; i < lists.length; i++) {
        const file = lists[i], old = known.get(file.path);
        if (!old || old.mtime !== file.mtime || old.size !== file.size || (file.gen && old.gen !== file.gen)) { stale = true; break; }
        if ((i & 511) === 511 && maybeYield) await maybeYield();
      }
      if (!stale) {
        for (let i = 0; i < current.files.length; i++) {
          const file = current.files[i];
          if (!names.has(file.path) && !isUnchangedSymlink(service.store, project, file)) { stale = true; break; }
          if ((i & 511) === 511 && maybeYield) await maybeYield();
        }
      }
      if (!stale) {
        stale = [...(current.lines || []), ...(current.backlog || []), ...(current.landed || [])].some(line => line.topicPath && !names.has(line.topicPath))
          || (current.notes || []).some(note => note.path && !names.has(note.path));
      }
    }
    const useAsyncMake = typeof service.makeStateAsync === "function" && !Object.hasOwn(service, "makeState");
    const useAsyncWhole = typeof service.wholeOfAsync === "function" && !Object.hasOwn(service, "wholeOf") && !Object.hasOwn(service, "makeState");
    if (everyday) {
      current = stale
        ? (useAsyncMake ? (await service.makeStateAsync(project, walked, { whole:true })).state : service.makeState(project, walked, { whole:true }).state)
        : (useAsyncWhole ? (await service.wholeOfAsync(project, held, walked)).state : service.wholeOf(project, held, walked).state);
    } else if (stale) {
      current = useAsyncMake ? (await service.makeStateAsync(project, walked)).state : service.makeState(project, walked).state;
    }
  }
  return { current, initial };
}

// Bounded ref cache for files larger than store.readText's 4 MiB MAX_TEXT cap (up to Cloud's 64 MiB MAX_FILE).
// Keeps only extracted ref strings (never the raw HTML/CSS/MD bytes) so a single large self-contained prototype
// cannot fail with TOO_LARGE and falsely mark the whole project's scope incomplete (PE-2608).
const MAX_LARGE_REF_BYTES = 64 * 1024 * 1024;
const MAX_LARGE_REF_CACHE = 64;
const largeRefCache = new Map();

function readLargeParsed(service, project, rel, keyPrefix, parse, origErr) {
  const store = service?.store;
  const resolve = typeof store?.resolveRead === "function"
    ? () => store.resolveRead(project, rel, true)
    : typeof store?.resolve === "function"
      ? () => store.resolve(project, rel, { trust:true })
      : null;
  if (!resolve) throw origErr;
  const file = resolve();
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw origErr;
  if (stat.size > MAX_LARGE_REF_BYTES) return keyPrefix === "task-md" || keyPrefix === "work-res" ? { links:new Set(), stripped:new Set() } : new Set();
  const sig = `${keyPrefix}\0${rel}\0${file}\0${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`;
  const hit = largeRefCache.get(sig);
  if (hit) return hit;
  const text = fs.readFileSync(file, "utf8");
  const after = fs.statSync(file, { throwIfNoEntry:false });
  const parsed = parse(text);
  if (after && after.dev === stat.dev && after.ino === stat.ino && after.ctimeMs === stat.ctimeMs && after.mtimeMs === stat.mtimeMs && after.size === stat.size) {
    if (largeRefCache.size >= MAX_LARGE_REF_CACHE) largeRefCache.delete(largeRefCache.keys().next().value);
    largeRefCache.set(sig, parsed);
  }
  return parsed;
}

function makeReaders(service, project) {
  const readCached = (rel, keyPrefix, parse, extraKey = "") => {
    try {
      const entry = service.store.readText(project, rel, { trust:true });
      return cachedEntryParse(entry, `${keyPrefix}\0${rel}\0${extraKey}`, parse);
    } catch (err) {
      if (err?.code === "TOO_LARGE") return readLargeParsed(service, project, rel, keyPrefix, text => parse(text, null), err);
      throw err;
    }
  };
  const taskLinksOf = rel => readCached(rel, "task-md", text => taskAssetLinksOf(rel, text));
  const workLinksOf = (rel, lineRel = "") => readCached(rel, "work-res", (text, entry) => {
    const cachedResult = entry?.detail?.result?.text;
    return typeof cachedResult === "string"
      ? workResultLinksFromText(rel, cachedResult, lineRel)
      : workResultAssetLinksOf(rel, text, lineRel);
  }, lineRel);
  const linksOf = rel => (L.isLinePath(rel)
    ? taskLinksOf(rel).links
    : readCached(rel, "md", text => assetLinksIn(text, rel, { skipFences:true, skipInlineCode:true })));
  const depsOf = (kind, rel) => readCached(rel, kind, text => (kind === "css" ? rawCssRefs(text) : rawHtmlRefs(text)));
  return { taskLinksOf, workLinksOf, linksOf, depsOf };
}

function makeProjectSymlinkChecker(service, project) {
  const place = typeof service?.store?.place === "function"
    ? rel => service.store.place(project, rel, { trust:true })
    : null;
  return makeRootSymlinkChecker(project?.docsPath, place);
}

function attachScopeMeta(keep, { current, initial, incomplete, stateVersion = null, snapshotVersion = null }) {
  // Keep the view on the same state as its scope, plus the exact version captured with the snapshot (before any yields).
  // Non-enumerable: the returned value is still just a Set of paths to every caller.
  Object.defineProperty(keep, "state", { value:current });
  Object.defineProperty(keep, "baseRev", { value:initial?.rev ?? null });
  Object.defineProperty(keep, "incomplete", { value:incomplete });
  Object.defineProperty(keep, "stateVersion", { value:stateVersion });
  Object.defineProperty(keep, "snapshotVersion", { value:snapshotVersion });
  return keep;
}

async function scopeOfAsync(state, names, read, onUnreadable = () => {}, { syncSince = 0, syncStartedAt = 0, knownRemote = null, taskLinksOf = null, workLinksOf = null, linksOf = null, depsOf = null, isSymlink = null, root = "", docsPath = "", maybeYield = null } = {}) {
  const yieldIfDue = maybeYield || makeYielder();
  const all = new Set();
  const byDir = new Map();
  let idx = 0;
  for (const rel of names || []) {
    if (isSafeRel(rel) && !all.has(rel)) {
      all.add(rel);
      const dir = parentOf(rel);
      let list = byDir.get(dir);
      if (!list) byDir.set(dir, list = []);
      list.push(rel);
    }
    if ((++idx & 511) === 0) await yieldIfDue();
  }
  const symlink = resolveSymlinkOption({ isSymlink, root, docsPath });
  const current = selectEligibleLines(state, { syncSince, syncStartedAt, knownRemote });
  const slugs = new Set(current.map(l => l.slug).filter(Boolean));
  const pictureSourceByPath = new Map();
  const statePics = state?.pictures || [];
  for (let i = 0; i < statePics.length; i++) {
    const p = statePics[i];
    if (p?.path && p?.source && isAllowedAssetPath(p.path) && isAllowedAssetPath(p.source) && !pictureSourceByPath.has(p.path)) {
      pictureSourceByPath.set(p.path, p.source);
    }
    if ((i & 511) === 511) await yieldIfDue();
  }
  const stateFilesBySlug = new Map();
  const stateFiles = state?.files || [];
  for (let i = 0; i < stateFiles.length; i++) {
    const f = stateFiles[i];
    if (f?.step && f.line && slugs.has(f.line) && f.step !== "orch-review" && f.path) {
      let list = stateFilesBySlug.get(f.line);
      if (!list) stateFilesBySlug.set(f.line, list = []);
      list.push(f);
    }
    if ((i & 1023) === 1023) await yieldIfDue();
  }

  const col = makeCollector(all, byDir, symlink);
  const { readTaskLinks, readWorkLinks, readMdLinks, readRawRefs } = makeScopeReaders(read, onUnreadable, { taskLinksOf, workLinksOf, linksOf, depsOf });
  for (let i = 0; i < current.length; i++) {
    const l = current[i];
    col.addTask(l.topicPath || (l.slug ? L.linePath(l.slug) : ""));
    if ((i & 511) === 511) await yieldIfDue();
  }

  let steps = 0;
  const taskLinksByPath = new Map();
  const unreadableTasks = new Set();
  for (const rel of col.taskTexts) {
    const info = readTaskLinks(rel);
    if (!info) unreadableTasks.add(rel);
    else taskLinksByPath.set(rel, info);
    if (++steps % YIELD_EVERY === 0) await yieldLoop();
    else if ((steps & 31) === 0) await yieldIfDue();
  }

  const workCache = new Map();
  const loadWork = (detail, lineRel) => {
    if (!all.has(detail) || (symlink && symlink(detail))) return null;
    const key = `${detail}\0${lineRel}`;
    if (workCache.has(key)) return workCache.get(key);
    const info = readWorkLinks(detail, lineRel);
    workCache.set(key, info);
    return info;
  };

  const lineEntries = [];
  for (let i = 0; i < current.length; i++) {
    const l = current[i];
    const taskPath = l.topicPath || (l.slug ? L.linePath(l.slug) : "");
    const present = col.taskTexts.has(taskPath);
    lineEntries.push(buildLineGuardEntry(
      l,
      taskPath,
      present ? taskLinksByPath.get(taskPath) || null : null,
      !present || unreadableTasks.has(taskPath),
      l.slug ? stateFilesBySlug.get(l.slug) || null : null,
      pictureSourceByPath,
      loadWork,
    ));
    if ((i & 63) === 63) await yieldIfDue();
  }
  for (let i = 0; i < lineEntries.length; i++) {
    const entry = lineEntries[i];
    const g = entry.getGuard();
    if (!g.unreadable && entry.loadedDetails.size < entry.allDetails.length && hasCanvasRoot(g.shown, all)) {
      entry.ensureAllDetails();
      if (++steps % YIELD_EVERY === 0) await yieldLoop();
      else if ((steps & 31) === 0) await yieldIfDue();
    } else if ((i & 127) === 127) {
      await yieldIfDue();
    }
  }

  const allShown = new Set();
  const allStripped = new Set();
  for (let i = 0; i < lineEntries.length; i++) {
    const g = lineEntries[i].getGuard();
    if (!g.unreadable) for (const rel of g.shown) allShown.add(rel);
    if ((i & 255) === 255) await yieldIfDue();
  }
  for (let i = 0; i < lineEntries.length; i++) {
    const g = lineEntries[i].getGuard();
    if (!g.unreadable) for (const rel of g.stripped) if (!allShown.has(rel)) allStripped.add(rel);
    if ((i & 255) === 255) await yieldIfDue();
  }
  col.setGlobalGuard(allShown, allStripped);

  const guardsBySlug = new Map();
  for (let i = 0; i < lineEntries.length; i++) {
    const entry = lineEntries[i];
    const baseGuard = entry.getGuard();
    if (baseGuard.unreadable) {
      if (entry.l.slug) guardsBySlug.set(entry.l.slug, baseGuard);
      continue;
    }
    const companions = new Set();
    const finalGuard = { ...baseGuard, companions };
    if (entry.l.slug) guardsBySlug.set(entry.l.slug, finalGuard);
    for (const rel of finalGuard.shown) col.addAsset(rel, { guard:finalGuard, companions });
    if ((i & 127) === 127) await yieldIfDue();
  }
  for (let i = 0; i < stateFiles.length; i++) {
    const f = stateFiles[i];
    if (canAddStateFile(f, slugs, guardsBySlug)) col.addAsset(f.path, { expand:false });
    if ((i & 1023) === 1023) await yieldIfDue();
  }

  col.expandCanvases();

  for (const rel of [...col.docs]) {
    const dir = parentOf(rel);
    const prefix = `${dir}/`;
    for (const p of readMdLinks(rel) || []) {
      if (isAllowedAssetPath(p) && p.startsWith(prefix)) col.addAsset(p, { followDoc:false, expand:false });
    }
    if (++steps % YIELD_EVERY === 0) await yieldLoop();
    else if ((steps & 31) === 0) await yieldIfDue();
  }

  const seenCss = new Set();
  const cssQueue = [];
  const drainCss = async () => {
    while (cssQueue.length) {
      const { rel, rootDir } = cssQueue.shift();
      const raw = readRawRefs("css", rel);
      if (raw) {
        for (const dep of resolveRefsInRoot(raw, rel, rootDir)) {
          if (!col.addAsset(dep, { rootDir, followDoc:false, followPage:false, expand:false }) && !col.keep.has(dep)) continue;
          if (CSS.test(dep)) {
            const key = `${dep}\0${rootDir}`;
            if (!seenCss.has(key)) { seenCss.add(key); cssQueue.push({ rel:dep, rootDir }); }
          }
        }
      }
      if (++steps % YIELD_EVERY === 0) await yieldLoop();
      else if ((steps & 31) === 0) await yieldIfDue();
    }
  };

  while (col.pages.length) {
    const { rel, rootDir } = col.pages.shift();
    const raw = readRawRefs("html", rel);
    if (raw) {
      for (const dep of resolveRefsInRoot(raw, rel, rootDir)) {
        if (!col.addAsset(dep, { rootDir, followDoc:false, followPage:false, expand:false }) && !col.keep.has(dep)) continue;
        if (CSS.test(dep)) {
          const key = `${dep}\0${rootDir}`;
          if (!seenCss.has(key)) { seenCss.add(key); cssQueue.push({ rel:dep, rootDir }); }
        }
      }
    }
    await drainCss();
    if (++steps % YIELD_EVERY === 0) await yieldLoop();
    else if ((steps & 31) === 0) await yieldIfDue();
  }

  setScopeGuards(col.keep, guardsBySlug);
  return col.keep;
}

function syncScope(service, project, { files = null, state = null, syncSince, syncStartedAt, knownRemote = null } = {}) {
  const stateVersion = service.stateVersion ?? null;
  const snapshotVersion = snapshotVersionOf(service, project);
  const walked = Array.isArray(files) ? files : service.store.walk(project, { limit:Infinity });
  const { current, initial } = prepareScopeState(service, project, walked, { state });
  const cutoff = syncSince !== undefined ? (Number(syncSince) > 0 ? Number(syncSince) : 0) : (Number(project?.cloud?.syncSince) > 0 ? Number(project.cloud.syncSince) : 0);
  const startedAt = syncStartedAt !== undefined ? (Number(syncStartedAt) > 0 ? Number(syncStartedAt) : 0) : (Number(project?.cloud?.syncStartedAt) > 0 ? Number(project.cloud.syncStartedAt) : 0);
  let incomplete = false;
  const { taskLinksOf, workLinksOf, linksOf, depsOf } = makeReaders(service, project);
  const isSymlink = makeProjectSymlinkChecker(service, project);
  const keep = scopeOf(current, walked.map(f => f.path), rel => service.store.readText(project, rel, { trust:true }).text, () => { incomplete = true; }, { syncSince:cutoff, syncStartedAt:startedAt, knownRemote, taskLinksOf, workLinksOf, linksOf, depsOf, isSymlink });
  return attachScopeMeta(keep, { current, initial, incomplete, stateVersion, snapshotVersion });
}

async function syncScopeAsync(service, project, { files = null, state = null, syncSince, syncStartedAt, knownRemote = null } = {}) {
  const stateVersion = service.stateVersion ?? null;
  const snapshotVersion = snapshotVersionOf(service, project);
  const maybeYield = makeYielder();
  const walked = Array.isArray(files) ? files : await walkForCloud(service.store, project);
  const { current, initial } = await prepareScopeStateAsync(service, project, walked, { state }, maybeYield);
  await yieldLoop();
  const cutoff = syncSince !== undefined ? (Number(syncSince) > 0 ? Number(syncSince) : 0) : (Number(project?.cloud?.syncSince) > 0 ? Number(project.cloud.syncSince) : 0);
  const startedAt = syncStartedAt !== undefined ? (Number(syncStartedAt) > 0 ? Number(syncStartedAt) : 0) : (Number(project?.cloud?.syncStartedAt) > 0 ? Number(project.cloud.syncStartedAt) : 0);
  let incomplete = false;
  const { taskLinksOf, workLinksOf, linksOf, depsOf } = makeReaders(service, project);
  const isSymlink = makeProjectSymlinkChecker(service, project);
  const keep = await scopeOfAsync(current, walked.map(f => f.path), rel => service.store.readText(project, rel, { trust:true }).text, () => { incomplete = true; }, { syncSince:cutoff, syncStartedAt:startedAt, knownRemote, taskLinksOf, workLinksOf, linksOf, depsOf, isSymlink, maybeYield });
  return attachScopeMeta(keep, { current, initial, incomplete, stateVersion, snapshotVersion });
}

module.exports = { scopeOf, scopeOfAsync, syncScope, syncScopeAsync, taskForSync, lineSyncTime, walkForCloud, snapshotVersionOf };
