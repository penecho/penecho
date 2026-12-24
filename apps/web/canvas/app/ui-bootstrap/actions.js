// Buttons, menus and keys.
  document.querySelectorAll("[data-action]").forEach(
      (b) =>
      (b.onclick = () => {
        const a = b.dataset.action;
        if (selectionAIBusy()) {
          setStatusKey(selectionAIStatusKey());
          return;
        }
        if ((state.pending || state.pendingWidget) && a !== "clear" && !(state.pendingHistoryRestored && (a === "undo" || a === "redo"))) {
          setStatusKey("pendingConfirm");
          return;
        }
        if (a === "undo") {
          if (state.selection) commitSelection();
          state.userRevision++;
          undo();
        } else if (a === "redo") {
          if (state.selection) commitSelection();
          state.userRevision++;
          redo();
        } else if (a === "clear") {
          if (confirm(t("clearConfirm"))) {
            if (state.selection) commitSelection();
            clearTextEditors();
            state.userRevision++;
            state.snapshotLoadGeneration++;
            const dirtyBefore = captureDirtyHistoryState();
            invalidateRecognition();
            state.historyBefore.clear();
            clearSharpOverlays();
            for (const [k, c] of tiles) state.historyBefore.set(k, cloneCanvas(c));
            recordAnimationsBefore();
            recordWidgetsBefore();
            recordImagesBefore();
            recordTextBoxesBefore();
            state.dirtyHistoryBefore = dirtyBefore;
            state.animations = [];
            state.selectedAnimationId = null;
            state.animationGesture = null;
            state.animationEdit = null;
            hideAnimationControls();
            requestAnimationLayerRender();
            restoreWidgets([]);
            restoreImages([]);
            void restoreTextBoxes([]);
            tiles.clear();
            if (typeof canvasResetTileCache === "function") canvasResetTileCache();
            state.inkBounds.clear();
            cancelPendingForRevision();
            saveUserCanvasChange();
            render();
          }
        } else invokeAIAction(a);
      }),
  );
  embodiment.addEventListener("pointerenter", revealAIOrb);
  embodiment.addEventListener("pointerleave", scheduleAIOrbIdle);
  aiOrb.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    revealAIOrb();
    if (state.busy) {
      stopActiveAIRequests();
      return;
    }
    invokeAIAction("auto");
  });
  settingsButton.addEventListener("click", () => {
    if (settings.open) closeSettings();
    else openSettings();
  });
  // Other surfaces (Cloud, Library) open a specific Settings page through this event.
  window.addEventListener("penecho:show-settings", (event) => {
    const page = String(event.detail?.page || "canvas");
    if (typeof window.projectLinesOpenSettings === "function" && window.projectLinesOpenSettings(page)) return;
    openSettings();
    selectSettingsPage(page);
  });
  settingsCloseButton.addEventListener("click", () => closeSettings());
  settingsBackdrop.addEventListener("pointerdown", () => closeSettings());
  settingsPanel.addEventListener("pointerdown", (event) => event.stopPropagation());
  settingsPanel.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-settings-page-target]");
    if (tab) selectSettingsPage(tab.dataset.settingsPageTarget);
  });
  settingsPanel.addEventListener("keydown", handleSettingsNavigationKeydown);
  settingsOpenApi?.addEventListener("click", () => openConfiguration("api"));
  settingsOpenSearch?.addEventListener("click", () => openConfiguration("search"));
  settingsOpenSystem?.addEventListener("click", () => openConfiguration("system"));
  configurationClose?.addEventListener("click", () => closeConfiguration());
  configurationBackdrop?.addEventListener("pointerdown", () => closeConfiguration());
  configurationPanel?.addEventListener("pointerdown", event => event.stopPropagation());
  canvasSettingsForm?.addEventListener("submit", saveCanvasSettings);
  settingsTestConnection?.addEventListener("click", () => void testCanvasConnection());
  settingsTestSearch?.addEventListener("click", () => void testCanvasSearch());
  settingsFetchModels?.addEventListener("click", () => void fetchConnectionModels());
  settingsInstallCli?.addEventListener("click", () => void installCanvasCli());
  settingsCliCopyCommand?.addEventListener("click", () => void copyCanvasCliCommand());
  settingsAddConnection?.addEventListener("click", () => fillConnectionEditor());
  settingsEditorCancel?.addEventListener("click", hideConnectionEditor);
  settingsConnectionList?.addEventListener("click", handleConnectionAction);
  settingsConnectionQuickList?.addEventListener("click", handleConnectionAction);
  document.getElementById("settingsHostedList")?.addEventListener("click", handleConnectionAction);
  document.getElementById("settingsHostedRefresh")?.addEventListener("click", () => { void loadHostedModels({ force:true }); void loadCanvasSettings(); });
  window.addEventListener("penecho:cloud-account-changed", event => { if (event.detail?.changed !== false) void loadHostedModels({ accountChanged:true }); });
  void loadHostedModels();
  settingsEffortToggle?.addEventListener("click", () => settingsEffortOptions.hidden ? showSettingsEffortOptions() : hideSettingsEffortOptions());
  settingsEffort?.addEventListener("pointerdown", showSettingsEffortOptions);
  settingsEffort?.addEventListener("input", () => {
    updateSettingsEffortOptions();
    showSettingsEffortOptions();
  });
  settingsEffort?.addEventListener("keydown", handleSettingsEffortKeydown);
  settingsEffortOptions?.addEventListener("click", (event) => {
    const option = event.target.closest("[data-effort-value]");
    if (option) chooseSettingsEffort(option.dataset.effortValue);
  });
  settingsEffortOptions?.addEventListener("keydown", handleSettingsEffortOptionKeydown);
  document.addEventListener("pointerdown", (event) => {
    if (!settingsEffortCombobox?.contains(event.target)) hideSettingsEffortOptions();
    if (!document.querySelector("#settingsApiModelCombobox")?.contains(event.target)) hideApiModelOptions();
  });
  if (window.penechoDesktop) document.querySelector(".settings-links")?.remove();
  settingsProvider?.addEventListener("change", () => {
    updateSettingsProviderFields();
    selectDefaultConnectionEffort();
  });
  settingsDeepSeekSearchProvider?.addEventListener("change", () => {
    updateDeepSeekSearchProviderNotice();
    resetSearchTestStatuses();
  });
  settingsDeepSeekSearchApiKey?.addEventListener("input", resetSearchTestStatuses);
  settingsTavilyApiKey?.addEventListener("input", resetSearchTestStatuses);
  settingsApiFormat?.addEventListener("change", () => {
    updateApiPresetFields(true, true);
    selectDefaultConnectionEffort();
  });
  settingsApiRegion?.addEventListener("change", () => {
    updateApiPresetFields(true, false);
    clearFetchedApiModels();
  });
  settingsApiService?.addEventListener("change", () => {
    updateApiPresetFields(true, true);
    selectDefaultConnectionEffort();
  });
  settingsApiUrl?.addEventListener("input", clearFetchedApiModels);
  settingsApiKey?.addEventListener("input", clearFetchedApiModels);
  settingsApiModel?.addEventListener("input", updateApiModelSelection);
  settingsApiModel?.addEventListener("click", () => {
    if (PenEchoApiPresets.forFamily(settingsApiFormat?.value)) showApiModelOptions();
  });
  settingsApiModel?.addEventListener("keydown", handleApiModelKeydown);
  settingsApiModelOptions?.addEventListener("click", (event) => {
    const option = event.target.closest("[data-api-model-value]");
    if (option) chooseApiModel(option.dataset.apiModelValue);
  });
  settingsApiModelOptions?.addEventListener("keydown", handleApiModelOptionKeydown);
  settingsTraceToggle?.addEventListener("click", () => {
    settings.requestTrace = !settings.requestTrace;
    updateTraceToggle();
  });
  settingsAutoToggle.addEventListener("click", () => setAutoEnabled(!state.autoPreference));
  settingsCanvasHintsToggle.addEventListener("click", () => setCanvasHintsEnabled(!state.canvasHintsEnabled));
  settingsWidgetShadowToggle.addEventListener("click", () => setWidgetShadowEnabled(!state.widgetShadowEnabled));
  summonToggle.addEventListener("click", () => setSummonEnabled(!state.summonEnabled));
  // The ? menu keeps keyboard shortcuts and feedback.
  const helpMenuButton = document.querySelector("#helpMenuBtn"), helpMenu = document.querySelector("#helpMenu");
  if (helpMenuButton && helpMenu) {
    const helpItems = () => [...helpMenu.querySelectorAll('[role="menuitem"]')];
    const setHelpOpen = (open, focus = false) => {
      helpMenu.hidden = !open;
      helpMenuButton.setAttribute("aria-expanded", String(open));
      if (open && focus) helpItems()[0]?.focus();
    };
    helpMenuButton.addEventListener("click", () => setHelpOpen(helpMenu.hidden));
    helpMenuButton.addEventListener("keydown", event => { if (event.key === "ArrowDown") { event.preventDefault(); setHelpOpen(true, true); } });
    helpMenu.addEventListener("keydown", event => {
      const items = helpItems(), at = items.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setHelpOpen(false); helpMenuButton.focus(); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
      else if (event.key === "Tab") setHelpOpen(false);
    });
    document.addEventListener("pointerdown", event => { if (!helpMenu.hidden && !helpMenu.contains(event.target) && !helpMenuButton.contains(event.target)) setHelpOpen(false); }, true);
    helpMenu.addEventListener("click", event => {
      const item = event.target.closest?.("[data-help]");
      if (!item) return;
      setHelpOpen(false);
      if (item.dataset.help === "shortcuts") {
        if (typeof window.projectLinesOpenSettings === "function" && window.projectLinesOpenSettings("shortcuts")) return;
        selectSettingsPage("shortcuts");
        openSettings();
      }
    });
  }
  const moreHelpPanel = document.querySelector('#canvasMoreMenu [data-more-submenu="help"]');
  if (moreHelpPanel) {
    moreHelpPanel.addEventListener("click", event => {
      const item = event.target.closest?.("[data-more-help]");
      if (!item) return;
      if (item.dataset.moreHelp === "shortcuts") {
        if (typeof window.PenEchoOpenSettingsPage === "function") window.PenEchoOpenSettingsPage("shortcuts");
        else { selectSettingsPage("shortcuts"); openSettings(); }
      }
    });
  }
  window.addEventListener("keydown", (event) => {
    // Native modal dialogs own Escape before the Settings surface beneath them.
    if (event.key === "Escape" && document.querySelector("dialog:modal")) return;
    if (event.key === "Escape" && settings.open) {
      event.preventDefault();
      event.stopPropagation();
      closeSettings();
    } else if (event.key === "Escape" && settings.configurationMode) {
      event.preventDefault();
      event.stopPropagation();
      closeConfiguration();
    }
  }, true);
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || keyboardShortcutTextEditingTarget(e.target)) return;
    const canvasKeyContext = keyboardShortcutCanvasContext(e, keyboardShortcutChordFromEvent(e));
    if (e.key === "Escape" && (document.querySelector("#newCanvasDialog").open || document.querySelector("#textHelpDialog").open)) return;
    if (e.key === "Escape" && eraserToolMenu && !eraserToolMenu.hidden) {
      hideEraserToolMenu({ restoreFocus:true });
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.areaEraseGesture) {
      cancelAreaEraseGesture();
      setStatusKey("ready");
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.selection) {
      cancelSelection();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.pendingWidget) {
      rejectPendingWidget();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && activeWidgetRefinement()) {
      cancelWidgetRefinement();
      setStatusKey("ready");
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.widgetRefineConfirmation) {
      cancelWidgetRefineConfirmation();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.widgetRefineCandidate) {
      dismissWidgetRefineCandidate();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.imageEdit) {
      cancelImageEdit();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && state.imageEdit && canvasKeyContext) {
      deleteImage(selectedImage());
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && canvasKeyContext && state.widgetEdit) {
      cancelWidgetEdit();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && state.widgetEdit && canvasKeyContext) {
      deleteWidget(selectedWidget());
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Enter" && state.selection?.phase === "active" && canvasKeyContext) {
      commitSelection();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Escape" && !document.querySelector("#autoDelayPopover").hidden) {
      hideAutoDelayControl();
      document.querySelector("#auto").focus();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Tab" && trapHistoryPanelFocus(e)) return;
    if (e.key === "Escape" && closeHistorySavePanel(true)) return;
    if (e.key === "Escape" && document.querySelector("#historyPanel").classList.contains("open") && !document.querySelector("dialog[open]")) {
      closeHistoryPanel();
      document.querySelector("#historyBtn").focus();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === "Alt" && !state.drawing && !state.pending && !state.pendingWidget) setCanvasCursor("grab");
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === "Alt" && !state.panGesture && !state.drawing && !state.pending && !state.pendingWidget) resetCanvasCursor();
  });
  new ResizeObserver(fit).observe(view);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAnimationFrames();
    else requestAnimationLayerRender();
  });

  window.PenEchoCommunityCanvas = Object.freeze({
    widgetArtifact:communityWidgetArtifact,
    canvasArtifact:communityCanvasArtifact,
    suggestMetadata:suggestCommunityMetadata,
    importWidget:importCommunityWidgetArtifact,
    setWidgetFavorite:setCommunityWidgetFavorite,
    importCanvas:importCommunityCanvasArtifact,
    viewCanvas:viewCommunityCanvasArtifact,
    lineageForArtifact:communityLineageForArtifact,
    markPublishedOrigin:markPublishedCommunityOrigin,
  });
  window.PenEchoCloudProjects = Object.freeze({
    currentExecutionScope:canvasAgentCloudExecutionScope,
    // A Canvas kept with its folder page (a guest's, or a signed-out app's) is in
    // no Cloud library, so it collaborates by a link that needs no account.
    currentCanvasId:() => state.currentSnapshotLocation === "cloud" && /^[0-9a-f-]{36}$/i.test(String(state.currentSnapshotId || "")) && !folderPageCanvasPath() ? state.currentSnapshotId : null,
    saveEcho:saveEchoToCloud,
    saveForShare:saveLiveShareToCloud,
    linkBundle:liveLinkCanvasBundle,
    hasShareableContent:canvasHasShareableContent,
    shareWidgetId:(id) => state.widgets.find(widget => widget.id === id)?.shareSourceId || null,
    openHistory:openCloudProjectHistory,
    openCanvas:openCloudCanvas,
    confirmExternalOpen:confirmExternalCanvasOpen,
  });
  // Collaborate offers the same PDF as the More menu.
  window.PenEchoCanvasExport = Object.freeze({ pdf:exportCanvasPdf });
  // Companion view controller. The minimal view keeps the narrow rail and
  // hides PenEcho's own Agent and AI chrome; the full view is the complete
  // Canvas. Both show the same document in this tab, and switching is reversible.
  const companionViewToggle = document.querySelector("#companionViewToggle"),
    companionRail = document.querySelector("#companionRail");
  function canvasCompanionCopy(en, zh) { return state.language === "zh" ? zh : en; }
  // The compact view keeps the AI bar (Auto, model, effort) out of the way; the
  // rail's AI button shows or hides it, and the choice is remembered.
  const companionAiKey = "penecho-companion-ai-bar", companionAiButton = document.querySelector("#companionRailAi");
  let companionAiOpen = false;
  try { companionAiOpen = localStorage.getItem(companionAiKey) === "1"; } catch {}
  function renderCompanionAiBar(minimal) {
    const open = Boolean(minimal) && companionAiOpen, label = open ? canvasCompanionCopy("Hide AI bar", "隐藏 AI 栏") : canvasCompanionCopy("Show AI bar", "显示 AI 栏");
    document.body.classList.toggle("companion-ai-open", open);
    if (!companionAiButton) return;
    companionAiButton.setAttribute("aria-pressed", String(open));
    companionAiButton.setAttribute("aria-label", label);
    companionAiButton.title = label;
  }
  function renderCanvasCompanionView() {
    if (!CANVAS_COMPANION_REQUESTED) return;
    const minimal = canvasCompanionMinimal(),
      label = minimal ? canvasCompanionCopy("Show full Canvas", "显示完整画布") : canvasCompanionCopy("Show compact Canvas", "显示精简画布");
    document.documentElement.dataset.penechoCompanion = canvasCompanionView;
    if (companionRail) {
      companionRail.hidden = !minimal;
      companionRail.setAttribute("aria-label", canvasCompanionCopy("Canvas tools", "画布工具"));
    }
    renderCompanionAiBar(minimal);
    if (companionViewToggle) {
      companionViewToggle.hidden = false;
      companionViewToggle.setAttribute("aria-label", label);
      companionViewToggle.title = label;
      const text = document.querySelector("#companionViewLabel");
      if (text) text.textContent = minimal ? canvasCompanionCopy("Full Canvas", "完整画布") : canvasCompanionCopy("Compact", "精简");
    }
  }
  function setCanvasCompanionView(view) {
    if (!CANVAS_COMPANION_REQUESTED) return false;
    canvasCompanionView = view === "full" ? "full" : "minimal";
    try { sessionStorage.setItem(canvasCompanionViewKey(), canvasCompanionView); } catch {}
    if (canvasCompanionMinimal()) {
      window.PenEchoStudioNavigator?.setOpen?.(false);
    }
    renderCanvasCompanionView();
    window.dispatchEvent(new CustomEvent("penecho:companion-view", { detail:{ view:canvasCompanionView } }));
    return true;
  }
  if (CANVAS_COMPANION_REQUESTED) {
    companionViewToggle?.addEventListener("click", () => setCanvasCompanionView(canvasCompanionMinimal() ? "full" : "minimal"));
    companionAiButton?.addEventListener("click", () => {
      companionAiOpen = !companionAiOpen;
      try { localStorage.setItem(companionAiKey, companionAiOpen ? "1" : "0"); } catch {}
      renderCompanionAiBar(canvasCompanionMinimal());
    });
    window.addEventListener("penecho:languagechange", renderCanvasCompanionView);
    // Agent visibility and authentication never change the companion layout.
    // Only the explicit view toggle may expand the left navigation.
    // Pointer first: the AI's interactive previews stay usable; the rail switches to the pen.
    if (canvasCompanionMinimal()) selectCanvasToolMode("hand");
    renderCanvasCompanionView();
  }
  window.PenEchoCompanion = Object.freeze({
    requested:() => CANVAS_COMPANION_REQUESTED,
    view:() => canvasCompanionView,
    setView:setCanvasCompanionView,
  });
  installDesktopMenuBridge();
  setPluginTemplate("simple");
  applyLanguage();
  setWidgetShadowEnabled(state.widgetShadowEnabled);
  applyTheme(state.theme);
  applyStudioPalette(state.studioPalette);
  resetCanvasCursor();
  loadPluginDocuments().catch(() => {});
  // The public viewer has no history UI and must never probe private/local
  // snapshot APIs on the Cloud origin.
  // A Cloud deep link already identifies its document. Do not prefetch a
  // remembered Server Library (including every preview) on the opening path.
  // A local project's picture also identifies its Canvas and needs no Library.
  // Opening Library itself owns its refresh through openHistoryPanel().
  if (window.PENECHO_CONFIG?.runtime !== "viewer"
    && !(projectLinesTarget && projectLinesLocal())
    && !(window.PENECHO_CONFIG?.runtime === "cloud" && window.PENECHO_CONFIG?.remoteCanvasNativeReads === true)) refreshSnapshots().catch(() => {});
  fit();
  if(window.PENECHO_CONFIG?.runtime!=="cloud")void window.PenEchoPlayground?.start().catch(error=>setStatus(String(error.message)));
  setNavigating(true);
  scheduleAIOrbIdle();
  // A folder page of this app opens its draft and connects its agents, as the
  // Cloud gate does for Cloud's folder pages.
  const localFolderPage=Boolean(window.PENECHO_CONFIG?.browserDraftId)&&window.PENECHO_CONFIG?.runtime!=="cloud";
  const restorePreviousCanvas = window.PENECHO_CONFIG?.runtime !== "cloud" && !(projectLinesTarget && projectLinesLocal());
  if(window.PENECHO_CONFIG?.runtime!=="viewer")void (localFolderPage ? canvasDocumentsStartDraft(true).then(()=>{if(new URLSearchParams(location.search).get("mcp")==="1")window.dispatchEvent(new CustomEvent("penecho:open-cloud-mcp"));}) : window.PENECHO_CONFIG?.browserDraftId ? canvasDocumentsReady() : canvasDocumentsStartDraft(restorePreviousCanvas)).catch(error=>canvasDocumentsReport(error,()=>canvasDocumentsStartDraft(restorePreviousCanvas)));
  requestAnimationFrame(() => {
    if (window.PENECHO_CONFIG?.runtime !== "viewer") void loadCanvasSettings().finally(maybeStartOnboarding);
  });
