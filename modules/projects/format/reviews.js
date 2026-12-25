"use strict";
// Reviews an Orchestrator had made.
const L = require("../layout.js");
const { KIND_LABELS, safeWords } = require("./words.js");
const { formatFrontLine, splitFront } = require("./front.js");
const { normalizeWho } = require("./steps.js");
const { ORCH_REVIEW_DATA, isUnsent } = require("./step-list.js");
const { updateSteps } = require("./line.js");
const { safeFenceFor } = require("./meta.js");

const ORCH_VERDICT_LABELS = { ready:"Ready", caveats:"Check caveats", fix:"Fix needed", unverified:"Unverified" };
const ORCH_REQ_MARK = { done:"x", partly:"~", missed:" ", extra:"+" };
// An Orchestrator review node stored in lines/<slug>.md right after the Work it reviews, with its full report in works/<slug>/<workId>--review.md.
function orchReviewStep({ workId, who = "", done = false, took = "", off = "", summary = "", slug = "" }) {
  const cleanWork = String(workId || "").trim().toLowerCase();
  const detailLink = slug && cleanWork ? `[Details](${L.detailHref(slug, `${cleanWork}--review`)})` : "";
  const body = [safeWords(String(summary || "").trim()), detailLink, cleanWork ? `<!-- penecho-review-of: ${cleanWork} -->` : ""].filter(Boolean).join("\n\n");
  return {
    kind:"orch-review", num:0, done:Boolean(done), who:normalizeWho(who), took:String(took || "").trim(), when:"", via:"", wait:false,
    ...(off ? { off:String(off).trim().toLowerCase() } : {}),
    reviewOf:cleanWork,
    body,
  };
}
function upsertOrchReviewStep(md, opts = {}) {
  const cleanWork = String(opts.workId || "").trim().toLowerCase();
  if (!cleanWork) return md;
  const next = orchReviewStep({ ...opts, workId:cleanWork });
  return updateSteps(md, steps => {
    const existing = steps.findIndex(s => s.kind === "orch-review" && (s.reviewOf === cleanWork || s.id === `${cleanWork}--review`));
    if (existing >= 0) {
      const target = steps[existing];
      target.who = next.who;
      target.done = next.done;
      target.took = next.took;
      target.off = next.off || "";
      target.reviewOf = cleanWork;
      target.body = next.body;
      return;
    }
    const workIdx = steps.findIndex(s => s.id === cleanWork);
    if (workIdx >= 0) {
      steps.splice(workIdx + 1, 0, next);
      return;
    }
    const at = steps.findIndex(s => isUnsent(s) || (!s.done && s.kind === "merge"));
    steps.splice(at < 0 ? steps.length : at, 0, next);
  });
}
function removeOrchReviewStep(md, workId) {
  const cleanWork = String(workId || "").trim().toLowerCase();
  if (!cleanWork) return md;
  return updateSteps(md, steps => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].kind === "orch-review" && (steps[i].reviewOf === cleanWork || steps[i].id === `${cleanWork}--review`)) {
        steps.splice(i, 1);
      }
    }
  });
}
function renderOrchReviewDetail({ slug, title = "", workId, workLabel = "", state = "done", review = null, reviewPending = null, reviewStopped = null, how = "" }) {
  const cleanWork = String(workId || "").trim().toLowerCase();
  const label = String(workLabel || cleanWork || "Work").trim();
  const info = (state === "reviewing" ? reviewPending : state === "stopped" ? reviewStopped : review) || review || reviewPending || reviewStopped || {};
  const meta = [
    formatFrontLine("line", L.lineFromDetail(slug)),
    formatFrontLine("step", KIND_LABELS["orch-review"]),
    formatFrontLine("kind", "orch-review"),
    formatFrontLine("review of", cleanWork),
    formatFrontLine("state", state),
    info.agent ? formatFrontLine("who", `@${normalizeWho(info.agent)}`) : "",
    info.by ? formatFrontLine("by", info.by) : "",
    info.agent ? formatFrontLine("agent", info.agent) : "",
    info.model ? formatFrontLine("model", info.model) : "",
    info.effort ? formatFrontLine("effort", info.effort) : "",
    info.presetId ? formatFrontLine("preset id", info.presetId) : "",
    info.mode ? formatFrontLine("mode", info.mode) : "",
    review?.verdict ? formatFrontLine("verdict", review.verdict) : "",
    review?.score != null ? formatFrontLine("score", review.score) : "",
    review?.took ? formatFrontLine("took", review.took) : "",
    review?.at ? formatFrontLine("at", review.at) : "",
    review?.ignored ? formatFrontLine("ignored", "yes") : "",
    reviewPending?.startedAt ? formatFrontLine("started at", reviewPending.startedAt) : "",
    reviewStopped?.stopWhy ? formatFrontLine("stop why", reviewStopped.stopWhy) : "",
    reviewStopped?.stoppedAt ? formatFrontLine("stopped at", reviewStopped.stoppedAt) : "",
  ].filter(Boolean).join("\n");
  const modeWord = info.mode === "user" ? "User assigned" : info.mode === "auto" ? "Auto reviewer" : "";
  const sections = [
    `# Orchestrator review of ${label}${title ? `: ${title}` : ""}`,
    `[Back to ${slug}.md](${L.lineFromDetail(slug)})`,
  ];
  const byText = String(info.by || "").trim();
  const escRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const modelText = String(info.model || "").trim();
  const effortText = String(info.effort || "").trim();
  const extraSpecs = [
    modelText && (!byText || !byText.toLowerCase().includes(modelText.toLowerCase())) ? modelText : "",
    effortText && (!byText || !new RegExp(`(?:^|[·\\s(])${escRe(effortText)}\\s+effort(?:$|[·\\s)])`, "i").test(byText)) ? `${effortText} effort` : "",
  ].filter(Boolean);
  const reviewerLine = [byText, ...extraSpecs].filter(Boolean).join(" · ");
  const summaryMeta = [
    reviewerLine ? `**Reviewer:** ${reviewerLine}${modeWord ? ` (${modeWord})` : ""}` : "",
    info.why ? `**Why:** ${info.why}` : "",
  ];
  if (state === "reviewing") {
    summaryMeta.unshift("**Status:** Reviewing…");
    sections.push(summaryMeta.filter(Boolean).join("\n"));
    sections.push(`## Now\n\nReviewing ${label}…`);
  } else if (state === "stopped") {
    const whyLabel = reviewStopped?.stopWhy === "stopped" ? "Stopped by you" : reviewStopped?.stopWhy === "limit" ? "Stopped: usage limit" : "Stopped with an error";
    summaryMeta.unshift(`**Status:** ${whyLabel}`);
    sections.push(summaryMeta.filter(Boolean).join("\n"));
    sections.push(`## Stopped\n\n${safeWords(String(reviewStopped?.reason || whyLabel).trim())}`);
  } else if (review) {
    const verdictLabel = ORCH_VERDICT_LABELS[String(review.verdict || "").toLowerCase()] || "";
    const headline = verdictLabel
      ? (review.verdict === "unverified" ? verdictLabel : review.score != null ? `${verdictLabel} · ${review.score}/5` : verdictLabel)
      : (review.score != null ? `${review.score}/5` : "");
    if (headline) summaryMeta.unshift(`**Verdict:** ${headline}${review.ignored ? " (Ignored in stats)" : ""}`);
    sections.push(summaryMeta.filter(Boolean).join("\n"));
    if (Array.isArray(review.requirements) && review.requirements.length) {
      sections.push(`## What you asked\n\n${review.requirements.map(r => `- [${ORCH_REQ_MARK[r.state] || " "}] ${r.text} (${r.state})`).join("\n")}`);
    }
    const isV2 = review.schema === 2 || "outcome" in review || "verification" in review || "safety" in review;
    const ratingLines = isV2
      ? [["Outcome", review.outcome], ["Verification", review.verification], ["Safety & Scope", review.safety]]
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `- ${k}: ${v === null ? "N/A" : `${v}/5`}`)
      : [["Asked", review.asked], ["Proven", review.proven], ["Safe", review.safe], ["Report", review.report]]
          .filter(([, v]) => typeof v === "number")
          .map(([k, v]) => `- ${k}: ${v}/5`);
    if (ratingLines.length) sections.push(`## Ratings\n\n${ratingLines.join("\n")}`);
    if (Array.isArray(review.findings) && review.findings.length) {
      sections.push(`## Findings\n\n${review.findings.map(f => `- **${f.kind}**${f.where ? ` \`${f.where}\`` : ""}: ${f.detail}`).join("\n")}`);
    }
    if (review.note) sections.push(`## Review note\n\n${safeWords(review.note)}`);
    if (review.notes) sections.push(`## Notes\n\n${safeWords(review.notes)}`);
    if (review.rawOutput) {
      const fence = safeFenceFor(review.rawOutput);
      sections.push(`## Original output\n\n${fence}text\n${String(review.rawOutput).trim()}\n${fence}`);
    }
  }
  const cleanHow = String(how || "").split(/\r?\n/).filter(line => !ORCH_REVIEW_DATA.test(line)).join("\n").trim();
  if (cleanHow) sections.push(`## How it was done\n\n${cleanHow}`);
  const payload = {
    version:1,
    work:cleanWork,
    state,
    ...(review ? { review } : {}),
    ...(reviewPending ? { reviewPending } : {}),
    ...(reviewStopped ? { reviewStopped } : {}),
  };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  sections.push(`<!-- penecho-orch-review: ${safeJson} -->`);
  return `---\n${meta}\n---\n\n${sections.join("\n\n")}\n`;
}
function parseOrchReviewDetail(md) {
  const text = String(md || "");
  const { front } = splitFront(text);
  const matches = [...text.matchAll(/^<!-- penecho-orch-review: (\{.*\}) -->$/gm)];
  const match = matches.at(-1);
  if (!match) return null;
  let data;
  try { data = JSON.parse(match[1]); } catch { return null; }
  if (!data || typeof data !== "object" || !data.work) return null;
  const review = data.review && typeof data.review === "object" ? { ...data.review } : null;
  if (review && /^(?:yes|true)$/i.test(String(front.ignored || ""))) review.ignored = true;
  return {
    version:Number(data.version) || 1,
    work:String(data.work).trim().toLowerCase(),
    state:String(data.state || (review ? "done" : data.reviewPending ? "reviewing" : data.reviewStopped ? "stopped" : "done")),
    review,
    reviewPending:data.reviewPending && typeof data.reviewPending === "object" ? { ...data.reviewPending } : null,
    reviewStopped:data.reviewStopped && typeof data.reviewStopped === "object" ? { ...data.reviewStopped } : null,
    front,
  };
}

module.exports = { orchReviewStep, upsertOrchReviewStep, removeOrchReviewStep, renderOrchReviewDetail, parseOrchReviewDetail };
