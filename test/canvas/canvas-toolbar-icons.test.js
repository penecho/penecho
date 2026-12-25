"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");
const read = (file) => require("../helpers/source.js").source(file);

function buttonBlock(html, id) {
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start >= 0, `expected button #${id} in public/index.html`);
  const end = html.indexOf("</button>", start);
  assert.ok(end > start, `expected closing </button> for #${id}`);
  return html.slice(start, end + "</button>".length);
}

test("Canvas toolbar uses the 01 · Quiet Wire SVG icons without hardcoded colors", () => {
  const html = read("public/index.html");

  const expectedIcons = [
    ["canvasViewBtn", /<path d="M3\.6 12Q12 5\.4 20\.4 12Q12 18\.6 3\.6 12Z"\/><circle cx="12" cy="12" r="2\.4"\/>/],
    ["handToolBtn", /<path d="M8\.6 13\.6V7\.4a1\.55 1\.55 0 0 1 3\.1 0V6\.2a1\.55 1\.55 0 0 1 3\.1 0v1\.8a1\.55 1\.55 0 0 1 3\.1 0v6\.2a5\.2 5\.2 0 0 1-5\.2 5\.2h-1\.1a4\.7 4\.7 0 0 1-3\.9-2\.1l-3\.0-3\.6a1\.5 1\.5 0 0 1 2\.25-1\.95l1\.65 1\.85"\/><path d="M11\.7 7\.4v3\.8M14\.8 8\.0v3\.2"\/>/],
    ["penToolBtn", /<path d="M4\.8 19\.2l1\.5-5\.2 8\.7-8\.7a2 2 0 0 1 2\.83 0l\.87\.87a2 2 0 0 1 0 2\.83l-8\.7 8\.7-5\.2 1\.5Z"\/>/],
    ["eraserToolBtn", /data-eraser-icon="freehand"[^>]*><g transform="rotate\(-42 12 12\)"><rect x="4\.8" y="8\.1" width="14\.4" height="7\.8" rx="2\.4"\/><line x1="10\.8" y1="8\.1" x2="10\.8" y2="15\.9"\/><\/g><\/svg>/],
    ["fillToolBtn", /<path d="M5\.2 11\.4 11 5\.6l6\.4 6\.4-5\.8 5\.8a1\.6 1\.6 0 0 1-2\.26 0L5\.2 13\.66a1\.6 1\.6 0 0 1 0-2\.26Z"\/><path d="M5\.6 11\.2h11\.6"\/>/],
    ["lassoToolBtn", /<svg class="lasso-glyph"[^>]*><path class="lasso-spark" d="M16\.9 3\.2c\.5 2\.45 1\.45 3\.4 3\.9 3\.9-2\.45\.5-3\.4 1\.45-3\.9 3\.9-\.5-2\.45-1\.45-3\.4-3\.9-3\.9 2\.45-\.5 3\.4-1\.45 3\.9-3\.9Z"\/><\/svg><span class="lasso-ring" aria-hidden="true"><span class="lasso-loop"><svg viewBox="0 0 24 24"><path d="M16\.43 9\.62A6\.3 6\.3 0 1 1 9\.4 7\.0"\/><\/svg><\/span><\/span>/],
    ["textToolBtn", /<path d="M6\.2 6h11\.6M12 6v12\.5"\/>/],
    ["assistToolsBtn", /<rect x="4\.5" y="10\.3" width="8\.8" height="8\.8" rx="1\.4"\/><path d="M11\.1 10\.3a4\.2 4\.2 0 1 1 2\.2 2\.2"\/>/],
    ["imagePickerBtn", /<rect x="4" y="5" width="16" height="14" rx="2\.8"\/><path d="M4\.6 16\.2Q11 10\.6 19\.4 16\.4"\/><circle class="icon-dot" cx="9\.2" cy="9\.4" r="1\.25" fill="currentColor" stroke="none"\/>/],
    ["canvasUndoBtn", /<path d="M9\.6 6\.2 6 9\.6l3\.6 3\.4"\/><path d="M6\.4 9\.6h7\.4a4\.2 4\.2 0 0 1 0 8\.4h-3\.4"\/>/],
    ["canvasRedoBtn", /<path d="M14\.4 6\.2 18 9\.6l-3\.6 3\.4"\/><path d="M17\.6 9\.6h-7\.4a4\.2 4\.2 0 0 0 0 8\.4h3\.4"\/>/],
    ["fullscreenBtn", /class="fullscreen-enter"[^>]*><path d="M5 9\.2V6\.8A1\.8 1\.8 0 0 1 6\.8 5h2\.4M14\.8 5h2\.4A1\.8 1\.8 0 0 1 19 6\.8v2\.4M19 14\.8v2\.4a1\.8 1\.8 0 0 1-1\.8 1\.8h-2\.4M9\.2 19H6\.8A1\.8 1\.8 0 0 1 5 17\.2v-2\.4"\/><\/svg>/],
    ["fullscreenBtn", /class="fullscreen-exit"[^>]*><path d="M5 9\.2h2\.4A1\.8 1\.8 0 0 0 9\.2 7\.4V5M19 9\.2h-2\.4a1\.8 1\.8 0 0 1-1\.8-1\.8V5M19 14\.8h-2\.4a1\.8 1\.8 0 0 0-1\.8 1\.8V19M5 14\.8h2\.4a1\.8 1\.8 0 0 1 1\.8 1\.8V19"\/><\/svg>/],
    ["gridToggle", /<rect x="4\.8" y="4\.8" width="14\.4" height="14\.4" rx="2\.6"\/><path d="M12 4\.8v14\.4M4\.8 12h14\.4"\/>/],
    ["aiToolbarRun", /class="run-ai-spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 4\.2c\.65 4\.8 2\.95 7\.1 7\.8 7\.8-4\.85\.7-7\.15 3-7\.8 7\.8-\.65-4\.8-2\.95-7\.1-7\.8-7\.8 4\.85-\.7 7\.15-3 7\.8-7\.8Z"\/><\/svg>/],
    ["auto", /class="ai-mode-icon" viewBox="0 0 24 24" aria-hidden="true"><rect class="ai-mode-track" x="4\.5" y="7\.5" width="15" height="9" rx="4\.5"\/><circle class="ai-mode-knob" cx="9" cy="12" r="2\.2"\/><\/svg>/],
    ["aiModelButton", /class="ai-model-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10\.9 4\.85Q12 4\.2 13\.1 4\.85l4\.5 2\.6Q18\.75 8\.1 18\.75 9\.4v5\.2q0 1\.3-1\.15 1\.95l-4\.5 2\.6Q12 19\.8 10\.9 19\.15l-4\.5-2\.6Q5\.25 15\.9 5\.25 14\.6V9\.4q0-1\.3 1\.15-1\.95Z"\/><circle cx="12" cy="12" r="2\.3"\/><\/svg>/],
  ];

  for (const [id, pattern] of expectedIcons) {
    const block = buttonBlock(html, id);
    assert.match(block, pattern, `#${id} should use the Quiet Wire SVG glyph`);
    assert.doesNotMatch(block, /#[0-9a-f]{3,6}\b/i, `#${id} SVG must not hardcode hex colors so dark mode inherits theme tokens`);
  }

  // Companion rail mirrors the Quiet Wire glyphs for Hand, Pen, Eraser, Undo, and Redo.
  const railStart = html.indexOf('id="companionRail"');
  const railEnd = html.indexOf("</nav>", railStart);
  assert.ok(railStart >= 0 && railEnd > railStart, "companionRail markup exists");
  const railHtml = html.slice(railStart, railEnd);
  assert.match(railHtml, /M8\.6 13\.6V7\.4a1\.55 1\.55 0 0 1 3\.1 0/, "companionRail Hand uses Quiet Wire");
  assert.match(railHtml, /M4\.8 19\.2l1\.5-5\.2 8\.7-8\.7/, "companionRail Pen uses Quiet Wire");
  assert.match(railHtml, /rotate\(-42 12 12\)/, "companionRail Eraser uses Quiet Wire");
  assert.match(railHtml, /M9\.6 6\.2 6 9\.6l3\.6 3\.4/, "companionRail Undo uses Quiet Wire");
  assert.match(railHtml, /M14\.4 6\.2 18 9\.6l-3\.6 3\.4/, "companionRail Redo uses Quiet Wire");
});

test("Quiet Wire toolbar CSS enforces uniform 1.65 stroke, theme-safe colors, toggle switch, and pill effort bars", () => {
  const styleCss = read("apps/web/canvas/styles/style.css");
  const shellCss = read("apps/web/canvas/styles/studio-shell.css");

  assert.match(styleCss, /#lassoToolBtn \.lasso-loop \{[^}]*stroke-dasharray: 2\.8 2\.6;/, "Lasso loop uses Quiet Wire dash rhythm");
  assert.match(styleCss, /#lassoToolBtn \.lasso-spark \{[^}]*fill: var\(--lasso-spark-color\);[^}]*stroke: none;/, "Lasso spark renders cleanly without stroke bloat");
  assert.match(styleCss, /\.toolbar button svg \.icon-dot \{[^}]*fill: currentColor;[^}]*stroke: none;/, "Image sun dot stays solid currentColor");

  // Left-rail Quiet Wire polish in studio-shell.css
  assert.match(shellCss, /#auto \.ai-mode-icon \{/, "Auto/Manual mode toggle SVG icon rule exists");
  assert.match(shellCss, /\[data-shell-dock-layout="left-rail"\][\s\S]*#auto::before \{\s*display: none;/, "Left-rail hides legacy mode dot in favor of toggle switch");
  assert.match(shellCss, /#auto(?::is\(\.active, \[aria-pressed="true"\]\)|\.active) \.ai-mode-knob \{[^}]*transform: translateX\(6px\)/, "Auto mode slides the toggle knob right");
  assert.match(shellCss, /#penSizeTrigger output \{[^}]*color: inherit;/, "Pen size label uses calm neutral ink instead of accent blue");
  assert.match(shellCss, /#aiToolbarRun svg \{[^}]*stroke: none;/, "Run AI spark/stop glyphs render without unwanted stroke");
  assert.match(shellCss, /stroke-width: 1\.65;/, "Quiet Wire uses uniform 1.65 stroke weight");
  assert.match(shellCss, /\.effort-bars span \{[^}]*border-radius: 999px;/, "Effort bars use rounded Quiet Wire caps");
  assert.match(shellCss, /@media \(min-width: 701px\) and \(max-height: 850px\) \{[\s\S]*height: 30px;/, "Shorter desktop windows tighten left-rail vertical cadence so Grid stays visible without scrolling");
  assert.match(shellCss, /@media \(min-width: 701px\) and \(max-height: 765px\) \{[\s\S]*height: 28px;/, "Very short desktop windows further tighten left-rail cadence down to 720px height");
});
