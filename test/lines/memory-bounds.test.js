"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const Backfill = require("../../modules/insights/token-backfill.js");
const F = require("../../modules/projects/format.js");
const { Store } = require("../../modules/projects/store.js");
const { Conversations } = require("../../modules/agents/conversations.js");
const { Service } = require("../../modules/lines/service.js");

test("streaming transcript and rollout observers match batch backfill exactly", () => {
  const since = Date.parse("2026-12-20T10:00:00.000Z");
  const until = Date.parse("2026-12-20T10:10:00.000Z");
  const claudeLines = [
    JSON.stringify({ type:"assistant", sessionId:"s1", timestamp:"2026-12-20T09:59:00.000Z", message:{ id:"m0", model:"claude-opus-5-6", usage:{ input_tokens:100, output_tokens:10 } } }),
    JSON.stringify({ type:"assistant", sessionId:"s1", timestamp:"2026-12-20T10:01:00.000Z", message:{ id:"m1", model:"claude-opus-5-6", usage:{ input_tokens:500, cache_read_input_tokens:200, output_tokens:50 }, content:[{ type:"tool_use", id:"t1", name:"Read", input:{ file_path:"/tmp/a.js" } }] } }),
    JSON.stringify({ type:"user", timestamp:"2026-12-20T10:01:05.000Z", message:{ content:[{ type:"tool_result", tool_use_id:"t1", content:"x".repeat(500) }] } }),
    JSON.stringify({ type:"assistant", sessionId:"s1", timestamp:"2026-12-20T10:02:00.000Z", message:{ id:"m2", model:"claude-opus-5-6", usage:{ input_tokens:900, cache_read_input_tokens:400, output_tokens:80 } } }),
  ];
  const batch = Backfill.fromTranscript({ workId:"p/s/w1", text:claudeLines.join("\n"), since, until, via:"Claude Code" });
  const obs = Backfill.createTranscriptObserver({ workId:"p/s/w1", since, until, via:"Claude Code" });
  for (const line of claudeLines) {
    const o = JSON.parse(line);
    obs.observe(o, Date.parse(o.timestamp));
  }
  const streamed = obs.finish();
  assert.ok(batch && streamed);
  assert.deepEqual(streamed.attempts[0].totals, batch.attempts[0].totals);
  assert.deepEqual(streamed.attempts[0].requests, batch.attempts[0].requests);
  assert.deepEqual(streamed.attempts[0].reads, batch.attempts[0].reads);

  const codexLines = [
    JSON.stringify({ type:"turn_context", timestamp:"2026-12-20T10:00:01.000Z", payload:{ model:"gpt-6" } }),
    JSON.stringify({ type:"event_msg", timestamp:"2026-12-20T10:01:00.000Z", payload:{ type:"token_count", info:{ total_token_usage:{ input_tokens:1000, output_tokens:100, cached_input_tokens:200 }, last_token_usage:{ input_tokens:400, output_tokens:40, cached_input_tokens:100 } } } }),
    JSON.stringify({ type:"event_msg", timestamp:"2026-12-20T10:02:00.000Z", payload:{ type:"token_count", info:{ total_token_usage:{ input_tokens:1500, output_tokens:150, cached_input_tokens:300 }, last_token_usage:{ input_tokens:500, output_tokens:50, cached_input_tokens:100 } } } }),
  ];
  const cBatch = Backfill.fromRollout({ workId:"p/s/w2", lines:codexLines, since, until, via:"Codex", threadId:"th1" });
  const cObs = Backfill.createRolloutObserver({ workId:"p/s/w2", since, until, via:"Codex", threadId:"th1" });
  for (const line of codexLines) cObs.observe(JSON.parse(line));
  const cStreamed = cObs.finish();
  assert.ok(cBatch && cStreamed);
  assert.deepEqual(cStreamed.attempts[0].totals, cBatch.attempts[0].totals);
  assert.deepEqual(cStreamed.attempts[0].requests, cBatch.attempts[0].requests);
});

test("two-tier TextCache bounds cold works without evicting hot lines, and known never pins evicted entries", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-mem-cache-"));
  const docs = path.join(dir, "docs");
  fs.mkdirSync(path.join(docs, "lines"), { recursive:true });
  fs.mkdirSync(path.join(docs, "works", "t1"), { recursive:true });
  try {
    const store = new Store({ directory:dir });
    const project = { id:"p1", name:"P1", docsPath:docs, codePaths:[] };
    const linePath = path.join(docs, "lines", "t1.md");
    fs.writeFileSync(linePath, "---\nid: P-1\nstatus: done\n---\n\n# Task\n");
    const realLinePath = fs.realpathSync(linePath);
    store.readText(project, "lines/t1.md");
    assert.ok(store.cache.has(realLinePath));

    // Write 450 work files of 20 KB each (~9 MB > 4 MB work budget) and read them all.
    const body = "x".repeat(20 * 1024);
    for (let i = 0; i < 450; i++) {
      const rel = `works/t1/work-${i}.md`;
      fs.writeFileSync(path.join(docs, rel), `---\nline: ../../lines/t1.md\nwho: "@claude"\n---\n\n${body}\n`);
      store.readText(project, rel, { trust:true });
    }
    // Hot line file must still be cached, while cold work tier stays strictly bounded.
    assert.ok(store.cache.has(realLinePath), "hot line file must not be evicted by cold work reads");
    assert.ok(store.cache.work.size <= store.cache.maxWorkEntries, `work entries ${store.cache.work.size} <= ${store.cache.maxWorkEntries}`);
    assert.ok(store.cache.workChars <= store.cache.maxWorkChars, `work chars ${store.cache.workChars} <= ${store.cache.maxWorkChars}`);
    for (const meta of store.cache.known.values()) {
      assert.equal("entry" in meta, false, "cache.known must not strongly retain evicted entry objects");
    }
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("splitFront preserves values on large files and Conversations saves by hash without retaining raw snapshot string", () => {
  const md = `---\nid: PE-999\nstatus: done\nsaved agent: claude-opus-5-6\ncreated: 2026-12-24 10:00\n---\n\n${"a".repeat(20000)}\n`;
  const { front, order, body } = F.splitFront(md);
  assert.equal(front.id, "PE-999");
  assert.equal(front["saved agent"], "claude-opus-5-6");
  assert.equal(front.created, "2026-12-24 10:00");
  assert.deepEqual(order, ["id", "status", "saved agent", "created"]);
  assert.equal(body.trim().length, 20000);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-mem-conv-"));
  try {
    const svc = new Service({ directory:dir, autoWatch:false, recoverOnStart:false });
    const conv = new Conversations({ directory:dir, service:svc });
    assert.equal("saved" in conv, false, "Conversations should not retain full JSON string in this.saved");
    assert.equal(typeof conv.savedHash, "string");
    assert.equal(conv.savedHash.length, 64);
    conv.records["claude:c1"] = { agent:"claude", id:"c1", offset:10 };
    conv.dirty = true;
    conv.save(true);
    assert.equal(fs.existsSync(path.join(dir, "conversations.json")), true);
    const firstHash = conv.savedHash;
    conv.dirty = true;
    conv.save(true);
    assert.equal(conv.savedHash, firstHash);
    svc.close?.();
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});
