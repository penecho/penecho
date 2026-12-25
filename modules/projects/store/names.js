"use strict";
// What a project may be called, how much it may hold, and what its folder list leaves out.
const os = require("node:os");
const path = require("node:path");
const L = require("../layout.js");

// MAX_ENTRIES: the most files the folder's list holds. Taking it is a stat per file (about 15 ms for each 1,000), and while the
// folder's watcher works it is taken only every 5 min (folder-watch.js) with incremental relisted() updates, so the count can be high.
const MAX_TEXT = 4 * 1024 * 1024, MAX_ENTRIES = 60000, FOLDER_SHARE = 200, HISTORY_KEEP = 20;
const HIDDEN = new Set([".git", "node_modules", ".obsidian", ".trash", ".DS_Store", ".penecho"]);
const COLORS = ["#4f46e5", "#a8502a", "#277a4c", "#3457c9", "#7a5bb5", "#2b303a", "#9a5b12", "#b4232c"];
const FILE_NAME = /^[^/\\\0]{1,160}$/;
const MY_CANVASES = "My Canvases", MY_CANVASES_ID = "my-canvases";
const QUICK_LINES = "Quick Tasks", QUICK_LINES_ID = "quick-lines";
const BUNDLE = /\.(app|framework|bundle|plugin|kext|xcframework)$/i;
// What each walked list's entries are called in the folder (named() gives archived ones other names), and where each is in it (relisted).
const OMITTED_OUTPUTS = new WeakMap();
const REAL_PATHS = new WeakMap(), REAL_INDEX = new WeakMap(), REAL_LOWER = new WeakMap();
// Lines and their Works first, then the Topics and the files, so nothing else in the folder uses up the count first. Layout 1 kept Lines in topics.
// The few files at the top (MEMORY.md, understanding.md) come before files/, which can hold thousands.
const ROOT_ORDER = { lines:0, works:1, topics:2, files:4 }, ARCHIVE_ORDER = { lines:0, works:1, files:2 };
const rootOrder = entry => (entry.name in ROOT_ORDER ? ROOT_ORDER[entry.name] : !entry.isDirectory() ? 3 : entry.name === L.ARCHIVE ? 6 : entry.name === ".history" ? 7 : 5);
// A name in the folder that walk() never lists: hidden folders (.penecho, .git, .trash), temporary files, what is inside a Mac program.
// The everyday list (everydayWalk) of a big folder leaves out what no page reads until it is asked for: the old versions in .history,
// an archived Line's Works, and what is inside a folder of a Line's folder (an agent's runs, a built site, a research folder of
// thousands of logs). A file a Line links is still found by its link (service.js LINKED), and the whole list is one walk away.
// Names are the folder's own: a file is beside the list by its name, a folder when a file in it would be.
const EVERYDAY = new WeakSet(), EVERYDAY_FROM = 2000;
// Beyond a small batch, taking the inventory once is cheaper than validating each path independently.
const MAX_RELIST_NAMES = 256;
const BESIDE = new RegExp(`^(?:\\.history/|${L.ARCHIVE}/${L.WORKS}/|(?:${L.ARCHIVE}/)?${L.FILES}/[^/]+/[^/]+/)`);
const besideFile = rel => BESIDE.test(rel), besideFolder = rel => BESIDE.test(`${rel}/`);
const BESIDE_OWNER = new RegExp(`^(?:${L.ARCHIVE}/)?(?:${L.FILES}|${L.WORKS})/([^/]+)/`);
function leftOut(rel) {
  const parts = String(rel).split(/[\\/]/);
  return parts.some((part, i) => HIDDEN.has(part) || (part.startsWith(".") && part !== ".history") || part.endsWith(".tmp") || (i < parts.length - 1 && BUNDLE.test(part)));
}
// Programs an agent installs for the work go here, beside every project and in none of them, so one copy serves them all.
// On a Mac that is a folder in your own Applications, where Spotlight and Launchpad find them.
function toolsFolder({ home = os.homedir(), platform = process.platform, env = process.env } = {}) {
  if (env.PENECHO_TOOLS_DIR) return env.PENECHO_TOOLS_DIR;
  return platform === "darwin" ? path.join(home, "Applications", "PenEcho Tools") : path.join(home, ".penecho", "tools");
}
function fileGenOf(stat) {
  return `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`;
}
function withFileGen(entry, stat) {
  Object.defineProperty(entry, "gen", { value:fileGenOf(stat), configurable:true });
  return entry;
}
function safeName(name, fallback = "file") {
  const clean = String(name || "").replace(/[\\/\0]/g, "-").replace(/^\.+/, "").trim().slice(0, 140);
  return clean || fallback;
}
// Where a file is, for a reader that only reads (`trust`): a name looked up less than TRUST_MS ago, about which the folder's watcher has said
// nothing since, neither of it nor of a folder it is in nor of the Line that decides whether it is in archive/ (folder-watch.js `mark`, `still`),
// is not looked up again. The file itself is still looked at, with one lstat, so its text is never older than the file, even in the moment
// before the watcher reports a change; a link put in its place is another file. The 3-second look and every page's state looked each Line
// and Work file up four or five times over: about 15,000 file checks a second on the PenEcho folder. Where nothing watches the folder (Linux,
// a drive that reports nothing) every name is looked up as before. TRUST_MS (5 min) is the folder list's backstop.
const TRUST_MS = 5 * 60000, MOST_KNOWN = 50000;
function clip(value, max = 4000) { return String(value ?? "").slice(0, max); }
// A folder as people write it on this computer: ~ inside the home folder on macOS and Linux,
// the whole path on Windows, where nobody writes ~.
function shortFolder(folder, { home = os.homedir(), platform = process.platform } = {}) {
  return platform !== "win32" && home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder;
}
// Where a new project goes before there is any project to go beside.
function defaultBase({ home = os.homedir(), platform = process.platform } = {}) {
  return shortFolder((platform === "win32" ? path.win32 : path.posix).join(home, "Documents", "PenEcho"), { home, platform });
}

module.exports = { MAX_TEXT, HIDDEN, COLORS, FILE_NAME, MY_CANVASES, QUICK_LINES, BUNDLE, OMITTED_OUTPUTS, REAL_PATHS, rootOrder, EVERYDAY, MAX_RELIST_NAMES, BESIDE, besideFile, BESIDE_OWNER, leftOut, toolsFolder, fileGenOf, withFileGen, safeName, clip, shortFolder, defaultBase, TRUST_MS, MAX_ENTRIES, FOLDER_SHARE, HISTORY_KEEP, MY_CANVASES_ID, QUICK_LINES_ID, REAL_INDEX, REAL_LOWER, ARCHIVE_ORDER, EVERYDAY_FROM, besideFolder, MOST_KNOWN };
