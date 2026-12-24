// What Codex said, and what went wrong, in the words the page shows.
import { createHash, randomBytes } from 'node:crypto'

export function hash(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}
export function token(length = 32) {
  return randomBytes(length).toString('base64url')
}
export function configured(value) {
  const text = String(value || '').trim()
  return text && text !== 'config' && text !== 'default' ? text : null
}
export function safeError(error, fallback = 'Codex Native PenEcho Agent failed.') {
  return String(error?.message || error || fallback)
    .replace(/\/(?:[\w.-]+\/)+[\w.-]+/g, '<path>')
    .replace(/\b[A-Za-z]:\\(?:[^\\\s]+\\)+[^\\\s]+/g, '<path>')
    .replace(/\b(api[-_]?key|access[-_]?token|refresh[-_]?token|authorization|cookie|secret)\s*[:=]\s*[^\s,;}]+/gi, '$1=<redacted>')
    .slice(0, 2_000)
}
export function codexNativeResetRequired(message) {
  return Object.assign(new Error(message),{codexNativeResetRequired:true})
}
export function codexFailureStderr(value) {
  return String(value || '').split(/\r?\n/).filter(line => !/^WARNING: proceeding, even though we could not (?:create PATH aliases|update PATH):/i.test(line.trim())).join('\n').trim()
}
export function codexProtocolLineTooLargeError() {
  return new Error('Codex returned more attachment data than PenEcho can safely process in one message. Send fewer or smaller images and try again.')
}
export function nativeRawDecisionCall(item) {
  const itemId=String(item?.id||''),callId=String(item?.call_id||item?.callId||''),aliases=[...new Set([itemId,callId].filter(value=>value&&value.length<=256))],
    name=String(item?.name||''),argumentsValue=item?.arguments??item?.input??null,
    underlyingToolNames=name==='exec'&&typeof argumentsValue==='string'
      ? [...argumentsValue.matchAll(/\btools\.penecho__([A-Za-z0-9_]+)\s*\(/g)].map(match=>match[1])
      : name?[name]:[]
  return{
    itemId:itemId&&itemId.length<=256?itemId:null,
    callId:callId&&callId.length<=256?callId:null,
    aliases,
    name,
    namespace:item?.namespace==null?null:String(item.namespace),
    arguments:argumentsValue,
    underlyingToolNames,
    admitted:false,
  }
}
export function agentMessageText(item) {
  if (!item || typeof item !== 'object') return ''
  const type = String(item.type || '').toLowerCase()
  if (!['agentmessage', 'agent_message', 'assistantmessage', 'assistant_message', 'message'].includes(type)) return ''
  if (typeof item.text === 'string') return item.text
  if (typeof item.content === 'string') return item.content
  if (!Array.isArray(item.content)) return ''
  return item.content.map(part => typeof part === 'string' ? part : part?.text || part?.outputText || part?.output_text || '').join('')
}
export function compactUsage(value) {
  if (!value || typeof value !== 'object') return null
  const compactNumber = item => item !== null && item !== undefined && Number.isSafeInteger(Number(item)) && Number(item) >= 0 ? Number(item) : null
  const breakdown = item => (!item || typeof item !== 'object') ? null : Object.fromEntries(Object.entries({
    inputTokens:compactNumber(item.inputTokens),
    cachedInputTokens:compactNumber(item.cachedInputTokens),
    cacheWriteInputTokens:compactNumber(item.cacheWriteInputTokens),
    outputTokens:compactNumber(item.outputTokens),
    reasoningOutputTokens:compactNumber(item.reasoningOutputTokens),
    totalTokens:compactNumber(item.totalTokens),
  }).filter(([,number]) => number !== null))
  return {
    ...(breakdown(value.last) ? { last:breakdown(value.last) } : {}),
    ...(breakdown(value.total) ? { total:breakdown(value.total) } : {}),
    ...(Number.isSafeInteger(Number(value.modelContextWindow)) && Number(value.modelContextWindow) >= 0 ? { modelContextWindow:Number(value.modelContextWindow) } : {}),
  }
}
