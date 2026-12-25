// Adapted from Archify 2.17 renderers/architecture/render-architecture.mjs (MIT).
// Keep its frame → routes → nodes → labels paint order, semantic sigils and rounded paths.
// ELK supplies measured geometry. PenEcho supplies the light palette and compact widget shell.
import { esc, renderSemanticSigil } from './vendor/archify/utils.mjs';
import { roundedPath } from './vendor/archify/geometry.mjs';
import { FONT } from '../editor/text.mjs';
import { themeId, themeOf, themeTone } from '../editor/theme.mjs';
import { applyPanelCopy, diagramCopy } from './i18n.mjs';
export const PALETTE = {
  blue:['#315eea','#f2f6ff'], teal:['#087f88','#effbfa'], orange:['#c65316','#fff7ed'],
  purple:['#7540d5','#f7f2ff'], green:['#17814a','#f0fbf4'], slate:['#5d6b80','#f7f9fc']
};
// `key` (a box's type or place) picks a colour for a box without a domain in a colourful theme.
export function tone(data, domain, key) {
  const domains = data.domains || [], i = domains.findIndex(d => d.id === domain);
  if(i<0)return themeTone(themeOf(data), key);
  return PALETTE[domains[i]?.color || Object.keys(PALETTE)[Math.max(0,i) % 6]] || themeOf(data).neutral;
}
export function edgeIndex(edge, fallback) {
  const match = /^(?:wf:edge:|e_)(\d+)$/.exec(edge?.id || '');
  return match ? Number(match[1]) : fallback;
}
export function emptyLabelGroup(edge, index) {
  let best = null;
  for (const points of edge.sections || []) {
    for (let i = 1; i < points.length; i++) {
      const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      if (!best || length > best.length) best = { length, x: (points[i][0] + points[i - 1][0]) / 2, y: (points[i][1] + points[i - 1][1]) / 2 };
    }
  }
  const x = (best ? best.x : 0) - 12, y = (best ? best.y : 0) - 10;
  return `<g data-edge-label="${edge.id}" data-edge-index="${index}" data-edge-empty="" data-edit-only=""><rect data-edit-only="" x="${x}" y="${y}" width="24" height="20" fill="transparent"/></g>`;
}
function lines(content, x, y, size, color, weight=400, anchor='middle') {
  return content.map((s,i) => `<text x="${x}" y="${y+i*(size===16?22:17)}" text-anchor="${anchor}" fill="${color}" font-size="${size}" font-weight="${weight}">${esc(s)}</text>`).join('');
}
export function renderSvg(layout, prefix='arch') {
  const {data,nodes,groups,edges,width,height} = layout;
  const theme = themeOf(data), id = themeId(data), marker = `${prefix}-arrow`;
  const frames = groups.map(g => {
    const [stroke,fill] = tone(data,g.domain);
    return `<g data-group-id="${esc(g.id)}"><rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="10" fill="${fill}" fill-opacity=".65" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="6 5"/>${lines(g.titleLines || [g.label],g.titleX ?? g.x+14,g.y+25,14,stroke,600,'start')}</g>`;
  }).join('');
  const routes = edges.map((e, pos) => {
    const idx = edgeIndex(e, pos);
    return e.sections.map(points => {
      const d = roundedPath(points,6);
      return `<path data-edge-hit="${idx}" data-edit-only="" d="${d}" stroke="transparent" stroke-width="14" fill="none"/><path data-edge-id="${e.id}" data-edge-index="${idx}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${d}" fill="none" stroke="${theme.line}" stroke-width="1.5" ${e.kind==='optional'?'stroke-dasharray="5 4"':''} marker-end="url(#${marker})" ${e.bidirectional?`marker-start="url(#${marker})"`:''}/>`;
    }).join('');
  }).join('');
  const boxes = nodes.map(n => {
    const [stroke,fill] = tone(data,n.domain,n.type);
    const block = n.titleLines.length*22+(n.subtitleLines.length?5+n.subtitleLines.length*17:0);
    const y = n.y+(n.height-block)/2+17;
    return `<g data-node-id="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}" style="cursor:pointer;color:${stroke}"><title>${esc(n.label)}</title><rect data-node-box="" x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="7" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>${renderSemanticSigil(n.type || 'backend',{x:n.x+6,y:n.y+5,size:10})}${n.moved?`<circle data-moved-mark="" cx="${n.x+n.width-10}" cy="${n.y+10}" r="2.5" fill="${stroke}" opacity=".6"/>`:''}${lines(n.titleLines,n.x+n.width/2,y,16,stroke,600)}${lines(n.subtitleLines,n.x+n.width/2,y+n.titleLines.length*22+2,12,theme.text)}</g>`;
  }).join('');
  const labels = edges.map((e, pos) => {
    const idx = edgeIndex(e, pos);
    if (!e.labels || !e.labels.length) return emptyLabelGroup(e, idx);
    return e.labels.map(l => `<g data-edge-label="${e.id}" data-edge-index="${idx}"><rect x="${l.x}" y="${l.y}" width="${l.width}" height="${l.height}" rx="3" fill="${theme.labelPaper}" fill-opacity=".97"/>${lines(l.lines,l.x+l.width/2,l.y+16,12,theme.text)}</g>`).join('');
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" data-theme="${id}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(data.title)}" style="font-family:${esc(FONT)};background:${theme.paper}"><style>.semantic-sigil{fill:none;stroke:currentColor;stroke-width:1.25;opacity:.55}.sigil-fill{fill:currentColor;stroke:none}[data-node-id]:focus{outline:none}[data-node-id]:focus [data-node-box],[data-node-id][data-selected] [data-node-box]{stroke-width:3}[data-edge-selected]{stroke:#315eea;stroke-width:3}</style><defs><marker id="${marker}" viewBox="0 0 10 8" markerWidth="8" markerHeight="7" refX="9" refY="4" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0 L10 4 L0 8 Z" fill="${theme.line}"/></marker></defs>${frames}${routes}${boxes}${labels}</svg>`;
}
export function renderContent(layout, prefix, copy=diagramCopy()) {
  return renderPanel(layout.data,renderSvg(layout,prefix),copy);
}
export function locateOptionsHtml(data, copy=diagramCopy()) {
  return `<option value="">${esc(copy.locateNodePlaceholder)}</option>${(data.nodes||data.participants).map(n=>`<option value="${esc(n.id)}">${esc(n.label)}</option>`).join('')}`;
}
export function renderPanel(data, svg, copy=diagramCopy()) {
  return `<header class="pa-header"><div><h1>${esc(data.title)}</h1>${data.description?`<p>${esc(data.description)}</p>`:''}</div><nav aria-label="${esc(copy.exportNav)}"><button data-export="svg">SVG</button><button data-export="png">PNG</button></nav></header><div class="pa-legend">${(data.domains || []).map(d=>`<span style="--tone:${tone(data,d.id)[0]}"><i></i>${esc(d.label)}</span>`).join('')}</div><nav class="pa-view-controls" aria-label="${esc(copy.viewNav)}" hidden><select aria-label="${esc(copy.locateNode)}">${locateOptionsHtml(data,copy)}</select><button data-view="fit">${esc(copy.overview)}</button><button data-view="actual">100%</button><button data-view="out" aria-label="${esc(copy.zoomOut)}">−</button><output aria-live="polite"></output><button data-view="in" aria-label="${esc(copy.zoomIn)}">+</button></nav><div class="pa-map" tabindex="0" aria-label="${esc(copy.mapHelp)}">${svg}</div><div class="pa-details">${(data.details || []).map(d=>`<section style="--tone:${tone(data,d.domain)[0]}"><h2>${esc(d.title)}</h2><ul>${d.items.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></section>`).join('')}</div>${(data.notes||[]).map(n=>`<p class="pa-note">${esc(n)}</p>`).join('')}<aside class="pa-popover" role="dialog" aria-label="${esc(copy.nodeDetails)}" hidden></aside><p class="pa-status" role="status"></p>`;
}
export { applyPanelCopy };
export const styles = `
:is([data-penecho-architecture],[data-penecho-sequence]){width:100%;min-width:0;max-width:100%;--pa-ink:#172638;box-sizing:border-box;font-family:${FONT};font-size:14px;line-height:1.55;color:var(--pa-ink);background:white;padding:24px;border:1px solid #dbe3ed;border-radius:12px;position:relative}
:is([data-penecho-architecture],[data-penecho-sequence]) *{box-sizing:border-box}:is([data-penecho-architecture],[data-penecho-sequence]) button{font:inherit;border:1px solid #d7e0ec;border-radius:5px;background:#fff;padding:5px 10px;cursor:pointer;color:#39516d}:is([data-penecho-architecture],[data-penecho-sequence]) button:focus-visible{outline:2px solid #315eea;outline-offset:2px}
.pa-header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:start;gap:18px;padding-bottom:16px;border-bottom:1px solid #dce3ec}.pa-header>div{flex:1 1 200px;min-width:0}.pa-header h1{margin:0;font-size:24px;line-height:1.3}.pa-header p{margin:6px 0 0;color:#65748a;font-size:14px}.pa-header nav{display:flex;gap:6px;flex:none}.pa-legend{display:flex;gap:18px;flex-wrap:wrap;margin:14px 0 6px;color:#526277;font-size:13px}.pa-legend span{display:flex;align-items:center;gap:6px}.pa-legend i{width:9px;height:9px;border:1.5px solid var(--tone);border-radius:2px}.pa-map{overflow:auto;margin:8px 0 20px}.pa-map>svg{display:block;width:min(100%,var(--pa-map-width,100%));height:auto;min-width:0;max-width:none;margin-inline:auto}.pa-view-controls{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px}.pa-view-controls[hidden]{display:none}.pa-view-controls select{font:inherit;color:#39516d;background:white;border:1px solid #d7e0ec;border-radius:5px;padding:5px;max-width:200px}.pa-view-controls output{min-width:40px;text-align:center;font-size:12px}.pa-view-controls button:disabled{opacity:.4;cursor:default}.pa-details{display:grid;grid-template-columns:repeat(auto-fit,minmax(max(min(235px,100%),calc((100% - 36px)/4)),1fr));gap:12px}.pa-details>section{border:1px solid #dde4ef;border-top:3px solid var(--tone);border-radius:7px;padding:13px 15px}.pa-details h2{font-size:15px;margin:0 0 8px;color:var(--tone)}.pa-details ul{margin:0;padding-left:18px}.pa-details li{margin:4px 0;overflow-wrap:anywhere;color:#526277;font-size:13px}.pa-note{background:#f7f9fc;border-radius:6px;padding:12px 14px;margin:14px 0 0;color:#5d6b80;font-size:13px;overflow-wrap:anywhere}.pa-popover{position:fixed;z-index:10000;max-height:70vh;overflow:auto;width:340px;max-width:calc(100vw - 24px);padding:18px;border:1.5px solid var(--tone,#315eea);border-radius:12px;background:white;box-shadow:0 12px 42px #17263830}.pa-popover h2{font-size:17px;margin:0 26px 6px 0}.pa-popover button{float:right}.pa-popover p,.pa-popover li{font-size:13px;overflow-wrap:anywhere}.pa-popover ul{padding-left:18px}.pa-status:empty{display:none}.pa-status{font-size:12px;color:#a14b19}
@media(max-width:560px){:is([data-penecho-architecture],[data-penecho-sequence]){padding:14px}.pa-header{gap:10px;padding-bottom:12px}.pa-header h1{font-size:18px}.pa-legend{gap:10px;margin:10px 0 6px;font-size:12px}.pa-view-controls select{flex:1 1 100%;max-width:100%;min-width:0}.pa-view-controls button{padding:5px 8px}}
`;
