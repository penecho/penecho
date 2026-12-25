require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { ROOT } = require("../helpers/source.js");

// The browser moves these on its own. Anything else in an animation without an end (a background's position, a shadow, a dash
// offset, left, a custom property) makes it work out the style of the whole window again 60 times a second, for as long as it is on screen.
const CHEAP = new Set(["transform", "opacity", "translate", "scale", "rotate", "animation-timing-function"]);
const HOW = "Move a layer of its own by transform or opacity instead (see .subl-seg.is-working::before in apps/web/lines/line/relay.css)";

// Every place a page of ours gets its look from: style files, and scripts and pages that carry a style.
const LOOK = ["apps", "modules", "packages", "public"].flatMap(folder => fs.readdirSync(path.join(ROOT, folder), { recursive:true })
  .map(name => path.join(folder, name).split(path.sep).join("/")))
  .filter(name => /\.(css|js|cjs|mjs|html)$/.test(name) && !/(^|\/)(node_modules|vendor|build)\//.test(name) && !/^public\/(examples|lines\/ui-templates)\//.test(name));

// The names of the animations a style plays without end, and what each named animation changes.
function readStyle(text) {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, ""), endless = [], changes = new Map();
  for (const { 0:head, 1:name, index } of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    const from = index + head.length;
    let depth = 1, end = from;
    while (depth && end < css.length) { depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0; end++; }
    changes.set(name, [...(changes.get(name) || []), ...css.slice(from, end - 1).matchAll(/[{;]\s*(-?-?[a-z][\w-]*)\s*:/g)].map(m => m[1]));
  }
  for (const [, value] of css.matchAll(/[{;\s]animation\s*:\s*([^;}]*)/g)) {
    // A comma inside cubic-bezier( ) is not between two animations.
    for (const one of value.split(/,(?![^(]*\))/)) if (/\binfinite\b/.test(one)) endless.push(one.trim());
  }
  // A name set on its own may join an animation without end, unless the file says that its own play once.
  const once = /animation-iteration-count\s*:\s*1\s*[;}]/.test(css);
  if (!once) for (const [, value] of css.matchAll(/animation-name\s*:\s*([^;}]*)/g)) endless.push(value.trim());
  return { endless, changes };
}
function costly(files) {
  const read = files.map(([name, text]) => [name, readStyle(text)]), wrong = [];
  const changes = new Map();
  for (const [, style] of read) for (const [name, props] of style.changes) changes.set(name, [...(changes.get(name) || []), ...props]);
  let seen = 0;
  for (const [file, style] of read) for (const one of style.endless) {
    if (one === "none") continue;
    seen++;
    const name = one.split(/\s+/).find(word => changes.has(word));
    if (!name) { wrong.push(`${file}: "${one}" names no animation this test can find`); continue; }
    const bad = [...new Set(changes.get(name).filter(prop => !CHEAP.has(prop)))];
    if (bad.length) wrong.push(`${file}: ${name} changes ${bad.join(", ")}`);
  }
  return { wrong, seen };
}

test("no animation without an end makes the browser redraw the page on every frame", () => {
  const { wrong, seen } = costly(LOOK.map(name => [name, fs.readFileSync(path.join(ROOT, name), "utf8")]).filter(([, text]) => /animation|@keyframes/.test(text)));
  assert.ok(seen > 40, `found ${seen} of them`);
  assert.deepEqual(wrong, [], HOW);
});

test("no script or picture on our pages runs one in another way", () => {
  const wrong = LOOK.filter(name => /^(apps|modules)\//.test(name)).filter(name => {
    const text = fs.readFileSync(path.join(ROOT, name), "utf8");
    return /iterations\s*:\s*(Infinity|1e\d)/.test(text) || /repeatCount\s*=\s*\\?["']indefinite/.test(text);
  });
  assert.deepEqual(wrong, [], HOW);
});

// A part of an SVG (and an <svg> itself) that turns or slides costs the same, however cheap the property: the browser moves it on its own only where
// one unit is one screen pixel, so never on a Retina screen or an enlarged page. A page box it moves on its own at every size.
const BOX = "Move a page box: movingPart in apps/web/lines/core.js, or an element around the <svg> (see .lasso-ring in public/index.html)";
// These play only while something loads, or once on the first page of a new user.
const BRIEF = new Set([".plugin-icon-button.loading svg", ".q-refresh-btn.is-spinning svg", ".st-spin",
  '#desktopUpdatePrompt[data-state="downloading"][data-progress="unknown"] .desktop-update-ring']);
const SVG_TAGS = "svg|g|path|circle|ellipse|line|polyline|polygon|rect|text|tspan|use|image";
// Rules that move a part of a drawing without end: the part is known by its tag, or by a class our own markup gives to such a tag.
function movedDrawings(files) {
  const inDrawing = new Set(), moves = new Set(), found = [];
  for (const [, text] of files) {
    for (const [, tag] of text.matchAll(new RegExp(`<(?:${SVG_TAGS})\\s([^<>]{0,600})`, "g"))) for (const name of /\bclass=\\?["']([^"']*)/.exec(tag)?.[1].match(/[\w-]+/g) || []) inDrawing.add(name);
    for (const [name, props] of readStyle(text).changes) if (props.some(prop => /^(transform|translate|scale|rotate)$/.test(prop))) moves.add(name);
  }
  for (const [file, raw] of files) {
    if (!raw.includes("infinite")) continue;
    // From the word back to the rule it is in: a search over whole rules is slow in a long script.
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    for (let at = text.indexOf("infinite"); at >= 0; at = text.indexOf("infinite", at + 1)) {
      const open = text.lastIndexOf("{", at), body = text.slice(open + 1, text.indexOf("}", at));
      const head = text.slice(Math.max(...["{", "}", ";"].map(mark => text.lastIndexOf(mark, open - 1))) + 1, open);
      if (!(body.match(/[\w-]+/g) || []).some(word => moves.has(word))) continue;
      for (const selector of head.split(/,(?![^(]*\))/).map(one => one.trim())) {
        const last = selector.split(/[\s>+~]+/).pop();
        if (last.includes("::") || BRIEF.has(selector)) continue;
        if (new RegExp(`^(?:${SVG_TAGS})\\b`).test(last) || (last.match(/\.[\w-]+/g) || []).some(name => inDrawing.has(name.slice(1)))) found.push(`${file}: ${selector}`);
      }
    }
  }
  return found;
}

test("no part of a drawing moves without end: a Retina screen makes the page work for each of its frames", () => {
  // The phone and iPad app is drawn by Safari's engine, which has no such rule.
  const files = LOOK.filter(name => !name.startsWith("apps/mobile/")).map(name => [name, fs.readFileSync(path.join(ROOT, name), "utf8")]);
  assert.deepEqual(movedDrawings(files), [], BOX);
});

test("the check for drawings knows a part by its tag and by its class", () => {
  const css = ".a .b { animation: x 1s linear infinite; } @keyframes x { to { transform: rotate(360deg); } }";
  assert.deepEqual(movedDrawings([["a.css", css], ["a.js", '`<circle class="b" r="2"/>`']]), ["a.css: .a .b"]);
  assert.deepEqual(movedDrawings([["a.css", css], ["a.js", "'<path d=\"M0 0\" class=\'c b\'/>'"]]), ["a.css: .a .b"]);
  assert.deepEqual(movedDrawings([["a.css", css], ["a.js", '`<span class="b"><svg class="c"></svg></span>`']]), [], "a page box around it");
  assert.deepEqual(movedDrawings([["a.css", css.replace(".a .b", ".a > svg")]]), ["a.css: .a > svg"]);
  assert.deepEqual(movedDrawings([["a.css", css.replace("transform: rotate(360deg)", "opacity: 0")], ["a.js", '`<g class="b">`']]), [], "fading is cheap at any size");
});

test("the check sees each kind of costly animation, and lets the cheap ones and those that end pass", () => {
  const wrong = css => costly([["a.css", css]]).wrong;
  for (const [prop, from] of [["background-position", "0 0"], ["box-shadow", "none"], ["left", "0"], ["stroke-dashoffset", "4"], ["--turn", "0deg"]]) {
    assert.deepEqual(wrong(`@keyframes x { from { ${prop}: ${from}; } } .a { animation: x 1s linear infinite; }`), [`a.css: x changes ${prop}`]);
    assert.deepEqual(wrong(`@keyframes x { from { ${prop}: ${from}; } } .a { animation: x 1s linear; }`), [], "it ends");
  }
  assert.deepEqual(wrong("@keyframes x{50%{opacity:0;transform:scale(2)}} .a{animation:x 1s cubic-bezier(.2, .7, .2, 1) infinite}"), []);
  assert.deepEqual(wrong("@keyframes ok{to{opacity:0}} @keyframes x{to{width:0}} .a{animation:ok 1s, x 1s infinite}"), ["a.css: x changes width"], "the second of two");
  assert.deepEqual(wrong("@keyframes ok{to{opacity:0}} @keyframes x{to{top:0}} .a{animation:ok 1s infinite} .b{animation-name:x}"), ["a.css: x changes top"], "a name set on its own");
  assert.equal(wrong(".a { animation: lost 1s infinite; }").length, 1, "a name nobody defines");
});
