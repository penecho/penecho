"use strict";
// Every Workflow there is: shipped, made here and from the market.
const fs = require("node:fs");
const path = require("node:path");
const Challengers = require("../../skills/challengers.js");
const Skills = require("../../skills/skills.js");
const { BUILT_IN_ROLE_NAMES, CHALLENGER_FOLDERS, SHIPPED_ORDER } = require("./rules.js");
const { startsOnlyByMarker } = require("./markers.js");
const { parse, parseHelperFile } = require("./read.js");
const { readDirSafe, readFileSafe, readJsonSafe } = require("./files.js");

function addLibrary(flows) {
  function roleNames() {
    const cfg = flows.loadConfig();
    const out = { ...BUILT_IN_ROLE_NAMES };
    for (const cr of cfg.customRoles) {
      if (cr?.id && cr?.name) out[cr.id] = cr.name;
    }
    return out;
  }

  function resolveHelper(wfDir, kind, id) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return null;
    const folders = kind === "skill" ? ["skills"] : CHALLENGER_FOLDERS;
    for (const [base, from] of [[wfDir, "workflow"], [flows.sharedDir, "shared"], [flows.directory, "user"]]) {
      if (!base) continue;
      for (const folder of folders) {
        const filePath = path.join(base, folder, `${cleanId}.md`);
        const raw = readFileSafe(filePath);
        if (raw !== null) return { ...parseHelperFile(raw, { kind, expectedId:cleanId }), id:cleanId, raw, from, filePath };
      }
    }
    // 4. Built-in arrays / standalone store
    if (kind === "skill") {
      const storeHit = flows.skills?.get?.(cleanId);
      if (storeHit) return { ...storeHit, from:"builtin" };
      const bi = Skills.BUILT_IN.find(b => b.id === cleanId);
      if (bi) return { ...bi, from:"builtin" };
    } else {
      const storeHit = flows.challengers?.get?.(cleanId);
      if (storeHit) return { ...storeHit, from:"builtin" };
      const bi = Challengers.BUILT_IN.find(b => b.id === cleanId);
      if (bi) return { ...bi, from:"builtin" };
    }
    return null;
  }

  function scanSourceDir(baseDir, source) {
    const found = new Map();
    if (!baseDir) return found;
    for (const ent of readDirSafe(baseDir)) {
      if (!ent.isDirectory() || ent.name.startsWith("_") || ent.name.startsWith(".")) continue;
      const wfDir = path.join(baseDir, ent.name);
      const wfFile = path.join(wfDir, "workflow.md");
      if (!fs.existsSync(wfFile)) continue;
      found.set(ent.name, { id:ent.name, dir:wfDir, source });
    }
    return found;
  }

  function loadEntry(entry, { customised = false, baseSource = "" } = {}) {
    const cfg = flows.loadConfig();
    const sig = flows.entrySig(entry);
    let cached = flows.entryCache.get(entry.dir);
    if (!cached || cached.sig !== sig) {
      const raw = readFileSafe(path.join(entry.dir, "workflow.md"));
      const parsed = parse(raw || "", {
        expectedId:entry.id,
        resolveSkill:sid => resolveHelper(entry.dir, "skill", sid),
        resolveSecondOpinion:soid => resolveHelper(entry.dir, "second-opinion", soid),
      });
      const sourceMeta = entry.source === "market" ? readJsonSafe(path.join(entry.dir, ".source.json")) : null;
      cached = { sig, parsed, sourceMeta };
      flows.entryCache.set(entry.dir, cached);
    }
    const { parsed, sourceMeta } = cached;
    const wf = parsed.workflow;
    const wfCfg = cfg.workflows[entry.id] || {};
    const valid = parsed.ok;
    const enabled = valid ? wfCfg.enabled !== false : false;
    const updateInfo = !customised && entry.source === "market" ? (flows.updatesMap.get(entry.id) || null) : null;
    return {
      id:entry.id,
      dir:entry.dir,
      source:entry.source,
      baseSource,
      customised,
      sourceMeta,
      enabled,
      valid,
      needsNewer:Boolean(wf?.needsNewer),
      error:valid ? "" : (parsed.errors[0]?.message || "Invalid workflow."),
      errors:parsed.errors,
      workflow:wf,
      stepAgents:wfCfg.steps && typeof wfCfg.steps === "object" ? wfCfg.steps : {},
      update:updateInfo ? { version:String(updateInfo.version || updateInfo) } : null,
    };
  }

  function loadAll() {
    const dirsSig = flows.sourceDirsSig();
    if (flows.allCache && flows.allCache.version === flows.version && flows.allCache.dirsSig === dirsSig) {
      let fresh = true;
      for (const rec of flows.allCache.records) {
        if (flows.entrySig(rec) !== flows.allCache.entrySigs.get(rec.dir)) {
          fresh = false;
          break;
        }
      }
      if (fresh) return [...flows.allCache.records];
    }
    const shipped = scanSourceDir(flows.shippedDir, "shipped");
    const market = scanSourceDir(flows.marketDir, "market");
    const mine = scanSourceDir(flows.mineDir, "mine");
    const ids = new Set([...shipped.keys(), ...market.keys(), ...mine.keys()]);
    const records = [];
    const activeDirs = new Set();
    const entrySigs = new Map();
    for (const id of ids) {
      const m = mine.get(id), mk = market.get(id), sh = shipped.get(id);
      let rec = null;
      if (m) {
        const base = mk ? "market" : sh ? "shipped" : "";
        rec = loadEntry(m, { customised:Boolean(base), baseSource:base });
      } else if (mk) {
        rec = loadEntry(mk, { customised:false, baseSource:sh ? "shipped" : "" });
      } else if (sh) {
        rec = loadEntry(sh, { customised:false, baseSource:"" });
      }
      if (rec) {
        records.push(rec);
        activeDirs.add(rec.dir);
        entrySigs.set(rec.dir, flows.entryCache.get(rec.dir)?.sig || flows.entrySig(rec));
      }
    }
    for (const dir of flows.entryCache.keys()) {
      if (!activeDirs.has(dir)) flows.entryCache.delete(dir);
    }
    const cfg = flows.loadConfig();
    const orderIdx = new Map();
    cfg.order.forEach((id, i) => { if (!orderIdx.has(id)) orderIdx.set(id, i); });
    const shippedIdx = new Map(SHIPPED_ORDER.map((id, i) => [id, i]));
    records.sort((a, b) => {
      const oa = orderIdx.has(a.id) ? orderIdx.get(a.id) : Infinity;
      const ob = orderIdx.has(b.id) ? orderIdx.get(b.id) : Infinity;
      if (oa !== ob) return oa - ob;
      const sa = shippedIdx.has(a.id) ? shippedIdx.get(a.id) : Infinity;
      const sb = shippedIdx.has(b.id) ? shippedIdx.get(b.id) : Infinity;
      if (sa !== sb) return sa - sb;
      return a.id.localeCompare(b.id);
    });
    flows.allCache = { version:flows.version, dirsSig, records, entrySigs };
    return [...records];
  }

  function resolveEntryById(id) {
    const clean = String(id || "").trim();
    if (!clean || clean.startsWith(".") || clean.startsWith("_") || clean.includes("/") || clean.includes("\\")) return null;
    const checkDir = (baseDir, source) => {
      if (!baseDir) return null;
      const wfDir = path.join(baseDir, clean);
      if (!flows.isRealDir(wfDir)) return null;
      if (!flows.statFileSig(path.join(wfDir, "workflow.md"))) return null;
      return { id:clean, dir:wfDir, source };
    };
    const m = checkDir(flows.mineDir, "mine");
    const mk = checkDir(flows.marketDir, "market");
    const sh = checkDir(flows.shippedDir, "shipped");
    if (m) {
      const base = mk ? "market" : sh ? "shipped" : "";
      return { entry:m, customised:Boolean(base), baseSource:base };
    }
    if (mk) return { entry:mk, customised:false, baseSource:sh ? "shipped" : "" };
    if (sh) return { entry:sh, customised:false, baseSource:"" };
    return null;
  }

  function disabledChallengers(rec, step) {
    const ids = rec.stepAgents?.[step.id]?.disabledChallengers;
    return Array.isArray(ids) ? ids : [];
  }

  function viewOf(rec) {
    const wf = rec.workflow;
    return {
      id:rec.id,
      format:wf?.format || 1,
      name:wf?.name || rec.id,
      version:wf?.version || "",
      description:wf?.description || "",
      notFor:wf?.notFor || "",
      author:wf?.author || "",
      license:wf?.license || "",
      source:rec.source,
      customised:Boolean(rec.customised),
      enabled:Boolean(rec.enabled),
      auto:wf?.auto !== false,
      startsOnlyByMarker:startsOnlyByMarker(wf),
      valid:Boolean(rec.valid),
      error:rec.error || "",
      chain:(wf?.steps || []).map(s => ({
        id:s.id,
        name:s.name,
        type:s.type,
        role:s.role,
        disabledChallengers:disabledChallengers(rec, s),
        when:s.when?.raw || "always",
        optional:Boolean(s.optional),
        ...(s.loopId ? { loopId:s.loopId, loopName:s.loopName } : {}),
      })),
      update:rec.update || null,
    };
  }

  function get(id) {
    const found = resolveEntryById(id);
    if (!found) return null;
    return loadEntry(found.entry, { customised:found.customised, baseSource:found.baseSource });
  }

  function views() {
    return loadAll().map(viewOf);
  }

  flows.roleOrderer = null;
  Object.assign(flows, { roleNames, resolveHelper, loadAll, disabledChallengers, viewOf, get, views });
}

module.exports = { addLibrary };
