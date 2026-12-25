"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Memory = require("../../modules/projects/memory.js");
const Challengers = require("../../modules/skills/challengers.js");
const Workflows = require("../../modules/workflows/workflows.js");

function mkDir(t, prefix = "mem-chl-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

const REALISTIC_PENECHO_MEMORY = Memory.render({
  ...Memory.parse(Memory.initialMemory("PenEcho", "PE")),
  sections: {
    Decisions: [
      'Owner: "any restart or stop of penecho server, will not impact current agents\'s working, restart will monitor them, even for orchestrator jobs" (PE-640, 2026-11-18)',
      'Keep server and desktop CPU and downloads small with every change. The owner expects one Cloud server to serve hundreds of people. (PE-650, 2026-11-18)',
      'Owner: "PenEcho shall not cut agent\'s abilities or default workflows" (e.g. image generator, computer use, Playwright, Chrome/Edge; headless browser is fallback, PE-871). (PE-2204, 2026-12-13)',
      'Owner: desktop startup must never wait on reading project folders; macOS may ask about Documents only once Projects are needed (http.js holdFolders/openFolders) (PE-940, 2026-11-23)',
      'Owner: Embedded browser UI, prompts, agent-help and workspace actions are desktop-only (PE-1301, 2026-11-28). Keep Google sign-in inside PenEcho’s embedded browser. (PE-1248, 2026-11-27)',
      'Owner: "Line Archive must be user manually clicked" — never auto-archive a Line in background watchers, on Git branch merge, or automatically. (PE-1526, 2026-12-03)',
      'Owner: on phones (max-width 600px) pages stay simple: hide large and secondary buttons, filters, explainers and stats; keep only the page\'s main job. (PE-1653, 2026-12-05)',
      'Owner: PenEcho design system forbids decorative left vertical accent bars (even on agent notes) and underline styles (active/hover use colour, weight, or background). (PE-1984, 2026-12-10)',
      'Created by Alice: Always verify UTF-8 and SHA-256 integrity after sync (from PE-12, 2026-11-08)',
      'Added by Bob: User: Never break openFolders() or empty [] handling (see PE-539) [PE-123] (by Bob, 2026-12-01)',
    ],
    Facts: [
      'Start every test file with require("./helpers/safety.js") (and linkedom via helpers/dom.js): prevents Node 26 O(n^2) DOM diff OOM. (PE-928, 2026-11-22)',
      'The iPad simulator cannot be tapped from a shell here (no Simulator.app); drive its system sheets with apps/mobile/native/ios/test/ui-tap/run.sh, an XCUITest. (2026-12-06)',
      'Never run a bare node --test in the 071 repo: it also runs old repo copies under build/, local/, tmp/ (one grew to 164 GB). Use npm test or node --test test/x.test.js (2026-12-09)',
      'Recorded by Carol: Legacy PE ids can match several Lines; identify a Line by its full path and created time, not its PE id alone (PE-614, 2026-11-17)',
    ],
  },
});

test("stripEntryMeta and composeMemoryRules strip provenance cleanly, keep technical content, prioritize Decisions, and reduce size >20%", () => {
  // Unit edge cases for stripEntryMeta.
  assert.equal(
    Memory.stripEntryMeta('- Owner: "never auto-merge" (PE-5, 2026-11-09)'),
    "never auto-merge"
  );
  assert.equal(
    Memory.stripEntryMeta('Owner: "foo" and "bar" (PE-12, 2026-12-10)'),
    '"foo" and "bar"',
    "only strips outer quotes when wrapped in a single matching pair"
  );
  assert.equal(
    Memory.stripEntryMeta('Owner: "PenEcho shall not cut agent\'s abilities" (headless browser is fallback, PE-871). (PE-2204, 2026-12-13)'),
    '"PenEcho shall not cut agent\'s abilities" (headless browser is fallback).'
  );
  assert.equal(
    Memory.stripEntryMeta('Owner: Embedded browser UI is desktop-only (PE-1301, 2026-11-28). Keep Google sign-in inside. (PE-1248, 2026-11-27)'),
    "Embedded browser UI is desktop-only. Keep Google sign-in inside."
  );
  assert.equal(
    Memory.stripEntryMeta("Created by Alice: Added by Bob: Preserve UTF-8, SHA-256, ISO-8601, 10-K, openFolders(), and [] (see PE-539) [PE-123] (by Alice, 2026-12-01)"),
    "Preserve UTF-8, SHA-256, ISO-8601, 10-K, openFolders(), and []"
  );
  assert.equal(
    Memory.stripEntryMeta("Person: Author: Run sh .penecho/memory show (from PE-12, 2026-11-08) (2026-11-23)"),
    "Run sh .penecho/memory show"
  );
  assert.equal(
    Memory.stripEntryMeta("Keep selection (by default) and check logs (since 2026-01-01) (PE-77)"),
    "Keep selection (by default) and check logs (since 2026-01-01)"
  );

  // Full realistic PenEcho MEMORY.md composition.
  const composed = Memory.composeMemoryRules(REALISTIC_PENECHO_MEMORY, { includeFacts:true, maxChars:5500 });
  assert.equal(composed.decisionsCount, 10);
  assert.equal(composed.factsCount, 4);
  assert.equal(composed.count, 14);
  assert.equal(composed.truncated, false);
  assert.doesNotMatch(composed.text, /\bOwner:/i);
  assert.doesNotMatch(composed.text, /\b(?:Created|Added|Recorded)\s+by\b/i);
  assert.doesNotMatch(composed.text, /\b2026-\d{2}-\d{2}\b/);
  assert.doesNotMatch(composed.text, /\bPE-\d+\b/);
  assert.match(composed.text, /; headless browser is fallback\)\./);
  assert.match(composed.text, /\(http\.js holdFolders\/openFolders\)/);
  assert.match(composed.text, /UTF-8 and SHA-256/);
  assert.match(composed.text, /openFolders\(\) or empty \[\]/);
  assert.match(composed.text, /Legacy PE ids can match several Lines/);

  // Decisions must appear before Facts.
  const firstDecisionAt = composed.text.indexOf("any restart or stop of penecho server");
  const firstFactAt = composed.text.indexOf('Start every test file with require("./helpers/safety.js")');
  assert.ok(firstDecisionAt >= 0 && firstFactAt > firstDecisionAt, "Decisions come before Facts");

  // >20% character/token reduction on PenEcho MEMORY.md format.
  const reduction = 1 - (composed.compactChars / composed.rawChars);
  assert.ok(reduction > 0.2, `expected >20% char reduction, got ${(reduction * 100).toFixed(1)}%`);

  // Also test against a real project's MEMORY.md when PENECHO_LIVE_DOCS names its docs folder.
  const liveMemoryFile = process.env.PENECHO_LIVE_DOCS && path.join(process.env.PENECHO_LIVE_DOCS, "MEMORY.md");
  if (liveMemoryFile && fs.existsSync(liveMemoryFile)) {
    const liveRaw = fs.readFileSync(liveMemoryFile, "utf8");
    const liveUncapped = Memory.composeMemoryRules(liveRaw, { includeFacts:true, maxChars:100000 });
    assert.ok(liveUncapped.count > 0);
    assert.doesNotMatch(liveUncapped.text, /\bOwner:/i);
    assert.doesNotMatch(liveUncapped.text, /\bCreated by\b/i);
    assert.doesNotMatch(liveUncapped.text, /\b2026-\d{2}-\d{2}\b/);
    assert.doesNotMatch(liveUncapped.text, /\bPE-\d+\b/);
    const liveReduction = 1 - (liveUncapped.compactChars / liveUncapped.rawChars);
    assert.ok(liveReduction > 0.2, `expected >20% reduction on live MEMORY.md, got ${(liveReduction * 100).toFixed(1)}%`);

    const liveCapped = Memory.composeMemoryRules(liveRaw, { includeFacts:true, maxChars:5500 });
    assert.ok(liveCapped.compactChars <= 5500);
    assert.equal(liveCapped.truncated, true);
  }

  // Deduplication, includeFacts:false, plain markdown, maxChars truncation, and empty memory.
  const plainMd = [
    "## Decisions",
    "- Owner: Always keep tests isolated (PE-1, 2026-12-01)",
    "- User: always  keep tests isolated (PE-2, 2026-12-02)",
    "- Owner: Never break startup privacy (PE-3, 2026-12-03)",
    "",
    "## Facts",
    "- Temp dir must stay inside repo (PE-4, 2026-12-04)",
  ].join("\n");
  const deduped = Memory.composeMemoryRules(plainMd, { includeFacts:true, maxChars:5500 });
  assert.equal(deduped.decisionsCount, 2);
  assert.equal(deduped.factsCount, 1);
  assert.equal(deduped.count, 3);

  const decisionsOnly = Memory.composeMemoryRules(plainMd, { includeFacts:false, maxChars:5500 });
  assert.equal(decisionsOnly.decisionsCount, 2);
  assert.equal(decisionsOnly.factsCount, 0);
  assert.doesNotMatch(decisionsOnly.text, /Temp dir/);

  const truncated = Memory.composeMemoryRules(plainMd, { includeFacts:true, maxChars:45 });
  assert.equal(truncated.truncated, true);
  assert.ok(truncated.compactChars <= 45);
  assert.equal(truncated.count, 1);
  assert.equal(truncated.decisionsCount, 1);
  assert.equal(truncated.factsCount, 0);

  const emptyInitial = Memory.composeMemoryRules(Memory.initialMemory("Demo", "DE"));
  assert.deepEqual(emptyInitial, {
    text:"", count:0, decisionsCount:0, factsCount:0, truncated:false, rawChars:0, compactChars:0,
  });
  assert.deepEqual(Memory.composeMemoryRules(""), {
    text:"", count:0, decisionsCount:0, factsCount:0, truncated:false, rawChars:0, compactChars:0,
  });
});

test("memory Challenger is dynamic, reflects live MEMORY.md edits immediately, emits 0 tokens when empty/disabled, and strips provenance", t => {
  const root = mkDir(t, "mem-chl-dyn-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  const codePath = path.join(root, "code");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  fs.mkdirSync(codePath, { recursive:true });

  const challengers = Challengers.createChallengers({ directory:stateDir });
  const catalogEntry = challengers.get("memory");
  assert.ok(catalogEntry, "built-in memory Challenger exists");
  assert.equal(catalogEntry.id, "memory");
  assert.equal(catalogEntry.name, "Project memory");
  assert.equal(catalogEntry.stage, "check");
  assert.deepEqual(catalogEntry.kinds, ["any"]);
  assert.equal(catalogEntry.auto, true);
  assert.equal(catalogEntry.dynamic, true);
  assert.equal(challengers.view(catalogEntry).dynamic, true);

  const project = { id:"p1", name:"Demo", docsPath, codePaths:[codePath], memory:true };

  // 1. Missing MEMORY.md -> memory Challenger omitted completely (0 tokens).
  const whenMissing = challengers.resolveForProject(["code-review", "memory"], project);
  assert.deepEqual(whenMissing.map(c => c.id), ["code-review"]);

  // 2. Empty initial MEMORY.md -> memory Challenger omitted completely (0 tokens).
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), Memory.initialMemory("Demo", "DE"), "utf8");
  const whenEmpty = challengers.resolveForProject(["code-review", "memory"], project);
  assert.deepEqual(whenEmpty.map(c => c.id), ["code-review"]);

  // 3. Populated MEMORY.md -> dynamically composed with zero dates, authors, or PE- IDs.
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), REALISTIC_PENECHO_MEMORY, "utf8");
  const first = challengers.resolveForProject(["code-review", "memory"], project);
  assert.deepEqual(first.map(c => c.id), ["code-review", "memory"]);
  const mem1 = first[1];
  assert.equal(mem1.dynamic, true);
  assert.equal(mem1.rulesCount, 14);
  assert.doesNotMatch(mem1.brief, /\bOwner:/i);
  assert.doesNotMatch(mem1.brief, /\b(?:Created|Added|Recorded)\s+by\b/i);
  assert.doesNotMatch(mem1.brief, /\b2026-\d{2}-\d{2}\b/);
  assert.doesNotMatch(mem1.brief, /\bPE-\d+\b/);
  assert.match(mem1.brief, /forbids decorative left vertical accent bars/);

  // 4. Live edit to MEMORY.md is reflected immediately on the very next call (no stale cache).
  const updatedMd = Memory.render({
    ...Memory.parse(REALISTIC_PENECHO_MEMORY),
    sections: {
      Decisions: [
        "Owner: Never expose raw stack traces in API responses (PE-3001, 2026-12-13)",
      ],
      Facts: [],
    },
  });
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), updatedMd, "utf8");
  const second = challengers.resolveForProject(["code-review", "memory"], project);
  assert.deepEqual(second.map(c => c.id), ["code-review", "memory"]);
  assert.equal(second[1].rulesCount, 1);
  assert.match(second[1].brief, /Never expose raw stack traces in API responses/);
  assert.doesNotMatch(second[1].brief, /decorative left vertical accent bars/);
  assert.doesNotMatch(second[1].brief, /PE-3001|2026-12-13|Owner:/);

  // 5. project.memory === false -> omitted completely (0 tokens).
  const whenDisabled = challengers.resolveForProject(["code-review", "memory"], { ...project, memory:false });
  assert.deepEqual(whenDisabled.map(c => c.id), ["code-review"]);

  // An empty store-backed memory contributes no prompt.
  const fakeStore = {
    exists: (_proj, rel) => rel === "MEMORY.md",
    readText: () => ({ text:Memory.initialMemory("Demo", "DE") }),
  };
  assert.equal(Challengers.composeMemoryChallenger(project, { store:fakeStore }), null);

  // 7. 4-challenger workflow review (like finance) does not drop memory.
  const financeResolved = challengers.resolveForProject(
    ["financial-figures", "numbers-tie-out", "source-check", "memory"],
    project
  );
  assert.deepEqual(
    financeResolved.map(c => c.id),
    ["financial-figures", "numbers-tie-out", "source-check", "memory"]
  );
});

test("fresh state enables Project memory on every shipped review", t => {
  const directory = mkDir(t);
  const catalog = Challengers.createChallengers({ directory });
  const memory = catalog.get("memory");
  assert.ok(memory.auto && memory.dynamic);
  const store = Workflows.createWorkflows({ directory });
  const reviewed = [];
  for (const { id } of store.views()) {
    const rec = store.get(id);
    assert.ok(rec.valid, id);
    assert.ok(Workflows.validateBundle(store.exportBundle(id)).ok, id);
    for (const step of rec.workflow.steps) {
      if (!step.isChecking && step.type !== "review") continue;
      reviewed.push(id);
      assert.ok(step.secondOpinions.includes("memory"), id + "/" + step.id);
    }
  }
  for (const id of ["art", "study", "coding", "large-feature"]) assert.ok(reviewed.includes(id), id);
});

test("step challenger settings survive restart and filter both dynamic and static helpers", t => {
  const directory = mkDir(t);
  const store = Workflows.createWorkflows({ directory });
  const opts = { project:{ docsPath:directory } };
  fs.writeFileSync(path.join(directory, "MEMORY.md"), "# Project memory\n\n## Decisions\n- Always check the output.\n");
  const ids = wf => {
    const rec = wf.get("coding");
    return wf.resolveStepHelpers(rec, rec.workflow.steps.find(s => s.id === "review"), opts).secondOpinions.map(c => c.id);
  };
  const all = ids(store);
  assert.ok(all.includes("memory") && all.includes("code-review"));
  store.patch("coding", { steps:{ review:{ disabledChallengers:["memory", "code-review"] } } });
  store.patch("coding", { steps:{ review:{ agent:"local" } } });
  assert.throws(() => store.patch("coding", { steps:{ review:{ disabledChallengers:"memory" } } }), /array/);
  const reopened = Workflows.createWorkflows({ directory });
  assert.deepEqual(ids(reopened), all.filter(id => !["memory", "code-review"].includes(id)));
  reopened.patch("coding", { steps:{ review:{ disabledChallengers:[] } } });
  assert.deepEqual(ids(reopened), all);
  assert.equal(reopened.detail("coding").workflow.stepAgents.review.agent, "local");
});

test("composeMemoryChallenger respects project.projectMemory === false as 0 tokens", t => {
  const root = mkDir(t, "mem-flag-");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(docsPath, { recursive:true });
  fs.writeFileSync(path.join(docsPath, "MEMORY.md"), "# Project memory\n\n## Decisions\n- Owner: Never ship decorative left accent bars (PE-1984, 2026-12-10)\n", "utf8");

  assert.ok(Challengers.composeMemoryChallenger({ id:"p1", docsPath, projectMemory:true }));
  assert.equal(Challengers.composeMemoryChallenger({ id:"p1", docsPath, projectMemory:false }), null, "projectMemory: false disables memory Challenger at 0 tokens");
  assert.equal(Challengers.composeMemoryChallenger({ id:"p1", docsPath, memory:false }), null, "memory: false disables memory Challenger at 0 tokens");
});
