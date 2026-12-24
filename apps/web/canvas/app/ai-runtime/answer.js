// The AI's answer, checked before it is used.
  function fitWidgetGeometry(command, visibleRect) {
    if (!command || ![command.x, command.y, command.w, command.h].every(Number.isFinite)) return null;
    const target = widgetGeometryForViewport(visibleRect).max;
    let x = Math.round(command.x), y = Math.round(command.y),
      w = Math.round(command.w),
      h = Math.round(command.h);
    if (w <= 0 || h <= 0) {
      w = 2400;
      h = 1400;
    } else if (w < 300 || h < 200) {
      const scale = Math.max(300 / w, 200 / h);
      w = Math.ceil(w * scale);
      h = Math.ceil(h * scale);
    }
    if (w > 10000 || h > 10000 || w * h > 40000000) {
      const scale = Math.min(1, target.w / w, target.h / h, 10000 / w, 10000 / h, Math.sqrt(40000000 / (w * h)));
      w = Math.floor(w * scale);
      h = Math.floor(h * scale);
    }
    w = Math.max(300, w);
    h = Math.max(200, h);
    w = Math.min(w, SIZE);
    h = Math.min(h, SIZE);
    x = Math.max(0, Math.min(SIZE - w, x));
    y = Math.max(0, Math.min(SIZE - h, y));
    return w >= 300 && h >= 200 ? { x, y, w, h } : null;
  }
  function validWidgetRefreshSeconds(value) {
    return value === 0 || n(value, 60, 86400);
  }
  function validate(cmds, aiColor = state.aiColor, widgetEditTarget = null, visibleRect = null) {
    if (!Array.isArray(cmds)) return [];
    let plotPixels = 0,
      widgetSlots = widgetEditTarget ? 1 : Math.max(0, MAX_VISIBLE_WIDGETS - state.widgets.length),
      widgetPluginIds = new Set(enabledPluginDescriptors().map((plugin) => plugin.id));
    const acceptedTools = ["write_text", "draw_formula", "plot_function", "draw", "erase"];
    if (widgetPluginIds.size) acceptedTools.push("html_widget");
    if (widgetPluginIds.has("flowchart")) acceptedTools.push("diagram_source");
    const validated = cmds
      .slice(0, 16)
      .map((c) => (c && typeof c === "object" ? { ...c, tool: c.tool || c.type || c.name } : c))
      .filter((c) => c && acceptedTools.includes(c.tool))
      .map((c) => {
        c = { ...c };
        if (c.tool === "write_text") {
          if (!n(c.x) || !n(c.y) || typeof c.text !== "string" || !Number.isFinite(c.maxWidth)) return null;
          c.text = c.text.slice(0, AI_TEXT_MAX_LENGTH);
          c.fontSize = matchedTextFontSize(c.fontSize, c.text);
          c.maxWidth = Math.max(c.fontSize, Math.min(SIZE - c.x, c.maxWidth));
          c.lineHeight = Math.max(1, Math.min(2.2, +c.lineHeight || 1.35));
          c.color = aiColor;
          if (c.maxWidth < c.fontSize) return null;
          c.y = Math.min(c.y, Math.max(0, SIZE - c.fontSize * c.lineHeight * 2));
        }
        if (c.tool === "draw_formula") {
          if (!n(c.x) || !n(c.y) || typeof c.latex !== "string") return null;
          c.latex = c.latex.slice(0, 500);
          c.fontSize = matchedFontSize(c.fontSize);
          c.color = aiColor;
          const estimatedWidth = Math.min(5000, Math.max(c.fontSize, c.latex.length * c.fontSize * 0.72));
          c.x = Math.min(c.x, Math.max(0, SIZE - estimatedWidth));
          c.y = Math.min(c.y, Math.max(0, SIZE - c.fontSize * 1.8));
        }
        if (c.tool === "plot_function" && (!n(c.x) || !n(c.y) || !n(c.w, 240, 6000) || !n(c.h, 180, 6000) || c.w * c.h > 8000000 || Math.max(c.w / c.h, c.h / c.w) > 6 || 12000000 < plotPixels + c.w * c.h || c.x + c.w > SIZE || c.y + c.h > SIZE || typeof c.expression !== "string" || c.expression.length > 180)) return null;
        if (c.tool === "plot_function") {
          c.expression = normalizePlotExpression(c.expression);
          try {
            compileExpression(c.expression);
          } catch {
            return null;
          }
          c.color = aiColor;
          plotPixels += c.w * c.h;
        }
        if (c.tool === "draw") {
          const normalized = DRAW?.normalize(c, SIZE);
          if (!normalized) return null;
          c = { ...normalized, color:aiColor };
        }
        if (c.tool === "html_widget") {
          const allowCopy = c.pluginId !== "image-search",
            diagramKind = typeof c.diagramKind === "string" ? c.diagramKind.trim() : "",
            sourceFormat = typeof c.sourceFormat === "string" ? c.sourceFormat.trim() : "",
            frameworkVersion = typeof c.frameworkVersion === "string" ? c.frameworkVersion.trim() : "",
            sceneRuntime = window.PENECHO_SCENE || null,
            sceneWidget = Boolean(sceneRuntime?.isSceneFormat(sourceFormat)),
            noteRuntime = typeof window === "object" && window.PENECHO_NOTE_CARD || null,
            noteWidget = Boolean(noteRuntime?.isNoteFormat(sourceFormat)),
            // Note cards keep the deck size chosen for them; never refit them.
            geometry = noteWidget && [c.x,c.y,c.w,c.h].every(Number.isFinite) && c.w > 0 && c.h > 0 ? { x:Math.max(0,Math.min(SIZE-c.w,c.x)), y:Math.max(0,Math.min(SIZE-c.h,c.y)), w:Math.min(SIZE,c.w), h:Math.min(SIZE,c.h) } : fitWidgetGeometry(c, visibleRect),copyTextLimit=sourceFormat===VISUAL_EXPLAINER_SOURCE_FORMAT?MAX_VISUAL_EXPLAINER_SOURCE_LENGTH:sceneWidget?sceneRuntime.MAX_SOURCE_BYTES:noteWidget?noteRuntime.MAX_SOURCE_CHARS:sourceFormat==="penecho-graph"?40000:MAX_WIDGET_COPY_TEXT_LENGTH;
          if (widgetSlots <= 0 || !widgetPluginIds.has(c.pluginId) || widgetEditTarget && c.pluginId !== widgetEditTarget.pluginId || !geometry || typeof c.title !== "string" || !c.title.trim() || c.title.length > 120 || !validWidgetRefreshSeconds(c.refreshSeconds) || typeof c.html !== "string" || !c.html.trim() || c.html.length > (noteWidget ? noteRuntime.MAX_DOCUMENT_CHARS : MAX_WIDGET_HTML_LENGTH) || diagramKind.length > 80 || sourceFormat.length > 80 || frameworkVersion.length > 120 || allowCopy && c.copyText !== undefined && (typeof c.copyText !== "string" || !c.copyText.trim() || c.copyText.length > copyTextLimit) || allowCopy && c.copyLabel !== undefined && (typeof c.copyLabel !== "string" || !c.copyLabel.trim() || c.copyLabel.length > 80) || c.pluginId === "flowchart" && (typeof c.copyText !== "string" || !c.copyText.trim() || !sourceFormat)) return null;
          // Scenes are host-rendered: rebuild the document from the validated
          // scene source so the Widget always matches its copyable source.
          if(sceneWidget||sceneRuntime?.isSceneFormat(widgetEditTarget?.sourceFormat)){
            if(!sceneWidget||typeof c.copyText!=="string")return null;
            try{const scene=sceneRuntime.normalize(c.copyText);c={...c,html:sceneRuntime.documentFor(scene,{title:c.title,language:state.language}),copyText:sceneRuntime.formatSource(scene),copyLabel:sceneRuntime.COPY_LABEL,frameworkVersion:sceneRuntime.FRAMEWORK_VERSION};}
            catch{return null;}
          }
          // Note cards are host-rendered from their validated note source.
          if(noteWidget||noteRuntime?.isNoteFormat(widgetEditTarget?.sourceFormat)){
            if(!noteWidget||typeof c.copyText!=="string")return null;
            if(widgetEditTarget&&noteRuntime.isNoteFormat(widgetEditTarget.sourceFormat))c={...c,copyText:noteCardRestoreMedia(c.copyText,widgetEditTarget.copyText)};
            try{const note=noteRuntime.parseSource(c.copyText,{categories:typeof noteCategories==="function"?noteCategories():undefined,language:state.language});c={...c,html:noteCardDocument(note),copyText:noteRuntime.formatSource(note),copyLabel:noteRuntime.COPY_LABEL,frameworkVersion:noteRuntime.FRAMEWORK_VERSION,title:note.title.slice(0,120)};}
            catch{return null;}
          }
          if(widgetEditTarget?.sourceFormat===VISUAL_EXPLAINER_SOURCE_FORMAT){
            if(sourceFormat!==VISUAL_EXPLAINER_SOURCE_FORMAT||typeof c.copyText!=="string")return null;
            try{const generated=visualExplainerWidgetItem(JSON.parse(c.copyText),{title:c.title});c={...c,html:generated.html,copyText:generated.copyText,copyLabel:generated.copyLabel,frameworkVersion:generated.frameworkVersion};}
            catch{return null;}
          }
          c = {
            tool:"html_widget",
            pluginId:c.pluginId,
            x:Math.round(widgetEditTarget ? widgetEditTarget.x : geometry.x),
            y:Math.round(widgetEditTarget ? widgetEditTarget.y : geometry.y),
            w:Math.round(widgetEditTarget ? widgetEditTarget.w : geometry.w),
            h:Math.round(widgetEditTarget ? widgetEditTarget.h : geometry.h),
            title:c.title.trim(),
            refreshSeconds:Math.round(c.refreshSeconds),
            html:c.html,
            ...(diagramKind ? { diagramKind } : {}),
            ...(sourceFormat ? { sourceFormat } : {}),
            ...(frameworkVersion ? { frameworkVersion } : {}),
            ...(allowCopy && typeof c.copyText === "string" ? { copyText:c.copyText.trim(), copyLabel:String(c.copyLabel || (sourceFormat ? `Copy ${sourceFormat}` : "Copy source")).trim() } : {}),
          };
          widgetSlots--;
        }
        if (c.tool === "diagram_source") {
          const runtime = diagramRuntime();
          const geometry = fitWidgetGeometry(c, visibleRect),
            // A saved Mermaid or Graphviz widget keeps its format when refined.
            legacyFormat = widgetEditTarget?.widgetType === "diagram_source" && !runtime?.supports(widgetEditTarget.sourceFormat) ? canonicalStoredDiagramFormat(widgetEditTarget.sourceFormat) : "",
            sourceFormat = runtime?.normalizeFormat(c.sourceFormat) || (legacyFormat && canonicalStoredDiagramFormat(c.sourceFormat) === legacyFormat ? legacyFormat : ""),
            diagramKind = typeof c.diagramKind === "string" ? c.diagramKind.trim() : "";
          if (widgetSlots <= 0 || !widgetPluginIds.has("flowchart") || c.pluginId !== "flowchart"
            || widgetEditTarget && (widgetEditTarget.pluginId !== "flowchart" || widgetEditTarget.widgetType !== "diagram_source")
            || !geometry || typeof c.title !== "string" || !c.title.trim() || c.title.length > 120
            || !sourceFormat || !diagramSourceFits(c.source)
            || diagramKind.length > 80) return null;
          c = {
            tool:"diagram_source",
            widgetType:"diagram_source",
            pluginId:"flowchart",
            x:Math.round(widgetEditTarget ? widgetEditTarget.x : geometry.x),
            y:Math.round(widgetEditTarget ? widgetEditTarget.y : geometry.y),
            w:Math.round(widgetEditTarget ? widgetEditTarget.w : geometry.w),
            h:Math.round(widgetEditTarget ? widgetEditTarget.h : geometry.h),
            title:c.title.trim(),
            refreshSeconds:0,
            sourceFormat,
            source:c.source,
            ...(diagramKind ? { diagramKind } : {}),
          };
          widgetSlots--;
        }
        if (c.tool === "erase") {
          if (c.mode === "path") {
            if (!Array.isArray(c.points) || c.points.length < 1 || c.points.length > 200 || !c.points.every(point)) return null;
            c.size = Math.max(2, Math.min(300, +c.size || 80));
            const xs = c.points.map((p) => p[0]),
              ys = c.points.map((p) => p[1]);
            if (Math.max(...xs) - Math.min(...xs) > 3000 || Math.max(...ys) - Math.min(...ys) > 3000) return null;
          } else {
            c.mode = "rect";
            if (!n(c.x) || !n(c.y) || !n(c.w, 1, 2000) || !n(c.h, 1, 2000) || c.x + c.w > SIZE || c.y + c.h > SIZE) return null;
          }
        }
        return c;
      })
      .filter(Boolean);
    const widgets = validated.filter((command) => ["html_widget", "diagram_source"].includes(command.tool));
    if (widgetEditTarget) return widgets.length === 1 ? widgets : [];
    return widgets.length ? widgets : validated;
  }
  function point(v) {
    return Array.isArray(v) && v.length === 2 && n(v[0]) && n(v[1]);
  }
  function offscreen(w, h, readback = false) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(w);
    c.height = Math.ceil(h);
    if (readback) c.getContext("2d", { willReadFrequently: true });
    return c;
  }
  function checkAI(revision, run = null) {
    if (run && (run.superseded || state.activeAI !== run)) throw Error(AI_SUPERSEDED);
    if (run ? aiInputInvalid(run) : state.userRevision !== revision) throw Error(AI_CANCELLED);
    if (aiWidgetEditChanged(run?.widgetEdit)) throw Object.assign(Error(t("aiWidgetChanged")), { code:"SOURCE_CONFLICT" });
  }
  async function animate(c, revision, meta, run) {
    debug("tool-start", {
      ...meta,
      tool: c.tool,
      x: c.x,
      y: c.y,
      fontSize: c.fontSize,
      maxWidth: c.maxWidth,
    });
    try {
      checkAI(revision, run);
      if (c.tool === "animate_scene" && !pluginEnabled("animation")) throw Error("Animation rendering is unavailable");
      if (["html_widget", "diagram_source"].includes(c.tool)) {
        if (!pluginEnabled(c.pluginId) || !pluginManifests.has(c.pluginId)) throw Error("Widget rendering is unavailable");
        const target = run?.widgetEdit?.target,
          accepted = target ? await startPendingWidgetReplacement(c, target, revision, run.widgetEdit) : await startPendingWidget(c, revision);
        if (accepted === AI_CANCELLED) throw Error(AI_CANCELLED);
        if (accepted === AI_SUPERSEDED) throw Error(AI_SUPERSEDED);
        if (accepted === AI_REJECTED) throw Error(AI_REJECTED);
        if (!accepted) throw Error("Widget draft could not be prepared");
      } else if (c.tool === "erase") {
        const bounds = eraseBounds(c),
          item={ command: c, erase: true, bounds, image: eraseMask(c, bounds) };
        const accepted = await startPendingBatch([item], revision, meta);
        if (accepted === AI_CANCELLED) throw Error(AI_CANCELLED);
        if (accepted === AI_SUPERSEDED) throw Error(AI_SUPERSEDED);
        if (!accepted) throw Error(AI_REJECTED);
      } else {
        let image,
          plotBlob = null,
          x = c.x,
          y = c.y,
          pendingCommand = c;
        if (c.tool === "write_text") {
          image = textImage(c.text, c.fontSize, c.color, c.maxWidth, c.lineHeight, state.aiFont, AI_TEXT_MAX_LENGTH, sharpRenderRatio());
        } else if (c.tool === "draw_formula") {
          image = await formulaImage(c.latex, c.fontSize, c.color);
        } else if (c.tool === "plot_function") {
          const preparedPlot = await plotObjectImage(c);
          image = preparedPlot.image;
          plotBlob = preparedPlot.blob;
        } else if (c.tool === "animate_scene") {
          pendingCommand = ANIMATION.normalize(c, SIZE);
          image = pendingCommand ? ANIMATION.rasterize(pendingCommand, offscreen, 0, Math.min(2, sharpRenderRatio())) : null;
        } else if (c.tool === "draw") {
          const made = DRAW.render(c, offscreen, c.color);
          image = made.image;
          x = made.x;
          y = made.y;
        }
        if (image) {
          checkAI(revision, run);
          x = Math.max(0, Math.min(x, SIZE - Math.min(image.logicalWidth || image.width, SIZE)));
          y = Math.max(0, Math.min(y, SIZE - Math.min(image.logicalHeight || image.height, SIZE)));
          const accepted = await startPending(image, x, y, revision, meta, pendingCommand, plotBlob);
          if (accepted === AI_CANCELLED) throw Error(AI_CANCELLED);
          if (accepted === AI_SUPERSEDED) throw Error(AI_SUPERSEDED);
          if (accepted === AI_REJECTED || !accepted) throw Error(AI_REJECTED);
        } else throw Error(`Unable to prepare ${c.tool}`);
      }
      debug("tool-complete", { ...meta, tool: c.tool, x: c.x, y: c.y });
    } catch (error) {
      if (![AI_CANCELLED, AI_REJECTED, AI_SUPERSEDED].includes(error.message)) debug("tool-error", { ...meta, tool: c.tool, error: error.message });
      throw error;
    }
  }
