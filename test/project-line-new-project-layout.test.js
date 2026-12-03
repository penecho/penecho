'use strict';
require('./helpers/safety.js');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const readPublic = (...parts) => fs.readFileSync(path.join(__dirname, '../public', ...parts), 'utf8');

function renderNewProject({ hosted = false } = {}) {
  const startCtx = vm.createContext({ window: {} });
  vm.runInContext(readPublic('lines', 'start.js'), startCtx);
  const pagesSource = readPublic('lines', 'pages.js');
  const start = pagesSource.indexOf('const newProjectHTML = () =>');
  const end = pagesSource.indexOf('function mountNewProject()', start);
  assert.ok(start !== -1 && end > start, 'newProjectHTML definition should exist in pages.js');
  const fnCtx = vm.createContext({
    PenEchoProjects: startCtx.window.PenEchoProjects,
    S: { agents: [] },
    HOSTED: hosted,
  });
  vm.runInContext(`${pagesSource.slice(start, end)}\nthis.out = newProjectHTML();`, fnCtx);
  return fnCtx.out;
}

test('New project places the 8 equal points above the Create project form without a proof link', () => {
  const localHtml = renderNewProject({ hosted: false });
  const headIdx = localHtml.indexOf('class="np-head"');
  const givesIdx = localHtml.indexOf('class="np-gives"');
  const cardIdx = localHtml.indexOf('class="np-card"');
  assert.ok(headIdx > 0 && givesIdx > headIdx && cardIdx > givesIdx, 'Expected np-head -> np-gives -> np-card');
  assert.match(localHtml, /Not another AI agent\. A better way to work with yours\./);
  assert.equal((localHtml.match(/class="pls-point"/g) || []).length, 8);
  assert.equal((localHtml.match(/class="pls-art pls-pt-svg"/g) || []).length, 8);
  assert.doesNotMatch(localHtml, /class="pls-main"|class="pls-gain"|See proof/);
  assert.match(localHtml, /Every task shows why tokens were saved\./);
  assert.match(localHtml, /class="np-setup"[^]*class="np-card"[^]*class="np-architecture" href="lines\/penecho-lines-architecture\.svg" target="_blank" rel="noopener"/);
  assert.match(localHtml, /<img src="lines\/penecho-lines-architecture\.svg"[^>]+alt="PenEcho sends jobs/);
  assert.match(readPublic('lines', 'penecho-lines-architecture.svg'), /<svg\b/);

  const hostedHtml = renderNewProject({ hosted: true });
  assert.ok(hostedHtml.indexOf('class="np-gives"') < hostedHtml.indexOf('class="np-card"'));
  assert.equal((hostedHtml.match(/class="pls-point"/g) || []).length, 8);
  assert.doesNotMatch(hostedHtml, /Orchestrator/);
  assert.doesNotMatch(hostedHtml, /class="np-architecture"/);
});

test('New project and empty Canvas keep the feature grid, with a responsive setup row on New project', () => {
  const css = readPublic('lines', 'lines.css');
  const entryCss = readPublic('project-lines-entry.css');
  assert.match(css, /\.np-page\s*\{[^}]*container:\s*np-page\s*\/\s*inline-size;/);
  assert.match(css, /\.np-grid\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/);
  assert.match(css, /\.np-setup\s*\{[^}]*display:\s*grid;[^}]*width:\s*min\(680px,\s*100%\);[^}]*margin:\s*0 auto;/);
  assert.match(css, /@container np-page \(min-width: 840px\)\s*\{[^}]*\.np-setup:has\(> \.np-architecture\)[^}]*grid-template-columns:\s*minmax\(0, 3fr\) minmax\(0, 2fr\);/);
  assert.match(entryCss, /\.pls-points\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(entryCss, /@container\s+pls-gains\s*\(max-width:\s*640px\)\s*\{[^}]*\.pls-points\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
  assert.match(entryCss, /#canvasWelcome\s+\.pls:has\(>\s*\.pls-hero\)\s+\.pls-points/);
});

test('Start page uses Direction A (Quiet Ink & Single Blue) across chrome, badges, stage, and illustrations', () => {
  const entryCss = readPublic('project-lines-entry.css');
  const darkCss = readPublic('lines', 'dark.css');
  const studioCss = readPublic('studio-shell.css');
  const startCtx = vm.createContext({ window: {} });
  vm.runInContext(readPublic('lines', 'start.js'), startCtx);
  const stage = startCtx.window.PenEchoProjects.stageHTML('en');

  // Top-bar Projects pill and Canvas start-page active tool share single PenEcho Blue (#2563eb).
  assert.match(entryCss, /\.project-lines-link\s*\{[^}]*background:#2563eb;/);
  assert.match(entryCss, /\.project-lines-link:hover\s*\{[^}]*background:#1d4ed8;/);
  assert.match(studioCss, /body\[data-theme="studio"\]:is\(:not\(\[data-studio-palette\]\),\s*\[data-studio-palette="indigo"\]\):has\(#canvasWelcome:not\(\[hidden\]\)\s*>\s*\.pls:not\(\[hidden\]\)\)\s*\{[^}]*--pe-accent:\s*#2563eb;/);

  // Found-on-this-computer agent badges are monochrome with muted ticks (no rainbow per-agent badges).
  assert.match(entryCss, /--pl-avatar-bg:#eef2f7;\s*--pl-avatar-ink:#475569;\s*--pl-avatar-line:#e2e8f0;\s*--pl-check:#8f9cad;/);
  assert.match(entryCss, /\.pls \.pls-ag-face\s*\{[^}]*background:var\(--pl-avatar-bg\);/);
  assert.match(entryCss, /\.pls \.pls-tick\s*\{[^}]*color:var\(--pl-check\);/);
  assert.doesNotMatch(entryCss, /\.pls-ag\[data-agent=/);

  // Feature card art uses two-tone slate ink + single PenEcho Blue.
  assert.match(entryCss, /--pl-art:#f5f8fc;/);
  assert.match(entryCss, /--pl-tc-stroke:#334155;\s*--pl-tc-accent:#2563eb;/);
  assert.match(entryCss, /--pl-tc-teal:#93a1b3;\s*--pl-tc-green:#93a1b3;\s*--pl-tc-green-txt:#1d4ed8;\s*--pl-tc-coral:#93a1b3;\s*--pl-tc-coral-stroke:#7c8a9c;\s*--pl-tc-amber:#93a1b3;/);

  // Stage is a light architectural card on dotted paper with blue Ask/Canvas/Working focus.
  assert.match(entryCss, /--pl-stage-bg:#ffffff;\s*--pl-stage-dot:#e7ecf3;\s*--pl-stage-border:#dde4ed;/);
  assert.match(entryCss, /--pl-stage-ask:#2563eb;[^}]*--pl-stage-run:#2563eb;\s*--pl-stage-canvas-bg:#eff6ff;\s*--pl-stage-canvas-line:#2563eb;/);
  assert.match(entryCss, /\.pls-stage\s*\{[^}]*background:var\(--pl-stage-bg\);/);
  assert.doesNotMatch(entryCss, /\.pls-stage\s*\{[^}]*#0b1220/);
  assert.match(stage, /class="st-ask-dot"/);
  assert.match(stage, /class="st-note-glyph"/);
  assert.match(stage, /class="st-meet-glyph"/);
  assert.ok(stage.lastIndexOf('class="st-line ') < stage.indexOf('class="st-pop"'), 'branch paths must paint underneath stage marks');

  // Dark mode provides matching stage, avatar, and monoline art tokens.
  assert.match(darkCss, /--pl-avatar-bg:\s*var\(--soft\);[^}]*--pl-check:\s*var\(--ink3\);/);
  assert.match(darkCss, /--pl-tc-stroke:\s*#cbd5e1;\s*--pl-tc-accent:\s*#60a5fa;/);
  assert.match(darkCss, /--pl-stage-bg:\s*var\(--paper\);[^}]*--pl-stage-ask:\s*#60a5fa;/);
});
