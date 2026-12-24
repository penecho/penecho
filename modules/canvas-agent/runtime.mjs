import { createRequire } from 'node:module'
import { DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS } from '../../packages/agent-core/model-timeout.mjs'
import { assertCanvasAgentModelBackend } from './model-backend.mjs'
import { boundedText } from '../../packages/agent-core/text.mjs'
import { HARNESS_RUNTIME_PLUGIN_ALLOWLIST } from '../../packages/agent-core/loop.mjs'
import { CANVAS_AGENT_CONTEXT_WINDOW, CANVAS_AGENT_COMPACTION_THRESHOLD_RATIO, CANVAS_AGENT_REQUEST_IMAGE_MAX_PIXELS, connectionProfile, resolveCanvasAgentRequestEffort } from '../../packages/agent-core/connection-profile.mjs'
import { DEFAULT_CANVAS_AGENT_TURN_LIMIT } from './runtime/limits.mjs'
import { loadCanvasAgentContract, loadCanvasAgentVisualExplorerContract, loadCanvasAgentVisualSkills } from './runtime/contracts.mjs'
import { withParts } from '../../packages/platform/class-parts.js'
import ProvidersPart from './runtime/host/providers.mjs'
import ConnectPart from './runtime/host/connect.mjs'
import EventsPart from './runtime/host/events.mjs'
import TracingPart from './runtime/host/tracing.mjs'
import SettingsPart from './runtime/host/settings.mjs'
import SubmitPart from './runtime/host/submit.mjs'
import BrowserToolsPart from './runtime/host/browser-tools.mjs'

const require = createRequire(import.meta.url)
const { fetchPublicResource } = require('../../packages/platform/public-fetch.js')

export { CANVAS_AGENT_MAX_TURN_ATTACHMENTS, MIN_CANVAS_AGENT_TURN_LIMIT, DEFAULT_CANVAS_AGENT_TURN_LIMIT, CANVAS_AGENT_MAX_TOOL_CALLS_PER_USER_TURN } from './runtime/limits.mjs'
export { PERSONA, loadCanvasAgentContract, loadCanvasAgentVisualExplorerContract, loadCanvasAgentVisualSkills } from './runtime/contracts.mjs'
export { normalizeResolvedWidgetCapabilities, publicWidgetCapabilities, loadCanvasAgentPublicApi } from './runtime/widget-contracts.mjs'
export { isCanvasAgentHandwritingImageName, canvasAgentHandwritingAdmissionDiagnostic, canvasBrowserToolError } from './runtime/browser-errors.mjs'
export { acquireProjectRoot, releaseProjectRoot, publicSessionProject, projectSessionCapabilities, createProjectRuntimeDirectory, removeProjectRuntimeDirectory, createSelectedFileSnapshot, normalizeCanvasAgentTurnFileIds, prepareCanvasAgentTurnFiles, discardCanvasAgentTurnFiles, clearCanvasAgentTurnFiles } from './runtime/project-folder.mjs'
export { parseCanvasTitleEnvelope } from './runtime/title.mjs'
export { redactPublicProjectValue, publicSessionEvent, conversationLogEvent, requestTraceConnection } from './runtime/events.mjs'
export { testCanvasSearchProviders } from './runtime/web-search.mjs'
export { createItemSchema } from './runtime/schemas.mjs'
export { freshVisualExplainerBudget, freshVisualExplorerBudget, freshCanvasAgentTurnBudget, validateVisualExplorerSkillMarkup } from './runtime/visual-explorer.mjs'
export { admitInitialCanvasState } from './runtime/layout.mjs'
export { createCanvasTools } from './runtime/canvas-tools.mjs'
export { createCanvasAgentNativeRuntime } from './runtime/plugins.mjs'
export { CANVAS_AGENT_CONTEXT_WINDOW, CANVAS_AGENT_COMPACTION_THRESHOLD_RATIO, CANVAS_AGENT_REQUEST_IMAGE_MAX_PIXELS }

export { HARNESS_RUNTIME_PLUGIN_ALLOWLIST }

export { boundedText }

export { resolveCanvasAgentRequestEffort }

export { connectionProfile }

export class CanvasHarnessHost {
  constructor({ stateDirectory, rootDirectory, resolveConnection, prepareConnection = async () => {}, listConnections, resolveWebSearch = () => null, resolveWidgetCapabilities = () => ({ professionalEnabled:false, privatePlugins:[] }), resolveProject = async () => null, fileResources = null, callCli = null, modelBackend = null, capabilities = {}, modelTimeoutMs = () => DEFAULT_CANVAS_AGENT_IDLE_TIMEOUT_MS, canvasAgentTurnLimit = () => DEFAULT_CANVAS_AGENT_TURN_LIMIT, logger = () => {}, conversationLogger = null, conversationTrace = null, observeDecisionProtocol = null, onModelUsage = null, publicFetch = fetchPublicResource }) {
    this.stateDirectory = stateDirectory
    this.rootDirectory = rootDirectory
    this.prepareConnection = prepareConnection
    this.resolveConnection = resolveConnection
    this.listConnections = listConnections
    this.resolveWebSearch = resolveWebSearch
    this.resolveWidgetCapabilities = resolveWidgetCapabilities
    this.resolveProject = resolveProject
    this.fileResources = fileResources
    this.callCli = callCli
    this.modelBackend = modelBackend ? assertCanvasAgentModelBackend(modelBackend) : null
    this.capabilities = Object.freeze({
      localConnections:modelBackend ? false : true,
      cli:modelBackend ? false : true,
      hostProjects:modelBackend ? false : true,
      publicWeb:modelBackend ? false : true,
      ...capabilities,
    })
    this.modelTimeoutMs = modelTimeoutMs
    this.canvasAgentTurnLimit = canvasAgentTurnLimit
    this.logger = logger
    this.conversationLogger = typeof conversationLogger === 'function' ? conversationLogger : null
    this.observeDecisionProtocol = typeof observeDecisionProtocol === 'function' ? observeDecisionProtocol : null
    this.conversationTrace = typeof conversationTrace === 'function' ? conversationTrace : null
    this.onModelUsage = typeof onModelUsage === 'function' ? onModelUsage : null
    this.publicFetch = publicFetch
    this.publicApiDiscovery = null
    this.generalHtmlContract = loadCanvasAgentContract(rootDirectory,'general-html-contract.md',8_000,'General HTML')
    this.professionalDiagramsContract = null
    this.visualExplorerContract = loadCanvasAgentVisualExplorerContract(rootDirectory)
    this.visualSkillContracts = loadCanvasAgentVisualSkills(rootDirectory)
    this.context = null
    this.sessions = new Map()
    this.resumeIndex = new Map()
    this.credentialRefs = new Map()
    this.piAiProviders = null
    this.cliAdapter = null
    this.cliRegistration = null
    this.cliModule = null
    this.initializing = null
    this.maintenance = null
  }

  async initialize() {
    if (this.context) return this.context
    if (this.initializing) return this.initializing
    this.initializing = this.createContext().finally(() => { this.initializing = null })
    this.context = await this.initializing
    return this.context
  }
}

// The rest of the class, by subject. Every part works on the same object.
withParts(CanvasHarnessHost, [ProvidersPart, ConnectPart, EventsPart, TracingPart, SettingsPart, SubmitPart, BrowserToolsPart])
