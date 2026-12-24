"use strict";
// Listing the files of a project a slice at a time.
const fs = require("node:fs");
const path = require("node:path");
const L = require("../layout.js");
const { failure } = require("../../../packages/platform/failure.js");
const { ARCHIVE_ORDER, BESIDE_OWNER, BUNDLE, EVERYDAY, EVERYDAY_FROM, FOLDER_SHARE, HIDDEN, OMITTED_OUTPUTS, REAL_PATHS, besideFile, besideFolder, leftOut, rootOrder, withFileGen } = require("./names.js");

module.exports = class Walking {
  // The lines are read first, then their files, then whatever else is in the folder, so nothing put beside them
  // (a program an agent installed held 7,650 files) can use up the count before the lines are reached.
  // In files/ each Line's folder gets its share first: one research folder of 3,399 logs hid every Line's files after it (PE-549).
  walk(project, { limit = this.maxEntries, strict = false, ratingOnly = false, holdFileStat = null, everyday = false } = {}) {
    const root = project.docsPath, out = [], seen = new Set();
    if (strict) {
      let stat;
      try { stat = fs.statSync(root); }
      catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
        throw error;
      }
      if (!stat.isDirectory()) throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
    } else if (!fs.existsSync(root)) throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
    const visit = (dir, rel, cap = limit) => {
      if (out.length >= cap) { if (strict) throw failure("SCAN_TRUNCATED", "Project folder exceeded scan limit."); return; }
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes:true }); } catch (error) { if (strict) throw error; return; }
      if (!rel) entries.sort((a, b) => rootOrder(a) - rootOrder(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      // In archive/ keep Line and Work records ahead of attachments too.
      else if (rel === L.ARCHIVE) entries.sort((a, b) => (ARCHIVE_ORDER[a.name] ?? 3) - (ARCHIVE_ORDER[b.name] ?? 3));
      entries = entries.filter(entry => !(HIDDEN.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".history") || entry.isSymbolicLink() || entry.name.endsWith(".tmp")));
      // A Mac program is one thing to open, not thousands of files of the project.
      const into = entry => entry.isDirectory() && !BUNDLE.test(entry.name) && !(everyday && besideFolder(rel ? `${rel}/${entry.name}` : entry.name));
      if ((!strict || limit < Infinity) && (rel === L.FILES || rel === `${L.ARCHIVE}/${L.FILES}`)) for (const entry of entries) if (into(entry)) visit(path.join(dir, entry.name), `${rel}/${entry.name}`, Math.min(cap, out.length + FOLDER_SHARE));
      for (const entry of entries) {
        const full = path.join(dir, entry.name), next = rel ? `${rel}/${entry.name}` : entry.name;
        if (first.includes(next) || seen.has(next)) continue;
        if (into(entry)) { if (!ratingOnly) visit(full, next, cap); }
        else if (entry.isFile()) {
          if (out.length >= cap) { if (strict) throw failure("SCAN_TRUNCATED", "Project folder exceeded scan limit."); return; }
          try { const stat = fs.statSync(full); out.push(withFileGen({ path:next, size:stat.size, mtime:stat.mtimeMs }, stat)); seen.add(next); }
          catch (error) {
            if (holdFileStat?.(error)) { out.push({ path:next, size:null, mtime:0, skipped:"unreadable" }); seen.add(next); }
            else if (strict) throw error;
          }
        }
      }
    };
    // Every Line, then its Works, before attachments, archived ones too. Active
    // Lines can link archived Works. Omitting those at the count loses their
    // review state in Cloud: sync mistakes the omitted record for a deletion.
    // Rating-only strict scans inspect only Line folders (lines/ + archive/lines/, or topics/ in layout 1) so
    // unrelated attachments in files/ can never consume the entry cap or fail a ratings upload (PE-817).
    const seeds = ratingOnly
      ? (this.layoutOf(project, { strict }) === 1 ? [L.TOPICS] : [L.LINES, `${L.ARCHIVE}/${L.LINES}`])
      : [L.LINES, `${L.ARCHIVE}/${L.LINES}`, L.WORKS, ...(everyday ? [] : [`${L.ARCHIVE}/${L.WORKS}`])];
    const first = seeds.filter(rel => {
      try { return fs.lstatSync(path.join(root, rel)).isDirectory(); }
      catch (error) { if (strict && error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error; return false; }
    });
    for (const rel of first) visit(path.join(root, rel), rel);
    if (!ratingOnly) visit(root, "");
    const real = out.map(f => f.path), listed = this.named(project, out);
    REAL_PATHS.set(listed, real);
    if (everyday) EVERYDAY.add(listed);
    return listed;
  }
  // Count files that everydayWalk leaves out (BESIDE), stopping as soon as `need` are found (no statSync).
  besideCountAtLeast(project, need) {
    if (need <= 0) return true;
    const root = project.docsPath;
    let count = 0;
    const countDir = dir => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes:true }); } catch { return false; }
      for (const entry of entries) {
        if (HIDDEN.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".history") || entry.isSymbolicLink() || entry.name.endsWith(".tmp")) continue;
        if (entry.isDirectory()) {
          if (!BUNDLE.test(entry.name) && countDir(path.join(dir, entry.name))) return true;
        } else if (entry.isFile() && ++count >= need) return true;
      }
      return false;
    };
    if (countDir(path.join(root, ".history"))) return true;
    if (countDir(path.join(root, L.ARCHIVE, L.WORKS))) return true;
    for (const filesRoot of [path.join(root, L.FILES), path.join(root, L.ARCHIVE, L.FILES)]) {
      let lineDirs;
      try { lineDirs = fs.readdirSync(filesRoot, { withFileTypes:true }); } catch { continue; }
      for (const lineDir of lineDirs) {
        if (!lineDir.isDirectory() || lineDir.isSymbolicLink() || HIDDEN.has(lineDir.name) || lineDir.name.startsWith(".") || BUNDLE.test(lineDir.name)) continue;
        const linePath = path.join(filesRoot, lineDir.name);
        let children;
        try { children = fs.readdirSync(linePath, { withFileTypes:true }); } catch { continue; }
        for (const child of children) {
          if (child.isDirectory() && !child.isSymbolicLink() && !HIDDEN.has(child.name) && !child.name.startsWith(".") && !BUNDLE.test(child.name)) {
            if (countDir(path.join(linePath, child.name))) return true;
          }
        }
      }
    }
    return false;
  }
  // The list a project's pages are made from all day. A small folder's is every file, as walk() gives it. A big one's leaves out
  // what is beside the everyday list (BESIDE), about half of a folder of 19,000 files: every look at the project hashes, sorts and
  // classifies each file listed, though no page but Canvases & files shows those. walk() still gives every file to whoever asks.
  everydayWalk(project) {
    if (this.maxEntries <= EVERYDAY_FROM || this.layoutOf(project) !== 2) return this.walk(project);
    const ev = this.walk(project, { everyday:true });
    if (ev.length > EVERYDAY_FROM || this.besideCountAtLeast(project, EVERYDAY_FROM + 1 - ev.length)) {
      (this.besideWalked ||= new Map()).set(project.id, this.besideWalks(project) + 1);
      return ev;
    }
    return this.walk(project);
  }
  async everydayWalkAsync(project) {
    if (this.maxEntries <= EVERYDAY_FROM || this.layoutOf(project) !== 2) return this.walkAsync(project);
    const ev = await this.walkAsync(project, { everyday:true });
    if (ev.length > EVERYDAY_FROM || this.besideCountAtLeast(project, EVERYDAY_FROM + 1 - ev.length)) {
      (this.besideWalked ||= new Map()).set(project.id, this.besideWalks(project) + 1);
      return ev;
    }
    return this.walkAsync(project);
  }
  isEveryday(files) { return EVERYDAY.has(files); }
  // Of a list of every file, the part the everyday list holds, or null when the list does not say what each file is called in the folder.
  everydayOf(files) {
    const real = REAL_PATHS.get(files);
    return real ? files.filter((_, i) => !besideFile(real[i])) : null;
  }
  // How often something beside the everyday list changed under a Line's folders, as far as the watcher said: the Line is made again
  // then, as it was when those files were listed (service.js keptLines), and its folder is read again when it is opened.
  // How often the everyday list was walked: what changed beside it meanwhile was named by nobody.
  besideWalks(project) { return this.besideWalked?.get(project.id) || 0; }
  besideCount(project, slug) { return this.besideCounts?.get(`${project.id}/${slug}`) || 0; }
  besideFilesGeneration(project) { return this.besideFileVersions?.get(project.id) || 0; }
  markBesideFile(project, rel) {
    if (/^(?:archive\/)?(?:files|docs)\//.test(rel)) {
      (this.besideFileVersions ||= new Map()).set(project.id, this.besideFilesGeneration(project) + 1);
      this.onBesideFile?.(project, rel);
    }
  }
  besideChanged(project, rel, reported = false) {
    if (!reported) this.markBesideFile(project, rel);
    const slug = BESIDE_OWNER.exec(rel)?.[1];
    if (slug) {
      const key = `${project.id}/${slug}`, counts = (this.besideCounts ||= new Map());
      counts.set(key, (counts.get(key) || 0) + 1);
      this.besideGeneration++;
    }
    if (rel.startsWith(`${L.FILES}/`)) { const named = (this.besideNamed ||= new Map()), set = named.get(project.id) || new Set(); if (set.size < 500) set.add(rel); named.set(project.id, set); }
  }
  // The files in a Line's folders the watcher named since this was last asked: a Canvas drawn there still gets its picture (service.js watchProject).
  besideNamedTaken(project) {
    const set = this.besideNamed?.get(project.id);
    if (!set?.size) return [];
    this.besideNamed.delete(project.id);
    return [...set];
  }
  // What is in a Line's own folders that the everyday list leaves out, by today's names: the folders inside files/<line>/, and all of
  // an archived Line's Works. Read when the Line is opened. `most`: a folder of thousands of logs is one chip on the page, so its
  // count is enough once the list is this long.
  besideFilesOf(project, slug, most = 1500, { includeDirect = false } = {}) {
    const found = [];
    const visit = (dir, name, deep) => {
      let items;
      try { items = fs.readdirSync(dir, { withFileTypes:true }); } catch { return; }
      for (const item of items) {
        const rel = `${name}/${item.name}`;
        if (item.isSymbolicLink() || leftOut(item.isDirectory() ? `${rel}/` : rel)) continue;
        if (item.isDirectory()) visit(path.join(dir, item.name), rel, true);
        else if (deep && item.isFile()) {
          if (found.length >= most) { found.push({ path:rel, size:0, mtime:0 }); continue; }
          try { const stat = fs.statSync(path.join(dir, item.name)); found.push({ path:rel, size:stat.size, mtime:stat.mtimeMs }); } catch { /* Gone meanwhile. */ }
        }
      }
    };
    for (const name of [L.filesDir(slug), L.worksDir(slug)]) {
      try {
        const real = this.place(project, name);
        if (!includeDirect && name === L.worksDir(slug) && real === name) continue;
        const root = this.resolve(project, real, { raw:true });
        if (!fs.lstatSync(root, { throwIfNoEntry:false })?.isDirectory()) continue;
        visit(root, name, includeDirect || name === L.worksDir(slug));
      } catch { /* That folder may not exist, or may have moved. */ }
    }
    return found;
  }
  // Cooperative yielding version of walk() for async background inventories (Cloud sync and HTTP state reads), so walking a 20,000-file project
  // never blocks HTTP requests or UI polls on the main event loop.
  async walkShelfFilesAsync(project, { yieldEveryMs = 5, listed = null, everydayFiles = null } = {}) {
    if (listed) return listed.filter(f => /^(?:files|docs|archive\/files)\//.test(f.path) || /^[^/]+\.penecho\.json$/.test(f.path));
    // The everyday walk already visited every Line folder. Only its
    // skipped subdirectories can add cards. A relist may invalidate this hint.
    const roots = OMITTED_OUTPUTS.get(everydayFiles);
    if (roots?.size === 0) return [];
    const files = await this.walkAsync(project, { shelfOnly:true, yieldEveryMs, roots, archiveLines:everydayFiles });
    return everydayFiles ? files.filter(f => /^(?:archive\/)?files\/[^/]+\/[^/]+\//.test(f.path)) : files;
  }
  async walkAsync(project, { limit = this.maxEntries, strict = false, ratingOnly = false, holdFileStat = null, everyday = false, shelfOnly = false, yieldEveryMs = 5, roots = null, archiveLines = null } = {}) {
    const omitted = everyday ? new Set() : null;
    const root = project.docsPath, out = [], seen = new Set();
    if (strict) {
      let stat;
      try { stat = fs.statSync(root); }
      catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
        throw error;
      }
      if (!stat.isDirectory()) throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
    } else if (!fs.existsSync(root)) throw failure("FOLDER_MISSING", `PenEcho cannot find this project's docs folder at ${root}.`, 410);
    let ops = 0, lastYield = Date.now();
    const maybeYield = async () => {
      if (++ops < 150 && Date.now() - lastYield < yieldEveryMs) return;
      ops = 0;
      await new Promise(resolve => setImmediate(resolve));
      lastYield = Date.now();
    };
    const visit = async (dir, rel, cap = limit) => {
      if (out.length >= cap) { if (strict) throw failure("SCAN_TRUNCATED", "Project folder exceeded scan limit."); return; }
      let entries;
      try {
        entries = !rel || rel === L.LINES || rel === L.FILES || rel === L.WORKS || limit === Infinity
          ? await fs.promises.readdir(dir, { withFileTypes:true }) : fs.readdirSync(dir, { withFileTypes:true });
      } catch (error) { if (strict) throw error; return; }
      if (!rel) entries.sort((a, b) => rootOrder(a) - rootOrder(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      else if (rel === L.ARCHIVE) entries.sort((a, b) => (ARCHIVE_ORDER[a.name] ?? 3) - (ARCHIVE_ORDER[b.name] ?? 3));
      entries = entries.filter(entry => !(HIDDEN.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".history") || entry.isSymbolicLink() || entry.name.endsWith(".tmp")));
      if (shelfOnly && !rel) entries = entries.filter(e => e.isDirectory()
        ? [L.FILES, "docs", L.ARCHIVE].includes(e.name) : e.name.endsWith(".penecho.json"));
      if (shelfOnly && rel === L.ARCHIVE) entries = entries.filter(e => e.name === L.FILES);
      if (everyday && /^(?:archive\/)?files\/[^/]+$/.test(rel)) {
        for (const e of entries) if (e.isDirectory() && !BUNDLE.test(e.name)) omitted.add(rel + "/" + e.name);
      }
      const into = entry => entry.isDirectory() && !BUNDLE.test(entry.name) && !(everyday && besideFolder(rel ? `${rel}/${entry.name}` : entry.name));
      if (!shelfOnly && (!strict || limit < Infinity) && (rel === L.FILES || rel === `${L.ARCHIVE}/${L.FILES}`)) {
        for (const entry of entries) if (into(entry)) {
          const name = rel + "/" + entry.name, share = Math.min(cap, out.length + FOLDER_SHARE);
          await visit(path.join(dir, entry.name), name, share);
          if (out.length < share) seen.add(name);
          await maybeYield();
        }
      }
      for (const entry of entries) {
        await maybeYield();
        const full = path.join(dir, entry.name), next = rel ? `${rel}/${entry.name}` : entry.name;
        if (first.includes(next) || seen.has(next)) continue;
        if (into(entry)) { if (!ratingOnly) await visit(full, next, cap); }
        else if (entry.isFile()) {
          if (out.length >= cap) { if (strict) throw failure("SCAN_TRUNCATED", "Project folder exceeded scan limit."); return; }
          try { const stat = fs.statSync(full); out.push(withFileGen({ path:next, size:stat.size, mtime:stat.mtimeMs }, stat)); seen.add(next); }
          catch (error) {
            if (holdFileStat?.(error)) { out.push({ path:next, size:null, mtime:0, skipped:"unreadable" }); seen.add(next); }
            else if (strict) throw error;
          }
        }
      }
    };
    const seeds = shelfOnly ? [] : ratingOnly
      ? (this.layoutOf(project, { strict }) === 1 ? [L.TOPICS] : [L.LINES, `${L.ARCHIVE}/${L.LINES}`])
      : [L.LINES, `${L.ARCHIVE}/${L.LINES}`, L.WORKS, ...(everyday ? [] : [`${L.ARCHIVE}/${L.WORKS}`])];
    const first = seeds.filter(rel => {
      try { return fs.lstatSync(path.join(root, rel)).isDirectory(); }
      catch (error) { if (strict && error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error; return false; }
    });
    for (const rel of first) await visit(path.join(root, rel), rel);
    if (roots) {
      const checked = new Set();
      for (const rel of roots) {
        // Recheck ancestors so a directory swapped for a symlink cannot
        // redirect the targeted walk outside the project.
        let dir = root, safe = true;
        for (const part of rel.split("/")) {
          dir = path.join(dir, part);
          if (checked.has(dir)) continue;
          try { if (!fs.lstatSync(dir).isDirectory()) { safe = false; break; } }
          catch { safe = false; break; }
          checked.add(dir);
        }
        if (safe) await visit(dir, rel);
        await maybeYield();
      }
    } else if (!ratingOnly) await visit(root, "");
    const real = out.map(f => f.path), listed = this.named(project, out, archiveLines);
    REAL_PATHS.set(listed, real);
    if (everyday) {
      EVERYDAY.add(listed);
      if (out.length < limit) OMITTED_OUTPUTS.set(listed, omitted);
    }
    return listed;
  }
};
