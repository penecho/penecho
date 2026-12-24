// Tries a plugin without PenEcho: its manifest is checked, and its functions run here with answers the test gives.
//
//   const plugin = await loadPlugin(new URL("..", import.meta.url), { answers:{ "tasks.list":() => ({ tasks:[] }) } });
//   assert.deepEqual(await plugin.run("hello.say", { name:"Ada" }), { text:"Hello Ada" });
import { readFile } from "node:fs/promises";
import { isPlugin } from "./index.mjs";
import { MANIFEST, checkManifest } from "./manifest.mjs";
import { findKit } from "./sandbox.mjs";

let found = false;

export async function loadPlugin(folder, { answers = {}, settings = {}, fetch } = {}) {
  const base = new URL(String(folder).endsWith("/") ? folder : `${folder}/`, "file:"), { manifest, problems } = checkManifest(JSON.parse(await readFile(new URL(MANIFEST, base), "utf8")));
  if (!manifest) throw new Error(problems.join("\n"));
  if (!found) { findKit(); found = true; }
  const plugin = manifest.main ? (await import(new URL(manifest.main, base))).default : null, kept = new Map(), calls = [], logged = [];
  if (manifest.main && !isPlugin(plugin)) throw new Error("The main file must have a default export made with definePlugin().");
  const context = {
    settings, signal:new AbortController().signal,
    async call(id, input = {}) { calls.push({ id, input }); if (!answers[id]) throw Object.assign(new Error(`The test gives no answer for "${id}".`), { code:"unknown_capability" }); return answers[id](input); },
    async fetch(url, init = {}) { calls.push({ fetch:url, ...init }); if (!fetch) throw new Error("The test gives no fetch."); return fetch(url, init); },
    store:{ get:async key => kept.get(key), set:async (key, value) => { kept.set(key, value); } },
    log:(...words) => { logged.push(words.join(" ")); },
  };
  return { manifest, calls, logged, run:(id, input = {}) => plugin.capabilities[id](input, context), event:(name, payload) => plugin.on[name]?.(payload, context) };
}
