import { fs } from "../shared/fs.js";
import { digest, httpError, json } from "./context.js";

const ROOT = "local", DIRECTORY = ".penecho-mobile/canvas";

async function read(path, fallback) {
  if (!(await fs.stat(ROOT, path)).exists) return fallback;
  return JSON.parse(await fs.read(ROOT, path));
}

async function write(path, value) {
  return fs.write(ROOT, path, JSON.stringify(value));
}

function locked(name, work) {
  return navigator.locks ? navigator.locks.request(`penecho-mobile:${name}`, work) : work();
}

export async function notes(request, url, id) {
  const directory = `${DIRECTORY}/notes`;
  const view = record => ({ ...record.entry, version:record.version, storage:{ server:true, cloud:"signed-out" } });
  if (request.method === "GET" && !id) {
    const entries = (await fs.stat(ROOT, directory)).exists ? await fs.list(ROOT, directory) : [];
    const records = await Promise.all(entries.filter(entry => /^[a-f0-9]{64}\.json$/.test(entry.name)).map(entry => read(entry.path, null)));
    const notes = records.filter(Boolean).map(view);
    return json(url.searchParams.has("limit") ? window.PENECHO_NOTE_CARD.libraryPage(notes, Object.fromEntries(url.searchParams)) : { notes });
  }
  if (!id) return json({ error:"method_not_allowed" }, 405);
  const path = `${directory}/${await digest(id)}.json`;
  if (request.method === "GET") {
    const record = await read(path, null);
    return record ? json({ note:view(record) }) : json({ error:"Note not found." }, 404);
  }
  if (request.method !== "PUT") return json({ error:"method_not_allowed" }, 405);
  const { entry:input, expectedVersion } = await request.json();
  if (input?.id !== id || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw httpError(400, "bad_note", "A note and its expected version are required.");
  }
  const entry = window.PENECHO_NOTE_CARD.libraryEntry(input);
  return locked(path, async () => {
    const previous = await read(path, null);
    if (previous && JSON.stringify(previous.entry) === JSON.stringify(entry)) return json({ note:view(previous) });
    const version = previous?.version || 0;
    if (version !== expectedVersion) throw httpError(409, "note_version_conflict", "This note changed in another window. Reload Notes & Cards before retrying.");
    if (previous) await write(`${directory}/history/${await digest(id)}/${version}.json`, previous);
    const record = { entry, version:version + 1 };
    await write(path, record);
    return json({ note:view(record) });
  });
}

export async function favorites(request, id, action) {
  const path = `${DIRECTORY}/favorites.json`;
  const method = request.method;
  if (method === "GET") {
    const favorites = await read(path, []);
    if (!id) return json({ favorites });
    const favorite = favorites.find(item => item.artifactSha256 === id);
    return favorite ? json({ favorite }) : json({ error:"Favorite not found." }, 404);
  }
  return locked(path, async () => {
    const favorites = await read(path, []);
    if (method === "PUT" && !id) {
      const input = await request.json(), name = String(input.name || "").trim().slice(0, 160);
      if (!name || input.artifact?.format !== "penecho-widget") throw httpError(400, "bad_favorite", "A name and Widget artifact are required.");
      const hash = await digest(JSON.stringify(input.artifact));
      const matches = item => item.artifactSha256 === hash || (input.sourceWidgetId && item.sourceWidgetId === input.sourceWidgetId);
      const previous = favorites.find(matches);
      const favorite = { ...previous, name, artifactSha256:hash, artifact:input.artifact, thumbnail:String(input.thumbnail || ""),
        id:previous?.id || crypto.randomUUID(), createdAt:previous?.createdAt || Date.now(),
        sourceWidgetId:input.sourceWidgetId || previous?.sourceWidgetId || null,
        sourceItemId:input.sourceItemId || previous?.sourceItemId || null,
        cloudId:input.cloudId || previous?.cloudId || null };
      await write(path, [...favorites.filter(item => !matches(item)), favorite]);
      return json({ favorite }, previous ? 200 : 201);
    }
    if (method === "DELETE" && id && !action) {
      const remaining = favorites.filter(item => item.artifactSha256 !== id);
      if (remaining.length !== favorites.length) await write(path, remaining);
      return json({ removed:remaining.length !== favorites.length });
    }
    if (method === "PATCH" && action === "cloud") {
      const favorite = favorites.find(item => item.artifactSha256 === id);
      if (!favorite) return json({ error:"Favorite not found." }, 404);
      favorite.cloudId ||= (await request.json()).cloudId;
      await write(path, favorites);
      return json({ favorite });
    }
    return json({ error:"method_not_allowed" }, 405);
  });
}
