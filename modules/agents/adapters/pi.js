"use strict";
const { findCli } = require("./cli.js");

module.exports = {
  reportsEfforts:true,
  name:"Pi", mono:"Pi", color:"#0f766e", role:"Build",
  cli:"pi", envVar:"PI_CLI_PATH", install:process.platform === "win32" ? "irm https://pi.dev/install.ps1 | iex" : "curl -fsSL https://pi.dev/install.sh | sh", extraFolders:[".local/bin", ".pi/agent/bin", "AppData/Roaming/npm"],
  resolve(env) { return findCli(env, this.envVar, this.cli, this.extraFolders); },
  // `--model` takes provider/id, as its settings list them. RPC mode supports live mid-run steer, follow-up prompts, and extension_ui_request answering.
  command(launch, { workdir, resume, model, effort }) { return { command:launch.command, args:[...launch.prefixArgs, "--mode", "rpc", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : []), ...(resume ? ["--session", resume] : [])], cwd:workdir, stdin:true, input:"pi-rpc", dialect:"pi", steerMode:"live" }; },
  terminal:id => `pi --session ${id}`,
  classify(launch) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-context-files"] }; },
  choose(launch, { model, effort } = {}) {
    return { command:launch.command, args:[...launch.prefixArgs, "-p", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-context-files", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], keeps:true };
  },
  answer(launch, { model, effort } = {}) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--mode", "json", "--no-session", "--tools", "read,grep,find,ls", "--no-extensions", "--no-skills", "--no-context-files", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], dialect:"pi" }; },
  // Its JSON lines say each step as it goes, for the review's panel.
  review(launch, { model, effort }) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--mode", "json", "--no-session", "--tools", "read,grep,find,ls", "--no-extensions", "--no-skills", "--no-context-files", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], dialect:"pi" }; },
};
