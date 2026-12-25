"use strict";
// Which agent does which step.
const F = require("../../projects/format.js");
const ModelRule = require("../../ratings/model-rule.js");
const { AUTO_FIX_MODES, BUILT_IN_ROLES, LIMITS, ROLE_ID_RE, failure } = require("./rules.js");
const { selectForAgent } = require("./says.js");

function addRoles(flows) {
  function setRoleOrderer(fn) {
    flows.roleOrderer = typeof fn === "function" ? fn : null;
  }

  // Who the Agent index would pick for a kind while a role has no models (Settings → Models shows it as "Agent index now").
  let roleFallbacker = null;

  function setRoleFallbacker(fn) {
    roleFallbacker = typeof fn === "function" ? fn : null;
  }

  function roleFallbackState(roles, customRoles) {
    if (!roleFallbacker) return {};
    const out = {}, byKind = new Map();
    const ids = [...BUILT_IN_ROLES, ...customRoles.map(r => r.id).filter(id => !BUILT_IN_ROLES.includes(id))];
    for (const roleId of ids) {
      if (ModelRule.roleListFor(roles, roleId).length) continue;
      const kind = ModelRule.ROLE_TO_KIND[roleId] || "";
      if (!byKind.has(kind)) {
        let pick = null;
        try { pick = roleFallbacker(kind); } catch { pick = null; }
        byKind.set(kind, pick && pick.id ? { id:String(pick.id), name:String(pick.name || pick.id) } : null);
      }
      const hit = byKind.get(kind);
      if (hit) out[roleId] = { ...hit };
    }
    return out;
  }

  function orderedRolesState(rawRoles) {
    const copy = Object.fromEntries(Object.entries(rawRoles || {}).map(([k, v]) => [k, Array.isArray(v) ? [...v] : []]));
    if (!flows.roleOrderer) return { roles:copy, roleTimes:{} };
    try {
      const ordered = flows.roleOrderer(copy);
      if (ordered && ordered.roles && typeof ordered.roles === "object") {
        return {
          roles:Object.fromEntries(Object.entries(ordered.roles).map(([k, v]) => [k, Array.isArray(v) ? [...v] : []])),
          roleTimes:ordered.roleTimes && typeof ordered.roleTimes === "object" ? ordered.roleTimes : {},
        };
      }
    } catch { /* Fall back to saved order if timing data is unavailable. */ }
    return { roles:copy, roleTimes:{} };
  }

  function snapshot() {
    const cfg = flows.loadConfig();
    const list = flows.views();
    const shown = selectForAgent(list);
    const ordered = orderedRolesState(cfg.roles);
    return {
      canRun:true,
      rules:{ ...cfg.rules },
      roles:ordered.roles,
      roleTimes:ordered.roleTimes,
      roleFallback:roleFallbackState(ordered.roles, cfg.customRoles),
      customRoles:cfg.customRoles.map(r => ({ ...r })),
      roleNames:flows.roleNames(),
      workflows:list,
      shownToAgent:shown.chosen.length,
      limits:{ ...LIMITS },
    };
  }

  function getRules() {
    return { ...flows.loadConfig().rules };
  }

  function setRules(patch = {}) {
    const cfg = flows.loadConfig();
    for (const k of ["enabled", "reviewSteps", "differentReviewer", "switchOnLimit", "autoSteps", "nextFromFindings", "checkUpdates", "showSteps", "showHelpers", "showTrail", "allowChange"]) {
      if (patch[k] !== undefined) cfg.rules[k] = Boolean(patch[k]);
    }
    if (patch.autoFix !== undefined) {
      const mode = String(patch.autoFix).trim().toLowerCase();
      if (!AUTO_FIX_MODES.has(mode)) throw failure("BAD_RULE", "autoFix must be p0p1, p0, or off.", 400);
      cfg.rules.autoFix = mode;
    }
    flows.saveConfig();
    return snapshot();
  }

  function getRawRoles() {
    return Object.fromEntries(Object.entries(flows.loadConfig().roles || {}).map(([k, v]) => [k, [...v]]));
  }

  function getRoles() {
    const cfg = flows.loadConfig();
    return orderedRolesState(cfg.roles).roles;
  }

  function setRoles({ roles, customRoles } = {}) {
    const cfg = flows.loadConfig();
    if (Array.isArray(customRoles)) {
      const clean = [];
      const seen = new Set(BUILT_IN_ROLES);
      for (const r of customRoles) {
        if (!r || typeof r !== "object") continue;
        const name = String(r.name || "").trim().slice(0, 40);
        const id = String(r.id || F.slugify(name) || "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
        if (!name || !ROLE_ID_RE.test(id) || seen.has(id)) continue;
        seen.add(id);
        clean.push({ id, name });
        if (clean.length >= 24) break;
      }
      cfg.customRoles = clean;
    }
    if (roles && typeof roles === "object" && !Array.isArray(roles)) {
      const validRoles = new Set([...BUILT_IN_ROLES, ...cfg.customRoles.map(r => r.id)]);
      const nextRoles = {};
      for (const [roleId, list] of Object.entries(roles)) {
        if (!validRoles.has(roleId) || !Array.isArray(list)) continue;
        nextRoles[roleId] = [...new Set(list.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 12);
      }
      cfg.roles = orderedRolesState(nextRoles).roles;
    }
    flows.saveConfig();
    return snapshot();
  }

  function setOrder(ids) {
    if (!Array.isArray(ids)) throw failure("BAD_ORDER", "ids must be an array.", 400);
    const cfg = flows.loadConfig();
    cfg.order = [...new Set(ids.map(x => String(x || "").trim()).filter(Boolean))];
    flows.saveConfig();
    return snapshot();
  }
  Object.assign(flows, { setRoleOrderer, setRoleFallbacker, snapshot, getRules, setRules, getRawRoles, getRoles, setRoles, setOrder });
}

module.exports = { addRoles };
