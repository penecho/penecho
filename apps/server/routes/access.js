"use strict";
// Who may open this PenEcho.
const { isJsonRequest, readJson, send } = require("../reply.js");
const { LOCAL_ACCESS_PIN_PATTERN, clearLocalAccessFailures, deviceCookie, forgetAccessFailures, hasAccess, isThisComputer, localAccess, localAccessCooldown, localAccessRequestError, localAccessResponse, localAccessStatus, localNetworkView, networkAddressFor, qrTarget, registerLocalAccessFailure, thisComputerPageError } = require("../access.js");
const { NEXT } = require("./next.js");

// Who may open this PenEcho: the code, other devices and their QR.
async function accessRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/local-access/status") {
    const accessError=localAccessRequestError(req);
    if(accessError)return send(res,403,{error:accessError});
    const status=localAccessStatus(req);
    return status.unlocked?localAccessResponse(req,res,200,status):send(res,200,status);
  }
  // Settings → Other devices, on this computer only: the switches, the addresses, the code, the remembered devices.
  if (url.pathname === "/api/local-access/network" || url.pathname.startsWith("/api/local-access/network/")) {
    const accessError=localAccessRequestError(req,req.method!=="GET")||thisComputerPageError(req);
    if(accessError)return send(res,403,{error:accessError});
    try {
      if(req.method==="GET"&&url.pathname==="/api/local-access/network")return send(res,200,localNetworkView(req));
      if(req.method==="POST"&&url.pathname==="/api/local-access/network") {
        if(!isJsonRequest(req))return send(res,415,{error:"Use application/json for this request."});
        const body=await readJson(req,4096);
        if(body?.newCode!==undefined&&body.newCode!==true)return send(res,400,{error:"newCode is true when asked for."});
        localAccess.update({on:body?.on,askCode:body?.askCode,newCode:body?.newCode===true});
        forgetAccessFailures();
        return send(res,200,localNetworkView(req));
      }
      // The one-time key a tablet's QR carries: { url, expiresAt }.
      if(req.method==="GET"&&url.pathname==="/api/local-access/network/key") {
        const base=networkAddressFor(req,url.searchParams.get("address"));
        if(!base)return send(res,409,{error:"This computer has no address on a local network."});
        const {key,expiresAt}=localAccess.issueKey();
        return send(res,200,{url:`${base}/?k=${key}`,expiresAt});
      }
      if(req.method==="GET"&&url.pathname==="/api/local-access/network/qr.svg") {
        const target=qrTarget(req,url.searchParams.get("u"));
        if(!target)return send(res,400,{error:"The QR code is only for an address of this PenEcho."});
        const svg=Buffer.from(require("../../../packages/platform/qr-svg.js").qrSvg(target));
        res.writeHead(200,{"Content-Type":"image/svg+xml; charset=utf-8","Content-Length":svg.length,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'","Cross-Origin-Resource-Policy":"same-origin"});
        return res.end(svg);
      }
      return send(res,404,{error:"Not found"});
    } catch(error) {
      return send(res,error.status||400,{error:error.message||"Could not change who can open PenEcho.",...(error.code?{code:error.code}:{})});
    }
  }
  if (url.pathname.startsWith("/api/local-access/")) {
    const accessError=localAccessRequestError(req,true);
    if(accessError)return send(res,403,{error:accessError});
    if(req.method!=="POST")return send(res,405,{error:"Method Not Allowed"});
    if(!isJsonRequest(req))return send(res,415,{error:"Use application/json for this request."});
    try {
      // setup-pin and open answer this computer only, until the pages stop calling them: a chosen code, and Without a code.
      if(url.pathname==="/api/local-access/setup-pin") {
        if(!isThisComputer(req))return send(res,403,{error:"Change the code on the computer running PenEcho."});
        const body=await readJson(req,4096),pin=String(body?.pin||""),confirmation=String(body?.confirmation||"");
        if(!LOCAL_ACCESS_PIN_PATTERN.test(pin)||pin!==confirmation)return send(res,400,{error:"Enter a valid six-digit security code."});
        localAccess.update({code:pin,askCode:true});
        forgetAccessFailures();
        return localAccessResponse(req,res,200,{...localAccessStatus(req),unlocked:true,cooldownSeconds:0});
      }
      if(url.pathname==="/api/local-access/open") {
        if(!isThisComputer(req))return send(res,403,{error:"Change this on the computer running PenEcho."});
        const body=await readJson(req,4096);
        if(body?.acknowledgeRisk!==true)return send(res,400,{error:"Confirm the local-network access risk before continuing."});
        localAccess.update({askCode:false});
        return localAccessResponse(req,res,200,localAccessStatus(req));
      }
      if(url.pathname==="/api/local-access/unlock") {
        if(hasAccess(req))return localAccessResponse(req,res,200,{...localAccessStatus(req),unlocked:true,cooldownSeconds:0});
        const cooldown=localAccessCooldown(req);
        if(cooldown)return send(res,429,{error:"Too many attempts. Try again shortly.",cooldownSeconds:cooldown});
        if(localAccess.codeLocked())return send(res,423,{error:"Too many wrong codes. On the computer running PenEcho, open Settings (gear at the bottom of the Projects sidebar) → General → Other devices → Open, then scan the QR code or make a new code.",code:"code_locked"});
        const body=await readJson(req,4096),pin=String(body?.pin||"");
        if(!localAccess.checkCode(pin)) {
          if(localAccess.noteWrong())return send(res,423,{error:"Too many wrong codes. On the computer running PenEcho, open Settings (gear at the bottom of the Projects sidebar) → General → Other devices → Open, then scan the QR code or make a new code.",code:"code_locked"});
          const wait=registerLocalAccessFailure(req);
          return send(res,wait?429:401,{error:wait?"Too many attempts. Try again shortly.":"That security code is not correct.",cooldownSeconds:wait});
        }
        clearLocalAccessFailures(req);
        // This device is remembered for 90 days, across restarts, until New code.
        const {token}=localAccess.remember();
        return localAccessResponse(req,res,200,{...localAccessStatus(req),unlocked:true,cooldownSeconds:0},[deviceCookie(req,token)]);
      }
    } catch(error) {
      return send(res,400,{error:error.message||"Could not update local access."});
    }
    return send(res,404,{error:"Not found"});
  }
  return NEXT;
}

module.exports = { accessRoutes };
