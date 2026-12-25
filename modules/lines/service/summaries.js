"use strict";
// The file projection reads only text, Work results and its own reference memo.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { sortedParts, spliceRows } = require("../../projects/file-delta.js");
const { pathsIn } = require("../../projects/project-files.js");
const { filesKeyOf, objectId } = require("./state-inputs.js");
const { artifactUrls } = require("./steps.js");

// Both readers use the same key, including ordering and separators. Only the
// async reader keeps the sorted parts alongside its immutable file snapshot.
function shelfParts(service, project, timeOf) {
  const facets = (service.shelfFacets ||= new WeakMap()), stepFacets = (service.shelfStepFacets ||= new WeakMap()), resultFacets = (service.shelfResultFacets ||= new WeakMap());
  const paths = list => (list || []).map(x => x?.path || "").join("\u0003");
  // Of a Work's result the shelf reads its links, and its text only for the Claude Artifacts it names: an agent writing more
  // of its answer, with no new link, changes neither.
  const ofResult = result => {
    if (!result || typeof result !== "object") return "";
    let facet = resultFacets.get(result);
    if (facet === undefined) { const text = String(result.text || ""); facet = F.hashText(JSON.stringify([(result.links || []).map(link => link?.href || ""), artifactUrls(text)])); resultFacets.set(result, facet); }
    return facet;
  };
  const ofLine = l => {
    let facet = facets.get(l);
    if (!facet) {
      facet = F.hashText(JSON.stringify([l.slug, Boolean(l.archived), l.agent || "", (l.stations || []).map(s => [s.id, s.kind, s.agent || "", s.detail || "", timeOf(s), paths(s.pictures), paths(s.files),
        s.kind === "meeting" ? s.text : "", s.detail ? ofResult(service.stationResult(project, s)) : ""])]));
      facets.set(l, facet);
    }
    return facet;
  };
  // A step's own words name the Claude Artifacts; they change only when the line's file does.
  const ofSteps = doc => { let facet = stepFacets.get(doc); if (!facet) { facet = F.hashText(JSON.stringify((doc.steps || []).flatMap(s => artifactUrls(s.body).map(url => [s.id, url])))); stepFacets.set(doc, facet); } return facet; };
  return { ofLine, ofTopic:t => `${t.slug}\u0003${ofSteps(t.doc)}` };
}

function joinShelfKey(scan, pictures, references, deletedLines, lines, topics) {
  return [filesKeyOf(scan.files), objectId(references), deletedLines.join("\u0003"),
    pictures.map(c => [c.source, c.path, c.topic || "", c.canvas ? 1 : 0, c.slides ? 1 : 0, c.folder || ""].join("\u0003")).join("\u0004"),
    lines.join(""), topics.join("\u0004")].join("\u0001");
}

// Keep one slot per inventory row, including texts that currently name
// nothing. A new reference then goes in exactly the same place as on a walk.
function referenceReader(service, project, topics, notes) {
  const memo = service.referenceMemo;
  const lineFiles = new Map(topics.map(t => [t.path, t.slug])), noteFiles = new Set(notes.map(n => n.path));
  return f => {
    if (!f.path.endsWith(".md")) return null;
    let line = lineFiles.get(f.path) ?? /^works\/([^/]+)\//.exec(f.path)?.[1];
    if (line === undefined) {
      if (!/^topics\//.test(f.path) && f.path !== L.UNDERSTANDING && f.path !== "MEMORY.md" && !noteFiles.has(f.path)) return null;
      line = "";
    }
    const key = `${project.id}\u0000${f.path}`, had = memo.get(key);
    let paths = had?.paths;
    if (!had || had.mtime !== f.mtime || had.size !== f.size || had.gen !== f.gen) {
      try { paths = pathsIn(service.read(project, f.path, { trust:true }).text, f.path); }
      catch { paths = []; } // Too large or gone.
      if (had && had.paths.length === paths.length && paths.every((p, i) => p === had.paths[i])) paths = had.paths;
      memo.set(key, { mtime:f.mtime, size:f.size, gen:f.gen, paths });
    }
    return paths.length ? { line, paths } : null;
  };
}

function saveReferences(lists, id, scan, rows, last) {
  const { files, topics, notes } = scan;
  const out = rows === last?.rows ? last.out : rows.filter(Boolean), prev = last?.out;
  const same = prev === out || (prev && prev.length === out.length && out.every((x, i) => x.line === prev[i].line && x.paths === prev[i].paths));
  const kept = same ? prev : out;
  lists.set(id, { files, topics, notes, rows, out:kept });
  return kept;
}

function patchReferences(service, project, scan, last, delta) {
  if (!delta || !last?.rows || last.files !== delta.before.files || last.topics !== delta.before.topics || last.notes !== delta.before.notes) return null;
  const { files, topics, notes } = delta;
  const changed = new Set([...files.removed, ...files.added].map(f => f.path));
  // A text can become a Task or a note independently of the inventory.
  // A changed owner outside this patch requires the complete lookup.
  for (const row of [...topics.removed, ...topics.added, ...notes.removed, ...notes.added]) if (!changed.has(row.path)) return null;
  if (!files.edits.length) return last.rows;
  const lines = [], others = [];
  for (const f of files.added) {
    if (!f.path.endsWith(".md") || f.path.startsWith("works/")) continue;
    const t = topics.added.find(t => t.path === f.path) || scan.topics.find(t => t.path === f.path);
    if (t) lines.push(t);
    else if (scan.notes.some(n => n.path === f.path)) others.push(f);
  }
  return spliceRows(last.rows, files, referenceReader(service, project, lines, others));
}

module.exports = class FileSources {
  constructor({ read, stationResult, memo }) {
    this.read = read;
    this.stationResult = stationResult;
    this.referenceMemo = memo;
    this.referenceLists = new Map();
  }
  shelfKey(project, scan, pictures, lines, references, deletedLines, timeOf) {
    const { ofLine, ofTopic } = shelfParts(this, project, timeOf);
    return joinShelfKey(scan, pictures, references, deletedLines, lines.map(ofLine).sort(), scan.topics.map(ofTopic).sort());
  }
  async shelfKeyAsync(project, scan, pictures, lines, references, deletedLines, timeOf, maybeYield = null, parts = {}) {
    const { ofLine, ofTopic } = shelfParts(this, project, timeOf);
    const { delta, previous } = parts;
    if (delta && previous?.lineParts && previous.topicParts) {
      parts.lineParts = sortedParts(previous.lineParts, delta.lines, ofLine);
      parts.topicParts = sortedParts(previous.topicParts, delta.topics, ofTopic);
      // A run can replace a Task without changing any of its claims. A
      // reorder still matters because the earliest equal-time claim wins.
      parts.sameClaims = parts.lineParts === previous.lineParts && delta.lines.edits.every(({ at, count, insert }) =>
        count === insert.length && insert.every((l, i) => l.slug === previous.lines[at + i].slug));
      if (parts.lineParts === previous.lineParts && parts.topicParts === previous.topicParts
          && scan.files === previous.files && references === previous.references) return previous.key;
    } else {
      const collect = async (list, part) => {
        const values = [];
        for (const row of list) {
          values.push(part(row));
          if (maybeYield) await maybeYield();
        }
        return values.sort();
      };
      parts.lineParts = await collect(lines, ofLine);
      parts.topicParts = await collect(scan.topics, ofTopic);
    }
    return joinShelfKey(scan, pictures, references, deletedLines, parts.lineParts, parts.topicParts);
  }
  fileReferences(project, scan, mode = "") {
    const lists = this.referenceLists, id = `${project.id}\u0001${mode}`, last = lists.get(id);
    if (last && last.files === scan.files && last.topics === scan.topics && last.notes === scan.notes) return last.out;
    const rows = scan.files.map(referenceReader(this, project, scan.topics, scan.notes));
    return saveReferences(lists, id, scan, rows, last);
  }
  async fileReferencesAsync(project, scan, mode = "", maybeYield = null, delta = null) {
    const lists = this.referenceLists, id = `${project.id}\u0001${mode}`, last = lists.get(id);
    if (last && last.files === scan.files && last.topics === scan.topics && last.notes === scan.notes) return last.out;
    const patched = patchReferences(this, project, scan, last, delta);
    if (patched) return saveReferences(lists, id, scan, patched, last);
    const read = referenceReader(this, project, scan.topics, scan.notes), rows = [];
    for (const f of scan.files) {
      rows.push(read(f));
      if (maybeYield) await maybeYield();
    }
    return saveReferences(lists, id, scan, rows, last);
  }
};
