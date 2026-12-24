"use strict";
const { spawn } = require("../agents/agent-process.js");

const fs = require("node:fs");
const { randomBytes } = require("node:crypto");

const path = require("node:path");
const F = require("../projects/format.js");
const CodeMapImpact = require("../code-map/impact.js");

const RuntimeOwner = require("../agents/runtime-owner.js");
const { createKeeper } = require("../agents/kept-child.js");

const { isPidAlive, listRegisteredServers } = require("../../packages/platform/instance-control.js");

const { Store, failure, writeAtomic, safeName, leftOut } = require("../projects/store.js");
const { ActivityLog } = require("../agents/activity.js");

const { Conversations } = require("../agents/conversations.js");
const { AgentMemory } = require("../agents/agent-memory.js");

const UiTemplates = require("../design/ui-templates.js");
const SlideTemplates = require("../design/slide-templates-catalog.js");

const { pickTopic } = require("../agents/router.js");

const { createFolderWatch } = require("../projects/folder-watch.js");
const { createTaskSnapshotReader } = require("../projects/task-snapshot.js");
const ProjectProjection = require("./service/project-index.js");

const RunWatch = require("../agents/run-watch.js");
const { killWindowsTrees } = require("../../packages/platform/windows-processes.js");

const Challengers = require("../skills/challengers.js");
const Skills = require("../skills/skills.js");
const { createProjectIndex } = require("../projects/project-index.js");
const { createEventBus } = require("../../packages/platform/event-bus.js");
const WorkflowContract = require("../workflows/workflow-contract.js");
const Playbooks = require("../skills/playbooks.js");
const LegacyFlags = require("../projects/legacy-flags.js");
const Workflows = require("../workflows/workflows.js");
const WorkflowRun = require("../workflows/workflow-run.js");

const HomeMetricsDb = require("../insights/home-metrics-db.js");

const HelperDb = require("../skills/helper-db.js");
const AskIntent = require("../skills/ask-intent.js");
const SemanticEncoder = require("../../packages/language/semantic-encoder.js");
const LineGrouping = require("./line-grouping.js");

const { fitPicture, fitter } = require("../../packages/platform/picture-size.js");

const { WATCH_MS } = require("./service/run-output.js");
const { SHELF_FILE_PATH, stagedShelfIndex, STATE_FRESH_MS } = require("./service/state-inputs.js");

const { AGY_NOT_FOUND_RETRY_SCHEDULE_MS, INTERRUPTED, QUICK_RESTART_MS, nextAntigravityNotFoundRetry, runtimeBusy } = require("./service/stop-notes.js");
const { AGENT_STEPS, isReviewPrompt, isRunPrompt, openSteps, wantsWork } = require("./service/steps.js");
const { buildAsk, buildInstructions, buildPrompt, canvasBlock, followUpPrompt, reviewedPermissionNote, wantsPageAsk } = require("./service/prompts.js");
const { Personal, keptMap, loadOriginId } = require("./service/names.js");
const { withParts } = require("../../packages/platform/class-parts.js");
const { statisticsViewFromStateAsync } = require("../insights/stats-view.js");
const { connectReaders } = require("./service/readers.js");
class Service {
  get readers() { return this._readers ||= connectReaders(this); }
  stateFor(...args) { return this.readers.pages.stateFor(...args); }
  stateForAsync(...args) { return this.readers.pages.stateForAsync(...args); }
  scheduleStartupHydration(...args) { return this.readers.pages.scheduleStartupHydration(...args); }
  startupView(...args) { return this.readers.pages.startupView(...args); }
  stateSince(...args) { return this.readers.pages.stateSince(...args); }
  filesSince(...args) { return this.readers.pages.filesSince(...args); }
  summaryOf(...args) { return this.readers.sidebar.summaryOf(...args); }
  summaryOfAsync(...args) { return this.readers.sidebar.summaryOfAsync(...args); }
  summaryFrom(...args) { return this.readers.sidebar.summaryFrom(...args); }
  summaryOfEntry(...args) { return this.readers.sidebar.summaryOfEntry(...args); }
  summaryFacts(...args) { return this.readers.sidebar.summaryFacts(...args); }
  shelfKey(...args) { return this.readers.files.shelfKey(...args); }
  shelfKeyAsync(...args) { return this.readers.files.shelfKeyAsync(...args); }
  fileReferences(...args) { return this.readers.files.fileReferences(...args); }
  fileReferencesAsync(...args) { return this.readers.files.fileReferencesAsync(...args); }
  taskBySlug(...args) { return this.readers.details.taskBySlug(...args); }
  buildSingleLineFast(...args) { return this.readers.details.buildSingleLineFast(...args); }
  openLineView(...args) { return this.readers.details.openLineView(...args); }
  lookupFiles(...args) { return this.readers.details.lookupFiles(...args); }
  withStationResults(...args) { return this.readers.details.withStationResults(...args); }
  withLinkedLineFiles(...args) { return this.readers.details.withLinkedLineFiles(...args); }
  withLineFolders(...args) { return this.readers.details.withLineFolders(...args); }
  bumpTelemetry(...args) { return this.readers.updates.bumpTelemetry(...args); }
  activityOf(...args) { return this.readers.updates.activityOf(...args); }
  telemetryOf(...args) { return this.readers.updates.telemetryOf(...args); }
  noteShelfPath(...args) { return this.readers.shelf.noteShelfPath(...args); }
  shelfRevOf(...args) { return this.readers.shelf.shelfRevOf(...args); }
  hydrateShelf(...args) { return this.readers.shelf.hydrateShelf(...args); }
  scheduleShelfWarmup(...args) { return this.readers.shelf.scheduleShelfWarmup(...args); }
  shelfView(...args) { return this.readers.shelf.shelfView(...args); }
  async statisticsView(project, query = {}) {
    const entry = await this.cachedStateAsync(project);
    const pricesKept = this.orchestrator?.pricesKept?.() || { key:"", list:[] };
    const rateLimit = query.rateLimit === undefined || query.rateLimit === null || query.rateLimit === "" ? 50 : query.rateLimit;
    const db = this.homeMetricsDb;
    const getPersistedLabel = db?.makeBatchLabelLookup?.(project.id) || (db?.getWorkFeedbackLabel
      ? (slug, workId, hash) => db.getWorkFeedbackLabel(project.id, slug, workId, hash) : null);
    const feedbackLabelsVer = getPersistedLabel && typeof db.feedbackLabelsVersion === "function"
      ? `${project.id}:${db.feedbackLabelsVersion(project.id)}`
      : "";
    return statisticsViewFromStateAsync(entry.state, {
      period: query.period || "30d",
      agent: query.agent || "all",
      rateLimit,
      prices: pricesKept.list || [],
      pricesKey: pricesKept.key || "",
      agents: this.agents?.available?.() || [],
      getPersistedLabel,
      feedbackLabelsVer,
    });
  }
  get orchestrator() { return this._orchestrator; }
  set orchestrator(value) {
    CodeMapImpact.bindStart(value);
    this._orchestrator = value;
  }
  constructor({ directory, agents, onChange = () => {}, onUsage = () => {}, spawnFn = spawn, autoWatch = false, carryOn = autoWatch, recoverOnStart = false, router = pickTopic, conversations = {}, memory = {}, clipboard = null, clipboardFiles = null, docsBase = null, lineBeatMs = 0, folderWatch = {}, keepAgents, home = null, renderPage = null, foldersHeld = false, cloudOnly = false, cacheDir = "" } = {}) {
    // The projects' folders are not looked into until http.js opens them (openFolders, the desktop app only).
    this.foldersHeld = foldersHeld;
    this.cloudOnly = Boolean(cloudOnly);
    // Schedules: http.js gives them (schedules.js). Works one started, by `${key}:${step}`, run as nobody is watching; scheduleNotes holds
    // what each fresh run is told about the runs before it. scheduleSecret signs the pass an agent's run uses to make a schedule.
    this.schedules = null;
    this.scheduleNotes = new Map();
    this.scheduleSecret = randomBytes(32).toString("hex");
    this.scheduledSteps = new Set();
    // A system notification, in the desktop app only (notify.js). Nothing elsewhere.
    this.notifyPerson = message => { try { return require("../../packages/platform/notify.js").notifyPerson(message); } catch { return false; } };
    this.onUsage = (key, runner) => { try { onUsage(key, runner); } catch {} };
    // What happens to a Task is told to whoever takes this over (module.mjs, tellOf in service/run-ended.js). The first ones wait for them.
    this.untold = []; this.tell = (...one) => { if (this.untold.length < 200) this.untold.push(one); };
    this.lineBeatMs = lineBeatMs;
    this.renderPage = typeof renderPage === "function" ? renderPage : null;
    this.agentMemory = new AgentMemory(memory);
    this.skillKept = new Map();
    this.memoryKept = new Map();
    this.migratingSkills = new Map();
    this.migrationRetryAt = new Map();
    this.clipboard = clipboard || (process.env.PENECHO_LINES_TEST_CLIPBOARD ? text => fs.writeFileSync(process.env.PENECHO_LINES_TEST_CLIPBOARD, text) : null);
    this.clipboardFiles = clipboardFiles || (process.env.PENECHO_LINES_TEST_CLIPBOARD ? files => fs.writeFileSync(`${process.env.PENECHO_LINES_TEST_CLIPBOARD}.files`, files.join("\n")) : null);
    this.directory = directory;
    // Auto Playbooks (playbooks.js), optional 27 MB static semantic pack, Personal agent, Challengers, Skills,
    // local SQLite helper matcher (helper-db.js), unified ask-intent spine, and silent Line grouping.
    this.playbooks = directory && !this.cloudOnly ? Playbooks.createPlaybooks({ directory }) : null;
    this.semanticEncoder = LegacyFlags.helperMatching && directory && !this.cloudOnly && SemanticEncoder
      ? SemanticEncoder.createSemanticEncoder({
          stateDir:directory,
          enabled:this.playbooks?.getRules?.().semanticMatch !== false,
          onStateChange:() => { this.helperDb?.markDirty?.(); this.askIntent?.clear?.(); },
        })
      : null;
    this.personal = Personal && directory && !this.cloudOnly ? Personal.createPersonal({ directory, semanticEncoder:this.semanticEncoder, projectName:id => { try { return this.store.get(id)?.name || ""; } catch { return ""; } } }) : null;
    this.personalBusy = new Set();
    this.personalTried = new Map();
    this.challengers = directory && !this.cloudOnly ? Challengers.createChallengers({ directory, presets:() => this.presets?.list?.()?.presets || [], virtual:() => this.personal ? [{ id:Personal.TASTE_ID, name:Personal.TASTE_NAME, brief:"Check the result against the person's taste rules.", stage:"check", sub:"", kinds:["design", "slides", "docs", "any"], auto:false, applies:"Pages, screens, slides and documents, when the person has taste rules.", runBy:"", virtual:true }] : [] }) : null;
    // Skills (skills.js): the saved words an agent is told, picked for an Ask or always on. Same rule: not in Cloud.
    this.skills = directory && !this.cloudOnly ? Skills.createSkills({ directory }) : null;
    this.uiTemplates = directory && !this.cloudOnly ? UiTemplates.createUiTemplates({ directory }) : null;
    this.slideTemplates = directory && !this.cloudOnly ? SlideTemplates.createSlideTemplates({ directory }) : null;
    this.workflows = directory && !this.cloudOnly ? Workflows.createWorkflows({ directory, skills:this.skills, challengers:this.challengers, playbooks:this.playbooks }) : null;
    this.workflowTimers = new Map();
    this.helperDb = LegacyFlags.helperMatching && directory && !this.cloudOnly
      ? HelperDb.createHelperDb({
          directory,
          skills:this.skills,
          challengers:this.challengers,
          playbooks:this.playbooks,
          semanticEncoder:this.semanticEncoder,
          cloudOnly:this.cloudOnly,
          builtInSkills:Skills.BUILT_IN,
          builtInChallengers:Challengers.BUILT_IN,
        })
      : null;
    this.homeMetricsDb = directory && !this.cloudOnly ? HomeMetricsDb.createHomeMetricsDb({ directory }) : null;
    // Rebuildable local SQLite read-projection (project-index.sqlite, lazy-opened after openFolders per PE-940) and single coalesced SSE push bus.
    this.projectIndex = directory ? createProjectIndex({ directory, cloudOnly:this.cloudOnly }) : null;
    this.eventBus = createEventBus();
    this.picturePending = new Set();
    this.reconcileTimer = null;
    this.reconcilingTracked = null;
    this.askIntent = AskIntent.createAskIntent({ playbooks:this.playbooks, helperDb:this.helperDb });
    this.lineGrouping = directory && !this.cloudOnly
      ? LineGrouping.createLineGrouping({
          directory,
          classify:(text, opts) => this.askIntent.classify(text, opts),
          semanticEncoder:this.semanticEncoder,
        })
      : null;
    this.challengeWaits = new Map();
    this.cacheDirOption = cacheDir;
    this.verifiedCacheDir = "";
    // User-level skill writes are granted only when a home directory is explicitly supplied.
    this.home = home || conversations.home || "";
    this.originId = loadOriginId(directory);
    this.agents = agents;
    this.onChange = onChange;
    this.spawn = spawnFn;
    // Agents run under keepers, so stopping or restarting PenEcho never ends them (kept-child.js). A stand-in spawn (tests) runs them as before.
    this.keeper = (keepAgents ?? spawnFn === spawn) ? createKeeper({ root:path.join(directory, "keep") }) : null;
    this.agentSpawn = (command, args, options) => this.keeper ? this.keeper.spawn(command, args, options) : this.spawn(command, args, options);
    this.store = new Store({ directory, docsBase, reconcile:false, uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
    // A picture kept in the folder is made smaller a little after it is written (picture-size.js).
    this.fitPicture = fitPicture;
    this.fitSoon = fitter(this.store);
    this.projectFilesDiffCache = new Map();
    this.wantedSeq = 0;
    this.runs = new Map();
    // PenEcho's own agent: its runs by the proxy's run id, so a model call tried again shows on the right line (model-proxy.js).
    this.proxyRuns = new Map();
    this.stopRetryWatch = agents?.onModelRetry?.((proxyRun, info) => this.modelRetry(proxyRun, info)) || null;
    this.notes = new Map();
    this.presetPicks = new Map();
    // Works run alongside the line's own run (`runs`), each by its own agent (orchestrator, PE-613): line key → Map(Work id → run).
    // The saved agent each such Work was given, `${key}:${Work id}` → saved agent id.
    this.lanes = new Map();
    this.startingWorks = new Map();
    this.advancing = new Set();
    this.advanceAgain = new Map();
    this.workSettings = keptMap(path.join(directory, "work-settings.json"), Infinity, true);
    this.pendingDeliveries = keptMap(path.join(directory, "draft-deliveries.json"), Infinity, true);
    this.stepPresets = keptMap(path.join(directory, "step-presets.json"));
    this.live = new Map();
    this.picturing = new Set();
    this.pictureProblems = new Map();
    this.pictureRetried = new Set();
    // What PenEcho's layout check found in each design prototype it last drew: project:source -> { slug, path, at, checks }.
    this.pictureChecks = new Map();
    // Source files that still have to be drawn although their Canvas file is newer, because drawing them was put off.
    this.pictureDue = new Set();
    // One thing at a time happens to a Canvas file. A file with a turn here is being saved or drawn right now.
    this.canvasTurns = new Map();
    // Where a Canvas went, for a page that still has it open under its old place. Kept in the state folder, so a page left open
    // across a restart is still told, instead of making the Canvas again at its old place (review finding 7).
    this.canvasMoved = keptMap(path.join(directory, "canvas-moved.json"));
    this.sourceHashes = new Map();
    this.router = router;
    this.activity = new ActivityLog(directory, {
      isActive: key => this.runs.has(key)
        || (this.lanes.get(key)?.size || 0) > 0
        || this.live.has(key)
        || [...this.startingWorks.keys()].some(id => id.startsWith(`${key}:`))
        || Boolean(this.orchestrator?.reviews?.hasActiveForLine?.(key))
        || Boolean(this.leftRunning?.some(entry => (typeof entry === "string" ? entry : entry?.key) === key)),
      onMutate: (project, slug, seq) => this.bumpTelemetry(project?.id || "", { slug, seq }),
    });
    this.seenFile = path.join(directory, "seen.json");
    this.sessionsFile = path.join(directory, "sessions.json");
    this.activeFile = path.join(directory, "active-runs.json");
    this.updatesFile = path.join(directory, "line-updates.json");
    try { this.updates = JSON.parse(fs.readFileSync(this.updatesFile, "utf8")); } catch { this.updates = {}; }
    this.gitCache = new Map();
    this.gitRounds = new Map();
    this.branchCache = new Map();
    // What each Canvas file holds (its name, its slides, what its Widgets were drawn from), kept until the file changes.
    this.canvasMetas = new Map();
    // Bounded lazy content signatures computed only for open Canvases (pull, open with haveSha, save/redraw), never for listings.
    this.canvasSigs = new Map();
    // Runs held back just now (out of credits, or the line busy elsewhere), for the request that asked for them.
    this.justHeld = new Map();
    // A hold on a line taken before its held Ask was sent, for the run that Ask starts.
    this.pendingLease = new Map();
    // Run with still on its way (count per line), and Stop pressed before its agent runs (PE-600). See haltedStart.
    this.startsNow = new Map();
    this.halts = new Set();
    this.sendingUnsent = new Set();
    this.stopSeq = 0;
    this.stopGenerations = new Map();
    this.stopActiveCounts = new Map();
    this.stoppingWorks = new Map();
    this.stoppingSeq = 0;
    this.pendingProxyEnds = new Map();
    this.noAutoDrain = new Set();
    this.closing = false;
    this.runtimeClaimed = false;
    this.branchLanded = new Map();
    this.upgradeProblems = new Map();
    this.mentionsFilled = new Set();
    // Each project's state as last made, and the key it was made under (S1). See stateOf.
    this.states = new Map();
    this.stateVersion = 0; this.scopedVersions = 0; this.projectVersions = new Map(); this.writeVersion = 0; this.lineWriteVersion = 0;
    this.folderWatch = createFolderWatch({ ignore:leftOut, ...folderWatch, onExternal:(folder, rel) => {
      folderWatch.onExternal?.(folder, rel);
      // Let the existing bus collapse an editor's rename/change burst into
      // one refresh per project. Do not invalidate or scan the folder again.
      if (!/^(?:archive\/)?lines\/[^/]+\.md$/.test(rel) || this.foldersHeld || this.closing || this.closed || !this.eventBus?.clientCount?.()) return;
      const project = this.store.projects.find(p => p.docsPath === folder);
      if (project) this.eventBus.emitProjectChange(project.id);
    }, onChange:(folder, rel) => {
      folderWatch.onChange?.(folder, rel);
      if (!SHELF_FILE_PATH.test(rel)) return;
      const project = this.store.projects.find(p => p.docsPath === folder);
      if (project) {
        if (/^(?:archive\/)?files\/[^/]+\/[^/]+\//.test(rel)) this.store.markBesideFile(project, rel);
        else this.noteShelfPath(project, rel);
      }
    } });
    this.taskSnapshot = createTaskSnapshotReader({
      read:(p, files, input, tick) => this.store.scanAsync(p, files, { trust:true, ...input }, tick),
      stamp:(p, files) => this.folderWatch.cleanStamp(p.docsPath, files),
      mark:p => this.folderWatch.mark(p.docsPath),
      changes:(p, at) => this.folderWatch.namesSince(p.docsPath, at),
      generation:p => JSON.stringify([p.id, p.docsPath, this.store.deletedVersion, this.stateVersion - this.scopedVersions]),
      maxAge:STATE_FRESH_MS,
    });
    this.projection = new ProjectProjection({
      index:() => this.projectIndex, held:() => this.foldersHeld,
      read:(p, rel) => this.store.readIfThere(p, rel), snapshot:p => this.cachedState(p),
      scanContracts:(p, topics) => WorkflowContract.scanProjectContracts(this, p, topics),
      syncContract:(p, slug, doc, patch) => WorkflowContract.syncContract(this, p, slug, doc, null, patch),
    });
    this.trunkLooks = new Map();
    this.tipSnapshots = new Map();
    this.childGroups = new WeakMap();
    this.shelfIndex = stagedShelfIndex({ directory, cloudOnly:this.cloudOnly });
    this.inflightState = new Map();
    this.inflightStartup = new Map();
    this.startupViews = new Map();
    this.inflightSummaries = new Map();
    this.inflightWhole = new Map();
    this.inflightShelfRefresh = new Map();
    this.inflightShelfPage = new Map();

    this.trunkRefreshes = new Map();
    this.shelfTimers = new Map();
    this.store.onBesideFile = (project, rel) => this.noteShelfPath(project, rel);
    // PenEcho's own writes show in the next look at once, even in the same turn, before a watcher could say so.
    this.store.onWrite = (project, names) => {
      this.writeVersion++;
      const shelfPaths = names?.map(n => String(n).replace(/\\/g, "/")).filter(n => SHELF_FILE_PATH.test(n) || n.endsWith(".penecho.json"));
      if (project?.id && (!names || shelfPaths.length)) {
        this.readers.shelf.written(project.id, Boolean(names));
        if (names) for (const rel of shelfPaths) {
          if (SHELF_FILE_PATH.test(rel)) this.store.markBesideFile(project, rel);
          else this.noteShelfPath(project, rel);
        }
      }
      this.folderWatch.touch(project.docsPath, names, { written:true, trackTasks:Boolean(this.eventBus?.clientCount?.()) });
      if (this.foldersHeld || !project?.id || this.closing || this.closed) return;
      const list = Array.isArray(names) ? names.map(n => String(n || "").replace(/\\/g, "/")) : null;
      if (list && list.length) {
        const touchedSlugs = new Set();
        let nonMetaChanged = false;
        for (const rel of list) {
          const m = /^(?:archive\/)?lines\/([^/]+)\.md$/.exec(rel);
          if (m) touchedSlugs.add(m[1]);
          if (!WorkflowContract.isContractFile(rel)) {
            nonMetaChanged = true;
          }
        }
        if (this.projectIndex?.isOpen?.()) {
          for (const slug of touchedSlugs) this.projection.projectIndexLineUpdate(project, slug);
        }
        if (touchedSlugs.size) this.lineWriteVersion++;
        for (const slug of touchedSlugs) this.eventBus?.emitLineEvent?.(project.id, slug, { rev:this.writeVersion });
        if (!touchedSlugs.size && nonMetaChanged) this.eventBus?.emitProjectChange?.(project.id, { rev:this.writeVersion });
      } else {
        this.lineWriteVersion++;
        this.eventBus?.emitProjectChange?.(project.id, { rev:this.writeVersion });
      }
    };
    // What the watcher has said since a file was read, for reads that only read (store.js TRUST_MS).
    this.store.watch = {
      mark:folder => this.folderWatch.mark?.(folder) ?? null,
      still:(folder, names, at) => Boolean(this.folderWatch.still?.(folder, names, at)),
      namesSince:(folder, at) => this.folderWatch.namesSince?.(folder, at) ?? null,
    };
    try { this.seen = JSON.parse(fs.readFileSync(this.seenFile, "utf8")); } catch { this.seen = {}; }
    this.projectSessionVersions = new Map();
    this.sessionsGlobalVersion = 0;
    try { this.sessions = JSON.parse(fs.readFileSync(this.sessionsFile, "utf8")); } catch { this.sessions = {}; }
    this.timesRepaired = keptMap(path.join(directory, "conversation-times.json"));
    this.conversations = new Conversations({ directory, service:this, ...conversations });
    this.codexEndsRepaired = Promise.resolve();
    this.carriedOn = Promise.resolve();
    this.carryCounts = new Map();
    // Works that already carried on once after sitting still (watchRuns).
    this.unstuck = new Set();
    // Works whose Antigravity run already started again once after failing to open its conversation (endRun).
    this.restarted = new Set();
    // Works whose Antigravity run already resumed after a mid-run Google OAuth 401 token expiry (endRun).
    this.oauthRetried = new Map();
    // Works whose Antigravity run already resumed after a transient mid-run HTTP 404 NOT_FOUND from Google's backend (endRun).
    this.notFoundRetried = new Map();
    // Lines where you sent words while a conversation in another app was busy: they go to an agent when it finishes (conversationQuiet).
    this.handBack = new Set();
    // Works being ended with what their app conversation said, so next() asks for that only once (next).
    this.endingInApp = new Set();
    // Works PenEcho's own run is still closing (ended): their conversation going quiet meanwhile is that same ending, never a cut-off (PE-527).
    this.finishing = new Map();
    // Each running Line's sent Asks as PenEcho last wrote them, so an agent never changes what the person typed (ask-guard.js, PE-1851).
    this.askKeep = new Map();
    // PenEcho going away lets go of agents under keepers: they keep working, and the next PenEcho attaches to them (reattach).
    // Shutdown is distinct from a manual Stop: mark `detaching` (never `stopping`) so preflight/finalizers do not write "Stopped by you".
    this.onExit = () => {
      this.closing = true;
      this.conversations.flush();
      const entries = this.localRunEntries();
      for (const [, run] of entries) {
        run.detaching = true;
        run.abortChoosing?.();
        if (run.place && (run.tokenTimer || run.tokenDirty || run.tokenCanonicalDirty)) this.saveTokens(run.place.project, run.place.slug, run, { immediate:true });
      }
      for (const [, run] of entries) {
        if (run.child?.kept) { if (run.place) this.keepNote(run.place.project, run.place.slug, run, true); run.child.detach(); continue; }
        try { run.child?.kill(); } catch { /* It already ended. */ }
      }
    };
    if (autoWatch || recoverOnStart) {
      try { this.startRuntime({ autoWatch, carryOn, recoverOnStart }); }
      catch (error) { this.close(); throw error; }
    }
    process.once("exit", this.onExit);
  }
  // One PenEcho runs the Lines of a state folder: the one holding its runtime socket, which the system takes away when that process
  // ends however it ends (runtime-owner.js). Nothing left on disk can keep a PenEcho out. Another PenEcho is told which one runs
  // them (error.owner) and keeps serving everything else; it takes over once that one has gone (http.js).
  claimRuntime(recoverOnStart) {
    const taken = RuntimeOwner.acquire(this.directory, () => this.runtimeInfo || {});
    if (!taken.release) throw runtimeBusy(taken.owner);
    const release = taken.release;
    try {
      // A PenEcho from before the socket registers its port but holds no socket: it counts only while its port still answers.
      const directory = fs.realpathSync(this.directory);
      const older = path.basename(directory) === "project-lines" && listRegisteredServers(path.dirname(directory)).find(s => Number(s.pid) !== process.pid && !s.linesSocket && RuntimeOwner.portAnswers(s.port));
      if (older) throw runtimeBusy({ pid:Number(older.pid) || 0, port:Number(older.port) || 0 });
      let entries = [];
      try { entries = JSON.parse(fs.readFileSync(this.activeFile, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (!Array.isArray(entries)) throw failure("BAD_REGISTRY", "The active Run list could not be read.", 500);
      if (entries.length && !recoverOnStart) throw failure("RECOVERY_PENDING", "The previous runtime recorded active Runs. Open PenEcho to recover them.", 409);
      return { release, entries };
    } catch (error) { release(); throw error; }
  }
  ownerLost(run = null) {
    return Boolean(this.closed || this.closing || run?.detaching || (this.runtimeClaimed && !this.releaseRuntime));
  }
  readRegistryStrict(file, fallback = {}) {
    let raw;
    try { raw = fs.readFileSync(file, "utf8"); }
    catch (error) {
      if (error?.code === "ENOENT") return fallback;
      throw Object.assign(new Error(`Could not read ${path.basename(file)}: ${error.message}`), { code:"REGISTRY_UNREADABLE", cause:error });
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`Invalid JSON object in ${path.basename(file)}`);
      }
      return parsed;
    } catch (error) {
      throw Object.assign(new Error(`Corrupted ${path.basename(file)}: ${error.message}`), { code:"REGISTRY_CORRUPT", cause:error });
    }
  }
  get sessions() { return this._sessions; }
  set sessions(value) { this._sessions = this.wrapSessions(value); }
  bumpSessions(projectId = "") {
    if (projectId) {
      const map = (this.projectSessionVersions ||= new Map());
      map.set(projectId, (map.get(projectId) || 0) + 1);
    } else {
      this.sessionsGlobalVersion = (this.sessionsGlobalVersion || 0) + 1;
    }
  }
  wrapSessions(raw) {
    const target = raw && typeof raw === "object" ? raw : {};
    this.sessionsGlobalVersion = (this.sessionsGlobalVersion || 0) + 1;
    return new Proxy(target, {
      set:(obj, prop, value, receiver) => {
        const ok = Reflect.set(obj, prop, value, receiver);
        if (typeof prop === "string") {
          const slash = prop.indexOf("/");
          this.bumpSessions(slash > 0 ? prop.slice(0, slash) : "");
        }
        return ok;
      },
      deleteProperty:(obj, prop) => {
        const ok = Reflect.deleteProperty(obj, prop);
        if (typeof prop === "string") {
          const slash = prop.indexOf("/");
          this.bumpSessions(slash > 0 ? prop.slice(0, slash) : "");
        }
        return ok;
      },
    });
  }
  saveSessions(...projectIds) {
    writeAtomic(this.sessionsFile, JSON.stringify(this.sessions));
    if (projectIds.length) { for (const id of projectIds) if (id) this.bumpSessions(id); }
    else this.bumpSessions("");
  }
  reloadAuthoritativeState() {
    this.store.reload();
    this.seen = this.readRegistryStrict(this.seenFile, {});
    this.sessions = this.readRegistryStrict(this.sessionsFile, {});
    this.updates = this.readRegistryStrict(this.updatesFile, {});
    this.stepPresets.reload?.();
    this.workSettings.reload();
    this.pendingDeliveries.reload();
    this.canvasMoved.reload?.();
    this.timesRepaired.reload?.();
    this.presets?.reload?.();
    this.conversations?.reload?.();
    this.orchestrator?.reload?.();
    this.states.clear();
  }
  // Discover any live or unread keeper directories not yet indexed in active-runs.json (defense-in-depth against crash windows).
  discoverUnindexedKeepers(entries) {
    if (!this.keeper?.root) return entries;
    const known = new Set(entries.map(e => e?.keep).filter(Boolean));
    let names = [];
    try { names = fs.readdirSync(this.keeper.root); } catch { return entries; }
    const out = [...entries];
    for (const name of names) {
      const dir = path.join(this.keeper.root, name);
      if (known.has(dir)) continue;
      if (fs.existsSync(path.join(dir, "read"))) continue;
      const hasSpawnEvidence = fs.existsSync(path.join(dir, "spec.json")) || fs.existsSync(path.join(dir, "pid.json")) || fs.existsSync(path.join(dir, "exit.json"));
      if (!hasSpawnEvidence) continue;
      let ids = null; try { ids = JSON.parse(fs.readFileSync(path.join(dir, "pid.json"), "utf8")); } catch { ids = null; }
      const hasExit = fs.existsSync(path.join(dir, "exit.json"));
      const normalClose = fs.existsSync(path.join(dir, "normal-close"));
      const userStoppedFile = fs.existsSync(path.join(dir, "stopped-by-user"));
      const hasKill = fs.existsSync(path.join(dir, "kill"));
      // Never resurrect a keeper that was already explicitly stopped via Stop (normal Codex turn completion writes `normal-close`, not user stop).
      if (userStoppedFile || (hasKill && !normalClose)) {
        const pseudo = { keep:dir, pid:Number(ids?.agent) || 0, started:Number(ids?.at) || 0 };
        const status = ids?.agent ? this.identifyOrphanPid(ids.agent, pseudo) : "dead";
        if (status === "match") {
          const meta = RunWatch.processMeta?.(ids.agent);
          if (process.platform === "win32") killWindowsTrees([ids.agent]);
          else if (meta && meta.pgid === ids.agent) { try { process.kill(-ids.agent, "SIGTERM"); } catch { try { process.kill(ids.agent, "SIGTERM"); } catch {} } }
          else { try { process.kill(ids.agent, "SIGTERM"); } catch {} }
        } else if (status === "unknown") {
          // Inconclusive PID identity: do not blindly signal; keep as an unresolved owner if we know its Line.
          let saved = null; try { saved = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")); } catch { saved = null; }
          if (saved?.projectId && saved?.slug && saved?.fields?.stepId) {
            out.push({ key:`${saved.projectId}/${saved.slug}`, stepId:saved.fields.stepId, agent:saved.fields.agent || "", sessionId:saved.fields.sessionId || "", ...(saved.fields.lane ? { lane:true } : {}), ...(saved.fields.exactResume ? { exactResume:true } : {}), userStopped:true, pid:Number(ids.agent) || 0, started:saved.fields.started || 0, carried:saved.fields.carried || 0, keep:dir });
            known.add(dir);
          }
        } else if (hasExit || (status === "dead" || status === "mismatch") && (!ids?.keeper || !isPidAlive(ids.keeper))) {
          try { fs.writeFileSync(path.join(dir, "read"), ""); } catch {}
        }
        continue;
      }
      let saved = null;
      try { saved = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")); } catch { saved = null; }
      if (!saved?.projectId || !saved?.slug || !saved?.fields?.stepId) continue;
      // Never resurrect a keeper whose Work is already closed/stopped on disk.
      try {
        const proj = this.store.get(saved.projectId);
        if (proj && this.isLine(proj, saved.slug)) {
          const step = F.parseLine(this.readDoc(proj, saved.slug)).steps.find(s => s.id === saved.fields.stepId);
          if (!step || step.done) {
            if (hasExit || (!isPidAlive(ids?.agent) && !isPidAlive(ids?.keeper))) { try { fs.writeFileSync(path.join(dir, "read"), ""); } catch {} }
            continue;
          }
        }
      } catch { /* Proceed conservatively if project lookup fails. */ }
      const key = `${saved.projectId}/${saved.slug}`;
      if (out.some(e => e?.key === key && e?.stepId === saved.fields.stepId && e?.keep)) continue;
      // Only recover unindexed dirs that are still alive or have an unread exit from an open Work.
      const livePid = [ids?.agent, ids?.keeper].find(pid => isPidAlive(pid)) || 0;
      if (!livePid && !hasExit) continue;
      out.push({ key, stepId:saved.fields.stepId, agent:saved.fields.agent || "", sessionId:saved.fields.sessionId || "", ...(saved.fields.lane ? { lane:true } : {}), ...(saved.fields.exactResume ? { exactResume:true } : {}), pid:livePid, started:saved.fields.started || 0, carried:saved.fields.carried || 0, keep:dir });
      known.add(dir);
    }
    return out;
  }
  // A passive open can read the saved records. Recovery and maintenance belong to the single runtime serving the state directory.
  startRuntime({ autoWatch = false, carryOn = false, recoverOnStart = true } = {}) {
    if (this.closed) throw failure("CLOSED", "The PenEcho service has closed.");
    if (this.releaseRuntime) return;
    const { release, entries:rawEntries } = this.claimRuntime(recoverOnStart);
    try {
      this.releaseRuntime = release;
      this.runtimeClaimed = true;
      this.reloadAuthoritativeState();
      this.conversations.shared.resumeAfterRepair();
      this.store.reconcileDeleted();
      for (const project of this.store.projects) { try { this.ensureLayout(project); this.upgradeAll(project); this.repairConversationTimes(project); } catch { /* This project's folder is looked at again at each watch. */ } }
      const entries = recoverOnStart ? this.discoverUnindexedKeepers(rawEntries) : rawEntries;
      // An agent the previous PenEcho started can outlive it (agents run in their own process group). Its Work is left as it is and
      // recovered once that agent has ended (checkLeftRunning); everything else is recovered now.
      // Works whose agents run under keepers are attached to again: they kept working, or ended meanwhile and are finished now.
      const attached = recoverOnStart && this.keeper ? entries.filter(entry => entry?.keep && this.reattach(entry)) : [];
      const others = entries.filter(entry => !attached.includes(entry)).map(entry => {
        if (!entry?.keep) return entry;
        try {
          const ids = JSON.parse(fs.readFileSync(path.join(entry.keep, "pid.json"), "utf8"));
          const normalClose = fs.existsSync(path.join(entry.keep, "normal-close"));
          const killed = fs.existsSync(path.join(entry.keep, "kill")) && !normalClose;
          const userStopped = Boolean(entry.userStopped) || fs.existsSync(path.join(entry.keep, "stopped-by-user")) || (killed && !fs.existsSync(path.join(entry.keep, "watchdog-kill")));
          // If the keeper was already signalled to stop and the agent itself is gone, do not hold the Line busy during the keeper's 50ms exit delay.
          const livePids = (killed ? [ids?.agent] : [ids?.agent, ids?.keeper]).filter(pid => isPidAlive(pid));
          const extraPids = Array.isArray(entry.pids) ? entry.pids.filter(pid => isPidAlive(pid)) : [];
          const procPids = Array.isArray(entry.procs) ? entry.procs.map(p => Number(p?.pid)).filter(pid => isPidAlive(pid)) : [];
          const mergedPids = [...new Set([...livePids, ...extraPids, ...procPids])];
          // Preserve the original agent root PID across handoff: NEVER substitute the keeper PID for an exited agent PID!
          const keeperPid = Number(ids?.keeper) || 0;
          const origAgentPid = Number(entry.agentPid) || Number(ids?.agent) || (Number(entry.pid) && Number(entry.pid) !== keeperPid ? Number(entry.pid) : 0);
          if (mergedPids.length) {
            return {
              ...entry,
              ...(userStopped ? { userStopped:true } : {}),
              ...(origAgentPid ? { agentPid:origAgentPid } : {}),
              pid:origAgentPid || (entry.pid && isPidAlive(entry.pid) ? entry.pid : 0),
              pids:mergedPids,
            };
          }
          if (killed) return { ...entry, ...(userStopped ? { userStopped:true } : {}), ...(origAgentPid ? { agentPid:origAgentPid } : {}), pid:0, pids:[], procs:[] };
        } catch { /* No pid.json or unreadable. */ }
        return entry;
      });
      this.leftRunning = recoverOnStart ? others.filter(entry => Boolean(entry?.discoveryIncomplete) || this.orphanPidsOf(entry).length > 0) : [];
      this.carryOnLeft = carryOn;
      const restarted = recoverOnStart ? this.#recoverInterrupted(others.filter(entry => !this.leftRunning.includes(entry))) : [];
      if (attached.length || this.leftRunning.length) this.saveActive();
      this.sweepKeepers();
      this.sweepUnpackedCache();
      this.codexEndsRepaired = Promise.all(this.store.projects.map(project => this.repairCodexEnds(project).catch(() => {})));
      if (carryOn && restarted.length) this.carriedOn = this.carryOnAll(restarted);
      // When autoWatch is enabled its timer runs checkWaitingWorkflows at WATCH_MS; skipping the t=0 walk
      // keeps it from scanning every Task file while the first startup preview is building (PE-2608).
      if (!autoWatch) WorkflowRun.checkWaitingWorkflows(this).catch(() => { /* Checked again on next tick. */ });
      WorkflowRun.reconcileTracked(this).catch(() => { /* Reconciled on startup in O(active). */ });
      if (autoWatch) {
        // One look at the projects at a time: a look that took longer than 3 s had the next start beside it, each asking Git the same
        // questions again, until 3889 ran 40 git commands a second and answered in 27 s (2026-12-09).
        this.timer = setInterval(() => { if (!this.watchingAll) this.watchingAll = this.watchAll().catch(() => {}).finally(() => { this.watchingAll = null; }); this.conversations.tick().catch(() => {}); this.watchRuns().catch(() => {}); try { this.checkLeftRunning(); } catch { /* Tried again on the next tick. */ } WorkflowRun.checkWaitingWorkflows(this).catch(() => { /* Tried again on next tick. */ }); }, WATCH_MS);
        this.timer.unref?.();
        this.startTrackedReconciler();
      }
    } catch (error) { this.releaseRuntime = null; release(); throw error; }
  }
  // Called by http.js when openFolders() clears foldersHeld (PE-940).
  onFoldersOpened() {
    if (this.foldersHeld || this.closing || this.closed) return;
    if (this.releaseRuntime) {
      WorkflowRun.reconcileTracked(this).catch(() => {});
      this.startTrackedReconciler();
    }
  }
  // Lightweight 10-second tracked active-run reconciler: does zero work and zero disk reads when no active contracts exist.
  startTrackedReconciler(intervalMs = 10_000) {
    if (this.reconcileTimer || this.closing || this.closed) return;
    this.reconcileTimer = setInterval(() => {
      if (this.foldersHeld || this.closing || this.closed || this.reconcilingTracked) return;
      if (!this.projectIndex?.isOpen?.()) return;
      let activeCount = 0;
      try { activeCount = this.projectIndex.listActiveContracts().length; } catch { return; }
      if (activeCount === 0) return;
      this.reconcilingTracked = WorkflowRun.reconcileTracked(this).catch(() => {}).finally(() => { this.reconcilingTracked = null; });
    }, Math.max(500, Number(intervalMs) || 10_000));
    this.reconcileTimer.unref?.();
  }
  checkLeftRunning() {
    if (!this.releaseRuntime || !this.leftRunning?.length) return [];
    // Never silently retire a failed-discovery reservation whose root exited before its descendants were enumerated.
    const ended = this.leftRunning.filter(entry => !entry?.discoveryIncomplete && !this.orphanPidsOf(entry).length);
    if (!ended.length) return [];
    this.leftRunning = this.leftRunning.filter(entry => !ended.includes(entry));
    const restarted = this.#recoverInterrupted(ended);
    if (this.carryOnLeft && restarted.length) this.carriedOn = this.carryOnAll(restarted);
    return restarted;
  }
  // A restart lost the managed process, not its files or conversation. Its old transcript is not mistaken for new work.
  // Says which pieces of work were running, so they can carry on once anything said meanwhile has been read.
  #recoverInterrupted(entries) {
    const restarted = [];
    if (!this.releaseRuntime || !entries?.length) return restarted;
    for (const entry of entries) {
      const key = typeof entry === "string" ? entry : entry?.key;
      const [id, slug] = String(key).split("/");
      try {
        const project = this.store.get(id), md = this.readDoc(project, slug), doc = F.parseLine(md);
        if (doc.status !== "working" && !(doc.status === "stopped" && (entry?.lane || doc.front.why === INTERRUPTED))) continue;
        const agent = entry?.agent || doc.front.who?.replace(/^@/, ""), step = entry?.stepId ? doc.steps.find(s => s.id === entry.stepId) : [...doc.steps].reverse().find(s => !s.done && AGENT_STEPS.has(s.kind) && (!agent || s.who === agent) && !this.appOwner(project, slug, s.id));
        if (step?.done || (entry?.stepId && (!step || (agent && step.who !== agent)))) continue;
        // Preserve explicit user cancellation across an interrupted Stop: finalize as Stopped by you and never auto-carry-on.
        // Normal Codex app-server completion writes `normal-close`, which is NOT a user Stop.
        const userStopped = Boolean(entry?.userStopped) || Boolean(entry?.keep && (
          fs.existsSync(path.join(entry.keep, "stopped-by-user"))
          || (fs.existsSync(path.join(entry.keep, "kill")) && !fs.existsSync(path.join(entry.keep, "watchdog-kill")) && !fs.existsSync(path.join(entry.keep, "normal-close")))
        ));
        if (userStopped && step) {
          this.promoteLiveTokenCheckpoint(project, slug, step.id);
          const rel = F.detailPath(slug, step.id);
          if (this.store.exists(project, rel)) {
            const detail = F.setFront(F.setSection(F.setSection(this.store.readText(project, rel).text, "Now", null), "Stopped", "Stopped by you", ["Result", "Pictures", "Changes", "How it was done"]), { "stop why":"stopped", "resets at":null });
            this.store.writeText(project, rel, detail);
          }
          let nextMd = F.updateSteps(this.readDoc(project, slug), steps => {
            const s = steps.find(x => x.id === step.id);
            if (s) { s.done = true; s.off = "stopped"; }
          });
          const afterDoc = F.parseLine(nextMd);
          if (!entry?.lane && !openSteps(afterDoc.steps).length && !wantsWork(afterDoc.steps)) {
            const hadClean = afterDoc.steps.some(s => F.AGENT_LIKE(s) && s.done && !s.off);
            nextMd = F.setFront(nextMd, hadClean ? { status:"done", why:null, finished:F.nowLabel() } : { status:"stopped", why:"Stopped by you" });
          } else if (!entry?.lane) {
            nextMd = F.setFront(nextMd, { status:"stopped", why:"Stopped by you" });
          }
          this.writeDoc(project, slug, nextMd);
          this.releaseStopped(project, slug, { agent, sessionId:entry.sessionId }, { interrupted:true });
          if (entry?.keep) { try { fs.writeFileSync(path.join(entry.keep, "read"), ""); } catch {} }
          continue;
        }
        if (step) {
          this.promoteLiveTokenCheckpoint(project, slug, step.id);
          if (!this.interruptWork(project, slug, step, INTERRUPTED, { updateLineStatus:!entry?.lane })) {
            const closed = this.closeAlreadyEndedStep(project, slug, step);
            if (closed?.closed) {
              restarted.push({ projectId:id, slug, finishAt:closed.at });
              continue;
            }
          }
          if (entry?.lane) {
            let saved = F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } });
            // A failed primary keeps its existing reason and Retry; interrupted siblings stop independently without rewriting primary status.
            if (doc.status === "stopped") saved = F.setFront(saved, { status:doc.status, why:doc.front.why || null });
            this.writeDoc(project, slug, saved);
          }
        }
        else this.writeDoc(project, slug, F.setFront(md, { status:"stopped", why:INTERRUPTED }));
        // Carrying on is counted only while restarts keep coming within minutes of each other.
        const quick = entry?.started && Date.now() - entry.started < QUICK_RESTART_MS;
        if (step && !entry?.exactResume) restarted.push({ projectId:id, slug, stepId:step.id, pid:entry?.pid || 0, carried:(quick ? entry.carried || 0 : 0) + 1, lane:Boolean(entry?.lane) });
        for (const rec of Object.values(this.conversations.records)) {
          if (rec.projectId !== id || rec.slug !== slug || !rec.startedHere || (entry?.sessionId ? rec.id !== entry.sessionId : rec.agent !== agent)) continue;
          Object.assign(rec, { active:false, turnOpen:false, asking:null, now:"", interrupted:true, ...(step ? { stepId:step.id } : {}) });
          this.conversations.dirty = true;
        }
      } catch (error) {
        // A missing Line needs no recovery. A failed write leaves the registry available for another startup.
        if (!["NOT_FOUND", "ENOENT"].includes(error.code)) throw error;
      }
    }
    this.conversations.save();
    if (this.localRunEntries().length || this.leftRunning?.length) this.saveActive();
    else { try { fs.unlinkSync(this.activeFile); } catch (error) { if (error.code !== "ENOENT") throw error; } }
    return restarted;
  }
}

// The rest of the class, by subject. Every part works on the same service.
withParts(Service, [
  require("./service/running.js"),
  require("./service/knowledge.js"),
  require("./service/recover.js"),
  require("./service/line-file.js"),
  require("./service/branches.js"),
  require("./service/agent-choice.js"),
  require("./service/new-line.js"),
  require("./service/skill-files.js"),
  require("./service/drawings.js"),
  require("./service/unsent.js"),
  require("./service/ask-parts.js"),
  require("./service/passes.js"),
  require("./service/sending.js"),
  require("./service/line-flow.js"),
  require("./service/challenges.js"),
  require("./service/answering-for-you.js"),
  require("./service/memory-and-docs.js"),
  require("./service/tokens.js"),
  require("./service/launch.js"),
  require("./service/output.js"),
  require("./service/agent-questions.js"),
  require("./service/work-detail.js"),
  require("./service/run-ended.js"),
  require("./service/pictures.js"),
  require("./service/requests.js"),
  require("./service/conversations.js"),
  require("./service/stopping.js"),
  require("./service/line-actions.js"),
  require("./service/answers.js"),
  require("./service/watch.js"),
  require("./service/merge.js"),
  require("./service/canvases.js"),
  require("./service/files.js"),
  require("./service/open-canvas.js"),
  require("./service/line-state.js"),
  require("./service/state-cache.js"),
  require("./service/state.js"),
]);

module.exports = { Service, wantsPageAsk, buildPrompt, buildAsk, buildInstructions, canvasBlock, followUpPrompt, reviewedPermissionNote, safeName, runtimeBusy, AGY_NOT_FOUND_RETRY_SCHEDULE_MS, nextAntigravityNotFoundRetry, isRunPrompt, isReviewPrompt };
