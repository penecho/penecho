"use strict";

// Server-side Canvases & files view matching apps/web/lines/files/ (flItems, flShown, flStacked, sections).
const FL_KINDS = [
  ["all", "All"],
  ["canvas", "Canvases"],
  ["page", "Pages and prototypes"],
  ["artifact", "Claude Artifacts"],
  ["slides", "Slides"],
  ["document", "Documents"],
  ["picture", "Pictures"],
  ["meeting", "Meetings"],
  ["other", "Other"],
];
const FL_KIND_ORDER = FL_KINDS.map(k => k[0]);
const FL_KIND_LABELS = Object.fromEntries(FL_KINDS);
const FL_SECTION_CAP = 60;
const VALID_KINDS = new Set(FL_KIND_ORDER);
const VALID_BY = new Set(["time", "size", "kind", "name"]);
const VALID_WHO = new Set(["all", "ai", "you"]);
const VALID_USAGE = new Set(["", "active", "review", "archived", "deleted", "unlinked"]);

const flGroup = kind => (kind === "data" || kind === "media" || kind === "file" ? "other" : kind);
const flMade = it => Boolean(it.by && it.by !== "you");
const flSelectable = it => it.kind !== "artifact" && Boolean(it.path?.startsWith("files/"));
const flBase = file => String(file || "").split("/").pop();

const baseCache = new WeakMap();
// Only rows supplied by the complete immutable projector can cross state
// boundaries. Other callers can supply mutable files and arbitrary item lists.
const projectedFiles = new WeakSet(), projectedItems = new WeakSet(), cards = new WeakMap();
const markProjectedFiles = files => projectedFiles.add(files);
const isProjectedShelf = items => projectedItems.has(items);

function buildBaseShelf(state) {
  const cached = baseCache.get(state);
  if (cached
    && cached.files === state.files
    && cached.pictures === state.pictures
    && cached.artifacts === state.artifacts
    && cached.lines === state.lines
    && cached.landed === state.landed
    && cached.backlog === state.backlog) {
    return cached;
  }

  const lineTitleById = new Map();
  for (const list of [state.lines, state.landed, state.backlog]) {
    for (const line of list || []) {
      if (line && !lineTitleById.has(line.id)) lineTitleById.set(line.id, line.title || line.name || line.slug || "");
    }
  }

  const items = [];
  const pictures = state.pictures || [];
  const canvases = new Map(pictures.filter(c => c && c.source).map(c => [c.source, c]));
  const files = state.files || [];
  const reusable = projectedFiles.has(files);
  const fileMtimeByPath = new Map();
  if (canvases.size) for (const f of files) {
    if (f && f.path) fileMtimeByPath.set(f.path, Number(f.mtime) || 0);
  }
  const told = files.some(f => f && f.kind);

  for (const f of files) {
    if (!f || !f.kind) continue;
    const lineTitle = f.line ? (lineTitleById.get(f.line) || "") : "";
    const c = canvases.get(f.path);
    const last = reusable && cards.get(f);
    if (last && last.lineTitle === lineTitle && last.canvas === c
        && (!c || !last.pic || (fileMtimeByPath.get(last.pic) || last.mtime) === last.picMtime)) {
      items.push(last);
      if (c) canvases.delete(f.path);
      continue;
    }
    if (c) {
      const pic = c.hasPicture ? c.path : "";
      const mtime = Number(c.mtime || f.mtime) || 0;
      const picMtime = pic && pic !== f.path ? (fileMtimeByPath.get(pic) || mtime) : undefined;
      items.push({
        key: f.path,
        path: f.path,
        kind: f.kind,
        title: c.title,
        pic,
        ...(picMtime !== undefined ? { picMtime } : {}),
        source: c.source,
        canvas: c,
        by: f.by,
        line: f.line,
        lineTitle,
        step: f.step,
        mtime,
        size: f.size,
        usage: f.usage,
        deletion: f.deletion,
      });
      if (reusable) cards.set(f, items.at(-1));
      canvases.delete(f.path);
      continue;
    }
    items.push({
      key: f.path,
      path: f.path,
      kind: f.kind,
      title: f.title || flBase(f.path),
      pic: f.kind === "picture" ? f.path : "",
      by: f.by,
      line: f.line,
      lineTitle,
      step: f.step,
      mtime: Number(f.mtime) || 0,
      size: f.size,
      usage: f.usage,
      deletion: f.deletion,
      folder: Boolean(f.folder),
    });
    if (reusable) cards.set(f, items.at(-1));
  }

  for (const c of canvases.values()) {
    if (!told || c.library) {
      const line = c.topic || "";
      const pic = c.hasPicture ? (c.libraryThumb || c.path) : "";
      const mtime = Number(c.mtime) || 0;
      const picMtime = pic && pic !== c.source ? (fileMtimeByPath.get(pic) || mtime) : undefined;
      items.push({
        key: c.source,
        path: c.source,
        kind: c.slides ? "slides" : "canvas",
        title: c.title,
        pic,
        ...(picMtime !== undefined ? { picMtime } : {}),
        source: c.source,
        canvas: c,
        by: "you",
        line,
        lineTitle: line ? (lineTitleById.get(line) || "") : "",
        step: "",
        mtime,
      });
    }
  }

  for (const a of state.artifacts || []) {
    if (!a) continue;
    items.push({
      key: a.path,
      path: a.path,
      url: a.path,
      kind: "artifact",
      title: a.title,
      pic: "",
      by: a.by,
      line: a.line,
      lineTitle: a.line ? (lineTitleById.get(a.line) || "") : "",
      step: a.step,
      mtime: Number(a.mtime) || 0,
    });
  }

  items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));

  const counts = emptyCounts(items.length);
  for (const it of items) {
    const g = flGroup(it.kind);
    counts[g] = (counts[g] || 0) + 1;
  }

  const canvasGroups = state.project?.myCanvases
    ? [...new Set(pictures.filter(c => c && c.source).map(c => c.group).filter(Boolean))].sort((a, b) => a.localeCompare(b))
    : [];

  const entry = {
    files: state.files,
    pictures: state.pictures,
    artifacts: state.artifacts,
    lines: state.lines,
    landed: state.landed,
    backlog: state.backlog,
    items,
    counts,
    canvasGroups,
  };
  if (reusable && new Set(items.map(it => it.key)).size === items.length) projectedItems.add(items);
  baseCache.set(state, entry);
  return entry;
}

function stackItems(list, { kind, by, sizeNum, usage, fav, stack }) {
  if (!stack || by === "size" || sizeNum || usage || fav) return list;
  const out = [];
  const seen = new Map();
  for (const it of list) {
    if (!(it.kind === "picture" && kind !== "picture") && !(it.kind === "file" && kind !== "other")) {
      out.push(it);
      continue;
    }
    const date = new Date(it.mtime);
    const day = date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
    const key = `${it.kind}|${it.line}|${day}`;
    const had = seen.get(key);
    if (had) {
      had.items.push(it);
      continue;
    }
    const stackItem = { ...it, key: `stack:${key}`, items: [it] };
    seen.set(key, stackItem);
    out.push(stackItem);
  }
  return out.map(it => (it.items?.length === 1 ? it.items[0] : it));
}

function emptyCounts(total = 0) {
  return {
    all: total,
    canvas: 0,
    picture: 0,
    page: 0,
    document: 0,
    slides: 0,
    meeting: 0,
    artifact: 0,
    other: 0,
  };
}

function normalizeShelfQuery(query = {}) {
  const kind = query.kind === "doc" ? "document" : VALID_KINDS.has(query.kind) ? query.kind : "all";
  const line = String(query.line || "").trim();
  const who = VALID_WHO.has(query.who) ? query.who : "all";
  const sizeNum = Number(query.size) > 0 ? Number(query.size) : 0;
  const fav = query.fav === "1" || query.fav === "true" || query.fav === true;
  const usage = VALID_USAGE.has(query.usage) ? query.usage : "";
  const filter = !usage && query.filter === "unused" ? "unused" : "all";
  const group = String(query.group || "").trim();
  const q = String(query.q || "").trim().toLowerCase();
  const by = VALID_BY.has(query.by) ? query.by : "time";
  const stack = !(query.stack === 0 || query.stack === "0" || query.stack === "false" || query.stack === false);
  const keysOnly = query.keysOnly === 1 || query.keysOnly === "1" || query.keysOnly === "true" || query.keysOnly === true;
  const openPlace = String(query.openPlace || "").trim();
  const rawOffset = Number(query.offset);
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : (rawLimit === Infinity ? 500 : 120);

  const offset = rawOffset === Infinity ? Number.MAX_SAFE_INTEGER
    : Number.isFinite(rawOffset) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(rawOffset))) : 0;
  return { kind, filter, line, who, sizeNum, fav, usage, group, q, by, stack, keysOnly, openPlace, offset, limit };
}

function shelfViewFromState(state, query = {}, options = {}) {
  return shelfViewFromBase(buildBaseShelf(state), state, normalizeShelfQuery(query), options);
}

function shelfViewFromBase(base, state, query, options) {
  const { kind, filter, line, who, sizeNum, fav, usage, group, q } = query;
  const favList = state.project?.favoriteFiles || [];
  const favSet = favList.length ? new Set(favList) : null;
  const hasFavorites = Boolean(favSet && base.items.some(it => favSet.has(it.key)));
  const myCanvases = Boolean(state.project?.myCanvases);

  const shown = base.items.filter(it => (kind === "all" || flGroup(it.kind) === kind)
    && (!line || it.line === line)
    && (filter !== "unused" || it.usage === "unused" || it.usage === "unlinked")
    && (who === "all" || (who === "ai" ? flMade(it) : !flMade(it)))
    && (!sizeNum || (Number.isFinite(it.size) && it.size >= sizeNum))
    && (!fav || Boolean(favSet?.has(it.key)))
    && (!usage || (usage === "review" ? ["archived", "deleted", "unlinked"].includes(it.usage) : it.usage === usage))
    && (!myCanvases || !group || it.canvas?.group === group)
    && (!q || `${it.title} ${it.lineTitle || ""}`.toLowerCase().includes(q)));

  return projectShelf(shown, query, { ...options, rev:state.rev, total:base.items.length, counts:base.counts,
    canvasGroups:base.canvasGroups, hasFavorites });
}

// Both backends project stacks and sections from the same ordered rows. The index
// can hydrate just the payloads selected for the page and visible sections.
function projectShelf(shown, query, { shelfRev = "", warming = false, rev = "", total, counts, canvasGroups,
  hasFavorites, hydrate, pageStats }) {
  const { by, keysOnly, limit, openPlace } = query;
  const header = { rev:rev || "", shelfRev, ...(warming ? { warming:true } : {}), total, shownTotal:pageStats?.shownTotal ?? shown.length };
  if (by === "name") shown.sort((a,b) => String(a.title).localeCompare(String(b.title)) || a.path.localeCompare(b.path));
  if (by === "size") {
    shown = shown.slice().sort((a, b) => (b.size ?? -1) - (a.size ?? -1) || a.path.localeCompare(b.path));
  }

  if (keysOnly) return { ...header, keys:shown.filter(flSelectable).map(it => it.key) };

  const shownBytes = pageStats?.shownBytes ?? shown.reduce((sum,it) => sum + (Number.isFinite(it.size) ? it.size : 0), 0);
  const list = stackItems(shown, query);
  const listTotal = pageStats?.shownTotal ?? list.length;
  const offset = query.offset === Number.MAX_SAFE_INTEGER ? listTotal : query.offset;
  const items = pageStats ? list : list.slice(offset, offset + limit);
  const result = { ...header, shownBytes, counts, hasFavorites, canvasGroups, offset, limit,
    hasMore:offset + items.length < listTotal, listTotal, items };
  if (by === "kind") {
    const groups = new Map();
    for (const it of list) {
      const g = flGroup(it.kind);
      let arr = groups.get(g);
      if (!arr) groups.set(g, arr = []);
      arr.push(it);
    }
    const sections = [...groups.entries()]
      .sort((a, b) => FL_KIND_ORDER.indexOf(a[0]) - FL_KIND_ORDER.indexOf(b[0]))
      .map(([g, its]) => {
        const totalCount = its.reduce((sum, it) => sum + (it.items ? it.items.length : 1), 0);
        const sectionItems = openPlace === g ? its : its.slice(0, FL_SECTION_CAP);
        return {
          group: g,
          label: FL_KIND_LABELS[g] || g,
          totalCount,
          itemCount: its.length,
          items: sectionItems,
        };
      });
    result.sections = sections;
  }
  if (hydrate) hydrate(result);
  return result;
}

module.exports = { markProjectedFiles, isProjectedShelf, shelfViewFromState, buildBaseShelf, FL_KINDS, FL_SECTION_CAP, normalizeShelfQuery,
  projectShelf, shelfViewFromBase, flGroup, emptyCounts };
