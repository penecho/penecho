// Recurring work, in one place and on one timer. docs/architecture/performance.md asks every loop for its owner, what it
// costs when nothing happens and when it stops; here a job without those answers does not start.
export function createJobs({ log = console, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const jobs = new Map();
  let timer = null, closed = false;

  function plan() {
    if (timer) clearTimer(timer);
    timer = null;
    if (closed) return;
    let next = Infinity;
    for (const job of jobs.values()) if (!job.running && !job.paused) next = Math.min(next, job.due);
    if (next === Infinity) return;
    timer = setTimer(tick, Math.max(0, Math.min(next - now(), 2 ** 31 - 1)));
    timer?.unref?.();
  }

  function tick() {
    timer = null;
    const at = now();
    for (const job of jobs.values()) if (!job.running && !job.paused && job.due <= at) run(job);
    plan();
  }

  // One round at a time. A job that fails waits longer each time, up to 16 rounds.
  function run(job) {
    job.running = (async () => {
      const started = now();
      try { await job.run({ signal:job.stop.signal }); job.failures = 0; }
      catch (error) { job.failures++; log.error?.({ job:job.id, owner:job.owner, failures:job.failures, error }, "job failed"); }
      job.runs++;
      job.lastMs = now() - started;
      job.due = now() + job.everyMs * (job.failures ? Math.min(16, 2 ** job.failures) : 1);
      job.running = null;
      if (jobs.get(job.id) === job) plan();
    })();
    return job.running;
  }

  return {
    every({ id, owner = "", everyMs, idleCost, stops, soon = false, run:work }) {
      if (!id || !(everyMs >= 50) || typeof work !== "function") throw new TypeError(`Job "${id}" needs an id, everyMs of 50 or more, and run().`);
      if (!idleCost || !stops) throw new TypeError(`Job "${id}" says what it costs when idle ("idleCost") and what ends it ("stops").`);
      if (jobs.has(id)) throw new Error(`Job "${id}" is already running.`);
      const job = { id, owner, everyMs, idleCost, stops, run:work, due:now() + (soon ? 0 : everyMs), runs:0, failures:0, lastMs:0, running:null, paused:false, stop:new AbortController() };
      jobs.set(id, job);
      plan();
      return {
        now() { return job.running || run(job); },
        pause() { job.paused = true; plan(); },
        resume() { job.paused = false; plan(); },
        stop() { jobs.delete(id); job.stop.abort(); plan(); return job.running || Promise.resolve(); },
      };
    },
    async clear(owner) { const ending = []; for (const job of [...jobs.values()]) if (owner === undefined || job.owner === owner) { jobs.delete(job.id); job.stop.abort(); if (job.running) ending.push(job.running); } plan(); await Promise.allSettled(ending); },
    async close() { closed = true; await this.clear(); },
    list() { return [...jobs.values()].map(({ id, owner, everyMs, idleCost, stops, runs, failures, lastMs, paused }) => ({ id, owner, everyMs, idleCost, stops, runs, failures, lastMs, paused })); },
  };
}

// Go through many things without holding the event loop: after budgetMs of work, others get their turn.
export async function inSlices(items, work, { budgetMs = 8, signal } = {}) {
  let until = performance.now() + budgetMs, index = 0;
  for (const item of items) {
    if (signal?.aborted) throw signal.reason;
    await work(item, index++);
    if (performance.now() >= until) { await new Promise(done => typeof setImmediate === "function" ? setImmediate(done) : setTimeout(done)); until = performance.now() + budgetMs; }
  }
}
