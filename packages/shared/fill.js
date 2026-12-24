"use strict";
// Pure flood-fill logic for the Canvas Fill tool. No DOM: the Canvas reads
// the visible ink into an RGBA image, asks region() what to paint, and paints
// it into the ink tiles itself, behind the strokes.
//
// A fill is marked in its own pixels: every fill pixel has alpha
// LIMITS.fillAlpha (254), while stroke cores are fully opaque (255). The mark
// is saved, undone, erased, exported and synced with the tile pixels, and it
// is how the tool tells an earlier fill (which it may recolor) from ink
// (which it never recolors).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PENECHO_FILL = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  const LIMITS = Object.freeze({
    maxPixels: 4_000_000,
    inkAlpha: 32, // a pixel at or above this alpha is a wall
    solidAlpha: 96, // at or above this alpha a pixel counts as solid ink
    fillAlpha: 254, // the mark every fill pixel carries
    // Recolor follows fill pixels of the tapped color; 2 levels absorb the
    // rounding of colors stored at alpha 254.
    colorTolerance: 2,
    sameColor: 0,
    edgeRingPx: 2, // blended ink/fill pixels this close to a recolored area
    gapPx: 6,
    maxGap: 24,
    snapPx: 3,
  });
  const FAR = 65535;

  function parseColor(value) {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typeof value === "string" ? value.trim() : "");
    if (!match) return null;
    const hex = match[1].length === 3 ? match[1].replace(/./g, "$&$&") : match[1];
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  }

  // 3/4 chamfer distance map (one unit = 1/3 px) to every pixel where
  // isSource(index) is true, inside the box [x0, x1) × [y0, y1) of an image
  // `width` wide. Distances outside the box are not touched.
  function chamfer(out, width, x0, y0, x1, y1, isSource) {
    for (let y = y0; y < y1; y++)
      for (let x = x0, i = y * width + x0; x < x1; x++, i++) out[i] = isSource(i) ? 0 : FAR;
    for (let y = y0; y < y1; y++)
      for (let x = x0, i = y * width + x0; x < x1; x++, i++) {
        let d = out[i];
        if (!d) continue;
        if (x > x0 && out[i - 1] + 3 < d) d = out[i - 1] + 3;
        if (y > y0) {
          const up = i - width;
          if (out[up] + 3 < d) d = out[up] + 3;
          if (x > x0 && out[up - 1] + 4 < d) d = out[up - 1] + 4;
          if (x < x1 - 1 && out[up + 1] + 4 < d) d = out[up + 1] + 4;
        }
        out[i] = d;
      }
    for (let y = y1 - 1; y >= y0; y--)
      for (let x = x1 - 1, i = y * width + x; x >= x0; x--, i--) {
        let d = out[i];
        if (!d) continue;
        if (x < x1 - 1 && out[i + 1] + 3 < d) d = out[i + 1] + 3;
        if (y < y1 - 1) {
          const down = i + width;
          if (out[down] + 3 < d) d = out[down] + 3;
          if (x < x1 - 1 && out[down + 1] + 4 < d) d = out[down + 1] + 4;
          if (x > x0 && out[down - 1] + 4 < d) d = out[down - 1] + 4;
        }
        out[i] = d;
      }
  }

  // 4-connected flood from `seed` over pixels where canEnter(index) is true.
  // Marks `inside` with 1. Returns the bounds, or null when the flood reaches
  // the image border (the area is open).
  function flood(width, height, seed, inside, stack, canEnter) {
    let top = 0,
      minX = width,
      minY = height,
      maxX = -1,
      maxY = -1;
    inside[seed] = 1;
    stack[top++] = seed;
    while (top) {
      const i = stack[--top],
        y = (i / width) | 0,
        x = i - y * width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      // Pushed last = explored first: going straight down/right reaches an
      // open border quickly instead of filling a whole blank screen first.
      let n = i - width;
      if (!inside[n] && canEnter(n)) (inside[n] = 1), (stack[top++] = n);
      n = i - 1;
      if (!inside[n] && canEnter(n)) (inside[n] = 1), (stack[top++] = n);
      n = i + 1;
      if (!inside[n] && canEnter(n)) (inside[n] = 1), (stack[top++] = n);
      n = i + width;
      if (!inside[n] && canEnter(n)) (inside[n] = 1), (stack[top++] = n);
    }
    return { minX, minY, maxX, maxY };
  }

  // Grow the flooded core by `grow` chamfer units, inside the image.
  // Returns { bounds, mask, core, ring } cropped to the grown area; `ring`
  // (with keepCore) marks pixels within `ringGrow` units of the core.
  function grownMask(width, height, inside, box, grow, keepCore, ringGrow = 0) {
    const pad = Math.ceil(Math.max(grow, ringGrow) / 3) + 1,
      x0 = Math.max(0, box.minX - pad),
      y0 = Math.max(0, box.minY - pad),
      x1 = Math.min(width, box.maxX + pad + 1),
      y1 = Math.min(height, box.maxY + pad + 1),
      w = x1 - x0,
      h = y1 - y0,
      local = new Uint16Array(w * h);
    chamfer(local, w, 0, 0, w, h, (i) => inside[(y0 + ((i / w) | 0)) * width + x0 + (i % w)] === 1);
    const mask = new Uint8Array(w * h),
      core = keepCore ? new Uint8Array(w * h) : null,
      ring = keepCore ? new Uint8Array(w * h) : null;
    for (let i = 0; i < mask.length; i++) {
      if (local[i] <= grow) mask[i] = 1;
      if (core && local[i] === 0) core[i] = 1;
      if (ring && local[i] <= ringGrow) ring[i] = 1;
    }
    return { bounds: { x: x0, y: y0, w, h }, mask, core, ring };
  }

  // Anti-aliased ink drawn over the old fill leaves opaque pixels that are a
  // blend of ink and the old color. For each such pixel on the area's
  // edge ring, take the most different solid neighbour as the ink, estimate how
  // much of the old color is in the blend, and swap that share for the new
  // color. Returns bounds-sized RGBA with each pixel's own alpha (254 or 255);
  // alpha 0 = leave the pixel alone.
  function blendedEdge(rgba, width, height, inside, grown, old, color) {
    const { bounds, ring, core } = grown,
      edge = new Uint8ClampedArray(bounds.w * bounds.h * 4),
      ox = old[0], oy = old[1], oz = old[2];
    for (let ly = 0; ly < bounds.h; ly++)
      for (let lx = 0; lx < bounds.w; lx++) {
        const li = ly * bounds.w + lx;
        if (!ring[li] || core[li]) continue;
        const x = bounds.x + lx,
          y = bounds.y + ly,
          p = (y * width + x) * 4;
        if (rgba[p + 3] < LIMITS.fillAlpha) continue;
        let ink = -1,
          far = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx,
              ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const n = ny * width + nx,
              q = n * 4;
            if (inside[n] || rgba[q + 3] < LIMITS.solidAlpha) continue;
            const d = (rgba[q] - ox) ** 2 + (rgba[q + 1] - oy) ** 2 + (rgba[q + 2] - oz) ** 2;
            if (d > far) (far = d), (ink = q);
          }
        if (ink < 0 || far < 900) continue;
        const ix = rgba[ink], iy = rgba[ink + 1], iz = rgba[ink + 2],
          share = ((rgba[p] - ix) * (ox - ix) + (rgba[p + 1] - iy) * (oy - iy) + (rgba[p + 2] - iz) * (oz - iz)) / far;
        if (!(share > 0.06)) continue;
        const f = Math.min(1, share),
          e = li * 4;
        edge[e] = rgba[p] + f * ((color[0] ?? 0) - ox);
        edge[e + 1] = rgba[p + 1] + f * ((color[1] ?? 0) - oy);
        edge[e + 2] = rgba[p + 2] + f * ((color[2] ?? 0) - oz);
        edge[e + 3] = rgba[p + 3];
      }
    return edge;
  }

  // The under-ink mask is painted with destination-over, which would raise a
  // fill pixel's alpha from 254 to 255 (and so lose its mark) and cannot
  // change opaque ink: drop every pixel already at or above fillAlpha.
  function underOnly(rgba, width, grown) {
    const { bounds, mask } = grown;
    for (let ly = 0; ly < bounds.h; ly++)
      for (let lx = 0, li = ly * bounds.w, p = ((bounds.y + ly) * width + bounds.x) * 4; lx < bounds.w; lx++, li++, p += 4)
        if (mask[li] && rgba[p + 3] >= LIMITS.fillAlpha) mask[li] = 0;
    return grown;
  }

  // A tap on ink moves to the nearest blank (or else fill) pixel within
  // snapPx; a tap in the middle of a stroke finds none and fills nothing.
  function snapSeed(rgba, width, height, sx, sy) {
    let blank = null,
      solid = null,
      blankD = Infinity,
      solidD = Infinity;
    for (let dy = -LIMITS.snapPx; dy <= LIMITS.snapPx; dy++)
      for (let dx = -LIMITS.snapPx; dx <= LIMITS.snapPx; dx++) {
        const x = sx + dx,
          y = sy + dy,
          d = dx * dx + dy * dy;
        if (x < 0 || y < 0 || x >= width || y >= height || d > LIMITS.snapPx * LIMITS.snapPx) continue;
        const a = rgba[(y * width + x) * 4 + 3];
        if (a < LIMITS.inkAlpha && d < blankD) (blank = [x, y]), (blankD = d);
        else if (a === LIMITS.fillAlpha && d < solidD) (solid = [x, y]), (solidD = d);
      }
    return blank || solid;
  }

  // Nearest pixel (Euclidean, from `seed`) with dist > limit, reachable from
  // the seed over open pixels within a radius just past the gap closing.
  // Returns its index or -1.
  function nearestClear(width, height, seed, dist, limit, isOpen, gap) {
    const radius = 2 * gap + 3,
      sy = (seed / width) | 0,
      sx = seed - sy * width,
      x0 = Math.max(0, sx - radius),
      y0 = Math.max(0, sy - radius),
      x1 = Math.min(width - 1, sx + radius),
      y1 = Math.min(height - 1, sy + radius),
      w = x1 - x0 + 1,
      seen = new Uint8Array(w * (y1 - y0 + 1)),
      queue = [seed];
    seen[(sy - y0) * w + (sx - x0)] = 1;
    let best = -1,
      bestD = Infinity;
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head],
        y = (i / width) | 0,
        x = i - y * width;
      if (dist[i] > limit) {
        const d = (x - sx) ** 2 + (y - sy) ** 2;
        if (d < bestD) (bestD = d), (best = i);
        continue;
      }
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue;
        const li = (ny - y0) * w + (nx - x0),
          n = ny * width + nx;
        if (seen[li] || !isOpen(n)) continue;
        seen[li] = 1;
        queue.push(n);
      }
    }
    return best;
  }

  function region(input) {
    const { width, height, rgba } = input || {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return { status: "none" };
    if (width * height > LIMITS.maxPixels || !rgba || rgba.length < width * height * 4) return { status: "none" };
    let seedX = Math.floor(input.seedX),
      seedY = Math.floor(input.seedY);
    if (!(seedX >= 0 && seedY >= 0 && seedX < width && seedY < height)) return { status: "none" };
    const color = Array.isArray(input.color) ? input.color : [0, 0, 0];
    let alpha = rgba[(seedY * width + seedX) * 4 + 3];
    if (alpha >= LIMITS.inkAlpha && alpha !== LIMITS.fillAlpha) {
      const snapped = snapSeed(rgba, width, height, seedX, seedY);
      if (!snapped) return { status: "open" };
      [seedX, seedY] = snapped;
      alpha = rgba[(seedY * width + seedX) * 4 + 3];
    }
    const n = width * height,
      seed = seedY * width + seedX,
      inside = new Uint8Array(n),
      stack = new Int32Array(n);

    if (alpha === LIMITS.fillAlpha) {
      const s = seed * 4,
        old = [rgba[s], rgba[s + 1], rgba[s + 2]];
      if (old.every((value, index) => Math.abs(value - (color[index] ?? 0)) <= LIMITS.sameColor)) return { status: "same" };
      const tolerance = LIMITS.colorTolerance;
      const box = flood(width, height, seed, inside, stack, (i) => {
        const p = i * 4;
        return rgba[p + 3] === LIMITS.fillAlpha && Math.abs(rgba[p] - old[0]) <= tolerance && Math.abs(rgba[p + 1] - old[1]) <= tolerance && Math.abs(rgba[p + 2] - old[2]) <= tolerance;
      });
      if (!box) return { status: "open" };
      const grown = grownMask(width, height, inside, box, 3, true, 3 * LIMITS.edgeRingPx),
        edge = blendedEdge(rgba, width, height, inside, grown, old, color);
      delete grown.ring;
      return { status: "filled", mode: "recolor", gap: 0, ...underOnly(rgba, width, grown), edge };
    }

    const isWall = (i) => rgba[i * 4 + 3] >= LIMITS.inkAlpha;
    const isOpen = (i) => rgba[i * 4 + 3] < LIMITS.inkAlpha;
    // An area that is closed as drawn needs no gap closing; this also fills
    // narrow necks and small shapes exactly.
    let box = flood(width, height, seed, inside, stack, isOpen);
    if (box) return { status: "filled", mode: "blank", gap: 0, ...underOnly(rgba, width, grownMask(width, height, inside, box, 3, false)) };

    const gap = Math.max(0, Math.min(LIMITS.maxGap, Math.round(Number(input.gap) || 0)));
    if (!gap) return { status: "open" };
    let anyWall = false;
    for (let i = 3; i < rgba.length; i += 4)
      if (rgba[i] >= LIMITS.inkAlpha) {
        anyWall = true;
        break;
      }
    if (!anyWall) return { status: "open" };
    const dist = new Uint16Array(n),
      limit = 3 * gap;
    chamfer(dist, width, 0, 0, width, height, isWall);
    let start = seed;
    if (dist[seed] <= limit) {
      // A tap close to the ink lies inside the thickened walls: move it to
      // the nearest point outside them that the tap reaches without crossing
      // ink, so a tap just inside an edge fills the shape it is in.
      start = nearestClear(width, height, seed, dist, limit, isOpen, gap);
      if (start < 0) return { status: "open" };
    }
    inside.fill(0);
    box = flood(width, height, start, inside, stack, (i) => dist[i] > limit);
    if (!box) return { status: "open" };
    return { status: "filled", mode: "blank", gap, ...underOnly(rgba, width, grownMask(width, height, inside, box, 3 * (gap + 1), false)) };
  }

  return Object.freeze({ LIMITS, parseColor, region });
});
