"use strict";
// Canvas plugins.
const { communityMetadataInput } = require("../../../modules/canvas/community-metadata.js");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PRIVATE_PLUGIN_DIRECTORY } = require("../../../packages/platform/places.js");
const { MAX_PLUGIN_DOCUMENT_BYTES, MAX_PLUGIN_STYLES_BYTES, normalizeUiEffort } = require("../../../modules/canvas/command/limits.js");
const { providerEffort } = require("../current.js");
const { log } = require("../log.js");
const { providerConfigurationError, requestProviderSnapshot } = require("../connections.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { browserRequestError, isLanClient, providerBrowserRequestError } = require("../access.js");
const { ensureCurrentLocalRequest, finishLocalRequest, localRequestClientKey, supersedeLocalRequest } = require("../model-call.js");
const { deleteLocalPlugin, localPluginCatalog, saveLocalPluginDocument } = require("../plugin-store.js");
const { generateCommunityMetadata, improvePluginDocument } = require("../plugin-writing.js");
const { NEXT } = require("./next.js");

// Canvas plugins: the list, private ones, writing one with a model, and sharing to the community.
async function pluginRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/plugins") {
    const scope = url.searchParams.get("scope") === "private" ? "private" : "all";
    return send(res, 200, { plugins:localPluginCatalog(scope) });
  }
  const privatePluginMatch=/^\/plugins\/private\/([a-z0-9][a-z0-9-]{0,63})(?:\/(plugin\.md|styles\.css)|(\.md))$/.exec(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && privatePluginMatch) {
    const file=privatePluginMatch[3]
      ? path.join(PRIVATE_PLUGIN_DIRECTORY,`${privatePluginMatch[1]}.md`)
      : path.join(PRIVATE_PLUGIN_DIRECTORY,privatePluginMatch[1],privatePluginMatch[2]);
    let stat;
    try { stat=fs.lstatSync(file); } catch { return send(res,404,"Not found","text/plain; charset=utf-8"); }
    if(!stat.isFile())return send(res,404,"Not found","text/plain; charset=utf-8");
    const type=privatePluginMatch[2]==="styles.css" ? "text/css; charset=utf-8" : "text/markdown; charset=utf-8";
    res.writeHead(200,{"Content-Type":type,"Content-Length":stat.size,"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"});
    if(req.method==="HEAD")return res.end();
    return fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
  if (req.method === "DELETE" && /^\/api\/plugins\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(url.pathname)) {
    try {
      const authorizationError = browserRequestError(req);
      if (authorizationError) return send(res, 403, { error:authorizationError });
      const id = decodeURIComponent(url.pathname.slice("/api/plugins/".length));
      return send(res, 200, { plugin:deleteLocalPlugin(id) });
    } catch (error) {
      return send(res, error.status || 400, { error:error.message || "Unable to delete plugin." });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/plugins") {
    try {
      const authorizationError = browserRequestError(req);
      if (authorizationError) return send(res, 403, { error:authorizationError });
      if (String(req.headers["content-type"] || "").split(";",1)[0].trim().toLowerCase() !== "application/json") return send(res, 415, { error:"Plugin creation requires application/json." });
      // The validated plugin contract permits up to 100000 UTF-8 bytes of
      // Markdown and 32000 bytes of CSS, so the transport envelope must
      // accommodate both while remaining tightly bounded.
      const body = await readJson(req, 192 * 1024);
      if (!body || typeof body.document !== "string" || body.styles !== undefined && typeof body.styles !== "string") return send(res, 400, { error:"A plugin document and optional CSS string are required." });
      return send(res, 201, { plugin:saveLocalPluginDocument(body.document, body.styles || "") });
    } catch (error) {
      return send(res, error.status || 400, { error:error.message || "Unable to save plugin." });
    }
  }
  if(req.method==="POST"&&url.pathname==="/api/community/metadata"){
    const requestId=crypto.randomUUID(),ip=req.socket.remoteAddress,controller=new AbortController(),abort=()=>{if(!res.writableEnded)controller.abort();};
    let providerSnapshot = {};
    let localRun=null;
    req.once("aborted",abort);
    res.once("close",abort);
    try{
      providerSnapshot = await requestProviderSnapshot(req);
      if(providerSnapshot.local&&!isLanClient(ip))return send(res,403,{error:`${providerSnapshot.local.label} requests are available only from this computer or its local network.`,requestId});
      const authorizationError=providerBrowserRequestError(req,providerSnapshot);
      if(authorizationError)return send(res,403,{error:authorizationError,requestId});
      if(!isJsonRequest(req))return send(res,415,{error:"Community metadata generation requires application/json.",requestId});
      const body=await readJson(req,2*1024*1024),input=communityMetadataInput(body),selectedEffort=body?.reasoningEffort??"config";
      const normalizedEffort=normalizeUiEffort(selectedEffort);
      if(!input||!normalizedEffort)return send(res,400,{error:"Invalid community metadata request.",requestId});
      const configurationError=providerConfigurationError(providerSnapshot);
      if(configurationError)return send(res,400,{error:configurationError,requestId});
      if(providerSnapshot.local){localRun={requestId,controller,clientKey:localRequestClientKey(req),superseded:false};supersedeLocalRequest(localRun);}
      const metadata=await generateCommunityMetadata(input,providerEffort(normalizedEffort,providerSnapshot),controller.signal,providerSnapshot);
      if(providerSnapshot.local)ensureCurrentLocalRequest(localRun);
      log({type:"community-metadata",requestId,ip,status:200,kind:input.kind,imageBytes:Buffer.from(input.preview.dataBase64,"base64").length});
      return send(res,200,{metadata,requestId});
    }catch(error){
      const timedOut=error?.name==="AbortError"||error?.message==="This operation was aborted",upstreamStatus=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:null,code=timedOut?504:upstreamStatus||502;
      if(!res.writableEnded&&!res.destroyed)send(res,code,{error:error.message||"Unable to generate community metadata.",requestId,...(error.code==="CONNECTION_STALE"?{errorCode:error.code}: {})});
    }finally{finishLocalRequest(localRun);req.removeListener("aborted",abort);res.removeListener("close",abort);}
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/plugins/improve") {
    const requestId = crypto.randomUUID(), ip = req.socket.remoteAddress, controller = new AbortController(), abort = () => { if (!res.writableEnded) controller.abort(); };
    let providerSnapshot = {};
    let localRun = null;
    req.once("aborted", abort);
    res.once("close", abort);
    try {
      providerSnapshot = await requestProviderSnapshot(req);
      if (providerSnapshot.local && !isLanClient(ip)) return send(res, 403, { error:`${providerSnapshot.local.label} requests are available only from this computer or its local network.`, requestId });
      const authorizationError = providerBrowserRequestError(req, providerSnapshot);
      if (authorizationError) return send(res, 403, { error:authorizationError, requestId });
      if (String(req.headers["content-type"] || "").split(";",1)[0].trim().toLowerCase() !== "application/json") return send(res, 415, { error:"Plugin improvement requires application/json.", requestId });
      const body = await readJson(req, 192 * 1024), document = body?.document, styles = body?.styles ?? "", instructions = body?.instructions ?? "", selectedEffort = body?.reasoningEffort ?? "config";
      const normalizedEffort=normalizeUiEffort(selectedEffort);
      if (typeof document !== "string" || !document.trim() || Buffer.byteLength(document,"utf8") > MAX_PLUGIN_DOCUMENT_BYTES || typeof styles !== "string" || Buffer.byteLength(styles,"utf8") > MAX_PLUGIN_STYLES_BYTES || typeof instructions !== "string" || instructions.length > 500 || !normalizedEffort) return send(res, 400, { error:"Invalid plugin improvement request.", requestId });
      const configurationError = providerConfigurationError(providerSnapshot);
      if (configurationError) return send(res, 400, { error:configurationError, requestId });
      if (providerSnapshot.local) {
        localRun = { requestId, controller, clientKey:localRequestClientKey(req), superseded:false };
        supersedeLocalRequest(localRun);
      }
      const improved = await improvePluginDocument(document.trim(),styles,instructions.trim(),providerEffort(normalizedEffort,providerSnapshot),controller.signal,providerSnapshot);
      if (providerSnapshot.local) ensureCurrentLocalRequest(localRun);
      log({ type:"plugin-improve", requestId, ip, status:200, inputBytes:Buffer.byteLength(document,"utf8") + Buffer.byteLength(styles,"utf8"), outputBytes:Buffer.byteLength(improved.document,"utf8") + Buffer.byteLength(improved.styles,"utf8") });
      return send(res, 200, { ...improved, requestId });
    } catch (error) {
      const timedOut = error?.name === "AbortError" || error?.message === "This operation was aborted", upstreamStatus = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : null,
        code = timedOut ? 504 : upstreamStatus || 502;
      if (!res.writableEnded && !res.destroyed) send(res, code, { error:error.message || "Unable to improve plugin.", requestId, ...(error.code==="CONNECTION_STALE"?{errorCode:error.code}: {}) });
    } finally {
      finishLocalRequest(localRun);
      req.removeListener("aborted", abort);
      res.removeListener("close", abort);
    }
    return;
  }
  return NEXT;
}

module.exports = { pluginRoutes };
