// Heavy computing off the main thread. The server answers pages from one thread; a job that computes for more than a few
// milliseconds belongs in here, so nobody's page waits for somebody else's statistics.
import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { KernelError } from "./errors.mjs";

// file exports functions by name; run("rank", input) calls one of them in a worker and returns what it returns.
export function createWorkerPool(file, { size = Math.max(1, Math.min(4, availableParallelism() - 2)), idleMs = 30_000, workerData } = {}) {
  const shell = `const { parentPort, workerData } = require("node:worker_threads");
const ready = import(workerData.file);
parentPort.on("message", async ({ id, name, input }) => {
  try { const made = await ready, work = made[name] || made.default?.[name]; if (typeof work !== "function") throw new Error("No worker function " + name); parentPort.postMessage({ id, result:await work(input, workerData.data) }); }
  catch (error) { parentPort.postMessage({ id, error:{ message:String(error?.message || error), code:error?.code, stack:error?.stack } }); }
});`;
  const workers = new Set(), queue = [];
  let seq = 0, closed = false;

  function add() {
    const worker = new Worker(shell, { eval:true, workerData:{ file:String(file), data:workerData } });
    const slot = { worker, job:null, idle:null };
    worker.unref();
    worker.on("message", ({ id, result, error }) => { const { job } = slot; if (job?.id !== id) return; slot.job = null; if (error) job.reject(Object.assign(new Error(error.message), { code:error.code, workerStack:error.stack })); else job.resolve(result); next(slot); });
    const gone = error => { workers.delete(slot); clearTimeout(slot.idle); if (slot.job) { slot.job.reject(new KernelError("worker_stopped", "A background computation stopped early.", { status:500, cause:error })); slot.job = null; } if (!closed && queue.length) next(add()); };
    worker.once("error", gone);
    worker.once("exit", code => { if (workers.has(slot)) gone(new Error(`exit ${code}`)); });
    workers.add(slot);
    return slot;
  }

  function next(slot) {
    clearTimeout(slot.idle);
    const job = queue.shift();
    if (!job) { slot.worker.unref(); slot.idle = setTimeout(() => { workers.delete(slot); slot.worker.terminate(); }, idleMs); slot.idle.unref(); return; }
    slot.job = job;
    slot.worker.ref();
    slot.worker.postMessage({ id:job.id, name:job.name, input:job.input }, job.transfer || []);
  }

  return {
    run(name, input, { transfer } = {}) {
      if (closed) return Promise.reject(new KernelError("stopped", "PenEcho is shutting down.", { status:503 }));
      return new Promise((resolve, reject) => {
        queue.push({ id:++seq, name, input, transfer, resolve, reject });
        const free = [...workers].find(slot => !slot.job);
        if (free) next(free); else if (workers.size < size) next(add());
      });
    },
    async close() { closed = true; for (const job of queue.splice(0)) job.reject(new KernelError("stopped", "PenEcho is shutting down.", { status:503 })); await Promise.all([...workers].map(slot => { clearTimeout(slot.idle); workers.delete(slot); return slot.worker.terminate(); })); },
    get size() { return workers.size; },
  };
}
