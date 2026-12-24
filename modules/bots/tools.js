"use strict";
const { projectsOf,CONFIRM } = require("../../packages/shared/bots-core.js");
const { find } = require("../projects/find.js");
const { setFront } = require("../projects/format.js");
const { normalizeWhen, MIN_INTERVAL } = require("../schedules/schedules.js");
const actions = ["overview","line","work","create-line","start-line","add-task","steer","answer","reply","stop","retry","review","todo","status","rename"];
const dispatchActions = ["create-line","add-task","steer"];
const routineActions = ["list","create","update","off","on","remove","run"];
const watchActions = ["list","create","update","off","on","report"];
const canvasActions = ["list","open","draw","explain"];
const WATCH_MIN_MINUTES = 1;
const WATCH_MAX_MINUTES = 1440;
const WHEN_EVERY = new Set(["manual","hour","day","weekdays","weekly","interval","once","minutes"]);
const WHEN_KEYS = new Set(["every","time","minute","minutes","days","at"]);
const OVERVIEW_LIMIT = 40;
const OVERVIEW_MAX_LIMIT = 80;
const LINE_STEPS_LIMIT = 16;
const WORK_RESULT_LIMIT = 12000;
const FIND_LINES_LIMIT = 12;
const FIND_HITS_PER_LINE = 3;
const refNumber = ref => {
  const m = /-(\d+)$/.exec(String(ref || ""));
  return m ? Number(m[1]) : 0;
};
function compactOverview(project,result,service,requestedLimit) {
  if (!Array.isArray(result?.lines)) return result;
  const atById = new Map();
  if (typeof service?.stateOf === "function") {
    try {
      const st = service.stateOf(project) || {};
      for (const l of [...(st.lines || []),...(st.backlog || []),...(st.landed || [])]) {
        const at = Number(l?.lastActivityAt || l?.updatedAt || l?.statusAt || l?.at || l?.createdAt) || 0;
        if (l?.id && at > (atById.get(l.id) || 0)) atById.set(l.id,at);
      }
    } catch { /* Fall back to ref order when stateOf is unavailable. */ }
  }
  const urgent = l => (l.running || l.questions?.length ? 1 : 0);
  const sorted = [...result.lines].sort((a,b) =>
    urgent(b) - urgent(a) ||
    (atById.get(b.line) || 0) - (atById.get(a.line) || 0) ||
    refNumber(b.ref) - refNumber(a.ref)
  );
  const limit = Math.min(OVERVIEW_MAX_LIMIT,Math.max(1,Math.trunc(Number(requestedLimit)) || OVERVIEW_LIMIT));
  if (sorted.length <= limit) return { ...result,lines:sorted };
  return {
    ...result,
    lines:sorted.slice(0,limit),
    total:sorted.length,
    shown:limit,
    truncated:true,
    note:"Showing active and newest Tasks. Use find to search older Tasks, or pass status to filter."
  };
}
function compactLine(result) {
  if (!Array.isArray(result?.steps) || result.steps.length <= LINE_STEPS_LIMIT) return result;
  const keepHead = 2, keepTail = LINE_STEPS_LIMIT - keepHead;
  return {
    ...result,
    steps:[
      ...result.steps.slice(0,keepHead),
      { omitted:result.steps.length - LINE_STEPS_LIMIT,note:"Earlier steps omitted." },
      ...result.steps.slice(-keepTail)
    ],
    totalSteps:result.steps.length,
    truncated:true
  };
}
function compactWork(result) {
  if (typeof result?.result !== "string" || result.result.length <= WORK_RESULT_LIMIT) return result;
  const head = 8000, tail = 3500;
  const omitted = result.result.length - head - tail;
  return {
    ...result,
    result:result.result.slice(0,head) + `\n\n...[truncated ${omitted} chars]...\n\n` + result.result.slice(-tail),
    truncated:true
  };
}
function compactFind(res,lineLimit = FIND_LINES_LIMIT) {
  if (!Array.isArray(res?.lines)) return res;
  let trimmedHits = false;
  const lines = res.lines.slice(0,lineLimit).map(g => {
    if (!Array.isArray(g.hits) || g.hits.length <= FIND_HITS_PER_LINE) return g;
    trimmedHits = true;
    return { ...g,hits:g.hits.slice(0,FIND_HITS_PER_LINE) };
  });
  if (res.lines.length <= lineLimit && !trimmedHits) return res;
  return { ...res,lines,shown:lines.length,truncated:true };
}
const patterns = {
  merge:/\bmerg(?:e[ds]?|ing)\b|合并|合併|合入/i,
  push:/\b(?:force[-_ ]?)?push(?:ed|es|ing)?\b|推送|推到|强推|強推/i,
  delete:/\b(?:delet(?:e[ds]?|ing)|(?:remov|eras|wip|purg|truncat)(?:e[ds]?|ing)|destroy(?:s|ed|ing)?|drop(?:s|ped|ping)?|clear(?:s|ed|ing)?\s+out|reset(?:s|ting)?|rm|shred|discard)\b|删除|刪除|删掉|刪掉|移除|清空|清除|销毁|銷毀|抹掉|抹除|擦除|重置|截断|截斷|丢弃|丟棄/i,
  spend:/\b(?:pay(?:s|ing|ment)?|paid|spend(?:ing)?|buy|purchase|charge|subscribe)\b|支付|付款|付费|付費|购买|購買|花钱|花費|扣款/i,
  publish:/\b(?:publish(?:ed|es|ing)?|deploy|release)\b|发布|發佈|公布|上线|部署/i
};
function riskOf(tool,args = {},messages = []) {
  if (tool === "watch") return "";
  // Dispatching a brief is not the operation described in it ("no dropped messages", etc.).
  if (tool === "task" && (dispatchActions.includes(args.do) || args.do === "reply")) return "";
  if (tool === "status" || tool === "find" ||
      (tool === "task" && ["overview","line","work"].includes(args.do)) ||
      (tool === "routine" && args.do === "list") ||
      (tool === "canvas" && ["list","open","explain"].includes(args.do))) return "";
  if (tool === "routine" && args.do === "remove") return "delete";
  if (tool === "routine" && ["create","update"].includes(args.do) &&
      Number(args.when?.minutes ?? args.intervalMinutes) < 60) return "spend";
  if (tool === "task" && (args.to === "archive" || args.status === "archive")) return "delete";
  const words = JSON.stringify([messages,args.task,args.ask,args.name,args.text,args.title,args.instructions,args.answer,args.answers,args.prompt]);
  return CONFIRM.find(key => patterns[key].test(words)) || "";
}
function snapshot(p) {
  const counts = { attention:0,running:0,done:0,pending:0 }, tasks = [];
  for (const l of [...p.lines || [],...p.backlog || [],...p.landed || []]) {
    if (l.archived || l.closed || l.orchestratedBy || l.shown === "notes") continue;
    const state = l.shown || l.status;
    const group = l.asking || Number(l.questions) || ["wait","waiting","error","stopped","paused"].includes(state) ? "attention"
      : l.running || state === "working" ? "running"
      : !l.unsent && ["review","done","ready","landed"].includes(state) ? "done" : "pending";
    counts[group]++;
    tasks.push({ id:l.id,title:l.title,state,group,at:Number(l.at || l.lastActivityAt || l.createdAt) || 0 });
  }
  return { id:p.id,name:p.name,counts,tasks:tasks.sort((a,b) => b.at-a.at).slice(0,12) };
}
function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function invalidArgs(message) {
  return Object.assign(new Error(message), { code:"BOT_INVALID_ARGS",status:400 });
}
function confirmNeedsClick() {
  return Object.assign(
    new Error("Confirmations must be clicked directly and cannot be answered with text."),
    { code:"CONFIRM_NEEDS_CLICK",status:409 }
  );
}
function pendingItemsFor(service,bot) {
  try {
    const items = service?.botPending?.list?.(bot)?.items;
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
function pendingKeyIds(item) {
  const ids = new Set();
  if (!item || typeof item !== "object") return ids;
  const add = v => { if (typeof v === "string" && v.trim()) ids.add(v.trim()); };
  add(item.key);
  add(item.text);
  add(item.work);
  const key = typeof item.key === "string" ? item.key : "";
  const slash = key.lastIndexOf("/");
  const suffix = slash >= 0 ? key.slice(slash + 1) : key;
  add(suffix);
  if (suffix.startsWith("req:")) {
    const rest = suffix.slice(4);
    add(rest);
    add(`approve-${rest}`);
    const colon = rest.indexOf(":");
    if (colon >= 0) {
      add(rest.slice(0,colon));
      add(rest.slice(colon + 1));
    }
  } else if (suffix.startsWith("step:")) {
    add(suffix.slice(5));
  } else if (suffix.startsWith("q:")) {
    add(suffix.slice(2));
  }
  return ids;
}
function matchesItemOption(item,value) {
  if (!hasText(value)) return false;
  const norm = value.trim().toLowerCase();
  const opts = Array.isArray(item?.options) ? item.options : [];
  const vals = Array.isArray(item?.values) ? item.values : [];
  return opts.some(o => String(o ?? "").trim().toLowerCase() === norm) ||
    vals.some(v => String(v ?? "").trim().toLowerCase() === norm);
}
function matchingPendingItems(pendingItems,projectId,targetLine,canonicalSlug = "") {
  const raw = String(targetLine || "").trim();
  const slug = String(canonicalSlug || "").trim();
  if ((!raw && !slug) || !Array.isArray(pendingItems) || !pendingItems.length) return [];
  const rawLower = raw.toLowerCase();
  const slugLower = slug.toLowerCase();
  return pendingItems.filter(item => {
    if (!item || (item.projectId && item.projectId !== projectId)) return false;
    if (raw && item.line === raw) return true;
    if (slug && item.line === slug) return true;
    if (typeof item.ref === "string") {
      const refLower = item.ref.toLowerCase();
      if ((rawLower && refLower === rawLower) || (slugLower && refLower === slugLower)) return true;
    }
    return false;
  });
}
function isConfirmAnswerTarget(pendingItems,projectId,args,canonicalSlug = "") {
  const lineItems = matchingPendingItems(pendingItems,projectId,args?.line,canonicalSlug);
  const confirmItems = lineItems.filter(item =>
    item.kind === "confirm" && (!item.confirmOf || ["approval","grill","prototype"].includes(item.confirmOf))
  );
  if (!confirmItems.length) return false;
  const replyItems = lineItems.filter(item => item.kind !== "confirm");
  if (!replyItems.length) return true;
  if (hasText(args.work)) {
    const w = args.work.trim();
    if (confirmItems.some(c => c.work === w) && !replyItems.some(r => r.work === w)) return true;
  }
  if (isPlainObject(args.answers)) {
    const keys = Object.keys(args.answers).map(k => k.trim()).filter(Boolean);
    if (keys.some(k => confirmItems.some(c => pendingKeyIds(c).has(k)))) return true;
    if (keys.some(k => !replyItems.some(r => pendingKeyIds(r).has(k)))) return true;
  }
  if (hasText(args.answer)) {
    if (confirmItems.some(c => matchesItemOption(c,args.answer)) && !replyItems.some(r => matchesItemOption(r,args.answer))) {
      return true;
    }
  }
  return false;
}
function pendingRequestsOf(run) {
  const pr = run?.pendingRequests;
  if (pr == null) return [];
  if (pr instanceof Map) return [...pr.values()];
  if (Array.isArray(pr)) return pr;
  if (isPlainObject(pr)) return Object.values(pr);
  return null;
}
// Resolve the same Task that the orchestrator will answer. Never use the capped
// display list as authority, or rebuild a cold project's state synchronously.
function legacyAnswerSlug(service,bot,project,args) {
  const input = String(args.line || "").trim();
  if (!input) return null;
  try {
    const state = service.states ? service.states.get(project.id)?.state : service.stateOf(project);
    if (!Array.isArray(state?.lines)) return null;
    let line;
    for (const rows of [state.lines, state.backlog || [], state.landed || []]) {
      for (const row of rows) {
        if (row.id !== input && row.code?.toLowerCase() !== input.toLowerCase()) continue;
        if (line) return null;
        line = row;
      }
    }
    if (!line?.id || isConfirmAnswerTarget(pendingItemsFor(service,bot),project.id,args,line.id)) return null;
    const runs = service.heldWorks(project,line.id);
    if (!Array.isArray(runs)) return null;
    for (const run of runs) {
      if (!run || typeof run !== "object") return null;
      const reqs = pendingRequestsOf(run);
      if (!reqs) return null;
      for (const req of reqs) {
        if (!req || typeof req !== "object") return null;
        if (req.requestType === "approval" || Boolean(req.approval)) return null;
      }
    }
    const doc = service.parsedDocIfThere(project,line.id);
    if (!doc || typeof doc !== "object" || doc.isLine === false || !Array.isArray(doc.steps)) return null;
    const docWaitConfirm = doc.status === "waiting" &&
      doc.steps.some(s => s && !s.done && !s.off && s.wait && ["grill","prototype"].includes(s.kind));
    const stateWaitConfirm = Array.isArray(line?.stations) &&
      line.stations.some(s => s && s.state === "wait" && s.wait && !s.done && !s.finished && !s.off && !s.asked && ["grill","prototype"].includes(s.kind));
    if (docWaitConfirm || stateWaitConfirm) {
      const qs = service.lineQuestionsState(project,line.id,doc);
      if (!qs || !Array.isArray(qs.allQuestions)) return null;
      if (!qs.allQuestions.some(q => q && !q.ticked)) return null;
    }
    return line.id;
  } catch {
    return null;
  }
}
const hasText = value => typeof value === "string" && value.trim().length > 0;
function isReadOnlyCall(name,args = {}) {
  if (name === "status" || name === "find") return true;
  if (name === "task") return ["overview","line","work"].includes(args?.do);
  if (name === "routine") return args?.do === "list";
  if (name === "watch") return args?.do === "list";
  if (name === "canvas") return ["list","open"].includes(args?.do);
  return false;
}
function normalizeWatchLines(lines,line) {
  const out = [];
  const seen = new Set();
  const add = raw => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  if (Array.isArray(lines)) {
    for (const item of lines) add(item);
  }
  if (typeof line === "string" && line.trim()) {
    for (const part of line.split(/[,，\s]+/)) add(part);
  }
  return out;
}
function parameterSchema(parameters = {}) {
  const properties = {};
  const required = [];
  for (const [key,spec] of Object.entries(parameters || {})) {
    if (!spec || typeof spec !== "object") continue;
    let prop;
    if (spec.type === "json") {
      prop = { type:"object",additionalProperties:true };
    } else if (spec.type === "array") {
      const itemType = typeof spec.items === "string" ? spec.items : (spec.items?.type || "string");
      prop = { type:"array",items:{ type:itemType } };
    } else if (spec.type === "string" || spec.type === "number" || spec.type === "boolean") {
      prop = { type:spec.type };
    } else {
      throw invalidArgs(`Unsupported parameter type "${spec.type}" for "${key}".`);
    }
    if (typeof spec.description === "string" && spec.description) prop.description = spec.description;
    if (Array.isArray(spec.enum)) prop.enum = [...spec.enum];
    properties[key] = prop;
    if (spec.required) required.push(key);
  }
  return {
    type:"object",
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties:false
  };
}
function toolSpecs(tools = []) {
  return tools.map(t => ({
    name:t.name,
    description:t.description,
    inputSchema:parameterSchema(t.parameters)
  }));
}
function validateRoutineWhen(when) {
  if (!isPlainObject(when)) throw invalidArgs('Routine "when" must be an object.');
  for (const key of Object.keys(when)) {
    if (!WHEN_KEYS.has(key)) throw invalidArgs(`Unknown field "${key}" in routine "when".`);
  }
  if (!hasText(when.every) || !WHEN_EVERY.has(when.every)) {
    throw invalidArgs(`Routine "when.every" must be one of: ${[...WHEN_EVERY].join(", ")}.`);
  }
  if (when.time !== undefined && !hasText(when.time)) throw invalidArgs('Routine "when.time" must be a non-empty string.');
  if (when.minute !== undefined && (!Number.isInteger(when.minute) || when.minute < 0 || when.minute > 59)) {
    throw invalidArgs('Routine "when.minute" must be an integer between 0 and 59.');
  }
  if (when.minutes !== undefined && (typeof when.minutes !== "number" || !Number.isFinite(when.minutes) || when.minutes <= 0)) {
    throw invalidArgs('Routine "when.minutes" must be a positive number.');
  }
  if (when.days !== undefined) {
    if (!Array.isArray(when.days) || !when.days.length || !when.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) {
      throw invalidArgs('Routine "when.days" must be a non-empty array of integers 0-6.');
    }
  }
  if (when.at !== undefined && !hasText(when.at)) throw invalidArgs('Routine "when.at" must be a non-empty string.');
  if ((when.every === "day" || when.every === "weekdays") && !hasText(when.time)) {
    throw invalidArgs(`Routine "when" with every:"${when.every}" requires "time".`);
  }
  // Approve the actual schedule. Never silently round a requested cadence or
  // spend a one-use confirmation on a rule the scheduler cannot save.
  const rule = when.every === "minutes" ? { ...when,every:"interval" } : when;
  if (rule.every === "interval" && (!Number.isInteger(rule.minutes) || rule.minutes < MIN_INTERVAL)) {
    throw invalidArgs(`Routine intervals must be whole minutes, at least ${MIN_INTERVAL} minutes. Ask before changing the requested frequency.`);
  }
  if (when.every === "weekly" && (!Array.isArray(when.days) || !when.days.length || !hasText(when.time))) {
    throw invalidArgs('Routine "when" with every:"weekly" requires "days" and "time".');
  }
  if (when.every === "once" && !hasText(when.at)) {
    throw invalidArgs('Routine "when" with every:"once" requires "at".');
  }
  const normalized = normalizeWhen(rule);
  if (!normalized) throw invalidArgs("Invalid Routine schedule. Check the interval, local date or time.");
  return normalized;
}
function validateTaskAnswers(answers) {
  if (!isPlainObject(answers)) throw invalidArgs('Task "answers" must be an object mapping question ids to answer strings.');
  const entries = Object.entries(answers);
  if (!entries.length) throw invalidArgs('Task "answers" must contain at least one answer.');
  for (const [key,val] of entries) {
    if (!hasText(key)) throw invalidArgs('Task "answers" keys must be non-empty strings.');
    if (typeof val !== "string" || !val.trim()) throw invalidArgs(`Task answer for "${key}" must be a non-empty string.`);
  }
}
function validateToolArgs(tool,rawArgs) {
  if (!tool || !tool.parameters) throw invalidArgs("Invalid tool definition.");
  const input = rawArgs === undefined ? {} : rawArgs;
  if (!isPlainObject(input)) throw invalidArgs(`Arguments for "${tool.name}" must be a JSON object.`);
  const params = tool.parameters;
  const clean = {};
  for (const [key,val] of Object.entries(input)) {
    if (!Object.hasOwn(params,key)) throw invalidArgs(`Unknown argument "${key}" for tool "${tool.name}".`);
    if (val === undefined) continue;
    const spec = params[key];
    if (spec.type === "string") {
      if (typeof val !== "string") throw invalidArgs(`Argument "${key}" for "${tool.name}" must be a string.`);
    } else if (spec.type === "number") {
      if (typeof val !== "number" || !Number.isFinite(val)) throw invalidArgs(`Argument "${key}" for "${tool.name}" must be a finite number.`);
    } else if (spec.type === "boolean") {
      if (typeof val !== "boolean") throw invalidArgs(`Argument "${key}" for "${tool.name}" must be a boolean.`);
    } else if (spec.type === "json") {
      if (!isPlainObject(val)) throw invalidArgs(`Argument "${key}" for "${tool.name}" must be a JSON object.`);
    } else if (spec.type === "array") {
      if (!Array.isArray(val)) throw invalidArgs(`Argument "${key}" for "${tool.name}" must be an array.`);
      const itemType = typeof spec.items === "string" ? spec.items : (spec.items?.type || "string");
      for (const item of val) {
        if (itemType === "string") {
          if (typeof item !== "string") throw invalidArgs(`Argument "${key}" for "${tool.name}" must be an array of strings.`);
        } else if (itemType === "number") {
          if (typeof item !== "number" || !Number.isFinite(item)) throw invalidArgs(`Argument "${key}" for "${tool.name}" must be an array of finite numbers.`);
        } else if (itemType === "boolean") {
          if (typeof item !== "boolean") throw invalidArgs(`Argument "${key}" for "${tool.name}" must be an array of booleans.`);
        } else if (itemType === "json") {
          if (!isPlainObject(item)) throw invalidArgs(`Argument "${key}" for "${tool.name}" must be an array of JSON objects.`);
        }
      }
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(val)) {
      throw invalidArgs(`Invalid value "${val}" for "${tool.name}.${key}". Use: ${spec.enum.join(", ")}.`);
    }
    clean[key] = spec.type === "array" ? [...val] : val;
  }
  const hasProjectInput = hasText(clean.project) || hasText(clean.projectId);
  const matched = typeof tool.targets === "function" ? tool.targets(clean) : null;
  if (matched && (hasProjectInput || matched.length === 1)) {
    if (hasProjectInput && matched.length !== 1) throw Object.assign(new Error("Choose a project this bot can access."),{ code:"BOT_SCOPE",status:400 });
    if (matched.length === 1) clean.project = matched[0].id;
  } else if (clean.project !== undefined && !hasText(clean.project)) {
    delete clean.project;
  }
  delete clean.projectId;
  for (const [key,spec] of Object.entries(params)) {
    if (spec.required && clean[key] === undefined) {
      throw invalidArgs(`Missing required argument "${key}" for tool "${tool.name}".`);
    }
  }
  if (tool.name === "find") {
    if (!hasText(clean.query)) throw invalidArgs('Tool "find" requires a non-empty "query".');
  } else if (tool.name === "note") {
    if (typeof clean.text !== "string") throw invalidArgs('Tool "note" requires "text".');
  } else if (tool.name === "task") {
    if (clean.answers !== undefined) validateTaskAnswers(clean.answers);
    switch (clean.do) {
      case "create-line":
        if (!hasText(clean.task) && !hasText(clean.text)) throw invalidArgs('Task "create-line" requires "task" or "text".');
        break;
      case "steer":
        if (!hasText(clean.line) || !hasText(clean.work) || (!hasText(clean.task) && !hasText(clean.text)) || clean.run === false)
          throw invalidArgs('Task "steer" requires "line", "work" and a live update in "task" or "text".');
        break;
      case "add-task":
        if (!hasText(clean.line)) throw invalidArgs('Task "add-task" requires "line".');
        if (!hasText(clean.task) && !hasText(clean.text)) throw invalidArgs('Task "add-task" requires "task" or "text".');
        break;
      case "work":
        if (!hasText(clean.line) || !hasText(clean.work)) throw invalidArgs('Task "work" requires "line" and "work".');
        break;
      case "status":
        if (!hasText(clean.line)) throw invalidArgs('Task "status" requires "line".');
        if (!hasText(clean.to) && !hasText(clean.status)) throw invalidArgs('Task "status" requires "to" or "status".');
        break;
      case "rename":
        if (!hasText(clean.line) || !hasText(clean.title)) throw invalidArgs('Task "rename" requires "line" and "title".');
        break;
      case "answer":
        if (!hasText(clean.line)) throw invalidArgs('Task "answer" requires "line".');
        if (!hasText(clean.answer) && !clean.answers) throw invalidArgs('Task "answer" requires "answer" or "answers".');
        break;
      case "reply":
        if (!hasText(clean.key) || !hasText(clean.text)) throw invalidArgs('Task "reply" requires "key" and "text".');
        break;
      case "line":
      case "start-line":
      case "stop":
      case "retry":
      case "review":
      case "todo":
        if (!hasText(clean.line)) throw invalidArgs(`Task "${clean.do}" requires "line".`);
        break;
      case "overview":
        if (clean.limit !== undefined && clean.limit <= 0) throw invalidArgs('Task "overview" limit must be positive.');
        break;
    }
  } else if (tool.name === "routine") {
    if (clean.when !== undefined) clean.when = validateRoutineWhen(clean.when);
    if (clean.do === "create") {
      if (!hasText(clean.instructions)) throw invalidArgs('Routine "create" requires "instructions".');
      if (!clean.when) throw invalidArgs('Routine "create" requires "when".');
    } else if (["update","off","on","remove","run"].includes(clean.do)) {
      if (!hasText(clean.id) && !hasText(clean.scheduleId)) throw invalidArgs(`Routine "${clean.do}" requires "id" or "scheduleId".`);
    }
  } else if (tool.name === "watch") {
    if (clean.minutes !== undefined && (!Number.isInteger(clean.minutes) || clean.minutes < WATCH_MIN_MINUTES || clean.minutes > WATCH_MAX_MINUTES)) {
      throw invalidArgs(`Watch "minutes" must be an integer between ${WATCH_MIN_MINUTES} and ${WATCH_MAX_MINUTES}.`);
    }
    const hasLinesInput = clean.lines !== undefined || clean.line !== undefined;
    const normalizedLines = hasLinesInput ? normalizeWatchLines(clean.lines,clean.line) : undefined;
    if (clean.do === "create") {
      if (!normalizedLines || !normalizedLines.length) {
        throw invalidArgs('Watch "create" requires at least one Task ref or slug in "lines" or "line".');
      }
      clean.lines = normalizedLines;
      delete clean.line;
    } else if (clean.do === "update") {
      if (!hasText(clean.id) && !hasText(clean.watchId)) {
        throw invalidArgs('Watch "update" requires "id" or "watchId".');
      }
      if (hasLinesInput) {
        if (!normalizedLines.length) {
          throw invalidArgs('Watch "update" requires at least one Task ref or slug when "lines" or "line" is provided.');
        }
        clean.lines = normalizedLines;
        delete clean.line;
      }
    } else if (["off","on","report"].includes(clean.do)) {
      if (!hasText(clean.id) && !hasText(clean.watchId)) {
        throw invalidArgs(`Watch "${clean.do}" requires "id" or "watchId".`);
      }
    }
  } else if (tool.name === "canvas") {
    if (["open","explain"].includes(clean.do) && !hasText(clean.id) && !hasText(clean.canvasId)) {
      throw invalidArgs(`Canvas "${clean.do}" requires "id" or "canvasId".`);
    }
    if (clean.do === "draw" && !hasText(clean.prompt) && !hasText(clean.text)) {
      throw invalidArgs('Canvas "draw" requires "prompt" or "text".');
    }
  }
  return clean;
}
function botTools({ bot,projects,service,orchestrator,schedules,monitors,canvas,store,signal }) {
  const scopeError = () => Object.assign(Error("Choose a project this bot can access."),{ code:"BOT_SCOPE",status:400 });
  const badAction = (label,list) => Object.assign(Error(`Unknown ${label} action. Use: ${list.join(", ")}.`),{ code:"BOT_BAD_ACTION" });
  const str = { type:"string" }, reqStr = { type:"string",required:true }, num = { type:"number" }, bool = { type:"boolean" }, json = { type:"json" };
  const actionParam = list => ({ type:"string",required:true,enum:list });
  function tool(name,description,parameters,execute) {
    function targets(args = {}) {
      const visible = projectsOf(bot,projects);
      const raw = [args.project,args.projectId].map(v => typeof v === "string" ? v.trim() : v).filter(v => v != null && v !== "");
      if (!raw.length) return visible;
      const byId = visible.filter(p => raw.every(id => id === p.id));
      if (byId.length) return byId;
      const byName = visible.filter(p => raw.every(id => typeof id === "string" && p.name && p.name.toLowerCase() === id.toLowerCase()));
      if (byName.length === 1) return byName;
      throw scopeError();
    }
    return { name,description,parameters:{ project:{ type:"string",description:"Project id." },projectId:{ type:"string",description:"Alias for project id." },...parameters },
      targets,
      project(args) { const matched = targets(args); return matched.length === 1 ? matched[0].id : ""; },
      risk(args,messages) { targets(args); return riskOf(name,args,messages); },
      async run(args,ctx = {}) {
        const effectiveSignal = ctx?.signal || signal;
        effectiveSignal?.throwIfAborted();
        return execute(args,targets(args),{ signal:effectiveSignal,botFiles:Array.isArray(ctx?.botFiles) ? ctx.botFiles : null });
      } };
  }
  function single(ps) {
    if (ps.length !== 1) throw scopeError();
    return ps[0];
  }
  const list = [
    tool("status","Counts and newest Tasks by project.",{},async (_,ps) =>
      ({ projects:await Promise.all(ps.map(async p => snapshot(await service.summaryOfAsync(p)))) })),
    tool("task","PenEcho Task action: "+actions.join(", ")+". Use reply with key, rev, work and text to deliver a waiting reply item (never for confirm items). Use steer with line, work and task to update the current Run immediately. Use create-line for independent work and add-task for a separate Run on the same Task (run defaults to true; use false only for explicit drafts). If essential details are missing, ask a specific question in chat first. For create-line or add-task write a self-contained brief in task (what is wanted or wrong, where, only relevant chat details folded in, expected result; no raw prior chat or already-done/started tasks) and give a short title. Use to for status.",
      { do:actionParam(actions),line:str,work:str,key:str,rev:str,task:str,text:str,title:str,kind:str,answer:str,answers:json,to:str,status:str,limit:num,run:bool,todo:bool,reviewed:bool,ask:str,revision:str },
      async (args,ps,ctx) => {
        if (!actions.includes(args.do)) throw badAction("Task",actions);
        if (args.do === "reply") {
          if (!hasText(args.key) || !hasText(args.text)) throw invalidArgs('Task "reply" requires "key" and "text".');
          const key = args.key.trim();
          const projectIds = ps.map(p => p.id);
          if (!projectIds.length) throw scopeError();
          const pendingItems = pendingItemsFor(service,bot);
          const target = pendingItems.find(item => item && item.key === key);
          if (target?.projectId && !projectIds.includes(target.projectId)) throw scopeError();
          if (key.includes("/") && !projectIds.some(id => id && key.startsWith(`${id}/`))) throw scopeError();
          if (target?.kind === "confirm") throw confirmNeedsClick();
          if (typeof service?.botPending?.resolve !== "function") {
            throw Object.assign(new Error("That pending item is no longer open."),{ code:"NOT_PENDING",status:404 });
          }
          return service.botPending.resolve(
            bot,
            {
              key,
              kind:"reply",
              text:args.text,
              ...(hasText(args.rev) ? { rev:args.rev.trim() } : {}),
              ...(hasText(args.work) ? { work:args.work.trim() } : {})
            },
            { projectIds }
          );
        }
        const p = single(ps);
        const input = { ...args };
        if (args.do === "answer") {
          input.line = legacyAnswerSlug(service,bot,p,args);
          if (!input.line) throw confirmNeedsClick();
        }
        delete input.botFiles;
        if (input.do === "status") input.to ||= input.status;
        if (["create-line","add-task"].includes(input.do)) {
          const picked = bot.agent && (!service?.presets?.get || service.presets.get(bot.agent)) ? bot.agent : "";
          if (orchestrator.autoPreset) {
            const pick = orchestrator.autoPreset(p,{ text:input.task || input.text,kind:input.kind });
            Object.assign(input,{ agent:picked || pick.id,kind:pick.kind });
          } else if (picked) {
            input.agent = picked;
          }
        }
        const callOpts = {
          signal:ctx?.signal || signal,
          ...(ctx?.botFiles ? { botFiles:[...ctx.botFiles] } : {}),
          ...(input.do === "answer" ? { bot:bot.id } : {})
        };
        const result = input.do === "steer"
          ? await service.steerTaskRun(p,input.line,{ work:input.work,text:input.task || input.text,attached:callOpts.botFiles })
          : await orchestrator.call(p,input,callOpts);
        if (input.do === "overview") return compactOverview(p,result,service,args.limit);
        if (input.do === "line") return compactLine(result);
        if (input.do === "work") return compactWork(result);
        if (!result.line || ![...dispatchActions,"start-line","retry"].includes(input.do)) return result;
        if (input.do === "create-line" && service?.writeDoc) {
          service.writeDoc(p,result.line,setFront(service.readDoc(p,result.line),{ bot:bot.id }));
        }
        return { ...result,card:{ type:"task",projectId:p.id,line:result.line,work:result.work || "",
          title:result.title || input.title || String(input.task || input.text || "").trim().split("\n")[0] || result.line,state:result.state || (result.started === false ? "pending" : "running") } };
      }),
    tool("routine",`Use list, create, update or run for Routines. Use off to pause, on to resume, and remove only for permanent deletion after confirmation. For monitoring existing Tasks on a short cadence (such as every 2 minutes), alerting in this chat on blockers, and auto-stopping when all Tasks finish, use the watch tool instead of routine. Use when like {every:'day',time:'09:00'} or {every:'interval',minutes:60}. Minimum interval: ${MIN_INTERVAL} minutes. For shorter requests, explain the limit and ask before changing cadence. Each run starts a separate Task. Never promise exact delivery times, messages in this chat or automatic stopping based on Task status.`,
      { do:actionParam(routineActions),id:str,scheduleId:str,name:str,instructions:str,when:json,paused:bool },
      async (args,ps) => {
        const id = args.scheduleId || args.id;
        const rows = schedules.views().filter(s => ps.some(p => p.id === s.project));
        if (args.do === "list") return rows.map(({ id,name,project,instructions,when,paused }) => ({ id,name,project,instructions,when,paused }));
        const old = rows.find(s => s.id === id);
        if (args.do !== "create" && !old) throw scopeError();
        const project = old?.project || single(ps).id;
        let row;
        switch (args.do) {
          case "create": row = await schedules.create({ ...args,project }); break;
          case "update": row = await schedules.update(id,{ ...args,project }); break;
          case "off":
          case "on": row = await schedules.update(id,{ paused:args.do === "off" }); break;
          case "remove": await schedules.remove(id); row = old; break;
          case "run": await schedules.trigger(id); row = old; break;
          default: throw badAction("Routine",routineActions);
        }
        return { card:{ type:"routine",projectId:project,scheduleId:row.id,title:row.name || row.instructions,state:args.do } };
      }),
    tool("find","Search project Tasks and Runs.",{ query:reqStr },(args,ps) => {
      const perProject = Math.max(4,Math.min(FIND_LINES_LIMIT,Math.floor(20 / Math.max(1,ps.length))));
      return ps.map(p => ({ project:p.id,result:compactFind(find(service.store,service.activity,p,args.query,{ state:service.stateOf(p) }),perProject) }));
    }),
    tool("note","Replace the person's saved bot note.",{ text:reqStr },args => ({ note:store.update(bot.id,{ note:args.text }).note }))
  ];
  if (monitors && bot?.scope?.kind !== "canvases") {
    list.push(tool(
      "watch",
      "Monitor existing PenEcho Tasks directly in this chat with zero LLM calls and no new Tasks: list, create, update, off, on, report. Use create with lines (array of PE-xxxx refs or Task slugs, or comma/space-separated line) and minutes (integer 1-1440, default 2) to post periodic progress summaries here, alert immediately when any watched Task blocks, and auto-stop with a final summary when all watched Tasks complete. Always use watch instead of routine for tracking existing Tasks.",
      {
        do:actionParam(watchActions),
        id:str,
        watchId:str,
        lines:{ type:"array",items:"string" },
        line:str,
        minutes:num,
        name:str,
        lang:{ type:"string",enum:["zh","en"] }
      },
      async (args,ps) => {
        if (!watchActions.includes(args.do)) throw badAction("Watch",watchActions);
        if (args.minutes !== undefined && (!Number.isInteger(args.minutes) || args.minutes < WATCH_MIN_MINUTES || args.minutes > WATCH_MAX_MINUTES)) {
          throw invalidArgs(`Watch "minutes" must be an integer between ${WATCH_MIN_MINUTES} and ${WATCH_MAX_MINUTES}.`);
        }
        if (args.do === "list") return { watches:await monitors.list(bot) };
        const id = (typeof args.watchId === "string" && args.watchId.trim()) || (typeof args.id === "string" && args.id.trim()) || "";
        if (args.do === "create") {
          const lines = normalizeWatchLines(args.lines,args.line);
          if (!lines.length) throw invalidArgs('Watch "create" requires at least one Task ref or slug in "lines" or "line".');
          const res = await monitors.create(bot,{
            lines,
            ...(args.minutes !== undefined ? { minutes:args.minutes } : {}),
            ...(args.name !== undefined ? { name:args.name } : {}),
            ...(args.lang !== undefined ? { lang:args.lang } : {})
          },{ projects:ps });
          return { watch:res.watch,...(res.snapshot ? { snapshot:res.snapshot } : {}),card:res.card };
        }
        if (!id) throw invalidArgs(`Watch "${args.do}" requires "id" or "watchId".`);
        if (args.do === "update") {
          const hasLines = args.lines !== undefined || args.line !== undefined;
          const lines = hasLines ? normalizeWatchLines(args.lines,args.line) : undefined;
          if (hasLines && !lines.length) {
            throw invalidArgs('Watch "update" requires at least one Task ref or slug when "lines" or "line" is provided.');
          }
          const res = await monitors.update(bot,id,{
            ...(lines ? { lines } : {}),
            ...(args.minutes !== undefined ? { minutes:args.minutes } : {}),
            ...(args.name !== undefined ? { name:args.name } : {}),
            ...(args.lang !== undefined ? { lang:args.lang } : {})
          },{ projects:ps });
          return { watch:res.watch,...(res.snapshot ? { snapshot:res.snapshot } : {}),card:res.card };
        }
        if (args.do === "off" || args.do === "on") {
          const res = await monitors.setPaused(bot,id,args.do === "off");
          return { watch:res.watch,...(res.snapshot ? { snapshot:res.snapshot } : {}),card:res.card };
        }
        if (args.do === "report") {
          const res = await monitors.reportNow(bot,id);
          return { watch:res.watch,snapshot:res.snapshot,reported:true };
        }
        throw badAction("Watch",watchActions);
      }
    ));
  }
  if (["project","canvases"].includes(bot.scope.kind)) list.push(tool("canvas","List, open, draw or explain a Canvas.",
    { do:actionParam(canvasActions),id:str,canvasId:str,prompt:str,text:str,title:str },(args,ps,ctx) => {
      if (!canvasActions.includes(args.do)) throw badAction("Canvas",canvasActions);
      return canvas[args.do](single(ps),args,{ signal:ctx?.signal || signal });
    }));
  return list;
}
module.exports = { botTools,dispatchActions,riskOf,parameterSchema,toolSpecs,validateToolArgs,isReadOnlyCall };
