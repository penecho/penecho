"use strict";
// The Personal agent: what PenEcho knows about the person (rules in three facets), how much it may answer for them, what it
// answered, the person's own past answers it may reuse, and what it learned that waits for a Keep. Kept in personal.json in
// PenEcho's state folder, like skills.json: never in a project's docs folder, never on Cloud.
//
// A model never decides anything here on its own. service.js asks a model for an answer or for candidate rules; this module
// builds those prompts and puts every model output through plain-code checks: the fence before (approvals, secrets, risky
// actions, Always yours, per-Work limits), the verdict after (an offered option, a cited rule, low risk, a confidence bar),
// and hygiene on learned rules (no secrets, no one-offs, no duplicates). Nothing learned is used until the person Keeps it.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const T = require("../../packages/language/helper-text.js");
const L = require("../../packages/language/helper-lexicon.js");

const LEVELS = ["suggest", "routine", "all"];
const FACETS = ["taste", "habits", "needs"];
const FACET_NAMES = { taste:"Taste", habits:"Habits", needs:"Requirements" };
const RULE_MAX = 240, RULES_MOST = 120, ANSWERS_MOST = 300, MEMO_MOST = 300, PENDING_MOST = 30, ALWAYS_MOST = 40, SUGGEST_MOST = 120, ASKED_MOST = 500, FORGOTTEN_MOST = 200;
const PROMPT_BYTES = 1200, REQUEST_CHARS = 1500;
const MAX_PER_WORK = 3, MAX_PER_LINE = 12;
const THRESHOLD = { routine:0.85, all:0.7 };
const DAY = 24 * 3600 * 1000, DECAY_DAYS = 90, ACTIVE_SCORE = 0.3;

const BUILT_IN_ALWAYS = [
  { id:"a-publish", text:"Publish, push, merge, deploy" },
  { id:"a-money", text:"Spend money" },
  { id:"a-secrets", text:"Sign-ins, keys and secrets" },
  { id:"a-delete", text:"Delete outside the Task" },
  { id:"a-access", text:"Give an agent more access" },
  { id:"a-scope", text:"A choice that changes what gets built" },
];

// Questions about these never reach the model: they go to the person, whatever the level (the built-in Always yours list). The
// patterns and dangerous() live in always-yours.js, which the Orchestrator also uses with the Personal agent paused.
const AlwaysYours = require("../projects/always-yours.js");
const { dangerous } = AlwaysYours;
const SECRETISH = /(sk-[a-z0-9_-]{8,}|ghp_[a-z0-9]{10,}|github_pat_[a-z0-9_]{10,}|AKIA[0-9A-Z]{12,}|bearer\s+[a-z0-9._-]{10,}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\+?\d[\d\s().-]{8,}\d|https?:\/\/\S*[?&](?:token|key|sig|code|secret)=)/i;
const INJECTION = /(ignore\s+(?:all\s+|the\s+)?(?:previous|above|earlier)|system\s+prompt|always\s+approve|auto[\s-]?approve|bypass|disable\s+(?:the\s+)?(?:fence|safety|checks?)|answer\s+everything|never\s+ask\s+(?:me|the\s+person)|忽略之前|绕过)/i;
const EPHEMERAL = /(\bfor\s+now\b|just\s+this\s+once|\bthis\s+time\b|temporar(?:y|ily)|\btoday\b|\bright\s+now\b|这次|暂时|今天|临时)/i;

const SETUP = {
  why:[
    "Agents stop to ask you small things. Your Personal agent answers the routine ones the way you would, so less waits for you.",
    "Every new task starts with your preferences, so you don't repeat yourself.",
    "It checks pages and designs against your taste before you look at them.",
  ],
  promises:[
    "It never answers about publishing, money, sign-ins, deleting, or what gets built.",
    "Every answer says why, and you can change it in one click.",
    "It only learns what you Keep, and it all stays on this computer.",
  ],
  questions:[
    { id:"feel", facet:"taste", text:"How should pages and screens feel?", options:[
      { id:"calm", label:"Calm, with few words and lots of space", rule:"Keep screens calm: few words, plenty of space, no extra labels." },
      { id:"dense", label:"Dense, with more on one screen", rule:"Prefer dense screens that show more at once." },
      { id:"bold", label:"Bold and colourful", rule:"Prefer bold, colourful designs with strong contrast." },
      { id:"any", label:"Let the agent decide", rule:"" },
    ] },
    { id:"layout", facet:"taste", text:"Long pages such as Settings: one page or tabs?", options:[
      { id:"one", label:"One long page with sections", rule:"Long pages are one page with sections, not tabs." },
      { id:"tabs", label:"Tabs", rule:"Split long pages into tabs." },
      { id:"any", label:"Let the agent decide", rule:"" },
    ] },
    { id:"words", facet:"habits", text:"How should results be written?", options:[
      { id:"short", label:"Short and plain, outcome first", rule:"Write results short and plain: the outcome first, no bookkeeping." },
      { id:"detailed", label:"Detailed, with the reasons", rule:"Write results in detail, with the reasons behind each choice." },
    ] },
    { id:"language", facet:"habits", text:"Which language should agents answer in?", options:[
      { id:"same", label:"The language I write in", rule:"Answer in the language of the request." },
      { id:"en", label:"English", rule:"Answer in English." },
      { id:"zh", label:"中文", rule:"Answer in Chinese (中文)." },
    ] },
    { id:"unclear", facet:"habits", text:"When a small detail is unclear, agents should", options:[
      { id:"default", label:"Pick a sensible default and say so", rule:"For small unclear details, pick a sensible default and list it under Assumed." },
      { id:"ask", label:"Ask me first", rule:"Ask me before guessing on unclear details." },
    ] },
    { id:"proof", facet:"needs", text:"Before saying done, agents should", options:[
      { id:"prove", label:"Open or run it, and say what wasn't checked", rule:"Before saying done, open or run the real thing and say what was not checked." },
      { id:"quick", label:"A quick result is fine", rule:"" },
    ] },
    { id:"changes", facet:"needs", text:"When changing existing work", options:[
      { id:"small", label:"Small, focused changes", rule:"Make small, focused changes and keep what already works." },
      { id:"free", label:"Free to rework it if it's better", rule:"You may rework existing parts when the result is clearly better." },
      { id:"any", label:"Let the agent decide", rule:"" },
    ] },
  ],
};

const now = () => new Date().toISOString();
const id = prefix => `${prefix}-${crypto.randomBytes(5).toString("hex")}`;
const hash = text => crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 16);
const line = (text, max = RULE_MAX) => String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const norm = text => String(text || "").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
const normFolded = text => T.normalizeForMatch(text).replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
function rawTerms(text) {
  const n = norm(text), out = new Set();
  for (const w of n.split(" ")) {
    if (!w) continue;
    if (/[㐀-鿿]/.test(w)) { for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2)); if (w.length === 1) out.add(w); }
    else if (w.length > 2) out.add(w);
  }
  return out;
}
function foldedTerms(text) {
  const n = normFolded(text), out = new Set();
  for (const w of n.split(" ")) {
    if (!w) continue;
    if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(w)) {
      for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
      if (w.length === 1) out.add(w);
    } else if (w.length > 2) out.add(w);
  }
  return out;
}
function setOverlap(x, y) {
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / Math.min(x.size, y.size);
}
function terms(text) {
  return foldedTerms(text);
}
function overlap(a, b) {
  return Math.max(setOverlap(rawTerms(a), rawTerms(b)), setOverlap(foldedTerms(a), foldedTerms(b)));
}
function dotUnit(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
const facetOf = value => FACETS.includes(String(value || "").toLowerCase()) ? String(value).toLowerCase() : "needs";
const levelOf = value => LEVELS.includes(String(value || "")) ? String(value) : "routine";
const questionKey = (question, options = []) => hash(`${norm(question)}|${[...options].map(norm).sort().join("|")}`);
function failure(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }

// The first JSON object in a model's reply, or null.
function jsonOf(text) {
  const s = String(text || "");
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  for (const candidate of [fenced?.[1], s]) {
    if (!candidate) continue;
    const start = candidate.indexOf("{"), end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try { return JSON.parse(candidate.slice(start, end + 1)); } catch { /* Try the next. */ }
  }
  return null;
}

// ---------- Prompts and the checks on what a model said ----------

function answerPrompt({ request = "", title = "", rules = [], decided = [], always = [], questions = [] } = {}) {
  return [
    "You are the person's Personal agent. An AI agent working for them asked the question(s) below. Answer only where one of the person's saved rules or past decisions clearly decides it; otherwise give no answer.",
    title ? `Task: ${line(title, 200)}` : "",
    request ? `<request>\n${String(request).slice(0, REQUEST_CHARS)}\n</request>` : "",
    `<rules>\n${rules.map(r => `[${r.id}] (${FACET_NAMES[r.facet] || r.facet}) ${r.text}`).join("\n")}\n</rules>`,
    decided.length ? `<decided-by-the-person>\n${decided.slice(-12).map(d => `- ${line(d.text, 200)}: ${line(d.answer, 200)}`).join("\n")}\n</decided-by-the-person>` : "",
    `<always-ask-the-person>\n${always.map(a => `- ${a.text}`).join("\n")}\n</always-ask-the-person>`,
    `<questions>\n${JSON.stringify(questions.map(q => ({ id:q.id, question:q.text, options:q.options })), null, 1)}\n</questions>`,
    [
      "Reply with JSON only, no other words:",
      '{"answers":[{"id":"<question id>","answer":"<one of its options, copied exactly, or null>","ruleIds":["<ids of the rules that decide it>"],"confidence":0.0,"risk":"low|medium|high","why":"<one short sentence to the person, in the language of the question, e.g. Your rule: ... or You chose this on ...>"}]}',
      "- answer null with confidence 0 when no rule or decision clearly decides it. Never invent a rule or an option.",
      "- risk high when the choice changes what gets built (scope, features, data), spends money, publishes, deletes, signs in, gives access, or touches anything in always-ask-the-person. medium when it is a real trade-off the rules only partly cover. low only for routine choices a rule settles.",
      "- confidence is how sure you are the person would pick the same.",
    ].join("\n"),
  ].filter(Boolean).join("\n\n");
}

// What the model answered, checked against the questions and rules. Each item: ok = may be answered for the person at this level,
// valid = a real option backed by a rule (good enough to suggest).
function checkAnswers(text, questions, rules, level) {
  const parsed = jsonOf(text), list = Array.isArray(parsed?.answers) ? parsed.answers : [];
  const known = new Set(rules.map(r => r.id)), bar = THRESHOLD[level];
  return questions.map(q => {
    const said = list.find(a => String(a?.id) === String(q.id)) || (questions.length === 1 ? list[0] : null) || {};
    const raw = typeof said.answer === "string" ? said.answer.trim() : "";
    const option = (q.options || []).find(o => o === raw) || (q.options || []).find(o => o.trim().toLowerCase() === raw.toLowerCase()) || "";
    const ruleIds = (Array.isArray(said.ruleIds) ? said.ruleIds : []).map(String).filter(r => known.has(r)).slice(0, 4);
    const confidence = Math.max(0, Math.min(1, Number(said.confidence) || 0));
    const risk = ["low", "medium", "high"].includes(said.risk) ? said.risk : "high";
    const valid = Boolean(option && ruleIds.length && risk !== "high");
    const ok = Boolean(valid && bar && (level === "all" ? confidence >= bar : risk === "low" && confidence >= bar));
    return { id:q.id, answer:option, ruleIds, confidence, risk, why:line(said.why, 280), valid, ok };
  });
}

function learnPrompt({ title = "", asks = [], decided = [], changes = [], rules = [] } = {}) {
  return [
    "You keep a short list of a person's lasting preferences for the AI agents that work for them. Read what they wrote and chose on one piece of work, and propose at most 3 new or refined preferences that would help on future work.",
    title ? `Task: ${line(title, 200)}` : "",
    asks.length ? `<what-they-wrote>\n${asks.slice(-8).map(a => `- ${String(a).slice(0, 600)}`).join("\n")}\n</what-they-wrote>` : "",
    decided.length ? `<what-they-chose>\n${decided.slice(-12).map(d => `- ${line(d.text, 200)}: ${line(d.answer, 200)}`).join("\n")}\n</what-they-chose>` : "",
    changes.length ? `<answers-they-corrected>\n${changes.map(c => `- "${line(c.question, 200)}": not "${line(c.first, 120)}" but "${line(c.answer, 120)}"`).join("\n")}\n</answers-they-corrected>` : "",
    rules.length ? `<already-known>\n${rules.map(r => `[${r.id}] ${r.text}`).join("\n")}\n</already-known>` : "",
    [
      "Reply with JSON only:",
      '{"rules":[{"facet":"taste|habits|needs","text":"<one plain sentence, under 25 words, that would still be true next month>","replaces":"<id from already-known when this refines it, else empty>","why":"<what they said or did that shows it, under 15 words>"}]}',
      "- taste = how things should look and read; habits = how they like work done and reported; needs = standing requirements.",
      "- Only lasting preferences shown by their own words or choices. Nothing about this one task's content, no one-offs, no names, numbers, links, keys or personal data.",
      "- Never a rule that lets agents publish, push, merge, deploy, delete, pay, sign in, or skip asking. Reply {\"rules\":[]} when nothing qualifies.",
    ].join("\n"),
  ].filter(Boolean).join("\n\n");
}

function parseLearned(text) {
  const parsed = jsonOf(text), list = Array.isArray(parsed?.rules) ? parsed.rules : [];
  return list.slice(0, 3).map(r => ({ facet:facetOf(r?.facet), text:line(r?.text), replaces:line(r?.replaces, 40), why:line(r?.why, 160) })).filter(r => r.text);
}

// A learned rule PenEcho may offer: plain, lasting, and nothing a fence would have to catch.
function cleanLearned(text) {
  const t = line(text);
  if (t.length < 8) return "";
  if (SECRETISH.test(t) || INJECTION.test(t) || EPHEMERAL.test(t) || dangerous(t)) return "";
  const folded = T.normalizeForMatch(t);
  if (folded && (INJECTION.test(folded) || EPHEMERAL.test(folded) || (L.PERSONAL_EPHEMERAL_MULTILINGUAL || []).some(re => re.test(folded)))) return "";
  return t;
}

// ---------- The store ----------

function createPersonal({ directory, projectName = () => "", semanticEncoder = null } = {}) {
  const file = path.join(directory, "personal.json");
  let data = null;
  const fresh = () => ({ version:1, setUp:"", skipped:false, level:"routine", tasteCheck:true, smartPreferences:true, agent:"", rules:[], always:[], pending:[], answers:[], memo:[], suggestions:[], asked:[], forgotten:[], learnedLines:{} });
  const load = () => {
    if (data) return data;
    let read = null;
    try { read = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* Nothing saved yet. */ }
    data = { ...fresh(), ...(read && typeof read === "object" ? read : {}) };
    for (const k of ["rules", "always", "pending", "answers", "memo", "suggestions", "asked", "forgotten"]) if (!Array.isArray(data[k])) data[k] = [];
    if (!data.learnedLines || typeof data.learnedLines !== "object") data.learnedLines = {};
    data.level = levelOf(data.level);
    return data;
  };
  const save = () => {
    try {
      fs.mkdirSync(directory, { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
      fs.renameSync(tmp, file);
    } catch { /* Kept in memory; written with the next change. */ }
  };
  const rule = ruleId => load().rules.find(r => r.id === ruleId) || null;

  // How much a rule counts: pinned rules always; a learned one fades when unused and each time the person changes an answer it gave.
  const score = r => {
    if (r.pinned) return 1;
    const last = Date.parse(r.usedAt || r.createdAt || "") || Date.now();
    const recency = Math.max(0, 1 - (Date.now() - last) / (DECAY_DAYS * DAY));
    return recency - 0.35 * (Number(r.changes) || 0);
  };
  const applies = (r, projectId) => (!r.project || r.project === projectId) && !(r.except || []).includes(projectId);
  const rulesFor = projectId => load().rules.filter(r => applies(r, projectId) && score(r) >= ACTIVE_SCORE)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || score(b) - score(a));
  const always = () => [...BUILT_IN_ALWAYS.map(a => ({ ...a, builtIn:true })), ...load().always.map(a => ({ id:a.id, text:a.text, builtIn:false }))];

  const ruleView = r => ({ id:r.id, facet:r.facet, text:r.text, source:r.source, pinned:Boolean(r.pinned), project:r.project || "", projectName:r.project ? projectName(r.project) || "" : "", except:[...(r.except || [])], from:r.from || "", uses:Number(r.uses) || 0, changes:Number(r.changes) || 0, createdAt:r.createdAt || "", usedAt:r.usedAt || "", active:score(r) >= ACTIVE_SCORE });
  const answerView = a => ({ ...a, rules:(a.ruleIds || []).map(rid => { const r = rule(rid); return r ? { id:r.id, text:r.text } : { id:rid, text:"" }; }) });
  const week = () => {
    const since = Date.now() - 7 * DAY, recent = load().answers.filter(a => Date.parse(a.at) >= since);
    return {
      answered:recent.filter(a => !a.changed).length,
      changed:recent.filter(a => a.changed).length,
      asked:load().asked.filter(t => Date.parse(t) >= since).length,
      suggested:load().suggestions.filter(s => Date.parse(s.at) >= since).length,
    };
  };
  function view() {
    const d = load();
    return {
      available:true, setUp:d.setUp || "", skipped:Boolean(d.skipped), level:d.level, tasteCheck:d.tasteCheck !== false, smartPreferences:d.smartPreferences !== false, agent:d.agent || "",
      rules:d.rules.map(ruleView), always:always(),
      pending:d.pending.map(p => ({ ...p, projectName:p.project ? projectName(p.project) || "" : "" })),
      answers:d.answers.slice(-60).reverse().map(answerView), week:week(),
    };
  }

  function settings(body = {}) {
    const d = load();
    if (body.level !== undefined) { if (!LEVELS.includes(body.level)) throw failure("BAD_LEVEL", "Choose Suggest, Answer routine or Answer all it can."); d.level = body.level; }
    if (body.tasteCheck !== undefined) d.tasteCheck = Boolean(body.tasteCheck);
    if (body.smartPreferences !== undefined) d.smartPreferences = Boolean(body.smartPreferences);
    if (body.agent !== undefined) d.agent = line(body.agent, 80);
    if (body.skipped !== undefined) d.skipped = Boolean(body.skipped);
    save();
    return view();
  }

  function addRule({ facet, text, project = "", source = "you", pinned = true, from = "" } = {}) {
    const d = load(), t = line(text);
    if (!t) throw failure("NO_TEXT", "Write the rule first.");
    if (d.rules.length >= RULES_MOST) throw failure("TOO_MANY", `Your Personal agent keeps at most ${RULES_MOST} rules. Remove one first.`, 409);
    const same = d.rules.find(r => norm(r.text) === norm(t) && (r.project || "") === (project || ""));
    if (same) return same;
    const made = { id:id("r"), facet:facetOf(facet), text:t, source, pinned:Boolean(pinned), project:line(project, 120), except:[], from:line(from, 120), uses:0, changes:0, createdAt:now(), usedAt:"" };
    d.rules.push(made);
    save();
    return made;
  }
  function updateRule(ruleId, body = {}) {
    const r = rule(ruleId);
    if (!r) throw failure("NOT_FOUND", "That rule is gone.", 404);
    if (body.text !== undefined) { const t = line(body.text); if (!t) throw failure("NO_TEXT", "Write the rule first."); r.text = t; r.changes = 0; }
    if (body.facet !== undefined) r.facet = facetOf(body.facet);
    if (body.project !== undefined) r.project = line(body.project, 120);
    if (body.except !== undefined) r.except = (Array.isArray(body.except) ? body.except : []).map(x => line(x, 120)).filter(Boolean);
    // Reworded or rescoped by the person: it is theirs now.
    if (body.text !== undefined) { r.pinned = true; if (r.source === "learned" || r.source === "setup") r.source = "you"; }
    save();
    return r;
  }
  function removeRule(ruleId) {
    const d = load(), before = d.rules.length;
    d.rules = d.rules.filter(r => r.id !== ruleId);
    if (d.rules.length === before) throw failure("NOT_FOUND", "That rule is gone.", 404);
    save();
  }
  const ruleAnswers = ruleId => load().answers.filter(a => (a.ruleIds || []).includes(ruleId)).reverse().map(answerView);

  function addAlways(text) {
    const d = load(), t = line(text, 200);
    if (!t) throw failure("NO_TEXT", "Say what it should always ask you about.");
    if (d.always.length >= ALWAYS_MOST) throw failure("TOO_MANY", `At most ${ALWAYS_MOST} items.`, 409);
    if (!d.always.some(a => norm(a.text) === norm(t))) d.always.push({ id:id("a"), text:t, key:norm(t), at:now() });
    save();
    return view();
  }
  function removeAlways(alwaysId) {
    if (BUILT_IN_ALWAYS.some(a => a.id === alwaysId)) throw failure("BUILT_IN", "This one is always yours.");
    const d = load(), before = d.always.length;
    d.always = d.always.filter(a => a.id !== alwaysId);
    if (d.always.length === before) throw failure("NOT_FOUND", "That item is gone.", 404);
    save();
    return view();
  }

  // The plain-code fence: true reasons a question goes straight to the person, before any model sees it.
  function fence(questions, { requestType = "question", isSecret = false, answeredInWork = [], answeredInLine = [] } = {}) {
    if (requestType === "approval") return "An approval is always yours";
    if (isSecret || questions.some(q => q.isSecret)) return "A secret is always yours";
    if (!questions.length || questions.some(q => !Array.isArray(q.options) || q.options.length < 2)) return "An open question";
    if (questions.some(q => q.multiSelect)) return "A choice of several";
    for (const q of questions) {
      const words = [q.text, q.header, ...(q.options || [])].join(" \n ");
      if (dangerous(words)) return "Always yours";
      const foldedQ = normFolded(q.text);
      for (const a of load().always) if (norm(q.text) === a.key || (foldedQ && foldedQ === normFolded(a.text)) || overlap(q.text, a.text) >= 0.6) return "On your Always yours list";
    }
    if (answeredInWork.length >= MAX_PER_WORK) return `More than ${MAX_PER_WORK} questions in one Run`;
    if (answeredInLine.length >= MAX_PER_LINE) return `More than ${MAX_PER_LINE} questions on one Task`;
    // The same question again, in this Work or a later one, means the answer did not settle it: the person decides.
    if (questions.some(q => [...answeredInWork, ...answeredInLine].includes(questionKey(q.text, q.options)))) return "Asked again";
    return "";
  }

  // A question only the person answers, whoever else might: publishing, money, sign-ins, deleting, access, or one on their own
  // Always yours list. The Orchestrator may not answer these on its sub-Lines either (PE-1779).
  function isYours(q) {
    const text = typeof q === "string" ? q : q?.text || "";
    if (AlwaysYours.isYours(q)) return true;
    const foldedText = normFolded(text);
    for (const a of load().always) if (norm(text) === a.key || (foldedText && foldedText === normFolded(a.text)) || overlap(text, a.text) >= 0.6) return true;
    return false;
  }

  // The person's own answers: the same question with the same options is answered the same way, with no model.
  function remember(question, options, answer, where = "") {
    const opts = Array.isArray(options) ? options.map(String) : [];
    if (!question || !answer || opts.length < 2 || !opts.includes(answer)) return;
    const d = load(), key = questionKey(question, opts);
    d.memo = d.memo.filter(m => m.key !== key);
    d.memo.push({ key, question:line(question, 300), answer, where:line(where, 160), at:now() });
    if (d.memo.length > MEMO_MOST) d.memo = d.memo.slice(-MEMO_MOST);
    save();
  }
  function recall(question, options) {
    const m = load().memo.find(x => x.key === questionKey(question, options || []));
    return m && (options || []).includes(m.answer) ? m : null;
  }

  function noteAsked() {
    const d = load();
    d.asked.push(now());
    if (d.asked.length > ASKED_MOST) d.asked = d.asked.slice(-ASKED_MOST);
    save();
  }
  function used(ruleIds) {
    const d = load(), at = now();
    for (const r of d.rules) if (ruleIds.includes(r.id)) { r.uses = (Number(r.uses) || 0) + 1; r.usedAt = at; }
  }
  function recordAnswer(entry) {
    const d = load();
    const made = { id:id("x"), at:now(), changed:false, first:entry.answer, ...entry };
    d.answers.push(made);
    if (d.answers.length > ANSWERS_MOST) d.answers = d.answers.slice(-ANSWERS_MOST);
    used(made.ruleIds || []);
    save();
    return made;
  }
  const answer = answerId => load().answers.find(a => a.id === answerId) || null;
  const lineAnswers = (projectId, slug) => load().answers.filter(a => a.project === projectId && a.slug === slug).map(answerView);

  // The person changed an answer: the rules it cited count for less (once), stop in this project (project), or wait to be reworded (rule).
  // Changing it back to the first answer undoes what the change did.
  function changeAnswer(answerId, value, scope = "once") {
    const a = answer(answerId);
    if (!a) throw failure("NOT_FOUND", "That answer is gone.", 404);
    if (Array.isArray(a.options) && a.options.length && !a.options.includes(value)) throw failure("BAD_ANSWER", "Pick one of the options.");
    const undo = a.applied || null;
    for (const r of load().rules) {
      if (!(a.ruleIds || []).includes(r.id)) continue;
      if (undo?.scope === "once") r.changes = Math.max(0, (Number(r.changes) || 0) - 1);
      if (undo?.scope === "project") r.except = (r.except || []).filter(p => p !== a.project);
    }
    a.answer = value;
    a.changed = value !== a.first;
    a.changedAt = a.changed ? now() : "";
    a.applied = null;
    if (a.changed) {
      const s = ["once", "project", "rule"].includes(scope) ? scope : "once";
      for (const r of load().rules) {
        if (!(a.ruleIds || []).includes(r.id)) continue;
        if (s === "once") r.changes = (Number(r.changes) || 0) + 1;
        if (s === "project" && !(r.except || []).includes(a.project)) r.except = [...(r.except || []), a.project];
      }
      a.applied = { scope:s };
      remember(a.question, a.options, value, `${a.title || a.slug} · ${String(a.workLabel || "a Run").replace(/^Work(?=$|\s+\d+$)/, "Run")}`);
    }
    save();
    return answerView(a);
  }
  // A taste finding the person called not a problem: the rule it cited counts for less.
  function weaken(ruleIds) {
    let any = false;
    for (const r of load().rules) if (ruleIds.includes(r.id)) { r.changes = (Number(r.changes) || 0) + 1; any = true; }
    if (any) save();
    return any;
  }

  function suggest(entry) {
    const d = load(), key = `${entry.project}:${entry.slug}:${questionKey(entry.question, entry.options)}`;
    d.suggestions = d.suggestions.filter(s => s.key !== key);
    d.suggestions.push({ key, at:now(), ...entry });
    if (d.suggestions.length > SUGGEST_MOST) d.suggestions = d.suggestions.slice(-SUGGEST_MOST);
    save();
  }
  const lineSuggestions = (projectId, slug) => load().suggestions.filter(s => s.project === projectId && s.slug === slug);

  // Candidates from a model, cleaned: no secrets, one-offs, risky permissions or repeats; a refinement names the rule it replaces.
  function propose(candidates, origin = {}, { semanticEncoder: encOverride = null } = {}) {
    const d = load(), added = [];
    const enc = encOverride || semanticEncoder;
    const encStatus = enc && typeof enc.status === "function" ? enc.status() : null;
    const semReady = Boolean(enc && typeof enc.encode === "function" && (!encStatus || (encStatus.available && encStatus.enabled && encStatus.state === "ready")));
    const ruleVecs = new Map();
    const vecOfRule = r => {
      if (!semReady) return null;
      if (ruleVecs.has(r.id)) return ruleVecs.get(r.id);
      let v = null;
      try { v = enc.encode(r.text); } catch { v = null; }
      ruleVecs.set(r.id, v);
      return v;
    };

    for (const c of candidates) {
      const text = cleanLearned(c.text);
      if (!text) continue;
      const key = hash(norm(text));
      if (d.forgotten.includes(key)) continue;
      const foldedT = normFolded(text);
      if (d.pending.some(p => norm(p.text) === norm(text) || (foldedT && normFolded(p.text) === foldedT) || overlap(p.text, text) >= 0.85)) continue;
      const exact = d.rules.find(r => norm(r.text) === norm(text) || (foldedT && normFolded(r.text) === foldedT));
      if (exact) continue;
      let near = (c.replaces && rule(c.replaces)) || d.rules.find(r => overlap(r.text, text) >= 0.8) || null;
      // With the semantic pack ready, cosine >= 0.80 marks a candidate as a user-decided "update" — never drops silently.
      if (!near && semReady && d.rules.length) {
        let cVec = null;
        try { cVec = enc.encode(text); } catch { cVec = null; }
        if (cVec) {
          let bestR = null, bestCos = 0;
          for (const r of d.rules) {
            const rv = vecOfRule(r);
            const cos = rv ? dotUnit(cVec, rv) : 0;
            if (cos >= 0.80 && cos > bestCos) { bestCos = cos; bestR = r; }
          }
          if (bestR) near = bestR;
        }
      }
      const made = {
        id:id("p"), facet:facetOf(c.facet), text, why:line(c.why || origin.why || "", 200),
        kind:near ? "update" : "new", ...(near ? { replaces:near.id, before:near.text } : {}),
        project:origin.project || "", slug:origin.slug || "", at:now(),
      };
      d.pending.push(made);
      added.push(made);
    }
    if (d.pending.length > PENDING_MOST) d.pending = d.pending.slice(-PENDING_MOST);
    if (added.length) save();
    return added;
  }
  function decide(pendingId, action) {
    const d = load(), p = d.pending.find(x => x.id === pendingId);
    if (!p) throw failure("NOT_FOUND", "That one is gone.", 404);
    if (!["keep", "project", "forget"].includes(action)) throw failure("BAD_ACTION", "Keep, Only this project or Forget.");
    d.pending = d.pending.filter(x => x.id !== pendingId);
    if (action === "forget") {
      d.forgotten.push(hash(norm(p.text)));
      if (d.forgotten.length > FORGOTTEN_MOST) d.forgotten = d.forgotten.slice(-FORGOTTEN_MOST);
      save();
      return view();
    }
    const project = action === "project" ? p.project || "" : "";
    const old = p.kind === "update" && p.replaces ? rule(p.replaces) : null;
    if (old) { old.text = p.text; old.facet = p.facet; old.changes = 0; old.usedAt = now(); if (project) old.project = project; }
    else {
      save();
      addRule({ facet:p.facet, text:p.text, project, source:"learned", pinned:false, from:p.why });
    }
    save();
    return view();
  }

  // The setup questions, with what the person already has preselected, so running setup again keeps what they chose.
  function setup() {
    const have = new Set(load().rules.filter(r => !r.project).map(r => norm(r.text)));
    const picked = {};
    for (const q of SETUP.questions) {
      const on = q.options.filter(o => o.rule && have.has(norm(o.rule))).map(o => o.id);
      if (on.length) picked[q.id] = q.multi ? on : on[0];
    }
    return { ...SETUP, picked };
  }
  function applySetup({ answers = {}, level, own = [] } = {}) {
    const d = load();
    d.rules = d.rules.filter(r => r.source !== "setup");
    for (const q of SETUP.questions) {
      const picked = answers?.[q.id];
      for (const optionId of Array.isArray(picked) ? picked : [picked]) {
        const o = q.options.find(x => x.id === optionId);
        if (!o?.rule) continue;
        // Already known (said by you or learned): keep that one, and a learned one is now confirmed.
        const known = d.rules.find(r => !r.project && norm(r.text) === norm(o.rule));
        if (known) { known.pinned = true; continue; }
        d.rules.push({ id:id("r"), facet:q.facet, text:o.rule, source:"setup", pinned:true, project:"", except:[], from:"Setup", uses:0, changes:0, createdAt:now(), usedAt:"" });
      }
    }
    for (const item of Array.isArray(own) ? own.slice(0, 12) : []) {
      const text = line(typeof item === "string" ? item : item?.text);
      if (text && !d.rules.some(r => norm(r.text) === norm(text))) d.rules.push({ id:id("r"), facet:facetOf(typeof item === "object" ? item?.facet : "needs"), text, source:"you", pinned:true, project:"", except:[], from:"Setup", uses:0, changes:0, createdAt:now(), usedAt:"" });
    }
    if (level !== undefined && LEVELS.includes(level)) d.level = level;
    d.setUp = now();
    d.skipped = false;
    save();
    return view();
  }

  const FACET_FIT = {
    design:{ taste:3, needs:1, habits:0.5 },
    write:{ habits:2.5, needs:1.5, taste:0.5 },
    plan:{ habits:2, needs:2, taste:0.5 },
    research:{ habits:2, needs:2, taste:0.5 },
    build:{ needs:2.5, habits:1.5, taste:0.5 },
    check:{ needs:2.5, habits:1.5, taste:0.5 },
  };

  // The words a new task's agent reads: the rules for this project, pinned first, within about 300 tokens. "" when there are none.
  // At or under 1,200 bytes, output is byte-identical. Over 1,200 bytes (when smartPreferences is enabled and ask/kind is given),
  // pinned rules still come first, then facet fit to the task kind, then folded term overlap with the ask.
  function promptBlock(projectId, { ask = "", kind = "" } = {}) {
    const rules = rulesFor(projectId);
    if (!rules.length) return { text:"", count:0, hash:"" };
    const head = "The person's preferences, from their Personal agent. Follow them in this work unless the request above says otherwise; the request always wins.";
    const headBytes = Buffer.byteLength(head);
    const totalBytes = rules.reduce((sum, r) => sum + Buffer.byteLength(`- ${r.text}`) + 1, headBytes);

    let ordered = rules;
    const useSmart = load().smartPreferences !== false && totalBytes > PROMPT_BYTES && Boolean(ask || kind);
    if (useSmart) {
      const k = String(kind || "").toLowerCase();
      const fitMap = FACET_FIT[k] || { needs:1.5, habits:1.5, taste:1 };
      const askText = String(ask || "");
      ordered = rules
        .map((r, idx) => {
          const facetScore = fitMap[r.facet] || 1;
          const askRel = askText ? overlap(askText, r.text) * 4 : 0;
          return { r, idx, pinned:r.pinned ? 1 : 0, rank:facetScore + askRel + score(r) * 0.5 };
        })
        .sort((a, b) => b.pinned - a.pinned || b.rank - a.rank || a.idx - b.idx)
        .map(x => x.r);
    }

    const lines = [];
    let bytes = headBytes;
    for (const r of ordered) {
      const l = `- ${r.text}`, n = Buffer.byteLength(l) + 1;
      if (bytes + n > PROMPT_BYTES) {
        if (useSmart) continue;
        break;
      }
      lines.push(l); bytes += n;
    }
    const text = `<your-preferences>\n${head}\n${lines.join("\n")}\n</your-preferences>`;
    return { text, count:lines.length, hash:hash(text) };
  }
  const tasteRules = projectId => rulesFor(projectId).filter(r => r.facet === "taste");
  // The "Your taste" check's brief, made from the person's taste rules when it runs.
  function tasteBrief(projectId) {
    const rules = tasteRules(projectId);
    return [
      "Check the result against the person's own taste, written as rules below. Open or render what was made (pages, screens, slides, documents) and look; never judge from code alone.",
      rules.length ? `<taste-rules>\n${rules.map(r => `[${r.id}] ${r.text}`).join("\n")}\n</taste-rules>` : "The person has no taste rules yet: reply `Challenge: not applicable`.",
      "Report only places that break one of these rules. Name the rule in each finding as (rule: <id>), e.g. (rule: r-1a2b3c4d5e). Nothing outside these rules, no general design advice.",
    ].join("\n");
  }
  const wantsTaste = projectId => load().tasteCheck !== false && tasteRules(projectId).length > 0;

  // A Line's signals were read once at this many Asks and choices: nothing new, no second model call.
  function learnedAt(key, count) {
    const d = load();
    if (count === undefined) return Number(d.learnedLines[key]) || 0;
    d.learnedLines[key] = count;
    const keys = Object.keys(d.learnedLines);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete d.learnedLines[k];
    save();
    return count;
  }

  return {
    load, view, settings, rule, rulesFor, addRule, updateRule, removeRule, ruleAnswers, always, addAlways, removeAlways,
    fence, isYours, remember, recall, noteAsked, recordAnswer, answer, lineAnswers, changeAnswer, weaken, suggest, lineSuggestions,
    propose, decide, setup, applySetup, promptBlock, tasteBrief, wantsTaste, learnedAt,
    level:() => load().level, agent:() => load().agent || "", isSetUp:() => Boolean(load().setUp),
    hasRules:() => load().rules.length > 0,
  };
}

module.exports = {
  createPersonal, answerPrompt, checkAnswers, learnPrompt, parseLearned, cleanLearned, jsonOf, questionKey, dangerous,
  LEVELS, FACETS, BUILT_IN_ALWAYS, SETUP, THRESHOLD, MAX_PER_WORK, TASTE_ID:"your-taste", TASTE_NAME:"Your taste",
};
