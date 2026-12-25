"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");

const WIDTHS = [120, 320, 640, 960, 1280];
const EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const FORMATS = new Set(["png", "jpeg", "webp"]);
const MAX_JOBS = 4;
const TINY_BYTES = 24 * 1024;

let sharp;
function encoder() {
  if (sharp === undefined) {
    try { sharp = require("sharp"); } catch { sharp = null; }
  }
  return sharp;
}

function thumbnailWidth(value) {
  if (!/^\d+$/.test(value) || Number(value) <= 0) return 0;
  const width = Math.min(1280, Math.max(64, Number(value)));
  return WIDTHS.find(bucket => bucket >= width);
}

// Sharp reports frames for WebP. For APNG, the animation control chunk comes before the first image data.
async function isAnimatedPng(file) {
  const input = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(8);
    for (let offset = 8; ; offset += 12 + header.readUInt32BE(0)) {
      const { bytesRead } = await input.read(header, 0, header.length, offset);
      if (bytesRead !== header.length) return false;
      const type = header.toString("ascii", 4, 8);
      if (type === "acTL") return true;
      if (type === "IDAT" || type === "IEND") return false;
    }
  } finally { await input.close(); }
}

function sameFile(before, after) {
  return before.mtimeMs === after.mtimeMs && before.size === after.size && before.ctimeMs === after.ctimeMs && before.ino === after.ino && before.dev === after.dev;
}

function createFileThumbnailer({ loadSharp = encoder, maxBytes = 24 * 1024 * 1024, maxEntries = 400 } = {}) {
  const cache = new Map(), pending = new Map(), queue = [];
  let bytes = 0, active = 0;

  async function resize(s, file, stat, width) {
    if (active < MAX_JOBS) active++;
    else await new Promise(resolve => queue.push(resolve));
    try {
      if (!sameFile(stat, await fs.stat(file))) return null;
      const image = s(file), meta = await image.metadata();
      if (!FORMATS.has(meta.format) || (meta.pages || 1) > 1) return null;
      if (stat.size <= TINY_BYTES && (meta.autoOrient?.width ?? meta.width) <= width) return null;
      if (meta.format === "png" && await isAnimatedPng(file)) return null;
      const buffer = await image.rotate().resize({ width, withoutEnlargement:true }).webp({ quality:80 }).toBuffer();
      return sameFile(stat, await fs.stat(file)) ? buffer : null;
    } catch { return null; }
    finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  }

  function getThumbnail(file, stat, width) {
    if (!WIDTHS.includes(width) || !EXTENSIONS.has(path.extname(file).toLowerCase())) return null;
    const key = `${file}\0${stat.mtimeMs}\0${stat.size}\0${width}`;
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return Promise.resolve(cached);
    }
    if (pending.has(key)) return pending.get(key);
    const s = loadSharp();
    if (!s) return null;

    const result = resize(s, file, stat, width).then(buffer => {
      if (buffer && buffer.length <= maxBytes) {
        cache.set(key, buffer);
        bytes += buffer.length;
        while (cache.size > maxEntries || bytes > maxBytes) {
          const oldest = cache.keys().next().value;
          bytes -= cache.get(oldest).length;
          cache.delete(oldest);
        }
      }
      return buffer;
    }).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  }

  return { getThumbnail, cacheStats:() => ({ entries:cache.size, bytes, pending:pending.size, active }) };
}

const { getThumbnail } = createFileThumbnailer();
module.exports = { thumbnailWidth, getThumbnail, createFileThumbnailer };
