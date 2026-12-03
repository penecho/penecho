"use strict";
require("./helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const { createDesktopTray, trayMenuTemplate } = require("../desktop/tray.js");

function fakeElectron({ empty = false, supportBuffer = false } = {}) {
  const made = [], calls = [];
  class Tray extends EventEmitter {
    constructor(image) { super(); this.image = image; this.destroyed = false; made.push(this); }
    setToolTip(text) { this.tip = text; }
    setContextMenu(menu) { this.menu = menu; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const Menu = { buildFromTemplate:template => ({ template }) };
  const picture = { isEmpty:() => empty, resize:({ width }) => ({ toPNG:() => Buffer.from(String(width)) }) };
  const nativeImage = {
    createFromPath:file => { calls.push(["createFromPath", file]); return picture; },
    createEmpty:() => ({ reps:[], isEmpty() { return this.reps.length === 0; }, addRepresentation(rep) { this.reps.push(rep); } }),
    ...(supportBuffer ? { createFromBuffer:buf => { calls.push(["createFromBuffer", buf.length]); return picture; } } : {}),
  };
  return { Tray, Menu, nativeImage, made, calls };
}

test("tray menu opens or quits PenEcho in the app's language", () => {
  const open = () => {}, quit = () => {};
  assert.deepEqual(trayMenuTemplate("en", { open, quit }).map(item => item.label || item.type), ["Open PenEcho", "separator", "Quit PenEcho"]);
  assert.deepEqual(trayMenuTemplate("zh", { open, quit }).map(item => item.label || item.type), ["打开 PenEcho", "separator", "退出 PenEcho"]);
  assert.equal(trayMenuTemplate("fr", { open, quit })[0].label, "Open PenEcho");
});

test("one tray icon: click opens, right-click menu quits, language follows, destroy removes it", () => {
  const electron = fakeElectron();
  let language = "en", opened = 0, quit = 0;
  const tray = createDesktopTray({ ...electron, iconFile:"icon.png", getLanguage:() => language, open:() => opened++, quit:() => quit++ });
  assert.equal(tray.active(), false);
  tray.show();
  tray.show();
  assert.equal(electron.made.length, 1);
  assert.equal(tray.active(), true);
  const icon = electron.made[0];
  assert.equal(icon.tip, "PenEcho");
  assert.deepEqual(icon.image.reps.map(rep => rep.width), [16, 20, 24, 32]);

  icon.emit("click");
  icon.emit("double-click");
  assert.equal(opened, 2);
  icon.menu.template.at(-1).click();
  assert.equal(quit, 1);

  language = "zh";
  tray.refresh();
  assert.equal(icon.menu.template[0].label, "打开 PenEcho");

  tray.destroy();
  assert.equal(icon.destroyed, true);
  assert.equal(tray.active(), false);
});

test("missing or empty tray icon leaves tray inactive so X still closes the app", () => {
  const electron = fakeElectron({ empty:true });
  const tray = createDesktopTray({ ...electron, iconFile:"missing.png", open:() => {}, quit:() => {} });
  assert.equal(tray.show(), null);
  assert.equal(electron.made.length, 0);
  assert.equal(tray.active(), false);
});

test("tray image reads real icon bytes via createFromBuffer when available", () => {
  const electron = fakeElectron({ supportBuffer:true });
  const iconFile = path.join(__dirname, "..", "public", "penecho-favicon.png");
  const tray = createDesktopTray({ ...electron, iconFile, open:() => {}, quit:() => {} });
  tray.show();
  assert.equal(tray.active(), true);
  assert.equal(electron.calls[0][0], "createFromBuffer");
  assert.ok(electron.calls[0][1] > 100);
});

test("desktop main keeps PenEcho in the tray on Windows only and ends it on sign-out or failed startup", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "desktop", "main.js"), "utf8");
  assert.match(main, /if \(process\.platform === "win32"\) \{\s*desktopTray \|\|= createDesktopTray\(/);
  assert.match(main, /hideInstead:\(\) => Boolean\(desktopTray\?\.active\(\)\)/);
  assert.match(main, /mainWindow\.on\("session-end", \(\) => \{ endNow = true; app\.quit\(\); \}\)/);
  assert.match(main, /watchInitialWindowLoad\(\{[\s\S]*?close:\(\) => \{ endNow = true; app\.quit\(\); \}/);
  assert.match(main, /function shutdownServices\(\) \{[\s\S]*?desktopTray\?\.destroy\(\)/);
});
