"use strict";

// What the embedded browser keeps on disk between runs: each Line's tabs (address, title, icon) and the pages visited lately,
// the newest with a small picture. Incognito windows never come here. A few hundred small records (well under a megabyte)
// plus at most 30 JPEGs of about 20-40 KB each.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const TABS_FILE = "browser-tabs.json";
const RECENT_FILE = "browser-recent.json";
const THUMB_DIR = "browser-thumbs";
const MAX_CONVERSATIONS = 300;
const MAX_TABS = 40;
const MAX_RECENT = 200;
const MAX_THUMBS = 30; // the New Tab page shows 12: older pages keep their address but not their picture
const MAX_TEXT = 300;
const MAX_URL = 4000;
const MAX_FAVICON = 2048;
const SAVE_DELAY_MS = 500;

function keepableUrl(url) {
  const s = String(url || "");
  return s.length <= MAX_URL && /^(?:https?|file):/i.test(s);
}

function visitUrl(url) {
  const s = String(url || "");
  if (s.length > MAX_URL || !/^https?:/i.test(s)) return "";
  return s.replace(/#.*$/, "");
}

function cleanFavicon(raw) {
  const s = String(raw || "");
  return s.length <= MAX_FAVICON && /^(?:https?:|data:image\/)/i.test(s) ? s : "";
}

function cleanText(raw) {
  return String(raw || "").slice(0, MAX_TEXT);
}

function thumbName(url) {
  return `${crypto.createHash("sha1").update(url).digest("hex").slice(0, 24)}.jpg`;
}

function createBrowserMemory({ dir = "", nowFn = Date.now, saveDelayMs = SAVE_DELAY_MS } = {}) {
  const tabsFile = dir ? path.join(dir, TABS_FILE) : "";
  const recentFile = dir ? path.join(dir, RECENT_FILE) : "";
  const thumbDir = dir ? path.join(dir, THUMB_DIR) : "";
  let conversations = null; // conversationId -> { tabs:[{tabId,url,title,favicon}], activeTabId, at }
  let recent = null;        // newest first: [{ url, title, favicon, at, thumb }]
  let dirty = { tabs:false, recent:false };
  let timer = null;

  function readJson(file) {
    if (!file) return null;
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
  }

  function writeJson(file, value) {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, file);
    } catch { /* Remembering is a convenience: a full disk must not break the browser. */ }
  }

  function loadConversations() {
    if (conversations) return conversations;
    conversations = new Map();
    const raw = readJson(tabsFile);
    for (const [id, entry] of Object.entries(raw?.conversations || {})) {
      const tabs = (Array.isArray(entry?.tabs) ? entry.tabs : [])
        .filter(t => t && typeof t.tabId === "string" && t.tabId && keepableUrl(t.url))
        .slice(0, MAX_TABS)
        .map(t => ({ tabId:t.tabId.slice(0, 40), url:String(t.url), title:cleanText(t.title), favicon:cleanFavicon(t.favicon) }));
      if (!tabs.length) continue;
      const activeTabId = tabs.some(t => t.tabId === entry.activeTabId) ? entry.activeTabId : tabs[0].tabId;
      conversations.set(String(id), { tabs, activeTabId, at:Number(entry.at) || 0 });
    }
    return conversations;
  }

  function loadRecent() {
    if (recent) return recent;
    const raw = readJson(recentFile);
    const seen = new Set();
    recent = [];
    for (const item of Array.isArray(raw?.recent) ? raw.recent : []) {
      const url = visitUrl(item?.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      recent.push({ url, title:cleanText(item.title), favicon:cleanFavicon(item.favicon), at:Number(item.at) || 0, thumb:/^[a-f0-9]{24}\.jpg$/.test(item.thumb || "") ? item.thumb : "" });
      if (recent.length >= MAX_RECENT) break;
    }
    return recent;
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (dirty.tabs && conversations) {
      const out = {};
      for (const [id, entry] of conversations) out[id] = entry;
      writeJson(tabsFile, { version:1, conversations:out });
    }
    if (dirty.recent && recent) writeJson(recentFile, { version:1, recent });
    dirty = { tabs:false, recent:false };
  }

  function scheduleSave(kind) {
    if (!dir) return;
    dirty[kind] = true;
    if (timer) return;
    timer = setTimeout(flush, saveDelayMs);
    timer.unref?.();
  }

  // The tabs of one open window, as they are now. A window with no page worth keeping forgets its old list.
  function remember(conversationId, tabs, activeTabId) {
    const id = String(conversationId || "");
    if (!id) return;
    const map = loadConversations();
    const kept = (tabs || [])
      .filter(t => t?.tabId && keepableUrl(t.url))
      .slice(0, MAX_TABS)
      .map(t => ({ tabId:String(t.tabId), url:String(t.url), title:cleanText(t.title), favicon:cleanFavicon(t.favicon) }));
    const before = map.get(id);
    if (!kept.length) {
      if (before) { map.delete(id); scheduleSave("tabs"); }
      return;
    }
    const entry = { tabs:kept, activeTabId:kept.some(t => t.tabId === activeTabId) ? activeTabId : kept[0].tabId, at:before?.at || nowFn() };
    if (before && JSON.stringify(before.tabs) === JSON.stringify(entry.tabs) && before.activeTabId === entry.activeTabId) return;
    entry.at = nowFn();
    map.delete(id);
    map.set(id, entry);
    while (map.size > MAX_CONVERSATIONS) {
      let oldest = null;
      for (const [key, value] of map) if (!oldest || value.at < oldest[1].at) oldest = [key, value];
      map.delete(oldest[0]);
    }
    scheduleSave("tabs");
  }

  function remembered(conversationId) {
    const entry = loadConversations().get(String(conversationId || ""));
    return entry ? { tabs:entry.tabs.map(t => ({ ...t })), activeTabId:entry.activeTabId } : null;
  }

  function forget(conversationId) {
    if (loadConversations().delete(String(conversationId || ""))) scheduleSave("tabs");
  }

  function move(fromId, toId) {
    const map = loadConversations();
    const entry = map.get(String(fromId || ""));
    if (!entry) return;
    map.delete(String(fromId));
    map.set(String(toId), entry);
    scheduleSave("tabs");
  }

  function noteVisit({ url, title = "", favicon = "" } = {}) {
    const key = visitUrl(url);
    if (!key) return;
    const list = loadRecent();
    const idx = list.findIndex(item => item.url === key);
    const old = idx >= 0 ? list.splice(idx, 1)[0] : null;
    list.unshift({ url:key, title:cleanText(title) || old?.title || "", favicon:cleanFavicon(favicon) || old?.favicon || "", at:nowFn(), thumb:old?.thumb || "" });
    for (const dropped of list.splice(MAX_RECENT)) removeThumb(dropped.thumb, list);
    for (const old of list.slice(MAX_THUMBS)) {
      if (!old.thumb) continue;
      const name = old.thumb;
      old.thumb = "";
      removeThumb(name, list);
    }
    scheduleSave("recent");
  }

  function noteDetails({ url, title, favicon } = {}) {
    const key = visitUrl(url);
    const item = key && loadRecent().find(entry => entry.url === key);
    if (!item) return;
    let changed = false;
    if (title && cleanText(title) !== item.title) { item.title = cleanText(title); changed = true; }
    const fav = cleanFavicon(favicon);
    if (fav && fav !== item.favicon) { item.favicon = fav; changed = true; }
    if (changed) scheduleSave("recent");
  }

  function removeThumb(name, still = loadRecent()) {
    if (!name || !thumbDir || still.some(item => item.thumb === name)) return;
    try { fs.rmSync(path.join(thumbDir, name), { force:true }); } catch { /* Already gone. */ }
  }

  function saveThumb(url, jpegBytes) {
    const key = visitUrl(url);
    const item = key && loadRecent().find(entry => entry.url === key);
    if (!item || !thumbDir || !jpegBytes?.length) return false;
    const name = thumbName(key);
    try {
      fs.mkdirSync(thumbDir, { recursive:true });
      fs.writeFileSync(path.join(thumbDir, name), jpegBytes);
    } catch { return false; }
    if (item.thumb !== name) { item.thumb = name; scheduleSave("recent"); }
    return true;
  }

  function list({ limit = 12, thumbs = false } = {}) {
    const n = Math.max(1, Math.min(MAX_RECENT, Number(limit) || 12));
    return loadRecent().slice(0, n).map(item => {
      const out = { url:item.url, title:item.title, favicon:item.favicon, at:item.at };
      if (thumbs && item.thumb && thumbDir) {
        try { out.thumb = `data:image/jpeg;base64,${fs.readFileSync(path.join(thumbDir, item.thumb)).toString("base64")}`; } catch { /* Picture gone: the card shows the site's icon. */ }
      }
      return out;
    });
  }

  function forgetRecent(url) {
    const list = loadRecent();
    const key = visitUrl(url) || String(url || "");
    const idx = list.findIndex(item => item.url === key);
    if (idx < 0) return false;
    const [gone] = list.splice(idx, 1);
    removeThumb(gone.thumb, list);
    scheduleSave("recent");
    return true;
  }

  function clearRecent() {
    const list = loadRecent();
    const count = list.length;
    list.length = 0;
    if (thumbDir) {
      try { fs.rmSync(thumbDir, { recursive:true, force:true }); } catch { /* Best effort. */ }
    }
    scheduleSave("recent");
    return count;
  }

  return { remember, remembered, forget, move, noteVisit, noteDetails, saveThumb, list, forgetRecent, clearRecent, flush, enabled:Boolean(dir) };
}

module.exports = { createBrowserMemory, keepableUrl, visitUrl, TABS_FILE, RECENT_FILE, THUMB_DIR };
