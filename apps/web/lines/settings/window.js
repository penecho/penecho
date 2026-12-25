// The Settings window: opening, closing, its pages.
// ---------- The Settings window ----------
// Everything set once for all of PenEcho opens in one window over the page you are on, with a tab for each part, as the Canvas's
// settings did. Each tab keeps its own address, so links made before the window still land on the right tab.
const SETTINGS_PAGES = new Set(['agents', 'providers', 'settings', 'archived', 'setup']);
const settingsUp = () => SETTINGS_PAGES.has(S.shelfPage);
// The tabs, each in its group. A workflow's steps say so in the window's header.
const SYS_GROUPS = [['agents', 'Project agents'], ['canvas', 'Canvas'], ['integrations', 'Integrations'], ['app', 'App']];
const SYS_TABS = [
  { id:'setup', label:'Local providers', icon:'setLocalProviders', page:'setup', hash:'#setup', group:'agents', domain:'Project agents · Step 1' },
  { id:'agents', label:'Preset agents', icon:'setAgents', page:'agents', sub:'agents', hash:'#agents', group:'agents', domain:'Project agents · Step 2' },
  { id:'models', label:'Models', icon:'stats', page:'settings', sub:'models', hash:'#settings/models', group:'agents', domain:'Project agents · Step 3' },
  { id:'workflows', label:'Workflows', icon:'setWorkflows', page:'settings', sub:'workflows', hash:'#settings/workflows', group:'agents', domain:'Project agents · Step 4' },
  { id:'autopilot', label:'Autopilot', icon:'orchestrate', page:'settings', sub:'autopilot', hash:'#settings/autopilot', local:true, group:'agents', domain:'Project agents · Step 5' },
  { id:'providers', label:'API providers', icon:'setProviders', page:'providers', hash:'#providers', group:'canvas', domain:'Canvas AI · Step 1' },
  { id:'canvas-ai', label:'Canvas AI', icon:'setCanvasAi', page:'agents', sub:'canvas', hash:'#agents/canvas', group:'canvas', domain:'Canvas AI · Step 2' },
  { id:'canvas', label:'View', title:'Canvas view', icon:'navCanvases', page:'settings', sub:'canvas', hash:'#settings/canvas', group:'canvas', domain:'Canvas' },
  { id:'shortcuts', label:'Shortcuts', title:'Keyboard shortcuts', icon:'setShortcuts', page:'settings', sub:'shortcuts', hash:'#settings/shortcuts', group:'canvas', domain:'Canvas' },
  { id:'apps', label:'MCP', icon:'setMcp', page:'agents', sub:'apps', hash:'#agents/apps', group:'integrations', domain:'External integration' },
  { id:'plugins', label:'Plugins', icon:'plugin', page:'settings', sub:'plugins', hash:'#settings/plugins', local:true, group:'integrations', domain:'' },
  { id:'general', label:'General', icon:'setGeneral', page:'settings', sub:'general', hash:'#settings/general', group:'app', domain:'App' },
  // penecho.ai's dashboard keeps its own projects, so there is nothing archived to list there.
  { id:'archived', label:'Archived', icon:'navArchive', page:'archived', hash:'#archived', local:true, group:'app', domain:'App' },
];
const sysTabs = () => SYS_TABS.filter(t => !(t.local && typeof HOSTED !== 'undefined' && HOSTED));
const sysTab = id => SYS_TABS.find(t => t.id === id) || SYS_TABS.find(t => t.id === 'agents');
// The tab on show, from the page and its section.
function sysTabNow() {
  if (S.shelfPage === 'setup') return 'setup';
  if (S.shelfPage === 'agents') return SET.agentsTab === 'canvas' ? 'canvas-ai' : SET.agentsTab === 'apps' ? 'apps' : 'agents';
  if (S.shelfPage === 'settings') return SET.tab === 'general' ? 'general' : SET.tab === 'shortcuts' ? 'shortcuts' : SET.tab === 'models' ? 'models' : SET.tab === 'workflows' ? 'workflows' : SET.tab === 'autopilot' ? 'autopilot' : SET.tab === 'plugins' ? 'plugins' : 'canvas';
  return S.shelfPage === 'archived' ? 'archived' : 'providers';
}
// Where the gear opens: Local providers while a CLI needs a fix or no preset is saved yet, else Preset agents. penecho.ai has no CLIs to check.
function defaultSettingsTab() {
  if (typeof HOSTED !== 'undefined' && HOSTED) return 'agents';
  return (S.agentCheck?.problems || 0) > 0 || (S.presets && !(S.presets.presets || []).some(p => !p.auto)) ? 'setup' : 'agents';
}
// Opening keeps the page beneath as it is (New project too). Moving between tabs replaces the address, so Back closes the window.
function openSettings(id, { replace = false, sub = '' } = {}) {
  const t = sysTab(id), was = settingsUp(), hash = t.id === 'agents' && sub === 'prices' ? AGENTS_PRICES : t.id === 'agents' && sub === 'limits' ? AGENTS_LIMITS : t.hash;
  if (t.id === 'agents' || t.id === 'setup') dismissRailSettingsBadge();
  if (t.id === 'archived') markArchivedBadgeSeen();
  if (typeof EMBED !== 'undefined' && EMBED) {
    if (typeof renderRail === 'function') renderRail();
    closeSwitcher?.();
    embedTell({ leave:`/projects.html${hash}` });
    return;
  }
  // Inside PenEcho Cloud's One Window dashboard shell, delegate to the single top-level Settings dialog
  // so Settings opens over the entire workspace (including live Canvases) without closing or reloading.
  if (typeof HOSTED !== 'undefined' && HOSTED && !HOSTED.shared && typeof window !== 'undefined' && window.parent && window.parent !== window && typeof hostedTell === 'function') {
    closeSwitcher?.();
    const cloudTab = t.id === 'apps' ? 'connections' : t.id === 'setup' ? 'agents' : t.id;
    hostedTell({ openSettings: cloudTab });
    return;
  }
  SET.canvasAiSaved = '';
  SET.shortcutRecording = '';
  closeSwitcher?.();
  if (!was) { SET.pushed = !replace && location.hash !== hash; SET.from = document.activeElement; }
  S.shelfPage = t.page;
  if (t.page === 'agents') SET.agentsTab = sub || t.sub;
  if (t.page === 'settings') SET.tab = t.sub;
  S.hashWrite = hash;
  if (location.hash !== hash) {
    if (was || replace) history.replaceState(null, '', hash);
    else location.hash = hash;
  }
  if (typeof hostedAddress === 'function') hostedAddress();
  render();
}
const SETTINGS_TAB_IDS = new Set(['setup', 'agents', 'models', 'workflows', 'autopilot', 'plugins', 'providers', 'canvas-ai', 'apps', 'canvas', 'shortcuts', 'general', 'archived']);
function openSettingsTab(tab, { replace = false } = {}) {
  openSettings(!tab ? defaultSettingsTab() : SETTINGS_TAB_IDS.has(tab) ? tab : 'agents', { replace });
}
function openProviders() { openSettings('providers'); }
const agentsHashFor = tab => tab === 'canvas' || tab === 'apps' ? `#agents/${tab}` : '#agents';
function openAgents(tab = 'agents') { openSettings(tab === 'canvas' || tab === 'canvas-ai' ? 'canvas-ai' : tab === 'apps' ? 'apps' : 'agents'); }
ACT['open-settings'] = () => openSettings(defaultSettingsTab());
ACT['open-providers'] = () => openProviders();
ACT['open-agents'] = () => openAgents();
ACT['open-canvas-settings'] = () => openSettings('canvas');
ACT['open-feedback'] = () => {
  if (typeof HOSTED !== 'undefined' && HOSTED && typeof hostedGo === 'function') { hostedGo('/dashboard.html#feedback'); return; }
  window.open(FEEDBACK_URL, '_blank', 'noopener,noreferrer');
};
ACT['settings-tab'] = el => openSettings(el.dataset.tab);
ACT['settings-close'] = () => closeSettings();
function navigateSettingsReturn(url) {
  if (typeof HOSTED !== 'undefined' && HOSTED && typeof hostedGo === 'function') {
    try {
      const resolved = new URL(url, location.href);
      if (resolved.origin === location.origin) {
        hostedGo(resolved.pathname + resolved.search + resolved.hash);
        return;
      }
    } catch { /* Fall back below. */ }
  }
  location.assign(url);
}
// Closing shows the page beneath at once. A window opened from here steps Back over its own address; one opened by its
// address alone (the Canvas's settings link) goes back to where that came from.
function closeSettings() {
  if (!settingsUp()) return;
  SET.shortcutRecording = '';
  const ret = settingsReturnInfo(), pushed = SET.pushed, from = SET.from;
  try { sessionStorage.removeItem(SETTINGS_RETURN_KEY); } catch { /* Nothing to forget. */ }
  if (window.PenEchoCanvasShell?.active) {
    Object.assign(SET, { pushed:false, from:null, form:null, key:null, canvasAiSaved:'' });
    S.shelfPage = false;
    dropSettingsModal();
    window.PenEchoCanvasShell.onSettingsClosed(pushed);
    renderRail();
    return;
  }
  if (!pushed && ret?.url) {
    if (window.PenEchoCanvasShell?.enabled?.() && window.PenEchoCanvasShell.parseCanvasUrl(ret.url)) {
      Object.assign(SET, { pushed:false, from:null, form:null, key:null, canvasAiSaved:'' });
      S.shelfPage = false;
      dropSettingsModal();
      void window.PenEchoCanvasShell.open(ret.url, { replaceHistory:true });
      return;
    }
    navigateSettingsReturn(ret.url);
    return;
  }
  Object.assign(SET, { pushed:false, from:null, form:null, key:null, canvasAiSaved:'' });
  S.shelfPage = false;
  const h = S.newPage ? '#new' : S.quickStart ? (typeof quickStartHashFor === 'function' ? quickStartHashFor() : '#start') : S.cur ? `#${routeToHash(S.route)}` : '';
  S.hashWrite = h;
  if (pushed) history.back();
  else history.replaceState(null, '', h || `${location.pathname}${location.search}`);
  render();
  if (!pushed && typeof hostedAddress === 'function') hostedAddress();
  if (from?.isConnected) from.focus({ preventScroll:true });
}

function settingsReturnInfo() {
  try {
    const raw = sessionStorage.getItem(SETTINGS_RETURN_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const url = String(data?.url || '').trim();
    if (!url || (!(url.startsWith('/') && !url.startsWith('//')) && !url.startsWith('index.html') && !url.startsWith('?'))) return null;
    return { url, label: String(data?.label || 'Canvas').trim() || 'Canvas' };
  } catch { return null; }
}
ACT['settings-return'] = () => {
  if (window.PenEchoCanvasShell?.active) { closeSettings(); return; }
  const ret = settingsReturnInfo();
  try { sessionStorage.removeItem(SETTINGS_RETURN_KEY); } catch {}
  if (ret?.url) {
    if (window.PenEchoCanvasShell?.enabled?.() && window.PenEchoCanvasShell.parseCanvasUrl(ret.url)) {
      Object.assign(SET, { pushed:false, from:null, form:null, key:null, canvasAiSaved:'' });
      S.shelfPage = false;
      dropSettingsModal();
      void window.PenEchoCanvasShell.open(ret.url, { replaceHistory:true });
      return;
    }
    navigateSettingsReturn(ret.url);
  }
};

function lsGet(key, fallback = '') { try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; } }
function lsSet(key, val) { try { localStorage.setItem(key, String(val)); } catch (error) { toast(error.message); } }
function penIntelRead() {
  try { return { gestures:true, stepCheck:true, ...JSON.parse(lsGet('penecho-pen-intelligence', '{}') || '{}') }; }
  catch { return { gestures:true, stepCheck:true }; }
}
function penIntelWrite(field, value) {
  const next = { ...penIntelRead(), [field]: Boolean(value) };
  lsSet('penecho-pen-intelligence', JSON.stringify(next));
}
const sysSwitchRowHTML = (id, title, sub, checked, attr, extra = '') =>
  `<div class="sys-row sys-pref-row"><div class="sys-text"><strong id="${id}Lbl">${title}</strong>${sub ? `<small>${sub}</small>` : ''}</div><div class="sys-acts">${extra}<button type="button" id="${id}" class="sys-switch ${checked ? 'on' : ''}" role="switch" aria-checked="${checked}" aria-labelledby="${id}Lbl" ${attr}><span class="sys-switch-thumb" aria-hidden="true"></span></button></div></div>`;
