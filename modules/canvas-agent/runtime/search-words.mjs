// Taking titles, links and dates out of what a search answered.
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { MAX_WEB_SEARCH_RESULTS } from './limits.mjs'

export function searchQuery(args, provider) {
  const query = String(args?.query || '').trim()
  if (!query || query.length > 400 || query.split(/\s+/).length > 50) throw new Error(`${provider} queries must contain at most 400 characters and 50 words.`)
  return query
}
export function searchResultLimit(args, provider) {
  const maxResults = Number(args?.maxResults ?? 5)
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > MAX_WEB_SEARCH_RESULTS) throw new Error(`${provider} maxResults must be an integer from 1 to ${MAX_WEB_SEARCH_RESULTS}.`)
  return maxResults
}
export function decodeMarkupEntities(value) {
  const named = { amp:'&', apos:"'", gt:'>', lt:'<', nbsp:' ', quot:'"' }
  return String(value || '').replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (match, decimal, hexadecimal, name) => {
    if (name) return named[name.toLowerCase()] ?? match
    const codePoint = Number.parseInt(decimal || hexadecimal, hexadecimal ? 16 : 10)
    try { return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match }
    catch { return match }
  })
}
export function stripMarkup(value, limit = 8_000) {
  return boundedText(decodeMarkupEntities(String(value || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(), limit)
}
export function markupAttribute(tag, name) {
  const match = String(tag || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
  return decodeMarkupEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '')
}
export function xmlTag(value, tag) {
  const match = String(value || '').match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return match?.[1] || ''
}
export function xmlTags(value, tag) {
  return [...String(value || '').matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map(match => match[1])
}
export function publishedDate(value) {
  const parts = value?.['date-parts']?.[0]
  if (!Array.isArray(parts) || !parts.length) return null
  const [year, month = 1, day = 1] = parts.map(Number)
  if (!Number.isInteger(year) || year < 1) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
export function interleaveSearchResults(groups, limit) {
  const result = []
  for (let index = 0; result.length < limit && groups.some(group => index < group.length); index += 1) {
    for (const group of groups) {
      if (index < group.length) result.push(group[index])
      if (result.length >= limit) break
    }
  }
  return result
}
export function numericResponseHeader(headers, name) {
  const raw = headers.get(name), value = raw === null ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : null
}
export function searchDomains(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 10) throw new Error('Search domain filters must contain at most ten domains.')
  const result = []
  for (const entry of value) {
    const domain = String(entry || '').trim().toLowerCase()
    if (!domain || domain.length > 253 || !/^(?:\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain) || domain.includes('..')) {
      throw new Error('Search domain filters must be host names without paths or credentials.')
    }
    if (!result.includes(domain)) result.push(domain)
  }
  return result
}
