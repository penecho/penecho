"use strict";
require("./helpers/safety.js");
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const L = require("../src/server/project-lines/layout.js");
const { pathsIn } = require("../src/server/project-lines/project-files.js");
const { scopeOf, syncScope } = require("../src/server/project-lines/sync-scope.js");

// The behavior before the indexing and link-cache work: every candidate was found by scanning every name. Kept here as the
// reference the optimized scope must reproduce exactly, including the order of the returned Set.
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
function referenceScopeOf(state, names, read, onUnreadable = () => {}, { syncSince = 0, syncStartedAt = 0, knownRemote = null } = {}) {
  const all = new Set(names), keep = new Set(), texts = [];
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
  for (const rel of all) {
    const work = /^works\/([^/]+)\//.exec(rel)?.[1], line = LINE_FILE.exec(rel)?.[1];
    if (KNOWLEDGE.has(rel) || rel.startsWith("topics/") || notes.has(rel)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.push(rel); }
    else if (line && slugs.has(line)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.push(rel); }
    else if (work && slugs.has(work)) { keep.add(rel); if (MARKDOWN.test(rel)) texts.push(rel); }
  }
  for (const l of current) {
    if (add(l.topicPath) && !texts.includes(l.topicPath)) texts.push(l.topicPath);
    for (const pic of l.pictures || []) { add(pic.path); add(pic.source); }
    for (const f of [...(l.ask?.files || []), ...(l.ask?.later || []).flatMap(x => x.files || [])]) add(f.path);
    for (const s of l.stations || []) for (const f of [...(s.files || []), ...(s.pictures || [])]) add(f.path);
  }
  for (const f of state.files || []) if (f.step && slugs.has(f.line)) add(f.path);
  for (const rel of all) if (OWN_CANVAS.test(rel) && !allLineSlugs.has(rel.split("/")[1])) keep.add(rel);
  const read1 = rel => { try { return read(rel); } catch { onUnreadable(rel); return ""; } };
  const linksIn = (text, rel) => {
    const out = new Set(pathsIn(text, rel)), dir = path.posix.dirname(rel);
    for (const m of String(text).matchAll(/\]\(<?([^)\s>]+)>?\)/g)) {
      let href = m[1].split(/[?#]/)[0];
      if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/")) continue;
      try { href = decodeURI(href); } catch { /* Kept as written. */ }
      const at = path.posix.normalize(path.posix.join(dir, href));
      if (at.startsWith("..")) continue;
      out.add(at);
      if (at.startsWith("archive/")) out.add(at.slice("archive/".length));
    }
    return out;
  };
  const ownerOfPath = rel => { const canonical = L.nameOf(rel); return L.ownerOf(canonical) || (LINE_FILE.exec(canonical)?.[1] || ""); };
  const isKnowledgeSource = rel => KNOWLEDGE.has(rel) || rel.startsWith("topics/");
  const skipExcludedLink = (fromKnowledge, target) => {
    if (!excludedSlugs?.size) return false;
    const canonical = L.nameOf(target), owner = ownerOfPath(canonical);
    if (!owner || !excludedSlugs.has(owner)) return false;
    if (fromKnowledge || LINE_FILE.test(canonical)) return true;
    return false;
  };
  const linkedFrom = (rel, fromKnowledge = isKnowledgeSource(rel)) => {
    for (const p of linksIn(read1(rel), rel)) {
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
      const dir = path.posix.dirname(rel);
      for (const other of all) if (other.startsWith(`${dir}/`) && !other.slice(dir.length + 1).includes("/")) keep.add(other);
    } else linkedFrom(rel, fromKnowledge);
  }
  for (const rel of [...keep]) {
    if (!CANVAS.test(rel)) continue;
    const stem = rel.replace(CANVAS, "");
    for (const other of all) if (other.startsWith(`${stem}.`)) keep.add(other);
  }
  return keep;
}

const NOW = 1_700_000_000_000;
const RICH_NAMES = [
  "MEMORY.md", "README.md", "understanding.md",
  "topics/notes.md", "topics/broken.md",
  "lines/current.md", "lines/old.md",
  "works/current/work-1.md", "works/current/work-0.md", "works/old/work-1.md",
  "archive/works/current/work-0.md", "archive/works/old/work-0.md",
  "files/current/report.html", "files/current/report.css", "files/current/other.css", "files/current/sub/deep.css",
  "files/current/report.md", "files/current/pic.png", "files/current/pic2.png",
  "files/old/scratch.png",
  "files/own/canvas.penecho.json", "files/own/canvas.png", "files/own/canvas.diagram.json",
  "files/own/canvas.extra/a.png", "files/own/canvas.extra/deep/b.png",
  "files/own2/canvas.penecho.json", "files/own2/canvas.png",
  "pages/guide.html", "pages/guide.css", "pages/guide.js", "pages/other.txt", "pages/deep/inner.css",
  "notes/note.md",
  "misc/unrelated.txt",
];
const RICH_TEXTS = new Map([
  ["MEMORY.md", "# Memory\n\n[Guide](pages/guide.html) [Old line](lines/old.md) [Old work](archive/works/old/work-1.md)\n"],
  ["README.md", "# Read me\n\n[Current work](works/current/work-1.md)\n"],
  ["understanding.md", "# Understanding\n\n[Old work](../archive/works/old/work-1.md)\n"],
  ["topics/notes.md", "# Notes\n\n[Old line](../lines/old.md) [Old output](../files/old/scratch.png)\n"],
  ["lines/current.md", "# Current\n\n[Work](works/current/work-1.md) [Archived](../archive/works/current/work-0.md)\n"],
  ["lines/old.md", "# Old\n\n[Report](../files/current/report.html)\n"],
  ["works/current/work-1.md", "# Work 1\n\n[Report](../../files/current/report.html) [Old output](../../files/old/scratch.png)\n"],
  ["works/current/work-0.md", "# Work 0\n\nDone.\n"],
  ["works/old/work-1.md", "# Work 1\n\n[Scratch](../../files/old/scratch.png)\n"],
  ["files/current/report.md", "# Report\n\nNo links.\n"],
  ["notes/note.md", "# Note\n\n[Old output](../files/old/scratch.png)\n"],
]);
function richState() {
  return {
    rev:"r1",
    lines:[
      { slug:"current", topicPath:"lines/current.md", updatedAt:NOW, pictures:[{ path:"files/current/pic.png", source:"files/current/missing.png" }], ask:{ files:[{ path:"files/current/report.md" }], later:[{ files:[{ path:"files/current/pic2.png" }] }] }, stations:[{ files:[{ path:"files/current/sub/deep.css" }], pictures:[] }] },
      { slug:"old", topicPath:"lines/old.md", updatedAt:NOW - 120_000 },
    ],
    backlog:[], landed:[], notes:[{ path:"notes/note.md" }],
    files:[{ path:"files/current/pic2.png", line:"current", step:"work-1" }],
  };
}
function richRead(rel) {
  if (rel === "topics/broken.md") throw new Error("this topic cannot be read");
  return RICH_TEXTS.get(rel) ?? "";
}
const RICH_OPTIONS = [
  {},
  { syncSince:NOW - 60_000 },
  { syncSince:NOW - 60_000, knownRemote:new Set(["lines/old.md"]) },
  { syncSince:NOW - 60_000, syncStartedAt:NOW },
];

test("scopeOf returns exactly what the old full-scan behavior returned across pages, canvases, excluded lines and archive links", () => {
  for (const options of RICH_OPTIONS) {
    const oldUnreadable = [], newUnreadable = [];
    const before = referenceScopeOf(richState(), RICH_NAMES, richRead, rel => oldUnreadable.push(rel), options);
    const after = scopeOf(richState(), RICH_NAMES, richRead, rel => newUnreadable.push(rel), options);
    assert.deepEqual([...after], [...before], `same scope and order for ${JSON.stringify(options)}`);
    assert.deepEqual(newUnreadable, oldUnreadable, "the same unreadable files are reported");

    assert.ok(after.has("files/own/canvas.penecho.json"), "its own Canvas is in scope");
    assert.ok(after.has("files/own/canvas.png"), "the Canvas picture beside it is in scope");
    assert.ok(after.has("files/own/canvas.diagram.json"), "the Canvas parts beside it are in scope");
    assert.ok(after.has("files/own/canvas.extra/a.png"), "a companion folder named after the Canvas is in scope");
    assert.ok(after.has("files/own/canvas.extra/deep/b.png"), "a file deeper in that companion folder is in scope");
    assert.ok(after.has("files/own2/canvas.png"), "a second Canvas keeps its own picture");
    assert.ok(after.has("pages/guide.css") && after.has("pages/guide.js"), "a linked page brings its folder's files");
    assert.equal(after.has("pages/deep/inner.css"), false, "a linked page does not bring a subfolder's files");
    assert.equal(after.has("misc/unrelated.txt"), false, "an unrelated file stays out");
    assert.ok(after.has("archive/works/current/work-0.md"), "an archived file a current Line links is in scope");
    assert.ok(after.has("files/old/scratch.png"), "a current Work's direct link to an older Line's output still counts");
  }
  const excluded = scopeOf(richState(), RICH_NAMES, richRead, () => {}, { syncSince:NOW - 60_000 });
  assert.equal(excluded.has("lines/old.md"), false, "an older Line outside the first-sync window is out");
  assert.equal(excluded.has("works/old/work-1.md"), false, "an excluded Line's Work is not pulled back in by a knowledge link");
  assert.equal(excluded.has("archive/works/old/work-0.md"), false, "an excluded archived Work stays out");
  const known = scopeOf(richState(), RICH_NAMES, richRead, () => {}, { syncSince:NOW - 60_000, knownRemote:new Set(["lines/old.md"]) });
  assert.ok(known.has("works/old/work-1.md"), "an older Line already in Cloud stays in scope");
});

function fakeService(entries, { unreadable = new Set(), stateVersion = 7 } = {}) {
  const calls = new Map();
  const service = {
    stateVersion,
    store:{
      readText(project, rel) {
        calls.set(rel, (calls.get(rel) || 0) + 1);
        if (unreadable.has(rel) || !entries.has(rel)) throw Object.assign(new Error(`cannot read ${rel}`), { code:"NOT_FOUND" });
        return entries.get(rel);
      },
    },
  };
  return { service, calls };
}
function entry(text, reads = { count:0 }) {
  return Object.defineProperty({ plainText:text }, "text", { enumerable:true, get() { reads.count++; return text; } });
}

test("syncScope matches the old scope, keeps its non-enumerable view fields, and reports unreadable files incomplete", () => {
  const entries = new Map(RICH_TEXTS);
  entries.delete("topics/broken.md");
  entries.set("files/current/report.html", { text:"<p>No links</p>" });
  entries.set("pages/guide.html", { text:"<p>Guide</p>" });
  const files = RICH_NAMES.map(name => ({ path:name, mtime:1, size:1 }));
  for (const options of RICH_OPTIONS) {
    const { service } = fakeService(entries, { unreadable:new Set(["topics/broken.md"]) });
    const state = richState();
    const keep = syncScope(service, { id:"p", docsPath:"/unused" }, { state, files, ...options });
    const before = referenceScopeOf(richState(), RICH_NAMES, rel => { if (rel === "topics/broken.md") throw new Error("no"); return entries.get(rel)?.text ?? ""; }, () => {}, options);
    assert.deepEqual([...keep], [...before], `same scope and order for ${JSON.stringify(options)}`);
    assert.equal(keep.incomplete, true, "an unreadable file makes the scope incomplete");
    assert.equal(keep.state, state);
    assert.equal(keep.baseRev, "r1");
    assert.equal(keep.stateVersion, 7);
    assert.deepEqual(Object.keys(keep), [], "state, baseRev, incomplete and stateVersion are not enumerable");
  }
});

test("syncScope parses an unchanged entry's links once and reparses it when the file changes", () => {
  const reads = new Map();
  const makes = text => { const count = { count:0 }; reads.set(text, count); return entry(text, count); };
  const entries = new Map([
    ["MEMORY.md", makes("[One](files/a/one.png) [Page](pages/p.html)")],
    ["lines/a.md", makes("[Two](files/a/two.png)")],
    ["pages/p.html", { text:"<p>Page</p>" }],
  ]);
  const files = ["MEMORY.md", "lines/a.md", "files/a/one.png", "files/a/two.png", "files/a/three.png", "pages/p.html", "pages/p.css"].map(name => ({ path:name, mtime:1, size:1 }));
  const state = { rev:"r2", lines:[{ slug:"a", topicPath:"lines/a.md", updatedAt:NOW }], backlog:[], landed:[], notes:[], files:[] };
  const { service, calls } = fakeService(entries);
  const scope = () => syncScope(service, { id:"p", docsPath:"/unused" }, { state, files });
  const expected = () => referenceScopeOf(state, files.map(f => f.path), rel => entries.get(rel)?.plainText ?? "");

  const first = scope();
  assert.deepEqual([...first], [...expected()]);
  assert.ok(first.has("files/a/two.png") && first.has("files/a/one.png") && first.has("pages/p.css"));
  assert.equal(reads.get("[One](files/a/one.png) [Page](pages/p.html)").count, 1, "MEMORY.md parsed once");
  assert.equal(reads.get("[Two](files/a/two.png)").count, 1, "the line file parsed once");

  const second = scope();
  assert.deepEqual([...second], [...expected()]);
  assert.equal(reads.get("[One](files/a/one.png) [Page](pages/p.html)").count, 1, "an unchanged entry's links are reused");
  assert.equal(reads.get("[Two](files/a/two.png)").count, 1, "the line's unchanged links are reused");
  assert.equal(calls.get("MEMORY.md"), 2, "readText still verifies the unchanged file every round");
  assert.equal(calls.get("lines/a.md"), 2);

  const changed = makes("[Three](files/a/three.png)");
  entries.set("lines/a.md", changed);
  const third = scope();
  assert.deepEqual([...third], [...expected()]);
  assert.equal(reads.get("[Three](files/a/three.png)").count, 1, "a changed entry is parsed again");
  assert.equal(reads.get("[Two](files/a/two.png)").count, 1, "the old entry is not parsed again");
  assert.ok(third.has("files/a/three.png"));
  assert.equal(third.has("files/a/two.png"), false, "a link the changed file dropped leaves the scope");

  const { service:broken } = fakeService(new Map(entries), { unreadable:new Set(["MEMORY.md"]) });
  const incomplete = syncScope(broken, { id:"p", docsPath:"/unused" }, { state, files });
  assert.equal(incomplete.incomplete, true);
  assert.equal(incomplete.has("files/a/three.png"), true, "the line still contributes while MEMORY.md is unreadable");
  const recovered = scope();
  assert.equal(recovered.incomplete, false, "a temporary read failure is not remembered");
  assert.deepEqual([...recovered], [...expected()]);
});

test("a shared store entry caches links separately for each name it is read as", () => {
  const shared = entry("[up](../pictures/x.png)");
  const entries = new Map([["topics/one.md", shared], ["topics/deep/two.md", shared]]);
  const files = ["topics/one.md", "topics/deep/two.md", "pictures/x.png", "topics/pictures/x.png"].map(name => ({ path:name, mtime:1, size:1 }));
  const state = { rev:"r3", lines:[], backlog:[], landed:[], notes:[], files:[] };
  const { service } = fakeService(entries);
  const keep = syncScope(service, { id:"p", docsPath:"/unused" }, { state, files });
  assert.ok(keep.has("pictures/x.png"), "a relative link is resolved from the first name's folder");
  assert.ok(keep.has("topics/pictures/x.png"), "the same entry read as another name is resolved from that name's folder");
  assert.equal(shared.plainText, "[up](../pictures/x.png)");
});

test("root-level Canvas includes companion folders at the project root", () => {
  const names = ["MEMORY.md", "plan.penecho.json", "plan.png", "plan.extra/a.png", "plan.extra/deep/b.png", "other/c.png"];
  const texts = new Map([["MEMORY.md", "[Plan](plan.penecho.json)"]]);
  const state = { rev:"r4", lines:[], backlog:[], landed:[], notes:[], files:[] };
  const read = rel => texts.get(rel) ?? "";
  const before = referenceScopeOf(state, names, read);
  const after = scopeOf(state, names, read);
  assert.deepEqual([...after], [...before]);
  assert.ok(after.has("plan.extra/a.png") && after.has("plan.extra/deep/b.png"));
});

function syntheticProject(fileCount, pages, canvases, nestedEvery = 1) {
  const names = ["MEMORY.md", "lines/main.md", "topics/index.md"];
  const texts = new Map(), pageLinks = [], canvasLinks = [];
  for (let i = 0; i < pages; i++) {
    names.push(`pages/p${i}.html`, `pages/p${i}.css`, `pages/p${i}.js`);
    pageLinks.push(`[p${i}](pages/p${i}.html)`);
  }
  for (let i = 0; i < canvases; i++) {
    names.push(`files/canvas-${i}/canvas.penecho.json`, `files/canvas-${i}/canvas.png`, `files/canvas-${i}/canvas.diagram.json`);
    if (nestedEvery && i % nestedEvery === 0) names.push(`files/canvas-${i}/canvas.assets/a.png`);
    canvasLinks.push(`[c${i}](files/canvas-${i}/canvas.penecho.json)`);
  }
  texts.set("MEMORY.md", `# Memory\n\n${pageLinks.join("\n")}\n`);
  texts.set("lines/main.md", `# Main\n\n${canvasLinks.join("\n")}\n`);
  for (let i = names.length; i < fileCount; i++) names.push(`misc/f${i}.txt`);
  return { names, texts };
}
function measure(fn, data, state, rounds) {
  const read = rel => data.texts.get(rel) ?? "";
  let keep = null;
  const started = process.hrtime.bigint();
  for (let i = 0; i < rounds; i++) keep = fn(state, data.names, read);
  return { ms:Number(process.hrtime.bigint() - started) / 1e6 / rounds, keep };
}
const best = (fn, data, state) => Math.min(measure(fn, data, state, 1).ms, measure(fn, data, state, 1).ms, measure(fn, data, state, 1).ms);
const PERF_STATE = { lines:[{ slug:"main", topicPath:"lines/main.md", updatedAt:1 }], backlog:[], landed:[], notes:[], files:[] };

test("scopeOf is much faster and near-linear on a 20,000-file project with 200 canvases and 50 pages", () => {
  const full = syntheticProject(20_000, 50, 200);
  const half = syntheticProject(10_000, 25, 100);
  assert.equal(full.names.length, 20_000);
  assert.equal(half.names.length, 10_000);

  const reference = measure(referenceScopeOf, full, PERF_STATE, 1).keep;
  const optimized = measure(scopeOf, full, PERF_STATE, 1).keep;
  assert.deepEqual([...optimized], [...reference], "the fast scope is the same scope");
  assert.ok(optimized.has("files/canvas-0/canvas.assets/a.png"));
  assert.ok(optimized.has("pages/p0.css"));
  assert.equal(optimized.has("misc/f500.txt"), false);

  const before = best(referenceScopeOf, full, PERF_STATE);
  const after = best(scopeOf, full, PERF_STATE);
  const halfTime = best(scopeOf, half, PERF_STATE);
  assert.ok(after < before * 0.6, `scopeOf should be much faster than the full scan: ${after.toFixed(2)}ms vs ${before.toFixed(2)}ms`);
  assert.ok(after < 1000, `20,000 files take ${after.toFixed(2)}ms, which is no longer a visible main-loop stall`);
  assert.ok(after < halfTime * 4 + 30, `20,000 files should stay near linear: ${after.toFixed(2)}ms vs 10,000 files at ${halfTime.toFixed(2)}ms`);
});
