"use strict";
// What an Orchestrator is told when it starts and later.
const { GIT_RULE } = require("../task-context.js");
const HelperText = require("../../../packages/language/helper-text.js");
const { MULTILINGUAL_QUESTION_RE } = require("../../../packages/language/helper-lexicon.js");
const { isTrivialAsk, inferLightScope } = require("../../../packages/language/job-scope.js");
const { MODEL_PRICES, isPureGreeting, yes } = require("./words.js");
const { BRIEF_CALLS, SUB_LINE_RULES } = require("./rules.js");

function addBrief(orch) {
  // Which tier of Orchestrator brief this Ask needs: "lookup" (model prices), "light" (trivial, simple chat, or narrow Light tweak),
  // or "full" (standard/heavy work or short follow-ups like "build it"). Both "light" and "full" carry the PenEcho Sub-Lines rule.
  function briefMode(doc, { askText = "", make = null, hasCanvas = false, hasAttachments = false } = {}) {
    if (!yes(doc?.front?.orchestrator) || orch.isPart(doc.front)) return "";
    if (doc.front.job === MODEL_PRICES) return "lookup";
    const text = String(askText || "").trim();
    if (!text || hasCanvas || make) return "full";
    if (isPureGreeting(text) || isTrivialAsk(text, { hasCanvas, hasAttachments })) return "light";
    const guess = orch.classifyKind(text, { make });
    const foldedText = HelperText.normalizeForMatch(text);
    const simpleQa = guess.kind === "plan" && text.length <= 400 && !/```/.test(text)
      && (/[?？]\s*$/.test(text) || /^(?:what|how|who|when|where|which|explain|tell me|define|what do you think|hello|hi|hey|thanks)\b/i.test(text) || MULTILINGUAL_QUESTION_RE.test(text))
      && !/\b(?:plan|architect\w*|roadmap|spec|strategy|release|system|workflow)\b|规划|架构|方案|路线图|アーキテクチャ|ロードマップ|아키텍처|로드맵|arquitectura|architektur/i.test(foldedText);
    if (simpleQa) return "light";
    if (inferLightScope(text, { kind:guess.kind, hasCanvas, hasAttachments })) return "light";
    return "full";
  }
  // Version tags let resumed sessions receive routing updates.
  const LIGHT_BRIEF_TAG = "light:v3";
  const FULL_BRIEF_TAG = "full:v3";
  const briefTag = mode => mode === "full" ? FULL_BRIEF_TAG : mode === "light" ? LIGHT_BRIEF_TAG : String(mode || "");
  function brief(project, slug, doc, { agent = "", preset = null, stepId = "", model = "", effort = "", askText = "", make = null, hasCanvas = false, hasAttachments = false, resumedBrief = "", platform = process.platform, hasGitRule = false } = {}) {
    const mode = briefMode(doc, { askText, make, hasCanvas, hasAttachments });
    if (!mode) return "";
    // Questions its Subtasks wait on: this run answers them, also in a conversation that already has its brief (PE-1779).
    let subAsks = "";
    if (mode !== "lookup") try { const asks = orch.subLineAsks(project, slug); if (asks.length) subAsks = [`Your Subtasks wait on you: ${asks.map(orch.askLine).join(" · ")}`, SUB_LINE_RULES].join("\n"); } catch { /* The brief holds without it. */ }
    if (resumedBrief === FULL_BRIEF_TAG || (mode === "light" && resumedBrief === LIGHT_BRIEF_TAG)) return subAsks;
    const runner = String(agent || doc?.front?.who || "").replace(/^@/, "").toLowerCase();
    const builtIn = runner === "penecho";
    const reviewForYou = yes(doc.front["review for you"]);
    const win = platform === "win32";
    const callSyntax = builtIn
      ? `your \`orchestrate\` tool, a JSON string with "do" and its arguments (for example \`orchestrate({ "payload": "{\\"do\\":\\"help\\"}" })\`)`
      : win
        ? `\`'{"do":"<call>", ...}' | node "$env:PENECHO_ORCH_HELPER"\``
        : `\`node "$PENECHO_ORCH_HELPER" '{"do":"<call>", ...}'\``;
    const helperRef = builtIn ? "`orchestrate`" : win ? "`$env:PENECHO_ORCH_HELPER`" : "`$PENECHO_ORCH_HELPER`";
    const subAgentRule = `In PenEcho, "sub-agents" means PenEcho Subtasks via ${helperRef} (agents / decide / create-line): use them for any user-requested sub-agent/multi-agent task, and prefer them over a built-in general worker Agent/subagent whenever running or delegating work in a child process (even short asks). For your own capability sub-tasks (such as image generation like image-generator, web search, or private read-only search), prefer your own built-in tools and capability subagents.`;
    if (mode === "lookup") {
      return [
        `You are this project's orchestrator. Call PenEcho with ${callSyntax}; it survives restarts, so check state before repeating a call.`,
        "Calls: prices; set-price {model, input, output, cached?, cacheWrite?, source?}; help.",
        "Never merge, push or delete. End with a short report of what you saved.",
      ].join("\n\n");
    }
    const limits = `${hasGitRule ? "" : GIT_RULE + " "}Never delete. Archive only if asked.`;
    if (mode === "light") {
      return [
        `You are on an Orchestrator Task. Call PenEcho with ${callSyntax} (calls: agents; decide; create-line; plan; help).`,
        subAgentRule,
        "Otherwise, for a quick or simple ask, answer or handle it directly — no decide call needed.",
        reviewForYou ? "The person asked you to review for them: mark delegated Runs you accept reviewed." : "",
        subAsks,
        limits,
      ].filter(Boolean).join("\n");
    }
    // Who could take a part now, for the kind of job the Ask reads as.
    let now = "";
    const selfHint = (preset || stepId || model || effort || agent) ? { agent:runner, preset, stepId, model, effort } : null;
    try { now = orch.subNow(project, slug, orch.classifyKind(askText, { make, usual:orch.usualKind(project) }).kind, selfHint); } catch { /* The brief still holds without it; decide says who fits. */ }
    // Compact brief (PE-1097, PE-1190, PE-1320): when to keep the job and when to split it; PenEcho picks who does a part.
    // The wait/check/rate rules arrive lazily on the first delegation reply, so solo Works never carry them.
    return [
      `You are this project's orchestrator. Call PenEcho with ${callSyntax}; it survives restarts, so check state before repeating a call. Calls: ${BRIEF_CALLS}; help lists the rest.`,
      [
        subAgentRule,
        "1. The person asked for sub-agents, named agents/models, or several/all agents (views, comparison, round table, side by side): run PenEcho Subtasks, naming each part's agent (agents lists them).",
        "2. Only a quick question, small localized tweak, or simple fix done in about 5 minutes: do it yourself, with no decide call.",
        '3. Longer or multi-part work: first decide, then do. Use decide {route:"delegate"|"split", why, parts:[{task, kind, scope?, role?, brief, title?, trialSafe?}], wait?} with no agent to use Auto. Use role:"decision" for advice without file changes. Mark trialSafe:true only for independent parts you can verify easily.',
        orch.ROUTING_GUIDANCE,
        "Keep each change and its tests with one owner.",
        "A brief is the goal, the context it needs (facts you checked, files, the person's limits) and the reply you want. How to do it and how much to test is theirs.",
        "Kinds: plan (ideas/architecture/specs/decisions), research (investigation/comparisons/data), design (UI/UX, visual, canvas/prototypes, slides, 3D), build (code/fixes), check (reviews/tests/audits), write (docs/guides). Scopes: light, standard [default], heavy.",
      ].join("\n"),
      now,
      subAsks,
      reviewForYou ? "The person asked you to review for them: mark the Runs you accept reviewed." : "",
      `${limits} Report the job as one result and link what its parts made for the person. Leave out the route, agent names, scores and bookkeeping.`,
    ].filter(Boolean).join("\n\n");
  }
  Object.assign(orch, { briefMode, briefTag, brief });
}

module.exports = { addBrief };
