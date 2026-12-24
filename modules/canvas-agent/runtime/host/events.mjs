// What is sent to the page.
import { MAX_BACKLOG } from '../limits.mjs'

export default class Events {
  send(session, type, payload) {
    if (!session.connected || typeof session.send !== 'function') return
    // connect() emits ready before the HTTP layer's awaited assignment returns,
    // so pass the authoritative identity with every frame instead of asking the
    // socket closure to infer it from assignment timing.
    session.send(type, payload, { id:session.id, clientId:session.clientId })
  }

  emitPublicEvent(session, event) {
    session.backlog.push(event)
    if (session.backlog.length > MAX_BACKLOG) session.backlog.splice(0, session.backlog.length - MAX_BACKLOG)
    if (event.kind !== 'assistant_delta') this.logConversation(session, 'event', event)
    this.send(session, 'session_event', event)
  }

  activeProjectIds() {
    return [...new Set([...this.sessions.values()].flatMap(session=>[
      String(session.project?.id || ''),
      ...(Array.isArray(session.turnFiles) ? session.turnFiles.map(file=>String(file?.id || '')) : []),
    ]).filter(Boolean))]
  }

  canvasSessionForHarnessSessionId(value) {
    const harnessSessionId=String(value||'')
    if(!harnessSessionId)return null
    return [...this.sessions.values()].find(candidate=>String(candidate.handle?.agent?.id||'')===harnessSessionId)||null
  }
}
