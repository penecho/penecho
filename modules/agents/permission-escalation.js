"use strict";

// Full access means PenEcho answers an agent's leftover permission requests itself (owner, 2026-12-14): Claude Code in bypassPermissions
// still asks now and then, and so may Codex. Only a very dangerous action goes to the person, with the reason it was not allowed by itself.
// escalationReason returns that reason in plain words, or "" when the request may be allowed.

const HOME_OR_ROOT = String.raw`(?:\/|~\/?|\$\{?HOME\}?\/?|\/\*|\*|\.\.?\/?|\/(?:Users|home|System|Library|Applications|usr|etc|bin|sbin|var|private|opt|Volumes)(?:\/[^\s;|&]*)?)`;

const SHELL_RULES = [
  [/\brm\s+(?:-[a-zA-Z]*(?:r[a-zA-Z]*f|f[a-zA-Z]*r)[a-zA-Z]*|(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*f|(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*f[a-zA-Z]*\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[rR]|--recursive\b[^;|&\n]*--force|--force\b[^;|&\n]*--recursive)\b/, "It deletes files and folders for good (rm -rf)."],
  [new RegExp(String.raw`\brm\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:--\s+)?["']?${HOME_OR_ROOT}["']?(?:\s|$|;|&|\|)`), "It deletes a whole system, home or parent folder."],
  [/\bfind\b[^;|&\n]*\s(?:-delete\b|-exec\s+rm\b)/, "It deletes every file it finds (find -delete)."],
  [/(?:^|[;&|(]\s*|\bthen\s+|\bdo\s+)sudo\b/, "It runs as the computer's administrator (sudo)."],
  [/\b(?:mkfs(?:\.\w+)?|newfs_\w+|fdisk|diskutil\s+(?:erase\w*|partition\w*|reformat|zeroDisk|randomDisk|secureErase|apfs\s+delete\w*))\b/, "It can wipe a disk."],
  [/\bdd\b[^;|&\n]*\bof=\/dev\//, "It writes straight onto a disk device (dd)."],
  [/>\s*\/dev\/(?:disk|rdisk|sd[a-z]|nvme)/, "It writes straight onto a disk device."],
  [/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, "It is a fork bomb that freezes the computer."],
  [/\bgit\s+(?:-[cC]\s+\S+\s+)*push\b/, "It sends commits to the shared repository (git push)."],
  [/\bgit\s+(?:-[cC]\s+\S+\s+)*reset\s+[^;|&\n]*--hard\b/, "It throws away uncommitted changes (git reset --hard)."],
  [/\bgit\s+(?:-[cC]\s+\S+\s+)*clean\s+[^;|&\n]*-[a-zA-Z]*f/, "It deletes untracked files (git clean -f)."],
  [/\bgit\s+(?:-[cC]\s+\S+\s+)*branch\s+[^;|&\n]*(?:-D\b|--delete\s+--force|-d\s+-f)/, "It deletes a branch that may hold unmerged work (git branch -D)."],
  [/\bgit\s+(?:-[cC]\s+\S+\s+)*stash\s+(?:clear|drop)\b/, "It throws away stashed changes (git stash clear/drop)."],
  [/\bgh\s+(?:repo\s+delete|pr\s+merge|release\s+(?:create|delete))\b/, "It changes the shared GitHub repository (merge, release or delete)."],
  [/\b(?:npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/, "It publishes a package for everyone."],
  [/\b(?:curl|wget)\b[^;\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|fish|python3?|node|perl|ruby)\b/, "It downloads code and runs it straight away."],
  [/\b(?:shutdown|reboot|halt)\b|\bkillall\s+(?:-\d+\s+)?(?:Finder|Dock|WindowServer|loginwindow)\b|\bkill\s+-(?:9|KILL)\s+-1\b/, "It shuts down or disrupts the whole computer."],
  [/\blaunchctl\s+(?:unload|bootout|remove|disable)\b/, "It stops or removes a system service (launchctl)."],
  [/\bch(?:mod|own)\s+(?:-[a-zA-Z]*R[a-zA-Z]*\s+)[^;|&\n]*(?:\s|^)["']?(?:\/|~|\$HOME)(?:["'\s]|$|\/(?:System|Library|usr|etc|bin)\b)/, "It changes permissions across a system or home folder."],
  [/\bsecurity\s+delete-(?:generic|internet)-password\b|\bsecurity\s+delete-keychain\b/, "It deletes saved passwords from the keychain."],
  [/\b(?:drop\s+(?:database|schema|table)|truncate\s+table)\b/i, "It deletes database data (DROP/TRUNCATE)."],
  [/\bRemove-Item\b[^;|&\n]*-Recurse\b[^;|&\n]*-Force\b|\bRemove-Item\b[^;|&\n]*-Force\b[^;|&\n]*-Recurse\b|\brd\s+\/s\s+\/q\b|\bformat\s+[a-zA-Z]:/i, "It deletes files and folders for good."],
];

const PATH_RULES = [
  [/(?:^|\/)\.ssh\/|(?:^|\/)\.gnupg\/|(?:^|\/)\.aws\/|(?:^|\/)\.kube\/config|(?:^|\/)\.netrc$|(?:^|\/)\.npmrc$|(?:^|\/)\.docker\/config\.json$/, "It changes sign-in keys or credentials."],
  [/(?:^|\/)\.(?:zshrc|zprofile|zshenv|bashrc|bash_profile|profile|config\/fish\/config\.fish)$|\/Library\/LaunchAgents\/|\/Library\/LaunchDaemons\//, "It changes what runs when you log in or open a terminal."],
  [/^\/(?:System|usr|bin|sbin|etc|private\/etc|Library)\//, "It changes a system file."],
];

function shellCommandOf(input) {
  if (!input || typeof input !== "object") return typeof input === "string" ? input : "";
  const c = input.command ?? input.cmd ?? input.script;
  return Array.isArray(c) ? c.join(" ") : typeof c === "string" ? c : "";
}

function pathsOf(input) {
  if (!input || typeof input !== "object") return [];
  const out = [];
  for (const k of ["file_path", "path", "notebook_path", "filePath"]) if (typeof input[k] === "string") out.push(input[k]);
  if (Array.isArray(input.edits)) for (const e of input.edits) if (typeof e?.file_path === "string") out.push(e.file_path);
  return out;
}

function commandReason(command) {
  const text = String(command || "");
  if (!text.trim()) return "";
  return SHELL_RULES.find(([pattern]) => pattern.test(text))?.[1] || "";
}

function pathReason(paths, home = process.env.HOME || "") {
  for (const raw of paths) {
    let p = String(raw || "").trim();
    if (!p) continue;
    if (home && p.startsWith("~/")) p = home + p.slice(1);
    const hit = PATH_RULES.find(([pattern]) => pattern.test(p));
    if (hit) return hit[1];
  }
  return "";
}

// toolName/input as an agent sends them: Claude's tool_name + input, or a Codex approval's method + params.
function escalationReason(toolName, input, { home } = {}) {
  const command = shellCommandOf(input);
  const fromCommand = commandReason(command);
  if (fromCommand) return fromCommand;
  const paths = pathsOf(input);
  if (input && typeof input === "object" && input.fileChanges && typeof input.fileChanges === "object") paths.push(...Object.keys(input.fileChanges));
  return pathReason(paths, home);
}

module.exports = { escalationReason, commandReason, pathReason };
