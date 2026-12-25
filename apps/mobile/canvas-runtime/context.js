const relative = /^(?!\/)(?!.*[\\\u0000-\u001f])[^/]+(?:\/[^/]+)*$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function canvasPath(path) {
  if (typeof path === "string" && relative.test(path) && path.startsWith("files/")
    && path.endsWith(".penecho.json") && !path.split("/").some(part => part === "." || part === "..")) return path;
  throw httpError(400, "bad_canvas_path", "Choose a .penecho.json Canvas inside the project's files folder.");
}

export function canvasTitle(path) {
  return path.split("/").at(-1).replace(/\.penecho\.json$/, "");
}

export function shellURL(search) {
  const back = search.get("back");
  if (back?.startsWith("#/")) return "/index.html" + back;
  if (back?.startsWith("/index.html#/")) return back;
  return "/index.html#/";
}

export function readTarget(search) {
  const root = search.get("root"), folder = search.get("project"), cloudProject = search.get("cloudProject");
  const cloud = search.get("cloud"), path = search.get("path"), fresh = search.get("new");
  const line = (search.get("line") || "").trim(), panel = (search.get("panel") || "").trim();
  if (["local", "icloud"].includes(root) && folder && relative.test(folder) && !folder.includes("/")
    && ![".", ".."].includes(folder) && !cloudProject && !cloud && Boolean(path) !== Boolean(fresh)) {
    return { kind:"local", root, folder, path:canvasPath(path || fresh), create:Boolean(fresh), project:`${root}:${folder}`, line, panel };
  }
  if (cloudProject && !root && !folder && !cloud && !fresh && !/[\/\\\u0000-\u001f]/.test(cloudProject)
    && ![".", ".."].includes(cloudProject)) {
    return { kind:"project", key:cloudProject, path:canvasPath(path), project:`cloud:${cloudProject}`, line, panel };
  }
  if (cloud && uuid.test(cloud) && !root && !folder && !cloudProject && !path && !fresh) {
    return { kind:"library", id:cloud, path:cloud, project:"cloud:library", line:"", panel };
  }
  throw httpError(400, "bad_canvas_target", "Open a Canvas from an iPad or Cloud project, or from My Canvases.");
}

export function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers:{ "content-type":"application/json; charset=utf-8" } });
}

export async function digest(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function bundle(value) {
  if (value?.bundleVersion === 2 && value.formatVersion === 1 && value.mode === "snapshot"
    && value.manifest?.format === "penecho-raster-tiles" && value.manifest.formatVersion === 1
    && Array.isArray(value.assets)) return value;
  throw httpError(400, "bad_canvas", "PenEcho could not read this Canvas bundle.");
}

export function emptyCanvas(name) {
  const now = Date.now();
  return {
    version:2, bundleVersion:2, formatVersion:1, mode:"snapshot", id:crypto.randomUUID(),
    name, createdAt:now, updatedAt:now, assets:[],
    manifest:{ format:"penecho-raster-tiles", formatVersion:1, canvasSize:{ width:20000, height:20000 }, tileSize:512,
      textBoxes:[], animations:[], savedAt:new Date(now).toISOString() },
  };
}
