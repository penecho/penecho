"use strict";
// Live Clay and the setup documents of MCP.
const fs = require("fs");
const path = require("path");
const { ROOT } = require("../../../packages/platform/places.js");
const { app } = require("../app.js");
const { readJson, send } = require("../reply.js");
const { browserRequestError } = require("../access.js");
const { NEXT } = require("./next.js");

// Live Clay and the setup documents of MCP.
async function playgroundRoutes(req, res, url) {
  if (req.method === "POST" && url.pathname === "/api/playground/liveclay") {
    const error=browserRequestError(req);if(error)return send(res,403,{error});
    try{const body=await readJson(req,2048);if(typeof body.text!=="string"||body.text.length>180)return send(res,400,{error:"Use at most 180 characters."});return send(res,200,await app.cloudConnector.cloudRequest("/api/playground/liveclay",{method:"POST",body:{text:body.text}}));}
    catch(error){return send(res,error.status||502,{error:String(error.message||"Sign in to PenEcho Cloud to use Live Clay.")});}
  }
  if(req.method==="GET"&&url.pathname==="/play/liveclay"){res.writeHead(302,{Location:"/?playground=liveclay"});return res.end();}
  if (req.method === "POST" && ["/api/mcp/skill","/api/mcp/guide"].includes(url.pathname)) {
    const error=browserRequestError(req);if(error)return send(res,403,{error});
    const file=url.pathname.endsWith("/skill")?"skills/penecho-mcp/SKILL.md":"docs/mcp-setup.md";
    try { return send(res,200,{text:await fs.promises.readFile(path.join(ROOT,file),"utf8")}); }
    catch { return send(res,404,{error:"MCP documentation is missing from this installation. Update PenEcho and try again."}); }
  }
  return NEXT;
}

module.exports = { playgroundRoutes };
