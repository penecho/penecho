"use strict";
// Saving conversations.json without holding up the server: what was saved last is kept as a hash, not as a second copy of the text.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");

const hashSaved = data => crypto.createHash("sha256").update(data).digest("hex");

async function writeAtomicAsync(file, data, shouldCommit = () => true) {
  await fs.promises.mkdir(path.dirname(file), { recursive:true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.promises.writeFile(temp, data);
    if (!shouldCommit()) { await fs.promises.unlink(temp).catch(() => {}); return false; }
    await fs.promises.rename(temp, file);
    return true;
  } catch (error) {
    await fs.promises.unlink(temp).catch(() => {});
    throw error;
  }
}

module.exports = { hashSaved, writeAtomicAsync };
