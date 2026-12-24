"use strict";
// The workflow market, loaded when it is first needed. Some builds have none.

let workflowMarketMod = null;
function loadWorkflowMarket() {
  if (workflowMarketMod !== null) return workflowMarketMod;
  try { workflowMarketMod = require("../../workflows/workflow-market.js"); }
  catch (err) {
    if (err && err.code === "MODULE_NOT_FOUND") { workflowMarketMod = false; return false; }
    throw err;
  }
  return workflowMarketMod;
}

module.exports = { workflowMarketMod, loadWorkflowMarket };
