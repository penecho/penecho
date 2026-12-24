// Colours and line widths.
  document.querySelectorAll("[data-color-control]").forEach((control) => {
    const trigger = control.querySelector(".color-orb-trigger"),
      orbit = control.querySelector(".color-orbit"),
      type = control.dataset.colorControl;
    trigger.onclick = (event) => {
      event.stopPropagation();
      const open = !control.classList.contains("open");
      closeColorOrbs(control);
      control.classList.toggle("open", open);
      trigger.setAttribute("aria-expanded", String(open));
      orbit.hidden = !open;
      if (!open) {
        orbit.querySelector(".custom-color-editor").hidden = true;
        orbit.querySelector("[data-custom-color-open]").setAttribute("aria-expanded", "false");
      }
      orbit.setAttribute("aria-hidden", String(!open));
      orbit.querySelectorAll(".orbit-swatch, [data-custom-color-open]").forEach((button) => button.setAttribute("tabindex", open ? "0" : "-1"));
      if (open) {
        syncColorHeading(type === "ink" ? state.inkColor : state.aiColor);
        positionToolbarPopover(`[data-color-control="${type}"]`, `#${orbit.id}`, { align:"center", gap:6 });
        requestAnimationFrame(positionOpenToolbarPopovers);
      }
    };
    const customInput = orbit.querySelector("[data-custom-color]");
    function selectColor(color) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) return;
      color = color.toLowerCase();
      if (type === "ink") {
        state.inkColor = color;
        applySelectionColor(color);
        positionTextEditors();
        for (const editor of state.textEditors.values()) if (editor.mixedMode) scheduleTextEditorPreview(editor, 0);
      } else setAiColor(color);
      trigger.classList.remove(...Object.values(COLOR_CLASS));
      if (COLOR_CLASS[color]) trigger.classList.add(COLOR_CLASS[color]);
      runtimeElementStyle(trigger, `color-trigger-${type}`)?.setProperty("--selected-color", color);
      if (customInput) customInput.value = color;
      orbit.querySelectorAll(".orbit-swatch").forEach((item) => {
        const active = (type === "ink" ? item.dataset.inkColor : item.dataset.aiColor) === color;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
    }
    orbit.onclick = (event) => event.stopPropagation();
    orbit.onkeydown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeColorOrbs();
    };
    const customEditor = orbit.querySelector(".custom-color-editor"),
      customOpen = orbit.querySelector("[data-custom-color-open]"),
      channels = [...customEditor.querySelectorAll("[data-color-channel]")],
      spectrum = customEditor.querySelector("[data-color-spectrum]"),
      hueInput = customEditor.querySelector("[data-color-hue]"),
      saturationInput = customEditor.querySelector("[data-color-saturation]"),
      brightnessInput = customEditor.querySelector("[data-color-brightness]");
    let draftHsv = { h:0, s:0, v:0 };
    function syncColorHeading(color) {
      orbit.querySelector("[data-color-value]").textContent = color.toUpperCase();
      runtimeElementStyle(orbit, `color-heading-${type}`)?.setProperty("--current-color", color);
    }
    function colorHexToHsv(color, previousHue = 0) {
      const [r, g, b] = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16) / 255),
        max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
      let h = previousHue;
      if (delta) h = (((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60) + 360) % 360;
      return { h, s:max ? delta / max : 0, v:max };
    }
    function colorHsvToHex(hsv) {
      const { h, s, v } = hsv;
      const channel = n => {
        const k = (n + h / 60) % 6;
        return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0");
      };
      return `#${channel(5)}${channel(3)}${channel(1)}`;
    }
    function previewCustomColor(color, preserveHsv = false) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) return;
      customInput.value = color.toLowerCase();
      runtimeElementStyle(customEditor.querySelector(".custom-color-preview"), `color-preview-${type}`)?.setProperty("background-color", color);
      channels.forEach((input, index) => {
        input.value = String(parseInt(color.slice(1 + index * 2, 3 + index * 2), 16));
      });
      if (!preserveHsv) draftHsv = colorHexToHsv(color, draftHsv.h);
      hueInput.value = String(Math.round(draftHsv.h));
      saturationInput.value = String(Math.round(draftHsv.s * 100));
      brightnessInput.value = String(Math.round(draftHsv.v * 100));
      const editorStyle = runtimeElementStyle(customEditor, `color-spectrum-${type}`);
      editorStyle?.setProperty("--spectrum-hue", `hsl(${draftHsv.h} 100% 50%)`);
      editorStyle?.setProperty("--spectrum-x", `${draftHsv.s * 100}%`);
      editorStyle?.setProperty("--spectrum-y", `${(1 - draftHsv.v) * 100}%`);
      syncColorHeading(color);
    }
    function previewHsv() { previewCustomColor(colorHsvToHex(draftHsv), true); }
    function closeCustomColor() {
      customEditor.hidden = true;
      customOpen.setAttribute("aria-expanded", "false");
      syncColorHeading(type === "ink" ? state.inkColor : state.aiColor);
      customOpen.focus({ preventScroll:true });
      positionOpenToolbarPopovers();
    }
    customOpen.onclick = () => {
      if (!customEditor.hidden) { closeCustomColor(); return; }
      previewCustomColor(type === "ink" ? state.inkColor : state.aiColor);
      customEditor.hidden = false;
      customOpen.setAttribute("aria-expanded", "true");
      positionOpenToolbarPopovers();
      hueInput.focus({ preventScroll:true });
    };
    customInput.oninput = () => previewCustomColor(customInput.value);
    channels.forEach(input => {
      input.oninput = () => {
        if (channels.some(channel => !channel.validity.valid || channel.value === "")) return;
        previewCustomColor("#" + channels.map(channel => Number(channel.value).toString(16).padStart(2, "0")).join(""));
      };
    });
    hueInput.oninput = () => { draftHsv.h = Number(hueInput.value); previewHsv(); };
    saturationInput.oninput = () => { draftHsv.s = Number(saturationInput.value) / 100; previewHsv(); };
    brightnessInput.oninput = () => { draftHsv.v = Number(brightnessInput.value) / 100; previewHsv(); };
    customEditor.addEventListener("focusin", () => requestAnimationFrame(positionOpenToolbarPopovers));
    customEditor.addEventListener("focusout", () => requestAnimationFrame(positionOpenToolbarPopovers));
    let colorPointerId = null;
    function updateSpectrumPointer(event) {
      const rect = spectrum.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      draftHsv.s = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      draftHsv.v = 1 - Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      previewHsv();
    }
    spectrum.onpointerdown = event => {
      if (event.button !== 0 || colorPointerId !== null) return;
      event.preventDefault();
      colorPointerId = event.pointerId;
      spectrum.setPointerCapture(event.pointerId);
      updateSpectrumPointer(event);
    };
    spectrum.onpointermove = event => {
      if (event.pointerId === colorPointerId) updateSpectrumPointer(event);
    };
    spectrum.onpointerup = event => {
      if (event.pointerId !== colorPointerId) return;
      updateSpectrumPointer(event);
      colorPointerId = null;
      spectrum.releasePointerCapture(event.pointerId);
    };
    spectrum.onlostpointercapture = spectrum.onpointercancel = () => { colorPointerId = null; };
    customEditor.querySelector("[data-custom-color-cancel]").onclick = closeCustomColor;
    customEditor.onkeydown = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeCustomColor();
    };
    customEditor.onsubmit = event => {
      event.preventDefault();
      if (!customEditor.reportValidity()) return;
      selectColor(customInput.value);
      closeColorOrbs();
    };
    orbit.querySelectorAll(".orbit-swatch").forEach((button) => {
      button.setAttribute("tabindex", "-1");
      button.setAttribute("aria-pressed", String(button.classList.contains("active")));
      button.onclick = (event) => {
        event.stopPropagation();
        selectColor(type === "ink" ? button.dataset.inkColor : button.dataset.aiColor);
        closeColorOrbs();
      };
    });
  });
  document.addEventListener("click", () => closeColorOrbs());
  document.querySelector("#rejectBatch").onclick = rejectPending;
  document.querySelector("#acceptBatch").onclick = acceptPending;
  document.querySelector("#auto").onclick = () => {
    // Guests cannot run PenEcho AI; never store a preference they cannot see.
    if (canvasGuestAiRestricted()) return;
    if (state.auto) setAutoEnabled(false);
    else setAutoEnabled(true, true);
  };
  const autoDelayBadge = document.querySelector("#autoDelayBadge");
  if (autoDelayBadge) autoDelayBadge.onclick = () => {
    if (canvasGuestAiRestricted() || !state.auto) return;
    if (document.querySelector("#autoDelayPopover").hidden) showAutoDelayControl();
    else hideAutoDelayControl();
  };
  document.querySelector("#autoDelayRange").oninput = (event) => {
    state.autoDelayMs = Math.round(Math.max(0, Math.min(10, Number(event.target.value))) * 1000);
    localStorage.setItem("penecho-auto-delay-ms", String(state.autoDelayMs));
    updateAutoControl();
    schedule();
    keepAutoDelayControlOpen();
  };
  document.querySelector("#aiEffortButton").onclick = () => {
    if (document.querySelector("#effortPopover").hidden) showEffortControl();
    else hideEffortControl();
  };
  document.querySelector("#effortCustomForm").onsubmit = (event) => {
    event.preventDefault();
    const input = document.querySelector("#aiEffortCustomInput");
    if (setEffort(input.value)) document.querySelector("#aiEffortButton").focus({ preventScroll:true });
  };
  document.querySelector("#aiEffortCustomInput").addEventListener("input", (event) => {
    const input = event.currentTarget, start = input.selectionStart, end = input.selectionEnd,
      normalized = input.value.toLowerCase();
    if (normalized !== input.value) {
      input.value = normalized;
      if (start !== null && end !== null) input.setSelectionRange(start, end);
    }
    keepEffortControlOpen();
  });
  document.querySelector("#aiEffortCustomInput").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hideEffortControl();
      document.querySelector("#aiEffortButton").focus({ preventScroll:true });
      return;
    }
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    const options = [...document.querySelectorAll("#effortOptions .effort-option")], selected = options.find(option => option.getAttribute("aria-selected") === "true");
    (selected || options[0])?.focus({ preventScroll:true });
  });
  pluginButton.onclick = () => {
    if (pluginPopover.hidden) {
      closeSettings(false);
      showPluginControl();
    }
    else hidePluginControl();
  };
  pluginClose.onclick = hidePluginControl;
  pluginRefresh.onclick = () => {
    state.pluginCatalogNotice = null;
    void loadPluginDocuments();
  };
  pluginLocalTab.onclick = () => setPluginTab("local");
  pluginCreateTab.onclick = () => setPluginTab("create");
  pluginServerTab.onclick = () => setPluginTab("server");
  pluginSimpleTemplate.onclick = () => setPluginTemplate("simple");
  pluginTitle.addEventListener("input", () => {
    if (state.pluginAuthoringStatus?.type === "error") state.pluginAuthoringStatus = null;
    updatePluginAuthoringUi();
  });
  pluginDocumentEditor.addEventListener("input", () => {
    state.pluginAuthoringStatus = null;
    updatePluginAuthoringUi();
  });
  pluginStylesEditor.addEventListener("input", () => {
    state.pluginAuthoringStatus = null;
    updatePluginAuthoringUi();
  });
  pluginStylesUploadButton.onclick = () => {
    if (state.pluginAuthoringBusy) return;
    pluginStylesUpload.value = "";
    pluginStylesUpload.click();
  };
  pluginStylesUpload.addEventListener("change", () => {
    const file = pluginStylesUpload.files?.[0];
    if (file) void importPluginStylesFile(file);
    else pluginStylesUpload.value = "";
  });
  pluginImprove.onclick = () => void improvePluginDraft();
  pluginCreateForm.addEventListener("submit", (event) => void savePluginDraft(event));
