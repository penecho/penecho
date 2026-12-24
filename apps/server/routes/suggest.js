"use strict";
// JeVision.
const JEVISION = require("../../../modules/canvas/jevision.js");
const { app } = require("../app.js");
const { log } = require("../log.js");
const { readJson, send } = require("../reply.js");
const { browserRequestError, cloudBrowserRequestError } = require("../access.js");
const { currentJeVisionConfig, jevisionRequestTracer, suggestionRateLimit } = require("../suggest.js");
const { NEXT } = require("./next.js");

// What to do next with a drawing (JeVision).
async function suggestRoutes(req, res, url) {
  if (url.pathname === "/api/suggest" || url.pathname === "/api/suggest/status" || url.pathname === "/api/suggest/preferences") {
    const error = req.method === "GET" ? cloudBrowserRequestError(req) : browserRequestError(req);
    if (error) return send(res, 403, { ok:false, error });
    const config = currentJeVisionConfig();
    if (req.method === "GET" && url.pathname === "/api/suggest/status") {
      try {return send(res,200,config.mock?{configured:config.configured,model:"PenEchoLLM",timeoutMs:config.timeoutMs}:config.configured?await app.cloudConnector.suggestionRequest("/status",{refresh:req.headers["x-penecho-suggest-refresh"]==="1"}):{configured:false,model:"PenEchoLLM"});}
      catch(error){
        const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:502,
          retryAfterMs=Math.max(0,(Number(error.retryAfterAt)||0)-Date.now());
        return send(res,status,{ok:false,configured:false,model:"PenEchoLLM",reason:error.code||"unavailable",access:error.details?.access},undefined,retryAfterMs?{"Retry-After":String(Math.ceil(retryAfterMs/1000))}:{});
      }
    }
    if(req.method==="POST"&&url.pathname==="/api/suggest/preferences") {
      try{return send(res,200,await app.cloudConnector.suggestionRequest("/preferences",{method:"POST",body:await readJson(req,4096)}));}
      catch(error){return send(res,error.status||502,{ok:false,reason:error.code||"unavailable",access:error.details?.access});}
    }
    if (req.method !== "POST" || url.pathname !== "/api/suggest") return send(res, 405, { ok:false, error:"Method Not Allowed" });
    if (!config.configured) return send(res, 200, { ok:false, reason:"not_configured" });
    if (!suggestionRateLimit()) return send(res, 200, { ok:false, reason:"rate_limited" });
    const controller = new AbortController(), abort = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", abort);
    res.once("close", abort);
    try {
      const request = await readJson(req, 2 * 1024 * 1024),
        result = await JEVISION.requestCloudJeVision(app.cloudConnector, config, request, { signal:controller.signal, requestTracer:jevisionRequestTracer });
      log({ type:"suggest", status:200, latencyMs:result.latencyMs, model:result.model, action:result.answers.action?.choice, confidence:result.answers.action?.confidence });
      return send(res, 200, { ok:true, ...result });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = Number.isInteger(error?.status) ? error.status : 502;
      log({ type:"suggest", status, error:String(error?.message || error).slice(0, 200) });
      return send(res, status >= 400 && status < 500 ? status : 200, { ok:false, reason:error.code || (status === 504 ? "timeout" : status >= 500 ? "upstream" : "invalid"), access:error.details?.access, error:status < 500 ? String(error?.message || "Invalid request.") : undefined });
    }
  }
  return NEXT;
}

module.exports = { suggestRoutes };
