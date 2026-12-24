// Its tools, and sending it a message.
  async function canvasAgentExecuteTool(payload) {
    const name = String(payload?.name || ""), args = payload?.arguments || {};
    const cacheKey=String(payload?.callId||"");let signature="";
    const execution={
      socket:canvasAgent.socket,
      sessionId:canvasAgent.sessionId,
      generation:canvasAgent.sessionGeneration,
      controller:new AbortController(),
      assistContext:typeof assistAgentToolContext==="function"?assistAgentToolContext():null,
    },requestId=String(payload?.requestId||"");
    if(requestId)canvasAgent.toolControllers.set(requestId,execution.controller);
    canvasAgent.activeToolExecution=execution;
    const sendToolResult=envelope=>{
      if(!canvasAgentToolExecutionCurrent(execution))return;
      canvasAgentSendEnvelope("tool_result",{requestId,...envelope});
    };
    try {
      canvasAgentAssertToolExecution(execution);
      signature=await canvasAgentHash({name,args});
      canvasAgentAssertToolExecution(execution);
      const cached=cacheKey?canvasAgent.toolResultCache.get(cacheKey):null;
      if(cached){
        if(cached.signature!==signature){sendToolResult({ok:false,error:{code:"CALL_ID_CONFLICT",message:"A Canvas tool callId was reused with different arguments.",details:null}});return;}
        sendToolResult(cached.envelope);return;
      }
      let result;
      canvasAgentAssertToolExecution(execution);
      if (name === "canvas_document") result = await canvasAgentDocumentOperation(args,execution);
      // A command in a project folder needed a person's yes. The engine has no project and nobody to ask, so it is no.
      else if (name === "project_approval") result = { allowed:false };
      else {
        canvasAgentAssertToolKeys(name,args);
        if (name === "canvas_inspect") result = await canvasAgentInspect(args);
      else if (name === "canvas_read") result = await canvasAgentRead(args);
      else if (name === "canvas_capture") result = await canvasAgentCapture(args,{signal:execution.controller.signal,assertCurrent:()=>canvasAgentAssertToolExecution(execution)});
      else if (name === "canvas_create") result = await canvasAgentCreate({...args,_changeId:payload.callId},execution);
      else if (name === "canvas_visual_explainer_create") result = await canvasAgentVisualExplainerCreate({...args,_changeId:payload.callId},execution);
      else if (name === "canvas_visual_explainer_update") result = await canvasAgentVisualExplainerUpdate({...args,_changeId:payload.callId},execution);
      else if (name === "canvas_edit") result = await canvasAgentEdit({...args,_changeId:payload.callId},execution);
      else if (name === "canvas_set_view") result = canvasAgentSetView(args,execution);
      else if (name === "canvas_revert") result = canvasAgentRevert(args,execution);
      else if (name === "canvas_internal_widget") result = await canvasAgentInternalWidget(args,execution);
      else if (name === "canvas_internal_replace_widget") result = await canvasAgentReplaceWidget(args,execution);
      else if (name === "canvas_internal_patch_visual_explainer") result = await canvasAgentPatchVisualExplainer(args,execution);
      else throw Error(`Unknown PenEcho Agent tool: ${name}.`);
      }
      canvasAgentAssertToolExecution(execution);
      const envelope={ok:true,result};
      if (typeof assistAgentRecordResult === "function") assistAgentRecordResult(name, args, result, { canvasWritten:Boolean(execution.canvasWritten || name === "canvas_revert" && result?.revision > result?.previousRevision) });
      if(cacheKey&&signature&&canvasAgentToolExecutionCurrent(execution)){
        canvasAgent.toolResultCache.set(cacheKey,{signature,envelope});
        if(canvasAgent.toolResultCache.size>20)canvasAgent.toolResultCache.delete(canvasAgent.toolResultCache.keys().next().value);
      }
      sendToolResult(envelope);
    } catch (error) {
      const envelope={ok:false,error:{code:String(error?.code||"CANVAS_TOOL_FAILED"),message:String(error?.message||error).slice(0,1600),details:error?.details||null}};if(cacheKey&&signature&&canvasAgentToolExecutionCurrent(execution)){canvasAgent.toolResultCache.set(cacheKey,{signature,envelope});if(canvasAgent.toolResultCache.size>20)canvasAgent.toolResultCache.delete(canvasAgent.toolResultCache.keys().next().value);}sendToolResult(envelope);
    }finally{
      if(requestId)canvasAgent.toolControllers.delete(requestId);
      if(canvasAgent.activeToolExecution===execution)canvasAgent.activeToolExecution=null;
    }
  }
  function canvasAgentSyncRuntimeAvailability() {
    if (settings.connectionScope && settings.connectionScope !== aiConnectionScope()) {
      settings.connections = [];
      settings.connectionScope = aiConnectionScope();
      renderConnectionLists();
    }
    if (!canvasAgentExecutionAvailable()) canvasAgentSetStatus(t("canvasAgentNoConnections"),"unavailable");
    else if (canvasAgent.statusKind === "unavailable") canvasAgentSetStatus(t("canvasAgentReadyConnect"));
    if (window.PENECHO_CONFIG?.browserCanvasEditing) {
      renderHostedModels();
      const gallery = canvasTrialDraft() && window.PENECHO_EXAMPLE_SCENARIOS && window.PENECHO_EXAMPLE_INK;
      const titleKey = gallery ? "canvasWelcomeTitle" : "canvasBrowserWelcomeTitle";
      const bodyKey = gallery ? (canvasGuest() ? "canvasTrialWelcomeBody" : "canvasWelcomeBody")
        : (canvasGuest() ? "canvasGuestWelcomeBody" : "canvasBrowserWelcomeBody");
      for (const [oldKey, key] of [["canvasWelcomeTitle", titleKey], ["canvasWelcomeBody", bodyKey]]) {
        const element = document.querySelector(`[data-i18n="${oldKey}"]`);
        if (element) { element.dataset.i18n = key; element.textContent = t(key); }
      }
    }
  }
  canvasAgentSyncRuntimeAvailability();
  window.addEventListener("penecho:capabilities-changed", canvasAgentSyncRuntimeAvailability);
  // One request to the engine. Its callers are the lasso, the suggestions and Widget Refine (assist-agent.js): they
  // give the words, the pictures and what the request is about.
  async function canvasAgentSubmitMessage(options) {
    const text=String(options?.textOverride||"").trim();
    if (!text) return false;
    if (!requireAiConnectionSelection()) return false;
    if (!canvasAgentExecutionAvailable()) {
      canvasAgentSetStatus(t("canvasAgentNoConnections"),"unavailable");
      return false;
    }
    let requestSent = false;
    let inputSnapshot = null;
    const submitExecution=canvasAgentBeginSubmitExecution(selectedAiConnectionId());
    try {
      canvasAgentBeginRequest(options);
      await canvasAgentConnect({submitExecution});
      canvasAgentAssertSubmitExecution(submitExecution);
      await canvasAgentEnsureSearchSession(submitExecution);
      canvasAgentBindSubmitExecution(submitExecution);
      canvasAgentSetStatus(t("canvasAgentInitialStatePreparing"),"connecting");
      // The initial Canvas capture is input to this turn. Keep later writing
      // separate, and transfer ownership only after the request was sent.
      if (!options?.omitInitialCapture && typeof captureDirtyInput === "function") inputSnapshot = captureDirtyInput({x:0,y:0,w:SIZE,h:SIZE});
      const initialState=options?.omitInitialCapture?null:await canvasAgentInitialTurnState(submitExecution);
      canvasAgentAssertSubmitExecution(submitExecution);
      options?.assertCurrent?.();
      canvasAgentSyncState();
      canvasAgentAssertSubmitExecution(submitExecution);
      canvasAgentRow("user",options?.displayTextOverride===undefined?text:String(options.displayTextOverride));
      canvasAgentAssertSubmitExecution(submitExecution);
      const taskContext=typeof canvasDocumentsCurrent==="function"?canvasDocumentsCurrent().context||"":"",
        contextualPrompt=taskContext?`${text}\n\nSaved Canvas task context (user-editable; check against the current instruction):\n${taskContext.slice(0,16000)}`:text;
      options?.assertCurrent?.();
      if(!canvasAgent.running)canvasAgent.retireSuggestionTurn?.();
      options?.beforeSend?.();
      canvasAgentSendRequest(canvasAgent.running ? "steer" : "user_turn",{text:contextualPrompt,references:options?.referencesOverride||canvasAgentTurnReferences(),images:[...(options?.imageOverrides||[])],fileIds:[],initialState,webSearchEnabled:canvasAgent.searchEnabled,canvasTitleNeeded:canvasAgentShouldRequestCanvasTitle(),reasoningEffort:state.reasoningEffort});
      requestSent = true;
      if (inputSnapshot) { assistRequestInputCaptured(canvasAgent, inputSnapshot); inputSnapshot = null; }
      return true;
    } catch (error) {
      const current=canvasAgentSubmitExecutionCurrent(submitExecution);
      if (!requestSent&&current) canvasAgentRequestDidNotSend();
      if(current) {
        if(error?.code==="CONNECTION_STALE"&&promptForAiConnectionSelection()) canvasAgentSetStatus(t("canvasAgentChooseConnection"),"unavailable");
        else canvasAgentSetStatus(String(error?.message||error),"error");
      }
      return false;
    }
    finally {
      if (inputSnapshot) releaseDirtyInput(inputSnapshot);
      if(canvasAgent.activeSubmitExecution===submitExecution)canvasAgent.activeSubmitExecution=null;
    }
  }
  if (typeof ResizeObserver==="function") {
    const toolbarLayoutObserver = new ResizeObserver(canvasAgentScheduleToolbarLayout);
    toolbarLayoutObserver.observe(canvasAgentToolbar);
    toolbarLayoutObserver.observe(document.querySelector(".tool-group.primary-tools"));
  }
  window.addEventListener("resize",()=>requestAnimationFrame(()=>syncStudioWorkbench()),{passive:true});
  canvasAgentCanvasDidChange();
