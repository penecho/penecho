"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const test = require("node:test");
const FILL = require("../../packages/shared/fill.js");

const W = 1600, H = 1000;
// Wall-clock limits fail whenever the machine is busy, so they only apply
// with PENECHO_PERF=1; the times are always logged.
const PERF = process.env.PENECHO_PERF === "1";

function image(width = W, height = H) {
  return { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
}
function put(img, x, y, rgb, alpha) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height || alpha <= 0) return;
  const i = (y * img.width + x) * 4;
  const a = Math.round(Math.min(1, alpha) * 255);
  if (a <= img.rgba[i + 3]) return;
  img.rgba[i] = rgb[0]; img.rgba[i + 1] = rgb[1]; img.rgba[i + 2] = rgb[2]; img.rgba[i + 3] = a;
}
// Anti-aliased ring; `skip(angle)` leaves out part of it to make a gap.
function ring(img, cx, cy, r, width = 4, rgb = [0, 0, 0], skip = null) {
  for (let y = Math.floor(cy - r - width); y <= cy + r + width; y++)
    for (let x = Math.floor(cx - r - width); x <= cx + r + width; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (skip && skip(Math.atan2(y + 0.5 - cy, x + 0.5 - cx), x, y)) continue;
      put(img, x, y, rgb, width / 2 - Math.abs(d - r) + 0.5);
    }
}
function line(img, x0, y0, x1, y1, width = 4, rgb = [0, 0, 0]) {
  const minX = Math.floor(Math.min(x0, x1) - width), maxX = Math.ceil(Math.max(x0, x1) + width);
  const minY = Math.floor(Math.min(y0, y1) - width), maxY = Math.ceil(Math.max(y0, y1) + width);
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy;
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
      put(img, x, y, rgb, width / 2 - Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)) + 0.5);
    }
}
function maskAt(result, x, y) {
  const { bounds, mask } = result;
  if (x < bounds.x || y < bounds.y || x >= bounds.x + bounds.w || y >= bounds.y + bounds.h) return 0;
  return mask[(y - bounds.y) * bounds.w + (x - bounds.x)];
}
function eachMask(result, fn) {
  const { bounds, mask } = result;
  for (let y = 0; y < bounds.h; y++)
    for (let x = 0; x < bounds.w; x++) if (mask[y * bounds.w + x]) fn(bounds.x + x, bounds.y + y);
}
const run = (img, seedX, seedY, extra = {}) => FILL.region({ ...img, seedX, seedY, gap: 6, color: [255, 0, 0], ...extra });

test("parseColor reads #rgb and #rrggbb and rejects anything else", () => {
  assert.deepEqual(FILL.parseColor("#2563eb"), [37, 99, 235]);
  assert.deepEqual(FILL.parseColor("#fff"), [255, 255, 255]);
  assert.equal(FILL.parseColor("red"), null);
  assert.equal(FILL.parseColor("#12345"), null);
  assert.equal(FILL.parseColor(null), null);
});

test("a closed ring fills its inside up to the stroke and not past it", () => {
  const img = image();
  ring(img, 800, 500, 200, 4);
  const started = performance.now();
  const result = run(img, 800, 500);
  const ms = performance.now() - started;
  console.log(`closed ring 1600x1000: ${ms.toFixed(1)} ms`);
  assert.equal(result.status, "filled");
  assert.equal(result.mode, "blank");
  assert.equal(maskAt(result, 800, 500), 1);
  assert.equal(maskAt(result, 800 + 195, 500), 1, "reaches the stroke");
  let outside = 0;
  eachMask(result, (x, y) => { if (Math.hypot(x + 0.5 - 800, y + 0.5 - 500) > 202 + 0.5) outside++; });
  assert.equal(outside, 0, "no mask pixel beyond the ring's outer edge");
  if (PERF) assert.ok(ms < 150, `took ${ms} ms`);
});

test("a box and a triangle of crossing lines fill only their inside", () => {
  const box = image();
  line(box, 300, 300, 700, 300); line(box, 700, 300, 700, 600); line(box, 700, 600, 300, 600); line(box, 300, 600, 300, 300);
  const b = run(box, 500, 450);
  assert.equal(b.status, "filled");
  assert.equal(maskAt(b, 500, 450), 1);
  assert.equal(maskAt(b, 500, 290), 0);
  assert.equal(maskAt(b, 710, 450), 0);
  assert.ok(b.bounds.x >= 296 && b.bounds.x + b.bounds.w <= 704);

  const tri = image();
  // Three lines that overshoot each other's ends, like hand-drawn crossing strokes.
  line(tri, 200, 800, 900, 800); line(tri, 250, 850, 600, 150); line(tri, 550, 150, 900, 850);
  const t = run(tri, 580, 600);
  assert.equal(t.status, "filled");
  assert.equal(maskAt(t, 580, 600), 1);
  assert.equal(maskAt(t, 580, 820), 0, "below the base stays empty");
  assert.equal(maskAt(t, 300, 400), 0, "left of the triangle stays empty");
});

test("a ring with a 7 px gap still fills, with a small bump at the gap", () => {
  const img = image();
  ring(img, 800, 500, 200, 4, [0, 0, 0], (_a, x, y) => y >= 497 && y < 504 && x > 900);
  const result = run(img, 800, 500);
  assert.equal(result.status, "filled");
  let outside = 0;
  eachMask(result, (x, y) => { if (Math.hypot(x + 0.5 - 800, y + 0.5 - 500) > 202.5) outside++; });
  assert.ok(outside <= 20, `${outside} mask pixels outside the ring`);
});

test("a ring with a 100 px opening and a blank image are open", () => {
  const img = image();
  ring(img, 800, 500, 200, 4, [0, 0, 0], (_a, x, y) => y >= 450 && y < 550 && x > 900);
  assert.equal(run(img, 800, 500).status, "open");
  const blank = image();
  const started = performance.now();
  assert.equal(run(blank, 800, 500).status, "open");
  const ms = performance.now() - started;
  console.log(`blank 1600x1000: ${ms.toFixed(1)} ms`);
  if (PERF) assert.ok(ms < 20, `blank took ${ms} ms`);
});

test("a tiny ring fills by retrying without gap closing", () => {
  const img = image();
  ring(img, 800, 500, 12, 4);
  const result = run(img, 800, 500);
  assert.equal(result.status, "filled");
  assert.equal(result.gap, 0);
  assert.equal(maskAt(result, 800, 500), 1);
  assert.equal(maskAt(result, 800, 520), 0);
});

test("a filled area recolors; the same color gives same", () => {
  const img = image();
  ring(img, 800, 500, 200, 4, [0, 0, 0]);
  fillDisc(img, 800, 500, 199, [255, 0, 0]);
  const blue = run(img, 800, 500, { color: [0, 0, 255] });
  assert.equal(blue.status, "filled");
  assert.equal(blue.mode, "recolor");
  const { bounds, core } = blue;
  const coreAt = (x, y) => core[(y - bounds.y) * bounds.w + (x - bounds.x)];
  assert.equal(coreAt(800, 500), 1);
  assert.equal(coreAt(800 + 150, 500), 1);
  assert.equal(coreAt(800 + 201, 500) || 0, 0, "ring pixels are not in the core");
  assert.equal(run(img, 800, 500, { color: [255, 0, 0] }).status, "same");
});

test("a seed on an anti-aliased edge snaps; a seed outside is none", () => {
  const img = image();
  ring(img, 800, 500, 200, 4);
  // A soft (anti-aliased) pixel just inside the ring's inner edge.
  const seed = 997;
  put(img, seed, 500, [0, 0, 0], 60 / 255);
  const a = img.rgba[(500 * W + seed) * 4 + 3];
  assert.ok(a >= FILL.LIMITS.inkAlpha && a < FILL.LIMITS.solidAlpha, `soft pixel alpha ${a}`);
  const result = run(img, seed, 500);
  assert.equal(result.status, "filled");
  assert.equal(result.mode, "blank");
  assert.equal(maskAt(result, 800, 500), 1);
  assert.equal(run(img, -1, 500).status, "none");
  assert.equal(run(img, W, 500).status, "none");
});

test("recolor also swaps the old color inside blended edge pixels (no halo)", () => {
  const img = image();
  ring(img, 800, 500, 200, 4, [0, 0, 0]);
  fillDisc(img, 800, 500, 199, [255, 0, 0]);
  // An opaque edge pixel that is half black ink, half the old red fill.
  const ex = 800 + 197, ey = 500, i = (ey * W + ex) * 4;
  img.rgba.set([128, 0, 0, 255], i);
  const result = run(img, 800, 500, { color: [0, 0, 255] });
  assert.equal(result.mode, "recolor");
  const { bounds, edge } = result;
  assert.ok(edge, "recolor returns edge colors");
  const p = ((ey - bounds.y) * bounds.w + (ex - bounds.x)) * 4;
  const got = [...edge.subarray(p, p + 4)];
  assert.ok(Math.abs(got[0] - 0) <= 8 && Math.abs(got[1] - 0) <= 8 && Math.abs(got[2] - 128) <= 8 && got[3] === 255, `edge pixel became ${got}`);
  // A pure ink pixel next to the area is left alone.
  const q = ((ey - bounds.y) * bounds.w + (800 + 200 - bounds.x)) * 4;
  assert.equal(edge[q + 3], 0, "pure ink is not repainted");
});

// Review round 1 (C3): a dark outline next to a dark fill must not be recolored.
test("recolor leaves a near-color outline alone", () => {
  const img = image();
  const outline = [0x11, 0x11, 0x11], interior = [0x1f, 0x29, 0x37];
  ring(img, 800, 500, 200, 4, outline);
  fillDisc(img, 800, 500, 199, interior);
  const result = run(img, 800, 500, { color: [0x25, 0x63, 0xeb] });
  assert.equal(result.status, "filled");
  assert.equal(result.mode, "recolor");
  const { bounds, core, edge } = result;
  let outlineInCore = 0, outlineRepainted = 0;
  for (let y = 0; y < bounds.h; y++)
    for (let x = 0; x < bounds.w; x++) {
      const gx = bounds.x + x, gy = bounds.y + y, p = (gy * W + gx) * 4, li = y * bounds.w + x;
      const isOutline = img.rgba[p + 3] === 255 && img.rgba[p] === 0x11 && img.rgba[p + 1] === 0x11 && img.rgba[p + 2] === 0x11;
      if (!isOutline) continue;
      if (core[li]) outlineInCore++;
      if (edge[li * 4 + 3]) outlineRepainted++;
    }
  assert.equal(outlineInCore, 0, "no outline pixel is in the recolor core");
  assert.equal(outlineRepainted, 0, "no outline pixel is repainted as an edge");
  assert.ok(core[(500 - bounds.y) * bounds.w + (800 - bounds.x)], "the interior is recolored");
});

test("a close but different selected color recolors instead of returning same", () => {
  const img = image();
  ring(img, 800, 500, 200, 4, [0x11, 0x11, 0x11]);
  fillDisc(img, 800, 500, 199, [0x1f, 0x29, 0x37]);
  const result = run(img, 800, 500, { color: [0x20, 0x2a, 0x38] });
  assert.equal(result.status, "filled");
  assert.equal(result.mode, "recolor");
  assert.equal(run(img, 800, 500, { color: [0x1f, 0x29, 0x37] }).status, "same");
});

// Review round 1 (C4): a tap near the inside edge of a gapped box fills it.
test("a gapped box fills from its center and from just inside its edge; outside stays open", () => {
  const img = image();
  // Box 600..1000 × 300..700 with a 4 px opening in the right side.
  line(img, 600, 300, 1000, 300);
  line(img, 600, 700, 1000, 700);
  line(img, 600, 300, 600, 700);
  line(img, 1000, 300, 1000, 498);
  line(img, 1000, 506, 1000, 700);
  const center = run(img, 800, 500);
  assert.equal(center.status, "filled", "center tap");
  for (const x of [604, 606, 608]) {
    const near = run(img, x, 500);
    assert.equal(near.status, "filled", `tap at x=${x} (just inside the left edge)`);
    assert.equal(maskAt(near, 800, 500), 1, `x=${x} fills the same box`);
    assert.equal(maskAt(near, 590, 500), 0, `x=${x} does not fill outside`);
  }
  for (const y of [304, 696]) assert.equal(run(img, 800, y).status, "filled", `tap just inside at y=${y}`);
  assert.equal(run(img, 594, 500).status, "open", "a tap just outside the left edge stays open");
  assert.equal(run(img, 300, 500).status, "open", "a tap far outside stays open");
});

// Review round 2: fills carry their own mark (alpha LIMITS.fillAlpha) so the
// tool can tell them from strokes; only marked fill pixels ever recolor.
const FILL_A = () => (FILL.LIMITS.fillAlpha ?? 254) / 255;
function fillDisc(img, cx, cy, r, rgb) {
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++)
    for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const i = (y * img.width + x) * 4;
      if (img.rgba[i + 3]) continue; // behind the ink
      img.rgba.set([...rgb, Math.round(FILL_A() * 255)], i);
    }
}
function coreCount(result, img, pick) {
  const { bounds, core, edge } = result;
  let n = 0;
  for (let y = 0; y < bounds.h; y++)
    for (let x = 0; x < bounds.w; x++) {
      const li = y * bounds.w + x, p = ((bounds.y + y) * img.width + bounds.x + x) * 4;
      if (pick(img.rgba, p) && (core[li] || (edge && edge[li * 4 + 3]))) n++;
    }
  return n;
}
const opaqueInk = (rgba, p) => rgba[p + 3] === 255;

test("fills are marked with their own alpha, below full opacity", () => {
  assert.equal(FILL.LIMITS.fillAlpha, 254);
  assert.ok(FILL.LIMITS.fillAlpha >= FILL.LIMITS.solidAlpha);
});

test("review C3: an opaque near-color interior (not a fill) is never recolored with its outline", () => {
  // The reviewer's case: a 44 × 44 block (outline 4 px, 640 outline pixels)
  // away from the image border.
  const img = image(100, 100);
  for (let y = 0; y < 44; y++) for (let x = 0; x < 44; x++) {
    const edge = x < 4 || y < 4 || x >= 40 || y >= 40;
    img.rgba.set(edge ? [0x11, 0x11, 0x11, 255] : [0x14, 0x14, 0x14, 255], ((y + 28) * 100 + x + 28) * 4);
  }
  const result = run(img, 50, 50, { color: [0, 0, 255] });
  assert.notEqual(result.status, "filled", "opaque ink is not a fill");
});

test("review C3: recolor of a real fill keeps a near-color and an identical-color outline", () => {
  for (const outline of [[0x11, 0x11, 0x11], [0x14, 0x14, 0x14]]) {
    const img = image(400, 400);
    ring(img, 200, 200, 120, 6, outline);
    fillDisc(img, 200, 200, 119, [0x14, 0x14, 0x14]);
    const result = run(img, 200, 200, { color: [0, 0, 255] });
    assert.equal(result.status, "filled", `outline ${outline}`);
    assert.equal(result.mode, "recolor");
    assert.equal(coreCount(result, img, opaqueInk), 0, `outline ${outline}: no opaque outline pixel is repainted`);
    assert.ok(result.core[(200 - result.bounds.y) * result.bounds.w + (200 - result.bounds.x)], "the fill itself recolors");
  }
});

test("review C5: tapping an isolated open stroke changes nothing", () => {
  const img = image(200, 200);
  for (let y = 98; y < 102; y++) for (let x = 78; x < 122; x++) img.rgba.set([0x11, 0x11, 0x11, 255], (y * 200 + x) * 4);
  for (const [x, y] of [[100, 100], [79, 99], [120, 101]]) {
    const result = run(img, x, y, { color: [0, 0, 255] });
    assert.equal(result.status, "open", `tap at ${x},${y}`);
  }
});

test("a stroke drawn on top of a fill in the fill's own color does not recolor", () => {
  const img = image(400, 400);
  ring(img, 200, 200, 120, 6, [0, 0, 0]);
  fillDisc(img, 200, 200, 119, [255, 0, 0]);
  for (let y = 150; y < 154; y++) for (let x = 150; x < 250; x++) img.rgba.set([255, 0, 0, 255], (y * 400 + x) * 4);
  const result = run(img, 200, 200, { color: [0, 0, 255] });
  assert.equal(result.mode, "recolor");
  assert.equal(coreCount(result, img, opaqueInk), 0, "the red stroke stays red");
});

// The under-ink mask is drawn with destination-over, which raises alpha 254
// to 255 and would turn fill pixels into ink: it must skip every pixel that is
// already a fill or opaque ink.
test("the under-ink mask never covers existing fill or opaque pixels", () => {
  const countCovered = (result, img) => {
    let n = 0;
    eachMask(result, (x, y) => { if (img.rgba[(y * img.width + x) * 4 + 3] >= FILL.LIMITS.fillAlpha) n++; });
    return n;
  };
  // Recolor: the grown mask overlaps the old fill.
  const a = image(400, 400);
  ring(a, 200, 200, 120, 6, [0, 0, 0]);
  fillDisc(a, 200, 200, 119, [255, 0, 0]);
  const recolor = run(a, 200, 200, { color: [0, 0, 255] });
  assert.equal(recolor.mode, "recolor");
  assert.equal(countCovered(recolor, a), 0, "recolor mask");
  // Blank fill next to a fill across a thin, gapped stroke (gap closing grows the mask).
  const b = image(400, 400);
  for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) {
    const i = (y * 400 + x) * 4;
    if (x >= 198 && x < 200 && !(y >= 199 && y < 201)) b.rgba.set([0, 0, 0, 255], i);
    else if (x >= 200 && x < 300 && y >= 100 && y < 300) b.rgba.set([255, 0, 0, FILL.LIMITS.fillAlpha], i);
  }
  line(b, 100, 100, 200, 100, 2); line(b, 100, 300, 200, 300, 2); line(b, 100, 100, 100, 300, 2);
  line(b, 200, 100, 300, 100, 2); line(b, 200, 300, 300, 300, 2); line(b, 300, 100, 300, 300, 2);
  const blank = run(b, 150, 200, { color: [0, 0, 255] });
  assert.equal(blank.status, "filled");
  assert.equal(countCovered(blank, b), 0, "blank-fill mask");
});
