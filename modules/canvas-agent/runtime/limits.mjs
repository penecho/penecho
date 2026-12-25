// How much, how long and how often: the limits of the Canvas agent.
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'

const require = createRequire(import.meta.url)
const turnLimit = require('../turn-limit.js')

export const SESSION_TTL_MS = 30_000
export const TOOL_TIMEOUT_MS = 45_000
export const CANVAS_AGENT_CAPTURE_LIMITS = Object.freeze({
  basic:Object.freeze({ maxLongEdge:1024, maxPixels:520_000, maxBytes:700 * 1024 }),
  detail:Object.freeze({ maxLongEdge:1440, maxPixels:1_800_000, maxBytes:1200 * 1024 }),
})
export const MAX_CAPTURE_CACHE_ENTRIES = 5
export const MAX_CAPTURE_DELIVERY_EVENTS = 4
export const MAX_SESSION_ATTACHMENT_BYTES = 100 * 1024 * 1024
export const MAX_SESSION_ATTACHMENTS = 100
export const CANVAS_AGENT_MAX_TURN_ATTACHMENTS = 5
export const MAX_BACKLOG = 500
export const MAX_CONVERSATION_LOG_CHARS = 100_000
export const MAX_CONVERSATION_LOG_STRING_CHARS = 50_000
export const TAVILY_SEARCH_ENDPOINT = 'https://api.tavily.com/search'
export const DEEPSEEK_SEARCH_PROVIDERS = Object.freeze({
  'deepseek-official':Object.freeze({ label:'DeepSeek', endpoint:'https://api.deepseek.com/anthropic/v1/messages' }),
  'opencode-go':Object.freeze({ label:'OpenCode Go', endpoint:'https://opencode.ai/zen/go/v1/messages' }),
})
export const DEEPSEEK_SEARCH_MODEL = 'deepseek-v4-flash'
export const DEEPSEEK_SEARCH_API_VERSION = '2023-06-01'
export const DEEPSEEK_SEARCH_MAX_TOKENS = 4096
export const DEEPSEEK_SEARCH_MAX_USES = 5
export const CROSSREF_SEARCH_ENDPOINT = 'https://api.crossref.org/works'
export const ARXIV_SEARCH_ENDPOINT = 'https://export.arxiv.org/api/query'
export const GITHUB_REPOSITORY_SEARCH_ENDPOINT = 'https://api.github.com/search/repositories'
export const DUCKDUCKGO_SEARCH_ENDPOINT = 'https://html.duckduckgo.com/html/'
export const YAHOO_FINANCE_SEARCH_ENDPOINT = 'https://query1.finance.yahoo.com/v1/finance/search'
export const YAHOO_FINANCE_CHART_ENDPOINT = 'https://query1.finance.yahoo.com/v8/finance/chart/'
export const SEARCH_USER_AGENT = 'PenEcho/1.0 (+https://github.com/penecho/penecho)'
export const DUCKDUCKGO_USER_AGENT = 'Mozilla/5.0 (compatible; PenEcho/1.0; +https://github.com/penecho/penecho)'
export const YAHOO_FINANCE_USER_AGENT = 'Mozilla/5.0 (compatible; PenEcho/1.0; +https://github.com/penecho/penecho)'
export const MAX_WEB_SEARCH_RESPONSE_BYTES = 2 * 1024 * 1024
export const MAX_WEB_SEARCH_RESULTS = 10
export const MAX_WEB_READ_RESULT_CHARS = 50_000
export const WEB_READ_TIMEOUT_MS = 12_000
export const MAX_CANVAS_AGENT_PRIVATE_PLUGINS = 12
export const MAX_CANVAS_AGENT_PRIVATE_PLUGIN_BYTES = 100_000
export const MAX_CANVAS_AGENT_PRIVATE_PLUGIN_TOTAL_BYTES = 400 * 1024
export const CANVAS_AGENT_VISUAL_SKILL_IDS = Object.freeze(['math-2d', 'physics-2d', 'math-3d'])
export const CANVAS_AGENT_VISUAL_SKILL_ID_SET = new Set(CANVAS_AGENT_VISUAL_SKILL_IDS)
export const MANIM_WEB_BROWSER_URL = 'https://cdn.jsdelivr.net/npm/manim-web@0.3.24/dist/manim-web.browser.js'
export const MAX_VISUAL_SKILL_CONTRACT_BYTES = 16_000
export const VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN = 1
export const VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN = 2
export const VISUAL_EXPLORER_SOURCE_FORMAT = 'penecho-visual-explorer+html'
export const VISUAL_EXPLORER_FRAMEWORK_VERSION = 'penecho-visual-explorer/1'
export const VISUAL_EXPLORER_MAX_DETAIL_CAPTURES_PER_USER_TURN = 2
export const VISUAL_EXPLORER_MAX_PATCH_BYTES = 64 * 1024
export const VISUAL_EXPLORER_MAX_PATCH_CHANGED_LINES = 400
export const MIN_CANVAS_AGENT_TURN_LIMIT = turnLimit.MIN_CANVAS_AGENT_TURN_LIMIT
export const DEFAULT_CANVAS_AGENT_TURN_LIMIT = turnLimit.DEFAULT_CANVAS_AGENT_TURN_LIMIT
export const CANVAS_AGENT_MAX_TOOL_CALLS_PER_USER_TURN = DEFAULT_CANVAS_AGENT_TURN_LIMIT
export const CONVERSATION_LOG_SECRET_KEY = /^(?:authorization|proxy-authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|resume[-_]?token|cookie|password|secret)$/i
export const PROJECT_ACCESS_MODES = new Set(['controlled', 'full'])
export const PROJECT_DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.csv', '.pptx'])
export const PROJECT_IMAGE_MEDIA_TYPES = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.gif', 'image/gif']])
export const PROJECT_DOCUMENT_INPUT_LIMIT = 64 * 1024 * 1024
export const PROJECT_READ_MAX_LINES = 2_000
const PROJECT_READ_MAX_LINE_LENGTH = 2_000
export const PROJECT_READ_MAX_BYTES = 50 * 1024
export const PROJECT_BINARY_READ_LIMIT = 8 * 1024
export const PROJECT_DATABASE_QUERY_LIMIT = 8_000
export const PROJECT_SEARCH_RAW_OUTPUT_LIMIT = 20_000_000
export const PROJECT_SEARCH_STDERR_LIMIT = 64 * 1024
export const PROJECT_GLOB_RESULT_LIMIT = 100
export const PROJECT_GREP_MATCH_LIMIT = 250
export const PROJECT_GREP_LINE_LIMIT = 2_000
export const PROJECT_SEARCH_RESULT_LIMIT = 50_000
export const PROJECT_SEARCH_EXCLUDED_DIRECTORIES = Object.freeze(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl', '.penecho'])
export const ACTIVE_PROJECT_ROOTS = new Map()
const CANVAS_TITLE_OPEN = '<penecho_canvas_title>'
const CANVAS_TITLE_CLOSE = '</penecho_canvas_title>'
export const CANVAS_TITLE_OPEN_VARIANTS = Object.freeze([CANVAS_TITLE_OPEN, '<phenecho_canvas_title>'])
export const CANVAS_TITLE_CLOSE_VARIANTS = Object.freeze([CANVAS_TITLE_CLOSE, '</phenecho_canvas_title>'])
export const CANVAS_TITLE_ENVELOPE_LIMIT = 160
export const CANVAS_TITLE_REQUEST_CONTEXT = `This Canvas has no saved title. Without a tool call, separate task, or extra model request, summarize the conversation's subject, grounded primarily in its initial user request, as a concise title in the user's language (2-8 words or 4-16 Chinese characters, maximum 48 characters). At the very beginning of the final assistant text only, emit exactly one line: <penecho_canvas_title>title</penecho_canvas_title>. Then continue the normal answer immediately. The host hides this line and applies it only after the turn completes. If no reliable title is available, omit the line; never delay, retry, or fail the answer for the title.`
export function token(length = 32) {
  return randomBytes(length).toString('base64url')
}
