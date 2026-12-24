"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadSqlite } = require("../../packages/platform/sqlite.js");

const DEFAULT_HISTORY_LIMIT = 20;
const UNCERTAIN_MESSAGE = "The previous action was interrupted before its result was recorded. Check existing Tasks before retrying.";

const sha256 = value => crypto.createHash("sha256").update(String(value)).digest("hex");

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  return "{" + Object.keys(value).sort().filter(k => value[k] !== undefined)
    .map(k => JSON.stringify(k) + ":" + stableJson(value[k])).join(",") + "}";
}

function parseJson(raw,fallback = null) {
  if (typeof raw !== "string" || !raw) return fallback;
  try { return JSON.parse(raw); }
  catch { return fallback; }
}

function revisionsEqual(a,b) {
  return stableJson(a ?? 0) === stableJson(b ?? 0);
}

function conflictError(message = "Conflicting request for the same requestId.") {
  return Object.assign(new Error(message),{ code:"BOT_REQUEST_CONFLICT",status:409 });
}

function ownerMismatchError(message = "Request belongs to a different owner.") {
  return Object.assign(new Error(message),{ code:"BOT_OWNER_MISMATCH",status:403 });
}

function abortError(message = "Request aborted.") {
  return Object.assign(new Error(message),{ code:"ABORTED",name:"AbortError" });
}

function normalizeAbortError(err) {
  if (err && typeof err === "object" && err.code === "ABORTED") return err;
  const out = abortError(err?.message || "Request aborted.");
  if (err?.cause) out.cause = err.cause;
  return out;
}

function badAttachmentError(message = "Invalid attachment.") {
  return Object.assign(new Error(message),{ code:"BOT_BAD_ATTACHMENT",status:400 });
}

function uncertainOutcome(operationId) {
  return {
    kind:"uncertain",
    operationId,
    code:"BOT_WRITE_UNCERTAIN",
    message:UNCERTAIN_MESSAGE,
  };
}

function messageFingerprint({ text,attachments,files }) {
  const normAtts = (attachments || []).map(a => {
    if (typeof a === "string") return { name:a };
    return {
      name:String(a?.name || ""),
      dataHash:a?.data != null ? sha256(String(a.data)) : "",
    };
  });
  const normFiles = (files || []).map(f => ({
    id:String(f?.id || ""),
    name:String(f?.name || ""),
    mime:String(f?.mime || ""),
  }));
  return sha256(stableJson({ text:String(text || ""),attachments:normAtts,files:normFiles }));
}

function operationFingerprint(fingerprint) {
  return typeof fingerprint === "string" ? fingerprint : stableJson(fingerprint);
}

function validateRawAttachments(rawAttachments,rawFiles) {
  for (const att of rawAttachments) {
    if (!att || typeof att !== "object") throw badAttachmentError("Attachment must be an object.");
    if (typeof att.name !== "string" || !att.name.trim() || /[\\/:\x00-\x1f]/.test(att.name) || Buffer.byteLength(att.name) > 210) {
      throw badAttachmentError("Invalid attachment filename.");
    }
    if (att.data !== undefined) {
      if (typeof att.data !== "string" || Buffer.from(att.data,"base64").toString("base64") !== att.data) {
        throw badAttachmentError("Invalid attachment payload.");
      }
    }
  }
  for (const f of rawFiles) {
    if (!f || typeof f !== "object") throw badAttachmentError("File reference must be an object.");
    if (typeof f.id !== "string" || !f.id || /[\\/:\x00-\x1f]/.test(f.id) || f.id.includes("..")) {
      throw badAttachmentError("Invalid file reference id.");
    }
    if (typeof f.name !== "string" || !f.name.trim()) {
      throw badAttachmentError("Invalid file reference name.");
    }
  }
}

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir,{ recursive:true,mode:0o700 });
  if (fs.statSync(dir).mode & 0o077) fs.chmodSync(dir,0o700);
}

function ensurePrivateFile(filePath) {
  try {
    if (fs.existsSync(filePath) && (fs.statSync(filePath).mode & 0o077)) {
      fs.chmodSync(filePath,0o600);
    }
  } catch { /* Ignore if file was removed or platform lacks POSIX modes. */ }
}

function openReceiptDb(directory) {
  if (!directory) return null;
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return null;
  const root = path.join(directory,"bots");
  ensurePrivateDir(root);
  const dbPath = path.join(root,"requests.sqlite");
  if (!fs.existsSync(dbPath)) {
    const fd = fs.openSync(dbPath,"a",0o600);
    fs.closeSync(fd);
  }
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 3000;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS bot_requests (
        bot_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        revision_json TEXT NOT NULL,
        revision_conflicted INTEGER NOT NULL DEFAULT 0,
        owner TEXT NOT NULL DEFAULT '',
        fingerprint TEXT NOT NULL,
        status TEXT NOT NULL,
        user_seq INTEGER,
        user_message_json TEXT,
        result_json TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (bot_id, request_id)
      );
      CREATE INDEX IF NOT EXISTS idx_bot_requests_bot_updated
        ON bot_requests(bot_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS bot_operations (
        bot_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        state TEXT NOT NULL,
        result_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (bot_id, request_id, operation_id)
      );
      CREATE INDEX IF NOT EXISTS idx_bot_operations_req
        ON bot_operations(bot_id, request_id);
      CREATE INDEX IF NOT EXISTS idx_bot_operations_req_state
        ON bot_operations(bot_id, request_id, state);
    `);
    ensurePrivateFile(dbPath);
    const stmts = {
      getRequest:db.prepare("SELECT * FROM bot_requests WHERE bot_id = ? AND request_id = ?"),
      upsertRequest:db.prepare(`
        INSERT INTO bot_requests (
          bot_id, request_id, revision_json, revision_conflicted, owner, fingerprint,
          status, user_seq, user_message_json, result_json, error_code, error_message,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(bot_id, request_id) DO UPDATE SET
          revision_json = excluded.revision_json,
          revision_conflicted = MAX(bot_requests.revision_conflicted, excluded.revision_conflicted),
          owner = excluded.owner,
          fingerprint = excluded.fingerprint,
          status = excluded.status,
          user_seq = COALESCE(excluded.user_seq, bot_requests.user_seq),
          user_message_json = COALESCE(excluded.user_message_json, bot_requests.user_message_json),
          result_json = excluded.result_json,
          error_code = excluded.error_code,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at
      `),
      markConflict:db.prepare(`
        UPDATE bot_requests
           SET revision_conflicted = 1, updated_at = ?
         WHERE bot_id = ? AND request_id = ?
      `),
      insertOp:db.prepare(`
        INSERT OR IGNORE INTO bot_operations (
          bot_id, request_id, operation_id, fingerprint, state, result_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'claimed', NULL, ?, ?)
      `),
      getOp:db.prepare(`
        SELECT fingerprint, state, result_json, created_at, updated_at
          FROM bot_operations
         WHERE bot_id = ? AND request_id = ? AND operation_id = ?
      `),
      getUnresolvedOps:db.prepare(`
        SELECT operation_id, fingerprint, state, result_json, created_at, updated_at
          FROM bot_operations
         WHERE bot_id = ? AND request_id = ? AND state IN ('uncertain', 'claimed')
         ORDER BY CASE state WHEN 'uncertain' THEN 0 ELSE 1 END, created_at ASC, operation_id ASC
      `),
      updateOp:db.prepare(`
        UPDATE bot_operations
           SET state = ?, result_json = ?, updated_at = ?
         WHERE bot_id = ? AND request_id = ? AND operation_id = ?
      `),
      upsertSettledOp:db.prepare(`
        INSERT INTO bot_operations (
          bot_id, request_id, operation_id, fingerprint, state, result_json, created_at, updated_at
        ) VALUES (?, ?, ?, '', 'settled', ?, ?, ?)
        ON CONFLICT(bot_id, request_id, operation_id) DO UPDATE SET
          state = 'settled',
          result_json = excluded.result_json,
          updated_at = excluded.updated_at
      `),
    };
    return { db,stmts,dbPath };
  } catch (err) {
    try { db.close(); } catch {}
    throw err;
  }
}

function makeDeferred() {
  let resolve,reject;
  let settled = false;
  const promise = new Promise((res,rej) => {
    resolve = val => { if (!settled) { settled = true; res(val); } };
    reject = err => { if (!settled) { settled = true; rej(err); } };
  });
  promise.catch(() => {});
  return { promise,resolve,reject,isSettled:() => settled };
}

function createBotRequests({ directory,store,now = Date.now,reconcile,historyLimit = DEFAULT_HISTORY_LIMIT,steer:defaultSteer = false } = {}) {
  let journal = openReceiptDb(directory);
  let closed = false;

  // In-memory fallback storage when directory is absent or SQLite is unavailable.
  const memRequests = new Map();
  const memOps = new Map();

  // Live scheduling state (never uses intervals or lingering timers).
  const queues = new Map();     // botId -> { active: Entry | null, pending: Entry[] }
  const inFlight = new Map();   // `${botId}\0${requestId}` -> Entry
  const liveOps = new Set();    // `${botId}\0${requestId}\0${operationId}`

  const reqKey = (botId,requestId) => `${botId}\0${requestId}`;
  const opKey = (botId,requestId,operationId) => `${botId}\0${requestId}\0${operationId}`;

  function ensureOpen() {
    if (closed) throw Object.assign(new Error("Bot request manager is closed."),{ code:"BOT_REQUESTS_CLOSED" });
  }

  function decodeRequestRow(row) {
    if (!row) return null;
    const key = reqKey(row.bot_id,row.request_id);
    const live = inFlight.get(key);
    let status = row.status;
    if (!live && (status === "running" || status === "queued")) {
      status = "interrupted";
    }
    return {
      botId:row.bot_id,
      requestId:row.request_id,
      revision:parseJson(row.revision_json,0),
      revisionConflicted:Boolean(row.revision_conflicted),
      owner:row.owner || "",
      fingerprint:row.fingerprint,
      status,
      userSeq:row.user_seq ?? null,
      userMessage:parseJson(row.user_message_json,null),
      result:parseJson(row.result_json,null),
      error:row.error_code || row.error_message ? { code:row.error_code || "BOT_ERROR",message:row.error_message || "" } : null,
      createdAt:row.created_at,
      updatedAt:row.updated_at,
    };
  }

  function readStoredRequest(botId,requestId) {
    if (journal) {
      const row = journal.stmts.getRequest.get(botId,requestId);
      return decodeRequestRow(row);
    }
    const row = memRequests.get(reqKey(botId,requestId));
    return decodeRequestRow(row);
  }

  function writeStoredRequest(record) {
    const row = {
      bot_id:record.botId,
      request_id:record.requestId,
      revision_json:JSON.stringify(record.revision ?? 0),
      revision_conflicted:record.revisionConflicted ? 1 : 0,
      owner:record.owner || "",
      fingerprint:record.fingerprint,
      status:record.status,
      user_seq:record.userSeq ?? null,
      user_message_json:record.userMessage ? JSON.stringify(record.userMessage) : null,
      result_json:record.result !== undefined && record.result !== null ? JSON.stringify(record.result) : null,
      error_code:record.error?.code ?? null,
      error_message:record.error?.message ?? null,
      created_at:record.createdAt,
      updated_at:record.updatedAt,
    };
    if (journal) {
      journal.stmts.upsertRequest.run(
        row.bot_id,row.request_id,row.revision_json,row.revision_conflicted,row.owner,
        row.fingerprint,row.status,row.user_seq,row.user_message_json,row.result_json,
        row.error_code,row.error_message,row.created_at,row.updated_at
      );
    } else {
      const prev = memRequests.get(reqKey(record.botId,record.requestId));
      if (prev) {
        row.revision_conflicted = Math.max(prev.revision_conflicted || 0,row.revision_conflicted);
        if (row.user_seq == null) row.user_seq = prev.user_seq;
        if (row.user_message_json == null) row.user_message_json = prev.user_message_json;
      }
      memRequests.set(reqKey(record.botId,record.requestId),row);
    }
  }

  function markRequestConflicted(botId,requestId) {
    const live = inFlight.get(reqKey(botId,requestId));
    if (live) live.revisionConflicted = true;
    const ts = now();
    if (journal) {
      journal.stmts.markConflict.run(ts,botId,requestId);
    } else {
      const row = memRequests.get(reqKey(botId,requestId));
      if (row) {
        row.revision_conflicted = 1;
        row.updated_at = ts;
      }
    }
  }

  function getRequest(botId,requestId) {
    ensureOpen();
    const live = inFlight.get(reqKey(botId,requestId));
    if (live) {
      const aborted = Boolean(live.controller?.signal?.aborted || live.steeredInto?.controller?.signal?.aborted);
      return {
        botId:live.botId,
        requestId:live.requestId,
        revision:live.revision,
        revisionConflicted:Boolean(live.revisionConflicted),
        owner:live.owner,
        fingerprint:live.fingerprint,
        status:aborted ? "cancelled" : live.status,
        userSeq:live.userSeq ?? null,
        userMessage:live.userMessage ?? null,
        result:null,
        error:null,
        createdAt:live.createdAt,
        updatedAt:live.updatedAt,
      };
    }
    return readStoredRequest(botId,requestId);
  }

  function getRevision(botId,requestId) {
    const rec = getRequest(botId,requestId);
    return rec ? rec.revision : null;
  }

  function checkRevision(botId,requestId,expectedRevision) {
    const rec = getRequest(botId,requestId);
    if (!rec) return { ok:false,reason:"REQUEST_NOT_FOUND" };
    if (rec.status === "cancelled") {
      return { ok:false,reason:"REQUEST_CANCELLED",currentRevision:rec.revision };
    }
    if (rec.revisionConflicted) return { ok:false,reason:"REVISION_CONFLICT",currentRevision:rec.revision };
    if (!revisionsEqual(rec.revision,expectedRevision)) {
      return { ok:false,reason:"REVISION_MISMATCH",currentRevision:rec.revision };
    }
    if (typeof store?.getMessage === "function" || typeof store?.messages === "function") {
      let storedMsg;
      try {
        storedMsg = typeof store.getMessage === "function"
          ? store.getMessage(botId,requestId)
          : store.messages(botId).find(m => m.id === requestId);
      } catch {
        return { ok:false,reason:"STORE_LOOKUP_FAILED",currentRevision:rec.revision };
      }
      if (!storedMsg && rec.userSeq != null) {
        return { ok:false,reason:"MESSAGE_NOT_FOUND",currentRevision:rec.revision };
      }
      if (storedMsg && typeof expectedRevision === "number" && storedMsg.rev !== expectedRevision) {
        return { ok:false,reason:"REVISION_STALE",currentRevision:storedMsg.rev };
      }
    }
    return { ok:true,currentRevision:rec.revision };
  }

  function isRevisionValid(botId,requestId,expectedRevision) {
    return checkRevision(botId,requestId,expectedRevision).ok;
  }

  function invalidateRevision(botId,requestId) {
    ensureOpen();
    markRequestConflicted(botId,requestId);
  }

  function admitAttachments(botId,{ rawAttachments,rawFiles,owner,requestId,reusedFiles }) {
    validateRawAttachments(rawAttachments,rawFiles);
    if (Array.isArray(reusedFiles) && reusedFiles.length && (rawAttachments.length || rawFiles.length)) {
      const admittedFiles = [];
      const attachmentNames = [];
      for (const ref of reusedFiles) {
        if (!ref || typeof ref !== "object" || typeof ref.id !== "string" || !ref.id) {
          throw badAttachmentError("Invalid previously admitted attachment.");
        }
        if (typeof store?.getAttachment === "function") {
          const existing = store.getAttachment(botId,ref.id);
          if (!existing) {
            throw badAttachmentError("Previously admitted attachment not found.");
          }
          if ((existing.owner || "") !== (owner || "")) {
            throw badAttachmentError("Attachment owner mismatch.");
          }
          if (ref.requestId && (existing.requestId || "") !== ref.requestId) {
            throw badAttachmentError("Attachment request mismatch.");
          }
          const clean = {
            id:existing.id,
            name:existing.name,
            image:Boolean(existing.image),
            mime:existing.mime,
            ...(existing.owner ? { owner:existing.owner } : {}),
            ...(existing.requestId ? { requestId:existing.requestId } : {}),
          };
          admittedFiles.push(clean);
          if (!attachmentNames.includes(clean.name)) attachmentNames.push(clean.name);
        } else {
          const clean = {
            id:ref.id,
            name:String(ref.name || ref.id),
            image:Boolean(ref.image),
            ...(typeof ref.mime === "string" && ref.mime ? { mime:ref.mime } : {}),
            ...(typeof ref.owner === "string" && ref.owner ? { owner:ref.owner } : owner ? { owner } : {}),
            ...(typeof ref.requestId === "string" && ref.requestId ? { requestId:ref.requestId } : {}),
          };
          admittedFiles.push(clean);
          if (!attachmentNames.includes(clean.name)) attachmentNames.push(clean.name);
        }
      }
      return { admittedFiles,attachmentNames,rollback:() => {} };
    }
    const savedMeta = [];
    const savedPaths = [];
    const attachmentNames = [];
    const rollback = () => {
      for (const full of savedPaths) {
        try { fs.rmSync(full,{ force:true }); } catch {}
        try { fs.rmSync(full + ".meta.json",{ force:true }); } catch {}
      }
    };
    try {
      for (const att of rawAttachments) {
        attachmentNames.push(att.name);
        if (typeof store?.saveAttachment === "function") {
          const saved = store.saveAttachment(botId,{
            name:att.name,
            data:att.data || "",
            ...(owner ? { owner } : {}),
            requestId,
          });
          savedMeta.push(saved);
          const localPath = store.attachmentPath?.(botId,saved.id);
          if (localPath) savedPaths.push(localPath);
        }
      }
      for (const ref of rawFiles) {
        if (typeof store?.getAttachment === "function") {
          const existing = store.getAttachment(botId,ref.id);
          if (!existing) {
            throw badAttachmentError("Attachment not found.");
          }
          if ((existing.owner || "") !== (owner || "")) {
            throw badAttachmentError("Attachment owner mismatch.");
          }
          const clean = {
            id:existing.id,
            name:existing.name,
            image:Boolean(existing.image),
            mime:existing.mime,
            ...(existing.owner ? { owner:existing.owner } : {}),
            ...(existing.requestId ? { requestId:existing.requestId } : {}),
          };
          savedMeta.push(clean);
          if (!attachmentNames.includes(clean.name)) attachmentNames.push(clean.name);
          continue;
        }
        const clean = {
          id:ref.id,
          name:ref.name,
          image:Boolean(ref.image),
          ...(typeof ref.mime === "string" && ref.mime ? { mime:ref.mime } : {}),
          ...(owner ? { owner } : typeof ref.owner === "string" && ref.owner ? { owner:ref.owner } : {}),
          requestId,
        };
        savedMeta.push(clean);
        if (!attachmentNames.includes(clean.name)) attachmentNames.push(clean.name);
      }
      return { admittedFiles:savedMeta,attachmentNames,rollback };
    } catch (err) {
      rollback();
      throw err;
    }
  }

  function buildHistory(botId,requestId,cutoffSeq) {
    if (!(historyLimit > 0)) return Object.freeze([]);
    const otherActiveIds = new Set();
    const q = queues.get(botId);
    if (q) {
      if (q.active) {
        if (q.active.requestId !== requestId) otherActiveIds.add(q.active.requestId);
        for (const steered of q.active.steeredEntries || []) {
          if (steered.requestId !== requestId) otherActiveIds.add(steered.requestId);
        }
      }
      for (const item of q.pending) {
        if (item.requestId !== requestId) otherActiveIds.add(item.requestId);
      }
    }

    // Fast bounded indexed path: never scans full history on large bots.
    if (typeof store?.recentMessages === "function") {
      const pendingConfirmReqIds = new Set();
      if (typeof store.pendingConfirmRequestIds === "function") {
        for (const id of store.pendingConfirmRequestIds(botId)) {
          if (id && id !== requestId) pendingConfirmReqIds.add(id);
        }
      }
      const isExcluded = m => {
        if (m.id === requestId || m.requestId === requestId) return true;
        if (otherActiveIds.has(m.id) || (m.requestId && otherActiveIds.has(m.requestId))) return true;
        if (m.card?.type === "confirm" && !m.card?.done) return true;
        if (pendingConfirmReqIds.has(m.id)) return true;
        if (m.requestId && pendingConfirmReqIds.has(m.requestId)) return true;
        if (m.replyTo && pendingConfirmReqIds.has(m.replyTo)) return true;
        return false;
      };

      const chunkSize = Math.max(historyLimit * 2,40);
      const maxChunks = 16;
      let cursor = cutoffSeq;
      const collectedDesc = [];
      for (let i = 0; i < maxChunks && collectedDesc.length < historyLimit; i++) {
        const chunk = store.recentMessages(botId,{
          ...(cursor != null ? { beforeSeq:cursor } : {}),
          limit:chunkSize,
        });
        if (!chunk.length) break;
        for (let j = chunk.length - 1; j >= 0; j--) {
          const m = chunk[j];
          if (m.card?.type === "confirm" && !m.card?.done) {
            if (m.requestId && m.requestId !== requestId) pendingConfirmReqIds.add(m.requestId);
            if (m.replyTo && m.replyTo !== requestId) pendingConfirmReqIds.add(m.replyTo);
            continue;
          }
          if (isExcluded(m)) continue;
          collectedDesc.push(m);
          if (collectedDesc.length >= historyLimit) break;
        }
        if (chunk.length < chunkSize) break;
        const nextCursor = chunk[0].seq;
        if (!(nextCursor > 1) || (cursor != null && nextCursor >= cursor)) break;
        cursor = nextCursor;
      }

      const prior = collectedDesc.reverse();
      const earlierIds = new Set(prior.map(m => m.id));
      // Include replies to already-included earlier messages when batches were pre-appended before execution.
      if (cutoffSeq != null && earlierIds.size && typeof store.messages === "function") {
        const trailing = store.messages(botId,{ after:cutoffSeq,limit:chunkSize });
        for (const m of trailing) {
          if (isExcluded(m)) continue;
          const parentId = m.replyTo || m.requestId;
          if (parentId && earlierIds.has(parentId)) {
            prior.push(m);
          }
        }
      }
      const bounded = prior.slice(-historyLimit);
      return Object.freeze(bounded.map(m => Object.freeze({ ...m })));
    }

    // Fallback for minimal mock stores without indexed recentMessages.
    const all = typeof store?.messages === "function" ? store.messages(botId) : [];
    const pendingConfirmReqIds = new Set();
    for (const m of all) {
      if (m.card?.type === "confirm" && !m.card?.done) {
        if (m.requestId && m.requestId !== requestId) pendingConfirmReqIds.add(m.requestId);
        if (m.replyTo && m.replyTo !== requestId) pendingConfirmReqIds.add(m.replyTo);
      }
    }
    const isExcluded = m => {
      if (m.id === requestId || m.requestId === requestId) return true;
      if (otherActiveIds.has(m.id) || (m.requestId && otherActiveIds.has(m.requestId))) return true;
      if (m.card?.type === "confirm" && !m.card?.done) return true;
      if (pendingConfirmReqIds.has(m.id)) return true;
      if (m.requestId && pendingConfirmReqIds.has(m.requestId)) return true;
      if (m.replyTo && pendingConfirmReqIds.has(m.replyTo)) return true;
      return false;
    };

    const earlierIds = new Set();
    const prior = [];
    for (const m of all) {
      if (cutoffSeq != null && m.seq >= cutoffSeq) continue;
      if (isExcluded(m)) continue;
      earlierIds.add(m.id);
      prior.push(m);
    }
    if (cutoffSeq != null && earlierIds.size) {
      for (const m of all) {
        if (m.seq <= cutoffSeq) continue;
        if (isExcluded(m)) continue;
        const parentId = m.replyTo || m.requestId;
        if (parentId && earlierIds.has(parentId)) {
          prior.push(m);
        }
      }
    }
    const bounded = prior.slice(-historyLimit);
    return Object.freeze(bounded.map(m => Object.freeze({ ...m })));
  }

  function clearLiveOpsForRequest(botId,requestId) {
    const prefix = `${botId}\0${requestId}\0`;
    for (const key of liveOps) {
      if (key.startsWith(prefix)) liveOps.delete(key);
    }
  }

  function getOrCreateQueue(botId) {
    let q = queues.get(botId);
    if (!q) {
      q = { active:null,pending:[],steering:0 };
      queues.set(botId,q);
    }
    return q;
  }

  function emitDirect(entry,eventName,payload = {}) {
    const data = payload && typeof payload === "object"
      ? { ...payload,requestId:entry.requestId }
      : { requestId:entry.requestId };
    for (const listener of [...entry.listeners]) {
      try { listener(eventName,data); } catch {}
    }
  }

  function emitTurn(entry,eventName,payload = {}) {
    emitDirect(entry,eventName,payload);
    if (entry.steeredEntries?.length) {
      const base = payload && typeof payload === "object" ? payload : {};
      for (const child of [...entry.steeredEntries]) {
        if (child.settled) continue;
        emitDirect(child,eventName,{ ...base,steeredInto:entry.requestId });
      }
    }
  }

  function totalLiveCallers(entry) {
    let total = entry.activeCallers || 0;
    if (entry.steeredEntries?.length) {
      for (const child of entry.steeredEntries) {
        if (!child.settled) total += child.activeCallers || 0;
      }
    }
    return total;
  }

  function waitWithAbort(promise,signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve,reject) => {
      const onAbort = () => reject(abortError());
      signal.addEventListener("abort",onAbort,{ once:true });
      promise.then(
        val => { signal.removeEventListener("abort",onAbort); resolve(val); },
        err => { signal.removeEventListener("abort",onAbort); reject(err); }
      );
    });
  }

  function pumpQueue(botId) {
    if (closed) return;
    const q = queues.get(botId);
    if (!q || q.active) return;
    while (q.pending.length) {
      const next = q.pending.shift();
      if (next.settled || next.controller.signal.aborted) {
        if (next.preAdmitted?.admittedResult?.rollback) {
          try { next.preAdmitted.admittedResult.rollback(); } catch {}
          next.preAdmitted = null;
        }
        continue;
      }
      q.active = next;
      next.status = "running";
      next.updatedAt = now();
      const pre = next.preAdmitted || null;
      next.preAdmitted = null;
      Promise.resolve().then(() => runEntry(q,next,pre));
      return;
    }
    if (!q.steering) queues.delete(botId);
  }

  function cancelEntry(entry) {
    if (entry.settled) return false;
    if (entry.steeredInto && !entry.steeredInto.settled) {
      return cancelEntry(entry.steeredInto);
    }
    const q = queues.get(entry.botId);
    if (q) {
      const idx = q.pending.indexOf(entry);
      if (idx >= 0) {
        q.pending.splice(idx,1);
        if (entry.preAdmitted?.admittedResult?.rollback) {
          try { entry.preAdmitted.admittedResult.rollback(); } catch {}
          entry.preAdmitted = null;
        }
        entry.settled = true;
        entry.acceptingSteers = false;
        entry.status = "cancelled";
        entry.updatedAt = now();
        inFlight.delete(reqKey(entry.botId,entry.requestId));
        entry.controller.abort(abortError());
        entry.admittedDeferred?.reject(abortError());
        entry.listeners.clear();
        entry.reject(abortError());
        if (!q.active && !q.pending.length && !q.steering) queues.delete(entry.botId);
        return true;
      }
    }
    if (entry.controller.signal.aborted) return false;
    entry.acceptingSteers = false;
    entry.status = "cancelled";
    entry.updatedAt = now();
    for (const child of entry.steeredEntries || []) {
      if (!child.settled) {
        child.status = "cancelled";
        child.updatedAt = entry.updatedAt;
      }
    }
    entry.controller.abort(abortError());
    return true;
  }

  async function runEntry(q,entry,pre = null) {
    const { botId,requestId,revision,owner,text,from,rawAttachments,rawFiles,at } = entry;
    let admitted = false;
    let rollbackAttachments = pre?.admittedResult?.rollback || null;
    try {
      if (entry.controller.signal.aborted) throw abortError();
      let admittedResult = pre?.admittedResult || null;
      if (!admittedResult) {
        if (typeof entry.beforeStart === "function") {
          await entry.beforeStart({
            botId,requestId,revision,owner,text,
            attachments:rawAttachments,
            files:rawFiles,
            signal:entry.controller.signal,
          });
        }
        if (entry.controller.signal.aborted) throw abortError();
        admittedResult = admitAttachments(botId,{
          rawAttachments,
          rawFiles,
          owner,
          requestId,
          reusedFiles:entry.reusedFiles,
        });
        rollbackAttachments = admittedResult.rollback;
        if (entry.controller.signal.aborted) throw abortError();
      }

      const userRow = {
        id:requestId,
        role:"user",
        from,
        text,
        requestId,
        ...(typeof revision === "number" ? { rev:revision } : {}),
        ...(at != null ? { at } : {}),
        ...(admittedResult.attachmentNames.length ? { attachments:admittedResult.attachmentNames } : {}),
        ...(admittedResult.admittedFiles.length ? { files:admittedResult.admittedFiles } : {}),
      };
      const persistedUser = store.append(botId,userRow);
      rollbackAttachments = null;
      admitted = true;
      entry.userSeq = persistedUser.seq;
      entry.userMessage = persistedUser;
      entry.updatedAt = now();
      entry.admittedDeferred.resolve(persistedUser);

      writeStoredRequest({
        botId,
        requestId,
        revision,
        revisionConflicted:entry.revisionConflicted,
        owner,
        fingerprint:entry.fingerprint,
        status:"running",
        userSeq:persistedUser.seq,
        userMessage:persistedUser,
        result:null,
        error:null,
        createdAt:entry.createdAt,
        updatedAt:entry.updatedAt,
      });

      const history = buildHistory(botId,requestId,persistedUser.seq);
      const files = Object.freeze(admittedResult.admittedFiles.map(f => Object.freeze({ ...f })));
      const request = Object.freeze({
        botId,
        requestId,
        revision,
        owner,
        text,
        files,
        history,
        signal:entry.controller.signal,
      });

      const control = {
        onSteer(fn) {
          entry.steerListener = typeof fn === "function" ? fn : null;
          if (entry.steerListener && entry.pendingSteers.length) {
            const queued = entry.pendingSteers.splice(0);
            for (const item of queued) {
              try { entry.steerListener(item); } catch {}
            }
          }
        },
        hasPendingSteers() {
          return entry.pendingSteers.length > 0;
        },
        seal() {
          entry.acceptingSteers = false;
        },
        requestIds() {
          return [entry.requestId,...entry.steeredEntries.map(c => c.requestId)];
        },
      };

      entry.emit("progress",{ phase:"running" });
      const rawResult = await entry.execute(request,entry.emit,control);
      entry.acceptingSteers = false;
      if (entry.controller.signal.aborted) throw abortError();

      const result = rawResult && typeof rawResult === "object" && "message" in rawResult
        ? rawResult
        : { message:rawResult };
      const isPending = Boolean(
        result?.pending ||
        result?.outcome?.kind === "pending" ||
        (result?.message?.card?.type === "confirm" && !result?.message?.card?.done)
      );
      const finalStatus = isPending ? "pending" : "settled";
      entry.status = finalStatus;
      entry.updatedAt = now();
      if (!closed) {
        writeStoredRequest({
          botId,
          requestId,
          revision,
          revisionConflicted:entry.revisionConflicted,
          owner,
          fingerprint:entry.fingerprint,
          status:finalStatus,
          userSeq:persistedUser.seq,
          userMessage:persistedUser,
          result,
          error:null,
          createdAt:entry.createdAt,
          updatedAt:entry.updatedAt,
        });
      }
      for (const child of entry.steeredEntries) {
        if (child.settled) continue;
        const childResult = { ...result,steered:true,steeredInto:entry.requestId };
        child.status = finalStatus;
        child.updatedAt = entry.updatedAt;
        if (!closed) {
          try {
            writeStoredRequest({
              botId,
              requestId:child.requestId,
              revision:child.revision,
              revisionConflicted:child.revisionConflicted,
              owner:child.owner,
              fingerprint:child.fingerprint,
              status:finalStatus,
              userSeq:child.userSeq,
              userMessage:child.userMessage,
              result:childResult,
              error:null,
              createdAt:child.createdAt,
              updatedAt:child.updatedAt,
            });
          } catch { /* Best-effort durable steered receipt. */ }
        }
        inFlight.delete(reqKey(botId,child.requestId));
        child.listeners.clear();
        child.settled = true;
        child.resolve(childResult);
      }
      entry.settled = true;
      entry.resolve(result);
    } catch (err) {
      entry.acceptingSteers = false;
      if (rollbackAttachments) {
        try { rollbackAttachments(); } catch {}
        rollbackAttachments = null;
      }
      const aborted = entry.controller.signal.aborted;
      const outErr = aborted ? normalizeAbortError(err) : err;
      entry.admittedDeferred.reject(outErr);
      const finalStatus = aborted ? "cancelled" : "failed";
      const errObj = { code:outErr?.code || (aborted ? "ABORTED" : "BOT_ERROR"),message:String(outErr?.message || outErr) };
      if (admitted && !closed) {
        entry.status = finalStatus;
        entry.updatedAt = now();
        try {
          writeStoredRequest({
            botId,
            requestId,
            revision,
            revisionConflicted:entry.revisionConflicted,
            owner,
            fingerprint:entry.fingerprint,
            status:finalStatus,
            userSeq:entry.userSeq,
            userMessage:entry.userMessage,
            result:null,
            error:errObj,
            createdAt:entry.createdAt,
            updatedAt:entry.updatedAt,
          });
        } catch { /* Best-effort durable error state; always settle caller promise. */ }
      }
      for (const child of entry.steeredEntries) {
        if (child.settled) continue;
        child.status = finalStatus;
        child.updatedAt = now();
        if (!closed && child.userMessage) {
          try {
            writeStoredRequest({
              botId,
              requestId:child.requestId,
              revision:child.revision,
              revisionConflicted:child.revisionConflicted,
              owner:child.owner,
              fingerprint:child.fingerprint,
              status:finalStatus,
              userSeq:child.userSeq,
              userMessage:child.userMessage,
              result:null,
              error:errObj,
              createdAt:child.createdAt,
              updatedAt:child.updatedAt,
            });
          } catch { /* Best-effort durable error state. */ }
        }
        clearLiveOpsForRequest(botId,child.requestId);
        inFlight.delete(reqKey(botId,child.requestId));
        child.listeners.clear();
        child.settled = true;
        child.reject(outErr);
      }
      entry.settled = true;
      entry.reject(outErr);
    } finally {
      entry.acceptingSteers = false;
      clearLiveOpsForRequest(botId,requestId);
      inFlight.delete(reqKey(botId,requestId));
      entry.listeners.clear();
      for (const child of entry.steeredEntries) {
        clearLiveOpsForRequest(botId,child.requestId);
        inFlight.delete(reqKey(botId,child.requestId));
        child.listeners.clear();
      }
      if (q.active === entry) q.active = null;
      pumpQueue(botId);
    }
  }

  async function steerOrStart(q,entry) {
    const { botId,requestId,revision,owner,text,from,rawAttachments,rawFiles,at } = entry;
    let rollbackAttachments = null;
    q.steering++;
    try {
      if (entry.controller.signal.aborted) throw abortError();
      if (typeof entry.beforeStart === "function") {
        await entry.beforeStart({
          botId,requestId,revision,owner,text,
          attachments:rawAttachments,
          files:rawFiles,
          signal:entry.controller.signal,
        });
      }
      if (entry.controller.signal.aborted) throw abortError();
      const admittedResult = admitAttachments(botId,{
        rawAttachments,
        rawFiles,
        owner,
        requestId,
        reusedFiles:entry.reusedFiles,
      });
      rollbackAttachments = admittedResult.rollback;
      if (entry.controller.signal.aborted) throw abortError();

      while (true) {
        if (closed || entry.controller.signal.aborted) throw abortError();
        const target = q.active;
        if (!target) {
          rollbackAttachments = null;
          q.active = entry;
          entry.status = "running";
          entry.updatedAt = now();
          Promise.resolve().then(() => runEntry(q,entry,{ admittedResult }));
          return;
        }
        if (target !== entry && target.steerable && target.acceptingSteers && !target.settled && !target.controller.signal.aborted) {
          if (target.owner && target.owner !== owner) {
            throw ownerMismatchError();
          }
          try {
            await waitWithAbort(target.admittedDeferred.promise,entry.controller.signal);
          } catch (waitErr) {
            if (entry.controller.signal.aborted) throw waitErr;
            // Target failed pre-flight before admission; loop to re-check queue state.
            continue;
          }
          if (closed || entry.controller.signal.aborted) throw abortError();
          if (q.active !== target || !target.acceptingSteers || target.settled || target.controller.signal.aborted) {
            continue;
          }
          if (target.owner && target.owner !== owner) {
            throw ownerMismatchError();
          }
          const userRow = {
            id:requestId,
            role:"user",
            from,
            text,
            requestId,
            ...(typeof revision === "number" ? { rev:revision } : {}),
            ...(at != null ? { at } : {}),
            ...(admittedResult.attachmentNames.length ? { attachments:admittedResult.attachmentNames } : {}),
            ...(admittedResult.admittedFiles.length ? { files:admittedResult.admittedFiles } : {}),
          };
          const persistedUser = store.append(botId,userRow);
          rollbackAttachments = null;
          entry.userSeq = persistedUser.seq;
          entry.userMessage = persistedUser;
          entry.status = "running";
          entry.updatedAt = now();
          entry.admittedDeferred.resolve(persistedUser);

          writeStoredRequest({
            botId,
            requestId,
            revision,
            revisionConflicted:entry.revisionConflicted,
            owner,
            fingerprint:entry.fingerprint,
            status:"running",
            userSeq:persistedUser.seq,
            userMessage:persistedUser,
            result:null,
            error:null,
            createdAt:entry.createdAt,
            updatedAt:entry.updatedAt,
          });

          entry.steeredInto = target;
          target.steeredEntries.push(entry);

          const files = Object.freeze(admittedResult.admittedFiles.map(f => Object.freeze({ ...f })));
          const steerInput = Object.freeze({
            botId,
            requestId,
            revision,
            owner,
            text,
            from,
            files,
            userSeq:persistedUser.seq,
            userMessage:persistedUser,
          });

          emitDirect(entry,"steered",{
            targetRequestId:target.requestId,
            steeredInto:target.requestId,
            userMessage:persistedUser,
            ...(target.userMessage ? { targetUserMessage:target.userMessage } : {}),
          });
          emitDirect(target,"steered",{
            steeredRequestId:entry.requestId,
            userMessage:persistedUser,
            ...(target.userMessage ? { targetUserMessage:target.userMessage } : {}),
          });

          if (typeof target.steerListener === "function") {
            try { target.steerListener(steerInput); } catch {}
          } else {
            target.pendingSteers.push(steerInput);
          }
          return;
        }
        // Active turn is either non-steerable or already sealed right before exiting.
        rollbackAttachments = null;
        entry.preAdmitted = { admittedResult };
        q.pending.push(entry);
        if (!target.steerable) {
          emitDirect(entry,"progress",{ phase:"queued" });
        }
        return;
      }
    } catch (err) {
      if (rollbackAttachments) {
        try { rollbackAttachments(); } catch {}
        rollbackAttachments = null;
      }
      const aborted = entry.controller.signal.aborted;
      const outErr = aborted ? normalizeAbortError(err) : err;
      entry.admittedDeferred.reject(outErr);
      entry.status = aborted ? "cancelled" : "failed";
      entry.updatedAt = now();
      entry.settled = true;
      inFlight.delete(reqKey(botId,requestId));
      entry.listeners.clear();
      entry.reject(outErr);
    } finally {
      q.steering = Math.max(0,q.steering - 1);
      if (!q.active && !q.pending.length && !q.steering) {
        queues.delete(botId);
      }
    }
  }

  function attachCaller(entry,{ signal,onEvent }) {
    entry.activeCallers++;
    if (typeof onEvent === "function") entry.listeners.add(onEvent);

    return new Promise((resolve,reject) => {
      let done = false;
      const cleanup = () => {
        if (typeof onEvent === "function") entry.listeners.delete(onEvent);
        if (signal) signal.removeEventListener("abort",onAbort);
      };
      const onAbort = () => {
        if (done) return;
        done = true;
        cleanup();
        entry.activeCallers = Math.max(0,entry.activeCallers - 1);
        const ownerEntry = entry.steeredInto && !entry.steeredInto.settled ? entry.steeredInto : entry;
        if (totalLiveCallers(ownerEntry) === 0) cancelEntry(ownerEntry);
        reject(abortError());
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort",onAbort,{ once:true });
      }
      entry.promise.then(
        value => {
          if (done) return;
          done = true;
          cleanup();
          resolve(value);
        },
        err => {
          if (done) return;
          done = true;
          cleanup();
          reject(err);
        }
      );
    });
  }

  function submit(botId,message,options = {},execute) {
    if (typeof options === "function") {
      execute = options;
      options = {};
    }
    try {
      ensureOpen();
      if (typeof execute !== "function") {
        throw Object.assign(new Error("submit requires an execute callback."),{ code:"BOT_BAD_EXECUTE" });
      }
      const bot = store.get(botId);
      const { signal,onEvent,beforeStart,resolveOwner,revisionOf,steer } = options || {};
      const wantSteer = steer !== undefined ? Boolean(steer) : Boolean(defaultSteer);
      const requestId = typeof message?.id === "string" && message.id ? message.id : crypto.randomUUID();
      const text = typeof message?.text === "string" ? message.text : "";
      const from = typeof message?.from === "string" && message.from ? message.from : "computer";
      const rawAttachments = Array.isArray(message?.attachments) ? message.attachments : [];
      const rawFiles = Array.isArray(message?.files) ? message.files : [];
      const explicitRev = message?.rev != null;
      const revision = typeof revisionOf === "function"
        ? revisionOf(botId,message,requestId)
        : revisionOf !== undefined
          ? revisionOf
          : (explicitRev ? message.rev : 0);
      const owner = typeof resolveOwner === "function"
        ? String(resolveOwner(botId,message,bot) ?? "")
        : (typeof message?.owner === "string" ? message.owner : "");
      const fingerprint = messageFingerprint({ text,attachments:rawAttachments,files:rawFiles });

      const key = reqKey(botId,requestId);
      const existingLive = inFlight.get(key);
      if (existingLive) {
        if (existingLive.owner && existingLive.owner !== owner) {
          return Promise.reject(ownerMismatchError());
        }
        if (existingLive.fingerprint !== fingerprint || (explicitRev && !revisionsEqual(existingLive.revision,revision))) {
          markRequestConflicted(botId,requestId);
          return Promise.reject(conflictError());
        }
        if (signal?.aborted) return Promise.reject(abortError());
        return attachCaller(existingLive,{ signal,onEvent });
      }

      const stored = readStoredRequest(botId,requestId);
      if (stored) {
        if (stored.owner && stored.owner !== owner) {
          return Promise.reject(ownerMismatchError());
        }
        if (stored.fingerprint !== fingerprint || (explicitRev && !revisionsEqual(stored.revision,revision))) {
          markRequestConflicted(botId,requestId);
          return Promise.reject(conflictError());
        }
        if (stored.status === "settled") {
          if (signal?.aborted) return Promise.reject(abortError());
          return Promise.resolve(stored.result);
        }
        if (stored.revisionConflicted) {
          return Promise.reject(conflictError());
        }
        if (stored.status === "pending") {
          if (signal?.aborted) return Promise.reject(abortError());
          return Promise.resolve(stored.result);
        }
      }

      if (signal?.aborted) return Promise.reject(abortError());
      validateRawAttachments(rawAttachments,rawFiles);

      const q = getOrCreateQueue(botId);
      if (q.active && q.active.steerable && q.active.acceptingSteers && wantSteer) {
        if (q.active.owner && q.active.owner !== owner) {
          if (!q.active && !q.pending.length && !q.steering) queues.delete(botId);
          return Promise.reject(ownerMismatchError());
        }
      }

      let resolveDeferred,rejectDeferred;
      const promise = new Promise((res,rej) => { resolveDeferred = res; rejectDeferred = rej; });
      // Prevent unhandledRejection when all callers detach before the underlying promise settles.
      promise.catch(() => {});

      const ts = now();
      const listeners = new Set();
      const reusedFiles = Array.isArray(stored?.userMessage?.files) && stored.userMessage.files.length
        ? stored.userMessage.files
        : null;
      const entry = {
        botId,
        requestId,
        revision,
        revisionConflicted:false,
        owner,
        text,
        from,
        at:message?.at,
        rawAttachments,
        rawFiles,
        reusedFiles,
        fingerprint,
        beforeStart,
        execute,
        controller:new AbortController(),
        listeners,
        activeCallers:0,
        status:"queued",
        settled:false,
        userSeq:null,
        userMessage:null,
        createdAt:ts,
        updatedAt:ts,
        promise,
        resolve:resolveDeferred,
        reject:rejectDeferred,
        steerable:wantSteer,
        acceptingSteers:wantSteer,
        steeredInto:null,
        steeredEntries:[],
        pendingSteers:[],
        steerListener:null,
        preAdmitted:null,
        admittedDeferred:makeDeferred(),
        emit(eventName,payload = {}) {
          emitTurn(entry,eventName,payload);
        },
      };

      inFlight.set(key,entry);
      const callerPromise = attachCaller(entry,{ signal,onEvent });
      if (!q.active) {
        q.active = entry;
        entry.status = "running";
        Promise.resolve().then(() => runEntry(q,entry));
      } else if (wantSteer && q.active.steerable) {
        Promise.resolve().then(() => steerOrStart(q,entry));
      } else {
        q.pending.push(entry);
        emitDirect(entry,"progress",{ phase:"queued" });
      }
      return callerPromise;
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function stop(botId,requestId) {
    ensureOpen();
    if (requestId != null && requestId !== "") {
      const entry = inFlight.get(reqKey(botId,String(requestId)));
      if (!entry) return false;
      return cancelEntry(entry);
    }
    const q = queues.get(botId);
    if (!q || !q.active) return false;
    return cancelEntry(q.active);
  }

  function busy(botId) {
    const q = queues.get(botId);
    return Boolean(q && (q.active || q.pending.length > 0 || q.steering > 0));
  }

  function getUnresolvedOperation(botId,requestId) {
    ensureOpen();
    if (journal) {
      const rows = journal.stmts.getUnresolvedOps.all(botId,requestId);
      for (const row of rows) {
        if (row.state === "uncertain" || (row.state === "claimed" && !liveOps.has(opKey(botId,requestId,row.operation_id)))) {
          return {
            operationId:row.operation_id,
            fingerprint:row.fingerprint,
            state:row.state,
            result:parseJson(row.result_json,null),
            createdAt:row.created_at,
            updatedAt:row.updated_at,
          };
        }
      }
      return null;
    }
    const prefix = `${botId}\0${requestId}\0`;
    const matches = [];
    for (const [key,op] of memOps.entries()) {
      if (!key.startsWith(prefix)) continue;
      const operationId = key.slice(prefix.length);
      if (op.state === "uncertain" || (op.state === "claimed" && !liveOps.has(key))) {
        matches.push({
          operationId,
          fingerprint:op.fingerprint,
          state:op.state,
          result:op.result ?? null,
          createdAt:op.createdAt,
          updatedAt:op.updatedAt,
        });
      }
    }
    if (!matches.length) return null;
    matches.sort((a,b) => {
      const pa = a.state === "uncertain" ? 0 : 1;
      const pb = b.state === "uncertain" ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.createdAt - b.createdAt || (a.operationId < b.operationId ? -1 : a.operationId > b.operationId ? 1 : 0);
    });
    return matches[0];
  }

  function updateOperationState(botId,requestId,opId,state,result) {
    const ts = now();
    if (journal) {
      journal.stmts.updateOp.run(state,JSON.stringify(result),ts,botId,requestId,opId);
      return;
    }
    const existing = memOps.get(opKey(botId,requestId,opId));
    if (existing) {
      existing.state = state;
      existing.result = result;
      existing.updatedAt = ts;
    }
  }

  function tryReconcile(botId,requestId,opId,fp,request) {
    if (typeof reconcile !== "function") return null;
    try {
      const recovered = reconcile({ botId,requestId,operationId:opId,fingerprint:fp,request });
      return recovered && typeof recovered === "object" ? recovered : null;
    } catch {
      return null;
    }
  }

  function readExistingOp(botId,requestId,opId) {
    if (journal) {
      const row = journal.stmts.getOp.get(botId,requestId,opId);
      if (!row) return null;
      return {
        operationId:opId,
        fingerprint:row.fingerprint,
        state:row.state,
        result:parseJson(row.result_json,null),
        createdAt:row.created_at,
        updatedAt:row.updated_at,
      };
    }
    const existing = memOps.get(opKey(botId,requestId,opId));
    if (!existing) return null;
    return {
      operationId:opId,
      fingerprint:existing.fingerprint,
      state:existing.state,
      result:existing.result ?? null,
      createdAt:existing.createdAt,
      updatedAt:existing.updatedAt,
    };
  }

  function resolveExistingOp(botId,requestId,opId,row,expectedFp,request) {
    if (!row || row.fingerprint !== expectedFp) return { state:"conflict" };
    if (row.state === "settled") return { state:"settled",result:row.result };
    if (row.state === "uncertain") return { state:"uncertain",result:row.result || uncertainOutcome(opId) };
    if (liveOps.has(opKey(botId,requestId,opId))) return { state:"in_flight" };

    const recovered = tryReconcile(botId,requestId,opId,expectedFp,request);
    if (recovered) {
      updateOperationState(botId,requestId,opId,"settled",recovered);
      return { state:"settled",result:recovered };
    }
    const unc = uncertainOutcome(opId);
    updateOperationState(botId,requestId,opId,"uncertain",unc);
    return { state:"uncertain",result:unc };
  }

  function claim(request,operationId,fingerprint) {
    ensureOpen();
    const botId = String(request?.botId || "");
    const requestId = String(request?.requestId || "");
    const opId = String(operationId || "");
    if (!botId || !requestId || !opId) {
      throw Object.assign(new Error("claim requires botId, requestId and operationId."),{ code:"BOT_BAD_CLAIM" });
    }

    // Reject cancelled or conflicted/stale-revision requests via indexed lookup (zero whole-store reads).
    if (request?.signal?.aborted) {
      return { state:"conflict",reason:"REQUEST_CANCELLED" };
    }
    const liveReq = inFlight.get(reqKey(botId,requestId));
    if (liveReq) {
      if (liveReq.status === "cancelled" || liveReq.controller?.signal?.aborted) {
        return { state:"conflict",reason:"REQUEST_CANCELLED" };
      }
      if (liveReq.revisionConflicted || (request.revision !== undefined && !revisionsEqual(liveReq.revision,request.revision))) {
        return { state:"conflict" };
      }
    } else {
      const storedReq = readStoredRequest(botId,requestId);
      if (storedReq) {
        if (storedReq.status === "cancelled") {
          return { state:"conflict",reason:"REQUEST_CANCELLED" };
        }
        if (storedReq.revisionConflicted || (request.revision !== undefined && !revisionsEqual(storedReq.revision,request.revision))) {
          return { state:"conflict" };
        }
      }
    }

    const fp = operationFingerprint(fingerprint);
    const key = opKey(botId,requestId,opId);

    // 1. If this exact operationId already exists, resolve it directly.
    const existing = readExistingOp(botId,requestId,opId);
    if (existing) {
      return resolveExistingOp(botId,requestId,opId,existing,fp,request);
    }

    // 2. Before inserting a new operation row, check for ANY unresolved operation for (botId, requestId).
    while (true) {
      const unresolved = getUnresolvedOperation(botId,requestId);
      if (!unresolved) break;
      if (unresolved.state === "uncertain") {
        return { state:"uncertain",result:unresolved.result || uncertainOutcome(unresolved.operationId) };
      }
      const recovered = tryReconcile(botId,requestId,unresolved.operationId,unresolved.fingerprint,request);
      if (recovered) {
        updateOperationState(botId,requestId,unresolved.operationId,"settled",recovered);
        if (unresolved.operationId === opId) return { state:"settled",result:recovered };
        continue;
      }
      const unc = uncertainOutcome(unresolved.operationId);
      updateOperationState(botId,requestId,unresolved.operationId,"uncertain",unc);
      return { state:"uncertain",result:unc };
    }

    // 3. No unresolved operations remain: claim the new operation row.
    const ts = now();
    if (journal) {
      const inserted = journal.stmts.insertOp.run(botId,requestId,opId,fp,ts,ts);
      if (inserted.changes === 1) {
        liveOps.add(key);
        return { state:"claimed" };
      }
      const raced = readExistingOp(botId,requestId,opId);
      return resolveExistingOp(botId,requestId,opId,raced,fp,request);
    }

    memOps.set(key,{ fingerprint:fp,state:"claimed",result:null,createdAt:ts,updatedAt:ts });
    liveOps.add(key);
    return { state:"claimed" };
  }

  function settle(request,operationId,result) {
    ensureOpen();
    const botId = String(request?.botId || "");
    const requestId = String(request?.requestId || "");
    const opId = String(operationId || "");
    if (!botId || !requestId || !opId) {
      throw Object.assign(new Error("settle requires botId, requestId and operationId."),{ code:"BOT_BAD_CLAIM" });
    }
    const key = opKey(botId,requestId,opId);
    liveOps.delete(key);
    const ts = now();
    const encoded = JSON.stringify(result ?? null);

    if (journal) {
      const updated = journal.stmts.updateOp.run("settled",encoded,ts,botId,requestId,opId);
      if (updated.changes === 0) {
        journal.stmts.upsertSettledOp.run(botId,requestId,opId,encoded,ts,ts);
      }
      return;
    }
    const existing = memOps.get(key);
    if (existing) {
      existing.state = "settled";
      existing.result = result ?? null;
      existing.updatedAt = ts;
    } else {
      memOps.set(key,{ fingerprint:"",state:"settled",result:result ?? null,createdAt:ts,updatedAt:ts });
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    for (const q of [...queues.values()]) {
      for (const item of [...q.pending]) cancelEntry(item);
      if (q.active) cancelEntry(q.active);
    }
    for (const entry of [...inFlight.values()]) {
      cancelEntry(entry);
    }
    queues.clear();
    inFlight.clear();
    liveOps.clear();
    if (journal) {
      try { journal.db.close(); } catch {}
      journal = null;
    }
  }

  return {
    submit,
    stop,
    busy,
    claim,
    settle,
    getUnresolvedOperation,
    getRequest,
    getRevision,
    checkRevision,
    isRevisionValid,
    invalidateRevision,
    close,
  };
}

module.exports = { createBotRequests };
