#!/usr/bin/env node
"use strict";
// Where modules/browser/browser-call.js was before the project was rearranged. An agent that was already running, or whose conversation is taken up
// again, still calls this address, so it stays. New code uses modules/browser/browser-call.js.
const helper = require.resolve("../../../modules/browser/browser-call.js");
if (require.main === module) { process.argv[1] = helper; require("node:module").runMain(); }
else module.exports = require(helper);
