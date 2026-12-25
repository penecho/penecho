"use strict";
// JeVision: its settings now, how often it may be asked, and its trace.
const path = require("path");
const JEVISION = require("../../modules/canvas/jevision.js");
const { createJeVisionRequestTracer } = require("../../modules/canvas/jevision-request-trace.js");
const { CONFIG_FILE, LOG_DIR } = require("../../packages/platform/places.js");
const { REQUEST_TRACE_ENABLED, REQUEST_TRACE_LIMIT } = require("./options.js");
const { app } = require("./app.js");
const { log } = require("./log.js");
const { parseConfigFile } = require("./connections.js");

const suggestionRateLimit = JEVISION.createRateLimiter(40, 60000);
const jevisionRequestTracer = REQUEST_TRACE_ENABLED ? createJeVisionRequestTracer({
  requestTraceDirectory:path.join(LOG_DIR, "jevision-requests"),
  requestTraceLimit:REQUEST_TRACE_LIMIT,
  logger:log,
}) : null;
function currentJeVisionConfig() {
  return JEVISION.cloudJeVisionConfig(app.cloudConnector, process.env, CONFIG_FILE ? parseConfigFile(CONFIG_FILE) : {});
}

module.exports = { suggestionRateLimit, jevisionRequestTracer, currentJeVisionConfig };
