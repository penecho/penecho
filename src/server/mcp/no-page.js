"use strict";
const F = require("../project-lines/format.js");

// penecho_draw, penecho_plot and penecho_present_widget with no PenEcho page to draw on: each becomes the one file
// POST /api/draw takes (a diagram, or a self-contained page), and goes on a Canvas in a project's folder instead.
const NO_PAGE_TOOLS = new Set(["penecho_draw", "penecho_plot", "penecho_present_widget"]);
const PLACE_KEYS = ["folder", "project", "canvas", "line"];
const escape = text => String(text).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const page = (title, body, width, height) => `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}svg{display:block;width:100%;height:100%}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg></body></html>`;

// The same small expression language the Canvas plots: numbers, x, pi, e, + - * / ^, and sin cos tan sqrt abs exp log log10 ln.
function compileExpression(source) {
  const text = String(source || "").trim().replace(/[−–—]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^").replace(/^y\s*=\s*/i, "").replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, "").replace(/Math\.PI\b/g, "pi").replace(/Math\.E\b/g, "e").replace(/Math\./g, "");
  if (!text || text.length > 180 || !/^[\d\sA-Za-z_+\-*/^().]+$/.test(text)) throw Error("Unsupported expression");
  const tokens = [], re = /\s*(\d*\.?\d+(?:e[+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|[()+\-*/^])/gy;
  let at = 0, m;
  while ((m = re.exec(text))) { if (m.index !== at) throw Error("Invalid token"); tokens.push(m[1]); at = re.lastIndex; }
  if (text.slice(at).trim() || tokens.length > 100) throw Error("Expression too complex");
  const funcs = { sin:Math.sin, cos:Math.cos, tan:Math.tan, sqrt:Math.sqrt, abs:Math.abs, exp:Math.exp, log:Math.log, log10:Math.log10, ln:Math.log };
  let i = 0;
  const take = v => (tokens[i] === v ? (i++, true) : false);
  function primary() {
    const t = tokens[i++];
    if (t === "(") { const v = add(); if (!take(")")) throw Error("Unclosed parenthesis"); return v; }
    if (/^\d|^\./.test(t || "")) return () => Number(t);
    if (t === "x") return x => x;
    if (t === "pi") return () => Math.PI;
    if (t === "e") return () => Math.E;
    if (Object.hasOwn(funcs, t || "")) { if (!take("(")) throw Error("Function needs parentheses"); const arg = add(); if (!take(")")) throw Error("Unclosed function"); return x => funcs[t](arg(x)); }
    throw Error("Unknown identifier");
  }
  function unary() { if (take("+")) return unary(); if (take("-")) { const v = unary(); return x => -v(x); } return power(); }
  function power() { const left = primary(); if (take("^")) { const right = unary(); return x => left(x) ** right(x); } return left; }
  function multiply() { let left = unary(); while (tokens[i] === "*" || tokens[i] === "/") { const op = tokens[i++], right = unary(), old = left; left = op === "*" ? x => old(x) * right(x) : x => old(x) / right(x); } return left; }
  function add() { let left = multiply(); while (tokens[i] === "+" || tokens[i] === "-") { const op = tokens[i++], right = multiply(), old = left; left = op === "+" ? x => old(x) + right(x) : x => old(x) - right(x); } return left; }
  const result = add();
  if (i !== tokens.length) throw Error("Unexpected expression tail");
  return result;
}
const tick = (min, max) => { const raw = (max - min) / 8, step = 10 ** Math.floor(Math.log10(raw)), n = raw / step; return (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * step; };
const label = v => String(Math.abs(v) < 1e-9 ? 0 : Number(v.toPrecision(6)));
function ticks(min, max, step) {
  const first = Math.ceil(min / step - 1e-10);
  return Array.from({ length:Math.max(0, Math.min(40, Math.floor(max / step + 1e-10) - first + 1)) }, (_, i) => (first + i) * step);
}

// The static SVG contains the complete curve. Interaction only reveals sampled coordinates.
function inspectPlot(values, xMin, xMax, yMin, yMax, width, height, pad) {
  const svg = document.querySelector("svg"), point = document.getElementById("point"), output = document.getElementById("coordinate");
  const last = values.length - 1;
  let index = Math.round(last / 2);
  function show(next) {
    index = Math.max(0, Math.min(last, next));
    const x = xMin + (xMax - xMin) * index / last, y = values[index];
    output.textContent = "x = " + Number(x.toPrecision(5)) + "   y = " + (y === null ? "undefined" : Number(y.toPrecision(5)));
    point.setAttribute("visibility", y !== null && y >= yMin && y <= yMax ? "visible" : "hidden");
    point.setAttribute("cx", pad + (width - 2 * pad) * index / last);
    if (y !== null) point.setAttribute("cy", height - pad - (height - 2 * pad) * (y - yMin) / (yMax - yMin));
  }
  function pointer(event) {
    const p = svg.createSVGPoint();
    p.x = event.clientX; p.y = event.clientY;
    const local = p.matrixTransform(svg.getScreenCTM().inverse());
    show(Math.round(last * (local.x - pad) / (width - 2 * pad)));
  }
  svg.addEventListener("pointermove", pointer);
  svg.addEventListener("pointerdown", pointer);
  svg.addEventListener("focus", () => show(index));
  svg.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    show(event.key === "Home" ? 0 : event.key === "End" ? last : index + (event.key === "ArrowRight" ? 1 : -1));
  });
}
function plotPage(args, { trigScale = false } = {}) {
  const f = compileExpression(args.expression), width = args.width || 800, height = args.height || 500, pad = 48;
  const formula = args.expression.replace(/\s|Math\./g, "").replace(/^y=/, "");
  const trig = /\b(?:sin|cos|tan)\(/.test(formula), tangent = /^(?:x\*)?tan\(x\)(?:\*x)?$/.test(formula);
  const envelope = /^(?:x\*(?:sin|cos)\(x\)|(?:sin|cos)\(x\)\*x)$/.test(formula);
  const xMin = args.xMin ?? (trigScale && trig ? -4 * Math.PI : -10), xMax = args.xMax ?? (trigScale && trig ? 4 * Math.PI : 10);
  const samples = 600, xs = Array.from({ length:samples + 1 }, (_, k) => xMin + (xMax - xMin) * k / samples);
  const ys = xs.map(x => tangent && Math.abs(Math.cos(x)) < 1e-12 ? NaN : f(x));
  const finite = ys.filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) throw Error("The expression has no finite value in that range.");
  let yMin = args.yMin, yMax = args.yMax;
  if (yMin === undefined) {
    if (trigScale && envelope) {
      yMax = Math.max(Math.abs(xMin), Math.abs(xMax)) * 1.075; yMin = -yMax;
    } else {
      yMin = finite[Math.floor(finite.length * 0.02)]; yMax = finite[Math.ceil(finite.length * 0.98) - 1];
      if (yMax - yMin < 1e-9) { const offset = Math.max(1, Math.abs(yMin) * .01); yMin -= offset; yMax += offset; }
      const room = (yMax - yMin) * 0.08; yMin -= room; yMax += room;
    }
  }
  if (!Number.isFinite(yMax - yMin) || yMax <= yMin) throw Error("Set an explicit finite y range for this expression.");
  const sx = x => pad + (x - xMin) / (xMax - xMin) * (width - 2 * pad), sy = y => height - pad - (y - yMin) / (yMax - yMin) * (height - 2 * pad);
  const grid = [], guides = [], dx = tick(xMin, xMax), dy = tick(yMin, yMax);
  const piTicks = trig && xMax - xMin >= Math.PI && xMax - xMin <= Math.PI * 32;
  const piStep = Math.PI * Math.max(1, Math.ceil((xMax - xMin) / (Math.PI * Math.max(3, Math.floor((width - 2 * pad) / 65)))));
  for (const x of ticks(xMin, xMax, piTicks ? piStep : dx)) {
    const n = Math.round(x / Math.PI), caption = !piTicks || !n ? label(x) : (n === 1 ? "" : n === -1 ? "−" : n) + "π";
    grid.push(`<line x1="${sx(x)}" y1="${pad}" x2="${sx(x)}" y2="${height - pad}" stroke="#e2e7eb"/><text x="${sx(x)}" y="${height - pad + 18}" font-size="13" text-anchor="middle" fill="#475569">${caption}</text>`);
  }
  for (const y of ticks(yMin, yMax, dy)) grid.push(`<line x1="${pad}" y1="${sy(y)}" x2="${width - pad}" y2="${sy(y)}" stroke="#e2e7eb"/><text x="${pad - 6}" y="${sy(y) + 4}" font-size="12" text-anchor="end" fill="#475569">${label(y)}</text>`);
  const axes = [xMin <= 0 && xMax >= 0 ? `<line x1="${sx(0)}" y1="${pad}" x2="${sx(0)}" y2="${height - pad}" stroke="#64748b"/>` : "", yMin <= 0 && yMax >= 0 ? `<line x1="${pad}" y1="${sy(0)}" x2="${width - pad}" y2="${sy(0)}" stroke="#64748b"/>` : ""].join("");
  if (envelope) for (const sign of [-1, 1]) guides.push(`<line x1="${sx(xMin)}" x2="${sx(xMax)}" y1="${sy(sign * xMin)}" y2="${sy(sign * xMax)}"/>`);
  if (tangent && (xMax - xMin) <= 32 * Math.PI) for (const x of ticks(xMin - Math.PI / 2, xMax - Math.PI / 2, Math.PI)) {
    const px = sx(x + Math.PI / 2);
    guides.push(`<line x1="${px}" x2="${px}" y1="${pad}" y2="${height - pad}"/>`);
  }
  const runs = [[]], branch = x => Math.floor(x / Math.PI + 0.5);
  for (let k = 0; k <= samples; k++) {
    const x = xs[k], y = ys[k];
    if (tangent && k && branch(x) !== branch(xs[k - 1]) && runs.at(-1).length) runs.push([]);
    if (!Number.isFinite(y) || y < yMin - (yMax - yMin) || y > yMax + (yMax - yMin)) { if (runs.at(-1).length) runs.push([]); continue; }
    runs.at(-1).push(`${sx(x).toFixed(2)},${sy(y).toFixed(2)}`);
  }
  const color = args.color || "#2563eb";
  const curve = runs.filter(r => r.length > 1).map(r => `<polyline points="${r.join(" ")}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`).join("");
  const equation = "y = " + args.expression.replace(/^y\s*=\s*/i, "");
  const heading = args.title === equation || !args.title ? equation : args.title + " · " + equation;
  const body = `<rect width="${width}" height="${height}" fill="white"/>${grid.join("")}${axes}<clipPath id="c"><rect x="${pad}" y="${pad}" width="${width - 2 * pad}" height="${height - 2 * pad}"/></clipPath><g clip-path="url(#c)"><g stroke="#8796a5" stroke-dasharray="6 5">${guides.join("")}</g>${curve}<circle id="point" r="4" fill="${color}" visibility="hidden"/></g><text x="${pad}" y="28" font-size="17" font-weight="600" fill="#182536">${escape(heading)}</text><text id="coordinate" x="${width - pad}" y="${height - 6}" font-size="12" fill="#475569" text-anchor="end" aria-live="polite">Point or use ← → to inspect</text>`;
  const html = page(args.title, body, width, height).replace("<svg ", `<svg tabindex="0" role="group" aria-label="${escape(equation)}. Use the arrow keys to inspect coordinates." data-penecho-plot-range="${[xMin,xMax,yMin,yMax].join(",")}" `);
  return html.replace("</body>", () => `<script>(${inspectPlot.toString()})(${JSON.stringify(ys)},${[xMin,xMax,yMin,yMax,width,height,pad].join(",")})</script></body>`);
}
function plotRange(html) {
  const match = / data-penecho-plot-range="([\d.eE+,\-]+)"/.exec(html || "");
  if (!match) return {};
  const values = match[1].split(",").map(Number);
  if (values.length !== 4 || !values.every(Number.isFinite)) return {};
  const [xMin,xMax,yMin,yMax] = values;
  return { xMin,xMax,yMin,yMax };
}

// The live Canvas layout: word-wrapped labels that shrink to fit, real shape edges,
// side-by-side connectors between the same pair, and connector labels clear of the line.
const SVG_LABEL_MAX = 18, SVG_LABEL_SHARED_MIN = 14, SVG_LABEL_MIN = 11, SVG_LABEL_LEADING = 1.4, SVG_ARROW_LABEL_SIZE = 14;
const SVG_LABEL_WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const SVG_LABEL_WORDS = new RegExp(`\\s+|${SVG_LABEL_WIDE.source}|(?:(?!${SVG_LABEL_WIDE.source})\\S)+`, "gu");
function svgGlyphWidth(ch) {
  const code = ch.codePointAt(0);
  if (code < 32) return 0;
  if (code >= 0x2e80 || SVG_LABEL_WIDE.test(ch)) return 1000;
  if (ch === " ") return 278;
  if (/[ilI.,:;'!|`]/.test(ch)) return 278;
  if (/[mwMW@%]/.test(ch)) return 833;
  if (/[A-Z]/.test(ch)) return 667;
  return 556;
}
function svgTextWidth(text, size) {
  let units = 0;
  for (const ch of String(text)) units += svgGlyphWidth(ch);
  return units * size / 1000;
}
function svgWidestWord(text, size) {
  let widest = 0;
  for (const word of String(text).match(/[^\s\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff00-\uffef]+/gu) || []) widest = Math.max(widest, svgTextWidth(word, size));
  return widest;
}
function svgWrapLines(text, size, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const part of paragraph.match(SVG_LABEL_WORDS) || []) {
      if (svgTextWidth(line + part, size) <= maxWidth) { line += part; continue; }
      if (/^\s+$/.test(part)) { lines.push(line.trimEnd()); line = ""; continue; }
      if (line.trim()) lines.push(line.trimEnd());
      line = "";
      for (const ch of part) {
        if (line && svgTextWidth(line + ch, size) > maxWidth) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
function svgLabelFit(text, width, height, max = SVG_LABEL_MAX) {
  for (let size = Math.min(max, 64); size >= SVG_LABEL_MIN; size--) {
    if (svgWidestWord(text, size) > width) continue;
    if (svgWrapLines(text, size, width).length * size * SVG_LABEL_LEADING <= height) return size;
  }
  return null;
}
function svgLabelArea(type, box) {
  return type === "ellipse"
    ? { w:Math.max(16, box.w * 0.7), h:Math.max(12, box.h * 0.7) }
    : { w:Math.max(16, box.w - 16), h:Math.max(12, box.h - 8) };
}
// Where a ray from o along d leaves a rectangle or ellipse, pushed out by gap.
function svgRayExit(box, round, o, d, gap) {
  const length = Math.hypot(d.x, d.y) || 1, cx = box.x + box.w / 2, cy = box.y + box.h / 2, rx = box.w / 2, ry = box.h / 2;
  let t;
  if (round) {
    const ux = (o.x - cx) / rx, uy = (o.y - cy) / ry, vx = d.x / rx, vy = d.y / ry, a = vx * vx + vy * vy, b = 2 * (ux * vx + uy * vy), c = ux * ux + uy * uy - 1;
    t = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
  } else {
    const tx = d.x > 0 ? (cx + rx - o.x) / d.x : d.x < 0 ? (cx - rx - o.x) / d.x : Infinity;
    const ty = d.y > 0 ? (cy + ry - o.y) / d.y : d.y < 0 ? (cy - ry - o.y) / d.y : Infinity;
    t = Math.min(tx, ty);
  }
  return { x:o.x + d.x * t + d.x / length * gap, y:o.y + d.y * t + d.y / length * gap };
}
const svgIntersect = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const svgNumber = value => Number(value.toFixed(2));

// A few simple shapes and words, laid out as the Canvas lays out penecho_draw items that give no place.
function drawPage(args) {
  const items = args.items.map(item => ({ ...item })), boxes = new Map(), occupied = [];
  for (const item of items) {
    if (!["text", "rect", "ellipse"].includes(item.type)) continue;
    const size = item.fontSize || (item.type === "text" ? 20 : 18);
    let w, h, lines = null;
    if (item.type === "text") {
      const maxWidth = item.width ? Math.max(8, item.width - 8) : 1200;
      lines = svgWrapLines(item.text || "", size, maxWidth);
      const natural = Math.max(0, ...lines.map(line => svgTextWidth(line, size)));
      w = Math.max(8, Math.min(item.width || 1200, natural + 8));
      h = item.height || Math.max(size * 1.5, lines.length * size * SVG_LABEL_LEADING);
    } else {
      w = item.width || 200;
      h = item.height || 110;
    }
    let x = item.x, y = item.y;
    if (x === undefined) {
      x = 24; y = 24;
      for (let attempt = 0; attempt < 256; attempt++) {
        const hit = occupied.find(box => svgIntersect({ x:x - 16, y:y - 16, w:w + 32, h:h + 32 }, box));
        if (!hit) break;
        x = hit.x + hit.w + 48;
        if (x + w > 1000) { x = 24; y = Math.max(y + 148, hit.y + hit.h + 48); }
      }
    } else if (item.type === "text" && item.align === "middle") x -= w / 2;
    else if (item.type === "text" && item.align === "end") x -= w;
    boxes.set(item.id, { type:item.type, x, y, w, h, size, lines });
    occupied.push({ x, y, w, h });
  }
  // Labels without their own size share one size, so rows of boxes read evenly.
  const labelled = [];
  for (const item of items) {
    if (!["rect", "ellipse"].includes(item.type) || !item.text) continue;
    const box = boxes.get(item.id), area = svgLabelArea(item.type, box), own = item.fontSize ?? null;
    const fit = svgLabelFit(item.text, area.w, area.h, own ?? SVG_LABEL_MAX);
    if (fit === null) throw Error("Node label is too long. Increase its height or shorten the text.");
    labelled.push({ item, box, area, own, fit });
  }
  const sharedFits = labelled.filter(label => label.own === null && label.fit >= SVG_LABEL_SHARED_MIN).map(label => label.fit);
  const shared = sharedFits.length ? Math.min(...sharedFits) : SVG_LABEL_SHARED_MIN;
  for (const label of labelled) {
    const size = label.own === null ? Math.min(shared, label.fit) : label.fit;
    label.box.size = size;
    label.box.lines = svgWrapLines(label.item.text, size, label.area.w);
  }
  const groups = new Map();
  for (const item of items) {
    if (!["line", "arrow", "path"].includes(item.type) || item.from === undefined) continue;
    const key = [item.from, item.to].sort().join("\u0000");
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  const bounds = { left:Infinity, top:Infinity, right:-Infinity, bottom:-Infinity };
  const grow = (x, y, w = 0, h = 0) => {
    bounds.left = Math.min(bounds.left, x); bounds.top = Math.min(bounds.top, y);
    bounds.right = Math.max(bounds.right, x + w); bounds.bottom = Math.max(bounds.bottom, y + h);
  };
  const shapeParts = [], connectorParts = [];
  for (const item of items) {
    if (!["text", "rect", "ellipse"].includes(item.type)) continue;
    const box = boxes.get(item.id), stroke = item.color || "#1f2937", fill = item.fill && item.fill !== "transparent" ? item.fill : "none", sw = item.strokeWidth || 2;
    grow(box.x, box.y, box.w, box.h);
    if (item.type === "rect" || item.type === "ellipse") {
      shapeParts.push(item.type === "rect" ? `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>` : `<ellipse cx="${box.x + box.w / 2}" cy="${box.y + box.h / 2}" rx="${box.w / 2}" ry="${box.h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
      if (box.lines) {
        const lineHeight = box.size * SVG_LABEL_LEADING;
        box.lines.forEach((line, index) => shapeParts.push(`<text x="${svgNumber(box.x + box.w / 2)}" y="${svgNumber(box.y + box.h / 2 + (index - (box.lines.length - 1) / 2) * lineHeight)}" font-size="${box.size}" text-anchor="middle" dominant-baseline="middle" fill="${stroke}">${escape(line)}</text>`));
      }
    } else {
      const lineHeight = box.size * SVG_LABEL_LEADING, lines = box.lines || [];
      grow(box.x, box.y, box.w, Math.max(box.h, box.size + Math.max(0, lines.length - 1) * lineHeight + box.size * 0.3));
      lines.forEach((line, index) => shapeParts.push(`<text x="${svgNumber(box.x)}" y="${svgNumber(box.y + box.size + index * lineHeight)}" font-size="${box.size}" fill="${stroke}">${escape(line)}</text>`));
    }
  }
  for (const item of items) {
    if (!["line", "arrow", "path"].includes(item.type)) continue;
    const stroke = item.color || "#1f2937", sw = item.strokeWidth || 2;
    let points = item.points, shift = 0;
    if (item.from !== undefined) {
      const a = boxes.get(item.from), b = boxes.get(item.to);
      if (!a || !b) throw Error("Connector endpoints must reference nodes in this drawing.");
      const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2, dx = bx - ax, dy = by - ay;
      if (!dx && !dy) throw Error("Connector endpoints overlap. Move the nodes apart.");
      // Connectors between the same two shapes run side by side rather than on top of each other.
      const group = groups.get([item.from, item.to].sort().join("\u0000")), length = Math.hypot(dx, dy), nx = -dy / length, ny = dx / length;
      const sign = item.from <= item.to ? 1 : -1, gap = 4 + sw / 2;
      shift = (group.indexOf(item) - (group.length - 1) / 2) * 14 * sign;
      points = [
        svgRayExit(a, a.type === "ellipse", { x:ax + nx * shift, y:ay + ny * shift }, { x:dx, y:dy }, gap),
        svgRayExit(b, b.type === "ellipse", { x:bx + nx * shift, y:by + ny * shift }, { x:-dx, y:-dy }, gap),
      ];
    }
    if (!points || points.length < 2) throw Error("A path needs at least two points.");
    for (const point of points) grow(point.x, point.y);
    const head = item.type === "arrow" ? ` marker-end="url(#arrow-${escape(item.id)})"` : "";
    if (item.type === "arrow") connectorParts.push(`<defs><marker id="arrow-${escape(item.id)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${stroke}"/></marker></defs>`);
    connectorParts.push(`<polyline points="${points.map(point => `${svgNumber(point.x)},${svgNumber(point.y)}`).join(" ")}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${head}/>`);
    if (item.text) {
      const size = item.fontSize || SVG_ARROW_LABEL_SIZE;
      const lines = svgWrapLines(item.text, size, Math.max(220, svgWidestWord(item.text, size)));
      const first = points[0], last = points.at(-1), dx = last.x - first.x, dy = last.y - first.y, length = Math.hypot(dx, dy) || 1, nx = -dy / length, ny = dx / length;
      // Above a level connector, to the right of an upright one; clear by the label's half-extent.
      // One of a side-by-side pair puts its label on its outer side, clear of the other.
      const side = shift ? Math.sign(shift) : Math.abs(ny) >= Math.abs(nx) ? (ny < 0 ? 1 : -1) : (nx > 0 ? 1 : -1);
      const halfW = Math.max(0, ...lines.map(line => svgTextWidth(line, size))) / 2, halfH = size * SVG_LABEL_LEADING * lines.length / 2;
      const offset = 6 + Math.abs(nx) * halfW + Math.abs(ny) * halfH;
      const cx = (first.x + last.x) / 2 + nx * offset * side, cy = (first.y + last.y) / 2 + ny * offset * side;
      grow(cx - halfW, cy - halfH, halfW * 2, halfH * 2);
      const lineHeight = size * SVG_LABEL_LEADING;
      lines.forEach((line, index) => connectorParts.push(`<text x="${svgNumber(cx)}" y="${svgNumber(cy + (index - (lines.length - 1) / 2) * lineHeight)}" font-size="${size}" text-anchor="middle" dominant-baseline="middle" fill="${stroke}">${escape(line)}</text>`));
    }
  }
  const pad = 40, width = Math.max(320, Math.ceil(bounds.right - bounds.left + pad * 2)), height = Math.max(200, Math.ceil(bounds.bottom - bounds.top + pad * 2));
  const body = `<rect width="${width}" height="${height}" fill="#fff"/><g transform="translate(${svgNumber(pad - bounds.left)},${svgNumber(pad - bounds.top)})">${shapeParts.join("")}${connectorParts.join("")}</g>`;
  return page(args.title, body, width, height);
}
// A page that names itself, so its Canvas is called what the agent called it.
function titled(html, title) {
  if (/<title[^>]*>[^<]+<\/title>/i.test(html)) return html;
  const tag = `<title>${escape(title)}</title>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, head => `${head}${tag}`) : `${tag}${html}`;
}
// The file for one call: `args` as the tool's validator returned them, `raw` as the agent sent them.
function fileFor(name, args, raw) {
  const stem = F.slugify(args.artifactId, "picture");
  if (name === "penecho_plot") return { name:`${stem}.explorer.html`, text:plotPage(args) };
  if (name === "penecho_draw") return { name:`${stem}.explorer.html`, text:drawPage(args) };
  for (const type of ["architecture", "sequence", "workflow"]) {
    if (raw[type] && typeof raw[type] === "object") return { name:`${stem}.diagram.json`, text:JSON.stringify({ title:args.title, ...raw[type], type }) };
  }
  return { name:`${stem}.explorer.html`, text:titled(args.html, args.title) };
}

module.exports = { NO_PAGE_TOOLS, PLACE_KEYS, fileFor, plotPage, plotRange, drawPage, compileExpression };
