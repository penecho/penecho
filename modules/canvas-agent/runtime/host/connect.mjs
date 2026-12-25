// Opening a session, or taking up one again.
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { SessionId } from '@deepseek-ai/dsh-session'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import { canvasAgentPrincipalKey } from '../../model-backend.mjs'
import { boundedText, hash } from '../../../../packages/agent-core/text.mjs'
import { connectionProfile } from '../../../../packages/agent-core/connection-profile.mjs'
import { MAX_BACKLOG, PROJECT_ACCESS_MODES, token } from '../limits.mjs'
import { loadCanvasAgentContract } from '../contracts.mjs'
import { normalizeResolvedWidgetCapabilities, publicWidgetCapabilities } from '../widget-contracts.mjs'
import { acquireProjectRoot, clearCanvasAgentTurnFiles, createProjectRuntimeDirectory, createSelectedFileSnapshot, projectSessionCapabilities, publicSessionProject, releaseProjectRoot, removeProjectRuntimeDirectory } from '../project-folder.mjs'
import { canvasAgentConnectionPolicy, publicSessionEvent, requestTraceConnection } from '../events.mjs'
import { deepSeekSearchProvider } from '../web-search.mjs'
import { freshCanvasAgentTurnBudget, freshVisualExplainerBudget, freshVisualExplorerBudget } from '../visual-explorer.mjs'
import { PenEchoCanvasPlugin, PenEchoFilePlugin, PenEchoProjectPlugin, PenEchoTurnFilesPlugin } from '../plugins.mjs'

const require = createRequire(import.meta.url)
const turnLimit = require('../../turn-limit.js')

export default class Connect {
  async connect({ canvasSessionId, resumeToken, clientId, connectionId, conversationId = '', webSearchEnabled = false, widgetCapabilities = {}, projectId = '', accessMode = 'controlled', principal = null, binding = null, send, initialBacklog = [], continuity = '' }) {
    if (String(canvasSessionId || '').length > 256 || String(resumeToken || '').length > 256 || String(clientId || '').length > 256 || String(connectionId || '').length > 256 || String(conversationId || '').length > 256 || /[\r\n\0]/.test(String(conversationId || '')) || String(projectId || '').length > 128) {
      throw new Error('PenEcho Agent connection identity is invalid.')
    }
    const normalizedProjectId = String(projectId || ''), normalizedAccessMode = String(accessMode || 'controlled'), logicalConversationId=String(conversationId || ''), principalKey=canvasAgentPrincipalKey(principal)
    if (!PROJECT_ACCESS_MODES.has(normalizedAccessMode)) throw new Error('PenEcho Agent project access mode is invalid.')
    if (normalizedProjectId && !this.capabilities.hostProjects) throw new Error('Host projects are unavailable for this PenEcho Agent runtime.')
    if (webSearchEnabled && !this.capabilities.publicWeb) throw new Error('Internet tools are unavailable for this PenEcho Agent runtime.')
    const project = normalizedProjectId ? await this.resolveProject(normalizedProjectId) : null
    if (normalizedProjectId && !project) throw new Error('The selected local project was not found on this PenEcho host.')
    const effectiveAccessMode = 'controlled'
    const resolvedWebSearch = this.resolveWebSearch?.() || {}, deepseekSearchProvider=deepSeekSearchProvider(resolvedWebSearch.deepseekProvider), deepseekSearchApiKey=String(resolvedWebSearch.deepseekApiKey||''), tavilySearchApiKey=String(resolvedWebSearch.tavilyApiKey??resolvedWebSearch.apiKey??''), webSearchKeyHash=hash(`${deepseekSearchProvider}\0${deepseekSearchApiKey}\0${tavilySearchApiKey}`)
    const normalizedWidgetCapabilities=normalizeResolvedWidgetCapabilities({}),
      professionalDiagramsContract=normalizedWidgetCapabilities.professionalEnabled
        ? this.professionalDiagramsContract||(this.professionalDiagramsContract=loadCanvasAgentContract(this.rootDirectory,'professional-diagrams-contract.md',8_000,'Professional Diagrams'))
        : null
    const resumeHash = resumeToken ? hash(resumeToken) : ''
    let session = canvasSessionId ? this.sessions.get(canvasSessionId) : null
    if (session && session.principalKey !== principalKey) throw new Error('PenEcho Agent session scope is invalid.')
    const resumablePrevious=session&&session.principalKey===principalKey&&resumeHash&&session.resumeHash===resumeHash&&this.resumeIndex.get(resumeHash)===session.id?session:null
    if (session && session.principalKey === principalKey && (!logicalConversationId || session.logicalConversationId === logicalConversationId) && session.connectionId === connectionId && session.webSearchKeyHash === webSearchKeyHash && session.webSearch.enabled === Boolean(webSearchEnabled) && session.widgetCapabilities.fingerprint === normalizedWidgetCapabilities.fingerprint && session.project?.id === project?.id && session.accessMode === effectiveAccessMode && session.resumeHash === resumeHash && this.resumeIndex.get(resumeHash) === session.id) {
      clearTimeout(session.expiryTimer)
      session.expiryTimer = null
      session.clientId = clientId || session.clientId
      session.binding = binding
      session.send = send
      session.connected = true
      session.webSearch.enabled = Boolean(webSearchEnabled)
      this.logConversation(session, 'resume')
      this.traceConversation(session, 'resume')
      this.send(session, 'ready', {
        resumeToken,
        connectionId:session.connectionId,
        model:session.modelSelection.current.model || 'default',
        channel:session.connection.provider || 'unknown',
        conversationId:session.logicalConversationId,
        harnessSessionId:String(session.handle.agent.id),
        webSearchConfigured:this.capabilities.publicWeb,
        webSearchEnabled:session.webSearch.enabled,
        widgetCapabilities:publicWidgetCapabilities(session.widgetCapabilities),
        project:publicSessionProject(session.project),
        projectCapabilities:projectSessionCapabilities(session),
        accessMode:session.accessMode,
        resumed:true,
        backlog:session.backlog,
      })
      this.send(session, 'agent_status', { status:session.handle.agent.status })
      return session
    }
    await this.prepareConnection(connectionId)
    const connection = this.resolveConnection(connectionId)
    if (!connection) throw Object.assign(new Error('The selected AI connection was not found. Refresh AI connections.'), { code:'CONNECTION_STALE', status:409 })
    await this.refreshProviders()
    const profile = this.modelBackend
      ? await this.modelBackend.profile(connection, { host:this, principal, requestEffort:null })
      : connection.provider === 'api' ? connectionProfile(connection, this.modelTimeoutMs(connection.id)) : this.cliModule.cliConnectionProfile(connection)
    const selectedModel = this.modelBackend ? profile.model : connection.provider === 'api' ? connection.apiModel : profile.model
    const ctx = await this.initialize()
    const nextResumeToken = token(), sessionId = randomUUID(), projectRuntimeDirectory = await createProjectRuntimeDirectory(this.stateDirectory, sessionId)
    let projectRootLease = null, projectSnapshotPath = ''
    try {
      if (project?.kind === 'folder') projectRootLease = acquireProjectRoot(project.path)
      else if (project?.kind === 'file') projectSnapshotPath = await createSelectedFileSnapshot(project, projectRuntimeDirectory)
    } catch (error) {
      releaseProjectRoot(projectRootLease)
      await removeProjectRuntimeDirectory(this.stateDirectory, { id:sessionId, projectRuntimeDirectory }).catch(() => {})
      throw error
    }
    const modelSelection = {
      current:{
        provider:profile.provider,
        model:selectedModel,
        ...(profile.reasoningEffort ? { reasoningEffort:profile.reasoningEffort } : {}),
      },
      assembled:undefined,
    }
    session = {
      id:sessionId,
      clientId:clientId || randomUUID(),
      connectionId:connection.id,
      connection:canvasAgentConnectionPolicy(connection),
      resumeHash:hash(nextResumeToken),
      outgoingSeq:0,
      incomingSeq:0,
      send,
      binding,
      principal,
      principalKey,
      sessionStartedAt:Date.now(),
      connected:true,
      backlog:Array.isArray(initialBacklog) ? initialBacklog.slice(-MAX_BACKLOG) : [],
      pending:new Map(),
      decisionFeedbackCalls:new Map(),
      decisionFeedbackCallIds:new Set(),
      attachmentRefs:new Map(),
      turnFiles:[],
      fileResources:this.fileResources,
      captureCache:new Map(),
      activeCaptureAttachmentId:null,
      canvasLayoutOverviewRevision:null,
      canvasLayoutReviewRequired:false,
      lastCanvasMutationRevision:null,
      canvasTurnBudget:freshCanvasAgentTurnBudget(),
      canvasAgentTurnLimit:turnLimit.configuredCanvasAgentTurnLimit(this.canvasAgentTurnLimit()),
      visualExplainerBudget:freshVisualExplainerBudget(),
      visualExplorerBudget:freshVisualExplorerBudget(),
      visualSkillsLoaded:new Set(),
      widgetContractsLoaded:new Set(),
      nextWidgetContractOrder:500,
      widgetPatchAttempts:new Map(),
      stateDigest:null,
      emitPublicEvent:null,
      expiryTimer:null,
      handle:null,
      rpc:null,
      logicalConversationId:logicalConversationId||randomUUID(),
      conversationLogId:randomUUID(),
      requestTraceConnection:profile.trace || requestTraceConnection(connection,selectedModel),
      requestEffortConnection:null,
      modelSelection,
      continuity:boundedText(continuity,80_500),
      traceAsset:null,
      tracePatchProtocol:null,
      traceDecisionProtocol:null,
      publicFetch:this.publicFetch,
      loadPublicApiDiscovery:()=>this.loadPublicApiDiscovery(),
      publicWebEnabled:this.capabilities.publicWeb,
      webSearchKeyHash,
      webSearch:{ provider:deepseekSearchApiKey?deepseekSearchProvider:tavilySearchApiKey?'tavily':'built-in', deepseekProvider:deepseekSearchProvider, deepseekApiKey:deepseekSearchApiKey, tavilyApiKey:tavilySearchApiKey, apiKey:tavilySearchApiKey, enabled:Boolean(webSearchEnabled) },
      widgetCapabilities:normalizedWidgetCapabilities,
      generalHtmlContract:this.generalHtmlContract,
      professionalDiagramsContract,
      visualExplorerContract:this.visualExplorerContract,
      visualSkillContracts:this.visualSkillContracts,
      resolveWebSearch:()=>this.resolveWebSearch?.() || null,
      project,
      accessMode:effectiveAccessMode,
      projectRuntimeDirectory,
      projectRootLease,
      projectSnapshotPath,
      documentReaderLoaded:false,
      databaseReaderLoaded:false,
      canvasTitleRequested:false,
      canvasTitleCandidate:'',
      canvasTitleStreams:new Map(),
      modelUsageStarts:new Map(),
    }
    session.traceAsset = this.conversationTrace ? asset => this.traceConversationAsset(session,asset) : null
    session.tracePatchProtocol = this.conversationTrace ? record => this.tracePatchProtocol(session,record) : null
    session.traceDecisionProtocol = this.conversationTrace || this.observeDecisionProtocol ? record => this.traceDecisionProtocol(session,record) : null
    session.emitPublicEvent = event => this.emitPublicEvent(session,event)
    session.rpc = (name, args, callId, signal) => this.callBrowserTool(session, name, args, callId, signal)
    let handle = null
    try {
      handle = await ctx.agents.create({
        sessionId:SessionId(`penecho-${randomUUID()}`),
        meta:{ cwd:project?.kind === 'folder' ? project.path : projectRuntimeDirectory },
        agentOptions:{ provider:profile.provider, model:selectedModel },
        setup:async agentCtx => {
          installModelSelection(agentCtx, modelSelection)
          const streamPositions = new Map()
          agentCtx.on('agent/assistant-stream', ({ agent, frame }) => {
            if (String(agent.id) !== String(handle?.agent?.id || session.handle?.agent?.id || '')) return
            if (frame.type === 'start') streamPositions.set(frame.attemptId, { turn:frame.turn, step:frame.step })
            else if (frame.type === 'end') streamPositions.delete(frame.attemptId)
            else if (frame.type === 'chunk') {
              const position = streamPositions.get(frame.attemptId)
              if (!position) return
              const projected = publicSessionEvent({ type:'assistant/chunk', data:{ ...position, chunk:frame.chunk } }, session)
              if (projected) this.emitPublicEvent(session, projected)
            }
          })
          await agentCtx.plugin(PenEchoCanvasPlugin, { session, attachments:ctx.attachments })
          if (this.capabilities.hostProjects || this.fileResources) await agentCtx.plugin(PenEchoTurnFilesPlugin, { session })
          if (this.capabilities.hostProjects) {
            if (session.project?.kind === 'folder') await agentCtx.plugin(PenEchoProjectPlugin, { session })
            else if (session.project?.kind === 'file') await agentCtx.plugin(PenEchoFilePlugin, { session })
          }
          agentCtx.on('session/event', (observed, event) => {
            if (String(observed.id) !== String(handle?.agent?.id || session.handle?.agent?.id || '')) return
            const publicEvent=event
            const usageKey=`${event?.data?.turn || ''}:${event?.data?.step || ''}`
            if (event?.type === 'step/start') session.modelUsageStarts.set(usageKey,event.time || Date.now())
            else if (event?.type === 'assistant/message' && event?.data?.usage && this.onModelUsage && session.connection.provider !== 'hosted' && !session.connectionId.startsWith('hosted:')) {
              const report={
                requestId:randomUUID(),
                connectionId:session.connectionId,
                connectionName:session.connection?.name || session.connection?.apiModel || session.connection?.cliModel || '',
                model:event.data.message?.source?.model || session.modelSelection.current.model || '',
                createdAt:session.modelUsageStarts.get(usageKey) || event.time || Date.now(),
                completedAt:event.time || Date.now(),
                status:'succeeded',
                usage:event.data.usage,
                usageFormat:'harness',
              }
              session.modelUsageStarts.delete(usageKey)
              queueMicrotask(()=>{try{Promise.resolve(this.onModelUsage(report)).catch(()=>{})}catch{}})
            }
            let traceMessages
            if (publicEvent?.type === 'assistant/message') traceMessages = observed.deriveMessages().slice(0, -1)
            else if (publicEvent?.type === 'turn/end') traceMessages = observed.deriveMessages()
            this.traceConversation(session, 'event', publicEvent, traceMessages)
            const projected = publicSessionEvent(publicEvent, session)
            if (!projected) return
            session.backlog.push(projected)
            if (session.backlog.length > MAX_BACKLOG) session.backlog.splice(0, session.backlog.length - MAX_BACKLOG)
            if (projected.kind !== 'assistant_delta') this.logConversation(session, 'event', projected)
            this.send(session, 'session_event', projected)
            if (projected.kind === 'turn_start') this.send(session, 'agent_status', { status:'running' })
            if (projected.kind === 'turn_end') {
              this.send(session, 'agent_status', { status:'idle' })
              void clearCanvasAgentTurnFiles(session).catch(error=>this.logger({ type:'canvas-agent-turn-file-cleanup-error', error:String(error?.message || error) }))
            }
          })
        },
      })
    } catch (error) {
      releaseProjectRoot(session.projectRootLease)
      await removeProjectRuntimeDirectory(this.stateDirectory, session).catch(cleanupError => this.logger({ type:'canvas-agent-runtime-cleanup-error', error:String(cleanupError?.message || cleanupError) }))
      throw error
    }
    session.handle = handle
    this.sessions.set(session.id, session)
    this.resumeIndex.set(session.resumeHash, session.id)
    this.logConversation(session, 'start')
    this.traceConversation(session, 'start')
    this.send(session, 'ready', {
      resumeToken:nextResumeToken,
      connectionId:session.connectionId,
      model:session.modelSelection.current.model || 'default',
      channel:session.connection.provider || 'unknown',
      conversationId:session.logicalConversationId,
      harnessSessionId:String(handle.agent.id),
      webSearchConfigured:this.capabilities.publicWeb,
      webSearchEnabled:session.webSearch.enabled,
      widgetCapabilities:publicWidgetCapabilities(session.widgetCapabilities),
      project:publicSessionProject(session.project),
      projectCapabilities:projectSessionCapabilities(session),
      accessMode:session.accessMode,
      resumed:false,
      backlog:[],
    })
    this.send(session, 'agent_status', { status:handle.agent.status })
    if(resumablePrevious)await this.disposeSession(resumablePrevious).catch(() => {})
    return session
  }
}
