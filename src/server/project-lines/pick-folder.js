"use strict";
const { execFile, spawn:spawnChild } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// The system's own "Choose folder" dialog, opened by the PenEcho server for a
// page in a browser on the same computer, which cannot learn a folder's path
// itself. One dialog at a time; closing it is a cancel, not an error.

const WAIT_MS = 10 * 60 * 1000;
// On a Mac the dialog's first opening in a process is the slow part: making the system's panel took 2 to 4 s on a busy computer, showing
// one already made 0.3 to 0.7 s. So a helper makes the panel as soon as a page shows a form with Choose… (warm) and waits, at most
// WARM_MS, for the click: it shows the panel when the file it was given appears, with the dialog's words in it. It ends with its server.
const WARM_MS = 5 * 60 * 1000;
const MAC_HELPER = `ObjC.import("AppKit"); ObjC.import("unistd");
function run(argv) {
  const ask = argv[0], parent = Number(argv[1]) || 0, app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.canCreateDirectories = true;
  const files = $.NSFileManager.defaultManager, loop = $.NSRunLoop.currentRunLoop;
  for (let n = 0; !files.fileExistsAtPath(ask); n++) {
    loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
    if (parent && n % 20 === 0 && $.getppid() !== parent) return "";
  }
  const words = $.NSString.stringWithContentsOfFileEncodingError(ask, $.NSUTF8StringEncoding, null);
  if (words && words.length) panel.message = words;
  panel.prompt = $("Choose");
  app.activateIgnoringOtherApps(true);
  return panel.runModal == $.NSModalResponseOK ? "path " + panel.URL.path.js : "canceled";
}`;
const quote = text => String(text).replace(/["\\]/g, "\\$&");
function commandFor(platform, prompt, env = process.env) {
  if (platform === "darwin") return ["osascript", ["-e", "activate", "-e", `POSIX path of (choose folder with prompt "${quote(prompt)}")`]];
  if (platform === "win32") {
    const root = env && Object.entries(env).find(([key, value]) => /^(?:systemroot|windir)$/i.test(key) && String(value || "").trim())?.[1];
    const shell = root ? path.win32.join(String(root).trim(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
    return [shell, ["-NoProfile", "-WindowStyle", "Hidden", "-STA", "-Command",
      // The path goes out as UTF-8 bytes: Console.Out would use the system's code page, and a Chinese name would not come back.
      `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Windows.Forms; $owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false}; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; $dialog.Description = '${String(prompt).replace(/'/g, "''")}'; if ($dialog.ShowDialog($owner) -eq 'OK') { $bytes = [Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath); $out = [Console]::OpenStandardOutput(); $out.Write($bytes, 0, $bytes.Length); $out.Flush() }`]];
  }
  return ["zenity", ["--file-selection", "--directory", `--title=${prompt}`]];
}
// `spawn`: what starts the Mac helper. A picker given its own `run` and no `spawn` (a test) opens the dialog the plain way.
function createFolderPicker({ platform = process.platform, run = execFile, env = process.env, spawn = run === execFile ? spawnChild : null, warmMs = WARM_MS, waitMs = WAIT_MS } = {}) {
  let open = null, helper = null, shown = null;
  const helps = platform === "darwin" && typeof spawn === "function";
  function startHelper() {
    const ask = path.join(os.tmpdir(), `penecho-pick-${process.pid}-${crypto.randomBytes(6).toString("hex")}`), made = { ask, child:null, timer:null, ended:null, stopped:false };
    made.stop = () => { made.stopped = true; made.child?.kill(); };
    made.ended = new Promise(resolve => {
      let out = "";
      try {
        made.child = spawn("osascript", ["-l", "JavaScript", "-e", MAC_HELPER, ask, String(process.pid)], { stdio:["ignore", "pipe", "ignore"] });
        made.child.stdout.on("data", chunk => { if (out.length < 65536) out += chunk; });
        made.child.on("error", () => resolve(""));
        made.child.on("close", () => resolve(out.trim()));
      } catch { resolve(""); }
    }).finally(() => { clearTimeout(made.timer); if (helper === made) helper = null; try { fs.rmSync(ask, { force:true }); } catch { /* Left in the temp folder: it holds only the dialog's words. */ } });
    // Neither a helper nobody asked nor a dialog left open keeps the server from ending, or stays for good.
    made.child?.unref?.(); made.child?.stdout?.unref?.();
    made.timer = setTimeout(made.stop, warmMs);
    made.timer.unref?.();
    return made;
  }
  // A form with Choose… is on a page: the next click finds the panel made.
  function warm() { if (helps && !open && !helper) helper = startHelper(); return helps; }
  function close() { helper?.stop(); helper = null; shown?.stop(); }
  function plain(prompt) {
    const [command, args] = commandFor(platform, prompt, env);
    return new Promise(resolve => {
      run(command, args, { timeout:WAIT_MS, windowsHide:platform === "win32", maxBuffer:64 * 1024 }, (error, stdout) => {
        const windows = platform === "win32", paths = windows ? path.win32 : path.posix, raw = windows ? String(stdout || "") : String(stdout || "").trim();
        // A drive keeps its slash: "D:" alone is not an absolute path.
        const bare = raw.replace(windows ? /[\\/]+$/ : /\/+$/, ""), chosen = raw && bare.length < paths.parse(raw).root.length ? paths.parse(raw).root : bare;
        // On Windows a cancel ends well with nothing written, so anything else is a dialog that failed: the page shows the folders itself.
        const lost = windows && !error?.killed ? { unavailable:true } : { canceled:true };
        if (error && error.code === "ENOENT") resolve({ unavailable:true });
        else if (!chosen) resolve(error ? lost : { canceled:true });
        else if (!paths.isAbsolute(chosen)) resolve(lost);
        else { try { resolve(fs.statSync(chosen).isDirectory() ? { path:chosen } : lost); } catch { resolve(lost); } }
      });
    });
  }
  async function helped(prompt) {
    const mine = shown = helper || startHelper();
    helper = null;
    clearTimeout(mine.timer);
    mine.timer = setTimeout(mine.stop, waitMs);
    mine.timer.unref?.();
    try { fs.writeFileSync(mine.ask, String(prompt), { mode:0o600 }); } catch { mine.child?.kill(); }
    const said = await mine.ended;
    if (shown === mine) shown = null;
    // A helper that said nothing without being stopped here never showed its panel (no osascript, or it broke): the plain dialog still can.
    if (!said && !mine.stopped) return plain(prompt);
    if (!said.startsWith("path ")) return { canceled:true };
    const chosen = said.slice(5).replace(/\/+$/, "") || "/";
    try { return path.posix.isAbsolute(chosen) && fs.statSync(chosen).isDirectory() ? { path:chosen } : { canceled:true }; } catch { return { canceled:true }; }
  }
  function pick({ prompt = "Choose a folder" } = {}) {
    if (open) return open;
    // Whoever chose once may choose again: the next panel is made while they look at the first one's answer.
    open = (helps ? helped(prompt) : plain(prompt)).finally(() => { open = null; if (helps) warm(); });
    return open;
  }
  return { pick, warm, close };
}

module.exports = { createFolderPicker, commandFor };
