// Widgets on the Canvas: saved, restored, brought in.
  function serializedWidgets() {
    return state.widgets.map((widget) => ({
      id: widget.id,
      widgetType: widget.widgetType,
      pluginId: widget.pluginId,
      x: widget.x,
      y: widget.y,
      w: widget.w,
      h: widget.h,
      contentW: widget.contentW,
      contentH: widget.contentH,
      ...(widget.fitContent ? { fitContent:true } : {}),
      ...(widget.fitContentAxes ? { fitContentAxes:widget.fitContentAxes } : {}),
      title: widget.title,
      refreshSeconds: widget.refreshSeconds,
      favoriteSourceId: widget.favoriteSourceId,
      shareSourceId: widget.shareSourceId,
      ...(widget.favorite ? { favorite:true } : {}),
      ...(widget.favoriteArtifactSha256 ? { favoriteArtifactSha256:widget.favoriteArtifactSha256 } : {}),
      ...(widget.favoriteCloudId ? { favoriteCloudId:widget.favoriteCloudId } : {}),
      ...(widget.favoriteCommunityItemId ? { favoriteCommunityItemId:widget.favoriteCommunityItemId } : {}),
      ...(widget.widgetType === "diagram_source" ? { source:widget.source } : { html:widget.html }),
      ...(widget.diagramKind ? { diagramKind:widget.diagramKind } : {}),
      ...(widget.sourceFormat ? { sourceFormat:widget.sourceFormat } : {}),
      ...(widget.frameworkVersion ? { frameworkVersion:widget.frameworkVersion } : {}),
      ...(widget.widgetAnimation ? { widgetAnimation:widget.widgetAnimation } : {}),
      ...(widget.widgetType !== "diagram_source" && widget.pluginId !== "image-search" && widget.copyText ? { copyText:widget.copyText, copyLabel:widget.copyLabel } : {}),
      ...(widget.communityOriginItemId ? { communityOriginItemId:widget.communityOriginItemId } : {}),
      ...(widget.communityRootItemId ? { communityRootItemId:widget.communityRootItemId } : {}),
      ...(widget.communityOriginName ? { communityOriginName:widget.communityOriginName } : {}),
      ...(Number.isInteger(widget.communityOriginGeneration) ? { communityOriginGeneration:widget.communityOriginGeneration } : {}),
    }));
  }
  function recordWidgetsBefore() {
    if (typeof recordDirtyHistoryBefore === "function") recordDirtyHistoryBefore();
    if (!state.widgetHistoryBefore) state.widgetHistoryBefore = serializedWidgets();
  }
  function widgetAnimationDocument(html, scene, sceneRuntime) {
    const document = sceneRuntime.documentFor(scene),
      body = document.match(/<body>\s*([\s\S]*?)\s*<\/body>/)[1],
      animation = `<section data-penecho-widget-animation style="position:relative;flex:0 0 42%;min-height:0;width:100%;box-sizing:border-box">${body}</section>`;
    // The host regenerates both views; canonical note/diagram source is retained.
    return html.replace(/<body\b[^>]*>/i, match => `${match}\n<style>body{display:flex;flex-direction:column}[data-penecho-widget-original]{position:relative;flex:1;min-height:0;width:100%;overflow:auto}</style>\n${animation}\n<div data-penecho-widget-original>`).replace(/<\/body>/i,"</div></body>");
  }
  function widgetRecord(item) {
    if (!item || typeof item !== "object" || typeof item.pluginId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.pluginId) || item.pluginId.length > 64) return null;
    // Host-rendered scenes always rebuild their document from the validated
    // scene source, whichever path (AI, Agent patch, file load) produced them.
    const sceneRuntime = typeof window === "object" ? window.PENECHO_SCENE : null,
      graphRuntime = typeof window === "object" ? window.PENECHO_SMART_SUGGEST : null,
      sceneDocument = sceneRuntime?.isSceneFormat(item.sourceFormat) && typeof item.copyText === "string"
        ? (() => { try { return sceneRuntime.documentFor(item.copyText, { title:item.title }); } catch { return ""; } })()
        : null,
      // Note cards are host-rendered too: the note source is authoritative,
      // and every card keeps the fixed portrait content frame.
      noteRuntime = typeof window === "object" ? window.PENECHO_NOTE_CARD : null,
      noteCard = Boolean(noteRuntime?.isNoteFormat(item.sourceFormat)),
      noteDocument = noteCard
        ? (() => { try { return typeof item.copyText === "string" ? noteCardDocument(item.copyText) : ""; } catch { return ""; } })()
        : null;
    if (noteCard) {
      item = { ...item, contentW:noteRuntime.CONTENT.w, contentH:noteRuntime.CONTENT.h };
      if (Number.isFinite(item.w) && item.w > 0) item.h = Math.round(item.w * noteRuntime.ASPECT);
      if (Number.isFinite(item.y) && Number.isFinite(item.h)) item.y = Math.max(0, Math.min(item.y, SIZE - item.h));
    }
    const runtime = diagramRuntime(),
      widgetType = item.widgetType === "diagram_source" || item.tool === "diagram_source" ? "diagram_source" : "html_widget",
      source = widgetType === "diagram_source" && diagramSourceFits(item.source) ? item.source : "",
      normalizedSourceFormat = widgetType === "diagram_source" && source ? runtime?.normalizeFormat(item.sourceFormat) || canonicalStoredDiagramFormat(item.sourceFormat) : "",
      baseHtml = widgetType === "diagram_source"
        ? runtime?.documentFor({ sourceFormat:normalizedSourceFormat, source, title:item.title, diagramKind:item.diagramKind }) || ""
        : noteDocument ?? sceneDocument ?? (typeof item.html === "string" ? graphRuntime?.upgradeGraphWidgetHtml?.(item.html) ?? item.html : "");
    let animationScene = null;
    if (item.widgetAnimation !== undefined && item.widgetAnimation !== null) {
      if (!noteCard && widgetType !== "diagram_source") return null;
      try { animationScene = sceneRuntime.normalize(item.widgetAnimation); } catch { return null; }
    }
    const html = animationScene ? widgetAnimationDocument(baseHtml, animationScene, sceneRuntime) : baseHtml;
    if (widgetType === "html_widget" && (!html.trim() || html.length > (noteCard ? noteRuntime.MAX_DOCUMENT_CHARS : MAX_WIDGET_HTML_LENGTH))
      || widgetType === "diagram_source" && (!source || !normalizedSourceFormat || html.length > MAX_WIDGET_HTML_LENGTH)) return null;
    if (!n(item.x) || !n(item.y) || !n(item.w, item.contentW !== undefined ? 1 : 300, SIZE) || !n(item.h, item.contentH !== undefined ? 1 : 200, SIZE) || item.x + item.w > SIZE || item.y + item.h > SIZE) return null;
    const contentW = item.contentW ?? item.w,
      contentH = item.contentH ?? item.h;
    const fittedHeight = item.fitContent === true || ["height", "resize"].includes(item.fitContentAxes);
    if (!Number.isFinite(contentW) || contentW < 300 || contentW > MAX_WIDGET_CONTENT_DIMENSION
      || !Number.isFinite(contentH) || contentH < (fittedHeight ? 1 : 200) || contentH > MAX_WIDGET_CONTENT_DIMENSION) return null;
    if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 120 || !(item.refreshSeconds === 0 || n(item.refreshSeconds, 60, 86400))) return null;
    const allowCopy = item.pluginId !== "image-search";
    const diagramKind = typeof item.diagramKind === "string" ? item.diagramKind.trim() : "",
      inferredSourceFormat = item.pluginId === "flowchart" && item.copyText && item.sourceFormat === undefined ? "mermaid" : "",
      sourceFormat = html.includes('<meta name="penecho-graph-version" content="2">') ? "penecho-graph" : typeof item.sourceFormat === "string" ? item.sourceFormat.trim() : inferredSourceFormat,
      frameworkVersion = typeof item.frameworkVersion === "string" ? item.frameworkVersion.trim() : "";
    if (diagramKind.length > 80 || sourceFormat.length > 80 || frameworkVersion.length > 120) return null;
    const copyTextLimit=sourceFormat==="penecho-visual-explainer-plan+json"?MAX_VISUAL_EXPLAINER_SOURCE_LENGTH:sourceFormat==="penecho-scene+json"?64*1024:sourceFormat==="penecho-graph"?40000:noteCard?noteRuntime.MAX_SOURCE_CHARS:MAX_WIDGET_COPY_TEXT_LENGTH;
    if (widgetType !== "diagram_source" && allowCopy && item.copyText !== undefined && (typeof item.copyText !== "string" || !item.copyText.trim() || item.copyText.length > copyTextLimit)) return null;
    if (widgetType !== "diagram_source" && allowCopy && item.copyLabel !== undefined && (typeof item.copyLabel !== "string" || !item.copyLabel.trim() || item.copyLabel.length > 80)) return null;
    const communityOriginItemId = typeof item.communityOriginItemId === "string" && /^[0-9a-f-]{36}$/i.test(item.communityOriginItemId) ? item.communityOriginItemId : null,
      communityRootItemId = typeof item.communityRootItemId === "string" && /^[0-9a-f-]{36}$/i.test(item.communityRootItemId) ? item.communityRootItemId : null,
      communityOriginName = typeof item.communityOriginName === "string" ? item.communityOriginName.trim().slice(0, 160) : "",
      communityOriginGeneration = Number.isInteger(item.communityOriginGeneration) && item.communityOriginGeneration >= 0 && item.communityOriginGeneration <= 100000 ? item.communityOriginGeneration : null;
    return {
      id: typeof item.id === "string" && /^widget-\d+$/.test(item.id) ? item.id : `widget-${state.nextWidgetId++}`,
      widgetType,
      pluginId: item.pluginId,
      x: Math.round(item.x),
      y: Math.round(item.y),
      w: Math.round(item.w),
      h: Math.round(item.h),
      contentW: Math.round(contentW),
      contentH: Math.round(contentH),
      presentationViewport: html.includes('<meta name="penecho-widget-layout" content="viewport">'),
      fitContent: item.fitContent === true,
      fitContentAxes: ["width", "height", "resize"].includes(item.fitContentAxes) ? item.fitContentAxes : null,
      title: item.title.trim(),
      refreshSeconds: Math.round(item.refreshSeconds),
      html,
      source,
      diagramKind,
      sourceFormat: widgetType === "diagram_source" ? normalizedSourceFormat : sourceFormat,
      frameworkVersion: widgetType === "diagram_source" ? runtime?.VERSION || DIAGRAM_RUNTIME_VERSION : frameworkVersion,
      ...(animationScene ? { widgetAnimation:animationScene } : {}),
      copyText: widgetType === "diagram_source" ? source : allowCopy && typeof item.copyText === "string" ? (sourceFormat === "penecho-scene+json" ? item.copyText : item.copyText.trim()) : "",
      copyLabel: widgetType === "diagram_source" ? runtime?.copyLabel(normalizedSourceFormat) || `Copy ${normalizedSourceFormat}` : allowCopy && typeof item.copyText === "string" ? String(item.copyLabel || (sourceFormat ? `Copy ${sourceFormat}` : "Copy source")).trim() : "",
      snapshotImage: null,
      snapshotDataUrl: "",
      snapshotHighResolution: false,
      snapshotPromise: null,
      snapshotPromiseHighResolution: false,
      contentVersion: 0,
      snapshotVersion: -1,
      shell: null,
      frame: null,
      hostOrigin: null,
      pending: false,
      runtimeDiagnostics: null,
      visualDiagnostics: null,
      visualDiagnosticWaiters: new Set(),
      communityOriginItemId,
      communityRootItemId,
      communityOriginName,
      communityOriginGeneration,
      shareSourceId: PRIVATE_WIDGET_FAVORITE_ID.test(String(item.shareSourceId || "")) ? item.shareSourceId : newPrivateWidgetFavoriteId(),
      favoriteSourceId: PRIVATE_WIDGET_FAVORITE_ID.test(String(item.favoriteSourceId || "")) ? item.favoriteSourceId : newPrivateWidgetFavoriteId(),
      favorite: item.favorite === true,
      favoriteArtifactSha256: /^[0-9a-f]{64}$/i.test(String(item.favoriteArtifactSha256 || "")) ? item.favoriteArtifactSha256.toLowerCase() : "",
      favoriteCloudId: PRIVATE_WIDGET_FAVORITE_ID.test(String(item.favoriteCloudId || "")) ? String(item.favoriteCloudId).toLowerCase() : null,
      favoriteCommunityItemId: PRIVATE_WIDGET_FAVORITE_ID.test(String(item.favoriteCommunityItemId || "")) ? String(item.favoriteCommunityItemId).toLowerCase() : null,
      favoriteBusy: false,
      downloadBusy: false,
    };
  }
  function restoreWidgets(items) {
    clearHandToolbarTargets("widget");
    if (activeWidgetRefinement()) supersedeActiveAI("widgets-restored");
    if (state.pendingWidget) rejectPendingWidget(AI_CANCELLED, { restoreMode:false, status:false });
    state.pendingWidgetReplacement = null;
    clearWidgetRefineCandidate();
    for (const widget of state.widgets) unmountWidget(widget);
    state.widgets = [];
    state.selectedWidgetId = null;
    state.viewerSelectedWidgetId = null;
    state.widgetEdit = null;
    state.widgetGesture = null;
    state.nextWidgetId = 1;
    for (const item of Array.isArray(items) ? items.slice(0, MAX_VISIBLE_WIDGETS) : []) {
      const widget = widgetRecord(item);
      if (!widget || state.widgets.some((existing) => existing.id === widget.id)) continue;
      const numbered = /^widget-(\d+)$/.exec(widget.id);
      if (numbered) state.nextWidgetId = Math.max(state.nextWidgetId, Number(numbered[1]) + 1);
      state.widgets.push(widget);
      if (pluginEnabled(widget.pluginId)) mountWidget(widget);
    }
  }
  async function communityWidgetArtifact(widgetId) {
    const widget = state.widgets.find((item) => item.id === widgetId);
    if (!widget) throw Error("Select a Widget on the Canvas first.");
    const serialized = serializedWidgets().find((item) => item.id === widget.id);
    if (!serialized) throw Error("This Widget could not be prepared for sharing.");
    const image = await requestWidgetSnapshot(widget, WIDGET_SNAPSHOT_TIMEOUT_MS, true),
      maximum = 2048,
      scale = Math.min(1, maximum / Math.max(1, image.naturalWidth || image.width), maximum / Math.max(1, image.naturalHeight || image.height)),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const communityImages = await communityImagesForCanvas(canvas, .82);
    canvas.width = canvas.height = 1;
    const publicWidget = { ...serialized };
    delete publicWidget.favorite;
    delete publicWidget.favoriteSourceId;
    delete publicWidget.shareSourceId;
    delete publicWidget.favoriteArtifactSha256;
    delete publicWidget.favoriteCloudId;
    delete publicWidget.favoriteCommunityItemId;
    return { format:"penecho-widget", formatVersion:1, widget:publicWidget, ...communityImages };
  }
  function setCommunityWidgetFavorite(widgetId, favorite, busy = false, artifactSha256 = undefined, reference = undefined) {
    const widget = state.widgets.find((item) => item.id === widgetId);
    if (!widget) return false;
    if (typeof favorite === "boolean") {
      widget.favorite = favorite;
      if (!favorite) {
        widget.favoriteArtifactSha256 = "";
        widget.favoriteCloudId = null;
        widget.favoriteCommunityItemId = null;
      }
      else if (/^[0-9a-f]{64}$/i.test(String(artifactSha256 || ""))) widget.favoriteArtifactSha256 = String(artifactSha256).toLowerCase();
    }
    if (reference && typeof reference === "object") {
      if (Object.hasOwn(reference, "cloudFavoriteId")) widget.favoriteCloudId = PRIVATE_WIDGET_FAVORITE_ID.test(String(reference.cloudFavoriteId || "")) ? String(reference.cloudFavoriteId).toLowerCase() : null;
      if (Object.hasOwn(reference, "communityItemId")) widget.favoriteCommunityItemId = PRIVATE_WIDGET_FAVORITE_ID.test(String(reference.communityItemId || "")) ? String(reference.communityItemId).toLowerCase() : null;
    }
    widget.favoriteBusy = busy === true;
    syncObjectChrome();
    return widget.favorite;
  }

  async function importCommunityWidgetArtifact(artifact, origin = null, options = null) {
    if (!artifact || artifact.format !== "penecho-widget" || artifact.formatVersion !== 1 || !artifact.widget) throw Error("The community Widget is invalid.");
    if (state.pendingWidget) acceptPendingWidget({ restoreMode:false });
    if (state.widgetEdit) acceptWidgetEdit();
    // Panning beyond the finite Canvas leaves no visible intersection. Use
    // the same in-bounds fallback as image imports instead of aborting.
    const visible = viewportRect() || { x:0, y:0, w:SIZE, h:SIZE }, source = { ...artifact.widget }, favoriteState = options?.favoriteState;
    delete source.id;
    // Favorite membership is private Canvas state. Never trust it from a
    // shareable artifact; only the authenticated Favorites loader may attach
    // the stable logical source identity and the current storage references.
    delete source.favorite;
    delete source.favoriteSourceId;
    delete source.shareSourceId;
    delete source.favoriteArtifactSha256;
    delete source.favoriteCloudId;
    delete source.favoriteCommunityItemId;
    if (favoriteState?.selected === true) {
      source.favorite = true;
      if (PRIVATE_WIDGET_FAVORITE_ID.test(String(favoriteState.sourceWidgetId || ""))) source.favoriteSourceId = String(favoriteState.sourceWidgetId).toLowerCase();
      if (/^[0-9a-f]{64}$/i.test(String(favoriteState.artifactSha256 || ""))) source.favoriteArtifactSha256 = String(favoriteState.artifactSha256).toLowerCase();
      if (PRIVATE_WIDGET_FAVORITE_ID.test(String(favoriteState.cloudFavoriteId || ""))) source.favoriteCloudId = String(favoriteState.cloudFavoriteId).toLowerCase();
      if (PRIVATE_WIDGET_FAVORITE_ID.test(String(favoriteState.communityItemId || ""))) source.favoriteCommunityItemId = String(favoriteState.communityItemId).toLowerCase();
    }
    // Fit the widget into the visible canvas: oversized widgets shrink
    // uniformly (content scales through the shell transform) and land centered
    // instead of spilling past the viewport edges.
    const viewerFit = options?.fitViewport === true && window.PENECHO_CONFIG?.runtime === "viewer";
    const fitScale = viewerFit ? 1 : Math.min(1, (visible.w * 0.9) / Number(source.w || 300) || 1, (visible.h * 0.9) / Number(source.h || 200) || 1);
    if (!viewerFit && fitScale > 0 && fitScale < 1) { source.w = Number(source.w || 300) * fitScale; source.h = Number(source.h || 200) * fitScale; }
    source.x = Math.max(0, Math.min(SIZE - Number(source.w || 300), visible.x + Math.max(0, (visible.w - Number(source.w || 300)) / 2)));
    source.y = Math.max(0, Math.min(SIZE - Number(source.h || 200), visible.y + Math.max(0, (visible.h - Number(source.h || 200)) / 2)));
    await enableSnapshotWidgetPlugins([source]);
    options?.assertCurrent?.();
    const widget = widgetRecord(source);
    if (!widget) throw Error("The community Widget is not compatible with this PenEcho version.");
    if (origin?.id && /^[0-9a-f-]{36}$/i.test(origin.id)) {
      widget.communityOriginItemId = origin.id;
      widget.communityRootItemId = origin.rootItemId || origin.id;
      widget.communityOriginName = String(origin.name || "").trim().slice(0, 160);
      widget.communityOriginGeneration = Number.isInteger(origin.generation) && origin.generation >= 0 ? origin.generation : 0;
    }
    recordWidgetsBefore();
    state.widgets.push(widget);
    if (pluginEnabled(widget.pluginId)) mountWidget(widget);
    if (viewerFit) {
      viewerAutoFitCanvas = false;
      viewerAutoFitWidgetId = widget.id;
      fit();
    }
    state.userRevision++;
    state.autoEligible = false;
    saveUserCanvasChange();
    requestRender();
    return { id:widget.id, title:widget.title };
  }
