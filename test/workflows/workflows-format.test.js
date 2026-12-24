"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

const EXPECTED_SHIPPED = [
  "small-bug-fix", "quick-bug-fix", "coding", "feature-dev", "large-feature", "ui-design", "quick-design", "art",
  "finance", "study", "research", "slides", "document", "data", "goal-loop", "create-workflow",
];
const EXPECTED_AUTO_SHIPPED = EXPECTED_SHIPPED.filter(id => id !== "goal-loop");

function mkState(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-format-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

test("all shipped workflows parse valid with every Skill and Second opinion resolved and export valid bundles", t => {
  const dir = mkState(t);
  const store = Workflows.createWorkflows({ directory:dir });
  const views = store.views();
  const ids = views.map(v => v.id);
  for (const id of EXPECTED_SHIPPED) {
    assert.ok(ids.includes(id), `shipped workflow ${id} is present`);
    const v = views.find(x => x.id === id);
    assert.equal(v.valid, true, `${id} should be valid (got: ${v.error})`);
    assert.equal(v.enabled, true, `${id} should be enabled by default`);
    assert.equal(v.source, "shipped");
    // Quick design and quick bug fix are one step on purpose: no review round.
    const singleStep = id === "quick-design" || id === "quick-bug-fix";
    assert.ok(v.chain.length >= (singleStep ? 1 : 2), `${id} should have steps`);
    if (singleStep) assert.equal(v.chain.length, 1, `${id} stays one step`);

    // Export must produce a self-contained valid bundle.
    const bundle = store.exportBundle(id);
    const check = Workflows.validateBundle(bundle);
    assert.equal(check.ok, true, `exported bundle for ${id} should validate (errors: ${JSON.stringify(check.errors)})`);
    assert.equal(check.manifest.id, id);
  }
  const snap = store.snapshot();
  assert.equal(snap.canRun, true);
  assert.equal(snap.shownToAgent, EXPECTED_AUTO_SHIPPED.length);
  assert.deepEqual(snap.limits, { most:24, chars:4000 });
});

test("the choice adds under 100 tokens to a prompt and its ids carry hints only where the id may not say enough", t => {
  const store = Workflows.createWorkflows({ directory:mkState(t) });
  const docsPath = "/Users/someone/Documents/PenEcho/A project with a long name";
  const shipped = Workflows.listSays({ workflows:store.views(), docsPath });
  for (const id of EXPECTED_AUTO_SHIPPED) assert.match(shipped.text, new RegExp(` ${id}( |$)`));
  assert.doesNotMatch(shipped.text, /\bgoal-loop\b/, "manual-only goal-loop is excluded from agent workflow choice");
  // With 15 auto-selectable shipped workflows (16 total including manual-only goal-loop) and CHOICE_TOKENS = 116, the inline choice stays under 320 chars.
  assert.ok(shipped.text.length < 320, `${shipped.text.length} characters`);
  assert.match(shipped.text, /Docs folder's \.penecho\/workflows\/<id>\.md/);
  assert.doesNotMatch(shipped.text, /Not for:|<workflows>/);
  assert.match(shipped.text, /^PenEcho Workflows: start reply with <!-- penecho: workflow="<id>" --> \(or "none"\), then follow /, "only the marker chooses");

  const own = (id, description) => ({ id, description, notFor:"x", source:"mine", enabled:true, valid:true });
  const more = Workflows.listSays({ docsPath, workflows:[...store.views().slice(0, 4),
    own("triage", "Sort customer emails. Uses the inbox."),
    own("new-workflow", "Describe what kind of request should use this workflow."),
    { ...own("off-one", "Off."), enabled:false }] });
  assert.match(more.text, /triage \(Sort customer emails\)/);
  assert.doesNotMatch(more.text, /new-workflow|off-one/, "one nobody described yet, or turned off, is not offered");
  const again = Workflows.listSays({ workflows:store.views(), docsPath, alreadySent:true });
  assert.equal(again.hash, shipped.hash);
  assert.ok(again.text.length < 80);
});

test("a full list of people's own workflows stays under 100 tokens too, and every one can still be found", t => {
  const root = mkState(t), docsPath = path.join(root, "docs"), directory = path.join(root, "state");
  fs.mkdirSync(docsPath, { recursive:true });
  const store = Workflows.createWorkflows({ directory });
  const own = id => ({ id, description:`What ${id} is for.`, source:"mine", enabled:true, valid:true });
  // Each with what Claude's newest tokenizer counts for a list of these names alone (measured 2026-12-10): tokens, characters.
  const lists = {
    numbered:Array.from({ length:16 }, (_, i) => `custom-workflow-${String(i).padStart(2, "0")}`),
    plain:["weekly-status-report", "customer-email-triage", "pr-review-and-merge", "seo-blog-post", "investor-update-letter", "release-notes", "legal-contract-review", "translate-docs"],
    odd:["zqxjkvw-brtplk", "q8x7z2-99k1", "8848-2026-12-10", "a-b-c-d-e-f-g", "xiaohongshu-wenan", "gongzhonghao-paiban", "zhoubao-shengcheng", "x".repeat(64)],
  };
  for (const [name, ids] of Object.entries(lists)) {
    const list = ids.map(own), said = Workflows.listSays({ workflows:list, docsPath }), away = Workflows.listSays({ workflows:list, docsPath, handovers:new Map([[ids[1], {}]]) });
    assert.match(said.text, /\(more in _all\.md, or "none"\)/, name);
    for (const { text } of [said, away]) {
      const shown = text.slice(text.indexOf(".md: ") + 5).replace(/; marker only, then stop:|marker only, then stop:/, "");
      assert.ok(shown.trim().length > 0 && shown.length < 110, `${name}: ${shown}`);
    }
    assert.equal(said.count, ids.length);
  }
  const all = Workflows.selectForAgent(lists.numbered.map(own));
  assert.equal(all.chosen.length, 16);
  assert.equal(all.named.length + all.hidden, 16);
  assert.deepEqual(all.named.map(w => w.id), lists.numbered.slice(0, all.named.length), "the first in the person's order are the ones named");

  const mixed = Workflows.selectForAgent([...store.views(), own("weekly-status-report")]).named.map(w => w.id);
  assert.ok(mixed.includes("weekly-status-report") && mixed.includes("coding"), "the person's own is named before the shipped ones");

  // The shipped auto-selectable ones all still fit by name, also when another model does one's Step 1.
  for (const handovers of [null, new Map([["small-bug-fix", {}]])]) {
    const shipped = Workflows.listSays({ workflows:store.views(), docsPath, handovers });
    assert.doesNotMatch(shipped.text, /_all\.md/);
    for (const id of EXPECTED_AUTO_SHIPPED) assert.match(shipped.text, new RegExp(` ${id}(?=[ ;]|$)`));
    assert.doesNotMatch(shipped.text, /\bgoal-loop\b/);
  }

  // The file the rest are in: auto-selectable workflows only, never manual-only goal-loop.
  store.syncActiveForProject(docsPath);
  const rest = fs.readFileSync(path.join(docsPath, ".penecho", "workflows", "_all.md"), "utf8");
  for (const id of EXPECTED_AUTO_SHIPPED) assert.match(rest, new RegExp(`^- ${id}: `, "m"));
  assert.doesNotMatch(rest, /^- goal-loop: /m);
  assert.equal(fs.existsSync(path.join(docsPath, ".penecho", "workflows", "goal-loop.md")), false);
  assert.ok(!store.get("_all"));
});

test("parse() rejects every invalid workflow case from spec 1.2 with clear errors", () => {
  const base = (overrides = {}, body = "") => {
    const fm = {
      format:"1",
      id:"valid-wf",
      name:"Valid",
      version:"1.0.0",
      description:"A clear description.",
      "not for":"Other tasks.",
      author:"PenEcho",
      ...overrides,
    };
    const fmLines = Object.entries(fm).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`);
    const defaultBody = `## Step 1 · Work\n- id: work\n- type: normal\n- role: coding\n\nDo it.\n`;
    return `---\n${fmLines.join("\n")}\n---\n\n${body || defaultBody}`;
  };

  // format > 2 -> Needs a newer PenEcho
  const newer = Workflows.parse(base({ format:"3" }));
  assert.equal(newer.ok, false);
  assert.equal(newer.workflow.needsNewer, true);
  assert.ok(newer.errors.some(e => e.key === "format" && /Needs a newer PenEcho/i.test(e.message)));

  // bad id
  assert.equal(Workflows.parse(base({ id:"Bad_ID!" })).ok, false);
  assert.equal(Workflows.parse(base({ id:"a" })).ok, false);

  // missing / too long name
  assert.equal(Workflows.parse(base({ name:"" })).ok, false);
  assert.equal(Workflows.parse(base({ name:"x".repeat(41) })).ok, false);

  // bad version
  assert.equal(Workflows.parse(base({ version:"1.0" })).ok, false);

  // missing / too long description
  assert.equal(Workflows.parse(base({ description:"" })).ok, false);
  assert.equal(Workflows.parse(base({ description:"d".repeat(201) })).ok, false);

  // missing / too long not for
  assert.equal(Workflows.parse(base({ "not for":null })).ok, false);
  assert.equal(Workflows.parse(base({ "not for":"n".repeat(161) })).ok, false);

  // author too long
  assert.equal(Workflows.parse(base({ author:"a".repeat(61) })).ok, false);

  // max works out of bounds
  assert.equal(Workflows.parse(base({ "max works":"0" })).ok, false);
  assert.equal(Workflows.parse(base({ "max works":"9" })).ok, false);

  // 0 steps
  assert.equal(Workflows.parse(base({}, "# Empty\n\nNo steps here.\n")).ok, false);

  // 9 steps (> 8)
  const nineSteps = Array.from({ length:9 }, (_, i) => `## Step ${i + 1} · S${i + 1}\n- id: s${i + 1}\n- type: normal\n- role: coding\n\nDo ${i + 1}.\n`).join("\n");
  assert.equal(Workflows.parse(base({}, nineSteps)).ok, false);

  // Duplicate step ids
  const dupSteps = `## Step 1 · A\n- id: same\n- type: normal\n- role: coding\n\nA.\n\n## Step 2 · B\n- id: same\n- type: normal\n- role: coding\n\nB.\n`;
  assert.equal(Workflows.parse(base({}, dupSteps)).ok, false);

  // First step is a checking step
  const revFirst = `## Step 1 · Review\n- id: rev\n- type: review\n- role: review\n- checks: rev\n`;
  assert.equal(Workflows.parse(base({}, revFirst)).ok, false);

  // First step has when !== always
  const whenFirst = `## Step 1 · Work\n- id: w\n- type: normal\n- role: coding\n- when: x found P0\n\nDo it.\n`;
  assert.equal(Workflows.parse(base({}, whenFirst)).ok, false);

  // checks names a later step
  const checksLater = `## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nA.\n\n## Step 2 · R\n- id: r\n- type: review\n- role: review\n- checks: c\n\n## Step 3 · C\n- id: c\n- type: normal\n- role: coding\n\nC.\n`;
  assert.equal(Workflows.parse(base({}, checksLater)).ok, false);

  // when names a non-checking step
  const whenNonCheck = `## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nA.\n\n## Step 2 · B\n- id: b\n- type: normal\n- role: coding\n- when: a found P0 or P1\n\nB.\n`;
  const whenRes = Workflows.parse(base({}, whenNonCheck));
  assert.equal(whenRes.ok, false);
  assert.ok(whenRes.errors.some(e => /not a checking step/i.test(e.message)));

  // continues names a later step
  const contLater = `## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n- continues: b\n\nA.\n\n## Step 2 · B\n- id: b\n- type: normal\n- role: coding\n\nB.\n`;
  assert.equal(Workflows.parse(base({}, contLater)).ok, false);

  // type: normal with checks
  const normalChecks = `## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nA.\n\n## Step 2 · B\n- id: b\n- type: normal\n- role: review\n- checks: a\n\nB.\n`;
  assert.equal(Workflows.parse(base({}, normalChecks)).ok, false);

  // Unresolved skill / second opinion
  const unresolved = Workflows.parse(
    base({}, `## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n- skills: missing-skill\n\nA.\n\n## Step 2 · R\n- id: r\n- type: review\n- role: review\n- checks: a\n- second opinions: missing-so\n`),
    { resolveSkill:() => null, resolveSecondOpinion:() => null },
  );
  assert.equal(unresolved.ok, false);
  assert.ok(unresolved.errors.some(e => /missing-skill/.test(e.message)));
  assert.ok(unresolved.errors.some(e => /missing-so/.test(e.message)));
});

test("markerOf() parses markers in all expected positions and ignores code blocks", () => {
  const cases = [
    { name:"first line", text:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the typo.', want:{ id:"small-bug-fix", skip:[] } },
    { name:"last line", text:'Done.\n\n<!-- penecho: workflow="coding" -->', want:{ id:"coding", skip:[] } },
    { name:"with single skip", text:'<!-- penecho: workflow="large-feature" skip="design" -->\nPlan.', want:{ id:"large-feature", skip:["design"] } },
    { name:"with multiple skips", text:'<!-- penecho: workflow="large-feature" skip="design, review" -->', want:{ id:"large-feature", skip:["design", "review"] } },
    { name:"none", text:'<!-- penecho: workflow="none" -->\nJust a quick answer.', want:{ id:"none", skip:[] } },
    { name:"unknown id still parses", text:'<!-- penecho: workflow="not-here" -->\nAnswer.', want:{ id:"not-here", skip:[] } },
    { name:"first match wins", text:'<!-- penecho: workflow="coding" -->\n<!-- penecho: workflow="art" -->', want:{ id:"coding", skip:[] } },
    { name:"final none cancels earlier workflow marker", text:'<!-- penecho: workflow="round-table" -->\nActually this needs no workflow.\n<!-- penecho: workflow="none" -->', want:{ id:"none", skip:[] } },
    { name:"fenced code block ignored", text:'```md\n<!-- penecho: workflow="art" -->\n```\n<!-- penecho: workflow="coding" -->', want:{ id:"coding", skip:[] } },
    { name:"inline code ignored", text:'Write `<!-- penecho: workflow="art" -->` at top.', want:null },
    { name:"no marker", text:"Plain answer with no marker.", want:null },
  ];
  for (const c of cases) {
    const got = Workflows.markerOf(c.text);
    if (c.want === null) {
      assert.equal(got, null, c.name);
    } else {
      assert.ok(got, `${c.name} should match`);
      assert.equal(got.id, c.want.id, c.name);
      assert.deepEqual(got.skip, c.want.skip, c.name);
    }
  }
});

test("reviewVerdictOf() handles Review line, not applicable, tags only, legacy Challenge line, and nothing", () => {
  const cases = [
    { name:"exact Review line", text:"Summary.\n[P1] Broken.\nReview: P0=0 P1=1 P2=2 P3=3", want:{ p0:0, p1:1, p2:2, p3:3, na:false, unknown:false } },
    { name:"Review not applicable", text:"Nothing to check.\nReview: not applicable", want:{ p0:0, p1:0, p2:0, p3:0, na:true, unknown:false } },
    { name:"tags only", text:"Found issues:\n- [P0] Crashes on start\n- [P2] Typo\n- [P2] Unused var\n- [P3] Style", want:{ p0:1, p1:0, p2:2, p3:1, na:false, unknown:false } },
    { name:"legacy Challenge with blocking", text:"Summary.\nChallenge: 3 to fix (1 blocking)", want:{ p0:0, p1:1, p2:2, p3:0, na:false, unknown:false } },
    { name:"legacy Challenge nothing to fix", text:"All good.\nChallenge: nothing to fix", want:{ p0:0, p1:0, p2:0, p3:0, na:false, unknown:false } },
    { name:"legacy Challenge not applicable", text:"N/A.\nChallenge: not applicable", want:{ p0:0, p1:0, p2:0, p3:0, na:true, unknown:false } },
    { name:"nothing at all", text:"Looks pretty good overall.", want:{ p0:0, p1:0, p2:0, p3:0, na:false, unknown:true } },
  ];
  for (const c of cases) {
    assert.deepEqual(Workflows.reviewVerdictOf(c.text), c.want, c.name);
  }
});

test("whenHolds() enforces P0/P1 gate table from spec 3.4", () => {
  const p0p1Step = { when:{ kind:"p0p1", step:"review" } };
  const p0Step = { when:{ kind:"p0", step:"review" } };
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:0, p1:1, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"p0p1" }), true);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:0, p1:1, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"p0" }), false);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:1, p1:0, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"p0" }), true);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:1, p1:1, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"off" }), false);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:0, p1:0, p2:5, p3:5, na:false, unknown:false } }, { autoFix:"p0p1" }), false);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:0, p1:0, p2:0, p3:0, na:true, unknown:false } }, { autoFix:"p0p1" }), false);
  assert.equal(WorkflowRun.whenHolds(p0p1Step, { review:{ p0:0, p1:0, p2:0, p3:0, na:false, unknown:true } }, { autoFix:"p0p1" }), false);
  assert.equal(WorkflowRun.whenHolds(p0Step, { review:{ p0:0, p1:2, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"p0p1" }), false);
  assert.equal(WorkflowRun.whenHolds(p0Step, { review:{ p0:1, p1:0, p2:0, p3:0, na:false, unknown:false } }, { autoFix:"p0p1" }), true);
});

test("shared bundle fixture passes validateBundle for all valid cases and rejects all invalid cases", () => {
  const fixturePath = path.join(__dirname, "../fixtures/workflow-bundles.json");
  const fixtures = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

  for (const item of fixtures.valid) {
    const res = Workflows.validateBundle(item.bundle);
    assert.equal(res.ok, true, `valid fixture "${item.name}" failed: ${JSON.stringify(res.errors)}`);
    assert.ok(res.manifest && res.manifest.id === item.bundle.id, `manifest built for "${item.name}"`);
    if (item.expectFlags !== undefined) {
      assert.equal(res.flags.length, item.expectFlags, `"${item.name}" flag count`);
    }
    if (item.expectFlagsMin !== undefined) {
      assert.ok(res.flags.length >= item.expectFlagsMin, `"${item.name}" expected >= ${item.expectFlagsMin} flags, got ${res.flags.length}`);
    }
    if (Array.isArray(item.expectFlagKinds)) {
      const kinds = new Set(res.flags.map(f => f.kind));
      for (const k of item.expectFlagKinds) {
        assert.ok(kinds.has(k), `"${item.name}" should flag kind "${k}", got ${[...kinds].join(",")}`);
      }
    }
  }

  for (const item of fixtures.invalid) {
    const res = Workflows.validateBundle(item.bundle);
    assert.equal(res.ok, false, `invalid fixture "${item.name}" unexpectedly passed`);
    assert.ok(res.errors.length > 0, `invalid fixture "${item.name}" should have errors`);
  }

  // Programmatic size & count cap checks (Spec 6.1).
  const baseValid = fixtures.valid[0].bundle;
  const bigFileBundle = {
    ...baseValid,
    files:[...baseValid.files, { path:"README.md", text:"x".repeat(65 * 1024) }].filter((f, i, arr) => arr.findIndex(x => x.path === f.path) === i),
  };
  bigFileBundle.files = baseValid.files.map(f => f.path === "README.md" ? { path:"README.md", text:"x".repeat(65 * 1024) } : f);
  assert.equal(Workflows.validateBundle(bigFileBundle).ok, false, "single file > 64 KB rejected");

  const tooManyFiles = {
    ...baseValid,
    files:[
      ...baseValid.files,
      ...Array.from({ length:58 }, (_, i) => ({ path:`licenses/lic-${i}.txt`, text:"ok" })),
    ],
  };
  assert.equal(Workflows.validateBundle(tooManyFiles).ok, false, "> 60 files rejected");

  const hugeTotal = {
    ...baseValid,
    files:[
      ...baseValid.files,
      ...Array.from({ length:10 }, (_, i) => ({ path:`licenses/big-${i}.txt`, text:"a".repeat(60 * 1024) })),
    ],
  };
  assert.equal(Workflows.validateBundle(hugeTotal).ok, false, "total > 512 KB rejected");
});

test("store CRUD, precedence (mine > market > shipped), restore, install, and active file sync", t => {
  const dir = mkState(t);
  const docsDir = path.join(dir, "project-docs");
  const store = Workflows.createWorkflows({ directory:dir });
  const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, "../fixtures/workflow-bundles.json"), "utf8"));

  // Install a market bundle -> market/ with .source.json and enabled.
  const installed = store.install(fixtures.valid[0].bundle, {
    to:"market",
    source:{ slug:"quick-check", version:"1.0.0", sha256:"abc123" },
  });
  assert.equal(installed.workflow.source, "market");
  assert.equal(installed.workflow.enabled, true);
  assert.ok(fs.existsSync(path.join(dir, "workflows", "market", "quick-check", ".source.json")));

  // Sync active files into project docs/.penecho/workflows/<id>.md.
  store.syncActiveForProject(docsDir);
  const activeFile = path.join(docsDir, ".penecho", "workflows", "quick-check.md");
  assert.ok(fs.existsSync(activeFile));
  const activeText = fs.readFileSync(activeFile, "utf8");
  assert.match(activeText, /^Steps after the first are run by PenEcho\. Do Step 1 only\./);
  assert.match(activeText, /This workflow was downloaded\./);
  assert.match(activeText, /## Skills for Step 1/);
  assert.match(activeText, /### Small edit/);

  // Customising a shipped workflow writes to mine/ and marks customised:true; restore removes mine/.
  const orig = store.detail("small-bug-fix").workflow;
  const editedFiles = orig.files.map(f => f.path === "workflow.md" ? { ...f, text:f.text.replace("name: Small bug fix", "name: My bug fix") } : f);
  store.save("small-bug-fix", { files:editedFiles });
  const custom = store.detail("small-bug-fix").workflow;
  assert.equal(custom.source, "mine");
  assert.equal(custom.customised, true);
  assert.equal(custom.name, "My bug fix");

  store.restore("small-bug-fix");
  const restored = store.detail("small-bug-fix").workflow;
  assert.equal(restored.source, "shipped");
  assert.equal(restored.customised, false);
  assert.equal(restored.name, "Small bug fix");

  // Create blank workflow, rename/edit, then remove.
  const created = store.create({ from:"blank", name:"Custom check" });
  assert.equal(created.workflow.source, "mine");
  assert.equal(created.workflow.valid, true);
  store.remove(created.workflow.id);
  assert.equal(store.get(created.workflow.id), null);

  // Format > 1 workflow on disk is listed as invalid and cannot be enabled.
  const futureDir = path.join(dir, "workflows", "mine", "future-one");
  fs.mkdirSync(futureDir, { recursive:true });
  fs.writeFileSync(path.join(futureDir, "workflow.md"), fixtures.invalid.find(x => x.name === "newer-format-version").bundle.files[0].text.replace("id: future-wf", "id: future-one"));
  const futureView = store.views().find(v => v.id === "future-one");
  assert.equal(futureView.valid, false);
  assert.equal(futureView.enabled, false);
  assert.match(futureView.error, /Needs a newer PenEcho/);
  assert.throws(() => store.patch("future-one", { enabled:true }), { code:"INVALID_WORKFLOW" });
});

test("manual-only (auto: no) parsing, serialization, syncActiveForProject, and parseSlashWorkflow", t => {
  const dir = mkState(t);
  const docsDir = path.join(dir, "project-docs");
  const store = Workflows.createWorkflows({ directory:dir });
  const goalLoop = store.get("goal-loop");
  assert.equal(goalLoop.workflow.auto, false, "goal-loop parses auto: no as auto=false");
  assert.equal(store.views().find(v => v.id === "goal-loop").auto, false, "viewOf exposes auto=false");
  assert.equal(store.views().find(v => v.id === "coding").auto, true, "viewOf defaults auto=true");

  const serialized = Workflows.serializeWorkflow(goalLoop.workflow);
  assert.match(serialized, /^auto: no$/m, "serializeWorkflow emits auto: no");
  const reparsed = Workflows.parse(serialized);
  assert.equal(reparsed.ok, true);
  assert.equal(reparsed.workflow.auto, false);

  // syncActiveForProject omits goal-loop.md when !onlyId (and cleans stale file), but writes it when onlyId is given.
  const activeGoalLoop = path.join(docsDir, ".penecho", "workflows", "goal-loop.md");
  store.syncActiveForProject(docsDir, "goal-loop");
  assert.equal(fs.existsSync(activeGoalLoop), true, "explicit onlyId writes goal-loop.md");
  store.syncActiveForProject(docsDir);
  assert.equal(fs.existsSync(activeGoalLoop), false, "full sync removes manual-only goal-loop.md");

  // parseSlashWorkflow matches leading /goal only.
  assert.deepEqual(Workflows.parseSlashWorkflow("/goal build a CLI"), { matched:true, workflow:"goal-loop", text:"build a CLI" });
  assert.deepEqual(Workflows.parseSlashWorkflow("  /GOAL\u00a0ship it  "), { matched:true, workflow:"goal-loop", text:"ship it" });
  assert.deepEqual(Workflows.parseSlashWorkflow("/goal"), { matched:true, workflow:"goal-loop", text:"" });
  assert.deepEqual(Workflows.parseSlashWorkflow("/goals list"), { matched:false, workflow:"", text:"/goals list" });
  assert.deepEqual(Workflows.parseSlashWorkflow("/goal-foo bar"), { matched:false, workflow:"", text:"/goal-foo bar" });
  assert.deepEqual(Workflows.parseSlashWorkflow("run /goal later"), { matched:false, workflow:"", text:"run /goal later" });
});

test("shipped create-workflow is format 2, auto-selectable, and wires clarify (grill) -> save (normal) with workflow-authoring and prove-it", t => {
  const store = Workflows.createWorkflows({ directory:mkState(t) });
  const rec = store.get("create-workflow");
  assert.ok(rec && rec.valid && rec.enabled);
  const wf = rec.workflow;
  assert.equal(wf.format, 2);
  assert.equal(wf.id, "create-workflow");
  assert.equal(wf.name, "Create workflow");
  assert.equal(wf.version, "1.0.0");
  assert.equal(wf.auto, true);
  assert.equal(wf.author, "PenEcho");
  assert.ok(wf.maxWorks >= 2 && wf.maxWorks <= 32);
  assert.equal(wf.steps.length, 2);

  const [clarify, save] = wf.steps;
  assert.equal(clarify.id, "clarify");
  assert.equal(clarify.type, "grill");
  assert.equal(clarify.role, "planning");
  assert.deepEqual(clarify.skills, ["workflow-authoring"]);

  assert.equal(save.id, "save");
  assert.equal(save.type, "normal");
  assert.equal(save.role, "coding");
  assert.deepEqual(save.inputs, ["clarify"]);
  assert.deepEqual(save.skills, ["workflow-authoring", "prove-it"]);

  const resolvedStep1 = store.resolveStepHelpers(rec, clarify);
  assert.equal(resolvedStep1.skills.length, 1);
  assert.equal(resolvedStep1.skills[0].id, "workflow-authoring");
  assert.match(resolvedStep1.skills[0].text, /\$PENECHO_WORKFLOW_URL/);

  const resolvedStep2 = store.resolveStepHelpers(rec, save);
  assert.deepEqual(resolvedStep2.skills.map(s => s.id), ["workflow-authoring", "prove-it"]);

  const bundle = store.exportBundle("create-workflow");
  const check = Workflows.validateBundle(bundle);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.ok(bundle.files.some(f => f.path === "skills/workflow-authoring.md"));
  assert.ok(bundle.files.some(f => f.path === "skills/prove-it.md"));
});

test("heavy workflows start only by marker; active files and PenEcho's inline Step 1 show the none back-out", t => {
  const dir = mkState(t);
  const docsDir = path.join(dir, "project-docs");
  const store = Workflows.createWorkflows({ directory:dir });
  const WorkflowContext = require("../../modules/workflows/workflow-context.js");

  for (const id of ["large-feature", "goal-loop", "feature-dev"]) {
    assert.equal(Workflows.startsOnlyByMarker(store.get(id).workflow), true, `${id} starts only by marker`);
  }
  for (const id of ["small-bug-fix", "coding", "quick-bug-fix"]) {
    assert.equal(Workflows.startsOnlyByMarker(store.get(id).workflow), false, `${id} may start from a read`);
  }
  assert.equal(Workflows.startsOnlyByMarker(null), false);
  assert.equal(store.get("round-table"), null, "round-table shipped workflow has been removed");

  store.syncActiveForProject(docsDir);
  const read = id => fs.readFileSync(path.join(docsDir, ".penecho", "workflows", `${id}.md`), "utf8");
  const backOut = 'If you named this workflow and it does not fit this request, do the request directly and end your reply with <!-- penecho: workflow="none" -->.';
  // Opening any workflow's file never chooses it, heavy or not: only its marker does.
  for (const id of ["large-feature", "small-bug-fix"]) {
    const text = read(id);
    assert.match(text, /^Steps after the first are run by PenEcho\. Do Step 1 only\./);
    assert.ok(text.includes(backOut), id);
    assert.ok(text.includes(`Opening this file does not choose this workflow. To run it, begin your reply with <!-- penecho: workflow="${id}" -->`), id);
  }
  assert.match(fs.readFileSync(path.join(docsDir, ".penecho", "workflows", "_all.md"), "utf8"), /^Start your reply with <!-- penecho: workflow="<id>" -->/);

  const workflow = store.get("small-bug-fix").workflow;
  assert.match(WorkflowContext.step1InlineSays({ workflow, by:"PenEcho" }), /workflow="none"/);
  assert.doesNotMatch(WorkflowContext.step1InlineSays({ workflow, by:"the person" }), /workflow="none"/);
});

test("/roundtable and plain-language round-table requests are no longer intercepted; /goal stays active", t => {
  for (const text of [
    "/roundtable should we ship Windows first?",
    "  /ROUNDTABLE x ",
    "/roundtable\u00a0x",
    "/roundtable",
    "/roundtables x",
    "/round-table x",
    "run /roundtable later",
  ]) {
    assert.deepEqual(Workflows.parseSlashWorkflow(text), { matched:false, workflow:"", text:text.trim() }, text);
    assert.deepEqual(Workflows.parseAskWorkflow(text), { matched:false, workflow:"", text:text.trim() }, text);
  }
  assert.equal(Workflows.slashEmptyHint("goal-loop"), "Say what Goal Loop should achieve after /goal.");
  assert.equal(Workflows.slashEmptyHint("unknown"), "Say what Goal Loop should achieve after /goal.");
  // Every command names a shipped workflow, and /goal is the only slash workflow.
  assert.deepEqual(Workflows.SLASH_WORKFLOWS.map(s => s.cmd), ["goal"]);
  const store = Workflows.createWorkflows({ directory:mkState(t) });
  for (const s of Workflows.SLASH_WORKFLOWS) assert.equal(store.get(s.workflow)?.valid, true, s.workflow);
});

test("listSays() asks for the marker alone, then a stop, for every workflow whose Step 1 another model does", t => {
  const store = Workflows.createWorkflows({ directory:mkState(t) });
  const views = store.views();
  const docsPath = "/Users/someone/Documents/PenEcho/Project";

  // viewOf exposes startsOnlyByMarker, and startsOnlyByMarker handles views, records, and chain-only objects.
  const lfView = views.find(v => v.id === "large-feature");
  const sbfView = views.find(v => v.id === "small-bug-fix");
  assert.equal(lfView.startsOnlyByMarker, true);
  assert.equal(sbfView.startsOnlyByMarker, false);
  assert.equal(Workflows.startsOnlyByMarker(lfView), true);
  assert.equal(Workflows.startsOnlyByMarker(sbfView), false);
  assert.equal(Workflows.startsOnlyByMarker(store.get("large-feature")), true);
  assert.equal(Workflows.startsOnlyByMarker({ chain:[{ id:"a", type:"auto" }] }), true);
  assert.equal(Workflows.startsOnlyByMarker({ chain:[{ id:"l", type:"normal", loopId:"loop-1" }] }), true);
  assert.equal(Workflows.startsOnlyByMarker({ chain:[{ id:"w", type:"normal" }] }), false);

  // Handover of large-feature alone, or with small-bug-fix: one marker-only clause for both, and all shipped auto workflows still fit.
  const lfOnly = Workflows.listSays({ workflows:views, docsPath, handovers:new Map([["large-feature", {}]]) });
  assert.ok(lfOnly.text.endsWith("; marker only, then stop: large-feature"));
  assert.doesNotMatch(lfOnly.text, /_all\.md|only read/);
  for (const id of EXPECTED_AUTO_SHIPPED) assert.match(lfOnly.text, new RegExp(` ${id}(?=[ ;]|$)`));

  const both = Workflows.listSays({ workflows:views, docsPath, handovers:new Map([["small-bug-fix", {}], ["large-feature", {}]]) });
  assert.match(both.text, /; marker only, then stop: small-bug-fix large-feature$/);
  assert.doesNotMatch(both.text, /_all\.md|only read/);
  for (const id of EXPECTED_AUTO_SHIPPED) assert.match(both.text, new RegExp(` ${id}(?=[ ;]|$)`));
});

test("plain-language round table asks pass straight through (matched: false) and type: panel is rejected explicitly", t => {
  const plainAsks = [
    "summon a round table with 3 models to debate our caching architecture",
    "summon a round table with 5 models-carbon high, opus5.5 xhigh, fable 5.2 medium, astra 6.3 high, neon xhigh, each one go over our system",
    "use roundtable to decide X",
    "convene a round-table on X",
    "let's have a round table about X",
    "run the Round Table workflow on X",
    "召开圆桌会议讨论X",
    "用圆桌讨论X",
    "why I even say roundtable, it does not use roundtable workflow?",
    "Can you explain why Round Table started?",
  ];
  for (const text of plainAsks) {
    assert.deepEqual(Workflows.parseAskWorkflow(text), { matched:false, workflow:"", text:text.trim() }, text);
    assert.deepEqual(Workflows.parseAskWorkflow(text, { workflows:true }), { matched:false, workflow:"", text:text.trim() }, text);
  }
  assert.deepEqual(Workflows.parseAskWorkflow("/goal ship it"), { matched:true, workflow:"goal-loop", text:"ship it" });

  // type: panel is explicitly rejected in format: 2 workflows.
  const panelMd = [
    "---",
    "format: 2",
    "id: legacy-panel",
    "name: Legacy Panel",
    "version: 1.0.0",
    "description: Attempt to define a panel step.",
    "not for: Other.",
    "---",
    "",
    "## Step 1 · Discuss",
    "- id: discuss",
    "- type: panel",
    "- role: planning",
    "",
    "Debate options.",
  ].join("\n");
  const parsed = Workflows.parse(panelMd);
  assert.equal(parsed.ok, false);
  assert.equal(
    parsed.errors[0].message,
    'Step "discuss" type "panel" is no longer supported; use normal/auto steps and let the agent open Subtasks when needed.',
  );

  const store = Workflows.createWorkflows({ directory:mkState(t) });
  assert.throws(
    () => store.save("legacy-panel", { files:[{ path:"workflow.md", text:panelMd }] }),
    err => err.code === "INVALID_WORKFLOW" && err.message === 'Step "discuss" type "panel" is no longer supported; use normal/auto steps and let the agent open Subtasks when needed.',
  );
});
