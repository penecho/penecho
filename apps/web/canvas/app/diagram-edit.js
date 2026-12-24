  // Workflow, sequence and architecture diagrams edit their own JSON source.
  // The diagram sends the new source up; the Canvas writes it into widget.html
  // as one undoable change. Keep diagramSourceText/diagramSourceHash identical
  // to packages/diagrams/editor/edit.mjs (test/diagrams/diagram-edit-save.test.js compares them).
  const DIAGRAM_EDIT_KINDS = ["workflow", "sequence", "architecture"];
  function diagramSourceText(source) {
    return JSON.stringify(source).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  }
  function diagramSourceHash(text) {
    let hash = 0x811c9dc5;
    const value = String(text).replace(/\r\n?/g, "\n");
    for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
    return hash.toString(16).padStart(8, "0");
  }
  function canvasDiagramEditable(widget) {
    if (!widget || !canvasWidgetInteractive(widget) || widget.pending || widget.mcpEphemeral || widget.hiddenForReplacement) return false;
    if (typeof state !== "undefined" && state.viewMode) return false;
    if (typeof PENECHO_CONFIG !== "undefined" && PENECHO_CONFIG?.runtime === "viewer") return false;
    if (typeof liveCanvasActive === "function" && liveCanvasActive() && !(typeof liveCanvasCanEdit === "function" && liveCanvasCanEdit())) return false;
    return true;
  }
  function diagramSourceShapeOk(kind, source) {
    if (!source || typeof source !== "object" || Array.isArray(source) || source.version !== 1) return false;
    return kind === "sequence" ? Array.isArray(source.participants) && Array.isArray(source.messages) : Array.isArray(source.nodes) && Array.isArray(source.edges);
  }
  function replaceDiagramSource(html, kind, index, baseHash, source) {
    if (!DIAGRAM_EDIT_KINDS.includes(kind) || typeof html !== "string") return { code:"invalid" };
    if (!diagramSourceShapeOk(kind, source)) return { code:"invalid" };
    const text = diagramSourceText(source);
    if (text.length > 60000) return { code:"tooLarge" };
    const pattern = new RegExp(`(<script\\b[^>]*\\bdata-${kind}-source\\b[^>]*>)([\\s\\S]*?)(<\\/script\\s*>)`, "gi"),
      matches = [...html.matchAll(pattern)];
    let match = matches[index] && diagramSourceHash(matches[index][2]) === baseHash ? matches[index] : null;
    if (!match) {
      const same = matches.filter(item => diagramSourceHash(item[2]) === baseHash);
      if (same.length === 1) match = same[0];
    }
    if (!match) return { code:"stale" };
    const next = html.slice(0, match.index) + match[1] + text + match[3] + html.slice(match.index + match[0].length);
    if (next.length > MAX_WIDGET_HTML_LENGTH) return { code:"tooLarge" };
    return { html:next };
  }
  function diagramWidgetMessage(widget, message) {
    if (message?.type !== "penecho-diagram-change" || !DIAGRAM_EDIT_KINDS.includes(message.kind) || !Number.isInteger(message.index)
      || message.index < 0 || message.index > 31 || !Number.isInteger(message.revision) || message.revision < 1) return;
    const reply = (ok, code) => widget.frame?.contentWindow?.postMessage({ type:"penecho-diagram-saved", kind:message.kind, index:message.index,
      revision:message.revision, ok, ...(code ? { code } : {}) }, widget.hostOrigin || location.origin);
    if (!canvasDiagramEditable(widget)) { reply(false, "notEditable"); return; }
    if (typeof message.baseHash !== "string" || !/^[0-9a-f]{8}$/.test(message.baseHash)) { reply(false, "invalid"); return; }
    const result = replaceDiagramSource(widget.html, message.kind, message.index, message.baseHash, message.source);
    if (result.code) { reply(false, result.code); return; }
    if (result.html !== widget.html) {
      recordWidgetsBefore();
      widget.html = result.html; widget.contentVersion++; widget.snapshotDataUrl = "";
      state.userRevision++; state.autoEligible = false;
      saveUserCanvasChange(); requestRender();
    }
    reply(true);
  }
