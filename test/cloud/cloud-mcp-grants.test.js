'use strict';
// Settings -> MCP -> Authorized connections: several grants of one app must stay apart in the list and in the
// Invalidate dialog, and the dialog must revoke the exact grant the person pressed.
require('../helpers/safety.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('../helpers/dom.js');

const SOURCE = require("../helpers/source.js").source("apps/web/canvas/kit/cloud-mcp.js");
const ORIGIN = 'https://penecho.test';

function harness({ language = 'en', runtime = 'local', grants = [], config = {} } = {}) {
  const { document, window } = parseHTML('<html><body><div id="root"></div></body></html>');
  // Linkedom exposes <select>.value as a getter only and has no <dialog> API yet; both are needed to render.
  const selectProto = Object.getPrototypeOf(document.createElement('select'));
  const selectValue = Object.getOwnPropertyDescriptor(selectProto, 'value');
  if (!selectValue.set) {
    const chosen = new WeakMap();
    Object.defineProperty(selectProto, 'value', {
      configurable: true,
      get() { return chosen.has(this) ? chosen.get(this) : (selectValue.get ? selectValue.get.call(this) : ''); },
      set(value) { chosen.set(this, value); }
    });
  }
  const dialogProto = Object.getPrototypeOf(document.createElement('dialog'));
  if (!dialogProto.showModal) {
    dialogProto.showModal = function showModal() { this.open = true; this.setAttribute('open', ''); };
    dialogProto.close = function close(value) {
      this.open = false; this.removeAttribute('open');
      if (value !== undefined) this.returnValue = value;
      this.dispatchEvent(new window.Event('close'));
    };
  }
  const calls = [];
  const settings = { url: `${ORIGIN}/mcp`, canvasUrl: `${ORIGIN}/mcp-canvas.html`, ...config, grants };
  const api = async (url, options = {}) => {
    calls.push({ url, method: (options.method || 'GET').toUpperCase(), body: options.body });
    if (url === '/api/cloud/mcp') return settings;
    if (url === '/api/cloud/mcp/tokens') return { token: '', grant: null };
    if (url.startsWith('/api/cloud/mcp/grants/')) return {};
    throw new Error(`unexpected request ${url}`);
  };
  const context = vm.createContext({ window, document, location: { origin: ORIGIN }, navigator: {}, console });
  vm.runInContext(SOURCE, context);
  const root = document.getElementById('root');
  const app = window.PenEchoCloudMcp.mount(root, { api, language, origin: ORIGIN, runtime });
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
  return {
    document, window, root, calls, settings, settle,
    refreshes: async () => { await app.refresh(); await settle(); },
    rows: () => [...document.querySelectorAll('.cloud-mcp-grant')],
    dialog: () => document.querySelector('dialog.cloud-mcp-confirm'),
    deletes: () => calls.filter(call => call.method === 'DELETE'),
    click: async node => { node.click(); await settle(); }
  };
}

const at = (value, locale = 'en-US') => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const day = (value, locale = 'en-US') => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));

// Two Codex sign-ins carry exactly the same visible metadata, so only their ids tell them apart.
const SAME = { type: 'oauth', expiresAt: null, createdAt: '2024-03-05T14:30:00.000Z', lastUsedAt: '2024-03-06T09:05:00.000Z' };
const CODEX_A = 'aaaa1111-0000-4000-8000-000000000001';
const CODEX_B = 'bbbb2222-0000-4000-8000-000000000002';
const grants = () => [
  { id: CODEX_A, name: 'Codex', ...SAME },
  { id: CODEX_B, name: 'Codex', ...SAME },
  { id: 'cccc3333-0000-4000-8000-000000000003', name: 'Codex', type: 'oauth', expiresAt: null, createdAt: 1709650800000, lastUsedAt: null },
  { id: 'dddd4444-0000-4000-8000-000000000004', name: 'Claude', type: 'oauth', created_at: '2024-01-02T03:04:00.000Z', last_used_at: 1705000000000 },
  { id: 'eeee5555-0000-4000-8000-000000000005', name: 'Older', type: 'oauth', createdAt: '2023-12-01T00:00:00.000Z' },
  { id: 'ffff6666-0000-4000-8000-000000000006', name: 'Broken', type: 'token', createdAt: 'not-a-date', lastUsedAt: '???' }
];

test('English list shows authorized and last-used times, never used, both key styles and distinct codes', async () => {
  const h = harness({ grants: grants() });
  await h.settle();
  const rows = h.rows();
  assert.equal(rows.length, 6);
  const text = row => row.querySelector('small').textContent;

  // Two identical Codex rows keep an id suffix so they can be told apart, in both the name and the details.
  assert.ok(rows[0].querySelector('small').textContent.includes(`OAuth · Never expires · Authorized ${at(SAME.createdAt)} · Last used ${at(SAME.lastUsedAt)}`));
  assert.equal(rows[0].querySelector('strong').textContent, 'Codex · #aaaa1111');
  assert.equal(rows[1].querySelector('strong').textContent, 'Codex · #bbbb2222');
  assert.notEqual(text(rows[0]), text(rows[1]));

  // Invalidate keeps its visible label and gains a label naming that one connection.
  for (const row of rows) assert.equal(row.querySelector('button').textContent, 'Invalidate');
  assert.equal(rows[0].querySelector('button').getAttribute('aria-label'), `Invalidate connection: Codex · #aaaa1111 — ${text(rows[0])}`);
  assert.notEqual(rows[0].querySelector('button').getAttribute('aria-label'), rows[1].querySelector('button').getAttribute('aria-label'));

  // epoch ms for authorized time, explicit null for last use
  assert.equal(text(rows[2]), `OAuth · Never expires · Authorized ${at(1709650800000)} · Last used Never used`);
  // snake_case keys, ISO created and epoch last use
  assert.equal(text(rows[3]), `OAuth · Never expires · Authorized ${at('2024-01-02T03:04:00.000Z')} · Last used ${at(1705000000000)}`);
  // server only sent createdAt: nothing is claimed about use beyond "never used"
  assert.equal(text(rows[4]), `OAuth · Never expires · Authorized ${at('2023-12-01T00:00:00.000Z')} · Last used Never used`);
  // unreadable timestamps are ignored, never printed as Invalid Date
  assert.equal(text(rows[5]), 'Token · Never expires · Authorized Unknown · Last used Unknown');
  assert.ok(!text(rows[5]).includes('Invalid Date'));
});

test('Chinese list says 尚未使用 and 授权时间 for the same grants', async () => {
  const h = harness({ grants: grants(), language: 'zh-CN' });
  await h.settle();
  const rows = h.rows();
  const text = row => row.querySelector('small').textContent;
  assert.equal(text(rows[2]), `OAuth · 永久有效 · 授权时间 ${at(1709650800000, 'zh-CN')} · 最近使用 尚未使用`);
  assert.ok(text(rows[3]).includes(`授权时间 ${at('2024-01-02T03:04:00.000Z', 'zh-CN')}`));
  assert.ok(text(rows[3]).includes(`最近使用 ${at(1705000000000, 'zh-CN')}`));
  assert.equal(rows[0].querySelector('button').textContent, '使授权失效');
  assert.ok(rows[0].querySelector('button').getAttribute('aria-label').startsWith('使此连接失效：Codex · #aaaa1111'));
});

test('Invalidate dialog repeats that grant in English and confirming deletes exactly its id', async () => {
  const h = harness({ grants: grants() });
  await h.settle();
  await h.click(h.rows()[1].querySelector('button'));

  const dialog = h.dialog();
  assert.ok(dialog, 'a confirmation dialog opens');
  assert.equal(dialog.getAttribute('role'), 'alertdialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-labelledby'), 'cloudMcpRefreshTitle');
  assert.equal(dialog.getAttribute('aria-describedby'), 'cloudMcpRefreshDescription cloudMcpRefreshDetails');
  assert.equal(dialog.querySelector('h2').textContent, 'Invalidate this authorization?');
  const details = [...dialog.querySelectorAll('.cloud-mcp-confirm-detail')].map(node => node.textContent);
  assert.deepEqual(details, [
    'Connection: Codex · #bbbb2222',
    'OAuth · Never expires',
    `Authorized: ${at(SAME.createdAt)}`,
    `Last used: ${at(SAME.lastUsedAt)}`
  ]);
  assert.ok(!details.join(' ').includes('#aaaa1111'), 'the other identical connection is not shown');

  await h.click(dialog.querySelector('[data-pe-button="danger-primary"]'));
  assert.equal(h.dialog(), null, 'the dialog closes');
  assert.deepEqual(h.deletes(), [{ url: `/api/cloud/mcp/grants/${CODEX_B}`, method: 'DELETE', body: undefined }]);
  assert.ok(h.calls.some(call => call.url === '/api/cloud/mcp'), 'the list reloads after revoking');
});

test('Invalidate dialog repeats that grant in Chinese', async () => {
  const h = harness({ grants: grants(), language: 'zh' });
  await h.settle();
  await h.click(h.rows()[2].querySelector('button'));

  const dialog = h.dialog();
  assert.equal(dialog.querySelector('h2').textContent, '使此授权失效？');
  const details = [...dialog.querySelectorAll('.cloud-mcp-confirm-detail')].map(node => node.textContent);
  assert.deepEqual(details, [
    '连接：Codex',
    'OAuth · 永久有效',
    `授权时间：${at(1709650800000, 'zh-CN')}`,
    '最近使用：尚未使用'
  ]);
  await h.click(dialog.querySelector('[data-pe-button="secondary"]'));
  assert.deepEqual(h.deletes(), [], 'cancelling revokes nothing');
});

test('cancelling the dialog leaves the connection alone', async () => {
  const h = harness({ grants: grants() });
  await h.settle();
  const before = h.calls.length;
  await h.click(h.rows()[4].querySelector('button'));
  const dialog = h.dialog();
  assert.ok(dialog.querySelector('[data-pe-region="footer"]'));
  assert.equal(dialog.querySelector('[data-pe-region="footer"]').querySelectorAll('button').length, 2);
  assert.ok(dialog.querySelector('h2').textContent);
  await h.click(dialog.querySelector('[data-pe-button="secondary"]'));
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.deletes(), []);
  assert.equal(h.calls.length, before, 'no request at all after cancelling');
});

test('the dashboard still groups connections by app, with no Invalidate buttons', async () => {
  const h = harness({
    runtime: 'dashboard',
    grants: [
      { id: 'aaaa1111', name: 'Codex', type: 'oauth', createdAt: 1710000000000 },
      { id: 'bbbb2222', name: 'Codex', type: 'oauth', createdAt: 1709900000000 },
      { id: 'cccc3333', name: 'Claude', type: 'oauth', createdAt: 1709800000000 },
      { id: 'dddd4444', name: 'Codex', type: 'oauth', createdAt: 1709700000000 }
    ]
  });
  await h.settle();
  const rows = h.rows();
  assert.deepEqual(rows.map(row => row.querySelector('strong').textContent), ['Codex', 'Claude']);
  assert.equal(rows[0].querySelector('small').textContent, 'OAuth · 3 connections');
  assert.equal(rows[1].querySelector('small').textContent, 'OAuth');
  assert.equal(h.root.querySelector('h3').textContent, 'Connected AI apps');
  assert.ok(rows.every(row => !row.querySelector('button')), 'nothing to undo on the dashboard');
  assert.ok(!h.root.textContent.includes('Invalidate'));
  assert.ok(!h.root.textContent.includes('Authorized connections'));
  assert.ok(!h.root.textContent.includes('Last used'));
});

test('the expiry line still reads as a date for grants that do expire', async () => {
  const h = harness({ grants: [{ id: 'gggg7777-0000-4000-8000-000000000007', name: 'Cursor', type: 'oauth', expiresAt: '2025-06-01T10:00:00.000Z', createdAt: '2024-05-01T08:00:00.000Z', lastUsedAt: '2024-05-02T08:00:00.000Z' }] });
  await h.settle();
  const text = h.rows()[0].querySelector('small').textContent;
  assert.ok(text.startsWith(`OAuth · Expires ${day('2025-06-01T10:00:00.000Z')} · Authorized `), text);
  assert.ok(h.rows()[0].querySelector('strong').textContent === 'Cursor', 'one row of this app needs no id suffix');
});
