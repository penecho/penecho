"use strict";

const fs = require("node:fs");
const path = require("node:path");

function replaceOnce(source, text, replacement) {
  const first = source.indexOf(text);
  if (first < 0 || source.indexOf(text, first + text.length) >= 0) {
    throw new Error(`The iPad Canvas adaptation needs updating near ${text.slice(0, 110)}`);
  }
  return source.slice(0, first) + replacement + source.slice(first + text.length);
}

function adaptEditor(source) {
  const replacements = [
    ['if (runtime !== "cloud" && runtime !== "viewer") {\n      if (url.hostname', 'if (runtime !== "ipad" && runtime !== "cloud" && runtime !== "viewer") {\n      if (url.hostname'],
    ['if (runtime === "cloud" || runtime === "viewer") url.searchParams.set("remote-canvas", "1");',
      'if (["ipad", "cloud", "viewer"].includes(runtime)) url.searchParams.set("remote-canvas", "1");'],
    ['widget.hostOrigin = new URL(frame.src).origin;', 'widget.hostOrigin = new URL(frame.src).origin === "null" ? location.origin : new URL(frame.src).origin;'],
    ['let projectLinesTarget = (() => {', 'let projectLinesTarget = (() => {\n    if (window.PenEchoIPadCanvas) return { ...window.PenEchoIPadCanvas.target };'],
    ['function projectLinesDestination() {', 'function projectLinesDestination() {\n    if (window.PenEchoIPadCanvas) return window.PenEchoIPadCanvas.back;'],
    ['const projectLinesHost = window.PenEchoHostedProjectCanvas;', 'const projectLinesHost = window.PenEchoHostedProjectCanvas || (window.PenEchoIPadCanvas?.account ? { account:window.PenEchoIPadCanvas.account, fetch:(...args) => fetch(...args), address:value => value } : null);'],
    ['const projectLinesLocal = () => Boolean(projectLinesHost)', 'const projectLinesLocal = () => Boolean(window.PenEchoIPadCanvas || projectLinesHost)'],
    ['function projectLinesBindRail() {', 'function projectLinesBindRail() {\n    if (window.PenEchoIPadCanvas) return false;'],
    ['function projectLinesBindPanel() {', 'function projectLinesBindPanel() {\n    if (window.PenEchoIPadCanvas) return;'],
    ['function projectLinesAutosave() {', 'function projectLinesAutosave() {\n    if (window.PenEchoIPadCanvas && performance.now() < (projectLinesRun.retryAt || 0)) return;'],
    ['if (behind.file || picture) projectLinesSave({ picture, quiet:true }).catch(() => {});',
      'if (behind.file || picture) projectLinesSave({ picture, quiet:true }).catch(() => {\n      if (window.PenEchoIPadCanvas && projectLinesRun.failed) projectLinesRun.retryAt = performance.now() + 10000;\n    });'],
    ['window.projectLinesOpenSettings = (page = "canvas") => {',
      'window.projectLinesOpenSettings = (page = "canvas") => {\n      if (window.PenEchoIPadCanvas) return false;'],
    ['function saveCurrentCanvasFromUser() {',
      'function saveCurrentCanvasFromUser() {\n    if (window.PenEchoIPadCanvas && projectLinesRun.ready && projectLinesInFront()) {\n      return projectLinesCanSave() ? projectLinesSave() : Promise.resolve(false);\n    }'],
    ['function canvasGuestSignIn({ signup = false } = {}) {',
      'function canvasGuestSignIn({ signup = false } = {}) {\n    if (window.PenEchoIPadCanvas) return window.PenEchoIPadCanvas.signIn();'],
    ['if (projectsPage && projectLinesLocal()) {', 'if (projectsPage && projectLinesLocal() && !window.PenEchoIPadCanvas) {'],
    ['if (projectLinesTarget) {\n      document.body.classList.add("project-lines-canvas");',
      'if (projectLinesTarget && !window.PenEchoIPadCanvas) {\n      document.body.classList.add("project-lines-canvas");'],
    ['if (window.PENECHO_CONFIG?.runtime !== "viewer"\n    && !(projectLinesTarget', 'if (!window.PenEchoIPadCanvas && window.PENECHO_CONFIG?.runtime !== "viewer"\n    && !(projectLinesTarget'],
    ['await projectLinesFlushAndDeactivate({ showCover:true });\n    location.assign(projectLinesAddress(destination));',
      'const mobile = window.PenEchoIPadCanvas;\n    const pending = await projectLinesFlushAndDeactivate({ showCover:!mobile });\n    if (mobile && pending) sessionStorage.setItem("penecho.mobile.canvasNotice", pending);\n    location.assign(projectLinesAddress(destination));'],
    ['await projectLinesFlushAndDeactivate({ showCover: false });\n        history.go(step);',
      'if (window.PenEchoIPadCanvas && step < 0) return projectLinesLeave(window.PenEchoIPadCanvas.back);\n        await projectLinesFlushAndDeactivate({ showCover: false });\n        history.go(step);'],
    ['const created = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases`, { title:"" });',
      'const created = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases`, { title:"" });\n          if (window.PenEchoIPadCanvas) return projectLinesLeave(await window.PenEchoIPadCanvas.newCanvas(created));'],
    ['await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/rename`, {\n          path: target.source,\n          title: clean,\n        });',
      'const renamed = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(target.project)}/canvases/rename`, {\n          path: target.source,\n          title: clean,\n        });\n        if (window.PenEchoIPadCanvas && target === projectLinesTarget && renamed.sha) {\n          projectLinesRun.sha = renamed.sha;\n          projectLinesRun.base = renamed.base;\n        }'],
    ['if (canvasGuest()) document.documentElement.dataset.penechoGuestAi = "true";',
      'if (canvasGuest() && !window.PenEchoIPadCanvas) document.documentElement.dataset.penechoGuestAi = "true";'],
    ['signIn.addEventListener("click", () => void window.PenEchoBrowserDraft?.signIn());',
      'signIn.addEventListener("click", () => void (window.PenEchoIPadCanvas || window.PenEchoBrowserDraft)?.signIn());'],
    ['requestOptions = requestOptions || {};\n    if (canvasGuestAiRestricted()) {',
      'requestOptions = requestOptions || {};\n    if (window.PenEchoIPadCanvas && navigator.onLine === false) {\n      if (action !== "auto") setStatus(state.language === "zh" ? "连接网络后使用画布 AI。" : "Connect to the internet to use Canvas AI.");\n      if (requestOptions.fromSidePanel) window.dispatchEvent(new CustomEvent("penecho:ipad-ai-done", { detail:{ ok:false, code:"offline", error:"Connect to the internet to use Canvas AI." } }));\n      return false;\n    }\n    if (canvasGuestAiRestricted()) {\n      if (requestOptions.fromSidePanel) window.dispatchEvent(new CustomEvent("penecho:ipad-ai-done", { detail:{ ok:false, code:"guest_limit", error:"Free AI on this iPad is used for now. Sign in to continue." } }));'],
    ['      setStatusKey("canvasAgentChooseConnection");\n      return false;',
      '      setStatusKey("canvasAgentChooseConnection");\n      if (requestOptions.fromSidePanel) window.dispatchEvent(new CustomEvent("penecho:ipad-ai-done", { detail:{ ok:false, code:"connection_required", error:"Choose a PenEcho model in AI settings." } }));\n      return false;'],
    ['        else setStatusKey("aiNoVisibleResponse");\n      }\n    } catch (e) {',
      '        else setStatusKey("aiNoVisibleResponse");\n      }\n      if (window.PenEchoIPadCanvas) window.dispatchEvent(new CustomEvent("penecho:ipad-ai-done", { detail:{ ok:true, fromSidePanel:Boolean(requestOptions.fromSidePanel), message:data.message || "", commands:commands.map(c => ({ tool:c.tool, text:c.text || c.latex || c.title || "" })) } }));\n    } catch (e) {\n      if (window.PenEchoIPadCanvas && !run.superseded && state.activeAI === run) window.dispatchEvent(new CustomEvent("penecho:ipad-ai-done", { detail:{ ok:false, fromSidePanel:Boolean(requestOptions.fromSidePanel), code:e?.code || "", error:e?.message || "Canvas AI could not finish." } }));'],
    ['window.PenEchoCanvasExport = Object.freeze({ pdf:exportCanvasPdf });',
      'window.PenEchoCanvasExport = Object.freeze({ pdf:exportCanvasPdf });\n  window.PenEchoIPadCanvasBridge = Object.freeze({\n    save: () => (projectLinesCanSave() ? projectLinesSave({ picture:true, quiet:false }) : Promise.resolve(false)),\n    pull: () => projectLinesPull({ immediate:true }),\n    leave: dest => projectLinesLeave(dest),\n    getTitle: () => document.querySelector("#canvasDocumentNameLabel")?.textContent?.trim() || state.currentSnapshotName || "",\n    askCanvas: question => requestAI("continue", null, { question, captureCurrentViewport:true, oneShotInput:true, fromSidePanel:true }),\n    isBusy: () => Boolean(state.activeAI),\n  });'],
    // The iPad tool rail is on the left: the Shapes and tools bar opens to the right of its button.
    ['        x = toolbarRect.left - viewRect.left + toolbarRect.width / 2 - w / 2;\n        y = toolbarRect.top - viewRect.top - h - 12;',
      '        x = window.PenEchoIPadCanvas ? toolbarRect.right - viewRect.left + 10 : toolbarRect.left - viewRect.left + toolbarRect.width / 2 - w / 2;\n        y = window.PenEchoIPadCanvas ? toolbarRect.top - viewRect.top + toolbarRect.height / 2 - h / 2 : toolbarRect.top - viewRect.top - h - 12;'],
    // Stop the Canvas from handling Lock's pointerdown while allowing WebKit to send the tap's click.
    ['canvasNavigationLock.addEventListener("pointerdown", (event) => {\n    event.preventDefault();\n    event.stopPropagation();',
      'canvasNavigationLock.addEventListener("pointerdown", (event) => {\n    event.stopPropagation();'],
    // Keyboard shortcut and MCP tips mean nothing on a touch iPad.
    ['      else if (hintKey) showCanvasHint(hintKey);',
      '      else if (hintKey) showCanvasHint(window.PenEchoIPadCanvas ? hintKey.filter(key => typeof key === "string" && !["canvasHintMcp", "canvasHintHandAlt"].includes(key)) : hintKey);'],
    ['if (options.download && typeof slideWidget === "function" && slideWidget(widget)) items.push({',
      'if (!window.PenEchoIPadCanvas && options.download && typeof slideWidget === "function" && slideWidget(widget)) items.push({'],
    ['const generation = ++hostedSettings.generation, cloud = window.PENECHO_CONFIG?.runtime === "cloud";',
      'const generation = ++hostedSettings.generation, cloud = ["cloud", "ipad"].includes(window.PENECHO_CONFIG?.runtime);'],
    ['return cloud && hosted && config.guestCanvas === true', 'return (cloud || config.runtime === "ipad") && hosted && config.guestCanvas === true'],
    ['storeAiConnectionSelection(`hosted:${hostedSettings.models[0].id}`);',
      'storeAiConnectionSelection(`hosted:${(window.PenEchoIPadCanvas && hostedSettings.models.find(model => model.canvasDefault) || hostedSettings.models[0]).id}`);'],
    ['selectSettingsPage("connections");\n    openSettings();\n    return true;',
      'selectSettingsPage(window.PenEchoIPadCanvas ? "canvas" : "connections");\n    openSettings();\n    return true;'],
    ['if (window.PENECHO_CONFIG?.runtime === "viewer" || window.PENECHO_CONFIG?.guestCanvas || settings.configurationMode) return false;',
      'if (window.PENECHO_CONFIG?.runtime === "viewer" || (!window.PenEchoIPadCanvas && window.PENECHO_CONFIG?.guestCanvas) || settings.configurationMode) return false;'],
    ['async function addImageFile(file) {', 'async function addImageFile(file, below = null) {'],
    ['...importedImagePlacement(prepared.naturalW, prepared.naturalH),', '...importedImagePlacement(prepared.naturalW, prepared.naturalH),\n        ...(below ? { x:below.x, y:below.y + below.h + 16 } : {}),'],
    ['setStatusKey("imageAdded");\n    } catch', 'setStatusKey("imageAdded");\n      return item;\n    } catch'],
    ['if (file) void addImageFile(file);\n    else imagePickerInput.value = "";',
      `if (file && window.PenEchoIPadCanvas && (file.type === "application/pdf" || /\\.pdf$/i.test(file.name))) {
      const identity = canvasIdentityGeneration();
      let last = null;
      setStatusKey("imageLoading");
      void window.PenEchoIPadCanvas.importPDF(file, MAX_VISIBLE_IMAGES - state.images.length, async image => {
        if (identity !== canvasIdentityGeneration()) throw new Error("The Canvas changed during PDF import.");
        last = await addImageFile(image, last);
        if (!last) throw new Error("A PDF page could not be placed on this Canvas.");
      }).catch(error => setStatus(error.message)).finally(() => { imagePickerInput.value = ""; });
    } else if (file) void addImageFile(file);
    else imagePickerInput.value = "";`],
  ];
  // The mobile copy deliberately keeps the desktop bundle's source intact.
  for (const [before, after] of replacements) if (before !== after) source = replaceOnce(source, before, after);
  source = source.replaceAll(
    "setInterval(projectLinesPull, projectLinesHost ? 15000 : PROJECT_LINES_PULL_MS);",
    'if (!window.PenEchoIPadCanvas || window.PenEchoIPadCanvas.kind === "project") setInterval(projectLinesPull, projectLinesHost ? 15000 : PROJECT_LINES_PULL_MS);',
  );
  source = source.replaceAll("widget.hostOrigin || location.origin);", '((widget.hostOrigin || location.origin) === "null" ? "*" : widget.hostOrigin || location.origin));');
  return source;
}

// What the iPad changes in the editor's other files, by the place of the file it changes.
const IPAD_CHANGES = {
  "app.js":adaptEditor,
  // iPad uses one zoom island, including Fit and Lock, at every window width.
  "apps/web/canvas/kit/studio-shell.js":source => replaceOnce(source,
    'if (document.body.dataset.theme === "studio" && matchMedia("(min-width: 701px)").matches) {\n      if (fitButton.parentElement',
    'if (document.body.dataset.theme === "studio") {\n      if (fitButton.parentElement'),
  "apps/web/canvas/kit/viewer-fetch.js":source => replaceOnce(source, 'url.origin === location.origin &&', 'url.protocol === location.protocol && url.host === location.host &&'),
  "apps/web/canvas/kit/cloud-connect.js":source => replaceOnce(source, "async function beginCloudSignIn(render) {",
    "async function beginCloudSignIn(render) {\n      if (window.PenEchoIPadCanvas) return window.PenEchoIPadCanvas.signIn();"),
  "apps/web/widget-host/widget-host.js":source => source.replaceAll(", parentOrigin)", ', parentOrigin === "null" ? "*" : parentOrigin)')
    .replaceAll(",parentOrigin)", ',parentOrigin === "null" ? "*" : parentOrigin)')
    .replaceAll(",parentOrigin,[", ',parentOrigin === "null" ? "*" : parentOrigin,['),
};

async function buildCanvas({ webDir:web, repoRoot:root }) {
  const pages = require("../../../tooling/build/web.cjs");
  if (await pages.main(["--release"])) throw new Error("The page files could not be built.");
  const publicDir = path.join(root, "public");
  const canvas = path.join(web, "canvas"), runtime = path.join(web, "canvas-runtime");
  for (const destination of [canvas, runtime]) fs.rmSync(destination, { recursive:true, force:true });
  fs.cpSync(publicDir, canvas, { recursive:true });
  fs.rmSync(path.join(canvas, "build", "built.json"), { force:true });
  // The Canvas and the frame of its Widgets again, with the iPad's changes. Unrelated work in this checkout comes along: it is what ships.
  for (const name of ["app.js", "canvas-more.js", "widget-host.js"]) {
    fs.writeFileSync(path.join(canvas, "build", name), (await pages.build(name, { adapt:IPAD_CHANGES })).code);
  }
  fs.cpSync(__dirname, runtime, { recursive:true, filter:file => file !== __filename });
  for (const [from, to] of [["sha256.min.js", "sha256.min.js"], ["LICENSE", "fast-sha256-LICENSE"]]) {
    fs.copyFileSync(path.join(root, "node_modules", "fast-sha256", from), path.join(runtime, to));
  }
  const aliases = {
    "widget-renderer.js":"vendor/penecho-dom-renderer.js",
    "ink-lab-vendor.js":"vendor/ink-lab-vendor.js",
    "visual-explainer-vendor.js":"vendor/antv-infographic-0.2.20.min.js",
    "visual-explorer-manim-web":"vendor/manim-web-0.3.24",
    "widget-vendor/three@0.184.0":"vendor/three-0.184.0",
    "scene-vendor/anime.js":"vendor/scene/anime-4.5.0.umd.min.js",
    "scene-vendor/matter.js":"vendor/scene/matter-0.20.0.min.js",
    "scene-vendor/zdog.js":"vendor/scene/zdog-1.1.3.dist.min.js",
  };
  for (const name of ["architecture-runtime.js", "architecture-worker.js", "sequence-runtime.js", "workflow-runtime.js"]) aliases[name] = "vendor/" + name;
  for (const [name, from] of Object.entries(aliases)) {
    const destination = path.join(canvas, name);
    fs.mkdirSync(path.dirname(destination), { recursive:true });
    fs.cpSync(path.join(publicDir, from), destination, { recursive:true });
  }
  // What the server gives a Widget from the source folders (apps/server/main.js).
  for (const from of ["packages/shared/scene-spec.js", "apps/web/widget-host/scene-runtime.js", "apps/web/widget-host/visual-explainer-runtime.js"]) {
    fs.copyFileSync(path.join(root, from), path.join(canvas, path.basename(from)));
  }
  const plugins = fs.readdirSync(path.join(publicDir, "plugins"), { withFileTypes:true }).flatMap(entry => {
    const id = entry.name, directory = `plugins/${id}`, document = `${directory}/plugin.md`, styles = `${directory}/styles.css`;
    return entry.isDirectory() && fs.existsSync(path.join(publicDir, document))
      ? [{ id, path:document, stylePath:fs.existsSync(path.join(publicDir, styles)) ? styles : null, builtIn:true }] : [];
  });
  fs.writeFileSync(path.join(runtime, "plugins.json"), JSON.stringify({ plugins }));
  const pdfSrc = path.join(root, "node_modules", "pdfjs-dist"), pdf = path.join(canvas, "pdfjs");
  fs.mkdirSync(pdf, { recursive:true });
  for (const name of ["LICENSE", "standard_fonts", "cmaps", "legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs"]) {
    fs.cpSync(path.join(pdfSrc, name), path.join(pdf, path.basename(name)), { recursive:true });
  }
  const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  fs.writeFileSync(path.join(canvas, "index.html"),
    replaceOnce(
      replaceOnce(html, '<script src="/api/config.js"></script>',
        '<meta name="penecho-ipad" content="1">\n  <script type="module" src="../canvas-runtime/boot.js"></script>'),
      '</head>',
      '  <link rel="stylesheet" href="../canvas-runtime/ipad.css">\n  <link rel="stylesheet" href="../canvas-runtime/side-panel.css">\n</head>',
    )
      .replace(/<script\b([^>]*?)\bsrc="(?!\.\.\/canvas-runtime\/)([^"]+)"([^>]*)><\/script>/g,
        '<script$1type="application/penecho-script" data-src="$2"$3></script>')
      .replace('accept="image/*" hidden', 'accept="image/*,application/pdf,.pdf" hidden'));
  const widgetPolicy = "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https:; style-src 'unsafe-inline' https:; connect-src 'self' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; frame-src 'self' blob:; worker-src blob: https:; object-src 'none'; form-action 'none'; base-uri 'none'";
  const widgetHTML = fs.readFileSync(path.join(publicDir, "widget-host.html"), "utf8");
  fs.writeFileSync(path.join(canvas, "widget-host.html"),
    widgetHTML.replace("<head>", `<head>\n  <meta http-equiv="Content-Security-Policy" content="${widgetPolicy}">\n  <meta name="referrer" content="no-referrer">`));
  return canvas;
}

buildCanvas.adaptEditor = adaptEditor;
buildCanvas.IPAD_CHANGES = IPAD_CHANGES;
module.exports = buildCanvas;
