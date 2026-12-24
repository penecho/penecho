// What Codex reports while it works.
import { CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS, MAX_AGENT_RESPONSE_CHARS } from '../limits.mjs'
import { agentMessageText, compactUsage, nativeRawDecisionCall, safeError } from '../messages.mjs'

export default class Notices {
  handleNotification(session, method, params) {
    if (session.disposed) return
    this.recordNativeNotification(session,method,params)
    if (params?.threadId !== undefined && String(params.threadId) !== String(session.threadId)) {
      this.invalidateSession(session, new Error('Codex app-server emitted a notification for another thread.')).catch(() => {})
      return
    }
    const active = session.active
    if (method === 'error') {
      const turnId = String(params?.turnId || '')
      if (params?.willRetry === false) {
        if (turnId && (!active?.turnId || turnId !== active.turnId)) {
          this.invalidateSession(session, new Error('Codex app-server reported a fatal error for another turn.')).catch(() => {})
          return
        }
        const message = String(params?.error?.message || params?.message || params?.error || 'Codex app-server reported a fatal error.')
        this.failTurn(session, new Error(safeError(message))).catch(() => {})
      }
      return
    }
    if (method === 'thread/closed') {
      this.invalidateSession(session, new Error('Codex app-server closed the PenEcho Agent thread.')).catch(() => {})
      return
    }
    if (method === 'thread/tokenUsage/updated') {
      const turnId = String(params?.turnId || '')
      if (!active) return
      if (!params?.threadId || String(params.threadId) !== String(session.threadId) || !active.turnId || !turnId || turnId !== active.turnId) {
        this.invalidateSession(session, new Error('Codex app-server emitted token usage for another turn.')).catch(() => {})
        return
      }
      const usage = compactUsage(params.tokenUsage)
      active.usage = usage
      if(usage?.total)session.reportedUsageTotal=usage.total
      this.emitPublicEvent(session, { kind:'token_usage', turn:session.turnNumber, tokenUsage:usage })
      return
    }
    if (method === 'thread/compacted' || (method === 'item/completed' && String(params.item?.type || '') === 'contextCompaction')) {
      const turnId = String(params.turnId || '')
      if (!active || !params?.threadId || String(params.threadId) !== String(session.threadId) || !turnId || turnId !== active.turnId) {
        this.invalidateSession(session, new Error('Codex app-server emitted compaction for another turn.')).catch(() => {})
        return
      }
      if (!active.compactionEmitted) {
        active.compactionEmitted = true
        this.emitPublicEvent(session, { kind:'compaction', mode:'native', turn:session.turnNumber })
      }
      return
    }
    if (method === 'turn/started') {
      const startedTurnId = String(params.turn?.id || '')
      if (!active || !params?.threadId || String(params.threadId) !== String(session.threadId) || !startedTurnId || (active.turnId && active.turnId !== startedTurnId)) {
        this.invalidateSession(session, new Error('Codex app-server emitted a mismatched turn id.')).catch(() => {})
        return
      }
      active.turnId = startedTurnId
      active.activityDiagnostics?.phase('awaiting-model-events')
      this.recordNativeActivity(active, 'turn/started')
      return
    }
    if (!active) return
    if (!active.turnId) return
    if ((method === 'rawResponseItem/completed' || method === 'rawResponse/completed')
      && (!params?.threadId || String(params.threadId) !== String(session.threadId) || !params?.turnId || String(params.turnId) !== active.turnId)) {
      this.invalidateSession(session, new Error('Codex app-server emitted a raw response event for another turn.')).catch(() => {})
      return
    }
    if (method === 'rawResponseItem/completed') {
      this.recordNativeActivity(active, 'rawResponseItem/completed')
      const item=params?.item,type=String(item?.type||'')
      if(type==='function_call'||type==='custom_tool_call'){
        active.activityDiagnostics?.phase('awaiting-raw-boundary')
        if(!active.rawDecisionCalls.length)this.expireUncalledNativeToolBoundaries(session,active)
        active.rawDecisionCalls.push(nativeRawDecisionCall(item))
      }
      return
    }
    if (method === 'rawResponse/completed') {
      this.recordNativeActivity(active, 'rawResponse/completed')
      if(!active.rawDecisionCalls.length)this.expireUncalledNativeToolBoundaries(session,active)
      this.sealNativeAssistantResponse(session,active)
      this.sealNativeToolDecision(session,active,params)
      active.activityDiagnostics?.phase(active.sealedDecisionBatches.at(-1)?.count ? 'awaiting-tool-request' : 'awaiting-model-events')
      return
    }
    const itemNotification = method.startsWith('item/'), turnActivity = CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS.has(method)
    if ((itemNotification || turnActivity) && (!params?.threadId || String(params.threadId) !== String(session.threadId)
      || !params?.turnId || String(params.turnId) !== active.turnId)) {
      this.invalidateSession(session, new Error(itemNotification
        ? 'Codex app-server emitted an item for another turn.'
        : 'Codex app-server emitted progress for another turn.')).catch(() => {})
      return
    }
    if (turnActivity) {
      this.recordNativeActivity(active, method)
      return
    }
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      this.recordNativeActivity(active, 'item/agentMessage/delta')
      active.text += params.delta
      if (active.text.length > MAX_AGENT_RESPONSE_CHARS) {
        this.failTurn(session, new Error('Codex app-server response is too large.'), { close:true }).catch(() => {})
        return
      }
      this.projectNativeProgress(session,active)
      return
    }
    if (method === 'item/completed') {
      this.recordNativeActivity(active, 'item/completed')
      const text = agentMessageText(params.item)
      this.appendNativeAssistantMessage(active,text)
      this.projectNativeProgress(session,active)
      if(active.text.length>MAX_AGENT_RESPONSE_CHARS){
        this.failTurn(session,new Error('Codex app-server response is too large.'),{close:true}).catch(()=>{})
      }
      return
    }
    if (method === 'turn/completed') {
      const turnId = String(params.turn?.id || '')
      if (!params?.threadId || String(params.threadId) !== String(session.threadId) || !turnId || turnId !== active.turnId) {
        this.invalidateSession(session, new Error('Codex app-server completed another turn.')).catch(() => {})
        return
      }
      const status = String(params.turn?.status || '')
      if (status !== 'completed') {
        this.failTurn(session, new Error(`Codex app-server turn ${status || 'failed'}.`)).catch(() => {})
        return
      }
      if (!active.text.trim()) {
        const text = (Array.isArray(params.turn?.items) ? params.turn.items.map(agentMessageText).filter(Boolean) : []).at(-1)
        this.appendNativeAssistantMessage(active,text)
      }
      this.sealNativeAssistantResponse(session,active)
      if (!active.text.trim()) {
        this.failTurn(session, new Error('Codex app-server returned no assistant response.'), { close:true }).catch(() => {})
        return
      }
      active.succeed()
      return
    }
  }
}
