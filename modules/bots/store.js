"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { writeAtomic } = require("../projects/store.js");
const { loadSqlite } = require("../../packages/platform/sqlite.js");
const Core = require("../../packages/shared/bots-core.js");

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const privateFile = { mode:0o600 };
const INDEX_SCHEMA_VERSION = 2;
const missing = () => Object.assign(new Error("Bot not found."), { code:"BOT_NOT_FOUND",status:404 });
const IMAGE_MIMES = new Map([
  [".png","image/png"],
  [".jpg","image/jpeg"],
  [".jpeg","image/jpeg"],
  [".webp","image/webp"],
  [".gif","image/gif"],
  [".bmp","image/bmp"],
]);

function ensurePrivateFile(filePath) {
  try {
    if (fs.existsSync(filePath) && (fs.statSync(filePath).mode & 0o077)) {
      fs.chmodSync(filePath,0o600);
    }
  } catch { /* Ignore if file was removed or platform lacks POSIX modes. */ }
}

function statLog(log) {
  try {
    const s = fs.statSync(log,{ bigint:true });
    return {
      dev:String(s.dev),
      ino:String(s.ino),
      size:Number(s.size),
      mtimeNs:String(s.mtimeNs),
      ctimeNs:String(s.ctimeNs),
    };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function readSlice(filePath,offset,length) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  const fd = fs.openSync(filePath,"r");
  let pos = 0;
  try {
    while (pos < length) {
      const n = fs.readSync(fd,buf,pos,length - pos,offset + pos);
      if (n <= 0) break;
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return pos === length ? buf : buf.subarray(0,pos);
}

function toRowFields(m) {
  const msgId = typeof m.id === "string" ? m.id : String(m.id ?? "");
  const rev = Number(m.rev) || 0;
  const seq = Number.isFinite(Number(m.seq)) ? Number(m.seq) : 0;
  const at = Number.isFinite(Number(m.at)) ? Number(m.at) : 0;
  const role = typeof m.role === "string" ? m.role : "";
  const fromSrc = typeof m.from === "string" ? m.from : "";
  const requestId = typeof m.requestId === "string" ? m.requestId : "";
  const replyTo = typeof m.replyTo === "string" ? m.replyTo : "";
  const cardType = typeof m.card?.type === "string" ? m.card.type : "";
  const confirmId = cardType === "confirm" && typeof m.card?.confirmId === "string" ? m.card.confirmId : "";
  const confirmDone = cardType === "confirm" && m.card?.done ? String(m.card.done) : "";
  const answeredIds = role === "bot" && Array.isArray(m.answeredIds)
    ? m.answeredIds.filter(x => typeof x === "string" && x)
    : [];
  const rawJson = JSON.stringify(m);
  return { msgId,rev,seq,at,role,fromSrc,requestId,replyTo,cardType,confirmId,confirmDone,answeredIds,rawJson };
}

function shouldReplace(oldRev,oldRawJson,newRev,newRawJson) {
  if (newRev !== oldRev) return newRev > oldRev;
  return newRawJson >= oldRawJson;
}

function openHistoryIndex(root) {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return null;
  const dbPath = path.join(root,"history-index.sqlite");
  try {
    if (!fs.existsSync(dbPath)) {
      const fd = fs.openSync(dbPath,"a",0o600);
      fs.closeSync(fd);
    }
    const db = new sqlite.DatabaseSync(dbPath);
    try {
      db.exec(`
        PRAGMA busy_timeout = 3000;
        PRAGMA synchronous = NORMAL;
      `);
      const versionRow = db.prepare("PRAGMA user_version").get();
      if ((versionRow?.user_version ?? 0) !== INDEX_SCHEMA_VERSION) {
        db.exec(`
          DROP TABLE IF EXISTS bot_message_replies;
          DROP TABLE IF EXISTS bot_messages;
          DROP TABLE IF EXISTS bot_index_meta;
        `);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS bot_index_meta (
          bot_id TEXT PRIMARY KEY,
          exists_flag INTEGER NOT NULL DEFAULT 0,
          dev TEXT NOT NULL DEFAULT '',
          ino TEXT NOT NULL DEFAULT '',
          file_size INTEGER NOT NULL DEFAULT 0,
          valid_offset INTEGER NOT NULL DEFAULT 0,
          mtime_ns TEXT NOT NULL DEFAULT '',
          ctime_ns TEXT NOT NULL DEFAULT '',
          ends_with_newline INTEGER NOT NULL DEFAULT 1,
          last_seq INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS bot_messages (
          bot_id TEXT NOT NULL,
          msg_id TEXT NOT NULL,
          rev INTEGER NOT NULL DEFAULT 0,
          seq INTEGER NOT NULL DEFAULT 0,
          at INTEGER NOT NULL DEFAULT 0,
          role TEXT NOT NULL DEFAULT '',
          from_src TEXT NOT NULL DEFAULT '',
          request_id TEXT NOT NULL DEFAULT '',
          reply_to TEXT NOT NULL DEFAULT '',
          card_type TEXT NOT NULL DEFAULT '',
          confirm_id TEXT NOT NULL DEFAULT '',
          confirm_done TEXT NOT NULL DEFAULT '',
          raw_json TEXT NOT NULL,
          PRIMARY KEY (bot_id, msg_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_messages_at
          ON bot_messages(bot_id, at, msg_id);
        CREATE INDEX IF NOT EXISTS idx_bot_messages_seq
          ON bot_messages(bot_id, seq, msg_id);
        CREATE INDEX IF NOT EXISTS idx_bot_messages_unread
          ON bot_messages(bot_id, seq) WHERE role != 'user';
        CREATE INDEX IF NOT EXISTS idx_bot_messages_confirm
          ON bot_messages(bot_id, confirm_id, seq DESC, msg_id DESC) WHERE card_type = 'confirm';
        CREATE INDEX IF NOT EXISTS idx_bot_messages_pending_confirm
          ON bot_messages(bot_id) WHERE card_type = 'confirm' AND confirm_done = '';
        CREATE INDEX IF NOT EXISTS idx_bot_messages_cloud_user
          ON bot_messages(bot_id, seq, msg_id) WHERE from_src = 'cloud' AND role = 'user';
        CREATE INDEX IF NOT EXISTS idx_bot_messages_bot_reply_to
          ON bot_messages(bot_id, reply_to) WHERE role = 'bot' AND reply_to != '';
        CREATE INDEX IF NOT EXISTS idx_bot_messages_bot_request_id
          ON bot_messages(bot_id, request_id) WHERE role = 'bot' AND request_id != '';

        CREATE TABLE IF NOT EXISTS bot_message_replies (
          bot_id TEXT NOT NULL,
          msg_id TEXT NOT NULL,
          target_id TEXT NOT NULL,
          PRIMARY KEY (bot_id, msg_id, target_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_message_replies_target
          ON bot_message_replies(bot_id, target_id);
        PRAGMA user_version = ${INDEX_SCHEMA_VERSION};
      `);
      ensurePrivateFile(dbPath);
      const stmts = {
        getMeta:db.prepare("SELECT * FROM bot_index_meta WHERE bot_id = ?"),
        upsertMeta:db.prepare(`
          INSERT INTO bot_index_meta (
            bot_id, exists_flag, dev, ino, file_size, valid_offset,
            mtime_ns, ctime_ns, ends_with_newline, last_seq
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(bot_id) DO UPDATE SET
            exists_flag = excluded.exists_flag,
            dev = excluded.dev,
            ino = excluded.ino,
            file_size = excluded.file_size,
            valid_offset = excluded.valid_offset,
            mtime_ns = excluded.mtime_ns,
            ctime_ns = excluded.ctime_ns,
            ends_with_newline = excluded.ends_with_newline,
            last_seq = excluded.last_seq
        `),
        deleteBotMsgs:db.prepare("DELETE FROM bot_messages WHERE bot_id = ?"),
        deleteBotReplies:db.prepare("DELETE FROM bot_message_replies WHERE bot_id = ?"),
        deleteMsgReplies:db.prepare("DELETE FROM bot_message_replies WHERE bot_id = ? AND msg_id = ?"),
        insertMsgReply:db.prepare("INSERT OR IGNORE INTO bot_message_replies (bot_id, msg_id, target_id) VALUES (?, ?, ?)"),
        getMsgMeta:db.prepare("SELECT rev, raw_json FROM bot_messages WHERE bot_id = ? AND msg_id = ?"),
        getMsg:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND msg_id = ?"),
        upsertMsg:db.prepare(`
          INSERT OR REPLACE INTO bot_messages (
            bot_id, msg_id, rev, seq, at, role, from_src, request_id, reply_to,
            card_type, confirm_id, confirm_done, raw_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        allAtAsc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? ORDER BY at ASC, msg_id ASC"),
        lastAtDesc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? ORDER BY at DESC, msg_id DESC LIMIT ?"),
        afterAsc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq > ? ORDER BY seq ASC, msg_id ASC"),
        afterAscLimit:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq > ? ORDER BY seq ASC, msg_id ASC LIMIT ?"),
        afterBeforeAsc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq > ? AND seq < ? ORDER BY seq ASC, msg_id ASC"),
        afterBeforeAscLimit:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq > ? AND seq < ? ORDER BY seq ASC, msg_id ASC LIMIT ?"),
        beforeAsc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq < ? ORDER BY seq ASC, msg_id ASC"),
        beforeDescLimit:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? AND seq < ? ORDER BY seq DESC, msg_id DESC LIMIT ?"),
        allSeqAsc:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? ORDER BY seq ASC, msg_id ASC"),
        allSeqDescLimit:db.prepare("SELECT raw_json FROM bot_messages WHERE bot_id = ? ORDER BY seq DESC, msg_id DESC LIMIT ?"),
        unreadCount:db.prepare("SELECT COUNT(*) AS cnt FROM bot_messages WHERE bot_id = ? AND seq > ? AND role != 'user'"),
        findConfirm:db.prepare(`
          SELECT raw_json FROM bot_messages
           WHERE bot_id = ? AND card_type = 'confirm' AND confirm_id = ?
           ORDER BY seq DESC, msg_id DESC
           LIMIT 1
        `),
        pendingConfirmIds:db.prepare(`
          SELECT request_id, reply_to FROM bot_messages
           WHERE bot_id = ? AND card_type = 'confirm' AND confirm_done = ''
        `),
        unansweredCloud:db.prepare(`
          SELECT u.raw_json
            FROM bot_messages u
           WHERE u.bot_id = ?
             AND u.from_src = 'cloud'
             AND u.role = 'user'
             AND NOT EXISTS (
               SELECT 1 FROM bot_messages b
                WHERE b.bot_id = u.bot_id AND b.role = 'bot' AND b.reply_to = u.msg_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM bot_messages b
                WHERE b.bot_id = u.bot_id AND b.role = 'bot' AND b.request_id = u.msg_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM bot_message_replies r
                WHERE r.bot_id = u.bot_id AND r.target_id = u.msg_id
             )
           ORDER BY u.seq ASC, u.msg_id ASC
        `),
      };
      return { db,stmts,dbPath };
    } catch (err) {
      try { db.close(); } catch {}
      throw err;
    }
  } catch {
    return null;
  }
}

function scopeOf(scope) {
  const kind = scope?.kind;
  if (kind === "all" || kind === "canvases") return { kind,projectId:"" };
  if (kind === "project" && typeof scope.projectId === "string" && scope.projectId.trim()) {
    return { kind,projectId:scope.projectId };
  }
  throw Object.assign(new Error("Choose a bot scope."), { code:"BOT_SCOPE",status:400 });
}

const BOT_ID_RE = /^(?:p-[^/\\:\0]+|canvases|penecho|b-[0-9a-f]{12})$/;
const FILE_ID_RE = /^[0-9a-f-]{36}(?:\.[a-z0-9]{1,10})?$/i;

function createBotStore({ directory, now = Date.now }) {
  const root = path.join(directory,"bots");
  fs.mkdirSync(root,{ recursive:true,mode:0o700 });
  if (fs.statSync(root).mode & 0o077) fs.chmodSync(root,0o700);

  let indexDb = openHistoryIndex(root);
  const memMeta = new Map();
  const memMsgs = new Map();

  function file(id) {
    if (typeof id !== "string" || !BOT_ID_RE.test(id)) throw missing();
    return path.join(root,id+".json");
  }
  function get(id) {
    try { return { pinned:false,...JSON.parse(fs.readFileSync(file(id),"utf8")) }; }
    catch (error) { if (error.code === "ENOENT") throw missing(); throw error; }
  }
  function save(bot) {
    writeAtomic(file(bot.id),JSON.stringify(bot),privateFile);
    return bot;
  }
  function list(projects = []) {
    const bots = Core.defaultsFor(projects).map(bot => {
      if (fs.existsSync(file(bot.id))) return get(bot.id);
      return save({ ...bot,createdAt:now() });
    });
    for (const name of fs.readdirSync(root)) {
      if (/^b-[0-9a-f]{12}\.json$/.test(name)) bots.push(get(name.slice(0,-5)));
    }
    return bots;
  }
  function create({ name,scope,agent = "" }) {
    const time = now();
    const template = Core.defaultsFor([]).find(b => b.id === "penecho");
    return save({ ...template,id:"b-"+crypto.randomBytes(6).toString("hex"),isDefault:false,
      name,scope:scopeOf(scope),agent,createdAt:time,updated:time });
  }
  function update(id,patch) {
    const bot = get(id);
    const next = { ...bot };
    for (const key of ["name","agent","sync","pinned","note","summary","archivedAt","startedAt","readSeq"]) {
      if (Object.hasOwn(patch,key)) next[key] = patch[key];
    }
    if (Object.hasOwn(patch,"scope")) next.scope = scopeOf(patch.scope);
    for (const key of ["notify","askFirst"]) {
      if (patch[key]) next[key] = { ...bot[key],...patch[key] };
    }
    next.updated = patch.updated ?? now();
    next.dirty = patch.dirty ?? (next.sync ? crypto.randomUUID() : "");
    return save(next);
  }

  function decodeMeta(row) {
    if (!row) return null;
    return {
      exists:Boolean(row.exists_flag),
      dev:row.dev || "",
      ino:row.ino || "",
      fileSize:Number(row.file_size) || 0,
      validOffset:Number(row.valid_offset) || 0,
      mtimeNs:row.mtime_ns || "",
      ctimeNs:row.ctime_ns || "",
      endsWithNewline:Boolean(row.ends_with_newline),
      lastSeq:Number(row.last_seq) || 0,
    };
  }

  function readIndexMeta(id) {
    if (indexDb) return decodeMeta(indexDb.stmts.getMeta.get(id));
    return memMeta.get(id) || null;
  }

  function writeIndexMeta(id,meta) {
    if (indexDb) {
      indexDb.stmts.upsertMeta.run(
        id,meta.exists ? 1 : 0,meta.dev,meta.ino,meta.fileSize,meta.validOffset,
        meta.mtimeNs,meta.ctimeNs,meta.endsWithNewline ? 1 : 0,meta.lastSeq
      );
    } else {
      memMeta.set(id,{ ...meta });
    }
  }

  function runTx(fn) {
    if (!indexDb) return fn();
    indexDb.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      indexDb.db.exec("COMMIT");
      return out;
    } catch (err) {
      try { indexDb.db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  function applyRowToIndex(id,fields) {
    if (indexDb) {
      const existing = indexDb.stmts.getMsgMeta.get(id,fields.msgId);
      if (existing && !shouldReplace(Number(existing.rev) || 0,existing.raw_json,fields.rev,fields.rawJson)) {
        return;
      }
      indexDb.stmts.upsertMsg.run(
        id,fields.msgId,fields.rev,fields.seq,fields.at,fields.role,fields.fromSrc,
        fields.requestId,fields.replyTo,fields.cardType,fields.confirmId,fields.confirmDone,fields.rawJson
      );
      indexDb.stmts.deleteMsgReplies.run(id,fields.msgId);
      if (fields.answeredIds?.length) {
        for (const targetId of fields.answeredIds) {
          indexDb.stmts.insertMsgReply.run(id,fields.msgId,targetId);
        }
      }
      return;
    }
    let map = memMsgs.get(id);
    if (!map) {
      map = new Map();
      memMsgs.set(id,map);
    }
    const existing = map.get(fields.msgId);
    if (existing && !shouldReplace(existing.rev,existing.rawJson,fields.rev,fields.rawJson)) {
      return;
    }
    map.set(fields.msgId,fields);
  }

  function parseChunk(buf) {
    const parsed = [];
    let maxSeq = 0;
    const text = buf.toString("utf8");
    for (const line of text.split("\n")) {
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); }
      catch { continue; } // A torn tail may precede a later successful append.
      if (!m || typeof m !== "object") continue;
      const fields = toRowFields(m);
      parsed.push(fields);
      if (fields.seq > maxSeq) maxSeq = fields.seq;
    }
    return { parsed,maxSeq };
  }

  function syncBot(id) {
    const log = file(id)+"l";
    const st = statLog(log);
    const meta = readIndexMeta(id);
    if (!st) {
      const emptyMeta = { exists:false,dev:"",ino:"",fileSize:0,validOffset:0,mtimeNs:"",ctimeNs:"",endsWithNewline:true,lastSeq:0 };
      if (!meta || !meta.exists) return emptyMeta;
      runTx(() => {
        if (indexDb) {
          indexDb.stmts.deleteBotReplies.run(id);
          indexDb.stmts.deleteBotMsgs.run(id);
        } else memMsgs.delete(id);
        writeIndexMeta(id,emptyMeta);
      });
      return emptyMeta;
    }

    if (meta && meta.exists &&
        meta.dev === st.dev && meta.ino === st.ino &&
        meta.fileSize === st.size &&
        meta.mtimeNs === st.mtimeNs && meta.ctimeNs === st.ctimeNs) {
      return meta;
    }

    // Incremental tail read when same file grew.
    if (meta && meta.exists && meta.dev === st.dev && meta.ino === st.ino && st.size > meta.fileSize) {
      const startOffset = Math.min(meta.validOffset,meta.fileSize);
      const buf = readSlice(log,startOffset,st.size - startOffset);
      const endsWithNewline = buf.length > 0 ? buf[buf.length - 1] === 0x0a : meta.endsWithNewline;
      const lastNl = buf.lastIndexOf(0x0a);
      const validOffset = lastNl >= 0 ? startOffset + lastNl + 1 : startOffset;
      const { parsed,maxSeq } = parseChunk(buf);
      const nextMeta = {
        exists:true,
        dev:st.dev,
        ino:st.ino,
        fileSize:st.size,
        validOffset,
        mtimeNs:st.mtimeNs,
        ctimeNs:st.ctimeNs,
        endsWithNewline,
        lastSeq:Math.max(meta.lastSeq,maxSeq),
      };
      runTx(() => {
        for (const fields of parsed) applyRowToIndex(id,fields);
        writeIndexMeta(id,nextMeta);
      });
      return nextMeta;
    }

    // Full rebuild on first load, inode change, truncation, or same-size external rewrite.
    const buf = fs.readFileSync(log);
    const endsWithNewline = buf.length === 0 ? true : buf[buf.length - 1] === 0x0a;
    const lastNl = buf.lastIndexOf(0x0a);
    const validOffset = lastNl >= 0 ? lastNl + 1 : 0;
    const { parsed,maxSeq } = parseChunk(buf);
    const merged = new Map();
    for (const fields of parsed) {
      const old = merged.get(fields.msgId);
      if (!old || shouldReplace(old.rev,old.rawJson,fields.rev,fields.rawJson)) {
        merged.set(fields.msgId,fields);
      }
    }
    const nextMeta = {
      exists:true,
      dev:st.dev,
      ino:st.ino,
      fileSize:st.size,
      validOffset,
      mtimeNs:st.mtimeNs,
      ctimeNs:st.ctimeNs,
      endsWithNewline,
      lastSeq:maxSeq,
    };
    runTx(() => {
      if (indexDb) {
        indexDb.stmts.deleteBotReplies.run(id);
        indexDb.stmts.deleteBotMsgs.run(id);
        for (const fields of merged.values()) {
          indexDb.stmts.upsertMsg.run(
            id,fields.msgId,fields.rev,fields.seq,fields.at,fields.role,fields.fromSrc,
            fields.requestId,fields.replyTo,fields.cardType,fields.confirmId,fields.confirmDone,fields.rawJson
          );
          if (fields.answeredIds?.length) {
            for (const targetId of fields.answeredIds) {
              indexDb.stmts.insertMsgReply.run(id,fields.msgId,targetId);
            }
          }
        }
      } else {
        memMsgs.set(id,merged);
      }
      writeIndexMeta(id,nextMeta);
    });
    return nextMeta;
  }

  function getIndexedMessage(id,messageId) {
    if (typeof messageId !== "string" || !messageId) return null;
    if (indexDb) {
      const row = indexDb.stmts.getMsg.get(id,messageId);
      return row ? JSON.parse(row.raw_json) : null;
    }
    const fields = memMsgs.get(id)?.get(messageId);
    return fields ? JSON.parse(fields.rawJson) : null;
  }

  function append(id,message) {
    const bot = get(id);
    const meta = syncBot(id);
    const log = file(id)+"l";
    const row = { id:message.id || crypto.randomUUID(),rev:message.rev ?? 0,seq:meta.lastSeq+1,
      at:message.at ?? now(),role:message.role,from:message.from || "computer",text:message.text || "" };
    if (typeof message.requestId === "string" && message.requestId) row.requestId = message.requestId;
    if (typeof message.replyTo === "string" && message.replyTo) row.replyTo = message.replyTo;
    if (Array.isArray(message.answeredIds) && message.answeredIds.length) {
      const ids = [...new Set(message.answeredIds.filter(x => typeof x === "string" && x))];
      if (ids.length) row.answeredIds = ids;
    }
    if (Array.isArray(message.attachments) && message.attachments.length) row.attachments = message.attachments.filter(name=>typeof name === "string");
    if (Array.isArray(message.files) && message.files.length) {
      const files = message.files
        .filter(f => f && typeof f.id === "string" && typeof f.name === "string")
        .map(f => ({
          id:f.id,
          name:f.name,
          image:Boolean(f.image),
          ...(typeof f.mime === "string" && f.mime ? { mime:f.mime } : {}),
          ...(typeof f.owner === "string" && f.owner ? { owner:f.owner } : {}),
          ...(typeof f.requestId === "string" && f.requestId ? { requestId:f.requestId } : {}),
        }));
      if (files.length) row.files = files;
    }
    if (message.card) row.card = message.card;

    const existing = getIndexedMessage(id,row.id);
    if (existing && (existing.rev || 0) >= (row.rev || 0)) return existing;

    const separator = meta.exists && meta.fileSize > 0 && !meta.endsWithNewline ? "\n" : "";
    const payload = separator + JSON.stringify(row) + "\n";
    const payloadBytes = Buffer.byteLength(payload,"utf8");
    fs.appendFileSync(log,payload,privateFile);
    const nextStat = statLog(log);
    if (nextStat &&
        (!meta.exists || (meta.dev === nextStat.dev && meta.ino === nextStat.ino)) &&
        nextStat.size === meta.fileSize + payloadBytes) {
      const fields = toRowFields(row);
      const nextMeta = {
        exists:true,
        dev:nextStat.dev,
        ino:nextStat.ino,
        fileSize:nextStat.size,
        validOffset:nextStat.size,
        mtimeNs:nextStat.mtimeNs,
        ctimeNs:nextStat.ctimeNs,
        endsWithNewline:true,
        lastSeq:Math.max(meta.lastSeq,fields.seq),
      };
      runTx(() => {
        applyRowToIndex(id,fields);
        writeIndexMeta(id,nextMeta);
      });
    } else {
      syncBot(id);
    }
    update(id,{ startedAt:bot.startedAt || row.at });
    return row;
  }

  const decodeRows = rows => rows.map(r => JSON.parse(r.raw_json));
  const bySeqAsc = (a,b) => a.seq - b.seq || (a.msgId < b.msgId ? -1 : a.msgId > b.msgId ? 1 : 0);
  const byAtAsc = (a,b) => a.at - b.at || (a.msgId < b.msgId ? -1 : a.msgId > b.msgId ? 1 : 0);

  function messages(id,{ after,limit,beforeSeq } = {}) {
    get(id);
    syncBot(id);
    if (limit != null && limit <= 0) return [];
    if (indexDb) {
      const s = indexDb.stmts;
      if (after != null) {
        // Sequence cursors must not jump over messages with older remote clocks.
        if (beforeSeq != null) {
          return decodeRows(limit == null ? s.afterBeforeAsc.all(id,after,beforeSeq) : s.afterBeforeAscLimit.all(id,after,beforeSeq,limit));
        }
        return decodeRows(limit == null ? s.afterAsc.all(id,after) : s.afterAscLimit.all(id,after,limit));
      }
      if (beforeSeq != null) {
        if (limit == null) return decodeRows(s.beforeAsc.all(id,beforeSeq));
        return decodeRows(s.beforeDescLimit.all(id,beforeSeq,limit)).reverse();
      }
      if (limit == null) return decodeRows(s.allAtAsc.all(id));
      return decodeRows(s.lastAtDesc.all(id,limit)).reverse();
    }
    const items = [...(memMsgs.get(id)?.values() || [])];
    if (after != null) {
      const filtered = items
        .filter(m => m.seq > after && (beforeSeq == null || m.seq < beforeSeq))
        .sort(bySeqAsc);
      const sliced = limit == null ? filtered : filtered.slice(0,limit);
      return sliced.map(m => JSON.parse(m.rawJson));
    }
    if (beforeSeq != null) {
      const filtered = items.filter(m => m.seq < beforeSeq).sort(bySeqAsc);
      const sliced = limit == null ? filtered : filtered.slice(Math.max(0,filtered.length - limit));
      return sliced.map(m => JSON.parse(m.rawJson));
    }
    const sorted = items.sort(byAtAsc);
    const sliced = limit == null ? sorted : sorted.slice(Math.max(0,sorted.length - limit));
    return sliced.map(m => JSON.parse(m.rawJson));
  }

  function recentMessages(id,{ beforeSeq,limit } = {}) {
    get(id);
    syncBot(id);
    if (limit != null && limit <= 0) return [];
    if (indexDb) {
      const s = indexDb.stmts;
      if (beforeSeq != null) {
        if (limit == null) return decodeRows(s.beforeAsc.all(id,beforeSeq));
        return decodeRows(s.beforeDescLimit.all(id,beforeSeq,limit)).reverse();
      }
      if (limit == null) return decodeRows(s.allSeqAsc.all(id));
      return decodeRows(s.allSeqDescLimit.all(id,limit)).reverse();
    }
    const items = [...(memMsgs.get(id)?.values() || [])]
      .filter(m => beforeSeq == null || m.seq < beforeSeq)
      .sort(bySeqAsc);
    const sliced = limit == null ? items : items.slice(Math.max(0,items.length - limit));
    return sliced.map(m => JSON.parse(m.rawJson));
  }

  function getMessage(id,messageId) {
    get(id);
    syncBot(id);
    return getIndexedMessage(id,messageId);
  }

  function findConfirmMessage(id,confirmId) {
    get(id);
    syncBot(id);
    if (typeof confirmId !== "string" || !confirmId) return null;
    if (indexDb) {
      const row = indexDb.stmts.findConfirm.get(id,confirmId);
      return row ? JSON.parse(row.raw_json) : null;
    }
    let best = null;
    for (const m of memMsgs.get(id)?.values() || []) {
      if (m.cardType === "confirm" && m.confirmId === confirmId) {
        if (!best || m.seq > best.seq || (m.seq === best.seq && m.msgId > best.msgId)) best = m;
      }
    }
    return best ? JSON.parse(best.rawJson) : null;
  }

  function lastSeq(id) {
    get(id);
    return syncBot(id).lastSeq;
  }

  function pendingConfirmRequestIds(id) {
    get(id);
    syncBot(id);
    const ids = new Set();
    if (indexDb) {
      for (const row of indexDb.stmts.pendingConfirmIds.all(id)) {
        if (row.request_id) ids.add(row.request_id);
        if (row.reply_to) ids.add(row.reply_to);
      }
      return [...ids];
    }
    for (const m of memMsgs.get(id)?.values() || []) {
      if (m.cardType === "confirm" && !m.confirmDone) {
        if (m.requestId) ids.add(m.requestId);
        if (m.replyTo) ids.add(m.replyTo);
      }
    }
    return [...ids];
  }

  function unansweredCloudUserMessages(id) {
    get(id);
    syncBot(id);
    if (indexDb) {
      return decodeRows(indexDb.stmts.unansweredCloud.all(id));
    }
    const items = [...(memMsgs.get(id)?.values() || [])];
    const answered = new Set();
    for (const m of items) {
      if (m.role === "bot") {
        if (m.replyTo) answered.add(m.replyTo);
        if (m.requestId) answered.add(m.requestId);
        if (m.answeredIds?.length) {
          for (const tid of m.answeredIds) answered.add(tid);
        }
      }
    }
    return items
      .filter(m => m.fromSrc === "cloud" && m.role === "user" && !answered.has(m.msgId))
      .sort(bySeqAsc)
      .map(m => JSON.parse(m.rawJson));
  }

  function markRead(id,seq) {
    const bot = get(id);
    const last = syncBot(id).lastSeq;
    const readSeq = Math.min(last,seq ?? last);
    return readSeq > bot.readSeq ? update(id,{ readSeq }) : bot;
  }

  function unread(id) {
    const { readSeq } = get(id);
    syncBot(id);
    if (indexDb) {
      const row = indexDb.stmts.unreadCount.get(id,readSeq);
      return Number(row?.cnt) || 0;
    }
    let count = 0;
    for (const m of memMsgs.get(id)?.values() || []) {
      if (m.seq > readSeq && m.role !== "user") count++;
    }
    return count;
  }

  function close() {
    if (indexDb) {
      const db = indexDb.db;
      indexDb = null;
      try { db.close(); } catch {}
    }
  }

  function importAssistant(assistantDirectory,projects) {
    const marker = path.join(root,".assistant-imported");
    if (fs.existsSync(marker)) return;
    list(projects);
    for (const bot of Core.defaultsFor(projects)) {
      if (bot.scope.kind === "canvases") continue;
      const scope = bot.scope.projectId;
      const owners = [""];
      if (Core.syncable(bot,projects)) owners.push(Core.projectsOf(bot,projects)[0].cloud.owner);
      const turns = new Map();
      for (const owner of owners) {
        const key = hash(JSON.stringify([scope,owner]));
        const source = path.join(assistantDirectory,key+".json");
        if (!fs.existsSync(source)) continue;
        const data = JSON.parse(fs.readFileSync(source,"utf8"));
        for (const turn of data.turns || []) turns.set(turn.id,turn);
      }
      if (!turns.size) continue;
      const empty = !lastSeq(bot.id);
      for (const turn of [...turns.values()].sort((a,b) => a.at-b.at)) {
        // Paired deterministic UUIDs keep the question first at equal times and
        // make retry safe if the process stops before the marker is written.
        const h = hash(JSON.stringify([scope,turn.id]));
        const prefix = h.slice(0,8)+"-"+h.slice(8,12)+"-8"+h.slice(13,16)+"-a"+h.slice(17,20)+"-"+h.slice(20,31);
        const at = turn.at || now();
        append(bot.id,{ id:prefix+"0",at,role:"user",text:turn.question });
        append(bot.id,{ id:prefix+"1",at,role:"bot",text:turn.answer });
      }
      if (empty) markRead(bot.id);
    }
    writeAtomic(marker,String(now()),privateFile);
  }
  function attachmentDir(id) {
    file(id);
    const base = path.join(root,"attachments");
    fs.mkdirSync(base,{ recursive:true,mode:0o700 });
    if (fs.statSync(base).mode & 0o077) fs.chmodSync(base,0o700);
    const dir = path.join(base,id);
    fs.mkdirSync(dir,{ recursive:true,mode:0o700 });
    if (fs.statSync(dir).mode & 0o077) fs.chmodSync(dir,0o700);
    return dir;
  }
  function saveAttachment(id,{ name,data,owner,requestId }) {
    const dir = attachmentDir(id);
    const rawExt = path.extname(String(name || "")).toLowerCase();
    const ext = /^\.[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : "";
    const mime = IMAGE_MIMES.get(ext) || "";
    const fileId = crypto.randomUUID() + ext;
    const full = path.join(dir,fileId);
    fs.writeFileSync(full,Buffer.from(String(data || ""),"base64"),privateFile);
    const meta = {
      id:fileId,
      name:String(name || fileId),
      image:Boolean(mime),
      mime:mime || "application/octet-stream",
      ...(typeof owner === "string" && owner ? { owner } : {}),
      ...(typeof requestId === "string" && requestId ? { requestId } : {}),
    };
    writeAtomic(full + ".meta.json",JSON.stringify(meta),privateFile);
    return meta;
  }
  function attachmentPath(id,fileId) {
    if (typeof id !== "string" || !BOT_ID_RE.test(id)) return null;
    if (typeof fileId !== "string" || !FILE_ID_RE.test(fileId)) return null;
    const expectedDir = path.resolve(root,"attachments",id);
    const full = path.resolve(expectedDir,fileId);
    if (path.dirname(full) !== expectedDir) return null;
    let stat;
    try { stat = fs.lstatSync(full); }
    catch { return null; }
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
    return full;
  }
  function getAttachment(id,fileId) {
    const full = attachmentPath(id,fileId);
    if (!full) return null;
    const ext = path.extname(fileId).toLowerCase();
    const fallbackMime = IMAGE_MIMES.get(ext) || "";
    const fallback = {
      id:fileId,
      name:fileId,
      image:Boolean(fallbackMime),
      mime:fallbackMime || "application/octet-stream",
    };
    const metaPath = full + ".meta.json";
    try {
      const mstat = fs.lstatSync(metaPath);
      if (!mstat.isSymbolicLink() && mstat.isFile()) {
        const parsed = JSON.parse(fs.readFileSync(metaPath,"utf8"));
        if (parsed && typeof parsed === "object" && parsed.id === fileId) {
          return {
            id:fileId,
            name:typeof parsed.name === "string" && parsed.name ? parsed.name : fileId,
            image:Boolean(parsed.image),
            mime:typeof parsed.mime === "string" && parsed.mime ? parsed.mime : fallback.mime,
            ...(typeof parsed.owner === "string" && parsed.owner ? { owner:parsed.owner } : {}),
            ...(typeof parsed.requestId === "string" && parsed.requestId ? { requestId:parsed.requestId } : {}),
            path:full,
          };
        }
      }
    } catch { /* Fall back to derived metadata for legacy attachments. */ }
    return { ...fallback,path:full };
  }
  function resolveAttachment(id,fileId,{ owner,requestId } = {}) {
    const meta = getAttachment(id,fileId);
    if (!meta) return null;
    if (owner !== undefined && (meta.owner || "") !== (owner || "")) return null;
    if (requestId !== undefined && (meta.requestId || "") !== (requestId || "")) return null;
    return meta;
  }
  function readAttachment(id,fileId) {
    file(id);
    const full = attachmentPath(id,fileId);
    if (!full) return null;
    try {
      const buffer = fs.readFileSync(full);
      const ext = path.extname(fileId).toLowerCase();
      const mime = IMAGE_MIMES.get(ext) || "";
      return { buffer,image:Boolean(mime),mime:mime || "application/octet-stream" };
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  return { list,get,create,update,archive:id => update(id,{ archivedAt:now() }),
    restore:id => update(id,{ archivedAt:0 }),append,messages,markRead,unread,importAssistant,
    getMessage,findConfirmMessage,lastSeq,pendingConfirmRequestIds,recentMessages,unansweredCloudUserMessages,close,
    saveAttachment,readAttachment,attachmentPath,getAttachment,resolveAttachment };
}
module.exports = { createBotStore };
