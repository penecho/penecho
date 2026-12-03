"use strict";
// Which of a project's files go to PenEcho Cloud (PE-581). Owner: "we should only include Lines/Lines related files. if the file will
// never be viewed by any active (not archived or deleted) Lines, it should not be synced" — "also for memory and topic files".
//
// In scope (today's names, layout 2):
//   - the knowledge: MEMORY.md, README.md, understanding.md, everything under topics/, and the project's notes;
//   - each current Line (not archived, not deleted): its file in lines/ and its Works in works/<line>/;
//   - every file a current Line shows (a step's pictures and files, the Ask's files, its Canvases with their own files);
//   - every file a current Line, its Works, the knowledge or a note links to by name (an archived Work it links too), and what a
//     linked page needs from its folder;
//   - a Canvas of its own (files/<name>/canvas.penecho.json, its folder no Line's): something the person made.
// Not in scope: archived and deleted Lines with their Works and files, and files no current Line shows or names (an agent's scratch
// output left in a Line's folder). They stay on the computer as they are; the sync only takes them out of Cloud (sync/plan.js).
const path = require("node:path");
const L = require("./layout.js");
const { pathsIn } = require("./project-files.js");

const KNOWLEDGE = new Set(["MEMORY.md", "README.md", "understanding.md"]);
const PAGE = /\.html?$/i, MARKDOWN = /\.md$/i, CANVAS = /\.penecho\.json$/i;
const OWN_CANVAS = /^files\/[^/]+\/canvas\.penecho\.json$/;
const LINE_FILE = /^lines\/([^/]+?)(?:\.[^/]*)?$/;

function lineSyncTime(line) {
  for (const value of [line?.lastActivityAt, line?.updatedAt, line?.statusAt, line?.createdAt]) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

const parentOf = rel => { const cut = rel.lastIndexOf("/"); return cut < 0 ? "." : rel.slice(0, cut); };

// The files a text names. pathsIn finds files/ paths however they are written; a Markdown link to anything else (an archived Work a
// current Line links, ../archive/works/x/work-1.md) is followed by where it points.
function linksIn(text, rel) {
  const out = new Set(pathsIn(text, rel)), dir = path.posix.dirname(rel);
  for (const m of String(text).matchAll(/\]\(<?([^)\s>]+)>?\)/g)) {
    let href = m[1].split(/[?#]/)[0];
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/")) continue;
    try { href = decodeURI(href); } catch { /* Kept as written. */ }
    const at = path.posix.normalize(path.posix.join(dir, href));
    if (at.startsWith("..")) continue;
    out.add(at);
    // The project's list may name an archived file without archive/ (store.walk), and a link may be written either way.
    if (at.startsWith("archive/")) out.add(at.slice("archive/".length));
  }
  return out;
}

// What linksIn found for an unchanged store entry, by the name it was read as (one entry can be reached under two names). The key is
// weak: store.readText keeps returning the same entry while the file does not change, and a changed file is a new entry.
const entryLinks = new WeakMap();

// state: the Lines service's state of the project (service.stateOf); names: every file of the project, today's names; read(rel) → text.
// syncSince: fixed cutoff timestamp (ms) chosen on first sync; 0 means all current Lines.
// syncStartedAt: timestamp (ms) when first sync was configured; any manual edit/status change after it brings an older Line into sync.
// knownRemote: layout-2 paths already present in Cloud (or in the agreed sync base); active Lines already synced stay in scope so
// old uploaded data is never cleared from Cloud as days grow.
// linksOf: syncScope's reader of an unchanged file's links; absent, read(rel) and linksIn run here.
function scopeOf(state, names, read, onUnreadable = () => {}, { syncSince = 0, syncStartedAt = 0, knownRemote = null, linksOf = null } = {}) {
  const all = new Set(names), keep = new Set(), texts = new Set();
  const allPaths = [...all];
  // One pass groups the names by folder, so a page's siblings and a Canvas's own files are looked at without walking every name.
  const byDir = new Map();
  for (const rel of allPaths) {
    const dir = parentOf(rel), list = byDir.get(dir);
    if (list) list.push(rel); else byDir.set(dir, [rel]);
  }
  // The folders directly inside each folder: a Canvas companion may live in a folder named after it (plan.extra/a.png).
  const childDirs = new Map();
  for (const dir of byDir.keys()) {
    if (dir === ".") continue;
    let child = dir;
    for (;;) {
      const cut = child.lastIndexOf("/");
      const parent = cut < 0 ? "." : child.slice(0, cut);
      let names = childDirs.get(parent);
      if (!names) childDirs.set(parent, names = new Set());
      names.add(cut < 0 ? child : child.slice(cut + 1));
      if (cut < 0) break;
      child = parent;
    }
  }
  // Every name starting with a prefix, in the project's own name order (the order a scan of every name would give).
  let sorted = null, position = null;
  const withPrefix = prefix => {
    if (!sorted) {
      sorted = allPaths.slice().sort();
      position = new Map(allPaths.map((rel, i) => [rel, i]));
    }
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < prefix) lo = mid + 1; else hi = mid; }
    const start = lo;
    hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, value = sorted[mid];
      if (value < prefix || value.startsWith(prefix)) lo = mid + 1; else hi = mid;
    }
    return sorted.slice(start, lo).sort((a, b) => position.get(a) - position.get(b));
  };
  const allCurrent = [...(state.lines || []), ...(state.backlog || [])];
  const allLineSlugs = new Set([...allCurrent, ...(state.landed || [])].map(l => l.slug).filter(Boolean));
  const cutoff = Number(syncSince) > 0 ? Number(syncSince) : 0;
  const startedAt = Number(syncStartedAt) > 0 ? Number(syncStartedAt) : 0;
  const inWindow = l => !cutoff
    || Boolean(knownRemote && l.topicPath && knownRemote.has(l.topicPath))
    || lineSyncTime(l) >= cutoff
    || (startedAt > 0 && Number(l.updatedAt) > startedAt);
  const current = cutoff ? allCurrent.filter(inWindow) : allCurrent;
  const slugs = new Set(current.map(l => l.slug).filter(Boolean));
  const excludedSlugs = cutoff ? new Set(allCurrent.map(l => l.slug).filter(s => s && !slugs.has(s))) : null;
  const add = rel => { if (rel && all.has(rel)) { keep.add(rel); return true; } return false; };
  const notes = new Set((state.notes || []).map(n => n.path));
  for (const rel of allPaths) {
    const work = /^works\/([^/]+)\//.exec(rel)?.[1], line = LINE_FILE.exec(rel)?.[1];
    if (KNOWLEDGE.has(rel) || rel.startsWith("topics/") || notes.has(rel)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.add(rel); }
    else if (line && slugs.has(line)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.add(rel); }
    else if (work && slugs.has(work)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.add(rel); }
  }
  for (const l of current) {
    if (add(l.topicPath) && !texts.has(l.topicPath)) texts.add(l.topicPath);
    for (const pic of l.pictures || []) { add(pic.path); add(pic.source); }
    for (const f of [...(l.ask?.files || []), ...(l.ask?.later || []).flatMap(x => x.files || [])]) add(f.path);
    for (const s of l.stations || []) for (const f of [...(s.files || []), ...(s.pictures || [])]) add(f.path);
  }
  // What the Lines service already found a current Line's step showing (project-files.js placeOf).
  for (const f of state.files || []) if (f.step && slugs.has(f.line)) add(f.path);
  for (const rel of allPaths) if (OWN_CANVAS.test(rel) && !allLineSlugs.has(rel.split("/")[1])) keep.add(rel);
  // Links by name, and one step further from a linked text (a report a Work links, which links its pictures). A folder named alone
  // brings nothing: a Line that names a folder of thousands of outputs does not show them.
  const linksFor = rel => {
    if (linksOf) {
      try { return linksOf(rel); } catch { onUnreadable(rel); return null; }
    }
    try { return linksIn(read(rel), rel); } catch { onUnreadable(rel); return null; }
  };
  const ownerOfPath = rel => { const canonical = L.nameOf(rel); return L.ownerOf(canonical) || (LINE_FILE.exec(canonical)?.[1] || ""); };
  const isKnowledgeSource = rel => KNOWLEDGE.has(rel) || rel.startsWith("topics/");
  const skipExcludedLink = (fromKnowledge, target) => {
    if (!excludedSlugs?.size) return false;
    const canonical = L.nameOf(target), owner = ownerOfPath(canonical);
    if (!owner || !excludedSlugs.has(owner)) return false;
    // Never pull an excluded older Line back in via README/understanding/topics index tables (including 2-hop links) or via a direct line link.
    if (fromKnowledge || LINE_FILE.test(canonical)) return true;
    return false;
  };
  const linkedFrom = (rel, fromKnowledge = isKnowledgeSource(rel)) => {
    for (const p of linksFor(rel) || []) {
      if (!p.endsWith("/") && !skipExcludedLink(fromKnowledge, p) && add(p) && (MARKDOWN.test(p) || PAGE.test(p)) && !seen.has(p)) {
        seen.add(p);
        next.push([p, fromKnowledge]);
      }
    }
  };
  const seen = new Set(texts), next = [];
  for (const rel of texts) linkedFrom(rel, isKnowledgeSource(rel));
  for (const [rel, fromKnowledge] of next.splice(0)) {
    if (PAGE.test(rel)) {
      const dir = path.posix.dirname(rel), prefix = `${dir}/`;
      for (const other of byDir.get(dir) || []) if (other.startsWith(prefix) && !other.slice(prefix.length).includes("/")) keep.add(other);
    } else linkedFrom(rel, fromKnowledge);
  }
  // A Canvas comes with its picture and its own files (files/x/plan.penecho.json → plan.png, plan.diagram.json …).
  for (const rel of [...keep]) {
    if (!CANVAS.test(rel)) continue;
    const stem = rel.replace(CANVAS, ""), dir = parentOf(rel), base = path.posix.basename(stem);
    let nested = false;
    for (const name of childDirs.get(dir) || []) if (name.startsWith(`${base}.`)) { nested = true; break; }
    if (nested) { for (const other of withPrefix(`${stem}.`)) keep.add(other); }
    else for (const other of byDir.get(dir) || []) if (other.startsWith(`${stem}.`)) keep.add(other);
  }
  return keep;
}

function syncScope(service, project, { files = null, state = null, syncSince, syncStartedAt, knownRemote = null } = {}) {
  // A sync round can pass the inventory it just made. Otherwise list the folder now, so a Line changed a moment ago counts as it is.
  // Do not invalidate folderWatch here: Cloud's read must not make the next ordinary service state rebuild walk the folder again.
  const walked = Array.isArray(files) ? files : service.store.walk(project, { limit:Infinity });
  const hasRealCache = !state && service.states instanceof Map;
  // On a cold Service, build directly from the inventory we just walked instead of triggering a second UI walk via stateOf().
  const held = hasRealCache ? (service.states.get(project.id) || null) : null;
  const initial = state || (hasRealCache ? (held?.state || null) : service.stateOf(project));
  let current = initial;
  // A direct editor write or deletion can beat the watcher. Compare the complete inventory in both directions (including file
  // generation identity) and rebuild from that same inventory (not another walk) whenever any file was added, changed, or removed.
  // A big folder's state is kept with its everyday list only (store.js everydayWalk): that part of the inventory is what is compared,
  // and the scope is made from the same Lines with every file of the inventory (service.wholeOf), so nothing Cloud is sent is left out.
  if (hasRealCache) {
    const everyday = held?.everyday ? service.store.everydayOf?.(walked) : null;
    const lists = everyday || walked;
    let stale = !current || !Array.isArray(current.files);
    if (!stale) {
      const known = new Map(current.files.map(file => [file.path, file])), names = new Set(walked.map(file => file.path));
      stale = (!everyday && walked.length !== current.files.length)
        || lists.some(file => {
          const old = known.get(file.path);
          return !old || old.mtime !== file.mtime || old.size !== file.size || (file.gen && old.gen !== file.gen);
        })
        || current.files.some(file => !names.has(file.path))
        || [...(current.lines || []), ...(current.backlog || []), ...(current.landed || [])].some(line => line.topicPath && !names.has(line.topicPath))
        || (current.notes || []).some(note => note.path && !names.has(note.path));
    }
    if (everyday) current = stale ? service.makeState(project, walked, { lined:service.makeState(project, everyday) }).state : service.wholeOf(project, held, walked).state;
    else if (stale) current = service.makeState(project, walked).state;
  }
  const cutoff = syncSince !== undefined ? (Number(syncSince) > 0 ? Number(syncSince) : 0) : (Number(project?.cloud?.syncSince) > 0 ? Number(project.cloud.syncSince) : 0);
  const startedAt = syncStartedAt !== undefined ? (Number(syncStartedAt) > 0 ? Number(syncStartedAt) : 0) : (Number(project?.cloud?.syncStartedAt) > 0 ? Number(project.cloud.syncStartedAt) : 0);
  let incomplete = false;
  // readText still checks the file every round (strict freshness, and a read failure makes the scope incomplete); only the parse of
  // an entry the store says is unchanged is reused.
  const linksOf = rel => {
    const entry = service.store.readText(project, rel);
    const cacheable = entry !== null && (typeof entry === "object" || typeof entry === "function");
    let byName = cacheable ? entryLinks.get(entry) : null;
    if (!byName) {
      byName = new Map();
      if (cacheable) entryLinks.set(entry, byName);
    }
    let links = byName.get(rel);
    if (!links) byName.set(rel, links = linksIn(entry?.text, rel));
    return links;
  };
  const keep = scopeOf(current, walked.map(f => f.path), rel => service.store.readText(project, rel).text, () => { incomplete = true; }, { syncSince:cutoff, syncStartedAt:startedAt, knownRemote, linksOf });
  // Keep the view on the same state as its scope, plus the service rev/version it was validated against. Non-enumerable: the
  // returned value is still just a Set of paths to every caller.
  Object.defineProperty(keep, "state", { value:current });
  Object.defineProperty(keep, "baseRev", { value:initial?.rev ?? null });
  Object.defineProperty(keep, "incomplete", { value:incomplete });
  Object.defineProperty(keep, "stateVersion", { value:service.stateVersion ?? null });
  return keep;
}

module.exports = { scopeOf, syncScope, lineSyncTime };
