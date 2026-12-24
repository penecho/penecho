"use strict";
// Passes: which session may call for which Line, kept so a restart changes nothing.
const fs = require("node:fs");
const { randomBytes, createHmac, timingSafeEqual } = require("node:crypto");
const { failure } = require("../../projects/store.js");
const { expectedOrchProof } = require("../../agents/orch-call.js");
const { readJson, readJsonStrict, writeAtomic } = require("./files.js");

function addPasses(orch) {
  function loadPassSecret({ create = false } = {}) {
    if (orch.passSecret) return orch.passSecret;
    try {
      const text = fs.readFileSync(orch.passSecretFile, "utf8").trim();
      if (text) { orch.passSecret = text; return orch.passSecret; }
    } catch (error) {
      if (error?.code !== "ENOENT") throw Object.assign(new Error(`Could not read orchestrator pass secret: ${error.message}`), { code:"ORCH_STATE_UNREADABLE", cause:error });
    }
    if (!create) return "";
    const fresh = randomBytes(32).toString("base64url");
    writeAtomic(orch.passSecretFile, fresh, { mode:0o600 });
    orch.passSecret = fresh;
    return orch.passSecret;
  }
  function signPass({ projectId, slug, gen, lineId = "" }) {
    const secret = loadPassSecret({ create:true });
    const payload = Buffer.from(JSON.stringify({ p:projectId, s:slug, g:gen, ...(lineId ? { i:lineId } : {}), n:randomBytes(12).toString("hex") })).toString("base64url");
    const sig = createHmac("sha256", secret).update(payload).digest("base64url");
    return `v2.${payload}.${sig}`;
  }
  function parseSignedPass(token) {
    if (typeof token !== "string" || !token.startsWith("v2.")) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const secret = loadPassSecret({ create:false });
    if (!secret) return null;
    const want = createHmac("sha256", secret).update(parts[1]).digest("base64url");
    const a = Buffer.from(parts[2]), b = Buffer.from(want);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const data = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (!data?.p || !data?.s || !Number.isInteger(Number(data.g))) return null;
      return { projectId:String(data.p), slug:String(data.s), gen:Number(data.g), lineId:typeof data.i === "string" ? data.i : "" };
    } catch { return null; }
  }
  function liveLineKey(key) {
    const slash = String(key || "").indexOf("/");
    if (slash <= 0) return false;
    const pid = key.slice(0, slash), slug = key.slice(slash + 1);
    const project = orch.service.store?.projects?.find(p => p.id === pid);
    if (!project) return false;
    try { return Boolean(orch.service.isLine(project, slug)); } catch { return true; }
  }
  function loadGenerations({ strict = false } = {}) {
    const data = (strict ? readJsonStrict : readJson)(orch.gensFile, {}) || {};
    orch.sessionGens.clear();
    let maxSeen = orch.genSeq;
    for (const [k, v] of Object.entries(data)) {
      const n = Number(v);
      if (!Number.isInteger(n) || n <= 0) continue;
      if (k === "_seq") { maxSeen = Math.max(maxSeen, n); continue; }
      orch.sessionGens.set(k, n);
      maxSeen = Math.max(maxSeen, n);
    }
    orch.genSeq = maxSeen;
  }
  function saveGenerations() {
    const existing = readJsonStrict(orch.gensFile, {}) || {};
    const merged = {};
    let maxSeq = Math.max(orch.genSeq, Number(existing._seq) || 0);
    for (const [k, v] of Object.entries(existing)) {
      if (k === "_seq") continue;
      const n = Number(v);
      if (k && Number.isInteger(n) && n > 0 && (orch.sessionGens.has(k) || liveLineKey(k))) {
        merged[k] = n;
        maxSeq = Math.max(maxSeq, n);
      }
    }
    for (const [k, v] of orch.sessionGens) {
      merged[k] = Math.max(Number(merged[k]) || 0, v);
      maxSeq = Math.max(maxSeq, merged[k]);
    }
    orch.genSeq = maxSeq;
    if (maxSeq > 0) merged._seq = maxSeq;
    writeAtomic(orch.gensFile, JSON.stringify(merged), { mode:0o600 });
  }
  function ensureSessionGen(project, slug) {
    if (!project?.id || !slug) return 0;
    const key = `${project.id}/${slug}`;
    const existing = orch.sessionGens.get(key) || 0;
    if (existing > 0) return existing;
    loadGenerations({ strict:true });
    const reloaded = orch.sessionGens.get(key) || 0;
    if (reloaded > 0) return reloaded;
    const nextGen = ++orch.genSeq;
    orch.sessionGens.set(key, nextGen);
    saveGenerations();
    return nextGen;
  }
  function loadOps({ strict = false } = {}) {
    const data = (strict ? readJsonStrict : readJson)(orch.opsFile, {}) || {};
    orch.ops.clear();
    for (const [k, v] of Object.entries(data)) {
      if (k && v && typeof v === "object" && typeof v.fp === "string") orch.ops.set(k, v);
    }
  }
  function saveOps() {
    // Never evict unresolved `pending` operations to make room for settled receipts: only settled receipts are bounded by OPS_MOST.
    const pending = [], settled = [];
    for (const entry of orch.ops.entries()) {
      if (entry[1]?.state === "pending") pending.push(entry);
      else settled.push(entry);
    }
    const keptSettled = settled.sort((a, b) => (a[1].at || 0) - (b[1].at || 0)).slice(-orch.OPS_MOST);
    const kept = [...pending, ...keptSettled];
    orch.ops.clear();
    for (const [k, v] of kept) orch.ops.set(k, v);
    writeAtomic(orch.opsFile, JSON.stringify(Object.fromEntries(kept)), { mode:0o600 });
  }
  function loadPasses({ strict = false } = {}) {
    loadGenerations({ strict });
    try { loadPassSecret({ create:false }); } catch (error) { if (strict) throw error; }
    const data = (strict ? readJsonStrict : readJson)(orch.passesFile, {}) || {};
    orch.passes.clear();
    orch.passOf.clear();
    const migratedGens = new Map();
    const adoptedGens = new Map();
    const prevSeq = orch.genSeq;
    for (const [pass, held] of Object.entries(data)) {
      if (held?.projectId && held.slug) {
        const key = `${held.projectId}/${held.slug}`;
        let gen = Number(held.gen) || 0;
        const curGen = orch.sessionGens.get(key) || 0;
        if (gen < curGen) continue;
        // Recover cleanly from an interrupted migration where passes.json wrote gen>=1 before generations.json flushed.
        if (gen > curGen) {
          adoptedGens.set(key, Math.max(adoptedGens.get(key) || 0, gen));
          orch.genSeq = Math.max(orch.genSeq, gen);
        } else if (gen === 0 && curGen === 0) {
          // Preserve active, never-stopped legacy generation-0 passes across upgrade by assigning a monotonic generation >= 1.
          gen = migratedGens.get(key) || ++orch.genSeq;
          migratedGens.set(key, gen);
        }
        const normalized = { projectId:held.projectId, slug:held.slug, gen, ...(held.lineId ? { lineId:String(held.lineId) } : {}) };
        orch.passes.set(pass, normalized);
        orch.passOf.set(key, pass);
      }
    }
    // Two-phase crash-safe migration ordering:
    // 1) Persist upgraded gen>=1 in passes.json FIRST (before bumping generations.json), so an EIO on passes.json leaves
    //    both files at gen 0 and the next load retries migration cleanly instead of mistaking it for a Stop.
    // 2) Persist generations.json SECOND, so an EIO on generations.json leaves passes.json at gen>=1 > curGen=0,
    //    which the next load adopts and finishes flushing cleanly (whereas a genuinely stopped pass always has gen < curGen).
    if (migratedGens.size) {
      try {
        writeBoundedPasses();
      } catch (error) {
        // Roll back ALL unpersisted migration state (including cached passes/passOf) so a later passFor()/env()
        // does not observe an in-memory upgraded gen:1 while passes.json on disk still holds gen:0.
        orch.genSeq = prevSeq;
        orch.passes.clear();
        orch.passOf.clear();
        if (strict) throw error;
        return;
      }
    }
    if (migratedGens.size || adoptedGens.size) {
      for (const [k, g] of adoptedGens) orch.sessionGens.set(k, Math.max(orch.sessionGens.get(k) || 0, g));
      for (const [k, g] of migratedGens) orch.sessionGens.set(k, Math.max(orch.sessionGens.get(k) || 0, g));
      try {
        saveGenerations();
      } catch (error) {
        if (strict) throw error;
      }
    }
  }
  function writeBoundedPasses(extraPass = null, extraEntry = null) {
    const disk = readJsonStrict(orch.passesFile, {}) || {};
    const kept = {};
    const targetKey = extraEntry ? `${extraEntry.projectId}/${extraEntry.slug}` : "";
    for (const [token, held] of Object.entries(disk)) {
      if (!held?.projectId || !held.slug) continue;
      const key = `${held.projectId}/${held.slug}`;
      if (targetKey && key === targetKey) continue;
      const gen = Number(held.gen) || 0;
      const curGen = orch.sessionGens.get(key) || 0;
      if (gen < curGen) continue;
      kept[token] = held;
    }
    for (const [token, held] of orch.passes.entries()) {
      const key = `${held.projectId}/${held.slug}`;
      if (targetKey && key === targetKey) continue;
      if ((held.gen || 0) < (orch.sessionGens.get(key) || 0)) continue;
      kept[token] = held;
    }
    if (extraPass && extraEntry) kept[extraPass] = extraEntry;
    writeAtomic(orch.passesFile, JSON.stringify(kept), { mode:0o600 });
  }
  function invalidateSession(project, slug) {
    if (!project?.id || !slug) return 0;
    const key = `${project.id}/${slug}`;
    const hadSession = orch.passOf.has(key) || orch.sessionGens.has(key) || [...orch.passes.values()].some(h => h.projectId === project.id && h.slug === slug);
    if (!hadSession && !orch.isOrchestrator(project, slug)) return 0;
    loadGenerations({ strict:true });
    const nextGen = Math.max((orch.sessionGens.get(key) || 0) + 1, ++orch.genSeq);
    orch.genSeq = nextGen;
    orch.sessionGens.set(key, nextGen);
    orch.passOf.delete(key);
    for (const [token, held] of [...orch.passes.entries()]) {
      if (held.projectId === project.id && held.slug === slug) orch.passes.delete(token);
    }
    saveGenerations();
    try { writeBoundedPasses(); } catch { /* Best-effort pass pruning on stop; generation is durably bumped. */ }
    return nextGen;
  }
  function purgeLine(project, slug) {
    if (!project?.id || !slug) return;
    orch.reviews?.purgeLine?.(project, slug);
    const key = `${project.id}/${slug}`;
    const hadGen = orch.sessionGens.has(key);
    // Strict two-phase purge ordering using readJsonStrict (never existsSync, so only ENOENT counts as absence and
    // ELOOP/EACCES/EIO fail closed without removing the per-Line fence):
    // 1) Remove passes for this Line from passes.json FIRST while the revocation fence in generations.json stays intact.
    const passDisk = readJsonStrict(orch.passesFile, null);
    if (passDisk && typeof passDisk === "object") {
      let removed = false;
      for (const [token, held] of Object.entries(passDisk)) {
        if (held?.projectId === project.id && held.slug === slug) { delete passDisk[token]; removed = true; }
      }
      if (removed) writeAtomic(orch.passesFile, JSON.stringify(passDisk), { mode:0o600 });
    }
    // 2) Only after passes.json removal is durable, remove the per-Line key from generations.json while keeping monotonic `_seq`.
    const genDisk = readJsonStrict(orch.gensFile, null);
    if (genDisk && typeof genDisk === "object") {
      const diskHasKey = Object.prototype.hasOwnProperty.call(genDisk, key);
      if (hadGen || diskHasKey) {
        const prevGen = Math.max(Number(orch.sessionGens.get(key)) || 0, Number(genDisk[key]) || 0);
        delete genDisk[key];
        const maxSeq = Math.max(orch.genSeq, Number(genDisk._seq) || 0, prevGen);
        if (maxSeq > 0) genDisk._seq = maxSeq;
        writeAtomic(orch.gensFile, JSON.stringify(genDisk), { mode:0o600 });
        orch.genSeq = maxSeq;
      }
    }
    lastWaitAt.delete(key);
    orch.sessionGens.delete(key);
    orch.passOf.delete(key);
    for (const [token, held] of [...orch.passes.entries()]) {
      if (held.projectId === project.id && held.slug === slug) orch.passes.delete(token);
    }
    const reqIdx = orch.requestIndex.get(project.id);
    if (reqIdx) {
      for (const [k, s] of [...reqIdx.byRequest.entries()]) if (s === slug) reqIdx.byRequest.delete(k);
      for (const [k, s] of [...reqIdx.byLookup.entries()]) if (s === slug) reqIdx.byLookup.delete(k);
    }
  }
  function sessionGenOf(project, slug) {
    if (!project?.id || !slug) return 0;
    return orch.sessionGens.get(`${project.id}/${slug}`) || 0;
  }
  function announce(port) {
    const n = Number(port);
    if (!Number.isInteger(n) || n <= 0) return;
    orch.announcedPort = n;
    try {
      writeAtomic(orch.endpointFile, JSON.stringify({ url:`http://127.0.0.1:${n}/api/lines/orchestrate`, port:n, pid:process.pid, instanceId:orch.instanceId, orchToken:orch.orchToken, updatedAt:Date.now() }), { mode:0o600 });
    } catch { /* Discovery is best-effort. */ }
  }
  function identity(nonce, port = 0) {
    const raw = String(nonce || "");
    if (!orch.NONCE_OK.test(raw)) throw failure("BAD_NONCE", "A valid nonce is required.", 400);
    const effectivePort = Number(port) || orch.announcedPort || (() => { try { return Number(new URL(orch.urlOf()).port) || 0; } catch { return 0; } })();
    return {
      ok:true,
      instanceId:orch.instanceId,
      port:effectivePort,
      opDedup:true,
      proof:expectedOrchProof(orch.orchToken, raw, effectivePort, orch.instanceId),
    };
  }
  const waits = new Set();
  const lastWaitAt = new Map();
  const guidedWorks = new Set();
  const delegatedWorks = new Set();
  Object.assign(orch, { signPass, parseSignedPass, ensureSessionGen, loadOps, saveOps, loadPasses, writeBoundedPasses, invalidateSession, purgeLine, sessionGenOf, announce, identity, waits, lastWaitAt, guidedWorks, delegatedWorks });
}

module.exports = { addPasses };
