// A capability is one thing PenEcho can do, defined once: what it needs, what it gives back, who may use it.
// Pages, agents (MCP), the command line, plugins and other modules all call this one definition.
import { KernelError } from "./errors.mjs";
import { compileSchema } from "./schema.mjs";

const ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/, SCOPE = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;
const EFFECTS = new Set(["read", "write", "danger"]), DOORS = ["http", "mcp", "cli", "ui", "plugin"];

// "canvas:*" holds every canvas scope and "*" holds all of them.
export const holds = (scopes, wanted) => scopes.includes("*") || scopes.includes(wanted) || scopes.includes(`${wanted.split(":")[0]}:*`);

export function createCapabilities({ get, onCall = () => {}, now = () => performance.now() }) {
  const all = new Map();

  function define(definition, owner = "") {
    const { id, title, description = "", input, output, scopes = [], effect = "read", doors = [], timeoutMs = 60_000, run } = definition;
    if (!ID.test(id || "")) throw new TypeError(`Capability "${id}" needs an id like "canvas.draw".`);
    if (all.has(id)) throw new Error(`Capability "${id}" is already defined by ${all.get(id).owner || "another module"}.`);
    if (!title) throw new TypeError(`Capability "${id}" needs a title.`);
    if (!EFFECTS.has(effect)) throw new TypeError(`Capability "${id}": effect is read, write or danger.`);
    if (typeof run !== "function") throw new TypeError(`Capability "${id}" needs run().`);
    for (const scope of scopes) if (!SCOPE.test(scope)) throw new TypeError(`Capability "${id}": "${scope}" is not a scope like "canvas:write".`);
    for (const door of doors) if (!DOORS.includes(door)) throw new TypeError(`Capability "${id}": there is no door "${door}".`);
    if (effect !== "read" && doors.length && !scopes.length) throw new TypeError(`Capability "${id}" changes something, so it needs a scope.`);
    const made = Object.freeze({ id, title, description, input:input || { type:"object", properties:{} }, output, scopes, effect, doors, timeoutMs, run, owner, check:compileSchema(input, id) });
    all.set(id, made);
    // Takes it back: a plugin that is switched off can do nothing any more.
    return () => { if (all.get(id) === made) all.delete(id); };
  }

  function permitted(capability, caller, door) {
    if (door && !capability.doors.includes(door)) return false;
    return capability.scopes.every(scope => holds(caller?.scopes || [], scope));
  }

  async function call(id, input = {}, caller = null, { door = "", signal } = {}) {
    const capability = all.get(id);
    // A door that does not offer it, and one that does not exist, look the same from outside.
    if (!capability || (door && !capability.doors.includes(door))) throw new KernelError("unknown_capability", `There is no "${id}" here.`, { status:404 });
    if (!permitted(capability, caller, door)) {
      const missing = capability.scopes.filter(scope => !holds(caller?.scopes || [], scope));
      throw new KernelError("not_allowed", `"${capability.title}" needs the permission ${missing.join(", ")}.`, { status:caller ? 403 : 401, details:{ missing } });
    }
    const value = input === null || typeof input !== "object" ? input : structuredClone(input), wrong = capability.check(value);
    if (wrong) throw new KernelError("invalid_input", `${wrong.path} ${wrong.message}.`, { status:400, details:wrong });
    const started = now(), stop = new AbortController();
    const timer = capability.timeoutMs > 0 ? setTimeout(() => stop.abort(new KernelError("timeout", `"${capability.title}" took too long.`, { status:504 })), capability.timeoutMs) : null;
    const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    let error = null;
    try {
      const reason = () => combined.reason instanceof Error ? combined.reason : new KernelError("stopped", "The call was stopped.", { status:499 });
      if (combined.aborted) throw reason();
      let cancel;
      const aborted = new Promise((_, reject) => { cancel = () => reject(reason()); });
      combined.addEventListener("abort", cancel, { once:true });
      try {
        const nested = (next, body) => call(next, body, caller, { door, signal:combined });
        return await Promise.race([aborted, Promise.resolve(capability.run(value, { caller, door, signal:combined, get, call:nested }))]);
      } finally { combined.removeEventListener("abort", cancel); }
    } catch (caught) { error = caught; throw caught; }
    finally {
      if (timer) clearTimeout(timer);
      onCall({ id, door, caller:caller ? { kind:caller.kind, id:caller.id } : null, effect:capability.effect, ms:Math.round((now() - started) * 100) / 100, ok:!error, code:error ? error.code || "error" : "" });
    }
  }

  const about = ({ run, check, ...rest }) => rest;
  return {
    define, call,
    has:id => all.has(id),
    list({ door = "", caller = null, everything = false } = {}) { return [...all.values()].filter(one => everything || permitted(one, caller, door)).map(about); },
    mcpTools(caller) { return [...all.values()].filter(one => permitted(one, caller, "mcp")).map(one => ({ ...asMcpTool(one), capability:one.id })); },
  };
}

// A capability as an MCP tool. A dot is not allowed in every host's tool names.
export const toolName = id => `penecho_${id.replace(/[.-]/g, "_")}`;
export const asMcpTool = one => ({
  name:toolName(one.id), title:one.title, description:one.description || one.title, inputSchema:one.input,
  ...(one.output ? { outputSchema:one.output } : {}),
  annotations:{ title:one.title, readOnlyHint:one.effect === "read", destructiveHint:one.effect === "danger", openWorldHint:false },
});
