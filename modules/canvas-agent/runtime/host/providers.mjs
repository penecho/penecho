// The models and programs a session can use.
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { updateVolatile } from '@deepseek-ai/cosmokit'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import * as FsObservationPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import { admitCanvasAgentDecisionStream } from '../../decision-admission.mjs'
import PenEchoAttachmentStore, { PENECHO_ATTACHMENT_NORMALIZATION } from '../../../../packages/agent-core/image-attachments.mjs'
import { BackgroundMaintenance } from '../../background-maintenance.mjs'
import { PenEchoCredentials, mountAgentLoop, mountLoopServices, mountPiAi, mountRuntimePlugin, validatePiProviders } from '../../../../packages/agent-core/loop.mjs'
import { connectionProfile } from '../../../../packages/agent-core/connection-profile.mjs'
import { PERSONA } from '../contracts.mjs'
import { loadCanvasAgentPublicApi } from '../widget-contracts.mjs'
import { ProjectFileSystem } from '../project-folder.mjs'
import { projectRipgrepExecutable } from '../project-search.mjs'

export default class Providers {
  async loadPublicApiDiscovery() {
    return loadCanvasAgentPublicApi(this)
  }

  async createContext() {
    const ctx = new Context()
    await mountRuntimePlugin(ctx, 'timer', Timer)
    if (this.capabilities.localConnections) {
      await mountRuntimePlugin(ctx, 'penecho-credentials', PenEchoCredentials)
      ctx.credentials.resolveSecret = ref => {
        const connectionId = this.credentialRefs.get(ref)
        return connectionId ? this.resolveConnection(connectionId)?.apiKey : undefined
      }
    }
    await mountRuntimePlugin(ctx, 'attachment-local', PenEchoAttachmentStore, { dshHome:join(this.stateDirectory, 'deepseek-harness'), ...PENECHO_ATTACHMENT_NORMALIZATION })
    ctx.attachments.requestImageObserver = record => this.traceModelRequestImage(record)
    ctx.attachments.retentionProtected = relative => {
      for (const session of this.sessions.values()) {
        if (!session.handle || (!session.retentionAdmission && ['idle','disposed'].includes(session.handle.agent.status))) continue
        if (relative.startsWith('request-images/')) return true
        const id = `sha256:${relative.split('/').at(-1)}`
        if (session.attachmentRefs.has(id) || session.activeCaptureAttachmentId===id) return true
        for (const capture of session.captureCache.values()) if (capture.attachment?.attachmentId===id) return true
      }
      return false
    }
    this.maintenance = new BackgroundMaintenance({
      tasks:[{ name:'agent-attachments', run:options=>ctx.attachments.cleanupExpiredFiles(options) }],
      logger:record=>this.logger({ type:'canvas-agent-retention-warning', ...record }),
    })
    await mountLoopServices(ctx, { persona:PERSONA })
    if (this.capabilities.localConnections) this.piAiProviders = await mountPiAi(ctx)
    if (this.capabilities.cli) {
      this.cliModule ||= await import('../../cli-adapter.mjs')
      this.callCli ||= this.cliModule.callPenEchoCli
      await mountRuntimePlugin(ctx, 'penecho-cli-llm', this.cliModule.PenEchoCliLlmPlugin, { host:this })
    }
    if (this.modelBackend) await this.modelBackend.install(ctx, { host:this })
    if (this.capabilities.hostProjects) {
      await projectRipgrepExecutable()
      await mountRuntimePlugin(ctx, 'project-fs', ProjectFileSystem, { cwd:this.rootDirectory })
      await mountRuntimePlugin(ctx, 'fs-observation-policy', FsObservationPolicy)
    }
    await mountAgentLoop(ctx)
    ctx.on('llm/stream', (options,next) => {
      if (!isAgentLoopRequest(options) || options.purpose) return next()
      const session=this.canvasSessionForHarnessSessionId(options.sessionId)
      if(!session)return next()
      return admitCanvasAgentDecisionStream(next(), {
        session,
        availableTools:(options.tools||[]).map(tool=>String(tool?.name||'')).filter(Boolean),
      })
    }, { global:true })
    if (this.capabilities.maintenance!==false) this.maintenance.start()
    return ctx
  }

  installCliAdapter(ctx) {
    if (this.cliAdapter) return
    if (!this.cliModule) throw new Error('PenEcho Agent CLI adapter module is unavailable.')
    this.cliAdapter = new this.cliModule.PenEchoCliAdapter({
      callCli:this.callCli,
      attachments:() => ctx.attachments,
      timeoutMs:this.modelTimeoutMs,
      onDiagnostic:diagnostic => this.traceCliDiagnostic(diagnostic),
    })
    this.refreshCliProviders(ctx)
  }

  refreshCliProviders(ctx = this.context) {
    if (!ctx || !this.cliAdapter) return []
    const requestConnections = [...this.sessions.values()].map(session => session.requestEffortConnection).filter(Boolean)
    const routes = this.cliAdapter.replaceConnections([...this.listConnections(), ...requestConnections])
    if (this.cliRegistration) this.cliRegistration.replace(routes)
    else if (routes.length) this.cliRegistration = ctx.llm.registerAdapter(routes, this.cliAdapter)
    return routes
  }

  async refreshProviders() {
    const ctx = await this.initialize()
    if (this.modelBackend) return await this.modelBackend.refresh?.(ctx, { host:this }) || {}
    const providers = {}, credentialRefs = new Map()
    for (const connection of this.listConnections()) {
      if (connection?.provider !== 'api' || !connection.apiKey || !connection.apiModel || !connection.apiUrl) continue
      const profile = connectionProfile(connection, this.modelTimeoutMs(connection.id))
      providers[profile.provider] = profile.config
      credentialRefs.set(profile.apiKeyEnv, connection.id)
      providers[profile.provider].apiKeyEnv = profile.apiKeyEnv
    }
    for (const session of this.sessions.values()) {
      const connection = session.requestEffortConnection
      if (connection?.provider !== 'api' || !connection.apiModel || !connection.apiUrl) continue
      const source = this.resolveConnection(session.connectionId)
      if (!source?.apiKey) continue
      const profile = connectionProfile({ ...connection, hosted:source.hosted, apiKey:source.apiKey }, this.modelTimeoutMs(session.connectionId))
      providers[profile.provider] = { ...profile.config, apiKeyEnv:profile.apiKeyEnv }
      credentialRefs.set(profile.apiKeyEnv, session.connectionId)
    }
    if (this.piAiProviders) {
      // Pi's configuration is host-owned and stays in memory. Validate before
      // publishing; do not mount the upstream settings/profile migration UI.
      const validated = validatePiProviders(providers)
      updateVolatile(this.piAiProviders, validated)
      this.credentialRefs = credentialRefs
      ctx.emit('loader/volatile-update')
    }
    this.refreshCliProviders(ctx)
    return providers
  }
}
