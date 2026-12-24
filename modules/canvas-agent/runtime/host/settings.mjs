// Changing the model or the search of an open session.
import { connectionProfile, harnessRequestReasoningEffort } from '../../../../packages/agent-core/connection-profile.mjs'
import { publicWidgetCapabilities } from '../widget-contracts.mjs'
import { projectSessionCapabilities, publicSessionProject } from '../project-folder.mjs'
import { canvasAgentConnectionPolicy, requestEffortConnection, requestTraceConnection, requestTraceForEffort } from '../events.mjs'

export default class Settings {
  updateState(session, digest) {
    if (!digest || typeof digest !== 'object' || Array.isArray(digest)) throw new Error('Canvas state digest is invalid.')
    session.stateDigest = digest
  }

  async setConnection(session, { connectionId, binding = session?.binding, send = session?.send } = {}) {
    if (!this.sessions.has(session?.id)) throw new Error('PenEcho Agent session is closed.')
    if (session.handle?.agent?.status !== 'idle') throw new Error('Wait for the current PenEcho Agent turn to finish before changing models.')
    await this.prepareConnection(String(connectionId || ''))
    const connection = this.resolveConnection(String(connectionId || ''))
    if (!connection) throw Object.assign(new Error('The selected AI connection was not found. Refresh AI connections.'), { code:'CONNECTION_STALE', status:409 })
    if (connection.provider === 'codex-cli') throw new Error('The selected AI connection cannot use this PenEcho Agent engine.')
    const profile = this.modelBackend
      ? await this.modelBackend.profile(connection, { host:this, principal:session.principal, requestEffort:null })
      : connection.provider === 'api' ? connectionProfile(connection, this.modelTimeoutMs(connection.id)) : this.cliModule.cliConnectionProfile(connection)
    const selectedModel = this.modelBackend ? profile.model : connection.provider === 'api' ? connection.apiModel : profile.model
    const previousRequestEffortConnection = session.requestEffortConnection
    session.requestEffortConnection = null
    try { await this.refreshProviders() }
    catch (error) {
      session.requestEffortConnection = previousRequestEffortConnection
      throw error
    }
    session.connectionId = connection.id
    session.connection = canvasAgentConnectionPolicy(connection)
    session.requestTraceConnection = profile.trace || requestTraceConnection(connection,selectedModel)
    session.modelSelection.current = {
      provider:profile.provider,
      model:selectedModel,
      ...(profile.reasoningEffort ? { reasoningEffort:profile.reasoningEffort } : {}),
    }
    session.binding = binding
    session.send = send
    this.logConversation(session, 'connection-change')
    this.traceConversation(session, 'connection-change')
    this.send(session, 'ready', {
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
      resumed:false,
      connectionChanged:true,
      backlog:[],
    })
    this.send(session, 'agent_status', { status:session.handle.agent.status })
    return session
  }

  async requestModelSelection(session, requestEffort) {
    const selectedModel = session.modelSelection.current.model
    if (this.modelBackend) {
      const profile = await this.modelBackend.profile(session.connection, { host:this, session, principal:session.principal, requestEffort })
      return {
        current:{ provider:profile.provider, model:profile.model || selectedModel, ...(profile.reasoningEffort===undefined?{}:{reasoningEffort:profile.reasoningEffort}) },
        trace:profile.trace || session.requestTraceConnection,
      }
    }
    const previousRequestEffortConnection = session.requestEffortConnection
    const nextRequestEffortConnection = requestEffortConnection(session, requestEffort)
    session.requestEffortConnection = nextRequestEffortConnection
    if ((previousRequestEffortConnection?.id || '') !== (nextRequestEffortConnection?.id || '')) await this.refreshProviders()
    const routeConnection = nextRequestEffortConnection || session.connection
    const profile = routeConnection.provider === 'api'
      ? connectionProfile(routeConnection, this.modelTimeoutMs(session.connectionId))
      : this.cliModule.cliConnectionProfile(routeConnection)
    const harnessEffort = nextRequestEffortConnection
      ? (routeConnection.provider === 'api' ? profile.reasoningEffort : undefined)
      : harnessRequestReasoningEffort(session.connection,requestEffort)
    return {
      current:{
        provider:profile.provider,
        model:selectedModel,
        ...(harnessEffort===undefined?{}:{reasoningEffort:harnessEffort}),
      },
      trace:requestTraceForEffort(session.connection,selectedModel,requestEffort),
    }
  }

  setWebSearchEnabled(session, enabled) {
    if(Boolean(enabled)&&!session.publicWebEnabled)throw new Error('Internet tools are unavailable for this PenEcho Agent runtime.')
    if(Boolean(enabled)!==session.webSearch.enabled)throw new Error('Internet Search changed. Start a new PenEcho Agent conversation before submitting this turn.')
    return session.webSearch.enabled
  }
}
