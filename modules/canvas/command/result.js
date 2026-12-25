"use strict";
// A model's answer as commands a Canvas can draw.
const { completeTopLevelJsonObjects } = require("../../models/model-content.js");
const SKETCH_PUPPET = require("../../../packages/shared/sketch-puppet.js");
const { resolveWidgetEditPatchCommands } = require("../widget-patch.js");
const DRAW = require("../../../packages/shared/draw.js");
const SCENE = require("../../../packages/shared/scene-spec.js");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const ARCHITECTURE = require("../../../packages/diagrams/architecture/schema.js");
const SEQUENCE = require("../../../packages/diagrams/sequence/schema.js");
const WORKFLOW = require("../../../packages/diagrams/workflow/schema.js");
const { CANVAS_SIZE, DEFAULT_WIDGET_HEIGHT, DEFAULT_WIDGET_WIDTH, DIAGRAM_SOURCE_DOCUMENT_OVERHEAD, MAX_DIAGRAM_SOURCE_BYTES, MAX_WIDGET_AREA, MAX_WIDGET_COPY_TEXT_LENGTH, MAX_WIDGET_HEIGHT, MAX_WIDGET_HTML_LENGTH, MAX_WIDGET_WIDTH, MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH, MODEL_MAX_WIDGET_HEIGHT, MODEL_MAX_WIDGET_WIDTH, legacyDiagramSourceFormat, normalizedDiagramSourceFormat } = require("./limits.js");
const { DEBUG_INTENTS, overlaps } = require("./request.js");

function isFinalModelResponse(value) {
  return Boolean(value && typeof value==="object" && !Array.isArray(value) && DEBUG_INTENTS.has(value.intent) && Object.prototype.hasOwnProperty.call(value,"commands") && Array.isArray(value.commands));
}
function parsedModelResponse(content) {
  const candidates=completeTopLevelJsonObjects(content).filter(isFinalModelResponse),result=candidates[candidates.length-1];
  if (!result) throw new Error("Model response did not contain a complete final JSON object with intent and commands.");
  return result;
}
function responsePlacement(changedBox) {
  if (!changedBox) return null;
  const padding=Math.max(60,Math.min(180,changedBox.h*.08));
  const right={x:Math.min(CANVAS_SIZE-200,changedBox.x+changedBox.w+padding),y:Math.max(0,changedBox.y+changedBox.h*.25)};
  const below={x:Math.max(0,changedBox.x),y:Math.min(CANVAS_SIZE-200,changedBox.y+changedBox.h+padding)};
  return {right,below,instruction:"For an unfinished expression ending in =, append only the missing result at right.x/right.y. For longer prose use below.x/below.y. Do not rewrite the user's entire expression."};
}
// The model's answer as commands the Canvas can draw. context keeps what was found wrong with a scene, note or diagram; note(type, more) writes what was put right.
function canvasCommandResult(result, payload, modelInput, context, note = () => {}) {
  result.commands=filterWidgetEditCommands(filterCapabilityCommands(commandsForAction(result,payload.userAction),payload.animationEnabled,payload.plugins,Boolean(payload.widgetEdit),modelInput.widgetGeometry,context),payload.widgetEdit);
  const commandCountBeforeDrawValidation=result.commands.length;
  result.commands=filterInvalidDrawCommands(result.commands);
  if(result.commands.length!==commandCountBeforeDrawValidation)note("ai-command-rejected",{reason:"invalid-draw-command",rejectedCount:commandCountBeforeDrawValidation-result.commands.length});
  if(payload.userAction==="plot"&&!hasVisualCommand(result)){
    const fallback=plotFallback(result,payload.changedBox);
    if(fallback){result.commands.push(fallback);note("ai-plot-fallback")}
  }
  if(payload.sketchInk&&!payload.widgetEdit&&!result.commands.some(command=>command?.tool==="html_widget")){
    // The user's ink is always available: animate it with a local rig
    // rather than fail or fall back to a redrawn picture.
    const fallback=filterCapabilityCommands([SKETCH_PUPPET.widgetCommand(SKETCH_PUPPET.fallbackRig(payload.sketchInk),payload.sketchInk,{title:"Animated sketch"})],payload.animationEnabled,payload.plugins,false,modelInput.widgetGeometry,{});
    if(fallback.length){result.commands=fallback;delete context.sceneError;note("ai-puppet-fallback")}
  }
  result.commands=normalizeCommandPlacements(result.commands,payload);
  return result;
}
function normalizeMathText(value) { return String(value||"").replace(/\\left|\\right/g,"").replace(/\s+/g,"").replace(/[{}]/g,""); }
function normalizeCommands(result) {
  return result.commands.map(command => {
    if (!command || typeof command !== "object") return command;
    const tool = command.tool || command.type || command.name;
    return tool ? { ...command, tool } : command;
  });
}
function fitWidgetGeometry(command, widgetGeometry = null) {
  if (!command || ![command.x, command.y, command.w, command.h].every(Number.isFinite)) return null;
  const targetW=Math.max(MIN_WIDGET_WIDTH,Math.min(MAX_WIDGET_WIDTH,Math.round(widgetGeometry?.max?.w)||MODEL_MAX_WIDGET_WIDTH)),
    targetH=Math.max(MIN_WIDGET_HEIGHT,Math.min(MAX_WIDGET_HEIGHT,Math.round(widgetGeometry?.max?.h)||MODEL_MAX_WIDGET_HEIGHT));
  let x=Math.round(command.x), y=Math.round(command.y),
    w=Math.round(command.w),
    h=Math.round(command.h);
  if (w <= 0 || h <= 0) {
    w=DEFAULT_WIDGET_WIDTH;
    h=DEFAULT_WIDGET_HEIGHT;
  } else if (w < MIN_WIDGET_WIDTH || h < MIN_WIDGET_HEIGHT) {
    const scale=Math.max(MIN_WIDGET_WIDTH/w,MIN_WIDGET_HEIGHT/h);
    w=Math.ceil(w*scale);
    h=Math.ceil(h*scale);
  }
  if (w > MAX_WIDGET_WIDTH || h > MAX_WIDGET_HEIGHT || w * h > MAX_WIDGET_AREA) {
    const scale=Math.min(1,targetW/w,targetH/h,MAX_WIDGET_WIDTH/w,MAX_WIDGET_HEIGHT/h,Math.sqrt(MAX_WIDGET_AREA/(w*h)));
    w=Math.floor(w*scale);
    h=Math.floor(h*scale);
  }
  w=Math.max(MIN_WIDGET_WIDTH,w);
  h=Math.max(MIN_WIDGET_HEIGHT,h);
  w=Math.min(w,CANVAS_SIZE);
  h=Math.min(h,CANVAS_SIZE);
  x=Math.max(0,Math.min(CANVAS_SIZE-w,x));
  y=Math.max(0,Math.min(CANVAS_SIZE-h,y));
  return w >= MIN_WIDGET_WIDTH && h >= MIN_WIDGET_HEIGHT ? { x, y, w, h } : null;
}
function normalizedWidgetRefreshSeconds(value) {
  if (!Number.isFinite(value)) return 0;
  const rounded=Math.round(value);
  return rounded <= 0 ? 0 : Math.max(60,Math.min(86400,rounded));
}
function optionalWidgetText(value, maxLength, truncate = false) {
  if (typeof value !== "string") return "";
  const text=value.trim();
  if (text.length <= maxLength) return text;
  return truncate ? text.slice(0,maxLength).trim() : "";
}
function pluginCommandWithDefaults(command, pluginById, context = {}) {
  const widgetEdit = context.widgetEdit && command?.tool === context.widgetEdit.widgetType ? context.widgetEdit : null,
    editBox = widgetEdit?.box,
    placement = responsePlacement(context.changedBox)?.below || { x:0, y:0 },
    explicitPluginId = typeof command?.pluginId === "string" ? command.pluginId.trim() : "",
    pluginId = explicitPluginId || widgetEdit?.pluginId || "",
    plugin = pluginById.get(pluginId),
    title = optionalWidgetText(command?.title,120,true) || optionalWidgetText(widgetEdit?.title,120,true) || optionalWidgetText(plugin?.name,120,true) || "Widget",
    explicitSourceFormat = typeof command?.sourceFormat === "string" ? command.sourceFormat.trim() : "",
    sourceFormat = explicitSourceFormat || optionalWidgetText(widgetEdit?.sourceFormat,80);
  return {
    ...command,
    pluginId,
    x:Number.isFinite(command?.x) ? command.x : editBox?.x ?? placement.x,
    y:Number.isFinite(command?.y) ? command.y : editBox?.y ?? placement.y,
    w:Number.isFinite(command?.w) ? command.w : editBox?.w ?? DEFAULT_WIDGET_WIDTH,
    h:Number.isFinite(command?.h) ? command.h : editBox?.h ?? DEFAULT_WIDGET_HEIGHT,
    title,
    ...(sourceFormat ? { sourceFormat } : {}),
  };
}
// Scenes are host-rendered General widgets: the model sends a compact scene
// object and PenEcho validates it and builds the Widget document itself, so an
// animation costs a few hundred output tokens instead of a full HTML document.
function normalizedSceneCommand(command, context = {}) {
  // The explicit scene payload is authoritative even if the model mistypes or
  // omits its format label. It must still pass the full scene validator.
  const sceneCommand = command?.tool === "scene" || command?.tool === "html_widget"
    && (SCENE.isSceneFormat(command.sourceFormat) || command.scene !== undefined);
  if (!sceneCommand && context.sketchInk && !context.widgetEdit && command?.tool === "html_widget") {
    context.sceneError = "Animate sketch must rig the user's sketchInk as a puppet scene, not hand-written HTML.";
    return null;
  }
  if (!sceneCommand) return command;
  let raw = command.scene !== undefined ? command.scene : command.source !== undefined ? command.source : command.copyText;
  // Animate sketch: the model rigs the user's own strokes; PenEcho builds the
  // puppet from sketchInk. Any other scene would redraw the sketch instead.
  if (context.sketchInk && !context.widgetEdit) {
    let parsed = raw;
    if (typeof parsed === "string") { try { parsed = JSON.parse(parsed); } catch { parsed = null; } }
    if (SKETCH_PUPPET.isRig(parsed)) {
      try {
        const built = SKETCH_PUPPET.widgetCommand(parsed, context.sketchInk, { title:command.title });
        command = { ...command, x:built.x, y:built.y, w:built.w, h:built.h };
        raw = built.scene;
      } catch (error) {
        context.sceneError = String(error?.message || error).slice(0, 300);
        return null;
      }
    } else if (String(parsed?.engine || "") !== "puppet") {
      context.sceneError = "Animate sketch needs scene.engine \"puppet\" with parts that rig sketchInk strokes; do not redraw the sketch.";
      return null;
    }
  }
  const checked = SCENE.validate(raw);
  if (!checked.ok) {
    context.sceneError = String(checked.error || "invalid scene").slice(0, 300);
    return null;
  }
  const title = optionalWidgetText(command.title,120,true) || optionalWidgetText(context.widgetEdit?.title,120,true) || "Scene",
    { scene:_scene, source:_source, ...rest } = command;
  return {
    ...rest,
    tool:"html_widget",
    pluginId:"general",
    title,
    refreshSeconds:0,
    sourceFormat:SCENE.FORMAT,
    frameworkVersion:SCENE.FRAMEWORK_VERSION,
    copyText:SCENE.formatSource(checked.scene),
    copyLabel:SCENE.COPY_LABEL,
    html:SCENE.documentFor(checked.scene, { title }),
  };
}
// Note cards are host-rendered General widgets as well: the model sends a
// compact note object; PenEcho validates it and owns the card document.
function normalizedNoteCommand(command, context = {}) {
  const noteCommand = ["note_card", "note"].includes(command?.tool) || command?.tool === "html_widget"
    && (NOTE_CARD.isNoteFormat(command.sourceFormat) || command.note !== undefined);
  if (!noteCommand) return command;
  const raw = command.note !== undefined ? command.note : command.source !== undefined ? command.source : command.copyText,
    checked = NOTE_CARD.validate(raw);
  if (!checked.ok) {
    context.noteError = String(checked.error || "invalid note").slice(0, 300);
    return null;
  }
  const { note:_note, source:_source, ...rest } = command, note = checked.note,
    w = Number.isFinite(rest.w) && rest.w > 0 ? rest.w : 1500;
  let copyText;
  try { copyText = NOTE_CARD.formatSource(note); } catch (error) { context.noteError = String(error.message).slice(0, 300); return null; }
  return {
    ...rest,
    tool:"html_widget",
    pluginId:"general",
    title:note.title.slice(0, 120),
    refreshSeconds:0,
    w,
    h:Math.round(w * NOTE_CARD.ASPECT),
    sourceFormat:NOTE_CARD.FORMAT,
    frameworkVersion:NOTE_CARD.FRAMEWORK_VERSION,
    copyText,
    copyLabel:NOTE_CARD.COPY_LABEL,
    html:NOTE_CARD.documentFor(note),
  };
}
// Architecture, sequence and workflow diagrams are host-rendered General widgets
// too: the model sends the semantic object MCP uses, and PenEcho builds the
// document that the browser lays out with its local renderer.
const LOCAL_DIAGRAM_DOCUMENTS = Object.freeze({ architecture:ARCHITECTURE.architectureHtml, sequence:SEQUENCE.sequenceHtml, workflow:WORKFLOW.workflowHtml });
function normalizedLocalDiagramCommand(command, context = {}) {
  if (!command || typeof command !== "object") return command;
  const kinds = Object.keys(LOCAL_DIAGRAM_DOCUMENTS).filter(kind => command.tool === kind || command.tool === "html_widget" && command[kind] !== undefined);
  if (!kinds.length) return command;
  const kind = kinds[0];
  context.localDiagramKind = kind;
  if (kinds.length > 1) {
    context.localDiagramError = "Send exactly one of architecture, sequence or workflow.";
    return null;
  }
  let raw = command[kind] !== undefined ? command[kind] : command.source;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
  let html;
  try { html = LOCAL_DIAGRAM_DOCUMENTS[kind](raw); }
  catch (error) {
    context.localDiagramError = String(error?.message || error).slice(0, 300);
    return null;
  }
  const { architecture:_architecture, sequence:_sequence, workflow:_workflow, source:_source, sourceFormat:_sourceFormat, frameworkVersion:_frameworkVersion, copyText:_copyText, copyLabel:_copyLabel, diagramKind:_diagramKind, ...rest } = command;
  return {
    ...rest,
    tool:"html_widget",
    pluginId:"general",
    title:optionalWidgetText(command.title,120,true) || String(raw.title).slice(0, 120),
    refreshSeconds:0,
    html,
  };
}
function filterPluginCommands(commands, plugins = [], preserveWidgets = false, widgetGeometry = null, context = {}) {
  const pluginById = new Map(plugins.map(plugin => [plugin.id, plugin])),
    accepted = [];
  for (const originalCommand of commands) {
    const diagramCommand = normalizedLocalDiagramCommand(originalCommand, context);
    if (!diagramCommand) continue;
    const noteCommand = normalizedNoteCommand(diagramCommand, context);
    if (!noteCommand) continue;
    const rawCommand = normalizedSceneCommand(noteCommand, context);
    if (!rawCommand) continue;
    if (!["html_widget", "diagram_source"].includes(rawCommand?.tool)) {
      accepted.push(rawCommand);
      continue;
    }
    const command=pluginCommandWithDefaults(rawCommand,pluginById,context);
    if (command.tool === "diagram_source") {
      const geometry = fitWidgetGeometry(command, widgetGeometry),
        editedFormat = context.widgetEdit?.widgetType === "diagram_source" ? legacyDiagramSourceFormat(context.widgetEdit.sourceFormat) : "",
        sourceFormat = normalizedDiagramSourceFormat(command.sourceFormat)
          || (editedFormat && legacyDiagramSourceFormat(command.sourceFormat) === editedFormat ? editedFormat : ""),
        diagramKind = optionalWidgetText(command.diagramKind,80,true);
      if (!pluginById.has("flowchart") || command.pluginId !== "flowchart" || !geometry || !sourceFormat
        || typeof command.source !== "string" || !command.source.trim()
        || Buffer.byteLength(command.source, "utf8") > Math.min(MAX_DIAGRAM_SOURCE_BYTES, Math.floor((MAX_WIDGET_HTML_LENGTH - DIAGRAM_SOURCE_DOCUMENT_OVERHEAD) * .75))
        || !command.title) continue;
      const {x,y,w,h}=geometry;
      accepted.push({
        tool:"diagram_source",
        pluginId:"flowchart",
        x, y, w, h,
        title:command.title,
        refreshSeconds:0,
        sourceFormat,
        source:command.source,
        ...(diagramKind ? { diagramKind } : {}),
      });
      continue;
    }
    const allowCopy = command.pluginId !== "image-search",
      plugin = pluginById.get(command.pluginId),
      professional = command.pluginId === "flowchart",
      diagramKind = optionalWidgetText(command.diagramKind,80,true),
      sourceFormat = optionalWidgetText(command.sourceFormat,80),
      frameworkVersion = optionalWidgetText(command.frameworkVersion,120),
      refreshSeconds = normalizedWidgetRefreshSeconds(command.refreshSeconds),
      copyText = allowCopy && typeof command.copyText === "string" && command.copyText.trim() && command.copyText.length <= (SCENE.isSceneFormat(command.sourceFormat) ? SCENE.MAX_SOURCE_BYTES : NOTE_CARD.isNoteFormat(command.sourceFormat) ? NOTE_CARD.MAX_SOURCE_CHARS : command.sourceFormat === "penecho-graph" ? 40000 : MAX_WIDGET_COPY_TEXT_LENGTH) ? command.copyText.trim() : "",
      copyLabel = copyText ? optionalWidgetText(command.copyLabel,80) || (sourceFormat ? `Copy ${sourceFormat}` : "Copy source") : "",
      geometry = fitWidgetGeometry(command,widgetGeometry);
    if (!plugin || !geometry
      || typeof command.html !== "string" || !command.html.trim() || command.html.length > (NOTE_CARD.isNoteFormat(sourceFormat) ? NOTE_CARD.MAX_DOCUMENT_CHARS : MAX_WIDGET_HTML_LENGTH)
      || professional && (!copyText || !sourceFormat)) continue;
    const {x,y,w,h}=geometry;
    accepted.push({
      tool:"html_widget",
      pluginId:command.pluginId,
      x, y, w, h,
      title:command.title,
      refreshSeconds,
      html:command.html,
      ...(diagramKind ? { diagramKind } : {}),
      ...(sourceFormat ? { sourceFormat } : {}),
      ...(frameworkVersion ? { frameworkVersion } : {}),
      ...(copyText ? { copyText, copyLabel } : {}),
    });
  }
  if (preserveWidgets) return accepted;
  const widgets = accepted.filter(command => ["html_widget", "diagram_source"].includes(command?.tool));
  return widgets.length ? widgets : accepted;
}
function filterCapabilityCommands(commands, animationEnabled, plugins, preserveWidgets = false, widgetGeometry = null, context = {}) {
  return filterPluginCommands(commands.filter(command => command?.tool !== "animate_scene"), plugins, preserveWidgets, widgetGeometry, context);
}
function filterWidgetEditCommands(commands, widgetEdit) {
  if (!widgetEdit) return commands;
  const widget = commands[0];
  return commands.length === 1 && widget?.tool === widgetEdit.widgetType && widget.pluginId === widgetEdit.pluginId ? [widget] : [];
}
function resolveModelWidgetEditCommands(result, widgetEdit, diagnostics = null) {
  return resolveWidgetEditPatchCommands(normalizeCommands(result), widgetEdit, diagnostics);
}
function commandsForAction(result, action) {
  const commands=normalizeCommands(result);
  return action==="normalize"?commands.filter(command=>["write_text","draw_formula","plot_function"].includes(command?.tool)):commands;
}
function translateTypesetGroup(commands,selected,metrics){
  const boxes=commands.map(command=>{
    if(!Number.isFinite(command?.x)||!Number.isFinite(command?.y))return null;
    const size=metrics(command);
    return{x:command.x,y:command.y,w:size.width,h:size.height};
  }).filter(Boolean);
  if(!boxes.length)return commands;
  const left=Math.min(...boxes.map(box=>box.x)),top=Math.min(...boxes.map(box=>box.y)),right=Math.max(...boxes.map(box=>box.x+box.w)),bottom=Math.max(...boxes.map(box=>box.y+box.h)),
    group={x:left,y:top,w:right-left,h:bottom-top},
    gap=Math.max(80,Math.min(220,selected.h*.12)),
    candidates=[
      {x:selected.x+selected.w+gap,y:selected.y},
      {x:selected.x-group.w-gap,y:selected.y},
      {x:selected.x,y:selected.y+selected.h+gap},
      {x:selected.x,y:selected.y-group.h-gap},
    ],
    candidateBox=point=>({x:point.x,y:point.y,w:group.w,h:group.h}),
    fits=point=>point.x>=0&&point.y>=0&&point.x+group.w<=CANVAS_SIZE&&point.y+group.h<=CANVAS_SIZE&&!overlaps(candidateBox(point),selected),
    clamp=point=>({
      x:Math.max(0,Math.min(Math.max(0,CANVAS_SIZE-group.w),point.x)),
      y:Math.max(0,Math.min(Math.max(0,CANVAS_SIZE-group.h),point.y)),
    }),
    overlapArea=point=>{
      const box=candidateBox(point),
        width=Math.max(0,Math.min(box.x+box.w,selected.x+selected.w)-Math.max(box.x,selected.x)),
        height=Math.max(0,Math.min(box.y+box.h,selected.y+selected.h)-Math.max(box.y,selected.y));
      return width*height;
    },
    chosen=candidates.find(fits)||candidates.map(clamp).sort((a,b)=>overlapArea(a)-overlapArea(b))[0],
    dx=chosen.x-group.x,
    dy=chosen.y-group.y;
  return commands.map(command=>Number.isFinite(command?.x)&&Number.isFinite(command?.y)?{...command,x:command.x+dx,y:command.y+dy}:command);
}
function normalizeCommandPlacements(commands,payload){
  if(!Array.isArray(commands)||!commands.length)return commands;
  const metrics=command=>{
    if(command?.tool==="plot_function"&&Number.isFinite(command.w)&&Number.isFinite(command.h))return{fontSize:24,width:command.w,height:command.h};
    const fontSize=Math.max(24,Math.min(650,+command?.fontSize||180)),lineHeight=command?.tool==="write_text"?Math.max(1,Math.min(2.2,+command.lineHeight||1.35)):1.8,
      width=command?.tool==="write_text"&&Number.isFinite(command.maxWidth)?Math.max(fontSize,command.maxWidth):command?.tool==="draw_formula"?Math.min(5000,Math.max(fontSize,String(command.latex||"").length*fontSize*.72)):fontSize;
    return { fontSize, width:Math.min(CANVAS_SIZE,width), height:Math.min(CANVAS_SIZE,Math.max(24,fontSize*lineHeight*(command?.tool==="write_text"?2:1))) };
  };
  if(payload.userAction==="normalize"&&payload.selectionContext?.box){
    return translateTypesetGroup(commands,payload.selectionContext.box,metrics);
  }
  if(commands.length!==1)return commands;
  // Keep ordinary viewport placement conservative: only correct a clearly misplaced response.
  const capture=payload.captureRect,latest=payload.changedBox,padding=Math.max(80,Math.min(320,latest.h*.15)),command=commands[0];
  if(!command||!["write_text","draw_formula"].includes(command.tool)||!Number.isFinite(command.x)||!Number.isFinite(command.y))return commands;
  const {fontSize,width,height}=metrics(command),farAbove=command.y+Math.max(fontSize,120)<capture.y,suspiciousTop=command.y<capture.y+Math.max(200,capture.h*.04)&&command.y+Math.max(fontSize,120)<latest.y-Math.max(400,capture.h*.12),farOutside=command.y>capture.y+capture.h||command.x>capture.x+capture.w||command.x+width<capture.x;
  if(!farAbove&&!suspiciousTop&&!farOutside)return commands;
  const x=Math.max(capture.x,Math.min(capture.x+capture.w-Math.min(width,capture.w),latest.x)),y=Math.max(0,Math.min(CANVAS_SIZE-height,Math.max(capture.y,Math.min(capture.y+capture.h-Math.min(height,capture.h),latest.y+latest.h+padding)))),next={...command,x,y};
  if(command.tool==="write_text")next.maxWidth=Math.max(fontSize,Math.min(width,CANVAS_SIZE-x));
  return[next];
}
function hasInvalidTextLayout(result){return result.commands.some(command=>{const tool=command?.tool||command?.type||command?.name;return tool==="write_text"&&(!Number.isFinite(command.x)||!Number.isFinite(command.y)||!Number.isFinite(command.maxWidth))})}
function hasInvalidDrawCommand(result){
  return result.commands.some(command=>(command?.tool||command?.type||command?.name)==="draw"&&!DRAW.normalize(command,CANVAS_SIZE));
}
function filterInvalidDrawCommands(commands){
  return commands.filter(command=>command?.tool!=="draw"||DRAW.normalize(command,CANVAS_SIZE));
}
function hasVisualCommand(result){
  return result.commands.some(command=>["plot_function","draw","html_widget","diagram_source"].includes(command?.tool||command?.type||command?.name));
}
function plotFallback(result,changedBox){
  const text=String(result?.observedText||"").replace(/[−–—]/g,"-").replace(/[×·]/g,"*").replace(/÷/g,"/").replace(/π/gi,"pi"),match=text.match(/(?:y|f\s*\(\s*x\s*\))\s*=\s*([^\n,，;；。？！?!]+)/i);
  if(!match)return null;
  let expression=match[1].trim().replace(/√\s*\(([^()]*)\)/g,"sqrt($1)").replace(/√\s*([A-Za-z0-9_.]+)/g,"sqrt($1)").replace(/(\d|\)|x(?![A-Za-z_])|pi(?![A-Za-z_])|e(?![A-Za-z_]))\s*(?=x|pi|e(?![+\-]?\d)|sin|cos|tan|sqrt|abs|exp|log|ln|\()/gi,"$1*");
  if(!expression||expression.length>180||!/^[\d\sA-Za-z_+\-*/^().]+$/.test(expression))return null;
  const allowed=new Set(["x","pi","e","sin","cos","tan","sqrt","abs","exp","log","ln"]);
  if((expression.match(/[A-Za-z_]+/g)||[]).some(token=>!allowed.has(token.toLowerCase())))return null;
  const w=Math.min(3200,CANVAS_SIZE),h=Math.min(2000,CANVAS_SIZE),gap=Math.max(100,Math.min(300,changedBox.h*.12)),x=Math.max(0,Math.min(CANVAS_SIZE-w,changedBox.x)),y=Math.max(0,Math.min(CANVAS_SIZE-h,changedBox.y+changedBox.h+gap));
  return{tool:"plot_function",x,y,w,h,expression};
}

module.exports = { parsedModelResponse, fitWidgetGeometry, normalizedNoteCommand, filterCapabilityCommands, filterWidgetEditCommands, resolveModelWidgetEditCommands, commandsForAction, translateTypesetGroup, normalizeCommandPlacements, hasInvalidTextLayout, hasInvalidDrawCommand, hasVisualCommand, canvasCommandResult };
