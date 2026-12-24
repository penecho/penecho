"use strict";
// Favorites.
const crypto = require("crypto");
const { MAX_SHARED_CANVAS_BYTES } = require("../../../modules/canvas/library.js");
const { isJsonRequest, readJson, send, sendPrivateMutableImage } = require("../reply.js");
const { localFavoriteRecord, mutateLocalFavorites, readLocalFavorites } = require("../favorites.js");
const { browserRequestError, publicFetchRequestError } = require("../access.js");
const { NEXT } = require("./next.js");

// Widgets kept as favorites on this computer.
async function favoriteRoutes(req, res, url) {
  if (url.pathname === "/api/favorites") {
    const favoritesError = req.method === "GET" ? publicFetchRequestError(req) : browserRequestError(req);
    if (favoritesError) return send(res, 403, { error:favoritesError });
    if (req.method === "GET") {
      const summary=url.searchParams.get("view")==="summary";
      const favorites=(await readLocalFavorites()).map(localFavoriteRecord).map((entry)=>summary?{
        ...Object.fromEntries(Object.entries(entry).filter(([key])=>!["artifact","thumbnail"].includes(key))),
        ...(entry.thumbnail?{thumbnailUrl:`/api/favorites/${entry.artifactSha256}/thumbnail`}:{}),
      }:entry);
      return send(res, 200, { favorites });
    }
    if (req.method === "PUT") {
      if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
      const body = await readJson(req, MAX_SHARED_CANVAS_BYTES);
      if (!body || typeof body !== "object" || !body.artifact || typeof body.artifact !== "object"
        || typeof body.name !== "string" || !body.name.trim()) return send(res, 400, { error:"A name and widget artifact are required." });
      if (body.sourceWidgetId != null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(body.sourceWidgetId))) {
        return send(res, 400, { error:"A valid source Widget id is required." });
      }
      const artifactText = JSON.stringify(body.artifact);
      const sha256 = crypto.createHash("sha256").update(artifactText).digest("hex"),
        sourceWidgetId = body.sourceWidgetId ? String(body.sourceWidgetId).toLowerCase() : null;
      const result = await mutateLocalFavorites((list) => {
        const matches = list.filter((entry) => (sourceWidgetId && entry.sourceWidgetId === sourceWidgetId) || entry.artifactSha256 === sha256),
          existing = matches.find((entry) => sourceWidgetId && entry.sourceWidgetId === sourceWidgetId) || matches[0] || null,
          record = localFavoriteRecord({
            id: existing?.id || crypto.randomUUID(),
            name: body.name.trim(),
            artifactSha256: sha256,
            artifact: body.artifact,
            thumbnail: typeof body.thumbnail === "string" ? body.thumbnail : "",
            sourceItemId: typeof body.sourceItemId === "string" ? body.sourceItemId : existing?.sourceItemId || null,
            sourceWidgetId: sourceWidgetId || existing?.sourceWidgetId || null,
            cloudId: typeof body.cloudId === "string" ? body.cloudId : existing?.cloudId || null,
            createdAt: existing?.createdAt || Date.now(),
          });
        return {
          favorites:existing ? list.flatMap((entry) => entry === existing ? [record] : matches.includes(entry) ? [] : [entry]) : [...list, record],
          value:{ record, created:!existing },
        };
      });
      return send(res, result.created ? 201 : 200, { favorite:result.record });
    }
    return send(res, 405, { error:"Method Not Allowed" });
  }
  const localFavoriteThumbnailMatch = url.pathname.match(/^\/api\/favorites\/([0-9a-f]{64})\/thumbnail$/);
  if (localFavoriteThumbnailMatch && req.method === "GET") {
    const favoritesError = publicFetchRequestError(req);
    if (favoritesError) return send(res, 403, { error:favoritesError });
    const favorite=(await readLocalFavorites()).find((entry)=>entry.artifactSha256===localFavoriteThumbnailMatch[1]);
    const bytes=favorite?.thumbnail?Buffer.from(String(favorite.thumbnail),"base64"):Buffer.alloc(0);
    if(!bytes.length)return send(res,404,{error:"Favorite thumbnail not found."});
    return sendPrivateMutableImage(req,res,bytes);
  }
  const localFavoriteCloudMatch = url.pathname.match(/^\/api\/favorites\/([0-9a-f]{64})\/cloud$/);
  if (localFavoriteCloudMatch && req.method === "PATCH") {
    const favoritesError = browserRequestError(req);
    if (favoritesError) return send(res, 403, { error:favoritesError });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    const body=await readJson(req,4096),cloudId=typeof body?.cloudId==="string"&&/^[0-9a-f-]{36}$/i.test(body.cloudId)?body.cloudId:null;
    if(!cloudId)return send(res,400,{error:"A valid Cloud favorite id is required."});
    const favorite=await mutateLocalFavorites((list)=>{
      const existing=list.find((entry)=>entry.artifactSha256===localFavoriteCloudMatch[1]);
      if(!existing)return {value:null};
      const linked=localFavoriteRecord({...existing,cloudId:existing.cloudId||cloudId});
      return {favorites:list.map((entry)=>entry.artifactSha256===localFavoriteCloudMatch[1]?linked:entry),value:linked};
    });
    return favorite?send(res,200,{favorite}):send(res,404,{error:"Favorite not found."});
  }
  const localFavoriteMatch = url.pathname.match(/^\/api\/favorites\/([0-9a-f]{64})$/);
  if (localFavoriteMatch) {
    const favoritesError = req.method === "GET" ? publicFetchRequestError(req) : browserRequestError(req);
    if (favoritesError) return send(res, 403, { error:favoritesError });
    if (req.method === "GET") {
      const list = await readLocalFavorites();
      const favorite=list.find((entry)=>entry.artifactSha256===localFavoriteMatch[1]);
      return favorite?send(res,200,{favorite:localFavoriteRecord(favorite)}):send(res,404,{error:"Favorite not found."});
    }
    if (req.method !== "DELETE") return send(res, 405, { error:"Method Not Allowed" });
    const removed=await mutateLocalFavorites((list)=>{
      const remaining=list.filter((entry)=>entry.artifactSha256!==localFavoriteMatch[1]);
      return {favorites:remaining,value:remaining.length!==list.length};
    });
    return send(res, 200, { removed });
  }
  return NEXT;
}

module.exports = { favoriteRoutes };
