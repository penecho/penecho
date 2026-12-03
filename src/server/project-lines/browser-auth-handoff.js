"use strict";
// Two-phase real-browser sign-in handoff and safe Google auth recovery helpers.
//
// Why two phases?
// - Phase 1 launches the user's real installed Google Chrome / Microsoft Edge / Brave / Chromium binary
//   with PenEcho's own dedicated profile directory and ZERO remote-debugging / automation flags, so
//   `navigator.webdriver` is false and Google / Passkey / SSO sign-in works like a normal desktop browser.
// - Phase 2 runs only after the user finishes signing in (by quitting Chrome/Edge or clicking "Import sign-in"):
//   a brief, offline headless pass on the same profile reads cookies (persistent + session + HttpOnly +
//   __Host-/__Secure-) and target-origin localStorage via Chromium's own CDP API, then imports them into
//   PenEcho's embedded browser session (`persist:penecho-browser` or the conversation's incognito session).
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { detectInstalledBrowsers } = require("./browser-ax.js");
const { CdpClient, browserError } = require("./browser-engine.js");

const AUTH_PROFILE_DIRNAME = "browser-auth-profile";
const HANDOFF_PID_FILENAME = ".penecho-handoff.json";

// Cookies indicating an active, signed-in Google session on accounts.google.com or .google.com.
const GOOGLE_ACTIVE_SESSION_COOKIES = new Set([
  "sid",
  "hsid",
  "ssid",
  "apisid",
  "sapisid",
  "sidcc",
  "lsid",
  "osid",
  "account_chooser",
  "__secure-1psid",
  "__secure-3psid",
  "__secure-1psidts",
  "__secure-3psidts",
  "__secure-1papisid",
  "__secure-3papisid",
  "__host-1plsid",
  "__host-3plsid",
]);

// Narrow allowlist of pre-sign-in flow/rejection state cookies scoped strictly to host accounts.google.com.
const GOOGLE_TRANSIENT_PREAUTH_COOKIES = new Set([
  "__host-gaps",
]);

function authProfileDir(stateDir) {
  return path.join(path.resolve(stateDir || os.tmpdir()), AUTH_PROFILE_DIRNAME);
}

function makeEphemeralAuthProfileDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "penecho-auth-incognito-"));
}

function isGoogleDomain(domain) {
  const d = String(domain || "").trim().toLowerCase().replace(/^\./, "");
  return d === "google.com" || d === "accounts.google.com" || d.endsWith(".google.com");
}

function isExactAccountsGoogleHost(cookie) {
  const raw = String(cookie?.domain || "").trim().toLowerCase();
  if (raw !== "accounts.google.com") return false;
  if (cookie?.hostOnly === false) return false;
  return true;
}

function hasActiveGoogleSessionCookies(cookies) {
  const list = Array.isArray(cookies) ? cookies : [];
  for (const c of list) {
    if (!c || !c.name) continue;
    if (!isGoogleDomain(c.domain)) continue;
    if (GOOGLE_ACTIVE_SESSION_COOKIES.has(String(c.name).toLowerCase())) {
      return true;
    }
  }
  return false;
}

// Returns ONLY stale pre-sign-in rejection cookies that are safe to clear without disturbing valid logins.
// If ANY valid signed-in Google session cookie is present in the shared session, returns [] (deletes nothing).
function selectStaleGoogleRejectionCookies(cookies) {
  if (hasActiveGoogleSessionCookies(cookies)) return [];
  const list = Array.isArray(cookies) ? cookies : [];
  return list.filter(c => (
    c
    && c.name
    && isExactAccountsGoogleHost(c)
    && GOOGLE_TRANSIENT_PREAUTH_COOKIES.has(String(c.name).toLowerCase())
  ));
}

// Translates a CDP Network.Cookie into Electron session.cookies.set() details.
// Preserves RFC cookie prefix invariants (__Host- must omit domain, use path="/", secure=true, https://).
function cdpCookieToElectronCookie(cookie) {
  if (!cookie || !cookie.name) return null;
  const rawDomain = String(cookie.domain || "").trim();
  if (!rawDomain) return null;
  const name = String(cookie.name);
  const isDomainCookie = rawDomain.startsWith(".");
  const host = rawDomain.replace(/^\./, "");
  if (!host) return null;
  const isHostPrefix = name.startsWith("__Host-");
  const isSecurePrefix = name.startsWith("__Secure-");
  const secure = Boolean(cookie.secure || isHostPrefix || isSecurePrefix);
  const scheme = secure ? "https" : "http";
  const cookiePath = isHostPrefix ? "/" : (String(cookie.path || "/") || "/");
  const details = {
    url:`${scheme}://${host}${cookiePath.startsWith("/") ? cookiePath : `/${cookiePath}`}`,
    name,
    value:String(cookie.value ?? ""),
    path:cookiePath.startsWith("/") ? cookiePath : `/${cookiePath}`,
    secure,
    httpOnly:Boolean(cookie.httpOnly),
  };
  if (isDomainCookie && !isHostPrefix) {
    details.domain = rawDomain;
  }
  if (!cookie.session && Number.isFinite(Number(cookie.expires)) && Number(cookie.expires) > 0) {
    details.expirationDate = Number(cookie.expires);
  }
  const sameSite = String(cookie.sameSite || "").toLowerCase();
  if (sameSite === "strict") details.sameSite = "strict";
  else if (sameSite === "lax") details.sameSite = "lax";
  else if (sameSite === "none" && secure) details.sameSite = "no_restriction";
  return details;
}

// Translates a CDP Network.Cookie into a CDP Storage.setCookies / Network.CookieParam entry.
function cdpCookieToCdpParam(cookie) {
  if (!cookie || !cookie.name) return null;
  const rawDomain = String(cookie.domain || "").trim();
  if (!rawDomain) return null;
  const name = String(cookie.name);
  const isDomainCookie = rawDomain.startsWith(".");
  const host = rawDomain.replace(/^\./, "");
  if (!host) return null;
  const isHostPrefix = name.startsWith("__Host-");
  const isSecurePrefix = name.startsWith("__Secure-");
  const secure = Boolean(cookie.secure || isHostPrefix || isSecurePrefix);
  const scheme = secure ? "https" : "http";
  const cookiePath = isHostPrefix ? "/" : (String(cookie.path || "/") || "/");
  const normPath = cookiePath.startsWith("/") ? cookiePath : `/${cookiePath}`;
  const param = {
    name,
    value:String(cookie.value ?? ""),
    url:`${scheme}://${host}${normPath}`,
    path:normPath,
    secure,
    httpOnly:Boolean(cookie.httpOnly),
  };
  if (isDomainCookie && !isHostPrefix) {
    param.domain = rawDomain;
  }
  if (!cookie.session && Number.isFinite(Number(cookie.expires)) && Number(cookie.expires) > 0) {
    param.expires = Number(cookie.expires);
  }
  if (cookie.sameSite === "Strict" || cookie.sameSite === "Lax" || (cookie.sameSite === "None" && secure)) {
    param.sameSite = cookie.sameSite;
  }
  return param;
}

function originOf(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
  } catch { /* Not an HTTP(S) URL. */ }
  return "";
}

function registrableSiteKey(hostname) {
  const parts = String(hostname || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

function defaultIsAuthIntermediary(url) {
  try {
    const u = new URL(String(url || ""));
    const host = u.hostname.toLowerCase();
    if (host === "accounts.google.com" || host === "accounts.youtube.com") return true;
    if (/^auth\./i.test(host) && /\/oauth2?\//i.test(u.pathname)) return true;
    if (/\/(?:oauth2?|signin\/oauth)\b/i.test(u.pathname)) return true;
  } catch { /* Ignore invalid URLs. */ }
  return false;
}

function isGoogleRejected(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return false;
    if (/\/signin\/rejected\b/i.test(u.pathname)) return true;
    if (String(u.searchParams.get("error") || "").toLowerCase() === "disallowed_useragent") return true;
    if (u.searchParams.has("rhlk") && u.searchParams.has("rrk")) return true;
  } catch { /* Ignore. */ }
  return false;
}

// Detects interactive Google credential-entry pages that Google's RFC 8252 embedded-WebView policy
// always rejects in Electron once the user submits their email/password.
// Note: Silent SSO redirects (/o/oauth2/..., /ServiceLogin, /CheckCookie) when valid Google cookies
// already exist do NOT hit /identifier or /challenge and therefore stay inside the embedded browser.
function isGoogleInteractiveSignInUrl(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return false;
    if (/\/(?:v3\/signin|signin\/v2)\/(?:identifier|challenge|accountchooser|selectaccount)\b/i.test(u.pathname)) return true;
    if (/\/AccountChooser(?:\/signinchooser)?\b/i.test(u.pathname)) return true;
    if (/\/ServiceLoginAuth\b/i.test(u.pathname)) return true;
  } catch { /* Ignore. */ }
  return false;
}

// Returns true while a URL is still on an identity provider, OAuth callback/start endpoint, or login/consent screen.
function isAuthOrLoginPageUrl(url) {
  if (defaultIsAuthIntermediary(url) || isGoogleRejected(url)) return true;
  try {
    const u = new URL(String(url || ""));
    const host = u.hostname.toLowerCase();
    if (
      host === "login.microsoftonline.com"
      || host === "login.live.com"
      || host === "appleid.apple.com"
      || host === "id.atlassian.com"
      || /^auth\./i.test(host)
      || /\.auth0\.com$/i.test(host)
      || /\.okta\.com$/i.test(host)
      || /\.amazoncognito\.com$/i.test(host)
    ) {
      return true;
    }
    if ((host === "github.com" || host === "www.github.com") && /^\/(?:login|sessions)\b/i.test(u.pathname)) {
      return true;
    }
    const p = u.pathname || "/";
    if (/\/(?:auth|login|signin|sign-in|signup|sign-up|register|sso)\.html$/i.test(p)) return true;
    if (/(?:^|\/)(?:login|signin|sign-in|signup|sign-up|register|logout|sso|saml|oauth|oauth2|authorize|idpresponse|callback|verify-email|forgot-password|reset-password|social-consent)(?:\/|$)/i.test(p)) return true;
    if (/\/api\/[^/]+\/auth\//i.test(p) || /\/auth\/(?:google|github|apple|microsoft|sso|callback|start|resume)(?:\/|$)/i.test(p)) return true;
    if (u.searchParams.get("socialConsentRequired") === "1" || u.searchParams.get("legalConsentRequired") === "1") return true;
    if (u.searchParams.has("code") && (u.searchParams.has("state") || u.searchParams.has("scope") || u.searchParams.has("iss"))) return true;
    if (u.searchParams.has("SAMLResponse") || u.searchParams.has("SAMLRequest") || u.searchParams.has("oauth_token") || u.searchParams.has("id_token")) return true;
    if (u.searchParams.has("error") && (u.searchParams.has("error_description") || u.searchParams.has("state"))) return true;
  } catch { /* Ignore invalid URLs. */ }
  return false;
}

function isLocalOrIpHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "localhost" || h === "[::1]" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.endsWith(".localhost");
}

function sameTargetSite(candidateUrl, referenceUrl) {
  try {
    const cu = new URL(String(candidateUrl || ""));
    const ru = new URL(String(referenceUrl || ""));
    if (cu.protocol !== "http:" && cu.protocol !== "https:") return false;
    if (isLocalOrIpHost(ru.hostname) || isLocalOrIpHost(cu.hostname)) {
      return cu.origin === ru.origin;
    }
    return registrableSiteKey(cu.hostname) === registrableSiteKey(ru.hostname);
  } catch {
    return false;
  }
}

// Extracts exact committed tab virtual_url navigations from Chromium SNSS (Session_* cmdId=6, Tabs_* cmdId=1) buffers.
function extractUrlsFromSnssBuffer(buf, { navCommandIds = [6, 1] } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return [];
  if (buf.subarray(0, 4).toString("ascii") === "SNSS") {
    const allowedCmds = new Set(navCommandIds);
    const navUrls = [];
    let off = 8;
    let parsedAnyRecord = false;
    while (off + 2 <= buf.length) {
      let recSize = buf.readUInt16LE(off);
      off += 2;
      if (recSize === 0) {
        if (off + 4 > buf.length) break;
        recSize = buf.readUInt32LE(off);
        off += 4;
      }
      if (recSize < 1 || off + recSize > buf.length) break;
      parsedAnyRecord = true;
      const cmdId = buf[off];
      // UpdateTabNavigation Pickle layout: uint32 payloadSize, int32 tabId, int32 index, uint32 urlLen, char[urlLen] virtual_url
      if (allowedCmds.has(cmdId) && recSize >= 17) {
        const pOff = off + 1;
        const urlLen = buf.readUInt32LE(pOff + 12);
        if (urlLen >= 8 && urlLen <= 4096 && pOff + 16 + urlLen <= off + recSize) {
          const candidate = buf.subarray(pOff + 16, pOff + 16 + urlLen).toString("utf8");
          if (/^https?:\/\/[!-~]+$/i.test(candidate) && originOf(candidate)) {
            navUrls.push(candidate);
          }
        }
      }
      off += recSize;
    }
    if (parsedAnyRecord) return navUrls;
  }

  const out = [];
  for (let i = 4; i <= buf.length - 8; i++) {
    if (buf[i] !== 0x68 || buf[i + 1] !== 0x74 || buf[i + 2] !== 0x74 || buf[i + 3] !== 0x70) continue;
    const isHttps = buf[i + 4] === 0x73 && buf[i + 5] === 0x3a && buf[i + 6] === 0x2f && buf[i + 7] === 0x2f;
    const isHttp = !isHttps && buf[i + 4] === 0x3a && buf[i + 5] === 0x2f && buf[i + 6] === 0x2f;
    if (!isHttp && !isHttps) continue;
    const len = buf.readUInt32LE(i - 4);
    if (len >= 8 && len <= 4096 && i + len <= buf.length) {
      const candidate = buf.subarray(i, i + len).toString("utf8");
      if (/^https?:\/\/[!-~]+$/i.test(candidate) && originOf(candidate)) {
        out.push(candidate);
        i += len - 1;
      }
    }
  }
  return out;
}

// Reads live navigation URLs recorded in <profileDir>/Default/Sessions while Chrome/Edge is running (zero CDP flags).
function readLiveSessionUrls(profileDir) {
  const sessDir = path.join(profileDir, "Default", "Sessions");
  let names = [];
  try { names = fs.readdirSync(sessDir); } catch { return { sessionUrls:[], tabUrls:[] }; }
  const withMtime = prefix => names
    .filter(n => n.startsWith(prefix))
    .map(n => {
      const full = path.join(sessDir, n);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* Ignore. */ }
      return { full, mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  const sessionUrls = [];
  for (const f of withMtime("Session_")) {
    try { sessionUrls.push(...extractUrlsFromSnssBuffer(fs.readFileSync(f.full), { navCommandIds:[6] })); } catch { /* Ignore transient write. */ }
  }
  const tabUrls = [];
  for (const f of withMtime("Tabs_")) {
    try { tabUrls.push(...extractUrlsFromSnssBuffer(fs.readFileSync(f.full), { navCommandIds:[1] })); } catch { /* Ignore transient write. */ }
  }
  return { sessionUrls, tabUrls };
}

// Determines whether the live Chrome/Edge handoff session has finished signing in and landed on a post-auth page.
function detectCompletedHandoffUrl({ sessionUrls = [], tabUrls = [], startUrl = "", returnUrl = "" } = {}) {
  const refUrl = originOf(returnUrl) ? String(returnUrl).trim() : String(startUrl || "").trim();
  if (!originOf(refUrl)) return "";
  const ordered = sessionUrls.length ? sessionUrls : tabUrls;
  if (!ordered.length) return "";

  const startNeedsAuth = isAuthOrLoginPageUrl(startUrl);
  const firstAuthIdx = startNeedsAuth
    ? 0
    : ordered.findIndex(u => isAuthOrLoginPageUrl(u));
  if (firstAuthIdx < 0) return "";

  // Walk chronological navigations from firstAuthIdx to find the latest target-site URL.
  // If the latest target-site navigation bounced back to an auth/consent/login page, keep waiting.
  let latestSiteCleanUrl = "";
  for (let i = firstAuthIdx; i < ordered.length; i++) {
    const u = ordered[i];
    if (!sameTargetSite(u, refUrl)) continue;
    if (isAuthOrLoginPageUrl(u)) {
      latestSiteCleanUrl = "";
    } else if (startNeedsAuth || i > firstAuthIdx) {
      latestSiteCleanUrl = u;
    }
  }
  if (latestSiteCleanUrl) return latestSiteCleanUrl;

  // Fallback when Tabs_* updated before Session_* flushed its latest entry (only when startUrl itself was an auth URL).
  if (startNeedsAuth && tabUrls.length) {
    for (let i = tabUrls.length - 1; i >= 0; i--) {
      const u = tabUrls[i];
      if (sameTargetSite(u, refUrl) && !isAuthOrLoginPageUrl(u)) return u;
    }
  }
  return "";
}

// Chooses the best post-sign-in URL from the Chrome tabs restored after Phase 1.
function pickHandoffLandingUrl(restoredUrls, targetUrl, isIntermediary = isAuthOrLoginPageUrl) {
  const safeTarget = originOf(targetUrl) ? String(targetUrl).trim() : "https://accounts.google.com/";
  const targetOrigin = originOf(safeTarget);
  let targetSite = "";
  try { targetSite = registrableSiteKey(new URL(safeTarget).hostname); } catch { /* Ignore. */ }

  const valid = (Array.isArray(restoredUrls) ? restoredUrls : [])
    .map(u => String(u || "").trim())
    .filter(u => originOf(u) && !isGoogleRejected(u));

  // 1. Prefer a restored tab on the exact target origin that is not an auth/login intermediary.
  const exactOrigin = valid.find(u => originOf(u) === targetOrigin && !isIntermediary(u));
  if (exactOrigin) return exactOrigin;

  // 2. Next prefer a restored tab on the same registrable site (e.g. app.example.com / myaccount.google.com).
  if (targetSite) {
    const sameSite = valid.find(u => {
      try {
        const parsed = new URL(u);
        if (registrableSiteKey(parsed.hostname) !== targetSite) return false;
        if (parsed.hostname.toLowerCase() === "accounts.google.com" && /\/signin\//i.test(parsed.pathname)) return false;
        return !isIntermediary(u);
      } catch { return false; }
    });
    if (sameSite) return sameSite;
  }

  // 3. Next prefer any non-intermediary restored http(s) tab.
  const anyClean = valid.find(u => !isIntermediary(u));
  if (anyClean) return anyClean;

  // 4. Fall back to the originating target URL.
  return safeTarget;
}

// Prepares Chrome's profile preferences so session cookies and the final signed-in tab are preserved
// across exit for Phase 2 sync, while clearing old tab session files before a fresh Phase 1 launch.
function ensureAuthProfilePreferences(profileDir, { clearOldSessions = true } = {}) {
  const defaultDir = path.join(profileDir, "Default");
  fs.mkdirSync(defaultDir, { recursive:true, mode:0o700 });
  const prefsFile = path.join(defaultDir, "Preferences");
  let prefs = {};
  try {
    prefs = JSON.parse(fs.readFileSync(prefsFile, "utf8"));
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) prefs = {};
  } catch { prefs = {}; }
  prefs.session = { ...(prefs.session && typeof prefs.session === "object" ? prefs.session : {}), restore_on_startup:1 };
  fs.writeFileSync(prefsFile, JSON.stringify(prefs), { mode:0o600 });
  if (clearOldSessions) {
    for (const rel of ["Sessions", "Current Session", "Current Tabs", "Last Session", "Last Tabs"]) {
      try { fs.rmSync(path.join(defaultDir, rel), { recursive:true, force:true }); } catch { /* Ignore. */ }
    }
  }
}

function waitForExit(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve(true);
  return new Promise(resolve => {
    let done = false;
    const finish = exited => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.off?.("exit", onExit);
      child.off?.("close", onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), Math.max(200, timeoutMs));
    timer.unref?.();
    child.once?.("exit", onExit);
    child.once?.("close", onExit);
  });
}

async function gracefulStopProcess(child, { platform = process.platform, timeoutMs = 5000, spawnFn = spawn } = {}) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (platform === "win32" && child.pid) {
    try {
      const killer = spawnFn("taskkill", ["/PID", String(child.pid)], { stdio:"ignore", windowsHide:true });
      killer.on?.("error", () => {});
    } catch { /* Fall back below. */ }
    if (await waitForExit(child, timeoutMs)) return;
    try {
      const force = spawnFn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio:"ignore", windowsHide:true });
      force.on?.("error", () => {});
    } catch {
      try { child.kill("SIGKILL"); } catch { /* Already gone. */ }
    }
    await waitForExit(child, 2000);
    return;
  }
  // On POSIX, Chromium maps SIGINT to AttemptExit() (exit_type="Normal", flushing NetworkService cookies to SQLite),
  // whereas SIGTERM maps to SessionEnding() which fast-exits and can drop unflushed cookies.
  try { child.kill("SIGINT"); } catch { /* Already gone. */ }
  if (await waitForExit(child, timeoutMs)) return;
  try { child.kill("SIGTERM"); } catch { /* Already gone. */ }
  if (await waitForExit(child, 2000)) return;
  try { child.kill("SIGKILL"); } catch { /* Already gone. */ }
  await waitForExit(child, 1500);
}

function chooseHandoffBrowser(browser = "auto", { detectBrowsers = detectInstalledBrowsers } = {}) {
  const installed = detectBrowsers() || [];
  const wanted = String(browser || "auto").toLowerCase();
  let chosen = null;
  if (!wanted || wanted === "auto" || wanted === "system") {
    chosen = installed.find(b => b.id === "chrome")
      || installed.find(b => b.id === "edge")
      || installed.find(b => b.id === "brave")
      || installed.find(b => b.id === "chromium")
      || installed[0]
      || null;
  } else {
    chosen = installed.find(b => b.id === wanted) || installed[0] || null;
  }
  if (!chosen) {
    throw browserError("BROWSER_NOT_INSTALLED", "Google Chrome, Microsoft Edge, Brave, or Chromium is required to sync sign-in back to PenEcho.", 404);
  }
  return chosen;
}

// Phase 2: Launches an invisible, offline headless instance of the same Chrome/Edge binary on `profileDir`,
// reads decrypted cookies (persistent + session) and target-origin localStorage via CDP, then exits cleanly.
async function readAuthProfileViaHeadlessCdp({
  browserPath,
  profileDir,
  origins = [],
  spawnFn = spawn,
  connectCdp = wsUrl => CdpClient.connect(wsUrl),
  platform = process.platform,
  timeoutMs = 15000,
} = {}) {
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--restore-last-session",
    "--no-first-run",
    "--no-default-browser-check",
    "--use-mock-keychain",
    "--password-store=basic",
    "--disable-gpu",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    `--user-data-dir=${profileDir}`,
  ];
  const child = spawnFn(browserPath, args, { stdio:["ignore", "ignore", "pipe"], windowsHide:true });
  let stderr = "", client = null;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(value);
      };
      const timer = setTimeout(() => done(browserError("AUTH_SYNC_TIMEOUT", "Timed out reading sign-in state from the browser profile.", 504)), timeoutMs);
      timer.unref?.();
      child.stderr?.on("data", chunk => {
        stderr = (stderr + String(chunk)).slice(-32768);
        const m = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/i.exec(stderr);
        if (m) done(null, m[1]);
      });
      child.once?.("error", err => done(browserError("AUTH_SYNC_FAILED", err?.message || "Could not launch browser to sync sign-in.", 500)));
      child.once?.("exit", code => done(browserError("AUTH_SYNC_FAILED", `Browser exited before sign-in could be read (code ${code}).`, 500)));
    });

    client = await connectCdp(wsUrl);
    // Give session restore and the NetworkService cookie store a beat to finish loading persistent and session cookies.
    let cookies = [];
    const cookieDeadline = Date.now() + 1500;
    for (;;) {
      await new Promise(r => setTimeout(r, 250));
      const res = await client.send("Storage.getCookies", {}, "", 8000);
      cookies = Array.isArray(res?.cookies) ? res.cookies : [];
      if (cookies.length > 0 || Date.now() >= cookieDeadline) break;
    }
    const { targetInfos = [] } = await client.send("Target.getTargets", {}, "", 5000).catch(() => ({ targetInfos:[] }));
    const targetUrls = targetInfos
      .filter(t => t && t.type === "page" && originOf(t.url))
      .map(t => t.url);

    // Collect deduplicated origins whose localStorage we want to read offline (zero network traffic).
    const originList = [];
    for (const candidate of [...origins, ...targetUrls.map(originOf)]) {
      const o = originOf(candidate);
      if (!o || originList.includes(o)) continue;
      if (o === "https://accounts.google.com") continue;
      originList.push(o);
      if (originList.length >= 4) break;
    }

    const localStorageByOrigin = {};
    if (originList.length) {
      let readerSessionId = "";
      try {
        const created = await client.send("Target.createTarget", { url:"about:blank" }, "", 5000);
        const attached = await client.send("Target.attachToTarget", { targetId:created.targetId, flatten:true }, "", 5000);
        readerSessionId = attached.sessionId;
        await client.send("Page.enable", {}, readerSessionId, 5000).catch(() => {});
        await client.send("Fetch.enable", { patterns:[{ urlPattern:"http://*/*" }, { urlPattern:"https://*/*" }] }, readerSessionId, 5000);
        const onEvent = msg => {
          if (msg.sessionId !== readerSessionId || msg.method !== "Fetch.requestPaused") return;
          void client.send("Fetch.fulfillRequest", {
            requestId:msg.params.requestId,
            responseCode:200,
            responseHeaders:[{ name:"content-type", value:"text/html; charset=utf-8" }],
            body:Buffer.from("<!doctype html><html><body></body></html>").toString("base64"),
          }, readerSessionId, 4000).catch(() => {});
        };
        client.on("event", onEvent);
        try {
          for (const origin of originList) {
            const loaded = new Promise(resolve => {
              let settled = false;
              const finish = () => { if (!settled) { settled = true; clearTimeout(t); client.off("event", onLoad); resolve(); } };
              const onLoad = m => { if (m.sessionId === readerSessionId && m.method === "Page.loadEventFired") finish(); };
              const t = setTimeout(finish, 3000);
              t.unref?.();
              client.on("event", onLoad);
            });
            await client.send("Page.navigate", { url:`${origin}/__penecho_auth_sync__` }, readerSessionId, 5000).catch(() => {});
            await loaded;
            const ev = await client.send("Runtime.evaluate", {
              expression:`(() => {
                try {
                  const out = [];
                  for (let i = 0; i < localStorage.length && i < 200; i++) {
                    const k = localStorage.key(i);
                    if (k === null) continue;
                    const v = localStorage.getItem(k);
                    if (typeof v === "string" && v.length <= 131072) out.push([k, v]);
                  }
                  return out;
                } catch { return []; }
              })()`,
              returnByValue:true,
            }, readerSessionId, 5000).catch(() => null);
            const entries = Array.isArray(ev?.result?.value) ? ev.result.value : [];
            if (entries.length) localStorageByOrigin[origin] = entries;
          }
        } finally {
          client.off("event", onEvent);
        }
      } catch { /* Best-effort localStorage sync; cookies still succeed independently. */ }
      // Pick up any session cookies that finished restoring while localStorage was read.
      const later = await client.send("Storage.getCookies", {}, "", 5000).catch(() => null);
      if (Array.isArray(later?.cookies) && later.cookies.length > cookies.length) {
        cookies = later.cookies;
      }
    }

    return { cookies, targetUrls, localStorageByOrigin };
  } finally {
    client?.close();
    await gracefulStopProcess(child, { platform, timeoutMs:3000, spawnFn }).catch(() => {});
  }
}

function stopStaleHandoffOwner(profileDir, { platform = process.platform } = {}) {
  const pidFile = path.join(profileDir, HANDOFF_PID_FILENAME);
  try {
    if (!fs.existsSync(pidFile)) return;
    const data = JSON.parse(fs.readFileSync(pidFile, "utf8"));
    const pid = Number(data?.pid);
    if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (alive && platform !== "win32") {
        // Verify the PID still belongs to our dedicated profileDir before sending SIGTERM (PID-reuse safe).
        const { spawnSync } = require("node:child_process");
        const out = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding:"utf8", timeout:1500 });
        if (String(out?.stdout || "").includes(profileDir)) {
          try { process.kill(pid, "SIGTERM"); } catch { /* Ignore. */ }
        }
      }
    }
  } catch { /* Best-effort cleanup. */ }
  try { fs.rmSync(pidFile, { force:true }); } catch { /* Ignore. */ }
}

// Starts a Phase 1 real Chrome/Edge window for interactive sign-in (with ZERO automation flags).
// Automatically detects sign-in completion from Chrome's live session files (even on macOS where closing
// a window leaves Chrome running), or when the user quits Chrome/Edge or clicks "Import sign-in".
function startAuthHandoffSession({
  browser = "auto",
  url = "",
  returnUrl = "",
  profileDir = "",
  ephemeral = false,
  detectBrowsers = detectInstalledBrowsers,
  spawnFn = spawn,
  connectCdp = wsUrl => CdpClient.connect(wsUrl),
  readProfileFn = readAuthProfileViaHeadlessCdp,
  platform = process.platform,
  extraArgs = [],
  autoDetectCompletion = true,
  pollIntervalMs = 800,
  autoCompleteSettleMs = 1200,
  onAutoComplete = null,
  onError = null,
} = {}) {
  const safeUrl = originOf(url) ? String(url).trim() : "";
  if (!safeUrl) throw browserError("BAD_URL", "An http(s) URL is required to start browser sign-in handoff.");
  const safeReturnUrl = originOf(returnUrl) ? String(returnUrl).trim() : safeUrl;
  const chosen = chooseHandoffBrowser(browser, { detectBrowsers });
  const resolvedProfileDir = profileDir || makeEphemeralAuthProfileDir();
  if (spawnFn === spawn) {
    stopStaleHandoffOwner(resolvedProfileDir, { platform });
  }
  ensureAuthProfilePreferences(resolvedProfileDir, { clearOldSessions:true });

  const id = crypto.randomUUID().slice(0, 12);
  const targetOrigin = originOf(safeUrl);
  const returnOrigin = originOf(safeReturnUrl);
  const args = [
    ...(platform === "win32" ? ["--do-not-de-elevate"] : []),
    "--no-first-run",
    "--no-default-browser-check",
    "--use-mock-keychain",
    "--password-store=basic",
    "--window-size=1024,780",
    `--user-data-dir=${resolvedProfileDir}`,
    ...(Array.isArray(extraArgs) ? extraArgs : []),
    safeUrl,
  ];

  // Phase 1 intentionally launches WITHOUT --remote-debugging-port or --enable-automation.
  const child = spawnFn(chosen.path, args, {
    stdio:"ignore",
    windowsHide:false,
  });
  const pidFile = path.join(resolvedProfileDir, HANDOFF_PID_FILENAME);
  if (child?.pid) {
    try { fs.writeFileSync(pidFile, JSON.stringify({ pid:child.pid, startedAt:Date.now() }), { mode:0o600 }); } catch { /* Ignore. */ }
  }

  const meta = {
    id,
    browser:chosen.id,
    name:chosen.name,
    targetUrl:safeReturnUrl,
    startUrl:safeUrl,
    targetOrigin:returnOrigin || targetOrigin,
    profileDir:resolvedProfileDir,
    ephemeral:Boolean(ephemeral),
    startedAt:Date.now(),
    status:"waiting",
  };

  let cancelled = false;
  let finishingPromise = null;
  let cleanedProfile = false;
  let watchTimer = null;
  let detectedLandingAt = 0;
  let detectedLandingUrl = "";

  const stopWatcher = () => {
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
  };

  const cleanupEphemeralProfile = () => {
    try { fs.rmSync(pidFile, { force:true }); } catch { /* Ignore. */ }
    if (!meta.ephemeral || cleanedProfile) return;
    cleanedProfile = true;
    try { fs.rmSync(resolvedProfileDir, { recursive:true, force:true }); } catch { /* Best-effort cleanup. */ }
  };

  const finish = async () => {
    stopWatcher();
    if (cancelled) throw browserError("HANDOFF_CANCELLED", "Sign-in handoff was cancelled.", 409);
    if (finishingPromise) return finishingPromise;
    meta.status = "syncing";
    finishingPromise = (async () => {
      try {
        await gracefulStopProcess(child, { platform, timeoutMs:5000, spawnFn });
        // Give the OS filesystem a short beat after Chrome exits to finish unlocking SQLite/LevelDB.
        await new Promise(r => setTimeout(r, 200));
        if (cancelled) throw browserError("HANDOFF_CANCELLED", "Sign-in handoff was cancelled.", 409);
        const origins = [...new Set([returnOrigin, targetOrigin, originOf(detectedLandingUrl)].filter(Boolean))];
        const snapshot = await readProfileFn({
          browserPath:chosen.path,
          profileDir:resolvedProfileDir,
          origins,
          spawnFn,
          connectCdp,
          platform,
        });
        const candidateUrls = [
          ...(Array.isArray(snapshot?.targetUrls) ? snapshot.targetUrls : []),
          ...(detectedLandingUrl ? [detectedLandingUrl] : []),
        ];
        const landingUrl = pickHandoffLandingUrl(candidateUrls, safeReturnUrl);
        meta.status = "done";
        return {
          id,
          browser:chosen.id,
          name:chosen.name,
          targetUrl:safeReturnUrl,
          startUrl:safeUrl,
          landingUrl,
          cookies:Array.isArray(snapshot?.cookies) ? snapshot.cookies : [],
          targetUrls:candidateUrls,
          localStorageByOrigin:snapshot?.localStorageByOrigin && typeof snapshot.localStorageByOrigin === "object"
            ? snapshot.localStorageByOrigin
            : {},
        };
      } finally {
        cleanupEphemeralProfile();
      }
    })();
    return finishingPromise;
  };

  const cancel = async () => {
    cancelled = true;
    stopWatcher();
    meta.status = "cancelled";
    try {
      await gracefulStopProcess(child, { platform, timeoutMs:3000, spawnFn });
    } finally {
      cleanupEphemeralProfile();
    }
    return { ok:true, cancelled:true };
  };

  if (autoDetectCompletion && pollIntervalMs > 0) {
    watchTimer = setInterval(() => {
      if (cancelled || finishingPromise) {
        stopWatcher();
        return;
      }
      const { sessionUrls, tabUrls } = readLiveSessionUrls(resolvedProfileDir);
      const completed = detectCompletedHandoffUrl({
        sessionUrls,
        tabUrls,
        startUrl:safeUrl,
        returnUrl:safeReturnUrl,
      });
      if (!completed) {
        detectedLandingAt = 0;
        detectedLandingUrl = "";
        return;
      }
      if (!detectedLandingAt) {
        detectedLandingAt = Date.now();
        detectedLandingUrl = completed;
        if (autoCompleteSettleMs > 0) return;
      } else {
        detectedLandingUrl = completed;
      }
      if (Date.now() - detectedLandingAt < Math.max(0, Number(autoCompleteSettleMs) || 0)) return;
      stopWatcher();
      void finish()
        .then(result => onAutoComplete?.(result))
        .catch(err => {
          if (!cancelled) onError?.(err);
        });
    }, Math.max(100, Number(pollIntervalMs) || 800));
    watchTimer.unref?.();
  }

  child.on?.("error", err => {
    stopWatcher();
    if (cancelled || finishingPromise) return;
    meta.status = "error";
    cleanupEphemeralProfile();
    onError?.(err);
  });

  // If the user finishes signing in and quits Chrome/Edge directly, automatically run Phase 2 sync!
  child.once?.("exit", () => {
    stopWatcher();
    if (cancelled || finishingPromise) return;
    void finish()
      .then(result => onAutoComplete?.(result))
      .catch(err => {
        if (!cancelled) onError?.(err);
      });
  });

  return {
    meta,
    child,
    finish,
    cancel,
    isActive:() => !cancelled && meta.status !== "done" && meta.status !== "error",
  };
}

module.exports = {
  AUTH_PROFILE_DIRNAME,
  GOOGLE_ACTIVE_SESSION_COOKIES,
  GOOGLE_TRANSIENT_PREAUTH_COOKIES,
  authProfileDir,
  makeEphemeralAuthProfileDir,
  hasActiveGoogleSessionCookies,
  selectStaleGoogleRejectionCookies,
  isGoogleInteractiveSignInUrl,
  isAuthOrLoginPageUrl,
  extractUrlsFromSnssBuffer,
  readLiveSessionUrls,
  detectCompletedHandoffUrl,
  cdpCookieToElectronCookie,
  cdpCookieToCdpParam,
  pickHandoffLandingUrl,
  ensureAuthProfilePreferences,
  gracefulStopProcess,
  chooseHandoffBrowser,
  readAuthProfileViaHeadlessCdp,
  startAuthHandoffSession,
};
