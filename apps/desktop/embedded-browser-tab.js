"use strict";
// One tab of the embedded browser as it starts: everything the host (embedded-browser.js) keeps about it.
const crypto = require("node:crypto");

function newTabRecord({ tabId = "", url = "about:blank", title = "New Tab", favicon = "", sleeping = false } = {}, now = Date.now()) {
  return {
    tabId:tabId || crypto.randomUUID().slice(0, 12),
    view:null,
    webContents:null,
    url,
    pendingUrl:"",
    title,
    loading:false,
    sleeping,
    frozen:false,
    crashed:false,
    unresponsive:false,
    loadError:null,
    hibernatedAt:sleeping ? now : 0,
    hibernating:false,
    unsavedProtected:false,
    savedHistory:null,
    lastActiveAt:now,
    closing:false,
    canGoBack:false,
    canGoForward:false,
    favicon,
    lastNonAuthUrl:"",
    pendingOAuthStartUrl:"",
    authBlocked:null,
    authHandoff:null,
    cdpAttached:false,
    offscreenViewport:false,
    offscreenViewportPending:false,
    offscreenViewportSeq:0,
    viewportOp:null,
    lifecycleSeq:0,
    focusEmulationDepth:0,
    syntheticInputDepth:0,
    consoleLogs:[],
    networkErrors:[],
    pendingDialog:null,
    refs:{},
    popups:new Set(),
    loadWaiters:new Set(),
    initialLoad:null,
    thumbTimer:null,
  };
}

module.exports = { newTabRecord };
