"use strict";
// What Git keeps about a folder's branches, read without running Git.
const fs = require("node:fs");
const path = require("node:path");

const TRUNK_MS = 30000;
// What Git keeps about a repository's branches and checkout, read without running Git: HEAD (and the loose ref it points to),
// packed-refs, reftable, refs/heads and the remote's default. A change to any is a reason to ask Git again (watchTrunk). "" when the folder is not in a Git repo.
function findDotGit(code) {
  let dir = code;
  while (dir) {
    const dotGit = path.join(dir, ".git"), st = fs.statSync(dotGit, { throwIfNoEntry:false });
    if (st) return { dotGit, st, root:dir };
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
function gitRefsSig(code, { headOnly = false } = {}) {
  if (!code) return "";
  const stamp = file => { const st = fs.statSync(file, { throwIfNoEntry:false }); return st ? `${st.mtimeMs}:${st.size}` : "-"; };
  try {
    const found = findDotGit(code);
    if (!found) return "";
    let gitDir = found.dotGit, common = found.dotGit;
    if (found.st.isFile()) {
      const target = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(found.dotGit, "utf8"))?.[1]?.trim();
      if (!target) return "";
      gitDir = path.resolve(found.root, target);
      if (!headOnly) {
        try { common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim()); } catch { common = gitDir; }
      }
    }
    const headText = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (headOnly) return headText;
    const headRef = /^ref:\s*(.+)$/.exec(headText)?.[1]?.trim() || "";
    const headRefStamp = headRef && !headRef.includes("..") && !path.isAbsolute(headRef) ? stamp(path.join(common, headRef)) : "-";
    // Branch names with slashes (penecho/…, claude/…) live in subfolders under refs/heads. Recording folder stamps + entry names
    // catches a first commit or new branch even when git init and git commit land within the same filesystem timestamp tick.
    const heads = path.join(common, "refs", "heads"), headParts = [];
    const scanHeads = (dir, depth) => {
      const names = [];
      const subdirs = [];
      try {
        for (const e of fs.readdirSync(dir, { withFileTypes:true })) {
          names.push(e.name);
          if (e.isDirectory() && depth < 6) subdirs.push(path.join(dir, e.name));
        }
      } catch { /* No loose branches yet. */ }
      names.sort();
      headParts.push(`${stamp(dir)}:${names.join(",")}`);
      subdirs.sort();
      for (const sub of subdirs) scanHeads(sub, depth + 1);
    };
    scanHeads(heads, 0);
    return [headText, headRefStamp, stamp(path.join(common, "packed-refs")), stamp(path.join(common, "reftable", "tables.list")), stamp(path.join(common, "refs", "remotes", "origin", "HEAD")), ...headParts].join("|");
  } catch { return ""; }
}

// An unreadable checkout is not a negative result.
function noCheckout(code) {
  try {
    return fs.statSync(code).isDirectory() && !findDotGit(fs.realpathSync(code));
  } catch { return false; }
}

module.exports = { TRUNK_MS, gitRefsSig, noCheckout };
