// How a turn ends, stops or fails.
import { canvasAgentConversationContinuity } from '../../conversation-continuity.mjs'
import { boundedText, redactPublicProjectValue } from '../../runtime.mjs'
import { safeError } from '../messages.mjs'

export default class Turn {
  async abortToolWork(session, error, active = session.active) {
    this.rejectNativeToolAdmission(active, error)
    for (const [requestId, pending] of session.pending) {
      session.pending.delete(requestId)
      session.ignoredToolResultIds.add(requestId)
      if (session.ignoredToolResultIds.size > 256) session.ignoredToolResultIds.delete(session.ignoredToolResultIds.values().next().value)
      pending.reject(error)
    }
    for (const [callId, controller] of session.toolAborts) {
      session.toolAborts.delete(callId)
      controller.abort(error)
    }
    const toolWork = session.toolQueue.catch(() => {})
    await toolWork
  }

  async cancel(session) {
    const active = session?.active
    if (!active) return
    const error = new Error('Codex Native PenEcho Agent turn cancelled.')
    if (!active.turnId) {
      await this.invalidateSession(session, error)
      return
    }
    if (!session.process?.alive) {
      await this.invalidateSession(session, error)
      return
    }
    active.inputController.abort(error)
    active.emitEnd('cancelled')
    const interruptPromise=session.process.interrupt(session.threadId, active.turnId)
    session.interruptPromise=interruptPromise
    try {
      await Promise.all([interruptPromise,this.abortToolWork(session, error, active)])
      this.send(session, 'agent_status', { status:'idle' })
    } catch (interruptError) {
      await this.invalidateSession(session, new Error(`Codex app-server interrupt failed: ${safeError(interruptError)}`))
    } finally {
      if(session.interruptPromise===interruptPromise)session.interruptPromise=null
    }
  }

  async failTurn(session, error, { close = false } = {}) {
    const active = session.active
    const failure = new Error(safeError(error))
    if (close) {
      await this.invalidateSession(session, failure)
    } else if (active) {
      active.fail(failure)
      await this.abortToolWork(session, failure, active)
    }
    this.send(session, 'agent_status', { status:'idle' })
  }

  async interruptFailedTurn(session, error) {
    const active = session?.active
    if (!active) return
    const failure = new Error(safeError(error))
    failure.name = error?.name || failure.name
    if (!active.turnId || !session.process?.alive) {
      await this.invalidateSession(session, failure)
      return
    }
    const interruptPromise = session.process.interrupt(session.threadId, active.turnId)
    session.interruptPromise = interruptPromise
    const toolAbortPromise = this.abortToolWork(session, failure, active)
    active.fail(failure)
    try {
      await Promise.all([interruptPromise, toolAbortPromise])
      this.send(session, 'agent_status', { status:'idle' })
    } catch (interruptError) {
      await this.invalidateSession(session, new Error(`Codex app-server interrupt failed after a recoverable turn error: ${safeError(interruptError)}`))
    } finally {
      if (session.interruptPromise === interruptPromise) session.interruptPromise = null
    }
  }

  concludeNativeTurnAfterTool(session, active, value) {
    setImmediate(() => {
      if (session.disposed || session.active !== active || active.settled || !active.turnId) return
      const message=boundedText(String(value?.message||'PenEcho Agent stopped the current turn.'),2_000), turnId=active.turnId
      this.emitPublicEvent(session,{kind:'assistant_message',turn:session.turnNumber,text:redactPublicProjectValue(message,session)})
      const interruptPromise=session.process?.alive
        ? session.process.interrupt(session.threadId,turnId)
        : Promise.resolve()
      session.interruptPromise=interruptPromise
      active.inputController.abort(new Error(message))
      active.emitEnd('blocked')
      interruptPromise.catch(error=>this.invalidateSession(session,new Error(`Codex app-server interrupt failed after a terminal Canvas tool result: ${safeError(error)}`)))
        .finally(()=>{if(session.interruptPromise===interruptPromise)session.interruptPromise=null})
    })
  }

  async invalidateSession(session, error) {
    if (!this.sessions.has(session?.id) || session.disposed) return
    if (session.recoveryPromise) return session.recoveryPromise
    const failure=error instanceof Error?error:new Error(safeError(error)),active=session.active,
      process=session.process,threadId=session.threadId,turnId=active?.turnId
    session.lifecycle+=1
    session.process=null
    session.threadId=null
    const recoveryPromise=(async()=>{
      if (active) active.fail(failure)
      await this.abortToolWork(session,failure,active)
      if(turnId&&process?.alive)await process.interrupt(threadId,turnId).catch(()=>{})
      try{await process?.close()}catch(closeError){this.logger({type:'codex-native-close-error',error:safeError(closeError)})}
      if (!session.disposed) {
        session.continuity=canvasAgentConversationContinuity(session.backlog)
        this.logger({type:'codex-native-session-recoverable',error:safeError(failure)})
        this.send(session,'agent_status',{status:'idle'})
      }
    })()
    session.recoveryPromise=recoveryPromise
    try{return await recoveryPromise}
    finally{if(session.recoveryPromise===recoveryPromise)session.recoveryPromise=null}
  }
}
