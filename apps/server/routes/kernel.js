"use strict";
// Everything under /api/v2: the capabilities and events of the kernel (apps/server/kernel.js).
const { startKernel } = require("../kernel.js");
const { NEXT } = require("./next.js");

async function kernelRoutes(req, res, url) {
  if (!url.pathname.startsWith("/api/v2/")) return NEXT;
  return await (await startKernel()).handle(req, res, url) ? undefined : NEXT;
}

module.exports = { kernelRoutes };
