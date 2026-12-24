// Work that need not finish now goes through events, so modules never call into each other for it.
// emit() returns at once. Every subscriber has its own ordered queue: a slow or broken one delays nobody else.
import { compileSchema } from "./schema.mjs";

const NAME = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/;

export function createEvents({ log = console, strict = false, keep = 500, queueLimit = 10_000, now = Date.now } = {}) {
  const kinds = new Map(), subscribers = new Set(), kept = [], transports = new Set();
  let seq = 0, idle = [];

  function define(name, { version = 1, schema, visibility = "internal", description = "", owner = "" } = {}) {
    if (!NAME.test(name)) throw new TypeError(`Event "${name}" needs a name like "task.finished".`);
    if (kinds.has(name)) throw new Error(`Event "${name}" is already defined by ${kinds.get(name).owner || "another module"}.`);
    kinds.set(name, { name, version, schema, visibility, description, owner, check:compileSchema(schema, name) });
  }

  const matcher = pattern => pattern === "*" ? () => true
    : pattern.endsWith(".*") ? name => name.startsWith(pattern.slice(0, -1))
    : name => name === pattern;

  function on(pattern, handler, { owner = "" } = {}) {
    if (typeof handler !== "function") throw new TypeError(`The subscriber of "${pattern}" is not a function.`);
    const subscriber = { pattern, matches:matcher(pattern), handler, owner, queue:[], running:false, dropped:0 };
    subscribers.add(subscriber);
    return () => { subscribers.delete(subscriber); subscriber.queue.length = 0; };
  }

  const quiet = () => { for (const one of subscribers) if (one.running) return; const waiting = idle; idle = []; for (const done of waiting) done(); };

  async function drain(subscriber) {
    try {
      // Starts after the emitter's own code has gone on, and lets I/O in between events.
      await null;
      while (subscriber.queue.length) {
        const event = subscriber.queue.shift();
        try { await subscriber.handler(event.payload, event); }
        catch (error) { log.error?.({ event:event.name, owner:subscriber.owner, error }, "event subscriber failed"); }
      }
    } finally { subscriber.running = false; quiet(); }
  }

  function deliver(event) {
    for (const subscriber of subscribers) {
      if (!subscriber.matches(event.name)) continue;
      if (subscriber.queue.length >= queueLimit) {
        subscriber.queue.shift();
        if (subscriber.dropped++ === 0) log.warn?.({ event:event.name, owner:subscriber.owner }, "event subscriber is too slow; oldest events are dropped");
      }
      subscriber.queue.push(event);
      if (!subscriber.running) { subscriber.running = true; drain(subscriber); }
    }
  }

  function emit(name, payload = {}, { source = "", key = "" } = {}) {
    const kind = kinds.get(name);
    if (!kind) throw new Error(`Event "${name}" is not defined. The module that owns it lists it under "events".`);
    if (strict) { const wrong = kind.check(payload); if (wrong) throw new TypeError(`Event "${name}": ${wrong.path} ${wrong.message}.`); }
    const event = Object.freeze({ id:++seq, name, version:kind.version, at:now(), source:source || kind.owner, key, payload });
    kept.push(event);
    if (kept.length > keep) kept.splice(0, kept.length - keep);
    deliver(event);
    for (const send of transports) { try { send(event, kind); } catch (error) { log.error?.({ event:name, error }, "event transport failed"); } }
    return event.id;
  }

  return {
    define, on, emit,
    // Carry events to other processes (Redis, an outbox table, a browser stream). A transport hands foreign ones back through receive().
    forward(send) { transports.add(send); return () => transports.delete(send); },
    receive(event) { if (kinds.has(event?.name)) deliver(Object.freeze({ ...event, foreign:true })); },
    since(id, pattern = "*") { const matches = matcher(pattern); return kept.filter(event => event.id > id && matches(event.name)); },
    // Everything emitted so far has been handled: for tests and a clean stop.
    settled() { for (const one of subscribers) if (one.running) return new Promise(done => idle.push(done)); return Promise.resolve(); },
    list() { return [...kinds.values()].map(({ check, ...kind }) => kind); },
    subscribers() { return [...subscribers].map(({ pattern, owner, queue, dropped }) => ({ pattern, owner, waiting:queue.length, dropped })); },
    clear(owner) { for (const one of [...subscribers]) if (one.owner === owner) { subscribers.delete(one); one.queue.length = 0; } },
  };
}
