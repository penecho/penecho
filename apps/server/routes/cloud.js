"use strict";
// The PenEcho Cloud account this computer is signed in to.
const { URL } = require("url");
const { annotateUsage } = require("../../../modules/usage/usage-stats.js");
const { MAX_SHARED_CANVAS_BYTES } = require("../../../modules/canvas/library.js");
const { CLOUD_RESOURCE_ID_PATTERN } = require("../limits.js");
const { DEFAULT_CLOUD_ORIGIN } = require("../options.js");
const { app } = require("../app.js");
const { log } = require("../log.js");
const { isJsonRequest, readJson, send, sendCloudSignInResult, sendPrivateMutableImage } = require("../reply.js");
const { canonicalRequestOrigin, cloudBrowserRequestError, isAllowedCliHost, isLanClient, requestHost } = require("../access.js");
const { NEXT } = require("./next.js");

const LINKED_DEVICE_RETIRED = Object.freeze({ error:"linked_device_retired", message:"Linked Device has been retired. Keep a project in Cloud to use it from penecho.ai." });
// The PenEcho Cloud account this computer is signed in to: its library, favorites and community.
async function cloudRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/cloud/sign-in/callback") {
    const host=requestHost(req),localOrigin=canonicalRequestOrigin(req),keys=[...url.searchParams.keys()],validQuery=keys.length===2&&keys.includes("state")&&keys.includes("code")&&url.searchParams.getAll("state").length===1&&url.searchParams.getAll("code").length===1;
    if(!app.cloudConnector||!localOrigin||!isLanClient(req.socket.remoteAddress)||!isAllowedCliHost(host?.hostname)||!validQuery)return sendCloudSignInResult(res,false);
    try {
      await app.cloudConnector.completeBrowserSignIn({state:url.searchParams.get("state"),code:url.searchParams.get("code"),callbackOrigin:localOrigin.origin});
      annotateUsage(res, "cloud-sign-in");
      return sendCloudSignInResult(res,true);
    } catch(error) {
      log({type:"cloud-account",event:"browser-sign-in-callback-failed",error:String(error?.message||"Cloud sign-in failed").slice(0,240)});
      return sendCloudSignInResult(res,false);
    }
  }
  if (url.pathname.startsWith("/api/cloud/")) {
    const mutation=req.method!=="GET",localError=cloudBrowserRequestError(req,mutation);
    if(localError)return send(res,403,{error:localError});
    if(!app.cloudConnector)return send(res,503,{error:"Cloud connector is still starting."});
    try {
      // Linked Device is retired. Today's Cloud and MCP settings pages still call these routes until
      // they are cleaned: turning it off answers with the "no device" status, turning it on says it is gone.
      if(req.method==="POST"&&["/api/cloud/pair","/api/cloud/device/enable"].includes(url.pathname))return send(res,410,LINKED_DEVICE_RETIRED);
      if(req.method==="POST"&&["/api/cloud/device/disable","/api/cloud/device/revoke"].includes(url.pathname))return send(res,200,app.cloudConnector.status());
      if(req.method==='POST'&&url.pathname==='/api/cloud/mcp/access'){
        const {enabled}=await readJson(req,2048);
        if(typeof enabled!=="boolean")return send(res,400,{error:"Choose whether to enable Cloud MCP."});
        return enabled?send(res,410,LINKED_DEVICE_RETIRED):send(res,200,app.cloudConnector.status());
      }
      if(/^\/api\/cloud\/mcp(?:\/(?:tokens(?:\/restore)?|canvases)|\/grants\/[0-9a-f-]{36})?$/.test(url.pathname)&&["GET","POST","DELETE"].includes(req.method)) {
        const result=await app.cloudConnector.cloudRequest(url.pathname.replace("/api/cloud/mcp","/api/v1/mcp"),{method:req.method,...(req.method==="POST"?{body:await readJson(req,4096)}:{})});
        if(req.method==='GET'&&url.pathname==='/api/cloud/mcp')result.local={cloudMcpEnabled:false,device:null};
        return send(res,req.method==="POST"?201:200,result);
      }
      if (/^\/api\/cloud\/canvases\/[0-9a-f-]{36}\/(?:share|collaboration)$/i.test(url.pathname) && ["GET","POST","DELETE"].includes(req.method)) {
        const path=url.pathname.replace("/api/cloud/","/api/v1/")+(req.method==="GET"?url.search:"");
        return send(res,200,await app.cloudConnector.cloudRequest(path,{method:req.method,...(req.method!=="GET"?{body:await readJson(req,4096)}:{})}));
      }
      // Collaborating needs no account: a link Canvas lives on the Cloud this computer uses
      // for 7 days after its last change. Signing in and saving keeps it, with the same link.
      if(req.method==="POST"&&url.pathname==="/api/cloud/live/links"){
        const body=await readJson(req,16*1024*1024),started=await app.cloudConnector.linkRequest("/api/v1/live/links",{method:"POST",body,origin:DEFAULT_CLOUD_ORIGIN});
        return send(res,201,{...started,publicUrl:new URL(started.url,started.origin).toString()});
      }
      // The key that proves who started the link travels in its own header, as Cloud expects it.
      const ownerKey=String(req.headers["x-penecho-owner-key"]||"").slice(0,128);
      if(/^\/api\/cloud\/live\/links\/[0-9a-f-]{36}$/i.test(url.pathname)&&req.method==="DELETE")
        return send(res,200,await app.cloudConnector.linkRequest(url.pathname.replace("/api/cloud/","/api/v1/"),{method:"DELETE",ownerKey,origin:DEFAULT_CLOUD_ORIGIN}));
      if(/^\/api\/cloud\/live\/links\/[0-9a-f-]{36}\/adopt$/i.test(url.pathname)&&req.method==="POST"){
        const {canvasId}=await readJson(req,4096);
        return send(res,200,await app.cloudConnector.cloudRequest(url.pathname.replace("/api/cloud/","/api/v1/"),{method:"POST",body:{canvasId},headers:{"x-penecho-owner-key":ownerKey}}));
      }
      if(req.method==="GET"&&url.pathname==="/api/cloud/status")return send(res,200,app.cloudConnector.status());
      if(req.method==="GET"&&url.pathname==="/api/cloud/account")return send(res,200,await app.cloudConnector.refreshAccount({force:true}));
      if(req.method==="GET"&&url.pathname==="/api/cloud/models")return send(res,200,await app.cloudConnector.hostedModels({refresh:url.searchParams.get("refresh")==="1"}));
      if(req.method==="POST"&&url.pathname==="/api/cloud/sign-in/start"){
        const body=await readJson(req,64*1024),origin=String(body?.origin||DEFAULT_CLOUD_ORIGIN).trim(),localOrigin=canonicalRequestOrigin(req);
        if(!localOrigin)return send(res,403,{error:"Refresh this PenEcho page and try again."});
        const callbackUrl=new URL("/api/cloud/sign-in/callback",localOrigin);
        return send(res,201,app.cloudConnector.beginBrowserSignIn({origin,callbackUrl:callbackUrl.toString()}));
      }
      if(req.method==="POST"&&url.pathname==="/api/cloud/sign-in"){
        const body=await readJson(req,64*1024),code=String(body?.code||"").trim(),origin=String(body?.origin||DEFAULT_CLOUD_ORIGIN).trim();
        if(code.length<24||code.length>256)return send(res,400,{error:"Enter the one-time local sign-in code from PenEcho Cloud."});
        const signedIn = await app.cloudConnector.signIn({origin,code});
        annotateUsage(res, "cloud-sign-in");
        return send(res,200,signedIn);
      }
      if(req.method==="POST"&&url.pathname==="/api/cloud/sign-out")return send(res,200,await app.cloudConnector.signOut());
      if(req.method==="GET"&&url.pathname==="/api/cloud/library")return send(res,200,await app.cloudConnector.library(url.searchParams));
      if(req.method==="POST"&&url.pathname==="/api/cloud/projects"){
        const body=await readJson(req,64*1024),name=String(body?.name||"").trim().slice(0,160);
        if(!name)return send(res,400,{error:"Enter a project name."});
        return send(res,201,await app.cloudConnector.createCloudProject({name}));
      }
      const cloudProjectMatch=url.pathname.match(/^\/api\/cloud\/projects\/([0-9a-f-]{36})$/i),
        cloudProjectSaveMatch=url.pathname.match(/^\/api\/cloud\/projects\/([0-9a-f-]{36})\/save$/i),
        cloudCanvasMatch=url.pathname.match(/^\/api\/cloud\/canvases\/([0-9a-f-]{36})$/i),
        cloudCanvasSaveMatch=url.pathname.match(/^\/api\/cloud\/canvases\/([0-9a-f-]{36})\/save$/i),
        cloudCanvasThumbnailMatch=url.pathname.match(/^\/api\/cloud\/canvases\/([0-9a-f-]{36})\/thumbnail$/i);
      if(cloudProjectMatch&&CLOUD_RESOURCE_ID_PATTERN.test(cloudProjectMatch[1])){
        if(req.method==="PATCH"){
          const body=await readJson(req,64*1024),name=body?.name===undefined?undefined:String(body.name||"").trim().slice(0,160);
          if(name!==undefined&&!name)return send(res,400,{error:"Enter a project name."});
          return send(res,200,await app.cloudConnector.updateCloudProject(cloudProjectMatch[1],{...(name===undefined?{}:{name})}));
        }
        if(req.method==="DELETE")return send(res,200,await app.cloudConnector.deleteCloudProject(cloudProjectMatch[1]));
      }
      if(cloudProjectSaveMatch&&CLOUD_RESOURCE_ID_PATTERN.test(cloudProjectSaveMatch[1])&&req.method==="POST"){
        const body=await readJson(req,35*1024*1024),name=String(body?.name||"").trim().slice(0,160);
        if(!name||!body?.bundle)return send(res,400,{error:"A Canvas name and bundle are required."});
        return send(res,201,await app.cloudConnector.createAndSaveCloudCanvas({projectId:cloudProjectSaveMatch[1],name,bundle:body.bundle}));
      }
      if(cloudCanvasThumbnailMatch&&CLOUD_RESOURCE_ID_PATTERN.test(cloudCanvasThumbnailMatch[1])&&req.method==="GET"){
        const result=await app.cloudConnector.cloudCanvasThumbnail(cloudCanvasThumbnailMatch[1]);
        if(!result)return send(res,404,{error:"Cloud Canvas preview was not found."});
        return sendPrivateMutableImage(req,res,result.bytes,result.contentType);
      }
      if(cloudCanvasSaveMatch&&CLOUD_RESOURCE_ID_PATTERN.test(cloudCanvasSaveMatch[1])&&req.method==="POST"){
        const body=await readJson(req,35*1024*1024);
        if(!body?.bundle)return send(res,400,{error:"A Canvas bundle is required."});
        return send(res,200,await app.cloudConnector.saveCloudCanvas({canvasId:cloudCanvasSaveMatch[1],baseRevisionId:body.baseRevisionId||null,bundle:body.bundle,replace:body.replace===true}));
      }
      if(cloudCanvasMatch&&CLOUD_RESOURCE_ID_PATTERN.test(cloudCanvasMatch[1])){
        if(req.method==="GET")return send(res,200,await app.cloudConnector.loadCloudCanvas(cloudCanvasMatch[1]));
        if(req.method==="PATCH"){
          const body=await readJson(req,64*1024),changes={};
          if(body?.name!==undefined){changes.name=String(body.name||"").trim().slice(0,160);if(!changes.name)return send(res,400,{error:"Enter a Canvas name."});}
          if(body?.projectId!==undefined){if(!CLOUD_RESOURCE_ID_PATTERN.test(String(body.projectId)))return send(res,400,{error:"Select a valid Cloud project."});changes.projectId=String(body.projectId);}
          return send(res,200,await app.cloudConnector.updateCloudCanvas(cloudCanvasMatch[1],changes));
        }
        if(req.method==="DELETE")return send(res,204,await app.cloudConnector.trashCloudCanvas(cloudCanvasMatch[1]));
      }
      const favoriteCloudThumbnail=url.pathname.match(/^\/api\/cloud\/favorites\/([0-9a-f-]{36})\/thumbnail$/i);
      if(favoriteCloudThumbnail&&req.method==="GET"){
        const result=await app.cloudConnector.widgetFavoriteThumbnail(favoriteCloudThumbnail[1]);
        return sendPrivateMutableImage(req,res,result.bytes,result.contentType);
      }
      if(req.method==="GET"&&url.pathname==="/api/cloud/favorites/feed"){
        const favoriteCloudError=cloudBrowserRequestError(req);
        if(favoriteCloudError)return send(res,403,{error:favoriteCloudError});
        return send(res,200,await app.cloudConnector.favoriteFeed(Object.fromEntries(url.searchParams)));
      }
      const favoriteCloudItem=url.pathname.match(/^\/api\/cloud\/favorites\/([0-9a-f-]{36})$/i);
      if(favoriteCloudItem&&["GET","DELETE"].includes(req.method)){
        const favoriteCloudError=cloudBrowserRequestError(req);
        if(favoriteCloudError)return send(res,403,{error:favoriteCloudError});
        if(req.method==="GET")return send(res,200,await app.cloudConnector.getWidgetFavorite(favoriteCloudItem[1]));
        await app.cloudConnector.deleteWidgetFavorite(favoriteCloudItem[1]);
        return send(res,200,{removed:true});
      }
      if(url.pathname==="/api/cloud/favorites"){
        const favoriteCloudError=cloudBrowserRequestError(req);
        if(favoriteCloudError)return send(res,403,{error:favoriteCloudError});
        if(req.method==="GET")return send(res,200,await app.cloudConnector.listWidgetFavorites({summary:url.searchParams.get("view")==="summary",limit:url.searchParams.get("limit"),cursor:url.searchParams.get("cursor")}));
        if(req.method==="POST"){
          if(!isJsonRequest(req))return send(res,415,{error:"Use application/json for this request."});
          const body=await readJson(req,MAX_SHARED_CANVAS_BYTES);
          return send(res,201,{favorite:await app.cloudConnector.saveWidgetFavorite(body)});
        }
        return send(res,405,{error:"Method Not Allowed"});
      }
      if(req.method==="GET"&&url.pathname==="/api/cloud/community"){
        return send(res,200,await app.cloudConnector.communityItems(Object.fromEntries(url.searchParams)));
      }
      if(req.method==="POST"&&url.pathname==="/api/cloud/community/share"){
        const body=await readJson(req,35*1024*1024);
        return send(res,201,await app.cloudConnector.shareCommunityItem(body));
      }
      const communityItem=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})$/i);
      if(communityItem&&req.method==="GET")return send(res,200,await app.cloudConnector.communityItem(communityItem[1]));
      const preview=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})\/preview$/i);
      if(preview&&req.method==="GET"){
        const result=await app.cloudConnector.communityPreview(preview[1]);
        res.writeHead(200,{"Content-Type":result.contentType,"Content-Length":result.bytes.length,"Cache-Control":"private, max-age=300","X-Content-Type-Options":"nosniff"});
        return res.end(result.bytes);
      }
      const communityThumbnail=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})\/thumbnail$/i);
      if(communityThumbnail&&req.method==="GET"){
        const result=await app.cloudConnector.communityThumbnail(communityThumbnail[1]);
        res.writeHead(200,{"Content-Type":result.contentType,"Content-Length":result.bytes.length,"Cache-Control":"private, max-age=300","X-Content-Type-Options":"nosniff"});
        return res.end(result.bytes);
      }
      const favorite=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})\/favorite$/i);
      if(favorite&&["POST","DELETE"].includes(req.method))return send(res,200,await app.cloudConnector.favoriteCommunityItem(favorite[1],req.method==="POST"));
      const redeem=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})\/redeem$/i);
      if(redeem&&req.method==="POST")return send(res,200,await app.cloudConnector.redeemCommunityItem(redeem[1]));
      const artifact=url.pathname.match(/^\/api\/cloud\/community\/([0-9a-f-]{36})\/artifact$/i);
      if(artifact&&req.method==="GET")return send(res,200,await app.cloudConnector.downloadCommunityItem(artifact[1]));
      return send(res,405,{error:"Method Not Allowed"});
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:/sign|pair|share|redeem/.test(url.pathname)?400:502;
      return send(res,status,{error:error.message||"PenEcho Cloud request failed.",code:error.code||"cloud_request_failed"});
    }
  }
  return NEXT;
}

module.exports = { cloudRoutes };
