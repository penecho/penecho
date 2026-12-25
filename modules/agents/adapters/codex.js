"use strict";
const { firstLaunch, openLink } = require("./cli.js");
const { commonPosixCodexPaths, commonWindowsCodexPaths, resolveCodexLaunch, prepareCodexEnv, findCodexInApp, namesCodex } = require("../../../packages/providers/codex-cli.js");

module.exports = {
  name:"Codex", mono:"Cx", color:"#2b303a", role:"Build", desktopName:"Codex",
  cli:"codex", envVar:"CODEX_CLI_PATH", install:process.platform === "win32" ? "irm https://chatgpt.com/codex/install.ps1 | iex" : "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  // `codex login status` exits 0 only when signed in, and says "Not logged in" when not. Any other failure is no answer.
  signIn:{ args:["login", "status"], ok:({ status, stdout, stderr }) => (status === 0 ? true : /not logged in/i.test(stdout + stderr) ? false : null), login:"codex login" },
  resolve:(env, paths = {}) => {
    const fromEnv = env.CODEX_CLI_PATH ? firstLaunch(file => resolveCodexLaunch(file, env), [env.CODEX_CLI_PATH]) : null;
    if (fromEnv && namesCodex(env.CODEX_CLI_PATH)) return fromEnv;
    const appLaunch = paths.fromApps
      ? firstLaunch(file => resolveCodexLaunch(file, env), [findCodexInApp(env, { platform:paths.platform, home:paths.home, appFolders:paths.appFolders, onFound:paths.onAppFound })].filter(Boolean))
      : null;
    // The user's own Codex CLI or official Codex desktop app comes before the copy PenEcho once installed, which is left for a
    // computer with no other Codex.
    const extraCliPaths = paths.platform === "win32"
      ? commonWindowsCodexPaths(env, { platform:paths.platform, home:paths.home })
      : commonPosixCodexPaths(env, { platform:paths.platform, home:paths.home, includeSystemDirs:paths.fromApps, systemDirs:paths.systemDirs });
    const cliLaunch = firstLaunch(file => resolveCodexLaunch(file, env), ["codex", ...extraCliPaths].filter(Boolean));
    // On Windows, an npm-managed codex under %APPDATA%\npm lacks BUILTIN\Users RX ACLs so Codex's restricted
    // sandbox user gets "Access is denied" executing apply_patch.bat. Prefer the official Codex Desktop App
    // (auto-updated under Program Files\WindowsApps with proper RX ACLs) over an npm wrapper when both exist.
    const isWindowsNpmWrapper = paths.platform === "win32" && cliLaunch && (cliLaunch.env?.CODEX_MANAGED_BY_NPM === "1" || /\\appdata\\roaming\\npm\\/i.test(`${cliLaunch.command} ${(cliLaunch.prefixArgs || []).join(" ")}`));
    if (isWindowsNpmWrapper && appLaunch) return appLaunch;
    return cliLaunch || appLaunch || fromEnv;
  },
  prepareEnv:(env, extra, platform, opts = {}) => prepareCodexEnv(env, extra, { platform, sandboxWindowsPath:opts.sandboxWindowsPath ?? true }),
  command(launch, { workdir, docs, gitDir, also = [], resume, plain, instructions, model, effort, access, network = false }) {
    // Codex's sandbox covers only named folders, and a worktree commits into the main repository's .git folder.
    const roots = [docs, ...(gitDir ? [gitDir] : []), ...also];
    // Full access (danger-full-access, approval-policy never) is the default so Codex runs as the normal user without
    // hitting Windows ACL/sandbox setup failures (e.g. admin-owned .git), matching Kimi, dsh, omp, OpenCode, Pi and Antigravity.
    // Picking Reviewed in Settings opts into Codex's workspace-write sandbox with its built-in auto-reviewer.
    // In Reviewed mode, an orchestrator's PenEcho calls use this computer's network, so network stays open for them (PE-658).
    const sandboxed = access === "reviewed";
    const full = !sandboxed;
    // A model and reasoning level picked for PenEcho go in as settings, which `codex exec` and `codex exec resume` both take.
    const picked = [...(model ? ["-c", `model=${JSON.stringify(model)}`] : []), ...(effort ? ["-c", `model_reasoning_effort=${JSON.stringify(effort)}`] : [])];
    if (plain) {
      const sandbox = full ? ["-c", 'sandbox_mode="danger-full-access"'] : ["-c", 'sandbox_mode="workspace-write"', "-c", `sandbox_workspace_write.writable_roots=${JSON.stringify(roots)}`, ...(network ? ["-c", "sandbox_workspace_write.network_access=true"] : [])];
      if (resume) return { command:launch.command, args:[...launch.prefixArgs, "exec", "resume", "--json", "--skip-git-repo-check", ...picked, "-c", 'approval_policy="never"', ...sandbox, resume, "-"], cwd:workdir, stdin:true, steerMode:"interrupt-resume", sandboxWindowsPath:!full };
      return { command:launch.command, args:[...launch.prefixArgs, "exec", "--json", ...picked, ...(full ? ["--sandbox", "danger-full-access"] : ["--sandbox", "workspace-write", ...roots.flatMap(folder => ["--add-dir", folder]), ...(network ? ["-c", "sandbox_workspace_write.network_access=true"] : [])]), "--skip-git-repo-check", "--cd", workdir, "-c", 'approval_policy="never"', "-"], cwd:workdir, stdin:true, steerMode:"interrupt-resume", sandboxWindowsPath:!full };
    }
    // A thread started through the app-server is listed with Codex's own desktop threads, which one from `codex exec` is not. PenEcho's instructions go in as developer instructions, which the app does not show.
    // In Reviewed mode, route approval requests to Codex's auto-reviewer (matching Codex Desktop; leaving approvalsReviewer unset defaults to "user", which PenEcho declines).
    const policy = full ? { approvalPolicy:"never", sandbox:"danger-full-access" } : { approvalPolicy:"on-request", approvalsReviewer:"auto_review", sandbox:"workspace-write" };
    return { command:launch.command, args:[...launch.prefixArgs, "app-server"], cwd:workdir, protocol:"app-server", ownInstructions:true, steerMode:"live", sandboxWindowsPath:!full, thread:{ cwd:workdir, ...policy, ...(model ? { model } : {}), ...(instructions ? { developerInstructions:instructions } : {}) }, turn:{ sandboxPolicy:full ? { type:"dangerFullAccess" } : { type:"workspaceWrite", writableRoots:roots, networkAccess:Boolean(network) }, ...(effort ? { effort } : {}) } };
  },
  // Codex's app can be called ChatGPT. A new thread takes the folder as its project, adding it to Codex's list if it is not there yet. That part of the link was read in version 26.1103.
  macApp:{ names:["Codex", "ChatGPT"], bundle:"com.openai.codex", newFrom:"26.1103" },
  desktop(launch, id) { return openLink(`codex://threads/${id}`); },
  desktopNew(launch, folder) { return openLink(`codex://threads/new?path=${encodeURIComponent(folder)}`); },
  classify(launch) { return { command:launch.command, args:[...launch.prefixArgs, "exec", "--ephemeral", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-c", 'approval_policy="never"', "-c", 'model_reasoning_effort="low"', "-"], json:true, sandboxWindowsPath:true }; },
  choose(launch, { model, effort } = {}) {
    return { command:launch.command, args:[...launch.prefixArgs, "exec", "--ephemeral", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-c", 'approval_policy="never"', ...(model ? ["-c", `model=${JSON.stringify(model)}`] : []), "-c", `model_reasoning_effort=${JSON.stringify(effort || "low")}`, "-"], json:true, keeps:true, earlyExitOnResult:true, sandboxWindowsPath:true };
  },
  // Low effort unless the saved agent says otherwise: the answer has to come quickly.
  answer(launch, { model, effort, quick = true }) { return { command:launch.command, args:[...launch.prefixArgs, "exec", "--ephemeral", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-c", 'approval_policy="never"', ...(model ? ["-c", `model=${JSON.stringify(model)}`] : []), ...(effort || quick ? ["-c", `model_reasoning_effort=${JSON.stringify(effort || "low")}`] : []), "-"], json:true, sandboxWindowsPath:true }; },
  // A review: the same read-only sandbox, where it can read and run commands that write nothing, in the code folder.
  // It is not a quick answer: a saved agent that names no effort reviews at Codex's own, as its card says, and not at low.
  review(launch, opts) { return this.answer(launch, { ...opts, quick:false }); },
};
