"use strict";
// When PenEcho picks the model itself, which one the model rule gives, and how a Line waits for a model to come back.
// The workflows and Autopilot (autopilot.js) both ask here; nothing here starts a run.
const F = require("../projects/format.js");
const { onlyAsks } = require("../../packages/language/job-kind.js");

      // And when they run out of usage: the next one takes it, or it waits for the first to come back.
const UNKNOWN_RETRY_MS = 15 * 60 * 1000;
// A question about why or what a workflow did is answered, not run: it may name a workflow and still skip the catalog (diagnosticAsk).
const WHY_ASK = /\b(?:why|how come|what (?:is|are|was|does|do|did|made|makes)|which)\b|为什么|为何|为啥|怎么会|是什么|做什么|干什么|なぜ|どうして|왜/i;
const RUN_ASK = new RegExp([
  // English explicit execution imperatives (at clause start, after punctuation, or after and/then)
  String.raw`(?:(?:^|[.!?;:,。！？；：，]\s*)|\b(?:and|then)\s+)(?:please\s+|pls\s+)?(?:run|start|use|summon|convene|hold|launch|kick\s+off|create|make|build|add|set\s*up|do|update)\b`,
  // English explicit desire to execute
  String.raw`\bi\s+(?:want|need|(?:would|'d)\s+like)\s+(?:(?:you|us)\s+)?to\s+(?:run|start|use|summon|convene|hold|launch|kick\s+off|create|make|build|add|set\s*up|do|update)\b`,
  // English modal requests: always match "can/could/would/will we", and match "... you" except polite diagnostic openings
  String.raw`\b(?:can|could|would|will)\s+we\b`,
  String.raw`\b(?:can|could|would|will)\s+you\b(?!\s+(?:(?:please|pls)\s+)?(?:explain|tell\s+(?:me|us)|say|describe|clarify|check|show\s+(?:me|us)|help\s+(?:me|us)\s+understand)\b)`,
  // English suggestions
  String.raw`\blet'?s\b|\bwhy\s+(?:don'?t|not)\b|\b(?:how|what)\s+about\b`,
  // Chinese polite requests except diagnostic openings (请问 / 请(你|您)?(解释|说明|告诉|说说|讲讲|看|查) / 帮(我|忙)(解释|说明|看看|看下|看一下|查|分析|理解|弄清|搞清))
  String.raw`请(?!问|(?:你|您)?(?:解释|说明|告诉|说说|讲讲|看|查))`,
  String.raw`帮(?:我|忙)(?!(?:解释|说明|看看|看下|看一下|查|分析|理解|弄清|搞清))`,
  String.raw`开个|来个`,
  // Chinese execution verbs only as commands (not past-tense diagnostic questions like 为什么启动了工作流？)
  String.raw`(?:(?:^|[.!?;:,。！？；：，]\s*)|(?:请(?:你|您)?|帮(?:我|忙)|去|再|然后|直接|马上|立即|给(?:我|我们)|想|要|可以|能否|能不能))(?:启动|运行|创建|新建|召集)(?!了)`,
].join("|"), "i");
// ---------- Which Asks are chosen for ----------

// Whether a new Ask the person sends from this Line, with no model picked by hand (or explicitly Auto), has its agent chosen here.
function appliesTo(service, doc, { orchAsk = false, byHand = false, explicitAuto = false } = {}) {
  if (byHand || !service?.orchestrator?.autoPreset) return false;
  const front = doc?.front || {};
  if (front.job === "model-prices" || front["orchestrated by"] || front["orchestrated by slug"]) return false;
  return Boolean(explicitAuto || orchAsk || F.isAutopilotLine(front));
}
// A pure question (why / what is / which) with no request wording: the fast path takes it even when it names a workflow.
function diagnosticAsk(text) {
  const t = String(text || "").trim();
  return Boolean(t) && t.length <= 400 && onlyAsks(t) && WHY_ASK.test(t) && !RUN_ASK.test(t);
}
// PenEcho Auto for the request's kind (orchestrator.autoPreset, the one model rule): the models set for it in Settings → Models,
// then the Agent index, then any ready model, and says when every agent is out of usage.
// → { id, name, source, why, limited?, retryAt? }; throws when no agent is left at all.
function pickAgent(service, project, { text = "", make = null, category = "plan", scope = "standard", exclude = [] } = {}) {
  return service.orchestrator.autoPreset(project, { text, make, kind:category, role:category, scope, exclude });
}
const nowOf = service => (typeof service?.now === "function" ? service.now() : Date.now());
// ---------- Waiting for a model to come back ----------

function clearTimer(service, project, slug) {
  const timers = service?.autopilotTimers;
  if (!timers) return false;
  const key = service.key(project, slug), had = timers.has(key);
  clearTimeout(timers.get(key));
  timers.delete(key);
  return had;
}
function enterWait(service, project, slug, { name = "", retryAt = 0, alive = null } = {}) {
  if (alive && !alive()) return false;
  const now = nowOf(service);
  const known = Number(retryAt) > now ? Number(retryAt) : 0;
  const at = known || now + UNKNOWN_RETRY_MS;
  const retryIso = new Date(at).toISOString();
  const clock = new Date(at).toLocaleTimeString([], { hour:"numeric", minute:"2-digit" });
  const who = String(name || "an available model").trim();
  const why = known ? `Waiting for ${who}, back about ${clock}` : `Waiting for ${who}, checking again about ${clock}`;
  if (alive && !alive()) return false;
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"waiting", why, "autopilot retry":retryIso }));
  service.sync?.(project);
  scheduleWake(service, project, slug, at, { retryIso });
  return true;
}
// What a timer does when it goes off: autopilot.js puts its wake() here, so that this file needs nothing of the workflows.
const waking = { wake:async () => false };
function scheduleWake(service, project, slug, at, { retryIso = "" } = {}) {
  const timers = (service.autopilotTimers ||= new Map()), key = service.key(project, slug);
  clearTimeout(timers.get(key));
  const wait = Math.max(1000, Math.min(2 ** 31 - 1, at - nowOf(service)));
  const timer = setTimeout(() => {
    if (timers.get(key) !== timer) return;
    timers.delete(key);
    waking.wake(service, project, slug, { force:true, retryIso }).catch(() => {});
  }, wait);
  timer.unref?.();
  timers.set(key, timer);
}
// Whether the Line rests only until a model is back within its usage: nothing for the person to answer.
const waitsForModel = front => Boolean(front?.["autopilot retry"]) && /^Waiting for /.test(front.why || "");
function waitingStepOf(doc) {
  if (!doc || doc.status !== "waiting" || !waitsForModel(doc.front)) return null;
  const step = doc.steps.findLast(s => F.AGENT_LIKE(s));
  return step && (!step.done || step.off === "stopped") ? step : null;
}

module.exports = { UNKNOWN_RETRY_MS, WHY_ASK, RUN_ASK, appliesTo, diagnosticAsk, pickAgent, nowOf, clearTimer, enterWait, waking, scheduleWake, waitsForModel, waitingStepOf };
