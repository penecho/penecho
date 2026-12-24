// Its session, and what it may see.
  function canvasAgentBeginSessionTransition() {
    canvasAgent.sessionGeneration++;
    canvasAgent.sessionReady = false;
    canvasAgent.retireSuggestionTurn?.();
    canvasAgent.pendingHandshakeId = "";
    canvasAgent.pendingProvider = "";
    if (canvasAgent.connectReject) {
      const reject=canvasAgent.connectReject;
      canvasAgent.connectPromise=null;
      canvasAgent.connectResolve=canvasAgent.connectReject=null;
      reject(Object.assign(Error("PenEcho Agent session changed."),{code:"SESSION_CHANGED"}));
    }
    for (const controller of canvasAgent.toolControllers.values()) {
      controller.abort(Error("PenEcho Agent session changed."));
    }
    canvasAgent.toolControllers.clear();
    canvasAgent.toolResultCache.clear();
    canvasAgent.activeToolExecution=null;
  }
  function canvasAgentInvalidateSubmitExecution(reason=Error("PenEcho Agent session changed.")) {
    const execution=canvasAgent.activeSubmitExecution;
    if (!execution) return;
    canvasAgent.activeSubmitExecution=null;
    execution.controller.abort(reason);
    if(canvasAgent.requestPending)canvasAgentRequestDidNotSend();
  }
  function canvasAgentBeginSubmitExecution(connectionId) {
    canvasAgentInvalidateSubmitExecution(Error("A newer PenEcho Agent submission replaced this request."));
    const execution={
      connectionId:String(connectionId||""),
      controller:new AbortController(),
      socket:null,
      sessionId:"",
      generation:null,
    };
    canvasAgent.activeSubmitExecution=execution;
    return execution;
  }
  function canvasAgentSubmitExecutionCurrent(execution) {
    if (!execution || canvasAgent.activeSubmitExecution!==execution || execution.controller.signal.aborted
      || selectedAiConnectionId()!==execution.connectionId) return false;
    if (execution.generation===null) return true;
    return execution.socket===canvasAgent.socket
      && execution.socket?.readyState===WebSocket.OPEN
      && canvasAgent.sessionReady
      && execution.sessionId===canvasAgent.sessionId
      && execution.generation===canvasAgent.sessionGeneration;
  }
  function canvasAgentAssertSubmitExecution(execution) {
    if (!canvasAgentSubmitExecutionCurrent(execution)) throw Error("PenEcho Agent session changed before the message could be sent.");
  }
  function canvasAgentBindSubmitExecution(execution) {
    canvasAgentAssertSubmitExecution(execution);
    if (!canvasAgent.sessionReady || !canvasAgent.sessionId || canvasAgent.socket?.readyState!==WebSocket.OPEN) throw Error("PenEcho Agent is not connected.");
    execution.socket=canvasAgent.socket;
    execution.sessionId=canvasAgent.sessionId;
    execution.generation=canvasAgent.sessionGeneration;
    canvasAgentAssertSubmitExecution(execution);
  }
  function canvasAgentToolExecutionCurrent(execution=null) {
    if (execution?.kind === "mcp") return mcpExecutionCurrent(execution);
    return Boolean(execution)
      && execution.socket===canvasAgent.socket
      && execution.socket?.readyState===WebSocket.OPEN
      && execution.sessionId===canvasAgent.sessionId
      && execution.generation===canvasAgent.sessionGeneration
      && (execution.documentEpoch===undefined || execution.documentEpoch===canvasDocuments.epoch && execution.activeDocumentId===canvasDocuments.activeId)
      && (!execution.assistContext || assistAgentToolContextCurrent(execution.assistContext))
      && !execution.controller.signal.aborted;
  }
  function canvasAgentAssertToolExecution(execution) {
    if(execution?.kind==="mcp"&&execution.controller.signal.aborted)throw mcpExecutionAbortError(execution.controller.signal);
    if (!canvasAgentToolExecutionCurrent(execution)) throw canvasAgentToolError("SESSION_EXPIRED","The PenEcho Agent session changed before this tool could finish.");
  }
  function canvasAgentCanvasIdentity({id,location}={}) {
    if(id&&location)return `${location}:${id}`;
    const doc=typeof canvasDocuments!=="undefined"?canvasDocumentsCurrent():null;
    return doc?`workspace:${doc.id}`:`draft:${canvasClientId()}`;
  }
  function canvasAgentCanvasDidChange(identity = null) {
    canvasAgentReconcileCloudCanvas();
    // The MCP connection owns a workspace. Its sessions keep their original documentId.
    if(typeof canvasDocuments==="undefined")mcpDisconnect();
    state.canvasAgentCanvasKey=canvasAgentCanvasIdentity(identity||{});
    canvasAgentBeginLocalConversation();
    if (canvasAgent.socket?.readyState===WebSocket.OPEN||canvasAgent.connectPromise) {
      void canvasAgentStartNewConversation(selectedAiConnectionId(),{resetProjection:false}).catch(canvasAgentReportAsyncError);
    } else canvasAgentDropSessionIdentity();
  }
  function canvasAgentCanvasDidPersist(location,id) {
    canvasAgentReconcileCloudCanvas();
    if (window.PENECHO_CONFIG?.runtime === "cloud" && canvasAgent.statusKind === "unavailable" && canvasAgentExecutionAvailable()) canvasAgentSetStatus(t("canvasAgentReadyConnect"),"ready");
    if (location&&id) state.canvasAgentCanvasKey=canvasAgentCanvasIdentity({location,id});
  }
  function canvasAgentSendEnvelope(type, payload = {}) {
    if (!canvasAgent.socket || canvasAgent.socket.readyState !== WebSocket.OPEN) throw Error("PenEcho Agent is not connected.");
    canvasAgent.outgoingSeq++;
    canvasAgent.socket.send(JSON.stringify({
      version:CANVAS_AGENT_PROTOCOL_VERSION,
      type,
      canvasSessionId:canvasAgent.sessionId,
      clientId:canvasAgent.clientId,
      seq:canvasAgent.outgoingSeq,
      payload,
    }));
  }
  function canvasAgentSelectionIds() {
    return [state.selectedWidgetId,state.selectedTextBoxId,state.selectedImageId].filter(Boolean);
  }
  let canvasAgentToolbarLayoutFrame = 0;
  function canvasAgentToolbarOverflows() {
    return Boolean(canvasAgentToolbar?.clientWidth && canvasAgentToolbar.scrollWidth > canvasAgentToolbar.clientWidth + 1);
  }
  function canvasAgentSyncToolbarLayout(theme = state.theme) {
    const body = document.body,
      toolbarAvailable = theme === "studio" && Boolean(window.matchMedia?.("(min-width: 701px)").matches) && canvasAgentToolbar && canvasAgentToolbarHome;
    body.classList.remove("studio-toolbar-effort-compact", "studio-toolbar-controls-compact", "studio-toolbar-two-row", "studio-agent-launcher-floating");
    if (!toolbarAvailable) {
      if (canvasAgentControl.parentElement !== canvasAgentFrame) canvasAgentFrame.append(canvasAgentControl);
      body.classList.toggle("studio-agent-launcher-floating", theme === "studio");
      return "floating";
    }
    if (canvasAgentControl.parentElement !== canvasAgentToolbarHome) canvasAgentToolbarHome.append(canvasAgentControl);
    if (!canvasAgentToolbarOverflows()) return "full";
    body.classList.add("studio-toolbar-effort-compact");
    if (!canvasAgentToolbarOverflows()) return "effort-compact";
    body.classList.add("studio-toolbar-controls-compact");
    if (!canvasAgentToolbarOverflows()) return "controls-compact";
    body.classList.add("studio-toolbar-two-row");
    return "two-row";
  }
  function canvasAgentScheduleToolbarLayout() {
    if (canvasAgentToolbarLayoutFrame) return;
    canvasAgentToolbarLayoutFrame = requestAnimationFrame(() => {
      canvasAgentToolbarLayoutFrame = 0;
      canvasAgentSyncToolbarLayout();
    });
  }
  function syncStudioWorkbench(theme = state.theme) {
    canvasAgentSyncToolbarLayout(theme);
    window.PenEchoStudioNavigator?.syncTheme?.(theme);
  }
  function canvasAgentReadDataUrl(blob, execution = null) {
    if(execution?.kind!=="mcp") {
    return new Promise((resolve,reject)=>{
      const reader = new FileReader();
      reader.onload = ()=>resolve(String(reader.result || ""));
      reader.onerror = ()=>reject(reader.error || Error("Could not read the image."));
      reader.readAsDataURL(blob);
    });
      }

    return new Promise((resolve,reject)=>{
      const reader = new FileReader();let settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);reader.onload=reader.onerror=reader.onabort=null;error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{finish(Error("Image reading timed out."));try{reader.abort();}catch{}},15_000);
      reader.onload = ()=>finish(null,String(reader.result || ""));
      reader.onerror = ()=>finish(reader.error || Error("Could not read the image."));
      reader.onabort = ()=>finish(Error("Image reading was cancelled."));
      reader.readAsDataURL(blob);
    });
  }
  function canvasAgentCanvasBlob(canvas,type,quality,execution = null) {
    if(execution?.kind!=="mcp") {
    return new Promise(resolve=>canvas.toBlob(resolve,type,quality));
      }

    const pending=canvasAgentCanvasBlob.pending||(canvasAgentCanvasBlob.pending=new Set());
    if(pending.size>=128)return Promise.reject(Object.assign(Error("Canvas image encoders are still finishing."),{code:"CANVAS_BUSY"}));
    const resource={};pending.add(resource);

    return new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error,blob)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(blob);};
      const timer=setTimeout(()=>finish(Error("Image encoding timed out.")),15_000);
      try{canvas.toBlob(blob=>{pending.delete(resource);finish(null,blob);},type,quality);}
      catch(error){pending.delete(resource);finish(error);}
    });
  }
  function canvasAgentBox(object) {
    if (!object) return null;
    if (object.kind === "widget") return widgetBox(object.item);
    if (object.kind === "text") return textBoxBox(object.item);
    if (object.kind === "image") return imageBox(object.item);
    if (object.kind === "animation") return animationBox(object.item);
    return null;
  }
  function canvasAgentExternalRect(rect) {
    return rect ? {x:rect.x,y:rect.y,width:rect.w,height:rect.h} : null;
  }
  function canvasAgentInternalRect(rect) {
    return rect ? {x:rect.x,y:rect.y,w:rect.w ?? rect.width,h:rect.h ?? rect.height} : null;
  }
  function canvasAgentObject(id) {
    let item = state.widgets.find(value=>value.id===id);
    if (item) return { kind:"widget", item };
    item = state.textBoxes.find(value=>value.id===id);
    if (item) return { kind:"text", item };
    item = state.images.find(value=>value.id===id);
    return item ? { kind:"image", item } : null;
  }
  function canvasAgentObjectSummary(object) {
    const box = canvasAgentBox(object), item = object.item;
    return {
      id:item.id,
      kind:object.kind,
      box:canvasAgentExternalRect(box),
      ...(object.kind === "widget" ? { title:item.title, pluginId:item.pluginId, widgetType:item.widgetType, sourceFormat:item.sourceFormat || null } : {}),
      ...(object.kind === "text" ? { text:item.text.slice(0,240), fontSize:item.fontSize, color:item.color } : {}),
      ...(object.kind === "image" ? { sourceName:item.sourceName || "", naturalSize:{ width:item.naturalW, height:item.naturalH }, ...(item.plotExpression ? { plotExpression:item.plotExpression } : {}) } : {}),
    };
  }
  function canvasAgentContentBounds() {
    const full = { x:0,y:0,w:SIZE,h:SIZE };
    const bounds = unionLocalBounds(
      unionLocalBounds(
        unionLocalBounds(
          unionLocalBounds(visibleInkBounds(full),imageBounds()),
          textBoxBounds(),
        ),
        animationBounds(),
      ),
      widgetBounds(),
    );
    const selection = state.selection;
    return selection?.phase === "active" && selection.fragments?.length
      ? unionLocalBounds(bounds, selectionContentBounds(selection))
      : bounds;
  }
  function canvasAgentAllObjects() {
    return [
      ...state.widgets.map(item=>canvasAgentObjectSummary({kind:"widget",item})),
      ...state.textBoxes.map(item=>canvasAgentObjectSummary({kind:"text",item})),
      ...state.images.map(item=>canvasAgentObjectSummary({kind:"image",item})),
    ];
  }
  function canvasAgentViewFacts() {
    // Panel and window geometry belongs to app chrome; only Canvas interaction advances this revision.
    const viewport = viewportRect(), signature = JSON.stringify({scale:state.scale,panX:state.panX,panY:state.panY,selection:canvasAgentSelectionIds(),ink:state.selection?.box || null});
    if (signature !== canvasAgent.viewSignature) {
      canvasAgent.viewSignature = signature;
      canvasAgent.viewRevision++;
    }
    return {viewport,viewRevision:canvasAgent.viewRevision};
  }
  function canvasAgentAppearanceFacts() {
    const style=getComputedStyle(document.body),cssValue=name=>style.getPropertyValue(name).trim()||null;
    return {
      uiTheme:state.theme,
      fontFamily:style.fontFamily||null,
      colorScheme:style.colorScheme||null,
      colors:{
        paper:state.paint.paper,
        grid:state.paint.paperGrid,
        outside:state.paint.outside,
        ink:cssValue("--ink"),
        muted:cssValue("--muted"),
        accent:cssValue("--gold-bright"),
        line:state.paint.border,
        panel:cssValue("--panel"),
        panelRaised:cssValue("--panel-raised"),
      },
    };
  }
  function canvasAgentDigest(detail = "summary") {
    const objects = canvasAgentAllObjects(), viewFacts = canvasAgentViewFacts();
    const inkBounds = visibleInkBounds({x:0,y:0,w:SIZE,h:SIZE});
    return {
      revision:state.userRevision,
      viewRevision:viewFacts.viewRevision,
      mutationState:canvasAgentMutationState(),
      canvas:{ width:SIZE, height:SIZE, contentBounds:canvasAgentExternalRect(canvasAgentContentBounds()) },
      appearance:canvasAgentAppearanceFacts(),
      viewport:canvasAgentExternalRect(viewFacts.viewport),
      selection:{ objectIds:canvasAgentSelectionIds(), inkBounds:canvasAgentExternalRect(state.selection?.box) },
      counts:{ inkTiles:tiles.size, widgets:state.widgets.length, textBoxes:state.textBoxes.length, images:state.images.length },
      ...(inkBounds ? { ink:{ id:"ink", kind:"ink", box:canvasAgentExternalRect(inkBounds) } } : {}),
      ...(detail === "objects" ? { objects } : { objects:objects.map(({text,...object})=>object) }),
    };
  }
  function canvasAgentSyncState() {
    if (canvasAgent.socket?.readyState === WebSocket.OPEN && canvasAgent.sessionReady && canvasAgent.sessionId) {
      canvasAgentSendEnvelope("state_sync",{digest:canvasAgentDigest("objects")});
    }
  }
  function canvasAgentTurnReferences() {
    const objectIds=canvasAgentSelectionIds().filter(id=>canvasAgentObject(id)), region=state.selection?.box;
    return {objectIds,...(region?{region:{x:region.x,y:region.y,width:region.w,height:region.h}}:{})};
  }
  function canvasAgentAssistantPosition(value) {
    const legacy=/^(\d+):(\d+)(?::|$)/.exec(String(value?.eventKey||"")),legacyTurn=Number(legacy?.[1]),legacyStep=Number(legacy?.[2]);
    return {
      turn:Number.isSafeInteger(value?.turn)?value.turn:Number.isSafeInteger(legacyTurn)?legacyTurn:0,
      step:Number.isSafeInteger(value?.step)?value.step:Number.isSafeInteger(legacyStep)?legacyStep:0,
    };
  }
  function canvasAgentPendingAssistantRow(event) {
    const position=canvasAgentAssistantPosition(event);
    return [...canvasAgent.assistantRows.values()].findLast(target=>{
      const candidate=canvasAgentAssistantPosition(target?.historyItem);
      return candidate.turn===position.turn&&candidate.step===position.step&&target?.historyItem?.final===false;
    })||null;
  }
  function canvasAgentCreateAssistantRow(event,text="",final=true) {
    const position=canvasAgentAssistantPosition(event),eventKey=`${position.turn}:${position.step}:${canvasClientId()}`,
      target=canvasAgentRow("assistant",text,{eventKey,final,turn:position.turn,step:position.step});
    canvasAgent.assistantRows.set(eventKey,target);
    return target;
  }
  function canvasAgentErrorRow(value,{eventKey=""}={}) {
    const error=canvasAgentNormalizeError(value),key=eventKey?canvasAgentHistoryText(`${canvasAgent.sessionId||"unbound"}:${eventKey}`,128):"";
    if(key&&canvasAgent.currentConversation?.items.some(item=>item.type==="error"&&item.eventKey===key))return;
    canvasAgentRecordItem({id:canvasClientId(),type:"error",code:error.code,message:error.message,eventKey:key});
  }
  // The conversation as the engine remembers it: what was asked, what the model wrote, what went wrong. It is kept
  // in memory only, for the page's own use: a reconnect sends the last messages along, and a suggestion starts
  // a new conversation when this one has anything in it.
  function canvasAgentRecordItem(item) {
    if (!canvasAgent.currentConversation) canvasAgent.currentConversation=canvasAgentNewConversationRecord();
    const items=canvasAgent.currentConversation.items;
    items.push(item);
    if (items.length>CANVAS_AGENT_HISTORY_ITEM_LIMIT) items.splice(0,items.length-CANVAS_AGENT_HISTORY_ITEM_LIMIT);
    return item;
  }
  function canvasAgentRow(role, text = "", {eventKey="",final=true,turn=null,step=null}={}) {
    const item=canvasAgentRecordItem({id:canvasClientId(),type:"message",role,text:role==="assistant"?canvasAgentVisibleAssistantText(text):canvasAgentMessageText(text),eventKey,...(Number.isSafeInteger(turn)?{turn}:{}),...(Number.isSafeInteger(step)?{step}:{}),...(role==="assistant"?{final:final!==false}:{})});
    if (role === "user") canvasAgentTell("user");
    return {historyItem:item,messageText:item.text};
  }
