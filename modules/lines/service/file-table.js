"use strict";
// Project the files and Canvas links of one Task snapshot. No command, agent or run control is available here.
const path = require("node:path");
const F = require("../../projects/format.js");
const { shelfOf, shelfOfAsync, buildFileDirIndex, rememberProjection } = require("../../projects/project-files.js");
const { FileModel } = require("../../projects/file-model.js");
const { editsBetween, spliceRows } = require("../../projects/file-delta.js");
const { LINKED, LINE_DEPS, REVIEW_DEADLINE, shelfFacetsOf, shelfFilesSig } = require("./state-inputs.js");
const { labelTime } = require("./steps.js");
const { OWN_CANVAS, niceName, pictureOf } = require("./names.js");

// A sidebar summary can outlive the full state. Do not keep all its Tasks
// alive through the shelf memo. Each live state owns at most one table.
const tables = new WeakMap();
const canvasFile = f => f.path.endsWith(".penecho.json") && !f.path.startsWith("files/_incoming/");
const sameTopic = (a, b) => a === b || (a.doc === b.doc && a.slug === b.slug && a.path === b.path);

// Canvas projection can also change when a Task starts or stops naming a
// preview, or when a new Task claims a previously loose Canvas folder.
function keepPictures(before, files, rows, topics) {
  if (!files || files.added.some(canvasFile) || files.removed.some(canvasFile)) return false;
  if (!before.pictures.length) return true;
  if (!rows || !topics) return false;
  const { previews, folders } = before;
  const companion = f => previews.has(f.path);
  const owner = t => folders.has(t.slug);
  const mentions = l => l.pictures.some(pic => previews.has(pic.path));
  return !files.added.some(companion) && !files.removed.some(companion)
    && !topics.added.some(owner) && !topics.removed.some(owner)
    && !rows.added.some(mentions) && !rows.removed.some(mentions);
}

async function projectPictures(inputs, { project, scan, lines, landed, backlog, kept, maybeYield }) {
  const names = new Set(), pictures = [], sources = [];
  for (let i = 0; i < scan.files.length; i++) {
    names.add(scan.files[i].path);
    if (canvasFile(scan.files[i])) sources.push(scan.files[i]);
    if ((i & 1023) === 1023) await maybeYield();
  }
  if (!sources.length) return pictures;
  const lineSlugs = new Set(scan.topics.map(t => t.slug));
  for (const f of sources) {
    const png = pictureOf(f.path), meta = inputs.canvasMeta(project, f), own = OWN_CANVAS.exec(f.path), folder = (/^files\/([^/]+)\/[^/]+$/.exec(f.path) || [])[1] || "";
    const title = own ? meta.name || niceName(own[1]) : meta.renamed && meta.name ? meta.name : path.basename(png, ".png").replace(/[-_]+/g, " ");
    await maybeYield();
    pictures.push({ source:f.path, path:png, hasPicture:names.has(png), title, mtime:f.mtime, ...(meta.from?.startsWith("cloud:") ? { from:meta.from } : {}), ...(meta.group ? { group:meta.group } : {}), ...(meta.slides ? { slides:meta.slides } : {}), ...(folder ? { folder } : {}), ...(own ? { canvas:true } : {}), named:Boolean(own || meta.renamed) });
  }
  const picturesByPath = new Map();
  for (const x of pictures) if (!picturesByPath.has(x.path)) picturesByPath.set(x.path, x);
  const freshLines = kept.fresh, sourced = line => {
    let pics = null;
    line.pictures.forEach((pic, i) => {
      const hit = picturesByPath.get(pic.path);
      if (!hit) return;
      if (!hit.named) hit.title = pic.title;
      hit.topic = line.slug;
      if (pic.source === hit.source) return;
      if (freshLines.has(line)) pic.source = hit.source; else (pics ||= [...line.pictures])[i] = { ...pic, source:hit.source };
    });
    if (!pics) return line;
    const copy = { ...line, pictures:pics };
    for (const memo of [LINKED, LINE_DEPS, REVIEW_DEADLINE]) if (memo.has(line)) memo.set(copy, memo.get(line));
    return copy;
  };
  for (const list of [lines, landed, backlog]) {
    for (let i = 0; i < list.length; i++) {
      list[i] = sourced(list[i]);
      if ((i & 255) === 255) await maybeYield();
    }
  }
  for (const pic of pictures) {
    delete pic.named;
    if (!pic.topic && pic.canvas && lineSlugs.has(pic.folder)) pic.topic = pic.folder;
    if (!pic.topic && !lineSlugs.has(pic.folder || "")) pic.loose = true;
  }
  return pictures;
}

function fileRow(file, shelf) {
  const item = { path:file.path, size:file.size, mtime:file.mtime, ...shelf.files.get(file.path) };
  if (file.gen) Object.defineProperty(item, "gen", { value:file.gen, configurable:true });
  return item;
}

function patchRows(previous, files, delta, index, { invalid, shelf }) {
  const added = new Set(delta.added);
  let rows = spliceRows(previous, delta, f => fileRow(f, shelf));
  for (const name of invalid) {
    const file = index.files.get(name);
    if (!file || added.has(file)) continue;
    if (rows === previous) rows = rows.slice();
    rows[files.indexOf(file)] = fileRow(file, shelf);
  }
  return rows;
}

async function fullShelf(inputs, project, context, maybeYield, pending, complete) {
  const { files, pictures } = context;
  const canvasParts = new Map();
  if (pictures.length) {
    const names = new Set(files.map(f => f.path)), dirIndex = buildFileDirIndex(files);
    for (const c of pictures) {
      canvasParts.set(c.source, [c.source, c.path, ...inputs.sourceFiles(project, c.source, dirIndex)].filter(file => names.has(file)));
      await maybeYield();
    }
  }
  const index = complete ? new FileModel(pictures, canvasParts) : null;
  const all = { ...context, canvasParts };
  const shelf = pending ? shelfOf(all, { referencesPending:true }) : await shelfOfAsync(all, maybeYield, index);
  const items = new WeakMap(), classifiedFiles = [];
  for (const f of files) {
    const row = fileRow(f, shelf);
    items.set(f, row);
    classifiedFiles.push(row);
    if ((classifiedFiles.length & 511) === 0) await maybeYield();
  }
  return { index, shelf, items, classifiedFiles };
}

async function projectFiles(inputs, snapshot) {
  const { project, scan, lines, landed, backlog, lined, whole, pending, startup, fresh, maybeYield } = snapshot;
  const mode = lined || whole ? "whole" : "", shelfId = mode ? `${project.id}\u0001whole` : project.id;
  const complete = !pending && !startup && !scan.incomplete;
  const last = inputs.shelves.get(shelfId);
  const cached = complete && !fresh && last?.table?.deref();
  const before = cached?.project === project ? cached : null;
  const files = before && editsBetween(before.files, scan.files);
  // Compare the augmented arrays directly. An optional changes.previousFiles
  // may describe only the everyday inventory, without the linked outputs.
  let everyLine = [...lines, ...landed, ...backlog];
  let rows = files && editsBetween(before.lines, everyLine);
  const topics = rows && editsBetween(before.topics, scan.topics, sameTopic);
  const reuse = keepPictures(before, files, rows, topics);
  const pictures = reuse ? before.pictures : await projectPictures(inputs, snapshot);
  if (!reuse && pictures.length) {
    everyLine = [...lines, ...landed, ...backlog];
    if (topics) rows = editsBetween(before.lines, everyLine);
  }
  const deletedLines = Object.values(inputs.deleted).filter(r => r.projectId === project.id && r.phase === "completed").map(r => r.slug);
  const notes = topics && rows && editsBetween(before.notes, scan.notes, (a, b) => a.path === b.path);
  const delta = notes && JSON.stringify(deletedLines) === JSON.stringify(before.deletedLines)
    && (reuse || JSON.stringify(pictures) === JSON.stringify(before.pictures))
    ? { before, files, lines:rows, topics, notes } : null;
  const references = pending || startup ? [] : await inputs.fileReferencesAsync(project, scan, mode, maybeYield, delta);
  const timeOf = s => s.endedAt || s.startedAt || labelTime(s.when) || 0;
  const parts = { previous:before, delta };
  const key = pending || startup ? "" : await inputs.shelfKeyAsync(project, scan, pictures, everyLine, references, deletedLines, timeOf, maybeYield, parts);
  const context = { files:scan.files, pictures, references, deletedLines, lines:everyLine, topics:pending ? [] : scan.topics,
    resultOf:startup ? () => null : s => inputs.stationResult(project, s), timeOf };

  // No await between taking the index and completing a patch. A concurrent
  // reader that consumed this baseline already forces a safe full build.
  let result;
  if (delta && before.index && inputs.shelves.get(shelfId) === last) {
    const index = before.index;
    before.index = null;
    const patch = index.patch(context, delta, last.shelf, parts.sameClaims);
    if (patch) {
      const classifiedFiles = patchRows(last.classified, scan.files, files, index, patch);
      result = { index, shelf:patch.shelf, invalid:patch.invalid, classifiedFiles, items:patch.shelf === last.shelf ? last.items : new WeakMap() };
    }
  }
  result ||= await fullShelf(inputs, project, context, maybeYield, pending, complete);
  const { index, shelf, classifiedFiles, items } = result;
  if (pending) return { pictures, classifiedFiles };
  const keyHash = key === last?.key ? last.keyHash : F.hashText(key).slice(0, 16);
  const filesSig = shelfFilesSig(scan.files);
  // The inventory signature and reference identity are excluded by
  // shelfFacetsOf. An ordinary attachment changes only the inventory.
  const sameFacets = delta && parts.lineParts && parts.lineParts === before.lineParts
    && parts.topicParts === before.topicParts && references === before.references;
  const facets = sameFacets ? last.facets : shelfFacetsOf(key, references, pictures);
  await maybeYield();
  if (complete && inputs.shelves.get(shelfId) === last) {
    const table = { project, key, index, files:scan.files, lines:everyLine, topics:scan.topics, notes:scan.notes, references,
      deletedLines, pictures, lineParts:parts.lineParts, topicParts:parts.topicParts,
      previews:reuse ? before.previews : new Set(pictures.map(c => c.path)),
      folders:reuse ? before.folders : new Set(pictures.map(c => c.folder)) };
    tables.set(lines, table);
    rememberProjection(classifiedFiles, pictures, last?.classified, files, result.invalid);
    inputs.shelves.set(shelfId, { key, keyHash, facets, filesSig, shelf, files:scan.files, classified:classifiedFiles, items, table:new WeakRef(table) });
  }
  return { pictures, classifiedFiles, shelf, facets, everyLine };
}

module.exports = { projectFiles };
