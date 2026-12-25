"use strict";
// What workflow step a job belongs to, read from its own words (PE-1085, 1.5.2):
// plan, research, design, build, check, or write.
// Pure keyword and pattern rules — zero model calls, instant, deterministic — so PenEcho Auto
// picks the strongest & fastest agent for each step of the workflow.
const { hasCodeNegation, foldTradToSimp, foldRegional, stripDiacritics, findPhrase } = require("./helper-text.js");
const { JOB_KIND_CUES, JOB_KIND_CLOSERS, MULTILINGUAL_QUESTION_RE } = require("./helper-lexicon.js");
const KINDS = ["plan", "research", "design", "build", "check", "write"];

// Backward-compatible mapping from historical/legacy kinds to the 6 step-aligned categories.
const LEGACY_KIND_MAP = {
  code:"build",
  fix:"build",
  chat:"plan",
  idea:"plan",
  docs:"write",
  doc:"write",
  learn:"write",
  learning:"write",
  test:"check",
  tests:"check",
  verify:"check",
  audit:"check",
  slides:"design",
  data:"research",
};

// Outbound mapping when talking to older Cloud endpoints that still key on the 5 legacy buckets.
const CLOUD_KIND_MAP = {
  plan:"chat",
  research:"research",
  design:"design",
  build:"code",
  check:"code",
  write:"docs",
};

function canonicalKind(value) {
  const k = String(value || "").trim().toLowerCase();
  if (!k || k === "review") return "";
  if (KINDS.includes(k)) return k;
  return LEGACY_KIND_MAP[k] || "";
}

function cloudKind(value) {
  const k = canonicalKind(value);
  return k ? (CLOUD_KIND_MAP[k] || k) : "";
}

// kind, points, pattern. 3: the word nearly says it alone. 2: a usual word for it. 1: it only leans that way.
// Below zero: the words rule the kind out ("do not change any code").
// Each different word a pattern finds counts once (three at most), so a long pasted log counts as a few words, not as hundreds.
const SIGNALS = [
  // ----- plan: ideas, architecture, specs, roadmaps, decisions, Q&A -----
  ["plan", 3, /\b(?:architect(?:ure|ural)?|roadmaps?|project plan|implementation plan|development plan|design doc|prd|rfc|strategy|strategic|milestones?|trade[- ]?offs?|brainstorm\w*|what do you think|what(?:'s| is) your (?:view|opinion|take)|(?:your|their) (?:opinions?|thoughts|views?|take)|let'?s (?:talk|discuss|plan)|talk (?:about|through)|discuss\w*|advice|advise|just answer|proposal only|plan first)\b/gi],
  ["plan", 3, /架构设计|架构方案|开发计划|实现方案|路线图|需求分析|产品规划|方案设计|头脑风暴|你觉得|你怎么看|聊聊|聊一下|讨论|商量|给点建议|有什么建议/g],
  ["plan", 2, /\b(?:plan(?:s|ning)?|spec(?:ification)?s?|proposals?|approach|decision|decide|recommend\w*|suggest\w*|explain\w*|tell me|help me understand|what does [^.?!\n]{1,40} mean|thoughts on|ideas? for|any ideas?|pros and cons|should (?:i|we)|do you (?:think|agree|know)|workflow design|next steps?|prioriti[sz]\w*|scope|hello|hi there|thanks|thank you)\b/gi],
  ["plan", 2, /计划|规划|方案|架构|建议|想法|解释|讲讲|说说|告诉我|什么意思|怎么样|下一步|优先级|权衡|你好|谢谢/g],

  // ----- research: investigation, comparisons, root-cause, data analysis -----
  ["research", 3, /\b(?:research\w*|investigat\w*|benchmark\w*|compar(?:e|es|ed|ing|isons?)|literature|survey\w*|market (?:size|research|analysis)|competitors?|competitive|state of the art|root cause|feasibility|due diligence|case stud(?:y|ies)|deep dive|fact[- ]check\w*|look up|find out|look into|why|spreadsheet|excel|xlsx|csv|dataset|cohort|analytics|cashflow|forecast)\b/gi],
  ["research", 3, /调研|研究|调查|对比|比较|竞品|可行性|查一下|查查|查找|排查|定位问题|根因|数据分析|销售数据|统计分析|报表/g],
  ["research", 2, /\b(?:analy[sz]\w+|analysis|evaluat\w+|assess\w*|search (?:the web|online|for)|sources?|citations?|papers?|studies|trends?|measur\w*|alternatives|which (?:is|are|one is) (?:better|best|faster|cheaper)|versus|vs\.?|diagnos\w+|figure out|find (?:the )?(?:reason|cause)|what (?:is|are) the (?:difference|differences|options)|how (?:much|many)|is (?:it|this|that) (?:a bug|expected|normal|possible|correct))\b/gi],
  ["research", 2, /分析|评估|搜索|搜一下|资料|趋势|原因|哪个更好|哪个好|为什么|是否|会不会|表格|公式|预算|财务/g],

  // ----- design: UI/UX, visual pages, prototypes, canvas, slides/decks, 3D -----
  ["design", 3, /\b(?:ui|ux|mock-?ups?|wireframes?|prototyp\w+|redesign\w*|logos?|illustrat\w+|typograph\w+|colou?r (?:palette|scheme)s?|palettes?|figma|sketch(?:es)?|blender|3d|posters?|banners?|infographics?|diagrams?|flow ?charts?|moodboard|branding|brand identity|visual (?:design|style|identity)|look and feel|storyboard|artwork|design system|style guide|draw(?:ing|s|n)?|design (?:first|only)|other designs?|slides?|slide ?deck|deck|presentation|pptx?|powerpoint|keynote|pitch ?deck|investor deck)\b/gi],
  ["design", 3, /原型|界面设计|线框|配色|插画|海报|建模|草图|画一|画个|画出|画张|视觉|动效|示意图|流程图|架构图|设计稿|幻灯片|演示文稿|汇报材料|路演/g],
  ["design", 2, /\b(?:design(?:s|ed|ing)?|visual\w*|styl(?:e|es|ing)|theme|dark mode|spacing|alignment|fonts?|colou?r(?:s|ful)?|gradients?|shadows?|responsive|layouts?|icons?|animat\w+|canvas|images?|polish|beautiful|prett(?:y|ier)|aesthetic\w*|looks? (?:better|nicer|cleaner|modern|ugly|bad|wrong|odd)|exquisite|elegant)\b/gi],
  ["design", 2, /设计|布局|样式|风格|好看|美观|难看|字体|颜色|排版|主题|画布|图标|动画/g],

  // ----- build: writing, implementing, refactoring, or fixing code -----
  ["build", 3, /\b(?:bugs?|bugfix\w*|hotfix\w*|debug\w*|refactor\w*|stack ?traces?|traceback|pull requests?|merge conflicts?|compil\w+|linter|lint(?:s|ing)?|type ?errors?|regex\w*|typescript|javascript|python|golang|kotlin|node\.?js|sql|npm|pnpm|pip|cargo|docker\w*|kubernetes|codebase|source code|segfault|race conditions?|memory leaks?|null pointer|endpoints?|backend|back-end|frontend|front-end|middleware|webhooks?|websockets?|oauth|cron ?jobs?|env(?:ironment)? variables?|repo(?:sitory|sitories|s)?|github|gitlab|git|rebas\w+|ci\/cd|sdk|apis?)\b/gi],
  ["build", 3, /\b(?:build|create|make|add|write|code|implement)\b[^.?!\n]{0,40}\b(?:app|apps|web ?site|web ?app|component|extension|bot|game|widget|dashboard|scripts?|functions?|endpoint|plugin|parser|crawler|scraper|feature)\b/gi],
  ["build", 3, /\b[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|rb|php|cpp|cc|cs|swift|kt|sql|sh|css|scss|html|json|ya?ml|toml)\b/gi],
  ["build", 3, /```|\b\w+\(\)|\b[A-Z]\w*(?:Error|Exception|Warning)\b|\b(?:ENOENT|EACCES|ECONNREFUSED|ETIMEDOUT|SIGSEGV|SIGKILL)\b|\bexit code \d+|\bHTTP [45]\d\d\b|\bPR ?#\d+/g],
  ["build", 3, /代码|报错|重构|调试|编译|接口|函数|脚本|后端|前端|数据库|仓库|分支|合并|部署|崩溃|漏洞|程序/g],
  ["build", 2, /\b(?:fix(?:es|ed|ing)?|implement\w*|code[sd]?|coding|program(?:s|ming|med)?|scripts?|functions?|methods?|variables?|database|schema|migrations?|deploy\w*|builds?|ci|cli|commit(?:s|ted|ting)?|branch(?:es)?|merg(?:e|es|ed|ing)|crash\w*|exceptions?|optimi[sz]\w+|latency|cach(?:e|es|ed|ing)|modules?|librar(?:y|ies)|dependenc(?:y|ies)|plugins?|algorithms?|pars(?:e|er|ing)|queries|query|patch\w*|server|handler|callback|async|timeout|undefined|json|css|html|http|url|localhost|electron|feature flag|command line|terminal|shell|install\w*|config\w*|bundle|runtime|framework|syntax|revert\w*|rollback|memory|cpu)\b/gi],
  ["build", 2, /修复|修一下|实现|开发|优化|缓存|性能|算法|组件|插件|依赖|升级|提交|服务器|配置|安装|回滚/g],
  // A product change asked in everyday words.
  ["build", 1, /\b(?:add|remove|replace|rename|change|move|hide|show|enable|disable|support|allow|prevent|make it|make the|make sure|instead of|by default|should(?: not|n'?t)?|need(?:s)? to|when (?:i|user|users|the user|you) (?:click|open|type|press|select|start|close)\w*|doesn'?t work|not working|broken|fail(?:s|ed|ing|ure)?|errors?|slow|speed up|feature|features|button|setting|settings|sidebar|popup|dialog|menu|tab|page|click\w*|toggle|option|sync\w*|upload\w*|download\w*|import|export|log ?in|sign ?in|load\w*)\b/gi],
  ["build", 1, /添加|增加|加一个|加上|删除|去掉|改成|改为|替换|隐藏|显示|支持|默认|按钮|设置|页面|点击|失败|不工作|不能用|没反应|太慢/g],
  ["build", -4, /\b(?:do not|don'?t|no need to|not to|without|never) (?:\w+ ){0,2}?(?:implement\w*|cod(?:e|es|ing)|edit|modify|change)\b[^.?!\n]{0,30}|\b(?:read[- ]only|research only|design only|proposal only|no code changes?)\b/gi],
  ["build", -4, /不要(?:改|写|动|实现)代码|不要实现|先不要写|只(?:要|需要)?设计/g],

  // ----- check: second opinions, reviews, testing, verification, audits -----
  ["check", 3, /\b(?:code review|second opinion|acceptance review|regression review|plan review|security audit|accessibility check|screen walkthrough|unit tests?|e2e tests?|integration tests?|regression tests?|failing tests?|test suite|test coverage|smoke test|qa|quality check|verify (?:that|if|whether|the)|check for (?:bugs|issues|regressions|errors)|audit\w*|validate\w*)\b/gi],
  ["check", 3, /\b(?:add|write|run|fix|update|rerun)\b[^.?!\n]{0,20}\btests?\b|\btests? (?:fail\w*|pass\w*|are red|is red)/gi],
  ["check", 3, /代码审查|评审|验收|单元测试|回归测试|安全审计|核查|二次检查|检查一下|测试一下|自动化测试/g],
  ["check", 2, /\b(?:review(?:s|ed|ing)?|test(?:s|ed|ing)?|verif(?:y|ies|ied|ication)|confirm whether|pl(?:ea)?se? check|double[- ]?check|inspect(?:ion)?|check (?:if|whether|why|how|what|recent|this|the)|anything (?:wrong|unexpected)|regressions?|edge cases?|proofread\w*)\b/gi],
  ["check", 2, /检查|测试|验证|确认一下|看一下|复核|校对|审查|边界情况/g],

  // ----- write: documentation, guides, articles, copy, translation, learning -----
  ["write", 3, /\b(?:documentation|docs?|readme(?:\.md)?|changelog|release notes|meeting notes|minutes|write[- ]?ups?|blog ?posts?|articles?|essays?|newsletters?|press release|user (?:guide|manual)|tutorials?|handbook|faq|white ?paper|memo|cover letter|resume|translat\w+|flashcards?|note cards?|speech|curriculum|syllabus|course|lessons?|study plan|quiz)\b/gi],
  ["write", 3, /文档|说明书|笔记|纪要|博客|文章|邮件|翻译|润色|周报|日报|简历|教程|手册|讲稿|课程|闪卡|测验|学习计划/g],
  ["write", 2, /\b(?:document(?:s|ed|ing)?|notes?|summar(?:y|ies|i[sz]\w+)|draft\w*|rewrit\w+|reword\w*|copy ?writing|wording|outline|guide|reports?|emails?|letters?|announcements?|paragraphs?|grammar|headlines?|captions?|markdown|wiki|sub ?titles?|tagline|slogan|tone|teach me)\b/gi],
  ["write", 2, /总结|摘要|起草|撰写|写一篇|写一份|写个|报告|提纲|大纲|文案|标题|说明|教我/g],
];

// How the request opens says most: "Fix …", "Review …", "Compare …", "Draw …". After a polite start such as "please" or "can you".
const POLITE = /^\s*(?:(?:ok|okay|so|and|then|now|also|hi|hello|hey)[,.!]?\s+)*(?:(?:pls|please|plz|kindly)[,]?\s+)?(?:(?:can|could|would|will) you (?:pls |please )?|help (?:me )?(?:to )?|i (?:want|need|would like)(?: you)? to |let'?s |请|帮我|麻烦)?/i;
const OPENS = [
  ["build", 3, /^(?:fix|implement|build|refactor|debug|deploy|rebase|revert|merge|install|upgrade|optimi[sz]e|修复|实现|重构|开发)/i],
  ["build", 2, /^(?:add|remove|replace|rename|change|move|hide|show|enable|disable|update|delete|添加|增加|删除|去掉|改)/i],
  ["check", 3, /^(?:review|audit|verify|test|validate|qa|inspect|double[- ]?check|proofread|审查|评审|验收|测试|验证|审计|复核)/i],
  ["research", 3, /^(?:research|investigate|compare|analy[sz]e|find out|look up|look into|evaluate|benchmark|measure|diagnose|调研|研究|分析|对比|比较|查)/i],
  ["design", 3, /^(?:design|redesign|draw|sketch|prototype|mock ?up|illustrate|restyle|设计|重新设计|画)/i],
  ["plan", 3, /^(?:plan|architect|brainstorm|discuss|explain|tell me|suggest|recommend|advise|decide|answer|reply|规划|计划|讨论|建议|解释|讲讲|聊)/i],
  ["write", 2, /^(?:document|write|draft|summari[sz]e|translate|rewrite|teach|写|总结|翻译|起草|撰写|教)/i],
  // What the opening verb is to work on: "Update the docs…", "Redesign the deck…".
  ["design", 3, /^\w+ (?:the |a |an |our |my |this |these )?(?:[a-z0-9-]+ )?(?:slides?|deck|presentation|pptx?|ui|ux|page|layout|mockup|prototype)\b/i],
  ["write", 3, /^\w+ (?:the |a |an |our |my |this |these )?(?:[a-z0-9-]+ )?(?:docs?|documentation|readme|changelog|release notes|notes|article|essay|email|letter|wording|copy|text)\b/i],
];

// A question with nothing else to go on is plan/Q&A. One about something of yours ("will this…", "does our…") needs looking into: research.
const ASKS = /^(?:(?:what|how|who|when|where|which|why)\b|(?:do|does|did) (?:i|we|you|they|it|this|that|these|those|our|my)\b|(?:is|are|was|were|can|could|should|would|will|has|have) (?:i|we|you|they|it|this|that|these|those|there|the|our|my|your|any|a|an)\b)/i;
const ENDS = /[?？]\s*$/;
const YOURS = /\b(?:this|these|those|our|my|we|here|it|recent\w*|still|again|currently)\b|这个|这些|我们|我的|现在/i;
const MAKES = { diagram:"design", explorer:"design", slides:"design", ui:"design", card:"write", doc:"write" };
// Where a file is and what a link points to are names, not what is asked: only the last part of each stays.
const PLACES = /\bhttps?:\/\/\S+|(?:~|\b[A-Za-z]:)?(?:\/[\w.@%+~-]+){2,}/g;
// The request is in the first lines; what is pasted after it counts less the further down it is.
const NEAR = 240, FAR = 1200, SCAN = 6000, MOST = 3, ENOUGH = 2, USUAL = 1.5;
const QUESTION = "a question", YOUR_QUESTION = "a question about your own work", USUAL_HERE = "like most jobs in this project";

// Words that only ask: a question in them, and no sentence that also asks for something to be made or changed ("Why is it red? Fix it.").
const ASKS_ABOUT = /\b(?:check|explain|tell me|see|find out|look into|investigate|know|understand|wonder\w*)\b[^.?!]{0,40}?\b(?:why|how|what|which|whether|if|when|where|who)\b|为什么|为何|怎么回事|是否|有没有/i;
const ASKS_FOR = /^(?:make|create|generate|produce|turn|let|use|run|start|do (?!(?:i|we|you|they|it|this|that|these|those|our|my)\b)|让|用|使用|做|生成|创建|写个|加个)/i;
function onlyAsks(text) {
  const parts = foldTradToSimp(stripDiacritics(String(text || "").slice(0, FAR))).replace(PLACES, m => ` ${m.split("/").at(-1)} `)
    .split(/(?<=[.?!。？！;；])\s*|\n+|[,，]?\s+(?:and|then|so)\s+|[,，]\s*/i).map(x => x.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean);
  let asks = false;
  for (const part of parts) {
    const opening = part.replace(POLITE, "");
    if (ASKS_FOR.test(opening) || OPENS.slice(0, 2).concat(OPENS.filter(([kind]) => kind === "design" || kind === "write")).some(([,, pattern]) => pattern.test(opening))) return false;
    if (ASKS.test(opening) || ASKS_ABOUT.test(part) || (ENDS.test(part) && !/^\s*(?:(?:pls|please)\s+)?(?:can|could|would|will) you\b/i.test(part))) asks = true;
  }
  return asks;
}

// → { kind, from } where from lists what decided it, ready to show; kind is "" when the words do not say.
// make: the Make choice of the box (a deck or diagram is design, a doc is write). usual: what this project's jobs usually are, one more hint.
function jobKind(text, { make = null, usual = "" } = {}) {
  if (MAKES[make?.kind]) return { kind:MAKES[make.kind], from:[`Make: ${make.kind}`] };
  const rawSlice = String(text || "").slice(0, SCAN).replace(PLACES, m => ` ${m.split("/").at(-1)} `);
  const all = foldRegional(foldTradToSimp(stripDiacritics(rawSlice)));
  const allLower = all.toLowerCase();
  const found = new Map(KINDS.map(k => [k, []]));
  const weight = at => at < NEAR ? 1 : at < FAR ? 0.5 : 0.25;
  const add = (kind, word, points, at = 0) => found.get(kind).push({ word, at, points:points * weight(at) });
  const quoted = value => `“${value.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 32)}”`;
  for (const [kind, points, pattern] of SIGNALS) {
    const seen = new Set();
    for (const m of all.matchAll(pattern)) {
      const word = quoted(m[0]);
      if (seen.has(word)) continue;
      seen.add(word); add(kind, word, points, m.index);
      if (seen.size >= MOST) break;
    }
  }
  // 8-language curated cues (JA, KO, ES, FR, DE) with Unicode-safe phrase boundaries.
  for (const [kind, points, cues] of JOB_KIND_CUES) {
    const seen = new Set();
    for (const cue of cues) {
      const at = findPhrase(allLower, cue);
      if (at < 0) continue;
      const word = quoted(cue);
      if (seen.has(word)) continue;
      seen.add(word); add(kind, word, points, at);
      if (seen.size >= MOST) break;
    }
  }
  const opening = all.replace(POLITE, "");
  // Multilingual 8-language code-negation guard (ZH-Hant, JA, KO, ES, FR, DE, plus EN/ZH-Hans).
  if (hasCodeNegation(rawSlice) && !found.get("build").some(x => x.points < 0)) {
    add("build", "no code change", -4, 0);
  }
  for (const [kind, points, pattern] of OPENS) {
    const m = opening.match(pattern);
    if (m) add(kind, quoted(m[0]), points);
  }
  const firstParagraph = all.split(/\n\s*\n/)[0];
  for (const [kind, points, pattern] of JOB_KIND_CLOSERS) {
    const m = firstParagraph.match(pattern) || all.match(pattern);
    if (m) add(kind, quoted(m[0]), points, 0);
  }
  const starts = ASKS.test(opening) || MULTILINGUAL_QUESTION_RE.test(firstParagraph);
  const ends = ENDS.test(firstParagraph) || ENDS.test(all);
  const question = starts || ends;
  if (starts) add("plan", QUESTION, 2);
  if (ends) add("plan", QUESTION, 1);
  if (question && YOURS.test(all.slice(0, NEAR))) add("research", YOUR_QUESTION, 3.5);
  // What this project's jobs usually are says nothing about a question.
  const normUsual = canonicalKind(usual);
  const habit = normUsual && !question ? normUsual : "";
  const points = kind => found.get(kind).reduce((n, x) => n + x.points, 0), firstAt = kind => Math.min(...found.get(kind).map(x => x.at));
  // The most points, and enough of them. On a tie, generic plan Q&A gives way to a more specific step, then the kind its words name first.
  const pick = extra => {
    const scores = Object.fromEntries(KINDS.map(k => [k, points(k) + (k === extra ? USUAL : 0)]));
    const best = [...KINDS].sort((a, b) => scores[b] - scores[a] || (a === "plan") - (b === "plan") || firstAt(a) - firstAt(b))[0];
    return { scores, kind:scores[best] >= ENOUGH ? best : "" };
  };
  const words = pick(""), { scores, kind } = habit ? pick(habit) : words;
  // The project's usual kind is named only where it decided: the words alone said nothing, or something else.
  const usualToo = habit && (kind || habit) === habit && words.kind !== habit ? [USUAL_HERE] : [];
  if (!kind) return { kind:habit, from:usualToo, scores };
  const said = found.get(kind).filter(x => x.points > 0).sort((a, b) => b.points - a.points || a.at - b.at).map(x => x.word);
  // A word already inside one that is shown ("server" after "server.js") is not shown again.
  const bare = word => word.replace(/^“|”$/g, ""), shown = [...new Set(said)].filter((word, i, list) => !list.slice(0, i).some(w => bare(w).includes(bare(word))));
  return { kind, from:shown.slice(0, MOST).concat(usualToo), scores };
}

module.exports = { jobKind, onlyAsks, KINDS, LEGACY_KIND_MAP, CLOUD_KIND_MAP, canonicalKind, cloudKind };
