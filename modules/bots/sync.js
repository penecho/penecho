"use strict";
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../../packages/shared/bots-core.js");
const { writeAtomic } = require("../projects/store.js");

// Keep transport cursors and reply links separate from the shared profile and append-only log.
function createBotSync({ directory,store,cloudShare,projects,engine,publish,presets,plan = () => "free" }) {
  const file = directory && path.join(directory,"bots","sync-state.json");
  const state = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,"utf8")) : {};
  const save = () => { if (file) writeAtomic(file,JSON.stringify(state),{ mode:0o600 }); };
  const current = () => typeof projects === "function" ? projects() : projects;
  // Track in-flight cloud dispatches so long-running inference never stalls subsequent sync rounds
  // or duplicates mutations across reconnects.
  const inFlightCloud = new Map();
  const publishedCloudReplies = new Set();
  const PERMANENT_DELIVERY_ERRORS = new Set([
    "BOT_SCOPE",
    "BOT_BAD_ATTACHMENT",
    "BOT_ATTACHMENT_UNSUPPORTED",
    "BOT_REQUEST_CONFLICT",
    "BOT_OWNER_MISMATCH",
  ]);
  const TERMINAL_DELIVERY_STATUSES = new Set(["uncertain","cancelled","failed"]);
  let closed = false;

  function ownerOf(bot) {
    const owners = new Set(Core.projectsOf(bot,current()).map(p => p.cloud?.owner).filter(Boolean));
    if (owners.size > 1) return null;
    return owners.values().next().value || cloudShare?.botOwner?.();
  }
  function bindHistory(bot,writing = false) {
    const owner = ownerOf(bot);
    const s = state[bot.id];
    if (!s) {
      state[bot.id] = { owner,seq:0,ack:0,links:{} };
    } else if (s.owner === undefined && owner !== undefined) {
      s.owner = owner;
    } else if (writing && owner !== undefined && s.owner !== owner && s.owner !== null) {
      // A project was relinked outside PATCH. Mixed history must stay local.
      s.owner = null;
    } else return;
    save();
  }
  function canMove(bot,next) {
    if (!state[bot.id] && !bot.startedAt) return true;
    if (state[bot.id]?.owner === undefined) bindHistory(bot);
    const owner = state[bot.id].owner;
    return owner === undefined || (owner && owner === ownerOf(next));
  }
  const messages = (id,opts) => store.messages(id,opts).map(m => {
    const replyTo = (typeof m.replyTo === "string" && m.replyTo) || state[id]?.links[m.id];
    return typeof replyTo === "string" && replyTo ? { ...m,replyTo } : m;
  });
  function eligible(bot) {
    return bot.sync && !bot.archivedAt && Core.syncable(bot,current()) &&
      (state[bot.id]?.owner === undefined || state[bot.id].owner === ownerOf(bot)) &&
      (!cloudShare.botOwner || cloudShare.botOwner() === ownerOf(bot));
  }
  // The store updates profile.updated on every append. Keep the sync clock
  // with the durable transport state and expose it on both profile surfaces.
  const syncAt = bot => state[bot.id]?.syncAt ?? bot.syncAt ?? 0;
  function changedSync(bot) {
    if (!state[bot.id]) bindHistory(bot);
    state[bot.id].syncAt = Math.max(Date.now(),syncAt(bot)+1);
    save();
  }
  function profileOf(bot) {
    const { dirty,...profile } = bot;
    return { ...profile,syncAt:syncAt(bot) };
  }
  function belongsHere(s) {
    return cloudShare.botOwner ? s.owner === cloudShare.botOwner() :
      current().some(p => p.cloud?.owner === s.owner);
  }
  function findConfirm(id,confirmId) {
    if (typeof store.findConfirmMessage === "function") {
      return store.findConfirmMessage(id,confirmId);
    }
    return store.messages(id).find(m => m.card?.type === "confirm" && m.card.confirmId === confirmId);
  }
  async function relayDecisions(id,s,decisions) {
    if (!decisions.length && !s.decisionAcks?.length) return;
    const handled = new Set(s.handled || []);
    s.decisionAcks = [];
    for (const decision of decisions) {
      const { id:key,confirmId,yes } = decision;
      if (!key || !confirmId || typeof yes !== "boolean" || !eligible(store.get(id))) continue;
      s.decisionAcks.push(key);
      if (handled.has(key)) continue;
      // Persist before executing a potentially irreversible tool, even if the process exits mid-call.
      handled.add(key);
      s.handled = [...handled];
      save();
      const original = findConfirm(id,confirmId);
      const botOwner = ownerOf(store.get(id));
      let result;
      try {
        result = await (botOwner
          ? engine.confirm(id,confirmId,yes,{ owner:botOwner })
          : engine.confirm(id,confirmId,yes));
      }
      catch { /* Expired actions have no engine revision. Finish their card below. */ }
      const card = findConfirm(id,confirmId);
      if (card) {
        const done = !card.card.done || card.card.done === "sent" ? "failed" : card.card.done;
        // Cloud's interim "sent" revision can tie the engine's first revision.
        const revised = store.append(id,{ ...card,from:"computer",rev:Math.max(card.rev+1,(original?.rev ?? 0)+2),card:{ ...card.card,done } });
        publish?.(id,revised);
      }
      if (result?.message && result.message.id !== card?.id) {
        const sourceId = result.message.replyTo || result.message.requestId || card?.replyTo || card?.requestId || s.links[card?.id];
        if (sourceId) s.links[result.message.id] = sourceId;
        publish?.(id,result.message);
      }
      again = true;
    }
    save();
  }
  function dispatchCloudMessage(id,s,m) {
    const key = `${id}\0${m.id}`;
    const existingDelivery = s.deliveries?.[m.id];
    if (closed || inFlightCloud.has(key) || (existingDelivery && TERMINAL_DELIVERY_STATUSES.has(existingDelivery.status))) {
      return false;
    }
    const controller = new AbortController();
    const publishedIds = new Set();
    const linkAndPublish = msg => {
      if (!msg?.id || msg.role === "user") return false;
      const pubKey = `${id}\0${msg.id}\0${msg.rev ?? 0}`;
      const isNew = !publishedIds.has(msg.id) && !publishedCloudReplies.has(pubKey);
      const preferredLink = (typeof msg.replyTo === "string" && msg.replyTo) || m.id;
      if (!s.links[msg.id]) {
        s.links[msg.id] = preferredLink;
        save();
      }
      if (isNew) {
        publishedIds.add(msg.id);
        publishedCloudReplies.add(pubKey);
        if (publishedCloudReplies.size > 512) {
          const oldest = publishedCloudReplies.values().next().value;
          publishedCloudReplies.delete(oldest);
        }
        publish?.(id,msg);
      }
      return isNew;
    };
    const triggerPush = () => {
      if (closed) return;
      again = true;
      if (!running) void push();
    };
    const botOwner = ownerOf(store.get(id));
    const sendOptions = {
      signal:controller.signal,
      ...(botOwner ? { owner:botOwner,resolveOwner:(_botId,_msg,botObj) => ownerOf(botObj || store.get(id)) || "" } : {}),
      onEvent(type,data) {
        if (type === "message" && data?.message && data.message.role !== "user") {
          if (linkAndPublish(data.message)) triggerPush();
        }
      },
    };
    const promise = Promise.resolve()
      .then(() => engine.send(id,{ id:m.id,text:m.text,from:"cloud" },sendOptions))
      .then(result => {
        inFlightCloud.delete(key);
        let stateChanged = false;
        if (s.deliveries && Object.hasOwn(s.deliveries,m.id)) {
          delete s.deliveries[m.id];
          stateChanged = true;
        }
        if (result?.steered && result?.message?.id) {
          if (!s.steeredAnswered || typeof s.steeredAnswered !== "object") s.steeredAnswered = {};
          if (s.steeredAnswered[m.id] !== result.message.id) {
            s.steeredAnswered[m.id] = result.message.id;
            stateChanged = true;
          }
        }
        if (stateChanged) save();
        if (result?.message && result.message.role !== "user") {
          linkAndPublish(result.message);
        }
        triggerPush();
      })
      .catch(err => {
        inFlightCloud.delete(key);
        const code = typeof err?.code === "string" && err.code ? err.code : "";
        if (code === "BOT_WRITE_UNCERTAIN") {
          if (!s.deliveries || typeof s.deliveries !== "object") s.deliveries = {};
          s.deliveries[m.id] = {
            status:"uncertain",
            code,
            message:String(err.message || "Write uncertain; check existing Task before retrying."),
            updatedAt:Date.now(),
          };
          save();
          return;
        }
        if (closed) return;
        if (!s.deliveries || typeof s.deliveries !== "object") s.deliveries = {};
        if (code === "ABORTED") {
          s.deliveries[m.id] = {
            status:"cancelled",
            code:"ABORTED",
            updatedAt:Date.now(),
          };
          save();
          return;
        }
        if (PERMANENT_DELIVERY_ERRORS.has(code)) {
          s.deliveries[m.id] = {
            status:"failed",
            code,
            message:String(err?.message || err),
            updatedAt:Date.now(),
          };
          save();
          return;
        }
        const prev = s.deliveries[m.id];
        s.deliveries[m.id] = {
          status:"retry",
          code:code || "BOT_ERROR",
          message:String(err?.message || err),
          attempts:(prev?.attempts || 0) + 1,
          updatedAt:Date.now(),
        };
        save();
      });
    inFlightCloud.set(key,{ controller,promise });
    return true;
  }
  async function round() {
    const batch = store.list(current()).filter(eligible);
    if (!batch.length && !Object.values(state).some(s => s.listed && belongsHere(s))) return;
    let preDirty = false;
    const bots = batch.map(bot => {
      if (state[bot.id]?.owner === undefined) bindHistory(bot);
      const s = state[bot.id];
      if (!s.listed) {
        s.listed = true;
        preDirty = true;
      }
      return { profile:profileOf(bot),messages:messages(bot.id,{ after:s.seq }),ack:s.ack,decisionAcks:s.decisionAcks || [] };
    });
    if (preDirty) save();
    const result = await cloudShare.bots({ bots });
    if (!Array.isArray(result?.bots)) return;
    let dirtyState = false;
    for (const [id,s] of Object.entries(state)) {
      if (!batch.some(b => b.id === id) && belongsHere(s)) {
        if (s.listed || s.seq !== 0 || s.ack !== 0) {
          s.listed = false;
          s.seq = s.ack = 0;
          dirtyState = true;
        }
      }
    }
    let dispatched = false;
    for (const remote of result.bots) {
      const id = remote.profile?.id;
      const before = batch.find(b => b.id === id);
      if (!before || remote.error) continue;
      const bot = store.get(id);
      if (!eligible(bot)) continue;
      const s = state[id];
      if (remote.profile.sync === false && (remote.profile.syncAt ?? 0) > syncAt(bot)) {
        store.update(id,{ sync:false,dirty:"",updated:Math.max(bot.updated,remote.profile.updated || 0) });
        s.syncAt = remote.profile.syncAt;
        s.seq = s.ack = 0;
        save();
        dirtyState = false;
        continue;
      }
      // A remote profile can already have startedAt set before its first question arrives.
      if (!bot.startedAt && (remote.profile.startedAt || remote.messages?.length)) {
        const local = store.list(current());
        if (!Core.canStart(local,plan(),"computer").ok || !Core.canSync(local).ok) continue;
      }
      const sent = bots.find(b => b.profile.id === id);
      const nextSeq = sent.messages.at(-1)?.seq ?? s.seq;
      if (nextSeq !== s.seq) {
        s.seq = nextSeq;
        dirtyState = true;
      }
      const merged = Core.mergeProfile(bot,remote.profile);
      // Never let a remote edit opt another project's local history into sync. The sidebar choice belongs to this computer.
      // Accept a synced agent pick ("" for Auto, or a preset present on this computer).
      const syncedAgent = typeof merged.agent === "string" && (!merged.agent || !presets?.get || Boolean(presets.get(merged.agent))) ? merged.agent : bot.agent;
      const patch = { ...merged,agent:syncedAgent,sync:bot.sync,pinned:bot.pinned,syncAt:syncAt(bot),scope:bot.scope,dirty:bot.dirty === before.dirty ? "" : bot.dirty };
      if (merged.scope && Core.syncable(merged,current()) && ownerOf(merged) === s.owner) patch.scope = merged.scope;
      store.update(id,patch);
      const remoteMessages = remote.messages || [];
      let fallbackKnown = null;
      const lookupMessage = msgId => {
        if (typeof store.getMessage === "function") return store.getMessage(id,msgId);
        if (!fallbackKnown) fallbackKnown = new Map(store.messages(id).map(m => [m.id,m]));
        return fallbackKnown.get(msgId);
      };
      for (const row of remoteMessages) {
        const nextAck = Math.max(s.ack,Number(row.seq) || 0);
        if (nextAck !== s.ack) {
          s.ack = nextAck;
          dirtyState = true;
        }
        if (!row.id || row.from !== "cloud") continue;
        if (row.replyTo && s.links[row.id] !== row.replyTo) {
          s.links[row.id] = row.replyTo;
          dirtyState = true;
        }
        const old = lookupMessage(row.id);
        // Keep the pending Mac card available for the engine's own revision.
        if (old?.card?.type === "confirm" && row.card?.done === "sent") continue;
        if (old && old.rev >= (row.rev || 0)) continue;
        const added = store.append(id,row);
        if (fallbackKnown) fallbackKnown.set(added.id,added);
        publish?.(id,added);
      }
      if (dirtyState) {
        save();
        dirtyState = false;
      }
      await relayDecisions(id,s,remote.decisions || []);
      let unanswered;
      if (typeof store.unansweredCloudUserMessages === "function") {
        const rawUnanswered = store.unansweredCloudUserMessages(id);
        if (rawUnanswered.length && s.links && Object.keys(s.links).length) {
          const linkedSources = new Map();
          for (const [msgId,targetId] of Object.entries(s.links)) {
            if (!targetId) continue;
            let arr = linkedSources.get(targetId);
            if (!arr) { arr = []; linkedSources.set(targetId,arr); }
            arr.push(msgId);
          }
          unanswered = rawUnanswered.filter(m => {
            const replierIds = linkedSources.get(m.id);
            if (!replierIds) return true;
            if (typeof store.getMessage === "function") {
              return !replierIds.some(rid => store.getMessage(id,rid)?.role === "bot");
            }
            return false;
          });
        } else {
          unanswered = rawUnanswered;
        }
      } else {
        const history = messages(id,{ after:0 });
        const answered = new Set(
          history.filter(r => r.role === "bot").map(r => r.replyTo || r.requestId).filter(Boolean)
        );
        unanswered = history.filter(m => m.from === "cloud" && m.role === "user" && !answered.has(m.id));
      }
      if (s.steeredAnswered && typeof s.steeredAnswered === "object") {
        unanswered = unanswered.filter(m => !s.steeredAnswered[m.id]);
      }
      if (s.deliveries && Object.keys(s.deliveries).length) {
        const unansweredIds = new Set(unanswered.map(m => m.id));
        for (const msgId of Object.keys(s.deliveries)) {
          if (!unansweredIds.has(msgId) && s.deliveries[msgId]?.status === "retry") {
            delete s.deliveries[msgId];
            dirtyState = true;
          }
        }
      }
      for (const m of unanswered) {
        if (m.from !== "cloud" || m.role !== "user" || !eligible(store.get(id))) continue;
        if (dispatchCloudMessage(id,s,m)) dispatched = true;
      }
    }
    if (dirtyState) save();
    if (dispatched) {
      // Allow synchronous/instant mock sends (success or rejection) to settle into the same push cycle without blocking slow inference.
      for (let i = 0; i < 4; i++) await Promise.resolve();
    }
  }
  // The endpoint replaces membership, so serialize whole-account batches, including removals.
  let running,again;
  function push() {
    if (!cloudShare || closed) return Promise.resolve();
    again = true;
    if (!running) running = (async () => {
      while (again && !closed) {
        again = false;
        try { await round(); } catch { /* Local writes stay dirty until the next successful round. */ }
      }
    })().finally(() => { running = null; });
    return running;
  }
  function close() {
    if (closed) return;
    closed = true;
    for (const entry of inFlightCloud.values()) {
      try { entry.controller.abort(); } catch {}
    }
    inFlightCloud.clear();
  }
  return { retry:push,push,messages,bindHistory,canMove,syncAt,changedSync,close };
}
module.exports = { createBotSync };
