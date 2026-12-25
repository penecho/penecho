require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { ROOT } = require("../helpers/source.js");

// A style rule that asks one of the page's outermost elements what is anywhere inside it, such as body:has(.is-dragging) .card, is asked again at each
// change of the page. The browser then works out the look of every button and label again: on a long Task 3,500 elements, over 30 times for one click.
// Ask the elements beside it (#app:has(~ .popup)) or a direct child, or let the script set a class.
const OUTERMOST = /(?:^|[\s,(>+~])(?:html|body|:root|#app|\.shell)(?![\w-])(?:(?!:has\()[^\s>+~,{])*:has\(\s*([^>~+\s])/;
const ON_THE_CANVAS = [
  // The drawing Canvas has a page of its own, with few elements beside the drawing.
  'apps/web/canvas/styles/studio-shell/chrome.css :root[data-penecho-companion="minimal"]:has(.topbar > .companion-tabs:not([hidden]))',
  'apps/web/canvas/styles/studio-shell/chrome.css :root[data-penecho-companion="minimal"]:has(.topbar > .companion-tabs:not([hidden])) #companionCanvasNew',
  "apps/web/canvas/styles/studio-shell/projects.css body:has(:is(.canvas-more-menu, .canvas-share-menu, #mcpStatusPopover):not([hidden])) .canvas-ai-hint",
  'apps/web/lines/project-lines-entry.css body[data-theme="studio"]:has(#aiToolsSection > .assist-bar.in-ai-bar.visible:not(.is-request-hidden)) .project-lines-elsewhere',
  'apps/web/lines/project-lines-entry.css body[data-theme="studio"]:has(#aiToolsSection > .assist-bar.in-ai-bar.visible:not(.is-request-hidden)) .project-lines-context-strip',
];
const pageWide = css => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)].map(m => m[1].trim().replace(/\s+/g, " ")).filter(sel => OUTERMOST.test(sel));

test("no style rule asks the whole page what is inside it", () => {
  const files = fs.readdirSync(path.join(ROOT, "apps/web"), { recursive:true }).map(name => `apps/web/${name.split(path.sep).join("/")}`).filter(name => name.endsWith(".css"));
  assert.ok(files.length > 60, `found ${files.length} style files`);
  const found = files.flatMap(name => pageWide(fs.readFileSync(path.join(ROOT, name), "utf8")).map(sel => `${name} ${sel}`));
  assert.deepEqual(found.filter(one => !ON_THE_CANVAS.includes(one)), [], "Ask what stands beside it, or let the script set a class");
  assert.deepEqual(ON_THE_CANVAS.filter(one => !found.includes(one)), [], "this one is gone: take it off the list");
});

test("the check knows a rule that asks the whole page from one that asks its neighbours", () => {
  for (const bad of ["body:has(.is-dragging) .a", "#app:has(.x.is-dragging) .shell iframe", "html[data-desktop]:has(#lightbox:not([hidden]), dialog[open]) :is(.a, .b)", ":is(.a, body:has(.b)) iframe", ".x, body.y:has(:is(.a)) .b"])
    assert.equal(pageWide(`${bad} { color: red; }`).length, 1, bad);
  for (const fine of ["#app:has(~ :is(.a, .b)) .c", "#rail:has(> .r.is-dragging) ~ .shell iframe", ".app-card:has(.x) .y", "body.z .row:has(.x)", "#lightbox:not([hidden]):has(> .fv) ~ #toast", "html .home:has(.a)"])
    assert.equal(pageWide(`${fine} { color: red; }`).length, 0, fine);
});
