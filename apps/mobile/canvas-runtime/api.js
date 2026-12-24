import { cloudFetch, guestHeaders, signInWithWeb, signOut } from "../shared/cloud.js";
import { canvasPath, emptyCanvas, httpError, json } from "./context.js";
import { canvasAI, cloudAPI, cloudStatus, createLibraryCanvas, downloadCommunityArtifact, guestOffer, loadLibraryCanvas, publishCommunityArtifact, saveLibraryCanvas } from "./cloud.js";
import { cloudCopy } from "./cache.js";

import { favorites, notes } from "./personal.js";

const SYNC = "/api/v1/device-sync";
const settings = {
  connections:[], hasUsableConnection:false, connectionLimit:0, openConnections:false,
  provider:"api", apiFormat:"openai", apiPreset:"", apiUrl:"", apiModel:"", hasApiKey:false,
  webSearchAvailable:false, deepSeekSearchProvider:"", hasDeepSeekSearchApiKey:false, hasTavilyApiKey:false,
  effort:"medium", timeoutSeconds:120, maxTokens:8192, canvasAgentTurnLimit:0,
  autoDelaySeconds:2, imageFormat:"webp", requestTrace:false, requestTraceLimit:0,
};
const unavailable = () => json({ error:"not_available", message:"This feature is not available in the iPad app." }, 501);
const bodyOf = async request => {
  try { return await request.json(); }
  catch { throw httpError(400, "bad_json", "PenEcho expected a JSON request."); }
};

function pictureIn(bundle) {
  const preview = bundle.assets.find(asset => asset.role === "preview" || asset.kind === "preview");
  return preview ? `data:${preview.contentType};base64,${preview.dataBase64}` : null;
}

export function canvasAPI(target, local, assetFetch, account) {
  const runAI = canvasAI();
  const cached = cloudCopy(account);
  const projectURL = target.kind === "project" ? `/api/v1/line-projects/${encodeURIComponent(target.key)}` : "";
  const currentCloudProject = () => cloudAPI(SYNC + "/library?previews=0").then(async response => {
    if (!response.ok) throw httpError(response.status, "cloud_library", "Could not load the Cloud library.");
    const library = await response.json();
    const canvas = library.canvases?.find(entry => entry.id === target.id);
    if (!canvas?.projectId) throw httpError(404, "not_found", "The Canvas is no longer in the library.");
    return canvas.projectId;
  });

  async function projectRequest(request, url, action) {
    const method = request.method;
    const input = method === "POST" ? await bodyOf(request) : null;
    const path = input?.path || url.searchParams.get("path") || target.path;
    if (path !== target.path) return unavailable();
    if (action === "state" && method === "GET") return json({ project:{ name:target.folder || target.key || "My Canvases" } });
    if (action === "canvas/view" && method === "POST") return json({ ok:true });
    if (target.kind === "project") {
      if (!["canvas", "canvas/pull", "canvases", "canvases/rename", "canvases/delete"].includes(action)) return unavailable();
      const requestCloud = () => cloudAPI(`${projectURL}/${action}${url.search}`, { method, ...(input ? { body:input } : {}) });
      if (action === "canvas" && method === "GET") return cached.open(target.project, path, url.searchParams.get("haveSha"), requestCloud);
      return requestCloud();
    }
    if (target.kind === "local") {
      if (action === "canvas" && method === "GET") {
        const info = await local.read(path);
        if (!info.exists) throw httpError(404, "not_found", "This Canvas is no longer in the project.");
        if (url.searchParams.get("haveSha") === info.sha) return json({ ...info, source:undefined, unchanged:true });
        return json(info);
      }
      if (action === "canvas" && method === "POST") return json(await local.save(path, input));
      if (action === "canvases" && method === "POST") return json(await local.copy(input), 201);
      if (action === "canvases/rename" && method === "POST") return json(await local.rename(path, input.title));
      if (action === "canvases/delete" && method === "POST") {
        await local.remove(path);
        return json({ ok:true });
      }
    }
    if (target.kind === "library") {
      if (action === "canvas" && method === "GET") {
        return cached.open(target.project, path, url.searchParams.get("haveSha"), async () => {
          const latest = await loadLibraryCanvas(path, url.searchParams.get("haveRev"));
          if (!latest.revision) throw httpError(404, "not_found", "This Canvas has no saved revision.");
          return json({ exists:true, base:latest.revision.id, sha:latest.revision.id,
            ...(latest.unchanged ? { unchanged:true } : { source:latest.bundle }) });
        });
      }
      if (action === "canvas" && method === "POST") {
        if (input.redraw) return json({ taken:true });
        try {
          const { revision } = await saveLibraryCanvas(path, { baseRevisionId:input.base, bundle:input.source, replace:true });
          await cached.remember(target.project, path, { exists:true, base:revision.id, sha:revision.id, source:input.source });
          return json({ base:revision.id, sha:revision.id, changed:[], widgets:[] });
        } catch (error) {
          if (error.status === 409 && error.code === "revision_conflict") {
            throw httpError(409, "canvas_changed", "A newer revision of this Canvas is in Cloud.");
          }
          throw error;
        }
      }
      const remote = `${SYNC}/canvases/${path}`;
      if (action === "canvases/rename" && method === "POST") return cloudAPI(remote, { method:"PATCH", body:{ name:input.title } });
      if (action === "canvases/delete" && method === "POST") return cloudAPI(remote, { method:"DELETE" });
      if (action === "canvases" && method === "POST") {
        const name = input.title || "Untitled Canvas";
        const result = await createLibraryCanvas(await currentCloudProject(), { name, bundle:input.source || emptyCanvas(name) });
        return json({ source:result.canvas.id, title:name }, 201);
      }
    }
    return unavailable();
  }

  async function localLibrary(request, url) {
    const method = request.method;
    const match = /^\/api\/canvases\/([^/]+)(?:\/(preview|project))?$/.exec(url.pathname);
    const path = match ? canvasPath(decodeURIComponent(decodeURIComponent(match[1]))) : null;
    if (url.pathname === "/api/canvas-projects" && method === "GET") {
      return json({ projects:[{ id:"uncategorized", name:target.folder || "Uncategorized", system:true }] });
    }
    if (url.pathname === "/api/canvases" && method === "GET") {
      const canvases = local ? await local.list() : [];
      const query = (url.searchParams.get("q") || "").toLowerCase();
      const items = canvases.filter(item => item.name.toLowerCase().includes(query));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const limit = Math.max(1, Number(url.searchParams.get("limit")) || items.length || 1);
      return json({ canvases:items.slice(offset, offset + limit), page:{ total:items.length, totalAll:canvases.length,
        nextOffset:offset + limit < items.length ? offset + limit : null, projectCounts:{ uncategorized:canvases.length } } });
    }
    if (!local) return unavailable();
    if (!path && url.pathname === "/api/canvases" && method === "POST") {
      const source = await bodyOf(request), made = await local.copy({ title:source.name, source });
      return json({ canvas:{ ...source, id:encodeURIComponent(made.source) } }, 201);
    }
    if (!path || match[2] === "project") return unavailable();
    const info = await local.read(path);
    if (!info.exists) return json({ error:"not_found", message:"This Canvas is no longer in the project." }, 404);
    if (method === "GET") return match[2] === "preview" ? json({ preview:pictureIn(info.source) })
      : json({ canvas:{ ...info.source, id:encodeURIComponent(path) } });
    if (method === "DELETE") {
      await local.remove(path);
      return json({ canvas:{ id:encodeURIComponent(path) } });
    }
    if (method === "PATCH") {
      const renamed = await local.rename(path, (await bodyOf(request)).name);
      return json({ canvas:{ id:encodeURIComponent(path), name:renamed.title } });
    }
    if (method === "PUT") return json({ canvas:await local.save(path, { base:info.base, sha:info.sha, source:await bodyOf(request) }) });
    return unavailable();
  }

  async function route(request, url) {
    const path = url.pathname.replace(/^\/canvas(?=\/api\/)/, ""), method = request.method;
    const project = /^\/api\/lines\/projects\/([^/]+)\/(.+)$/.exec(path);
    if (project && decodeURIComponent(project[1]) === target.project) return projectRequest(request, url, project[2]);
    if (/^\/api\/(canvases|canvas-projects)(?:\/|$)/.test(path)) return localLibrary(request, url);
    if (path === "/api/plugins" && method === "GET") return assetFetch(new URL("plugins.json", import.meta.url));
    if (path === "/api/settings" || path === "/api/settings/connections") {
      if (method === "GET") return json(settings);
      if (path.endsWith("/connections") && method === "POST" && (await bodyOf(request)).action === "activate") return json({ ok:true, ...settings });
      return unavailable();
    }
    if (path === "/api/cloud/status" || path === "/api/cloud/account") return json(await cloudStatus(path.endsWith("/account")));
    if (path === "/api/cloud/sign-in/start" && method === "POST") {
      await signInWithWeb();
      return json({ ...await cloudStatus(), url:location.href });
    }
    if (path === "/api/cloud/sign-out" && method === "POST") {
      await signOut();
      return json(await cloudStatus());
    }
    if (path === "/api/v1/guest/ai") return json(await guestOffer());
    if (path === "/api/v1/auth/session") {
      const status = await cloudStatus();
      return status.accountSession.signedIn ? json({ account:status.account }) : json({ error:"unauthorized" }, 401);
    }
    if (path === "/api/cloud/models" || path === "/api/v1/models") {
      if (window.PENECHO_CONFIG.guestCanvas) {
        if (!(await guestHeaders())["x-penecho-guest"]) return json({ error:"unauthorized" }, 401);
        return cloudFetch("/api/v1/models", { guest:true, signal:request.signal, redirect:"error" });
      }
      return cloudAPI("/api/v1/models");
    }
    if (path === "/api/ai/command" && method === "POST") return runAI(request, await bodyOf(request));
    if (path === "/api/v1/credits" || path === "/api/v1/app/guest/status") {
      return path.endsWith("guest/status") ? cloudFetch(path, { guest:true, redirect:"error" }) : cloudAPI(path);
    }
    if (path === "/api/cloud/library" && method === "GET") return cloudAPI(SYNC + "/library" + url.search);
    if (/^\/api\/cloud\/favorites(?:\/feed|\/[a-f0-9-]{36}(?:\/thumbnail)?)?$/i.test(path)) {
      const endpoint = path.replace("/api/cloud/", "/api/v1/") + url.search;
      const response = await cloudAPI(endpoint, { method, ...(method === "POST" ? { body:await bodyOf(request) } : {}) });
      return method === "DELETE" && response.ok ? json({ removed:true }) : response;
    }
    if (path === "/api/cloud/community/share" && method === "POST") return json(await publishCommunityArtifact(await bodyOf(request)), 201);
    const community = /^\/api\/cloud\/community(?:\/([a-f0-9-]{36})(?:\/(preview|thumbnail|artifact|redeem|favorite))?)?$/i.exec(path);
    if (community) {
      const [,id,action] = community;
      const endpoint = "/api/v1/community/items" + (id ? "/" + id : "") + (action ? "/" + action : "") + url.search;
      if (method === "GET" && action === "artifact") return json(await downloadCommunityArtifact(id));
      if (method === "GET") return cloudFetch(endpoint, { redirect:"error", signal:request.signal });
      if (["redeem", "favorite"].includes(action)) return cloudAPI(endpoint, { method, ...(method === "POST" ? { body:{} } : {}) });
    }
    const cloudCanvas = /^\/api\/cloud\/canvases\/([a-f0-9-]{36})(?:\/(save|thumbnail|share|collaboration))?$/i.exec(path);
    if (cloudCanvas) {
      const [,id,action] = cloudCanvas, remote = `${SYNC}/canvases/${id}`;
      if (method === "GET" && !action) return json(await loadLibraryCanvas(id));
      if (method === "POST" && action === "save") return json(await saveLibraryCanvas(id, await bodyOf(request)));
      if (!action || action === "thumbnail") return cloudAPI(remote + (action ? "/" + action : "") + url.search, { method, ...(method === "PATCH" ? { body:await bodyOf(request) } : {}) });
      return cloudAPI(`/api/v1/canvases/${id}/${action}${url.search}`, { method, ...(method === "POST" ? { body:await bodyOf(request) } : {}) });
    }
    const cloudProject = /^\/api\/cloud\/projects(?:\/([a-f0-9-]{36})(\/save)?)?$/i.exec(path);
    if (cloudProject) {
      const [,id,save] = cloudProject;
      if (method === "POST" && save) return json(await createLibraryCanvas(id, await bodyOf(request)), 201);
      return cloudAPI(SYNC + "/projects" + (id ? "/" + id : ""), { method, ...(["POST", "PATCH"].includes(method) ? { body:await bodyOf(request) } : {}) });
    }
    if (path === "/api/mcp/status") return json({ available:false, connected:false, enabled:false });
    if (path === "/api/suggest") return json({ ok:false, reason:"unconfigured" });
    const note = /^\/api\/notes(?:\/([^/]+))?$/.exec(path);
    if (note && note[1] !== "sync") return notes(request, url, note[1] ? decodeURIComponent(note[1]) : "");
    const favorite = /^\/api\/favorites(?:\/([a-f0-9]{64})(?:\/(cloud))?)?$/.exec(path);
    if (favorite) return favorites(request, favorite[1], favorite[2]);
    if (path === "/api/widget-fetch") {
      // The trusted parent invokes only the public-data proxy. Credentials
      // stay in the parent and never travel to the Widget's destination URL.
      const query = method === "POST" ? new URLSearchParams({ url:(await bodyOf(request)).url }) : url.searchParams;
      return cloudAPI(`/api/v1/widget-fetch?${query}`, { signal:request.signal });
    }
    return unavailable();
  }

  return async (request, url) => {
    try { return await route(request, url); }
    catch (error) {
      if (request.signal.aborted) throw request.signal.reason;
      return json({ error:error.code || "canvas_request_failed", message:error.message || "Canvas request failed." },
        error.status >= 400 && error.status <= 599 ? error.status : 503);
    }
  };
}
