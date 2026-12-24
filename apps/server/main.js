"use strict";
// PenEcho's server: starts its parts, joins them, and answers every address. Each kind of address has its own file in routes/.

// Before anything fetches: an aborted HTTP/2 upload hangs Node 26 until it runs out of memory.
require("../../packages/platform/http1-fetch.js").useHttp1ForFetch();

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { URL } = require("url");

const { lanHosts } = require("../../modules/access/network-access.js");
const { attachCanvasAgent } = require("../../modules/canvas-agent/http.js");
const { createCanvasAgentRequestTracer } = require("../../modules/canvas-agent/request-trace.js");
const { v1ToCanvasBundle } = require("../../modules/canvas/bundle.js");
const { createFolderProjects } = require("../../modules/canvas/folder-projects.js");
const { canvasSnapshotPath, createSharedCanvasProject, deleteSharedCanvas, deleteSharedCanvasProject, listSharedCanvases, readSharedCanvas, saveSharedCanvas, sharedCanvasMetadataOf, sharedCanvasProject, sharedCanvasProjects, sharedCanvasRevision } = require("../../modules/canvas/library.js");
const { CloudConnector } = require("../../modules/cloud/cloud-connector.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createUsageStats } = require("../../modules/usage/usage-stats.js");
const APP_PACKAGE = require("../../package.json");
const { createInstanceControl } = require("../../packages/platform/instance-control.js");
const { CLOUD_STATE_DIRECTORY, CONFIG_FILE, MCP_REQUEST_TRACE_DIR, REQUEST_TRACE_DIR, ROOT, SHARED_CANVAS_DIRECTORY, STATE_DIRECTORY, USER_HOME } = require("../../packages/platform/places.js");

const { encoderStatus } = require("./sharp.js");
const { AI_IMAGE_FORMAT, CANVAS_AGENT_TURN_LIMIT, DEBUG_ARTIFACTS, DEFAULT_CLOUD_ORIGIN, HOST, PORT, REQUEST_TRACE_ENABLED, REQUEST_TRACE_LIMIT, parsedCliArgv, requestTraceLimitValid } = require("./options.js");
const { app } = require("./app.js");
const { applyCliResolution, current } = require("./current.js");
const { log } = require("./log.js");
const { setCliResolutionTask } = require("./cli-agents.js");
const { connectionStore, findConnection, providerConfigurationError } = require("./connections.js");
const { readJson, send } = require("./reply.js");
const { LOCAL_INTERFACE_ADDRESSES, browserRequestError, canonicalRequestOrigin, cloudBrowserRequestError, deviceCookie, isAllowedCliHost, isLanClient, isLoopback, isThisComputer, localAccess, localNetworkAddresses, networkAllowed, normalizedIp, noteOtherDevice, requestHost, sharedCanvasReadError } = require("./access.js");
const { activeLocalRequests } = require("./model-call.js");
const { pruneRequestTraces } = require("./request-trace.js");
const { resolveCanvasAgentWidgetCapabilities } = require("./plugin-store.js");
const { CANVAS_AGENT_PROJECT_STORE } = require("./agent-folders.js");
const { syncNotes } = require("./notes.js");
const { NEXT } = require("./routes/next.js");
const { playgroundRoutes } = require("./routes/playground.js");
const { partRoutes } = require("./routes/parts.js");
const { kernelRoutes } = require("./routes/kernel.js");
const { startKernel, stopKernel } = require("./kernel.js");
const { accessRoutes } = require("./routes/access.js");
const { feedbackRoutes } = require("./routes/feedback.js");
const { cloudRoutes } = require("./routes/cloud.js");
const { settingsRoutes } = require("./routes/settings.js");
const { agentFolderRoutes } = require("./routes/agent-folders.js");
const { noteRoutes } = require("./routes/notes.js");
const { favoriteRoutes } = require("./routes/favorites.js");
const { publicDataRoutes } = require("./routes/public-data.js");
const { folderPageRoutes } = require("./routes/folder-pages.js");
const { canvasRoutes } = require("./routes/canvases.js");
const { pluginRoutes } = require("./routes/plugins.js");
const { widgetAssetRoutes } = require("./routes/widget-assets.js");
const { debugRoutes } = require("./routes/debug.js");
const { suggestRoutes } = require("./routes/suggest.js");
const { commandRoutes } = require("./routes/command.js");
const { pageRoutes } = require("./routes/pages.js");
require("./pages.js").buildPagesIfNeeded(ROOT);

app.cloudConnector = null;

const noteSyncTimer = setInterval(syncNotes, 3 * 60 * 1000);
noteSyncTimer.unref();
// Project folders and the agents that work in them belong to this computer. They are never served to a hosted page or another network.
const projectLinesHostError = req => isLanClient(req.socket.remoteAddress) && isAllowedCliHost(requestHost(req)?.hostname) ? null : "Projects are available only from the computer or network running PenEcho.";
app.usageStats = null;
const penechoSource = process.env.NODE_ENV === "test" && process.env.PENECHO_LINES_PENECHO_AGENT !== "1" ? null : require("../../packages/agent-core/penecho-source.js").createPenEchoSource({ cloud:() => app.cloudConnector, timeoutMs:() => current.MODEL_TIMEOUT_MS, stateDir:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, publishEndpoint:false });
let penechoProxyRetryTimer = null;
const activatePenechoProxy = () => {
  // A surviving runner reads endpoint.json the moment it is published: until the Cloud connector exists its call would be refused
  // for good (PENECHO_NOT_SET_UP). The listen callback activates once cloudConnector is built.
  if (!penechoSource || !app.cloudConnector) return;
  penechoSource.listening.then(() => {
    if (!app.cloudConnector || app.projectLines.service.closed || !app.projectLines.service.releaseRuntime || app.projectLines.service.runtimeBusy) return;
    try {
      penechoSource.activate();
      if (penechoProxyRetryTimer) { clearTimeout(penechoProxyRetryTimer); penechoProxyRetryTimer = null; }
    } catch (error) {
      log({ type:"model-proxy-activate-error", error:String(error?.message || error).slice(0, 240) });
      if (!penechoProxyRetryTimer && !app.projectLines.service.closed) {
        penechoProxyRetryTimer = setTimeout(() => { penechoProxyRetryTimer = null; activatePenechoProxy(); }, 5000);
        penechoProxyRetryTimer.unref?.();
      }
    }
  }).catch(error => log({ type:"model-proxy-activate-error", error:String(error?.message || error).slice(0, 240) }));
};
app.projectLines = createProjectLines({
  onRuntimeAcquired:activatePenechoProxy,
  // The Mac app's window is served from here, so the projects' folders wait until something needs them (http.js openFolders):
  // macOS's question about Documents then never holds the window from loading.
  holdFolders:process.env.PENECHO_DESKTOP_APP === "true" && process.platform === "darwin" && process.env.NODE_ENV !== "test",
  // The old Library: this server's own Canvases and, signed in, the account's Cloud Canvases, so My Canvases can bring them in.
  library:{ local:{ list:()=>listSharedCanvases(), projects:()=>sharedCanvasProjects(), read:id=>{const canvas=readSharedCanvas(id);return canvas.bundleVersion===2?canvas:{...v1ToCanvasBundle(canvas),name:canvas.name};} }, cloud:()=>app.cloudConnector },
  directory:path.join(STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, "project-lines"),
  authorizeRead:req => projectLinesHostError(req) || sharedCanvasReadError(req),
  authorizeWrite:req => projectLinesHostError(req) || browserRequestError(req),
  readJson, send,
  serviceOptions:{ home:USER_HOME, onUsage:(key, runner) => { if (key === "work-run") app.usageStats?.workRun(runner); else app.usageStats?.count(key); } },
  // This computer can reach itself by its network address too, so the address it connected from decides, not the name in the page's URL.
  isThisComputer:req => isThisComputer(req),
  // The same folders, with the same guard on private ones, that PenEcho Agent offers from another machine.
  folders:{
    roots:() => CANVAS_AGENT_PROJECT_STORE.listHostRoots(),
    // The folders people use come first (Desktop, Documents, Downloads, then the folder that holds the last project), names that start
    // with a dot last (F5). `recent` names that last project's folder, so a page can offer it at once.
    async browse(rootId, relative, { approved }) {
      const listing = await CANVAS_AGENT_PROJECT_STORE.browseHostRoot(rootId, relative, { approved });
      const selected = await CANVAS_AGENT_PROJECT_STORE.resolveRootSelection(rootId, relative, { host:true, approved });
      const rootPath = selected.root?.path || "", last = [...(app.projectLines?.service.store.projects || [])].filter(p => !p.myCanvases && !p.quickLines && !p.example).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))[0];
      let recent = null;
      const real = value => { try { return fs.realpathSync(value); } catch { return path.resolve(value); } };
      if (last && rootPath) { const parent = real(path.dirname(last.docsPath)), rel = path.relative(real(rootPath), parent); if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) recent = { path:rel.split(path.sep).join("/"), name:path.basename(parent) }; }
      const top = !String(relative || ""), recentTop = recent ? recent.path.split("/")[0] : "";
      const rank = entry => { const name = String(entry.name || ""), first = ["desktop", "documents", "downloads"].indexOf(name.toLowerCase()); if (top && first >= 0) return first; if (top && recentTop && entry.path === recentTop) return 3; return name.startsWith(".") ? 5 : 4; };
      const entries = [...(listing.entries || [])].sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
      return { ...listing, entries, absolute:selected.canonical, ...(recent ? { recent } : {}) };
    },
  },
  // PenEcho's own agent reaches its models through this: PenEcho Cloud when signed in, or an API connection of your own. Tests start without it unless they ask.
  agentPaths:{ home:USER_HOME, stateDir:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, penecho:penechoSource },
  // A computer with no projects yet starts with three example projects. Tests start empty unless they ask.
  examples:process.env.PENECHO_LINES_EXAMPLES === "1" || (process.env.NODE_ENV !== "test" && process.env.PENECHO_LINES_EXAMPLES !== "0"),
  // Share and Sync use the Cloud account this computer is signed in to.
  cloud:() => app.cloudConnector,
  cloudSyncLogger:log,
  cloudSignIn:req => {
    const localOrigin = canonicalRequestOrigin(req);
    if (!localOrigin) throw Object.assign(new Error("Refresh this PenEcho page and try again."), { status:403 });
    if (!app.cloudConnector) throw Object.assign(new Error("Cloud connector is still starting."), { status:503 });
    return app.cloudConnector.beginBrowserSignIn({ origin:app.cloudConnector.status().origin || DEFAULT_CLOUD_ORIGIN, callbackUrl:new URL("/api/cloud/sign-in/callback", localOrigin).toString() });
  },
});
if (app.projectLines.service.releaseRuntime && !app.projectLines.service.runtimeBusy) activatePenechoProxy();
// One stateless call for an agent on this computer to put a picture on a Canvas (POST /api/draw); ~/.penecho/draw.json says where. Tests write their own file.
app.drawRoutes = require("../../modules/canvas/draw.js").createDraw({ service:app.projectLines.service, stateDirectory:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, origin:() => `http://127.0.0.1:${app.server.address()?.port}`, home:USER_HOME, drawFile:process.env.PENECHO_DRAW_FILE || (process.env.NODE_ENV === "test" ? path.join(STATE_DIRECTORY || os.tmpdir(), "penecho-draw.json") : null) });
const DesktopLink = require("../../packages/platform/desktop-link.js");
app.browserRoutes = require("../../modules/browser/browser.js").createBrowser({ stateDirectory:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, home:process.env.HOME || process.env.USERPROFILE || os.homedir(), browserFile:process.env.PENECHO_BROWSER_FILE || (process.env.NODE_ENV === "test" ? path.join(STATE_DIRECTORY || os.tmpdir(), "penecho-browser.json") : null) });
if (DesktopLink.active()) app.projectLines.setBrowserWorkspace?.(app.browserRoutes.workspace);
const { BROWSER_HELPER_PATH } = require("../../modules/browser/browser-call.js");
// Each agent this PenEcho runs draws here, whichever PenEcho on the computer holds ~/.penecho/draw.json (PE-539).
// Not *TOKEN*: Codex leaves such names out of the environment its commands get.
app.projectLines.service.drawEnv = () => { const port = app.server.address()?.port; return port ? { PENECHO_DRAW_URL:`http://127.0.0.1:${port}/api/draw`, PENECHO_DRAW_PASS:app.drawRoutes.token } : {}; };
app.projectLines.service.browserEnv = ({ restricted = false, draft = false, roots = [], workId = "", conversationId = "", embedded:allowed = true } = {}) => {
  const port = app.server.address()?.port;
  if (!port) return {};
  const embedded = Boolean(DesktopLink.active()) && allowed !== false;
  const base = {
    PENECHO_BROWSER_URL:`http://127.0.0.1:${port}/api/browser`,
    PENECHO_BROWSER_ENDPOINT:app.browserRoutes.endpointFile,
    PENECHO_BROWSER_PROOF_KEY:app.browserRoutes.proofKey,
    PENECHO_BROWSER_INSTANCE:app.browserRoutes.instanceId,
    ...(embedded && conversationId ? { PENECHO_BROWSER_CONVERSATION:conversationId } : {}),
    ...(embedded ? { PENECHO_BROWSER_EMBEDDED:"1" } : {}),
  };
  if (embedded && draft === true) {
    return {
      ...base, PENECHO_BROWSER_DRAFT:"1",
      PENECHO_BROWSER_PASS:app.browserRoutes.issueScope({ roots:restricted ? roots : null, workId, conversationId, draft:true }),
      ...(!restricted ? { PENECHO_BROWSER_HELPER:BROWSER_HELPER_PATH } : {}),
    };
  }
  // The run may not use the embedded browser (a schedule with its browser off): a pass the server refuses for it, and not the file that holds the full one.
  if (allowed === false && DesktopLink.active()) {
    return { ...base, PENECHO_BROWSER_PASS:app.browserRoutes.issueScope({ roots:restricted ? roots : null, workId, conversationId, workspace:false }), ...(!restricted ? { PENECHO_BROWSER_HELPER:BROWSER_HELPER_PATH } : {}) };
  }
  if (restricted) {
    return { ...base, PENECHO_BROWSER_PASS:app.browserRoutes.issueScope({ roots, workId, conversationId }) };
  }
  if (embedded && conversationId) {
    return { ...base, PENECHO_BROWSER_PASS:app.browserRoutes.issueScope({ roots:null, workId, conversationId }), PENECHO_BROWSER_HELPER:BROWSER_HELPER_PATH };
  }
  return { ...base, PENECHO_BROWSER_PASS:app.browserRoutes.token, PENECHO_BROWSER_HELPER:BROWSER_HELPER_PATH, PENECHO_BROWSER_FILE:app.browserRoutes.instanceFile };
};
function currentRunningJobs() {
  const lineJobs = typeof app.projectLines?.service?.runningJobs === "function" ? app.projectLines.service.runningJobs() : [];
  const canvasJobs = [];
  for (const [clientKey, run] of activeLocalRequests) {
    if (!run || run.superseded || run.controller?.signal?.aborted) continue;
    canvasJobs.push({
      kind:"canvas-ai",
      key:clientKey,
      title:"Canvas AI request",
      stepLabel:"Generating canvas response",
      agent:current.AI_PROVIDER || "ai",
      started:run.startedAt || 0,
    });
  }
  return [...lineJobs, ...canvasJobs];
}
app.instanceControl = createInstanceControl({
  host:process.env.HOST || "0.0.0.0",
  stateDir:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY,
  configFile:CONFIG_FILE,
  argv:parsedCliArgv || process.argv.slice(2),
  packageRoot:ROOT,
  execPath:process.execPath,
  entry:path.join(ROOT, "cli.js"),
  appPid:require("../../packages/platform/desktop-link.js").active() ? process.ppid : null,
  getRunningJobs:currentRunningJobs,
  enabled:process.env.NODE_ENV !== "test" || Boolean(STATE_DIRECTORY),
  onShutdown:() => {
    app.server.close(() => {
      if (process.env.NODE_ENV !== "test" || process.env.PENECHO_EXIT_ON_SHUTDOWN === "1") process.exit(0);
    });
    app.server.closeIdleConnections?.();
    setTimeout(() => { app.server.closeAllConnections?.(); }, 150).unref?.();
  },
});
process.once("exit", () => app.instanceControl.unregister());

app.server = http.createServer(async (req, res) => {
  noteOtherDevice(req);
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { return send(res, 400, "Bad Request", "text/plain; charset=utf-8"); }
  res.once("finish", () => app.usageStats?.observe(req, res, url));
  // Network access off: other devices get nothing at all. This computer's own pages are never cut off.
  if (!networkAllowed(req)) return send(res, 403, 'PenEcho is not open to other devices. On the computer running PenEcho, open Settings (gear at the bottom of the Projects sidebar) → General → Other devices → Open, then turn on "On this network".', "text/plain; charset=utf-8");
  // A QR's one-time key: the device is remembered and sent on to the same address without the key.
  if ((req.method === "GET" || req.method === "HEAD") && url.searchParams.has("k") && !url.pathname.startsWith("/api/")) {
    const key = url.searchParams.get("k"), headers = { "Cache-Control":"no-store", "Referrer-Policy":"no-referrer" };
    url.searchParams.delete("k");
    // One leading slash only: "/.//evil.example?k=…" must not become a redirect to another site.
    headers.Location = `/${url.pathname.replace(/^\/+/, "")}${url.search}`;
    if (!isThisComputer(req) && canonicalRequestOrigin(req) && localAccess.useKey(key)) { const { token } = localAccess.remember(); headers["Set-Cookie"] = deviceCookie(req, token); }
    res.writeHead(303, headers);
    return res.end();
  }
  for (const routes of [playgroundRoutes, kernelRoutes, partRoutes, accessRoutes, feedbackRoutes, cloudRoutes, settingsRoutes, agentFolderRoutes, noteRoutes, favoriteRoutes, publicDataRoutes, folderPageRoutes, canvasRoutes, pluginRoutes, widgetAssetRoutes, debugRoutes, suggestRoutes, commandRoutes, pageRoutes]) if (await routes(req, res, url) !== NEXT) return;
});
const canvasAgentRequestTracer = REQUEST_TRACE_ENABLED ? createCanvasAgentRequestTracer({
  requestTraceDirectory:REQUEST_TRACE_DIR,
  logger:log,
  prune:pruneRequestTraces,
}) : null;
app.canvasAgent = attachCanvasAgent({
  server:app.server,
  authorize:browserRequestError,
  prepareConnection:id=>String(id).startsWith("hosted:") ? app.cloudConnector.prepareHostedConnection(id) : null,
  resolveConnection:id=>{const store=connectionStore(),requested=String(id||"default");return findConnection(store,requested)||(requested==="default"?store.connections[0]||null:null)},
  listConnections:()=>{const store=connectionStore();return[...store.connections,...(app.cloudConnector?.hostedConnections() || [])]},
  resolveWebSearch:()=>({ provider:current.DEEPSEEK_SEARCH_API_KEY?current.DEEPSEEK_SEARCH_PROVIDER:current.TAVILY_API_KEY?"tavily":"built-in", deepseekProvider:current.DEEPSEEK_SEARCH_PROVIDER, deepseekApiKey:current.DEEPSEEK_SEARCH_API_KEY||"", tavilyApiKey:current.TAVILY_API_KEY||"", apiKey:current.TAVILY_API_KEY||"" }),
  resolveWidgetCapabilities:resolveCanvasAgentWidgetCapabilities,
  resolveProject:id=>CANVAS_AGENT_PROJECT_STORE.resolve(id, { touch:true }),
  stateDirectory:STATE_DIRECTORY||CLOUD_STATE_DIRECTORY,
  rootDirectory:ROOT,
  modelTimeoutMs:()=>current.MODEL_TIMEOUT_MS,
  canvasAgentTurnLimit:()=>CANVAS_AGENT_TURN_LIMIT,
  logger:log,
  conversationLogger:DEBUG_ARTIFACTS?log:null,
  conversationTrace:canvasAgentRequestTracer,
  onModelUsage:event=>{try{app.cloudConnector?.reportLocalModelUsage({...event,action:"canvas-agent"});}catch{}},
});
app.server.applyCliResolution = applyCliResolution;
const { createMcpService } = require("../../modules/mcp/service.js");
// Agents in one folder share one page whose tabs are the folder's Canvases,
// kept in this computer's Library while signed out and in Cloud while signed in.
app.folderProjects = createFolderProjects({
  directory:SHARED_CANVAS_DIRECTORY,
  library:{
    project:sharedCanvasProject,
    createProject:createSharedCanvasProject,
    removeProject:deleteSharedCanvasProject,
    list:listSharedCanvases,
    canvas:sharedCanvasMetadataOf,
    read:readSharedCanvas,
    // Cloud takes version 2 bundles; Canvases saved before them convert.
    bundle:id=>{const canvas=readSharedCanvas(id);return canvas.bundleVersion===2?canvas:{...v1ToCanvasBundle(canvas),name:canvas.name};},
    size:id=>fs.statSync(canvasSnapshotPath(id)).size,
    save:saveSharedCanvas,
    remove:deleteSharedCanvas,
    revision:sharedCanvasRevision,
  },
  cloud:{
    signedIn:()=>Boolean(app.cloudConnector?.status().accountSession.signedIn),
    accountId:()=>app.cloudConnector?.status().account?.id||null,
    // Plus (or Pro) keeps every project in Cloud.
    paid:()=>Boolean(app.cloudConnector?.status().account?.membership),
    origin:()=>app.cloudConnector?.status().origin||null,
    project:(folder,options)=>app.cloudConnector.folderProject(folder,options),
    tabs:(folder,change)=>app.cloudConnector.folderProjectTabs(folder,change),
    room:async()=>{const {workspace}=await app.cloudConnector.library(new URLSearchParams({limit:"1",previews:"0"}));return Number(workspace?.storageLimitBytes)-Number(workspace?.storageUsedBytes)-Number(workspace?.storageReservedBytes||0);},
    createCanvas:({projectId,name,bundle})=>app.cloudConnector.createAndSaveCloudCanvas({projectId,name,bundle}),
    saveCanvas:({canvasId,baseRevisionId,bundle})=>app.cloudConnector.saveCloudCanvas({canvasId,baseRevisionId,bundle,replace:true}),
  },
  origin:()=>`http://127.0.0.1:${app.server.address()?.port}`,
  listCanvases:()=>app.mcpService.listCanvases(),
});
const { TOOLS:MCP_TOOLS } = require("../../modules/mcp/schema.js");
// Anonymous daily action counts and anonymous agent/model ratings are on by default; Projects Settings can turn either off.
app.usageStats = createUsageStats({
  stateDirectory:STATE_DIRECTORY||CLOUD_STATE_DIRECTORY,
  origin:()=>app.cloudConnector?.status?.().origin||DEFAULT_CLOUD_ORIGIN,
  version:APP_PACKAGE.version,
  tools:new Set([...MCP_TOOLS,...app.folderProjects.tools].map(tool=>tool.name)),
  logger:log,
  // How agents did, from the same Work records as Statistics, summed over this computer's projects.
  // Only Works owned by this install (originId or step-level local provenance) leave for Cloud, and any scan/read error
  // aborts strictly instead of pretending a project is empty so Cloud never deletes valid stored days (PE-817).
  agentRows:(window,options={})=>{
    // Not before the desktop app has looked into the folders (http.js openFolders): the report waits for a later round.
    if(app.projectLines.service.foldersHeld)throw Object.assign(new Error("The projects' folders are not open yet."),{code:"FOLDERS_HELD"});
    return app.projectLines.service.store.projects.filter(project=>!project.myCanvases&&!project.example).flatMap(project=>{
    try {
      return app.projectLines.orchestrator.agentDays(project,{...window,fromAt:options?.fromAt||0,ranOn:app.projectLines.service.originId,requireRanOnFrom:options?.ranOnFrom||"",strict:true});
    } catch (error) {
      const hadHistory = Boolean(
        app.projectLines.service.states?.has(project.id)
        || project.cloud?.sync
        || app.projectLines.orchestrator.records?.(project)?.length
        || Object.keys(app.projectLines.service.updates || {}).some(k => k.startsWith(`${project.id}/`))
        || [...(app.projectLines.service.stepPresets?.keys?.() || [])].some(k => k.startsWith(`${project.id}/`))
        || Object.values(app.projectLines.service.conversations?.records || {}).some(r => r?.projectId === project.id)
      );
      if (error?.code === "FOLDER_MISSING" && !hadHistory) return [];
      throw error;
    }
  });},
  // Busy while any agent is running here: the first report waits for a quiet moment (at most five minutes).
  busy:()=>Boolean(app.projectLines?.service?.runs?.size),
  account:()=>{try{const c=app.cloudConnector?.requireCloudAccount?.();return c?.accountToken?{origin:c.origin,token:c.accountToken}:null;}catch{return null;}},
});
process.once("exit", () => app.usageStats.close());
app.mcpService = createMcpService({
  server:app.server,
  hostTools:app.folderProjects,
  draw:async args=>{await app.projectLines.openFolders();return app.drawRoutes.draw(args);},
  authorizeBrowser:browserRequestError,
  isLocalBrowserAddress:address=>isLoopback(normalizedIp(address))||LOCAL_INTERFACE_ADDRESSES.has(normalizedIp(address)),
  rootDirectory:ROOT,
  stateDirectory:STATE_DIRECTORY||CLOUD_STATE_DIRECTORY,
  // A throwaway server with an ephemeral web port must not take the fixed MCP port from a real one.
  directPreferredPort:process.env.PORT === "0" ? 0 : undefined,
  logger:log,
  requestTraceEnabled:REQUEST_TRACE_ENABLED,
  requestTraceDirectory:MCP_REQUEST_TRACE_DIR,
  requestTraceLimit:REQUEST_TRACE_LIMIT,
  onToolCall:name=>app.usageStats.toolCall(name),
});
app.server.setCliResolutionTask = setCliResolutionTask;
// Cloud Canvases opened here join their live room through this host.
const { CloudLiveBridge } = require("../../modules/canvas/cloud-live-bridge.js");
const cloudLiveBridge = new CloudLiveBridge();
const cloudLiveSockets = new (require("ws").WebSocketServer)({ noServer:true, maxPayload:12 * 1024 * 1024, perMessageDeflate:false });
// Node takes its own 'error' listener off a socket before "upgrade", so a reset on a socket no listener takes would crash the server.
app.server.prependListener("upgrade", (req, socket) => { socket.on("error", () => {}); noteOtherDevice(req); });
app.server.on("upgrade", (req, socket, head) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { return; }
  if (url.pathname !== "/api/cloud/live/socket") return;
  const reject = (status, text) => { socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}`); socket.destroy(); };
  const query = CloudLiveBridge.query(url.search);
  if (!query) return reject(400, "Bad Request");
  if (cloudBrowserRequestError(req, true)) return reject(403, "Forbidden");
  let account = null;
  try { account = app.cloudConnector.requireCloudAccount(); } catch {
    // A link is its own credential: without an account this computer joins by the link alone.
    if (!query.has("share")) return reject(401, "Unauthorized");
  }
  const origin = account?.origin || app.cloudConnector.status().origin || DEFAULT_CLOUD_ORIGIN;
  cloudLiveSockets.handleUpgrade(req, socket, head, ws => cloudLiveBridge.attach(ws, { origin, token:account?.accountToken || null, query }));
});
// Runs after every other "upgrade" listener: a socket none of them takes is answered and closed instead of left open.
const UPGRADE_PATHS = new Set(["/api/cloud/live/socket", "/api/mcp/canvas", "/api/mcp/cloud-canvas", "/api/canvas-agent/socket"]);
app.server.on("upgrade", (req, socket) => {
  let pathname = null;
  try { pathname = new URL(req.url, "http://localhost").pathname; } catch {}
  if (pathname && UPGRADE_PATHS.has(pathname)) return;
  if (socket.destroyed) return;
  try { socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"); } catch {}
  socket.destroySoon?.();
  setTimeout(() => { if (!socket.destroyed) socket.destroy(); }, 1000).unref?.();
});
let shuttingDown = false;
function shutdownOnSignal(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(noteSyncTimer);
  try { app.instanceControl.unregister(); } catch {}
  try { app.drawRoutes.withdraw(); } catch {}
  void stopKernel().catch(() => {});
  let browserClosing = Promise.resolve();
  try { app.browserRoutes.withdraw(); browserClosing = Promise.resolve(app.browserRoutes.close()).catch(() => {}); } catch {}
  try { app.usageStats.close(); } catch {}
  try { app.projectLines.close(); } catch {}
  try { void penechoSource?.close?.(); } catch {}
  try { cloudLiveBridge.close(); } catch {}
  const exitCode = signal === "SIGINT" ? 130 : 143;
  const force = setTimeout(() => process.exit(exitCode), 1500);
  force.unref?.();
  try {
    const serverClosed = new Promise(resolve => app.server.close(resolve));
    app.server.closeIdleConnections?.();
    setTimeout(() => { app.server.closeAllConnections?.(); }, 150).unref?.();
    Promise.all([serverClosed, Promise.race([browserClosing, new Promise(resolve => setTimeout(resolve, 800).unref?.())])]).finally(() => process.exit(exitCode));
  } catch {
    process.exit(exitCode);
  }
}
if (process.env.NODE_ENV !== "test" || process.env.PENECHO_HANDLE_SIGNALS === "1") {
  process.once("SIGINT", () => shutdownOnSignal("SIGINT"));
  process.once("SIGTERM", () => shutdownOnSignal("SIGTERM"));
}
// The desktop app asks the same way on every system (apps/desktop/server-entry.js); Windows has no signal that runs this.
app.server.shutDown = () => shutdownOnSignal("SIGTERM");
process.once("exit", () => { try { app.browserRoutes.withdraw(); void app.browserRoutes.close(); } catch {} });
app.server.on("close",()=>{
  clearInterval(noteSyncTimer);
  app.instanceControl.unregister();
  app.drawRoutes.withdraw();
  app.browserRoutes.withdraw();
  void app.browserRoutes.close();
  void stopKernel().catch(() => {});
  app.usageStats.close(); // Flush counts only; unfinished days are never sent on stop or quit.
  app.projectLines.close();
  void penechoSource?.close?.();
  cloudLiveBridge.close();
  void app.mcpService.close().catch(error=>log({type:"mcp-close-error",errorCode:String(error?.code||"close_failed")}));
  app.cloudConnector?.close();
  void app.canvasAgent.close().catch(error=>log({type:"canvas-agent-close-error",error:String(error?.message||error)}));
});
const startupConfigurationError = current.LOCAL_CLI ? providerConfigurationError() : null;
if (REQUEST_TRACE_ENABLED && requestTraceLimitValid) pruneRequestTraces();
if (startupConfigurationError) {
  console.error(`PenEcho configuration error: ${startupConfigurationError}`);
  log({ type:"server-start-error", provider:current.AI_PROVIDER, error:startupConfigurationError });
  app.server.startError = `PenEcho configuration error: ${startupConfigurationError}`;
  process.exitCode = 1;
} else {
  void CANVAS_AGENT_PROJECT_STORE.cleanupUploads().catch(error=>log({type:"canvas-agent-upload-cleanup-error",errorCode:typeof error?.code==="string"?error.code.slice(0,64):"cleanup_failed"}));
  app.server.listen(PORT, HOST, () => {
    const address = app.server.address(), listeningPort = typeof address === "object" && address ? address.port : PORT;
    try { app.instanceControl.register(listeningPort); } catch(error) { log({type:"instance-register-error",errorCode:String(error?.code||"register_failed")}); }
    // A PenEcho started while this one runs the Lines is told this port, so it can say where to open them.
    app.projectLines.service.runtimeInfo = { port:listeningPort };
    if (app.projectLines.service.releaseRuntime && !app.projectLines.service.runtimeBusy) app.projectLines.orchestrator?.announce?.(listeningPort);
    try { app.mcpService.register(address); } catch(error) { log({type:"mcp-register-error",errorCode:String(error?.code||"register_failed")}); }
    app.drawRoutes.announce(listeningPort).catch(error=>log({type:"draw-announce-error",error:String(error?.message||error).slice(0,240)}));
    app.browserRoutes.announce(listeningPort).catch(error=>log({type:"browser-announce-error",error:String(error?.message||error).slice(0,240)}));
    app.cloudConnector = new CloudConnector({ stateDir:CLOUD_STATE_DIRECTORY, logger:log, defaultOrigin:DEFAULT_CLOUD_ORIGIN });
    app.cloudConnector.start();
    if (app.projectLines.service.releaseRuntime && !app.projectLines.service.runtimeBusy) activatePenechoProxy();
    app.usageStats.start();
    void syncNotes();
    // The first page goes first. Somebody who asks for something under /api/v2 before then starts the kernel at once.
    setTimeout(() => startKernel().catch(error => log({ type:"kernel-start-error", error:String(error?.message || error).slice(0, 500) })), 1000).unref();
    console.log(`PenEcho: http://${HOST}:${listeningPort} (${current.AI_PROVIDER || "invalid provider"})`);
    if (HOST.trim() === "0.0.0.0") {
      const lanUrls = lanHosts().map(ip => `http://${ip}:${listeningPort}`);
      console.log("LAN access (try these addresses from a device on the same network):");
      if (lanUrls.length) for (const url of lanUrls) console.log(`  ${url}`);
      else console.log("  No suitable LAN IPv4 address was detected.");
      console.log(`If LAN access fails, check that inbound TCP port ${listeningPort} is allowed by the host firewall or applicable routing policy.`);
    }
    // A server with no screen gets its code from PENECHO_ACCESS_CODE and says once where to open it and with which code.
    if (localAccess.view().codeFromEnvironment && localAccess.on()) {
      const addresses = localNetworkAddresses();
      console.log(`Other devices: open ${addresses.length ? addresses.join(" or ") : "this server's address"} and enter the code ${localAccess.view().code}.${localAccess.askCode() ? "" : " (Without a code is on: no code is asked.)"}`);
    }
    log({ type:"server-start", host:HOST, port:listeningPort, provider:current.AI_PROVIDER,requestTrace:REQUEST_TRACE_ENABLED?REQUEST_TRACE_LIMIT:0,aiImageFormat:AI_IMAGE_FORMAT,imageEncoder:AI_IMAGE_FORMAT!=="png"&&encoderStatus() });
  });
}

module.exports = app.server;
