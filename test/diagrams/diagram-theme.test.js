'use strict';
require('../helpers/safety.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ELK = require('elkjs/lib/elk.bundled.js');

const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

function hexToRgb(color) {
  const hex = color === 'white' ? '#ffffff' : color;
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(rgb) {
  const [r, g, b] = rgb.map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(a, b) {
  const l1 = luminance(hexToRgb(a)), l2 = luminance(hexToRgb(b));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function stripNewGraphMarkup(svg) {
  return svg
    .replace(/<path data-edge-hit="\d+" data-edit-only=""[^>]*\/>/g, '')
    .replace(/<g data-edge-label="[^"]*" data-edge-index="\d+" data-edge-empty="" data-edit-only=""><rect[^>]*\/><\/g>/g, '')
    .replace(/ data-theme="[^"]*"/g, '')
    .replace(/ data-edge-index="\d+"/g, '')
    .replace(/\[data-edge-selected\]\{stroke:#315eea;stroke-width:3\}/g, '');
}

function stripNewSequenceMarkup(svg) {
  return svg
    .replace(/ data-theme="[^"]*"/g, '')
    .replace(/ data-edit-only=""/g, '')
    .replace(/ data-message-label=""/g, '');
}

test('THEMES and themeOf define slate, ocean, sand with >= 4.5:1 text contrast', async () => {
  const { THEMES, themeOf } = await import('../../packages/diagrams/editor/theme.mjs');
  const { PALETTE, tone } = await import('../../packages/diagrams/architecture/render.mjs');

  assert.deepEqual(Object.keys(THEMES), ['slate', 'vivid', 'ocean', 'sand']);
  assert.deepEqual(THEMES.slate, {
    paper: 'white',
    line: '#65748a',
    text: '#526277',
    labelPaper: 'white',
    neutral: PALETTE.slate,
    frame: '#a1afbf'
  });

  assert.equal(themeOf({}), THEMES.slate);
  assert.equal(themeOf({ theme: 'missing' }), THEMES.slate);
  assert.equal(themeOf({ theme: 'ocean' }), THEMES.ocean);
  assert.equal(themeOf({ theme: 'sand' }), THEMES.sand);

  // tone() preserves domain colours in every theme and uses theme.neutral when no domain
  assert.deepEqual(tone({ theme: 'ocean', domains: [] }, undefined), THEMES.ocean.neutral);
  assert.deepEqual(tone({ theme: 'sand', domains: [] }, undefined), THEMES.sand.neutral);
  assert.deepEqual(tone({ theme: 'sand', domains: [{ id: 'd', label: 'D', color: 'purple' }] }, 'd'), PALETTE.purple);

  for (const [id, theme] of Object.entries(THEMES)) {
    assert.ok(contrastRatio(theme.neutral[0], theme.neutral[1]) >= 4.5, `${id} neutral stroke on fill`);
    assert.ok(contrastRatio(theme.text, theme.neutral[1]) >= 4.5, `${id} text on neutral fill`);
    assert.ok(contrastRatio(theme.text, theme.labelPaper) >= 4.5, `${id} text on labelPaper`);
    assert.ok(contrastRatio(theme.line, theme.paper) >= 4.5, `${id} line on paper`);
    for (const [stroke, fill] of theme.cycle || []) {
      assert.ok(contrastRatio(stroke, fill) >= 4.5, `${id} ${stroke} on ${fill}`);
      assert.ok(contrastRatio(theme.text, fill) >= 4.5, `${id} text on ${fill}`);
    }
  }
  // Sand keeps its warm boxes on a plain white page.
  assert.equal(THEMES.sand.paper, 'white');
  // Vivid gives each kind of box its own colour, and boxes with a domain keep the domain's.
  const vivid = { theme: 'vivid', domains: [] };
  const colours = ['start', 'process', 'decision', 'fork', 'end'].map(type => tone(vivid, undefined, type)[0]);
  assert.equal(new Set(colours).size, 5);
  assert.deepEqual(tone(vivid, undefined, 'process'), THEMES.vivid.cycle[0]);
  assert.deepEqual(tone(vivid, undefined, 7), THEMES.vivid.cycle[1]);
  assert.deepEqual(tone(vivid, undefined, 'database'), tone(vivid, undefined, 'database'));
  assert.deepEqual(tone({ theme: 'vivid', domains: [{ id: 'd', label: 'D', color: 'purple' }] }, 'd', 'start'), PALETTE.purple);
  assert.deepEqual(tone({ theme: 'slate', domains: [] }, undefined, 'start'), THEMES.slate.neutral, 'other themes ignore the key');
  for (const [domain, [, fill]] of Object.entries(PALETTE)) {
    assert.ok(contrastRatio(THEMES.sand.text, fill) >= 4.5, `sand text on ${domain} domain fill`);
  }
});

test('unthemed renderSvg matches saved goldens byte-for-byte after stripping edit-only markup and new attributes', async () => {
  const { layoutWorkflow } = await import('../../packages/diagrams/workflow/layout.mjs');
  const { renderSvg: renderWorkflow } = await import('../../packages/diagrams/workflow/render.mjs');
  const { layoutSequence } = await import('../../packages/diagrams/sequence/layout.mjs');
  const { renderSvg: renderSequence } = await import('../../packages/diagrams/sequence/render.mjs');
  const { layoutArchitecture } = await import('../../packages/diagrams/architecture/layout.mjs');
  const { renderSvg: renderArchitecture } = await import('../../packages/diagrams/architecture/render.mjs');

  const wfData = readJson('test/fixtures/diagrams/workflow/wf-09-ml-pipeline.json');
  const wfSvg = renderWorkflow(await layoutWorkflow(wfData, new ELK(), undefined, { width: 1280 }));
  assert.match(wfSvg, /<svg[^>]* data-theme="slate"/);
  assert.equal(stripNewGraphMarkup(wfSvg), fs.readFileSync('test/fixtures/diagrams/render-golden/workflow.svg', 'utf8'));

  const seqData = readJson('test/fixtures/diagrams/sequence/payment.json');
  const seqSvg = renderSequence(layoutSequence(seqData));
  assert.match(seqSvg, /<svg[^>]* data-theme="slate"/);
  assert.equal(stripNewSequenceMarkup(seqSvg), fs.readFileSync('test/fixtures/diagrams/render-golden/sequence.svg', 'utf8'));

  const archData = readJson('test/fixtures/diagrams/architecture/mcp.json');
  const archSvg = renderArchitecture(await layoutArchitecture(archData, new ELK()));
  assert.match(archSvg, /<svg[^>]* data-theme="slate"/);
  assert.equal(stripNewGraphMarkup(archSvg), fs.readFileSync('test/fixtures/diagrams/render-golden/architecture.svg', 'utf8'));
});

test('ocean and sand themes apply theme colours, drop slate #65748a, and preserve domain colours', async () => {
  const { THEMES } = await import('../../packages/diagrams/editor/theme.mjs');
  const { layoutWorkflow } = await import('../../packages/diagrams/workflow/layout.mjs');
  const { renderSvg: renderWorkflow } = await import('../../packages/diagrams/workflow/render.mjs');
  const { layoutSequence } = await import('../../packages/diagrams/sequence/layout.mjs');
  const { renderSvg: renderSequence } = await import('../../packages/diagrams/sequence/render.mjs');
  const { layoutArchitecture } = await import('../../packages/diagrams/architecture/layout.mjs');
  const { renderSvg: renderArchitecture } = await import('../../packages/diagrams/architecture/render.mjs');

  const wfBase = readJson('test/fixtures/diagrams/workflow/wf-09-ml-pipeline.json');
  const seqBase = readJson('test/fixtures/diagrams/sequence/payment.json');
  const seqNeutral = {
    version: 1, title: 'Plain sequence',
    participants: [{ id: 'a', label: 'Client' }, { id: 'b', label: 'Server' }],
    messages: [{ id: 'm1', from: 'a', to: 'b', label: 'Call' }],
    fragments: [{ kind: 'opt', label: 'If ready', from: 'm1', to: 'm1' }]
  };
  const archBase = readJson('test/fixtures/diagrams/architecture/mcp.json');
  const archNeutral = {
    version: 1, title: 'Plain arch',
    nodes: [{ id: 'a', label: 'Client' }, { id: 'b', label: 'Server' }],
    edges: [{ from: 'a', to: 'b', label: 'Request' }]
  };

  for (const id of ['ocean', 'sand']) {
    const theme = THEMES[id];

    const wfSvg = renderWorkflow({ ...(await layoutWorkflow(wfBase, new ELK(), undefined, { width: 1280 })), data: { ...wfBase, theme: id } });
    assert.match(wfSvg, new RegExp(`<svg[^>]* data-theme="${id}"`));
    assert.ok(wfSvg.includes(theme.line), `workflow ${id} includes theme.line`);
    assert.ok(wfSvg.includes(theme.neutral[0]) && wfSvg.includes(theme.neutral[1]), `workflow ${id} includes theme.neutral`);
    assert.ok(wfSvg.includes(theme.text), `workflow ${id} includes theme.text`);
    assert.ok(wfSvg.includes(`background:${theme.paper}`), `workflow ${id} uses theme.paper`);
    assert.ok(!wfSvg.includes('#65748a'), `workflow ${id} drops slate #65748a`);
    assert.ok(wfSvg.includes('#315eea') && wfSvg.includes('#c65316'), `workflow ${id} keeps domain colours`);

    const archSvg = renderArchitecture({ ...(await layoutArchitecture(archBase, new ELK())), data: { ...archBase, theme: id } });
    assert.match(archSvg, new RegExp(`<svg[^>]* data-theme="${id}"`));
    assert.ok(archSvg.includes(theme.line), `arch ${id} includes theme.line`);
    assert.ok(archSvg.includes(theme.text), `arch ${id} includes theme.text`);
    assert.ok(archSvg.includes(`background:${theme.paper}`), `arch ${id} uses theme.paper`);
    assert.ok(!archSvg.includes('#65748a'), `arch ${id} drops slate #65748a`);
    assert.ok(archSvg.includes('#315eea') && wfSvg.includes('#087f88'), `arch ${id} keeps domain colours`);

    const archPlainSvg = renderArchitecture({ ...(await layoutArchitecture(archNeutral, new ELK())), data: { ...archNeutral, theme: id } });
    assert.ok(archPlainSvg.includes(theme.neutral[0]) && archPlainSvg.includes(theme.neutral[1]), `arch plain ${id} uses theme.neutral`);
    assert.ok(archPlainSvg.includes(theme.line) && !archPlainSvg.includes('#65748a'), `arch plain ${id} uses theme.line`);

    const seqSvg = renderSequence({ ...layoutSequence(seqBase), data: { ...seqBase, theme: id } });
    assert.match(seqSvg, new RegExp(`<svg[^>]* data-theme="${id}"`));
    assert.ok(seqSvg.includes(theme.frame), `seq ${id} includes theme.frame`);
    assert.ok(seqSvg.includes(theme.text), `seq ${id} includes theme.text`);
    assert.ok(seqSvg.includes(`background:${theme.paper}`), `seq ${id} uses theme.paper`);
    assert.ok(!seqSvg.includes('#65748a') && !seqSvg.includes('#a1afbf'), `seq ${id} drops slate line/frame`);
    assert.ok(seqSvg.includes('#7540d5'), `seq ${id} keeps domain colours`);

    const seqPlainSvg = renderSequence({ ...layoutSequence(seqNeutral), data: { ...seqNeutral, theme: id } });
    assert.ok(seqPlainSvg.includes(theme.neutral[0]) && seqPlainSvg.includes(theme.neutral[1]), `seq plain ${id} uses theme.neutral`);
    assert.ok(seqPlainSvg.includes(theme.frame) && !seqPlainSvg.includes('#a1afbf'), `seq plain ${id} uses theme.frame`);
  }
});

test('workflow and architecture edges have hit paths, edge indices, empty-label rects, and follow applyMoved; sequence marks hit path and label', async () => {
  const { layoutWorkflow } = await import('../../packages/diagrams/workflow/layout.mjs');
  const { renderSvg: renderWorkflow } = await import('../../packages/diagrams/workflow/render.mjs');
  const { layoutArchitecture } = await import('../../packages/diagrams/architecture/layout.mjs');
  const { renderSvg: renderArchitecture } = await import('../../packages/diagrams/architecture/render.mjs');
  const { layoutSequence } = await import('../../packages/diagrams/sequence/layout.mjs');
  const { renderSvg: renderSequence } = await import('../../packages/diagrams/sequence/render.mjs');
  const { applyMoved } = await import('../../packages/diagrams/editor/arrange.mjs');

  for (const [kind, file, layoutFn, renderFn] of [
    ['workflow', 'test/fixtures/diagrams/workflow/wf-09-ml-pipeline.json', d => layoutWorkflow(d, new ELK(), undefined, { width: 1280 }), renderWorkflow],
    ['architecture', 'test/fixtures/diagrams/architecture/mcp.json', d => layoutArchitecture(d, new ELK()), renderArchitecture]
  ]) {
    const data = readJson(file);
    const layout = await layoutFn(data);
    const svg = renderFn(layout);

    assert.ok(svg.includes('[data-edge-selected]{stroke:#315eea;stroke-width:3}'), `${kind} style has selected rule`);
    for (let i = 0; i < data.edges.length; i++) {
      const edge = layout.edges.find(e => e.id.endsWith(`:${i}`) || e.id === `e_${i}`);
      assert.ok(edge, `${kind} edge ${i} found in layout`);
      const hitMatches = [...svg.matchAll(new RegExp(`<path data-edge-hit="${i}" data-edit-only="" d="([^"]+)" stroke="transparent" stroke-width="14" fill="none"\\/>`, 'g'))];
      const routeMatches = [...svg.matchAll(new RegExp(`<path data-edge-id="${edge.id}" data-edge-index="${i}"[^>]* d="([^"]+)"`, 'g'))];
      assert.equal(hitMatches.length, edge.sections.length, `${kind} edge ${i} hit count matches sections`);
      assert.equal(routeMatches.length, edge.sections.length, `${kind} edge ${i} route count matches sections`);
      for (let s = 0; s < hitMatches.length; s++) {
        assert.equal(hitMatches[s][1], routeMatches[s][1], `${kind} edge ${i} section ${s} hit d equals route d`);
        assert.ok(hitMatches[s].index < routeMatches[s].index, `${kind} edge ${i} section ${s} hit painted before route`);
      }

      const labelMatches = [...svg.matchAll(new RegExp(`<g data-edge-label="${edge.id}" data-edge-index="${i}"([^>]*)>`, 'g'))];
      assert.equal(labelMatches.length, 1, `${kind} edge ${i} has exactly one label group`);
      if (!data.edges[i].label) {
        assert.match(labelMatches[0][1], /data-edge-empty=""/, `${kind} unlabelled edge ${i} has data-edge-empty`);
        const emptyGroup = svg.slice(labelMatches[0].index, svg.indexOf('</g>', labelMatches[0].index) + 4);
        assert.match(emptyGroup, /<rect data-edit-only=""[^>]*width="24" height="20" fill="transparent"\/>/, `${kind} unlabelled edge ${i} has 24x20 transparent rect`);
      }
    }

    // Risk 3: moving a node updates hit path d and empty-label rect coordinates in renderSvg
    const unlabelledIdx = data.edges.findIndex(e => !e.label);
    const movedNodeId = data.edges[unlabelledIdx].to;
    const movedLayout = applyMoved(layout, { [movedNodeId]: [60, 40] });
    const movedSvg = renderFn(movedLayout);
    const hitBefore = svg.match(new RegExp(`<path data-edge-hit="${unlabelledIdx}" data-edit-only="" d="([^"]+)"`))[1];
    const hitAfter = movedSvg.match(new RegExp(`<path data-edge-hit="${unlabelledIdx}" data-edit-only="" d="([^"]+)"`))[1];
    assert.notEqual(hitAfter, hitBefore, `${kind} moved node updates hit path d`);
    const routeAfter = movedSvg.match(new RegExp(`<path data-edge-id="[^"]*" data-edge-index="${unlabelledIdx}"[^>]* d="([^"]+)"`))[1];
    assert.equal(hitAfter, routeAfter, `${kind} moved hit path still matches re-routed path`);
    const emptyRectBefore = svg.match(new RegExp(`data-edge-index="${unlabelledIdx}" data-edge-empty=""[^>]*><rect data-edit-only="" x="([^"]+)" y="([^"]+)"`))[0];
    const emptyRectAfter = movedSvg.match(new RegExp(`data-edge-index="${unlabelledIdx}" data-edge-empty=""[^>]*><rect data-edit-only="" x="([^"]+)" y="([^"]+)"`))[0];
    assert.notEqual(emptyRectAfter, emptyRectBefore, `${kind} moved node updates empty-label rect position`);
  }

  const seqData = readJson('test/fixtures/diagrams/sequence/payment.json');
  const seqSvg = renderSequence(layoutSequence(seqData));
  assert.equal((seqSvg.match(/<path data-edit-only="" d="[^"]+" stroke="transparent" stroke-width="14" fill="none"\/>/g) || []).length, seqData.messages.length);
  assert.equal((seqSvg.match(/<rect data-message-box="" data-message-label=""/g) || []).length, seqData.messages.length);
});
