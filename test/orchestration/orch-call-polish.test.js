"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const {
  MUTATING_ACTIONS,
  callOrchestrator,
  expectedOrchProof,
} = require("../../modules/agents/orch-call.js");

function startVerifiedMockServer(t, onPost) {
  const orchToken = "test-orch-token-123";
  const instanceId = "inst-orch-polish";
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && u.pathname === "/api/lines/orchestrate/identity") {
      const nonce = u.searchParams.get("nonce") || "";
      const port = server.address().port;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        instanceId,
        port,
        proof: expectedOrchProof(orchToken, nonce, port, instanceId),
      }));
      return;
    }
    if (req.method === "POST" && u.pathname === "/api/lines/orchestrate") {
      const chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch { /* ignore */ }
        onPost(req, res, parsed, raw);
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      t.after(() => new Promise(r => {
        server.closeAllConnections?.();
        server.close(() => r());
      }));
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}/api/lines/orchestrate`,
        orchToken,
        instanceId,
        server,
      });
    });
  });
}

test("MUTATING_ACTIONS is exported and includes 'answer'", () => {
  assert.ok(MUTATING_ACTIONS instanceof Set, "MUTATING_ACTIONS should be exported as a Set");
  assert.equal(MUTATING_ACTIONS.has("answer"), true, "MUTATING_ACTIONS must include 'answer'");
  assert.equal(MUTATING_ACTIONS.has("decide"), true);
  assert.equal(MUTATING_ACTIONS.has("create-line"), true);
});

test("post-dispatch socket drop during 'answer' throws AMBIGUOUS_OUTCOME without a second POST", async (t) => {
  let postCount = 0;
  let seenOpId = "";
  const mock = await startVerifiedMockServer(t, (req, _res, body) => {
    postCount++;
    seenOpId = String(req.headers["x-penecho-op-id"] || "");
    assert.equal(body?.do, "answer");
    // Destroy the TCP socket after the full POST request body was dispatched.
    req.socket.destroy();
  });

  await assert.rejects(
    () => callOrchestrator({
      url: mock.url,
      pass: "test-pass",
      orchToken: mock.orchToken,
      instanceId: mock.instanceId,
      body: { do: "answer", line: "demo-line", answer: "Use option A" },
      retryMs: 2000,
      pollMs: 20,
    }),
    err => {
      assert.equal(err.code, "AMBIGUOUS_OUTCOME");
      assert.ok(err.opId, "AMBIGUOUS_OUTCOME error should carry opId");
      assert.equal(err.opId, seenOpId);
      assert.match(err.message, /answer/i);
      return true;
    },
  );

  assert.equal(postCount, 1, "must NOT blindly resubmit 'answer' after post-dispatch socket reset");
});

test("wait with saveResultsDir strips saveResultsDir from wire payload, fetches full work on resultCut:true, writes <line>-<work>.md, and ignores unsettled lines", async (t) => {
  const outDir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "orch-wait-save-")),
    "nested-results",
  );
  t.after(() => fs.rmSync(path.dirname(outDir), { recursive: true, force: true }));

  const fullText = `BEGIN-FULL\n${"x".repeat(12000)}\nEND-FULL`;
  const received = [];

  const mock = await startVerifiedMockServer(t, (_req, res, body) => {
    received.push(body);
    if (body?.do === "wait") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        done: false,
        lines: [
          {
            line: "part-a",
            status: "done",
            running: false,
            work: "work-1",
            state: "done",
            result: "BEGIN-FULL\n[... cut ...]\nEND-FULL",
            resultCut: true,
          },
          {
            line: "part-b",
            status: "done",
            running: false,
            work: "work-2",
            state: "done",
            result: "Complete short result for part B.",
          },
          {
            line: "part-c",
            status: "running",
            running: true,
            now: "Running tests",
          },
          {
            line: "dir/sub-line",
            status: "done",
            running: false,
            work: "../work-3",
            state: "done",
            result: "Sanitized path result.",
          },
        ],
      }));
      return;
    }
    if (body?.do === "work" && body.line === "part-a" && body.work === "work-1") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        line: "part-a",
        work: "work-1",
        state: "done",
        result: fullText,
      }));
      return;
    }
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `unexpected call: ${JSON.stringify(body)}` }));
  });

  // Pass JSON string body (same format as CLI `node orch-call.js '{...}'`)
  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: JSON.stringify({
      do: "wait",
      lines: ["part-a", "part-b", "part-c", "dir/sub-line"],
      seconds: 30,
      saveResultsDir: outDir,
    }),
  });

  assert.equal(response.status, 200);
  // Wire payload sent to wait must NOT contain saveResultsDir
  assert.equal(received.length, 2, `expected 1 wait + 1 work call, got ${JSON.stringify(received)}`);
  assert.equal(received[0].do, "wait");
  assert.equal("saveResultsDir" in received[0], false, "saveResultsDir must be stripped from wait wire payload");
  assert.deepEqual(received[1], { do: "work", line: "part-a", work: "work-1" });

  // Settled resultCut:true line wrote full untruncated text
  const lineA = response.json.lines[0];
  const expectedFileA = path.join(outDir, "part-a-work-1.md");
  assert.equal(lineA.savedResultFile, expectedFileA);
  assert.equal(fs.readFileSync(expectedFileA, "utf8"), fullText);

  // Settled non-cut line wrote its result directly without an extra work call
  const lineB = response.json.lines[1];
  const expectedFileB = path.join(outDir, "part-b-work-2.md");
  assert.equal(lineB.savedResultFile, expectedFileB);
  assert.equal(fs.readFileSync(expectedFileB, "utf8"), "Complete short result for part B.");

  // Unsettled line left untouched
  const lineC = response.json.lines[2];
  assert.equal("savedResultFile" in lineC, false);

  // Path separators in line/work are sanitized and file stays inside outDir
  const lineD = response.json.lines[3];
  assert.ok(typeof lineD.savedResultFile === "string" && lineD.savedResultFile.endsWith(".md"));
  assert.equal(path.dirname(path.resolve(lineD.savedResultFile)), path.resolve(outDir));
  assert.equal(fs.readFileSync(lineD.savedResultFile, "utf8"), "Sanitized path result.");

  // response.text stays synchronized with response.json
  assert.deepEqual(JSON.parse(response.text), response.json);
});

test("wait with saveResultsDir does nothing when wait returns non-200", async (t) => {
  const outDir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "orch-wait-err-")),
    "should-not-exist",
  );
  t.after(() => fs.rmSync(path.dirname(outDir), { recursive: true, force: true }));

  const mock = await startVerifiedMockServer(t, (_req, res) => {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ code: "EMPTY", error: "bad wait" }));
  });

  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: { do: "wait", lines: [], saveResultsDir: outDir },
  });

  assert.equal(response.status, 400);
  assert.equal(fs.existsSync(outDir), false);
});

test("saved result file names do not collide for non-ASCII IDs (检查导出 vs 核对结果) or sanitized punctuation (a/b vs a_b)", async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-wait-collide-"));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  const mock = await startVerifiedMockServer(t, (_req, res, body) => {
    assert.equal(body?.do, "wait");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      done: true,
      lines: [
        { line: "检查导出", status: "done", running: false, work: "work-1", state: "done", result: "Result for 检查导出" },
        { line: "核对结果", status: "done", running: false, work: "work-1", state: "done", result: "Result for 核对结果" },
        { line: "a/b", status: "done", running: false, work: "work-1", state: "done", result: "Result for a/b" },
        { line: "a_b", status: "done", running: false, work: "work-1", state: "done", result: "Result for a_b" },
      ],
    }));
  });

  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: { do: "wait", lines: ["检查导出", "核对结果", "a/b", "a_b"], saveResultsDir: outDir },
  });

  assert.equal(response.status, 200);
  const files = response.json.lines.map(entry => entry.savedResultFile);
  assert.equal(new Set(files).size, 4, `expected 4 distinct saved files, got ${JSON.stringify(files)}`);
  assert.equal(path.basename(files[3]), "a_b-work-1.md", "clean ASCII IDs keep readable <line>-<work>.md");
  assert.equal(fs.readFileSync(files[0], "utf8"), "Result for 检查导出");
  assert.equal(fs.readFileSync(files[1], "utf8"), "Result for 核对结果");
  assert.equal(fs.readFileSync(files[2], "utf8"), "Result for a/b");
  assert.equal(fs.readFileSync(files[3], "utf8"), "Result for a_b");
});

test("failed follow-up work fetch on resultCut:true preserves existing saved file and sets entry.saveError", async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-wait-work-fail-"));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  const existingFile = path.join(outDir, "part-a-work-1.md");
  fs.writeFileSync(existingFile, "COMPLETE PREVIOUS SAVED RESULT", "utf8");

  const mock = await startVerifiedMockServer(t, (_req, res, body) => {
    if (body?.do === "wait") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        done: true,
        lines: [
          {
            line: "part-a",
            status: "done",
            running: false,
            work: "work-1",
            state: "done",
            result: "CLIPPED EXCERPT ONLY",
            resultCut: true,
          },
          {
            line: "part-b",
            status: "done",
            running: false,
            work: "work-2",
            state: "done",
            result: "Good inline result",
          },
        ],
      }));
      return;
    }
    if (body?.do === "work") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "work not found" }));
      return;
    }
    res.writeHead(400);
    res.end("unexpected");
  });

  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: { do: "wait", lines: ["part-a", "part-b"], saveResultsDir: outDir },
  });

  assert.equal(response.status, 200);
  const [lineA, lineB] = response.json.lines;
  assert.equal("savedResultFile" in lineA, false, "failed full fetch must not attach savedResultFile");
  assert.match(String(lineA.saveError || ""), /404/);
  assert.equal(fs.readFileSync(existingFile, "utf8"), "COMPLETE PREVIOUS SAVED RESULT");

  assert.equal(lineB.savedResultFile, path.join(outDir, "part-b-work-2.md"));
  assert.equal(fs.readFileSync(lineB.savedResultFile, "utf8"), "Good inline result");
  assert.deepEqual(JSON.parse(response.text), response.json);
});

test("unusable saveResultsDir pointing to an existing regular file keeps the 200 wait response and attaches top-level saveError", async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "orch-wait-baddir-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const regularFile = path.join(base, "not-a-dir.txt");
  fs.writeFileSync(regularFile, "original file contents", "utf8");

  const mock = await startVerifiedMockServer(t, (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      done: true,
      lines: [
        { line: "part-a", status: "done", running: false, work: "work-1", state: "done", result: "Wait answer preserved" },
      ],
    }));
  });

  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: { do: "wait", lines: ["part-a"], saveResultsDir: regularFile },
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.lines[0].result, "Wait answer preserved");
  assert.equal("savedResultFile" in response.json.lines[0], false);
  assert.match(String(response.json.saveError || ""), /not a directory/i);
  assert.equal(fs.readFileSync(regularFile, "utf8"), "original file contents");
  assert.deepEqual(JSON.parse(response.text), response.json);
});

test("help annotates wait with saveResultsDir without modifying orchestrator.js", async (t) => {
  const mock = await startVerifiedMockServer(t, (_req, res, body) => {
    assert.equal(body?.do, "help");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      functions: [
        { do: "help", args: "", does: "This list." },
        { do: "wait", args: "lines, seconds?", does: "Wait for each Task to settle." },
      ],
    }));
  });

  const response = await callOrchestrator({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    body: { do: "help" },
  });

  assert.equal(response.status, 200);
  const waitFn = response.json.functions.find(fn => fn.do === "wait");
  assert.match(waitFn.args, /\bsaveResultsDir\?/);
  assert.match(waitFn.does, /\bsaveResultsDir\b/);
  assert.deepEqual(JSON.parse(response.text), response.json);
});

test("built-in runner orchestrateTool enforces RunFileSystem scope on saveResultsDir (rejects outside & symlink escape, allows inside)", async (t) => {
  const { Context } = await import("@deepseek-ai/cordis");
  const { orchestrateTool, runFileSystem } = await import("../../modules/agents/penecho-runner.mjs");

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "orch-runner-scope-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const allowedDir = path.join(base, "allowed-project");
  const outsideDir = path.join(base, "outside-secret");
  fs.mkdirSync(allowedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const escapeLink = path.join(allowedDir, "escape-link");
  fs.symlinkSync(outsideDir, escapeLink, "dir");

  const ctx = new Context();
  const RunFs = runFileSystem([allowedDir]);
  ctx.plugin(RunFs, { cwd: allowedDir });
  const scopedFs = await new Promise(resolve => ctx.inject(["fs"], c => resolve(c.fs)));
  assert.equal(typeof scopedFs?.resolve, "function", "RunFileSystem should provide resolve()");
  t.after(() => ctx.stop?.());

  const mock = await startVerifiedMockServer(t, (_req, res, body) => {
    assert.equal(body?.do, "wait");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      done: true,
      lines: [
        { line: "part-a", status: "done", running: false, work: "work-1", state: "done", result: "Scoped result body" },
      ],
    }));
  });

  const tool = orchestrateTool({
    url: mock.url,
    pass: "test-pass",
    orchToken: mock.orchToken,
    instanceId: mock.instanceId,
    fs: scopedFs,
  });

  // 1) Absolute path outside allowedDir is rejected without writing anything outside scope
  const outsideText = await tool.execute({
    payload: JSON.stringify({ do: "wait", lines: ["part-a"], saveResultsDir: outsideDir }),
  }, {});
  const outsideJson = JSON.parse(outsideText);
  assert.equal(outsideJson.lines[0].result, "Scoped result body", "wait answer is still returned");
  assert.equal("savedResultFile" in outsideJson.lines[0], false);
  assert.match(String(outsideJson.saveError || ""), /outside|rejected/i);
  assert.deepEqual(fs.readdirSync(outsideDir), [], "nothing may be written to outsideDir");

  // 2) Symlink inside allowedDir pointing to outsideDir is also rejected
  const linkText = await tool.execute({
    payload: JSON.stringify({ do: "wait", lines: ["part-a"], saveResultsDir: escapeLink }),
  }, {});
  const linkJson = JSON.parse(linkText);
  assert.equal("savedResultFile" in linkJson.lines[0], false);
  assert.match(String(linkJson.saveError || ""), /outside|rejected/i);
  assert.deepEqual(fs.readdirSync(outsideDir), [], "nothing may be written through symlink escape");

  // 3) Path inside allowedDir succeeds
  const insideDir = path.join(allowedDir, "saved-out");
  const insideText = await tool.execute({
    payload: JSON.stringify({ do: "wait", lines: ["part-a"], saveResultsDir: insideDir }),
  }, {});
  const insideJson = JSON.parse(insideText);
  assert.equal("saveError" in insideJson, false);
  assert.ok(insideJson.lines[0].savedResultFile);
  assert.equal(fs.readFileSync(insideJson.lines[0].savedResultFile, "utf8"), "Scoped result body");
});
