// Connecting to it.
  function canvasAgentWaitForReady(start,{handshakeId,provider}={}) {
    if (canvasAgent.connectPromise) return canvasAgent.connectPromise;
    const expectedHandshakeId=String(handshakeId||"");
    if (!expectedHandshakeId) return Promise.reject(Error("PenEcho Agent handshake is missing."));
    const connectionId=selectedAiConnectionId(), scope=aiConnectionScope(connectionId.startsWith("hosted:"));
    const generation=canvasAgent.sessionGeneration, conversationId=canvasAgent.currentConversation?.id;
    let wrapped;
    const pending=Promise.resolve().then(async()=>{
      for(let attempt=0;attempt<2;attempt++){
        await validateAiConnectionSelection(connectionId,scope);
        if (canvasAgent.connectPromise !== wrapped || canvasAgent.sessionGeneration !== generation || canvasAgent.currentConversation?.id !== conversationId) throw Object.assign(Error("PenEcho Agent session changed."),{code:"SESSION_CHANGED"});
        canvasAgent.pendingSelection = { connectionId, scope };
        canvasAgent.pendingHandshakeId=expectedHandshakeId;
        canvasAgent.pendingProvider=String(provider||"");
        canvasAgent.recoverStaleHandshake=attempt===0;
        try {
          await new Promise((resolve,reject)=>{
            canvasAgent.connectResolve=resolve;
            canvasAgent.connectReject=reject;
            try { start(); } catch(error) { reject(error); }
          });
          return;
        } catch(error) {
          // Only a correlated handshake rejection can enter this path. No user
          // turn or provider output is ever replayed by connection recovery.
          if(error?.code!=="CONNECTION_STALE"||attempt!==0)throw error;
        }
      }
    });
    wrapped=pending.finally(()=>{
      if(canvasAgent.connectPromise===wrapped){
        canvasAgent.connectPromise=null;
        canvasAgent.connectResolve=canvasAgent.connectReject=null;
        canvasAgent.recoverStaleHandshake=false;
        canvasAgent.pendingSelection=null;
        if(canvasAgent.pendingHandshakeId===expectedHandshakeId){canvasAgent.pendingHandshakeId="";canvasAgent.pendingProvider="";}
      }
    });
    canvasAgent.connectPromise=wrapped;
    return wrapped;
  }
  // What the engine remembers of the turns so far, forgotten.
  function canvasAgentClearTurnRecords() {
    canvasAgent.assistantRows.clear();
    canvasAgent.toolRows.clear();
    canvasAgent.toolResultCache.clear();
    canvasAgent.latestChange = null;
  }
  async function canvasAgentCurrentWidgetCapabilities() {
    return {version:1,professionalEnabled:false,privatePluginIds:[]};
  }
  async function canvasAgentStartNewConversation(connectionId = selectedAiConnectionId(), {resetProjection=true,submitExecution=null}={}) {
    canvasAgentReconcileCloudCanvas();
    connectionId=String(connectionId||"");
    if (resetProjection) canvasAgentBeginLocalConversation({submitExecution});
    else if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    if (canvasAgent.connectPromise) {
      await canvasAgent.connectPromise;
      return canvasAgentStartNewConversation(connectionId,{resetProjection:false,submitExecution});
    }
    if (canvasAgent.socket?.readyState !== WebSocket.OPEN) return canvasAgentConnect({submitExecution});
    canvasAgent.currentConversation.items=[];
    canvasAgentClearTurnRecords();
    canvasAgent.running = false;
    canvasAgentSetStatus(t("canvasAgentConnecting"),"connecting");
    const widgetCapabilities=await canvasAgentCurrentWidgetCapabilities();
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    if(selectedAiConnectionId()!==connectionId)return canvasAgentStartNewConversation(selectedAiConnectionId(),{resetProjection:false,submitExecution});
    canvasAgentBeginSessionTransition();
    const handshakeId=canvasClientId(),provider=canvasAgentConnectionProvider(connectionId);
    const conversationHistory=canvasAgentContinuationHistory();
    await canvasAgentWaitForReady(()=>canvasAgentSendEnvelope("new_conversation",{handshakeId,connectionId,conversationId:canvasAgent.currentConversation?.id||"",webSearchEnabled:canvasAgent.searchEnabled,widgetCapabilities,projectId:"",accessMode:"controlled",...(conversationHistory.length?{conversationHistory}:{})}),{handshakeId,provider});
    if(selectedAiConnectionId()!==connectionId)return canvasAgentStartNewConversation(selectedAiConnectionId(),{resetProjection:false,submitExecution});
  }
  async function canvasAgentChangeConnection(connectionId = selectedAiConnectionId(), {submitExecution=null}={}) {
    connectionId=String(connectionId||"");
    if(canvasAgent.connectPromise){
      await canvasAgent.connectPromise;
      return canvasAgentChangeConnection(connectionId,{submitExecution});
    }
    if(canvasAgent.socket?.readyState!==WebSocket.OPEN||!canvasAgent.sessionId||!canvasAgent.sessionReady)return canvasAgentConnect({submitExecution});
    if(canvasAgentUsesCloudHost(connectionId)!==canvasAgentUsesCloudHost(canvasAgent.connectionId))return canvasAgentConnect({submitExecution});
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    else canvasAgentInvalidateSubmitExecution();
    const widgetCapabilities=await canvasAgentCurrentWidgetCapabilities();
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    if(selectedAiConnectionId()!==connectionId)return canvasAgentChangeConnection(selectedAiConnectionId(),{submitExecution});
    canvasAgentSetStatus(t("canvasAgentConnecting"),"connecting");
    canvasAgentBeginSessionTransition();
    const handshakeId=canvasClientId(),provider=canvasAgentConnectionProvider(connectionId);
    await canvasAgentWaitForReady(()=>canvasAgentSendEnvelope("change_connection",{handshakeId,connectionId,conversationId:canvasAgent.currentConversation?.id||"",webSearchEnabled:canvasAgent.searchEnabled,widgetCapabilities,projectId:"",accessMode:"controlled"}),{handshakeId,provider});
    if(selectedAiConnectionId()!==connectionId)return canvasAgentChangeConnection(selectedAiConnectionId(),{submitExecution});
  }
  function canvasAgentSessionContextMatches() {
    return canvasAgent.sessionSearchEnabled===canvasAgent.searchEnabled;
  }
  async function canvasAgentChangeContext({submitExecution=null,force=false}={}) {
    if((canvasAgent.running||canvasAgent.requestPending)&&!submitExecution){canvasAgent.pendingContextChange={force:Boolean(force)};return;}
    if(canvasAgent.connectPromise)await canvasAgent.connectPromise;
    if(canvasAgent.socket?.readyState!==WebSocket.OPEN||!canvasAgent.sessionId||!canvasAgent.sessionReady)return canvasAgentConnect({submitExecution});
    if(!force&&canvasAgentSessionContextMatches())return;
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    else canvasAgentInvalidateSubmitExecution();
    const connectionId=selectedAiConnectionId(),widgetCapabilities=await canvasAgentCurrentWidgetCapabilities();
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    if(selectedAiConnectionId()!==connectionId)return canvasAgentChangeContext({submitExecution,force});
    canvasAgentSetStatus(t("canvasAgentConnecting"),"connecting");
    canvasAgentBeginSessionTransition();
    const handshakeId=canvasClientId(),provider=canvasAgentConnectionProvider(connectionId);
    await canvasAgentWaitForReady(()=>canvasAgentSendEnvelope("change_context",{
      handshakeId,connectionId,conversationId:canvasAgent.currentConversation?.id||"",webSearchEnabled:canvasAgent.searchEnabled,
      widgetCapabilities,projectId:"",accessMode:"controlled",
    }),{handshakeId,provider});
    if(selectedAiConnectionId()!==connectionId||!canvasAgentSessionContextMatches())return canvasAgentChangeContext({submitExecution});
    canvasAgent.pendingContextChange=null;
  }
  async function canvasAgentConnect(options) {
    canvasAgentReconcileCloudCanvas();
    const cloudCanvasId=canvasAgentCloudCanvasId();
    const assertCloudCanvas=()=>{if(cloudCanvasId!==canvasAgentCloudCanvasId())throw Object.assign(Error("PenEcho Agent Canvas changed."),{code:"SESSION_CHANGED"});};
    if (!canvasAgentExecutionAvailable()) throw Object.assign(Error(t("canvasAgentNoConnections")),{code:"CANVAS_AGENT_NO_CONNECTION"});
    const {submitExecution=null}=options||{};
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    const connectionId = selectedAiConnectionId();
    if (canvasAgent.socket && canvasAgentUsesCloudHost(connectionId)!==canvasAgentUsesCloudHost(canvasAgent.connectionId)) {
      const previousSocket=canvasAgent.socket;
      canvasAgent.socket=null;
      canvasAgent.sessionId="";
      canvasAgent.resumeToken="";
      canvasAgent.sessionReady=false;
      // Keep the same conversation; the next hello carries its bounded history.
      try { previousSocket.close(1000,"PenEcho Agent execution host changed"); } catch {}
    }
    // An existing handshake owns the transition. An open transport with a
    // saved session ID is not sufficient evidence that its session is ready.
    if (canvasAgent.connectPromise) {
      await canvasAgent.connectPromise;
      return canvasAgentConnect({submitExecution});
    }
    if (canvasAgent.socket?.readyState === WebSocket.OPEN && canvasAgent.sessionId && canvasAgent.sessionReady) {
      if (canvasAgent.sessionReady&&canvasAgent.connectionId === connectionId&&canvasAgentSessionContextMatches()) return;
      if(canvasAgent.sessionReady&&canvasAgent.connectionId!==connectionId){
        await canvasAgentChangeConnection(connectionId,{submitExecution});
        return canvasAgentConnect({submitExecution});
      }
      await canvasAgentChangeContext({submitExecution});
      // Context changes during a turn are deliberately deferred until turn_end.
      // Retrying here would only enqueue resolved promises, starving input,
      // paint and the very socket event that can make progress.
      if (!submitExecution && (canvasAgent.running || canvasAgent.requestPending)) return;
      return canvasAgentConnect({submitExecution});
    }
    canvasAgentSetStatus(t("canvasAgentConnecting"),"connecting");
    const widgetCapabilities=await canvasAgentCurrentWidgetCapabilities();
    assertCloudCanvas();
    if (!canvasAgentExecutionAvailable()) throw Object.assign(Error(t("canvasAgentNoConnections")),{code:"CANVAS_AGENT_NO_CONNECTION"});
    if(submitExecution)canvasAgentAssertSubmitExecution(submitExecution);
    if(selectedAiConnectionId()!==connectionId)return canvasAgentConnect({submitExecution});
    canvasAgentBeginSessionTransition();
    const handshakeId=canvasClientId(),provider=canvasAgentConnectionProvider(connectionId);
    await canvasAgentWaitForReady(()=>{
      const previousSocket=canvasAgent.socket;
      const socket = new WebSocket(canvasAgentSocketUrl());
      canvasAgent.socket = socket;
      canvasAgent.socketCloudCanvasId=canvasAgentUsesCloudHost(connectionId)?cloudCanvasId:"";
      if(previousSocket&&previousSocket!==socket){try{previousSocket.close(1000,"PenEcho Agent session replaced");}catch{}}
      socket.addEventListener("open",()=>{
        canvasAgentReconcileCloudCanvas();
        if(socket!==canvasAgent.socket){socket.close();return;}
        const selection=canvasAgent.pendingSelection;
        if(selection && (selection.connectionId!==selectedAiConnectionId() || selection.scope!==aiConnectionScope(selection.connectionId.startsWith("hosted:")))) { socket.close(1000,"PenEcho Agent selection changed"); return; }
        canvasAgent.outgoingSeq = 0;
        canvasAgent.incomingSeq = 0;
        const conversationHistory=canvasAgentContinuationHistory();
        canvasAgentSendEnvelope("hello",{
          handshakeId,
          canvasSessionId:canvasAgent.sessionId,
          resumeToken:canvasAgent.resumeToken,
          clientId:canvasAgent.clientId,
          connectionId,
          conversationId:canvasAgent.currentConversation?.id||"",
          webSearchEnabled:canvasAgent.searchEnabled,
          widgetCapabilities,
          projectId:"",
          accessMode:"controlled",
          ...(conversationHistory.length?{conversationHistory}:{}),
        });
      });
      socket.addEventListener("message",event=>{canvasAgentReconcileCloudCanvas();if(socket===canvasAgent.socket)void canvasAgentHandleMessage(event);});
      socket.addEventListener("close",()=>{
        if (socket !== canvasAgent.socket) return;
        if (!canvasAgentUsesCloudHost(canvasAgent.connectionId)) window.PenEchoLinkedDevice?.invalidate();
        const wasPending = Boolean(canvasAgent.connectReject),hadActiveTurn=canvasAgent.requestPending||canvasAgent.running;
        canvasAgent.sessionEngine="";
        canvasAgent.sessionModel="";
        canvasAgent.sessionChannel="";
        canvasAgentInvalidateSubmitExecution(Error("PenEcho Agent connection closed."));
        canvasAgentBeginSessionTransition();
        canvasAgent.connectReject?.(Error("PenEcho Agent connection closed."));
        canvasAgent.connectResolve = canvasAgent.connectReject = null;
        canvasAgent.connectPromise = null;
        canvasAgent.socket = null;
        canvasAgent.socketCloudCanvasId="";
        canvasAgent.requestPending = false;
        canvasAgent.running = false;
        if (typeof assistRequestFinished === "function") assistRequestFinished(canvasAgent, "failed");
        canvasAgentResumeAutomaticAI();
        if(hadActiveTurn&&!canvasAgent.lastTurnError){
          const error=canvasAgentNormalizeError({code:"CONNECTION_CLOSED",message:"PenEcho Agent connection closed."});
          canvasAgent.lastTurnError=error;
          canvasAgentErrorRow(error,{eventKey:`connection:${Date.now()}`});
          canvasAgentSetStatus(canvasAgentErrorSummary(error),"error");
        }else if(canvasAgent.lastTurnError)canvasAgentSetStatus(canvasAgentErrorSummary(canvasAgent.lastTurnError),"error");
        else if (!wasPending) canvasAgentSetStatus(t("canvasAgentDisconnected"),"offline");
        canvasAgentTell("state");
      });
      socket.addEventListener("error",()=>{ if(socket!==canvasAgent.socket)return; canvasAgentSetStatus(t("canvasAgentErrorConnection"),"error"); });
    },{handshakeId,provider});
    return canvasAgentConnect({submitExecution});
  }
  function canvasAgentConnectionProvider(connectionId) {
    const connection=allAiConnections().find(item=>item.id===String(connectionId||""));
    return String(connection?.provider||"");
  }
  function canvasAgentSelectedConnectionProvider() {
    return canvasAgentConnectionProvider(selectedAiConnectionId());
  }
  function canvasAgentConnectionDidChange(force = false, nextProvider = canvasAgentSelectedConnectionProvider()) {
    const provider=String(nextProvider||"");
    const connectionActive = canvasAgent.socket?.readyState === WebSocket.OPEN || Boolean(canvasAgent.connectPromise);
    if (!connectionActive || !force && canvasAgent.connectionId === selectedAiConnectionId()) return;
    if(canvasAgent.running||canvasAgent.requestPending){canvasAgent.pendingConnectionChange={force,provider};return;}
    const action = canvasAgentChangeConnection(selectedAiConnectionId());
    void action.catch(canvasAgentReportAsyncError);
  }
  function canvasAgentContextDidChange(force = false) {
    const connectionActive=canvasAgent.socket?.readyState===WebSocket.OPEN||Boolean(canvasAgent.connectPromise);
    if(!connectionActive)return;
    if(canvasAgent.running||canvasAgent.requestPending){
      canvasAgent.pendingContextChange={force:Boolean(force)||Boolean(canvasAgent.pendingContextChange?.force)};
      return;
    }
    void canvasAgentChangeContext({force}).catch(canvasAgentReportAsyncError);
  }
  async function canvasAgentEnsureSearchSession(submitExecution=null) {
    if (canvasAgent.sessionSearchEnabled === canvasAgent.searchEnabled || canvasAgent.socket?.readyState !== WebSocket.OPEN || !canvasAgent.sessionReady || !canvasAgent.sessionId) return;
    await canvasAgentChangeContext({submitExecution});
  }

  function canvasAgentValidatedRegion(value) {
    const x = Number(value?.x), y = Number(value?.y), w = Number(value?.w ?? value?.width), h = Number(value?.h ?? value?.height);
    if (![x,y,w,h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x+w > SIZE || y+h > SIZE) throw canvasAgentToolError("INVALID_REGION","Canvas region is invalid or outside the canvas.",{region:value});
    return {x,y,w,h};
  }
  function canvasAgentToolError(code,message,details) {
    const error = Error(message);
    error.code = code;
    if (details !== undefined) error.details = details;
    return error;
  }
  function canvasAgentAssertToolKeys(name,args) {
    const allowed={
      canvas_inspect:["scope","region","detail","kinds","cursor","limit","plannedWidget"],
      canvas_read:["objectId","artifactId","resource","startLine","endLine"],
      canvas_capture:["target","objectId","region","quality","coordinates","deliverToUser"],
      canvas_create:["baseRevision","items","summary","_changeId"],canvas_edit:["baseRevision","operations","summary","_changeId"],
      canvas_visual_explainer_create:["baseRevision","plan","title","width","height","placement","summary","_changeId"],
      canvas_visual_explainer_update:["objectId","baseRevision","plan","title","summary","_changeId"],
      canvas_set_view:["target","objectId","region","padding"],canvas_revert:["changeId"],
      canvas_internal_widget:["objectId","artifactId"],canvas_internal_replace_widget:["objectId","baseRevision","expectedHash","expectedSourceHash","changeId","command"],
      canvas_internal_patch_visual_explainer:["objectId","artifactId","baseRevision","expectedHash","changeId","plan","command","summary"],
    }[name];
    const extras=Object.keys(args||{}).filter(key=>!allowed?.includes(key));
    if(!allowed||extras.length)throw canvasAgentToolError("INVALID_ARGUMENT",extras.length?`Unexpected ${name} argument: ${extras[0]}.`:`Unknown PenEcho Agent tool: ${name}.`);
  }
  function canvasAgentAssertRevision(baseRevision) {
    if (!Number.isSafeInteger(baseRevision) || baseRevision !== state.userRevision) {
      throw canvasAgentToolError("REVISION_CONFLICT",`Canvas revision conflict: expected ${baseRevision}, current ${state.userRevision}. Inspect again before editing.`,{expected:baseRevision,current:state.userRevision});
    }
  }
  function canvasAgentTargetRegion(args) {
    if (args.target === "viewport") return viewportRect();
    if (args.target === "canvas") return canvasAgentContentBounds() || viewportRect();
    if (args.target === "selection") {
      if (state.selection?.phase !== "active") throw canvasAgentToolError("SELECTION_REQUIRED","Create an active lasso selection before capturing it.");
      return canvasAgentValidatedRegion(state.selection.box);
    }
    if (args.target === "region") return canvasAgentValidatedRegion(args.region);
    if (args.target === "object") {
      const object = canvasAgentObject(String(args.objectId || ""));
      if (!object) throw canvasAgentToolError("OBJECT_NOT_FOUND","Canvas object was not found.",{objectId:args.objectId});
      return canvasAgentBox(object);
    }
    throw canvasAgentToolError("INVALID_TARGET","Canvas capture target is invalid. Use viewport, canvas, selection, region, or one object id.",{target:args.target ?? null});
  }
  function canvasAgentGridStep(span) {
    const rough = Math.max(1,span/6), power = 10 ** Math.floor(Math.log10(rough)), normalized = rough/power;
    return (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10)*power;
  }
