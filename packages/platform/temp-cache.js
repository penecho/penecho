"use strict";
// OS-authorized disposable cache/temp storage for PenEcho intermediate files (such as unpacked PPTX decks).
// Keeps temporary extracted artifacts completely out of user docs folders (no iCloud/OneDrive/Time Machine
// bloat) and out of source repos, while enforcing bounded disk usage via automatic TTL + LRU byte-cap sweeps.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours since last use
const CACHE_MAX_BYTES = 300 * 1024 * 1024; // 300 MB cap per cache bucket
const CACHE_MAX_ENTRIES = 100;
const FRESH_GRACE_MS = 60 * 1000;
const LAST_USED_FILE = ".last-used";

function envLookup(env, name) {
  if (!env || typeof env !== "object") return "";
  if (typeof env[name] === "string" && env[name].trim()) return env[name].trim();
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target && typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function userTmpCacheName({ env = process.env, home = os.homedir() } = {}) {
  try {
    if (typeof process.getuid === "function") return `penecho-cache-${process.getuid()}`;
  } catch { /* Windows has no getuid. */ }
  const identity = envLookup(env, "USERNAME") || envLookup(env, "USER") || home || "user";
  const tag = crypto.createHash("sha1").update(String(identity)).digest("hex").slice(0, 10);
  return `penecho-cache-${tag}`;
}

// Resolve the OS-authorized per-user cache directory for PenEcho:
// - macOS:   ~/Library/Caches/PenEcho (or Electron's app.getPath("cache")/PenEcho — works under Hardened Runtime
//            and App Sandbox, zero TCC prompts, automatically excluded from Time Machine and iCloud)
// - Windows: %LOCALAPPDATA%\PenEcho-Cache (user-owned, zero UAC, non-roaming, outside Documents/Controlled Folder
//            Access, and deliberately separate from Squirrel's %LOCALAPPDATA%\penecho install folder)
// - Linux:   $XDG_CACHE_HOME/penecho (or ~/.cache/penecho)
function resolveCacheDir({
  cacheDir = "",
  stateDir = "",
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  macCacheBase = "",
} = {}) {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const resolveForPlatform = (...parts) => (platform === process.platform ? path.resolve(...parts) : pathApi.resolve(...parts));

  const explicit = String(cacheDir || "").trim();
  if (explicit) return resolveForPlatform(explicit);

  const fromEnv = envLookup(env, "PENECHO_CACHE_DIR");
  if (fromEnv) return resolveForPlatform(fromEnv);

  // Isolate automated test suites inside their temp state directory so tests never touch the host user's cache.
  if (envLookup(env, "NODE_ENV") === "test" && stateDir) {
    return resolveForPlatform(stateDir, "cache");
  }

  if (platform === "darwin") {
    const base = String(macCacheBase || "").trim() || pathApi.join(home, "Library", "Caches");
    return pathApi.join(base, "PenEcho");
  }
  if (platform === "win32") {
    const localAppData = envLookup(env, "LOCALAPPDATA") || pathApi.join(home, "AppData", "Local");
    return pathApi.join(localAppData, "PenEcho-Cache");
  }
  const xdgCache = envLookup(env, "XDG_CACHE_HOME") || pathApi.join(home, ".cache");
  return pathApi.join(xdgCache, "penecho");
}

function probeWritableDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const probe = path.join(dir, `.penecho-write-probe-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
  } finally {
    try { fs.unlinkSync(probe); } catch { /* Already cleaned up. */ }
  }
  return dir;
}

// Verify real write authorization on the resolved OS cache folder; if a locked-down environment blocks it,
// gracefully fall back to <stateDir>/cache and finally a per-user folder under os.tmpdir().
function ensureWritableCacheDir(options = {}) {
  const primary = resolveCacheDir(options);
  const candidates = [primary];
  if (options.stateDir) {
    candidates.push(path.join(path.resolve(options.stateDir), "cache"));
  }
  const tmpBase = options.tmpdir || os.tmpdir();
  candidates.push(path.join(tmpBase, userTmpCacheName(options)));

  const seen = new Set();
  let lastError = null;
  for (const candidate of candidates) {
    const normalized = path.resolve(candidate);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    try {
      return probeWritableDir(normalized);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Unable to initialize a writable PenEcho cache directory.");
}

function unpackedBucketDir(kind = "pptx", options = {}) {
  const safeKind = String(kind || "pptx").replace(/[^a-z0-9_-]+/gi, "") || "pptx";
  const root = options.writable ? ensureWritableCacheDir(options) : resolveCacheDir(options);
  const bucket = path.join(root, "unpacked", safeKind);
  if (options.writable) fs.mkdirSync(bucket, { recursive: true, mode: 0o700 });
  return bucket;
}

function touchCacheEntry(entryDir, now = Date.now()) {
  if (!entryDir) return;
  try {
    const marker = path.join(entryDir, LAST_USED_FILE);
    const when = new Date(now);
    try {
      fs.utimesSync(marker, when, when);
    } catch {
      fs.writeFileSync(marker, "", { mode: 0o600 });
      try { fs.utimesSync(marker, when, when); } catch { /* Best effort. */ }
    }
  } catch { /* Best-effort LRU timestamp update. */ }
}

function entryLastUsedMs(entryDir, dirStat) {
  // When .last-used exists, it is the authoritative LRU timestamp (creating/updating it bumps dirStat.mtimeMs).
  try {
    const markerStat = fs.lstatSync(path.join(entryDir, LAST_USED_FILE));
    if (!markerStat.isSymbolicLink()) return markerStat.mtimeMs;
  } catch { /* Fall back to deck.json / directory mtime. */ }
  let latest = dirStat?.mtimeMs || 0;
  try {
    const deckStat = fs.lstatSync(path.join(entryDir, "deck.json"));
    if (!deckStat.isSymbolicLink() && deckStat.mtimeMs > latest) latest = deckStat.mtimeMs;
  } catch { /* File may not exist. */ }
  return latest;
}

function measureDirBytes(dir, depth = 0) {
  if (depth > 8) return 0;
  let total = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += measureDirBytes(full, depth + 1);
    } else if (entry.isFile()) {
      try { total += fs.lstatSync(full).size; } catch { /* Concurrent delete. */ }
    }
  }
  return total;
}

// Reclaim stale or over-budget entries in a cache bucket (default: 24 h TTL + 300 MB LRU cap).
// Never follows symlinks and never evicts entries listed in keepNames.
function sweepCacheBucket(bucketDir, {
  maxAgeMs = CACHE_TTL_MS,
  maxBytes = CACHE_MAX_BYTES,
  maxEntries = CACHE_MAX_ENTRIES,
  freshGraceMs = FRESH_GRACE_MS,
  keepNames = null,
  now = Date.now(),
} = {}) {
  const result = { removed: [], kept: 0, keptBytes: 0 };
  if (!bucketDir) return result;
  let dirents;
  try { dirents = fs.readdirSync(bucketDir, { withFileTypes: true }); }
  catch (error) { if (error?.code === "ENOENT") return result; return result; }

  const keepSet = keepNames instanceof Set ? keepNames : new Set(Array.isArray(keepNames) ? keepNames : []);
  const pinned = [];
  const candidates = [];

  for (const entry of dirents) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(bucketDir, entry.name);
    let st;
    try { st = fs.lstatSync(full); } catch { continue; }
    if (st.isSymbolicLink()) continue;

    const lastUsedMs = st.isDirectory() ? entryLastUsedMs(full, st) : st.mtimeMs;
    const size = st.isDirectory() ? measureDirBytes(full) : st.size;
    const isPinned = keepSet.has(entry.name);

    if (!isPinned && maxAgeMs >= 0 && now - lastUsedMs > maxAgeMs) {
      try {
        fs.rmSync(full, { recursive: true, force: true });
        result.removed.push(entry.name);
      } catch { /* Concurrent prune or open handle. */ }
      continue;
    }

    const row = { name: entry.name, full, lastUsedMs, size, fresh: now - lastUsedMs < freshGraceMs };
    if (isPinned) pinned.push(row);
    else candidates.push(row);
  }

  for (const row of pinned) {
    result.kept += 1;
    result.keptBytes += row.size;
  }

  candidates.sort((a, b) => b.lastUsedMs - a.lastUsedMs);
  for (const row of candidates) {
    const overSoft = result.kept >= maxEntries || result.keptBytes + row.size > maxBytes;
    const overHard = result.keptBytes + row.size > maxBytes * 2;
    if (overHard || (overSoft && !row.fresh)) {
      try {
        fs.rmSync(row.full, { recursive: true, force: true });
        result.removed.push(row.name);
      } catch { /* Concurrent prune or open handle. */ }
      continue;
    }
    result.kept += 1;
    result.keptBytes += row.size;
  }

  return result;
}

module.exports = {
  CACHE_TTL_MS,
  CACHE_MAX_BYTES,
  CACHE_MAX_ENTRIES,
  LAST_USED_FILE,
  resolveCacheDir,
  ensureWritableCacheDir,
  unpackedBucketDir,
  touchCacheEntry,
  sweepCacheBucket,
};
