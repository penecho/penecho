// Pictures of the Canvas given to Codex.
import { boundedText } from '../runtime.mjs'

const CODEX_NATIVE_CAPTURE_CONSUMPTION_CONTRACT = [
  'Code Mode capture result contract: await tools.penecho__canvas_capture(args) may return a structured result or a nested result string containing metadata and a data:image/png;base64,... or data:image/webp;base64,... URL.',
  'Extract the image URL and forward it with image(url); forward metadata separately with text(metadata).',
  'Do not inspect r.content, guess a content shape, or call text(raw) while raw still contains the image data.',
  'Standard form: const r=await tools.penecho__canvas_capture(args); const raw=r&&typeof r===\'object\'&&\'result\' in r?r.result:r; const imageUrl=typeof raw===\'string\'?raw.match(/data:image\\/(?:png|webp);base64,[A-Za-z0-9+/=]+/)?.[0]:raw?.imageUrl??raw?.dataUrl??(typeof raw?.image===\'string\'?raw.image:null)??raw?.attachment?.dataUrl; const metadata=typeof raw===\'string\'?raw.replace(/data:image\\/(?:png|webp);base64,[A-Za-z0-9+/=]+/g,\'\').trim():raw?.metadata??Object.fromEntries(Object.entries(raw&&typeof raw===\'object\'?raw:{}).filter(([key])=>![\'image\',\'imageUrl\',\'dataUrl\',\'attachment\'].includes(key))); if(metadata)text(typeof metadata===\'string\'?metadata:JSON.stringify(metadata)); if(imageUrl)image(imageUrl).',
].join(' ')
const CODEX_NATIVE_CAPTURE_DATA_URL_PATTERN = /data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+/g
export function addCodexNativeCaptureContract(dynamicTools) {
  if (!Array.isArray(dynamicTools)) return dynamicTools
  return dynamicTools.map(namespace => {
    if (namespace?.type !== 'namespace' || namespace.name !== 'penecho' || !Array.isArray(namespace.tools)) return namespace
    return {
      ...namespace,
      tools:namespace.tools.map(tool => {
        if (tool?.name !== 'canvas_capture') return tool
        const description=String(tool.description || '')
        return description.includes(CODEX_NATIVE_CAPTURE_CONSUMPTION_CONTRACT)
          ? tool
          : { ...tool, description:`${description}${description ? ' ' : ''}${CODEX_NATIVE_CAPTURE_CONSUMPTION_CONTRACT}` }
      }),
    }
  })
}
export function sanitizeCodexNativeCaptureMetadataText(value) {
  return typeof value === 'string'
    ? value.replace(CODEX_NATIVE_CAPTURE_DATA_URL_PATTERN, '[image forwarded separately]')
    : value
}
function nativeInputImageUrl(stored) {
  const mediaType=String(stored?.ref?.mediaType || stored?.mediaType || '')
  return `data:${mediaType};base64,${Buffer.from(stored?.data || '').toString('base64')}`
}
export async function nativeToolContentItems({ name, value, renderedBlocks = [], readImageRequest, imagePolicy, signal }) {
  if (typeof readImageRequest !== 'function') throw new Error('Codex Native image reader is unavailable.')
  const contentItems=[]
  for (const block of renderedBlocks || []) {
    if (block?.type === 'text' && typeof block.text === 'string') {
      const text=name === 'canvas_capture' ? sanitizeCodexNativeCaptureMetadataText(block.text) : block.text
      contentItems.push({ type:'inputText', text:boundedText(text, 400_000) })
    } else if (block?.type === 'image' && block.attachment?.attachmentId) {
      const stored=await readImageRequest(block.attachment, imagePolicy, signal)
      contentItems.push({ type:'inputImage', imageUrl:nativeInputImageUrl(stored) })
    }
  }
  const directAttachment=value?.attachment?.attachmentId ? value.attachment : null
  if (directAttachment && value?.reusedActiveImage !== true && !contentItems.some(item => item.type === 'inputImage')) {
    const stored=await readImageRequest(directAttachment, imagePolicy, signal)
    contentItems.push({ type:'inputImage', imageUrl:nativeInputImageUrl(stored) })
  }
  return contentItems
}
