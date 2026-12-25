"use strict";
// Joining two versions of one file that both started from the same copy.
//
// A project kept in PenEcho Cloud can change on this computer and in Cloud between two rounds of sync. The owner's rule:
// merge; when that cannot be done, local first, without asking (PE-578): a clash keeps this computer's stretch (engine.js).
// This file is the "merge" half and writes nothing.
//
//   merge3        the engine: any two lists against the list they both came from
//   mergeText     a text file, line by line (MEMORY.md, a work's detail file, a note)
//   mergeLineFile a line's own Markdown file, piece by piece, so two Asks added on two sides both stay, in time order
//   mergeFile     picks one of them by the file's path; null when a file of that kind cannot be merged here
//
// What counts as a clash: both sides changed or removed the same stretch of the old copy, differently.
// What does not: both sides ADDED something at the same spot. For a list of lines or of Asks that is two additions, and both are kept.
const { diffArrays } = require("diff");

const same = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);

// What one side did, as replacements of stretches of the old copy: [{ from, to, items }].
function changes(base, side) {
  const out = [];
  let at = 0, open = null;
  for (const part of diffArrays(base, side)) {
    if (!part.added && !part.removed) { at += part.value.length; open = null; continue; }
    if (!open) { open = { from:at, to:at, items:[] }; out.push(open); }
    if (part.removed) { open.to += part.value.length; at += part.value.length; }
    else open.items.push(...part.value);
  }
  return out;
}

// One side's version of the old copy's stretch [from, to).
function sideOf(base, list, from, to) {
  const out = [];
  let at = from;
  for (const change of list) { out.push(...base.slice(at, change.from), ...change.items); at = change.to; }
  out.push(...base.slice(at, to));
  return out;
}

// `both({ was, mine, theirs })` is asked whenever the two sides touched the same stretch differently.
// It returns the items to keep, or nothing for a clash. A clash keeps `mine` in place and is listed in `conflicts`.
function merge3(base, mine, theirs, { both = null } = {}) {
  const A = changes(base, mine), B = changes(base, theirs), out = [], conflicts = [];
  let i = 0, j = 0, at = 0;
  while (i < A.length || j < B.length) {
    const from = Math.min(A[i] ? A[i].from : Infinity, B[j] ? B[j].from : Infinity);
    let to = from;
    const a = [], b = [];
    for (;;) {
      // A change belongs to this stretch when it starts inside it, or at its very start (two additions at one spot).
      const touches = change => change && (change.from < to || change.from === from);
      if (touches(A[i])) { to = Math.max(to, A[i].to); a.push(A[i++]); }
      else if (touches(B[j])) { to = Math.max(to, B[j].to); b.push(B[j++]); }
      else break;
    }
    out.push(...base.slice(at, from));
    const was = base.slice(from, to), m = sideOf(base, a, from, to), t = sideOf(base, b, from, to);
    if (!b.length || same(m, t)) out.push(...m);
    else if (!a.length) out.push(...t);
    else {
      const settled = both ? both({ was, mine:m, theirs:t }) : null;
      if (settled) out.push(...settled);
      else { conflicts.push({ at:out.length, was, mine:m, theirs:t }); out.push(...m); }
    }
    at = to;
  }
  out.push(...base.slice(at));
  return { items:out, conflicts };
}

const lines = text => text ? text.split(/(?<=\n)/) : [];
const closed = list => list.length && !list[list.length - 1].endsWith("\n") ? [...list.slice(0, -1), `${list[list.length - 1]}\n`] : list;

// Lines added by both sides at one spot are both kept, mine first.
function mergeText(base, mine, theirs) {
  if (mine === theirs || theirs === base) return { text:mine, clean:true };
  if (mine === base) return { text:theirs, clean:true };
  const merged = merge3(lines(base), lines(mine), lines(theirs), { both:({ was, mine:m, theirs:t }) => was.length ? null : [...closed(m), ...t] });
  return { text:merged.items.join(""), clean:merged.conflicts.length === 0 };
}

// ---------- A line's file ----------
// ---                         front matter: one fact a row (status, who, finished…). PenEcho rewrites these.
// # Title, the status block   the head. PenEcho rewrites the status block.
// ## Ask · 2026-11-09 02:26   then one piece per "## " heading: an Ask, a note, a Work, an answer.
function pieces(text) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const rest = front ? text.slice(front[0].length) : text;
  const cut = rest.search(/^## /m);
  // Each piece ends with one blank line. The last piece of a file has none, and gains one the moment anything is added after it:
  // on both sides at once that would read as one piece changed two ways, and two Asks added on two sides could not be joined.
  return { front:front ? front[1].split("\n") : null, head:cut < 0 ? rest : rest.slice(0, cut), blocks:cut < 0 ? [] : rest.slice(cut).split(/(?=^## )/m).map(apart) };
}

// The rows PenEcho keeps are not the user's words: where both sides changed one, the newer file's row is taken.
function mergeFront(base, mine, theirs, mineNewer) {
  const flat = list => list.every(row => /^[A-Za-z][\w-]*:/.test(row));
  if (!flat(mine) || !flat(theirs) || !flat(base)) {
    const merged = mergeText(base.join("\n"), mine.join("\n"), theirs.join("\n"));
    return merged.clean ? merged.text.split("\n") : mineNewer ? mine : theirs;
  }
  const key = row => row.slice(0, row.indexOf(":"));
  const rows = list => new Map(list.map(row => [key(row), row]));
  const B = rows(base), M = rows(mine), T = rows(theirs), out = [];
  for (const name of new Set([...M.keys(), ...T.keys(), ...B.keys()])) {
    const was = B.get(name), m = M.get(name), t = T.get(name);
    const row = m === t || t === was ? m : m === was ? t : mineNewer ? m : t;
    if (row !== undefined) out.push(row);
  }
  return out;
}

// When a piece was written: the date in its heading. A Work or an answer has none and stays with the Ask before it.
const stamp = block => { const found = /^## [^\n]*?(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(block); return found ? `${found[1]} ${found[2] || "00:00"}` : null; };
function runs(blocks) {
  const out = [];
  for (const block of blocks) { const at = stamp(block); if (at || !out.length) out.push({ at, blocks:[block] }); else out[out.length - 1].blocks.push(block); }
  return out;
}
// Appending a section may add several blank lines after the previous one.
// They are separators, not edits to that section that should hide new Asks.
const apart = block => `${block.replace(/\n*$/, "")}\n\n`;
function inTime(mine, theirs) {
  const a = runs(mine), b = runs(theirs), out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const theirsFirst = i >= a.length || (j < b.length && a[i].at && b[j].at && b[j].at < a[i].at);
    out.push(...(theirsFirst ? b[j++] : a[i++]).blocks.map(apart));
  }
  return out;
}

// `mineNewer`: whether this computer's copy was saved later than Cloud's. It only settles rows and the head PenEcho keeps itself.
function mergeLineFile(base, mine, theirs, { mineNewer = true } = {}) {
  if (mine === theirs || theirs === base) return { text:mine, clean:true };
  if (mine === base) return { text:theirs, clean:true };
  const B = pieces(base), M = pieces(mine), T = pieces(theirs);
  const front = M.front && T.front ? mergeFront(B.front || [], M.front, T.front, mineNewer) : (mineNewer ? M.front : T.front) || M.front || T.front;
  const head = mergeText(B.head, M.head, T.head);
  const body = merge3(B.blocks, M.blocks, T.blocks, { both({ was, mine:m, theirs:t }) {
    if (!was.length) return inTime(m, t);
    // One piece edited on both sides: try again inside it, line by line.
    if (was.length === 1 && m.length === 1 && t.length === 1) { const inner = mergeText(was[0], m[0], t[0]); return inner.clean ? [inner.text] : null; }
    return null;
  } });
  const text = `${front ? `---\n${front.join("\n")}\n---\n` : ""}${head.clean ? head.text : mineNewer ? M.head : T.head}${body.items.join("")}`.replace(/\n{2,}$/, "\n");
  return { text, clean:body.conflicts.length === 0 };
}

// Which files can be merged here, by where they are in the project's documents folder.
const kindOf = path => /^topics\/[^/]+\.md$/i.test(path) ? "line" : /\.(md|markdown|txt)$/i.test(path) ? "text" : /\.penecho\.json$/i.test(path) ? "canvas" : null;

// Returns { text, clean }, or null when the file is of a kind this cannot merge (a Canvas is merged by canvas-file.js; anything else is kept twice).
function mergeFile(path, base, mine, theirs, options = {}) {
  const kind = kindOf(path);
  if (kind === "line") return mergeLineFile(base, mine, theirs, options);
  if (kind === "text") return mergeText(base, mine, theirs);
  return null;
}

// ---------- Projected Task merge (active-tasks-v1) ----------
// Merges a remote projected Task file (from penecho.ai) against a projected merge base back into the
// full local Task file, keeping local-only front matter, head comments, dropped sections (Brief, Parts,
// Logs, Orchestrator review), and local-only lines inside blocks (Run links, How it was done, logs).
const ABOVE_KEEP_HEAD = /^## (Questions for you|Decided by you|Answered for you)[ \t]*$/;
const FRONT_KEY_LINE = /^([A-Za-z0-9][A-Za-z0-9 _-]*):/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;
const RESULT_OPEN = /^<!--\s*result(?::[^>]*)?\s*-->$/;
const RESULT_CLOSE = /^<!--\s*\/result\s*-->$/;
const STATUS_BLOCK = /<!--\s*status:[^>]*-->[\s\S]*?<!--\s*\/status\s*-->/;
const ABOVE_LOCAL_HEAD = /^## (Brief|Handoffs between agents|Parts)[ \t]*$/;

function normNewlines(text) {
  return String(text || "").replace(/\r\n?/g, "\n");
}

function piecesSafe(text) {
  const src = normNewlines(text);
  const frontMatch = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(src);
  const rest = frontMatch ? src.slice(frontMatch[0].length) : src;
  const rawLines = rest.split("\n");
  const cuts = [];
  let fence = null, inResult = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i], trimmed = line.trim();
    if (fence) {
      const close = new RegExp(`^[ \\t]{0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
      if (close.test(line)) fence = null;
      continue;
    }
    const fm = FENCE_OPEN.exec(line);
    if (fm) { fence = fm[1]; continue; }
    if (RESULT_OPEN.test(trimmed)) { inResult++; continue; }
    if (RESULT_CLOSE.test(trimmed) && inResult > 0) { inResult--; continue; }
    if (inResult === 0 && /^## /.test(line)) cuts.push(i);
  }
  const front = frontMatch ? frontMatch[1].split("\n") : null;
  if (!cuts.length) return { front, head:rest, blocks:[] };
  const head = `${rawLines.slice(0, cuts[0]).join("\n").replace(/\n*$/, "")}\n\n`.replace(/^\n+/, "");
  const blocks = cuts.map((start, idx) => apart(rawLines.slice(start, cuts[idx + 1] ?? rawLines.length).join("\n")));
  return { front, head, blocks };
}

function frontMap(list) {
  const map = new Map(), order = [];
  for (const row of list || []) {
    const m = FRONT_KEY_LINE.exec(row);
    if (!m) return null;
    const key = m[1];
    if (!map.has(key)) order.push(key);
    map.set(key, row);
  }
  return { map, order };
}

function mergeProjectedFront(base, localFull, localProj, remote, mineNewer) {
  if (!localFull && !remote) return null;
  if (!localFull) return remote;
  if (!remote) return localFull;
  const B = frontMap(base || []), LF = frontMap(localFull), LP = frontMap(localProj || []), R = frontMap(remote);
  if (!B || !LF || !LP || !R) {
    const merged = mergeText((base || []).join("\n"), (localProj || []).join("\n"), remote.join("\n"));
    return merged.clean && merged.text === (localProj || []).join("\n") ? localFull : (mineNewer ? localFull : remote);
  }
  const out = [];
  const seen = new Set();
  for (const key of LF.order) {
    seen.add(key);
    const lf = LF.map.get(key), b = B.map.get(key), lp = LP.map.get(key), r = R.map.get(key);
    // Key absent from projected base, local projection, and remote: local-only metadata, always preserve verbatim.
    if (b === undefined && lp === undefined && r === undefined) { out.push(lf); continue; }
    if (r === lp || r === b) { out.push(lf); continue; }
    if (lp === b) {
      if (r !== undefined) out.push(r);
      // Only remove if the key was projected (in base/lp) and remote deleted it.
      continue;
    }
    const chosen = mineNewer ? lf : (r !== undefined ? r : lf);
    out.push(chosen);
  }
  for (const key of R.order) {
    if (seen.has(key)) continue;
    const b = B.map.get(key), lp = LP.map.get(key), r = R.map.get(key);
    if (r === b || r === lp) continue;
    if (lp === b || !mineNewer) out.push(r);
  }
  return out;
}

const titleOfHead = head => (/^# (.+)$/m.exec(head || "") || [])[1] ?? "";
const statusOfHead = head => (STATUS_BLOCK.exec(head || "") || [])[0] ?? "";

function mergeProjectedHead(baseHead, localFullHead, localProjHead, remoteHead, mineNewer) {
  let out = localFullHead || "";
  const bTitle = titleOfHead(baseHead), lpTitle = titleOfHead(localProjHead), rTitle = titleOfHead(remoteHead);
  if (rTitle !== bTitle && rTitle !== lpTitle && (lpTitle === bTitle || !mineNewer)) {
    if (/^# .+$/m.test(out)) out = out.replace(/^# .+$/m, `# ${rTitle}`);
    else out = `# ${rTitle}\n\n${out}`;
  }
  const bStatus = statusOfHead(baseHead), lpStatus = statusOfHead(localProjHead), rStatus = statusOfHead(remoteHead);
  if (rStatus && rStatus !== bStatus && rStatus !== lpStatus && lpStatus === bStatus) {
    if (STATUS_BLOCK.test(out)) out = out.replace(STATUS_BLOCK, rStatus);
    else if (/^# .+$/m.test(out)) out = out.replace(/^# .+$/m, m => `${m}\n\n${rStatus}`);
    else out = `${rStatus}\n\n${out}`;
  }
  return out ? `${out.replace(/\n*$/, "")}\n\n` : "";
}

const trimBlockLines = block => normNewlines(block).replace(/\n+$/, "").split("\n");

function lineMatchesProjected(rawLine, projLine) {
  const r = rawLine.trimEnd(), p = projLine.trimEnd();
  if (r === p || rawLine.trim() === projLine.trim()) return true;
  const stripped = r.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").trim();
  const pNorm = p.replace(/\s+/g, " ").trim();
  return Boolean(stripped && stripped === pNorm);
}

// Line-level 3-way merge of a single projected block back into its full local raw block,
// anchoring every local-only line (Run links, How it was done, logs, HTML comments, fences) at its gap.
function mergeProjectedBlock(baseBlock, localRawBlock, localProjBlock, remoteBlock) {
  const baseNorm = apart(baseBlock), lpNorm = apart(localProjBlock), rNorm = apart(remoteBlock);
  if (rNorm === lpNorm || rNorm === baseNorm) return { text:apart(localRawBlock), clean:true };
  const rawLines = trimBlockLines(localRawBlock);
  const lpLines = trimBlockLines(localProjBlock);
  const bLines = trimBlockLines(baseBlock);
  const rLines = trimBlockLines(remoteBlock);
  const bound = [];
  const anchors = Array.from({ length:lpLines.length + 1 }, () => []);
  let p = 0;
  for (let j = 0; j < rawLines.length; j++) {
    if (p < lpLines.length && lineMatchesProjected(rawLines[j], lpLines[p])) {
      bound.push(rawLines[j]);
      p++;
    } else {
      anchors[p].push(rawLines[j]);
    }
  }
  // If we could not align all projected lines sequentially, keep local-only lines by doing a text merge and preserving unmatched suffix/comments.
  if (bound.length !== lpLines.length) {
    const fallback = mergeText(bLines.join("\n"), lpLines.join("\n"), rLines.join("\n"));
    if (rLines.join("\n") === bLines.join("\n")) return { text:apart(localRawBlock), clean:true };
    if (fallback.clean) {
      const keptLocalOnly = [];
      for (const grp of anchors) keptLocalOnly.push(...grp);
      const tail = keptLocalOnly.filter(l => l.trim()).join("\n");
      const combined = tail ? `${fallback.text.replace(/\n+$/, "")}\n\n${tail}` : fallback.text;
      return { text:apart(combined), clean:true };
    }
    return { text:apart(localRawBlock), clean:false };
  }
  const A = changes(bLines, lpLines), C = changes(bLines, rLines);
  const out = [];
  let i = 0, j = 0, at = 0, mCursor = 0, nextAnchor = 0, conflicts = 0;
  const emitAnchorsUpTo = k => { while (nextAnchor <= k && nextAnchor < anchors.length) { out.push(...anchors[nextAnchor]); nextAnchor++; } };
  while (i < A.length || j < C.length) {
    const from = Math.min(A[i] ? A[i].from : Infinity, C[j] ? C[j].from : Infinity);
    let to = from;
    const a = [], c = [];
    for (;;) {
      const touches = ch => ch && (ch.from < to || ch.from === from);
      if (touches(A[i])) { to = Math.max(to, A[i].to); a.push(A[i++]); }
      else if (touches(C[j])) { to = Math.max(to, C[j].to); c.push(C[j++]); }
      else break;
    }
    for (let u = at; u < from; u++) { emitAnchorsUpTo(mCursor); out.push(bound[mCursor]); mCursor++; }
    const m = sideOf(bLines, a, from, to), t = sideOf(bLines, c, from, to), mCount = m.length;
    if (!c.length || same(m, t)) {
      for (let u = 0; u < mCount; u++) { emitAnchorsUpTo(mCursor); out.push(bound[mCursor]); mCursor++; }
    } else if (!a.length) {
      if (mCount === 0) {
        emitAnchorsUpTo(mCursor);
        out.push(...t);
      } else {
        for (let u = 0; u < mCount; u++) emitAnchorsUpTo(mCursor + u);
        out.push(...t);
        mCursor += mCount;
      }
    } else if (from === to) {
      emitAnchorsUpTo(mCursor);
      for (let u = 0; u < mCount; u++) { out.push(bound[mCursor]); mCursor++; if (u + 1 < mCount) emitAnchorsUpTo(mCursor); }
      out.push(...t);
    } else {
      conflicts++;
      for (let u = 0; u < mCount; u++) { emitAnchorsUpTo(mCursor); out.push(bound[mCursor]); mCursor++; }
    }
    at = to;
  }
  for (let u = at; u < bLines.length; u++) { emitAnchorsUpTo(mCursor); out.push(bound[mCursor]); mCursor++; }
  emitAnchorsUpTo(bound.length);
  return { text:apart(out.join("\n").replace(/\n{3,}/g, "\n\n")), clean:conflicts === 0 };
}

function splitAboveAndSteps(blocks) {
  const above = new Map(), aboveOrder = [], steps = [];
  for (const block of blocks) {
    const first = block.split("\n", 1)[0];
    if (ABOVE_KEEP_HEAD.test(first)) {
      const key = first.trim();
      if (!above.has(key)) aboveOrder.push(key);
      above.set(key, apart(block));
    } else {
      steps.push(apart(block));
    }
  }
  return { above, aboveOrder, steps };
}

function mergeProjectedTask({ base = "", localFull = "", localProjected = "", remote = "", projectBlock, mineNewer = true } = {}) {
  const lf = normNewlines(localFull), lp = normNewlines(localProjected), b = normNewlines(base), r = normNewlines(remote);
  if (r === b || r === lp) return { text:lf, clean:true };
  const B = piecesSafe(b), LF = piecesSafe(lf), LP = piecesSafe(lp), R = piecesSafe(r);
  const front = mergeProjectedFront(B.front, LF.front, LP.front, R.front, mineNewer);
  const head = mergeProjectedHead(B.head, LF.head, LP.head, R.head, mineNewer);

  const Ba = splitAboveAndSteps(B.blocks), LFa = splitAboveAndSteps(LF.blocks), LPa = splitAboveAndSteps(LP.blocks), Ra = splitAboveAndSteps(R.blocks);
  let conflicts = 0;
  // Merge kept "above" sections (Questions for you, Decided by you, Answered for you) keyed by heading.
  const mergedAbove = [];
  const aboveKeys = [...new Set([...LFa.aboveOrder, ...Ra.aboveOrder])];
  for (const key of aboveKeys) {
    const bv = Ba.above.get(key) || "", lfv = LFa.above.get(key) || "", lpv = LPa.above.get(key) || "", rv = Ra.above.get(key) || "";
    if (!rv && !lfv) continue;
    if (rv === bv || rv === lpv) { if (lfv) mergedAbove.push(lfv); continue; }
    if (!lfv) { mergedAbove.push(rv); continue; }
    if (!rv) { if (lpv !== bv) mergedAbove.push(lfv); continue; }
    const mb = mergeProjectedBlock(bv || lpv, lfv, lpv || bv, rv);
    if (!mb.clean) conflicts++;
    mergedAbove.push(mb.text);
  }

  // Partition local full step blocks into kept (with exact projection) and dropped (local-only, anchored to their gap).
  const keptLocal = [];
  const anchors = [[]];
  for (const rawBlock of LFa.steps) {
    const proj = String(projectBlock(rawBlock) || "").trim();
    if (!proj) {
      anchors[keptLocal.length].push(apart(rawBlock));
    } else {
      keptLocal.push({ raw:apart(rawBlock), proj:apart(proj) });
      anchors.push([]);
    }
  }
  const bSteps = Ba.steps.map(apart), lpSteps = keptLocal.map(x => x.proj), rSteps = Ra.steps.map(apart);
  const A = changes(bSteps, lpSteps), C = changes(bSteps, rSteps);
  const outSteps = [];
  let i = 0, j = 0, at = 0, mCursor = 0, nextAnchor = 0;
  const emitAnchorsUpTo = k => { while (nextAnchor <= k && nextAnchor < anchors.length) { outSteps.push(...anchors[nextAnchor]); nextAnchor++; } };
  while (i < A.length || j < C.length) {
    const from = Math.min(A[i] ? A[i].from : Infinity, C[j] ? C[j].from : Infinity);
    let to = from;
    const a = [], c = [];
    for (;;) {
      const touches = ch => ch && (ch.from < to || ch.from === from);
      if (touches(A[i])) { to = Math.max(to, A[i].to); a.push(A[i++]); }
      else if (touches(C[j])) { to = Math.max(to, C[j].to); c.push(C[j++]); }
      else break;
    }
    for (let u = at; u < from; u++) { emitAnchorsUpTo(mCursor); outSteps.push(keptLocal[mCursor].raw); mCursor++; }
    const m = sideOf(bSteps, a, from, to), t = sideOf(bSteps, c, from, to), mCount = m.length;
    if (!c.length || same(m, t)) {
      for (let u = 0; u < mCount; u++) { emitAnchorsUpTo(mCursor); outSteps.push(keptLocal[mCursor].raw); mCursor++; }
    } else if (!a.length) {
      if (mCount === 0) {
        emitAnchorsUpTo(mCursor);
        outSteps.push(...t.map(apart));
      } else if (mCount === 1 && t.length === 1) {
        emitAnchorsUpTo(mCursor);
        const mb = mergeProjectedBlock(bSteps[from], keptLocal[mCursor].raw, keptLocal[mCursor].proj, t[0]);
        if (!mb.clean) conflicts++;
        outSteps.push(mb.text);
        mCursor++;
      } else {
        for (let u = 0; u < mCount; u++) emitAnchorsUpTo(mCursor + u);
        outSteps.push(...t.map(apart));
        mCursor += mCount;
      }
    } else if (from === to) {
      // Both sides added steps at the same spot: interleave in time order while keeping full local raw blocks & their anchors.
      emitAnchorsUpTo(mCursor);
      const localSlice = [];
      for (let u = 0; u < mCount; u++) {
        localSlice.push(keptLocal[mCursor].raw);
        mCursor++;
        if (u + 1 < mCount) {
          while (nextAnchor <= mCursor && nextAnchor < anchors.length) {
            for (const anc of anchors[nextAnchor]) localSlice.push(anc);
            nextAnchor++;
          }
        }
      }
      outSteps.push(...inTime(localSlice, t.map(apart)));
    } else if (to - from === 1 && mCount === 1 && t.length === 1) {
      emitAnchorsUpTo(mCursor);
      const mb = mergeProjectedBlock(bSteps[from], keptLocal[mCursor].raw, keptLocal[mCursor].proj, t[0]);
      if (!mb.clean) conflicts++;
      outSteps.push(mb.text);
      mCursor++;
    } else {
      conflicts++;
      for (let u = 0; u < mCount; u++) { emitAnchorsUpTo(mCursor); outSteps.push(keptLocal[mCursor].raw); mCursor++; }
    }
    at = to;
  }
  for (let u = at; u < bSteps.length; u++) { emitAnchorsUpTo(mCursor); outSteps.push(keptLocal[mCursor].raw); mCursor++; }
  emitAnchorsUpTo(keptLocal.length);

  // Place merged kept-above sections right after leading local-only above sections (Brief, Handoffs, Parts).
  const lead = [];
  while (outSteps.length && ABOVE_LOCAL_HEAD.test(outSteps[0].split("\n", 1)[0])) lead.push(outSteps.shift());
  const body = [...lead, ...mergedAbove, ...outSteps].join("");
  const frontText = front ? `---\n${front.join("\n")}\n---\n` : "";
  const rendered = `${frontText}${head && frontText ? "\n" : ""}${head}${body}`.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "\n");
  return { text:rendered, clean:conflicts === 0 };
}

module.exports = { merge3, mergeText, mergeLineFile, mergeFile, mergeProjectedTask, kindOf };
