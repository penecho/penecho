"use strict";

// Run with the packaged Electron binary and ELECTRON_RUN_AS_NODE=1. This checks
// archived source against the build manifest and exercises target native code.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), assert = require("node:assert/strict");
const os = require("node:os"), { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module"), { execFileSync } = require("node:child_process");
const [archive, manifestFile, reportFile, latestFile] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
const load = createRequire(path.join(archive, "package.json"));
const pkg = load("./package.json");
assert.equal(pkg.version, manifest.desktopVersion);
assert.equal(pkg.config.desktopVersion, manifest.desktopVersion);
const report = { version:pkg.version, platform:process.platform, arch:process.arch, electron:process.versions.electron, matchedSourceFiles:0 };
const required = new Set(["apps/desktop/menu.js", "apps/desktop/main.js", "apps/desktop/server-process.js", "apps/desktop/server-entry.js", "apps/desktop/browser-host.js", "packages/platform/desktop-link.js", "apps/desktop/canvas-preload.js", "apps/desktop/update-window-preload.js", "apps/desktop/update-window.html", "apps/desktop/update-window.js", "apps/desktop/update-window.css", "apps/desktop/update-manager.js", "public/penecho-mark.png", "public/index.html", "public/projects.html", "packages/kernel/index.mjs"]);
for (const file of manifest.files) {
  if (file.path === "package.json") continue; // Forge sets the desktop version.
  const packaged = path.join(archive, file.path);
  if (!fs.existsSync(packaged)) continue;
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(packaged)).digest("hex"), file.sha256, `Packaged source differs: ${file.path}`);
  required.delete(file.path);
  report.matchedSourceFiles++;
}
assert.equal(required.size, 0, `Required source missing: ${[...required].join(", ")}`);
// The pages are built while packing, so they are not in the manifest.
for (const file of Object.keys(require("../../apps/web/outputs.cjs").OUTPUTS)) assert.ok(fs.existsSync(path.join(archive, "public/build", file)), `A built page file is missing: ${file}`);
// Each plugin that comes with PenEcho does its work once, in its own closed-in process of the packaged app.
async function plugins() {
  const { createPluginHost } = await import(pathToFileURL(path.join(archive, "modules/plugins/host.mjs")).href);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-plugins-")), work = new Map(), done = {};
  const host = await createPluginHost({ folder, builtIn:path.join(archive, "plugins"), listen:() => () => {}, call:async () => ({ projects:[] }),
    define:one => { work.set(one.id, one.run); return () => work.delete(one.id); } });
  try {
    for (const { id, permissions } of await host.list()) await host.switchOn(id, permissions.map(one => one.id));
    for (const [id, run] of work) done[id] = await run({}, {}).then(() => "done", error => { if (error.code !== "plugin_error") throw error; return error.message; });
    assert.ok(Object.keys(done).length > 1, "The plugins are not in the package.");
    return done;
  } finally { await host.stop(); fs.rmSync(folder, { recursive:true, force:true }); }
}
async function verify() {
  const sharp = load("sharp");
  const image = await sharp({ create:{ width:2, height:2, channels:4, background:"#397bea" } }).png().toBuffer();
  assert(image.length > 0);
  report.sharp = sharp.versions.sharp;
  const rg = load("@vscode/ripgrep").rgPath.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  report.ripgrep = execFileSync(rg, ["--version"], { encoding:"utf8" }).split(/\r?\n/)[0];
  const unpackedMarker = `${path.sep}app.asar.unpacked${path.sep}`;
  const browserHelper = load("./modules/browser/browser-call.js").BROWSER_HELPER_PATH;
  const orchHelper = load("./modules/agents/orch-call.js").HELPER_PATH;
  assert.ok(browserHelper.includes(unpackedMarker) && fs.existsSync(browserHelper), `browser-call.js must be unpacked: ${browserHelper}`);
  assert.ok(orchHelper.includes(unpackedMarker) && fs.existsSync(orchHelper), `orch-call.js must be unpacked: ${orchHelper}`);
  const browserHelp = execFileSync(process.execPath, [browserHelper, "--help"], { encoding:"utf8", env:{ ...process.env, ELECTRON_RUN_AS_NODE:"1" } });
  assert.match(browserHelp, /PENECHO_BROWSER_HELPER/);
  report.plugins = await plugins();
  report.unpackedHelpers = { browser:path.relative(path.dirname(archive), browserHelper), orch:path.relative(path.dirname(archive), orchHelper) };
  if (latestFile) {
    const metadata = JSON.parse(fs.readFileSync(latestFile, "utf8"));
    // A beta or rc reads the list of releases.
    const answer = async url => ({ ok:true, json:async () => url.includes("per_page") ? [metadata] : metadata });
    const manager = load("./apps/desktop/update-manager.js").createUpdateManager({
      app:{ getVersion:() => pkg.version },
      fetchImpl:answer,
    });
    assert.equal(manager.getState().updateAvailable, false);
    assert.equal(await manager.check(true), true);
    const state = manager.getState();
    // Captured release metadata may be older than the packaged application.
    assert(["available", "up-to-date"].includes(state.status));
    assert.equal(state.currentVersion, pkg.version);
    assert.equal(state.updateAvailable, state.status === "available");
    assert(state.notes.length > 0);
    const current = load("./apps/desktop/update-manager.js").createUpdateManager({
      app:{ getVersion:() => state.version },
      fetchImpl:answer,
    });
    assert.equal(await current.check(true), true);
    assert.equal(current.getState().updateAvailable, false);
    assert.equal(current.getState().status, "up-to-date");
    report.update = { current:state.currentVersion, latest:state.version, status:state.status, notesLength:state.notes.length, updateAvailable:state.updateAvailable, hiddenWhenCurrent:true };
  }
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
