"use strict";
// What kind of work a Work is.
const { failure } = require("../../projects/store.js");
const { KINDS, canonicalKind } = require("../../../packages/language/job-kind.js");
const { SCOPES, normalizeScope } = require("../../../packages/language/job-scope.js");

const KIND_RULES = {
  plan:"ideas, architecture, specs, roadmaps, discussion, or decisions",
  research:"investigation, comparisons, root-cause diagnosis, or data analysis",
  design:"UI/UX, visual pages, prototypes, Canvas diagrams, slides/decks, or 3D",
  build:"writing, implementing, refactoring, or fixing code",
  check:"Challengers, code/design/plan reviews, testing, verification, or audits",
  write:"documentation, guides, READMEs, articles, copywriting, or learning materials",
};
const ACCEPT_LEGACY_KINDS = Object.freeze({ code:"build", chat:"plan", docs:"write" });
const kindKey = value => String(value || "").trim().toLowerCase();
const normalizeKind = value => {
  const k = kindKey(value);
  if (KINDS.includes(k)) return k;
  return ACCEPT_LEGACY_KINDS[k] || "";
};
const storedKind = value => canonicalKind(value);
const isReviewWork = (station, record) => station?.kind === "review" || kindKey(record?.kind) === "review";
const isDesignMake = make => make?.kind === "diagram" || make?.kind === "explorer" || make?.kind === "slides" || make?.kind === "ui";
function askForWork(line, station) {
  const stations = Array.isArray(line?.stations) ? line.stations : [];
  const at = stations.indexOf(station);
  if (at <= 0) return null;
  for (let i = at - 1; i >= 0; i--) {
    const prev = stations[i];
    if (!prev) continue;
    if (prev.kind === "ask") {
      if (!prev.unsent) return prev;
      continue;
    }
    // A Work after a dedicated prototype/grill step (e.g. ['ask', 'prototype', 'work']) is a later stage, not that Ask's prototype/canvas output.
    if (prev.kind === "prototype" || prev.kind === "grill") return null;
  }
  return null;
}
function implicitWorkKind(line, station) {
  if (!station || isReviewWork(station, null)) return "";
  if (station.kind === "prototype" || station.kind === "sketch" || Boolean(station.canvas)) return "design";
  const ask = askForWork(line, station);
  if (ask && (Boolean(ask.canvas) || isDesignMake(ask.make))) return "design";
  return "";
}
const resolvedWorkKind = (line, station, record) => (isReviewWork(station, record) ? "" : storedKind(record?.kind) || implicitWorkKind(line, station));
// Keep the legacy review marker when copying an assignment so it stays ineligible for ratings.
const inheritedKind = value => kindKey(value) === "review" ? "review" : storedKind(value);
const requireKind = value => {
  const k = normalizeKind(value);
  if (!k) throw failure("BAD_KIND", `kind must be one of: ${KINDS.join(", ")}.`);
  return k;
};
const optionalScope = value => {
  if (value === undefined || value === null || String(value).trim() === "") return "";
  const s = normalizeScope(value);
  if (!s) throw failure("BAD_SCOPE", `scope must be one of: ${SCOPES.join(", ")}.`);
  return s;
};

module.exports = { KIND_RULES, kindKey, storedKind, isReviewWork, askForWork, implicitWorkKind, resolvedWorkKind, inheritedKind, requireKind, optionalScope };
