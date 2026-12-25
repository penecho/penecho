"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

// Whether anything in a project's folder may have changed, without reading the folder each time a page asks (S1).
// Two signs, both in the key: a count the folder's watcher moves on every change it reports, and the folder's own list of files
// (path, time, size), taken again once it is older than the caller allows. The watcher makes a change show at once; the list
// is there for whatever a watcher misses (a folder it cannot watch, Linux, a drive that reports nothing), so nothing waits longer
// than the age the caller gives, which is how long an answer could be given again before.
// While the watcher works the list is that backup alone, so it is taken again only every WATCHED_MS, and at once after a change the
// watcher reports: a page asking every 2 s no longer lists a big folder each time (PE-549).
// The count in the key is the epoch of the last look that found something new: a notification whose named files are, once looked at,
// the very list already held (a watcher's late report of what PenEcho wrote a moment ago, a file touched without a change) leaves
// the key where it was, so a project's state, kept for that key, is not made again for it. Whatever else a state is made from that
// the list does not hold (`side`: what is changed beside the everyday list, store.js besideChanged), and every look that was a walk,
// moves the epoch as before: only a refresh of the named files that came back as the same list, with `side` unmoved, is news of nothing.
const WATCHES = process.platform === "darwin" || process.platform === "win32";
const MOST_FOLDERS = 200, WATCHED_MS = 5 * 60000, MOST_NAMED = 500, MOST_CHANGED = 20000;
// Which files changed since a reader last looked at them (`mark`, `still`), so a reader can trust what it read while the watcher says nothing
// about the file or a folder it is in. Every change any watcher reports, or PenEcho makes, takes the next number. Names are kept as the folder
// spells them with "/", and in one case on a Mac and Windows, where a name in another case is the same file.
let changes = 0;
const FOLDED = process.platform === "darwin" || process.platform === "win32";
// The same few thousand names are asked about again and again (`still` for every file known), so each is worked out once.
const KNOWN_NAMES = 50000, changeNames = new Map();
const changeName = name => {
  const given = String(name);
  let hit = changeNames.get(given);
  if (hit === undefined) {
    const rel = given.split(path.sep).join("/");
    if (changeNames.size >= KNOWN_NAMES) changeNames.clear();
    changeNames.set(given, hit = FOLDED ? rel.normalize("NFC").toLowerCase() : rel);
  }
  return hit;
};

// `ignore(name)`: a name the caller never lists (PenEcho's own .penecho folder, .git). A change there moves nothing: import locks made
// and removed there every 3 s gave every project a new key each time, so each page look made the whole state again.
// A folder can have a second list beside its own (`slot`): every file of a big folder, for the page that shows them, while the pages
// that are open all day keep a shorter one (store.js everydayWalk). One watcher serves both; each is brought up to date when it is asked for.
const listOf = () => ({ list:"", epoch:0, walkGen:0, listedAt:0, walkedAt:0, listedCount:-1, files:null, named:new Set(), unnamed:false, scoped:null, walking:null, touchGen:0 });
function createFolderWatch({ watch = fs.watch, enabled = WATCHES, now = Date.now, watchedMs = WATCHED_MS, ignore = null, onChange = null, onExternal = null } = {}) {
  const folders = new Map();
  // An atomic write can reach the watcher well after a poll consumed its
  // named change. Nested outputs have no everyday stat to reconcile against.
  function outputStamp(folder, name) {
    try {
      const s = fs.lstatSync(path.join(folder, name), { bigint:true });
      if (s.isFile()) return [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join(":");
    } catch { /* Missing or inaccessible paths must invalidate normally. */ }
  }
  const listsOf = entry => (entry.more.size ? [entry, ...entry.more.values()] : [entry]);
  function closeOne(entry) { try { entry.watcher?.close(); } catch { /* Already closed. */ } entry.watcher = null; entry.watching = false; }
  function entryOf(folder) {
    let entry = folders.get(folder);
    if (entry) return entry;
    if (folders.size >= MOST_FOLDERS) { for (const old of folders.values()) closeOne(old); folders.clear(); }
    entry = { count:0, watcher:null, watching:false, ...listOf(), more:new Map(), since:++changes, allAt:0, changedAt:new Map() };
    folders.set(folder, entry);
    if (enabled) {
      try {
        // Which files the watcher says changed, so a list can be brought up to date without walking the folder (refresh).
        entry.watcher = watch(folder, { recursive:true, persistent:false }, (type, name) => {
          name = name ? String(name).split(path.sep).join("/") : null;
          if (name && ignore?.(name)) return;
          if (entry.written?.has(name)) {
            if (entry.written.get(name) === outputStamp(folder, name)) return;
            entry.written.delete(name);
          }
          if (!name || !entry.named.has(name)) onChange?.(folder, name);
          entry.count++;
          for (const at of listsOf(entry)) { if (!name || at.named.size >= MOST_NAMED) at.unnamed = true; else at.named.add(String(name)); }
          changed(entry, name ? [name] : null);
          // Publish only after journaling. Synthetic invalidation and store.touch
          // are not outside edits. A consumer may read the new list immediately.
          if (name) onExternal?.(folder, name);
        });
        entry.watching = true;
        // A watcher that fails says so once; from then on the folder's list is all there is.
        entry.watcher.on?.("error", () => { entry.count++; for (const at of listsOf(entry)) at.unnamed = true; changed(entry, null); closeOne(entry); });
      } catch { entry.watching = false; }
    }
    return entry;
  }
  // { key, files }: files is the folder's list when it was taken just now, so the caller need not walk the folder again.
  // `refresh(files, names)` may give the last list again with only the named files looked at once more, or null when only a walk will do
  // (for example, a directory moved). While agents work they change a few files every second; walking a folder of 12,000 files each time
  // took half a second of the server's time for every change (PE-595).
  function hashList(files) {
    const hash = crypto.createHash("sha1");
    for (const f of files) hash.update(`${f.path}\0${f.mtime}\0${f.size}\0${f.gen || ""}\n`);
    return hash.digest("base64");
  }
  // A look that took the list again after the watcher or PenEcho reported something is news unless the named files came back as the
  // very list held and nothing beside it moved (`side` read around the refresh): then the key stays as it was.
  const newsOf = (at, files, prev, before, side) => !(files === prev && Boolean(at.list) && (!side || side() === before));
  function key(folder, walk, maxAgeMs, refresh = null, slot = "", side = null) {
    const entry = entryOf(folder);
    let at = entry;
    if (slot && !(at = entry.more.get(slot))) entry.more.set(slot, at = listOf());
    let files = null;
    const age = entry.watching ? Math.max(maxAgeMs, watchedMs) : maxAgeMs;
    if (at.files && at.listedCount === entry.count && !fs.existsSync(folder)) { at.files = null; at.listedAt = 0; }
    if (!at.listedAt || at.listedCount !== entry.count || now() - at.listedAt >= age) {
      // The walk stays the backup for whatever the watcher missed: at least every `age`, as before.
      // While a walk of this list is in flight (keyAsync) it holds the names the watcher gave before it began, so what the list is now
      // cannot be told from the names left: the folder is walked here, and the walk in flight, older, will not replace it.
      const reported = at.listedCount !== entry.count, names = at.named, quick = refresh && at.files && !at.unnamed && !at.walking && now() - at.walkedAt < age;
      if (quick && at.scoped) for (const name of at.scoped) names.add(name);
      at.scoped = null;
      at.named = new Set(); at.unnamed = false;
      const prev = at.files, before = quick && reported && side ? side() : null;
      files = quick ? refresh(prev, names) : null;
      let news = true;
      if (!files) { at.files = null; at.listedAt = 0; files = walk(); at.walkedAt = now(); at.walkGen++; }
      else if (quick && reported) news = newsOf(at, files, prev, before, side);
      const unchanged = files === prev && Boolean(at.list);
      at.files = files;
      if (!unchanged) at.list = hashList(files);
      if (reported && news) at.epoch = entry.count;
      at.listedAt = now();
      at.listedCount = entry.count;
    }
    // `listed`: the list this key stands for, taken now or earlier, for a caller that only needs it to be as fresh as the key.
    return { key:`${at.epoch}:${at.list}`, files, listed:at.files };
  }
  // Cooperative non-blocking variant of key() for HTTP routes: uses the same cache and incremental refresh fast path,
  // and deduplicates concurrent async walks (walkAsync) so large folders never stall the event loop.
  // `round`: a reader that comes while a walk is in flight, or whose own walk was overtaken by changes, takes the list again from the
  // walk's result and the names that came meanwhile, so what it is given is as new as its ask; a few rounds at most, then the
  // next look finishes it (the key then says so).
  async function keyAsync(folder, walkAsync, maxAgeMs, refresh = null, slot = "", side = null) {
    const entry = entryOf(folder);
    let at = entry;
    if (slot && !(at = entry.more.get(slot))) entry.more.set(slot, at = listOf());
    for (let round = 0; ; round++) {
      const age = entry.watching ? Math.max(maxAgeMs, watchedMs) : maxAgeMs;
      if (at.files && at.listedCount === entry.count && !fs.existsSync(folder)) { at.files = null; at.listedAt = 0; }
      if (at.listedAt && at.listedCount === entry.count && now() - at.listedAt < age) {
        return { key:`${at.epoch}:${at.list}`, files:null, listed:at.files };
      }
      const reported = at.listedCount !== entry.count;
      // The names the walk in flight was started for are gone from the list of names, so they cannot be refreshed from: wait for it.
      const quick = refresh && at.files && !at.unnamed && !at.walking && now() - at.walkedAt < age;
      if (quick) {
        const names = at.named;
        if (at.scoped) for (const name of at.scoped) names.add(name);
        at.scoped = null;
        at.named = new Set(); at.unnamed = false;
        const prev = at.files, before = reported && side ? side() : null;
        const refreshed = refresh(prev, names);
        if (refreshed) {
          const unchanged = refreshed === prev && Boolean(at.list);
          const news = !reported || newsOf(at, refreshed, prev, before, side);
          at.files = refreshed;
          if (!unchanged) at.list = hashList(refreshed);
          if (reported && news) at.epoch = entry.count;
          at.listedAt = now();
          at.listedCount = entry.count;
          return { key:`${at.epoch}:${at.list}`, files:refreshed, listed:at.files };
        }
      }
      if (!at.walking) {
        const startCount = entry.count, startGen = at.walkGen, startTouchGen = at.touchGen;
        at.scoped = null;
        at.named = new Set(); at.unnamed = false;
        at.walking = (async () => {
          const walked = await walkAsync();
          const listHash = hashList(walked);
          // Only commit if no newer walk (a synchronous one, while this yielded) was committed meanwhile.
          if (at.walkGen === startGen) {
            at.files = walked;
            at.list = listHash;
            at.listedAt = now();
            at.walkedAt = at.listedAt;
            at.walkGen++;
            // A walk after a report is news whatever it finds: it is the only look that can tell what a name cannot (a moved folder, a link).
            if (reported) at.epoch = startCount;
            at.listedCount = startCount;
            if (at.touchGen !== startTouchGen) at.unnamed = true;
          }
          return walked;
        })().finally(() => { at.walking = null; });
      }
      const walked = await at.walking;
      // Changes that came while it walked are named in the list of names it left: take them at once rather than hand back what they made old.
      if (round < 2 && at.files && at.listedCount !== entry.count) continue;
      const listed = at.files || walked;
      return { key:`${at.epoch}:${at.list}`, files:listed, listed };
    }
  }
  // A change in the folder: with names, each of them; with none, anything in it.
  function changed(entry, names) {
    const at = ++changes;
    entry.lastChange = at;
    // Bounded journal of original spellings for incremental consumers.
    // Overflow or a nameless event requires a fresh snapshot.
    if (!names || names.length > MOST_NAMED) { entry.recent = null; entry.recentSince = at; }
    else {
      const recent = entry.recent ||= new Map();
      for (const name of names) {
        recent.delete(name);
        recent.set(name, at);
        if (recent.size > MOST_NAMED) {
          const oldest = recent.keys().next().value;
          entry.recentSince = recent.get(oldest);
          recent.delete(oldest);
        }
      }
    }
    if (!names || entry.changedAt.size + names.length > MOST_CHANGED) { entry.changedAt.clear(); entry.allAt = at; return; }
    for (const name of names) entry.changedAt.set(changeName(name), at);
  }
  // Where a reader is before it looks at a file: null when no working watcher would tell it the file changed since.
  function mark(folder) { return folders.get(folder)?.watching ? changes : null; }
  function namesSince(folder, at) {
    const entry = folders.get(folder);
    if (!entry?.watching || at == null || at < entry.since || at < entry.allAt || at < entry.recentSince) return null;
    const names = [];
    for (const [rel, when] of entry.recent || []) if (when > at) names.push(rel);
    return names;
  }
  // Whether nothing named, nor any folder it is in, changed since `mark` gave `at`. A folder moved or removed is reported by its own name only.
  function still(folder, names, at) {
    const entry = folders.get(folder);
    if (!entry?.watching || at == null || at < entry.since || at < entry.allAt) return false;
    for (const name of names) {
      for (let rel = changeName(name); rel && rel !== "."; ) {
        if ((entry.changedAt.get(rel) || 0) > at) return false;
        const cut = rel.lastIndexOf("/");
        rel = cut > 0 ? rel.slice(0, cut) : "";
      }
    }
    return true;
  }
  // A change PenEcho made itself: the next look takes the list again.
  // With no folder: every folder (a change through a route that may have written anywhere).
  // With `names`, the files it wrote: the next look brings only those up to date, as for a change the watcher named. An agent's
  // token record written every few seconds walked a folder of 5,000 files for each page's look (PE-692).
  // `routed`: a page's or an agent's call just ran (http.js). What it wrote went through the store, which names each file, and the watcher
  // reports whatever else changed, so a folder the watcher watches keeps its list: every call used to throw it away, and the next look
  // walked the whole folder (a second on a project of 19,000 files), twice for each call. A folder nobody watches is still taken again.
  function touch(folder = null, names = null, { scoped = false, routed = false, written = false, trackTasks = false } = {}) {
    for (const [name, entry] of folders) {
      if (folder && name !== folder) continue;
      if (routed && entry.watching) continue;
      entry.count++;
      changed(entry, folder && names ? names : null);
      if (written && entry.watching && folder && names) for (const rel of names) {
        const normalized = String(rel).split(path.sep).join("/");
        // With a page connected, a delayed event for our own Task must
        // not trigger another read after the page consumed the write.
        if (!/^(?:archive\/)?files\/[^/]+\/[^/]+\//.test(normalized)
          && !(trackTasks && /^(?:archive\/)?lines\/[^/]+\.md$/.test(normalized))) continue;
        const stamp = outputStamp(folder, normalized);
        const recent = entry.written ||= new Map();
        recent.delete(normalized);
        if (recent.size >= MOST_NAMED) recent.delete(recent.keys().next().value);
        if (stamp) recent.set(normalized, stamp);
      }
      if (!written && folder && names) for (const rel of names) {
        const normalized = String(rel).split(path.sep).join("/");
        if (!entry.named.has(normalized) && !ignore?.(normalized)) onChange?.(folder, normalized);
      }
      for (const at of listsOf(entry)) {
        at.listedAt = 0;
        if (scoped && at.files && folder && names) { at.scoped ||= new Set(); for (const name of names) at.scoped.add(name); }
        else if (folder && names && at.files && at.named.size + names.length <= MOST_NAMED) { for (const n of names) at.named.add(String(n)); }
        else { at.files = null; at.touchGen++; }
      }
    }
  }
  // A scan can only be reused against the exact list that has consumed all
  // notifications. Unlike mark(), this stamp ignores changes in other projects.
  function cleanStamp(folder, files) {
    const entry = folders.get(folder);
    return entry?.watching && entry.files && (files === undefined || entry.files === files) && entry.listedCount === entry.count && !entry.walking
      ? entry.lastChange || entry.since : null;
  }
  function currentList(folder, slot, maxAgeMs) {
    const entry = folders.get(folder), at = slot === "" ? entry : entry?.more.get(slot);
    if (!at?.files || at.walking || at.listedCount !== entry.count || now() - at.listedAt >= (entry.watching ? Math.max(maxAgeMs, watchedMs) : maxAgeMs)) return null;
    return at.files;
  }
  // Unlike mark(), this also fences explicit writes on polling-only file systems.
  function version(folder) {
    const entry = folders.get(folder);
    return entry?.lastChange || entry?.since || 0;
  }
  function watching(folder) { return Boolean(folders.get(folder)?.watching); }
  function close() { for (const entry of folders.values()) closeOne(entry); folders.clear(); }
  return { key, keyAsync, touch, watching, version, currentList, close, mark, still, namesSince, cleanStamp };
}

module.exports = { createFolderWatch, WATCHES };
