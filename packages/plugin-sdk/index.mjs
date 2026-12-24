// A plugin's main file:
//
//   import { definePlugin } from "@penecho/plugin-sdk";
//   export default definePlugin({
//     capabilities:{ "hello.say":async ({ name }, { call }) => ({ text:`Hello ${name}` }) },
//     on:{ "task.finished":async (task, { settings, fetch }) => { … } },
//   });
//
// ctx: call(id, input) asks PenEcho, fetch(url) reaches a host the manifest names, settings are what the person filled in,
// store.get/set keep a little on this computer, signal ends the work when it takes too long, log writes to PenEcho's log.
export { PERMISSIONS } from "./permissions.mjs";
export { MANIFEST, checkManifest } from "./manifest.mjs";

const PLUGIN = Symbol.for("penecho.plugin");
export function definePlugin({ capabilities = {}, on = {}, start, stop } = {}) {
  for (const [kind, table] of [["capabilities", capabilities], ["on", on]]) for (const [name, run] of Object.entries(table)) if (typeof run !== "function") throw new TypeError(`${kind}["${name}"] is not a function.`);
  return Object.freeze({ [PLUGIN]:1, capabilities, on, start, stop });
}
export const isPlugin = value => value?.[PLUGIN] === 1;
