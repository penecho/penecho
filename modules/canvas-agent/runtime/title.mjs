// The Canvas title an answer may carry.
import { CANVAS_TITLE_CLOSE_VARIANTS, CANVAS_TITLE_ENVELOPE_LIMIT, CANVAS_TITLE_OPEN_VARIANTS } from './limits.mjs'

export function messageText(message, { publicOnly = false } = {}) {
  const blocks = Array.isArray(message?.content) ? message.content.filter(block => block?.type === 'text') : []
  return blocks.length
    ? (publicOnly ? blocks[0]?.text || '' : blocks.map(block => block.text).join(''))
    : ''
}
function canvasTitleOpening(text, anywhere = false) {
  let found=null
  for(const value of CANVAS_TITLE_OPEN_VARIANTS){
    const index=anywhere?text.indexOf(value):(text.startsWith(value)?0:-1)
    if(index>=0&&(!found||index<found.index))found={index,value}
  }
  return found
}
function canvasTitleClosing(text, from) {
  let found=null
  for(const value of CANVAS_TITLE_CLOSE_VARIANTS){
    const index=text.indexOf(value,from)
    if(index>=0&&(!found||index<found.index))found={index,value}
  }
  return found
}
function canvasTitlePartialOpeningLength(text) {
  for(let length=Math.min(text.length,Math.max(...CANVAS_TITLE_OPEN_VARIANTS.map(value=>value.length))-1);length>0;length--){
    const suffix=text.slice(-length)
    if(CANVAS_TITLE_OPEN_VARIANTS.some(value=>value.startsWith(suffix)))return length
  }
  return 0
}
export function parseCanvasTitleEnvelope(value, final = false) {
  const text=String(value||'')
  if(!final&&CANVAS_TITLE_OPEN_VARIANTS.some(open=>open.startsWith(text)&&text.length<open.length))return {matched:false,complete:false,title:'',text:''}
  const opening=canvasTitleOpening(text,final)
  if(!opening)return {matched:false,complete:true,title:'',text}
  const titleStart=opening.index+opening.value.length,closing=canvasTitleClosing(text,titleStart)
  if(!closing){
    if(!final&&text.length-opening.index<=CANVAS_TITLE_ENVELOPE_LIMIT)return {matched:false,complete:false,title:'',text:''}
    return {matched:false,complete:true,title:'',text}
  }
  const title=text.slice(titleStart,closing.index).replace(/[\0-\x1f\x7f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,48).trim(),
    before=text.slice(0,opening.index),after=text.slice(closing.index+closing.value.length),left=before.match(/(?:\r?\n[ \t]*)+$/)?.[0]||'',right=after.match(/^(?:[ \t]*\r?\n)+/)?.[0]||'',
    lineBreak=left.includes('\r\n')||right.includes('\r\n')?'\r\n':'\n',breaks=Math.min(2,Math.max((left.match(/\n/g)||[]).length,(right.match(/\n/g)||[]).length)),
    visibleText=!before.trim()?after.slice(right.length):!after.trim()?before.slice(0,before.length-left.length):left&&right?`${before.slice(0,before.length-left.length)}${lineBreak.repeat(breaks)}${after.slice(right.length)}`:`${before}${after}`
  return {matched:true,complete:true,title,text:visibleText}
}
function canvasTitleStreamKey(data) {
  return `${Number.isSafeInteger(data?.turn)?data.turn:'turn'}:${Number.isSafeInteger(data?.step)?data.step:'step'}`
}
export function projectCanvasTitleChunk(session, data, value) {
  const text=String(value||'')
  if(!session)return text
  session.canvasTitleStreams ||= new Map()
  const key=canvasTitleStreamKey(data),stream=session.canvasTitleStreams.get(key)||{buffer:'',decided:false}
  if(stream.decided)return text
  stream.buffer+=text
  const opening=canvasTitleOpening(stream.buffer,true)
  if(opening){
    const closing=canvasTitleClosing(stream.buffer,opening.index+opening.value.length)
    if(!closing){
      if(stream.buffer.length-opening.index<=CANVAS_TITLE_ENVELOPE_LIMIT){
        const visible=stream.buffer.slice(0,opening.index)
        stream.buffer=stream.buffer.slice(opening.index)
        session.canvasTitleStreams.set(key,stream)
        return visible
      }
      stream.decided=true
      const visible=stream.buffer
      stream.buffer=''
      session.canvasTitleStreams.set(key,stream)
      return visible
    }
    const parsed=parseCanvasTitleEnvelope(stream.buffer,true)
    stream.decided=true
    stream.buffer=''
    session.canvasTitleStreams.set(key,stream)
    if(session.canvasTitleRequested&&parsed.matched&&parsed.title&&!session.canvasTitleCandidate)session.canvasTitleCandidate=parsed.title
    return parsed.text
  }
  const retained=canvasTitlePartialOpeningLength(stream.buffer)
  const visible=retained?stream.buffer.slice(0,-retained):stream.buffer
  stream.buffer=retained?stream.buffer.slice(-retained):''
  session.canvasTitleStreams.set(key,stream)
  return visible
}
export function projectCanvasTitleMessage(session, data, value) {
  const text=String(value||'')
  if(!session)return text
  const parsed=parseCanvasTitleEnvelope(text,true)
  session.canvasTitleStreams?.delete(canvasTitleStreamKey(data))
  if(session.canvasTitleRequested&&parsed.matched&&parsed.title&&!session.canvasTitleCandidate)session.canvasTitleCandidate=parsed.title
  return parsed.text
}
