"use strict";
// Your Experience Rate (M15, Section 5 of model-rating-rule.md): what the person's next Ask on a Line says about the Work before it.
//   C  the Work fell short (broken, wrong, missing, misunderstood, disliked)          -> v = 0
//   R  a tweak of a good result (only a model writes R; the rules say N)               -> v = 1
//   N  a new request, question or go-ahead                                             -> v = 1
//   X  not feedback: an agent-written brief, Orchestrator/Challenger/workflow Ask,
//      Grill answer, review-fix handoff, probe, empty or unsent                        -> no v
// Two tiers, never a model call here: PenEcho's own station facts first (structure), then deterministic EN/ZH rules (rule).
// A label a reader model wrote for the same Ask text (autopilot.js, kept in home-metrics.sqlite) overrides the rule while
// the Ask's hash still matches. Structure always wins, and the person's own mark wins over all of it (experience-signal.js).

const crypto = require("node:crypto");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const { foldTradToSimp, foldRegional } = require("../../packages/language/helper-text.js");
const { isTrivialAsk, isDelegatedReviewBrief } = require("../../packages/language/job-scope.js");

const RULE_VERSION = 1;
const LABELS = Object.freeze(["C", "R", "N", "X"]);
const LABEL_SET = new Set(LABELS);
// Asks nobody typed: the Orchestrator's, a Challenger's, a schedule's, the Personal agent's, and drafts never sent.
const AGENT_VIA = new Set(["orchestrator", "challenger", "schedule", "scheduled", "personal", "not sent", "workflow"]);
const QUESTION_REPLY = /<send_user_message_question_reply\b/i;

/** What the person typed, without the wrappers apps add (line-status.js askOnly). */
function cleanAskText(text) {
  return LINE_STATUS.askOnly(String(text ?? "")).trim();
}
const normalize = text => foldRegional(foldTradToSimp(String(text ?? ""))).replace(/\s+/g, " ").trim();
/** 16-hex SHA-256 of the cleaned, normalized Ask text: a stored model label holds only while this matches. */
function askHash(cleanedText) {
  return crypto.createHash("sha256").update(normalize(cleanedText).toLowerCase()).digest("hex").slice(0, 16);
}

// ---------- Not feedback (X) by its words: handoffs, briefs and probes ----------
const HANDOFF = [
  // Review-fix handoffs, written by the Fix button or an agent: "Fix the P2 and P3 findings from Work 7", "Please fix the issues flagged in the review of Work 1".
  /^(?:pls |please |plz )?(?:fix|address|resolve|handle)\b[^.\n]{0,90}\b(?:p[0-3]\b|findings?\b|issues flagged\b|defects?\b|flagged in the review)/i,
  /^(?:pls |please |plz |plx )?(?:check (?:the )?(?:last|latest) review and )?fix(?: it| them| these)?(?: if needed)? (?:as|per|from|by) (?:the )?(?:last |latest |previous )?(?:code )?review(?:ed)?(?: if needed)?[.!\s]*$/i,
  /^(?:pls |please |plz |plx )?check (?:the )?(?:last|latest) review and fix(?: if needed)?[.!\s]*$/i,
  // Carry-on after a limit or a stop, by the person or the app.
  /^(?:pls |please )?(?:continue|go on|resume|keep going|carry on)\b[^.?!\n]{0,40}[.!]?$/i,
  /\b(?:hit|reached) (?:my|its|the|a|their) (?:usage |weekly |session |provider )?(?:limit|quota)\b[\s\S]{0,120}\b(?:continue|resume|carry on|pick up)\b/i,
  /^previous (?:work|run|codex|claude|kimi|attempt)\b[^.\n]{0,80}\b(?:hit|timed out|quota|limit|failed|stopped)/i,
  /^finish (?:work|run) \d+ after\b/i,
  // Agent-written briefs and discussion rounds.
  /^(?:second|third|final) round of\b|^round \d+\b|^note: you are (?:representing|standing in)|^the person asked \(|^english round-table|^implement stage \d/i,
  /^(?:read-only|independent|fast read-only|perform a|research and|propose one|refine this draft|redo the|read new item|understood:|new direction from the owner|ask the owner)\b/i,
  /\breply (?:your|in one line with your) (?:agent|model)|what is your model|^say hi\b|grill-me option|live test of|\bgrill me\b[^.\n]{0,60}$|^reply (?:with )?(?:your )?model(?: id| name)?\b/i,
  /^(?:hi|hello\d*|hey|hhh+|ok|okay|test|tst|testing|stop|how is it going\??|just stopped)\s*[.!?]*$/i,
  // A Grill answer: "Question?: chosen option".
  /^[^\n]{3,240}\?\s*:\s*\S/,
];
const IMPERATIVE = /^(?:Implement|Fix|Address|Build|Update|Refactor|Add|Create|Prevent|Exclude|Delete|Deploy|Propose|Research|Review|Write|Keep|Make|Port|Rebuild|Remove|Rename|Migrate|Audit|Investigate|Design|Draft|Plan|Verify|Check|Run|Finish|Execute|Apply|Restore|Ship|Wire|Move)\b/;
const PERSON_VOICE = /\b(?:pls|plz|please|thanks|thank you|I|I'm|I've|my|me)\b|[我你]/;
const BRIEF_MARK = /\/Users\/|[A-Za-z]:\\|\bworks\/[\w.-]+\/work-\d+\.md\b|\bDo NOT\b|\bOwn [a-z][\w./-]+|\bSTRICT\b|\bacceptance\b|\bout of scope\b/;
/** A long, capitalised imperative brief with paths or rules and none of the person's voice: an agent or the Orchestrator wrote it. */
function looksAgentBrief(text) {
  if (text.length < 300 || !IMPERATIVE.test(text)) return false;
  return !PERSON_VOICE.test(text.slice(0, 200)) && BRIEF_MARK.test(text);
}

// ---------- Fell short (C) ----------
const NOT_CORRECTIVE = /\bI (?:am|was) wrong\b|\bmy (?:mistake|bad|fault)\b|是我的(?:问题|错)|我(?:搞|弄|写)错了|我说错了/i;
const CORRECTIVE = [
  /\bstill\b(?! (?:working|running|need|want|think|have to|has to|use|uses|using|keep))/i, /\btry again\b/i,
  /\bagain\b.{0,30}\b(?:fail|wrong|broken|error|bug|same|not)\b/i,
  /\b(?:not|doesn'?t|didn'?t|don'?t|isn'?t|aren'?t|wasn'?t|can'?t|cannot|won'?t)\s+(?:work|working|worked|works|show|shown|showing|see|seen|load|loading|loaded|open|opening|correct|right|fixed|fix|change|changed|update|updated|appear|appearing|display|displayed|respond|responding|start|started|saved|save)\b/i,
  /\b(?:wrong|broken|incorrect|missing|forgot|forget|messed up|mess)\b/i, /\bfail(?:ed|s|ure|ing)?\b/i,
  /\bI mean\b|\bI meant\b|\bnot what I\b|^\s*no+[,.!\s]|\bNONO/i, /\b(?:revert|reverse|undo|roll ?back)\b/i,
  /\btoo (?:small|big|large|attractive|much|many|long|slow|busy|crowded|messy|dark|light|bright|strong|noisy|ugly|complex|complicated|wide|narrow|tall|short)\b/i,
  /\bnot (?:seems? )?good\b|\bnot (?:that )?clear\b|\bnot correct\b|\bwhat'?s wrong\b|\bwhat you have done\b|\byou (?:even )?(?:did not|didn'?t|are not|aren'?t|forgot|missed|ignored)\b/i,
  /\bwhy (?:not|still|did you|didn'?t|doesn'?t|isn'?t|it not|is it not|you|so slow|is it so|it is so|no)\b/i, /\bfreez(?:e|es|ing)\b|\bjumps?\b|\bflicker|\blag(?:gy|s)?\b/i,
  /(?<!review )\bbugs?\b.{0,20}\b(?:exist|still|again|here|now)\b|\b(?:see|this|a|has|have|met) bugs?\b/i, /\b(?:cannot|can'?t) get\b/i,
  /\b(?:ugly|weird|annoying|messy|confusing|unusable|not professional|so strange|looks strange)\b/i,
  /\bnot (?:satisfied|content|happy)\b|\b(?:don'?t|do not) like\b|\bhate (?:it|this|that)\b/i,
  /\b(?:seems?|looks?)(?: like)?(?: it| that| this)?(?: still)? (?:did not|didn'?t|does not|doesn'?t|is not|isn'?t|not|cannot|can'?t|has not|hasn'?t|no longer)\b/i,
  /\b(?:cannot|can'?t|could ?not|couldn'?t|unable to)\s+(?:be\s+)?(?:see|seen|find|found|use|used|click|clicked|input|type|open|opened|load|loaded|delete|deleted|scroll|drag|select|upload|access|connect|start|run|install|submit|read)\b/i,
  /\b(?:is|are)(?: still)? not (?:complete|correct|right|working|shown|visible|showing|there|centered|aligned|updated|saved|fixed|applied|used)\b/i,
  /^not [^,.]{1,40}, (?:it'?s|it is|but|should)\b/i, /\bsorry,? (?:I|it|this)\b[^.]{0,40}\bshould\b/i,
  /\bno (?:response|reaction|effect)\b|\bnothing (?:happens|happened|changed)\b/i,
  /还是(?:不|没|一样|有问题|会|显示|错|这样|老样子|空|白)|仍然(?!需要)|依然|不需要显示|又(?:出现|不|没)|没有(?:用|生效|变化|显示|看到|改|任何|反应)|没看到|看不到|看不见|不对|错了|错误|不行|不能用|失败|报错|为什么(?:要|还|不|没)|^不是|太(?:小|大|多|乱|复杂|丑|慢|暗|亮)|乱乱|有bug|有问题|不一致|凑一起|没有间距/,
  /^不[,，!！\s不]|难看|丑|卡顿|没反应|点不了|打不开|看不清|怎么还|怎么又|没生效|无效|失效|不起作用|白屏|崩溃|不对劲|乱码|重复了/,
];

/** Rule label of the person's cleaned Ask text alone: "C", "N" or "X" (never "R"). */
function labelText(text) {
  const t = normalize(text);
  if (t.length < 2 && !/^[不]$/.test(t)) return "X";
  if (NOT_CORRECTIVE.test(t)) return "N";
  if (HANDOFF.some(re => re.test(t)) || looksAgentBrief(t)) return "X";
  if (isTrivialAsk(t) || isDelegatedReviewBrief(t)) return "X";
  if (CORRECTIVE.some(re => re.test(t))) return "C";
  return "N";
}

/** True when the station is an Ask the person typed themselves and sent: PenEcho's own facts, before any words are read. */
function isFeedbackAsk(station) {
  const s = station;
  if (!s || s.kind !== "ask" || s.unsent || s.finishedAsk || s.answered || s.workflow || s.challenge || s.byOrch) return false;
  if (AGENT_VIA.has(String(s.via || "").trim().toLowerCase())) return false;
  if (QUESTION_REPLY.test(String(s.text || ""))) return false;
  return LINE_STATUS.ownAsk(s);
}

// Stats and Home read the same station objects. Only text-derived facts
// are shared. Ownership, send state and saved feedback are checked each time.
const askTexts = new WeakMap();
function textFacts(station) {
  if (!station || typeof station !== "object") return { cleaned:"", hash:askHash("") };
  const text = String(station.text ?? "");
  const prior = askTexts.get(station);
  if (prior?.text === text) return prior;
  const cleaned = cleanAskText(text);
  const facts = { text, cleaned, hash:askHash(cleaned) };
  askTexts.set(station, facts);
  return facts;
}
const stationAskHash = station => textFacts(station).hash;

/**
 * The label of one next-Ask station: { label, source, hash }. source is "structure" when PenEcho's own facts rule it out,
 * "model" when a stored reader-model label for the same text applies, else "rule".
 */
function classifyNextAsk(nextAskStation, { persistedLabel = null } = {}) {
  const facts = textFacts(nextAskStation), { hash } = facts;
  if (!isFeedbackAsk(nextAskStation)) return { label:"X", source:"structure", hash };
  if (persistedLabel && LABEL_SET.has(persistedLabel.label) && persistedLabel.hash === hash) {
    return { label:persistedLabel.label, source:"model", hash };
  }
  return { label:(facts.rule ??= labelText(facts.cleaned)), source:"rule", hash };
}

module.exports = { RULE_VERSION, LABELS, askHash, stationAskHash, cleanAskText, labelText, classifyNextAsk, isFeedbackAsk };
