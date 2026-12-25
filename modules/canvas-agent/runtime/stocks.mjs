// Share prices.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { TOOL_TIMEOUT_MS, YAHOO_FINANCE_CHART_ENDPOINT, YAHOO_FINANCE_SEARCH_ENDPOINT, YAHOO_FINANCE_USER_AGENT } from './limits.mjs'
import { assertSearchEnabled, boundedJsonResponse } from './web-read.mjs'
import { searchQuery, searchResultLimit } from './search-words.mjs'
import { jsonOutput } from './tool-calls.mjs'

function yahooFinanceSymbol(value) {
  const symbol = String(value || '').trim().toUpperCase()
  if (!symbol || symbol.length > 32 || !/^[A-Z0-9^.=:_-]+$/.test(symbol)) throw new Error('Yahoo Finance symbol must contain 1 to 32 letters, numbers, or standard ticker punctuation.')
  return symbol
}
function finiteNumber(value) {
  const number = Number(value)
  return value !== null && value !== undefined && Number.isFinite(number) ? number : null
}
function unixTimestamp(value) {
  const seconds = finiteNumber(value)
  if (seconds === null) return null
  try { return new Date(seconds * 1_000).toISOString() }
  catch { return null }
}
export function stockSymbolSearchTool(session) {
  return defineTool({
    name:'stock_symbol_search',
    description:'Resolve names to Yahoo Finance symbols for personal research. Public endpoint; no API key.',
    parameters:{ query:{ type:'string', required:true }, maxResults:{ type:'integer', default:5 } },
    output:jsonOutput(), timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const query = searchQuery(args, 'Yahoo Finance symbol search'), maxResults = searchResultLimit(args, 'Yahoo Finance symbol search'), url = new URL(YAHOO_FINANCE_SEARCH_ENDPOINT)
      url.searchParams.set('q', query)
      url.searchParams.set('quotesCount', String(maxResults))
      url.searchParams.set('newsCount', '0')
      url.searchParams.set('enableFuzzyQuery', 'false')
      const response = await fetch(url, { signal:exec.signal, headers:{ accept:'application/json', 'user-agent':YAHOO_FINANCE_USER_AGENT } })
      if (!response.ok) throw new Error(`Yahoo Finance symbol search failed (HTTP ${response.status}). The public endpoint may be rate limited or changed.`)
      const data = await boundedJsonResponse(response, 'Yahoo Finance'), quotes = Array.isArray(data?.quotes) ? data.quotes : []
      return {
        provider:'yahoo-finance', query,
        results:quotes.slice(0, maxResults).map(item => {
          const symbol = boundedText(item?.symbol, 100)
          return {
            symbol, name:boundedText(item?.longname || item?.shortname, 500), quoteType:boundedText(item?.quoteType, 100),
            exchange:boundedText(item?.exchDisp || item?.exchange, 200), sector:boundedText(item?.sectorDisp || item?.sector, 300) || null,
            industry:boundedText(item?.industryDisp || item?.industry, 300) || null,
            url:symbol ? `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/` : '',
          }
        }).filter(result => result.symbol && /^https:\/\/finance\.yahoo\.com\//.test(result.url)),
        retrievedAt:new Date().toISOString(),
        usage:'Yahoo Finance public endpoints are unofficial and may change or rate limit access; yfinance documents the data as intended for personal use.',
      }
    },
  })
}
export function stockMarketDataTool(session) {
  return defineTool({
    name:'stock_market_data',
    description:'Fetch a Yahoo Finance quote and bounded OHLCV history for personal research or education, never investment advice. No API key.',
    parameters:{
      symbol:{ type:'string', required:true, description:'Yahoo Finance symbol such as AAPL, 0700.HK, ^GSPC, SPY, or BTC-USD.' },
      range:{ type:'string', enum:['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'ytd', 'max'], default:'1mo' },
      interval:{ type:'string', enum:['5m', '15m', '30m', '60m', '1d', '1wk', '1mo'], default:'1d' },
      includePrePost:{ type:'boolean', default:false },
    },
    output:jsonOutput(), timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertSearchEnabled(session)
      const symbol = yahooFinanceSymbol(args?.symbol), range = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'ytd', 'max'].includes(args?.range) ? args.range : '1mo', interval = ['5m', '15m', '30m', '60m', '1d', '1wk', '1mo'].includes(args?.interval) ? args.interval : '1d', url = new URL(`${YAHOO_FINANCE_CHART_ENDPOINT}${encodeURIComponent(symbol)}`)
      url.searchParams.set('range', range)
      url.searchParams.set('interval', interval)
      url.searchParams.set('includePrePost', args?.includePrePost === true ? 'true' : 'false')
      url.searchParams.set('events', 'div,splits')
      const response = await fetch(url, { signal:exec.signal, headers:{ accept:'application/json', 'user-agent':YAHOO_FINANCE_USER_AGENT } })
      if (!response.ok) throw new Error(`Yahoo Finance market data failed (HTTP ${response.status}). The public endpoint may be rate limited or changed.`)
      const data = await boundedJsonResponse(response, 'Yahoo Finance'), chartError = data?.chart?.error, result = data?.chart?.result?.[0]
      if (!result) throw new Error(`Yahoo Finance returned no market data${chartError?.description ? `: ${boundedText(chartError.description, 500)}` : '.'}`)
      const meta = result.meta || {}, timestamps = Array.isArray(result.timestamp) ? result.timestamp : [], quote = result.indicators?.quote?.[0] || {}, adjusted = result.indicators?.adjclose?.[0]?.adjclose || [], previousClose = finiteNumber(meta.chartPreviousClose ?? meta.previousClose), price = finiteNumber(meta.regularMarketPrice), history = timestamps.slice(-2_000).map((timestamp, offset) => {
        const index = timestamps.length - Math.min(timestamps.length, 2_000) + offset
        return {
          time:unixTimestamp(timestamp), open:finiteNumber(quote.open?.[index]), high:finiteNumber(quote.high?.[index]),
          low:finiteNumber(quote.low?.[index]), close:finiteNumber(quote.close?.[index]), adjustedClose:finiteNumber(adjusted?.[index]),
          volume:finiteNumber(quote.volume?.[index]),
        }
      }).filter(point => point.time && point.close !== null), events = result.events || {}
      return {
        provider:'yahoo-finance', symbol:boundedText(meta.symbol || symbol, 100), name:boundedText(meta.longName || meta.shortName, 500) || null,
        quote:{
          currency:boundedText(meta.currency, 50) || null, exchange:boundedText(meta.fullExchangeName || meta.exchangeName, 200) || null,
          instrumentType:boundedText(meta.instrumentType, 100) || null, marketTime:unixTimestamp(meta.regularMarketTime), price, previousClose,
          change:price !== null && previousClose !== null ? price - previousClose : null,
          changePercent:price !== null && previousClose ? ((price - previousClose) / previousClose) * 100 : null,
          dayHigh:finiteNumber(meta.regularMarketDayHigh), dayLow:finiteNumber(meta.regularMarketDayLow), volume:finiteNumber(meta.regularMarketVolume),
          fiftyTwoWeekHigh:finiteNumber(meta.fiftyTwoWeekHigh), fiftyTwoWeekLow:finiteNumber(meta.fiftyTwoWeekLow),
          timezone:boundedText(meta.exchangeTimezoneName || meta.timezone, 100) || null,
        },
        range, interval, history,
        dividends:Object.values(events.dividends || {}).slice(-50).map(event => ({ time:unixTimestamp(event?.date), amount:finiteNumber(event?.amount) })).filter(event => event.time),
        splits:Object.values(events.splits || {}).slice(-50).map(event => ({ time:unixTimestamp(event?.date), numerator:finiteNumber(event?.numerator), denominator:finiteNumber(event?.denominator), ratio:boundedText(event?.splitRatio, 100) || null })).filter(event => event.time),
        sourceUrl:`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/history/`, retrievedAt:new Date().toISOString(),
        usage:'Yahoo Finance public endpoints are unofficial and may change or rate limit access; yfinance documents the data as intended for personal use.',
        disclaimer:'Quotes may be delayed, incomplete, or inaccurate. This result is research input, not investment advice.',
      }
    },
  })
}
