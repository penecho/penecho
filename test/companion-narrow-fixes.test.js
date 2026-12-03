'use strict';
require('./helpers/safety.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function extractFunction(source, name) {
  const match = source.match(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
  assert.ok(match, `missing function ${name}`);
  let i = match.index + match[0].length - 1, paren = 0, depth = 0, quote = null, escape = false;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(') paren++;
    else if (ch === ')' && --paren === 0) break;
  }
  i = source.indexOf('{', i);
  for (; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return source.slice(match.index, i + 1);
  }
  throw new Error(`unclosed function ${name}`);
}

test('MCP target switched notice auto-dismisses after 4s and does not clobber a newer status', async () => {
  const source = read('src/client/app/companion-canvases.js');
  const timers = [];
  const cleared = [];
  const statusEl = { textContent: '', dataset: {} };
  const statusCalls = [];
  const context = vm.createContext({
    CANVAS_COMPANION_REQUESTED: true,
    window: { PENECHO_CONFIG: { browserDraftId: 'draft' }, PenEchoBrowserDraft: { flush: async () => {} } },
    companionCanvases: { busy: false, error: '', statusTimer: 0 },
    mcpRuntime: { connectionNotice: null },
    document: { getElementById: id => id === 'status' ? statusEl : null },
    status: statusEl,
    companionCanvasesCopy: en => en,
    renderCompanionCanvases: () => {},
    selectCanvasToolMode: () => {},
    setStatus: text => { statusEl.textContent = text; statusEl.dataset.statusKey = ''; statusCalls.push(['set', text]); },
    setStatusKey: key => { statusEl.textContent = key === 'ready' ? 'Ready' : key; statusEl.dataset.statusKey = key; statusCalls.push(['key', key]); },
    companionCanvasesRefresh: async () => ({ canvases: [{ documentId: 'a' }, { documentId: 'b' }] }),
    companionCanvasesSelect: async () => {},
    canvasDocumentsShow: async () => {},
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms, cancelled: false }); return id; },
    clearTimeout: id => { cleared.push(id); const t = timers.find(item => item.id === id); if (t) t.cancelled = true; },
  });
  vm.runInContext(
    `${extractFunction(source, 'companionCanvasesEnabled')}\n${extractFunction(source, 'companionCanvasesChoose')}\nglobalThis.choose=companionCanvasesChoose;`,
    context
  );
  await context.choose('b');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 4000);
  assert.match(statusEl.textContent, /MCP target switched/);
  timers[0].fn();
  assert.equal(statusEl.dataset.statusKey, 'ready');
  assert.deepEqual(statusCalls.at(-1), ['key', 'ready']);

  // If another status replaces the notice before timeout, the timer must not clear it.
  await context.choose('a');
  assert.equal(timers.length, 2);
  context.setStatus('Saving…');
  timers[1].fn();
  assert.equal(statusEl.textContent, 'Saving…');
  assert.equal(statusEl.dataset.statusKey, '');
});

test('companion switcher menu persistently shows the current MCP target and studio-shell prevents narrow green-dot status collapse', () => {
  const css = read('public/studio-shell.css');
  const html = read('public/index.html');
  assert.match(html, /id="companionCanvasMenuTarget"/);
  assert.match(css, /\.companion-tab-item:not\(\[data-active="true"\]\):is\(:hover, :focus-within\) > \.companion-tab-close/);
  assert.match(css, /:root\[data-penecho-companion="minimal"\] body\[data-theme="studio"\] \.topbar #status[\s\S]*?width:\s*auto[\s\S]*?font-size:\s*12px/);
  assert.match(css, /:root\[data-penecho-companion="minimal"\] body \.topbar #status:is\(:empty, \[data-status-key="ready"\]\)\s*\{\s*display:\s*none;\s*\}/);
});

test('canvasDocumentsClose supports closing an inactive tab with allowInactive without switching active tab', async () => {
  const docsSrc = read('src/client/app/canvas-documents.js');
  const deleted = [];
  const shows = [];
  const events = [];
  const recA = { id: 'a', revision: 1, savedRevision: 1, bindings: [], locator: { location: 'cloud', id: 'c-a' } };
  const recB = { id: 'b', revision: 1, savedRevision: 1, bindings: [], locator: { location: 'cloud', id: 'c-b' } };
  const records = new Map([['a', recA], ['b', recB]]);
  const context = vm.createContext({
    canvasDocuments: { records, activeId: 'a' },
    canvasDocumentsIsActive: doc => doc.id === context.canvasDocuments.activeId,
    canvasDocumentsError: (code, msg) => Object.assign(new Error(msg), { code }),
    canvasDocumentsCopy: en => en,
    canvasDocumentsShow: async id => { shows.push(id); context.canvasDocuments.activeId = id; },
    canvasDocumentsPersist: async () => {},
    canvasDocumentsDb: async () => ({
      transaction: () => {
        const tx = { objectStore: () => ({ delete: id => deleted.push(id) }) };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
    }),
    canvasDocumentsBound: promise => promise,
    canvasDocumentsRender: () => {},
    mcpRuntime: { sessions: new Map([['s1', { documentId: 'b', closed: false }]]) },
    window: { dispatchEvent: e => events.push(e) },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    state: { theme: 'studio' },
    queueMicrotask,
  });
  vm.runInContext(
    `${extractFunction(docsSrc, 'canvasDocumentHasUnsavedChanges')}\n${extractFunction(docsSrc, 'canvasDocumentsClose')}\nglobalThis.closeDoc=canvasDocumentsClose;globalThis.hasUnsaved=canvasDocumentHasUnsavedChanges;`,
    context
  );
  // Without allowInactive, closing an inactive doc still throws CANVAS_CHANGED.
  await assert.rejects(() => context.closeDoc('b'), /active Canvas changed/);
  assert.equal(records.has('b'), true);

  // With allowInactive:true, inactive doc closes in place without switching away from 'a'.
  const ok = await context.closeDoc('b', null, { allowInactive: true });
  assert.equal(ok, true);
  assert.equal(context.canvasDocuments.activeId, 'a');
  assert.deepEqual(shows, []);
  assert.equal(records.has('b'), false);
  assert.equal(records.has('a'), true);
  assert.deepEqual(deleted, ['b']);
  assert.equal(context.mcpRuntime.sessions.get('s1').closed, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'penecho:canvas-documents-closed');
});

test('narrow companion viewport adapts a sole architecture diagram at 1:1 scale on resize and Fit all content without shrinking to 308px', () => {
  const runtimeSrc = read('src/client/app/canvas-runtime.js');
  const navSrc = read('src/client/app/canvas-navigation.js');
  const coreSrc = read('src/client/app/core.js');
  const helperBlock = runtimeSrc.slice(
    runtimeSrc.indexOf('  const RESPONSIVE_DIAGRAM_MARKER ='),
    runtimeSrc.indexOf('  function updateWidgetRenderVisibility(')
  );
  const navStart = navSrc.indexOf('  function canvasFitViewportSize(');
  const navBlock = navSrc.slice(navStart, navSrc.indexOf("  document.querySelector('#canvasViewHand')", navStart));
  const elementRect = coreSrc.slice(
    coreSrc.indexOf('  function canvasElementLayoutRect('),
    coreSrc.indexOf('  const AI_NON_PROGRESS_STATUS_KEYS')
  );
  let viewport = { width: 1400, height: 800 };
  const widget = {
    id: 'arch-1', x: 5000, y: 4000, w: 1332, h: 860, contentW: 1332, contentH: 860,
    html: '<!doctype html><section data-penecho-architecture><script type="application/json" data-architecture-source>{}</script></section>',
  };
  const state = { scale: 1, panX: 0, panY: 0, drawing: false, navigationLocked: false, images: [], textBoxes: [], animations: [], preservedSnapshotAnimations: [], widgets: [widget] };
  const context = vm.createContext({
    state, SIZE: 32768, tiles: new Map(), viewerAutoFitWidgetId: null, viewerAutoFitCanvas: false,
    canvasCompanionMinimal: () => true,
    visibleWidgets: () => [widget],
    widgetBox: w => ({ x: w.x, y: w.y, w: w.w, h: w.h }),
    canvasViewportMetrics: () => ({ width: viewport.width, height: viewport.height, rect: { left: 44, top: 76, width: viewport.width, height: viewport.height }, clientScaleX: 1, clientScaleY: 1 }),
    document: { querySelector: () => null },
    setWidgetInteraction: () => {},
    visibleInkBounds: () => null, imageBounds: () => null, textBoxBounds: () => null, animationBounds: () => null,
    widgetBounds: () => ({ x: widget.x, y: widget.y, w: widget.w, h: widget.h }),
    unionLocalBounds: (a, b) => a || b,
    requestCanvasNavigationPreview: () => {}, requestCoordinatesUpdate: () => {},
  });
  vm.runInContext(`${elementRect}\n${helperBlock}\n${navBlock}\nglobalThis.sync=syncCompanionDiagramViewport;globalThis.frame=companionResponsiveDiagramFrame;globalThis.fitAll=fitCanvasContents;`, context);

  // At wide 1400px viewport, no narrow override is needed.
  assert.equal(context.frame(widget), null);

  // Shrink companion sidebar to 480px (436px canvas viewport after 44px rail).
  viewport = { width: 436, height: 760 };
  const narrow = context.frame(widget);
  assert.ok(narrow, 'narrow companion viewport activates responsive diagram frame');
  assert.ok(narrow.w >= 400 && narrow.w <= 420, `expected ~410px responsive width, got ${narrow.w}`);
  assert.ok(narrow.h >= 700, `expected tall viewport height for scrolling, got ${narrow.h}`);
  assert.equal(context.sync(viewport), true);
  assert.equal(state.scale, 1, 'narrow companion diagram stays at crisp 1:1 scale');
  assert.equal(state.panX + widget.x, narrow.inset);

  // Clicking Fit all content must keep 1:1 readable responsive scale (NOT shrink to 308px).
  state.scale = 0.25;
  state.panX = -999;
  context.fitAll();
  assert.equal(state.scale, 1);
  assert.equal(state.panX + widget.x, narrow.inset);
  assert.equal(widget.w, 1332, 'persisted Canvas widget width is never mutated');
  assert.equal(widget.contentW, 1332, 'persisted content width is never mutated');

  // Widening back to 1400px exits narrow mode and re-frames the wide diagram cleanly.
  viewport = { width: 1400, height: 800 };
  assert.equal(context.frame(widget), null);
  assert.equal(context.sync(viewport), true);
  assert.ok(state.scale > 0.7 && state.scale <= 1);
});

test('narrow viewport Fit all content uses compact padding instead of 128px horizontal margin for non-diagram content', () => {
  const navSrc = read('src/client/app/canvas-navigation.js');
  const coreSrc = read('src/client/app/core.js');
  const navStart = navSrc.indexOf('  function canvasFitViewportSize(');
  const navBlock = navSrc.slice(navStart, navSrc.indexOf("  document.querySelector('#canvasViewHand')", navStart));
  const elementRect = coreSrc.slice(
    coreSrc.indexOf('  function canvasElementLayoutRect('),
    coreSrc.indexOf('  const AI_NON_PROGRESS_STATUS_KEYS')
  );
  const state = { scale: 1, panX: 0, panY: 0, drawing: false, navigationLocked: false };
  const context = vm.createContext({
    state, SIZE: 10000,
    document: { querySelector: () => null },
    canvasViewportMetrics: () => ({ width: 436, height: 760, rect: { left: 44, top: 76, width: 436, height: 760 }, clientScaleX: 1, clientScaleY: 1 }),
    setWidgetInteraction: () => {},
    visibleInkBounds: () => ({ x: 0, y: 0, w: 1000, h: 500 }),
    imageBounds: () => null, textBoxBounds: () => null, animationBounds: () => null, widgetBounds: () => null,
    unionLocalBounds: (a, b) => a || b,
    requestCanvasNavigationPreview: () => {}, requestCoordinatesUpdate: () => {},
  });
  vm.runInContext(`${elementRect}\n${navBlock}\nfitCanvasContents();`, context);
  assert.ok(1000 * state.scale >= 400, `expected >= 400px fitted width on 436px viewport (not 308px), got ${1000 * state.scale}`);
});
