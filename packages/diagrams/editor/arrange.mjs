// Hand arrangement on top of the automatic layout.
// ELK still places every box and routes every line. A box the person dragged is
// then shifted by its saved offset, the lines touching it are routed again with
// simple right-angle paths, and the frames around it are resized to hold it.
import {normalizeRoutePoints} from '../architecture/vendor/archify/geometry.mjs';

const PAD = 16, STUB = 18, LANE = 22;
export const isDown = layout => layout.mode === 'down' || layout.mode === 'compact';

export function movedOffsets(layout, moved) {
  const offsets = new Map();
  for (const node of layout.nodes) {
    const offset = moved?.[node.id];
    if (Array.isArray(offset) && (offset[0] || offset[1])) offsets.set(node.id, [Number(offset[0]) || 0, Number(offset[1]) || 0]);
  }
  return offsets;
}

// Out of the source's leading side, into the target's facing side.
function route(from, to, down) {
  // Work in "across" terms: u runs along the flow, v across it.
  const box = n => down ? {u:n.y, v:n.x, du:n.height, dv:n.width} : {u:n.x, v:n.y, du:n.width, dv:n.height};
  const a = box(from), b = box(to), point = (u, v) => down ? [v, u] : [u, v];
  const su = a.u + a.du, sv = a.v + a.dv / 2, tu = b.u, tv = b.v + b.dv / 2;
  let points;
  if (tu - su >= STUB * 2) {
    const mid = (su + tu) / 2;
    points = [point(su, sv), point(mid, sv), point(mid, tv), point(tu, tv)];
  } else {
    // The target sits beside or behind the source: go around through a clear lane.
    const top = Math.min(a.v, b.v), bottom = Math.max(a.v + a.dv, b.v + b.dv);
    const gapStart = Math.min(a.v + a.dv, b.v + b.dv), gapEnd = Math.max(a.v, b.v);
    const lane = gapEnd - gapStart >= LANE ? (gapStart + gapEnd) / 2 : sv <= tv ? bottom + LANE : top - LANE;
    points = [point(su, sv), point(su + STUB, sv), point(su + STUB, lane), point(tu - STUB, lane), point(tu - STUB, tv), point(tu, tv)];
  }
  return normalizeRoutePoints(points);
}

function labelAt(label, points) {
  let best = null;
  for (let i = 1; i < points.length; i++) {
    const length = Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
    if (!best || length > best.length) best = {length, x:(points[i][0] + points[i - 1][0]) / 2, y:(points[i][1] + points[i - 1][1]) / 2};
  }
  return best ? {...label, x:best.x - label.width / 2, y:best.y - label.height / 2} : label;
}

const contains = (outer, inner) => inner.x >= outer.x - .5 && inner.y >= outer.y - .5 && inner.x + inner.width <= outer.x + outer.width + .5 && inner.y + inner.height <= outer.y + outer.height + .5;
const union = rects => {
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  return {x, y, width:Math.max(...rects.map(r => r.x + r.width)) - x, height:Math.max(...rects.map(r => r.y + r.height)) - y};
};

// Frames keep the padding ELK gave them around whatever they hold.
function resizeGroups(layout, nodes, offsets) {
  if (!layout.groups.length) return layout.groups;
  const area = r => r.width * r.height;
  const parentOf = rect => layout.groups.filter(g => g !== rect && contains(g, rect) && area(g) > area(rect)).sort((a, b) => area(a) - area(b))[0] || null;
  const children = new Map(layout.groups.map(g => [g, []]));
  layout.nodes.forEach((node, index) => { const parent = parentOf(node); if (parent) children.get(parent).push({old:node, node:nodes[index], moved:offsets.has(node.id)}); });
  for (const group of layout.groups) { const parent = parentOf(group); if (parent) children.get(parent).push({old:group, group}); }
  const next = new Map(), touched = new Map();
  const isTouched = group => {
    if (!touched.has(group)) touched.set(group, children.get(group).some(child => child.moved || child.group && isTouched(child.group)));
    return touched.get(group);
  };
  function resolve(group) {
    if (next.has(group)) return next.get(group);
    const items = children.get(group);
    if (!isTouched(group) || !items.length) { next.set(group, group); return group; }
    const before = union(items.map(item => item.old)), after = union(items.map(item => item.group ? resolve(item.group) : item.node));
    const left = before.x - group.x, top = before.y - group.y;
    const right = group.x + group.width - before.x - before.width, bottom = group.y + group.height - before.y - before.height;
    const x = after.x - left, y = after.y - top;
    const result = {...group, x, y, width:after.width + left + right, height:after.height + top + bottom,
      ...(group.titleX !== undefined ? {titleX:x + (group.titleX - group.x)} : {}),
      ...(group.titleRect ? {titleRect:{...group.titleRect, x:x + (group.titleRect.x - group.x), y:y + (group.titleRect.y - group.y)}} : {})};
    next.set(group, result); return result;
  }
  return layout.groups.map(resolve);
}

// `normalize:false` keeps the drawing's size and origin, for the live preview while dragging.
export function applyMoved(layout, moved, {normalize = true, shift = null} = {}) {
  const offsets = movedOffsets(layout, moved);
  if (!offsets.size) return {...layout, shift:[0, 0]};
  const down = isDown(layout);
  const nodes = layout.nodes.map(node => {
    const offset = offsets.get(node.id);
    return offset ? {...node, x:node.x + offset[0], y:node.y + offset[1], moved:true} : node;
  });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const edges = layout.edges.map(edge => {
    const a = offsets.get(edge.from), b = offsets.get(edge.to);
    if (!a && !b) return edge;
    if (a && b && a[0] === b[0] && a[1] === b[1]) {
      return {...edge, sections:edge.sections.map(points => points.map(([x, y]) => [x + a[0], y + a[1]])),
        labels:edge.labels.map(label => ({...label, x:label.x + a[0], y:label.y + a[1]}))};
    }
    const points = route(byId.get(edge.from), byId.get(edge.to), down);
    return {...edge, sections:[points], labels:edge.labels.map(label => labelAt(label, points))};
  });
  // Labels on lines that were routed again must not sit on top of another label.
  const placed = edges.filter(edge => !offsets.has(edge.from) && !offsets.has(edge.to)).flatMap(edge => edge.labels);
  const hits = (a, b) => a.x < b.x + b.width + 2 && b.x < a.x + a.width + 2 && a.y < b.y + b.height + 2 && b.y < a.y + a.height + 2;
  for (const edge of edges) {
    if (!offsets.has(edge.from) && !offsets.has(edge.to)) continue;
    edge.labels = edge.labels.map(label => {
      let next = label;
      for (let i = 0; i < 6 && placed.some(other => hits(next, other)); i++) next = {...next, y:next.y + next.height + 4};
      placed.push(next); return next;
    });
  }
  const groups = resizeGroups(layout, nodes, offsets);
  let dx = shift?.[0] ?? 0, dy = shift?.[1] ?? 0, width = layout.width, height = layout.height;
  if (normalize) {
    const rects = [...nodes, ...groups, ...edges.flatMap(edge => edge.labels)];
    const xs = [...rects.flatMap(r => [r.x, r.x + r.width]), ...edges.flatMap(edge => edge.sections.flatMap(points => points.map(p => p[0])))];
    const ys = [...rects.flatMap(r => [r.y, r.y + r.height]), ...edges.flatMap(edge => edge.sections.flatMap(points => points.map(p => p[1])))];
    dx = Math.max(0, PAD - Math.min(...xs)); dy = Math.max(0, PAD - Math.min(...ys));
    width = Math.max(layout.width + dx, Math.max(...xs) + dx + PAD); height = Math.max(layout.height + dy, Math.max(...ys) + dy + PAD);
  }
  const move = rect => dx || dy ? {...rect, x:rect.x + dx, y:rect.y + dy} : rect;
  return {...layout, width, height, shift:[dx, dy], arranged:true,
    nodes:nodes.map(move),
    groups:groups.map(group => {
      const g = move(group);
      if (!dx && !dy) return g;
      return {...g, ...(g.titleX !== undefined ? {titleX:g.titleX + dx} : {}), ...(g.titleRect ? {titleRect:{...g.titleRect, x:g.titleRect.x + dx, y:g.titleRect.y + dy}} : {})};
    }),
    edges:dx || dy ? edges.map(edge => ({...edge, sections:edge.sections.map(points => points.map(([x, y]) => [x + dx, y + dy])), labels:edge.labels.map(move)})) : edges};
}
