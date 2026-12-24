// Choosing plugins.
  pluginOptions.addEventListener("click", (event) => {
    const detailButton = event.target.closest("button[data-plugin-detail]");
    if (detailButton) {
      event.preventDefault();
      event.stopPropagation();
      togglePluginDetails(detailButton.dataset.pluginDetail, detailButton);
      return;
    }
    const copyButton = event.target.closest("button[data-plugin-copy]");
    if (copyButton) {
      event.preventDefault();
      event.stopPropagation();
      void copyPluginMarkdown(copyButton.dataset.pluginCopy, copyButton);
      return;
    }
    const duplicateButton = event.target.closest("button[data-plugin-duplicate]");
    if (duplicateButton) {
      event.preventDefault();
      event.stopPropagation();
      createPluginCopy(duplicateButton.dataset.pluginDuplicate);
      return;
    }
    const deleteButton = event.target.closest("button[data-plugin-delete]");
    if (!deleteButton) return;
    event.preventDefault();
    event.stopPropagation();
    void deleteLocalPlugin(deleteButton.dataset.pluginDelete);
  });
  pluginOptions.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-plugin-id]");
    if (!input) return;
    void setPluginEnabled(input.dataset.pluginId, input.checked).then((enabled) => {
      if (!enabled && input.isConnected) input.checked = pluginEnabled(input.dataset.pluginId);
    });
  });
  pluginPopover.addEventListener("pointerdown", (event) => {
    if (event.target === pluginPopover) hidePluginControl();
  });
  pluginPopover.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      hidePluginControl();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...pluginPopover.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)")].filter((element) => !element.closest("[hidden]"));
    if (!focusable.length) return;
    const current = focusable.indexOf(document.activeElement), next = event.shiftKey ? (current <= 0 ? focusable.length - 1 : current - 1) : current < 0 || current === focusable.length - 1 ? 0 : current + 1;
    event.preventDefault();
    focusable[next].focus();
  });
  document.querySelectorAll("#effortOptions .effort-option").forEach((option) => {
    option.onclick = () => {
      setEffort(option.dataset.effort);
      document.querySelector("#aiEffortButton").focus({ preventScroll:true });
    };
  });
  document.querySelector("#effortPopover").addEventListener("pointerdown", keepEffortControlOpen);
  document.querySelector("#effortPopover").addEventListener("focusin", () => {
    clearTimeout(state.effortPopoverTimer);
    state.effortPopoverTimer = 0;
  });
  document.querySelector("#effortPopover").addEventListener("focusout", keepEffortControlOpen);
  document.querySelector("#autoDelayPopover").addEventListener("pointerdown", keepAutoDelayControlOpen);
  document.querySelector(".toolbar").addEventListener("scroll", positionOpenToolbarPopovers, { passive:true });
  window.addEventListener("resize", positionOpenToolbarPopovers);
  document.addEventListener("pointerdown", (event) => {
    if (!document.querySelector("#autoControl").contains(event.target) && !document.querySelector("#autoDelayPopover").contains(event.target)) hideAutoDelayControl();
    if (!document.querySelector("#effortControl").contains(event.target) && !document.querySelector("#effortPopover").contains(event.target)) hideEffortControl();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideEffortControl();
    if (event.key === "Escape") hidePluginControl();
  });
  document.querySelectorAll("[data-language]").forEach((button) => {
    button.onclick = () => {
      state.language = button.dataset.language;
      localStorage.setItem("penecho-language", state.language);
      applyLanguage();
    };
  });
  document.querySelectorAll(".studio-palette-option[data-studio-palette]").forEach((button) => {
    button.addEventListener("click", () => applyStudioPalette(button.dataset.studioPalette));
  });
  document.querySelectorAll("[data-page-scale]").forEach((button) => {
    button.addEventListener("click", () => applyPageScale(button.dataset.pageScale));
  });
  document.querySelector("#settingsGridStyle").addEventListener("click", event => {
    const choice = event.target.closest("[data-grid-style]");
    if (!choice) return;
    state.gridVisible = choice.dataset.gridStyle !== "none";
    if (state.gridVisible) state.gridStyle = choice.dataset.gridStyle;
    localStorage.setItem("penecho-grid", String(state.gridVisible));
    localStorage.setItem("penecho-grid-style", state.gridStyle);
    updateGridButton(); render();
  });
  document.querySelector("#settingsCanvasAutoDelay").addEventListener("change", event => {
    const autoDelayRange = document.querySelector("#autoDelayRange");
    autoDelayRange.value = event.target.value;
    autoDelayRange.dispatchEvent(new Event("input", {bubbles:true}));
  });
  document.querySelector("#gridToggle").onclick = () => {
    state.gridVisible = !state.gridVisible;
    localStorage.setItem("penecho-grid", String(state.gridVisible));
    updateGridButton();
    requestRender();
  };
  const fullscreenButton = document.querySelector("#fullscreenBtn");
  fullscreenButton.onclick = async (event) => {
    const pointerActivated = (event?.detail || 0) > 0;
    try {
      if (currentFullscreenElement()) await exitDocumentFullscreen();
      else await enterDocumentFullscreen();
    } catch (error) {
      setStatus(`${t("aiError")}${error.message}`);
    } finally {
      if (pointerActivated) requestAnimationFrame(() => fullscreenButton.blur());
    }
  };
  document.querySelector("#newCanvasBtn").onclick = () => window.PenEchoCompanionCanvases ? void window.PenEchoCompanionCanvases.create() : canvasDocumentsUiAction(openNewCanvasDialog);
  document.querySelector("#saveCanvasBtn").onclick = saveCurrentCanvasFromUser;
  // A Cloud visitor who is not signed in can sign in, or sign up, from every Canvas page.
  document.querySelector("#guestAccountActions").hidden = !canvasGuest();
  document.querySelector("#guestSignInBtn").onclick = () => canvasGuestSignIn();
  document.querySelector("#guestSignUpBtn").onclick = () => canvasGuestSignIn({ signup:true });
  document.querySelector("#exportPngBtn").onclick = exportCanvasPng;
  // Header actions and Project Lines bridges.
  const triggerNewCanvasAction = () => {
    if (typeof window.projectLinesNewFromMenu === "function" && window.projectLinesNewFromMenu()) return;
    document.querySelector("#newCanvasBtn")?.click();
  };
  document.querySelector("#headerNewCanvasBtn")?.addEventListener("click", triggerNewCanvasAction);
  document.querySelector("#moreNewCanvasBtn")?.addEventListener("click", triggerNewCanvasAction);
  document.querySelector("#moreRenameCanvasBtn")?.addEventListener("click", () => {
    document.querySelector("#canvasDocumentName")?.click();
  });
  const triggerCanvasSettingsAction = () => {
    if (typeof window.projectLinesOpenSettings === "function" && window.projectLinesOpenSettings("canvas")) return;
    if (typeof window.projectLinesOpenCanvasSettings === "function" && window.projectLinesOpenCanvasSettings()) return;
    if (typeof window.PenEchoOpenSettingsPage === "function") window.PenEchoOpenSettingsPage("canvas");
    else { selectSettingsPage("canvas"); openSettings(); }
  };
  document.querySelector("#canvasMoreSettingsBtn")?.addEventListener("click", triggerCanvasSettingsAction);
  document.querySelector("#canvasMoreStandaloneSettingsBtn")?.addEventListener("click", triggerCanvasSettingsAction);
  document.querySelector("#moreDeleteCanvasBtn")?.addEventListener("click", async () => {
    if (typeof window.projectLinesDeleteFromMenu === "function" && await window.projectLinesDeleteFromMenu()) return;
    if (canvasGuest()) return;
    if (state.currentSnapshotId && state.currentSnapshotLocation) {
      requestSnapshotDelete({ id: state.currentSnapshotId, name: state.currentSnapshotName || t("canvasUntitledName") }, state.currentSnapshotLocation);
      return;
    }
    document.querySelector('[data-action="clear"]')?.click();
  });
  // A direct More-menu item: close the menu, then export.
  document.querySelector("#exportPdfBtn").onclick = () => {
    const menu = document.querySelector("#canvasMoreMenu");
    if (menu && !menu.hidden) { menu.hidden = true; document.querySelector("#canvasMoreBtn")?.setAttribute("aria-expanded", "false"); }
    return exportCanvasPdf();
  };
  document.querySelector("#historyBtn").onclick = openHistoryPanel;
  document.querySelector("#historyRecentNav").onclick = openHistoryRecent;
  document.querySelector("#historyCanvasNav").onclick = openHistoryCanvas;
  document.querySelector("#historyClose").onclick = closeHistoryPanel;
  document.querySelector("#historyBackdrop").onclick = closeHistoryPanel;
  document.querySelector("#historySaveCurrent").onclick = () => {
    closeHistorySavePanel();
    void saveCurrentCanvasFromUser();
  };
  document.querySelector("#historySave").onclick = () => {
    closeHistorySavePanel();
    void saveSnapshotFromHistory();
  };
  document.querySelector("#historySearch").addEventListener("input", () => historyFiltersChanged());
  window.addEventListener("penecho:cloud-account-changed", reconcileHistoryIdentity);
  window.addEventListener("penecho:remote-cloud-status", reconcileHistoryIdentity);
  document.querySelector("#historySort").addEventListener("change", () => historyFiltersChanged({immediate:true}));
  document.querySelectorAll("[data-history-view]").forEach((button) => {
    button.addEventListener("click", () => setHistoryView(button.dataset.historyView));
  });
  const historySavePanel = document.querySelector("#historySavePanel");
  historySavePanel.addEventListener("focusout", () => {
    requestAnimationFrame(() => {
      if (historySavePanel.open && !historySavePanel.contains(document.activeElement)) closeHistorySavePanel();
    });
  });
  document.querySelector("#historyPanel").addEventListener("pointerdown", (event) => {
    if (historySavePanel.open && event.target instanceof Node && !historySavePanel.contains(event.target)) closeHistorySavePanel();
    if (event.target instanceof Element && event.target.closest(".history-more, .history-row-actions")) return;
    closeHistoryRowActions();
  });
  document.querySelector("#historyList").addEventListener("scroll", () => closeHistoryRowActions(), { passive:true });
  window.addEventListener("resize", () => closeHistoryRowActions());
  document.querySelector("#historyNewCanvas").onclick = () => {
    closeHistoryPanel();
    requestAnimationFrame(() => document.querySelector("#newCanvasBtn")?.click());
  };
  document.querySelector("#historyDeleteConfirm").onclick = () => void confirmSnapshotDelete();
  document.querySelector("#historyDeleteDialog").addEventListener("close", () => {
    historyDeletePending = null;
    document.querySelector("#historyDeleteConfirm").disabled = false;
  });
  document.querySelector("#historyProjectSelect").onchange = (event) => {
    if (state.snapshotLocation === "cloud") rememberSelectedCloudProject(event.target.value);
    else rememberSelectedServerProject(event.target.value);
    historyFiltersChanged({immediate:true});
  };
  document.querySelector("#newCanvasProjectSelect").onchange = (event) => {
    if (state.snapshotLocation === "cloud") rememberSelectedCloudProject(event.target.value);
    else rememberSelectedServerProject(event.target.value);
    renderSnapshotList();
  };
  document.querySelector("#historyProjectCreate").onclick = openServerProjectDialog;
  document.querySelector("#historyProjectDelete").onclick = requestSelectedProjectDelete;
  const projectDialog = document.querySelector("#projectDialog"),
    projectForm = document.querySelector("#projectForm"),
    closeProjectDialog = () => {
      if (projectDialog.dataset.busy !== "true" && projectDialog.open) projectDialog.close("cancel");
    };
  document.querySelector("#projectDialogClose").onclick = closeProjectDialog;
  document.querySelector("#projectName").addEventListener("input", (event) => event.currentTarget.setCustomValidity(""));
  projectDialog.addEventListener("cancel", (event) => {
    if (projectDialog.dataset.busy === "true") event.preventDefault();
  });
  projectForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (projectDialog.dataset.busy === "true") return;
    projectDialog.dataset.busy = "true";
    const buttons = [...projectForm.querySelectorAll("button")];
    buttons.forEach((button) => (button.disabled = true));
    try {
      await runSnapshotAction(createServerProject);
    } finally {
      projectDialog.dataset.busy = "false";
      buttons.forEach((button) => (button.disabled = false));
    }
  });
  document.querySelectorAll('input[name="historyStorageLocation"], input[name="newCanvasStorageLocation"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) setSnapshotLocation(input.value);
    });
  });
  document.querySelector("#newCanvasClose").onclick = () => {
    pendingCanvasTransition?.onCancel?.();
    pendingCanvasTransition = null;
    document.querySelector("#newCanvasDialog").close("cancel");
  };
  document.querySelector("#textHelpClose").onclick = closeTextHelp;
  document.querySelector("#textHelpDialog").addEventListener("close", restoreTextEditorAfterHelp);
  document.querySelector("#newDiscard").onclick = discardCanvasTransition;
  document.querySelector("#newSaveCopy").onclick = () => completeNewCanvas("new");
  document.querySelector("#newOverwrite").onclick = () => completeNewCanvas("overwrite");
  document.querySelector("#newCanvasDialog").addEventListener("cancel", (event) => {
    if (event.currentTarget.dataset.busy === "true") event.preventDefault();
    else {
      pendingCanvasTransition?.onCancel?.();
      pendingCanvasTransition = null;
    }
  });
  document.querySelector("#historyName").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      closeHistorySavePanel();
      void saveCurrentCanvasFromUser();
    }
  });
  document.querySelector("#newSnapshotName").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      completeNewCanvas("new");
    }
  });
  const handleFullscreenChange = () => {
    updateFullscreenButton();
    requestAnimationFrame(fit);
  };
  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
  const debugButton = document.querySelector("#debugBtn");
  if (debugButton) debugButton.onclick = (e) => {
    const panel = document.querySelector("#debugPanel");
    panel.hidden = !panel.hidden;
    e.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
    e.currentTarget.classList.toggle("active", !panel.hidden);
  };
