"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixReportOf } = require("../../modules/workflows/run/fix-report.js");
const { findingsOf } = require("../../modules/workflows/run/findings.js");

const REVIEW = findingsOf([
  "### Code review", "",
  "- [P0] **Orders are written twice.** `orders/create.js:41` A second tap sends the order again.",
  "- [P1] **The total ignores the discount.** `checkout/bag.js` Ten percent off still shows the full price.",
  "- [P1] **The template tabs are missing on a phone.** `menu/tabs.js` At 375 px nobody can choose a template.",
  "- [P2] **One picture has no description.** `pickup.html` Screen readers skip it.",
  "", "Review: P0=1 P1=2 P2=1 P3=0",
].join("\n"));
const read = (text, kind) => fixReportOf(text, REVIEW, kind);
const which = got => got && got.declined.map(d => d.at);

test("a report that fixed everything declines nothing, however it says so", () => {
  for (const words of [
    "All three findings are fixed. No P0/P1 finding was declined.",
    "All three are fixed and verified. None of the P0/P1 findings were declined.",
    "I fixed all of them and declined none.",
    "All review findings were true and are fixed; none declined.",
    "- **Declined P0/P1 findings**: None (both reproduced as reported).",
    "- **Declined findings:** None. No earlier claims changed.",
    "### Fixed findings (0 declined)\n\n1. Orders are written once.",
    "**Left:** nothing declined; there were no P2 findings.",
    "Nothing was declined. The earlier claim that all tests pass still holds.",
    "*(No P0/P1 findings were declined; the P2 finding was left untouched per step scope.)*",
    "三条都修好了，没有拒绝任何一条。",
    "Orders are written once, the total counts the discount, and the tabs are back.",
  ]) assert.equal(read(words), null, words);
});

test("a declined finding is found by its own words, with the reason the agent gave", () => {
  const item = read("Two of the three findings are fixed, and I declined the third because it goes against your rule for phones.\n\n"
    + "- **Orders are written twice (P0), fixed:** the second tap does nothing.\n"
    + "- **Template tabs on a phone (P1), declined:** the phone layout hides them on purpose, following your rule that phone pages keep only the main job. They are still chosen by asking.\n");
  assert.deepEqual(item, { declined:[{ at:2, why:"The phone layout hides them on purpose, following your rule that phone pages keep only the main job." }] }, "the list item says more than the sentence that sums it up");

  assert.deepEqual(read("- **[P1] The total ignores the discount** (checkout/bag.js): Declined — prices already include it."),
    { declined:[{ at:1, why:"Prices already include it." }] });
  assert.deepEqual(read("- **The total and its discount:** I declined this. Prices in `today.js` already include it."),
    { declined:[{ at:1, why:"Prices in today.js already include it." }] }, "the reason may be the next sentence");
  assert.deepEqual(read("### Fixed\n\n- Orders are written once.\n\n### Declined\n\n- The total and the discount: prices already include it."),
    { declined:[{ at:1, why:"Prices already include it." }] }, "a heading speaks for the items under it");
  assert.deepEqual(read("| Finding | Outcome | Declined |\n|---|---|---|\n| Orders are written twice | Fixed | |\n| The total ignores the discount | Declined | Prices include it already. |"),
    { declined:[{ at:1, why:"Prices include it already." }] }, "the head of a table declines nothing");
  assert.deepEqual(read("两条已修好。\n\n- The template tabs（P1），未采纳：手机上只留最要紧的内容，这是你定的规则。"),
    { declined:[{ at:2, why:"手机上只留最要紧的内容，这是你定的规则。" }] });
});

test("one part declined is said as such, and not as a finding that was fixed", () => {
  const got = read("All three are fixed, with one part declined.\n\n- **Template tabs on a phone:** declined for the smallest phones. They have no room for it.");
  assert.deepEqual(which(got), [2]);
  assert.equal(got.declined[0].partly, true);
});

test("when the report does not say which, only a single finding or its place decides; otherwise it stays open", () => {
  const one = REVIEW.slice(0, 1);
  assert.deepEqual(fixReportOf("The review had one P0, and I declined it. This cannot happen: the database refuses a second order.", one),
    { declined:[{ at:0, why:"This cannot happen: the database refuses a second order." }] });
  assert.deepEqual(which(read("Two are fixed, and I declined the second.")), [1], "its place in the review's list");
  assert.deepEqual(read("Two are fixed and one declined, as it cannot happen here."), { declined:[], unsure:1 }, "never guessed");
});

test("cards, payments and quoted words that were declined are the product's, not the agent's", () => {
  for (const words of [
    "Fixed. A declined card now keeps the bag, and orders are written once.",
    "Orders are written once. Payments declined by the bank show \"Your card was declined.\"",
    "The total counts the discount; `status: declined` is logged.",
  ]) assert.equal(read(words), null, words);
});

test("only what this step was asked to fix counts", () => {
  assert.equal(read("- **One picture has no description (P2), declined:** it is only decoration."), null, "P2 is left for the person anyway");
  assert.equal(fixReportOf("- **The total ignores the discount (P1), declined:** prices include it.", REVIEW, "p0"), null, "a step that fixes P0 only");
  const checks = [{ sev:"FAIL", text:"The page opens in under a second" }, { sev:"UNVERIFIED", text:"The order arrives by email" }];
  assert.deepEqual(which(fixReportOf("- **The order arrives by email**: declined, there is no mail server here.", checks, "checks")), [1]);
  assert.equal(fixReportOf("", REVIEW), null);
  assert.equal(fixReportOf("I declined it.", []), null);
});

test("a long report costs about as much as reading it once", () => {
  const long = `${"The order page now waits for the server before it says that the order is in. ".repeat(4000)}\n\nNone declined.`;
  const start = process.hrtime.bigint();
  assert.equal(read(long), null);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 400, "300 KB of words are read in well under half a second");
});

test("the condition of a waiting step reads as a sentence, whatever the checking step is called", () => {
  const { stepConditionText } = require("../../modules/workflows/run/front.js");
  const said = (name, kind = "p0p1") => stepConditionText({ when:{ kind, step:"check" } }, [{ id:"check", name }]);
  assert.equal(said("Review"), "Only if the review finds P0 or P1");
  assert.equal(said("Cold read", "p0"), "Only if the cold read finds P0");
  assert.equal(said("Walk through it"), "Only if “Walk through it” finds P0 or P1");
});
