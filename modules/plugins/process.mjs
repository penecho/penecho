// One plugin's own process. It starts when there is something to do and ends a minute after the last of it, so a plugin that is
// on but idle costs nothing.
import { fork } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KernelError } from "../../packages/kernel/errors.mjs";

const KIT = fileURLToPath(new URL("../../packages/plugin-sdk/", import.meta.url)), IDLE_MS = 60_000, START_MS = 15_000;
// The desktop app is one archive, which a process that may only read its own files cannot open: these lie next to it (forge.config.js).
const unpacked = file => file.replace(/([\\/])app\.asar(?=[\\/])/, "$1app.asar.unpacked");
const no = (code, message, status = 500) => new KernelError(code, message, { status });

export function createPluginProcess({ manifest, folder, settings, answer, log = () => {}, idleMs = IDLE_MS, memoryMb = 192 }) {
  let live = null, seq = 0;

  async function open() {
    // Real paths: Node's permissions do not follow the links in the way there (/tmp on a Mac).
    const [kit, home] = await Promise.all([realpath(unpacked(KIT)), realpath(unpacked(folder))]);
    const child = fork(path.join(kit, "runner.mjs"), [], {
      env:process.versions.electron ? { ELECTRON_RUN_AS_NODE:"1" } : {}, cwd:home, windowsHide:true, serialization:"json", stdio:["ignore", "pipe", "pipe", "ipc"],
      execArgv:["--permission", `--allow-fs-read=${path.join(kit, "*")}`, `--allow-fs-read=${path.join(home, "*")}`, `--max-old-space-size=${memoryMb}`, "--no-warnings"],
    });
    const one = { child, waiting:new Map(), stops:new Set(), idle:null, ended:false, words:"" };
    const heard = chunk => { one.words = `${one.words}${chunk}`.slice(-2000); };
    child.stdout.setEncoding("utf8").on("data", heard);
    child.stderr.setEncoding("utf8").on("data", heard);
    const over = why => {
      if (one.ended) return;
      one.ended = true;
      clearTimeout(one.idle);
      if (live?.one === one || !live?.one) live = null;
      for (const stop of one.stops) stop.abort();
      for (const { reject } of one.waiting.values()) reject(no("plugin_stopped", why));
      one.waiting.clear();
      if (one.words.trim()) log(one.words.trim());
    };
    child.once("error", error => over(`${manifest.name} could not start: ${error.message}`));
    child.once("exit", (code, signal) => over(`${manifest.name} stopped unexpectedly (${signal || `code ${code}`}).`));
    child.on("message", message => void hear(one, message));
    child.unref();
    child.channel?.unref?.();
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => { child.kill("SIGKILL"); reject(no("plugin_slow", `${manifest.name} did not start in time.`)); }, START_MS);
      one.ready = () => send(one, { kind:"load", main:path.join(home, manifest.main), folder:home, settings:settings(), capabilities:manifest.contributes.capabilities.map(item => item.id), events:manifest.contributes.events })
        .then(() => { clearTimeout(late); resolve(one); }, error => { clearTimeout(late); child.kill(); reject(error); });
      child.once("exit", () => { clearTimeout(late); reject(no("plugin_stopped", `${manifest.name} stopped while starting.${one.words.trim() ? ` ${one.words.trim().slice(0, 300)}` : ""}`)); });
    });
  }

  async function hear(one, message) {
    if (message?.kind === "ready") return one.ready();
    if (message?.kind === "log") return log(String(message.text).slice(0, 2000));
    if (message?.kind === "done") {
      const waiting = one.waiting.get(message.id);
      one.waiting.delete(message.id);
      if (!waiting) return;
      if (message.error) waiting.reject(no(/^[a-z_]{2,60}$/.test(message.error.code) ? message.error.code : "plugin_error", String(message.error.message).slice(0, 2000), 502)); else waiting.resolve(message.value);
      return;
    }
    // It asks for something. The host decides; a wrong or unknown question gets an error, never silence.
    const stop = new AbortController();
    one.stops.add(stop);
    let reply;
    try { reply = { kind:"answer", id:message?.id, value:(await answer(message, stop.signal)) ?? null }; }
    catch (error) { reply = { kind:"answer", id:message?.id, error:{ message:String(error?.message || error).slice(0, 1000), code:String(error?.code || "failed") } }; }
    finally { one.stops.delete(stop); }
    if (!one.ended) one.child.send(reply, () => {});
  }

  function send(one, message, signal) {
    return new Promise((resolve, reject) => {
      const id = ++seq, abort = () => one.child.send({ kind:"abort", id }, () => {});
      const done = take => value => { signal?.removeEventListener("abort", abort); rest(one); take(value); };
      one.waiting.set(id, { resolve:done(resolve), reject:done(reject) });
      clearTimeout(one.idle);
      signal?.addEventListener("abort", abort, { once:true });
      one.child.send({ ...message, id }, error => { if (error) { const waiting = one.waiting.get(id); one.waiting.delete(id); waiting?.reject(no("plugin_stopped", `${manifest.name} is not running.`)); } });
    });
  }
  function rest(one) {
    clearTimeout(one.idle);
    if (one.waiting.size || one.ended) return;
    one.idle = setTimeout(() => { if (!one.waiting.size) void end(one); }, idleMs);
    one.idle.unref();
  }
  function end(one) {
    if (one.ended) return Promise.resolve();
    if (live?.one === one) live = null;
    return new Promise(resolve => {
      const hard = setTimeout(() => one.child.kill("SIGKILL"), 2000);
      one.child.once("exit", () => { clearTimeout(hard); resolve(); });
      one.child.send({ kind:"stop" }, error => { if (error) one.child.kill(); });
    });
  }
  const running = async () => {
    live ||= { opening:open().then(one => { if (live) live.one = one; return one; }, error => { live = null; throw error; }) };
    return live.opening;
  };

  return {
    run:async (capability, input, signal) => send(await running(), { kind:"run", capability, input }, signal),
    event:async (name, payload) => send(await running(), { kind:"event", name, payload }),
    alive:() => Boolean(live),
    async stop() { const was = live; live = null; if (was) { const one = await was.opening.catch(() => null); if (one) await end(one); } },
  };
}
