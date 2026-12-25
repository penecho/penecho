import { fs } from "../shared/fs.js";
import { digest, httpError, json } from "./context.js";

// Keep the last confirmed Cloud copy as a single replaceable file, scoped to
// the local-access session. The Canvas's existing draft store owns unsent edits.
export function cloudCopy(owner) {
  const filename = async (project, path) => `canvas/${owner}/${await digest(JSON.stringify([project, path]))}.json`;
  async function remember(project, path, info) {
    if (!owner || !info.exists || !info.source) return;
    await fs.write("cache", await filename(project, path), JSON.stringify(info)).catch(() => {});
  }
  async function open(project, path, haveSha, request) {
    try {
      const response = await request();
      if (response.ok) {
        await remember(project, path, await response.clone().json());
        return response;
      }
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (error.code !== "network" && ![408, 429, 500, 502, 503, 504].includes(error.status)) throw error;
    }
    const info = owner ? await fs.readJson("cache", await filename(project, path)) : null;
    if (info?.source) return json(haveSha && haveSha === info.sha ? { ...info, source:undefined, unchanged:true } : info);
    throw httpError(503, "canvas_not_cached", "Connect to PenEcho Cloud to open this Canvas. There is no saved copy on this iPad.");
  }
  return { open, remember };
}
