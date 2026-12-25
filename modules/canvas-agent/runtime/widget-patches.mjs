// A Widget's source changed by a patch, and what is said when it does not fit.


function widgetPatchCharacterDescription(character) {
  if (character === undefined) return 'end-of-line'
  const codePoint=character.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')
  return `${JSON.stringify(character)} (U+${codePoint})`
}
function widgetPatchLineMismatchHint(submittedLine, currentLine) {
  const submitted=Array.from(String(submittedLine??'')), current=Array.from(String(currentLine??'')), shared=Math.min(submitted.length,current.length)
  let index=0
  while(index<shared&&submitted[index]===current[index])index++
  if(index===submitted.length&&index===current.length)return ''
  const currentEnd=current.length ? widgetPatchCharacterDescription(current.at(-1)) : 'an empty line'
  return ` First difference at character ${index+1}: submitted has ${widgetPatchCharacterDescription(submitted[index])}; current source has ${widgetPatchCharacterDescription(current[index])}. The current physical line has ${current.length} characters and ends with ${currentEnd}.`
}
export function widgetPatchRejectionError(diagnostics = {}) {
  const path=String(diagnostics.path||'widget resource'), hunk=Number(diagnostics.hunk), oldStart=Number(diagnostics.oldStart), sourceLine=Number(diagnostics.sourceLine),
    location=Number.isSafeInteger(sourceLine)&&sourceLine>0 ? ` at current line ${sourceLine}` : Number.isSafeInteger(oldStart)&&oldStart>0 ? ` near submitted line ${oldStart}` : '',
    label=Number.isSafeInteger(hunk)&&hunk>0 ? `Hunk ${hunk} for ${path}` : `Widget patch for ${path}`
  let code='WIDGET_PATCH_REJECTED', message='Widget patch was rejected. Re-read the exact resource range and submit an exact unified diff.'
  if (diagnostics.reason==='invalid-file-header-prefix' || diagnostics.reason==='missing-file-header' || diagnostics.reason==='file-header-mismatch') {
    code='WIDGET_PATCH_FILE_HEADER'
    const path=String(diagnostics.path||diagnostics.allowedPaths?.[0]||'widget.html'), expectedOld=String(diagnostics.expectedOldHeader||`--- a/${path}`), expectedNew=String(diagnostics.expectedNewHeader||`+++ b/${path}`)
    message=`Widget patch file headers are invalid. Use exactly ${JSON.stringify(expectedOld)} followed by ${JSON.stringify(expectedNew)}. The a/ and b/ prefixes are mandatory; do not use bare ${JSON.stringify(path)} headers.`
  } else if (diagnostics.reason==='unlisted-file' || diagnostics.reason==='invalid-file-path') {
    code='WIDGET_PATCH_FILE_PATH'
    const allowed=Array.isArray(diagnostics.allowedPaths)?diagnostics.allowedPaths.map(String).join(', '):'the paths returned by canvas_read'
    message=`Widget patch targets an unavailable virtual file. Patch only these exact paths: ${allowed}. Use --- a/<path> and +++ b/<path> with the same allowed path.`
  } else if (diagnostics.reason==='patch-too-large') {
    code='WIDGET_PATCH_TOO_LARGE'
    message=`Widget patch is ${Number(diagnostics.patchBytes)||0} bytes, above the ${Number(diagnostics.maxPatchBytes)||0}-byte limit. Re-read the exact resource range and submit a smaller focused diff.`
  } else if (['too-many-file-sections','too-many-files','too-many-hunks','too-many-patch-lines'].includes(diagnostics.reason)) {
    code='WIDGET_PATCH_LIMIT_EXCEEDED'
    const submitted=Number(diagnostics.fileSectionCount??diagnostics.fileCount??diagnostics.hunkCount??diagnostics.lineCount)||0,
      maximum=Number(diagnostics.maxFileSections??diagnostics.maxFiles??diagnostics.maxHunks??diagnostics.maxLines)||0,
      unit=diagnostics.reason==='too-many-patch-lines'?'changed/context lines':diagnostics.reason==='too-many-hunks'?'hunks':'file sections'
    message=`Widget patch contains ${submitted} ${unit}, above the ${maximum} limit. Split the work into smaller exact patches and re-read each touched range before its patch.`
  } else if (['invalid-hunk-header','invalid-hunk-body-line','empty-hunk','missing-hunks','missing-file-sections','invalid-patch-envelope','malformed-unified-diff'].includes(diagnostics.reason)) {
    code='WIDGET_PATCH_MALFORMED_DIFF'
    const submitted=diagnostics.submittedHeader?` Submitted hunk header: ${JSON.stringify(String(diagnostics.submittedHeader))}.`:''
    message=`Widget patch is not a valid unified diff.${submitted} Use one canonical --- a/<path> / +++ b/<path> file section and complete @@ -oldStart,oldCount +newStart,newCount @@ hunks whose body lines begin with space, - or +.`
  } else if (diagnostics.reason==='unsupported-file-operation') {
    code='WIDGET_PATCH_UNSUPPORTED_OPERATION'
    message='Widget patches may update existing virtual files only. Do not create, delete, rename, copy, move, or submit binary files.'
  } else if (diagnostics.reason==='patch-has-no-changes' || diagnostics.reason==='empty-patch') {
    code='WIDGET_PATCH_EMPTY'
    message='Widget patch contains no effective change. Include at least one exact removed line beginning with - and one added line beginning with +.'
  } else if (String(diagnostics.reason||'').startsWith('unsupported-manifest-field')) {
    code='WIDGET_PATCH_MANIFEST_FIELD'
    const field=String(diagnostics.reason).split(':',2)[1]||'submitted field'
    message=`Widget patch cannot change the protected widget.json field ${JSON.stringify(field)}. Re-read widget.json and edit only fields exposed by the current virtual manifest.`
  } else if (diagnostics.reason==='patch-apply-failed' || diagnostics.reason==='invalid-widget-result') {
    code='WIDGET_PATCH_INVALID_RESULT'
    message=`Widget patch could not produce a valid updated ${String(diagnostics.path||'Widget bundle')}. Re-read the exact virtual files, preserve required manifest fields and source syntax, then submit a smaller exact diff.`
  } else if (diagnostics.reason==='patch-not-string' || diagnostics.reason==='invalid-patch-command') {
    code='WIDGET_PATCH_INVALID_ARGUMENT'
    message='Widget patch must be one unified-diff string in the patch argument. Do not wrap it in another command object or send non-text content.'
  } else if (diagnostics.reason==='context-mismatch') {
    code='WIDGET_PATCH_CONTEXT_MISMATCH'
    const submittedLine=String(diagnostics.submittedLine??''), currentLine=String(diagnostics.currentLine??''), submitted=JSON.stringify(submittedLine), current=JSON.stringify(currentLine)
    message=`${label} does not match the current source${location}. Expected ${submitted} but found ${current}.${widgetPatchLineMismatchHint(submittedLine,currentLine)} Re-read that exact range, remove the six-column line number and first TAB from each canvas_read line, and copy every physical source line in full; do not shorten long HTML or CSS lines.`
  } else if (diagnostics.reason==='ambiguous-context') {
    code='WIDGET_PATCH_AMBIGUOUS_CONTEXT'
    message=`${label} matches multiple source locations. Re-read the target range and include enough complete unchanged lines to identify one location.`
  } else if (diagnostics.reason==='out-of-order-hunk') {
    code='WIDGET_PATCH_HUNK_ORDER'
    message=`${label} is out of source order. Submit hunks in ascending widget resource line order.`
  } else if (diagnostics.reason==='overlapping-hunk-context') {
    code='WIDGET_PATCH_OVERLAPPING_CONTEXT'
    message='Widget patch hunks contain inconsistent overlapping context. Re-read the affected range and submit non-overlapping hunks or repeat only exact unchanged overlap.'
  } else if (diagnostics.reason==='unanchored-insertion') {
    code='WIDGET_PATCH_UNANCHORED_INSERTION'
    message='Widget patch contains a context-free insertion away from a file edge. Include complete unchanged source lines around the insertion.'
  }
  const error=new Error(message)
  error.code=code
  const { includeLocationDetails:_includeLocationDetails, includeAppliedRanges:_includeAppliedRanges, ...details }=diagnostics
  error.details=details
  return error
}
function widgetPatchProtocolSummary(args, attempt, retryOf = null) {
  const patch=String(args?.patch||''), lines=patch.replace(/\r\n/g,'\n').split('\n'), headers=lines.filter(line=>/^(?:--- |\+\+\+ |\*\*\* Update File: )/.test(line)).slice(0,8), hunks=lines.filter(line=>/^@@(?: |$)/.test(line)).slice(0,32)
  return {
    objectId:String(args?.objectId||''),
    artifactId:args?.artifactId?String(args.artifactId):null,
    baseRevision:Number.isSafeInteger(args?.baseRevision)?args.baseRevision:null,
    attempt,
    retryOf,
    patchBytes:Buffer.byteLength(patch,'utf8'),
    headers,
    hunks,
  }
}
export function beginWidgetPatchAttempt(session, args) {
  const target=`${String(args?.objectId||'')}\u0000${String(args?.artifactId||'')}`, previous=session.widgetPatchAttempts.get(target)||null
  const attempt=(previous?.attempt||0)+1, retryOf=previous?.lastError?previous.attempt:null, state={attempt,lastError:previous?.lastError||null}
  session.widgetPatchAttempts.set(target,state)
  const summary=widgetPatchProtocolSummary(args,attempt,retryOf)
  if (retryOf!==null) session.tracePatchProtocol?.({kind:'widget-patch-retry',...summary,previousError:previous.lastError})
  return {state,summary,retryOf}
}
export function recordWidgetPatchProtocolError(session, patchAttempt, error) {
  const diagnostic={
    code:String(error?.code||'WIDGET_PATCH_REJECTED'),
    message:String(error?.message||'Widget patch was rejected.'),
    details:error?.details&&typeof error.details==='object'?error.details:null,
  }
  patchAttempt.state.lastError=diagnostic
  session.tracePatchProtocol?.({kind:'widget-patch-protocol-error',...patchAttempt.summary,error:diagnostic})
}
export function recordWidgetPatchRetryResult(session, patchAttempt, outcome, error = null) {
  patchAttempt.state.lastError=null
  if (patchAttempt.retryOf===null) return
  session.tracePatchProtocol?.({
    kind:'widget-patch-retry-result',
    ...patchAttempt.summary,
    outcome,
    ...(error?{error:{code:String(error?.code||'CANVAS_PATCH_FAILED'),message:String(error?.message||error)}}:{}),
  })
}
