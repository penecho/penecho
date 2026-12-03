'use strict';
// A Work's stop in the line's rail is the agent who did it, as the Home lane draws it; the ring still says how it went.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('./helpers/dom.js');
const LINE_STATUS = require('../public/lines/line-status.js');

const read = name => fs.readFileSync(path.join(__dirname, `../public/lines/${name}`), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function harness() {
  const { document } = parseHTML('<html><body></body></html>');
  const AGENTS = {
    you:{ id:'you', name:'You', mono:'You', color:'#7a8190' },
    opencode:{ id:'opencode', name:'OpenCode', mono:'Oc', color:'#5b6472' },
    claude:{ id:'claude', name:'Claude Code', mono:'Cl', color:'#a8502a' },
  };
  const agentInfo = id => AGENTS[id] || { id, name:String(id || 'Agent'), mono:String(id || 'Ag').slice(0, 2), color:'#5b6472' };
  const context = vm.createContext({
    LINE_STATUS, document, window:{}, ACT:{}, SEND:{}, HOSTED:false, EMBED:null, AGENTS, agentInfo,
    esc, ic:(name, size = 18) => `<i data-icon="${name}" data-size="${size}"></i>`, addEventListener() {},
    nodeIcon:() => '<i data-icon="state"></i>', texInline:esc, plainOut:String, firstLine:String, fileEntry:() => null,
    localStorage:{ getItem:() => null }, navigator:{ platform:'Mac' }, S:{ lineSel:null },
    av:(id, size = 24) => `<span class="av" style="--av:${esc(agentInfo(id).color)};--s:${size}px" title="${esc(agentInfo(id).name)}">${esc(agentInfo(id).mono)}</span>`,
  });
  for (const name of ['state', 'line']) vm.runInContext(read(`${name}.js`), context, { filename:`${name}.js` });
  const render = html => {
    const container = document.createElement('div');
    container.innerHTML = html;
    return container;
  };
  return { context, render };
}

const project = { id:'p', trunk:'main', files:[], pictures:[] };
const ask = extra => ({ id:'ask-1', index:0, kind:'ask', state:'done', when:'2026-12-03T09:00:00', ...extra });
const lineOf = stations => ({ id:'one', slug:'one', title:'A Line', status:'done', landed:true, stations, questions:[] });
const work = extra => ({ id:'work-1', index:1, kind:'work', state:'done', agent:'opencode', label:'Work 1', out:'Done', reviewed:false, ...extra });

test('a Work with an agent shows the agent in its node, and nothing else takes its node', () => {
  const { context, render } = harness();
  const line = lineOf([ask(), work()]);
  const row = render(context.stopRow(project, line, line.stations[1], 2));
  assert.match(row.querySelector('.lps').className, /\bhas-face\b/);
  const node = row.querySelector('.lps-node');
  assert.equal(node.querySelector('.av').textContent, 'Oc');
  assert.match(node.querySelector('.av').getAttribute('style'), /--s:20px/);
  assert.equal(node.querySelector('[data-icon]'), null, 'the diamond icon gives way to the face');
  assert.equal(node.querySelector('.spin'), null, 'a finished Work is not spinning');
  assert.match(row.querySelector('.lps').getAttribute('aria-label'), /Work 1 by OpenCode/);

  for (const station of [
    work({ state:'active' }),
    work({ state:'wait' }),
    work({ state:'error' }),
    work({ state:'todo' }),
    work({ state:'off', off:'stopped' }),
    work({ state:'done', reviewed:true }),
  ]) {
    const each = lineOf([ask(), station]);
    const shown = render(context.stopRow(project, each, each.stations[1], 2));
    assert.equal(shown.querySelector('.lps-node .av').textContent, 'Oc', station.state);
    assert.equal(shown.querySelector('.lps-node [data-icon]'), null, `${station.state}: no state icon in the face`);
  }

  const running = lineOf([ask(), work({ state:'active' })]);
  const live = render(context.stopRow(project, running, running.stations[1], 2));
  assert.ok(live.querySelector('.lps-node .spin'), 'a running Work keeps its turning ring around the face');
});

test('a Work with no agent, or the person, keeps the diamond; an Ask never becomes a face', () => {
  const { context, render } = harness();
  for (const station of [work({ agent:'' }), work({ agent:'you' })]) {
    const line = lineOf([ask(), station]);
    const row = render(context.stopRow(project, line, line.stations[1], 2));
    assert.doesNotMatch(row.querySelector('.lps').className, /\bhas-face\b/);
    assert.equal(row.querySelector('.lps-node .av'), null);
  }
  const asked = lineOf([ask({ agent:'claude' })]);
  const row = render(context.stopRow(project, asked, asked.stations[0], 1));
  assert.doesNotMatch(row.querySelector('.lps').className, /\bhas-face\b/);
  assert.equal(row.querySelector('.lps-node .av'), null, 'an Ask stays the blue ring');
});

test('the face keeps the Work state as a ring and gives way to the diamond rule', () => {
  const css = read('line.css');
  assert.match(css, /\.lps\.k-work\.has-face \.lps-node::before \{ display: none; \}/);
  for (const ring of ['var\\(--c-run\\)', 'var\\(--amber-mark\\)', 'var\\(--red\\)', 'var\\(--c-end\\)']) {
    assert.match(css, new RegExp(`\\.lps\\.k-work\\.has-face[^}]*box-shadow:[^;]*${ring}`), ring);
  }
  assert.match(css, /\.lps\.k-work\.has-face\.st-off \.lps-node \.av \{ opacity: \.45; \}/);
});
