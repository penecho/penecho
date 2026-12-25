"use strict";
// The server's log file.
const fs = require("fs");
const { LOG_DIR, LOG_FILE } = require("../../packages/platform/places.js");
const { MAX_LOG } = require("./limits.js");

function log(entry) { try { fs.mkdirSync(LOG_DIR, { recursive:true }); if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size >= MAX_LOG) { try { fs.renameSync(LOG_FILE, `${LOG_FILE}.1`); } catch { fs.truncateSync(LOG_FILE, 0); } } fs.appendFileSync(LOG_FILE, JSON.stringify({ time:new Date().toISOString(), ...entry }) + "\n"); } catch (error) { console.error("PenEcho log error:", error.message); } }
function short(value, length = 20000) { return typeof value === "string" ? value.slice(0, length) : value; }

module.exports = { log, short };
