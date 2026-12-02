'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('./helpers/dom.js');
const LINE_STATUS = require('../public/lines/line-status.js');

const readPublic = name => fs.readFileSync(path.join(__dirname, '../public/lines', name + '.js'), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function loadLatexHarness(extra = {}) {
  const c = vm.createContext({
    console, Map, Set, Number, Object, String, Boolean, Array, RegExp, Math, Promise,
    esc,
    ic: name => `<svg data-icon="${name}"></svg>`,
    av: () => '',
    agentInfo: id => ({ name:id }),
    allLines: () => [],
    assetUrl: (_p, src) => src,
    canvasByPath: () => null,
    docByPath: () => null,
    fileEntry: () => null,
    lineOfDoc: () => null,
    linkedPath: (_base, src) => src,
    pptDownloadButton: () => '',
    slug: s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    ACT: {},
    HOSTED: false,
    EMBED: null,
    LINE_STATUS,
    project: () => ({ id:'p', vault:{ path:'/docs' }, lines:[], landed:[], backlog:[], files:[] }),
    ...extra,
  });

  const mdSrc = readPublic('markdown');
  vm.runInContext(mdSrc, c);

  const lineSrc = readPublic('line');
  vm.runInContext(lineSrc.slice(lineSrc.indexOf('const MD_FENCE_OPEN ='), lineSrc.indexOf('const MD_RESULT_OPEN =')), c);
  vm.runInContext(lineSrc.slice(lineSrc.indexOf('function inlineSay('), lineSrc.indexOf('function toolRow(')), c);

  return c;
}

let sharedMathJaxPromise = null;
function loadBundledMathJax() {
  if (!sharedMathJaxPromise) {
    sharedMathJaxPromise = require('../public/vendor/mathjax-3.2.2/es5/node-main.js').init({
      loader: { load: ['input/tex-full', 'output/svg'], paths: { mathjax: path.resolve(__dirname, '../public/vendor/mathjax-3.2.2/es5') } },
      tex: { macros: { bm: ['\\boldsymbol{#1}', 1] } },
      svg: { fontCache: 'none' },
    });
  }
  return sharedMathJaxPromise;
}

test('sayHTML parses multiline \\[...\\] display math and inline math from physics derivation (image-135 regression)', async () => {
  const c = loadLatexHarness();
  const sample = [
    'makes no identification between $\\mathcal{A}_b$ and the full observable algebra of dynamical gravity. [Fewster and Verch](https://example.com/fv)',
    '',
    '**(c) Physical setup and controlled parameter regime**',
    '',
    'Use $c = \\hbar = 1$. Choose a smooth real electric-parity quadrupole $Y_{AB}$ on the sphere with',
    '$\\int Y_{AB}Y^{AB}d\\Omega = 1$. Encode an equally likely bit in coherent news profiles',
    '\\[',
    'n^\\pm_{AB}(u,\\Omega)=\\pm\\mu\\,p_T(u)Y_{AB}(\\Omega),',
    '\\qquad',
    'p_T\\ge0,\\qquad \\int p_T\\,du=1.',
    '\\]',
    'The memory tensors are $\\pm\\mu Y_{AB}$. Both profiles are supported in $(-T, -\\delta)$, and the readout is at $u = 0$.',
    '',
    'Take $\\delta$ macroscopic and hold $\\mu \\neq 0$ fixed as $T/\\delta$ increases. For a weak source model with size $a$, total energy $M$, and EFT validity scale $\\Lambda$, the relevant small parameters can be chosen as',
    '\\[',
    '\\frac{GM}{a},\\quad',
    '\\frac{a}{\\delta},\\quad',
    '\\frac{|\\mu|}{\\delta},\\quad',
    '\\frac{1}{\\Lambda a},\\quad',
    '\\frac{G}{a^2},\\quad',
    '\\frac{\\mathcal R}{\\Lambda^2}',
    '\\ \\ll 1 ,',
    '\\]',
    'where $\\mathcal{R}$ is a characteristic orthonormal curvature component, of order $GM/a^3$ for a smooth weak source. The theorem is exact for the leading radiative algebra at $\\mathscr{I}^+$.',
    '',
    '**(d) Quantitative derivation**',
    '',
    'The full news algebra distinguishes the two states. Write $n = n^+ - n^-$, and use $\\widetilde{n}(\\omega) = \\int e^{i\\omega u}n(u)\\,du$.',
    '\\[',
    '\\|\\delta\\alpha\\|^2',
    '=\\frac{1}{32\\pi^2G}',
    '\\int_0^\\infty\\frac{d\\omega}{\\omega}',
    '\\int d\\Omega\\,|\\widetilde n_{AB}(\\omega,\\Omega)|^2.',
    '\\]',
    'Since $\\widetilde{n}_{AB}(0,\\Omega) = 2\\mu Y_{AB}(\\Omega)$, the low-frequency integral diverges logarithmically.',
  ].join('\n');

  const html = c.sayHTML(sample);
  const { document } = parseHTML(`<div class="at-say">${html}</div>`);
  const displayBlocks = [...document.querySelectorAll('.md-math > .mx.mx-d')];
  assert.equal(displayBlocks.length, 3, 'all three multiline \\[...\\] blocks must be parsed as display math');
  assert.doesNotMatch(html, /\\\[|\\\]/, 'no raw \\[ or \\] delimiters should remain unparsed');
  assert.ok(document.querySelector('a[href="https://example.com/fv"]'), 'links should stay intact');

  const allMath = [...document.querySelectorAll('.mx')];
  assert.ok(allMath.length >= 18, 'all inline and display formulas should produce .mx spans');
  for (const el of allMath) {
    assert.doesNotMatch(el.dataset.tex, /<br>/, 'data-tex must never contain <br>');
  }

  // Verify every extracted formula renders cleanly in bundled MathJax 3.2.2.
  const MathJax = await loadBundledMathJax();
  for (const el of allMath) {
    const svg = await MathJax.tex2svgPromise(el.dataset.tex, { display: el.classList.contains('mx-d') });
    const rendered = MathJax.startup.adaptor.outerHTML(svg);
    assert.ok(!rendered.includes('merror') && !rendered.includes('mjx-error') && !rendered.includes('fill="red"'), `MathJax error for ${el.dataset.tex}: ${rendered}`);
  }
});

test('sayHTML and parseMd handle $$, \\[...\\], AMS environments, lines starting with -, |, ---, trailing text, and unclosed blocks', () => {
  const c = loadLatexHarness();
  const md = [
    'Before block:',
    '$$',
    'H = \\frac{p^2}{2m}',
    '- \\frac{GMm}{r}',
    '|x| = |y|',
    '$$',
    '',
    '\\begin{align}',
    'a &= b \\tag{1} \\\\',
    'c &= d',
    '\\end{align}',
    '',
    '\\begin{displaymath}',
    'E = mc^2',
    '\\end{displaymath}',
    '',
    '\\[',
    'u = v',
    '\\].',
    'After trailing dot.',
    '',
    '$$x = 1$$ and $$y = 2$$ on one line.',
    '',
    'Unclosed delimiter:',
    '\\[',
    'Still visible after unclosed opener.',
  ].join('\n');

  for (const [label, html] of [
    ['sayHTML', c.sayHTML(md)],
    ['renderMd', c.renderMd(md, null)],
    ['wordsMd', c.wordsMd(md, null)],
  ]) {
    const { document } = parseHTML(`<main>${html}</main>`);
    const blocks = [...document.querySelectorAll('.md-math > .mx.mx-d')];
    assert.equal(blocks.length, 4, `${label}: should parse 4 display blocks ($$, align, displaymath, \\[...\\].)`);
    assert.match(blocks[0].dataset.tex, /- \\frac\{GMm\}\{r\}/, `${label}: leading dash inside math must not become a list`);
    assert.match(blocks[0].dataset.tex, /\|x\| = \|y\|/, `${label}: pipes inside math must not become a table`);
    assert.equal(blocks[1].dataset.tex, '\\begin{align}\na &= b \\tag{1} \\\\\nc &= d\n\\end{align}', `${label}: align with \\tag preserved`);
    assert.equal(blocks[2].dataset.tex, 'E = mc^2', `${label}: displaymath unwrapped for MathJax`);
    assert.equal(blocks[3].dataset.tex, 'u = v', `${label}: closing line with trailing punctuation still closes block`);
    assert.match(html, /After trailing dot\./, `${label}: trailing punctuation must not swallow following paragraphs`);
    assert.match(html, /Still visible after unclosed opener\./, `${label}: unclosed \\[ must not swallow following text`);

    const inlineDisplay = [...document.querySelectorAll('p .mx.mx-d')].map(el => el.dataset.tex);
    assert.deepEqual(inlineDisplay, ['x = 1', 'y = 2'], `${label}: two $$...$$ on one line must both parse`);
    assert.equal(document.querySelectorAll('ul').length, 0, `${label}: no spurious list`);
    assert.equal(document.querySelectorAll('table').length, 0, `${label}: no spurious table`);
  }
});

test('multiline inline math in sayHTML and wordsMd does not inject <br> into TeX and handles escapes/code/currency', () => {
  const c = loadLatexHarness();
  const text = [
    'Write \\(',
    'a = b',
    '+ c',
    '\\) and inline \\[',
    'x \\\\]',
    '+ y',
    '\\].',
    'Escaped dollar $\\text{\\$5}$ works, currency $5 and $10 does not.',
    'Inline code `$x$` and `\\[y\\]` stays code.',
    '',
    '```latex',
    '\\[',
    'z = 0',
    '\\]',
    '```',
  ].join('\n');

  for (const [label, html] of [
    ['sayHTML', c.sayHTML(text)],
    ['wordsMd', c.wordsMd(text, null)],
  ]) {
    const { document } = parseHTML(`<main>${html}</main>`);
    const spans = [...document.querySelectorAll('.mx')];
    assert.deepEqual(
      spans.map(el => [el.classList.contains('mx-d'), el.dataset.tex]),
      [
        [false, 'a = b\n+ c'],
        [true, 'x \\\\]\n+ y'],
        [false, '\\text{\\$5}'],
      ],
      `${label}: multiline \\(...\\), \\[...\\] with \\\\], and \\$ inside $...$`
    );
    assert.match(html, /currency \$5 and \$10 does not\./, `${label}: currency must stay plain text`);
    assert.equal(document.querySelectorAll('code').length, label === 'wordsMd' ? 3 : 2);
    assert.match(document.querySelector('pre').textContent, /\\\[\nz = 0\n\\\]/, `${label}: fenced code must not parse math`);
  }
});

test('Markdown tables preserve pipes and norms inside LaTeX formulas without splitting cells', () => {
  const c = loadLatexHarness();
  const tableMd = [
    '| Quantity | Formula |',
    '| --- | --- |',
    '| Memory | $\\frac{|\\mu|}{\\delta} \\ll 1$ |',
    '| Norm | $\\|\\delta\\alpha\\|^2$ |',
    '| Cost | $5 | $10 |',
  ].join('\n');

  for (const [label, html] of [
    ['sayHTML', c.sayHTML(tableMd)],
    ['renderMd', c.renderMd(tableMd, null)],
  ]) {
    const { document } = parseHTML(`<main>${html}</main>`);
    const rows = [...document.querySelectorAll('tbody tr')];
    assert.equal(rows.length, 3, `${label}: 3 body rows`);
    assert.equal(rows[0].querySelectorAll('td').length, 2, `${label}: |\\mu| must not split cell`);
    assert.equal(rows[0].querySelector('.mx')?.dataset.tex, '\\frac{|\\mu|}{\\delta} \\ll 1');
    assert.equal(rows[1].querySelectorAll('td').length, 2, `${label}: \\| must not split cell`);
    assert.equal(rows[1].querySelector('.mx')?.dataset.tex, '\\|\\delta\\alpha\\|^2');
    assert.equal(rows[2].querySelectorAll('td').length, 3, `${label}: currency $5 | $10 must stay separate cells`);
    assert.equal(rows[2].querySelectorAll('.mx').length, 0, `${label}: currency must not become math`);
  }
});

test('inlineSay renders inline LaTeX while keeping code, bold, and link labels intact', () => {
  const c = loadLatexHarness();
  const html = c.inlineSay('Use **$c = \\hbar = 1$** and \\(Y_{AB}\\) with `$raw$` and [proof $x^2$](https://example.com)');
  const { document } = parseHTML(`<p>${html}</p>`);
  const formulas = [...document.querySelectorAll('.mx')].map(el => el.dataset.tex);
  assert.deepEqual(formulas, ['c = \\hbar = 1', 'Y_{AB}', 'x^2']);
  assert.equal(document.querySelector('code')?.textContent, '$raw$');
  assert.ok(document.querySelector('strong .mx'), 'bold math stays inside <strong>');
});

test('MathTex loads tex-svg-full with \\bm macro and renders \\boldsymbol + extension commands asynchronously (image-135-2 regression)', async () => {
  const sample = [
    'Every allowed directional derivative has the form',
    '\\[',
    '\\dot{\\mathbf c}_{\\rm ray} = \\boldsymbol\\Omega\\times\\mathbf c_{\\rm ray},\\qquad',
    '\\boldsymbol\\Omega = \\frac{\\mathbf c_{\\rm ray}\\times\\dot{\\mathbf c}_{\\rm ray}}{c^2} + \\Omega_\\parallel\\hat{\\mathbf n}.',
    '\\]',
    '**Riemann–Silberstein vector.** In SI units set \\(\\boldsymbol{\\mathcal F}=\\mathbf E+ic\\mathbf B\\), so the two terms have the same units. Vacuum Maxwell equations become',
    '\\[',
    'i\\partial_t\\boldsymbol{\\mathcal F}=c\\nabla\\times\\boldsymbol{\\mathcal F},',
    '\\qquad \\nabla\\cdot\\boldsymbol{\\mathcal F}=0 .',
    '\\]',
    'The bilinear square \\(\\boldsymbol{\\mathcal F}\\cdot\\boldsymbol{\\mathcal F}=\\mathbf E^2-c^2\\mathbf B^2+2ic\\,\\mathbf E\\cdot\\mathbf B\\) vanishes for a null field.',
    'Meanwhile, \\(\\boldsymbol{\\mathcal F}^{*}\\times\\boldsymbol{\\mathcal F}=2ic\\,\\mathbf E\\times\\mathbf B\\) encodes its propagation direction.',
    'Also test \\(\\bm{\\Omega}\\), \\(\\coloneqq\\), \\(\\uppi\\), \\(\\cancel{x}\\), \\(\\bra{\\psi}\\ket{\\phi}\\), \\(\\ce{H2O}\\), and \\(45\\degree\\).',
    '[Hestenes, *Spacetime Physics with Geometric Algebra*](https://example.com/hestenes) and where its *predicted observables* fit, not `a * b * c` or foo*bar*baz.',
  ].join('\n');

  // Verify MathTex.load() configures tex-svg-full.js and the \bm macro.
  const appended = [];
  const win = {};
  const fakeDoc = {
    head: { append(el) { appended.push(el); } },
    createElement(tag) { return { tag }; },
  };
  const loaderCtx = loadLatexHarness({ window: win, document: fakeDoc });
  const loaderMathTex = vm.runInContext('MathTex', loaderCtx);
  const loadPromise = loaderMathTex.load();
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, 'vendor/mathjax-3.2.2/es5/tex-svg-full.js');
  assert.deepEqual([...win.MathJax.tex.macros.bm], ['\\boldsymbol{#1}', 1]);
  assert.equal(win.MathJax.startup.typeset, false);
  assert.equal(win.MathJax.svg.fontCache, 'none');
  win.MathJax.startup.promise = Promise.resolve();
  appended[0].onload();
  await loadPromise;

  // Verify sayHTML and renderMd parse all formulas and italics inside links & prose.
  const c = loadLatexHarness();
  const sayHtml = c.sayHTML(sample);
  const { document: doc } = parseHTML(`<div class="at-say">${sayHtml}</div>`);
  const linkEm = doc.querySelector('a[href="https://example.com/hestenes"] em');
  assert.equal(linkEm?.textContent, 'Spacetime Physics with Geometric Algebra');
  assert.ok([...doc.querySelectorAll('em')].some(el => el.textContent === 'predicted observables'));
  assert.match(sayHtml, /foo\*bar\*baz/);

  const spans = [...doc.querySelectorAll('.mx')];
  assert.ok(spans.length >= 12, 'all inline and display formulas extracted');

  // Verify MathTex.run() uses tex2svgPromise sequentially so async autoload extensions never fail or turn red.
  const { document: runDoc } = parseHTML(`<div class="at-say">${sayHtml}</div>`);
  const MathJaxFull = await loadBundledMathJax();
  let promiseCalls = 0;
  const runWin = {
    MathJax: {
      tex2svg() { throw new Error('MathTex.run must prefer tex2svgPromise over sync tex2svg'); },
      async tex2svgPromise(tex, opts) {
        promiseCalls++;
        const node = await MathJaxFull.tex2svgPromise(tex, opts);
        const outer = MathJaxFull.startup.adaptor.outerHTML(node);
        assert.ok(!outer.includes('merror') && !outer.includes('mjx-error') && !outer.includes('fill="red"'), `MathJax error for ${tex}: ${outer}`);
        const box = runDoc.createElement('div');
        box.innerHTML = outer;
        return box.firstElementChild;
      },
    },
  };
  const runCtx = loadLatexHarness({ window: runWin, document: runDoc });
  await vm.runInContext('MathTex', runCtx).run(runDoc);
  assert.equal(promiseCalls, spans.length, 'every formula rendered via tex2svgPromise');
  assert.equal(runDoc.querySelectorAll('.mx.mx-bad').length, 0, 'no formula marked mx-bad');
  assert.equal(runDoc.querySelectorAll('.mx[data-done="1"] mjx-container').length, spans.length);
});
