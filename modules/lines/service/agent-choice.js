"use strict";
// Which agent and settings the next Work gets.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure } = require("../../projects/store.js");
const { REVIEW_LIKE, draftStarter, isChallengerWork } = require("./steps.js");

module.exports = class AgentChoice {
  chooseAgent(project, kind, requested) {
    const list = this.agents.available().filter(a => a.available);
    if (requested && list.some(a => a.id === requested)) return requested;
    const role = id => project.roles?.[id] || list.find(a => a.id === id)?.role || "";
    if (REVIEW_LIKE.has(kind)) { const hit = list.find(a => /review|discuss/i.test(role(a.id))); if (hit) return hit.id; }
    const chosen = this.presets?.defaultPreset();
    if (chosen && list.some(a => a.id === chosen.agent)) return chosen.agent;
    if (project.defaultAgent && list.some(a => a.id === project.defaultAgent)) return project.defaultAgent;
    const builder = list.find(a => /build/i.test(role(a.id)));
    return builder?.id || list[0]?.id || "";
  }
  // A saved agent picked for a line (F1): its runner does the work, with its model and effort, from the next run on.
  // Picking a runner without a preset clears the explicit override; the latest Work supplies its settings.
  pickPreset(project, slug, id, agent = "") {
    const key = this.key(project, slug);
    if (!id) { if (agent) this.presetPicks.delete(key); return agent; }
    const preset = this.presets?.get(id);
    if (!preset) throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
    this.presetPicks.set(key, preset.id);
    return preset.agent;
  }
  // The latest Work's recorded settings, or its saved preset when older records lack settings.
  lastWorkPreset(project, slug, agent, skip = "") {
    if (!this.presets || !this.store || !project || !slug || !this.store.exists(project, L.linePath(slug))) return null;
    const doc = F.parseLine(this.readDoc(project, slug));
    const next = skip && doc.steps.find(w => w.id === skip);
    const inheritStarter = !next || (!next.replaces && !F.workflowOf(doc.steps, next));
    const frontOf = w => {
      const rel = this.stepDetail(project, slug, w);
      return rel && this.store.exists(project, rel) ? this.detailOf(project, rel).front : null;
    };
    for (const work of [...doc.steps].reverse()) {
      // A Challenger's Work is a visit: the Line's next Work runs as the one before it did.
      if (!F.AGENT_LIKE(work) || F.isUnsent(work) || work.id === skip || isChallengerWork(doc, work)) continue;
      const current = frontOf(work);
      if (!current && !work.done && !work.off) continue;
      const starter = inheritStarter && draftStarter(doc, work, w => w === work ? current : frontOf(w));
      const s = starter?.who === agent ? starter : work;
      const info = s === work ? current : frontOf(s);
      const who = s.who && s.who !== "you" ? s.who : String(info?.who || "").replace(/^@/, "");
      if (who !== agent) return null;
      const savedId = String(info?.["saved agent id"] || "").trim(), savedName = String(info?.["saved agent"] || "").trim();
      // Inherit what actually ran, not what an edited (or deleted) Settings preset says now.
      // Selected settings cover the interval before Codex reports its per-turn runtime facts.
      const selectedModel = String(info?.["selected model"] || "").trim();
      const defaultModel = !selectedModel && Boolean(info?.["selected effort"] || info?.["recorded selection"]);
      // A qualified selection is the runner's route. Recorded runtime names may omit that route.
      const model = defaultModel ? "" : selectedModel.includes("/") ? selectedModel : String(info?.model || selectedModel).trim();
      const effort = String(info?.effort || info?.["selected effort"] || "").trim();
      const selectedAccess = String(info?.["selected access"] || "").trim();
      // What was chosen too ("opus" where Claude reports claude-opus-5-5), so Run with the same saved agent steers in (PE-558).
      const chosen = { model:selectedModel || model, effort:String(info?.["selected effort"] || effort).trim(), ...(selectedAccess ? { access:selectedAccess } : {}) };
      if (model || effort || selectedAccess || (defaultModel && info["recorded selection"] !== "auto")) return { id:"", inherited:true, sourceWorkId:s.id, agent, model, effort, ...(selectedAccess ? { access:selectedAccess } : {}), chosen,
        name:this.presets.nameFor({ agent, model, effort, access:selectedAccess }) };
      const avail = this.presets.list().presets.filter(p => !p.auto && p.available && p.agent === agent);
      const hit = (savedId && avail.find(p => p.id === savedId)) || (savedName && avail.find(p => p.name === savedName)) || null;
      return hit ? this.presets.get(hit.id) : { id:"", inherited:true, sourceWorkId:s.id, agent, auto:true, name:this.agents.nameOf?.(agent) || agent };
    }
    return null;
  }
  // A pinned Run or explicit pick wins over the draft history and Settings defaults.
  // skip: the Work about to run. On Retry its own detail already says what it ran with; reading that would change its config and lose its conversation.
  workSettingsKey(project, slug, id) {
    const lineId = this.store.exists(project, L.linePath(slug)) ? this.store.parsed(project, L.linePath(slug)).front.id : "";
    return JSON.stringify([project.id, slug, lineId || "", id]);
  }
  pinSettings(project, slug, step, source = null, chosen = null) {
    if (!step) return;
    const key = this.key(project, slug), agent = step.who;
    if (source?.who && source.who !== agent) source = null;
    if (chosen?.agent !== agent) chosen = null;
    const pinned = source && this.workSettings.get(this.workSettingsKey(project, slug, source.id));
    const pinnedPreset = pinned?.id && this.presets?.get(pinned.id);
    const prior = pinned?.agent === agent && (!pinnedPreset || pinnedPreset.agent === agent) ? pinned : null;
    let info = source && this.store.exists(project, this.stepDetail(project, slug, source)) ? this.detailOf(project, this.stepDetail(project, slug, source)).front : {};
    let id = info["saved agent id"] || (source && this.stepPresets.get(`${key}:${source.id}`)) || "";
    const saved = id && this.presets?.get(id), recordedAgent = String(info.who || "").replace(/^@/, "");
    if ((recordedAgent && recordedAgent !== agent) || (saved && saved.agent !== agent)) { source = null; info = {}; id = ""; }
    const fallback = chosen || prior || (source ? saved : this.presetFor(project, slug, agent));
    const settings = chosen || prior || { ...fallback, agent, id:id || fallback?.id || "", model:info["selected model"] ?? info.model ?? fallback?.model ?? "", effort:info["selected effort"] ?? info.effort ?? fallback?.effort ?? "", access:info["selected access"] ?? (source ? (saved?.access || "") : fallback?.access || "") };
    // The picks of the Agent setup page are for a run with no saved agent. What a saved agent, or the Work before, leaves on Default stays so:
    // the runner's own default runs, as the saved agent's card says, and not a pick made for something else.
    const own = Boolean(settings.id && !String(settings.id).startsWith("auto:")) || Boolean(settings.inherited && !settings.auto) || info["recorded selection"] === "preset" || Boolean(info["saved agent"]);
    const model = settings.model || (!own && this.agents?.modelFor?.(agent)) || "";
    const effort = settings.effort || (!own && this.agents?.effortFor?.(agent)) || "";
    this.workSettings.set(this.workSettingsKey(project, slug, step.id), { ...settings, agent, model, effort, runnerDefaults:settings.runnerDefaults ?? (!source && !chosen && !fallback), access:settings.access || "", auto:!own && !model && !effort && !settings.access });
  }
  presetFor(project, slug, agent, skip = "") {
    const pinned = skip && this.workSettings?.get(this.workSettingsKey(project, slug, skip));
    if (pinned?.agent === agent) return pinned;
    if (!this.presets) return null;
    const own = skip ? this.presets.get(this.stepPresets.get(`${this.key(project, slug)}:${skip}`)) : null;
    if (own?.agent === agent) return own;
    const mine = this.presets.get(this.presetPicks.get(this.key(project, slug)));
    if (mine?.agent === agent) return mine;
    const prior = this.lastWorkPreset(project, slug, agent, skip);
    if (prior) return prior;
    const chosen = this.presets.defaultPreset();
    if (chosen?.agent === agent) return chosen;
    // When the person replaced this runner's automatic entry with one visible saved preset (e.g. setting Codex to Reviewed),
    // use that saved preset rather than silently falling back to runner defaults.
    const saved = (this.presets.list?.()?.presets || []).filter(p => !p.auto && p.available && p.showInPicker !== false && p.agent === agent);
    return saved.length === 1 ? this.presets.get(saved[0].id) : null;
  }
};
