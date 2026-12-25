"use strict";
// Who is asking, and whether they may: this computer, a device on the same network with the code, or nobody else.
const crypto = require("crypto");
const os = require("os");
const net = require("net");
const { lanHosts } = require("../../modules/access/network-access.js");
const { URL } = require("url");
const LOCAL_ACCESS = require("../../modules/access/local-access.js");
const { CLOUD_STATE_DIRECTORY, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { PORT } = require("./options.js");
const { app } = require("./app.js");
const { current } = require("./current.js");
const { send } = require("./reply.js");

const AI_SESSION_COOKIE_PREFIX = "penecho_ai_session";
const AI_SESSION_TOKEN = crypto.randomBytes(32).toString("base64url");
// Which run of PenEcho served the page. The opening (apps/web/lines/opening.js) plays once for each, so it plays again after a restart.
const BOOT_COOKIE = `penecho-boot=${crypto.randomBytes(6).toString("base64url")}; Path=/; SameSite=Strict`;
const LOCAL_ACCESS_PIN_PATTERN = /^\d{6}$/;
const LOCAL_ACCESS_FAILURE_WINDOW_MS = 5 * 60_000;
const LOCAL_ACCESS_CLIENT_FAILURE_LIMIT = 5;
const LOCAL_ACCESS_GLOBAL_FAILURE_LIMIT = 30;
const LOCAL_ACCESS_CLIENT_COOLDOWN_MS = 30_000;
const LOCAL_ACCESS_GLOBAL_COOLDOWN_MS = 60_000;
const localAccess = LOCAL_ACCESS.createLocalAccess({ stateDirectory:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, env:process.env });
LOCAL_ACCESS.setActive(localAccess);
// Test servers that ask for it let other devices in without the code, as "open" did before.
const LOCAL_ACCESS_TEST_OPEN = process.env.NODE_ENV === "test" && process.env.PENECHO_TEST_OPEN_ACCESS === "1";
const DEVICE_COOKIE_PREFIX = "penecho_device";
let localAccessGlobalFailures = [];
let localAccessGlobalBlockedUntil = 0;
const localAccessClientFailures = new Map();
function exactWidgetParentOrigin(value) {
  if (typeof value !== "string" || value.length > 256) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash || !isLoopbackHostname(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
function isLoopback(address) { return address === "::1" || address === "127.0.0.1" || address === "::ffff:127.0.0.1"; }
function isLoopbackHostname(hostname) { return ["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1", "[::ffff:127.0.0.1]"].includes(String(hostname || "").toLowerCase().replace(/\.$/, "")); }
const LOCAL_HOSTNAMES = new Set([os.hostname(), `${os.hostname()}.local`].map(value => value.toLowerCase().replace(/\.$/, "")));
const LOCAL_INTERFACE_ADDRESSES = new Set();
const LOCAL_NETWORKS = new net.BlockList();
for (const entries of Object.values(os.networkInterfaces())) {
  for (const entry of entries || []) {
    const family = entry.family === 4 || entry.family === "IPv4" ? "ipv4" : entry.family === 6 || entry.family === "IPv6" ? "ipv6" : null,
      address = String(entry.address || "").split("%", 1)[0];
    if (!family || !address) continue;
    LOCAL_INTERFACE_ADDRESSES.add(address.toLowerCase());
    const prefix = Number(String(entry.cidr || "").split("/")[1]);
    if (Number.isInteger(prefix)) {
      try { LOCAL_NETWORKS.addSubnet(address, prefix, family); } catch {}
    }
  }
}
function normalizedIp(value) {
  const address = String(value || "").toLowerCase().split("%", 1)[0];
  return address.startsWith("::ffff:") && net.isIP(address.slice(7)) === 4 ? address.slice(7) : address;
}
// This computer's own addresses change (another Wi-Fi, a VPN): they are read again at most every 15 seconds.
let localInterfacesReadAt = Date.now();
function refreshLocalInterfaces() {
  if (Date.now() - localInterfacesReadAt < 15_000) return;
  localInterfacesReadAt = Date.now();
  const next = new Set();
  for (const entries of Object.values(os.networkInterfaces())) for (const entry of entries || []) { const address = String(entry.address || "").split("%", 1)[0].toLowerCase(); if (address) next.add(address); }
  for (const address of next) LOCAL_INTERFACE_ADDRESSES.add(address);
  for (const address of [...LOCAL_INTERFACE_ADDRESSES]) if (!next.has(address)) LOCAL_INTERFACE_ADDRESSES.delete(address);
}
// "This computer" (F5): the connection comes from loopback or one of this computer's own addresses, the Host header names this computer,
// and nothing forwarded it. Anything else is another device, even through a tunnel or a proxy running on this computer.
const FORWARDING_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip", "cf-connecting-ip", "x-forwarded-host", "true-client-ip", "x-client-ip", "x-cluster-client-ip", "fastly-client-ip"];
function isThisComputer(req) {
  refreshLocalInterfaces();
  const ip = normalizedIp(req?.socket?.remoteAddress);
  if (!isLoopback(ip) && !LOCAL_INTERFACE_ADDRESSES.has(ip)) return false;
  if (!isAllowedCliHost(requestHost(req)?.hostname)) return false;
  return !FORWARDING_HEADERS.some(name => req.headers[name] !== undefined);
}
// Other devices: let in only while network access is on.
function networkAllowed(req) { return isThisComputer(req) || localAccess.on(); }
// "Without a code": any device on the network may open PenEcho.
function openToNetwork() { return LOCAL_ACCESS_TEST_OPEN || (localAccess.on() && !localAccess.askCode()); }
function deviceCookieName(req) {
  const host = canonicalRequestOrigin(req)?.host.toLowerCase();
  return host ? `${DEVICE_COOKIE_PREFIX}_${crypto.createHash("sha256").update(host).digest("hex").slice(0, 12)}` : null;
}
function cookieValue(req, name) {
  if (!name) return null;
  const cookie = String(req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : null;
}
// A device this PenEcho remembers (it typed the code, or scanned a key, within 90 days of last being seen). New code forgets them all.
function rememberedDevice(req) {
  const token = cookieValue(req, deviceCookieName(req));
  const known = token ? localAccess.recognize(token) : null;
  return known ? { ...known, token } : null;
}
function deviceCookie(req, token, maxAgeSeconds = localAccess.DEVICE_DAYS * 86_400) {
  const name = deviceCookieName(req);
  if (!name) return null;
  const secure = canonicalRequestOrigin(req)?.protocol === "https:" ? "; Secure" : "";
  return `${name}=${token}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict${secure}`;
}
// May this request use PenEcho? This computer always; another device while network access is on, with the code done (remembered) or Without a code.
function hasAccess(req) {
  if (isThisComputer(req)) return true;
  if (!localAccess.on()) return false;
  return openToNetwork() || Boolean(rememberedDevice(req));
}
// Needs no page session at all (what "open" meant before): this computer, or every device Without a code.
function noSessionNeeded(req) { return isThisComputer(req) || (localAccess.on() && openToNetwork()); }
function isLanClient(address) {
  const ip = normalizedIp(address), version = net.isIP(ip);
  if (!version) return false;
  if (isLoopback(ip)) return true;
  return LOCAL_NETWORKS.check(ip, version === 4 ? "ipv4" : "ipv6");
}
function isAllowedCliHost(hostname) {
  const value = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "").split("%", 1)[0];
  return isLoopbackHostname(value) || LOCAL_HOSTNAMES.has(value) || LOCAL_INTERFACE_ADDRESSES.has(value);
}
function requestHost(req) {
  const value = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  if (!value || value.includes("/") || value.includes("\\") || value.includes("@")) return null;
  try {
    const url = new URL(`http://${value}`);
    return url.pathname === "/" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}
function hostMatchesOrigin(host, origin) {
  if (!host || !origin || host.hostname.toLowerCase() !== origin.hostname.toLowerCase()) return false;
  if (origin.port) return host.port === origin.port;
  const defaultPort = origin.protocol === "https:" ? "443" : "80";
  return !host.port || host.port === defaultPort;
}
function canonicalRequestOrigin(req) {
  const host = requestHost(req);
  if (!host) return null;
  if (!current.LOCAL_CLI) return new URL(`http://${host.host}`);
  return isAllowedCliHost(host.hostname) ? new URL(`http://${host.host}`) : null;
}
function aiSessionCookieName(req) {
  const host = canonicalRequestOrigin(req)?.host.toLowerCase();
  if (!host) return null;
  return `${AI_SESSION_COOKIE_PREFIX}_${crypto.createHash("sha256").update(host).digest("hex").slice(0, 12)}`;
}
function matchesAiSessionToken(value) {
  if (typeof value !== "string") return false;
  const actual = Buffer.from(value), expected = Buffer.from(AI_SESSION_TOKEN);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function hasAiSession(req) {
  const header = req.headers["x-penecho-session"];
  if (!Array.isArray(header) && matchesAiSessionToken(header)) return true;
  const name = aiSessionCookieName(req);
  if (!name) return false;
  const cookie = String(req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  if (!cookie) return false;
  return matchesAiSessionToken(cookie.slice(name.length + 1));
}
function browserRequestError(req) {
  const host = requestHost(req), expectedOrigin = canonicalRequestOrigin(req), originText = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  if (!expectedOrigin) return "AI requests require the configured PenEcho host.";
  let origin;
  try { origin = new URL(originText); } catch { return "AI requests require the PenEcho page origin."; }
  const sameOrigin = isLoopbackHostname(host.hostname) ? isLoopbackHostname(origin.hostname) && hostMatchesOrigin(host, origin) : origin.origin === expectedOrigin.origin;
  if (!sameOrigin || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return "AI requests require the PenEcho page origin.";
  if (!networkAllowed(req)) return "PenEcho is not open to other devices.";
  if (!noSessionNeeded(req) && !(hasAiSession(req) && hasAccess(req))) return "PenEcho access has expired. Refresh the page and unlock it again.";
  return null;
}
function cloudBrowserRequestError(req, requireOrigin = false) {
  const host=requestHost(req),expectedOrigin=canonicalRequestOrigin(req);
  if(!networkAllowed(req)||!hasAccess(req))return"Refresh this PenEcho page and try again.";
  if(!expectedOrigin||!isLanClient(req.socket.remoteAddress)||!isAllowedCliHost(host?.hostname)||!hasAiSession(req))return"Refresh this PenEcho page and try again.";
  if(!requireOrigin)return null;
  const originText=typeof req.headers.origin==="string"?req.headers.origin.trim():"";
  let origin;
  try { origin=new URL(originText); } catch { return"Refresh this PenEcho page and try again."; }
  const sameOrigin=isLoopbackHostname(host.hostname)?isLoopbackHostname(origin.hostname)&&hostMatchesOrigin(host,origin):origin.origin===expectedOrigin.origin;
  if(!sameOrigin||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)return"Refresh this PenEcho page and try again.";
  return null;
}
function providerBrowserRequestError(req, provider) {
  if (provider?.local && !isAllowedCliHost(requestHost(req)?.hostname)) return "AI requests require the configured PenEcho host.";
  return browserRequestError(req);
}
function publicFetchRequestError(req) {
  const expectedOrigin = canonicalRequestOrigin(req);
  if (!expectedOrigin) return "Public data requests require the configured PenEcho host.";
  if (!networkAllowed(req)) return "PenEcho is not open to other devices.";
  const authenticated = hasAiSession(req) && hasAccess(req);
  if (!noSessionNeeded(req) && !authenticated) return "PenEcho access has expired. Refresh the page and unlock it again.";
  // Sandboxed widget messages can trigger a same-origin GET without an Origin
  // header and with Sec-Fetch-Site omitted by some browser versions. The
  // explicit per-process session header is sufficient authorization here; a
  // third-party page cannot set it without both knowing the token and passing
  // the browser's CORS preflight.
  if (authenticated) return null;
  if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "same-origin") return null;
  return browserRequestError(req);
}
function sharedCanvasReadError(req) {
  const host=requestHost(req),expectedOrigin=canonicalRequestOrigin(req);
  if(!host||!expectedOrigin)return"Canvas storage requires the configured PenEcho host.";
  if(!networkAllowed(req))return"PenEcho is not open to other devices.";
  if(!noSessionNeeded(req)&&!(hasAiSession(req)&&hasAccess(req)))return"PenEcho access has expired. Refresh the page and unlock it again.";
  return null;
}
function localAccessRequestError(req, requireOrigin = false) {
  const host=requestHost(req),expectedOrigin=canonicalRequestOrigin(req);
  if(!networkAllowed(req))return"PenEcho is not open to other devices.";
  if(!expectedOrigin||!isLanClient(req.socket.remoteAddress)||!isAllowedCliHost(host?.hostname))return"This PenEcho server is not available from this address.";
  if(!requireOrigin)return null;
  const originText=typeof req.headers.origin==="string"?req.headers.origin.trim():"";
  let origin;
  try { origin=new URL(originText); } catch { return"Refresh this PenEcho page and try again."; }
  if(origin.origin!==expectedOrigin.origin||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)return"Refresh this PenEcho page and try again.";
  return null;
}
// Routes for Settings → Other devices: this computer's own page only (not another site's page in its browser, which cannot read
// the answers anyway, but must not even trigger them).
function thisComputerPageError(req) {
  if (!isThisComputer(req)) return "This is only on the computer running PenEcho.";
  const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (site && !["same-origin", "none"].includes(site)) return "Open this from PenEcho's own page.";
  const originText = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  if (originText) { try { if (new URL(originText).origin !== canonicalRequestOrigin(req)?.origin) return "Open this from PenEcho's own page."; } catch { return "Open this from PenEcho's own page."; } }
  return null;
}
// The addresses another device on the local network can open (none when PenEcho listens on this computer only).
function localNetworkAddresses() {
  const address = app.server.address(), port = typeof address === "object" && address ? address.port : PORT;
  const host = String(process.env.HOST || "0.0.0.0").trim();
  // Tests name the addresses another device would use.
  if (process.env.NODE_ENV === "test" && process.env.PENECHO_TEST_LAN_HOSTS) return process.env.PENECHO_TEST_LAN_HOSTS.split(",").filter(ip => net.isIP(ip)).map(ip => `http://${ip}:${port}`);
  if (isLoopbackHostname(host)) return [];
  return (["0.0.0.0", "::"].includes(host) ? lanHosts() : [host]).map(ip => `http://${net.isIP(ip) === 6 ? `[${ip}]` : ip}:${port}`);
}
function localNetworkView() {
  const view = localAccess.view();
  return { on:view.on, askCode:view.askCode, code:view.code, codeFromEnvironment:view.codeFromEnvironment, codeLocked:view.codeLocked, wrongCodes:view.wrongCodes, addresses:localNetworkAddresses(), devices:view.devices };
}
function networkAddressFor(req, wanted) {
  const addresses = localNetworkAddresses();
  return addresses.find(address => address === wanted) || addresses[0] || null;
}
// What a QR may carry: an address of this PenEcho, its first page, and at most its one-time key.
function qrTarget(req, value) {
  let target;
  try { target = new URL(String(value || "")); } catch { return null; }
  if (target.protocol !== "http:" || target.username || target.password || target.hash || target.pathname !== "/" || !localNetworkAddresses().includes(target.origin)) return null;
  const keys = [...target.searchParams.keys()];
  if (keys.length > 1 || (keys.length === 1 && (keys[0] !== "k" || !/^[A-Za-z0-9_-]{16,64}$/.test(target.searchParams.get("k"))))) return null;
  return target.href;
}
function aiSessionCookie(req) {
  const name = aiSessionCookieName(req);
  if (!name) return null;
  const secure = canonicalRequestOrigin(req)?.protocol === "https:" ? "; Secure" : "";
  return `${name}=${AI_SESSION_TOKEN}; Path=/; HttpOnly; SameSite=Strict${secure}`;
}
function localAccessClientKey(req) {
  return normalizedIp(req.socket.remoteAddress) || "unknown";
}
function activeFailureTimes(values, now=Date.now()) {
  return values.filter(value=>Number.isFinite(value)&&now-value<LOCAL_ACCESS_FAILURE_WINDOW_MS);
}
function localAccessCooldown(req, now=Date.now()) {
  localAccessGlobalFailures=activeFailureTimes(localAccessGlobalFailures,now);
  const key=localAccessClientKey(req),entry=localAccessClientFailures.get(key);
  if(entry) {
    entry.failures=activeFailureTimes(entry.failures,now);
    if(!entry.failures.length&&entry.blockedUntil<=now)localAccessClientFailures.delete(key);
  }
  const blockedUntil=Math.max(localAccessGlobalBlockedUntil,entry?.blockedUntil||0);
  return blockedUntil>now?Math.ceil((blockedUntil-now)/1000):0;
}
function registerLocalAccessFailure(req, now=Date.now()) {
  const key=localAccessClientKey(req),entry=localAccessClientFailures.get(key)||{failures:[],blockedUntil:0};
  entry.failures=activeFailureTimes(entry.failures,now);
  entry.failures.push(now);
  if(entry.failures.length>=LOCAL_ACCESS_CLIENT_FAILURE_LIMIT)entry.blockedUntil=Math.max(entry.blockedUntil,now+LOCAL_ACCESS_CLIENT_COOLDOWN_MS);
  localAccessClientFailures.set(key,entry);
  localAccessGlobalFailures=activeFailureTimes(localAccessGlobalFailures,now);
  localAccessGlobalFailures.push(now);
  if(localAccessGlobalFailures.length>=LOCAL_ACCESS_GLOBAL_FAILURE_LIMIT)localAccessGlobalBlockedUntil=Math.max(localAccessGlobalBlockedUntil,now+LOCAL_ACCESS_GLOBAL_COOLDOWN_MS);
  return localAccessCooldown(req,now);
}
// Every wrong code so far is forgotten: the code or who may open PenEcho was just changed on this computer.
function forgetAccessFailures() { localAccessGlobalFailures = []; localAccessGlobalBlockedUntil = 0; localAccessClientFailures.clear(); }
function clearLocalAccessFailures(req) {
  localAccessClientFailures.delete(localAccessClientKey(req));
}
// For another device the mode is never "undecided": the code ("pin"), or "open" Without a code. This computer is always unlocked.
function localAccessStatus(req) {
  const thisComputer=isThisComputer(req),unlocked=hasAccess(req);
  return {
    mode:openToNetwork()?"open":"pin",
    setupRequired:false,
    unlocked,
    thisComputer,
    codeLocked:!unlocked&&localAccess.codeLocked(),
    cooldownSeconds:!unlocked?localAccessCooldown(req):0,
    resetsOnRestart:false,
  };
}
// The page session (and, for a device, its remembered-device cookie, renewed for another 90 days when it is used).
function localAccessResponse(req,res,code,data,extraCookies=[]) {
  const cookies=[aiSessionCookie(req),...extraCookies].filter(Boolean),device=!isThisComputer(req)&&!extraCookies.length?rememberedDevice(req):null;
  if(device?.renew)cookies.push(deviceCookie(req,device.token));
  return send(res,code,{...data,accessSessionToken:AI_SESSION_TOKEN},"application/json; charset=utf-8",cookies.length?{"Set-Cookie":cookies}:{});
}
// Connections from other devices (pages, keep-alive, live sockets) are closed when network access is turned off, when a code becomes
// needed again, or on New code: what they were let in with no longer holds, and they must come back through the checks.
// A socket that has also carried this computer's own request (a proxy on this computer reusing it) is left alone; only a connection
// from this computer's own address can do that, and every request on it is checked anyway.
const otherDeviceSockets = new Set(), thisComputerSockets = new WeakSet();
function noteOtherDevice(req) {
  const socket = req.socket;
  if (!socket || thisComputerSockets.has(socket)) return;
  if (isThisComputer(req)) { thisComputerSockets.add(socket); otherDeviceSockets.delete(socket); return; }
  if (otherDeviceSockets.has(socket)) return;
  otherDeviceSockets.add(socket);
  socket.once("close", () => otherDeviceSockets.delete(socket));
}
{
  let before = localAccess.view();
  localAccess.onChange(now => {
    const cut = (before.on && !now.on) || (!before.askCode && now.askCode) || before.code !== now.code || now.devices.length < before.devices.length;
    before = now;
    if (cut) for (const socket of [...otherDeviceSockets]) { otherDeviceSockets.delete(socket); socket.destroy(); }
  });
}

module.exports = { AI_SESSION_TOKEN, BOOT_COOKIE, LOCAL_ACCESS_PIN_PATTERN, localAccess, isLoopback, isLoopbackHostname, LOCAL_INTERFACE_ADDRESSES, normalizedIp, isThisComputer, networkAllowed, rememberedDevice, deviceCookie, hasAccess, noSessionNeeded, isLanClient, isAllowedCliHost, requestHost, canonicalRequestOrigin, matchesAiSessionToken, hasAiSession, browserRequestError, cloudBrowserRequestError, providerBrowserRequestError, publicFetchRequestError, sharedCanvasReadError, localAccessRequestError, thisComputerPageError, localNetworkAddresses, localNetworkView, networkAddressFor, qrTarget, aiSessionCookie, localAccessClientKey, localAccessCooldown, registerLocalAccessFailure, forgetAccessFailures, clearLocalAccessFailures, localAccessStatus, localAccessResponse, exactWidgetParentOrigin, noteOtherDevice };
