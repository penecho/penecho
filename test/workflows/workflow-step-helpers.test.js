"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");

// The hidden `helper` line a step's agent ends with (one per Skill it was given) and the Settings switch that hides the helpers on Line steps.
// What a step's helpers look like on the Line page is in workflow-step-helpers-ui.test.js; the step data and prompt are in workflows-run.test.js.

test("a hidden helper line is read, hidden from the result, and kept to what was said", () => {
  const got = F.takeMeta('Fixed it.\n<!-- penecho: helper="Prove it before done | Re-ran the failing case." -->\n<!-- penecho: helper="small safe change|Kept the edit to one handler." -->\nDone.');
  assert.deepEqual(got.helpers, [{ name:"Prove it before done", text:"Re-ran the failing case." }, { name:"small safe change", text:"Kept the edit to one handler." }]);
  assert.doesNotMatch(got.text, /penecho:|helper=|Re-ran/);
  assert.match(got.text, /Fixed it\.\s+Done\./);
});

test("a helper line with no name or no words, or a repeated name, is not kept", () => {
  const got = F.takeMeta('<!-- penecho: helper="| said something" -->\n<!-- penecho: helper="Only a name" -->\n<!-- penecho: helper="Once | first" -->\n<!-- penecho: helper="ONCE | second" -->');
  assert.deepEqual(got.helpers, [{ name:"Once", text:"first" }]);
  assert.equal(F.takeMeta("Nothing hidden here.").helpers, undefined, "no key when there is nothing");
});

test("a helper line shown as an example in code is left alone, and each note is kept short", () => {
  const sample = 'Write `<!-- penecho: helper="Skill | words" -->` at the end.';
  const inline = F.takeMeta(sample);
  assert.equal(inline.helpers, undefined);
  assert.equal(inline.text, sample);
  const fenced = F.takeMeta('```\n<!-- penecho: helper="Skill | words" -->\n```');
  assert.equal(fenced.helpers, undefined);
  const long = F.takeMeta(`<!-- penecho: helper="Long | ${"word ".repeat(200)}" -->`);
  assert.ok(long.helpers[0].text.length <= 200);
  const many = F.takeMeta(Array.from({ length: 20 }, (_, n) => `<!-- penecho: helper="Skill ${n} | did ${n}" -->`).join("\n"));
  assert.equal(many.helpers.length, 8, "no more than eight");
});

test("the setting that hides the helpers is on by default and is kept", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-helpers-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });
  const open = () => new Service({ directory, agents:{ available:() => [] }, autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  const first = open();
  assert.equal(first.workflows.getRules().showHelpers, true);
  const patched = first.workflows.setRules({ showHelpers:false });
  assert.equal(patched.rules.showHelpers, false);
  assert.equal(patched.rules.showSteps, true, "the other display switches are not touched");
  first.close?.();
  const again = open();
  assert.equal(again.workflows.getRules().showHelpers, false, "kept after a restart");
  assert.equal(again.workflows.setRules({ showHelpers:true }).rules.showHelpers, true);
  again.close?.();
});

test("workflow-run findingsOf preserves text while extracting where, challenger attribution, and detail lines", () => {
  const { findingsOf } = require("../../modules/workflows/workflow-run.js");
  const md = [
    "### Security & Auth Review",
    "- [P0] `src/auth/token.ts:44` Missing expiry check on refresh token.",
    "  Expired tokens keep renewing indefinitely.",
    "### Code Review",
    "- [P1] `src/api/rate.ts:19` Retry loop ignores 429 Retry-After header (Code Review)",
    "- [P2] Unused helper import in `src/util.ts`",
  ].join("\n");
  const out = findingsOf(md, [
    { id:"security-auth-review", name:"Security & Auth Review" },
    { id:"code-review", name:"Code Review" },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].sev, "P0");
  assert.equal(out[0].where, "src/auth/token.ts:44");
  assert.equal(out[0].challenger, "security-auth-review");
  assert.equal(out[0].detail, "Expired tokens keep renewing indefinitely.");
  assert.equal(out[1].sev, "P1");
  assert.equal(out[1].where, "src/api/rate.ts:19");
  assert.equal(out[1].challenger, "code-review");
  assert.equal(out[2].sev, "P2");
  assert.equal(out[2].where, "src/util.ts");
  assert.equal(out[2].challenger, "code-review");
});

test("workflow-run findingsOf unwraps markdown links, extracts file link locations, splits bold/multi-sentence headlines into detail, and keeps continuation lines clean", () => {
  const { findingsOf } = require("../../modules/workflows/workflow-run.js");
  const md = [
    '- [P0] The final step\'s failure warning can disappear. In [line.js](file:///Users/demo/workspace/penecho_071_version/apps/web/lines/line.js#L11652), I rendered a Fix containing ### Verification followed by "Safari logout failed. Do not deploy."',
    "- [P1] Superseded verification remains in the main body. Running the existing [UI fixture](file:///Users/demo/workspace/penecho_071_version/test/workflows/workflow-multi-step-result.test.js#L795) showed both 38/38 and 52/52 tests passed, alongside the old summary.",
    "- **[P0] Short title.** Rest of explanation referencing [helper.js](file:///repo/src/helper.js#L22).",
    "  See also [notes.md](file:///repo/docs/notes.md) for follow-up.",
    "- [P1] **Second bold title**: Another explanation here.",
  ].join("\n");
  const out = findingsOf(md);
  assert.equal(out.length, 4);

  assert.equal(out[0].sev, "P0");
  assert.equal(out[0].text, "The final step's failure warning can disappear.");
  assert.equal(out[0].where, "/Users/demo/workspace/penecho_071_version/apps/web/lines/line.js:11652");
  assert.doesNotMatch(out[0].text, /file:\/\//);
  assert.doesNotMatch(out[0].detail, /file:\/\//);
  assert.match(out[0].detail, /^In line\.js, I rendered a Fix containing ### Verification/);

  assert.equal(out[1].sev, "P1");
  assert.equal(out[1].text, "Superseded verification remains in the main body.");
  assert.equal(out[1].where, "/Users/demo/workspace/penecho_071_version/test/workflows/workflow-multi-step-result.test.js:795");
  assert.doesNotMatch(out[1].text, /file:\/\//);
  assert.doesNotMatch(out[1].detail, /file:\/\//);
  assert.match(out[1].detail, /^Running the existing UI fixture showed both 38\/38 and 52\/52 tests passed/);

  assert.equal(out[2].sev, "P0");
  assert.equal(out[2].text, "Short title.");
  assert.equal(out[2].where, "/repo/src/helper.js:22");
  assert.equal(out[2].detail, "Rest of explanation referencing helper.js. See also notes.md for follow-up.");
  assert.doesNotMatch(out[2].detail, /file:\/\//);

  assert.equal(out[3].sev, "P1");
  assert.equal(out[3].text, "Second bold title");
  assert.equal(out[3].detail, "Another explanation here.");
});

test("workflow-run findingsOf handles unfinished markdown links in linear time, retains short bold headings, and extracts continuation-line file locations", () => {
  const { findingsOf } = require("../../modules/workflows/workflow-run.js");

  // P0: Unfinished file:/// link and adversarial repeated brackets/parens must not backtrack exponentially.
  const t0 = Date.now();
  const unfinished = findingsOf(`- [P0] Broken link [file.js](file:///${"a".repeat(2500)}\n- [P1] ${"[a]( ".repeat(2000)}still fast`);
  const elapsedMs = Date.now() - t0;
  assert.ok(elapsedMs < 500, `expected linear-time parse (<500ms), got ${elapsedMs}ms`);
  assert.equal(unfinished.length, 2);
  assert.equal(unfinished[0].text, "Broken link file.js");
  assert.doesNotMatch(unfinished[0].text, /file:\/\//);

  // Balanced nested parentheses in URLs still unwrap cleanly.
  const nested = findingsOf("- [P1] Check [doc.md](file:///repo/dir(1)/doc.md#L12) and ![icon](assets/a(1).png) now.");
  assert.equal(nested.length, 1);
  assert.equal(nested[0].text, "Check doc.md and icon now.");
  assert.equal(nested[0].where, "/repo/dir(1)/doc.md:12");

  // P1: Short bold headings must not drop the whole finding; empty/tiny tags still skipped.
  const shortBold = findingsOf([
    "- [P1] **API** rejects all saves. Retry fails.",
    "- [P1] **UI**",
    "  Button overlaps header on narrow screens.",
    "- [P1]",
    "  Continuation-only finding still survives.",
    "- [P1] ok",
    "- [P2]",
  ].join("\n"));
  assert.equal(shortBold.length, 3);
  assert.equal(shortBold[0].sev, "P1");
  assert.equal(shortBold[0].text, "API");
  assert.equal(shortBold[0].detail, "rejects all saves. Retry fails.");
  assert.equal(shortBold[1].text, "UI");
  assert.equal(shortBold[1].detail, "Button overlaps header on narrow screens.");
  assert.equal(shortBold[2].text, "Continuation-only finding still survives.");

  // P1: File locations in continuation-line Markdown links are extracted before stripping Markdown.
  const contLoc = findingsOf([
    "- [P1] Save fails silently.",
    "  See [handler](src/save.js#L23) and retry.",
    "- [P0] Auth refresh drops session.",
    "  Inspect [token](file:///repo/src/auth/token.js#L44-L50) before deploying.",
  ].join("\n"));
  assert.equal(contLoc.length, 2);
  assert.equal(contLoc[0].where, "src/save.js:23");
  assert.equal(contLoc[0].detail, "See handler and retry.");
  assert.equal(contLoc[1].where, "/repo/src/auth/token.js:44-50");
  assert.equal(contLoc[1].detail, "Inspect token before deploying.");
});
