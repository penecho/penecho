"use strict";
// Writing a file whole, also when Windows holds the old one open for a moment.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { failure } = require("../../../packages/platform/failure.js");

// A plain rename drops whichever file occupies the destination at commit time. For
// generated status, retain that exact file until we have verified its contents.
let displaceStatus;
function statusReplacement() {
  if (displaceStatus) return displaceStatus;
  const koffi = require("koffi");
  if (process.platform === "win32") {
    const dll = koffi.load("kernel32.dll");
    const replace = dll.func("int __stdcall ReplaceFileW(str16, str16, str16, uint32_t, void *, void *)");
    const lastError = dll.func("uint32_t __stdcall GetLastError()");
    displaceStatus = (file, temp, recovery) => {
      if (!replace(path.toNamespacedPath(file), path.toNamespacedPath(temp), path.toNamespacedPath(recovery), 0, null, null)) {
        const code = lastError();
        // ReplaceFileW can move the original to the backup even when publication fails.
        if (code === 1177 || fs.existsSync(recovery)) throw statusConflict(recovery);
        throw new Error(`Could not replace ${file} (Windows error ${code}).`);
      }
    };
  } else {
    const libc = koffi.load(null);
    let exchange;
    if (process.platform === "darwin") {
      const swap = libc.func("int renamex_np(str, str, unsigned int)");
      exchange = (a, b) => swap(a, b, 2); // RENAME_SWAP
    } else if (process.platform === "linux") {
      const swap = libc.func("int renameat2(int, str, int, str, unsigned int)");
      exchange = (a, b) => swap(-100, a, -100, b, 2); // AT_FDCWD, RENAME_EXCHANGE
    } else {
      throw new Error("This platform cannot safely replace a Line status.");
    }
    displaceStatus = (file, temp, recovery, staged) => {
      fs.renameSync(temp, recovery);
      if (exchange(recovery, file) !== 0) {
        const errno = koffi.errno();
        // Some network filesystems can report failure after a rename took effect.
        // Clean up only if the recovery name still identifies our staged inode.
        const left = fs.lstatSync(recovery, { throwIfNoEntry:false });
        if (left && (!left.ino || left.ino !== staged.ino || left.dev !== staged.dev)) throw statusConflict(recovery);
        if (left) fs.unlinkSync(recovery);
        throw new Error(`Could not exchange the status file ${file} (errno ${errno}).`);
      }
    };
  }
  return displaceStatus;
}
function statusConflict(recoveryPath) {
  return Object.assign(failure("CONFLICT", `Status refresh kept the displaced Task at ${recoveryPath}. Review it before continuing.`, 409), { conflict:{ recoveryPath } });
}
function replaceStatusFile(file, temp, expected, staged) {
  const recovery = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomUUID()}.recovery`);
  statusReplacement()(file, temp, recovery, staged);
  // Never decode the saved file or retry away its recovery location. Avoid reading
  // oversized files or following a link if an editor replaced the directory entry.
  try {
    const stat = fs.lstatSync(recovery);
    if (stat.isFile() && stat.size === expected.size && fs.readFileSync(recovery).equals(Buffer.from(expected.text))) {
      fs.unlinkSync(recovery);
      return;
    }
  } catch { /* Verification or cleanup failed. Keep the original accessible. */ }
  throw statusConflict(recovery);
}
function writeAtomic(file, data, { expected = null, generatedStatus = false, createOnly = false, mode } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode });
    const stat = fs.statSync(temp);
    if (expected) {
      const cur = fs.statSync(file, { throwIfNoEntry:false });
      const changed = expected.missing
        ? Boolean(cur)
        : !cur || cur.dev !== expected.dev || cur.ino !== expected.ino || cur.size !== expected.size || cur.mtimeMs !== expected.mtime || cur.ctimeMs !== expected.ctime;
      if (changed) throw failure("CONFLICT", "This file changed while you were editing it.", 409);
    }
    if (createOnly) { fs.linkSync(temp, file); try { fs.unlinkSync(temp); } catch {} }
    else if (generatedStatus) replaceStatusFile(file, temp, expected, stat);
    else fs.renameSync(temp, file);
    return stat;
  } catch (error) { try { fs.unlinkSync(temp); } catch {} throw error; }
}
const WIN_RETRY_WAIT = new Int32Array(new SharedArrayBuffer(4));
const WIN_RETRY_DELAYS = [2, 5, 10, 20, 40, 80];
const WIN_TRANSIENT_CODES = new Set(["ENOENT", "EPERM", "EACCES", "EBUSY"]);
const WIN_TEMP_MAX_AGE_MS = 5000;
function sleepMs(ms) { if (ms > 0) Atomics.wait(WIN_RETRY_WAIT, 0, 0, ms); }
// On Windows, ReplaceFileW (used for generated status refreshes) moves the target file to its backup
// before moving the staged .tmp replacement into place, creating a brief ENOENT window for concurrent readers.
// Only wait when a fresh writeAtomic .tmp sibling is present so genuine missing files fail immediately.
function hasActiveReplacementSibling(file) {
  const dir = path.dirname(file), base = path.basename(file), prefix = `${base}.`;
  let names;
  try { names = fs.readdirSync(dir); } catch { return false; }
  const now = Date.now();
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(".tmp")) continue;
    try {
      const st = fs.lstatSync(path.join(dir, name), { throwIfNoEntry:false });
      if (st && st.isFile() && now - st.mtimeMs < WIN_TEMP_MAX_AGE_MS) return true;
    } catch { /* Temp sibling already renamed or removed. */ }
  }
  return false;
}
const lstatOf = file => fs.lstatSync(file, { throwIfNoEntry:false }) || null;
function lstatStable(file, { platform = process.platform } = {}) {
  if (platform !== "win32") return lstatOf(file);
  for (let i = 0; ; i++) {
    let stat = null, transient = null;
    try { stat = lstatOf(file); }
    catch (error) {
      if (!WIN_TRANSIENT_CODES.has(error?.code) || i >= WIN_RETRY_DELAYS.length) throw error;
      transient = error;
    }
    if (stat) return stat;
    if (!transient) {
      const replacing = hasActiveReplacementSibling(file);
      try {
        const recheck = lstatOf(file);
        if (recheck) return recheck;
      } catch (error) {
        if (!WIN_TRANSIENT_CODES.has(error?.code) || i >= WIN_RETRY_DELAYS.length) throw error;
        transient = error;
      }
      if (!transient && (!replacing || i >= WIN_RETRY_DELAYS.length)) return null;
    }
    sleepMs(WIN_RETRY_DELAYS[i]);
  }
}
function retryWindowsRead(fn, { platform = process.platform } = {}) {
  if (platform !== "win32") return fn();
  for (let i = 0; ; i++) {
    try { return fn(); }
    catch (error) {
      if (!WIN_TRANSIENT_CODES.has(error?.code) || i >= WIN_RETRY_DELAYS.length) throw error;
      sleepMs(WIN_RETRY_DELAYS[i]);
    }
  }
}
const sameFile = (entry, stat) => entry.mtime === stat.mtimeMs && entry.ctime === stat.ctimeMs && entry.size === stat.size && entry.ino === stat.ino && entry.dev === stat.dev;

module.exports = { writeAtomic, lstatOf, lstatStable, retryWindowsRead, sameFile };
