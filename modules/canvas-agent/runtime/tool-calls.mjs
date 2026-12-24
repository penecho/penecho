// A tool the agent calls: counted, limited and sent to the page.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { executeCanvasBatchTool } from '../tool-batch.mjs'
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { DEFAULT_CANVAS_AGENT_TURN_LIMIT, TOOL_TIMEOUT_MS } from './limits.mjs'
import { freshCanvasAgentTurnBudget } from './visual-explorer.mjs'

export function jsonOutput() {
  return {
    schema:{ type:'json' },
    render(_args, value) {
      return [{ type:'text', text:boundedText(JSON.stringify(value)) }]
    },
  }
}
function canvasAgentTerminalStopError(session, code, message, details = null) {
  const budget=session.canvasTurnBudget || (session.canvasTurnBudget=freshCanvasAgentTurnBudget()), stop=budget.stop || {
    code:String(code||'CANVAS_AGENT_TURN_STOPPED'),
    message:String(message||'PenEcho Agent stopped the current turn.'),
    details:details&&typeof details==='object'?details:null,
  }
  budget.stop=stop
  const error=new Error(stop.message)
  error.code=stop.code
  error.details=stop.details
  error.canvasAgentTurnStop=stop
  return error
}
export function beginCanvasAgentToolCall(session, name) {
  const budget=session.canvasTurnBudget || (session.canvasTurnBudget=freshCanvasAgentTurnBudget())
  const requestedLimit=Number(session.canvasAgentTurnLimit),maxToolCalls=Number.isInteger(requestedLimit)&&requestedLimit>0
    ? requestedLimit
    : DEFAULT_CANVAS_AGENT_TURN_LIMIT
  if (budget.stop) throw canvasAgentTerminalStopError(session,budget.stop.code,budget.stop.message,budget.stop.details)
  if (budget.toolCalls>=maxToolCalls) {
    throw canvasAgentTerminalStopError(
      session,
      'CANVAS_AGENT_TOOL_LIMIT_STOPPED',
      `PenEcho Agent reached the ${maxToolCalls}-round limit for this request. The current result and conversation are preserved; wait for the next user message before continuing.`,
      { maxToolCalls, maxRounds:maxToolCalls, attemptedTool:String(name||'') },
    )
  }
  budget.toolCalls++
}
export function canvasAgentTerminalStopResult(exec, error) {
  exec?.concludeTurn?.()
  const stop=error.canvasAgentTurnStop
  return {
    stopped:true,
    terminal:true,
    code:stop.code,
    message:stop.message,
    details:stop.details,
    instruction:'Automatic Canvas work stopped for this user turn. Do not call another tool until the user sends a new message.',
  }
}
export function defineCanvasTool(session, definition) {
  const execute=definition.execute
  return defineTool({
    ...definition,
    async execute(args, exec) {
      try {
        beginCanvasAgentToolCall(session,definition.name)
        return await executeCanvasBatchTool(session,definition.name,args,exec,execute)
      } catch (error) {
        if (error?.canvasAgentTurnStop) return canvasAgentTerminalStopResult(exec,error)
        throw error
      }
    },
  })
}
export function rpcTool(session, definition) {
  return defineCanvasTool(session, {
    ...definition,
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    execute(args, exec) {
      return session.rpc(definition.name, args, exec.callId, exec.signal)
    },
  })
}
