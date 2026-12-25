"use strict";
// Folders opened by a coding agent.
const { MAX_SHARED_CANVAS_BYTES } = require("../../../modules/canvas/library.js");
const { app } = require("../app.js");
const { readJson, send } = require("../reply.js");
const { browserRequestError, sharedCanvasReadError } = require("../access.js");
const { NEXT } = require("./next.js");

// The Canvases of a folder opened by a coding agent.
async function folderPageRoutes(req, res, url) {
  // A folder page: its config, its project's tabs and, while signed out, the
  // folder's Canvases in this computer's Library.
  const folderPageMatch=/^\/api\/v1\/mcp\/workspaces\/([0-9a-f-]{36})\/(config\.js|documents|selection|project|project\/tabs|project\/keep|project\/canvases(?:\/(\d{10,16}-[a-zA-Z0-9-]{8,64})(\/save)?)?)$/.exec(url.pathname);
  if(folderPageMatch) {
    const [,workspaceId,route,canvasId,save]=folderPageMatch;
    if(route==="config.js") {
      let config={};
      if(req.method==="GET"&&!sharedCanvasReadError(req))try{config=await app.folderProjects.pageConfig(workspaceId)}catch{}
      return send(res,200,`Object.assign(window.PENECHO_CONFIG,${JSON.stringify(config)});`,"application/javascript; charset=utf-8");
    }
    const authorizationError=req.method==="GET"?sharedCanvasReadError(req):browserRequestError(req);
    if(authorizationError)return send(res,403,{error:authorizationError,code:"forbidden",message:authorizationError});
    try {
      if(req.method==="GET"&&route==="documents")return send(res,200,app.folderProjects.documents(workspaceId));
      if(req.method==="POST"&&route==="selection")return send(res,200,app.folderProjects.select(workspaceId,await readJson(req,2048)));
      if(req.method==="GET"&&route==="project")return send(res,200,await app.folderProjects.projectView(workspaceId));
      if(req.method==="POST"&&route==="project/tabs")return send(res,200,await app.folderProjects.updateTabs(workspaceId,await readJson(req,1024)));
      if(req.method==="POST"&&route==="project/keep")return send(res,200,await app.folderProjects.keep(workspaceId));
      if(req.method==="POST"&&route==="project/canvases")return send(res,201,app.folderProjects.createCanvas(workspaceId,await readJson(req,MAX_SHARED_CANVAS_BYTES+64*1024)));
      if(req.method==="GET"&&canvasId&&!save)return send(res,200,app.folderProjects.readCanvas(workspaceId,canvasId));
      if(req.method==="POST"&&canvasId&&save)return send(res,200,app.folderProjects.saveCanvas(workspaceId,canvasId,await readJson(req,MAX_SHARED_CANVAS_BYTES+64*1024)));
      return send(res,405,{error:"Method Not Allowed",code:"method_not_allowed",message:"Method Not Allowed"});
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:error?.message==="Request too large"?413:400,message=error?.message||"Unable to reach this folder's project.";
      return send(res,status,{error:message,code:error?.code||"folder_project_failed",message});
    }
  }
  return NEXT;
}

module.exports = { folderPageRoutes };
