import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import PenEchoAttachmentStore, { PENECHO_ATTACHMENT_NORMALIZATION } from '../../packages/agent-core/image-attachments.mjs'
import { DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS } from '../../packages/agent-core/model-timeout.mjs'
import { SESSION_TTL_MS } from './codex-native/limits.mjs'
import { inspectCodexCandidateVersion, installedCodexCandidates, readCodexCliResolutions } from './codex-native/programs.mjs'
import { CodexNativeAppServerProcess } from './codex-native/process.mjs'
import { withParts } from '../../packages/platform/class-parts.js'
import ConnectPart from './codex-native/host/connect.mjs'
import StartPart from './codex-native/host/start.mjs'
import EventsPart from './codex-native/host/events.mjs'
import SettingsPart from './codex-native/host/settings.mjs'
import SubmitPart from './codex-native/host/submit.mjs'
import TurnPart from './codex-native/host/turn.mjs'
import AnswerPart from './codex-native/host/answer.mjs'
import ToolAdmissionPart from './codex-native/host/tool-admission.mjs'
import NoticesPart from './codex-native/host/notices.mjs'
import ToolCallsPart from './codex-native/host/tool-calls.mjs'
import BrowserToolsPart from './codex-native/host/browser-tools.mjs'
import TracingPart from './codex-native/host/tracing.mjs'

const require = createRequire(import.meta.url)
const { DEFAULT_CANVAS_AGENT_TURN_LIMIT } = require('./turn-limit.js')
const { fetchPublicResource } = require('../../packages/platform/public-fetch.js')

export { addCodexNativeCaptureContract, sanitizeCodexNativeCaptureMetadataText, nativeToolContentItems } from './codex-native/captures.mjs'
export { CodexNativeAppServerProcess } from './codex-native/process.mjs'

export class CodexNativeHost {
  constructor({
    stateDirectory,
    rootDirectory,
    resolveConnection,
    resolveWebSearch = () => null,
    resolveWidgetCapabilities = () => ({ professionalEnabled:false, privatePlugins:[] }),
    resolveProject = async () => null,
    modelTimeoutMs = () => DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS,
    canvasAgentTurnLimit = () => DEFAULT_CANVAS_AGENT_TURN_LIMIT,
    logger = () => {},
    conversationLogger = null,
    conversationTrace = null,
    onModelUsage = null,
    env = process.env,
    createAppServer = null,
    resolveCliCandidates = null,
    inspectCliCandidate = null,
    platform = process.platform,
    sessionTtlMs = SESSION_TTL_MS,
    publicFetch = fetchPublicResource,
  }) {
    this.stateDirectory = stateDirectory
    this.rootDirectory = rootDirectory
    this.resolveConnection = resolveConnection
    this.resolveWebSearch = resolveWebSearch
    this.resolveWidgetCapabilities = resolveWidgetCapabilities
    this.resolveProject = resolveProject
    this.modelTimeoutMs = modelTimeoutMs
    this.canvasAgentTurnLimit = canvasAgentTurnLimit
    this.logger = logger
    this.conversationLogger = typeof conversationLogger === 'function' ? conversationLogger : null
    this.conversationTrace = typeof conversationTrace === 'function' ? conversationTrace : null
    this.onModelUsage = typeof onModelUsage === 'function' ? onModelUsage : null
    this.env = env
    this.platform = platform
    if (typeof publicFetch !== 'function') throw new Error('Codex Native PenEcho Agent public fetch is invalid.')
    this.publicFetch = publicFetch
    this.createAppServer = createAppServer || (options => new CodexNativeAppServerProcess(options))
    this.resolveCliCandidates = resolveCliCandidates || (connection => installedCodexCandidates(connection,this.env,this.stateDirectory,this.platform))
    this.inspectCliCandidate = inspectCliCandidate || (candidate => inspectCodexCandidateVersion(candidate,this.env,this.stateDirectory,this.platform))
    this.preferredCliExecutables = readCodexCliResolutions(this.stateDirectory)
    this.sessionTtlMs = Math.max(1_000, Number(sessionTtlMs) || SESSION_TTL_MS)
    this.sessions = new Map()
    this.resumeIndex = new Map()
    this.context = new Context()
    this.attachments = new PenEchoAttachmentStore(this.context, { dshHome:join(stateDirectory, 'codex-native'), ...PENECHO_ATTACHMENT_NORMALIZATION })
    this.attachments.requestImageObserver = record => this.traceModelRequestImage(record)
    this.disposing = null
  }

  async initialize() { return this }
}

// The rest of the class, by subject. Every part works on the same object.
withParts(CodexNativeHost, [ConnectPart, StartPart, EventsPart, SettingsPart, SubmitPart, TurnPart, AnswerPart, ToolAdmissionPart, NoticesPart, ToolCallsPart, BrowserToolsPart, TracingPart])
