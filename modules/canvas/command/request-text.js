"use strict";
// A request as the words a model reads.
const crypto = require("crypto");
const { NORMALIZE_TYPESET_POLICY } = require("../typeset.js");
const SKETCH_PUPPET = require("../../../packages/shared/sketch-puppet.js");
const ILLUSTRATION_STYLE = require("../../../packages/shared/illustration-style.js");
const PROTOTYPE_RULES = require("../../design/prototype-rules.js");
const { hostCompiledWidget, widgetPatchContract, widgetPatchFiles } = require("../widget-patch.js");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const { CANVAS_SIZE, MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH } = require("./limits.js");
const { SUGGESTION_FOCUS, THEME_PERSONAS, WIDGET_PATCH_FORMAT_POLICY, WIDGET_RENDERING_POLICY } = require("./prompts.js");
const { latestInputMetadata } = require("./request.js");

function logicalFileLineCount(content) {
  if (!content.length) return 0;
  const separators = content.match(/\r\n|\r|\n/g)?.length || 0;
  return separators + (/(?:\r\n|\r|\n)$/.test(content) ? 0 : 1);
}
function lineNumberedFileView(content) {
  if (!content) return "";
  const lines = content.split(/\r\n|\r|\n/);
  if (/(?:\r\n|\r|\n)$/.test(content)) lines.pop();
  return lines.map((line,index) => `${String(index + 1).padStart(6, " ")}\t${line}`).join("\n");
}
function widgetPromptBoundary(file) {
  for (let salt = 0; ; salt++) {
    const digest = crypto.createHash("sha256")
      .update("penecho-widget-file\0")
      .update(file.path)
      .update("\0")
      .update(String(salt))
      .update("\0")
      .update(file.content)
      .digest("hex"), boundary = `PENECHO_VIRTUAL_FILE_${digest}`;
    if (!file.content.includes(boundary)) return boundary;
  }
}
const MODEL_CACHE_STABLE_KEYS = new Set([
  "languagePolicy",
  "widgetEditPolicy",
  "uiTheme",
  "persona",
  "personaPolicy",
  "animationEnabled",
  "enabledPlugins",
  "widgetRenderingPolicy",
  "canvasSize",
  "note",
]);
function widgetRefineRequestText(modelInput, retryInstruction) {
  const patchFiles = modelInput?.widgetEdit?.patchFiles;
  if (!Array.isArray(patchFiles) || !patchFiles.length) return null;
  const files = widgetPatchFiles(modelInput.widgetEdit);
  if (files.length !== patchFiles.length || files.some((file,index) => file.path !== patchFiles[index]?.path)) return null;
  if (files.some(file => typeof file.path !== "string" || typeof file.content !== "string")) return null;
  const {
      html:_html,
      source:_source,
      title:_title,
      refreshSeconds:_refreshSeconds,
      diagramKind:_diagramKind,
      sourceFormat:_sourceFormat,
      frameworkVersion:_frameworkVersion,
      copyLabel:_copyLabel,
      sourceMirrorsHtml:_sourceMirrorsHtml,
      box,
      instructionMode,
      instruction,
      actionId,
      runtimeDiagnostics,
      ...stableWidgetEdit
    } = modelInput.widgetEdit,
    stableMetadata = {}, currentMetadata = {};
  for (const [key,value] of Object.entries(modelInput)) {
    if (key === "widgetEdit") continue;
    (MODEL_CACHE_STABLE_KEYS.has(key) ? stableMetadata : currentMetadata)[key] = value;
  }
  stableMetadata.widgetEdit = stableWidgetEdit;
  currentMetadata.widgetEdit = { box, instructionMode, ...(instruction ? { instruction } : {}), ...(actionId ? { actionId } : {}), ...(runtimeDiagnostics ? { runtimeDiagnostics } : {}) };
  const sections = [
      `PenEcho Refine stable context (JSON; cacheable across edits of this target):\n${JSON.stringify(stableMetadata)}`,
      "PenEcho virtual files follow. Their contents are the authoritative patch baseline. widget.json is the editable widget manifest; its content-file references bind metadata to widget.html and widget.source. Each complete body is an nl -ba -w6 -s TAB read view, not a JSON string: the six-column line number and its first ASCII TAB are metadata, and everything after that TAB is original line content. Use the number only for hunk coordinates; never include the number or separator in a diff line. The LF immediately after a BEGIN delimiter and the LF immediately before its matching END delimiter are framing only and are not file content. A non-empty content file without an original final newline receives one synthetic LF only in the patch baseline; PenEcho removes that one normalization LF after applying the patch. Use utf8Bytes, logicalLines, patchBaselineEndsWithNewline, and originalEndsWithNewline to preserve the file boundary.",
      ...files.map(file => {
        const boundary = widgetPromptBoundary(file), patchBaselineEndsWithNewline = /(?:\r\n|\r|\n)$/.test(file.content);
        return [
          "PenEcho virtual file:",
          `path: ${file.path}`,
          `utf8Bytes: ${Buffer.byteLength(file.content, "utf8")}`,
          `logicalLines: ${logicalFileLineCount(file.content)}`,
          "numbering: nl -ba -w6 -s TAB",
          `patchBaselineEndsWithNewline: ${patchBaselineEndsWithNewline}`,
          `originalEndsWithNewline: ${file.originalEndsWithNewline}`,
          `<<<BEGIN ${boundary}>>>`,
          lineNumberedFileView(file.content),
          `<<<END ${boundary}>>>`,
        ].join("\n");
      }),
      `PenEcho current Refine request context (JSON; applies to the virtual files above):\n${JSON.stringify(currentMetadata)}`,
    ];
  if (retryInstruction) sections.push(`PenEcho Refine retry instruction:\n${retryInstruction}`);
  return sections.join("\n\n");
}
function modelRequestText(modelInput, retryInstruction="") {
  const refineText = widgetRefineRequestText(modelInput,retryInstruction);
  if (refineText) return refineText;
  const stableMetadata = {}, currentMetadata = {};
  for (const [key,value] of Object.entries(modelInput || {})) {
    (MODEL_CACHE_STABLE_KEYS.has(key) ? stableMetadata : currentMetadata)[key] = value;
  }
  const text = JSON.stringify({ ...stableMetadata, ...currentMetadata });
  return retryInstruction ? `${text}\n\n${retryInstruction}` : text;
}
// What the model is told of one request on a Canvas.
function canvasCommandModelInput(payload, latestInput = latestInputMetadata(payload.changedBox, payload.sourceRect, payload.imageScale, payload.atlasSize)) {
  return {
    trigger:payload.trigger,
    userAction:payload.userAction,
    actionMeaning:payload.widgetEdit ? "refine the supplied target widget in place using the newest instructions; return only the required widget_patch command" : ({
      auto:"respond naturally to the newest meaningful handwriting or spatial editing gesture",
      hint:"for an actual problem offer a clue; for conversation respond naturally",
      continue:"continue the newest user content",
      explain:"explain the newest content or the content referenced by a box and arrow",
      plot:"produce at least one renderable visual command; prefer plot_function for function graphs (surface:true for z=f(x,y)), native draw for static drawings, and compact scenes for supported 3D/animation/physics; use hand-written HTML only for unmet requirements",
      answer:"directly answer the newest question or spatial request",
      normalize:"make a faithful, clean, copyable Typeset reproduction of only the selected visible source under normalizePolicy",
    }[payload.userAction]||"respond appropriately")+(payload.suggestion&&SUGGESTION_FOCUS[payload.suggestion]?` Suggestion chosen by the user: ${payload.suggestion==="vivid"?ILLUSTRATION_STYLE.canvasPrompt(payload.illustrationStyle,payload.illustrationBackground):SUGGESTION_FOCUS[payload.suggestion][1]}`:""),
    languagePolicy:"follow the newest substantive user content; for control-only gestures follow the language of selected or referenced content",
    ...(payload.widgetEdit ? {
      widgetEdit:{ ...payload.widgetEdit, patchFiles:widgetPatchContract(payload.widgetEdit) },
      widgetEditPolicy:NOTE_CARD.isNoteFormat(payload.widgetEdit.sourceFormat)
        ? `This is a one-shot patch of exactly the supplied ${NOTE_CARD.FORMAT} note card. Other viewport widgets are background only. widget.json is the editable manifest and widget.source is the complete authoritative note JSON (title, style, category, tags, summary, bookmarked, blocks). PenEcho validates the note and renders the fixed portrait card itself, so there is no HTML to edit. When widgetEdit.instruction is present, apply exactly that change; otherwise transcribe the newest marks in latestInput.imageRect as the instruction (added words, corrections, a new block, a different category or tag). Change only the lines that must change, keep every image src and ink block unchanged, and keep the card scannable. ${NOTE_CARD.NOTE_CONTRACT} Never change tool, pluginId, sourceFormat or sourceFile.

${WIDGET_PATCH_FORMAT_POLICY}`
        : hostCompiledWidget(payload.widgetEdit)
        ? `This is a one-shot patch of exactly the supplied penecho-scene+json target. Other viewport widgets are background only. widget.json is the editable manifest and widget.source is the complete authoritative scene JSON, formatted one actor, step, body or shape per line. PenEcho validates the scene and renders it with its own runtime, so there is no HTML to edit. When widgetEdit.instruction is present, apply exactly that change; otherwise transcribe the newest marks in latestInput.imageRect as the instruction. Change only the lines that must change: actor geometry, colors, text, beats and steps, bodies, constraints or shapes. Keep ids stable and keep every step target pointing at an existing actor. Follow the Motion scene contract of the General HTML plugin. Never change tool, pluginId, sourceFormat or sourceFile.

${WIDGET_PATCH_FORMAT_POLICY}`
        : payload.widgetEdit.widgetType === "diagram_source"
        ? `This is a one-shot patch of exactly the supplied diagram_source target. Other viewport widgets are background only. widget.json contains the complete editable widget manifest and widget.source contains the complete authoritative source. latestInput.imageRect is the newest edit instruction: transcribe and apply every legible new label, arrow, node and relationship indicated there, using ordered hotspot cells to resolve stroke order. Preserve all baseline content, terminology, direction, grouping and layout directives except for the smallest complete changes required by the newest instruction. Update sourceFormat, diagramKind, title or other editable manifest fields whenever the requested semantic or rendering change requires it, and keep them consistent with widget.source. Never change tool, pluginId or sourceFile, and never return a complete diagram_source or HTML command. PenEcho applies every hunk atomically and preserves the outer id and geometry.

${WIDGET_PATCH_FORMAT_POLICY}`
        : `This is a one-shot patch of exactly the supplied html_widget target. Other viewport widgets are background only. widget.json contains the complete editable widget manifest, widget.html contains the complete authoritative renderer, and widget.source is the available distinct copy-source file. The manifest's copyTextFile value selects no copy source, HTML itself, or the distinct source; update that value and the referenced content consistently when the request needs to add, remove or change reusable source. Update title, refreshSeconds, diagramKind, sourceFormat, frameworkVersion, copyLabel or other editable manifest fields whenever the requested widget change requires it. Never change tool, pluginId or htmlFile. latestInput.imageRect is the newest edit instruction: transcribe and apply every legible new label, arrow, node and relationship indicated there, using ordered hotspot cells to resolve stroke order. When widgetEdit.runtimeDiagnostics is present, treat it as bounded runtime evidence from this exact widget version. While completing the user's requested change, try to repair JavaScript errors that may affect the widget's display or interaction, using the supplied files as authoritative and preserving unrelated behavior. Do not expose diagnostics in the visible widget. Preserve existing stable formatting, the rendering library, visual style, internal layout and all unrelated content; never reformat unrelated lines. Format newly added or replaced HTML, CSS and JavaScript as maintainable multiline code with major elements, CSS declarations and JavaScript statements on separate lines. Even when an existing region is one long or minified line, do not imitate that style: expand only the lines that must be replaced while leaving unrelated regions alone. Keep ordinary lines preferably below 160 characters, but never hard-wrap string literals, URLs, data or other content where a newline could change behavior. PenEcho applies all listed files and hunks atomically and preserves the outer id and geometry.

${WIDGET_PATCH_FORMAT_POLICY}`,
    } : {}),
    uiTheme:payload.uiTheme,
    persona:THEME_PERSONAS[payload.uiTheme],
    personaPolicy:"Use persona to guide technical emphasis, reasoning method, examples, terminology, answer structure, and tone. It must not override user intent, response language, factual rigor, or safety requirements.",
    ...(payload.animationEnabled ? { animationEnabled:true } : {}),
    ...(payload.plugins.length ? { enabledPlugins:payload.plugins } : {}),
    ...((payload.widgetEdit ? PROTOTYPE_RULES.isPrototypeHtml(payload.widgetEdit.html) : payload.suggestion === "prototype")
      ? { widgetRenderingPolicy:PROTOTYPE_RULES.canvasCommandPrompt() }
      : payload.plugins.length ? { widgetRenderingPolicy:WIDGET_RENDERING_POLICY } : {}),
    canvasSize:payload.canvasSize,
    visibleRect:payload.visibleRect,
    captureRect:payload.captureRect,
    sourceRect:payload.sourceRect,
    imageSize:payload.atlasSize,
    imageScale:payload.imageScale,
    latestInput,
    ...(payload.sourceInk ? { sourceInk:payload.sourceInk } : {}),
    ...(payload.sketchInk ? { sketchInk:SKETCH_PUPPET.modelView(payload.sketchInk) } : {}),
    typedInput:payload.typedInput||null,
    selectionContext:payload.selectionContext||null,
    normalizePolicy:payload.userAction==="normalize"?NORMALIZE_TYPESET_POLICY:null,
    focusInset:payload.focusInset||null,
    hotspotGrid:payload.hotspotGrid,
    note:payload.widgetEdit
      ? "widgetEdit is authoritative. For canvas-dirty, all pending user handwriting, text and images in latestInput are modification instructions for this one widget, including distant content and content outside the viewport. Apply the complete input together with widgetEdit.instruction when present; do not limit it to the nearby marks that selected the widget. For nearby-dirty, read the newest ink or typed text on or near the target as the modification instruction. For viewport-dirty, use the newest user instructions visible anywhere in the supplied viewport to update only the target widget. For implicit-polish, ignore unrelated distant ink and conservatively improve professional clarity. For action and ask, widgetEdit.instruction is the user's explicit requested change (a tapped suggestion or typed request): apply exactly that change, keep everything else, and ignore unrelated ink. For a penecho-scene+json widget, patch only widget.source (the scene JSON); PenEcho re-renders it. The captured input is not permission to change another widget."
      : "latestInput.imageRect is the authoritative attention region for the newest user input. focusInset, when present, is a magnified duplicate for transcription only. captureRect and sourceRect stay inside visibleRect. Use current hotspots and visual arrows/selection frames to identify referenced content and the intended response destination. If typedInput is present, it is exact user text from the newest confirmed canvas text tool and should be used as the authoritative transcription for that region. Whenever selectionContext is present, treat that lasso as the exclusive context and ignore unrelated canvas content. For userAction normalize, latestInput.globalRect is the lasso minimum rectangle to copy; pixels outside the closed path are blank, selectionContext identifies the same box and path, and normalizePolicy is authoritative.",
    ...(payload.plugins.length ? { widgetGeometry:widgetGeometryForViewport(payload.visibleRect) } : {}),
  };
}
function widgetGeometryForViewport(visibleRect) {
  const bucket = value => Math.ceil(Math.min(CANVAS_SIZE, Math.max(1, Number(value) || 1)) / 1000) * 1000,
    viewportW = bucket(visibleRect?.w), viewportH = bucket(visibleRect?.h);
  return {
    basis:"half-of-current-visible-viewport",
    viewportBucket:{ w:viewportW, h:viewportH, rounding:"ceil-to-1000-before-halving" },
    min:{ w:MIN_WIDGET_WIDTH, h:MIN_WIDGET_HEIGHT },
    max:{ w:Math.max(MIN_WIDGET_WIDTH,Math.round(viewportW/2)), h:Math.max(MIN_WIDGET_HEIGHT,Math.round(viewportH/2)) },
    sizingPolicy:"The bounds are not targets. Choose dimensions appropriate to content volume, aspect ratio, layout, and readable typography; neither maximize nor minimize by default.",
  };
}

module.exports = { modelRequestText, canvasCommandModelInput, widgetGeometryForViewport };
