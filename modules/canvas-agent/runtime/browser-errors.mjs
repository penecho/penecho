// What the Canvas page answered, said so the agent can act on it.
import { createHash } from 'node:crypto'
import { boundedText } from '../../../packages/agent-core/text.mjs'

export function isCanvasAgentHandwritingImageName(value) {
  return /^canvas-agent-message\.(?:webp|png)$/.test(String(value || ''))
}
export function canvasAgentHandwritingAdmissionDiagnostic(image, attachment) {
  const name=String(image?.name || '')
  if (!isCanvasAgentHandwritingImageName(name) || !attachment?.attachmentId) return null
  const upload=Buffer.from(String(image.data || ''),'base64'),uploadSha256=createHash('sha256').update(upload).digest('hex'),
    originalDimensions=attachment.originalDimensions || { width:attachment.width, height:attachment.height }
  return {
    stage:'upload-admission', kind:'canvas-agent-handwriting', attachmentId:String(attachment.attachmentId),
    name, mediaType:String(image.mediaType || ''), bytes:upload.length,
    width:Number(originalDimensions.width) || null, height:Number(originalDimensions.height) || null,
    sha256:uploadSha256, preservedOriginal:image.preservedOriginal === true,
    clientReported:{ width:Number(image.width) || null, height:Number(image.height) || null },
    admitted:{ mediaType:attachment.mediaType, bytes:Number(attachment.bytes) || null, width:Number(attachment.width) || null, height:Number(attachment.height) || null },
    byteIdenticalToAdmitted:String(attachment.attachmentId) === `sha256:${uploadSha256}` && Number(attachment.bytes) === upload.length,
    data:upload,
  }
}
// Browser RPC errors must remain structured for shared bound-operation recovery.
export function canvasBrowserToolError(value) {
  const structured = value && typeof value === 'object'
  const error = new Error(boundedText(structured ? value.message || 'Canvas tool failed.' : value || 'Canvas tool failed.', 2_000))
  error.code = boundedText(structured && value.code || 'CANVAS_TOOL_FAILED', 128)
  if (structured && value.name === 'AbortError') error.name = 'AbortError'
  // Copy JSON diagnostics only, with an aggregate size and depth budget.
  let budget = 16_384
  const copy = (item, depth = 0) => {
    if (budget <= 0 || depth > 6) return null
    if (typeof item === 'string') { const text = item.slice(0, Math.min(budget, 2_000)); budget -= text.length; return text }
    if (item === null || typeof item === 'boolean' || typeof item === 'number') { budget -= 8; return item }
    if (!item || typeof item !== 'object') return null
    const result = Array.isArray(item) ? [] : Object.create(null)
    for (const [key, entry] of Object.entries(item).slice(0, 64)) {
      if (budget <= 0) break
      if (['__proto__', 'constructor', 'prototype'].includes(key)) continue
      const boundedKey = key.slice(0, 128); budget -= boundedKey.length + 8
      result[boundedKey] = copy(entry, depth + 1)
    }
    return result
  }
  if (structured && value.details !== undefined) error.details = copy(value.details)
  return error
}
