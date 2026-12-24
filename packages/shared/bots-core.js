// Shared verbatim by Lines, the computer and Cloud.
const BotsCore = (() => {
  const LIMITS = {
    free:{ local:3, sync:3, cloud:1 },
    plus:{ local:Infinity, sync:3, cloud:10 }
  };
  const CONFIRM = Object.freeze(["merge","push","delete","spend","publish"]);
  const active = p => !p.missing && !p.archived && !p.quickLines && !p.readOnly;
  const eligible = p => active(p) && !p.myCanvases;

  function defaultsFor(projects) {
    const profile = (id,name,kind,projectId = "") => ({
      id, name, scope:{ kind,projectId }, agent:"", origin:"computer", isDefault:true,
      createdAt:0, updated:0, startedAt:0, archivedAt:0, sync:false, pinned:false, note:"",
      notify:{ ready:true, needs:true, stopped:true, routine:true },
      askFirst:{ startTask:false }, summary:"", readSeq:0, dirty:""
    });
    return [
      ...projects.filter(eligible).map(p => profile("p-"+p.id,p.name,"project",p.id)),
      profile("canvases","My Canvases","canvases"),
      profile("penecho","PenEcho","all")
    ];
  }

  function projectsOf(bot, projects) {
    const scope = bot.scope;
    if (scope.kind === "canvases") return projects.filter(p => active(p) && p.myCanvases);
    return projects.filter(p => eligible(p) && (scope.kind === "all" ||
      (scope.kind === "project" && p.id === scope.projectId)));
  }

  function syncable(bot, projects) {
    const visible = projectsOf(bot,projects);
    const owner = visible[0]?.cloud?.owner;
    return !!owner && visible.every(p => p.cloud?.sync && p.cloud.owner === owner);
  }

  function counts(bots) {
    const result = { local:0, sync:0, cloud:0 };
    for (const bot of bots) {
      if (!(bot.startedAt > 0) || bot.archivedAt) continue;
      if (bot.origin === "cloud") result.cloud++;
      else result.local++;
      if (bot.sync) result.sync++;
    }
    return result;
  }

  function check(bots,plan,limit) {
    const used = counts(bots)[limit], max = LIMITS[plan === "plus" ? "plus" : "free"][limit];
    return { ok:used < max, limit, used, max };
  }
  const canStart = (bots,plan,origin) => check(bots,plan,origin === "cloud" ? "cloud" : "local");
  const canSync = bots => check(bots,"free","sync");

  // Break ties without relying on arrival order or the host's locale.
  const prefer = (a,b,key) => (a[key] || 0) === (b[key] || 0)
    ? (JSON.stringify(a) > JSON.stringify(b) ? a : b)
    : ((a[key] || 0) > (b[key] || 0) ? a : b);

  function mergeMessages(a = [], b = []) {
    const byId = new Map();
    for (const m of [...a,...b]) {
      const old = byId.get(m.id);
      byId.set(m.id,old ? prefer(old,m,"rev") : m);
    }
    return [...byId.values()].sort((x,y) => x.at-y.at || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  }

  function mergeProfile(a = {}, b = {}) {
    const x = a.startedAt || 0, y = b.startedAt || 0;
    return { ...prefer(a,b,"updated"), startedAt:x && y ? Math.min(x,y) : x || y,
      readSeq:Math.max(a.readSeq || 0,b.readSeq || 0) };
  }
  return { LIMITS, defaultsFor, counts, canStart, canSync, mergeMessages, mergeProfile, projectsOf, syncable, CONFIRM };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BotsCore;
