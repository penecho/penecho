// Limits of the talk with Codex, how it is started, and the notices it sends.


export const MAX_PROTOCOL_BYTES = 48 * 1024 * 1024
export const MAX_STDERR_BYTES = 16 * 1024
export const SESSION_TTL_MS = 30_000
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
export const INTERRUPT_REQUEST_TIMEOUT_MS = 5_000
export const MAX_BACKLOG = 500
export const MAX_AGENT_RESPONSE_CHARS = 400_000
export const MAX_NATIVE_PROGRESS_SCAN_CHARS = 512
export const CODEX_CLI_RESOLUTION_CACHE_VERSION = 2
export const CODEX_MODEL_IMAGE_REQUEST_POLICY = Object.freeze({ maxPixels:2048 * 2048, maxBytes:5 * 1024 * 1024 })
export const CODEX_DISABLED_FEATURES = Object.freeze([
  'apps', 'auth_elicitation', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'code_mode', 'computer_use',
  'goals', 'hooks', 'image_generation', 'in_app_browser', 'memories', 'multi_agent', 'multi_agent_v2', 'network_proxy', 'plugins', 'plugin_sharing',
  'recommended_plugins', 'remote_plugin', 'skill_search',
  'request_permissions_tool', 'shell_snapshot', 'shell_tool', 'skill_mcp_dependency_install', 'tool_call_mcp_elicitation', 'tool_suggest', 'unified_exec', 'workspace_dependencies',
  'view_image',
])
export const CODEX_STRICT_CONFIG = Object.freeze([
  'approval_policy="never"',
  'web_search="disabled"',
  'mcp_servers={}',
  'project_doc_max_bytes=0',
  'project_root_markers=[]',
  'include_environment_context=false',
  'include_apps_instructions=false',
  'include_collaboration_mode_instructions=false',
  'skills.include_instructions=false',
  'skills.bundled.enabled=false',
  'orchestrator.skills.enabled=false',
  'orchestrator.mcp.enabled=false',
  'memories.generate_memories=false',
  'memories.use_memories=false',
  'memories.dedicated_tools=false',
  'notify=[]',
  'check_for_update_on_startup=false',
  'analytics.enabled=false',
  'feedback.enabled=false',
  'history.persistence="none"',
])
export const CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS = new Set([
  'item/started',
  'item/reasoning/summaryPartAdded',
  'item/reasoning/summaryTextDelta',
  'item/reasoning/textDelta',
  'item/plan/delta',
  'item/commandExecution/outputDelta',
  'item/commandExecution/terminalInteraction',
  'item/fileChange/outputDelta',
  'item/fileChange/patchUpdated',
  'item/mcpToolCall/progress',
  'item/autoApprovalReview/started',
  'item/autoApprovalReview/completed',
  'autoApprovalReview/strictReviewRequired',
  'turn/plan/updated',
  'turn/diff/updated',
])
export const CODEX_NATIVE_KNOWN_NOTIFICATIONS = new Set([
  ...CODEX_NATIVE_TURN_ACTIVITY_NOTIFICATIONS,
  'error',
  'thread/closed',
  'thread/tokenUsage/updated',
  'thread/compacted',
  'turn/started',
  'turn/completed',
  'rawResponseItem/completed',
  'rawResponse/completed',
  'item/agentMessage/delta',
  'item/completed',
])
