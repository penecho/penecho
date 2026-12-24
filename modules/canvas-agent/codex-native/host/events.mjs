// What is sent to the page, and what Codex did.
import { CODEX_NATIVE_KNOWN_NOTIFICATIONS, CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS, MAX_BACKLOG } from '../limits.mjs'
import { safeError } from '../messages.mjs'

export default class Events {
  send(session, type, payload) {
    if (!session?.connected || typeof session.send !== 'function') return
    session.send(type, payload, { id:session.id, clientId:session.clientId })
  }

  emitPublicEvent(session, event) {
    if (session.disposed) return
    this.recordNativeActivity(session.active, `public/${String(event?.kind || '')}`)
    session.backlog.push(event)
    if (session.backlog.length > MAX_BACKLOG) session.backlog.splice(0, session.backlog.length - MAX_BACKLOG)
    if (event?.kind === 'assistant_delta' || event?.kind === 'user_message') {
      this.send(session, 'session_event', event)
      return
    }
    this.logConversation(session, 'event', event)
    this.traceConversation(session, 'event', event)
    this.send(session, 'session_event', event)
  }

  recordNativeActivity(active, source) {
    if (!active?.timeout) return
    active.timeout.activity()
    active.activityDiagnostics?.activity(source)
  }

  recordNativeNotification(session, method, params) {
    const active=session.active,diagnostics=active?.activityDiagnostics
    if (!diagnostics) return
    let category=CODEX_NATIVE_KNOWN_NOTIFICATIONS.has(method) ? 'recognized' : 'ignored'
    const threadId=params?.threadId
    if (threadId !== undefined && String(threadId) !== String(session.threadId)) category='mismatched'
    else if (active.turnId) {
      const expectedTurnId=method==='turn/started'||method==='turn/completed'
        ? String(params?.turn?.id || '')
        : String(params?.turnId || '')
      const requiresTurn=method==='turn/started'||method==='turn/completed'||method==='thread/tokenUsage/updated'
        ||method==='thread/compacted'||method==='rawResponseItem/completed'||method==='rawResponse/completed'
        ||method.startsWith('item/')||CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS.has(method)
      if (requiresTurn && (!expectedTurnId || expectedTurnId !== active.turnId)) category='mismatched'
    }
    diagnostics.notification(category,method)
  }

  traceNativeActivitySummary(session, active, reason) {
    const diagnostics=active?.activityDiagnostics
    if (!diagnostics || active.activitySummaryTraced) return
    try {
      const pendingAdmissions=[...active.pendingToolAdmissions.values()].reduce((count,entries)=>count+(Array.isArray(entries)?entries.length:0),0)
      const metadata=diagnostics.summary(reason,{
        processAlive:Boolean(session.process?.alive),
        pendingAppServerRequests:session.process?.pending?.size,
        rawBufferBytes:Buffer.byteLength(String(session.process?.buffer || ''),'utf8'),
        pendingRequests:session.pending.size,
        pendingAdmissions,
        executingTools:session.toolAborts.size,
      })
      active.activitySummaryTraced=true
      if (session.traceDecisionProtocol) session.traceDecisionProtocol({kind:'native-activity-summary',reason:String(reason||'unknown').slice(0,64),metadata})
      else this.logger({type:'codex-native-activity-summary',reason:String(reason||'unknown').slice(0,64),metadata})
    } catch (error) {
      try { this.logger({type:'codex-native-activity-summary-error',error:safeError(error)}) } catch {}
    }
  }
}
