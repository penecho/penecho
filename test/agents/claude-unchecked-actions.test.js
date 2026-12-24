"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const { test } = require("node:test");

const Activity = require("../../modules/agents/activity.js");
const Ask = require("../../modules/agents/ask.js");
const ClaudeResults = require("../../modules/agents/claude-results.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { claudeErrorsText, isClaudeAutoModeUncheckedSuccess } = require("../../modules/agents/claude-result.js");
const { KEPT_FIELDS } = require("../../modules/lines/service/run-output.js");
const F = require("../../modules/projects/format.js");
const { Service } = require("../../modules/lines/service.js");
const { runClaudeBot } = require("../../modules/bots/cli-session.js");

const UNCHECKED_ERR = "Auto mode could not check some actions Claude tried, so they did not run: Bash (3 calls). To run them, try again or use another permission mode. [auto_mode_unchecked]";

function makeFakeChild(pid = 94001) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return child;
}

async function until(fn, label = "condition", ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("isClaudeAutoModeUncheckedSuccess matches only completed subtype:success turns flipped solely by auto_mode_unchecked", () => {
  const base = {
    type:"result",
    subtype:"success",
    is_error:true,
    stop_reason:"end_turn",
    result:"Desktop 1.2.7 is ready as a local Windows package.",
    permission_denials:[{ tool_name:"Bash", tool_use_id:"tu_1", tool_input:{ command:"cat a" }, auto_mode_unchecked:"no_verdict" }],
    errors:[UNCHECKED_ERR],
    session_id:"sess-1",
  };
  assert.equal(isClaudeAutoModeUncheckedSuccess(base), true);
  assert.equal(isClaudeAutoModeUncheckedSuccess({
    ...base,
    permission_denials:[{ tool_name:"Bash", tool_use_id:"tu_2", tool_input:{ command:"cat b" }, auto_mode_unchecked:"no_check_in_session" }],
  }), true);

  // Genuine stop-early failures and non-unchecked errors must never match.
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, subtype:"error_during_execution", stopped_by_permission_check:true }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, stopped_by_permission_check:true }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, deferred_tool_use:{ id:"tu_3", name:"Bash", input:{} } }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, api_error_status:429 }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, api_error_code:"rate_limit" }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, stop_reason:"refusal" }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, result:"" }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, result:"API Error: 500 internal error" }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, errors:["Not logged in. Please run /login"] }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, errors:["Other failure", UNCHECKED_ERR] }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, errors:[] }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, permission_denials:[] }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, permission_denials:[{ tool_name:"Bash", tool_use_id:"tu_4" }] }), false);
  assert.equal(isClaudeAutoModeUncheckedSuccess({ ...base, is_error:false }), false);
});

test("parseLine prefers errors over result on is_error and marks unchecked-only completed turns non-fatal", () => {
  const unchecked = Activity.parseLine(JSON.stringify({
    type:"result",
    subtype:"success",
    is_error:true,
    stop_reason:"end_turn",
    session_id:"s-ok",
    result:"All 782 tests pass.",
    permission_denials:[{ tool_name:"Bash", tool_use_id:"t1", auto_mode_unchecked:"no_verdict" }],
    errors:[UNCHECKED_ERR],
  }));
  assert.equal(unchecked.length, 1);
  assert.equal("failed" in unchecked[0], false);
  assert.equal(unchecked[0].claudeUncheckedSuccess, true);
  assert.equal(unchecked[0].claudeResult, "All 782 tests pass.");

  // Genuine error carrying both assistant text in result and error text in errors must report errors, not result.
  const stopped = Activity.parseLine(JSON.stringify({
    type:"result",
    subtype:"error_during_execution",
    is_error:true,
    stopped_by_permission_check:true,
    session_id:"s-err",
    result:"Partial markdown output that should not replace the error reason.",
    permission_denials:[{ tool_name:"Bash", tool_use_id:"t2", auto_mode_unchecked:"no_verdict" }],
    errors:["Permission check halted execution.", UNCHECKED_ERR],
  }));
  assert.equal(stopped[0].failed, `Permission check halted execution. ${UNCHECKED_ERR}`);
  assert.equal(stopped[0].claudeUncheckedSuccess, undefined);

  // API error with empty errors still falls back to result.
  const apiErr = Activity.parseLine(JSON.stringify({
    type:"result",
    subtype:"success",
    is_error:true,
    session_id:"s-api",
    result:"API Error: 429 rate limit exceeded",
  }));
  assert.equal(apiErr[0].failed, "API Error: 429 rate limit exceeded");
  assert.equal(claudeErrorsText({ errors:[{ message:"Obj error" }, "Plain error"] }), "Obj error Plain error");
});

test("Claude adapter sets CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1 only in auto mode", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-unchecked-env-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const makeAgents = helpBody => {
    const dir = fs.mkdtempSync(path.join(root, "h-")), bin = path.join(dir, "bin");
    fs.mkdirSync(bin, { recursive:true });
    fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\n${helpBody}\n`, { mode:0o755 });
    return { dir, agents:createAgents({ env:{ HOME:dir, PATH:bin }, appFolders:[] }) };
  };
  const newHelp = 'echo \'  --permission-mode <mode>  (choices: "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan")\'';
  const oldHelp = 'echo \'  --permission-mode <mode>  (choices: "acceptEdits", "bypassPermissions", "plan")\'';

  const auto = makeAgents(newHelp);
  const autoCmd = auto.agents.command("claude", { workdir:auto.dir, docs:auto.dir, also:[] });
  assert.equal(autoCmd.permissionMode, "auto");
  assert.equal(autoCmd.env?.CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR, "1");

  const fullCmd = auto.agents.command("claude", { workdir:auto.dir, docs:auto.dir, also:[], access:"full" });
  assert.equal(fullCmd.permissionMode, "bypassPermissions");
  assert.equal(fullCmd.env?.CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR, undefined);

  const old = makeAgents(oldHelp);
  const oldCmd = old.agents.command("claude", { workdir:old.dir, docs:old.dir, also:[] });
  assert.equal(oldCmd.permissionMode, "acceptEdits");
  assert.equal(oldCmd.env?.CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR, undefined);
});

test("Service marks a completed Claude run done even if an older/in-flight Claude exits 1 solely for auto_mode_unchecked", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-unchecked-svc-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });

  const spawnedEnvs = [];
  const agents = {
    available:() => [{ id:"claude", available:true, name:"Claude Code" }],
    classifier:() => null,
    command:(_id, opts) => ({
      command:"claude",
      args:["-p", "--permission-mode", "auto", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
      env:{ CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR:"1" },
      cwd:opts.workdir,
      stdin:true,
      input:"stream-json",
      permissionMode:"auto",
      steerMode:"live",
    }),
  };

  let scenario = "unchecked-success";
  let pidSeq = 94100;
  const service = new Service({
    directory:stateDir,
    agents,
    autoWatch:false,
    spawnFn:(_cmd, _args, opts) => {
      spawnedEnvs.push(opts.env);
      const child = makeFakeChild(++pidSeq);
      const runScenario = scenario;
      child.stdin.once("data", () => {
        const say = o => child.stdout.write(`${JSON.stringify(o)}\n`);
        say({ type:"system", subtype:"init", session_id:`sess-${pidSeq}`, model:"claude-opus-5-6" });
        if (runScenario === "unchecked-success") {
          const answer = "Desktop 1.2.7 is ready as a local Windows package. All checks passed.";
          say({ type:"assistant", message:{ content:[{ type:"text", text:answer }] } });
          say({
            type:"result",
            subtype:"success",
            is_error:true,
            stop_reason:"end_turn",
            session_id:`sess-${pidSeq}`,
            result:answer,
            permission_denials:[{ tool_name:"Bash", tool_use_id:"tu-1", auto_mode_unchecked:"no_verdict" }],
            errors:[UNCHECKED_ERR],
          });
          setImmediate(() => child.emit("close", 1));
        } else if (runScenario === "permission-stop") {
          say({ type:"assistant", message:{ content:[{ type:"text", text:"Partial answer text before halt." }] } });
          say({
            type:"result",
            subtype:"error_during_execution",
            is_error:true,
            stopped_by_permission_check:true,
            session_id:`sess-${pidSeq}`,
            result:"Partial answer text before halt.",
            permission_denials:[{ tool_name:"Bash", tool_use_id:"tu-2", auto_mode_unchecked:"no_verdict" }],
            errors:[UNCHECKED_ERR],
          });
          setImmediate(() => child.emit("close", 1));
        } else if (runScenario === "exit-code-2") {
          const answer = "Finished turn before non-1 crash.";
          say({ type:"assistant", message:{ content:[{ type:"text", text:answer }] } });
          say({
            type:"result",
            subtype:"success",
            is_error:true,
            stop_reason:"end_turn",
            session_id:`sess-${pidSeq}`,
            result:answer,
            permission_denials:[{ tool_name:"Bash", tool_use_id:"tu-3", auto_mode_unchecked:"no_verdict" }],
            errors:[UNCHECKED_ERR],
          });
          setImmediate(() => child.emit("close", 2));
        } else if (runScenario === "disk-full") {
          const answer = "Finished turn before disk-full flush failure.";
          say({ type:"assistant", message:{ content:[{ type:"text", text:answer }] } });
          say({
            type:"result",
            subtype:"success",
            is_error:true,
            stop_reason:"end_turn",
            session_id:`sess-${pidSeq}`,
            result:answer,
            permission_denials:[{ tool_name:"Bash", tool_use_id:"tu-4", auto_mode_unchecked:"no_verdict" }],
            errors:[UNCHECKED_ERR],
          });
          child.stderr.write("Error: Claude Code could not save this session's transcript because the disk is full (ENOSPC).\n");
          setImmediate(() => child.emit("close", 1));
        }
      });
      return child;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"ClaudeUnchecked", docsPath:docsDir });
  project.defaultAgent = "claude";
  service.store.save();

  // 1. Completed turn with auto_mode_unchecked + exit 1 -> Done (not Stopped)
  const okTopic = await service.createTopic(project, { text:"Upgrade desktop domain", agent:"claude", kinds:["ask", "work"], start:true });
  await until(() => {
    const doc = F.parseLine(service.readDoc(project, okTopic.slug));
    return doc.status !== "working" && !service.runs.size && !service.finishing.size;
  }, "unchecked-success finishes");
  const okDoc = F.parseLine(service.readDoc(project, okTopic.slug));
  const okDetail = service.store.readText(project, F.detailPath(okTopic.slug, "work-1")).text;
  assert.equal(okDoc.status, "done");
  assert.equal(okDoc.front.why, undefined);
  assert.match(okDetail, /Desktop 1\.2\.7 is ready/);
  assert.doesNotMatch(okDetail, /## Stopped/);
  assert.equal(spawnedEnvs[0]?.CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR, "1");

  // 2. Genuine permission-check stop -> Stopped, with o.errors (NOT partial answer text) as the reason
  scenario = "permission-stop";
  const stopTopic = await service.createTopic(project, { text:"Blocked run", agent:"claude", kinds:["ask", "work"], start:true });
  await until(() => {
    const doc = F.parseLine(service.readDoc(project, stopTopic.slug));
    return doc.status !== "working" && !service.runs.size && !service.finishing.size;
  }, "permission-stop finishes");
  const stopDoc = F.parseLine(service.readDoc(project, stopTopic.slug));
  const stopDetail = service.store.readText(project, F.detailPath(stopTopic.slug, "work-1")).text;
  assert.equal(stopDoc.status, "stopped");
  assert.match(String(stopDoc.front.why || ""), /Auto mode could not check some actions/);
  assert.doesNotMatch(String(stopDoc.front.why || ""), /Partial answer text before halt/);
  assert.match(stopDetail, /## Stopped[\s\S]*Auto mode could not check some actions/);

  // 3. Non-1 exit code is never swallowed by claudeUncheckedSuccess
  scenario = "exit-code-2";
  const crashTopic = await service.createTopic(project, { text:"Crash after result", agent:"claude", kinds:["ask", "work"], start:true });
  await until(() => {
    const doc = F.parseLine(service.readDoc(project, crashTopic.slug));
    return doc.status !== "working" && !service.runs.size && !service.finishing.size;
  }, "exit-code-2 finishes");
  assert.equal(F.parseLine(service.readDoc(project, crashTopic.slug)).status, "stopped");

  // 4. Post-result disk-full stderr is never swallowed by claudeUncheckedSuccess
  scenario = "disk-full";
  const diskTopic = await service.createTopic(project, { text:"Disk full after result", agent:"claude", kinds:["ask", "work"], start:true });
  await until(() => {
    const doc = F.parseLine(service.readDoc(project, diskTopic.slug));
    return doc.status !== "working" && !service.runs.size && !service.finishing.size;
  }, "disk-full finishes");
  assert.equal(F.parseLine(service.readDoc(project, diskTopic.slug)).status, "stopped");
});

test("Ask, KEPT_FIELDS, ClaudeResults.steer, and bot CLI sessions handle unchecked success and prefer errors over result", async () => {
  assert.ok(KEPT_FIELDS.includes("claudeUncheckedSuccess"), "survives PenEcho restart while keeper finishes");

  const run = { claudeUncheckedSuccess:true, steered:false, notices:1, asideTurn:true, claudeTurnText:"x" };
  ClaudeResults.steer(run);
  assert.equal(run.claudeUncheckedSuccess, false);

  const askOk = await Ask.runAgent(
    { command:"claude", args:["-p", "--output-format", "stream-json"], json:true },
    "Summarize status",
    {
      cwd:os.tmpdir(),
      spawnFn:() => {
        const child = makeFakeChild(94198);
        setImmediate(() => {
          child.stdout.write(`${JSON.stringify({ type:"assistant", message:{ content:[{ type:"text", text:"Clean summary." }] } })}\n`);
          child.stdout.write(`${JSON.stringify({
            type:"result", subtype:"success", is_error:true, session_id:"s1", result:"Clean summary.",
            permission_denials:[{ tool_name:"Bash", tool_use_id:"t1", auto_mode_unchecked:"no_verdict" }],
            errors:[UNCHECKED_ERR],
          })}\n`);
          child.emit("close", 1);
        });
        return child;
      },
    },
  );
  assert.equal(askOk, "Clean summary.");

  await assert.rejects(
    Ask.runAgent(
      { command:"claude", args:["-p", "--output-format", "stream-json"], json:true },
      "Summarize status",
      {
        cwd:os.tmpdir(),
        spawnFn:() => {
          const child = makeFakeChild(94199);
          setImmediate(() => {
            child.stdout.write(`${JSON.stringify({ type:"assistant", message:{ content:[{ type:"text", text:"Partial reply" }] } })}\n`);
            child.stdout.write(`${JSON.stringify({
              type:"result", subtype:"error_during_execution", is_error:true, stopped_by_permission_check:true,
              session_id:"s2", result:"Partial reply", errors:["Permission check halted execution."],
            })}\n`);
            child.emit("close", 1);
          });
          return child;
        },
      },
    ),
    err => /Permission check halted execution\./.test(err.message) && !/Partial reply/.test(err.message),
  );

  // ClaudeResults.recover accepts an unchecked-only subtype:"success" result when recovering an earlier reply.
  const recDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-recover-unchecked-"));
  const logFile = path.join(recDir, "work.log");
  try {
    const logLines = [
      "--- 2026-12-24 10:59 Work 1 (claude)",
      JSON.stringify({ type:"assistant", session_id:"sess-rec", message:{ content:[{ type:"text", text:"Primary answer." }] } }),
      JSON.stringify({
        type:"result", subtype:"success", is_error:true, session_id:"sess-rec", uuid:"res-1",
        result:"Primary answer.",
        permission_denials:[{ tool_name:"Bash", tool_use_id:"t1", auto_mode_unchecked:"no_verdict" }],
        errors:[UNCHECKED_ERR],
      }),
      JSON.stringify({ type:"system", subtype:"task_notification", session_id:"sess-rec" }),
      JSON.stringify({ type:"assistant", session_id:"sess-rec", message:{ content:[{ type:"text", text:"Later aside reply." }] } }),
      JSON.stringify({ type:"result", subtype:"success", is_error:false, session_id:"sess-rec", uuid:"res-2", result:"Later aside reply." }),
    ].join("\n") + "\n";
    fs.writeFileSync(logFile, logLines);
    const recovered = await ClaudeResults.recover(
      logFile,
      Buffer.byteLength(logLines),
      { label:"Work 1", sessionId:"sess-rec", results:["res-1", "res-2"] },
      "Later aside reply.",
    );
    assert.equal(recovered, "Primary answer.\n\nLater aside reply.");
  } finally {
    fs.rmSync(recDir, { recursive:true, force:true });
  }

  const stubMcp = async () => ({ serverName:"penecho-bot", url:"http://127.0.0.1:0/mcp", headers:{}, close:async () => {} });

  // Bot CLI session: genuine error with both result and errors prefers errors (so quota classification works even when result has text).
  await assert.rejects(
    runClaudeBot({
      launch:{ command:"claude", prefixArgs:[] },
      request:{ text:"hello" },
      specs:[],
      openMcp:stubMcp,
      spawnFn:() => {
        const child = makeFakeChild(94200);
        setImmediate(() => {
          child.stdout.write(`${JSON.stringify({ type:"result", subtype:"error_during_execution", is_error:true, result:"Partial reply", errors:["Error 429: rate limit exceeded"] })}\n`);
          child.emit("close", 1);
        });
        return child;
      },
    }),
    err => err?.code === "BOT_QUOTA" && /rate limit exceeded/.test(err.message),
  );

  // Bot CLI session: unchecked-only subtype:"success" resolves as completed.
  const botOk = await runClaudeBot({
    launch:{ command:"claude", prefixArgs:[] },
    request:{ text:"hello" },
    specs:[],
    openMcp:stubMcp,
    spawnFn:() => {
      const child = makeFakeChild(94201);
      setImmediate(() => {
        child.stdout.write(`${JSON.stringify({ type:"assistant", message:{ content:[{ type:"text", text:"Bot completed reply." }] } })}\n`);
        child.stdout.write(`${JSON.stringify({
          type:"result", subtype:"success", is_error:true, stop_reason:"end_turn", result:"Bot completed reply.",
          permission_denials:[{ tool_name:"Bash", tool_use_id:"t1", auto_mode_unchecked:"no_verdict" }],
          errors:[UNCHECKED_ERR],
        })}\n`);
        child.emit("close", 1);
      });
      return child;
    },
  });
  assert.equal(botOk.finish, "completed");
  assert.equal(botOk.text, "Bot completed reply.");
});
