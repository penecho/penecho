"use strict";
// Structured PPTX extractor and disk unpacker for PenEcho.
// Reads OOXML presentations in Node using already-bundled libraries (jszip, @xmldom/xmldom,
// read-excel-file, sharp) with zero native binary bloat:
// - Slide order, size, hidden flag, notes, and normalized bounding boxes (including group transforms)
// - Text shapes with placeholder roles, bullet/level/font cues, and reading order
// - Native tables with row/column spans
// - Native charts (all major types + combo charts) reconciled against embedded .xlsx workbooks,
//   flagging missing category/series labels explicitly so LLMs never invent them
// - SmartArt hierarchies from ppt/diagrams/data*.xml
// - Media inventory separating master/layout logos from slide content images, with sharp optimization
//   fitting PenEcho's 200k-character Canvas slide budget and zero base64 inside deck.json.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { posix: pathPosix } = require("node:path");
const { unpackedBucketDir, touchCacheEntry, sweepCacheBucket } = require("../../packages/platform/temp-cache.js");

const EXTRACTOR_VERSION = 2;
const MAX_PRESENTATION_SLIDES = 1_000;
const MAX_PRESENTATION_XML_CHARS = 8 * 1024 * 1024;
const EMU_PER_INCH = 914_400;
const DEFAULT_SLIDE_W_EMU = 12_192_000; // 13.333 in (16:9)
const DEFAULT_SLIDE_H_EMU = 6_858_000;  // 7.5 in (16:9)
const TARGET_IMAGE_MAX_BYTES = 70 * 1024; // ~93k base64 chars — fits inside 200k Canvas slide limit
const MAX_IMAGE_WIDTH = 1280;

const DRAWINGML_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/main",
  "http://purl.oclc.org/ooxml/drawingml/main",
]);

const CHART_PLOT_TYPES = new Map([
  ["barChart", "bar"],
  ["bar3DChart", "bar3d"],
  ["lineChart", "line"],
  ["line3DChart", "line3d"],
  ["pieChart", "pie"],
  ["pie3DChart", "pie3d"],
  ["doughnutChart", "doughnut"],
  ["areaChart", "area"],
  ["area3DChart", "area3d"],
  ["scatterChart", "scatter"],
  ["bubbleChart", "bubble"],
  ["radarChart", "radar"],
  ["ofPieChart", "ofPie"],
  ["stockChart", "stock"],
  ["surfaceChart", "surface"],
  ["surface3DChart", "surface3d"],
]);

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".emf": "image/x-emf",
  ".wmf": "image/x-wmf",
};

const RASTER_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"]);

function presentationError(message, code = "PRESENTATION_INVALID") {
  return Object.assign(new Error(message), { code });
}

function abortIfRequested(signal) {
  if (typeof signal?.throwIfAborted === "function") signal.throwIfAborted();
  else if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("The presentation read was cancelled.");
}

function round1(n) { return Math.round(n * 10) / 10; }

function cleanNumber(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (value === 0) return 0;
    return Number(value.toPrecision(12));
  }
  const str = String(value ?? "").trim();
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num)) return str;
  if (num === 0) return 0;
  return Number(num.toPrecision(12));
}

function isPercentFormat(formatCode) {
  if (!formatCode) return false;
  // Strip quoted literal text and escaped characters before checking for %.
  const stripped = String(formatCode).replace(/"[^"]*"/g, "").replace(/\\./g, "");
  return stripped.includes("%");
}

function percentDecimals(formatCode) {
  const firstSection = String(formatCode || "").split(";")[0];
  const m = /\.([0#?]+)%/.exec(firstSection);
  return m ? m[1].length : 0;
}

function formatChartValue(raw, formatCode) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "number") return String(raw);
  if (isPercentFormat(formatCode)) {
    const decimals = percentDecimals(formatCode);
    return `${(raw * 100).toFixed(decimals)}%`;
  }
  return String(raw);
}

function parseXml(DOMParser, xml, label) {
  if (xml.length > MAX_PRESENTATION_XML_CHARS) throw presentationError(`The PPTX ${label} XML exceeds the safe reader limit.`);
  if (/<!DOCTYPE\b/i.test(xml)) throw presentationError(`The PPTX ${label} XML contains a forbidden document type.`);
  const errors = [];
  const parser = new DOMParser({
    errorHandler: {
      warning: () => {},
      error: message => errors.push(String(message)),
      fatalError: message => errors.push(String(message)),
    },
  });
  const doc = parser.parseFromString(xml, "application/xml");
  if (!doc?.documentElement || errors.length) throw presentationError(`The PPTX ${label} XML is malformed.`);
  return doc;
}

function elements(root) {
  return Array.from(root.getElementsByTagName("*"));
}

function childElements(node, localName = null) {
  const out = [];
  for (const child of Array.from(node?.childNodes || [])) {
    if (child?.nodeType !== 1) continue;
    if (localName === null || child.localName === localName) out.push(child);
  }
  return out;
}

function firstChild(node, localName) {
  for (const child of Array.from(node?.childNodes || [])) {
    if (child?.nodeType === 1 && child.localName === localName) return child;
  }
  return null;
}

function attr(element, localName) {
  if (!element) return "";
  for (const a of Array.from(element.attributes || [])) {
    if (a.localName === localName || a.name === localName) return a.value;
  }
  return "";
}

function relAttr(element, localName = "id") {
  if (!element) return "";
  const found = Array.from(element.attributes || []).find(
    a => a.localName === localName && (String(a.namespaceURI || "").includes("/relationships") || a.name.endsWith(`:${localName}`)),
  );
  return found?.value || "";
}

function drawingElement(node, localName) {
  return node?.nodeType === 1 && node.localName === localName && DRAWINGML_NAMESPACES.has(node.namespaceURI);
}

function containsDrawingElement(root, localName) {
  return elements(root).some(node => drawingElement(node, localName));
}

function paragraphText(paragraph) {
  const chunks = [];
  const visit = node => {
    if (node !== paragraph && drawingElement(node, "t")) {
      chunks.push(node.textContent || "");
      return;
    }
    if (drawingElement(node, "br")) {
      chunks.push("\n");
      return;
    }
    if (drawingElement(node, "tab")) {
      chunks.push("\t");
      return;
    }
    for (const child of Array.from(node.childNodes || [])) visit(child);
  };
  visit(paragraph);
  return chunks.join("").replaceAll("\r", "");
}

function extractParagraphDetails(root, { skipFields = false } = {}) {
  const out = [];
  for (const el of elements(root)) {
    if (!drawingElement(el, "p") || (skipFields && containsDrawingElement(el, "fld"))) continue;
    const text = paragraphText(el);
    if (!text.trim()) continue;
    const pPr = firstChild(el, "pPr");
    const lvlRaw = attr(pPr, "lvl");
    const level = lvlRaw ? Number.parseInt(lvlRaw, 10) || 0 : 0;
    const hasBuNone = Boolean(firstChild(pPr, "buNone"));
    const bullet = !hasBuNone && Boolean(firstChild(pPr, "buChar") || firstChild(pPr, "buAutoNum"));
    let maxSz = 0;
    let boldCount = 0;
    let runCount = 0;
    for (const child of childElements(el)) {
      if (child.localName !== "r" && child.localName !== "fld") continue;
      const rPr = firstChild(child, "rPr");
      const sz = Number.parseInt(attr(rPr, "sz"), 10);
      if (Number.isFinite(sz) && sz > maxSz) maxSz = sz;
      const b = attr(rPr, "b");
      if (b === "1" || b === "true") boldCount += 1;
      runCount += 1;
    }
    const item = { text };
    if (level > 0) item.level = level;
    if (bullet) item.bullet = true;
    if (maxSz > 0) item.fontSizePt = round1(maxSz / 100);
    if (runCount > 0 && boldCount === runCount) item.bold = true;
    out.push(item);
  }
  return out;
}

function extractParagraphs(root, opts) {
  return extractParagraphDetails(root, opts).map(p => p.text);
}

function resolveArchiveTarget(sourcePath, target) {
  const value = String(target || "").replaceAll("\\", "/");
  if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  const resolved = pathPosix.resolve("/", pathPosix.dirname(sourcePath), value).slice(1);
  return resolved && !resolved.startsWith("../") ? resolved : null;
}

function relationshipPath(sourcePath) {
  return pathPosix.join(pathPosix.dirname(sourcePath), "_rels", `${pathPosix.basename(sourcePath)}.rels`);
}

async function relationshipsFor(zip, DOMParser, sourcePath) {
  const entry = zip.file(relationshipPath(sourcePath));
  if (!entry) return [];
  const doc = parseXml(DOMParser, await entry.async("string"), `${pathPosix.basename(sourcePath)} relationships`);
  return elements(doc)
    .filter(el => el.localName === "Relationship")
    .map(el => ({
      id: attr(el, "Id"),
      type: attr(el, "Type"),
      target: attr(el, "Target"),
      targetMode: attr(el, "TargetMode"),
    }));
}

function numericSlideOrder(name) {
  const match = /\/slide(\d+)\.xml$/i.exec(name);
  return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

async function orderedSlidePaths(zip, DOMParser) {
  const discovered = zip.file(/^ppt\/slides\/slide\d+\.xml$/i)
    .map(entry => entry.name)
    .sort((left, right) => numericSlideOrder(left) - numericSlideOrder(right));
  if (discovered.length > MAX_PRESENTATION_SLIDES) {
    throw presentationError(`The PPTX contains more than ${MAX_PRESENTATION_SLIDES} slides.`);
  }
  const presentationEntry = zip.file("ppt/presentation.xml");
  if (!presentationEntry) throw presentationError("The PPTX is missing ppt/presentation.xml.");
  const presentation = parseXml(DOMParser, await presentationEntry.async("string"), "presentation");
  const sldSz = elements(presentation).find(el => el.localName === "sldSz");
  const widthEmu = Number.parseInt(attr(sldSz, "cx"), 10) || DEFAULT_SLIDE_W_EMU;
  const heightEmu = Number.parseInt(attr(sldSz, "cy"), 10) || DEFAULT_SLIDE_H_EMU;

  const relationships = await relationshipsFor(zip, DOMParser, "ppt/presentation.xml");
  const slideTargets = new Map(
    relationships
      .filter(item => item.type.endsWith("/slide") && item.targetMode.toLowerCase() !== "external")
      .map(item => [item.id, resolveArchiveTarget("ppt/presentation.xml", item.target)]),
  );
  const ordered = [];
  for (const slideId of elements(presentation).filter(el => el.localName === "sldId")) {
    const rId = relAttr(slideId, "id");
    const target = slideTargets.get(rId);
    if (target && zip.file(target)) ordered.push(target);
  }
  const paths = ordered.length ? [...new Set(ordered)] : discovered;
  return { paths, widthEmu, heightEmu };
}

async function readCoreProps(zip, DOMParser) {
  const entry = zip.file("docProps/core.xml");
  if (!entry) return {};
  try {
    const doc = parseXml(DOMParser, await entry.async("string"), "core properties");
    const textOf = local => {
      const el = elements(doc).find(n => n.localName === local);
      return (el?.textContent || "").trim();
    };
    const meta = {};
    const title = textOf("title");
    const creator = textOf("creator");
    const modified = textOf("modified");
    if (title) meta.title = title;
    if (creator) meta.author = creator;
    if (modified) meta.modified = modified;
    return meta;
  } catch {
    return {};
  }
}

function aspectRatioLabel(w, h) {
  if (!w || !h) return "16:9";
  const r = w / h;
  if (Math.abs(r - 16 / 9) < 0.05) return "16:9";
  if (Math.abs(r - 4 / 3) < 0.05) return "4:3";
  if (Math.abs(r - 16 / 10) < 0.05) return "16:10";
  return `${round1(r)}:1`;
}

// Affine transform helpers for nested <p:grpSp> coordinate composition.
const IDENTITY_TRANSFORM = { offX: 0, offY: 0, scaleX: 1, scaleY: 1 };

function readXfrm(container) {
  if (!container) return null;
  const xfrm = firstChild(container, "xfrm");
  if (!xfrm) return null;
  const off = firstChild(xfrm, "off");
  const ext = firstChild(xfrm, "ext");
  if (!off && !ext) return null;
  const x = Number.parseInt(attr(off, "x"), 10);
  const y = Number.parseInt(attr(off, "y"), 10);
  const w = Number.parseInt(attr(ext, "cx"), 10);
  const h = Number.parseInt(attr(ext, "cy"), 10);
  if (!Number.isFinite(x) && !Number.isFinite(y) && !Number.isFinite(w) && !Number.isFinite(h)) return null;
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    w: Number.isFinite(w) ? w : 0,
    h: Number.isFinite(h) ? h : 0,
  };
}

function composeGroupTransform(parentTx, grpSpPr) {
  const xfrm = firstChild(grpSpPr, "xfrm");
  if (!xfrm) return parentTx;
  const off = firstChild(xfrm, "off");
  const ext = firstChild(xfrm, "ext");
  const chOff = firstChild(xfrm, "chOff");
  const chExt = firstChild(xfrm, "chExt");
  const offX = Number.parseInt(attr(off, "x"), 10) || 0;
  const offY = Number.parseInt(attr(off, "y"), 10) || 0;
  const extW = Number.parseInt(attr(ext, "cx"), 10) || 0;
  const extH = Number.parseInt(attr(ext, "cy"), 10) || 0;
  const chOffX = Number.parseInt(attr(chOff, "x"), 10) || 0;
  const chOffY = Number.parseInt(attr(chOff, "y"), 10) || 0;
  const chExtW = Number.parseInt(attr(chExt, "cx"), 10) || extW || 1;
  const chExtH = Number.parseInt(attr(chExt, "cy"), 10) || extH || 1;
  const localScaleX = extW ? extW / chExtW : 1;
  const localScaleY = extH ? extH / chExtH : 1;
  return {
    offX: parentTx.offX + (offX - chOffX * localScaleX) * parentTx.scaleX,
    offY: parentTx.offY + (offY - chOffY * localScaleY) * parentTx.scaleY,
    scaleX: parentTx.scaleX * localScaleX,
    scaleY: parentTx.scaleY * localScaleY,
  };
}

function normalizeBox(rawBox, tx, slideW, slideH) {
  if (!rawBox) return null;
  const x = tx.offX + rawBox.x * tx.scaleX;
  const y = tx.offY + rawBox.y * tx.scaleY;
  const w = rawBox.w * tx.scaleX;
  const h = rawBox.h * tx.scaleY;
  if (w <= 0 && h <= 0) return null;
  return {
    x: round1((x / slideW) * 100),
    y: round1((y / slideH) * 100),
    w: round1((w / slideW) * 100),
    h: round1((h / slideH) * 100),
  };
}

function placeholderKey(type, idx) {
  return `${type || ""}|${idx || ""}`;
}

function indexPlaceholders(doc, slideW, slideH) {
  const map = new Map();
  const cSld = firstChild(doc.documentElement, "cSld");
  const spTree = firstChild(cSld, "spTree");
  if (!spTree) return map;
  for (const sp of childElements(spTree, "sp")) {
    const nvSpPr = firstChild(sp, "nvSpPr");
    const nvPr = firstChild(nvSpPr, "nvPr");
    const ph = firstChild(nvPr, "ph");
    if (!ph) continue;
    const type = attr(ph, "type");
    const idx = attr(ph, "idx");
    const raw = readXfrm(firstChild(sp, "spPr"));
    const box = normalizeBox(raw, IDENTITY_TRANSFORM, slideW, slideH);
    if (!box) continue;
    if (type || idx) map.set(placeholderKey(type, idx), box);
    if (type && !map.has(placeholderKey(type, ""))) map.set(placeholderKey(type, ""), box);
    if (idx && !map.has(placeholderKey("", idx))) map.set(placeholderKey("", idx), box);
  }
  return map;
}

function lookupPlaceholderBox(placeholders, type, idx) {
  if (!placeholders) return null;
  return placeholders.get(placeholderKey(type, idx))
    || (idx ? placeholders.get(placeholderKey("", idx)) : null)
    || (type ? placeholders.get(placeholderKey(type, "")) : null)
    || null;
}

// Parse Excel cell reference like "Sheet1!$A$2:$A$13" or "'Chart Data'!$B$1".
function colLettersToIndex(letters) {
  let idx = 0;
  for (const ch of letters.toUpperCase()) idx = idx * 26 + (ch.charCodeAt(0) - 64);
  return idx - 1;
}

function parseExcelRange(formula) {
  const str = String(formula || "").trim();
  const bang = str.lastIndexOf("!");
  if (bang < 0) return null;
  let sheet = str.slice(0, bang).trim();
  if (sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).replaceAll("''", "'");
  const ref = str.slice(bang + 1).trim();
  const m = /^\$?([A-Za-z]+)\$?(\d+)(?::\$?([A-Za-z]+)\$?(\d+))?$/.exec(ref);
  if (!m) return null;
  const c1 = colLettersToIndex(m[1]), r1 = Number.parseInt(m[2], 10) - 1;
  const c2 = m[3] ? colLettersToIndex(m[3]) : c1, r2 = m[4] ? Number.parseInt(m[4], 10) - 1 : r1;
  return {
    sheet,
    r1: Math.min(r1, r2),
    r2: Math.max(r1, r2),
    c1: Math.min(c1, c2),
    c2: Math.max(c1, c2),
  };
}

function readWorkbookRange(worksheets, formula) {
  if (!worksheets?.length || !formula) return null;
  const range = parseExcelRange(formula);
  if (!range) return null;
  const ws = worksheets.find(s => String(s.sheet) === range.sheet) || worksheets[0];
  if (!ws?.data) return null;
  const out = [];
  for (let r = range.r1; r <= range.r2; r++) {
    const row = ws.data[r] || [];
    for (let c = range.c1; c <= range.c2; c++) {
      const val = row[c];
      out.push(val === undefined ? null : (typeof val === "number" ? cleanNumber(val) : val instanceof Date ? val.toISOString() : val));
    }
  }
  return out;
}

function trimWorkbookRows(data) {
  if (!Array.isArray(data)) return [];
  const cleaned = data.map(row => (Array.isArray(row) ? row : []).map(cell => {
    if (cell === null || cell === undefined) return null;
    if (typeof cell === "number") return cleanNumber(cell);
    if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : cell.toISOString();
    return cell;
  }));
  // Trim trailing completely empty rows and columns.
  while (cleaned.length && cleaned[cleaned.length - 1].every(v => v === null || v === "")) cleaned.pop();
  let maxCol = 0;
  for (const row of cleaned) {
    for (let i = row.length - 1; i >= 0; i--) {
      if (row[i] !== null && row[i] !== "") {
        if (i + 1 > maxCol) maxCol = i + 1;
        break;
      }
    }
  }
  return cleaned.slice(0, 200).map(row => row.slice(0, Math.min(maxCol, 50)));
}

function extractCachePoints(cacheEl, numeric = false) {
  if (!cacheEl) return { count: 0, values: [], formatCode: "" };
  const formatCode = (firstChild(cacheEl, "formatCode")?.textContent || "").trim();
  const ptCountEl = firstChild(cacheEl, "ptCount");
  const declared = ptCountEl ? Number.parseInt(attr(ptCountEl, "val"), 10) || 0 : 0;
  const pts = childElements(cacheEl, "pt");
  let maxIdx = declared - 1;
  for (const pt of pts) {
    const idx = Number.parseInt(attr(pt, "idx"), 10);
    if (Number.isFinite(idx) && idx > maxIdx) maxIdx = idx;
  }
  const len = Math.max(declared, maxIdx + 1, 0);
  const values = new Array(len).fill(null);
  for (const pt of pts) {
    const idx = Number.parseInt(attr(pt, "idx"), 10);
    if (!Number.isFinite(idx) || idx < 0 || idx >= len) continue;
    const raw = (firstChild(pt, "v")?.textContent || "").trim();
    values[idx] = numeric ? cleanNumber(raw) : raw;
  }
  return { count: len, values, formatCode };
}

function extractChartCategories(catEl) {
  if (!catEl) return null;
  const strRef = firstChild(catEl, "strRef");
  if (strRef) {
    const formula = (firstChild(strRef, "f")?.textContent || "").trim();
    const cache = extractCachePoints(firstChild(strRef, "strCache"), false);
    return { formula, ...cache };
  }
  const numRef = firstChild(catEl, "numRef");
  if (numRef) {
    const formula = (firstChild(numRef, "f")?.textContent || "").trim();
    const cache = extractCachePoints(firstChild(numRef, "numCache"), true);
    const formatted = cache.values.map(v => formatChartValue(v, cache.formatCode));
    return { formula, count: cache.count, values: formatted, formatCode: cache.formatCode };
  }
  const multiRef = firstChild(catEl, "multiLvlStrRef");
  if (multiRef) {
    const formula = (firstChild(multiRef, "f")?.textContent || "").trim();
    const cacheEl = firstChild(multiRef, "multiLvlStrCache");
    const ptCount = Number.parseInt(attr(firstChild(cacheEl, "ptCount"), "val"), 10) || 0;
    const lvls = childElements(cacheEl, "lvl");
    const len = ptCount || Math.max(0, ...lvls.flatMap(l => childElements(l, "pt").map(p => (Number.parseInt(attr(p, "idx"), 10) || 0) + 1)));
    const combined = Array.from({ length: len }, () => []);
    for (const lvl of lvls) {
      for (const pt of childElements(lvl, "pt")) {
        const idx = Number.parseInt(attr(pt, "idx"), 10);
        const val = (firstChild(pt, "v")?.textContent || "").trim();
        if (idx >= 0 && idx < len && val) combined[idx].push(val);
      }
    }
    return { formula, count: len, values: combined.map(parts => (parts.length ? parts.join(" / ") : null)), formatCode: "" };
  }
  const strLit = firstChild(catEl, "strLit");
  if (strLit) return { formula: "", ...extractCachePoints(strLit, false) };
  const numLit = firstChild(catEl, "numLit");
  if (numLit) {
    const cache = extractCachePoints(numLit, true);
    return { formula: "", count: cache.count, values: cache.values.map(v => formatChartValue(v, cache.formatCode)), formatCode: cache.formatCode };
  }
  return null;
}

function extractChartValues(valEl) {
  if (!valEl) return null;
  const numRef = firstChild(valEl, "numRef");
  if (numRef) {
    const formula = (firstChild(numRef, "f")?.textContent || "").trim();
    return { formula, ...extractCachePoints(firstChild(numRef, "numCache"), true) };
  }
  const numLit = firstChild(valEl, "numLit");
  if (numLit) return { formula: "", ...extractCachePoints(numLit, true) };
  return null;
}

function extractSeriesName(txEl) {
  if (!txEl) return { name: "", formula: "" };
  const strRef = firstChild(txEl, "strRef");
  if (strRef) {
    const formula = (firstChild(strRef, "f")?.textContent || "").trim();
    const cache = extractCachePoints(firstChild(strRef, "strCache"), false);
    const name = cache.values.filter(Boolean).join(" ").trim();
    return { name, formula };
  }
  const directV = firstChild(txEl, "v");
  if (directV) return { name: (directV.textContent || "").trim(), formula: "" };
  const text = extractParagraphs(txEl).join(" ").trim();
  return { name: text, formula: "" };
}

function extractChartTitle(titleEl) {
  if (!titleEl) return "";
  const tx = firstChild(titleEl, "tx");
  if (!tx) return "";
  const rich = firstChild(tx, "rich");
  if (rich) return extractParagraphs(rich).join(" ").trim();
  const strRef = firstChild(tx, "strRef");
  if (strRef) {
    const cache = extractCachePoints(firstChild(strRef, "strCache"), false);
    return cache.values.filter(Boolean).join(" ").trim();
  }
  return "";
}

async function readEmbeddedWorkbook(zip, chartPath, DOMParser, readWorkbook) {
  if (typeof readWorkbook !== "function") return null;
  const rels = await relationshipsFor(zip, DOMParser, chartPath);
  const pkg = rels.find(r => (r.type.endsWith("/package") || /\.xlsx$/i.test(r.target)) && r.targetMode.toLowerCase() !== "external");
  if (!pkg) return null;
  const target = resolveArchiveTarget(chartPath, pkg.target);
  if (!target || !/\.xlsx$/i.test(target)) return null;
  const entry = zip.file(target);
  if (!entry) return null;
  try {
    const bytes = await entry.async("nodebuffer");
    const worksheets = await readWorkbook(bytes);
    return { path: target, worksheets };
  } catch {
    return null;
  }
}

async function extractChart(zip, DOMParser, chartPath, readWorkbook) {
  const entry = zip.file(chartPath);
  if (!entry) return null;
  const doc = parseXml(DOMParser, await entry.async("string"), pathPosix.basename(chartPath));
  const chartEl = firstChild(doc.documentElement, "chart");
  if (!chartEl) return null;
  const plotArea = firstChild(chartEl, "plotArea");
  if (!plotArea) return null;

  const embedded = await readEmbeddedWorkbook(zip, chartPath, DOMParser, readWorkbook);
  const title = extractChartTitle(firstChild(chartEl, "title"));
  const warnings = [];

  // Axes
  const axes = [];
  let categoryAxisReversed = false;
  for (const child of childElements(plotArea)) {
    if (!["catAx", "valAx", "dateAx", "serAx"].includes(child.localName)) continue;
    const axisTitle = extractChartTitle(firstChild(child, "title"));
    const numFmt = attr(firstChild(child, "numFmt"), "formatCode");
    const deleted = attr(firstChild(child, "delete"), "val") === "1";
    const scaling = firstChild(child, "scaling");
    const orientation = attr(firstChild(scaling, "orientation"), "val");
    if (child.localName === "catAx" && orientation === "maxMin") categoryAxisReversed = true;
    const ax = { kind: child.localName };
    if (axisTitle) ax.title = axisTitle;
    if (numFmt) ax.formatCode = numFmt;
    if (deleted) ax.hidden = true;
    if (orientation) ax.orientation = orientation;
    const minVal = attr(firstChild(scaling, "min"), "val");
    const maxVal = attr(firstChild(scaling, "max"), "val");
    if (minVal) ax.min = cleanNumber(minVal);
    if (maxVal) ax.max = cleanNumber(maxVal);
    axes.push(ax);
  }

  // Plot elements (multiple => combo chart)
  const plotNodes = childElements(plotArea).filter(c => CHART_PLOT_TYPES.has(c.localName));
  const plotTypes = [];
  const allSeries = [];
  let primaryCategories = null;
  let primaryCategoryFormula = "";
  let primaryCategorySource = "chart-xml";

  for (const plotNode of plotNodes) {
    let type = CHART_PLOT_TYPES.get(plotNode.localName);
    let grouping = attr(firstChild(plotNode, "grouping"), "val") || "";
    if (plotNode.localName === "barChart" || plotNode.localName === "bar3DChart") {
      const barDir = attr(firstChild(plotNode, "barDir"), "val");
      type = barDir === "bar" ? "bar-horizontal" : "bar-column";
    }
    plotTypes.push(type);

    const serNodes = childElements(plotNode, "ser").sort((a, b) => {
      const oa = Number.parseInt(attr(firstChild(a, "order"), "val"), 10);
      const ob = Number.parseInt(attr(firstChild(b, "order"), "val"), 10);
      return (Number.isFinite(oa) ? oa : 0) - (Number.isFinite(ob) ? ob : 0);
    });

    for (const ser of serNodes) {
      const { name: xmlName, formula: nameFormula } = extractSeriesName(firstChild(ser, "tx"));
      let name = xmlName;
      if (!name && nameFormula && embedded?.worksheets) {
        const fromXlsx = readWorkbookRange(embedded.worksheets, nameFormula);
        if (fromXlsx?.[0] != null) name = String(fromXlsx[0]).trim();
      }
      const isScatterPlot = type === "scatter" || type === "bubble";
      const catData = isScatterPlot ? null : extractChartCategories(firstChild(ser, "cat"));
      const xValData = isScatterPlot ? extractChartValues(firstChild(ser, "xVal")) : null;
      const valData = extractChartValues(firstChild(ser, "val") || firstChild(ser, "yVal"));

      let catValues = catData ? catData.values.slice() : null;
      let catSource = "chart-xml";
      if (catData && catValues && catValues.every(v => v === null || v === "") && catData.formula && embedded?.worksheets) {
        const fromXlsx = readWorkbookRange(embedded.worksheets, catData.formula);
        if (fromXlsx && fromXlsx.some(v => v !== null && v !== "")) {
          catValues = fromXlsx.map(v => (v === null ? null : String(v)));
          catSource = "embedded-xlsx";
        }
      }

      let rawXValues = xValData ? xValData.values.slice() : null;
      const xFormat = xValData?.formatCode || "";
      if (xValData && rawXValues.every(v => v === null) && xValData.formula && embedded?.worksheets) {
        const fromXlsx = readWorkbookRange(embedded.worksheets, xValData.formula);
        if (fromXlsx && fromXlsx.some(v => v !== null && v !== "")) {
          rawXValues = fromXlsx.map(v => cleanNumber(v));
        }
      }

      let rawValues = valData ? valData.values.slice() : [];
      let valFormat = valData?.formatCode || "";
      if (valData && rawValues.every(v => v === null) && valData.formula && embedded?.worksheets) {
        const fromXlsx = readWorkbookRange(embedded.worksheets, valData.formula);
        if (fromXlsx && fromXlsx.some(v => v !== null && v !== "")) {
          rawValues = fromXlsx.map(v => cleanNumber(v));
        }
      }

      // Check custom data labels range (c15:datalabelsRange) if present.
      let customDataLabels = null;
      for (const extEl of elements(ser)) {
        if (extEl.localName === "datalabelsRange") {
          const cache = extractCachePoints(firstChild(extEl, "dlblRangeCache"), false);
          if (cache.values.some(Boolean)) customDataLabels = cache.values;
        }
      }

      if (!isScatterPlot && !primaryCategories && catValues) {
        primaryCategories = catValues;
        primaryCategoryFormula = catData?.formula || "";
        primaryCategorySource = catSource;
      }

      const percent = isPercentFormat(valFormat);
      const xPercent = isPercentFormat(xFormat);
      const serOut = isScatterPlot
        ? {
            name: name || null,
            type,
            xValues: rawXValues || [],
            ...(xFormat ? { xFormatCode: xFormat } : {}),
            ...(xPercent ? { xIsPercent: true, xDisplayValues: (rawXValues || []).map(v => formatChartValue(v, xFormat)) } : {}),
            yValues: rawValues,
            ...(valFormat ? { yFormatCode: valFormat } : {}),
            ...(percent ? { yIsPercent: true, yDisplayValues: rawValues.map(v => formatChartValue(v, valFormat)) } : {}),
            ...(customDataLabels ? { customDataLabels } : {}),
          }
        : {
            name: name || null,
            type,
            ...(grouping ? { grouping } : {}),
            values: rawValues,
            ...(valFormat ? { formatCode: valFormat } : {}),
            ...(percent ? { isPercent: true, displayValues: rawValues.map(v => formatChartValue(v, valFormat)) } : {}),
            ...(customDataLabels ? { customDataLabels } : {}),
          };
      if (!name) serOut.missingName = true;
      // If a combo chart's secondary series has different categories from primary, keep them on the series.
      if (!isScatterPlot && catValues && primaryCategories && JSON.stringify(catValues) !== JSON.stringify(primaryCategories)) {
        serOut.categories = catValues;
      }
      allSeries.push(serOut);
    }
  }

  const uniquePlotTypes = [...new Set(plotTypes)];
  const chartType = uniquePlotTypes.length > 1 ? `combo(${uniquePlotTypes.join("+")})` : (uniquePlotTypes[0] || "unknown");

  // Only flag missing categories at indices that actually have non-null series values (ignoring blank spacer rows like row 2 of chart2).
  const hasValueAt = idx => allSeries.some(s => (s.yValues || s.values || [])[idx] !== null && (s.yValues || s.values || [])[idx] !== undefined);
  const isScatterOnly = uniquePlotTypes.every(t => t === "scatter" || t === "bubble");
  const missingCategories = Boolean(
    !isScatterOnly && primaryCategories && primaryCategories.length > 0
    && primaryCategories.every((v, i) => !hasValueAt(i) || v === null || v === "")
    && primaryCategories.some((_, i) => hasValueAt(i)),
  );
  const partialMissingCategories = Boolean(
    !isScatterOnly && !missingCategories && primaryCategories
    && primaryCategories.some((v, i) => hasValueAt(i) && (v === null || v === "")),
  );
  if (missingCategories) {
    warnings.push(`Category labels are empty in both chart XML and embedded Excel${primaryCategoryFormula ? ` (${primaryCategoryFormula})` : ""} — check adjacent text boxes on this slide; do not invent labels.`);
  } else if (partialMissingCategories) {
    warnings.push("Some category labels are empty for non-empty data points — mark them as unlabelled instead of guessing.");
  }
  if (allSeries.some(s => s.missingName)) {
    warnings.push("One or more chart series have no name in the source data.");
  }

  const result = {
    chartPath,
    chartType,
    ...(title ? { title } : {}),
    ...(categoryAxisReversed ? { categoryAxisReversed: true } : {}),
    ...(!isScatterOnly ? { categories: primaryCategories || [] } : {}),
    ...(!isScatterOnly && primaryCategorySource !== "chart-xml" ? { categorySource: primaryCategorySource } : {}),
    ...(missingCategories ? { missingCategories: true } : {}),
    series: allSeries,
    ...(axes.length ? { axes } : {}),
    ...(warnings.length ? { warnings } : {}),
  };

  if (embedded?.worksheets?.length) {
    result.embeddedWorkbook = {
      path: embedded.path,
      sheets: embedded.worksheets.map(ws => ({
        name: String(ws.sheet),
        rows: trimWorkbookRows(ws.data),
      })),
    };
  }

  return result;
}

function extractTable(tblEl) {
  const gridCols = childElements(firstChild(tblEl, "tblGrid"), "gridCol");
  const trs = childElements(tblEl, "tr");
  const rows = [];
  const merges = [];
  for (let r = 0; r < trs.length; r++) {
    const tcs = childElements(trs[r], "tc");
    const rowValues = [];
    for (let c = 0; c < tcs.length; c++) {
      const tc = tcs[c];
      const hMerge = attr(tc, "hMerge") === "1" || attr(tc, "hMerge") === "true";
      const vMerge = attr(tc, "vMerge") === "1" || attr(tc, "vMerge") === "true";
      const colSpan = Number.parseInt(attr(tc, "gridSpan"), 10) || 1;
      const rowSpan = Number.parseInt(attr(tc, "rowSpan"), 10) || 1;
      if (colSpan > 1 || rowSpan > 1) merges.push({ row: r, col: c, rowSpan, colSpan });
      const text = extractParagraphs(tc).join("\n").trim();
      rowValues.push(hMerge || vMerge ? null : text);
    }
    rows.push(rowValues);
  }
  return {
    rowCount: rows.length,
    colCount: gridCols.length || Math.max(0, ...rows.map(r => r.length)),
    rows,
    ...(merges.length ? { merges } : {}),
  };
}

async function extractSmartArt(zip, DOMParser, dataPath, drawingPath) {
  const out = { dataPath, nodes: [], texts: [] };
  const dataEntry = dataPath ? zip.file(dataPath) : null;
  if (dataEntry) {
    try {
      const doc = parseXml(DOMParser, await dataEntry.async("string"), pathPosix.basename(dataPath));
      const ptLst = elements(doc).find(el => el.localName === "ptLst");
      const cxnLst = elements(doc).find(el => el.localName === "cxnLst");
      const byId = new Map();
      const orderedNodeIds = [];
      for (const pt of childElements(ptLst, "pt")) {
        const id = attr(pt, "modelId");
        const type = attr(pt, "type") || "node";
        // Skip presentation/transition helper nodes that duplicate text or carry layout metadata.
        if (type === "pres" || type === "parTrans" || type === "sibTrans") continue;
        const text = extractParagraphs(pt).join(" ").replace(/\s+/g, " ").trim();
        byId.set(id, { id, type, text, children: [] });
        orderedNodeIds.push(id);
        if (text) out.texts.push(text);
      }
      const hasParent = new Set();
      const edges = [];
      for (const cxn of childElements(cxnLst, "cxn")) {
        const type = attr(cxn, "type") || "parOf";
        if (type !== "parOf") continue;
        const srcId = attr(cxn, "srcId");
        const destId = attr(cxn, "destId");
        const srcOrd = Number.parseInt(attr(cxn, "srcOrd"), 10);
        if (byId.has(srcId) && byId.has(destId)) {
          edges.push({ srcId, destId, srcOrd: Number.isFinite(srcOrd) ? srcOrd : 0 });
        }
      }
      edges.sort((a, b) => a.srcOrd - b.srcOrd);
      for (const edge of edges) {
        byId.get(edge.srcId).children.push(byId.get(edge.destId));
        hasParent.add(edge.destId);
      }
      const prune = node => {
        const kids = node.children.map(prune).filter(Boolean);
        if (!node.text && !kids.length) return null;
        if (!node.text && node.type === "doc") return kids;
        const clean = { text: node.text };
        if (kids.length) clean.children = kids;
        return clean;
      };
      const roots = orderedNodeIds
        .filter(id => !hasParent.has(id))
        .map(id => prune(byId.get(id)))
        .flat()
        .filter(Boolean);
      out.nodes = roots;
    } catch {
      // Fall through to drawing fallback below.
    }
  }
  if (!out.texts.length && drawingPath) {
    const drawEntry = zip.file(drawingPath);
    if (drawEntry) {
      try {
        const doc = parseXml(DOMParser, await drawEntry.async("string"), pathPosix.basename(drawingPath));
        out.texts = extractParagraphs(doc);
        out.nodes = out.texts.map(text => ({ text }));
      } catch {
        // Ignore malformed fallback drawing.
      }
    }
  }
  return out;
}

function extractBlipIds(node) {
  let primaryRelId = "";
  let svgRelId = "";
  for (const el of elements(node)) {
    if (el.localName === "blip" && !primaryRelId) {
      primaryRelId = relAttr(el, "embed") || relAttr(el, "link");
    }
    if (el.localName === "svgBlip" && !svgRelId) {
      svgRelId = relAttr(el, "embed") || relAttr(el, "link");
    }
  }
  return { primaryRelId, svgRelId };
}

function parseSvgDimensions(svgText) {
  const vb = /viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svgText);
  if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) };
  const w = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(svgText);
  const h = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(svgText);
  if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) };
  return {};
}

async function buildMediaCatalog(zip, sharp) {
  const entries = zip.file(/^ppt\/media\/.+$/i).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const byHash = new Map();
  const byArchivePath = new Map();
  const list = [];
  let seq = 0;

  for (const entry of entries) {
    const bytes = await entry.async("nodebuffer");
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    if (byHash.has(sha256)) {
      const existing = byHash.get(sha256);
      existing.archivePaths.push(entry.name);
      byArchivePath.set(entry.name, existing);
      continue;
    }
    seq += 1;
    const ext = pathPosix.extname(entry.name).toLowerCase() || ".bin";
    const id = `img-${String(seq).padStart(2, "0")}`;
    const item = {
      id,
      archivePaths: [entry.name],
      ext,
      contentType: MIME_BY_EXT[ext] || "application/octet-stream",
      originalBytes: bytes.length,
      sha256,
      usedOnSlides: [],
      usedInLayouts: [],
      usedInMasters: [],
      usedAsOlePreviewOnSlides: [],
      role: "unused",
      _bytes: bytes,
    };
    if (ext === ".svg") {
      const dims = parseSvgDimensions(bytes.toString("utf8"));
      if (dims.width) item.width = dims.width;
      if (dims.height) item.height = dims.height;
    } else if (sharp && RASTER_EXTS.has(ext)) {
      try {
        const meta = await sharp(bytes).metadata();
        if (meta.width) item.width = meta.width;
        if (meta.height) item.height = meta.height;
        if (meta.hasAlpha !== undefined) item.hasAlpha = Boolean(meta.hasAlpha);
      } catch {
        // Keep metadata absent if unreadable.
      }
    }
    byHash.set(sha256, item);
    byArchivePath.set(entry.name, item);
    list.push(item);
  }
  return { list, byArchivePath };
}

function addUnique(arr, val) {
  if (!arr.includes(val)) arr.push(val);
}

// Resolve AlternateContent nodes inside spTree without duplicating Choice + Fallback.
function unwrapSpTreeChildren(parent) {
  const out = [];
  for (const child of childElements(parent)) {
    if (child.localName === "AlternateContent") {
      const choice = firstChild(child, "Choice");
      const fallback = firstChild(child, "Fallback");
      const pick = (choice && childElements(choice).some(n => ["sp", "pic", "graphicFrame", "grpSp", "cxnSp", "oleObj"].includes(n.localName)))
        ? choice
        : fallback;
      if (pick) out.push(...unwrapSpTreeChildren(pick));
      continue;
    }
    out.push(child);
  }
  return out;
}

function readingOrderCompare(a, b) {
  const ba = a.box, bb = b.box;
  if (!ba && !bb) return 0;
  if (!ba) return 1;
  if (!bb) return -1;
  // Group elements on roughly the same horizontal band (within 4% slide height) left-to-right.
  if (Math.abs(ba.y - bb.y) <= 4) return ba.x - bb.x;
  return ba.y - bb.y;
}

async function extractPptx(bytes, { slide, signal, includeMediaBytes = false } = {}) {
  abortIfRequested(signal);
  const requestedSlide = slide === undefined || slide === null || slide === "" ? null : Number(slide);
  if (requestedSlide !== null && (!Number.isInteger(requestedSlide) || requestedSlide < 1)) {
    throw presentationError("PPTX slide must be a positive 1-based integer.", "PRESENTATION_SLIDE_INVALID");
  }

  const [zipModule, xmlModule, excelModule] = await Promise.all([
    import("jszip"),
    import("@xmldom/xmldom"),
    import("read-excel-file/node").catch(() => null),
  ]);
  let sharp = null;
  try { sharp = require("sharp"); } catch { sharp = null; }

  const JSZip = zipModule.default || zipModule;
  const DOMParser = xmlModule.DOMParser || xmlModule.default?.DOMParser;
  const readWorkbook = excelModule?.default || null;
  if (typeof JSZip?.loadAsync !== "function" || typeof DOMParser !== "function") {
    throw presentationError("The PPTX reader is unavailable.");
  }

  let zip;
  try { zip = await JSZip.loadAsync(bytes); }
  catch (cause) { throw presentationError(`The PPTX ZIP container could not be opened: ${cause?.message || "invalid archive"}.`); }
  abortIfRequested(signal);

  const { paths: slidePaths, widthEmu, heightEmu } = await orderedSlidePaths(zip, DOMParser);
  const totalSlides = slidePaths.length;
  if (requestedSlide !== null && requestedSlide > totalSlides) {
    throw presentationError(`PPTX slide ${requestedSlide} is outside this ${totalSlides}-slide presentation.`, "PRESENTATION_SLIDE_OUT_OF_RANGE");
  }

  const coreProps = await readCoreProps(zip, DOMParser);
  const mediaCatalog = await buildMediaCatalog(zip, sharp);

  // Index slideMasters & slideLayouts for placeholder boxes AND master/layout media provenance.
  const masterPlaceholders = new Map();
  const masterMedia = new Map();
  for (const entry of zip.file(/^ppt\/slideMasters\/slideMaster\d+\.xml$/i)) {
    try {
      const doc = parseXml(DOMParser, await entry.async("string"), pathPosix.basename(entry.name));
      masterPlaceholders.set(entry.name, indexPlaceholders(doc, widthEmu, heightEmu));
      const rels = await relationshipsFor(zip, DOMParser, entry.name);
      const ids = [];
      for (const r of rels) {
        if (!r.type.endsWith("/image") || r.targetMode.toLowerCase() === "external") continue;
        const target = resolveArchiveTarget(entry.name, r.target);
        const m = target ? mediaCatalog.byArchivePath.get(target) : null;
        if (m) {
          addUnique(m.usedInMasters, pathPosix.basename(entry.name));
          addUnique(ids, m.id);
        }
      }
      masterMedia.set(entry.name, ids);
    } catch { /* Non-fatal master read failure. */ }
  }

  const layoutPlaceholders = new Map();
  const layoutNames = new Map();
  const layoutToMaster = new Map();
  const layoutMedia = new Map();
  const layoutStaticTexts = new Map();
  for (const entry of zip.file(/^ppt\/slideLayouts\/slideLayout\d+\.xml$/i)) {
    try {
      const doc = parseXml(DOMParser, await entry.async("string"), pathPosix.basename(entry.name));
      layoutPlaceholders.set(entry.name, indexPlaceholders(doc, widthEmu, heightEmu));
      const cSld = firstChild(doc.documentElement, "cSld");
      const name = attr(cSld, "name");
      if (name) layoutNames.set(entry.name, name);
      // Extract non-placeholder static text baked into layouts (e.g. "THANK YOU" closing slides).
      const spTree = firstChild(cSld, "spTree");
      const staticTexts = [];
      if (spTree) {
        const walkStatic = (container, tx) => {
          for (const node of unwrapSpTreeChildren(container)) {
            if (node.localName === "grpSp") {
              walkStatic(node, composeGroupTransform(tx, firstChild(node, "grpSpPr")));
            } else if (node.localName === "sp") {
              const nvSpPr = firstChild(node, "nvSpPr");
              const cNvPr = firstChild(nvSpPr, "cNvPr");
              if (attr(cNvPr, "hidden") === "1") continue;
              if (firstChild(firstChild(nvSpPr, "nvPr"), "ph")) continue; // skip placeholders
              const txBody = firstChild(node, "txBody");
              const paras = txBody ? extractParagraphDetails(txBody) : [];
              if (!paras.length) continue;
              const box = normalizeBox(readXfrm(firstChild(node, "spPr")), tx, widthEmu, heightEmu);
              staticTexts.push({
                type: "text",
                fromLayout: true,
                ...(box ? { box } : {}),
                text: paras.map(p => p.text).join("\n"),
              });
            }
          }
        };
        walkStatic(spTree, IDENTITY_TRANSFORM);
      }
      if (staticTexts.length) {
        staticTexts.sort(readingOrderCompare);
        layoutStaticTexts.set(entry.name, staticTexts);
      }
      const rels = await relationshipsFor(zip, DOMParser, entry.name);
      const masterRel = rels.find(r => r.type.endsWith("/slideMaster") && r.targetMode.toLowerCase() !== "external");
      if (masterRel) {
        const masterPath = resolveArchiveTarget(entry.name, masterRel.target);
        if (masterPath) layoutToMaster.set(entry.name, masterPath);
      }
      const ids = [];
      for (const r of rels) {
        if (!r.type.endsWith("/image") || r.targetMode.toLowerCase() === "external") continue;
        const target = resolveArchiveTarget(entry.name, r.target);
        const m = target ? mediaCatalog.byArchivePath.get(target) : null;
        if (m) {
          addUnique(m.usedInLayouts, pathPosix.basename(entry.name));
          addUnique(ids, m.id);
        }
      }
      layoutMedia.set(entry.name, ids);
    } catch { /* Non-fatal layout read failure. */ }
  }

  const selected = requestedSlide === null
    ? slidePaths.map((p, i) => ({ path: p, number: i + 1 }))
    : [{ path: slidePaths[requestedSlide - 1], number: requestedSlide }];

  const slides = [];
  for (const item of selected) {
    abortIfRequested(signal);
    const slideEntry = zip.file(item.path);
    if (!slideEntry) throw presentationError(`The PPTX is missing slide ${item.number}.`);
    const doc = parseXml(DOMParser, await slideEntry.async("string"), `slide ${item.number}`);
    const rels = await relationshipsFor(zip, DOMParser, item.path);
    const relById = new Map(rels.map(r => [r.id, r]));
    const hidden = attr(doc.documentElement, "show") === "0";

    const layoutRel = rels.find(r => r.type.endsWith("/slideLayout") && r.targetMode.toLowerCase() !== "external");
    const layoutPath = layoutRel ? resolveArchiveTarget(item.path, layoutRel.target) : null;
    const masterPath = layoutPath ? layoutToMaster.get(layoutPath) : null;
    const layoutName = layoutPath ? (layoutNames.get(layoutPath) || pathPosix.basename(layoutPath, ".xml")) : "";
    const inheritedMasterImages = [
      ...new Set([
        ...(layoutPath ? (layoutMedia.get(layoutPath) || []) : []),
        ...(masterPath ? (masterMedia.get(masterPath) || []) : []),
      ]),
    ];

    const resolvePlaceholder = (type, idx) =>
      lookupPlaceholderBox(layoutPath ? layoutPlaceholders.get(layoutPath) : null, type, idx)
      || lookupPlaceholderBox(masterPath ? masterPlaceholders.get(masterPath) : null, type, idx);

    const elementsOut = [];
    let vectorShapeCount = 0;
    let connectorCount = 0;
    const seenSlideMediaIds = new Set();

    const walkTree = async (container, tx) => {
      for (const node of unwrapSpTreeChildren(container)) {
        if (node.localName === "grpSp") {
          const nextTx = composeGroupTransform(tx, firstChild(node, "grpSpPr"));
          await walkTree(node, nextTx);
          continue;
        }
        if (node.localName === "cxnSp") {
          connectorCount += 1;
          continue;
        }
        if (node.localName === "sp") {
          const nvSpPr = firstChild(node, "nvSpPr");
          const cNvPr = firstChild(nvSpPr, "cNvPr");
          if (attr(cNvPr, "hidden") === "1") continue;
          const nvPr = firstChild(nvSpPr, "nvPr");
          const ph = firstChild(nvPr, "ph");
          const phType = attr(ph, "type") || null;
          const phIdx = attr(ph, "idx") || null;
          const name = attr(cNvPr, "name");
          const rawBox = readXfrm(firstChild(node, "spPr"));
          const box = normalizeBox(rawBox, tx, widthEmu, heightEmu) || (ph ? resolvePlaceholder(phType, phIdx) : null);
          const txBody = firstChild(node, "txBody");
          const paraDetails = txBody ? extractParagraphDetails(txBody) : [];
          if (paraDetails.length) {
            const hasRichParaMeta = paraDetails.length > 1
              && paraDetails.some(p => p.level || p.bullet || p.fontSizePt !== paraDetails[0].fontSizePt || Boolean(p.bold) !== Boolean(paraDetails[0].bold));
            const firstP = paraDetails[0];
            elementsOut.push({
              type: "text",
              ...(name ? { name } : {}),
              ...(phType ? { placeholder: phType } : {}),
              ...(box ? { box } : {}),
              ...(firstP.fontSizePt ? { fontSizePt: firstP.fontSizePt } : {}),
              ...(firstP.bold ? { bold: true } : {}),
              ...(firstP.bullet && !hasRichParaMeta ? { bullet: true } : {}),
              text: paraDetails.map(p => p.text).join("\n"),
              ...(hasRichParaMeta ? { paragraphs: paraDetails } : {}),
            });
          } else {
            // Count meaningful non-text shapes (skip full-bleed background rects).
            if (!box || (box.w < 95 || box.h < 95)) vectorShapeCount += 1;
          }
          continue;
        }
        if (node.localName === "pic") {
          const nvPicPr = firstChild(node, "nvPicPr");
          const cNvPr = firstChild(nvPicPr, "cNvPr");
          if (attr(cNvPr, "hidden") === "1") continue;
          const name = attr(cNvPr, "name");
          const descr = attr(cNvPr, "descr");
          const rawBox = readXfrm(firstChild(node, "spPr"));
          const box = normalizeBox(rawBox, tx, widthEmu, heightEmu);
          const { primaryRelId, svgRelId } = extractBlipIds(node);
          const resolveMedia = rId => {
            if (!rId) return null;
            const rel = relById.get(rId);
            if (!rel || rel.targetMode.toLowerCase() === "external") return null;
            const target = resolveArchiveTarget(item.path, rel.target);
            return target ? mediaCatalog.byArchivePath.get(target) : null;
          };
          const primary = resolveMedia(primaryRelId);
          const svg = resolveMedia(svgRelId);
          if (primary) {
            addUnique(primary.usedOnSlides, item.number);
            seenSlideMediaIds.add(primary.id);
          }
          if (svg) {
            addUnique(svg.usedOnSlides, item.number);
            seenSlideMediaIds.add(svg.id);
          }
          if (primary || svg) {
            elementsOut.push({
              type: "image",
              ...(name ? { name } : {}),
              ...(descr ? { description: descr } : {}),
              ...(box ? { box } : {}),
              mediaId: (primary || svg).id,
              ...(primary && svg && primary.id !== svg.id ? { svgMediaId: svg.id } : {}),
            });
          }
          continue;
        }
        if (node.localName === "graphicFrame") {
          const nvPr = firstChild(node, "nvGraphicFramePr");
          const cNvPr = firstChild(nvPr, "cNvPr");
          const isHidden = attr(cNvPr, "hidden") === "1";
          const name = attr(cNvPr, "name");
          const rawBox = readXfrm(node);
          const box = normalizeBox(rawBox, tx, widthEmu, heightEmu);

          const oleObj = elements(node).find(el => el.localName === "oleObj");
          if (oleObj) {
            // Inspect the whole graphicFrame (including mc:Fallback) so OLE preview images stay classified as ole-preview.
            const { primaryRelId } = extractBlipIds(node);
            const previewRel = primaryRelId ? relById.get(primaryRelId) : null;
            const previewTarget = previewRel && previewRel.targetMode.toLowerCase() !== "external" ? resolveArchiveTarget(item.path, previewRel.target) : null;
            const previewMedia = previewTarget ? mediaCatalog.byArchivePath.get(previewTarget) : null;
            if (previewMedia) addUnique(previewMedia.usedAsOlePreviewOnSlides, item.number);
            if (isHidden) continue; // skip hidden add-in metadata OLEs like think-cell data
            const oleRel = relById.get(relAttr(oleObj, "id"));
            const target = oleRel && oleRel.targetMode.toLowerCase() !== "external" ? resolveArchiveTarget(item.path, oleRel.target) : null;
            elementsOut.push({
              type: "ole",
              ...(name ? { name } : {}),
              ...(box ? { box } : {}),
              progId: attr(oleObj, "progId") || "OLE",
              ...(target ? { target } : {}),
              ...(previewMedia ? { previewMediaId: previewMedia.id } : {}),
            });
            continue;
          }
          if (isHidden) continue;

          const tblEl = elements(node).find(el => el.localName === "tbl");
          if (tblEl) {
            elementsOut.push({
              type: "table",
              ...(name ? { name } : {}),
              ...(box ? { box } : {}),
              ...extractTable(tblEl),
            });
            continue;
          }

          const chartRef = elements(node).find(el => el.localName === "chart" && relAttr(el, "id"));
          if (chartRef) {
            const rel = relById.get(relAttr(chartRef, "id"));
            const chartPath = rel && rel.targetMode.toLowerCase() !== "external" ? resolveArchiveTarget(item.path, rel.target) : null;
            if (chartPath) {
              const chart = await extractChart(zip, DOMParser, chartPath, readWorkbook);
              if (chart) {
                elementsOut.push({
                  type: "chart",
                  ...(name ? { name } : {}),
                  ...(box ? { box } : {}),
                  ...chart,
                });
              }
            }
            continue;
          }

          const dgmRef = elements(node).find(el => el.localName === "relIds");
          if (dgmRef) {
            const dmRel = relById.get(relAttr(dgmRef, "dm"));
            const dataPath = dmRel && dmRel.targetMode.toLowerCase() !== "external" ? resolveArchiveTarget(item.path, dmRel.target) : null;
            const drawRel = rels.find(r => r.type.endsWith("/diagramDrawing") && r.targetMode.toLowerCase() !== "external");
            const drawPath = drawRel ? resolveArchiveTarget(item.path, drawRel.target) : null;
            const smartart = await extractSmartArt(zip, DOMParser, dataPath, drawPath);
            elementsOut.push({
              type: "smartart",
              ...(name ? { name } : {}),
              ...(box ? { box } : {}),
              ...smartart,
            });
            continue;
          }
        }
      }
    };

    const cSld = firstChild(doc.documentElement, "cSld");
    const spTree = firstChild(cSld, "spTree");
    if (spTree) await walkTree(spTree, IDENTITY_TRANSFORM);

    // Also inspect slide .rels for any direct image relationships not caught in spTree (e.g. slide-specific background fill).
    for (const r of rels) {
      if (!r.type.endsWith("/image") || r.targetMode.toLowerCase() === "external") continue;
      const target = resolveArchiveTarget(item.path, r.target);
      const m = target ? mediaCatalog.byArchivePath.get(target) : null;
      if (m && !seenSlideMediaIds.has(m.id) && !m.usedAsOlePreviewOnSlides.includes(item.number)) {
        addUnique(m.usedOnSlides, item.number);
        seenSlideMediaIds.add(m.id);
      }
    }

    // If the slide itself has no elements (e.g. a closing "Thank You" slide baked into its slideLayout), include the layout's static text.
    if (!elementsOut.length && layoutPath && layoutStaticTexts.has(layoutPath)) {
      elementsOut.push(...layoutStaticTexts.get(layoutPath).map(el => ({ ...el })));
    }

    elementsOut.sort(readingOrderCompare);

    // Speaker notes
    const noteRel = rels.find(r => r.type.endsWith("/notesSlide") && r.targetMode.toLowerCase() !== "external");
    let notes = [];
    if (noteRel) {
      const notesPath = resolveArchiveTarget(item.path, noteRel.target);
      const notesEntry = notesPath ? zip.file(notesPath) : null;
      if (notesEntry) notes = extractParagraphs(parseXml(DOMParser, await notesEntry.async("string"), `slide ${item.number} notes`), { skipFields: true });
    }

    // Infer slide title: prefer title/ctrTitle placeholder, else top-most prominent text box.
    const titleEl = elementsOut.find(e => e.type === "text" && (e.placeholder === "title" || e.placeholder === "ctrTitle"))
      || elementsOut.find(e => e.type === "text" && (!e.box || e.box.y <= 22) && e.text.trim().length > 1 && e.text.trim().length <= 160)
      || elementsOut.find(e => e.type === "text" && e.text.trim().length > 1);
    const title = titleEl ? titleEl.text.split("\n")[0].trim().slice(0, 140) : "";

    // Inspection flags
    const charts = elementsOut.filter(e => e.type === "chart");
    const tables = elementsOut.filter(e => e.type === "table");
    const smartarts = elementsOut.filter(e => e.type === "smartart");
    const images = elementsOut.filter(e => e.type === "image");
    const oles = elementsOut.filter(e => e.type === "ole");

    const inspectionReasons = [];
    for (const ch of charts) {
      if (ch.missingCategories) inspectionReasons.push(`Chart (${ch.chartPath.split("/").pop()}) has empty category labels — verify adjacent text labels.`);
    }
    for (const img of images) {
      const m = mediaCatalog.list.find(x => x.id === img.mediaId);
      const bigBox = img.box && img.box.w >= 25 && img.box.h >= 20;
      const bigRaster = m && RASTER_EXTS.has(m.ext) && m.originalBytes >= 30 * 1024;
      if (bigBox || bigRaster) {
        inspectionReasons.push(`Large content image ${img.mediaId}${img.box ? ` (${img.box.w}%×${img.box.h}%)` : ""} may contain visual data or screenshots.`);
        break;
      }
    }
    if (vectorShapeCount >= 12 || connectorCount >= 4) {
      inspectionReasons.push(`Contains ${vectorShapeCount} non-text shapes and ${connectorCount} connectors (possible hand-drawn diagram).`);
    }
    if (oles.length && elementsOut.filter(e => e.type === "text").length === 0) {
      inspectionReasons.push(`Contains embedded OLE object (${oles[0].progId}) with no text fallback.`);
    }

    // Flat paragraphs for backwards compatibility with readPptxPresentation.
    const paragraphs = [];
    for (const el of elementsOut) {
      if (el.type === "text") {
        if (el.paragraphs?.length) paragraphs.push(...el.paragraphs.map(p => p.text));
        else if (el.text) paragraphs.push(...el.text.split("\n").filter(Boolean));
      } else if (el.type === "table") {
        for (const row of el.rows) {
          const line = row.filter(Boolean).join(" | ");
          if (line) paragraphs.push(line);
        }
      } else if (el.type === "smartart") {
        paragraphs.push(...el.texts);
      }
    }

    slides.push({
      number: item.number,
      path: item.path,
      ...(hidden ? { hidden: true } : {}),
      ...(layoutName ? { layout: layoutName } : {}),
      ...(title ? { title } : {}),
      elements: elementsOut,
      ...(inheritedMasterImages.length ? { masterImages: inheritedMasterImages } : {}),
      notes,
      imageCount: rels.filter(r => r.type.endsWith("/image") && r.targetMode.toLowerCase() !== "external").length,
      paragraphs,
      flags: {
        hasCharts: charts.length > 0,
        hasTables: tables.length > 0,
        hasSmartArt: smartarts.length > 0,
        hasImages: images.length > 0,
        hasOle: oles.length > 0,
        vectorShapeCount,
        connectorCount,
        needsVisualInspection: inspectionReasons.length > 0,
        ...(inspectionReasons.length ? { inspectionReasons } : {}),
      },
    });
  }

  // Finalize media roles now that all slides have been scanned.
  for (const m of mediaCatalog.list) {
    const onSlide = m.usedOnSlides.length > 0;
    const onMasterOrLayout = m.usedInMasters.length > 0 || m.usedInLayouts.length > 0;
    const onOle = m.usedAsOlePreviewOnSlides.length > 0;
    if (onSlide && onMasterOrLayout) m.role = "mixed";
    else if (onSlide) m.role = "slide";
    else if (onMasterOrLayout) m.role = m.usedInMasters.length ? "master" : "layout";
    else if (onOle) m.role = "ole-preview";
    else m.role = "unused";
    m.isMasterOrLayout = m.role === "master" || m.role === "layout";
  }

  const media = mediaCatalog.list.map(m => {
    const copy = { ...m };
    if (!includeMediaBytes) delete copy._bytes;
    return copy;
  });

  return {
    extractorVersion: EXTRACTOR_VERSION,
    totalSlides,
    meta: {
      slideCount: totalSlides,
      widthEmu,
      heightEmu,
      widthIn: round1(widthEmu / EMU_PER_INCH),
      heightIn: round1(heightEmu / EMU_PER_INCH),
      aspectRatio: aspectRatioLabel(widthEmu, heightEmu),
      ...coreProps,
    },
    media,
    slides,
  };
}

// Optimize one media file onto disk so it stays within PenEcho's 200k-character Canvas slide budget.
async function writeOptimizedMedia(sharp, mediaItem, destBaseNoExt) {
  const bytes = mediaItem._bytes;
  if (!bytes) return null;
  const ext = mediaItem.ext;

  // SVGs are tiny, crisp, and already web-ready.
  if (ext === ".svg") {
    const outPath = `${destBaseNoExt}.svg`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, bytes);
    return {
      outPath,
      optimizedBytes: bytes.length,
      estimatedBase64Chars: Math.ceil(bytes.length / 3) * 4,
      optimizedWidth: mediaItem.width || null,
      optimizedHeight: mediaItem.height || null,
      webReady: true,
    };
  }

  // Non-raster formats like EMF/WMF cannot be rendered directly by browsers.
  if (!sharp || !RASTER_EXTS.has(ext)) {
    const outPath = `${destBaseNoExt}${ext}`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, bytes);
    return {
      outPath,
      optimizedBytes: bytes.length,
      estimatedBase64Chars: Math.ceil(bytes.length / 3) * 4,
      optimizedWidth: mediaItem.width || null,
      optimizedHeight: mediaItem.height || null,
      webReady: RASTER_EXTS.has(ext),
    };
  }

  try {
    const meta = await sharp(bytes).metadata();
    const width = meta.width || MAX_IMAGE_WIDTH;
    const height = meta.height || 720;
    const hasAlpha = Boolean(meta.hasAlpha);

    // If original is already small and within width bounds, preserve format cleanly.
    if (bytes.length <= 45 * 1024 && width <= MAX_IMAGE_WIDTH && (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp")) {
      const keepExt = ext === ".jpeg" ? ".jpg" : ext;
      const outPath = `${destBaseNoExt}${keepExt}`;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, bytes);
      return {
        outPath,
        optimizedBytes: bytes.length,
        estimatedBase64Chars: Math.ceil(bytes.length / 3) * 4,
        optimizedWidth: width,
        optimizedHeight: height,
        webReady: true,
      };
    }

    // Try PNG (palette-compressed) first if it has alpha transparency; otherwise JPEG.
    const tryEncode = async (targetW, format, quality) => {
      let pipeline = sharp(bytes).resize({ width: Math.min(width, targetW), withoutEnlargement: true });
      if (format === "png") {
        pipeline = pipeline.png({ compressionLevel: 9, palette: true, quality });
      } else {
        pipeline = pipeline.flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true });
      }
      const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
      return { data, info, ext: format === "png" ? ".png" : ".jpg" };
    };

    let best = null;
    if (hasAlpha) {
      const pngAttempt = await tryEncode(MAX_IMAGE_WIDTH, "png", 85);
      best = pngAttempt;
      if (best.data.length > TARGET_IMAGE_MAX_BYTES) {
        const pngSmaller = await tryEncode(960, "png", 75);
        if (pngSmaller.data.length < best.data.length) best = pngSmaller;
      }
    }
    if (!best || best.data.length > TARGET_IMAGE_MAX_BYTES) {
      for (const [w, q] of [[MAX_IMAGE_WIDTH, 82], [1024, 76], [880, 68], [720, 60], [600, 52], [480, 46]]) {
        const jpgAttempt = await tryEncode(w, "jpg", q);
        if (!best || jpgAttempt.data.length < best.data.length) best = jpgAttempt;
        if (best.data.length <= TARGET_IMAGE_MAX_BYTES) break;
      }
    }

    const outPath = `${destBaseNoExt}${best.ext}`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, best.data);
    return {
      outPath,
      optimizedBytes: best.data.length,
      estimatedBase64Chars: Math.ceil(best.data.length / 3) * 4,
      optimizedWidth: best.info.width,
      optimizedHeight: best.info.height,
      webReady: true,
    };
  } catch {
    const outPath = `${destBaseNoExt}${ext}`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, bytes);
    return {
      outPath,
      optimizedBytes: bytes.length,
      estimatedBase64Chars: Math.ceil(bytes.length / 3) * 4,
      optimizedWidth: mediaItem.width || null,
      optimizedHeight: mediaItem.height || null,
      webReady: RASTER_EXTS.has(ext),
    };
  }
}

function safeStem(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_").replace(/\s+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
  const keySource = process.platform === "win32" ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
  const hash = crypto.createHash("sha1").update(keySource).digest("hex").slice(0, 12);
  return cleaned ? `${cleaned}-${hash}` : `deck-${hash}`;
}

function unpackedKeyFor(pptxPath) {
  return safeStem(pptxPath);
}

// Store unpacked PPTX intermediates in PenEcho's OS-authorized cache directory (outside user docs & source repos)
// so they never bloat backups/cloud sync and are automatically reclaimed by the cache sweeper.
function unpackedDirFor(pptxPath, cacheOptions = {}) {
  return path.join(unpackedBucketDir("pptx", cacheOptions), unpackedKeyFor(pptxPath));
}

function formatDeckSummary(deck, { sourceName = "", unpackedRel = "", cacheImagePrefix = "" } = {}) {
  const lines = [];
  lines.push(`# PPTX Extract: ${sourceName || deck.meta?.title || "Presentation"}`);
  lines.push("");
  lines.push(`- **Slides:** ${deck.totalSlides} (${deck.meta.aspectRatio}, ${deck.meta.widthIn}×${deck.meta.heightIn} in)`);
  const contentMedia = deck.media.filter(m => m.role === "slide" || m.role === "mixed");
  const masterMedia = deck.media.filter(m => m.isMasterOrLayout);
  lines.push(`- **Slide content media:** ${contentMedia.length} | **Master/layout logos & backgrounds:** ${masterMedia.length} (kept separate in \`assets/master/\`)`);
  lines.push(`- **All slides (read this first):** Read \`slides.md\` for every slide's full text, tables, chart numbers, SmartArt, speaker notes, and image paths in one pass (no scripts needed).`);
  lines.push(`- **Structured JSON (coordinates & raw Excel):** Read \`deck.json\` or \`slides/slide-01.json\` … \`slides/slide-${String(deck.totalSlides).padStart(2, "0")}.json\`. Schema: each slide has \`{ number, title, layout, elements[], masterImages[], notes[], flags }\`; items in \`elements[]\` have \`type\` (\`"text"|"table"|"chart"|"smartart"|"image"|"ole"|"shape"|"connector"\`) and optional \`box: { x, y, w, h }\`; merged cells in \`table.rows[r][c]\` are \`null\` (spans in \`table.merges\`).`);
  if (cacheImagePrefix) {
    lines.push(`- **Images in PenEcho slides:** Reference unpacked images directly with \`<img src="${cacheImagePrefix}...">\` (PenEcho automatically inlines cached slide images—never paste raw base64 into HTML).`);
  } else if (unpackedRel) {
    lines.push(`- **Images in PenEcho slides:** Reference unpacked images directly with relative \`<img src="${unpackedRel}/assets/...">\` (PenEcho automatically inlines local slide images—never paste raw base64 into HTML).`);
  } else {
    lines.push(`- **Images in PenEcho slides:** Reference unpacked images via \`penecho-cache://pptx/<key>/assets/...\` or local relative \`<img src="...">\` paths (PenEcho automatically inlines them—never paste raw base64 into HTML).`);
  }
  lines.push("");
  lines.push("## Slides");
  lines.push("");
  lines.push("| # | Title | Content | Flags |");
  lines.push("|---:|---|---|---|");
  for (const s of deck.slides) {
    const parts = [];
    const textCount = s.elements.filter(e => e.type === "text").length;
    const chartCount = s.elements.filter(e => e.type === "chart").length;
    const tableCount = s.elements.filter(e => e.type === "table").length;
    const smartCount = s.elements.filter(e => e.type === "smartart").length;
    const imgCount = s.elements.filter(e => e.type === "image").length;
    const oleCount = s.elements.filter(e => e.type === "ole").length;
    if (textCount) parts.push(`${textCount} text`);
    if (chartCount) parts.push(`${chartCount} chart${chartCount > 1 ? "s" : ""}`);
    if (tableCount) parts.push(`${tableCount} table${tableCount > 1 ? "s" : ""}`);
    if (smartCount) parts.push(`${smartCount} SmartArt`);
    if (imgCount) parts.push(`${imgCount} img`);
    if (oleCount) parts.push(`${oleCount} OLE`);
    if (s.notes?.length) parts.push("notes");
    const flags = [];
    if (s.hidden) flags.push("hidden");
    if (s.flags?.needsVisualInspection) flags.push(`inspect: ${s.flags.inspectionReasons[0]}`);
    const titleCell = (s.title || "(untitled)").replace(/\|/g, "\\|").slice(0, 80);
    const flagCell = flags.join("; ").replace(/\|/g, "\\|");
    lines.push(`| ${s.number} | ${titleCell} | ${parts.join(", ") || "empty"} | ${flagCell} |`);
  }

  const chartsAll = deck.slides.flatMap(s => s.elements.filter(e => e.type === "chart").map(c => ({ slide: s.number, chart: c })));
  if (chartsAll.length) {
    lines.push("");
    lines.push("## Charts");
    lines.push("");
    for (const { slide, chart } of chartsAll) {
      const serNames = chart.series.map(s => s.name || "(unnamed)").join(", ");
      const catInfo = chart.missingCategories
        ? "MISSING category labels"
        : chart.categories
          ? `${chart.categories.length} categories`
          : `${chart.series[0]?.xValues?.length || 0} XY points`;
      lines.push(`- **Slide ${slide}** (${pathPosix.basename(chart.chartPath)}): ${chart.chartType}, ${catInfo}, series: ${serNames}${chart.embeddedWorkbook ? ` (+ ${pathPosix.basename(chart.embeddedWorkbook.path)})` : ""}`);
    }
  }

  if (contentMedia.length) {
    lines.push("");
    lines.push("## Slide content images");
    lines.push("");
    for (const m of contentMedia) {
      const sizeStr = m.optimizedBytes ? `${Math.round(m.optimizedBytes / 1024)} KB` : `${Math.round(m.originalBytes / 1024)} KB`;
      lines.push(`- \`${m.file || m.id}\` (slides: ${m.usedOnSlides.join(", ")}, ${m.optimizedWidth || m.width || "?"}×${m.optimizedHeight || m.height || "?"}, ${sizeStr}${m.webReady === false ? ", non-web format" : ""})`);
    }
  }

  if (masterMedia.length) {
    lines.push("");
    lines.push("## Master / layout media (logos & backgrounds)");
    lines.push("");
    for (const m of masterMedia) {
      lines.push(`- \`${m.file || m.id}\` (${m.role}, ${m.width || "?"}×${m.height || "?"}, ${Math.round((m.optimizedBytes || m.originalBytes) / 1024)} KB)`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function escapeMdCell(value) {
  if (value === null || value === undefined) return "↳";
  return String(value).replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|").trim();
}

// Compact Markdown rendering of all slides (text, GFM tables with merged-cell markers,
// chart numbers, SmartArt trees, content images, and speaker notes) so agents can read an
// entire presentation in one file read without writing JSON-dump scripts.
function formatSlidesMarkdown(deck, { sourceName = "", unpackedRel = "", cacheImagePrefix = "" } = {}) {
  const lines = [];
  const title = sourceName || deck.meta?.title || "Presentation";
  lines.push(`# PPTX Slides: ${title} (${deck.totalSlides} slides)`);
  lines.push("");
  lines.push("- **How to use:** All slide text, tables, charts, SmartArt, speaker notes, and content image paths are below. Read `summary.md` for the slide/media index, or `slides/slide-NN.json` / `deck.json` only when you need exact bounding-box coordinates (`elements[].box`) or raw embedded Excel sheets.");
  if (cacheImagePrefix) {
    lines.push(`- **Images in PenEcho slides:** Reference content images as \`<img src="${cacheImagePrefix}<file-after-assets/>">\` (for example \`assets/img-10.jpg\` → \`${cacheImagePrefix}img-10.jpg\`). PenEcho inlines them automatically—never paste base64.`);
  } else if (unpackedRel) {
    lines.push(`- **Images in PenEcho slides:** Reference content images as \`<img src="${unpackedRel}/<file>">\`. PenEcho inlines them automatically—never paste base64.`);
  }

  const mediaById = new Map((deck.media || []).map(m => [m.id, m]));

  for (const slide of deck.slides || []) {
    const cleanTitle = String(slide.title || "").replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
    const heading = `## Slide ${slide.number}${cleanTitle ? `: ${cleanTitle}` : ""}${slide.hidden ? " [HIDDEN]" : ""}`;
    lines.push("");
    lines.push(heading);

    const els = slide.elements || [];
    let wroteBody = false;
    let lastKind = "";
    let skippedTitleOnce = false;
    const imageRefs = [];

    for (const el of els) {
      if (el.type === "text") {
        const raw = String(el.text || "").replace(/\r\n/g, "\n").trim();
        if (!raw) continue;
        const flat = raw.replace(/\s+/g, " ").trim();
        if (!skippedTitleOnce && cleanTitle && flat === cleanTitle && (el.placeholder === "title" || el.placeholder === "ctrTitle")) {
          skippedTitleOnce = true;
          continue;
        }
        if (el.placeholder === "sldNum" && flat === String(slide.number)) continue;
        const tag = el.placeholder && el.placeholder !== "body" && el.placeholder !== "title" && el.placeholder !== "ctrTitle" && el.placeholder !== "sldNum"
          ? `[${el.placeholder}] `
          : "";
        // Keep consecutive text boxes compact (no blank lines between every box) so even 25–30 slide decks stay well under 800 lines.
        if (lastKind !== "text") lines.push("");
        const parts = raw.split("\n").map(l => l.trim()).filter(Boolean);
        lines.push(`- ${tag}${parts.join(" / ")}`);
        wroteBody = true;
        lastKind = "text";
      } else if (el.type === "table") {
        const rows = Array.isArray(el.rows) ? el.rows : [];
        if (!rows.length) continue;
        const colCount = Math.max(el.colCount || 0, ...rows.map(r => (Array.isArray(r) ? r.length : 0)));
        if (!colCount) continue;
        lines.push("");
        if (rows.length === 1 && colCount === 1) {
          const single = rows[0]?.[0];
          if (single !== null && single !== undefined && String(single).trim()) {
            const parts = String(single).replace(/\r\n/g, "\n").split("\n").map(l => l.trim()).filter(Boolean);
            lines.push(`- ${parts.join(" / ")}`);
            wroteBody = true;
            lastKind = "text";
          }
          continue;
        }
        const padRow = r => {
          const cells = Array.isArray(r) ? r : [];
          const out = [];
          for (let c = 0; c < colCount; c++) out.push(escapeMdCell(c < cells.length ? cells[c] : ""));
          return `| ${out.join(" | ")} |`;
        };
        lines.push(padRow(rows[0]));
        lines.push(`| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`);
        for (let r = 1; r < rows.length; r++) lines.push(padRow(rows[r]));
        wroteBody = true;
        lastKind = "table";
      } else if (el.type === "chart") {
        lines.push("");
        lines.push(`**Chart (${el.chartType}${el.title ? `: ${el.title}` : ""}):**`);
        if (el.missingCategories) {
          lines.push("- Categories: `[MISSING in source chart/Excel]`");
        } else if (el.categories?.length) {
          lines.push(`- Categories: ${el.categories.map(c => (c === null ? "(empty)" : c)).join(", ")}`);
        }
        for (const s of el.series || []) {
          if (Array.isArray(s.xValues)) {
            const xs = (s.xDisplayValues || s.xValues).map(v => (v === null ? "null" : v)).join(", ");
            const ys = (s.yDisplayValues || s.yValues || []).map(v => (v === null ? "null" : v)).join(", ");
            lines.push(`- Series "${s.name || "(unnamed)"}": x=[${xs}] y=[${ys}]`);
          } else {
            const vals = (s.displayValues || s.values || []).map(v => (v === null ? "null" : v)).join(", ");
            lines.push(`- Series "${s.name || "(unnamed)"}": [${vals}]`);
          }
        }
        if (el.embeddedWorkbook?.path) {
          lines.push(`- Embedded workbook: \`${pathPosix.basename(el.embeddedWorkbook.path)}\``);
        }
        if (el.warnings?.length) {
          lines.push(`- Warnings: ${el.warnings.join(" | ")}`);
        }
        wroteBody = true;
        lastKind = "chart";
      } else if (el.type === "smartart") {
        const renderNodes = (nodes, depth = 0) => nodes.flatMap(n => [
          `${"  ".repeat(depth)}- ${n.text}`,
          ...(n.children ? renderNodes(n.children, depth + 1) : []),
        ]);
        const tree = el.nodes?.length ? renderNodes(el.nodes) : (el.texts || []).map(t => `- ${t}`);
        if (tree.length) {
          lines.push("");
          lines.push("**SmartArt:**");
          lines.push(...tree);
          wroteBody = true;
          lastKind = "smartart";
        }
      } else if (el.type === "image") {
        const m = mediaById.get(el.mediaId);
        const ref = el.file || m?.file || el.mediaId;
        const dims = (m?.optimizedWidth || m?.width) && (m?.optimizedHeight || m?.height)
          ? `${m.optimizedWidth || m.width}×${m.optimizedHeight || m.height}`
          : "";
        imageRefs.push(dims ? `\`${ref}\` (${dims})` : `\`${ref}\``);
      } else if (el.type === "ole") {
        lines.push("");
        lines.push(`**OLE object:** ${el.progId || el.name || "embedded"}${el.previewFile ? ` (preview: \`${el.previewFile}\`)` : ""}`);
        wroteBody = true;
        lastKind = "ole";
      }
    }

    if (imageRefs.length) {
      lines.push("");
      if (imageRefs.length <= 6) {
        lines.push(`**Images (${imageRefs.length}):** ${imageRefs.join(", ")}`);
      } else {
        const unique = [...new Set(imageRefs)];
        lines.push(`**Images (${imageRefs.length}):** ${unique.join(", ")}`);
      }
      wroteBody = true;
    }

    if (slide.notes?.length) {
      lines.push("");
      lines.push(`**Speaker notes:** ${slide.notes.join("\n")}`);
      wroteBody = true;
    }

    if (slide.flags?.needsVisualInspection && slide.flags.inspectionReasons?.length) {
      lines.push("");
      lines.push(`> **Visual inspection note:** ${slide.flags.inspectionReasons.join(" ")}`);
      wroteBody = true;
    }

    if (!wroteBody) {
      lines.push("");
      lines.push("*(title-only or blank slide)*");
    }
  }

  return `${lines.join("\n")}\n`;
}

async function unpackPptxToDir(pptxPath, outDir = "", {
  unpackedRel = "",
  cacheImagePrefix = "",
  cacheOptions = null,
  sweep = true,
  sweepOptions = null,
  force = false,
  signal,
} = {}) {
  const targetDir = outDir || unpackedDirFor(pptxPath, { ...(cacheOptions || {}), writable: true });
  const cacheKey = path.basename(targetDir);
  const effectivePrefix = cacheImagePrefix || (!unpackedRel ? `penecho-cache://pptx/${cacheKey}/assets/` : "");
  const stat = fs.statSync(pptxPath);
  const deckJsonPath = path.join(targetDir, "deck.json");
  const summaryPath = path.join(targetDir, "summary.md");
  const slidesMdPath = path.join(targetDir, "slides.md");
  const sourceSig = {
    extractorVersion: EXTRACTOR_VERSION,
    sourceName: path.basename(pptxPath),
    sourceSize: stat.size,
    sourceMtimeMs: Math.round(stat.mtimeMs),
  };

  if (!force && fs.existsSync(deckJsonPath) && fs.existsSync(summaryPath) && fs.existsSync(slidesMdPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(deckJsonPath, "utf8"));
      if (
        existing?.source?.extractorVersion === sourceSig.extractorVersion
        && existing?.source?.sourceSize === sourceSig.sourceSize
        && existing?.source?.sourceMtimeMs === sourceSig.sourceMtimeMs
      ) {
        touchCacheEntry(targetDir);
        return { outDir: targetDir, cacheKey, cacheImagePrefix: effectivePrefix, deckJsonPath, summaryPath, slidesMdPath, slidesDir: path.join(targetDir, "slides"), cached: true, deck: existing };
      }
    } catch { /* Re-extract if corrupted. */ }
  }

  const bytes = fs.readFileSync(pptxPath);
  const deck = await extractPptx(bytes, { signal, includeMediaBytes: true });

  let sharp = null;
  try { sharp = require("sharp"); } catch { sharp = null; }

  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  const assetsDir = path.join(targetDir, "assets");
  const masterDir = path.join(assetsDir, "master");
  const oleDir = path.join(assetsDir, "ole");

  const mediaById = new Map();
  for (const m of deck.media) {
    abortIfRequested(signal);
    const subDir = m.isMasterOrLayout ? masterDir : m.role === "ole-preview" ? oleDir : assetsDir;
    const saved = await writeOptimizedMedia(sharp, m, path.join(subDir, m.id));
    if (saved) {
      m.file = path.relative(targetDir, saved.outPath).split(path.sep).join("/");
      m.optimizedBytes = saved.optimizedBytes;
      m.estimatedBase64Chars = saved.estimatedBase64Chars;
      if (saved.optimizedWidth) m.optimizedWidth = saved.optimizedWidth;
      if (saved.optimizedHeight) m.optimizedHeight = saved.optimizedHeight;
      m.webReady = saved.webReady;
    }
    delete m._bytes;
    mediaById.set(m.id, m);
  }

  // Attach convenience `file` paths to image elements on slides so agents don't even have to cross-reference media[].
  for (const s of deck.slides) {
    for (const el of s.elements) {
      if (el.type === "image") {
        const m = mediaById.get(el.mediaId);
        if (m?.file) el.file = m.file;
        if (el.svgMediaId) {
          const sm = mediaById.get(el.svgMediaId);
          if (sm?.file) el.svgFile = sm.file;
        }
      }
    }
    // Drop redundant flat `paragraphs` array from disk deck.json to save tokens (elements[] already holds full text).
    delete s.paragraphs;
  }

  deck.source = sourceSig;
  const summary = formatDeckSummary(deck, { sourceName: sourceSig.sourceName, unpackedRel, cacheImagePrefix: effectivePrefix });
  const slidesMd = formatSlidesMarkdown(deck, { sourceName: sourceSig.sourceName, unpackedRel, cacheImagePrefix: effectivePrefix });

  // Atomic writes via temp files so concurrent readers never see partial JSON.
  const writeFileAtomic = (target, content) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, target);
  };
  // Write compact JSON (one line per media entry / slide) so deck.json is both greppable and ~3x smaller in tokens.
  const deckText = [
    "{",
    `"extractorVersion":${JSON.stringify(deck.extractorVersion)},`,
    `"totalSlides":${JSON.stringify(deck.totalSlides)},`,
    `"source":${JSON.stringify(deck.source)},`,
    `"meta":${JSON.stringify(deck.meta)},`,
    `"media":[`,
    deck.media.map(m => JSON.stringify(m)).join(",\n"),
    `],`,
    `"slides":[`,
    deck.slides.map(s => JSON.stringify(s)).join(",\n"),
    `]}`,
  ].join("\n");
  writeFileAtomic(deckJsonPath, deckText);
  writeFileAtomic(summaryPath, summary);
  writeFileAtomic(slidesMdPath, slidesMd);

  // Also emit per-slide JSON files so agents can read individual slides in ~1k tokens each.
  const slidesDir = path.join(targetDir, "slides");
  fs.mkdirSync(slidesDir, { recursive: true });
  const pad = Math.max(2, String(deck.totalSlides).length);
  for (const s of deck.slides) {
    const slideFile = path.join(slidesDir, `slide-${String(s.number).padStart(pad, "0")}.json`);
    writeFileAtomic(slideFile, JSON.stringify(s, null, 2));
  }

  touchCacheEntry(targetDir);
  if (sweep) {
    try {
      sweepCacheBucket(path.dirname(targetDir), { ...(sweepOptions || {}), keepNames: new Set([cacheKey]) });
    } catch { /* Best-effort cache reclamation. */ }
  }

  return { outDir: targetDir, cacheKey, cacheImagePrefix: effectivePrefix, deckJsonPath, summaryPath, slidesMdPath, slidesDir: path.join(targetDir, "slides"), cached: false, deck };
}

// Rich human/model-readable text representation for Canvas Agent's read_document tool
// (preserves existing "Slide N" / "Speaker notes:" / "Embedded images: N" markers for compatibility).
function formatSlideForReader(slide, deck = null) {
  const sections = [`Slide ${slide.number}${slide.hidden ? " [HIDDEN]" : ""}${slide.layout ? ` (${slide.layout})` : ""}`];

  const textEls = (slide.elements || []).filter(e => e.type === "text");
  if (textEls.length) {
    sections.push(textEls.map(e => {
      const tag = e.placeholder ? `[${e.placeholder}] ` : "";
      const pos = e.box ? ` @(x:${e.box.x}%,y:${e.box.y}%,w:${e.box.w}%,h:${e.box.h}%)` : "";
      return `${tag}${e.text}${pos}`;
    }).join("\n"));
  } else if (slide.paragraphs?.length) {
    sections.push(slide.paragraphs.join("\n"));
  } else {
    sections.push("(no text)");
  }

  for (const tbl of (slide.elements || []).filter(e => e.type === "table")) {
    const header = `Table (${tbl.rowCount}×${tbl.colCount}):`;
    const body = tbl.rows.map(r => `| ${r.map(c => (c === null ? "↳" : String(c).replace(/\n/g, " "))).join(" | ")} |`).join("\n");
    sections.push(`${header}\n${body}`);
  }

  for (const ch of (slide.elements || []).filter(e => e.type === "chart")) {
    const lines = [`Chart (${ch.chartType}${ch.title ? `: ${ch.title}` : ""}):`];
    if (ch.missingCategories) lines.push("  Categories: [MISSING in source chart/Excel]");
    else if (ch.categories?.length) lines.push(`  Categories: ${ch.categories.map(c => (c === null ? "(empty)" : c)).join(", ")}`);
    for (const s of ch.series || []) {
      if (Array.isArray(s.xValues)) {
        const xs = (s.xDisplayValues || s.xValues).map(v => (v === null ? "null" : v)).join(", ");
        const ys = (s.yDisplayValues || s.yValues || []).map(v => (v === null ? "null" : v)).join(", ");
        lines.push(`  Series "${s.name || "(unnamed)"}": x=[${xs}] y=[${ys}]`);
      } else {
        const vals = (s.displayValues || s.values || []).map(v => (v === null ? "null" : v)).join(", ");
        lines.push(`  Series "${s.name || "(unnamed)"}": [${vals}]`);
      }
    }
    if (ch.warnings?.length) lines.push(`  Warnings: ${ch.warnings.join(" | ")}`);
    sections.push(lines.join("\n"));
  }

  for (const sa of (slide.elements || []).filter(e => e.type === "smartart")) {
    const renderNodes = (nodes, depth = 0) => nodes.flatMap(n => [
      `${"  ".repeat(depth)}- ${n.text}`,
      ...(n.children ? renderNodes(n.children, depth + 1) : []),
    ]);
    const tree = sa.nodes?.length ? renderNodes(sa.nodes).join("\n") : (sa.texts || []).join("\n");
    if (tree) sections.push(`SmartArt:\n${tree}`);
  }

  if (slide.notes?.length) sections.push(`Speaker notes:\n${slide.notes.join("\n")}`);

  const imgEls = (slide.elements || []).filter(e => e.type === "image");
  const mediaById = new Map((deck?.media || []).map(m => [m.id, m]));
  if (imgEls.length) {
    const details = imgEls.map(img => {
      const m = mediaById.get(img.mediaId);
      return `${img.mediaId}${m ? ` (${m.ext.slice(1)}, ${m.width || "?"}×${m.height || "?"})` : ""}`;
    }).join(", ");
    sections.push(`Embedded images: ${slide.imageCount} (${details})`);
  } else {
    sections.push(`Embedded images: ${slide.imageCount}`);
  }

  if (slide.flags?.needsVisualInspection) {
    sections.push(`Inspection note: ${slide.flags.inspectionReasons.join(" ")}`);
  }

  return sections.join("\n");
}

module.exports = {
  EXTRACTOR_VERSION,
  extractPptx,
  unpackPptxToDir,
  unpackedDirFor,
  unpackedKeyFor,
  formatDeckSummary,
  formatSlidesMarkdown,
  formatSlideForReader,
};
