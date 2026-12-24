// Reading a page of the web as text.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { MAX_WEB_READ_RESULT_CHARS, MAX_WEB_SEARCH_RESPONSE_BYTES, WEB_READ_TIMEOUT_MS } from './limits.mjs'
import { decodeMarkupEntities, markupAttribute, stripMarkup } from './search-words.mjs'
import { jsonOutput } from './tool-calls.mjs'

export async function boundedResponseText(response, provider, limit = MAX_WEB_SEARCH_RESPONSE_BYTES) {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) throw new Error(`${provider} returned an oversized response.`)
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body || []) {
    const value = Buffer.from(chunk)
    bytes += value.length
    if (bytes > limit) {
      await response.body?.cancel?.().catch(() => {})
      throw new Error(`${provider} returned an oversized response.`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
export async function boundedJsonResponse(response, provider = 'Search provider', limit = MAX_WEB_SEARCH_RESPONSE_BYTES) {
  const body = await boundedResponseText(response, provider, limit)
  try { return JSON.parse(body) }
  catch { throw new Error(`${provider} returned an invalid JSON response.`) }
}
function webReadUrl(value) {
  const raw = String(value || '').trim()
  let url
  try { url = new URL(raw) } catch { throw new Error('web_read requires a valid public HTTP(S) URL.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new Error('web_read accepts only public HTTP(S) URLs without embedded credentials.')
  }
  if (url.href.length > 2_048) throw new Error('web_read URLs must be at most 2,048 characters.')
  return url.href
}
function webReadContentType(value) {
  return String(value || '').split(';', 1)[0].trim().toLowerCase()
}
function webReadContentTypeAllowed(value) {
  const contentType = webReadContentType(value)
  return [
    'text/html', 'application/xhtml+xml', 'application/json', 'application/xml', 'application/rss+xml',
    'application/atom+xml', 'application/yaml', 'application/x-yaml', 'application/sql', 'application/graphql',
  ].includes(contentType) || contentType.startsWith('text/')
}
function htmlMetaText(source, name) {
  for (const tag of source.match(/<meta\b[^>]*>/gi) || []) {
    const key = markupAttribute(tag, 'name') || markupAttribute(tag, 'property')
    if (key?.toLowerCase() === name) return boundedText(stripMarkup(markupAttribute(tag, 'content'), 1_000), 1_000)
  }
  return null
}
function extractHtmlContent(source) {
  const withoutComments = String(source || '').replace(/<!--[\s\S]*?-->/g, ' ')
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutComments)
  const withoutHidden = withoutComments
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
  const text = decodeMarkupEntities(withoutHidden
    .replace(/<\b(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/\b(?:p|div|section|article|aside|header|footer|main|nav|h[1-6]|li|ul|ol|table|thead|tbody|tr|blockquote|pre|figure|figcaption)\s*>/gi, '\n')
    .replace(/<\b(?:p|div|section|article|aside|header|footer|main|nav|h[1-6]|li|ul|ol|table|thead|tbody|tr|blockquote|pre|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return {
    title:titleMatch ? boundedText(stripMarkup(titleMatch[1], 1_000), 1_000) || null : null,
    description:htmlMetaText(withoutComments, 'description'),
    text,
  }
}
function webReadText(contentType, body) {
  if (!webReadContentTypeAllowed(contentType)) {
    throw new Error(`web_read supports text, HTML, JSON, XML, RSS, Atom, and YAML responses; the source returned ${JSON.stringify(webReadContentType(contentType) || 'unknown')}.`)
  }
  if (webReadContentType(contentType) === 'text/html' || webReadContentType(contentType) === 'application/xhtml+xml') {
    return extractHtmlContent(body)
  }
  return { title:null, description:null, text:body }
}
export function assertSearchEnabled(session) {
  if (!session.webSearch?.enabled) throw new Error('Internet search is off. The user must enable it from the PenEcho Agent composer.')
}
export function webReadTool(session) {
  return defineTool({
    name:'web_read',
    description:'Read one user-requested public HTTP(S) URL and return bounded model-consumable text. Handles text, HTML, JSON, XML, RSS, Atom, and YAML; follows at most four revalidated redirects. No credentials, cookies, arbitrary headers, non-GET requests, private destinations, file URLs, or binary responses.',
    parameters:{ url:{ type:'string', required:true, description:'Absolute public HTTP(S) URL; fragments are ignored.' } },
    output:jsonOutput(),
    timeoutMs:WEB_READ_TIMEOUT_MS,
    async execute(args, exec) {
      const url = webReadUrl(args.url), response = await session.publicFetch(url, exec.signal, { allowHttp:true })
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`web_read failed for the final URL ${response.finalUrl} (HTTP ${response.status}).`)
      }
      const contentType = webReadContentType(response.contentType)
      let extracted
      try { extracted = webReadText(response.contentType, response.body.toString('utf8')) }
      catch (error) {
        error.message = `${error.message} Final URL: ${response.finalUrl}`
        throw error
      }
      const sourceText = extracted.text, truncated = sourceText.length > MAX_WEB_READ_RESULT_CHARS
      return {
        url,
        finalUrl:response.finalUrl,
        status:response.status,
        contentType,
        title:extracted.title,
        description:extracted.description,
        text:boundedText(sourceText, MAX_WEB_READ_RESULT_CHARS),
        textTruncated:truncated,
        responseBytes:Number(response.body?.length || 0),
      }
    },
  })
}
