"use strict";
// Libraries a Widget may load, by address.
const path = require("path");
const crypto = require("crypto");
const { PUBLIC, ROOT } = require("../../packages/platform/places.js");

const CODE_MAP_BOARD_STYLE_HASH = crypto.createHash("sha256").update(require("../../modules/code-map/board.js").STYLE).digest("base64");
// Static SVG style blocks, in architecture / workflow / sequence order.
// The server-security test checks the three renderer sources. Keeping only
// the digests here avoids loading layout engines during CLI startup.
const CODE_MAP_STYLE_SOURCES = [
  CODE_MAP_BOARD_STYLE_HASH,
  "xwJumsxX6dX2vBaSAMU/bJAxYL0R8byjuVjHh7K6mP0=",
  "2TI2sHq1wi85WB19GoDX6T+cx92an8F50DQoA6dsOfI=",
  "uaBJG4/SmLOJBTUJspBWo/KN7qS5BDZWaoosXSlJ12Y=",
].map(hash => `'sha256-${hash}'`).join(" ");
const WIDGET_RENDERER = path.join(PUBLIC, "vendor", "penecho-dom-renderer.js");
const VISUAL_EXPLAINER_VENDOR = path.join(PUBLIC, "vendor", "antv-infographic-0.2.20.min.js");
const VISUAL_EXPLORER_MANIM_WEB_ASSETS = new Map([
  ["/visual-explorer-manim-web/manim-web.browser.js", path.join(PUBLIC, "vendor", "manim-web-0.3.24", "manim-web.browser.js")],
  ["/visual-explorer-manim-web/MathJaxBundle-xSidSV0E.js", path.join(PUBLIC, "vendor", "manim-web-0.3.24", "MathJaxBundle-xSidSV0E.js")],
]);
const VISUAL_EXPLAINER_RUNTIME = path.join(ROOT, "apps/web/widget-host/visual-explainer-runtime.js");
// Host-rendered scene assets served to sandboxed Widget documents.
const SCENE_ASSETS = new Map([
  ["/scene-spec.js", path.join(ROOT, "packages/shared/scene-spec.js")],
  ["/scene-runtime.js", path.join(ROOT, "apps/web/widget-host/scene-runtime.js")],
  ["/scene-vendor/anime.js", path.join(PUBLIC, "vendor", "scene", "anime-4.5.0.umd.min.js")],
  ["/scene-vendor/matter.js", path.join(PUBLIC, "vendor", "scene", "matter-0.20.0.min.js")],
  ["/scene-vendor/zdog.js", path.join(PUBLIC, "vendor", "scene", "zdog-1.1.3.dist.min.js")],
]);
// Pinned three.js files the Widget host fetches once for authored General HTML imports.
// The versioned path never changes content, so browsers may keep it for a year.
const THREE_VENDOR_PREFIX = "/widget-vendor/three@0.184.0/";
const THREE_VENDOR_ASSETS = new Map(["build/three.core.min.js", "build/three.module.min.js", "examples/jsm/controls/OrbitControls.js", "examples/jsm/renderers/CSS2DRenderer.js"]
  .map(file => [`${THREE_VENDOR_PREFIX}${file}`, path.join(PUBLIC, "vendor", "three-0.184.0", ...file.split("/"))]));

module.exports = { WIDGET_RENDERER, VISUAL_EXPLAINER_VENDOR, VISUAL_EXPLORER_MANIM_WEB_ASSETS, VISUAL_EXPLAINER_RUNTIME, SCENE_ASSETS, THREE_VENDOR_ASSETS, CODE_MAP_STYLE_SOURCES };
