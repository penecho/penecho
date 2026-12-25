"use strict";
// The status a Line's file shows.
const { isOutdated } = require("./words.js");

function statusBlock(doc, trunk) {
  // A background Orchestrator review is not the Line's own work: the service reads the current step the same way (service.js curIndex).
  const cur = doc.steps.find(s => !s.done && s.kind !== "orch-review"), who = cur?.who && cur.who !== "you" ? ` · @${cur.who}` : "", status = doc.status, label = cur?.label || "", why = doc.front.why;
  const head = isOutdated(doc) ? "Outdated and archived: no longer valid, or replaced by newer work" : status === "landed" ? `Landed on ${trunk || "main"}${doc.front.commit ? ` as ${doc.front.commit}` : ""}` : status === "closed" ? "Closed" : status === "done" ? (doc.front.commit ? `Merged into ${doc.front.base || trunk || "main"} as ${doc.front.commit}` : "Done, in the docs folder")
    : status === "not-started" ? "Not started" : status === "ready" ? `Finished. The changes are on ${doc.front.branch || "their branch"}, not merged` : status === "waiting" ? ((doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) ? `${label || "This"} is waiting on parent` : `${label || "This"} needs you`) : status === "stopped" ? `${label || "This"} stopped${who}` : status === "notes" ? "Notes and drawings, nothing sent to an agent" : `Working on ${label}${who}`;
  return `<!-- status: PenEcho keeps this current -->\n> [!status] ${head}${why && ["waiting", "stopped"].includes(status) ? `\n> ${why}` : ""}\n<!-- /status -->`;
}
function replaceStatus(md, block) {
  if (/<!-- status:[\s\S]*?<!-- \/status -->/.test(md)) return md.replace(/<!-- status:[\s\S]*?<!-- \/status -->/, () => block);
  const heading = md.match(/^# .*$/m);
  return heading ? md.replace(heading[0], () => `${heading[0]}\n\n${block}`) : `${block}\n\n${md}`;
}

module.exports = { statusBlock, replaceStatus };
