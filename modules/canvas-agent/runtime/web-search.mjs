// Searching the web, papers and repositories.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { ARXIV_SEARCH_ENDPOINT, CROSSREF_SEARCH_ENDPOINT, DEEPSEEK_SEARCH_API_VERSION, DEEPSEEK_SEARCH_MAX_TOKENS, DEEPSEEK_SEARCH_MAX_USES, DEEPSEEK_SEARCH_MODEL, DEEPSEEK_SEARCH_PROVIDERS, DUCKDUCKGO_SEARCH_ENDPOINT, DUCKDUCKGO_USER_AGENT, GITHUB_REPOSITORY_SEARCH_ENDPOINT, SEARCH_USER_AGENT, TAVILY_SEARCH_ENDPOINT, TOOL_TIMEOUT_MS } from './limits.mjs'
import { assertSearchEnabled, boundedJsonResponse, boundedResponseText } from './web-read.mjs'
import { decodeMarkupEntities, interleaveSearchResults, markupAttribute, numericResponseHeader, publishedDate, searchDomains, searchQuery, searchResultLimit, stripMarkup, xmlTag, xmlTags } from './search-words.mjs'
import { jsonOutput } from './tool-calls.mjs'

async function performTavilySearch({ apiKey, query, maxResults, topic='general', searchDepth='basic', timeRange, includeDomains=[], excludeDomains=[], signal, fetchImpl=fetch }) {
  const response = await fetchImpl(TAVILY_SEARCH_ENDPOINT, {
    method:'POST', signal,
    headers:{ 'content-type':'application/json', authorization:`Bearer ${apiKey}` },
    body:JSON.stringify({
      query, topic, search_depth:searchDepth, max_results:maxResults,
      include_answer:false, include_raw_content:false, include_images:false,
      ...(timeRange ? { time_range:timeRange } : {}),
      ...(includeDomains.length ? { include_domains:includeDomains } : {}),
      ...(excludeDomains.length ? { exclude_domains:excludeDomains } : {}),
    }),
  })
  if (!response.ok) {
    const error=new Error(`Tavily search failed (HTTP ${response.status}). Check the saved key and Tavily account.`)
    error.searchTestCode='http_error';error.status=response.status
    throw error
  }
  const data = await boundedJsonResponse(response, 'Tavily'), results = Array.isArray(data?.results) ? data.results : []
  return {
    query,
    responseTime:Number.isFinite(Number(data?.response_time)) ? Number(data.response_time) : null,
    results:results.slice(0, maxResults).map(result => ({
      title:boundedText(result?.title, 500),
      url:boundedText(result?.url, 2_000),
      content:boundedText(result?.content, 8_000),
      score:Number.isFinite(Number(result?.score)) ? Number(result.score) : null,
      publishedDate:boundedText(result?.published_date, 100) || null,
    })).filter(result => /^https?:\/\//i.test(result.url)),
  }
}
export function tavilySearchTool(session) {
  return defineTool({
    name:'tavily_search',
    description:'Search the current public web via Tavily. Basic is default; advanced costs 2x. Cite URLs.',
    parameters:{
      query:{ type:'string', required:true },
      topic:{ type:'string', enum:['general', 'news', 'finance'], default:'general' },
      searchDepth:{ type:'string', enum:['basic', 'advanced', 'fast', 'ultra-fast'], default:'basic' },
      maxResults:{ type:'integer', default:5 },
      timeRange:{ type:'string', enum:['day', 'week', 'month', 'year'] },
      includeDomains:{ type:'array', items:{ type:'string' } },
      excludeDomains:{ type:'array', items:{ type:'string' } },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      if (!session.webSearch?.enabled) throw new Error('Internet search is off. The user must enable it from the PenEcho Agent composer.')
      const apiKey = String(session.resolveWebSearch?.()?.apiKey || session.webSearch.apiKey || '')
      if (!apiKey) throw new Error('Tavily is not configured. Add an API key in PenEcho Settings.')
      const query = searchQuery(args, 'Tavily'), maxResults = searchResultLimit(args, 'Tavily')
      const topic = ['news', 'finance'].includes(args?.topic) ? args.topic : 'general',
        searchDepth = ['advanced', 'fast', 'ultra-fast'].includes(args?.searchDepth) ? args.searchDepth : 'basic',
        timeRange = ['day', 'week', 'month', 'year'].includes(args?.timeRange) ? args.timeRange : undefined,
        includeDomains = searchDomains(args?.includeDomains),
        excludeDomains = searchDomains(args?.excludeDomains)
      return performTavilySearch({ apiKey, query, maxResults, topic, searchDepth, timeRange, includeDomains, excludeDomains, signal:exec.signal })
    },
  })
}
function deepSeekSearchResults(data, maxResults) {
  const blocks = Array.isArray(data?.content) ? data.content : [], snippets = new Map(), resultBlocks = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue
    if (block.type === 'text' && Array.isArray(block.citations)) {
      for (const citation of block.citations) {
        const url=boundedText(citation?.url,2_000), snippet=boundedText(citation?.cited_text,8_000)
        if (/^https?:\/\//i.test(url) && snippet && !snippets.has(url)) snippets.set(url,snippet)
      }
    } else if (block.type === 'web_search_tool_result') resultBlocks.push(block)
  }
  if (!resultBlocks.length) {
    const error=new Error('DeepSeek Flash returned no structured web search results. Check that this key can use native web search.')
    error.searchTestCode='no_results'
    throw error
  }
  const seen = new Set(), results = []
  for (const block of resultBlocks) {
    if (!Array.isArray(block.content)) continue
    for (const item of block.content) {
      const url=boundedText(item?.url,2_000)
      if (item?.type !== 'web_search_result' || !/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      results.push({
        title:boundedText(item?.title,500),
        url,
        content:snippets.get(url) || '',
        publishedDate:boundedText(item?.page_age,100) || null,
      })
      if (results.length >= maxResults) return results
    }
  }
  return results
}
export function deepSeekSearchProvider(value) {
  const provider=String(value||'').trim().toLowerCase()
  return Object.hasOwn(DEEPSEEK_SEARCH_PROVIDERS,provider) ? provider : 'deepseek-official'
}
async function performDeepSeekSearch({ apiKey, provider, query, maxResults, signal, maxTokens=DEEPSEEK_SEARCH_MAX_TOKENS, maxUses=DEEPSEEK_SEARCH_MAX_USES, fetchImpl=fetch }) {
  const normalizedProvider=deepSeekSearchProvider(provider), providerConfig=DEEPSEEK_SEARCH_PROVIDERS[normalizedProvider], body={
    model:DEEPSEEK_SEARCH_MODEL,
    max_tokens:maxTokens,
    messages:[{role:'user',content:[{type:'text',text:`Perform a web search for the query: ${query}`}]}],
    tools:[{type:'web_search_20250305',name:'web_search',max_uses:maxUses}],
  }
  const response=await fetchImpl(providerConfig.endpoint,{
    method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal,
    headers:{
      'x-api-key':apiKey,
      authorization:`Bearer ${apiKey}`,
      'anthropic-version':DEEPSEEK_SEARCH_API_VERSION,
      'content-type':'application/json',
      accept:'application/json',
      'user-agent':SEARCH_USER_AGENT,
    },
    body:JSON.stringify(body),
  })
  if (!response.ok) {
    let failure=null
    if(normalizedProvider==='opencode-go')try{failure=await boundedJsonResponse(response,'OpenCode Go')}catch{}
    if(response.status===403&&failure?.error?.type==='RegionError'){
      const error=new Error('OpenCode Go requires China-hosted DeepSeek access. Open the current Workspace → Go page, enable the China-hosted model, and retry.')
      error.searchTestCode='region_access_required';error.status=response.status
      throw error
    }
    const error=new Error(`${providerConfig.label} Flash search failed (HTTP ${response.status}). Check the saved key${normalizedProvider==='opencode-go'?' and OpenCode Go account':' and DeepSeek account'}.`)
    error.searchTestCode='http_error';error.status=response.status
    throw error
  }
  const data=await boundedJsonResponse(response,'DeepSeek Flash')
  return { query, provider:normalizedProvider, model:DEEPSEEK_SEARCH_MODEL, results:deepSeekSearchResults(data,maxResults) }
}
export function deepSeekSearchTool(session) {
  return defineTool({
    name:'deepseek_search',
    description:'Search the current public web through DeepSeek V4 Flash native search. One call uses a separate DeepSeek model turn. Cite returned URLs.',
    parameters:{
      query:{ type:'string', required:true },
      maxResults:{ type:'integer', default:5 },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const resolved=session.resolveWebSearch?.()||{}, apiKey=String(resolved.deepseekApiKey||session.webSearch.deepseekApiKey||''), provider=deepSeekSearchProvider(resolved.deepseekProvider||session.webSearch.deepseekProvider)
      if (!apiKey) throw new Error('DeepSeek Flash search is not configured. Add a DeepSeek API key in PenEcho Settings.')
      const query=searchQuery(args,'DeepSeek Flash'), maxResults=searchResultLimit(args,'DeepSeek Flash')
      return performDeepSeekSearch({ apiKey, provider, query, maxResults, signal:exec.signal })
    },
  })
}
function researchYearBounds(args) {
  const currentYear = new Date().getUTCFullYear(), fromYear = args?.fromYear === undefined ? null : Number(args.fromYear), toYear = args?.toYear === undefined ? null : Number(args.toYear)
  if ((fromYear !== null && (!Number.isInteger(fromYear) || fromYear < 1000 || fromYear > currentYear + 1)) || (toYear !== null && (!Number.isInteger(toYear) || toYear < 1000 || toYear > currentYear + 1))) {
    throw new Error(`Research year filters must be integers from 1000 to ${currentYear + 1}.`)
  }
  if (fromYear !== null && toYear !== null && fromYear > toYear) throw new Error('Research fromYear must not be later than toYear.')
  return { fromYear, toYear }
}
async function crossrefSearch(query, maxResults, years, signal) {
  const url = new URL(CROSSREF_SEARCH_ENDPOINT)
  url.searchParams.set('query.bibliographic', query)
  url.searchParams.set('rows', String(maxResults))
  const filters = []
  if (years.fromYear !== null) filters.push(`from-pub-date:${years.fromYear}-01-01`)
  if (years.toYear !== null) filters.push(`until-pub-date:${years.toYear}-12-31`)
  if (filters.length) url.searchParams.set('filter', filters.join(','))
  const response = await fetch(url, { signal, headers:{ accept:'application/json', 'user-agent':SEARCH_USER_AGENT } })
  if (!response.ok) throw new Error(`Crossref search failed (HTTP ${response.status}).`)
  const data = await boundedJsonResponse(response, 'Crossref'), items = Array.isArray(data?.message?.items) ? data.message.items : []
  return items.slice(0, maxResults).map(item => {
    const doi = boundedText(item?.DOI, 500) || null, rawUrl = boundedText(item?.URL, 2_000) || (doi ? `https://doi.org/${doi}` : '')
    return {
      source:'crossref', title:stripMarkup(Array.isArray(item?.title) ? item.title[0] : item?.title, 1_000),
      url:/^https?:\/\//i.test(rawUrl) ? rawUrl : '', doi,
      authors:(Array.isArray(item?.author) ? item.author : []).slice(0, 20).map(author => boundedText([author?.given, author?.family].filter(Boolean).join(' '), 300)).filter(Boolean),
      publishedDate:publishedDate(item?.published || item?.['published-print'] || item?.['published-online']),
      containerTitle:stripMarkup(Array.isArray(item?.['container-title']) ? item['container-title'][0] : item?.['container-title'], 500) || null,
      type:boundedText(item?.type, 100) || null,
      citedByCount:Number.isFinite(Number(item?.['is-referenced-by-count'])) ? Number(item['is-referenced-by-count']) : null,
      abstract:stripMarkup(item?.abstract, 4_000) || null,
    }
  }).filter(result => result.title && result.url)
}
let arxivRequestQueue = Promise.resolve(), arxivNextRequestAt = 0
function abortableDelay(milliseconds, signal) {
  if (milliseconds <= 0) return Promise.resolve()
  return new Promise((resolveDelay, rejectDelay) => {
    const timer = setTimeout(finish, milliseconds)
    function finish(error) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (error) rejectDelay(error)
      else resolveDelay()
    }
    function abort() { finish(signal?.reason instanceof Error ? signal.reason : new Error('The arXiv request was cancelled.')) }
    signal?.addEventListener('abort', abort, { once:true })
    if (signal?.aborted) abort()
  })
}
async function throttledArxivFetch(url, signal) {
  const previous = arxivRequestQueue.catch(() => {})
  let release
  arxivRequestQueue = new Promise(resolveQueue => { release = resolveQueue })
  await previous
  try {
    await abortableDelay(Math.max(0, arxivNextRequestAt - Date.now()), signal)
    arxivNextRequestAt = Date.now() + 3_000
    return await fetch(url, { signal, headers:{ accept:'application/atom+xml', 'user-agent':SEARCH_USER_AGENT } })
  } finally { release() }
}
async function arxivSearch(query, maxResults, years, signal) {
  const yearFilter = years.fromYear !== null || years.toYear !== null
    ? ` AND submittedDate:[${years.fromYear ?? 1000}01010000 TO ${years.toYear ?? 9999}12312359]`
    : ''
  const url = new URL(ARXIV_SEARCH_ENDPOINT)
  url.searchParams.set('search_query', `all:${query}${yearFilter}`)
  url.searchParams.set('start', '0')
  url.searchParams.set('max_results', String(maxResults))
  url.searchParams.set('sortBy', 'relevance')
  url.searchParams.set('sortOrder', 'descending')
  const response = await throttledArxivFetch(url, signal)
  if (!response.ok) throw new Error(`arXiv search failed (HTTP ${response.status}).`)
  const xml = await boundedResponseText(response, 'arXiv')
  return xmlTags(xml, 'entry').slice(0, maxResults).map(entry => {
    const links = [...entry.matchAll(/<link\b[^>]*>/gi)].map(match => match[0]), alternate = links.find(link => markupAttribute(link, 'rel') === 'alternate') || links[0], id = stripMarkup(xmlTag(entry, 'id'), 2_000), href = boundedText(markupAttribute(alternate, 'href') || id, 2_000)
    return {
      source:'arxiv', title:stripMarkup(xmlTag(entry, 'title'), 1_000), url:/^https?:\/\//i.test(href) ? href : '',
      authors:xmlTags(entry, 'author').slice(0, 20).map(author => stripMarkup(xmlTag(author, 'name'), 300)).filter(Boolean),
      publishedDate:boundedText(stripMarkup(xmlTag(entry, 'published'), 100), 100) || null,
      updatedDate:boundedText(stripMarkup(xmlTag(entry, 'updated'), 100), 100) || null,
      summary:stripMarkup(xmlTag(entry, 'summary'), 4_000) || null,
      categories:[...entry.matchAll(/<category\b[^>]*>/gi)].map(match => boundedText(markupAttribute(match[0], 'term'), 100)).filter(Boolean).slice(0, 20),
      doi:stripMarkup(xmlTag(entry, 'arxiv:doi'), 500) || null,
    }
  }).filter(result => result.title && result.url)
}
export function researchSearchTool(session) {
  return defineTool({
    name:'research_search',
    description:'Search Crossref/arXiv. auto combines both; arxiv finds preprints; crossref finds DOI/citation metadata. Cite URLs.',
    parameters:{
      query:{ type:'string', required:true },
      source:{ type:'string', enum:['auto', 'crossref', 'arxiv'], default:'auto' },
      maxResults:{ type:'integer', default:5 },
      fromYear:{ type:'integer' },
      toYear:{ type:'integer' },
    },
    output:jsonOutput(), timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const query = searchQuery(args, 'Research search'), maxResults = searchResultLimit(args, 'Research search'), years = researchYearBounds(args), source = ['crossref', 'arxiv'].includes(args?.source) ? args.source : 'auto'
      if (source === 'crossref') return { query, source, results:await crossrefSearch(query, maxResults, years, exec.signal), warnings:[] }
      if (source === 'arxiv') return { query, source, results:await arxivSearch(query, maxResults, years, exec.signal), warnings:[] }
      const providers = await Promise.allSettled([crossrefSearch(query, maxResults, years, exec.signal), arxivSearch(query, maxResults, years, exec.signal)])
      const fulfilled = providers.filter(result => result.status === 'fulfilled')
      if (!fulfilled.length) throw new Error(`Research search failed: ${providers.map(result => result.reason?.message || 'provider unavailable').join(' ')}`)
      return {
        query, source,
        results:interleaveSearchResults(fulfilled.map(result => result.value), maxResults),
        warnings:providers.flatMap((result, index) => result.status === 'rejected' ? [`${index === 0 ? 'Crossref' : 'arXiv'}: ${boundedText(result.reason?.message || 'unavailable', 500)}`] : []),
      }
    },
  })
}
export function githubRepositorySearchTool(session) {
  return defineTool({
    name:'github_repository_search',
    description:'Search public GitHub repositories. Anonymous search may be rate limited. Cite repository URLs.',
    parameters:{
      query:{ type:'string', required:true }, maxResults:{ type:'integer', default:5 },
      sort:{ type:'string', enum:['best-match', 'stars', 'forks', 'help-wanted-issues', 'updated'], default:'best-match' },
      order:{ type:'string', enum:['desc', 'asc'], default:'desc' },
    },
    output:jsonOutput(), timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const query = searchQuery(args, 'GitHub repository search'), maxResults = searchResultLimit(args, 'GitHub repository search'), sort = ['stars', 'forks', 'help-wanted-issues', 'updated'].includes(args?.sort) ? args.sort : 'best-match', order = args?.order === 'asc' ? 'asc' : 'desc', url = new URL(GITHUB_REPOSITORY_SEARCH_ENDPOINT)
      url.searchParams.set('q', query)
      url.searchParams.set('per_page', String(maxResults))
      if (sort !== 'best-match') { url.searchParams.set('sort', sort); url.searchParams.set('order', order) }
      const response = await fetch(url, { signal:exec.signal, headers:{ accept:'application/vnd.github+json', 'x-github-api-version':'2022-11-28', 'user-agent':SEARCH_USER_AGENT } })
      if (!response.ok) throw new Error(`GitHub repository search failed (HTTP ${response.status}). Anonymous GitHub search may be rate limited.`)
      const data = await boundedJsonResponse(response, 'GitHub'), items = Array.isArray(data?.items) ? data.items : []
      return {
        query, totalCount:Number.isFinite(Number(data?.total_count)) ? Number(data.total_count) : null,
        rateLimit:{
          limit:numericResponseHeader(response.headers, 'x-ratelimit-limit'),
          remaining:numericResponseHeader(response.headers, 'x-ratelimit-remaining'),
          reset:numericResponseHeader(response.headers, 'x-ratelimit-reset'),
        },
        results:items.slice(0, maxResults).map(item => ({
          fullName:boundedText(item?.full_name, 500), description:boundedText(item?.description, 2_000) || null,
          url:boundedText(item?.html_url, 2_000), stars:Number(item?.stargazers_count) || 0, forks:Number(item?.forks_count) || 0,
          openIssues:Number(item?.open_issues_count) || 0, language:boundedText(item?.language, 100) || null,
          topics:(Array.isArray(item?.topics) ? item.topics : []).slice(0, 30).map(topic => boundedText(topic, 100)).filter(Boolean),
          license:boundedText(item?.license?.spdx_id, 100) || null, updatedAt:boundedText(item?.updated_at, 100) || null,
          archived:item?.archived === true, defaultBranch:boundedText(item?.default_branch, 200) || null,
        })).filter(result => result.fullName && /^https?:\/\//i.test(result.url)),
      }
    },
  })
}
function duckDuckGoResultUrl(value) {
  let href = decodeMarkupEntities(value)
  if (href.startsWith('//')) href = `https:${href}`
  try {
    const url = new URL(href, DUCKDUCKGO_SEARCH_ENDPOINT), redirected = url.hostname.endsWith('duckduckgo.com') ? url.searchParams.get('uddg') : ''
    href = redirected || url.href
    return /^https?:\/\//i.test(href) ? boundedText(href, 2_000) : ''
  } catch { return '' }
}
function parseDuckDuckGoResults(html, maxResults) {
  const anchors = []
  for (const match of String(html || '').matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
    const opening = match[0].match(/^<a\b[^>]*>/i)?.[0] || ''
    if (!markupAttribute(opening, 'class').split(/\s+/).includes('result__a')) continue
    anchors.push({ index:match.index || 0, end:(match.index || 0) + match[0].length, opening, body:match[0] })
  }
  const results = [], seen = new Set()
  for (let index = 0; index < anchors.length && results.length < maxResults; index += 1) {
    const anchor = anchors[index], url = duckDuckGoResultUrl(markupAttribute(anchor.opening, 'href'))
    if (!url || seen.has(url)) continue
    const following = String(html || '').slice(anchor.end, anchors[index + 1]?.index ?? String(html || '').length), snippetAnchor = [...following.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].find(match => markupAttribute(match[0].match(/^<a\b[^>]*>/i)?.[0] || '', 'class').split(/\s+/).includes('result__snippet'))
    seen.add(url)
    results.push({ title:stripMarkup(anchor.body, 1_000), url, content:stripMarkup(snippetAnchor?.[0], 4_000), position:results.length + 1 })
  }
  return results
}
async function performDuckDuckGoSearch({ query, maxResults, timeRange, signal, fetchImpl=fetch }) {
  const url = new URL(DUCKDUCKGO_SEARCH_ENDPOINT), range = { day:'d', week:'w', month:'m', year:'y' }[timeRange]
  url.searchParams.set('q', query)
  url.searchParams.set('kl', 'wt-wt')
  if (range) url.searchParams.set('df', range)
  const response = await fetchImpl(url, { signal, headers:{ accept:'text/html,application/xhtml+xml', 'user-agent':DUCKDUCKGO_USER_AGENT } })
  if (!response.ok) {
    const error=new Error(`DuckDuckGo search failed (HTTP ${response.status}).`)
    error.searchTestCode='http_error';error.status=response.status
    throw error
  }
  const html = await boundedResponseText(response, 'DuckDuckGo'), results = parseDuckDuckGoResults(html, maxResults)
  if (!results.length) {
    const error=new Error('DuckDuckGo returned no parseable results. Its backup HTML endpoint may have changed.')
    error.searchTestCode='no_results'
    throw error
  }
  return { query, results }
}
export function duckDuckGoSearchTool(session) {
  return defineTool({
    name:'duckduckgo_search',
    description:'Fallback public web search when Tavily is unavailable. Its HTML endpoint may change. Cite URLs.',
    parameters:{ query:{ type:'string', required:true }, maxResults:{ type:'integer', default:5 }, timeRange:{ type:'string', enum:['day', 'week', 'month', 'year'] } },
    output:jsonOutput(), timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const query = searchQuery(args, 'DuckDuckGo'), maxResults = searchResultLimit(args, 'DuckDuckGo')
      return performDuckDuckGoSearch({ query, maxResults, timeRange:args?.timeRange, signal:exec.signal })
    },
  })
}
const SEARCH_TEST_TIMEOUT_MS = 30_000
async function searchProviderProbe(id, provider, configured, action) {
  if (!configured) return { id, provider, state:'not_configured' }
  const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),SEARCH_TEST_TIMEOUT_MS)
  try {
    const result=await action(controller.signal), resultCount=Array.isArray(result?.results)?result.results.length:0
    return resultCount ? { id, provider, state:'available', resultCount } : { id, provider, state:'no_results' }
  } catch(error) {
    if(controller.signal.aborted||error?.name==='AbortError')return { id, provider, state:'timeout' }
    const state=['region_access_required','http_error','no_results'].includes(error?.searchTestCode)?error.searchTestCode:'request_failed'
    return { id, provider, state, ...(Number.isInteger(error?.status)?{httpStatus:error.status}:{}) }
  } finally { clearTimeout(timeout) }
}
export async function testCanvasSearchProviders({ deepseekProvider, deepseekApiKey, tavilyApiKey } = {}, { fetchImpl=fetch } = {}) {
  const provider=deepSeekSearchProvider(deepseekProvider), deepseekKey=String(deepseekApiKey||''), tavilyKey=String(tavilyApiKey||''), query='PenEcho search connectivity test'
  return Promise.all([
    searchProviderProbe('flash',provider,Boolean(deepseekKey),signal=>performDeepSeekSearch({ apiKey:deepseekKey, provider, query, maxResults:1, maxTokens:512, maxUses:1, signal, fetchImpl })),
    searchProviderProbe('tavily','tavily',Boolean(tavilyKey),signal=>performTavilySearch({ apiKey:tavilyKey, query, maxResults:1, signal, fetchImpl })),
    searchProviderProbe('duckduckgo','duckduckgo',true,signal=>performDuckDuckGoSearch({ query, maxResults:1, signal, fetchImpl })),
  ])
}
