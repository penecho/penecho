// The plugins of this PenEcho: which there are, which are on, and what they add. Reading the small list of what is on is all that
// happens at start; a plugin's own process begins with the first thing it has to do (process.mjs).
import { readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { KernelError } from "../../packages/kernel/errors.mjs";
import { PERMISSIONS, isStrong } from "../../packages/plugin-sdk/permissions.mjs";
import { digestOf, place, readFiles, readManifest, unpack } from "./files.mjs";
import { pluginFetch } from "./network.mjs";
import { createPluginProcess } from "./process.mjs";
import { createStore, openState } from "./state.mjs";

const EVENT_MS = 60_000, CRASHES = 3, CRASH_MS = 10 * 60_000;
const no = (code, message, status = 400, details) => new KernelError(code, message, { status, details });
const within = (promise, ms, name) => { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(no("timeout", `${name} took too long.`, 504)), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer)); };

// folder: ~/.penecho/plugins. builtIn: the folder of those that come with PenEcho. The rest is how the host is joined to PenEcho:
// call() asks for a capability, define() adds one and gives back how to remove it, listen() hears an event, lend() brings Skills.
export async function createPluginHost({ folder, builtIn, call, define, listen, lend = () => {}, log = () => {}, changed = () => {}, idleMs, reach = pluginFetch }) {
  const installed = path.join(folder, "installed"), state = await openState(folder), store = createStore(folder), live = new Map();

  async function find(id) {
    for (const [home, own] of [[path.join(builtIn, id), true], [path.join(installed, id), false]]) {
      const linked = !own && state.of(id).linked;
      try { return { folder:linked || home, own, manifest:await readManifest(linked || home) }; }
      catch (error) { if (error.code !== "no_manifest") return { folder:linked || home, own, manifest:null, problem:error.message }; }
    }
    return null;
  }
  const missingFrom = (manifest, allowed) => manifest.permissions.filter(one => !allowed.includes(one));

  // What a plugin's process may ask PenEcho for. Each answer is held against the permissions the person agreed to.
  function answering(manifest) {
    const { id } = manifest;
    return async (message, signal) => {
      const { allowed, settings } = state.of(id);
      if (message.kind === "call") return call(String(message.capability), message.input ?? {}, { kind:"plugin", id, scopes:allowed.filter(one => one !== "network" && one !== "storage"), door:"plugin" }, { door:"plugin", signal });
      if (message.kind === "fetch") return reach({ manifest:{ ...manifest, permissions:allowed }, settings, signal }, message);
      if (message.kind === "store") {
        if (!allowed.includes("storage")) throw no("not_allowed", `${manifest.name} may not keep anything here.`, 403);
        return message.do === "set" ? store.set(id, String(message.key), message.value) : store.get(id, String(message.key));
      }
      throw no("unknown", "PenEcho does not know that question.");
    };
  }

  async function wire(id) {
    const { on, allowed, digest } = state.of(id), found = await find(id);
    if (!on) return;
    if (!found?.manifest) return troubled(id, found?.problem || "Its files are gone.");
    const { manifest, own } = found;
    if (missingFrom(manifest, allowed).length) return void await state.set(id, { on:false });     // a newer version asks for more: the person decides again
    if (!own && !state.of(id).linked && digestOf(await readFiles(found.folder)) !== digest) return troubled(id, "Its files were changed after you allowed it. Install it again.");
    const one = { manifest, undo:[], problem:"", crashes:[] };
    one.process = createPluginProcess({ manifest, folder:found.folder, settings:() => state.of(id).settings, answer:answering(manifest), idleMs, log:text => log({ type:"plugin", plugin:id, text }) });
    const guard = async work => {
      if (one.problem && one.crashes.length >= CRASHES) throw no("plugin_paused", `${manifest.name} stopped too often. Turn it off and on to try again.`, 503);
      try { const value = await work(); one.problem = ""; return value; }
      catch (error) {
        one.problem = String(error.message).slice(0, 300);
        if (error.code === "plugin_stopped") one.crashes = [...one.crashes.filter(at => Date.now() - at < CRASH_MS), Date.now()];
        log({ type:"plugin-error", plugin:id, code:error.code, error:one.problem });
        throw error;
      }
    };
    for (const item of manifest.contributes.capabilities) {
      const effect = item.effect || "read";
      one.undo.push(define({
        id:item.id, title:item.title, description:item.description, input:item.input, output:item.output, effect,
        // Whoever starts a plugin's work needs the permissions that work will use, so a plugin is no way around them.
        scopes:manifest.permissions.filter(name => name !== "storage" && name !== "network").concat(effect === "read" ? [] : ["plugins:use"]), doors:["ui", "cli", "mcp", "plugin", "http"],
        run:(input, { signal }) => guard(() => one.process.run(item.id, input, signal)),
      }));
    }
    for (const pattern of manifest.contributes.events) one.undo.push(listen(pattern, (payload, event) => guard(() => within(one.process.event(event.name, payload), EVENT_MS, manifest.name)).catch(() => {})));
    if (manifest.contributes.skills.length) {
      lend(id, await Promise.all(manifest.contributes.skills.map(async file => ({ id:path.basename(file, ".md"), text:await readFile(path.join(found.folder, file), "utf8") }))));
      one.undo.push(() => lend(id, []));
    }
    live.set(id, one);
  }
  const troubles = new Map(), troubled = (id, why) => { troubles.set(id, why); log({ type:"plugin-error", plugin:id, error:why }); };
  async function unwire(id) {
    const one = live.get(id);
    live.delete(id);
    troubles.delete(id);
    for (const undo of one?.undo || []) undo();
    await one?.process.stop();
  }
  // One change at a time for each plugin.
  const turns = new Map(), inTurn = (id, work) => { const next = (turns.get(id) || Promise.resolve()).catch(() => {}).then(work); turns.set(id, next); return next; };

  async function view(id) {
    const found = await find(id), kept = state.of(id);
    if (!found) return null;
    const { manifest } = found;
    if (!manifest) return { id, name:id, broken:true, problem:found.problem, builtIn:found.own, on:false };
    return {
      id, name:manifest.name, names:manifest.names, version:manifest.version, description:manifest.description, author:manifest.author, homepage:manifest.homepage, builtIn:found.own, on:live.has(id),
      permissions:manifest.permissions.map(one => ({ id:one, words:PERMISSIONS[one], strong:isStrong(one), allowed:kept.allowed.includes(one) })), hosts:manifest.hosts,
      // What was typed as a secret never goes back to a page.
      settings:Object.entries(manifest.settings).map(([key, one]) => ({ key, type:one.type, title:one.title, hint:one.hint || "", ...(one.type === "secret" ? { filled:Boolean(kept.settings[key]) } : { value:kept.settings[key] ?? (one.type === "yes-no" ? Boolean(one.default) : "") }) })),
      gives:{ capabilities:manifest.contributes.capabilities.map(({ id:name, title, effect = "read", button = "" }) => ({ id:name, title, effect, button })), events:manifest.contributes.events, skills:manifest.contributes.skills.length },
      running:Boolean(live.get(id)?.process.alive()), problem:troubles.get(id) || live.get(id)?.problem || "",
    };
  }
  async function must(id) {
    const found = await find(String(id));
    if (!found) throw no("no_plugin", "That plugin is not here.", 404);
    if (!found.manifest) throw no("broken_plugin", found.problem);
    return found;
  }

  const host = {
    async list() {
      const names = await Promise.all([builtIn, installed].map(home => readdir(home, { withFileTypes:true }).then(all => all.filter(one => one.isDirectory() && !one.name.includes(".")).map(one => one.name), () => [])));
      const ids = [...new Set([...names.flat(), ...state.ids().filter(id => state.of(id).linked)])];
      return (await Promise.all(ids.map(view))).filter(Boolean).sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name));
    },
    view,
    // allow: the permissions the person was shown and agreed to. A plugin that wants others stays off.
    switchOn:(id, allow = []) => inTurn(id, async () => {
      const { manifest } = await must(id), more = missingFrom(manifest, allow);
      if (more.length) throw no("needs_permission", `${manifest.name} asks for more than you allowed.`, 409, { permissions:more });
      await unwire(id);
      await state.set(id, { on:true, allowed:[...manifest.permissions] });
      await wire(id);
      changed();
      return view(id);
    }),
    switchOff:id => inTurn(id, async () => { await must(id); await unwire(id); await state.set(id, { on:false }); changed(); return view(id); }),
    fill:(id, values) => inTurn(id, async () => {
      const { manifest } = await must(id), settings = { ...state.of(id).settings };
      for (const [key, value] of Object.entries(values || {})) {
        const kind = manifest.settings[key]?.type;
        if (!kind) throw no("no_setting", `${manifest.name} has no "${key}".`);
        if (kind === "yes-no" ? typeof value !== "boolean" : typeof value !== "string" || value.length > 2000) throw no("wrong_setting", `"${manifest.settings[key].title}" cannot be that.`);
        if (kind === "address" && value) { let url; try { url = new URL(value); } catch { /* Said below. */ } if (!url || !/^https?:$/.test(url.protocol) || url.username) throw no("wrong_setting", `"${manifest.settings[key].title}" must be a web address that starts with https://.`); }
        settings[key] = value;
      }
      await state.set(id, { settings });
      if (live.has(id)) { await unwire(id); await wire(id); }
      return view(id);
    }),
    // From a file made with `penecho plugin pack`, or straight from the folder somebody is working in (linked: used where it is).
    async add({ text = "", from = "", expected = "" }) {
      let manifest, files, digest;
      if (from && !path.isAbsolute(from)) throw no("bad_folder", "Give the whole path of the folder.");
      if (from) manifest = await readManifest(from);
      else ({ manifest, files, digest } = unpack(text));
      const { id } = manifest;
      if (expected && expected !== digest) throw no("changed_file", "That file is not the one the market describes. Nothing was installed.", 409);
      if ((await readManifest(path.join(builtIn, id)).catch(() => null))) throw no("taken", `"${id}" is a plugin that comes with PenEcho.`, 409);
      return inTurn(id, async () => {
        const was = state.of(id);
        await unwire(id);
        if (files) await place(files, path.join(installed, id));
        await state.set(id, { ...was, digest:digest || "", linked:from || "" });
        await wire(id);
        changed();
        return view(id);
      });
    },
    remove:id => inTurn(id, async () => {
      if ((await must(id)).own) throw no("built_in", "This one comes with PenEcho. Turn it off instead.", 409);
      await unwire(id);
      await rm(path.join(installed, path.basename(id)), { recursive:true, force:true });
      await store.drop(id);
      await state.drop(id);
      changed();
      return { removed:id };
    }),
    async stop() { await Promise.all([...live.keys()].map(unwire)); },
  };
  for (const id of state.ids()) if (state.of(id).on) await wire(id).catch(error => troubled(id, error.message));
  return host;
}
