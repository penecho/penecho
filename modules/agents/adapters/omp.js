"use strict";
const { findCli } = require("./cli.js");
const { OMP_RPC_EVENT_FILTER } = require("../activity.js");

// Oh My Pi, a fork of Pi: the same JSON events and the same transcripts, in ~/.omp.
module.exports = {
  reportsEfforts:true,
  name:"omp", mono:"Om", color:"#7c3aed", role:"Build",
  cli:"omp", envVar:"OMP_CLI_PATH", install:process.platform === "win32" ? "irm https://omp.sh/install.ps1 | iex" : "curl -fsSL https://omp.sh/install | sh", extraFolders:[".local/bin", ".bun/bin", "AppData/Local/omp"],
  resolve(env) { return findCli(env, this.envVar, this.cli, this.extraFolders); },
  // Unlike Pi, omp asks before running tools, and nobody is there to answer, so --auto-approve is used. `--mode rpc-ui` enables live steer and extension_ui_request answering.
  // `--model` takes provider/id as its models.yml lists them, and `--thinking` a level (read in its own help).
  command(launch, { workdir, resume, model, effort }) { return { command:launch.command, args:[...launch.prefixArgs, "--mode", "rpc-ui", "--auto-approve", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : []), ...(resume ? ["--resume", resume] : [])], cwd:workdir, stdin:true, input:"pi-rpc", rpcEventFilter:OMP_RPC_EVENT_FILTER, dialect:"pi", steerMode:"live" }; },
  terminal:id => `omp --resume ${id}`,
  classify(launch) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-context-files", "--no-title"] }; },
  choose(launch, { model, effort } = {}) {
    return { command:launch.command, args:[...launch.prefixArgs, "-p", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-context-files", "--no-title", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], keeps:true };
  },
  answer(launch, { model, effort } = {}) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--mode=json", "--no-session", "--tools=read,grep,glob", "--auto-approve", "--no-extensions", "--no-skills", "--no-context-files", "--no-title", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], dialect:"pi" }; },
  // Only tools that read are offered, so approving them all changes nothing.
  review(launch, { model, effort }) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--mode=json", "--no-session", "--tools=read,grep,glob", "--auto-approve", "--no-extensions", "--no-skills", "--no-context-files", "--no-title", ...(model ? ["--model", model] : []), ...(effort ? ["--thinking", effort] : [])], dialect:"pi" }; },
};
