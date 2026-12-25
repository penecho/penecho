"use strict";
const L = require("../../projects/layout.js");

// Use the same lifecycle inputs for the outer cache and the per-Task key.
// A held run can become primary without changing its step or session.
function runFields(run, primary) {
  return [run.stepId, run.agent, Boolean(run.autopilotChoosing), Boolean(run.workflowChoosing), run.workflowMarker?.id || "",
    run.started, run.workdir, run.sessionId || "", run.threadId || "", Boolean(run.stopping), Boolean(run.reserved),
    Boolean(run.inputClosed), Boolean(run.turnOver), Boolean(run.steer), run.asking ? JSON.stringify(run.asking) : "",
    run.launchId || "", run.setup || "", Boolean(run.autopilotPicked), run === primary];
}
function liveFields(run) {
  return [run.stepId, run.agent, run.sessionId, run.asking ? JSON.stringify(run.asking) : "", run.started || 0, run.workdir || "", run.setup || ""];
}

// Capture values, not mutable run/score objects. The maps are sparse: an
// idle project without scores, assignments, etc. has no entries at all.
function inputsBySlug({ prefix, owners, primary, live, orphans, stops, starts, git, apps, ratings, assigned, removed }) {
  const inputs = new Map();
  function add(slug, field, value) {
    let parts = inputs.get(slug);
    if (!parts) inputs.set(slug, parts = []);
    parts.push(field, value);
  }
  const slugOf = key => key.slice(prefix.length);
  for (const [key, runs] of owners) if (key.startsWith(prefix)) add(slugOf(key), "local", runs.map(run => runFields(run, primary.get(key))));
  for (const [key, all] of live) if (key.startsWith(prefix)) add(slugOf(key), "live", [...all.values()].map(liveFields));
  for (const entry of orphans || []) {
    const key = typeof entry === "string" ? entry : entry?.key;
    if (key?.startsWith(prefix)) add(slugOf(key), "orphan", [entry.stepId, entry.agent, entry.discoveryIncomplete, entry.started]);
  }
  for (const [key, count] of stops) if (key.startsWith(prefix)) add(slugOf(key), "stop", count);
  for (const key of starts.keys()) if (key.startsWith(prefix)) add(slugOf(key), "start", true);
  for (const [key, value] of git) if (key.startsWith(prefix)) add(slugOf(key), "git", [value.sig, value.diff]);
  for (const [slug, list] of apps) add(slug, "apps", list);
  for (const [slug, list] of ratings) add(slug, "ratings", list);
  for (const [slug, list] of assigned) add(slug, "assigned", [...list]);
  for (const [slug, list] of removed) add(slug, "removed", list.slice(0, 12));
  for (const [slug, parts] of inputs) inputs.set(slug, JSON.stringify(parts));
  return inputs;
}

// Track lookups outside the Task's own folders, including missing outputs.
// A Work's detail and token reads can go straight to disk, so include their
// explicit links too. Never hold the whole index through an individual row.
function taskFiles(topic, fileMap) {
  let external;
  const remember = path => {
    const file = fileMap.get(path);
    (external ||= new Map()).set(path, file);
    return file;
  };
  for (const step of topic.doc.steps) {
    if (!step.detailHref) continue;
    const link = L.fromLine(step.detailHref);
    if (!link || link.startsWith(`works/${topic.slug}/`)) continue;
    remember(link);
    remember(link.replace(/\.md$/, ".tokens.json"));
  }
  const own = `files/${topic.slug}/`;
  const get = path => path?.startsWith("files/") && !path.startsWith(own) ? remember(path) : fileMap.get(path);
  return { get, has:path => get(path) !== undefined, get external() { return external; } };
}

function linksHold(external, fileMap) {
  if (external) for (const [path, old] of external) {
    const file = fileMap.get(path);
    if (file !== old && (!file || !old || file.gen !== old.gen || file.mtime !== old.mtime || file.size !== old.size)) return false;
  }
  return true;
}

// A table has one slot per Markdown Task in scan order, before grouping
// or Canvas projection. The response must still visit those slots, but
// only affected rows need folder, session, Git and Work dependency keys.
function taskTable(previous, snapshot, guard, sources) {
  const inputs = inputsBySlug(sources);
  const { token, base, delta } = snapshot;
  const prior = delta && previous && previous.token === base && previous.guard === guard ? previous : null;
  const dirty = new Set();
  if (prior) {
    for (const path of delta.paths) dirty.add(L.ownerOf(path));
    for (const [slug, value] of inputs) if (prior.inputs.get(slug) !== value) dirty.add(slug);
    for (const slug of prior.inputs.keys()) if (!inputs.has(slug)) dirty.add(slug);
    // Process identity may change without a change to a saved orphan record.
    for (const entry of sources.orphans || []) {
      const key = typeof entry === "string" ? entry : entry?.key;
      if (key?.startsWith(sources.prefix)) dirty.add(key.slice(sources.prefix.length));
    }
  }
  const next = { token, guard, inputs, rows:prior ? prior.rows.slice() : [] };
  return {
    next, incremental:Boolean(prior),
    reusable(i, slug, memo, now) {
      const row = prior?.rows[i];
      if (!row || row.line.slug !== slug || dirty.has(slug) || now >= row.until || memo.get(row.id) !== row) return null;
      if (row.external && delta.paths.size) for (const path of delta.paths) if (row.external.has(path)) return null;
      return row;
    },
  };
}

module.exports = { taskTable, taskFiles, linksHold, runFields, liveFields };
