"use strict";
// The trusted composition root. A manifest never starts a process or probes a CLI.
module.exports = [
  { id:"claude", version:1, load:() => require("./claude.js") },
  { id:"codex", version:1, load:() => require("./codex.js") },
  { id:"opencode", version:1, load:() => require("./opencode.js") },
  { id:"pi", version:1, load:() => require("./pi.js") },
  { id:"omp", version:1, load:() => require("./omp.js") },
  { id:"dsh", version:1, load:() => require("./dsh.js") },
  { id:"kimi", version:1, load:() => require("./kimi.js") },
  { id:"antigravity", version:1, load:() => require("./antigravity.js") },
  { id:"workbuddy", version:1, load:() => require("./workbuddy.js") },
  { id:"penecho", version:1, load:() => require("./penecho.js") },
];
