// Embedded Browser pane inside PenEcho Desktop apps (not shown in PenEcho CLI web mode or PenEcho Cloud).
// Each conversation (Line) gets its own independent browser window/tabs without overwriting others,
// shares PenEcho-instance logins across normal windows, supports embedded Incognito (无痕) mode,
// and offers 1-click native Google Chrome (--incognito) and Microsoft Edge (--inprivate) 无痕 windows.
(() => {
  const WIDTH_KEY = 'penecho-embedded-browser-width';
  const DEFAULT_WIDTH = 520;
  const MIN_WIDTH = 340;
  const MIN_MAIN_WIDTH = 300;
  const MIN_NARROW_WIDTH = 240;

  const BROWSER_UI = {
    state:null,
    loaded:false,
    loading:false,
    paneOpen:new Map(),       // conversationId -> boolean
    userCollapsed:new Set(),  // conversationId user explicitly hid
    seenWindows:new Set(),    // conversationIds seen open before (auto-open pane when agent creates one)
    width:(() => {
      try { const v = Number(localStorage.getItem(WIDTH_KEY)); return Number.isFinite(v) && v >= MIN_WIDTH ? Math.round(v) : DEFAULT_WIDTH; }
      catch { return DEFAULT_WIDTH; }
    })(),
    lastSyncSig:'',
    syncSeq:0,
    previewCache:new Map(),   // conversationId -> { dataUrl, at, url }
    previewInFlight:false,
    pollTimer:0,
    resizeObs:null,
    occludeObs:null,
    panelObs:null,
    syncFrame:0,
    still:null,               // { convId, dataUrl } picture of the page shown while a menu hides the native view
  };

  function hasDesktopBridge() {
    return typeof window !== 'undefined' && Boolean(window.penechoDesktop?.embeddedBrowser);
  }

  function browserApiAvailable() {
    return hasDesktopBridge()
      && typeof S !== 'undefined'
      && S.thisComputer !== false
      && !(typeof HOSTED !== 'undefined' && HOSTED)
      && !(typeof EMBED !== 'undefined' && EMBED);
  }

  function lineBrowserId(p, l) {
    if (!p || !l) return '';
    return `${p.id}/${l.slug || l.id}`;
  }

  function orchestratorBrowserId(p) {
    if (!p?.id) return '';
    return `${p.id}/orchestrator`;
  }

  // One browser for the New line page before its Line exists; it moves to the Line when the Line is made.
  function quickLineBrowserId() {
    return 'quick-lines/__new-line__';
  }

  function isOrchestratorConv(convId) {
    return String(convId || '').endsWith('/orchestrator');
  }

  function isQuickLineConv(convId) {
    return String(convId || '') === quickLineBrowserId();
  }

  function isQuickLineView() {
    return typeof S !== 'undefined'
      && !S.newPage && !S.shelfPage
      && (S.quickStart || S.route?.view === 'newline')
      && !(typeof EMBED !== 'undefined' && EMBED);
  }

  function currentLineBrowserId() {
    if (typeof S === 'undefined') return '';
    const view = S.route?.view;
    if (isQuickLineView()) return quickLineBrowserId();
    const p = typeof project === 'function' ? project() : null;
    if (!p) return '';
    if (view === 'line') {
      const l = typeof lineById === 'function' ? lineById(p, S.route.line) : null;
      return lineBrowserId(p, l);
    }
    if (view === 'orchestrator') return orchestratorBrowserId(p);
    return '';
  }

  function browserHostEl() {
    return $('#qsRoot') || $('#linePage') || $('#orchHost');
  }

  function browserWidthBounds(page = browserHostEl()) {
    const layoutRect = el => {
      if (!el) return null;
      if (typeof pageRect === 'function') return pageRect(el);
      return el.getBoundingClientRect?.() || null;
    };
    const vpW = typeof pageViewport === 'function'
      ? pageViewport().width
      : (typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280);
    const hostW = (page && Number(page.clientWidth))
      || (page && Number(layoutRect(page)?.width))
      || vpW;
    let sideW = 0;
    if (page && page.id === 'linePage') {
      const side = $('#lpSide', page);
      let sidePos = '';
      if (side && typeof getComputedStyle === 'function') {
        try { sidePos = getComputedStyle(side)?.position || ''; } catch {}
      }
      if (sidePos !== 'absolute') {
        const measuredSide = Number(side?.offsetWidth) || Number(layoutRect(side)?.width) || 0;
        if (measuredSide > 0) {
          sideW = measuredSide;
        } else {
          let cssSide = 0;
          if (typeof getComputedStyle === 'function') {
            try { cssSide = parseFloat(getComputedStyle(page)?.getPropertyValue('--lp-side-width')) || 0; } catch {}
          }
          sideW = cssSide || (page.classList?.contains('folded') ? 48 : 212);
        }
      }
    }
    const available = Math.max(0, hostW - sideW);
    const max = Math.max(MIN_NARROW_WIDTH, Math.floor(available - MIN_MAIN_WIDTH));
    const min = Math.min(MIN_WIDTH, max);
    return { min, max, hostWidth:hostW, sideWidth:sideW };
  }

  function windowFor(convId) {
    if (!convId || !Array.isArray(BROWSER_UI.state?.windows)) return null;
    return BROWSER_UI.state.windows.find(w => w.conversationId === convId) || null;
  }

  function installedBrowsers() {
    return Array.isArray(BROWSER_UI.state?.installedBrowsers) ? BROWSER_UI.state.installedBrowsers : [];
  }

  async function browserRequest(body = null) {
    const opts = body
      ? { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify(body) }
      : { method:'GET' };
    const res = await fetch('/api/lines/browser', opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Browser request failed (${res.status}).`);
    return data;
  }

  function applyBrowserState(next) {
    if (!browserApiAvailable() || !next || typeof next !== 'object') return;
    BROWSER_UI.state = next;
    BROWSER_UI.loaded = true;
    const activeIds = new Set((next.windows || []).map(w => w.conversationId));
    for (const id of [...BROWSER_UI.seenWindows]) {
      if (!activeIds.has(id)) {
        BROWSER_UI.seenWindows.delete(id);
        BROWSER_UI.paneOpen.delete(id);
        BROWSER_UI.userCollapsed.delete(id);
        BROWSER_UI.previewCache.delete(id);
      }
    }
    const curId = currentLineBrowserId();
    for (const win of next.windows || []) {
      const fresh = !BROWSER_UI.seenWindows.has(win.conversationId);
      BROWSER_UI.seenWindows.add(win.conversationId);
      if (win.conversationId === curId && (fresh || win.waitingForUser) && !BROWSER_UI.userCollapsed.has(curId)) {
        BROWSER_UI.paneOpen.set(curId, true);
      }
    }
    paintBrowserUI();
  }

  async function refreshBrowserState({ quiet = true } = {}) {
    if (!browserApiAvailable()) return null;
    if (BROWSER_UI.loading) return BROWSER_UI.state;
    BROWSER_UI.loading = true;
    try {
      const data = hasDesktopBridge() && window.penechoDesktop.embeddedBrowser.getState
        ? (await window.penechoDesktop.embeddedBrowser.getState()) || (await browserRequest())
        : await browserRequest();
      applyBrowserState(data);
      return data;
    } catch (error) {
      if (!quiet && typeof toast === 'function') toast(error.message || 'Embedded browser is unavailable.');
      return null;
    } finally {
      BROWSER_UI.loading = false;
    }
  }

  async function runBrowserAction(body, { quiet = false, openPane = false, refreshPreview = false } = {}) {
    if (!browserApiAvailable()) return null;
    try {
      const res = await browserRequest(body);
      if (openPane && body.conversationId) {
        BROWSER_UI.userCollapsed.delete(body.conversationId);
        BROWSER_UI.paneOpen.set(body.conversationId, true);
      }
      await refreshBrowserState({ quiet:true });
      if (refreshPreview && !hasDesktopBridge() && body.conversationId) {
        void captureWebPreview(body.conversationId, true);
      }
      return res;
    } catch (error) {
      if (!quiet && typeof toast === 'function') toast(error.message || 'Browser action failed.');
      throw error;
    }
  }

  async function captureWebPreview(convId, force = false) {
    if (hasDesktopBridge() || !convId || BROWSER_UI.previewInFlight) return;
    const win = windowFor(convId);
    if (!win || !BROWSER_UI.paneOpen.get(convId)) return;
    const cached = BROWSER_UI.previewCache.get(convId);
    if (!force && cached && Date.now() - cached.at < 1500 && cached.url === win.url) return;
    BROWSER_UI.previewInFlight = true;
    try {
      const res = await browserRequest({ action:'screenshot', conversationId:convId, includeBase64:true });
      if (res?.pngBase64) {
        BROWSER_UI.previewCache.set(convId, { dataUrl:`data:image/png;base64,${res.pngBase64}`, at:Date.now(), url:res.url || win.url });
        paintBrowserPane();
      }
    } catch { /* Preview refresh is best-effort. */ }
    finally { BROWSER_UI.previewInFlight = false; }
  }

  function isOverlayOccluding() {
    const switcher = $('#switcher');
    const lightbox = $('#lightbox');
    const panelBackdrop = $('#lpPanelBackdrop');
    const orchSet = $('#orchSetPanel');
    return Boolean(
      $('#menu')
      || $('#sysModal')
      || $('.sysm-layer')
      || $('.pld-back')
      || $('#stopCard')
      || $('dialog[open]')
      || $('.lp-panel.is-popped')
      || $('.lp-review-pop')
      || $('.slash-menu:not([hidden])')
      || (switcher && !switcher.hidden)
      || (lightbox && !lightbox.hidden)
      || (panelBackdrop && !panelBackdrop.hidden)
      || (orchSet && !orchSet.hidden)
      || window.PenEchoCanvasShell?.active
      || document.hidden
    );
  }

  function previewClickCoords(img, clientX, clientY) {
    const rect = img?.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return null;
    const natW = Number(img.naturalWidth) || 1280;
    const natH = Number(img.naturalHeight) || 800;
    const scale = Math.min(rect.width / natW, rect.height / natH);
    const drawW = natW * scale;
    const drawH = natH * scale;
    const offX = (rect.width - drawW) / 2;
    const offY = (rect.height - drawH) / 2;
    const relX = clientX - rect.left - offX;
    const relY = clientY - rect.top - offY;
    if (relX < 0 || relY < 0 || relX > drawW || relY > drawH) return null;
    return { x:Math.round((relX / drawW) * natW), y:Math.round((relY / drawH) * natH) };
  }

  function clearStillPicture() {
    BROWSER_UI.still = null;
    const vp = $('#lpBrowserViewport');
    vp?.querySelector?.('.lb-still-img')?.remove();
  }

  function mountStillPicture(convId, dataUrl) {
    if (!convId || !dataUrl) {
      clearStillPicture();
      return null;
    }
    const vp = $('#lpBrowserViewport');
    const existing = vp?.querySelector?.('.lb-still-img');
    if (BROWSER_UI.still?.convId === convId && BROWSER_UI.still?.dataUrl === dataUrl && existing && vp?.dataset?.conv === convId) {
      return existing;
    }
    BROWSER_UI.still = { convId, dataUrl };
    if (!vp || (vp.dataset?.conv && vp.dataset.conv !== convId)) return null;
    existing?.remove();
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const img = document.createElement('img');
      img.className = 'lb-still-img';
      img.alt = '';
      img.draggable = false;
      img.src = dataUrl;
      vp.appendChild(img);
      return img;
    }
    vp.insertAdjacentHTML?.('beforeend', `<img class="lb-still-img" src="${esc(dataUrl)}" alt="" draggable="false">`);
    return vp.querySelector?.('.lb-still-img') || null;
  }

  async function waitForStillPaint(img) {
    if (!img) return;
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    } else if (!img.complete && typeof img.addEventListener === 'function') {
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        img.addEventListener('load', finish, { once:true });
        img.addEventListener('error', finish, { once:true });
        setTimeout(finish, 120);
      });
    }
    if (typeof requestAnimationFrame === 'function') {
      await new Promise(resolve => {
        let settled = false;
        const done = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
        const timer = setTimeout(done, 50);
        requestAnimationFrame(() => requestAnimationFrame(done));
      });
    }
  }

  function syncDesktopBrowserHostNow() {
    if (!hasDesktopBridge()) return;
    const convId = currentLineBrowserId();
    const win = convId ? windowFor(convId) : null;
    const pane = $('#lpBrowser');
    const vp = $('#lpBrowserViewport');
    const visible = Boolean(convId && win && BROWSER_UI.paneOpen.get(convId) && pane && !pane.hidden && vp && vp.isConnected);
    const occluded = visible ? isOverlayOccluding() : false;
    let bounds = null;
    if (visible && !occluded) {
      const r = vp.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 20) {
        bounds = { x:r.left, y:r.top, width:r.width, height:r.height };
      }
    }
    const payload = { conversationId:visible ? convId : '', visible:Boolean(visible && bounds), occluded, bounds };
    const sig = JSON.stringify(payload);
    if (sig === BROWSER_UI.lastSyncSig) return;
    BROWSER_UI.lastSyncSig = sig;
    const seq = ++BROWSER_UI.syncSeq;

    const alreadyHasStill = Boolean(
      BROWSER_UI.still
      && BROWSER_UI.still.convId === convId
      && (typeof vp?.querySelector !== 'function' || vp.querySelector('.lb-still-img'))
    );
    const hidden = typeof document !== 'undefined' && Boolean(document.hidden);
    const request = occluded && !hidden && !alreadyHasStill
      ? { ...payload, deferDetach:true }
      : occluded && alreadyHasStill
        ? { ...payload, hasStill:true }
        : payload;

    void Promise.resolve(window.penechoDesktop.embeddedBrowser.syncHost(request)).then(async res => {
      if (seq !== BROWSER_UI.syncSeq) return;
      if (res?.stale) {
        BROWSER_UI.lastSyncSig = '';
        scheduleDesktopSync();
        return;
      }
      if (!occluded) {
        clearStillPicture();
        return;
      }
      if (res?.still) {
        const img = mountStillPicture(convId, res.still);
        if (res.deferred) {
          await waitForStillPaint(img);
          if (seq !== BROWSER_UI.syncSeq) return;
          const finishRes = await Promise.resolve(window.penechoDesktop.embeddedBrowser.syncHost({ ...payload, hasStill:true }));
          if (seq !== BROWSER_UI.syncSeq) return;
          if (finishRes?.stale) {
            BROWSER_UI.lastSyncSig = '';
            scheduleDesktopSync();
          }
        }
      }
    }).catch(() => {
      if (seq === BROWSER_UI.syncSeq) BROWSER_UI.lastSyncSig = '';
    });
  }

  function scheduleDesktopSync() {
    if (!hasDesktopBridge() || typeof requestAnimationFrame !== 'function') return;
    if (BROWSER_UI.syncFrame) return;
    BROWSER_UI.syncFrame = requestAnimationFrame(() => {
      BROWSER_UI.syncFrame = 0;
      syncDesktopBrowserHostNow();
    });
  }

  function hostDisplay(url) {
    if (!url || url === 'about:blank') return 'New Tab';
    try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; }
  }

  const BUSY_ACTION_LABELS = {
    open:'Opening',
    navigate:'Navigating',
    back:'Going back',
    forward:'Going forward',
    reload:'Reloading',
    snapshot:'Reading',
    screenshot:'Capturing',
    click:'Clicking',
    dblclick:'Clicking',
    hover:'Hovering',
    fill:'Typing',
    type:'Typing',
    press:'Pressing key',
    select:'Selecting',
    scroll:'Scrolling',
    upload:'Uploading',
    eval:'Running script',
    wait:'Waiting',
    new_tab:'Opening tab',
    switch_tab:'Switching tab',
    close_tab:'Closing tab',
    handle_dialog:'Handling dialog',
  };

  function busyActionLabel(action) {
    const key = String(action || '').trim().toLowerCase();
    if (!key) return 'Working';
    return BUSY_ACTION_LABELS[key] || key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
  }

  function safeFaviconUrl(raw) {
    const val = String(raw || '').trim();
    if (!val || val === 'data:,') return '';
    if (/^https?:\/\//i.test(val) || /^data:image\//i.test(val)) return val;
    return '';
  }

  function preferredExternalBrowser() {
    const installed = installedBrowsers();
    const chrome = installed.find(b => b.id === 'chrome');
    if (chrome) return { id:'chrome', label:'Chrome', fullName:'Google Chrome' };
    const edge = installed.find(b => b.id === 'edge');
    if (edge) return { id:'edge', label:'Edge', fullName:'Microsoft Edge' };
    return { id:'system', label:'Browser', fullName:'System Browser' };
  }

  // Compact icon-only browser trigger rendered ONLY on Line headers, inside the Orchestrator input box, and in the New line composer.
  function browserIconButtonHTML(convId) {
    if (!browserApiAvailable() || !convId) return '';
    const win = windowFor(convId);
    const open = Boolean(win && BROWSER_UI.paneOpen.get(convId));
    const orch = isOrchestratorConv(convId);
    const quick = isQuickLineConv(convId);
    const attachJob = orch || quick;
    const act = win ? 'browser-toggle' : 'browser-open';
    const iconName = win?.incognito ? 'incognito' : 'liveWeb';
    const cls = [
      'icon-btn',
      'lb-icon-btn',
      win ? 'has-win' : '',
      open ? 'is-shown' : '',
      win?.incognito ? 'is-incognito' : '',
      win?.busy ? 'is-busy' : '',
      win?.waitingForUser ? 'is-waiting' : '',
      win?.sleeping ? 'is-sleeping' : '',
    ].filter(Boolean).join(' ');
    const detail = win ? `${win.incognito ? '无痕 · ' : ''}${win.sleeping ? 'Sleeping · ' : ''}${hostDisplay(win.url)}` : '';
    const label = attachJob
      ? (!win
        ? 'Attach embedded browser to this new Line'
        : open
          ? 'Browser attached to this new Line (click to hide the pane)'
          : 'Show the browser for this new Line')
      : (!win
        ? 'Open embedded browser'
        : open
          ? 'Hide embedded browser pane'
          : 'Show embedded browser pane');
    const title = attachJob
      ? (!win
        ? 'Attach embedded browser to this new Line — open a page and send it with your instructions (⌘⇧B / Ctrl+Shift+B · right-click for options)'
        : open
          ? `Attached to this new Line · ${detail} · Click to hide the browser pane (right-click for options)`
          : `Show the browser for this new Line · ${detail} (right-click for options)`)
      : (!win
        ? 'Open embedded browser (⌘⇧B / Ctrl+Shift+B · right-click for options)'
        : `${open ? 'Hide browser pane (keeps running)' : 'Show embedded browser pane'} · ${detail} (right-click for options)`);
    return `<button type="button" class="${cls}" data-act="${act}" data-lb-conv="${esc(convId)}" data-conv="${esc(convId)}" aria-pressed="${open}" aria-label="${esc(label)}" title="${esc(title)}">${ic(iconName, 17)}${win ? '<span class="lb-dot" aria-hidden="true"></span>' : ''}</button>`;
  }

  function lineBrowserHeadHTML(p, l) {
    if (typeof S !== 'undefined' && S.route?.view && S.route.view !== 'line') return '';
    return browserIconButtonHTML(lineBrowserId(p, l));
  }

  function orchestratorBrowserHeadHTML(p) {
    if (typeof S !== 'undefined' && S.route?.view && S.route.view !== 'orchestrator') return '';
    return browserIconButtonHTML(orchestratorBrowserId(p));
  }

  function quickLineBrowserHeadHTML() {
    if (!isQuickLineView()) return '';
    return browserIconButtonHTML(quickLineBrowserId());
  }

  // The browser trigger only appears on Line, Orchestrator and New line pages, never in the global rail.
  function railBrowserHTML() {
    return '';
  }

  function browserPaneInnerHTML(convId, win) {
    if (!win) return '';
    const activeTab = (win.tabs || []).find(t => t.active) || win.tabs?.[0] || null;
    const urlValue = activeTab?.url && activeTab.url !== 'about:blank' ? activeTab.url : '';
    const orch = isOrchestratorConv(convId);
    const quick = isQuickLineConv(convId);
    const tabsHtml = (win.tabs || []).map(tab => {
      const fav = safeFaviconUrl(tab.favicon);
      const leading = tab.loading
        ? '<i class="spin lb-tab-spin" aria-hidden="true"></i>'
        : fav
          ? `<img class="lb-tab-fav" src="${esc(fav)}" alt="" draggable="false">`
          : `<span class="lb-tab-fav-ic" aria-hidden="true">${ic('liveWeb', 13)}</span>`;
      const label = tab.title || hostDisplay(tab.url);
      const tabTitle = `${tab.title || tab.url || 'New Tab'}${tab.sleeping ? ' (Sleeping to save memory — click to wake)' : ''}`;
      return `
      <div class="lb-tab${tab.active ? ' is-active' : ''}${tab.sleeping ? ' is-sleeping' : ''}" role="tab" aria-selected="${tab.active ? 'true' : 'false'}" data-act="browser-switch-tab" data-conv="${esc(convId)}" data-tab="${esc(tab.tabId)}" title="${esc(tabTitle)}">
        ${leading}
        <span class="lb-tab-title">${esc(label)}</span>
        <button type="button" class="lb-tab-x" data-act="browser-close-tab" data-conv="${esc(convId)}" data-tab="${esc(tab.tabId)}" aria-label="Close tab" title="Close tab">${ic('x', 11)}</button>
      </div>
    `;
    }).join('');
    const attachBarHtml = orch
      ? `<div class="lb-attach-bar" role="status"><span class="lb-attach-text">${ic(win.incognito ? 'incognito' : 'liveWeb', 14)}<strong>Attached to this new job</strong><span>Open a page below and send instructions above — this browser moves to the new Line.</span></span><div class="lb-attach-acts"><button type="button" class="btn sm ghost-b" data-act="browser-hide" data-conv="${esc(convId)}" title="Return to Orchestrator sessions (keeps this browser ready)">Back to sessions</button></div></div>`
      : quick
        ? `<div class="lb-attach-bar" role="status"><span class="lb-attach-text">${ic(win.incognito ? 'incognito' : 'liveWeb', 14)}<strong>Attached to this new Line</strong><span>Open a page below and send instructions above — this browser moves to the Line you start.</span></span><div class="lb-attach-acts"><button type="button" class="btn sm ghost-b" data-act="browser-hide" data-conv="${esc(convId)}" title="Hide the browser (keeps it ready)">Hide browser</button></div></div>`
        : '';

    const banners = [];
    const authTargetUrl = win.authBlocked?.targetUrl || urlValue || '';
    if (win.authBlocked) {
      banners.push(`<div class="lb-banner is-auth-blocked"><span><strong>Google blocked embedded sign-in on this page.</strong> Stay here and use email/password or another sign-in option on the site.</span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-recover-auth" data-url="${esc(authTargetUrl)}" data-conv="${esc(convId)}">Back to site</button></div></div>`);
    }
    if (win.waitingForUser) {
      banners.push(`<div class="lb-banner is-wait"><span><strong>Needs you:</strong> ${esc(win.waitingForUser.reason)}</span><button type="button" class="btn sm primary" data-act="browser-continue" data-conv="${esc(convId)}">Continue</button></div>`);
    }
    if (win.pendingDialog) {
      banners.push(`<div class="lb-banner is-dialog"><span><strong>${esc(win.pendingDialog.type)}:</strong> ${esc(win.pendingDialog.message)}</span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-dialog" data-accept="1" data-conv="${esc(convId)}">OK</button><button type="button" class="btn sm" data-act="browser-dialog" data-accept="0" data-conv="${esc(convId)}">Cancel</button></div></div>`);
    }

    // Keep agent busy/paused status inline in the toolbar (no extra banner row below the URL bar) so the page never jumps up and down.
    const agentPaused = Boolean(!win.waitingForUser && win.paused);
    const agentBusy = Boolean(!win.waitingForUser && !win.paused && win.busy);
    const busyLabel = agentBusy ? busyActionLabel(win.busyAction) : '';
    const agentPillHtml = agentPaused
      ? `<button type="button" class="lb-agent-pill is-paused" data-act="browser-resume" data-conv="${esc(convId)}" role="status" aria-live="polite" title="Paused — you have control of this browser. Click to resume agent."><span class="lb-agent-dot" aria-hidden="true"></span><span class="lb-agent-act">Paused</span><span class="lb-agent-sep" aria-hidden="true">·</span><span class="lb-agent-who">Resume</span></button>`
      : agentBusy
        ? `<button type="button" class="lb-agent-pill is-busy" data-act="browser-pause" data-conv="${esc(convId)}" role="status" aria-live="polite" title="Agent is ${esc(busyLabel.toLowerCase())} in this browser — click to pause and take over"><i class="spin lb-agent-spin" aria-hidden="true"></i><span class="lb-agent-who">Agent</span><span class="lb-agent-sep" aria-hidden="true">·</span><span class="lb-agent-act">${esc(busyLabel)}</span></button>`
        : '';

    const desktopMode = hasDesktopBridge();
    const preview = !desktopMode ? BROWSER_UI.previewCache.get(convId) : null;
    const viewportInner = desktopMode
      ? `<div class="lb-native-hint">${win.url === 'about:blank' ? '<span>Enter a URL above or ask an agent to browse.</span>' : ''}</div>`
      : preview?.dataUrl
        ? `<img class="lb-preview-img" src="${preview.dataUrl}" alt="${esc(win.title || win.url || 'Browser preview')}" data-lb-preview="${esc(convId)}" draggable="false">`
        : `<div class="lb-web-empty"><p>${esc(win.url === 'about:blank' ? 'Enter a URL above to browse, or open a native Chrome/Edge 无痕 window.' : 'Loading preview…')}</p>${win.url !== 'about:blank' ? `<button type="button" class="btn sm" data-act="browser-refresh-preview" data-conv="${esc(convId)}">Refresh preview</button>` : ''}</div>`;

    return `
      <div class="lb-resize" id="lbResize" role="separator" aria-orientation="vertical" aria-label="Resize browser pane" title="Drag to resize"></div>
      <div class="lb-chrome${win.incognito ? ' is-incognito' : ''}${agentBusy ? ' is-agent-busy' : ''}${agentPaused ? ' is-agent-paused' : ''}">
        ${attachBarHtml}
        <div class="lb-tabbar" role="tablist" aria-label="Browser tabs">
          ${win.incognito ? `<span class="lb-mode-tag" title="Incognito (无痕): isolated from shared PenEcho logins">${ic('incognito', 13)}<span>无痕</span></span>` : ''}
          <div class="lb-tabs">${tabsHtml}</div>
          <button type="button" class="lb-ic-btn lb-newtab" data-act="browser-new-tab" data-conv="${esc(convId)}" aria-label="New tab" title="New tab">${ic('plus', 14)}</button>
          <div class="lb-win-acts">
            <button type="button" class="lb-ic-btn" data-act="browser-hide" data-conv="${esc(convId)}" aria-label="Hide pane (keep running)" title="Hide pane (keeps browser running)">${ic('right', 14)}</button>
            <button type="button" class="lb-ic-btn lb-win-close" data-act="browser-close" data-conv="${esc(convId)}" aria-label="Close this conversation's browser" title="Close this conversation's browser">${ic('x', 14)}</button>
          </div>
        </div>
        <div class="lb-toolbar">
          <button type="button" class="lb-ic-btn" data-act="browser-back" data-conv="${esc(convId)}" ${win.canGoBack ? '' : 'disabled'} aria-label="Back" title="Back">${ic('left', 15)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-forward" data-conv="${esc(convId)}" ${win.canGoForward ? '' : 'disabled'} aria-label="Forward" title="Forward">${ic('right', 15)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-reload" data-conv="${esc(convId)}" aria-label="Reload" title="Reload">${ic('retry', 14)}</button>
          <form class="lb-url-form${agentBusy ? ' is-agent-busy' : ''}${agentPaused ? ' is-agent-paused' : ''}" data-conv="${esc(convId)}">
            <input type="text" class="lb-url" id="lbUrlInput" value="${esc(urlValue)}" placeholder="Search or enter URL (e.g. localhost:3000)…" autocomplete="off" spellcheck="false" aria-label="Address bar">
            ${agentPillHtml}
          </form>
          <button type="button" class="lb-ic-btn${win.paused ? ' is-on' : agentBusy ? ' is-busy' : ''}" data-act="${win.paused ? 'browser-resume' : 'browser-pause'}" data-conv="${esc(convId)}" aria-label="${win.paused ? 'Resume agent control' : 'Pause agent (take over)'}" title="${win.paused ? 'Resume agent control' : 'Pause agent (take over)'}">${ic(win.paused ? 'play' : 'pause', 14)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-pane-menu" data-conv="${esc(convId)}" aria-haspopup="menu" aria-label="Browser menu" title="Incognito, Chrome/Edge 无痕, DevTools, Profile">${ic('more', 15)}</button>
        </div>
        ${banners.join('')}
        ${agentBusy ? '<div class="lb-busy-bar" aria-hidden="true"></div>' : ''}
      </div>
      <div class="lb-viewport${desktopMode ? ' is-native' : ' is-web'}" id="lpBrowserViewport" data-conv="${esc(convId)}">${viewportInner}</div>
    `;
  }

  function paintBrowserPane() {
    const page = browserHostEl();
    const pane = $('#lpBrowser');
    if (!page || !pane) {
      clearStillPicture();
      syncDesktopBrowserHostNow();
      return;
    }
    const convId = currentLineBrowserId();
    const win = convId ? windowFor(convId) : null;
    const shown = Boolean(browserApiAvailable() && convId && win && BROWSER_UI.paneOpen.get(convId));
    const wasShown = page.classList.contains('has-browser');
    page.classList.toggle('has-browser', shown);
    page.style.setProperty('--lp-browser-width', `${BROWSER_UI.width}px`);
    pane.hidden = !shown;
    if (page.id === 'orchHost' || page.id === 'qsRoot') {
      const ta = page.id === 'orchHost' ? $('#orchGoal', page) : $('.qs-input', page);
      if (ta) {
        const attachPh = 'What should the agent do with this browser page?';
        if (!ta.dataset.origPh) ta.dataset.origPh = ta.placeholder && ta.placeholder !== attachPh ? ta.placeholder : (page.id === 'qsRoot' ? 'Start a new line. Type / for quick starts.' : 'What should get done or discussed?');
        const form = ta.closest?.('.composer');
        if (!form?.classList?.contains('is-making')) {
          ta.placeholder = shown ? attachPh : ta.dataset.origPh;
        }
      }
    }
    if (shown && !wasShown && page.id === 'linePage' && typeof foldLineSideAuto === 'function') {
      foldLineSideAuto();
    }
    if (shown && page.id === 'linePage' && typeof S !== 'undefined' && S.panelPopped) {
      if (typeof setPanelPopped === 'function') setPanelPopped(false);
      else if (typeof syncPanelPop === 'function') syncPanelPop();
    }
    if (!shown) {
      clearStillPicture();
      if (pane.innerHTML) pane.innerHTML = '';
      pane.dataset.sig = '';
      syncDesktopBrowserHostNow();
      return;
    }
    // Preserve focus & typing in address bar while updating the rest of the pane.
    const urlInput = $('#lbUrlInput', pane);
    const typingUrl = Boolean(urlInput && document.activeElement === urlInput);
    const nextHtml = browserPaneInnerHTML(convId, win);
    if (pane.dataset.sig !== nextHtml) {
      const prevStillImg = BROWSER_UI.still?.convId === convId ? pane.querySelector?.('.lb-still-img') : null;
      const typed = typingUrl ? urlInput.value : '';
      const selStart = typingUrl ? urlInput.selectionStart : null;
      const selEnd = typingUrl ? urlInput.selectionEnd : null;
      pane.innerHTML = nextHtml;
      pane.dataset.sig = nextHtml;
      if (typingUrl) {
        const fresh = $('#lbUrlInput', pane);
        if (fresh) {
          fresh.value = typed;
          fresh.focus({ preventScroll:true });
          if (selStart !== null && selEnd !== null) try { fresh.setSelectionRange(selStart, selEnd); } catch {}
        }
      }
      bindBrowserPaneDom(pane);
      if (BROWSER_UI.still?.convId === convId) {
        const freshVp = $('#lpBrowserViewport', pane);
        if (freshVp && prevStillImg && prevStillImg.getAttribute?.('src') === BROWSER_UI.still.dataUrl) {
          freshVp.appendChild(prevStillImg);
        } else if (freshVp) {
          mountStillPicture(convId, BROWSER_UI.still.dataUrl);
        }
      }
    }
    if (!hasDesktopBridge()) void captureWebPreview(convId, false);
    scheduleDesktopSync();
  }

  function paintBrowserHeader() {
    if (isQuickLineView()) {
      const slot = $('#qsBrowserSlot');
      if (slot) {
        const next = quickLineBrowserHeadHTML();
        if (slot.dataset.h !== next) { slot.dataset.h = next; slot.innerHTML = next; }
      }
      return;
    }
    const p = typeof project === 'function' ? project() : null;
    if (p && S.route?.view === 'line') {
      const l = typeof lineById === 'function' ? lineById(p, S.route.line) : null;
      const head = l && $('#lpHead');
      if (head && typeof lineHeadHTML === 'function') {
        const next = lineHeadHTML(p, l);
        if (head.dataset.h !== next) { head.dataset.h = next; head.innerHTML = next; }
      }
    } else if (p && S.route?.view === 'orchestrator') {
      const slot = $('#orchBrowserSlot');
      if (slot) {
        const next = orchestratorBrowserHeadHTML(p);
        if (slot.dataset.h !== next) {
          slot.dataset.h = next;
          slot.innerHTML = next;
          const form = slot.closest?.('.composer'), bar = form && $('.cmp-bar', form);
          if (bar) { delete bar.dataset.fit; if (typeof fitBar === 'function') fitBar(form); }
        }
      }
    }
  }

  function paintBrowserUI() {
    paintBrowserHeader();
    paintBrowserPane();
  }

  function bindBrowserPaneDom(pane) {
    const vp = $('#lpBrowserViewport', pane);
    if (vp && typeof ResizeObserver === 'function') {
      BROWSER_UI.resizeObs?.disconnect();
      BROWSER_UI.resizeObs = new ResizeObserver(() => scheduleDesktopSync());
      BROWSER_UI.resizeObs.observe(vp);
    }
    const handle = $('#lbResize', pane);
    if (handle && !handle.dataset.wired) {
      handle.dataset.wired = '1';
      handle.addEventListener('pointerdown', e => {
        e.preventDefault();
        const startX = e.clientX;
        const page = browserHostEl();
        const renderedW = Number(pane.clientWidth)
          || Number((typeof pageRect === 'function' ? pageRect(pane) : pane.getBoundingClientRect?.())?.width);
        const initBounds = browserWidthBounds(page);
        const startW = Number.isFinite(renderedW) && renderedW > 0
          ? renderedW
          : clamp(BROWSER_UI.width, initBounds.min, initBounds.max);
        const pointerId = e.pointerId;
        try { handle.setPointerCapture?.(pointerId); } catch {}
        page?.classList.add('is-resizing-browser');
        const onMove = ev => {
          const z = typeof pageZoomScale === 'function' ? pageZoomScale() : 1;
          const { min, max } = browserWidthBounds(page);
          BROWSER_UI.width = clamp(Math.round(startW + (startX - ev.clientX) / z), min, max);
          page?.style.setProperty('--lp-browser-width', `${BROWSER_UI.width}px`);
          scheduleDesktopSync();
        };
        let finished = false;
        const onUp = () => {
          if (finished) return;
          finished = true;
          try { if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId); } catch {}
          page?.classList.remove('is-resizing-browser');
          handle.removeEventListener('lostpointercapture', onUp);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('blur', onUp);
          window.removeEventListener('penecho:browser-focus', onUp);
          try { localStorage.setItem(WIDTH_KEY, String(BROWSER_UI.width)); } catch {}
          scheduleDesktopSync();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('blur', onUp);
        // The native browser can take the pointerup without blurring the main window (macOS WebContentsView).
        window.addEventListener('penecho:browser-focus', onUp);
        handle.addEventListener('lostpointercapture', onUp);
      });
    }
    const form = $('.lb-url-form', pane);
    if (form && !form.dataset.wired) {
      form.dataset.wired = '1';
      form.addEventListener('submit', e => {
        e.preventDefault();
        const input = $('.lb-url', form);
        const url = input?.value?.trim() || '';
        if (!url) return;
        input?.blur();
        void runBrowserAction({ action:'navigate', conversationId:form.dataset.conv, url }, { refreshPreview:true });
      });
      const input = $('.lb-url', form);
      input?.addEventListener('focus', () => input.select());
    }
    const img = $('.lb-preview-img', pane);
    if (img && !img.dataset.wired) {
      img.dataset.wired = '1';
      img.addEventListener('click', e => {
        const pt = previewClickCoords(img, e.clientX, e.clientY);
        if (!pt) return;
        void runBrowserAction({ action:'click', conversationId:img.dataset.lbPreview, x:pt.x, y:pt.y }, { refreshPreview:true });
      });
    }
    for (const fav of pane.querySelectorAll('.lb-tab-fav')) {
      if (fav.dataset.wired) continue;
      fav.dataset.wired = '1';
      fav.addEventListener('error', () => { fav.hidden = true; }, { once:true });
    }
  }

  function externalIncognitoMenuItems(url = '') {
    const installed = installedBrowsers();
    const chrome = installed.find(b => b.id === 'chrome');
    const edge = installed.find(b => b.id === 'edge');
    const items = [];
    if (chrome) {
      items.push({
        label:'Open Chrome 无痕 Window',
        icon:'incognito',
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'chrome', url }).then(() => toast('Opened Google Chrome 无痕 window.')),
      });
    }
    if (edge) {
      items.push({
        label:'Open Edge 无痕 Window',
        icon:'incognito',
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'edge', url }).then(() => toast('Opened Microsoft Edge 无痕 window.')),
      });
    }
    if (!items.length) {
      items.push({
        label:'Open Chrome / Edge 无痕 Window',
        icon:'incognito',
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'auto', url }).then(r => toast(`Opened ${r.name || 'Incognito'} 无痕 window.`)),
      });
    }
    return items;
  }

  function splitConversationId(convId) {
    const raw = String(convId || '');
    const slash = raw.indexOf('/');
    return slash > 0 ? [raw.slice(0, slash), raw.slice(slash + 1)] : [raw, ''];
  }

  function conversationLabel(convId) {
    const [projId, slug] = splitConversationId(convId);
    if (slug === '__new-line__') return 'New line';
    const p = typeof S !== 'undefined' ? (S.data?.[projId] || S.projects?.find(x => x.id === projId)) : null;
    if (slug === 'orchestrator') return p?.name ? `Orchestrator · ${p.name}` : 'Orchestrator';
    const l = p && typeof lineById === 'function' ? lineById(p, slug) : null;
    if (l?.title) return p?.name ? `${l.title} · ${p.name}` : l.title;
    return convId || 'Conversation';
  }

  function jumpToConversation(convId) {
    const [projId, slug] = splitConversationId(convId);
    if (!projId || !slug) return;
    if (slug === '__new-line__') {
      if (typeof openQuickStart === 'function') { openQuickStart(); return; }
      if (typeof go !== 'function') return;
      go({ view:'newline' });
      return;
    }
    if (typeof go !== 'function') return;
    const route = slug === 'orchestrator' ? { view:'orchestrator' } : { view:'line', line:slug };
    BROWSER_UI.userCollapsed.delete(convId);
    BROWSER_UI.paneOpen.set(convId, true);
    if (S.cur !== projId && typeof loadState === 'function') {
      void loadState(projId, { route })
        .then(() => { S.cur = projId; go(route); })
        .catch(err => { if (typeof toast === 'function') toast(err?.message || 'Could not open that project.'); });
    } else {
      go(route);
    }
  }

  function registerBrowserActions() {
    if (typeof ACT === 'undefined') return;
    ACT['browser-open'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      void runBrowserAction({ action:'open', conversationId:convId, incognito:el.dataset.incognito === '1' }, { openPane:true, refreshPreview:true });
    };
    ACT['browser-open-menu'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId || typeof openMenu !== 'function') return;
      const win = windowFor(convId);
      const curUrl = win?.url && win.url !== 'about:blank' ? win.url : '';
      const items = [
        { label:'Embedded Browser (Shared logins)', icon:'liveWeb', fn:() => void runBrowserAction({ action:'open', conversationId:convId, incognito:false, ...(win?.incognito ? { replace:true, url:curUrl } : {}) }, { openPane:true, refreshPreview:true }) },
        { label:'Embedded Incognito (无痕 · isolated)', icon:'incognito', fn:() => void runBrowserAction({ action:'open', conversationId:convId, incognito:true, ...(win && !win.incognito ? { replace:true, url:curUrl } : {}) }, { openPane:true, refreshPreview:true }) },
        { sep:true },
        ...externalIncognitoMenuItems(curUrl),
        ...(win ? [{ sep:true }, { label:'Close this browser', icon:'x', fn:() => void runBrowserAction({ action:'close_window', conversationId:convId }) }] : []),
      ];
      openMenu(el, items, { align:'right' });
      syncDesktopBrowserHostNow();
    };
    ACT['browser-toggle'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      const next = !BROWSER_UI.paneOpen.get(convId);
      BROWSER_UI.paneOpen.set(convId, next);
      if (next) BROWSER_UI.userCollapsed.delete(convId);
      else BROWSER_UI.userCollapsed.add(convId);
      paintBrowserUI();
    };
    ACT['browser-hide'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      BROWSER_UI.paneOpen.set(convId, false);
      BROWSER_UI.userCollapsed.add(convId);
      paintBrowserUI();
    };
    ACT['browser-close'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      BROWSER_UI.paneOpen.delete(convId);
      BROWSER_UI.userCollapsed.delete(convId);
      void runBrowserAction({ action:'close_window', conversationId:convId });
    };
    ACT['browser-new-tab'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      void runBrowserAction({ action:'new_tab', conversationId:convId, url:'about:blank' }, { refreshPreview:true });
    };
    ACT['browser-switch-tab'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId(), tabId = el.dataset.tab || '';
      if (!convId || !tabId) return;
      void runBrowserAction({ action:'switch_tab', conversationId:convId, tabId }, { refreshPreview:true });
    };
    ACT['browser-close-tab'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId(), tabId = el.dataset.tab || '';
      if (!convId || !tabId) return;
      void runBrowserAction({ action:'close_tab', conversationId:convId, tabId }, { refreshPreview:true });
    };
    ACT['browser-back'] = el => void runBrowserAction({ action:'back', conversationId:el.dataset.conv }, { refreshPreview:true });
    ACT['browser-forward'] = el => void runBrowserAction({ action:'forward', conversationId:el.dataset.conv }, { refreshPreview:true });
    ACT['browser-reload'] = el => void runBrowserAction({ action:'reload', conversationId:el.dataset.conv }, { refreshPreview:true });
    ACT['browser-pause'] = el => void runBrowserAction({ action:'pause', conversationId:el.dataset.conv });
    ACT['browser-resume'] = el => void runBrowserAction({ action:'resume', conversationId:el.dataset.conv });
    ACT['browser-continue'] = el => void runBrowserAction({ action:'complete_user_wait', conversationId:el.dataset.conv });
    ACT['browser-dialog'] = el => void runBrowserAction({ action:'handle_dialog', conversationId:el.dataset.conv, accept:el.dataset.accept === '1' }, { refreshPreview:true });
    ACT['browser-open-external'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      const win = windowFor(convId);
      const url = el.dataset.url || (win?.authBlocked?.targetUrl) || (win?.url && win.url !== 'about:blank' ? win.url : '');
      if (!url || !/^https?:/i.test(url)) return;
      const browser = el.dataset.browser || preferredExternalBrowser().id;
      void runBrowserAction({ action:'open_external', browser, url }).then(r => {
        if (typeof toast === 'function') toast(`Opened in ${r.name || 'external browser'}.`);
      });
    };
    ACT['browser-recover-auth'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      if (!convId) return;
      void runBrowserAction({ action:'recover_auth', conversationId:convId, url:el.dataset.url || '' }, { refreshPreview:true });
    };
    ACT['browser-refresh-preview'] = el => void captureWebPreview(el.dataset.conv, true);
    ACT['browser-pane-menu'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      const win = windowFor(convId);
      if (!convId || !win || typeof openMenu !== 'function') return;
      if (typeof currentMenuAnchor === 'function' && currentMenuAnchor() === el && $('#menu')) {
        if (typeof closeMenu === 'function') closeMenu();
        syncDesktopBrowserHostNow();
        return;
      }
      const curUrl = win.authBlocked?.targetUrl || (win.url && win.url !== 'about:blank' ? win.url : '');
      const ext = preferredExternalBrowser();
      const allWins = BROWSER_UI.state?.windows || [];
      let otherLiveTabs = 0;
      for (const w of allWins) {
        for (const t of w.tabs || []) {
          if (t.sleeping) continue;
          if (w.conversationId === convId && t.active) continue;
          otherLiveTabs++;
        }
      }
      const items = [
        ...(hasDesktopBridge() ? [{ label:'Toggle DevTools', icon:'code', fn:() => void runBrowserAction({ action:'devtools', conversationId:convId }) }] : []),
        {
          label:win.incognito ? 'Switch to Shared Browser' : 'Switch to Incognito (无痕)',
          icon:win.incognito ? 'liveWeb' : 'incognito',
          fn:() => void runBrowserAction({ action:'open', conversationId:convId, incognito:!win.incognito, replace:true, url:curUrl }, { openPane:true, refreshPreview:true }),
        },
        ...(curUrl && /^https?:/i.test(curUrl) ? [{
          label:`Open page in ${ext.fullName}`,
          icon:'arrow',
          fn:() => void runBrowserAction({ action:'open_external', browser:ext.id, url:curUrl }).then(r => toast(`Opened in ${r.name || ext.fullName}.`)),
        }] : []),
        ...(otherLiveTabs > 0 ? [{
          label:`Sleep ${otherLiveTabs} inactive tab${otherLiveTabs === 1 ? '' : 's'} (save RAM)`,
          icon:'pause',
          fn:() => void runBrowserAction({ action:'sleep_others', conversationId:convId }).then(r => {
            if (typeof toast === 'function') toast(r?.slept ? `Put ${r.slept} inactive tab${r.slept === 1 ? '' : 's'} to sleep.` : 'All inactive tabs are already sleeping.');
          }),
        }] : []),
        { sep:true },
        ...externalIncognitoMenuItems(curUrl),
        { sep:true },
        {
          label:'Clear shared logins & cookies',
          icon:'trash',
          fn:() => void runBrowserAction({ action:'clear_profile' }).then(() => toast('Shared PenEcho browser logins & cookies cleared.')),
        },
        {
          label:'Close this browser',
          icon:'x',
          fn:() => void runBrowserAction({ action:'close_window', conversationId:convId }),
        },
      ];
      openMenu(el, items, {
        align:'right',
        resolveAnchor:() => {
          if (el.isConnected) return el;
          const escConv = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(convId) : convId;
          return $(`.lb-toolbar [data-act="browser-pane-menu"][data-conv="${escConv}"]`);
        },
      });
      syncDesktopBrowserHostNow();
    };
    ACT['browser-global-menu'] = el => {
      if (typeof openMenu !== 'function') return;
      if (typeof currentMenuAnchor === 'function' && currentMenuAnchor() === el && $('#menu')) {
        if (typeof closeMenu === 'function') closeMenu();
        syncDesktopBrowserHostNow();
        return;
      }
      const openWins = BROWSER_UI.state?.windows || [];
      const items = [];
      if (openWins.length) {
        for (const w of openWins) {
          items.push({
            label:`${w.incognito ? '[无痕] ' : ''}${conversationLabel(w.conversationId)} — ${hostDisplay(w.url)}`,
            icon:w.incognito ? 'incognito' : 'liveWeb',
            fn:() => jumpToConversation(w.conversationId),
          });
          items.push({
            label:`  Close: ${conversationLabel(w.conversationId)}`,
            icon:'x',
            fn:() => void runBrowserAction({ action:'close_window', conversationId:w.conversationId }),
          });
        }
        items.push({ sep:true });
      }
      items.push(...externalIncognitoMenuItems(''));
      items.push({ sep:true });
      items.push({
        label:'Clear shared logins & cookies',
        icon:'trash',
        fn:() => void runBrowserAction({ action:'clear_profile' }).then(() => toast('Shared PenEcho browser logins & cookies cleared.')),
      });
      if (openWins.length) {
        items.push({
          label:`Close all (${openWins.length})`,
          icon:'x',
          fn:async () => {
            for (const w of [...openWins]) await runBrowserAction({ action:'close_window', conversationId:w.conversationId }, { quiet:true }).catch(() => {});
            toast('Closed all embedded browsers.');
          },
        });
      }
      openMenu(el, items, { align:'left' });
      syncDesktopBrowserHostNow();
    };
  }

  function observeLineOverlays() {
    BROWSER_UI.panelObs?.disconnect();
    BROWSER_UI.panelObs = null;
    if (!hasDesktopBridge() || typeof MutationObserver !== 'function') return;
    const targets = [$('#linePage'), $('#lpPanelBackdrop'), $('#lpPanel'), $('#orchSetPanel'), $('.slash-menu')].filter(Boolean);
    if (!targets.length) return;
    BROWSER_UI.panelObs = new MutationObserver(() => scheduleDesktopSync());
    for (const node of targets) BROWSER_UI.panelObs.observe(node, { attributes:true, attributeFilter:['hidden', 'class'] });
  }

  function currentLineIsWorking() {
    if (typeof S === 'undefined' || S.route?.view !== 'line') return false;
    const p = typeof project === 'function' ? project() : null;
    const l = p && typeof lineById === 'function' ? lineById(p, S.route.line) : null;
    return Boolean(l && (l.status === 'working' || (typeof liveOf === 'function' && liveOf(p, l)?.active)));
  }

  function mountLineBrowser() {
    if (!browserApiAvailable()) return;
    const convId = currentLineBrowserId();
    if (convId && windowFor(convId) && !BROWSER_UI.userCollapsed.has(convId)) {
      BROWSER_UI.paneOpen.set(convId, true);
    }
    observeLineOverlays();
    paintBrowserUI();
    if (!BROWSER_UI.loaded) void refreshBrowserState({ quiet:true });
  }

  function unmountLineBrowser() {
    if (!hasDesktopBridge() && !BROWSER_UI.resizeObs && !BROWSER_UI.panelObs && !BROWSER_UI.still) return;
    BROWSER_UI.resizeObs?.disconnect();
    BROWSER_UI.resizeObs = null;
    BROWSER_UI.panelObs?.disconnect();
    BROWSER_UI.panelObs = null;
    clearStillPicture();
    syncDesktopBrowserHostNow();
  }

  function bootEmbeddedBrowserUI() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    // Embedded browser UI is Desktop-app only (never shown or polled in PenEcho CLI web mode, PenEcho Cloud, or Canvas embed).
    if (!hasDesktopBridge() || (typeof HOSTED !== 'undefined' && HOSTED) || (typeof EMBED !== 'undefined' && EMBED)) return;
    registerBrowserActions();
    window.penechoDesktop.embeddedBrowser.onState(state => applyBrowserState(state));
    window.penechoDesktop.embeddedBrowser.onFocus?.(info => {
      if (typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent('penecho:browser-focus', { detail:info }));
    });
    // Right-clicking the icon-only browser trigger opens Incognito / Chrome / Edge options without taking header width.
    document.addEventListener('contextmenu', e => {
      const btn = e.target?.closest?.('.lb-icon-btn');
      if (!btn || typeof ACT === 'undefined' || !ACT['browser-open-menu']) return;
      e.preventDefault();
      ACT['browser-open-menu'](btn);
    });
    // Watch for PenEcho menus/modals/dialogs so the native Desktop WebContentsView automatically hides while occluded.
    if (typeof MutationObserver === 'function' && document.body) {
      BROWSER_UI.occludeObs = new MutationObserver(() => scheduleDesktopSync());
      BROWSER_UI.occludeObs.observe(document.body, { childList:true, subtree:false, attributes:true, attributeFilter:['hidden', 'class'] });
      for (const id of ['switcher', 'lightbox']) {
        const node = document.getElementById(id);
        if (node) BROWSER_UI.occludeObs.observe(node, { attributes:true, attributeFilter:['hidden'] });
      }
    }
    window.addEventListener('resize', () => scheduleDesktopSync());
    window.addEventListener('penecho:page-scale-change', () => scheduleDesktopSync());
    document.addEventListener('visibilitychange', () => scheduleDesktopSync());
    document.addEventListener('click', () => setTimeout(scheduleDesktopSync, 20), true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setTimeout(scheduleDesktopSync, 20); }, true);
    // Cmd+Shift+B (macOS) / Ctrl+Shift+B (Windows/Linux) toggles the embedded browser for the active conversation.
    window.addEventListener('keydown', e => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || String(e.key || '').toLowerCase() !== 'b') return;
      if (!browserApiAvailable()) return;
      const convId = currentLineBrowserId();
      if (!convId) return;
      e.preventDefault();
      const existing = windowFor(convId);
      if (!existing) {
        void runBrowserAction({ action:'open', conversationId:convId, incognito:false }, { openPane:true, refreshPreview:true });
      } else {
        const next = !BROWSER_UI.paneOpen.get(convId);
        BROWSER_UI.paneOpen.set(convId, next);
        if (next) BROWSER_UI.userCollapsed.delete(convId);
        else BROWSER_UI.userCollapsed.add(convId);
        paintBrowserUI();
      }
    });
    setTimeout(() => void refreshBrowserState({ quiet:true }), 250);
  }

  function isOrchestratorBrowserAttached(p = typeof project === 'function' ? project() : null) {
    if (!browserApiAvailable() || !p?.id) return false;
    const convId = orchestratorBrowserId(p);
    return Boolean(convId && windowFor(convId) && BROWSER_UI.paneOpen.get(convId));
  }

  function isQuickLineBrowserAttached() {
    if (!browserApiAvailable()) return false;
    const convId = quickLineBrowserId();
    return Boolean(windowFor(convId) && BROWSER_UI.paneOpen.get(convId));
  }

  async function moveQuickLineBrowserToLine(projectId, lineSlug) {
    if (!browserApiAvailable() || !projectId || !lineSlug) return null;
    const fromId = quickLineBrowserId();
    const toId = `${projectId}/${lineSlug}`;
    if (!windowFor(fromId)) return null;
    const res = await runBrowserAction({ action:'transfer', fromConversationId:fromId, toConversationId:toId }, { quiet:true });
    if (!res?.transferred) return res || null;
    BROWSER_UI.paneOpen.delete(fromId);
    BROWSER_UI.userCollapsed.delete(fromId);
    BROWSER_UI.seenWindows.delete(fromId);
    BROWSER_UI.userCollapsed.delete(toId);
    BROWSER_UI.paneOpen.set(toId, true);
    BROWSER_UI.seenWindows.add(toId);
    paintBrowserUI();
    void refreshBrowserState({ quiet:true });
    return res;
  }

  function onOrchestratorBrowserTransferred(projectId, lineSlug) {
    if (!browserApiAvailable() || !projectId || !lineSlug) return;
    const fromId = `${projectId}/orchestrator`;
    const toId = `${projectId}/${lineSlug}`;
    BROWSER_UI.paneOpen.delete(fromId);
    BROWSER_UI.userCollapsed.delete(fromId);
    BROWSER_UI.seenWindows.delete(fromId);
    BROWSER_UI.userCollapsed.delete(toId);
    BROWSER_UI.paneOpen.set(toId, true);
    BROWSER_UI.seenWindows.add(toId);
    paintBrowserUI();
    void refreshBrowserState({ quiet:true });
  }

  window.lineBrowserHeadHTML = lineBrowserHeadHTML;
  window.orchestratorBrowserHeadHTML = orchestratorBrowserHeadHTML;
  window.quickLineBrowserHeadHTML = quickLineBrowserHeadHTML;
  window.isOrchestratorBrowserAttached = isOrchestratorBrowserAttached;
  window.isQuickLineBrowserAttached = isQuickLineBrowserAttached;
  window.moveQuickLineBrowserToLine = moveQuickLineBrowserToLine;
  window.onOrchestratorBrowserTransferred = onOrchestratorBrowserTransferred;
  window.railBrowserHTML = railBrowserHTML;
  window.mountLineBrowser = mountLineBrowser;
  window.unmountLineBrowser = unmountLineBrowser;
  window.mountPageBrowser = mountLineBrowser;
  window.unmountPageBrowser = unmountLineBrowser;
  window.syncEmbeddedBrowserHost = scheduleDesktopSync;
  window.PenEchoEmbeddedBrowser = {
    state:() => BROWSER_UI.state,
    refresh:refreshBrowserState,
    syncHost:syncDesktopBrowserHostNow,
    previewClickCoords,
    isOverlayOccluding,
    widthBounds:browserWidthBounds,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootEmbeddedBrowserUI, { once:true });
    else bootEmbeddedBrowserUI();
  }
})();
