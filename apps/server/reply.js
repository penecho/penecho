"use strict";
// Reading a request and writing its answer.
const crypto = require("crypto");
const { createStaticResponder } = require("./static-response.js");
const { MAX_BODY } = require("./limits.js");
const { AI_PROGRESS_HEARTBEAT_MS } = require("./options.js");

const sendStatic = createStaticResponder();
function send(res, code, data, type = "application/json; charset=utf-8", extraHeaders = {}) { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...extraHeaders }); res.end(typeof data === "string" ? data : JSON.stringify(data)); }
function sendPrivateMutableImage(req, res, bytes, contentType = "image/webp") {
  const etag = `"${crypto.createHash("sha256").update(bytes).digest("hex")}"`;
  const headers = { "Cache-Control":"private, no-cache, must-revalidate", ETag:etag, "X-Content-Type-Options":"nosniff" };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, "Content-Type":contentType, "Content-Length":bytes.length });
  return res.end(bytes);
}
function sendCloudSignInResult(res, ok) {
  const nonce = crypto.randomBytes(18).toString("base64");
  const title = ok ? "PenEcho sign-in complete" : "PenEcho sign-in could not be completed";
  const detail = ok ? "Sign-in complete. You can return to PenEcho and close this page." : "Return to your local Canvas and start the sign-in again.";
  const message = JSON.stringify({ type:"penecho:cloud-sign-in-result", ok });
  const finish = ok
    ? `if(window.opener&&!window.opener.closed)window.opener.postMessage(${message},window.location.origin);const closePage=()=>{try{window.close()}catch{}};closePage();setTimeout(closePage,120);setTimeout(closePage,700)`
    : `if(window.opener&&!window.opener.closed){window.opener.postMessage(${message},window.location.origin)}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style nonce="${nonce}">:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f5f6f8;color:#1b1e25;font:15px/1.5 system-ui,sans-serif}.result{width:min(440px,100%);padding:28px;border:1px solid #dfe2e8;border-radius:8px;background:#fff;box-shadow:0 18px 50px #19202d1f}.mark{display:grid;place-items:center;width:36px;height:36px;margin-bottom:18px;border-radius:50%;color:#fff;background:${ok ? "#27875b" : "#b94a4a"};font-weight:800}h1{margin:0 0 8px;font-size:21px}p{margin:0;color:#606774}</style></head><body><main class="result"><span class="mark" aria-hidden="true">${ok ? "✓" : "!"}</span><h1>${title}</h1><p>${detail}</p></main><script nonce="${nonce}">${finish}</script></body></html>`;
  res.writeHead(200, { "Content-Type":"text/html; charset=utf-8", "Cache-Control":"no-store", "Content-Security-Policy":`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
  res.end(html);
}
function aiProgressStream(req, res, requestId) {
  const enabled=String(req.headers.accept||"").split(",").some(value=>value.trim().split(";",1)[0]==="application/x-ndjson");
  let started=false,lastActivitySentAt=0,heartbeatTimer=0;
  const stopHeartbeat=()=>{
    clearInterval(heartbeatTimer);
    heartbeatTimer=0;
    res.removeListener("close",stopHeartbeat);
  };
  const startHeartbeat=()=>{
    if(!enabled||heartbeatTimer)return;
    heartbeatTimer=setInterval(()=>{
      if(res.destroyed||res.writableEnded)return stopHeartbeat();
      lastActivitySentAt=Date.now();
      write({type:"activity"});
    },AI_PROGRESS_HEARTBEAT_MS);
    heartbeatTimer.unref?.();
    res.once("close",stopHeartbeat);
  };
  const write=(event)=>{
    if(!enabled||res.destroyed||res.writableEnded)return false;
    if(!started){
      res.writeHead(200,{"Content-Type":"application/x-ndjson; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no","X-Content-Type-Options":"nosniff"});
      res.flushHeaders?.();
      started=true;
      startHeartbeat();
    }
    res.write(`${JSON.stringify({...event,requestId})}\n`);
    return true;
  };
  return {
    get started(){return started},
    send(phase,details={}){return write({type:"progress",phase,...details})},
    activity(){
      const now=Date.now();
      if(now-lastActivitySentAt<1000)return false;
      lastActivitySentAt=now;
      return write({type:"activity"});
    },
    finish(status,data){
      if(!started)return false;
      stopHeartbeat();
      write({type:status>=400?"error":"result",status,data});
      if(!res.destroyed&&!res.writableEnded)res.end();
      return true;
    },
  };
}
function sendAiResponse(progress, res, status, data) {
  if(!progress.finish(status,data))send(res,status,data);
}
function readJson(req, limit = MAX_BODY) { return new Promise((resolve, reject) => { let size = 0, chunks = []; req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("Request too large")); req.destroy(); } else chunks.push(c); }); req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new Error("Invalid JSON")); } }); req.on("error", reject); }); }
function isJsonRequest(req) {
  return String(req.headers["content-type"]||"").split(";",1)[0].trim().toLowerCase()==="application/json";
}
const MIME = { ".html":"text/html; charset=utf-8", ".js":"application/javascript; charset=utf-8", ".css":"text/css; charset=utf-8", ".md":"text/markdown; charset=utf-8", ".svg":"image/svg+xml", ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".webp":"image/webp", ".webmanifest":"application/manifest+json; charset=utf-8" };

module.exports = { sendStatic, send, sendPrivateMutableImage, sendCloudSignInResult, aiProgressStream, sendAiResponse, readJson, isJsonRequest, MIME };
