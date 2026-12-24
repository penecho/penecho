"use strict";
// Starting a job.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure, clip } = require("../../projects/store.js");
const Workflows = require("../../workflows/workflows.js");
const { AUTO_PRESET, MODEL_PRICES, ORCHESTRATOR, allLines } = require("./words.js");
const { storedKind } = require("./kinds.js");

function addStart(orch) {
  // Only what the box actually chose goes in the request fingerprint, in one fixed order, so the same request replays and another placement conflicts.
  function placementOf({ branch, newFrom, offMain, folder } = {}) {
    const place = {}, name = value => String(value ?? "").trim();
    const branchName = name(branch), from = name(newFrom), dir = name(folder);
    if (branchName) place.branch = branchName;
    if (from) place.newFrom = from;
    if (dir) place.folder = dir;
    if (offMain === true) place.offMain = true;
    return Object.keys(place).length ? place : null;
  }
  async function start(project, { goal, preset, reviewForYou = false, attachments = [], requestId = "", purpose = "", make = null, attachBrowser = false, attachBrowserFrom = "", branch = "", newFrom = "", offMain = false, folder = "", challengers = [], skills = [], personal = undefined, workflows = undefined, workflow = "" } = {}, { deferred = false } = {}) {
    if (requestId && !/^[a-f0-9-]{32,36}$/i.test(requestId)) throw failure("BAD_REQUEST_ID", "Invalid Start request id.");
    const files = (Array.isArray(attachments) ? attachments : []).filter(file => file && typeof file.path === "string")
      .map(({ path, name, type }) => ({ path, name, type }));
    if (files.length > 20) throw failure("TOO_MANY_FILES", "A job can include up to 20 files.");
    const lookup = !deferred && purpose === MODEL_PRICES;
    const rawWords = clip(String(goal || ""), 100000).trim();
    const slashWf = lookup ? { matched:false, workflow:"", text:rawWords } : Workflows.parseAskWorkflow(rawWords, { workflow, workflows });
    let words = slashWf.text;
    let workflowsMode = lookup || typeof workflows !== "boolean" ? undefined : workflows;
    let workflowPick = lookup ? "" : String(workflow || "").trim();
    if (slashWf.matched) {
      workflowPick = slashWf.workflow;
      workflowsMode = true;
      if (!words && !files.length) throw failure("EMPTY", Workflows.slashEmptyHint(slashWf.workflow));
      if (!words) {
        const allImages = files.every(f => String(f.type || "").startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name || ""));
        words = allImages ? "See the picture." : "See the attached material.";
      }
    } else if (!words) {
      throw failure("EMPTY", "Say what the orchestrator should get done.");
    }
    const output = lookup ? null : F.cleanMake(make, { uiTemplates:orch.service?.uiTemplates, slideTemplates:orch.service?.slideTemplates });
    const defaultBrowserSource = `${project.id}/orchestrator`;
    const browserSource = String(attachBrowserFrom || "").trim() || defaultBrowserSource;
    const withBrowser = Boolean(attachBrowser) && !lookup;
    if (withBrowser && browserSource !== defaultBrowserSource && browserSource !== orch.QUICK_START_BROWSER) {
      throw failure("BAD_BROWSER_SOURCE", "Invalid attached browser source.", 400);
    }
    const placement = lookup ? null : placementOf({ branch, newFrom, offMain, folder });
    const fingerprint = F.hashText(JSON.stringify([words, preset, reviewForYou === true, files, ...(lookup ? [MODEL_PRICES] : []), ...(output ? [output] : []), ...(deferred ? ["deferred"] : []), ...(placement ? [placement] : []), ...(withBrowser ? ["browser"] : []), ...(withBrowser && browserSource !== defaultBrowserSource ? [browserSource] : []), ...(typeof workflowsMode === "boolean" ? [{ workflows:workflowsMode }] : []), ...(workflowPick ? [{ workflow:workflowPick }] : [])]));
    const key = requestId && `${project.id}/${requestId}`;
    const conflict = () => failure("CONFLICT", "This Start request has already been used for a different job.", 409);
    if (key && orch.starts.has(key)) {
      const pending = orch.starts.get(key);
      if (pending.fingerprint !== fingerprint) throw conflict();
      return pending.result;
    }
    const indexTopicsInto = (idx, topics) => {
      for (const t of topics || []) {
        const front = t?.doc?.front || {};
        if (front["orchestrator request"]) idx.byRequest.set(String(front["orchestrator request"]), t.slug);
        for (const k of Object.keys(front)) {
          if (k.startsWith("price lookup ")) idx.byLookup.set(k.slice("price lookup ".length), t.slug);
        }
      }
    };
    const ensureRequestIndex = async (proj, { forceScan = false } = {}) => {
      const delVer = orch.service.store.deletedVersion || 0;
      let idx = orch.requestIndex.get(proj.id);
      if (idx && !forceScan) return { idx, scanned:false };
      if (!idx) {
        idx = { deletedVersion:delVer, watchMark:null, byRequest:new Map(), byLookup:new Map() };
        orch.requestIndex.set(proj.id, idx);
      }
      const mark = orch.service.folderWatch?.mark?.(proj.docsPath) ?? null;
      const cached = orch.service.states?.get?.(proj.id);
      // A page may have already reconciled the changed files. Only trust its
      // headers when its exact file list is still current and complete.
      const reuse = cached?.files && Array.isArray(cached.topics) && cached.files.length < orch.service.store.maxEntries
        && orch.service.folderWatch?.cleanStamp?.(proj.docsPath, cached.files) != null && idx.deletedVersion === delVer;
      const topics = reuse ? cached.topics : orch.service.store.scanLinesAsync ? await orch.service.store.scanLinesAsync(proj) : orch.service.store.scan(proj).topics;
      idx.deletedVersion = delVer;
      idx.watchMark = mark;
      idx.checkedAt = Date.now();
      idx.byRequest.clear();
      idx.byLookup.clear();
      indexTopicsInto(idx, topics);
      return { idx, scanned:true };
    };
    const readIndexedTopic = (proj, hitSlug, reqId, field) => {
      let doc = null;
      if (typeof orch.service.store.readIfThere === "function") {
        const entry = orch.service.store.readIfThere(proj, L.linePath(hitSlug));
        if (entry) doc = entry.doc || F.parseLine(entry.text);
      } else if (orch.service.store.exists?.(proj, L.linePath(hitSlug))) {
        const entry = orch.service.store.readText(proj, L.linePath(hitSlug));
        if (entry) doc = entry.doc || F.parseLine(entry.text);
      } else if (typeof orch.service.readDoc === "function") {
        try { const text = orch.service.readDoc(proj, hitSlug); if (text) doc = F.parseLine(text); } catch {}
      }
      if (!doc) return null;
      return (doc.front[field] || doc.front["orchestrator request"] === reqId) ? { slug:hitSlug, doc } : null;
    };
    const rememberRequest = (proj, reqId, hitSlug, { isLookup = false } = {}) => {
      if (!reqId || !hitSlug) return;
      let idx = orch.requestIndex.get(proj.id);
      if (!idx) {
        idx = { deletedVersion:orch.service.store.deletedVersion || 0, watchMark:orch.service.folderWatch?.mark?.(proj.docsPath) ?? null, byRequest:new Map(), byLookup:new Map() };
        orch.requestIndex.set(proj.id, idx);
      }
      if (isLookup) idx.byLookup.set(reqId, hitSlug);
      else idx.byRequest.set(reqId, hitSlug);
      // A single creation cannot advance the mark for all other Tasks.
    };
    async function begin() {
      orch.service.startRuntime();
      let slug, kept = null;
      const replayField = `price lookup ${requestId}`;
      if (requestId) {
        let { idx, scanned } = await ensureRequestIndex(project);
        const lookupHit = () => {
          const hit = idx.byLookup.get(requestId) || idx.byRequest.get(requestId) || "";
          if (!hit) return null;
          const found = readIndexedTopic(project, hit, requestId, replayField);
          if (!found) {
            if (idx.byLookup.get(requestId) === hit) idx.byLookup.delete(requestId);
            if (idx.byRequest.get(requestId) === hit) idx.byRequest.delete(requestId);
          }
          return found;
        };
        let existing = lookupHit();
        if (!existing && !scanned) {
          const curDel = orch.service.store.deletedVersion || 0;
          const changed = idx.deletedVersion === curDel && Date.now() - idx.checkedAt < 300000
            ? orch.service.folderWatch?.namesSince?.(project.docsPath, idx.watchMark) : null;
          const slugs = new Set();
          let precise = Array.isArray(changed);
          for (const name of changed || []) {
            const rel = String(name).replace(/\\/g, "/");
            if (/^(?:archive|(?:archive\/)?lines)\/?$/i.test(rel) || rel === "." || !rel) { precise = false; break; }
            const hit = /^(?:archive\/)?lines\/([^/]+)\.md$/i.exec(rel);
            if (hit) slugs.add(hit[1]);
          }
          if (precise && slugs.size <= 32) {
            // Re-read changed headers only. A hit is always verified below,
            // including an old request that was removed or moved elsewhere.
            const mark = orch.service.folderWatch.mark(project.docsPath);
            for (const slug of slugs) {
              if (orch.service.store.isDeleted(project, slug)) continue;
              const entry = orch.service.store.readIfThere(project, L.linePath(slug));
              if (!entry) continue;
              const doc = entry.doc || F.parseLine(entry.text);
              if (doc.isLine) indexTopicsInto(idx, [{ slug, doc }]);
            }
            idx.watchMark = mark;
            existing = lookupHit();
          } else {
            ({ idx } = await ensureRequestIndex(project, { forceScan:true }));
            existing = lookupHit();
          }
        }
        if (existing) {
          if (existing.doc.front[replayField]) {
            if (existing.doc.front[replayField] !== fingerprint) throw conflict();
            return { line:existing.slug, status:existing.doc.status };
          }
          if (existing.doc.front["request fingerprint"] !== fingerprint) throw conflict();
          if (deferred) {
            let attached = Boolean(existing.doc.front["attached browser"]);
            if (withBrowser && !attached) {
              await orch.transferOrchestratorBrowser(project, existing.slug, browserSource);
              attached = true;
            }
            return { line:existing.slug, status:existing.doc.status, ...(attached ? { browserAttached:true } : {}) };
          }
          slug = existing.slug; kept = existing.doc.front;
          const work = existing.doc.steps.find(F.AGENT_LIKE);
          if (existing.doc.status !== "not-started" || !work || work.done || orch.service.heldWorks(project, slug).length ||
              orch.service.store.exists(project, F.detailPath(slug, work.id))) {
            return { line:slug, status:existing.doc.status, ...(existing.doc.front["attached browser"] ? { browserAttached:true } : {}) };
          }
        }
      }
      // Where the box said this job goes. Resolved after a replay has been answered, so replaying a saved request never needs its branch to still exist.
      const chosenPlace = lookup || typeof orch.service.placeChosen !== "function"
        ? {}
        : await orch.service.placeChosen(project, { branch, newFrom, offMain, folder });
      // PenEcho Auto: only when the person picked it, or when a chosen model no longer exists / is unavailable / is quota-blocked.
      const runnable = id => orch.service.presets?.list().presets.some(p => p.id === id && p.available && p.showInPicker !== false);
      const nowMs = typeof orch.service.now === "function" ? orch.service.now() : Date.now();
      const quotaBlocked = p => orch.service.workflows?.getRules?.().switchOnLimit !== false && Boolean(p && orch.service.agentQuotas?.quotaBlockForPreset?.(p, nowMs)?.blocked);
      if (deferred) {
        let isAuto = preset === AUTO_PRESET;
        let savedAgent = "", savedPreset = "", chosenAgent = isAuto ? AUTO_PRESET : "";
        if (!isAuto) {
          const chosen = orch.service.presets?.get(String(preset || ""));
          if (chosen && runnable(chosen.id)) {
            savedAgent = chosen.agent;
            savedPreset = chosen.id;
            chosenAgent = chosen.id;
          } else if (orch.autoCandidates().length) {
            isAuto = true;
            chosenAgent = chosen ? chosen.id : AUTO_PRESET;
          } else {
            throw failure("BAD_AGENT", "Choose a runnable agent shown in your agent pickers.");
          }
        }
        if (isAuto) {
          if (!orch.autoCandidates().length) {
            throw failure("BAD_AGENT", "PenEcho Auto has no agent to start. Turn on Auto-assign for a visible preset in Settings → Agents.");
          }
          savedPreset = AUTO_PRESET;
        }
        for (const file of files) if (!/^files\/_incoming\/[^/\\]+$/.test(file.path)) throw failure("BAD_UPLOAD", "Choose an uploaded file from this project.");
        if (withBrowser) await orch.ensureOrchestratorBrowserReady(project, browserSource);
        const front = { orchestrator:"yes", "chosen agent":chosenAgent || AUTO_PRESET, "review for you":reviewForYou === true ? "yes" : null, labels:ORCHESTRATOR,
          ...(requestId ? { "orchestrator request":requestId, "request fingerprint":fingerprint } : {}) };
        const made = await orch.service.createTopic(project, { text:words, kinds:["ask"], unsent:true, agent:savedAgent, preset:savedPreset, start:false, attachments:files, make:output, chosen:chosenPlace, challengers, skills, personal, workflows:workflowsMode, workflow:workflowPick, manualStep1:!isAuto }, front);
        if (requestId) rememberRequest(project, requestId, made.slug);
        if (withBrowser) await orch.transferOrchestratorBrowser(project, made.slug, browserSource);
        return { line:made.slug, status:orch.service.parsedDoc(project, made.slug).status, ...(withBrowser ? { browserAttached:true } : {}) };
      }
      let isAuto = preset === AUTO_PRESET;
      let chosenAgent = isAuto ? AUTO_PRESET : "";
      if (!isAuto && !lookup) {
        const picked = orch.service.presets?.get(String(preset || ""));
        const ready = Boolean(picked && runnable(picked.id) && !quotaBlocked(picked));
        if (ready) chosenAgent = picked.id;
        else if (orch.autoCandidates().length) {
          isAuto = true;
          chosenAgent = picked ? picked.id : AUTO_PRESET;
        }
      }
      const autoPick = isAuto && !lookup;
      if (autoPick && !orch.autoCandidates().length) {
        throw failure("BAD_AGENT", "PenEcho Auto has no agent to start. Turn on Auto-assign for a visible preset in Settings → Agents.");
      }
      const first = kept && orch.autoCandidates().some(p => p.id === kept["auto agent"]) ? { id:kept["auto agent"], name:orch.service.presets.get(kept["auto agent"])?.name || "", kind:storedKind(kept["auto kind"]), from:kept["auto from"] ? [kept["auto from"]] : [], why:kept["auto why"] || "" } : null;
      const auto = isAuto && !autoPick ? first || orch.autoPreset(project, { text:words, make:output }) : null;
      const autoFront = auto ? { "auto agent":auto.id, "auto kind":auto.kind || null, "auto from":auto.from.join(", ") || null, "auto why":auto.why || null } : {};
      const chosen = autoPick ? null : orch.service.presets?.get(String(auto ? auto.id : preset || ""));
      if (!autoPick && (!chosen || !runnable(chosen.id))) throw failure("BAD_AGENT", "Choose a runnable agent shown in your agent pickers.");
      if (lookup) {
        const active = orch.priceStarts.get(project.id) || orch.activePriceLookup(project, allLines(orch.stateOf(project)));
        if (active) {
          const result = await active;
          // A second tab may lose its response and replay its own ID after this lookup has finished.
          if (requestId) {
            orch.service.writeDoc(project, result.line, F.setFront(orch.service.readDoc(project, result.line), { [replayField]:fingerprint }));
            rememberRequest(project, requestId, result.line, { isLookup:true });
          }
          return result;
        }
      }
      async function launch() {
        let browserAttached = false;
        if (!slug) {
          for (const file of files) if (!/^files\/_incoming\/[^/\\]+$/.test(file.path)) throw failure("BAD_UPLOAD", "Choose an uploaded file from this project.");
          if (withBrowser) await orch.ensureOrchestratorBrowserReady(project, browserSource);
          const front = { orchestrator:"yes", "review for you":reviewForYou === true ? "yes" : null, labels:ORCHESTRATOR,
            ...(!lookup && chosenAgent ? { "chosen agent":chosenAgent } : {}),
            ...(lookup ? { job:MODEL_PRICES } : {}), ...(requestId ? { "orchestrator request":requestId, "request fingerprint":fingerprint } : {}), ...autoFront };
          const made = await orch.service.createTopic(project, { text:words, agent:chosen?.agent || "", preset:chosen?.id || "", start:false, attachments:files, make:output, chosen:chosenPlace, challengers:lookup ? [] : challengers, skills:lookup ? [] : skills, personal, workflows:workflowsMode, workflow:workflowPick, autoPick, manualStep1:!isAuto && !lookup }, front);
          slug = made.slug;
          if (requestId) rememberRequest(project, requestId, slug);
          if (withBrowser) {
            await orch.transferOrchestratorBrowser(project, slug, browserSource);
            browserAttached = true;
          }
        } else {
          if (auto && auto !== first) {
            // The agent its first try chose cannot run any more: the job says the new one, and its Work goes to that agent's app.
            orch.service.writeDoc(project, slug, F.setFront(orch.service.readDoc(project, slug), autoFront));
            orch.service.handTo(project, slug, chosen.agent);
          }
          if (withBrowser) {
            if (kept?.["attached browser"]) browserAttached = true;
            else {
              await orch.transferOrchestratorBrowser(project, slug, browserSource);
              browserAttached = true;
            }
          }
        }
        if (chosen) orch.service.pickPreset(project, slug, chosen.id, chosen.agent);
        await orch.service.begin(project, slug, { fastAck:true });
        if (!lookup) orch.usage("orchestrator-job");
        return { line:slug, status:orch.service.parsedDoc(project, slug).status, ...(autoPick ? { auto:{ agent:"" } } : auto ? { auto:{ agent:auto.name, kind:auto.kind, from:auto.from.join(", "), why:auto.why } } : {}), ...(browserAttached ? { browserAttached:true } : {}) };
      }
      const result = launch();
      if (!lookup) return result;
      orch.priceStarts.set(project.id, result);
      try { return await result; }
      finally { orch.priceStarts.delete(project.id); }
    }
    const result = begin();
    if (key) orch.starts.set(key, { fingerprint, result });
    try { return await result; }
    finally { if (key) orch.starts.delete(key); }
  }
  Object.assign(orch, { start });
}

module.exports = { addStart };
