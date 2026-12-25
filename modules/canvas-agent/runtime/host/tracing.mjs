// What is written down for looking into a problem.
import { createHash } from 'node:crypto'
import { isCanvasAgentHandwritingImageName } from '../browser-errors.mjs'
import { conversationLogEvent } from '../events.mjs'

export default class Tracing {
  logConversation(session, phase, event) {
    if (!this.conversationLogger) return
    try {
      this.conversationLogger({
        type:'canvas-agent-conversation',
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        phase,
        ...(event ? { event:conversationLogEvent(event) } : {}),
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-conversation-log-error', error:String(error?.message || error) })
    }
  }

  traceConversation(session, phase, event, messages) {
    if (!this.conversationTrace) return
    try {
      this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase,
        ...(event ? { event } : {}),
        ...(messages ? { messages } : {}),
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  traceCliDiagnostic(diagnostic) {
    if (!this.conversationTrace) return
    const harnessSessionId = String(diagnostic?.sessionId || '')
    if (!harnessSessionId) return
    const session = this.canvasSessionForHarnessSessionId(harnessSessionId)
    if (!session) return
    try {
      this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase:'diagnostic',
        diagnostic,
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  tracePatchProtocol(session, record) {
    if (!this.conversationTrace) return
    try {
      this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase:'patch-protocol',
        record,
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  traceDecisionProtocol(session, record) {
    try {
      Promise.resolve(this.observeDecisionProtocol?.({record,sessionId:session.id,principal:session.principal,modelId:session.modelSelection?.current?.model})).catch(()=>{})
    } catch { /* Bounded protocol observers cannot fail admission. */ }
    if (!this.conversationTrace) return
    try {
      this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase:'diagnostic',
        diagnostic:{
          provider:'harness',
          model:null,
          error:record?.kind==='decision-rejected'?{ name:'CanvasDecisionProtocolError', message:String(record.message||''), code:String(record.code||'CANVAS_DECISION_REJECTED') }:null,
          traceDiagnostic:JSON.stringify({ kind:'canvas-decision-protocol', ...record }),
        },
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  async traceConversationAsset(session, asset) {
    if (!this.conversationTrace) return
    try {
      await this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase:'asset',
        asset,
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  traceImageDebug(session, image) {
    if (!this.conversationTrace) return
    try {
      this.conversationTrace({
        conversationId:session.conversationLogId,
        connectionId:session.connectionId,
        connection:session.requestTraceConnection,
        phase:'image-debug',
        image,
      })
    } catch (error) {
      this.logger({ type:'canvas-agent-request-trace-error', error:String(error?.message || error) })
    }
  }

  traceModelRequestImage({ ref, policy, image }) {
    const name=String(ref?.name || '')
    if (!isCanvasAgentHandwritingImageName(name) || !image?.data) return
    const attachmentId=String(ref.attachmentId || ''),sha256=createHash('sha256').update(image.data).digest('hex'),byteIdenticalToAdmitted=attachmentId === `sha256:${sha256}`
    for (const session of this.sessions.values()) if (session.attachmentRefs.has(attachmentId)) this.traceImageDebug(session,{
      stage:'llm-request', kind:'canvas-agent-handwriting', attachmentId, variantId:String(image.variantId || ''),
      name, mediaType:image.mediaType, bytes:Number(image.bytes) || image.data.byteLength,
      width:Number(image.width) || null, height:Number(image.height) || null,
      sha256, byteIdenticalToAdmitted, transformedForModel:!byteIdenticalToAdmitted,
      policy:{ maxPixels:Number(policy?.maxPixels) || null, maxBytes:Number(policy?.maxBytes) || null },
      data:image.data,
    })
  }
}
