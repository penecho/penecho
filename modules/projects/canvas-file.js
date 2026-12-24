"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { validateArchitecture, architectureHtml } = require("../../packages/diagrams/architecture/schema.js");
const { validateSequence, sequenceHtml } = require("../../packages/diagrams/sequence/schema.js");
const { validateWorkflow, workflowHtml } = require("../../packages/diagrams/workflow/schema.js");
const { expandSlideCharts } = require("../design/slides.js");
const { isPrototypeHtml } = require("../design/prototype-rules.js");
const { pagePicture, pagePictureChecked, browserPath:chromePath } = require("../browser/page-picture.js");
const NOTE_CARD = require("../../packages/shared/note-card.js");

// Real Canvas files that an agent asks for by writing one small file. PenEcho, not the agent, makes the
// editable Canvas and the picture, so this works from any agent and inside any sandbox, with no browser open.
const SIZE = 20000, TILE = 512, WIDGET_W = 1800, START = 2000, MAX_SOURCE = 512 * 1024;
// What the Canvas keeps in one Widget. It drops anything larger when it opens, so a larger page is refused here, where the agent hears why.
const MAX_EXPLORER = 200000;
// A deck arrives as one file per slide (deck.slide-01.html …) and becomes one Canvas: 16:9 slides in a column, in order.
const SLIDE_FILE = /\.slide-(\d{1,2})\.html$/, SLIDE_W = 1280, SLIDE_H = 720, SLIDE_GAP = 140;
const pictureBase = source => source.replace(/\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/, "");
// Note cards arrive as one file, name.note.json: one note object, or several ({ "cards": [...] } or a list) for flashcards. They stand side by side on one Canvas.
const NOTE_FILE = /\.note\.json$/, MAX_CARDS = 24, CARD_W = 900, CARD_H = 1200, CARD_GAP = 100;
const cardKey = (base, i) => (i ? `${base}#card-${i + 1}` : base);
// Several pictures on one Canvas: `<canvas>+<name>.diagram.json` is drawn as its own Widget onto `<canvas>.penecho.json`.
// Every other source file is drawn onto the Canvas of its own name.
const PLUS = /^(.*\/[^/+]+)\+[^/]+$/;
const canvasBase = source => { const base = pictureBase(source); return PLUS.exec(base)?.[1] || base; };
const slideNumber = source => Number(SLIDE_FILE.exec(source)?.[1] || 0);
const DIAGRAMS = {
  architecture:{ validate:validateArchitecture, html:architectureHtml },
  sequence:{ validate:validateSequence, html:sequenceHtml },
  workflow:{ validate:validateWorkflow, html:workflowHtml },
};
const ARCHITECTURE_NODES = ["frontend", "backend", "database", "cloud", "security", "messagebus", "external"], WORKFLOW_NODES = ["start", "process", "decision", "fork", "join", "end"], EDGE_KINDS = ["call", "data", "config", "optional", "return"];
const hash = text => crypto.createHash("sha256").update(text).digest("hex");
const load = file => import(pathToFileURL(path.join(__dirname, "../../packages/diagrams", file)).href);

// The same layout and drawing code the Canvas uses, so the picture matches what opens.
async function diagramSvg(type, semantic) {
  if (type === "sequence") {
    const [{ layoutSequence }, { renderSvg }] = await Promise.all([load("sequence/layout.mjs"), load("sequence/render.mjs")]);
    const layout = layoutSequence(semantic);
    return { svg:renderSvg(layout), width:layout.width, height:layout.height };
  }
  const ELK = require("elkjs/lib/elk.bundled.js"), elk = new (ELK.default || ELK)();
  const [layouts, { renderSvg }] = await Promise.all([load(`${type}/layout.mjs`), load(`${type}/render.mjs`)]);
  const layout = await (type === "architecture" ? layouts.layoutArchitecture(semantic, elk) : layouts.layoutWorkflow(semantic, elk));
  return { svg:renderSvg(layout), width:layout.width, height:layout.height };
}
async function svgToPng(svg) {
  const sharp = require("sharp");
  return sharp(Buffer.from(svg), { density:144 }).flatten({ background:"#ffffff" }).png({ compressionLevel:9 }).toBuffer();
}
async function previewAsset(png) {
  const sharp = require("sharp");
  const small = await sharp(png).resize(640, 426, { fit:"contain", background:"#ffffff" }).png().toBuffer();
  return { kind:"preview", contentType:"image/png", metadata:{ width:640, height:426 }, dataBase64:small.toString("base64") };
}
function newBundle({ id, name }) {
  const now = Date.now();
  return {
    version:2, bundleVersion:2, mode:"snapshot", formatVersion:1, extensions:{}, id, createdAt:now, updatedAt:now, name,
    manifest:{ format:"penecho-raster-tiles", formatVersion:1, canvasSize:{ width:SIZE, height:SIZE }, tileSize:TILE, view:{ scale:.5, panX:0, panY:0, navigationLocked:false }, animations:[], textBoxes:[], savedAt:new Date(now).toISOString(), extensions:{} },
    assets:[],
  };
}
const validBundle = b => b && b.bundleVersion === 2 && b.mode === "snapshot" && b.formatVersion === 1 && b.manifest?.format === "penecho-raster-tiles" && b.manifest?.formatVersion === 1 && Array.isArray(b.assets);
const widgetId = key => `widget-${BigInt(`0x${hash(`penecho-project-picture:${key}`).slice(0, 12)}`).toString()}`;
const decodeWidget = asset => JSON.parse(Buffer.from(asset.dataBase64, "base64").toString("utf8"));
// Normalize a logical viewport rectangle { x, y, w, h } clamped to the Canvas.
function normalizeBox(box) {
  if (!box || typeof box !== "object") return null;
  const x = Number(box.x), y = Number(box.y), w = Number(box.w), h = Number(box.h);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const left = Math.max(0, Math.min(SIZE - 1, Math.round(x)));
  const top = Math.max(0, Math.min(SIZE - 1, Math.round(y)));
  const right = Math.max(left + 1, Math.min(SIZE, Math.round(x + w)));
  const bottom = Math.max(top + 1, Math.min(SIZE, Math.round(y + h)));
  return { x:left, y:top, w:right - left, h:bottom - top };
}
// Effective saved logical viewport of a bundle: browser-recorded logical viewBox first, then view.region, then derived from scale/pan.
function savedViewOf(bundle, { fallbackWidth = 1100, fallbackHeight = 720 } = {}) {
  if (!bundle || typeof bundle !== "object") return null;
  const fromLines = normalizeBox(linesOf(bundle)?.viewBox);
  if (fromLines) return fromLines;
  const view = bundle.manifest?.view;
  const fromRegion = normalizeBox(view?.region);
  if (fromRegion) return fromRegion;
  if (view && [view.scale, view.panX, view.panY].every(Number.isFinite) && view.scale > 0 && (view.panX !== 0 || view.panY !== 0)) {
    return normalizeBox({
      x:-view.panX / view.scale,
      y:-view.panY / view.scale,
      w:fallbackWidth / view.scale,
      h:fallbackHeight / view.scale,
    });
  }
  return null;
}
function textBoxBoundsOf(tb) {
  if (!tb || typeof tb.text !== "string" || !tb.text.trim() || !Number.isFinite(tb.x) || !Number.isFinite(tb.y)) return null;
  const fontSize = Number.isFinite(tb.fontSize) && tb.fontSize > 0 ? tb.fontSize : 20;
  const wrapW = Number.isFinite(tb.maxWidth) && tb.maxWidth > 0 ? tb.maxWidth : Number.isFinite(tb.w) && tb.w > 0 ? tb.w : 400;
  const lines = wrapRenderLines(tb.text, fontSize, wrapW).slice(0, 200);
  const estW = Math.ceil(Math.max(fontSize, ...lines.map(line => approxTextWidth(line, fontSize))) + 8);
  const estH = Math.ceil(lines.length * fontSize * 1.35 + 8);
  const w = Number.isFinite(tb.w) && tb.w > 0 ? Math.max(tb.w, estW) : estW;
  const h = Number.isFinite(tb.h) && tb.h > 0 ? Math.max(tb.h, estH) : estH;
  return { x:Math.round(tb.x), y:Math.round(tb.y), w:Math.round(w), h:Math.round(h) };
}
function safeViewportRect(view) {
  const v = normalizeBox(view);
  if (!v) return null;
  const sideInset = Math.min(56, Math.round(v.w * 0.05));
  const topInset = Math.min(88, Math.round(v.h * 0.12));
  const bottomInset = Math.min(88, Math.round(v.h * 0.12));
  const w = v.w - sideInset * 2, h = v.h - topInset - bottomInset;
  if (w >= 240 && h >= 180) return { x:v.x + sideInset, y:v.y + topInset, w, h };
  return v;
}
function boxesOverlap(a, b, gap = 0) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}
function collectTaken(bundle, others, ink = undefined) {
  const taken = [];
  for (const w of others || []) if ([w?.x, w?.y, w?.w, w?.h].every(Number.isFinite) && w.w > 0 && w.h > 0) taken.push({ x:w.x, y:w.y, w:w.w, h:w.h });
  for (const tb of bundle.manifest?.textBoxes || []) {
    const box = textBoxBoundsOf(tb);
    if (box) taken.push(box);
  }
  for (const anim of bundle.manifest?.animations || []) if ([anim?.x, anim?.y, anim?.w, anim?.h].every(Number.isFinite) && anim.w > 0 && anim.h > 0) taken.push({ x:anim.x, y:anim.y, w:anim.w, h:anim.h });
  if (ink !== undefined) {
    if (ink && [ink.x, ink.y, ink.w, ink.h].every(Number.isFinite) && ink.w > 0 && ink.h > 0) taken.push({ x:ink.x, y:ink.y, w:ink.w, h:ink.h });
  } else {
    for (const asset of bundle.assets || []) {
      const m = /^(\d+),(\d+)$/.exec(asset?.kind === "tile" ? asset.metadata?.tileKey || "" : "");
      if (m) taken.push({ x:+m[1] * TILE, y:+m[2] * TILE, w:TILE, h:TILE });
    }
  }
  for (const asset of bundle.assets || []) {
    if (asset?.kind === "resource" && asset.metadata?.resourceType === "image") {
      const v = asset.metadata;
      if ([v.x, v.y, v.w, v.h].every(Number.isFinite) && v.w > 0 && v.h > 0) taken.push({ x:v.x, y:v.y, w:v.w, h:v.h });
    }
  }
  return taken;
}
// Largest non-overlapping blank sub-rectangles inside a viewport plus clean spots right beside existing content.
function computeBlankSpots(taken, view) {
  const spots = [];
  const safe = safeViewportRect(view);
  const gap = 48;
  const trimAgainstAll = rect => {
    let cur = normalizeBox(rect);
    if (!cur) return null;
    for (const b of taken) {
      if (!boxesOverlap(cur, b, gap)) continue;
      // Shrink along the side with the smallest loss to stay clear of b.
      const options = [
        { x:cur.x, y:cur.y, w:b.x - gap - cur.x, h:cur.h },
        { x:b.x + b.w + gap, y:cur.y, w:cur.x + cur.w - (b.x + b.w + gap), h:cur.h },
        { x:cur.x, y:cur.y, w:cur.w, h:b.y - gap - cur.y },
        { x:cur.x, y:b.y + b.h + gap, w:cur.w, h:cur.y + cur.h - (b.y + b.h + gap) },
      ].filter(c => c.w >= 240 && c.h >= 180);
      if (!options.length) return null;
      options.sort((a, c) => c.w * c.h - a.w * a.h);
      cur = normalizeBox(options[0]);
      if (!cur) return null;
    }
    return cur;
  };
  const pushUnique = (label, rect, insideViewport) => {
    const clean = trimAgainstAll(rect);
    if (!clean || clean.w < 360 || clean.h < 220) return;
    if (spots.some(s => Math.abs(s.x - clean.x) < 40 && Math.abs(s.y - clean.y) < 40 && Math.abs(s.w - clean.w) < 60 && Math.abs(s.h - clean.h) < 60)) return;
    spots.push({ label, ...clean, insideViewport });
  };
  if (safe) {
    const inView = taken.filter(b => boxesOverlap(safe, b, 0));
    if (!inView.length) {
      pushUnique("viewport-center", safe, true);
    } else {
      let occ = null;
      for (const b of inView) occ = unionBox(occ, intersectBox(b, safe) || b);
      if (occ) {
        const candidates = [
          { label:"viewport-right", rect:{ x:occ.x + occ.w + gap, y:safe.y, w:safe.x + safe.w - (occ.x + occ.w + gap), h:safe.h } },
          { label:"viewport-below", rect:{ x:safe.x, y:occ.y + occ.h + gap, w:safe.w, h:safe.y + safe.h - (occ.y + occ.h + gap) } },
          { label:"viewport-left", rect:{ x:safe.x, y:safe.y, w:occ.x - gap - safe.x, h:safe.h } },
          { label:"viewport-above", rect:{ x:safe.x, y:safe.y, w:safe.w, h:occ.y - gap - safe.y } },
        ].sort((a, b) => (Math.max(0, b.rect.w) * Math.max(0, b.rect.h)) - (Math.max(0, a.rect.w) * Math.max(0, a.rect.h)));
        for (const c of candidates) pushUnique(c.label, c.rect, true);
      }
    }
  }
  let content = null;
  for (const b of taken) content = unionBox(content, b);
  if (content) {
    const spanW = Math.min(1800, Math.max(960, safe ? safe.w : 1200));
    const spanH = Math.min(1200, Math.max(640, safe ? safe.h : 800));
    const alignY = safe ? Math.max(0, Math.min(SIZE - spanH, safe.y)) : Math.max(0, Math.min(SIZE - spanH, content.y));
    const alignX = safe ? Math.max(0, Math.min(SIZE - spanW, safe.x)) : Math.max(0, Math.min(SIZE - spanW, content.x));
    pushUnique("right-of-content", { x:content.x + content.w + 80, y:alignY, w:Math.min(spanW, SIZE - (content.x + content.w + 80) - 40), h:spanH }, false);
    pushUnique("below-content", { x:alignX, y:content.y + content.h + 80, w:spanW, h:Math.min(spanH, SIZE - (content.y + content.h + 80) - 40) }, false);
  } else if (!safe) {
    pushUnique("canvas-start", { x:START, y:START, w:1600, h:1000 }, false);
  }
  return spots.slice(0, 4);
}
// Structured spatial summary for AI agents: live/saved viewport, occupied elements, and verified non-overlapping blank regions.
async function canvasLayout(bundle, liveView = null) {
  if (!validBundle(bundle)) return { viewport:normalizeBox(liveView), ink:null, occupied:[], contentBounds:null, blankSpots:[] };
  const ink = await inkBox(bundle).catch(() => null);
  const viewport = normalizeBox(liveView) || savedViewOf(bundle);
  const occupied = [];
  if (ink) occupied.push({ kind:"ink", x:Math.round(ink.x), y:Math.round(ink.y), w:Math.round(ink.w), h:Math.round(ink.h) });
  for (const asset of bundle.assets || []) {
    if (asset?.kind === "widget" && typeof asset.dataBase64 === "string") {
      try {
        const w = decodeWidget(asset);
        if (w && !w.pending && [w.x, w.y, w.w, w.h].every(Number.isFinite) && w.w > 0 && w.h > 0) {
          occupied.push({ kind:"widget", id:w.id || asset.metadata?.widgetId || "", title:String(w.title || "").slice(0, 80), x:Math.round(w.x), y:Math.round(w.y), w:Math.round(w.w), h:Math.round(w.h) });
        }
      } catch { /* Skip unreadable widget. */ }
    } else if (asset?.kind === "resource" && asset.metadata?.resourceType === "image") {
      const m = asset.metadata;
      if ([m.x, m.y, m.w, m.h].every(Number.isFinite) && m.w > 0 && m.h > 0) {
        occupied.push({ kind:"image", x:Math.round(m.x), y:Math.round(m.y), w:Math.round(m.w), h:Math.round(m.h) });
      }
    }
  }
  for (const tb of bundle.manifest?.textBoxes || []) {
    const box = textBoxBoundsOf(tb);
    if (box) occupied.push({ kind:"text", text:String(tb.text || "").replace(/\s+/g, " ").trim().slice(0, 80), ...box });
  }
  for (const anim of bundle.manifest?.animations || []) {
    if ([anim?.x, anim?.y, anim?.w, anim?.h].every(Number.isFinite) && anim.w > 0 && anim.h > 0) {
      occupied.push({ kind:"animation", x:Math.round(anim.x), y:Math.round(anim.y), w:Math.round(anim.w), h:Math.round(anim.h) });
    }
  }
  let contentBounds = null;
  for (const item of occupied) contentBounds = unionBox(contentBounds, item);
  const blankSpots = computeBlankSpots(occupied, viewport);
  return { viewport, ink, occupied, contentBounds, blankSpots };
}
// A clear spot on the Canvas, so a picture never lands on top of what is already there.
function clearSpot(bundle, others, w, h, view, beside, ink = undefined) {
  const taken = collectTaken(bundle, others, ink);
  const gap = 32;
  const free = spot => spot.x >= 0 && spot.y >= 0 && spot.x + spot.w <= SIZE && spot.y + spot.h <= SIZE
    && !taken.some(b => spot.x < b.x + b.w + gap && spot.x + spot.w + gap > b.x && spot.y < b.y + b.h + gap && spot.y + spot.h + gap > b.y);
  const freeStrict = spot => spot.x >= 0 && spot.y >= 0 && spot.x + spot.w <= SIZE && spot.y + spot.h <= SIZE
    && !taken.some(b => spot.x < b.x + b.w && spot.x + spot.w > b.x && spot.y < b.y + b.h && spot.y + spot.h > b.y);
  const safe = safeViewportRect(view);
  const fitsSafe = p => !safe || (p.x >= safe.x && p.y >= safe.y && p.x + p.w <= safe.x + safe.w && p.y + p.h <= safe.y + safe.h);
  const adjacent = (b, cw, ch) => [{ x:b.x + b.w + 48, y:b.y }, { x:b.x, y:b.y + b.h + 48 }, { x:b.x - cw - 48, y:b.y }, { x:b.x, y:b.y - ch - 48 }];
  const neighbors = beside ? adjacent(beside, w, h).map(p => ({ x:Math.round(p.x), y:Math.round(p.y), w, h })) : [];
  if (safe) {
    const inView = taken.filter(b => boxesOverlap(safe, b, 0));
    if (!inView.length && w <= safe.w && h <= safe.h) {
      const centered = { x:Math.round(safe.x + (safe.w - w) / 2), y:Math.round(safe.y + (safe.h - h) / 2), w, h };
      if (free(centered)) return centered;
    }
    const candidates = [
      ...neighbors,
      ...inView.flatMap(b => adjacent(b, w, h).map(p => ({ x:Math.round(p.x), y:Math.round(p.y), w, h }))),
      { x:Math.round(safe.x + (safe.w - w) / 2), y:Math.round(safe.y + (safe.h - h) / 2), w, h },
      { x:Math.round(safe.x), y:Math.round(safe.y), w, h },
      { x:Math.round(safe.x + safe.w - w), y:Math.round(safe.y), w, h },
      { x:Math.round(safe.x), y:Math.round(safe.y + safe.h - h), w, h },
      { x:Math.round(safe.x + safe.w - w), y:Math.round(safe.y + safe.h - h), w, h },
    ];
    const spot = candidates.find(p => fitsSafe(p) && free(p)) || candidates.find(p => fitsSafe(p) && freeStrict(p));
    if (spot) return spot;
    // If the full size didn't fit inside the safe viewport beside existing content, fit cleanly inside the best blank sub-region of the viewport when legible.
    if (!beside && inView.length) {
      const ratio = w / Math.max(1, h);
      const minW = Math.min(w, 560), minH = Math.min(h, 300);
      const blankInView = computeBlankSpots(taken, view).filter(s => s.insideViewport);
      for (const area of blankInView) {
        const fitW = Math.min(w, Math.floor(area.w), Math.floor(area.h * ratio));
        const fitH = Math.max(1, Math.round(fitW / ratio));
        if (fitW >= minW && fitH >= minH) {
          const fitted = { x:Math.round(area.x + (area.w - fitW) / 2), y:Math.round(area.y + (area.h - fitH) / 2), w:fitW, h:fitH };
          if (freeStrict(fitted)) return fitted;
        }
      }
    }
  }
  const neighbor = neighbors.find(free) || neighbors.find(freeStrict);
  if (neighbor) return neighbor;
  // Beside what is already there, vertically aligned with the user's safe viewport (not raw tile top-edge) so it never clips above the view.
  if (taken.length) {
    const left = Math.min(...taken.map(b => b.x)), top = Math.min(...taken.map(b => b.y)), right = Math.max(...taken.map(b => b.x + b.w)), bottom = Math.max(...taken.map(b => b.y + b.h));
    const preferY = safe ? Math.max(0, Math.min(SIZE - h, Math.round(safe.y + Math.max(0, (safe.h - h) / 2)))) : Math.max(0, Math.min(SIZE - h, top));
    const preferX = safe ? Math.max(0, Math.min(SIZE - w, Math.round(safe.x + Math.max(0, (safe.w - w) / 2)))) : Math.max(0, Math.min(SIZE - w, left));
    const besideContent = [
      { x:Math.round(right + 80), y:preferY, w, h },
      { x:preferX, y:Math.round(bottom + 80), w, h },
      { x:Math.round(right + 120), y:Math.round(top), w, h },
      { x:Math.round(left), y:Math.round(bottom + 120), w, h },
    ];
    for (const spot of besideContent) if (free(spot)) return spot;
    for (const spot of besideContent) if (freeStrict(spot)) return spot;
  }
  for (let row = 0; row < 40; row++) {
    const spot = { x:START, y:START + row * (h + 120), w, h };
    if (freeStrict(spot)) return spot;
  }
  return { x:START, y:START, w, h };
}
// The box around the person's ink, in Canvas units, from the tiles that hold it, each trimmed to its marks. null: nothing drawn.
async function inkBox(bundle) {
  const tiles = (Array.isArray(bundle?.assets) ? bundle.assets : []).filter(a => a?.kind === "tile" && /^\d+,\d+$/.test(a.metadata?.tileKey || "") && typeof a.dataBase64 === "string").slice(0, 400);
  if (!tiles.length) return null;
  const sharp = require("sharp");
  let box = null;
  for (const tile of tiles) {
    const [tx, ty] = tile.metadata.tileKey.split(",").map(Number);
    let part = { x:tx * TILE, y:ty * TILE, w:TILE, h:TILE };
    try {
      const buf = Buffer.from(tile.dataBase64, "base64");
      const { info } = await sharp(buf).ensureAlpha().trim({ threshold:10 }).toBuffer({ resolveWithObject:true });
      part = { x:tx * TILE - (info.trimOffsetLeft || 0), y:ty * TILE - (info.trimOffsetTop || 0), w:info.width, h:info.height };
    } catch {
      try {
        const stats = await sharp(Buffer.from(tile.dataBase64, "base64")).ensureAlpha().stats();
        if ((stats.channels[3]?.max || 0) === 0) continue;
      } catch { /* Keep whole tile fallback if unreadable. */ }
    }
    box = box ? { x:Math.min(box.x, part.x), y:Math.min(box.y, part.y), r:Math.max(box.r, part.x + part.w), b:Math.max(box.b, part.y + part.h) } : { x:part.x, y:part.y, r:part.x + part.w, b:part.y + part.h };
  }
  return box ? { x:box.x, y:box.y, w:box.r - box.x, h:box.b - box.y } : null;
}

const RENDER_ASCII = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const RENDER_WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const RENDER_WORDS = new RegExp(`\\s+|${RENDER_WIDE.source}|(?:(?!${RENDER_WIDE.source})\\S)+`, "gu");
const RENDER_FONT = '"Noto Sans", "WenQuanYi Zen Hei", system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
const escapeSvg = value => String(value).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
const fixedSvg = value => Math.round(value * 100) / 100;
const safeSvgColor = (value, fallback) => typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
function approxTextWidth(text, fontSize) {
  let units = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    units += code >= 32 && code <= 126 ? RENDER_ASCII[code - 32] : RENDER_WIDE.test(ch) ? 1000 : code < 32 ? 0 : 580;
  }
  return units * fontSize / 1000;
}
function wrapRenderLines(text, fontSize, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const part of paragraph.match(RENDER_WORDS) || []) {
      if (approxTextWidth(line + part, fontSize) <= maxWidth) { line += part; continue; }
      if (/^\s+$/.test(part)) { lines.push(line); line = ""; continue; }
      if (line.trim()) lines.push(line.trimEnd());
      line = "";
      for (const ch of part) {
        if (line && approxTextWidth(line + ch, fontSize) > maxWidth) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
function unionBox(a, b) {
  if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite) || b.w <= 0 || b.h <= 0) return a;
  if (!a) return { x:b.x, y:b.y, w:b.w, h:b.h };
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w:Math.max(a.x + a.w, b.x + b.w) - x, h:Math.max(a.y + a.h, b.y + b.h) - y };
}
function intersectBox(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w:r - x, h:btm - y } : null;
}
// Server-side overview PNG from a saved .penecho.json bundle when the browser's 6s idle PNG has not arrived yet (behind: true).
async function renderBundlePng(bundle, { widgetPngs = new Map(), maxDimension = 2048, maxPixels = 2048 * 2048, padding = 64 } = {}) {
  if (!validBundle(bundle)) return null;
  const sharp = require("sharp");
  const canvasW = Math.max(TILE, Number(bundle.manifest?.canvasSize?.width) || SIZE);
  const canvasH = Math.max(TILE, Number(bundle.manifest?.canvasSize?.height) || SIZE);
  const tileSize = Math.max(64, Number(bundle.manifest?.tileSize) || TILE);
  const dark = bundle.manifest?.theme === "dark";
  const paper = dark ? "#141821" : "#ffffff";
  let bounds = null;

  const tileEntries = [];
  for (const tile of (Array.isArray(bundle.assets) ? bundle.assets : []).filter(a => a?.kind === "tile" && /^\d+,\d+$/.test(a.metadata?.tileKey || "") && typeof a.dataBase64 === "string").slice(0, 400)) {
    const [tx, ty] = tile.metadata.tileKey.split(",").map(Number);
    const buf = Buffer.from(tile.dataBase64, "base64");
    const tileBox = { x:tx * tileSize, y:ty * tileSize, w:tileSize, h:tileSize };
    let inkPart = tileBox;
    try {
      const { info } = await sharp(buf).ensureAlpha().trim({ threshold:10 }).toBuffer({ resolveWithObject:true });
      inkPart = { x:tileBox.x - (info.trimOffsetLeft || 0), y:tileBox.y - (info.trimOffsetTop || 0), w:info.width, h:info.height };
    } catch {
      try {
        const stats = await sharp(buf).ensureAlpha().stats();
        if ((stats.channels[3]?.max || 0) === 0) continue;
      } catch { continue; }
    }
    bounds = unionBox(bounds, inkPart);
    tileEntries.push({ buf, box:tileBox });
  }

  const widgets = [];
  for (const asset of (Array.isArray(bundle.assets) ? bundle.assets : []).filter(a => a?.kind === "widget" && typeof a.dataBase64 === "string")) {
    let w;
    try { w = decodeWidget(asset); } catch { continue; }
    if (!w || w.pending || ![w.x, w.y, w.w, w.h].every(Number.isFinite) || w.w <= 0 || w.h <= 0) continue;
    bounds = unionBox(bounds, { x:w.x, y:w.y, w:w.w, h:w.h });
    widgets.push(w);
  }

  const images = [];
  for (const asset of (Array.isArray(bundle.assets) ? bundle.assets : []).filter(a => a?.kind === "resource" && a.metadata?.resourceType === "image" && typeof a.dataBase64 === "string")) {
    const m = asset.metadata || {};
    if (![m.x, m.y, m.w, m.h].every(Number.isFinite) || m.w <= 0 || m.h <= 0) continue;
    bounds = unionBox(bounds, { x:m.x, y:m.y, w:m.w, h:m.h });
    images.push({ buf:Buffer.from(asset.dataBase64, "base64"), x:m.x, y:m.y, w:m.w, h:m.h });
  }

  const textItems = [];
  for (const tb of Array.isArray(bundle.manifest?.textBoxes) ? bundle.manifest.textBoxes : []) {
    if (!tb || typeof tb.text !== "string" || !tb.text.trim() || !Number.isFinite(tb.x) || !Number.isFinite(tb.y)) continue;
    const fontSize = Number.isFinite(tb.fontSize) && tb.fontSize > 0 ? tb.fontSize : 20;
    const wrapW = Number.isFinite(tb.maxWidth) && tb.maxWidth > 0 ? tb.maxWidth : Number.isFinite(tb.w) && tb.w > 0 ? tb.w : 400;
    const lines = wrapRenderLines(tb.text, fontSize, wrapW).slice(0, 200);
    const estW = Math.ceil(Math.max(fontSize, ...lines.map(line => approxTextWidth(line, fontSize))) + 8);
    const estH = Math.ceil(lines.length * fontSize * 1.35 + 8);
    const w = Number.isFinite(tb.w) && tb.w > 0 ? Math.max(tb.w, estW) : estW;
    const h = Number.isFinite(tb.h) && tb.h > 0 ? Math.max(tb.h, estH) : estH;
    bounds = unionBox(bounds, { x:tb.x, y:tb.y, w, h });
    textItems.push({ x:tb.x, y:tb.y, w, h, fontSize, color:tb.color, lines });
  }

  const animations = [];
  for (const anim of Array.isArray(bundle.manifest?.animations) ? bundle.manifest.animations : []) {
    if (!anim || ![anim.x, anim.y, anim.w, anim.h].every(Number.isFinite) || anim.w <= 0 || anim.h <= 0) continue;
    bounds = unionBox(bounds, { x:anim.x, y:anim.y, w:anim.w, h:anim.h });
    animations.push(anim);
  }

  if (!bounds) return null;
  const left = Math.max(0, Math.floor(bounds.x) - padding), top = Math.max(0, Math.floor(bounds.y) - padding);
  const right = Math.min(canvasW, Math.ceil(bounds.x + bounds.w) + padding), bottom = Math.min(canvasH, Math.ceil(bounds.y + bounds.h) + padding);
  const region = { x:left, y:top, w:Math.max(1, right - left), h:Math.max(1, bottom - top) };
  const scale = Math.min(1, maxDimension / region.w, maxDimension / region.h, Math.sqrt(maxPixels / (region.w * region.h)));
  const width = Math.max(1, Math.round(region.w * scale)), height = Math.max(1, Math.round(region.h * scale));
  const svgLayer = body => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${region.x} ${region.y} ${region.w} ${region.h}" preserveAspectRatio="none" font-family='${RENDER_FONT}'>${body}</svg>`);
  const px = v => fixedSvg(v / scale);
  const layers = [], outlines = [];

  for (const anim of animations) {
    if (!intersectBox(anim, region)) continue;
    outlines.push(`<rect x="${anim.x}" y="${anim.y}" width="${anim.w}" height="${anim.h}" rx="${px(8)}" fill="${dark ? "#1e293b" : "#f8fafc"}" stroke="#94a3b8" stroke-width="${px(1.5)}" stroke-dasharray="${px(6)} ${px(4)}"/>`);
  }

  for (const w of widgets) {
    const cut = intersectBox(w, region);
    if (!cut) continue;
    let wPng = widgetPngs instanceof Map ? widgetPngs.get(w.id) : null;
    if (!wPng && typeof w.sourceFormat === "string" && typeof w.copyText === "string") {
      const diagType = /^penecho-(architecture|sequence|workflow)\+json$/.exec(w.sourceFormat)?.[1];
      if (diagType && DIAGRAMS[diagType]) {
        try {
          const parsed = JSON.parse(w.copyText);
          const { svg } = await diagramSvg(diagType, DIAGRAMS[diagType].validate({ version:1, ...parsed }));
          wPng = await svgToPng(svg);
        } catch { /* Outline fallback below. */ }
      }
    }
    if (wPng) {
      try {
        const dstL = Math.round((w.x - region.x) * scale), dstT = Math.round((w.y - region.y) * scale);
        const dstW = Math.max(1, Math.round(w.w * scale)), dstH = Math.max(1, Math.round(w.h * scale));
        if (dstL >= 0 && dstT >= 0 && dstL + dstW <= width && dstT + dstH <= height) {
          const input = await sharp(wPng).resize(dstW, dstH, { fit:"fill" }).png().toBuffer();
          layers.push({ input, left:dstL, top:dstT });
          continue;
        }
      } catch { /* Outline fallback below. */ }
    }
    const title = String(w.title || "Widget").replace(/\s+/g, " ").trim(), room = Math.max(0, Math.floor((w.w * scale - 24) / 8));
    outlines.push(`<rect x="${w.x}" y="${w.y}" width="${w.w}" height="${w.h}" rx="${px(8)}" fill="${dark ? "#1e293b" : "#f8fafc"}" stroke="#94a3b8" stroke-width="${px(1.5)}"/>`);
    if (room > 2) outlines.push(`<text x="${fixedSvg(w.x + 12 / scale)}" y="${fixedSvg(w.y + 24 / scale)}" font-size="${px(14)}" font-weight="600" fill="${dark ? "#e2e8f0" : "#334155"}">${escapeSvg(title.length > room ? `${title.slice(0, room - 1)}…` : title)}</text>`);
  }
  if (outlines.length) layers.push({ input:svgLayer(outlines.join("")), left:0, top:0 });

  for (const img of images) {
    if (!intersectBox(img, region)) continue;
    try {
      const dstL = Math.round((img.x - region.x) * scale), dstT = Math.round((img.y - region.y) * scale);
      const dstW = Math.max(1, Math.round(img.w * scale)), dstH = Math.max(1, Math.round(img.h * scale));
      let full = await sharp(img.buf).resize(dstW, dstH, { fit:"fill" }).png().toBuffer();
      let leftPx = dstL, topPx = dstT;
      if (dstL < 0 || dstT < 0 || dstL + dstW > width || dstT + dstH > height) {
        const exL = Math.max(0, -dstL), exT = Math.max(0, -dstT);
        const exW = Math.min(dstW - exL, width - Math.max(0, dstL)), exH = Math.min(dstH - exT, height - Math.max(0, dstT));
        if (exW < 1 || exH < 1) continue;
        full = await sharp(full).extract({ left:exL, top:exT, width:exW, height:exH }).png().toBuffer();
        leftPx = Math.max(0, dstL); topPx = Math.max(0, dstT);
      }
      layers.push({ input:full, left:leftPx, top:topPx });
    } catch { /* Unreadable image resource skipped. */ }
  }

  for (const { buf, box } of tileEntries) {
    const cut = intersectBox(box, region);
    if (!cut) continue;
    const dstL = Math.round((cut.x - region.x) * scale), dstT = Math.round((cut.y - region.y) * scale);
    const dstW = Math.min(width - dstL, Math.round((cut.x + cut.w - region.x) * scale) - dstL);
    const dstH = Math.min(height - dstT, Math.round((cut.y + cut.h - region.y) * scale) - dstT);
    if (dstW < 1 || dstH < 1 || dstL < 0 || dstT < 0) continue;
    try {
      let pipe = sharp(buf).ensureAlpha();
      if (cut.w !== box.w || cut.h !== box.h) pipe = pipe.extract({ left:cut.x - box.x, top:cut.y - box.y, width:cut.w, height:cut.h });
      if (dstW !== cut.w || dstH !== cut.h) pipe = pipe.resize(dstW, dstH, { fit:"fill" });
      layers.push({ input:await pipe.png().toBuffer(), left:dstL, top:dstT });
    } catch { /* Corrupt tile skipped. */ }
  }

  if (textItems.length) {
    const defaultText = dark ? "#f1f5f9" : "#1f2937";
    const texts = textItems.filter(tb => intersectBox(tb, region)).map(tb => {
      const row = tb.fontSize * 1.35;
      return `<text font-size="${fixedSvg(tb.fontSize)}" fill="${safeSvgColor(tb.color, defaultText)}">${tb.lines.map((line, i) => `<tspan x="${fixedSvg(tb.x + 2)}" y="${fixedSvg(tb.y + 2 + i * row + tb.fontSize * 0.98)}">${escapeSvg(line)}</tspan>`).join("")}</text>`;
    });
    if (texts.length) layers.push({ input:svgLayer(texts.join("")), left:0, top:0 });
  }

  return sharp({ create:{ width, height, channels:4, background:paper } }).composite(layers).png({ compressionLevel:6 }).toBuffer();
}
// True when every non-pending Widget on the bundle has a raster PNG or built-in diagram renderer,
// so renderBundlePng will not replace any existing Widget with a blank outline box.
function widgetsRenderable(bundle, widgetPngs = new Map()) {
  if (!validBundle(bundle)) return false;
  for (const asset of (Array.isArray(bundle.assets) ? bundle.assets : []).filter(a => a?.kind === "widget" && typeof a.dataBase64 === "string")) {
    let w;
    try { w = decodeWidget(asset); } catch { return false; }
    if (!w || w.pending || ![w.x, w.y, w.w, w.h].every(Number.isFinite) || w.w <= 0 || w.h <= 0) continue;
    if (widgetPngs instanceof Map && widgetPngs.get(w.id)) continue;
    const diagType = typeof w.sourceFormat === "string" && typeof w.copyText === "string"
      ? /^penecho-(architecture|sequence|workflow)\+json$/.exec(w.sourceFormat)?.[1]
      : "";
    if (diagType && DIAGRAMS[diagType]) continue;
    return false;
  }
  return true;
}
// Adds the picture's Widget, or updates it in place. Everything else on that Canvas stays as it is.
function putWidget(bundle, { key, id = widgetId(key), title, html, contentW, contentH, sourceFormat, frameworkVersion, copyText, copyLabel, at, width = WIDGET_W, placement = {} }) {
  const index = bundle.assets.findIndex(a => a.kind === "widget" && a.metadata?.widgetId === id);
  const others = bundle.assets.filter((a, i) => a.kind === "widget" && i !== index).map(decodeWidget), existing = index >= 0 ? decodeWidget(bundle.assets[index]) : null;
  const { spot:explicit, view, beside, ink, width:requestedWidth } = placement;
  const safeView = view ? safeViewportRect(view) : null;
  width = explicit?.w || beside?.w || (Number.isFinite(requestedWidth) && requestedWidth >= 120 ? Math.round(requestedWidth) : 0) || width;
  if (!explicit && !requestedWidth && safeView && !beside) {
    const maxW = Math.min(width, Math.floor(safeView.w * 0.90), Math.floor(safeView.h * 0.90 * contentW / contentH));
    width = Math.max(Math.min(contentW, 560, Math.floor(safeView.w * 0.90)), Math.min(width, maxW));
    width = Math.max(120, width);
  }
  const h = !explicit && beside ? beside.h : Math.max(1, Math.round(width * contentH / contentW));
  const spot = existing ? { x:existing.x, y:existing.y, w:existing.w, h:existing.h }
    : explicit ? { x:Math.max(0, Math.min(explicit.x, SIZE - width)), y:Math.max(0, Math.min(explicit.y, SIZE - h)), w:width, h }
    : at ? { ...at(h), w:width, h } : clearSpot(bundle, others, width, h, view, beside, ink);
  // A page in place of a diagram, or of anything else the Canvas knew how to copy, is a page now.
  const kept = existing && !sourceFormat ? (({ sourceFormat:_f, frameworkVersion:_v, copyLabel:_l, ...rest }) => rest)(existing) : existing;
  const widget = { ...(kept || {}), id, widgetType:"html_widget", pluginId:"general", ...spot, contentW:existing?.contentW || contentW, contentH:existing?.contentH || contentH, title:String(title).slice(0, 120), refreshSeconds:0, html, ...(sourceFormat ? { sourceFormat } : {}), ...(frameworkVersion ? { frameworkVersion } : {}), ...(copyLabel ? { copyLabel } : {}) };
  if (copyText && copyText.length <= 16000) widget.copyText = copyText; else delete widget.copyText;
  const asset = { kind:"widget", contentType:"application/json", metadata:{ widgetId:id, pluginId:"general" }, dataBase64:Buffer.from(JSON.stringify(widget)).toString("base64") };
  if (index >= 0) bundle.assets[index] = asset; else bundle.assets.push(asset);
  return widget;
}
// What PenEcho Lines keeps in a Canvas file about itself, in a field older versions ignore and the Canvas page hands back as it read it.
// `sources` says which text each agent-made Widget was last drawn from: { widgetId: sha256 of the source file }.
// `behind`: the Canvas's picture (<canvas>.png) does not show all of it yet, so the page that opens it next draws that picture again.
const LINES = "penecho.lines";
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const linesOf = bundle => (plain(bundle?.manifest?.extensions?.[LINES]) ? bundle.manifest.extensions[LINES] : null);
function linesFor(bundle) {
  if (!plain(bundle.manifest)) bundle.manifest = {};
  if (!plain(bundle.manifest.extensions)) bundle.manifest.extensions = {};
  if (!plain(bundle.manifest.extensions[LINES])) bundle.manifest.extensions[LINES] = {};
  return bundle.manifest.extensions[LINES];
}
const sourcesOf = bundle => (plain(linesOf(bundle)?.sources) ? linesOf(bundle).sources : null);
const sourceKey = source => (SLIDE_FILE.test(source) ? `${pictureBase(source)}#slide-${slideNumber(source)}` : pictureBase(source));
// A Widget drawn on the Canvas itself (by Canvas AI or by hand) has no file of its own. Written out as `<canvas>+widget-12.explorer.html`
// (or .diagram.json), that file is the Widget's: sending it back changes that Widget where it stands, and never adds one (R9).
const OWN_WIDGET = /\+(widget-\d{1,15})$/;
const namedWidget = source => (SLIDE_FILE.test(source) || NOTE_FILE.test(source) ? "" : OWN_WIDGET.exec(pictureBase(source))?.[1] || "");
const sourceWidgetId = source => namedWidget(source) || widgetId(sourceKey(source));
function recordSource(bundle, id, text) {
  const lines = linesFor(bundle);
  if (!plain(lines.sources)) lines.sources = {};
  lines.sources[id] = hash(text);
}
const widgetAsset = (bundle, id) => bundle.assets.find(a => a?.kind === "widget" && a.metadata?.widgetId === id);
// A Canvas that holds nothing drawn yet (no ink tiles, Widgets, images, text boxes or animations).
const emptyBundle = bundle => !bundle || (Array.isArray(bundle.assets) && bundle.assets.every(a => a?.kind === "preview") && !bundle.manifest?.textBoxes?.length && !bundle.manifest?.animations?.length);
// A Widget that is all its Canvas holds: no ink, words, pictures or other Widgets. Its picture is then the Canvas's picture too.
const onlyWidget = (bundle, id) => bundle.assets.every(a => a?.kind === "preview" || (a?.kind === "widget" && a.metadata?.widgetId === id)) && !bundle.manifest.textBoxes?.length && !bundle.manifest.animations?.length;
// Whether a Canvas already holds a source file as it is written now. null: the Canvas was made before this was kept, so only the old way of telling is left.
function sourceApplied({ sources, widgets }, source, made) {
  const id = sourceWidgetId(source);
  if (sources && typeof sources[id] === "string") return sources[id] === made;
  if (sources && !widgets.includes(id)) return false;
  return null;
}
// A page saves the Canvas as it last read it. What an agent drew since then is in the folder's copy, so each such Widget
// goes into what the page saves, where and as large as the page has it. A Widget whose source did not change is the page's.
function keepSources(incoming, disk) {
  const mine = sourcesOf(disk), changed = [];
  if (!mine || !Array.isArray(incoming?.assets) || !Array.isArray(disk.assets)) return changed;
  const theirs = sourcesOf(incoming) || {};
  for (const [id, made] of Object.entries(mine)) {
    if (theirs[id] === made) continue;
    const asset = widgetAsset(disk, id), at = incoming.assets.findIndex(a => a?.kind === "widget" && a.metadata?.widgetId === id);
    if (asset) {
      let widget;
      try { widget = decodeWidget(asset); } catch { continue; }
      if (at >= 0) { try { const { x, y, w, h } = decodeWidget(incoming.assets[at]); if ([x, y, w, h].every(Number.isFinite)) Object.assign(widget, { x, y, w, h }); } catch { /* The folder's place for it stands. */ } }
      const next = { ...asset, dataBase64:Buffer.from(JSON.stringify(widget)).toString("base64") };
      if (at >= 0) incoming.assets[at] = next; else incoming.assets.push(next);
      changed.push(widget);
    }
    const lines = linesFor(incoming);
    if (!plain(lines.sources)) lines.sources = {};
    lines.sources[id] = made;
  }
  return changed;
}
// A name given outside the page (Rename) stays until a page that has read it saves another.
function keepName(incoming, disk) {
  const given = linesOf(disk)?.name;
  if (typeof given !== "string" || !given || linesOf(incoming)?.name === given) return "";
  incoming.name = String(disk.name || given);
  linesFor(incoming).name = given;
  return incoming.name;
}
function nameBundle(bundle, name) {
  bundle.name = name;
  linesFor(bundle).name = name;
}
// Widget ids come from where the source file is. When a Canvas and its source files move together, its Widgets keep being theirs.
// `names` are the `+<name>` parts of the other pictures drawn onto it.
function rekeySources(bundle, fromBase, toBase, names = []) {
  if (fromBase === toBase || !Array.isArray(bundle?.assets)) return bundle;
  const ids = new Map();
  for (const [from, to] of [[fromBase, toBase], ...names.map(name => [`${fromBase}+${name}`, `${toBase}+${name}`])]) {
    ids.set(widgetId(from), widgetId(to));
    for (let n = 0; n < 100; n++) ids.set(widgetId(`${from}#slide-${n}`), widgetId(`${to}#slide-${n}`));
    for (let n = 2; n <= MAX_CARDS; n++) ids.set(widgetId(`${from}#card-${n}`), widgetId(`${to}#card-${n}`));
  }
  bundle.assets = bundle.assets.map(asset => {
    const next = asset?.kind === "widget" ? ids.get(asset.metadata?.widgetId) : null;
    if (!next) return asset;
    try { return { ...asset, metadata:{ ...asset.metadata, widgetId:next }, dataBase64:Buffer.from(JSON.stringify({ ...decodeWidget(asset), id:next })).toString("base64") }; } catch { return asset; }
  });
  const sources = sourcesOf(bundle);
  if (sources) linesFor(bundle).sources = Object.fromEntries(Object.entries(sources).map(([id, made]) => [ids.get(id) || id, made]));
  return bundle;
}
// The small picture every Canvas file carries, as a PNG. It stands in for a Canvas nobody has opened in the project yet.
async function previewPng(bundle) {
  const asset = Array.isArray(bundle?.assets) ? bundle.assets.find(a => a?.kind === "preview" && typeof a.dataBase64 === "string") : null;
  if (!asset) return null;
  const bytes = Buffer.from(asset.dataBase64, "base64");
  if (bytes.subarray(0, 4).toString("latin1") === "\x89PNG") return bytes;
  try { return await require("sharp")(bytes).png().toBuffer(); } catch { return null; }
}
// A new Canvas opens looking at its picture, not at an empty stretch of paper.
function frameFirst(bundle, existing, widget) {
  if (!existing) bundle.manifest.view = { region:{ x:widget.x - 80, y:widget.y - 80, w:widget.w + 160, h:widget.h + 160 }, navigationLocked:false };
}
function setPreview(bundle, preview) {
  bundle.assets = [...bundle.assets.filter(a => a.kind !== "preview"), preview];
  bundle.updatedAt = Date.now();
  bundle.manifest.savedAt = new Date(bundle.updatedAt).toISOString();
}
// A page has no picture until something draws it: PenEcho's own Chromium in the desktop app, else an installed browser, cut off from the network.
const screenshot = (html, size) => pagePicture(html, size);
// The Canvas draws a page with a large default text size on html and body, put after the page's own styles (widget-host.js), so a body font-size
// of the page's own never holds. The picture is drawn the same way, at the Widget's size: it is what opens, not a nicer first look that changes when the Canvas does.
const CANVAS_BASE = "<style>html,body{font-size:clamp(36px,1.2cqw,52px)}</style>";
const inCanvas = html => (isPrototypeHtml(html) ? html : /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${CANVAS_BASE}</head>`) : `${CANVAS_BASE}${html}`);
const placeCard = title => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750" viewBox="0 0 1200 750"><rect width="1200" height="750" fill="#f8f9fb"/><text x="600" y="375" text-anchor="middle" font-family="Arial, sans-serif" font-size="44" fill="#20242c">${String(title).replace(/[<&>]/g, c => ({ "<":"&lt;", "&":"&amp;", ">":"&gt;" }[c]))}</text></svg>`;
const pageTitle = (html, fallback) => (/<title[^>]*>([^<]{1,120})<\/title>/i.exec(html)?.[1] || fallback).trim();
const nice = name => name.replace(/[-_]+/g, " ").replace(/^./, c => c.toUpperCase());

// Turns one agent's file into `<name>.penecho.json` and `<name>.png` beside it.
// Whether a file can become a picture, and why not, without drawing it.
function checkPicture(source, text, { baseDir = "", cacheDir = "", pptxCacheDir = "" } = {}) {
  if (NOTE_FILE.test(source)) {
    if (text.length > NOTE_CARD.MAX_SOURCE_CHARS) throw Error("The note file is too large.");
    let raw; try { raw = JSON.parse(text); } catch (error) { throw Error(`It is not valid JSON: ${error.message}`); }
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.cards) ? raw.cards : [raw];
    if (!list.length) throw Error('A note file needs one note object, or "cards" with 1 to 24 of them.');
    if (list.length > MAX_CARDS) throw Error(`At most ${MAX_CARDS} cards go in one note file; split them over two files.`);
    return { notes:list.map((card, i) => { try { return NOTE_CARD.normalize({ ...card, source:{ kind:"agent" } }); } catch (error) { throw Error(`${list.length > 1 ? `Card ${i + 1}: ` : ""}${error.message}`); } }) };
  }
  if (source.endsWith(".diagram.json")) {
    if (text.length > MAX_SOURCE) throw Error("The diagram file is too large.");
    let raw; try { raw = JSON.parse(text); } catch (error) { throw Error(`It is not valid JSON: ${error.message}`); }
    const { type, ...rest } = raw || {};
    if (!Object.hasOwn(DIAGRAMS, type)) throw Error('"type" must be architecture, sequence or workflow.');
    return { type, semantic:DIAGRAMS[type].validate({ version:1, ...rest }) };
  }
  if (SLIDE_FILE.test(source) && !/data-penecho-slide/i.test(text)) throw Error('A slide needs data-penecho-slide on its root element. Follow the slide rules in ppt-slides.md.');
  text = expandSlideCharts(text, { baseDir, cacheDir, pptxCacheDir });
  if (text.length > MAX_EXPLORER) throw Error(`The page is too large: ${text.length} characters, and a Canvas holds ${MAX_EXPLORER}. Make it smaller, for example with smaller pictures or less data.`);
  if (!/<[a-z]/i.test(text)) throw Error("It is not an HTML page.");
  return {};
}
// Agents guess at small things, such as a node type of their own, and may be gone before anyone can tell them. A picture is worth more than that detail.
function relaxPicture(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(raw?.nodes)) return null;
  for (const node of raw.nodes) {
    if (raw.type === "architecture" && node?.type !== undefined && !ARCHITECTURE_NODES.includes(node.type)) delete node.type;
    if (raw.type === "workflow" && !WORKFLOW_NODES.includes(node?.type)) node.type = "process";
  }
  for (const edge of Array.isArray(raw.edges) ? raw.edges : []) if (raw.type === "architecture" && edge?.kind !== undefined && !EDGE_KINDS.includes(edge.kind)) delete edge.kind;
  return JSON.stringify(raw);
}
async function renderPagePicture(renderPage, html, size, check) {
  if (typeof renderPage !== "function") {
    if (check) return pagePictureChecked(html, size);
    return { png:await screenshot(html, size), checks:null };
  }
  const out = await renderPage(html, size, { check:Boolean(check) });
  if (Buffer.isBuffer(out)) return { png:out, checks:null };
  if (out && typeof out === "object") return { png:out.png || null, checks:check ? out.checks ?? null : null };
  return { png:null, checks:null };
}
async function makePicture({ source, text, existing, name, placement = {}, renderPage = null, baseDir = "", cacheDir = "", pptxCacheDir = "" }) {
  const base = pictureBase(source);
  let bundle = null;
  if (existing) { try { bundle = JSON.parse(existing); } catch { /* A broken Canvas file is replaced below only if there is none. */ } if (!validBundle(bundle)) throw Error(`${base}.penecho.json is not a Canvas file PenEcho can update.`); }
  if (bundle && placement && !placement.spot && !placement.beside) {
    const resolvedView = placement.view || savedViewOf(bundle);
    const resolvedInk = placement.ink !== undefined ? placement.ink : await inkBox(bundle).catch(() => null);
    placement = { ...placement, ...(resolvedView ? { view:resolvedView } : {}), ink:resolvedInk };
  }
  let title, png = null, rendered = true, checks = null;
  const { type, semantic, notes } = checkPicture(source, text, { baseDir, cacheDir, pptxCacheDir });
  if (notes) {
    title = notes.length > 1 ? nice(name.replace(NOTE_FILE, "")) : notes[0].title;
    const first = NOTE_CARD.documentFor(notes[0]);
    ({ png } = await renderPagePicture(renderPage, first, { width:CARD_W, height:CARD_H }, false));
    rendered = Boolean(png);
    png ||= await svgToPng(placeCard(notes[0].title));
    bundle ||= newBundle({ id:`lines-${hash(base).slice(0, 24)}`, name:title });
    // Fewer cards than last time: the ones left over go.
    const gone = new Set(Array.from({ length:MAX_CARDS - notes.length }, (_, k) => widgetId(cardKey(base, notes.length + k))));
    bundle.assets = bundle.assets.filter(a => !(a.kind === "widget" && gone.has(a.metadata?.widgetId)));
    const placed = notes.map((note, i) => putWidget(bundle, { key:cardKey(base, i), title:note.title, html:i ? NOTE_CARD.documentFor(note) : first, contentW:CARD_W, contentH:CARD_H, width:CARD_W, sourceFormat:NOTE_CARD.FORMAT, frameworkVersion:NOTE_CARD.FRAMEWORK_VERSION, copyText:NOTE_CARD.formatSource(note), copyLabel:NOTE_CARD.COPY_LABEL, at:() => ({ x:START + i * (CARD_W + CARD_GAP), y:START }), placement:i === 0 && placement.spot ? { spot:placement.spot } : {} }));
    if (!existing) { const last = placed[placed.length - 1]; bundle.manifest.view = { region:{ x:placed[0].x - 80, y:placed[0].y - 80, w:last.x + last.w - placed[0].x + 160, h:CARD_H + 160 }, navigationLocked:false }; }
  } else if (source.endsWith(".diagram.json")) {
    const { svg, width, height } = await diagramSvg(type, semantic);
    png = await svgToPng(svg);
    title = semantic.title;
    bundle ||= newBundle({ id:`lines-${hash(base).slice(0, 24)}`, name:title });
    const contentW = Math.max(900, Math.min(2400, Math.round(width) + 48)), contentH = Math.max(420, Math.min(Math.floor(contentW * 2600 / 1800), Math.round(height) + 120));
    const widget = putWidget(bundle, { key:base, id:sourceWidgetId(source), title, placement, html:DIAGRAMS[type].html(semantic), contentW, contentH, sourceFormat:`penecho-${type}+json`, copyText:JSON.stringify(semantic, null, 2) });
    frameFirst(bundle, existing, widget);
  } else if (SLIDE_FILE.test(source)) {
    const number = slideNumber(source), html = expandSlideCharts(text, { baseDir, cacheDir, pptxCacheDir }), deck = /\bdata-penecho-deck\s*=\s*["']([^"']{1,120})["']/i.exec(html)?.[1] || nice(name.replace(SLIDE_FILE, "").replace(/\.slide-\d{1,2}$/, ""));
    title = deck;
    // Every slide is drawn, but only the first one becomes the deck's picture.
    if (number === 1 || !existing) {
      ({ png } = await renderPagePicture(renderPage, html, { width:SLIDE_W, height:SLIDE_H }, false));
      rendered = Boolean(png);
      png ||= await svgToPng(placeCard(deck));
    }
    bundle ||= newBundle({ id:`lines-${hash(base).slice(0, 24)}`, name:deck });
    const widget = putWidget(bundle, { key:`${base}#slide-${number}`, title:`${String(number).padStart(2, "0")} · ${pageTitle(html, `Slide ${number}`)}`, html, contentW:SLIDE_W, contentH:SLIDE_H, at:h => ({ x:START, y:START + (number - 1) * (h + SLIDE_GAP) }), placement:{ spot:placement.spot } });
    if (!existing || number === 1) bundle.manifest.view = { region:{ x:widget.x - 80, y:widget.y - 80, w:widget.w + 160, h:widget.h + 160 }, navigationLocked:false };
  } else {
    const own = bundle ? widgetAsset(bundle, sourceWidgetId(source)) : null;
    let ownTitle = "";
    try { ownTitle = own ? String(decodeWidget(own).title || "") : ""; } catch { /* Named below. */ }
    title = pageTitle(text, ownTitle || nice(name));
    // A design prototype is also measured for the layout defects its small picture hides.
    ({ png, checks } = await renderPagePicture(renderPage, inCanvas(text), { width:1200, height:750 }, isPrototypeHtml(text)));
    rendered = Boolean(png);
    png ||= await svgToPng(placeCard(title));
    bundle ||= newBundle({ id:`lines-${hash(base).slice(0, 24)}`, name:title });
    frameFirst(bundle, existing, putWidget(bundle, { key:base, id:sourceWidgetId(source), title, placement, html:text, contentW:1200, contentH:750 }));
  }
  // Which text this Widget was drawn from, so the same file is not drawn again over what someone changed on the Canvas.
  recordSource(bundle, sourceWidgetId(source), text);
  if (png) setPreview(bundle, await previewAsset(png));
  else { bundle.updatedAt = Date.now(); bundle.manifest.savedAt = new Date(bundle.updatedAt).toISOString(); }
  return { base, title, png, rendered, checks, bundle };
}
// Whether this slide is already on its deck's Canvas exactly as written, so it need not be drawn again.
function slideUnchanged(existing, source, text, { baseDir = "", cacheDir = "", pptxCacheDir = "" } = {}) {
  let bundle;
  try { bundle = JSON.parse(existing); } catch { return false; }
  if (!validBundle(bundle)) return false;
  const id = widgetId(`${pictureBase(source)}#slide-${slideNumber(source)}`), asset = bundle.assets.find(a => a.kind === "widget" && a.metadata?.widgetId === id);
  try { return Boolean(asset) && decodeWidget(asset).html === expandSlideCharts(text, { baseDir, cacheDir, pptxCacheDir }); } catch { return false; }
}

// The slides on a Canvas (Widgets marked data-penecho-slide), in reading order: deck by deck in the order they first
// appear, and inside a deck rows from top to bottom, left to right in a row, as the Canvas orders a deck.
const SLIDE_MARK = /\bdata-penecho-slide\b/i, MAX_SLIDES = 120;
const deckName = html => /\bdata-penecho-deck\s*=\s*["']([^"']{1,120})["']/i.exec(html)?.[1] || "";
function canvasSlides(text) {
  let bundle = text;
  if (typeof text === "string") { try { bundle = JSON.parse(text); } catch { return []; } }
  if (!validBundle(bundle)) return [];
  const slides = [];
  for (const asset of bundle.assets) {
    if (asset?.kind !== "widget" || typeof asset.dataBase64 !== "string") continue;
    let widget;
    try { widget = decodeWidget(asset); } catch { continue; }
    if (!widget || widget.pending || typeof widget.html !== "string" || !SLIDE_MARK.test(widget.html) || widget.html.length > MAX_EXPLORER) continue;
    slides.push({ title:String(widget.title || "").slice(0, 120), html:widget.html, deck:deckName(widget.html), x:Number(widget.x) || 0, y:Number(widget.y) || 0, h:Number(widget.h) || SLIDE_H });
  }
  const row = Math.max(1, Math.min(...slides.map(slide => slide.h), SLIDE_H) * 0.5), byPlace = (a, b) => Math.round((a.y - b.y) / row) || a.x - b.x || a.y - b.y;
  slides.sort(byPlace);
  const decks = [...new Set(slides.map(slide => slide.deck))];
  return slides.sort((a, b) => decks.indexOf(a.deck) - decks.indexOf(b.deck) || byPlace(a, b)).slice(0, MAX_SLIDES).map(({ title, html, deck }) => ({ title, html, deck }));
}

// The Widgets on a Canvas that have no file to change them by, each with the file that would be theirs: a diagram's JSON, or any other page's HTML.
// Note cards are left out: their HTML is made from the card. `has(id)`: a file the Canvas is drawn from already makes that Widget.
const DIAGRAM_FORMAT = /^penecho-(architecture|sequence|workflow)\+json$/;
function widgetFiles(bundle, base, has = () => false) {
  if (!validBundle(bundle)) return [];
  const out = [];
  for (const asset of bundle.assets) {
    const id = asset?.kind === "widget" ? asset.metadata?.widgetId : "";
    if (!id || !/^widget-\d{1,15}$/.test(id) || has(id)) continue;
    let widget;
    try { widget = decodeWidget(asset); } catch { continue; }
    if (!widget || widget.pending || typeof widget.html !== "string" || !widget.html || widget.sourceFormat === NOTE_CARD.FORMAT) continue;
    const type = DIAGRAM_FORMAT.exec(widget.sourceFormat || "")?.[1];
    let text = "";
    if (type && typeof widget.copyText === "string") { try { const { version:_v, ...semantic } = JSON.parse(widget.copyText); text = JSON.stringify({ type, ...semantic }, null, 2); } catch { /* Its page, then. */ } }
    const source = text ? `${base}+${id}.diagram.json` : `${base}+${id}.explorer.html`;
    if (!text) text = widget.html;
    if (text.length > MAX_EXPLORER) continue;
    out.push({ id, title:String(widget.title || "").replace(/\s+/g, " ").trim().slice(0, 120), source, text });
  }
  return out;
}

// Compact signatures of a Canvas bundle's visual content, computed once per file version (cached by mtime + size).
// `contentSig` covers non-source-managed visual content (native ink tiles, images, text boxes, animations, unmanaged widgets).
// `widgetsSig` covers source-managed widgets so moves, resizes, or deletions outside `sources` are still detected.
function bundleSigs(bundle) {
  if (!validBundle(bundle)) return { contentSig:"", widgetsSig:"", hasNonWidgetContent:false };
  const sources = sourcesOf(bundle) || {};
  const managed = new Set(Object.keys(sources));
  const tiles = [], resources = [], unmanaged = [], managedWidgets = [];
  for (const asset of bundle.assets) {
    if (!asset || typeof asset !== "object") continue;
    if (asset.kind === "tile" && typeof asset.metadata?.tileKey === "string") {
      tiles.push(asset);
    } else if (asset.kind === "resource") {
      resources.push(asset);
    } else if (asset.kind === "widget") {
      const id = String(asset.metadata?.widgetId || "");
      if (id && managed.has(id)) managedWidgets.push([id, asset]);
      else unmanaged.push([id, asset]);
    }
  }
  tiles.sort((a, b) => String(a.metadata.tileKey).localeCompare(String(b.metadata.tileKey)));
  unmanaged.sort((a, b) => a[0].localeCompare(b[0]));
  managedWidgets.sort((a, b) => a[0].localeCompare(b[0]));
  const contentHash = crypto.createHash("sha256");
  contentHash.update(`t:${tiles.length}\0`);
  for (const a of tiles) contentHash.update(`${a.metadata.tileKey}\0${typeof a.dataBase64 === "string" ? a.dataBase64 : ""}\0`);
  contentHash.update(`r:${resources.length}\0`);
  for (const a of resources) contentHash.update(`${JSON.stringify(a.metadata || null)}\0${typeof a.dataBase64 === "string" ? a.dataBase64 : ""}\0`);
  const textBoxes = Array.isArray(bundle.manifest?.textBoxes) ? bundle.manifest.textBoxes : [];
  const animations = Array.isArray(bundle.manifest?.animations) ? bundle.manifest.animations : [];
  contentHash.update(`tb:${JSON.stringify(textBoxes)}\0`);
  contentHash.update(`an:${JSON.stringify(animations)}\0`);
  contentHash.update(`uw:${unmanaged.length}\0`);
  for (const [id, a] of unmanaged) contentHash.update(`${id}\0${typeof a.dataBase64 === "string" ? a.dataBase64 : ""}\0`);
  const widgetsHash = crypto.createHash("sha256");
  widgetsHash.update(`mw:${managedWidgets.length}\0`);
  for (const [id, a] of managedWidgets) widgetsHash.update(`${id}\0${typeof a.dataBase64 === "string" ? a.dataBase64 : ""}\0`);
  return {
    contentSig:contentHash.digest("hex").slice(0, 16),
    widgetsSig:widgetsHash.digest("hex").slice(0, 16),
    hasNonWidgetContent:Boolean(tiles.length || resources.length || textBoxes.length || animations.length || unmanaged.length),
  };
}

// What the project's pages and the picture maker need to know of a Canvas file, read once for each version of the file.
// Keep this free of full-bundle/asset hashing so project listings with closed Canvases stay fast; open-canvas live sync
// computes `bundleSigs` lazily in its own cache.
function bundleInfo(text) {
  const none = { valid:false, id:"", name:"", renamed:"", from:"", group:"", rev:"", savedContentSig:"", savedWidgetsSig:"", slides:0, sources:null, widgets:[] };
  let bundle = null;
  if (typeof text === "string") {
    try { bundle = JSON.parse(text); } catch { return none; }
  } else if (text && typeof text === "object") {
    bundle = text;
  } else {
    return none;
  }
  if (!validBundle(bundle)) return { ...none, name:typeof bundle?.name === "string" ? bundle.name : "" };
  const lines = linesOf(bundle) || {};
  return {
    valid:true, id:typeof bundle.id === "string" ? bundle.id : "", name:typeof bundle.name === "string" ? bundle.name.trim() : "", renamed:typeof lines.name === "string" ? lines.name : "", from:typeof lines.from === "string" ? lines.from : "", group:typeof lines.group === "string" ? lines.group : "", rev:typeof lines.rev === "string" ? lines.rev : "",
    savedContentSig:typeof lines.savedContentSig === "string" ? lines.savedContentSig : "",
    savedWidgetsSig:typeof lines.savedWidgetsSig === "string" ? lines.savedWidgetsSig : "",
    slides:canvasSlides(bundle).length, sources:sourcesOf(bundle), widgets:bundle.assets.filter(a => a?.kind === "widget" && a.metadata?.widgetId).map(a => a.metadata.widgetId),
  };
}

module.exports = { emptyBundle, onlyWidget, widgetsRenderable, inCanvas, isPrototypeHtml, inkBox, savedViewOf, canvasLayout, textBoxBoundsOf, renderBundlePng, bundleInfo, bundleSigs, linesOf, sourcesOf, sourceApplied, sourceWidgetId, namedWidget, widgetFiles, keepSources, keepName, nameBundle, rekeySources, previewPng, linesFor, sourceHash:hash, makePicture, canvasSlides, checkPicture, relaxPicture, slideUnchanged, pictureBase, canvasBase, slideNumber, diagramSvg, svgToPng, newBundle, validBundle, widgetId, chromePath, SOURCE:/^files\/.+\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/, SLIDE_FILE, NOTE_FILE };
