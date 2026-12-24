"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");
const read = (file) => require("../helpers/source.js").source(file);

test("Canvas, Lines, and Viewer root containers disable rubber-band overscroll and scroll-chaining", () => {
  const styleCss = read("apps/web/canvas/styles/style.css");
  assert.match(styleCss, /html\s*\{[^}]*overscroll-behavior:\s*none;/);
  assert.match(styleCss, /body\s*\{[^}]*overscroll-behavior:\s*none;/);
  assert.match(styleCss, /html:has\(> body\[data-theme="studio"\]\),\s*html:has\(> body\.is-fullscreen\)\s*\{\s*height:\s*100%;\s*overflow:\s*hidden;\s*overscroll-behavior:\s*none;\s*\}/);
  assert.match(styleCss, /body\[data-theme="studio"\],\s*body\.is-fullscreen\s*\{\s*height:\s*100%;\s*overflow:\s*hidden;\s*overscroll-behavior:\s*none;\s*\}/);

  const linesCss = read("apps/web/lines/lines.css");
  assert.match(linesCss, /html,\s*body\s*\{[^}]*overflow:\s*hidden;\s*overscroll-behavior:\s*none;/);
  assert.match(linesCss, /#view\s*\{[^}]*overscroll-behavior:\s*contain;/);

  const lineCss = read("apps/web/lines/line.css");
  assert.match(lineCss, /\.lp-main\s*\{[^}]*overscroll-behavior:\s*contain;/);

  const viewerCss = read("apps/web/canvas/styles/viewer.css");
  assert.match(viewerCss, /html\.viewer-mode,\s*html\.viewer-mode body\s*\{[^}]*overscroll-behavior:\s*none;/);
});

test("Tablet coarse-pointer bottom controls clear the bottom system gesture / safe-area zone", () => {
  const studioShellCss = read("apps/web/canvas/styles/studio-shell.css");
  assert.match(studioShellCss, /--pe-shell-bottom-buffer:\s*env\(safe-area-inset-bottom,\s*0px\);/);
  assert.match(studioShellCss, /--pe-shell-dock-bottom:\s*calc\(16px \+ var\(--pe-shell-bottom-buffer\)\);/);
  assert.match(studioShellCss, /@media \(pointer: coarse\)\s*\{[\s\S]*?--pe-shell-bottom-buffer:\s*max\(12px,\s*env\(safe-area-inset-bottom,\s*0px\)\);/);
  assert.match(studioShellCss, /#viewport > #canvasZoomControls\s*\{[^}]*bottom:\s*var\(--pe-shell-dock-bottom,\s*16px\);/);
  assert.match(studioShellCss, /\.page-hint-slot\s*\{[^}]*bottom:\s*var\(--pe-shell-dock-bottom,\s*16px\);/);

  const linesCss = read("apps/web/lines/lines.css");
  assert.match(linesCss, /@media \(pointer: coarse\)\s*\{\s*\.dock-wrap\s*\{\s*bottom:\s*max\(24px,\s*calc\(12px \+ env\(safe-area-inset-bottom,\s*0px\)\)\);\s*\}\s*\}/);

  const lineCss = read("apps/web/lines/line.css");
  assert.match(lineCss, /@media \(pointer: coarse\)\s*\{\s*\.lp-dock\s*\{\s*bottom:\s*max\(24px,\s*calc\(12px \+ env\(safe-area-inset-bottom,\s*0px\)\)\);\s*\}\s*\}/);
});

test("Canvas guards WebKit touchmove on navigation surfaces and supports cross-browser + iframe fullscreen", () => {
  const uiBootstrap = read("apps/web/canvas/app/ui-bootstrap.js");
  assert.match(uiBootstrap, /view\.addEventListener\("touchmove",\s*event => \{\s*if \(canvasNavigationSurface\(event\.target\)\) event\.preventDefault\(\);\s*\},\s*\{\s*passive:false\s*\}\);/);
  assert.match(uiBootstrap, /if \(currentFullscreenElement\(\)\) await exitDocumentFullscreen\(\);/);
  assert.match(uiBootstrap, /else await enterDocumentFullscreen\(\);/);
  assert.match(uiBootstrap, /document\.addEventListener\("webkitfullscreenchange",\s*handleFullscreenChange\);/);

  const coreJs = read("apps/web/canvas/app/core.js");
  assert.match(coreJs, /document\.fullscreenElement \|\| document\.webkitFullscreenElement \|\| null/);
  assert.match(coreJs, /root\.requestFullscreen\(\{\s*navigationUI:\s*"hide"\s*\}\)/);
  assert.match(coreJs, /root\.webkitRequestFullscreen/);
  assert.match(coreJs, /document\.webkitExitFullscreen/);

  const canvasShell = read("apps/web/lines/canvas-shell.js");
  assert.match(canvasShell, /frame\.setAttribute\('allow',\s*'clipboard-read; clipboard-write; fullscreen'\);/);
  assert.match(canvasShell, /frame\.allowFullscreen = true;/);
});

test("Web pages expose standalone PWA manifest and iPadOS web-app metadata", () => {
  const manifestRaw = read("public/manifest.webmanifest");
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./projects.html");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(ROOT, "public", icon.src)), `missing manifest icon public/${icon.src}`);
  }

  for (const htmlFile of ["public/index.html", "public/projects.html", "public/access.html"]) {
    const html = read(htmlFile);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/, htmlFile);
    assert.match(html, /<meta name="mobile-web-app-capable" content="yes">/, htmlFile);
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/, htmlFile);
    assert.match(html, /<link rel="apple-touch-icon" href="penecho-mark\.png">/, htmlFile);
  }

  const serverMain = read("apps/server/main.js");
  assert.match(serverMain, /"\.webmanifest":"application\/manifest\+json; charset=utf-8"/);
});
