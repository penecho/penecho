"use strict";
// Reading again only what changed since the last list.
const fs = require("node:fs");
const path = require("node:path");
const L = require("../layout.js");
const { rememberRelist } = require("../task-changes.js");
const { EVERYDAY, MAX_RELIST_NAMES, OMITTED_OUTPUTS, REAL_INDEX, REAL_LOWER, REAL_PATHS, besideFile, besideFolder, fileGenOf, leftOut, withFileGen } = require("./names.js");
const { realFolder } = require("./folders.js");

module.exports = class Relisting {
  // The last list with only the files the folder's watcher named looked at again (folder-watch.js), or null when that cannot be
  // right: a directory, an archive mapping, or a scan at the entry limit. Names walk() leaves out are passed over.
  lineOutputNames(project, slug) {
    const found = [];
    const visit = relative => {
      const dir = path.join(project.docsPath, relative);
      if (!fs.lstatSync(dir, { throwIfNoEntry:false })?.isDirectory()) return;
      for (const item of fs.readdirSync(dir, { withFileTypes:true })) {
        const name = `${relative}/${item.name}`;
        if (leftOut(item.isDirectory() ? `${name}/` : name)) continue;
        if (item.isDirectory()) visit(name); else if (item.isFile()) found.push(name);
      }
    };
    for (const relative of [L.filesDir(slug), L.worksDir(slug)]) {
      try { this.resolve(project, relative); visit(this.place(project, relative)); } catch { /* The directory may have been moved. */ }
    }
    return found;
  }
  // The files in a folder that has just come into the project, by name as walk() would list them, or null when there are too many to be
  // worth it here or the folder cannot be read.
  filesInNewFolder(project, rel, most = 2000) {
    const found = [], stack = [rel];
    while (stack.length) {
      const dir = stack.pop();
      let items;
      try { items = fs.readdirSync(path.join(project.docsPath, dir), { withFileTypes:true }); } catch { return null; }
      for (const item of items) {
        const name = `${dir}/${item.name}`;
        if (item.isSymbolicLink() || leftOut(item.isDirectory() ? `${name}/` : name)) continue;
        if (item.isDirectory()) stack.push(name);
        else if (item.isFile() && found.push(name) > most) return null;
      }
    }
    return found;
  }
  relisted(project, files, names) {
    const real = REAL_PATHS.get(files);
    if (!real || files.length >= this.maxEntries || this.layoutOf(project) !== 2) return null;
    try { if (!fs.statSync(project.docsPath).isDirectory()) return null; } catch { return null; }
    let at = REAL_INDEX.get(real);
    if (!at) { at = new Map(real.map((p, i) => [p, i])); REAL_INDEX.set(real, at); }
    let next = files, paths = real;
    const removed = new Set(), positions = [];
    const addedLower = new Set();
    const caseInsensitive = process.platform === "darwin" || process.platform === "win32";
    const docsReal = caseInsensitive ? realFolder(project.docsPath).split(path.sep).join("/") : "";
    const exactCase = rel => {
      if (!caseInsensitive) return true;
      try {
        const actual = fs.realpathSync.native(path.join(project.docsPath, rel)).split(path.sep).join("/");
        return actual === `${docsReal}/${rel}`;
      } catch { return false; }
    };
    const pending = new Set(names), everyday = EVERYDAY.has(files);
    const expanded = new Set();
    if (everyday && [...pending].some(n => /^(?:archive\/)?files(?:\/|$)/.test(n))) OMITTED_OUTPUTS.delete(files);
    if (everyday) for (const name of pending) {
      const rel = name.split(path.sep).join("/");
      if (besideFile(rel) && !leftOut(rel)) {
        this.besideChanged(project, rel, Boolean(this.watch));
        pending.delete(name);
      }
    }
    const walkInstead = () => {
      // A full everyday walk deliberately omits nested outputs. Preserve their invalidations and preview
      // notifications, including outputs discovered from a changed Line before its own file events arrive.
      if (everyday) {
        for (const name of pending) {
          const rel = name.split(path.sep).join("/");
          if (leftOut(rel) || path.isAbsolute(rel) || rel.split("/").includes("..")) continue;
          if (besideFile(rel) || (besideFolder(rel) && !at.has(rel))) this.besideChanged(project, rel, Boolean(this.watch));
          if (/^(?:archive\/)?files\/[^/]+$/.test(rel)) this.besideChanged(project, rel + "/", Boolean(this.watch));
          const line = /^lines\/([^/]+)\.md$/.exec(rel);
          if (line && !expanded.has(rel)) for (const output of this.lineOutputNames(project, line[1])) {
            if (besideFile(output)) this.besideChanged(project, output, Boolean(this.watch));
          }
        }
      }
      return null;
    };
    for (const name of pending) {
      if (pending.size > MAX_RELIST_NAMES) return walkInstead();
      const rel = name.split(path.sep).join("/");
      if (leftOut(rel)) continue;
      // What the everyday list leaves out changes nothing in it: an agent writing a thousand files into a folder of its Line's folder.
      if (everyday && besideFile(rel)) { this.besideChanged(project, rel, Boolean(this.watch)); continue; }
      const i = at.get(rel);
      if (!rel || path.isAbsolute(rel) || rel.split("/").includes("..") || rel === L.ARCHIVE || rel.startsWith(`${L.ARCHIVE}/`)) return null;
      for (let parent = path.dirname(rel); parent !== "."; parent = path.dirname(parent)) {
        try { if (!fs.lstatSync(path.join(project.docsPath, parent)).isDirectory()) return null; } catch { return null; }
        if (!exactCase(parent)) return null;
      }
      let stat;
      try { stat = fs.lstatSync(path.join(project.docsPath, rel)); } catch (error) {
        if (error.code !== "ENOENT" || at.has(`${L.ARCHIVE}/${rel}`) || real.some(existing => existing.startsWith(`${rel}/`))) return null;
        // Not listed and not there: made and removed between two looks, or a folder the everyday list leaves out. Nothing to change.
        if (i !== undefined) removed.add(i); else if (everyday) this.besideChanged(project, rel, Boolean(this.watch));
        continue;
      }
      if (stat.isDirectory()) {
        if (everyday && besideFolder(rel)) { this.besideChanged(project, rel, Boolean(this.watch)); continue; }
        if (!rel.includes("/") || i !== undefined || at.has(`${L.ARCHIVE}/${rel}`)) return null;
        const prefix = `${rel}/`;
        const hadInside = real.some(existing => existing.startsWith(prefix));
        if (hadInside) {
          // On macOS FSEvents, creating/renaming a file inside works/<slug> or files/<slug> often emits the folder name too
          // (including right after store.onWrite already added the new file). Reconcile direct entries of that single Line folder
          // instead of falling back to a full folder walk, while still returning null if nested subdirectories or case renames appear.
          if (!/^(?:works|files)\/[^/]+$/.test(rel) || !exactCase(rel)) return null;
          let items;
          try { items = fs.readdirSync(path.join(project.docsPath, rel), { withFileTypes:true }); } catch { return null; }
          if (items.length > 500) return null;
          const directNow = new Set();
          for (const item of items) {
            const child = `${prefix}${item.name}`;
            if (item.isSymbolicLink() || leftOut(item.isDirectory() ? `${child}/` : child)) continue;
            if (item.isDirectory()) {
              if (everyday && besideFolder(child)) { this.besideChanged(project, child, Boolean(this.watch)); continue; }
              return null;
            }
            if (item.isFile()) { directNow.add(child); pending.add(child); }
          }
          for (const existing of real) {
            if (!existing.startsWith(prefix)) continue;
            const tail = existing.slice(prefix.length);
            if (tail.includes("/")) { if (!(everyday && besideFile(existing))) return null; continue; }
            if (!directNow.has(existing)) pending.add(existing);
          }
          continue;
        }
        // A folder that came in whole (made, or moved in) with nothing of it listed: each file in it is looked at as if the watcher had named it.
        // A folder the list already has changes through the names of what is in it, and a walk is the way to be sure of a move.
        // The project's own folders (files, works, lines) are never one of these.
        const inside = this.filesInNewFolder(project, rel);
        if (!inside) return null;
        for (const file of inside) pending.add(file);
        continue;
      }
      if (!stat.isFile()) return null;
      const line = /^lines\/([^/]+)\.md$/.exec(rel);
      if (line) {
        const cached = this.cache.get(path.join(project.docsPath, rel));
        if (!cached || cached.ino !== stat.ino || cached.dev !== stat.dev || cached.mtime !== stat.mtimeMs || cached.ctime !== stat.ctimeMs || cached.size !== stat.size) {
          expanded.add(rel);
          for (const output of this.lineOutputNames(project, line[1])) pending.add(output);
        }
      }
      if (i === undefined) {
        if (next.length + 1 >= this.maxEntries || at.has(`${L.ARCHIVE}/${rel}`) || real.some(existing => existing.startsWith(`${rel}/`))) return null;
        if (caseInsensitive) {
          if (!exactCase(rel)) return null;
          let lower = REAL_LOWER.get(real);
          if (!lower) { lower = new Set(real.map(name => name.toLowerCase())); REAL_LOWER.set(real, lower); }
          const key = rel.toLowerCase();
          if (lower.has(key) || addedLower.has(key)) return null;
          addedLower.add(key);
        }
        if (next === files) next = files.slice();
        if (paths === real) paths = real.slice();
        positions.push(next.length);
        next.push(withFileGen({ path:rel, size:stat.size, mtime:stat.mtimeMs }, stat)); paths.push(rel); continue;
      }
      const nextGen = fileGenOf(stat);
      if (stat.mtimeMs !== files[i].mtime || stat.size !== files[i].size || files[i].gen !== nextGen) {
        if (next === files) next = files.slice();
        positions.push(i);
        next[i] = withFileGen({ path:files[i].path, size:stat.size, mtime:stat.mtimeMs }, stat);
      }
    }
    if (next === files && !removed.size) return files;
    const listed = removed.size ? next.filter((_, index) => !removed.has(index)) : next;
    REAL_PATHS.set(listed, removed.size ? paths.filter((_, index) => !removed.has(index)) : paths);
    if (!removed.size) {
      rememberRelist(files, listed, positions);
      if (paths !== real) {
        // Move the private lookups after all checks have succeeded. Readers
        // branching from the older array will build their own lookups.
        const lower = REAL_LOWER.get(real);
        REAL_INDEX.delete(real);
        REAL_LOWER.delete(real);
        for (let i = real.length; i < paths.length; i++) {
          at.set(paths[i], i);
          lower?.add(paths[i].toLowerCase());
        }
        REAL_INDEX.set(paths, at);
        if (lower) REAL_LOWER.set(paths, lower);
      }
    }
    if (everyday) EVERYDAY.add(listed);
    return listed;
  }
  // The folder's list as names (layout.js): layout-1 places as today's names, an archived line's things as if they were not archived.
  named(project, out, archiveLines = null) {
    if (this.layoutOf(project) === 1) { for (const f of out) f.path = L.fromV1(f.path); return out; }
    const realNames = REAL_PATHS.get(archiveLines);
    const archived = new Set((archiveLines || out).map((f, i) => /^archive\/lines\/([^/]+)\.md$/.exec(realNames?.[i] || f.path)?.[1]).filter(Boolean));
    if (!archived.size) return out;
    const real = new Set(out.map(f => f.path));
    for (const f of out) {
      if (!f.path.startsWith(`${L.ARCHIVE}/`)) continue;
      const name = f.path.slice(L.ARCHIVE.length + 1), slug = L.ownerOf(name);
      if (slug && archived.has(slug) && !L.SHARED_FILES.has(slug) && !real.has(name)) f.path = name;
    }
    return out;
  }
};
