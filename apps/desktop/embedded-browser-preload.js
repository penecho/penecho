"use strict";
// Sandboxed preload for PenEcho's embedded browser sessions (`persist:penecho-browser` and incognito partitions).
// Populates standard desktop Chrome `window.chrome` renderer globals (`app`, `csi`, `loadTimes`) that Electron omits,
// so OAuth providers such as accounts.google.com work in-pane without exposing any Electron or Node APIs to web pages.
const { webFrame, ipcRenderer } = require("electron");

const CHROME_COMPAT_SCRIPT = `(() => {
  try {
    const w = window;
    if (!w || typeof w !== "object") return;
    if (!w.chrome || typeof w.chrome !== "object") {
      Object.defineProperty(w, "chrome", {
        value: {},
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    const c = w.chrome;
    if (!c.app) {
      c.app = {
        isInstalled: false,
        InstallState: {
          DISABLED: "disabled",
          INSTALLED: "installed",
          NOT_INSTALLED: "not_installed",
        },
        RunningState: {
          CANNOT_RUN: "cannot_run",
          READY_TO_RUN: "ready_to_run",
          RUNNING: "running",
        },
        getDetails: function getDetails() { return null; },
        getIsInstalled: function getIsInstalled() { return false; },
        runningState: function runningState() { return "cannot_run"; },
      };
    }
    if (!c.csi) {
      c.csi = function csi() {
        const hasPerf = typeof performance !== "undefined" && performance;
        const startE = hasPerf && Number.isFinite(performance.timeOrigin)
          ? Math.round(performance.timeOrigin)
          : Date.now();
        const pageT = hasPerf && typeof performance.now === "function"
          ? Math.round(performance.now())
          : 0;
        return {
          startE,
          onloadT: startE + pageT,
          pageT,
          tran: 15,
        };
      };
    }
    if (!c.loadTimes) {
      c.loadTimes = function loadTimes() {
        const hasPerf = typeof performance !== "undefined" && performance;
        const nowSec = Date.now() / 1000;
        const startSec = hasPerf && Number.isFinite(performance.timeOrigin)
          ? performance.timeOrigin / 1000
          : nowSec;
        let nav = null;
        try {
          if (hasPerf && typeof performance.getEntriesByType === "function") {
            nav = performance.getEntriesByType("navigation")[0] || null;
          }
        } catch {}
        const proto = (nav && nav.nextHopProtocol) || "h2";
        const spdy = proto === "h2" || proto === "h3" || proto === "spdy";
        return {
          requestTime: startSec,
          startLoadTime: startSec,
          commitLoadTime: nav && Number.isFinite(nav.responseStart) ? startSec + nav.responseStart / 1000 : startSec,
          finishDocumentLoadTime: nav && Number.isFinite(nav.domContentLoadedEventEnd) && nav.domContentLoadedEventEnd > 0
            ? startSec + nav.domContentLoadedEventEnd / 1000
            : nowSec,
          finishLoadTime: nav && Number.isFinite(nav.loadEventEnd) && nav.loadEventEnd > 0
            ? startSec + nav.loadEventEnd / 1000
            : nowSec,
          firstPaintTime: startSec,
          firstPaintAfterLoadTime: 0,
          navigationType: "Other",
          wasFetchedViaSpdy: spdy,
          wasNpnNegotiated: spdy,
          npnNegotiatedProtocol: proto,
          wasAlternateProtocolAvailable: false,
          connectionInfo: proto,
        };
      };
    }
  } catch {}
})();`;

try {
  webFrame.executeJavaScript(CHROME_COMPAT_SCRIPT).catch(() => {});
} catch { /* Ignore detached/uninitialized frame. */ }

// A page somebody filled in must stay open: its text, pictures and choices may live only in the page. This tells the main
// process that something was entered (typed, pasted, dropped or chosen, in any frame or editor), never what it was.
try {
  let told = 0, entered = false;
  const tell = trusted => { told = Date.now(); ipcRenderer.send("penecho-page-filled", trusted); };
  const onEntry = event => {
    // What the page's own scripts report is repeated now and then: the main process counts it only while an agent works there.
    if (entered || (!event.isTrusted && Date.now() - told < 300)) return;
    entered = event.isTrusted;
    tell(event.isTrusted);
  };
  for (const type of ["input", "change", "paste", "drop"]) window.addEventListener(type, onEntry, { capture:true, passive:true });
  // Back and Forward can bring a filled page back as it was.
  window.addEventListener("pageshow", event => { if (event.persisted && entered) tell(true); });
} catch { /* The checks in embedded-browser.js still apply. */ }
