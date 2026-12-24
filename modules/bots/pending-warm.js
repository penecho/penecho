"use strict";
// Reads projects in the background for the Bots' list of what waits for you (pending.js), which itself only looks at states in memory:
// projects not read yet, and projects that changed since they were read. A Bot is told when there is something new to list.
const WARM_CONCURRENCY = 4;
const WARM_QUEUE_MAX = 64;
const WARM_NOTIFY_COALESCE_MS = 50;

function createWarmer({ service, tell }) {
  // At most WARM_CONCURRENCY in-flight and WARM_QUEUE_MAX queued.
  // Idle cost: 0 timers, 0 listeners, and one short mark for each project read. It runs only when a Bot's list is asked for.
  const warmInFlight = new Map(); // projectId -> { project, bots: Set<string> }
  const warmQueue = new Map();    // projectId -> { project, bots: Set<string> }
  const pendingNotifyBots = new Set();
  const seen = new Map();         // projectId -> service.changeMark at its last read
  let notifyTimer = null;
  let notifyScheduledMicrotask = false;
  let closed = false;

  const stateOf = projectId => service?.states?.get?.(projectId)?.state || null;
  const markOf = project => service?.changeMark?.(project) ?? "";

  function flushWarmNotifications() {
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
    notifyScheduledMicrotask = false;
    if (closed || !pendingNotifyBots.size) {
      pendingNotifyBots.clear();
      return;
    }
    const bots = [...pendingNotifyBots];
    pendingNotifyBots.clear();
    for (let i = 0; i < bots.length; i++) {
      tell(bots[i]);
    }
  }

  function scheduleWarmNotification(bots) {
    if (closed) return;
    for (const botId of bots) pendingNotifyBots.add(botId);
    if (!pendingNotifyBots.size) return;
    if (warmInFlight.size === 0 && warmQueue.size === 0) {
      if (notifyTimer) {
        clearTimeout(notifyTimer);
        notifyTimer = null;
      }
      if (!notifyScheduledMicrotask) {
        notifyScheduledMicrotask = true;
        queueMicrotask(() => {
          if (warmInFlight.size === 0 && warmQueue.size === 0) {
            flushWarmNotifications();
          } else {
            notifyScheduledMicrotask = false;
          }
        });
      }
      return;
    }
    if (!notifyTimer) {
      notifyTimer = setTimeout(flushWarmNotifications, WARM_NOTIFY_COALESCE_MS);
      notifyTimer.unref?.();
    }
  }

  function pumpWarmQueue() {
    if (closed) {
      warmQueue.clear();
      return;
    }
    while (warmInFlight.size < WARM_CONCURRENCY && warmQueue.size > 0) {
      const nextEntry = warmQueue.entries().next().value;
      if (!nextEntry) break;
      const [projectId, job] = nextEntry;
      warmQueue.delete(projectId);
      startWarm(projectId, job);
    }
  }

  function startWarm(projectId, job) {
    warmInFlight.set(projectId, job);
    const known = stateOf(projectId), mark = markOf(job.project);
    seen.set(projectId, mark);
    let p;
    try {
      // A look that only brings a known state up to date does not count as somebody opening the project.
      p = Promise.resolve(known ? service.cachedStateAsync(job.project, { want: "summary" }) : service.cachedStateAsync(job.project));
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      () => {
        warmInFlight.delete(projectId);
        pumpWarmQueue();
        if (!known || known !== stateOf(projectId) || mark !== markOf(job.project)) scheduleWarmNotification(job.bots);
      },
      () => {
        seen.delete(projectId); // Tried again at the next look.
        warmInFlight.delete(projectId);
        pumpWarmQueue();
        if (warmInFlight.size === 0 && warmQueue.size === 0 && pendingNotifyBots.size > 0) {
          scheduleWarmNotification([]);
        }
      }
    );
  }

  function warmProject(bot, project) {
    if (closed || typeof service?.cachedStateAsync !== "function") return;
    const projectId = project?.id;
    if (!projectId) return;
    const botId = bot?.id;
    const inFlight = warmInFlight.get(projectId);
    if (inFlight) {
      if (botId) inFlight.bots.add(botId);
      return;
    }
    const queued = warmQueue.get(projectId);
    if (queued) {
      if (botId) queued.bots.add(botId);
      return;
    }
    const bots = new Set();
    if (botId) bots.add(botId);
    if (warmInFlight.size < WARM_CONCURRENCY) {
      startWarm(projectId, { project, bots });
      return;
    }
    if (warmQueue.size < WARM_QUEUE_MAX) {
      warmQueue.set(projectId, { project, bots });
    }
  }

  // A state in memory is made again only when somebody reads the project. With no page open on it nobody does, and a question an agent
  // asked meanwhile would not be listed.
  function refreshChanged(bot, projects) {
    if (closed || typeof service?.changeMark !== "function") return;
    for (const project of projects) {
      if (stateOf(project.id) && seen.get(project.id) !== markOf(project)) warmProject(bot, project);
    }
  }

  function close() {
    closed = true;
    warmQueue.clear();
    pendingNotifyBots.clear();
    seen.clear();
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
  }

  return { warmProject, refreshChanged, close };
}

module.exports = { createWarmer };
