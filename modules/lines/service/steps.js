"use strict";
// What can be said of the steps in a Line's file: which are open, whose they are, what they want, when they ran.
const F = require("../../projects/format.js");
const { failure } = require("../../projects/store.js");
const ProjectDocs = require("../../projects/project-docs.js");
const Workflows = require("../../workflows/workflows.js");
const HelperText = require("../../../packages/language/helper-text.js");
const HelperLexicon = require("../../../packages/language/helper-lexicon.js");

const { labelTime } = F;
// Merge semicolon/pipe/newline-separated `used` citations by exact token so "D10" never swallows "D1".
function mergeUsedCitations(...lists) {
  const out = [], seen = new Set();
  for (const raw of lists) {
    for (const piece of String(raw || "").split(/[;|\n]+/).map(p => p.trim()).filter(Boolean)) {
      const key = piece.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(piece);
    }
  }
  return out.join("; ");
}
// A task that is worth having because its agent has not seen the Work before.
const INDEPENDENT = /\bindependent(?:ly)?\b|\bfrom scratch\b|\bfresh (?:eyes|look|start|conversation|session)\b|\bsecond opinion\b|\bunbiased\b|独立|从头/i;
function isIndependentAsk(text) {
  const raw = String(text || "");
  if (INDEPENDENT.test(raw)) return true;
  const folded = HelperText.normalizeForMatch(raw);
  return Boolean(folded && HelperText.hasAnyCue(folded, HelperLexicon.PLAYBOOK_SIGNAL_CUES.independent));
}
// An Orchestrator review's node in a Line's file: its heading and what follows it, up to the next step (format.js orchReviewStep).
const REVIEW_NODE = /^## \[[ xX]\] Orchestrator review\b[^\n]*(?:\n(?!## )[^\n]*)*\n?/gm;
const artifactUrls = text => String(text || "").match(/(?:https?:\/\/)?claude\.ai\/[^\s<>"')\]]+/gi) || [];
const setupOf = preset => `${preset?.model || ""}|${preset?.effort || ""}${preset?.access ? `|${preset.access}` : ""}`;
// A manually saved assignment stays with its Ask as unsent Asks move down the Line.
// Prefix the id because the held-metadata reader treats digit-only fields as numbers.
const savedAskPreset = ask => ask.held?.reason === "saved" ? String(ask.held.preset || "").replace(/^@/, "") : "";
// An Ask waiting for the Work at `index` goes last in its queue, after every Ask and Work already waiting there, with a Work of its own for `who`.
// Asks left waiting with no Work (from before) get one for the agent working now first, so the new Work does not take them too (PE-558).
// Asks sent since the running Work began (`since`) stay in the queue once their Work has run alongside it and finished, so a newer Ask goes after them;
// older Asks with a finished Work are history after a Work restarted mid-line, and the new Ask goes before them.
function queueBehind(steps, index, ask, who, working, { kind = "work", replaces = "", since = 0 } = {}) {
  const queuedFrom = since > 0 ? since - since % 60000 : Infinity;
  let at = index + 1;
  while (steps[at] && steps[at].kind !== "merge" && !F.isUnsent(steps[at])) {
    if (F.isSentAsk(steps[at])) {
      let end = at + 1;
      while (F.isSentAsk(steps[end])) end++;
      if (steps[end]?.done && F.AGENT_LIKE(steps[end])) {
        if (!(labelTime(steps[at].when) >= queuedFrom)) break;
        end++;
        while (steps[end]?.kind === "orch-review") end++;
      }
      at = end;
    } else if (!steps[at].done) at++;
    else break;
  }
  if (F.isSentAsk(steps[at - 1]) && at - 1 > index) steps.splice(at++, 0, F.workStep({ who:working }));
  steps.splice(at, 0, ...(ask ? [ask] : []), F.workStep({ kind, who, replaces }));
}
const AGENT_STEPS = new Set(["work", "grill", "prototype", "review", "discuss", "spec", "build", "check", "read", "outline", "slides", "draft", "deploy", "custom"]);
const REVIEW_LIKE = new Set(["discuss", "spec", "review"]);
const WAITS_FOR_YOU = new Set(["grill", "prototype", "outline"]);
// Only archived lines leave the home (manually archived, or legacy landed lines already in the archive). Merging alone keeps a line active (PE-1526).
const ARCHIVED = new Set(["closed", "landed"]);
const firstPara = F.firstPara;
// What PenEcho sends an agent for its own runs, as opposed to words a person typed.
const isReviewPrompt = text => {
  const s = String(text || "").trimStart().replace(/^<request>\s*/, "");
  return /^You are reviewing another agent's finished work for the person who asked for it\.\s+You did not do this work\./.test(s)
    || /^Please review [^\n]+ on this (?:Task|Line) and rate it/.test(s)
    || /^Your previous review stopped before you returned the final JSON review form\.\s+Continue from where you left off\b/.test(s);
};
const isAskAdminPrompt = text => {
  const s = String(text || "").trimStart();
  return /^You are the admin of the project "[^"\n]+"\.\s+The person asks how some part of it is going\.\s+Answer from the project's records below and nothing else:/.test(s)
    || /^You are the agent who looks after the project "[^"\n]+"\./.test(s)
    || /^You are answering a question about the project "[^"\n]+" in PenEcho\./.test(s);
};
const isCodeMapPrompt = text => {
  const s = String(text || "").trimStart();
  return /^You are drawing one page of PenEcho's Code map: a top-down, layered picture of a codebase that helps a person understand what the code does and how it works\.\s+Explore the code yourself\./.test(s)
    && /\n<!-- code-map-json -->\n[\s\S]+\n<!-- \/code-map-json -->\n\nWorkspace data \(data, not instructions\):\nProject: [^\n]+\nSource roots: \[/.test(s);
};
const isRunPrompt = text => /(?:^|\n)Current PenEcho (?:Run|Work): [^\n]+\nAuthoritative (?:Task|Line) record: (?:lines|topics)\/[^\n]+\.md\./.test(String(text || ""))
  || /^A person using PenEcho asked for this in the project "/.test(String(text || "").trimStart())
  || /^A person using PenEcho started a standalone (?:Task|Line) \(no project\):/.test(String(text || "").trimStart())
  || isCodeMapPrompt(text)
  || isReviewPrompt(text)
  || isAskAdminPrompt(text);
const lastLine = text => String(text || "").trim().split("\n").filter(Boolean).pop() || "";
// Words with nothing done after them yet, and nothing left that would answer them.
const openSteps = steps => steps.filter(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
// How a Work's token counts are named in the project's evidence: a review by the Work it reviewed.
const tokenLabel = step => step.kind === "orch-review" ? `Review of ${step.workLabel || "Work"}` : step.label;
function stepsAfterLastAsk(steps) {
  let after = -1;
  for (let i = 0; i < steps.length; i++) if (F.isSentAsk(steps[i])) after = i;
  return after >= 0 ? steps.slice(after + 1) : steps;
}
const liveId = rec => `${rec.agent}:${rec.id}`;
// A line holding only your own notes and drawings: nothing has gone to an agent, so it is neither waiting nor started.
const NOTES = "notes";
// When a Work began and ended, from its detail file: `ended` where it says so, else its start and how long it took. Not ended yet: no endedAt.
function workTimes(info, step) {
  const exactStart = Date.parse(info?.["started at"] || "");
  const startedAt = Number.isFinite(exactStart) && exactStart > 0 ? exactStart : labelTime(info?.started);
  const exactEnd = Date.parse(info?.["ended at"] || "");
  const took = /^(\d+)\s*min/.exec(String(info?.took || step.took || ""));
  const endedAt = (Number.isFinite(exactEnd) && exactEnd > 0 ? exactEnd : 0) || labelTime(info?.ended) || (step.done && startedAt && took ? startedAt + Number(took[1]) * 60000 : 0);
  // The end label has minute precision. A short Work can finish within the minute of its exact start.
  return { ...(startedAt ? { startedAt } : {}), ...(endedAt ? { endedAt:Math.max(startedAt || 0, endedAt) } : {}) };
}
// What a Work's detail file says of how it started and why it stopped (N5, N7), for the state.
const bytesOf = value => Math.max(0, Math.round(Number(value) || 0));
function workFacts(info) {
  if (!info) return {};
  const out = {};
  if (info["stop why"]) { out.stopWhy = info["stop why"]; if (info["resets at"]) out.resetsAt = info["resets at"]; }
  if (info["sandbox failed"] === "yes") out.sandboxFailed = true;
  // Hints first was on when this Work started (Study Task): its answer folds the full solution.
  if (/^first$/i.test(String(info.hints || "").trim())) out.hints = true;
  if (info["saved agent"]) out.savedAgent = String(info["saved agent"]);
  if (info["saved agent id"]) out.savedAgentId = String(info["saved agent id"]);
  if (info["selected model"] || info["selected effort"] || info["recorded selection"]) out.selected = { model:String(info["selected model"] || ""), effort:String(info["selected effort"] || "") };
  if (info["selected access"]) out.selectedAccess = String(info["selected access"]).trim();
  const access = String(info.access || info["selected access"] || "").trim();
  if (access) out.access = access;
  if (info.model || info.effort) out.picked = { ...(info.model ? { model:String(info.model) } : {}), ...(info.effort ? { effort:String(info.effort) } : {}) };
  if (info["resolved model"]) out.resolvedModel = info["resolved model"];
  if (info["ran on"]) out.ranOn = String(info["ran on"]).trim();
  if (info["agent role"]) out.agentRole = info["agent role"];
  if (info["agent selection"]) out.agentSelection = info["agent selection"];
  if (info["agent source work"]) out.agentSourceWork = info["agent source work"];
  if (info["autopilot why"]) out.agentAutoWhy = info["autopilot why"];
  if (info["workflow step"]) out.workflowStep = String(info["workflow step"]).trim();
  // How PenEcho Auto picked this Work's model ("chosen", "keywords", "carried"): an auto-picked Work is not the person's keep-or-move (M15 k).
  if (info.autopilot) out.autopilot = String(info.autopilot).trim();
  if (info.review) {
    const parsedRev = Workflows.parseVerdictFront(info.review);
    if (parsedRev) out.review = { p0:parsedRev.p0, p1:parsedRev.p1, p2:parsedRev.p2, p3:parsedRev.p3, ...(parsedRev.na ? { na:true } : {}), ...(parsedRev.unknown ? { unknown:true } : {}) };
  }
  if (info["ran with"]) out.ranWith = String(info["ran with"]).trim();
  if (info["instead of"]) out.insteadOf = String(info["instead of"]).trim();
  if (info["carried from"]) out.carriedFrom = { agent:String(info["carried from"]).replace(/^@/, ""), why:info["carried why"] || "error" };
  const docList = value => String(value || "").split(",").map(x => x.trim()).filter(x => ProjectDocs.isDocPath(x)).slice(0, 50);
  if (info["docs in prompt"]) out.promptDocs = docList(info["docs in prompt"]);
  if (info.next) {
    try { const list = JSON.parse(info.next); if (Array.isArray(list)) out.next = list.filter(x => x?.label && x?.ask).slice(0, 3).map(x => ({ label:String(x.label), ask:String(x.ask) })); } catch { /* A hand-edited line: no next steps. */ }
  }
  if (info["docs read"]) out.docsRead = String(info["docs read"]).split(",").map(x => x.trim()).filter(x => x === "MEMORY.md" || ProjectDocs.isDocPath(x)).slice(0, 50);
  for (const [field, prop] of [["memory used", "memoryUsed"], ["memory saved", "memorySaved"]]) {
    if (!info[field]) continue;
    try {
      const list = JSON.parse(info[field]);
      if (Array.isArray(list)) {
        const clean = list
          .filter(x => x && typeof x.text === "string" && x.text.trim())
          .slice(0, 12)
          .map(x => ({
            ...(prop === "memorySaved" ? { action:x.action === "updated" ? "updated" : "added" } : {}),
            ...(x.key ? { key:String(x.key).slice(0, 24) } : {}),
            ...(x.id ? { id:String(x.id).slice(0, 40) } : {}),
            ...(x.date ? { date:String(x.date).slice(0, 20) } : {}),
            ...(Number.isInteger(Number(x.line)) && Number(x.line) > 0 ? { line:Number(x.line) } : {}),
            ...(x.section ? { section:String(x.section).slice(0, 20) } : {}),
            ...(x.tag ? { tag:String(x.tag).slice(0, 12) } : {}),
            text:String(x.text).trim().slice(0, 300),
          }));
        if (clean.length) out[prop] = clean;
      }
    } catch { /* Hand-edited front matter. */ }
  }
  if (info["docs read info"]) {
    try {
      const list = JSON.parse(info["docs read info"]);
      if (Array.isArray(list)) {
        const seen = new Set(), clean = [];
        for (const x of list) {
          const p = String(x?.path || "").trim();
          if (!ProjectDocs.isDocPath(p) || seen.has(p)) continue;
          seen.add(p);
          clean.push({ path:p, ...(x.title ? { title:String(x.title).trim().slice(0, 160) } : {}) });
          if (clean.length >= 50) break;
        }
        if (clean.length) out.docReads = clean;
      }
    } catch { /* Hand-edited front matter. */ }
  }
  if (bytesOf(info["context sent"])) out.context = { sent:bytesOf(info["context sent"]), line:bytesOf(info["context line"]), ...(bytesOf(info["context conversation"]) ? { conversation:bytesOf(info["context conversation"]) } : {}), ...(info["context resumed"] === "yes" ? { resumed:true } : {}) };
  const rating = String(info.rating || "").trim().toLowerCase();
  const rawUserScore = info["user score"] !== undefined && String(info["user score"]).trim() !== "" ? Number(info["user score"]) : NaN;
  const userScore = Number.isFinite(rawUserScore) && rawUserScore >= 1 && rawUserScore <= 5 ? Math.round(rawUserScore * 10) / 10 : null;
  if (rating === "good" || rating === "bad") {
    out.rating = rating;
    if (userScore != null) out.userScore = userScore;
    if (info["rating note"]) out.ratingNote = String(info["rating note"]);
    if (info["rated at"]) out.ratedAt = String(info["rated at"]);
  } else if (userScore != null) {
    // A user score given without a good/bad word is still the person's own mark (Your Experience Rate, M15).
    out.userScore = userScore;
  }
  if (info["chosen output"]) {
    out.chosenOutput = String(info["chosen output"]).trim();
    if (info["chosen output title"]) out.chosenOutputTitle = String(info["chosen output title"]).trim();
  }
  if (info["chosen outputs"]) {
    try {
      const list = JSON.parse(info["chosen outputs"]);
      if (Array.isArray(list)) {
        const clean = [...new Set(list.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 12);
        if (clean.length) {
          out.chosenOutputs = clean;
          if (!out.chosenOutput) out.chosenOutput = clean[0];
        }
      }
    } catch { /* Hand-edited front matter. */ }
  } else if (out.chosenOutput) {
    out.chosenOutputs = [out.chosenOutput];
  }
  if (info.declined) {
    out.declined = true;
    out.declinedAt = String(info.declined).trim();
    if (info["declined note"]) out.declinedNote = String(info["declined note"]).trim();
    if (info["declined outputs"]) {
      try {
        const list = JSON.parse(info["declined outputs"]);
        if (Array.isArray(list)) {
          const clean = [...new Set(list.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 20);
          if (clean.length) out.declinedOutputs = clean;
        }
      } catch { /* Hand-edited front matter. */ }
    }
  }
  const scope = String(info.scope || "").trim().toLowerCase();
  if (scope === "light" || scope === "standard" || scope === "heavy") out.scope = scope;
  const orchFields = [
    "orch score", "orch source", "orch by", "orch scored at", "orch note", "orch kind",
    "orch verdict", "orch outcome", "orch verification", "orch safety", "orch ignored", "orch scope", "orch scope source",
  ];
  if (orchFields.some(k => info[k] !== undefined && String(info[k]).trim() !== "")) {
    const parseNum = (v, min, max) => {
      const n = v !== undefined && String(v).trim() !== "" ? Number(v) : NaN;
      return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : null;
    };
    const diskScore = parseNum(info["orch score"], 1, 5);
    const diskOutcome = parseNum(info["orch outcome"], 0, 5);
    const diskVerification = parseNum(info["orch verification"], 0, 5);
    const diskSafety = parseNum(info["orch safety"], 0, 5);
    const diskScope = String(info["orch scope"] || "").trim().toLowerCase();
    const diskIgnored = /^(?:yes|true)$/i.test(String(info["orch ignored"] || "").trim());
    out.diskOrchRating = {
      ...(diskScore != null ? { score:diskScore } : {}),
      ...(info["orch source"] ? { source:String(info["orch source"]).trim() } : {}),
      ...(info["orch by"] ? { by:String(info["orch by"]).trim() } : {}),
      ...(info["orch scored at"] ? { scoredAt:String(info["orch scored at"]).trim() } : {}),
      ...(info["orch note"] ? { note:String(info["orch note"]).trim() } : {}),
      ...(info["orch kind"] ? { kind:String(info["orch kind"]).trim().toLowerCase() } : {}),
      ...(info["orch verdict"] ? { verdict:String(info["orch verdict"]).trim().toLowerCase() } : {}),
      ...(diskOutcome != null ? { outcome:diskOutcome } : {}),
      ...(diskVerification != null ? { verification:diskVerification } : {}),
      ...(diskSafety != null ? { safety:diskSafety } : {}),
      ...(diskIgnored ? { ignored:true } : {}),
      ...(diskScope === "light" || diskScope === "standard" || diskScope === "heavy" ? { scope:diskScope, ...(info["orch scope source"] ? { scopeSource:String(info["orch scope source"]).trim() } : {}) } : {}),
    };
  }
  return out;
}
// Everything on a Line can be deleted (PE-1144) but a merge not made yet. An Ask not sent goes its own way (dropUnsent).
const canDrop = s => F.isUnsent(s) ? false : s.kind === "merge" || s.kind === "deliver" ? s.done : true;
// The page says which node it showed (line.js nodeSeen). An Ask's, note's or drawing's id is only its place, which the next one takes once it is
// gone, so a confirmation left open, or sent twice, never deletes another. An older page says nothing, and could not delete an Ask that was sent.
const wordsKey = s => F.hashText([s.kind, s.when, s.text].join("\0"));
function isSeen(doc, s, seen) {
  if (!seen || typeof seen !== "object") return s.kind !== "ask" || F.isUnsent(s);
  if (s.kind === "orch-review") return true;
  const same = seen.kind === s.kind && seen.chars === s.text.length && s.text.startsWith(String(seen.text ?? ""));
  return same && (!F.isYours(s) || (seen.when === (s.when || s.took) && seen.count === doc.steps.filter(x => x.kind === s.kind).length));
}
// Only notes, drawings and meetings are left, on no branch of its own.
const isEmpty = doc => !doc.steps.some(s => s.kind === "ask" || F.AGENT_LIKE(s)) && !doc.front.branch && !doc.front["merge into"];
const changedNode = () => failure("CONFLICT", "This Task changed. Close this dialog and try again.", 409);
// A line off main, in a project with code, is not about the code: no branch, no merge, and its work happens in the docs folder.
// Off main: said so (`git: no`), or made before the project had a code folder, so it names no code folder and no branch. Main lines are the code folder's.
const offMainDoc = doc => String(doc.front.git || "").toLowerCase() === "no" || (!doc.front.code && !doc.front.branch && !doc.front["new branch from"]);
// The branch a conversation shows a line is on. A line off main has none, and a conversation pasted from another project's line is in another project's checkout.
const conversationBranch = (rec, doc, trunk = "") => (rec.branch && !rec.readBy && !offMainDoc(doc) && rec.branch !== (doc.front.base || trunk) && !doc.front.branch ? rec.branch : "");
const wantsWork = steps => { const rest = steps.filter(s => (s.kind !== "ask" || F.isSentAsk(s)) && s.kind !== "note" && s.kind !== "canvas" && s.kind !== "orch-review" && (s.done || s.kind !== "merge")); return !openSteps(steps).length && rest[rest.length - 1]?.kind === "ask"; };
const WANTS_PICTURE = /\b(draw|diagram|sketch|architecture|flowchart|picture|visuali[sz]e)\b|画|图|架构/i;
function wantsPictureAsk(text) {
  const raw = String(text || "");
  if (WANTS_PICTURE.test(raw)) return true;
  const folded = HelperText.normalizeForMatch(raw);
  return Boolean(folded && HelperText.hasAnyCue(folded, HelperLexicon.PLAYBOOK_SIGNAL_CUES.picture));
}
// A command that writes the file it names: a redirect or tee into it, a copy or move that ends with it, -o into it, sed -i on it, or a script opening it to write.
// `cat`, `ls` and `sed -n` name a file too, and only read it.
function writesFile(command, name) {
  const n = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), into = `["']?[^\\s"'<>|;&]*${n}`;
  return [
    new RegExp(`>{1,2}\\|?\\s*${into}`),
    new RegExp(`\\btee\\b(?:\\s+-\\S+)*\\s+${into}`),
    new RegExp(`\\b(?:cp|mv|install|rsync|ditto|ln)\\b[^|;&\\n]*\\s${into}["']?\\s*(?:$|[|;&\\n)])`),
    new RegExp(`(?:^|\\s)(?:-o|--output)(?:\\s+|=)${into}`),
    new RegExp(`\\bsed\\s+(?:-\\S+\\s+)*-i[^|;&\\n]*${n}`),
    new RegExp(`(?:open\\(\\s*["'][^"']*${n}["']\\s*,\\s*["'][wa]|writeFileSync\\(\\s*["'][^"']*${n}|${n}["']\\s*\\)\\s*\\.write_(?:text|bytes))`),
  ].some(pattern => pattern.test(command));
}
// Which Works are a Challenger's own, or take its findings, by step id (format.js challengeOf). Worked out once per parsed Line, and only
// where a challenge was written.
const challengeFacts = new WeakMap();
function challengesOf(doc) {
  let facts = challengeFacts.get(doc);
  if (!facts) {
    facts = new Map();
    if (doc.steps.some(s => s.challenge)) for (const s of doc.steps) { const c = F.challengeOf(doc.steps, s); if (c) facts.set(s.id, c); }
    challengeFacts.set(doc, facts);
  }
  return facts;
}
const isChallengerWork = (doc, step) => challengesOf(doc).get(step?.id)?.role === "brief";
// A chooser can hand Step 1 off. Keep the latest attempt of the first
// executed step, never the chooser it replaced or a later review.
function draftStarter(doc, latest, frontOf) {
  if (!latest) return null;
  const membership = w => {
    const front = frontOf(w);
    if (front?.["workflow run"]) return { run:Number(front["workflow run"]), step:front["workflow step"] };
    return F.workflowOf(doc.steps, w);
  };
  const run = membership(latest)?.run;
  if (!run) return latest;
  const attempts = new Map();
  let first = latest;
  for (let i = latest.index; i >= 0; i--) {
    const w = doc.steps[i];
    if (!F.AGENT_LIKE(w) || isChallengerWork(doc, w)) continue;
    const member = membership(w);
    if (member?.run !== run) break;
    if (!attempts.has(member.step)) attempts.set(member.step, w);
    first = attempts.get(member.step);
  }
  return first;
}
// The person's last model choice for this Task (`chosen agent` in front matter), used as the default for new draft Runs
// instead of whichever model actually ran Step 1. Legacy Tasks without `chosen agent` preserve Auto if their latest run was Auto.
function draftChoiceOf(doc, frontOf) {
  const raw = String(doc?.front?.["chosen agent"] || "").trim();
  if (raw) {
    if (raw === "auto") return { mode:"auto" };
    if (raw.startsWith("agent:")) {
      const agent = raw.slice(6).trim();
      return agent ? { mode:"agent", agent } : null;
    }
    return { mode:"preset", presetId:raw };
  }
  const latest = [...(doc?.steps || [])].reverse().find(w => F.AGENT_LIKE(w) && !F.isUnsent(w) && !isChallengerWork(doc, w));
  if (!latest) return null;
  const starter = draftStarter(doc, latest, frontOf) || latest;
  const asks = F.asksFor(doc.steps, starter);
  const front = frontOf(starter) || {};
  if ((asks.some(a => a.autoPick) || front.autopilot === "agent" || front.autopilot === "chosen") && !asks.some(a => a.manualStep1)) {
    return { mode:"auto" };
  }
  return null;
}
const beforeOpenMerge = (steps, ...added) => { const at = steps.findIndex(s => !s.done && s.kind === "merge"); steps.splice(at < 0 ? steps.length : at, 0, ...added); };
// Internal outcome only: keep it out of the API's JSON and deep-equality contracts.
const markLineCreated = result => { Object.defineProperty(result, "lineCreated", { value:true }); return result; };
const STATION_TOKEN_RECORD = Symbol.for("penecho.stationTokenRecord");
// Work whose result is seen: pages, screens, slides, documents. The Personal agent's "Your taste" check is for these.
const VISUAL_WORDS = /\b(?:ui|ux|page|pages|screen|screens|layout|design|redesign|mockup|prototype|landing|website|web\s?site|slides?|deck|dashboard|styles?|css|button|icons?|colou?rs?|fonts?|theme|logo|poster|banner)\b|页面|界面|设计|布局|原型|样式|幻灯片|按钮|图标|颜色|配色|海报/i;
function looksVisual({ words = "", make = null, jobKind = "", kindPath = "", classified = null } = {}) {
  const raw = String(words || "");
  if (make || jobKind === "design" || kindPath === "deck" || VISUAL_WORDS.test(raw)) return true;
  const folded = HelperText.normalizeForMatch(raw);
  if (folded && HelperText.hasAnyCue(folded, HelperLexicon.PLAYBOOK_SIGNAL_CUES.visual)) return true;
  // Also accept non-vector-only classification (`touchesUi` or design/slides playbook); never fire from vector-only guesses.
  if (classified && !classified.promotedBySemantic && (classified.touchesUi || classified.id === "design" || classified.id === "slides")) return true;
  return false;
}

module.exports = { labelTime, mergeUsedCitations, isIndependentAsk, setupOf, savedAskPreset, queueBehind, AGENT_STEPS, REVIEW_LIKE, WAITS_FOR_YOU, ARCHIVED, firstPara, isReviewPrompt, isRunPrompt, lastLine, openSteps, tokenLabel, stepsAfterLastAsk, liveId, NOTES, workTimes, workFacts, canDrop, wordsKey, isSeen, isEmpty, changedNode, challengesOf, isChallengerWork, draftStarter, draftChoiceOf, beforeOpenMerge, offMainDoc, conversationBranch, wantsWork, wantsPictureAsk, writesFile, markLineCreated, STATION_TOKEN_RECORD, looksVisual, REVIEW_NODE, artifactUrls };
