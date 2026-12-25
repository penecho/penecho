#!/usr/bin/env node
"use strict";
// Makes the pictures, Canvases, and Excel workbook of the three v3 example projects in modules/projects/examples (examples.js):
//   PulseBoard app (Demo): marked-up bug screenshot on main, standalone Precision SaaS prototype PNG, and four explorer Canvases (3 code workflows + live Warm Meridian clock);
//   College Math & Physics (Demo): MATH 201 & PHYS 102 handwritten lecture Canvases with Canvas AI widgets, native flashcards Canvas, and midterm practice Canvas;
//   Q4 Strategy Deck (Demo): 4-sheet northstar-fy2026-ops.xlsx workbook, 6-slide strategy-deck Canvas + contact sheet, and 5-slide first-version contact sheet.
// The results are checked in, so a new user's examples need no browser or Python. Run it again after changing an example's pages or drawings.
// It needs Playwright with Chrome, sharp, and Python with openpyxl for the spreadsheet:
//   PLAYWRIGHT_PATH=/path/to/node_modules/playwright node tooling/build/build-project-line-examples.cjs
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { inCanvas, makePicture, newBundle, widgetId } = require("../../modules/projects/canvas-file.js");
const { expandSlide } = require("../../modules/design/slides.js");
const NOTE_CARD = require("../../packages/shared/note-card.js");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const EXAMPLES = path.join(__dirname, "../../modules/projects/examples");
const TILE = 512, ORIGIN = 18 * TILE;
const INK = "#1e2b4a", BLUE = "#2457c5", RED = "#d6312b", GREEN = "#1f7a4c", GREY = "#6b7482", PENCIL = "#2a2f38";
const HAND = "'Bradley Hand', 'Noteworthy', 'Chalkboard SE', 'Segoe Print', 'Comic Sans MS', cursive";
const out = (...parts) => path.join(EXAMPLES, ...parts);
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, data); console.log(`${path.relative(EXAMPLES, file)}  ${fs.statSync(file).size} bytes`); };
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- A steady hand that is not a ruler ----------
let seed = 11;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const wob = (n = 3) => (rand() - .5) * 2 * n;
function stroke(points, { color = INK, width = 5, close = false, dash = "" } = {}) {
  const pts = points.map(([x, y]) => [x + wob(2), y + wob(2)]);
  if (close) pts.push(pts[0]);
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2 + wob(2.5), my = (y0 + y1) / 2 + wob(2.5);
    d += ` Q${mx.toFixed(1)} ${my.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""} stroke-linecap="round" stroke-linejoin="round"/>`;
}
const line = (x0, y0, x1, y1, o) => stroke([[x0, y0], [(x0 * 2 + x1) / 3, (y0 * 2 + y1) / 3], [(x0 + x1 * 2) / 3, (y0 + y1 * 2) / 3], [x1, y1]], o);
const box = (x, y, w, h, o) => stroke([[x, y], [x + w / 2, y], [x + w, y], [x + w, y + h / 2], [x + w, y + h], [x + w / 2, y + h], [x, y + h], [x, y + h / 2]], { ...o, close:true });
function arrow(x0, y0, x1, y1, o = {}) {
  const a = Math.atan2(y1 - y0, x1 - x0), s = 24;
  return line(x0, y0, x1, y1, o) + stroke([[x1 - s * Math.cos(a - .45), y1 - s * Math.sin(a - .45)], [x1, y1], [x1 - s * Math.cos(a + .45), y1 - s * Math.sin(a + .45)]], o);
}
function curve(x0, y0, cx, cy, x1, y1, o = {}) {
  const pts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push([(1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1, (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1]); }
  const a = Math.atan2(y1 - pts[9][1], x1 - pts[9][0]), s = 24;
  return stroke(pts, o) + (o.head === false ? "" : stroke([[x1 - s * Math.cos(a - .45), y1 - s * Math.sin(a - .45)], [x1, y1], [x1 - s * Math.cos(a + .45), y1 - s * Math.sin(a + .45)]], o));
}
function ellipse(cx, cy, rx, ry, o) { const pts = []; for (let i = 0; i < 20; i++) { const t = i / 20 * Math.PI * 2 + .3; pts.push([cx + rx * Math.cos(t) * (1 + wob(.03)), cy + ry * Math.sin(t) * (1 + wob(.04))]); } pts.push([cx + rx * Math.cos(.3) + 12, cy + ry * Math.sin(.3) - 8]); return stroke(pts, o); }
const circle = (cx, cy, r, o) => ellipse(cx, cy, r, r, o);
// Handwritten words: ^x or ^{..} raise, _x or _{..} lower; each line leans a little.
function T(x, y, words, { size = 46, color = INK, anchor = "start", weight = 400 } = {}) {
  const body = esc(words).replace(/\^\{([^}]*)\}|\^(\S)/g, (_, a, b) => `<tspan baseline-shift="42%" font-size="66%">${a ?? b}</tspan>`).replace(/_\{([^}]*)\}|_(\S)/g, (_, a, b) => `<tspan baseline-shift="-24%" font-size="64%">${a ?? b}</tspan>`);
  return `<text x="${x}" y="${y}" transform="rotate(${wob(.6).toFixed(2)} ${x} ${y})" font-family="${HAND}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${body}</text>`;
}
function frac(cx, y, top, bottom, { size = 48, color = INK, width } = {}) {
  const w = width || Math.max(top.replace(/[\^_{}]/g, "").length, bottom.replace(/[\^_{}]/g, "").length) * size * .46 + 24;
  return T(cx, y - size * .40, top, { size, color, anchor:"middle" }) + line(cx - w / 2, y - size * .22, cx + w / 2, y - size * .18, { color, width:4 }) + T(cx, y + size * .58, bottom, { size, color, anchor:"middle" });
}
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

// ---------- Pictures, drawn by Chrome ----------
let browser;
async function shot(html, { width, height, scale = 1, transparent = false, init = null }) {
  const context = await browser.newContext({ viewport:{ width, height }, deviceScaleFactor:scale });
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  if (/^file:/.test(html)) await page.goto(html); else await page.setContent(html, { waitUntil:"load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  const png = await page.screenshot({ omitBackground:transparent, clip:{ x:0, y:0, width, height } });
  await context.close();
  return png;
}
const inkPng = (w, h, body) => shot(`<!doctype html><html><body style="margin:0;background:transparent">${svg(w, h, body)}</body></html>`, { width:w, height:h, transparent:true });

// ---------- A Canvas: the drawing as tiles, Widgets beside it, and a picture of the whole ----------
async function inkCanvas({ id, name, ink, w, h }) {
  const bundle = newBundle({ id, name });
  for (let ty = 0; ty < h / TILE; ty++) for (let tx = 0; tx < w / TILE; tx++) {
    const tile = await sharp(ink).extract({ left:tx * TILE, top:ty * TILE, width:TILE, height:TILE }).png({ compressionLevel:9 }).toBuffer();
    if ((await sharp(tile).stats()).channels[3].max === 0) continue;
    bundle.assets.push({ kind:"tile", contentType:"image/png", metadata:{ tileKey:`${ORIGIN / TILE + tx},${ORIGIN / TILE + ty}` }, dataBase64:tile.toString("base64") });
  }
  return bundle;
}
// A Widget as the Canvas keeps one: the page drawn at contentW x contentH, shown w wide at x, y (Canvas units, from the drawing's corner).
function addWidget(bundle, { key, title, html, x, y, w, contentW, contentH }) {
  const id = widgetId(key), h = Math.round(w * contentH / contentW);
  const widget = { id, widgetType:"html_widget", pluginId:"general", x:ORIGIN + x, y:ORIGIN + y, w, h, contentW, contentH, title, refreshSeconds:0, html };
  bundle.assets.push({ kind:"widget", contentType:"application/json", metadata:{ widgetId:id, pluginId:"general" }, dataBase64:Buffer.from(JSON.stringify(widget)).toString("base64") });
  return { ...widget, x, y };
}
// What the Canvas shows: paper, the ink, and each Widget in its frame.
async function canvasPicture({ ink, w, h, widgets = [], width = 2000 }) {
  const right = Math.max(w, ...widgets.map(g => g.x + g.w)) + 60, bottom = Math.max(h, ...widgets.map(g => g.y + g.h)) + 60;
  const layers = [{ input:ink, left:0, top:0 }];
  for (const g of widgets) {
    const page = await shot(inCanvas(g.html), { width:g.contentW, height:g.contentH, scale:g.w / g.contentW });
    const frame = await sharp({ create:{ width:g.w + 4, height:g.h + 4, channels:4, background:"#d5dae2" } }).png().toBuffer();
    layers.push({ input:frame, left:g.x - 2, top:g.y - 2 }, { input:page, left:g.x, top:g.y });
  }
  const full = await sharp({ create:{ width:right, height:bottom, channels:4, background:"#ffffff" } }).composite(layers).png().toBuffer();
  return sharp(full).resize({ width:Math.min(width, right) }).flatten({ background:"#ffffff" }).png({ compressionLevel:9 }).toBuffer();
}
async function finish(bundle, picture, region) {
  const small = await sharp(picture).resize(640, 426, { fit:"contain", background:"#ffffff" }).png().toBuffer();
  bundle.assets = [...bundle.assets.filter(a => a.kind !== "preview"), { kind:"preview", contentType:"image/png", metadata:{ width:640, height:426 }, dataBase64:small.toString("base64") }];
  bundle.manifest.view = { region:{ x:ORIGIN + region.x - 80, y:ORIGIN + region.y - 80, w:region.w + 160, h:region.h + 160 }, navigationLocked:false };
  return JSON.stringify(bundle);
}

// ---------- PulseBoard app (Demo): bug screenshot, prototype PNG, and four explorer Canvases ----------
const CODE = out("app/code");
function branchFolder(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-example-app-"));
  for (const name of names) for (const file of fs.readdirSync(path.join(CODE, name))) {
    if (file === "_removed.txt") { for (const gone of fs.readFileSync(path.join(CODE, name, file), "utf8").split("\n").filter(Boolean)) fs.rmSync(path.join(dir, gone.trim()), { force:true }); continue; }
    fs.copyFileSync(path.join(CODE, name, file), path.join(dir, file));
  }
  return dir;
}
async function appPictures() {
  const docs = (...p) => out("app/docs/files", ...p);
  // 1. Bug screenshot on main: red hand-drawn circle around Billing Webhook's "0 ms" p95 cell + red callout.
  const main = branchFolder(["main"]);
  try {
    const W = 960, H = 560;
    const context = await browser.newContext({ viewport:{ width:W, height:H }, deviceScaleFactor:2 });
    const page = await context.newPage();
    await page.goto(`file://${main}/index.html`, { waitUntil:"load" });
    await page.waitForTimeout(200);
    const spot = await page.evaluate(() => {
      const cell = document.querySelector('[data-service="billing-webhook"] .p95-cell');
      if (!cell) throw new Error('Missing [data-service="billing-webhook"] .p95-cell');
      const r = cell.getBoundingClientRect();
      return { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height, text:cell.textContent.trim() };
    });
    const before = await page.screenshot({ clip:{ x:0, y:0, width:W, height:H } });
    await context.close();
    seed = 17;
    const cx = (spot.left + spot.right), cy = (spot.top + spot.bottom);
    const rx = Math.max(82, spot.width + 24), ry = Math.max(46, spot.height + 10);
    // Place the callout above-left of the rightmost p95 cell so the red label stays cleanly inside the 1920x1120 frame.
    const labelX = Math.max(920, cx - rx - 80), labelY = Math.max(210, cy - 175);
    const marks = ellipse(cx, cy, rx, ry, { color:RED, width:7 })
      + curve(labelX - 30, labelY + 26, cx - rx - 20, labelY + 135, cx - rx + 8, cy - 14, { color:RED, width:6 })
      + T(labelX, labelY, "p95 drops to 0ms on 1 sample!", { size:46, color:RED, anchor:"end", weight:700 });
    const ink = await inkPng(W * 2, H * 2, marks);
    write(docs("latency-p95-spike-bug/p95-bug.png"), await sharp(before).composite([{ input:ink }]).png({ compressionLevel:9 }).toBuffer());
  } finally {
    fs.rmSync(main, { recursive:true, force:true });
  }

  // 2. Standalone UI Design prototype (Precision SaaS · Obsidian Indigo) rendered to status-prototype.png.
  const protoHtml = fs.readFileSync(docs("status-dashboard-design/status-redesign.html"), "utf8");
  const protoPng = await shot(protoHtml, { width:1200, height:750, scale:1.5 });
  write(docs("status-dashboard-design/status-prototype.png"), protoPng);

  // 3. Agent-built explorer pages compiled into Canvases (.png + .penecho.json).
  await explorerCanvas("app", "latency-p95-spike-bug", "p95-fixed");
  await explorerCanvas("app", "status-dashboard-design", "status-built");
  await explorerCanvas("app", "incident-alert-rules", "alert-rules");
  await explorerCanvas("app", "draw-a-clock-on-canvas", "clock");
}
async function explorerCanvas(kind, slug, name) {
  const rel = `files/${slug}/${name}.explorer.html`, text = fs.readFileSync(out(kind, "docs", rel), "utf8");
  const picture = await shot(inCanvas(text), { width:1200, height:750, scale:1.5 });
  const made = await makePicture({ source:rel, text, existing:null, name, renderPage:async () => picture });
  write(out(kind, "docs", `files/${slug}/${name}.png`), picture);
  write(out(kind, "docs", `files/${slug}/${name}.penecho.json`), JSON.stringify(made.bundle));
}

// ---------- College Math & Physics (Demo): lecture Canvases + Canvas AI widgets, flashcards, midterm exam ----------
const card = (title, body, { w = 540, h = 320 } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  html, body { margin: 0; height: 100%; background: #fff; }
  .ai { box-sizing: border-box; width: ${w}px; height: ${h}px; padding: 16px 18px; color: #1f2937; font: 13.5px/1.45 -apple-system, "Segoe UI", system-ui, sans-serif; }
  .ai * { box-sizing: border-box; }
  .tag { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 8px; color: #6d28d9; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
  .tag i { width: 8px; height: 8px; border-radius: 50%; background: #8b5cf6; }
  h1 { margin: 0 0 8px; font-size: 17px; color: #111827; }
  p { margin: 0 0 8px; }
  .m { font-family: "Times New Roman", Georgia, serif; font-size: 16px; font-style: italic; }
  .key { color: #166534; font-weight: 700; }
  .blue { color: #1d4ed8; font-weight: 700; }
  .red { color: #b91c1c; font-weight: 700; }
  .row { display: flex; gap: 14px; align-items: flex-start; }
  .btns { display: flex; gap: 6px; margin: 8px 0; flex-wrap: wrap; }
  .btns button { padding: 4px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font: 600 11.5px/1.2 inherit; cursor: pointer; }
  .btns button.on { background: #eff6ff; border-color: #2563eb; color: #1d4ed8; }
  .stat { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-top: 8px; }
  .stat div { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 7px; padding: 6px 8px; font-size: 12px; }
  .stat span { display: block; color: #64748b; font-size: 10.5px; }
  .stat b { font-variant-numeric: tabular-nums; font-size: 13.5px; color: #0f172a; }
  input[type=range] { width: 100%; accent-color: #2563eb; }
</style></head><body><div class="ai"><div class="tag"><i></i>Canvas AI</div>${body}</div></body></html>`;

const LEVEL_CURVES = card("Level curves & ∇f orthogonality", `<h1>Level curves &amp; ∇f orthogonality</h1>
  <div class="row">
    <svg width="248" height="224" viewBox="-2.4 -1.9 4.8 3.8" style="flex:none;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
      <line x1="-2.3" y1="0" x2="2.3" y2="0" stroke="#cbd5e1" stroke-width=".03"/>
      <line x1="0" y1="-1.8" x2="0" y2="1.8" stroke="#cbd5e1" stroke-width=".03"/>
      <ellipse cx="0" cy="0" rx="2.00" ry="1.414" fill="none" stroke="#cbd5e1" stroke-width=".035"/>
      <ellipse cx="0" cy="0" rx="1.732" ry="1.225" fill="none" stroke="#2563eb" stroke-width=".05"/>
      <ellipse cx="0" cy="0" rx="1.414" ry="1.00" fill="none" stroke="#93c5fd" stroke-width=".035"/>
      <ellipse cx="0" cy="0" rx="1.00" ry="0.707" fill="none" stroke="#bfdbfe" stroke-width=".035"/>
      <!-- Tangent line to x^2+2y^2=3 at (1,1): slope -1/2 (in SVG y-down, +1/2) -->
      <line x1="-0.4" y1="-1.7" x2="2.2" y2="-0.4" stroke="#64748b" stroke-width=".035" stroke-dasharray=".09 .06"/>
      <!-- Right-angle box at (1,1) -->
      <path d="M 0.85 -0.925 L 0.925 -0.775 L 1.075 -0.85" fill="none" stroke="#16a34a" stroke-width=".035"/>
      <!-- Gradient arrow from (1,1) toward (0.42, -0.16) -->
      <line x1="1.0" y1="-1.0" x2="0.46" y2="0.08" stroke="#d6312b" stroke-width=".065" stroke-linecap="round"/>
      <polygon points="0.42,0.16 0.42,-0.07 0.62,0.03" fill="#d6312b"/>
      <circle cx="1.0" cy="-1.0" r=".085" fill="#1d4ed8"/>
      <text x="1.12" y="-1.12" font-size=".21" fill="#1d4ed8" font-weight="700">(1,1)</text>
      <text x="-0.62" y="0.34" font-size=".21" fill="#d6312b" font-weight="700">∇f = ⟨−2,−4⟩</text>
      <text x="-2.15" y="-1.48" font-size=".19" fill="#2563eb">c = 1</text>
      <text x="1.38" y="-0.82" font-size=".18" fill="#64748b">tangent</text>
    </svg>
    <div style="flex:1">
      <p>For <span class="m">f(x,y) = 4 − x² − 2y²</span>, level curve <span class="m">c = 1</span> is the ellipse <span class="m">x² + 2y² = 3</span>.</p>
      <p>Along <span class="m">f(r(t)) = c</span>, chain rule gives <span class="blue">∇f · r′(t) = 0</span>, so <span class="red">∇f(1,1) = ⟨−2, −4⟩</span> is perpendicular to the tangent and points uphill toward the peak at <span class="m">(0,0)</span>.</p>
      <p>Max ascent rate: <span class="key">‖∇f(1,1)‖ = 2√5 ≈ 4.47</span>.</p>
    </div>
  </div>`, { w:540, h:300 });

const DIRECTIONAL_DERIV = card("Interactive directional derivative D_u f(1,1)", `<h1>Interactive directional derivative D<sub>u</sub> f(1,1)</h1>
  <div class="row">
    <svg id="dplot" width="236" height="236" viewBox="-1.6 -1.6 3.2 3.2" style="flex:none;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
      <line x1="-1.5" y1="0" x2="1.5" y2="0" stroke="#cbd5e1" stroke-width=".025"/>
      <line x1="0" y1="-1.5" x2="0" y2="1.5" stroke="#cbd5e1" stroke-width=".025"/>
      <circle cx="0" cy="0" r="1.0" fill="none" stroke="#cbd5e1" stroke-width=".025" stroke-dasharray=".07 .05"/>
      <!-- Level curve tangent direction: (-2, 1) / sqrt(5) -> SVG (-0.894, -0.447) -->
      <line x1="-1.35" y1="-0.675" x2="1.35" y2="0.675" stroke="#94a3b8" stroke-width=".03" stroke-dasharray=".08 .06"/>
      <!-- Normalized gradient vector (-2,-4)/sqrt(20) = (-0.447, -0.894) -> SVG y flipped (+0.894) -->
      <line x1="0" y1="0" x2="-0.56" y2="1.12" stroke="#d6312b" stroke-width=".065" stroke-linecap="round"/>
      <polygon points="-0.60,1.20 -0.63,0.98 -0.42,1.08" fill="#d6312b"/>
      <text x="-1.42" y="1.32" font-size=".19" fill="#d6312b" font-weight="700">∇f = ⟨−2,−4⟩</text>
      <line id="uvec" x1="0" y1="0" x2="-0.866" y2="0.5" stroke="#2563eb" stroke-width=".065" stroke-linecap="round"/>
      <circle id="utip" cx="-0.866" cy="0.5" r=".08" fill="#2563eb"/>
      <text id="ulbl" x="-1.25" y="0.4" font-size=".20" fill="#2563eb" font-weight="700">u</text>
      <circle cx="0" cy="0" r=".06" fill="#0f172a"/>
    </svg>
    <div style="flex:1">
      <p>Rotate unit vector <span class="m">u = ⟨cos θ, sin θ⟩</span> (<span class="key">‖u‖ = 1</span>):</p>
      <label style="display:flex;align-items:center;gap:8px;margin:8px 0">
        θ <input id="ang" type="range" min="0" max="360" step="1" value="225"><b id="angv" style="width:42px">225°</b>
      </label>
      <div class="stat">
        <div><span>Unit vector u</span><b id="uv">⟨−0.71, −0.71⟩</b></div>
        <div><span>D<sub>u</sub> f(1,1) = ∇f · u</span><b id="du" class="key">+4.24</b></div>
      </div>
      <p style="margin-top:8px;font-size:12.5px;color:#475569">Peak <span class="key">+4.47 (2√5)</span> at 243° along ∇f; <span class="blue">0.00</span> along the level curve (153° / 333°).</p>
    </div>
  </div>
  <script>
    const ang = document.getElementById("ang");
    function draw() {
      const deg = Number(ang.value), rad = deg * Math.PI / 180;
      const ux = Math.cos(rad), uy = Math.sin(rad);
      const val = -2 * ux - 4 * uy;
      document.getElementById("uvec").setAttribute("x2", ux.toFixed(3));
      document.getElementById("uvec").setAttribute("y2", (-uy).toFixed(3));
      document.getElementById("utip").setAttribute("cx", ux.toFixed(3));
      document.getElementById("utip").setAttribute("cy", (-uy).toFixed(3));
      document.getElementById("ulbl").setAttribute("x", (ux * 1.24 - 0.08).toFixed(3));
      document.getElementById("ulbl").setAttribute("y", (-uy * 1.24 + 0.07).toFixed(3));
      document.getElementById("angv").textContent = deg + "°";
      document.getElementById("uv").textContent = "⟨" + ux.toFixed(2) + ", " + uy.toFixed(2) + "⟩";
      const du = document.getElementById("du");
      du.textContent = (val >= 0 ? "+" : "") + val.toFixed(2);
      du.style.color = val > 0.05 ? "#166534" : val < -0.05 ? "#b91c1c" : "#1d4ed8";
    }
    ang.addEventListener("input", draw); draw();
  </script>`, { w:540, h:340 });

const DAMPING_EXPLORER = card("Underdamped / Critical / Overdamped x(t) explorer", `<h1>Damped oscillator x(t) regimes (ω<sub>0</sub> = 4 rad/s)</h1>
  <div class="row">
    <svg id="osc" width="286" height="278" viewBox="-0.25 -1.35 4.45 2.70" style="flex:none;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
      <line x1="0" y1="0" x2="4.05" y2="0" stroke="#94a3b8" stroke-width=".022"/>
      <line x1="0" y1="-1.25" x2="0" y2="1.25" stroke="#94a3b8" stroke-width=".022"/>
      <path id="refCrit" fill="none" stroke="#16a34a" stroke-width=".028" stroke-dasharray=".08 .06" opacity=".65"/>
      <path id="refOver" fill="none" stroke="#d97706" stroke-width=".028" stroke-dasharray=".05 .05" opacity=".65"/>
      <path id="envTop" fill="none" stroke="#93c5fd" stroke-width=".026" stroke-dasharray=".07 .06"/>
      <path id="envBot" fill="none" stroke="#93c5fd" stroke-width=".026" stroke-dasharray=".07 .06"/>
      <path id="curve" fill="none" stroke="#2563eb" stroke-width=".055" stroke-linecap="round"/>
      <text x="3.52" y="0.22" font-size=".17" fill="#64748b">t (s)</text>
      <text x="0.08" y="-1.08" font-size=".17" fill="#64748b">x(t)/A</text>
      <text x="2.15" y="-0.98" font-size=".15" fill="#16a34a">--- critical (ζ=1)</text>
      <text x="2.15" y="-0.76" font-size=".15" fill="#d97706">··· overdamped (ζ=1.6)</text>
    </svg>
    <div style="flex:1">
      <p>Adjust damping ratio <span class="m">ζ = γ / ω<sub>0</sub></span>:</p>
      <label style="display:flex;align-items:center;gap:8px;margin:6px 0">
        ζ <input id="zeta" type="range" min="0.10" max="2.00" step="0.05" value="0.25"><b id="zv" style="width:42px">0.25</b>
      </label>
      <div class="btns">
        <button type="button" data-z="0.25" class="on">Under (0.25)</button>
        <button type="button" data-z="1.00">Critical (1.0)</button>
        <button type="button" data-z="1.60">Over (1.6)</button>
      </div>
      <div class="stat">
        <div><span>Regime</span><b id="reg" class="blue">Underdamped</b></div>
        <div><span>Q = 1/(2ζ)</span><b id="qv">2.00</b></div>
        <div><span>ω′ = ω<sub>0</sub>√(1−ζ²)</span><b id="wp">3.87 rad/s</b></div>
        <div><span>Behavior</span><b id="beh">Decaying osc.</b></div>
      </div>
    </div>
  </div>
  <script>
    const w0 = 4.0;
    const evalX = (z, t) => {
      if (Math.abs(z - 1) < 1e-3) return (1 + w0 * t) * Math.exp(-w0 * t);
      if (z < 1) {
        const wd = w0 * Math.sqrt(1 - z * z);
        return Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t));
      }
      const s = w0 * Math.sqrt(z * z - 1), r1 = -z * w0 + s, r2 = -z * w0 - s;
      return (r1 * Math.exp(r2 * t) - r2 * Math.exp(r1 * t)) / (r1 - r2);
    };
    const pathFor = fn => { let d = ""; for (let i = 0; i <= 140; i++) { const t = 4.0 * i / 140; d += (i ? "L" : "M") + t.toFixed(3) + " " + (-fn(t)).toFixed(3); } return d; };
    document.getElementById("refCrit").setAttribute("d", pathFor(t => evalX(1.0, t)));
    document.getElementById("refOver").setAttribute("d", pathFor(t => evalX(1.6, t)));
    const slider = document.getElementById("zeta"), btns = [...document.querySelectorAll("[data-z]")];
    function render() {
      const z = Number(slider.value);
      document.getElementById("zv").textContent = z.toFixed(2);
      document.getElementById("curve").setAttribute("d", pathFor(t => evalX(z, t)));
      const showEnv = z < 0.99;
      document.getElementById("envTop").setAttribute("d", showEnv ? pathFor(t => Math.exp(-z * w0 * t)) : "");
      document.getElementById("envBot").setAttribute("d", showEnv ? pathFor(t => -Math.exp(-z * w0 * t)) : "");
      document.getElementById("qv").textContent = (1 / (2 * z)).toFixed(2);
      const reg = document.getElementById("reg"), wp = document.getElementById("wp"), beh = document.getElementById("beh");
      if (Math.abs(z - 1) < 0.03) { reg.textContent = "Critically damped"; reg.style.color = "#166534"; wp.textContent = "0 (repeated)"; beh.textContent = "Fastest return"; }
      else if (z < 1) { reg.textContent = "Underdamped"; reg.style.color = "#1d4ed8"; wp.textContent = (w0 * Math.sqrt(1 - z * z)).toFixed(2) + " rad/s"; beh.textContent = "Decaying osc."; }
      else { reg.textContent = "Overdamped"; reg.style.color = "#b45309"; wp.textContent = "— (real roots)"; beh.textContent = "Slow return"; }
      btns.forEach(b => b.classList.toggle("on", Math.abs(Number(b.dataset.z) - z) < 0.03));
    }
    slider.addEventListener("input", render);
    btns.forEach(b => b.addEventListener("click", () => { slider.value = b.dataset.z; render(); }));
    render();
  </script>`, { w:560, h:390 });

const MATHJAX_SVG = path.join(__dirname, "../../public/vendor/mathjax-3.2.2/es5/tex-svg.js");
async function flashcardSheet(cards) {
  const tw = 420, th = 560, gap = 24, pad = 32, cols = 3, rows = Math.ceil(cards.length / cols);
  const layers = [];
  const context = await browser.newContext({ viewport:{ width:900, height:1200 }, deviceScaleFactor:1 });
  const page = await context.newPage();
  try {
    for (const [i, raw] of cards.entries()) {
      const note = NOTE_CARD.normalize({ ...raw, source:{ kind:"agent" } });
      await page.setContent(NOTE_CARD.documentFor(note), { waitUntil:"load" });
      if (fs.existsSync(MATHJAX_SVG)) {
        await page.addScriptTag({ content:"window.MathJax = { startup: { typeset: false } };" });
        await page.addScriptTag({ path:MATHJAX_SVG });
        await page.evaluate(async () => {
          if (window.MathJax?.startup?.promise) await window.MathJax.startup.promise;
          if (!window.MathJax?.tex2svg) return;
          for (const el of document.querySelectorAll("code.nc-tex")) {
            const display = Boolean(el.closest(".nc-math--display"));
            const node = window.MathJax.tex2svg(el.textContent || "", { display });
            const svgEl = node?.querySelector("svg");
            if (svgEl) {
              svgEl.style.verticalAlign = display ? "middle" : "-0.15em";
              el.replaceWith(svgEl);
            }
          }
        });
      }
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(120);
      const rawPng = await page.screenshot({ clip:{ x:0, y:0, width:900, height:1200 } });
      const png = await sharp(rawPng).resize(tw, th).png().toBuffer();
      const x = pad + (i % cols) * (tw + gap), y = pad + Math.floor(i / cols) * (th + gap);
      layers.push(
        { input:await sharp({ create:{ width:tw + 2, height:th + 2, channels:4, background:"#d5dae2" } }).png().toBuffer(), left:x - 1, top:y - 1 },
        { input:png, left:x, top:y },
      );
    }
  } finally {
    await context.close();
  }
  return sharp({ create:{ width:pad * 2 + cols * tw + (cols - 1) * gap, height:pad * 2 + rows * th + (rows - 1) * gap, channels:4, background:"#eef1f5" } })
    .composite(layers).flatten({ background:"#eef1f5" }).png({ compressionLevel:9 }).toBuffer();
}

async function classPictures() {
  const W = 1536, H = 2048, docs = (...p) => out("class/docs/files", ...p);

  // 1. MATH 201 · Partial Derivatives & Gradient lecture Canvas + 2 Canvas AI widgets.
  seed = 5;
  let s = T(96, 122, "MATH 201", { size:82 }) + T(490, 120, "— Partial Derivatives & Gradient", { size:46, color:GREY })
    + stroke([[94, 152], [420, 145], [760, 155], [1140, 148]], { color:INK, width:4 });
  s += T(96, 250, "1. Partial derivatives", { size:50, color:BLUE });
  s += T(140, 350, "f_x =", { size:54 }) + frac(330, 345, "∂f", "∂x", { size:48 }) + T(410, 350, "(hold y const)", { size:38, color:GREY });
  s += T(790, 350, "f_y =", { size:54 }) + frac(980, 345, "∂f", "∂y", { size:48 }) + T(1060, 350, "(hold x const)", { size:38, color:GREY });

  s += T(96, 485, "2. Gradient vector & level curves", { size:50, color:BLUE });
  s += T(140, 595, "∇f(x,y) = ⟨ f_x(x,y) , f_y(x,y) ⟩", { size:54 }) + box(118, 530, 740, 96, { color:BLUE, width:5 });
  s += T(140, 685, "• points in direction of steepest ascent", { size:40 });
  s += T(140, 745, "• orthogonal to level curve f(x,y) = c", { size:40 }) + T(870, 745, "why ⊥ ??", { size:44, color:RED }) + arrow(1070, 735, 1510, 810, { color:RED, width:5 });
  // Small hand-drawn contour sketch on left-middle.
  s += ellipse(1160, 580, 170, 110, { color:INK, width:3.5 }) + ellipse(1160, 580, 105, 68, { color:GREY, width:3 }) + circle(1275, 510, 8, { color:BLUE, width:5 }) + arrow(1275, 510, 1215, 560, { color:RED, width:5 }) + T(1295, 505, "∇f", { size:34, color:RED });

  s += T(96, 890, "3. Directional derivative", { size:50, color:BLUE });
  s += T(140, 995, "D_u f = ∇f · u = ‖∇f‖ cos θ", { size:54 });
  s += T(140, 1075, "check ‖u‖ = 1 first!!   (u = v / ‖v‖)", { size:42, color:RED }) + box(120, 1022, 456, 74, { color:RED, width:4 });
  s += T(140, 1155, "max = +‖∇f‖ at θ = 0", { size:40, color:GREEN }) + T(680, 1155, "rotate u at (1,1) →", { size:42, color:RED }) + arrow(1055, 1148, 1510, 1340, { color:RED, width:5 });

  s += T(96, 1295, "4. Tangent plane at (x_0, y_0, z_0)", { size:50, color:BLUE });
  s += T(140, 1390, "z − z_0 = f_x(x_0,y_0)(x − x_0) + f_y(x_0,y_0)(y − y_0)", { size:44 });

  s += T(96, 1525, "Ex:  f(x,y) = 4 − x^2 − 2y^2  at (1, 1)", { size:50, color:BLUE });
  s += T(140, 1615, "z_0 = 1,   f_x = −2x → −2,   f_y = −4y → −4", { size:44 });
  s += T(140, 1715, "∇f(1,1) = ⟨−2, −4⟩", { size:54 }) + box(120, 1652, 515, 88, { color:GREEN, width:5 }) + T(675, 1715, "‖∇f‖ = 2√5 ≈ 4.47", { size:46, color:GREEN });
  s += T(140, 1815, "Tangent plane:  z = 7 − 2x − 4y", { size:46 });
  s += T(96, 1945, "Midterm next Fri  ·  ch. 14.3–14.6!", { size:44, color:RED });

  const ink1 = await inkPng(W, H, s), c1 = await inkCanvas({ id:"example-math-201", name:"MATH 201 · Partial Derivatives & Gradient", ink:ink1, w:W, h:H });
  const w1 = [
    addWidget(c1, { key:"math-201:contours", title:"Level curves & ∇f orthogonality", html:LEVEL_CURVES, x:1560, y:740, w:820, contentW:540, contentH:300 }),
    addWidget(c1, { key:"math-201:directional", title:"Interactive directional derivative D_u f(1,1)", html:DIRECTIONAL_DERIV, x:1560, y:1260, w:820, contentW:540, contentH:340 }),
  ];
  const p1 = await canvasPicture({ ink:ink1, w:W, h:H, widgets:w1 });
  write(docs("math-201-multivariable-calculus/math-201-lecture.png"), p1);
  write(docs("math-201-multivariable-calculus/math-201-lecture.penecho.json"), await finish(c1, p1, { x:0, y:0, w:2380, h:H }));

  // 2. MATH 201 Flashcards (.note.json -> .penecho.json + 6-card .png contact sheet).
  const flashRel = "files/math-201-multivariable-calculus/math-201-flashcards.note.json";
  const flashText = fs.readFileSync(out("class/docs", flashRel), "utf8");
  const flashCards = JSON.parse(flashText).cards;
  const flashSheet = await flashcardSheet(flashCards);
  const flashMade = await makePicture({
    source:flashRel,
    text:flashText,
    existing:null,
    name:"math-201-flashcards.note.json",
    renderPage:async () => flashSheet,
  });
  const flashBundle = flashMade.bundle;
  const flashPreview = await sharp(flashSheet).resize(640, 426, { fit:"contain", background:"#ffffff" }).png().toBuffer();
  flashBundle.assets = [
    ...flashBundle.assets.filter(a => a.kind !== "preview"),
    { kind:"preview", contentType:"image/png", metadata:{ width:640, height:426 }, dataBase64:flashPreview.toString("base64") },
  ];
  write(docs("math-201-multivariable-calculus/math-201-flashcards.png"), flashSheet);
  write(docs("math-201-multivariable-calculus/math-201-flashcards.penecho.json"), JSON.stringify(flashBundle));

  // 3. PHYS 102 · Harmonic & Damped Oscillations lecture Canvas + Canvas AI widget.
  seed = 9;
  s = T(96, 122, "PHYS 102", { size:82 }) + T(480, 120, "— Harmonic & Damped Oscillations", { size:46, color:GREY })
    + stroke([[94, 152], [440, 145], [820, 155], [1200, 148]], { color:INK, width:4 });
  s += T(96, 255, "1. Equation of motion (mass m, drag b, spring k)", { size:48, color:BLUE });
  // Hand-drawn wall + spring + mass-m diagram on top right.
  s += line(1020, 300, 1020, 470, { color:INK, width:6 });
  for (let y = 315; y <= 455; y += 28) s += line(1020, y, 995, y + 18, { color:GREY, width:3 });
  s += stroke([[1020, 385], [1055, 385], [1072, 345], [1102, 425], [1132, 345], [1162, 425], [1192, 345], [1214, 385], [1255, 385]], { color:INK, width:4.5 });
  s += box(1255, 330, 126, 110, { color:BLUE, width:5 }) + T(1318, 400, "m", { size:48, color:BLUE, anchor:"middle" });
  s += arrow(1395, 385, 1490, 385, { color:RED, width:4 }) + T(1445, 360, "x(t)", { size:34, color:RED, anchor:"middle" }) + T(1140, 330, "k, b", { size:34, color:GREY, anchor:"middle" });

  s += T(140, 375, "m x″ + b x′ + k x = 0", { size:54 });
  s += T(140, 485, "x″ + 2γ x′ + ω_0^2 x = 0", { size:54 }) + box(118, 422, 575, 92, { color:BLUE, width:5 });
  s += T(140, 610, "ω_0 = √(k/m)", { size:48 }) + T(495, 610, "γ =", { size:48 }) + frac(630, 602, "b", "2m", { size:46 }) + T(760, 610, "ζ = γ / ω_0", { size:48, color:BLUE });

  s += T(96, 760, "2. Underdamped solution (ζ < 1)", { size:50, color:BLUE });
  s += T(140, 875, "x(t) = A e^{−γt} cos(ω′t + φ)", { size:56 }) + box(118, 808, 720, 96, { color:GREEN, width:5 });
  s += T(140, 985, "ω′ = √(ω_0^2 − γ^2)", { size:48 }) + T(615, 985, "Q =", { size:48 }) + frac(765, 978, "ω_0", "2γ", { size:46 }) + T(870, 985, "= 1 / (2ζ)", { size:44, color:GREY });

  // Hand-drawn decaying oscillation inside ±A e^{-γt} envelope.
  const ox = 170, oy = 1230;
  s += arrow(ox - 30, oy, ox + 1020, oy, { color:GREY, width:4 }) + arrow(ox, oy + 170, ox, oy - 185, { color:GREY, width:4 });
  const envTop = [], envBot = [], oscPts = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48, x = ox + t * 940, e = 155 * Math.exp(-2.3 * t);
    envTop.push([x, oy - e]); envBot.push([x, oy + e]);
    oscPts.push([x, oy - e * Math.cos(t * Math.PI * 5.2)]);
  }
  s += stroke(envTop, { color:BLUE, width:3.5, dash:"14 10" }) + stroke(envBot, { color:BLUE, width:3.5, dash:"14 10" }) + stroke(oscPts, { color:INK, width:5 });
  s += T(ox + 260, oy - 115, "+A e^{−γt}", { size:36, color:BLUE }) + T(ox + 995, oy + 42, "t", { size:34, color:GREY }) + T(ox - 45, oy - 170, "x", { size:34, color:GREY });

  s += T(96, 1520, "3. Three damping regimes", { size:50, color:BLUE });
  s += T(140, 1605, "• ζ < 1 :  underdamped  (oscillates at ω′)", { size:42 });
  s += T(140, 1675, "• ζ = 1 :  critically damped  (fastest, no overshoot)", { size:42, color:GREEN });
  s += T(140, 1745, "• ζ > 1 :  overdamped  (slow exponential return)", { size:42 });
  s += T(140, 1845, "compare x(t) for all 3 regimes??", { size:46, color:RED }) + arrow(835, 1825, 1510, 1560, { color:RED, width:5 });
  s += T(96, 1955, "Lab 4 due Thu  ·  midterm practice!", { size:44, color:GREY });

  const ink2 = await inkPng(W, H, s), c2 = await inkCanvas({ id:"example-phys-102", name:"PHYS 102 · Harmonic & Damped Oscillations", ink:ink2, w:W, h:H });
  const w2 = [addWidget(c2, { key:"phys-102:damping", title:"Underdamped / Critical / Overdamped x(t) explorer", html:DAMPING_EXPLORER, x:1560, y:1220, w:840, contentW:560, contentH:390 })];
  const p2 = await canvasPicture({ ink:ink2, w:W, h:H, widgets:w2 });
  write(docs("phys-102-damped-oscillations/phys-102-lecture.png"), p2);
  write(docs("phys-102-damped-oscillations/phys-102-lecture.penecho.json"), await finish(c2, p2, { x:0, y:0, w:2400, h:H }));

  // 4. Interactive 6-problem MATH 201 & PHYS 102 midterm practice exam on a Canvas of its own.
  await explorerCanvas("class", "phys-102-damped-oscillations", "midterm-practice");
}

// ---------- Q4 Strategy Deck (Demo): 4-sheet Northstar Cloud workbook + 6-slide Canvas + before/after PNGs ----------
const XLSX = `
import sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

wb = Workbook()
head_font = Font(bold=True, color="1E3A8A")
head_fill = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")
total_font = Font(bold=True)

def build_sheet(ws, headers, rows, total_row, widths, note):
    ws.append(headers)
    for cell in ws[1]:
        cell.font = head_font
        cell.fill = head_fill
    for r in rows:
        ws.append(r)
    ws.append(total_row)
    for cell in ws[ws.max_row]:
        cell.font = total_font
    for col, w in widths.items():
        ws.column_dimensions[col].width = w
    if note:
        ws.cell(row=ws.max_row + 2, column=1, value=note)

# Sheet 1: ARR & P&L
ws1 = wb.active
ws1.title = "ARR & P&L"
build_sheet(
    ws1,
    ["Quarter", "Ending ARR ($M)", "Revenue ($M)", "Gross margin (%)", "Operating margin (%)", "Net retention (%)"],
    [
        ["Q1 FY26", 42.0, 10.1, 74.2, -4.5, 114],
        ["Q2 FY26", 46.5, 11.2, 75.1, -0.8, 116],
        ["Q3 FY26", 51.8, 12.5, 76.0, 4.1, 119],
        ["Q4 FY26", 58.4, 14.2, 76.8, 8.2, 121],
    ],
    ["FY26 Summary", "=B5", "=SUM(C2:C5)", "=ROUND(AVERAGE(D2:D5),1)", "=ROUND(AVERAGE(E2:E5),1)", "=F5"],
    {"A": 16, "B": 17, "C": 15, "D": 18, "E": 21, "F": 18},
    "Northstar Cloud FY26 Operating Review: ARR & Revenue in $M; margins & NRR in % (ARR +39.0%, +$16.4M; Op margin +12.7 pts).",
)

# Sheet 2: Segments
ws2 = wb.create_sheet("Segments")
build_sheet(
    ws2,
    ["Segment", "Q1 ARR ($M)", "Q4 ARR ($M)", "Q1-Q4 growth (%)", "CAC payback (mo)", "FY27 target ARR ($M)", "Q4 ARR share (%)"],
    [
        ["Enterprise", 19.0, 28.5, "=ROUND((C2-B2)/B2*100,1)", 14, 39.0, "=ROUND(C2/$C$5*100,1)"],
        ["Mid-Market", 13.0, 18.2, "=ROUND((C3-B3)/B3*100,1)", 11, 24.2, "=ROUND(C3/$C$5*100,1)"],
        ["SMB", 10.0, 11.7, "=ROUND((C4-B4)/B4*100,1)", 8, 13.2, "=ROUND(C4/$C$5*100,1)"],
    ],
    ["Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=ROUND((C5-B5)/B5*100,1)", "<= 14", "=SUM(F2:F4)", "=ROUND(SUM(G2:G4),1)"],
    {"A": 15, "B": 14, "C": 14, "D": 18, "E": 18, "F": 22, "G": 18},
    "FY27 target ARR $76.4M (+$18.0M / +30.8% vs Q4 FY26). Shares: Enterprise 48.8%, Mid-Market 31.2%, SMB 20.0%.",
)

# Sheet 3: Product & Reliability
ws3 = wb.create_sheet("Product & Reliability")
build_sheet(
    ws3,
    ["Module", "Q4 ARR ($M)", "Adoption (%)", "Tickets/100 accts Q1", "Tickets/100 accts Q4", "Ticket change (%)"],
    [
        ["Core Platform", 31.4, 100, 11.2, 6.4, "=ROUND((E2-D2)/D2*100,1)"],
        ["Workflow Automation", 14.6, 64, 4.8, 2.1, "=ROUND((E3-D3)/D3*100,1)"],
        ["AI Triage Add-on", 7.6, 38, 1.4, 0.6, "=ROUND((E4-D4)/D4*100,1)"],
        ["Security & Audit", 4.8, 29, 1.0, 0.5, "=ROUND((E5-D5)/D5*100,1)"],
    ],
    ["Total", "=SUM(B2:B5)", "", "=SUM(D2:D5)", "=SUM(E2:E5)", "=ROUND((E6-D6)/D6*100,1)"],
    {"A": 22, "B": 14, "C": 14, "D": 22, "E": 22, "F": 18},
    "Add-on modules contribute $27.0M of Q4 ARR; total ticket load dropped 47.8% (18.4 -> 9.6 tickets / 100 accounts).",
)

# Sheet 4: FY27 Levers
ws4 = wb.create_sheet("FY27 Levers")
build_sheet(
    ws4,
    ["Horizon", "Initiative", "Investment ($M)", "Target ARR add ($M)", "Key milestone"],
    [
        ["H1 (Q1-Q2)", "Enterprise multi-region & SSO pack", 2.4, 7.5, "SOC2 Type II + EU residency GA"],
        ["H2 (Q2-Q3)", "AI Triage bundle in Mid-Market", 1.8, 6.5, "55% attach on renewals"],
        ["H3 (Q3-Q4)", "Self-serve workflow templates", 1.2, 4.0, "Cut onboarding from 14d to 3d"],
    ],
    ["Total", "", "=SUM(C2:C4)", "=SUM(D2:D4)", "Bridges $58.4M Q4 FY26 to $76.4M FY27 target ARR"],
    {"A": 14, "B": 36, "C": 16, "D": 21, "E": 34},
    "All three FY27 horizons stay inside the <= 14 mo CAC payback guardrail.",
)

wb.properties.creator = "Northstar Cloud"
wb.properties.title = "Northstar Cloud FY26 Operating & FY27 Strategy Review"
wb.save(sys.argv[1])
`;

// Initial draft of Slide 3 before the Challenger review asked to rank segments by growth with Enterprise highlighted first.
const SLIDE_3_FIRST = `<!doctype html><html><head><meta charset="utf-8"><title>Segments Overview</title><script src="penecho-slide-charts.js"></script><style>
table.d{font-size:12px;margin-top:10px}
table.d th,table.d td{padding:4px 6px}
</style></head><body>
<div class="slide" data-penecho-slide data-penecho-template="executive-strategy" data-penecho-palette="boardroom-indigo" data-penecho-deck="Northstar FY26 Review & FY27 Plan">
  <div class="hd">
    <h1>All three customer segments expanded ARR across FY26</h1>
    <p>Segment Q1–Q4 growth and FY27 targets ($42.0M Q1 ARR to $58.4M Q4 ARR; $76.4M FY27 target)</p>
  </div>
  <div class="body two-charts">
    <div class="panel">
      <h2>Segment ARR growth, Q1–Q4 FY26 (%)</h2>
      <p>Alphabetical / tier order prior to growth ranking</p>
      <div id="c1" class="chart"></div>
    </div>
    <div class="panel">
      <h2>Q4 FY26 ARR vs FY27 Target ARR ($M)</h2>
      <p>Total ARR grows +$18.0M (+30.8%), from $58.4M to $76.4M</p>
      <div id="c2" class="chart"></div>
    </div>
  </div>
  <div class="ft"><span>Source: northstar-fy2026-ops.xlsx (Segments sheet)</span><span class="org">Northstar Cloud</span><b>3</b></div>
</div>
<script>
SC.bar('#c1', {
  categories:['SMB','Mid-Market','Enterprise'],
  series:[{ name:'Q1–Q4 growth', values:[17.0, 40.0, 50.0], color:2 }],
  format:'+{1}%', axisFormat:'{0}%', max:60
});
SC.bar('#c2', {
  categories:['SMB','Mid-Market','Enterprise'],
  series:[
    { name:'Q4 FY26 ARR', values:[11.7, 18.2, 28.5], color:3 },
    { name:'FY27 Target ARR', values:[13.2, 24.2, 39.0], color:1 }
  ],
  format:'\${}M', axisFormat:'\${0}M', max:50, barWidth:0.72
});
</script>
</body></html>`;

async function contactSheet(pages) {
  const tw = 640, th = 360, gap = 24, pad = 32, cols = 3, rows = Math.ceil(pages.length / cols);
  const layers = [];
  for (const [i, html] of pages.entries()) {
    const png = await sharp(await shot(expandSlide(html), { width:1280, height:720 })).resize(tw, th).png().toBuffer();
    const x = pad + (i % cols) * (tw + gap), y = pad + Math.floor(i / cols) * (th + gap);
    layers.push({ input:await sharp({ create:{ width:tw + 2, height:th + 2, channels:4, background:"#d5dae2" } }).png().toBuffer(), left:x - 1, top:y - 1 }, { input:png, left:x, top:y });
  }
  return sharp({ create:{ width:pad * 2 + cols * tw + (cols - 1) * gap, height:pad * 2 + rows * th + (rows - 1) * gap, channels:4, background:"#eef1f5" } }).composite(layers).flatten({ background:"#eef1f5" }).png({ compressionLevel:9 }).toBuffer();
}

async function deckPictures() {
  const dir = out("deck/docs/files/fy2026-strategy-deck"), rel = n => `files/fy2026-strategy-deck/strategy-deck.slide-0${n}.html`;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-example-xlsx-")), xlsx = path.join(temp, "northstar-fy2026-ops.xlsx");
  try {
    const made = spawnSync("python3", ["-I", "-c", XLSX, xlsx], { encoding:"utf8" });
    if (made.status !== 0) throw Error(`The spreadsheet needs Python with openpyxl: ${made.stderr}`);
    write(path.join(dir, "northstar-fy2026-ops.xlsx"), fs.readFileSync(xlsx));
  } finally {
    fs.rmSync(temp, { recursive:true, force:true });
  }
  const slides = [1, 2, 3, 4, 5, 6].map(n => fs.readFileSync(path.join(dir, `strategy-deck.slide-0${n}.html`), "utf8"));
  // One Canvas with the six slides in a column, as PenEcho makes one from an agent's slide files.
  let canvas = null;
  for (const [i, text] of slides.entries()) {
    canvas = JSON.stringify((await makePicture({ source:rel(i + 1), text, existing:canvas, name:"strategy-deck", renderPage:async () => null })).bundle);
  }
  const after = await contactSheet(slides), bundle = JSON.parse(canvas), small = await sharp(after).resize(640, 426, { fit:"contain", background:"#ffffff" }).png().toBuffer();
  bundle.assets = [...bundle.assets.filter(a => a.kind !== "preview"), { kind:"preview", contentType:"image/png", metadata:{ width:640, height:426 }, dataBase64:small.toString("base64") }];
  write(path.join(dir, "strategy-deck.penecho.json"), JSON.stringify(bundle));
  write(path.join(dir, "strategy-deck.png"), after);
  write(path.join(dir, "first-version.png"), await contactSheet([slides[0], slides[1], SLIDE_3_FIRST, slides[3], slides[4]]));
}

(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : { channel:"chrome" });
  try {
    const only = process.argv[2];
    if (!only || only === "app") await appPictures();
    if (!only || only === "class") await classPictures();
    if (!only || only === "deck") await deckPictures();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
