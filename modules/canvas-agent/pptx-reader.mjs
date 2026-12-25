import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { extractPptx, formatSlideForReader } = require('../documents/pptx-extract.js')

/**
 * Read bounded model-facing structure from a validated PPTX archive.
 * Delegates to the shared structured OOXML extractor in modules/documents/pptx-extract.js
 * so Canvas Agent and Project Lines share one authoritative PPTX reader.
 */
export async function readPptxPresentation(bytes, { slide, signal } = {}) {
  return await extractPptx(bytes, { slide, signal })
}

export { formatSlideForReader }
