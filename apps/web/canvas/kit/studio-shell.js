"use strict";
// PenEcho Studio shell: presentation-only helpers for studio-shell.css.
// Controls here forward to existing Canvas buttons, so the Canvas runtime
// keeps its own flows, state and side effects unchanged.
(() => {
  const COPY = {
    en: {
      welcomeActions: "Start with PenEcho",
      welcomeMcp: "Connect your AI via MCP",
      history: "History",
      navBack: "Back",
      navForward: "Forward",
    },
    zh: {
      welcomeActions: "开始使用 PenEcho",
      welcomeMcp: "通过 MCP 连接你的 AI",
      history: "历史记录",
      navBack: "后退",
      navForward: "前进",
    },
  };

  const navHistGroup = document.querySelector("#canvasNavHist");
  const navBackBtn = document.querySelector("#canvasNavBack");
  const navForwardBtn = document.querySelector("#canvasNavForward");
  const navKeyPrefix = /Mac|iPhone|iPad/.test(navigator.platform || "") ? "⌘" : "Ctrl+";
  let shellNavOverride = null;

  function navApiOf(win) {
    try {
      const nav = win?.navigation;
      return nav && typeof nav.canGoBack === "boolean" ? nav : null;
    } catch { return null; }
  }

  function canvasMayGo(dir) {
    if (shellNavOverride) {
      const value = dir < 0 ? shellNavOverride.canGoBack : shellNavOverride.canGoForward;
      if (typeof value === "boolean") return value;
    }
    const own = navApiOf(window);
    const top = window.top && window.top !== window ? navApiOf(window.top) : null;
    if (!own && !top) return true;
    return dir < 0 ? Boolean(own?.canGoBack || top?.canGoBack) : Boolean(own?.canGoForward || top?.canGoForward);
  }

  function syncCanvasNav(override) {
    if (override && typeof override === "object") {
      shellNavOverride = {
        canGoBack: typeof override.canGoBack === "boolean" ? override.canGoBack : shellNavOverride?.canGoBack,
        canGoForward: typeof override.canGoForward === "boolean" ? override.canGoForward : shellNavOverride?.canGoForward,
      };
    }
    const copy = COPY[language()];
    if (navHistGroup) navHistGroup.setAttribute("aria-label", copy.history);
    if (navBackBtn) {
      navBackBtn.setAttribute("aria-label", copy.navBack);
      navBackBtn.title = `${copy.navBack} (${navKeyPrefix}[)`;
      navBackBtn.disabled = !canvasMayGo(-1);
    }
    if (navForwardBtn) {
      navForwardBtn.setAttribute("aria-label", copy.navForward);
      navForwardBtn.title = `${copy.navForward} (${navKeyPrefix}])`;
      navForwardBtn.disabled = !canvasMayGo(1);
    }
  }

  function goCanvasHistory(dir) {
    const step = dir < 0 ? -1 : 1;
    if (!canvasMayGo(step)) return;
    if (typeof window.PenEchoCanvasNavGo === "function") {
      window.PenEchoCanvasNavGo(step);
      return;
    }
    history.go(step);
  }

  if (navHistGroup) {
    navHistGroup.addEventListener("click", (event) => {
      const btn = event.target instanceof Element ? event.target.closest("[data-canvas-nav]") : null;
      if (!btn || btn.disabled) return;
      goCanvasHistory(Number(btn.dataset.canvasNav) || -1);
    });
    const scheduleNavSync = () => setTimeout(() => syncCanvasNav(), 0);
    const ownNav = navApiOf(window);
    const topNav = window.top && window.top !== window ? navApiOf(window.top) : null;
    if (ownNav?.addEventListener) ownNav.addEventListener("currententrychange", scheduleNavSync);
    if (topNav && topNav !== ownNav && topNav.addEventListener) topNav.addEventListener("currententrychange", scheduleNavSync);
    window.addEventListener("hashchange", scheduleNavSync);
    window.addEventListener("popstate", scheduleNavSync);
    document.addEventListener("keydown", (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || (event.key !== "[" && event.key !== "]")) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      goCanvasHistory(event.key === "[" ? -1 : 1);
    });
  }
  window.PenEchoCanvasNav = Object.freeze({ sync: syncCanvasNav });

  function language() {
    return String(document.documentElement.lang || "").toLowerCase().startsWith("zh") ? "zh" : "en";
  }

  function applyCopy() {
    const copy = COPY[language()];
    for (const element of document.querySelectorAll("[data-shell-copy]")) {
      const text = copy[element.dataset.shellCopy];
      if (text && element.textContent !== text) element.textContent = text;
    }
    for (const element of document.querySelectorAll("[data-shell-aria]")) {
      const text = copy[element.dataset.shellAria];
      if (text && element.getAttribute("aria-label") !== text) element.setAttribute("aria-label", text);
    }
    syncCanvasNav();
  }

  function clickExisting(selector) {
    const target = document.querySelector(selector);
    if (!target || target.disabled || target.hidden || (target.closest("[hidden]") && !target.closest("#canvasCommandProxies"))) return false;
    target.click();
    return true;
  }

  // data-shell-forward="#first,#second" clicks each existing control in order,
  // one frame apart, so a closing surface finishes before the next one opens.
  function forward(steps) {
    const [selector, ...rest] = steps;
    if (!selector || !clickExisting(selector)) return;
    if (rest.length) requestAnimationFrame(() => requestAnimationFrame(() => forward(rest)));
  }

  // Title bar "More" menu: nested submenus, keyboard/pointer navigation,
  // and forwarding to command proxies kept in the DOM for legacy hooks.
  const moreButton = document.querySelector("#canvasMoreBtn");
  const moreMenu = document.querySelector("#canvasMoreMenu");
  const moreRootPanel = moreMenu?.querySelector('[data-more-panel="root"]');
  let activeSubmenuName = "";
  function isGuestMode() {
    return document.documentElement.dataset.penechoGuestAi === "true";
  }
  function isNarrowMoreViewport() {
    return Boolean(window.matchMedia?.("(max-width: 740px)")?.matches);
  }
  function submenuPanel(name) {
    return name ? moreMenu?.querySelector(`[data-more-submenu="${CSS.escape(name)}"]`) || null : null;
  }
  function moreItems() {
    if (!moreMenu) return [];
    const activePanel = submenuPanel(activeSubmenuName) || moreRootPanel || moreMenu;
    const guest = isGuestMode();
    return [...activePanel.querySelectorAll('[role="menuitem"], [data-more-back]')].filter((item) => !item.hidden && !item.disabled && !(guest && item.hasAttribute("data-penecho-guest-hide")));
  }
  function syncMoreItems() {
    if (!moreMenu) return;
    const guest = isGuestMode();
    for (const item of moreMenu.querySelectorAll("[data-shell-forward]")) {
      const target = document.querySelector(String(item.dataset.shellForward).split(",")[0]);
      item.hidden = !target || target.hidden;
      item.disabled = Boolean(target?.disabled);
    }
    const saveToProj = moreMenu.querySelector("#moreSaveToProjectBtn");
    const openProj = moreMenu.querySelector("#moreOpenProjectsLink");
    const sepDraft = moreMenu.querySelector("#moreSepDraft");
    if (sepDraft) {
      const hasDraft = Boolean((saveToProj && !saveToProj.hidden) || (openProj && !openProj.hidden));
      sepDraft.hidden = !hasDraft;
    }
    // Inside the Lines / Cloud One Window shell, Settings is always visible in the left rail.
    // Only standalone Canvas pages without a rail keep a Settings entry here.
    const standaloneSettings = moreMenu.querySelector("#canvasMoreStandaloneSettingsBtn");
    const sepStandalone = moreMenu.querySelector("#moreSepStandalone");
    const inRailShell = Boolean(document.body.classList.contains("project-lines-canvas") || window.projectLinesInShell || window.projectLinesRailed);
    if (standaloneSettings) standaloneSettings.hidden = inRailShell;
    if (sepStandalone) sepStandalone.hidden = inRailShell;
    const delBtn = moreMenu.querySelector("#moreDeleteCanvasBtn");
    const sepDanger = moreMenu.querySelector("#moreSepDanger");
    if (sepDanger && delBtn) sepDanger.hidden = delBtn.hidden || guest;
  }
  function closeSubmenu({ focusParent = false } = {}) {
    const prevName = activeSubmenuName;
    activeSubmenuName = "";
    if (!moreMenu) return;
    delete moreMenu.dataset.submenuOpen;
    for (const sub of moreMenu.querySelectorAll("[data-more-submenu]")) {
      sub.hidden = true;
      delete sub.dataset.align;
    }
    for (const trigger of moreMenu.querySelectorAll("[data-more-sub]")) {
      trigger.setAttribute("aria-expanded", "false");
    }
    if (focusParent && prevName) {
      moreMenu.querySelector(`[data-more-sub="${CSS.escape(prevName)}"]`)?.focus({ preventScroll: true });
    }
  }
  function openSubmenu(name, { focus = "" } = {}) {
    const panel = submenuPanel(name);
    if (!moreMenu || !panel) return;
    if (activeSubmenuName && activeSubmenuName !== name) closeSubmenu();
    syncMoreItems();
    activeSubmenuName = name;
    moreMenu.dataset.submenuOpen = name;
    for (const sub of moreMenu.querySelectorAll("[data-more-submenu]")) {
      const match = sub === panel;
      sub.hidden = !match;
      if (!match) delete sub.dataset.align;
    }
    for (const trigger of moreMenu.querySelectorAll("[data-more-sub]")) {
      trigger.setAttribute("aria-expanded", String(trigger.dataset.moreSub === name));
    }
    positionSubmenu();
    if (focus === "first") {
      const items = [...panel.querySelectorAll('[role="menuitem"]')].filter((item) => !item.hidden && !item.disabled);
      items[0]?.focus({ preventScroll: true });
    }
  }
  function positionSubmenu() {
    const panel = submenuPanel(activeSubmenuName);
    const trigger = moreMenu?.querySelector(`[data-more-sub="${CSS.escape(activeSubmenuName)}"]`);
    if (!panel || !trigger) return;
    const narrow = isNarrowMoreViewport();
    const backBtn = panel.querySelector("[data-more-back]");
    if (backBtn) backBtn.hidden = !narrow;
    panel.style.removeProperty("--submenu-top");
    if (narrow) {
      delete panel.dataset.align;
      return;
    }
    const menuRect = moreMenu.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    const scale = moreMenu.offsetWidth ? menuRect.width / moreMenu.offsetWidth : 1;
    panel.dataset.align = menuRect.right + panelRect.width + 6 * scale > window.innerWidth - 8 ? "left" : "right";
    // Align the first item with its parent row, then lift only enough to fit.
    const top = Math.max(8, Math.min(triggerRect.top - 7 * scale, window.innerHeight - panelRect.height - 8));
    panel.style.setProperty("--submenu-top", `${(top - menuRect.top) / scale - (moreMenu.clientTop || 0)}px`);
  }
  window.addEventListener("resize", () => { if (moreOpen()) positionSubmenu(); });
  function moreOpen() {
    return Boolean(moreMenu && !moreMenu.hidden);
  }
  function setMoreOpen(open, { focus = "" } = {}) {
    if (!moreMenu || !moreButton) return;
    if (open) {
      syncMoreItems();
      closeSubmenu();
      window.dispatchEvent(new CustomEvent("penecho:more-opening"));
    } else {
      closeSubmenu();
    }
    moreMenu.hidden = !open;
    moreButton.setAttribute("aria-expanded", String(open));
    if (open && focus === "first") moreItems()[0]?.focus({ preventScroll: true });
    else if (open && focus === "last") moreItems().at(-1)?.focus({ preventScroll: true });
    else if (!open && focus === "button") moreButton.focus({ preventScroll: true });
  }
  window.addEventListener("penecho:share-opening", () => {
    if (moreOpen()) setMoreOpen(false);
  });
  moreButton?.addEventListener("click", () => setMoreOpen(!moreOpen()));
  moreButton?.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMoreOpen(true, { focus:event.key === "ArrowDown" ? "first" : "last" });
    }
  });
  moreMenu?.addEventListener("keydown", (event) => {
    const items = moreItems(), index = items.indexOf(document.activeElement);
    const activeSubTrigger = document.activeElement instanceof Element ? document.activeElement.closest("[data-more-sub]") : null;
    if (event.key === "ArrowRight" && activeSubTrigger) {
      event.preventDefault();
      event.stopPropagation();
      openSubmenu(activeSubTrigger.dataset.moreSub, { focus: "first" });
    } else if (event.key === "ArrowLeft" && activeSubmenuName) {
      event.preventDefault();
      event.stopPropagation();
      closeSubmenu({ focusParent: true });
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMoreOpen(false, { focus:"button" });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!items.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      (event.key === "Home" ? items[0] : items.at(-1))?.focus();
    } else if (event.key === "Tab") setMoreOpen(false);
  });
  moreRootPanel?.addEventListener("mouseover", (event) => {
    if (!moreOpen() || isNarrowMoreViewport()) return;
    if (window.matchMedia && !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const item = event.target instanceof Element ? event.target.closest('[role="menuitem"]') : null;
    if (!item || !moreRootPanel.contains(item)) return;
    const sub = item.dataset.moreSub;
    if (sub) {
      if (activeSubmenuName !== sub) openSubmenu(sub);
    } else if (activeSubmenuName) {
      closeSubmenu();
    }
  });
  moreMenu?.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const backBtn = target.closest("[data-more-back]");
    if (backBtn) {
      event.preventDefault();
      closeSubmenu({ focusParent: true });
      return;
    }
    const subTrigger = target.closest("[data-more-sub]");
    if (subTrigger) {
      event.preventDefault();
      const name = subTrigger.dataset.moreSub;
      if (isNarrowMoreViewport()) openSubmenu(name, { focus: "first" });
      else openSubmenu(name, event.detail === 0 ? { focus: "first" } : {});
      return;
    }
    const leaf = target.closest('[role="menuitem"]');
    if (leaf && leaf.getAttribute("role") !== "menuitemcheckbox" && !leaf.dataset.moreSub && !leaf.dataset.shellForward) {
      setMoreOpen(false);
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (moreOpen() && !moreMenu.contains(event.target) && !moreButton.contains(event.target)) setMoreOpen(false);
  }, true);

  document.addEventListener("click", (event) => {
    const trigger = event.target instanceof Element ? event.target.closest("[data-shell-forward]") : null;
    if (!trigger) return;
    event.preventDefault();
    if (moreMenu?.contains(trigger)) setMoreOpen(false);
    forward(String(trigger.dataset.shellForward || "").split(",").map((step) => step.trim()).filter(Boolean));
  });

  // Welcome actions sit above the drawing surface; keep their presses out of
  // Canvas gestures that listen on ancestors during the bubble phase.
  document.querySelector("#canvasAutoPausedNotice")?.addEventListener("pointerdown", event => event.stopPropagation());
  document.querySelector("#canvasWelcomeActions")?.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) event.stopPropagation();
  });

  // Keep the merged manual AI action on the existing runtime path, including
  // stopping an active request and localized accessible labels.
  const aiRun = document.querySelector("#aiToolbarRun");
  const aiRunLabel = aiRun?.querySelector("#aiToolbarRunLabel");
  const aiOrb = document.querySelector("#aiOrb");
  const embodiment = document.querySelector("#aiEmbodiment");
  function syncAIAction() {
    if (!aiRun || !aiOrb) return;
    aiRun.disabled = aiOrb.disabled;
    const label = aiOrb.getAttribute("aria-label");
    if (label) {
      if (aiRunLabel && aiRunLabel.textContent !== label) aiRunLabel.textContent = label;
      else if (!aiRunLabel && aiRun.textContent !== label) aiRun.textContent = label;
      aiRun.setAttribute("aria-label", label);
    }
    const pauseAction = document.querySelector("#canvasAutoPausedNotice");
    if (pauseAction) {
      pauseAction.disabled = aiOrb.disabled;
      pauseAction.title = label || "";
    }
    const title = aiOrb.getAttribute("title") || label;
    if (title) aiRun.title = title;
    aiRun.dataset.busy = String(embodiment?.getAttribute("aria-busy") === "true");
  }
  if (aiOrb && embodiment) {
    const observer = new MutationObserver(syncAIAction);
    observer.observe(aiOrb, { attributes: true, attributeFilter: ["aria-label", "title", "disabled"] });
    observer.observe(embodiment, { attributes: true, attributeFilter: ["aria-busy"] });
    syncAIAction();
  }

  // Mobile drawing controls sit below the title bar. Reserve their measured
  // height so the sidebar search remains visible, including an OS scrollbar.
  const sidebarFrame=document.querySelector(".canvas-frame"), sidebarToolbar=document.querySelector(".topbar .toolbar");
  function syncSidebarToolbarInset() {
    if(!sidebarFrame||!sidebarToolbar)return;
    const frame=sidebarFrame.getBoundingClientRect(),bar=sidebarToolbar.getBoundingClientRect(),scale=frame.width/Math.max(1,sidebarFrame.offsetWidth);
    const inset=document.body.dataset.theme==="studio"&&matchMedia("(max-width: 700px)").matches?Math.max(0,(bar.bottom-frame.top)/scale):0;
    const value=`${Math.ceil(inset)}px`;
    if(sidebarFrame.style.getPropertyValue("--studio-navigator-toolbar-inset")!==value)sidebarFrame.style.setProperty("--studio-navigator-toolbar-inset",value);
  }
  if(sidebarFrame&&sidebarToolbar){
    const observer=new ResizeObserver(syncSidebarToolbarInset);observer.observe(sidebarToolbar);observer.observe(document.querySelector(".topbar"));
    window.addEventListener("resize",syncSidebarToolbarInset);syncSidebarToolbarInset();
  }

  // Reserve the final flex geometry, but keep enough live canvas underneath
  // both moving edges until the slide ends. Translating a final-size viewport
  // exposes a blank strip on opening; animating `left` also lays out every frame.
  const motionPanels=[document.querySelector("#studioNavigator")];
  const motionViewport=document.querySelector("#viewport");
  const motionChrome=[".primary-tools","#aiToolsSection","#canvasZoomControls","#canvasAutoPausedNotice","#mcpCanvasNotice","#pageHintSlot"].map(selector=>document.querySelector(selector)).filter(Boolean);
  const motionPausedNotice=document.querySelector("#canvasAutoPausedNotice"),motionAiTools=document.querySelector("#aiToolsSection");
  let layoutDockForMotion=null;
  let sidebarAnimations=[],sidebarMotionGeneration=0,sidebarMotionRunning=false,sidebarMotionRestore=[];
  function restoreSidebarMotion() {
    for(const animation of sidebarAnimations)animation.cancel();
    sidebarAnimations=[];
    for(const restore of sidebarMotionRestore)restore();
    sidebarMotionRestore=[];
  }
  function setMotionStyles(element,values) {
    const previous=Object.keys(values).map(name=>[name,element.style.getPropertyValue(name),element.style.getPropertyPriority(name)]);
    sidebarMotionRestore.push(()=>{for(const [name,value,priority] of previous){if(value)element.style.setProperty(name,value,priority);else element.style.removeProperty(name);}});
    for(const [name,value] of Object.entries(values))element.style.setProperty(name,value);
  }
  function captureSidebarMotion(animate=true) {
    const elements=[...motionPanels,motionViewport].filter(Boolean);
    const snapshot=elements.map(element=>({element,rect:element.getBoundingClientRect()}));
    snapshot.contentLeft=document.querySelector("#screen")?.getBoundingClientRect().left;
    snapshot.chrome=new Map(motionChrome.filter(element=>element.getClientRects().length&&getComputedStyle(element).visibility!=="hidden").map(element=>[element,element.getBoundingClientRect()]));
    sidebarMotionGeneration++;
    restoreSidebarMotion();sidebarMotionRunning=false;
    if(!animate||document.body.dataset.theme!=="studio"||matchMedia("(prefers-reduced-motion: reduce)").matches)return null;
    sidebarMotionRunning=true;
    return snapshot;
  }
  function playSidebarMotion(snapshot) {
    if(!snapshot){window.dispatchEvent(new Event("penecho-sidebar-settled"));return;}
    const generation=++sidebarMotionGeneration;
    restoreSidebarMotion();
    sidebarMotionRunning=true;
    syncNavigationChrome();
    // Resolve the destination dock before the first animation frame. Waiting
    // until the panels settle makes the fixed controls disappear and jump back.
    layoutDockForMotion?.();
    const scale=parseFloat(getComputedStyle(document.documentElement).zoom)||1;
    const targets=snapshot.map(({element,rect})=>{const finalRect=element.getBoundingClientRect();return {element,rect,finalRect,dx:(rect.left-finalRect.left)/scale};});
    const viewport=targets.find(target=>target.element===motionViewport);
    const timing={duration:240,easing:"cubic-bezier(.2,.72,.2,1)",fill:"both"};
    if(viewport){
      // Keep the viewport itself untransformed: fixed chrome retains its
      // containing block. Only its live content layers slide over the wider
      // drawing surface, so neither Widgets nor toolbars need reparenting.
      const layers=[...motionViewport.children].filter(element=>(element.getClientRects().length||element.matches("canvas, .widget-layer, .text-editor-layer"))&&getComputedStyle(element).position!=="fixed");
      const left=Math.min(viewport.rect.left,viewport.finalRect.left);
      const width=(Math.max(viewport.rect.right,viewport.finalRect.right)-left)/scale;
      const from=((snapshot.contentLeft??viewport.rect.left)-left)/scale,to=(viewport.finalRect.left-left)/scale;
      if(width-viewport.finalRect.width/scale>.5){
        setMotionStyles(motionViewport,{flex:`0 0 ${width}px`,left:`${(left-viewport.finalRect.left)/scale}px`,"margin-right":`${viewport.finalRect.width/scale-width}px`});
        const welcome=document.querySelector("#canvasWelcome");
        if(welcome)setMotionStyles(welcome,{width:`${viewport.finalRect.width/scale}px`,"box-sizing":"border-box"});
      }
      if(Math.abs(from)>=.5||Math.abs(to)>=.5){
        for(const element of layers)sidebarAnimations.push(element.animate([{translate:`${from}px 0`},{translate:`${to}px 0`}],timing));
      }
    }
    for(const {element,dx} of targets){
      if(element===motionViewport||Math.abs(dx)<.5)continue;
      sidebarAnimations.push(element.animate([{transform:`translate3d(${dx}px,0,0)`},{transform:"translate3d(0,0,0)"}],timing));
    }
    for(const element of motionChrome){
      if(!element.getClientRects().length||getComputedStyle(element).visibility==="hidden")continue;
      const previous=snapshot.chrome.get(element)||snapshot.chrome.get(element===motionPausedNotice?motionAiTools:element===motionAiTools?motionPausedNotice:null);
      if(!previous)continue;
      const final=element.getBoundingClientRect(),substituted=!snapshot.chrome.has(element);
      const oldLeft=substituted?previous.right-final.width:previous.left;
      const oldTop=substituted?previous.bottom-final.height:previous.top;
      const dx=(oldLeft-final.left)/scale,dy=(oldTop-final.top)/scale;
      if(Math.abs(dx)<.5&&Math.abs(dy)<.5)continue;
      if(element.matches(".primary-tools")){
        // Translating this ancestor would change the containing block of its
        // fixed AI controls. Only this small dock animates its CSS position.
        const style=getComputedStyle(element),left=parseFloat(style.left);
        if(document.body.dataset.shellDockLayout==="left-rail"){
          const top=parseFloat(style.top);
          sidebarAnimations.push(element.animate([{left:`${left+dx}px`,top:`${top+dy}px`},{left:`${left}px`,top:`${top}px`}],timing));
        }else{
          const bottom=parseFloat(style.bottom);
          sidebarAnimations.push(element.animate([{left:`${left+dx}px`,bottom:`${bottom-dy}px`},{left:`${left}px`,bottom:`${bottom}px`}],timing));
        }
      }else sidebarAnimations.push(element.animate([{translate:`${dx}px ${dy}px`},{translate:"0px 0px"}],timing));
    }
    Promise.allSettled(sidebarAnimations.map(animation=>animation.finished)).then(()=>{
      if(generation!==sidebarMotionGeneration)return;
      finishSidebarMotion();
    });
  }
  // Finish movement before a canvas gesture reads its pointer coordinates.
  function finishSidebarMotion() {
    if(!sidebarMotionRunning)return;
    sidebarMotionGeneration++;
    restoreSidebarMotion();sidebarMotionRunning=false;
    for(const panel of motionPanels)panel?.dispatchEvent(new Event("penecho-sidebar-motion-end"));
    window.dispatchEvent(new Event("penecho-sidebar-settled"));
  }
  sidebarFrame?.addEventListener("pointerdown",finishSidebarMotion,true);
  motionViewport?.addEventListener("wheel",finishSidebarMotion,{capture:true,passive:true});
  window.addEventListener("resize",finishSidebarMotion);
  window.PenEchoShellMotion=Object.freeze({capture:captureSidebarMotion,play:playSidebarMotion,isRunning:()=>sidebarMotionRunning});

  // Root :has([hidden]) rules invalidate thousands of unrelated descendants
  // when a preview or panel toggles visibility. Mirror only the hint/chrome
  // state at its actual consumers instead.
  const hintSlot=document.querySelector("#pageHintSlot"),textHint=document.querySelector(".text-input-hint"),toolHint=document.querySelector("#canvasHint");
  const pausedNotice=document.querySelector("#canvasAutoPausedNotice"),pausedTools=document.querySelector("#aiToolsSection");
  let pendingDockLayoutAfterDrawing=false,flushDockAfterDrawing=null;
  function syncNavigationChrome() {
    if(!motionViewport)return;
    const classes=motionViewport.classList;
    if(classes.contains("is-drawing"))return;
    if(pendingDockLayoutAfterDrawing){pendingDockLayoutAfterDrawing=false;flushDockAfterDrawing?.();}
    const paused=Boolean(pausedNotice&&!pausedNotice.hidden);if(pausedTools&&pausedTools.classList.contains("studio-auto-paused")!==paused)pausedTools.classList.toggle("studio-auto-paused",paused);
    const hasToolHint=Boolean(toolHint&&!toolHint.hidden);
    const mode=textHint&&!textHint.hidden?"text":classes.contains("navigation-locked")?"locked":classes.contains("is-navigating")&&!hasToolHint?"pan":"none";
    if(hintSlot&&hintSlot.dataset.navigationHint!==mode)hintSlot.dataset.navigationHint=mode;
    const navigating=String((classes.contains("is-navigating")&&!hasToolHint)||classes.contains("navigation-locked"));if(hintSlot&&hintSlot.dataset.navigationActive!==navigating)hintSlot.dataset.navigationActive=navigating;
  }
  const navigationChromeObserver=new MutationObserver(syncNavigationChrome);
  if(motionViewport)navigationChromeObserver.observe(motionViewport,{attributes:true,attributeFilter:["class"]});
  for(const target of [textHint,toolHint,pausedNotice])if(target)navigationChromeObserver.observe(target,{attributes:true,attributeFilter:["hidden"]});
  syncNavigationChrome();

  const viewControls = document.querySelector("#canvasZoomControls");
  const fitButton = document.querySelector("#canvasFitContents");
  const lockButton = document.querySelector("#canvasNavigationLock");
  const separator = document.createElement("span");
  separator.className = "canvas-view-divider";
  separator.setAttribute("aria-hidden", "true");
  function groupViewControls() {
    if (document.body.dataset.theme === "studio" && matchMedia("(min-width: 701px)").matches) {
      if (fitButton.parentElement !== viewControls) viewControls.append(separator, fitButton, lockButton);
    } else if (fitButton.parentElement === viewControls) {
      viewControls.before(fitButton, lockButton);
      separator.remove();
    }
  }
  groupViewControls();
  window.addEventListener("resize", groupViewControls);
  new MutationObserver(groupViewControls).observe(document.body, { attributes:true, attributeFilter:["data-theme"] });

  const dock = document.querySelector(".primary-tools");
  const aiTools = document.querySelector("#aiToolsSection");
  const zoomControls = document.querySelector("#canvasZoomControls");
  if (dock && aiTools && zoomControls) {
    const space = document.createElement("span");
    space.className = "shell-dock-space";
    space.setAttribute("aria-hidden", "true");
    document.body.append(space);
    const dockPropertyTargets=[...document.querySelectorAll(".primary-tools, .ai-tools-section, .canvas-zoom-controls, .canvas-navigation-lock, .canvas-fit-contents, .canvas-navigation-actions, .canvas-auto-paused-notice, #mcpCanvasNotice, .shell-dock-space, .pen-size-popover, #autoDelayPopover, #effortPopover, main > footer")];
    for(const target of dockPropertyTargets)target.classList.add("shell-geometry");
    let frame = 0, lastDockInputs = "";
    const dockSizeTargets=[space,dock,aiTools,zoomControls,motionViewport,document.querySelector("#canvasAutoPausedNotice"),document.querySelector("#projectLinesPanel")].filter(Boolean);
    function dockInputs() {
      const body=document.body,viewport=motionViewport.getBoundingClientRect();
      return JSON.stringify([body.className,body.dataset.theme,body.dataset.canvasMode,document.documentElement.lang,document.documentElement.dataset.penechoPageScale,document.documentElement.dataset.penechoCompanion,window.innerHeight,aiTools.className,viewport.left,viewport.width,...dockSizeTargets.flatMap(element=>[element.offsetWidth,element.offsetHeight])]);
    }
    function layoutDock(force=false) {
      frame = 0;
      if(sidebarMotionRunning&&force!==true)return;
      if(motionViewport?.classList.contains("is-drawing")&&force!==true){pendingDockLayoutAfterDrawing=true;return;}
      const body = document.body;
      if (body.dataset.theme !== "studio" || !matchMedia("(min-width: 701px)").matches) {
        delete body.dataset.shellDockLayout;
        // Narrow Canvas: no reserved strip, so a shelf or footer never keeps a stale one.
        for (const target of dockPropertyTargets) for (const key of ["right", "right-reserved"]) {
          const property = `--pe-shell-${key}`;
          if (target.style.getPropertyValue(property) !== "0px") target.style.setProperty(property, "0px");
        }
        lastDockInputs = "";
        return;
      }
      // Our own width/row updates notify ResizeObserver again. Reuse the
      // settled arrangement instead of cycling through all three layouts.
      if(force!==true&&lastDockInputs===dockInputs())return;
      const scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const measure = element => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left / scale, top: rect.top / scale, bottom: rect.bottom / scale, width: rect.width / scale, height: rect.height / scale };
      };
      const viewport = measure(document.querySelector("#viewport"));
      // The line beside a project's Canvas lies over the right of the viewport (project-lines-bridge.js): the controls keep to what is left of it.
      const linePanel = document.querySelector("#projectLinesPanel");
      // The shelf and notices anchored to the window's right edge keep left of an open panel.
      const linePanelWidth = linePanel && !linePanel.hidden && matchMedia("(min-width: 901px)").matches ? Math.max(0, measure(linePanel).width) : 0;
      if (linePanelWidth) viewport.width = Math.max(0, viewport.width - linePanelWidth);

      // Desktop Studio Canvas: both drawing tools (top) and AI controls (below)
      // float as a vertical left rail along the visible canvas left edge.
      if (document.documentElement.dataset.penechoCompanion !== "minimal") {
        body.dataset.shellDockLayout = "left-rail";
        delete body.dataset.shellDockSides;
        const railWidth = 44;
        const railLeft = viewport.left + 12;
        const topbarEl = document.querySelector(".topbar");
        const topbarBottom = topbarEl ? measure(topbarEl).bottom : 42;
        const viewHeight = measure(zoomControls).height || 34;
        const viewHeightSafe = Math.max(32, viewHeight);
        const topBound = Math.max(48, topbarBottom + 12);
        const winH = window.innerHeight / scale;
        const bottomBound = Math.max(topBound + 120, winH - (16 + viewHeightSafe + 12));
        const availH = Math.max(120, bottomBound - topBound);
        const aiVisible = getComputedStyle(aiTools).display !== "none" && !aiTools.classList.contains("studio-auto-paused");
        const aiH = aiVisible ? Math.ceil(measure(aiTools).height) : 0;
        const aiGap = aiH > 0 ? 8 : 0;
        // scrollHeight leaves out the border; the AI pill below starts after it.
        const dockNaturalH = Math.ceil((dock.scrollHeight || measure(dock).height || 0) + (dock.offsetHeight - dock.clientHeight || 0));
        const totalH = aiH + aiGap + dockNaturalH;
        const pairTop = totalH < availH ? topBound + Math.round((availH - totalH) / 2) : topBound;
        const toolsTop = pairTop;
        const toolsMaxH = Math.max(120, Math.floor(availH - aiH - aiGap));
        const aiTop = toolsTop + Math.min(dockNaturalH, toolsMaxH) + aiGap;
        const values = {
          "rail-left": railLeft,
          "right": linePanelWidth,
          "right-reserved": linePanelWidth,
          "ai-top": aiTop,
          "tools-top": toolsTop,
          "tools-max-h": toolsMaxH,
          "view-x": railLeft,
          "tools-x": railLeft + railWidth + 10,
          "tools-width": Math.max(0, viewport.width - 32),
          "tools-max": railWidth,
          "canvas-width": Math.max(0, viewport.width - 24),
          "notice-bottom": 16,
          "view-height": viewHeightSafe,
          "row-height": viewHeightSafe,
        };
        for (const target of dockPropertyTargets) for (const [key, value] of Object.entries(values)) {
          const property = `--pe-shell-${key}`, next = `${value}px`;
          if (target.style.getPropertyValue(property) !== next) target.style.setProperty(property, next);
        }
        lastDockInputs = dockInputs();
        return;
      }

      space.style.left = `${viewport.left + 16}px`;
      space.style.right = "auto";
      space.style.width = `${Math.max(0, viewport.width - 32)}px`;
      const available = measure(space);
      if (!available.width || !dock.getClientRects().length) return;
      // Measure both arrangements synchronously; only the selected result paints.
      body.dataset.shellDockMeasuring = "";
      delete body.dataset.shellDockSides;
      body.dataset.shellDockLayout = "horizontal";
      const toolsWidth = Math.ceil(measure(dock).width);
      let viewWidth = measure(zoomControls).width;
      // The Canvas AI bar (and Auto AI paused in its place) floats at the top right, so the bottom row is the view controls and the dock.
      const gap = 8;
      let mode = "horizontal";
      if (viewWidth + toolsWidth + gap * 2 > available.width) {
        body.dataset.shellDockLayout = "vertical";
        viewWidth = measure(zoomControls).width;
        mode = "vertical";
        if (viewWidth + toolsWidth + gap * 2 > available.width) {
          mode = "rows";
          body.dataset.shellDockLayout = mode;
          viewWidth = measure(zoomControls).width;
          if (viewWidth + gap > available.width) {
            body.dataset.shellDockSides = "compact";
            viewWidth = measure(zoomControls).width;
          }
        }
      }
      // Prefer the canvas center, then yield to the view controls before
      // adding a second row. All measurements use the actual remaining canvas.
      const centeredX = available.left + Math.max(0, (available.width - toolsWidth) / 2);
      const toolsX = mode === "rows" ? centeredX : Math.max(available.left + viewWidth + gap,
        Math.min(centeredX, available.left + available.width - toolsWidth));
      const viewHeight = measure(zoomControls).height;
      const values = {
        "view-x": available.left,
        "right": 0,
        "right-reserved": 0,
        "tools-x": toolsX,
        "tools-width": measure(dock).width,
        "tools-max": available.width,
        "canvas-width": available.width,
        "notice-bottom": mode === "rows" ? 16 + viewHeight + 44 + 24 : 16 + Math.max(measure(dock).height, viewHeight) + 12,
        "view-height": viewHeight,
        "row-height": Math.max(measure(dock).height, viewHeight),
      };
      for (const target of dockPropertyTargets) for (const [key, value] of Object.entries(values)) {
        const property=`--pe-shell-${key}`,next=`${value}px`;
        if(target.style.getPropertyValue(property)!==next)target.style.setProperty(property,next);
      }
      body.dataset.shellDockLayout = mode;
      delete body.dataset.shellDockMeasuring;
      lastDockInputs = dockInputs();
    }
    layoutDockForMotion=()=>layoutDock(true);
    function scheduleDockLayout() {
      if (motionViewport?.classList.contains("is-drawing")) { pendingDockLayoutAfterDrawing = true; return; }
      if (!frame) frame = requestAnimationFrame(()=>layoutDock());
    }
    flushDockAfterDrawing = scheduleDockLayout;
    const sizes = new ResizeObserver(scheduleDockLayout);
    for (const element of dockSizeTargets) sizes.observe(element);
    const changes = new MutationObserver(scheduleDockLayout);
    changes.observe(document.body, { attributes: true, attributeFilter: ["class", "data-theme", "data-canvas-mode"] });
    const canvasFrame = document.querySelector(".canvas-frame");
    if (canvasFrame) changes.observe(canvasFrame, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", scheduleDockLayout);
    window.addEventListener("penecho-sidebar-settled", scheduleDockLayout);
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-penecho-page-scale"] });
    document.fonts?.ready.then(()=>{lastDockInputs="";scheduleDockLayout();});
    scheduleDockLayout();
  }

  // Companion rail buttons forward clicks (data-shell-forward) and mirror the
  // label and state of the same existing controls, which remain the owners.
  const MIRRORED_ATTRIBUTES = ["aria-label", "title", "aria-pressed", "aria-expanded", "data-state"];
  for (const button of document.querySelectorAll("[data-shell-mirror]")) {
    const target = document.querySelector(button.dataset.shellMirror);
    if (!target) continue;
    const sync = () => {
      for (const name of MIRRORED_ATTRIBUTES) {
        const value = target.getAttribute(name);
        if (value === null) button.removeAttribute(name);
        else if (button.getAttribute(name) !== value) button.setAttribute(name, value);
      }
      button.disabled = Boolean(target.disabled);
    };
    new MutationObserver(sync).observe(target, { attributes:true, attributeFilter:[...MIRRORED_ATTRIBUTES, "disabled"] });
    sync();
  }

  applyCopy();
  new MutationObserver(applyCopy).observe(document.documentElement, { attributes:true, attributeFilter:["lang"] });
})();
