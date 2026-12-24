"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");
const Skills = require("../../modules/skills/skills.js");
const Challengers = require("../../modules/skills/challengers.js");
const Playbooks = require("../../modules/skills/playbooks.js");
const Workflows = require("../../modules/workflows/workflows.js");
const HelperDb = require("../../modules/skills/helper-db.js");
const Lexicon = require("../../packages/language/helper-lexicon.js");
const LegacyFlags = require("../../modules/projects/legacy-flags.js");

const hashText = s => crypto.createHash("sha256").update(String(s || "").replace(/\r\n?/g, "\n").trim()).digest("hex").slice(0, 16);

const PREV_DESIGN_A_WEB_PAGE = [
  "Identify what visitors come to do and the information they need first. Design around that task, using the existing visual language or supplied references when available.",
  "Choose typography, spacing, and hierarchy that fit the subject. Make the main action easy to find and ensure clean layout at both desktop (1440px) and phone (375px) widths.",
  "Open the live rendered page and try its primary action and keyboard access before finishing.",
].join("\n");

const PREV_DISTINCT_DESIGN = [
  "Where the product already has a look, follow it exactly: its colours, type, spacing and components. The rest of this Skill is for the choices that are still free.",
  "",
  "Start from the subject. Say what the product is, who uses the page and what the page's one job is. The words, images and materials of that subject's world are where the design comes from.",
  "",
  "Plan before building:",
  "",
  "- Colour: four to six named values, with one accent used sparingly.",
  "- Type: one family or two clearly different ones, each with a role, and a clear scale. Lines under about 80 characters.",
  "- Layout: one sentence and a rough sketch; say how content aligns.",
  "- The one memorable thing on the page. Everything else stays quiet around it.",
  "",
  "Then read the plan against the brief. Whatever you would have chosen for any similar page, change it, and say what you changed. Signs of a default: a cream page with a serif headline and a clay accent; a near-black page with one acid accent; identical rounded cards with the same soft shadow; an all-caps label above every heading; one headline word in italics or another colour; numbered markers on things that are not a sequence; an arrow added to every link.",
  "",
  "While building:",
  "",
  "- Structure carries meaning. A border, a number or a divider is there because it tells the reader something.",
  "- Motion only where it answers what the person did, or once to draw the eye.",
  "- Words are part of the design. Name things as the user does, say exactly what a button does, and keep one name for one action through the whole flow. Sentence case, no filler.",
  "- An empty or failed state tells the person what happened and what to do next.",
  "- The floor, without announcing it: works down to phone width, keyboard focus visible, reduced motion respected, text readable against its background.",
  "",
  "Look at your own page as you go: take a screenshot, find what looks generic or broken, and fix it.",
].join("\n");

const PREV_UI_DESIGN_CHALLENGER = [
  "Check the rendered screens this work made or changed for objective UI craft defects (open them and look; never judge from code alone; leave personal taste alone).",
  "- Alignment & spacing: edges, baselines, and columns that almost line up; uneven padding between sibling controls.",
  "- Words & hierarchy: repeated titles/subtitles, truncated labels, typos, unclear primary action, too many competing borders.",
  "- States & contrast: unreadable light/dark contrast, broken hover/focus/disabled states, placeholder text or debug leftovers.",
].join("\n");

async function until(find, what = "the Work") {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function makeServiceFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "plain-ui-svc-"));
  const script = path.join(root, "runner.cjs");
  const calls = [];
  const plans = [];
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:"fixture" });
  say({ type:"assistant", message:{ id:plan.promptFile, model:"fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result || "Done." }] } });
  setTimeout(() => { say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." }); process.stdin.unref(); }, plan.delay || 1);
});`);
  const agents = {
    available:() => [{ id:"fake", name:"Fake", available:true }],
    command:(agent, { workdir, resume }) => {
      const plan = { session:`session-${calls.length + 1}`, ...(plans.shift() || {}), promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };
  const directory = path.join(root, "state");
  const service = new Service({ directory, agents, autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  const project = service.store.create({ name:"Plain UI test", docsPath:path.join(root, "docs") });
  project.follow = false;
  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const rest = slug => until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working" && doc(slug), "the Line to come to rest");
  return { service, project, calls, plans, doc, rest, directory, root };
}

test("zero-hardcoding invariant: plain UI request gets zero anti-slop prompts and zero UI Challengers; opt-in helpers & workflows deliver upgraded guidance", async t => {
  assert.equal(LegacyFlags.helperMatching, false, "helperMatching stays false");
  assert.equal(LegacyFlags.playbookAutoFill, false, "playbookAutoFill stays false");

  const f = makeServiceFixture(t);
  const { service, project } = f;

  const dwp = service.skills.get("design-a-web-page");
  const dd = service.skills.get("distinct-design");
  assert.ok(dwp && dd, "both UI skills exist");
  assert.equal(dwp.always, false);
  assert.equal(dwp.autopilotAlways, false);
  assert.equal(dd.always, false);
  assert.equal(dd.autopilotAlways, false);

  // 1. Plain UI request with NO picked Skill, NO picked Challenger, NO Make template, workflows:false.
  f.plans.push({ result:"Built plain landing page." });
  const plain = await service.request(project, {
    text:"Build a landing page for an indie coffee roaster.",
    topic:"new",
    agent:"fake",
    workflows:false,
  });
  await until(() => f.calls.length === 1, "plain UI run");
  await f.rest(plain.slug);
  assert.equal(f.calls.length, 1, "zero UI Challengers ran on plain UI request");
  const plainPrompt = f.calls[0].prompt();
  assert.doesNotMatch(plainPrompt, /<skill name=/);
  assert.doesNotMatch(plainPrompt, /<challenger name=/);
  assert.doesNotMatch(plainPrompt, /stock AI defaults|anti-slop|tabular-nums|faux-italic|blur orbs|gradient-clipped|Swap in a competitor|Style precedence/i);

  // 2. Opt-in Skill: design-a-web-page delivers style-neutral baseline.
  f.plans.push({ result:"Designed page." });
  const withDwp = await service.request(project, {
    text:"Build a landing page for an indie coffee roaster.",
    topic:"new",
    agent:"fake",
    workflows:false,
    skills:["design-a-web-page"],
  });
  await until(() => f.calls.length === 2, "design-a-web-page run");
  await f.rest(withDwp.slug);
  const dwpPrompt = f.calls[1].prompt();
  assert.match(dwpPrompt, /<skill name="Design a web page">/);
  assert.match(dwpPrompt, /stock AI defaults/);
  assert.match(dwpPrompt, /Never invent endorsements/);
  assert.match(dwpPrompt, /tabular-nums/);
  assert.match(dwpPrompt, /never faux-italic/);

  // 3. Opt-in Skill: distinct-design delivers v1.1.0 guidance.
  f.plans.push({ result:"Designed distinct page." });
  const withDd = await service.request(project, {
    text:"Redesign our billing page.",
    topic:"new",
    agent:"fake",
    workflows:false,
    skills:["distinct-design"],
  });
  await until(() => f.calls.length === 3, "distinct-design run");
  await f.rest(withDd.slug);
  const ddPrompt = f.calls[2].prompt();
  assert.match(ddPrompt, /<skill name="Distinct design">/);
  assert.match(ddPrompt, /Swap in a competitor's name/);
  assert.match(ddPrompt, /upright CJK text \(never faux-italic\)/);
  assert.match(ddPrompt, /decorative blur shapes standing in for the product/);
  assert.match(ddPrompt, /aligned tabular figures/);

  // 4. Opt-in Challenger: ui-design delivers precedence- & impact-gated brief.
  f.plans.push({ result:"Built screen." }, { result:"No defects found.\nNot checked: none.\nChallenge: nothing to fix" });
  const withChl = await service.request(project, {
    text:"Build a settings dialog.",
    topic:"new",
    agent:"fake",
    workflows:false,
    challengers:["ui-design"],
  });
  await until(() => f.calls.length === 5, "ui-design challenger run");
  await f.rest(withChl.slug);
  const chlPrompt = f.calls[4].prompt();
  assert.match(chlPrompt, /<challenger name="UI design"/);
  assert.match(chlPrompt, /Style precedence:/);
  assert.match(chlPrompt, /Aesthetic resemblance alone is never a finding\./);
  assert.match(chlPrompt, /source unverified/);
  assert.match(chlPrompt, /faux-italic CJK text/);
  assert.match(chlPrompt, /Tag mild copy or aesthetic suggestions `\[note\]` at most\./);

  // 5. Opt-in Workflow: quick-design delivers distinct-design v1.1.0.
  f.plans.push({ result:"Delivered quick design." });
  const withQuickWf = await service.request(project, {
    text:"Design a pricing page.",
    topic:"new",
    agent:"fake",
    workflow:"quick-design",
  });
  await until(() => f.calls.length === 6, "quick-design workflow run");
  await f.rest(withQuickWf.slug);
  const quickWfPrompt = f.calls[5].prompt();
  const quickWfActive = fs.readFileSync(path.join(project.docsPath, ".penecho", "workflows", "quick-design.md"), "utf8");
  assert.match(quickWfPrompt + "\n" + quickWfActive, /Swap in a competitor's name/);
  assert.match(quickWfPrompt + "\n" + quickWfActive, /upright CJK text \(never faux-italic\)/);

  // 6. Opt-in Workflow: ui-design delivers distinct-design v1.1.0 in Step 1 and ui-review v1.1.0 in Step 2.
  f.plans.push(
    { result:"Built the UI design." },
    { result:"Looks clean.\nNot checked: none.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const withUiWf = await service.request(project, {
    text:"Design a checkout flow.",
    topic:"new",
    agent:"fake",
    workflow:"ui-design",
  });
  await until(() => f.calls.length === 8, "ui-design workflow review run");
  await f.rest(withUiWf.slug);
  const uiWfStep2Prompt = f.calls[7].prompt();
  assert.match(uiWfStep2Prompt, /unrelated competitor/);
  assert.match(uiWfStep2Prompt, /source unverified/);
  assert.match(uiWfStep2Prompt, /faux-italic CJK/);
});

test("auto-upgrades untouched pre-upgrade skills.json and challengers.json with changed:false while preserving user-modified copies", t => {
  assert.equal(hashText(PREV_DESIGN_A_WEB_PAGE), "b3d383dad8955c66");
  assert.equal(hashText(PREV_DISTINCT_DESIGN), "617df65dde466a68");
  assert.equal(hashText(PREV_UI_DESIGN_CHALLENGER), "c1e8ca647dd7facf");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anti-slop-mig-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));

  // Untouched pre-upgrade saved copies.
  fs.writeFileSync(path.join(dir, "skills.json"), JSON.stringify({
    skills:[
      {
        id:"design-a-web-page",
        builtIn:"design-a-web-page",
        name:"Design a web page",
        text:PREV_DESIGN_A_WEB_PAGE,
        stage:"make",
        sub:"Screens",
        kinds:["design", "code"],
        auto:true,
        autopilotAlways:false,
        applies:"When building or redesigning web pages, screens, UI prototypes, or interactive tools.",
        practice:"uses visual hierarchy & live checks",
        example:"Built the booking screen with clean spacing, clear primary CTA, and verified desktop + 375px phone layouts.",
        keywords:["web page", "webpage", "landing page", "pricing", "ui", "ux", "layout", "responsive", "mockup", "prototype", "wireframe", "frontend", "网页", "页面设计", "界面", "原型", "布局"],
        always:false,
        uses:4,
        helped:2,
      },
      {
        id:"distinct-design",
        builtIn:"distinct-design",
        name:"Distinct design",
        text:PREV_DISTINCT_DESIGN,
        stage:"make",
        sub:"",
        kinds:["any"],
        auto:true,
        autopilotAlways:false,
        applies:"Make deliberate choices of palette, type and layout for this subject, not the defaults any page would get.",
        practice:"",
        example:"",
        keywords:[],
        always:false,
        uses:1,
        helped:0,
      },
    ],
    known:[...Skills.BUILT_IN.map(b => b.id), "distinct-design"],
  }));

  fs.writeFileSync(path.join(dir, "challengers.json"), JSON.stringify({
    challengers:[
      {
        id:"ui-design",
        builtIn:"ui-design",
        name:"UI design",
        brief:PREV_UI_DESIGN_CHALLENGER,
        stage:"make",
        sub:"Screens",
        kinds:["design", "code"],
        auto:true,
        applies:"When the work creates or edits screens, HTML emails, prototypes, or UI components.",
        practice:"catches alignment, overlap & leftovers",
        example:"Caught duplicate headings and dark-mode contrast hiding the dark logo mark inside an email template.",
        keywords:["design", "visual", "alignment", "spacing", "contrast", "dark mode", "typography", "css", "style", "email", "界面设计", "视觉", "对齐", "暗黑模式", "排版"],
        runBy:"",
        runs:2,
        found:1,
        helped:1,
        falseAlarms:0,
        naStreak:0,
      },
    ],
    known:Challengers.BUILT_IN.map(b => b.id),
  }));

  const skills = Skills.createSkills({ directory:dir });
  const dwpView = skills.view(skills.get("design-a-web-page"));
  const ddView = skills.view(skills.get("distinct-design"));
  assert.match(dwpView.text, /stock AI defaults/);
  assert.equal(dwpView.changed, false, "upgraded design-a-web-page is not marked changed");
  assert.equal(dwpView.always, false);
  assert.equal(dwpView.autopilotAlways, false);
  assert.equal(dwpView.uses, 4);

  assert.match(ddView.text, /Swap in a competitor's name/);
  assert.equal(ddView.sub, "Screens");
  assert.deepEqual(ddView.kinds, ["design", "code"]);
  assert.equal(ddView.practice, "creates a subject-specific visual direction · zero AI-slop clichés");
  assert.ok(ddView.keywords.includes("remove ai slop") && ddView.keywords.includes("去ai味"));
  assert.equal(ddView.changed, false, "upgraded distinct-design is not marked changed");
  assert.equal(ddView.always, false);
  assert.equal(ddView.autopilotAlways, false);
  assert.equal(ddView.uses, 1);

  const challengers = Challengers.createChallengers({ directory:dir });
  const uiView = challengers.view(challengers.get("ui-design"));
  assert.match(uiView.brief, /Style precedence:/);
  assert.match(uiView.brief, /source unverified/);
  assert.equal(uiView.changed, false, "upgraded ui-design challenger is not marked changed");
  assert.equal(uiView.runs, 2);

  // User-modified copies must be preserved and marked changed:true.
  const customDir = fs.mkdtempSync(path.join(os.tmpdir(), "anti-slop-custom-"));
  t.after(() => fs.rmSync(customDir, { recursive:true, force:true }));
  fs.writeFileSync(path.join(customDir, "skills.json"), JSON.stringify({
    skills:[
      { id:"design-a-web-page", builtIn:"design-a-web-page", name:"Design a web page", text:"My custom web page rules.", always:false },
      { id:"distinct-design", builtIn:"distinct-design", name:"Distinct design", text:"My custom distinct rules.", sub:"Custom", kinds:["design"], practice:"my practice", keywords:["custom-kw"], always:false },
    ],
    known:[...Skills.BUILT_IN.map(b => b.id), "distinct-design"],
  }));
  fs.writeFileSync(path.join(customDir, "challengers.json"), JSON.stringify({
    challengers:[
      { id:"ui-design", builtIn:"ui-design", name:"UI design", brief:"My custom UI design review brief." },
    ],
    known:Challengers.BUILT_IN.map(b => b.id),
  }));
  const customSkills = Skills.createSkills({ directory:customDir });
  assert.equal(customSkills.get("design-a-web-page").text, "My custom web page rules.");
  assert.equal(customSkills.view(customSkills.get("design-a-web-page")).changed, true);
  assert.equal(customSkills.get("distinct-design").text, "My custom distinct rules.");
  assert.deepEqual(customSkills.get("distinct-design").keywords, ["custom-kw"]);
  assert.equal(customSkills.view(customSkills.get("distinct-design")).changed, true);

  const customChls = Challengers.createChallengers({ directory:customDir });
  assert.equal(customChls.get("ui-design").brief, "My custom UI design review brief.");
  assert.equal(customChls.view(customChls.get("ui-design")).changed, true);
});

test("distinct-design.md v1.1.0 and ui-review.md v1.1.0 parse and validate cleanly in workflow bundles", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anti-slop-wf-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));

  const ddPath = path.join(__dirname, "../../modules/workflows/library/_shared/skills/distinct-design.md");
  const ddParsed = Workflows.parseHelperFile(fs.readFileSync(ddPath, "utf8"), { kind:"skill", expectedId:"distinct-design" });
  assert.equal(ddParsed.id, "distinct-design");
  assert.equal(ddParsed.version, "1.1.0");
  assert.equal(ddParsed.stage, "make");
  assert.equal(ddParsed.sub, "Screens");
  assert.deepEqual(ddParsed.kinds, ["design", "code"]);
  assert.match(ddParsed.source, /anthropic/i);
  assert.match(ddParsed.license, /Apache-2\.0/);

  const uiRevPath = path.join(__dirname, "../../modules/workflows/library/ui-design/second-opinions/ui-review.md");
  const uiRevParsed = Workflows.parseHelperFile(fs.readFileSync(uiRevPath, "utf8"), { kind:"second-opinion", expectedId:"ui-review" });
  assert.equal(uiRevParsed.id, "ui-review");
  assert.equal(uiRevParsed.version, "1.1.0");
  assert.match(uiRevParsed.brief, /unrelated competitor/);
  assert.match(uiRevParsed.brief, /8\. Check visible claims and visual direction:/);
  assert.match(uiRevParsed.brief, /faux-italic CJK/);

  const store = Workflows.createWorkflows({ directory:dir });
  for (const wfId of ["ui-design", "quick-design"]) {
    const view = store.views().find(v => v.id === wfId);
    assert.equal(view.valid, true, `${wfId} should be valid`);
    const bundle = store.exportBundle(wfId);
    const check = Workflows.validateBundle(bundle);
    assert.equal(check.ok, true, `${wfId} bundle should validate: ${JSON.stringify(check.errors)}`);
  }
});

test("helper-lexicon, helper-db, and playbooks match 8-language anti-slop UI asks, block prose false positives, and avoid slot eviction", t => {
  // Lexicon structure checks.
  assert.ok(
    Lexicon.SIBLING_GROUPS.some(g => g.length === 2 && g.includes("design-a-web-page") && g.includes("distinct-design")),
    "separate sibling pair [design-a-web-page, distinct-design]"
  );
  assert.ok(
    Lexicon.SIBLING_GROUPS.some(g => g.length === 2 && g.includes("design-a-web-page") && g.includes("design-every-state")),
    "existing pair [design-a-web-page, design-every-state] remains unmerged"
  );
  const ddAliases = Lexicon.HELPER_ALIASES["distinct-design"] || [];
  assert.ok(ddAliases.length >= 20, "8-language narrow aliases populated");
  for (const forbidden of ["generic", "distinct", "taste", "craft", "质感", "避免模板化设计"]) {
    assert.ok(!ddAliases.includes(forbidden), `alias list must not contain "${forbidden}"`);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anti-slop-db-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const skills = Skills.createSkills({ directory:dir });
  const challengers = Challengers.createChallengers({ directory:dir });
  const playbooks = Playbooks.createPlaybooks({ directory:dir });
  const hdb = HelperDb.createHelperDb({
    directory:dir,
    skills,
    challengers,
    playbooks,
    builtInSkills:Skills.BUILT_IN,
    builtInChallengers:Challengers.BUILT_IN,
  });
  t.after(() => hdb.close());

  // 8-language explicit anti-slop UI asks should match distinct-design cleanly in suggest mode.
  const positivePrompts = [
    ["EN remove ai slop", "Redesign the landing page and remove ai slop"],
    ["EN no ai slop", "Build a dashboard UI with no ai slop"],
    ["EN avoid generic ai look", "Avoid generic AI look on our pricing page"],
    ["EN de-ai", "De-ai the design of this settings page"],
    ["ZH-Hans 去AI味+页面", "帮我给这个登录页面去 AI 味"],
    ["ZH-Hans 去掉页面AI感", "去掉页面AI感，重新设计首页"],
    ["ZH-Hans 不要AI味界面", "不要AI味界面，做一个简洁的控制台页面"],
    ["ZH-Hant 改善罐頭式介面", "改善罐頭式介面，重做儀表板頁面"],
    ["JA AIっぽいデザインを改善", "このランディングページのAIっぽいデザインを改善してほしい"],
    ["JA 量産型UIを避ける", "量産型UIを避ける形で画面デザインを作って"],
    ["KO AI 느낌 나는 디자인 개선", "이 대시보드 화면의 AI 느낌 나는 디자인 개선해줘"],
    ["KO 양산형 UI 탈피", "양산형 UI 탈피해서 랜딩 페이지 디자인해줘"],
    ["ES quitar aspecto generico", "Quitar el aspecto genérico de IA en la página de inicio"],
    ["FR enlever style IA", "Enlever le style IA de l'interface sur cette page"],
    ["FR eviter look IA", "Éviter le look IA générique pour la page d'accueil"],
    ["DE KI-Look entfernen", "KI-Look der Oberfläche entfernen und die Seite neu gestalten"],
    ["DE generisches KI-Design vermeiden", "Generisches KI-Design vermeiden auf der Startseite"],
  ];
  for (const [label, prompt] of positivePrompts) {
    const res = hdb.match({ text:prompt, mode:"suggest" });
    assert.ok(
      res.suggested.skills.some(s => s.id === "distinct-design"),
      `${label} should suggest distinct-design (got: ${JSON.stringify(res.suggested.skills.map(s => s.id))})`
    );
  }

  // Non-UI prose asks with bare ambiguous phrases must NOT match distinct-design.
  for (const proseAsk of [
    "给这篇文章去 AI 味",
    "帮我给这篇文章去ai味",
    "把这篇博客去除AI味",
    "unslop this essay and tighten the prose",
    "帮我给这篇文章反平均润色一下",
    "避免模板化设计",
  ]) {
    const sug = hdb.match({ text:proseAsk, mode:"suggest" });
    assert.ok(
      !sug.suggested.skills.some(s => s.id === "distinct-design"),
      `"${proseAsk}" must NOT suggest distinct-design (got: ${JSON.stringify(sug.suggested.skills.map(s => s.id))})`
    );
  }

  // Slot-preservation checks when playbookAutoFill is enabled.
  const prevAutoFill = LegacyFlags.playbookAutoFill;
  LegacyFlags.playbookAutoFill = true;
  try {
    // 1. Direct playbooks.equipForAsk with reservedSkillId:"distinct-design" — zero eviction on Design and Feature.
    const designEquip = playbooks.equipForAsk({
      text:"Redesign our landing page and remove ai slop",
      skills:skills.views(),
      challengers:challengers.views(),
      autopilot:true,
      reservedSkillId:"distinct-design",
    });
    assert.deepEqual(
      designEquip.skills.map(s => s.id),
      ["distinct-design", "follow", "design-every-state"],
      "Design playbook keeps follow and design-every-state when distinct-design is equipped"
    );

    const featureEquip = playbooks.equipForAsk({
      text:"Implement a new billing dashboard UI and remove ai slop",
      skills:skills.views(),
      challengers:challengers.views(),
      autopilot:true,
      classifiedOverride:{
        ...playbooks.classifyPlaybook("Implement a new billing dashboard UI and remove ai slop"),
        id:"feature",
        kind:"code",
        touchesUi:true,
      },
      reservedSkillId:"distinct-design",
    });
    assert.deepEqual(
      featureEquip.skills.map(s => s.id),
      ["distinct-design", "design-every-state", "done-when-list"],
      "UI-touching Feature playbook keeps design-every-state and done-when-list when distinct-design is equipped"
    );

    // 2. End-to-end helper-db.match(mode:"fill"): playbook defaults do not consume the reserved specialist slot.
    const designFill = hdb.match({
      text:"Redesign the landing page and remove ai slop",
      mode:"fill",
      autopilot:true,
    });
    assert.equal(designFill.playbook.id, "design");
    assert.deepEqual(
      designFill.skills.map(s => s.id),
      ["distinct-design", "follow", "design-every-state"],
      "helper-db fill mode selects distinct-design into the reserved slot on Design asks"
    );

    const featureFill = hdb.match({
      text:"去掉页面AI感，重新设计首页",
      mode:"fill",
      autopilot:true,
    });
    assert.equal(featureFill.playbook.id, "feature");
    assert.deepEqual(
      featureFill.skills.map(s => s.id),
      ["distinct-design", "design-every-state", "done-when-list"],
      "helper-db fill mode selects distinct-design into the reserved slot on UI-touching Feature asks"
    );

    // Non-UI prose ask in fill mode must also not equip or suggest distinct-design.
    const proseFill = hdb.match({ text:"给这篇文章去 AI 味", mode:"fill", autopilot:true });
    assert.ok(!proseFill.skills.some(s => s.id === "distinct-design"), "fill mode blocks distinct-design on prose ask");
    assert.ok(!proseFill.suggested.skills.some(s => s.id === "distinct-design"), "fill mode suggest blocks distinct-design on prose ask");
  } finally {
    LegacyFlags.playbookAutoFill = prevAutoFill;
  }
});
