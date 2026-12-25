// Looking at the whole Canvas again after things moved.
import { canonicalCanvasCaptureImage } from '../../../packages/agent-core/image-attachments.mjs'
import { assertCanvasCaptureRaster, canvasCaptureLimits, captureCacheKey, rememberCapture } from './captures.mjs'

function canvasLayoutRevision(session) {
  const revisions=[session.stateDigest?.revision,session.lastCanvasMutationRevision,session.canvasLayoutOverviewRevision].filter(Number.isSafeInteger)
  return revisions.length ? Math.max(...revisions) : null
}
function canvasDigestHasContent(digest) {
  const counts=digest?.counts||{}
  return Boolean(digest?.canvas?.contentBounds)
    || ['inkTiles','widgets','textBoxes','images'].some(key=>Number(counts[key])>0)
}
function canvasHasContent(session) {
  return canvasDigestHasContent(session.stateDigest)
}
function canvasLayoutError(message, details = null) {
  const error=new Error(message)
  error.code='CANVAS_LAYOUT_OVERVIEW_REQUIRED'
  error.details=details
  return error
}
export function assertCanvasLayoutReviewed(session, { beforeSpatialMutation=false } = {}) {
  const revision=canvasLayoutRevision(session),overviewRevision=session.canvasLayoutOverviewRevision
  if (session.canvasLayoutReviewRequired===true) {
    throw canvasLayoutError('Review the latest complete Canvas layout before inspecting one object or making another change. Call canvas_capture with target="canvas" and quality="basic"; historical revisions are not available.',{currentRevision:revision,overviewRevision,requiredCapture:{target:'canvas',quality:'basic'}})
  }
  if (beforeSpatialMutation && canvasHasContent(session) && Number.isSafeInteger(revision) && overviewRevision !== revision) {
    throw canvasLayoutError('This Canvas already contains content. Inspect it and capture the latest target="canvas" with quality="basic" before choosing a Widget position.',{currentRevision:revision,overviewRevision,requiredCapture:{target:'canvas',quality:'basic'}})
  }
}
export function markCanvasLayoutMutation(session, result) {
  const revision=Number(result?.revision)
  if (Number.isSafeInteger(revision)) {
    session.lastCanvasMutationRevision=revision
  }
  session.canvasLayoutReviewRequired=true
  return {
    required:true,
    capture:{target:'canvas',quality:'basic'},
    instruction:'Review the latest complete Canvas layout before inspecting one object or making another change. Historical revisions are unavailable.',
  }
}
export function markCanvasLayoutOverview(session, result) {
  const revision=Number(result?.revision)
  if (!Number.isSafeInteger(revision)) return
  session.canvasLayoutOverviewRevision=revision
  session.canvasLayoutReviewRequired=false
}
export async function admitInitialCanvasState(session, attachments, value) {
  if (value === undefined || value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.digest) throw new Error('The initial Canvas state is invalid.')
  const digest=value.digest, current=session.stateDigest||{}, revision=Number(digest.revision), viewRevision=Number(digest.viewRevision)
  // App chrome may change the synchronized viewport, but it cannot invalidate an already prepared user-turn snapshot.
  if (!Number.isSafeInteger(revision) || revision!==current.revision || revision!==digest.revision
    || !Number.isSafeInteger(viewRevision) || viewRevision!==digest.viewRevision) {
    throw new Error('The initial Canvas state does not match the synchronized Canvas revision.')
  }
  if (value.empty===true) {
    if (value.capture || value.image || canvasDigestHasContent(digest) || canvasDigestHasContent(current)) throw new Error('The initial Canvas state cannot declare a nonempty Canvas empty.')
    markCanvasLayoutOverview(session,{revision})
    return {
      attachment:null,
      empty:true,
      reference:{
        authoritative:true,
        empty:true,
        scope:'start-of-user-turn',
        instruction:'This is the authoritative initial Canvas state for this user turn. The Canvas is empty, so no image is attached by design. Do not inspect or capture the unchanged starting state.',
        digest,
      },
    }
  }
  if (!value.capture || !value.image || Object.hasOwn(value,'empty')) throw new Error('The initial Canvas state is invalid.')
  const capture=value.capture, image=value.image, limits=canvasCaptureLimits({quality:'basic'}), width=Number(capture.width), height=Number(capture.height)
  if (capture.target!=='canvas' || capture.quality!=='basic' || capture.coordinates!=='none') throw new Error('The initial Canvas state must be one clean complete-Canvas overview.')
  if (Number(capture.revision)!==revision || Number(capture.viewRevision)!==viewRevision) throw new Error('The initial Canvas state does not match the synchronized Canvas revision.')
  const actualRegion=capture.logicalRegion, expectedRegion=digest.canvas?.contentBounds||digest.viewport
  if (!actualRegion || !expectedRegion || !['x','y','width','height'].every(key=>Number.isFinite(Number(actualRegion[key]))
    && Number.isFinite(Number(expectedRegion[key])) && Math.abs(Number(actualRegion[key])-Number(expectedRegion[key]))<0.01)) {
    throw new Error('The initial Canvas state does not cover the synchronized complete-Canvas region.')
  }
  assertCanvasCaptureRaster({width,height},limits,'initial')
  const mediaType=String(image.mediaType||''), encoded=String(image.data||''), match=/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  if (!['image/png','image/webp'].includes(mediaType) || !match) throw new Error('The initial Canvas state image is invalid.')
  const data=Buffer.from(encoded,'base64')
  if (!data.length || data.length>limits.maxBytes) throw new Error('The initial Canvas state exceeds the basic encoded-byte limit.')
  const canonicalData=canonicalCanvasCaptureImage(data,mediaType), extension=mediaType.slice('image/'.length), attachment=await attachments.saveImage({
    data:new Uint8Array(canonicalData),mediaType,name:`penecho-initial-canvas.${extension}`,
  }), stored=assertCanvasCaptureRaster(attachment,limits,'decoded initial')
  if (attachment.mediaType!==mediaType || stored.width!==width || stored.height!==height || attachment.bytes>limits.maxBytes) {
    throw new Error('The initial Canvas state metadata does not match its image.')
  }
  const metadata={
    target:'canvas',quality:'basic',coordinates:'none',revision,viewRevision,width,height,mediaType,encodedBytes:data.length,
    logicalRegion:capture.logicalRegion||null,mapping:capture.mapping||null,compression:capture.compression||null,
    sampling:capture.sampling||null,coordinateGrid:capture.coordinateGrid||null,
  }, cached={...metadata,attachment,cacheHit:false,reusedActiveImage:false}
  rememberCapture(session,captureCacheKey(session,{target:'canvas',quality:'basic',coordinates:'none'}),cached)
  session.activeCaptureAttachmentId=String(attachment.attachmentId)
  markCanvasLayoutOverview(session,metadata)
  if (session.traceAsset) await session.traceAsset({
    source:'capture',callId:'initial-state',attachmentId:String(attachment.attachmentId),data:canonicalData,
    mediaType:attachment.mediaType,width:attachment.width,height:attachment.height,cacheHit:false,reusedActiveImage:false,
    capture:{target:'canvas',quality:'basic',coordinates:'none',initialState:true,...metadata},
  })
  return {
    attachment,
    reference:{
      authoritative:true,
      scope:'start-of-user-turn',
      instruction:'This is the authoritative initial Canvas state for this user turn. Use it instead of querying the same unchanged starting state again.',
      digest,
      capture:metadata,
    },
  }
}
