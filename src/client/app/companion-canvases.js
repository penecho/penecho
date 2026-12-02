  // Companion navigation selects a target for the next MCP attachment. It never
  // retargets an existing session or treats a background document show as consent.
  const companionCanvases = { status:null, busy:false, error:"", refresh:null, signature:"", timer:0, statusTimer:0 };
  function companionCanvasesEnabled() {
    return CANVAS_COMPANION_REQUESTED && Boolean(window.PENECHO_CONFIG?.browserDraftId);
  }
  function companionCanvasesCopy(en, zh) { return state.language === "zh" ? zh : en; }
  async function companionCanvasesRequest(path, body, timeoutMs = 12000) {
    const response = await fetch(`/api/v1/mcp/workspaces/${encodeURIComponent(window.PENECHO_CONFIG.browserDraftId)}/${path}`, {
      method:body ? "POST" : "GET", credentials:"same-origin", cache:"no-store",
      headers:body ? { "Content-Type":"application/json" } : {},
      ...(body ? { body:JSON.stringify(body) } : {}), signal:AbortSignal.timeout(timeoutMs),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.message || companionCanvasesCopy("Could not connect to this Canvas. Try again.", "暂时无法连接此画布，请重试。")), { code:result.error });
    return result;
  }
  async function companionCanvasesRefresh() {
    if (!companionCanvasesEnabled()) return;
    if (companionCanvases.refresh) return companionCanvases.refresh;
    companionCanvases.refresh = companionCanvasesRequest("documents").then(status => {
      companionCanvases.status = status;
      return status;
    }).finally(() => { companionCanvases.refresh = null; renderCompanionCanvases(); });
    return companionCanvases.refresh;
  }
  function companionCanvasesChanged() {
    if (!companionCanvasesEnabled()) return;
    renderCompanionCanvases();
    const signature = JSON.stringify([Boolean(mcpRuntime.ready), canvasDocumentsCatalog().map(doc => [doc.documentId, doc.title])]);
    if (signature === companionCanvases.signature) return;
    companionCanvases.signature = signature;
    clearTimeout(companionCanvases.timer);
    if (mcpRuntime.ready && !companionCanvases.busy) companionCanvases.timer = setTimeout(() => {
      void companionCanvasesRefresh().catch(error => { companionCanvases.error = error.message; renderCompanionCanvases(); });
    }, 150);
  }
  async function companionCanvasesSelect(documentId) {
    // Wait only for the just-published catalog; never substitute another doc.
    let status;
    mcpPublishCanvasCatalog(true);
    for (let attempt = 0; attempt < 5; attempt++) {
      status = await companionCanvasesRefresh();
      if (status?.canvases.some(doc => doc.documentId === documentId)) break;
      if (attempt === 4) throw Error(companionCanvasesCopy("This Canvas is kept here, but MCP is still reconnecting. Select it again once connected.", "画布已保留，但 MCP 仍在连接。连接后请再次选择。"));
      await new Promise(resolve => setTimeout(resolve, 200 * (attempt + 1)));
    }
    companionCanvases.status = await companionCanvasesRequest("selection", {
      documentId, expectedRevision:status.selectionRevision, requestId:crypto.randomUUID(),
    });
  }
  async function companionCanvasesChoose(documentId, { create = false } = {}) {
    if (!companionCanvasesEnabled() || companionCanvases.busy) return;
    companionCanvases.busy = true; companionCanvases.error = ""; renderCompanionCanvases();
    try {
      // A window whose connection moved to another window still opens its
      // Canvases; agents follow the selection made in the connected window.
      const elsewhere = mcpRuntime.connectionNotice === "workspaceReplaced";
      // Establish the original binding before creating the next document.
      const status = elsewhere ? null : await companionCanvasesRefresh();
      if (!elsewhere && !status?.canvases.length) throw Error(companionCanvasesCopy("Wait for MCP to connect, then try again.", "请等待 MCP 连接完成后重试。"));
      if (create) {
        const previous = canvasDocuments.activeId;
        await openNewCanvasDialog();
        documentId = canvasDocuments.activeId;
        if (!documentId || documentId === previous) return;
        const title = companionCanvasesCopy(`Canvas ${canvasDocuments.records.size}`, `画布 ${canvasDocuments.records.size}`);
        applyCurrentCanvasGeneratedName(title);
        canvasDocumentsRender();
      } else await canvasDocumentsShow(documentId);
      await window.PenEchoBrowserDraft.flush();
      if (!elsewhere) await companionCanvasesSelect(documentId);
      document.getElementById("companionCanvasMenu")?.hidePopover();
      selectCanvasToolMode("hand");
      if (!elsewhere) {
        const notice = companionCanvasesCopy("MCP target switched. Existing sessions stay on their original canvases.", "已切换 MCP 目标，已有会话仍保留在各自的画布。");
        if (companionCanvases.statusTimer && typeof clearTimeout === "function") clearTimeout(companionCanvases.statusTimer);
        setStatus(notice);
        if (typeof setTimeout === "function") companionCanvases.statusTimer = setTimeout(() => {
          companionCanvases.statusTimer = 0;
          const statusNode = document.getElementById("status");
          if (statusNode?.textContent === notice && !statusNode.dataset?.statusKey && typeof setStatusKey === "function") setStatusKey("ready");
        }, 4000);
      }
    } catch (error) {
      companionCanvases.error = String(error.message || error);
      // The new document is retained even if its connection update fails.
      document.getElementById("companionCanvasMenu")?.showPopover();
    } finally { companionCanvases.busy = false; renderCompanionCanvases(); }
  }
  function syncCompanionUnifiedMcpPill() {
    if (!companionCanvasesEnabled() || !canvasCompanionMinimal()) return;
    const headerPill = document.getElementById("headerMcpPill"), hName = document.getElementById("headerMcpName"), hState = document.getElementById("headerMcpState");
    if (!headerPill) return;
    const current = canvasDocuments.activeId, selected = companionCanvases.status?.selectedDocumentId;
    const docs = canvasDocumentsCatalog(), selectedDoc = docs.find(doc => doc.documentId === selected);
    const matches = !selected || selected === current;
    const suffix = mcpRuntime.connectionNotice === "workspaceReplaced" ? companionCanvasesCopy("Other window", "其他窗口")
      : !mcpRuntime.ready ? companionCanvasesCopy("Reconnecting", "连接中")
      : matches ? companionCanvasesCopy("This canvas", "当前画布")
      : `→ ${selectedDoc?.title || companionCanvasesCopy("Other canvas", "其他画布")}`;
    headerPill.hidden = false;
    headerPill.dataset.matches = String(mcpRuntime.connectionNotice === "workspaceReplaced" || !mcpRuntime.ready ? true : matches);
    if (hName) hName.textContent = mcpRuntime.activeMutation ? mcpRuntime.activeMutation : "MCP";
    if (hState) hState.textContent = suffix;
    const fullTitle = `MCP · ${suffix}`;
    headerPill.title = fullTitle;
    headerPill.setAttribute("aria-label", fullTitle);
  }
  function renderCompanionCanvases() {
    if (!companionCanvasesEnabled()) return;
    const menu = document.getElementById("companionCanvasMenu"), list = document.getElementById("companionCanvasList"),
      target = document.getElementById("companionCanvasTarget"), current = canvasDocuments.activeId,
      selected = companionCanvases.status?.selectedDocumentId,
      docs = canvasDocumentsCatalog(), selectedDoc = docs.find(doc => doc.documentId === selected),
      disabled = companionCanvases.busy || canvasDocuments.switching;
    if (!menu || !list || !target) return;
    const railNew = document.getElementById("companionCanvasNew");
    if (railNew) {
      railNew.disabled = disabled;
      railNew.title = companionCanvasesCopy("New Canvas and MCP target", "新建画布并设为 MCP 目标");
      railNew.setAttribute("aria-label", companionCanvasesCopy("New canvas", "新建画布"));
    }
    const railSwitch = document.getElementById("companionCanvasSwitch");
    if (railSwitch) railSwitch.setAttribute("aria-label", companionCanvasesCopy(`Switch canvas (${docs.length})`, `切换画布（${docs.length}）`));
    target.hidden = !canvasCompanionMinimal();
    target.textContent = mcpRuntime.connectionNotice === "workspaceReplaced" ? companionCanvasesCopy("MCP · Other window", "MCP · 其他窗口")
      : !mcpRuntime.ready ? companionCanvasesCopy("MCP · Reconnecting", "MCP · 连接中")
      : selected === current ? companionCanvasesCopy("MCP · This canvas", "MCP · 当前画布")
      : `MCP → ${selectedDoc?.title || companionCanvasesCopy("Choose canvas", "选择画布")}`;
    target.title = selectedDoc ? `MCP → ${selectedDoc.title}` : target.textContent;
    target.dataset.matches = String(selected === current);
    syncCompanionUnifiedMcpPill();
    renderCompanionTabs(docs, current, disabled);
    document.getElementById("companionCanvasMenuTitle").textContent = companionCanvasesCopy("Canvases", "画布");
    const menuTarget = document.getElementById("companionCanvasMenuTarget");
    if (menuTarget) {
      const menuLabel = mcpRuntime.connectionNotice === "workspaceReplaced" ? companionCanvasesCopy("MCP target · Other window", "MCP 目标 · 其他窗口")
        : !mcpRuntime.ready ? companionCanvasesCopy("MCP target · Reconnecting", "MCP 目标 · 连接中")
        : selectedDoc ? companionCanvasesCopy(`Current MCP target: ${selectedDoc.title}`, `当前 MCP 目标：${selectedDoc.title}`)
        : companionCanvasesCopy("MCP target · Choose canvas", "MCP 目标 · 选择画布");
      menuTarget.textContent = menuLabel;
      menuTarget.title = menuLabel;
      menuTarget.dataset.matches = String(selected === current);
      menuTarget.hidden = false;
    }
    document.getElementById("companionCanvasMenuHelp").textContent = companionCanvasesCopy("Choose a Canvas for your next MCP request. Existing sessions keep their own Canvas.", "选择下一步 MCP 使用的画布。已有会话保留在各自的画布。");
    const error = document.getElementById("companionCanvasError");
    error.textContent = companionCanvases.error; error.hidden = !companionCanvases.error;
    const signature = JSON.stringify([docs, current, selected, disabled, state.language]);
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.replaceChildren(...docs.map(doc => {
      const button = document.createElement("button"), name = document.createElement("span"), detail = document.createElement("small");
      button.type = "button"; button.className = "companion-canvas-row"; button.dataset.documentId = doc.documentId;
      button.disabled = disabled;
      if (doc.documentId === current) button.setAttribute("aria-current", "page");
      name.textContent = doc.title; name.title = doc.title;
      detail.textContent = doc.documentId === selected ? companionCanvasesCopy("MCP target", "MCP 目标")
        : doc.active ? companionCanvasesCopy("Viewing", "正在查看") : "";
      button.append(name, detail);
      button.addEventListener("click", () => void companionCanvasesChoose(doc.documentId));
      return button;
    }));
  }
  // + opens a new Canvas, or, when the folder's project has closed Canvases,
  // a menu that also reopens one of them.
  function companionTabMenu(anchor) {
    const closed = window.PenEchoFolderProject?.closed() || [], menu = document.getElementById("companionTabMenu");
    if (!closed.length || !menu) return void companionCanvasesChoose(null, { create:true });
    const row = (text, run) => {
      const button = document.createElement("button"), name = document.createElement("span");
      button.type = "button"; button.className = "companion-canvas-row";
      name.textContent = text; name.title = text; button.append(name);
      button.addEventListener("click", () => { menu.hidePopover(); void run(); });
      return button;
    };
    menu.replaceChildren(row(companionCanvasesCopy("New canvas", "新建画布"), () => companionCanvasesChoose(null, { create:true })), document.createElement("hr"),
      ...closed.map(tab => row(tab.title, () => window.PenEchoFolderProject.reopen(tab.canvasId).catch(error => setStatus(String(error.message || error))))));
    // Strict CSP: the position goes into a stylesheet rule, not a style attribute.
    const rect = anchor.getBoundingClientRect(), position = runtimeElementStyle(menu, "companion-tab-menu");
    position?.setProperty("top", `${Math.round(rect.bottom + 4)}px`);
    menu.showPopover();
    position?.setProperty("left", `${Math.round(Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)))}px`);
  }
  // The side panel shows its Canvases as tabs; choosing one also makes it the
  // MCP target, as the Canvases menu does.
  function renderCompanionTabs(docs, current, disabled) {
    const tabs = document.getElementById("companionTabs");
    if (!tabs) return;
    // Tabs keep the order they were opened in, a folder project's own on all its
    // pages, then this page's other Canvases; the catalog lists the most recent first.
    const opened = doc => canvasDocuments.records.get(doc.documentId)?.firstSeenAt || 0, project = window.PenEchoFolderProject?.tabOrder?.() || [];
    const rank = doc => { const locator = canvasDocuments.records.get(doc.documentId)?.locator, index = locator?.location === "cloud" ? project.indexOf(locator.id) : -1; return index < 0 ? project.length : index; };
    docs = [...docs].sort((a, b) => rank(a) - rank(b) || opened(a) - opened(b) || a.documentId.localeCompare(b.documentId));
    tabs.hidden = !canvasCompanionMinimal() || !docs.length;
    tabs.setAttribute("aria-label", companionCanvasesCopy("Canvases", "画布"));
    // Buttons are kept and updated in place, so a click is never lost to a redraw.
    let add = tabs.querySelector(".companion-tab-new");
    if (!add) {
      add = document.createElement("button");
      add.type = "button"; add.className = "companion-tab companion-tab-new"; add.textContent = "+";
      add.addEventListener("click", () => companionTabMenu(add));
    }
    add.disabled = disabled;
    add.title = companionCanvasesCopy("New canvas", "新建画布"); add.setAttribute("aria-label", add.title);
    const kept = new Map([...tabs.querySelectorAll(".companion-tab-item[data-document-id]")].map(item => [item.dataset.documentId, item]));
    const order = [];
    for (const doc of docs) {
      let item = kept.get(doc.documentId), tab, close;
      if (!item) {
        item = document.createElement("span");
        item.className = "companion-tab-item"; item.dataset.documentId = doc.documentId;
        tab = document.createElement("button");
        tab.type = "button"; tab.className = "companion-tab"; tab.dataset.documentId = doc.documentId;
        tab.addEventListener("click", () => { if (tab.dataset.documentId !== canvasDocuments.activeId) void companionCanvasesChoose(tab.dataset.documentId); });
        close = document.createElement("button");
        close.type = "button"; close.className = "companion-tab-close"; close.textContent = "×";
        close.dataset.closeDocumentId = doc.documentId;
        // A folder project's pending autosave goes first, so closing asks nothing.
        // Inactive tabs close without switching away unless they have unsaved changes.
        close.addEventListener("click", () => {
          const documentId = close.dataset.closeDocumentId;
          if (!documentId) return;
          canvasDocumentsUiAction(async () => {
            await window.PenEchoFolderProject?.flush?.();
            if (documentId !== canvasDocuments.activeId) {
              const record = canvasDocuments.records.get(documentId);
              if (typeof canvasDocumentHasUnsavedChanges === "function" && canvasDocumentHasUnsavedChanges(record)) {
                await canvasDocumentsShow(documentId, null, { markSeen:false });
                return requestCanvasTransition({ type:"close", documentId });
              }
              return requestCanvasTransition({ type:"close", documentId, allowInactive:true });
            }
            return requestCanvasTransition({ type:"close", documentId });
          });
        });
        item.append(tab, close);
      } else {
        tab = item.querySelector(".companion-tab");
        close = item.querySelector(".companion-tab-close");
      }
      const isCurrent = doc.documentId === current;
      item.dataset.active = String(isCurrent);
      if (tab.textContent !== doc.title) { tab.textContent = doc.title; tab.title = doc.title; }
      tab.disabled = close.disabled = disabled;
      const closeLabel = companionCanvasesCopy(`Close ${doc.title}`, `关闭 ${doc.title}`);
      close.title = closeLabel; close.setAttribute("aria-label", closeLabel);
      if (isCurrent) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
      order.push(item);
    }
    order.push(add);
    order.forEach((node, index) => { if (tabs.children[index] !== node) tabs.insertBefore(node, tabs.children[index] || null); });
    for (const node of [...tabs.children]) if (!order.includes(node)) node.remove();
  }
  if (companionCanvasesEnabled()) {
    window.PenEchoCompanionCanvases = { changed:companionCanvasesChanged, refresh:() => void companionCanvasesRefresh().catch(() => {}), create:() => companionCanvasesChoose(null, { create:true }) };
    document.getElementById("companionCanvasNew")?.addEventListener("click", () => void window.PenEchoCompanionCanvases.create());
    document.getElementById("companionCanvasMenu")?.addEventListener("toggle", event => {
      if (event.newState === "open") void companionCanvasesRefresh().catch(error => { companionCanvases.error = error.message; renderCompanionCanvases(); });
    });
    window.addEventListener("focus", () => { if (mcpRuntime.ready) void companionCanvasesRefresh().catch(() => {}); });
    window.addEventListener("penecho:languagechange", renderCompanionCanvases);
    window.addEventListener("penecho:companion-view", renderCompanionCanvases);
  }
