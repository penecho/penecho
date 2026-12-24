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
    resizeObs:null,
    stripObs:null,
    occludeObs:null,
    panelObs:null,
    scaleSyncTimer:0,
    syncFrame:0,
    still:null,               // { convId, dataUrl } picture of the page shown while a menu hides the native view
    recent:null,              // { items, at } recent pages with pictures for the New Tab page
    recentLoading:false,
    history:null,             // { items, at } recent pages (no pictures) the address bar matches against
    historyLoading:false,
    suggest:null,             // { convId, items, index } address bar matches on show
    focusUrl:null,            // { convId, until } put the caret in the address bar once this window shows a new tab
    tabScroll:new Map(),      // conversationId -> { left, activeTabId } tab strip position kept across repaints
    pressedAt:0,              // when a button in the pane was pressed and not yet let go
    paintHeld:false,          // a repaint waits for that button to be let go
    newTabPending:new Set(),  // conversationIds whose + click has not been answered yet
  };
  const RECENT_CARDS = 12;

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
      if (win.conversationId === curId && (fresh || win.waitingForUser || win.draftHandover) && !BROWSER_UI.userCollapsed.has(curId)) {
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
    const switcher = $('#switcher'), lightbox = $('#lightbox'), panelBackdrop = $('#lpPanelBackdrop'), orchSet = $('#orchSetPanel');
    return Boolean(
      $('#menu') || $('#sysModal') || $('.sysm-layer') || $('.pld-back') || $('#stopCard')
      || $('dialog[open]') || $('.lp-panel.is-popped') || $('.lp-review-pop')
      || $('.slash-menu:not([hidden])') || $('.lb-suggest:not([hidden])')
      || (switcher && !switcher.hidden) || (lightbox && !lightbox.hidden)
      || (panelBackdrop && !panelBackdrop.hidden) || (orchSet && !orchSet.hidden)
      || window.PenEchoCanvasShell?.active || document.hidden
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
    const visible = Boolean(convId && win && BROWSER_UI.paneOpen.get(convId) && pane && !pane.hidden && vp && vp.isConnected && !showsNewTabPage(win));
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
      if (res?.host && BROWSER_UI.state) BROWSER_UI.state.host = res.host;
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
          if (finishRes?.host && BROWSER_UI.state) BROWSER_UI.state.host = finishRes.host;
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

  async function loadRecent({ thumbs = false, force = false } = {}) {
    const key = thumbs ? 'recent' : 'history';
    const busy = thumbs ? 'recentLoading' : 'historyLoading';
    const cached = BROWSER_UI[key];
    if (BROWSER_UI[busy] || (!force && cached && Date.now() - cached.at < (thumbs ? 15000 : 10000))) return cached;
    BROWSER_UI[busy] = true;
    try {
      const res = await browserRequest({ action:'recent', thumbs, limit:thumbs ? RECENT_CARDS : 200 });
      BROWSER_UI[key] = { items:Array.isArray(res.items) ? res.items : [], at:Date.now() };
    } catch {
      BROWSER_UI[key] = { items:cached?.items || [], at:Date.now() };
    } finally {
      BROWSER_UI[busy] = false;
    }
    return BROWSER_UI[key];
  }

  // An incognito window does not show the shared window's history.
  function newTabPageHTML(convId, win) {
    const items = win?.incognito ? [] : BROWSER_UI.recent?.items || [];
    if (!items.length) {
      return `<div class="lb-native-hint"><span>${BROWSER_UI.recent || win?.incognito ? 'Enter a URL above or ask an agent to browse.' : ''}</span></div>`;
    }
    const tabId = activeTabOf(win)?.tabId || win?.activeTabId || '', tabAttr = tabId ? ` data-tab="${esc(tabId)}"` : '';
    const cards = items.map(item => {
      const fav = safeFaviconUrl(item.favicon);
      const title = item.title || hostDisplay(item.url);
      const picture = item.thumb
        ? `<img class="lb-ntp-pic" src="${esc(item.thumb)}" alt="" draggable="false">`
        : `<span class="lb-ntp-pic is-empty">${fav ? `<img src="${esc(fav)}" alt="" draggable="false">` : ic('liveWeb', 22)}</span>`;
      return `<div class="lb-ntp-card">
        <a class="lb-ntp-open" href="${esc(item.url)}" data-act="browser-recent-open" data-conv="${esc(convId)}"${tabAttr} data-url="${esc(item.url)}" title="${esc(item.url)}" draggable="false">
          ${picture}
          <span class="lb-ntp-meta">${fav ? `<img class="lb-tab-fav" src="${esc(fav)}" alt="" draggable="false">` : `<span class="lb-tab-fav-ic" aria-hidden="true">${ic('liveWeb', 13)}</span>`}<span class="lb-ntp-title">${esc(title)}</span></span>
        </a>
        <button type="button" class="lb-ntp-x" data-act="browser-recent-forget" data-url="${esc(item.url)}" aria-label="Remove from recent" title="Remove">${ic('x', 12)}</button>
      </div>`;
    }).join('');
    return `<div class="lb-ntp">
      <div class="lb-ntp-head"><span>Recent</span><button type="button" class="lb-ntp-clear" data-act="browser-recent-clear">Clear all</button></div>
      <div class="lb-ntp-grid">${cards}</div>
    </div>`;
  }

  function suggestHTML(convId) {
    const sug = BROWSER_UI.suggest;
    const items = sug?.convId === convId ? sug.items : [];
    const rows = items.map((item, i) => {
      const fav = safeFaviconUrl(item.favicon);
      return `<div class="lb-suggest-row${i === sug.index ? ' is-on' : ''}" role="option" aria-selected="${i === sug.index}" data-i="${i}">${fav ? `<img class="lb-tab-fav" src="${esc(fav)}" alt="" draggable="false">` : `<span class="lb-tab-fav-ic" aria-hidden="true">${ic('liveWeb', 13)}</span>`}<span class="lb-suggest-title">${esc(item.title || hostDisplay(item.url))}</span><span class="lb-suggest-url">${esc(bareUrl(item.url))}</span></div>`;
    }).join('');
    return `<div class="lb-suggest" role="listbox" aria-label="Recent pages"${rows ? '' : ' hidden'}>${rows}</div>`;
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
        ? 'Attach embedded browser to this new Task'
        : open
          ? 'Browser attached to this new Task (click to hide the pane)'
          : 'Show the browser for this new Task')
      : (!win
        ? 'Open embedded browser'
        : open
          ? 'Hide embedded browser pane'
          : 'Show embedded browser pane');
    const title = attachJob
      ? (!win
        ? 'Attach embedded browser to this new Task — open a page and send it with your instructions (⌘⇧B / Ctrl+Shift+B · right-click for options)'
        : open
          ? `Attached to this new Task · ${detail} · Click to hide the browser pane (right-click for options)`
          : `Show the browser for this new Task · ${detail} (right-click for options)`)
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
    const tabAttr = (activeTab?.tabId || win.activeTabId) ? ` data-tab="${esc(activeTab?.tabId || win.activeTabId)}"` : '';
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
      const tabTitle = `${tab.title || tab.url || 'New Tab'}${tab.sleeping ? ' (loads when you open it)' : ''}`;
      return `
      <div class="lb-tab${tab.active ? ' is-active' : ''}${tab.sleeping ? ' is-sleeping' : ''}" role="tab" aria-selected="${tab.active ? 'true' : 'false'}" data-act="browser-switch-tab" data-conv="${esc(convId)}" data-tab="${esc(tab.tabId)}" title="${esc(tabTitle)}">
        ${leading}
        <span class="lb-tab-title">${esc(label)}</span>
        <button type="button" class="lb-tab-x" data-act="browser-close-tab" data-conv="${esc(convId)}" data-tab="${esc(tab.tabId)}" aria-label="Close tab" title="Close tab">${ic('x', 11)}</button>
      </div>
    `;
    }).join('');
    const attachBarHtml = orch
      ? `<div class="lb-attach-bar" role="status"><span class="lb-attach-text">${ic(win.incognito ? 'incognito' : 'liveWeb', 14)}<strong>Attached to this new job</strong><span>Open a page below and send instructions above — this browser moves to the new Task.</span></span><div class="lb-attach-acts"><button type="button" class="btn sm ghost-b" data-act="browser-hide" data-conv="${esc(convId)}" title="Return to Orchestrator sessions (keeps this browser ready)">Back to sessions</button></div></div>`
      : quick
        ? `<div class="lb-attach-bar" role="status"><span class="lb-attach-text">${ic(win.incognito ? 'incognito' : 'liveWeb', 14)}<strong>Attached to this new Task</strong><span>Open a page below and send instructions above — this browser moves to the Task you start.</span></span><div class="lb-attach-acts"><button type="button" class="btn sm ghost-b" data-act="browser-hide" data-conv="${esc(convId)}" title="Hide the browser (keeps it ready)">Hide browser</button></div></div>`
        : '';

    const banners = [];
    const authTargetUrl = win.authBlocked?.targetUrl || urlValue || '';
    if (win.authBlocked) {
      banners.push(`<div class="lb-banner is-auth-blocked"><span><strong>Google blocked embedded sign-in on this page.</strong> Stay here and use email/password or another sign-in option on the site.</span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-recover-auth" data-url="${esc(authTargetUrl)}" data-conv="${esc(convId)}"${tabAttr}>Back to site</button></div></div>`);
    }
    if (win.draftHandover) {
      banners.push(`<div class="lb-banner is-wait is-draft" role="status"><span><strong>Draft ready.</strong> Review it below and post when ready. ${esc(win.draftHandover.message)}</span><button type="button" class="btn sm" data-act="browser-dismiss-handover" data-conv="${esc(convId)}"${tabAttr}>Dismiss</button></div>`);
    }
    if (win.waitingForUser) {
      banners.push(`<div class="lb-banner is-wait"><span><strong>Needs you:</strong> ${esc(win.waitingForUser.reason)}</span><button type="button" class="btn sm primary" data-act="browser-continue" data-conv="${esc(convId)}">Continue</button></div>`);
    }
    if (win.loadError) {
      const msg = win.loadError.crashed
        ? 'This tab stopped unexpectedly.'
        : `This page could not load (${win.loadError.description || 'network error'}).`;
      banners.push(`<div class="lb-banner is-error" role="alert"><span><strong>${esc(msg)}</strong></span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-reload" data-conv="${esc(convId)}"${tabAttr}>Reload</button></div></div>`);
    } else if (win.unresponsive) {
      banners.push(`<div class="lb-banner is-wait" role="status"><span><strong>This page is not responding.</strong></span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-reload" data-conv="${esc(convId)}"${tabAttr}>Reload</button></div></div>`);
    }
    if (win.pendingDialog) {
      banners.push(`<div class="lb-banner is-dialog"><span><strong>${esc(win.pendingDialog.type)}:</strong> ${esc(win.pendingDialog.message)}</span><div class="lb-banner-acts"><button type="button" class="btn sm primary" data-act="browser-dialog" data-accept="1" data-conv="${esc(convId)}"${tabAttr}>OK</button><button type="button" class="btn sm" data-act="browser-dialog" data-accept="0" data-conv="${esc(convId)}"${tabAttr}>Cancel</button></div></div>`);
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
    const newTabPage = showsNewTabPage(win);
    const viewportInner = newTabPage
      ? newTabPageHTML(convId, win)
      : desktopMode
        ? '<div class="lb-native-hint"></div>'
        : preview?.dataUrl
          ? `<img class="lb-preview-img" src="${preview.dataUrl}" alt="${esc(win.title || win.url || 'Browser preview')}" data-lb-preview="${esc(convId)}" draggable="false">`
          : `<div class="lb-web-empty"><p>${esc(win.url === 'about:blank' ? 'Enter a URL above to browse, or open a native Chrome/Edge 无痕 window.' : 'Loading preview…')}</p>${win.url !== 'about:blank' ? `<button type="button" class="btn sm" data-act="browser-refresh-preview" data-conv="${esc(convId)}">Refresh preview</button>` : ''}</div>`;

    return `
      <div class="lb-resize" id="lbResize" role="separator" aria-orientation="vertical" aria-label="Resize browser pane" title="Drag to resize"></div>
      <div class="lb-chrome${win.incognito ? ' is-incognito' : ''}${agentBusy ? ' is-agent-busy' : ''}${agentPaused ? ' is-agent-paused' : ''}">
        ${attachBarHtml}
        <div class="lb-tabbar" role="tablist" aria-label="Browser tabs">
          ${win.incognito ? `<span class="lb-mode-tag" title="Incognito (无痕): isolated from shared PenEcho logins">${ic('incognito', 13)}<span>无痕</span></span>` : ''}
          <button type="button" class="lb-ic-btn lb-tabs-step" data-step="-1" aria-label="Scroll tabs left" title="Scroll left">${ic('left', 13)}</button>
          <div class="lb-tabs" data-conv="${esc(convId)}">${tabsHtml}</div>
          <button type="button" class="lb-ic-btn lb-tabs-step" data-step="1" aria-label="Scroll tabs right" title="Scroll right">${ic('right', 13)}</button>
          <button type="button" class="lb-ic-btn lb-newtab" data-act="browser-new-tab" data-conv="${esc(convId)}" aria-label="New tab" title="New tab">${ic('plus', 14)}</button>
          ${(win.tabs || []).length > 1 ? `<button type="button" class="lb-ic-btn lb-tab-list" data-act="browser-tab-list" data-conv="${esc(convId)}" aria-haspopup="menu" aria-label="All tabs" title="All tabs">${ic('down', 14)}</button>` : ''}
          <div class="lb-win-acts">
            <button type="button" class="lb-ic-btn" data-act="browser-hide" data-conv="${esc(convId)}" aria-label="Hide pane (keep running)" title="Hide pane (keeps browser running)">${ic('right', 14)}</button>
            <button type="button" class="lb-ic-btn lb-win-close" data-act="browser-close" data-conv="${esc(convId)}" aria-label="Close this conversation's browser" title="Close this conversation's browser">${ic('x', 14)}</button>
          </div>
        </div>
        <div class="lb-toolbar">
          <button type="button" class="lb-ic-btn" data-act="browser-back" data-conv="${esc(convId)}"${tabAttr} ${win.canGoBack ? '' : 'disabled'} aria-label="Back" title="Back">${ic('left', 15)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-forward" data-conv="${esc(convId)}"${tabAttr} ${win.canGoForward ? '' : 'disabled'} aria-label="Forward" title="Forward">${ic('right', 15)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-reload" data-conv="${esc(convId)}"${tabAttr} aria-label="Reload" title="Reload">${ic('retry', 14)}</button>
          <form class="lb-url-form${agentBusy ? ' is-agent-busy' : ''}${agentPaused ? ' is-agent-paused' : ''}" data-conv="${esc(convId)}"${tabAttr}>
            <input type="text" class="lb-url" id="lbUrlInput" value="${esc(urlValue)}" placeholder="Search or enter URL (e.g. localhost:3000)…" autocomplete="off" spellcheck="false" aria-label="Address bar" role="combobox" aria-autocomplete="both" aria-expanded="${BROWSER_UI.suggest?.convId === convId && BROWSER_UI.suggest.items.length ? 'true' : 'false'}">
            ${agentPillHtml}
            ${suggestHTML(convId)}
          </form>
          <button type="button" class="lb-ic-btn${win.paused ? ' is-on' : agentBusy ? ' is-busy' : ''}" data-act="${win.paused ? 'browser-resume' : 'browser-pause'}" data-conv="${esc(convId)}" aria-label="${win.paused ? 'Resume agent control' : 'Pause agent (take over)'}" title="${win.paused ? 'Resume agent control' : 'Pause agent (take over)'}">${ic(win.paused ? 'play' : 'pause', 14)}</button>
          <button type="button" class="lb-ic-btn" data-act="browser-pane-menu" data-conv="${esc(convId)}" aria-haspopup="menu" aria-label="Browser menu" title="Incognito, Chrome/Edge 无痕, DevTools, Profile">${ic('more', 15)}</button>
        </div>
        ${banners.join('')}
        ${agentBusy ? '<div class="lb-busy-bar" aria-hidden="true"></div>' : ''}
      </div>
      <div class="lb-viewport${desktopMode ? ' is-native' : ' is-web'}${newTabPage ? ' is-ntp' : ''}" id="lpBrowserViewport" data-conv="${esc(convId)}">${viewportInner}</div>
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
        if (!ta.dataset.origPh) ta.dataset.origPh = ta.placeholder && ta.placeholder !== attachPh ? ta.placeholder : (page.id === 'qsRoot' ? 'Start a new task. Type / for quick starts.' : 'What should get done or discussed?');
        const form = ta.closest?.('.composer');
        if (!form?.classList?.contains('is-making')) {
          ta.placeholder = typeof linesT === 'function' ? linesT(shown ? attachPh : ta.dataset.origPh) : shown ? attachPh : ta.dataset.origPh;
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
    // A page loading or an agent at work repaints the pane several times a second; a repaint between press and release
    // replaced the button under the pointer and the click was lost, so the pane waits until the button is let go.
    if (pane.dataset.sig !== nextHtml && BROWSER_UI.pressedAt && Date.now() - BROWSER_UI.pressedAt < 2000) {
      BROWSER_UI.paintHeld = true;
    } else if (pane.dataset.sig !== nextHtml) {
      const prevStillImg = BROWSER_UI.still?.convId === convId ? pane.querySelector?.('.lb-still-img') : null;
      const oldStrip = $('.lb-tabs', pane);
      if (oldStrip?.dataset.conv) {
        const kept = BROWSER_UI.tabScroll.get(oldStrip.dataset.conv) || {};
        BROWSER_UI.tabScroll.set(oldStrip.dataset.conv, { ...kept, left:oldStrip.scrollLeft || 0 });
      }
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
      placeTabStrip(pane, convId, activeTabOf(win)?.tabId || '');
      if (BROWSER_UI.still?.convId === convId) {
        const freshVp = $('#lpBrowserViewport', pane);
        if (freshVp && prevStillImg && prevStillImg.getAttribute?.('src') === BROWSER_UI.still.dataUrl) {
          freshVp.appendChild(prevStillImg);
        } else if (freshVp) {
          mountStillPicture(convId, BROWSER_UI.still.dataUrl);
        }
      }
    }
    const newTabPage = showsNewTabPage(win);
    if (BROWSER_UI.focusUrl && (BROWSER_UI.focusUrl.convId !== convId || Date.now() > BROWSER_UI.focusUrl.until)) BROWSER_UI.focusUrl = null;
    if (BROWSER_UI.focusUrl && newTabPage) {
      BROWSER_UI.focusUrl = null;
      const ae = typeof document !== 'undefined' ? document.activeElement : null;
      const editingElsewhere = Boolean(
        ae && ae !== document.body && ae !== document.documentElement
        && !pane.contains?.(ae)
        && (['TEXTAREA', 'INPUT', 'SELECT'].includes(String(ae.tagName || '').toUpperCase()) || ae.isContentEditable)
      );
      if (!editingElsewhere) $('#lbUrlInput', pane)?.focus({ preventScroll:true });
    }
    if (newTabPage && !BROWSER_UI.recentLoading && (!BROWSER_UI.recent || Date.now() - BROWSER_UI.recent.at > 15000)) {
      void loadRecent({ thumbs:true }).then(() => paintBrowserPane());
    }
    if (!hasDesktopBridge() && !newTabPage) void captureWebPreview(convId, false);
    const hostInfo = BROWSER_UI.state?.host;
    const vpRect = hostInfo && !newTabPage && !isOverlayOccluding() ? $('#lpBrowserViewport', pane)?.getBoundingClientRect?.() : null;
    if (vpRect && vpRect.width >= 20 && vpRect.height >= 20) {
      const activeId = activeTabOf(win)?.tabId || '';
      const hostMatches = Boolean(
        hostInfo.visible && !hostInfo.occluded && hostInfo.conversationId === convId
        && hostInfo.mounted !== false && (!hostInfo.mountedTabId || hostInfo.mountedTabId === activeId)
      );
      if (!hostMatches) BROWSER_UI.lastSyncSig = '';
    }
    scheduleDesktopSync();
  }

  // The tab strip keeps where it was scrolled across repaints and brings a newly chosen tab into view.
  function placeTabStrip(pane, convId, activeTabId) {
    const strip = $('.lb-tabs', pane);
    if (!strip) return;
    const kept = BROWSER_UI.tabScroll.get(convId) || {};
    strip.scrollLeft = kept.left || 0;
    if (activeTabId && kept.activeTabId !== activeTabId) {
      const escId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(activeTabId) : activeTabId;
      strip.querySelector?.(`.lb-tab[data-tab="${escId}"]`)?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
    }
    BROWSER_UI.tabScroll.set(convId, { left:strip.scrollLeft || 0, activeTabId });
    syncTabStripEdges(pane);
  }

  function markCutTitles(root) {
    for (const el of root?.querySelectorAll?.('.lb-tab-title, .lb-suggest-title, .lb-suggest-url') || []) {
      el.classList.toggle('is-cut', el.scrollWidth > el.clientWidth + 1);
    }
  }

  function syncTabStripEdges(pane) {
    markCutTitles(pane);
    const strip = $('.lb-tabs', pane);
    const bar = $('.lb-tabbar', pane);
    if (!strip || !bar) return;
    const max = Math.max(0, strip.scrollWidth - strip.clientWidth);
    bar.classList.toggle('is-overflow', max > 1);
    for (const btn of pane.querySelectorAll('.lb-tabs-step')) {
      btn.disabled = btn.dataset.step === '-1' ? strip.scrollLeft <= 1 : strip.scrollLeft >= max - 1;
    }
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
        if (typeof setLineHead === 'function') setLineHead(head, next);
        else if (head.dataset.h !== next) { head.dataset.h = next; head.innerHTML = next; }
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

  function showSuggest(convId, items) {
    BROWSER_UI.suggest = items.length ? { convId, items, index:-1 } : null;
    paintSuggest(convId);
  }

  function closeSuggest() {
    if (!BROWSER_UI.suggest) return;
    const convId = BROWSER_UI.suggest.convId;
    BROWSER_UI.suggest = null;
    paintSuggest(convId);
  }

  // Only the list is redrawn while typing, so the address bar keeps its caret; the native page steps aside while it shows.
  function paintSuggest(convId) {
    const form = $('.lb-url-form');
    if (!form || form.dataset.conv !== convId) return;
    const box = $('.lb-suggest', form);
    if (box) box.outerHTML = suggestHTML(convId);
    markCutTitles(form);
    $('.lb-url', form)?.setAttribute('aria-expanded', BROWSER_UI.suggest?.items?.length ? 'true' : 'false');
    scheduleDesktopSync();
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
      const convId = form.dataset.conv;
      const input = $('.lb-url', form);
      const go = url => {
        closeSuggest();
        input?.blur();
        const tabId = form.dataset.tab || activeTabOf(windowFor(convId))?.tabId || '';
        void runBrowserAction({ action:'navigate', conversationId:convId, ...(tabId ? { tabId } : {}), url }, { refreshPreview:true }).catch(() => {});
      };
      form.addEventListener('submit', e => {
        e.preventDefault();
        const sug = BROWSER_UI.suggest;
        const picked = sug?.convId === convId && sug.index >= 0 ? sug.items[sug.index] : null;
        const value = input?.value?.trim() || '';
        if (picked) { go(picked.url); return; }
        if (!value) return;
        go(resolveTyped(value, BROWSER_UI.history?.items));
      });
      input?.addEventListener('focus', () => {
        input.select();
        void loadRecent({ thumbs:false });
      });
      input?.addEventListener('input', e => {
        const items = BROWSER_UI.history?.items || [];
        const typed = input.value;
        const atEnd = input.selectionStart === typed.length && input.selectionEnd === typed.length;
        // Not mid-IME: replacing the value would end the composition (pinyin, kana).
        if (atEnd && !e.isComposing && String(e.inputType || '').startsWith('insert')) {
          const full = inlineCompletion(typed, items);
          if (full) {
            input.value = full;
            try { input.setSelectionRange(typed.length, full.length); } catch {}
          }
        }
        showSuggest(convId, suggestMatches(typed, items));
      });
      input?.addEventListener('keydown', e => {
        const sug = BROWSER_UI.suggest;
        const open = sug?.convId === convId && sug.items.length;
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          closeSuggest();
          return;
        }
        if (!open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
        e.preventDefault();
        const n = sug.items.length;
        sug.index = e.key === 'ArrowDown' ? (sug.index + 1 >= n ? -1 : sug.index + 1) : (sug.index - 1 < -1 ? n - 1 : sug.index - 1);
        paintSuggest(convId);
      });
      input?.addEventListener('blur', () => setTimeout(() => {
        if (document.activeElement !== $('#lbUrlInput')) closeSuggest();
      }, 0));
      form.addEventListener('mousedown', e => {
        const row = e.target.closest?.('.lb-suggest-row');
        if (!row) return;
        e.preventDefault();
        const item = BROWSER_UI.suggest?.items?.[Number(row.dataset.i)];
        if (item) go(item.url);
      });
    }
    const strip = $('.lb-tabs', pane);
    if (strip && !strip.dataset.wired) {
      strip.dataset.wired = '1';
      // A mouse wheel scrolls the tabs sideways; a trackpad already does.
      strip.addEventListener('wheel', e => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || strip.scrollWidth <= strip.clientWidth) return;
        e.preventDefault();
        strip.scrollLeft += e.deltaY;
      }, { passive:false });
      strip.addEventListener('scroll', () => {
        const kept = BROWSER_UI.tabScroll.get(strip.dataset.conv) || {};
        BROWSER_UI.tabScroll.set(strip.dataset.conv, { ...kept, left:strip.scrollLeft });
        syncTabStripEdges(pane);
      }, { passive:true });
      BROWSER_UI.stripObs?.disconnect();
      if (typeof ResizeObserver === 'function') {
        BROWSER_UI.stripObs = new ResizeObserver(() => syncTabStripEdges(pane));
        BROWSER_UI.stripObs.observe(strip);
      }
      for (const btn of pane.querySelectorAll('.lb-tabs-step')) {
        btn.addEventListener('click', () => strip.scrollBy({ left:Number(btn.dataset.step) * Math.max(120, strip.clientWidth * 0.7), behavior:'smooth' }));
      }
    }
    for (const pic of pane.querySelectorAll('.lb-ntp-pic img, img.lb-ntp-pic')) {
      if (pic.dataset.wired) continue;
      pic.dataset.wired = '1';
      pic.addEventListener('error', () => { pic.hidden = true; }, { once:true });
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
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'chrome', url }),
      });
    }
    if (edge) {
      items.push({
        label:'Open Edge 无痕 Window',
        icon:'incognito',
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'edge', url }),
      });
    }
    if (!items.length) {
      items.push({
        label:'Open Chrome / Edge 无痕 Window',
        icon:'incognito',
        fn:() => void runBrowserAction({ action:'open_incognito', browser:'auto', url }),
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
    if (slug === '__new-line__') return 'New task';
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
    // The Orchestrator page is hidden on a computer (hosted.js ORCH_PAGE): a browser left on it moves to New line's, which starts the same job.
    if (slug === 'orchestrator' && typeof orchPageHidden === 'function' && orchPageHidden()) {
      void moveOrchestratorBrowserToQuickLine(convId).finally(() => { if (typeof openQuickStart === 'function') openQuickStart({ projectId:projId }); });
      return;
    }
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
      BROWSER_UI.focusUrl = { convId, until:Date.now() + 4000 };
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
      if (!convId || BROWSER_UI.newTabPending.has(convId)) return;
      BROWSER_UI.newTabPending.add(convId);
      BROWSER_UI.focusUrl = { convId, until:Date.now() + 4000 };
      void loadRecent({ thumbs:true, force:true }).then(() => paintBrowserPane());
      void runBrowserAction({ action:'new_tab', conversationId:convId, url:'about:blank' }, { refreshPreview:true })
        .catch(() => {})
        .finally(() => BROWSER_UI.newTabPending.delete(convId));
    };
    ACT['browser-tab-list'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      const win = windowFor(convId);
      if (!win || typeof openMenu !== 'function') return;
      if (typeof currentMenuAnchor === 'function' && currentMenuAnchor() === el && $('#menu')) {
        if (typeof closeMenu === 'function') closeMenu();
        syncDesktopBrowserHostNow();
        return;
      }
      const tabs = win.tabs || [];
      const active = activeTabOf(win);
      const activeIndex = active ? tabs.findIndex(t => t.tabId === active.tabId) : -1;
      const otherIds = active ? tabs.filter(t => t.tabId !== active.tabId).map(t => t.tabId) : [];
      const rightIds = activeIndex >= 0 ? tabs.slice(activeIndex + 1).map(t => t.tabId) : [];
      const items = [
        ...tabs.map(tab => ({
          label:tab.title || hostDisplay(tab.url),
          title:tab.url && tab.url !== 'about:blank' ? tab.url : '',
          icon:'liveWeb',
          on:Boolean(tab.active),
          fn:() => void runBrowserAction({ action:'switch_tab', conversationId:convId, tabId:tab.tabId }, { refreshPreview:true }),
        })),
        ...(otherIds.length || rightIds.length ? [{ sep:true }] : []),
        ...(otherIds.length ? [{
          label:'Close other tabs',
          icon:'x',
          fn:() => void runBrowserAction({ action:'close_tabs', conversationId:convId, tabIds:otherIds, keepTabId:active.tabId }, { refreshPreview:true }),
        }] : []),
        ...(rightIds.length ? [{
          label:'Close tabs to the right',
          icon:'right',
          fn:() => void runBrowserAction({ action:'close_tabs', conversationId:convId, tabIds:rightIds, keepTabId:active.tabId }, { refreshPreview:true }),
        }] : []),
      ];
      openMenu(el, items, {
        align:'right',
        className:'lb-tab-menu',
        resolveAnchor:() => {
          if (el.isConnected) return el;
          const escConv = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(convId) : convId;
          return $(`.lb-tabbar [data-act="browser-tab-list"][data-conv="${escConv}"]`);
        },
      });
      syncDesktopBrowserHostNow();
    };
    const tabAction = (el, action, extra = {}) => {
      const convId = el.dataset.conv || currentLineBrowserId(), tabId = el.dataset.tab || activeTabOf(windowFor(convId))?.tabId || '';
      if (!convId) return;
      void runBrowserAction({ action, conversationId:convId, ...(tabId ? { tabId } : {}), ...extra }, { refreshPreview:true }).catch(() => {});
    };
    ACT['browser-recent-open'] = el => { if (el.dataset.url) tabAction(el, 'navigate', { url:el.dataset.url }); };
    ACT['browser-recent-forget'] = el => {
      const url = el.dataset.url || '';
      if (!url) return;
      const drop = list => list && { ...list, items:list.items.filter(item => item.url !== url) };
      BROWSER_UI.recent = drop(BROWSER_UI.recent);
      BROWSER_UI.history = drop(BROWSER_UI.history);
      paintBrowserPane();
      void browserRequest({ action:'forget_recent', url }).catch(error => { if (typeof toast === 'function') toast(error.message); });
    };
    ACT['browser-recent-clear'] = () => {
      BROWSER_UI.recent = { items:[], at:Date.now() };
      BROWSER_UI.history = { items:[], at:Date.now() };
      paintBrowserPane();
      void browserRequest({ action:'clear_recent' }).catch(error => { if (typeof toast === 'function') toast(error.message); });
    };
    ACT['browser-switch-tab'] = el => { if (el.dataset.tab) tabAction(el, 'switch_tab', { tabId:el.dataset.tab }); };
    ACT['browser-close-tab'] = el => { if (el.dataset.tab) tabAction(el, 'close_tab', { tabId:el.dataset.tab }); };
    ACT['browser-back'] = el => tabAction(el, 'back');
    ACT['browser-forward'] = el => tabAction(el, 'forward');
    ACT['browser-reload'] = el => tabAction(el, 'reload');
    ACT['browser-pause'] = el => void runBrowserAction({ action:'pause', conversationId:el.dataset.conv }).catch(() => {});
    ACT['browser-resume'] = el => void runBrowserAction({ action:'resume', conversationId:el.dataset.conv }).catch(() => {});
    ACT['browser-dismiss-handover'] = el => void runBrowserAction({ action:'dismiss_hand_over', conversationId:el.dataset.conv, tabId:el.dataset.tab }).catch(() => {});
    ACT['browser-continue'] = el => void runBrowserAction({ action:'complete_user_wait', conversationId:el.dataset.conv }).catch(() => {});
    ACT['browser-dialog'] = el => tabAction(el, 'handle_dialog', { accept:el.dataset.accept === '1' });
    ACT['browser-open-external'] = el => {
      const convId = el.dataset.conv || currentLineBrowserId();
      const win = windowFor(convId);
      const url = el.dataset.url || (win?.authBlocked?.targetUrl) || (win?.url && win.url !== 'about:blank' ? win.url : '');
      if (!url || !/^https?:/i.test(url)) return;
      const browser = el.dataset.browser || preferredExternalBrowser().id;
      void runBrowserAction({ action:'open_external', browser, url }).catch(() => {});
    };
    ACT['browser-recover-auth'] = el => tabAction(el, 'recover_auth', { url:el.dataset.url || '' });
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
      const activeId = activeTabOf(win)?.tabId || '';
      const items = [
        ...(hasDesktopBridge() ? [{ label:'Toggle DevTools', icon:'code', fn:() => void runBrowserAction({ action:'devtools', conversationId:convId, ...(activeId ? { tabId:activeId } : {}) }).catch(() => {}) }] : []),
        {
          label:win.incognito ? 'Switch to Shared Browser' : 'Switch to Incognito (无痕)',
          icon:win.incognito ? 'liveWeb' : 'incognito',
          fn:() => void runBrowserAction({ action:'open', conversationId:convId, incognito:!win.incognito, replace:true, url:curUrl }, { openPane:true, refreshPreview:true }),
        },
        ...(curUrl && /^https?:/i.test(curUrl) ? [{
          label:`Open page in ${ext.fullName}`,
          icon:'arrow',
          fn:() => void runBrowserAction({ action:'open_external', browser:ext.id, url:curUrl }),
        }] : []),
        ...(otherLiveTabs > 0 ? [{
          label:`Sleep ${otherLiveTabs} inactive tab${otherLiveTabs === 1 ? '' : 's'} (save RAM)`,
          icon:'pause',
          fn:() => void runBrowserAction({ action:'sleep_others', conversationId:convId }),
        }] : []),
        { sep:true },
        ...externalIncognitoMenuItems(curUrl),
        { sep:true },
        {
          label:'Clear shared logins & cookies',
          icon:'trash',
          fn:() => void runBrowserAction({ action:'clear_profile' }),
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
        fn:() => void runBrowserAction({ action:'clear_profile' }),
      });
      if (openWins.length) {
        items.push({
          label:`Close all (${openWins.length})`,
          icon:'x',
          fn:async () => {
            for (const w of [...openWins]) await runBrowserAction({ action:'close_window', conversationId:w.conversationId }, { quiet:true }).catch(() => {});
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
    if (!hasDesktopBridge() && !BROWSER_UI.resizeObs && !BROWSER_UI.stripObs && !BROWSER_UI.panelObs && !BROWSER_UI.still) return;
    BROWSER_UI.resizeObs?.disconnect();
    BROWSER_UI.resizeObs = null;
    BROWSER_UI.stripObs?.disconnect();
    BROWSER_UI.stripObs = null;
    BROWSER_UI.panelObs?.disconnect();
    BROWSER_UI.panelObs = null;
    clearStillPicture();
    syncDesktopBrowserHostNow();
  }

  // Only pages on other sites: PenEcho's own pages keep their in-app handling.
  function paneLinkUrl(href) {
    try {
      const url = new URL(href, location.href);
      return /^https?:$/.test(url.protocol) && url.origin !== location.origin ? url.href : '';
    } catch { return ''; }
  }

  function openUrlInPane(convId, url) {
    BROWSER_UI.userCollapsed.delete(convId);
    BROWSER_UI.paneOpen.set(convId, true);
    const body = windowFor(convId)
      ? { action:'new_tab', conversationId:convId, url }
      : { action:'open', conversationId:convId, incognito:false, url };
    void runBrowserAction(body, { openPane:true, refreshPreview:true }).catch(() => {});
  }

  function openTabContextMenu(tabEl, point = null) {
    const convId = tabEl.dataset.conv || currentLineBrowserId();
    const tabId = tabEl.dataset.tab || '';
    const win = windowFor(convId);
    if (!convId || !tabId || !win || typeof openMenu !== 'function') return;
    const tabs = win.tabs || [];
    const index = tabs.findIndex(t => t.tabId === tabId);
    if (index < 0) return;
    const tab = tabs[index];
    const otherIds = tabs.filter(t => t.tabId !== tabId).map(t => t.tabId);
    const rightIds = tabs.slice(index + 1).map(t => t.tabId);
    const canReload = Boolean(tab.url && tab.url !== 'about:blank');
    const canDuplicate = Boolean(tab.url && /^https?:/i.test(tab.url));
    const items = [
      ...(canReload ? [{
        label:'Reload',
        icon:'retry',
        fn:() => void runBrowserAction({ action:'reload', conversationId:convId, tabId }, { refreshPreview:true }).catch(() => {}),
      }] : []),
      ...(canDuplicate ? [{
        label:'Duplicate tab',
        icon:'plus',
        fn:() => void runBrowserAction({ action:'new_tab', conversationId:convId, url:tab.url }, { refreshPreview:true }).catch(() => {}),
      }] : []),
      ...(canReload || canDuplicate ? [{ sep:true }] : []),
      {
        label:'Close tab',
        icon:'x',
        fn:() => void runBrowserAction({ action:'close_tab', conversationId:convId, tabId }, { refreshPreview:true }).catch(() => {}),
      },
      {
        label:'Close other tabs',
        icon:'x',
        disabled:!otherIds.length,
        fn:() => void runBrowserAction({ action:'close_tabs', conversationId:convId, tabIds:otherIds, keepTabId:tabId }, { refreshPreview:true }).catch(() => {}),
      },
      {
        label:'Close tabs to the right',
        icon:'right',
        disabled:!rightIds.length,
        fn:() => void runBrowserAction({ action:'close_tabs', conversationId:convId, tabIds:rightIds, keepTabId:tabId }, { refreshPreview:true }).catch(() => {}),
      },
    ];
    openMenu(tabEl, items, {
      className:'lb-tab-menu',
      point,
      resolveAnchor:() => {
        if (tabEl.isConnected) return tabEl;
        const esc = v => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(v) : v);
        return $(`.lb-tabbar .lb-tab[data-conv="${esc(convId)}"][data-tab="${esc(tabId)}"]`);
      },
    });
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
    document.addEventListener('pointerdown', e => {
      if (e.button === 0 && e.target?.closest?.('#lpBrowser [data-act]')) BROWSER_UI.pressedAt = Date.now();
    }, true);
    // Let go after the click has run, so the click still finds the button it was pressed on.
    const release = () => {
      if (!BROWSER_UI.pressedAt) return;
      setTimeout(() => {
        BROWSER_UI.pressedAt = 0;
        if (BROWSER_UI.paintHeld) { BROWSER_UI.paintHeld = false; paintBrowserPane(); }
      }, 0);
    };
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    window.addEventListener('penecho:browser-focus', release);
    // Right-clicking a browser tab opens tab actions (Close, Close other tabs, Close tabs to the right);
    // right-clicking the icon-only browser trigger opens Incognito / Chrome / Edge options without taking header width.
    document.addEventListener('contextmenu', e => {
      const tabEl = e.target?.closest?.('.lb-tab[data-tab]');
      if (tabEl) {
        e.preventDefault();
        openTabContextMenu(tabEl, { x:e.clientX, y:e.clientY });
        return;
      }
      const btn = e.target?.closest?.('.lb-icon-btn');
      if (!btn || typeof ACT === 'undefined' || !ACT['browser-open-menu']) return;
      e.preventDefault();
      ACT['browser-open-menu'](btn);
    });
    // A web link in a Line, the orchestrator or the New line page opens in that conversation's side browser.
    // Cmd/Ctrl/Shift-click and links elsewhere keep opening the default browser; PenEcho CLI in a web browser opens a new tab.
    document.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target?.closest?.('a[href]');
      if (!link || link.dataset.act || link.hasAttribute('download')) return;
      const url = paneLinkUrl(link.href);
      const convId = url && browserApiAvailable() ? currentLineBrowserId() : '';
      if (!convId) return;
      e.preventDefault();
      openUrlInPane(convId, url);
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
    window.addEventListener('resize', () => { BROWSER_UI.lastSyncSig = ''; scheduleDesktopSync(); });
    window.addEventListener('penecho:page-scale-change', () => {
      BROWSER_UI.lastSyncSig = '';
      scheduleDesktopSync();
      clearTimeout(BROWSER_UI.scaleSyncTimer);
      BROWSER_UI.scaleSyncTimer = setTimeout(() => { BROWSER_UI.lastSyncSig = ''; scheduleDesktopSync(); }, 80);
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) BROWSER_UI.lastSyncSig = '';
      scheduleDesktopSync();
    });
    document.addEventListener('transitionend', e => {
      const host = browserHostEl();
      if (host && (e.target === host || e.target?.id === 'lpSide' || e.target?.id === 'lpBrowser')) scheduleDesktopSync();
    }, true);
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
        BROWSER_UI.focusUrl = { convId, until:Date.now() + 4000 };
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

  function applyTransferUi(fromId, toId) {
    BROWSER_UI.paneOpen.delete(fromId);
    BROWSER_UI.userCollapsed.delete(fromId);
    BROWSER_UI.seenWindows.delete(fromId);
    BROWSER_UI.userCollapsed.delete(toId);
    BROWSER_UI.paneOpen.set(toId, true);
    BROWSER_UI.seenWindows.add(toId);
    BROWSER_UI.lastSyncSig = '';
    paintBrowserUI();
    void refreshBrowserState({ quiet:true });
  }

  async function moveOrchestratorBrowserToQuickLine(fromId) {
    const toId = quickLineBrowserId();
    if (!browserApiAvailable() || !windowFor(fromId) || windowFor(toId)) return null;
    const res = await runBrowserAction({ action:'transfer', fromConversationId:fromId, toConversationId:toId }, { quiet:true }).catch(() => null);
    if (!res?.transferred) return res || null;
    applyTransferUi(fromId, toId);
    return res;
  }

  async function moveQuickLineBrowserToLine(projectId, lineSlug) {
    if (!browserApiAvailable() || !projectId || !lineSlug) return null;
    const fromId = quickLineBrowserId();
    const toId = `${projectId}/${lineSlug}`;
    if (!windowFor(fromId)) return null;
    const res = await runBrowserAction({ action:'transfer', fromConversationId:fromId, toConversationId:toId }, { quiet:true });
    if (!res?.transferred) return res || null;
    applyTransferUi(fromId, toId);
    return res;
  }

  function onOrchestratorBrowserTransferred(projectId, lineSlug, fromId = `${projectId}/orchestrator`) {
    if (!browserApiAvailable() || !projectId || !lineSlug) return;
    applyTransferUi(fromId, `${projectId}/${lineSlug}`);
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
    suggestMatches,
    inlineCompletion,
    resolveTyped,
    widthBounds:browserWidthBounds,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootEmbeddedBrowserUI, { once:true });
    else bootEmbeddedBrowserUI();
  }
})();
