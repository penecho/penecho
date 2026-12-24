"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MARKET_CATEGORIES = Object.freeze([
  "coding", "design", "writing", "research", "finance", "study", "data", "other",
]);
const MARKET_LICENSES = Object.freeze([
  "MIT", "Apache-2.0", "CC-BY-4.0", "CC0-1.0",
]);
const SLUG_RE = /^[a-z0-9-]{2,64}$/;
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const UPDATES_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

function defaultCloudOrigin(cloudShare) {
  const envOrigin = normalizeOrigin(process.env.PENECHO_WORKFLOW_MARKET_ORIGIN)
    || normalizeOrigin(process.env.PENECHO_CLOUD_ORIGIN);
  if (envOrigin) return envOrigin;
  try {
    const fromAccount = normalizeOrigin(cloudShare?.accountView?.()?.origin);
    if (fromAccount) return fromAccount;
  } catch { /* Fall back to default origin. */ }
  const env = String(process.env.PENECHO_CLOUD_ENV || "prod").trim().toLowerCase();
  return env === "uat" ? "https://internaltest.penecho.ai" : "https://penecho.ai";
}

function readCloudDeviceConfig(stateDir) {
  if (!stateDir) return null;
  try {
    const raw = fs.readFileSync(path.join(stateDir, "cloud-device.json"), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function extractSha256Header(headers) {
  if (!headers || typeof headers.get !== "function") return "";
  const rawEtag = String(headers.get("etag") || "").trim();
  const cleanedEtag = rawEtag.replace(/^W\//i, "").replace(/^"+|"+$/g, "").trim();
  if (SHA256_RE.test(cleanedEtag)) return cleanedEtag.toLowerCase();
  const rawHeader = String(headers.get("x-workflow-sha256") || "").trim();
  if (SHA256_RE.test(rawHeader)) return rawHeader.toLowerCase();
  return "";
}

function sha256Equal(a, b) {
  const bufA = Buffer.from(String(a || "").toLowerCase(), "utf8");
  const bufB = Buffer.from(String(b || "").toLowerCase(), "utf8");
  if (bufA.length !== 64 || bufB.length !== 64) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function applyLicenseToBundle(bundle, license) {
  if (!bundle || !Array.isArray(bundle.files) || !license) return bundle;
  const files = bundle.files.map(file => {
    if (file.path !== "workflow.md") return file;
    const text = String(file.text || "");
    const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/.exec(text);
    if (!m) return file;
    const frontLines = m[1].split(/\r?\n/);
    let replaced = false;
    const nextLines = frontLines.map(line => {
      if (/^\s*license\s*:/i.test(line)) {
        replaced = true;
        return `license: ${license}`;
      }
      return line;
    });
    if (!replaced) nextLines.push(`license: ${license}`);
    return { path: file.path, text: `---\n${nextLines.join("\n")}\n---${m[2] || "\n"}` };
  });
  return { ...bundle, files };
}

function createWorkflowMarket({
  service,
  send,
  readJson,
  failure,
  cloudShare = null,
  fetchFn = (...args) => fetch(...args),
  origin = null,
  getAuthToken = null,
  now = () => Date.now(),
} = {}) {
  const fail = (code, message, status = 400, extra = null) => {
    const err = typeof failure === "function"
      ? failure(code, message, status)
      : Object.assign(new Error(message), { code, status });
    if (extra && typeof extra === "object") Object.assign(err, extra);
    return err;
  };

  let lastUpdatesCheckAt = 0;
  let lastUpdatesHave = "";
  let lastUpdates = [];

  function resolveOrigin() {
    if (typeof origin === "function") {
      const value = normalizeOrigin(origin());
      if (value) return value;
    } else if (typeof origin === "string" && origin.trim()) {
      const value = normalizeOrigin(origin);
      if (value) return value;
    }
    return defaultCloudOrigin(cloudShare);
  }

  function resolveCloudStateDir() {
    if (process.env.PENECHO_CLOUD_STATE_DIR) return path.resolve(process.env.PENECHO_CLOUD_STATE_DIR);
    if (process.env.PENECHO_STATE_DIR) return path.resolve(process.env.PENECHO_STATE_DIR);
    if (service?.store?.directory) return path.dirname(service.store.directory);
    return path.join(os.homedir(), ".penecho");
  }

  function resolveAuthToken() {
    if (typeof getAuthToken === "function") return String(getAuthToken() || "").trim();
    if (process.env.PENECHO_WORKFLOW_MARKET_TOKEN) return String(process.env.PENECHO_WORKFLOW_MARKET_TOKEN).trim();
    if (cloudShare && typeof cloudShare.getAccountToken === "function") {
      const direct = String(cloudShare.getAccountToken() || "").trim();
      if (direct) return direct;
    }
    if (cloudShare && typeof cloudShare.accountView === "function") {
      try {
        const view = cloudShare.accountView();
        if (view && view.signedIn === false) return "";
      } catch { /* Fall through to config file check. */ }
    }
    const cfg = readCloudDeviceConfig(resolveCloudStateDir());
    if (!cfg || typeof cfg.accountToken !== "string" || !cfg.accountToken.trim()) return "";
    if (cfg.accountExpiresAt) {
      const expiresAt = Date.parse(cfg.accountExpiresAt);
      if (Number.isFinite(expiresAt) && expiresAt <= now()) return "";
    }
    return cfg.accountToken.trim();
  }

  function requireWorkflows() {
    if (!service?.workflows) throw fail("NO_WORKFLOWS", "Workflows run in PenEcho on a computer.", 409);
    return service.workflows;
  }

  function syncActiveProjects() {
    const wf = service?.workflows;
    if (!wf) return;
    for (const p of service?.store?.projects || []) {
      if (p?.docsPath) {
        try { wf.syncActiveForProject(p.docsPath); } catch { /* Best effort. */ }
      }
    }
    service?.changedState?.();
  }

  async function readCappedBytes(response, maxBytes = MAX_DOWNLOAD_BYTES) {
    const lengthHeader = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
      try { await response.body?.cancel?.(); } catch { /* Ignore. */ }
      throw fail("BUNDLE_TOO_LARGE", "This workflow bundle is larger than the 2 MB download limit. Nothing was installed.", 400);
    }
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          total += buf.length;
          if (total > maxBytes) {
            try { await reader.cancel(); } catch { /* Ignore. */ }
            throw fail("BUNDLE_TOO_LARGE", "This workflow bundle is larger than the 2 MB download limit. Nothing was installed.", 400);
          }
          chunks.push(buf);
        }
      } finally {
        try { reader.releaseLock(); } catch { /* Ignore. */ }
      }
      return Buffer.concat(chunks, total);
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw fail("BUNDLE_TOO_LARGE", "This workflow bundle is larger than the 2 MB download limit. Nothing was installed.", 400);
    }
    return buf;
  }

  async function cloudFetch(pathname, { method = "GET", body, token = "", timeoutMs = DOWNLOAD_TIMEOUT_MS } = {}) {
    const base = resolveOrigin();
    const url = `${base}${pathname}`;
    const headers = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    try {
      return await fetchFn(url, {
        method,
        redirect: "error",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw fail("CLOUD_TIMEOUT", "PenEcho Cloud took too long to answer. Try again in a moment.", 504);
      }
      throw fail("CLOUD_UNREACHABLE", "PenEcho Cloud could not be reached. Check your connection and try again.", 503);
    }
  }

  async function cloudJson(pathname, opts = {}) {
    const response = await cloudFetch(pathname, opts);
    const bytes = await readCappedBytes(response, MAX_DOWNLOAD_BYTES);
    let data = null;
    try { data = bytes.length ? JSON.parse(bytes.toString("utf8")) : null; } catch { data = null; }
    if (!response.ok) {
      if (response.status === 401 && opts.token) {
        throw fail("SIGN_IN", data?.message || "Sign in to PenEcho Cloud first.", 401);
      }
      const message = data?.message || data?.error || `PenEcho Cloud answered HTTP ${response.status}.`;
      const code = typeof data?.error === "string" && data.error ? data.error : "CLOUD_FAILED";
      const status = response.status >= 400 && response.status < 600 ? response.status : 502;
      throw fail(code, message, status, Array.isArray(data?.errors) ? { errors: data.errors } : null);
    }
    return data || {};
  }

  async function handle(parts, method, req, res, url) {
    if (!Array.isArray(parts) || parts[0] !== "workflows") return false;
    const second = parts[1] ? decodeURIComponent(parts[1]) : "";
    const third = parts[2] ? decodeURIComponent(parts[2]) : "";

    // GET /workflows/market?query=&category=&sort=&cursor=
    if (parts.length === 2 && second === "market" && method === "GET") {
      const qs = new URLSearchParams();
      for (const key of ["query", "category", "sort", "cursor"]) {
        const val = url?.searchParams?.get(key);
        if (val) qs.set(key, val);
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const data = await cloudJson(`/api/v1/workflows${suffix}`);
      return send(res, 200, {
        items: Array.isArray(data.items) ? data.items : [],
        nextCursor: data.nextCursor || null,
        cloudOrigin: resolveOrigin(),
      });
    }

    // GET /workflows/market/mine
    if (parts.length === 3 && second === "market" && third === "mine" && method === "GET") {
      const token = resolveAuthToken();
      if (!token) throw fail("SIGN_IN", "Sign in to PenEcho Cloud first.", 401);
      const data = await cloudJson("/api/v1/workflows/mine", { token });
      return send(res, 200, {
        items: Array.isArray(data.items) ? data.items : [],
        cloudOrigin: resolveOrigin(),
      });
    }

    // POST /workflows/market/install { slug, version }
    if (parts.length === 3 && second === "market" && third === "install" && method === "POST") {
      const wf = requireWorkflows();
      const body = await readJson(req, 8 * 1024) || {};
      const slug = String(body.slug || "").trim();
      const version = String(body.version || "").trim();
      if (!SLUG_RE.test(slug)) throw fail("BAD_SLUG", "That is not a valid workflow slug.", 400);
      if (version && !VERSION_RE.test(version)) throw fail("BAD_VERSION", "That is not a valid workflow version.", 400);

      const query = version ? `?version=${encodeURIComponent(version)}` : "";
      const response = await cloudFetch(`/api/v1/workflows/${encodeURIComponent(slug)}/bundle${query}`, {
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
      });
      if (!response.ok) {
        const errBytes = await readCappedBytes(response, 64 * 1024).catch(() => Buffer.alloc(0));
        let errData = null;
        try { errData = errBytes.length ? JSON.parse(errBytes.toString("utf8")) : null; } catch { errData = null; }
        throw fail(
          errData?.error || "DOWNLOAD_FAILED",
          errData?.message || `Could not download workflow "${slug}" (HTTP ${response.status}).`,
          response.status >= 400 && response.status < 600 ? response.status : 502,
        );
      }

      const rawBytes = await readCappedBytes(response, MAX_DOWNLOAD_BYTES);
      const expectedSha = extractSha256Header(response.headers);
      if (!expectedSha) {
        throw fail("MISSING_CHECKSUM", "PenEcho Cloud did not send a valid bundle checksum. Nothing was installed.", 502);
      }
      const actualSha = crypto.createHash("sha256").update(rawBytes).digest("hex");
      if (!sha256Equal(expectedSha, actualSha)) {
        throw fail("SHA_MISMATCH", "The downloaded workflow bundle did not match its checksum. Nothing was installed.", 502);
      }

      let bundle;
      try {
        bundle = JSON.parse(rawBytes.toString("utf8"));
      } catch {
        throw fail("INVALID_BUNDLE", "The downloaded workflow file is not valid JSON. Nothing was installed.", 400);
      }
      if (!bundle || typeof bundle !== "object" || String(bundle.id || "") !== slug) {
        throw fail("INVALID_BUNDLE", "The downloaded workflow id does not match what you asked to install. Nothing was installed.", 400);
      }

      const check = wf.validateBundle(bundle);
      if (!check.ok) {
        throw fail("INVALID_BUNDLE", check.errors[0]?.message || "This workflow bundle is invalid. Nothing was installed.", 400, { errors: check.errors });
      }

      const installed = wf.install(bundle, {
        to: "market",
        source: {
          slug,
          version: String(bundle.version || version || ""),
          sha256: actualSha,
          installedAt: new Date(now()).toISOString(),
        },
      });
      syncActiveProjects();
      return send(res, 200, {
        workflow: installed.workflow || installed,
        flags: check.flags || [],
        ...wf.snapshot(),
      });
    }

    // GET /workflows/market/:slug
    if (parts.length === 3 && second === "market" && method === "GET") {
      if (!SLUG_RE.test(third)) throw fail("BAD_SLUG", "That is not a valid workflow slug.", 400);
      const data = await cloudJson(`/api/v1/workflows/${encodeURIComponent(third)}`);
      return send(res, 200, {
        workflow: data.workflow || data,
        cloudOrigin: resolveOrigin(),
      });
    }

    // POST /workflows/import { bundle }
    if (parts.length === 2 && second === "import" && method === "POST") {
      const wf = requireWorkflows();
      const rawBody = await readJson(req, MAX_DOWNLOAD_BYTES);
      const bundle = rawBody && typeof rawBody === "object" && rawBody.bundle && typeof rawBody.bundle === "object"
        ? rawBody.bundle
        : rawBody;
      const check = wf.validateBundle(bundle);
      if (!check.ok) {
        throw fail("INVALID_BUNDLE", check.errors[0]?.message || "This workflow file is invalid. Nothing was imported.", 400, { errors: check.errors });
      }
      const installed = wf.install(bundle, { to: "mine" });
      syncActiveProjects();
      return send(res, 200, {
        workflow: installed.workflow || installed,
        flags: check.flags || [],
        ...wf.snapshot(),
      });
    }

    // GET /workflows/updates
    if (parts.length === 2 && second === "updates" && method === "GET") {
      const wf = requireWorkflows();
      const rules = wf.getRules();
      if (!rules.checkUpdates) {
        return send(res, 200, { updates: [], checked: false, skipped: "disabled" });
      }
      const installedMarket = wf.listAll().filter(rec => rec.source === "market" && !rec.customised && rec.valid && rec.workflow);
      if (!installedMarket.length) {
        wf.setUpdates({});
        return send(res, 200, { updates: [], checked: true });
      }
      const bySlug = new Map();
      const haveEntries = [];
      for (const rec of installedMarket) {
        const slug = String(rec.sourceMeta?.slug || rec.id || "").trim();
        const ver = String(rec.sourceMeta?.version || rec.workflow?.version || "").trim();
        if (!SLUG_RE.test(slug) || !VERSION_RE.test(ver) || bySlug.has(slug)) continue;
        bySlug.set(slug, rec.id);
        haveEntries.push(`${slug}@${ver}`);
        if (haveEntries.length >= 50) break;
      }
      if (!haveEntries.length) {
        wf.setUpdates({});
        return send(res, 200, { updates: [], checked: true });
      }
      const haveParam = haveEntries.join(",");
      const force = url?.searchParams?.get("force") === "1" || url?.searchParams?.get("open") === "1";
      const t = now();
      if (!force && lastUpdatesCheckAt > 0 && (t - lastUpdatesCheckAt) < UPDATES_TTL_MS && lastUpdatesHave === haveParam) {
        return send(res, 200, { updates: lastUpdates, checked: false, cached: true });
      }
      const data = await cloudJson(`/api/v1/workflows/updates?have=${encodeURIComponent(haveParam)}`);
      const rawUpdates = Array.isArray(data.updates) ? data.updates : [];
      const map = {};
      const updates = rawUpdates.map(u => {
        const localId = bySlug.get(u.slug) || u.slug;
        const latest = u.latest || u.version || "";
        if (localId && latest) {
          map[localId] = {
            slug: u.slug,
            have: u.have || "",
            version: latest,
            sha256: u.sha256 || "",
            publishedAt: u.publishedAt || null,
          };
        }
        return { ...u, id: localId, latest, version: latest };
      });
      wf.setUpdates(map);
      service?.changedState?.();
      lastUpdatesCheckAt = t;
      lastUpdatesHave = haveParam;
      lastUpdates = updates;
      return send(res, 200, { updates, checked: true });
    }

    // GET /workflows/:id/export
    if (parts.length === 3 && third === "export" && method === "GET") {
      const wf = requireWorkflows();
      const bundle = wf.exportBundle(second);
      const filename = `${bundle.id}-${bundle.version}.workflow.json`.replace(/[^A-Za-z0-9._-]+/g, "-");
      const json = `${JSON.stringify(bundle, null, 2)}\n`;
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      });
      res.end(json);
      return true;
    }

    // POST /workflows/:id/publish { category, license }
    if (parts.length === 3 && third === "publish" && method === "POST") {
      const wf = requireWorkflows();
      const token = resolveAuthToken();
      if (!token) throw fail("SIGN_IN", "Sign in to PenEcho Cloud first.", 401);
      const body = await readJson(req, 16 * 1024) || {};
      const category = String(body.category || "").trim();
      const license = String(body.license || "").trim();
      if (!MARKET_CATEGORIES.includes(category)) {
        throw fail("BAD_CATEGORY", `Choose one of these categories: ${MARKET_CATEGORIES.join(", ")}.`, 400);
      }
      if (!MARKET_LICENSES.includes(license)) {
        throw fail("BAD_LICENSE", `Choose one of these licences: ${MARKET_LICENSES.join(", ")}.`, 400);
      }
      const exported = applyLicenseToBundle(wf.exportBundle(second), license);
      const check = wf.validateBundle(exported);
      if (!check.ok) {
        throw fail("INVALID_BUNDLE", check.errors[0]?.message || "Fix this workflow before publishing.", 400, { errors: check.errors });
      }
      const created = await cloudJson("/api/v1/workflows", {
        method: "POST",
        token,
        body: { bundle: exported, category, license },
      });
      return send(res, 201, {
        ...created,
        cloudOrigin: resolveOrigin(),
      });
    }

    return false;
  }

  return {
    handle,
    resolveOrigin,
    resolveAuthToken,
    resetUpdatesCache() {
      lastUpdatesCheckAt = 0;
      lastUpdatesHave = "";
      lastUpdates = [];
    },
  };
}

module.exports = {
  createWorkflowMarket,
  MARKET_CATEGORIES,
  MARKET_LICENSES,
  MAX_DOWNLOAD_BYTES,
  DOWNLOAD_TIMEOUT_MS,
  UPDATES_TTL_MS,
};
