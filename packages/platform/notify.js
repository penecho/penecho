"use strict";

// A Line that needs the person says so through the desktop app. The server runs in a process of its own there, so the
// only way to a system notification is the link Node keeps with the app (desktop-link.js). The command line, Cloud and
// tests have no such link: here this is only a quiet false.
const DesktopLink = require("./desktop-link.js");

const DEDUPE_MS = 60_000;
const MAX_TITLE = 200;
const MAX_BODY = 1_000;
const MAX_SEGMENT = 200;
const MAX_KIND = 60;
const MAX_KEYS = 500;

// The same Line may finish, fail, need an answer and reach its cap in one breath; each kind speaks once a minute.
const sent = new Map();
// A new app connection is a new audience: a desktop started again is told again.
let bound = null;

function text(value, most) {
  return typeof value === "string" ? value.trim().slice(0, most) : "";
}

function prune(now) {
  if (sent.size < MAX_KEYS) return;
  for (const [key, at] of sent) if (now - at >= DEDUPE_MS) sent.delete(key);
}

/**
 * notifyPerson({ title, body, projectId, slug, kind }) -> boolean
 * True only when the app was told now. false without a desktop link, for an incomplete request, for a repeat of the
 * same projectId+slug+kind within 60 seconds, or when the link could not carry it. Never throws.
 */
function notifyPerson(request) {
  try {
    const title = text(request?.title, MAX_TITLE),
      body = text(request?.body, MAX_BODY),
      projectId = text(request?.projectId, MAX_SEGMENT),
      slug = text(request?.slug, MAX_SEGMENT),
      kind = text(request?.kind, MAX_KIND);
    // Clicking a notification must be able to open the Line, so both parts of its route are required.
    if (!title || !projectId || !slug) return false;
    const link = DesktopLink.active();
    if (!link) { bound = null; return false; }
    if (link !== bound) { sent.clear(); bound = link; }
    const now = Date.now(), key = `${projectId}\u0000${slug}\u0000${kind}`, last = sent.get(key);
    if (last !== undefined && now - last < DEDUPE_MS) return false;
    if (link.notify("notify", { title, body, projectId, slug, kind }) === false) return false;
    sent.set(key, now);
    prune(now);
    return true;
  } catch {
    // A notification is a courtesy: no Line may fail because one could not be shown.
    return false;
  }
}

module.exports = { notifyPerson, DEDUPE_MS };
