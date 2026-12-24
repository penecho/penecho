// The tools the agent works on a Canvas with.
import { createRequire } from 'node:module'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { canonicalCanvasCaptureImage } from '../../../packages/agent-core/image-attachments.mjs'
import { boundedText, hash } from '../../../packages/agent-core/text.mjs'
import { TOOL_TIMEOUT_MS, VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN, VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN, VISUAL_EXPLORER_FRAMEWORK_VERSION, VISUAL_EXPLORER_SOURCE_FORMAT } from './limits.mjs'
import { defineCanvasTool, jsonOutput, rpcTool } from './tool-calls.mjs'
import { beginWidgetPatchAttempt, recordWidgetPatchProtocolError, recordWidgetPatchRetryResult, widgetPatchRejectionError } from './widget-patches.mjs'
import { EDIT_OPERATION_SCHEMA, PLACEMENT_SCHEMA, PLANNED_WIDGET_SCHEMA, REGION_SCHEMA, VISUAL_EXPLAINER_PLAN_SCHEMA, canonicalizeCanvasAgentDrawing, createItemSchema } from './schemas.mjs'
import { assertCanvasCaptureDeliveryAllowed, assertCanvasCaptureRaster, canvasCaptureLimits, captureCacheKey, emitCanvasCaptureMessage, normalizeCanvasCaptureArgs, rememberCapture } from './captures.mjs'
import { assertVisualExplorerCreateContract, assertVisualExplorerHtmlPatch, freshVisualExplainerBudget, freshVisualExplorerBudget, recordVisualExplorerDetailCapture, visualExplorerMarker, visualExplorerPolicyError, visualExplorerProposal, visualExplorerReviewPolicy } from './visual-explorer.mjs'
import { assertVisualExplainerPlanBounds, visualExplainerDiagnostics, visualExplainerPolicyError, visualExplainerReviewPolicy } from './visual-explainer.mjs'
import { assertCanvasLayoutReviewed, markCanvasLayoutMutation, markCanvasLayoutOverview } from './layout.mjs'
import { assertWidgetAuthoringContract, assertWidgetPatchContract, canvasEditTouchesWidgetGeometry, widgetPatchSuccessReceipt, widgetSourcePatchError } from './widget-writing.mjs'

const require = createRequire(import.meta.url)
const { commandFromWidgetPatch } = require('../../canvas/widget-patch.js')

export function createCanvasTools(session, attachments) {
  const inspect = defineCanvasTool(session, {
    name:'canvas_inspect',
    description:'Inspect latest Canvas metadata; plannedWidget adds exact placement, scale, typography and capture guidance.',
    parameters:{
      scope:{ type:'string', enum:['canvas', 'viewport', 'selection', 'region'], default:'canvas' },
      region:REGION_SCHEMA,
      detail:{ type:'string', enum:['summary', 'metadata'], default:'summary' },
      kinds:{ type:'array', items:{ type:'string', enum:['widget', 'text', 'image'] } },
      cursor:{ type:'string' },
      limit:{ type:'integer', default:60 },
      plannedWidget:PLANNED_WIDGET_SCHEMA,
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const visualExplorerBudget=session.visualExplorerBudget || (session.visualExplorerBudget=freshVisualExplorerBudget()),
        plansVisualExplorer=args?.plannedWidget?.sourceFormat===VISUAL_EXPLORER_SOURCE_FORMAT
      if (plansVisualExplorer) {
        visualExplorerBudget.planningRequested=true
        assertCanvasLayoutReviewed(session,{beforeSpatialMutation:true})
      }
      const result=await session.rpc('canvas_inspect',args,exec.callId,exec.signal)
      if (plansVisualExplorer) visualExplorerBudget.proposal=visualExplorerProposal(args,result)
      return result
    },
  })
  const read = rpcTool(session, {
    name:'canvas_read',
    isConcurrencySafe:()=>true,
    description:'Read latest source as `nl -ba -w6 -s TAB`; omit line number and first TAB from patches. Visual Explorers use widget.html. Returns revision, sourceHash, newline, truncation and EOF.',
    parameters:{
      objectId:{ type:'string', required:true },
      artifactId:{ type:'string' },
      resource:{ type:'string', enum:['content', 'widget.json', 'widget.html', 'widget.source', 'visual.artifacts', 'artifact.widget.json', 'artifact.widget.html', 'artifact.widget.source'], default:'content' },
      startLine:{ type:'integer' },
      endLine:{ type:'integer' },
    },
  })
  const create = defineCanvasTool(session, {
    name:'canvas_create',
    description:`Atomically create Canvas items. Plain function graph: host-native type="plot", never drawing points/Widget. Professional edit-only. Widgets: Visual Explorer or enabled HTML. Note/knowledge card: type="note" with a note object (title, style, category, tags, blocks); the host renders one fixed portrait card. Drawing: non-negative integer coordinates + parallel types/items, no strokes/points; flatten line/smooth point pairs once. Visual Explorer: one complete General HTML item: sourceFormat=${VISUAL_EXPLORER_SOURCE_FORMAT}, frameworkVersion=${VISUAL_EXPLORER_FRAMEWORK_VERSION}; progressive only at items[0].deliveryMode, never top-level. Empty Canvas: readable; placement.mode="auto", align="center"; review. Load Widget contracts; inspect/capture nonempty Canvas before placement.`,
    parameters:{
      baseRevision:{ type:'integer', required:true },
      items:{ type:'array', required:true, items:createItemSchema(session) },
      summary:{ type:'string' },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const submittedItems=Array.isArray(args.items)?args.items:[],rawItems=submittedItems.map(item=>item?.type==='drawing'?{...item,drawing:canonicalizeCanvasAgentDrawing(item.drawing)}:item),createsWidget=rawItems.some(item=>item?.type==='widget'||item?.type==='note'),
        visualExplorerIndexes=rawItems.flatMap((item,index)=>visualExplorerMarker(item)?[index]:[]),
        visualExplorerBudget=session.visualExplorerBudget || (session.visualExplorerBudget=freshVisualExplorerBudget())
      const deliveryModeIndexes=rawItems.flatMap((item,index)=>item?.deliveryMode!==undefined?[index]:[])
      if (deliveryModeIndexes.length && (
        deliveryModeIndexes.length!==1 || rawItems.length!==1
        || rawItems[deliveryModeIndexes[0]]?.deliveryMode!=='progressive'
        || rawItems[deliveryModeIndexes[0]]?.pluginId!=='general'
        || rawItems[deliveryModeIndexes[0]]?.widgetType!=='html_widget'
        || rawItems[deliveryModeIndexes[0]]?.sourceFormat!==VISUAL_EXPLORER_SOURCE_FORMAT
        || rawItems[deliveryModeIndexes[0]]?.frameworkVersion!==VISUAL_EXPLORER_FRAMEWORK_VERSION
      )) {
        throw visualExplorerPolicyError('VISUAL_EXPLORER_PROGRESSIVE_DELIVERY_MODE_INVALID','deliveryMode="progressive" is valid only for one new Visual Explorer with the exact General HTML source and framework markers.',{itemCount:rawItems.length})
      }
      if (visualExplorerIndexes.length && (visualExplorerIndexes.length!==1 || rawItems.length!==1)) {
        throw visualExplorerPolicyError('VISUAL_EXPLORER_SINGLE_WIDGET_REQUIRED','Create one coordinated Visual Explorer Widget by itself; do not split it across Canvas items.')
      }
      if (visualExplorerIndexes.length && visualExplorerBudget.createCalls>=1) {
        throw visualExplorerPolicyError('VISUAL_EXPLORER_SINGLE_WIDGET_LIMIT','This user turn already created its Visual Explorer Widget. Review or patch that Widget instead of creating another one.')
      }
      if (visualExplorerIndexes.length) assertVisualExplorerCreateContract(rawItems[visualExplorerIndexes[0]],args,visualExplorerBudget,session.visualSkillsLoaded)
      assertCanvasLayoutReviewed(session,{beforeSpatialMutation:createsWidget})
      const items = []
      for (const item of rawItems) {
        if (item?.type === 'widget') assertWidgetAuthoringContract(session,item)
        if (item?.type !== 'image') { items.push(item); continue }
        const ref = session.attachmentRefs.get(String(item.attachmentId || ''))
        if (!ref) throw new Error('Image attachment is not owned by this PenEcho Agent session. Use an attachmentId from host references.')
        const stored = await attachments.readImage(ref, exec.signal)
        items.push({
          ...item,
          _imageDataUrl:`data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`,
          _imageName:stored.ref.name || 'PenEcho Agent image',
        })
      }
      const result=await session.rpc('canvas_create', { ...args, items }, exec.callId, exec.signal)
      const visualExplorerObjectId=visualExplorerIndexes.length?String(result?.receipts?.[visualExplorerIndexes[0]]?.objectId||''):''
      if (visualExplorerObjectId) {
        visualExplorerBudget.createCalls++
        visualExplorerBudget.objectIds.add(visualExplorerObjectId)
        visualExplorerBudget.deliveryModes.set(visualExplorerObjectId,rawItems[visualExplorerIndexes[0]]?.deliveryMode==='progressive'?'progressive':'oneShot')
        visualExplorerBudget.proposal=null
      }
      return createsWidget?{
        ...result,
        layoutReview:markCanvasLayoutMutation(session,result),
        ...(visualExplorerObjectId?{reviewPolicy:visualExplorerReviewPolicy(visualExplorerBudget,visualExplorerObjectId)}:{}),
      }:result
    },
  })
  const createVisualExplainer = defineTool({
    name:'canvas_create_visual_explainer',
    description:'Legacy compatibility only: create a Widget from an existing VisualExplainerPlan when the user explicitly asks to preserve or migrate that legacy format. Never use this tool for newly authored Visual Explorer content; create one General HTML/SVG Widget through canvas_create instead.',
    parameters:{
      baseRevision:{ type:'integer', required:true },
      plan:{ ...VISUAL_EXPLAINER_PLAN_SCHEMA, required:true },
      title:{ type:'string' },
      width:{ type:'number' }, height:{ type:'number' }, placement:PLACEMENT_SCHEMA,
      summary:{ type:'string' },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertCanvasLayoutReviewed(session,{beforeSpatialMutation:true})
      const budget = session.visualExplainerBudget || (session.visualExplainerBudget = freshVisualExplainerBudget())
      if (budget.createCalls >= 1) throw visualExplainerPolicyError('VISUAL_EXPLAINER_SINGLE_WIDGET_LIMIT','This user turn already created its one Visual Explainer Widget. Stop or update that Widget once instead.')
      assertVisualExplainerPlanBounds(args.plan)
      const planHash = hash(JSON.stringify(args.plan))
      if (budget.planHashes.has(planHash)) throw visualExplainerPolicyError('VISUAL_EXPLAINER_REPEATED_PLAN','This exact VisualExplainerPlan was already rendered. Stop instead of spending tokens on a duplicate attempt.')
      const result = await session.rpc('canvas_visual_explainer_create', args, exec.callId, exec.signal),
        objectId = String(result?.visualExplainer?.objectId || ''), diagnostics = visualExplainerDiagnostics(result)
      budget.createCalls++
      budget.planHashes.add(planHash)
      if (objectId) {
        budget.visualObjectIds.add(objectId)
        if (diagnostics) {
          budget.scores.set(objectId, diagnostics.score)
          budget.issueSignatures.set(objectId, diagnostics.issueSignature)
        }
      }
      return { ...result, layoutReview:markCanvasLayoutMutation(session,result), reviewPolicy:visualExplainerReviewPolicy({ diagnostics }) }
    },
  })
  const updateVisualExplainer = defineTool({
    name:'canvas_update_visual_explainer',
    description:'Legacy compatibility only: replace an existing VisualExplainerPlan in place. Never use this tool for a new source-authored General HTML Visual Explorer.',
    parameters:{
      objectId:{ type:'string', required:true }, baseRevision:{ type:'integer', required:true },
      plan:{ ...VISUAL_EXPLAINER_PLAN_SCHEMA, required:true }, title:{ type:'string' },
      reason:{ type:'string', required:true, enum:['user-requested-change','diagnostic-semantic-repair'] },
      addressedIssueCodes:{ type:'array', items:{ type:'string' } },
      summary:{ type:'string' },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      assertCanvasLayoutReviewed(session)
      const budget = session.visualExplainerBudget || (session.visualExplainerBudget = freshVisualExplainerBudget())
      if (budget.updateCalls >= VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN) throw visualExplainerPolicyError('VISUAL_EXPLAINER_REVIEW_STOPPED','The one model replan allowed for this user turn has already been used. Stop automatic refinement.',{maxModelReplans:VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN})
      if (budget.createCalls && args.reason !== 'diagnostic-semantic-repair') throw visualExplainerPolicyError('VISUAL_EXPLAINER_INVALID_REPAIR_REASON','An automatic same-turn update must be justified by semantic diagnostics.')
      assertVisualExplainerPlanBounds(args.plan)
      if (args.addressedIssueCodes !== undefined && (!Array.isArray(args.addressedIssueCodes) || args.addressedIssueCodes.length > 12 || args.addressedIssueCodes.some(code => typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(code)))) throw visualExplainerPolicyError('INVALID_VISUAL_PLAN','addressedIssueCodes must contain at most 12 diagnostic codes.')
      const planHash = hash(JSON.stringify(args.plan))
      if (budget.planHashes.has(planHash)) throw visualExplainerPolicyError('VISUAL_EXPLAINER_REPEATED_PLAN','This exact VisualExplainerPlan was already rendered. Stop instead of repeating it.')
      const { reason:_reason, addressedIssueCodes:_addressedIssueCodes, ...rpcArgs } = args,
        result = await session.rpc('canvas_visual_explainer_update', rpcArgs, exec.callId, exec.signal),
        objectId = String(result?.visualExplainer?.objectId || args.objectId),
        previousDiagnostics = result?.visualExplainer?.previousDiagnostics || null,
        diagnostics = visualExplainerDiagnostics(result)
      budget.updateCalls++
      budget.planHashes.add(planHash)
      budget.visualObjectIds.add(objectId)
      if (diagnostics) {
        budget.scores.set(objectId, diagnostics.score)
        budget.issueSignatures.set(objectId, diagnostics.issueSignature)
      }
      return { ...result, reviewPolicy:visualExplainerReviewPolicy({ usedReplans:budget.updateCalls, diagnostics, previousDiagnostics }) }
    },
  })
  const edit = defineCanvasTool(session, {
    name:'canvas_edit',
    description:'Move, resize, arrange, delete, or edit supported objects atomically. Review Canvas before and after Widget geometry changes; Widget resize is one-axis. Use canvas_patch_widget for content.',
    parameters:{ baseRevision:{ type:'integer', required:true }, operations:{ type:'array', required:true, items:EDIT_OPERATION_SCHEMA }, summary:{ type:'string' } },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const createdVisualExplorerIds=session.visualExplorerBudget?.objectIds || new Set(), protectedDeletes=(Array.isArray(args.operations)?args.operations:[])
        .filter(operation=>operation?.type==='delete_object'&&createdVisualExplorerIds.has(String(operation.objectId||'')))
        .map(operation=>String(operation.objectId||''))
      if (protectedDeletes.length) {
        throw visualExplorerPolicyError(
          'VISUAL_EXPLORER_SAME_TURN_DELETE_REJECTED',
          'A Visual Explorer created in this user turn cannot be deleted or recreated. Keep it and patch widget.html; if no bounded patch can produce a valid result, stop with the best valid version.',
          { objectIds:[...new Set(protectedDeletes)], requiredTool:'canvas_patch_widget' },
        )
      }
      const touchesWidgetGeometry=canvasEditTouchesWidgetGeometry(session,args.operations)
      assertCanvasLayoutReviewed(session,{beforeSpatialMutation:touchesWidgetGeometry})
      const result=await session.rpc('canvas_edit',args,exec.callId,exec.signal)
      return touchesWidgetGeometry?{...result,layoutReview:markCanvasLayoutMutation(session,result)}:result
    },
  })
  const setView = rpcTool(session, {
    name:'canvas_set_view',
    description:'Move the viewport to the Canvas, an object, or a region without changing content.',
    parameters:{
      target:{ type:'string', required:true, enum:['canvas', 'object', 'region'] },
      objectId:{ type:'string' },
      region:REGION_SCHEMA,
      padding:{ type:'number' },
    },
  })
  const capture = defineCanvasTool(session, {
    name:'canvas_capture',
    description:'Capture latest evidence privately. canvas requires basic; detail is for one Widget/region. deliverToUser only for requested screenshots with coordinates=none. Mapping is authoritative.',
    parameters:{
      target:{ type:'string', required:true, enum:['viewport', 'canvas', 'object', 'region'] },
      objectId:{ type:'string' },
      region:REGION_SCHEMA,
      quality:{ type:'string', enum:['basic', 'detail'], default:'basic' },
      coordinates:{ type:'string', enum:['grid', 'metadata', 'none'], default:'grid' },
      deliverToUser:{ type:'boolean', default:false },
    },
    output:{
      schema:{ type:'json' },
      render(_args, value) {
        const { attachment:_attachment, ...metadata } = value
        return [
          { type:'text', text:boundedText(JSON.stringify(metadata)) },
          ...(value.reusedActiveImage ? [] : [{ type:'image', attachment:value.attachment }]),
        ]
      },
    },
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const normalized=normalizeCanvasCaptureArgs(args),captureArgs=normalized.args,qualityNotice=normalized.notice
      assertCanvasCaptureDeliveryAllowed(session, captureArgs)
      const canvasOverview=captureArgs.target==='canvas'&&captureArgs.quality!=='detail', visualExplorerBudget=session.visualExplorerBudget
      if (canvasOverview && visualExplorerBudget?.planningRequested && captureArgs.coordinates!=='none') {
        throw visualExplorerPolicyError('VISUAL_EXPLORER_CLEAN_CAPTURE_REQUIRED','Capture the complete Canvas with coordinates="none" during Visual Explorer planning and review.')
      }
      if (session.canvasLayoutReviewRequired===true && !canvasOverview) assertCanvasLayoutReviewed(session)
      const visualBudget=session.visualExplainerBudget
      if (captureArgs.quality === 'detail' && captureArgs.target === 'object' && visualBudget?.visualObjectIds.has(String(captureArgs.objectId || ''))) {
        const objectId=String(captureArgs.objectId), used=visualBudget.detailCaptures.get(objectId) || 0
        if (used >= VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN) throw visualExplainerPolicyError('VISUAL_EXPLAINER_CAPTURE_STOPPED','The bounded Visual Explainer review already used its detail-capture budget. Stop automatic refinement.',{objectId,maxDetailCaptures:VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN})
        visualBudget.detailCaptures.set(objectId,used+1)
      }
      const visualExplorerObjectId=captureArgs.quality==='detail'&&captureArgs.target==='object'&&visualExplorerBudget?.objectIds.has(String(captureArgs.objectId||''))?String(captureArgs.objectId):''
      if (visualExplorerObjectId) {
        if (captureArgs.coordinates!=='none') throw visualExplorerPolicyError('VISUAL_EXPLORER_CLEAN_CAPTURE_REQUIRED','Capture a Visual Explorer detail with coordinates="none" so the grid does not contaminate visual review.',{objectId:visualExplorerObjectId})
      }
      const cacheKey = captureCacheKey(session, captureArgs), cached = session.captureCache.get(cacheKey)
      if (cached) {
        rememberCapture(session, cacheKey, cached)
        const reusedActiveImage = session.activeCaptureAttachmentId === String(cached.attachment.attachmentId)
        if (!reusedActiveImage) session.activeCaptureAttachmentId = String(cached.attachment.attachmentId)
        const stored = await attachments.readImage(cached.attachment, exec.signal)
        emitCanvasCaptureMessage(session, captureArgs, cached.attachment, stored.data, exec.callId)
        if (session.traceAsset) {
          await session.traceAsset({
            source:'capture', callId:String(exec.callId), attachmentId:String(cached.attachment.attachmentId), data:stored.data,
            mediaType:cached.attachment.mediaType, width:cached.attachment.width, height:cached.attachment.height,
            cacheHit:true, reusedActiveImage, capture:{ ...captureArgs, ...cached, attachment:undefined },
          })
        }
        const value={
          ...cached,
          cacheHit:true,
          reusedActiveImage,
          ...(qualityNotice?{notice:qualityNotice}:{}),
          ...(visualExplorerObjectId?{reviewPolicy:recordVisualExplorerDetailCapture(visualExplorerBudget,visualExplorerObjectId)}:{}),
        }
        if(canvasOverview)markCanvasLayoutOverview(session,value)
        return value
      }
      const result = await session.rpc('canvas_capture', captureArgs, exec.callId, exec.signal)
      const limits=canvasCaptureLimits(captureArgs), reported=assertCanvasCaptureRaster(result,limits,'reported')
      if (result?.quality !== limits.quality) throw new Error('Canvas capture returned a mismatched quality policy.')
      const match = /^data:(image\/(?:png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(result?.dataUrl || ''))
      if (!match) throw new Error('Canvas capture returned an invalid image.')
      const data = Buffer.from(match[2], 'base64')
      if (!data.length || data.length > limits.maxBytes) throw new Error(`Canvas capture exceeds the ${limits.quality} encoded-byte limit.`)
      const canonicalData=canonicalCanvasCaptureImage(data,match[1])
      const extension = match[1].slice('image/'.length)
      const attachment = await attachments.saveImage({ data:new Uint8Array(canonicalData), mediaType:match[1], name:`penecho-canvas-${limits.quality}.${extension}` })
      const stored=assertCanvasCaptureRaster(attachment,limits,'decoded')
      if (attachment.mediaType !== match[1]) throw new Error('Canvas capture attachment changed the negotiated WebP or PNG format.')
      if (stored.width !== reported.width || stored.height !== reported.height || attachment.bytes > limits.maxBytes) {
        throw new Error('Canvas capture metadata does not match the bounded decoded image.')
      }
      const { dataUrl:_dataUrl, ...metadata } = result
      const cachedValue = {
        ...metadata,
        encodedBytes:data.length,
        attachment,
        cacheHit:false,
        reusedActiveImage:false,
      }
      rememberCapture(session, cacheKey, cachedValue)
      let value=qualityNotice?{...cachedValue,notice:qualityNotice}:cachedValue
      session.activeCaptureAttachmentId = String(attachment.attachmentId)
      if (session.traceAsset) {
        const stored=await attachments.readImage(attachment)
        await session.traceAsset({
          source:'capture', callId:String(exec.callId), attachmentId:String(attachment.attachmentId), data:stored.data,
          mediaType:attachment.mediaType, width:attachment.width, height:attachment.height,
          cacheHit:false, reusedActiveImage:false, capture:{ ...captureArgs, ...metadata },
        })
      }
      if (visualExplorerObjectId) value={...value,reviewPolicy:recordVisualExplorerDetailCapture(visualExplorerBudget,visualExplorerObjectId)}
      if(canvasOverview)markCanvasLayoutOverview(session,value)
      emitCanvasCaptureMessage(session, captureArgs, attachment, canonicalData, exec.callId)
      return value
    },
  })
  const patchWidget = defineCanvasTool(session, {
    name:'canvas_patch_widget',
    description:'Patch Widget source atomically and preserve geometry. Headers: `--- a/<virtual-path>` then `+++ b/<virtual-path>`; HTML: `--- a/widget.html` then `+++ b/widget.html`, never bare paths. First hash: canvas_read sourceHash; next: receipt.newSourceHash with afterWindows. Legacy clients use baseRevision; artifacts and legacy plans require it.',
    parameters:{
      objectId:{ type:'string', required:true }, artifactId:{ type:'string' }, baseRevision:{ type:'integer' }, sourceHash:{ type:'string' },
      patch:{ type:'string', required:true },
    },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const hasBaseRevision=Number.isSafeInteger(args?.baseRevision), hasSourceHash=Object.hasOwn(args||{},'sourceHash'),
        submittedSourceHash=hasSourceHash&&typeof args.sourceHash==='string'?args.sourceHash:''
      if (hasSourceHash&&(!submittedSourceHash||submittedSourceHash.length>256)) {
        throw widgetSourcePatchError('INVALID_SOURCE_HASH','sourceHash must be the nonempty bounded fingerprint returned by canvas_read.')
      }
      if (!hasBaseRevision&&!submittedSourceHash) throw widgetSourcePatchError('WIDGET_PATCH_PRECONDITION_REQUIRED','canvas_patch_widget requires sourceHash from canvas_read or a legacy baseRevision.')
      if (args.artifactId&&submittedSourceHash) {
        throw widgetSourcePatchError('SOURCE_HASH_UNAVAILABLE_FOR_ARTIFACT','Embedded artifact patches still use the legacy baseRevision contract. Re-read the artifact resource and retry with baseRevision only.')
      }
      const visualExplorerBudget=session.visualExplorerBudget,
        visualExplorerObjectId=visualExplorerBudget?.objectIds.has(String(args.objectId||''))?String(args.objectId):''
      const patchAttempt=beginWidgetPatchAttempt(session,args)
      if (visualExplorerObjectId) {
        try { assertVisualExplorerHtmlPatch(args) }
        catch (error) {
          if (String(error?.code||'').startsWith('WIDGET_PATCH_')) recordWidgetPatchProtocolError(session,patchAttempt,error)
          throw error
        }
      }
      const current = await session.rpc('canvas_internal_widget', { objectId:args.objectId, ...(args.artifactId ? { artifactId:args.artifactId } : {}) }, `${exec.callId}:read`, exec.signal)
      assertWidgetPatchContract(session,current)
      const visualContainer=current?.containerSourceFormat === 'penecho-visual-explainer-plan+json'
      if (visualContainer&&submittedSourceHash) {
        throw widgetSourcePatchError('SOURCE_HASH_UNAVAILABLE_FOR_LEGACY_PLAN','Legacy VisualExplainer plan patches still require baseRevision; sourceHash mode applies only to a directly editable Widget source package.')
      }
      if ((args.artifactId||visualContainer)&&!hasBaseRevision) {
        throw widgetSourcePatchError('WIDGET_PATCH_BASE_REVISION_REQUIRED','This legacy Widget resource requires baseRevision. Re-read it and retry with the returned Canvas revision.')
      }
      if (submittedSourceHash) {
        const currentSourceHash=String(current?.sourceHash||'')
        if (!currentSourceHash) {
          throw widgetSourcePatchError('SOURCE_HASH_UNSUPPORTED','The connected Canvas does not expose sourceHash for this Widget. Retry through the legacy baseRevision path.')
        }
        if (submittedSourceHash!==currentSourceHash) {
          throw widgetSourcePatchError('SOURCE_CONFLICT','Widget source changed after it was read. Re-read only the affected source range before retrying.',{expected:submittedSourceHash,current:currentSourceHash})
        }
      }
      if (args.artifactId && !visualContainer) throw visualExplainerPolicyError('VISUAL_ARTIFACT_NOT_FOUND','artifactId may be used only for an embedded General HTML artifact inside a hybrid Visual Explainer.')
      if (visualContainer && !args.artifactId) {
        const touched=[...String(args.patch||'').matchAll(/^(?:--- a\/|\*\*\* Update File: )([^\n]+)$/gm)].map(match=>match[1])
        if (!touched.length || touched.some(path=>path!=='widget.source')) throw visualExplainerPolicyError('VISUAL_EXPLAINER_SOURCE_PATCH_REQUIRED','Patch only widget.source when changing the Visual Explainer parent plan. Use artifactId to patch embedded HTML.')
      }
      const patchDiagnostics={includeLocationDetails:true,includeAppliedRanges:true}
      const command = commandFromWidgetPatch({ tool:'widget_patch', patch:args.patch }, current?.widgetEdit, patchDiagnostics)
      if (!command) {
        const error=widgetPatchRejectionError(patchDiagnostics)
        recordWidgetPatchProtocolError(session,patchAttempt,error)
        throw error
      }
      patchAttempt.state.lastError=null
      if (visualContainer) {
        let plan
        if (!args.artifactId) {
          try { plan=JSON.parse(String(command.copyText||'')) } catch { throw visualExplainerPolicyError('INVALID_VISUAL_PLAN','Patched widget.source must remain valid VisualExplainerPlan JSON.') }
          assertVisualExplainerPlanBounds(plan)
        }
        try {
          const result=await session.rpc('canvas_internal_patch_visual_explainer', {
            objectId:args.objectId, ...(args.artifactId ? { artifactId:args.artifactId, command } : { plan }),
            baseRevision:args.baseRevision, expectedHash:current.hash, changeId:String(exec.callId), summary:args.artifactId?`Patch embedded artifact ${args.artifactId}`:'Patch Visual Explainer plan',
          }, exec.callId, exec.signal)
          recordWidgetPatchRetryResult(session,patchAttempt,'applied')
          return widgetPatchSuccessReceipt(result,patchDiagnostics)
        } catch (error) {
          recordWidgetPatchRetryResult(session,patchAttempt,'browser-rejected',error)
          throw error
        }
      }
      let result
      try {
        result=await session.rpc('canvas_internal_replace_widget', submittedSourceHash?{
          objectId:args.objectId,
          expectedSourceHash:String(current.sourceHash),
          changeId:String(exec.callId),
          command,
        }:{
          objectId:args.objectId,
          baseRevision:args.baseRevision,
          expectedHash:current.hash,
          changeId:String(exec.callId),
          command,
        }, exec.callId, exec.signal)
        recordWidgetPatchRetryResult(session,patchAttempt,'applied')
      } catch (error) {
        recordWidgetPatchRetryResult(session,patchAttempt,'browser-rejected',error)
        throw error
      }
      if (visualExplorerObjectId) visualExplorerBudget.patches.set(visualExplorerObjectId,(visualExplorerBudget.patches.get(visualExplorerObjectId)||0)+1)
      const receipt=widgetPatchSuccessReceipt(result,patchDiagnostics)
      return visualExplorerObjectId?{...receipt,reviewPolicy:visualExplorerReviewPolicy(visualExplorerBudget,visualExplorerObjectId)}:receipt
    },
  })
  const revert = defineCanvasTool(session, {
    name:'canvas_revert',
    description:'Undo only the latest Agent change if no other edit intervened; never arbitrary history.',
    parameters:{ changeId:{ type:'string', required:true } },
    output:jsonOutput(),
    timeoutMs:TOOL_TIMEOUT_MS,
    async execute(args, exec) {
      const result=await session.rpc('canvas_revert',args,exec.callId,exec.signal)
      return { ...result, layoutReview:markCanvasLayoutMutation(session,result) }
    },
  })
  // Keep the legacy VisualExplainerPlan tool implementations above for saved-content
  // compatibility, but do not expose new create/update entry points to PenEcho Agent.
  return [inspect, read, capture, create, edit, patchWidget, setView, revert]
}
