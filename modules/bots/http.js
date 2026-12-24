"use strict";
const path = require("node:path");
const crypto = require("node:crypto");
const Core = require("../../packages/shared/bots-core.js");
const { createBotStore } = require("./store.js");
const { createBotSync } = require("./sync.js");
const { createBotWatcher,publish } = require("./watcher.js");
const { createBotPending } = require("./pending.js");
const { createBotMonitors } = require("./monitors.js");

function canvasTools(service) {
  const list = project => service.stateOf(project).pictures.filter(p => p.source)
    .map(p => ({ id:p.source,title:p.title }));
  function open(project,args) {
    const item = list(project).find(p => p.id === (args.canvasId || args.id));
    if (!item) throw Error("Choose a Canvas in this project.");
    return item;
  }
  async function ask(project,args,action) {
    const text = args.prompt || args.text || "";
    const source = action === "Draw" && !args.id && !args.canvasId ?
      (await service.createCanvas(project,{ title:args.title })).source : open(project,args).id;
    return service.request(project,{ canvas:source,text:action+" on this Canvas. "+text });
  }
  return { list,open,draw:(p,args) => ask(p,args,"Draw"),explain:(p,args) => ask(p,args,"Explain") };
}

function preflightStatus(error) {
  const code = error?.code;
  if (code === "BOT_LIMIT" || code === "BOT_NO_AGENT" || code === "BOT_TOOLS_UNAVAILABLE" || code === "BOT_REQUEST_CONFLICT") {
    return 409;
  }
  if (code === "BOT_OWNER_MISMATCH") {
    return 403;
  }
  if (code === "BOT_ATTACHMENT_UNSUPPORTED" || code === "BOT_BAD_ATTACHMENT" || code === "BOT_ATTACHMENT_INVALID" || code === "BOT_SCOPE") {
    return 400;
  }
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
    return error.status;
  }
  return 0;
}

function createBots({ service,directory,cloudShare,send,readJson,createBotEngine,canvas,penechoSource,openFolders,log,monitorOptions }) {
  const raw = createBotStore({ directory });
  // The engine and watcher share this entry point, including for offline writes.
  const store = { ...raw,append(id,message) {
    sync.bindHistory(store.get(id),true);
    return raw.append(id,message);
  } };
  const projects = () => service.store.projects;
  store.importAssistant(path.join(directory,"assistant"),projects());
  const plan = () => /^(plus|pro)$/i.test(cloudShare?.accountView()?.plan) ? "plus" : "free";
  const deps = { directory,service,store,cloudShare,orchestrator:service.orchestrator,schedules:service.schedules,presets:service.presets,
    canvas:canvas || canvasTools(service),
    // Look up the PenEcho source lazily: createBots runs before the proxy finishes listening and activating.
    get penechoSource() { return penechoSource || service.agents?.launch?.("penecho")?.source; } };
  let enginePending, engineInstance = null, closed = false;
  function getEngine() {
    if (!enginePending) {
      enginePending = (createBotEngine ? Promise.resolve(createBotEngine(deps)) :
        import("./engine.mjs").then(m => m.createBotEngine(deps))).then(instance => {
        engineInstance = instance;
        if (closed) {
          try { instance?.close?.(); } catch {}
        }
        return instance;
      });
    }
    return enginePending;
  }
  const publishedKeys = new Set();
  const emit = (id,m) => {
    if (m?.id) {
      const key = `${id}\0${m.id}\0${m.rev ?? 0}`;
      if (publishedKeys.has(key)) return;
      publishedKeys.add(key);
      if (publishedKeys.size > 256) {
        const oldest = publishedKeys.values().next().value;
        publishedKeys.delete(oldest);
      }
    }
    publish(service,store,id,m);
  };
  const sync = createBotSync({ directory,store,cloudShare,projects,plan,publish:emit,presets:service.presets,
    engine:{ send:async (...args) => (await getEngine()).send(...args),
      confirm:async (...args) => (await getEngine()).confirm(...args) } });
  for (const bot of store.list(projects())) if (bot.startedAt) sync.bindHistory(bot);
  const monitors = createBotMonitors({ ...monitorOptions,directory,service,store,push:sync.push,notify:m => service.notifyPerson(m),openFolders });
  service.botMonitors = monitors;
  deps.monitors = monitors;
  service.botWatcher = createBotWatcher({ service,store,plan,push:sync.push,notify:m => service.notifyPerson(m),onNotice:info => monitors.onNotice(info) });
  const pending = createBotPending({ directory,service,store,push:sync.push });
  service.botPending = pending;
  function view(bot) {
    const last = store.messages(bot.id,{ limit:1 })[0];
    let model = { label:bot.agent || "Auto",slow:false };
    try {
      const { label,slow } = require("./model.js").pickModel(bot,deps);
      model = { label,slow };
    } catch { /* A missing agent must not hide the chat history. */ }
    return { ...bot,syncAt:sync.syncAt(bot),model,last:last ? { text:last.text,at:last.at } : null,online:true,unread:store.unread(bot.id) };
  }
  function limits(bots,tier) {
    const counts = Core.counts(bots);
    const row = kind => ({ used:counts[kind],max:Core.LIMITS[tier][kind] });
    return { plan:tier,local:row("local"),sync:row("sync") };
  }
  function check(bots,tier,starting,syncing) {
    const result = starting && !Core.canStart(bots,tier,"computer").ok ? Core.canStart(bots,tier,"computer") :
      syncing && Core.canSync(bots);
    if (result && !result.ok) {
      const { limit,used,max } = result;
      return { code:"BOT_LIMIT",limit,used,max,plan:tier };
    }
  }
  async function route(req,res,url,parts) {
    const method = req.method;
    const [,id,action] = parts;
    const reply = data => send(res,200,data);
    const bad = () => send(res,400,{ code:"BOT_SCOPE",error:"Check the bot settings and message." });
    const body = ["POST","PATCH"].includes(method) ? await readJson(req,action === "messages" ? 28*1024*1024 : 128*1024) || {} : {};
    const bots = store.list(projects()), tier = plan();
    if (parts.length === 1 && method === "GET") return reply({ bots:bots.map(view),limits:limits(bots,tier) });
    if (typeof body !== "object" || Array.isArray(body)) return bad();
    if (body.scope?.kind === "project" && !Core.projectsOf(body,projects()).length) return bad();
    if (["name","agent","note"].some(k => k in body && typeof body[k] !== "string")) return bad();
    if (parts.length === 1 && method === "POST") {
      if (!body.name?.trim()) return bad();
      return reply({ bot:view(store.create(body)) });
    }
    const bot = bots.find(b => b.id === id);
    if (bot && action === "files" && parts.length === 4 && method === "GET") {
      const item = store.readAttachment?.(id,parts[3]);
      if (!item) return send(res,404,{ code:"BOT_NOT_FOUND",error:"Attachment not found." });
      const headers = {
        "Content-Type":item.image ? item.mime : "application/octet-stream",
        "X-Content-Type-Options":"nosniff",
        "Cache-Control":"private, max-age=31536000, immutable",
      };
      if (!item.image) headers["Content-Disposition"] = "attachment";
      res.writeHead(200,headers);
      res.end(item.buffer);
      return;
    }
    if (!bot || parts.length > 3) return send(res,404,{ code:"BOT_NOT_FOUND",error:"Bot not found." });
    function changed(next) {
      if (next.sync || bot.sync) sync.push(id);
      return reply({ bot:view(next) });
    }
    if (!action && method === "DELETE") {
      monitors.stopAllForBot(id);
      return changed(store.archive(id));
    }
    if (action === "restore" && method === "POST") {
      const starting = bot.archivedAt && bot.startedAt;
      const error = check(bots,tier,starting,starting && bot.sync);
      return error ? send(res,409,error) : changed(store.restore(id));
    }
    if (!action && method === "PATCH") {
      const patch = {};
      for (const key of ["name","scope","agent","note","notify","askFirst","sync","pinned"]) if (Object.hasOwn(body,key)) patch[key] = body[key];
      if (["sync","pinned"].some(k => k in patch && typeof patch[k] !== "boolean")) return bad();
      if ((patch.scope || patch.sync) && !sync.canMove(bot,{ ...bot,...patch })) {
        return send(res,409,{ code:"BOT_HISTORY_ACCOUNT",error:"This chat belongs to another Cloud account. Create a new bot for that account." });
      }
      if (patch.sync && !bot.sync) patch.updated = Math.max(Date.now(),bot.updated+1);
      if (patch.sync || (bot.sync && patch.scope && patch.sync !== false)) {
        const error = check(bots,tier,false,!bot.sync);
        if (error) return send(res,409,error);
        if (!Core.syncable({ ...bot,...patch },projects())) return bad();
      }
      const next = store.update(id,patch);
      if (next.sync !== bot.sync) sync.changedSync(next);
      return changed(next);
    }
    if (action === "messages" && method === "GET") {
      const limit = Math.min(500,Math.max(1,Number(url.searchParams.get("limit")) || 50));
      const after = url.searchParams.get("after");
      const rows = sync.messages(id,{ after:after == null ? undefined : Number(after),limit:limit+1 });
      return reply({ messages:after == null ? rows.slice(-limit) : rows.slice(0,limit),more:rows.length > limit });
    }
    if (action === "pending" && method === "GET") {
      return reply(pending.list(bot));
    }
    if (action === "watches" && method === "GET") {
      return reply({ watches:monitors.list(bot) });
    }
    if (method !== "POST" || bot.archivedAt) return bad();
    if (action === "watches") {
      const op = body.do, watchId = typeof body.watchId === "string" ? body.watchId.trim() : "";
      if (!["off","on","report"].includes(op) || !watchId) {
        return send(res,400,{ code:"BOT_INVALID_ARGS",error:"Choose do (off, on, or report) and watchId." });
      }
      try {
        if (op === "report") {
          const { watch,message } = await monitors.reportNow(bot,watchId);
          if (bot.sync) sync.push(id);
          return reply({ ok:true,watch,message });
        }
        const { watch,card } = await monitors.setPaused(bot,watchId,op === "off");
        if (bot.sync) sync.push(id);
        return reply({ ok:true,watch,card });
      } catch (e) {
        const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 ? e.status : 0;
        if (status) return send(res,status,{ code:e.code || "BOT_ERROR",error:e.message });
        throw e;
      }
    }
    if (action === "pending") {
      try {
        return reply(await pending.resolve(bot,body));
      } catch (e) {
        const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 ? e.status : 0;
        if (status) {
          return send(res,status,{
            code:e.code || "BOT_ERROR",
            error:e.message,
            ...(Array.isArray(e.items) ? { items:e.items } : {}),
            ...(typeof e.partial === "boolean" ? { partial:e.partial } : {}),
            ...(Array.isArray(e.dismissed) ? { dismissed:e.dismissed } : {}),
          });
        }
        throw e;
      }
    }
    if (action === "read") {
      if (body.seq != null && !Number.isSafeInteger(body.seq)) return bad();
      const next = store.markRead(id,body.seq);
      const last = store.messages(id,{ limit:1 })[0];
      if (last) publish(service,store,id,last);
      return changed(next);
    }
    if (!["stop","confirm","messages"].includes(action)) return bad();
    const engine = await getEngine();
    if (action === "stop") {
      if (body.requestId != null && typeof body.requestId !== "string") return bad();
      const stopped = Boolean(body.requestId ? await engine.stop(id,body.requestId) : await engine.stop(id));
      return reply({ ok:true,stopped });
    }
    if (action === "confirm") {
      if (typeof body.yes !== "boolean" || !body.confirmId) return bad();
      const result = await engine.confirm(id,body.confirmId,body.yes);
      if (result?.message) emit(id,result.message);
      if (bot.sync) sync.push(id);
      return reply(result || { ok:true });
    }
    const files = body.attachments ?? [];
    if (!Array.isArray(files) || files.length > 20 || files.some(f =>
      typeof f?.name !== "string" || !f.name.trim() || /[\\/:\x00-\x1f]/.test(f.name) || Buffer.byteLength(f.name)>210 ||
      typeof f.data !== "string" || Buffer.from(f.data,"base64").toString("base64") !== f.data
    ) || files.reduce((n,f)=>n+Buffer.byteLength(f.data,"base64"),0)>20*1024*1024) return bad();
    if (typeof body.text !== "string" || body.text.length>128*1024 || (!body.text.trim() && !files.length) || body.id != null && typeof body.id !== "string") return bad();
    const fresh = store.get(id);
    const error = check(store.list(projects()),plan(),!fresh.startedAt,!fresh.startedAt && fresh.sync);
    if (error) return send(res,409,error);
    try { require("./model.js").pickModel(fresh,deps); }
    catch (e) {
      if (e.code !== "BOT_NO_AGENT") throw e;
      return send(res,409,{ code:e.code,error:e.message });
    }
    if (res.destroyed) return;
    const requestId = body.id || crypto.randomUUID();
    const stop = new AbortController();
    res.on("close",() => { if (!res.writableEnded) stop.abort(); });
    let streamOpen = false, failed = false;
    function openStream() {
      if (streamOpen || res.destroyed) return;
      streamOpen = true;
      res.writeHead(200,{ "Content-Type":"text/event-stream","Cache-Control":"no-cache, no-transform" });
      res.flushHeaders();
    }
    function onEvent(type,data) {
      openStream();
      const payload = data && typeof data === "object" ? { ...data,requestId:data.requestId || requestId } : { requestId };
      if (type === "error") failed = true;
      if (type === "message" && payload.message) emit(id,payload.message);
      if (!res.destroyed) res.write("event: "+type+"\ndata: "+JSON.stringify(payload)+"\n\n");
    }
    // Another bot may have taken the last slot during attachment admission.
    function beforeStart() {
      const current = store.get(id);
      if (current.startedAt) return;
      const limit = check(store.list(projects()),plan(),true,current.sync);
      if (limit) throw Object.assign(Error("Bot limit reached."),limit);
    }
    try {
      const result = await engine.send(id,{ id:requestId,text:body.text,attachments:files,from:"computer" },{ onEvent,signal:stop.signal,beforeStart });
      if (!streamOpen && !res.destroyed) {
        if (result?.message) onEvent("message",{ message:result.message });
        onEvent("done",{ messageId:result?.message?.id });
      }
    } catch (e) {
      const preStatus = !streamOpen ? preflightStatus(e) : 0;
      if (preStatus && !res.destroyed) {
        if (e.code === "BOT_LIMIT") {
          send(res,409,{ code:"BOT_LIMIT",limit:e.limit,used:e.used,max:e.max,plan:e.plan });
        } else {
          send(res,preStatus,{ code:e.code || "BOT_ERROR",error:e.message,requestId });
        }
        return;
      }
      if (!stop.signal.aborted) {
        try { log?.({ type:"bot-error",bot:id,code:e.code || "BOT_ERROR",message:String(e.message || e).slice(0,300) }); }
        catch { /* Logging must not hide the stream response. */ }
      }
      if (!failed && !res.destroyed) {
        onEvent("error",{ message:e.message,code:e.code || (stop.signal.aborted ? "ABORTED" : "BOT_ERROR") });
      }
    } finally {
      if (streamOpen && !res.writableEnded) res.end();
      if (store.get(id).sync) sync.push(id);
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    pending.close();
    sync.close?.();
    try { monitors.close?.(); } catch {}
    if (engineInstance) {
      try { engineInstance.close?.(); } catch {}
    } else if (enginePending) {
      enginePending.then(e => { try { e?.close?.(); } catch {} }).catch(() => {});
    }
    try { raw.close?.(); } catch {}
  }
  return { route,retry:sync.retry,store,pending,monitors,close };
}
module.exports = { createBots };
