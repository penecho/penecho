"use strict";
require("./helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const { newBundle, linesFor, renderBundlePng } = require("../src/server/project-lines/canvas-file.js");
const { runEnvelope } = require("../src/server/project-lines/task-context.js");
const { Service, canvasBlock } = require("../src/server/project-lines/service.js");

function makeTempDir(t) {
  const base = path.join(__dirname, "..", ".tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  const dir = fs.mkdtempSync(path.join(base, "canvas-ondemand-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

async function makeInkTilePng() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><path d="M80 120 L380 280" stroke="#1d4ed8" stroke-width="14" fill="none"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

test("renderBundlePng composites ink tiles, textBoxes, images, and widgets into a fresh PNG", async () => {
  const bundle = newBundle({ id:"lines-test-1", name:"Sketch 1" });
  const tilePng = await makeInkTilePng();
  bundle.assets.push({
    kind:"tile",
    contentType:"image/png",
    metadata:{ tileKey:"4,4" },
    dataBase64:tilePng.toString("base64"),
  });
  const embeddedImg = await sharp({ create:{ width:60, height:40, channels:3, background:{ r:220, g:38, b:38 } } }).png().toBuffer();
  bundle.assets.push({
    kind:"resource",
    contentType:"image/png",
    metadata:{ resourceId:"img-1", resourceType:"image", x:2400, y:2100, w:120, h:80 },
    dataBase64:embeddedImg.toString("base64"),
  });
  bundle.assets.push({
    kind:"widget",
    contentType:"application/json",
    metadata:{ widgetId:"widget-42", pluginId:"general" },
    dataBase64:Buffer.from(JSON.stringify({ id:"widget-42", x:2050, y:2450, w:320, h:200, title:"Velocity Explorer", html:"<div>ok</div>" })).toString("base64"),
  });
  bundle.manifest.textBoxes = [
    { id:"tb-1", x:2100, y:1980, w:260, h:50, fontSize:28, color:"#2563eb", text:"hello! 你好" },
  ];

  const png = await renderBundlePng(bundle);
  assert.ok(Buffer.isBuffer(png) && png.length > 500, "rendered non-empty PNG");
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.ok(meta.width > 400 && meta.width <= 2048);
  assert.ok(meta.height > 400 && meta.height <= 2048);
  const stats = await sharp(png).stats();
  // Not an all-white blank canvas: blue stroke, red image, and text altered channel minimums.
  assert.ok(stats.channels[0].min < 250 || stats.channels[1].min < 250 || stats.channels[2].min < 250);
});

test("runCanvas re-renders stale behind:true canvas.png on server and skips fresh !behind canvas.png", async t => {
  const root = makeTempDir(t);
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(docsPath, { recursive:true });
  const service = new Service({
    directory:path.join(root, "state"),
    agents:{ available:() => [], list:() => [] },
    autoWatch:false,
    carryOn:false,
    recoverOnStart:false,
    keepAgents:false,
    router:null,
    folderWatch:{ enabled:false },
  });
  t.after(() => service.close());
  const project = service.store.create({ name:"Canvas Speed", docsPath });

  const slug = "canvas-rapid";
  const sourceRel = `files/${slug}/canvas.penecho.json`;
  const picRel = `files/${slug}/canvas.png`;
  fs.mkdirSync(path.join(docsPath, "files", slug), { recursive:true });

  const stalePng = await sharp({ create:{ width:32, height:32, channels:3, background:{ r:255, g:255, b:255 } } }).png().toBuffer();
  fs.writeFileSync(path.join(docsPath, picRel), stalePng);

  const bundle = newBundle({ id:"lines-rapid", name:"Rapid Canvas" });
  bundle.assets.push({
    kind:"tile",
    contentType:"image/png",
    metadata:{ tileKey:"2,2" },
    dataBase64:(await makeInkTilePng()).toString("base64"),
  });
  linesFor(bundle).behind = true;
  fs.writeFileSync(path.join(docsPath, sourceRel), JSON.stringify(bundle));
  const future = new Date(Date.now() + 2000);
  fs.utimesSync(path.join(docsPath, sourceRel), future, future);

  const info = await service.runCanvas(project, slug, sourceRel);
  assert.ok(info && info.picture.endsWith("canvas.png"));
  const refreshed = fs.readFileSync(path.join(docsPath, picRel));
  assert.notDeepEqual(refreshed, stalePng, "stale behind:true canvas.png was replaced with fresh server render");
  const refreshedMeta = await sharp(refreshed).metadata();
  assert.ok(refreshedMeta.width > 100 && refreshedMeta.height > 100);

  // Second run without new edits to canvas.penecho.json reuses the rendered PNG without rewriting.
  const mtimeAfterFirst = fs.statSync(path.join(docsPath, picRel)).mtimeMs;
  await service.runCanvas(project, slug, sourceRel);
  const mtimeAfterSecond = fs.statSync(path.join(docsPath, picRel)).mtimeMs;
  assert.equal(mtimeAfterSecond, mtimeAfterFirst);

  // askFilePaths omits bound Canvas overview PNG (on-demand) while keeping explicit Ask attachments.
  fs.writeFileSync(path.join(docsPath, "files", slug, "shot.png"), stalePng);
  const paths = service.askFilePaths(project, {
    canvas:{ path:sourceRel },
    files:[],
    pictures:[{ href:`../files/${slug}/shot.png` }],
  });
  assert.deepEqual(paths, [path.join(docsPath, "files", slug, "shot.png")]);
});

test("canvasBlock and runEnvelope enforce single-truth on-demand reading in both local and cloudOnly modes", () => {
  const baseCtx = {
    slug:"canvas-109",
    docs:"/proj/docs",
    topicPath:"topics/canvas-109.md",
    detailPath:"topics/canvas-109/work-1.md",
    askTitle:false,
    canvas:{
      project:"p1",
      name:"canvas-109",
      title:"Canvas 109",
      file:"/proj/docs/files/canvas-109/canvas.penecho.json",
      picture:"/proj/docs/files/canvas-109/canvas.png",
      relPicture:"files/canvas-109/canvas.png",
      live:true,
      widgets:[],
    },
  };

  const localPrompt = canvasBlock(baseCtx, { platform:"darwin" });
  assert.match(localPrompt, /Reading this Canvas \(on demand\):/);
  assert.match(localPrompt, /Never read, parse, decode, or edit \*\.penecho\.json/);
  assert.ok(!localPrompt.includes("Saved overview:"), "does not emit auto-attach Saved overview marker");

  const cloudPrompt = canvasBlock({ ...baseCtx, cloudOnly:true, canvas:{ ...baseCtx.canvas, cloudOnly:true } });
  assert.match(cloudPrompt, /call `read_file` on `files\/canvas-109\/canvas\.png` once/);
  assert.ok(!cloudPrompt.includes("curl"), "cloudOnly omits dead curl commands");
  assert.ok(!cloudPrompt.includes("/tmp/"), "cloudOnly omits local /tmp instructions");
  assert.ok(!cloudPrompt.includes("canvas.penecho.json"), "cloudOnly does not point model to canvas.penecho.json");

  const envLocal = runEnvelope(baseCtx, { label:"Work 1" }, { mode:"new" });
  assert.match(envLocal, /Current Canvas: "Canvas 109" \(overview image on demand: \/proj\/docs\/files\/canvas-109\/canvas\.png\)\./);
  assert.ok(!envLocal.includes("Draw on that Canvas as requested"));
  assert.ok(!envLocal.includes("canvas.penecho.json"));

  const envCloud = runEnvelope({ ...baseCtx, canvas:{ ...baseCtx.canvas, cloudOnly:true } }, { label:"Work 1" }, { mode:"new" });
  assert.match(envCloud, /Current Canvas: "Canvas 109" \(overview image on demand: files\/canvas-109\/canvas\.png\)\./);

  // Ordinary Line without Canvas adds zero Canvas lines.
  const envPlain = runEnvelope({ ...baseCtx, canvas:null }, { label:"Work 1" }, { mode:"new" });
  assert.ok(!envPlain.includes("Current Canvas"));
});

test("penecho-runner enables PenEchoAttachmentStore and readImage:true for local built-in Pe", () => {
  const runnerSource = fs.readFileSync(path.join(__dirname, "..", "src", "server", "project-lines", "penecho-runner.mjs"), "utf8");
  assert.match(runnerSource, /import PenEchoAttachmentStore,\s*\{\s*PENECHO_ATTACHMENT_NORMALIZATION\s*\}/);
  assert.match(runnerSource, /mount\(ctx,\s*'attachment-local',\s*PenEchoAttachmentStore/);
  assert.match(runnerSource, /mount\(ctx,\s*'tool-fs',\s*ToolFs,\s*\{\s*readImage:true\s*\}\)/);
  assert.match(runnerSource, /read_image:'Read'/);
});
