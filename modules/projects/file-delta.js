"use strict";

// A relist preserves untouched objects but can move a replacement to the end.
// Compare identities, including the linked tail of the actual file list. This
// also works without a watcher hint or when it names a different baseline.
// A large reorder / fresh walk is cheaper and safer to rebuild.
function editsBetween(before, after, same = (a, b) => a === b) {
  const edits = [], removed = [], added = [];
  let i = 0, j = 0, budget = 64;
  if (Math.abs(before.length - after.length) > budget) return null;
  while (before !== after && (i < before.length || j < after.length)) {
    if (i < before.length && j < after.length && same(before[i], after[j])) {
      i++;
      j++;
      continue;
    }
    // Resynchronize on a common row. Prefer a replacement over a long
    // insertion followed by a deletion. Bound the search even for a full walk.
    let left = 0, right = 0;
    match: for (let distance = 1; ; distance++) {
      if (distance > budget) return null;
      for (left = Math.min(distance, before.length - i); left >= 0; left--) {
        right = distance - left;
        if (j + right > after.length) continue;
        if (i + left === before.length && j + right === after.length) break match;
        if (i + left < before.length && j + right < after.length && same(before[i + left], after[j + right])) break match;
      }
    }
    const insert = after.slice(j, j + right);
    edits.push({ at:j, count:left, insert });
    removed.push(...before.slice(i, i + left));
    added.push(...insert);
    i += left;
    j += right;
    budget -= left + right;
  }
  return { edits, removed, added };
}

// Keep the order of the source snapshot, even for equal timestamps.
function spliceRows(rows, delta, project) {
  if (!delta.edits.length) return rows;
  const next = rows.slice();
  for (const { at, count, insert } of delta.edits) next.splice(at, count, ...insert.map(project));
  return next;
}

// The shelf key uses sorted per-row strings. Keep its exact bytes without
// re-hashing or sorting thousands of rows on every write.
function sortedParts(previous, delta, part) {
  const removed = delta.removed.map(part).sort(), added = delta.added.map(part).sort();
  if (removed.length === added.length && removed.every((x, i) => x === added[i])) return previous;
  const next = previous.slice();
  function position(value) {
    let from = 0, to = next.length;
    while (from < to) {
      const mid = (from + to) >>> 1;
      if (next[mid] < value) from = mid + 1;
      else to = mid;
    }
    return from;
  }
  for (const value of removed) next.splice(position(value), 1);
  for (const value of added) next.splice(position(value), 0, value);
  return next;
}

module.exports = { editsBetween, spliceRows, sortedParts };
