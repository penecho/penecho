"use strict";
// Load recovery, bounded CDP/JS execution, history snapshots, pure URL/UA helpers, and race-free offscreen viewport control
// for PenEcho Desktop's embedded Chromium browser (apps/desktop/embedded-browser.js).
const fs = require("node:fs");
const path = require("node:path");

// A text field (or a frame, such as a card form) has the caret after a click.
const FOCUSED_FIELD_PROBE_SCRIPT = `(() => {
  try {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return false;
    if (el.isContentEditable) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "IFRAME" || tag === "FRAME") return !el.disabled;
    if (tag !== "INPUT" || el.disabled || el.readOnly) return false;
    return !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/i.test(el.type || "text");
  } catch { return false; }
})()`;

const UNSAVED_STATE_PROBE_SCRIPT = `(() => {
  try {
    // Many sites set this handler on every page. As in Chrome, it counts only after a click or a key in the page.
    const used = navigator.userActivation ? navigator.userActivation.hasBeenActive : true;
    if (used && typeof window.onbeforeunload === "function") return { __penechoUnsavedCheck:true, unsaved:true, reason:"beforeunload" };
    const fields = document.querySelectorAll("textarea, input, select");
    for (const el of fields) {
      if (el.disabled) continue;
      const tag = el.tagName;
      if (tag === "TEXTAREA") {
        if (el.value !== el.defaultValue) return { __penechoUnsavedCheck:true, unsaved:true, reason:"textarea" };
      } else if (tag === "INPUT") {
        const t = String(el.type || "text").toLowerCase();
        if (t === "hidden" || t === "submit" || t === "button" || t === "reset" || t === "image") continue;
        if (t === "checkbox" || t === "radio") {
          if (el.checked !== el.defaultChecked) return { __penechoUnsavedCheck:true, unsaved:true, reason:"input" };
        } else if (t === "file") {
          if (el.files && el.files.length > 0) return { __penechoUnsavedCheck:true, unsaved:true, reason:"file" };
        } else if (el.value !== el.defaultValue) {
          return { __penechoUnsavedCheck:true, unsaved:true, reason:"input" };
        }
      } else if (tag === "SELECT") {
        for (const opt of el.options || []) {
          if (opt.selected !== opt.defaultSelected) return { __penechoUnsavedCheck:true, unsaved:true, reason:"select" };
        }
      }
    }
    const editable = document.querySelectorAll('[contenteditable]:not([contenteditable="false"])');
    for (const el of editable) {
      if (!el.isContentEditable) continue;
      if (document.activeElement === el || (el.innerText || "").trim().length > 0) {
        return { __penechoUnsavedCheck:true, unsaved:true, reason:"contenteditable" };
      }
    }
    return { __penechoUnsavedCheck:true, unsaved:false, reason:"", used };
  } catch {
    return { __penechoUnsavedCheck:true, unsaved:true, reason:"error" };
  }
})()`;

function cleanChromeUserAgent(ua) {
  return String(ua || "")
    .replace(/\s*PenEcho\/[^\s]+/gi, "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\bChrome\/(\d+)\.\d+\.\d+\.\d+\b/g, "Chrome/$1.0.0.0")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function clientHintPlatform(platform = process.platform) {
  if (platform === "darwin") return '"macOS"';
  if (platform === "win32") return '"Windows"';
  return '"Linux"';
}

function chromiumMajorFromUserAgent(ua) {
  const m = /\bChrome\/(\d+)/i.exec(String(ua || ""));
  if (m) return m[1];
  const cv = String(process.versions?.chrome || "").split(".")[0];
  return /^\d+$/.test(cv) ? cv : "136";
}

function isTrustworthyHintOrigin(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:") {
      const h = u.hostname.toLowerCase();
      return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".localhost");
    }
  } catch { /* Not a URL. */ }
  return false;
}

function findHeaderKey(headers, lowerName) {
  for (const key of Object.keys(headers || {})) {
    if (key.toLowerCase() === lowerName) return key;
  }
  return "";
}

function isGoogleAuthRejectedUrl(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return false;
    if (/\/signin\/rejected\b/i.test(u.pathname)) return true;
    if (String(u.searchParams.get("error") || "").toLowerCase() === "disallowed_useragent") return true;
    if (u.searchParams.has("rhlk") && u.searchParams.has("rrk")) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function isAuthIntermediaryUrl(url) {
  try {
    const u = new URL(String(url || ""));
    const host = u.hostname.toLowerCase();
    if (host === "accounts.google.com" || host === "accounts.youtube.com") return true;
    if (/^auth\./i.test(host) && /\/oauth2?\//i.test(u.pathname)) return true;
    if (/\/(?:oauth2?|signin\/oauth)\b/i.test(u.pathname)) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function extractGoogleContinueUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return "";
    for (const key of ["continue", "followup"]) {
      const val = String(u.searchParams.get(key) || "").trim();
      if (!val) continue;
      const parsed = new URL(val);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.toLowerCase() !== "accounts.google.com") {
        return parsed.href;
      }
    }
  } catch { /* Ignore invalid URLs. */ }
  return "";
}

function extractAuthTargetUrl(rejectedUrl, fallbackUrl = "") {
  const safeHttp = candidate => {
    try {
      const u = new URL(String(candidate || "").trim());
      if (u.protocol === "https:" || u.protocol === "http:") return u.href;
    } catch { /* Ignore invalid URLs. */ }
    return "";
  };
  const prev = safeHttp(fallbackUrl);
  if (prev && !isAuthIntermediaryUrl(prev)) return prev;
  const cont = extractGoogleContinueUrl(rejectedUrl);
  if (cont) return cont;
  try {
    const u = new URL(String(rejectedUrl || ""));
    for (const param of ["app_domain", "redirect_uri"]) {
      const raw = safeHttp(u.searchParams.get(param));
      if (!raw) continue;
      const target = new URL(raw);
      if (/^auth\.([^.]+\.[^.]+)$/i.test(target.hostname)) {
        return `${target.protocol}//${target.hostname.replace(/^auth\./i, "")}/`;
      }
      return `${target.origin}/`;
    }
  } catch { /* Ignore invalid URLs. */ }
  return "https://accounts.google.com/";
}

function registrableKey(hostname) {
  const parts = String(hostname || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  return parts.length <= 2 ? parts.join(".") : parts.slice(-2).join(".");
}

function pickHandoffStartUrl({ pendingOAuthStartUrl = "", blockedUrl = "", targetUrl = "" } = {}) {
  try {
    if (pendingOAuthStartUrl) {
      const start = new URL(pendingOAuthStartUrl);
      if ((start.protocol === "https:" || start.protocol === "http:") && start.hostname.toLowerCase() !== "accounts.google.com" && !isGoogleAuthRejectedUrl(start.href)) {
        if (!targetUrl) return start.href;
        const target = new URL(targetUrl);
        if (start.origin === target.origin || registrableKey(start.hostname) === registrableKey(target.hostname)) {
          return start.href;
        }
      }
    }
  } catch { /* Fall through. */ }
  const cont = extractGoogleContinueUrl(blockedUrl);
  if (cont) return cont;
  return targetUrl || "https://accounts.google.com/";
}

function clip(value, max = 2000) {
  const s = String(value ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

function pushBounded(list, item, max) {
  if (list.length >= max) list.shift();
  list.push(item);
}

function isOAuthOrPopup(url, disposition, features) {
  if (disposition === "new-window") return true;
  if (features && /(?:width|height)\s*=/i.test(String(features))) return true;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (/^(?:accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|id\.atlassian\.com|auth\.|login\.|oauth\.|sso\.)/i.test(host)) return true;
    if (/\/(?:oauth|authorize|login\/oauth|saml|sso)\b/i.test(u.pathname)) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function uniqueDownloadPath(dir, filename) {
  fs.mkdirSync(dir, { recursive:true });
  const safe = path.basename(String(filename || "download")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "download";
  const ext = path.extname(safe), stem = ext ? safe.slice(0, -ext.length) : safe;
  let candidate = path.join(dir, safe), n = 1;
  while (fs.existsSync(candidate)) candidate = path.join(dir, `${stem} (${n++})${ext}`);
  return candidate;
}

function browserError(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function isErrorPageUrl(raw) {
  return /^chrome-error:\/\//i.test(String(raw || ""));
}

function readableWcUrl(wc, fallback = "about:blank") {
  let u = "";
  try { u = wc?.getURL?.() || ""; } catch { u = ""; }
  if (!u || isErrorPageUrl(u)) return fallback || "about:blank";
  return u;
}

function withBoundTimeout(promise, ms, message, { code = "TIMEOUT", status = 504, signal = null, minMs = 200 } = {}) {
  const p = Promise.resolve(promise);
  p.catch(() => {});
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let onAbort = null;
    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (onAbort && signal) signal.removeEventListener?.("abort", onAbort);
    };
    const done = (ok, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) resolve(value); else reject(value);
    };
    if (signal?.aborted) { done(false, browserError("ABORTED", "The browser request was cancelled.", 499)); return; }
    if (signal) {
      onAbort = () => done(false, browserError("ABORTED", "The browser request was cancelled.", 499));
      signal.addEventListener?.("abort", onAbort, { once:true });
    }
    const limit = Math.max(minMs, Math.min(60000, Number(ms) || 15000));
    timer = setTimeout(() => done(false, browserError(code, message, status)), limit);
    timer.unref?.();
    p.then(value => done(true, value), error => done(false, error));
  });
}

function cdpFire(wc, method, params = {}, signal = null) {
  if (signal?.aborted || !wc || wc.isDestroyed?.() || typeof wc.debugger?.sendCommand !== "function") return;
  try {
    Promise.resolve(wc.debugger.sendCommand(method, params)).catch(() => {});
  } catch { /* Best effort; the immediately following awaited CDP command surfaces any error. */ }
}

function cdpSend(wc, method, params = {}, timeoutMs = 15000, signal = null) {
  if (signal?.aborted) return Promise.reject(browserError("ABORTED", "The browser request was cancelled.", 499));
  if (!wc || wc.isDestroyed?.()) return Promise.reject(browserError("TAB_CLOSED", "That browser tab is closed.", 404));
  if (!wc.debugger || typeof wc.debugger.sendCommand !== "function") {
    return Promise.reject(browserError("CDP_UNAVAILABLE", "Browser debugger is unavailable.", 503));
  }
  let cmd;
  try { cmd = wc.debugger.sendCommand(method, params); } catch (error) { return Promise.reject(error); }
  return withBoundTimeout(cmd, timeoutMs, `Browser command ${method} timed out.`, { signal });
}

function execJs(wc, expression, userGesture = true, timeoutMs = 15000, signal = null) {
  if (!wc || wc.isDestroyed?.()) return Promise.reject(browserError("TAB_CLOSED", "That browser tab is closed.", 404));
  if (typeof wc.executeJavaScript !== "function") {
    return Promise.reject(browserError("EVAL_FAILED", "JavaScript execution is unavailable on this tab.", 503));
  }
  return withBoundTimeout(
    Promise.resolve().then(() => wc.executeJavaScript(expression, userGesture)),
    timeoutMs,
    "The browser page did not respond in time.",
    { signal },
  );
}

function snapshotTabHistory(wc) {
  try {
    if (typeof wc?.navigationHistory?.getAllEntries !== "function") return null;
    const rawEntries = wc.navigationHistory.getAllEntries();
    if (!Array.isArray(rawEntries) || !rawEntries.length) return null;
    const rawIdx = typeof wc.navigationHistory.getActiveIndex === "function"
      ? wc.navigationHistory.getActiveIndex()
      : rawEntries.length - 1;
    const clamped = Math.max(0, Math.min(rawEntries.length - 1, Number.isFinite(rawIdx) ? rawIdx : rawEntries.length - 1));
    const entries = [];
    let mappedIndex = 0;
    for (let i = 0; i < rawEntries.length; i++) {
      const e = rawEntries[i];
      const entryUrl = String(e?.url || "");
      if (!entryUrl || isErrorPageUrl(entryUrl)) continue;
      if (i <= clamped) mappedIndex = entries.length;
      entries.push({
        url:entryUrl,
        title:String(e?.title || ""),
        ...(typeof e?.pageState === "string" && e.pageState ? { pageState:e.pageState } : {}),
      });
    }
    if (!entries.length) return null;
    return { entries, index:Math.max(0, Math.min(entries.length - 1, mappedIndex)) };
  } catch {
    return null;
  }
}

function cancelTabLoadWaiters(tab) {
  if (!tab?.loadWaiters?.size) return;
  for (const cancel of [...tab.loadWaiters]) {
    try { cancel(); } catch { /* Ignore. */ }
  }
  tab.loadWaiters.clear();
}

function beginLoadWait(wc, waitUntil = "load", timeoutMs = 20000, { settleOnNavigate = false, signal = null } = {}) {
  if (!wc || wc.isDestroyed?.()) return { wait:Promise.resolve("destroyed"), cancel:() => {}, getFailure:() => null };
  if (signal?.aborted) return { wait:Promise.resolve("aborted"), cancel:() => {}, getFailure:() => null };
  let settled = false, timer = null, failTimer = null, doneFn = null, failure = null;
  const wait = new Promise(resolve => {
    const done = (reason = "load") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(failTimer);
      wc.off?.("dom-ready", onDom);
      wc.off?.("did-navigate", onLoad);
      wc.off?.("did-finish-load", onLoad);
      wc.off?.("did-stop-loading", onStop);
      wc.off?.("did-navigate-in-page", onLoad);
      wc.off?.("did-fail-load", onFail);
      wc.off?.("destroyed", onDestroyed);
      wc.off?.("render-process-gone", onCrashed);
      if (signal) signal.removeEventListener?.("abort", onAbort);
      resolve(reason);
    };
    doneFn = done;
    const onDom = () => { if (!failure && waitUntil === "domcontentloaded") done("dom-ready"); };
    const onLoad = () => { if (!failure) done("load"); };
    const onStop = () => done(failure ? "fail" : "load");
    // Subframe failures and ERR_ABORTED (-3) redirects must NOT disarm the listener for the main frame.
    // Wait for the error page's did-stop-loading (capped at 80ms) so stale error-page events drain before retry.
    const onFail = (_e, code, desc, failedUrl, isMain) => {
      if (isMain !== false && code !== -3) {
        failure = { code:Number(code) || 0, description:clip(desc || "Load failed", 240), url:clip(failedUrl || "", 1000) };
        if (!failTimer) {
          failTimer = setTimeout(() => done("fail"), 80);
          failTimer.unref?.();
        }
      }
    };
    const onDestroyed = () => done("destroyed");
    const onCrashed = (_e, details) => {
      failure = { code:-1, description:`Page process stopped (${String(details?.reason || "crashed")})`, crashed:true };
      done("crashed");
    };
    const onAbort = () => done("aborted");
    timer = setTimeout(() => done("timeout"), Math.max(500, Math.min(45000, Number(timeoutMs) || 20000)));
    timer.unref?.();
    if (waitUntil === "domcontentloaded") wc.on?.("dom-ready", onDom);
    if (settleOnNavigate) wc.on?.("did-navigate", onLoad);
    wc.on?.("did-finish-load", onLoad);
    wc.on?.("did-stop-loading", onStop);
    wc.on?.("did-navigate-in-page", onLoad);
    wc.on?.("did-fail-load", onFail);
    wc.on?.("destroyed", onDestroyed);
    wc.on?.("render-process-gone", onCrashed);
    if (signal) signal.addEventListener?.("abort", onAbort, { once:true });
  });
  return { wait, cancel:() => doneFn?.("cancelled"), getFailure:() => failure };
}

function throwIfLoadFailed(reason, failure, target = "") {
  if (reason === "aborted") throw browserError("ABORTED", "The browser request was cancelled.", 499);
  if (reason === "destroyed") throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
  if (reason === "crashed") {
    throw browserError("PAGE_CRASHED", failure?.description || `The page stopped while loading${target ? ` ${target}` : ""}.`, 502);
  }
  if (reason === "fail") {
    const desc = failure?.description || "Load failed";
    const codePart = failure?.code ? ` (${failure.code})` : "";
    throw browserError("NAVIGATION_FAILED", `${desc}${codePart}${target ? ` loading ${target}` : ""}.`, 502);
  }
}

async function waitForLoad(wc, waitUntil = "load", timeoutMs = 20000, signal = null) {
  if (!wc || wc.isDestroyed?.()) return;
  if (!wc.isLoading?.() && waitUntil !== "networkidle") return;
  await beginLoadWait(wc, waitUntil, timeoutMs, { signal }).wait;
}

async function loadTabUrl(wc, target, waitUntil = "load", timeoutMs = 20000, tab = null, signal = null) {
  if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
  if (signal?.aborted) throw browserError("ABORTED", "The browser request was cancelled.", 499);
  if (tab && /^https?:/i.test(target)) {
    try {
      if (new URL(target).hostname.toLowerCase() !== "accounts.google.com") tab.pendingOAuthStartUrl = target;
    } catch { /* Ignore. */ }
  }
  cancelTabLoadWaiters(tab);
  if (wc.isLoading?.()) {
    try { wc.stop?.(); } catch { /* Best effort. */ }
  }
  const waiter = beginLoadWait(wc, waitUntil, timeoutMs, { signal });
  const cancelWaiter = () => waiter.cancel();
  tab?.loadWaiters?.add(cancelWaiter);
  const loadPromise = Promise.resolve().then(() => wc.loadURL(target));
  loadPromise.catch(() => {});
  try {
    const outcome = await Promise.race([
      loadPromise.then(() => ({ kind:"resolved" }), error => ({ kind:"rejected", error })),
      waiter.wait.then(reason => ({ kind:"waited", reason })),
    ]);
    if (outcome.kind === "rejected") {
      const error = outcome.error;
      // Electron rejects loadURL with ERR_ABORTED (-3) on normal HTTP/JS/OAuth redirects.
      if (error?.errno === -3 || error?.code === "ERR_ABORTED") {
        const reason = wc.isLoading?.() ? await waiter.wait : (waiter.cancel(), "load");
        throwIfLoadFailed(waiter.getFailure() ? "fail" : reason, waiter.getFailure(), target);
        return;
      }
      waiter.cancel();
      throw browserError("NAVIGATION_FAILED", error?.message || `Could not load ${target}.`, 502);
    }
    if (outcome.kind === "resolved") {
      const reason = wc.isLoading?.() ? await waiter.wait : (waiter.cancel(), "load");
      throwIfLoadFailed(waiter.getFailure() ? "fail" : reason, waiter.getFailure(), target);
      return;
    }
    throwIfLoadFailed(outcome.reason, waiter.getFailure(), target);
  } finally {
    waiter.cancel();
    tab?.loadWaiters?.delete(cancelWaiter);
  }
}

async function reloadTab(wc, targetUrl = "", waitUntil = "load", timeoutMs = 20000, tab = null, signal = null) {
  if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
  if (signal?.aborted) throw browserError("ABORTED", "The browser request was cancelled.", 499);
  cancelTabLoadWaiters(tab);
  if (wc.isLoading?.()) {
    try { wc.stop?.(); } catch { /* Best effort. */ }
  }
  const waiter = beginLoadWait(wc, waitUntil, timeoutMs, { signal });
  const cancelWaiter = () => waiter.cancel();
  tab?.loadWaiters?.add(cancelWaiter);
  try {
    wc.reload?.();
    const reason = await waiter.wait;
    const failure = waiter.getFailure();
    if (reason === "fail" || reason === "crashed" || reason === "destroyed" || reason === "aborted" || tab?.loadError) {
      if (tab && !tab.loadError && failure) {
        tab.loadError = {
          code:Number(failure.code) || 0,
          description:clip(failure.description || "Load failed", 240),
          url:clip(failure.url || targetUrl || tab.url, 1000),
          ...(failure.crashed ? { crashed:true } : {}),
        };
        tab.failedLoad = true;
      }
      throwIfLoadFailed(reason === "load" && tab?.loadError ? "fail" : reason, failure || tab?.loadError, targetUrl || tab?.url || "");
    }
  } finally {
    waiter.cancel();
    tab?.loadWaiters?.delete(cancelWaiter);
  }
}

function restoreTabHistory(wc, snapshot, tab, { syncNavState } = {}) {
  const targetEntry = snapshot.entries[snapshot.index] || snapshot.entries[snapshot.entries.length - 1];
  if (targetEntry?.url) tab.url = targetEntry.url;
  if (targetEntry?.title) tab.title = targetEntry.title;
  tab.canGoBack = snapshot.index > 0;
  tab.canGoForward = snapshot.index < snapshot.entries.length - 1;
  const waiter = beginLoadWait(wc, "load", 20000);
  const cancelWaiter = () => waiter.cancel();
  tab.loadWaiters.add(cancelWaiter);
  const restorePromise = Promise.resolve().then(() => wc.navigationHistory.restore({ entries:snapshot.entries, index:snapshot.index }));
  restorePromise.catch(() => {});
  return Promise.race([
    restorePromise.then(() => ({ kind:"resolved" }), error => ({ kind:"rejected", error })),
    waiter.wait.then(reason => ({ kind:"waited", reason })),
  ])
    .then(async outcome => {
      if (outcome.kind === "rejected") {
        const err = outcome.error;
        const isAbort = err?.errno === -3 || err?.code === "ERR_ABORTED";
        if (isAbort && wc.isLoading?.()) {
          await waiter.wait;
          syncNavState?.();
          return;
        }
        waiter.cancel();
        const cur = readableWcUrl(wc, "");
        if ((!cur || cur === "about:blank") && tab.url && tab.url !== "about:blank" && !wc.isDestroyed?.()) {
          await loadTabUrl(wc, tab.url, "load", 20000, tab).catch(() => {});
        }
        syncNavState?.();
        return;
      }
      if (outcome.kind === "resolved" && wc.isLoading?.()) {
        await waiter.wait;
      } else {
        waiter.cancel();
      }
      const cur = readableWcUrl(wc, "");
      if ((!cur || cur === "about:blank") && targetEntry?.url && targetEntry.url !== "about:blank" && !wc.isDestroyed?.()) {
        await loadTabUrl(wc, targetEntry.url, "load", 20000, tab).catch(() => {});
      }
      syncNavState?.();
    })
    .finally(() => {
      waiter.cancel();
      tab.loadWaiters.delete(cancelWaiter);
    });
}

async function stepTabHistory(wc, tab, direction, signal = null) {
  const canMove = direction === "back"
    ? Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.())
    : Boolean(wc.navigationHistory?.canGoForward?.() ?? wc.canGoForward?.());
  if (!canMove) return;
  cancelTabLoadWaiters(tab);
  if (wc.isLoading?.()) { try { wc.stop?.(); } catch { /* Best effort. */ } }
  const waiter = beginLoadWait(wc, "domcontentloaded", 8000, { settleOnNavigate:true, signal });
  const cancelWaiter = () => waiter.cancel();
  tab.loadWaiters.add(cancelWaiter);
  try {
    if (direction === "back") {
      if (wc.navigationHistory?.canGoBack?.()) wc.navigationHistory.goBack();
      else if (wc.canGoBack?.()) wc.goBack();
    } else {
      if (wc.navigationHistory?.canGoForward?.()) wc.navigationHistory.goForward();
      else if (wc.canGoForward?.()) wc.goForward();
    }
    await waiter.wait;
  } finally {
    waiter.cancel();
    tab.loadWaiters.delete(cancelWaiter);
  }
}

const DEFAULT_SCREENSHOT_TIMEOUT_MS = 8000;

async function captureTabScreenshot(tab, { ensureDebugger, selector = "", fullPage = false, timeoutMs, signal = null } = {}) {
  const wc = tab?.webContents;
  if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
  if (signal?.aborted) throw browserError("ABORTED", "The browser request was cancelled.", 499);
  const explicit = timeoutMs !== undefined && timeoutMs !== null && Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0;
  const totalMs = explicit ? Math.max(200, Math.min(60000, Number(timeoutMs))) : DEFAULT_SCREENSHOT_TIMEOUT_MS;
  const deadline = Date.now() + totalMs;
  const remaining = () => deadline - Date.now();
  let bytes = null;
  let cdpTimeoutError = null;
  if (await ensureDebugger(tab, signal)) {
    try {
      let clipRect;
      if (selector) {
        const selMs = Math.min(totalMs, Math.max(200, remaining()));
        const r = await execJs(wc, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x:b.x + scrollX, y:b.y + scrollY, width:b.width, height:b.height, scale:1 }; })()`, true, selMs, signal);
        if (r && r.width > 0 && r.height > 0) clipRect = r;
      }
      const rem = remaining();
      if (rem <= 0) throw browserError("TIMEOUT", "Capturing a screenshot timed out.", 504);
      const res = await cdpSend(wc, "Page.captureScreenshot", {
        format:"png", fromSurface:true, captureBeyondViewport:Boolean(fullPage || clipRect),
        ...(clipRect ? { clip:clipRect } : {}),
      }, Math.max(100, Math.floor(rem * 0.65)), signal);
      if (res?.data) bytes = Buffer.from(res.data, "base64");
    } catch (error) {
      if (error?.code === "ABORTED") throw error;
      if (error?.code === "TIMEOUT") cdpTimeoutError = error;
    }
  }
  if (!bytes || !bytes.length) {
    const rem = remaining();
    if (rem <= 50 && cdpTimeoutError) throw browserError("TIMEOUT", "Capturing a screenshot timed out.", 504);
    const img = await withBoundTimeout(Promise.resolve().then(() => wc.capturePage()), Math.max(50, rem), "Capturing a screenshot timed out.", { signal, minMs:50 });
    if (!img || img.isEmpty?.()) throw browserError("SCREENSHOT_FAILED", "Could not capture a screenshot from this tab.", 500);
    bytes = img.toPNG();
  }
  return bytes;
}

function createViewportController({ defaultBounds, isMounted, getMainWindow = () => null }) {
  let lastDipSize = null;
  let lastAppliedDip = null;
  const resetState = tab => { tab.offscreenViewport = false; tab.offscreenViewportSize = null; };

  function isHiddenWindow() {
    const win = getMainWindow?.();
    return Boolean(win && !win.isDestroyed?.() && typeof win.isVisible === "function" && !win.isVisible());
  }

  function flushHiddenFrame(tab) {
    const wc = tab?.webContents;
    if (!wc || wc.isDestroyed?.() || !isMounted(tab) || !isHiddenWindow() || typeof wc.capturePage !== "function") return;
    try { Promise.resolve(wc.capturePage({ x:0, y:0, width:1, height:1 })).catch(() => {}); } catch { /* Best effort. */ }
  }

  function flushOffscreenFrame(tab, signal = null) {
    const wc = tab?.webContents;
    if (!wc || wc.isDestroyed?.() || isMounted(tab) || !tab.cdpAttached || !wc.debugger?.isAttached?.()) return false;
    cdpFire(wc, "Page.captureScreenshot", { format:"jpeg", quality:1, fromSurface:true, optimizeForSpeed:true, clip:{ x:0, y:0, width:1, height:1, scale:1 } }, signal);
    return true;
  }

  function noteMountedDip(dip) {
    if (!dip || dip.width < 20 || dip.height < 20) return;
    lastAppliedDip = { ...dip };
    if (dip.width >= 320 && dip.height >= 240) lastDipSize = { width:dip.width, height:dip.height };
  }

  function initialBounds() {
    return lastDipSize ? { x:0, y:0, width:lastDipSize.width, height:lastDipSize.height } : defaultBounds;
  }

  function nudgeMountedBounds(tab) {
    const view = tab?.view;
    const dip = lastAppliedDip;
    if (!view || !dip || !isMounted(tab) || tab.webContents?.isDestroyed?.()) return;
    const cur = view.getBounds?.();
    const same = Boolean(cur && cur.x === dip.x && cur.y === dip.y && cur.width === dip.width && cur.height === dip.height);
    if (same && dip.width > 20) view.setBounds?.({ ...dip, width:dip.width - 1 });
    view.setBounds?.(dip);
    flushHiddenFrame(tab);
  }

  function queueOp(tab, fn) {
    const prev = tab.viewportOp || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.then(() => {}, () => {}).finally(() => { if (tab.viewportOp === tracked) tab.viewportOp = null; });
    tab.viewportOp = tracked;
    return next;
  }

  function clearOffscreenViewport(tab, { resyncBounds = true } = {}) {
    if (!tab) return Promise.resolve();
    tab.offscreenViewportSeq = (tab.offscreenViewportSeq || 0) + 1;
    tab.offscreenViewportPromise = null;
    if (!tab.offscreenViewport && !tab.offscreenViewportPending) return Promise.resolve();
    const seq = tab.offscreenViewportSeq;
    const wc = tab.webContents;
    return queueOp(tab, async () => {
      if (tab.offscreenViewportSeq !== seq || (!tab.offscreenViewport && !tab.offscreenViewportPending)) return;
      tab.offscreenViewportPending = false;
      if (!wc || wc.isDestroyed?.() || !tab.cdpAttached || !wc.debugger?.isAttached?.()) { resetState(tab); return; }
      try {
        await cdpSend(wc, "Emulation.clearDeviceMetricsOverride", {}, 5000);
        resetState(tab);
      } catch {
        if (!tab.cdpAttached || !wc.debugger?.isAttached?.() || wc.isDestroyed?.()) resetState(tab);
        return;
      }
      if (resyncBounds && isMounted(tab) && lastAppliedDip && !wc.isDestroyed?.()) nudgeMountedBounds(tab);
    });
  }

  function ensureOffscreenViewport(tab, ensureDebugger, signal = null, { refresh = false } = {}) {
    if (!tab || isMounted(tab)) return Promise.resolve(false);
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed?.()) return Promise.resolve(false);
    if (signal?.aborted) return Promise.reject(browserError("ABORTED", "The browser request was cancelled.", 499));
    const size = initialBounds();
    const sameSize = Boolean(tab.offscreenViewport && tab.offscreenViewportSize?.width === size.width && tab.offscreenViewportSize?.height === size.height);
    if (!refresh && sameSize && !tab.offscreenViewportPending) return Promise.resolve(true);
    if (tab.offscreenViewportPending && tab.offscreenViewportPromise && tab.offscreenViewportWc === wc) {
      return signal ? withBoundTimeout(tab.offscreenViewportPromise, 15000, "Setting offscreen viewport timed out.", { signal }) : tab.offscreenViewportPromise;
    }
    const seq = (tab.offscreenViewportSeq = (tab.offscreenViewportSeq || 0) + 1);
    tab.offscreenViewportPending = true;
    tab.offscreenViewportWc = wc;
    let setCalled = false;
    const op = queueOp(tab, async () => {
      try {
        if (isMounted(tab) || tab.offscreenViewportSeq !== seq || wc.isDestroyed?.()) { tab.offscreenViewportPending = false; return false; }
        if (!await ensureDebugger(tab, signal)) { tab.offscreenViewportPending = false; return false; }
        if (isMounted(tab) || tab.offscreenViewportSeq !== seq || wc.isDestroyed?.()) { tab.offscreenViewportPending = false; return false; }
        const curSize = initialBounds();
        tab.offscreenViewport = true;
        setCalled = true;
        await cdpSend(wc, "Emulation.setDeviceMetricsOverride", { width:curSize.width, height:curSize.height, deviceScaleFactor:0, mobile:false }, 5000, signal);
        tab.offscreenViewportSize = { width:curSize.width, height:curSize.height };
        tab.offscreenViewportPending = false;
        if (isMounted(tab) || tab.offscreenViewportSeq !== seq) {
          if (!wc.isDestroyed?.() && tab.cdpAttached && wc.debugger?.isAttached?.()) {
            await cdpSend(wc, "Emulation.clearDeviceMetricsOverride", {}, 5000).catch(() => {});
            resetState(tab);
            if (isMounted(tab) && lastAppliedDip) nudgeMountedBounds(tab);
          } else {
            resetState(tab);
          }
          return false;
        }
        return true;
      } catch (error) {
        tab.offscreenViewportPending = false;
        if (!setCalled || !tab.cdpAttached || !wc.debugger?.isAttached?.() || wc.isDestroyed?.()) resetState(tab);
        if (error?.code === "ABORTED") throw error;
        return false;
      } finally {
        if (tab.offscreenViewportPromise === op) tab.offscreenViewportPromise = null;
      }
    });
    tab.offscreenViewportPromise = op;
    return op;
  }

  async function ensureReady(tab, ensureDebugger, signal = null, { refresh = false, initBlank = false } = {}) {
    if (!tab || isMounted(tab)) return false;
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed?.()) return false;
    if (!wc.getURL?.() && !tab.loading) {
      if (!initBlank) return false;
      await loadTabUrl(wc, "about:blank", "load", 5000, tab, signal).catch(() => {});
    }
    return ensureOffscreenViewport(tab, ensureDebugger, signal, { refresh });
  }

  return {
    noteMountedDip,
    initialBounds,
    nudgeMountedBounds,
    flushHiddenFrame,
    flushOffscreenFrame,
    ensureOffscreenViewport,
    ensureReady,
    clearOffscreenViewport,
    lastDip:() => (lastAppliedDip ? { ...lastAppliedDip } : null),
  };
}

function serializeHandoff(handoff) {
  if (!handoff) return null;
  return {
    id:handoff.id,
    browser:handoff.browser,
    name:handoff.name,
    targetUrl:handoff.targetUrl,
    startUrl:handoff.startUrl || handoff.targetUrl,
    startedAt:handoff.startedAt,
    status:handoff.status || "waiting",
    ...(handoff.error ? { error:handoff.error } : {}),
  };
}

function serializeTab(tab, activeTabId) {
  return {
    tabId:tab.tabId,
    url:tab.url || "about:blank",
    ...(tab.pendingUrl ? { pendingUrl:tab.pendingUrl } : {}),
    title:tab.title || tab.url || "New Tab",
    loading:Boolean(tab.loading),
    sleeping:Boolean(tab.sleeping),
    frozen:Boolean(tab.frozen),
    unresponsive:Boolean(tab.unresponsive),
    loadError:tab.loadError ? { ...tab.loadError } : null,
    canGoBack:Boolean(tab.canGoBack),
    canGoForward:Boolean(tab.canGoForward),
    active:tab.tabId === activeTabId,
    favicon:tab.favicon || "",
    devtoolsOpen:Boolean(!tab.sleeping && tab.webContents && !tab.webContents.isDestroyed?.() && tab.webContents.isDevToolsOpened?.()),
    authBlocked:tab.authBlocked ? { ...tab.authBlocked } : null,
    authHandoff:serializeHandoff(tab.authHandoff),
  };
}

function serializeConversation(conv) {
  const active = conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0] || null;
  const sleepingTabCount = conv.tabs.filter(t => t.sleeping).length;
  const liveTabCount = conv.tabs.length - sleepingTabCount;
  return {
    conversationId:conv.id,
    incognito:Boolean(conv.incognito),
    paused:Boolean(conv.paused),
    busy:Boolean(conv.busy),
    busyAction:conv.busyAction || "",
    draftHandover:active?.draftHandover || null,
    waitingForUser:conv.waitingForUser ? { ...conv.waitingForUser } : null,
    activeTabId:active?.tabId || "",
    url:active?.url || "about:blank",
    ...(active?.pendingUrl ? { pendingUrl:active.pendingUrl } : {}),
    title:active?.title || "",
    loading:Boolean(active?.loading),
    sleeping:Boolean(active?.sleeping),
    unresponsive:Boolean(active?.unresponsive),
    loadError:active?.loadError ? { ...active.loadError } : null,
    liveTabCount,
    sleepingTabCount,
    canGoBack:Boolean(active?.canGoBack),
    canGoForward:Boolean(active?.canGoForward),
    tabs:conv.tabs.map(t => serializeTab(t, active?.tabId || "")),
    downloads:conv.downloads.slice(-5),
    pendingDialog:active?.pendingDialog ? { type:active.pendingDialog.type, message:active.pendingDialog.message } : null,
    authBlocked:active?.authBlocked ? { ...active.authBlocked } : null,
    authHandoff:serializeHandoff(active?.authHandoff),
    createdAt:conv.createdAt,
    lastActivityAt:conv.lastActivityAt,
  };
}

// The page as it looks now, shown in its place while a menu covers it. Empty when it cannot be had in 300 ms.
async function stillPicture(view) {
  const wc = view?.webContents;
  if (!wc || wc.isDestroyed?.() || typeof wc.capturePage !== "function") return "";
  let timer = null;
  try {
    const img = await Promise.race([
      wc.capturePage(),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), 300);
        timer.unref?.();
      }),
    ]);
    if (!img || img.isEmpty?.()) return "";
    if (typeof img.toJPEG === "function") return `data:image/jpeg;base64,${img.toJPEG(85).toString("base64")}`;
    return `data:image/png;base64,${img.toPNG().toString("base64")}`;
  } catch { return ""; }
  finally { if (timer) clearTimeout(timer); }
}

module.exports = {
  FOCUSED_FIELD_PROBE_SCRIPT,
  UNSAVED_STATE_PROBE_SCRIPT,
  cleanChromeUserAgent,
  clientHintPlatform,
  chromiumMajorFromUserAgent,
  isTrustworthyHintOrigin,
  findHeaderKey,
  isGoogleAuthRejectedUrl,
  isAuthIntermediaryUrl,
  extractGoogleContinueUrl,
  extractAuthTargetUrl,
  pickHandoffStartUrl,
  clip,
  pushBounded,
  isOAuthOrPopup,
  uniqueDownloadPath,
  serializeHandoff,
  serializeTab,
  serializeConversation,
  browserError,
  isErrorPageUrl,
  readableWcUrl,
  withBoundTimeout,
  cdpFire,
  cdpSend,
  execJs,
  snapshotTabHistory,
  cancelTabLoadWaiters,
  beginLoadWait,
  throwIfLoadFailed,
  waitForLoad,
  loadTabUrl,
  reloadTab,
  restoreTabHistory,
  stepTabHistory,
  DEFAULT_SCREENSHOT_TIMEOUT_MS,
  captureTabScreenshot,
  stillPicture,
  createViewportController,
};
