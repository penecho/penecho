#!/usr/bin/env node
"use strict";

// One-command isolated seeded PenEcho scratch server for live UI and performance checks.
// Run: node tooling/dev/dev-sandbox.cjs [--preset=lines-rich|canvas-widgets|option-b-scale] [--port=0] [--live-agents=0] [--ttl-sec=300] [--keep] [--run "<cmd>"]

const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { addExample } = require("../../modules/projects/examples.js");
const F = require("../../modules/projects/format.js"), { buildPagesIfNeeded } = require("../../apps/server/pages.js");

const REPO_ROOT = path.resolve(__dirname, "../..");
const PUBLIC_DIR = path.join(REPO_ROOT, "public");
const SANDBOX_BASE = path.join(REPO_ROOT, ".tmp-sandbox");

const PRESETS = Object.freeze(["lines-rich", "canvas-widgets", "option-b-scale", "permission-card"]);
const MAX_LIVE_AGENTS = 12;
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_TTL_SEC = Math.floor(MAX_TIMEOUT_MS / 1000);
const SANDBOX_ISOLATED_ENV_KEYS = Object.freeze([
  "PENECHO_STATE_DIR",
  "PENECHO_CLOUD_STATE_DIR",
  "PENECHO_CLOUD_ORIGIN",
  "PENECHO_CLOUD_ENV",
  "PENECHO_WORKFLOW_MARKET_ORIGIN",
  "PENECHO_WORKFLOW_MARKET_TOKEN",
]);
const META_FILENAME = ".sandbox-meta.json";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const FORWARDING_HEADERS = Object.freeze([
  "x-forwarded-for",
  "forwarded",
  "x-real-ip",
  "cf-connecting-ip",
  "x-forwarded-host",
  "true-client-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "fastly-client-ip",
]);
const SANDBOX_PATH_KEYS = new Set([
  "docsPath",
  "codePath",
  "addCodePath",
  "removeCodePath",
  "codePaths",
  "folder",
  "docsBase",
  "rootDir",
  "projectDir",
  "targetDir",
  "sourcePath",
]);

const activeSandboxes = new Map();
let processHooksInstalled = false;

function cleanupAllActiveSync() {
  for (const [dir, entry] of [...activeSandboxes]) {
    activeSandboxes.delete(dir);
    try { entry.cleanupSync(); } catch {}
  }
}

function onProcessExit() {
  cleanupAllActiveSync();
}

function onUncaughtException(err) {
  cleanupAllActiveSync();
  const others = process.listeners("uncaughtException").filter(fn => fn !== onUncaughtException);
  if (others.length === 0) {
    process.stderr.write(`${err?.stack || err}\n`);
    process.exit(1);
  }
}

function onUnhandledRejection(reason) {
  cleanupAllActiveSync();
  const others = process.listeners("unhandledRejection").filter(fn => fn !== onUnhandledRejection);
  if (others.length === 0) {
    process.stderr.write(`${reason?.stack || reason}\n`);
    process.exit(1);
  }
}

function installProcessHooks() {
  if (processHooksInstalled) return;
  processHooksInstalled = true;
  process.on("exit", onProcessExit);
  process.on("uncaughtException", onUncaughtException);
  process.on("unhandledRejection", onUnhandledRejection);
}

function uninstallProcessHooks() {
  if (!processHooksInstalled || activeSandboxes.size > 0) return;
  processHooksInstalled = false;
  process.removeListener("exit", onProcessExit);
  process.removeListener("uncaughtException", onUncaughtException);
  process.removeListener("unhandledRejection", onUnhandledRejection);
}

function registerActiveSandbox(rootDir, cleanupSync) {
  activeSandboxes.set(rootDir, { rootDir, cleanupSync });
  installProcessHooks();
}

function unregisterActiveSandbox(rootDir) {
  activeSandboxes.delete(rootDir);
  uninstallProcessHooks();
}

function validateLoopbackHost(rawHost) {
  if (typeof rawHost !== "string" || !rawHost.trim()) {
    throw new Error("Invalid --host value: sandbox server must bind to a loopback address (127.0.0.1, localhost, ::1, or [::1]).");
  }
  const trimmed = rawHost.trim();
  const lower = trimmed.toLowerCase();
  if (!LOOPBACK_HOSTS.has(lower)) {
    throw new Error(`Invalid host ${JSON.stringify(rawHost)}: sandbox server must bind to a loopback address (127.0.0.1, localhost, ::1, or [::1]).`);
  }
  return lower === "localhost" ? "localhost" : trimmed;
}

function normalizedIp(value) {
  const address = String(value || "").toLowerCase().split("%", 1)[0];
  return address.startsWith("::ffff:") && net.isIP(address.slice(7)) === 4
    ? address.slice(7)
    : address;
}

function isLoopbackIp(address) {
  const ip = normalizedIp(address);
  return ip === "127.0.0.1" || ip === "::1";
}

function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  return LOOPBACK_HOSTS.has(clean);
}

function parseRequestHost(req) {
  const value = typeof req?.headers?.host === "string" ? req.headers.host.trim() : "";
  if (!value || value.includes("/") || value.includes("\\") || value.includes("@")) return null;
  try {
    const parsed = new URL(`http://${value}`);
    if (parsed.pathname !== "/" || parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizePathForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "darwin" || process.platform === "win32"
    ? resolved.toLowerCase()
    : resolved;
}

function expandHomePath(rawPath) {
  return String(rawPath).trim().replace(/^~(?=$|[\\/])/, () => os.homedir());
}

function resolveRealAncestor(targetPath) {
  const resolved = path.resolve(targetPath);
  let current = resolved;
  const tail = [];
  while (true) {
    try {
      const real = fs.realpathSync(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch (err) {
      if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
        const parent = path.dirname(current);
        if (parent === current) return resolved;
        tail.push(path.basename(current));
        current = parent;
        continue;
      }
      throw err;
    }
  }
}

function isPathInsideRoot(candidatePath, rootReal) {
  const cand = normalizePathForCompare(candidatePath);
  const root = normalizePathForCompare(rootReal);
  const rel = path.relative(root, cand);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function createSandboxPathError(rawPath) {
  const err = new Error(`Path ${JSON.stringify(rawPath)} is outside the sandbox root.`);
  err.status = 403;
  err.code = "SANDBOX_PATH_FORBIDDEN";
  return err;
}

function assertInsideSandbox(rawPath, sandboxRootReal) {
  if (typeof rawPath !== "string") return;
  const trimmed = rawPath.trim();
  if (!trimmed) return;
  const expanded = expandHomePath(trimmed);
  if (!path.isAbsolute(expanded)) {
    throw createSandboxPathError(rawPath);
  }
  const resolvedReal = resolveRealAncestor(expanded);
  if (!isPathInsideRoot(resolvedReal, sandboxRootReal)) {
    throw createSandboxPathError(rawPath);
  }
}

function validateSandboxBodyPaths(value, sandboxRootReal, seen = new WeakSet()) {
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) validateSandboxBodyPaths(item, sandboxRootReal, seen);
    return;
  }
  for (const [key, val] of Object.entries(value)) {
    if (SANDBOX_PATH_KEYS.has(key)) {
      if (typeof val === "string") {
        assertInsideSandbox(val, sandboxRootReal);
      } else if (Array.isArray(val)) {
        for (const entry of val) {
          if (typeof entry === "string") assertInsideSandbox(entry, sandboxRootReal);
        }
      }
    } else if (val && typeof val === "object") {
      validateSandboxBodyPaths(val, sandboxRootReal, seen);
    }
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && err.code === "ESRCH") return false;
    return true;
  }
}

function isProcessGroupAlive(pgid) {
  if (process.platform === "win32") return false;
  if (!Number.isInteger(pgid) || pgid <= 0) return false;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    if (err && err.code === "ESRCH") return false;
    return true;
  }
}

function recoverStaleSandboxes(baseDir) {
  if (!fs.existsSync(baseDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (!entry.name.startsWith("sandbox-")) continue;
    const dirPath = path.join(baseDir, entry.name);
    const metaPath = path.join(dirPath, META_FILENAME);
    if (!fs.existsSync(metaPath)) continue;
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch {
      continue;
    }
    if (!meta || typeof meta !== "object") continue;
    if (meta.keep !== false) continue;
    if (!Number.isInteger(meta.pid) || meta.pid <= 0) continue;
    if (isPidAlive(meta.pid)) continue;
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
    } catch {}
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
  "0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082",
  "hex"
);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function clampLiveAgents(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_LIVE_AGENTS, Math.trunc(n)));
}

function usageText() {
  return [
    "Usage: node tooling/dev/dev-sandbox.cjs [options]",
    "",
    "Options:",
    `  --preset=<name>     Seed preset: ${PRESETS.join(" | ")} (default: lines-rich)`,
    "  --port=<n>          Port to bind on 127.0.0.1 (default: 0)",
    "  --host=<addr>       Host to bind (default: 127.0.0.1)",
    "  --live-agents=<n>   Simulated streaming agents for option-b-scale (0..12, default: 0)",
    "  --ttl-sec=<n>       Auto-close after N seconds when run without --run (0..2147483, 0 = none, default: 300)",
    "  --keep              Preserve .tmp-sandbox/<dir> on exit",
    '  --run "<cmd>"       Run shell command with SANDBOX_* env vars, then close and exit with its code',
    "  -h, --help          Show this help text",
  ].join("\n");
}

function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    preset: "lines-rich",
    port: 0,
    host: "127.0.0.1",
    liveAgents: 0,
    ttlSec: 300,
    keep: false,
    run: "",
    help: false,
  };

  const readVal = (flag, inline, list, idx) => {
    if (inline !== undefined) return [inline, idx];
    if (idx + 1 >= list.length) throw new Error(`Missing value for ${flag}`);
    return [list[idx + 1], idx + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    if (raw === "-h" || raw === "--help") {
      opts.help = true;
      continue;
    }
    if (raw === "--keep") {
      opts.keep = true;
      continue;
    }
    const eq = raw.indexOf("=");
    const flag = eq >= 0 ? raw.slice(0, eq) : raw;
    const inline = eq >= 0 ? raw.slice(eq + 1) : undefined;

    if (flag === "--preset") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      if (!PRESETS.includes(val)) {
        throw new Error(`Invalid preset ${JSON.stringify(val)}. Valid presets: ${PRESETS.join(", ")}.`);
      }
      opts.preset = val;
    } else if (flag === "--port") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        throw new Error(`Invalid --port ${JSON.stringify(val)} (expected integer 0..65535).`);
      }
      opts.port = n;
    } else if (flag === "--host") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      opts.host = validateLoopbackHost(val);
    } else if (flag === "--live-agents") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      const n = Number(val);
      if (!Number.isFinite(n)) {
        throw new Error(`Invalid --live-agents ${JSON.stringify(val)} (expected number 0..${MAX_LIVE_AGENTS}).`);
      }
      opts.liveAgents = clampLiveAgents(n);
    } else if (flag === "--ttl-sec") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || n > MAX_TTL_SEC) {
        throw new Error(`Invalid --ttl-sec ${JSON.stringify(val)} (expected number 0..${MAX_TTL_SEC}; use 0 for no timeout).`);
      }
      opts.ttlSec = n;
    } else if (flag === "--run") {
      const [val, next] = readVal(flag, inline, argv, i);
      i = next;
      opts.run = val;
    } else {
      throw new Error(`Unknown option ${JSON.stringify(raw)}. Run with --help for usage.`);
    }
  }
  return opts;
}

function makeStreamingAgent(rootDir, signalDir, homeDir, stateDir) {
  fs.mkdirSync(signalDir, { recursive: true });
  const script = path.join(rootDir, "sandbox-streaming-agent.js");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
let prompt = "";
let done = false;
let timer = null;
const finish = (id, tick) => {
  if (done) return;
  done = true;
  if (timer) clearInterval(timer);
  say({ type: "assistant", message: { id: "msg-" + id + "-final", model: "claude-sonnet-4-6", content: [{ type: "text", text: "Finished " + id }], usage: { input_tokens: 1000 * tick + 500, output_tokens: 200 * tick + 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } });
  say({ type: "result", subtype: "success", is_error: false, result: "Finished " + id, usage: { input_tokens: 1000 * tick + 500, output_tokens: 200 * tick + 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } });
  process.exit(0);
};
process.stdin.on("data", d => { prompt += d; }).on("end", () => {
  const m = prompt.match(/SANDBOX_AGENT_ID=([a-z0-9-]+)/i);
  const id = m ? m[1] : "agent";
  const stopFile = path.join(${JSON.stringify(signalDir)}, id + ".done");
  say({ type: "system", subtype: "init", session_id: "sandbox-" + id, model: "claude-sonnet-4-6" });
  let tick = 0;
  const emit = () => {
    if (done) return;
    tick++;
    const toolId = "t-" + id + "-" + tick;
    say({ type: "assistant", message: { id: "msg-" + id + "-" + tick, model: "claude-sonnet-4-6", content: [{ type: "tool_use", id: toolId, name: "Read", input: { file_path: "src/module-" + tick + ".js" } }], usage: { input_tokens: 1000 * tick, output_tokens: 200 * tick, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: toolId, content: "ok" }] } });
    if (fs.existsSync(stopFile) || tick >= 1000) finish(id, tick);
  };
  process.on("SIGTERM", () => finish(id, Math.max(1, tick)));
  process.on("SIGINT", () => finish(id, Math.max(1, tick)));
  emit();
  timer = setInterval(emit, 350);
});
`);

  const one = name => ({
    name,
    mono: "St",
    color: "#2563eb",
    role: "Build",
    resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
    command: launch => ({ command: launch.command, args: [...launch.prefixArgs] }),
  });

  return createAgents({
    env: { PATH: "", HOME: homeDir },
    paths: { home: homeDir, stateDir },
    appFolders: [],
    isRunning: () => false,
    extra: { claude: one("Claude") },
  });
}

// A stand-in Claude Code for the permission-card preset: it asks to run one command (a can_use_tool control_request) and waits,
// so the Line shows the live Allow/Deny card. The answer it gets is echoed back as its result.
function makePermissionAgent(rootDir, homeDir, stateDir) {
  const script = path.join(rootDir, "sandbox-permission-agent.js");
  fs.writeFileSync(script, `"use strict";
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
let buf = "", asked = false, answered = false;
const reply = text => {
  say({ type: "assistant", message: { id: "msg-final", model: "claude-opus-5-5", content: [{ type: "text", text }], usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  say({ type: "result", subtype: "success", is_error: false, result: text, usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
};
process.stdin.on("data", d => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!asked && o.type === "user") {
      asked = true;
      say({ type: "system", subtype: "init", session_id: "sandbox-permission", model: "claude-opus-5-5" });
      say({ type: "assistant", message: { id: "msg-1", model: "claude-opus-5-5", content: [{ type: "text", text: "I wrote approval_test.py. Running it now." }], usage: { input_tokens: 800, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
      say({ type: "control_request", request_id: "perm-1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "python3 files/approval_test.py", description: "Run the small Python test script" } } });
    } else if (!answered && o.type === "control_response") {
      answered = true;
      const behavior = o.response?.response?.behavior || "deny";
      reply(behavior === "allow" ? "Allowed. The script printed: Sum of 1..10: 55" : "Denied, so I did not run the script.");
    }
  }
}).on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
`);
  const claude = {
    name: "Claude Code",
    mono: "Cl",
    color: "#a8502a",
    role: "Build",
    resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
    command: launch => ({ command: launch.command, args: [...launch.prefixArgs], stdin: true, input: "stream-json", ownInstructions: true, permissionMode: "auto" }),
  };
  return createAgents({
    env: { PATH: "", HOME: homeDir },
    paths: { home: homeDir, stateDir },
    appFolders: [],
    isRunning: () => false,
    extra: { claude },
  });
}

// One Line whose Work is live and waiting on the stand-in agent's Allow/Deny card.
async function seedPermissionCard(service, docsBase) {
  const docsDir = path.join(docsBase, "Permission Card Sandbox");
  const p = service.store.create({ name: "Permission Card Sandbox", docsPath: docsDir });
  Object.assign(p, { follow: false, autoWake: false, offerSkill: false });
  service.store.save();
  const { slug } = await service.createTopic(p, { text: "Write a small Python file and run it", agent: "claude", start: true });
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && ![...service.runs.values()].some(run => run.pending?.size || run.pendingRequests?.size)) await wait(50);
  return {
    projectId: p.id,
    lineSlug: slug,
    docsDir: p.docsPath,
    cleanupRuns: async () => {
      for (const [key, run] of [...service.runs]) {
        try { run.child?.kill?.("SIGTERM"); } catch {}
        service.runs.delete(key);
      }
    },
  };
}

function makeIsolatedAgents(homeDir, stateDir) {
  return createAgents({
    env: { PATH: "", HOME: homeDir },
    paths: { home: homeDir, stateDir },
    appFolders: [],
    isRunning: () => false,
  });
}

function readSamplePng() {
  const markPath = path.join(PUBLIC_DIR, "penecho-mark.png");
  try {
    return fs.readFileSync(markPath);
  } catch {
    return TINY_PNG;
  }
}

function seedLinesRich(service, docsBase) {
  const docsDir = path.join(docsBase, "Sandbox Project");
  const p = service.store.create({ name: "Sandbox Project", docsPath: docsDir });
  Object.assign(p, { follow: false, autoWake: false, offerSkill: false });
  service.store.save();

  const slug = "line-detail-browser";
  const folder = `files/${slug}`;
  const png = readSamplePng();
  const names = [
    "detailed-paper.html",
    "compact-page.html",
    "result-image.png",
    "result-canvas.png",
    "notes.md",
    "details.txt",
    "rows.csv",
    "settings.json",
    "example.js",
    "print.pdf",
  ];
  const write = (rel, bytes) => {
    const file = path.join(p.docsPath, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  };

  for (const name of names.slice(0, 2)) {
    const title = name === names[0]
      ? "A carefully composed title that must stay on a single line at any preview width"
      : "Compact preview";
    write(
      `${folder}/${name}`,
      `<!doctype html><html data-penecho-prototype><title>${title}</title><body style="background:#e9edf8;color:#252746;font:24px system-ui;padding:24px"><h1>${title}</h1><p>Interactive page fixture</p></body></html>`
    );
  }
  for (const name of [...names.slice(2, 4), "ask-image.png"]) write(`${folder}/${name}`, png);
  write(`${folder}/result-canvas.penecho.json`, JSON.stringify({ title: "Canvas fixture", strokes: [], images: [] }));
  write(`${folder}/notes.md`, "# Browser acceptance notes\n\nMarkdown file fixture.");
  write(`${folder}/details.txt`, "Line output opens as plain text.");
  write(`${folder}/rows.csv`, "name,value\nfixture,7\n");
  write(`${folder}/settings.json`, '{"fixture":true}\n');
  write(`${folder}/example.js`, 'const label = "fixture";\n');
  write(`${folder}/print.pdf`, "%PDF-1.4\n%%EOF\n");

  const nowLabel = F.nowLabel();
  const ask = F.askStep({
    words: Array.from(
      { length: 8 },
      (_, i) => `Paragraph ${i + 1} asks for the current visual output, plain-text files, and an easy way to get back from Canvas.`
    ).join("\n"),
    refs: [`![Ask image](../${folder}/ask-image.png)`],
  });
  const result = [
    "The finished result has four visual outputs and six supporting files.",
    "",
    ...names.map(name => `- [${name}](../../${folder}/${name})`),
    "",
    ...Array.from(
      { length: 22 },
      (_, i) => `Section ${i + 1} confirms the rendered result and carries enough content to exercise scrolling in the Line and the Work panel.`
    ),
  ].join("\n\n");

  const first = F.closeStep(
    { ...F.workStep({ who: "codex" }), id: "work-1", num: 1 },
    { slug, took: "1 min", summary: "Finished the output fixtures." }
  );
  const parentDoc = F.setFront(
    F.initialLine({
      title: "Verify Line Detail",
      id: "SB-1",
      status: "working",
      who: "codex",
      created: nowLabel,
      steps: [
        ask,
        first,
        F.askStep({ words: "Check the live prose while I review the earlier result." }),
        { ...F.workStep({ who: "codex" }), id: "work-2", num: 2 },
      ],
    }),
    { "orchestrator works": "yes" }
  );
  service.writeDoc(p, slug, parentDoc);
  service.store.writeText(
    p,
    F.detailPath(slug, "work-1"),
    F.setResult(
      F.initialDetail({ slug, title: "Verify Line Detail", label: "Work 1", who: "codex", started: nowLabel, now: "" }),
      result
    )
  );

  // Finished Subtask linked to line-detail-browser so the Subtasks tab renders immediately.
  const subSlug = "sub-audit-1";
  const subWork = F.closeStep(
    { ...F.workStep({ who: "codex" }), id: "work-1", num: 1 },
    { slug: subSlug, took: "30 sec", summary: "Verified all preview cards, prototypes, and file links." }
  );
  const subDoc = F.setFront(
    F.initialLine({
      title: "Audit preview strip & file outputs",
      id: "SB-2",
      status: "done",
      who: "codex",
      created: nowLabel,
      steps: [
        F.askStep({ words: "Audit the generated prototype previews and supporting output files." }),
        subWork,
      ],
    }),
    {
      "orchestrated by": "SB-1",
      "orchestrated by slug": slug,
      "orchestrator work": "work-1",
    }
  );
  service.writeDoc(p, subSlug, subDoc);
  service.store.writeText(
    p,
    F.detailPath(subSlug, "work-1"),
    F.setResult(
      F.initialDetail({ slug: subSlug, title: "Audit preview strip & file outputs", label: "Work 1", who: "codex", started: nowLabel, now: "" }),
      "Audit complete: all 4 visual previews and 6 supporting files are present and readable."
    )
  );

  service.sync(p);

  const runKey = service.key(p, slug);
  const started = Date.now() - 4000;
  const now = "Reading work-outputs.js";
  const thought = "The latest thought identifies the layout cause. I am checking the composer and viewer together. The result will stay in context.";
  service.runs.set(runKey, { stepId: "work-2", started, agent: "codex", launchId: "sandbox-fixture", now });
  service.activity.add(p, slug, { kind: "start", step: "work-2", agent: "codex" });
  service.activity.add(p, slug, { kind: "say", step: "work-2", text: "An earlier spoken update must give way to the latest thought." });
  service.activity.add(p, slug, { kind: "say", step: "work-2", text: thought, thinking: true });
  service.activity.add(p, slug, { kind: "tool", step: "work-2", verb: "Read", target: "work-outputs.js", state: "done" });

  return {
    projectId: p.id,
    lineSlug: slug,
    docsDir: p.docsPath,
    cleanupRuns: async () => {
      service.runs.delete(runKey);
    },
  };
}

function seedCanvasWidgets(service, rootDir) {
  const examplesRoot = path.join(rootDir, "examples");
  const appProject = addExample(service.store, "app", { root: examplesRoot });
  const deckProject = addExample(service.store, "deck", { root: examplesRoot });
  for (const proj of [appProject, deckProject]) {
    Object.assign(proj, { follow: false, autoWake: false, offerSkill: false });
  }
  service.store.save();
  service.sync(appProject);
  service.sync(deckProject);

  const topics = service.store.scan(appProject).topics;
  const featured = topics.find(t => t.slug === "status-dashboard-design")
    || topics.find(t => /status-dashboard/i.test(t.slug))
    || topics[0];
  const lineSlug = featured ? featured.slug : "status-dashboard-design";

  return {
    projectId: appProject.id,
    lineSlug,
    docsDir: appProject.docsPath,
    cleanupRuns: async () => {},
  };
}

async function seedOptionBScale(service, docsBase, liveAgents, signalDir) {
  const docsDir = path.join(docsBase, "Option B Scale Sandbox");
  const p = service.store.create({ name: "Option B Scale Sandbox", docsPath: docsDir });
  Object.assign(p, { follow: false, autoWake: false, offerSkill: false });
  service.store.save();

  const bulkDir = path.join(docsDir, "files", "bulk");
  const bulkDocsDir = path.join(bulkDir, "docs");
  fs.mkdirSync(bulkDocsDir, { recursive: true });

  // 649 PNG thumbnails + 1 docs/notes.md with embedded image = 650 files under files/bulk/.
  for (let i = 1; i <= 649; i++) {
    fs.writeFileSync(path.join(bulkDir, `thumb-${String(i).padStart(4, "0")}.png`), TINY_PNG);
  }
  fs.writeFileSync(
    path.join(bulkDocsDir, "notes.md"),
    "# Option B Scale Notes\n\nEmbedded preview image:\n\n![Thumbnail](../thumb-0001.png)\n"
  );

  const totalLines = 16;
  const totalStepsTarget = 260;
  const activeCount = clampLiveAgents(liveAgents);
  const staticCount = totalLines - activeCount;
  const remainingPairs = (totalStepsTarget - activeCount * 2) / 2;
  const basePairs = Math.floor(remainingPairs / staticCount);
  const extraPairs = remainingPairs % staticCount;
  const nowLabel = F.nowLabel();

  let firstSlug = "";
  for (let i = 0; i < staticCount; i++) {
    const slug = `scale-line-${String(i + 1).padStart(2, "0")}`;
    if (!firstSlug) firstSlug = slug;
    const pairs = basePairs + (i < extraPairs ? 1 : 0);
    const steps = [];
    for (let w = 1; w <= pairs; w++) {
      steps.push(F.askStep({ words: `Scale check ${i + 1}.${w}: inspect bulk assets and telemetry.` }));
      steps.push(F.closeStep(
        { ...F.workStep({ who: "claude" }), id: `work-${w}`, num: w },
        { slug, took: "1 min", summary: `Completed scale step ${i + 1}.${w}.` }
      ));
      service.store.writeText(
        p,
        F.detailPath(slug, `work-${w}`),
        `---\nagent: claude\nmodel: claude-sonnet-4-6\nstarted: ${nowLabel}\nfinished: ${nowLabel}\n---\n\nCompleted scale work ${i + 1}.${w}.\n`
      );
    }
    const md = F.initialLine({
      title: `Scale Line ${i + 1}`,
      id: `OB-${i + 1}`,
      status: "done",
      who: "claude",
      created: nowLabel,
      steps,
    });
    service.writeDoc(p, slug, md);
  }

  service.sync(p);

  const liveIds = [];
  for (let i = 0; i < activeCount; i++) {
    const agentId = `live-${i + 1}`;
    liveIds.push(agentId);
    const { slug } = await service.createTopic(p, {
      text: `Live streaming scale task ${i + 1} SANDBOX_AGENT_ID=${agentId}`,
      agent: "claude",
      start: true,
    });
    if (!firstSlug) firstSlug = slug;
  }

  if (activeCount > 0) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && service.runs.size < activeCount) {
      await wait(25);
    }
  }

  const cleanupRuns = async () => {
    if (!liveIds.length) return;
    for (const id of liveIds) {
      try { fs.writeFileSync(path.join(signalDir, `${id}.done`), "1"); } catch {}
    }
    for (const [, run] of service.runs) {
      try { run.child?.kill?.("SIGTERM"); } catch {}
    }
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && service.runs.size > 0) {
      await wait(25);
    }
    for (const [key, run] of [...service.runs]) {
      try { run.child?.kill?.("SIGKILL"); } catch {}
      service.runs.delete(key);
    }
  };

  return {
    projectId: p.id,
    lineSlug: firstSlug || "scale-line-01",
    docsDir: p.docsPath,
    cleanupRuns,
  };
}

async function createSandboxServer({
  preset = "lines-rich",
  port = 0,
  host = "127.0.0.1",
  rootDir = "",
  liveAgents = 0,
  keep = false,
} = {}) {
  if (!PRESETS.includes(preset)) {
    throw new Error(`Invalid preset ${JSON.stringify(preset)}. Valid presets: ${PRESETS.join(", ")}.`);
  }
  // Validate loopback host BEFORE creating any directories or files.
  const validHost = validateLoopbackHost(host);
  const listenHost = validHost === "[::1]" ? "::1" : validHost;
  const urlHost = listenHost === "::1" ? "[::1]" : validHost;
  const cappedAgents = clampLiveAgents(liveAgents);

  const parentBase = rootDir ? path.resolve(rootDir) : SANDBOX_BASE;
  if (!rootDir) {
    recoverStaleSandboxes(SANDBOX_BASE);
  }
  fs.mkdirSync(parentBase, { recursive: true });
  const resolvedRoot = fs.mkdtempSync(path.join(parentBase, `sandbox-${preset}-`));
  const sandboxRootReal = fs.realpathSync(resolvedRoot);

  fs.writeFileSync(
    path.join(resolvedRoot, META_FILENAME),
    JSON.stringify({
      pid: process.pid,
      keep: Boolean(keep),
      createdAt: new Date().toISOString(),
    }, null, 2) + "\n",
    "utf8"
  );

  let server = null;
  let api = null;
  let service = null;
  let seeded = null;
  let actualPort = 0;

  const cleanupSync = () => {
    try {
      if (service?.runs) {
        for (const [key, run] of [...service.runs]) {
          try { run.child?.kill?.("SIGKILL"); } catch {}
          service.runs.delete(key);
        }
      }
    } catch {}
    try { server?.closeAllConnections?.(); } catch {}
    try { server?.close?.(); } catch {}
    try { api?.close?.(); } catch {}
    if (!keep) {
      try { fs.rmSync(resolvedRoot, { recursive: true, force: true }); } catch {}
    }
  };
  registerActiveSandbox(resolvedRoot, cleanupSync);

  const stateDir = path.join(resolvedRoot, "state");
  const docsBase = path.join(resolvedRoot, "docs-base");
  const homeDir = path.join(resolvedRoot, "home");
  const signalDir = path.join(resolvedRoot, "signals");
  const browserFile = path.join(stateDir, "sandbox-browser.json");

  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(docsBase, { recursive: true });
    fs.mkdirSync(homeDir, { recursive: true });

    const agents = preset === "option-b-scale" && cappedAgents > 0
      ? makeStreamingAgent(resolvedRoot, signalDir, homeDir, stateDir)
      : preset === "permission-card"
        ? makePermissionAgent(resolvedRoot, homeDir, stateDir)
        : makeIsolatedAgents(homeDir, stateDir);

    const send = (res, code, value, type = "application/json; charset=utf-8", extraHeaders = {}) => {
      if (res.headersSent) return;
      const body = typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value);
      res.writeHead(code, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        ...extraHeaders,
      });
      res.end(body);
    };

    const readJson = async (req, limit = 16 * 1024 * 1024) => {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (limit && size > limit) {
          const err = new Error("Payload too large.");
          err.status = 413;
          err.code = "TOO_LARGE";
          throw err;
        }
        chunks.push(chunk);
      }
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return {};
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        const err = new Error("Invalid JSON request body.");
        err.status = 400;
        err.code = "BAD_JSON";
        throw err;
      }
      validateSandboxBodyPaths(parsed, sandboxRootReal);
      return parsed;
    };

    const isThisComputer = req => {
      if (!isLoopbackIp(req?.socket?.remoteAddress)) return false;
      if (FORWARDING_HEADERS.some(h => req?.headers?.[h] !== undefined)) return false;
      const reqHost = parseRequestHost(req);
      if (!reqHost || !isLoopbackHostname(reqHost.hostname)) return false;
      if (actualPort > 0) {
        const hostPort = reqHost.port || "80";
        if (hostPort !== String(actualPort)) return false;
      }
      return true;
    };

    const matchesSameOrigin = (reqHost, originText) => {
      let origin;
      try {
        origin = new URL(originText);
      } catch {
        return false;
      }
      if (origin.protocol !== "http:") return false;
      if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return false;
      if (!isLoopbackHostname(origin.hostname)) return false;
      if (reqHost.hostname.toLowerCase() !== origin.hostname.toLowerCase()) return false;
      const hostPort = reqHost.port || "80";
      const originPort = origin.port || "80";
      if (hostPort !== originPort) return false;
      if (actualPort > 0 && originPort !== String(actualPort)) return false;
      return true;
    };

    const authorizeRead = req => {
      if (!isThisComputer(req)) return "Sandbox requests require the local loopback host.";
      const site = String(req?.headers?.["sec-fetch-site"] || "").toLowerCase();
      if (site && site !== "same-origin" && site !== "none") {
        return "Sandbox requests require a same-origin page.";
      }
      const originText = typeof req?.headers?.origin === "string" ? req.headers.origin.trim() : "";
      if (originText) {
        const reqHost = parseRequestHost(req);
        if (!reqHost || !matchesSameOrigin(reqHost, originText)) {
          return "Sandbox requests require a matching same-origin Origin header.";
        }
      }
      return null;
    };

    const authorizeWrite = req => {
      if (!isThisComputer(req)) return "Sandbox write requests require the local loopback host.";
      const site = String(req?.headers?.["sec-fetch-site"] || "").toLowerCase();
      if (site && site !== "same-origin") {
        return "Sandbox write requests require a same-origin page.";
      }
      const reqHost = parseRequestHost(req);
      const originText = typeof req?.headers?.origin === "string" ? req.headers.origin.trim() : "";
      if (!reqHost || !originText || !matchesSameOrigin(reqHost, originText)) {
        return "Sandbox write requests require a matching same-origin Origin header.";
      }
      return null;
    };

    api = createProjectLines({
      directory: stateDir,
      docsBase,
      agents,
      agentPaths: { home: homeDir, stateDir },
      serviceOptions: {
        autoWatch: false,
        recoverOnStart: false,
        docsBase,
        home: homeDir,
        memory: { home: homeDir, env: {} },
        conversations: { home: homeDir, env: {} },
        keepAgents: false,
      },
      computerRounds: 0,
      isThisComputer,
      authorizeRead,
      authorizeWrite,
      readJson,
      send,
    });

    service = api.service;
    // Isolate workflow-market inside the sandbox so inherited PENECHO_STATE_DIR / Cloud env vars
    // can never read the host's cloud-device.json sign-in token or contact Cloud servers.
    try {
      const workflowMarketMod = require("../../modules/workflows/workflow-market.js");
      if (typeof workflowMarketMod?.createWorkflowMarket === "function") {
        const sandboxFailure = (code, message, status = 400) => {
          const err = new Error(message);
          err.code = code;
          err.status = status;
          return err;
        };
        service._workflowMarket = workflowMarketMod.createWorkflowMarket({
          service,
          send,
          readJson,
          failure: sandboxFailure,
          cloudShare: { accountView: () => ({ signedIn: false }), getAccountToken: () => "" },
          getAuthToken: () => "",
          origin: () => "http://127.0.0.1:0",
          fetchFn: async () => {
            throw sandboxFailure("SANDBOX_CLOUD_DISABLED", "Cloud requests are disabled in dev-sandbox.", 503);
          },
        });
      }
    } catch { /* Optional workflow-market module not present. */ }
    const origCheckFolder = service.store.checkFolder.bind(service.store);
    service.store.checkFolder = (value, label) => {
      if (typeof value === "string" && value.trim()) {
        assertInsideSandbox(value, sandboxRootReal);
      }
      const resolved = origCheckFolder(value, label);
      assertInsideSandbox(resolved, sandboxRootReal);
      return resolved;
    };

    buildPagesIfNeeded(REPO_ROOT);
    if (preset === "lines-rich") seeded = seedLinesRich(service, docsBase);
    else if (preset === "canvas-widgets") seeded = seedCanvasWidgets(service, resolvedRoot);
    else if (preset === "permission-card") seeded = await seedPermissionCard(service, docsBase);
    else seeded = await seedOptionBScale(service, docsBase, cappedAgents, signalDir);

    server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || "/", `http://${urlHost}:${actualPort || 80}`);
        if (url.pathname === "/api/config.js") {
          send(res, 200, "window.PENECHO_CONFIG = { runtime: \"local\", sandbox: true };", "text/javascript; charset=utf-8");
          return;
        }
        if (url.pathname === "/api/config") {
          send(res, 200, { runtime: "local", sandbox: true });
          return;
        }
        if (url.pathname === "/lines.html") {
          const dest = url.search ? `/projects.html${url.search}` : "/projects.html";
          res.writeHead(302, { Location: dest, "Cache-Control": "no-store" });
          res.end();
          return;
        }
        if (await api.handle(req, res, url)) return;

        let pathname;
        try {
          pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
        } catch {
          res.writeHead(400);
          res.end();
          return;
        }
        const file = path.resolve(PUBLIC_DIR, `.${pathname}`);
        if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.writeHead(404);
          res.end();
          return;
        }
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": "no-store",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        fs.createReadStream(file).pipe(res);
      } catch (err) {
        if (!res.headersSent) send(res, 500, { error: err?.message || "Internal sandbox error." });
        else res.end();
      }
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, listenHost, () => {
        server.removeListener("error", reject);
        actualPort = server.address().port;
        resolve();
      });
    });

    const baseUrl = `http://${urlHost}:${actualPort}`;
    const projectsUrl = `${baseUrl}/projects.html`;
    const canvasUrl = `${baseUrl}/index.html`;
    const lineUrl = `${baseUrl}/projects.html#${seeded.projectId}/line/${seeded.lineSlug}`;

    let closePromise = null;
    const close = () => {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        try {
          try {
            await seeded?.cleanupRuns?.();
          } catch {}
          if (server) {
            server.closeAllConnections?.();
            await new Promise(resolve => server.close(() => resolve()));
          }
          try {
            api?.close?.();
          } catch {}
          if (!keep) {
            fs.rmSync(resolvedRoot, { recursive: true, force: true });
          }
        } finally {
          unregisterActiveSandbox(resolvedRoot);
        }
      })();
      return closePromise;
    };

    return {
      url: baseUrl,
      projectsUrl,
      canvasUrl,
      lineUrl,
      port: actualPort,
      preset,
      projectId: seeded.projectId,
      lineSlug: seeded.lineSlug,
      rootDir: resolvedRoot,
      stateDir,
      docsDir: seeded.docsDir,
      browserFile,
      service,
      server,
      close,
    };
  } catch (err) {
    try { await seeded?.cleanupRuns?.(); } catch {}
    if (server && server.listening) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(() => resolve()));
    }
    try { api?.close?.(); } catch {}
    if (!keep) {
      fs.rmSync(resolvedRoot, { recursive: true, force: true });
    }
    unregisterActiveSandbox(resolvedRoot);
    throw err;
  }
}

async function terminateProcessTree(child, signal, graceMs = 500) {
  if (!child || !child.pid) return;
  const pid = child.pid;
  const childDone = () => child.exitCode !== null || child.signalCode !== null;

  if (process.platform === "win32") {
    await new Promise(resolve => {
      try {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
        killer.once("error", () => resolve());
        killer.once("exit", () => resolve());
      } catch {
        resolve();
      }
    });
    const deadline = Date.now() + 2500;
    while (!childDone() && Date.now() < deadline) {
      await wait(25);
    }
    return;
  }

  const killGroup = sig => {
    try {
      process.kill(-pid, sig);
      return true;
    } catch (err) {
      if (err && err.code === "ESRCH") {
        try { child.kill(sig); } catch {}
        return false;
      }
      return false;
    }
  };

  killGroup(signal || "SIGTERM");
  const graceDeadline = Date.now() + graceMs;
  while (Date.now() < graceDeadline) {
    if (childDone() && !isProcessGroupAlive(pid)) return;
    await wait(25);
  }

  if (!childDone() || isProcessGroupAlive(pid)) {
    killGroup("SIGKILL");
    const killDeadline = Date.now() + 2500;
    while (Date.now() < killDeadline) {
      if (childDone() && !isProcessGroupAlive(pid)) return;
      await wait(25);
    }
  }
}

async function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${usageText()}\n`);
    process.exit(2);
    return;
  }
  if (opts.help) {
    process.stdout.write(`${usageText()}\n`);
    process.exit(0);
    return;
  }

  const callerEnv = { ...process.env };
  for (const key of SANDBOX_ISOLATED_ENV_KEYS) {
    delete process.env[key];
  }

  const sandbox = await createSandboxServer({
    preset: opts.preset,
    port: opts.port,
    host: opts.host,
    liveAgents: opts.liveAgents,
    keep: opts.keep,
  });

  if (opts.run) {
    const childEnv = {
      ...callerEnv,
      SANDBOX_URL: sandbox.url,
      SANDBOX_PROJECTS_URL: sandbox.projectsUrl,
      SANDBOX_CANVAS_URL: sandbox.canvasUrl,
      SANDBOX_LINE_URL: sandbox.lineUrl,
      SANDBOX_PORT: String(sandbox.port),
      SANDBOX_PROJECT_ID: sandbox.projectId,
      SANDBOX_LINE_SLUG: sandbox.lineSlug,
      SANDBOX_STATE_DIR: sandbox.stateDir,
    };

    let child = null;
    let exitCode = 1;
    let receivedSignal = null;
    let terminationPromise = null;
    const handleSignal = sig => {
      if (!receivedSignal) receivedSignal = sig;
      if (child && !terminationPromise) {
        terminationPromise = terminateProcessTree(child, sig);
      } else if (child && process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); } catch {}
      }
    };
    const onExitKillChild = () => {
      if (child && child.pid && child.exitCode === null && child.signalCode === null && process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); } catch {}
      }
    };
    process.on("SIGINT", handleSignal);
    process.on("SIGTERM", handleSignal);
    process.on("exit", onExitKillChild);

    try {
      exitCode = await new Promise((resolve, reject) => {
        child = spawn(opts.run, {
          shell: true,
          stdio: "inherit",
          env: childEnv,
          detached: process.platform !== "win32",
          windowsHide: true,
        });
        child.once("error", reject);
        child.once("exit", (code, signal) => {
          if (typeof code === "number") resolve(code);
          else resolve(signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
        });
      });
    } finally {
      process.removeListener("SIGINT", handleSignal);
      process.removeListener("SIGTERM", handleSignal);
      process.removeListener("exit", onExitKillChild);
      if (terminationPromise) {
        await terminationPromise;
      } else if (receivedSignal && child) {
        await terminateProcessTree(child, receivedSignal);
      }
      await sandbox.close();
    }
    if (receivedSignal && exitCode === 0) {
      exitCode = receivedSignal === "SIGINT" ? 130 : receivedSignal === "SIGTERM" ? 143 : 1;
    }
    process.exit(exitCode);
    return;
  }

  process.stdout.write(`${JSON.stringify({
    ok: true,
    preset: sandbox.preset,
    port: sandbox.port,
    url: sandbox.url,
    projectsUrl: sandbox.projectsUrl,
    canvasUrl: sandbox.canvasUrl,
    lineUrl: sandbox.lineUrl,
    projectId: sandbox.projectId,
    lineSlug: sandbox.lineSlug,
    stateDir: sandbox.stateDir,
    docsDir: sandbox.docsDir,
    pid: process.pid,
  })}\n`);

  let shuttingDown = false;
  let ttlTimer = null;
  const shutdown = async code => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (ttlTimer) clearTimeout(ttlTimer);
    try {
      await sandbox.close();
    } finally {
      process.exit(code);
    }
  };

  if (opts.ttlSec > 0) {
    const ttlMs = Math.min(MAX_TIMEOUT_MS, Math.round(opts.ttlSec * 1000));
    ttlTimer = setTimeout(() => { void shutdown(0); }, ttlMs);
  }
  process.on("SIGINT", () => { void shutdown(0); });
  process.on("SIGTERM", () => { void shutdown(0); });
}

if (require.main === module) {
  runCli().catch(err => {
    process.stderr.write(`${err?.stack || err}\n`);
    process.exit(1);
  });
}

module.exports = { createSandboxServer, PRESETS, parseArgs };
