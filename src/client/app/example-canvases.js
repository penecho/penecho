  // Example canvases teach one feature each: a fresh canvas with handwritten
  // ink, the suggestion to tap highlighted, and a short note on what it does.
  const EXAMPLES = window.PENECHO_EXAMPLE_SCENARIOS || null,
    EXAMPLE_INK = window.PENECHO_EXAMPLE_INK || null,
    EXAMPLES_STORAGE_KEY = "penecho-examples-v1",
    EXAMPLE_RESULT_TIMEOUT_MS = 180000,
    // An agent reads the sketch and builds its result on the line beside the Canvas; that can take a while.
    EXAMPLE_AGENT_TIMEOUT_MS = 15 * 60000;
  // agent: the agent an example's Ask goes to (the first one found on this computer), null when there is none, undefined until known.
  const exampleCanvases = { progress:null, session:null, opening:false, coachTimer:0, watchTimer:0, doneTimer:0, savedTimer:0, coachHidden:false, previews:new Map(), agent:undefined };
  const exampleWelcome = document.querySelector("#canvasWelcomeExamples"),
    exampleWelcomeAll = document.querySelector("#canvasWelcomeExamplesAll"),
    exampleWelcomeList = document.querySelector("#canvasWelcomeExampleList"),
    examplesDialog = document.querySelector("#examplesDialog"),
    examplesDialogTitle = document.querySelector("#examplesDialogTitle"),
    examplesDialogDescription = document.querySelector("#examplesDialogDescription"),
    examplesDialogProgress = document.querySelector("#examplesDialogProgress"),
    examplesDialogMeter = document.querySelector("#examplesDialogMeter"),
    examplesDialogGoals = document.querySelector("#examplesDialogGoals"),
    examplesDialogList = document.querySelector("#examplesDialogList"),
    examplesDialogClose = document.querySelector("#examplesDialogClose"),
    exampleCoach = document.querySelector("#exampleCoach"),
    exampleCoachKicker = document.querySelector("#exampleCoachKicker"),
    exampleCoachTitle = document.querySelector("#exampleCoachTitle"),
    exampleCoachBody = document.querySelector("#exampleCoachBody"),
    exampleCoachTip = document.querySelector("#exampleCoachTip"),
    exampleCoachAll = document.querySelector("#exampleCoachAll"),
    exampleCoachHide = document.querySelector("#exampleCoachHide"),
    exampleCoachRun = document.querySelector("#exampleCoachRun"),
    exampleCoachSetup = document.querySelector("#exampleCoachSetup"),
    exampleDone = document.querySelector("#exampleDone"),
    exampleDoneTitle = document.querySelector("#exampleDoneTitle"),
    exampleDoneBody = document.querySelector("#exampleDoneBody"),
    exampleDoneNext = document.querySelector("#exampleDoneNext"),
    exampleDoneOwn = document.querySelector("#exampleDoneOwn"),
    exampleDoneClose = document.querySelector("#exampleDoneClose"),
    exampleSaved = document.querySelector("#exampleSaved"),
    exampleSavedTitle = document.querySelector("#exampleSavedTitle"),
    exampleSavedBody = document.querySelector("#exampleSavedBody"),
    exampleSavedActions = document.querySelector("#exampleSavedActions"),
    exampleSavedClose = document.querySelector("#exampleSavedClose");

  function exampleCopy(en, zh) { return state.language === "zh" ? zh : en; }
  function exampleText(value) { return EXAMPLES ? EXAMPLES.localized(value, state.language) : ""; }
  function examplesAvailable() {
    const config = window.PENECHO_CONFIG || {};
    return Boolean(EXAMPLES && EXAMPLE_INK) && config.runtime !== "viewer" && (!config.guestCanvas || canvasTrialDraft()) && !CANVAS_COMPANION_REQUESTED;
  }
  function guestExampleLabel(scenario) {
    if (scenario.route === "instant") return exampleBadgeLabel("instant");
    if (EXAMPLES.savedResult(scenario.id)) return exampleCopy("Saved result", "示例成品");
    return scenario.image ? exampleCopy("Starter photo", "起始图片") : exampleCopy("Starter sketch", "起始草图");
  }
  function exampleGoalLabel(goal) {
    return {
      study:exampleCopy("Studying", "学习"),
      code:exampleCopy("Coding", "编程"),
      work:exampleCopy("Working", "工作"),
      play:exampleCopy("Playing", "娱乐"),
    }[goal] || "";
  }
  function exampleRouteLabel(route) {
    return {
      instant:exampleCopy("Instant", "即时"),
      ai:"Canvas AI",
      agent:exampleCopy("Lines", "工作线"),
    }[route] || "";
  }
  // What each of the eight needs, as its badge says it.
  function exampleBadgeLabel(route) {
    return route === "instant" ? exampleCopy("Works now", "现在就能用") : route === "ai" ? "Canvas AI" : exampleCopy("Lines", "工作线");
  }
  // Whether any local CLI agent is available on this computer for Lines examples.
  async function exampleFindAgent() {
    if (exampleCanvases.agent !== undefined) return exampleCanvases.agent;
    // PenEcho Lines' own script may not be there yet: nothing is known then, and the next look asks again.
    if (typeof window.PenEchoProjects?.agents !== "function") return null;
    let list = [];
    try { list = await window.PenEchoProjects.agents(); } catch { list = []; }
    const found = list.find(agent => agent.available && agent.id !== "penecho") || null;
    exampleCanvases.agent = found ? { id:found.id, name:found.name } : null;
    return exampleCanvases.agent;
  }
  function exampleFeatureLabel(feature) {
    return {
      functions:exampleCopy("Functions", "函数"),
      "3d":exampleCopy("3D visual", "立体可视化"),
      proof:exampleCopy("Check your work", "检查推导"),
      drawing:exampleCopy("2D drawing", "平面绘画"),
      visual:exampleCopy("Draw visual", "绘制视觉"),
      animation:exampleCopy("Animation", "动画"),
      diagram:exampleCopy("Diagrams", "图表"),
      explorer:"Visual Explorer",
      agent:exampleCopy("Lines", "工作线"),
      cards:exampleCopy("Knowledge cards", "知识卡片"),
      notes:exampleCopy("Notes", "笔记"),
      homework:exampleCopy("Homework", "作业"),
      code:exampleCopy("Code review", "代码检查"),
      prototype:exampleCopy("Prototype", "原型"),
      plan:exampleCopy("Plan", "计划"),
      data:exampleCopy("Data", "数据"),
      game:exampleCopy("Mini game", "小游戏"),
    }[feature] || "";
  }

  function exampleProgress() {
    if (exampleCanvases.progress) return exampleCanvases.progress;
    let raw = null;
    try { raw = localStorage.getItem(EXAMPLES_STORAGE_KEY); } catch {}
    exampleCanvases.progress = EXAMPLES ? EXAMPLES.parseProgress(raw) : null;
    return exampleCanvases.progress;
  }
  function exampleSaveProgress(progress) {
    exampleCanvases.progress = EXAMPLES.parseProgress(progress);
    try { localStorage.setItem(EXAMPLES_STORAGE_KEY, EXAMPLES.serializeProgress(exampleCanvases.progress)); } catch {}
    renderExamples();
  }
  function exampleTriedCount() { return exampleProgress()?.tried.length || 0; }
  function exampleProgressText() {
    const total = EXAMPLES?.SCENARIOS.length || 0, tried = exampleTriedCount();
    return exampleCopy(`${tried} of ${total} tried`, `已体验 ${tried}/${total}`);
  }
  function exampleNextUntried(afterId) {
    const tried = new Set(exampleProgress()?.tried || []), list = EXAMPLES.ordered(exampleProgress()?.goal),
      start = Math.max(0, list.findIndex(scenario => scenario.id === afterId) + 1);
    return [...list.slice(start), ...list.slice(0, start)].find(scenario => !tried.has(scenario.id) && scenario.id !== afterId) || null;
  }

  // A small drawing of the example's own ink, so each card shows what you get to try.
  function examplePreview(scenario) {
    if (scenario.image) {
      const image = document.createElement("img");
      image.src = scenario.image.preview || scenario.image.src;
      image.alt = "";
      image.decoding = "async";
      image.loading = "lazy";
      return image;
    }
    let markup = exampleCanvases.previews.get(scenario.id);
    if (!markup) {
      const strokes = EXAMPLES.strokes(scenario.id), box = EXAMPLE_INK.bounds(strokes),
        pad = Math.max(box.width, box.height) * 0.06 + 4;
      markup = { viewBox:`${-pad} ${-pad} ${box.width + pad * 2} ${box.height + pad * 2}`, points:strokes.map(stroke => stroke.map(point => `${point.x},${point.y}`).join(" ")) };
      exampleCanvases.previews.set(scenario.id, markup);
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", markup.viewBox);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    for (const points of markup.points) {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      line.setAttribute("points", points);
      line.setAttribute("vector-effect", "non-scaling-stroke");
      svg.append(line);
    }
    return svg;
  }
  const EXAMPLE_BADGE_ICON = {
    instant:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6Z"/></svg>',
    ai:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5-2-5.5-5.5-2L10 9Z"/></svg>',
    agent:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v4A5.5 5.5 0 0 0 11.5 18h4"/></svg>',
  };
  function exampleCard(scenario, options = {}) {
    const tried = exampleProgress()?.tried.includes(scenario.id),
      button = document.createElement("button"),
      preview = document.createElement("span"),
      copy = document.createElement("span"),
      meta = document.createElement("small"),
      title = document.createElement("strong"),
      description = document.createElement("span");
    button.type = "button";
    button.className = "example-card";
    button.dataset.exampleId = scenario.id;
    button.dataset.tried = tried ? "true" : "false";
    preview.className = "example-card-preview";
    preview.append(examplePreview(scenario));
    copy.className = "example-card-copy";
    const card = options.badge && scenario.card;
    title.textContent = exampleText(card ? card.title : scenario.title);
    description.textContent = exampleText(card ? card.description : scenario.description);
    if (options.badge) {
      // One badge: what it needs — Works now, Canvas AI, or Lines.
      meta.className = "example-badge";
      meta.dataset.route = scenario.route;
      meta.innerHTML = EXAMPLE_BADGE_ICON[scenario.route] || EXAMPLE_BADGE_ICON.ai;
      meta.append(canvasGuest() ? guestExampleLabel(scenario) : exampleBadgeLabel(scenario.route));
    } else {
      meta.className = "example-card-meta";
      const feature = exampleFeatureLabel(scenario.feature), route = canvasGuest() ? guestExampleLabel(scenario) : exampleRouteLabel(scenario.route);
      meta.textContent = [options.numbered ? feature : "", options.numbered && route === feature ? "" : route, tried ? exampleCopy("Tried", "已体验") : canvasGuest() ? "" : exampleCopy(`About ${scenario.seconds} s`, `约 ${scenario.seconds} 秒`)].filter(Boolean).join(" · ");
    }
    copy.append(title, description, meta);
    button.append(preview, copy);
    // A host that does not serve the example photo hides its card rather than
    // offering an example that cannot open.
    preview.querySelector("img")?.addEventListener("error", () => { button.hidden = true; }, { once:true });
    button.setAttribute("aria-label", `${title.textContent}. ${description.textContent} ${meta.textContent}`);
    return button;
  }
  function renderExampleGoals(host) {
    if (!host) return;
    const goal = exampleProgress()?.goal;
    host.replaceChildren(...EXAMPLES.GOALS.map(id => {
      const button = document.createElement("button");
      button.type = "button";
      peButton(button, "segment", "segment");
      button.dataset.exampleGoal = id;
      button.setAttribute("aria-pressed", goal === id ? "true" : "false");
      button.textContent = exampleGoalLabel(id);
      return button;
    }));
    host.setAttribute("aria-label", exampleCopy("What would you like to do first?", "你想先做什么？"));
  }
  // An empty Canvas: the eight that finish best, in two rows, each saying what it needs. "All 20 examples" has the rest.
  function renderExampleWelcome() {
    if (!exampleWelcome) return;
    exampleWelcome.hidden = !examplesAvailable();
    if (exampleWelcome.hidden) return;
    exampleWelcomeAll.textContent = exampleCopy(`All ${EXAMPLES.SCENARIOS.length} examples`, `全部 ${EXAMPLES.SCENARIOS.length} 个示例`);
    exampleWelcomeList.replaceChildren(...EXAMPLES.first().map(scenario => exampleCard(scenario, { badge:true })));
    // The badge names the agent once PenEcho knows which one is here.
    if (!canvasGuest() && exampleCanvases.agent === undefined) {
      if (typeof window.PenEchoProjects?.agents === "function") void exampleFindAgent().then(() => renderExampleWelcome());
      else addEventListener("DOMContentLoaded", () => renderExampleWelcome(), { once:true });
    }
  }
  function renderExamplesDialog() {
    if (!examplesDialog || !EXAMPLES) return;
    const total = EXAMPLES.SCENARIOS.length;
    examplesDialogTitle.textContent = exampleCopy(`Learn PenEcho in ${total} tries`, `${total} 个示例，快速上手 PenEcho`);
    examplesDialogDescription.textContent = exampleCopy("Each example opens a ready canvas with instant results, Canvas AI actions, or a Line prompt.", "每个示例都会打开一张准备好的画布，支持即时结果、Canvas AI 操作或工作线提示。");
    if (canvasGuest()) examplesDialogDescription.textContent = exampleCopy("Open a working example, explore a saved result, or use a starter sketch or photo on your own canvas.", "打开可交互的示例、查看示例成品，或在自己的画布上使用起始草图和图片。");
    examplesDialogProgress.textContent = exampleProgressText();
    examplesDialogMeter.max = EXAMPLES.SCENARIOS.length;
    examplesDialogMeter.value = exampleTriedCount();
    examplesDialogClose.setAttribute("aria-label", exampleCopy("Close", "关闭"));
    examplesDialogClose.title = exampleCopy("Close", "关闭");
    renderExampleGoals(examplesDialogGoals);
    // One section per category; the chosen one first.
    const goal = exampleProgress()?.goal, goals = goal ? [goal, ...EXAMPLES.GOALS.filter(id => id !== goal)] : EXAMPLES.GOALS;
    examplesDialogList.replaceChildren(...goals.map(id => {
      const section = document.createElement("section"), heading = document.createElement("h3"), grid = document.createElement("div");
      section.className = "examples-dialog-group";
      section.dataset.exampleGroup = id;
      heading.textContent = exampleGoalLabel(id);
      grid.className = "examples-dialog-grid";
      grid.append(...EXAMPLES.ordered(id).map(scenario => exampleCard(scenario, { numbered:true })));
      section.append(heading, grid);
      return section;
    }));
  }
  function renderExampleEntries() {
    const available = examplesAvailable();
    for (const button of document.querySelectorAll("[data-open-examples]")) button.hidden = !available;
    for (const label of document.querySelectorAll('[data-example-label="examples"]')) label.textContent = exampleCopy("Examples", "示例");
    const progress = document.querySelector("#studioNavigatorExamplesProgress");
    if (progress) progress.textContent = `${exampleTriedCount()}/${EXAMPLES.SCENARIOS.length}`;
  }
  function renderExamples() {
    if (!EXAMPLES) return;
    renderExampleEntries();
    renderExampleWelcome();
    if (examplesDialog?.open) renderExamplesDialog();
    if (exampleCoach && !exampleCoach.hidden) renderExampleCoach();
    if (exampleSaved && !exampleSaved.hidden) renderExampleSaved();
  }
  function openExamplesDialog() {
    if (!examplesDialog || !examplesAvailable()) return;
    renderExamplesDialog();
    if (!examplesDialog.open) examplesDialog.showModal();
  }
  function closeExamplesDialog() {
    if (examplesDialog?.open) examplesDialog.close();
  }
  function chooseExampleGoal(goal) {
    exampleSaveProgress(EXAMPLES.setGoal(exampleProgress(), goal));
  }

  // Instant examples run locally. The others only teach anything when a model
  // produces the real result; without one, Notes would fall back to a card that
  // just holds the photo and the Agent would refuse.
  function exampleModelReady(scenario) {
    if (!scenario || scenario.route === "instant") return true;
    if (scenario.route === "agent") return Boolean(exampleCanvases.agent);
    return typeof hasSelectedAiConnection !== "function" || hasSelectedAiConnection();
  }
  function openExampleAiSetup(route = "ai") {
    closeExamplesDialog();
    const target = route === "agent" ? "setup" : "providers";
    if (typeof window.projectLinesOpenSettings === "function" && window.projectLinesOpenSettings(target)) {
      setStatus(route === "agent"
        ? exampleCopy("Set up a local agent, then open this example again.", "请先设置本地 Agent，再重新打开此示例。")
        : exampleCopy("Connect an API provider for Canvas AI, then try this example again.", "请先连接 Canvas AI 的 API 提供商，再重新体验此示例。"));
      return;
    }
    if (route === "agent" && typeof projectLinesLeave === "function" && exampleOnLine()) {
      projectLinesLeave("/projects.html#setup").catch(error => setStatus(String(error?.message || error)));
      return;
    }
    if (!settings.open) openSettings();
    requestAnimationFrame(() => document.querySelector("#settingsNavConnections")?.click());
    setStatus(exampleCopy("Connect an AI model, then tap the highlighted step again.", "请先连接 AI 模型，再点击高亮的步骤。"));
  }
  function exampleSessionCurrent() {
    const session = exampleCanvases.session;
    return session && canvasDocumentsCurrent()?.id === session.documentId ? session : null;
  }
  function exampleCanvasIsEmpty() {
    return !tiles.size && !state.images.length && !state.textBoxes.length && !state.widgets.length
      && !state.animations.length && !state.preservedSnapshotAnimations.length && !state.currentSnapshotId;
  }
  function exampleBox(points) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const point of points) { minX = Math.min(minX, point.x); minY = Math.min(minY, point.y); maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y); }
    return { x:minX, y:minY, w:Math.max(1, maxX - minX), h:Math.max(1, maxY - minY) };
  }
  // Draws the example as real recorded strokes: one Undo step, ranked by Suggest
  // like handwriting, and available as vectors to Finish drawing and Animate sketch.
  function drawExampleInk(scenario, { suggest = true } = {}) {
    // Measure the canvas as it is now; panels may have resized it this frame.
    invalidateCanvasViewportMetrics();
    const strokes = EXAMPLES.strokes(scenario.id), box = EXAMPLE_INK.bounds(strokes),
      view = viewportRect() || { x:SIZE / 2 - 800, y:SIZE / 2 - 500, w:1600, h:1000 },
      scale = Math.min(1 / state.scale, view.w * 0.5 / Math.max(1, box.width), view.h * 0.4 / Math.max(1, box.height)),
      width = box.width * scale, height = box.height * scale,
      x = view.x + (view.w - width) / 2, y = view.y + view.h * 0.34 - height / 2,
      size = state.pen, color = state.inkColor;
    smartSuggestSyncDocument();
    const world = strokes.map(stroke => stroke.map(point => ({ x:x + point.x * scale, y:y + point.y * scale })));
    for (const points of world) {
      if (points.length === 1) dot(points[0], false, size, true, color);
      for (let index = 1; index < points.length; index++) stroke(points[index - 1], points[index], false, size, true, color);
    }
    state.userRevision++;
    saveUserCanvasChange();
    requestCommittedInkRender();
    requestRender();
    window.PenEchoStudioNavigator?.updateDocument?.();
    const placed = { x, y, w:width, h:height };
    // Agent examples are read from the canvas; the Suggest bar would compete with Send.
    if (!suggest) {
      if (typeof refreshDirtyHistoryAfter === "function") refreshDirtyHistoryAfter();
      return placed;
    }
    const historyEntry = state.history.at(-1), now = performance.now();
    for (const points of world) smartSuggestRecordStroke({ id:smartSuggest.nextStrokeId++, points, size, color, box:exampleBox(points), at:now, durationMs:240, historyEntry, exact:true });
    smartSuggest.writingMs += world.length * 240;
    smartSuggest.lastKey = "";
    smartSuggest.jev = null;
    smartSuggest.localReadyAt = now + ASSIST_LOCAL_DELAY_MS;
    smartSuggest.inkReadyAt = smartSuggest.localReadyAt + SMART_SUGGEST_RANK_DELAY_MS;
    // Undo/Redo restore the Suggest input recorded above with this history entry.
    if (typeof refreshDirtyHistoryAfter === "function") refreshDirtyHistoryAfter();
    scheduleAssist();
    return placed;
  }
  // Photo examples go through the normal image import, so the photo is new
  // input for Suggest exactly as if the person had added it themselves.
  function assertExampleDocument(documentId) {
    if (canvasDocumentsCurrent().id !== documentId) throw Error(exampleCopy("The active canvas changed. Open the example again to continue.", "当前画布已切换。请重新打开示例。"));
  }
  async function addExampleImage(scenario, documentId) {
    const response = await fetch(scenario.image.src, { cache:"force-cache" });
    if (!response.ok) throw Error(exampleCopy("The example photo could not be loaded.", "示例照片加载失败。"));
    const blob = await response.blob(), before = state.images.length;
    // Some hosts serve example files as octet-stream; the bytes are a known JPEG.
    const type = blob.type?.startsWith("image/") ? blob.type : "image/jpeg";
    assertExampleDocument(documentId);
    await addImageFile(new File([blob], scenario.image.name, { type }));
    assertExampleDocument(documentId);
    const item = state.images.length > before ? state.images.at(-1) : null;
    if (!item) throw Error(exampleCopy("The example photo could not be added.", "示例照片无法添加。"));
    // Leave image editing so the suggestion bar is not held back.
    if (state.imageEdit && typeof acceptImageEdit === "function") acceptImageEdit();
    return imageBox(item);
  }
  // Centres the example ink in the visible canvas without changing the zoom.
  function centerExampleView(box) {
    invalidateCanvasViewportMetrics();
    const { width, height } = canvasViewportMetrics();
    if (!width || !height) return null;
    state.panX = width / 2 - (box.x + box.w / 2) * state.scale;
    state.panY = height * 0.36 - (box.y + box.h / 2) * state.scale;
    requestRender();
    return { panX:state.panX, panY:state.panY };
  }
  // Panels that open with a new canvas resize it after the ink lands, and the
  // resize keeps the old centre. Recentre after each resize for a moment, until
  // the person pans, zooms or draws.
  function keepExampleCentred(box, session) {
    const viewport = document.querySelector("#viewport");
    if (!viewport || typeof ResizeObserver !== "function") return;
    let timer = 0;
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of ["pointerdown", "wheel"]) viewport.removeEventListener(type, stop, true);
    };
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (exampleCanvases.session === session && exampleSessionCurrent() && !state.drawing && !session.framed) centerExampleView(box);
      }, 60);
    });
    observer.observe(viewport);
    for (const type of ["pointerdown", "wheel"]) viewport.addEventListener(type, stop, true);
    setTimeout(stop, 2500);
  }
  // Where an example's Ask can go: the line of the project Canvas in front, in the local app.
  function exampleOnLine() {
    return typeof projectLinesCanAsk === "function" && projectLinesCanAsk();
  }
  // here: opened on a Canvas made for it, so it never goes on to another one.
  async function openExampleCanvas(id, { here = false } = {}) {
    const scenario = EXAMPLES?.get(id);
    if (!scenario || exampleCanvases.opening || !examplesAvailable()) return false;
    exampleCanvases.opening = true;
    try {
      closeExamplesDialog();
      hideExampleDone();
      hideExampleSaved();
      endExampleSession();
      // An example is a start of its own: the "Draw anywhere" hint has done its job.
      if (typeof doneCanvasHint === "function") doneCanvasHint();
      const guest = canvasGuest(), saved = EXAMPLES.savedResult(scenario.id), agent = !guest && scenario.route === "agent" ? await exampleFindAgent() : null;
      if (guest) await window.PenEchoBrowserDraft.open();
      const empty = exampleCanvasIsEmpty() || typeof projectLinesBlank === "function" && exampleOnLine() && projectLinesBlank();
      // An agent example runs on a line, so it needs a Canvas of its own in a project: a new one in My Canvases, where the example opens.
      // So does any example on a project Canvas that already holds something.
      if (!here && typeof projectLinesDrawOnCanvas === "function" && projectLinesLocal() && (agent && !(exampleOnLine() && empty) || !empty && exampleOnLine())) {
        await projectLinesDrawOnCanvas(null, { linesExample:scenario.id });
        return true;
      }
      // An empty, unsaved canvas is reused; anything else stays open in the workspace.
      if (!empty && await openNewCanvasDialog() === false) return false;
      applyCurrentCanvasGeneratedName(`${exampleCopy("Example", "示例")} · ${exampleText(scenario.title)}`);
      if (state.mode !== "pen") setCanvasMode("pen", { preserveSelection:true });
      // Its saved result shows when what it needs is not here: no model for an AI example, no agent for an agent example.
      const live = !guest && (scenario.route === "instant" || scenario.route === "ai" && exampleModelReady(scenario) || scenario.route === "agent" && agent && exampleOnLine());
      const documentId = canvasDocumentsCurrent().id;
      const box = scenario.image ? await addExampleImage(scenario, documentId) : drawExampleInk(scenario, { suggest:live && scenario.route !== "agent" });
      const session = exampleCanvases.session = { id:scenario.id, documentId, box, status:"waiting", baseline:"", deadline:0 };
      if (guest) state.autoEligible = false;
      exampleCanvases.coachHidden = false;
      centerExampleView(box);
      keepExampleCentred(box, session);
      if (scenario.route === "instant") await exampleCanvasesActionStarted(scenario.action, { box });
      else if (!live && saved) await showExampleSavedResult(scenario, session, saved);
      else if (guest) {
        session.status = "done";
        exampleSaveProgress(EXAMPLES.markTried(exampleProgress(), scenario.id));
        showExampleDone(scenario);
      }
      else if (scenario.route === "agent" && live) await runExampleOnLine(scenario, session);
      else startExampleCoach();
      return true;
    } catch (error) {
      setStatus(error?.message || String(error));
      return false;
    } finally {
      exampleCanvases.opening = false;
    }
  }
  function endExampleSession() {
    clearInterval(exampleCanvases.watchTimer);
    exampleCanvases.watchTimer = 0;
    exampleCanvases.session = null;
    hideExampleCoach();
  }

  // Suggest hook: on an example canvas, the example's action leads and is highlighted.
  function exampleCanvasesAssistView(view, cluster) {
    const session = exampleSessionCurrent();
    if (!session || session.status !== "waiting" || cluster?.result || cluster?.selection || !view?.items) return view;
    const id = EXAMPLES.get(session.id)?.action;
    if (!id || !SMART_SUGGEST?.actionById(id)) return view;
    const target = [...view.items, ...(view.more || [])].find(item => item.id === id) || { id, source:"local" },
      items = [target, ...view.items.filter(item => item.id !== id)].slice(0, Math.max(1, view.items.length)),
      more = [...view.items, ...(view.more || [])].filter(item => item.id !== id && !items.includes(item));
    return { ...view, items, more, confident:true };
  }
  // Executor hook: returns true when the example handled the action itself.
  async function exampleCanvasesActionStarted(id, target) {
    const session = exampleSessionCurrent();
    if (!session || session.status !== "waiting") return false;
    const scenario = EXAMPLES.get(session.id);
    if (id !== scenario.action) {
      endExampleSession();
      return false;
    }
    // Without a model this example cannot show its real result; set one up first.
    if (!exampleModelReady(scenario) && !(id === "plot" && scenario.graph) && !(id === "diagram" && scenario.architecture)) {
      openExampleAiSetup(scenario.route);
      return true;
    }
    session.status = "running";
    if (target) target.example = true;
    hideExampleCoach();
    // Instant examples insert their known result: a graph, or the local
    // architecture diagram of the sketched boxes.
    if (id === "plot" && scenario.graph || id === "diagram" && scenario.architecture) {
      let visible = null;
      try { visible = viewportRect(); } catch {}
      const anchor = target?.box || session.box,
        spec = scenario.graph
          ? SMART_SUGGEST.graphWidgetCommand(scenario.graph, { language:state.language, anchor, visible, canvasSize:SIZE })
          : { tool:"html_widget", pluginId:"general", ...SMART_SUGGEST.graphPlacement({}, { anchor, visible, canvasSize:SIZE }), title:scenario.architecture.title, refreshSeconds:0,
            html:EXAMPLES.architectureDocument(scenario.architecture, state.language) };
      if (spec) {
        hideAssist(scenario.graph ? "example-graph" : "example-diagram");
        const widget = await insertAssistWidget(spec, { place:"beside", assertCurrent:() => assertExampleDocument(session.documentId) });
        if (!widget) throw Error(exampleCopy("The example could not be added. Try opening it again.", "未能添加示例。请重新打开。"));
        assertExampleDocument(session.documentId);
        if (widget) {
          session.framed = true;
          frameExampleResult(session.box, widgetBox(widget));
        }
        consumeDirtyInputScope({ x:session.box.x - 24, y:session.box.y - 24, w:session.box.w + 48, h:session.box.h + 48 });
        smartSuggestInputConsumed(smartSuggest.strokes.at(-1)?.id || 0);
        exampleSaveProgress(EXAMPLES.markTried(exampleProgress(), scenario.id));
        finishExample(session);
        return true;
      }
    }
    exampleSaveProgress(EXAMPLES.markTried(exampleProgress(), scenario.id));
    watchExampleResult(session);
    return false;
  }
  // Runs the active Canvas AI example's exact action directly (works even with Smart Suggestions off).
  function exampleCanvasesRunCurrent() {
    const session = exampleSessionCurrent(), scenario = session && EXAMPLES.get(session.id);
    if (!session || session.status !== "waiting" || !scenario || scenario.route !== "ai") return false;
    if (!exampleModelReady(scenario)) {
      openExampleAiSetup("ai");
      return true;
    }
    if (typeof executeAssistAction !== "function") return false;
    const strokes = (smartSuggest.strokes || []).filter(record => state.history.includes(record.historyEntry));
    const target = { box:{ ...session.box }, newBox:{ ...session.box }, strokes, routing:null, example:true };
    void executeAssistAction({ id:scenario.action }, target);
    return true;
  }
  function exampleSignature() {
    return [state.widgets.length, state.images.length, state.textBoxes.length, state.history.length, state.animations?.length || 0].join("|");
  }
  function exampleBusy() {
    return Boolean(state.activeAI) || smartSuggest.bar?.mode === "working" || Boolean(canvasAgent.running || canvasAgent.requestPending);
  }
  // A result has landed once the canvas changed and nothing is still running.
  function watchExampleResult(session, timeout = EXAMPLE_RESULT_TIMEOUT_MS) {
    clearInterval(exampleCanvases.watchTimer);
    session.baseline = exampleSignature();
    session.deadline = performance.now() + timeout;
    exampleCanvases.watchTimer = setInterval(() => {
      if (exampleCanvases.session !== session || performance.now() > session.deadline) {
        clearInterval(exampleCanvases.watchTimer);
        exampleCanvases.watchTimer = 0;
        return;
      }
      if (!exampleSessionCurrent() || exampleBusy() || exampleSignature() === session.baseline) return;
      clearInterval(exampleCanvases.watchTimer);
      exampleCanvases.watchTimer = 0;
      finishExample(session);
    }, 600);
  }
  function finishExample(session) {
    session.status = "done";
    // Results are live. In Pen a press on a Widget draws, so switch to Hand and
    // let the person use the new graph, card or widget straight away.
    if (exampleSessionCurrent() === session && state.mode !== "hand") setCanvasMode("hand", { preserveSelection:true, skipDraftFinalize:true, preserveWidgetRefinement:true });
    showExampleDone(EXAMPLES.get(session.id));
  }

  // ---------- A Lines example: an unsent Ask on the Canvas's line ----------
  // The sketch is saved with the Canvas, the example's prompt is saved as an unsent Ask on this Canvas's line,
  // and Notes & AI opens beside the Canvas so the person can inspect the prompt, pick a preset or Auto, and click Run.
  async function runExampleOnLine(scenario, session) {
    session.status = "running";
    exampleSaveProgress(EXAMPLES.markTried(exampleProgress(), scenario.id));
    const title = exampleText(scenario.card?.title || EXAMPLES.FIRST.find(card => card.id === scenario.id)?.title || scenario.title);
    try {
      if (typeof projectLinesSaveExampleAsk === "function") {
        await projectLinesSaveExampleAsk({ text:exampleText(scenario.prompt), title });
        setStatus(exampleCopy("Prompt saved on this Canvas's Line. Review it in Notes & AI and click Run.", "提示已保存到此画布的工作线。请在「笔记与 AI」中查看并点击运行。"));
      } else {
        await projectLinesAskOnLine({ text:exampleText(scenario.prompt), title });
        setStatus(exampleCopy("Sent to this Canvas's Line. Its result lands on this Canvas.", "已发送到此画布的工作线，结果会出现在这张画布上。"));
      }
      watchExampleResult(session, EXAMPLE_AGENT_TIMEOUT_MS);
    } catch (error) {
      // The Ask could not be saved: the saved result shows instead, so the example still ends in something.
      setStatus(String(error?.message || error));
      const saved = EXAMPLES.savedResult(scenario.id);
      if (saved) await showExampleSavedResult(scenario, session, saved);
    }
  }

  // ---------- Saved results ----------
  // With no model and no agent, each of the eight that needs one still ends in a result: the one saved with PenEcho,
  // put beside the example's ink at once, and a bar under it saying so and how to make your own.
  async function showExampleSavedResult(scenario, session, address) {
    const response = await fetch(address, { cache:"force-cache" });
    if (!response.ok) throw Error(exampleCopy("The example's saved result could not be loaded.", "示例的保存结果加载失败。"));
    const assertCurrent = () => assertExampleDocument(session.documentId);
    let widget = null;
    if (address.endsWith(".json")) {
      // A note card, as Organize as Note makes one.
      const NOTE = noteCardRuntime(), source = await response.json(), words = source[state.language === "zh" ? "zh" : "en"] || source.en;
      assertCurrent();
      const note = NOTE.normalize({ ...words, created:Date.now(), updated:Date.now(), source:{ kind:"example" } }, { categories:noteCategories(), language:state.language });
      const h = Math.round(Math.max(480, Math.min(2400, session.box.h))), gap = Math.round(Math.max(40, session.box.h * 0.08));
      const box = { x:Math.round(session.box.x + session.box.w + gap), y:Math.round(session.box.y + session.box.h / 2 - h / 2), w:Math.round(h * NOTE.CONTENT.w / NOTE.CONTENT.h), h };
      // The guest preview lives in the browser draft. The note library requires an account.
      widget = canvasGuest() ? await insertAssistWidget({ ...box, title:note.title, html:noteCardDocument(note) }, { place:"exact", assertCurrent }) : await noteCardInsert(note, box);
    } else {
      // A Widget page, in the Canvas's language.
      const html = (await response.text()).replace(/<html lang="en"/, `<html lang="${state.language === "zh" ? "zh" : "en"}"`);
      assertCurrent();
      widget = await insertAssistWidget({ ...exampleSavedPlace(session.box), title:exampleText(scenario.card?.title || scenario.title), html }, { place:"exact", assertCurrent });
    }
    assertCurrent();
    if (!widget) throw Error(exampleCopy("The example could not be added. Try opening it again.", "未能添加示例。请重新打开。"));
    session.status = "done";
    // The example's input has its answer: Suggest does not offer to make it again.
    hideAssist("example-saved");
    consumeDirtyInputScope({ x:session.box.x - 24, y:session.box.y - 24, w:session.box.w + 48, h:session.box.h + 48 });
    smartSuggestInputConsumed(smartSuggest.strokes.at(-1)?.id || 0);
    // The ink and its result are framed together, with room under them for the bar.
    session.framed = true;
    if (widget) frameExampleResult(session.box, widgetBox(widget));
    session.savedWidget = widget?.id || "";
    exampleSaveProgress(EXAMPLES.markTried(exampleProgress(), scenario.id));
    // Results are live: in Hand, the model turns and the buttons press.
    if (exampleSessionCurrent() === session && state.mode !== "hand") setCanvasMode("hand", { preserveSelection:true, skipDraftFinalize:true, preserveWidgetRefinement:true });
    showExampleSaved(session);
  }
  // To the right of the ink, about as tall as it, so the two read side by side.
  function exampleSavedPlace(box) {
    const h = Math.round(Math.max(480, Math.min(2400, Math.max(box.h * 1.2, box.w * 0.8)))), gap = Math.round(Math.max(40, box.h * 0.15));
    return { x:Math.round(box.x + box.w + gap), y:Math.round(box.y + box.h / 2 - h / 2), w:Math.round(h * 1.3), h };
  }
  function frameExampleResult(ink, result) {
    invalidateCanvasViewportMetrics();
    const { width, height } = canvasViewportMetrics();
    if (!width || !height || !result) return;
    const x0 = Math.min(ink.x, result.x), y0 = Math.min(ink.y, result.y), x1 = Math.max(ink.x + ink.w, result.x + result.w), y1 = Math.max(ink.y + ink.h, result.y + result.h);
    const side = width < 700 ? 16 : 48, top = 24, bottom = Math.min(height / 3, width < 700 ? 230 : 180), before = { panX:state.panX, panY:state.panY, scale:state.scale };
    state.scale = Math.max(.05, Math.min(2, (width - side * 2) / Math.max(1, x1 - x0), (height - top - bottom) / Math.max(1, y1 - y0)));
    state.panX = (width - (x1 - x0) * state.scale) / 2 - x0 * state.scale;
    state.panY = top + (height - top - bottom - (y1 - y0) * state.scale) / 2 - y0 * state.scale;
    requestCanvasNavigationPreview(before.panX, before.panY, before.scale);
    requestCoordinatesUpdate();
    requestRender();
  }
  function renderExampleSaved() {
    if (!exampleSaved) return;
    const route = exampleSaved.dataset.route || "ai";
    exampleSavedTitle.textContent = exampleCopy("This is the example's saved result.", "这是示例保存好的结果。");
    if (canvasGuest()) {
      exampleSavedBody.textContent = exampleCopy("You can draw or write beside it.", "你可以在旁边继续书写或绘画。");
      exampleSavedActions.innerHTML = "";
    } else if (route === "ai") {
      exampleSavedBody.textContent = exampleCopy("To run this live with Canvas AI:", "要用 Canvas AI 实时运行：");
      exampleSavedActions.innerHTML = `<button type="button" class="primary" data-example-setup="providers">${exampleCopy("Set up Canvas AI", "设置 Canvas AI")}</button>`;
    } else {
      exampleSavedBody.textContent = exampleCopy("To run this on a Line with your own agent:", "要在工作线上用自己的 Agent 运行：");
      exampleSavedActions.innerHTML = window.PenEchoProjects?.toAskAIHTML?.(state.language === "zh" ? "zh" : "en")
        || `<button type="button" class="primary" data-pls-setup>${exampleCopy("Set up an agent", "设置 Agent")}</button>`;
    }
    exampleSavedClose.setAttribute("aria-label", exampleCopy("Close", "关闭"));
    exampleSavedClose.title = exampleCopy("Close", "关闭");
  }
  // Under the result while it is in view; at the bottom of the Canvas when it is not. Looked at a few times a second, never every frame.
  function placeExampleSaved() {
    const id = exampleSaved?.dataset.widgetId, widget = id && state.widgets.find(item => item.id === id), viewportElement = document.querySelector("#viewport");
    const frame = viewportElement && pageLayoutRect(viewportElement), card = pageLayoutRect(exampleSaved), style = runtimeElementStyle(exampleSaved, "example-saved");
    if (!frame || !card || !style) return;
    const at = widget ? exampleInkScreenRect(widgetBox(widget)) : null;
    const under = at && at.bottom + card.height + 16 < frame.bottom && at.right > frame.left && at.left < frame.right && at.bottom > frame.top;
    const left = under ? Math.max(frame.left + 12, Math.min(at.left, frame.right - card.width - 12)) : frame.left + (frame.width - card.width) / 2;
    style.setProperty("left", `${Math.round(left)}px`);
    style.setProperty("top", `${Math.round(under ? at.bottom + 10 : frame.bottom - card.height - 84)}px`);
  }
  function showExampleSaved(session) {
    if (!exampleSaved) return;
    exampleSaved.dataset.route = EXAMPLES.get(session.id)?.route || "ai";
    renderExampleSaved();
    exampleSaved.dataset.documentId = session.documentId;
    exampleSaved.dataset.widgetId = session.savedWidget || "";
    exampleSaved.hidden = false;
    placeExampleSaved();
    clearInterval(exampleCanvases.savedTimer);
    exampleCanvases.savedTimer = setInterval(() => {
      if (exampleSaved.hidden || canvasDocumentsCurrent()?.id !== exampleSaved.dataset.documentId) hideExampleSaved();
      else placeExampleSaved();
    }, 250);
  }
  function hideExampleSaved() {
    clearInterval(exampleCanvases.savedTimer);
    exampleCanvases.savedTimer = 0;
    if (exampleSaved) exampleSaved.hidden = true;
  }

  function showExampleDone(scenario) {
    if (!exampleDone || !scenario) return;
    const next = exampleNextUntried(scenario.id), total = EXAMPLES.SCENARIOS.length, tried = exampleTriedCount();
    exampleDone.dataset.exampleId = scenario.id;
    exampleDone.dataset.documentId = canvasDocumentsCurrent()?.id || "";
    exampleDone.dataset.nextId = next?.id || "";
    exampleDoneTitle.textContent = tried >= total ? exampleCopy(`You tried all ${total} examples`, `${total} 个示例都体验过了`) : `${exampleCopy(`You tried “${exampleText(scenario.title)}”`, `已体验“${exampleText(scenario.title)}”`)} · ${exampleProgressText()}`;
    exampleDoneBody.textContent = [exampleText(scenario.learned), exampleText(scenario.tip)].filter(Boolean).join(" ");
    if (canvasGuest()) {
      if (scenario.route === "instant") exampleDoneBody.textContent = exampleText(EXAMPLES.FIRST.find(card => card.id === scenario.id)?.description);
      else {
        exampleDoneTitle.textContent = exampleText(scenario.title);
        exampleDoneBody.textContent = canvasGuestAiRestricted()
          ? exampleCopy("This starter is yours to edit. Draw or write beside it.", "你可以编辑这个示例，也可以在旁边书写或绘画。")
          : exampleCopy("This starter is yours to edit. Select part of it and choose Run AI to ask a question.", "你可以编辑这个示例。选中一部分，点击「运行 AI」即可提问。");
      }
    }
    exampleDoneNext.hidden = !next;
    exampleDoneNext.textContent = next ? `${exampleCopy("Next", "下一个")}: ${exampleText(next.title)}` : "";
    exampleDoneOwn.textContent = exampleCopy("Start my own canvas", "新建我的画布");
    exampleDoneClose.setAttribute("aria-label", exampleCopy("Close", "关闭"));
    exampleDoneClose.title = exampleCopy("Close", "关闭");
    exampleDone.hidden = false;
    // The bar belongs to its example canvas; switching canvases dismisses it.
    clearInterval(exampleCanvases.doneTimer);
    exampleCanvases.doneTimer = setInterval(() => {
      if (exampleDone.hidden || canvasDocumentsCurrent()?.id !== exampleDone.dataset.documentId) hideExampleDone();
    }, 800);
  }
  function hideExampleDone() {
    clearInterval(exampleCanvases.doneTimer);
    exampleCanvases.doneTimer = 0;
    if (exampleDone) exampleDone.hidden = true;
  }

  function renderExampleCoach() {
    const session = exampleCanvases.session, scenario = session && EXAMPLES.get(session.id);
    if (!scenario) return;
    const group = EXAMPLES.ordered(scenario.category), number = group.indexOf(scenario) + 1;
    exampleCoachKicker.textContent = `${exampleGoalLabel(scenario.category)} · ${exampleCopy(`${number} of ${group.length}`, `${number}/${group.length}`)} · ${exampleFeatureLabel(scenario.feature)}`;
    exampleCoachTitle.textContent = exampleText(scenario.title);
    const needsModel = !exampleModelReady(scenario) && !scenario.graph && !scenario.architecture;
    exampleCoachBody.textContent = needsModel
      ? exampleCopy("This example needs a Canvas AI model, and none is connected yet. Set up an API provider, then try it.", "此示例需要 Canvas AI 模型，目前尚未连接。请先设置 API 提供商，再来体验。")
      : exampleText(scenario.coach);
    const action = SMART_SUGGEST?.actionById?.(scenario.action);
    const canRunDirect = !needsModel && scenario.route === "ai" && typeof executeAssistAction === "function";
    if (exampleCoachRun) {
      exampleCoachRun.hidden = !canRunDirect;
      exampleCoachRun.textContent = action
        ? SMART_SUGGEST.label(action, state.language, { illustrationStyle:state.illustrationStyle })
        : exampleCopy("Run AI", "运行 AI");
    }
    exampleCoachSetup.hidden = !needsModel;
    exampleCoachSetup.textContent = exampleCopy("Set up Canvas AI", "设置 Canvas AI");
    exampleCoachTip.textContent = exampleText(scenario.tip);
    exampleCoachTip.hidden = !scenario.tip || scenario.route === "agent";
    exampleCoachAll.textContent = exampleCopy("All examples", "全部示例");
    exampleCoachHide.textContent = exampleCopy("Got it", "知道了");
  }
  function exampleInkScreenRect(box) {
    const viewportElement = document.querySelector("#viewport"), frame = viewportElement ? pageLayoutRect(viewportElement) : null;
    if (!frame) return null;
    const left = frame.left + box.x * state.scale + state.panX, top = frame.top + box.y * state.scale + state.panY,
      width = box.w * state.scale, height = box.h * state.scale;
    return { left, top, right:left + width, bottom:top + height, width, height };
  }
  function exampleCoachTarget(session, scenario) {
    // An example that was made for the Agent's box has nothing on the page to point at.
    if (scenario.route === "agent") return null;
    const chip = document.querySelector(`:is(#smartSuggestLayer:not([hidden]), #aiToolsSection) > .assist-bar[data-mode="suggest"] [data-suggestion="${scenario.action}"]`);
    if (chip?.getClientRects().length) return { rect:pageLayoutRect(chip), placement:"bottom" };
    return smartSuggestActive() ? null : { rect:exampleInkScreenRect(session.box), placement:"bottom" };
  }
  function positionExampleCoach() {
    const session = exampleSessionCurrent(), scenario = session && EXAMPLES.get(session.id);
    if (!scenario || session.status !== "waiting" || exampleCanvases.coachHidden || state.viewMode || examplesDialog?.open) { if (exampleCoach) exampleCoach.hidden = true; return; }
    const target = exampleCoachTarget(session, scenario);
    if (!target?.rect || !TOUR.rectHasArea(target.rect)) { exampleCoach.hidden = true; return; }
    const wasHidden = exampleCoach.hidden;
    // Connecting a model while the coachmark is up swaps "Set up AI" for the steps.
    const ready = exampleModelReady(scenario);
    if (wasHidden || exampleCanvases.coachReady !== ready) { exampleCanvases.coachReady = ready; renderExampleCoach(); }
    exampleCoach.hidden = false;
    const card = pageLayoutRect(exampleCoach),
      position = TOUR.placeCoachmark(target.rect, { width:card.width, height:card.height }, canvasOverlayViewport(), target.placement, { margin:12, gap:14, arrowMargin:22 }),
      style = runtimeElementStyle(exampleCoach, "example-coach");
    style?.setProperty("left", `${Math.round(position.x)}px`);
    style?.setProperty("top", `${Math.round(position.y)}px`);
    style?.setProperty("--example-coach-arrow", `${Math.round(position.arrowOffset)}px`);
    exampleCoach.dataset.placement = position.placement;
  }
  function startExampleCoach() {
    clearInterval(exampleCanvases.coachTimer);
    renderExampleCoach();
    positionExampleCoach();
    exampleCanvases.coachTimer = setInterval(() => {
      if (!exampleCanvases.session || exampleCanvases.session.status !== "waiting") { hideExampleCoach(); return; }
      positionExampleCoach();
    }, 200);
  }
  function hideExampleCoach() {
    clearInterval(exampleCanvases.coachTimer);
    exampleCanvases.coachTimer = 0;
    if (exampleCoach) exampleCoach.hidden = true;
  }

  function exampleCardClick(event) {
    const goal = event.target.closest?.("button[data-example-goal]");
    if (goal) { chooseExampleGoal(goal.dataset.exampleGoal); return; }
    const card = event.target.closest?.("[data-example-id]");
    if (card) void openExampleCanvas(card.dataset.exampleId);
  }
  if (EXAMPLES) {
    exampleWelcome?.addEventListener("click", exampleCardClick);
    // The welcome sits over the canvas: keep presses on its controls from drawing.
    exampleWelcome?.addEventListener("pointerdown", event => { if (event.target.closest?.("button")) event.stopPropagation(); });
    exampleWelcomeAll?.addEventListener("click", openExamplesDialog);
    examplesDialog?.addEventListener("click", event => {
      if (event.target === examplesDialog) { closeExamplesDialog(); return; }
      exampleCardClick(event);
    });
    examplesDialogClose?.addEventListener("click", closeExamplesDialog);
    for (const button of document.querySelectorAll("[data-open-examples]")) button.addEventListener("click", () => {
      const menu = button.closest("#canvasMoreMenu");
      if (menu) { menu.hidden = true; document.querySelector("#canvasMoreBtn")?.setAttribute("aria-expanded", "false"); }
      openExamplesDialog();
    });
    exampleCoachAll?.addEventListener("click", openExamplesDialog);
    exampleCoachHide?.addEventListener("click", () => { exampleCanvases.coachHidden = true; hideExampleCoach(); });
    exampleCoachRun?.addEventListener("click", () => { exampleCanvasesRunCurrent(); });
    exampleCoachSetup?.addEventListener("click", () => {
      const scenario = exampleCanvases.session && EXAMPLES.get(exampleCanvases.session.id);
      openExampleAiSetup(scenario?.route || "ai");
    });
    exampleCoach?.addEventListener("keydown", event => { if (event.key === "Escape") { exampleCanvases.coachHidden = true; hideExampleCoach(); } });
    for (const element of [exampleCoach, exampleDone]) element?.addEventListener("pointerdown", event => event.stopPropagation());
    exampleDoneNext?.addEventListener("click", () => { const next = exampleDone.dataset.nextId; if (next) void openExampleCanvas(next); });
    exampleDoneOwn?.addEventListener("click", () => { hideExampleDone(); endExampleSession(); canvasDocumentsUiAction(openNewCanvasDialog); });
    exampleDoneClose?.addEventListener("click", hideExampleDone);
    exampleSavedClose?.addEventListener("click", hideExampleSaved);
    exampleSaved?.addEventListener("pointerdown", event => event.stopPropagation());
    exampleSaved?.addEventListener("click", event => {
      const canvasSetup = event.target.closest?.("[data-example-setup]");
      if (canvasSetup) {
        event.preventDefault();
        openExampleAiSetup("ai");
        return;
      }
      const setup = event.target.closest?.("[data-pls-setup]");
      if (!setup) return;
      event.preventDefault();
      openExampleAiSetup("agent");
    });
    window.addEventListener("penecho:languagechange", renderExamples);
    renderExamples();
  }
  window.PenEchoExamples = Object.freeze({
    open:(id, options) => openExampleCanvas(id, options),
    openDialog:openExamplesDialog,
    progress:() => ({ ...exampleProgress() }),
    refresh:() => { exampleCanvases.agent = undefined; renderExamples(); },
  });
