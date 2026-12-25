"use strict";
// What a run nobody watches needs (PE-1606), used by Schedules (schedules.js): the old repeat rules as words, spend caps in US$,
// narrower access, and what the agent is told. Work 2's per-Line repeats became schedules; schedules.js moves repeats.json over once.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function clean(value, max) { return String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max); }

// "daily 08:30", "weekdays 9:00", "weekly mon,thu 18:15". Anything else is not a schedule.
function parseRule(text) {
  const words = clean(text, 80).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const time = /^(\d{1,2}):(\d{2})$/.exec(words.at(-1) || "");
  if (!time || Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  const hh = String(Number(time[1])).padStart(2, "0"), mm = time[2];
  const every = words[0];
  if ((every === "daily" || every === "weekdays") && words.length === 2) return { every, days:every === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5], time:`${hh}:${mm}` };
  if (every === "weekly" && words.length === 3) {
    const days = [...new Set(words[1].split(",").map(d => DAYS.indexOf(d.slice(0, 3))))].filter(d => d >= 0).sort((a, b) => a - b);
    return days.length ? { every, days, time:`${hh}:${mm}` } : null;
  }
  return null;
}
function formatRule(rule) {
  if (!rule) return "";
  if (rule.every === "weekly") return `weekly ${rule.days.map(d => DAYS[d]).join(",")} ${rule.time}`;
  return `${rule.every} ${rule.time}`;
}
// The most recent time it was due at or before `now` (local time), looking back at most eight days.
function lastSlot(rule, now = Date.now()) {
  if (!rule) return 0;
  const [h, m] = rule.time.split(":").map(Number);
  for (let back = 0; back <= 8; back++) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); d.setHours(h, m, 0, 0);
    if (d.getTime() <= now && rule.days.includes(d.getDay())) return d.getTime();
  }
  return 0;
}
function nextSlot(rule, now = Date.now()) {
  if (!rule) return 0;
  const [h, m] = rule.time.split(":").map(Number);
  for (let ahead = 0; ahead <= 8; ahead++) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + ahead); d.setHours(h, m, 0, 0);
    if (d.getTime() > now && rule.days.includes(d.getDay())) return d.getTime();
  }
  return 0;
}
const monthOf = (at = Date.now()) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
// A spend cap in US$: a positive number, or none.
function money(value) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(String(value).replace(/^\$/, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : NaN;
}

// A run nobody watches never has Full access where the agent offers a narrower one (agents.js accessOf): Claude Code and Codex
// get Reviewed, dsh its project folders. The other agents take no choice; for them only the rules below hold.
function unwatchedAccess(agent, access) {
  if (access !== "full") return access;
  if (agent === "claude" || agent === "codex") return "reviewed";
  if (agent === "dsh") return "folders";
  return access;
}
// What a scheduled run is told, after what to do. tasksRule: how to hand the person small jobs (format.js TASKS_RULE).
function unwatchedNote({ files = "", embeddedBrowser = false, tasksRule = "" } = {}) {
  return [
    "This run was started by a PenEcho schedule and nobody is watching it.",
    `- Write what you make in ${files || "this Line's files folder"}, and change other files only where this Line's Ask says to.`,
    "- Never push, merge, delete, publish, post, send messages or buy anything, on any site or service. Prepare it and leave the last step to the person.",
    embeddedBrowser ? "- In PenEcho's browser you may open pages and fill in a post, but pressing Post, Send or Submit is refused: when a draft is ready, call hand_over so the person can check and post it." : "",
    "- If you need a permission, a sign-in or a decision you do not have, stop and ask with the question marker rather than working around it.",
    tasksRule ? `- ${tasksRule}` : "",
  ].filter(Boolean).join("\n");
}

module.exports = { unwatchedAccess, unwatchedNote, parseRule, formatRule, lastSlot, nextSlot, money, monthOf, DAYS };
