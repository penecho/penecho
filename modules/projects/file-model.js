"use strict";

// Private reverse indexes for one complete shelf. A patch takes exclusive
// ownership of the indexes, never of a published file, Task or shelf Map.
// If a patch is unsafe or interrupted, discard them and rebuild on demand.
const path = require("node:path").posix;
const { visitClaims, lineAgent, shelfOf } = require("./project-files.js");
const { editsBetween } = require("./file-delta.js");
const { SOURCE } = require("./canvas-file.js");

const folderOf = file => /^files\/([^/]+)\//.exec(file)?.[1] || "";
const twinExtension = /\.(?:png|webp)$/i;
const pageIndex = /\/index\.html?$/i;
const deckSlide = /\.slide-\d{1,2}\.html$/i;
const MAX_AFFECTED = 96;

function add(map, key, value) {
  let set = map.get(key);
  if (!set) map.set(key, set = new Set());
  set.add(value);
}

function remove(map, key, value) {
  const set = map.get(key);
  if (set?.delete(value) && !set.size) map.delete(key);
}

class FileModel {
  constructor(pictures, canvasParts) {
    this.files = new Map();
    this.folders = new Map();
    this.pageRoots = new Map();
    this.twins = new Map();
    this.claims = new Map();
    this.claimants = new Map();
    this.references = new Map();
    this.byAuthor = new Map();
    this.canvasMembers = new Set([...canvasParts.values()].flat());
    this.canvasOwners = new Set();
    for (const c of pictures) {
      this.canvasMembers.add(c.path);
      this.canvasOwners.add(c.topic || c.folder);
    }
    this.results = new Set();
    this.documents = new Set();
    this.valid = true;
  }

  addFile(file) {
    const name = file.path;
    if (this.files.has(name)) this.valid = false;
    this.files.set(name, file);
    if (!name.startsWith("files/")) return;
    const folder = folderOf(name);
    add(this.folders, folder, name);
    if (pageIndex.test(name)) add(this.pageRoots, path.dirname(name), name);
    if (twinExtension.test(name)) add(this.twins, name.replace(twinExtension, ""), name);
  }

  removeFile(file) {
    const name = file.path, folder = folderOf(name);
    this.files.delete(name);
    remove(this.folders, folder, name);
    if (pageIndex.test(name)) remove(this.pageRoots, path.dirname(name), name);
    if (twinExtension.test(name)) remove(this.twins, name.replace(twinExtension, ""), name);
  }

  addClaim(file, slug) {
    add(this.claims, slug, file);
    add(this.claimants, file, slug);
  }

  addReference(ref) {
    add(this.byAuthor, ref.line, ref);
    for (const p of ref.paths) add(this.references, p, ref);
  }

  addArtifact = slug => this.results.add(slug);

  addTopic(topic) {
    if ((topic.doc.steps || []).some(s => String(s.body || "").includes("claude.ai/"))) this.documents.add(topic.slug);
  }

  updateTasks(delta, sameClaims, resultOf, dirty, touch) {
    let artifactsChanged = false;
    for (const t of delta.topics.removed) if (this.documents.delete(t.slug) || this.results.has(t.slug)) artifactsChanged = true;
    for (const t of delta.topics.added) {
      this.addTopic(t);
      if (this.documents.has(t.slug) || this.results.has(t.slug)) artifactsChanged = true;
    }
    if (sameClaims && !delta.lines.added.some(l => this.results.has(l.slug) || this.documents.has(l.slug))) {
      for (const l of delta.lines.added) this.lines.set(l.slug, l);
      return artifactsChanged;
    }
    const changed = new Set(), removed = new Map(delta.lines.removed.map(l => [l.slug, l]));
    for (const l of delta.lines.removed) {
      const slug = l.slug;
      if (this.results.delete(slug) || this.documents.has(slug)) artifactsChanged = true;
      for (const p of this.claims.get(slug) || []) {
        dirty.add(p);
        remove(this.claimants, p, slug);
      }
      this.claims.delete(slug);
      this.lines.delete(slug);
      changed.add(slug);
    }
    for (const l of delta.lines.added) {
      if (this.lines.has(l.slug)) return null;
      this.lines.set(l.slug, l);
      changed.add(l.slug);
      visitClaims(l, resultOf, p => {
        this.addClaim(p, l.slug);
        dirty.add(p);
      }, this.addArtifact);
      if (this.results.has(l.slug) || this.documents.has(l.slug)) artifactsChanged = true;
    }
    for (const slug of changed) {
      const old = removed.get(slug), now = this.lines.get(slug);
      const membership = !old || !now || Boolean(old.archived) !== Boolean(now.archived);
      if (membership || lineAgent(old) !== lineAgent(now)) {
        if (this.canvasOwners.has(slug)) return null;
        for (const name of this.folders.get(slug) || []) dirty.add(name);
      }
      if (membership) for (const ref of this.byAuthor.get(slug) || []) for (const p of ref.paths) touch(p);
    }
    return artifactsChanged;
  }

  updateReferences(refs, touch) {
    for (const ref of refs.removed) {
      remove(this.byAuthor, ref.line, ref);
      for (const p of ref.paths) {
        remove(this.references, p, ref);
        touch(p);
      }
    }
    for (const ref of refs.added) {
      this.addReference(ref);
      for (const p of ref.paths) touch(p);
    }
  }

  updateFiles(delta, dirty) {
    // A metadata-only replacement needs a new inventory row, but has no
    // effect on the classification of that row or of any neighbour.
    const sameOrder = delta.files.edits.every(({ at, count, insert }) =>
      count === insert.length && insert.every((f, i) => f.path === delta.before.files[at + i].path));
    const dropped = new Set(delta.files.removed.map(f => f.path));
    for (const f of delta.files.removed) this.removeFile(f);
    for (const f of delta.files.added) {
      this.addFile(f);
      if (!dropped.delete(f.path) || !sameOrder) dirty.add(f.path);
    }
    for (const name of dropped) dirty.add(name);
  }

  expandGroups(dirty) {
    // Page trees, decks and PNG/WebP twins are units. Keep their encounter
    // order. A Canvas source list can depend on a new companion not in the
    // old inventory, so let the complete reader handle those changes.
    const groups = new Set();
    for (const name of dirty) {
      if (this.canvasMembers.has(name) || (this.canvasMembers.size && SOURCE.test(name)) || name.endsWith(".penecho.json")) return null;
      if (!name.startsWith("files/")) continue;
      const folder = folderOf(name);
      if (pageIndex.test(name) || deckSlide.test(name)) groups.add(folder);
      for (let dir = path.dirname(name); dir.startsWith("files/"); dir = path.dirname(dir)) {
        if (this.pageRoots.has(dir)) groups.add(folder);
      }
      if (twinExtension.test(name)) {
        for (const companion of this.twins.get(name.replace(twinExtension, "")) || []) dirty.add(companion);
      }
    }
    for (const folder of groups) {
      const members = this.folders.get(folder);
      if (members?.size > MAX_AFFECTED) return null;
      for (const name of members || []) {
        if (this.canvasMembers.has(name)) return null;
        dirty.add(name);
      }
    }
    if (dirty.size > MAX_AFFECTED) return null;
    return groups;
  }

  // A folder reference may belong to another Task, even if that Task
  // doesn't exist yet. Only the matching members depend on it.
  patch(context, delta, previous, sameClaims) {
    const { files, lines, references, topics, resultOf } = context;
    const refs = editsBetween(delta.before.references, references);
    if (!refs || !this.valid || this.lines.size !== delta.before.lines.length) return null;
    const dirty = new Set(), owners = new Set();
    const touch = name => {
      if (!name.endsWith("/")) return dirty.add(name);
      for (const p of this.folders.get(folderOf(name)) || []) if (p.startsWith(name)) dirty.add(p);
    };
    const artifactsChanged = this.updateTasks(delta, sameClaims, resultOf, dirty, touch);
    if (artifactsChanged === null || this.lines.size !== lines.length) return null;
    this.updateReferences(refs, touch);
    this.updateFiles(delta, dirty);
    if (!this.valid || dirty.size > MAX_AFFECTED) return null;
    const groups = this.expandGroups(dirty);
    if (!groups) return null;

    const subset = [], named = new Set(), invalid = new Set();
    for (const name of dirty) {
      if (!name.startsWith("files/")) continue;
      if (previous.files.has(name)) invalid.add(name);
      const file = this.files.get(name);
      if (!file) continue;
      invalid.add(name);
      subset.push(file);
      owners.add(folderOf(name));
      for (const slug of this.claimants.get(name) || []) owners.add(slug);
      for (const ref of this.references.get(name) || []) named.add(ref);
      for (let dir = path.dirname(name); dir.startsWith("files/"); dir = path.dirname(dir)) {
        for (const ref of this.references.get(dir + "/") || []) named.add(ref);
      }
    }
    if (!invalid.size && !artifactsChanged) return { shelf:previous, invalid };
    for (const ref of named) owners.add(ref.line);
    const artifactTopics = artifactsChanged ? topics.filter(t => this.results.has(t.slug) || this.documents.has(t.slug)) : [];
    for (const t of artifactTopics) owners.add(t.slug);
    if (owners.size > MAX_AFFECTED || named.size > MAX_AFFECTED) return null;
    const rows = new Set();
    for (const slug of owners) if (this.lines.has(slug)) rows.add(this.lines.get(slug));
    // Use the authoritative rules on the dependency set. The relative order
    // decides ties between meetings, equal-time claims and artifact titles.
    const patch = shelfOf({ ...context, pictures:[], canvasParts:new Map(), topics:artifactTopics,
      lines:rows.size > 1 ? lines.filter(l => rows.has(l)) : [...rows], references:[...named],
      files:groups.size ? files.filter(f => invalid.has(f.path)) : subset });
    const entries = mergeEntries(context, previous.files, patch.files, invalid, delta);
    return { shelf:{ files:entries, artifacts:artifactsChanged ? patch.artifacts : previous.artifacts }, invalid };
  }
}

// Replacements retain insertion order in a Map. Only an insertion before
// existing cards or a move needs the inventory order to be reconstructed.
function mergeEntries({ files, pictures }, previous, patch, invalid, delta) {
  if (!invalid.size) return previous;
  const tail = delta.files.edits.length === 1 && delta.files.edits[0].at === delta.before.files.length;
  const added = new Set(delta.files.added.map(f => f.path));
  const moved = delta.files.removed.some(f => previous.has(f.path) && added.has(f.path));
  const inserted = [...patch.keys()].some(p => !previous.has(p) && !(tail && added.has(p)));
  if (!moved && !inserted) {
    const entries = new Map(previous);
    for (const name of invalid) if (!patch.has(name)) entries.delete(name);
    for (const [name, row] of patch) if (previous.has(name)) entries.set(name, row);
    for (const name of added) if (patch.has(name)) entries.set(name, patch.get(name));
    return entries;
  }
  const entries = new Map();
  for (const c of pictures) if (previous.has(c.source)) entries.set(c.source, previous.get(c.source));
  for (const f of files) {
    const row = (invalid.has(f.path) ? patch : previous).get(f.path);
    if (row) entries.set(f.path, row);
  }
  return entries;
}

module.exports = { FileModel };
