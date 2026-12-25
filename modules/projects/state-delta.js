"use strict";
// Local and Cloud readers own separate history maps and share only the wire format.
// A page that holds the whole state asks again with ?base=, the tag of the state it holds, and is sent only what changed since (PE-595):
// the lines, files and token records that differ, and any other part that differs, whole. Before, every open page took the whole
// state again on each poll that found anything changed: 13 MB on a big folder, every two seconds while agents work.
// A tag names one state as it was made, so two states with the same rev are still told apart; a page whose tag is not kept gets the whole state.
const SENT_KEPT = 4, LIGHT_KEPT = 32, BOOT = Math.random().toString(36).slice(2, 8);
const CHANGE_LISTS = [["lines", "id"], ["landed", "id"], ["backlog", "id"], ["files", "path"]], TOKEN_LISTS = [["records", "workId"], ["starts", "workId"]];
const isTokens = t => !!t && typeof t === "object" && !Array.isArray(t);
const tokenRest = tokens => { const rest = { ...tokens }; for (const [name] of TOKEN_LISTS) if (Array.isArray(rest[name])) delete rest[name]; return rest; };
const stateTags = new WeakMap(), partJson = new WeakMap(), itemJson = new WeakMap();
let tagCount = 0;
const tagOf = state => { let tag = stateTags.get(state); if (!tag) { tag = `${state.rev}.${BOOT}.${(++tagCount).toString(36)}`; stateTags.set(state, tag); } return tag; };
const jsonOf = (owner, part, value) => { let all = partJson.get(owner); if (!all) partJson.set(owner, all = new Map()); if (!all.has(part)) all.set(part, JSON.stringify(value) ?? "null"); return all.get(part); };
// A file's item is never changed once made (makeState keeps it while the file is as it was), so its text is kept with it.
const fileJson = new WeakMap();
const fileText = x => { let text = fileJson.get(x); if (text === undefined) fileJson.set(x, text = JSON.stringify(x)); return text; };
function jsonByKey(list, key) {
  let all = itemJson.get(list);
  if (!all) { all = new Map(); const text = key === "path" ? fileText : JSON.stringify; for (const x of list) all.set(x?.[key], text(x)); itemJson.set(list, all); }
  return all;
}
// One list's changes: the items that differ, and the keys in order when which items there are, or their order, changed. A line is never
// changed once it is in a state (keptLines), so the same object is the same line; files and token records are made anew each time and
// are compared as text. A list whose keys repeat is sent whole.
function listChanges(was, now, key, sameObjects) {
  if (was === now) return null;
  // One pass per list. Even a formerly ambiguous list needs full replacement:
  // there is no unique item for a client to patch by that key.
  const before = sameObjects ? new Map() : jsonByKey(was, key);
  if (sameObjects) for (const row of was) before.set(row?.[key], row);
  if (before.size !== was.length || before.has(undefined)) return { all:now };
  const keys = [], seen = new Set(), put = [];
  const current = sameObjects ? null : jsonByKey(now, key);
  let order = now.length !== was.length;
  for (let i = 0; i < now.length; i++) {
    const row = now[i], id = row?.[key];
    if (typeof id !== "string" || seen.has(id)) return { all:now };
    seen.add(id);
    keys.push(id);
    if (!order && id !== was[i]?.[key]) order = true;
    const old = before.get(id);
    if (sameObjects ? old !== row && (!old || JSON.stringify(old) !== JSON.stringify(row)) : old !== current.get(id)) put.push(row);
  }
  return order || put.length ? { ...(order ? keysChange(was.map(x => x?.[key]), keys, seen, before) : {}), put } : null;
}
// Which keys there are now: the ones gone and the new ones with where they go, while the others keep their order; else all of them.
// A file added to a folder of 10,000 is a few bytes, not the 10,000 names again.
function keysChange(wasKeys, keys, now, had) {
  const stay = wasKeys.filter(k => now.has(k)), common = keys.filter(k => had.has(k));
  if (stay.length !== common.length || stay.some((k, i) => k !== common[i])) return { keys };
  const drop = wasKeys.filter(k => !now.has(k)), insert = [];
  keys.forEach((k, i) => { if (!had.has(k)) insert.push([i, k]); });
  return drop.length + insert.length > keys.length / 2 ? { keys } : { ...(drop.length ? { drop } : {}), ...(insert.length ? { insert } : {}) };
}
function stateChanges(was, now) {
  const out = { format:now.format, delta:true, base:tagOf(was), rev:now.rev, tag:tagOf(now), set:{}, lists:{} }, listed = new Set(CHANGE_LISTS.map(([name]) => name));
  for (const part of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (part === "rev" || part === "tokens" || listed.has(part)) continue;
    if (jsonOf(was, part, was[part]) !== jsonOf(now, part, now[part])) out.set[part] = now[part] ?? null;
  }
  for (const [name, key] of CHANGE_LISTS) {
    // A light state has the files only when its page asked for them (light-state.js).
    const had = Array.isArray(was[name]), has = Array.isArray(now[name]);
    const changed = had && has ? listChanges(was[name], now[name], key, name !== "files") : has ? { all:now[name] } : had ? { gone:true } : null;
    if (changed) out.lists[name] = changed;
  }
  // The token records and starts are most of the token counts: each goes as a list. The rest goes whole when it changed, without them.
  // Which lists are split is decided by each state alone, so the text kept for a state is the same whatever it is compared with.
  const wasTokens = was.tokens, nowTokens = now.tokens;
  if (isTokens(wasTokens) && isTokens(nowTokens)) {
    if (jsonOf(was, "tokens", tokenRest(wasTokens)) !== jsonOf(now, "tokens", tokenRest(nowTokens))) out.set.tokens = tokenRest(nowTokens);
    for (const [name, key] of TOKEN_LISTS) {
      const had = Array.isArray(wasTokens[name]), has = Array.isArray(nowTokens[name]);
      const changed = had && has ? listChanges(wasTokens[name], nowTokens[name], key, false) : has ? { all:nowTokens[name] } : had ? { gone:true } : null;
      if (changed) out.lists[`tokens.${name}`] = changed;
    }
  } else if (wasTokens !== nowTokens && JSON.stringify(wasTokens) !== JSON.stringify(nowTokens)) {
    out.set.tokens = nowTokens ?? null;
    for (const [name] of TOKEN_LISTS) if (Array.isArray(wasTokens?.[name]) && !Array.isArray(nowTokens?.[name])) out.lists[`tokens.${name}`] = { gone:true };
  }
  return out;
}

// The whole state for a page that holds the state tagged `base`: only what changed when that one is still kept, else all of it (stateChanges).
// rev: the page lacks nothing of the state with this rev, so a tag this server does not know (PenEcho restarted) costs it nothing.
function stateSince(sent, projectId, state, base, { rev = "", shelfRev = String(state.rev || "") } = {}) {
  const tag = tagOf(state);
  if (base === tag) return { same:true, rev:state.rev, tag, shelfRev };
  const light = state.view === "light", id = light ? `${projectId}\u0001light` : projectId;
  const kept = sent.get(id) || [], was = base ? kept.find(x => tagOf(x) === base) : null;
  if (!kept.includes(state)) sent.set(id, [...kept, state].slice(light ? -LIGHT_KEPT : -SENT_KEPT));
  if (!was && rev && rev === state.rev) return { same:true, rev, shelfRev };
  if (!was) return { ...state, tag, shelfRev };
  // Made again with nothing in this view changed (even if state.rev moved for excluded parts like files): keep what the page has under the new tag/rev.
  const changes = stateChanges(was, state);
  return !Object.keys(changes.set).length && !Object.keys(changes.lists).length ? { same:true, rev:state.rev, tag, base, shelfRev } : { ...changes, shelfRev };
}

module.exports = { stateSince };
