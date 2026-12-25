import { fs } from "../shared/fs.js";
import { blobBase64 } from "../shared/native.js";
import { bundle, canvasPath, canvasTitle, digest, emptyCanvas, httpError } from "./context.js";

const PICTURE = /^data:image\/png;base64,([a-z0-9+/=]+)$/i;
const EXTENSION = "penecho.lines";

export function localCanvases({ root, folder }) {
  const full = path => `${folder}/${canvasPath(path)}`;
  const picture = path => full(path).replace(/\.penecho\.json$/, ".png");
  const metadata = source => source.manifest.extensions?.[EXTENSION] || {};

  function writeLock(path, work) {
    const key = `penecho-mobile:${root}:${full(path)}`;
    return navigator.locks ? navigator.locks.request(key, work) : work();
  }

  async function read(path) {
    if (!(await fs.stat(root, full(path))).exists) {
      return { exists:false, source:null, sha:"", base:"", picture:picture(path).slice(folder.length + 1) };
    }
    const raw = await fs.read(root, full(path));
    const source = bundle(JSON.parse(raw));
    const { rev, behind } = metadata(source);
    const sha = await digest(raw);
    // Legacy files may predate revision tags. Their contents are still a save precondition.
    return { exists:true, source, base:rev || sha, sha, behind, picture:picture(path).slice(folder.length + 1) };
  }

  async function create(path) {
    return writeLock(path, async () => {
      if (!(await fs.stat(root, full(path))).exists) {
        await fs.write(root, full(path), JSON.stringify(emptyCanvas(canvasTitle(path))));
      }
    });
  }

  async function save(path, input) {
    return writeLock(path, async () => {
      const current = await read(path);
      if (!current.exists || input.base !== current.base || (input.sha && input.sha !== current.sha)) {
        throw httpError(409, "canvas_changed", "This Canvas changed in another window.");
      }
      const png = PICTURE.exec(input.png || "")?.[1];
      if (input.redraw) {
        if (png) await fs.write(root, picture(path), png, { as:"base64" });
        return { taken:Boolean(png), base:current.base, sha:current.sha };
      }
      const source = bundle(input.source);
      const base = crypto.randomUUID(), extensions = source.manifest.extensions ||= {};
      extensions[EXTENSION] = { ...metadata(source), rev:base, behind:!png };
      const serialized = JSON.stringify(source), sha = await digest(serialized);
      await fs.write(root, full(path), serialized);
      // The bundle is authoritative and atomic. Recreate a failed preview from it on the next open.
      if (png) {
        try { await fs.write(root, picture(path), png, { as:"base64" }); }
        catch {
          extensions[EXTENSION].behind = true;
          const recovered = JSON.stringify(source);
          await fs.write(root, full(path), recovered);
          return { picture:current.picture, base, sha:await digest(recovered), changed:[], widgets:[] };
        }
      }
      return { picture:current.picture, base, sha, changed:[], widgets:[] };
    });
  }

  async function copy(input) {
    const name = String(input.title || "Canvas").replace(/[\\/\u0000-\u001f]/g, " ").trim().slice(0, 72) || "Canvas";
    const source = `files/${name} ${crypto.randomUUID().slice(0, 8)}.penecho.json`;
    await create(source);
    if (input.source) {
      const current = await read(source);
      await save(source, { ...input, base:current.base });
    }
    return { source, title:name };
  }

  return {
    read, create, save, copy,
    async remove(path) {
      return writeLock(path, async () => {
        await fs.remove(root, full(path));
        if ((await fs.stat(root, picture(path))).exists) await fs.remove(root, picture(path));
      });
    },
    async rename(path, title) {
      return writeLock(path, async () => {
        const current = await read(path);
        if (!current.exists) throw httpError(404, "not_found", "The Canvas is no longer in this project.");
        title = String(title || "").trim().slice(0, 48);
        if (!title) throw httpError(400, "bad_canvas_name", "Enter a Canvas name.");
        current.source.name = title;
        (current.source.manifest.extensions ||= {})[EXTENSION] = { ...metadata(current.source), name:title, rev:current.base };
        const raw = JSON.stringify(current.source);
        await fs.write(root, full(path), raw);
        return { title, source:path, base:current.base, sha:await digest(raw) };
      });
    },
    async list() {
      const entries = await fs.walk(root, `${folder}/files`);
      return entries.filter(entry => entry.path.endsWith(".penecho.json")).map(entry => {
        const path = entry.path.slice(folder.length + 1);
        return { id:encodeURIComponent(path), name:canvasTitle(path), projectId:"uncategorized", updatedAt:entry.mtime, createdAt:entry.mtime };
      });
    },
    async putPDF(file) {
      const bytes = await file.arrayBuffer(), sha = await digest(bytes);
      const safe = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 100).replace(/\.pdf$/i, "") || "Document";
      const path = `${folder}/files/Attachments/${safe}-${sha.slice(0, 16)}.pdf`;
      if (!(await fs.stat(root, path)).exists) await fs.write(root, path, await blobBase64(file), { as:"base64" });
    },
  };
}
