// The sidebar beside the Canvas.
  function projectLinesRailShow(open, { remember = true } = {}) {
    const rail = projectLinesRail;
    if (!rail.element) return;
    rail.open = open;
    const hadFocus = rail.element.contains(document.activeElement);
    // Hidden, the rail is gone: nothing of it runs beside the drawing.
    if (open && !rail.frame) projectLinesRailFrame();
    if (!open) { rail.frame = null; rail.element.replaceChildren(); rail.element.classList.remove("over"); }
    rail.element.hidden = !open;
    document.documentElement.classList.toggle("project-lines-rail-open", open);
    rail.button.hidden = open;
    rail.button.setAttribute("aria-expanded", String(open));
    if (!open && hadFocus) rail.button.focus({ preventScroll:true });
    // A narrow window starts without the rail every time, so what you choose there is for this visit.
    if (remember && !projectLinesNarrow()) try { localStorage.setItem(PROJECT_LINES_RAIL_HIDDEN_KEY, open ? "0" : "1"); } catch { /* It only forgets whether the rail was hidden. */ }
  }
  function projectLinesShellSyncUi({ railHidden, fullscreen, canGoBack, canGoForward } = {}) {
    if (!projectLinesInShell) return;
    const root = document.documentElement;
    if (typeof railHidden === "boolean") {
      root.classList.toggle("shell-rail-hidden", railHidden);
      if (projectLinesRail.button) {
        projectLinesRail.button.hidden = !railHidden || Boolean(projectLinesTarget?.draft);
        projectLinesRail.button.setAttribute("aria-expanded", String(!railHidden));
      }
    }
    if (typeof fullscreen === "boolean") {
      root.classList.toggle("is-desktop-fullscreen", fullscreen);
    }
    if (typeof canGoBack === "boolean" || typeof canGoForward === "boolean") {
      window.PenEchoCanvasNav?.sync?.({ canGoBack, canGoForward });
    }
  }
  function projectLinesRailLabels() {
    const { button, element } = projectLinesRail, zh = projectLinesZh();
    if (!button) return;
    button.title = zh ? "显示项目" : "Show projects"; button.setAttribute("aria-label", button.title);
    if (!element) return;
    element.setAttribute("aria-label", zh ? "项目" : "Projects");
    if (projectLinesRail.frame) projectLinesRail.frame.title = element.getAttribute("aria-label");
  }
  function projectLinesBindRail() {
    const toggle = document.querySelector("#studioNavigatorToggle"), root = document.documentElement;
    if (projectLinesInShell) {
      // The parent persistent shell already renders the real sidebar (#rail); never spawn a duplicate ?embed=rail iframe.
      window.projectLinesRailed = Boolean(projectLinesTarget && !projectLinesTarget.draft) && projectLinesLocal();
      root.classList.toggle("project-lines-railed", window.projectLinesRailed);
      root.classList.remove("project-lines-rail-open");
      if (toggle && !projectLinesRail.button) {
        const button = projectLinesRail.button = document.createElement("button");
        button.id = "projectLinesRailShow"; button.type = "button"; button.className = "studio-navigator-toggle project-lines-rail-show";
        button.dataset.peButton = "toolbar"; button.dataset.peDensity = "compact";
        projectLinesRailLabels();
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16"/></svg>`;
        button.addEventListener("click", () => projectLinesShellTell({ showRail:true }));
        toggle.after(button);
      }
      projectLinesShellSyncUi({ railHidden:root.classList.contains("shell-rail-hidden") });
      return window.projectLinesRailed;
    }
    if (projectLinesRail.element) return true;
    // Without it the page is as it was: its own sidebar, and its link back to the project.
    if (!projectLinesHasRail() || !toggle) { window.projectLinesRailed = false; root.classList.remove("project-lines-railed", "project-lines-rail-open"); return false; }
    const zh = projectLinesZh(), rail = projectLinesRail;
    root.classList.add("project-lines-railed");
    const element = rail.element = document.createElement("aside");
    element.id = "projectLinesRail"; element.className = "project-lines-rail";
    element.setAttribute("aria-label", zh ? "项目" : "Projects");
    document.body.append(element);
    // Where the Canvas's own sidebar button was, and where the Projects page brings its rail back from.
    const button = rail.button = document.createElement("button");
    button.id = "projectLinesRailShow"; button.type = "button"; button.className = "studio-navigator-toggle project-lines-rail-show";
    button.dataset.peButton = "toolbar"; button.dataset.peDensity = "compact";
    button.setAttribute("aria-controls", "projectLinesRail");
    button.title = zh ? "显示项目" : "Show projects"; button.setAttribute("aria-label", button.title);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16"/></svg>`;
    button.addEventListener("click", () => projectLinesRailShow(true));
    toggle.after(button);
    const maxRailWidth = 1.5 * parseFloat(getComputedStyle(root).getPropertyValue("--project-lines-rail-default-width"));
    addEventListener("message", event => {
      const said = event.data;
      if (event.origin !== location.origin || !rail.frame || event.source !== rail.frame.contentWindow || said?.source !== "penecho-lines-rail") return;
      if (Number.isFinite(said.width) && said.width >= 40 && said.width <= maxRailWidth) root.style.setProperty("--project-lines-rail-width", `${said.width}px`);
      if (said.hide === true) projectLinesRailShow(false);
      if (typeof said.over === "boolean") element.classList.toggle("over", said.over);
      if (typeof said.say === "string" && said.say) setStatus(said.say.slice(0, 300));
      // Anywhere the rail leads is a whole page: the Canvas is saved, then it opens.
      if (typeof said.leave === "string" && said.leave.startsWith("/") && !said.leave.startsWith("//") && !rail.leaving) {
        rail.leaving = true;
        if (projectLinesIsSettingsLeave(said.leave)) projectLinesSettingsReturnUrl();
        projectLinesLeave(said.leave).catch(error => {
          rail.leaving = false;
          setStatus(String(error.message || error));
          // The rail had already turned to where it was going.
          if (rail.open) projectLinesRailFrame();
        });
      }
    });
    let hidden = projectLinesNarrow();
    if (!hidden) try { hidden = localStorage.getItem(PROJECT_LINES_RAIL_HIDDEN_KEY) === "1"; } catch { /* It starts shown. */ }
    projectLinesRailShow(!hidden, { remember:false });
    // Back to a page that had already left starts it again, with its Canvas open and its rail alive.
    addEventListener("pageshow", event => { if (event.persisted && rail.leaving) location.reload(); });
    return true;
  }

  // ---------- Working-copy tracking and My Canvases blank helper ----------
  const PROJECT_LINES_DOCS_KEY = "penecho-lines-docs", PROJECT_LINES_BLANK_KEY = "penecho-lines-blank";
  function projectLinesKnownDocs() {
    try { const list = JSON.parse(localStorage.getItem(PROJECT_LINES_DOCS_KEY) || "[]"); return Array.isArray(list) ? list.filter(id => typeof id === "string") : []; } catch { return []; }
  }
  // The copy this browser holds of a project's Canvas is only its working copy: the Canvas itself is in the project's folder.
  function projectLinesRememberDoc(id) {
    try { localStorage.setItem(PROJECT_LINES_DOCS_KEY, JSON.stringify([id, ...projectLinesKnownDocs().filter(known => known !== id)].slice(0, 300))); } catch { /* It is then taken for a draft, and the page stays as it was. */ }
  }
  async function projectLinesJson(path, body) {
    const response = await projectLinesFetch(path, { method:body ? "POST" : "GET", credentials:"same-origin", headers:{ accept:"application/json", ...(body ? { "content-type":"application/json" } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  }
  // The address of a new, blank Canvas in My Canvases. One made earlier that nothing was ever drawn on is used again, so opening PenEcho leaves no empty folders behind.
  async function projectLinesBlankCanvas() {
    let blank = null;
    try { blank = JSON.parse(localStorage.getItem(PROJECT_LINES_BLANK_KEY) || "null"); } catch { /* A new one is made. */ }
    // The Canvas open here is never "the new one", even while nothing of it has reached its folder yet.
    if (blank && projectLinesTarget && blank.project === projectLinesTarget.project && blank.source === projectLinesTarget.source) blank = null;
    if (blank && typeof blank.project === "string" && typeof blank.source === "string") {
      const info = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(blank.project)}/canvas?${new URLSearchParams({ path:blank.source })}`).catch(() => null);
      if (!info || info.exists !== false) blank = null;
    } else blank = null;
    if (!blank) {
      const mine = (await projectLinesJson("/api/lines/my-canvases", {})).project;
      if (!mine?.id) throw Error("My Canvases was not made.");
      const held = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(mine.id)}/state`).catch(() => null), n = (Array.isArray(held?.pictures) ? held.pictures.length : 0) + 1;
      const made = await projectLinesJson(`/api/lines/projects/${encodeURIComponent(mine.id)}/canvases`, { title:projectLinesZh() ? `画布 ${n}` : `Canvas ${n}` });
      if (!made?.source) throw Error("The Canvas was not made.");
      blank = { project:mine.id, source:made.source, title:made.title || "" };
      try { localStorage.setItem(PROJECT_LINES_BLANK_KEY, JSON.stringify(blank)); } catch { /* The next time simply makes another. */ }
    }
    return `/?${new URLSearchParams({ linesProject:blank.project, linesCanvas:blank.source, linesTitle:blank.title, linesBack:blank.project })}`;
  }
  // An example that needs a line, from a page that has none to give it: a new Canvas in My Canvases, opened in this tab.
  async function projectLinesDrawOnCanvas(button = null, extra = {}) {
    if (button) button.disabled = true;
    try {
      const address = await projectLinesBlankCanvas(), query = new URLSearchParams(extra), to = query.size ? `${address}&${query}` : address;
      // A project's Canvas is saved before the page goes.
      if (projectLinesTarget) await projectLinesLeave(to); else location.assign(to);
    } catch (error) {
      if (button) button.disabled = false;
      setStatus(String(error?.message || error));
    }
  }

  window.PenEchoCanvasNavGo = dir => {
    const step = dir < 0 ? -1 : 1;
    if (projectLinesInShell) {
      projectLinesShellTell({ historyGo: step });
      return;
    }
    if (projectLinesTarget) {
      void projectLinesTurn(async () => {
        await projectLinesFlushAndDeactivate({ showCover: false });
        history.go(step);
      }).catch(error => setStatus(String(error?.message || error)));
      return;
    }
    history.go(step);
  };

  function projectLinesSyncLinks(railed) {
    const links = [...document.querySelectorAll("[data-project-lines-link]")];
    const destination = projectLinesDestination();
    const toFiles = /\/(files|canvases)$/.test(projectLinesTarget?.back || "");
    const toLine = /\/line\/[^/]+(?:\/[^/]+)?$/.test(projectLinesTarget?.back || "");
    const draft = Boolean(projectLinesTarget?.draft);
    for (const link of links) {
      link.href = destination;
      // Railed project Canvases use the unified top-left Back/Forward buttons instead of a separate Back button.
      link.hidden = Boolean(railed && !draft);
      const svg = link.querySelector("svg");
      if (svg) svg.innerHTML = (toFiles || toLine) ? '<path d="M15 6l-6 6 6 6"/>' : '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>';
      link.classList.toggle("project-lines-back", Boolean(toLine && !draft && !railed));
      if (toLine && !draft && !railed && link.parentElement?.firstElementChild !== link) {
        link.parentElement.prepend(link);
      }
      const label = draft ? (projectLinesZh() ? "完成" : "Done") : toLine ? (projectLinesZh() ? "返回任务" : "Back to task") : toFiles ? (projectLinesZh() ? "返回" : "Back") : projectLinesTarget ? (projectLinesZh() ? "返回项目" : "Back to project") : projectLinesZh() ? "项目" : "Projects";
      const labelEl = link.querySelector("[data-project-lines-label]");
      if (labelEl) labelEl.textContent = label;
      link.setAttribute("aria-label", label);
      link.title = label;
      if (!projectLinesLinksBound) {
        link.addEventListener("click", event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          projectLinesLeave(projectLinesDestination()).catch(error => setStatus(String(error.message || error)));
        });
      }
    }
    projectLinesLinksBound = true;
  }

  // The language was changed while the Canvas is open: what is written here from code is written again.
  window.addEventListener("penecho:languagechange", () => {
    if (!projectLinesLinksBound || !projectLinesLocal()) return;
    projectLinesSyncLinks(Boolean(window.projectLinesRailed));
    if (!projectLinesTarget) return;
    projectLinesSyncMoreMenu();
    projectLinesRenderContextStrip();
    projectLinesPanelLabels();
    projectLinesRailLabels();
    projectLinesShowSaved();
  });

  function projectLinesSwitchTarget(next, requestId = "") {
    if (!projectLinesInShell || !next?.project || !next?.source) return;
    void projectLinesTurn(stop => projectLinesSwitch(next, requestId, stop)).catch(error => setStatus(String(error?.message || error)));
  }
