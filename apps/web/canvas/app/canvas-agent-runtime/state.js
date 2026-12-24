// The agent that works on the Canvas: its state and words.
// DeepSeek Harness bridge. The browser remains authoritative for Canvas state.
  // The Agent has no panel. This is its engine: the session with the server, the tools the model calls on the
  // Canvas, and canvasAgentSubmitMessage, which a lasso, a suggestion and Widget Refine use (assist-agent.js).
  // What it is doing is said in "penecho:agent-activity" events (canvasAgentTell).
  //
  // The toolbar group that holds the MCP and Playground buttons keeps its old name. It moves between the toolbar
  // and the Canvas frame as the window narrows (canvasAgentSyncToolbarLayout).
  const canvasAgentControl = document.querySelector("#canvasAgentControl"),
    canvasAgentToolbar = document.querySelector(".toolbar"),
    canvasAgentToolbarHome = document.querySelector("#canvasAgentToolbarHome"),
    canvasAgentFrame = view.closest(".canvas-frame");
  const CANVAS_AGENT_PROTOCOL_VERSION = 1,
    CANVAS_AGENT_CLIENT_KEY = "penecho-canvas-agent-client-v1",
    // Where the panel kept its chats in this browser. They stay there. See canvasAgentReadHistoryStore.
    CANVAS_AGENT_HISTORY_KEY = "penecho-canvas-agent-history-v1",
    CANVAS_AGENT_HISTORY_ITEM_LIMIT = 120,
    CANVAS_AGENT_HISTORY_TEXT_LIMIT = 20000,
    CANVAS_AGENT_CONTINUATION_TEXT_LIMIT = 80000,
    CANVAS_AGENT_ERROR_MESSAGE_LIMIT = 8000,
    CANVAS_AGENT_COMFORT_BODY_PX = 15,
    CANVAS_AGENT_PREFERRED_BODY_MIN_PX = 11,
    CANVAS_AGENT_COMPACT_TEXT_MIN_PX = 8,
    CANVAS_AGENT_AUTO_AI_STATUS_KEYS = new Set(["canvasAgentExternalAIPaused"]),
    CANVAS_AGENT_LAYOUT_CAPTURE_POLICY = Object.freeze({id:"canvas-layout-v1",maxLongEdge:1024,maxPixels:520000,quality:.72,maxBytes:700*1024}),
    CANVAS_AGENT_DETAIL_CAPTURE_POLICY = Object.freeze({id:"canvas-detail-v1",maxLongEdge:1440,maxPixels:1800000,quality:.88,maxBytes:1200*1024});
  const canvasAgent = {
    socket:null,
    socketCloudCanvasId:"",
    connectPromise:null,
    connectResolve:null,
    connectReject:null,
    sessionId:"",
    resumeToken:"",
    connectionId:"",
    sessionEngine:"",
    sessionModel:"",
    sessionChannel:"",
    sessionReady:false,
    pendingHandshakeId:"",
    pendingProvider:"",
    pendingConnectionChange:null,
    pendingContextChange:null,
    clientId:sessionStorage.getItem(CANVAS_AGENT_CLIENT_KEY) || canvasClientId(),
    outgoingSeq:0,
    incomingSeq:0,
    running:false,
    statusText:"",
    statusKind:"",
    requestPending:false,
    lastTurnError:null,
    automaticAIStatusRestore:null,
    assistantRows:new Map(),
    toolRows:new Map(),
    toolResultCache:new Map(),
    toolControllers:new Map(),
    activeToolExecution:null,
    activeSubmitExecution:null,
    sessionGeneration:0,
    // Web search has no switch of its own: it is on whenever it is set up in Settings.
    searchConfigured:Boolean(window.PENECHO_CONFIG?.canvasAgentSearchConfigured),
    searchEnabled:Boolean(window.PENECHO_CONFIG?.canvasAgentSearchConfigured),
    sessionSearchConfigured:false,
    sessionSearchEnabled:false,
    currentConversation:null,
    pendingConversationHistory:[],
    viewRevision:0,
    viewSignature:"",
    latestChange:null,
  };
  sessionStorage.setItem(CANVAS_AGENT_CLIENT_KEY,canvasAgent.clientId);

  function canvasAgentExecutionAvailable() {
    const runtime = window.PENECHO_CONFIG?.runtime;
    return runtime !== "viewer" && (window.PENECHO_CONFIG?.canvasAgent !== false || window.PENECHO_CONFIG?.hostedCanvasAgent === true && canvasAgentUsesCloudHost());
  }
  function canvasAgentCloudSavedCanvasId() {
    const id=String(state.currentSnapshotId||"");
    return window.PENECHO_CONFIG?.runtime === "cloud" && state.currentSnapshotLocation === "cloud"
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : "";
  }
  function canvasAgentCloudCanvasId() {
    if (window.PENECHO_CONFIG?.runtime !== "cloud") return "";
    const saved = canvasAgentCloudSavedCanvasId();
    if (saved) return saved;
    const document = canvasDocumentsCurrent();
    return document.cloudDraftExecutionId ||= crypto.randomUUID();
  }
  function canvasAgentCloudExecutionScope() {
    return { canvasId:canvasAgentCloudCanvasId(), draft:!canvasAgentCloudSavedCanvasId() };
  }
  function canvasAgentReconcileCloudCanvas() {
    if (!canvasAgent.socketCloudCanvasId || canvasAgent.socketCloudCanvasId === canvasAgentCloudCanvasId()) return;
    const socket=canvasAgent.socket;
    // Detach before close: late frames and close handlers belong to the old Canvas.
    canvasAgent.socket=null;
    canvasAgent.socketCloudCanvasId="";
    canvasAgentInvalidateSubmitExecution(Object.assign(Error("PenEcho Agent Canvas changed."),{code:"SESSION_CHANGED"}));
    canvasAgentDropSessionIdentity();
    canvasAgent.requestPending=false;
    canvasAgentSetRunning(false);
    if (typeof assistRequestFinished === "function") assistRequestFinished(canvasAgent, "superseded");
    try { socket?.close(1000,"PenEcho Agent Canvas changed"); } catch {}
  }
  function canvasAgentUsesCloudHost(connectionId = null) {
    return window.PENECHO_CONFIG?.runtime === "cloud" && window.PENECHO_CONFIG?.hostedCanvasAgent === true
      && /^hosted:[0-9a-f-]{36}$/i.test(connectionId ?? selectedAiConnectionId());
  }
  function canvasAgentSuppressesAutomaticAI() {
    return typeof canvasDocumentsExternal==="function"&&canvasDocumentsExternal();
  }
  function canvasAgentAutomaticAIStatusKey() {
    if (!state.auto) return null;
    return typeof canvasDocumentsExternal==="function"&&canvasDocumentsExternal() ? "canvasAgentExternalAIPaused" : null;
  }
  function canvasAgentSyncAutomaticAIStatus() {
    const nextKey = canvasAgentAutomaticAIStatusKey();
    const notice = document.querySelector("#canvasAutoPausedNotice");
    notice.hidden = !nextKey;
    document.body.classList.toggle("canvas-auto-paused", Boolean(nextKey));
    notice.querySelector("span").textContent = nextKey ? t(nextKey) : "";
    if (nextKey) {
      if (!canvasAgent.automaticAIStatusRestore) canvasAgent.automaticAIStatusRestore = { key:state.statusKey, text:status.textContent };
      if (state.statusKey !== nextKey) setStatusKey(nextKey);
      return;
    }
    const previous = canvasAgent.automaticAIStatusRestore;
    canvasAgent.automaticAIStatusRestore = null;
    if (!previous || !CANVAS_AGENT_AUTO_AI_STATUS_KEYS.has(state.statusKey)) return;
    if (previous.key) setStatusKey(previous.key);
    else setStatus(previous.text || t("ready"));
  }
  function canvasAgentPauseAutomaticAI() {
    clearTimeout(state.timer);
    state.timer = 0;
    canvasAgentSyncAutomaticAIStatus();
  }
  function canvasAgentResumeAutomaticAI() {
    if (!canvasAgentSuppressesAutomaticAI() && !state.timer) schedule();
    canvasAgentSyncAutomaticAIStatus();
  }
  function canvasAgentBeginRequest(options = null) {
    canvasAgent.requestPending = true;
    if (typeof assistRequestStarted === "function") assistRequestStarted(canvasAgent, { hideSuggestions:Boolean(options?.fromSuggestBar) });
    canvasAgentPauseAutomaticAI();
    canvasAgentSyncAutomaticAIStatus();
  }
  function canvasAgentRequestDidNotSend() {
    canvasAgent.requestPending = false;
    if (!canvasAgent.running && typeof assistRequestFinished === "function") assistRequestFinished(canvasAgent, "failed");
    canvasAgentResumeAutomaticAI();
  }
  function canvasAgentSendRequest(type,payload) {
    if (!canvasAgent.requestPending) canvasAgentBeginRequest();
    try { canvasAgentSendEnvelope(type,payload); }
    catch (error) {
      canvasAgentRequestDidNotSend();
      throw error;
    }
  }
  function canvasAgentSetSearchConfigured(configured) {
    canvasAgent.searchConfigured = canvasAgent.searchEnabled = Boolean(configured);
  }
  function canvasAgentSearchConfigurationDidChange(configured,requiresNewSession=false) {
    const previousConfigured=canvasAgent.searchConfigured,previousEnabled=canvasAgent.searchEnabled;
    canvasAgentSetSearchConfigured(configured);
    if (requiresNewSession||previousConfigured!==canvasAgent.searchConfigured||previousEnabled!==canvasAgent.searchEnabled) {
      canvasAgent.sessionSearchConfigured = false;
      canvasAgentContextDidChange(true);
    }
  }
  function canvasAgentUnavailableMessage() {
    return t("canvasAgentNoConnections");
  }
  function canvasAgentSetStatus(text, kind = "") {
    const unavailable = !canvasAgentExecutionAvailable(), message = unavailable ? canvasAgentUnavailableMessage() : text;
    canvasAgent.statusText = message === t("canvasAgentConnectionStale") ? t("canvasAgentChooseConnection") : message;
    canvasAgent.statusKind = unavailable ? "unavailable" : kind;
    canvasAgentTell("state");
  }
  // What the Agent is doing, said aloud for whoever shows it: the card a lasso or a suggestion puts on the Canvas
  // (assist-agent.js) and the activity layer that words it. Types: "state" (status, text, running), "user",
  // "assistant" (key, text), "tool" (callId, state, label), "stop".
  // Things said in one go are heard together, once the engine has finished what it was doing: whether a turn is
  // running is heard once, as it then stands, and before the steps of that turn. So a turn that ends in an error is
  // heard as an error, not as "ready" and then an error.
  const canvasAgentSaid = { state:false, rest:[], queued:false };
  function canvasAgentTell(type, detail = {}) {
    if (type === "state") canvasAgentSaid.state = true;
    else canvasAgentSaid.rest.push({ type, ...detail });
    if (canvasAgentSaid.queued) return;
    canvasAgentSaid.queued = true;
    queueMicrotask(() => {
      const rest = canvasAgentSaid.rest.splice(0), state = canvasAgentSaid.state;
      canvasAgentSaid.queued = canvasAgentSaid.state = false;
      const say = said => window.dispatchEvent(new CustomEvent("penecho:agent-activity", { detail:said }));
      if (state) say({ type:"state", status:canvasAgent.statusKind, text:canvasAgent.statusText, running:canvasAgent.running });
      for (const said of rest) say(said);
    });
  }
  // Stop the turn that is running. The server answers with the turn's end.
  function canvasAgentStopTurn() {
    canvasAgentTell("stop");
    try { canvasAgentSendEnvelope("cancel",{}); } catch {}
  }



  // The status is kept as words, so it is said again in the new language.
  function updateCanvasAgentLanguage() {
    const statusKey = { ready:"canvasAgentReady", connecting:"canvasAgentConnecting", running:"canvasAgentWorking", offline:"canvasAgentDisconnected" }[canvasAgent.statusKind];
    if (!canvasAgentExecutionAvailable()) canvasAgentSetStatus(t("canvasAgentNoConnections"),"unavailable");
    else if (statusKey) canvasAgentSetStatus(t(statusKey),canvasAgent.statusKind);
    else if (canvasAgent.statusKind==="error"&&canvasAgent.lastTurnError) canvasAgentSetStatus(canvasAgentErrorSummary(canvasAgent.lastTurnError),"error");
  }
  function canvasAgentHistoryText(value, limit = CANVAS_AGENT_HISTORY_TEXT_LIMIT) {
    return String(value || "").slice(0,limit);
  }
  function canvasAgentNormalizeError(value) {
    const source=value&&typeof value==="object"?value:{message:value}, nested=source.error&&typeof source.error==="object"?source.error:null,
      code=canvasAgentHistoryText(source.code||source.name||nested?.code||nested?.name||"",128).replace(/[\0-\x1f\x7f]/g,"").trim(),
      fallback=typeof value==="string"?value:"",
      message=canvasAgentHistoryText(source.message||nested?.message||fallback||"PenEcho Agent failed.",CANVAS_AGENT_ERROR_MESSAGE_LIMIT).trim()||"PenEcho Agent failed.";
    return {code,message};
  }
  function canvasAgentErrorKind(value) {
    const error=canvasAgentNormalizeError(value),code=error.code.toUpperCase(),message=error.message.toLowerCase();
    if(/INSUFFICIENT_CREDITS/.test(code)||/available credits do not cover|insufficient[_\s-]+credits/.test(message))return "credits";
    if(/CONCURRENC|CAPACITY|SERVER_BUSY/.test(code)||/concurrenc|too many simultaneous|server is busy|service is busy/.test(message))return "busy";
    if(/TIMEOUT|ETIMEDOUT/.test(code)||/timed? out|timeout/.test(message))return "timeout";
    if(/RATE_LIMIT|TOO_MANY_REQUESTS|RESOURCE_EXHAUSTED|QUOTA/.test(code)||code==="429"||/rate limit|too many requests|quota exceeded|\b(?:http )?429\b/.test(message))return "rate_limit";
    if(/CONTEXT_LENGTH|REQUEST_TOO_LARGE|PAYLOAD_TOO_LARGE|TOKEN_LIMIT/.test(code)||/context (?:length|window)|too many tokens|request (?:is )?too large|message is too large|more attachment data than penecho can safely process|maximum token/.test(message))return "request_too_large";
    if(/UNAUTHENTICATED|UNAUTHORIZED|AUTHENTICATION_FAILED|INVALID_API_KEY|API_KEY_INVALID|LOGIN_REQUIRED/.test(code)||code==="401"||/\bunauthorized\b|\bunauthenticated\b|authentication failed|invalid api key|please (?:log|sign) in|not logged in|\b(?:http )?401\b/.test(message))return "authentication";
    if(/MODEL_NOT_FOUND|MODEL_UNAVAILABLE|UNKNOWN_MODEL/.test(code)||/model .*?(?:not found|unavailable|does not exist|not supported)/.test(message))return "model_unavailable";
    if(code==="400"||/\bhttp 400\b/.test(message))return "request_rejected";
    if(/ECONN|ENOTFOUND|EAI_AGAIN|NETWORK|SOCKET|CONNECTION/.test(code)||/network error|fetch failed|connection (?:failed|closed|reset|refused)|socket hang up|could not connect/.test(message))return "connection";
    return "generic";
  }
  function canvasAgentErrorSummary(value) {
    if (canvasAgentNormalizeError(value).code === "CONNECTION_STALE") return t("canvasAgentConnectionStale");
    return t({
      busy:"canvasAgentErrorBusy",
      credits:"canvasAgentErrorCredits",
      timeout:"canvasAgentErrorTimeout",
      rate_limit:"canvasAgentErrorRateLimit",
      request_too_large:"canvasAgentErrorRequestTooLarge",
      authentication:"canvasAgentErrorAuthentication",
      model_unavailable:"canvasAgentErrorModelUnavailable",
      request_rejected:"canvasAgentErrorRequestRejected",
      connection:"canvasAgentErrorConnection",
      generic:"canvasAgentErrorGeneric",
    }[canvasAgentErrorKind(value)]);
  }
  function canvasAgentMessageText(value) {
    const text=String(value||"");
    if(text.length<=CANVAS_AGENT_HISTORY_TEXT_LIMIT)return text;
    let end=CANVAS_AGENT_HISTORY_TEXT_LIMIT-1;
    if(/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
    return `${text.slice(0,end)}…`;
  }
  function canvasAgentVisibleAssistantText(value) {
    const text=String(value||""),opening=/<p(?:h)?enecho_canvas_title>/.exec(text);
    if(!opening)return canvasAgentMessageText(text);
    const start=opening.index,titleStart=start+opening[0].length,closing=/<\/p(?:h)?enecho_canvas_title>/.exec(text.slice(titleStart));
    if(!closing)return canvasAgentMessageText(text);
    const end=titleStart+closing.index,before=text.slice(0,start),after=text.slice(end+closing[0].length),left=before.match(/(?:\r?\n[ \t]*)+$/)?.[0]||"",right=after.match(/^(?:[ \t]*\r?\n)+/)?.[0]||"",lineBreak=left.includes("\r\n")||right.includes("\r\n")?"\r\n":"\n",breaks=Math.min(2,Math.max((left.match(/\n/g)||[]).length,(right.match(/\n/g)||[]).length));
    return canvasAgentMessageText(!before.trim()?after.slice(right.length):!after.trim()?before.slice(0,before.length-left.length):left&&right?`${before.slice(0,before.length-left.length)}${lineBreak.repeat(breaks)}${after.slice(right.length)}`:`${before}${after}`);
  }
  // The chats the old Agent panel saved in this browser are left exactly where they are. Nothing shows them now and
  // nothing here writes that store. It is read for one thing only: a Canvas that once had a conversation is not
  // taken for a blank page, even when nothing is drawn on it (canvas-documents.js).
  function canvasAgentReadHistoryStore() {
    try {
      const stored=JSON.parse(localStorage.getItem(CANVAS_AGENT_HISTORY_KEY)||"null");
      return stored?.version===1&&stored.canvases&&typeof stored.canvases==="object"&&!Array.isArray(stored.canvases)?stored.canvases:{};
    } catch { return {}; }
  }
  // The saved conversations in a list that have something in them.
  function canvasAgentStoredConversations(value) {
    return (Array.isArray(value)?value:[]).filter(chat=>chat&&typeof chat==="object"&&String(chat.id||"")&&Number.isFinite(Number(chat.createdAt))&&Number.isFinite(Number(chat.updatedAt))
      &&(Array.isArray(chat.items)?chat.items:[]).some(item=>item&&typeof item==="object"&&(item.type==="message"&&["user","assistant"].includes(item.role)||item.type==="error"||item.type==="tool")));
  }
  function canvasAgentStoredHistoryGroups() {
    return Object.entries(canvasAgentReadHistoryStore()).filter(([,value])=>canvasAgentStoredConversations(value).length).map(([canvasKey])=>({canvasKey}));
  }
  function canvasAgentHistoryForCanvas(canvasKey = state.canvasAgentCanvasKey) {
    return canvasAgentStoredConversations(canvasAgentReadHistoryStore()[String(canvasKey||"")]);
  }
  function canvasAgentShouldRequestCanvasTitle() {
    return currentCanvasNeedsAgentName();
  }
  function canvasAgentNewConversationRecord() {
    const now=Date.now();
    return {id:canvasClientId(),createdAt:now,updatedAt:now,title:"",items:[]};
  }
  function canvasAgentConversationHistory(conversation) {
    const messages=(conversation?.items||[]).filter(item=>item?.type==="message"&&["user","assistant"].includes(item.role)&&item.final!==false&&String(item.text||"").trim()).slice(-CANVAS_AGENT_HISTORY_ITEM_LIMIT),retained=[];
    let remaining=CANVAS_AGENT_CONTINUATION_TEXT_LIMIT;
    for(let index=messages.length-1;index>=0&&remaining>0;index--){
      const item=messages[index],text=String(item.text||"").slice(-remaining);
      if(!text)continue;
      retained.unshift({role:item.role,text});
      remaining-=text.length;
    }
    return retained;
  }
  function canvasAgentContinuationHistory() {
    return canvasAgent.pendingConversationHistory.length
      ? canvasAgent.pendingConversationHistory.slice()
      : canvasAgentConversationHistory(canvasAgent.currentConversation);
  }
  // A new, empty conversation in the page. It lives in memory only.
  function canvasAgentBeginLocalConversation({submitExecution=null}={}) {
    if (submitExecution) canvasAgentAssertSubmitExecution(submitExecution);
    else canvasAgentInvalidateSubmitExecution();
    canvasAgentBeginSessionTransition();
    canvasAgent.currentConversation=canvasAgentNewConversationRecord();
    canvasAgent.pendingConversationHistory=[];
    canvasAgent.lastTurnError=null;
    canvasAgentClearTurnRecords();
  }
  function canvasAgentDropSessionIdentity() {
    canvasAgent.sessionId="";
    canvasAgent.resumeToken="";
    canvasAgent.connectionId="";
    canvasAgent.sessionEngine="";
    canvasAgent.sessionModel="";
    canvasAgent.sessionChannel="";
    canvasAgentBeginSessionTransition();
  }
  function canvasAgentReportAsyncError(error) {
    // Loading a saved Canvas supersedes the initial connection handshake.
    // Its rejected promise must not overwrite the replacement session status.
    if(error?.code==="SESSION_CHANGED") {
      if(!canvasAgent.connectPromise&&!canvasAgent.running)canvasAgentSetStatus(t(canvasAgent.sessionReady?"canvasAgentReady":"canvasAgentReadyConnect"),"ready");
      return;
    }
    canvasAgentSetStatus(String(error?.message||error),"error");
  }
