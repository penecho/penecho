"use strict";
// Skills: a name and the words an agent is told before starting work.
// Grouped across lifecycle stages (Idea, Plan, Make, Check, Finish, Changes), with auto-step-in controls
// and three core Autopilot Skills that keep runs self-driving, verified, and concise.
// Stored in skills.json in PenEcho's state folder, like Schedules and Challengers.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const F = require("../projects/format.js");

const NAME_MAX = 60, TEXT_MAX = 8000, MOST = 120, KEYWORDS_MOST = 30, KEYWORD_MAX = 40;
const STAGES = ["idea", "plan", "make", "check", "finish", "changes"];
const WORK_KINDS = ["code", "design", "slides", "research", "data", "docs", "learn", "any"];

function failure(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }
const tidy = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ").trim().slice(0, TEXT_MAX);
const shortLine = (text, max = 260) => String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const hashText = text => crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 16);

function cleanStage(value, fallback = "make") {
  const s = String(value || "").trim().toLowerCase();
  return STAGES.includes(s) ? s : fallback;
}
function cleanKinds(input, fallback = ["any"]) {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,，、;；\s]+/) : [];
  const out = [];
  for (const part of raw) {
    let k = String(part || "").trim().toLowerCase();
    if (k === "learning") k = "learn";
    if (k === "document") k = "docs";
    if (WORK_KINDS.includes(k) && !out.includes(k)) out.push(k);
  }
  return out.length ? out : [...fallback];
}
function cleanKeywords(input) {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,，、;；\r\n]+/) : [];
  const out = [], seen = new Set();
  for (const part of raw) {
    const clean = String(part ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, KEYWORD_MAX);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= KEYWORDS_MOST) break;
  }
  return out;
}
function sameKeywords(a, b) {
  const left = cleanKeywords(a), right = cleanKeywords(b);
  return left.length === right.length && left.every((k, i) => k.toLowerCase() === right[i].toLowerCase());
}
function sameList(a, b) {
  const left = Array.isArray(a) ? a : [], right = Array.isArray(b) ? b : [];
  return left.length === right.length && left.every((v, i) => String(v).toLowerCase() === String(right[i]).toLowerCase());
}

// 31 built-in Skills across all 6 lifecycle stages (Idea, Plan, Make, Check, Finish, Changes).
// Three core Skills (`autopilotAlways: true`) guide every Autopilot Work without consuming the 5-Skill Ask limit.
const BUILT_IN = [
  // ---- IDEA ----
  {
    id:"ask-only-what-only-you-know", name:"Ask only what only you know", stage:"idea", sub:"", kinds:["any"], auto:true, autopilotAlways:true,
    applies:"Every Autopilot Run — avoids unnecessary interruptions while pausing cleanly on true human-only facts.",
    practice:"zero taste stops · batches real unknowns",
    example:"Chose clean defaults for booking slots and only paused when two conflicting café phone numbers existed.",
    keywords:["autopilot", "autonomous", "decide", "assumptions", "clarify", "自动", "不要打扰"],
    text:[
      "Settle every routine unknown from the project files, Task Brief, or a sensible default, and list chosen defaults briefly under Assumed.",
      "If the person asks to be interviewed, follow their instructions and use PenEcho's Grill questions. The limits below apply to questions you initiate.",
      "Pause to ask the person ONLY for: (1) a real-world fact only they know that changes the outcome (phone number, price, name), (2) spending money, (3) outward/irreversible actions (merge, push, deploy, publish, send, delete outside the Task), (4) sign-in or credentials, or (5) a genuine contradiction where two interpretations lead to very different products.",
      "Never stop for taste, naming, layout, or library choices. If you must ask, batch those questions in one reply using PenEcho's Grill format, with a recommended default when appropriate.",
    ].join("\n"),
  },
  {
    id:"follow", name:"Follow what is there", stage:"idea", sub:"", kinds:["code", "design", "docs"], auto:true, aliases:["find-what-exists", "Find what exists"],
    applies:"Before proposing or building anything in a project that already has existing code, design, or docs.",
    practice:"reuses existing patterns & data",
    example:"Found the existing customer schema and reused it for Gift cards instead of creating a duplicate database.",
    keywords:["refactor", "convention", "consistent", "match existing", "codebase", "style guide", "existing", "重构", "遵循", "保持一致", "现有风格", "代码规范"],
    text:[
      "Before proposing or adding anything new, inspect how the project already solves similar problems: its file layout, data models, helper functions, names, wording, and visual tokens.",
      "Reuse existing components, tables, and visual conventions wherever they fit. Do not introduce a new library, pattern, or parallel style when the project already has one.",
    ].join("\n"),
  },
  {
    id:"pick-a-direction", name:"Pick a direction", stage:"idea", sub:"", kinds:["design", "slides", "any"], auto:true,
    applies:"When the request is open-ended with no visual reference or established style yet.",
    practice:"ships one crisp direction + 1 fallback",
    example:"Committed to a warm hospitality style for the stamp card instead of asking 6 aesthetic questions.",
    keywords:["idea", "concept", "direction", "creative", "brand", "style", "redesign", "方向", "创意", "风格", "构思"],
    text:[
      "When the request leaves look, layout, or approach open, commit to one cohesive, high-craft direction grounded in the user's domain and audience.",
      "Record one concrete alternative in a single line (so the person can ask to try it later) and build the chosen direction cleanly without stopping for taste questions.",
    ].join("\n"),
  },

  // ---- PLAN ----
  {
    id:"done-when-list", name:"Done-when list", stage:"plan", sub:"", kinds:["any"], auto:true,
    applies:"At the start of every multi-step Task (all playbooks except tiny one-off fixes).",
    practice:"gives Acceptance review clear pass checks",
    example:"Wrote 4 observable checks for Online table booking that Acceptance review verified end-to-end.",
    keywords:["acceptance", "criteria", "done when", "requirements", "checklist", "milestone", "验收标准", "完成条件", "清单"],
    text:[
      "Before building, write 3 to 5 concise, observable Done-when checks covering every explicit user requirement and key edge case.",
      "Each check must be verifiable on the finished product (running page, test output, rendered slide, or computed result) so Acceptance review can pass or fail it objectively.",
    ].join("\n"),
  },
  {
    id:"plan-an-implementation", name:"Plan an implementation", stage:"plan", sub:"", kinds:["code"], auto:true,
    applies:"For new features, architecture changes, or multi-file refactors.",
    practice:"names exact files & parallel split points",
    example:"Split backend routes and UI views cleanly with zero file overlap so sub-agents ran in parallel.",
    keywords:["plan", "architecture", "spec", "rfc", "proposal", "roadmap", "steps", "design first", "blueprint", "方案", "计划", "架构", "规划", "先设计"],
    text:[
      "Turn the desired outcome and constraints into a short sequence of changes. Inspect existing entry points and name the exact files, data shapes, and interfaces each step affects.",
      "Identify independent parts with disjoint files that can run in parallel, plus an observable verification check for each step and the final acceptance check.",
      "Match detail to scope; implement directly unless the user asked for a plan only.",
    ].join("\n"),
  },
  {
    id:"outline-first", name:"Outline first", stage:"plan", sub:"", kinds:["slides", "docs"], auto:true,
    applies:"Before designing presentation slides or writing a structured document (5+ sections).",
    practice:"prevents late deck & doc rewrites",
    example:"Structured the 10-slide loan deck around investor questions so Story check optimized order before layout.",
    keywords:["outline", "structure", "slides", "deck", "presentation", "long doc", "report", "whitepaper", "大纲", "提纲", "结构", "目录"],
    text:[
      "Draft a crisp one-line-per-slide or one-line-per-section narrative outline before writing prose or laying out visuals.",
      "Lead with the audience's main question or decision, list the proof/data source for each section, and cut any slide or section that does not earn its place.",
    ].join("\n"),
  },
  {
    id:"course-map", name:"Course map", stage:"plan", sub:"", kinds:["learn"], auto:true,
    applies:"When starting a Learning playbook (course, study plan, or multi-lesson guide).",
    practice:"orders concepts with zero jumps",
    example:"Mapped bookkeeping into 4 progressive lessons where each lesson ended with a concrete 5-minute check.",
    keywords:["course", "curriculum", "syllabus", "study plan", "roadmap", "learn", "课程表", "学习路径", "教学大纲"],
    text:[
      "Map the learning goal into a logical sequence of short lessons where every concept builds only on what came before.",
      "Give each lesson one clear learning objective, one worked example, and one quick mastery check.",
    ].join("\n"),
  },

  // ---- MAKE · Screens ----
  {
    id:"design-a-web-page", name:"Design a web page", stage:"make", sub:"Screens", kinds:["design", "code"], auto:true,
    applies:"When building or redesigning web pages, screens, UI prototypes, or interactive tools.",
    practice:"uses visual hierarchy & live checks",
    example:"Built the booking screen with clean spacing, clear primary CTA, and verified desktop + 375px phone layouts.",
    keywords:["web page", "webpage", "landing page", "pricing", "ui", "ux", "layout", "responsive", "mockup", "prototype", "wireframe", "frontend", "网页", "页面设计", "界面", "原型", "布局"],
    text:[
      "Identify what visitors come to do, what they need first, and the main action. Honour the project's existing visual language, components, or any chosen UI template and palette.",
      "Where visual style is open, fit palette, typography, and hierarchy to the subject rather than stock AI defaults (unrequested purple/pink gradient-clipped or glowing headlines and buttons, decorative blur orbs standing in for the product, rows of identical emoji-icon cards, equal KPI tiles with no takeaway, or interchangeable hype slogans).",
      "State who it is for and what job it finishes. Never invent endorsements, user counts, customer logos, benchmarks, or metrics; use supplied facts or clearly frame illustrative sample data. Keep CJK text upright (never faux-italic) and align compared numbers with tabular-nums.",
      "Open the live rendered page at desktop (1440px) and phone (375px) widths and verify primary actions and keyboard focus.",
    ].join("\n"),
  },
  {
    id:"design-every-state", name:"Design every state", stage:"make", sub:"Screens", kinds:["design", "code"], auto:true,
    applies:"When a screen loads async data, accepts user input, or has empty/error flows.",
    practice:"eliminates common walkthrough bugs",
    example:"Added helpful empty, loading, validation error, and mobile narrow states upfront before Screen walkthrough ran.",
    keywords:["empty state", "loading", "error state", "form", "validation", "interactive", "states", "空状态", "加载态", "错误提示", "表单"],
    text:[
      "Design and implement all real states of every interactive screen — never just the ideal happy path:",
      "- Empty / first-run state with a clear next action; loading state without layout jump; actionable error state with retry; disabled/saving feedback; and narrow phone reflow.",
      "Check long names, multi-line text, and keyboard focus visibility so nothing clips or overlaps.",
    ].join("\n"),
  },

  // ---- MAKE · Code ----
  {
    id:"tests", name:"Tests with every change", stage:"make", sub:"Code", kinds:["code"], auto:true,
    applies:"On every code feature, refactor, or bug fix in a project with a test runner.",
    practice:"catches regressions automatically",
    example:"Added 60-day boundary server tests alongside the booking update and verified all 21 tests passed.",
    keywords:["test", "tests", "unit test", "regression", "coverage", "assert", "tdd", "测试", "单测", "单元测试", "回归测试"],
    text:[
      "For every change to code, add or update a test that fails without the change and passes with it.",
      "Run the tests that cover what you touched before you finish, and state in your result which tests you ran and their exact outcome. If something cannot be tested, say why honestly.",
    ].join("\n"),
  },

  // ---- MAKE · Writing ----
  {
    id:"draft-a-document", name:"Draft a document", stage:"make", sub:"Writing", kinds:["docs"], auto:true,
    applies:"When writing a guide, PRD, README, specification, blog post, or formal memo.",
    practice:"structures around reader questions",
    example:"Drafted a concise release guide leading with key decisions and clear user steps.",
    keywords:["draft", "doc", "document", "prd", "guide", "manual", "readme", "article", "blog", "spec", "文档", "起草", "撰写", "说明书", "文章"],
    text:[
      "Establish the intended reader, the purpose of the document, and what the reader needs to know or do. Use the user's notes and existing project documents for accurate context.",
      "Outline sections around reader questions, then draft in that order. Preserve confirmed decisions and clearly mark gaps where facts are missing.",
      "Re-read the finished draft cold without relying on the conversation to verify every term and action makes sense.",
    ].join("\n"),
  },
  {
    id:"plain-words", name:"Plain words", stage:"make", sub:"Writing", kinds:["docs", "learn", "data", "research"], auto:true,
    applies:"When writing results, explanations, UI copy, or reports for non-technical readers.",
    practice:"keeps copy crisp & jargon-free",
    example:"Replaced internal implementation terms with clear everyday language anyone on the team could act on.",
    keywords:["plain", "simple words", "non-technical", "explain simply", "copywriting", "jargon", "通俗", "易懂", "白话", "大白话", "润色"],
    text:[
      "Write everything the person reads (results, questions, page text) in plain words: short sentences, everyday language, no unnecessary jargon and no internal variable names.",
      "Explain any necessary technical term once. Lead with the outcome first, then only what the person needs to trust it or act on it.",
    ].join("\n"),
  },
  {
    id:"work-with-pdfs", name:"Work with PDFs", stage:"make", sub:"Writing", kinds:["docs", "data"], auto:true,
    applies:"When reading, extracting from, or generating PDF files (invoices, contracts, reports).",
    practice:"verifies rendered pages & numbers",
    example:"Cross-checked OCR invoice totals against rendered page images to catch a misread decimal.",
    keywords:["pdf", "scanned", "ocr", "invoice", "contract", "扫描件", "发票", "合同"],
    text:[
      "Separate reading extracted text from visually checking how the PDF renders. For scanned pages, compare critical figures and dates against the rendered page image.",
      "When creating or editing a PDF, inspect affected pages for clipping, page breaks, table overflow, and legibility. Keep page references for extracted data.",
    ].join("\n"),
  },

  // ---- MAKE · Facts ----
  // Facts a reader relies on (reports, papers, finance): sources beside claims, real papers, labelled financial figures.
  {
    id:"sources", name:"Sources for facts", stage:"make", sub:"Facts", kinds:["research", "data", "slides", "docs"], auto:true,
    applies:"When work states outside facts, statistics, quotes, prices, or numbers from project files.",
    practice:"a checkable source beside every fact",
    example:"Linked every metric on the pitch deck to its cell in sales.xlsx or its page in the annual report, with a Sources list at the end.",
    keywords:["source", "sources", "citation", "cite", "fact-check", "statistics", "numbers", "evidence", "facts", "claims", "primary source", "来源", "引用", "数据来源", "核实", "出处", "事实"],
    text:[
      "Put an exact source beside every fact, number, date, and quote: a link with the publisher and date, or the project file with its page, line, or cell.",
      "- Cite only sources you opened in this task, never from memory. Prefer the primary source (official statistics, a filing, the original study, the vendor's own page) over articles that repeat it.",
      "- Copy figures and quotes exactly. Recompute totals and percentages from the raw source rather than repeating someone else's estimate.",
      "- Mark anything you could not confirm as unconfirmed instead of stating it as certain, and say when a source may be out of date for a fast-moving topic.",
      "- When the result states five or more facts, end it with a short Sources list: each claim, its source, and where in the source.",
    ].join("\n"),
  },
  {
    id:"cite-papers", name:"Cite papers", stage:"make", sub:"Facts", kinds:["research", "docs", "learn"], auto:true,
    applies:"When writing a paper, literature review, thesis, grant proposal, or anything with academic references.",
    practice:"only real, opened, correctly cited papers",
    example:"Wrote a 24-paper review in which every reference resolved by DOI and each cited finding named the study's sample and effect size.",
    keywords:["paper", "papers", "literature review", "citation", "citations", "references", "bibliography", "doi", "arxiv", "pubmed", "journal", "thesis", "dissertation", "academic", "scholarly", "apa", "论文", "文献", "文献综述", "参考文献", "学术", "期刊", "毕业论文", "引文"],
    text:[
      "Cite only papers you found and opened in this task, at least their abstract. Never write a reference from memory: invented or garbled references are the most common failure in this kind of work.",
      "- Search scholarly indexes (Google Scholar, Semantic Scholar, PubMed, arXiv, Crossref) and copy authors, year, title, venue, and DOI from the record itself.",
      "- When citing a finding, say what the study actually found, with its population, method, and size of effect. Cite the original study rather than a review that mentions it, unless you say so.",
      "- Mark preprints as preprints, and check retraction or correction notices for the papers the argument depends on.",
      "- Match every in-text citation to exactly one reference, in the requested style (APA when none is given).",
      "- When no paper supports a sentence, soften or remove the sentence instead of attaching a near-miss citation.",
    ].join("\n"),
  },
  {
    id:"financial-data", name:"Financial data", stage:"make", sub:"Facts", kinds:["data", "research", "slides", "docs"], auto:true,
    applies:"When the work reports company financials, market data, valuations, budgets against actuals, or investment analysis.",
    practice:"primary filings, labelled periods, code math",
    example:"Built a five-year peer comparison from 10-K filings with every figure labelled by fiscal year, currency, and GAAP or adjusted basis.",
    keywords:["finance", "financial", "earnings", "revenue", "profit", "margin", "ebitda", "eps", "valuation", "dcf", "10-k", "10-q", "annual report", "filing", "market cap", "stock", "investment", "portfolio", "财报", "财务", "营收", "利润", "估值", "年报", "季报", "现金流", "市值", "投资", "研报"],
    text:[
      "Take reported figures from the primary source (annual or quarterly report, filing, exchange announcement, official statistics) and note the document and page or table for each.",
      "- Label every figure with its period (fiscal or calendar; quarter, year to date, or trailing 12 months), currency, unit, and basis (GAAP or IFRS versus adjusted, basic versus diluted, reported versus constant currency).",
      "- Compute growth, margins, ratios, and multiples with code from the raw figures, and state the formula wherever readers could compute it differently (CAGR periods, EBITDA definition, P/E basis).",
      "- Give prices, market caps, exchange rates, and yields an as-of date, and name the rate used for any currency conversion.",
      "- Keep reported results, company guidance, and analyst estimates visibly apart, each with its source and date. Never fill a missing figure with an estimate without labelling it.",
    ].join("\n"),
  },

  // ---- MAKE · Slides ----
  {
    id:"make-a-presentation", name:"Make a presentation", stage:"make", sub:"Slides", kinds:["slides"], auto:true, aliases:["speaker-notes", "Speaker notes"],
    applies:"When creating a slide deck, pitch, or PowerPoint presentation.",
    practice:"editorial 16:9 layout + talk track",
    example:"Built a 10-slide loan pitch with clean hierarchy, verified charts, and a 5-minute speaker script.",
    keywords:["slide", "slides", "deck", "ppt", "pptx", "presentation", "keynote", "pitch", "investor", "speaker notes", "幻灯片", "演示文稿", "汇报材料", "演讲稿"],
    text:[
      "Identify the audience, purpose, and core decision. Follow the editorial slide system: open hierarchy (no decorative card grids), one visual system across the deck, every visual carrying real information, minimum 14pt readable body text, and one core narrative task per slide.",
      "Use charts or diagrams for quantitative/process points with exact source units. Include concise speaker notes (talk track + likely Q&A) for every slide.",
      "Render and inspect every slide at 16:9 for overflow, contrast, reading order, and broken visuals before finishing.",
    ].join("\n"),
  },

  // ---- MAKE · Research ----
  {
    id:"research-brief", name:"Research a question", stage:"make", sub:"Research", kinds:["research"], auto:true,
    applies:"When investigating a technical, market, product, or comparative question.",
    practice:"leads with answer + firsthand proof",
    example:"Compared 4 sync architectures with verifiable benchmarks and surfaced key trade-offs clearly.",
    keywords:["research", "compare", "comparison", "benchmark", "competitor", "market", "survey", "investigate", "analysis", "调研", "研究", "对比", "竞品", "分析"],
    text:[
      "State the question and the decision the research needs to inform. Prioritize firsthand evidence and verify dates and scope.",
      "Group findings by question or option, keep links beside claims, separate verified facts from inference, and surface real disagreements or gaps.",
      "Lead with the answer the evidence supports, followed by supporting proof and remaining open questions.",
    ].join("\n"),
  },

  // ---- MAKE · Data ----
  {
    id:"build-a-spreadsheet", name:"Build a spreadsheet", stage:"make", sub:"Data", kinds:["data"], auto:true,
    applies:"When creating or updating an Excel workbook, budget, forecast, or CSV table.",
    practice:"live formulas · zero hardcoded totals",
    example:"Built a 3-year cashflow workbook with separated assumption cells and verified dynamic SUM/margin formulas.",
    keywords:["spreadsheet", "excel", "xlsx", "csv", "formula", "workbook", "budget", "forecast", "sheet", "表格", "公式", "预算", "报表"],
    text:[
      "Separate raw inputs/assumptions from calculated outputs and use real formulas (never hardcoded totals) so downstream numbers update automatically.",
      "When editing an existing workbook, preserve unrelated sheets and formatting. Recalculate and cross-check totals with sample inputs including blanks and zeros.",
      "Inspect the finished sheets, headers, and formatted values, and clearly label any assumptions.",
    ].join("\n"),
  },
  {
    id:"analyse-data", name:"Analyse data", stage:"make", sub:"Data", kinds:["data"], auto:true,
    applies:"When analyzing CSV, Excel, JSON, sales, or metric datasets.",
    practice:"computes with code, never by eye",
    example:"Profiled POS exports with a script, flagged 12 duplicate rows before computing exact YoY growth.",
    keywords:["data", "analyse", "analyze", "analytics", "metrics", "sales", "csv", "json", "kpi", "trend", "cohort", "数据分析", "指标", "销售", "统计"],
    text:[
      "Profile the dataset first: row count, date range, missing values, duplicates, and outliers. State any cleaning rules applied.",
      "Compute every sum, average, median, percentage, and correlation with code/scripts — never estimate arithmetic by eye.",
      "Lead with the actionable findings, include exact sample sizes and time windows, and pair key trends with clean charts.",
    ].join("\n"),
  },

  // ---- MAKE · Learning ----
  {
    id:"teach-step-by-step", name:"Teach step by step", stage:"make", sub:"Learning", kinds:["learn"], auto:true,
    applies:"When teaching a topic, creating lessons, or writing an interactive explainer.",
    practice:"one concept + worked example at a time",
    example:"Broke double-entry accounting into 3 concrete café transactions before introducing formal terms.",
    keywords:["teach", "learn", "lesson", "explain", "tutorial", "beginner", "study", "教学", "讲解", "教程", "入门", "学习"],
    text:[
      "Introduce one concept at a time in concrete, everyday terms before naming formal jargon.",
      "Follow every concept with a short worked example and a visual or analogy where it helps, then confirm understanding with one quick question before advancing.",
    ].join("\n"),
  },
  {
    id:"quiz-and-flashcards", name:"Quiz and flashcards", stage:"make", sub:"Learning", kinds:["learn"], auto:true,
    applies:"When creating practice questions, self-tests, or spaced-repetition flashcards.",
    practice:"verified answer keys · zero ambiguity",
    example:"Generated 10 progressive practice flashcards with unambiguous answers tied directly to Lesson 1–2.",
    keywords:["quiz", "flashcard", "flashcards", "practice", "test me", "exam", "exercise", "测验", "闪卡", "练习题", "刷题"],
    text:[
      "Write concise practice questions or flashcards that test only concepts already covered, with one unambiguous correct answer per item.",
      "Include a clear answer key explaining why the answer is right and why the most common mistake is wrong.",
    ].join("\n"),
  },

  // ---- CHECK ----
  {
    id:"test-a-web-app", name:"Test a web app", stage:"check", sub:"", kinds:["code", "design"], auto:true,
    applies:"Before finishing interactive web UI changes — verifies the running app in a real browser.",
    practice:"catches runtime & console bugs live",
    example:"Tested desktop (1440px) and phone (375px) views in headless Chromium and caught a JS error on click.",
    keywords:["e2e", "browser", "playwright", "login flow", "ui test", "web app", "end-to-end", "端到端", "浏览器测试", "页面测试"],
    text:[
      "Turn the requested behavior into concrete browser scenarios: starting state, user action, and visible outcome.",
      "Open the running page in PenEcho's hosted headless browser (`node \"$PENECHO_BROWSER_HELPER\" '{...}'`, or your own browser/Playwright tools when explicitly asked) at desktop and phone widths, click through primary controls, check for zero console/page errors, and inspect rendered screenshots.",
      "Report the exact scenarios verified and any state you could not reach.",
    ].join("\n"),
  },
  {
    id:"fact-check", name:"Fact-check a document", stage:"check", sub:"", kinds:["research", "data", "slides", "docs"], auto:true,
    applies:"When the person asks to check, verify, or fact-check a report, paper, deck, or spreadsheet they already have.",
    practice:"a verdict and a source for every claim",
    example:"Checked a 14-page market report: 38 claims, 31 correct, 4 outdated, 2 unsupported, 1 wrong total, each with its source and corrected wording.",
    keywords:["fact-check", "fact check", "verify", "verification", "check facts", "check the numbers", "double-check", "accuracy", "is this true", "is this correct", "核实", "核查", "事实核查", "查证", "核对", "校验", "检查数据", "是否准确", "是否属实"],
    text:[
      "When asked to check something the person already has, verify it; do not rewrite it.",
      "- List the material claims first: every number, date, name, quote, citation, and causal or comparative statement a reader would rely on. Check the ones the conclusions depend on first.",
      "- For each, open the cited source, then the primary source, and recompute numbers with code. Give one verdict: Correct, Needs a fix, Outdated, Unsupported, or Could not check.",
      "- Deliver a table: the claim with its page, slide, or cell; the verdict; what the source says, with a link or file location; and the corrected value or wording. Open with how many claims need attention and the most serious ones.",
      "- Change the person's file only when they ask; otherwise give corrections in the table or in a copy. Never mark a claim Correct without opening its source.",
    ].join("\n"),
  },
  {
    id:"prove-it", name:"Prove it before done", stage:"check", sub:"", kinds:["any"], auto:true, autopilotAlways:true,
    applies:"Every Autopilot Run — verifies real outputs before handing off to Challengers or the user.",
    practice:"cuts rework rounds & keeps reports honest",
    example:"Ran unit tests + headless check and listed each Done-when item as verified or explicitly not checked.",
    keywords:["verify", "prove", "evidence", "check", "honest", "验证", "自测", "证据"],
    text:[
      "Before concluding, open or run the actual thing you built (tests, live page, rendered deck, or computed numbers) — never claim success from reading code alone.",
      "Report each Done-when check with concrete observed evidence, and explicitly include a short `Not checked:` note for anything you could not verify.",
    ].join("\n"),
  },

  // ---- FINISH ----
  {
    id:"write-the-brief", name:"Write the brief", stage:"finish", sub:"", kinds:["any"], auto:true, autopilotAlways:true,
    applies:"At the end of every Run so every future AI resumes instantly in ~350 tokens without history replay.",
    practice:"keeps Task context ~350 tokens",
    example:"Updated the booking Brief with current state, 3 decisions, and file locations (~380 tokens total).",
    keywords:["brief", "summary", "handoff", "context", "memory", "摘要", "简报", "上下文"],
    text:[
      "Keep the Task's compact Brief accurate and under ~400 tokens (rewrite concisely rather than appending chat history). Never rewrite the person's Asks: they stay as typed.",
      "Include: Goal (1 line), Done-when checks (✓/✗), Decided (up to 5 key choices with brief why), Assumed defaults, Where key files/deliverables live, and any Left optional items.",
    ].join("\n"),
  },
  {
    id:"decision-memo", name:"Decision memo", stage:"finish", sub:"", kinds:["research", "data"], auto:true,
    applies:"When answering 'should we…', 'which option…', or producing an executive recommendation.",
    practice:"recommendation first · crisp trade-offs",
    example:"Delivered a 1-page decision memo recommending Option B with quantified trade-offs and clear next step.",
    keywords:["decision", "memo", "recommend", "recommendation", "should we", "which option", "tradeoff", "决策", "建议", "选型报告"],
    text:[
      "Open with a clear recommendation in the first two lines, followed by the 3 strongest pieces of evidence and the concrete trade-off being accepted.",
      "Compare top alternatives in a short table and end with one concrete next step the person can approve or launch.",
    ].join("\n"),
  },
  {
    id:"review-plan", name:"Review plan", stage:"finish", sub:"", kinds:["learn"], auto:true,
    applies:"At the end of a Learning Task to keep knowledge retained over time.",
    practice:"suggests spaced review without nagging",
    example:"Proposed a 10-minute Friday flashcard review schedule without creating it unasked.",
    keywords:["review plan", "spaced repetition", "retention", "schedule", "study routine", "复习计划", "间隔重复"],
    text:[
      "End the learning material with a lightweight spaced-repetition schedule (e.g. Day 1, Day 3, Day 7, Day 21) listing what to review in 10 minutes.",
      "Offer a one-click Routine suggestion for the person to approve — never create a recurring Schedule automatically unless explicitly asked.",
    ].join("\n"),
  },
  {
    id:"write-a-status-update", name:"Write a status update", stage:"finish", sub:"", kinds:["any"], auto:false,
    applies:"Manual only — pick when drafting an update, changelog, or recap to share with other people.",
    practice:"evidence-backed · never publishes unasked",
    example:"Drafted a crisp weekly update linking verified PRs and separating proposals from commitments.",
    keywords:["status update", "weekly", "daily", "standup", "progress", "recap", "release notes", "changelog", "summary", "周报", "日报", "进展", "汇报", "更新日志"],
    text:[
      "Write for the people who need the update. Open with current state and any decision or help needed, then cover meaningful progress, blockers, and next steps.",
      "Name an owner or date only when confirmed by sources. Keep proposals distinct from commitments, and send or publish only when explicitly authorized.",
    ].join("\n"),
  },

  // ---- CHANGES ----
  {
    id:"debug-a-problem", name:"Debug a problem", stage:"changes", sub:"", kinds:["code"], auto:true,
    applies:"On bug fixes, crashes, failing tests, or unexpected errors.",
    practice:"reproduces root cause before editing",
    example:"Reproduced the exact 409 conflict with a minimal test before applying a 4-line root-cause fix.",
    keywords:["bug", "debug", "error", "crash", "fail", "failing", "broken", "exception", "stack trace", "fix", "not working", "报错", "崩溃", "调试", "排查", "修复", "失败"],
    text:[
      "Capture expected behavior, observed behavior, and the smallest reliable reproduction first.",
      "Trace inputs and state through the failing path using logs or focused tests, testing one hypothesis at a time. Label any unconfirmed cause honestly.",
      "Fix the confirmed root cause, rerun the reproduction plus a nearby working case, and report exact check output.",
    ].join("\n"),
  },
  {
    id:"small-safe-change", name:"Small safe change", stage:"changes", sub:"", kinds:["code", "design", "docs"], auto:true,
    applies:"On quick fixes, 'Draw changes' tweaks, or targeted follow-ups on a Ready Task.",
    practice:"minimal diff · effortless rollback",
    example:"Updated only footer.html phone number and tel: link without touching surrounding layout CSS.",
    keywords:["quick fix", "small change", "tweak", "typo", "patch", "hotfix", "minimal", "小改", "微调", "快速修复", "补丁"],
    text:[
      "Make the smallest clean, targeted change that solves the root cause — avoid opportunistic refactors, formatting churn, or unrelated file edits.",
      "Keep the diff easy to review and roll back in one click, and verify nearby functionality stays untouched.",
    ].join("\n"),
  },
];

// Earlier shipped text hashes so untouched saved built-ins auto-upgrade smoothly without touching user edits.
const PREVIOUS_TEXTS = {
  follow: new Set([hashText("Before adding something new, look at how the project already does the same kind of thing and do it that way: its names, file layout, components, wording and visual style. Do not add a new library, pattern or style when one in the project fits.")]),
  "plan-an-implementation": new Set([hashText([
    "Turn the desired outcome and constraints into a sequence of changes. Inspect the existing entry points and name the files or interfaces each step affects.",
    "Give each step an observable check. State dependencies, important decisions and assumptions, and the acceptance check that would show the full change works.",
    "Match the level of detail to the task. Carry out the plan only if the user asked for implementation.",
  ].join("\n"))]),
  "make-a-presentation": new Set([hashText([
    "Identify the audience, the purpose and what people should remember or decide. Make an outline in which each slide advances one idea, with evidence or a visual where it helps.",
    "Follow the supplied template and the requested output format. Use a chart for a quantitative comparison and keep the labels, units and source context needed to understand it.",
    "Open or render the final deck. Check every slide for reading order, legibility, overflow, broken media and consistency.",
  ].join("\n"))]),
};
// Hashes of texts PenEcho shipped before: 1.5.1 (saved on many computers and never upgraded until now) and the first 1.5.2 wording
// of the Skills refined since. An untouched saved copy holding one of these takes today's text.
const SHIPPED_TEXTS = {
  "plain-words":["27760d30691e2d7d"], tests:["fdd117e612e4c353"], sources:["d296017be5e008c3", "a50a7e6d1d4d250a"],
  follow:["ce7abdc705b76118"], "research-brief":["d0c067b9a6cee3e2"], "draft-a-document":["df2facbeb63b619d"],
  "write-a-status-update":["dd8c9c806e7d0eff"], "work-with-pdfs":["a66ca43260a91c94"], "build-a-spreadsheet":["d504b64741f6ee6e"],
  "make-a-presentation":["5260bf0c9bf61dd0"], "design-a-web-page":["a0891225834878ba", "b3d383dad8955c66"], "distinct-design":["617df65dde466a68"], "test-a-web-app":["a31d9bf5378691ef", "6c441bf2b7f870e0"],
  "plan-an-implementation":["d25ce105cd2afa34"], "debug-a-problem":["b0d9edbe75073ebc"],
};
for (const [id, hashes] of Object.entries(SHIPPED_TEXTS)) PREVIOUS_TEXTS[id] = new Set([...(PREVIOUS_TEXTS[id] || []), ...hashes]);
// Earlier shipped values of other fields. A saved copy still holding one takes today's value, so a refined built-in
// neither keeps its old wording nor shows as changed by the person; a value the person set stays.
const PREVIOUS_FIELDS = {
  sources: {
    sub:["Writing"],
    applies:["When work cites outside facts, statistics, quotes, or spreadsheet numbers."],
    practice:["prevents unsupported claims upfront"],
    example:["Linked every financial metric on the pitch deck back to exact cells in sales.xlsx."],
    keywords:[["source", "sources", "citation", "cite", "fact-check", "statistics", "numbers", "evidence", "来源", "引用", "数据来源", "核实", "出处"]],
  },
  follow: { keywords:[["refactor", "convention", "consistent", "match existing", "codebase", "style guide", "重构", "遵循", "保持一致", "现有风格", "代码规范"]] },
  "make-a-presentation": { keywords:[["slide", "slides", "deck", "ppt", "pptx", "presentation", "keynote", "pitch", "investor", "幻灯片", "演示文稿", "汇报材料"]] },
  "distinct-design": { sub:[""], kinds:[["any"]], practice:[""], keywords:[[]] },
};
// Brings a saved built-in's fields up to date where they still hold an earlier shipped value. Returns true when one changed.
function refreshShipped(saved, orig) {
  const old = PREVIOUS_FIELDS[orig.id];
  if (!old) return false;
  let changed = false;
  for (const [field, values] of Object.entries(old)) {
    const mine = saved[field], now = orig[field];
    if (mine === undefined || now === undefined) continue;
    const held = Array.isArray(mine) ? values.some(v => Array.isArray(v) && sameKeywords(v, mine)) : values.includes(mine);
    const current = Array.isArray(mine) ? sameKeywords(mine, now) : mine === now;
    if (held && !current) { saved[field] = Array.isArray(now) ? [...now] : now; changed = true; }
  }
  return changed;
}

const SHARED_SKILLS_DIR = path.join(__dirname, "../workflows/library/_shared/skills");

function parseSkillMd(raw, expectedId = "") {
  const { front, body } = F.splitFront(String(raw ?? "").replace(/\r\n?/g, "\n"));
  const id = String(front.id || expectedId || "").trim();
  const name = F.skillName(front.name || id);
  const text = tidy(body);
  if (!id || !name || !text) return null;
  return {
    id,
    name,
    text,
    ...(front.stage ? { stage:cleanStage(front.stage, "make") } : {}),
    ...(front.sub !== undefined ? { sub:shortLine(front.sub, 40) } : {}),
    ...(front.kinds ? { kinds:cleanKinds(front.kinds) } : {}),
    ...(front.keywords !== undefined ? { keywords:cleanKeywords(front.keywords) } : {}),
    ...(front.applies !== undefined ? { applies:shortLine(front.applies, 260) } : front.description ? { applies:shortLine(front.description, 260) } : {}),
    ...(front.practice !== undefined ? { practice:shortLine(front.practice, 160) } : {}),
    ...(front.example !== undefined ? { example:shortLine(front.example, 320) } : {}),
    ...(front.auto !== undefined ? { auto:!/^(?:no|false)$/i.test(String(front.auto).trim()) } : {}),
    ...(front.always !== undefined ? { always:/^(?:yes|true)$/i.test(String(front.always).trim()) } : {}),
    ...(front["autopilot always"] !== undefined ? { autopilotAlways:/^(?:yes|true)$/i.test(String(front["autopilot always"]).trim()) } : {}),
  };
}

function writeSkillMd(dir, s) {
  const cleanId = String(s.id || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (!dir || !cleanId) return;
  const lines = ["---", `id: ${cleanId}`, `name: ${String(s.name || cleanId).replace(/\r?\n/g, " ").trim()}`];
  if (s.always) lines.push("always: yes");
  if (s.autopilotAlways) lines.push("autopilot always: yes");
  if (s.stage) lines.push(`stage: ${s.stage}`);
  if (Array.isArray(s.kinds) && s.kinds.length) lines.push(`kinds: ${s.kinds.join(", ")}`);
  if (Array.isArray(s.keywords) && s.keywords.length) lines.push(`keywords: ${s.keywords.join(", ")}`);
  if (s.applies) lines.push(`applies: ${String(s.applies).replace(/\r?\n/g, " ").trim()}`);
  if (s.auto === false) lines.push("auto: no");
  lines.push("---", "", String(s.text || "").trim(), "");
  try {
    fs.mkdirSync(dir, { recursive:true });
    const file = path.join(dir, `${cleanId}.md`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, lines.join("\n"), "utf8");
    fs.renameSync(tmp, file);
  } catch { /* Best effort. */ }
}

function removeSkillMd(dir, id) {
  const cleanId = String(id || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (!dir || !cleanId) return;
  try { fs.unlinkSync(path.join(dir, `${cleanId}.md`)); } catch { /* Not present. */ }
}

function loadShippedSkills() {
  const merged = BUILT_IN.map(b => ({ ...b, aliases:[...(b.aliases || [])], kinds:[...(b.kinds || ["any"])], keywords:[...(b.keywords || [])] }));
  let entries = [];
  try { entries = fs.readdirSync(SHARED_SKILLS_DIR, { withFileTypes:true }); } catch { entries = []; }
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
    const expectedId = ent.name.slice(0, -3);
    let raw;
    try { raw = fs.readFileSync(path.join(SHARED_SKILLS_DIR, ent.name), "utf8"); } catch { continue; }
    const parsed = parseSkillMd(raw, expectedId);
    if (!parsed) continue;
    const hit = merged.find(b => b.id === parsed.id) || merged.find(b => b.name.toLowerCase() === parsed.name.toLowerCase());
    if (hit) {
      hit.name = parsed.name;
      hit.text = parsed.text;
      if (parsed.applies && !hit.applies) hit.applies = parsed.applies;
      if (parsed.id !== hit.id && !hit.aliases.includes(parsed.id)) hit.aliases.push(parsed.id);
    } else {
      merged.push({
        id:parsed.id,
        name:parsed.name,
        text:parsed.text,
        stage:parsed.stage || "make",
        sub:parsed.sub || "",
        kinds:parsed.kinds || ["any"],
        auto:parsed.auto !== false,
        autopilotAlways:Boolean(parsed.autopilotAlways),
        applies:parsed.applies || "",
        practice:parsed.practice || "",
        example:parsed.example || "",
        keywords:parsed.keywords || [],
        aliases:[],
      });
    }
  }
  return merged;
}

function createSkills({ directory } = {}) {
  const file = path.join(directory, "skills.json");
  const mdDir = path.join(directory, "skills");
  const SHIPPED = loadShippedSkills();
  let list = null, known = new Set(), version = 0, lent = [];
  const builtIn = b => ({
    id:b.id, name:b.name, text:b.text,
    stage:b.stage || "make", sub:b.sub || "", kinds:[...(b.kinds || ["any"])],
    auto:b.auto !== false, autopilotAlways:Boolean(b.autopilotAlways),
    applies:b.applies || "", practice:b.practice || "", example:b.example || "",
    keywords:[...(b.keywords || [])], always:false, builtIn:b.id, uses:0, helped:0,
  });
  const save = () => {
    version += 1;
    try {
      fs.mkdirSync(directory, { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ skills:list, known:[...known] }, null, 2));
      fs.renameSync(tmp, file);
    } catch { /* Kept in memory; written with the next change. */ }
  };

  const load = () => {
    if (list) return list;
    let read = null;
    try { read = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* None saved yet. */ }
    const byId = new Map(SHIPPED.map(b => [b.id, b]));
    let upgraded = false;
    list = Array.isArray(read?.skills) ? read.skills.filter(s => s && s.id && F.skillName(s.name) && tidy(s.text)).map(saved => {
      const orig = saved.builtIn ? byId.get(String(saved.builtIn)) : byId.get(String(saved.id));
      const s = { ...saved };
      if (orig && refreshShipped(s, orig)) upgraded = true;
      let text = tidy(s.text);
      if (orig && PREVIOUS_TEXTS[orig.id]?.has(hashText(text)) && text !== orig.text) {
        text = orig.text;
        upgraded = true;
      }
      if (orig && !s.builtIn) upgraded = true;
      return {
        id:String(s.id), name:F.skillName(s.name), text,
        stage:s.stage ? cleanStage(s.stage, orig?.stage || "make") : (orig?.stage || "make"),
        sub:s.sub !== undefined ? shortLine(s.sub, 40) : (orig?.sub || ""),
        kinds:Array.isArray(s.kinds) ? cleanKinds(s.kinds, orig?.kinds || ["any"]) : [...(orig?.kinds || ["any"])],
        auto:s.auto !== undefined ? Boolean(s.auto) : (orig ? orig.auto !== false : true),
        autopilotAlways:s.autopilotAlways !== undefined ? Boolean(s.autopilotAlways) : Boolean(orig?.autopilotAlways),
        applies:s.applies !== undefined ? shortLine(s.applies, 260) : (orig?.applies || ""),
        practice:s.practice !== undefined ? shortLine(s.practice, 160) : (orig?.practice || ""),
        example:s.example !== undefined ? shortLine(s.example, 320) : (orig?.example || ""),
        ...(Array.isArray(s.keywords) ? { keywords:cleanKeywords(s.keywords) } : orig ? { keywords:[...(orig.keywords || [])] } : {}),
        always:Boolean(s.always),
        ...(orig ? { builtIn:orig.id } : s.builtIn ? { builtIn:String(s.builtIn) } : {}),
        uses:Number(s.uses) || 0,
        helped:Number(s.helped) || 0,
      };
    }) : [];
    known = new Set(Array.isArray(read?.known) ? read.known.map(String) : []);
    let added = false;
    for (const b of SHIPPED) {
      if (known.has(b.id)) continue;
      known.add(b.id); added = true;
      const aliases = new Set([b.id, b.name.toLowerCase(), ...(b.aliases || []).map(a => a.toLowerCase())]);
      if (!list.some(s => aliases.has(s.id.toLowerCase()) || aliases.has(s.name.toLowerCase()))) list.push(builtIn(b));
    }
    // Overlay the person's standalone Markdown Skill files (<state>/skills/<id>.md) by id (Spec 2.2).
    let userEntries = [];
    try { userEntries = fs.readdirSync(mdDir, { withFileTypes:true }); } catch { userEntries = []; }
    for (const ent of userEntries) {
      if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
      const expectedId = ent.name.slice(0, -3);
      let raw;
      try { raw = fs.readFileSync(path.join(mdDir, ent.name), "utf8"); } catch { continue; }
      const parsed = parseSkillMd(raw, expectedId);
      if (!parsed) continue;
      const existing = list.find(s => s.id === parsed.id || s.builtIn === parsed.id);
      if (existing) {
        existing.name = parsed.name;
        existing.text = parsed.text;
        if (parsed.stage) existing.stage = parsed.stage;
        if (parsed.kinds) existing.kinds = parsed.kinds;
        if (parsed.keywords !== undefined) existing.keywords = parsed.keywords;
        if (parsed.applies !== undefined) existing.applies = parsed.applies;
        if (parsed.auto !== undefined) existing.auto = parsed.auto;
        if (parsed.always !== undefined) existing.always = parsed.always;
        if (parsed.autopilotAlways !== undefined) existing.autopilotAlways = parsed.autopilotAlways;
      } else {
        const orig = byId.get(parsed.id);
        list.push({
          id:parsed.id,
          name:parsed.name,
          text:parsed.text,
          stage:parsed.stage || orig?.stage || "make",
          sub:parsed.sub || orig?.sub || "",
          kinds:parsed.kinds || [...(orig?.kinds || ["any"])],
          auto:parsed.auto !== undefined ? parsed.auto : true,
          autopilotAlways:Boolean(parsed.autopilotAlways),
          applies:parsed.applies || "",
          practice:parsed.practice || "",
          example:parsed.example || "",
          keywords:parsed.keywords || [],
          always:Boolean(parsed.always),
          ...(orig ? { builtIn:orig.id } : {}),
          uses:0,
          helped:0,
        });
      }
    }
    if ((added || upgraded) && read) save();
    return list;
  };

  const place = s => { const at = SHIPPED.findIndex(b => b.id === s.builtIn); return at < 0 ? -1 : at; };
  const all = () => [...load(), ...lent].sort((a, b) => place(a) - place(b));
  const get = id => {
    const wanted = String(id || "").trim();
    if (!wanted) return null;
    const items = all();
    const direct = items.find(s => s.id === wanted);
    if (direct) return direct;
    const low = wanted.toLowerCase();
    const bi = SHIPPED.find(b => b.id === low || (b.aliases || []).some(a => a.toLowerCase() === low));
    return bi ? items.find(s => s.builtIn === bi.id || s.id === bi.id) || null : null;
  };
  const byName = name => {
    const wanted = F.skillName(name).toLowerCase();
    if (!wanted) return null;
    const items = all();
    const direct = items.find(s => s.name.toLowerCase() === wanted);
    if (direct) return direct;
    const bi = SHIPPED.find(b => b.id === wanted || b.name.toLowerCase() === wanted || (b.aliases || []).some(a => a.toLowerCase() === wanted));
    return bi ? items.find(s => s.builtIn === bi.id || s.id === bi.id) || null : null;
  };
  const resolve = names => {
    const out = [];
    for (const n of Array.isArray(names) ? names : []) {
      const hit = get(n) || byName(n);
      if (hit && !out.includes(hit)) out.push(hit);
      if (out.length >= F.SKILLS_MOST) break;
    }
    return out;
  };
  const line = names => F.skillLine(resolve(names).map(s => s.name));

  const checked = (body, mine = null) => {
    const name = F.skillName(body.name ?? mine?.name), text = tidy(body.text ?? mine?.text);
    if (!name) throw failure("NO_NAME", "Give this Skill a name.");
    if (!text) throw failure("NO_TEXT", "Write the words this Skill tells the agent.");
    if (load().some(s => s !== mine && s.name.toLowerCase() === name.toLowerCase())) throw failure("NAME_TAKEN", `There is a Skill named ${name} already.`, 409);
    const hasKw = body.keywords !== undefined || Array.isArray(mine?.keywords);
    const keywords = body.keywords !== undefined ? cleanKeywords(body.keywords) : (Array.isArray(mine?.keywords) ? [...mine.keywords] : []);
    const stage = body.stage !== undefined ? cleanStage(body.stage, mine?.stage || "make") : (mine?.stage || "make");
    const sub = body.sub !== undefined ? shortLine(body.sub, 40) : (mine?.sub || "");
    const kinds = body.kinds !== undefined ? cleanKinds(body.kinds, mine?.kinds || ["any"]) : [...(mine?.kinds || ["any"])];
    const auto = body.auto !== undefined ? Boolean(body.auto) : (mine ? mine.auto !== false : true);
    const autopilotAlways = body.autopilotAlways !== undefined ? Boolean(body.autopilotAlways) : Boolean(mine?.autopilotAlways);
    const applies = body.applies !== undefined ? shortLine(body.applies, 260) : (mine?.applies || "");
    const practice = body.practice !== undefined ? shortLine(body.practice, 160) : (mine?.practice || "");
    const example = body.example !== undefined ? shortLine(body.example, 320) : (mine?.example || "");
    return {
      name, text, stage, sub, kinds, auto, autopilotAlways, applies, practice, example,
      ...(hasKw ? { keywords } : {}),
      always:body.always === undefined ? Boolean(mine?.always) : Boolean(body.always),
    };
  };

  function create(body = {}) {
    if (load().length >= MOST) throw failure("TOO_MANY", `PenEcho keeps at most ${MOST} Skills. Remove one first.`, 409);
    const made = { id:crypto.randomBytes(6).toString("hex"), ...checked(body), uses:0, helped:0 };
    list.push(made); save(); writeSkillMd(mdDir, made);
    return made;
  }
  function update(id, body = {}) {
    const mine = get(id);
    if (!mine) throw failure("NOT_FOUND", "That Skill is gone.", 404);
    if (mine.from) throw failure("FROM_PLUGIN", "This Skill comes from a plugin. Copy its words into a Skill of your own to change them.", 409);
    Object.assign(mine, checked(body, mine)); save(); writeSkillMd(mdDir, mine);
    return mine;
  }
  function remove(id) {
    const at = load().findIndex(s => s.id === String(id || ""));
    if (at < 0) return false;
    const removed = list[at];
    list.splice(at, 1); save(); removeSkillMd(mdDir, removed.id);
    return true;
  }
  function restore() {
    load();
    for (const b of SHIPPED) {
      const mine = list.find(s => s.builtIn === b.id) || list.find(s => s.id === b.id);
      const clash = list.find(s => s !== mine && s.name.toLowerCase() === b.name.toLowerCase());
      if (mine) {
        Object.assign(mine, {
          name:clash ? mine.name : b.name, text:b.text,
          stage:b.stage || "make", sub:b.sub || "", kinds:[...(b.kinds || ["any"])],
          auto:b.auto !== false, autopilotAlways:Boolean(b.autopilotAlways),
          applies:b.applies || "", practice:b.practice || "", example:b.example || "",
          keywords:[...(b.keywords || [])], builtIn:b.id,
        });
      } else if (!clash) list.push(builtIn(b));
      known.add(b.id);
      removeSkillMd(mdDir, b.id);
    }
    save();
    return all();
  }
  function count(names) {
    const seen = new Set();
    let any = false;
    for (const n of Array.isArray(names) ? names : []) {
      const s = get(n) || byName(n);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id); s.uses = (s.uses || 0) + 1; any = true;
    }
    if (any) save();
  }
  function feedback(id, { helpful = true } = {}) {
    const mine = get(id) || byName(id);
    if (!mine) throw failure("NOT_FOUND", "That Skill is gone.", 404);
    if (helpful) mine.helped = (mine.helped || 0) + 1;
    save();
    return mine;
  }
  const view = s => {
    const original = s.builtIn ? SHIPPED.find(b => b.id === s.builtIn) : null;
    const keywords = Array.isArray(s.keywords) ? [...s.keywords] : [...(original?.keywords || [])];
    const changed = original
      ? original.text !== s.text || original.name !== s.name || !sameKeywords(original.keywords, keywords)
        || (original.stage || "make") !== (s.stage || "make")
        || !sameList(original.kinds || ["any"], s.kinds || ["any"])
        || (original.auto !== false) !== (s.auto !== false)
        || (original.applies || "") !== (s.applies || "")
      : false;
    return {
      id:s.id, name:s.name, text:s.text,
      stage:s.stage || original?.stage || "make",
      sub:s.sub !== undefined ? s.sub : (original?.sub || ""),
      kinds:Array.isArray(s.kinds) ? [...s.kinds] : [...(original?.kinds || ["any"])],
      auto:s.auto !== undefined ? Boolean(s.auto) : (original ? original.auto !== false : true),
      autopilotAlways:s.autopilotAlways !== undefined ? Boolean(s.autopilotAlways) : Boolean(original?.autopilotAlways),
      applies:s.applies || original?.applies || "",
      practice:s.practice || original?.practice || "",
      example:s.example || original?.example || "",
      keywords, always:Boolean(s.always), uses:s.uses || 0, helped:s.helped || 0,
      ...(original ? { builtIn:true, changed } : {}), ...(s.from ? { from:s.from } : {}),
    };
  };
  const views = () => all().map(view);
  const alwaysOn = () => all().filter(s => s.always);
  const autopilotAlwaysOn = () => all().filter(s => s.autopilotAlways && s.auto !== false);
  const missing = () => { load(); return SHIPPED.filter(b => !list.some(s => s.builtIn === b.id || s.id === b.id)).length; };
  // Skills a plugin brings. They are there while it is on, and never become part of what the person saved.
  function lend(from, texts) {
    lent = lent.filter(s => s.from !== from);
    for (const { id, text } of texts) {
      const s = parseSkillMd(text, id);
      if (s && !all().some(one => one.name.toLowerCase() === s.name.toLowerCase())) lent.push({ stage:"make", sub:"", kinds:["any"], auto:true, applies:"", practice:"", example:"", keywords:[], ...s, id:`${from}.${s.id}`, from, always:false, autopilotAlways:false, uses:0, helped:0 });
    }
    version += 1;
  }
  return { all, get, byName, resolve, line, lend, create, update, remove, restore, count, feedback, alwaysOn, autopilotAlwaysOn, view, views, missing, version:() => version };
}

module.exports = { createSkills, cleanKeywords, cleanStage, cleanKinds, BUILT_IN, STAGES, WORK_KINDS };
