"use strict";
// Canvases on this computer.
const { MAX_SHARED_CANVAS_BYTES, createSharedCanvasProject, deleteSharedCanvas, deleteSharedCanvasProject, listSharedCanvasProjects, listSharedCanvases, moveSharedCanvas, readSharedCanvas, readSharedCanvasPreview, renameSharedCanvas, saveSharedCanvas, sharedCanvasLibraryPage, sharedCanvasListMetadata } = require("../../../modules/canvas/library.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { browserRequestError, sharedCanvasReadError } = require("../access.js");
const { NEXT } = require("./next.js");

// The Canvases kept on this computer, and their projects.
async function canvasRoutes(req, res, url) {
  const sharedCanvasProjectMatch=/^\/api\/canvas-projects\/(project-[a-zA-Z0-9-]{8,64})$/.exec(url.pathname),
    sharedCanvasMoveMatch=/^\/api\/canvases\/(\d{10,16}-[a-zA-Z0-9-]{8,64})\/project$/.exec(url.pathname);
  if(url.pathname==="/api/canvas-projects"||sharedCanvasProjectMatch||sharedCanvasMoveMatch) {
    try {
      const mutation=req.method!=="GET",authorizationError=mutation?browserRequestError(req):sharedCanvasReadError(req);
      if(authorizationError)return send(res,403,{error:authorizationError});
      if(req.method==="GET"&&url.pathname==="/api/canvas-projects")return send(res,200,{projects:listSharedCanvasProjects()});
      if(req.method==="POST"&&url.pathname==="/api/canvas-projects") {
        if(!isJsonRequest(req))return send(res,415,{error:"Canvas project storage requires application/json."});
        return send(res,201,{project:createSharedCanvasProject(await readJson(req,64*1024))});
      }
      if(req.method==="DELETE"&&sharedCanvasProjectMatch)return send(res,200,{project:deleteSharedCanvasProject(sharedCanvasProjectMatch[1])});
      if(req.method==="PUT"&&sharedCanvasMoveMatch) {
        if(!isJsonRequest(req))return send(res,415,{error:"Canvas project storage requires application/json."});
        const input=await readJson(req,64*1024);
        return send(res,200,{canvas:moveSharedCanvas(sharedCanvasMoveMatch[1],input?.projectId)});
      }
      return send(res,405,{error:"Method Not Allowed"});
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:error?.message==="Request too large"?413:400;
      return send(res,status,{error:error?.message||"Unable to access the PenEcho server canvas project."});
    }
  }
  const sharedCanvasMatch=/^\/api\/canvases\/(\d{10,16}-[a-zA-Z0-9-]{8,64})$/.exec(url.pathname),
    sharedCanvasPreviewMatch=/^\/api\/canvases\/(\d{10,16}-[a-zA-Z0-9-]{8,64})\/preview$/.exec(url.pathname);
  if(url.pathname==="/api/canvases"||sharedCanvasMatch||sharedCanvasPreviewMatch) {
    try {
      const mutation=req.method!=="GET",
        authorizationError=mutation?browserRequestError(req):sharedCanvasReadError(req);
      if(authorizationError)return send(res,403,{error:authorizationError});
      if(req.method==="GET"&&url.pathname==="/api/canvases")return send(res,200,url.searchParams.has("limit")?sharedCanvasLibraryPage(url.searchParams):{canvases:listSharedCanvases().map(item=>url.searchParams.get("metadataOnly")==="1"?sharedCanvasListMetadata(item):item)});
      if(req.method==="GET"&&sharedCanvasPreviewMatch)return send(res,200,readSharedCanvasPreview(sharedCanvasPreviewMatch[1]));
      if(req.method==="GET"&&sharedCanvasMatch)return send(res,200,{canvas:readSharedCanvas(sharedCanvasMatch[1])});
      if(req.method==="POST"&&url.pathname==="/api/canvases") {
        if(!isJsonRequest(req))return send(res,415,{error:"Canvas storage requires application/json."});
        return send(res,201,{canvas:saveSharedCanvas(await readJson(req,MAX_SHARED_CANVAS_BYTES))});
      }
      if(req.method==="PUT"&&sharedCanvasMatch) {
        if(!isJsonRequest(req))return send(res,415,{error:"Canvas storage requires application/json."});
        return send(res,200,{canvas:saveSharedCanvas(await readJson(req,MAX_SHARED_CANVAS_BYTES),sharedCanvasMatch[1])});
      }
      if(req.method==="PATCH"&&sharedCanvasMatch) {
        if(!isJsonRequest(req))return send(res,415,{error:"Canvas storage requires application/json."});
        const input=await readJson(req,64*1024);
        return send(res,200,{canvas:renameSharedCanvas(sharedCanvasMatch[1],input?.name)});
      }
      if(req.method==="DELETE"&&sharedCanvasMatch)return send(res,200,{canvas:deleteSharedCanvas(sharedCanvasMatch[1])});
      return send(res,405,{error:"Method Not Allowed"});
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:error?.message==="Request too large"?413:400;
      return send(res,status,{error:error?.message||"Unable to access the PenEcho server canvas."});
    }
  }
  return NEXT;
}

module.exports = { canvasRoutes };
