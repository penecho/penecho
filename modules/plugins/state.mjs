// What the person decided about each plugin: on or off, what it may do, and what they filled in. One small private file.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive:true, mode:0o700 });
  const next = `${file}.${process.pid}.tmp`;
  await writeFile(next, JSON.stringify(value, null, 2), { mode:0o600 });
  await rename(next, file);
}
export async function readJson(file, otherwise) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return otherwise; throw error; }
}

export async function openState(folder) {
  const file = path.join(folder, "plugins.json"), kept = (await readJson(file, null))?.plugins || {};
  let writing = Promise.resolve();
  const save = () => (writing = writing.catch(() => {}).then(() => writeJson(file, { version:1, plugins:kept })));
  return {
    of:id => Object.hasOwn(kept, id) ? kept[id] : { on:false, allowed:[], settings:{} },
    ids:() => Object.keys(kept),
    set(id, change) { kept[id] = { ...this.of(id), ...change }; return save(); },
    drop(id) { delete kept[id]; return save(); },
  };
}

// The few values a plugin keeps for itself. Read when it first asks; 256 KB at most.
const MOST = 256 * 1024;
export function createStore(folder) {
  const open = new Map(), fileOf = id => path.join(folder, "data", `${id}.json`);
  const load = id => { if (!open.has(id)) open.set(id, readJson(fileOf(id), {}).then(value => ({ value, writing:Promise.resolve() }))); return open.get(id); };
  return {
    async get(id, key) { const { value } = await load(id); return Object.hasOwn(value, key) ? value[key] : undefined; },
    async set(id, key, next) {
      const one = await load(id), value = { ...one.value };
      if (key.length > 100) throw new Error("That name is too long.");
      if (next === undefined || next === null) delete value[key]; else value[key] = next;
      if (Buffer.byteLength(JSON.stringify(value)) > MOST) throw new Error("A plugin can keep at most 256 KB.");
      one.value = value;
      await (one.writing = one.writing.catch(() => {}).then(() => writeJson(fileOf(id), one.value)));
    },
    async drop(id) { open.delete(id); await rm(fileOf(id), { force:true }); },
  };
}
