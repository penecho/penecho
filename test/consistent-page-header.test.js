'use strict';
require('./helpers/safety.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('./helpers/dom.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const ic = (name, size = 18) => `<svg class="ic" data-icon="${name}" width="${size}" height="${size}" aria-hidden="true"></svg>`;

function slice(source, start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${start} -> ${end}`);
  return source.slice(from, to);
}

function linesHeaderHarness(opts = {}) {
  const { document, window } = parseHTML('<html><body><div id="projbar"></div></body></html>');
  const defaultProject = {
    id:'p1', name:'PenEcho', canvasSkill:false, offerSkill:false, myCanvases:false,
    lines:[{ id:'l1', stations:[] }], landed:[], backlog:[], knowledge:[],
  };
  const p = 'project' in opts ? opts.project : defaultProject;
  const S = {
    cur:p ? p.id : null,
    route:{ view:opts.view || 'home' },
    data:p ? { [p.id]:p } : {},
    newPage:Boolean(opts.newPage),
    quickStart:Boolean(opts.quickStart),
    shelfPage:opts.shelfPage || false,
    statsInMore:false, orchInMore:false, navFold:0,
    cloudAccount:{ signedIn:true }, cloudKept:{},
  };
  const historyCalls = [];
  const ownNav = opts.ownNav || { canGoBack:true, canGoForward:false, addEventListener() {} };
  const topNav = opts.topNav || null;
  const fakeTop = topNav ? { navigation:topNav } : window;
  Object.defineProperty(window, 'top', { value:fakeTop, configurable:true });
  Object.defineProperty(window, 'navigation', { value:ownNav, configurable:true });
  const history = { go:dir => historyCalls.push(dir) };
  const c = vm.createContext({
    document, window, navigator:{ platform:'MacIntel' }, history, console, S,
    ACT:{}, EMBED:false, HOSTED:opts.hosted || false, HOSTED_OFF:{ views:[] },
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc, ic, av:() => '', setTimeout, clearTimeout,
    requestAnimationFrame:() => 1, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
    project:() => p, allLines:proj => proj?.lines || [],
    underPage:() => !S.shelfPage,
    viewHere:() => true,
    projectsToggleHTML:() => '<button type="button" class="icon-btn projects-show" data-act="toggle-projects"></button>',
    topicsGrew:() => false, SKILL_WHY:'why',
    cloudList:() => [{ key:'cloud-alpha', name:'Cloud Alpha' }],
    go() {},
  });
  vm.runInContext(read('public/lines/history.js'), c, { filename:'public/lines/history.js' });
  const pages = read('public/lines/pages.js');
  vm.runInContext(slice(pages, 'function renderProjbar()', 'function refreshChrome()'), c, { filename:'public/lines/pages.js' });
  vm.runInContext(slice(pages, 'const statsOnBar =', 'const welcomeHTML ='), c, { filename:'public/lines/pages.js' });
  return { c, S, document, window, historyCalls };
}

test('standalone Lines pages all render #projbar with consistent top-left Back/Forward buttons and title', () => {
  const cases = [
    { name:'New line', opts:{ quickStart:true }, title:'New line' },
    { name:'New project', opts:{ newPage:true }, title:'New project' },
    { name:'MeetCue list', opts:{ shelfPage:'meetcue' }, title:'MeetCue' },
    { name:'MeetCue meeting detail', opts:{ shelfPage:'meetcue/m-123' }, title:'MeetCue' },
    { name:'Cloud-only project', opts:{ shelfPage:'cloud/cloud-alpha' }, title:'Cloud Alpha' },
    { name:'Welcome (no projects)', opts:{ project:null }, title:'Projects' },
  ];

  for (const tc of cases) {
    const h = linesHeaderHarness(tc.opts);
    h.c.renderProjbar();
    const bar = h.document.querySelector('#projbar');
    const nav = bar.querySelector('.nav-hist');
    assert.ok(nav, `${tc.name}: renders .nav-hist in #projbar`);
    const back = nav.querySelector('[data-act="history-go"][data-dir="-1"]');
    const forward = nav.querySelector('[data-act="history-go"][data-dir="1"]');
    assert.ok(back && forward, `${tc.name}: has both Back and Forward buttons`);
    assert.equal(back.disabled, false);
    assert.equal(forward.disabled, true);
    const title = bar.querySelector('.projbar-title');
    assert.ok(title, `${tc.name}: renders .projbar-title`);
    assert.equal(title.textContent, tc.title);

    h.c.ACT['history-go'](back);
    assert.deepEqual(h.historyCalls, [-1], `${tc.name}: Back triggers history.go(-1)`);
  }

  // Standalone .projbar.bare must never be hidden by line.css, and narrow viewports keep .nav-hist visible.
  const lineCss = read('public/lines/line.css');
  assert.doesNotMatch(lineCss, /\.projbar\.bare\s*\{\s*display:\s*none/i);
  const linesCss = read('public/lines/lines.css');
  assert.doesNotMatch(linesCss, /@media\s*\(max-width:\s*700px\)\s*\{\s*\.nav-hist\s*\{\s*display:\s*none/i);

  // Shared links keep .nav-hist visible.
  const hostedJs = read('public/lines/hosted.js');
  assert.doesNotMatch(hostedJs, /\['#rail', '\.proj-switch', '\[data-act="toggle-projects"\]', '\.nav-hist'\]/);

  // Markup header includes historyHTML(), and restart/busy paths render the bar.
  const lineJs = read('public/lines/line.js');
  assert.match(lineJs, /<header class="step-top">\s*\$\{typeof historyHTML === 'function' \? historyHTML\(\) : ''\}/);
  const mainJs = read('public/lines/main.js');
  assert.match(mainJs, /if \(S\.needsRestart\) \{ refreshChrome\(\);/);
  assert.match(mainJs, /renderProjbar\(\);\s*\$\('#view'\)\.innerHTML = `<div class="page"><p class="empty-line">\$\{esc\(error\.message\)\}/);
});

test('history.js mayGo checks window.top.navigation inside hosted iframes', () => {
  const h = linesHeaderHarness({
    newPage:true,
    ownNav:{ canGoBack:false, canGoForward:false, addEventListener() {} },
    topNav:{ canGoBack:true, canGoForward:true, addEventListener() {} },
  });
  h.c.renderProjbar();
  const back = h.document.querySelector('.nav-hist [data-dir="-1"]');
  const forward = h.document.querySelector('.nav-hist [data-dir="1"]');
  assert.equal(back.disabled, false, 'iframe Back stays enabled when top window can go back');
  assert.equal(forward.disabled, false, 'iframe Forward stays enabled when top window can go forward');
});

test('Canvas header exposes identical top-left Back/Forward buttons wired to studio-shell and PenEchoCanvasShell', async () => {
  const html = read('public/index.html');
  const script = read('public/studio-shell.js');
  const css = read('public/studio-shell.css');
  const bridge = read('src/client/app/project-lines-bridge.js');
  const shellSrc = read('public/lines/canvas-shell.js');

  // Exact same SVG chevron paths and 18x18 size as public/lines/core.js.
  assert.match(html, /id="canvasNavBack"[\s\S]*?<path d="M15 5l-7 7 7 7"\/>/);
  assert.match(html, /id="canvasNavForward"[\s\S]*?<path d="M9 5l7 7-7 7"\/>/);
  // No parent breadcrumb prefix ("My Canvases /" or line/project name) before the canvas title.
  assert.doesNotMatch(html, /id="canvasBreadcrumbParent"|id="canvasBreadcrumbSep"/);
  assert.doesNotMatch(css, /\.canvas-breadcrumb-parent|\.canvas-breadcrumb-sep/);
  // Identical 46px height & 16px left padding & 34x34px icon buttons, never hidden at <=700px.
  assert.match(css, /--pe-shell-bar-h:\s*46px;/);
  assert.match(css, /body\[data-theme="studio"\] \.topbar \.canvas-nav-hist\s*\{[^}]*order:\s*-4;/);
  assert.match(css, /body\[data-theme="studio"\] \.topbar \.canvas-nav-hist-btn\s*\{[^}]*width:\s*34px;[^}]*height:\s*34px;/);
  assert.doesNotMatch(css, /@media\s*\(max-width:\s*700px\)\s*\{[^}]*\.canvas-nav-hist\s*\{\s*display:\s*none/i);

  // Boot studio-shell.js and verify click, shortcut, localization, and shell sync.
  const { document, window } = parseHTML(html);
  document.body.dataset.theme = 'studio';
  class KeyboardEvent extends window.Event {
    constructor(type, init = {}) {
      super(type, init);
      this.key = init.key || '';
      this.metaKey = Boolean(init.metaKey);
      this.ctrlKey = Boolean(init.ctrlKey);
      this.altKey = Boolean(init.altKey);
      this.shiftKey = Boolean(init.shiftKey);
    }
  }
  const navCalls = [];
  const historyCalls = [];
  class StubObserver { observe() {} disconnect() {} }
  const context = vm.createContext({
    window, document,
    Element:window.Element, HTMLElement:window.HTMLElement,
    Event:window.Event, CustomEvent:window.CustomEvent, KeyboardEvent,
    CSS:{ escape:s => String(s) },
    ResizeObserver:StubObserver, MutationObserver:StubObserver,
    matchMedia:() => ({ matches:false, media:'', addEventListener() {}, removeEventListener() {} }),
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    requestAnimationFrame:() => 0, cancelAnimationFrame() {},
    setTimeout:fn => { const t = setTimeout(fn, 0); t.unref?.(); return t; }, clearTimeout,
    setInterval:() => 0, clearInterval() {},
    navigator:{ platform:'MacIntel' },
    history:{ go:dir => historyCalls.push(dir) },
    console, Math,
  });
  Object.assign(window, { KeyboardEvent, matchMedia:context.matchMedia, ResizeObserver:StubObserver, MutationObserver:StubObserver });
  vm.runInContext(script, context, { filename:'public/studio-shell.js' });

  const backBtn = document.getElementById('canvasNavBack');
  const fwdBtn = document.getElementById('canvasNavForward');
  assert.ok(backBtn && fwdBtn);
  assert.equal(backBtn.title, 'Back (⌘[)');
  assert.equal(fwdBtn.title, 'Forward (⌘])');

  // Shell sync updates disabled state.
  window.PenEchoCanvasNav.sync({ canGoBack:true, canGoForward:false });
  assert.equal(backBtn.disabled, false);
  assert.equal(fwdBtn.disabled, true);

  // Clicking Back routes through PenEchoCanvasNavGo when present.
  window.PenEchoCanvasNavGo = dir => navCalls.push(dir);
  backBtn.click();
  assert.deepEqual(navCalls, [-1]);

  // Cmd+] is a no-op while Forward is unavailable so it cannot accidentally close the Canvas.
  document.dispatchEvent(new KeyboardEvent('keydown', { key:']', metaKey:true }));
  assert.deepEqual(navCalls, [-1]);

  // Once Forward is available, Cmd+] triggers Forward via PenEchoCanvasNavGo.
  window.PenEchoCanvasNav.sync({ canGoBack:true, canGoForward:true });
  document.dispatchEvent(new KeyboardEvent('keydown', { key:']', metaKey:true }));
  assert.deepEqual(navCalls, [-1, 1]);

  // Bridge hides redundant Back-to-line link on railed non-draft Canvases while keeping Done on draft.
  assert.match(bridge, /link\.hidden = Boolean\(railed && !draft\);/);
  assert.match(bridge, /projectLinesShellTell\(\{ historyGo: step \}\)/);

  // Canvas shell checks historyAvailability and saves via close() before history.go(dir) on historyGo message.
  assert.match(shellSrc, /if \(msg\.historyGo === -1 \|\| msg\.historyGo === 1\)[\s\S]*const avail = historyAvailability\(\);[\s\S]*close\(\)\.then\(closed => \{ if \(closed\) history\.go\(dir\); \}\)/);
});
