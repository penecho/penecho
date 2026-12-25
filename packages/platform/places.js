"use strict";
// Where PenEcho and what it keeps are on this computer.
const path = require("path");
const os = require("os");

const ROOT = path.resolve(__dirname, "../..");
const PUBLIC = path.join(ROOT, "public");
const PLUGIN_DIRECTORY = path.join(PUBLIC, "plugins");
const STATE_DIRECTORY = process.env.PENECHO_STATE_DIR ? path.resolve(process.env.PENECHO_STATE_DIR) : null;
const CLOUD_STATE_DIRECTORY = process.env.PENECHO_CLOUD_STATE_DIR
  ? path.resolve(process.env.PENECHO_CLOUD_STATE_DIR)
  : STATE_DIRECTORY || path.join(os.homedir(), ".penecho");
const PRIVATE_PLUGIN_DIRECTORY = process.env.PENECHO_PRIVATE_PLUGIN_DIR
  ? path.resolve(process.env.PENECHO_PRIVATE_PLUGIN_DIR)
  : STATE_DIRECTORY
    ? path.join(STATE_DIRECTORY, "plugins", "private")
    : path.join(PLUGIN_DIRECTORY, "private");
const CONFIG_FILE = process.env.PENECHO_CONFIG_FILE
  ? path.resolve(process.env.PENECHO_CONFIG_FILE)
  : STATE_DIRECTORY
    ? path.join(STATE_DIRECTORY, "config.env")
    : null;
const CONNECTIONS_FILE = STATE_DIRECTORY
  ? path.join(STATE_DIRECTORY, "connections.json")
  : CONFIG_FILE
    ? path.join(path.dirname(CONFIG_FILE), "connections.json")
    : null;
const FAVORITES_FILE = STATE_DIRECTORY
  ? path.join(STATE_DIRECTORY, "favorites.json")
  : CONFIG_FILE
    ? path.join(path.dirname(CONFIG_FILE), "favorites.json")
    : null;
const LOG_DIR = STATE_DIRECTORY ? path.join(STATE_DIRECTORY, "logs") : path.join(ROOT, "logs");
const LOG_FILE = path.join(LOG_DIR, "penecho.log");
const REQUEST_TRACE_DIR = path.join(LOG_DIR, "requests");
const MCP_REQUEST_TRACE_DIR = path.join(LOG_DIR, "mcp-requests");
const SHARED_CANVAS_DIRECTORY = STATE_DIRECTORY
  ? path.join(STATE_DIRECTORY, "canvases", "shared")
  : path.join(os.homedir(), ".penecho", "canvases", "shared");
const SHARED_CANVAS_PROJECTS_FILE = path.join(SHARED_CANVAS_DIRECTORY, "projects.json");
const USER_HOME = process.env.PENECHO_USER_HOME || (process.env.NODE_ENV === "test" ? path.join(STATE_DIRECTORY || os.tmpdir(), "penecho-test-home") : (process.env.HOME || process.env.USERPROFILE || os.homedir()));

module.exports = { ROOT, PUBLIC, PLUGIN_DIRECTORY, STATE_DIRECTORY, CLOUD_STATE_DIRECTORY, PRIVATE_PLUGIN_DIRECTORY, CONFIG_FILE, CONNECTIONS_FILE, FAVORITES_FILE, LOG_DIR, LOG_FILE, REQUEST_TRACE_DIR, MCP_REQUEST_TRACE_DIR, SHARED_CANVAS_DIRECTORY, SHARED_CANVAS_PROJECTS_FILE, USER_HOME };
