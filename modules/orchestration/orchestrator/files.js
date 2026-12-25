"use strict";
// Its own small files, written whole, also when Windows holds one open for a moment.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

// Windows refuses the rename while another program has either file open: a virus scanner looking at the new one, a reader of the old.
// That is over in a moment, so it is tried again. The first price sync on a Windows PC failed here with "Something went wrong" (PE-1217).
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]), PAUSE = new Int32Array(new SharedArrayBuffer(4));
function replaceFile(temp, file) {
  for (let left = process.platform === "win32" ? 50 : 0; ; left--) {
    try { fs.renameSync(temp, file); return; } catch (error) { if (!left || !HELD.has(error?.code)) throw error; }
    Atomics.wait(PAUSE, 0, 0, 20);
  }
}
function writeAtomic(file, text, { mode = 0 } = {}) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive:true, ...(mode ? { mode:0o700 } : {}) });
  if (mode) try { fs.chmodSync(dir, 0o700); } catch { /* Best-effort permission tightening. */ }
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, text, mode ? { mode } : undefined);
    if (mode) try { fs.chmodSync(temp, mode); } catch { /* Best-effort permission tightening. */ }
    replaceFile(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* Ignore cleanup failure. */ }
    throw error;
  }
}
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function readJsonStrict(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); }
  catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw Object.assign(new Error(`Could not read orchestrator state ${path.basename(file)}: ${error.message}`), { code:"ORCH_STATE_UNREADABLE", cause:error });
  }
  try { return JSON.parse(raw); }
  catch (error) {
    throw Object.assign(new Error(`Orchestrator state ${path.basename(file)} is corrupted: ${error.message}`), { code:"ORCH_STATE_CORRUPT", cause:error });
  }
}

module.exports = { HELD, PAUSE, writeAtomic, readJson, readJsonStrict };
