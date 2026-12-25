"use strict";
// Challengers: another agent checks a finished Work and its findings go back.
const { createHash } = require("node:crypto");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Challengers = require("../../skills/challengers.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const { challengesOf, labelTime } = require("./steps.js");
const { Personal } = require("./names.js");

module.exports = class Challenges {
  // ---------- Challengers ----------
  // The Challengers the person chose for an Ask (challengers.js) step in once, when its Work is done and so is every sub-line it started:
  //   Work N → Ask "Sent Work N to Challenger ..." + the Challenger's Work, in a conversation of its own → Ask with what it found + a Work of the first agent,
  // which carries on its own conversation. A Challenger that finds nothing to fix ends it after its own Work.
  // True when the Line is not finished yet: a Work was added here, or sub-lines still run.
  // The line an Ask carries for the Challengers picked in the box, or "".
  challengerLine(names) { return this.challengers && Array.isArray(names) && names.length ? this.challengers.line(names) : ""; }
  skillLine(names) { return this.skills && Array.isArray(names) && names.length ? this.skills.line(names) : ""; }
  async challenge(project, slug, doc) {
    const key = this.key(project, slug);
    this.challengeWaits.delete(key);
    if (!this.challengers || !doc.steps.some(s => s.kind === "ask" && s.challengers?.length)) return false;
    const works = doc.steps.filter(F.AGENT_LIKE), facts = challengesOf(doc);
    // Its findings go back once, to the Work it looked at.
    const briefAsk = doc.steps.findLast(s => s.kind === "ask" && s.challenge?.role === "brief");
    if (briefAsk && !doc.steps.some(s => s.kind === "ask" && s.index > briefAsk.index && s.challenge?.role === "feedback")) {
      const looked = works.findLast(s => facts.get(s.id)?.role === "brief" && facts.get(s.id).ask === briefAsk.id);
      const challenged = works.find(s => s.id === briefAsk.challenge.work);
      const target = challenged?.done && !challenged.off ? challenged : works.findLast(s => !facts.get(s.id) && s.done && !s.off);
      if (looked?.done && !looked.off && target && await this.challengeBack(project, slug, { briefAsk, looked, target })) return true;
    }
    const due = this.challengeDue(project, slug, doc);
    if (!due) return false;
    const { target, list } = due;
    // Sub-lines still at work: the Line stays Working and is looked at again as each one ends (ended), and by the minute after a restart.
    if (F.orchestratorHost(doc.front) && this.activeChildrenOf(project, slug, doc, { includeExternal:true }).length) { this.challengeWaits.set(key, { project, slug }); return true; }
    // Pick the Challenger’s agent: explicit saved preset first, explicit "same" keeps target.who,
    // otherwise Auto picks an independent high-quality AI from a different model family than the builder (falling back cleanly).
    const explicitSame = list.some(c => c.runBy === "same");
    const explicitRunner = list.map(c => this.challengers.runner(c)).find(Boolean);
    const chosenReviewer = explicitRunner
      ? { preset:this.presets?.get(explicitRunner.id) || explicitRunner, reason:"Saved reviewer" }
      : explicitSame
        ? { preset:null, reason:"Work's own agent" }
        : this.reviewerFor(project, slug, { doc, target, list });
    const saved = chosenReviewer?.preset || null;
    const who = saved?.agent && this.agents.available().some(a => a.id === saved.agent && a.available && a.runs !== false) ? saved.agent : target.who;
    const names = list.map(c => c.name);
    const quoted = names.map(n => `"${n}"`);
    const whoList = quoted.length === 1 ? `Challenger ${quoted[0]}` : quoted.length === 2 ? `Challengers ${quoted[0]} and ${quoted[1]}` : `Challengers ${quoted.slice(0, -1).join(", ")}, and ${quoted.at(-1)}`;
    const reviewerNote = chosenReviewer?.note ? ` (${chosenReviewer.note})` : "";
    const ask = F.askStep({ words:`Sent ${target.label} to ${whoList} to check for issues${reviewerNote}.`, refs:[F.challengerLine(names), F.challengeMark("brief", target.id)], via:F.CHALLENGE_VIA, taskMode:"new" });
    const added = this.addChallengeWork(project, slug, ask, who, target);
    if (!added) return false;
    if (saved?.agent === who) { this.stepPresets.set(`${key}:${added.id}`, saved.id); this.pinSettings(project, slug, added, null, saved); }
    else this.pinSettings(project, slug, added, target);
    await this.next(project, slug);
    return true;
  }
  // Independent high-quality AI reviewer for Challengers when runBy is Auto (""):
  // excludes model families that built in this Line, respects allowDelegation !== false (PE-1270),
  // prefers least-busy higher-quality candidates, and falls back gracefully when only one family exists.
  reviewerFor(project, slug, { doc, target } = {}) {
    const familyOf = WorkflowRun.familyOf;
    const presetsList = this.presets?.list?.()?.presets || [];
    const availableRunners = new Set((this.agents?.available?.() || []).filter(a => a.available && a.runs !== false).map(a => a.id));
    const hasSaved = presetsList.some(p => !p.auto && p.available);
    const eligible = presetsList.filter(p =>
      p && p.available && p.showInPicker !== false && availableRunners.has(p.agent)
      && (!hasSaved || (!p.auto && p.allowDelegation !== false))
    );
    if (!eligible.length) return { preset:null, note:"checked by same AI: no other agent available" };

    const key = this.key(project, slug);
    const targetPresetId = this.stepPresets.get(`${key}:${target?.id || ""}`) || target?.savedAgentId || "";
    const targetPreset = targetPresetId ? presetsList.find(p => p.id === targetPresetId) : null;
    const targetRunner = target?.who || target?.agent || targetPreset?.agent || "";
    const targetModel = targetPreset?.model || target?.model || "";
    const builderFamilies = new Set(targetRunner || targetModel ? [familyOf(targetRunner, targetModel)] : []);
    for (const s of (doc?.steps || [])) {
      if (!F.AGENT_LIKE(s) || s.challenge) continue;
      const pid = this.stepPresets.get(`${key}:${s.id}`) || "";
      const pr = pid ? presetsList.find(p => p.id === pid) : null;
      if (s.who) builderFamilies.add(familyOf(s.who, pr?.model || ""));
    }

    const busyCounts = new Map();
    for (const [, run] of (this.localRunEntries?.() || [])) {
      if (run && !run.stopping && run.agent) busyCounts.set(run.agent, (busyCounts.get(run.agent) || 0) + 1);
    }
    const effortRank = e => ({ max:6, xhigh:5, high:4, medium:3, low:2, minimal:1, none:0 }[String(e || "").toLowerCase()] ?? 3);
    const rankScores = (() => {
      try { return this.orchestrator?.rankFor?.(project, { presets:eligible }) || null; } catch { return null; }
    })();

    const scoreCandidate = p => {
      const r = rankScores?.get?.(p.id);
      const q = Number.isFinite(r?.quality) ? r.quality : 0.8;
      const qTime = Number.isFinite(r?.qualityAdjustedMinutes) ? r.qualityAdjustedMinutes : 15;
      const busy = busyCounts.get(p.agent) || 0;
      const eff = effortRank(p.effort);
      return { p, q, qTime, busy, eff, fam:familyOf(p.agent, p.model) };
    };
    const cmp = (a, b) => (Math.abs(b.q - a.q) > 0.05 ? b.q - a.q : 0) || (a.busy - b.busy) || (a.qTime - b.qTime) || (b.eff - a.eff) || String(a.p.id).localeCompare(String(b.p.id));

    const scored = eligible.map(scoreCandidate);
    const crossFamily = scored.filter(c => !builderFamilies.has(c.fam)).sort(cmp);
    if (crossFamily.length) {
      return { preset:crossFamily[0].p, note:`independent ${crossFamily[0].fam} reviewer` };
    }
    const diffModel = scored.filter(c => c.p.id !== targetPresetId && (c.p.model || c.p.agent) !== (targetPreset?.model || target?.who)).sort(cmp);
    if (diffModel.length) {
      return { preset:diffModel[0].p, note:`different model in ${diffModel[0].fam} family` };
    }
    return { preset:null, note:"checked by same AI: no other model family free" };
  }
  // The Challengers due now and the Work they look at: the Work that answered the Ask they were picked on, not the Line's newest, which may
  // answer another Ask that finished first. Due once that Work is done. Passed over when the person sent another Ask after it ended, so it
  // was left behind, or a Challenger already looked at a later Work. { chosen, target, list }, or null.
  challengeDue(project, slug, doc) {
    if (!this.challengers) return null;
    const works = doc.steps.filter(F.AGENT_LIKE), facts = challengesOf(doc), at = id => doc.steps.findIndex(s => s.id === id);
    const briefs = doc.steps.filter(s => s.kind === "ask" && s.challenge?.role === "brief");
    const lookedUpTo = Math.max(-1, ...briefs.map(s => at(s.challenge.work)));
    const asked = doc.steps.filter(s => s.kind === "ask" && F.isSentAsk(s) && !s.challenge);
    for (const chosen of asked.filter(s => s.challengers?.length)) {
      const target = works.findLast(w => !facts.get(w.id) && F.asksFor(doc.steps, w).some(a => a.id === chosen.id));
      if (!target || !target.done || target.off || at(target.id) <= lookedUpTo) continue;
      const rel = this.stepDetail(project, slug, target);
      const ended = labelTime(rel && this.store.exists(project, rel) ? F.splitFront(this.store.readText(project, rel).text).front.ended : "");
      if (ended && asked.some(s => s.index > target.index && labelTime(s.when) > ended)) continue;
      const list = typeof this.challengers.resolveForProject === "function"
        ? this.challengers.resolveForProject(chosen.challengers, project, { historical:true, store:this.store, limit:F.CHALLENGERS_MOST })
        : this.challengers.resolveHistorical(chosen.challengers);
      if (list.length) return { chosen, target, list };
    }
    return null;
  }
  // What the Challenger found goes to the Work's agent, which finishes the job. Nothing to fix: the Line ends with the Challenger's Work.
  async challengeBack(project, slug, { briefAsk, looked, target }) {
    const key = this.key(project, slug), rel = this.stepDetail(project, slug, looked);
    const detail = this.store.exists(project, rel) ? this.store.readText(project, rel).text : "";
    // Read here before: it had nothing to fix.
    if (detail && F.splitFront(detail).front.challenge) return false;
    const result = (detail && F.resultOf(F.sectionText(detail, "Result")).text) || looked.out || "";
    const verdict = Challengers.verdictOf(result), na = Boolean(verdict.na), nothing = na || verdict.clear || !result.trim();
    const wfRules = this.workflows?.getRules?.() || null;
    const autoFixRule = wfRules ? wfRules.autoFix : (this.playbooks?.getRules?.().selfFix === false ? "off" : "p0p1");
    // Spec 3.4: hand-picked Challengers self-fix only when blocking > 0 and autoFix is not off.
    const selfFixEnabled = autoFixRule !== "off" && Number(verdict.blocking) > 0;
    // Counted once: the verdict in the Challenger's Work file says this was read.
    const read = () => {
      if (!detail) return;
      this.challengers.count(briefAsk.challengers, !nothing, { na });
      const label = na ? "not applicable" : nothing ? "nothing to fix" : verdict.count ? `${verdict.count} to fix${verdict.blocking ? ` (${verdict.blocking} blocking)` : ""}` : "to fix";
      this.store.writeText(project, rel, F.setFront(this.store.readText(project, rel).text, { challenge:label }));
    };
    if (nothing || !selfFixEnabled) {
      read();
      if (!nothing && (!wfRules || wfRules.nextFromFindings !== false)) {
        const targetRel = this.stepDetail(project, slug, target);
        if (targetRel && this.store.exists(project, targetRel)) {
          const totalFindings = (Number(verdict.count) || 0) + (Number(verdict.notes) || 0);
          if (totalFindings > 0) {
            const targetText = this.store.readText(project, targetRel).text;
            let existing = [];
            try { existing = JSON.parse(F.splitFront(targetText).front.next || "[]"); } catch { existing = []; }
            if (!Array.isArray(existing)) existing = [];
            const btn = {
              label:Number(verdict.blocking) > 0
                ? `Fix ${verdict.blocking} serious ${verdict.blocking === 1 ? "finding" : "findings"}`
                : `Fix ${totalFindings} smaller ${totalFindings === 1 ? "finding" : "findings"}`,
              ask:`Fix the findings from ${looked.label}: ${this.store.place(project, rel)}.`,
            };
            const merged = [btn, ...existing.filter(x => x?.ask && x.ask !== btn.ask)].slice(0, 3);
            this.store.writeText(project, targetRel, F.setFront(targetText, { next:JSON.stringify(merged) }));
          }
        }
      }
      return false;
    }
    const doc = F.parseLine(this.readDoc(project, slug)), names = briefAsk.challengers || [], challenged = doc.steps.find(s => s.id === briefAsk.challenge.work) || target;
    // Sent to the Orchestrator on a regular Line, the Work that takes the findings is an Orchestrator's Work too.
    const orchestrate = !/^(?:yes|true)$/i.test(String(doc.front.orchestrator || "")) && F.asksFor(doc.steps, target).some(a => a.orchestrate);
    const ask = F.askStep({ words:`${looked.label} checked ${challenged.label} and found issues to fix. Address its findings and finish the job.`, refs:[F.challengerLine(names), F.challengeMark("feedback", briefAsk.challenge.work)].filter(Boolean), via:F.CHALLENGE_VIA, orchestrate });
    const added = this.addChallengeWork(project, slug, ask, target.who, target, target.kind === "review" ? "review" : "work");
    if (!added) return false;
    read();
    this.pinSettings(project, slug, added, target);
    const own = this.stepPresets.get(`${key}:${target.id}`);
    if (own) this.stepPresets.set(`${key}:${added.id}`, own);
    // It carries on the conversation of the Work it finishes, not the Challenger's (prepareTask).
    const seed = F.detailPath(slug, added.id), now = F.parseLine(this.readDoc(project, slug));
    if (!this.store.exists(project, seed)) this.store.writeText(project, seed, F.setFront(F.initialDetail({ slug, title:now.title || slug, label:added.label, who:target.who, started:F.nowLabel(), asks:F.asksFor(now.steps, added) }), { "continued from work":target.id }));
    await this.next(project, slug);
    return true;
  }
  // What a challenge adds to the prompt of its Work: the briefs and where the work is for the Challenger, the findings for the Work after it.
  challengeSays(project, slug, doc, step, challenged) {
    const fileOf = work => { try { return work ? this.store.place(project, this.stepDetail(project, slug, work)) : ""; } catch { return ""; } };
    const facts = challengesOf(doc), target = doc.steps.find(s => s.id === challenged.work), briefAsk = doc.steps.find(s => s.id === challenged.ask);
    if (challenged.role === "brief") {
      const saved = this.challengers?.resolveHistorical(challenged.names) || [];
      // A Challenger deleted since it was picked still looks, with its name as the brief.
      // The Personal agent's "Your taste" check reads the person's taste rules as they are now (personal.js).
      const briefOf = c => this.personal && c.virtual && c.id === Personal.TASTE_ID ? this.personal.tasteBrief(project.id) : c.brief;
      const list = saved.length ? saved.map(c => ({ name:c.name, brief:briefOf(c) })) : challenged.names.map(name => ({ name, brief:`Challenge the work as "${name}" would: find what is wrong with it and how to fix it.` }));
      // The job: the person's words the challenged Work answered, without those of another Ask that came in meanwhile.
      const answered = target ? F.asksFor(doc.steps, target).filter(s => !s.challenge) : [];
      const sent = doc.steps.filter(s => s.kind === "ask" && F.isSentAsk(s) && !s.challenge && s.index < (briefAsk?.index ?? step.index));
      const from = sent.findLast(s => s.challengers?.length) || sent.at(-1);
      const request = (answered.length ? answered : sent.filter(s => from && s.index >= from.index)).map(s => s.text).filter(Boolean).join("\n\n");
      const subLines = F.orchestratorHost(doc.front) ? this.childLinesOf(project, slug, doc).slice(0, 30).map(t => { try { return this.store.place(project, L.linePath(t.slug)); } catch { return ""; } }).filter(Boolean) : [];
      return Challengers.briefSays({ challengers:list, work:target?.label || "the Work", workFile:fileOf(target), request, subLines, lineFile:this.store.place(project, L.linePath(slug)) });
    }
    // Its findings: the result of the Challenger's Work answering that Ask.
    const looked = doc.steps.findLast(s => F.AGENT_LIKE(s) && s.index < step.index && facts.get(s.id)?.role === "brief" && facts.get(s.id).work === challenged.work);
    const rel = looked && this.stepDetail(project, slug, looked), text = rel && this.store.exists(project, rel) ? this.store.readText(project, rel).text : "";
    const findings = (text && F.resultOf(F.sectionText(text, "Result")).text) || looked?.out || "";
    if (!findings.trim()) return "";
    return Challengers.feedbackSays({ names:challenged.names, work:target?.label || "your work", findings, findingsFile:fileOf(looked) });
  }
  // The Skills that apply to a Work (skills.js): every always-on Skill, plus those the Ask it answers picked. A Challenger's own
  // Work and an auto review's Work do not get them. Inside one conversation the same text is sent once, even across a restart:
  // `known.skillsSent` keeps each Skill's id and a hash of its text, as the Orchestrator brief keeps its resumed tier.
  skillSays({ answers = [], known = null, scheduled = false, autopilot = false } = {}) {
    if (!this.skills) return { text:"", sent:null };
    const before = known?.skillsSent && typeof known.skillsSent === "object" ? known.skillsSent : null;
    const picked = scheduled ? [] : (Array.isArray(answers) ? answers : []).flatMap(a => Array.isArray(a?.skills) ? a.skills : []);
    const chosen = [];
    const base = [...this.skills.alwaysOn(), ...(autopilot && !scheduled ? this.skills.autopilotAlwaysOn() : []), ...this.skills.resolve(picked)];
    for (const s of base) if (!chosen.some(x => x.id === s.id)) chosen.push(s);
    if (!chosen.length) return { text:"", sent:before };
    const sent = { ...(before || {}) }, fresh = [];
    for (const s of chosen) {
      const hash = createHash("sha256").update(s.text).digest("hex").slice(0, 16);
      if (sent[s.id] === hash) continue;
      fresh.push(s); sent[s.id] = hash;
    }
    if (!fresh.length) return { text:"", sent };
    this.skills.count(fresh.map(s => s.id));
    return { text:[
      `PenEcho has ${fresh.length === 1 ? "a Skill" : "Skills"} for this work: follow ${fresh.length === 1 ? "it" : "them"} in everything you do here.`,
      ...fresh.map(s => `<skill name="${s.name}">\n${s.text}\n</skill>`),
    ].join("\n\n"), sent };
  }
};
