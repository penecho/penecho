// The micro-kernel. It knows nothing about canvases, projects or money: it starts modules in the order they need each
// other, hands out their services, and carries events, capabilities, routes and jobs. Everything else is a module or a plugin.
import { createCapabilities } from "./capabilities.mjs";
import { createEvents } from "./events.mjs";
import { createJobs } from "./jobs.mjs";
import { createRouter } from "./router.mjs";
import { KernelError } from "./errors.mjs";

const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const FIELDS = new Set(["id", "title", "needs", "uses", "provides", "lazy", "optional", "events", "on", "capabilities", "routes", "jobs", "setup"]);

export function defineModule(definition) {
  if (!ID.test(definition?.id || "")) throw new TypeError(`A module needs an id like "canvas"; got "${definition?.id}".`);
  for (const key of Object.keys(definition)) if (!FIELDS.has(key)) throw new TypeError(`Module "${definition.id}": "${key}" is not a module field.`);
  const lists = {};
  for (const field of ["needs", "uses", "provides"]) {
    const list = definition[field] ?? [];
    if (!Array.isArray(list) || list.some(name => typeof name !== "string" || !name.trim())) throw new TypeError(`Module "${definition.id}" needs a list of service names in ${field}.`);
    lists[field] = Object.freeze([...list]);
  }
  return Object.freeze({ events:{}, on:{}, capabilities:[], routes:[], jobs:[], lazy:false, optional:false, ...definition, ...lists });
}

export function createKernel({ name = "penecho", version = "0.0.0", config = {}, log = console, strict = false, onCall } = {}) {
  const modules = new Map(), providers = new Map(), order = [], calls = new Set(onCall ? [onCall] : []);
  const events = createEvents({ log, strict }), router = createRouter(), jobs = createJobs({ log });
  const capabilities = createCapabilities({ get, onCall:report => { for (const listen of calls) { try { listen(report); } catch (error) { log.error?.({ error }, "call listener failed"); } } } });
  let state = "new", startMs = 0;

  function use(...definitions) {
    if (state !== "new") throw new Error("Modules are listed before the kernel starts.");
    for (const raw of definitions.flat()) {
      const definition = defineModule(raw), id = definition.id;
      if (modules.has(id)) throw new Error(`Module "${id}" is listed twice.`);
      for (const service of definition.provides) {
        if (providers.has(service)) throw new Error(`Service "${service}" is provided by both "${providers.get(service)}" and "${id}".`);
        providers.set(service, id);
      }
      // A module receives only the dependencies in its manifest, including
      // handlers registered after startup. The host keeps unrestricted get().
      const allowed = new Set([...definition.needs, ...definition.uses].map(name => need(name).service));
      const resolve = async service => {
        if (!allowed.has(service)) throw new KernelError("undeclared_dependency", `Module "${id}" did not declare "${service}" in needs or uses.`, { status:500 });
        return get(service);
      };
      const capability = one => {
        if (typeof one.run !== "function") throw new TypeError(`Capability "${one.id}" needs run().`);
        return capabilities.define({ ...one, run:(input, context) => one.run(input, { ...context, get:resolve }) }, id);
      };
      const route = one => {
        if (typeof one.handle !== "function") throw new TypeError(`Route "${one.path}" needs handle().`);
        return router.add({ ...one, owner:id, handle:context => one.handle({ ...context, get:resolve }) });
      };
      modules.set(id, { definition, resolve, capability, route, state:"listed", services:{}, stop:null, starting:null, ms:0, error:null });
      for (const [event, about] of Object.entries(definition.events)) events.define(event, { ...about, owner:id });
      for (const one of definition.capabilities) capability(one);
      for (const one of definition.routes) route(one);
      for (const [pattern, handler] of Object.entries(definition.on)) events.on(pattern, (payload, event) => handler(payload, { event, get:resolve, call }), { owner:id });
    }
    return kernel;
  }

  const need = raw => raw.endsWith("?") ? { service:raw.slice(0, -1), optional:true } : { service:raw, optional:false };

  // Missing providers and circles are found before anything starts, and said by name.
  function check() {
    const mark = new Map();
    const visit = (id, trail) => {
      if (mark.get(id) === "done") return;
      if (mark.get(id) === "open") throw new Error(`Modules need each other in a circle: ${[...trail.slice(trail.indexOf(id)), id].join(" → ")}.`);
      mark.set(id, "open");
      const { needs, uses } = modules.get(id).definition;
      for (const raw of needs) {
        const { service, optional } = need(raw), provider = providers.get(service);
        if (!provider) { if (optional) continue; throw new Error(`Module "${id}" needs "${service}", and no module provides it.`); }
        visit(provider, [...trail, id]);
      }
      for (const raw of uses) { const { service, optional } = need(raw); if (!providers.has(service) && !optional) throw new Error(`Module "${id}" uses "${service}", and no module provides it.`); }
      mark.set(id, "done");
    };
    for (const id of modules.keys()) visit(id, []);
  }

  function boot(id) {
    const record = modules.get(id);
    return record.starting ||= (async () => {
      const { definition } = record, services = {};
      for (const raw of definition.needs) { const { service, optional } = need(raw); if (providers.has(service)) services[service] = await (optional ? get(service).catch(() => undefined) : get(service)); }
      const started = performance.now(), log_ = log.child ? log.child({ module:id }) : log;
      record.state = "starting";
      try {
        const made = await definition.setup?.({
          id, services:Object.freeze(services), get:record.resolve, call, config:config[id] ?? {}, log:log_,
          emit:(event, payload, options) => {
            if (!definition.events[event]) throw new Error(`Module "${id}" may only emit its own events, and "${event}" is not one of them.`);
            return events.emit(event, payload, { source:id, ...options });
          },
          on:(pattern, handler) => events.on(pattern, handler, { owner:id }),
          capability:record.capability,
          route:record.route,
          job:one => jobs.every({ ...one, id:`${id}.${one.id}`, owner:id }),
        }) || {};
        record.services = made.services || {};
        record.stop = made.stop || null;
        for (const service of definition.provides) if (!(service in record.services)) throw new Error(`Module "${id}" says it provides "${service}" but setup() did not return it.`);
        for (const job of definition.jobs) jobs.every({ ...job, id:`${id}.${job.id}`, owner:id, run:context => job.run({ ...context, get:record.resolve, call }) });
        record.state = "started";
        order.push(id);
      } catch (error) {
        record.state = "failed";
        record.error = error;
        await jobs.clear(id);
        throw error;
      } finally { record.ms = Math.round((performance.now() - started) * 10) / 10; }
    })();
  }

  async function get(service) {
    const id = providers.get(service);
    if (!id) throw new KernelError("unknown_service", `No module provides "${service}".`, { status:500 });
    if (state === "stopped") throw new KernelError("stopped", "PenEcho is shutting down.", { status:503 });
    try { await boot(id); }
    catch (error) { throw new KernelError("module_unavailable", `This part of PenEcho could not start (${id}).`, { status:503, cause:error }); }
    return modules.get(id).services[service];
  }

  const call = (id, input, caller, options) => capabilities.call(id, input, caller, options);

  async function start() {
    if (state !== "new") return report();
    check();
    state = "started";
    const from = performance.now();
    const results = await Promise.allSettled([...modules].filter(([, record]) => !record.definition.lazy).map(async ([id, record]) => {
      try { await boot(id); } catch (error) { if (!record.definition.optional) throw error; log.error?.({ module:id, error }, "optional module did not start"); }
    }));
    startMs = Math.round((performance.now() - from) * 10) / 10;
    const failed = results.find(result => result.status === "rejected");
    if (failed) { await stop(); throw failed.reason; }
    return report();
  }

  async function stop() {
    if (state === "stopped") return;
    state = "stopping";
    await jobs.close();
    for (const id of [...order].reverse()) {
      const record = modules.get(id);
      try { await record.stop?.(); } catch (error) { log.error?.({ module:id, error }, "module did not stop cleanly"); }
      events.clear(id);
      record.state = "stopped";
    }
    state = "stopped";
  }

  const report = () => ({ name, version, state, startMs, modules:[...modules.values()].map(({ definition:{ id, title = id, needs, uses, provides, lazy }, state:at, ms, error }) => ({ id, title, state:at, ms, lazy, needs, uses, provides, ...(error ? { error:String(error.message || error) } : {}) })) });

  const kernel = {
    name, version, config, log, use, start, stop, get, call, events, capabilities, router, jobs,
    // The service if its module already runs, without starting it.
    peek:service => modules.get(providers.get(service))?.services[service],
    onCall(listen) { calls.add(listen); return () => calls.delete(listen); },
    describe:() => ({ ...report(), events:events.list(), capabilities:capabilities.list({ everything:true }), routes:router.list(), jobs:jobs.list() }),
  };
  return kernel;
}
