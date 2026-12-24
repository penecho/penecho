// The Library: its list, choice and previews.
  function updateHistoryLibrarySummary(visibleCount, scopedCount = visibleCount) {
    const location = state.snapshotLocation,
      title = document.querySelector("#historySectionTitle"),
      summary = document.querySelector("#historySectionSummary"),
      windowSummary = document.querySelector("#historyWindowSummary"),
      select = document.querySelector("#historyProjectSelect"),
      projectName = location === "device" ? t("historyAllCanvases") : select?.selectedOptions?.[0]?.textContent || t("historyAllCanvases"),
      countText = Number.isFinite(visibleCount) ? t("historyCanvasCount").replace("{count}", String(visibleCount)) : "",
      locationText = snapshotLocationLabel(location);
    if (snapshotItemsLocation === location && Number.isFinite(scopedCount)) snapshotLocationCountCache.set(location, scopedCount);
    if (title) title.textContent = historyRecentView ? t("historyRecent") : projectName;
    updateHistoryNavigation();
    if (summary) summary.textContent = [countText, locationText].filter(Boolean).join(" · ");
    if (windowSummary) windowSummary.textContent = [locationText, projectName, countText].filter(Boolean).join(" · ");
    document.querySelectorAll(".history-location-count").forEach((node) => {
      const cachedCount = snapshotLocationCountCache.get(node.dataset.location);
      const hasLoadedCount = Number.isFinite(cachedCount);
      node.hidden = !hasLoadedCount;
      node.textContent = hasLoadedCount ? String(cachedCount) : "";
    });
  }
  function updateHistorySelectionUi(items = snapshotItemsForCurrentView()) {
    if (items === null) {
      historySelectedSnapshotId = null;
      historySelectedSnapshotLocation = null;
      historyGridSelectionActivated = false;
    }
    const selectedItem = Array.isArray(items) && historySelectedSnapshotLocation === state.snapshotLocation
      ? items.find((item) => item.id === historySelectedSnapshotId) || null
      : null,
      list = document.querySelector("#historyList"),
      grid = list?.classList.contains("grid-view") === true,
      selectedCard = selectedItem ? list?.querySelector(`.history-card[data-snapshot-id="${CSS.escape(selectedItem.id)}"]`) : null,
      visiblySelectedItem = selectedCard && (!grid || historyGridSelectionActivated) ? selectedItem : null;
    document.querySelectorAll(".history-card").forEach((card) => {
      const selected = Boolean(visiblySelectedItem && card.dataset.snapshotId === visiblySelectedItem.id);
      card.classList.toggle("selected", selected);
      card.dataset.peState = selected ? "selected" : "default";
      card.querySelector(".history-card-select")?.setAttribute("aria-pressed", String(selected));
      for (const control of card.querySelectorAll(".history-item-load, .history-more")) control.hidden = !selected;
    });
    return selectedItem;
  }
  function closeHistoryRowActions(except = null) {
    document.querySelectorAll(".history-row-actions:not([hidden])").forEach((row) => {
      if (row === except) return;
      if (row.matches(":popover-open")) row.hidePopover();
      row.hidden = true;
      row.closest(".history-card")?.querySelector(".history-more")?.setAttribute("aria-expanded", "false");
    });
  }
  function positionHistoryRowActions(row, trigger) {
    if (!row || row.hidden || !trigger) return;
    // Top-layer popovers escape both the scrolling list and the cards' paint
    // containment. Keep coordinates in CSS pixels, including page-scale zoom.
    const panelRect = row.closest("#historyPanel").getBoundingClientRect(),
      triggerRect = trigger.getBoundingClientRect(),
      scale = row.getBoundingClientRect().width / row.offsetWidth || 1,
      gutter = 8 * scale,
      topEdge = Math.max(0, panelRect.top) + gutter,
      bottomEdge = Math.min(window.innerHeight, panelRect.bottom) - gutter;
    row.style.maxHeight = `${Math.max(0, bottomEdge - topEdge) / scale}px`;
    const menuRect = row.getBoundingClientRect(),
      spaceAbove = triggerRect.top - topEdge,
      spaceBelow = bottomEdge - triggerRect.bottom,
      below = spaceBelow >= menuRect.height + gutter || spaceBelow >= spaceAbove,
      top = below ? triggerRect.bottom + gutter : triggerRect.top - menuRect.height - gutter,
      leftEdge = Math.max(0, panelRect.left) + gutter,
      rightEdge = Math.min(window.innerWidth, panelRect.right) - gutter;
    row.dataset.pePlacement = below ? "bottom" : "top";
    row.style.left = `${Math.max(leftEdge, Math.min(triggerRect.right - menuRect.width, rightEdge - menuRect.width)) / scale}px`;
    row.style.top = `${Math.max(topEdge, Math.min(top, bottomEdge - menuRect.height)) / scale}px`;
  }
  function selectHistorySnapshot(item, location = state.snapshotLocation, { focus = false } = {}) {
    if (!item || location !== state.snapshotLocation) return false;
    historySelectedSnapshotId = item.id;
    historySelectedSnapshotLocation = location;
    if (document.querySelector("#historyList")?.classList.contains("grid-view")) historyGridSelectionActivated = true;
    closeHistoryRowActions();
    updateHistorySelectionUi(snapshotItemsForCurrentView());
    if (focus) document.querySelector(`.history-card[data-snapshot-id="${CSS.escape(item.id)}"] .history-card-select`)?.focus({ preventScroll:true });
    return true;
  }
  function ensureHistorySelection(items, location = state.snapshotLocation) {
    if (!items.length) {
      updateHistorySelectionUi(null);
      return null;
    }
    const previousId = historySelectedSnapshotLocation === location ? historySelectedSnapshotId : null;
    let selected = previousId ? items.find((item) => item.id === previousId) : null;
    selected ||= items.find((item) => item.id === state.currentSnapshotId && location === state.currentSnapshotLocation) || items[0];
    if (selected.id !== previousId) historyGridSelectionActivated = false;
    historySelectedSnapshotId = selected.id;
    historySelectedSnapshotLocation = location;
    return selected;
  }
  function historyItemContentSummary(item) {
    const counts = Number.isFinite(item.tileCount)
      ? [[item.tileCount, item.tileCount === 1 ? "historySnapshotTile" : "historySnapshotTiles"]]
      : [];
    if (item.widgetCount) {
      counts.push([item.widgetCount, item.widgetCount === 1 ? "historySnapshotWidget" : "historySnapshotWidgets"]);
    }
    return counts.map(([count, key]) => `${count} ${t(key)}`).join(" · ");
  }
  function loadHistorySnapshot(item, location, button) {
    if (!item || !button || button.disabled || location !== state.snapshotLocation) return false;
    return runSnapshotLoadAction(button, () => requestLoadSnapshot(item.id, location));
  }
  function setHistoryView(view) {
    const grid = view === "grid", list = document.querySelector("#historyList"), header = document.querySelector("#historyColumnHeader"),
      main = document.querySelector(".history-library-main"),
      changed = Boolean(list) && list.classList.contains("grid-view") !== grid;
    if (changed) historyGridSelectionActivated = false;
    closeHistoryRowActions();
    list?.classList.toggle("grid-view", grid);
    if (list) list.dataset.peList = grid ? "grid" : "media-list";
    main?.classList.toggle("grid-view", grid);
    if (header) header.hidden = grid;
    document.querySelectorAll("[data-history-view]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.historyView === (grid ? "grid" : "list"))));
    localStorage.setItem(HISTORY_VIEW_STORAGE_KEY, grid ? "grid" : "list");
    updateHistorySelectionUi();
  }
  function renderStudioSnapshotLists() {
    window.PenEchoStudioNavigator?.render?.();
  }
  function revokeHistoryPreviewUrlWhenSettled(url, image) {
    const revoke = () => {
      image.removeEventListener("load", revoke);
      image.removeEventListener("error", revoke);
      URL.revokeObjectURL(url);
    };
    if (image.complete) revoke();
    else {
      image.addEventListener("load", revoke);
      image.addEventListener("error", revoke);
    }
  }
  function observeServerHistoryPreview(item, image, fallback, location = "server") {
    if (!item.hasPreview || typeof IntersectionObserver !== "function") return;
    if (!historyPreviewLoader) {
      const loader = { queue:[], active:0, controllers:new Set(), observer:null };
      const pump = () => {
        while (historyPreviewLoader === loader && loader.active < 2 && loader.queue.length) {
          const task = loader.queue.shift();
          if (!task.image.isConnected) continue;
          const controller = new AbortController();
          loader.controllers.add(controller);
          loader.active++;
          const timer = setTimeout(() => controller.abort(), 12000);
          const cloud = task.location === "cloud";
          const cloudPrefix = window.PENECHO_CONFIG?.runtime === "cloud" ? "/api/v1" : "/api/cloud";
          void fetch(cloud ? `${cloudPrefix}/canvases/${encodeURIComponent(task.item.id)}/thumbnail?revision=${encodeURIComponent(task.item.currentRevisionId || "")}` : `/api/canvases/${encodeURIComponent(task.item.id)}/preview`, {
            credentials:"same-origin", headers:authenticatedApiHeaders(), signal:controller.signal,
          }).then(async response => cloud ? (response.ok ? response.blob() : null) : snapshotApiResponse(response)).then((body) => {
            if (historyPreviewLoader !== loader || !task.image.isConnected || !body) return;
            const blob = cloud ? body : body.preview ? dataUrlBlob(body.preview) : null;
            if (!blob) return;
            task.item.preview = blob;
            const url = URL.createObjectURL(blob);
            historyPreviewUrls.set(url, task.image);
            task.image.onerror = () => {
              if (historyPreviewUrls.delete(url)) URL.revokeObjectURL(url);
              task.image.hidden = true;
              task.fallback.hidden = false;
            };
            task.image.src = url;
            task.image.hidden = false;
            task.fallback.hidden = true;
          }).catch(() => {}).finally(() => {
            clearTimeout(timer);
            loader.controllers.delete(controller);
            loader.active--;
            pump();
          });
        }
      };
      const tasks = new WeakMap();
      loader.tasks = tasks;
      loader.observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          loader.observer.unobserve(entry.target);
          const task = tasks.get(entry.target);
          if (task) loader.queue.push(task);
        }
        pump();
      });
      historyPreviewLoader = loader;
    }
    historyPreviewLoader.tasks.set(image.parentElement, { item, image, fallback, location });
    historyPreviewLoader.observer.observe(image.parentElement);
  }
  function releaseHistoryPreviewUrls() {
    const loader = historyPreviewLoader;
    historyPreviewLoader = null;
    if (loader) {
      loader.observer.disconnect();
      loader.queue.length = 0;
      for (const controller of loader.controllers) controller.abort();
    }
    const entries = [...historyPreviewUrls];
    historyPreviewUrls.clear();
    queueMicrotask(() => {
      for (const [url, image] of entries) revokeHistoryPreviewUrlWhenSettled(url, image);
    });
  }
  function cancelHistoryListRender() {
    historyPageObserver?.disconnect();
    historyListRenderGeneration++;
    if (historyListRenderFrame) cancelAnimationFrame(historyListRenderFrame);
    historyListRenderFrame = 0;
  }
  function renderSnapshotList(options) {
    const append = options?.append === true;
    const list = document.querySelector("#historyList"),
      location = state.snapshotLocation,
      scopedItems = snapshotItemsForCurrentView(),
      query = historySearchQuery(),
      filteredItems = query ? scopedItems.filter((item) => snapshotName(item).toLocaleLowerCase(state.language === "zh" ? "zh-CN" : "en").includes(query)) : scopedItems,
      items = historyPageInfo && location !== "device" ? filteredItems : historySortItems(filteredItems);
    if (!list) return;
    cancelHistoryListRender();
    if (!document.querySelector("#historyPanel")?.classList.contains("open")) {
      releaseHistoryPreviewUrls();
      list.replaceChildren();
      renderStudioSnapshotLists();
      return;
    }
    renderServerProjectUi();
    updateHistoryLibrarySummary(historyPageInfo?.total ?? items.length, historyPageInfo?.totalAll ?? snapshotItems.length);
    if (location === "cloud" && cloudHistorySignInRequired) {
      renderCloudHistorySignIn();
      updateHistoryReadControls();
      return;
    }
    const retainedError = ((location === "server" && serverSnapshotUnavailableKey) || snapshotListFailedLocation === location) && snapshotItemsLocation === location && snapshotItems.length > 0;
    if (!retainedError && ((location === "server" && serverSnapshotUnavailableKey) || snapshotListFailedLocation === location)) {
      renderSnapshotListError(location, snapshotItemsLocation === location && snapshotItems.length > 0);
      return;
    }
    if (snapshotListInProgress && snapshotItemsLocation !== location) {
      renderSnapshotListLoading(location);
      return;
    }
    if (!append) { releaseHistoryPreviewUrls(); list.replaceChildren(); }
    else { list.querySelector(".history-pagination")?.remove(); list.querySelector(".history-library-error")?.remove(); }
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = t(query ? "historyNoMatch" : (location === "server" || location === "cloud") && snapshotItems.length ? "emptyProjectHistory" : location === "server" ? "emptyServerHistory" : location === "cloud" ? "emptyCloudHistory" : "emptyDeviceHistory");
      list.append(empty);
      updateHistorySelectionUi(null);
      renderStudioSnapshotLists();
      updateHistoryPagination();
      return;
    }
    const selectedItem = ensureHistorySelection(items, location),
      renderGeneration = historyListRenderGeneration,
      locale = state.language === "zh" ? "zh-CN" : "en",
      modifiedFormatter = new Intl.DateTimeFormat(locale, { dateStyle:"short", timeStyle:"short" });

    setHistoryView(localStorage.getItem(HISTORY_VIEW_STORAGE_KEY) === "list" ? "list" : "grid");
    const appendHistoryCard = (item, fragment) => {
      const card = document.createElement("article"),
        selectButton = document.createElement("button"),
        image = document.createElement("img"),
        fallback = document.createElement("span"),
        content = document.createElement("div"),
        meta = document.createElement("div"),
        titleRow = document.createElement("div"),
        title = document.createElement("strong"),
        currentLabel = document.createElement("span"),
        rename = document.createElement("button"),
        load = document.createElement("button"),
        description = document.createElement("p"),
        gridDate = document.createElement("span"),
        footer = document.createElement("div"),
        advancedActions = document.createElement("div"),
        more = document.createElement("button"),
        remove = document.createElement("button"),
        url = item.preview instanceof Blob ? URL.createObjectURL(item.preview) : "";
      card.className = "history-card";
      card.dataset.peItem = "card-action";
      card.dataset.snapshotId = item.id;
      card.setAttribute("role", "listitem");
      const isCurrent = item.id === state.currentSnapshotId && location === state.currentSnapshotLocation;
      card.classList.toggle("current", isCurrent);
      if (isCurrent) card.setAttribute("aria-current", "true");
      const isSelected = selectedItem?.id === item.id;
      card.classList.toggle("selected", isSelected);
      card.dataset.peState = isSelected ? "selected" : "default";
      selectButton.className = "history-card-select history-preview";
      selectButton.type = "button";
      peChoice(selectButton);
      selectButton.dataset.peRegion = "media";
      selectButton.setAttribute("aria-pressed", String(isSelected));
      selectButton.setAttribute("aria-label", isCurrent ? `${snapshotName(item)} · ${t("studioNavigatorCurrent")}` : snapshotName(item));
      image.dataset.peMedia = "prompt-preview";
      image.alt = "";
      image.decoding = "async";
      fallback.dataset.peMedia = "prompt-icon";
      fallback.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4Z"/><path d="m7 15 3-3 2.5 2.5L15 12l3 3"/><circle cx="9" cy="9" r="1.2"/></svg>`;
      if (url) {
        image.src = url;
        historyPreviewUrls.set(url, image);
        fallback.hidden = true;
        image.onerror = () => {
          if (historyPreviewUrls.delete(url)) URL.revokeObjectURL(url);
          image.hidden = true;
          fallback.hidden = false;
        };
      } else image.hidden = true;
      selectButton.append(image, fallback);
      if (!url && (location === "server" || location === "cloud")) observeServerHistoryPreview(item, image, fallback, location);
      if (isCurrent) {
        currentLabel.className = "history-current-label";
        currentLabel.textContent = t("studioNavigatorCurrent");
        selectButton.append(currentLabel);
      }
      content.className = "history-card-content";
      content.dataset.peRegion = "content";
      meta.className = "history-meta";
      meta.dataset.peRegion = "copy";
      titleRow.className = "history-title-row";
      title.className = "history-card-title";
      title.dataset.peRegion = "title";
      title.textContent = snapshotName(item);
      title.title = title.textContent;
      rename.className = "history-rename";
      rename.type = "button";
      peButton(rename, "menu-item", "");
      rename.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 4.4-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"/><path d="m13.8 7.6 3 3"/></svg><span>${t("canvasRename")}</span>`;
      rename.setAttribute("aria-label", t("canvasRenameNamed").replace("{name}", title.textContent));
      rename.title = t("canvasRename");
      rename.addEventListener("click", () => {
        closeHistoryRowActions();
        beginSnapshotRename(item, location, titleRow, title, rename);
      });
      titleRow.append(title);
      load.className = "history-item-load history-load";
      load.type = "button";
      load.hidden = true;
      peButton(load, "secondary", "compact");
      load.dataset.snapshotId = item.id;
      load.textContent = t("historyOpenNow");
      load.setAttribute("aria-label", `${t("historyOpenNow")}: ${title.textContent}`);
      load.onclick = () => isCurrent ? closeHistoryPanel() : loadHistorySnapshot(item, location, load);
      const modifiedAt = item.updatedAt || item.createdAt,
        modified = modifiedFormatter.format(modifiedAt);
      const stats = document.createElement("div"),
        contentSummary = historyItemContentSummary(item);
      stats.className = "history-stats";
      for (const text of contentSummary.split(" · ").filter(Boolean)) {
        const chip = document.createElement("span");
        chip.className = "history-stat";
        chip.textContent = text;
        stats.append(chip);
      }
      description.className = "history-card-description";
      description.dataset.peRegion = "description";
      gridDate.className = "history-grid-date";
      gridDate.textContent = `${snapshotLocationLabel(location)} · ${historyModifiedLabel(modifiedAt)}`;
      gridDate.title = modified;
      description.append(gridDate, stats);
      const modifiedColumn = document.createElement("div");
      modifiedColumn.className = "history-modified";
      modifiedColumn.textContent = modified;
      more.className = "history-more";
      more.type = "button";
      more.hidden = true;
      peButton(more, "toolbar", "compact");
      more.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>`;
      more.setAttribute("aria-expanded", "false");
      more.setAttribute("aria-label", t("historyMoreActions").replace("{name}", title.textContent));
      more.title = t("historyMoreActions").replace("{name}", title.textContent);
      const actionId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, "-");
      more.id = `history-more-${actionId}`;
      more.setAttribute("aria-controls", `history-actions-${actionId}`);
      advancedActions.id = `history-actions-${actionId}`;
      advancedActions.className = "history-row-actions pe-compact-menu";
      advancedActions.dataset.peSurface = "menu";
      advancedActions.dataset.peSize = "xs";
      advancedActions.dataset.peLayout = "single";
      advancedActions.dataset.peList = "menu";
      advancedActions.dataset.peMaterial = "popover-glass";
      advancedActions.dataset.pePresentation = "anchored";
      advancedActions.dataset.peState = "default";
      advancedActions.setAttribute("aria-labelledby", more.id);
      advancedActions.setAttribute("popover", "manual");
      advancedActions.hidden = true;
      more.onclick = (event) => {
        const willOpen = advancedActions.hidden;
        closeHistoryRowActions();
        if (willOpen) {
          advancedActions.hidden = false;
          advancedActions.showPopover();
          more.setAttribute("aria-expanded", "true");
          positionHistoryRowActions(advancedActions, more);
          if (event.detail === 0) rename.focus({ preventScroll:true });
        }
      };
      more.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || advancedActions.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        closeHistoryRowActions();
      });
      advancedActions.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closeHistoryRowActions();
        more.focus({ preventScroll:true });
      });
      remove.className = "history-delete";
      remove.type = "button";
      peButton(remove, "menu-item", "");
      remove.dataset.peTone = "danger";
      remove.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg><span>${t("deleteSnapshot")}</span>`;
      remove.onclick = () => {
        closeHistoryRowActions();
        requestSnapshotDelete(item, location);
      };
      advancedActions.append(rename);
      if (location === "server" || location === "cloud") {
        const move = document.createElement("select"),
          moveGroup = document.createElement("label"),
          moveLabel = document.createElement("span");
        moveGroup.className = "history-move-group";
        moveLabel.textContent = t("canvasProjectMove");
        move.className = "history-move";
        move.dataset.peControl = "select";
        move.setAttribute("aria-label", t("canvasProjectMove"));
        move.title = t("canvasProjectMove");
        const projects = location === "cloud" ? cloudCanvasProjects : serverCanvasProjects;
        for (const project of projects) {
          const option = document.createElement("option");
          option.value = project.id;
          option.textContent = serverProjectName(project);
          move.append(option);
        }
        move.value = item.projectId || (location === "cloud" ? cloudDefaultProjectId() || "" : SERVER_DEFAULT_PROJECT_ID);
        move.onchange = () => {
          closeHistoryRowActions();
          runSnapshotAction(() => moveServerSnapshot(item.id, move.value));
        };
        moveGroup.append(moveLabel, move);
        advancedActions.append(moveGroup);
      }
      const actionSeparator = document.createElement("div");
      actionSeparator.className = "menu-separator";
      actionSeparator.setAttribute("role", "separator");
      advancedActions.append(actionSeparator, remove);
      footer.className = "history-card-footer";
      footer.dataset.peRegion = "actions";
      meta.append(titleRow, description);
      footer.append(modifiedColumn, load, more);
      content.append(meta, footer);
      selectButton.onclick = () => selectHistorySnapshot(item, location);
      selectButton.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          selectHistorySnapshot(item, location);
          load.click();
        }
      });
      selectButton.ondblclick = () => {
        selectHistorySnapshot(item, location);
        load.click();
      };
      content.onclick = (event) => {
        if (event.target.closest("button, input, select, textarea, a")) return;
        selectHistorySnapshot(item, location);
      };
      content.ondblclick = (event) => {
        if (event.target.closest("button, input, select, textarea, a")) return;
        selectHistorySnapshot(item, location);
        load.click();
      };
      card.append(selectButton, content, advancedActions);
      fragment.append(card);
    };
    const existing = append ? new Set([...list.querySelectorAll(".history-card")].map(card=>card.dataset.snapshotId)) : new Set(),
      visibleItems = (location === "device" ? items.slice(0,historyDeviceVisible) : items).filter(item=>!existing.has(item.id));
    let itemIndex = 0;
    const renderBatch = () => {
      historyListRenderFrame = 0;
      if (renderGeneration !== historyListRenderGeneration || !document.querySelector("#historyPanel")?.classList.contains("open")) return;
      const fragment = document.createDocumentFragment(), startedAt = performance.now(), batchEnd = Math.min(visibleItems.length, itemIndex + 12);
      while (itemIndex < batchEnd && performance.now() - startedAt < 4) appendHistoryCard(visibleItems[itemIndex++], fragment);
      list.append(fragment);
      if (itemIndex < visibleItems.length) {
        historyListRenderFrame = requestAnimationFrame(renderBatch);
        return;
      }
      updateHistorySelectionUi(items);
      renderStudioSnapshotLists();
      if (retainedError) renderSnapshotListError(location,true);
      updateHistoryReadControls();
      updateHistoryPagination();
    };
    renderBatch();
  }
  async function refreshSnapshots() {
    if (state.snapshotLocation !== "device") return refreshHistoryPage();
    historyPageInfo = null;
    historyPageKey = "";
    const generation = ++snapshotListGeneration,
      location = state.snapshotLocation,
      replacingLocation = snapshotItemsLocation !== location,
      showingCloudCache = location === "cloud" && snapshotItemsLocation === "cloud" && Boolean(cloudHistoryCache);
    snapshotListInProgress = true;
    snapshotListFailedLocation = null;
    if (location === "server") serverSnapshotUnavailableKey = "";
    if (replacingLocation) {
      snapshotItems = [];
      snapshotItemsLocation = null;
      renderSnapshotListLoading(location);
    }
    // The content region owns first-load feedback. Only refreshing visible
    // cached rows needs the existing activity indicator.
    if (replacingLocation || snapshotItems.length === 0) {
      hideHistoryActivity();
      if (!replacingLocation) renderSnapshotListLoading(location);
    } else setHistoryActivity(
      t("snapshotLibraryLoading").replace("{location}", snapshotLocationLabel(location)),
      showingCloudCache ? t("snapshotCloudCacheRefreshing") : "",
      null,
    );
    updateHistoryReadControls();
    let authenticationRequired = false, loadFailed = false;
    try {
      const items = await snapshotsAt(location);
      if (generation !== snapshotListGeneration || location !== state.snapshotLocation) return false;
      if (location === "cloud") cloudHistorySignInRequired = false;
      if (location === "server") serverSnapshotUnavailableKey = "";
      snapshotItems = items;
      snapshotItemsLocation = location;
      if (location === "cloud") cacheCloudHistory(items);
      renderSnapshotList();
      hideHistoryActivity(260);
      return true;
    } catch (error) {
      if (generation === snapshotListGeneration && location === state.snapshotLocation) {
        loadFailed = true;
        snapshotListFailedLocation = location;
        if (location === "server" && ["device_offline", "linked_device_required"].includes(error.code)) {
          serverSnapshotUnavailableKey = error.code === "device_offline" ? "serverHistoryDeviceOffline" : "serverHistoryDeviceRequired";
          snapshotItems = [];
          snapshotItemsLocation = null;
          serverCanvasProjects = [];
          renderSnapshotList();
          hideHistoryActivity();
          return false;
        }
        authenticationRequired = location === "cloud" && cloudHistoryRequiresSignIn(error);
        if (location === "cloud") cloudHistorySignInRequired = authenticationRequired;
        if (authenticationRequired) {
          snapshotItems = [];
          snapshotItemsLocation = null;
          cloudCanvasProjects = [];
          clearCloudHistoryCache();
          renderCloudHistorySignIn();
        } else {
          const retainItems = snapshotItemsLocation === location && snapshotItems.length > 0;
          if (!retainItems) {
            snapshotItems = [];
            snapshotItemsLocation = null;
          }
          renderSnapshotListError(location, retainItems);
        }
      }
      if (authenticationRequired) return false;
      throw error;
    } finally {
      if (generation === snapshotListGeneration) {
        snapshotListInProgress = false;
        if (authenticationRequired || loadFailed) hideHistoryActivity();
        updateHistoryReadControls();
      }
    }
  }
  async function runSnapshotAction(action) {
    try {
      await action();
    } catch (error) {
      setStatus(`${t("snapshotError")}${error.message}`);
    }
  }
  async function runSnapshotLoadAction(button, action) {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      await runSnapshotAction(action);
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
