'use strict';
require('./helpers/safety.js');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { lineSummary } = require('../src/server/project-lines/summary.js');

// penecho.ai's Home lists a synced line under To review from these counts (penecho_cloud src/services/home.mjs lineNeed).
test('the summary counts finished Works waiting to be marked Reviewed and Asks Not sent', () => {
  const work = (reviewed, state = 'done') => ({ kind:'work', state, reviewed, label:'Work' });
  const line = (status, stations, extra = {}) => lineSummary({ title:'L', status, topicPath:'lines/l.md', stations, ...extra });
  assert.equal(line('done', [{ kind:'ask', state:'done' }, work(false), work(false)]).review, 2);
  assert.equal(line('done', [work(true)]).review, 0, 'all reviewed');
  assert.equal(line('ready', [work(false)], { questions:['?'] }).review, 0, 'a question comes first: Needs you, not To review');
  assert.equal(line('working', [work(false), work(undefined, 'active')]).review, 0, 'still working');
  assert.equal(line('done', [work(false)], { archived:true }).review, 0);
  assert.equal(line('ready', [{ kind:'ask', state:'todo', unsent:true }]).unsent, 1);
});
