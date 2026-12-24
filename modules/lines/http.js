"use strict";
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { Service, runtimeBusy } = require("./service.js");
const { NEXT } = require("./http/next.js");
const { createAgents } = require("../agents/agents.js");
const { createAgentCheck } = require("../agents/agent-check.js");
const { createAgentUpdates } = require("../agents/agent-updates.js");
const { createAgentPresets } = require("../agents/agent-presets.js");
const { createAgentQuotas } = require("../agents/agent-quotas.js");
const { createFolderPicker } = require("../../packages/platform/pick-folder.js");
const { createFolderOpener } = require("../../packages/platform/open-folder.js");
const { seedExamples, VERSION:EXAMPLES_VERSION } = require("../projects/examples.js");
const { failure, MY_CANVASES_ID, QUICK_LINES_ID } = require("../projects/store.js");
const { askHistory } = require("../agents/ask.js");
const { createOrchestrator } = require("../orchestration/orchestrator.js");
const Tokens = require("../insights/token-evidence.js");
const WorkPricing = require("../../packages/shared/work-pricing.js");
const { syncScopeAsync } = require("../cloud/sync-scope.js");
const { viewFor } = require("../cloud/cloud-view.js");
const { createCloudShare } = require("../cloud/cloud-share.js");
const { createLibrary } = require("../projects/library.js");
const { createMeetCue } = require("../meetcue/meetcue.js");
const { summaryOf } = require("../cloud/summary.js");
const { createComputer, ROUND_MS } = require("../cloud/computer.js");
const { createSchedules } = require("../schedules/schedules.js");
const { createLineReads } = require("../projects/line-reads.js");
const WorkflowTalk = require("../workflows/workflow-talk.js");
const { zip } = require("./http/zip.js");
const { TAKE_OVER_MS, readRaw } = require("./http/limits.js");
const { reachFolders } = require("./http/folders.js");
const { addAnswer } = require("./http/answer.js");
const { addAgents } = require("./http/agents.js");
const { addComputer } = require("./http/computer.js");
const { addReviewers } = require("./http/reviewers.js");
const { addTemplates } = require("./http/templates.js");
const { addWorkflows } = require("./http/workflows.js");
const { addHelpers } = require("./http/helpers.js");
const { addElsewhere } = require("./http/elsewhere.js");
const { addProjects } = require("./http/projects.js");
const { addAsks } = require("./http/asks.js");
const { addKeeping } = require("./http/keeping.js");
const { addLines } = require("./http/lines.js");
const { addCanvases } = require("./http/canvases.js");
const { addSharing } = require("./http/sharing.js");
const { addLine } = require("./http/line.js");
const { addFiles } = require("./http/files.js");
const { addCalls } = require("./http/calls.js");

function createProjectLines({ library = null, directory, authorizeRead, authorizeWrite, readJson, send:rawSend, isThisComputer = () => true, folders = null, folderOpener = createFolderOpener(), agents, agentPaths = {}, serviceOptions = {}, examples = false, exampleOptions = null, cloud = null, cloudSignIn = null, cloudSyncLogger = null, computerRounds = process.env.NODE_ENV === "test" ? 0 : ROUND_MS, onRuntimeAcquired = null, holdFolders = false, browserWorkspace = null } = {}) {
  const door = { readJson, rawSend, isThisComputer, folders, folderOpener, examples, syncFromCloud };
  addAnswer(door); addAgents(door); addComputer(door); addReviewers(door); addTemplates(door); addWorkflows(door); addHelpers(door); addElsewhere(door); addProjects(door); addAsks(door); addKeeping(door); addLines(door); addCanvases(door); addSharing(door); addLine(door); addFiles(door); addCalls(door);
  const { send, agentRoutes, computerRoutes, reviewerRoutes, templateRoutes, workflowRoutes, helperRoutes, elsewhereRoutes, projectListRoutes, projectRoutes, askRoutes, keepingRoutes, lineRoutes, canvasRoutes, sharingRoutes, topicRoutes, reqForRes, scheduleCall, challengerCall, skillCall, workflowCall, projectListAsync } = door;

  const exOpts = exampleOptions && typeof exampleOptions === "object" ? exampleOptions : {};
  door.exOpts = exOpts;
  let activeBrowserWorkspace = browserWorkspace;
  const agentList = agents || createAgents({ paths:agentPaths });
  door.agentList = agentList;
  // PenEcho always starts. When another PenEcho runs these Lines (a second server on the same state folder, or the old one
  // still closing after Ctrl-C), this one reads them without running them, says where they run, and takes over once that one has gone.
  door.service = undefined; let takeOver = null;
  const userHome = serviceOptions.home ?? agentPaths.home ?? "";
  door.userHome = userHome;
  const options = { directory, agents:agentList, autoWatch:true, recoverOnStart:true, ...serviceOptions, home:userHome };
  let freeHeldTimer = null;
  const scheduleFreeHeld = () => {
    if (freeHeldTimer || door.service.closing || door.service.closed || door.service.runtimeBusy || door.service.foldersHeld) return;
    freeHeldTimer = setImmediate(async () => {
      freeHeldTimer = null;
      for (const project of [...door.service.store.projects]) {
        if (door.service.closing || door.service.closed || door.service.runtimeBusy || door.service.foldersHeld) return;
        if (!project.cloud) continue;
        if (typeof door.service.freeHeldAsync === "function") await door.service.freeHeldAsync(project).catch(() => {});
        else door.service.freeHeld(project);
      }
    });
    freeHeldTimer.unref?.();
  };
  const notifyAcquired = () => {
    try { onRuntimeAcquired?.(); } catch { /* Best-effort owner hook. */ }
    if (door.service.runtimeInfo?.port) orchestrator?.announce?.(door.service.runtimeInfo.port);
  };
  const waitToTakeOver = error => {
    door.service.runtimeBusy = error.owner || {};
    takeOver = setInterval(() => {
      if (door.service.closed) { clearInterval(takeOver); return; }
      try {
        door.service.startRuntime({ autoWatch:options.autoWatch !== false, carryOn:options.carryOn ?? options.autoWatch !== false, recoverOnStart:true });
        door.service.runtimeBusy = null;
        clearInterval(takeOver);
        scheduleFreeHeld();
        notifyAcquired();
        door.service.changed?.();
      }
      catch (again) { if (again.code === "RUNTIME_BUSY") door.service.runtimeBusy = again.owner || {}; }
    }, TAKE_OVER_MS);
    takeOver.unref?.();
  };
  // Held (the desktop app), the Lines start reading nothing in the projects' folders, and run once something needs them (openFolders).
  if (holdFolders) door.service = new Service({ ...options, autoWatch:false, recoverOnStart:false, foldersHeld:true });
  else try { door.service = new Service(options); }
  catch (error) {
    if (error.code !== "RUNTIME_BUSY") throw error;
    door.service = new Service({ ...options, autoWatch:false, recoverOnStart:false });
    waitToTakeOver(error);
  }
  const lineReads = createLineReads();
  door.lineReads = lineReads;
  const assertOwner = () => {
    if (door.service.closed || door.service.closing) throw failure("CLOSING", "PenEcho is shutting down.", 503);
    if (door.service.foldersHeld) throw failure("FOLDERS_HELD", "PenEcho has not opened the projects' folders yet.", 503);
    if (door.service.runtimeBusy && !door.service.releaseRuntime) throw runtimeBusy(door.service.runtimeBusy);
  };
  const origReadJson = door.readJson;
  const readOwnerJson = async (req, limit) => {
    assertOwner();
    const body = await origReadJson(req, limit);
    assertOwner();
    return body;
  };
  const readOwnerRaw = async (req, limit) => {
    assertOwner();
    const raw = await readRaw(req, limit);
    assertOwner();
    return raw;
  };
  door.readOwnerRaw = readOwnerRaw;
  door.readJson = readOwnerJson;
  const asks = askHistory(directory);
  door.asks = asks;
  const codeMapRoutes = require("../code-map/routes.js").createCodeMapRoutes({ service:door.service, send, readJson:door.readJson, isThisComputer });
  door.codeMapRoutes = codeMapRoutes;
  // A project's state is kept by the service and made again only when something it is made from changed (S1, service.stateOf).
  // The old Library, so its Canvases can come into My Canvases.
  if (library) door.service.library = createLibrary(library);
  // Meetings from MeetCue, through the signed-in account. Signed out (or no Cloud here), it says so instead of failing.
  const meetcue = createMeetCue({ service:door.service, cloud:typeof cloud === "function" ? cloud : () => cloud });
  door.meetcue = meetcue;
  // What the Cloud view draws as the project's home: its lines, where each stands, and its steps (summary.js).
  const summarize = (project, opts) => summaryOf(door.service, project, opts);
  // This computer as Cloud knows it, and the Asks from penecho.ai it runs (R4, computer.js), after each sync round.
  door.computer = null;
  const viewHolders = new Map();
  const cloudShare = cloud ? createCloudShare({ store:door.service.store, connector:cloud, assertOwner, signIn:cloudSignIn, logger:cloudSyncLogger, summarize, folderWatch:door.service.folderWatch, stateVersion:project => `${(door.service.stateVersion || 0) - (door.service.scopedVersions || 0)}:${door.service.projectVersions?.get?.(project.id) || 0}:${door.service.writeVersion || 0}:${door.service.store?.deletedVersion || 0}`, scope:serviceOptions.cloudScope === false ? null : (project, opts) => syncScopeAsync(door.service, project, opts),
    // penecho.ai's page data for each synced project, made here and sent after sync rounds (cloud-view.js).
    pageView:serviceOptions.cloudView === false || serviceOptions.cloudScope === false ? null : (project, base, dbRev, opts) => viewFor(door.service, project, viewHolders, base, dbRev, (p, o) => syncScopeAsync(door.service, p, o?.knownRemote !== undefined || !(p?.cloud?.syncSince > 0) ? o : { ...o, knownRemote:cloudShare?.knownRemote?.(p) || null }), opts), directory, computerId:() => door.computer?.id?.() || "", where:() => door.computer?.name() || os.hostname(), ...(serviceOptions.cloudRetryMs ? { retryMs:serviceOptions.cloudRetryMs } : {}), ...(serviceOptions.cloudMaxFiles ? { maxFiles:serviceOptions.cloudMaxFiles } : {}), onChanged:project => { door.service.changed(project); door.service.sync(project); }, onSynced:async (project, opts) => { door.service.freeHeld(project, opts?.files); await door.computer?.runHeld(project, opts); bots.retry(project); } }) : null;
  door.cloudShare = cloudShare;
  if (cloudShare) door.computer = createComputer({ directory, service:door.service, cloudShare, connector:cloudShare.computerConnector(() => bots.retry(), computerRounds > 0 ? () => door.computer.round() : null), everyMs:computerRounds });
  // A project kept in Cloud: its lines shown as working there while they run here, and the files waiting for the person's choice.
  if (cloudShare) {
    door.service.cloudLine = { take:(project, slug) => cloudShare.takeLine(project, slug), hold:(project, lease) => cloudShare.holdLine(project, lease), give:(project, lease) => cloudShare.giveLine(project, lease) };
    door.service.cloudConflicts = project => cloudShare.conflicts(project);
  }
  // Asks an older PenEcho held back for a busy line in Cloud are plain Not sent again from the start, even while sync cannot reach Cloud (PE-583).
  // Deferred off synchronous createProjectLines() so server.listen() is not blocked scanning every cloud-synced project (PE-2608).
  if (!door.service.runtimeBusy && !door.service.foldersHeld) scheduleFreeHeld();
  const requireCloud = () => { if (!cloudShare) throw failure("NO_CLOUD", "PenEcho Cloud is not available here.", 503); return cloudShare; };
  door.requireCloud = requireCloud;
  agentList.useModelFile?.(path.join(directory, "agent-models.json"));
  const agentCheck = createAgentCheck(agentList, { runtimeDirectory:directory, updates:process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT ? null : createAgentUpdates({ file:path.join(directory, "agent-updates.json") }) });
  door.agentCheck = agentCheck;
  const presets = door.service.presets = createAgentPresets({ file:path.join(directory, "agent-presets.json"), agents:agentList });
  door.presets = presets;
  const agentQuotas = door.service.agentQuotas = createAgentQuotas({ directory, agents:agentList, presets, getActiveCodexServer:() => door.service.activeCodexServer?.() });
  door.agentQuotas = agentQuotas;
  // Orchestrator tab (PE-613): PenEcho's functions for the tab and for the orchestrator's own agent.
  door.service.browserWorkspace = activeBrowserWorkspace;
  const orchestrator = door.service.orchestrator = createOrchestrator({ service:door.service, directory, onUsage:serviceOptions.onUsage, getBrowserWorkspace:() => activeBrowserWorkspace });
  door.orchestrator = orchestrator;
  if (door.service.workflows?.setRoleOrderer && orchestrator?.orderRoleModels) {
    door.service.workflows.setRoleOrderer(roles => orchestrator.orderRoleModels(roles));
  }
  // Settings → Models: an empty role shows the model the Agent index would pick for its kind now.
  if (door.service.workflows?.setRoleFallbacker && orchestrator) {
    door.service.workflows.setRoleFallbacker(kind => (typeof orchestrator.indexPick === "function" ? orchestrator.indexPick(null, { kind }) : null));
  }
  // Token savings are weighed by the prices the person saved, the ones each Work's cost is worked out with. Read at most every few seconds.
  let pricesAt = 0, priceList = [];
  Tokens.usePrices(model => {
    if (Date.now() - pricesAt > 5000) { try { priceList = orchestrator.prices(); } catch { priceList = []; } pricesAt = Date.now(); }
    return WorkPricing.priceFor(String(model || ""), priceList) || null;
  });
  const { store } = door.service;
  door.store = store;
  // Held, the projects' folders are first looked into when something needs them: a Projects page, a project's Canvas, an agent drawing.
  // So macOS asks about Documents then, after the window is up, and not at all for someone who stays on a Canvas of their own.
  // PenEcho's own folder (the examples) is never asked about.
  let opened = null;
  const inStateFolder = folder => { const rel = path.relative(directory, folder); return !rel.startsWith("..") && !path.isAbsolute(rel); };
  const heldFolders = project => [project.docsPath, ...(project.codePaths || [])].filter(folder => folder && !inStateFolder(folder));
  if (examples) {
    const mine = store.myCanvases({ create:false });
    const mineHeld = Boolean(door.service.foldersHeld && mine && heldFolders(mine).length > 0);
    const hasOwnProject = store.projects.some(p => !p.myCanvases && !p.quickLines && !p.example);
    const retryableFresh = (store.examples || 0) === 0 && store.examplesPrompt === EXAMPLES_VERSION && !hasOwnProject && !mineHeld;
    // Never walk ~/Documents during held startup (PE-940): an already-registered My Canvases or non-fresh registry is never a fresh install.
    const hasUserContent = (!store.fresh && !retryableFresh) || mineHeld ? true : !door.service.firstOpen();
    for (const project of seedExamples(store, { ...exOpts, hasUserContent })) door.service.sync(project);
  }
  // Schedules (PE-1606): a light 30 s look at PenEcho's own list; a project's folders are opened only when one of its runs is due.
  const schedules = door.service.schedules = createSchedules({ directory, service:door.service, openFolders:() => openFolders(), notify:message => door.service.notifyPerson(message), where:() => door.computer?.name?.() || os.hostname(), ...(serviceOptions.scheduleOptions || {}) });
  door.schedules = schedules;
  const bots = require("../bots/http.js").createBots({ service:door.service,directory,cloudShare,send,readJson:door.readJson,canvas:serviceOptions.canvas,penechoSource:agentPaths?.penecho,openFolders:() => openFolders(),log:cloudSyncLogger,createBotEngine:serviceOptions.createBotEngine,monitorOptions:serviceOptions.botMonitorOptions });
  if (serviceOptions.schedules !== false) schedules.start();
  const picker = createFolderPicker();
  door.picker = picker;
  function openFolders() {
    if (!door.service.foldersHeld) return Promise.resolve();
    return opened ||= (async () => {
      await reachFolders(store.projects.flatMap(heldFolders));
      if (door.service.closed || !door.service.foldersHeld) return;
      door.service.foldersHeld = false;
      door.service.onFoldersOpened?.();
      const { autoWatch, recoverOnStart } = options;
      if (autoWatch || recoverOnStart) {
        try { door.service.startRuntime({ autoWatch, carryOn:options.carryOn ?? autoWatch, recoverOnStart }); }
        catch (error) {
          if (error.code === "RUNTIME_BUSY") waitToTakeOver(error);
          else process.emitWarning(`PenEcho could not start running its Lines: ${error.message}`);
        }
      }
      if (!door.service.runtimeBusy) scheduleFreeHeld();
      if (door.service.releaseRuntime) notifyAcquired();
      door.service.changed?.();
    })();
  }
  // A folder a route is about to make or fill, looked into off this thread first (reachFolders). Only the desktop app holds folders.
  const reach = folders => holdFolders ? reachFolders(folders.map(folder => String(folder || "").trim().replace(/^~(?=$|[\\/])/, () => os.homedir()))) : Promise.resolve();
  door.reach = reach;
  // The projects as listed. `held`: the Canvas page opening by itself, before anything opened the folders. A project there is named from
  // PenEcho's own record, without looking into its folder; the examples are read as always.
  // Keep the changing project facts on every response. A client that already
  // holds the exact sidebar rows can omit those arrays from the next transfer.
  const sidebarTags = new WeakMap();
  door.sidebarTags = sidebarTags;
  function canServeWhileHeld(req, url, parts) {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    if (parts.length === 1 && parts[0] === "projects" && url.searchParams.get("first") === "1") return true;
    if (parts.length === 1 && parts[0] === "reads") return true;
    if (parts.length === 1 && parts[0] === "events") return true;
    if (parts[0] === "agents" && (parts.length === 1 || ((parts[1] === "check" || parts[1] === "quotas") && parts.length === 2))) return true;
    if (parts[0] === "agent-presets" && parts.length === 1) return true;
    if (parts[0] === "orchestrator" && parts[1] === "settings" && parts.length === 2) return true;
    if (parts[0] === "cloud" && parts[1] === "account" && parts.length === 2) return true;
    if (parts[0] === "projects" && parts[1] === MY_CANVASES_ID && parts[2] === "state" && parts.length === 3 && (url.searchParams.has("for") || url.searchParams.get("virtual") === "1") && !store.myCanvases({ create:false })) return true;
    if (parts[0] === "projects" && parts[1] && parts[1] !== MY_CANVASES_ID && parts[1] !== QUICK_LINES_ID) {
      const p = store.projects.find(item => item.id === parts[1]);
      if (p && heldFolders(p).length === 0) return true;
    }
    return false;
  }
  // penecho.ai answered but nothing it sent could be kept here: say so, with the system's reason, not "Something went wrong reading this project".
  async function syncFromCloud() {
    try { return await orchestrator.sync(); }
    catch (error) {
      if (error.status) throw error;
      console.error("[lines] sync from penecho.ai could not save:", error);
      throw failure("SYNC_SAVE_FAILED", `PenEcho could not save what penecho.ai sent on this computer${error.code ? ` (${error.code})` : ""}. Try again.`, 500);
    }
  }
  async function route(req, res, url, parts) {
    const method = req.method;
    if (parts[0] === "bots") return bots.route(req,res,url,parts);
    // Single coalesced SSE push bus (works safely while foldersHeld === true without reading ~/Documents, PE-940).
    if (parts.length === 1 && parts[0] === "events" && method === "GET") {
      if (!door.service.eventBus) throw failure("NO_EVENTS", "Event stream is not available.", 503);
      const pid = String(url.searchParams.get("project") || "").trim();
      door.service.eventBus.attach(req, res, { projectId:pid });
      return true;
    }
    { const answer = await agentRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await computerRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await reviewerRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await templateRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await workflowRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await helperRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    { const answer = await elsewhereRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    if (parts[0] !== "projects") return false;
    { const answer = await projectListRoutes(req, res, url, parts, method); if (answer !== NEXT) return answer; }
    const isReadMethod = method === "GET" || method === "HEAD";
    if (parts[1] === MY_CANVASES_ID && !isReadMethod && !store.myCanvases({ create:false })) await reach([store.docsBase]);
    // `my-canvases` and `quick-lines` stand for those system containers wherever a project id goes. Anything that writes makes them if not there yet.
    const project = parts[1] === MY_CANVASES_ID && !isReadMethod ? store.myCanvases()
      : parts[1] === QUICK_LINES_ID && !isReadMethod ? store.quickLines()
      : store.get(parts[1]), action = parts[2];
    { const answer = await projectRoutes(req, res, url, parts, action, project, method); if (answer !== NEXT) return answer; }
    { const answer = await askRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    { const answer = await keepingRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    { const answer = await lineRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    { const answer = await canvasRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    { const answer = await sharingRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    { const answer = await topicRoutes(req, res, url, parts, action, method, project); if (answer !== NEXT) return answer; }
    return false;
  }
  async function handle(req, res, url) {
    if (!url.pathname.startsWith("/api/lines/")) return false;
    reqForRes.set(res, req);
    const parts = url.pathname.slice("/api/lines/".length).split("/").filter(Boolean).map(decodeURIComponent);
    // The orchestrator's agent calls PenEcho's functions with the pass its run was given, as an agent draws with /api/draw (PE-613).
    if (parts[0] === "orchestrate" && parts[1] === "identity" && parts.length === 2) {
      if (req.method !== "GET") { send(res, 405, { error:"GET /api/lines/orchestrate/identity?nonce=..." }); return true; }
      const ip = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
      if (ip !== "127.0.0.1" && ip !== "::1") { send(res, 403, { error:"This address answers only this computer." }); return true; }
      try {
        // An agent at work needs the folders.
        await openFolders();
        assertOwner();
        const nonce = String(url.searchParams.get("nonce") || "");
        const localPort = Number(req.socket?.localPort) || Number(url.port) || 0;
        send(res, 200, orchestrator.identity(nonce, localPort));
      } catch (error) {
        if (!res.headersSent) send(res, error.status || 500, { error:error.status ? error.message : `Something went wrong: ${error.message}`, code:error.code, ...(error.owner ? { owner:error.owner } : {}), ...(error.conflict ? { conflict:error.conflict } : {}) });
      }
      return true;
    }
    if (parts[0] === "orchestrate" && parts.length === 1) {
      if (req.method !== "POST") { send(res, 405, { error:"POST a JSON body such as {\"do\":\"help\"}." }); return true; }
      try {
        if (req.headers["x-penecho-pass"]) await openFolders();
        assertOwner();
        const body = await door.readJson(req, 512 * 1024), stop = new AbortController();
        assertOwner();
        res.on("close", () => { if (!res.writableEnded) stop.abort(); });
        const opId = String(req.headers["x-penecho-op-id"] || body?.opId || "").trim();
        send(res, 200, await orchestrator.agentCall(req.headers["x-penecho-pass"], body, stop.signal, { opId }));
      } catch (error) { if (!res.headersSent) send(res, error.status || 500, { error:error.status ? error.message : `Something went wrong: ${error.message}`, code:error.code, ...(error.owner ? { owner:error.owner } : {}), ...(error.conflict ? { conflict:error.conflict } : {}) }); }
      return true;
    }
    // An agent at work makes, lists, pauses or runs schedules with the pass its run was given (PENECHO_SCHEDULE_PASS names its Line).
    if (parts[0] === "schedule-call" && parts.length === 1) {
      try {
        if (req.method !== "POST") throw failure("METHOD", "POST a JSON body such as {\"do\":\"list\"}.", 405);
        const ip = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
        if (ip !== "127.0.0.1" && ip !== "::1") throw failure("LOCAL_ONLY", "This address answers only this computer.", 403);
        const projectId = String(url.searchParams.get("project") || ""), slug = String(url.searchParams.get("line") || "");
        const pass = String(req.headers["x-penecho-token"] || ""), want = projectId && slug ? door.service.schedulePass(projectId, slug) : "";
        if (!want || pass.length !== want.length || !crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(want))) throw failure("BAD_PASS", "Use the PENECHO_SCHEDULE_URL and PENECHO_SCHEDULE_PASS this run was given.", 403);
        await openFolders();
        const body = await door.readJson(req, 64 * 1024);
        send(res, 200, await scheduleCall(projectId, slug, body || {}));
      } catch (error) { if (!res.headersSent) send(res, error.status || 500, { error:error.status ? error.message : `Something went wrong: ${error.message}`, code:error.code }); }
      return true;
    }
    // The same for Challengers, Skills and Workflows: the pass names the Line, and only this computer answers (PENECHO_CHALLENGER_PASS, PENECHO_SKILL_PASS, PENECHO_WORKFLOW_PASS).
    if ((parts[0] === "challenger-call" || parts[0] === "skill-call" || parts[0] === "workflow-call") && parts.length === 1) {
      const kind = { "challenger-call":"CHALLENGER", "skill-call":"SKILL", "workflow-call":"WORKFLOW" }[parts[0]], call = { CHALLENGER:challengerCall, SKILL:skillCall, WORKFLOW:workflowCall }[kind];
      try {
        if (req.method !== "POST") throw failure("METHOD", "POST a JSON body such as {\"do\":\"list\"}.", 405);
        const ip = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
        if (ip !== "127.0.0.1" && ip !== "::1") throw failure("LOCAL_ONLY", "This address answers only this computer.", 403);
        const projectId = String(url.searchParams.get("project") || ""), slug = String(url.searchParams.get("line") || "");
        const pass = String(req.headers["x-penecho-token"] || ""), want = projectId && slug ? door.service[{ CHALLENGER:"challengerPass", SKILL:"skillPass", WORKFLOW:"workflowPass" }[kind]](projectId, slug) : "";
        if (!want || pass.length !== want.length || !crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(want))) throw failure("BAD_PASS", `Use the PENECHO_${kind}_URL and PENECHO_${kind}_PASS this run was given.`, 403);
        await openFolders();
        // A workflow with its helper files may be 512 KB; a Challenger or a Skill is words.
        const body = await door.readJson(req, kind === "WORKFLOW" ? WorkflowTalk.BODY_LIMIT : 64 * 1024);
        send(res, 200, await call(projectId, slug, body || {}));
      } catch (error) { if (!res.headersSent) send(res, error.status || 500, { error:error.status ? error.message : `Something went wrong: ${error.message}`, code:error.code, ...(error.errors ? { errors:error.errors } : {}) }); }
      return true;
    }
    const denied = req.method === "GET" || req.method === "HEAD" ? authorizeRead(req) : authorizeWrite(req);
    if (denied) { send(res, 403, { error:denied }); return true; }
    // Embedded browser UI control runs on this computer only and does not read or invalidate project folders.
    if (parts[0] === "browser" && parts.length === 1) {
      if (!isThisComputer(req)) { send(res, 403, { error:"The embedded browser is available only on the computer running PenEcho." }); return true; }
      if (!activeBrowserWorkspace) { send(res, 503, { error:"PenEcho's embedded browser service is unavailable.", code:"NO_BROWSER" }); return true; }
      const stop = new AbortController();
      const abortRequest = () => { if (!res.writableEnded) stop.abort(); };
      req.once("aborted", abortRequest);
      res.once("close", abortRequest);
      try {
        if (req.method === "GET") { send(res, 200, await activeBrowserWorkspace.status()); return true; }
        if (req.method === "POST") {
          const body = await origReadJson(req, 2 * 1024 * 1024);
          send(res, 200, await activeBrowserWorkspace.dispatch(body, { fromUi:true, signal:stop.signal }));
          return true;
        }
        send(res, 405, { error:"Use GET or POST." });
      } catch (error) {
        if (!res.headersSent) send(res, error.status || 500, { ok:false, error:error.status ? error.message : "Embedded browser request failed.", code:error.code || "FAILED" });
      } finally {
        req.removeListener("aborted", abortRequest);
        res.removeListener("close", abortRequest);
      }
      return true;
    }
    // While another PenEcho runs these Lines, this one says so and where, rather than showing its projects as missing.
    if (door.service.closed || door.service.closing) { send(res, 503, { error:"PenEcho is shutting down.", code:"CLOSING" }); return true; }
    // While folders are held on macOS desktop startup, read-only routes that never touch ~/Documents stay held (PE-940).
    if (door.service.foldersHeld && req.method === "GET" && parts.length === 1 && parts[0] === "projects") {
      send(res, 200, await projectListAsync({ held:true, rows:url.searchParams.get("rows") || "" }));
      return true;
    }
    // A speculative shelf fetch must not prompt for folder access. Opening
    // the project itself still goes through the shared asynchronous opener.
    if (door.service.foldersHeld && req.method === "GET" && parts[0] === "projects" && parts[2] === "shelf" && !canServeWhileHeld(req, url, parts)) {
      send(res, 423, { code:"FOLDERS_HELD", error:"PenEcho has not opened the projects' folders yet." });
      return true;
    }
    const stayHeld = door.service.foldersHeld && canServeWhileHeld(req, url, parts);
    if (!stayHeld) await openFolders();
    if (door.service.closed || door.service.closing) { send(res, 503, { error:"PenEcho is shutting down.", code:"CLOSING" }); return true; }
    if (door.service.runtimeBusy && !door.service.releaseRuntime) { const busy = runtimeBusy(door.service.runtimeBusy); send(res, 409, { error:busy.message, code:busy.code, owner:busy.owner }); return true; }
    const readOnlyPost = (req.method === "POST" && parts[0] === "helpers" && (parts[1] === "match" || parts[1] === "feedback"))
      || (req.method === "POST" && parts[0] === "projects" && parts[2] === "visits" && !parts[3])
      || (req.method === "POST" && parts[0] === "projects" && parts[2] === "files" && parts[3] === "lookup" && !parts[4])
      || (parts[0] === "agents" && parts[1] === "quotas");
    const changes = req.method !== "GET" && req.method !== "HEAD" && !readOnlyPost;
    // Any change through a route still makes the next look fresh (S1), before the folder's watcher could say so: the folder of the project
    // the route names is listed again, and for a route that names none, every folder. A route that writes to another project names it itself
    // (canvas-move.js, moveLineOwned). Each page action used to list every project's folder again.
    // Opening a project only notes when: nothing a page shows of it is made from that.
    if (openedOnly(req, url, parts)) {
      try { store.update((routeProject(parts) || store.get(parts[1])).id, { opened:true }); send(res, 200, { ok:true }); }
      catch (error) { send(res, error.status || 500, { error:error.status ? error.message : "Something went wrong opening this project.", code:error.code }); }
      return true;
    }
    const keeps = changes && (keepsList(req.method, parts) || projectPatch(req.method, parts));
    const deferChanged = changes && projectPatch(req.method, parts);
    if (changes && !deferChanged) door.service.changed(routeProject(parts), null, { routed:keeps });
    try {
      const handled = await route(req, res, url, parts);
      if (handled === false) {
        if (req.method === "HEAD") { res.writeHead(404); res.end(); }
        else send(res, 404, { error:"Not found." });
      }
    } catch (error) {
      // What the page only hears as "Something went wrong" is kept in the server's log, so it can be found out afterwards.
      if (!error.status) console.error(`[lines] ${req.method} /${parts.join("/")} failed:`, error);
      // An answer passed through as it came (Cloud's 402 for a run that could not start).
      if (!res.headersSent && req.method === "HEAD") { res.writeHead(error.status || 500); res.end(); }
      else if (!res.headersSent && error.body && error.status) send(res, error.status, error.body);
      else if (!res.headersSent) send(res, error.status || 500, { error:error.status ? error.message : "Something went wrong reading this project.", code:error.code, ...(error.errors ? { errors:error.errors } : {}), ...(error.boundTo ? { boundTo:error.boundTo } : {}), ...(error.owner ? { owner:error.owner } : {}), ...(error.conflict ? { conflict:error.conflict } : {}), ...(error.current !== undefined ? { current:error.current, currentHash:error.currentHash } : {}), ...(error.moved ? { moved:error.moved } : {}) });
      else res.destroy();
    } finally { if (changes && !openedOnlyRequests.has(req)) door.service.changed(routeProject(parts), null, { routed:keeps && !unnamedWrites.has(req) }); }
    return true;
  }
  // A page action on one Line (service.act): it changes that Line's own files through the store, which names each one, so a folder its watcher
  // watches keeps its list (folder-watch.js touch). Walking a project of 19,000 files after every click, twice, took seconds (PE-1299).
  // Any other call may write files without naming them (a Canvas made, a file moved), and still makes the next look fresh (S1).
  const LINE_ACTIONS = new Set(["todo", "review", "review-all", "review-tree", "rate", "scope", "dismiss-questions", "edit-note", "toggle-task", "task", "pin", "outdated", "approve", "hand", "assign", "insert", "feedback", "workflows", "workflow-stop", "workflow-try-now", "workflow-retry", "workflow-resume-loop", "workflow-finish", "steer", "answer", "start", "retry", "continue", "stop", "carry-on", "resend", "unqueue", "discard", "close", "reopen", "rename", "page", "study"]);
  // New Tasks, drafts and their attachments also name their writes. Preserve the
  // watched listing on both sides of the POST, just as for an existing Task.
  const keepsList = (method, parts) => method === "POST" && parts[0] === "projects" && (
    (parts.length === 3 && ["orchestrator", "topics", "unsent"].includes(parts[2])) ||
    (parts.length === 4 && parts[2] === "orchestrator" && parts[3] === "save") ||
    (parts.length === 5 && parts[2] === "topics" && LINE_ACTIONS.has(parts[4]))
  );
  // Linking or unlinking a code folder writes nothing into the docs folder but what the store names (each line's status, the README), so
  // the folder's list is kept too: saving one walked a project of 19,000 files three times, a second or more each on a busy computer.
  // What a project's PATCH carries is known only once its body is read, so any other one says so then (unnamedWrites) and is listed again.
  const projectPatch = (method, parts) => method === "PATCH" && parts[0] === "projects" && parts.length === 2;
  const CODE_FOLDER_KEYS = new Set(["codePath", "addCodePath", "removeCodePath"]), unnamedWrites = new WeakSet(), openedOnlyRequests = new WeakSet();
  Object.assign(door, { unnamedWrites, openedOnlyRequests });
  const codeFoldersOnly = body => { const keys = Object.keys(body && typeof body === "object" ? body : {}); return keys.length > 0 && keys.every(key => CODE_FOLDER_KEYS.has(key)); };
  door.codeFoldersOnly = codeFoldersOnly;
  const openedOnlyBody = body => { const keys = Object.keys(body && typeof body === "object" ? body : {}); return keys.length === 1 && keys[0] === "opened" && body.opened === true; };
  door.openedOnlyBody = openedOnlyBody;
  const openedOnly = (req, url, parts) => req.method === "PATCH" && parts.length === 2 && parts[0] === "projects" && url.searchParams.get("opened") === "1";
  // The project a route under /projects/<id>/ is about, or null.
  function routeProject(parts) {
    if (parts[0] !== "projects" || !parts[1] || parts[1] === "import") return null;
    return (parts[1] === MY_CANVASES_ID ? store.myCanvases({ create:false })
      : parts[1] === QUICK_LINES_ID ? store.quickLines({ create:false })
      : store.projects.find(p => p.id === parts[1])) || null;
  }
  return { handle, service:door.service, orchestrator, cloudShare, computer:door.computer, openFolders, setBrowserWorkspace:ws => { activeBrowserWorkspace = ws; door.service.browserWorkspace = ws; }, close:() => { clearImmediate(freeHeldTimer); freeHeldTimer = null; clearInterval(takeOver); bots?.close?.(); codeMapRoutes.close(); agentQuotas.close(); schedules.close(); picker.close(); orchestrator?.close?.(); door.computer?.close(); cloudShare?.close(); return door.service.close(); } };
}

module.exports = { createProjectLines, zip };
