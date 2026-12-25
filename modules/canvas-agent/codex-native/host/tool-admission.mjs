// Which tool calls of Codex are let through, and when.
import { createCanvasDecisionBatch, MAX_CANVAS_DECISION_TOOLS } from '../../tool-batch.mjs'
import { boundedText } from '../../runtime.mjs'

export default class ToolAdmission {
  nativeToolMatch(batch, request, includeSettled = false) {
    const callId=String(request?.params?.callId||''),name=String(request?.params?.tool||request?.params?.name||'')
    return batch?.underlyingCalls?.find(candidate=>(includeSettled||candidate.state==='open')&&(
      candidate.rawCall.aliases.includes(callId)
      || candidate.rawCall.name==='exec'&&candidate.name===name
    ))||null
  }

  settleNativeToolAdmission(session, entry, batch, underlyingCall) {
    underlyingCall.state='reserved'
    Promise.resolve().then(()=>this.admitNativeToolRequest(session,entry.request,batch,underlyingCall)).then(entry.resolve,entry.reject)
  }

  settlePendingNativeToolAdmissions(session, active, batch) {
    for(const [callId,entries] of [...active.pendingToolAdmissions]){
      for(const entry of entries){
        const match=this.nativeToolMatch(batch,entry.request)
        if(match)this.settleNativeToolAdmission(session,entry,batch,match)
        else{
          const settled=this.nativeToolMatch(batch,entry.request,true),duplicate=settled&&settled.rawCall.aliases.includes(String(entry.request?.params?.callId||'')),
            message=duplicate?'Codex dynamic tool call attempted to reuse an already admitted raw model response item.':'Codex dynamic tool call does not match the tool encoded by its raw model response boundary.'
          session.traceDecisionProtocol?.({kind:'decision-rejected',code:duplicate?'CODEX_NATIVE_RAW_RESPONSE_ITEM_ALREADY_ADMITTED':'CODEX_NATIVE_TOOL_RESPONSE_BOUNDARY_MISMATCH',message,details:{dynamicRequest:entry.request.params,responseId:batch.responseId,underlyingToolNames:batch.underlyingCalls.map(call=>call.name)}})
          entry.reject(new Error(message))
        }
      }
      active.pendingToolAdmissions.delete(callId)
    }
  }

  expireUncalledNativeToolBoundaries(session, active) {
    for(const batch of active.sealedDecisionBatches){
      const expired=batch.underlyingCalls.filter(call=>call.state==='open')
      if(!expired.length)continue
      for(const call of expired)call.state='expired'
      for(const alias of batch.aliases)if(active.rawDecisionBatches.get(alias)===batch)active.rawDecisionBatches.delete(alias)
      session.traceDecisionProtocol?.({kind:'native-response-boundary-expired',responseId:boundedText(batch.responseId,256)||null,uncalledToolNames:expired.map(call=>call.name)})
    }
  }

  sealNativeToolDecision(session, active, params) {
    const rawCalls=active.rawDecisionCalls.splice(0),calls=rawCalls,
      underlyingCalls=calls.flatMap(rawCall=>rawCall.underlyingToolNames.map((name,index)=>({rawCall,name,index,state:'open'}))),
      aliases=new Set(calls.flatMap(call=>call.aliases)),batch={
      turnId:active.turnId,
      responseId:String(params?.responseId||''),
      count:underlyingCalls.length,
      wrapperCount:calls.length,
      calls,
      underlyingCalls,
      aliases,
      rejectionTraced:false,
    }
    if(batch.count>1){
      batch.canvasDecisionBatch=createCanvasDecisionBatch(session)
      // The installed CLI can still wrap dynamic tools in exec even when Code
      // Mode is disabled. Its actual callbacks supply resolved JSON arguments;
      // do not evaluate or parse the JavaScript wrapper in the PenEcho host.
      batch.callbackOrdered=calls.length===1&&calls[0].name==='exec'
      let predecessor=Promise.resolve()
      for(const call of underlyingCalls){
        call.predecessor=predecessor
        predecessor=new Promise(resolve=>{call.complete=resolve})
      }
      try{
        if(batch.count>MAX_CANVAS_DECISION_TOOLS)throw Object.assign(new Error(`A decision supports at most ${MAX_CANVAS_DECISION_TOOLS} calls.`),{code:'CANVAS_TOOL_BATCH_LIMIT'})
        const ids=new Set()
        for(const call of calls){
          if(call.name==='exec'){
            if(!batch.callbackOrdered)throw Object.assign(new Error('Do not mix wrapper and direct tool batches; return direct tool calls.'),{code:'CANVAS_TOOL_BATCH_WRAPPER'})
            for(const name of call.underlyingToolNames)if(!session.native.tool(name))throw Object.assign(new Error(`Unavailable tool: ${name}.`),{code:'CANVAS_TOOL_UNAVAILABLE'})
            continue
          }
          if(call.namespace!==null&&call.namespace!=='penecho')throw new Error('Tool namespace is unavailable.')
          if(!session.native.tool(call.name))throw Object.assign(new Error(`Unavailable tool: ${call.name}.`),{code:'CANVAS_TOOL_UNAVAILABLE'})
          if(!call.aliases.length||call.aliases.some(id=>ids.has(id)))throw new Error('Tool call IDs must be nonempty and unique.')
          call.aliases.forEach(id=>ids.add(id))
          const args=typeof call.arguments==='string'?JSON.parse(call.arguments):call.arguments
          if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('Tool arguments must be a JSON object.')
        }
      }catch(error){batch.admissionError={code:error.code||'CANVAS_TOOL_ARGUMENTS_INVALID',message:error.message}}
    }
    active.rawBoundaryCount++
    active.sealedDecisionBatches.push(batch)
    session.traceDecisionProtocol?.({
      kind:'native-response-boundary',
      responseId:boundedText(batch.responseId,256)||null,
      toolCallCount:batch.count,
      wrapperCallCount:batch.wrapperCount,
      recognizedCallIdCount:calls.filter(call=>call.aliases.length).length,
      recognizedAliasCount:aliases.size,
      rawCalls:rawCalls.map(call=>({itemId:call.itemId,callId:call.callId,name:call.name,namespace:call.namespace,arguments:call.arguments,aliases:call.aliases,underlyingToolNames:call.underlyingToolNames})),
    })
    for(const alias of aliases)active.rawDecisionBatches.set(alias,batch)
    this.settlePendingNativeToolAdmissions(session,active,batch)
  }
}
