require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createChallengers } = require("../../modules/skills/challengers.js");
const { createSkills } = require("../../modules/skills/skills.js");

const ROOT = path.join(__dirname, "..", "..");

function linesOfThePage() {
  const phrases = {}, window = { linesAddPhrases:map => Object.assign(phrases, map) };
  const code = fs.readFileSync(path.join(ROOT, "apps/web/lines/skills/helper-lines.js"), "utf8");
  const { HELPER_LINES, helperLine } = vm.runInNewContext(`${code}\n({ HELPER_LINES, helperLine })`, { window });
  return { HELPER_LINES, helperLine, phrases };
}

test("every workflow, Challenger and skill PenEcho ships says in one plain line, in both languages, what it does", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-helper-lines-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  const { HELPER_LINES, phrases } = linesOfThePage();
  const library = path.join(ROOT, "modules/workflows/library");
  const shipped = {
    workflows:fs.readdirSync(library).filter(id => fs.existsSync(path.join(library, id, "workflow.md"))),
    challengers:createChallengers({ directory }).all().map(x => x.id),
    skills:createSkills({ directory }).all().map(x => x.id),
  };
  for (const [kind, ids] of Object.entries(shipped)) {
    assert.ok(ids.length > 10, `${kind} are listed`);
    assert.deepEqual(ids.filter(id => !HELPER_LINES[kind][id]), [], `${kind} without a line in skills/helper-lines.js`);
    assert.deepEqual(Object.keys(HELPER_LINES[kind]).filter(id => !ids.includes(id)), [], `${kind} that PenEcho no longer ships`);
    for (const line of Object.values(HELPER_LINES[kind])) {
      assert.ok(line.length <= 56, `“${line}” fits a card`);
      assert.match(phrases[line] || "", /[\u4e00-\u9fff]/, `“${line}” has its Chinese`);
    }
  }
});

test("a helper that a person wrote or changed keeps its own words", () => {
  const { helperLine } = linesOfThePage();
  assert.equal(helperLine("challengers", { id:"plan-review", builtIn:true, changed:false }), "Reads the plan as the one who has to build it.");
  assert.equal(helperLine("challengers", { id:"plan-review", builtIn:true, changed:true }), "");
  assert.equal(helperLine("skills", { id:"plain-words" }), "");
  assert.equal(helperLine("workflows", { id:"coding", source:"shipped", customised:false }), "One change to the code: built, reviewed, fixed.");
  assert.equal(helperLine("workflows", { id:"coding", source:"shipped", customised:true }), "");
  assert.equal(helperLine("workflows", { id:"coding", source:"mine" }), "");
});
