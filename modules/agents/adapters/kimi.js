"use strict";
const { firstLaunch, managed, askAhead, acpSupport, offersAcp, acpKey, supportsAcp } = require("./cli.js");
const path = require("node:path");
const { resolveKimiLaunch, mapKimiEffort } = require("../../../packages/providers/kimi-cli.js");
const { inDesktop } = require("../kimi-sessions.js");

module.exports = {
  reportsEfforts:true,
  name:"Kimi", mono:"Ki", color:"#16181d", role:"Build", desktopName:"Kimi",
  cli:"kimi", envVar:"KIMI_CLI_PATH", install:process.platform === "win32" ? "irm https://code.kimi.com/kimi-code/install.ps1 | iex" : "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash", installFrom:"Kimi Code",
  // Kimi Code on the command line: user's ~/.kimi-code/bin or PenEcho's managed tools/kimi/bin.
  resolve:(env, paths) => { const home = env.HOME || env.USERPROFILE; return firstLaunch(file => resolveKimiLaunch(file, env), [env.KIMI_CLI_PATH, "kimi", ...(home ? [path.join(home, ".kimi-code", "bin", process.platform === "win32" ? "kimi.exe" : "kimi")] : []), managed("kimi-cli", paths)].filter(Boolean)); },
  // With --prompt Kimi approves its own tool calls and asks nothing. When Kimi supports ACP (`kimi acp`), PenEcho uses ACP
  // with `mode: "yolo"` for live same-process mid-turn steering (`session/cancel` + `session/prompt`), falling back to `--prompt` on older builds.
  ahead(launch, env, ask) {
    if (env?.PENECHO_ACP !== "0") askAhead(acpSupport, launch, ["acp", "--help"], env, offersAcp, ask, acpKey(launch), { includeStderr:true });
  },
  command(launch, { workdir, docs, gitDir, also = [], resume, plain, acp, allowAcpProbe = false, model, effort, env = process.env }) {
    const extraDirs = [docs, ...(gitDir ? [gitDir] : []), ...also].filter(Boolean);
    const useAcp = !plain && (acp === true || supportsAcp(launch, env, { allowProbe:allowAcpProbe }));
    if (useAcp) {
      const mappedEffort = mapKimiEffort(effort) || "";
      return {
        command:launch.command,
        args:[...launch.prefixArgs, "acp"],
        cwd:workdir,
        protocol:"acp",
        acp:{ agent:"kimi", cwd:workdir, resume:resume || null, additionalDirectories:extraDirs, model:model || "", effort:mappedEffort, mode:"yolo", autoApprovePermissions:true },
        env:{ KIMI_CODE_NO_AUTO_UPDATE:"1", ...(effort ? { KIMI_MODEL_THINKING_EFFORT:effort } : {}) },
        dialect:"kimi",
        steerMode:"live",
      };
    }
    const folders = extraDirs.flatMap(folder => ["--add-dir", folder]);
    // Kimi Code takes its reasoning level from the environment, as PenEcho's Canvas connection to it does.
    return { command:launch.command, args:[...launch.prefixArgs, ...(resume ? ["--session", resume] : []), ...(model ? ["--model", model] : []), ...folders, "--output-format", "stream-json", "--prompt"], cwd:workdir, promptLast:true, env:{ KIMI_CODE_NO_AUTO_UPDATE:"1", ...(effort ? { KIMI_MODEL_THINKING_EFFORT:effort } : {}) }, dialect:"kimi", steerMode:"interrupt-resume" };
  },
  // Either one installed is enough, and the desktop app comes first. Its links open no conversation and no folder: kimi-work://share and kimi-work://plugin-detail have pages of their own,
  // and any other kimi-work:// link brings Kimi forward on its Kimi Work page (read in 3.2.25). It runs Kimi Code inside, but ships no kimi command, so only the command line runs in the background.
  macApp:{ names:["Kimi"], bundle:"com.moonshot.kimichat", from:"3.2" },
  appCounts:true, appFirst:true, appLink:"kimi-work://home",
  // The desktop app keeps its own conversations. One had on the command line opens there again, in a terminal.
  appHolds:id => inDesktop(id),
  cliTerminal:true,
  terminal:(id, program = "kimi") => (id && !inDesktop(id) ? `${program} --session ${id}` : ""),
  // Ask tab: --prompt cannot be had with --plan, and it keeps the conversation, so it runs in an isolated folder with --add-dir pointing at the project folders it may read.
  answer(launch, { model, effort, resume, dirs = [] } = {}) {
    const extra = [...new Set((dirs || []).filter(Boolean))].flatMap(folder => ["--add-dir", folder]);
    return { command:launch.command, args:[...launch.prefixArgs, ...(resume ? ["--session", resume] : []), ...(model ? ["--model", model] : []), ...extra, "--output-format", "stream-json", "--prompt"], promptLast:true, env:{ KIMI_CODE_NO_AUTO_UPDATE:"1", ...(effort ? { KIMI_MODEL_THINKING_EFFORT:effort } : {}) }, dialect:"kimi", keeps:true, resumes:true };
  },
  choose(launch, { model, effort } = {}) {
    return { ...this.answer(launch, { model, effort, dirs:[] }), earlyExitOnResult:true };
  },
};
