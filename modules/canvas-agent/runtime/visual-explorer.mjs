// What a visual explorer must hold, and how often it is looked at.
import { CANVAS_AGENT_VISUAL_SKILL_ID_SET, MANIM_WEB_BROWSER_URL, VISUAL_EXPLORER_FRAMEWORK_VERSION, VISUAL_EXPLORER_MAX_DETAIL_CAPTURES_PER_USER_TURN, VISUAL_EXPLORER_MAX_PATCH_BYTES, VISUAL_EXPLORER_MAX_PATCH_CHANGED_LINES, VISUAL_EXPLORER_SOURCE_FORMAT } from './limits.mjs'
import { widgetPatchRejectionError } from './widget-patches.mjs'

export function freshVisualExplainerBudget() {
  return {
    createCalls:0,
    updateCalls:0,
    visualObjectIds:new Set(),
    planHashes:new Set(),
    scores:new Map(),
    issueSignatures:new Map(),
    detailCaptures:new Map(),
  }
}
export function freshVisualExplorerBudget() {
  return {
    createCalls:0,
    objectIds:new Set(),
    detailCaptures:new Map(),
    patches:new Map(),
    deliveryModes:new Map(),
    planningRequested:false,
    proposal:null,
    authoritativeEmptyRevision:null,
  }
}
export function freshCanvasAgentTurnBudget() {
  return {
    toolCalls:0,
    stop:null,
  }
}
export function visualExplorerPolicyError(code, message, details = null) {
  const error = new Error(message)
  error.code = code
  error.details = details
  return error
}
export function visualExplorerReviewPolicy(budget, objectId) {
  const detailCaptures=budget?.detailCaptures.get(objectId) || 0,
    patches=budget?.patches.get(objectId) || 0,
    mode=budget?.deliveryModes.get(objectId)==='progressive'?'progressive':'oneShot',
    remainingDetailCaptures=Math.max(0,VISUAL_EXPLORER_MAX_DETAIL_CAPTURES_PER_USER_TURN-detailCaptures),
    stop=detailCaptures>=VISUAL_EXPLORER_MAX_DETAIL_CAPTURES_PER_USER_TURN,
    nextAction=stop
      ? 'The bounded rendered review is complete. Keep the best valid result unless a real source, visual, or behavior defect requires another action.'
      : patches
        ? 'Capture the object detail only if it is needed to check a concrete visual or behavior concern; otherwise stop.'
        : 'Patch known source changes together. Capture the object detail only when rendered evidence is needed.'
  return {
    stop,
    objectId,
    mode,
    detailCaptures,
    patches,
    remainingDetailCaptures,
    instruction:nextAction,
    nextAction,
  }
}
export function visualExplorerProposal(args, result) {
  const planned=args?.plannedWidget, proposed=result?.layoutProposal?.proposed, box=proposed?.box, placement=proposed?.createPlacement
  if (planned?.sourceFormat !== VISUAL_EXPLORER_SOURCE_FORMAT) return null
  const revision=Number(result?.revision), width=Number(box?.width), height=Number(box?.height), x=Number(placement?.x), y=Number(placement?.y)
  if (!Number.isSafeInteger(revision) || ![width,height,x,y].every(Number.isFinite) || width<=0 || height<=0 || placement?.mode!=='absolute') {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_INVALID_PROPOSAL','Canvas inspection did not return a complete Visual Explorer placement proposal.')
  }
  return Object.freeze({ revision, width, height, placement:Object.freeze({ mode:'absolute', x, y }) })
}
export function visualExplorerMarker(item) {
  const sourceFormat=String(item?.sourceFormat||'').trim(), frameworkVersion=String(item?.frameworkVersion||'').trim()
  return item?.type==='widget' && (
    sourceFormat===VISUAL_EXPLORER_SOURCE_FORMAT || frameworkVersion===VISUAL_EXPLORER_FRAMEWORK_VERSION
    || sourceFormat.startsWith('penecho-visual-explorer') || frameworkVersion.startsWith('penecho-visual-explorer')
  )
}
export function professionalDiagramMarker(item) {
  return String(item?.frameworkVersion||'').trim().startsWith('penecho-professional-diagrams')
}
function htmlAttribute(tag, name) {
  const quoted=new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag)
  if (quoted) return quoted[2]
  const unquoted=new RegExp(`\\b${name}\\s*=\\s*([^\\s"'=<>\\x60]+)`, 'i').exec(tag)
  return unquoted ? unquoted[1] : null
}
function visualSkillMarkers(html) {
  const source=String(html || '')
    .replace(/<!--[\s\S]*?-->/g,'')
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi,'')
  return [...source.matchAll(/<meta\b[^>]*>/gi)]
    .map(match => match[0])
    .filter(tag => String(htmlAttribute(tag, 'name') || '') === 'penecho-visual-skill')
    .map(tag => String(htmlAttribute(tag, 'content') || ''))
}
function javascriptImportUrls(source) {
  const text=String(source || ''), imports=[], tokens=[]
  const identifierStart=/[A-Za-z_$]/, identifierPart=/[A-Za-z0-9_$]/
  let index=0
  while (index < text.length) {
    const char=text[index], next=text[index + 1]
    if (/\s/.test(char)) { index++; continue }
    if (char==='/' && next==='/') {
      index += 2
      while (index < text.length && !/[\r\n]/.test(text[index])) index++
      continue
    }
    if (char==='/' && next==='*') {
      index += 2
      while (index < text.length && !(text[index]==='*' && text[index + 1]==='/')) index++
      index=Math.min(text.length,index + 2)
      continue
    }
    if (char==="'" || char==='"' || char==='\x60') {
      const quote=char, valueStart=++index
      while (index < text.length) {
        if (text[index]==='\\') { index += 2; continue }
        if (text[index++]===quote) break
      }
      const value=text.slice(valueStart,Math.max(valueStart,index - 1))
      const previous=tokens[tokens.length - 1], beforePrevious=tokens[tokens.length - 2]
      let importSpecifier=previous?.kind==='identifier' && previous.text==='import'
      if (previous?.kind==='punctuation' && previous.text==='(' && beforePrevious?.kind==='identifier' && beforePrevious.text==='import') importSpecifier=true
      if (previous?.kind==='identifier' && previous.text==='from') {
        let cursor=tokens.length - 2, foundImport=false
        while (cursor >= 0) {
          const token=tokens[cursor--]
          if (token.kind==='identifier' && token.text==='import') { foundImport=true; break }
          if (!(token.kind==='identifier' || ['{','}','*',','].includes(token.text))) break
        }
        importSpecifier ||= foundImport
      }
      if (importSpecifier) imports.push(value)
      tokens.push({ kind:'string', text:value })
      continue
    }
    if (identifierStart.test(char)) {
      const start=index++
      while (index < text.length && identifierPart.test(text[index])) index++
      tokens.push({ kind:'identifier', text:text.slice(start,index) })
      continue
    }
    tokens.push({ kind:'punctuation', text:char })
    index++
  }
  return imports
}
function manimWebUsage(html) {
  const imports=[], invalidContexts=[], scriptSources=[]
  const sourceHtml=String(html || '').replace(/<!--[\s\S]*?-->/g,'')
  for (const match of sourceHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const tag=match[0].slice(0,match[0].indexOf('>') + 1), source=String(match[1] || ''), src=String(htmlAttribute(tag,'src') || '')
    if (src) {
      if (/manim-web/i.test(src)) scriptSources.push(src)
      continue
    }
    const type=String(htmlAttribute(tag,'type') || '').trim().toLowerCase().split(';',1)[0]
    const importUrls=javascriptImportUrls(source).filter(url => /manim-web/i.test(url))
    const rawUrls=[...source.matchAll(/https?:\/\/[^\s"'\x60<>]+/g)].map(raw => raw[0]).filter(url => /manim-web/i.test(url))
    const unmatched=[...rawUrls]
    for (const url of importUrls) {
      const index=unmatched.indexOf(url)
      if (index >= 0) unmatched.splice(index,1)
    }
    if (type !== 'module') {
      invalidContexts.push(...rawUrls)
      continue
    }
    imports.push(...importUrls)
    invalidContexts.push(...unmatched)
  }
  return {
    imports:[...new Set(imports)],
    invalidContexts:[...new Set(invalidContexts)],
    scriptSources:[...new Set(scriptSources)],
  }
}
export function validateVisualExplorerSkillMarkup(html, loadedSkills = new Set()) {
  const markers=visualSkillMarkers(html), manim=manimWebUsage(html), manimImports=manim.imports
  let skill=''
  if (markers.length) {
    if (markers.length !== 1) throw visualExplorerPolicyError('VISUAL_EXPLORER_SKILL_MARKER_REQUIRED','A scientific Visual Explorer must contain exactly one penecho-visual-skill meta marker.',{count:markers.length})
    skill=markers[0]
    if (!CANVAS_AGENT_VISUAL_SKILL_ID_SET.has(skill)) throw visualExplorerPolicyError('VISUAL_EXPLORER_SKILL_MARKER_REQUIRED','A scientific Visual Explorer must declare exactly one supported skill: math-2d, physics-2d, or math-3d.',{skill})
    if (!loadedSkills.has(skill)) throw visualExplorerPolicyError('VISUAL_EXPLORER_SKILL_NOT_LOADED',`Load the ${skill} visual skill in this session before creating this Visual Explorer.`,{skill,loadedSkills:[...loadedSkills].sort()})
  }
  if (manimImports.length && !skill) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_MANIM_MARKER_REQUIRED','A manim-web import requires the matching penecho-visual-skill marker and loaded visual skill.',{imports:manimImports})
  }
  if (manim.scriptSources.length || manim.invalidContexts.length) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_MANIM_IMPORT_FORBIDDEN','Import manim-web as one exact literal specifier inside an inline script[type="module"]; external, classic, computed, and non-import URL uses cannot use the local mirror.',{sources:manim.scriptSources,invalidContexts:manim.invalidContexts})
  }
  if (manimImports.some(url => url !== MANIM_WEB_BROWSER_URL)) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_MANIM_IMPORT_FORBIDDEN','manim-web may be imported only from the exact pinned 0.3.24 browser bundle.',{allowed:MANIM_WEB_BROWSER_URL,imports:manimImports})
  }
  return { skill, markers, manimImports }
}
export function assertVisualExplorerCreateContract(item, args, budget, loadedSkills = new Set()) {
  if (item?.pluginId!=='general' || item?.widgetType!=='html_widget'
    || item?.sourceFormat!==VISUAL_EXPLORER_SOURCE_FORMAT || item?.frameworkVersion!==VISUAL_EXPLORER_FRAMEWORK_VERSION) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_INVALID_MARKER','A Visual Explorer must use the exact General HTML sourceFormat and frameworkVersion markers.')
  }
  if (Object.hasOwn(item,'copyText') || Object.hasOwn(item,'copyLabel') || item.refreshSeconds!==0) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_HTML_SOURCE_REQUIRED','A Visual Explorer must omit copyText/copyLabel, use refreshSeconds=0, and keep widget.html as its sole source.')
  }
  validateVisualExplorerSkillMarkup(item?.html, loadedSkills)
  const proposal=budget?.proposal, placement=item?.placement
  if (budget?.authoritativeEmptyRevision===args.baseRevision && !proposal) {
    const width=Number(item.width), height=Number(item.height)
    if (![width,height].every(Number.isFinite) || width<=0 || height<=0 || placement?.mode!=='auto') {
      throw visualExplorerPolicyError('VISUAL_EXPLORER_EMPTY_AUTO_PLACEMENT_REQUIRED','Create directly on the authoritative empty Canvas with finite width and height and placement.mode="auto".')
    }
    return
  }
  if (!proposal || proposal.revision!==args.baseRevision) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_PLAN_REQUIRED','Call canvas_inspect with plannedWidget.sourceFormat=penecho-visual-explorer+html at the current revision before creation.')
  }
  if (Number(item.width)!==proposal.width || Number(item.height)!==proposal.height || placement?.mode!=='absolute'
    || Number(placement.x)!==proposal.placement.x || Number(placement.y)!==proposal.placement.y) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_PROPOSAL_MISMATCH','Reuse the exact Visual Explorer dimensions and absolute createPlacement returned by canvas_inspect.',{proposal})
  }
}
export function recordVisualExplorerDetailCapture(budget, objectId) {
  budget.detailCaptures.set(objectId,(budget.detailCaptures.get(objectId)||0)+1)
  return visualExplorerReviewPolicy(budget,objectId)
}
export function assertVisualExplorerHtmlPatch(args) {
  if (args.artifactId) throw visualExplorerPolicyError('VISUAL_EXPLORER_HTML_PATCH_REQUIRED','A new Visual Explorer patch cannot target a legacy embedded artifact.')
  const patch=String(args.patch||''), bareHeaders=/^--- (?!a\/)([^\n]+)\n\+\+\+ (?!b\/)([^\n]+)$/m.exec(patch)
  if (bareHeaders) {
    const path=String(bareHeaders[1]||'widget.html')
    throw widgetPatchRejectionError({
      reason:'invalid-file-header-prefix',
      path,
      submittedOldHeader:`--- ${path}`,
      submittedNewHeader:`+++ ${String(bareHeaders[2]||path)}`,
      expectedOldHeader:`--- a/${path}`,
      expectedNewHeader:`+++ b/${path}`,
    })
  }
  const touched=[...patch.matchAll(/^(?:--- a\/|\*\*\* Update File: )([^\n]+)$/gm)].map(match=>match[1])
  const changedLines=patch.split('\n').filter(line=>/^[+-]/.test(line)&&!/^--- a\//.test(line)&&!/^\+\+\+ b\//.test(line)).length
  if (Buffer.byteLength(patch,'utf8')>VISUAL_EXPLORER_MAX_PATCH_BYTES || touched.length!==1 || touched[0]!=='widget.html'
    || changedLines<1 || changedLines>VISUAL_EXPLORER_MAX_PATCH_CHANGED_LINES) {
    throw visualExplorerPolicyError('VISUAL_EXPLORER_HTML_PATCH_REQUIRED','Patch exactly one widget.html file with a bounded minimal diff; do not change widget.json, widget.source, or unrelated content.',{maxBytes:VISUAL_EXPLORER_MAX_PATCH_BYTES,maxChangedLines:VISUAL_EXPLORER_MAX_PATCH_CHANGED_LINES})
  }
}
