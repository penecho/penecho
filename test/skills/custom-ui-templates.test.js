"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const UI_TEMPLATES_MOD = require("../../modules/design/ui-templates.js");
const SLIDE_TEMPLATES_MOD = require("../../modules/design/slide-templates-catalog.js");
const F = require("../../modules/projects/format.js");
const TemplateMatch = require("../../modules/design/template-match.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const ROOT = path.resolve(__dirname, "../..");

function mkTmpDir(prefix) {
  const base = path.join(ROOT, ".tmp-test-run");
  fs.mkdirSync(base, { recursive:true });
  return fs.mkdtempSync(path.join(base, `${prefix}-`));
}

const SAMPLE_HTML = `<!doctype html>
<html lang="en" data-penecho-prototype data-palette="studio-blue">
<head>
<meta charset="utf-8">
<title>Acme Brand System</title>
<style>
:root, html[data-palette="studio-blue"] {
  --bg: #F7F9FC;
  --surface: #FFFFFF;
  --ink: #0F172A;
  --accent: #2563EB;
}
html[data-palette="night-ink"] {
  --bg: #0D1117;
  --surface: #161B22;
  --ink: #E6EDF3;
  --accent: #58A6FF;
}
</style>
</head>
<body><main><h1>Acme Workspace</h1></main></body>
</html>`;

const TINY_PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("penecho-design is removed from default UI templates across catalog, make.js, template-match, and assets", () => {
  assert.equal(UI_TEMPLATES_MOD.templateById("penecho-design"), null, "penecho-design removed from built-in UI_TEMPLATES");
  assert.equal(UI_TEMPLATES_MOD.UI_TEMPLATES.some(t => t.id === "penecho-design"), false);
  assert.equal(Object.hasOwn(UI_TEMPLATES_MOD.UI_TEMPLATE_SUBS, "penecho-design"), false);
  assert.doesNotMatch(UI_TEMPLATES_MOD.rulesText(), /`penecho-design`|### PenEcho Design/);

  assert.equal(Object.hasOwn(TemplateMatch.UI_ALIASES, "penecho-design"), false, "penecho-design aliases removed");
  assert.equal(
    TemplateMatch.suggestTemplates("ui", "Build a page in PenEcho Design style").some(p => p.id === "penecho-design"),
    false,
    "auto-matcher does not suggest penecho-design",
  );

  const makeJs = require("../helpers/source.js").source("apps/web/lines/make.js");
  assert.doesNotMatch(makeJs, /id:\s*['"]penecho-design['"]/, "make.js no longer includes penecho-design");

  assert.equal(fs.existsSync(path.join(ROOT, "public/lines/ui-templates/penecho-design.html")), false, "penecho-design.html removed");
  assert.equal(fs.existsSync(path.join(ROOT, "public/lines/ui-templates/penecho-design.jpg")), false, "penecho-design.jpg removed");
});

test("createUiTemplates persists custom templates, auto-detects palettes, discovers dropped HTML files, and enforces validation", () => {
  const dir = mkTmpDir("ui-tpl-store");
  try {
    const store = UI_TEMPLATES_MOD.createUiTemplates({ directory:dir });
    assert.equal(store.customList().length, 0);

    const created = store.create({
      label:"Acme Brand",
      usage:"Internal Ops · Billing · Approvals",
      summary:"Flat slate workspace with sharp hairlines and blue focus states.",
      tokens:"880px column, 1px hairline dividers, system sans 15px, one cobalt accent.",
      html:SAMPLE_HTML,
      thumbDataUrl:TINY_PNG_DATA_URL,
    });
    assert.equal(created.id, "acme-brand");
    assert.equal(created.custom, true);
    assert.equal(created.hasThumb, true);
    assert.deepEqual(created.palettes.map(p => p.id), ["studio-blue", "night-ink"]);
    assert.deepEqual(created.palettes[0].swatches, ["#F7F9FC", "#FFFFFF", "#0F172A", "#2563EB"]);

    const refPath = store.templateFile("acme-brand");
    assert.ok(refPath && fs.existsSync(refPath), "HTML saved on disk for agents");
    assert.equal(fs.readFileSync(refPath, "utf8"), SAMPLE_HTML);
    assert.ok(store.thumbFile("acme-brand") && fs.existsSync(store.thumbFile("acme-brand")), "thumbnail saved on disk");

    // Validation errors: built-in collision, duplicate, missing fields
    assert.throws(() => store.create({ id:"quiet-product", label:"Quiet Product Copy", html:"<html></html>" }), err => err.code === "ID_TAKEN" && err.status === 409);
    assert.throws(() => store.create({ id:"auto", label:"Auto", html:"<html></html>" }), err => err.code === "ID_TAKEN" && err.status === 409);
    assert.throws(() => store.create({ label:"Acme Brand", html:"<html></html>" }), err => err.code === "ID_TAKEN" && err.status === 409);
    assert.throws(() => store.create({ label:"", html:"<html></html>" }), err => err.code === "NO_LABEL");
    assert.throws(() => store.create({ label:"Empty HTML", html:"   " }), err => err.code === "NO_HTML");
    assert.throws(() => store.create({ label:"Bad Thumb", html:"<html></html>", thumbDataUrl:"data:text/html;base64,PGh0bWw+" }), err => err.code === "BAD_THUMB");

    // Reload from disk in a fresh instance + auto-discover a manually dropped HTML file
    const droppedPath = path.join(dir, "ui-templates", "house-style.html");
    fs.writeFileSync(droppedPath, "<!doctype html><html><head><title>House Style</title></head><body>Hi</body></html>", "utf8");

    const reloaded = UI_TEMPLATES_MOD.createUiTemplates({ directory:dir });
    assert.equal(reloaded.get("acme-brand")?.label, "Acme Brand");
    assert.equal(reloaded.get("acme-brand")?.hasThumb, true);
    assert.equal(reloaded.get("house-style")?.label, "House Style");
    assert.equal(reloaded.get("house-style")?.custom, true);
    assert.equal(reloaded.templateFile("house-style"), droppedPath);

    // Rules markdown includes custom template and its exact file path
    const rulesDir = path.join(dir, "proj-rules");
    reloaded.installRules(rulesDir);
    const md = fs.readFileSync(path.join(rulesDir, UI_TEMPLATES_MOD.RULES_NAME), "utf8");
    assert.match(md, /### Acme Brand \(`acme-brand`\)/);
    assert.ok(md.includes(refPath), "ui-templates.md links the custom template's on-disk HTML path");
    assert.match(md, /### House Style \(`house-style`\)/);

    // Update custom template & refuse modifying built-in
    const updated = reloaded.update("acme-brand", { label:"Acme Brand v2", usage:"Ops · Dashboards", removeThumb:true });
    assert.equal(updated.label, "Acme Brand v2");
    assert.equal(updated.hasThumb, false);
    assert.equal(reloaded.thumbFile("acme-brand"), "");
    assert.throws(() => reloaded.update("quiet-product", { label:"Hacked" }), err => err.status === 403);
    assert.throws(() => reloaded.remove("quiet-product"), err => err.status === 403);

    // Updating HTML re-extracts palettes (including PenEcho's --s1 / --ac tokens)
    const editedHtml = `<!doctype html><html data-palette="warm-oat"><head><style>
      html[data-palette="warm-oat"] { --bg: #F7F3EC; --s1: #FFFFFF; --ink: #1F1A17; --ac: #B4532A; }
      html[data-palette="deep-moss"] { --bg: #121413; --s1: #1A1D1B; --ink: #ECEAE4; --ac: #34A88E; }
    </style></head><body>Updated</body></html>`;
    const reExtracted = reloaded.update("acme-brand", { html:editedHtml });
    assert.deepEqual(reExtracted.palettes.map(p => p.id), ["warm-oat", "deep-moss"]);
    assert.deepEqual(reExtracted.palettes[0].swatches, ["#F7F3EC", "#FFFFFF", "#1F1A17", "#B4532A"]);
    assert.deepEqual(reExtracted.palettes[1].swatches, ["#121413", "#1A1D1B", "#ECEAE4", "#34A88E"]);

    // Remove custom template cleans up files
    assert.equal(reloaded.remove("acme-brand"), true);
    assert.equal(reloaded.get("acme-brand"), null);
    assert.equal(fs.existsSync(refPath), false);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("format.js and template-match.js resolve custom UI templates end-to-end", () => {
  const dir = mkTmpDir("ui-tpl-format");
  try {
    const store = UI_TEMPLATES_MOD.createUiTemplates({ directory:dir });
    store.create({
      label:"Nordic Ledger",
      usage:"Treasury · Accounting · Audit Trails",
      summary:"High-contrast tabular ledger layout for treasury audits and reconciliation.",
      html:SAMPLE_HTML,
    });

    const cleaned = F.cleanMake({ kind:"ui", sub:"nordic-ledger", color:"night-ink" }, { uiTemplates:store });
    assert.deepEqual(cleaned, { kind:"ui", sub:"nordic-ledger", color:"night-ink" });

    const line = F.makeLine({ kind:"ui", sub:"nordic-ledger", color:"night-ink" }, { uiTemplates:store });
    assert.equal(line, "> Make · UI Design · Nordic Ledger · Night Ink <!-- id:nordic-ledger -->");

    // Built-in templates keep the exact line format with no inline id comment
    const builtInLine = F.makeLine({ kind:"ui", sub:"quiet-product", color:"paper-teal" }, { uiTemplates:store });
    assert.equal(builtInLine, "> Make · UI Design · Quiet Product · Paper Teal");

    // Legacy lines without <!-- id:... --> remain backward-compatible
    const legacyParsed = F.makeOfBody("> Make · UI Design · Nordic Ledger · Night Ink", { uiTemplates:store });
    assert.equal(legacyParsed.sub, "nordic-ledger");
    assert.equal(legacyParsed.color, "night-ink");

    // Renaming a custom template (and even reusing the old label) never redirects existing Tasks
    store.update("nordic-ledger", { label:"Nordic Ledger Renamed" });
    store.create({ id:"nordic-impostor", label:"Nordic Ledger", html:SAMPLE_HTML });
    const afterRename = F.makeOfBody(line, { uiTemplates:store });
    assert.equal(afterRename.sub, "nordic-ledger", "stable id comment pins existing Task to original custom template");
    assert.equal(afterRename.subLabel, "Nordic Ledger Renamed");
    assert.equal(afterRename.pinnedId, true);
    store.remove("nordic-impostor");
    store.update("nordic-ledger", { label:"Nordic Ledger" });

    // Deleting a pinned custom template and creating a new one with its old label does NOT hijack the old Task
    const ephemeral = store.create({ id:"ephemeral-brand", label:"Ephemeral Brand", html:SAMPLE_HTML });
    const ephemeralLine = F.makeLine({ kind:"ui", sub:ephemeral.id }, { uiTemplates:store });
    store.remove("ephemeral-brand");
    store.create({ id:"replacement-brand", label:"Ephemeral Brand", html:SAMPLE_HTML });
    const parsedDeleted = F.makeOfBody(ephemeralLine);
    assert.equal(parsedDeleted.pinnedId, true);
    const cleanedDeleted = F.cleanMake(parsedDeleted, { uiTemplates:store });
    assert.equal(cleanedDeleted.sub, "auto", "deleted pinned template falls back to auto rather than hijacking a different template with the same label");
    store.remove("replacement-brand");

    // makeOfBody parses custom template both with store and without store (preserving custom label/slug)
    const parsedWithStore = F.makeOfBody(line, { uiTemplates:store });
    assert.equal(parsedWithStore.kind, "ui");
    assert.equal(parsedWithStore.sub, "nordic-ledger");
    assert.equal(parsedWithStore.subLabel, "Nordic Ledger");
    assert.equal(parsedWithStore.color, "night-ink");
    assert.equal(parsedWithStore.colorLabel, "Night Ink");

    const parsedStandalone = F.makeOfBody(line);
    assert.equal(parsedStandalone.kind, "ui");
    assert.equal(parsedStandalone.sub, "nordic-ledger");
    assert.equal(parsedStandalone.subLabel, "Nordic Ledger");
    assert.equal(parsedStandalone.color, "night-ink");

    const say = F.makeSay(
      parsedStandalone,
      path.join(dir, "files", "demo"),
      path.join(dir, ".penecho", "ppt-slides.md"),
      "",
      path.join(dir, ".penecho", "design-prototype.md"),
      path.join(dir, ".penecho", "ui-templates.md"),
      { uiTemplates:store },
    );
    assert.match(say, /"Nordic Ledger"/);
    assert.match(say, /id: "nordic-ledger"/);
    assert.match(say, /data-palette="night-ink"/);
    assert.ok(say.includes(store.templateFile("nordic-ledger")), "makeSay hands agent the exact custom HTML path");

    // Auto-matching suggests the custom template and refreshes when deleted
    const picks = TemplateMatch.suggestTemplates("ui", "Build a Nordic Ledger audit reconciliation screen", { uiTemplates:store });
    assert.equal(picks[0]?.id, "nordic-ledger");
    const hint = TemplateMatch.templateHintSentence("ui", "Build a Nordic Ledger audit screen", { uiTemplates:store });
    assert.ok(hint.includes(store.templateFile("nordic-ledger")));

    store.remove("nordic-ledger");
    const afterDelete = TemplateMatch.suggestTemplates("ui", "Build a Nordic Ledger audit screen", { uiTemplates:store });
    assert.equal(afterDelete.some(p => p.id === "nordic-ledger"), false);

    // Non-ASCII custom template names (e.g. Chinese) survive makeLine -> standalone makeOfBody -> cleanMake -> makeSay
    const zhTpl = store.create({
      label:"我的品牌风格",
      usage:"内部工具 · 控制台",
      html:SAMPLE_HTML,
    });
    assert.match(zhTpl.id, /^custom-[0-9a-f]+$/);
    const zhLine = F.makeLine({ kind:"ui", sub:zhTpl.id, color:"night-ink" }, { uiTemplates:store });
    assert.equal(zhLine, `> Make · UI Design · 我的品牌风格 · Night Ink <!-- id:${zhTpl.id} -->`);
    const zhParsedStandalone = F.makeOfBody(zhLine);
    assert.equal(zhParsedStandalone.kind, "ui");
    assert.notEqual(zhParsedStandalone.sub, "auto", "non-ASCII custom template must not fall back to auto");
    assert.equal(zhParsedStandalone.subLabel, "我的品牌风格");
    assert.equal(zhParsedStandalone.color, "night-ink");
    const zhCleaned = F.cleanMake(zhParsedStandalone, { uiTemplates:store });
    assert.deepEqual(zhCleaned, { kind:"ui", sub:zhTpl.id, color:"night-ink" });
    const zhSay = F.makeSay(
      zhParsedStandalone,
      path.join(dir, "files", "demo"),
      path.join(dir, ".penecho", "ppt-slides.md"),
      "",
      path.join(dir, ".penecho", "design-prototype.md"),
      path.join(dir, ".penecho", "ui-templates.md"),
      { uiTemplates:store },
    );
    assert.match(zhSay, /"我的品牌风格"/);
    assert.ok(zhSay.includes(store.templateFile(zhTpl.id)), "makeSay resolves on-disk path for non-ASCII custom template");
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

async function startHttpServer(lines) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const handled = await lines.handle(req, res, url);
    if (!handled && !res.headersSent) {
      res.writeHead(404, { "Content-Type":"application/json" });
      res.end(JSON.stringify({ error:"Not found" }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl:`http://127.0.0.1:${port}` };
}

test("HTTP /api/lines/ui-templates supports CRUD, sandboxed HTML preview, thumbnails, project rule sync, and disables cleanly on Cloud", async () => {
  const dir = mkTmpDir("ui-tpl-http");
  const docs = path.join(dir, "demo-project-docs");
  fs.mkdirSync(docs, { recursive:true });
  const readJson = (req, limit = 4 * 1024 * 1024) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error("Too large"), { status:413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      resolve(raw ? JSON.parse(raw) : {});
    });
    req.on("error", reject);
  });
  const send = (res, status, data, type = "application/json; charset=utf-8") => {
    res.writeHead(status, { "Content-Type":type });
    res.end(typeof data === "string" ? data : JSON.stringify(data));
  };

  const lines = createProjectLines({
    directory:path.join(dir, "state"),
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson,
    send,
    agents:{ available:() => [], check:() => ({ agents:[], problems:0 }), names:() => ({}) },
    computerRounds:0,
  });
  const proj = lines.service.store.create({ name:"Demo", docsPath:docs });
  const { server, baseUrl } = await startHttpServer(lines);
  try {
    const list0 = await fetch(`${baseUrl}/api/lines/ui-templates`).then(r => r.json());
    assert.equal(list0.canRun, true);
    assert.deepEqual(list0.templates, []);

    const createRes = await fetch(`${baseUrl}/api/lines/ui-templates`, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({
        label:"Brand Console",
        usage:"Internal Tools · Ops",
        summary:"Minimal ops console.",
        html:SAMPLE_HTML,
        thumbDataUrl:TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    assert.equal(created.template.id, "brand-console");
    assert.equal(created.templates.length, 1);

    // Project's .penecho/ui-templates.md is synced immediately
    const projRules = fs.readFileSync(path.join(proj.docsPath, ".penecho", "ui-templates.md"), "utf8");
    assert.match(projRules, /### Brand Console \(`brand-console`\)/);

    // Sandboxed HTML preview enforces strict CSP and injects palette bridge without altering stored HTML
    const previewRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console/preview?palette=night-ink`);
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get("content-type") || "", /^text\/html/);
    const csp = previewRes.headers.get("content-security-policy") || "";
    assert.match(csp, /sandbox allow-scripts/);
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    const previewHtml = await previewRes.text();
    assert.match(previewHtml, /Acme Workspace/);
    assert.match(previewHtml, /penecho-ui-palette/, "preview injects live palette bridge for data-palette HTML");
    // Raw GET detail keeps original HTML untouched
    const detailRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console`).then(r => r.json());
    assert.equal(detailRes.template.html, SAMPLE_HTML);

    // Thumbnail serves PNG
    const thumbRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console/thumb`);
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get("content-type"), "image/png");

    // PATCH updates metadata
    const patchRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console`, {
      method:"PATCH",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ label:"Brand Console Pro" }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.template.label, "Brand Console Pro");

    // A copy of a built-in page keeps its sample pictures, and may load nothing else
    assert.doesNotMatch(csp, /https?:|\/lines\//, "a page without sample pictures may load no address at all");
    const copied = SAMPLE_HTML.replace("<main>", "<main><img src=\"media/watch.webp\" alt=\"\"><script>const p = n => `media/dish-${n}.webp`;</script>");
    await fetch(`${baseUrl}/api/lines/ui-templates/brand-console`, { method:"PATCH", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ html:copied }) });
    const copyRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console/preview`);
    const pictures = /img-src ([^;]*);/.exec(copyRes.headers.get("content-security-policy") || "")?.[1];
    assert.equal(pictures, `${new URL(baseUrl).host}/lines/ui-templates/media/ data: blob:`);
    const copyHtml = await copyRes.text();
    assert.ok(copyHtml.includes('src="/lines/ui-templates/media/watch.webp"') && copyHtml.includes("`/lines/ui-templates/media/dish-${n}.webp`"));
    assert.equal((await fetch(`${baseUrl}/api/lines/ui-templates/brand-console`).then(r => r.json())).template.html, copied, "the saved copy keeps its own words");

    // DELETE removes it and refreshes project rules
    const delRes = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console`, { method:"DELETE" });
    assert.equal(delRes.status, 200);
    const deleted = await delRes.json();
    assert.equal(deleted.templates.length, 0);
    const projRulesAfter = fs.readFileSync(path.join(proj.docsPath, ".penecho", "ui-templates.md"), "utf8");
    assert.doesNotMatch(projRulesAfter, /`brand-console`/);

    const missingPreview = await fetch(`${baseUrl}/api/lines/ui-templates/brand-console/preview`);
    assert.equal(missingPreview.status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    lines.close?.();
    fs.rmSync(dir, { recursive:true, force:true });
  }

  // Cloud-only mode disables custom templates cleanly
  const cloudDir = mkTmpDir("ui-tpl-cloud");
  const cloudLines = createProjectLines({
    directory:path.join(cloudDir, "state"),
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson,
    send,
    agents:{ available:() => [], check:() => ({ agents:[], problems:0 }), names:() => ({}) },
    serviceOptions:{ cloudOnly:true },
    computerRounds:0,
  });
  const cloudSrv = await startHttpServer(cloudLines);
  try {
    const cloudList = await fetch(`${cloudSrv.baseUrl}/api/lines/ui-templates`).then(r => r.json());
    assert.equal(cloudList.canRun, false);
    assert.deepEqual(cloudList.templates, []);
    const cloudPost = await fetch(`${cloudSrv.baseUrl}/api/lines/ui-templates`, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ label:"Blocked", html:SAMPLE_HTML }),
    });
    assert.equal(cloudPost.status, 409);
  } finally {
    await new Promise(resolve => cloudSrv.server.close(resolve));
    cloudLines.close?.();
    fs.rmSync(cloudDir, { recursive:true, force:true });
  }
});

test("make.js UI supports adding, previewing, editing, and removing custom UI templates", async () => {
  const makeCode = require("../helpers/source.js").source("apps/web/lines/make.js");
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="qsRoot"><div class="qs-dock"><form class="composer" data-comp="quick-start" data-on="quick-start" data-preview="1"><div id="make-quick-start"></div><textarea class="cmp-input"></textarea></form><div id="qsAdd"></div></div></div><div id="lightbox" hidden></div></body></html>',
  );
  const calls = [], toasts = [], boxes = {};
  let serverTemplates = [];
  const ACT = {};
  const ICONS = {};
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url === "/ui-templates" && (!opts.method || opts.method === "GET")) {
      return { templates:serverTemplates, canRun:true };
    }
    if (url === "/ui-templates" && opts.method === "POST") {
      const tpl = {
        id:"acme-brand",
        label:opts.body.label,
        usage:opts.body.usage || "",
        summary:opts.body.summary || "",
        tokens:opts.body.tokens || "",
        defaultVp:opts.body.defaultVp || "desktop",
        palettes:opts.body.palettes || [{ id:"studio-blue", label:"Studio Blue", swatches:["#F7F9FC", "#FFFFFF", "#0F172A", "#2563EB"] }],
        custom:true,
        hasThumb:Boolean(opts.body.thumbDataUrl),
        updatedAt:Date.now(),
      };
      serverTemplates = [tpl];
      return { template:tpl, templates:serverTemplates };
    }
    if (url === "/ui-templates/acme-brand" && (!opts.method || opts.method === "GET")) {
      return { template:{ ...serverTemplates[0], html:SAMPLE_HTML }, canRun:true };
    }
    if (url === "/ui-templates/acme-brand" && opts.method === "PATCH") {
      const updated = { ...serverTemplates[0], label:opts.body.label, usage:opts.body.usage, updatedAt:Date.now() + 1 };
      serverTemplates = [updated];
      return { template:updated, templates:serverTemplates };
    }
    if (url === "/ui-templates/acme-brand" && opts.method === "DELETE") {
      serverTemplates = [];
      return { ok:true, templates:serverTemplates };
    }
    return { templates:serverTemplates, canRun:true };
  };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    encodeURIComponent, setTimeout, clearTimeout,
    addEventListener:() => {},
    ACT, ICONS,
    S:{ comp:boxes },
    HOSTED:false, EMBED:false,
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    comp:key => (boxes[key] ||= { text:"", files:[], refers:[], flags:{} }),
    syncComposer:() => {},
    closeMenu:() => {},
    closeLightbox:() => { const lb = document.getElementById("lightbox"); lb.hidden = true; lb.innerHTML = ""; lb.dispatchEvent(new window.Event("penecho-lightbox-closed")); },
    api,
    apiUrl:p => `/api/lines${p}`,
    toast:m => toasts.push(m),
    qsRefreshAddPanel:() => {},
    qsSetAddOpen:() => {},
    confirm:() => true,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(makeCode, context);

  const form = document.querySelector(".composer");
  const c = context.comp("quick-start");

  // Built-in catalog has no penecho-design
  const builtInIds = vm.runInContext("MAKES.ui.kinds.map(k => k.id)", context);
  assert.equal(builtInIds.includes("penecho-design"), false);

  // Quick Start UI tab renders "+ Add template" button
  const initialBody = context.qsAddCatBodyHTML(form, c, "ui");
  assert.match(initialBody, /data-act="ui-tpl-add"/, "Quick Start UI tab shows Add template button");

  // Open add modal, submit new template
  ACT["ui-tpl-add"](document.createElement("button"));
  const lb = document.getElementById("lightbox");
  assert.equal(lb.hidden, false, "Add template modal opens in #lightbox");
  const modalForm = lb.querySelector(".uit-editor-form");
  assert.ok(modalForm, "Editor form is rendered");
  modalForm.querySelector('[name="label"]').value = "Acme Brand";
  modalForm.querySelector('[name="usage"]').value = "Internal Tools · Ops";
  modalForm.querySelector('[name="html"]').value = SAMPLE_HTML;

  await context.submitUiTemplateForm(modalForm);
  assert.ok(calls.some(x => x.url === "/ui-templates" && x.method === "POST"), "POST /ui-templates was called");

  // Custom template now appears in MAKES.ui.kinds, Quick Start cards, and live preview gallery
  const idsAfter = vm.runInContext("MAKES.ui.kinds.map(k => k.id)", context);
  assert.equal(idsAfter.includes("acme-brand"), true, "custom template merged into MAKES.ui.kinds");

  const updatedBody = context.qsAddCatBodyHTML(form, c, "ui");
  assert.match(updatedBody, /data-card-sub="acme-brand"/);
  assert.match(updatedBody, /Acme Brand/);

  // Live preview gallery uses the custom preview endpoint for custom templates
  context.openUiTemplateGallery(form, "acme-brand", null);
  const iframe = lb.querySelector(".uit-frame");
  assert.ok(iframe, "Live preview iframe rendered");
  assert.match(iframe.getAttribute("src") || "", /^\/api\/lines\/ui-templates\/acme-brand\/preview/);
  assert.ok(lb.querySelector('[data-act="ui-tpl-edit"]'), "Custom template shows Edit action in gallery");
  assert.ok(lb.querySelector('[data-act="ui-tpl-delete"]'), "Custom template shows Delete action in gallery");

  // Edit custom template flow (GET detail -> PATCH)
  await ACT["ui-tpl-edit"](lb.querySelector('[data-act="ui-tpl-edit"]'));
  assert.ok(calls.some(x => x.url === "/ui-templates/acme-brand" && x.method === "GET"), "GET detail loaded for edit");
  const editForm = lb.querySelector(".uit-editor-form");
  assert.ok(editForm, "Edit modal form rendered");
  assert.equal(editForm.querySelector('[name="html"]').value, SAMPLE_HTML);
  editForm.querySelector('[name="label"]').value = "Acme Brand v2";
  await context.submitUiTemplateForm(editForm);
  assert.ok(calls.some(x => x.url === "/ui-templates/acme-brand" && x.method === "PATCH"), "PATCH /ui-templates/acme-brand called");
  assert.equal(vm.runInContext("MAKES.ui.kinds.find(k => k.id === 'acme-brand')?.label", context), "Acme Brand v2");

  // Delete removes it from MAKES.ui.kinds
  await ACT["ui-tpl-delete"](lb.querySelector('[data-act="ui-tpl-delete"]'));
  assert.ok(calls.some(x => x.url === "/ui-templates/acme-brand" && x.method === "DELETE"));
  const idsAfterDelete = vm.runInContext("MAKES.ui.kinds.map(k => k.id)", context);
  assert.equal(idsAfterDelete.includes("acme-brand"), false);

  // Historical/unloaded template label is preserved in makeWords()
  assert.equal(
    vm.runInContext("makeWords", context)({ kind:"ui", sub:"old-custom", subLabel:"Old Custom", color:"blue", colorLabel:"Blue" }),
    "UI Design · Old Custom · Blue",
  );

  // Line composer (non-Quick-Start) UI panel includes "+ Add" locally and hides it when hosted
  const lineForm = document.createElement("form");
  lineForm.className = "composer";
  lineForm.dataset.comp = "line-demo";
  lineForm.dataset.on = "line";
  document.body.appendChild(lineForm);
  const lineBox = context.comp("line-demo");
  lineBox.flags.make = { kind:"ui", sub:"auto" };
  const linePanelLocal = context.makePanelHTML(lineForm, lineBox);
  assert.match(linePanelLocal, /data-act="ui-tpl-add"/, "Line composer UI picker shows Add button locally");

  // Hosted mode hides "+ Add template" in both Quick Start and Line composer
  context.HOSTED = true;
  const hostedBody = context.qsAddCatBodyHTML(form, c, "ui");
  assert.doesNotMatch(hostedBody, /data-act="ui-tpl-add"/, "Hosted mode hides Add template button");
  const linePanelHosted = context.makePanelHTML(lineForm, lineBox);
  assert.doesNotMatch(linePanelHosted, /data-act="ui-tpl-add"/, "Hosted mode hides Add button in Line composer");
});

test("Work 3 defect fixes: disk collision guard, atomic update validation, reserved labels, and fetch error retry", async () => {
  const dir = mkTmpDir("ui-tpl-defects");
  try {
    const store = UI_TEMPLATES_MOD.createUiTemplates({ directory:dir });
    // Defect 1 [P0]: oversized unindexed HTML file on disk cannot be overwritten by create()
    fs.mkdirSync(store.directory, { recursive:true });
    const giantPath = path.join(store.directory, "huge-existing.html");
    const giantContent = "<!-- keep -->" + "x".repeat(2 * 1024 * 1024 + 64);
    fs.writeFileSync(giantPath, giantContent, "utf8");
    assert.equal(store.get("huge-existing"), null, "oversized file is not auto-indexed");
    assert.throws(
      () => store.create({ id:"huge-existing", label:"Huge Existing", html:"<!doctype html><html><body>overwrite</body></html>" }),
      err => err.code === "ID_TAKEN" && err.status === 409,
    );
    assert.equal(fs.readFileSync(giantPath, "utf8").startsWith("<!-- keep -->"), true, "existing disk file was not overwritten");

    // Defect 2 [P0]: invalid thumbnail on update() must not write HTML or mutate state
    store.create({ label:"Atomic Check", usage:"Initial", html:SAMPLE_HTML });
    assert.throws(
      () => store.update("atomic-check", {
        label:"Mutated Name",
        usage:"Mutated Usage",
        html:"<!doctype html><html><body>SHOULD NOT WRITE</body></html>",
        thumbDataUrl:"data:text/html;base64,PGh0bWw+",
      }),
      err => err.code === "BAD_THUMB" && err.status === 400,
    );
    assert.equal(store.get("atomic-check").label, "Atomic Check", "label not mutated after failed update");
    assert.equal(store.get("atomic-check").usage, "Initial", "usage not mutated after failed update");
    assert.equal(store.readHtml("atomic-check"), SAMPLE_HTML, "HTML on disk unchanged after failed update");

    // Defect 3 [P1]: reserve "AI picks" and "auto" labels (case-insensitive) on create() and update()
    assert.throws(() => store.create({ label:"AI picks", html:SAMPLE_HTML }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.create({ label:"ai PICKS", html:SAMPLE_HTML }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.create({ id:"not-auto", label:"Auto", html:SAMPLE_HTML }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.update("atomic-check", { label:"AI Picks" }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.update("atomic-check", { label:"AUTO" }), err => err.code === "NAME_RESERVED" && err.status === 400);
    assert.throws(() => store.create({ id:"new", label:"New", html:SAMPLE_HTML }), err => err.code === "ID_TAKEN" && err.status === 409);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }

  // Defect 5 [P2]: fetch error in loadCustomUiTemplates does not mark loaded=true, surfaces error, and retries cleanly
  const makeCode = require("../helpers/source.js").source("apps/web/lines/make.js");
  const { window, document } = parseHTML('<!doctype html><html><body><div id="qsRoot"><form class="composer" data-comp="qs" data-on="quick-start" data-preview="1"><textarea class="cmp-input"></textarea></form><div id="qsAdd"></div></div><div id="lightbox" hidden></div></body></html>');
  let failNext = true;
  let apiCalls = 0;
  const boxes = {};
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    encodeURIComponent, setTimeout, clearTimeout, addEventListener:() => {},
    ACT:{}, ICONS:{}, S:{ comp:boxes }, HOSTED:false, EMBED:false,
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(n = "") => `<svg data-ic="${n}"></svg>`,
    comp:k => (boxes[k] ||= { text:"", files:[], refers:[], flags:{} }),
    syncComposer:() => {}, closeMenu:() => {}, closeLightbox:() => {}, toast:() => {},
    qsRefreshAddPanel:() => {}, qsSetAddOpen:() => {},
    api:async url => {
      if (url === "/ui-templates") {
        apiCalls++;
        if (failNext) throw Object.assign(new Error("Temporary server error"), { status:500 });
        return { templates:[{ id:"recovered", label:"Recovered", usage:"Ops", palettes:[], custom:true, hasThumb:false, updatedAt:1 }], canRun:true };
      }
      return { templates:[], canRun:true };
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(makeCode, ctx);

  await ctx.loadCustomUiTemplates();
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.loaded", ctx), false, "network/500 error must NOT set loaded=true");
  assert.match(vm.runInContext("CUSTOM_UI_TPLS.error", ctx), /Temporary server error/);
  const errUi = ctx.qsAddCatBodyHTML(document.querySelector(".composer"), ctx.comp("qs"), "ui");
  assert.match(errUi, /Temporary server error/);
  assert.match(errUi, /data-act="tpl-retry"/);

  failNext = false;
  ctx.ACT["tpl-retry"]({ dataset:{ kind:"ui" } });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(apiCalls >= 2, true, "retry triggered a fresh GET /ui-templates");
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.loaded", ctx), true);
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.error", ctx), "");
  assert.equal(vm.runInContext("CUSTOM_UI_TPLS.list[0]?.id", ctx), "recovered");
});

function runInjectedSlideBridge(html, { search = "", cssDisplay } = {}) {
  const bridged = SLIDE_TEMPLATES_MOD.injectSlidePreviewBridge(html);
  const scripts = [...bridged.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  const bridgeScript = scripts.map(m => m[1]).find(s => s.includes("penecho-slide-go"));
  assert.ok(bridgeScript, "injectSlidePreviewBridge injected bridge script");
  const { window, document } = parseHTML(bridged);
  const listeners = new Map();
  const posted = [];
  window.parent = { postMessage:(msg, target) => posted.push({ msg, target }) };
  const addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  };
  const getComputedStyle = el => {
    const inline = el?.style?.display;
    if (inline) return { display:inline };
    return { display:cssDisplay(el) };
  };
  const sandbox = {
    window,
    document,
    URLSearchParams,
    location:{ search },
    innerWidth:1280,
    innerHeight:720,
    Number,
    Math,
    Boolean,
    String,
    addEventListener,
    getComputedStyle,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bridgeScript, sandbox);
  const sendMessage = data => {
    for (const fn of listeners.get("message") || []) fn({ data });
  };
  return { document, slides:[...document.querySelectorAll(".slide")], posted, sendMessage };
}

test("injectSlidePreviewBridge preserves flex/grid display, falls back to block when hidden by CSS, and toggles on + is-active", () => {
  const deckHtml = `<!doctype html><html><body>
    <section class="slide" data-slide-title="One"><h1>1</h1></section>
    <section class="slide" data-slide-title="Two"><h1>2</h1></section>
  </body></html>`;

  // 1. Custom .slide { display: flex } preserves flex and toggles both "on" and "is-active"
  const flexRun = runInjectedSlideBridge(deckHtml, { cssDisplay:() => "flex" });
  assert.equal(flexRun.slides[0].classList.contains("on"), true);
  assert.equal(flexRun.slides[0].classList.contains("is-active"), true);
  assert.equal(flexRun.slides[0].style.display, "", "active flex slide clears inline display instead of forcing block");
  assert.equal(flexRun.slides[1].classList.contains("on"), false);
  assert.equal(flexRun.slides[1].classList.contains("is-active"), false);
  assert.equal(flexRun.slides[1].style.display, "none");

  flexRun.sendMessage({ type:"penecho-slide-go", slide:2 });
  assert.equal(flexRun.slides[0].classList.contains("on"), false);
  assert.equal(flexRun.slides[0].classList.contains("is-active"), false);
  assert.equal(flexRun.slides[0].style.display, "none");
  assert.equal(flexRun.slides[1].classList.contains("on"), true);
  assert.equal(flexRun.slides[1].classList.contains("is-active"), true);
  assert.equal(flexRun.slides[1].style.display, "");

  flexRun.sendMessage({ type:"penecho-slide-step", delta:-1 });
  assert.equal(flexRun.slides[0].style.display, "", "returning to slide 1 keeps flex instead of forcing block");
  assert.equal(flexRun.slides[0].classList.contains("is-active"), true);

  // 2. Custom .slide { display: grid } and .slide { display:none } .slide.is-active { display:grid }
  const gridRun = runInjectedSlideBridge(deckHtml, { cssDisplay:() => "grid" });
  assert.equal(gridRun.slides[0].style.display, "", "active grid slide preserves grid layout");
  assert.equal(gridRun.slides[1].style.display, "none");

  const activeRuleRun = runInjectedSlideBridge(deckHtml, {
    cssDisplay:el => (el.classList.contains("is-active") ? "grid" : "none"),
  });
  assert.equal(activeRuleRun.slides[0].classList.contains("is-active"), true);
  assert.equal(activeRuleRun.slides[0].style.display, "", "classList.toggle happens before getComputedStyle check so .slide.is-active grid is kept");
  assert.equal(activeRuleRun.slides[1].style.display, "none");

  // 3. Default hidden .slide { display: none } without active rule falls back to display: block
  const hiddenRun = runInjectedSlideBridge(deckHtml, { cssDisplay:() => "none" });
  assert.equal(hiddenRun.slides[0].classList.contains("on"), true);
  assert.equal(hiddenRun.slides[0].classList.contains("is-active"), true);
  assert.equal(hiddenRun.slides[0].style.display, "block", "falls back to block when CSS hides .slide by default");
  assert.equal(hiddenRun.slides[1].style.display, "none");

  hiddenRun.sendMessage({ type:"penecho-slide-go", slide:2 });
  assert.equal(hiddenRun.slides[0].style.display, "none");
  assert.equal(hiddenRun.slides[0].classList.contains("on"), false);
  assert.equal(hiddenRun.slides[0].classList.contains("is-active"), false);
  assert.equal(hiddenRun.slides[1].style.display, "block");
  assert.equal(hiddenRun.slides[1].classList.contains("on"), true);
  assert.equal(hiddenRun.slides[1].classList.contains("is-active"), true);
});

test("dropped .html files in createUiTemplates and createSlideTemplates fall back safely on reserved or colliding labels", () => {
  const dir = mkTmpDir("tpl-drop-labels");
  try {
    const uiStore = UI_TEMPLATES_MOD.createUiTemplates({ directory:path.join(dir, "ui") });
    uiStore.create({ id:"existing-brand", label:"Custom Brand", html:SAMPLE_HTML });
    const longLabel = "Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India";
    const longSlug = "alpha-bravo-charlie-delta-echo-foxtrot-golf-hotel-india";
    uiStore.create({ id:"long-existing", label:longLabel, html:SAMPLE_HTML });

    fs.mkdirSync(uiStore.directory, { recursive:true });
    const writeDrop = (storeDir, slug, title) => {
      fs.writeFileSync(
        path.join(storeDir, `${slug}.html`),
        `<!doctype html><html><head><title>${title}</title></head><body><section class="slide"><h1>Hi</h1></section></body></html>`,
        "utf8",
      );
    };
    writeDrop(uiStore.directory, "sneaky-ai", "AI picks");
    writeDrop(uiStore.directory, "ai-picks", "AI picks");
    writeDrop(uiStore.directory, "auto-title", "  AUTO  ");
    writeDrop(uiStore.directory, "my-quiet", "quiet product");
    writeDrop(uiStore.directory, "custom-brand", "Custom Brand");
    writeDrop(uiStore.directory, "drop-dup-1", "Shared Drop");
    writeDrop(uiStore.directory, "drop-dup-2", "shared drop");
    writeDrop(uiStore.directory, longSlug, "AI picks");

    const uiReloaded = UI_TEMPLATES_MOD.createUiTemplates({ directory:path.join(dir, "ui") });
    assert.equal(uiReloaded.get("sneaky-ai")?.label, "Sneaky Ai");
    assert.equal(uiReloaded.get("ai-picks")?.label, "Ai Picks (ai-picks)");
    assert.equal(uiReloaded.get("auto-title")?.label, "Auto Title");
    assert.equal(uiReloaded.get("my-quiet")?.label, "My Quiet");
    assert.equal(uiReloaded.get("custom-brand")?.label, "Custom Brand (custom-brand)");
    assert.equal(uiReloaded.get("drop-dup-1")?.label, "Shared Drop");
    assert.equal(uiReloaded.get("drop-dup-2")?.label, "Drop Dup 2");

    const longDropLabel = uiReloaded.get(longSlug)?.label || "";
    assert.ok(longDropLabel.length > 0 && longDropLabel.length <= 60, "clipped fallback label stays within 60 chars");
    assert.notEqual(longDropLabel.toLowerCase(), longLabel.toLowerCase(), "clipped fallback label does not collide with existing long label");
    assert.match(longDropLabel, /\(/, "clipped fallback includes disambiguating id suffix");

    assert.equal(uiReloaded.byLabel("AI picks"), null, "dropped file never shadows AI picks in byLabel()");
    assert.equal(uiReloaded.byLabel("auto"), null, "dropped file never shadows auto in byLabel()");
    assert.equal(uiReloaded.byLabel("Quiet Product")?.id, "quiet-product");
    assert.equal(uiReloaded.byLabel("Custom Brand")?.id, "existing-brand");
    const uiSubs = uiReloaded.subsMap();
    assert.equal(uiSubs.auto, "AI picks");
    assert.equal(Object.values(uiSubs).filter(v => v.toLowerCase() === "ai picks").length, 1);
    assert.equal(new Set(Object.values(uiSubs).map(v => v.toLowerCase())).size, Object.keys(uiSubs).length, "every subsMap UI label is unique");

    // Symmetric behavior in createSlideTemplates
    const slideStore = SLIDE_TEMPLATES_MOD.createSlideTemplates({ directory:path.join(dir, "slides") });
    slideStore.create({ id:"existing-deck", label:"Executive Custom", html:"<!doctype html><html><body><section class='slide'><h1>A</h1></section></body></html>" });
    fs.mkdirSync(slideStore.directory, { recursive:true });
    writeDrop(slideStore.directory, "sneaky-slide-ai", "AI picks");
    writeDrop(slideStore.directory, "ai-picks", "AI picks");
    writeDrop(slideStore.directory, "my-swiss", "swiss editorial");
    writeDrop(slideStore.directory, "executive-custom", "executive custom");

    const slideReloaded = SLIDE_TEMPLATES_MOD.createSlideTemplates({ directory:path.join(dir, "slides") });
    assert.equal(slideReloaded.get("sneaky-slide-ai")?.label, "Sneaky Slide Ai");
    assert.equal(slideReloaded.get("ai-picks")?.label, "Ai Picks (ai-picks)");
    assert.equal(slideReloaded.get("my-swiss")?.label, "My Swiss");
    assert.equal(slideReloaded.get("executive-custom")?.label, "Executive Custom (executive-custom)");
    assert.equal(slideReloaded.byLabel("AI picks"), null, "dropped slide file never shadows AI picks in byLabel()");
    assert.equal(slideReloaded.byLabel("Swiss Editorial")?.id, "swiss-editorial");
    assert.equal(slideReloaded.byLabel("Executive Custom")?.id, "existing-deck");
    const slideSubs = slideReloaded.subsMap();
    assert.equal(slideSubs.auto, "AI picks");
    assert.equal(Object.values(slideSubs).filter(v => v.toLowerCase() === "ai picks").length, 1);
    assert.equal(new Set(Object.values(slideSubs).map(v => v.toLowerCase())).size, Object.keys(slideSubs).length, "every subsMap slide label is unique");
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});
