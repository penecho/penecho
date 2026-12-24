"use strict";
// Schedules (PE-1606): a saved trigger — when, what to ask, where, and which saved agent — that starts a normal Line with nobody watching.
// A Schedule is not a folder: a run with a project lives in that project, one with none in Quick Lines. Each run is a fresh Line by default
// (mode "new"), told in a few lines what the last runs did and where their files are, so its context never grows; "continue" adds each
// run to one Line instead. The list is PenEcho's own (schedules.json in its state folder), so only the computer it was made on runs it,
// and the timer reads only this small file: a project's folders are first opened when a run is due (PE-940).
// Each run Line says which schedule started it in its front matter (`schedule:`, `schedule run:` …), so every computer and penecho.ai can show it.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const F = require("../projects/format.js");
const Repeat = require("./repeat.js");

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EVERY_MS = 30000, FIRST_LOOK_MS = 45000, WORDS_MAX = 20000, RUNS_KEPT = 50, SIBLINGS = 4, MIN_INTERVAL = 5;
const QUICK = "quick-lines";
const NOTIFY = new Set(["all", "needs", "quiet"]);
const HOUR = 3600000;

function clean(value, max) { return String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max); }
const pad = n => String(n).padStart(2, "0");
function failure(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }
function hhmm(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? "").trim());
  return m && Number(m[1]) <= 23 && Number(m[2]) <= 59 ? `${pad(Number(m[1]))}:${m[2]}` : "";
}
// A local "YYYY-MM-DDTHH:MM" as ms, or 0.
function localTime(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return 0;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}
const localText = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// When it runs, made tidy. Anything else is not a schedule (null).
function normalizeWhen(when) {
  if (typeof when === "string") {
    const raw = when.trim().toLowerCase();
    if (raw === "manual" || raw === "on-demand" || raw === "on demand") return { every:"manual" };
    const rule = Repeat.parseRule(when);
    if (!rule) return null;
    return rule.every === "daily" ? { every:"day", time:rule.time } : rule.every === "weekdays" ? { every:"weekdays", time:rule.time } : { every:"weekly", days:rule.days, time:rule.time };
  }
  if (!when || typeof when !== "object") return null;
  const every = String(when.every || "");
  if (every === "manual") return { every:"manual" };
  if (every === "hour") {
    const minute = Number(when.minute ?? 0);
    return Number.isInteger(minute) && minute >= 0 && minute <= 59 ? { every, minute } : null;
  }
  if (every === "day" || every === "weekdays") { const time = hhmm(when.time); return time ? { every, time } : null; }
  if (every === "weekly") {
    const time = hhmm(when.time), days = [...new Set((Array.isArray(when.days) ? when.days : []).map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
    return time && days.length ? { every, days, time } : null;
  }
  if (every === "interval") {
    const minutes = Math.round(Number(when.minutes));
    return Number.isFinite(minutes) && minutes >= MIN_INTERVAL && minutes <= 60 * 24 * 31 ? { every, minutes } : null;
  }
  if (every === "once") { const at = localTime(when.at); return at ? { every, at:localText(at) } : null; }
  return null;
}
const daysOf = when => when.every === "day" ? [0, 1, 2, 3, 4, 5, 6] : when.every === "weekdays" ? [1, 2, 3, 4, 5] : when.days || [];
function shortDate(ms) { const d = new Date(ms); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; }
// What the page and the Line's pill call it: "Weekdays 08:30", "Mon, Thu 18:15", "Every 90 min".
function labelOf(when) {
  if (!when) return "";
  if (when.every === "manual") return "Manual";
  if (when.every === "hour") return `Every hour at :${pad(when.minute)}`;
  if (when.every === "day") return `Every day ${when.time}`;
  if (when.every === "weekdays") return `Weekdays ${when.time}`;
  if (when.every === "weekly") return `${when.days.map(d => DAY_NAMES[d]).join(", ")} ${when.time}`;
  if (when.every === "interval") return when.minutes % 60 === 0 ? `Every ${when.minutes / 60 === 1 ? "hour" : `${when.minutes / 60} hours`}` : `Every ${when.minutes} min`;
  if (when.every === "once") { const at = localTime(when.at); return `Once · ${shortDate(at)} ${when.at.slice(11)}`; }
  return "";
}
// The latest time it was due at or before `now`; `since` anchors a custom interval (its first run is one interval after it).
function lastSlot(when, now = Date.now(), since = 0) {
  if (!when || when.every === "manual") return 0;
  if (when.every === "once") { const at = localTime(when.at); return at && at <= now ? at : 0; }
  if (when.every === "interval") {
    const step = when.minutes * 60000, k = Math.floor((now - since) / step);
    return since && k >= 1 ? since + k * step : 0;
  }
  if (when.every === "hour") {
    const d = new Date(now); d.setMinutes(when.minute, 0, 0);
    return d.getTime() <= now ? d.getTime() : d.getTime() - HOUR;
  }
  const [h, m] = when.time.split(":").map(Number), days = daysOf(when);
  for (let back = 0; back <= 8; back++) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); d.setHours(h, m, 0, 0);
    if (d.getTime() <= now && days.includes(d.getDay())) return d.getTime();
  }
  return 0;
}
function nextSlot(when, now = Date.now(), since = 0) {
  if (!when || when.every === "manual") return 0;
  if (when.every === "once") { const at = localTime(when.at); return at > now ? at : 0; }
  if (when.every === "interval") {
    const step = when.minutes * 60000;
    if (!since) return now + step;
    return since + Math.max(1, Math.floor((now - since) / step) + 1) * step;
  }
  if (when.every === "hour") {
    const d = new Date(now); d.setMinutes(when.minute, 0, 0);
    return d.getTime() > now ? d.getTime() : d.getTime() + HOUR;
  }
  const [h, m] = when.time.split(":").map(Number), days = daysOf(when);
  for (let ahead = 0; ahead <= 8; ahead++) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + ahead); d.setHours(h, m, 0, 0);
    if (d.getTime() > now && days.includes(d.getDay())) return d.getTime();
  }
  return 0;
}
const firstLine = text => clean(String(text ?? "").split(/\r?\n/).find(l => l.trim()) || "", 120);
const newId = () => `sch_${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`;
// A run Line's state in one word, for the page and the next run's note.
function runStatus(doc) {
  if (!doc) return "gone";
  const s = doc.status || "";
  if (/^(archived|merged|outdated|closed)$/.test(s)) return "archived";
  if (s === "working" || s === "not-started") return "working";
  if (s === "waiting") return "waiting";
  if (s === "stopped") return "stopped";
  return "done";
}
const STATUS_WORDS = { working:"Working", waiting:"Needs you", stopped:"Stopped", done:"Done", archived:"Archived", gone:"Gone" };

// service: the Lines service. openFolders: opens held folders (the desktop app). notify: tells the person (notify.js).
function createSchedules({ directory, service, openFolders = async () => {}, notify = () => false, where = () => "", now = () => Date.now(), everyMs = EVERY_MS, firstLookMs = FIRST_LOOK_MS } = {}) {
  const file = path.join(directory, "schedules.json");
  // Every change gives the run Lines' pills a new look (service memoryKey).
  let list = [], version = 0;
  try { const read = JSON.parse(fs.readFileSync(file, "utf8")); if (Array.isArray(read?.schedules)) list = read.schedules.filter(s => s && s.id && normalizeWhen(s.when)); }
  catch { list = migrate(); }
  // Work 2's repeating Lines become schedules that continue their Line.
  function migrate() {
    try {
      const old = JSON.parse(fs.readFileSync(path.join(directory, "repeats.json"), "utf8"));
      const made = (Array.isArray(old?.lines) ? old.lines : []).map(e => ({ e, when:normalizeWhen(e.rule) })).filter(x => x.when && x.e.project && x.e.slug).map(({ e, when }) => ({
        id:newId(), name:"", instructions:String(e.words || ""), when, project:e.project, preset:e.preset || "", browser:false, mode:"continue", line:e.slug,
        cap:0, monthCap:0, notify:"all", paused:Boolean(e.paused), ended:false, createdAt:e.since || now(), since:e.since || now(), last:e.last || 0, ranAt:e.ranAt || 0,
        computer:e.computer || "", createdBy:null, count:0, runs:[], ...(e.spent ? { spent:e.spent } : {}),
      }));
      if (made.length) { list = made; save(); }
      return made;
    } catch { return []; }
  }
  function save() {
    version++;
    try { fs.mkdirSync(directory, { recursive:true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ schedules:list }, null, 2)); fs.renameSync(tmp, file); }
    catch { /* It still runs from memory until the next save works. */ }
  }
  const get = id => list.find(s => s.id === id) || null;
  const starting = new Set(), bornAt = now();
  let timer = null, closed = false, ticking = null;

  const projectOf = id => id === QUICK ? service.store.quickLines?.({ create:false }) || null : service.store.projects.find(p => p.id === id) || null;
  const docOf = (project, slug) => {
    if (!project || !slug) return null;
    try {
      if (typeof service.parsedDocIfThere === "function") return service.parsedDocIfThere(project, slug);
      if (typeof service.parsedDoc === "function") {
        if (service.store?.isDeleted?.(project, slug)) return null;
        const doc = service.parsedDoc(project, slug);
        return doc?.isLine ? doc : null;
      }
      return service.isLine(project, slug) ? F.parseLine(service.readDoc(project, slug)) : null;
    } catch { return null; }
  };
  const monthOf = Repeat.monthOf;
  const spentNow = s => (s.spent?.month === monthOf(now()) ? Math.round(s.spent.usd * 100) / 100 : 0);
  // The run that is at work now, if any: Run now opens it rather than starting a second.
  function activeRun(s, defaultProject = null) {
    if (service.foldersHeld) return null;
    const checked = new Set();
    for (const r of (s.runs || []).slice(0, 3)) {
      const key = `${r.project}\0${r.slug}`;
      if (checked.has(key)) continue;
      checked.add(key);
      const project = r.project === s.project && defaultProject ? defaultProject : projectOf(r.project);
      if (project && service.lineBusy?.(project, r.slug)) return { project:r.project, slug:r.slug };
    }
    return null;
  }

  // What the page shows of one schedule. `withRuns` reads each listed run Line's state.
  function view(s, { withRuns = true, docs = null } = {}) {
    const when = normalizeWhen(s.when), project = projectOf(s.project);
    const preset = s.preset ? service.presets?.get?.(s.preset) : null;
    const seen = withRuns && !service.foldersHeld ? (docs || new Map()) : null;
    const runs = withRuns && !service.foldersHeld ? (s.runs || []).slice(0, 20).map(r => {
      const p = r.project === s.project ? project : projectOf(r.project);
      let doc = null;
      if (p && r.slug) {
        const key = `${p.id}\0${r.slug}`;
        if (seen.has(key)) doc = seen.get(key);
        else { doc = docOf(p, r.slug); seen.set(key, doc); }
      }
      return { project:r.project, slug:r.slug, n:r.n, at:r.at, trigger:r.trigger, title:doc ? F.shownTitle(doc) || doc.title || r.slug : r.title || r.slug, status:runStatus(doc) };
    }) : (s.runs || []).slice(0, 20).map(r => ({ project:r.project, slug:r.slug, n:r.n, at:r.at, trigger:r.trigger, title:r.title || r.slug, status:"" }));
    const createdBy = s.createdBy ? { ...s.createdBy, title:s.createdBy.title || s.createdBy.slug } : null;
    return {
      id:s.id, name:s.name || "", shown:s.name || firstLine(s.instructions) || "Routine", named:Boolean(s.name), instructions:s.instructions || "",
      when, manual:when?.every === "manual", label:labelOf(when), project:s.project, projectName:s.project === QUICK ? "Quick Tasks" : project?.name || "Project not here",
      preset:s.preset || "", presetName:preset?.name || "", browser:Boolean(s.browser), mode:s.mode === "continue" ? "continue" : "new", line:s.line || "",
      cap:s.cap || 0, monthCap:s.monthCap || 0, monthSpent:spentNow(s), notify:NOTIFY.has(s.notify) ? s.notify : "all",
      paused:Boolean(s.paused), ended:Boolean(s.ended), next:s.paused || s.ended ? 0 : nextSlot(when, now(), s.since), lastRun:s.ranAt || 0, createdAt:s.createdAt || 0,
      createdBy, computer:s.computer || "", here:true, ...(s.error ? { error:s.error } : {}), ...(s.skipped ? { skipped:s.skipped } : {}),
      active:activeRun(s, project), runs,
    };
  }
  function views() {
    const docs = new Map();
    return list.map(s => view(s, { docs }));
  }

  // The fields a person or an agent may set. `partial`: only those given (PATCH).
  function fields(body = {}, partial = false) {
    const out = {};
    const has = key => !partial || Object.hasOwn(body, key);
    if (has("instructions")) {
      const words = String(body.instructions ?? "").replace(/\u0000/g, "").trim().slice(0, WORDS_MAX);
      if (!words) throw failure("EMPTY", "Say what each run does.");
      out.instructions = words;
    }
    if (Object.hasOwn(body, "name")) out.name = clean(body.name, 120);
    if (has("when")) {
      const when = normalizeWhen(body.when);
      if (!when) throw failure("BAD_WHEN", "Pick when it runs.");
      out.when = when;
    }
    if (has("project")) {
      const id = String(body.project || QUICK);
      if (id !== QUICK && !service.store.projects.some(p => p.id === id && !p.archived && !p.myCanvases)) throw failure("BAD_PROJECT", "That project is not here. Pick another.");
      out.project = id;
    }
    if (Object.hasOwn(body, "preset")) {
      const preset = clean(body.preset, 80);
      if (preset && !service.presets?.get?.(preset)) throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
      out.preset = preset;
    }
    if (Object.hasOwn(body, "browser")) out.browser = Boolean(body.browser);
    if (Object.hasOwn(body, "mode")) out.mode = body.mode === "continue" ? "continue" : "new";
    if (Object.hasOwn(body, "line")) out.line = clean(body.line, 200);
    for (const key of ["cap", "monthCap"]) {
      if (!Object.hasOwn(body, key)) continue;
      const usd = Repeat.money(body[key]);
      if (Number.isNaN(usd)) throw failure("BAD_CAP", "A spend cap is an amount in US$, more than 0.");
      out[key] = usd;
    }
    if (Object.hasOwn(body, "notify")) out.notify = NOTIFY.has(body.notify) ? body.notify : "all";
    if (Object.hasOwn(body, "paused")) out.paused = Boolean(body.paused);
    return out;
  }
  function create(body = {}, { createdBy = null } = {}) {
    const set = fields({ project:QUICK, ...body });
    const s = { id:newId(), name:"", preset:"", browser:false, mode:"new", line:"", cap:0, monthCap:0, notify:"all", paused:false, ...set,
      ended:false, createdAt:now(), since:now(), last:0, ranAt:0, computer:clean(where(), 120), createdBy, count:0, runs:[] };
    list.push(s);
    save();
    return s;
  }
  function update(id, body = {}) {
    const s = get(id);
    if (!s) throw failure("NOT_FOUND", "That schedule was turned off.", 404);
    const set = fields(body, true), before = JSON.stringify(s.when);
    Object.assign(s, set);
    // A new time counts from now: a slot that passed before it was set is not run at once. A "once" set again can run again.
    if (set.when && JSON.stringify(set.when) !== before) { s.since = now(); s.last = 0; s.ended = false; }
    if (set.project && s.mode === "continue" && !Object.hasOwn(body, "line")) s.line = "";
    if (!s.paused) { delete s.error; delete s.skipped; }
    save();
    return s;
  }
  function remove(id) {
    const before = list.length;
    list = list.filter(s => s.id !== id);
    if (list.length !== before) save();
    return list.length !== before;
  }

  // The few lines a fresh run is told about the runs before it, with where their files are. Read only what is needed.
  function siblingNote(s, project) {
    const seen = new Set(), rows = [], linked = [];
    for (const r of s.runs || []) {
      if (rows.length >= SIBLINGS || seen.has(`${r.project}/${r.slug}`)) continue;
      seen.add(`${r.project}/${r.slug}`);
      const p = projectOf(r.project), doc = docOf(p, r.slug);
      if (!doc) continue;
      const works = doc.steps.filter(st => F.AGENT_LIKE(st) && st.done), last = works.at(-1);
      const summary = last ? clean(F.firstPara?.(last.text || "") || last.text || "", 220) : "";
      let tasks = "";
      try {
        if (last) {
          const list = F.parseDetailTasks(service.store.readText(p, F.detailPath(r.slug, last.id)).text);
          if (list.length) {
            const n = k => list.filter(t => t.state === k).length;
            tasks = `Tasks: ${n("done")} Done, ${n("skipped")} Skipped, ${n("open")} Pending.`;
          }
        }
      } catch { /* No detail file: no tasks to tell. */ }
      const where = p === project ? `lines/${r.slug}.md` : path.join(p.docsPath, "lines", `${r.slug}.md`);
      rows.push(`- Run #${r.n} · ${shortDate(r.at)} ${new Date(r.at).toTimeString().slice(0, 5)} · ${STATUS_WORDS[runStatus(doc)]} · ${where}${summary || tasks ? `\n  ${[summary ? `Summary: ${summary}` : "", tasks].filter(Boolean).join(" ")}` : ""}`);
      linked.push(r.slug);
    }
    const when = normalizeWhen(s.when);
    const head = when?.every === "manual"
      ? `Routine run${s.name ? ` for "${s.name}"` : ""} (Manual).`
      : `Scheduled run${s.name ? ` for "${s.name}"` : ""} (${labelOf(when)}).`;
    return { text:rows.length ? `${head}\nRecent runs (read a file below only if you need its details):\n${rows.join("\n")}` : `${head} This is its first run.`, linked };
  }

  // A notice about the schedule itself opens its latest run (a notice needs a Line to open).
  function lastRunRoute(s) {
    const r = s.runs?.[0], p = r && projectOf(r.project);
    return p ? { projectId:p.id, slug:r.slug } : {};
  }
  // One run: a new Line (or the next Work on its one Line). trigger: "scheduled" or "manual". Returns { project, slug } or null.
  async function fire(s, { trigger = "scheduled", slot = 0 } = {}) {
    const key = s.id;
    if (starting.has(key)) throw failure("STARTING", "It is starting already.", 409);
    starting.add(key);
    try {
      if (service.closed || service.closing || service.cloudOnly || service.runtimeBusy) return null;
      await openFolders();
      if (service.closed || service.foldersHeld || service.runtimeBusy) return null;
      const project = s.project === QUICK ? service.store.quickLines() : projectOf(s.project);
      if (!project) { s.error = "Its project is not on this computer now."; save(); return null; }
      const active = activeRun(s);
      if (active) {
        if (trigger === "manual") throw Object.assign(failure("ACTIVE", "A run of this schedule is working now.", 409), { run:active });
        return null; // Still running from before: it starts when that ends, if still within its time.
      }
      const month = monthOf(now()), used = s.spent?.month === month ? s.spent.usd : 0;
      if (s.monthCap > 0 && used >= s.monthCap) {
        if (slot) s.last = slot;
        s.skipped = month; save();
        notify({ title:"Schedule skipped", body:`${s.name || firstLine(s.instructions)}: this month's $${s.monthCap} cap is used up.`, ...lastRunRoute(s), kind:"cap" });
        if (trigger === "manual") throw failure("MONTH_CAP", `This month's $${s.monthCap} cap is used up.`, 409);
        return null;
      }
      if (slot) s.last = slot;
      delete s.error; delete s.skipped; save();
      const n = (s.count || 0) + 1, at = now();
      const front = { schedule:s.id, "schedule name":s.name || null, "schedule run":String(n), "schedule trigger":trigger, ...(s.cap > 0 ? { "spend cap":String(s.cap) } : {}) };
      let slug = "";
      const keptDoc = s.mode === "continue" && s.line ? docOf(project, s.line) : null;
      const keep = Boolean(keptDoc && !/^(archived|merged|outdated|closed)$/.test(keptDoc.status || ""));
      if (keep) {
        slug = s.line;
        await service.continueScheduled(project, slug, { text:s.instructions || service.firstAskOf(project, slug), preset:s.preset, front });
      } else {
        const { text:note, linked } = s.mode === "continue" ? { text:"", linked:[] } : siblingNote(s, project);
        if (linked.length) front["schedule linked"] = linked.join(",");
        const title = s.name ? `${s.name} · ${shortDate(at)}` : "";
        slug = await service.startScheduled(project, { text:s.instructions, title, preset:s.preset, front, note });
        if (s.mode === "continue") s.line = slug;
      }
      s.count = n; s.ranAt = at;
      if (s.when?.every === "once" && trigger === "scheduled") s.ended = true;
      s.runs = [{ project:s.project === QUICK ? QUICK : project.id, slug, n, at, trigger }, ...(s.runs || [])].slice(0, RUNS_KEPT);
      save();
      // It could not even begin (its agent missing, a folder gone): the Line says why, and so does the notice.
      const after = docOf(project, slug);
      if (after?.status === "stopped") notify({ title:"Schedule could not start", body:`${after.title || slug}: ${after.front.why || "Stopped"}`, projectId:project.id, slug, kind:"error" });
      service.changed?.(project);
      return { project:s.project === QUICK ? QUICK : project.id, slug };
    } catch (error) {
      if (error.code === "ACTIVE" || error.code === "MONTH_CAP" || error.code === "STARTING") throw error;
      s.error = clean(error?.message || "Could not start", 300); save();
      notify({ title:"Schedule could not start", body:`${s.name || firstLine(s.instructions)}: ${s.error}`, ...lastRunRoute(s), kind:"error" });
      if (trigger === "manual") throw failure(error.code || "CANNOT_START", s.error, error.status || 409);
      return null;
    } finally {
      starting.delete(key);
    }
  }
  // Run now: at once, without moving the next scheduled time.
  async function trigger(id) {
    const s = get(id);
    if (!s) throw failure("NOT_FOUND", "That schedule was turned off.", 404);
    const run = await fire(s, { trigger:"manual" });
    if (!run) throw failure("CANNOT_START", s.error || "It cannot start on this computer now.", 409);
    return run;
  }

  // A run's Work ended: its cost goes on the month, the first finished run names an unnamed schedule, and the person hears as they chose.
  function ended(project, slug, run, doc) {
    const s = get(String(doc.front.schedule || ""));
    if (!s) return;
    const usd = run.cost;
    if (usd > 0) {
      const month = monthOf(now());
      if (s.spent?.month !== month) s.spent = { month, usd:0 };
      s.spent.usd = Math.round((s.spent.usd + usd) * 10000) / 10000;
    }
    if (!s.name && doc.status !== "stopped") {
      const title = F.shownTitle(doc) || doc.title || "";
      if (title && !/^[\d\s#.-]+$/.test(title)) s.name = clean(title, 120);
    }
    const r = (s.runs || []).find(x => x.slug === slug);
    if (r) r.title = F.shownTitle(doc) || doc.title || slug;
    save();
    if (run.capHit) return;
    const title = s.name || F.shownTitle(doc) || slug, why = String(doc.front.why || "");
    const said = clean(F.firstPara?.(run.said || "") || run.said || "", 160);
    if (doc.status === "waiting") { if (s.notify !== "quiet") notify({ title:"Needs you", body:`${title}: ${why || "Your answer"}`, projectId:project.id, slug, kind:"waiting" }); }
    else if (s.notify === "all") {
      if (doc.status === "stopped") notify({ title:"Schedule stopped", body:`${title}: ${why || "Stopped"}`, projectId:project.id, slug, kind:"stopped" });
      else notify({ title:"Schedule done", body:said ? `${title}: ${said}` : title, projectId:project.id, slug, kind:"done" });
    }
  }

  // What a run Line shows of its schedule: its pill, and the runs before and after it.
  function lineInfo(id, { projectId = "", slug = "", full = false } = {}) {
    const s = get(id);
    if (!s) return { off:true };
    const when = normalizeWhen(s.when);
    const out = { name:s.name || firstLine(s.instructions), label:labelOf(when), manual:when?.every === "manual", paused:Boolean(s.paused), off:false, ...(s.ended ? { ended:true } : {}) };
    if (!full) return out;
    const runs = [];
    for (const r of s.runs || []) if (!runs.some(x => x.project === r.project && x.slug === r.slug)) runs.push(r);
    const own = runs.findIndex(r => r.slug === slug && (r.project === projectId || (r.project === QUICK && projectOf(QUICK)?.id === projectId)));
    const at = r => (r ? { project:r.project === QUICK ? projectOf(QUICK)?.id || QUICK : r.project, slug:r.slug } : null);
    return { ...out, runs:runs.length, prev:own >= 0 ? at(runs[own + 1]) : null, next:own > 0 ? at(runs[own - 1]) : null, next_run:s.paused || s.ended ? 0 : nextSlot(when, now(), s.since) };
  }
  // Schedules an agent made in this Line, for its cards. Indexed per version so makeState stays O(1) per Line.
  let madeIndex = null, madeVersion = -1;
  function madeIn(projectId, slug) {
    if (!list.length) return [];
    if (madeVersion !== version) {
      madeIndex = new Map();
      for (const s of list) {
        if (!s.createdBy?.project || !s.createdBy?.slug) continue;
        const key = `${s.createdBy.project}\0${s.createdBy.slug}`;
        const when = normalizeWhen(s.when);
        const row = { id:s.id, name:s.name || "", shown:s.name || firstLine(s.instructions), label:labelOf(when), manual:when?.every === "manual", paused:Boolean(s.paused), project:s.project, step:s.createdBy.step || "" };
        const bucket = madeIndex.get(key);
        if (bucket) bucket.push(row); else madeIndex.set(key, [row]);
      }
      madeVersion = version;
    }
    const found = madeIndex.get(`${projectId}\0${slug}`);
    return found ? found.map(row => ({ ...row })) : [];
  }
  // For the sidebar's quiet mark: how many, how many at work, how many waiting for the person.
  let counted = null;
  function summary() {
    // The page asks every few seconds: a run's state is looked at most every 4 s.
    if (counted && now() - counted.at < 4000 && counted.version === version) return counted.value;
    let running = 0, needs = 0;
    if (!service.foldersHeld) for (const s of list) {
      const r = s.runs?.[0], p = r && projectOf(r.project);
      if (!p) continue;
      try {
        if (service.lineBusy?.(p, r.slug)) running++;
        else if (service.lineFront?.(p, r.slug)?.status === "waiting") needs++;
      } catch { /* A Line deleted by hand is simply not counted. */ }
    }
    counted = { at:now(), version, value:{ count:list.length, running, needs } };
    return counted.value;
  }

  // What is due and not yet started. Missed runs (computer asleep, PenEcho closed) come as one run, the latest one missed.
  function due(at = now()) {
    return list.filter(s => {
      if (s.paused || s.ended || starting.has(s.id)) return false;
      const slot = lastSlot(normalizeWhen(s.when), at, s.since || 0);
      // A one-time run set for this very minute still runs; any other slot must come after the time it was set.
      const after = s.when?.every === "once" ? (s.since || 0) - 60000 : s.since || 0;
      return slot && slot > after && slot > (s.last || 0);
    });
  }
  async function tick() {
    if (closed || ticking) return ticking;
    const at = now();
    if (at - bornAt < firstLookMs) return;
    ticking = (async () => { for (const s of due(at)) await fire(s, { slot:lastSlot(normalizeWhen(s.when), at, s.since || 0) }).catch(() => {}); })().finally(() => { ticking = null; });
    return ticking;
  }
  function start() {
    if (timer || closed) return;
    timer = setInterval(() => { tick().catch(() => {}); }, everyMs);
    timer.unref?.();
  }
  function close() { closed = true; clearInterval(timer); timer = null; }
  return { version:() => version, get, view, views, list:() => list.map(s => ({ ...s })), all:() => list, create, update, remove, trigger, fire, ended, lineInfo, madeIn, summary, due, tick, start, close, siblingNote, file };
}

module.exports = { createSchedules, normalizeWhen, labelOf, lastSlot, nextSlot, QUICK, MIN_INTERVAL };
