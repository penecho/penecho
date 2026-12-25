// Running a tool Codex asks for.
import { isDeepStrictEqual } from 'node:util'
import { CANVAS_MUTATION_TOOLS } from '../../tool-batch.mjs'
import { boundedText, redactPublicProjectValue } from '../../runtime.mjs'
import { CODEX_MODEL_IMAGE_REQUEST_POLICY } from '../limits.mjs'
import { nativeToolContentItems } from '../captures.mjs'
import { safeError } from '../messages.mjs'
import { raceAbortableExecution } from '../process.mjs'

export default class ToolCalls {
  captureNativeToolRequest(session, params) {
    const active = session.active
    if (String(params?.threadId || '') !== String(session.threadId) || !active || !active.turnId
      || String(params.turnId || '') !== active.turnId) {
      throw new Error('Codex dynamic tool call does not match the active turn.')
    }
    return { active, turnId:String(params.turnId), params }
  }

  parseNativeToolRequest(request) {
    const { active, turnId, params }=request
    const namespace = params.namespace === undefined ? 'penecho' : String(params.namespace || '')
    const name = String(params.tool || params.name || '')
    if (!name || name.length > 200) throw new Error('Codex dynamic tool name is invalid.')
    if (namespace !== 'penecho') throw new Error('Codex dynamic tool namespace is unavailable.')
    let args = params.arguments
    if (typeof args === 'string') {
      if (!args.trim()) args = {}
      else {
        try { args = JSON.parse(args) }
        catch { throw new Error(`Codex dynamic tool ${name} arguments are invalid JSON.`) }
      }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(`Codex dynamic tool ${name} arguments must be an object.`)
    const callId = String(params.callId || '')
    if (!callId || callId.length > 256) throw new Error('Codex dynamic tool call id is invalid.')
    if (active.callIds.has(callId)) throw new Error('Codex dynamic tool call id was already used.')
    return { active, turnId, callId, name, args }
  }

  async admitNativeToolRequest(session, request, batch, underlyingCall = null) {
    const {active}=request,callId=String(request.params?.callId||'')
    if(session.disposed||session.active!==active||active.settled)throw new Error('Codex Native PenEcho Agent turn changed during tool admission.')
    const matched=underlyingCall||this.nativeToolMatch(batch,request),rawCall=matched?.rawCall
    if(batch.turnId!==request.turnId||!rawCall){
      const message='Codex dynamic tool call does not match its raw model response boundary.'
      this.traceNativeDecisionRejection(session,batch,'CODEX_NATIVE_TOOL_RESPONSE_BOUNDARY_MISMATCH',message,{callMatched:false,dynamicRequest:request.params})
      throw new Error(message)
    }
    if(matched.state==='admitted'){
      const message='Codex dynamic tool call attempted to reuse an already admitted raw model response item.'
      session.traceDecisionProtocol?.({
        kind:'decision-rejected',code:'CODEX_NATIVE_RAW_RESPONSE_ITEM_ALREADY_ADMITTED',message,
        details:{dynamicRequest:request.params,itemId:rawCall.itemId,callId:rawCall.callId,aliases:rawCall.aliases,underlyingToolName:matched.name},
      })
      throw new Error(message)
    }
    matched.state='admitted'
    rawCall.admitted=true
    if(batch.admissionError){
      if(callId&&callId.length<=256)active.callIds.add(callId)
      const message=`PenEcho Agent decision rejected: ${batch.admissionError.message} The entire decision was rejected before execution; no Canvas tool ran. Return corrected direct JSON tool calls.`
      this.traceNativeDecisionRejection(session,batch,batch.admissionError.code,message)
      return {success:false,contentItems:[{type:'inputText',text:message}]}
    }
    if(batch.count<1){
      const message='Codex dynamic tool call has no unique raw model response boundary.'
      this.traceNativeDecisionRejection(session,batch,'CODEX_NATIVE_TOOL_CALL_NOT_UNIQUE',message)
      throw new Error(message)
    }
    if(!batch.canvasDecisionBatch){
      const parsed=this.parseNativeToolRequest(request)
      if(parsed.name!==matched.name)throw new Error('Dynamic tool name differs from the admitted model decision.')
      active.callIds.add(parsed.callId)
      return this.executeNativeToolRequest(session,parsed)
    }
    // Requests can arrive out of order. Wait before joining the session queue,
    // otherwise a later call could hold that queue while awaiting its predecessor.
    try{
      const parsed=this.parseNativeToolRequest(request)
      if(parsed.name!==matched.name)throw new Error('Dynamic tool name differs from the admitted model decision.')
      if(!batch.callbackOrdered){
        const rawArgs=typeof rawCall.arguments==='string'?JSON.parse(rawCall.arguments):rawCall.arguments
        if(!isDeepStrictEqual(parsed.args,rawArgs))throw new Error('Dynamic tool arguments differ from the admitted model decision.')
      }
      active.callIds.add(parsed.callId)
      if(!batch.callbackOrdered)await raceAbortableExecution(matched.predecessor,active.inputController.signal,'Canvas batch cancelled.')
      if(active.settled)throw new Error('Canvas batch turn already ended.')
      return await this.executeNativeToolRequest(session,{...parsed,canvasDecisionBatch:batch.canvasDecisionBatch})
    }catch(error){batch.canvasDecisionBatch.failed=true;throw error}
    finally{matched.complete()}
  }

  rejectNativeToolAdmission(active, error) {
    if(!active)return
    for(const entries of active.pendingToolAdmissions.values())for(const entry of entries)entry.reject(error)
    active.pendingToolAdmissions.clear()
    active.rawDecisionBatches.clear()
    active.sealedDecisionBatches.length=0
    active.rawDecisionCalls.length=0
  }

  async executeNativeToolRequest(session, request) {
    const {active,turnId,callId,name,args}=request,tool=session.native.tool(name)
    if (!tool) throw new Error(`Codex dynamic tool ${name || '(missing)'} is unavailable.`)
    this.recordNativeActivity(active, 'tool/request')
    active.activityDiagnostics?.tool('queued')
    active.activityDiagnostics?.phase('tool-queued')
    const lifecycle = session.lifecycle
    const toolStillActive = () => !session.disposed && session.lifecycle === lifecycle && session.active === active && active.turnId === turnId
    let concludesTurn=false
    const execution = session.toolQueue.then(async () => {
      if (!toolStillActive()) throw new Error('Codex Native PenEcho Agent session or turn changed during tool execution.')
      active.activityDiagnostics?.tool('executing')
      active.activityDiagnostics?.phase('tool-executing')
      const controller = new AbortController()
      const timeoutMs = Math.max(1_000, Number(tool.timeoutMs) || 45_000)
      const timer = setTimeout(() => controller.abort(new Error(`PenEcho tool ${name} timed out.`)), timeoutMs)
      session.toolAborts.set(callId, controller)
      this.emitPublicEvent(session, { kind:'tool_call', turn:session.turnNumber, callId, name, arguments:redactPublicProjectValue(args, session) })
      try {
        const value = await raceAbortableExecution(
          Promise.resolve().then(() => tool.execute(args, { callId, signal:controller.signal, canvasDecisionBatch:request.canvasDecisionBatch, concludeTurn:()=>{concludesTurn=true} })),
          controller.signal,
          `PenEcho tool ${name} timed out.`,
        )
        if (!toolStillActive()) throw new Error('Codex Native PenEcho Agent session or turn changed during tool execution.')
        session.native.recordToolResult({ isError:false, value })
        const contentItems=await nativeToolContentItems({
          name,
          value,
          renderedBlocks:tool.output.render(args, value) || [],
          readImageRequest:(attachment, policy, signal) => this.attachments.readImageRequest(attachment, policy, signal),
          imagePolicy:CODEX_MODEL_IMAGE_REQUEST_POLICY,
          signal:controller.signal,
        })
        if (!toolStillActive()) throw new Error('Codex Native PenEcho Agent session or turn changed during tool execution.')
        if (!contentItems.length) contentItems.push({ type:'inputText', text:'PenEcho tool completed.' })
        const resultText=value?.terminal===true?boundedText(String(value.message||'PenEcho Agent stopped the current turn.'),2_000):'PenEcho tool completed.'
        this.emitPublicEvent(session, { kind:'tool_result', turn:session.turnNumber, callId, text:resultText,
          error:value?.terminal===true&&value?.code==='CANVAS_BUSY'?{code:value.code,message:resultText,details:value.details}:null })
        const response={ success:true, contentItems }
        active.activityDiagnostics?.tool('result-ready')
        active.activityDiagnostics?.phase('tool-result-ready')
        if(concludesTurn)this.concludeNativeTurnAfterTool(session,active,value)
        return response
      } catch (error) {
        if(request.canvasDecisionBatch&&CANVAS_MUTATION_TOOLS.has(name))request.canvasDecisionBatch.failed=true
        if (toolStillActive()) session.native.recordToolResult({ isError:true, error })
        const text = boundedText(redactPublicProjectValue(safeError(error, `PenEcho tool ${name} failed.`), session), 2_000)
        if (toolStillActive()) this.emitPublicEvent(session, { kind:'tool_result', turn:session.turnNumber, callId, text, error:{ code:'CODEX_TOOL_FAILED', message:text } })
        active.activityDiagnostics?.tool('result-ready')
        active.activityDiagnostics?.phase('tool-result-ready')
        return { success:false, contentItems:[{ type:'inputText', text }] }
      } finally {
        clearTimeout(timer)
        session.toolAborts.delete(callId)
      }
    })
    session.toolQueue = execution.catch(() => {})
    return execution
  }

  async handleServerRequest(session, id, method, params) {
    if (session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    if (method === 'item/tool/call') {
      const active=session.active
      if (active?.activityDiagnosticRequestIds && active.activityDiagnosticRequestIds.size < 64) active.activityDiagnosticRequestIds.add(id)
      active?.activityDiagnostics?.tool('received')
      active?.activityDiagnostics?.phase('awaiting-tool-admission')
    }
    session.traceDecisionProtocol?.({kind:'native-server-request',requestId:id,method,params})
    if (method !== 'item/tool/call') {
      const message=`PenEcho refused Codex app-server request ${method}.`
      session.traceDecisionProtocol?.({kind:'decision-rejected',code:'CODEX_NATIVE_SERVER_REQUEST_UNAVAILABLE',message,details:{method:boundedText(method,128)}})
      this.invalidateSession(session, new Error(message)).catch(() => {})
      throw new Error(message)
    }
    let request
    try{request=this.captureNativeToolRequest(session,params)}catch(error){
      session.traceDecisionProtocol?.({
        kind:'decision-rejected',code:'CODEX_NATIVE_TOOL_REQUEST_INVALID',message:safeError(error),
        details:{method:'item/tool/call',hasCallId:Boolean(params?.callId)},
      })
      throw error
    }
    const active=request.active,callId=String(params?.callId||'')
    if(!callId||callId.length>256)throw new Error('Codex dynamic tool call id is invalid.')
    const sealed=active.rawDecisionBatches.get(callId)
    if(sealed){
      const match=this.nativeToolMatch(sealed,request),settled=this.nativeToolMatch(sealed,request,true)
      if(match)return this.admitNativeToolRequest(session,request,sealed,match)
      if(settled)throw new Error('Codex dynamic tool call attempted to reuse an already admitted raw model response item.')
    }
    for(const batch of active.sealedDecisionBatches){
      const match=this.nativeToolMatch(batch,request)
      if(match)return this.admitNativeToolRequest(session,request,batch,match)
    }
    const dynamicName=String(params?.tool||params?.name||''),pendingRawMatch=active.rawDecisionCalls.some(call=>
      call.aliases.includes(callId)||call.name==='exec'&&call.underlyingToolNames.includes(dynamicName)
    )
    if(!pendingRawMatch&&active.rawBoundaryCount>0){
      const message='Codex dynamic tool call arrived without a matching raw model response item.'
      session.traceDecisionProtocol?.({
        kind:'decision-rejected',code:'CODEX_NATIVE_RAW_RESPONSE_ITEM_MISSING',message,
        details:{
          pendingRawToolCallCount:active.rawDecisionCalls.length,
          dynamicRequest:params,
          rawCalls:active.rawDecisionCalls.map(call=>({
            itemId:call.itemId,
            callId:call.callId,
            name:call.name,
            namespace:call.namespace,
            arguments:call.arguments,
            aliases:call.aliases,
            underlyingToolNames:call.underlyingToolNames,
          })),
        },
      })
      throw new Error(message)
    }
    return new Promise((resolve,reject)=>{
      const entries=active.pendingToolAdmissions.get(callId)||[]
      entries.push({request,resolve,reject})
      active.pendingToolAdmissions.set(callId,entries)
      active.activityDiagnostics?.phase('awaiting-tool-admission')
    })
  }
}
