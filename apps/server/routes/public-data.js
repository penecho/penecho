"use strict";
// Public data for Widgets.
const { PUBLIC_FETCH_MAX_URL_LENGTH, PUBLIC_FETCH_TIMEOUT_MS, waitForPublicFetchSlot, releasePublicFetchSlot, fetchPublicResponse } = require("../../../packages/platform/public-fetch.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { publicFetchRequestError } = require("../access.js");
const { NEXT } = require("./next.js");

// Public data a Widget asks for, fetched without anything that names the person.
async function publicDataRoutes(req, res, url) {
  if (url.pathname === "/api/widget-fetch") {
    if (!new Set(["GET", "POST"]).has(req.method)) return send(res, 405, { error:"The public data channel only fetches resources with GET." });
    const authorizationError = publicFetchRequestError(req);
    if (authorizationError) return send(res, 403, { error:authorizationError });
    let target;
    if (req.method === "GET") {
      const targets = url.searchParams.getAll("url");
      if (targets.length !== 1 || [...url.searchParams.keys()].some(key => key !== "url")) return send(res, 400, { error:"Provide exactly one public HTTPS URL." });
      target = targets[0];
    } else {
      if ([...url.searchParams.keys()].length || !isJsonRequest(req)) return send(res, 400, { error:"Provide exactly one public HTTPS URL as JSON." });
      try {
        const body = await readJson(req, PUBLIC_FETCH_MAX_URL_LENGTH * 4 + 1024), keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
        if (keys.length !== 1 || keys[0] !== "url" || typeof body.url !== "string") return send(res, 400, { error:"Provide exactly one public HTTPS URL as JSON." });
        target = body.url;
      } catch (error) {
        return send(res, 400, { error:error?.message || "Provide exactly one public HTTPS URL as JSON." });
      }
    }
    const controller = new AbortController(), abortForDisconnect = () => controller.abort();
    req.once("aborted", abortForDisconnect);
    res.once("close", abortForDisconnect);
    let slotAcquired = false, timeout = null;
    try {
      await waitForPublicFetchSlot(controller.signal);
      slotAcquired = true;
      timeout = setTimeout(() => controller.abort(), PUBLIC_FETCH_TIMEOUT_MS);
      const result = await fetchPublicResponse(target, controller.signal);
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(200, {
        "Content-Type":result.contentType,
        "Cache-Control":"no-store",
        "X-Content-Type-Options":"nosniff",
        "Referrer-Policy":"no-referrer",
        "X-PenEcho-Final-URL":result.finalUrl,
        "X-PenEcho-Upstream-Status":String(result.status),
      });
      return res.end(result.body);
    } catch (error) {
      if (res.writableEnded || res.destroyed) return;
      const timedOut = error?.name === "AbortError" || controller.signal.aborted,
        status = timedOut ? 504 : Number.isInteger(error?.status) ? error.status : 502;
      return send(res, status, { error:timedOut ? "The public data request timed out." : error?.message || "The public data request failed." });
    } finally {
      if (slotAcquired) releasePublicFetchSlot();
      clearTimeout(timeout);
      req.removeListener("aborted", abortForDisconnect);
      res.removeListener("close", abortForDisconnect);
    }
  }
  return NEXT;
}

module.exports = { publicDataRoutes };
