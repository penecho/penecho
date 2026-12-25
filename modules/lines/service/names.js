"use strict";
// Names of folders and files, and the times and sizes the parts of the service share.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const WorkPricing = require("../../../packages/shared/work-pricing.js");
const { writeAtomic, clip, shortFolder } = require("../../projects/store.js");
const Memory = require("../../projects/memory.js");
const { bundleInfo } = require("../../projects/canvas-file.js");
const LegacyFlags = require("../../projects/legacy-flags.js");
const Activity = require("../../agents/activity.js");

const { concreteModel } = WorkPricing;
// One version of a file: another write, rename or copy over it gives another.
const fileVersion = stat => `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`;
// The Personal agent is paused (legacy-flags.js personalAgent:false): personal.js is not even loaded then, so every use of Personal
// below sits behind this.personal (null while paused) or Personal being null.
const Personal = LegacyFlags.personalAgent === true ? require("../../personal/personal.js") : null;
// A run log bigger than this is not read back for token usage: reading it would cost more than the numbers are worth.
const BACKFILL_MAX_BYTES = 64 * 1024 * 1024;
// Version 2 also reads back what each Work read; version 3 reads OpenCode, dsh, Antigravity and Kimi too; version 4 mends Claude totals cut to one turn;
// version 5 finds the files that commands read after a "cd"; version 6 upgrades Antigravity ACP records from turn-aggregate usage to per-step transcript usage.
// A log read by an earlier version is read once more.
const BACKFILL_VERSION = 6;
// How long a running agent has to take words into its turn. Without an answer by then they wait for the next Work, as before.
const STEER_MS = 10000;
// Git logs a branch's making to the second, so a branch made just as the work began still counts.
const CLOCK_SLACK_MS = 5000;
// A conversation an agent begins counts as a run's when it began at most this long before the run did (claimUnnamed), and only this much of its first Ask is compared.
const UNNAMED_SLACK_MS = 5000, PROMPT_HEAD = 2000;
// A run on a line of a project kept in Cloud says it is still working this often; Cloud forgets a hold silent for two minutes.
const LINE_BEAT_MS = 30000;
const LEFT_WORKING_MS = 60000;
// A Canvas page counts as open in front while it looked for new drawings this recently; a view request waits this long for its picture.
const VIEW_OPEN_MS = 15000, VIEW_WAIT_MS = 12000;
// Notes, drawings and greyed-out Works you removed, kept so they can come back.
const REMOVED = ".trash/removed";
// An earlier MEMORY.md in .history, as PenEcho and the memory command name it.
const MEMORY_VERSION = /^[\w-]+__MEMORY\.md$/;
// The line that builds a project's Topics says so in its front matter.
const BUILD_TOPICS = "build-topics";
// Topics put aside by a rebuild or a Recover, one folder for each time.
const TOPICS_HISTORY = ".penecho/topics-history", TOPICS_VERSION = /^\d{4}-\d\d-\d\dT[\w-]+Z$/;
// A folder that could not be moved to today's layout is tried again after this long.
const LAYOUT_RETRY_MS = 60 * 1000;
// The pages on a Line's Canvases, newest first.
function shownPages(docsPath, slug) {
  const rel = L.filesDir(slug), dir = path.join(docsPath, rel);
  const at = name => { try { return fs.statSync(path.join(dir, name)).mtimeMs; } catch { return 0; } };
  let names = []; try { names = fs.readdirSync(dir).filter(n => n.endsWith(".explorer.html")); } catch { /* No files yet. */ }
  return names.map(n => [at(n), `${rel}/${n}`]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
}
// A Canvas you delete goes here with its picture and the files it was drawn from, so it can come back whole.
const CANVAS_TRASH = ".trash/canvases", FILE_TRASH = ".trash/files";
// A Canvas of its own is `files/<name>/canvas.penecho.json`. With `lines/<name>.md` beside it, it is that line's Canvas.
const OWN_CANVAS = /^files\/([^/]+)\/canvas\.penecho\.json$/, CANVAS_SIZE_MOST = 64 * 1024 * 1024;
// Folders under files that hold other things, so no Canvas takes their name.
const KEPT_FOLDERS = new Set(["canvases", "_incoming", "drawings"]);
const PNG_DATA = "data:image/png;base64,", NO_CANVAS_META = bundleInfo("");
const NO_CANVAS_SIG = { sha:"", contentSig:"", widgetsSig:"", hasNonWidgetContent:false };
const CANVAS_SIG_CACHE_MAX = 64;
const lineHref = L.fromLine;
// A Map that is written to a file on every change and read back at start. The oldest entries go past `most`.
function keptMap(file, most = 1000, strict = false) {
  const map = new Map();
  const reload = () => {
    map.clear();
    try { for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8")))) map.set(key, value); } catch { /* None yet. */ }
  };
  reload();
  const save = () => { try { while (map.size > most) map.delete(map.keys().next().value); fs.mkdirSync(path.dirname(file), { recursive:true }); writeAtomic(file, JSON.stringify(Object.fromEntries(map))); } catch (error) { if (strict) throw error; } };
  return { get:key => map.get(key), has:key => map.has(key), set(key, value) { map.delete(key); map.set(key, value); save(); return this; }, delete(key) { const had = map.delete(key); if (had) save(); return had; }, reload, get size() { return map.size; } };
}
const pictureOf = source => source.replace(/\.penecho\.json$/, ".png");
const cleanTitle = value => clip(value, 120).replace(/[\x00-\x1f[\]]+/g, " ").replace(/\s+/g, " ").trim();
const niceName = name => String(name).replace(/[-_]+/g, " ").replace(/^./, c => c.toUpperCase());
// What you delete stays in Deleted this long, then it is gone for good.
const KEEP_DELETED_MS = 7 * 24 * 3600 * 1000;
// How much later than its own time a Work from another app may say it ended before that is taken as when PenEcho read it.
const REPAIR_SLACK_MS = 15 * 60000;
// A file someone attached in another app is kept with its Topic, up to this size. A folder, or anything larger, stays only named in their words.
const FILE_MOST = 25 * 1024 * 1024;
const keptFile = file => { try { const stat = fs.statSync(file); return path.isAbsolute(file) && stat.isFile() && stat.size <= FILE_MOST; } catch { return false; } };
// What an earlier PenEcho wrote in place of pictures it did not keep: a count, or the names Codex gave them.
const COUNTED_PICTURES = /\s*\[(?:\d+ pictures?|Attached: [^\]\n]+)\]\s*$/;
// Claude Code reads the first. Codex, OpenCode and Pi read the second.
const RULE_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"], PROJECT_FILE_LINES = 12;
const SKILL_HOMES = [".claude/skills", ".agents/skills"], SKILL_KEEP_MS = 60000, DROP = [".penecho", "drawings"], PICTURE_WAIT_MS = 20000, WRITING_VERBS = new Set(["Wrote", "Edited", "Ran"]);
const SKILL_EXCLUDES = ["# PenEcho's drawing skill", `**/.claude/skills/${F.SKILL_NAME}/`, `**/.agents/skills/${F.SKILL_NAME}/`, `**/${DROP.join("/")}/`];
const MEMORY_EXCLUDES = ["# PenEcho's memory skill", `**/.claude/skills/${Memory.SKILL_NAME}/`, `**/.agents/skills/${Memory.SKILL_NAME}/`, "**/.penecho/memory", "**/.penecho/memory.cmd", `**/.penecho/${Memory.TOOL_FILE}`, `**/.penecho/${Memory.CHANGE_FILE}`, "**/.MEMORY.md.*.tmp"];
// Puts files on macOS's clipboard, as Finder's Copy does. The paths arrive as arguments, so nothing in a file's name can reach the script.
// Reading the list back is what makes it stick: without that, other apps saw none of the files or only the first, because the script ended before the write was done.
const COPY_FILES_SCRIPT = `ObjC.import("AppKit");
function run(paths) {
  const board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (!board.writeObjects($(paths.map(file => $.NSURL.fileURLWithPath($(file)))))) throw new Error("Not copied");
  if ((ObjC.deepUnwrap(board.propertyListForType($("NSFilenamesPboardType"))) || []).length !== paths.length) throw new Error("Not copied");
}`;
// Random opaque id for this PenEcho state folder, written as `ran on` on Works started or imported here so a project
// shared across two apps or computers uploads each Work once from the install that ran it (PE-817).
function loadOriginId(directory) {
  const file = path.join(directory, "origin-id");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{16}$/.test(existing)) return existing;
  } catch {}
  const id = randomBytes(8).toString("hex");
  try { fs.mkdirSync(directory, { recursive:true }); fs.writeFileSync(file, `${id}\n`, { mode:0o600 }); } catch {}
  return id;
}
// The Personal agent (personal.js): the key its prompt hash has among the Skills' hashes, how long one answer may take, the errors that
// mean the person answered first, and how the Ask it writes when a Line goes on begins.
const PERSONAL_SENT = "__personal", PERSONAL_WAIT_MS = 120000, PERSONAL_LOST = new Set(["STALE_QUESTION", "STALE_REQUEST", "BUSY", "NOT_RUNNING", "AMBIGUOUS_REQUEST", "STEER_TIMEOUT"]);
const PERSONAL_ASK = "Answered for you by your Personal agent";
// The Orchestrator answering a sub-Line it runs (orchestrator.js answerSubLine, PE-1779): not the person's own Ask (line-status.js ownAsk).
const ORCH_ANSWER = "Answered by the Orchestrator", orchAnswerWords = extra => `${ORCH_ANSWER}${extra.personSaid ? " with your answer" : ""}`;
// The row in Steps for words sent into a Run: yours, or an answer given for you. It keeps them whole, as an agent's own words are kept, and
// the page folds a long one. Cut short here, it read as if only that much had been sent (PE-2780).
const sentRow = (label, words, step) => ({ kind:"note", sent:true, text:`${label}: ${Activity.clip(words, Activity.TEXT_MAX)}`, step });
// The folder a project's docs folder sits in, where the next new project goes by default. It is
// written the short way inside the home folder, which is how the docs folder field reads.
const shortParent = folder => shortFolder(path.dirname(folder));

module.exports = { concreteModel, fileVersion, Personal, BACKFILL_MAX_BYTES, BACKFILL_VERSION, STEER_MS, CLOCK_SLACK_MS, UNNAMED_SLACK_MS, PROMPT_HEAD, LINE_BEAT_MS, LEFT_WORKING_MS, VIEW_OPEN_MS, VIEW_WAIT_MS, REMOVED, MEMORY_VERSION, BUILD_TOPICS, TOPICS_HISTORY, TOPICS_VERSION, LAYOUT_RETRY_MS, shownPages, CANVAS_TRASH, FILE_TRASH, OWN_CANVAS, CANVAS_SIZE_MOST, KEPT_FOLDERS, PNG_DATA, NO_CANVAS_META, NO_CANVAS_SIG, CANVAS_SIG_CACHE_MAX, lineHref, keptMap, pictureOf, cleanTitle, niceName, KEEP_DELETED_MS, REPAIR_SLACK_MS, FILE_MOST, keptFile, COUNTED_PICTURES, RULE_FILES, PROJECT_FILE_LINES, SKILL_HOMES, SKILL_KEEP_MS, DROP, PICTURE_WAIT_MS, WRITING_VERBS, SKILL_EXCLUDES, MEMORY_EXCLUDES, COPY_FILES_SCRIPT, loadOriginId, PERSONAL_SENT, PERSONAL_WAIT_MS, PERSONAL_LOST, PERSONAL_ASK, orchAnswerWords, sentRow, shortParent };
