"use strict";
// What a person tells the makers.
const { normalizeModelEvaluation } = require("../../../modules/models/model-evaluation.js");
const { app } = require("../app.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { sendResearchAnswers } = require("../research.js");
const { browserRequestError } = require("../access.js");
const { NEXT } = require("./next.js");

// What a person tells the makers: how a model did, and what to improve.
async function feedbackRoutes(req, res, url) {
  if (url.pathname === "/api/v1/model-evaluation") {
    const authorizationError=browserRequestError(req);
    if(authorizationError)return send(res,403,{error:authorizationError});
    if(req.method!=="POST")return send(res,405,{error:"Method Not Allowed"});
    if(!isJsonRequest(req))return send(res,415,{error:"Use application/json for this request."});
    let event;
    try {event=normalizeModelEvaluation(await readJson(req,4096));}
    catch(error){return send(res,error?.message==="Request too large"?413:400,{error:"Model evaluation feedback is invalid."});}
    if(!event)return send(res,400,{error:"Model evaluation feedback is invalid."});
    send(res,202,{accepted:true});
    app.cloudConnector?.enqueueModelEvaluation(event,10_000);
    return;
  }
  // Answers to "what should we improve next?" reach the team as product feedback.
  if (req.method === "POST" && url.pathname === "/api/research") {
    const researchError = browserRequestError(req);
    if (researchError) return send(res, 403, { error:researchError });
    try { return send(res, 202, await sendResearchAnswers(await readJson(req, 16 * 1024))); }
    catch (error) { return send(res, Number.isInteger(error?.status) ? error.status : 502, { error:error?.message || "PenEcho could not send your answers." }); }
  }
  return NEXT;
}

module.exports = { feedbackRoutes };
