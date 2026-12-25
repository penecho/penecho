// Asking the page to do something, and closing a session.
import { randomUUID } from 'node:crypto'
import { SESSION_TTL_MS, TOOL_TIMEOUT_MS } from '../limits.mjs'
import { canvasBrowserToolError } from '../browser-errors.mjs'
import { releaseProjectRoot, removeProjectRuntimeDirectory } from '../project-folder.mjs'

export default class BrowserTools {
  callBrowserTool(session, name, args, callId, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : Object.assign(new Error(`Canvas tool ${name} was cancelled.`), {name:'AbortError'}))
    if (!session.connected) return Promise.reject(new Error('Canvas browser disconnected during tool execution.'))
    const requestId = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(requestId)
        reject(new Error(`Canvas tool ${name} timed out.`))
      }, TOOL_TIMEOUT_MS)
      const abort = () => {
        clearTimeout(timer)
        session.pending.delete(requestId)
        reject(signal.reason instanceof Error ? signal.reason : new Error(`Canvas tool ${name} was cancelled.`))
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
    const pending = session.pending.get(String(payload?.requestId || ''))
    if (!pending) throw new Error('Canvas tool result does not match a pending request.')
    session.pending.delete(String(payload.requestId))
    if (payload.ok === false) {
      pending.reject(canvasBrowserToolError(payload.error))
    }
    else pending.resolve(payload.result)
  }

  disconnect(session, binding) {
    if (binding !== undefined && session.binding !== binding) return false
    session.connected = false
    session.send = null
    for (const [requestId, pending] of session.pending) {
      session.pending.delete(requestId)
      pending.reject(new Error('Canvas browser disconnected during tool execution.'))
    }
    session.handle.agent.cancel({ kind:'hook', reason:'canvas browser disconnected' })
    clearTimeout(session.expiryTimer)
    session.expiryTimer = setTimeout(() => { void this.disposeSession(session) }, SESSION_TTL_MS)
    return true
  }

  async disposeSession(session) {
    if (!this.sessions.has(session.id)) return
    clearTimeout(session.expiryTimer)
    this.sessions.delete(session.id)
    this.resumeIndex.delete(session.resumeHash)
    session.decisionFeedbackCalls?.clear()
    session.decisionFeedbackCallIds?.clear()
    this.logConversation(session, 'end')
    this.traceConversation(session, 'end')
    try { await session.handle.dispose() } catch (error) { this.logger({ type:'canvas-agent-dispose-error', error:String(error?.message || error) }) }
    releaseProjectRoot(session.projectRootLease)
    try { await removeProjectRuntimeDirectory(this.stateDirectory, session) } catch (error) { this.logger({ type:'canvas-agent-runtime-cleanup-error', error:String(error?.message || error) }) }
  }

  async dispose() {
    await this.maintenance?.close()
    await this.context?.attachments?.closeRetention?.()
    const sessions = [...this.sessions.values()]
    await Promise.allSettled(sessions.map(session => this.disposeSession(session)))
    if (this.context) await this.context.fiber.dispose()
    this.context = null
    this.cliAdapter = null
    this.cliRegistration = null
  }
}
