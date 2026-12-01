'use strict';
require('./helpers/safety.js');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { parseHTML } = require('./helpers/dom.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
const clone = value => JSON.parse(JSON.stringify(value));
const line = (id, fields) => ({ id, slug:id, title:id, status:'waiting', stations:[], ...fields });
const state = (lines, landed = [], backlog = []) => ({ format:2, project:{ id:'p' }, lines, landed, backlog });
const closed = (id, fields) => line(id, { status:'closed', archived:true, closed:true, ...fields });

function harness(initial) {
  const { document, window } = parseHTML('<html><body><main id="view"></main></body></html>');
  const requests = [], messages = [];
  const context = vm.createContext({ document, window, navigator:{}, location:{ hash:'' }, addEventListener() {},
    HOSTED:false, EMBED:null, SEND:{}, localStorage:{ getItem:() => null }, LINE_STATUS:require('../public/lines/line-status.js'), render() {} });
  const run = code => vm.runInContext(code, context);
  for (const name of ['core', 'state', 'pages', 'line']) run(fs.readFileSync(path.join(__dirname, '../public/lines', name + '.js'), 'utf8'));
  const S = run('S');
  S.cur = 'p'; S.route = { view:'line', line:'one' }; S.projects = [{ id:'p' }];
  context.go = route => { S.route = route; };
  context.renderRail = context.refreshAfterChange = () => {};
  context.toast = (message, action) => messages.push({ message, action });
  context.api = (url, options = {}) => new Promise((resolve, reject) => requests.push({ url, ...options, resolve, reject }));
  const adopt = value => context.adoptState(clone(value));
  const p = run('project');
  const byId = run('lineById'), find = id => byId(p(), id);
  const archive = (id = 'one', outdated = false) => context.archiveLine(find(id), null, outdated);
  adopt(initial);
  return { context, S, requests, messages, adopt, p, find, archive, document };
}

test('Archive moves a Line before its write or refresh completes and discards stale state reads', async () => {
  const stored = state([line('one'), line('keep')]);
  const h = harness(stored);
  const original = h.find('one'), pending = h.archive();
  await turn();
  assert.equal(h.S.route.view, 'home');
  assert.equal(h.p().lines.some(l => l.id === 'one'), false);
  assert.equal(h.find('one').archiving, true);
  assert.equal(original.archived, undefined);
  assert.equal(h.messages.at(-1).message, 'Archiving…');
  assert.equal(h.messages.at(-1).action, undefined);
  assert.match(h.requests[0].url, /\/one\/close$/);
  h.document.body.innerHTML = h.context.archiveHTML(h.p());
  assert.equal(h.document.querySelector('.ar-meta').textContent, 'Archiving…');
  assert.equal(h.document.querySelector('[data-act=reopen-line]').disabled, true);
  assert.equal(h.document.querySelector('.ar-who time'), null);

  const poll = h.context.loadState('p');
  h.requests[1].resolve(clone(stored));
  await poll;
  assert.equal(h.find('one').archiving, true);
  const late = h.context.loadState('p');
  const oldList = h.context.loadProjects();
  h.requests[0].resolve({ ok:true });
  await turn();
  assert.equal(h.messages.at(-1).message, 'Archived');
  assert.equal(h.messages.at(-1).action.label, 'Undo');
  assert.equal(h.find('one').archiving, false);
  h.requests[2].resolve(clone(stored));
  assert.equal(await late, false);
  h.requests[4].resolve(state([line('keep')], [closed('one')]));
  await pending;
  h.requests[3].resolve({ projects:[{ id:'p', lines:[line('one'), line('keep')] }] });
  await oldList;
  assert.deepEqual(Array.from(h.S.projects[0].lines, l => l.id), ['keep']);
  assert.equal(h.find('one').archiving, undefined);
});

test('A grouped Archive keeps the receipt for Undo if a refresh fails, and prevents overlapping archives', async () => {
  const stored = state([line('one', { orchestratorRef:'JOB' }), line('keep')], [], [line('child', { orchestratedBy:'JOB' })]);
  const h = harness(stored);
  const pending = h.archive();
  await turn();
  await h.archive('child');
  assert.equal(h.requests.length, 1);
  assert.deepEqual(clone(h.requests[0].body), { expectedChildren:['child'] });
  assert.deepEqual(Array.from(h.p().landed, l => l.id), ['one', 'child']);
  h.requests[0].resolve({ archivedLines:['one', 'child'], archiveOperation:'archive-1' });
  await turn();
  h.requests[1].reject(new Error('Reading failed'));
  await pending;
  assert.equal(h.find('one').archived, true);
  assert.equal(h.messages.at(-1).message, 'Archived job and 1 sub-session');
  const undo = h.messages.at(-1).action.fn();
  assert.match(h.requests[2].url, /\/one\/reopen$/);
  assert.deepEqual(clone(h.requests[2].body), { archiveOperation:'archive-1' });
  h.requests[2].resolve({ ok:true });
  await turn();
  h.requests[3].resolve(clone(stored));
  await undo;
  assert.equal(h.find('one').archived, undefined);
  assert.equal(h.p().backlog[0].id, 'child');
});

test('A rejected Archive rolls back the projection without losing new Lines or navigating away', async () => {
  const h = harness(state([line('one', { orchestratorRef:'JOB' }), line('child', { orchestratedBy:'JOB' }), line('keep')]));
  const pending = h.archive();
  await turn();
  const partial = state([line('one', { orchestratorRef:'JOB', title:'Renamed during archive' }), line('keep')], [closed('child', { orchestratedBy:'JOB' })]);
  h.adopt(partial);
  h.p().lines = [line('new'), ...h.p().lines];
  const route = { view:'line', line:'keep' };
  h.S.route = route;
  h.requests[0].reject(new Error('Finish archiving the job and try again.'));
  await turn();
  assert.equal(h.S.route, route);
  assert.equal(h.find('one').title, 'Renamed during archive');
  assert.deepEqual(Array.from(h.p().lines, l => l.id), ['new', 'one', 'keep']);
  assert.equal(h.find('child').archiving, undefined);
  assert.equal(h.find('child').archived, true);
  assert.equal(h.messages.at(-1).message, 'Finish archiving the job and try again.');
  h.requests[1].resolve({ ...clone(partial), lines:[line('new'), ...partial.lines] });
  await pending;
  assert.equal(h.S.route, route);
});

test('Mark outdated on an already archived Line keeps its merged status and undoes only the mark', async () => {
  const merged = line('one', { status:'landed', archived:true, commit:'abc123' }), h = harness(state([], [merged]));
  const route = h.S.route;
  const pending = h.archive('one', true);
  assert.equal(h.S.route, route);
  assert.equal(h.find('one').status, 'landed');
  assert.equal(h.find('one').outdated, true);
  assert.match(h.requests[0].url, /\/one\/outdated$/);
  h.requests[0].resolve({ ok:true });
  await turn();
  h.requests[1].resolve(state([], [{ ...merged, outdated:true }]));
  await pending;
  const undo = h.messages.at(-1).action.fn();
  assert.match(h.requests[2].url, /\/one\/outdated$/);
  assert.deepEqual(clone(h.requests[2].body), { outdated:false });
  h.requests[2].resolve({ ok:true });
  await turn();
  h.requests[3].resolve(state([], [merged]));
  await undo;
  assert.equal(h.find('one').outdated, undefined);
});
