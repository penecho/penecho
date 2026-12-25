import { bearer, cloudBase, cloudFetch, cloudJson, currentAccount, guestHeaders, guestStatus, refreshAccount } from "../shared/cloud.js";
import { bundle, digest, httpError, json } from "./context.js";

const SYNC = "/api/v1/device-sync";
const MAX_BUNDLE = 32 * 1024 * 1024;
const uuid = /^[a-f0-9-]{36}$/i;
const canvasRoute = id => `${SYNC}/canvases/${encodeURIComponent(id)}`;
const revisionRoute = id => `${SYNC}/canvas-revisions/${encodeURIComponent(id)}`;

export async function cloudAPI(path, init = {}) {
  if (!(await bearer())) throw httpError(401, "unauthorized", "Sign in to use PenEcho Cloud.");
  return cloudFetch(path, { redirect:"error", signal:AbortSignal.timeout(25000), ...init });
}

async function transfer(offer, method, body) {
  const url = new URL(offer?.url || "", cloudBase);
  const development = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(cloudBase).hostname);
  if (!offer?.url || url.username || url.password || (url.protocol !== "https:" && !(development && url.origin === cloudBase))) {
    throw httpError(502, "bad_asset_url", "Cloud storage returned an invalid asset URL.");
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(offer.headers || {})) {
    if (/^(content-type$|x-amz-)/i.test(key)) headers.set(key, value);
  }
  const response = await fetch(url, { method, body, headers, credentials:"omit", redirect:"error", signal:AbortSignal.timeout(60000) });
  if (!response.ok) throw httpError(503, "cloud_storage_transfer_failed", "Cloud storage could not transfer this Canvas. Try again.");
  return response;
}

async function cloudData(path, init) {
  const response = await cloudAPI(path, init), payload = await response.json().catch(() => ({}));
  if (!response.ok) throw httpError(response.status, payload.code || payload.error || "cloud_request_failed", payload.message || payload.error || "PenEcho Cloud could not complete this request.");
  return payload;
}

export async function loadLibraryCanvas(id, knownRevision = "") {
  const latest = await cloudData(canvasRoute(id) + "/revisions/latest");
  if (!latest.revision) return { revision:null, bundle:null };
  if (latest.revision.id === knownRevision) return { revision:latest.revision, unchanged:true };
  const size = Number(latest.bundle?.sizeBytes);
  if (!(size > 0 && size <= MAX_BUNDLE)) throw httpError(502, "bad_bundle_size", "Cloud returned an invalid Canvas size.");
  const bytes = await (await transfer(latest.bundle.download, "GET")).arrayBuffer();
  if (bytes.byteLength !== size || await digest(bytes) !== String(latest.bundle.sha256).toLowerCase()) {
    throw httpError(502, "bad_bundle_hash", "Cloud returned an incomplete Canvas. Try again.");
  }
  return { revision:latest.revision, bundle:bundle(JSON.parse(new TextDecoder().decode(bytes))) };
}

export async function saveLibraryCanvas(id, { baseRevisionId, bundle:source, replace = false }) {
  const bytes = new TextEncoder().encode(JSON.stringify(bundle(source)));
  if (bytes.byteLength > MAX_BUNDLE) throw httpError(413, "canvas_too_large", "This Canvas is too large to save to Cloud.");
  const reservation = await cloudData(canvasRoute(id) + "/revisions", { method:"POST", body:{
    baseRevisionId:baseRevisionId || null, formatVersion:source.formatVersion, mode:source.mode,
    bundle:{ sha256:await digest(bytes), sizeBytes:bytes.byteLength, contentType:"application/json" },
  } });
  const revision = revisionRoute(reservation.revisionId);
  try {
    await transfer(reservation.bundle.upload, "PUT", bytes);
    let failure;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const done = await cloudData(revision + "/complete", { method:"POST", body:replace ? { replace:true, name:source.name } : {} });
        if (done.revision?.id === reservation.revisionId) return done;
        throw httpError(502, "bad_revision", "Cloud returned an invalid save confirmation.");
      } catch (error) { failure = error; }
    }
    const latest = await cloudData(canvasRoute(id) + "/revisions/latest").catch(() => null);
    if (latest?.revision?.id === reservation.revisionId && latest.revision.status === "complete") return { revision:latest.revision };
    throw failure;
  } catch (error) {
    await cloudAPI(revision, { method:"DELETE" }).catch(() => {});
    throw error;
  }
}

export async function createLibraryCanvas(projectId, input) {
  const { canvas } = await cloudData(`${SYNC}/projects/${encodeURIComponent(projectId)}/canvases`, { method:"POST", body:{ name:input.name } });
  try {
    const saved = await saveLibraryCanvas(canvas.id, input);
    return { canvas:{ ...canvas, currentRevisionId:saved.revision.id }, revision:saved.revision };
  } catch (error) {
    await cloudAPI(canvasRoute(canvas.id), { method:"DELETE" }).catch(() => {});
    throw error;
  }
}

export async function downloadCommunityArtifact(id) {
  const { item, download } = await cloudData(`/api/v1/community/items/${id}/artifact`);
  const bytes = await (await transfer(download, "GET")).arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_BUNDLE || bytes.byteLength !== Number(item?.artifact?.sizeBytes)
    || await digest(bytes) !== String(item.artifact.sha256).toLowerCase()) {
    throw httpError(502, "bad_artifact_hash", "Cloud returned an incomplete Craft. Try again.");
  }
  return { item, artifact:JSON.parse(new TextDecoder().decode(bytes)) };
}

export async function publishCommunityArtifact(input) {
  const { kind, artifact } = input;
  const name = String(input.name || "").trim(), description = String(input.description || "").trim();
  if (!["widget", "canvas"].includes(kind) || !artifact || !name || !description) {
    throw httpError(400, "bad_craft", "A title, description and Craft are required.");
  }
  const lineage = kind === "widget" ? artifact.widget?.communityOriginItemId : artifact.extensions?.penechoCommunity?.originItemId;
  if (uuid.test(lineage || "") && input.parentItemId && lineage !== input.parentItemId) {
    throw httpError(409, "community_lineage_mismatch", "The Craft's parent does not match its saved lineage.");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(artifact));
  if (bytes.byteLength > (kind === "widget" ? 10 * 1024 * 1024 : MAX_BUNDLE)) throw httpError(413, "craft_too_large", "This Craft is too large to publish.");
  const reservation = await cloudData("/api/v1/community/items", { method:"POST", body:{
    kind, name, description, category:input.category, tags:input.tags || [], priceCredits:0,
    parentItemId:(uuid.test(lineage || "") ? lineage : input.parentItemId) || null,
    contributionNote:String(input.contributionNote || "").trim(), continuationPrompt:String(input.continuationPrompt || "").trim(),
    publicationTermsAccepted:input.publicationTermsAccepted === true, publicationRightsAccepted:input.publicationRightsAccepted === true,
    modelTrainingAccepted:input.modelTrainingAccepted === true, publicationTermsVersion:String(input.publicationTermsVersion || ""),
    formatVersion:Number(artifact.formatVersion || 1),
    artifact:{ sha256:await digest(bytes), sizeBytes:bytes.byteLength, contentType:"application/json" },
  } });
  await transfer(reservation.upload, "PUT", bytes);
  return cloudData(`/api/v1/community/items/${encodeURIComponent(reservation.item.id)}/complete`, { method:"POST", body:{} });
}

export async function cloudStatus(refresh = false) {
  const signedIn = Boolean(await bearer());
  const account = refresh && signedIn ? await refreshAccount() : currentAccount();
  return {
    origin:cloudBase, account, accountSession:{ signedIn:signedIn && Boolean(await bearer()) },
    browserSignIn:{ pending:false }, state:"disconnected", cloudMcpEnabled:false,
    device:{ configured:false, enabled:false, connected:false, state:"disconnected" },
  };
}

export async function guestOffer() {
  const status = await guestStatus();
  // Usable now: what is left today (20 a day), within what is left in total (100).
  const left = status && Number.isFinite(status.remaining)
    ? Math.min(status.remaining, Number.isFinite(status.todayRemaining) ? status.todayRemaining : status.remaining) : null;
  if (left === null || left < 1) return {
    available:false, remaining:left, limit:status?.total, reason:left === 0 ? "guest_limit" : "no_model",
  };
  const catalog = await cloudJson("/api/v1/models", { guest:true, signal:AbortSignal.timeout(12000) });
  const model = catalog.models?.find(item => item.available === true && item.enabled !== false && !item.retiredAt);
  return { available:Boolean(model), model, remaining:left, limit:status.total };
}

export function canvasAI() {
  const executionSessionId = crypto.randomUUID(), executionSessionStartedAt = Date.now();
  let canvasId = crypto.randomUUID(), generation = 0, draftScope;
  return async (request, command) => {
    const signal = request.signal, guest = !(await bearer());
    const modelId = request.headers.get("x-penecho-connection")?.replace(/^hosted:/, "");
    if (navigator.onLine === false) return json({ error:"needs_network", message:"Connect to the internet to use Canvas AI." }, 503);
    if (guest && !(await guestHeaders())["x-penecho-guest"]) {
      return json({ error:"guest_token_required", message:"Sign in to use Canvas AI." }, 401);
    }
    if (!guest && !uuid.test(modelId || "")) return json({ error:"connection_required", message:"Choose a PenEcho model in Canvas AI settings." }, 409);
    const execution = { executionSessionId, executionSessionStartedAt, generation:++generation };
    const post = async (path, value, headers = {}) => {
      const body = JSON.stringify(value);
      return cloudFetch(path, { method:"POST", signal, guest, body, redirect:"error", headers:{
        "content-type":"application/json", ...headers, ...(guest ? await guestHeaders(body) : {}),
      } });
    };
    if (guest && !draftScope) {
      const result = await post("/api/v1/hosted/draft-scopes", { draftId:canvasId });
      if (!result.ok) return result;
      draftScope = (await result.json()).canvasId;
      if (!uuid.test(draftScope || "")) throw httpError(502, "bad_draft_scope", "Cloud could not open this Canvas AI session.");
    }
    const scope = guest ? draftScope : canvasId;
    const fence = await post(`/api/v1/hosted/canvases/${scope}/execution-fence`, execution);
    if (!fence.ok) return fence;
    if ((await fence.json()).stale || execution.generation !== generation) {
      return json({ error:"hosted_execution_session_stale", message:"A newer Canvas AI request replaced this request." }, 409);
    }
    return post("/api/v1/hosted/commands", { ...(modelId ? { modelId } : {}), canvasId:scope, command, ...execution }, {
      accept:request.headers.get("accept") || "application/json", "idempotency-key":crypto.randomUUID(),
    });
  };
}
