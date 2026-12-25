"use strict";
// How an address answers: packed when large, and the light state only made once.
const zlib = require("node:zlib");

function addAnswer(door) {
  const GZIP_MIN_BYTES = 16 * 1024;
  const reqForRes = new WeakMap();
  // stateSince must still run on every read for base/rev negotiation and
  // sent-state retention. Cache only a full, immutable light projection.
  const acceptsGzip = accept => accept.split(",").some(value =>
    /^\s*gzip\s*(?:;|$)/i.test(value) && !/;\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(value));
  let lightBytes;
  async function sendLight(res, state, data) {
    const req = reqForRes.get(res);
    if (data.view !== "light" || data.same || data.delta || !req?.socket || res.headersSent) return send(res, 200, data);
    let bytes = lightBytes;
    if (!bytes || bytes.tag !== data.tag || bytes.shelfRev !== data.shelfRev || bytes.rev !== state.rev) {
      bytes = { tag:data.tag, shelfRev:data.shelfRev, rev:state.rev, plain:Buffer.from(JSON.stringify(data)) };
      lightBytes = bytes;
    }
    const accept = String(req.headers?.["accept-encoding"] || "");
    const gzip = bytes.plain.length >= GZIP_MIN_BYTES && acceptsGzip(accept);
    let body = bytes.plain;
    if (gzip) {
      bytes.gzip ||= new Promise((resolve, reject) => zlib.gzip(bytes.plain, { level:1 },
        (error, result) => error ? reject(error) : resolve(result)));
      try { body = await bytes.gzip; } catch (error) { delete bytes.gzip; throw error; }
    }
    res.writeHead(200, { "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store",
      "Content-Length":String(body.length), "Vary":"Accept-Encoding", ...(gzip ? { "Content-Encoding":"gzip" } : {}) });
    res.end(body);
  }
  const send = (res, code, data, type, extraHeaders) => {
    const req = reqForRes.get(res);
    const accept = String(req?.headers?.["accept-encoding"] || "");
    if (req && code >= 200 && code < 300 && (!type || /^application\/json\b/i.test(type)) && acceptsGzip(accept) && !res.headersSent) {
      const jsonText = typeof data === "string" ? data : JSON.stringify(data);
      if (Buffer.byteLength(jsonText, "utf8") >= GZIP_MIN_BYTES) {
        return new Promise(resolve => zlib.gzip(jsonText, { level:1 }, (error, gz) => {
          if (res.destroyed || res.writableEnded || res.headersSent) return resolve();
          try {
            const body = error ? Buffer.from(jsonText) : gz;
            res.writeHead(code, {
              "Content-Type": type || "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              ...(!error ? { "Content-Encoding":"gzip" } : {}),
              "Vary": "Accept-Encoding",
              "Content-Length": String(body.length),
              ...(extraHeaders || {}),
            });
            res.end(body);
          } catch { res.destroy?.(); }
          resolve();
        }));
      }
    }
    return door.rawSend(res, code, data, type, extraHeaders);
  };
  Object.assign(door, { reqForRes, sendLight, send });
}

module.exports = { addAnswer };
