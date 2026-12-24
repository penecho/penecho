// Sending what the person asked.
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import { boundedText } from '../../../../packages/agent-core/text.mjs'
import { resolveCanvasAgentRequestEffort } from '../../../../packages/agent-core/connection-profile.mjs'
import { CANVAS_AGENT_MAX_TURN_ATTACHMENTS, MAX_SESSION_ATTACHMENTS, MAX_SESSION_ATTACHMENT_BYTES } from '../limits.mjs'
import { canvasAgentHandwritingAdmissionDiagnostic } from '../browser-errors.mjs'
import { discardCanvasAgentTurnFiles, normalizeCanvasAgentTurnFileIds, prepareCanvasAgentTurnFiles } from '../project-folder.mjs'
import { freshCanvasAgentTurnBudget, freshVisualExplainerBudget, freshVisualExplorerBudget } from '../visual-explorer.mjs'
import { admitInitialCanvasState } from '../layout.mjs'

export default class Submit {
  async submit(session, text, steer = false, images = [], references = {}, initialState = null, fileIds = [], canvasTitleNeeded = false, reasoningEffort = 'config') {
    session.retentionAdmission=(session.retentionAdmission||0)+1
    try { return await this.submitWithRetainedFiles(session,text,steer,images,references,initialState,fileIds,canvasTitleNeeded,reasoningEffort) }
    finally { session.retentionAdmission-- }
  }

  async submitWithRetainedFiles(session, text, steer = false, images = [], references = {}, initialState = null, fileIds = [], canvasTitleNeeded = false, reasoningEffort = 'config') {
    const prompt = boundedText(text, 40_000).trim()
    if (!prompt) throw new Error('Enter a message for PenEcho Agent.')
    if (!Array.isArray(images) || images.length > 5) throw new Error('PenEcho Agent accepts at most five images per message.')
    if (!this.capabilities.hostProjects && !this.fileResources && Array.isArray(fileIds) && fileIds.length) throw new Error('Host file attachments are unavailable for this PenEcho Agent runtime.')
    const requestEffort=resolveCanvasAgentRequestEffort(session.connection,reasoningEffort)
    const normalizedFileIds=normalizeCanvasAgentTurnFileIds(fileIds,images.length)
    const initialCanvasState=await admitInitialCanvasState(session,this.context.attachments,initialState)
    const imageAttachments = images.length ? await admitEncodedImages(this.context.attachments, images) : []
    if (this.conversationTrace) images.forEach((image,index)=>{
      const diagnostic=canvasAgentHandwritingAdmissionDiagnostic(image,imageAttachments[index])
      if (diagnostic) this.traceImageDebug(session,diagnostic)
    })
    const nextAttachmentRefs = new Map(session.attachmentRefs)
    for (const attachment of imageAttachments) nextAttachmentRefs.set(String(attachment.attachmentId), attachment)
    const attachmentBytes = [...nextAttachmentRefs.values()].reduce((total, attachment) => total + Number(attachment.bytes || 0), 0)
    if (nextAttachmentRefs.size > MAX_SESSION_ATTACHMENTS || attachmentBytes > MAX_SESSION_ATTACHMENT_BYTES) {
      throw new Error('PenEcho Agent attachment capacity is exhausted. Start a new conversation before attaching more images.')
    }
    for (const attachment of imageAttachments) session.attachmentRefs.set(String(attachment.attachmentId), attachment)
    if (session.traceAsset) for (const attachment of imageAttachments) {
      const stored = await this.context.attachments.readImage(attachment)
      await session.traceAsset({
        source:'user', attachmentId:String(attachment.attachmentId), data:stored.data,
        mediaType:attachment.mediaType, width:attachment.width, height:attachment.height,
        cacheHit:false, reusedActiveImage:false, capture:{ name:attachment.name || '' },
      })
    }
    const turnDigest=initialCanvasState?.reference?.digest||session.stateDigest
    const authoritativeObjects = new Map((Array.isArray(turnDigest?.objects) ? turnDigest.objects : []).map(object => [String(object?.id || ''), object]))
    const selectedIds = Array.isArray(references?.objectIds) ? references.objectIds.map(String).slice(0, 20) : []
    const region = references?.region && typeof references.region === 'object' ? {
      x:Number(references.region.x), y:Number(references.region.y), width:Number(references.region.width), height:Number(references.region.height),
    } : null
    const canvasWidth = Number(turnDigest?.canvas?.width), canvasHeight = Number(turnDigest?.canvas?.height)
    const validRegion = region && Object.values(region).every(Number.isFinite) && region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0
      && region.x + region.width <= canvasWidth && region.y + region.height <= canvasHeight ? region : null
    const hostReferences = {
      revision:Number.isSafeInteger(turnDigest?.revision) ? turnDigest.revision : null,
      viewRevision:Number.isSafeInteger(turnDigest?.viewRevision) ? turnDigest.viewRevision : null,
      objects:selectedIds.map(id => authoritativeObjects.get(id)).filter(Boolean),
      ...(validRegion ? { region:validRegion } : {}),
      ...(initialCanvasState ? { initialCanvasState:initialCanvasState.reference } : {}),
      attachments:imageAttachments.map(attachment => ({
        attachmentId:String(attachment.attachmentId),
        mediaType:attachment.mediaType,
        width:attachment.width,
        height:attachment.height,
        name:attachment.name || '',
      })),
    }
    const message = createUserMessage({
      content:[
        { type:'text', text:prompt },
        ...(session.continuity ? [{ type:'text', text:`\n${session.continuity}` }] : []),
        { type:'text', text:`\n<penecho_host_references>${JSON.stringify(hostReferences)}</penecho_host_references>` },
        ...(initialCanvasState?.attachment ? [{ type:'image', attachment:initialCanvasState.attachment }] : []),
        ...imageAttachments.map(attachment => ({ type:'image', attachment })),
      ],
      source:{ kind:'user' },
    })
    const preparedTurnFiles=(this.fileResources ? await this.fileResources.prepare(session,normalizedFileIds) : await prepareCanvasAgentTurnFiles(session,this.resolveProject,normalizedFileIds,images.length)), previousTurnFiles=Array.isArray(session.turnFiles)?session.turnFiles:[], previousTurnReferences=session.turnReferences,
      addedTurnFiles=preparedTurnFiles.filter(file=>!steer||!previousTurnFiles.some(previous=>previous.id===file.id)), duplicateTurnFiles=preparedTurnFiles.filter(file=>steer&&previousTurnFiles.some(previous=>previous.id===file.id)),
      nextTurnFiles=steer?[...previousTurnFiles,...addedTurnFiles]:preparedTurnFiles
    await discardCanvasAgentTurnFiles(duplicateTurnFiles)
    if(nextTurnFiles.length+images.length>CANVAS_AGENT_MAX_TURN_ATTACHMENTS){await discardCanvasAgentTurnFiles(addedTurnFiles);throw new Error('PenEcho Agent accepts at most five files and images per active turn.')}
    if(!steer)await discardCanvasAgentTurnFiles(previousTurnFiles)
    session.turnFiles=nextTurnFiles
    session.turnReferences=hostReferences
    // Only an accepted actual user message opens fresh bounded review budgets.
    // Validation failures and rejected followups must leave the active turn intact.
    const previousCanvasTurnBudget=session.canvasTurnBudget, previousVisualExplainerBudget=session.visualExplainerBudget, previousVisualExplorerBudget=session.visualExplorerBudget,
      previousWidgetPatchAttempts=session.widgetPatchAttempts,previousCanvasTitleRequested=session.canvasTitleRequested,previousCanvasTitleCandidate=session.canvasTitleCandidate,
      previousCanvasTitleStreams=session.canvasTitleStreams
    session.canvasTurnBudget=freshCanvasAgentTurnBudget()
    session.visualExplainerBudget=freshVisualExplainerBudget()
    session.visualExplorerBudget=freshVisualExplorerBudget()
    if (initialCanvasState?.empty) session.visualExplorerBudget.authoritativeEmptyRevision=Number(initialCanvasState.reference?.digest?.revision)
    session.widgetPatchAttempts=new Map()
    if(steer)session.canvasTitleRequested ||= canvasTitleNeeded===true
    else{
      session.canvasTitleRequested=canvasTitleNeeded===true
      session.canvasTitleCandidate=''
      session.canvasTitleStreams=new Map()
    }
    const previousModelSelection=session.modelSelection.current,previousRequestTraceConnection=session.requestTraceConnection,
      previousRequestEffortConnection=session.requestEffortConnection
    try {
      if(!steer){
        const requestSelection=await this.requestModelSelection(session,requestEffort)
        session.modelSelection.current=requestSelection.current
        session.requestTraceConnection=requestSelection.trace
      }
      if (steer) session.handle.agent.steer(message)
      else session.handle.agent.followup(message)
      session.continuity=''
    } catch (error) {
      session.turnFiles=steer?previousTurnFiles:[]
      session.turnReferences=previousTurnReferences
      await discardCanvasAgentTurnFiles(steer?addedTurnFiles:preparedTurnFiles)
      session.canvasTurnBudget=previousCanvasTurnBudget
      session.visualExplainerBudget=previousVisualExplainerBudget
      session.visualExplorerBudget=previousVisualExplorerBudget
      session.widgetPatchAttempts=previousWidgetPatchAttempts
      session.canvasTitleRequested=previousCanvasTitleRequested
      session.canvasTitleCandidate=previousCanvasTitleCandidate
      session.canvasTitleStreams=previousCanvasTitleStreams
      if(!steer){
        session.modelSelection.current=previousModelSelection
        session.requestTraceConnection=previousRequestTraceConnection
        const changedRoute=(session.requestEffortConnection?.id||'')!==(previousRequestEffortConnection?.id||'')
        session.requestEffortConnection=previousRequestEffortConnection
        if(changedRoute)await this.refreshProviders().catch(refreshError=>this.logger({ type:'canvas-agent-provider-rollback-error', error:String(refreshError?.message || refreshError) }))
      }
      throw error
    }
  }

  cancel(session) {
    session.handle.agent.cancel({ kind:'user' })
  }
}
