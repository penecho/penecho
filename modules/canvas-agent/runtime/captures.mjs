// Pictures of the Canvas the agent asks for.
import { hash } from '../../../packages/agent-core/text.mjs'
import { CANVAS_AGENT_CAPTURE_LIMITS, MAX_CAPTURE_CACHE_ENTRIES, MAX_CAPTURE_DELIVERY_EVENTS } from './limits.mjs'

export function captureCacheKey(session, args) {
  const region = args?.region && typeof args.region === 'object' ? {
    x:Number(args.region.x), y:Number(args.region.y),
    width:Number(args.region.width), height:Number(args.region.height),
  } : null
  return hash(JSON.stringify({
    revision:Number.isSafeInteger(session.stateDigest?.revision) ? session.stateDigest.revision : null,
    viewRevision:Number.isSafeInteger(session.stateDigest?.viewRevision) ? session.stateDigest.viewRevision : null,
    target:String(args?.target || ''), objectId:String(args?.objectId || ''), region,
    quality:args?.quality === 'detail' ? 'detail' : 'basic',
    coordinates:['metadata', 'none'].includes(args?.coordinates) ? args.coordinates : 'grid',
  }))
}
export function normalizeCanvasCaptureArgs(args) {
  if (args?.target !== 'canvas' || args?.quality !== 'detail') return { args, notice:'' }
  return {
    args:{ ...args, quality:'basic' },
    notice:'quality was automatically corrected to "basic". "detail" is only for one Widget or a tight region.',
  }
}
export function rememberCapture(session, key, value) {
  session.captureCache.delete(key)
  session.captureCache.set(key, value)
  while (session.captureCache.size > MAX_CAPTURE_CACHE_ENTRIES) session.captureCache.delete(session.captureCache.keys().next().value)
}
function captureDeliveryError(code, message, details) {
  const error = new Error(message)
  error.code = code
  error.details = details
  return error
}
export function assertCanvasCaptureDeliveryAllowed(session, args) {
  if (args?.deliverToUser !== true) return
  const target = String(args.target || '')
  if (!['object', 'viewport', 'canvas'].includes(target)) {
    throw captureDeliveryError('CAPTURE_DELIVERY_INVALID_TARGET', 'A user-requested screenshot can deliver only a Widget (target=object), the current page framing (target=viewport), or the complete Canvas/page overview (target=canvas).', { target })
  }
  if (args.coordinates !== 'none') {
    throw captureDeliveryError('CAPTURE_DELIVERY_CLEAN_CAPTURE_REQUIRED', 'A user-requested screenshot requires coordinates="none" so planning grids and labels are not visible.', { coordinates:args.coordinates ?? null })
  }
  if (target !== 'object') return
  const objectId = String(args.objectId || ''), object = (Array.isArray(session.stateDigest?.objects) ? session.stateDigest.objects : []).find(item => String(item?.id || '') === objectId)
  if (!object) {
    throw captureDeliveryError('OBJECT_NOT_FOUND', 'The requested Widget was not found in the synchronized Canvas state. Inspect the Canvas, then retry with a current Widget objectId.', { objectId })
  }
  if (object.kind !== 'widget') {
    throw captureDeliveryError('CAPTURE_DELIVERY_WIDGET_REQUIRED', 'Only a Widget can be delivered as a requested object screenshot.', { objectId, kind:object.kind })
  }
}
export function emitCanvasCaptureMessage(session, args, attachment, data, callId) {
  if (args?.deliverToUser !== true) return
  const event = {
    kind:'capture_message',
    callId:String(callId || ''),
    target:String(args?.target || ''),
    ...(String(args?.objectId || '') ? { objectId:String(args.objectId) } : {}),
    attachment:{
      attachmentId:String(attachment.attachmentId),
      name:String(attachment.name || 'penecho-canvas-capture'),
      mediaType:String(attachment.mediaType),
      bytes:Number(attachment.bytes || data.length),
      width:Number(attachment.width),
      height:Number(attachment.height),
      dataUrl:`data:${attachment.mediaType};base64,${Buffer.from(data).toString('base64')}`,
    },
  }
  const captureEvents = session.backlog.filter(item => item?.kind === 'capture_message')
  if (captureEvents.length >= MAX_CAPTURE_DELIVERY_EVENTS) {
    session.backlog.splice(session.backlog.indexOf(captureEvents[0]), 1)
  }
  session.emitPublicEvent?.(event)
}
export function canvasCaptureLimits(args) {
  const quality=args?.quality === 'detail' ? 'detail' : 'basic'
  return { quality, ...CANVAS_AGENT_CAPTURE_LIMITS[quality] }
}
export function assertCanvasCaptureRaster(value, limits, label) {
  const width=Number(value?.width), height=Number(value?.height)
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    throw new Error(`Canvas capture returned invalid ${label} dimensions.`)
  }
  if (width > limits.maxLongEdge || height > limits.maxLongEdge || width * height > limits.maxPixels) {
    throw new Error(`Canvas capture exceeds the ${limits.quality} raster limit.`)
  }
  return { width, height }
}
