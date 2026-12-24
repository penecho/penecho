#!/usr/bin/env node
"use strict";

// Repeatable Option B performance benchmark using 10 real streaming agent child processes
// in an isolated temp workspace. Run: node tooling/bench/benchmark-option-b.cjs [--json]
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const F = require("../../modules/projects/format.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { computeProjectStats } = require("../../apps/web/lines/stats.js");

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
  "0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082",
  "hex"
);

const wait = ms => new Promise(r => setTimeout(r, ms));
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
};
const round = (n, d = 2) => Number(n.toFixed(d));

async function until(check, label, ms = 15000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const val = await check();
    if (val) return val;
    await wait(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function makeStreamingAgent(root, signalDir) {
  const script = path.join(root, "bench-streaming-agent.js");
  fs.writeFileSync(script, `
const fs = require("node:fs");
const path = require("node:path");
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const m = prompt.match(/BENCH_ID=([a-z0-9-]+)/);
  const id = m ? m[1] : "agent";
  const stopFile = path.join(${JSON.stringify(signalDir)}, id + ".done");
  say({ type: "system", subtype: "init", session_id: "bench-" + id, model: "claude-sonnet-4-6" });
  let tick = 0;
  const emit = () => {
    tick++;
    const toolId = "t-" + id + "-" + tick;
    say({ type: "assistant", message: { id: "msg-" + id + "-" + tick, model: "claude-sonnet-4-6", content: [{ type: "tool_use", id: toolId, name: "Read", input: { file_path: "src/mod-" + tick + ".js" } }], usage: { input_tokens: 1000 * tick, output_tokens: 200 * tick, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: toolId, content: "ok" }] } });
    if (fs.existsSync(stopFile) || tick >= 120) {
      clearInterval(timer);
      say({ type: "assistant", message: { id: "msg-" + id + "-final", model: "claude-sonnet-4-6", content: [{ type: "text", text: "Finished " + id }], usage: { input_tokens: 1000 * tick + 500, output_tokens: 200 * tick + 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } });
      say({ type: "result", subtype: "success", is_error: false, result: "Finished " + id, usage: { input_tokens: 1000 * tick + 500, output_tokens: 200 * tick + 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } });
      process.exit(0);
    }
  };
  emit();
  const timer = setInterval(emit, 120);
});
`);
  const one = id => ({
    name: id, mono: "St", color: "#2563eb", role: "Build",
    resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
    command: launch => ({ command: launch.command, args: [...launch.prefixArgs] }),
  });
  return createAgents({ env: { PATH: "" }, extra: { claude: one("Claude") } });
}

async function main() {
  const asJson = process.argv.includes("--json");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-optb-bench-"));
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const signalDir = path.join(root, "signals");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(signalDir, { recursive: true });

  const agents = makeStreamingAgent(root, signalDir);
  const lines = createProjectLines({
    directory: stateDir,
    docsBase: path.join(root, "docs-base"),
    agents,
    serviceOptions: { autoWatch: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send: (res, code, data) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    },
  });
  const { service } = lines;
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const getJson = async urlPath => {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}${urlPath}`);
    const text = await res.text();
    const ms = performance.now() - t0;
    return { status: res.status, ms, bytes: Buffer.byteLength(text, "utf8"), body: JSON.parse(text) };
  };

  try {
    const project = service.store.create({ name: "BenchProject", docsPath: docsDir });
    const nowLabel = F.nowLabel();

    // Seed 120 Lines (480 Works) and 650 files (>600 light-state threshold)
    for (let i = 0; i < 120; i++) {
      const { slug } = await service.createTopic(project, { text: `History line ${i}`, agent: "claude", start: false });
      const md = service.readDoc(project, slug);
      const header = md.split("## [")[0];
      const steps = [];
      for (let w = 1; w <= 4; w++) {
        const wid = `work-${w}`;
        steps.push(`## [x] Work ${w} · @claude · 1 min\n\nResult ${i}-${w}\n\n[Details](../works/${slug}/${wid}.md)`);
        service.store.writeText(project, F.detailPath(slug, wid), `---\nagent: claude\nmodel: claude-sonnet-4-6\nstarted: ${nowLabel}\nfinished: ${nowLabel}\n---\n\nDone ${i}-${w}\n`);
      }
      service.writeDoc(project, slug, F.setFront(`${header}${steps.join("\n\n")}\n`, { status: "done" }));
    }
    const seedFilesDir = path.join(docsDir, "files", "seed");
    fs.mkdirSync(seedFilesDir, { recursive: true });
    for (let i = 0; i < 650; i++) {
      fs.writeFileSync(path.join(seedFilesDir, `img-${String(i).padStart(4, "0")}.png`), TINY_PNG);
    }
    service.changed(project);

    // Launch 10 real streaming agent child processes
    const slugs = [];
    for (let i = 0; i < 10; i++) {
      const { slug } = await service.createTopic(project, { text: `Bench agent ${i} BENCH_ID=a${i}`, agent: "claude", start: true });
      slugs.push(slug);
    }
    await until(() => slugs.every(slug => {
      const run = service.runs.get(service.key(project, slug));
      return run && run.modelSeen && (run.tokenAttempt?.requests?.length || 0) >= 2 && run.now && (!run.workflowChoosing || run.workflowMarker);
    }), "all 10 streaming agents steady state");
    await wait(200);

    // Baseline light state + telemetry
    const initialLight = await getJson(`/api/lines/projects/${project.id}/state?for=light`);
    let tag = initialLight.body.tag;
    const telInit = await getJson(`/api/lines/projects/${project.id}/telemetry`);
    let telSeq = telInit.body.seq || 0;

    // Count makeState rebuilds during 10 steady-state polls while all 10 agents stream
    let makeStateCalls = 0;
    const origMakeState = service.makeState.bind(service);
    service.makeState = (...args) => { makeStateCalls++; return origMakeState(...args); };

    const pollMs = [], pollBytes = [], telMs = [], telBytes = [];
    let sameHits = 0;
    for (let i = 0; i < 10; i++) {
      await wait(160);
      const st = await getJson(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(tag)}`);
      pollMs.push(st.ms);
      pollBytes.push(st.bytes);
      if (st.body.same) sameHits++;
      else if (st.body.tag) tag = st.body.tag;

      const tel = await getJson(`/api/lines/projects/${project.id}/telemetry?since=${telSeq}`);
      telMs.push(tel.ms);
      telBytes.push(tel.bytes);
      if (typeof tel.body.seq === "number") telSeq = tel.body.seq;
    }
    service.makeState = origMakeState;

    // Stop all 10 agents cleanly
    for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(signalDir, `a${i}.done`), "1");
    await until(() => service.runs.size === 0, "all 10 agents finish");

    // Page endpoints: /shelf vs full files, /statistics cold & warm vs full stats+tokens
    const shelfRes = await getJson(`/api/lines/projects/${project.id}/shelf?limit=120`);
    const fullFilesRes = await getJson(`/api/lines/projects/${project.id}/state?parts=files`);
    const statsColdRes = await getJson(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all`);
    const statsWarmRes = await getJson(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all`);
    const fullStatsRes = await getJson(`/api/lines/projects/${project.id}/state?parts=stats,tokens`);

    // Client-side O(W) computeProjectStats on 1,500 Lines / 6,000 Works
    const now = Date.now();
    const bigLines = [];
    for (let i = 0; i < 1500; i++) {
      const stations = [];
      for (let w = 0; w < 4; w++) {
        stations.push({
          id: `work-${w + 1}`, kind: "work", state: "done", agent: w % 2 ? "codex" : "claude",
          model: w % 2 ? "gpt-5.3-codex" : "claude-sonnet-4-6",
          startedAt: now - ((i + w) % 25) * 86400000, took: "2 min",
          tokens: { input: 5000, output: 1200 },
        });
      }
      bigLines.push({ id: `l-${i}`, slug: `l-${i}`, title: `Line ${i}`, status: "done", stations });
    }
    const bigProj = { id: "bench-big", rev: "r1", lines: bigLines, landed: [], backlog: [] };
    const prices = [{ model: "claude-sonnet-4-6", input: 3, output: 15 }, { model: "gpt-5.3-codex", input: 2, output: 10 }];
    computeProjectStats({ id: "_warm", rev: "0", lines: bigLines.slice(0, 2) }, { period: "30d", agent: "all", prices, now });
    const tCold0 = performance.now();
    computeProjectStats(bigProj, { period: "30d", agent: "all", prices, now });
    const statsClientColdMs = performance.now() - tCold0;
    const tWarm0 = performance.now();
    computeProjectStats(bigProj, { period: "30d", agent: "all", prices, now });
    const statsClientWarmMs = performance.now() - tWarm0;

    const summary = {
      agentsRunning: 10,
      steadyStatePolls: 10,
      statePollSameHits: sameHits,
      makeStateRebuildsDuringPolls: makeStateCalls,
      statePollMedianMs: round(pct(pollMs, 0.5)),
      statePollP95Ms: round(pct(pollMs, 0.95)),
      statePollMedianBytes: Math.round(pct(pollBytes, 0.5)),
      telemetryMedianMs: round(pct(telMs, 0.5)),
      telemetryMedianBytes: Math.round(pct(telBytes, 0.5)),
      shelfMs: round(shelfRes.ms),
      shelfBytes: shelfRes.bytes,
      fullFilesStateBytes: fullFilesRes.bytes,
      statisticsColdMs: round(statsColdRes.ms),
      statisticsWarmMs: round(statsWarmRes.ms),
      statisticsBytes: statsColdRes.bytes,
      fullStatsTokensBytes: fullStatsRes.bytes,
      computeProjectStats1500x4ColdMs: round(statsClientColdMs),
      computeProjectStats1500x4WarmMs: round(statsClientWarmMs, 3),
    };

    if (asJson) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log("Option B Benchmark (10 real streaming agent child processes)");
      console.log(`- Steady-state /state?for=light&base: ${sameHits}/10 same:true, ${makeStateCalls} makeState() rebuilds, median ${summary.statePollMedianMs} ms (${summary.statePollMedianBytes} B)`);
      console.log(`- /telemetry while 10 agents run:     median ${summary.telemetryMedianMs} ms (${summary.telemetryMedianBytes} B)`);
      console.log(`- /shelf?limit=120 vs /state?parts=files:       ${summary.shelfMs} ms (${summary.shelfBytes} B) vs ${summary.fullFilesStateBytes} B`);
      console.log(`- /statistics cold/warm vs /state?parts=stats:  ${summary.statisticsColdMs} ms / ${summary.statisticsWarmMs} ms (${summary.statisticsBytes} B) vs ${summary.fullStatsTokensBytes} B`);
      console.log(`- computeProjectStats (1,500 Lines / 6,000 Works): cold ${summary.computeProjectStats1500x4ColdMs} ms, warm ${summary.computeProjectStats1500x4WarmMs} ms`);
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
    lines.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
