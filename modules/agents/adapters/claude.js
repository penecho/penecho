"use strict";
const { firstLaunch, managed, askAhead, openLink, askLaunch } = require("./cli.js");
const { resolveClaudeLaunch } = require("../../../packages/providers/claude-cli.js");
const Memory = require("../../projects/memory.js");
const { RUN_COMMANDS } = require("../../../packages/agent-core/run-commands.js");
// Claude Code's auto mode, its own reviewer for each command, is a choice of --permission-mode only in newer versions. An older one stops at an unknown choice,
// so the choices its help lists are read once. Help that cannot be read keeps acceptEdits, the mode every version takes.
const claudeModes = new Map(), offersAuto = text => /--permission-mode[\s\S]{0,400}?choices:[^)]*"auto"/.test(text);
function claudeTakesAuto(launch, env) {
  const key = [launch.command, ...launch.prefixArgs].join("\0");
  if (!claudeModes.has(key)) {
    let text = "";
    try { text = askLaunch(launch, ["--help"], env); } catch { /* No answer, so the older mode. */ }
    claudeModes.set(key, offersAuto(text));
  }
  return claudeModes.get(key);
}
// The level picked for a Claude Code run. `--effort` alone does not decide it: a CLAUDE_CODE_EFFORT_LEVEL in the shell PenEcho was started from, or in the `env` of
// Claude's own settings, comes before it, and the run would go at that level while PenEcho shows this one. Settings given on the command line come before both (read on the wire, 2.1.300).
const claudeEffort = effort => (effort ? ["--effort", effort, "--settings", JSON.stringify({ env:{ CLAUDE_CODE_EFFORT_LEVEL:effort } })] : []);

module.exports = {
  reset() { claudeModes.clear(); },
  name:"Claude Code", mono:"Cl", color:"#a8502a", role:"Discuss and review", desktopName:"Claude",
  cli:"claude", envVar:"CLAUDE_CLI_PATH", install:process.platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash",
  // `claude auth status` prints JSON whose loggedIn says it all. Anything else is no answer.
  signIn:{ args:["auth", "status"], ok:({ stdout }) => { const { loggedIn } = JSON.parse(stdout); return typeof loggedIn === "boolean" ? loggedIn : null; }, login:"claude auth login" },
  resolve:(env, paths) => firstLaunch(file => resolveClaudeLaunch(file, env), [env.CLAUDE_CLI_PATH, "claude", managed("claude-cli", paths)].filter(Boolean)),
  ahead(launch, env, ask) { askAhead(claudeModes, launch, ["--help"], env, offersAuto, ask); },
  command(launch, { workdir, docs, also = [], resume, instructions, name, model, effort, access, budget = 0, env = process.env }) {
    // Nobody is there to answer a permission prompt. In auto mode Claude's own reviewer approves what is safe, chained commands included, and turns down
    // what goes beyond the request; a turned-down command is told why and the run goes on (PE-485: in acceptEdits 8.5% of its commands were refused by shape alone).
    // The everyday tools stay listed too: where auto mode is not offered to the account, Claude starts in its manual mode, and they still run.
    // Full access, picked in Settings, approves everything.
    const mode = access === "full" ? "bypassPermissions" : claudeTakesAuto(launch, env) ? "auto" : "acceptEdits";
    // PenEcho's instructions go in the system prompt, which Claude Code records with the conversation and sends again on every resume, so its app shows only the person's words.
    // A new conversation is named after its Topic. Left to itself, Claude's app calls many of them "General coding session".
    // Its words come in as JSON lines on a pipe left open while it works, so more of them can join the turn, as typing into Claude while it works does.
    const shell = RUN_COMMANDS.map(tool => `Bash(${tool}:*)`);
    // The project's memory command too, as PenEcho tells the agent to type it and with its path bare. Without it, every unattended run stops there.
    const memory = docs ? [...new Set([Memory.commandFor(docs), Memory.commandFor(docs).replace(/'([^'\s]*)'/, "$1")])].map(cmd => `Bash(${cmd}:*)`) : [];
    // Computer use and MCP browser tools stay discoverable without blanket pre-approval; --allowedTools only pre-approves everyday tools,
    // while other tools continue through Claude's auto-reviewer or PenEcho's permission prompt flow.
    // In auto mode, disable Claude Code 2.1.337+'s retroactive failure on earlier unchecked calls once Claude recovers and finishes cleanly;
    // genuine permission-check stops still fail with subtype:"error_during_execution" and exit 1.
    const envOverrides = mode === "auto" ? { env:{ CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR:"1" } } : {};
    return { command:launch.command, args:[...launch.prefixArgs, "-p", ...(resume ? ["--resume", resume] : []), ...(model ? ["--model", model] : []), ...claudeEffort(effort), ...(name && !resume ? ["--name", name] : []), "--permission-mode", mode, "--permission-prompt-tool", "stdio", ...(budget > 0 ? ["--max-budget-usd", String(budget)] : []), ...[docs, ...also].flatMap(folder => ["--add-dir", folder]), "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--allowedTools", ["Read", "Edit", "Write", "Glob", "Grep", "Task", "TodoWrite", "WebFetch", "WebSearch", ...shell, ...memory].join(","), ...(instructions ? ["--append-system-prompt", instructions] : [])], ...envOverrides, cwd:workdir, stdin:true, input:"stream-json", ownInstructions:true, permissionMode:mode, steerMode:"live" };
  },
  // The app's own link, which goes to the session it already has or adds this one. `claude --desktop --resume` refuses any session a process still holds, and a conversation in the app always has one.
  macApp:{ names:["Claude"], bundle:"com.anthropic.claudefordesktop", from:"1.1.9669" },
  desktop(launch, id) { return openLink(`claude://resume?session=${encodeURIComponent(id)}`); },
  desktopNew(launch, folder) { return openLink(`claude://code/new?folder=${encodeURIComponent(folder)}`); },
  classify(launch) { return { command:launch.command, args:[...launch.prefixArgs, "-p", "--model", "haiku", "--no-session-persistence", "--tools", "", "--output-format", "text"] }; },
  choose(launch, { model, effort } = {}) {
    return { command:launch.command, args:[...launch.prefixArgs, "-p", ...(model ? ["--model", model] : []), ...claudeEffort(effort || "low"), "--safe-mode", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands", "--tools", "", "--output-format", "text"], keeps:true, streamChoose:true };
  },
  // Ask tab: read-only access to the project docs and code folders so it can inspect Lines, Work files and (if needed) code without editing or keeping a session.
  answer(launch, { model, effort, dirs = [] } = {}) {
    const extra = [...new Set((dirs || []).filter(Boolean))].flatMap(folder => ["--add-dir", folder]);
    return { command:launch.command, args:[...launch.prefixArgs, "-p", ...(model ? ["--model", model] : []), ...claudeEffort(effort), "--no-session-persistence", "--strict-mcp-config", "--tools", "Read,Grep,Glob,Bash", "--allowedTools", "Read,Grep,Glob,Bash(rg:*),Bash(ls:*),Bash(git status:*),Bash(git log:*),Bash(git diff:*),Bash(git show:*)", ...extra, "--output-format", "stream-json", "--verbose"], json:true };
  },
  // A review of finished work: it may read the folders and run commands that change nothing, as often as it needs. Nothing that edits is offered, and nobody is there to approve anything else.
  review(launch, { model, effort, dirs = [] }) { return { command:launch.command, args:[...launch.prefixArgs, "-p", ...(model ? ["--model", model] : []), ...claudeEffort(effort), "--no-session-persistence", "--strict-mcp-config", "--tools", "Read,Grep,Glob,Bash", "--allowedTools", "Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*),Bash(git status:*)", ...(dirs.length ? ["--add-dir", dirs.join(",")] : []), "--output-format", "stream-json", "--verbose"], json:true }; },
  // Every conversation a process holds right now, Claude's desktop app included. Carrying on one of those from here would make a copy the app never sees.
  openNow(launch) { return { command:launch.command, args:[...launch.prefixArgs, "agents", "--json"] }; },
};
