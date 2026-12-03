'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('./helpers/dom.js');

const read = name => fs.readFileSync(path.join(__dirname, '../public/lines', name), 'utf8');

// Stop on the Line ends every agent working on it; Stop on a Work ends that Work only. The page never draws them as one button.
function harness() {
  const { document, window } = parseHTML('<html><body></body></html>');
  const calls = [], toasts = [];
  const c = vm.createContext({
    document, window, ACT:{}, SEND:{}, HOSTED:false, EMBED:null, STATE_COLOR:{},
    LINE_STATUS:require('../public/lines/line-status.js'),
    localStorage:{ getItem:() => null }, addEventListener() {},
    esc:String, ic:name => `<svg data-icon="${name}"></svg>`, av:() => '', nodeIcon:() => '', inlineSay:String, can:() => true,
    agentInfo:id => ({ id, name:id }), availableAgents:() => [{ id:'codex', name:'Codex' }],
    fileEntry:() => null, canvasByPath:() => null, navigator:{ platform:'Mac' },
  });
  vm.runInContext(read('state.js'), c);
  vm.runInContext(read('line.js'), c);
  Object.assign(c, {
    act:async (l, verb, body) => { calls.push({ line:l.id, verb, body }); },
    toast:text => toasts.push(text), refreshAfterChange() {},
  });
  const run = (code, vars) => { Object.assign(c, vars); return vm.runInContext(code, c); };
  return { c, document, calls, toasts, run };
}

const work = (n, extra = {}) => ({ id:`work-${n}`, index:n, kind:'work', label:`Work ${n}`, agent:'claude', state:'active', stopOne:true, reviewed:false, refers:[], pictures:[], files:[], ...extra });
function lineOf(stations, extra = {}) {
  return { id:'one', slug:'one', status:'working', archived:false, closed:false, running:true, questions:[], stations:[{ id:'ask-1', index:0, kind:'ask', state:'done', text:'Test ask' }, ...stations], ...extra };
}
const html = (h, code, l, s) => { const host = h.document.createElement('div'); host.innerHTML = h.run(code, { __l:l, __s:s, __p:{ id:'p', files:[], lines:[l], landed:[], backlog:[] } }); return host; };
const card = (h, l, s) => html(h, '__p.lines[0] = __l, workItem(__p, __l, __s)', l, s).firstElementChild;
const head = (h, l, s) => html(h, 'panelHead(__l, __s)', l, s);
const lineStop = (h, l) => html(h, 'lineStopButton(__l)', l).querySelector('button');

test('Stop on the Line says Stop all when more than one Work is working, and Stop for one', () => {
  const h = harness();
  const two = lineOf([work(1), work(2)]), one = lineOf([work(1, { state:'done', stopOne:false }), work(2)]);
  const all = lineStop(h, two), single = lineStop(h, one);
  assert.equal(all.textContent.trim(), 'Stop all');
  assert.equal(all.dataset.act, 'line-do');
  assert.equal(all.dataset.verb, 'stop');
  assert.equal(all.dataset.step, undefined, 'it names the Line only, so it ends everything');
  assert.ok(all.querySelector('[data-icon="stopall"]'));
  assert.equal(single.textContent.trim(), 'Stop');
  assert.ok(single.querySelector('[data-icon="stop"]'));
});

test('a background review beside one Work also makes Stop on the Line say Stop all', () => {
  const h = harness();
  const l = lineOf([work(1, { reviewing:true })]);
  assert.equal(lineStop(h, l).textContent.trim(), 'Stop all');
});

test('each running Work has its own Stop, on its card and in its panel, with no words', () => {
  const h = harness();
  const l = lineOf([work(1), work(2)]);
  for (const s of l.stations.filter(x => x.kind === 'work')) {
    const stop = card(h, l, s).querySelector(':scope > header > [data-act="work-stop"]');
    assert.ok(stop, `${s.label} card has Stop`);
    assert.equal(stop.dataset.step, s.id);
    assert.equal(stop.dataset.line, 'one');
    assert.equal(stop.textContent.trim(), '', 'an icon, not a second Stop button');
    assert.equal(stop.getAttribute('aria-label'), `Stop ${s.label}`);
    assert.ok(stop.nextElementSibling.classList.contains('lp-open'), 'it sits before the open arrow');
    const inPanel = head(h, l, s).querySelector('.lpp-title > .lpp-state > [data-act="work-stop"]');
    assert.ok(inPanel, `${s.label} panel has Stop`);
    assert.equal(inPanel.dataset.step, s.id);
    assert.ok(inPanel.previousElementSibling.classList.contains('chip'), 'it follows the Work\'s own status');
  }
});

test('nothing but a Work this PenEcho runs, still running, gets a Work Stop', () => {
  const h = harness();
  const stops = (l, s) => card(h, l, s).querySelectorAll('[data-act="work-stop"]').length + head(h, l, s).querySelectorAll('[data-act="work-stop"]').length;
  assert.equal(stops(lineOf([work(1)]), work(1)), 2, 'running');
  assert.equal(stops(lineOf([work(1)]), work(1, { stopOne:false })), 0, 'a server that did not say it can');
  assert.equal(stops(lineOf([work(1)]), work(1, { stopOne:undefined })), 0, 'a server from before Stop on a Work');
  assert.equal(stops(lineOf([work(1, { state:'done' })]), work(1, { state:'done' })), 0, 'finished');
  assert.equal(stops(lineOf([work(1, { state:'todo' })]), work(1, { state:'todo' })), 0, 'waiting its turn');
  assert.equal(stops(lineOf([work(1)], { elsewhere:true }), work(1)), 0, 'running in another app');
  assert.equal(stops(lineOf([work(1)], { archived:true }), work(1)), 0, 'archived');
  assert.equal(stops(lineOf([work(1)], { closed:true }), work(1)), 0, 'closed');
});

test('Stop on a Work sends its step and stops nothing else', async () => {
  const h = harness();
  const l = lineOf([work(1), work(2)]);
  h.run('S.cur = "p"; S.data.p = __p', { __p:{ id:'p', files:[], lines:[l], landed:[], backlog:[] } });
  const el = { dataset:{ line:'one', step:'work-2' }, disabled:false, setAttribute() {}, removeAttribute() {} };
  await h.c.ACT['work-stop'](el);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), [{ line:'one', verb:'stop', body:{ step:'work-2' } }]);
  assert.deepEqual([...h.toasts], ['Stopped Work 2']);
  assert.equal(el.disabled, true);
});

test('a refused Stop gives the button back and says why', async () => {
  const h = harness();
  const l = lineOf([work(1)]);
  h.run('S.cur = "p"; S.data.p = __p', { __p:{ id:'p', files:[], lines:[l], landed:[], backlog:[] } });
  h.c.act = async () => { throw Error('This Work is not running.'); };
  const el = { dataset:{ line:'one', step:'work-1' }, disabled:false, setAttribute() {}, removeAttribute() {} };
  await h.c.ACT['work-stop'](el);
  assert.equal(el.disabled, false);
  assert.deepEqual([...h.toasts], ['This Work is not running.']);
});

test('the Work Stop is read-only on a shared page, like Stop on the Line, and the styles keep it small and round', () => {
  assert.match(read('hosted.js'), /'line-do', 'work-stop'/);
  const css = read('line.css');
  assert.match(css, /\.lp-wstop\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;[^}]*border-radius:\s*999px/);
  assert.match(css, /\.lp-wstop\s*\+\s*\.lp-open\s*\{\s*margin-left:\s*0/);
});
