#!/usr/bin/env node
"use strict";
// Where modules/agents/orch-call.js was before the project was rearranged. An agent that was already running, or whose conversation is taken up
// again, still calls this address, so it stays. New code uses modules/agents/orch-call.js.
const helper = require.resolve("../../../modules/agents/orch-call.js");
if (require.main === module) { process.argv[1] = helper; require("node:module").runMain(); }
else module.exports = require(helper);
