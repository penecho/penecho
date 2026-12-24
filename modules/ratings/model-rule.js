"use strict";
// One model rule for Autopilot's Auto, the Workflow Chooser, workflow steps and orchestrator Subtasks:
//   1. the model the person picked;
//   2. else the models set for that kind in Settings → Models, in their order (pickInOrder);
//   3. else the Agent index for that kind: within `near` points of the best, the fastest one not running a job (pickFromIndex);
//   4. else any ready model (left to the callers' existing fallbacks).
// Pure functions only: callers supply the lists, the rows and how busy each model is.

// Agent index kinds → workflow role ids (role ids in workflow files never change).
const KIND_TO_ROLE = Object.freeze({ plan:"planning", research:"research", design:"design", build:"coding", check:"review", write:"writing" });
const ROLE_TO_KIND = Object.freeze({
  ...Object.fromEntries(Object.entries(KIND_TO_ROLE).map(([kind, role]) => [role, kind])),
  data:"research",
  "second-opinion":"check",
});
// The six default roles in the Agent index tab order.
const DEFAULT_ROLE_ORDER = Object.freeze(["planning", "research", "design", "coding", "review", "writing"]);
// Roles outside the Agent index borrow another role's list while their own is empty.
const ROLE_FALLBACK = Object.freeze({ data:"research", "second-opinion":"review" });

const listOf = (rolesMap, roleId) => {
  const list = rolesMap && typeof rolesMap === "object" ? rolesMap[roleId] : null;
  return Array.isArray(list) ? list.filter(Boolean) : [];
};

function roleListFor(rolesMap, roleId) {
  const own = listOf(rolesMap, roleId);
  if (own.length) return own;
  const fallback = ROLE_FALLBACK[roleId];
  return fallback ? listOf(rolesMap, fallback) : [];
}

// The first model not running a job; when all are, the least busy, the earlier one on a tie.
function pickInOrder(ordered, busyOf = () => 0) {
  if (!Array.isArray(ordered) || !ordered.length) return null;
  let best = null, bestBusy = Infinity;
  for (const item of ordered) {
    const busy = Number(busyOf(item)) || 0;
    if (busy <= 0) return item;
    if (busy < bestBusy) { best = item; bestBusy = busy; }
  }
  return best;
}

const minutesOf = row => {
  const n = Number(row?.minutes);
  return Number.isFinite(n) && n >= 0 ? n : Infinity;
};

// rows: [{ id, points, minutes }] in a stable order. Returns { row, band, why } or null (band: the top band; tier: the free tier when
// it answered). A model gets a second job only when every scored model is running one:
//   1. the top band (within `near` points of the best): the fastest one not running a job;
//   2. all of the band busy: the free models left, within `near` points of the best free one, the fastest;
//   3. every model busy: the band's least busy, then the fastest.
// Ties go to more points, then the given order.
function pickFromIndex(rows, { busyOf = () => 0, near = 5 } = {}) {
  const scored = (Array.isArray(rows) ? rows : []).filter(r => r && Number.isFinite(Number(r.points)));
  if (!scored.length) return null;
  const order = new Map(scored.map((r, i) => [r, i]));
  const busy = new Map(scored.map(r => [r, Number(busyOf(r)) || 0]));
  const fastest = list => [...list].sort((a, b) => (minutesOf(a) - minutesOf(b)) || (Number(b.points) - Number(a.points)) || (order.get(a) - order.get(b)))[0];
  const top = Math.max(...scored.map(r => Number(r.points)));
  const band = scored.filter(r => Number(r.points) >= top - near);
  const bandFree = band.filter(r => busy.get(r) <= 0);
  if (bandFree.length) return { row:fastest(bandFree), band, why:`within ${near} points of the best, the fastest one not running a job` };
  const free = scored.filter(r => busy.get(r) <= 0);
  if (free.length) {
    const freeTop = Math.max(...free.map(r => Number(r.points)));
    const tier = free.filter(r => Number(r.points) >= freeTop - near);
    return { row:fastest(tier), band, tier,
      why:`every model within ${near} points of the best (the top band) was running a job, so the next free tier: within ${near} points of the best free one, the fastest` };
  }
  const least = Math.min(...band.map(r => busy.get(r)));
  return { row:fastest(band.filter(r => busy.get(r) === least)), band,
    why:`within ${near} points of the best; all were running a job, so the least busy, then the fastest` };
}

module.exports = { KIND_TO_ROLE, ROLE_TO_KIND, DEFAULT_ROLE_ORDER, ROLE_FALLBACK, roleListFor, pickInOrder, pickFromIndex };
