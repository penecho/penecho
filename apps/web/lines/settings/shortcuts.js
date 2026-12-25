// The Canvas's keyboard shortcuts.
// ---------- Canvas keyboard shortcuts (shared with apps/web/canvas/app/keyboard-shortcuts.js) ----------
const SHORTCUT_KEY = 'penecho-keyboard-shortcuts-v1';
const SHORTCUT_MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');
const SHORTCUT_RESERVED = new Set(['Mod+c', 'Mod+v', 'Mod+x', 'Mod+a', 'Mod+r', 'Mod+w', 'Mod+t', 'Mod+l', 'Mod+p', 'Mod+q', 'Mod+m', 'Mod+h', 'Mod+n', 'Mod+Shift+r', 'Mod+Alt+i', 'Mod+Shift+i', 'Mod+Shift+c']);
const SHORTCUT_COMMANDS = [
  ...(typeof window !== 'undefined' && window.penechoDesktop ? [{ id:'new-canvas', group:'workspace', label:'New canvas', help:'Start a blank canvas.', def:'Mod+n' }] : []),
  { id:'pen-tool', group:'essential', label:'Pen', help:'Switch back to the pen tool.', def:'p' },
  { id:'search-work', group:'essential', label:'Search work', help:'Jump to your canvases, notes, or tasks.', def:'Mod+k' },
  { id:'save-canvas', group:'essential', label:'Save canvas', help:'Save the active canvas now.', def:'Mod+s' },
  { id:'undo', group:'essential', label:'Undo', help:'Undo the last change on the canvas.', def:'Mod+z' },
  { id:'redo', group:'essential', label:'Redo', help:'Redo an undone canvas change.', def:'Mod+Shift+z' },
  { id:'canvas-library', group:'workspace', label:'Canvas library', help:'Open saved canvases.', def:'Mod+o' },
  { id:'notes-library', group:'workspace', label:'Notes library', help:'Toggle notes and cards.', def:'Mod+Shift+e' },
  { id:'toggle-fullscreen', group:'workspace', label:'Full screen', help:'Toggle presentation / full screen mode.', def:'Mod+Shift+f' },
  { id:'open-settings', group:'workspace', label:'Settings', help:'Open or close Settings.', def:'Mod+,' },
];
const SHORTCUT_GROUPS = [['essential', 'Essential'], ['workspace', 'Workspace']];
function shortcutNormalizeKey(raw) {
  if (!raw || ['Control', 'Meta', 'Shift', 'Alt', 'AltGraph', 'Dead', 'Process', 'Unidentified'].includes(raw)) return '';
  if (raw === ' ') return 'Space';
  if (raw.length === 1) return raw.toLowerCase();
  return /^(?:F(?:[1-9]|1[0-2])|Arrow(?:Up|Down|Left|Right)|Enter|Tab|Escape|Backspace|Delete|Home|End|PageUp|PageDown)$/.test(raw) ? raw : '';
}
function shortcutChordFromEvent(e) {
  const key = shortcutNormalizeKey(e.key);
  if (!key) return '';
  const mods = [];
  if (SHORTCUT_MAC ? e.metaKey : e.ctrlKey) mods.push('Mod');
  if (SHORTCUT_MAC ? e.ctrlKey : e.metaKey) return '';
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && (mods.length || key.length > 1)) mods.push('Shift');
  return [...mods, key].join('+');
}
function shortcutAllowed(chord) {
  if (!chord || SHORTCUT_RESERVED.has(chord)) return false;
  const parts = chord.split('+'), key = parts.at(-1), hasMod = parts.includes('Mod') || parts.includes('Alt');
  if (!hasMod) return /^[a-z0-9]$/.test(key);
  return !['Escape', 'Tab', 'Enter', 'Backspace', 'Delete'].includes(key);
}
function shortcutDisplay(chord) {
  if (!chord) return 'Not set';
  const map = SHORTCUT_MAC ? { Mod:'⌘', Shift:'⇧', Alt:'⌥', Space:'Space' } : { Mod:'Ctrl', Shift:'Shift', Alt:'Alt', Space:'Space' };
  const parts = chord.split('+').map(p => map[p] || (p.length === 1 ? p.toUpperCase() : p));
  return SHORTCUT_MAC ? parts.join('') : parts.join('+');
}
function loadShortcuts() {
  const bindings = Object.fromEntries(SHORTCUT_COMMANDS.map(c => [c.id, c.def]));
  try {
    const raw = JSON.parse(lsGet(SHORTCUT_KEY, '{}') || '{}');
    if (raw && typeof raw === 'object') {
      for (const c of SHORTCUT_COMMANDS) {
        if (raw[c.id] === '') bindings[c.id] = '';
        else if (typeof raw[c.id] === 'string' && shortcutAllowed(raw[c.id])) bindings[c.id] = raw[c.id];
      }
    }
  } catch {}
  return bindings;
}
function saveShortcuts(bindings) {
  const overrides = {};
  for (const c of SHORTCUT_COMMANDS) if (bindings[c.id] !== c.def) overrides[c.id] = bindings[c.id];
  try {
    if (Object.keys(overrides).length) localStorage.setItem(SHORTCUT_KEY, JSON.stringify(overrides));
    else localStorage.removeItem(SHORTCUT_KEY);
  } catch (error) { toast(error.message); }
  notifyCanvasSettingsChanged();
}
function shortcutsSectionHTML() {
  const bindings = loadShortcuts(), rec = SET.shortcutRecording || '', status = SET.shortcutStatus;
  const hasCustom = SHORTCUT_COMMANDS.some(c => bindings[c.id] !== c.def);
  const groups = SHORTCUT_GROUPS.map(([gid, title]) => {
    const rows = SHORTCUT_COMMANDS.filter(c => c.group === gid).map(c => {
      const chord = bindings[c.id] || '', isRec = rec === c.id, changed = chord !== c.def;
      return `<div class="sys-row sys-pref-row"><div class="sys-text"><strong>${esc(c.label)}</strong><small>${esc(c.help)}</small></div><div class="sys-acts"><button type="button" class="sys-shortcut-key" data-shortcut-edit="${esc(c.id)}" data-recording="${isRec}" data-unset="${!chord && !isRec}" aria-label="Change shortcut for ${esc(c.label)}">${esc(isRec ? 'Press keys…' : shortcutDisplay(chord))}</button>${changed ? `<button type="button" class="link" data-shortcut-reset="${esc(c.id)}">Reset</button>` : ''}</div></div>`;
    }).join('');
    return `<section class="sys-sec" aria-labelledby="sysSc-${gid}"><header class="sys-head"><div><h2 id="sysSc-${gid}">${esc(title)}</h2></div>${gid === 'essential' ? `<button type="button" class="btn sm" data-act="shortcuts-reset-all" ${hasCustom ? '' : 'disabled'}>Reset all</button>` : ''}</header><div class="shelf-list">${rows}</div></section>`;
  }).join('');
  return `<div class="sys-notice"><p>Select a command, then press the key combination you want to use. Press <code>Esc</code> to cancel, or <code>Backspace</code> / <code>Delete</code> to clear.</p></div>${status?.text ? `<p class="sys-shortcut-status ${status.tone === 'error' ? 'is-error' : status.tone === 'success' ? 'is-success' : ''}" role="status">${esc(status.text)}</p>` : ''}${groups}`;
}
ACT['shortcuts-reset-all'] = () => {
  const bindings = Object.fromEntries(SHORTCUT_COMMANDS.map(c => [c.id, c.def]));
  SET.shortcutRecording = '';
  SET.shortcutStatus = { text:'All shortcuts reset to defaults.', tone:'success' };
  saveShortcuts(bindings);
  settingsRender();
};

async function loadMcpStatus() {
  SET.mcpAsked = true;
  if (!S.thisComputer) { SET.mcp = null; SET.mcpError = ''; return; }
  try {
    const r = await fetch('/api/mcp/status?inspectClients=1', { method:'POST', credentials:'same-origin', cache:'no-store', headers:{ 'content-type':'application/json', accept:'application/json' }, body:'{}' });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(data?.error?.message || 'Could not load MCP status.');
    SET.mcp = data; SET.mcpError = '';
  } catch (error) { SET.mcpError = error.message; }
  if (S.shelfPage === 'agents' && SET.agentsTab === 'apps') settingsRender();
}
async function configureMcpClient(client) {
  SET.mcpBusy = true; settingsRender();
  try {
    const r = await fetch('/api/mcp/configure', { method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json', accept:'application/json' }, body:JSON.stringify({ client }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.message || data?.message || 'Could not configure client.');
    await loadMcpStatus();
  } catch (error) { toast(error.message); }
  SET.mcpBusy = false; settingsRender();
}
ACT['mcp-configure'] = el => configureMcpClient(el.dataset.client);
ACT['mcp-copy-url'] = () => { const url = SET.mcp?.http?.initialUrl; if (url) copyText(url, 'Copied MCP URL.'); };
ACT['mcp-copy-config'] = () => {
  if (!SET.mcp?.config) return;
  copyText(JSON.stringify({ mcpServers:{ penecho:SET.mcp.config } }, null, 2), 'Copied MCP configuration JSON.');
};
ACT['mcp-recheck'] = () => { SET.mcpAsked = false; loadMcpStatus(); };

function appsSectionHTML() {
  if (!SET.mcpAsked) loadMcpStatus();
  const keepAwake = lsGet('penecho-mcp-keep-awake', 'false') === 'true';
  const scope = '<div class="sys-notice"><p><strong>Separate external integration:</strong> MCP lets outside AI apps connect <em>into</em> PenEcho to read and draw on Canvases you opt in. It does not require Canvas AI API keys or Project Agent presets.</p></div>';
  const optIn = '<p class="sys-note">Per-Canvas access is always opt-in: turn on or pause MCP directly from any Canvas’s top bar.</p>';
  if (!S.thisComputer) {
    return `${scope}<section class="sys-sec" aria-labelledby="sysApps">
      <header class="sys-head"><div><h2 id="sysApps">MCP</h2><p class="sys-sub">Let Claude, ChatGPT, or another MCP client draw directly on your Canvases.</p></div></header>
      <div class="shelf-list">
        <div class="sys-row"><span class="sys-mark is-mcp">${ic('setMcp', 15)}</span><span class="sys-text"><strong>Connect via MCP</strong><small>Open a Canvas and turn on MCP from its top bar, or configure local desktop clients from PenEcho on your computer.</small></span></div>
        ${sysSwitchRowHTML('prefKeepAwake', 'Keep awake while MCP is connected', 'Prevent display sleep during live MCP drawing sessions.', keepAwake, 'data-canvas-toggle="keepAwake"')}
      </div>
    </section>`;
  }
  const m = SET.mcp, url = m?.http?.initialUrl || '', clients = m?.configuredClients || {}, busy = SET.mcpBusy ? 'disabled' : '';
  const claudeOk = Boolean(clients?.claude?.configured || clients?.claudeDesktop?.configured);
  const codexOk = Boolean(clients?.codex?.configured);
  const live = m?.connectedCanvases || 0;
  const mark = (mono, color) => `<span class="av" style="--av:${color};--s:28px" aria-hidden="true">${mono}</span>`;
  const client = (id, mono, color, name, sub, ok) => `<div class="sys-row">${mark(mono, color)}<span class="sys-text"><strong><span>${name}</span>${ok ? '<span class="kind-tag is-green">Configured</span>' : ''}</strong><small>${sub}</small></span>
    <span class="sys-acts"><button type="button" class="btn sm ${ok ? '' : 'soft-accent'}" data-act="mcp-configure" data-client="${id}" ${busy}>${ok ? 'Reconfigure' : `Configure ${id === 'codex' ? 'Codex' : 'Claude'}`}</button></span></div>`;
  return `${scope}<section class="sys-sec" aria-labelledby="sysApps">
    <header class="sys-head"><div><h2 id="sysApps">Local MCP bridge</h2></div><button type="button" class="btn sm" data-act="mcp-recheck">${SET.mcpError ? 'Retry' : 'Refresh'}</button></header>
    ${SET.mcpError ? `<p class="sys-note is-bad">${esc(SET.mcpError)}</p>` : ''}
    <div class="shelf-list">
      <div class="sys-row"><span class="sys-mark is-mcp">${ic('setMcp', 15)}</span><span class="sys-text"><strong><span>${m ? (live ? `Connected · ${live} Canvas${live === 1 ? '' : 'es'} live` : 'MCP ready') : 'Checking MCP bridge…'}</span>${m ? '<span class="kind-tag is-green">Listening</span>' : ''}</strong><small>${url ? `Endpoint <code>${esc(url)}</code>` : 'Local MCP service starts automatically when PenEcho runs.'}</small></span><span class="sys-acts">${url ? '<button type="button" class="btn sm" data-act="mcp-copy-url">Copy URL</button>' : ''}${m?.config ? '<button type="button" class="btn sm" data-act="mcp-copy-config">Copy JSON</button>' : ''}</span></div>
    </div>
  </section>
  ${m?.canConfigureLocalClients ? `<section class="sys-sec" aria-labelledby="sysMcpClients">
    <header class="sys-head"><div><h2 id="sysMcpClients">One-click external app setup</h2></div></header>
    <div class="shelf-list">
      ${client('claude', 'Cl', '#d97757', 'Claude Desktop &amp; Claude Code', 'Adds PenEcho MCP to Claude on this computer.', claudeOk)}
      ${client('codex', 'Cx', '#10a37f', 'Codex', 'Adds PenEcho MCP to Codex on this computer.', codexOk)}
    </div>
  </section>` : ''}
  <section class="sys-sec" aria-labelledby="sysMcpSession">
    <header class="sys-head"><div><h2 id="sysMcpSession">Session behavior</h2></div></header>
    <div class="shelf-list">${sysSwitchRowHTML('prefKeepAwake', 'Keep awake while MCP is connected', 'Stay awake while an external MCP client has a Canvas session open.', keepAwake, 'data-canvas-toggle="keepAwake"')}</div>
    ${optIn}
  </section>`;
}

ACT['canvas-grid'] = el => {
  const mode = el.dataset.grid || 'dots';
  if (mode === 'none') lsSet('penecho-grid', 'false');
  else { lsSet('penecho-grid', 'true'); lsSet('penecho-grid-style', mode === 'lines' ? 'lines' : 'dots'); }
  notifyCanvasSettingsChanged();
  settingsRender();
};
ACT['set-lang'] = el => {
  const lang = el.dataset.lang === 'zh' ? 'zh' : 'en';
  lsSet('penecho-language', lang);
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('penecho:languagechange', { detail:{ language:lang } }));
  }
  if (typeof window !== 'undefined') window.PenEchoCanvasShell?.syncSettings?.();
  if (typeof linesRefreshLanguage === 'function') linesRefreshLanguage();
  else { sysShown = {}; settingsRender(); }
};
ACT['set-scale'] = el => {
  const scale = Number(el.dataset.scale);
  if (window.PenEchoPageScale?.choices.includes(scale)) window.PenEchoPageScale.apply(scale);
};
if (typeof window !== 'undefined' && window.PenEchoPageScale) {
  window.addEventListener('penecho:page-scale-change', () => {
    if (!settingsUp() || sysTabNow() !== 'general') return;
    renderSettingsModal();
    // Touch browsers can finish the zoom reflow after the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const tab = $('#sysTab-general'), tabs = tab?.closest('.sysm-tabs');
      if (!tabs?.clientWidth || tabs.scrollWidth <= tabs.clientWidth) return;
      const item = tab.getBoundingClientRect(), strip = tabs.getBoundingClientRect();
      const overflow = Math.max(0, item.right - strip.right) + Math.min(0, item.left - strip.left);
      // Scroll offsets use layout pixels, while the rectangles include web page zoom.
      tabs.scrollLeft += overflow * tabs.clientWidth / strip.width;
    }));
  });
}

const CHANGELOG_URL = 'https://github.com/penecho/penecho/blob/main/CHANGELOG.md';
const FEEDBACK_URL = 'https://github.com/penecho/penecho/issues';
