// What agents may do with Canvases.
  // First-party Agent calls enter the same document executor as MCP. The
  // existing Agent socket is the authority: this does not opt in a public MCP
  // connection, allocate a new Canvas, or give access to other documents.
  async function canvasAgentDocumentOperation(input,execution) {
    const allowed=new Set(["mcp_list_files","mcp_read_file","mcp_patch_file","mcp_edit_canvas","mcp_upload_image","mcp_place_image","mcp_present_widget","mcp_draw","mcp_plot","mcp_capture_canvas","mcp_capture_widget","mcp_capture_primitives","mcp_read_feedback","mcp_inspect_session","mcp_inbox"]);
    if(!input||Object.keys(input).some(key=>!["operation","arguments","bindingKey"].includes(key))||!allowed.has(input.operation))throw canvasDocumentsError("UNSUPPORTED_OPERATION","This Agent document operation is unavailable.");
    const key=input.bindingKey,args=input.arguments;
    if(typeof key!=="string"||!/^agent-[a-f0-9]{64}$/.test(key)||!args||args.sessionId!==key)throw canvasDocumentsError("BINDING_CONFLICT","The Agent document binding is invalid.");
    const activeId=canvasDocumentsCurrent().id,epoch=canvasDocuments.epoch;
    await canvasDocumentsReady();
    canvasAgentAssertToolExecution(execution);
    if(activeId!==canvasDocuments.activeId||epoch!==canvasDocuments.epoch)throw canvasDocumentsError("CANVAS_BUSY","The Canvas changed while preparing this operation.");
    let session=mcpRuntime.sessions.get(key);
    if(session&&(session.closed||!session.internalAgent||session.documentId!==activeId||session.client!=="PenEcho Agent"))throw canvasDocumentsError("BINDING_CONFLICT","This conversation belongs to a different Canvas.");
    if(!session){
      const doc=canvasDocuments.records.get(activeId);
      const conflict=[...canvasDocuments.records.values()].find(other=>other.id!==activeId&&(other.internalSessions||[]).some(saved=>saved.sessionKey===key));
      if(conflict)throw canvasDocumentsError("BINDING_CONFLICT","This conversation belongs to a different Canvas.");
      session=canvasDocumentsSession(doc,{sessionId:key,sessionKey:key,client:"PenEcho Agent",title:"PenEcho Agent",target:"current"},{internalAgent:true});
      // Retain recent identities without consuming external MCP binding slots.
      const prior=[...mcpRuntime.sessions.values()].filter(s=>s.internalAgent&&s.documentId===activeId);
      if(prior.length>=64){doc.internalSessions=canvasDocumentsWorkspaceData(doc).internalSessions||[];for(const old of prior.slice(0,prior.length-63)){mcpRuntime.sessions.delete(old.sessionId);mcpRuntime.pendingView?.delete(old.sessionId);}}
      mcpRuntime.sessions.set(key,session);
    }
    execution.documentEpoch=epoch;execution.documentId=activeId;execution.activeDocumentId=activeId;
    return canvasDocumentsExecute(input.operation,args,execution);
  }
  function canvasDocumentsMessageEntries(doc,session,ids) {
    const allowed=new Set(ids),entries=doc.messages.filter(m=>allowed.has(m.id)&&m.bindingKey===session.sessionKey&&m.client===session.client);
    if(entries.length!==allowed.size)throw canvasDocumentsError("MESSAGE_NOT_FOUND","One or more messages do not belong to this conversation.");
    if(entries.some(m=>m.status==="cancelled"))throw canvasDocumentsError("MESSAGE_CANCELLED","The user cancelled this instruction. Do not execute it.");
    return entries;
  }
  function canvasDocumentsAcknowledge(doc,session,ids,status,message) {
    const entries=canvasDocumentsMessageEntries(doc,session,ids);
    for(const entry of entries){entry.status=status;entry.detail=message||"";entry.updatedAt=Date.now();}
    canvasDocumentsSyncExtension(doc);canvasDocumentsRender();return {acknowledged:entries.map(m=>m.id),status};
  }
  async function canvasDocumentsCaptureArtifact(doc,session,args,execution) {
    if(!canvasDocumentsIsActive(doc))throw canvasDocumentsError("CANVAS_NOT_VISIBLE","Show this Canvas before capturing. Its content is retained.",{documentId:doc.id,retryable:true});
    const artifact=session.artifacts.get(args.artifactId);
    if(!artifact)throw canvasDocumentsError("ARTIFACT_NOT_FOUND","Read this session's artifacts and retry.");
    return mcpExecute(artifact.kind?"mcp_capture_primitives":"mcp_capture_widget",args,execution);
  }
  async function canvasDocumentsExecute(name,args,execution) {
    if(name==="mcp_start_session"&&!args.client)args={...args,client:"External AI"};
    if(name==="mcp_find_canvases")return canvasDocumentsFind(args,execution);
    if(name==="mcp_open_canvas")return canvasDocumentsOnce(canvasDocuments.receipts,args.requestId,args,()=>canvasDocumentsOpen(args,execution));
    if(name==="mcp_rename_canvas")return canvasDocumentsOnce(canvasDocuments.receipts,`rename:${args.requestId}`,{operation:name,...args},()=>canvasDocumentsRename(args,execution));
    if(name==="mcp_upload_image_to_document") {
      await canvasDocumentsReady();
      const doc=canvasDocuments.records.get(args.documentId);
      if(!doc||!canvasDocumentsIsActive(doc)||canvasDocuments.switching||snapshotLoadInProgress)throw canvasDocumentsError("CANVAS_NOT_VISIBLE","The exact target document must be open and current for this image upload.");
      if(typeof args.requestId!=="string"||!args.requestId||args.requestId.length>128||! /^[a-f0-9]{64}$/.test(args.inputSha256||""))throw canvasDocumentsError("INVALID_IMAGE","The upload identity is invalid.");
      canvasAgentAssertToolExecution(execution);
      const signature={operation:name,documentId:doc.id,inputSha256:args.inputSha256,originalName:args.originalName};
      return canvasDocumentsOnce(doc.receipts,`raw-image:${args.requestId}`,signature,async()=>{
        const result=await canvasDocumentsUploadImage(doc,{...args,requireActiveDocument:true},execution);
        canvasDocumentsSyncExtension(doc);
        return {...result,documentId:doc.id};
      });
    }
    let session=mcpRuntime.sessions.get(args.sessionId),doc;
    if(name==="mcp_start_session") {
      await canvasDocumentsAwait(()=>canvasDocumentsReady(),execution);
      canvasAgentAssertToolExecution(execution);
      if(args.target==="current"&&(canvasDocuments.switching||snapshotLoadInProgress))throw canvasDocumentsError("CANVAS_BUSY","A Canvas is opening. Retry after it finishes.");
      doc=args.target==="current"?canvasDocuments.records.get(canvasDocuments.activeId):args.documentId?canvasDocuments.records.get(args.documentId):args.sessionKey?[...canvasDocuments.records.values()].find(d=>d.bindings.some(b=>b.key===args.sessionKey&&b.client===(args.client||""))):null;
      let recovery=null;
      if(!doc&&args.documentId) {
        try {
          await canvasDocumentsOpen({documentId:args.documentId,show:args.show===true},execution);
          doc=canvasDocuments.records.get(args.documentId);recovery={restored:true,previousDocumentId:args.documentId};
        } catch(error) {
          if(error.code!=="DOCUMENT_NOT_FOUND"||args.restore===false)throw error;
          const opened=await canvasDocumentsOpen({create:true,requestId:`recover:${args.client||""}:${args.sessionKey||args.sessionId}:${args.documentId}`,title:args.title,show:args.show===true},execution);
          doc=canvasDocuments.records.get(opened.documentId);recovery={restored:false,created:true,previousDocumentId:args.documentId,reason:"DOCUMENT_NOT_FOUND"};
        }
      }
      if(!doc&&!args.documentId&&args.target!=="current"){
        if(session&&!session.closed&&session.client===args.client)doc=canvasDocuments.records.get(session.documentId);
        if(!doc){
          const created=await canvasDocumentsOpen({create:true,requestId:`conversation:${args.client||""}:${args.sessionKey||args.sessionId}`,title:args.title,show:false},execution);doc=canvasDocuments.records.get(created.documentId);
        }
      }
      if(!doc)throw canvasDocumentsError("DOCUMENT_NOT_FOUND",args.target==="current"?"No active Canvas is ready. Wait for the user’s Canvas to finish opening, then retry target:current.":"Open the documentId first, then retry starting the session.");
      if(args.target==="current"&&session&&!session.closed&&session.documentId!==doc.id)throw canvasDocumentsError("BINDING_CONFLICT","This session is bound to another Canvas. Use a distinct attachment sessionKey.",{documentId:session.documentId});
      if(args.target==="current"&&session&&!session.closed&&session.client!==args.client)throw canvasDocumentsError("BINDING_CONFLICT","This session belongs to a different client. Use that client or a distinct attachment sessionKey.");
      canvasAgentAssertToolExecution(execution);
      session=args.target==="current"&&session&&!session.closed?session:canvasDocumentsSession(doc,args);
      if(args.target!=="current")canvasDocumentsApplySessionTitle(doc,session.title);
      execution.documentId=doc.id;execution.activeDocumentId=canvasDocumentsIsActive(doc)?doc.id:null;execution.documentEpoch=canvasDocuments.epoch;
      session.boardObjectId=session.boardObjectId||null;
      mcpRuntime.sessions.set(session.sessionId,session);
      canvasDocumentsSyncExtension(doc);canvasDocumentsRender();
      if(!canvasDocumentsIsActive(doc))await canvasDocumentsPersist(doc,false,execution);
      return {sessionId:session.sessionId,documentId:doc.id,boardObjectId:session.boardObjectId,revision:canvasDocumentsIsActive(doc)?state.userRevision:doc.revision,feedbackCursor:session.feedbackStart,active:canvasDocumentsIsActive(doc),reused:Boolean(session.artifacts.size),...(recovery?{recovery}:{}),progress:{title:session.title,status:session.status,summary:session.summary,steps:session.steps,events:session.events}};
    }
    if(!session||session.closed||session.documentId&&!canvasDocuments.records.has(session.documentId))throw canvasDocumentsError("SESSION_EXPIRED","The session is no longer connected. Reopen its documentId and reconnect, then retry.");
    doc=canvasDocuments.records.get(session.documentId)||canvasDocumentsCurrent();
    execution.documentId=doc.id;execution.activeDocumentId=canvasDocumentsIsActive(doc)?doc.id:null;execution.documentEpoch=canvasDocuments.epoch;
    if(name==="mcp_present_widget")canvasImageAssetsForHtml(args.html,doc);
    if(name==="mcp_present_widget"&&args.presentation?.intent==="inspect")return {...await mcpInspectHtml(args,execution),revision:canvasDocumentsIsActive(doc)?state.userRevision:doc.revision,documentId:doc.id};
    if(name==="mcp_present_widget") {
      const artifact=session.artifacts.get(args.artifactId),object=artifact&&canvasDocumentsObject(doc,artifact.objectId);
      const objects=canvasDocumentsObjects(doc),ids=objects.map(o=>o.item.id);
      if(new Set(ids).size!==ids.length)throw canvasDocumentsError("OBJECT_ID_CONFLICT","This Canvas contains duplicate object identities. Preserve its source and repair the identities before writing.");
      if(object&&[...session.artifacts].some(([id,value])=>id!==args.artifactId&&value.objectId===object.item.id))throw canvasDocumentsError("OBJECT_ID_CONFLICT","Two artifacts refer to the same object. Use a new artifact identity to preserve the existing content.");
      if(object&&(!canvasDocumentsSourceEditable(object)||!canvasDocumentsSourceEditable(object,execution)))throw canvasDocumentsError("READ_ONLY_FILE","Source editing is unavailable for this Widget in the current task. Existing content is preserved.");
    }
    const work=async()=>{
      canvasAgentAssertToolExecution(execution);
      const revisionBefore=canvasDocumentsIsActive(doc)?state.userRevision:doc.revision;
      const noteSourcesBefore=typeof noteCardWidget==='function'?new Map(canvasDocumentsObjects(doc).filter(o=>o.kind==='widget'&&noteCardWidget(o.item)).map(o=>[o.item.id,o.item.copyText])):new Map();
      if(args.completion)canvasDocumentsMessageEntries(doc,session,args.completion.handledMessageIds||[]);
      let result;
      if(name==="mcp_list_files") {
        const path=canvasDocumentsPath(args.path||""),files=canvasDocumentsFilePaths(doc,execution).filter(file=>(!path||file.path===path||file.path.startsWith(path+"/"))&&(!args.region||!file.bounds||intersection(file.bounds,args.region))),offset=args.offset||0,limit=args.limit||60;
        return {documentId:doc.id,entries:files.slice(offset,offset+limit),total:files.length,nextOffset:offset+limit<files.length?offset+limit:null};
      }
      if(name==="mcp_read_file")return canvasDocumentsReadFile(doc,args);
      if(name==="mcp_capture_canvas") {
        if(!canvasDocumentsIsActive(doc))throw canvasDocumentsError("CANVAS_NOT_VISIBLE","Show this Canvas before capturing it, then retry. Its content is retained.",{documentId:doc.id,retryable:true});
        let target=args.target||"viewport",region=args.region;
        if(target==="artifact")return canvasDocumentsCaptureArtifact(doc,session,args,execution);
        if(target==="object"){const object=canvasDocumentsObject(doc,args.objectId);if(!object)throw canvasDocumentsError("OBJECT_NOT_FOUND","The object was removed. List Canvas files and retry.");region=canvasDocumentsBounds(object);target="region";}
        return canvasAgentCapture({target,quality:args.quality||"basic",coordinates:"metadata",...(region?{region:{x:region.x,y:region.y,width:region.w,height:region.h}}:{})},{execution,signal:execution.controller.signal,assertCurrent:()=>canvasAgentAssertToolExecution(execution)});
      }
      if(name==="mcp_patch_file") {
        const path=canvasDocumentsPath(args.path),source=canvasDocumentsFile(doc,path),contentHash=await canvasAgentHash(source);
        if(contentHash!==args.expectedHash)throw canvasDocumentsError("SOURCE_CONFLICT","This file changed after reading. Read it again and retry with its new hash.",{currentHash:contentHash});
        canvasAgentAssertToolExecution(execution);
        const content=globalThis.PenEchoCanvasFilePatch.applyCanvasFilePatch(source,args.patch,path);
        result={...await canvasDocumentsApplyFile(doc,{...args,content},execution),sourcePath:path};
      }
      else if(name==="mcp_edit_canvas")result=await canvasDocumentsEdit(doc,args,execution);
      else if(name==="mcp_upload_image")result=await canvasDocumentsUploadImage(doc,args,execution);
      else if(name==="mcp_place_image")result=await canvasDocumentsPlaceImage(doc,args,execution);
      else if(name==="mcp_inbox") {
        if(args.mode==="ack")result={sessionId:session.sessionId,...canvasDocumentsAcknowledge(doc,session,args.ids,args.status,args.message)};
        else {
          const after=args.messageAfter||0,all=doc.messages.filter(m=>m.bindingKey===session.sessionKey&&m.client===session.client),pending=all.filter(m=>m.cursor>after),messages=pending.slice(0,args.limit||10);
          if(after>doc.messageSequence)throw canvasDocumentsError("INVALID_CURSOR","Message cursor is beyond this Canvas.");
          const feedbackArgs={...args,after:args.feedbackAfter,limit:args.limit||10,capture:args.capture===true};
          const feedback=canvasDocumentsIsActive(doc)?await mcpReadFeedback(session,feedbackArgs,execution):await canvasDocumentsBackground(doc,"mcp_read_feedback",feedbackArgs,execution);
          return {sessionId:session.sessionId,messages:{messages,after,nextCursor:messages.at(-1)?.cursor||after,latestCursor:doc.messageSequence,hasMore:pending.length>messages.length},feedback,documentId:doc.id};
        }
      } else result=canvasDocumentsIsActive(doc)?await mcpExecute(name,args,execution):await canvasDocumentsBackground(doc,name,args,execution);
      if(["mcp_present_widget","mcp_draw","mcp_plot","mcp_patch_file","mcp_edit_canvas","mcp_upload_image","mcp_place_image"].includes(name)) {
        if(typeof noteLibraryUpsertWidget==='function') {
          for(const object of canvasDocumentsObjects(doc))if(object.kind==='widget'&&noteCardWidget(object.item))await noteLibraryUpsertWidget(object.item,{document:{documentId:doc.id,documentTitle:doc.title,locator:doc.locator||null},sourceChanged:noteSourcesBefore.has(object.item.id)&&noteSourcesBefore.get(object.item.id)!==object.item.copyText});
          await noteLibraryPersist();
          canvasAgentAssertToolExecution(execution);
        }
        if((canvasDocumentsIsActive(doc)?state.userRevision:doc.revision)!==revisionBefore&&!doc.unseen){doc.unseen=1;canvasDocumentsRender();}
        result={...result,applied:true};
        if(name==="mcp_present_widget"&&result.objectId) {
          const scene=args.sourceFormat==="penecho-scene+json",sourcePath=`objects/${result.objectId}/${scene?"widget.source":"widget.html"}`;
          const source=canvasDocumentsFile(doc,sourcePath);
          if(source!==(scene?args.copyText:args.html)||canvasDocumentsObjects(doc).filter(o=>o.item.id===result.objectId).length!==1)throw canvasDocumentsError("WRITE_VERIFICATION_FAILED","The stored Widget does not match this write. Read its source before retrying.");
          result={...result,sourcePath,contentHash:await canvasAgentHash(source)};
        }
        if(args.capture===true) {
          try {
            const artifactId=args.artifactId||[...session.artifacts].find(([,a])=>a.objectId===result.objectId)?.[0];
            const captured=artifactId?await canvasDocumentsCaptureArtifact(doc,session,{...args,artifactId},execution):await canvasDocumentsExecute("mcp_capture_canvas",{sessionId:session.sessionId,target:result.objectId?"object":"viewport",objectId:result.objectId,quality:args.quality},execution);
            result={...result,...captured,pixelVerified:true};
          } catch(error) {
            result={...result,pixelVerified:false,captureFailure:{code:error.code||"CAPTURE_FAILED",message:String(error.message),retryTool:"penecho_capture_canvas",retryArguments:{sessionId:session.sessionId,...(args.artifactId?{target:"artifact",artifactId:args.artifactId}:result.objectId?{target:"object",objectId:result.objectId}:{target:"viewport"})}}};
          }
        }
        if(args.completion&&!result.captureFailure) {
          try {
          canvasAgentAssertToolExecution(execution);
          const completion=args.completion;
          // Check again after asynchronous rendering: a user cancellation must remain final.
          canvasDocumentsMessageEntries(doc,session,completion.handledMessageIds||[]);
          const progress={sessionId:session.sessionId,status:completion.status,...(completion.summary!==undefined?{summary:completion.summary}:{})};
          if(canvasDocumentsIsActive(doc))await mcpExecute("mcp_update_session",progress,execution);else await canvasDocumentsBackground(doc,"mcp_update_session",progress,execution);
          canvasAgentAssertToolExecution(execution);
          const ack=canvasDocumentsAcknowledge(doc,session,completion.handledMessageIds||[],completion.status==="waiting"?"received":completion.status,completion.summary);
          result.completion={...completion,handledMessageIds:ack.acknowledged};
          } catch(error) {result.completionFailure={code:error.code||"COMPLETION_FAILED",message:String(error.message)};}
        }
        const pending=doc.messages.filter(m=>m.bindingKey===session.sessionKey&&m.client===session.client&&!["done","cancelled"].includes(m.status));
        let remaining=600;
        result.inboxSummary={messages:pending.slice(0,3).map(m=>{const text=m.text.slice(0,remaining);remaining-=text.length;return {id:m.id,cursor:m.cursor,status:m.status,text,...(text.length<m.text.length?{truncated:true}:{})};}),hasMore:pending.length>3,latestMessageCursor:doc.messageSequence,latestFeedbackCursor:canvasDocumentsIsActive(doc)?mcpRuntime.feedbackSequence:doc.feedbackSequence};
      }
      canvasAgentAssertToolExecution(execution);
      if(!["mcp_inspect_session","mcp_read_feedback"].includes(name)) {
        doc.revision=canvasDocumentsIsActive(doc)?state.userRevision:doc.revision;canvasDocumentsSyncExtension(doc);
      }
      return {...result,documentId:doc.id};
    };
    // Image receipts retain a digest, not another copy of uploaded Base64.
    const receiptArgs={...args,sessionId:JSON.stringify([session.client,session.sessionKey,doc.id]),operation:name,...(["mcp_upload_image","mcp_place_image"].includes(name)?{source:await canvasAgentHash(args.source)}:{})};
    const result=await canvasDocumentsOnce(doc.receipts,args.requestId,receiptArgs,work);
    if(!canvasDocumentsIsActive(doc)&&!["mcp_list_files","mcp_read_file","mcp_inbox","mcp_inspect_session","mcp_read_feedback"].includes(name))await canvasDocumentsPersist(doc,false,execution);
    const normalize=value=>Array.isArray(value)?value.map(normalize):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,key==="sessionId"?session.sessionId:normalize(entry)])):value;
    return normalize(result);
  }
  function canvasDocumentsWidgetAction(widget,message) {
    if(typeof message.text!=="string"||!message.text.trim()||message.text.length>4000)return;
    const doc=canvasDocumentsCurrent(),session=[...mcpRuntime.sessions.values()].find(s=>s.documentId===doc.id&&!s.closed&&s.sessionKey&&[...s.artifacts.values()].some(a=>a.objectId===widget.id));
    if(!session)return;
    const text=message.text.trim(),previous=doc.messages.at(-1);
    if(previous?.objectIds?.includes(widget.id)&&previous.text===text&&Date.now()-previous.createdAt<800)return;
    if(doc.messages.filter(m=>!["done","cancelled"].includes(m.status)).length>=100){canvasDocumentsReport(canvasDocumentsCopy("The external inbox is full. Resolve pending instructions and retry.","外部待办已满，请先处理待办后重试。"));return;}
    canvasDocumentsMakeInboxRoom(doc);
    const entry={id:canvasDocumentsId(),cursor:++doc.messageSequence,bindingKey:session.sessionKey,client:session.client,text,objectIds:[widget.id],region:canvasDocumentsBounds({item:widget}),status:"queued",source:"widget",action:String(message.action||"choice").slice(0,80),createdAt:Date.now()};doc.messages.push(entry);doc.selectedMessageId=entry.id;
    canvasDocumentsSyncExtension(doc);canvasDocumentsRender();
  }
  function canvasDocumentsMakeInboxRoom(doc) {
    while(doc.messages.length>=100){const index=doc.messages.findIndex(m=>["done","cancelled"].includes(m.status));if(index<0)break;doc.messages.splice(index,1);}
  }
  function canvasDocumentsSelectedMessage(doc) {return doc.messages.find(m=>m.id===doc.selectedMessageId)||doc.messages.at(-1);}
