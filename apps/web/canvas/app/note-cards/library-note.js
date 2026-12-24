// One saved note: shared, downloaded, forgotten.
  async function noteLibraryShareEntry(entry) {
    if (noteCards.sharing) return;
    noteCards.sharing = true;
    const panel = noteCards.panel;
    try {
      if (!window.PenEchoCommunityUI) throw Error(noteCopy("Sharing is unavailable. Please reload and try again.", "分享暂不可用，请刷新后重试。"));
      // Resolve the owning Canvas before dispatching the existing Widget action.
      // Widget ids are local to each Canvas and may collide across documents.
      if (entry.documentId !== canvasDocumentsCurrent().id) {
        if (canvasDocuments.records.has(entry.documentId)) await canvasDocumentsShow(entry.documentId);
        else if (entry.locator?.id && entry.locator?.location) await requestCanvasTransition({ type:"load", id:entry.locator.id, location:entry.locator.location });
        else throw Error(noteCopy("The source canvas is unavailable. Add this note to the current canvas, then share it.", "原画布已不可用。请先将这份笔记添加到当前画布，再分享。"));
      }
      if (entry.documentId !== canvasDocumentsCurrent().id) return;
      const matches = (state.widgets || []).filter(widget => noteCardWidget(widget) && noteLibraryId(entry.documentId, widget.id) === entry.id),
        widget = matches.find(item => item.id === entry.objectId) || matches[0];
      if (!widget) throw Error(noteCopy("The original note is no longer on its canvas. Add the library copy to the current canvas, then share it.", "原笔记已不在画布中。请先将资料库副本添加到当前画布，再分享。"));
      closeNoteLibrary({ library:true });
      // The title and kind only label the share dialog; the Widget id selects what is shared.
      window.dispatchEvent(new CustomEvent("penecho:community-widget-action", { detail:{ action:"share", widgetId:widget.id, title:String(entry.note?.title || ""), noteKind:entry.note?.style === "card" ? "card" : "note" } }));
    } catch (error) {
      const message = String(error?.message || error);
      if (noteCards.panel === panel && panel) panel.status.textContent = message;
      setStatus(message);
    } finally { noteCards.sharing = false; }
  }
  // Open above either maximized surface, outside the scaled card iframe.
  function noteImageOpen(note, index) {
    if (!note || !Number.isInteger(index) || index < 0) return;
    const block = note.blocks.filter(block => ["ink", "image"].includes(block.type) && block.src)[index];
    if (!block) return;
    document.querySelector(".note-image-viewer")?.close();
    const dialog = document.createElement("dialog"), header = document.createElement("div"), title = document.createElement("span"),
      controls = document.createElement("div"), stage = document.createElement("div"), surface = document.createElement("div"), image = document.createElement("img"), trigger = document.activeElement;
    let zoom = 1, autoFit = true;
    dialog.className = "note-image-viewer";
    title.textContent = block.alt || block.caption || noteCopy("Original image", "原始图片");
    dialog.setAttribute("aria-label", title.textContent);
    header.className = "note-library-header"; controls.className = "note-image-controls";
    stage.className = "note-image-stage"; surface.className = "note-image-surface";
    image.alt = block.alt || title.textContent; image.referrerPolicy = "no-referrer";
    const fitZoom = () => Math.min(1, Math.max(1, stage.clientWidth - 48) / image.naturalWidth, Math.max(1, stage.clientHeight - 48) / image.naturalHeight);
    const setZoom = (value, fitted = false) => {
      if (!image.naturalWidth) return;
      autoFit = fitted;
      zoom = Math.max(fitZoom(), Math.min(8, value));
      image.style.width = `${image.naturalWidth * zoom}px`;
      image.style.height = `${image.naturalHeight * zoom}px`;
      label.textContent = `${Math.round(zoom * 100)}%`;
    };
    const fit = () => { setZoom(fitZoom(), true); stage.scrollTo(0, 0); };
    const label = document.createElement("span"); label.className = "note-image-zoom"; label.setAttribute("aria-live", "polite");
    controls.append(noteChip("", "−", "note-chip", () => setZoom(zoom / 1.5), noteCopy("Zoom out", "缩小")), label,
      noteChip("", "+", "note-chip", () => setZoom(zoom * 1.5), noteCopy("Zoom in", "放大")),
      noteChip("100%", "", "note-chip", () => setZoom(1), noteCopy("Actual size", "原始大小")),
      noteChip(noteCopy("Fit", "适应窗口"), "", "note-chip", fit),
      noteChip("", "×", "note-library-close", () => dialog.close(), noteCopy("Close", "关闭")));
    header.append(title, controls); surface.append(image); stage.append(surface); dialog.append(header, stage);
    image.addEventListener("load", fit, {once:true});
    image.addEventListener("error", () => { label.textContent = noteCopy("Image unavailable", "图片加载失败"); }, {once:true});
    dialog.addEventListener("keydown", event => event.stopPropagation());
    const observer = new ResizeObserver(() => { if (image.naturalWidth) autoFit ? fit() : setZoom(zoom); }); observer.observe(stage);
    dialog.addEventListener("close", () => { observer.disconnect(); dialog.remove(); trigger?.focus(); }, {once:true});
    document.body.append(dialog); dialog.showModal(); image.src = block.src;
  }
  function noteLibraryReadEntry(entry) {
    noteCards.reader?.close();
    const dialog = document.createElement("dialog"), header = document.createElement("div"), title = document.createElement("span"), body = document.createElement("div"), frame = document.createElement("iframe"), trigger = document.activeElement;
    dialog.className = "note-reader"; dialog.setAttribute("aria-label",entry.note.title);
    header.className = "note-library-header"; title.textContent = entry.note.title;
    header.append(title, noteChip(noteCopy("Close", "关闭"), "×", "note-library-close", () => dialog.close()));
    body.className = "note-reader-body"; frame.title = entry.note.title; frame.setAttribute("sandbox","allow-scripts allow-same-origin");
    const hostUrl = widgetHostUrl({id:"general",connect:[]}), hostOrigin = new URL(hostUrl).origin;
    const receive = event => {
      if(event.source!==frame.contentWindow || event.origin!==hostOrigin)return;
      if(event.data?.type==="penecho-widget-host-ready") {
        frame.contentWindow.postMessage({type:"penecho-widget-init",html:noteCardDocument(entry.note),title:entry.note.title,sourceFormat:noteCardRuntime().FORMAT,language:state.language},hostOrigin);
        frame.contentWindow.postMessage({type:"penecho-widget-state",maximized:true,selected:false,interactive:true,active:true,scaleX:1,scaleY:1},hostOrigin);
      } else if(event.data?.type==="penecho-widget-capture-ready")dialog.dataset.ready="true";
      else if(event.data?.type==="penecho-note-image-open")noteImageOpen(entry.note,event.data.index);
    };
    window.addEventListener("message",receive);frame.src=hostUrl;body.append(frame); dialog.append(header,body);
    const fit = () => { const scale = Math.min(body.clientWidth/900,body.clientHeight/1200); frame.style.transform = `translate(-50%, -50%) scale(${scale})`; };
    const observer = new ResizeObserver(fit); observer.observe(body);
    dialog.addEventListener("close", () => { observer.disconnect(); window.removeEventListener("message",receive); dialog.remove(); if (noteCards.reader === dialog) noteCards.reader = null; trigger?.focus(); }, {once:true});
    dialog.addEventListener("keydown", event => event.stopPropagation());
    document.body.append(dialog); noteCards.reader = dialog; dialog.showModal(); fit();
  }
  // Renders the library copy, so notes whose canvas is closed download too.
  async function noteLibraryDownloadPdf(entry, button = null) {
    if (noteCards.pdfBusy || !entry?.note) return false;
    noteCards.pdfBusy = true;
    if (button) button.disabled = true;
    const panel = noteCards.panel;
    setStatusKey("pdfPreparing");
    try {
      const snapshot = await noteCardPdfSnapshot(structuredClone(entry.note)), pixels = snapshot.image.naturalWidth || snapshot.image.width,
        blob = await PenEchoPdf.fromImage(snapshot.image, { title:entry.note.title || "", pointsPerPixel:PenEchoPdf.POINTS_PER_CSS_PIXEL * snapshot.contentWidth / pixels });
      PenEchoPdf.save(blob, PenEchoPdf.filename(entry.note.title, "penecho-note"));
      setStatusKey("pdfDownloaded");
      return true;
    } catch (error) {
      const message = `${t("pdfFailed")}: ${String(error?.message || error)}`;
      if (noteCards.panel === panel && panel) panel.status.textContent = message;
      setStatus(message);
      return false;
    } finally {
      noteCards.pdfBusy = false;
      if (button) button.disabled = false;
    }
  }
  function noteLibraryRequestForget(entry) {
    if (document.querySelector(".note-remove-dialog")) return;
    const dialog = document.createElement("dialog"), form = document.createElement("form"), icon = document.createElement("div"), copy = document.createElement("div"), title = document.createElement("h2"), description = document.createElement("p"), actions = document.createElement("div"), trigger = document.activeElement, accountId = noteCards.accountId;
    dialog.className = "studio-session-delete-dialog history-delete-dialog note-remove-dialog";
    dialog.setAttribute("role", "alertdialog"); dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "noteRemoveTitle"); dialog.setAttribute("aria-describedby", "noteRemoveDescription");
    Object.assign(dialog.dataset, {peSurface:"alert", peSize:"s", peLayout:"single", pePresentation:"modal", peMaterial:"opaque", peState:"default"});
    form.method = "dialog"; copy.className = "studio-session-delete-copy"; actions.className = "studio-session-delete-actions";
    icon.className = "studio-session-delete-icon"; icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    title.id = "noteRemoveTitle"; title.textContent = noteCopy("Remove from Notes & Cards?", "从 Notes & Cards 移除？");
    description.id = "noteRemoveDescription"; description.textContent = noteCopy(`“${entry.note.title}” will be removed from Notes & Cards. The original card will stay on its canvas.`, `“${entry.note.title}”将从 Notes & Cards 移除。原画布中的卡片会保留。`);
    const cancel = document.createElement("button"), confirm = document.createElement("button");
    confirm.className = "danger";
    for (const [button, value, label, style] of [[cancel, "cancel", noteCopy("Cancel", "取消"), "secondary"], [confirm, "remove", noteCopy("Remove", "移除"), "danger-primary"]]) {
      button.type = "submit"; button.value = value; button.textContent = label; button.dataset.peButton = style; button.dataset.peDensity = "standard"; actions.append(button);
    }
    copy.append(title, description); form.append(icon, copy, actions); dialog.append(form);
    dialog.addEventListener("keydown", event => event.stopPropagation());
    dialog.addEventListener("close", () => {
      dialog.remove();
      const current = noteCards.accountId === accountId && noteCards.entries?.find(item => item.id === entry.id && item.saved !== false);
      if (dialog.returnValue === "remove" && current) noteLibraryForget(current);
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
      else (noteCards.panel?.detail.querySelector(".note-detail-remove") || noteCards.panel?.grid.querySelector(".note-tile") || noteCards.panel?.input)?.focus({preventScroll:true});
    }, {once:true});
    document.body.append(dialog); dialog.showModal(); cancel.focus({preventScroll:true});
  }
  function noteLibraryForget(entry) {
    entry.saved = false;
    entry.updatedAt = Date.now();
    noteLibraryPut(entry);
    if (noteCards.panel) noteCards.panel.selectedId = "";
    noteLibraryRender();
  }
  function noteLibraryAddCategory() {
    const panel = noteCards.panel;
    const target = panel?.categorySidebar || panel?.filters;
    if (!target || target.querySelector(".note-category-form")) return;
    if (noteCards.review) noteReviewStop();
    const form = document.createElement("form"), name = document.createElement("input"), color = document.createElement("input"), look = document.createElement("select"), save = document.createElement("button");
    form.className = "note-category-form";
    name.type = "text";
    name.maxLength = 32;
    name.required = true;
    name.placeholder = noteCopy("New category", "新分类");
    name.setAttribute("aria-label", name.placeholder);
    color.type = "color";
    color.setAttribute("aria-label", noteCopy("Category color", "分类颜色"));
    look.setAttribute("aria-label", noteCopy("Card style", "卡片样式"));
    color.value = ["#0ea5e9", "#8b5cf6", "#f43f5e", "#84cc16", "#f59e0b"][noteCategories().length % 5];
    for (const [value, en, zh] of [["card", "Knowledge card", "知识卡片"], ["note", "Work note", "工作笔记"]]) { const option = document.createElement("option"); option.value = value; option.textContent = noteCopy(en, zh); look.append(option); }
    save.type = "submit";
    save.textContent = noteCopy("Add", "添加");
    const cancel = noteChip(noteCopy("Cancel", "取消"), "", "", () => form.remove());
    form.append(name, color, look, save, cancel);
    form.addEventListener("submit", event => { event.preventDefault(); const added = addNoteCategory(name.value.trim(), color.value, look.value); if (added) { panel.category = added.id; form.remove(); noteLibraryRender(); } });
    target.append(form);
    name.focus();
  }
  async function openNoteLibraryEntry(entry) {
    try {
      if (entry.documentId !== canvasDocumentsCurrent().id) {
        if (canvasDocuments.records.has(entry.documentId)) await canvasDocumentsShow(entry.documentId);
        else if (entry.locator?.id && entry.locator?.location) await requestCanvasTransition({ type:"load", id:entry.locator.id, location:entry.locator.location });
        else throw Error(noteCopy("That canvas is not open or saved anymore.", "该画布已关闭且未保存。"));
      }
      if (canvasDocumentsCurrent().id !== entry.documentId) return;
      const widget = (state.widgets || []).find(item => item.id === entry.objectId && noteCardWidget(item)), box = widget ? widgetBox(widget) : entry.box;
      closeNoteLibrary({ library:true });
      if (!box) return;
      canvasAgentFrameRegion(box, 120);
      if (typeof updateCoordinates === "function") updateCoordinates();
      if (typeof showCanvasIndexHighlight === "function") showCanvasIndexHighlight(box);
    } catch (error) { setStatus(String(error?.message || error)); }
  }
