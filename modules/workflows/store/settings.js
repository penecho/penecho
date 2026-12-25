"use strict";
// What the person set: rules, roles, order and what is off.
const fs = require("node:fs");
const path = require("node:path");
const Challengers = require("../../skills/challengers.js");
const Skills = require("../../skills/skills.js");
const { AUTO_FIX_MODES, DEFAULT_RULES, ROLE_ID_RE } = require("./rules.js");
const { serializeHelperFile } = require("./read.js");
const { PLAYBOOK_TO_WORKFLOWS, readJsonSafe, writeAtomic } = require("./files.js");

function addSettings(flows) {
  function defaultConfig() {
    return {
      rules:{ ...DEFAULT_RULES },
      roles:{},
      customRoles:[],
      order:[],
      workflows:{},
      migrated:1,
    };
  }

  function migrateIfNeeded() {
    if (!flows.directory || fs.existsSync(flows.configFile)) return null;
    const cfg = defaultConfig();

    // 1. Migrate playbooks.json disabled overrides & selfFix rule (Spec 2.4).
    const pbJson = readJsonSafe(path.join(flows.directory, "playbooks.json"));
    if (pbJson && typeof pbJson === "object") {
      if (pbJson.rules && pbJson.rules.selfFix === false) {
        cfg.rules.autoFix = "off";
      }
      if (pbJson.overrides && typeof pbJson.overrides === "object") {
        for (const [pbId, ov] of Object.entries(pbJson.overrides)) {
          if (ov && ov.enabled === false && PLAYBOOK_TO_WORKFLOWS[pbId]) {
            for (const wfId of PLAYBOOK_TO_WORKFLOWS[pbId]) {
              cfg.workflows[wfId] = { ...(cfg.workflows[wfId] || {}), enabled:false };
            }
          }
        }
      }
    }

    // 2. Migrate custom and edited Skills from skills.json -> <state>/skills/<id>.md.
    const skillsJson = readJsonSafe(path.join(flows.directory, "skills.json"));
    if (Array.isArray(skillsJson?.skills)) {
      const builtInById = new Map(Skills.BUILT_IN.map(b => [b.id, b]));
      for (const s of skillsJson.skills) {
        if (!s || !s.id || !s.text) continue;
        const orig = s.builtIn ? builtInById.get(String(s.builtIn)) : builtInById.get(String(s.id));
        const edited = !orig
          || orig.text !== s.text
          || orig.name !== s.name
          || (orig.stage || "make") !== (s.stage || "make")
          || (orig.applies || "") !== (s.applies || "")
          || Boolean(s.always);
        if (!edited) continue;
        const cleanId = String(s.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
        if (!cleanId) continue;
        const dest = path.join(flows.userSkillsDir, `${cleanId}.md`);
        if (!fs.existsSync(dest)) {
          try { writeAtomic(dest, serializeHelperFile({ ...s, id:cleanId }, "skill")); } catch { /* Best effort. */ }
        }
      }
    }

    // 3. Migrate custom and edited Challengers from challengers.json -> <state>/second-opinions/<id>.md.
    const chlJson = readJsonSafe(path.join(flows.directory, "challengers.json"));
    if (Array.isArray(chlJson?.challengers)) {
      const builtInById = new Map(Challengers.BUILT_IN.map(b => [b.id, b]));
      for (const c of chlJson.challengers) {
        if (!c || !c.id || !c.brief) continue;
        const orig = c.builtIn ? builtInById.get(String(c.builtIn)) : builtInById.get(String(c.id));
        const edited = !orig
          || orig.brief !== c.brief
          || orig.name !== c.name
          || (orig.stage || "check") !== (c.stage || "check")
          || (orig.applies || "") !== (c.applies || "")
          || Boolean(c.runBy);
        if (!edited) continue;
        const cleanId = String(c.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
        if (!cleanId) continue;
        const dest = path.join(flows.userSoDir, `${cleanId}.md`);
        if (!fs.existsSync(dest)) {
          try { writeAtomic(dest, serializeHelperFile({ ...c, id:cleanId }, "second-opinion")); } catch { /* Best effort. */ }
        }
      }
    }

    try { writeAtomic(flows.configFile, JSON.stringify(cfg, null, 2)); } catch { /* Kept in memory. */ }
    return cfg;
  }

  function loadConfig() {
    if (flows.config) return flows.config;
    const migrated = migrateIfNeeded();
    const read = migrated || (flows.configFile ? readJsonSafe(flows.configFile) : null);
    const def = defaultConfig();
    const rawRules = read?.rules && typeof read.rules === "object" ? read.rules : {};
    flows.config = {
      rules:{
        ...def.rules,
        ...rawRules,
        autoFix:AUTO_FIX_MODES.has(rawRules.autoFix) ? rawRules.autoFix : def.rules.autoFix,
      },
      roles:read?.roles && typeof read.roles === "object" ? read.roles : {},
      customRoles:Array.isArray(read?.customRoles) ? read.customRoles.filter(r => r && ROLE_ID_RE.test(String(r.id || "")) && String(r.name || "").trim()).map(r => ({ id:String(r.id).trim(), name:String(r.name).trim().slice(0, 40) })) : [],
      order:Array.isArray(read?.order) ? read.order.map(String) : [],
      workflows:read?.workflows && typeof read.workflows === "object" ? read.workflows : {},
      migrated:Number(read?.migrated) || 1,
    };
    return flows.config;
  }

  function saveConfig() {
    flows.version += 1;
    flows.allCache = null;
    if (!flows.configFile) return;
    try { writeAtomic(flows.configFile, JSON.stringify(loadConfig(), null, 2)); } catch { /* Kept in memory. */ }
  }
  Object.assign(flows, { loadConfig, saveConfig });
}

module.exports = { addSettings };
