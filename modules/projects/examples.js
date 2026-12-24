"use strict";
const L = require("./layout.js");
const F = require("./format.js");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { failure } = require("./store.js");

// Three example projects, one for each kind of work a project holds, auto-seeded on a fresh install and offered via an
// upgrade prompt on existing installations:
//   app    a code project (PulseBoard): multi-workflow tasks (bug fix with Challenger review, UI Design template
//          prototype + build, large-feature plan/build/review on stacked Git branches, and Art + Fresh eye Canvas clock);
//   class  college study notes (MATH 201 & PHYS 102): handwritten lecture Canvases with Canvas AI plots, MathJax guides,
//          native flashcards, and an interactive midterm practice exam;
//   deck   work strategy slides (Q4 Strategy Deck): a 6-slide executive deck built from an attached Excel workbook.
// Each is made from the files in ./examples, with its times set back a few working days. The code project gets a real Git repository
// with a branch for each line, so its map, changes and Merge all work as they do in a project of your own. The folders live in
// PenEcho's own folder, and nothing already there is overwritten. tooling/build/build-project-line-examples.cjs makes their pictures.
// Every line must stay on Home: a merged line goes to Archive, and a finished one whose Works are all marked reviewed folds away,
// so each line keeps its branch unmerged or a Work not yet reviewed.
const TEMPLATES = path.join(__dirname, "examples");
const VERSION = 3;
const EXAMPLES = {
  app:{
    name:"PulseBoard app (Demo)", code:"pulseboard-app", lines:4, minLines:3,
    meta:"Code & workflows · 4 tasks",
    first:["PulseBoard: service uptime and latency monitor", -7, "16:20"],
    // Each branch: where it starts, and its commits [message, working days back, time]; its files are in ./examples/app/code/<branch>.
    branches:[
      { name:"fix-p95-window", from:"main", commits:[["Sort sparse latency buckets before computing p95", -5, "11:14"]] },
      { name:"status-redesign", from:"main", commits:[["Status dashboard from Precision SaaS design template", -3, "15:08"]] },
      { name:"alert-rules", from:"status-redesign", commits:[["Alert rules engine, dry-run webhook tester, and mute window", -1, "16:35"]] },
    ],
  },
  class:{ name:"College Math & Physics (Demo)", lines:2, meta:"Math & physics · 2 tasks" },
  deck:{ name:"Q4 Strategy Deck (Demo)", lines:1, meta:"Excel to PPT · 1 task" },
};
const LEGACY_NAMES = {
  app:["Timeline app", "Timeline app (Demo)"],
  class:["Calculus class notes", "Calculus class notes (Demo)"],
  deck:["Sales review deck", "Sales review deck (Demo)"],
};
const LEGACY_SPEC = {
  app:{
    code:"timeline-app",
    branches:new Set(["main", "fix-time-labels", "homepage", "dark-mode"]),
    mainCodeFiles:new Set(["README.md", "data.js", "index.html", "style.css", "timeline.js"]),
    lines:new Set(["dark-mode.md", "homepage-from-my-drawing.md", "time-labels-overlap.md"]),
    works:{
      "dark-mode":new Set(["work-1.md", "work-2.md", "work-3.md"]),
      "homepage-from-my-drawing":new Set(["work-1.md", "work-2.md"]),
      "time-labels-overlap":new Set(["work-1.md"]),
    },
    files:{
      "dark-mode":new Set(["dark-mode.explorer.html", "dark-mode.penecho.json", "dark-mode.png"]),
      "homepage-from-my-drawing":new Set([
        "homepage.explorer.html", "homepage.penecho.json", "homepage.png",
        "prototype.explorer.html", "prototype.penecho.json", "prototype.png",
        "sketch.penecho.json", "sketch.png",
      ]),
      "time-labels-overlap":new Set([
        "time-labels-fixed.explorer.html", "time-labels-fixed.penecho.json",
        "time-labels-fixed.png", "time-labels.png",
      ]),
    },
  },
  class:{
    code:null,
    lines:new Set(["class-1-limits.md", "class-2-derivatives.md"]),
    works:{
      "class-1-limits":new Set(["work-1.md"]),
      "class-2-derivatives":new Set(["work-1.md", "work-2.md"]),
    },
    files:{
      "class-1-limits":new Set(["class-1.penecho.json", "class-1.png", "limits-notes.md"]),
      "class-2-derivatives":new Set([
        "class-2.penecho.json", "class-2.png", "derivatives-notes.md",
        "practice-exam.explorer.html", "practice-exam.penecho.json", "practice-exam.png",
      ]),
    },
  },
  deck:{
    code:null,
    lines:new Set(["q3-sales-review-deck.md"]),
    works:{
      "q3-sales-review-deck":new Set(["work-1.md", "work-2.md"]),
    },
    files:{
      "q3-sales-review-deck":new Set([
        "first-version.png", "sales-2026.xlsx", "sales-review.penecho.json", "sales-review.png",
        "sales-review.slide-01.html", "sales-review.slide-02.html", "sales-review.slide-03.html",
        "sales-review.slide-04.html", "sales-review.slide-05.html", "sales-review.slide-06.html",
      ]),
    },
  },
};
const LEGACY_DOCS_DIRS = new Set(["lines", "works", "files", "topics", "archive", ".penecho"]);
const LEGACY_DOCS_FILES = new Set(["MEMORY.md", "README.md", ".DS_Store"]);
const LEGACY_DOCS_ROOT_ENTRIES = new Set([...LEGACY_DOCS_DIRS, ...LEGACY_DOCS_FILES]);
const LEGACY_MTIME_GRACE_MS = 60_000;
const KINDS = Object.keys(EXAMPLES);

const CASE_INSENSITIVE = process.platform === "darwin" || process.platform === "win32";
const foldPath = p => {
  const resolved = path.resolve(String(p));
  return CASE_INSENSITIVE ? resolved.toLowerCase() : resolved;
};
const samePath = (a, b) => foldPath(a) === foldPath(b);
const sameName = (a, b) => (CASE_INSENSITIVE ? String(a).toLowerCase() === String(b).toLowerCase() : String(a) === String(b));
const isStrictlyInside = (parent, child) => {
  const rel = path.relative(foldPath(parent), foldPath(child));
  return Boolean(rel && rel !== "." && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
const isSameOrInside = (parent, child) => samePath(parent, child) || isStrictlyInside(parent, child);
function pathExistsOrSymlink(target) {
  try { fs.lstatSync(target); return true; }
  catch (error) { return error?.code !== "ENOENT"; }
}
function canonicalizeNearest(target) {
  const resolved = path.resolve(String(target));
  try { return fs.realpathSync(resolved); } catch { /* Walk up to nearest existing parent. */ }
  const tail = [];
  let at = resolved;
  while (!pathExistsOrSymlink(at)) {
    const parent = path.dirname(at);
    if (parent === at) return resolved;
    tail.unshift(path.basename(at));
    at = parent;
  }
  try { return path.join(fs.realpathSync(at), ...tail); } catch { return resolved; }
}
function prefixFor(name) {
  return (String(name || "").match(/[A-Za-z0-9]/g) || ["T"]).slice(0, 2).join("").toUpperCase().padEnd(2, "T");
}

const pad = n => String(n).padStart(2, "0");
// A day and time some working days before `now` (Saturdays and Sundays are skipped), as PenEcho writes times in a line: 2026-11-05 09:12.
function stamp(now, days, time) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let left = -Number(days); left > 0;) { d.setDate(d.getDate() - 1); if (d.getDay() % 6) left--; }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}
// {{when -2 09:12}}, {{id 1}}, {{code}}, {{branch main}}, {{commit main}} and {{short main}}. A line whose value is missing,
// such as a branch where Git could not be used, is left out whole.
function fill(text, values) {
  return text.split("\n").flatMap(row => {
    let missing = false;
    const out = row.replace(/\{\{(\w+)(?: ([^}]+))?\}\}/g, (_, name, arg = "") => {
      const value = name === "when" ? stamp(values.now, ...arg.split(" "))
        : name === "id" ? `${values.prefix}-${arg}`
        : name === "code" ? values.code
        : name === "branch" ? (values.commits?.[arg] ? arg : null)
        : name === "commit" ? values.commits?.[arg] || null
        : name === "short" ? values.commits?.[arg]?.slice(0, 8) || null
        : null;
      if (value == null) missing = true;
      return value ?? "";
    });
    return missing ? [] : [out];
  }).join("\n");
}
function copyTree(from, to, values) {
  for (const entry of fs.readdirSync(from, { withFileTypes:true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { fs.mkdirSync(target, { recursive:true }); copyTree(source, target, values); continue; }
    if (fs.existsSync(target)) continue;
    if (values && entry.name.endsWith(".md")) {
      const filled = fill(fs.readFileSync(source, "utf8"), values);
      fs.writeFileSync(target, /^---\r?\n/.test(filled) ? F.setFront(filled, {}) : filled);
    }
    else fs.copyFileSync(source, target);
  }
}
const filesIn = dir => { try { return fs.readdirSync(dir).map(name => path.join(dir, name)); } catch { return []; } };
// Each line's files carry the time of its last step, so the page says when things happened in the example, not when it was made.
function dateFiles(docs) {
  const topics = path.join(docs, L.LINES);
  for (const name of fs.readdirSync(topics)) {
    if (!name.endsWith(".md")) continue;
    const slug = name.slice(0, -3), text = fs.readFileSync(path.join(topics, name), "utf8");
    const times = [...text.matchAll(/(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/g)].map(m => new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime()).filter(t => t <= Date.now());
    if (!times.length) continue;
    const at = new Date(Math.max(...times));
    for (const file of [path.join(topics, name), ...filesIn(path.join(docs, L.worksDir(slug))), ...filesIn(path.join(docs, L.filesDir(slug)))]) fs.utimesSync(file, at, at);
  }
}
// A branch's files over what is there: new and changed files, and the ones its _removed.txt names are taken away.
function overlay(from, to) {
  for (const entry of fs.readdirSync(from, { withFileTypes:true })) {
    if (entry.name === "_removed.txt") {
      for (const gone of fs.readFileSync(path.join(from, entry.name), "utf8").split("\n").map(s => s.trim()).filter(Boolean)) fs.rmSync(path.join(to, gone), { recursive:true, force:true });
      continue;
    }
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { fs.mkdirSync(target, { recursive:true }); overlay(source, target); continue; }
    fs.copyFileSync(source, target);
  }
}

// Git's own settings on this computer, such as signing or hooks, must not stop or change these commits.
const GIT_SAFE = ["-c", "user.name=PenEcho", "-c", "user.email=examples@penecho.ai", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", "-c", "core.autocrlf=false"];
const git = (cwd, args, env = {}) => execFileSync("git", [...GIT_SAFE, ...args], { cwd, encoding:"utf8", stdio:["ignore", "pipe", "pipe"], env:{ ...process.env, ...env }, windowsHide:true }).trim();
function commit(cwd, message, when) {
  const date = `${when}:00`;
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE:date, GIT_COMMITTER_DATE:date });
  return git(cwd, ["rev-parse", "HEAD"]);
}
// The app on main, then each line's change on a branch of its own, from main or from another line's branch.
// Without Git the app is still there, with no branches.
function buildRepo(dir, spec, now, templates = TEMPLATES) {
  fs.mkdirSync(dir, { recursive:true });
  const files = name => path.join(templates, "app/code", name);
  copyTree(files("main"), dir, null);
  for (const branch of spec.branches) {
    if (!fs.statSync(files(branch.name)).isDirectory()) {
      throw failure("EXAMPLE_INVALID", `Missing code template for branch ${branch.name}.`, 500);
    }
  }
  try {
    git(dir, ["init", "-q"]);
    git(dir, ["symbolic-ref", "HEAD", "refs/heads/main"]);
    const commits = { main:commit(dir, spec.first[0], stamp(now, spec.first[1], spec.first[2])) };
    for (const branch of spec.branches) {
      git(dir, ["checkout", "-q", "-b", branch.name, branch.from]);
      for (const [text, back, at] of branch.commits) {
        try { overlay(files(branch.name), dir); }
        catch (err) { throw Object.assign(err, { templateError:true }); }
        commits[branch.name] = commit(dir, text, stamp(now, back, at));
      }
    }
    git(dir, ["checkout", "-q", "main"]);
    return commits;
  } catch (error) {
    if (error?.templateError) throw error;
    fs.rmSync(dir, { recursive:true, force:true });
    fs.mkdirSync(dir, { recursive:true });
    copyTree(files("main"), dir, null);
    return null;
  }
}

function isCurrentExample(project, kind) {
  if (!project || !Object.hasOwn(EXAMPLES, kind)) return false;
  const legacy = LEGACY_NAMES[kind] || [];
  return project.example === kind && (
    project.exampleVersion === VERSION ||
    (project.exampleVersion == null && project.name === EXAMPLES[kind].name && !legacy.includes(project.name))
  );
}

function knownExampleFolderNames(kind) {
  if (!Object.hasOwn(EXAMPLES, kind)) return [];
  const names = [EXAMPLES[kind].name, ...(LEGACY_NAMES[kind] || [])];
  if (EXAMPLES[kind].code) names.push(EXAMPLES[kind].code);
  if (LEGACY_SPEC[kind]?.code) names.push(LEGACY_SPEC[kind].code);
  return names;
}

function matchesOwnedRecord(owned, resolvedRoot, realRoot, realDir) {
  if (typeof owned !== "string" || !owned) return false;
  const resolvedOwned = path.resolve(owned);
  if (samePath(resolvedOwned, realDir)) return true;
  if (samePath(path.dirname(resolvedOwned), resolvedRoot)) {
    const mapped = path.join(realRoot, path.basename(resolvedOwned));
    if (samePath(mapped, realDir)) return true;
  }
  return false;
}

// Strict 6-step ownership, symlink, depth-1 containment, non-overlap, and provenance verification for an example directory.
// Returns the canonical realDir if safe to own/remove, or null otherwise.
function validateOwnedExampleDir(store, project, dir, root = store?.directory ? path.join(store.directory, "examples") : "") {
  if (!project || !dir || !root) return null;
  const resolvedRoot = path.resolve(root);
  const resolvedDir = path.resolve(dir);

  // 1. Resolve realRoot (refusing a symlinked examples root itself).
  let rootLstat, realRoot;
  try {
    rootLstat = fs.lstatSync(resolvedRoot);
    if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) return null;
    realRoot = fs.realpathSync(resolvedRoot);
  } catch {
    return null;
  }

  // 2. Verify lexical path is strictly inside resolvedRoot or realRoot (via path.relative).
  const lexicalBase = isStrictlyInside(realRoot, resolvedDir) ? realRoot
    : isStrictlyInside(resolvedRoot, resolvedDir) ? resolvedRoot
    : null;
  if (!lexicalBase) return null;
  const relFold = path.relative(foldPath(lexicalBase), foldPath(resolvedDir));
  if (!relFold || relFold === "." || relFold === ".." || relFold.startsWith(`..${path.sep}`) || path.isAbsolute(relFold)) return null;
  const depth = relFold.split(path.sep).length;
  const rawParts = resolvedDir.split(path.sep).filter(Boolean);
  if (rawParts.length < depth) return null;
  const segments = rawParts.slice(rawParts.length - depth);
  if (segments.some(seg => !seg || seg === "." || seg === "..")) return null;

  // 3. Walk EVERY component from realRoot down to dir with fs.lstatSync: reject ANY symlink (intermediate or leaf).
  let cursor = realRoot;
  let leafStat = null;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    let st;
    try { st = fs.lstatSync(cursor); } catch { return null; }
    if (st.isSymbolicLink()) return null;
    leafStat = st;
  }
  if (!leafStat || !leafStat.isDirectory()) return null;

  // 4. Resolve realDir and verify depth-1 strict containment directly under realRoot.
  let realDir, realFromResolved;
  try {
    realDir = fs.realpathSync(cursor);
    realFromResolved = fs.realpathSync(resolvedDir);
  } catch {
    return null;
  }
  if (!samePath(realDir, realFromResolved)) return null;
  if (!isStrictlyInside(realRoot, realDir)) return null;
  if (!samePath(path.dirname(realDir), realRoot)) return null;

  // 5. Verify realDir/resolvedDir does not equal, sit inside, or contain any docsPath/codePath of any OTHER project.
  const others = Array.isArray(store?.projects) ? store.projects : [];
  const myPaths = [resolvedDir, realDir];
  for (const other of others) {
    if (!other || other === project || (project.id && other.id === project.id)) continue;
    const otherDirs = [other.docsPath, ...(Array.isArray(other.codePaths) ? other.codePaths : [])].filter(Boolean);
    for (const otherDir of otherDirs) {
      const otherResolved = path.resolve(otherDir);
      const otherCanonical = canonicalizeNearest(otherResolved);
      const otherPaths = samePath(otherResolved, otherCanonical) ? [otherResolved] : [otherResolved, otherCanonical];
      for (const mine of myPaths) {
        for (const theirs of otherPaths) {
          if (isSameOrInside(mine, theirs) || isSameOrInside(theirs, mine)) return null;
        }
      }
    }
  }

  // 6. Verify provenance: exampleOwnedDirs (v3+) or known legacy/current folder name for project.example.
  if (Array.isArray(project.exampleOwnedDirs)) {
    if (!project.exampleOwnedDirs.some(owned => matchesOwnedRecord(owned, resolvedRoot, realRoot, realDir))) return null;
  } else {
    const known = knownExampleFolderNames(project.example);
    if (!known.length || !known.some(name => sameName(path.basename(realDir), name))) return null;
  }

  return realDir;
}

// Removes PenEcho-owned example folders only after passing all canonical, symlink, depth-1, non-overlap, and provenance checks.
function purgeOwnedExampleDirs(store, project, root = store?.directory ? path.join(store.directory, "examples") : "") {
  if (!project || !root) return;
  const seen = new Set();
  for (const dir of [project.docsPath, ...(Array.isArray(project.codePaths) ? project.codePaths : [])]) {
    if (!dir) continue;
    const safeDir = validateOwnedExampleDir(store, project, dir, root);
    if (!safeDir) continue;
    const key = foldPath(safeDir);
    if (seen.has(key)) continue;
    seen.add(key);
    try { fs.rmSync(safeDir, { recursive:true, force:true }); } catch { /* Best-effort cleanup of owned example folder. */ }
  }
}

// Strict, fail-safe detector: returns true ONLY when a legacy v1/v2 demo has zero user modifications or external/shared links.
function isUntouchedLegacyExample(store, project, kind, root = store?.directory ? path.join(store.directory, "examples") : "") {
  try {
    if (!project || !Object.hasOwn(EXAMPLES, kind)) return false;
    if (project.example !== kind || isCurrentExample(project, kind)) return false;
    const legacyNames = LEGACY_NAMES[kind] || [];
    if (!legacyNames.includes(project.name)) return false;
    if (project.pinned) return false;
    if (Array.isArray(project.favoriteFiles) && project.favoriteFiles.length > 0) return false;
    if (project.defaultAgent) return false;
    if (project.roles && typeof project.roles === "object" && Object.keys(project.roles).length > 0) return false;
    if (project.prompt && String(project.prompt).trim()) return false;

    const realDocs = validateOwnedExampleDir(store, project, project.docsPath, root);
    if (!realDocs) return false;
    if (!legacyNames.some(name => sameName(path.basename(realDocs), name))) return false;

    const codePaths = Array.isArray(project.codePaths) ? project.codePaths.filter(Boolean) : [];
    if (kind === "app") {
      if (codePaths.length > 1) return false;
    } else if (codePaths.length > 0) {
      return false;
    }

    let realCode = null;
    if (codePaths.length === 1) {
      realCode = validateOwnedExampleDir(store, project, codePaths[0], root);
      if (!realCode) return false;
      if (!sameName(path.basename(realCode), LEGACY_SPEC.app.code)) return false;
    }

    const createdAt = Number.isFinite(Number(project.createdAt)) && Number(project.createdAt) > 0 ? Number(project.createdAt) : 0;
    const mtimeLimit = createdAt ? createdAt + LEGACY_MTIME_GRACE_MS : Infinity;
    const spec = LEGACY_SPEC[kind];

    // Check docs root entries (strict allowlist, no symlinks).
    const rootEntries = fs.readdirSync(realDocs, { withFileTypes:true });
    for (const entry of rootEntries) {
      if (entry.isSymbolicLink()) return false;
      if (!LEGACY_DOCS_ROOT_ENTRIES.has(entry.name)) return false;
      if (LEGACY_DOCS_DIRS.has(entry.name) && !entry.isDirectory()) return false;
      if (LEGACY_DOCS_FILES.has(entry.name) && !entry.isFile()) return false;
      if (entry.name === "MEMORY.md" && createdAt) {
        if (fs.lstatSync(path.join(realDocs, "MEMORY.md")).mtimeMs > mtimeLimit) return false;
      }
    }

    // topics/ and archive/ must be empty if present.
    for (const emptySub of [L.TOPICS, L.ARCHIVE]) {
      const subDir = path.join(realDocs, emptySub);
      const st = fs.lstatSync(subDir, { throwIfNoEntry:false });
      if (!st) continue;
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
      for (const entry of fs.readdirSync(subDir, { withFileTypes:true })) {
        if (entry.isSymbolicLink() || entry.name !== ".DS_Store" || !entry.isFile()) return false;
      }
    }

    // lines/ limited to exact legacy slugs and mtime within grace window.
    const linesDir = path.join(realDocs, L.LINES);
    const linesStat = fs.lstatSync(linesDir, { throwIfNoEntry:false });
    if (linesStat) {
      if (linesStat.isSymbolicLink() || !linesStat.isDirectory()) return false;
      for (const entry of fs.readdirSync(linesDir, { withFileTypes:true })) {
        if (entry.isSymbolicLink() || !entry.isFile()) return false;
        if (entry.name === ".DS_Store") continue;
        if (!spec.lines.has(entry.name)) return false;
        if (createdAt && fs.lstatSync(path.join(linesDir, entry.name)).mtimeMs > mtimeLimit) return false;
      }
    }

    // works/ and files/ limited to exact legacy slugs and known legacy files with mtime within grace window.
    for (const [subName, allowedMap] of [[L.WORKS, spec.works], [L.FILES, spec.files]]) {
      const subDir = path.join(realDocs, subName);
      const subStat = fs.lstatSync(subDir, { throwIfNoEntry:false });
      if (!subStat) continue;
      if (subStat.isSymbolicLink() || !subStat.isDirectory()) return false;
      for (const entry of fs.readdirSync(subDir, { withFileTypes:true })) {
        if (entry.isSymbolicLink()) return false;
        if (entry.name === ".DS_Store" && entry.isFile()) continue;
        if (!entry.isDirectory() || !Object.hasOwn(allowedMap, entry.name)) return false;
        const allowedFiles = allowedMap[entry.name];
        const slugDir = path.join(subDir, entry.name);
        for (const child of fs.readdirSync(slugDir, { withFileTypes:true })) {
          if (child.isSymbolicLink() || !child.isFile()) return false;
          if (child.name === ".DS_Store") continue;
          if (!allowedFiles.has(child.name)) return false;
          if (createdAt && fs.lstatSync(path.join(slugDir, child.name)).mtimeMs > mtimeLimit) return false;
        }
      }
    }

    // Check codePath (only possible for app).
    if (realCode) {
      const gitStat = fs.lstatSync(path.join(realCode, ".git"), { throwIfNoEntry:false });
      if (gitStat) {
        if (gitStat.isSymbolicLink() || !gitStat.isDirectory()) return false;
        const status = git(realCode, ["status", "--porcelain", "--untracked-files=all"]);
        if (status !== "") return false;
        const emailsRaw = git(realCode, ["log", "--all", "--format=%ae"]);
        const emails = emailsRaw ? emailsRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
        if (!emails.length || emails.some(email => email !== "examples@penecho.ai")) return false;
        const branchesRaw = git(realCode, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
        const branches = branchesRaw ? branchesRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
        if (!branches.length || branches.some(branch => !LEGACY_SPEC.app.branches.has(branch))) return false;
        const stashRaw = git(realCode, ["for-each-ref", "--format=%(refname)", "refs/stash"]);
        if (stashRaw !== "") return false;
      } else {
        for (const entry of fs.readdirSync(realCode, { withFileTypes:true })) {
          if (entry.isSymbolicLink() || !entry.isFile()) return false;
          if (entry.name === ".DS_Store") continue;
          if (!LEGACY_SPEC.app.mainCodeFiles.has(entry.name)) return false;
          if (createdAt && fs.lstatSync(path.join(realCode, entry.name)).mtimeMs > mtimeLimit) return false;
        }
      }
    }

    return true;
  } catch {
    return false;
  }
}

function hasAnyFileRecursive(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes:true }); } catch { return true; }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) return true;
    if (entry.isDirectory()) {
      if (hasAnyFileRecursive(path.join(dir, entry.name))) return true;
    } else {
      return true;
    }
  }
  return false;
}

function isSafeToRetireBrokenCurrent(store, project, kind, root) {
  if (!project || !isCurrentExample(project, kind)) return false;
  if (project.name !== EXAMPLES[kind].name) return false;
  if (project.pinned) return false;
  if (Array.isArray(project.favoriteFiles) && project.favoriteFiles.length > 0) return false;
  if (project.defaultAgent) return false;
  if (project.roles && typeof project.roles === "object" && Object.keys(project.roles).length > 0) return false;
  if (project.prompt && String(project.prompt).trim()) return false;
  const codePaths = Array.isArray(project.codePaths) ? project.codePaths.filter(Boolean) : [];
  const docsExists = Boolean(project.docsPath && pathExistsOrSymlink(project.docsPath));
  const anyCodeExists = codePaths.some(p => pathExistsOrSymlink(p));
  if (!docsExists && !anyCodeExists) return true;
  if (docsExists) {
    const safeDocs = validateOwnedExampleDir(store, project, project.docsPath, root);
    if (!safeDocs || hasAnyFileRecursive(safeDocs)) return false;
  }
  for (const cp of codePaths) {
    if (!pathExistsOrSymlink(cp)) continue;
    const safeCode = validateOwnedExampleDir(store, project, cp, root);
    if (!safeCode || hasAnyFileRecursive(safeCode)) return false;
  }
  return true;
}

function countExampleLines(docsPath) {
  if (!docsPath) return 0;
  try {
    if (!fs.statSync(docsPath).isDirectory()) return 0;
  } catch {
    return 0;
  }
  let count = 0;
  for (const rel of [L.LINES, path.join(L.ARCHIVE, L.LINES), L.TOPICS]) {
    const dir = path.join(docsPath, rel);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes:true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.name.endsWith(".md") || entry.name.endsWith(".tasks.md")) continue;
      if (entry.isFile()) count++;
      else if (entry.isSymbolicLink()) {
        try { if (fs.statSync(path.join(dir, entry.name)).isFile()) count++; } catch { /* broken link */ }
      }
    }
  }
  return count;
}

function hasCurrentExampleFiles(project, kind, { exact = false } = {}) {
  const spec = Object.hasOwn(EXAMPLES, kind) ? EXAMPLES[kind] : null;
  if (!spec || !project?.docsPath) return false;
  if (!fs.existsSync(project.docsPath)) return false;
  return countExampleLines(project.docsPath) >= (exact ? spec.lines : (spec.minLines ?? spec.lines));
}

function hasAllCurrentExamples(store, { skipFsCheck = false } = {}) {
  return KINDS.every(kind => store.projects.some(p => isCurrentExample(p, kind) && !p.archived && (skipFsCheck || hasCurrentExampleFiles(p, kind))));
}

function overlapsAnyProjectPath(store, candidate, resolvedRoot, realRoot) {
  const resolved = path.resolve(candidate);
  const myPaths = [resolved];
  if (realRoot && samePath(path.dirname(resolved), resolvedRoot)) {
    myPaths.push(path.join(realRoot, path.basename(resolved)));
  }
  for (const project of store.projects || []) {
    if (!project) continue;
    const dirs = [project.docsPath, ...(Array.isArray(project.codePaths) ? project.codePaths : [])].filter(Boolean);
    for (const dir of dirs) {
      const otherResolved = path.resolve(dir);
      const otherCanonical = canonicalizeNearest(otherResolved);
      const otherPaths = samePath(otherResolved, otherCanonical) ? [otherResolved] : [otherResolved, otherCanonical];
      for (const mine of myPaths) {
        for (const theirs of otherPaths) {
          if (isSameOrInside(mine, theirs) || isSameOrInside(theirs, mine)) return true;
        }
      }
    }
  }
  return false;
}

function chooseExamplePaths(store, kind, root = path.join(store.directory, "examples"), reserved = new Set()) {
  const spec = Object.hasOwn(EXAMPLES, kind) ? EXAMPLES[kind] : null;
  if (!spec) throw failure("NOT_FOUND", "There is no example by that name.", 404);
  const resolvedRoot = path.resolve(root);
  if (pathExistsOrSymlink(resolvedRoot)) {
    const st = fs.lstatSync(resolvedRoot);
    if (st.isSymbolicLink() || !st.isDirectory()) throw failure("BAD_FOLDER", "Examples folder is not a valid directory.", 400);
  }
  let realRoot = "";
  try { realRoot = fs.realpathSync(resolvedRoot); } catch { /* Not created yet. */ }

  let docsPath = null;
  for (let n = 1; n <= 1000; n++) {
    const candidate = path.join(resolvedRoot, n === 1 ? spec.name : `${spec.name} ${n}`);
    if (!isStrictlyInside(resolvedRoot, candidate) || !samePath(path.dirname(candidate), resolvedRoot)) continue;
    if (reserved.has(foldPath(candidate))) continue;
    if (pathExistsOrSymlink(candidate)) continue;
    if (overlapsAnyProjectPath(store, candidate, resolvedRoot, realRoot)) continue;
    try { store.checkNewFolder(candidate); } catch { continue; }
    docsPath = candidate;
    break;
  }
  if (!docsPath) throw failure("BAD_FOLDER", `Could not allocate a clean docs folder for ${spec.name}.`, 409);

  let codePath = null;
  if (spec.code) {
    for (let n = 1; n <= 1000; n++) {
      const candidate = path.join(resolvedRoot, n === 1 ? spec.code : `${spec.code}-${n}`);
      if (!isStrictlyInside(resolvedRoot, candidate) || !samePath(path.dirname(candidate), resolvedRoot)) continue;
      if (reserved.has(foldPath(candidate))) continue;
      if (isSameOrInside(candidate, docsPath) || isSameOrInside(docsPath, candidate)) continue;
      if (pathExistsOrSymlink(candidate)) continue;
      if (overlapsAnyProjectPath(store, candidate, resolvedRoot, realRoot)) continue;
      codePath = candidate;
      break;
    }
    if (!codePath) throw failure("BAD_FOLDER", `Could not allocate a clean code folder for ${spec.name}.`, 409);
  }

  return { docsPath, codePath };
}

function collectTemplateFiles(dir, rel = "", out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes:true })) {
    if (entry.name === ".DS_Store") continue;
    const next = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) collectTemplateFiles(path.join(dir, entry.name), next, out);
    else if (entry.isFile()) out.push(next);
  }
  return out;
}

function validateStagedExample({ docsTemplate, stageDocs, codeMainTemplate, stageCode, spec }) {
  const expectedDocs = collectTemplateFiles(docsTemplate);
  if (!expectedDocs.length) throw failure("EXAMPLE_INVALID", `Template for ${spec.name} contains no files.`, 500);
  for (const rel of expectedDocs) {
    const st = fs.lstatSync(path.join(stageDocs, rel), { throwIfNoEntry:false });
    if (!st || !st.isFile()) throw failure("EXAMPLE_INVALID", `Staged example ${spec.name} is missing ${rel}.`, 500);
  }
  if (countExampleLines(stageDocs) < spec.lines) {
    throw failure("EXAMPLE_INVALID", `Staged example ${spec.name} is missing required task files.`, 500);
  }
  if (stageCode && codeMainTemplate) {
    const expectedCode = collectTemplateFiles(codeMainTemplate);
    if (!expectedCode.length) throw failure("EXAMPLE_INVALID", `Code template for ${spec.name} contains no files.`, 500);
    for (const rel of expectedCode) {
      const st = fs.lstatSync(path.join(stageCode, rel), { throwIfNoEntry:false });
      if (!st || !st.isFile()) throw failure("EXAMPLE_INVALID", `Staged code for ${spec.name} is missing ${rel}.`, 500);
    }
  }
}

function stageExample(kind, { root, now, templates, destDocs, destCode, stagedDirs }) {
  const spec = EXAMPLES[kind];
  const resolvedRoot = path.resolve(root);
  if (pathExistsOrSymlink(resolvedRoot)) {
    const st = fs.lstatSync(resolvedRoot);
    if (st.isSymbolicLink() || !st.isDirectory()) throw failure("BAD_FOLDER", "Examples folder is not a valid directory.", 400);
  } else {
    fs.mkdirSync(resolvedRoot, { recursive:true });
  }

  const docsTemplate = path.join(templates, kind, "docs");
  if (!fs.statSync(docsTemplate).isDirectory()) throw failure("EXAMPLE_INVALID", `Missing docs template for ${kind}.`, 500);
  const codeMainTemplate = destCode ? path.join(templates, "app", "code", "main") : null;
  if (codeMainTemplate && !fs.statSync(codeMainTemplate).isDirectory()) {
    throw failure("EXAMPLE_INVALID", `Missing code template for ${kind}.`, 500);
  }

  const token = crypto.randomBytes(6).toString("hex");
  const stageDocs = path.join(resolvedRoot, `.staging-${kind}-docs-${token}`);
  const stageCode = destCode ? path.join(resolvedRoot, `.staging-${kind}-code-${token}`) : null;

  if (stageCode) stagedDirs.push(stageCode);
  stagedDirs.push(stageDocs);

  const commits = stageCode ? buildRepo(stageCode, spec, now, templates) : null;
  fs.mkdirSync(stageDocs, { recursive:true });
  copyTree(docsTemplate, stageDocs, { now, prefix:prefixFor(spec.name), code:destCode, commits });
  dateFiles(stageDocs);
  validateStagedExample({ docsTemplate, stageDocs, codeMainTemplate, stageCode, spec });

  return { stageDocs, stageCode };
}

function installExamplesBatch(store, kinds, {
  root = path.join(store.directory, "examples"),
  now = new Date(),
  templates = TEMPLATES,
  onRetire = null,
  anchor = null,
  anchorBelowOwn = false,
  markAccepted = false,
} = {}) {
  const resolvedRoot = path.resolve(root);
  if (pathExistsOrSymlink(resolvedRoot)) {
    const st = fs.lstatSync(resolvedRoot);
    if (st.isSymbolicLink() || !st.isDirectory()) throw failure("BAD_FOLDER", "Examples folder is not a valid directory.", 400);
  } else {
    fs.mkdirSync(resolvedRoot, { recursive:true });
  }

  // Phase 1: Plan reuse/staging and classify legacy demos without mutating anything.
  const plan = [];
  const toRetire = [];
  const toDetach = [];
  const seenClassified = new Set();
  const reserved = new Set();

  for (const kind of kinds) {
    const spec = Object.hasOwn(EXAMPLES, kind) ? EXAMPLES[kind] : null;
    if (!spec) throw failure("NOT_FOUND", "There is no example by that name.", 404);
    const matching = store.projects.filter(p => p.example === kind);
    const current = matching.find(p => isCurrentExample(p, kind) && hasCurrentExampleFiles(p, kind));

    for (const stale of matching) {
      if (current && stale.id === current.id) continue;
      if (seenClassified.has(stale.id)) continue;
      seenClassified.add(stale.id);
      if (!isCurrentExample(stale, kind)) {
        if (isUntouchedLegacyExample(store, stale, kind, resolvedRoot)) toRetire.push(stale);
        else toDetach.push(stale);
      } else if (isSafeToRetireBrokenCurrent(store, stale, kind, resolvedRoot)) {
        toRetire.push(stale);
      } else {
        toDetach.push(stale);
      }
    }

    if (current) {
      plan.push({ kind, spec, reuse:current, destDocs:null, destCode:null, stageDocs:null, stageCode:null, project:current });
    } else {
      const { docsPath, codePath } = chooseExamplePaths(store, kind, resolvedRoot, reserved);
      reserved.add(foldPath(docsPath));
      if (codePath) reserved.add(foldPath(codePath));
      plan.push({ kind, spec, reuse:null, destDocs:docsPath, destCode:codePath, stageDocs:null, stageCode:null, project:null });
    }
  }

  // Phase 2: Stage and validate ALL needed replacements BEFORE touching any destination or existing project.
  const stagedDirs = [];
  const promotedDirs = [];
  const prevProjects = [...store.projects];
  const prevExamples = store.examples;
  const prevExamplesPrompt = store.examplesPrompt;

  try {
    for (const item of plan) {
      if (item.reuse) continue;
      const staged = stageExample(item.kind, {
        root:resolvedRoot,
        now,
        templates,
        destDocs:item.destDocs,
        destCode:item.destCode,
        stagedDirs,
      });
      item.stageDocs = staged.stageDocs;
      item.stageCode = staged.stageCode;
    }

    // Phase 3: Atomically promote and register ALL staged replacements; roll back on any failure.
    try {
      for (const item of plan) {
        if (item.reuse) continue;
        if (pathExistsOrSymlink(item.destDocs) || (item.destCode && pathExistsOrSymlink(item.destCode))) {
          throw failure("FOLDER_NOT_EMPTY", `Destination for ${item.spec.name} is already occupied.`, 409);
        }
        if (item.stageCode) {
          fs.renameSync(item.stageCode, item.destCode);
          promotedDirs.push(item.destCode);
        }
        fs.renameSync(item.stageDocs, item.destDocs);
        promotedDirs.push(item.destDocs);

        const project = store.registerPreparedProject({
          name:item.spec.name,
          docsPath:item.destDocs,
          codePath:item.destCode,
          save:false,
        });
        project.example = item.kind;
        project.exampleVersion = VERSION;
        project.exampleOwnedDirs = [item.destDocs, ...(item.destCode ? [item.destCode] : [])];
        project.offerSkill = false;
        project.seq = Math.max(project.seq, item.spec.lines + 1);
        if (!hasCurrentExampleFiles(project, item.kind, { exact:true })) {
          throw failure("EXAMPLE_INVALID", `Installed example ${item.spec.name} failed validation.`, 500);
        }
        item.project = project;
      }
    } catch (error) {
      store.projects = prevProjects;
      store.examples = prevExamples;
      store.examplesPrompt = prevExamplesPrompt;
      for (const dir of promotedDirs.reverse()) {
        try { fs.rmSync(dir, { recursive:true, force:true }); } catch { /* Best-effort rollback. */ }
      }
      throw error;
    }

    // Phase 4: All replacements succeeded and validated — commit unarchives, timestamps, retirements, detachments, and save.
    let resolvedAnchor = anchor;
    if (anchorBelowOwn) {
      const detachedIds = new Set(toDetach.map(p => p.id));
      const ownTimes = store.projects
        .filter(p => (!p.example || detachedIds.has(p.id)) && !p.myCanvases && !p.quickLines)
        .map(p => Number(p.lastOpenedAt) || 0)
        .filter(t => t > 0);
      const minOwn = ownTimes.length ? Math.min(...ownTimes) : 0;
      resolvedAnchor = minOwn ? minOwn - (minOwn > 10 ? 10 : 1) : Date.now();
    }
    for (const [i, item] of plan.entries()) {
      if (item.reuse && item.reuse.archived) {
        item.reuse.archived = false;
        delete item.reuse.archivedAt;
      }
      if (resolvedAnchor !== null) {
        item.project.lastOpenedAt = resolvedAnchor - 2 + i;
      }
    }

    for (const stale of toRetire) {
      try { onRetire?.(stale); } catch { /* Best-effort stop before removing retired demo. */ }
      purgeOwnedExampleDirs(store, stale, resolvedRoot);
      if (!stale.myCanvases && !stale.quickLines) {
        store.projects = store.projects.filter(p => p.id !== stale.id);
      }
    }

    for (const preserved of toDetach) {
      delete preserved.example;
      delete preserved.exampleVersion;
      delete preserved.exampleOwnedDirs;
    }

    if (markAccepted && hasAllCurrentExamples(store)) {
      store.examples = VERSION;
      store.examplesPrompt = 0;
    } else if (hasAllCurrentExamples(store) && store.examplesPrompt) {
      store.examplesPrompt = 0;
    }
    store.save();
    return plan.map(item => item.project);
  } finally {
    for (const dir of stagedDirs) {
      if (pathExistsOrSymlink(dir)) {
        try { fs.rmSync(dir, { recursive:true, force:true }); } catch { /* Best-effort staging cleanup. */ }
      }
    }
  }
}

// Adds one example, brings back an existing current one, or safely replaces/detaches a stale v1/v2 demo. `root` is where example folders go.
function addExample(store, kind, { root = path.join(store.directory, "examples"), now = new Date(), templates = TEMPLATES, onRetire = null } = {}) {
  const [project] = installExamplesBatch(store, [kind], { root, now, templates, onRetire });
  return project;
}

// Auto-seeds all 3 current examples on a fresh install (or retryable incomplete fresh install),
// or records a persistent upgrade offer (examplesPrompt = VERSION) on an existing installation without force-injecting projects.
function seedExamples(store, { hasUserContent = false, ...options } = {}) {
  for (const old of store.projects.filter(p => p.example && !KINDS.includes(p.example))) store.forget(old.id);
  if ((store.examples || 0) >= VERSION) return [];
  const hasOwnProject = store.projects.some(p => !p.myCanvases && !p.quickLines && !p.example);
  const hasAnyRegularProject = store.projects.some(p => !p.myCanvases && !p.quickLines);
  const initialFresh = Boolean(store.fresh) && (store.examples || 0) === 0 && !hasUserContent && !hasAnyRegularProject;
  const retryableFresh = (store.examples || 0) === 0 && store.examplesPrompt === VERSION && !hasUserContent && !hasOwnProject;

  if (initialFresh || retryableFresh) {
    const made = [], now = Date.now();
    let failed = 0;
    for (const [i, kind] of ["deck", "class", "app"].entries()) {
      try {
        const project = addExample(store, kind, options);
        project.lastOpenedAt = now - 2 + i;
        made.push(project);
      } catch (error) {
        failed++;
        process.emitWarning(`PenEcho could not add the ${kind} example: ${error.message}`);
      }
    }
    if (failed === 0 && hasAllCurrentExamples(store)) {
      store.examples = VERSION;
      store.examplesPrompt = 0;
    } else {
      store.examples = 0;
      store.examplesPrompt = VERSION;
    }
    store.save();
    return made;
  }

  store.examples = VERSION;
  store.examplesPrompt = VERSION;
  store.save();
  return [];
}

function examplesOfferOf(store, { skipFsCheck = false } = {}) {
  if (!store || store.examplesPrompt !== VERSION) return null;
  if (hasAllCurrentExamples(store, { skipFsCheck })) {
    if (!skipFsCheck) {
      store.examplesPrompt = 0;
      store.save();
    }
    return null;
  }
  return {
    version:VERSION,
    items:KINDS.map(kind => ({
      kind,
      name:EXAMPLES[kind].name,
      lines:EXAMPLES[kind].lines,
      meta:EXAMPLES[kind].meta,
    })),
  };
}

function acceptExamplesOffer(store, options = {}) {
  if (!examplesOfferOf(store)) {
    throw failure("OFFER_NOT_PENDING", "This example offer is no longer available.", 409);
  }
  return installExamplesBatch(store, ["deck", "class", "app"], {
    ...options,
    anchorBelowOwn:true,
    markAccepted:true,
  });
}

function dismissExamplesOffer(store) {
  store.examples = Math.max(store.examples || 0, VERSION);
  store.examplesPrompt = 0;
  store.save();
  return { ok:true };
}

module.exports = {
  addExample,
  seedExamples,
  examplesOfferOf,
  acceptExamplesOffer,
  dismissExamplesOffer,
  isCurrentExample,
  isUntouchedLegacyExample,
  purgeOwnedExampleDirs,
  chooseExamplePaths,
  hasAllCurrentExamples,
  hasCurrentExampleFiles,
  fill,
  stamp,
  EXAMPLES,
  LEGACY_NAMES,
  KINDS,
  VERSION,
};
