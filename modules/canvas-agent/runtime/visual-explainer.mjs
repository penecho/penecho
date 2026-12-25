// What a visual explainer must hold.
import { VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN, VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN } from './limits.mjs'

export function visualExplainerPolicyError(code, message, details = null) {
  const error = new Error(message)
  error.code = code
  error.details = details
  return error
}
export function visualExplainerDiagnostics(value) {
  const diagnostics = value?.visualExplainer?.diagnostics
  return diagnostics && typeof diagnostics === 'object' && Number.isInteger(diagnostics.score) ? diagnostics : null
}
export function assertVisualExplainerPlanBounds(plan) {
  const invalid = message => { throw visualExplainerPolicyError('INVALID_VISUAL_PLAN', message) },
    requireText = (value, name, max) => {
      if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(`${name} must contain 1 to ${max} characters.`)
    },
    optionalText = (value, name, max) => {
      if (value !== undefined && (typeof value !== 'string' || value.length > max)) invalid(`${name} must contain at most ${max} characters.`)
    },
    stringList = (value, name, maxItems, maxLength) => {
      if (value === undefined) return
      if (!Array.isArray(value) || value.length > maxItems) invalid(`${name} may contain at most ${maxItems} entries.`)
      value.forEach((item,index) => requireText(item, `${name}[${index}]`, maxLength))
    }
  const serializedBytes = plan && typeof plan === 'object' && !Array.isArray(plan) ? Buffer.byteLength(JSON.stringify(plan),'utf8') : Infinity
  if (!Number.isFinite(serializedBytes) || serializedBytes > 240_000) invalid('VisualExplainerPlan is missing or exceeds the 240 KB limit.')
  requireText(plan.title,'plan.title',180)
  optionalText(plan.subtitle,'plan.subtitle',500)
  stringList(plan.takeaways,'plan.takeaways',6,240)
  stringList(plan.annotations,'plan.annotations',8,280)
  if (plan.theme?.accent !== undefined && !/^#[0-9a-f]{6}$/i.test(plan.theme.accent)) invalid('plan.theme.accent must be a six-digit hex color.')
  if (!Array.isArray(plan.regions) || !plan.regions.length || plan.regions.length > 8) invalid('plan.regions must contain 1 to 8 regions.')
  const regionIds=new Set(),artifactIds=new Set(),regionPorts=new Map()
  let totalItems=0,totalArtifactHtml=0
  for (let regionIndex=0;regionIndex<plan.regions.length;regionIndex++) {
    const region=plan.regions[regionIndex]
    requireText(region.id,`plan.regions[${regionIndex}].id`,64);requireText(region.title,`plan.regions[${regionIndex}].title`,160);optionalText(region.summary,'region.summary',600)
    if (regionIds.has(region.id)) invalid(`Duplicate region id: ${region.id}.`);regionIds.add(region.id)
    const layout=region.layout||{},values=['columnStart','columnSpan','rowStart','rowSpan'].map(key=>Number(layout[key]))
    if (!values.every(Number.isInteger) || values[0]<1 || values[0]>12 || values[1]<1 || values[1]>12 || values[0]+values[1]>13 || values[2]<1 || values[2]>12 || values[3]<1 || values[3]>6) invalid(`Region ${region.id} has invalid 12-column layout bounds.`)
    const ports=new Set()
    if (region.ports !== undefined && (!Array.isArray(region.ports) || region.ports.length>12)) invalid(`Region ${region.id} may contain at most 12 ports.`)
    for (const port of region.ports||[]) { requireText(port.id,'port.id',64);if(ports.has(port.id))invalid(`Region ${region.id} has duplicate port ${port.id}.`);ports.add(port.id) }
    regionPorts.set(region.id,ports)
    if (region.renderer === 'embedded-html') { requireText(region.artifactId,`region ${region.id} artifactId`,64);continue }
    if (!Array.isArray(region.items) || !region.items.length || region.items.length>16) invalid(`Semantic region ${region.id} must contain 1 to 16 items.`)
    totalItems += region.items.length
  }
  if (totalItems>64) invalid('VisualExplainerPlan may contain at most 64 total semantic items.')
  if (plan.artifacts !== undefined && (!Array.isArray(plan.artifacts) || plan.artifacts.length>8)) invalid('plan.artifacts may contain at most 8 entries.')
  for (let index=0;index<(plan.artifacts||[]).length;index++) { const artifact=plan.artifacts[index];requireText(artifact.id,`artifact[${index}].id`,64);requireText(artifact.title,`artifact[${index}].title`,120);requireText(artifact.html,`artifact[${index}].html`,48_000);if(artifactIds.has(artifact.id))invalid(`Duplicate artifact id: ${artifact.id}.`);artifactIds.add(artifact.id);totalArtifactHtml+=artifact.html.length }
  if (totalArtifactHtml>160_000) invalid('Embedded artifact HTML may contain at most 160000 total characters.')
  for (const region of plan.regions) if (region.renderer==='embedded-html'&&!artifactIds.has(region.artifactId)) invalid(`Region ${region.id} references unknown artifact ${region.artifactId}.`)
  if (plan.relations !== undefined && (!Array.isArray(plan.relations) || plan.relations.length>24)) invalid('plan.relations may contain at most 24 entries.')
  for (const relation of plan.relations||[]) for (const endpoint of [relation.from,relation.to]) if (!regionIds.has(endpoint?.regionId) || !regionPorts.get(endpoint.regionId)?.has(endpoint.port)) invalid(`Relation ${relation.id||'(missing)'} references unknown endpoint ${endpoint?.regionId}.${endpoint?.port}.`)
  return plan
}
export function visualExplainerReviewPolicy({ usedReplans = 0, diagnostics = null, previousDiagnostics = null } = {}) {
  const improvement = diagnostics && previousDiagnostics ? diagnostics.score - previousDiagnostics.score : null
  let stopReason = null
  if (usedReplans >= VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN) stopReason = improvement !== null && improvement < 3 ? 'insufficient-improvement' : 'model-replan-budget-exhausted'
  else if (diagnostics?.status === 'pass' || diagnostics && !diagnostics.semanticReplanRecommended) stopReason = 'deterministic-quality-sufficient'
  else if (previousDiagnostics?.issueSignature && diagnostics?.issueSignature === previousDiagnostics.issueSignature) stopReason = 'repeated-issue-signature'
  return {
    deterministicLayoutAttempts:diagnostics?.deterministicAttempts ?? null,
    modelReplans:{ used:usedReplans, max:VISUAL_EXPLAINER_MAX_MODEL_REPLANS_PER_USER_TURN },
    detailCaptures:{ max:VISUAL_EXPLAINER_MAX_DETAIL_CAPTURES_PER_USER_TURN },
    ...(improvement === null ? {} : { scoreImprovement:improvement }),
    stop:Boolean(stopReason),
    ...(stopReason ? { stopReason } : {}),
    instruction:stopReason
      ? 'Stop automatic refinement and present the best current result. A new user message may open a fresh bounded review budget.'
      : 'Use deterministic diagnostics first. Only semantic density or hierarchy problems justify one model replan.',
  }
}
