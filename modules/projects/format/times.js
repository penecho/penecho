"use strict";
// Times as a Line's file writes them.

function nowLabel(at = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
// "2026-11-12 09:30", as PenEcho writes times in a line (local time), to a moment. 0 when it is not one.
function labelTime(label) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(String(label || ""));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;
}
function archiveTime(front, mtime) {
  // A legacy "landed" date records a merge into the Archive. Closed Lines may still have an earlier finish or merge date.
  const stored = front?.["archived at"] || "";
  return (/^\d{4}-\d\d-\d\dT/.test(stored) ? Date.parse(stored) : 0) ||
    (String(front?.status || "").toLowerCase() === "landed" ? labelTime(front.landed) : 0) ||
    (Number.isFinite(mtime) && mtime > 0 ? Math.trunc(mtime) : 0) || labelTime(front?.created);
}

module.exports = { nowLabel, labelTime, archiveTime };
