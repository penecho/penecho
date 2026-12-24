// Sending what the person asked, also into a turn that is running.
import { randomUUID } from 'node:crypto'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import { DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS, canvasAgentTimeoutSeconds, createCanvasAgentModelTimeout } from '../../../../packages/agent-core/model-timeout.mjs'
import { CANVAS_AGENT_MAX_TURN_ATTACHMENTS, admitInitialCanvasState, boundedText, canvasAgentHandwritingAdmissionDiagnostic, clearCanvasAgentTurnFiles, discardCanvasAgentTurnFiles, freshCanvasAgentTurnBudget, freshVisualExplainerBudget, freshVisualExplorerBudget, normalizeCanvasAgentTurnFileIds, prepareCanvasAgentTurnFiles, redactPublicProjectValue, requestTraceConnection, resolveCanvasAgentRequestEffort } from '../../runtime.mjs'
import { CODEX_MODEL_IMAGE_REQUEST_POLICY, MAX_BACKLOG } from '../limits.mjs'
import { codexNativeResetRequired, safeError } from '../messages.mjs'

export default class Submit {
  async admitUserImages(session, images) {
    if (!Array.isArray(images) || images.length > 5) throw new Error('PenEcho Agent accepts at most five images per message.')
    const imageAttachments = images.length ? await admitEncodedImages(this.attachments, images) : []
    if (this.conversationTrace) images.forEach((image,index)=>{
      const diagnostic=canvasAgentHandwritingAdmissionDiagnostic(image,imageAttachments[index])
      if (diagnostic) this.traceImageDebug(session,diagnostic)
    })
    const nextAttachmentRefs = new Map(session.attachmentRefs)
    for (const attachment of imageAttachments) nextAttachmentRefs.set(String(attachment.attachmentId), attachment)
    const attachmentBytes = [...nextAttachmentRefs.values()].reduce((total, attachment) => total + Number(attachment.bytes || 0), 0)
    if (nextAttachmentRefs.size > 100 || attachmentBytes > 100 * 1024 * 1024) throw new Error('PenEcho Agent attachment capacity is exhausted. Start a new conversation before attaching more images.')
    for (const attachment of imageAttachments) session.attachmentRefs.set(String(attachment.attachmentId), attachment)
    return imageAttachments
  }

  hostReferencesFor(session, imageAttachments, references, initialCanvasState) {
    const turnDigest=initialCanvasState?.reference?.digest||session.stateDigest
    const authoritativeObjects = new Map((Array.isArray(turnDigest?.objects) ? turnDigest.objects : []).map(object => [String(object?.id || ''), object]))
    const selectedIds = Array.isArray(references?.objectIds) ? references.objectIds.map(String).slice(0, 20) : []
    const region = references?.region && typeof references.region === 'object' ? {
      x:Number(references.region.x), y:Number(references.region.y), width:Number(references.region.width), height:Number(references.region.height),
    } : null
    const canvasWidth = Number(turnDigest?.canvas?.width), canvasHeight = Number(turnDigest?.canvas?.height)
    const validRegion = region && Object.values(region).every(Number.isFinite) && region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0
      && region.x + region.width <= canvasWidth && region.y + region.height <= canvasHeight ? region : null
    return {
      revision:Number.isSafeInteger(turnDigest?.revision) ? turnDigest.revision : null,
      viewRevision:Number.isSafeInteger(turnDigest?.viewRevision) ? turnDigest.viewRevision : null,
      objects:selectedIds.map(id => authoritativeObjects.get(id)).filter(Boolean),
      ...(validRegion ? { region:validRegion } : {}),
      ...(initialCanvasState ? { initialCanvasState:initialCanvasState.reference } : {}),
      attachments:imageAttachments.map(attachment => ({
        attachmentId:String(attachment.attachmentId), mediaType:attachment.mediaType,
        width:attachment.width, height:attachment.height, name:attachment.name || '',
      })),
    }
  }

  async modelInput(session, prompt, hostReferences, attachments, signal = new AbortController().signal) {
    const input = [
      { type:'text', text:prompt },
      ...(session.continuity ? [{ type:'text', text:`\n${session.continuity}` }] : []),
      { type:'text', text:`\n<penecho_host_references>${JSON.stringify(hostReferences)}</penecho_host_references>` },
    ]
    for (const attachment of attachments) {
      const stored = await this.attachments.readImageRequest(attachment, CODEX_MODEL_IMAGE_REQUEST_POLICY, signal)
      const mediaType = stored.ref?.mediaType || stored.mediaType
      input.push({ type:'image', url:`data:${mediaType};base64,${Buffer.from(stored.data).toString('base64')}` })
    }
    return input
  }

  additionalContextFor(session) {
    return Object.fromEntries(session.native.turnAdditionalContext().map(context => [
      context.key || context.name.replace(/[^a-zA-Z0-9_-]/g, '_'),
      { kind:context.kind, value:context.value },
    ]))
  }

  async submit(session, text, steer = false, images = [], references = {}, initialState = null, fileIds = [], canvasTitleNeeded = false, reasoningEffort = 'config') {
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    if (session.interruptPromise) await session.interruptPromise
    if (session.recoveryPromise) await session.recoveryPromise
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    const prompt = boundedText(text, 40_000).trim()
    if (!prompt) throw new Error('Enter a message for PenEcho Agent.')
    const requestEffort=resolveCanvasAgentRequestEffort(session.connection,reasoningEffort)
    const normalizedFileIds=normalizeCanvasAgentTurnFileIds(fileIds,Array.isArray(images)?images.length:0)
    if (steer) return this.runSteer(session, prompt, images, references, initialState, normalizedFileIds, canvasTitleNeeded)
    const operation = session.turnQueue.then(() => this.runSubmit(session, text, steer, images, references, initialState, normalizedFileIds, canvasTitleNeeded, requestEffort))
    session.turnQueue = operation.catch(() => {})
    return operation
  }

  async runSteer(session, prompt, images = [], references = {}, initialState = null, fileIds = [], canvasTitleNeeded = false) {
    const active = session.active
    if (!active || !active.turnId) throw new Error('No active Codex Native PenEcho Agent turn is available to steer.')
    if (!session.process?.alive || !session.threadId) throw new Error('Codex Native PenEcho Agent thread is unavailable.')
    const initialCanvasState = await admitInitialCanvasState(session, this.attachments, initialState)
    const imageAttachments = await this.admitUserImages(session, images)
    const preparedTurnFiles=await prepareCanvasAgentTurnFiles(session,this.resolveProject,fileIds,images.length), previousTurnFiles=Array.isArray(session.turnFiles)?session.turnFiles:[],
      addedTurnFiles=preparedTurnFiles.filter(file=>!previousTurnFiles.some(previous=>previous.id===file.id)), duplicateTurnFiles=preparedTurnFiles.filter(file=>previousTurnFiles.some(previous=>previous.id===file.id)),
      nextTurnFiles=[...previousTurnFiles,...addedTurnFiles]
    await discardCanvasAgentTurnFiles(duplicateTurnFiles)
    if(nextTurnFiles.length+images.length>CANVAS_AGENT_MAX_TURN_ATTACHMENTS){await discardCanvasAgentTurnFiles(addedTurnFiles);throw new Error('PenEcho Agent accepts at most five files and images per active turn.')}
    session.turnFiles=nextTurnFiles
    if (session.active !== active || active.inputController.signal.aborted) {
      session.turnFiles=previousTurnFiles
      await discardCanvasAgentTurnFiles(addedTurnFiles)
      throw new Error('No active Codex Native PenEcho Agent turn is available to steer.')
    }
    const hostReferences = this.hostReferencesFor(session, imageAttachments, references, initialCanvasState)
    const previousCanvasTurnBudget = session.canvasTurnBudget, previousVisualExplainerBudget = session.visualExplainerBudget, previousVisualExplorerBudget = session.visualExplorerBudget,
      previousWidgetPatchAttempts = session.widgetPatchAttempts, previousTurnReferences = session.turnReferences,previousCanvasTitleRequested=session.canvasTitleRequested,
      previousActiveTitleRequested=active.titleRequested
    session.turnReferences = hostReferences
    session.canvasTurnBudget = freshCanvasAgentTurnBudget()
    session.visualExplainerBudget = freshVisualExplainerBudget()
    session.visualExplorerBudget = freshVisualExplorerBudget()
    if (initialCanvasState?.empty) session.visualExplorerBudget.authoritativeEmptyRevision = Number(initialCanvasState.reference?.digest?.revision)
    session.widgetPatchAttempts = new Map()
    active.titleRequested ||= canvasTitleNeeded===true
    session.canvasTitleRequested=active.titleRequested
    try {
      const input = await this.modelInput(session, prompt, hostReferences, [
        ...(initialCanvasState?.attachment ? [initialCanvasState.attachment] : []), ...imageAttachments,
      ], active.inputController.signal)
      if (session.active !== active || active.inputController.signal.aborted) throw new Error('No active Codex Native PenEcho Agent turn is available to steer.')
      this.emitPublicEvent(session, { kind:'user_message', turn:session.turnNumber, text:redactPublicProjectValue(prompt, session) })
      await session.process.request('turn/steer', {
        threadId:session.threadId,
        expectedTurnId:active.turnId,
        input,
        additionalContext:this.additionalContextFor(session),
      })
      return { output:'', usage:active.usage, steered:true }
    } catch (error) {
      session.turnFiles=previousTurnFiles
      await discardCanvasAgentTurnFiles(addedTurnFiles)
      session.turnReferences = previousTurnReferences
      session.canvasTurnBudget = previousCanvasTurnBudget
      session.visualExplainerBudget = previousVisualExplainerBudget
      session.visualExplorerBudget = previousVisualExplorerBudget
      session.widgetPatchAttempts = previousWidgetPatchAttempts
      session.canvasTitleRequested=previousCanvasTitleRequested
      active.titleRequested=previousActiveTitleRequested
      throw error
    }
  }

  async runSubmit(session, text, steer = false, images = [], references = {}, initialState = null, fileIds = [], canvasTitleNeeded = false, requestEffort = resolveCanvasAgentRequestEffort(session?.connection)) {
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    const prompt = boundedText(text, 40_000).trim()
    if (!prompt) throw new Error('Enter a message for PenEcho Agent.')
    if (session.active) throw new Error('A Codex Native PenEcho Agent turn is already active.')
    const inputController = new AbortController()
    let active
    const turnPromise = new Promise((resolve, reject) => {
      active = {
        usageRequestId:randomUUID(),usageStartedAt:Date.now(),usageBaseline:session.reportedUsageTotal || {},
        turnId:null, text:'', usage:null, settled:false, callIds:new Set(), compactionEmitted:false, inputController, resolve, reject,
        rawDecisionCalls:[], rawDecisionBatches:new Map(), sealedDecisionBatches:[], rawBoundaryCount:0, pendingToolAdmissions:new Map(), responseTextStart:0,
        completedResponseMessages:[],titleRequested:canvasTitleNeeded===true,canvasTitleCandidate:'',effort:requestEffort.effective,
        activityDiagnostics:session.nativeActivityDiagnostics?.beginTurn({turnNumber:session.turnNumber+1}) || null,
        activityDiagnosticRequestIds:session.nativeActivityDiagnostics ? new Set() : null,
        activitySummaryTraced:false,
        emitEnd:(reason, error = null) => {
          if (active.settled) return
          active.activityDiagnostics?.phase('turn-ending')
          this.traceNativeActivitySummary(session,active,reason)
          active.settled = true
          if(this.onModelUsage) {
            const total=active.usage?.total,usage=total ? Object.fromEntries(['inputTokens','cachedInputTokens','cacheWriteInputTokens','outputTokens'].map(key=>{
              const value=total[key],previous=active.usageBaseline[key] ?? 0;
              return [key,Number.isSafeInteger(value)&&value>=previous?value-previous:null];
            })) : null;
            try { Promise.resolve(this.onModelUsage({requestId:active.usageRequestId,connectionId:session.connectionId,connectionName:session.connection?.name || 'Codex CLI',model:session.model || 'default',createdAt:active.usageStartedAt,completedAt:Date.now(),status:reason==='completed'?'succeeded':reason==='cancelled'||reason==='interrupted'?'cancelled':'failed',usage,usageFormat:'openai'})).catch(()=>{}); } catch {}
          }
          active.timeout?.clear()
          this.rejectNativeToolAdmission(active, error || new Error('Codex Native PenEcho Agent turn ended during tool admission.'))
          active.activityDiagnosticRequestIds?.clear()
          if (session.active === active) session.active = null
          active.activityDiagnostics?.close()
          const event = error
            ? { kind:'turn_end', turn:session.turnNumber, reason:{ kind:reason, error:{ code:'CODEX_NATIVE_FAILED', message:safeError(error) } } }
            : { kind:'turn_end', turn:session.turnNumber, reason:{ kind:reason },...(reason==='completed'&&active.titleRequested&&active.canvasTitleCandidate?{canvasTitle:active.canvasTitleCandidate}:{}) }
          session.canvasTitleRequested=false
          session.backlog.push(event)
          if (session.backlog.length > MAX_BACKLOG) session.backlog.splice(0, session.backlog.length - MAX_BACKLOG)
          this.logConversation(session, 'event', event)
          this.traceConversation(session, 'event', event)
          this.send(session, 'session_event', event)
          if (error) reject(error)
          else resolve({ output:redactPublicProjectValue(active.text.trim(), session), usage:active.usage })
        },
        fail:(error, reason = 'error') => {
          active.inputController.abort(error)
          active.emitEnd(reason, new Error(safeError(error)))
        },
        succeed:() => active.emitEnd('completed'),
      }
    })
    turnPromise.catch(() => {})
    session.active = active
    session.requestTraceConnection={
      ...requestTraceConnection(requestEffort.selected==='config'?session.connection:{...session.connection,effort:requestEffort.effective},session.model),
      executable:'codex',
    }
    session.canvasTitleRequested=active.titleRequested
    session.turnNumber += 1
    this.emitPublicEvent(session, { kind:'user_message', turn:session.turnNumber, text:redactPublicProjectValue(prompt, session) })
    this.emitPublicEvent(session, { kind:'turn_start', turn:session.turnNumber })
    this.send(session, 'agent_status', { status:'running' })

    let previousCanvasTurnBudget, previousVisualExplainerBudget, previousVisualExplorerBudget, previousWidgetPatchAttempts, budgetsChanged = false, pendingTurnFiles=[], initialCanvasState=null
    const assertActive = () => {
      if (session.disposed || session.active !== active || inputController.signal.aborted) {
        throw inputController.signal.reason instanceof Error
          ? inputController.signal.reason
          : new Error('Codex Native PenEcho Agent turn is no longer active.')
      }
    }
    try {
      // Freeze the send-time Canvas before provider startup can allow later state_sync frames to replace the live digest.
      initialCanvasState = await admitInitialCanvasState(session, this.attachments, initialState)
      assertActive()
      await this.ensureStarted(session)
      active.usageBaseline = session.reportedUsageTotal || {}
      assertActive()
      if (!session.process?.alive || !session.threadId) throw codexNativeResetRequired('Codex Native PenEcho Agent thread is unavailable.')
      const timeoutController = new AbortController()
      active.timeout = createCanvasAgentModelTimeout(
        timeoutController,
        Math.max(1_000, Number(this.modelTimeoutMs?.(session.connectionId)) || DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS),
        {
          reasonFor:(_kind, limitMs) => {
            this.traceNativeActivitySummary(session,active,'timeout')
            return Object.assign(new Error(`Codex CLI PenEcho Agent turn timed out after ${canvasAgentTimeoutSeconds(limitMs)} seconds without activity. The conversation is preserved; send another message to continue.`), { name:'TimeoutError' })
          },
        },
      )
      timeoutController.signal.addEventListener('abort', () => {
        const error = timeoutController.signal.reason instanceof Error
          ? timeoutController.signal.reason
          : new Error('Codex CLI PenEcho Agent turn timed out.')
        this.interruptFailedTurn(session, error).catch(() => {})
      }, { once:true })
      const imageAttachments = await this.admitUserImages(session, images)
      assertActive()
      pendingTurnFiles=await prepareCanvasAgentTurnFiles(session,this.resolveProject,fileIds,images.length)
      assertActive()
      await clearCanvasAgentTurnFiles(session)
      session.turnFiles=pendingTurnFiles
      pendingTurnFiles=[]
      const hostReferences = this.hostReferencesFor(session, imageAttachments, references, initialCanvasState)
      session.turnReferences = hostReferences
      previousCanvasTurnBudget = session.canvasTurnBudget
      previousVisualExplainerBudget = session.visualExplainerBudget
      previousVisualExplorerBudget = session.visualExplorerBudget
      previousWidgetPatchAttempts = session.widgetPatchAttempts
      budgetsChanged = true
      session.canvasTurnBudget = freshCanvasAgentTurnBudget()
      session.visualExplainerBudget = freshVisualExplainerBudget()
      session.visualExplorerBudget = freshVisualExplorerBudget()
      if (initialCanvasState?.empty) session.visualExplorerBudget.authoritativeEmptyRevision = Number(initialCanvasState.reference?.digest?.revision)
      session.widgetPatchAttempts = new Map()
      const input = await this.modelInput(session, prompt, hostReferences, [
        ...(initialCanvasState?.attachment ? [initialCanvasState.attachment] : []), ...imageAttachments,
      ], inputController.signal)
      assertActive()
      active.activityDiagnostics?.phase('awaiting-model-events')
      const result = await session.process.request('turn/start', {
        threadId:session.threadId,
        input,
        ...(session.model ? { model:session.model } : {}),
        ...(active.effort ? { effort:active.effort } : {}),
        additionalContext:this.additionalContextFor(session),
      })
      assertActive()
      const responseTurnId = String(result?.turn?.id || '')
      if (active.turnId && responseTurnId && responseTurnId !== active.turnId) throw codexNativeResetRequired('Codex app-server returned a mismatched turn id.')
      active.turnId ||= responseTurnId
      if (!active.turnId) throw codexNativeResetRequired('Codex app-server did not return a turn id.')
      session.continuity=''
    } catch (error) {
      inputController.abort(error)
      await discardCanvasAgentTurnFiles(pendingTurnFiles)
      await clearCanvasAgentTurnFiles(session)
      if (active.settled) return turnPromise
      if (budgetsChanged) {
        session.canvasTurnBudget = previousCanvasTurnBudget
        session.visualExplainerBudget = previousVisualExplainerBudget
        session.visualExplorerBudget = previousVisualExplorerBudget
        session.widgetPatchAttempts = previousWidgetPatchAttempts
      }
      await this.failTurn(session,error,{close:error?.codexNativeResetRequired===true||Boolean(session.process&&!session.process.alive)})
      return turnPromise
    }

    try {
      return await turnPromise
    } finally {
      session.turnReferences = null
      await clearCanvasAgentTurnFiles(session)
      if (!session.disposed) this.send(session, 'agent_status', { status:'idle' })
    }
  }
}
