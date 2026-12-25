// Changing the model or the search of an open session.
import { projectSessionCapabilities, publicSessionProject, publicWidgetCapabilities, requestTraceConnection } from '../../runtime.mjs'
import { codexConnectionFingerprint } from '../programs.mjs'
import { configured } from '../messages.mjs'

export default class Settings {
  activeProjectIds() {
    return [...new Set([...this.sessions.values()].flatMap(session=>[
      String(session.project?.id || ''),
      ...(Array.isArray(session.turnFiles) ? session.turnFiles.map(file=>String(file?.id || '')) : []),
    ]).filter(Boolean))]
  }

  updateState(session, digest) {
    if (!digest || typeof digest !== 'object' || Array.isArray(digest)) throw new Error('Canvas state digest is invalid.')
    session.stateDigest = digest
  }

  async setConnection(session, { connectionId, binding = session?.binding, send = session?.send } = {}) {
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    if (session.recoveryPromise) await session.recoveryPromise
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    if (session.active || session.interruptPromise) throw new Error('Wait for the current PenEcho Agent turn to finish before changing models.')
    const connection = this.resolveConnection(String(connectionId || ''))
    if (!connection) throw Object.assign(new Error('The selected AI connection was not found. Refresh AI connections.'), { code:'CONNECTION_STALE', status:409 })
    if (connection.provider !== 'codex-cli') throw new Error('The selected AI connection cannot use Codex Native PenEcho Agent.')
    session.connectionId=String(connection.id || connectionId)
    session.connectionFingerprint=codexConnectionFingerprint(connection)
    session.connection=connection
    session.model=configured(connection.cliModel)
    session.effort=configured(connection.effort)
    session.requestTraceConnection={ ...requestTraceConnection(connection,session.model), executable:'codex' }
    session.binding=binding
    session.send=send
    this.logConversation(session,'connection-change')
    this.traceConversation(session,'connection-change')
    this.send(session,'ready',{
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
      connectionChanged:true,
      backlog:[],
    })
    this.send(session,'agent_status',{status:'idle'})
    return session
  }

  setWebSearchEnabled(session, enabled) {
    if (Boolean(enabled) !== session.webSearch.enabled) throw new Error('Internet Search changed. Start a new PenEcho Agent conversation before submitting this turn.')
    return session.webSearch.enabled
  }
}
