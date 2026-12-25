// The process a plugin lives in. It gets no environment and no other way out than these messages; the host answers every
// call(), fetch() and store with the permissions the person gave.
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { isPlugin } from "./index.mjs";
import { closeOff } from "./sandbox.mjs";

const post = process.send.bind(process), end = process.exit.bind(process);
const waiting = new Map(), running = new Map();
let plugin = null, seq = 0, settings = {};
const say = message => { try { post(message); } catch { end(0); } };
const ask = (kind, body) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); say({ kind, id, ...body }); });

const contextOf = signal => ({
  signal, settings,
  call:(capability, input = {}) => ask("call", { capability, input }),
  async fetch(url, { method = "GET", headers = {}, body } = {}) {
    const answer = await ask("fetch", { url:String(url), method, headers:{ ...headers }, body:body === undefined ? undefined : String(body) });
    return { ok:answer.status >= 200 && answer.status < 300, status:answer.status, headers:answer.headers, text:async () => answer.text, json:async () => JSON.parse(answer.text) };
  },
  store:{ get:key => ask("store", { do:"get", key:String(key) }), set:(key, value) => ask("store", { do:"set", key:String(key), value }) },
  log:(...words) => say({ kind:"log", text:words.map(one => typeof one === "string" ? one : JSON.stringify(one)).join(" ").slice(0, 2000) }),
});
const listener = name => plugin.on[name] || plugin.on[`${name.split(".")[0]}.*`];

async function work(message, signal) {
  if (message.kind === "run") return plugin.capabilities[message.capability](message.input, contextOf(signal));
  if (message.kind === "event") return listener(message.name)?.(message.payload, contextOf(signal));
  settings = message.settings;
  closeOff(dirname(message.main).startsWith(message.folder) ? message.folder : dirname(message.main));
  const made = (await import(pathToFileURL(message.main).href)).default;
  if (!isPlugin(made)) throw new Error("The main file must have a default export made with definePlugin().");
  plugin = made;
  const missing = [...message.capabilities.filter(name => !plugin.capabilities[name]), ...message.events.filter(name => name.endsWith(".*") ? !Object.keys(plugin.on).some(one => one.startsWith(name.slice(0, -1))) : !listener(name))];
  if (missing.length) throw new Error(`The main file does not answer ${missing.join(", ")}.`);
  await plugin.start?.(contextOf(signal));
}

process.on("message", async message => {
  if (message.kind === "answer") {
    const one = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) one?.reject(Object.assign(new Error(message.error.message), { code:message.error.code })); else one?.resolve(message.value);
    return;
  }
  if (message.kind === "abort") return running.get(message.id)?.abort(new Error("Stopped."));
  if (message.kind === "stop") { try { await plugin?.stop?.(); } catch { /* It is ending either way. */ } return end(0); }
  const stop = new AbortController();
  running.set(message.id, stop);
  try { say({ kind:"done", id:message.id, value:(await work(message, stop.signal)) ?? null }); }
  catch (error) { say({ kind:"done", id:message.id, error:{ message:String(error?.message || error).slice(0, 2000), code:String(error?.code || "plugin_error").slice(0, 60) } }); }
  finally { running.delete(message.id); }
});
process.on("disconnect", () => end(0));
say({ kind:"ready" });
