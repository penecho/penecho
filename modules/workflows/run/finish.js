"use strict";
// A run that is over, or put aside because the person asked for something else.
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const WorkflowContract = require("../workflow-contract.js");
const { parseWorkflowFront, writeWorkFront } = require("./front.js");
const { clearRetryTimer } = require("./timer.js");
const { stateOf } = require("./state.js");
const { nextButtons, resultStep } = require("./result.js");

function pauseRun(service, project, slug, reason = "", { loopId = "", round = 0 } = {}) {
  clearRetryTimer(service, project, slug);
  const md = F.setFront(service.readDoc(project, slug), {
    status:"waiting",
    why:reason || "Workflow paused",
    "workflow state":"paused",
    "workflow retry":null,
    "workflow wait":null,
    "workflow stop":null,
    "workflow panel":null,
    ...(reason ? { "workflow note":reason } : {}),
    ...(loopId ? { "workflow loop":loopId } : {}),
    ...(round > 0 ? { "workflow round":String(round) } : {}),
  });
  service.writeDoc(project, slug, md);
  WorkflowContract.syncContract(service, project, slug, F.parseLine(md), null, {
    state:"paused",
    activeWorkId:"",
    activeDispatchId:"",
    stalledReason:"",
  });
  service.sync(project);
}
function finalizeRun(service, project, slug, doc, runState, { finalState = "done", reason = "", skipNextButtons = false } = {}) {
  const wfStore = service.workflows;
  const rules = wfStore?.getRules?.() || Workflows.DEFAULT_RULES;
  const md = F.setFront(service.readDoc(project, slug), {
    "workflow state":finalState,
    "workflow retry":null,
    "workflow wait":null,
    "workflow stop":null,
    "workflow panel":null,
    ...(reason ? { "workflow note":reason } : {}),
  });
  service.writeDoc(project, slug, md);

  // Recompute state with finalState, preserve final state on this run's latest Work for historical reconstruction,
  // and attach computed Next buttons onto the result Work's detail file.
  const freshDoc = F.parseLine(md);
  const finalRun = stateOf(freshDoc, { service, project, slug });
  WorkflowContract.syncContract(service, project, slug, freshDoc, finalRun || runState, {
    state:finalState === "stopped" ? "stopped" : "done",
    activeWorkId:"",
    activeDispatchId:"",
    stalledReason:"",
  });
  if (finalRun && (finalState === "done" || finalState === "stopped")) {
    const lastRunWork = [...(finalRun.worksByStep?.values() || [])]
      .filter(w => w && w.off !== "discarded")
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .at(-1);
    if (lastRunWork) {
      const lastRel = service.stepDetail(project, slug, lastRunWork);
      if (lastRel && service.store.exists(project, lastRel)) {
        writeWorkFront(service, project, lastRel, { "workflow final":finalState });
      }
    }
  }
  if (!skipNextButtons && finalRun && finalRun.workflow) {
    const resWork = resultStep(freshDoc, finalRun);
    if (resWork) {
      const rel = service.stepDetail(project, slug, resWork);
      if (rel && service.store.exists(project, rel)) {
        const btns = nextButtons(freshDoc, finalRun, {
          rules,
          fullPath:r => service.store.place(project, r),
        });
        if (btns.length) {
          writeWorkFront(service, project, rel, { next:JSON.stringify(btns) });
        }
      }
    }
  }
  service.sync(project);
}
function settleSuperseded(service, project, slug, doc) {
  if (!service?.workflows || !doc) return doc;
  const header = parseWorkflowFront(doc.front);
  if (!header || (header.state !== "running" && header.state !== "waiting" && header.state !== "paused")) return doc;
  const preState = stateOf(doc, { service, project, slug });
  if (!preState?.superseded) return doc;
  clearRetryTimer(service, project, slug);
  finalizeRun(service, project, slug, doc, preState, { finalState:preState.state || "done", skipNextButtons:true });
  return F.parseLine(service.readDoc(project, slug));
}
// Settle a paused workflow (e.g. a loop paused after max rounds) as finished when the person
// sends a new request without clicking "Run more rounds" or "Finish as-is".
function settlePausedForNewAsk(service, project, slug) {
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const header = parseWorkflowFront(doc.front);
  if (!header || header.state !== "paused") return false;
  clearRetryTimer(service, project, slug);
  const runState = service?.workflows ? stateOf(doc, { service, project, slug }) : null;
  if (runState) {
    finalizeRun(service, project, slug, doc, runState, { finalState:"done", skipNextButtons:true });
  } else {
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
      "workflow state":"done",
      "workflow retry":null,
      "workflow wait":null,
      "workflow stop":null,
      "workflow panel":null,
    }));
  }
  const freshMd = service.readDoc(project, slug);
  const freshDoc = F.parseLine(freshMd);
  const patch = { "workflow note":null };
  if (freshDoc.status === "waiting") {
    patch.status = "done";
    patch.why = null;
  }
  service.writeDoc(project, slug, F.setFront(freshMd, patch));
  service.sync(project);
  return true;
}

module.exports = { pauseRun, finalizeRun, settleSuperseded, settlePausedForNewAsk };
