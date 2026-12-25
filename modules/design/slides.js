"use strict";
// PPT slides: 1280x720 HTML pages marked data-penecho-slide. A slide names its template with
// data-penecho-template and may ask for the chart library with <script src="penecho-slide-charts.js">.
// PenEcho completes the page when it is saved: the template's master CSS and the chart library are
// inlined, so every slide of a deck shares one master and renders the same in the Canvas, in a
// screenshot, in PowerPoint and when copied elsewhere.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const TEMPLATES = require("../../packages/shared/slide-templates.js");

const LIBRARY_FILE = path.join(__dirname, "../../packages/shared/slide-charts.js");
const LIBRARY_TAG = /<script\b[^>]*\bsrc\s*=\s*["']?(?:\.\/)?penecho-slide-charts\.js["']?[^>]*>\s*<\/script>/gi;
const SLIDE_MARK = /\bdata-penecho-slide\b/i;
const TEMPLATE_ATTR = /\bdata-penecho-template\s*=\s*["']([a-z0-9-]{1,40})["']/i;
const PALETTE_ATTR = /\bdata-(?:penecho-)?palette\s*=\s*["']([a-z0-9-]{1,40})["']/i;
const MASTER_MARK = "data-penecho-master";
const LIBRARY_MARK = "/* PenEcho slide charts";
const LOCAL_IMG_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};
const MAX_LOCAL_IMG_BYTES = 160 * 1024;
let library = null;

const CACHE_PPTX_SCHEME = /^penecho-cache:\/\/pptx\//i;

function resolveConfinedImage(rootDir, candidatePath) {
  if (!rootDir || !candidatePath) return null;
  let realRoot, realFile;
  try {
    realRoot = fs.realpathSync(rootDir);
    realFile = fs.realpathSync(candidatePath);
  } catch {
    return null;
  }
  const within = path.relative(realRoot, realFile);
  if (!within || within.startsWith("..") || path.isAbsolute(within)) return null;
  const ext = path.extname(realFile).toLowerCase();
  const mime = LOCAL_IMG_MIME[ext];
  if (!mime) return null;
  try {
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > MAX_LOCAL_IMG_BYTES) return null;
    return { realFile, mime };
  } catch {
    return null;
  }
}

// Inline local relative <img src="..."> paths confined inside baseDir, plus cached unpacked PPTX images
// referenced via `penecho-cache://pptx/<key>/assets/...` (or an absolute/file:// path confined inside pptxCacheDir),
// so agents never paste raw base64 into their conversation or slide HTML and cannot traverse outside allowed roots.
function inlineLocalSlideImages(html, baseDir, { cacheDir = "", pptxCacheDir = "" } = {}) {
  const effectivePptxCache = pptxCacheDir || (cacheDir ? path.join(cacheDir, "unpacked", "pptx") : "");
  if ((!baseDir && !effectivePptxCache) || typeof html !== "string" || !/<img\b/i.test(html)) return html;
  return html.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi, (match, prefix, quote, rawSrc) => {
    const src = String(rawSrc || "").trim();
    if (!src || /^(?:data:|https?:|blob:|\/\/|#)/i.test(src)) return match;

    let resolved = null;
    if (CACHE_PPTX_SCHEME.test(src)) {
      if (!effectivePptxCache) return match;
      let rel = src.replace(CACHE_PPTX_SCHEME, "").split(/[?#]/)[0];
      try { rel = decodeURIComponent(rel); } catch { /* Keep as written. */ }
      if (!rel || path.isAbsolute(rel)) return match;
      resolved = resolveConfinedImage(effectivePptxCache, path.resolve(effectivePptxCache, rel));
    } else if (/^file:\/\//i.test(src)) {
      if (!effectivePptxCache) return match;
      try {
        const fsPath = fileURLToPath(src.split(/[?#]/)[0]);
        resolved = resolveConfinedImage(effectivePptxCache, fsPath);
      } catch {
        return match;
      }
    } else {
      let clean = src.split(/[?#]/)[0];
      try { clean = decodeURIComponent(clean); } catch { /* Keep as written. */ }
      if (path.isAbsolute(clean)) {
        if (!effectivePptxCache) return match;
        resolved = resolveConfinedImage(effectivePptxCache, clean);
      } else if (baseDir) {
        resolved = resolveConfinedImage(baseDir, path.resolve(baseDir, clean));
      }
    }

    if (!resolved) return match;
    try {
      const b64 = fs.readFileSync(resolved.realFile).toString("base64");
      return `${prefix}${quote}data:${resolved.mime};base64,${b64}${quote}`;
    } catch {
      return match;
    }
  });
}

// Every slide of every deck carries the library, so its indentation and the comments between its lines stay behind.
const slim = text => { const start = text.indexOf("*/") + 2; return text.slice(0, start) + text.slice(start).replace(/^[ \t]+/gm, "").replace(/^\/\/.*\n/gm, ""); };
function slideChartsLibrary() {
  library ??= slim(fs.readFileSync(LIBRARY_FILE, "utf8").trim());
  return library;
}
function isSlideHtml(html) { return typeof html === "string" && SLIDE_MARK.test(html); }
function slideTemplate(html) { return TEMPLATE_ATTR.exec(html || "")?.[1]?.toLowerCase() || ""; }
function slidePalette(html) { return PALETTE_ATTR.exec(html || "")?.[1]?.toLowerCase() || ""; }
// Models sometimes wrap a page in a Markdown code fence or send only the slide's body.
function wholePage(html) {
  const text = html.trim().replace(/^```[a-z]*[ \t]*\r?\n/i, "").replace(/\r?\n```\s*$/, "");
  if (/<html[\s>]/i.test(text)) return text;
  const title = /<h1[^>]*>([\s\S]{1,200}?)<\/h1>/i.exec(text)?.[1]?.replace(/<[^>]+>/g, "").trim() || "Slide";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>\n${text}\n</body></html>`;
}
// The element carrying data-penecho-slide is the slide root: it must be a div with the class "slide",
// which is what the master CSS styles.
function slideRoot(page) {
  const open = /<([a-z][a-z0-9-]*)\b([^>]*\bdata-penecho-slide\b[^>]*)>/i.exec(page);
  if (!open) return page;
  let [tag, name, attrs] = open;
  if (!/\bclass\s*=\s*["'][^"']*\bslide\b/i.test(attrs)) attrs = /\bclass\s*=\s*["']/i.test(attrs) ? attrs.replace(/\bclass\s*=\s*(["'])/i, "class=$1slide ") : ` class="slide"${attrs}`;
  if (name.toLowerCase() === "slide") {
    const close = page.lastIndexOf("</slide>");
    if (close > open.index) page = `${page.slice(0, close)}</div>${page.slice(close + 8)}`;
    name = "div";
  }
  return `${page.slice(0, open.index)}<${name}${attrs}>${page.slice(open.index + tag.length)}`;
}
// Where the element opening at `at` ends, counting elements of the same name inside it; -1 when it is never closed.
function elementEnd(page, at) {
  const name = /^<([a-z][a-z0-9-]*)/i.exec(page.slice(at, at + 40))?.[1];
  if (!name) return -1;
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, "gi");
  tags.lastIndex = at;
  for (let depth = 0, tag; (tag = tags.exec(page));) {
    depth += tag[1] ? -1 : 1;
    if (!depth) return tag.index + tag[0].length;
  }
  return -1;
}
const hasClass = (html, name) => new RegExp(`\\bclass\\s*=\\s*["'][^"']*(?<![\\w-])${name}(?![\\w-])`, "i").test(html);
const classOpen = (html, name, from = 0) => {
  const found = new RegExp(`<[a-z][a-z0-9-]*\\b[^>]*\\bclass\\s*=\\s*["'][^"']*(?<![\\w-])${name}(?![\\w-])[^"']*["'][^>]*>`, "i").exec(html.slice(from));
  return found ? from + found.index : -1;
};
// The master places a content slide's title in .hd, its cards in .pillars and its source line in .ft. A model often leaves those
// wrappers out, and the title then runs under the body and the cards lose their words: put back what is missing, only when it is plain.
function slideFrame(page, css) {
  const root = /<[a-z][a-z0-9-]*\b[^>]*\bdata-penecho-slide\b[^>]*>/i.exec(page);
  if (!root || hasClass(root[0], "cover")) return page;
  const start = root.index + root[0].length, end = elementEnd(page, root.index);
  if (end < 0) return page;
  const closing = page.lastIndexOf("</", end - 1);
  let inner = page.slice(start, closing);
  const rowOf = (from, name) => {
    let at = from, count = 0;
    for (;;) {
      const next = at + /^\s*/.exec(inner.slice(at))[0].length;
      if (!new RegExp(`^<[a-z][a-z0-9-]*\\b[^>]*\\bclass\\s*=\\s*["'][^"']*(?<![\\w-])${name}(?![\\w-])`, "i").test(inner.slice(next, next + 400))) break;
      const stop = elementEnd(inner, next);
      if (stop < 0) return null;
      at = stop; count += 1;
    }
    return count ? { end:at, count } : null;
  };
  const body = classOpen(inner, "body");
  if (body < 0) return page;
  const bodyEnd = elementEnd(inner, body);
  if (bodyEnd < 0) return page;
  if (/(^|\n)\.ft\{/.test(css) && !hasClass(inner, "ft")) {
    const tail = inner.slice(bodyEnd), only = /^\s*<(div|p|footer|small)\b[^>]*>[\s\S]*<\/\1>\s*$/i.exec(tail);
    const at = only ? bodyEnd + /^\s*/.exec(tail)[0].length : -1;
    if (only && elementEnd(inner, at) === bodyEnd + tail.trimEnd().length && !/\bstyle\s*=|<(?:svg|img|script)\b/i.test(tail)) {
      inner = `${inner.slice(0, at)}<div class="ft"><span>${inner.slice(at, bodyEnd + tail.trimEnd().length).replace(/^<[^>]*>|<\/[a-z]+>$/gi, "")}</span></div>${inner.slice(bodyEnd + tail.trimEnd().length)}`;
    }
  }
  const pillar = classOpen(inner, "pillar", body);
  if (/\.pillars\{/.test(css) && pillar >= 0 && pillar < bodyEnd && !hasClass(inner, "pillars")) {
    const row = rowOf(pillar, "pillar");
    if (row) inner = `${inner.slice(0, pillar)}<div class="pillars${row.count === 4 ? " four" : row.count === 2 ? " two" : ""}">${inner.slice(pillar, row.end)}</div>${inner.slice(row.end)}`;
  }
  if (/(^|\n)\.hd\{/.test(css) && !hasClass(inner, "hd")) {
    const lead = inner.slice(0, body), title = /^(\s*)((?:<(div|span|p|small)\b[^>]*\bclass\s*=\s*["'](?:kicker|eyebrow)\b[^>]*>[^<]*<\/\3>\s*)?<h1\b[\s\S]*?<\/h1>(?:\s*<(p|div)\b[^>]*>(?:(?!<\/?(?:div|p)\b)[\s\S])*<\/\4>)?)(\s*)$/i.exec(lead);
    if (title) inner = `${title[1]}<div class="hd">${title[2]}</div>${title[5]}${inner.slice(body)}`;
  }
  return page.slice(0, start) + inner + page.slice(closing);
}
function intoHead(page, block) {
  if (/<head[^>]*>/i.test(page)) return page.replace(/<head[^>]*>/i, match => `${match}\n${block}`);
  return page.replace(/<html[^>]*>/i, match => `${match}<head>${block}</head>`);
}
// Completes a slide page; anything that is not a slide passes through unchanged (apart from an inlined chart library).
function expandSlide(html, { baseDir = "", cacheDir = "", pptxCacheDir = "" } = {}) {
  if (typeof html !== "string") return html;
  const slide = isSlideHtml(html);
  if (!slide && !/penecho-slide-charts\.js/i.test(html)) return html;
  let page = slide ? slideRoot(wholePage(html)) : html;
  if (slide && (baseDir || cacheDir || pptxCacheDir)) page = inlineLocalSlideImages(page, baseDir, { cacheDir, pptxCacheDir });
  const wantsCharts = /penecho-slide-charts\.js/i.test(page) || (slide && /\bSC\.(?:bar|line|donut|bridge)\s*\(/.test(page));
  page = page.replace(LIBRARY_TAG, "");
  if (wantsCharts && !page.includes(LIBRARY_MARK)) page = intoHead(page, `<script>\n${slideChartsLibrary()}\n</script>`);
  // The master goes first in <head>, so a slide's own <style> can still adjust it.
  if (slide && !page.includes(MASTER_MARK)) {
    const tpl = slideTemplate(page), pal = slidePalette(page);
    const palAttr = pal ? ` data-penecho-palette="${pal}"` : "", css = TEMPLATES.css(tpl, pal);
    page = intoHead(slideFrame(page, css), `<style ${MASTER_MARK}="${tpl || "base"}"${palAttr}>\n${css}\n</style>`);
  }
  return page;
}
// The slide rules an agent in a project folder reads (the same document the Canvas agent loads as ppt-slides guidance).
const RULES_FILE = path.join(__dirname, "../canvas-agent/ppt-slides-contract.md"), RULES_NAME = "ppt-slides.md";
// A copy is read and compared only when its file is not as PenEcho last left it, or the text changed: every project's 3-second look read
// each copy again (slides.js, prototype-rules.js and agent-help.js keep their copies the same way, each on its own for PenEcho Cloud's copy).
const versionOf = stat => (stat ? `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}` : "");
const copies = new Map();
function keepCopy(file, text) {
  const before = versionOf(fs.statSync(file, { throwIfNoEntry:false })), known = copies.get(file);
  if (before && known?.version === before && known.text === text) return false;
  let now = null;
  try { now = fs.readFileSync(file, "utf8"); } catch { /* Not there yet. */ }
  const write = now !== text;
  if (write) { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); copies.delete(file); return true; }
  // Remembered only once it was read holding the text and did not change while read; a copy just written is read at the next look.
  const after = versionOf(fs.statSync(file, { throwIfNoEntry:false }));
  if (after && after === before) { if (copies.size > 2000) copies.clear(); copies.set(file, { version:after, text }); } else copies.delete(file);
  return false;
}
// The rules themselves are read again only when their file changes.
let rules = null;
function installSlideRules(dir) {
  const version = versionOf(fs.statSync(RULES_FILE));
  if (rules?.version !== version) rules = { version, text:fs.readFileSync(RULES_FILE, "utf8") };
  return keepCopy(path.join(dir, RULES_NAME), rules.text);
}

module.exports = { expandSlide, expandSlideCharts:expandSlide, inlineLocalSlideImages, isSlideHtml, slideTemplate, slidePalette, slideChartsLibrary, installSlideRules, SLIDE_MARK, RULES_NAME, TEMPLATE_NAMES:TEMPLATES.names };
