"use strict";
// Projects: the list, a new one, and one project's state, Shelf, docs and memory.
const crypto = require("node:crypto");
const path = require("node:path");
const { NEXT } = require("./next.js");
const { examplesOfferOf } = require("../../projects/examples.js");
const { failure, clip, safeName, defaultBase, MY_CANVASES_ID, QUICK_LINES_ID } = require("../../projects/store.js");
const { annotateUsage } = require("../../usage/usage-stats.js");
const { removeExampleFolders } = require("./folders.js");

function addProjects(door) {
  async function projectListAsync({ held = false, rows = "" } = {}) {
    const known = new Set(rows.split(","));
    const mine = door.store.myCanvases({ create:false }), quick = door.store.quickLines({ create:false });
    const examplesOffer = door.examples ? examplesOfferOf(door.store, { skipFsCheck:held }) : null;
    const projects = [];
    for (const p of [...door.store.projects]) {
      if (!held) await new Promise(resolve => setImmediate(resolve));
      const summary = held ? { ...door.service.summaryFrom(p, null), missing:false } : await door.service.summaryOfAsync(p), notice = door.cloudShare?.noticeFor(p), syncedAt = door.cloudShare?.syncedAtFor?.(p) || 0;
      const { lines, landed, backlog, ...facts } = summary;
      let rowsTag = door.sidebarTags.get(lines);
      if (!rowsTag) {
        rowsTag = crypto.createHash("sha256").update(JSON.stringify([p.id, lines, landed, backlog])).digest("hex").slice(0, 24);
        door.sidebarTags.set(lines, rowsTag);
      }
      projects.push({ ...facts, rowsTag, ...(known.has(rowsTag) ? {} : { lines, landed, backlog }), ...(notice ? { cloudNotice:notice } : {}), ...(syncedAt ? { cloudSyncedAt:syncedAt } : {}) });
    }
    return {
      projects,
      base:defaultBase(), caseInsensitive:process.platform === "darwin" || process.platform === "win32", myCanvases:mine?.id || "", quickLines:quick?.id || "", quickLinesPath:quick?.docsPath || door.store.quickLinesPath(),
      ...(held ? { held:true } : {}),
      ...(door.schedules.all().length ? { schedules:door.schedules.summary() } : {}),
      ...((!held ? door.service.firstOpen() : door.store.projects.every(p => p.example)) ? { firstOpen:true } : {}),
      ...(examplesOffer ? { examplesOffer } : {}),
    };
  }
  // Virtual empty state for My Canvases before its folder exists in ~/Documents,
  // so first-launch blank Canvas + Notes & AI panel render without prompting macOS Documents access (PE-940).
  function virtualMyCanvasesState() {
    const docsBase = door.store.docsBase || defaultBase();
    return {
      format:2,
      project:{
        id:MY_CANVASES_ID, name:"My Canvases", color:"#6b7280", pinned:false, example:"",
        trunk:"main", here:"", git:false, code:false,
        docsPath:path.join(docsBase, "My Canvases"), docsParent:docsBase, codePaths:[],
        autoWake:true, follow:true, defaultAgent:"", roles:{},
        archived:false, archivedAt:0, myCanvases:true, quickLines:false, createdAt:0,
        lineOrder:[], lineSort:"time", favoriteFiles:[], canvasSkill:false, offerSkill:false,
        synced:false, skillFolders:0, projectMemory:false, projectTopics:false,
      },
      rev:"virtual:0", lines:[], landed:[], backlog:[], branches:{},
      notes:[], pictures:[], files:[], artifacts:[], filesShown:0, latestFiles:[],
      knowledge:[], areas:[], areaDetails:{}, understanding:false, readOnly:false,
    };
  }
  // Projects: the list, a new one, one from a folder.
  async function projectListRoutes(req, res, url, parts, method) {
    if (parts.length === 1) {
      if (method === "GET") return door.send(res, 200, await projectListAsync({ rows:url.searchParams.get("rows") || "" }));
      if (method === "POST") {
        const body = await door.readJson(req, 16384), known = new Set(door.store.projects.map(p => p.id));
        if (body?.useDefaultFolder === true && !body.docsPath) {
          const folder = safeName(String(body.name || "").trim(),"");
          if (!folder || folder === "." || folder === "..") throw failure("BAD_NAME","Give the project a name.");
          body.docsPath = path.join(door.store.docsBase,folder);
        }
        await door.reach(body?.fromGroup !== undefined ? [door.store.docsBase] : [body?.docsPath, body?.codePath]);
        // From a label of My Canvases: the project is made and its Canvases move into it.
        let made;
        if (body?.fromGroup !== undefined) made = await door.service.projectFromGroup(body);
        else { const project = door.store.create(body); door.store.syncGenerated(project, "Project"); made = { project:door.service.summaryOf(project) }; }
        if (!known.has(made.project.id)) annotateUsage(res, "project-new");
        return door.send(res, 200, made);
      }
      return false;
    }
    if (parts[1] === "import" && parts.length === 2 && method === "POST") {
      const known = new Set(door.store.projects.map(p => p.id)), body = await door.readJson(req, 16384);
      await door.reach([body?.docsPath]);
      const project = door.store.importFolder(body);
      door.store.syncGenerated(project, "Project");
      if (!known.has(project.id)) annotateUsage(res, "project-new");
      return door.send(res, 200, { project:door.service.summaryOf(project) });
    }
    // Virtual My Canvases state for UI views (?for=... / ?virtual=1) before its folder is created on first save (keeps macOS first launch prompt-free).
    if (parts[1] === MY_CANVASES_ID && method === "GET" && parts[2] === "state" && parts.length === 3 && (url.searchParams.has("for") || url.searchParams.get("virtual") === "1") && !door.store.myCanvases({ create:false })) {
      if (url.searchParams.get("rev") === "virtual:0") return door.send(res, 200, { same:true, rev:"virtual:0", shelfRev:"virtual:0" });
      return door.send(res, 200, { ...virtualMyCanvasesState(), shelfRev:"virtual:0" });
    }
    if (parts[2] === "code-map" && [MY_CANVASES_ID, QUICK_LINES_ID].includes(parts[1])) return door.codeMapRoutes.handle(req, res, { codePaths:[] }, parts.slice(3), url);
    return NEXT;
  }
  // One project: its state, Shelf, docs and memory.
  async function projectRoutes(req, res, url, parts, action, project, method) {
    if (action === "code-map") return door.codeMapRoutes.handle(req, res, project, parts.slice(3), url);
    if (!action) {
      if (method === "PATCH") {
        // A project's prompt can be long, and Chinese takes three bytes a character.
        const body = await door.readJson(req, 64 * 1024);
        if (door.openedOnlyBody(body)) {
          door.openedOnlyRequests.add(req);
          door.store.update(project.id, { opened:true });
          return door.send(res, 200, { ok:true });
        }
        if (!door.codeFoldersOnly(body)) { door.unnamedWrites.add(req); door.service.changed(project); }
        else door.service.changed(project, null, { routed:true });
        door.store.update(project.id, body);
        if (typeof body?.projectMemory === "boolean") await door.service.memorySwitched(project);
        if (body?.codePath !== undefined || body?.addCodePath || body?.removeCodePath) await door.service.resetCodeFolder(project);
        else if (body?.docsPath) door.service.conversations.rootsCache.delete(project.id);
        else if (typeof body?.name === "string" && project.trunkCache && !project.trunkCache.git) await door.service.refreshTrunk(project);
        door.service.sync(project);
        return door.send(res, 200, { ok:true });
      }
      if (method === "DELETE") {
        if (project.myCanvases) throw failure("KEPT", "My Canvases stays where it is. It cannot be removed.");
        if (project.quickLines) throw failure("KEPT", "Quick Tasks stays where it is. It cannot be removed.");
        door.service.stopAll(project); door.store.forget(project.id); removeExampleFolders(door.store, project, door.exOpts.root); return door.send(res, 200, { ok:true });
      }
      return false;
    }
    if (action === "state" && method === "GET") {
      // Check Git when first opened or when .git refs changed (e.g. user or agent ran git init / committed / switched branches).
      await door.service.watchTrunk(project);
      // ?for=light: what a page opens with, and &full= and &parts= for what it shows besides (light-state.js). ?for=rail, ?for=home or
      // ?for=line&line=: the same state with less in it (S1, PE-559). ?rev= answers { same:true } while nothing changed.
      const view = url.searchParams.get("for") || "", line = clip(url.searchParams.get("line") || "", 200);
      const wants = { line, full:clip(url.searchParams.get("full") || "", 8000), parts:clip(url.searchParams.get("parts") || "", 200) };
      const read = () => (view ? door.service.stateForAsync(project, view, wants) : door.service.wholeStateOfAsync(project));
      if (view && !door.service.stateViews.includes(view)) throw failure("BAD_VIEW", `There is no state for "${clip(view, 40)}".`, 400);
      const state = await read();
      door.service.scheduleShelfWarmup(project);
      if (view === "light") return door.sendLight(res, state, door.service.stateSince(project, state, url.searchParams.get("base") || "", { rev:url.searchParams.get("rev") || "" }));
      // ?base=: a page that keeps the whole state is sent only what changed since the one it has (PE-595).
      if (!view && url.searchParams.has("base")) return door.send(res, 200, door.service.stateSince(project, state, url.searchParams.get("base")));
      if (url.searchParams.get("rev") === state.rev) return door.send(res, 200, { same:true, rev:state.rev, shelfRev:door.service.shelfRevOf(project, state.rev) });
      // A line's page names the list of files it has (?files=, ?since=) and is sent only what changed in it.
      const out = view === "line" ? door.service.filesSince(state, url.searchParams.get("files") || "", Number(url.searchParams.get("since"))) : state;
      return door.send(res, 200, { ...out, shelfRev:door.service.shelfRevOf(project, state.rev) });
    }
    if (action === "telemetry" && method === "GET" && !parts[3]) {
      const since = Number(url.searchParams.get("since")) || 0;
      const line = clip(url.searchParams.get("line") || "", 200);
      const after = Number(url.searchParams.get("after")) || 0;
      const tail = url.searchParams.has("tail") ? Math.max(0, Math.min(4000, Number(url.searchParams.get("tail")) || 0)) : 200;
      return door.send(res, 200, door.service.telemetryOf(project, { since, line, after, tail }));
    }
    if (action === "shelf" && method === "GET" && !parts[3]) {
      return door.send(res, 200, await door.service.shelfView(project, {
        filter:url.searchParams.get("filter") || "",
        line:url.searchParams.get("line") || "",
        kind: url.searchParams.get("kind") || "all",
        who: url.searchParams.get("who") || "all",
        size: url.searchParams.get("size") || "",
        fav: url.searchParams.get("fav") || "",
        usage: url.searchParams.get("usage") || "",
        group: url.searchParams.get("group") || "",
        q: url.searchParams.get("q") || "",
        by: url.searchParams.get("by") || "time",
        stack: url.searchParams.has("stack") ? url.searchParams.get("stack") : "1",
        keysOnly: url.searchParams.get("keysOnly") || "",
        openPlace: url.searchParams.get("openPlace") || "",
        offset: url.searchParams.get("offset") || "0",
        limit: url.searchParams.get("limit") || "120",
      }));
    }
    if (action === "statistics" && method === "GET" && !parts[3]) {
      return door.send(res, 200, await door.service.statisticsView(project, {
        period: url.searchParams.get("period") || "30d",
        agent: url.searchParams.get("agent") || "all",
        rateLimit: url.searchParams.has("rateLimit") ? url.searchParams.get("rateLimit") : "50",
      }));
    }
    if (action === "reads" && method === "POST" && !parts[3]) {
      const body = await door.readJson(req, 512 * 1024);
      return door.send(res, 200, door.lineReads.write(project, { set:body?.set, seed:body?.seed }, slug => door.service.readVersionsOf(project, slug)));
    }
    if (action === "doc") {
      if (method === "GET") {
        const detail = url.searchParams.get("path"), doc = door.store.readText(project, detail);
        const workResult = await door.service.recoveredWorkResult(project, detail, doc);
        const codeLinks = door.isThisComputer(req) && door.workCodeLinks(project, detail, undefined, workResult);
        return door.send(res, 200, { path:detail, md:doc.text, hash:doc.hash, mtime:doc.mtime, ...(workResult ? { workResult } : {}), ...(codeLinks?.size ? { codeLinks:[...codeLinks.keys()] } : {}) });
      }
      if (method === "PUT") {
        const body = await door.readJson(req, 8 * 1024 * 1024);
        const saved = door.store.writeText(project, clip(body.path, 600), String(body.md ?? ""), { history:true, baseHash:body.baseHash || null });
        const m = String(body.path).match(/^(?:lines|topics)\/([^/]+)\.md$/);
        let picked = false;
        if (m && door.service.isLine(project, m[1])) picked = await door.service.pickUp(project, m[1], { wake:true });
        door.service.sync(project);
        return door.send(res, 200, { hash:saved.hash, mtime:saved.mtime, picked });
      }
      return false;
    }
    // The agents' own notes and the rules at the top of the code folder are outside the docs folder, so they stay on the computer running PenEcho.
    if (action === "memory" && method === "GET") {
      const local = door.isThisComputer(req);
      if (!parts[3]) return door.send(res, 200, await door.service.memoryLists(project, { local }));
      if (parts[3] !== "read") return false;
      if (!local) throw failure("LOCAL_ONLY", "This can only be read on the computer running PenEcho.", 403);
      return door.send(res, 200, await door.service.memoryItem(project, { agent:url.searchParams.get("agent"), id:url.searchParams.get("id"), file:url.searchParams.get("file") }));
    }
    // The Docs page (PE-1619): counts and prompt choices for MEMORY.md and the project docs. The docs themselves open and save
    // through /doc like any Markdown in the folder.
    if (action === "docs") {
      if (method === "GET" && !parts[3]) return door.send(res, 200, door.service.docsOverview(project, { local:door.isThisComputer(req) }));
      if (method !== "POST") return false;
      const body = await door.readJson(req, 4096);
      if (parts[3] === "prompt") return door.send(res, 200, door.service.setDocPrompt(project, body || {}));
      if (parts[3] === "keep") return door.send(res, 200, door.service.setMemoryKeep(project, body || {}));
      if (parts[3] === "forget") return door.send(res, 200, door.service.forgetMemoryLine(project, body || {}));
      if (parts[3] === "new") return door.send(res, 200, door.service.newProjectDoc(project, body || {}));
      if (parts[3] === "delete") return door.send(res, 200, door.service.deleteProjectDoc(project, body || {}));
      return false;
    }
    return NEXT;
  }
  Object.assign(door, { projectListAsync, projectListRoutes, projectRoutes });
}

module.exports = { addProjects };
