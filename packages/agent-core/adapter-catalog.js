"use strict";

// Host-supplied code only. Plugins and project files cannot install launchers.
// Version 1 creates a *description* of a command. The host owns process creation,
// environment filtering, permissions, cancellation, accounting and recovery.
function createAdapterCatalog(manifests, { overrides = {} } = {}) {
  const adapters = Object.create(null), loaded = new Map(), errors = new Map();
  const ids = new Set();
  for (const { id, version, load } of manifests) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]*$/.test(id) || Object.hasOwn(Object.prototype,id) || typeof load !== "function") throw new TypeError("Invalid agent adapter manifest.");
    if (version !== 1) throw new Error(`Unsupported agent adapter version for "${id}": ${version}.`);
    if (ids.has(id)) throw new Error(`Duplicate agent adapter "${id}".`);
    ids.add(id);
    if (Object.hasOwn(overrides, id)) {
      adapters[id] = overrides[id];
      continue;
    }
    Object.defineProperty(adapters, id, { enumerable:true, get() {
      if (loaded.has(id)) return loaded.get(id);
      if (errors.has(id)) return null;
      try {
        const adapter = load();
        if (typeof adapter?.name !== "string" || !adapter.name.trim() || typeof adapter.resolve !== "function" ||
            (!adapter.appCounts && typeof adapter.command !== "function")) throw new TypeError(`Incomplete agent adapter "${id}".`);
        for (const name of ["choose","review","answer","reset","modelInfo","normalizeTransport","transportInfo","configuredModel","configuredEffort","knownEfforts","chooseEffort"]) {
          if (adapter[name] != null && typeof adapter[name] !== "function") throw new TypeError(`Invalid ${id}.${name} hook.`);
        }
        loaded.set(id, adapter);
        return adapter;
      } catch (error) {
        // One failed integration is unavailable until reset. Discovery of the
        // rest must keep working, without retrying the failure on every read.
        errors.set(id, error);
        return null;
      }
    } });
  }
  // Keep the existing in-process test and embedder overrides separate from
  // versioned registrations. An override takes the same slot in discovery.
  for (const [id, adapter] of Object.entries(overrides)) if (!ids.has(id)) adapters[id] = adapter;
  return {
    adapters:Object.freeze(adapters),
    failure:id => errors.get(id),
    reset() {
      errors.clear();
      for (const [id, adapter] of loaded) {
        try { adapter.reset?.(); } catch (error) { errors.set(id, error); }
      }
      loaded.clear();
    },
  };
}

module.exports = { createAdapterCatalog };
