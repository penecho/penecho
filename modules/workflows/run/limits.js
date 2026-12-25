"use strict";
// How long a workflow waits and how often it tries again.

const REACTIVE_DEFAULT_TTL_MS = 5 * 3600 * 1000;
const MAX_TIMER_MS = 60 * 60 * 1000;
const STREAM_MARKER_MAX = 8192;
const MAX_ERROR_ATTEMPTS = 3;
const MAX_LIMIT_SWITCHES = 10;
const CHOOSE_WAIT_MS = 15000;

module.exports = { REACTIVE_DEFAULT_TTL_MS, MAX_TIMER_MS, STREAM_MARKER_MAX, MAX_ERROR_ATTEMPTS, MAX_LIMIT_SWITCHES, CHOOSE_WAIT_MS };
