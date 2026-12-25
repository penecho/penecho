"use strict";
require("../helpers/safety.js");
// What an agent is doing right now, said in a few plain words. A raw command never stands on a task's row.
const test = require("node:test");
const assert = require("node:assert/strict");
const { nowFrom } = require("../../modules/agents/now-words.js");
const ran = (target, more = {}) => nowFrom({ kind:"tool", verb:"Ran", target, code:true, ...more });

test("a command is named by the file it reads or writes, or by the script or program it runs", () => {
  const said = {
    "cat files/new-look/menu.html":"Reading menu.html",
    "cd /work/app && sed -n 400,440p core.js":"Reading core.js",
    "cat src/a.js | head -40":"Reading a.js",
    "cat > files/a/menu.html <<EOF\n<h1>Menu</h1>":"Writing menu.html",
    "cat a.js 2>/dev/null":"Reading a.js",
    "sed -i '' s/a/b/ src/x.css":"Editing x.css",
    "node scripts/make-page.cjs --check":"Running make-page.cjs",
    "FOO=1 BAR=\"a b\" node tools/run.mjs x":"Running run.mjs",
    "python3 - <<EOF\nprint(1)":"Running python3",
    "npm run dev":"Running dev",
    "/usr/local/bin/ffmpeg -i a.mp4 b.mp4":"Running ffmpeg",
    "ls -la files":"Looking through files",
    "find . -name '*.md'":"Looking through files",
    "sleep 5":"Waiting",
    "for f in a b; do echo $f; done":"Running a command",
    "echo hi > x.txt":"Running a command",
  };
  for (const [command, words] of Object.entries(said)) assert.equal(ran(command), words, command);
});

test("the words PenEcho already had for common commands stay", () => {
  assert.equal(ran("npm test"), "Running tests");
  assert.equal(ran("npm run build"), "Checking build");
  assert.equal(ran("git -C /work/app status"), "Checking git status");
  assert.equal(ran("rg -n menu src"), "Searching code");
  assert.equal(ran("node x.js", { summary:"Opening the page at two widths" }), "Opening the page at two widths");
  assert.equal(nowFrom({ kind:"tool", verb:"Edited", target:"src/menu.html" }), "Editing menu.html");
  assert.equal(nowFrom({ kind:"say", text:"Checking it at 390 and 1440 wide.\nThen the bag." }), "Checking it at 390 and 1440 wide.");
  assert.equal(nowFrom({ kind:"note", text:"x" }), "");
});

test("no part of a long or odd command gets through", () => {
  for (const command of ["curl -H 'Authorization: Bearer abc123' https://example.com/x", "$(which node) -e 'secret()'", "./bin/$TOOL --token=abc", "a".repeat(400), "", "&& &&"]) {
    const words = ran(command);
    assert.match(words, /^(?:Running [\w.:@+-]{1,60}|Running a command|Running|Ran)$/, JSON.stringify(words));
    assert.doesNotMatch(words, /abc123|secret|token/);
  }
});
