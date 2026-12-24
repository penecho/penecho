// What it says while it works.
  function canvasAgentToolIntent(name,args = {}) {
    const compact=value=>{
      const text=String(value||"").replace(/\s+/g," ").trim();
      return text.length>100?`${text.slice(0,100)}…`:text;
    },quoted=value=>{
      const text=compact(value);
      return text?`“${text}”`:"";
    },visualSkillKey={
      "math-2d":"canvasAgentToolVisualMath2D",
      "physics-2d":"canvasAgentToolVisualPhysics2D",
      "math-3d":"canvasAgentToolVisualMath3D",
    }[String(args?.skill||"")],widgetContractKey={
      "general-html":"canvasAgentToolGeneralHtml",
      "professional-diagrams":"canvasAgentToolProfessionalDiagrams",
    }[String(args?.route||"")],projectPluginKey={
      documents:"canvasAgentToolLoadDocumentReader",
      database:"canvasAgentToolLoadDatabaseReader",
    }[String(args?.plugin||"")],canvasTargetKey={
      viewport:"canvasAgentToolTargetViewport",
      canvas:"canvasAgentToolTargetCanvas",
      object:"canvasAgentToolTargetObject",
      selection:"canvasAgentToolTargetSelection",
      region:"canvasAgentToolTargetRegion",
    };
    if(name==="load_visual_skill"&&visualSkillKey)return t(visualSkillKey);
    if(name==="load_widget_contract"&&widgetContractKey)return t(widgetContractKey);
    if(name==="load_project_plugin"&&projectPluginKey)return t(projectPluginKey);
    const key = {
      penecho_list_files:"canvasAgentToolInspect",
      penecho_read_file:"canvasAgentToolRead",
      penecho_get_guidance:"canvasAgentToolRead",
      penecho_present_widget:"canvasAgentToolCreate",
      penecho_draw:"canvasAgentToolCreate",
      penecho_plot:"canvasAgentToolCreate",
      penecho_patch_file:"canvasAgentToolPatchWidget",
      penecho_edit_canvas:"canvasAgentToolEdit",
      penecho_capture_canvas:"canvasAgentToolCapture",
      penecho_capture_widget:"canvasAgentToolCapture",
      penecho_inspect_session:"canvasAgentToolInspect",
      penecho_read_feedback:"canvasAgentToolRead",
      penecho_read_messages:"canvasAgentToolRead",
      penecho_ack_messages:"canvasAgentToolEdit",
      canvas_inspect:"canvasAgentToolInspect",
      canvas_read:"canvasAgentToolRead",
      canvas_capture:"canvasAgentToolCapture",
      canvas_create:"canvasAgentToolCreate",
      canvas_edit:"canvasAgentToolEdit",
      canvas_patch_widget:"canvasAgentToolPatchWidget",
      canvas_set_view:"canvasAgentToolSetView",
      canvas_revert:"canvasAgentToolRevert",
      bash:"canvasAgentToolRunProjectCommand",
      read_document:"canvasAgentToolReadDocument",
      read:"canvasAgentToolReadProjectFile",
      read_binary:"canvasAgentToolReadBinary",
      read_image:"canvasAgentToolReadProjectImage",
      read_database:"canvasAgentToolReadDatabase",
      glob:"canvasAgentToolFindProjectFiles",
      grep:"canvasAgentToolSearchProjectFiles",
      list_directory:"canvasAgentToolListProjectFolder",
      tavily_search:"canvasAgentToolSearch",
      deepseek_search:"canvasAgentToolSearch",
      research_search:"canvasAgentToolSearch",
      github_repository_search:"canvasAgentToolSearch",
      duckduckgo_search:"canvasAgentToolSearch",
      web_read:"canvasAgentToolReadWeb",
      stock_symbol_search:"canvasAgentToolStock",
      stock_market_data:"canvasAgentToolStock",
    }[name] || "canvasAgentToolUse";
    const intent=t(key),search=["tavily_search","deepseek_search","research_search","github_repository_search","duckduckgo_search"].includes(name),fileReader=["read_document","read","read_binary","read_image"].includes(name),target=canvasTargetKey[String(args?.target||args?.scope||"")],patchPath=/^\+\+\+ b\/([^\n\r]+)/m.exec(String(args?.patch||""))?.[1],detail=
      search||name==="stock_symbol_search"?quoted(args?.query):
      name==="stock_market_data"?compact(args?.symbol):
      name==="web_read"?compact(args?.url):
      name==="bash"?quoted(args?.command):
      ["glob","grep"].includes(name)?quoted(args?.pattern):
      fileReader?compact(args?.file_path):
      ["penecho_read_file","penecho_patch_file"].includes(name)?compact(args?.path):
      name==="penecho_get_guidance"?compact(args?.id):
      ["penecho_present_widget","penecho_draw","penecho_plot"].includes(name)?compact(args?.title):
      name==="read_database"?[compact(args?.file_path),quoted(args?.query)].filter(Boolean).join(" · "):
      name==="list_directory"?compact(args?.path||"."):
      ["canvas_create","canvas_edit"].includes(name)?compact(args?.summary):
      name==="canvas_read"&&args?.resource&&args.resource!=="content"?compact(args.resource):
      name==="canvas_patch_widget"?compact(patchPath):
      ["canvas_inspect","canvas_capture","canvas_set_view"].includes(name)&&target?t(target):
      key==="canvasAgentToolUse"?compact(name):"";
    if(!detail)return intent;
    return `${intent} · ${detail}`;
  }
  function canvasAgentToolRow(event) {
    const callId=String(event.callId||""),target={name:String(event.name||""),arguments:event.arguments&&typeof event.arguments==="object"?event.arguments:{},state:"running"};
    canvasAgent.toolRows.set(event.callId,target);
    canvasAgentTell("tool",{ callId, state:"running", label:canvasAgentToolIntent(target.name,target.arguments) });
  }
  function canvasAgentSetRunning(running) {
    canvasAgent.running = running;
    canvasAgentSetStatus(t(running ? "canvasAgentWorking" : "canvasAgentReady"),running ? "running" : "ready");
    if (running) canvasAgentPauseAutomaticAI();
    else canvasAgentResumeAutomaticAI();
  }
  function canvasAgentHandleEvent(event,{ replay=false }={}) {
    if (!event || typeof event !== "object") return;
    if (event.kind === "turn_start") {
      canvasAgent.requestPending = false;
      canvasAgent.lastTurnError = null;
      if(!replay&&typeof mcpBeginAgentTurn==="function")mcpBeginAgentTurn();
      if (!replay && typeof assistRequestStarted === "function") assistRequestStarted(canvasAgent);
      canvasAgentSetRunning(true);
    }
    else if (event.kind === "user_message" && replay && event.text) canvasAgentRow("user",event.text);
    else if (event.kind === "assistant_delta") {
      let target = canvasAgentPendingAssistantRow(event);
      if (!target) target=canvasAgentCreateAssistantRow(event,"",false);
      target.messageText = canvasAgentVisibleAssistantText(target.messageText + (event.text || ""));
      target.historyItem.text=target.messageText;target.historyItem.final=false;
      canvasAgentTell("assistant",{ key:target.historyItem.eventKey, text:target.messageText });
    } else if (event.kind === "assistant_message") {
      let target = canvasAgentPendingAssistantRow(event);
      if (!target && event.text) target=canvasAgentCreateAssistantRow(event,event.text,true);
      else if (target) {
        if(typeof event.text==="string")target.messageText=canvasAgentVisibleAssistantText(event.text);
        target.historyItem.text=target.messageText;target.historyItem.final=true;
      }
      if (target) canvasAgentTell("assistant",{ key:target.historyItem.eventKey, text:target.messageText });
    } else if (event.kind === "tool_call") canvasAgentToolRow(event);
    else if (event.kind === "tool_result") {
      const target = canvasAgent.toolRows.get(event.callId);
      if (target) {
        target.state = event.error ? "error" : "done";
        canvasAgentTell("tool",{ callId:String(event.callId||""), state:target.state, label:canvasAgentToolIntent(target.name,target.arguments) });
      }
    } else if (event.kind === "turn_end") {
      canvasAgent.requestPending = false;
      if(event.reason?.kind==="completed")applyCurrentCanvasGeneratedName(event.canvasTitle);
      canvasAgent.lastTurnError=event.reason?.kind==="error"?canvasAgentNormalizeError(event.reason?.error||event.reason):null;
      canvasAgentSetRunning(false);
      if (!replay && typeof assistRequestFinished === "function") assistRequestFinished(canvasAgent, event.reason?.kind === "completed" ? "completed" : "stopped");
      if (!replay && typeof assistAgentFinishResult === "function") assistAgentFinishResult(event.reason?.kind === "completed");
      if(canvasAgent.lastTurnError){
        canvasAgentErrorRow(canvasAgent.lastTurnError,{eventKey:`turn:${event.turn}`});
        canvasAgentSetStatus(canvasAgentErrorSummary(canvasAgent.lastTurnError),"error");
      }
      canvasAgentSyncState();
      const pendingConnectionChange=canvasAgent.pendingConnectionChange;
      canvasAgent.pendingConnectionChange=null;
      if(pendingConnectionChange)canvasAgentConnectionDidChange(pendingConnectionChange.force,pendingConnectionChange.provider);
      const pendingContextChange=canvasAgent.pendingContextChange;
      canvasAgent.pendingContextChange=null;
      if(pendingContextChange)canvasAgentContextDidChange(pendingContextChange.force);
    }
  }
  async function canvasAgentHandleMessage(message) {
    let envelope;
    try { envelope = JSON.parse(message.data); } catch { return; }
    if (envelope?.version !== CANVAS_AGENT_PROTOCOL_VERSION || !Number.isSafeInteger(envelope.seq) || envelope.seq <= canvasAgent.incomingSeq) return;
    const socket = message.target;
    if (socket && socket !== canvasAgent.socket) return;
    const handshakeId=String(envelope.payload?.handshakeId||"");
    const readyHandshake = envelope.type === "ready" && Boolean(canvasAgent.connectPromise) && Boolean(envelope.canvasSessionId)
      && Boolean(canvasAgent.pendingHandshakeId) && handshakeId===canvasAgent.pendingHandshakeId;
    const currentSessionEnvelope = Boolean(canvasAgent.sessionReady) && Boolean(envelope.canvasSessionId) && envelope.canvasSessionId === canvasAgent.sessionId;
    const pendingHandshakeError = envelope.type === "error" && Boolean(canvasAgent.connectPromise)
      && Boolean(canvasAgent.pendingHandshakeId) && handshakeId===canvasAgent.pendingHandshakeId;
    if (!readyHandshake && !currentSessionEnvelope && !pendingHandshakeError) return;
    canvasAgent.incomingSeq = envelope.seq;
    if (envelope.type === "ready") {
      const selection=canvasAgent.pendingSelection;
      if(selection && (selection.connectionId!==selectedAiConnectionId() || selection.scope!==aiConnectionScope(selection.connectionId.startsWith("hosted:")))) {
        canvasAgent.connectReject?.(Object.assign(Error("PenEcho Agent selection changed."),{code:"SESSION_CHANGED"}));
        return;
      }
      canvasAgent.lastTurnError=null;
      canvasAgent.sessionId = envelope.canvasSessionId;
      canvasAgent.resumeToken = String(envelope.payload?.resumeToken || canvasAgent.resumeToken || "");
      canvasAgent.connectionId = String(envelope.payload?.connectionId || "");
      canvasAgent.sessionEngine = String(envelope.payload?.engine || "");
      canvasAgent.sessionModel = String(envelope.payload?.model || "");
      canvasAgent.sessionChannel = String(envelope.payload?.channel || "");
      canvasAgent.sessionReady = true;
      canvasAgent.pendingHandshakeId = "";
      canvasAgent.pendingProvider = "";
      canvasAgent.sessionSearchConfigured = envelope.payload?.webSearchConfigured === true;
      canvasAgent.sessionSearchEnabled = envelope.payload?.webSearchEnabled === true;
      canvasAgent.pendingConversationHistory=[];
      canvasAgentSetSearchConfigured(canvasAgent.sessionSearchConfigured);
      canvasAgentSetStatus(t(envelope.payload?.resumed ? "canvasAgentResumed" : "canvasAgentReady"),"ready");
      // A session taken up again with nothing remembered here: the server says what was in it.
      if (envelope.payload?.resumed&&!canvasAgent.currentConversation?.items?.length) {
        canvasAgent.currentConversation.items=[];
        canvasAgent.assistantRows.clear();
        canvasAgent.toolRows.clear();
        for (const event of envelope.payload?.backlog || []) canvasAgentHandleEvent(event,{replay:true});
      }
      canvasAgent.connectResolve?.();
      canvasAgent.connectResolve = canvasAgent.connectReject = null;
      canvasAgentSyncState();
    }
    if (envelope.type === "session_event") canvasAgentHandleEvent(envelope.payload);
    else if (envelope.type === "agent_status") {
      const status=String(envelope.payload?.status||"");
      canvasAgent.requestPending = false;
      canvasAgentSetRunning(status !== "idle");
      if(status === "idle"&&canvasAgent.lastTurnError)canvasAgentSetStatus(canvasAgentErrorSummary(canvasAgent.lastTurnError),"error");
    }
    else if (envelope.type === "tool_request") await canvasAgentExecuteTool(envelope.payload);
    else if (envelope.type === "error") {
      const error=canvasAgentNormalizeError(envelope.payload);
      if(pendingHandshakeError && error.code === "CONNECTION_STALE" && canvasAgent.recoverStaleHandshake){
        canvasAgent.connectReject?.(Object.assign(Error(error.message),{code:error.code}));
        canvasAgent.connectResolve=canvasAgent.connectReject=null;
        return;
      }
      canvasAgent.requestPending = false;
      if (!canvasAgent.running && typeof assistRequestFinished === "function") assistRequestFinished(canvasAgent, "failed");
      canvasAgent.lastTurnError=error;
      canvasAgentResumeAutomaticAI();
      canvasAgentErrorRow(error,{eventKey:`envelope:${envelope.seq}`});
      canvasAgentSetStatus(canvasAgentErrorSummary(error),"error");
      if(pendingHandshakeError){
        canvasAgent.sessionReady=Boolean(canvasAgent.sessionId);
        canvasAgent.connectReject?.(Object.assign(Error(envelope.payload?.message || "PenEcho Agent failed"),{code:error.code}));
        canvasAgent.connectResolve=canvasAgent.connectReject=null;
      }else if (envelope.payload?.fatal) canvasAgent.connectReject?.(Object.assign(Error(envelope.payload?.message || "PenEcho Agent failed"),{code:error.code}));
    }
  }
  function canvasAgentSocketUrl(connectionId = selectedAiConnectionId()) {
    const path=canvasAgentUsesCloudHost(connectionId)
      ? `/api/v1/hosted/canvases/${canvasAgentCloudCanvasId()}/agent${canvasAgentCloudSavedCanvasId() ? "" : "?draft=1"}`
      : window.PENECHO_CONFIG?.runtime === "cloud" ? "/api/v1/remote-canvas/canvas-agent" : "/api/canvas-agent/socket";
    return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
  }
