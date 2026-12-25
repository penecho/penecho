// Codex's answer as it grows.
import { parseCanvasTitleEnvelope, redactPublicProjectValue } from '../../runtime.mjs'
import { MAX_NATIVE_PROGRESS_SCAN_CHARS } from '../limits.mjs'

export default class Answer {
  appendNativeAssistantMessage(active, text) {
    const value=String(text||'')
    if(!value)return
    const start=Math.min(active.responseTextStart,active.text.length),prefix=active.text.slice(0,start),responseText=active.text.slice(start)
    if(!responseText)active.text+=value
    else if(value.startsWith(responseText))active.text=`${prefix}${value}`
    else if(!responseText.endsWith(value))active.text+=value
    active.completedResponseMessages.push(value)
  }

  projectNativeProgress(session, active) {
    // Publish only one complete, explicitly public leading status line for
    // the current response. Title envelopes are parsed for inspection only;
    // the original text remains available to the completion path.
    if(active.publicResponsePrefix)return
    const response=active.text.slice(active.responseTextStart,active.responseTextStart+MAX_NATIVE_PROGRESS_SCAN_CHARS),visible=parseCanvasTitleEnvelope(response,false).text,
      match=/^(?:Progress:|进展：)[^\r\n]{1,160}\r?\n/.exec(visible)
    if(!match)return
    active.publicResponsePrefix=match[0]
    this.emitPublicEvent(session,{kind:'assistant_delta',turn:session.turnNumber,text:redactPublicProjectValue(match[0],session)})
  }

  sealNativeAssistantResponse(session, active) {
    const start=Math.min(active.responseTextStart,active.text.length),prefix=active.text.slice(0,start),responseText=active.text.slice(start),messages=active.completedResponseMessages.splice(0),
      project=value=>{
        const parsed=parseCanvasTitleEnvelope(value,true)
        if(active.titleRequested&&parsed.matched&&parsed.title&&!active.canvasTitleCandidate)active.canvasTitleCandidate=parsed.title
        return parsed.text
      },visibleResponse=project(responseText),visibleMessages=messages.map(project).filter(Boolean)
    active.text=`${prefix}${visibleResponse}`
    active.responseTextStart=active.text.length
    const alreadyProjected=active.publicResponsePrefix||''
    const projectedWithoutLineBreak=alreadyProjected.replace(/\r?\n$/,''),remaining=alreadyProjected
      ? visibleResponse.startsWith(alreadyProjected)
        ? visibleResponse.slice(alreadyProjected.length)
        : visibleResponse===projectedWithoutLineBreak ? '' : visibleResponse
      : visibleResponse
    active.publicResponsePrefix=''
    if(remaining)this.emitPublicEvent(session,{kind:'assistant_delta',turn:session.turnNumber,text:redactPublicProjectValue(remaining,session)})
    for(const message of visibleMessages)this.emitPublicEvent(session,{kind:'assistant_message',turn:session.turnNumber,text:redactPublicProjectValue(message,session)})
  }
}
