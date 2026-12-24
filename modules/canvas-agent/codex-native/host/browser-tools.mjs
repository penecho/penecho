// Asking the page to do something, and closing a session.
import { randomUUID } from 'node:crypto'
import { canvasBrowserToolError, releaseProjectRoot, removeProjectRuntimeDirectory } from '../../runtime.mjs'
import { safeError } from '../messages.mjs'

export default class BrowserTools {
  callBrowserTool(session, name, args, callId, signal, timeoutMs = 45_000) {
    if (signal?.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : Object.assign(new Error(`Canvas tool ${name} was cancelled.`), {name:'AbortError'}))
    if (!session.connected) return Promise.reject(new Error('Canvas browser disconnected during tool execution.'))
    const requestId = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(requestId)
        reject(new Error(`Canvas tool ${name} timed out.`))
      }, Math.max(1_000, Number(timeoutMs) || 45_000))
      const abort = () => {
        clearTimeout(timer)
        session.pending.delete(requestId)
        reject(signal?.reason instanceof Error ? signal.reason : new Error(`Canvas tool ${name} was cancelled.`))
      }
      signal?.addEventListener('abort', abort, { once:true })
      session.pending.set(requestId, {
        resolve:value => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(value) },
        reject:error => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(error) },
      })
      this.send(session, 'tool_request', { requestId, callId:String(callId), name, arguments:args })
    })
  }

  resolveToolResult(session, payload) {
    const requestId=String(payload?.requestId || ''),pending = session.pending.get(requestId)
    if (!pending) {
      if (session.ignoredToolResultIds.delete(requestId)) return false
      throw new Error('Canvas tool result does not match a pending request.')
    }
    session.pending.delete(requestId)
    if (payload.ok === false) {
      pending.reject(canvasBrowserToolError(payload.error))
    } else pending.resolve(payload.result)
    return true
  }

  async disconnect(session, binding) {
    if (binding !== undefined && session.binding !== binding) return false
    session.connected = false
    session.send = null
    const disconnectError = new Error('Canvas browser disconnected during tool execution.')
    const active = session.active
    if (active) {
      await this.invalidateSession(session, new Error('Codex Native PenEcho Agent turn interrupted by browser disconnect.'))
      return true
    }
    await this.abortToolWork(session, disconnectError)
    clearTimeout(session.expiryTimer)
    session.expiryTimer = setTimeout(() => { this.disposeSession(session).catch(() => {}) }, this.sessionTtlMs)
    session.expiryTimer.unref?.()
    return true
  }

  async disposeSession(session) {
    if (session?.disposePromise) return session.disposePromise
    if (!this.sessions.has(session?.id)) return
    this.sessions.delete(session.id)
    this.resumeIndex.delete(session.resumeHash)
    session.lifecycle += 1
    session.disposed = true
    const recoveryPromise=session.recoveryPromise
    session.disposePromise = (async () => {
      clearTimeout(session.expiryTimer)
      if(recoveryPromise)await recoveryPromise.catch(()=>{})
      const active = session.active
      const interruption=active?.turnId&&session.process?.alive
        ? session.process.interrupt(session.threadId,active.turnId).catch(() => {})
        : null
      if (active) active.fail(new Error('Codex Native PenEcho Agent session closed.'))
      await this.abortToolWork(session, new Error('Codex Native PenEcho Agent session closed.'))
      if(interruption)await interruption
      session.decisionFeedbackCalls.clear()
      session.decisionFeedbackCallIds.clear()
      session.ignoredToolResultIds.clear()
      this.logConversation(session, 'end')
      this.traceConversation(session, 'end')
      try { await session.process?.close() } catch (error) { this.logger({ type:'codex-native-close-error', error:safeError(error) }) }
      releaseProjectRoot(session.projectRootLease)
      try { await removeProjectRuntimeDirectory(this.stateDirectory, session) } catch (error) { this.logger({ type:'canvas-agent-runtime-cleanup-error', error:safeError(error) }) }
    })()
    return session.disposePromise
  }

  async dispose() {
    if (this.disposing) return this.disposing
    const sessions = [...this.sessions.values()]
    this.disposing = (async () => {
      await Promise.allSettled(sessions.map(session => this.disposeSession(session)))
      await this.context.fiber.dispose().catch(() => {})
    })()
    return this.disposing
  }
}
