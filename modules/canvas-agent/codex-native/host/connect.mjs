// Opening a session, or taking up one again.
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { NativeActivityDiagnostics } from '../../native-activity-diagnostics.mjs'
import { acquireProjectRoot, boundedText, createCanvasAgentNativeRuntime, createProjectRuntimeDirectory, createSelectedFileSnapshot, freshCanvasAgentTurnBudget, freshVisualExplainerBudget, freshVisualExplorerBudget, loadCanvasAgentContract, loadCanvasAgentPublicApi, loadCanvasAgentVisualExplorerContract, loadCanvasAgentVisualSkills, normalizeResolvedWidgetCapabilities, projectSessionCapabilities, publicSessionProject, publicWidgetCapabilities, releaseProjectRoot, removeProjectRuntimeDirectory, requestTraceConnection } from '../../runtime.mjs'
import { MAX_BACKLOG } from '../limits.mjs'
import { codexConnectionFingerprint } from '../programs.mjs'
import { configured, hash, safeError, token } from '../messages.mjs'

const require = createRequire(import.meta.url)
const { configuredCanvasAgentTurnLimit } = require('../../turn-limit.js')

export default class Connect {
  async connect(options) {
    const {
      canvasSessionId = '', resumeToken = '', clientId = '', connectionId = 'default', conversationId = '', webSearchEnabled = false,
      widgetCapabilities = {}, projectId = '', accessMode = 'controlled', binding = null, send = null, initialBacklog = [], continuity = '',
    } = options || {}
    if (String(canvasSessionId).length > 256 || String(resumeToken).length > 256 || String(clientId).length > 256 || String(connectionId).length > 256 || String(conversationId).length > 256 || /[\r\n\0]/.test(String(conversationId || '')) || String(projectId).length > 128) {
      throw new Error('PenEcho Agent connection identity is invalid.')
    }
    const normalizedProjectId = String(projectId || ''), normalizedAccessMode = String(accessMode || 'controlled'), logicalConversationId=String(conversationId || '')
    if (!['controlled', 'full'].includes(normalizedAccessMode)) throw new Error('PenEcho Agent project access mode is invalid.')
    const project = normalizedProjectId ? await this.resolveProject(normalizedProjectId) : null
    if (normalizedProjectId && !project) throw new Error('The selected local project was not found on this PenEcho host.')
    const connection = this.resolveConnection(connectionId)
    if (!connection) throw Object.assign(new Error('The selected AI connection was not found. Refresh AI connections.'), { code:'CONNECTION_STALE', status:409 })
    if (connection.provider !== 'codex-cli') throw new Error('Codex Native PenEcho Agent requires a Codex CLI connection.')
    const fingerprint = codexConnectionFingerprint(connection)
    const resolvedWebSearch = this.resolveWebSearch?.() || {}
    const requestedDeepSeekSearchProvider=String(resolvedWebSearch.deepseekProvider||''), deepseekSearchProvider=['deepseek-official','opencode-go'].includes(requestedDeepSeekSearchProvider)?requestedDeepSeekSearchProvider:'deepseek-official', deepseekSearchApiKey=String(resolvedWebSearch.deepseekApiKey||''), tavilySearchApiKey=String(resolvedWebSearch.tavilyApiKey??resolvedWebSearch.apiKey??'')
    const webSearchKeyHash=hash(`${deepseekSearchProvider}\0${deepseekSearchApiKey}\0${tavilySearchApiKey}`)
    const normalizedWidgetCapabilities = normalizeResolvedWidgetCapabilities({})
    const professionalDiagramsContract = normalizedWidgetCapabilities.professionalEnabled
      ? loadCanvasAgentContract(this.rootDirectory, 'professional-diagrams-contract.md', 8_000, 'Professional Diagrams')
      : null
    const resumeHash = resumeToken ? hash(resumeToken) : ''
    let session = canvasSessionId ? this.sessions.get(String(canvasSessionId)) : null
    const resumablePrevious=session&&resumeHash&&session.resumeHash===resumeHash&&this.resumeIndex.get(resumeHash)===session.id?session:null
    if (session && (!logicalConversationId || session.logicalConversationId === logicalConversationId) && session.connectionId === String(connection.id || connectionId) && session.connectionFingerprint === fingerprint
      && session.webSearchKeyHash === webSearchKeyHash && session.webSearch.enabled === Boolean(webSearchEnabled)
      && session.widgetCapabilities.fingerprint === normalizedWidgetCapabilities.fingerprint
      && session.project?.id === project?.id && session.accessMode === 'controlled' && session.resumeHash === resumeHash
      && this.resumeIndex.get(resumeHash) === session.id) {
      clearTimeout(session.expiryTimer)
      session.expiryTimer = null
      session.clientId = clientId || session.clientId
      session.binding = binding
      session.send = send
      session.connected = true
      this.logConversation(session, 'resume')
      this.traceConversation(session, 'resume')
      this.send(session, 'ready', {
        resumeToken,
        connectionId:session.connectionId,
        model:session.model || 'default',
        channel:session.connection.provider || 'codex-cli',
        conversationId:session.logicalConversationId,
        harnessSessionId:session.threadId || '',
        webSearchConfigured:true,
        webSearchEnabled:session.webSearch.enabled,
        widgetCapabilities:publicWidgetCapabilities(session.widgetCapabilities),
        project:publicSessionProject(session.project),
        projectCapabilities:projectSessionCapabilities(session),
        accessMode:session.accessMode,
        resumed:true,
        engine:'codex-native',
        backlog:session.backlog,
      })
      this.send(session, 'agent_status', { status:session.active ? 'running' : 'idle' })
      return session
    }
    session = null

    const sessionId = randomUUID(), projectRuntimeDirectory = await createProjectRuntimeDirectory(this.stateDirectory, sessionId)
    let projectRootLease = null, projectSnapshotPath = ''
    try {
      if (project?.kind === 'folder') projectRootLease = acquireProjectRoot(project.path)
      else if (project?.kind === 'file') projectSnapshotPath = await createSelectedFileSnapshot(project, projectRuntimeDirectory)
    } catch (error) {
      releaseProjectRoot(projectRootLease)
      await removeProjectRuntimeDirectory(this.stateDirectory, { id:sessionId, projectRuntimeDirectory }).catch(() => {})
      throw error
    }
    const nextResumeToken = token()
    session = {
      id:sessionId,
      clientId:clientId || randomUUID(),
      connectionId:String(connection.id || connectionId),
      connectionFingerprint:fingerprint,
      connection,
      resumeHash:hash(nextResumeToken),
      send,
      binding,
      connected:true,
      backlog:Array.isArray(initialBacklog) ? initialBacklog.slice(-MAX_BACKLOG) : [],
      pending:new Map(),
      ignoredToolResultIds:new Set(),
      toolAborts:new Map(),
      toolQueue:Promise.resolve(),
      decisionFeedbackCalls:new Map(),
      decisionFeedbackCallIds:new Set(),
      turnQueue:Promise.resolve(),
      attachmentRefs:new Map(),
      turnFiles:[],
      captureCache:new Map(),
      activeCaptureAttachmentId:null,
      canvasLayoutOverviewRevision:null,
      canvasLayoutReviewRequired:false,
      lastCanvasMutationRevision:null,
      canvasTurnBudget:freshCanvasAgentTurnBudget(),
      canvasAgentTurnLimit:configuredCanvasAgentTurnLimit(this.canvasAgentTurnLimit()),
      visualExplainerBudget:freshVisualExplainerBudget(),
      visualExplorerBudget:freshVisualExplorerBudget(),
      visualSkillsLoaded:new Set(),
      widgetContractsLoaded:new Set(),
      nextWidgetContractOrder:500,
      widgetPatchAttempts:new Map(),
      stateDigest:null,
      emitPublicEvent:null,
      expiryTimer:null,
      logicalConversationId:logicalConversationId||randomUUID(),
      conversationLogId:randomUUID(),
      requestTraceConnection:{ ...requestTraceConnection(connection, configured(connection.cliModel)), executable:'codex' },
      traceAsset:null,
      tracePatchProtocol:null,
      traceDecisionProtocol:null,
      webSearchKeyHash,
      webSearch:{ provider:deepseekSearchApiKey?deepseekSearchProvider:tavilySearchApiKey?'tavily':'built-in', deepseekProvider:deepseekSearchProvider, deepseekApiKey:deepseekSearchApiKey, tavilyApiKey:tavilySearchApiKey, apiKey:tavilySearchApiKey, enabled:Boolean(webSearchEnabled) },
      publicFetch:this.publicFetch,
      publicWebEnabled:true,
      loadPublicApiDiscovery:()=>loadCanvasAgentPublicApi(this),
      resolveWebSearch:() => this.resolveWebSearch?.() || null,
      widgetCapabilities:normalizedWidgetCapabilities,
      generalHtmlContract:loadCanvasAgentContract(this.rootDirectory, 'general-html-contract.md', 8_000, 'General HTML'),
      professionalDiagramsContract,
      visualExplorerContract:loadCanvasAgentVisualExplorerContract(this.rootDirectory),
      visualSkillContracts:loadCanvasAgentVisualSkills(this.rootDirectory),
      project,
      accessMode:'controlled',
      projectRuntimeDirectory,
      projectRootLease,
      projectSnapshotPath,
      model:configured(connection.cliModel),
      effort:configured(connection.effort),
      continuity:boundedText(continuity,80_500),
      documentReaderLoaded:true,
      databaseReaderLoaded:true,
      canvasTitleRequested:false,
      threadId:null,
      process:null,
      startPromise:null,
      interruptPromise:null,
      recoveryPromise:null,
      lifecycle:0,
      native:null,
      nativeActivityDiagnostics:this.conversationTrace ? new NativeActivityDiagnostics() : null,
      active:null,
      disposed:false,
      disposePromise:null,
      turnNumber:Array.isArray(initialBacklog) ? initialBacklog.reduce((latest,event)=>Math.max(latest,Number.isSafeInteger(event?.turn)?event.turn:0),0) : 0,
    }
    session.emitPublicEvent = event => this.emitPublicEvent(session, event)
    session.traceAsset = this.conversationTrace ? asset => this.traceConversationAsset(session, asset) : null
    session.tracePatchProtocol = this.conversationTrace ? record => this.tracePatchProtocol(session, record) : null
    session.traceDecisionProtocol = this.conversationTrace ? record => this.traceDecisionProtocol(session, record) : null
    session.rpc = (name, args, callId, signal, timeoutMs) => this.callBrowserTool(session, name, args, callId, signal, timeoutMs)
    try {
      session.native = await createCanvasAgentNativeRuntime({ session, attachments:this.attachments })
    } catch (error) {
      session.disposed = true
      releaseProjectRoot(projectRootLease)
      await removeProjectRuntimeDirectory(this.stateDirectory, session).catch(() => {})
      throw new Error(safeError(error))
    }
    this.sessions.set(session.id, session)
    this.resumeIndex.set(session.resumeHash, session.id)
    this.logConversation(session, 'start')
    this.traceConversation(session, 'start')
    this.send(session, 'ready', {
      resumeToken:nextResumeToken,
      connectionId:session.connectionId,
      model:session.model || 'default',
      channel:session.connection.provider || 'codex-cli',
      conversationId:session.logicalConversationId,
      harnessSessionId:session.threadId || '',
      webSearchConfigured:true,
      webSearchEnabled:session.webSearch.enabled,
      widgetCapabilities:publicWidgetCapabilities(session.widgetCapabilities),
      project:publicSessionProject(session.project),
      projectCapabilities:projectSessionCapabilities(session),
      accessMode:session.accessMode,
      resumed:false,
      engine:'codex-native',
      backlog:[],
    })
    this.send(session, 'agent_status', { status:'idle' })
    if(resumablePrevious)await this.disposeSession(resumablePrevious).catch(() => {})
    return session
  }
}
