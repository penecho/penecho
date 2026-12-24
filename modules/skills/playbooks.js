"use strict";
// Auto Playbooks (PenEcho 1.5.2): rule-based workflow recipes for every kind of work.
// Recognizes the kind of task with zero model calls, equips the right stage Skills and Challengers
// automatically when Autopilot is on, and enforces strict self-fix guardrails.
const fs = require("node:fs");
const path = require("node:path");
const { jobKind } = require("../../packages/language/job-kind.js");
const { resolveWorkScope } = require("../../packages/language/job-scope.js");
const { foldTradToSimp, foldRegional, normalizeForMatch, hasCodeNegation, findPhrase, hasAnyCue } = require("../../packages/language/helper-text.js");
const { PLAYBOOK_SIGNAL_CUES } = require("../../packages/language/helper-lexicon.js");
const LegacyFlags = require("../projects/legacy-flags.js");

const MAX_STAGE_SKILLS = 3;
const MAX_GATE_CHALLENGERS = 3;
const MAX_FACT_HELPERS = 2;

const BUILT_IN_PLAYBOOKS = [
  {
    id:"feature", name:"Feature", kind:"code", formsLine:true,
    stopsLabel:"0 stops · Fully autonomous",
    description:"New product capability or multi-part change — plans, designs UI if present, builds with tests, checks with independent Challengers, and self-fixes.",
    stages:[
      { id:"idea", name:"Idea", skills:["follow", "pick-a-direction"], challengers:["devils-advocate"] },
      { id:"plan", name:"Plan", skills:["done-when-list", "plan-an-implementation"], challengers:["plan-review", "simpler-way"] },
      { id:"design", name:"Design", optional:true, skills:["design-a-web-page", "design-every-state"], challengers:["screen-walkthrough", "ui-design", "accessibility-check"] },
      { id:"build", name:"Build", skills:["tests", "follow"], challengers:["code-correctness", "security", "upgrade-compatibility", "regression-review"] },
      { id:"check", name:"Ready", skills:["test-a-web-app"], challengers:["acceptance-review", "every-language", "handover-check", "ready-to-ship", "data-privacy"] },
    ],
    defaultSkills:["done-when-list", "plan-an-implementation", "tests"],
    defaultChallengers:["simpler-way", "code-correctness", "acceptance-review"],
    uiSkills:["design-a-web-page", "design-every-state"],
    uiChallengers:["screen-walkthrough", "ui-design"],
    tools:["Independent Challengers", "UI Templates", "Headless browser", "Quality × Time Auto routing"],
    maxWorks:13,
  },
  {
    id:"fix", name:"Small fix", kind:"code", formsLine:false,
    stopsLabel:"0 stops (pauses only if fact ambiguous)",
    description:"Focused bug fix or tweak — stays a fast standalone task with no extra ceremony unless 3+ related fixes accumulate.",
    stages:[
      { id:"find", name:"Find", skills:["debug-a-problem"], challengers:[] },
      { id:"fix", name:"Fix", skills:["small-safe-change", "tests"], challengers:[] },
      { id:"check", name:"Check", skills:[], challengers:["regression-review", "matches-drawing", "acceptance-review"] },
    ],
    defaultSkills:["debug-a-problem", "small-safe-change"],
    defaultChallengers:["regression-review"],
    tools:["Lightweight Quick task", "Minimal diff", "1-click Undo"],
    maxWorks:3,
  },
  {
    id:"slides", name:"Slides & Deck", kind:"slides", formsLine:true,
    stopsLabel:"0 stops · Fully autonomous",
    description:"Pitch deck, review deck, or report presentation — outlines story first, verifies figures against project files, renders 16:9 slides, and writes speaker notes.",
    stages:[
      { id:"brief", name:"Brief", skills:["sources", "follow"], challengers:[] },
      { id:"outline", name:"Outline", skills:["outline-first"], challengers:["story-check"] },
      { id:"slides", name:"Slides", skills:["make-a-presentation", "sources", "financial-data"], challengers:["financial-figures", "slides-design", "source-verification", "chart-accuracy", "numbers-tie-out"] },
      { id:"notes", name:"Ready", skills:[], challengers:["acceptance-review"] },
    ],
    defaultSkills:["make-a-presentation", "outline-first", "sources"],
    defaultChallengers:["slides-design", "story-check", "source-verification"],
    tools:["Slides Templates", "Spreadsheet reader", "16:9 visual verification", "Fact checks for finance & figures"],
    maxWorks:7,
  },
  {
    id:"design", name:"Design", kind:"design", formsLine:true,
    stopsLabel:"0 stops · Draw changes anytime",
    description:"Pages, UI mockups, interactive prototypes, or visual redesigns — commits to a cohesive direction, designs every state, and verifies desktop + 375px phone live.",
    stages:[
      { id:"idea", name:"Idea", skills:["follow", "pick-a-direction"], challengers:[] },
      { id:"design", name:"Design", skills:["design-a-web-page", "design-every-state", "test-a-web-app"], challengers:["screen-walkthrough", "ui-design", "accessibility-check"] },
      { id:"changes", name:"Changes", optional:true, skills:["small-safe-change"], challengers:["matches-drawing", "regression-review"] },
    ],
    defaultSkills:["follow", "design-a-web-page", "design-every-state"],
    defaultChallengers:["screen-walkthrough", "ui-design", "acceptance-review"],
    tools:["UI Design templates", "Interactive live HTML", "Canvas markup"],
    maxWorks:6,
  },
  {
    id:"research", name:"Research & Decision", kind:"research", formsLine:true,
    stopsLabel:"Delivers verified decision memo",
    description:"Comparisons, root-cause investigations, or trade-off analyses — verifies sources, seeks counter-evidence, and leads with an actionable decision.",
    stages:[
      { id:"question", name:"Question", skills:["research-brief", "sources", "cite-papers", "financial-data"], challengers:[] },
      { id:"findings", name:"Findings", skills:["plain-words"], challengers:["citation-check", "financial-figures", "source-verification", "numbers-tie-out", "claim-strength", "counter-evidence"] },
      { id:"decide", name:"Decide", skills:["decision-memo"], challengers:["acceptance-review"] },
    ],
    defaultSkills:["research-brief", "sources", "decision-memo"],
    defaultChallengers:["source-verification", "counter-evidence", "acceptance-review"],
    tools:["Source verification", "Counter-evidence check", "Fact checks for papers & finance", "1-click start Feature Task"],
    maxWorks:3,
  },
  {
    id:"data", name:"Data & Spreadsheet", kind:"data", formsLine:true,
    stopsLabel:"0 stops · Verified formulas & charts",
    description:"Excel workbooks, CSV/JSON analysis, budgets, financial models, and KPI dashboards — computes every number with code, audits formulas, ties out figures, and verifies chart accuracy.",
    stages:[
      { id:"profile", name:"Profile", skills:["analyse-data", "sources", "financial-data"], challengers:[] },
      { id:"build", name:"Analyse", skills:["build-a-spreadsheet", "decision-memo"], challengers:["financial-figures", "spreadsheet-audit", "chart-accuracy", "numbers-tie-out", "source-verification"] },
      { id:"check", name:"Ready", skills:[], challengers:["acceptance-review"] },
    ],
    defaultSkills:["analyse-data", "build-a-spreadsheet", "sources"],
    defaultChallengers:["spreadsheet-audit", "numbers-tie-out", "acceptance-review"],
    tools:["Code-computed metrics", "Formula range audit", "Numbers tie out", "Chart accuracy check"],
    maxWorks:4,
  },
  {
    id:"learning", name:"Learning", kind:"learn", formsLine:true,
    stopsLabel:"Interactive lessons & practice ready",
    description:"Courses, concept guides, quizzes, and spaced-repetition flashcards — maps prerequisites cleanly and runs Learner test as a cold beginner.",
    stages:[
      { id:"map", name:"Map", skills:["course-map"], challengers:["plan-review"] },
      { id:"lessons", name:"Lessons", skills:["teach-step-by-step", "plain-words"], challengers:[] },
      { id:"practice", name:"Practice", skills:["quiz-and-flashcards"], challengers:["learner-test", "acceptance-review"] },
      { id:"review", name:"Review", skills:["review-plan"], challengers:[] },
    ],
    defaultSkills:["course-map", "teach-step-by-step", "quiz-and-flashcards"],
    defaultChallengers:["learner-test", "acceptance-review"],
    tools:["Visual Explorer", "Note cards & Flashcards", "Optional weekly Routine"],
    maxWorks:6,
  },
  {
    id:"document", name:"Document", kind:"docs", formsLine:true,
    stopsLabel:"0 stops · Proofread for cold readers",
    description:"PRDs, READMEs, guides, reports, papers, PDFs, or articles — outlines first when long, writes in plain words, verifies sources, citations and figures, and proofreads cold.",
    stages:[
      { id:"outline", name:"Outline", optional:true, skills:["outline-first"], challengers:["plan-review"] },
      { id:"draft", name:"Draft", skills:["draft-a-document", "plain-words", "sources", "cite-papers", "financial-data", "work-with-pdfs"], challengers:["citation-check", "financial-figures", "document-proofread", "source-verification", "numbers-tie-out", "claim-strength", "data-privacy"] },
      { id:"check", name:"Ready", skills:[], challengers:["acceptance-review"] },
    ],
    defaultSkills:["draft-a-document", "plain-words"],
    defaultChallengers:["document-proofread", "acceptance-review"],
    tools:["Cold-reader proofread", "PDF render check", "Fact checks for papers & finance", "Compact Brief"],
    maxWorks:6,
  },
  {
    id:"general", name:"General task", kind:"any", formsLine:false,
    stopsLabel:"0 stops · Verified delivery",
    description:"Any general ask that does not fit a specialist playbook — writes clear Done-when checks and verifies delivery cleanly.",
    stages:[
      { id:"do", name:"Work", skills:["done-when-list", "plain-words"], challengers:[] },
      { id:"check", name:"Ready", skills:[], challengers:["acceptance-review"] },
    ],
    defaultSkills:["done-when-list", "plain-words"],
    defaultChallengers:["acceptance-review"],
    tools:["Auto Quality × Time routing", "Independent Acceptance review"],
    maxWorks:3,
  },
];

// Deterministic regexes for specialized playbooks beyond job-kind.js's 5 base kinds (supports 8 languages via folded text).
const SLIDES_RE = /\b(?:slides?|slide ?deck|deck|ppt|pptx|powerpoint|keynote|pitch ?deck|investor deck|diapositivas?|diapositives?|presentaci[oó]n|pr[eé]sentation|pr[aä]sentation|folien(?:deck)?|vortragsfolien)\b|幻灯片|演示文稿|汇报材料|路演|投影片|简报|スライド|プレゼン|ピッチ资料|発表资料|슬라이드|발표\s*자료|프레젠테이션|피치덱/i;
const DATA_RE = /\b(?:spreadsheet|excel|xlsx|csv|workbook|formula|budget|forecast|cashflow|sales\.xlsx|analytics|dataset|cohort|metrics|kpi|revenue|dashboard|hoja de c[aá]lculo|feuille de calcul|tableur|tabellenkalkulation|arbeitsmappe)\b|表格|公式|预算|财务|数据分析|统计|报表|销售数据|试算表|スプレッドシート|エクセル|データ分析|売上データ|스프레드시트|엑셀|데이터\s*분석|매출\s*데이터/i;
const LEARN_RE = /\b(?:learn|course|lesson|lessons|curriculum|syllabus|study plan|flashcards?|quiz|tutorial|teach me|exam prep|bookkeeping practice|cuestionario|tarjetas de estudio|fiches de r[eé]vision|lernkarten|schritt f[uü]r schritt)\b|学习|课程|教程|闪卡|测验|刷题|备考|教我|クイズ|フラッシュカード|カリキュラム|ステップバイステップ|퀴즈|플래시카드|커리큘럼|단계별/i;
const FIX_RE = /\b(?:fix|bug|wrong|broken|typo|error|crash|failing|doesn'?t work|not working|patch|hotfix|glitch|clip(?:ped|ping)?|overflow|shows the old|depurar|deboguer|debuggen|absturz)\b|修复|修一下|报错|崩溃|错了|不对|问题|bug|故障|除错|当机|デバッグ|バグ|クラッシュ|디버깅|버그|크래시/i;
const FEATURE_RE = /\b(?:add|build|create|implement|let (?:users|guests|regulars|customers)|new feature|support|system|portal|workflow|checkout|booking|stamp card|gift card)\b|实现|开发|新增|添加.*功能|做一个|搭建|实装|구현/i;
// Facts a reader will rely on (zero model calls). Only work that makes reports, papers, decks, data, or answers gets fact helpers:
// app code, pages, and lessons keep their own checks even when they mention "references", "stock", or "revenue".
const PAPER_RE = /\b(?:literature reviews?|lit review|bibliograph(?:y|ies)|reference lists?|works cited|doi|arxiv|pubmed|peer[- ]reviewed|journal articles?|academic|scholarly|thesis|dissertation|manuscripts?|preprints?|systematic reviews?|meta-analys[ie]s|(?:research|scientific|conference|academic) papers?|(?:this|the|my|our|a|an) (?:research )?paper|papers? (?:on|about)|cite (?:papers|studies|the literature)|revisi[oó]n bibliogr[aá]fica|revue de litt[eé]rature|literatur[uü]bersicht)\b|论文|文献|参考文献|学术|期刊|预印本|文献レビュー|학술\s*논문|문헌\s*고찰|참고문헌/i;
const PAPER_FILE_RE = /\.(?:bib|ris|enw|tex)$/i;
const FINANCE_RE = /\b(?:earnings|ebitda|eps|valuations?|dcf|lbo|10-?k|10-?q|20-?f|8-?k|annual reports?|quarterly reports?|interim reports?|balance sheets?|income statements?|cash ?flow statements?|financial (?:statements?|reports?|results|analysis|models?|figures|performance|ratios)|market cap(?:italization)?|stock (?:prices?|markets?|analysis)|stocks|share prices?|equit(?:y|ies) research|equities|ipo|portfolios?|bonds?|interest rates?|exchange rates?|inflation|gdp|gaap|ifrs|analyst estimates?|invest(?:ment|ments|or|ors)(?: memo| thesis| deck| analysis)?|estados financieros|informe anual|[eé]tats financiers|rapport annuel|jahresabschluss|finanzdaten|finanzkennzahlen|bilanz)\b|财报|财务报表|财务分析|财务模型|年报|季报|半年报|估值|市值|股价|股票|研报|招股书|债券|利率|汇率|通胀|资产负债表|利润表|现金流量表|投资|决算分析|财务诸表|有价证券报告书|재무제표|실적\s*분석|기업가치/i;
const REPORT_RE = /\b(?:reports?|memos?|briefings?|analys[ie]s|white ?papers?|research notes?|due diligence|market (?:research|study|sizing|analysis)|surveys?|articles?|blog posts?|newsletters?|press releases?|case stud(?:y|ies)|fact sheets?|one-pagers?)\b|报告|研报|简报|分析|白皮书|尽调|调研|文章|新闻稿|案例/i;
const NUMBERS_RE = /\b(?:statistics|stats|figures|numbers|data|metrics|kpis?|market (?:size|share)|growth|percent(?:age)?s?|benchmarks?|forecasts?|estimates?|sources|citations?|facts|evidence)\b|\d+(?:\.\d+)?\s*%|统计|数据|指标|市场规模|市场份额|增长|百分比|预测|来源|出处|事实|证据/i;
const FACTCHECK_RE = /\b(?:fact[- ]?check(?:s|ing|ed)?|verify (?:the |all |these |its |my |our )?(?:facts|numbers|figures|sources|citations|references|data|claims|statistics|stats)|check (?:the |all |these |its |my |our )?(?:facts|numbers|figures|sources|citations|references|data|claims|statistics|stats|math)|double[- ]check|is (?:this|it) (?:true|accurate|correct))\b|核实|核查|事实核查|查证|核对|校验数据|检查数据|检查引用|是否准确|是否属实|是否真实/i;
const FIN_MODEL_RE = /\b(?:dcf|lbo|valuation models?|financial models?|three[- ]statement|3[- ]statement|cash ?flow models?|cap table|p&l)\b|估值模型|财务模型|三表模型|现金流模型/i;
const SHEET_WORD_RE = /\b(?:excel|xlsx|spreadsheets?|workbooks?|google sheets?)\b|电子表格|表格/i;
const APP_RE = /\b(?:app|apps|api|endpoint|server|backend|frontend|website|web ?page|component|button|plugin|extension|integration|export feature)\b|应用|接口|后端|前端|网站|插件/i;
const CHART_RE = /\b(?:charts?|graphs?|plots?|dashboards?|visuali[sz]ations?)\b|图表|看板|折线图|柱状图|可视化/i;
const FACT_PLAYBOOKS = new Set(["research", "data", "document", "slides", "general"]);
// Concrete structured-work / planning / deliverable evidence required before General task auto-fills defaults.
const GENERAL_WORK_EVIDENCE_RE = /\b(?:architect(?:ure|ural)?|roadmaps?|project plans?|implementation plans?|milestones?|deliverables?|acceptance criteria|done[- ]?when|checklists?|rollouts?|sops?|runbooks?|workflows?|onboarding|handover|handoff|stakeholders?|specs?|specifications?|rfcs?|prds?|strateg(?:y|ic)|action items?|prioriti[sz]\w*|trade[- ]?offs?|postmortems?|retrospectives?|sprints?|backlogs?|proposals?|okrs?|kpis?|requirements?|scope|timelines?|estimates?|audits?|reviews?|migrations?|releases?|deployments?)\b|架构|路线图|项目计划|实施计划|里程碑|交付物|验收标准|验收清单|清单|上线计划|工作流|交接|方案设计|需求分析|产品规划|策略|待办事项|优先级|权衡|复盘|提案|需求|排期|时间表|评审|审核|审计|ロードマップ|マイルストーン|成果物|受け入れ基準|チェックリスト|ワークフロー|引き継ぎ|要件定义|戦略|優先順位|トレードオフ|提案书|로드맵|프로젝트\s*계획|마일스톤|산출물|완료\s*조건|체크리스트|워크플로우|인수인계|요구사항|전략|우선순위|트레이드오프|제안서|\b(?:hoja de ruta|plan de proyecto|hitos|entregables|criterios de aceptacion|lista de verificacion|flujo de trabajo|estrategia|priorizar|propuesta|feuille de route|plan de projet|jalons|livrables|criteres d'acceptation|liste de verification|flux de travail|strategie|prioriser|proposition|projektplan|meilensteine|liefergegenstande|akzeptanzkriterien|checkliste|arbeitsablauf|strategie|priorisieren|vorschlag)\b/i;

// What kind of facts the work will state: papers, finance, figures in a report, or a check of something the person has.
function factProfile(text, files = []) {
  const raw = foldRegional(foldTradToSimp(String(text || "")));
  const folded = normalizeForMatch(raw);
  const names = (Array.isArray(files) ? files : []).map(f => String(f?.name || f?.path || f || ""));
  const factcheck = FACTCHECK_RE.test(raw) || hasAnyCue(folded, PLAYBOOK_SIGNAL_CUES.factcheck);
  const hasReport = REPORT_RE.test(raw) || hasAnyCue(folded, PLAYBOOK_SIGNAL_CUES.report);
  const hasNumbers = NUMBERS_RE.test(raw) || hasAnyCue(folded, PLAYBOOK_SIGNAL_CUES.numbers);
  return {
    paper:PAPER_RE.test(raw) || names.some(n => PAPER_FILE_RE.test(n)),
    finance:FINANCE_RE.test(raw) || FIN_MODEL_RE.test(raw),
    figures:factcheck || (hasReport && hasNumbers),
    factcheck,
  };
}
const factsAny = f => Boolean(f && (f.paper || f.finance || f.figures || f.factcheck));

const UI_RE = /\b(?:ui|ux|page|webpage|screen|button|modal|dialog|layout|mobile|responsive|sidebar|card|form|email|dark mode|css|html|component|dashboard|footer|header|menu|booking|stamp|gift card)\b|界面|页面|弹窗|布局|移动端|样式|按钮|表单|菜单|组件/i;

function classifyPlaybook(text, { make = null, files = [], usual = "", scope = "" } = {}) {
  const rawOrig = String(text || "").trim();
  const raw = foldRegional(foldTradToSimp(rawOrig));
  const folded = normalizeForMatch(rawOrig);
  const negatesCode = hasCodeNegation(rawOrig);
  const fileNames = (Array.isArray(files) ? files : []).map(f => String(f?.name || f?.path || f || "").toLowerCase());
  const hasSheet = fileNames.some(n => /\.(xlsx|xls|csv)$/.test(n));
  const hasSlides = fileNames.some(n => /\.(pptx|ppt|key)$/.test(n));
  const hasPdf = fileNames.some(n => /\.pdf$/.test(n));
  const hasCanvas = Boolean(make?.kind === "canvas" || make?.canvas);

  const makeKind = String(make?.kind || "").toLowerCase();
  const base = jobKind(raw, { make, usual });
  const scopeInfo = scope ? { scope, trivial:false } : resolveWorkScope({ askText:raw, kind:base.kind, hasCanvas:Boolean(make), hasAttachments:fileNames.length > 0 });
  const effectiveScope = scopeInfo.trivial ? "light" : (scopeInfo.scope || "standard");

  let id = "general";
  let from = [...(base.from || [])];
  // "Build a DCF model in Excel" is a workbook, not an app feature, unless it names app parts.
  const finModel = (FIN_MODEL_RE.test(raw) || (SHEET_WORD_RE.test(raw) && FINANCE_RE.test(raw))) && !APP_RE.test(raw) && !UI_RE.test(raw);

  const preFacts = factProfile(raw, files);
  const hasCodeCrashFix = !negatesCode && /\b(?:crash|stack ?trace|exception|unit tests?|bug)\b|崩溃|报错|单元测试|デバッグ|クラッシュ|バグ|디버깅|크래시|버그/i.test(raw);
  const researchOnlyGenericQuestion = base.kind === "research"
    && (base.from || []).length > 0
    && (base.from || []).every(f => f === "a question about your own work" || f === "“how many”" || f === "“how much”")
    && !factsAny(preFacts) && !fileNames.length;
  if (makeKind === "slides" || hasSlides || SLIDES_RE.test(raw)) {
    id = "slides";
    if (!from.length) from.push("presentation");
  } else if (makeKind === "ui" || makeKind === "diagram" || makeKind === "explorer" || base.kind === "design") {
    id = "design";
  } else if (LEARN_RE.test(raw)) {
    id = "learning";
    from.push("learning");
  } else if (hasCodeCrashFix && !preFacts.paper && !preFacts.finance && !hasSheet) {
    id = (raw.length <= 200 && !FEATURE_RE.test(raw)) ? "fix" : "feature";
  } else if (hasSheet || (DATA_RE.test(raw) && base.kind !== "build" && base.kind !== "code") || finModel) {
    id = "data";
    if (hasSheet) from.push("spreadsheet file");
    else if (finModel) from.push("financial model");
  } else if ((base.kind === "research" && !researchOnlyGenericQuestion) || ((preFacts.paper || preFacts.finance || preFacts.factcheck) && !APP_RE.test(raw) && !UI_RE.test(raw) && !hasCodeCrashFix)) {
    id = "research";
  } else if (base.kind === "write" || base.kind === "docs" || makeKind === "doc" || makeKind === "card" || (hasPdf && base.kind !== "build" && base.kind !== "code") || (base.kind === "check" && (base.scores?.write || 0) >= 4 && (base.scores?.build || 0) === 0)) {
    id = "document";
  } else if (!negatesCode && (base.kind === "build" || base.kind === "code" || base.kind === "check")) {
    const looksFix = FIX_RE.test(raw) && !FEATURE_RE.test(raw);
    const shortFix = raw.length <= 240 && FIX_RE.test(raw) && effectiveScope === "light";
    id = (shortFix || (looksFix && effectiveScope !== "heavy" && raw.length <= 160)) ? "fix" : "feature";
  } else if (!negatesCode && FIX_RE.test(raw) && raw.length <= 180) {
    id = "fix";
  } else if (!negatesCode && FEATURE_RE.test(raw)) {
    id = "feature";
  }

  const pb = BUILT_IN_PLAYBOOKS.find(p => p.id === id) || BUILT_IN_PLAYBOOKS[BUILT_IN_PLAYBOOKS.length - 1];
  const touchesUi = UI_RE.test(raw) || hasAnyCue(folded, PLAYBOOK_SIGNAL_CUES.ui) || makeKind === "ui" || id === "design";
  const profile = FACT_PLAYBOOKS.has(pb.id) ? factProfile(raw, files) : { paper:false, finance:false, figures:false, factcheck:false };
  return {
    id:pb.id,
    name:pb.name,
    kind:pb.kind,
    baseKind:base.kind || (pb.kind === "slides" || pb.kind === "design" ? "design" : pb.kind === "docs" || pb.kind === "learn" ? "write" : pb.kind === "research" || pb.kind === "data" ? "research" : "build"),
    scope:effectiveScope,
    formsLine:pb.formsLine || effectiveScope === "heavy",
    touchesUi,
    hasPdf,
    hasSheet,
    hasCanvas,
    facts:profile,
    from:from.slice(0, 3),
  };
}

// Extract deterministic post-Work output/diff signals to narrow Challengers cleanly.
function extractSignals({ text = "", diffFiles = [], hasCanvas = false, make = null, attachments = [], scope = "standard", workCount = 1 } = {}) {
  const raw = foldRegional(foldTradToSimp(String(text || "")));
  const folded = normalizeForMatch(raw);
  const files = (Array.isArray(diffFiles) ? diffFiles : []).map(f => String(f || "").toLowerCase());
  const att = (Array.isArray(attachments) ? attachments : []).map(a => String(a?.name || a?.path || a || "").toLowerCase());
  const out = new Set();
  const diff = new Set();

  for (const f of files) {
    if (/\.(html|htm|css|scss|jsx|tsx|vue|svelte)$/.test(f) || /(?:public\/|components\/|pages\/|views\/|styles\/)/.test(f)) out.add("ui");
    if (/\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|rb|php|swift|kt|sql|sh)$/.test(f)) out.add("code");
    if (/\.(pptx|ppt)$|\.slide-\d+\.html$/.test(f)) out.add("deck");
    if (/\.(md|txt|docx|pdf)$/.test(f) && !/(?:^|\/)(?:lines|works)\//.test(f)) out.add("doc");
    if (/\.(xlsx|xls|csv)$/.test(f)) out.add("sheet");
    if (/(?:chart|plot|dashboard|metrics|stats)/.test(f)) out.add("chart");
    if (/(?:lesson|course|quiz|flashcard)/.test(f)) out.add("lesson");
    if (/(?:auth|login|oauth|session|token|secret|security|perm|rbac|sanitiz|upload|proxy|http\.js|server\.js)/.test(f)) diff.add("auth");
    if (/(?:migrat|schema|store\.js|format\.js|settings|config|upgrade)/.test(f)) diff.add("schema");
    if (/(?:i18n|locales\/|messages\/|\.strings$)/.test(f)) diff.add("strings");
  }
  if (files.length > 0 && out.has("code")) diff.add("existing");
  if (make?.kind === "slides" || SLIDES_RE.test(raw)) out.add("deck");
  if (make?.kind === "ui") out.add("ui");
  if (LEARN_RE.test(raw)) out.add("lesson");
  if (/\b(?:chart|graph|plot|dashboard)\b|图表|看板/i.test(raw) || hasAnyCue(folded, PLAYBOOK_SIGNAL_CUES.chart)) out.add("chart");
  if (att.some(a => /\.(xlsx|xls|csv)$/.test(a))) out.add("sheet");
  const profile = factProfile(raw, [...files, ...att]);
  const facts = new Set(["paper", "finance", "figures"].filter(k => profile[k]));

  return {
    out,
    diff,
    canvas:Boolean(hasCanvas || make?.canvas),
    scope,
    multiWork:Number(workCount) >= 3,
    facts,
    text:raw.toLowerCase(),
    foldedText:folded,
    files,
    attachments:att,
  };
}

// Match which built-in Challenger triggers on post-Work signals.
function challengerTriggered(c, signals, playbookId) {
  if (!c || c.auto === false) return false;
  const t = c.trigger;
  if (!t) return true;
  if (Array.isArray(t.excludePlaybooks) && t.excludePlaybooks.includes(playbookId)) return false;
  if (t.canvas && !signals.canvas) return false;
  if (t.multiWork && !signals.multiWork) return false;
  if (Array.isArray(t.scope) && !t.scope.includes(signals.scope)) return false;
  if (Array.isArray(t.playbooks) && t.playbooks.includes(playbookId)) return true;
  if (Array.isArray(t.out) && t.out.some(k => signals.out.has(k))) return true;
  if (Array.isArray(t.diff) && t.diff.some(k => signals.diff.has(k))) return true;
  if (Array.isArray(t.ask) && t.ask.some(w => {
    const foldedHay = signals.foldedText || normalizeForMatch(signals.text || "");
    const foldedNeedle = normalizeForMatch(w);
    return findPhrase(foldedHay, foldedNeedle) >= 0;
  })) return true;
  if (Array.isArray(t.facts) && t.facts.some(k => signals.facts?.has(k))) return true;
  if (Array.isArray(t.stages)) return true;
  return !t.out && !t.diff && !t.ask && !t.playbooks && !t.facts;
}

function createPlaybooks({ directory } = {}) {
  const file = directory ? path.join(directory, "playbooks.json") : "";
  let state = null;
  let version = 0;

  // autoFill is the person's master switch for everything the New box fills in by itself; autoSkills, autoChallengers and
  // autoJoin turn off one kind each (Settings → General). autoEquip is the older Skills & Challengers switch and still counts.
  // suggestHelpers, learnHelperChoices, and semanticMatch control local SQLite matching independently.
  const defaultRules = () => ({
    autoEquip:true, selfFix:true, autoFormLines:true,
    autoFill:true, autoSkills:true, autoChallengers:true, autoJoin:true,
    suggestHelpers:true, learnHelperChoices:true, semanticMatch:true,
    relevantDocs:true, suggestTemplates:true,
  });

  const load = () => {
    if (state) return state;
    let read = null;
    if (file) { try { read = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* Defaults. */ } }
    state = {
      rules:{ ...defaultRules(), ...(read?.rules && typeof read.rules === "object" ? read.rules : {}) },
      overrides:read?.overrides && typeof read.overrides === "object" ? read.overrides : {},
      dismissed:read?.dismissed && typeof read.dismissed === "object" ? read.dismissed : {},
    };
    return state;
  };
  const save = () => {
    version += 1;
    if (!file) return;
    try {
      fs.mkdirSync(directory, { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(load(), null, 2));
      fs.renameSync(tmp, file);
    } catch { /* Kept in memory. */ }
  };

  const getRules = () => ({ ...load().rules });
  const setRules = (patch = {}) => {
    const cur = load();
    for (const k of ["autoEquip", "selfFix", "autoFormLines", "autoFill", "autoSkills", "autoChallengers", "autoJoin", "suggestHelpers", "learnHelperChoices", "semanticMatch", "relevantDocs", "suggestTemplates"]) {
      if (patch[k] !== undefined) cur.rules[k] = Boolean(patch[k]);
    }
    save();
    return { ...cur.rules };
  };

  const views = () => {
    const ov = load().overrides;
    return BUILT_IN_PLAYBOOKS.map(pb => {
      const custom = ov[pb.id] || {};
      return {
        ...pb,
        enabled:custom.enabled !== false,
        defaultSkills:Array.isArray(custom.defaultSkills) ? [...custom.defaultSkills] : [...pb.defaultSkills],
        defaultChallengers:Array.isArray(custom.defaultChallengers) ? [...custom.defaultChallengers] : [...pb.defaultChallengers],
      };
    });
  };
  const get = id => views().find(p => p.id === String(id || "")) || null;

  function update(id, body = {}) {
    const base = BUILT_IN_PLAYBOOKS.find(p => p.id === String(id || ""));
    if (!base) { const err = new Error("Playbook not found."); err.status = 404; throw err; }
    const cur = load();
    const prev = cur.overrides[base.id] || {};
    cur.overrides[base.id] = {
      ...prev,
      ...(body.enabled !== undefined ? { enabled:Boolean(body.enabled) } : {}),
      ...(Array.isArray(body.defaultSkills) ? { defaultSkills:body.defaultSkills.map(String).slice(0, 6) } : {}),
      ...(Array.isArray(body.defaultChallengers) ? { defaultChallengers:body.defaultChallengers.map(String).slice(0, 6) } : {}),
    };
    save();
    return get(base.id);
  }

  function dismissHelper({ projectId = "global", playbookId = "general", helperId = "" } = {}) {
    if (!helperId) return;
    const cur = load(), key = `${projectId}:${playbookId}`;
    const list = Array.isArray(cur.dismissed[key]) ? cur.dismissed[key] : [];
    if (!list.includes(helperId)) { cur.dismissed[key] = [...list, helperId].slice(-30); save(); }
  }
  function dismissedFor(projectId = "global", playbookId = "general") {
    const cur = load();
    return new Set([...(cur.dismissed[`${projectId}:${playbookId}`] || []), ...(cur.dismissed[`global:${playbookId}`] || [])]);
  }

  // Recommend auto-equipped Skills & Challengers for a draft Ask (used live in composer & on Autopilot start).
  function equipForAsk({ text = "", make = null, files = [], usual = "", projectId = "global", skills = [], challengers = [], autopilot = true, classifiedOverride = null, reservedSkillId = "", reservedChallengerId = "", vetoedIds = null, hasWorkEvidence = false } = {}) {
    const classified = classifiedOverride || classifyPlaybook(text, { make, files, usual });
    const pb = get(classified.id) || get("general");
    const rules = getRules();
    const skipped = dismissedFor(projectId, pb.id);
    const vetoed = vetoedIds instanceof Set ? vetoedIds : new Set();

    const skillMap = new Map((skills || []).map(s => [s.id, s]));
    const chlMap = new Map((challengers || []).map(c => [c.id, c]));

    const fillSkills = LegacyFlags.playbookAutoFill && rules.autoFill !== false && rules.autoSkills !== false;
    const fillChallengers = LegacyFlags.playbookAutoFill && rules.autoFill !== false && rules.autoChallengers !== false;
    // Gate general-purpose defaults on concrete evidence that the request needs them (0 chips on off-topic/irrelevant asks).
    const allowGeneralDefaults = pb.id !== "general" || Boolean(
      hasWorkEvidence
      || reservedSkillId
      || reservedChallengerId
      || (Array.isArray(files) && files.length > 0)
      || Boolean(make && make.kind)
      || factsAny(classified.facts)
      || classified.hasPdf
      || classified.hasSheet
      || classified.hasCanvas
      || classified.touchesUi
      || classified.scope === "heavy"
      || GENERAL_WORK_EVIDENCE_RE.test(foldTradToSimp(String(text || "")))
    );
    const pickedSkills = [];
    const addSkill = id => {
      const s = skillMap.get(id);
      if (!fillSkills || !s || s.auto === false || s.always || s.autopilotAlways || skipped.has(s.id) || vetoed.has(`skill:${s.id}`)) return;
      if ((s.id === "design-a-web-page" || s.builtIn === "design-a-web-page") && pickedSkills.some(x => x.id === "distinct-design" || x.builtIn === "distinct-design")) return;
      if (!pickedSkills.some(x => x.id === s.id) && pickedSkills.length < MAX_STAGE_SKILLS) pickedSkills.push(s);
    };
    const pickedChallengers = [];
    // Reserve the final slot for Acceptance review whenever the playbook includes it as a default and it is eligible.
    const wantAcceptance = fillChallengers
      && allowGeneralDefaults
      && (pb.defaultChallengers || []).includes("acceptance-review")
      && Boolean(chlMap.get("acceptance-review"))
      && chlMap.get("acceptance-review").auto !== false
      && !skipped.has("acceptance-review")
      && !vetoed.has("challenger:acceptance-review");
    const addChl = (id, { reserveAcceptance = false } = {}) => {
      const c = chlMap.get(id);
      if (!fillChallengers || !c || c.auto === false || skipped.has(c.id) || vetoed.has(`challenger:${c.id}`)) return;
      if (pickedChallengers.some(x => x.id === c.id)) return;
      const limit = (reserveAcceptance && wantAcceptance && id !== "acceptance-review" && !pickedChallengers.some(x => x.id === "acceptance-review"))
        ? Math.max(1, MAX_GATE_CHALLENGERS - 1)
        : MAX_GATE_CHALLENGERS;
      if (pickedChallengers.length < limit) pickedChallengers.push(c);
    };

    if (autopilot && rules.autoEquip && pb.enabled !== false) {
      // Facts come first where a reader will rely on them (finance, papers, figures in a report, checking a draft):
      // at most two fact helpers of each type, so the playbook's own Skill and check keep a place.
      const facts = classified.facts || {}, factSkills = [], factChecks = [];
      if (facts.factcheck) factSkills.push("fact-check");
      if (facts.paper) { factSkills.push("cite-papers"); factChecks.push("citation-check", "claim-strength"); }
      if (facts.finance) { factSkills.push("financial-data"); factChecks.push("financial-figures", "numbers-tie-out"); }
      if (facts.figures) { factSkills.push("sources"); factChecks.push("source-verification", "numbers-tie-out"); }
      const addSome = (ids, add, picked, most) => { const start = picked.length; for (const id of ids) { if (picked.length - start >= most) break; add(id); } };
      if (classified.hasCanvas) addChl("matches-drawing", { reserveAcceptance:true });
      // Hard-evidence specialist or custom helper (verified by shared matcher) gets a reserved slot ahead of playbook defaults.
      if (reservedSkillId) addSkill(reservedSkillId);
      addSome(factSkills, addSkill, pickedSkills, MAX_FACT_HELPERS);
      if (classified.touchesUi && pb.uiSkills) for (const id of pb.uiSkills) addSkill(id);
      if (allowGeneralDefaults) for (const id of pb.defaultSkills || []) addSkill(id);
      if (classified.hasPdf) addSkill("work-with-pdfs");
      if (classified.hasSheet) { addSkill("build-a-spreadsheet"); addChl("spreadsheet-audit", { reserveAcceptance:true }); }
      if (pb.id === "data" && CHART_RE.test(text)) addChl("chart-accuracy", { reserveAcceptance:true });
      if (reservedChallengerId) addChl(reservedChallengerId, { reserveAcceptance:true });
      addSome(factChecks, id => addChl(id, { reserveAcceptance:true }), pickedChallengers, MAX_FACT_HELPERS);
      if (classified.touchesUi && pb.uiChallengers) for (const id of pb.uiChallengers) addChl(id, { reserveAcceptance:true });
      if (allowGeneralDefaults) for (const id of pb.defaultChallengers || []) addChl(id, { reserveAcceptance:true });
      if (wantAcceptance) addChl("acceptance-review");
    }

    const stages = pb.stages
      .filter(st => !(st.id === "design" && pb.id === "feature" && !classified.touchesUi))
      .map(st => ({ id:st.id, name:st.name, optional:Boolean(st.optional) }));

    return {
      playbook:{ id:pb.id, name:pb.name, kind:pb.kind, stopsLabel:pb.stopsLabel, formsLine:classified.formsLine },
      classified,
      stages,
      rules,
      skills:pickedSkills.map(s => ({ id:s.id, name:s.name, stage:s.stage || "make", auto:true })),
      challengers:pickedChallengers.map(c => ({ id:c.id, name:c.name, stage:c.stage || "check", auto:true })),
    };
  }

  // Post-Work gate selector: narrows playbook Challengers using actual diff & output signals, max 3 per gate.
  // Stage lists put checks that need a specific signal (papers, finance) first, so they win a place when it is there.
  function selectGateChallengers({ playbookId = "general", stage = "check", signals = {}, challengers = [], max = MAX_GATE_CHALLENGERS } = {}) {
    const pb = get(playbookId) || get("general");
    const chlMap = new Map((challengers || []).map(c => [c.id, c]));
    const st = pb.stages.find(s => s.id === stage) || pb.stages[pb.stages.length - 1];
    const candidates = [...new Set([...(st?.challengers || []), ...(pb.defaultChallengers || [])])];
    const picked = [];
    // Always guarantee request check at final/check gate.
    if (stage === "check" || stage === "final" || st === pb.stages[pb.stages.length - 1]) {
      const reqCheck = signals.canvas ? chlMap.get("matches-drawing") : chlMap.get("acceptance-review");
      if (reqCheck && reqCheck.auto !== false) picked.push(reqCheck);
    }
    // Sort lower priority for helpers with >=3 consecutive N/A runs.
    const ordered = candidates
      .map(id => chlMap.get(id))
      .filter(c => c && !picked.includes(c) && challengerTriggered(c, signals, pb.id))
      .sort((a, b) => ((a.naStreak || 0) >= 3 ? 1 : 0) - ((b.naStreak || 0) >= 3 ? 1 : 0));
    for (const c of ordered) {
      if (picked.length >= max) break;
      picked.push(c);
    }
    return picked;
  }

  return { views, get, update, getRules, setRules, dismissHelper, dismissedFor, equipForAsk, selectGateChallengers, classifyPlaybook, extractSignals, nextStepFor, version:() => version };
}

// One-click next-step suggestions after every task on a Line is accepted, keyed by playbook id and last accepted stage.
const PLAYBOOK_NEXT_STEPS = {
  feature:{
    idea:{ step:"plan", kind:"Plan", title:"Plan it", why:"Turns the idea into parts and Done-when checks you can tick off.", ask:"Plan it from the idea I accepted", alt:{ label:"Explore another idea", change:true } },
    plan:{ step:"design", kind:"Design", title:"Design the screens", why:"It has pages, so the Feature playbook designs them before building. You get a few directions and pick one.", ask:"Design the screens from the plan I accepted, with a few directions to choose from", alt:{ label:"Skip design and build it", step:"build", kind:"Build", title:"Build it", ask:"Build it from the plan I accepted" } },
    design:{ step:"build", kind:"Build", title:"Build the chosen design", why:"Builds {chosen} into the app, with tests and an independent code review.", ask:"Build the chosen design {chosen} into the app", alt:{ label:"Change the design first", change:true } },
    build:{ step:"check", kind:"Check", title:"Run the release check", why:"Acceptance review, every language and ready-to-ship checks, before anyone uses it.", ask:"Run the release check on what was built", alt:{ label:"Ask for a change", change:true } },
    changes:{ step:"check", kind:"Check", title:"Run the release check", why:"Acceptance review, every language and ready-to-ship checks, before anyone uses it.", ask:"Run the release check on what was built", alt:{ label:"Ask for a change", change:true } },
  },
  fix:{
    find:{ step:"fix", kind:"Fix", title:"Fix the root cause", why:"Applies the minimal safe fix with a regression test that proves it.", ask:"Fix the issue we found, with a test that covers it", alt:{ label:"Ask for a change", change:true } },
    plan:{ step:"check", kind:"Check", title:"Check nothing else broke", why:"A regression review runs the key paths once more before you rely on the change.", ask:"Check nothing else broke after the change", alt:{ label:"Ask for a change", change:true } },
    fix:{ step:"check", kind:"Check", title:"Check nothing else broke", why:"A regression review runs the key paths once more before you rely on the fix.", ask:"Check nothing else broke after this fix", alt:{ label:"Ask for a change", change:true } },
    build:{ step:"check", kind:"Check", title:"Check nothing else broke", why:"A regression review runs the key paths once more before you rely on the fix.", ask:"Check nothing else broke after this fix", alt:{ label:"Ask for a change", change:true } },
  },
  design:{
    idea:{ step:"design", kind:"Design", title:"Design the screens", why:"Draws the chosen direction across desktop and mobile with every state.", ask:"Design the screens from {chosen} across desktop and mobile", alt:{ label:"Explore another idea", change:true } },
    design:{ step:"build", kind:"Build", title:"Build the chosen design", why:"Implements {chosen} in code with tests and verification.", ask:"Implement the chosen design {chosen} in the app", alt:{ label:"Refine the design first", change:true } },
    changes:{ step:"build", kind:"Build", title:"Build the chosen design", why:"Implements {chosen} in code with tests and verification.", ask:"Implement the chosen design {chosen} in the app", alt:{ label:"Refine the design first", change:true } },
  },
  research:{
    idea:{ step:"findings", kind:"Research", title:"Verify findings and sources", why:"Checks citations, figures and counter-evidence against project files.", ask:"Verify the findings, figures and counter-evidence from what we gathered", alt:{ label:"Ask a follow-up question", change:true } },
    question:{ step:"findings", kind:"Research", title:"Verify findings and sources", why:"Checks citations, figures and counter-evidence against project files.", ask:"Verify the findings, figures and counter-evidence", alt:{ label:"Ask a follow-up question", change:true } },
    plan:{ step:"decide", kind:"Decide", title:"Write the decision memo", why:"Turns the verified findings into one clear recommendation with trade-offs.", ask:"Write a concise decision memo from the verified findings", alt:{ label:"Start building from this", step:"build", kind:"Build", title:"Build it", ask:"Build from the findings we accepted" } },
    findings:{ step:"decide", kind:"Decide", title:"Write the decision memo", why:"Turns the verified findings into one clear recommendation with trade-offs.", ask:"Write a concise decision memo from the verified findings", alt:{ label:"Ask for a change", change:true } },
    decide:{ step:"build", kind:"Build", title:"Act on the chosen recommendation", why:"Moves forward with {chosen} and turns it into concrete work.", ask:"Move forward with the chosen recommendation {chosen}", alt:{ label:"Ask for a change", change:true } },
  },
  slides:{
    idea:{ step:"outline", kind:"Outline", title:"Outline the story", why:"Maps the narrative arc and key figures before laying out slides.", ask:"Outline the slide deck story from {chosen}", alt:{ label:"Ask for a change", change:true } },
    brief:{ step:"outline", kind:"Outline", title:"Outline the story", why:"Maps the narrative arc and key figures before laying out slides.", ask:"Outline the slide deck story from the brief", alt:{ label:"Ask for a change", change:true } },
    plan:{ step:"slides", kind:"Design", title:"Build the slides", why:"Renders 16:9 slides from the outline with verified numbers and charts.", ask:"Build the 16:9 slides from the accepted outline", alt:{ label:"Revise the outline first", change:true } },
    outline:{ step:"slides", kind:"Design", title:"Build the slides", why:"Renders 16:9 slides from the outline with verified numbers and charts.", ask:"Build the 16:9 slides from the accepted outline", alt:{ label:"Revise the outline first", change:true } },
    design:{ step:"notes", kind:"Check", title:"Polish and add speaker notes", why:"Adds speaker notes and runs a final acceptance check on every slide.", ask:"Add speaker notes and run a final check on {chosen}", alt:{ label:"Change a slide first", change:true } },
    slides:{ step:"notes", kind:"Check", title:"Polish and add speaker notes", why:"Adds speaker notes and runs a final acceptance check on every slide.", ask:"Add speaker notes and run a final check on the deck", alt:{ label:"Change a slide first", change:true } },
  },
  data:{
    idea:{ step:"build", kind:"Analyse", title:"Run the full analysis", why:"Computes every metric with code, audits formulas and ties out figures.", ask:"Run the full analysis and tie out the numbers from what we profiled", alt:{ label:"Ask for a change", change:true } },
    profile:{ step:"build", kind:"Analyse", title:"Run the full analysis", why:"Computes every metric with code, audits formulas and ties out figures.", ask:"Run the full analysis and tie out the numbers", alt:{ label:"Ask for a change", change:true } },
    plan:{ step:"build", kind:"Analyse", title:"Run the full analysis", why:"Computes every metric with code, audits formulas and ties out figures.", ask:"Run the full analysis and tie out the numbers", alt:{ label:"Ask for a change", change:true } },
    build:{ step:"check", kind:"Check", title:"Audit formulas and numbers", why:"Independent check of formulas, charts and source tie-outs.", ask:"Audit all formulas, charts and numbers in {chosen}", alt:{ label:"Ask for a change", change:true } },
  },
  document:{
    idea:{ step:"draft", kind:"Write", title:"Draft the document", why:"Writes the full document in plain words with verified sources.", ask:"Draft the full document from the accepted outline", alt:{ label:"Ask for a change", change:true } },
    plan:{ step:"draft", kind:"Write", title:"Draft the document", why:"Writes the full document in plain words with verified sources.", ask:"Draft the full document from the accepted outline", alt:{ label:"Ask for a change", change:true } },
    outline:{ step:"draft", kind:"Write", title:"Draft the document", why:"Writes the full document in plain words with verified sources.", ask:"Draft the full document from the accepted outline", alt:{ label:"Ask for a change", change:true } },
    draft:{ step:"check", kind:"Check", title:"Proofread for cold readers", why:"Cold-reader proofread, citation check and final readiness review.", ask:"Proofread {chosen} for a cold reader and check all facts", alt:{ label:"Ask for a change", change:true } },
  },
  learning:{
    idea:{ step:"lessons", kind:"Lessons", title:"Create the lessons", why:"Builds clear step-by-step lessons following the agreed course map.", ask:"Create the step-by-step lessons from the accepted map", alt:{ label:"Adjust the map first", change:true } },
    plan:{ step:"lessons", kind:"Lessons", title:"Create the lessons", why:"Builds clear step-by-step lessons following the agreed course map.", ask:"Create the step-by-step lessons from the accepted map", alt:{ label:"Adjust the map first", change:true } },
    map:{ step:"lessons", kind:"Lessons", title:"Create the lessons", why:"Builds clear step-by-step lessons following the agreed course map.", ask:"Create the step-by-step lessons from the accepted map", alt:{ label:"Adjust the map first", change:true } },
    lessons:{ step:"practice", kind:"Practice", title:"Add quiz and flashcards", why:"Generates spaced-repetition practice and runs a cold-beginner check.", ask:"Create quiz questions and flashcards for these lessons", alt:{ label:"Ask for a change", change:true } },
    practice:{ step:"review", kind:"Review", title:"Set up a review plan", why:"Creates a concise spaced-repetition schedule to retain what you learned.", ask:"Create a spaced-repetition review plan for this topic", alt:{ label:"Ask for a change", change:true } },
  },
  general:{
    idea:{ step:"check", kind:"Check", title:"Run a final check", why:"Verifies the deliverable against every requirement before you wrap up.", ask:"Run a final acceptance check on {chosen}", alt:{ label:"Ask for a change", change:true } },
    do:{ step:"check", kind:"Check", title:"Run a final check", why:"Verifies the deliverable against every requirement before you wrap up.", ask:"Run a final acceptance check on {chosen}", alt:{ label:"Ask for a change", change:true } },
    build:{ step:"check", kind:"Check", title:"Run a final check", why:"Verifies the deliverable against every requirement before you wrap up.", ask:"Run a final acceptance check on {chosen}", alt:{ label:"Ask for a change", change:true } },
  },
};

// Which stages in each playbook ask the user for a key deliverable decision (pick 1 / None of these)
// and how recovery works when the user declines a batch.
// Modes: "fork" (ask on rendered deliverables), "multi" (ask only when 2+ alternatives exist).
const PLAYBOOK_DECISION_RULES = {
  feature:{
    stages:{ design:"fork", plan:"multi" },
    decline:{
      title:"Try another direction",
      why:"Share what missed, or click once to explore fresh options.",
      chips:["Simpler", "Bolder", "Closer to what’s there"],
      ask:"None of the previous options ({declined}) worked. Explore a fresh direction instead.",
    },
  },
  design:{
    stages:{ idea:"fork", design:"fork", changes:"multi" },
    decline:{
      title:"Try another direction",
      why:"Share what missed, or click once to explore fresh design directions.",
      chips:["Simpler", "Bolder", "Closer to what’s there"],
      ask:"None of the previous design options ({declined}) worked. Propose a fresh direction instead.",
    },
  },
  document:{
    stages:{ outline:"multi", draft:"fork" },
    decline:{
      title:"Try another draft",
      why:"Share what missed, or click once for a different angle.",
      chips:["Shorter", "More concrete", "Different angle"],
      ask:"None of the previous document options ({declined}) worked. Try a different approach.",
    },
  },
  slides:{
    stages:{ outline:"fork", slides:"fork" },
    decline:{
      title:"Try another storyline",
      why:"Share what missed, or click once for a fresh deck direction.",
      chips:["Tighter story", "More visual", "Executive summary"],
      ask:"None of the previous slide options ({declined}) worked. Propose a fresh storyline instead.",
    },
  },
  research:{
    stages:{ decide:"fork" },
    decline:{
      title:"Reframe the recommendation",
      why:"Share what was missing or ask for a different angle.",
      chips:["More concrete", "Check another option", "Simpler trade-offs"],
      ask:"None of the previous recommendations ({declined}) fit. Reframe the options and trade-offs.",
    },
  },
  data:{
    stages:{ build:"fork" },
    decline:{
      title:"Try another breakdown",
      why:"Share what view you want instead.",
      chips:["Simpler view", "Different metrics", "Executive summary"],
      ask:"None of the previous analysis views ({declined}) fit. Build a clearer breakdown instead.",
    },
  },
  learning:{
    stages:{ map:"multi", lessons:"fork" },
    decline:{
      title:"Try another teaching style",
      why:"Share what would help you learn faster.",
      chips:["More examples", "Shorter steps", "Start simpler"],
      ask:"None of the previous lesson options ({declined}) fit. Try a different teaching approach.",
    },
  },
  fix:{
    stages:{},
    decline:{
      title:"Try another approach",
      why:"Share what missed so the next attempt takes a different route.",
      chips:["Simpler fix", "Check root cause"],
      ask:"Try a different approach instead of {declined}.",
    },
  },
  general:{
    stages:{},
    decline:{
      title:"Try another direction",
      why:"Share what missed, or click once to explore a different option.",
      chips:["Simpler", "More detailed", "Different angle"],
      ask:"None of the previous options ({declined}) worked. Try a different direction instead.",
    },
  },
};

function decisionRuleFor(playbookId) {
  return PLAYBOOK_DECISION_RULES[String(playbookId || "general")] || PLAYBOOK_DECISION_RULES.general;
}

function nextStepFor(playbookId, stageId) {
  const pb = PLAYBOOK_NEXT_STEPS[String(playbookId || "general")] || PLAYBOOK_NEXT_STEPS.general;
  return pb?.[String(stageId || "")] || null;
}

module.exports = { createPlaybooks, classifyPlaybook, extractSignals, factProfile, BUILT_IN_PLAYBOOKS, PLAYBOOK_NEXT_STEPS, PLAYBOOK_DECISION_RULES, decisionRuleFor, nextStepFor, MAX_STAGE_SKILLS, MAX_GATE_CHALLENGERS };
