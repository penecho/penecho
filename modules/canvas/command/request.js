"use strict";
// A request from a Canvas: whether it is whole and within limits, and its plain form.
const { imageDataUrlParts } = require("../../models/model-content.js");
const { URL } = require("url");
const FINISH_DRAWING = require("../../../packages/shared/finish-drawing.js");
const SKETCH_PUPPET = require("../../../packages/shared/sketch-puppet.js");
const ILLUSTRATION_STYLE = require("../../../packages/shared/illustration-style.js");
const { widgetSourceMirrorsHtml } = require("../widget-patch.js");
const SCENE = require("../../../packages/shared/scene-spec.js");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const { CANVAS_SIZE, MAX_DIAGRAM_SOURCE_BYTES, MAX_ENABLED_PLUGINS, MAX_PLUGIN_CONNECT_ORIGINS, MAX_PLUGIN_DOCUMENT_BYTES, MAX_PLUGIN_STYLES_BYTES, MAX_SELECTION_PATH_POINTS, MAX_WIDGET_COPY_TEXT_LENGTH, MAX_WIDGET_HTML_LENGTH, legacyDiagramSourceFormat, normalizeUiEffort, normalizedDiagramSourceFormat } = require("./limits.js");
const { SUGGESTION_FOCUS, THEME_PERSONAS } = require("./prompts.js");

const DEBUG_TOOLS = new Set(["write_text", "draw_formula", "plot_function", "draw", "animate_scene", "html_widget", "diagram_source", "erase"]),
  DEBUG_ACTIONS = new Set(["auto", "hint", "continue", "explain", "plot", "answer", "normalize"]),
  DEBUG_INTENTS = new Set(["none", "hint", "continue", "explain", "plot", "correct", "erase", "answer", "typeset"]);
function finiteDebugBox(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const box = {};
  for (const key of ["x", "y", "w", "h"]) if (Number.isFinite(value[key])) box[key] = value[key];
  return Object.keys(box).length ? box : undefined;
}
function validTypedInput(value, changedBox, sourceRect) {
  if (value === undefined || value === null) return true;
  if (!changedBox || typeof changedBox !== "object" || !sourceRect || typeof sourceRect !== "object") return false;
  const box = finiteDebugBox(value?.box), intersects = box && box.x < sourceRect.x + sourceRect.w && box.x + box.w > sourceRect.x && box.y < sourceRect.y + sourceRect.h && box.y + box.h > sourceRect.y;
  return value && typeof value === "object" && !Array.isArray(value) && typeof value.text === "string" && value.text.length > 0 && value.text.length <= 2000 && box && box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= CANVAS_SIZE && box.y + box.h <= CANVAS_SIZE && intersects;
}
function selectionPoint(value) {
  const x = Array.isArray(value) ? value[0] : value?.x,
    y = Array.isArray(value) ? value[1] : value?.y;
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= CANVAS_SIZE && y <= CANVAS_SIZE ? { x, y } : null;
}
function selectionBox(value) {
  return value && typeof value === "object" && !Array.isArray(value) && [value.x, value.y, value.w, value.h].every(Number.isFinite) && value.x >= 0 && value.y >= 0 && value.w > 0 && value.h > 0 && value.x + value.w <= CANVAS_SIZE && value.y + value.h <= CANVAS_SIZE ? { x: value.x, y: value.y, w: value.w, h: value.h } : null;
}
function selectionPathBounds(path) {
  if (!Array.isArray(path) || !path.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const point of path) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
function validSelectionContext(value) {
  if (value === undefined || value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const hasBox = value.box !== undefined && value.box !== null,
    hasPath = value.path !== undefined && value.path !== null;
  if (!hasBox || !hasPath || value.closed !== true) return false;
  const box = selectionBox(value.box),
    path = Array.isArray(value.path) && value.path.length >= 3 && value.path.length <= MAX_SELECTION_PATH_POINTS && value.path.every(point => selectionPoint(point)) ? value.path.map(point => selectionPoint(point)) : null;
  if (!box || !path) return false;
  const bounds = selectionPathBounds(path),
    edgeTolerance = 0.01,
    leftGap = bounds.x - box.x,
    topGap = bounds.y - box.y,
    rightGap = box.x + box.w - (bounds.x + bounds.w),
    bottomGap = box.y + box.h - (bounds.y + bounds.h);
  return bounds && leftGap >= -edgeTolerance && topGap >= -edgeTolerance && rightGap >= -edgeTolerance && bottomGap >= -edgeTolerance;
}
function selectionBoxesMatch(a, b, tolerance = 0.01) {
  return a && b && ["x", "y", "w", "h"].every(key => Number.isFinite(a[key]) && Number.isFinite(b[key]) && Math.abs(a[key] - b[key]) <= tolerance);
}
function canonicalSelectionContext(value) {
  if (value === undefined || value === null) return null;
  return {
    box: selectionBox(value.box),
    path: value.path.map(point => selectionPoint(point)),
    closed: true,
    purpose: "lasso-selection",
  };
}
function exactHttpsOrigin(value) {
  if (typeof value !== "string" || value.length > 256) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hostname.includes("*") || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}
function validPluginDescriptor(plugin) {
  if (!plugin || typeof plugin !== "object" || Array.isArray(plugin)) return false;
  const connect = plugin.connect;
  return typeof plugin.id === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plugin.id) && plugin.id.length <= 64
    && typeof plugin.name === "string" && plugin.name.trim().length > 0 && plugin.name.length <= 80
    && typeof plugin.version === "string" && plugin.version.length > 0 && plugin.version.length <= 32
    && Number.isInteger(plugin.recommendedRefreshSeconds) && plugin.recommendedRefreshSeconds >= 60 && plugin.recommendedRefreshSeconds <= 86400
    && typeof plugin.document === "string" && plugin.document.length > 0 && Buffer.byteLength(plugin.document, "utf8") <= MAX_PLUGIN_DOCUMENT_BYTES
    && (plugin.styles === undefined || typeof plugin.styles === "string" && Buffer.byteLength(plugin.styles, "utf8") <= MAX_PLUGIN_STYLES_BYTES)
    && Array.isArray(connect) && connect.length <= MAX_PLUGIN_CONNECT_ORIGINS
    && connect.every(origin => exactHttpsOrigin(origin) === origin) && new Set(connect).size === connect.length;
}
function canonicalWidgetRuntimeDiagnostics(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.truncated !== "boolean"
    || !Array.isArray(value.errors) || value.errors.length > 5) return false;
  const errors = [];
  for (const item of value.errors) {
    if (!item || typeof item !== "object" || Array.isArray(item)
      || !["error", "unhandledrejection", "script-load"].includes(item.kind)
      || typeof item.name !== "string" || !item.name || item.name.length > 80
      || typeof item.message !== "string" || !item.message || item.message.length > 400
      || typeof item.file !== "string" || !item.file || item.file.length > 300
      || !Number.isInteger(item.line) || item.line < 0 || item.line > 10000000
      || !Number.isInteger(item.column) || item.column < 0 || item.column > 10000000
      || !Number.isInteger(item.repeatedCount) || item.repeatedCount < 1 || item.repeatedCount > 1000000
      || !Array.isArray(item.stack) || item.stack.length > 3
      || item.stack.some(frame => typeof frame !== "string" || !frame || frame.length > 300)) return false;
    errors.push({
      kind:item.kind,
      name:item.name,
      message:item.message,
      file:item.file,
      line:item.line,
      column:item.column,
      repeatedCount:item.repeatedCount,
      stack:[...item.stack],
    });
  }
  return { errors, truncated:value.truncated };
}
function canonicalWidgetEdit(value, plugins) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const plugin = plugins.find(item => item.id === value.pluginId),
    box = selectionBox(value.box),
    widgetType = value.widgetType === "diagram_source" ? "diagram_source" : "html_widget",
    sourceFormat = value.sourceFormat === undefined ? "" : String(value.sourceFormat).trim(),
    diagramKind = value.diagramKind === undefined ? "" : String(value.diagramKind).trim(),
    frameworkVersion = value.frameworkVersion === undefined ? "" : String(value.frameworkVersion).trim(),
    source = value.source === undefined ? "" : String(value.source),
    html = value.html === undefined ? "" : String(value.html),
    requestedSourceMirrorsHtml = value.sourceMirrorsHtml === true,
    inferredSourceMirrorsHtml = widgetType === "html_widget" && widgetSourceMirrorsHtml(source, html),
    sourceMirrorsHtml = widgetType === "html_widget" && (requestedSourceMirrorsHtml || inferredSourceMirrorsHtml),
    runtimeDiagnostics = canonicalWidgetRuntimeDiagnostics(value.runtimeDiagnostics),
    copyLabel = value.copyLabel === undefined ? "" : String(value.copyLabel).trim(),
    refreshSeconds = value.refreshSeconds === undefined ? 0 : Number(value.refreshSeconds),
    instruction = typeof value.instruction === "string" ? value.instruction.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 600) : "",
    actionId = typeof value.actionId === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(value.actionId) ? value.actionId : "",
    sceneWidget = widgetType === "html_widget" && SCENE.isSceneFormat(sourceFormat);
  if (!plugin || value.mode !== "replace" || !["nearby-dirty", "viewport-dirty", "canvas-dirty", "implicit-polish", "action", "ask"].includes(value.instructionMode)
    || ["action", "ask"].includes(value.instructionMode) && !instruction
    || value.sourceMirrorsHtml !== undefined && typeof value.sourceMirrorsHtml !== "boolean"
    || runtimeDiagnostics === false || widgetType === "diagram_source" && runtimeDiagnostics
    || requestedSourceMirrorsHtml && (widgetType !== "html_widget" || source && !inferredSourceMirrorsHtml)
    || !box || typeof value.title !== "string" || !value.title.trim() || value.title.length > 120
    || sourceFormat.length > 80 || diagramKind.length > 80 || frameworkVersion.length > 120 || !(refreshSeconds === 0 || Number.isInteger(refreshSeconds) && refreshSeconds >= 60 && refreshSeconds <= 86400)
    || (widgetType === "diagram_source" ? Buffer.byteLength(source, "utf8") > MAX_DIAGRAM_SOURCE_BYTES : !sourceMirrorsHtml && source.length > (sceneWidget ? SCENE.MAX_SOURCE_BYTES : NOTE_CARD.isNoteFormat(sourceFormat) ? NOTE_CARD.MAX_SOURCE_CHARS : sourceFormat === "penecho-graph" ? 40000 : MAX_WIDGET_COPY_TEXT_LENGTH)) || html.length > (NOTE_CARD.isNoteFormat(sourceFormat) ? NOTE_CARD.MAX_DOCUMENT_CHARS : MAX_WIDGET_HTML_LENGTH) || copyLabel.length > 80
    || widgetType === "diagram_source" && (plugin.id !== "flowchart" || !source.trim() || !normalizedDiagramSourceFormat(sourceFormat) && (!sourceFormat || legacyDiagramSourceFormat(sourceFormat) !== sourceFormat))
    || widgetType === "html_widget" && !html.trim()) return false;
  return {
    mode:"replace",
    widgetType,
    pluginId:plugin.id,
    title:value.title.trim(),
    instructionMode:value.instructionMode,
    ...(instruction ? { instruction } : {}),
    ...(actionId ? { actionId } : {}),
    box,
    ...(diagramKind ? { diagramKind } : {}),
    ...(sourceFormat ? { sourceFormat } : {}),
    ...(frameworkVersion ? { frameworkVersion } : {}),
    ...(sourceMirrorsHtml ? { sourceMirrorsHtml:true } : source ? { source } : {}),
    ...(html ? { html } : {}),
    ...(runtimeDiagnostics?.errors.length ? { runtimeDiagnostics } : {}),
    ...(copyLabel ? { copyLabel } : {}),
    refreshSeconds,
  };
}
function validPayload(p) {
  const validImage = value => typeof value === "string" && value.length <= 8 * 1024 * 1024 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  const image = validImage(p?.atlasImage);
  const validBox = b => b && typeof b === "object" && [b.x,b.y,b.w,b.h].every(Number.isFinite) && b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= CANVAS_SIZE && b.y + b.h <= CANVAS_SIZE;
  const grid=p?.hotspotGrid,size=p?.atlasSize,source=p?.sourceRect,capture=p?.captureRect,contains=(outer,inner)=>inner.x>=outer.x&&inner.y>=outer.y&&inner.x+inner.w<=outer.x+outer.w+.001&&inner.y+inner.h<=outer.y+outer.h+.001,validGrid=grid&&grid.columns===8&&grid.rows===8&&grid.order==="oldest-to-newest"&&Array.isArray(grid.hotspots)&&grid.hotspots.length<=64&&grid.hotspots.every(h=>Array.isArray(h?.cell)&&h.cell.length===2&&Number.isInteger(h.cell[0])&&Number.isInteger(h.cell[1])&&h.cell[0]>=0&&h.cell[0]<8&&h.cell[1]>=0&&h.cell[1]<8&&h.imageRect&&[h.imageRect.x,h.imageRect.y,h.imageRect.w,h.imageRect.h].every(Number.isFinite)&&h.imageRect.x>=0&&h.imageRect.y>=0&&h.imageRect.w>0&&h.imageRect.h>0&&h.imageRect.x+h.imageRect.w<=size?.w+1&&h.imageRect.y+h.imageRect.h<=size?.h+1),validGeometry=validBox(p?.changedBox)&&validBox(p?.visibleRect)&&validBox(capture)&&validBox(source)&&contains(p.visibleRect,capture)&&contains(capture,source)&&contains(source,p.changedBox),validSize=validGeometry&&Number.isFinite(p.imageScale)&&p.imageScale>0&&p.imageScale<=1&&Number.isInteger(size?.w)&&Number.isInteger(size?.h)&&size.w>0&&size.w<=2048&&size.h>0&&size.h<=1536&&size.w===Math.ceil(source.w*p.imageScale)&&size.h===Math.ceil(source.h*p.imageScale),inset=p?.focusInset,validInset=inset===null||inset===undefined||(validBox(inset.sourceRect)&&contains(source,inset.sourceRect)&&inset.imageRect&&[inset.imageRect.x,inset.imageRect.y,inset.imageRect.w,inset.imageRect.h].every(Number.isFinite)&&inset.imageRect.x>=0&&inset.imageRect.y>=0&&inset.imageRect.w>0&&inset.imageRect.h>0&&inset.imageRect.x+inset.imageRect.w<=size?.w&&inset.imageRect.y+inset.imageRect.h<=size?.h&&Number.isFinite(inset.imageScale)&&inset.imageScale>p.imageScale&&inset.imageScale<=3),validTheme=Object.hasOwn(THEME_PERSONAS,p?.uiTheme),validPersona=validTheme&&p?.persona===THEME_PERSONAS[p.uiTheme],validAction=DEBUG_ACTIONS.has(p?.userAction),validEffort=p?.reasoningEffort===undefined||normalizeUiEffort(p.reasoningEffort)!==null,validAnimation=p?.animationEnabled===undefined||typeof p.animationEnabled==="boolean",validPlugins=p?.plugins===undefined||Array.isArray(p.plugins)&&p.plugins.length<=MAX_ENABLED_PLUGINS&&p.plugins.every(validPluginDescriptor)&&new Set(p.plugins.map(plugin=>plugin.id)).size===p.plugins.length,validTrigger=p?.trigger==="user_paused"&&p.userAction==="auto"||p?.trigger==="manual"&&validAction&&p.userAction!=="auto";
  const typedValid = validTypedInput(p?.typedInput, p?.changedBox, p?.sourceRect), selectionValid = validSelectionContext(p?.selectionContext), selectionRequired = p?.userAction !== "normalize" || Boolean(p?.selectionContext), contextBox = selectionBox(p?.selectionContext?.box), selectionGeometry = !p?.selectionContext || Boolean(contextBox && selectionBoxesMatch(contextBox, p?.sourceRect) && selectionBoxesMatch(contextBox, p?.changedBox)),
    widgetEdit = validPlugins ? canonicalWidgetEdit(p?.widgetEdit, p.plugins || []) : false,
    widgetEditValid = widgetEdit !== false && (!widgetEdit || p.trigger === "manual" && p.userAction !== "normalize" && !p.selectionContext);
  const validSuggestion=p?.suggestion===undefined||p?.suggestion===null||typeof p?.suggestion==="string"&&Object.hasOwn(SUGGESTION_FOCUS,p.suggestion)&&SUGGESTION_FOCUS[p.suggestion][0]===p.userAction&&p.trigger==="manual";
  const sourceInkValid = p?.sourceInk == null || p.suggestion === "finish_drawing" && !p.selectionContext && !p.widgetEdit && FINISH_DRAWING.canonicalInk(p.sourceInk, p.changedBox) !== false;
  const sketchInkValid = p?.sketchInk == null || p.suggestion === "animate_sketch" && !p.widgetEdit && SKETCH_PUPPET.canonicalInk(p.sketchInk, p.changedBox) !== false;
  const illustrationStyleValid = (p?.illustrationStyle === undefined || p.suggestion === "vivid" && ILLUSTRATION_STYLE.STYLES.includes(p.illustrationStyle))
    && (p?.illustrationBackground === undefined || p.suggestion === "vivid" && ILLUSTRATION_STYLE.BACKGROUNDS.includes(p.illustrationBackground));
  return sourceInkValid && sketchInkValid && illustrationStyleValid && validSuggestion && p && typeof p === "object" && p.canvasSize?.w === CANVAS_SIZE && p.canvasSize?.h === CANVAS_SIZE && validGeometry && validSize && validGrid && validInset && validTheme && validPersona && validAction && validEffort && validAnimation && validPlugins && validTrigger && typedValid && selectionValid && selectionRequired && selectionGeometry && widgetEditValid && image;
}
function canonicalPayload(p) {
  const box = value => ({ x:value.x, y:value.y, w:value.w, h:value.h });
  const plugins = (p.plugins||[])
    .map(plugin=>({ id:plugin.id, name:plugin.name.trim(), version:plugin.version, connect:[...plugin.connect], recommendedRefreshSeconds:plugin.recommendedRefreshSeconds, document:plugin.document }))
    .sort((a,b)=>a.id==="general"?b.id==="general"?0:-1:b.id==="general"?1:a.id.localeCompare(b.id));
  return {
    atlasImage:p.atlasImage,
    atlasSize:{ w:p.atlasSize.w, h:p.atlasSize.h },
    imageScale:p.imageScale,
    changedBox:box(p.changedBox),
    visibleRect:box(p.visibleRect),
    captureRect:box(p.captureRect),
    sourceRect:box(p.sourceRect),
    focusInset:p.focusInset ? { sourceRect:box(p.focusInset.sourceRect), imageRect:box(p.focusInset.imageRect), imageScale:p.focusInset.imageScale, purpose:"magnified duplicate of latestInput for handwriting transcription only" } : null,
    hotspotGrid:{ columns:8, rows:8, order:"oldest-to-newest", attention:"newest unconsumed pen path; use ordered cells to read and apply every edit inside latestInput.imageRect", hotspots:p.hotspotGrid.hotspots.map(h=>({ cell:[h.cell[0],h.cell[1]], imageRect:box(h.imageRect) })) },
    trigger:p.trigger,
    userAction:p.userAction,
    reasoningEffort:p.reasoningEffort===undefined?"config":normalizeUiEffort(p.reasoningEffort)||"config",
    animationEnabled:p.animationEnabled===true,
    plugins,
    widgetEdit:canonicalWidgetEdit(p.widgetEdit, plugins) || null,
    typedInput:p.typedInput ? { text:p.typedInput.text, box:box(p.typedInput.box) } : null,
    selectionContext:canonicalSelectionContext(p.selectionContext),
    canvasSize:{ w:CANVAS_SIZE, h:CANVAS_SIZE },
    uiTheme:p.uiTheme,
    persona:THEME_PERSONAS[p.uiTheme],
    ...(typeof p.suggestion === "string" ? { suggestion:p.suggestion } : {}),
    ...(p.sourceInk ? { sourceInk:FINISH_DRAWING.canonicalInk(p.sourceInk, p.changedBox) } : {}),
    ...(p.sketchInk ? { sketchInk:SKETCH_PUPPET.canonicalInk(p.sketchInk, p.changedBox) } : {}),
    ...(p.suggestion === "vivid" ? { illustrationStyle:ILLUSTRATION_STYLE.normalize(p.illustrationStyle), illustrationBackground:ILLUSTRATION_STYLE.normalizeBackground(p.illustrationBackground) } : {}),
  };
}
function encodedImageSize(dataUrl){
  const image=imageDataUrlParts(dataUrl),buffer=image?.buffer;
  if(image?.mimeType==="image/png"&&buffer.length>=24&&buffer.toString("ascii",1,4)==="PNG")return{w:buffer.readUInt32BE(16),h:buffer.readUInt32BE(20)};
  return null;
}
function overlaps(a,b){return a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y}
function latestInputMetadata(changedBox,sourceRect,imageScale,imageSize){
  const left=Math.max(changedBox.x,sourceRect.x),top=Math.max(changedBox.y,sourceRect.y),right=Math.min(changedBox.x+changedBox.w,sourceRect.x+sourceRect.w),bottom=Math.min(changedBox.y+changedBox.h,sourceRect.y+sourceRect.h);
  if(right<=left||bottom<=top)return null;
  const pad=4,x=Math.max(0,Math.floor((left-sourceRect.x)*imageScale)-pad),y=Math.max(0,Math.floor((top-sourceRect.y)*imageScale)-pad),imageRight=Math.min(imageSize.w,Math.ceil((right-sourceRect.x)*imageScale)+pad),imageBottom=Math.min(imageSize.h,Math.ceil((bottom-sourceRect.y)*imageScale)+pad);
  return{globalRect:changedBox,imageRect:{x,y,w:Math.max(1,imageRight-x),h:Math.max(1,imageBottom-y)}};
}

module.exports = { finiteDebugBox, exactHttpsOrigin, DEBUG_TOOLS, DEBUG_INTENTS, validPayload, canonicalPayload, encodedImageSize, overlaps, latestInputMetadata };
