require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { labelText } = require("../../modules/ratings/next-ask-label.js");

const ROOT = path.join(__dirname, "..", "..");
const LIBRARY = path.join(ROOT, "modules/workflows/library");

function words(zh = false) {
  const phrases = {}, patterns = [], code = fs.readFileSync(path.join(ROOT, "apps/web/lines/line/next-words.js"), "utf8");
  const context = { linesAddPhrases:(map, more = []) => { Object.assign(phrases, map); patterns.push(...more); }, linesIsZh:() => zh };
  return { ...vm.runInNewContext(`${code}\n({ NEXT_WORDS, nextAsk, nextSay })`, context), phrases, patterns };
}
/** Every suggestion in the workflows PenEcho ships: "- Button | the request it sends". */
function shipped() {
  return fs.readdirSync(LIBRARY).flatMap(id => {
    const file = path.join(LIBRARY, id, "workflow.md");
    if (!fs.existsSync(file)) return [];
    const next = /^## Next\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(fs.readFileSync(file, "utf8"))?.[1] || "";
    return next.split("\n").filter(line => line.startsWith("- ")).map(line => { const [label, ask] = line.slice(2).split(" | "); return { id, label:label.trim(), ask:ask.trim() }; });
  });
}

test("every suggestion a shipped workflow makes has its Chinese, for the button and for the request", () => {
  const { phrases, NEXT_WORDS } = words(), all = shipped();
  assert.ok(all.length > 20, "the workflows make suggestions");
  for (const { id, label, ask } of all) {
    assert.match(phrases[label] || "", /[\u4e00-\u9fff]/, `${id}: “${label}”`);
    assert.match(phrases[ask] || "", /[\u4e00-\u9fff]/, `${id}: “${ask}”`);
  }
  const known = new Set(all.map(x => `${x.label}|${x.ask}`));
  assert.deepEqual(Array.from(NEXT_WORDS).filter(([label, , ask]) => !known.has(`${label}|${ask}`)).map(([label]) => label), [], "suggestions no workflow makes any more");
});

test("a Chinese page sends the Chinese request it shows, and nothing an agent wrote is changed", () => {
  const ask = "Design one more direction for the same page that differs clearly in layout and tone, so I can compare.";
  assert.equal(words(false).nextAsk(ask), ask);
  const zh = words(true);
  assert.equal(zh.nextAsk(ask), zh.phrases[ask]);
  assert.equal(zh.nextAsk("Build the chosen design works/a.html into the app"), "Build the chosen design works/a.html into the app");
  assert.equal(zh.nextAsk("constructor"), "constructor");
});

test("a click on a suggestion never counts as a complaint about the agent's work, in either language", () => {
  for (const [label, , ask, zh] of words().NEXT_WORDS) { assert.equal(labelText(ask), "N", `${label}: ${ask}`); assert.equal(labelText(zh), "N", `${label}: ${zh}`); }
});

test("the hand-over to a fix names a file for the agent, and says what it is about to the person", () => {
  const { nextSay, patterns } = words();
  assert.equal(nextSay("Fix the P2 and P3 findings from Work 2: works/give-the-menu-a-new-8/work-2.md."), "The small problems the check left open.");
  assert.equal(nextSay("Fix the P0 and P1 findings from Work 2: works/x/work-2.md."), "The serious problems the check found.");
  assert.equal(nextSay("Ask me ten questions."), "Ask me ten questions.");
  const zh = text => { const [re, to] = patterns.find(([p]) => p.test(text)) || []; return re ? text.replace(re, to) : text; };
  assert.equal(zh("Fix 1 smaller finding"), "修好剩下的 1 个小问题");
  assert.equal(zh("Fix 2 serious findings"), "修好 2 个严重问题");
});
