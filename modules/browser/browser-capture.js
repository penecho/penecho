"use strict";
// Multi-shot step screenshots, multi-viewport batching, and vertical tiling for PenEcho's headless browser engine.

const MAX_VIEWPORTS = 8;
const MAX_TILES = 12;
const MAX_TILE_WIDTH = 4096;
const VIEWPORT_ENTRY_KEYS = new Set(["width", "height", "name"]);
const TILES_KEYS = new Set(["maxHeight", "overlap", "selector"]);

function normalizeViewports(raw, { viewportOf, fail }) {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_VIEWPORTS) {
    fail("BAD_VIEWPORT", `viewports must be an array of 1 to ${MAX_VIEWPORTS} entries.`);
  }
  return raw.map((entry, idx) => {
    if (typeof entry === "string") {
      const vp = viewportOf(entry);
      return { name: `${vp.width}x${vp.height}`, width: vp.width, height: vp.height };
    }
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const badKey = Object.keys(entry).find(key => !VIEWPORT_ENTRY_KEYS.has(key));
      if (badKey !== undefined) {
        fail("BAD_VIEWPORT", `viewports[${idx}] has unknown option ${JSON.stringify(badKey)}. Valid options: width, height, name.`);
      }
      const vp = viewportOf(entry);
      let name = `${vp.width}x${vp.height}`;
      if (entry.name !== undefined) {
        if (typeof entry.name !== "string" || !entry.name.trim() || entry.name.trim().length > 60) {
          fail("BAD_VIEWPORT", `viewports[${idx}].name must be a non-empty string of at most 60 characters.`);
        }
        name = entry.name.trim();
      }
      return { name, width: vp.width, height: vp.height };
    }
    fail("BAD_VIEWPORT", `viewports[${idx}] must be WIDTHxHEIGHT or {width, height, name?}.`);
  });
}

function normalizeTiles(raw, { clamp, selectorOf, fail }) {
  if (raw === undefined || raw === null || raw === false) return null;
  if (raw === true) return { maxHeight: 900, overlap: 0, selector: "" };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("BAD_ARGUMENT", "tiles must be a boolean or an object { maxHeight?, overlap?, selector? }.");
  }
  const badKey = Object.keys(raw).find(key => !TILES_KEYS.has(key));
  if (badKey !== undefined) {
    fail("BAD_ARGUMENT", `tiles has unknown option ${JSON.stringify(badKey)}. Valid options: maxHeight, overlap, selector.`);
  }
  const maxHeight = clamp(raw.maxHeight, 200, 4096, 900);
  const overlap = clamp(raw.overlap, 0, Math.floor(maxHeight / 2), 0);
  const selector = raw.selector === undefined ? "" : selectorOf(raw.selector, "tiles.selector");
  return { maxHeight, overlap, selector };
}

async function captureStepScreenshot({ adapter, context, step, stateDirectory, saveScreenshot, left }) {
  const shot = {
    enabled: true,
    fullPage: Boolean(step.fullPage),
    selector: step.selector || "",
    includeBase64: Boolean(step.includeBase64),
  };
  const bytes = await adapter.capture(context.adapterContext, shot, left());
  const prefix = step.name ? `step-${step.name}` : "step";
  const png = saveScreenshot(stateDirectory, bytes, { prefix });
  return {
    png,
    ...(step.name ? { name: step.name } : {}),
    viewport: { ...context.viewport },
    ...(step.includeBase64 ? { pngBase64: bytes.toString("base64") } : {}),
  };
}

async function captureTiles({ adapter, context, tiles, stateDirectory, saveScreenshot, left, signal = null, prefix = "tile", delay, fail }) {
  const ac = context.adapterContext;
  if (tiles.selector) {
    const info = await adapter.evaluate(
      ac,
      `(()=>{const e=document.querySelector(${JSON.stringify(tiles.selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+(window.scrollX||0),y:r.y+(window.scrollY||0),scrollHeight:Math.ceil(e.scrollHeight||e.clientHeight||r.height),clientHeight:Math.ceil(e.clientHeight||r.height),clientTop:e.clientHeight?(e.clientTop||0):0,width:Math.ceil(r.width),height:Math.ceil(r.height),scrollTop:e.scrollTop||0,winScrollX:window.scrollX||0,winScrollY:window.scrollY||0}})()`,
      Math.min(left(), 5000),
    );
    if (!info || info.width < 1 || info.height < 1) {
      fail("NOT_FOUND", `The tiles selector did not match a visible element: ${tiles.selector}.`, 404);
    }
    const originalScrollTop = Number(info.scrollTop) || 0;
    const originalWinScrollX = Number(info.winScrollX) || 0;
    const originalWinScrollY = Number(info.winScrollY) || 0;
    const clientHeight = Math.max(1, info.clientHeight || info.height);
    const scrollHeight = Math.max(clientHeight, info.scrollHeight || clientHeight);
    const tileMaxHeight = Math.max(1, Math.min(tiles.maxHeight, clientHeight));
    const overlap = Math.min(tiles.overlap, Math.floor(tileMaxHeight / 2));
    const stride = Math.max(1, tileMaxHeight - overlap);
    const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
    const results = [];
    let y = 0;
    let done = false;
    try {
      while (!done && results.length < MAX_TILES) {
        if (signal?.aborted) fail("ABORTED", "The browser request was cancelled.", 499);
        const tileHeight = Math.max(1, Math.min(tileMaxHeight, scrollHeight - y));
        const targetScrollTop = Math.min(y, maxScrollTop);
        const scrolled = await adapter.evaluate(
          ac,
          `(()=>{const e=document.querySelector(${JSON.stringify(tiles.selector)});if(!e)return false;if(typeof e.scrollTo==="function")e.scrollTo({top:${targetScrollTop},behavior:"instant"});else e.scrollTop=${targetScrollTop};return true})()`,
          Math.min(left(), 5000),
        );
        if (!scrolled) fail("NOT_FOUND", `The tiles selector disappeared during capture: ${tiles.selector}.`, 404);
        await delay(Math.min(30, left()), signal);
        const live = await adapter.evaluate(
          ac,
          `(()=>{const e=document.querySelector(${JSON.stringify(tiles.selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+(window.scrollX||0),y:r.y+(window.scrollY||0),width:r.width,height:r.height,clientTop:e.clientHeight?(e.clientTop||0):0,clientHeight:e.clientHeight||r.height,scrollTop:e.scrollTop||0}})()`,
          Math.min(left(), 5000),
        );
        if (!live || live.width < 1 || live.height < 1) {
          fail("NOT_FOUND", `The tiles selector disappeared during capture: ${tiles.selector}.`, 404);
        }
        const actualScrollTop = Number.isFinite(Number(live.scrollTop)) ? Number(live.scrollTop) : targetScrollTop;
        const liveClientHeight = Math.max(1, Math.round(Number(live.clientHeight) || clientHeight));
        const offsetInContainer = Math.max(0, Math.min(Math.max(0, liveClientHeight - 1), Math.round(y - actualScrollTop)));
        const clipWidth = Math.min(MAX_TILE_WIDTH, Math.max(1, Math.round(Number(live.width) || info.width)));
        const clipHeight = Math.max(1, Math.min(tileHeight, Math.max(1, liveClientHeight - offsetInContainer)));
        const clip = {
          x: Math.max(0, Math.round(Number(live.x) || 0)),
          y: Math.max(0, Math.round((Number(live.y) || 0) + (Number(live.clientTop) || 0) + offsetInContainer)),
          width: clipWidth,
          height: clipHeight,
        };
        const reportedY = Math.round(actualScrollTop) + offsetInContainer;
        const bytes = await adapter.capture(ac, { clip }, left());
        const index = results.length;
        const png = saveScreenshot(stateDirectory, bytes, { prefix: `${prefix}-${index}` });
        results.push({ index, y: reportedY, width: clipWidth, height: clipHeight, png, selector: tiles.selector });
        if (y + tileHeight >= scrollHeight) done = true;
        else y += stride;
      }
    } finally {
      let restoreBudget = 3000;
      try { restoreBudget = Math.min(3000, left()); } catch { /* Best-effort restore. */ }
      await adapter.evaluate(
        ac,
        `(()=>{const e=document.querySelector(${JSON.stringify(tiles.selector)});if(e){if(typeof e.scrollTo==="function")e.scrollTo({top:${originalScrollTop},behavior:"instant"});else e.scrollTop=${originalScrollTop};}const tx=${originalWinScrollX},ty=${originalWinScrollY};if(Math.abs((window.scrollX||0)-tx)>0.5||Math.abs((window.scrollY||0)-ty)>0.5)window.scrollTo({left:tx,top:ty,behavior:"instant"});return true})()`,
        restoreBudget,
      ).catch(() => {});
    }
    return { tiles: results, truncated: !done };
  }

  const metrics = await adapter.evaluate(
    ac,
    "({width:Math.max(document.documentElement?document.documentElement.scrollWidth:0,innerWidth||0),height:Math.max(document.documentElement?document.documentElement.scrollHeight:0,document.body?document.body.scrollHeight:0,innerHeight||0),scrollX:typeof window!=='undefined'?(window.scrollX||0):0,scrollY:typeof window!=='undefined'?(window.scrollY||0):0})",
    Math.min(left(), 5000),
  );
  const originalScrollX = Number(metrics?.scrollX) || 0;
  const originalScrollY = Number(metrics?.scrollY) || 0;
  const totalWidth = Math.min(MAX_TILE_WIDTH, Math.max(1, Math.ceil(metrics?.width || context.viewport.width)));
  const totalHeight = Math.max(1, Math.ceil(metrics?.height || context.viewport.height));
  const stride = Math.max(1, tiles.maxHeight - tiles.overlap);
  const results = [];
  let y = 0;
  let done = false;
  try {
    while (!done && results.length < MAX_TILES) {
      if (signal?.aborted) fail("ABORTED", "The browser request was cancelled.", 499);
      const height = Math.min(tiles.maxHeight, totalHeight - y);
      const bytes = await adapter.capture(ac, { clip: { x: 0, y, width: totalWidth, height } }, left());
      const index = results.length;
      const png = saveScreenshot(stateDirectory, bytes, { prefix: `${prefix}-${index}` });
      results.push({ index, y, width: totalWidth, height, png });
      if (y + height >= totalHeight) done = true;
      else y += stride;
    }
  } finally {
    let restoreBudget = 3000;
    try { restoreBudget = Math.min(3000, left()); } catch { /* Best-effort restore. */ }
    await adapter.evaluate(
      ac,
      `(()=>{const tx=${originalScrollX},ty=${originalScrollY};if(Math.abs((window.scrollX||0)-tx)>0.5||Math.abs((window.scrollY||0)-ty)>0.5)window.scrollTo({left:tx,top:ty,behavior:"instant"});return true})()`,
      restoreBudget,
    ).catch(() => {});
  }
  return { tiles: results, truncated: !done };
}

async function captureViewports({
  adapter,
  context,
  viewports,
  input,
  runLayoutCheck,
  stateDirectory,
  saveScreenshot,
  delay,
  left,
  signal = null,
  fail,
}) {
  const previousViewport = { ...context.viewport };
  const settle = Math.min(Math.max(input.settleMs, 80), 250);
  const results = [];
  try {
    for (const entry of viewports) {
      if (signal?.aborted) fail("ABORTED", "The browser request was cancelled.", 499);
      const vp = { width: entry.width, height: entry.height };
      context.viewport = vp;
      await adapter.setViewport(context.adapterContext, vp, left());
      await delay(Math.min(settle, left()), signal);
      const layoutChecks = await runLayoutCheck();
      let png = "";
      let pngBase64;
      if (input.screenshot.enabled) {
        const bytes = await adapter.capture(context.adapterContext, input.screenshot, left());
        png = saveScreenshot(stateDirectory, bytes, { prefix: `vp-${entry.name}` });
        if (input.screenshot.includeBase64) pngBase64 = bytes.toString("base64");
      }
      let tileOut = null;
      if (input.tiles) {
        tileOut = await captureTiles({
          adapter,
          context,
          tiles: input.tiles,
          stateDirectory,
          saveScreenshot,
          left,
          signal,
          prefix: `vp-${entry.name}-tile`,
          delay,
          fail,
        });
      }
      results.push({
        name: entry.name,
        viewport: { ...vp },
        png,
        ...(pngBase64 !== undefined ? { pngBase64 } : {}),
        ...(tileOut ? { tiles: tileOut.tiles, ...(tileOut.truncated ? { tilesTruncated: true } : {}) } : {}),
        layoutChecks,
      });
    }
  } finally {
    if (input.keepSession || context.id) {
      context.viewport = previousViewport;
      let restoreBudget = 5000;
      try { restoreBudget = Math.min(5000, left()); } catch { /* Best-effort restore. */ }
      await adapter.setViewport(context.adapterContext, previousViewport, restoreBudget).catch(() => {});
    }
  }
  return results;
}

module.exports = {
  MAX_VIEWPORTS,
  MAX_TILES,
  normalizeViewports,
  normalizeTiles,
  captureStepScreenshot,
  captureTiles,
  captureViewports,
};
