// What of a session's events the page and the log may see.
import { createRequire } from 'node:module'
import { CANVAS_DECISION_FEEDBACK_TOOL } from '../decision-admission.mjs'
import { boundedText, hash } from '../../../packages/agent-core/text.mjs'
import { redactRuntimePath } from '../../../packages/agent-core/shell.mjs'
import { CANVAS_AGENT_HARNESS_REASONING_EFFORTS } from '../../../packages/agent-core/connection-profile.mjs'
import { CONVERSATION_LOG_SECRET_KEY, MAX_CONVERSATION_LOG_CHARS, MAX_CONVERSATION_LOG_STRING_CHARS } from './limits.mjs'
import { messageText, projectCanvasTitleChunk, projectCanvasTitleMessage } from './title.mjs'

const require = createRequire(import.meta.url)
const additionalApiPresets = require('../../../packages/providers/api-presets.js')
const { DEFAULT_REASONING_EFFORT, reasoningEffortMapping } = require('../../../packages/providers/reasoning-effort.js')

function parsedArguments(value) {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {argumentParseError:'Expected a JSON object.'}
  } catch {
    return {argumentParseError:'Tool arguments were missing or invalid JSON.',argumentLength:typeof value==='string'?value.length:0}
  }
}
export function redactPublicProjectValue(value, session, depth = 0) {
  if (typeof value === 'string') return redactRuntimePath(value, session)
  if (!value || typeof value !== 'object' || depth > 4) return value
  if (Array.isArray(value)) return value.slice(0, 100).map(item => redactPublicProjectValue(item, session, depth + 1))
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key, redactPublicProjectValue(item, session, depth + 1)]))
}
export function publicSessionEvent(event, session) {
  const data = event?.data || {}
  if (event?.type === 'assistant/chunk' && data.chunk?.type === 'text-delta' && data.chunk.text) {
    const text=projectCanvasTitleChunk(session,data,redactRuntimePath(data.chunk.text, session))
    return text ? { kind:'assistant_delta', turn:data.turn, step:data.step, text } : null
  }
  if (event?.type === 'assistant/message') {
    const feedbackOnly=Array.isArray(data.message?.content) && data.message.content.some(block=>block?.type==='tool-call'&&block.name===CANVAS_DECISION_FEEDBACK_TOOL&&session?.decisionFeedbackCallIds?.has(String(block.id||'')))
      && !messageText(data.message)
    if(feedbackOnly)return null
    const text=projectCanvasTitleMessage(session,data,redactRuntimePath(messageText(data.message), session))
    return text ? { kind:'assistant_message', turn:data.turn, step:data.step, text, interrupted:Boolean(data.interrupted) } : null
  }
  if (event?.type === 'user/message' && data.source?.kind === 'user') {
    return { kind:'user_message', messageId:data.id, text:redactRuntimePath(messageText(data, { publicOnly:true }), session) }
  }
  if (event?.type === 'tool/call') {
    if(data.name===CANVAS_DECISION_FEEDBACK_TOOL&&session?.decisionFeedbackCallIds?.has(String(data.callId||'')))return null
    return { kind:'tool_call', turn:data.turn, step:data.step, callId:data.callId, name:data.name, arguments:redactPublicProjectValue(parsedArguments(data.arguments), session) }
  }
  if (event?.type === 'tool/result') {
    const feedbackCallId=String(data.message?.source?.callId||'')
    if(session?.decisionFeedbackCallIds?.has(feedbackCallId)){
      session.decisionFeedbackCallIds.delete(feedbackCallId)
      return null
    }
    const resultBlocks=Array.isArray(data.message?.content)?data.message.content.filter(block=>block?.type==='tool-result'&&block.toolCallId===data.message?.source?.callId):[]
    const resultText=messageText(data.message)||resultBlocks.map(block=>messageText(block)).join('\n')
    const failed=data.message?.isError===true || resultBlocks.some(block=>block.isError===true)
    const busyStop=session?.canvasTurnBudget?.stop?.code==='CANVAS_BUSY'?session.canvasTurnBudget.stop:null
    return {
      kind:'tool_result',
      turn:data.turn,
      step:data.step,
      callId:data.message?.source?.callId,
      text:redactRuntimePath(busyStop?.message || resultText, session),
      error:redactPublicProjectValue(busyStop || data.error || (failed?{message:resultText||'Canvas tool failed.'}:null), session),
    }
  }
  if (event?.type === 'turn/start') return { kind:'turn_start', turn:data.turn }
  if (event?.type === 'turn/end') {
    const busyStop=session?.canvasTurnBudget?.stop?.code==='CANVAS_BUSY'?session.canvasTurnBudget.stop:null,
      reason=busyStop ? {kind:'blocked',error:busyStop} : data.reason?.kind==='max-tokens'
      ? {kind:'error',terminationReason:'max-tokens',error:{code:'MODEL_OUTPUT_EXHAUSTED',message:'The model exhausted its output budget before completing this turn. Any Canvas changes already applied are preserved.'}}
      : data.reason
    const projected={kind:'turn_end',turn:data.turn,reason},completed=reason?.kind==='completed'
    if(completed&&session?.canvasTitleRequested&&session.canvasTitleCandidate)projected.canvasTitle=session.canvasTitleCandidate
    if(session){session.canvasTitleRequested=false;session.canvasTitleCandidate='';session.canvasTitleStreams?.clear()}
    return projected
  }
  if (event?.type === 'compaction/summary') return { kind:'compaction', mode:'summary' }
  if (event?.type === 'compaction/prune') return { kind:'compaction', mode:'tool-result-prune' }
  return null
}
export function conversationLogEvent(event) {
  const summary = {
    kind:event?.kind || 'unknown',
    ...(Number.isSafeInteger(event?.turn) ? { turn:event.turn } : {}),
    ...(Number.isSafeInteger(event?.step) ? { step:event.step } : {}),
  }
  let serialized
  try {
    serialized = JSON.stringify(event, (key, value) => {
      if (CONVERSATION_LOG_SECRET_KEY.test(key)) return '<redacted>'
      if (typeof value !== 'string') return value
      if (/^data:[^;,]+;base64,/i.test(value)) return '<encoded attachment omitted>'
      return boundedText(value, MAX_CONVERSATION_LOG_STRING_CHARS)
    })
  } catch {
    return { ...summary, serializationError:true }
  }
  if (serialized.length <= MAX_CONVERSATION_LOG_CHARS) return JSON.parse(serialized)
  return {
    ...summary,
    truncated:true,
    payloadPreview:serialized.slice(0, MAX_CONVERSATION_LOG_CHARS),
  }
}
export function requestTraceConnection(connection, selectedModel) {
  const effort = String(connection.effort || '').trim() || DEFAULT_REASONING_EFFORT
  const effortMapping = reasoningEffortMapping({
    provider:connection.provider,
    apiFormat:connection.apiFormat,
    apiPreset:connection.apiPreset,
    apiUrl:connection.apiUrl,
    model:selectedModel,
    effort,
  })
  if (connection.provider === 'api') {
    let endpoint = null
    try {
      const url = new URL(String(connection.apiUrl || ''))
      url.username = ''
      url.password = ''
      url.search = ''
      url.hash = ''
      endpoint = url.href.replace(/\/$/, '')
    } catch {}
    return { provider:'api', format:connection.apiFormat, endpoint, model:selectedModel, effort, effortMapping }
  }
  return {
    provider:connection.provider,
    executable:String(connection.cliPath || connection.provider.replace('-cli', '')),
    model:selectedModel,
    effort,
    effortMapping,
  }
}
export function canvasAgentConnectionPolicy(connection) {
  return Object.freeze({
    id:String(connection?.id || ''),
    name:String(connection?.name || ''),
    provider:String(connection?.provider || ''),
    apiFormat:String(connection?.apiFormat || ''),
    apiPreset:String(connection?.apiPreset || ''),
    apiUrl:String(connection?.apiUrl || ''),
    apiModel:String(connection?.apiModel || ''),
    cliPath:String(connection?.cliPath || ''),
    cliModel:String(connection?.cliModel || ''),
    effort:String(connection?.effort || ''),
    modelId:String(connection?.modelId || ''),
  })
}
export function requestEffortConnection(session, requestEffort) {
  const openCode = additionalApiPresets.isOpenCode(session.connection.apiPreset)
  if (!openCode && (requestEffort.selected === 'config' || CANVAS_AGENT_HARNESS_REASONING_EFFORTS.has(requestEffort.effective))) return null
  // Harness validates opaque effort ids against the selected provider profile.
  // Give an arbitrary per-turn value a session-isolated route so concurrent
  // conversations cannot overwrite one another's provider-native mapping.
  return Object.freeze({
    ...session.connection,
    id:`${session.connection.id}:request-effort:${session.id}:${hash(requestEffort.effective).slice(0, 12)}`,
    effort:requestEffort.effective || session.connection.effort,
    ...(openCode ? { apiSessionId:session.id } : {}),
  })
}
export function requestTraceForEffort(connection, selectedModel, requestEffort) {
  return requestTraceConnection(requestEffort.selected === 'config' ? connection : { ...connection, effort:requestEffort.effective }, selectedModel)
}
