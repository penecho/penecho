"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { layoutArchitecture, layoutCandidate, inspectGeometry } = require("../../packages/diagrams/architecture/layout.mjs");
const { layoutWorkflow } = require("../../packages/diagrams/workflow/layout.mjs");
const { layoutSequence } = require("../../packages/diagrams/sequence/layout.mjs");
const { normalizeRoutePoints, rectsOverlap, segmentIntersectsRect } = require("../../packages/diagrams/architecture/vendor/archify/geometry.mjs");
const { esc } = require("../../packages/diagrams/architecture/vendor/archify/utils.mjs");
const { wrap, FONT, measureFallback } = require("../../packages/diagrams/editor/text.mjs");
const engines = {
  architecture:require("../../packages/diagrams/architecture/render.mjs"),
  workflow:require("../../packages/diagrams/workflow/render.mjs"),
  sequence:require("../../packages/diagrams/sequence/render.mjs")
};
let pool;
const memory = new Map();
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// A decision is drawn as the flowchart diamond whenever its question is short enough
// to sit inside one the size of a step. A longer question would need a diamond about
// 300 px each way, so it becomes a hexagon instead; hexagon() repaints its outline.
function compactDecision(node) {
  const n = node.data;
  n.subtitleLines = wrap(n.subtitle,164,12,measureFallback);
  const one = wrap(n.label,150,16,measureFallback), two = one.length>1 ? wrap(n.label,118,16,measureFallback) : one;
  n.diamond = !n.subtitleLines.length && two.length<=2;
  n.titleLines = n.diamond ? two : wrap(n.label,164,16,measureFallback);
  const block = n.titleLines.length*22+(n.subtitleLines.length ? 5+n.subtitleLines.length*17 : 0);
  node.width = 212;
  node.height = n.diamond ? 100 : Math.max(64,block+28);
}
function hexagon(svg,layout) {
  for (const n of layout.nodes || []) {
    if (n.type!=="decision" || !n.titleLines || n.diamond) continue;
    const i = Math.min(18,n.height/2), cy = n.y+n.height/2, r = n.x+n.width, b = n.y+n.height;
    const points = `${n.x+i},${n.y} ${r-i},${n.y} ${r},${cy} ${r-i},${b} ${n.x+i},${b} ${n.x},${cy}`;
    svg = svg.replace(new RegExp(`(<g data-node-id="${n.id.replace(/[^\w-]/g,"\\$&")}"[^>]*>(?:<title>[^<]*</title>)?<polygon points=")[^"]*"`),
      (_,head)=>head+points+'"');
  }
  return svg;
}
// Routes are planned against a decision's box, but a diamond only meets its box at
// the four corners. Carry each end straight on until it meets the outline.
function seatDiamonds(layout) {
  const boxes = new Map((layout.nodes || []).filter(n=>n.diamond).map(n=>[n.id,n]));
  if (!boxes.size) return;
  const seat = (point,box) => {
    const side = box && boxSide(point,box);
    if (!side) return;
    if (side==="N" || side==="S") {
      const depth = Math.abs(point[0]-(box.x+box.width/2))/(box.width/2)*(box.height/2);
      point[1] += side==="N" ? depth : -depth;
    } else {
      const depth = Math.abs(point[1]-(box.y+box.height/2))/(box.height/2)*(box.width/2);
      point[0] += side==="W" ? depth : -depth;
    }
  };
  for (const e of layout.edges) {
    seat(e.sections[0]?.[0],boxes.get(e.from));
    seat(e.sections.at(-1)?.at(-1),boxes.get(e.to));
  }
}
// Only mutate the disposable graph created by the engine. Both engines keep
// edges on the root, including edges between nested compound nodes.
function spreadPorts(graph, retry, bindings, inset=true) {
  const ports = new Map();
  function visit(group) {
    Object.assign(group.layoutOptions,{
      "elk.layered.mergeEdges":"false", "elk.spacing.portPort":"12",
      "elk.spacing.edgeEdge":retry?"24":"16", "elk.layered.spacing.edgeEdgeBetweenLayers":retry?"24":"16",
      ...(retry ? {"elk.layered.spacing.nodeNodeBetweenLayers":"44"} : {})
    });
    for (const node of group.children) {
      if (node.children) { visit(node); continue; }
      for (const p of node.ports) ports.set(p.id,{node,side:p.layoutOptions["elk.port.side"]});
      node.ports = [];
      node.layoutOptions["elk.portConstraints"] = "FIXED_SIDE";
      if (inset && bindings[node.data.id]?.drillPageId) node.height += 36;
      if (node.id.startsWith("wf:node:") && node.data.type==="decision") compactDecision(node);
    }
  }
  visit(graph);
  graph.edges.forEach((edge,i)=>{
    for (const field of ["sources","targets"]) {
      const port = edge[field][0], {node,side} = ports.get(port);
      const id = port+"_"+i;
      node.ports.push({id,width:0,height:0,layoutOptions:{"elk.port.side":side}});
      edge[field] = [id];
    }
  });
  return graph;
}

function messageLabels(message) {
  if (!message.titleLines) return [];
  const x = message.labelX-4, width = message.labelWidth+8;
  const labels = [{x,width,y:message.labelY-2,height:message.titleLines.length*18+3}];
  if (message.noteLines?.length) labels.push({x,width,y:message.noteY-2,height:message.noteLines.length*17+6});
  return labels;
}
function inspectCodeMapLayout(layout) {
  const nodes = layout.nodes || layout.participants || [];
  const edges = (layout.edges || layout.messages || []).map((e,i)=>({
    ...e,id:e.id ?? e.key ?? String(i),labels:e.labels || messageLabels(e),
    sections:(e.sections || [e.points]).map(normalizeRoutePoints).filter(p=>p.length>1)
  }));
  const issues = inspectGeometry({nodes,groups:layout.groups || [],edges});
  const segments = [], sharedSegments = [];
  for (const edge of edges) for (const points of edge.sections) {
    for (let i=1;i<points.length;i++) {
      const a = points[i-1], b = points[i], axis = Math.abs(a[0]-b[0])<0.01 ? 1 : 0;
      const at = a[1-axis], start = Math.min(a[axis],b[axis]), end = Math.max(a[axis],b[axis]);
      for (const s of segments) {
        if (s.edge===edge || s.axis!==axis || Math.abs(s.at-at)>.5) continue;
        const length = Math.min(s.end,end)-Math.max(s.start,start);
        if (length>1) sharedSegments.push({edges:[s.edge.id,edge.id],axis:axis?"vertical":"horizontal",at,length});
      }
      segments.push({edge,axis,at,start,end});
    }
  }
  return {issues,sharedSegments};
}
const clean = result => !result.issues.length && !result.sharedSegments.length;

async function graphLayout(data,type,direction,width,bindings) {
  pool ||= new (require("elkjs/lib/elk.bundled.js"))();
  const input = {...data,direction};
  let result;
  for (const retry of [false,true]) {
    const elk = {layout:graph=>pool.layout(spreadPorts(graph,retry,bindings,type==="architecture"))};
    const layout = type==="workflow" ? await layoutWorkflow(input,elk,undefined,{width})
      : retry ? await layoutCandidate(input,elk,undefined,{direction,forwardConstraints:true})
      : await layoutArchitecture(input,elk,undefined,{width});
    for (const e of layout.edges) {
      const index = Number(e.id.match(/\d+$/)[0]);
      e.id = data.edges[index].id || "e_"+index;
    }
    // The architecture engine can select a compact DOWN fallback for a
    // constrained RIGHT request. Retry in the requested direction instead.
    if (!retry && layout.mode!==direction.toLowerCase() && layout.mode!=="wrapped") continue;
    result = {layout,...inspectCodeMapLayout(layout)};
    if (clean(result)) break;
  }
  return result;
}

// Every route must start on its source box and end on its target box. A wrapped
// layout can otherwise leave an arrow ending in empty space between rows.
function touches(layout) {
  const boxes = new Map(layout.nodes.map(n=>[n.id,n]));
  const near = (point,box) => box && point && point[0]>=box.x-3 && point[0]<=box.x+box.width+3 &&
    point[1]>=box.y-3 && point[1]<=box.y+box.height+3;
  return layout.edges.every(e=>{
    const first = e.sections[0]?.[0], last = e.sections.at(-1)?.at(-1);
    return near(first,boxes.get(e.from)) && near(last,boxes.get(e.to));
  });
}
// A long, mostly straight flow drawn in one column or row is far larger than any
// screen. Wrap it into rows read left to right, like lines of text. Flows with
// several branches or retries route poorly when wrapped, so they keep one axis.
async function wrappedFlow(data,width,height,bindings) {
  if (data.groups?.length || data.edges.some(e=>e.kind==="loop")) return null;
  const out = new Map();
  for (const e of data.edges) out.set(e.from,(out.get(e.from) || 0)+1);
  if ([...out.values()].filter(n=>n>1).length>1 || data.nodes.length<6) return null;
  let best = null;
  for (const ratio of [Math.max(1,Math.min(2.2,width/height)),1.4]) {
    const elk = {layout:graph=>{
      spreadPorts(graph,true,bindings,false);
      Object.assign(graph.layoutOptions,{"elk.layered.wrapping.strategy":"MULTI_EDGE","elk.aspectRatio":String(ratio)});
      return pool.layout(graph);
    }};
    const layout = await layoutWorkflow({...data,direction:"RIGHT"},elk,undefined,{});
    for (const e of layout.edges) {
      const index = Number(e.id.match(/\d+$/)[0]);
      e.id = data.edges[index].id || "e_"+index;
    }
    const result = {layout,...inspectCodeMapLayout(layout)};
    if (!clean(result) || !touches(layout)) continue;
    if (!best || layout.width*layout.height<best.layout.width*best.layout.height) best = result;
  }
  if (best) best.layout.mode = "wrapped";
  return best;
}

function workflowRanks(data) {
  const incoming = new Map(data.nodes.map(n => [n.id, []]));
  for (const e of data.edges) if (e.kind !== "loop") incoming.get(e.to)?.push(e.from);
  const memo = new Map(), visiting = new Set();
  function rank(id) {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const r = Math.max(0, ...(incoming.get(id) || []).map(u => rank(u) + 1));
    visiting.delete(id);
    memo.set(id, r);
    return r;
  }
  for (const n of data.nodes) rank(n.id);
  return memo;
}

// Reflow a long workflow (including branching and looping flows) into compact
// horizontal sections stacked vertically, routing cross-section edges through
// dedicated orthogonal gutters and side corridors.
async function sectionedFlow(data, bindings) {
  if (data.groups?.length || data.nodes.length < 7) return null;
  const ranks = workflowRanks(data);
  const maxRank = Math.max(0, ...ranks.values());
  if (maxRank < 4) return null;
  const origTypes = new Map(data.nodes.map(n => [n.id, n.type]));
  const results = [];

  for (const numBands of [2, 3]) {
    if (maxRank < numBands * 2) continue;
    const bandOf = new Map();
    for (const n of data.nodes) {
      bandOf.set(n.id, Math.min(numBands - 1, Math.floor((ranks.get(n.id) * numBands) / (maxRank + 1))));
    }
    const bandLayouts = [];
    let failed = false;
    for (let b = 0; b < numBands; b++) {
      const rawNodes = data.nodes.filter(n => bandOf.get(n.id) === b);
      if (!rawNodes.length) { failed = true; break; }
      const idSet = new Set(rawNodes.map(n => n.id));
      const edges = data.edges.filter(e => idSet.has(e.from) && idSet.has(e.to));
      const outCount = new Map();
      for (const e of edges) outCount.set(e.from, (outCount.get(e.from) || 0) + 1);
      // validateWorkflow requires decisions to have >= 2 outgoing edges within the sub-graph.
      const nodes = rawNodes.map(n => n.type === "decision" && (outCount.get(n.id) || 0) < 2 ? { ...n, type: "process" } : n);
      const elk = { layout: graph => {
        spreadPorts(graph, true, bindings, false);
        for (const node of graph.children) {
          if (node.id.startsWith("wf:node:") && origTypes.get(node.data.id) === "decision") {
            node.data.type = "decision";
            compactDecision(node);
          }
        }
        return pool.layout(graph);
      }};
      const layout = await layoutWorkflow({ ...data, direction: "RIGHT", nodes, edges }, elk, undefined, {});
      for (const n of layout.nodes) n.type = origTypes.get(n.id) || n.type;
      for (const e of layout.edges) {
        const index = Number(e.id.match(/\d+$/)[0]);
        e.id = edges[index].id || `b${b}_e${index}`;
      }
      if (!clean(inspectCodeMapLayout(layout))) { failed = true; break; }
      bandLayouts.push(layout);
    }
    if (failed) continue;

    const cross = data.edges.map((e, i) => ({ ...e, _origIdx: i, bFrom: bandOf.get(e.from), bTo: bandOf.get(e.to) }))
      .filter(e => e.bFrom !== e.bTo);

    // Pre-plan band-local vertical exits so every gutter reserves exact space.
    const bandNodeMap = bandLayouts.map(l => new Map(l.nodes.map(n => [n.id, n])));
    const bandLabels = bandLayouts.map(l => l.edges.flatMap(e => e.labels));
    const localClear = (b, box, side, cx) => {
      const y1 = side === "south" ? box.y + box.height : 0;
      const y2 = side === "south" ? bandLayouts[b].height : box.y;
      if (bandLayouts[b].nodes.some(n => n.id !== box.id && cx >= n.x - 6 && cx <= n.x + n.width + 6 && y2 >= n.y - 6 && y1 <= n.y + n.height + 6)) return false;
      if (bandLabels[b].some(l => cx >= l.x - 4 && cx <= l.x + l.width + 4 && y2 >= l.y - 4 && y1 <= l.y + l.height + 4)) return false;
      return true;
    };
    const usedLocalX = Array.from({ length: numBands }, () => []);
    const pickLocalX = (b, box, side) => {
      const cands = [];
      for (let off = 0; off <= box.width / 2 - 14; off += 12) {
        cands.push(Math.round(box.x + box.width / 2 + off));
        if (off > 0) cands.push(Math.round(box.x + box.width / 2 - off));
      }
      for (const cx of cands) {
        if (usedLocalX[b].some(ux => Math.abs(ux - cx) < 10)) continue;
        if (localClear(b, box, side, cx)) {
          usedLocalX[b].push(cx);
          return cx;
        }
      }
      return null;
    };

    const gutterCounts = Array(numBands + 1).fill(0);
    const plan = [];
    let leftCount = 0;
    for (const e of cross) {
      const fBox = bandNodeMap[e.bFrom].get(e.from);
      const tBox = bandNodeMap[e.bTo].get(e.to);
      let entry = null;
      if (Math.abs(e.bFrom - e.bTo) === 1) {
        const g = Math.min(e.bFrom, e.bTo) + 1;
        const fSide = e.bFrom < e.bTo ? "south" : "north";
        const tSide = e.bFrom < e.bTo ? "north" : "south";
        const fx = pickLocalX(e.bFrom, fBox, fSide);
        const tx = fx != null ? pickLocalX(e.bTo, tBox, tSide) : null;
        if (fx != null && tx != null) {
          gutterCounts[g]++;
          entry = { e, direct: true, g, fx, fSide, tx, tSide };
        }
      }
      if (!entry) {
        const pickAny = (b, box) => {
          for (const side of ["south", "north"]) {
            const x = pickLocalX(b, box, side);
            if (x != null) return { x, side, g: side === "south" ? b + 1 : b };
          }
          return null;
        };
        const fEnd = pickAny(e.bFrom, fBox);
        const tEnd = fEnd ? pickAny(e.bTo, tBox) : null;
        if (!fEnd || !tEnd) { failed = true; break; }
        gutterCounts[fEnd.g]++;
        gutterCounts[tEnd.g]++;
        const useLeft = e.bFrom > e.bTo;
        if (useLeft) leftCount++;
        entry = { e, direct: false, fEnd, tEnd, useLeft };
      }
      plan.push(entry);
    }
    if (failed) continue;

    const LANE_STEP = 48;
    const maxBandW = Math.max(...bandLayouts.map(l => l.width));
    const leftMargin = 28 + leftCount * 24;
    const topMargin = 32 + gutterCounts[0] * LANE_STEP;
    const bandBounds = [];
    let y = topMargin;
    for (let b = 0; b < numBands; b++) {
      bandBounds.push({ top: y, bottom: y + bandLayouts[b].height, dx: leftMargin });
      y += bandLayouts[b].height;
      if (b < numBands - 1) y += Math.max(54, 36 + gutterCounts[b + 1] * LANE_STEP + 16);
    }
    const bottomStart = y;

    const allNodes = [], allEdges = [], nodeMap = new Map();
    for (let b = 0; b < numBands; b++) {
      const { dx, top: dy } = bandBounds[b];
      for (const n of bandLayouts[b].nodes) {
        const shifted = { ...n, x: n.x + dx, y: n.y + dy };
        allNodes.push(shifted);
        nodeMap.set(shifted.id, shifted);
      }
      for (const e of bandLayouts[b].edges) {
        allEdges.push({
          ...e,
          sections: e.sections.map(pts => pts.map(([px, py]) => [px + dx, py + dy])),
          labels: e.labels.map(l => ({ ...l, x: l.x + dx, y: l.y + dy }))
        });
      }
    }

    const gutterNextY = [];
    gutterNextY[0] = topMargin - 20;
    for (let g = 1; g < numBands; g++) gutterNextY[g] = bandBounds[g - 1].bottom + 38;
    gutterNextY[numBands] = bottomStart + 38;
    const allocGutterY = g => {
      const val = gutterNextY[g];
      gutterNextY[g] += g === 0 ? -LANE_STEP : LANE_STEP;
      return val;
    };
    let rightCorridor = leftMargin + maxBandW + 24;
    let leftCorridor = leftMargin - 24;

    const crossBuilt = [];
    for (const item of plan) {
      const { e } = item;
      const from = nodeMap.get(e.from), to = nodeMap.get(e.to);
      let pts, labelSeg = null;
      if (item.direct) {
        const yLane = allocGutterY(item.g);
        const fx = leftMargin + item.fx, tx = leftMargin + item.tx;
        const fy = item.fSide === "south" ? from.y + from.height : from.y;
        const ty = item.tSide === "south" ? to.y + to.height : to.y;
        pts = fx === tx ? [[fx, fy], [tx, ty]] : [[fx, fy], [fx, yLane], [tx, yLane], [tx, ty]];
        if (fx !== tx) labelSeg = [Math.min(fx, tx), Math.max(fx, tx), yLane];
      } else {
        const cx = item.useLeft ? leftCorridor : rightCorridor;
        if (item.useLeft) leftCorridor -= 24; else rightCorridor += 24;
        const fx = leftMargin + item.fEnd.x, tx = leftMargin + item.tEnd.x;
        const fy = item.fEnd.side === "south" ? from.y + from.height : from.y;
        const ty = item.tEnd.side === "south" ? to.y + to.height : to.y;
        const fyLane = allocGutterY(item.fEnd.g);
        const tyLane = allocGutterY(item.tEnd.g);
        pts = [[fx, fy], [fx, fyLane], [cx, fyLane], [cx, tyLane], [tx, tyLane], [tx, ty]];
        const d1 = Math.abs(cx - fx), d2 = Math.abs(cx - tx);
        labelSeg = d1 >= d2 ? [Math.min(fx, cx), Math.max(fx, cx), fyLane] : [Math.min(tx, cx), Math.max(tx, cx), tyLane];
      }
      crossBuilt.push({ e, pts, labelSeg });
    }

    const allVerts = crossBuilt.flatMap(({ e, pts }) => {
      const segs = [];
      for (let i = 1; i < pts.length; i++) {
        if (Math.abs(pts[i - 1][0] - pts[i][0]) < 0.01) {
          segs.push({ id: e._origIdx, x: pts[i][0], y1: Math.min(pts[i - 1][1], pts[i][1]), y2: Math.max(pts[i - 1][1], pts[i][1]) });
        }
      }
      return segs;
    });
    const placedLabels = allEdges.flatMap(e => e.labels);
    for (const { e, pts, labelSeg } of crossBuilt) {
      const lines = wrap(e.label, 140, 12, measureFallback);
      const labels = [];
      if (lines.length && labelSeg) {
        const [x1, x2, yL] = labelSeg;
        const lw = Math.ceil(Math.max(...lines.map(t => measureFallback(t, 12)))) + 14;
        const lh = lines.length * 17 + 6;
        const ly = yL - lh - 4;
        let gaps = [[x1 + 6, x2 - 6]];
        for (const v of allVerts) {
          if (v.id === e._origIdx) continue;
          if (v.y1 <= ly + lh + 4 && v.y2 >= ly - 4) {
            gaps = gaps.flatMap(([a, b]) => v.x + 8 <= a || v.x - 8 >= b ? [[a, b]] : [[a, Math.max(a, v.x - 8)], [Math.min(b, v.x + 8), b]]);
          }
        }
        for (const pl of placedLabels) {
          if (pl.y <= ly + lh + 4 && pl.y + pl.height >= ly - 4) {
            gaps = gaps.flatMap(([a, b]) => pl.x + pl.width + 6 <= a || pl.x - 6 >= b ? [[a, b]] : [[a, Math.max(a, pl.x - 6)], [Math.min(b, pl.x + pl.width + 6), b]]);
          }
        }
        gaps.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
        const bestGap = gaps[0];
        const cx = bestGap && (bestGap[1] - bestGap[0]) >= lw ? (bestGap[0] + bestGap[1]) / 2 : (x1 + x2) / 2;
        const lbl = { x: cx - lw / 2, y: ly, width: lw, height: lh, lines };
        labels.push(lbl);
        placedLabels.push(lbl);
      }
      allEdges.push({ ...e, id: e.id || "e_" + e._origIdx, sections: [pts], labels });
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of allNodes) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height); }
    for (const e of allEdges) {
      for (const s of e.sections) for (const [px, py] of s) { minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py); }
      for (const l of e.labels) { minX = Math.min(minX, l.x); minY = Math.min(minY, l.y); maxX = Math.max(maxX, l.x + l.width); maxY = Math.max(maxY, l.y + l.height); }
    }
    const shiftX = 24 - minX, shiftY = 24 - minY;
    for (const n of allNodes) { n.x += shiftX; n.y += shiftY; }
    for (const e of allEdges) {
      e.sections = e.sections.map(s => s.map(([px, py]) => [px + shiftX, py + shiftY]));
      e.labels = e.labels.map(l => ({ ...l, x: l.x + shiftX, y: l.y + shiftY }));
    }
    const layout = { data, nodes: allNodes, groups: [], edges: allEdges, width: Math.ceil(maxX + shiftX + 24), height: Math.ceil(maxY + shiftY + 24), mode: "wrapped" };
    const result = { layout, ...inspectCodeMapLayout(layout) };
    if (clean(result) && touches(layout)) results.push(result);
  }
  return results;
}

// Simplify unnecessary orthogonal bends ELK produces when ports stay on fixed flow sides.
// Tries 0-bend straight lines, 1-bend L-turns, 2-bend Z/U routes, and polyline shortcuts,
// while placing every edge label beside its route so labels stay clear without a white box.
function routeSegments(points) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], vert = Math.abs(a[0] - b[0]) < 0.01;
    out.push({
      start: a, end: b, axis: vert ? 1 : 0, at: vert ? a[0] : a[1],
      min: vert ? Math.min(a[1], b[1]) : Math.min(a[0], b[0]),
      max: vert ? Math.max(a[1], b[1]) : Math.max(a[0], b[0]),
      len: Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
    });
  }
  return out;
}
function boxSide(pt, box) {
  const [x, y] = pt, eps = 2.5;
  if (Math.abs(y - box.y) <= eps && x >= box.x - eps && x <= box.x + box.width + eps) return "N";
  if (Math.abs(y - (box.y + box.height)) <= eps && x >= box.x - eps && x <= box.x + box.width + eps) return "S";
  if (Math.abs(x - box.x) <= eps && y >= box.y - eps && y <= box.y + box.height + eps) return "W";
  if (Math.abs(x - (box.x + box.width)) <= eps && y >= box.y - eps && y <= box.y + box.height + eps) return "E";
  return null;
}
function leavesBoxOutward(p0, p1, box) {
  const side = boxSide(p0, box);
  if (side === "N") return p1[1] < p0[1] - 0.5 && Math.abs(p1[0] - p0[0]) < 0.01;
  if (side === "S") return p1[1] > p0[1] + 0.5 && Math.abs(p1[0] - p0[0]) < 0.01;
  if (side === "W") return p1[0] < p0[0] - 0.5 && Math.abs(p1[1] - p0[1]) < 0.01;
  if (side === "E") return p1[0] > p0[0] + 0.5 && Math.abs(p1[1] - p0[1]) < 0.01;
  return false;
}
function facePortRange(box, side, hasBadge) {
  if (box.diamond && (side === "N" || side === "S")) return [box.x + box.width / 2, box.x + box.width / 2];
  if (box.type === "decision") {
    if (side === "W" || side === "E") return [box.y + box.height / 2, box.y + box.height / 2];
    const inset = Math.min(18, box.height / 2) + 8;
    return [box.x + inset, box.x + box.width - inset];
  }
  if (box.type === "start" || box.type === "end") {
    if (side === "W" || side === "E") return [box.y + box.height / 2, box.y + box.height / 2];
    const inset = Math.min(box.height / 2, box.width / 4) + 6;
    return [box.x + inset, box.x + box.width - inset];
  }
  if (side === "N" || side === "S") {
    const pad = Math.min(20, Math.floor(box.width * 0.14));
    return [box.x + pad, box.x + box.width - pad];
  }
  const topPad = side === "E" && hasBadge ? 34 : 18;
  const lo = Math.min(box.y + topPad, box.y + box.height / 2);
  return [lo, Math.max(lo, box.y + box.height - 16)];
}
function sampleSpan(lo, hi, preferred = [], step = 14) {
  if (hi < lo) return [];
  if (hi - lo < 1) return [Math.round(lo)];
  const mid = (lo + hi) / 2, vals = [];
  const add = v => {
    const r = Math.round(v);
    if (r >= lo && r <= hi && !vals.some(u => Math.abs(u - r) < 4)) vals.push(r);
  };
  add(mid);
  for (const p of preferred) add(p);
  for (let off = step; off <= (hi - lo) / 2 + step; off += step) { add(mid + off); add(mid - off); }
  add(lo); add(hi);
  return vals;
}
function crossesGroupEdge(rect, groups) {
  const rx2 = rect.x + rect.width, ry2 = rect.y + rect.height;
  for (const g of groups) {
    const gx2 = g.x + g.width, gy2 = g.y + g.height;
    if (rx2 <= g.x || rect.x >= gx2 || ry2 <= g.y || rect.y >= gy2) continue;
    if (rect.x < g.x + 2 || rx2 > gx2 - 2 || rect.y < g.y + 2 || ry2 > gy2 - 2) return true;
  }
  return false;
}
function placeRouteLabel(orig, pts, nodes, groups, titleRects, allSegs, otherLabels, width, height) {
  const lw = orig.width, lh = orig.height, segs = routeSegments(pts);
  function clear(rect, pad) {
    if (rect.x < 4 || rect.y < 4 || rect.x + rect.width > width - 4 || rect.y + rect.height > height - 4) return false;
    for (const n of nodes) if (rectsOverlap(rect, n, pad)) return false;
    for (const t of titleRects) if (rectsOverlap(rect, t, pad)) return false;
    for (const ol of otherLabels) if (rectsOverlap(rect, ol, pad)) return false;
    for (const s of allSegs) if (segmentIntersectsRect({ start: s.start, end: s.end }, rect, pad)) return false;
    return true;
  }
  const ranked = segs.filter(s => s.len >= 20).sort((a, b) => b.len - a.len);
  const fracs = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88];
  for (const pad of [4, 2.5]) {
    let best = null;
    const gap = pad + 3;
    for (const s of ranked) {
      for (const f of fracs) {
        const pos = s.min + (s.max - s.min) * f;
        const cands = s.axis === 1
          ? [{ x: s.at + gap, y: pos - lh / 2, width: lw, height: lh, lines: orig.lines },
             { x: s.at - gap - lw, y: pos - lh / 2, width: lw, height: lh, lines: orig.lines }]
          : [{ x: pos - lw / 2, y: s.at - gap - lh, width: lw, height: lh, lines: orig.lines },
             { x: pos - lw / 2, y: s.at + gap, width: lw, height: lh, lines: orig.lines }];
        for (const c of cands) {
          if (!clear(c, pad)) continue;
          const distOrig = Math.hypot((c.x + lw / 2) - (orig.x + orig.width / 2), (c.y + lh / 2) - (orig.y + orig.height / 2));
          const borderPenalty = crossesGroupEdge(c, groups) ? 200 : 0;
          const score = borderPenalty + Math.abs(f - 0.5) * 40 - s.len * 0.05 + distOrig * 0.008;
          if (!best || score < best.score) best = { rect: c, score };
        }
      }
      if (best && best.score < 50) break;
    }
    if (best) return best.rect;
  }
  return null;
}
function countEdgeCrossings(segs, otherSegs) {
  let c = 0;
  for (const s of segs) for (const os of otherSegs) {
    if (os.axis !== s.axis && s.at > os.min + 1 && s.at < os.max - 1 && os.at > s.min + 1 && os.at < s.max - 1) c++;
  }
  return c;
}
function simplifyRoutes(layout, bindings = {}) {
  const { nodes = [], groups = [], edges = [], width, height } = layout;
  if (!nodes.length || !edges.length) return;
  const snapshot = edges.map(e => ({
    sections: e.sections.map(s => s.map(p => [...p])),
    labels: e.labels.map(l => ({ ...l }))
  }));
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const titleRects = groups.map(g => g.titleRect).filter(Boolean);
  const edgeOrder = () => edges.map((e, i) => {
    const a = nodeMap.get(e.from), b = nodeMap.get(e.to);
    const dist = a && b ? Math.hypot((a.x + a.width / 2) - (b.x + b.width / 2), (a.y + a.height / 2) - (b.y + b.height / 2)) : 9999;
    return { e, i, dist };
  }).sort((x, y) => x.dist - y.dist);

  for (let pass = 0; pass < 3; pass++) {
    const allowDisplace = pass >= 1;
    let changed = false;
    for (const { e, i } of edgeOrder()) {
      if (!e.sections || e.sections.length !== 1 || e.from === e.to) continue;
      const from = nodeMap.get(e.from), to = nodeMap.get(e.to);
      if (!from || !to) continue;
      const oldPts = normalizeRoutePoints(e.sections[0]);
      const oldSegs = routeSegments(oldPts);
      const oldBends = Math.max(0, oldPts.length - 2);
      const otherEdges = edges.map((oe, j) => ({ oe, j })).filter(x => x.j !== i);
      const otherSegs = otherEdges.flatMap(x => x.oe.sections.flatMap(routeSegments));
      const oldCross = countEdgeCrossings(oldSegs, otherSegs);
      const oldLen = oldSegs.reduce((s, x) => s + x.len, 0);
      if (oldBends === 0 && oldCross === 0) continue;

      const otherPorts = [];
      for (const { oe } of otherEdges) {
        const s = oe.sections[0];
        if (!s || s.length < 2) continue;
        if (oe.from === e.from || oe.to === e.from) {
          const pt = oe.from === e.from ? s[0] : s[s.length - 1];
          otherPorts.push({ box: e.from, side: boxSide(pt, from), pt });
        }
        if (oe.from === e.to || oe.to === e.to) {
          const pt = oe.from === e.to ? s[0] : s[s.length - 1];
          otherPorts.push({ box: e.to, side: boxSide(pt, to), pt });
        }
      }
      const fromBadge = Boolean(bindings[e.from]?.drillPageId);
      const toBadge = Boolean(bindings[e.to]?.drillPageId);

      function validateRoute(rawPts) {
        const pts = normalizeRoutePoints(rawPts);
        if (pts.length < 2) return null;
        if (!leavesBoxOutward(pts[0], pts[1], from) || !leavesBoxOutward(pts[pts.length - 1], pts[pts.length - 2], to)) return null;
        const sFrom = boxSide(pts[0], from), sTo = boxSide(pts[pts.length - 1], to);
        for (const op of otherPorts) {
          if (op.box === e.from && op.side === sFrom) {
            const d = (sFrom === "N" || sFrom === "S") ? Math.abs(op.pt[0] - pts[0][0]) : Math.abs(op.pt[1] - pts[0][1]);
            if (d < 13) return null;
          }
          if (op.box === e.to && op.side === sTo) {
            const d = (sTo === "N" || sTo === "S") ? Math.abs(op.pt[0] - pts[pts.length - 1][0]) : Math.abs(op.pt[1] - pts[pts.length - 1][1]);
            if (d < 13) return null;
          }
        }
        const segs = routeSegments(pts);
        for (const s of segs) if (s.len < 10) return null;
        let crossings = 0, totalLen = 0;
        const hitLabelEdgeIndices = new Set();
        for (let k = 0; k < segs.length; k++) {
          const s = segs[k];
          totalLen += s.len;
          if (s.start[0] < 8 || s.end[0] < 8 || s.start[1] < 8 || s.end[1] < 8 ||
              s.start[0] > width - 8 || s.end[0] > width - 8 || s.start[1] > height - 8 || s.end[1] > height - 8) return null;
          for (const n of nodes) {
            const isEnd = (n.id === e.from && k === 0) || (n.id === e.to && k === segs.length - 1);
            if (!isEnd && segmentIntersectsRect({ start: s.start, end: s.end }, n, 10)) return null;
          }
          for (const tr of titleRects) if (segmentIntersectsRect({ start: s.start, end: s.end }, tr, 4)) return null;
          for (const os of otherSegs) {
            if (os.axis === s.axis) {
              if (Math.abs(os.at - s.at) < 11 && Math.min(os.max, s.max) - Math.max(os.min, s.min) > -6) return null;
            } else if (s.at > os.min + 1 && s.at < os.max - 1 && os.at > s.min + 1 && os.at < s.max - 1) {
              crossings++;
            }
          }
          for (const { oe, j } of otherEdges) {
            for (const ol of oe.labels) {
              if (segmentIntersectsRect({ start: s.start, end: s.end }, ol, 4)) {
                if (!allowDisplace) return null;
                hitLabelEdgeIndices.add(j);
              }
            }
          }
        }
        if (hitLabelEdgeIndices.size > 2) return null;
        const allSegs = [...otherSegs, ...segs];
        const placed = otherEdges.filter(x => !hitLabelEdgeIndices.has(x.j)).flatMap(x => x.oe.labels);
        let ownLabels = [];
        if (e.labels?.length) {
          const rect = placeRouteLabel(e.labels[0], pts, nodes, groups, titleRects, allSegs, placed, width, height);
          if (!rect) return null;
          ownLabels = [rect];
          placed.push(rect);
        }
        const displaced = new Map();
        for (const j of hitLabelEdgeIndices) {
          const oe = edges[j];
          const rect = placeRouteLabel(oe.labels[0], oe.sections[0], nodes, groups, titleRects, allSegs, placed, width, height);
          if (!rect) return null;
          displaced.set(j, [rect]);
          placed.push(rect);
        }
        const fMid = (sFrom === "N" || sFrom === "S") ? from.x + from.width / 2 : from.y + from.height / 2;
        const tMid = (sTo === "N" || sTo === "S") ? to.x + to.width / 2 : to.y + to.height / 2;
        const fPos = (sFrom === "N" || sFrom === "S") ? pts[0][0] : pts[0][1];
        const tPos = (sTo === "N" || sTo === "S") ? pts[pts.length - 1][0] : pts[pts.length - 1][1];
        return { pts, labels: ownLabels, displaced, bends: pts.length - 2, crossings, totalLen, offCenter: Math.abs(fPos - fMid) + Math.abs(tPos - tMid) };
      }

      const oldScore = oldBends * 10000 + oldCross * 500 + oldLen;
      let best = null;
      const consider = raw => {
        const cand = validateRoute(raw);
        if (!cand || cand.bends > oldBends) return;
        if (cand.bends === oldBends && cand.crossings >= oldCross && cand.totalLen >= oldLen - 30) return;
        const score = cand.bends * 10000 + cand.crossings * 500 + cand.totalLen + cand.offCenter * 0.2;
        if (cand.bends === oldBends && score >= oldScore - 10) return;
        if (!best || score < best.score) best = { ...cand, score };
      };

      // Class 0: 0-bend straight line
      if (from.y + from.height + 10 <= to.y || to.y + to.height + 10 <= from.y) {
        const [fLo, fHi] = facePortRange(from, from.y < to.y ? "S" : "N", fromBadge);
        const [tLo, tHi] = facePortRange(to, from.y < to.y ? "N" : "S", toBadge);
        const fy = from.y < to.y ? from.y + from.height : from.y, ty = from.y < to.y ? to.y : to.y + to.height;
        for (const x of sampleSpan(Math.max(fLo, tLo), Math.min(fHi, tHi), [oldPts[0][0], oldPts[oldPts.length - 1][0]])) consider([[x, fy], [x, ty]]);
      }
      if (from.x + from.width + 10 <= to.x || to.x + to.width + 10 <= from.x) {
        const [fLo, fHi] = facePortRange(from, from.x < to.x ? "E" : "W", fromBadge);
        const [tLo, tHi] = facePortRange(to, from.x < to.x ? "W" : "E", toBadge);
        const fx = from.x < to.x ? from.x + from.width : from.x, tx = from.x < to.x ? to.x : to.x + to.width;
        for (const y of sampleSpan(Math.max(fLo, tLo), Math.min(fHi, tHi), [oldPts[0][1], oldPts[oldPts.length - 1][1]])) consider([[fx, y], [tx, y]]);
      }

      // Class 1: 1-bend L-shape
      if (!best || best.bends >= 1) {
        const [fxLo, fxHi] = facePortRange(from, "S", fromBadge);
        for (const toSide of ["W", "E"]) {
          const [tyLo, tyHi] = facePortRange(to, toSide, toBadge), bx = toSide === "W" ? to.x : to.x + to.width;
          for (const x of sampleSpan(fxLo, fxHi, [oldPts[0][0]])) {
            if ((toSide === "W" && x > to.x - 14) || (toSide === "E" && x < to.x + to.width + 14)) continue;
            for (const y of sampleSpan(tyLo, tyHi)) {
              if (y > from.y - 14 && y < from.y + from.height + 14) continue;
              consider([[x, y > from.y + from.height ? from.y + from.height : from.y], [x, y], [bx, y]]);
            }
          }
        }
        const [txLo, txHi] = facePortRange(to, "N", toBadge);
        for (const fromSide of ["W", "E"]) {
          const [fyLo, fyHi] = facePortRange(from, fromSide, fromBadge), ax = fromSide === "W" ? from.x : from.x + from.width;
          for (const y of sampleSpan(fyLo, fyHi)) {
            if (y > to.y - 14 && y < to.y + to.height + 14) continue;
            const by = y < to.y ? to.y : to.y + to.height;
            for (const x of sampleSpan(txLo, txHi, [oldPts[oldPts.length - 1][0]])) {
              if ((fromSide === "W" && x > from.x - 14) || (fromSide === "E" && x < from.x + from.width + 14)) continue;
              consider([[ax, y], [x, y], [x, by]]);
            }
          }
        }
      }

      // Class 2: 2-bend Z/U-shape along existing channels and mid-gaps
      if ((!best || best.bends > 2) && oldBends >= 2) {
        const oldH = [...new Set(oldSegs.filter(s => s.axis === 0).map(s => s.at))];
        const oldV = [...new Set(oldSegs.filter(s => s.axis === 1).map(s => s.at))];
        const [fxLo, fxHi] = facePortRange(from, "S", fromBadge);
        const [txLo, txHi] = facePortRange(to, "N", toBadge);
        const yMids = [...oldH];
        if (from.y + from.height < to.y) yMids.push(Math.round((from.y + from.height + to.y) / 2));
        if (to.y + to.height < from.y) yMids.push(Math.round((to.y + to.height + from.y) / 2));
        for (const ym of yMids) {
          const fSide = ym > from.y + from.height + 10 ? "S" : ym < from.y - 10 ? "N" : null;
          const tSide = ym > to.y + to.height + 10 ? "S" : ym < to.y - 10 ? "N" : null;
          if (!fSide || !tSide) continue;
          const fy = fSide === "S" ? from.y + from.height : from.y, ty = tSide === "S" ? to.y + to.height : to.y;
          for (const x1 of sampleSpan(fxLo, fxHi, [oldPts[0][0]], 20)) {
            for (const x2 of sampleSpan(txLo, txHi, [oldPts[oldPts.length - 1][0]], 20)) consider([[x1, fy], [x1, ym], [x2, ym], [x2, ty]]);
          }
        }
        const xMids = [...oldV];
        if (from.x + from.width < to.x) xMids.push(Math.round((from.x + from.width + to.x) / 2));
        if (to.x + to.width < from.x) xMids.push(Math.round((to.x + to.width + from.x) / 2));
        for (const xm of xMids) {
          const fSide = xm > from.x + from.width + 10 ? "E" : xm < from.x - 10 ? "W" : null;
          const tSide = xm > to.x + to.width + 10 ? "E" : xm < to.x - 10 ? "W" : null;
          if (!fSide || !tSide) continue;
          const [fyLo, fyHi] = facePortRange(from, fSide, fromBadge), [tyLo, tyHi] = facePortRange(to, tSide, toBadge);
          const fx = fSide === "E" ? from.x + from.width : from.x, tx = tSide === "E" ? to.x + to.width : to.x;
          for (const y1 of sampleSpan(fyLo, fyHi, [oldPts[0][1]], 20)) {
            for (const y2 of sampleSpan(tyLo, tyHi, [oldPts[oldPts.length - 1][1]], 20)) consider([[fx, y1], [xm, y1], [xm, y2], [tx, y2]]);
          }
        }
      }

      // Class 3: Polyline shortcuts and head/tail face slides
      if ((!best || best.bends > 2) && oldBends >= 3) {
        const cur = oldPts;
        for (let a = 0; a < cur.length - 3; a++) {
          for (let b = a + 3; b < cur.length; b++) {
            const pA = cur[a], pB = cur[b];
            for (const corner of [[pA[0], pB[1]], [pB[0], pA[1]]]) consider([...cur.slice(0, a + 1), corner, ...cur.slice(b)]);
          }
        }
        if (cur.length >= 4) {
          const prev = cur[cur.length - 3], mid = cur[cur.length - 2];
          if (Math.abs(prev[0] - mid[0]) < 0.01) {
            const side = prev[0] < to.x ? "W" : prev[0] > to.x + to.width ? "E" : null;
            if (side) {
              const bx = side === "W" ? to.x : to.x + to.width;
              for (const y of sampleSpan(...facePortRange(to, side, toBadge))) consider([...cur.slice(0, -2), [prev[0], y], [bx, y]]);
            }
          } else if (Math.abs(prev[1] - mid[1]) < 0.01) {
            const side = prev[1] < to.y ? "N" : prev[1] > to.y + to.height ? "S" : null;
            if (side) {
              const by = side === "N" ? to.y : to.y + to.height;
              for (const x of sampleSpan(...facePortRange(to, side, toBadge))) consider([...cur.slice(0, -2), [x, prev[1]], [x, by]]);
            }
          }
          const p1 = cur[1], p2 = cur[2];
          if (Math.abs(p1[0] - p2[0]) < 0.01) {
            const side = p1[0] < from.x ? "W" : p1[0] > from.x + from.width ? "E" : null;
            if (side) {
              const ax = side === "W" ? from.x : from.x + from.width;
              for (const y of sampleSpan(...facePortRange(from, side, fromBadge))) consider([[ax, y], [p1[0], y], ...cur.slice(2)]);
            }
          } else if (Math.abs(p1[1] - p2[1]) < 0.01) {
            const side = p1[1] < from.y ? "N" : p1[1] > from.y + from.height ? "S" : null;
            if (side) {
              const ay = side === "N" ? from.y : from.y + from.height;
              for (const x of sampleSpan(...facePortRange(from, side, fromBadge))) consider([[x, ay], [x, p1[1]], ...cur.slice(2)]);
            }
          }
        }
      }

      if (best) {
        e.sections = [best.pts];
        e.labels = best.labels;
        for (const [j, lbls] of best.displaced) edges[j].labels = lbls;
        changed = true;
      }
    }
    if (!changed && pass >= 1) break;
  }

  // Keep every label clear of its own line and group frame borders so no white backdrop is needed.
  const allSegs = edges.flatMap(e => e.sections.flatMap(routeSegments));
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (!e.labels?.length) continue;
    const ownSegs = e.sections.flatMap(routeSegments);
    const needsNudge = e.labels.some(l => ownSegs.some(s => segmentIntersectsRect({ start: s.start, end: s.end }, l, 2)) || crossesGroupEdge(l, groups));
    if (needsNudge) {
      const otherLabels = edges.filter((_, j) => j !== i).flatMap(oe => oe.labels);
      const rect = placeRouteLabel(e.labels[0], e.sections[0], nodes, groups, titleRects, allSegs, otherLabels, width, height);
      if (rect) e.labels = [rect];
    }
  }

  if (!clean(inspectCodeMapLayout(layout)) || !touches(layout)) {
    for (let i = 0; i < edges.length; i++) {
      edges[i].sections = snapshot[i].sections;
      edges[i].labels = snapshot[i].labels;
    }
  }
}

// Keep participant anchors stable even for a participant with no messages.
// Each chronological row gets its own arrow lane and measured, wrapping text.
function compactSequence(natural,width) {
  const {data,fragments,messages} = natural;
  const nodes = [], edges = [], parts = [];
  const label = (lines,x,y,size,color="#24354b") => lines.map((line,i)=>
    `<text x="${x}" y="${y+i*20}" font-size="${size}" fill="${color}">${esc(line)}</text>`).join("");
  const col = Math.floor((width-36)/2);
  let y = 12;
  for (let i=0;i<data.participants.length;i+=2) {
    const pair = data.participants.slice(i,i+2).map(p=>({...p,lines:wrap(p.label,col-24,14)}));
    const height = 34+20*Math.max(...pair.map(p=>p.lines.length));
    pair.forEach((p,j)=>{
      const x = 12+j*(col+12);
      nodes.push({...p,x,y,width:col,height});
      parts.push(`<g data-node-id="${p.id}" tabindex="0" role="button" aria-label="${esc(p.label)}"><rect data-node-box="" x="${x}" y="${y}" width="${col}" height="${height}" rx="7" fill="#eff6ff" stroke="#2563eb"/>${label(p.lines,x+12,y+32,14)}</g>`);
    });
    y += height+12;
  }
  const names = new Map(nodes.map(n=>[n.id,n.label]));
  for (const m of messages) {
    const badges = fragments.filter(f=>f.start<=m.index && f.end>=m.index).flatMap(f=>{
      const branch = f.branches?.filter(b=>messages.findIndex(msg=>msg.id===b.from)<=m.index).at(-1);
      return wrap(f.kind+" · "+f.label+(branch?" / "+branch.label:""),width-52,12);
    });
    const left = wrap(names.get(m.from),col-62,14), right = wrap(names.get(m.to),col-62,14);
    const lines = wrap(m.label,width-52,15), notes = wrap(m.note,width-52,13);
    const cy = y+26+badges.length*20, bottom = cy+Math.max(left.length,right.length)*20+12;
    const height = bottom-y+(lines.length+notes.length)*20+4;
    const a = width/2-18, b = width/2+18;
    const labels = [
      {x:52,y:cy-10,width:col-62,height:left.length*20},
      {x:b+14,y:cy-10,width:col-62,height:right.length*20},
      {x:26,y:bottom-15,width:width-52,height:20*(lines.length+notes.length)}
    ];
    if (badges.length) labels.push({x:26,y:y+4,width:width-52,height:20*badges.length});
    edges.push({id:m.id || m.key,from:m.from,to:m.to,sections:[[[a,cy],[b,cy]]],labels});
    parts.push(`<g data-message-id="${m.key}" tabindex="0" role="button" aria-label="${esc(m.label)}">
      <rect x="12" y="${y}" width="${width-24}" height="${height}" rx="7" fill="white" stroke="#cbd5e1"/>
      ${label(badges,26,y+18,12,"#2563eb")}${label([m.index+1],24,cy+5,13,"#2563eb")}
      ${label(left,52,cy+5,14)}${label(right,b+14,cy+5,14)}
      <path data-message-route="" d="M${a} ${cy} H${b}" stroke="#526277" ${m.kind==="return"?'stroke-dasharray="5 4"':""}/>
      <path d="M${b-7} ${cy-4} L${b} ${cy} l-7 4" fill="${m.kind==="async"?"none":"#526277"}" stroke="#526277"/>
      ${label(lines,26,bottom,15)}${label(notes,26,bottom+lines.length*20,13,"#526277")}</g>`);
    y += height+10;
  }
  return {data,nodes,edges,width,height:y,svg:`<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(data.title)}" style="font-family:${esc(FONT)};background:white" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}">${parts.join("")}</svg>`};
}

const BADGE_WORDS = {
  en:{parts:n=>n+(n===1?" part":" parts"),open:"Open",map:"Map it"},
  zh:{parts:n=>n+" 个部分",open:"打开",map:"生成地图"}
};
// Steps and participants carry the module they belong to. Colour them by that
// module's region, as the Structure picture already does, so a flow reads by area.
function colorByRegion(diagram,regions) {
  const {semantic:data,elementMap} = diagram;
  const bindings = elementMap?.nodes || elementMap?.participants || {};
  const items = data.nodes || data.participants || [];
  if (data.domains?.length) {
    // A Structure picture already names its regions as domains: its parts take their frame's colour.
    const ids = new Set(data.domains.map(d=>d.id));
    for (const item of items) {
      const id = bindings[item.id]?.regionId;
      if (!item.domain && ids.has(id)) item.domain = id;
    }
    return;
  }
  const known = new Map((regions || []).map(r=>[r.id,r]));
  const used = [];
  // A flow inside one module has nothing to tell apart by region: colour it by what
  // each shape means instead, so steps and decisions read at a glance.
  if (diagram.type==="workflow" && new Set(items.map(n=>bindings[n.id]?.regionId).filter(Boolean)).size<=1 && !items.some(n=>n.domain)) {
    data.domains = [{id:"step",label:"Step",color:"blue"},{id:"decision",label:"Decision",color:"orange"}];
    for (const item of items) {
      if (item.type==="decision") item.domain = "decision";
      else if (!["start","end"].includes(item.type)) item.domain = "step";
    }
    return;
  }
  for (const item of items) {
    const id = bindings[item.id]?.regionId;
    if (!id || item.domain || !/^[A-Za-z][\w-]*$/.test(id)) continue;
    if (!used.includes(id)) used.push(id);
  }
  if (!used.length || used.length>12) return;
  data.domains = used.map(id=>{
    const region = known.get(id), color = region?.color;
    return {id,label:String(region?.label || id).slice(0,80),...(PALETTE_NAMES.includes(color) ? {color} : {})};
  });
  for (const item of items) {
    const id = bindings[item.id]?.regionId;
    if (used.includes(id)) item.domain = id;
  }
}
const PALETTE_NAMES = ["blue","teal","orange","purple","green","slate"];
function enrich(svg,layout,map,language,type) {
  const boxes = {};
  const bindings = map.nodes || map.participants;
  for (const n of [...layout.groups || [],...layout.nodes || layout.participants]) {
    const {x,y,width,height} = n;
    boxes[n.id] = {x,y,width,height,entityId:bindings[n.id]?.entityId || null};
  }
  const attrs = ref => Object.entries({"entity-id":ref?.entityId,"region-id":ref?.regionId,
    "drill-page":ref?.drillPageId,"drill-ready":ref?.drillPageId ? !!ref.drillReady : null,
    observed:ref?.observed}).filter(([,v])=>v!=null).map(([k,v])=>` data-${k}="${esc(String(v))}"`).join("");
  svg = svg.replace(/<g data-(node|group|message)-id="([^"]+)"/g,(tag,kind,id)=>{
    const ref = kind==="node" ? bindings[id] : kind==="group" ? map.groups?.[id]
      : map.messages?.[layout.data?.messages?.[Number(id.slice(8))]?.id] || map.messages?.[id];
    return tag+attrs(ref);
  }).replace(/<path data-edge-id="([^"]+)"[^>]*\/>/g,(tag,id)=>`<g${attrs(map.edges?.[id])}>${tag}</g>`);
  // Place badges after the opaque engine shapes, within the extra top inset.
  // A mapped part says how many parts its own map has; an unmapped one says it can be mapped.
  let badges = "";
  const words = BADGE_WORDS[language] || BADGE_WORDS.en;
  // Only the Structure picture carries them: flows and sequences show steps, and a
  // step selects its module, whose card opens or maps it.
  for (const [id,ref] of type==="architecture" ? Object.entries(bindings) : []) {
    if (!ref.drillPageId || !boxes[id]) continue;
    const {x,y,width} = boxes[id];
    const ready = Boolean(ref.drillReady);
    const text = ready ? (ref.entityCount ? words.parts(ref.entityCount) : words.open)+" ›" : "+ "+words.map;
    const w = Math.min(width-16,Math.ceil(measureFallback(text,12))+18), bx = x+width-8-w, by = y+6;
    const shape = ready
      ? `<rect x="${bx}" y="${by}" width="${w}" height="22" rx="11" fill="#315eea"/>`
      : `<rect x="${bx}" y="${by}" width="${w}" height="22" rx="11" fill="white" stroke="#315eea" stroke-dasharray="4 3"/>`;
    badges += `<g data-drill-badge="${id}"${attrs(ref)} style="cursor:pointer">${shape}<text x="${bx+w/2}" y="${by+15}" text-anchor="middle" font-size="12" font-weight="600" fill="${ready?"white":"#315eea"}">${esc(text)}</text></g>`;
  }
  return {svg:svg.replace("</svg>",()=>badges+"</svg>"),boxes};
}

// How well a picture reads in a view of width × height, at a scale no smaller than
// READABLE (matching MIN_MAP_SCALE = 0.9 so 12px labels stay >= 10.8px).
// Shown whole and readable beats a compact section that shows more of the picture at READABLE.
const READABLE = 0.9;
function readability(layout,width,height) {
  const fitWidth = Math.min(1,width/layout.width), fitAll = Math.min(fitWidth,height/layout.height);
  if (fitAll>=READABLE) return 2+fitAll;
  const visW = Math.min(1,width/(layout.width*READABLE));
  const visH = Math.min(1,height/(layout.height*READABLE));
  return visW*visH + 0.12*visW;
}
async function compute(diagram,width,height,direction,key,language,view) {
  const {semantic:data,type,elementMap} = diagram;
  let layout, resolvedDirection = direction, mode, diagnostics;
  if (type==="sequence") {
    const natural = layoutSequence(data,undefined,{width});
    if (direction==="auto") resolvedDirection = width>=data.participants.length*140?"RIGHT":"DOWN";
    mode = resolvedDirection==="DOWN"?"compact":"swimlane";
    layout = mode==="compact" ? compactSequence(natural,width) : natural;
    diagnostics = inspectCodeMapLayout(layout);
  } else {
    const choices = [];
    for (const dir of direction==="auto"?["RIGHT","DOWN"]:[direction]) {
      const result = await graphLayout(data,type,dir,width,elementMap.nodes);
      choices.push({...result,dir,score:readability(result.layout,view,height)});
    }
    if (direction==="auto" && type==="workflow") {
      const wrapped = await wrappedFlow(data,width,height,elementMap.nodes);
      if (wrapped) choices.push({...wrapped,dir:"RIGHT",wrapped:true,score:readability(wrapped.layout,view,height)});
      for (const sec of (await sectionedFlow(data,elementMap.nodes)) || []) {
        choices.push({...sec,dir:"RIGHT",wrapped:true,score:readability(sec.layout,view,height)});
      }
    }
    const best = choices.filter(clean).sort((a,b)=>b.score-a.score)[0] || choices[0];
    layout = best.layout;
    resolvedDirection = best.dir;
    mode = best.wrapped ? "wrapped" : resolvedDirection.toLowerCase();
    if (clean(best)) simplifyRoutes(layout, elementMap.nodes);
    diagnostics = inspectCodeMapLayout(layout);
    seatDiamonds(layout);
  }
  let svg = layout.svg || engines[type].renderSvg(layout,"cm-"+key.slice(0,16));
  if (type==="architecture" || type==="workflow") svg = svg.replace(/(<g data-edge-label="[^"]+"[^>]*>)<rect [^>]*\/>/g,"$1");
  if (type==="workflow") svg = hexagon(svg,layout);
  return {...enrich(svg,layout,elementMap,language,type),width:layout.width,height:layout.height,resolvedDirection,mode,elementMap,...diagnostics};
}

async function renderDiagram(input,opts={}) {
  const {direction="auto",cacheDir,overrides,pageBlobHash,regions} = opts;
  const language = opts.language==="zh" ? "zh" : "en";
  if (!["auto","RIGHT","DOWN"].includes(direction)) throw new Error("Invalid direction");
  const width = opts.width<=520?420:opts.width<=880?760:1080;
  // The bucket drives the engines; the actual view width (in 40px steps) only ranks their results.
  const view = Math.max(240,Math.round((Number(opts.width) || width)/40)*40);
  const height = Number(opts.height)>0?Math.max(200,Math.round(Number(opts.height)/40)*40):720;
  const diagram = structuredClone(input);
  const bindings = diagram.elementMap.nodes || diagram.elementMap.participants;
  for (const node of diagram.semantic.nodes || diagram.semantic.participants) {
    const ref = bindings[node.id];
    const name = overrides?.entities?.[ref?.entityId]?.displayName;
    if (name && ref.keepLabel) node.subtitle = name;
    else if (name) node.label = name;
  }
  colorByRegion(diagram,regions);
  // Version 6 removes label backdrops from the cached SVG; bump when rendered SVG changes.
  const key = digest([6,pageBlobHash,diagram,width,direction==="auto"?view:null,direction==="auto"?height:null,direction,language]);
  const file = cacheDir && path.join(cacheDir,key+".json");
  const cacheKey = (cacheDir || "")+":"+key;
  let value = memory.get(cacheKey);
  if (!value && file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file,"utf8"));
      if (saved.checksum===digest([key,saved.value])) value = saved.value;
    } catch { /* An absent or interrupted cache is a miss. */ }
  }
  const cacheHit = !!value;
  if (!value) {
    value = await compute(diagram,width,height,direction,key,language,view);
    if (file && clean(value)) {
      const tmp = file+"."+randomUUID();
      try {
        fs.mkdirSync(cacheDir,{recursive:true});
        fs.writeFileSync(tmp,JSON.stringify({value,checksum:digest([key,value])}),{flag:"wx"});
        fs.renameSync(tmp,file);
      } catch { fs.rmSync(tmp,{force:true}); }
    }
  }
  if (clean(value)) {
    memory.delete(cacheKey);
    memory.set(cacheKey,value);
    if (memory.size>96) memory.delete(memory.keys().next().value);
  }
  return {...structuredClone(value),cacheHit};
}
module.exports = {renderDiagram,inspectCodeMapLayout};
