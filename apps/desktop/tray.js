"use strict";

const fs = require("node:fs");

// On Windows the window's X puts PenEcho in the notification area instead of ending it.
// Clicking the icon brings the window back; its right-click menu opens or quits PenEcho.
const TRAY_WORDS = {
  en:{ open:"Open PenEcho", quit:"Quit PenEcho" },
  zh:{ open:"打开 PenEcho", quit:"退出 PenEcho" },
};

function trayMenuTemplate(language, { open, quit }) {
  const words = TRAY_WORDS[language] || TRAY_WORDS.en;
  return [
    { label:words.open, click:open },
    { type:"separator" },
    { label:words.quit, click:quit },
  ];
}

function readTraySource(nativeImage, file) {
  if (!file) return nativeImage.createEmpty();
  if (typeof nativeImage.createFromBuffer === "function") {
    try {
      const image = nativeImage.createFromBuffer(fs.readFileSync(file));
      if (image && !image.isEmpty?.()) return image;
    } catch { /* Fall back to createFromPath for non-fs/test inputs. */ }
  }
  return nativeImage.createFromPath(file);
}

// Windows draws tray icons at 16 px times the display scale; shrink once per scale so it stays sharp.
function trayImage(nativeImage, file) {
  const source = readTraySource(nativeImage, file);
  if (!source || source.isEmpty?.()) return source;
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 1.25, 1.5, 2]) {
    const size = Math.round(16 * scaleFactor),
      picture = source.resize({ width:size, height:size, quality:"best" });
    image.addRepresentation({ scaleFactor, width:size, height:size, buffer:picture.toPNG() });
  }
  return image;
}

function createDesktopTray({ Tray, Menu, nativeImage, iconFile, getLanguage = () => "en", open, quit }) {
  let tray = null, language = null;
  const refresh = () => {
    if (!tray || tray.isDestroyed?.()) return;
    const next = getLanguage();
    if (next === language) return;
    language = next;
    tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(language, { open, quit })));
  };
  return {
    show() {
      if (tray && !tray.isDestroyed?.()) return tray;
      const image = trayImage(nativeImage, iconFile);
      if (!image || image.isEmpty?.()) return null;
      tray = new Tray(image);
      tray.setToolTip("PenEcho");
      tray.on("click", open);
      tray.on("double-click", open);
      language = null;
      refresh();
      return tray;
    },
    refresh,
    active:() => Boolean(tray && !tray.isDestroyed?.()),
    destroy() {
      if (tray && !tray.isDestroyed?.()) tray.destroy();
      tray = null;
    },
  };
}

module.exports = { createDesktopTray, trayMenuTemplate, trayImage, TRAY_WORDS };
