// Copying a Widget, saving it as a file, and asking for a change.
  async function copyWidgetSource(widget, button = null) {
    const source = widgetCopySource(widget);
    if (!source) return false;
    const generation = button ? (button._copyGeneration || 0) + 1 : 0;
    if (button) button._copyGeneration = generation;
    const copied = await writeClipboardText(source);
    setStatusKey(copied ? "widgetSourceCopied" : "widgetSourceCopyFailed");
    if (button && button._copyGeneration === generation) setWidgetCopyButtonState(button, copied);
    return copied;
  }
  async function copyPlotExpression(item) {
    const expression = typeof item?.plotExpression === "string" ? item.plotExpression : "";
    if (!expression) return false;
    const copied = await writeClipboardText(expression);
    setStatusKey(copied ? "textCopied" : "textCopyFailed");
    return copied;
  }
  function widgetImageFilename(widget) {
    const title = String(widget?.title || "penecho-widget")
      .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-")
      .replace(/[.\s]+$/g, "")
      .trim()
      .slice(0, 120);
    return `${title || "penecho-widget"}.png`;
  }
  // A PDF of the complete Widget content. A note card renders from its note
  // source, so the whole note is included, not only what fits on the card.
  async function downloadWidgetPdf(widget) {
    if (!widget || widget.pdfBusy) return false;
    widget.pdfBusy = true;
    syncObjectChrome();
    setStatusKey("pdfPreparing");
    try {
      const note = typeof noteCardWidget === "function" && noteCardWidget(widget) ? noteCardSource(widget) : null,
        snapshot = note ? await noteCardPdfSnapshot(note) : await requestWidgetSnapshot(widget, WIDGET_SNAPSHOT_TIMEOUT_MS, true, null, true, true),
        pixels = snapshot?.image?.naturalWidth || snapshot?.image?.width;
      if (!pixels) throw Error(t("widgetExportFailed"));
      const blob = await PenEchoPdf.fromImage(snapshot.image, { title:widget.title || "", pointsPerPixel:snapshot.contentWidth > 0 ? PenEchoPdf.POINTS_PER_CSS_PIXEL * snapshot.contentWidth / pixels : undefined });
      PenEchoPdf.save(blob, PenEchoPdf.filename(widget.title, "penecho-widget"));
      setStatusKey("pdfDownloaded");
      return true;
    } catch (error) {
      setStatus(`${t("pdfFailed")}: ${String(error?.message || error)}`);
      return false;
    } finally {
      widget.pdfBusy = false;
      syncObjectChrome();
    }
  }
  async function downloadWidgetImage(widget) {
    if (!widget || widget.downloadBusy) return false;
    widget.downloadBusy = true;
    syncObjectChrome();
    setStatusKey("widgetDownloading");
    try {
      const snapshot = await requestWidgetSnapshot(widget, WIDGET_SNAPSHOT_TIMEOUT_MS, true, null, true, true);
      if (!snapshot.dataUrl?.startsWith("data:image/png;base64,")) throw Error(t("widgetExportFailed"));
      // Full-content PNGs can be tens of megabytes. Download a Blob URL rather
      // than navigating to a data: URL, which browsers may truncate or refuse.
      const url = URL.createObjectURL(dataUrlBlob(snapshot.dataUrl)),
        link = document.createElement("a");
      link.href = url;
      link.download = widgetImageFilename(widget);
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      setStatusKey("widgetDownloaded");
      return true;
    } catch (error) {
      setStatus(`${t("widgetDownloadFailed")}: ${String(error?.message || error)}`);
      return false;
    } finally {
      widget.downloadBusy = false;
      syncObjectChrome();
    }
  }
  function widgetEditContext(widget, instructionMode, options) {
    options ||= {};
    const sourceMirrorsHtml = widgetUsesHtmlCopySource(widget),
      // Note cards are host-rendered: send the note source with its pictures
      // replaced by short references, never the generated HTML.
      noteSource = typeof noteCardWidget === "function" && noteCardWidget(widget) ? noteCardStripMedia(widget.copyText).source : null,
      instruction = typeof options.instruction === "string" ? options.instruction.trim().slice(0, 600) : "",
      actionId = typeof options.actionId === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(options.actionId) ? options.actionId : "";
    return {
      ...(instruction ? { instruction } : {}),
      ...(actionId ? { actionId } : {}),
      mode:"replace",
      widgetType:widget.widgetType,
      pluginId:widget.pluginId,
      title:widget.title,
      refreshSeconds:widget.refreshSeconds,
      instructionMode,
      box:widgetBox(widget),
      ...(widget.diagramKind ? { diagramKind:widget.diagramKind } : {}),
      ...(widget.sourceFormat ? { sourceFormat:widget.sourceFormat } : {}),
      ...(widget.frameworkVersion ? { frameworkVersion:widget.frameworkVersion } : {}),
      ...(widget.widgetAnimation ? { widgetAnimation:widget.widgetAnimation } : {}),
      ...(widget.widgetType === "diagram_source" ? { source:widget.source } : { html:noteSource !== null ? "<!-- PenEcho renders this note card from its note source. -->" : widget.html }),
      ...(noteSource !== null ? { source:noteSource, copyLabel:widget.copyLabel } : sourceMirrorsHtml ? { sourceMirrorsHtml:true } : widget.widgetType !== "diagram_source" && widget.copyText ? { source:widget.copyText, copyLabel:widget.copyLabel } : {}),
      ...(widget.widgetType === "html_widget" && widget.runtimeDiagnostics?.errors?.length ? { runtimeDiagnostics:widget.runtimeDiagnostics } : {}),
      ...(widget.widgetType === "html_widget" && widget.sourceFormat === VISUAL_EXPLAINER_SOURCE_FORMAT && widget.visualDiagnostics ? { visualDiagnostics:structuredClone(widget.visualDiagnostics) } : {}),
    };
  }
  function requestWidgetRefinement(widget, instructionMode, options) {
    options ||= {};
    if (!widget || activeWidgetRefinement() || assistAgent.preparing || !["pen", "hand", "select"].includes(state.mode) || !state.widgets.includes(widget) || widget.hiddenForReplacement || state.pendingWidget || state.pendingWidgetReplacement) return false;
    clearTimeout(state.timer);
    state.timer = 0;
    clearWidgetRefineCandidate();
    supersedeActiveAI("widget-refine");
    const refineInputBox = state.dirty ? { ...state.dirty } : null,
      effectiveInstructionMode = refineInputBox ? "canvas-dirty" : instructionMode,
      targetBox = widgetBox(widget),
      thinkingBox = unionLocalBounds(targetBox, refineInputBox),
      // The nearby marks choose this Widget; all pending Canvas input supplies
      // its modification instructions, including input outside the viewport.
      margin = Math.max(48, Math.min(160, 96 / state.scale)),
      captureRegion = {
        x:thinkingBox.x - margin, y:thinkingBox.y - margin,
        w:thinkingBox.w + margin * 2, h:thinkingBox.h + margin * 2,
      };
    const route = window.PENECHO_SMART_SUGGEST.widgetRefineRoute(widget, options);
    debug("widget-refine-route", { widgetId:widget.id, actionId:options.actionId || "apply_marks", ...route });
    if (route.executor === "sidebar_task") {
      const variant = route.reason === "widget-variant";
      if (projectLinesCanAsk()) {
        const instruction = options.instruction || (refineInputBox
          ? "Apply all pending user content in the captured dirty region as modification instructions for this widget, including distant handwriting, text and images. Update only this widget."
          : "Refine this widget for readability and correct visible defects, preserving its content and established style.");
        return assistSaveSidebarTask({
          widget, box:variant ? targetBox : thinkingBox,
          ...(variant ? { variant:true } : { refinement:{ instructionMode:effectiveInstructionMode } }),
        }, instruction);
      }
      // On a Canvas without a project sidebar, a variant creates a new Widget.
      if (variant) {
        void requestAI("plot", null, { suggestion:options.actionId, captureRegion:targetBox, captureWholeInput:true,
          attentionBox:targetBox, focusAttention:true, fromSuggestBar:true });
        return true;
      }
    }
    setStatusKey("widgetRefining");
    void requestAI("answer", null, {
      captureCurrentViewport:true,
      captureWholeInput:Boolean(refineInputBox),
      captureRegion,
      thinkingBox,
      widgetEditTarget:widget,
      widgetEditContext:widgetEditContext(widget, effectiveInstructionMode, options),
      attentionBox:refineInputBox || targetBox,
    });
    return true;
  }
  const WIDGET_COPY_ICON_FEEDBACK_MS = 2000;
