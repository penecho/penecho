"use strict";
// A project's Memory and Topics: their versions, areas, building and merging.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { isPidAlive } = require("../../../packages/platform/instance-control.js");
const Knowledge = require("../../projects/knowledge.js");
const { failure } = require("../../projects/store.js");
const Memory = require("../../projects/memory.js");
const { ARCHIVED } = require("./steps.js");
const { BUILD_TOPICS, LAYOUT_RETRY_MS, MEMORY_VERSION, TOPICS_HISTORY, TOPICS_VERSION } = require("./names.js");

module.exports = class KnowledgePart {
  // A folder an older PenEcho made (layout 1, Lines in topics/) moves to today's layout the first time it is looked at with
  // nothing running on it: an agent of this PenEcho, one left from before a restart, or a conversation of the project at work now.
  // layout.js moves it, rewrites the links, and keeps a log that undoes it. A folder the person moved back stays as it is.
  ensureLayout(project) {
    if (!project?.docsPath || !fs.existsSync(project.docsPath) || this.store.layoutOf(project) !== 1 || L.readState(project.docsPath)?.stay) return false;
    const key = project.docsPath, last = this.layoutTried?.get(key) || 0;
    if (Date.now() - last < LAYOUT_RETRY_MS) return false;
    (this.layoutTried ||= new Map()).set(key, Date.now());
    if (this.layoutBusy(project)) return false;
    let result;
    try { result = L.migrate(project.docsPath, { why:`PenEcho ${require("../../../package.json").version} opened a layout-1 folder` }); }
    catch (error) { result = { moved:false, reason:error.message }; }
    this.store.forgetLayout(project);
    if (!result.moved) { process.emitWarning(`PenEcho could not move ${project.docsPath} to the new folder layout: ${result.reason}`); return false; }
    this.layoutTried.delete(key);
    try { this.store.refreshMemory(project); } catch { /* MEMORY.md says it on the next look. */ }
    this.states.delete(project.id);
    this.folderWatch.touch(project.docsPath);
    return true;
  }
  layoutBusy(project) {
    const mine = key => String(key).startsWith(`${project.id}/`);
    if ([...this.runs.keys()].some(mine) || [...(this.live?.keys() || [])].some(key => mine(key) && this.live.get(key)?.size)) return true;
    let left = [];
    try { left = JSON.parse(fs.readFileSync(this.activeFile, "utf8")); } catch { /* Nothing was running. */ }
    if ((Array.isArray(left) ? left : []).some(entry => mine(entry?.key || entry) && isPidAlive(entry?.pid || 0))) return true;
    return Object.values(this.conversations?.records || {}).some(rec => rec.projectId === project.id && (rec.active || rec.turnOpen) && this.conversations.isActive(rec));
  }
  // MEMORY.md is kept by agents with its command and read-only on PenEcho's pages. Its earlier versions, which PenEcho and the
  // memory command keep in .history, can come back: the newest first, without the one it is now.
  memoryVersions(project) {
    let dir;
    try { dir = this.store.resolve(project, ".history"); } catch { return { versions:[] }; }
    const now = this.store.exists(project, "MEMORY.md") ? this.store.readText(project, "MEMORY.md").text : "";
    const at = id => Date.parse(id.replace(/__MEMORY\.md$/, "").replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z$/, "T$1:$2:$3.$4Z")) || 0;
    const names = fs.readdirSync(dir).filter(name => MEMORY_VERSION.test(name)).sort().reverse();
    const versions = [], seen = new Set([now]);
    for (const id of names) {
      let text;
      try { text = fs.readFileSync(path.join(dir, id), "utf8"); } catch { continue; }
      if (seen.has(text)) continue;
      seen.add(text);
      const m = Memory.parse(text);
      versions.push({ id, at:at(id), lines:m.found ? Memory.SECTIONS.reduce((n, s) => n + m.sections[s].length, 0) : null });
    }
    return { versions:versions.slice(0, 20) };
  }
  // The version it is now is kept first, so bringing an earlier one back can be undone.
  restoreMemory(project, { id } = {}) {
    if (!MEMORY_VERSION.test(String(id || ""))) throw failure("BAD_PATH", "That is not an earlier version of MEMORY.md.");
    const text = this.store.readText(project, `.history/${id}`).text, before = this.store.exists(project, "MEMORY.md") ? this.store.readText(project, "MEMORY.md").text : null;
    this.store.writeText(project, "MEMORY.md", text, { history:true });
    this.sync(project);
    const undo = before == null ? "" : this.memoryVersions(project).versions.find(v => { try { return this.store.readText(project, `.history/${v.id}`).text === before; } catch { return false; } })?.id || "";
    return { ok:true, undo };
  }
  assertKnowledgeEditable(project) {
    if (!Knowledge.topicsOn(project) || project.myCanvases || project.quickLines) throw failure("TOPICS_OFF", "Topics can't be changed in this project.", 409);
    if (this.store.layoutOf(project) !== L.VERSION) throw failure("OLD_LAYOUT", "This project must use the current folder layout before you can manage Topics.", 409);
    if (this.startingTopicsJobs?.has(project.id) || this.topicsBuild(project)) throw failure("BUSY", "Wait until the current Topics Run finishes, then try again.", 409);
  }
  knownAreaNames(project, topics = Knowledge.topicsOf(project.docsPath)) {
    const names = [], seen = new Set(), keyOf = v => v.normalize("NFKC").toLowerCase();
    for (const raw of [...Knowledge.areasOf(project.docsPath), ...topics.map(t => t.area)]) {
      const clean = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
      if (!clean || seen.has(keyOf(clean))) continue;
      seen.add(keyOf(clean));
      names.push(clean);
    }
    return names;
  }
  validateAreaName(raw, { required = true } = {}) {
    const clean = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (!clean) {
      if (!required) return "";
      throw failure("BAD_AREA", "Enter a Tier 1 name of 1–80 characters.", 400);
    }
    if (clean.length > 80 || /[\x00-\x1f\x7f*[\]]/.test(clean)) throw failure("BAD_AREA", "Enter a Tier 1 name of 1–80 characters without *, [ or ].", 400);
    if (/^other$/i.test(clean) || /^not in a topic\b/i.test(clean)) throw failure("BAD_AREA", "Choose another Tier 1 name — “Other” is reserved for ungrouped Topics.", 400);
    return clean;
  }
  validateAreaGoal(raw) {
    const clean = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (clean.length > 200 || /[\x00-\x1f\x7f]/.test(clean)) throw failure("BAD_GOAL", "Enter a short description of up to 200 characters.", 400);
    return clean;
  }
  resolveKnowledgeTopic(project, rawPath, topics = Knowledge.topicsOf(project.docsPath)) {
    const relPath = typeof rawPath === "string" ? rawPath.replace(/\\/g, "/").trim() : "";
    if (!/^topics\/[^/\\]+\.md$/.test(relPath) || relPath.includes("..")) throw failure("BAD_PATH", "That is not a Topic file path.", 400);
    const topic = topics.find(t => t.path === relPath);
    if (!topic) throw failure("NOT_FOUND", "That Topic is not in the folder any more.", 404);
    return { relPath, topic, file:this.store.resolve(project, relPath, { forWrite:true }) };
  }
  readUnderstandingText(project) {
    return this.store.exists(project, L.UNDERSTANDING) ? this.store.readText(project, L.UNDERSTANDING).text : "";
  }
  createKnowledgeTopic(project, input) {
    this.assertKnowledgeEditable(project);
    const clean = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const title = clean(input?.title), goal = clean(input?.goal);
    if (!title || title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) throw failure("BAD_TITLE", "Enter a Topic name of 1–120 characters.", 400);
    if (goal.length > 300 || /[\x00-\x1f\x7f]/.test(goal)) throw failure("BAD_GOAL", "Enter a short scope of up to 300 characters.", 400);
    const topics = Knowledge.topicsOf(project.docsPath), nameKey = value => value.normalize("NFKC").toLowerCase();
    if (topics.some(topic => nameKey(clean(topic.title)) === nameKey(title))) throw failure("TOPIC_EXISTS", "A Topic already has that name. Choose another name.", 409);
    let area = this.validateAreaName(input?.area, { required:false });
    const parentId = clean(input?.parentId || input?.parent);
    if (parentId) {
      const parent = topics.find(t => t.id === parentId);
      if (!parent) throw failure("NOT_FOUND", "The chosen parent Topic is no longer there.", 404);
      if (parent.parent) throw failure("BAD_PARENT", "Subtopics can only be nested two levels deep.", 400);
      if (!area && parent.area) area = clean(parent.area);
    }
    const existingAreas = this.knownAreaNames(project, topics);
    if (area) {
      const match = existingAreas.find(a => nameKey(a) === nameKey(area));
      if (match) area = match;
      else if (existingAreas.length >= Knowledge.MAX_AREAS) throw failure("AREAS_FULL", "This project has reached its Tier 1 limit.", 409);
    }
    const base = F.slugify(title), safeBase = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base) ? `topic-${base}` : base;
    const topicsDir = this.store.resolve(project, L.TOPICS, { forWrite:true });
    let names;
    try { names = fs.readdirSync(topicsDir); } catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
    if (names.filter(name => name.endsWith(".md")).length >= Knowledge.MAX_TOPICS) throw failure("TOPICS_FULL", "This project has reached its Topic limit.", 409);
    const byName = new Map(names.map(n => [nameKey(n), n]));
    let slug = safeBase;
    if (byName.has(nameKey(`${slug}.md`))) {
      const occupant = topics.find(t => nameKey(path.basename(t.path)) === nameKey(`${slug}.md`));
      const occupantBase = occupant ? F.slugify(clean(occupant.title)) : "";
      if (!occupant || occupantBase === base) throw failure("TOPIC_EXISTS", "That name maps to an existing Topic file. Choose another name.", 409);
      let n = 2;
      while (byName.has(nameKey(`${safeBase}-${n}.md`))) n++;
      slug = `${safeBase}-${n}`;
    }
    const relative = `${L.TOPICS}/${slug}.md`;
    const ids = new Set(topics.map(topic => topic.id));
    let id;
    do { id = `topic-${randomBytes(4).toString("hex")}`; } while (ids.has(id));
    const date = F.nowLabel().slice(0, 10);
    try { this.store.writeText(project, relative, Knowledge.emptyTopic({ id, title, area, goal, parentId, date }), { createOnly:true }); }
    catch (error) { if (error.code === "EEXIST") throw failure("TOPIC_EXISTS", "That name maps to an existing Topic file. Choose another name.", 409); throw error; }
    const uBefore = this.readUnderstandingText(project);
    const uAfter = Knowledge.upsertTopicInUnderstanding(uBefore, { title, relPath:relative, area, goal, projectName:project.name, date });
    if (uAfter !== uBefore && uAfter.trim()) this.store.writeText(project, L.UNDERSTANDING, uAfter);
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    return { path:relative, id, title, area, goal, parent:parentId };
  }
  updateKnowledgeTopic(project, input) {
    this.assertKnowledgeEditable(project);
    const clean = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const topics = Knowledge.topicsOf(project.docsPath), nameKey = value => value.normalize("NFKC").toLowerCase();
    const { relPath, topic } = this.resolveKnowledgeTopic(project, input?.path, topics);
    const title = clean(input?.title);
    if (!title || title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) throw failure("BAD_TITLE", "Enter a Topic name of 1–120 characters.", 400);
    if (topics.some(other => other.path !== relPath && nameKey(clean(other.title)) === nameKey(title))) throw failure("TOPIC_EXISTS", "A Topic already has that name. Choose another name.", 409);
    const hasArea = typeof input?.area === "string";
    let area = topic.area;
    if (hasArea) {
      area = this.validateAreaName(input.area, { required:false });
      if (area) {
        const existingAreas = this.knownAreaNames(project, topics);
        const match = existingAreas.find(a => nameKey(a) === nameKey(area));
        if (match) area = match;
        else if (existingAreas.length >= Knowledge.MAX_AREAS) throw failure("AREAS_FULL", "This project has reached its Tier 1 limit.", 409);
      }
    }
    const hasGoal = typeof input?.goal === "string";
    const goal = hasGoal ? clean(input.goal) : topic.goal;
    if (hasGoal && (goal.length > 300 || /[\x00-\x1f\x7f]/.test(goal))) throw failure("BAD_GOAL", "Enter a short scope of up to 300 characters.", 400);
    const date = F.nowLabel().slice(0, 10);
    const before = this.store.readText(project, relPath).text;
    const next = Knowledge.updateTopicMarkdown(before, { title, area, hasArea, goal, hasGoal:hasGoal && goal !== topic.goal, date });
    this.store.writeText(project, relPath, next);
    const uBefore = this.readUnderstandingText(project);
    const uAfter = Knowledge.updateTopicInUnderstanding(uBefore, { relPath, title, area, hasArea:hasArea && nameKey(area) !== nameKey(topic.area), oldGoal:topic.goal, goal, hasGoal:hasGoal && goal !== topic.goal, projectName:project.name, date });
    if (uAfter !== uBefore && uAfter.trim()) this.store.writeText(project, L.UNDERSTANDING, uAfter);
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    return { path:relPath, id:topic.id, title, area, goal };
  }
  deleteKnowledgeTopic(project, input) {
    this.assertKnowledgeEditable(project);
    const topics = Knowledge.topicsOf(project.docsPath);
    const { relPath, topic, file } = this.resolveKnowledgeTopic(project, input?.path, topics);
    const undo = this.keepTopics(project, { copy:true });
    const date = F.nowLabel().slice(0, 10);
    if (topic.id) {
      for (const child of topics) {
        if (child.parent !== topic.id || child.path === relPath) continue;
        const cText = this.store.readText(project, child.path).text;
        const cNext = Knowledge.updateTopicMarkdown(cText, { hasParentId:true, parentId:"", ...(topic.area && !child.area ? { hasArea:true, area:topic.area } : {}), date });
        this.store.writeText(project, child.path, cNext);
      }
    }
    fs.unlinkSync(file);
    this.store.cache.delete(file);
    const uBefore = this.readUnderstandingText(project);
    if (uBefore) {
      const uAfter = Knowledge.removeTopicFromUnderstanding(uBefore, { relPath, date });
      if (uAfter !== uBefore) this.store.writeText(project, L.UNDERSTANDING, uAfter);
    }
    this.store.onWrite?.(project);
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    return { ok:true, path:relPath, title:topic.title, area:topic.area, undo };
  }
  createTopicArea(project, input) {
    this.assertKnowledgeEditable(project);
    const name = this.validateAreaName(input?.name, { required:true });
    const goal = this.validateAreaGoal(input?.goal);
    const existingAreas = this.knownAreaNames(project), nameKey = value => value.normalize("NFKC").toLowerCase();
    if (existingAreas.some(a => nameKey(a) === nameKey(name))) throw failure("AREA_EXISTS", "A Tier 1 topic already has that name. Choose another name.", 409);
    if (existingAreas.length >= Knowledge.MAX_AREAS) throw failure("AREAS_FULL", "This project has reached its Tier 1 limit.", 409);
    const date = F.nowLabel().slice(0, 10);
    const uBefore = this.readUnderstandingText(project);
    const uAfter = Knowledge.upsertAreaInUnderstanding(uBefore, { name, goal, hasGoal:Boolean(goal), projectName:project.name, date });
    this.store.writeText(project, L.UNDERSTANDING, uAfter);
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    return { name, goal, topic:`area:${name}` };
  }
  updateTopicArea(project, input) {
    this.assertKnowledgeEditable(project);
    const clean = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const topics = Knowledge.topicsOf(project.docsPath), existingAreas = this.knownAreaNames(project, topics);
    const nameKey = value => value.normalize("NFKC").toLowerCase();
    const target = clean(input?.name);
    const existingName = existingAreas.find(a => nameKey(a) === nameKey(target));
    if (!existingName) throw failure("NOT_FOUND", "That Tier 1 topic is not in this project any more.", 404);
    const newName = input?.newName !== undefined ? this.validateAreaName(input.newName, { required:true }) : existingName;
    const hasGoal = typeof input?.goal === "string";
    const goal = hasGoal ? this.validateAreaGoal(input.goal) : "";
    if (nameKey(newName) !== nameKey(existingName) && existingAreas.some(a => nameKey(a) === nameKey(newName))) {
      throw failure("AREA_EXISTS", "A Tier 1 topic already has that name. Choose another name.", 409);
    }
    const date = F.nowLabel().slice(0, 10);
    const uBefore = this.readUnderstandingText(project);
    if (uBefore || hasGoal) {
      const uAfter = Knowledge.renameAreaInUnderstanding(uBefore, { oldName:existingName, newName, goal, hasGoal, projectName:project.name, date });
      if (uAfter !== uBefore && uAfter.trim()) this.store.writeText(project, L.UNDERSTANDING, uAfter);
    }
    let updatedTopics = 0;
    for (const topic of topics) {
      if (nameKey(clean(topic.area)) !== nameKey(existingName)) continue;
      if (topic.area === newName) continue;
      const before = this.store.readText(project, topic.path).text;
      const next = Knowledge.updateTopicMarkdown(before, { hasArea:true, area:newName, date });
      this.store.writeText(project, topic.path, next);
      updatedTopics++;
    }
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    const details = Knowledge.areaDetailsOf(project.docsPath);
    return { name:newName, previousName:existingName, goal:hasGoal ? goal : (details[newName] || ""), updatedTopics, topic:`area:${newName}` };
  }
  deleteTopicArea(project, input) {
    this.assertKnowledgeEditable(project);
    const clean = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const topics = Knowledge.topicsOf(project.docsPath), existingAreas = this.knownAreaNames(project, topics);
    const nameKey = value => value.normalize("NFKC").toLowerCase();
    const target = clean(input?.name);
    const existingName = existingAreas.find(a => nameKey(a) === nameKey(target));
    if (!existingName) throw failure("NOT_FOUND", "That Tier 1 topic is not in this project any more.", 404);
    const mode = input?.mode === undefined ? "ungroup" : String(input.mode);
    if (mode !== "ungroup" && mode !== "delete-topics") throw failure("BAD_MODE", "Choose whether to keep or delete Topics in this Tier 1 group.", 400);
    const undo = this.keepTopics(project, { copy:true });
    const date = F.nowLabel().slice(0, 10);
    const matched = topics.filter(t => nameKey(clean(t.area)) === nameKey(existingName));
    if (mode === "delete-topics") {
      const deletedIds = new Set(matched.map(t => t.id).filter(Boolean));
      const deletedPaths = new Set(matched.map(t => t.path));
      if (deletedIds.size) {
        for (const child of topics) {
          if (deletedPaths.has(child.path) || !deletedIds.has(child.parent)) continue;
          const cText = this.store.readText(project, child.path).text;
          this.store.writeText(project, child.path, Knowledge.updateTopicMarkdown(cText, { hasParentId:true, parentId:"", date }));
        }
      }
      for (const topic of matched) {
        const file = this.store.resolve(project, topic.path, { forWrite:true });
        if (fs.existsSync(file)) fs.unlinkSync(file);
        this.store.cache.delete(file);
      }
      const uBefore = this.readUnderstandingText(project);
      if (uBefore) {
        const uAfter = Knowledge.deleteAreaInUnderstanding(uBefore, { name:existingName, removeTopicPaths:matched.map(t => t.path), date });
        if (uAfter !== uBefore) this.store.writeText(project, L.UNDERSTANDING, uAfter);
      }
    } else {
      for (const topic of matched) {
        const before = this.store.readText(project, topic.path).text;
        this.store.writeText(project, topic.path, Knowledge.updateTopicMarkdown(before, { hasArea:true, area:"", date }));
      }
      const uBefore = this.readUnderstandingText(project);
      if (uBefore) {
        const uAfter = Knowledge.deleteAreaInUnderstanding(uBefore, { name:existingName, removeTopicPaths:[], date });
        if (uAfter !== uBefore) this.store.writeText(project, L.UNDERSTANDING, uAfter);
      }
    }
    this.store.onWrite?.(project);
    this.stateVersion++;
    this.onChange(project.id);
    this.sync(project);
    return { ok:true, name:existingName, mode, affectedTopics:matched.length, undo };
  }
  async startTopicsJob(project, start) {
    const pending = this.startingTopicsJobs ||= new Set();
    if (pending.has(project.id)) throw failure("BUSY", "A Topics job is starting. Try again once it finishes.", 409);
    pending.add(project.id);
    try { return await start(); } finally { pending.delete(project.id); }
  }
  // Build Topics (PE-428): a line whose agent reads the project's current Lines and writes understanding.md and its first Topics, as
  // .penecho/topics-guide.md says. Only on a click, only while the project has Lines and no Topics, and only in the docs folder.
  // A build already going is the one you get back.
  // Rebuild: the Topics and understanding.md there are now go to .penecho/topics-history/<time>/ first, so Recover brings them back.
  // Its agent: the saved one picked for it, else the one Settings keeps for Topics, else the default, as any Ask.
  async buildTopics(project, { agent = "", preset = "", rebuild = false, beforeLaunch = null } = {}) {
    if (!Knowledge.topicsOn(project)) throw failure("TOPICS_OFF", "Topics are off in this project.", 409);
    beforeLaunch?.();
    if (this.store.layoutOf(project) !== L.VERSION) throw failure("OLD_LAYOUT", "This project's folder is still being moved to the new layout. Try again in a minute.", 409);
    const scan = this.store.scan(project), going = this.topicsBuild(project, scan);
    if (going) return { slug:going.slug, existing:true };
    return this.startTopicsJob(project, () => this.launchTopicsBuild(project, scan, { agent, preset, rebuild, beforeLaunch }));
  }
  async launchTopicsBuild(project, scan, { agent, preset, rebuild, beforeLaunch }) {
    const had = Knowledge.topicsOf(project.docsPath).length > 0;
    if (had && !rebuild) throw failure("HAS_TOPICS", "This project has Topics already.", 409);
    const current = scan.topics.filter(t => !ARCHIVED.has(t.doc.status) && t.doc.front.job !== BUILD_TOPICS);
    if (!current.length) throw failure("NO_LINES", "There are no Tasks to build Topics from yet.", 400);
    const kept = rebuild ? this.keepTopics(project) : "";
    const from = `from its ${current.length === 1 ? "Line" : `${current.length} current Lines`}`;
    const text = `${kept ? `Rebuild this project's Topics ${from}. The earlier ones and understanding.md are in .penecho/topics-history/${kept}/: keep a Topic's name and id from there when its subject still fits.` : `Build this project's Topics ${from}.`} Read each Line in lines/ (not archive/), with a Work's detail in works/ only when you need it, and write understanding.md and the Topics in topics/ as .penecho/topics-guide.md says. Put every current Line in exactly one Topic's Lines table, with about 4 to 8 top-level Topics. Change no Line.`;
    const saved = agent ? null : preset ? this.presets?.get(preset) : this.presets?.jobPreset("topics");
    const { slug } = await this.createTopic(project, { text, title:kept ? "Rebuild Topics" : "Build Topics", kinds:["ask", "work"], agent:agent || saved?.agent || "", preset:saved?.id || "", start:false, chosen:{ offMain:true } });
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { job:BUILD_TOPICS, git:"no", "title by":"you" }));
    await this.begin(project, slug, { beforeLaunch });
    return { slug, ...(kept ? { kept } : {}) };
  }
  // Merge two Topics (PE-457): a line whose agent moves everything one Topic holds into the other, as .penecho/topics-guide.md says
  // under "Merge". The Topics as they are now are copied to .penecho/topics-history/<time>/ first, so Recover brings them back.
  // One line writes the Topics at a time, so it is a Topics job like a build.
  async mergeTopics(project, { into = "", from = "", preset = "" } = {}) {
    if (!Knowledge.topicsOn(project)) throw failure("TOPICS_OFF", "Topics are off in this project.", 409);
    if (this.store.layoutOf(project) !== L.VERSION) throw failure("OLD_LAYOUT", "This project's folder is still being moved to the new layout. Try again in a minute.", 409);
    const topics = Knowledge.topicsOf(project.docsPath), keep = topics.find(t => t.path === into), gone = topics.find(t => t.path === from);
    if (!keep || !gone) throw failure("NOT_FOUND", "That Topic is not in the folder any more.", 404);
    if (keep.path === gone.path) throw failure("BAD_MERGE", "A Topic cannot be merged into itself.");
    const going = this.topicsBuild(project);
    if (going) throw failure("BUSY", `"${F.shownTitle(going.doc) || going.slug}" is writing the Topics now. Merge once it finishes.`, 409);
    return this.startTopicsJob(project, () => this.launchTopicsMerge(project, keep, gone, preset));
  }
  async launchTopicsMerge(project, keep, gone, preset) {
    const kept = this.keepTopics(project, { copy:true });
    const text = `Merge the Topic "${gone.title}" (${gone.path}) into the Topic "${keep.title}" (${keep.path}), as .penecho/topics-guide.md says: keep ${keep.path}${keep.id ? ` and its id ${keep.id}` : ""}, move every requirement, quote and Line of ${gone.path} into it so it reads as one requirements document that is true today, then delete ${gone.path}. Point everything that names it at ${keep.path} instead: Topics whose parent_id is ${gone.id || "its id"}, links in other Topics, and understanding.md. Both as they were are in .penecho/topics-history/${kept}/. Change no Line.`;
    const saved = preset ? this.presets?.get(preset) : this.presets?.jobPreset("topics");
    const { slug } = await this.createTopic(project, { text, title:`Merge ${gone.title} into ${keep.title}`, kinds:["ask", "work"], agent:saved?.agent || "", preset:saved?.id || "", start:false, chosen:{ offMain:true } });
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { job:BUILD_TOPICS, git:"no", "title by":"you" }));
    await this.begin(project, slug);
    return { slug, kept };
  }
  topicsBuild(project, scan = this.store.scan(project)) {
    return scan.topics.find(t => t.doc.front.job === BUILD_TOPICS && !F.FINISHED.has(t.doc.status) && !ARCHIVED.has(t.doc.status)) || null;
  }
  // The Topics and understanding.md as they are now, moved (or copied) to .penecho/topics-history/<time>/. Gives the folder's name, or "" when there were none.
  keepTopics(project, { copy = false } = {}) {
    const docs = project.docsPath, names = [...(fs.existsSync(path.join(docs, L.UNDERSTANDING)) ? [L.UNDERSTANDING] : []), ...(() => { try { return fs.readdirSync(path.join(docs, L.TOPICS)).filter(n => n.endsWith(".md")).map(n => `${L.TOPICS}/${n}`); } catch { return []; } })()];
    if (!names.length) return "";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-"), dir = path.join(docs, TOPICS_HISTORY, stamp);
    try {
      for (const rel of names) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive:true }); (copy ? fs.copyFileSync : fs.renameSync)(path.join(docs, rel), path.join(dir, rel)); }
    } finally { if (!copy) { this.store.cache.clear(); this.store.onWrite?.(project); } }
    return stamp;
  }
  // Earlier Topics a rebuild or a Recover put aside, newest first, with how many Topics each has.
  topicsVersions(project) {
    let stamps = [];
    try { stamps = fs.readdirSync(path.join(project.docsPath, TOPICS_HISTORY)).filter(n => TOPICS_VERSION.test(n)).sort().reverse(); } catch { /* None kept. */ }
    return { versions:stamps.slice(0, 20).map(id => {
      let topics = 0;
      try { topics = fs.readdirSync(path.join(project.docsPath, TOPICS_HISTORY, id, L.TOPICS)).filter(n => n.endsWith(".md")).length; } catch { /* Only understanding.md. */ }
      return { id, at:Date.parse(id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z$/, "T$1:$2:$3.$4Z")) || 0, topics };
    }) };
  }
  // Earlier Topics back. Those there now are put aside first, so this can be undone. Not while a build is writing them.
  restoreTopics(project, { id } = {}) {
    if (!TOPICS_VERSION.test(String(id || ""))) throw failure("BAD_PATH", "That is not an earlier set of Topics.");
    const from = path.join(project.docsPath, TOPICS_HISTORY, id);
    if (!fs.existsSync(from)) throw failure("NOT_FOUND", "Those Topics are not kept any more.", 404);
    if (this.startingTopicsJobs?.has(project.id) || this.topicsBuild(project)) throw failure("BUSY", "Topics are being built. Stop that Task first.", 409);
    let undo;
    try {
      undo = this.keepTopics(project);
      for (const rel of [L.UNDERSTANDING, ...(() => { try { return fs.readdirSync(path.join(from, L.TOPICS)).map(n => `${L.TOPICS}/${n}`); } catch { return []; } })()]) {
        if (!fs.existsSync(path.join(from, rel))) continue;
        fs.mkdirSync(path.dirname(path.join(project.docsPath, rel)), { recursive:true });
        fs.renameSync(path.join(from, rel), path.join(project.docsPath, rel));
      }
      fs.rmSync(from, { recursive:true, force:true });
    } finally { this.store.cache.clear(); this.changed(project); }
    this.sync(project);
    return { ok:true, undo };
  }
};
