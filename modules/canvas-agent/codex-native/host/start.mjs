// Starting Codex, and another copy of it when one does not fit.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { addCodexNativeCaptureContract } from '../captures.mjs'
import { codexCliResolutionKey, codexConnectionFingerprint, codexNeedsInstall, systemCodexFallbacks, writeCodexCliResolutions } from '../programs.mjs'
import { safeError } from '../messages.mjs'

const require = createRequire(import.meta.url)
const { canonicalFile } = require('../../../../packages/providers/cli-discovery.js')

export default class Start {
  persistPreferredCliExecutables() {
    try { writeCodexCliResolutions(this.stateDirectory,this.preferredCliExecutables) }
    catch(error) { this.logger({type:'codex-native-cli-resolution-cache-error',error:safeError(error)}) }
  }

  rememberPreferredCli(connection, executable) {
    const key=codexCliResolutionKey(connection),selected=String(executable||'').trim(),current=this.preferredCliExecutables.get(key)
    if(!selected||current&&canonicalFile(current)===canonicalFile(selected))return
    this.preferredCliExecutables.set(key,selected)
    this.persistPreferredCliExecutables()
  }

  forgetPreferredCli(connection, executable = '') {
    const key=codexCliResolutionKey(connection),current=this.preferredCliExecutables.get(key),failed=String(executable||'').trim()
    if(!current||failed&&canonicalFile(current)!==canonicalFile(failed))return
    this.preferredCliExecutables.delete(key)
    this.persistPreferredCliExecutables()
  }

  nativeTools(session) {
    if (!session?.native || typeof session.native.dynamicTools !== 'function') throw new Error('Codex Native tools are unavailable.')
    return addCodexNativeCaptureContract(session.native.dynamicTools())
  }

  async startCandidate(session, connection, candidate, lifecycle, failures) {
    if (session.disposed || session.lifecycle !== lifecycle) throw new Error('Codex Native PenEcho Agent session was closed during startup.')
    const executable=String(candidate?.executable || '').trim()
    if (!executable) return null
    const source=String(candidate?.source || 'configured').slice(0,32),candidateConnection={...connection,cliPath:executable}
    let starting=true,startupFailure=null
    const process = this.createAppServer({
      connection:candidateConnection,
      env:this.env,
      logger:this.logger,
      runtimeDirectory:join(this.stateDirectory,'codex-native','runtime'),
      diagnosticsEnabled:Boolean(session.nativeActivityDiagnostics),
      diagnostics:session.nativeActivityDiagnostics,
      onNotification:(method, params) => this.handleNotification(session, method, params),
      onRequest:(id, method, params) => this.handleServerRequest(session, id, method, params),
      ...(session.nativeActivityDiagnostics ? { onToolReply:event => {
          const active=session.active
          if (event?.stage !== 'written') return
          const belongsToActiveTurn=active?.activityDiagnosticRequestIds?.delete(event.requestId) === true
          if (!belongsToActiveTurn) return
          active?.activityDiagnostics?.tool('reply-written')
          active?.activityDiagnostics?.phase('tool-reply-written')
          active?.activityDiagnostics?.phase('awaiting-model-events')
        } } : {}),
      onGone:error => {
        if (starting) startupFailure ||= error
        else if (session.process === process) this.invalidateSession(session, error).catch(() => {})
      },
    })
    session.process = process
    try {
      const threadId = await process.start({
        model:connection.cliModel,
        cwd:session.project?.kind === 'folder' ? session.project.path : session.projectRuntimeDirectory,
        baseInstructions:session.native.instructions(),
        dynamicTools:this.nativeTools(session),
      })
      starting=false
      if (startupFailure) throw startupFailure
      if (session.disposed || session.lifecycle !== lifecycle) throw new Error('Codex Native PenEcho Agent session was closed during startup.')
      session.threadId = threadId
      session.reportedUsageTotal = null
      session.cliSource = source
      this.rememberPreferredCli(connection,executable)
      this.logger({type:'codex-native-cli-selected',source,fallbackCount:failures.length})
      session.traceDecisionProtocol?.({kind:'native-cli-selected',source,fallbackCount:failures.length})
      return threadId
    } catch (error) {
      starting=false
      if (session.process === process) session.process=null
      session.threadId=null
      await process.close().catch(() => {})
      if (session.disposed || session.lifecycle !== lifecycle) throw new Error('Codex Native PenEcho Agent session was closed during startup.')
      this.forgetPreferredCli(connection,executable)
      failures.push({source,error})
      this.logger({type:'codex-native-cli-candidate-failed',source,error:safeError(error)})
      session.traceDecisionProtocol?.({kind:'native-cli-candidate-failed',source,error:safeError(error)})
      return null
    }
  }

  async compatibleCandidate(session, connection, candidate, failures) {
    const executable=String(candidate?.executable||'').trim(),source=String(candidate?.source||'configured').slice(0,32)
    if(!executable)return null
    try{
      const version=String(candidate.detectedVersion||await this.inspectCliCandidate(candidate)).slice(0,200)
      return{...candidate,detectedVersion:version}
    }catch(error){
      this.forgetPreferredCli(connection,executable)
      failures.push({source,error})
      this.logger({type:'codex-native-cli-candidate-rejected',source,error:safeError(error)})
      session.traceDecisionProtocol?.({kind:'native-cli-candidate-rejected',source,error:safeError(error)})
      return null
    }
  }

  async ensureStarted(session) {
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    if (session.recoveryPromise) await session.recoveryPromise
    if (!this.sessions.has(session?.id) || session.disposed) throw new Error('Codex Native PenEcho Agent session is closed.')
    const connection = this.resolveConnection(session.connectionId)
    if (!connection) throw new Error('The Codex Native PenEcho Agent connection is unavailable.')
    if (codexConnectionFingerprint(connection) !== session.connectionFingerprint) {
      throw new Error('The Codex Native PenEcho Agent connection changed. Start a new conversation before submitting this turn.')
    }
    if (connection.provider !== 'codex-cli') throw new Error('The Codex Native PenEcho Agent connection is unavailable.')
    if (session.process?.alive && session.threadId) return session.threadId
    if (session.startPromise) return session.startPromise
    const lifecycle = session.lifecycle
    const startPromise = (async () => {
      const candidates=await Promise.resolve(this.resolveCliCandidates(connection))
      if (!Array.isArray(candidates)) throw new Error('Codex CLI discovery returned an invalid result.')
      const resolutionKey=codexCliResolutionKey(connection),preferredExecutable=this.preferredCliExecutables.get(resolutionKey),preferred=preferredExecutable
        ? candidates.find(candidate=>canonicalFile(candidate?.executable||'')===canonicalFile(preferredExecutable))||null
        : null
      if(preferredExecutable&&!preferred)this.forgetPreferredCli(connection)
      const failures=[]
      if (preferred) {
        const compatible=await this.compatibleCandidate(session,connection,preferred,failures)
        if(compatible){
          const threadId=await this.startCandidate(session,connection,compatible,lifecycle,failures)
          if(threadId)return threadId
        }
      }
      // Use only the person's own installed Codex (CLI or desktop app). PenEcho never retains, installs, or downloads its own Codex copy.
      this.send(session,'agent_status',{status:'preparing',phase:'discovering'})
      session.active?.timeout?.activity()
      for(const candidate of systemCodexFallbacks(candidates,preferred)){
        const compatible=await this.compatibleCandidate(session,connection,candidate,failures)
        if(!compatible)continue
        const threadId=await this.startCandidate(session,connection,compatible,lifecycle,failures)
        if(threadId)return threadId
      }
      throw codexNeedsInstall(failures)
    })()
    session.startPromise = startPromise
    try {
      return await startPromise
    } finally {
      if (session.startPromise === startPromise) session.startPromise = null
    }
  }
}
