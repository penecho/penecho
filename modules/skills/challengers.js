"use strict";
// Challengers: saved briefs that check a finished Work once in a fresh conversation,
// ideally with an independent high-quality AI from a different model family than the builder, and hand
// real findings back to the Work's agent to self-fix before the person sees the result.
// Stored in challengers.json in PenEcho's state folder, like Schedules and Skills.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const F = require("../projects/format.js");
const Memory = require("../projects/memory.js");

const NAME_MAX = 60, BRIEF_MAX = 8000, MOST = 120, FINDINGS_MOST = 5, FINDINGS_BYTES = 16 * 1024, REQUEST_CHARS = 6000, KEYWORDS_MOST = 30, KEYWORD_MAX = 40;
const STAGES = ["idea", "plan", "make", "check", "finish", "changes"];
const WORK_KINDS = ["code", "design", "slides", "research", "data", "docs", "learn", "any"];

function failure(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }
const tidy = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ").trim().slice(0, BRIEF_MAX);
const shortLine = (text, max = 260) => String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const hashText = text => crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 16);

function cleanStage(value, fallback = "check") {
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

// 28 built-in Challengers across all 6 lifecycle stages (Idea, Plan, Make, Check, Finish, Changes).
// Each fires on a narrow trigger so Autopilot catches real issues without noise.
const BUILT_IN = [
  // ---- IDEA ----
  {
    id:"devils-advocate", name:"Devil's advocate", stage:"idea", sub:"", kinds:["code", "research", "slides", "any"], auto:true,
    applies:"When starting a large feature, strategy, or open-ended decision — never on small fixes.",
    trigger:{ scope:["heavy"], excludePlaybooks:["fix"] },
    practice:"catches flawed premises before build",
    example:"Flagged that requiring upfront deposits for casual bookings would hurt conversion; v1 shipped friction-free.",
    keywords:["idea", "strategy", "architecture", "decision", "proposal", "rfc", "tradeoff", "plan", "方案", "架构", "决策", "可行性"],
    brief:[
      "Challenge the biggest unspoken assumption in this idea or plan before implementation begins.",
      "Name at most 3 concrete failure modes, hidden constraints, or simpler alternatives grounded in the actual project.",
      "Never invent hypotheticals detached from the user's goal or files. If the premise is sound, reply nothing to fix.",
    ].join("\n"),
  },

  // ---- PLAN ----
  {
    id:"plan-review", name:"Plan review", stage:"plan", sub:"", kinds:["code", "slides", "docs", "learn"], auto:true,
    applies:"When a plan has 3 or more steps, or splits work across Subtasks.",
    trigger:{ stages:["plan", "outline", "map"] },
    practice:"maps every requirement to a check",
    example:"Spotted missing server-side date validation in the plan before any code was written.",
    keywords:["plan", "roadmap", "spec", "steps", "outline", "milestone", "blueprint", "计划", "规划", "方案", "步骤"],
    brief:[
      "Verify that every explicit user requirement maps to a concrete step and an observable Done-when check.",
      "Catch missing dependencies, conflicting file ownership between parallel parts, or unstated failure/edge states.",
      "Report only concrete gaps in the plan that would cause rework during build or fail the final acceptance check.",
    ].join("\n"),
  },
  {
    id:"simpler-way", name:"Simpler way", stage:"plan", sub:"", kinds:["code", "design"], auto:true, aliases:["simpler"],
    applies:"When a plan or change introduces a new dependency, service, storage table, setting, or abstraction.",
    trigger:{ stages:["plan"], diff:["schema"] },
    practice:"cuts unnecessary complexity early",
    example:"Replaced a proposed background queue worker with a direct API call — 300+ fewer lines and zero extra infra.",
    keywords:["simplify", "simpler", "refactor", "architecture", "dependency", "abstraction", "overengineered", "简化", "重构", "架构"],
    brief:[
      "Ask whether this plan or implementation could be materially simpler while still meeting every Done-when requirement.",
      "- Flag new dependencies, services, tables, settings, or abstractions used only once when an existing mechanism already fits.",
      "- Flag logic duplicated from elsewhere in the project, or steps/options the user never asked for.",
      "For each finding, name what to remove or reuse and confirm nothing required is lost.",
    ].join("\n"),
  },

  // ---- MAKE · Screens ----
  {
    id:"screen-walkthrough", name:"Screen walkthrough", stage:"make", sub:"Screens", kinds:["design", "code"], auto:true,
    applies:"When the work builds or changes interactive pages, screens, dialogs, or layouts.",
    trigger:{ out:["ui"] },
    practice:"catches 375px clips & dead flows",
    example:"Opened narrow 375px phone view, caught the 2nd calendar month overflowing off-screen, and sent it back to auto-fix.",
    keywords:["ui", "ux", "page", "screen", "button", "modal", "dialog", "layout", "mobile", "responsive", "landing page", "login page", "prototype", "界面", "页面", "交互", "弹窗", "布局", "移动端"],
    brief:[
      "Walk through the changed screens from the user's starting state to the outcome they need.",
      "Open the rendered page at desktop (1440px) and phone (375px) widths whenever possible. Click through the primary interactive flow and test empty, loading, and error states.",
      "Report dead ends, hidden or covered controls, horizontal overflow, clipped text, or misleading labels. Give the exact screen, viewport, step, and state.",
    ].join("\n"),
  },
  {
    id:"ui-design", name:"UI design", stage:"make", sub:"Screens", kinds:["design", "code"], auto:true,
    applies:"When the work creates or edits screens, HTML emails, prototypes, or UI components.",
    trigger:{ out:["ui"] },
    practice:"catches alignment, overlap & leftovers",
    example:"Caught duplicate headings and dark-mode contrast hiding the dark logo mark inside an email template.",
    keywords:["design", "visual", "alignment", "spacing", "contrast", "dark mode", "typography", "css", "style", "email", "界面设计", "视觉", "对齐", "暗黑模式", "排版"],
    brief:[
      "Check the rendered screens this work made or changed for objective UI craft and evidence defects (open them and look; never judge from code alone; leave personal taste alone).",
      "Style precedence: respect the request in <job-request>, any UI template preset chosen or declared in the Run result, and the existing product's visual language. Aesthetic resemblance alone is never a finding.",
      "- Alignment & spacing: edges, baselines, and columns that almost line up; uneven padding between sibling controls.",
      "- Clarity, hierarchy & honesty: repeated/truncated labels, typos, competing primary actions, opening hype/greeting copy that hides what the product does, comparative KPI figures without a label, period or next step, or unsupported endorsements, user counts, logos, quotes, benchmarks and live-looking figures presented as real (clearly framed sample data and illustrative mockup tier/menu prices are allowed; say \"source unverified\" when provenance cannot be confirmed).",
      "- States, typography & contrast: unreadable light/dark contrast, broken hover/focus/disabled states, placeholder/debug leftovers, faux-italic CJK text, missing tabular-nums on aligned figures, or decorative patterns that visibly obscure the product or task. Tag mild copy or aesthetic suggestions `[note]` at most.",
    ].join("\n"),
  },
  {
    id:"accessibility-check", name:"Accessibility check", stage:"make", sub:"Screens", kinds:["design", "code"], auto:true,
    applies:"When changed UI adds forms, dialogs, menus, tabs, or custom interactive controls.",
    trigger:{ out:["ui"] },
    practice:"catches keyboard & focus barriers",
    example:"Caught a modal dialog that trapped keyboard focus behind the backdrop and lacked an accessible close label.",
    keywords:["accessibility", "a11y", "keyboard", "screen reader", "aria", "contrast", "focus", "wcag", "无障碍", "键盘导航", "对比度"],
    brief:[
      "Check whether the changed interface can be read and operated with a keyboard and assistive technology.",
      "Follow the primary flow with Tab/Enter/Escape. Inspect focus order and visibility, accessible names and roles, dialog focus handling, error announcements, reflow, and contrast.",
      "For each verified barrier, name the affected control, interaction, and impact. Flag untested modes separately.",
    ].join("\n"),
  },
  {
    id:"matches-drawing", name:"Matches the drawing", stage:"make", sub:"Screens", kinds:["design", "slides", "any"], auto:true,
    applies:"When the request includes a Canvas sketch, annotated screenshot, or visual reference.",
    trigger:{ canvas:true },
    practice:"ensures every sketch mark is fulfilled",
    example:"Caught two red markup callouts on the Canvas sketch that had been missed in the implementation.",
    keywords:["canvas", "drawing", "sketch", "markup", "screenshot", "wireframe", "annotated", "画布", "草图", "标注", "截图"],
    brief:[
      "Compare the finished result point-by-point against the user's Canvas drawing, marked screenshot, or visual reference.",
      "Check every annotation, arrow, crossed-out region, moved control, and label change on the image.",
      "Report any markup item that was missed, reversed, or only partially applied, naming its position on the drawing.",
    ].join("\n"),
  },

  // ---- MAKE · Code ----
  {
    id:"code-correctness", name:"Code correctness", stage:"make", sub:"Code", kinds:["code"], auto:true,
    applies:"When the work edits source code, server routes, or state logic.",
    trigger:{ out:["code"] },
    practice:"catches edge bugs & hollow tests",
    example:"Caught that the API accepted dates past 60 days even though the UI date picker disabled them.",
    keywords:["code", "logic", "edge case", "async", "race", "null", "error handling", "test", "api", "代码", "边界条件", "逻辑", "并发"],
    brief:[
      "Inspect the diff and run the relevant tests to find real defects in the changed code.",
      "- Edge inputs: empty, null, duplicate, out-of-order, oversized, concurrent, or boundary values.",
      "- Failure paths: swallowed errors, missing cleanup, unhandled rejections, partial writes.",
      "- Hollow tests: tests that cannot fail, mock away what they claim to verify, or miss a claimed behavior.",
      "Leave naming and style alone unless they hide a real defect.",
    ].join("\n"),
  },
  {
    id:"security", name:"Security check", stage:"make", sub:"Code", kinds:["code"], auto:true, aliases:["Security and privacy"],
    applies:"When code touches input parsing, permissions, file paths, HTML output, auth, secrets, or new network/package calls.",
    trigger:{ diff:["auth"] },
    practice:"catches injection, path & auth flaws",
    example:"Caught unsanitized filename interpolation in a download route that allowed path traversal.",
    keywords:["security", "auth", "xss", "csrf", "injection", "sql", "path traversal", "permission", "token", "secret", "sandbox", "安全", "漏洞", "鉴权", "注入", "权限"],
    brief:[
      "Check the changed code for realistic ways it can be misused or bypassed.",
      "- Untrusted input: XSS/unsafe HTML, command/SQL injection, path traversal escaping the intended root.",
      "- Access control: missing auth/ownership checks, privilege escalation, unsafe defaults.",
      "- Secrets & supply chain: hardcoded tokens/keys, unexpected network calls, unrequested dependencies.",
      "For each verified issue, state the concrete exploit path and the smallest safe fix.",
    ].join("\n"),
  },

  // ---- MAKE · Writing ----
  {
    id:"document-proofread", name:"Document proofread", stage:"make", sub:"Writing", kinds:["docs", "learn"], auto:true, aliases:["writing"],
    applies:"When the work produces a user-facing document, guide, README, email, or article (~300+ words).",
    trigger:{ out:["doc"] },
    practice:"tightens clarity for cold readers",
    example:"Found contradictory onboarding steps and an undefined internal acronym in the first paragraph.",
    keywords:["doc", "document", "draft", "readme", "guide", "email", "article", "blog", "proofread", "wording", "copy", "文档", "校对", "润色", "文章", "邮件"],
    brief:[
      "Read the delivered document cold as its intended reader who has not seen the conversation.",
      "Check whether the main point, decisions, and next steps appear early. Flag ambiguous instructions, unexplained jargon, contradictions, broken links/cross-references, filler, and placeholders.",
      "Point to the exact passage and give the shorter or clearer replacement wording.",
    ].join("\n"),
  },

  // ---- MAKE · Slides ----
  {
    id:"story-check", name:"Story check", stage:"make", sub:"Slides", kinds:["slides"], auto:true,
    applies:"When a slide outline or presentation draft is created, before final visual polish.",
    trigger:{ out:["deck"], stages:["outline", "slides"] },
    practice:"puts the main ask upfront",
    example:"Moved the €40,000 loan ask and 3-year payback from Slide 9 up to Slide 2 for a bank loan audience.",
    keywords:["story", "narrative", "outline", "pitch", "deck", "presentation", "keynote", "audience", "故事线", "大纲", "演讲", "汇报"],
    brief:[
      "Read the slide outline or deck as the target audience with limited time.",
      "- Does the core recommendation or ask appear early instead of being buried at the end?",
      "- Does every slide advance one clear point backed by evidence, with no filler or repeated claims?",
      "Suggest concrete slide reorders, merges, or cuts before layout work continues.",
    ].join("\n"),
  },
  {
    id:"slides-design", name:"Slides design", stage:"make", sub:"Slides", kinds:["slides"], auto:true,
    applies:"When the work renders presentation slides.",
    trigger:{ out:["deck"] },
    practice:"enforces 16:9 visual & editorial rules",
    example:"Caught an unreadable 11pt financial table on Slide 6 and split it into two clean 16pt tables.",
    keywords:["slide", "slides", "deck", "ppt", "pptx", "presentation", "keynote", "pitch", "investor", "幻灯片", "演示文稿"],
    brief:[
      "Check the slides this work made against these five rules. Open the deck, or its rendered pictures, and look at every slide.",
      "1. Hierarchy, not cards. No side accent bars, decorative rounded containers, repeated card grids or floating shadows. The layout is open: spacing groups, alignment relates, type size and weight rank, dividers only where needed. The core message comes first, then explanation and evidence: the modules are not all equally loud.",
      "2. Every visual element carries information. No meaningless gradients, glows, glass effects, geometric decoration, pill tags or mechanical icons. Each element shows evidence, explains a relation, helps recognition, expresses a quantity or marks a difference; what can go without hurting understanding goes. Data gets a chart, a flow, a relation diagram or a real picture. Where no fitting material exists, plain text layout is right: nothing is decorated to fill the page.",
      "3. Editorial layout, no formalism. One page margin, column grid and set of alignment lines for the whole deck. The composition follows the content and may be asymmetric. Title, body and caption keep a stable, clear hierarchy. Long text is left-aligned; nothing is centred or split into equal parts mechanically. Density and proportion create the tension, white space serves emphasis and grouping. No fake design from oversized titles, tiny body text or large empty areas.",
      "4. One visual system, not one look per slide. One main colour, one accent colour and neutrals; at most two font families; a fixed size, weight and line height for title, body and caption. The accent is only for key conclusions, data and differences. The same information role has the same style on every slide, and a colour or line means the same thing throughout. Chart categories may add colours, with a fixed mapping and labels.",
      "5. Narrative task first, layout second. Each slide has one core task and information relation, and its layout follows from it: a comparison shows the difference, a trend the change, a process the order, an argument maps claim to evidence. No forced three points, no repeated \"title + subtitle + three cards + summary\". Rhythm comes from focus, explanation and evidence slides of different density; the same structure reuses the same layout. Every slide has a clear focus and reading order. Data is never invented, and a key qualifier never dropped, to fit a layout.",
      "Also report text that overflows, overlaps or is too small to read (<14pt).",
    ].join("\n"),
  },

  // ---- MAKE · Facts ----
  // Fact checkers for reports, papers, finance, and anything a reader will rely on. Each checks one kind of fact,
  // so a finance memo gets Financial figures + Numbers tie out, a paper gets Citation check + Claim strength.
  {
    id:"source-verification", name:"Source verification", stage:"make", sub:"Facts", kinds:["research", "data", "slides", "docs"], auto:true, aliases:["facts", "Facts and numbers"],
    applies:"When the result states facts a reader will rely on: statistics, dates, quotes, prices, named studies, or linked claims.",
    trigger:{ out:["deck", "doc", "sheet"], playbooks:["research", "data", "slides"], facts:["figures"] },
    practice:"opens each source & checks it says it",
    example:"Opened all 6 cited links: the market-size figure came from a 2019 blog, not the IDC report named, and one link was dead. Both were replaced with the current IDC release.",
    keywords:["source", "sources", "cite", "citation", "fact", "facts", "fact-check", "verify", "claim", "quote", "statistics", "evidence", "report", "research", "benchmark", "来源", "出处", "引用", "核实", "核查", "事实", "数据来源", "调研"],
    brief:[
      "Check that every material claim traces to a real source that actually says it.",
      "- Start with the claims the conclusion, summary, or headline numbers depend on.",
      "- Open each cited link or file. Confirm it loads and that the passage states the claim with the same number, scope, date, and direction, not just the same topic. Quotes must be word for word and attributed to the right person.",
      "- Flag material claims with no source, a secondary source where the primary one is available (official statistics, a filing, the original study, the vendor's own page), and figures that a newer release has replaced.",
      "- When a source is missing or dead, search for the original and say what you found.",
      "Report each problem as: the claim, the source given, what that source actually says (or that it could not be found), and the fix.",
    ].join("\n"),
  },
  {
    id:"numbers-tie-out", name:"Numbers tie out", stage:"make", sub:"Facts", kinds:["data", "research", "slides", "docs"], auto:true,
    applies:"When a report, memo, deck, or model states figures: totals, shares, growth rates, averages, or comparisons.",
    trigger:{ out:["sheet", "chart"], playbooks:["data"], facts:["finance", "figures"] },
    practice:"recomputes every figure with code",
    example:"Recomputed a board memo with a script: the segments summed to $41.2M, not the $42.0M total, '3x growth' was 2.4x, and a Q3 figure was labelled as the full year.",
    keywords:["numbers", "figures", "totals", "percent", "percentage", "growth", "cagr", "math", "calculation", "consistent", "tie out", "reconcile", "rounding", "units", "数字", "合计", "百分比", "增长率", "计算", "核对", "一致", "单位"],
    brief:[
      "Recompute the figures this work states and check that they agree with their inputs and with each other. Do the arithmetic with code, not by eye.",
      "- Totals add up across rows and columns, parts sum to the whole, and shares come to about 100%.",
      "- Derived figures use the right formula and inputs: growth and CAGR (with the periods stated), mean versus median, margins, per-unit values, and percent change versus percentage points.",
      "- The same figure is identical everywhere it appears: summary, body, tables, charts, slides, and notes.",
      "- Units, currency, scale (thousands or millions), and period (fiscal or calendar year, quarter, year to date, trailing 12 months) are stated and consistent.",
      "- Words match the numbers: 'doubled', 'most', 'majority', 'record high'. Rounding is consistent and never changes a conclusion.",
      "Report each mismatch with where it appears, the stated value, the recomputed value, and how you computed it.",
    ].join("\n"),
  },
  {
    id:"citation-check", name:"Citation check", stage:"make", sub:"Facts", kinds:["research", "docs", "learn"], auto:true,
    applies:"When the work cites academic papers or has a reference list: papers, literature reviews, theses, grant proposals, white papers.",
    trigger:{ facts:["paper"] },
    practice:"resolves every reference & reads the claim",
    example:"Resolved all 32 references: 2 did not exist, 1 was retracted in 2023, and a '40% reduction' came from the paper's mouse study, not its human trial.",
    keywords:["paper", "papers", "citation", "citations", "references", "reference list", "bibliography", "doi", "arxiv", "pubmed", "journal", "literature review", "thesis", "academic", "retracted", "论文", "文献", "参考文献", "文献综述", "引文", "学术", "期刊", "撤稿"],
    brief:[
      "Check that every reference is real, correctly described, and supports the sentence that cites it.",
      "- Look each one up by DOI (doi.org or the Crossref API), arXiv, PubMed, or the publisher's page. A reference that no index or publisher knows is a [blocker]: it is probably invented.",
      "- Compare authors, year, title, venue, volume, and pages with the record. Check for retractions, corrections, and expressions of concern (publisher page, Crossref update notices, Retraction Watch).",
      "- For the claims the argument leans on, read the abstract or the relevant section: same finding, direction, population, method, and size of effect? Flag a review cited as if it were the original study, and a preprint presented as peer reviewed.",
      "- In-text citations and the reference list match one to one and follow the requested style.",
      "Report the citation, what the record or paper actually shows, and the fix: corrected details, a real source that supports the sentence, or a softer sentence.",
    ].join("\n"),
  },
  {
    id:"financial-figures", name:"Financial figures", stage:"make", sub:"Facts", kinds:["data", "research", "slides", "docs"], auto:true,
    applies:"When the work reports company financials, market data, valuations, or investment analysis.",
    trigger:{ facts:["finance"] },
    practice:"matches filings, periods & definitions",
    example:"Checked an earnings summary against the 10-Q: revenue matched, but the 18% operating margin was the adjusted figure and EPS was basic, not diluted.",
    keywords:["finance", "financial", "earnings", "revenue", "profit", "margin", "ebitda", "eps", "valuation", "dcf", "10-k", "10-q", "annual report", "filing", "gaap", "ifrs", "market cap", "stock", "investment", "财报", "财务", "营收", "利润", "估值", "年报", "季报", "市值", "投资", "研报"],
    brief:[
      "Check financial figures against their primary source and the definitions finance readers assume.",
      "- Trace reported figures to the primary document: annual or quarterly report, filing (10-K, 10-Q, 20-F), exchange announcement, or central bank or statistics office release. Check the period, the line item, and whether the figure was later restated.",
      "- Labels are right: fiscal or calendar year; quarter, year to date, or trailing 12 months; GAAP or IFRS versus adjusted; basic versus diluted; reported versus constant currency.",
      "- Ratios and multiples follow a stated definition and use matching periods: P/E on trailing or forward earnings, enterprise value with net debt, margins on the same period's revenue.",
      "- Currency conversions name the rate and its date. Prices, market caps, and yields carry an as-of date.",
      "- Forecasts, guidance, and analyst estimates are labelled as such with source and date, never presented as reported results. No comparison mixes periods, currencies, or accounting bases.",
      "Report the figure, where it appears, what the primary source says (document and page or table), and the fix.",
    ].join("\n"),
  },
  {
    id:"claim-strength", name:"Claim strength", stage:"make", sub:"Facts", kinds:["research", "docs", "slides", "data"], auto:true,
    applies:"When a paper, report, or research result draws conclusions from data or studies: causes, effects, trends, or recommendations.",
    trigger:{ facts:["paper"], playbooks:["research"] },
    practice:"keeps claims within the evidence",
    example:"Caught 'remote work raises productivity 13%' generalised from one call-centre trial; the summary now names the setting and the sample.",
    keywords:["claim", "claims", "conclusion", "evidence", "causation", "correlation", "statistics", "significance", "p-value", "sample size", "overclaim", "study", "findings", "结论", "证据", "因果", "相关性", "显著性", "样本", "夸大", "研究发现"],
    brief:[
      "Check that each conclusion is no stronger than the evidence behind it.",
      "- A cause claimed from a correlation or a before-and-after comparison; a trend from two points or a chosen window; a general claim from a small, unrepresentative, or single-site sample.",
      "- Qualifiers lost between the source and the summary: 'in mice', 'in one region', 'may', 'up to', 'among users who'.",
      "- Relative change without the absolute (a '50% higher risk' that is 2 versus 3 in 10,000); statistical significance read as practical importance; a non-significant result read as 'no effect'.",
      "- Statistics that disagree: sample sizes, percentages that do not match their counts, confidence intervals that do not fit the estimate, numbers in the text that differ from the tables.",
      "- Limitations and uncertainty are stated where the reader makes the decision, not only in a footnote.",
      "Report the sentence, why the evidence does not support it as written, and a rewording the evidence does support.",
    ].join("\n"),
  },

  // ---- MAKE · Research ----
  {
    id:"counter-evidence", name:"Counter-evidence", stage:"make", sub:"Research", kinds:["research"], auto:true,
    applies:"When research recommends a specific option, vendor, or strategic conclusion.",
    trigger:{ playbooks:["research"] },
    practice:"surfaces disconfirming evidence",
    example:"Found a newer pricing change and a primary limitation in the recommended vendor's docs that reversed the ranking.",
    keywords:["compare", "comparison", "recommend", "versus", "vs", "tradeoff", "decision", "market", "competitor", "对比", "选型", "竞品", "论证"],
    brief:[
      "Look specifically for credible evidence, constraints, or counter-examples that challenge the conclusion this research reached.",
      "Check whether drawbacks, dissenting sources, or competing options were minimized or omitted.",
      "Report only concrete counter-evidence with its source and how it affects the recommendation.",
    ].join("\n"),
  },

  // ---- MAKE · Data ----
  {
    id:"spreadsheet-audit", name:"Spreadsheet audit", stage:"make", sub:"Data", kinds:["data"], auto:true,
    applies:"When the work builds or edits a workbook, spreadsheet, CSV, or financial model.",
    trigger:{ out:["sheet"] },
    practice:"catches broken formulas & ranges",
    example:"Caught a SUM range in row 42 that dropped the final 3 months and a hardcoded total overwriting a formula.",
    keywords:["spreadsheet", "excel", "xlsx", "csv", "formula", "financial", "financial model", "dcf", "forecast", "budget", "workbook", "表格", "公式", "财务", "财务模型", "汇总"],
    brief:[
      "Check whether the workbook calculates the intended results from its inputs. Recalculate in a copy; never trust cached values alone.",
      "- Trace key totals and ratios to their source cells and recompute representative values. Check formula errors, truncated ranges, hardcoded numbers where formulas belong, and blanks or zeros.",
      "- Check hidden rows, columns, and sheets; circular references; links to other files; sign conventions for costs and outflows; and units or currencies mixed in one column.",
      "- In financial models: assumptions sit in labelled input cells rather than inside formulas, every period uses the same formula, the balance sheet balances, and cash ties to the cash flow statement.",
      "Name each affected sheet and cell or range, with expected versus observed value or formula behavior.",
    ].join("\n"),
  },
  {
    id:"chart-accuracy", name:"Chart accuracy", stage:"make", sub:"Data", kinds:["data", "slides"], auto:true,
    applies:"When the work creates charts, plots, or analytics dashboards.",
    trigger:{ out:["chart"] },
    practice:"checks plotted values & fair axes",
    example:"Caught a truncated Y-axis that visually exaggerated a 4% revenue change into a 3x jump.",
    keywords:["chart", "charts", "graph", "dashboard", "plot", "metric", "kpi", "analytics", "visualization", "revenue", "图表", "看板", "折线图", "指标", "可视化"],
    brief:[
      "Check that charts and dashboards plot the exact source values and support fair visual comparisons.",
      "Verify selected plotted points against source data, units, time windows, aggregation, and filters. Check that baselines, axes, and legends do not distort comparisons and that missing data is visible.",
      "Name the chart and series where each mismatch appears and how it misleads the reader.",
    ].join("\n"),
  },

  // ---- MAKE · Learning ----
  {
    id:"learner-test", name:"Learner test", stage:"make", sub:"Learning", kinds:["learn"], auto:true,
    applies:"When the work creates a lesson, tutorial, interactive explainer, quiz, or flashcards.",
    trigger:{ out:["lesson"], playbooks:["learning"] },
    practice:"tests exercises as a first-time learner",
    example:"Caught unexplained jargon in Lesson 1 and a quiz question requiring a concept not taught until Lesson 3.",
    keywords:["learn", "lesson", "course", "tutorial", "quiz", "flashcard", "study", "exam", "学习", "课程", "教程", "测验", "闪卡"],
    brief:[
      "Work through the lesson and every practice question as a first-time learner with only the material provided.",
      "- Flag jargon or prerequisites used before they are introduced.",
      "- Attempt every exercise using only what was taught; flag ambiguous questions, wrong answer keys, or abrupt difficulty jumps.",
      "Name the lesson or question number and the concrete fix.",
    ].join("\n"),
  },

  // ---- CHECK ----
  {
    id:"acceptance-review", name:"Acceptance review", stage:"check", sub:"", kinds:["any"], auto:true, aliases:["request-check", "Request check"],
    applies:"Final gate of every Autopilot Task before marking Ready (skipped only on tiny verified fixes).",
    trigger:{ stages:["check", "final"] },
    practice:"verifies every Done-when item live",
    example:"Verified all 4 Done-when checks end-to-end on the running app and honestly listed what could not be tested.",
    keywords:["deliver", "deliverable", "requirements", "acceptance", "checklist", "end-to-end", "验收", "需求", "交付"],
    brief:[
      "Verify the completed work point-by-point against the user's original requirement and every Done-when item.",
      "Open and run the actual deliverable (not only reading the summary or unit tests). Check for anything missing, unusable, contradicted by evidence, or added outside scope.",
      "Quote the requirement or Done-when item for each gap. Always end with one honest line naming anything that could not be checked.",
    ].join("\n"),
  },
  {
    id:"every-language", name:"Every language", stage:"check", sub:"", kinds:["code", "design"], auto:true,
    applies:"When UI copy changes in a project that maintains locale or translation files.",
    trigger:{ diff:["strings"] },
    practice:"catches untranslated UI strings",
    example:"Found 6 new English button labels in quick-line.js that were missing from apps/web/canvas/locales/zh.js and i18n.js.",
    keywords:["i18n", "locale", "locales", "translation", "translate", "chinese", "language", "strings", "国际化", "多语言", "翻译", "中文"],
    brief:[
      "Check every user-visible label, heading, tooltip, placeholder, and error message added or changed by this work against the project's translation/locale files.",
      "Report missing translation keys, hardcoded strings that bypass the translation helper, or clipped layouts in longer/CJK languages.",
      "List the exact string and missing locale file for each gap.",
    ].join("\n"),
  },
  {
    id:"memory", name:"Project memory", stage:"check", sub:"", kinds:["any"], auto:true, dynamic:true,
    applies:"Automatically composed from the project's MEMORY.md rules when the project has memory entries.",
    practice:"enforces standing project rules & tool traps",
    example:"Caught a decorative left accent bar on a new panel that violated the project's standing UI rule.",
    keywords:["memory", "rules", "decisions", "facts", "conventions", "standing rules", "项目记忆", "规范", "约定"],
    brief:[
      "Verify that the completed work does not violate any standing project rules or known tool traps in MEMORY.md.",
      "At runtime, PenEcho composes the current MEMORY.md entries into this brief automatically (omitting this Challenger with 0 tokens when MEMORY.md is empty or disabled).",
    ].join("\n"),
  },

  // ---- FINISH ----
  {
    id:"ready-to-ship", name:"Ready to ship", stage:"finish", sub:"", kinds:["code"], auto:true,
    applies:"When preparing a release, deployment, packaging, or shipping a feature branch.",
    trigger:{ ask:["release", "ship", "deploy", "publish", "package", "上线", "发布", "部署", "打包"] },
    practice:"catches debug flags & broken builds",
    example:"Caught a stale bundled asset and a temporary debug console.log left in the production entrypoint.",
    keywords:["release", "ship", "deploy", "publish", "version", "changelog", "bundle", "build", "上线", "发布", "部署", "打包"],
    brief:[
      "Check whether the changed work is clean and safe to ship or deploy.",
      "- Look for debug logging, temporary feature switches, hardcoded localhost URLs, stale compiled bundles, missing migrations, or mismatched version numbers.",
      "- Confirm rollback safety and that build/check scripts succeed.",
    ].join("\n"),
  },
  {
    id:"handover-check", name:"Handover check", stage:"finish", sub:"", kinds:["any"], auto:true,
    applies:"When a multi-step Task (3+ Runs) finishes, pauses, or hands off to another agent.",
    trigger:{ multiWork:true },
    practice:"keeps the Task Brief accurate & short",
    example:"Spotted that the Task Brief still referenced an old file path removed during Build and tightened it under 400 tokens.",
    keywords:["handover", "handoff", "brief", "summary", "context", "next agent", "交接", "摘要", "上下文"],
    brief:[
      "Check the Task's Brief against the actual files and final state of the work so any future AI can pick up cleanly without replaying chat history.",
      "- Verify Goal, Done-when status, key decisions, file paths, and open Left items are accurate and concise (aim <= 400 tokens).",
      "Report stale file paths, missing decisions, or bloated text that belongs in a Run file link instead.",
    ].join("\n"),
  },
  {
    id:"data-privacy", name:"Data privacy", stage:"finish", sub:"", kinds:["any"], auto:true,
    applies:"When personal data fields, exports, logs, or external share links are touched.",
    trigger:{ diff:["auth"], ask:["privacy", "pii", "export", "share", "gdpr", "隐私", "导出", "分享"] },
    practice:"blocks accidental PII & secret leaks",
    example:"Caught customer email addresses being written to a shared debug export and stripped them to anonymized IDs.",
    keywords:["privacy", "pii", "auth", "login", "token", "secret", "export", "log", "gdpr", "permission", "share", "隐私", "敏感数据", "导出", "日志"],
    brief:[
      "Check where personal or confidential data appears in the completed work.",
      "Review changed data flows and audience settings for screens, logs, exports, share links, and integrations. Verify only intended fields reach the intended audience.",
      "Use synthetic examples; report field type, location, and audience without quoting real private values.",
    ].join("\n"),
  },

  // ---- CHANGES ----
  {
    id:"upgrade-compatibility", name:"Upgrade compatibility", stage:"changes", sub:"", kinds:["code"], auto:true,
    applies:"When a change modifies saved file formats, settings schemas, migrations, or API shapes.",
    trigger:{ diff:["schema"] },
    practice:"protects existing user data & clients",
    example:"Caught that old challengers.json files without a stage field crashed the detail panel on upgrade.",
    keywords:["upgrade", "migrate", "migration", "compatibility", "legacy", "old version", "schema", "rollback", "升级", "迁移", "兼容", "旧配置", "旧版本", "回滚"],
    brief:[
      "Check how the change handles saved records, settings files, or API clients from earlier versions.",
      "Trace an older record through the new code path. Check defaults, repeat runs, partial upgrades, and rollback compatibility using fixtures or copies.",
      "Report the older data shape and the exact value, behavior, or access that would break.",
    ].join("\n"),
  },
  {
    id:"regression-review", name:"Regression review", stage:"changes", sub:"", kinds:["code", "design"], auto:true,
    applies:"On bug fixes, refactors, or follow-up changes to existing behavior.",
    trigger:{ diff:["existing"], playbooks:["fix"] },
    practice:"confirms adjacent flows stay intact",
    example:"Verified the footer phone fix did not shift mobile spacing or break clickable tel: links on adjacent pages.",
    keywords:["fix", "bug", "crash", "error", "refactor", "change", "api", "backend", "regression", "existing", "修复", "报错", "重构", "回归", "接口"],
    brief:[
      "Check whether a code or UI change breaks existing behavior that callers or users rely on.",
      "Trace changed branches from real callers across representative inputs, failure/retry paths, and nearby screens. Run focused checks in an isolated environment when available.",
      "Report a concrete regression case with input, expected behavior, observed behavior, and affected caller.",
    ].join("\n"),
  },
];

// Earlier shipped brief hashes so untouched saved built-ins auto-upgrade smoothly without overwriting user edits.
const PREVIOUS_BRIEFS = {
  "acceptance-review": new Set([hashText([
    "Check whether the completed Work delivers the outcomes and formats the user asked for.",
    "For each explicit outcome, open the deliverable or try its normal entry point. Check required inputs, constraints and promised outputs against the actual result.",
    "Report missing or unusable deliverables and completion claims contradicted by the evidence. Identify the request and the observed result for each finding. If a check could not be run, name the missing evidence.",
  ].join("\n"))]),
  "screen-walkthrough": new Set([hashText([
    "Walk through the changed screens from the user's starting state to the outcome they need.",
    "Use the rendered page wherever possible. At normal and narrow widths, check how the user finds the next action, completes it and knows it worked. Try the relevant empty or error state with test data where available.",
    "Report misleading labels, hidden actions, dead ends, unnecessary steps or layout failures that get in the way. Give the screen, step and state. Limit findings from static images to what the images show.",
  ].join("\n"))]),
  "source-verification": new Set([hashText([
    "Check whether the sources support the claims a reader is expected to rely on.",
    "Open the cited source and trace each material claim, quote or figure back to the relevant passage or table. Check publisher, date, scope, units and attribution. Where sources disagree, check whether the result represents the disagreement faithfully.",
    "Report the exact claim and the relevant source evidence, including any missing citation or link that could not be opened.",
  ].join("\n"))]),
  "document-proofread": new Set([hashText([
    "Read the delivered document as someone in its intended audience who has only the document.",
    "Try to find its main point, decisions and next steps. Look for ambiguous instructions, undefined terms, contradictory sections, broken cross-references and placeholders. Inspect the rendered document where layout affects reading.",
    "Point to the passage or page and suggest a focused wording or layout fix.",
  ].join("\n"))]),
};
// Hashes of briefs PenEcho shipped before: 1.5.1 (saved on many computers and never upgraded until now) and the first 1.5.2 wording
// of the helpers refined since. An untouched saved copy holding one of these takes today's brief.
const SHIPPED_BRIEFS = {
  "acceptance-review":["ddbe069c96d47ef6"], "screen-walkthrough":["dddeb3137df44c4e"], "accessibility-check":["201188fdd051589a"],
  "slides-design":["692ed9963a65cf56"], "regression-review":["01a86048d48f32a5"], "upgrade-compatibility":["74ac01fdcf7d18fd"],
  "source-verification":["bd7784b7dababa2e", "97e16b91b2c2c8d7"], "spreadsheet-audit":["4cb09ab6263af4e4", "8a84806073885161"],
  "chart-accuracy":["465a2935e7bbc2ba"], "document-proofread":["3af4700a4c5f9e51"], "data-privacy":["1599b3d1826c58dc"],
  "ui-design":["c1e8ca647dd7facf"],
};
for (const [id, hashes] of Object.entries(SHIPPED_BRIEFS)) PREVIOUS_BRIEFS[id] = new Set([...(PREVIOUS_BRIEFS[id] || []), ...hashes]);
// Earlier shipped values of other fields. A saved copy still holding one takes today's value, so a refined built-in
// neither keeps its old wording nor shows as changed by the person; a value the person set stays.
const PREVIOUS_FIELDS = {
  "source-verification": {
    sub:["Research"],
    applies:["When the result cites numbers, percentages, dates, quotes, or project spreadsheets."],
    practice:["recomputes figures against source files"],
    example:["Recomputed revenue growth from sales.xlsx: found 17.6%, correcting the 18% printed on Slide 3."],
    keywords:[["research", "cite", "citation", "source", "sources", "fact", "benchmark", "report", "competitor", "numbers", "调研", "来源", "引用", "核实", "数据"]],
  },
  "spreadsheet-audit": {
    applies:["When the work builds or edits a workbook, spreadsheet, or CSV financial model."],
    keywords:[["spreadsheet", "excel", "xlsx", "csv", "formula", "financial", "budget", "workbook", "表格", "公式", "财务", "汇总"]],
  },
  "document-proofread": { keywords:[["doc", "document", "draft", "readme", "guide", "email", "article", "blog", "proofread", "wording", "文档", "校对", "润色", "文章", "邮件"]] },
  "data-privacy": { keywords:[["privacy", "pii", "auth", "login", "token", "secret", "export", "log", "gdpr", "security", "permission", "隐私", "敏感数据", "权限", "安全", "登录"]] },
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

// Retired aliases kept only if historical Asks reference a removed name not mapped via `aliases`.
const RETIRED = [];

// Read the Challenger's final verdict line. Supports:
// - `Challenge: nothing to fix`
// - `Challenge: not applicable`
// - `Challenge: N to fix (B blocking)`
// - `Challenge: N to fix`
function verdictOf(text) {
  const tail = String(text || "").trim().split("\n").slice(-14).join("\n");
  if (/^\W*Challenge:\s*not\s+applicable\W*$/im.test(tail)) return { clear:true, count:0, blocking:0, na:true };
  if (/^\W*Challenge:\s*nothing\s+to\s+fix\W*$/im.test(tail)) return { clear:true, count:0, blocking:0, na:false };
  const detailed = tail.match(/^\W*Challenge:\s*(\d+)\s+to\s+fix\s*\((\d+)\s+blocking\)\W*$/im);
  if (detailed) {
    const count = Number(detailed[1]), blocking = Number(detailed[2]);
    return { clear:count === 0, count, blocking, na:false };
  }
  const n = tail.match(/^\W*Challenge:\s*(\d+)\s+to\s+fix\W*$/im);
  const count = n ? Number(n[1]) : null;
  // Also count explicit [blocker] / [fix] tags if present in the body.
  const body = String(text || "");
  const blockerTags = (body.match(/\[blocker\]/gi) || []).length;
  const fixTags = (body.match(/\[fix\]/gi) || []).length;
  const noteTags = (body.match(/\[note\]/gi) || []).length;
  if (count === 0) return { clear:true, count:0, blocking:0, na:false };
  // If every tagged finding is [note] (0 blockers and 0 fixes), do not force an extra fix round.
  if (noteTags > 0 && blockerTags === 0 && fixTags === 0) return { clear:true, count:0, blocking:0, notes:noteTags, na:false };
  return { clear:false, count, blocking:blockerTags || null, notes:noteTags, na:false };
}

function clipText(text, limit, more) {
  const value = String(text || "").trim();
  if (Buffer.byteLength(value) <= limit) return value;
  let out = "", used = 0;
  for (const ch of value) { const n = Buffer.byteLength(ch); if (used + n > limit) break; out += ch; used += n; }
  return `${out}\n[Cut here: ${more}]`;
}

// What the Challenger's Run is told, after its request.
const runLabelOf = raw => String(raw || "the Run").replace(/^Work(?=$|\s+\d+$)/, "Run");
function briefSays({ challengers = [], work = "the Run", workFile = "", request = "", subLines = [], lineFile = "", recheck = false } = {}) {
  const many = challengers.length > 1;
  const label = runLabelOf(work);
  return [
    recheck
      ? `You are this Task's Challenger (re-check): confirm whether the blocking findings from the previous check on ${label} are now resolved. Do not invent new issues beyond the blockers and Done-when checks.`
      : `You are this Task's Challenger: an independent second pair of eyes that steps in once, now that ${label} is done. You did not do that work and you are not here to redo it. Find what is wrong with it, by the brief${many ? "s" : ""} below, so its agent can self-fix before the person sees it.`,
    request ? `What the person asked for in this job:\n<job-request>\n${clipText(request, REQUEST_CHARS * 2, `the Task record has all of it: ${lineFile}`)}\n</job-request>` : "",
    [`What was done: ${workFile ? `${label}'s result is in ${workFile}.` : `see ${label} in the Task record.`} Look at the real thing (the files, rendered page, slides, or diff), not only at what the result claims.`,
      subLines.length ? `Parts of it were done on Subtasks; each one's Task file names its Runs:\n${subLines.map(s => `- ${s}`).join("\n")}` : ""].filter(Boolean).join("\n"),
    ...challengers.map(c => `<challenger name="${c.name}"${c.applies ? ` applies="${c.applies.replace(/"/g, "'")}"` : ""}>\n${c.brief}\n</challenger>`),
    ["Rules:",
      "- Change nothing: no edits to project files, no commits, no drawing. You read, open, run, and look.",
      "- Applies when: if the work does not actually fit the brief(s) above, reply only with a one-line summary and `Challenge: not applicable`.",
      "- Report only real issues you verified yourself that fall within what was asked. No praise, no matters of taste beyond the brief.",
      `- Up to ${FINDINGS_MOST} findings${many ? " in all" : ""}, the most serious first. Report fewer when you find fewer, and none when the work is right.`,
      "- Tag every finding with one severity: `[blocker]` (breaks a requirement, Done-when item, or safety), `[fix]` (real defect worth fixing now), or `[note]` (minor follow-up for Brief Left; does not trigger rework).",
      "- For each finding: where it is (project-relative file, page, slide, line), what is wrong, and the concrete fix. One or two lines each.",
      many ? "- Say which Challenger each finding belongs to." : "",
      "- Always include one honest `Not checked:` line for anything you could not open or run, instead of guessing.",
      "- Do not ask the person anything. Answer in the language of the request.",
      "- Start your reply with one plain sentence summing up what you found, for someone who has not seen the work (no links, paths, or numbering).",
      "- End with one last line in English: `Challenge: nothing to fix`, `Challenge: not applicable`, or `Challenge: N to fix (B blocking)` (where N is the count of `[blocker]` + `[fix]` findings, and B is the count of `[blocker]` findings).",
    ].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
}

// What the Work that self-fixes the findings is told.
function feedbackSays({ names = [], work = "your work", findings = "", findingsFile = "" } = {}) {
  return [
    `PenEcho had an independent Challenger${names.length ? ` (${names.join(", ")})` : ""} check ${runLabelOf(work)} before delivering to the person. What it found${findingsFile ? `, from ${findingsFile}` : ""}:`,
    `<challenger-findings>\n${clipText(findings, FINDINGS_BYTES, `open ${findingsFile || "the Challenger's Run"} for the rest`)}\n</challenger-findings>`,
    ["Check each `[blocker]` and `[fix]` point against the real work and the original request (leave `[note]` items for Left unless trivial):",
      "- Fix every valid issue within what was asked.",
      "- If you decline a point, say why in one concise line (declining is final unless it breaks a Done-when check).",
      "- Do not start over, and add nothing outside what was asked.",
      "- Verify what you changed.",
      "End with the updated result written as the only result the person reads, followed by two short lists: what you fixed, and what you left and why."].join("\n"),
  ].join("\n\n");
}

const SHARED_SO_DIR = path.join(__dirname, "../workflows/library/_shared/second-opinions");

function parseChallengerMd(raw, expectedId = "") {
  const { front, body } = F.splitFront(String(raw ?? "").replace(/\r\n?/g, "\n"));
  const id = String(front.id || expectedId || "").trim();
  const name = F.challengerName(front.name || id);
  const brief = tidy(body);
  if (!id || !name || !brief) return null;
  return {
    id,
    name,
    brief,
    ...(front.stage ? { stage:cleanStage(front.stage, "check") } : {}),
    ...(front.sub !== undefined ? { sub:shortLine(front.sub, 40) } : {}),
    ...(front.kinds ? { kinds:cleanKinds(front.kinds) } : {}),
    ...(front.keywords !== undefined ? { keywords:cleanKeywords(front.keywords) } : {}),
    ...(front.applies !== undefined ? { applies:shortLine(front.applies, 260) } : front.description ? { applies:shortLine(front.description, 260) } : {}),
    ...(front.practice !== undefined ? { practice:shortLine(front.practice, 160) } : {}),
    ...(front.example !== undefined ? { example:shortLine(front.example, 320) } : {}),
    ...(front.auto !== undefined ? { auto:!/^(?:no|false)$/i.test(String(front.auto).trim()) } : {}),
    ...(front["run by"] !== undefined ? { runBy:String(front["run by"]).trim().slice(0, 200) } : {}),
  };
}

function writeChallengerMd(dir, c) {
  const cleanId = String(c.id || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (!dir || !cleanId) return;
  const lines = ["---", `id: ${cleanId}`, `name: ${String(c.name || cleanId).replace(/\r?\n/g, " ").trim()}`];
  if (c.stage) lines.push(`stage: ${c.stage}`);
  if (Array.isArray(c.kinds) && c.kinds.length) lines.push(`kinds: ${c.kinds.join(", ")}`);
  if (Array.isArray(c.keywords) && c.keywords.length) lines.push(`keywords: ${c.keywords.join(", ")}`);
  if (c.applies) lines.push(`applies: ${String(c.applies).replace(/\r?\n/g, " ").trim()}`);
  if (c.runBy) lines.push(`run by: ${String(c.runBy).replace(/\r?\n/g, " ").trim()}`);
  if (c.auto === false) lines.push("auto: no");
  lines.push("---", "", String(c.brief || "").trim(), "");
  try {
    fs.mkdirSync(dir, { recursive:true });
    const file = path.join(dir, `${cleanId}.md`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, lines.join("\n"), "utf8");
    fs.renameSync(tmp, file);
  } catch { /* Best effort. */ }
}

function removeChallengerMd(dir, id) {
  const cleanId = String(id || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (!dir || !cleanId) return;
  try { fs.unlinkSync(path.join(dir, `${cleanId}.md`)); } catch { /* Not present. */ }
}

function loadShippedChallengers() {
  const merged = BUILT_IN.map(b => ({ ...b, aliases:[...(b.aliases || [])], kinds:[...(b.kinds || ["any"])], keywords:[...(b.keywords || [])] }));
  let entries = [];
  try { entries = fs.readdirSync(SHARED_SO_DIR, { withFileTypes:true }); } catch { entries = []; }
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
    const expectedId = ent.name.slice(0, -3);
    let raw;
    try { raw = fs.readFileSync(path.join(SHARED_SO_DIR, ent.name), "utf8"); } catch { continue; }
    const parsed = parseChallengerMd(raw, expectedId);
    if (!parsed) continue;
    const hit = merged.find(b => b.id === parsed.id) || merged.find(b => b.name.toLowerCase() === parsed.name.toLowerCase());
    if (hit) {
      hit.name = parsed.name;
      hit.brief = parsed.brief;
      if (parsed.applies && !hit.applies) hit.applies = parsed.applies;
      if (parsed.id !== hit.id && !hit.aliases.includes(parsed.id)) hit.aliases.push(parsed.id);
    } else {
      merged.push({
        id:parsed.id,
        name:parsed.name,
        brief:parsed.brief,
        stage:parsed.stage || "check",
        sub:parsed.sub || "",
        kinds:parsed.kinds || ["any"],
        auto:parsed.auto !== false,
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

function readProjectMemoryText(project, store = null) {
  if (!project || typeof project !== "object") return "";
  try {
    if (store && typeof store.readText === "function") {
      if (typeof store.exists === "function" && !store.exists(project, "MEMORY.md")) return "";
      const read = store.readText(project, "MEMORY.md");
      return typeof read === "string" ? read : String(read?.text || "");
    }
    if (project.docsPath) {
      const memFile = path.join(project.docsPath, "MEMORY.md");
      if (fs.existsSync(memFile)) return fs.readFileSync(memFile, "utf8");
    }
  } catch {
    return "";
  }
  return "";
}

// Dynamically composes the built-in "memory" Challenger fresh from project/MEMORY.md on every call.
function composeMemoryChallenger(project, { store = null, maxChars = 5500 } = {}) {
  if (!project || project.memory === false || project.projectMemory === false) return null;
  const md = readProjectMemoryText(project, store);
  const composed = Memory.composeMemoryRules(md, { includeFacts:true, maxChars });

  if (!composed.count) return null;

  const parts = [
    "Check the completed work against these standing project rules and known tool traps. Flag only real, directly verified violations in the changed files or behavior; if none are violated, reply nothing to fix.",
    `Project rules (${composed.count}${composed.truncated ? ", truncated" : ""}):\n${composed.text}`,
  ];

  const baseMeta = BUILT_IN.find(b => b.id === "memory");
  return {
    id:"memory",
    name:baseMeta?.name || "Project memory",
    stage:"check",
    sub:"",
    kinds:["any"],
    auto:true,
    dynamic:true,
    applies:baseMeta?.applies || "Automatically composed from the project's MEMORY.md rules when the project has memory entries.",
    rulesCount:composed.count,
    decisionsCount:composed.decisionsCount,
    factsCount:composed.factsCount,
    truncated:composed.truncated,
    brief:parts.join("\n\n"),
  };
}

// `virtual` gives Challengers that are made when they run and are never listed or saved, such as the Personal agent's
// "Your taste" check (personal.js), whose brief is the person's taste rules at that moment.
function createChallengers({ directory, presets = () => [], virtual = () => [] } = {}) {
  const file = path.join(directory, "challengers.json");
  const mdDir = path.join(directory, "second-opinions");
  const SHIPPED = loadShippedChallengers();
  const virtuals = () => { try { return (virtual() || []).filter(v => v && v.id && v.name); } catch { return []; } };
  const virtualOf = wanted => { const low = String(wanted || "").trim().toLowerCase(); return low ? virtuals().find(v => v.id.toLowerCase() === low || v.name.toLowerCase() === low) || null : null; };
  let list = null, known = new Set(), version = 0;
  const builtIn = b => ({
    id:b.id, name:b.name, brief:b.brief,
    stage:b.stage || "check", sub:b.sub || "", kinds:[...(b.kinds || ["any"])],
    auto:b.auto !== false, ...(b.dynamic ? { dynamic:true } : {}), applies:b.applies || "",
    practice:b.practice || "", example:b.example || "",
    keywords:[...(b.keywords || [])], runBy:"", builtIn:b.id,
    runs:0, found:0, helped:0, falseAlarms:0, naStreak:0,
  });
  const save = () => {
    version += 1;
    try {
      fs.mkdirSync(directory, { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ challengers:list, known:[...known] }, null, 2));
      fs.renameSync(tmp, file);
    } catch { /* Kept in memory; written with the next change. */ }
  };

  const load = () => {
    if (list) return list;
    let read = null;
    try { read = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* None saved yet. */ }
    const byId = new Map(SHIPPED.map(b => [b.id, b]));
    let upgraded = false;
    list = Array.isArray(read?.challengers) ? read.challengers.filter(c => c && c.id && F.challengerName(c.name)).map(saved => {
      const orig = saved.builtIn ? byId.get(String(saved.builtIn)) : byId.get(String(saved.id));
      const c = { ...saved };
      if (orig && refreshShipped(c, orig)) upgraded = true;
      let brief = tidy(c.brief);
      let name = F.challengerName(c.name);
      // Upgrade untouched built-in brief when its hash matches a previously shipped version.
      if (orig && PREVIOUS_BRIEFS[orig.id]?.has(hashText(brief)) && brief !== orig.brief) {
        brief = orig.brief;
        upgraded = true;
      }
      if (orig && !c.builtIn) upgraded = true;
      return {
        id:String(c.id), name, brief,
        stage:c.stage ? cleanStage(c.stage, orig?.stage || "check") : (orig?.stage || "check"),
        sub:c.sub !== undefined ? shortLine(c.sub, 40) : (orig?.sub || ""),
        kinds:Array.isArray(c.kinds) ? cleanKinds(c.kinds, orig?.kinds || ["any"]) : [...(orig?.kinds || ["any"])],
        auto:c.auto !== undefined ? Boolean(c.auto) : (orig ? orig.auto !== false : true),
        ...(orig?.dynamic || c.dynamic ? { dynamic:true } : {}),
        applies:c.applies !== undefined ? shortLine(c.applies, 260) : (orig?.applies || ""),
        practice:c.practice !== undefined ? shortLine(c.practice, 160) : (orig?.practice || ""),
        example:c.example !== undefined ? shortLine(c.example, 320) : (orig?.example || ""),
        ...(Array.isArray(c.keywords) ? { keywords:cleanKeywords(c.keywords) } : orig ? { keywords:[...(orig.keywords || [])] } : {}),
        runBy:String(c.runBy || ""),
        ...(orig ? { builtIn:orig.id } : c.builtIn ? { builtIn:String(c.builtIn) } : {}),
        runs:Number(c.runs) || 0,
        found:Number(c.found) || 0,
        helped:Number(c.helped) || 0,
        falseAlarms:Number(c.falseAlarms) || 0,
        naStreak:Number(c.naStreak) || 0,
      };
    }) : [];
    known = new Set(Array.isArray(read?.known) ? read.known.map(String) : []);
    let added = false;
    for (const b of SHIPPED) {
      if (known.has(b.id)) continue;
      known.add(b.id); added = true;
      const aliases = new Set([b.id, b.name.toLowerCase(), ...(b.aliases || []).map(a => a.toLowerCase())]);
      if (!list.some(c => aliases.has(c.id.toLowerCase()) || aliases.has(c.name.toLowerCase()))) list.push(builtIn(b));
    }
    // Overlay the person's standalone Markdown Challenger files (<state>/second-opinions/<id>.md) by id (Spec 2.2).
    let userEntries = [];
    try { userEntries = fs.readdirSync(mdDir, { withFileTypes:true }); } catch { userEntries = []; }
    for (const ent of userEntries) {
      if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
      const expectedId = ent.name.slice(0, -3);
      let raw;
      try { raw = fs.readFileSync(path.join(mdDir, ent.name), "utf8"); } catch { continue; }
      const parsed = parseChallengerMd(raw, expectedId);
      if (!parsed) continue;
      const existing = list.find(c => c.id === parsed.id || c.builtIn === parsed.id);
      if (existing) {
        existing.name = parsed.name;
        existing.brief = parsed.brief;
        if (parsed.stage) existing.stage = parsed.stage;
        if (parsed.kinds) existing.kinds = parsed.kinds;
        if (parsed.keywords !== undefined) existing.keywords = parsed.keywords;
        if (parsed.applies !== undefined) existing.applies = parsed.applies;
        if (parsed.auto !== undefined) existing.auto = parsed.auto;
        if (parsed.runBy !== undefined) existing.runBy = parsed.runBy;
      } else {
        const orig = byId.get(parsed.id);
        list.push({
          id:parsed.id,
          name:parsed.name,
          brief:parsed.brief,
          stage:parsed.stage || orig?.stage || "check",
          sub:parsed.sub || orig?.sub || "",
          kinds:parsed.kinds || [...(orig?.kinds || ["any"])],
          auto:parsed.auto !== undefined ? parsed.auto : true,
          applies:parsed.applies || "",
          practice:parsed.practice || "",
          example:parsed.example || "",
          keywords:parsed.keywords || [],
          runBy:parsed.runBy || "",
          ...(orig ? { builtIn:orig.id } : {}),
          runs:0, found:0, helped:0, falseAlarms:0, naStreak:0,
        });
      }
    }
    if ((added || upgraded) && read) save();
    return list;
  };

  const place = c => { const at = SHIPPED.findIndex(b => b.id === c.builtIn); return at < 0 ? -1 : at; };
  const all = () => load().slice().sort((a, b) => place(a) - place(b));
  const get = id => {
    const wanted = String(id || "").trim();
    if (!wanted) return null;
    const items = load();
    const direct = items.find(c => c.id === wanted);
    if (direct) return direct;
    const low = wanted.toLowerCase();
    const bi = SHIPPED.find(b => b.id === low || (b.aliases || []).some(a => a.toLowerCase() === low));
    return (bi ? items.find(c => c.builtIn === bi.id || c.id === bi.id) || null : null) || virtualOf(wanted);
  };
  const byName = name => {
    const wanted = F.challengerName(name).toLowerCase();
    if (!wanted) return null;
    const items = load();
    const direct = items.find(c => c.name.toLowerCase() === wanted);
    if (direct) return direct;
    const bi = SHIPPED.find(b => b.id === wanted || b.name.toLowerCase() === wanted || (b.aliases || []).some(a => a.toLowerCase() === wanted));
    return (bi ? items.find(c => c.builtIn === bi.id || c.id === bi.id) || null : null) || virtualOf(wanted);
  };
  const retired = name => {
    const wanted = F.challengerName(name).toLowerCase();
    const match = RETIRED.find(c => c.id === wanted || c.name.toLowerCase() === wanted);
    if (!match || known.has(match.id) || load().some(c => c.id === match.id || c.builtIn === match.id)) return null;
    return match;
  };

  const resolve = (names, { historical = false } = {}) => {
    const out = [];
    for (const n of Array.isArray(names) ? names : []) {
      const hit = get(n) || byName(n) || (historical && retired(n));
      if (hit && !out.includes(hit)) out.push(hit);
      if (out.length >= F.CHALLENGERS_MOST) break;
    }
    return out;
  };
  const resolveForProject = (names, project, { historical = false, store = null, maxChars = 5500, limit = 0 } = {}) => {
    const out = [];
    const seenIds = new Set();
    const cap = Number.isInteger(limit) && limit > 0 ? limit : 0;
    for (const n of Array.isArray(names) ? names : []) {
      const hit = get(n) || byName(n) || (historical && retired(n));
      const isMemory = hit
        ? (hit.id === "memory" || hit.builtIn === "memory")
        : /^(?:memory|project memory)$/i.test(String(n || "").trim());
      if (isMemory) {
        if (!hit && !historical) continue;
        if (historical && !project) {
          if (hit && !seenIds.has(hit.id)) { seenIds.add(hit.id); out.push(hit); }
        } else {
          const composed = composeMemoryChallenger(project, { store, maxChars });
          if (!composed) continue;
          if (hit?.runBy) composed.runBy = hit.runBy;
          if (!seenIds.has(composed.id)) { seenIds.add(composed.id); out.push(composed); }
        }
      } else if (hit && !seenIds.has(hit.id)) {
        seenIds.add(hit.id);
        out.push(hit);
      }
      if (cap && out.length >= cap) break;
    }
    return out;
  };
  const resolveHistorical = names => resolve(names, { historical:true });
  const line = names => F.challengerLine(resolve(names).map(c => c.name));

  const checked = (body, mine = null) => {
    const name = F.challengerName(body.name ?? mine?.name), brief = tidy(body.brief ?? mine?.brief);
    if (!name) throw failure("NO_NAME", "Give this Challenger a name.");
    if (!brief) throw failure("NO_BRIEF", "Say what this Challenger checks.");
    if (load().some(c => c !== mine && c.name.toLowerCase() === name.toLowerCase())) throw failure("NAME_TAKEN", `There is a Challenger named ${name} already.`, 409);
    const hasKw = body.keywords !== undefined || Array.isArray(mine?.keywords);
    const keywords = body.keywords !== undefined ? cleanKeywords(body.keywords) : (Array.isArray(mine?.keywords) ? [...mine.keywords] : []);
    const stage = body.stage !== undefined ? cleanStage(body.stage, mine?.stage || "check") : (mine?.stage || "check");
    const sub = body.sub !== undefined ? shortLine(body.sub, 40) : (mine?.sub || "");
    const kinds = body.kinds !== undefined ? cleanKinds(body.kinds, mine?.kinds || ["any"]) : [...(mine?.kinds || ["any"])];
    const auto = body.auto !== undefined ? Boolean(body.auto) : (mine ? mine.auto !== false : true);
    const applies = body.applies !== undefined ? shortLine(body.applies, 260) : (mine?.applies || "");
    const practice = body.practice !== undefined ? shortLine(body.practice, 160) : (mine?.practice || "");
    const example = body.example !== undefined ? shortLine(body.example, 320) : (mine?.example || "");
    return { name, brief, stage, sub, kinds, auto, applies, practice, example, ...(hasKw ? { keywords } : {}), runBy:String((body.runBy ?? mine?.runBy) || "").slice(0, 200) };
  };

  function create(body = {}) {
    if (load().length >= MOST) throw failure("TOO_MANY", `PenEcho keeps at most ${MOST} Challengers. Remove one first.`, 409);
    const made = { id:crypto.randomBytes(6).toString("hex"), ...checked(body), runs:0, found:0, helped:0, falseAlarms:0, naStreak:0 };
    list.push(made); save(); writeChallengerMd(mdDir, made);
    return made;
  }
  function update(id, body = {}) {
    const mine = get(id);
    if (!mine) throw failure("NOT_FOUND", "That Challenger is gone.", 404);
    Object.assign(mine, checked(body, mine)); save(); writeChallengerMd(mdDir, mine);
    return mine;
  }
  function remove(id) {
    const at = load().findIndex(c => c.id === String(id || ""));
    if (at < 0) return false;
    const removed = list[at];
    list.splice(at, 1); save(); removeChallengerMd(mdDir, removed.id);
    return true;
  }
  function restore() {
    load();
    for (const b of SHIPPED) {
      const mine = list.find(c => c.builtIn === b.id) || list.find(c => c.id === b.id);
      const clash = list.find(c => c !== mine && c.name.toLowerCase() === b.name.toLowerCase());
      if (mine) {
        Object.assign(mine, {
          name:clash ? mine.name : b.name, brief:b.brief,
          stage:b.stage || "check", sub:b.sub || "", kinds:[...(b.kinds || ["any"])],
          auto:b.auto !== false, ...(b.dynamic ? { dynamic:true } : {}), applies:b.applies || "",
          practice:b.practice || "", example:b.example || "",
          keywords:[...(b.keywords || [])], builtIn:b.id,
        });
      } else if (!clash) list.push(builtIn(b));
      known.add(b.id);
      removeChallengerMd(mdDir, b.id);
    }
    save();
    return all();
  }
  function count(names, found, { na = false } = {}) {
    let any = false;
    for (const c of resolve(names)) {
      if (c.virtual) continue;
      c.runs = (c.runs || 0) + 1;
      if (na) {
        c.naStreak = (c.naStreak || 0) + 1;
      } else {
        c.naStreak = 0;
        if (found) c.found = (c.found || 0) + 1;
      }
      any = true;
    }
    if (any) save();
  }
  function feedback(id, { helpful = true } = {}) {
    const mine = get(id) || byName(id);
    if (!mine) throw failure("NOT_FOUND", "That Challenger is gone.", 404);
    if (helpful) mine.helped = (mine.helped || 0) + 1;
    else mine.falseAlarms = (mine.falseAlarms || 0) + 1;
    save();
    return mine;
  }

  // runBy === "" -> Auto (independent high-quality AI); runBy === "same" -> Work's own agent; else a saved preset id.
  const runner = c => {
    if (!c?.runBy || c.runBy === "same" || c.runBy === "auto") return null;
    const hit = (presets() || []).find(p => p.id === c.runBy);
    return hit && hit.available !== false ? hit : null;
  };
  const view = c => {
    const original = c.builtIn ? SHIPPED.find(b => b.id === c.builtIn) : null, by = runner(c);
    const keywords = Array.isArray(c.keywords) ? [...c.keywords] : [...(original?.keywords || [])];
    const runBy = c.runBy === "same" ? "same" : (by ? c.runBy : "");
    const changed = original
      ? original.brief !== c.brief || original.name !== c.name || !sameKeywords(original.keywords, keywords)
        || (original.stage || "check") !== (c.stage || "check")
        || !sameList(original.kinds || ["any"], c.kinds || ["any"])
        || (original.auto !== false) !== (c.auto !== false)
        || (original.applies || "") !== (c.applies || "")
      : false;
    return {
      id:c.id, name:c.name, brief:c.brief,
      stage:c.stage || original?.stage || "check",
      sub:c.sub !== undefined ? c.sub : (original?.sub || ""),
      kinds:Array.isArray(c.kinds) ? [...c.kinds] : [...(original?.kinds || ["any"])],
      auto:c.auto !== undefined ? Boolean(c.auto) : (original ? original.auto !== false : true),
      ...(c.dynamic || original?.dynamic ? { dynamic:true } : {}),
      applies:c.applies || original?.applies || "",
      practice:c.practice || original?.practice || "",
      example:c.example || original?.example || "",
      keywords, runBy, ...(by ? { runByName:by.name || "" } : {}),
      ...(original ? { builtIn:true, changed, trigger:original.trigger || null } : {}),
      runs:c.runs || 0, found:c.found || 0, helped:c.helped || 0, falseAlarms:c.falseAlarms || 0, naStreak:c.naStreak || 0,
    };
  };
  const views = () => all().map(view);
  const missing = () => { load(); return SHIPPED.filter(b => !list.some(c => c.builtIn === b.id || c.id === b.id)).length; };
  return { all, get, byName, resolve, resolveForProject, resolveHistorical, line, create, update, remove, restore, count, feedback, runner, view, views, missing, version:() => version };
}

module.exports = { createChallengers, composeMemoryChallenger, cleanKeywords, cleanStage, cleanKinds, briefSays, feedbackSays, verdictOf, BUILT_IN, STAGES, WORK_KINDS, FINDINGS_MOST };
