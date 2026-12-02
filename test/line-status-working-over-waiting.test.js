require("./helpers/safety.js");
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/lines/line-status.js');

const waiting = { kind:'work', state:'wait' };
const running = { kind:'work', state:'active' };
const finished = { kind:'work', state:'done', reviewed:false };

test('a line with one Work waiting and another running shows working, and counts as working', () => {
  const l = { status:'waiting', running:true, stations:[waiting, running] };
  assert.equal(S.shownState(l), 'working');
  assert.equal(S.matches(l, 'working'), true);
  assert.equal(S.matches(l, 'you'), true);
});

test('once the run ends the line shows waiting again', () => {
  assert.equal(S.shownState({ status:'waiting', stations:[waiting, finished] }), 'wait');
  assert.equal(S.shownState({ status:'ready', asking:true, stations:[finished] }), 'wait');
});

test('a run held on its only Work asking a question or a permission still waits', () => {
  // Service keeps the run (running:true) while the asked Work is shown waiting.
  const l = { status:'waiting', running:true, asking:true, stations:[finished, waiting] };
  assert.equal(S.shownState(l), 'wait');
  assert.equal(S.matches(l, 'working'), false);
  assert.equal(S.shownState({ status:'waiting', asking:true, running:true, stations:[finished] }), 'wait');
});

test('an archived line never shows working', () => {
  assert.notEqual(S.shownState({ status:'waiting', archived:true, stations:[running] }), 'working');
});
