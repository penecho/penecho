// What must be loaded before a Widget is written.
import { VISUAL_EXPLORER_SOURCE_FORMAT } from './limits.mjs'
import { professionalDiagramMarker, visualExplorerMarker } from './visual-explorer.mjs'

export function canvasEditTouchesWidgetGeometry(session, operations) {
  const widgetIds=new Set((Array.isArray(session.stateDigest?.objects)?session.stateDigest.objects:[]).filter(object=>object?.kind==='widget').map(object=>String(object.id||'')))
  return (Array.isArray(operations)?operations:[]).some(operation=>{
    if (operation?.type==='resize_widget') return true
    if (['move_object','delete_object'].includes(operation?.type)) return widgetIds.has(String(operation.objectId||''))
    if (operation?.type==='arrange_objects') return (Array.isArray(operation.objectIds)?operation.objectIds:[]).some(id=>widgetIds.has(String(id)))
    return false
  })
}
function canvasAgentWidgetPluginIds(session) {
  const ids=new Set(['general',...session.widgetCapabilities.privatePlugins.map(plugin=>plugin.id)])
  if(session.widgetCapabilities.professionalEnabled)ids.add('flowchart')
  return ids
}
function widgetContractLoaded(session, route, contract) {
  return session.widgetContractsLoaded.has(`${route}:${contract.hash}`)
}
export function assertWidgetAuthoringContract(session, item) {
  const pluginId=String(item?.pluginId||''),widgetType=String(item?.widgetType||'')
  if(pluginId==='flowchart'||widgetType==='diagram_source'||professionalDiagramMarker(item))throw new Error('PenEcho Agent may edit an existing Professional Diagram, but it cannot create a new Professional Diagram.')
  if(!canvasAgentWidgetPluginIds(session).has(pluginId))throw new Error(`Widget plugin ${pluginId||'(missing)'} is unavailable in this PenEcho Agent session.`)
  if(widgetType!=='html_widget')throw new Error(`Widget type ${widgetType||'(missing)'} is unavailable in this PenEcho Agent session.`)
  if(visualExplorerMarker(item))return
  if(pluginId==='general'&&!widgetContractLoaded(session,'general-html',session.generalHtmlContract))throw new Error('Load the general-html Widget contract before creating ordinary General HTML.')
}
export function assertWidgetPatchContract(session, current) {
  const edit=current?.widgetEdit||{},pluginId=String(edit.pluginId||''),sourceFormat=String(edit.sourceFormat||current?.containerSourceFormat||'')
  if(!canvasAgentWidgetPluginIds(session).has(pluginId))throw new Error(`Widget plugin ${pluginId||'(missing)'} is unavailable in this PenEcho Agent session.`)
  if(pluginId==='general'&&(sourceFormat===VISUAL_EXPLORER_SOURCE_FORMAT||current?.containerSourceFormat==='penecho-visual-explainer-plan+json'))return
}
export function widgetSourcePatchError(code, message, details = null) {
  const error=new Error(message)
  error.code=code
  error.details=details
  return error
}
export function widgetPatchSuccessReceipt(result, diagnostics) {
  const newSourceHash=String(result?.newSourceHash||result?.sourceHash||'')
  return {
    ...result,
    changedResources:Array.isArray(diagnostics?.changedResources)?diagnostics.changedResources:[],
    appliedRanges:Array.isArray(diagnostics?.appliedRanges)?diagnostics.appliedRanges:[],
    afterWindows:Array.isArray(diagnostics?.afterWindows)?diagnostics.afterWindows:[],
    ...(newSourceHash?{newSourceHash}:{}),
  }
}
