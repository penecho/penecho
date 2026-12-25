"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const F = require("../../modules/projects/format.js");
const { workOutputs } = require("../../modules/projects/work-outputs.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-work-outputs-summary-")));
test.after(() => fs.rmSync(temp, { recursive:true, force:true }));
const write = (file, text = "x") => { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); };

function loadStepPlain() {
  const src = require("../helpers/source.js").source("apps/web/lines/line.js");
  const clipStart = src.indexOf("function clipClean(");
  const clipEnd = src.indexOf("\nfunction ", clipStart + 1);
  assert.ok(clipStart >= 0 && clipEnd > clipStart, "clipClean found in line.js");
  const start = src.indexOf("function stepPlain(");
  const end = src.indexOf("\nfunction cleanAskBody(", start);
  assert.ok(start >= 0 && end > start, "stepPlain found in line.js");
  const ctx = vm.createContext({ Math, RegExp, String });
  vm.runInContext(`${src.slice(clipStart, clipEnd)}\n${src.slice(start, end)}\nthis.stepPlain = stepPlain;`, ctx);
  return ctx.stepPlain;
}

test("workOutputs ignores bare/backticked paths pointing into another Line's files folder", () => {
  const docs = path.join(temp, "cross-line-plain");
  write(path.join(docs, "files/other-line/next-step-details.html"), "<title>Next step: say what each button does</title>");
  write(path.join(docs, "files/this-line/own-page.html"), "<title>Own page</title>");
  const result = F.resultOf([
    "No code was changed. The sidebar was flipping between two sources.",
    "- *(Side note)*: its Work 1 did create `files/other-line/next-step-details.html`, and also see files/this-line/own-page.html.",
    `- Also mentioned absolute path \`${path.join(docs, "files/other-line/next-step-details.html")}\`.`,
  ].join("\n"));
  const made = workOutputs({
    detail:"works/this-line/work-1.md",
    result,
    docs,
    exists:rel => fs.existsSync(path.join(docs, rel)),
    self:"this-line",
    isLine:slug => slug === "this-line" || slug === "other-line",
  });
  assert.deepEqual(
    made.outputs.map(o => [o.kind, o.path, o.title]),
    [["page", "files/this-line/own-page.html", "Own page"]],
  );
});

test("workOutputs keeps explicit relative links to another Line's folder (e.g. sub-Line deliverables)", () => {
  const docs = path.join(temp, "explicit-link");
  write(path.join(docs, "files/parent-line/memo.md"), "# Memo");
  const result = F.resultOf("Wrote the [Round 1 memo](../../files/parent-line/memo.md).");
  const made = workOutputs({
    detail:"works/sub-line/work-1.md",
    result,
    docs,
    exists:rel => fs.existsSync(path.join(docs, rel)),
    self:"sub-line",
    isLine:slug => slug === "sub-line" || slug === "parent-line",
  });
  assert.deepEqual(
    made.outputs.map(o => [o.kind, o.path, o.title]),
    [["document", "files/parent-line/memo.md", "Round 1 memo"]],
  );
});

test("workOutputs includes standalone WebP images and shows a PNG with a WebP copy once", () => {
  const docs = path.join(temp, "webp-outputs"), folder = "files/this-line";
  for (const name of ["generated.webp", "drawing.png", "drawing.webp"]) write(path.join(docs, folder, name));
  const result = F.resultOf("[Generated image](generated.webp), [Drawing copy](drawing.webp), and [Drawing](drawing.png).");
  const made = workOutputs({ detail:"works/this-line/work-1.md", result, docs, self:"this-line", exists:rel => fs.existsSync(path.join(docs, rel)) });
  assert.deepEqual(made.outputs.map(o => [o.kind, o.path]), [["picture", `${folder}/generated.webp`], ["picture", `${folder}/drawing.png`]]);
});

test("workOutputs ignores line-citation links (#L...) and pre-existing links to another Line (relative, absolute, or file://)", () => {
  const docs = path.join(temp, "file-uri-citation");
  const oldPage = path.join(docs, "files/other-line/sonic-player.html");
  const oldRelPage = path.join(docs, "files/other-line/next-step-details.html");
  const oldAbsDoc = path.join(docs, "files/other-line/windows-desktop-comparison.md");
  const oldDoc = path.join(docs, "files/other-line/spec.md");
  const freshDoc = path.join(docs, "files/other-line/daily-report.md");
  write(oldPage, "<title>Sonic Player</title>");
  write(oldRelPage, "<title>Next step: say what each button does</title>");
  write(oldAbsDoc, "# Comparison");
  write(oldDoc, "# Spec\nline 2");
  write(freshDoc, "# Today");
  const workStart = Date.UTC(2026, 11, 9, 9, 25, 0);
  const mtimes = new Map([
    ["files/other-line/sonic-player.html", workStart - 40 * 60 * 1000],
    ["files/other-line/next-step-details.html", workStart - 2 * 60 * 1000],
    ["files/other-line/windows-desktop-comparison.md", workStart - 90 * 60 * 1000],
    ["files/other-line/spec.md", workStart + 5 * 60 * 1000],
    ["files/other-line/daily-report.md", workStart + 5 * 60 * 1000],
  ]);
  const result = F.resultOf([
    `Investigated [sonic-player.html](file://${oldPage}), [Next step](../../files/other-line/next-step-details.html), [Comparison](${oldAbsDoc}), and cited [spec.md](file://${oldDoc}#L1-L2).`,
    `Created [Today's report](file://${freshDoc}).`,
  ].join("\n"));
  const made = workOutputs({
    detail:"works/this-line/work-1.md",
    result,
    docs,
    exists:rel => fs.existsSync(path.join(docs, rel)),
    self:"this-line",
    isLine:slug => slug === "this-line" || slug === "other-line",
    startedAt:workStart,
    mtimeOf:rel => mtimes.get(rel) || 0,
  });
  assert.deepEqual(
    made.outputs.map(o => [o.kind, o.path, o.title]),
    [["document", "files/other-line/daily-report.md", "Today's report"]],
  );
});

test("stepPlain does not stop at a short lead-in like 'No code was changed.'", () => {
  const stepPlain = loadStepPlain();
  const sample = "No code was changed. The PenEcho sidebar was flipping between a **short list** (pic1) and a **long list** (pic2) because the **browser** and the **running `3889` server** were using two different rules to decide whether finished routine Lines belong in the sidebar.";
  const got = stepPlain(sample, 220);
  assert.ok(got.startsWith("No code was changed. The PenEcho sidebar was flipping"), `got: ${got}`);
  assert.ok(got.length > 100 && got.length <= 220, `length=${got.length}`);

  // Substantial first sentence still stops cleanly at sentence 1 without spilling into sentence 2.
  const longFirst = "The sidebar list switched between short and long because the running server still held the old line-status rule in memory. Extra debugging notes follow here.";
  assert.equal(
    stepPlain(longFirst, 220),
    "The sidebar list switched between short and long because the running server still held the old line-status rule in memory.",
  );

  // Chinese short lead-in also continues past the first period without needing a space after '。'.
  const zh = "没有改代码。左侧列表之所以在长短之间来回切换，是因为浏览器和后台服务用了两套不同的规则。";
  assert.equal(stepPlain(zh, 150), zh);

  // Very short entire reply stays intact.
  assert.equal(stepPlain("Done.", 220), "Done.");
});

test("workOutputs finds a bare link to a page in the Line's own files folder", () => {
  const docs = path.join(temp, "bare-own-link");
  write(path.join(docs, "files/this-line/next-step-details.html"), "<title>Next step designs</title>");
  const result = F.resultOf("[Next step designs](next-step-details.html) (tabs A, B, C) and a [missing one](gone.html).");
  const made = workOutputs({
    detail:"works/this-line/work-1.md",
    result,
    docs,
    exists:rel => fs.existsSync(path.join(docs, rel)),
    self:"this-line",
    isLine:slug => slug === "this-line",
  });
  assert.deepEqual(made.outputs.map(o => [o.kind, o.path]), [["page", "files/this-line/next-step-details.html"]]);
});

test("workOutputs ignores unmodified earlier-Work deliverables in the same Line and summaryOf/stepPlain skip 'Waiting for ...' placeholders", () => {
  const docs = path.join(temp, "same-line-older");
  write(path.join(docs, "files/this-line/ipad-canvas-simple.html"), "<title>Simple Canvas</title>");
  write(path.join(docs, "files/this-line/ipad-other-pages-simple.html"), "<title>Simple Pages</title>");
  const workStart = Date.UTC(2026, 11, 7, 5, 36, 0);
  const mtimes = new Map([
    ["files/this-line/ipad-canvas-simple.html", workStart - 3 * 60 * 1000],
    ["files/this-line/ipad-other-pages-simple.html", workStart + 10 * 60 * 1000],
  ]);
  const result = F.resultOf(
    "Designed [Other Pages](../../files/this-line/ipad-other-pages-simple.html) (alongside [Simple Canvas](../../files/this-line/ipad-canvas-simple.html)).",
  );
  const made = workOutputs({
    detail:"works/this-line/work-10.md",
    result,
    docs,
    exists:rel => fs.existsSync(path.join(docs, rel)),
    self:"this-line",
    isLine:slug => slug === "this-line",
    startedAt:workStart,
    mtimeOf:rel => mtimes.get(rel) || 0,
  });
  assert.deepEqual(
    made.outputs.map(o => [o.kind, o.path, o.title]),
    [["page", "files/this-line/ipad-other-pages-simple.html", "Simple Pages"]],
  );

  const waitingMd = "Waiting for the design Sub-Line to finish.\n\nThe design is ready to try: [iPad Canvas](../../files/this-line/ipad-canvas-simple.html). No app code changed.";
  assert.match(F.summaryOf(waitingMd), /^The design is ready to try:/);
  const stepPlain = loadStepPlain();
  assert.match(stepPlain(waitingMd, 220), /^The design is ready to try:/);
});
