// Painting Settings, and what a click, key or drag there does.
function sysBodyHTML(id) {
  if (id === 'setup') return installedSectionHTML();
  if (id === 'agents') {
    const tabs = (agentsHavePrices() || agentsHaveLimits()) ? '<div class="seg agents-tabs" id="agentsTabs" role="tablist" aria-label="Preset agents"></div>' : '';
    return `${agentsFlowStripHTML('agents')}${tabs}${agentsPricesUp() ? pricesHostHTML('settings') : agentsLimitsUp() ? agentsLimitsSectionHTML() : agentsSectionHTML()}`;
  }
  if (id === 'models') return modelsSettingsHTML();
  if (id === 'workflows') return workflowsSettingsHTML();
  if (id === 'autopilot') return autopilotSettingsHTML();
  if (id === 'plugins') return pluginsSettingsHTML();
  if (id === 'canvas-ai') return canvasAiSectionHTML();
  if (id === 'apps') return appsSectionHTML();
  if (id === 'providers') return penechoSectionHTML();
  if (id === 'shortcuts') return shortcutsSectionHTML();
  if (id === 'general') return generalSectionHTML();
  if (id === 'archived') return archivedProjectsHTML();
  return canvasSectionHTML();
}
// The tabs down the window's left side, in their groups. Local providers counts the problems that stop an agent working, Preset agents
// the presets saved, MCP the Canvases live, and Archived the newly archived projects until you open it.
function sysNavBadgeHTML(id) {
  if (id === 'setup') {
    const n = S.agentCheck?.problems || 0;
    return n ? `<em class="setup-count" title="${n} to fix">${n}</em>` : S.agentChecking ? '<em class="sys-nav-muted" title="Checking">…</em>' : '';
  }
  if (id === 'agents') { const n = savedPresetsCount(); return n ? `<em>${n}</em>` : ''; }
  if (id === 'apps') { const n = SET.mcp?.connectedCanvases || 0; return n > 0 ? `<em class="sys-nav-ok">${n} live</em>` : ''; }
  if (id === 'archived') { const n = archivedBadgeCount(); return n ? `<em>${n}</em>` : ''; }
  return '';
}
function sysNavHTML(now) {
  const tabs = sysTabs();
  return SYS_GROUPS.map(([group, label]) => {
    const list = tabs.filter(t => t.group === group);
    // The desktop app's Check for updates closes the App group: the Windows app shows no menu bar, so this is its way in.
    const more = group === 'app' && typeof desktopUpdateNavHTML === 'function' ? desktopUpdateNavHTML() : '';
    return list.length ? `<div class="sysm-group" role="presentation"><div class="sysm-group-label" aria-hidden="true">${label}</div>${list.map(t => `<button type="button" id="sysTab-${t.id}" role="tab" aria-selected="${t.id === now}" aria-controls="sysPanel" tabindex="${t.id === now ? 0 : -1}" data-act="settings-tab" data-tab="${t.id}"${t.title ? ` title="${t.title}"` : ''}>${ic(t.icon, 16)}<span>${t.label}</span>${sysNavBadgeHTML(t.id)}</button>`).join('')}${more}</div>` : '';
  }).join('');
}
// Drawn into a layer of its own over the page. Each part is written only when it changed, so a button you are on stays put,
// and a box you are typing in is not redrawn under you: the window catches up when you leave it.
let sysShown = {};
function resetSettingsCache() { sysShown = {}; }
function renderSettingsModal() {
  let host = document.getElementById('sysModal');
  const fresh = !host;
  if (fresh) {
    host = document.createElement('div');
    host.id = 'sysModal'; host.className = 'sysm-layer';
    host.innerHTML = `<div class="sysm-scrim" data-act="settings-close"></div><section class="sysm" role="dialog" aria-modal="true" aria-labelledby="sysmTitle">
      <nav class="sysm-nav"><h2 id="sysmTitle">Settings</h2><div class="sysm-tabs" role="tablist" aria-orientation="vertical" aria-labelledby="sysmTitle"></div></nav>
      <div class="sysm-main"><header class="sysm-head"><div class="sysm-back"></div><div class="sysm-title"><h3></h3><span class="sys-domain-tag"></span></div><button type="button" class="icon-btn sysm-x" data-act="settings-close" aria-label="Close settings" title="Close (Esc)">${ic('x', 18)}</button></header>
      <div class="sysm-body" id="sysPanel" role="tabpanel"></div></div></section>`;
    document.body.append(host);
    sysShown = {};
  }
  const now = sysTabNow(), t = sysTab(now), ret = settingsReturnInfo();
  if (now === 'agents' || now === 'setup') dismissRailSettingsBadge();
  if (now === 'archived') markArchivedBadgeSeen();
  // An older or shorter address (#settings/agents, #settings) takes the tab's own.
  const prices = agentsPricesUp(), limits = agentsLimitsUp(), hash = prices ? AGENTS_PRICES : limits ? AGENTS_LIMITS : t.hash, shown = prices ? 'prices' : limits ? 'limits' : now;
  if (location.hash !== hash) { S.hashWrite = hash; history.replaceState(null, '', hash); }
  const nav = sysNavHTML(now), body = sysBodyHTML(now), back = ret ? `<button type="button" class="sys-back" data-act="settings-return">${ic('left', 14)}<span>Back to ${esc(ret.label)}</span></button>` : '';
  document.title = `${t.title || t.label} · Settings · PenEcho`;
  const focusId = host.contains(document.activeElement) ? document.activeElement.id : '';
  if (sysShown.nav !== nav) $('.sysm-tabs', host).innerHTML = nav;
  if (sysShown.back !== back) $('.sysm-back', host).innerHTML = back;
  $('.sysm-head h3', host).textContent = t.title || t.label;
  $('.sysm-head .sys-domain-tag', host).textContent = t.domain || '';
  const panel = $('#sysPanel', host), moved = sysShown.tab !== shown;
  panel.setAttribute('aria-labelledby', `sysTab-${now}`);
  const typing = !moved && !SET.redraw && panel.querySelector('.sys-form')?.contains(document.activeElement);
  SET.redraw = false;
  if (!typing && (moved || sysShown.body !== body)) panel.innerHTML = body;
  const strip = $('#agentsTabs', panel), tabs = strip ? agentsTabsHTML() : '';
  if (strip && strip.dataset.h !== tabs) strip.innerHTML = strip.dataset.h = tabs;
  if (prices) paintPriceLists();
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) {
    linesTranslateTree(host);
    if (typeof linesTranslateTitle === 'function') document.title = linesTranslateTitle(document.title);
  }
  if (focusId && document.activeElement?.id !== focusId) document.getElementById(focusId)?.focus({ preventScroll:true });
  sysShown = { nav, back, body:typing ? sysShown.body : body, tab:shown };
  if (typing) return;
  // On a narrow screen the tabs are one row across the top: the one on show is scrolled into it.
  if (moved) $(`#sysTab-${now}`, host)?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
  if (moved) panel.scrollTop = 0;
  if (fresh) $(`#sysTab-${now}`, host)?.focus({ preventScroll:true });
  if (moved && strip) queueMicrotask(() => loadPrices(true));
  if (moved && limits && typeof loadAgentQuotas === 'function') queueMicrotask(() => loadAgentQuotas({ refreshStale:true }));
  if (moved && now === 'plugins') queueMicrotask(loadPlugins);
  if (moved && now === 'autopilot') {
    if (typeof loadWorkflows === 'function') queueMicrotask(() => loadWorkflows({ force:true }).then(() => { if (settingsUp() && sysTabNow() === 'autopilot') settingsRender(); }));
    if (typeof loadOrchSettings === 'function') queueMicrotask(() => loadOrchSettings(true));
  }
  if (moved && (now === 'workflows' || now === 'models')) {
    if (typeof loadWorkflows === 'function') queueMicrotask(() => loadWorkflows({ force:true }).then(() => { if (settingsUp() && sysTabNow() === now) settingsRender(); }));
    if (typeof loadAgentQuotas === 'function' && !S.agentQuotas) queueMicrotask(() => loadAgentQuotas());
  }
  if ((fresh || (!S.agentCheck && !S.agentCheckError)) && !S.agentChecking) queueMicrotask(() => checkAgents());
}
function dropSettingsModal() { document.getElementById('sysModal')?.remove(); sysShown = {}; SET.usageAsked = false; }
// The rail's one way in, a gear beside the account. Its number reminds you of agent problems until you click it to open Settings.
function railSettingsHTML() {
  const n = railSettingsBadgeCount();
  return `<button type="button" class="rail-gear ${settingsUp() ? 'on' : ''}" data-act="open-settings" aria-label="Settings${n ? `: ${n} to fix` : ''}" title="Settings">${ic('gear', 17)}${n ? `<em class="setup-count">${n}</em>` : ''}</button>`;
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', e => {
    if (e.key === RAIL_SETTINGS_BADGE) {
      if (e.newValue === 'dismissed') dismissedAgentNotices.add(RAIL_SETTINGS_BADGE);
      else dismissedAgentNotices.delete(RAIL_SETTINGS_BADGE);
      if (typeof renderRail === 'function') renderRail();
      return;
    }
    if (e.key === ARCHIVED_BADGE_SEEN) {
      seenArchivedProjects = null;
      if (settingsUp()) settingsRender();
    }
  });
}

document.addEventListener('click', e => {
  const aiColor = e.target.closest?.('button[data-canvas-ai-color]');
  if (aiColor) {
    setCanvasAiColor(aiColor.dataset.canvasAiColor);
    return;
  }
  const scEdit = e.target.closest?.('button[data-shortcut-edit]');
  if (scEdit) {
    const id = scEdit.dataset.shortcutEdit, cmd = SHORTCUT_COMMANDS.find(c => c.id === id);
    if (!cmd) return;
    SET.shortcutRecording = SET.shortcutRecording === id ? '' : id;
    SET.shortcutStatus = SET.shortcutRecording ? { text:`Press a new shortcut for "${cmd.label}".`, tone:'' } : null;
    settingsRender();
    return;
  }
  const scReset = e.target.closest?.('button[data-shortcut-reset]');
  if (scReset) {
    const id = scReset.dataset.shortcutReset, cmd = SHORTCUT_COMMANDS.find(c => c.id === id);
    if (!cmd) return;
    const bindings = loadShortcuts();
    bindings[id] = cmd.def;
    SET.shortcutRecording = '';
    SET.shortcutStatus = { text:`Reset "${cmd.label}" to default.`, tone:'success' };
    saveShortcuts(bindings);
    settingsRender();
    return;
  }
  const sw = e.target.closest?.('button[data-canvas-toggle]');
  if (!sw) return;
  const kind = sw.dataset.canvasToggle, next = sw.getAttribute('aria-checked') !== 'true';
  if (kind === 'auto') lsSet('penecho-auto-ai', next);
  else if (kind === 'smartSuggest') lsSet('penecho-smart-suggestions', next);
  else if (kind === 'gestures') penIntelWrite('gestures', next);
  else if (kind === 'stepCheck') penIntelWrite('stepCheck', next);
  else if (kind === 'summon') lsSet('penecho-summon-enabled', next);
  else if (kind === 'wheelZoom') lsSet('penecho-wheel-zoom', next);
  else if (kind === 'hints') lsSet('penecho-canvas-hints-enabled', next);
  else if (kind === 'widgetShadow') lsSet('penecho-widget-shadow', next);
  else if (kind === 'keepAwake') lsSet('penecho-mcp-keep-awake', next);
  notifyCanvasSettingsChanged();
  settingsRender();
});

document.addEventListener('keydown', e => {
  if (SET.shortcutRecording && settingsUp() && sysTabNow() === 'shortcuts') {
    e.preventDefault();
    e.stopImmediatePropagation();
    const id = SET.shortcutRecording, cmd = SHORTCUT_COMMANDS.find(c => c.id === id);
    if (e.key === 'Escape') {
      SET.shortcutRecording = '';
      SET.shortcutStatus = { text:'Shortcut edit cancelled.', tone:'' };
      settingsRender();
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const bindings = loadShortcuts();
      bindings[id] = '';
      SET.shortcutRecording = '';
      SET.shortcutStatus = { text:`Cleared shortcut for "${cmd?.label || id}".`, tone:'success' };
      saveShortcuts(bindings);
      settingsRender();
      return;
    }
    const chord = shortcutChordFromEvent(e);
    if (!chord) return;
    if (!shortcutAllowed(chord)) {
      SET.shortcutStatus = { text:`${shortcutDisplay(chord)} is reserved or not allowed.`, tone:'error' };
      settingsRender();
      return;
    }
    const bindings = loadShortcuts();
    const conflict = SHORTCUT_COMMANDS.find(c => c.id !== id && bindings[c.id] === chord);
    if (conflict) {
      SET.shortcutStatus = { text:`${shortcutDisplay(chord)} is already used by "${conflict.label}".`, tone:'error' };
      settingsRender();
      return;
    }
    bindings[id] = chord;
    SET.shortcutRecording = '';
    SET.shortcutStatus = { text:`Updated shortcut for "${cmd?.label || id}".`, tone:'success' };
    saveShortcuts(bindings);
    settingsRender();
    return;
  }
}, true);

document.addEventListener('keydown', e => {
  const zoomBtn = e.target.closest?.('#pageZoomOptions [role="radio"]');
  if (zoomBtn) {
    const buttons = [...zoomBtn.parentElement.querySelectorAll('[role="radio"]')];
    const index = buttons.indexOf(zoomBtn);
    const offset = { ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1 }[e.key];
    if (offset === undefined) return;
    e.preventDefault();
    const next = buttons[(index + offset + buttons.length) % buttons.length];
    next.focus({ preventScroll:true });
    ACT['set-scale'](next);
    return;
  }
  const tabBtn = e.target.closest?.('.sysm-tabs [role="tab"]');
  if (!tabBtn) return;
  const tabs = [...tabBtn.closest('.sysm-tabs').querySelectorAll('[role="tab"]')];
  const idx = tabs.indexOf(tabBtn);
  if (idx < 0) return;
  let nextIdx = -1;
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = tabs.length - 1;
  if (nextIdx < 0) return;
  e.preventDefault();
  openSettings(tabs[nextIdx].dataset.tab);
  requestAnimationFrame(() => document.getElementById(`sysTab-${tabs[nextIdx].dataset.tab}`)?.focus());
});

// What is typed into a form is read when it is sent, and the parts that depend on a choice are drawn again when it changes.
document.addEventListener('change', e => {
  const aiColorInput = e.target.closest?.('input[data-canvas-ai-color-custom]');
  if (aiColorInput) {
    setCanvasAiColor(aiColorInput.value);
    return;
  }
  const pref = e.target.closest?.('select[data-canvas-pref]');
  if (pref) {
    const p = pref.dataset.canvasPref, v = pref.value;
    if (p === 'autoDelaySec') lsSet('penecho-auto-delay-ms', String((Number(v) || 0) * 1000));
    else if (p === 'aiFont') lsSet('penecho-ai-font', v);
    else if (p === 'illustrationStyle') lsSet('penecho-illustration-style', v);
    else if (p === 'illustrationBackground') lsSet('penecho-illustration-background', v);
    notifyCanvasSettingsChanged();
    return;
  }
  const spendForm = e.target.closest?.('.sys-spend-row');
  if (spendForm) {
    const cb = spendForm.querySelector('input[name="paidEnabled"]');
    const lim = spendForm.querySelector('input[name="dailyCreditLimit"]');
    if (cb) saveSuggestPrefs(cb.checked, lim ? Number(lim.value) : undefined);
    return;
  }
  const form = e.target.closest?.('.sys-form');
  if (!form) return;
  if (form.dataset.form === 'preset' && SET.form) {
    const was = SET.form.agent;
    presetFormRead(form);
    if (e.target.name === 'agent' && SET.form.agent !== was) Object.assign(SET.form, { model:'', customModel:false, effort:'', customEffort:false, access:'' });
    if (e.target.name === 'model') {
      form.querySelector('.preset-try-said')?.remove();
      const runner = presetRunner(SET.form.agent);
      if (runner) form.querySelector('[data-preset-effort]').innerHTML = presetEffortHTML(runner, SET.form, runner.model || {});
      form.querySelector('[name="name"]').placeholder = presetAutoName(SET.form.agent, SET.form.model, SET.form.effort, SET.form.access);
    }
    if (['agent', 'modelChoice', 'effortChoice', 'effort', 'access', 'makeDefault'].includes(e.target.name)) requestAnimationFrame(() => {
      settingsRender();
      if (e.target.name === 'modelChoice' && SET.form?.customModel) $('.sys-form input[name="model"]')?.focus();
      if (e.target.name === 'effortChoice' && SET.form?.customEffort) $('.sys-form input[name="effort"]')?.focus();
    });
  }
});
document.addEventListener('submit', e => {
  const form = e.target.closest?.('.sys-form');
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === 'preset') presetSave(form);
  else if (form.dataset.form === 'pin-all') pinAllSave(form);
  else if (form.dataset.form === 'key') keySave();
  else if (form.dataset.form === 'wf-add-role') {
    const raw = String(form.querySelector('[name="roleName"]')?.value || '').trim();
    if (!raw) return;
    const id = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
    if (!id) return;
    const all = typeof wfAllRoles === 'function' ? wfAllRoles() : [];
    if (all.some(([k]) => k === id)) { toast('A role with that name already exists.'); return; }
    SET.wfAddingRole = false;
    SET.wfRoleDraft = '';
    void wfSaveRoles({ ...(WF.roles || {}) }, [...(WF.customRoles || []), { id, name:raw }]);
  }
});
// Drag-to-reorder for Settings → Models: the models in one role (the order PenEcho tries them in).
(() => {
  let drag = null;
  const chipOf = e => e.target?.closest?.('.wf-role-chip[data-wf-role-idx]');
  document.addEventListener('dragstart', e => {
    const chip = chipOf(e);
    if (!chip || chip.getAttribute('draggable') !== 'true') return;
    drag = { role:chip.dataset.wfRole, from:Number(chip.dataset.wfRoleIdx) };
    chip.classList.add('is-dragging');
    e.dataTransfer?.setData('text/plain', String(drag.from));
  });
  document.addEventListener('dragover', e => {
    if (!drag) return;
    const chip = chipOf(e);
    if (chip && chip.dataset.wfRole === drag.role) { e.preventDefault(); chip.classList.add('is-drop-over'); }
  });
  document.addEventListener('dragleave', e => { chipOf(e)?.classList.remove('is-drop-over'); });
  document.addEventListener('dragend', () => {
    drag = null;
    $$('.wf-role-chip.is-dragging, .wf-role-chip.is-drop-over').forEach(el => el.classList.remove('is-dragging', 'is-drop-over'));
  });
  document.addEventListener('drop', e => {
    if (!drag) return;
    const chip = chipOf(e);
    const { role, from } = drag;
    drag = null;
    if (!chip || chip.dataset.wfRole !== role || typeof WF === 'undefined') return;
    e.preventDefault();
    const to = Number(chip.dataset.wfRoleIdx);
    const list = [...(WF.roles?.[role] || [])];
    if (!Number.isInteger(to) || from === to || !list[from]) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    void wfSaveRoles({ ...(WF.roles || {}), [role]:list }, WF.customRoles || []);
  });
})();
// Drag-to-reorder for Settings → Workflows (agent order).
(() => {
  let dragWfIdx = -1;
  document.addEventListener('dragstart', e => {
    const row = e.target?.closest?.('.wf-order-row[data-wf-order-idx]');
    if (row) {
      dragWfIdx = Number(row.dataset.wfOrderIdx);
      row.classList.add('is-dragging');
      e.dataTransfer?.setData('text/plain', String(dragWfIdx));
    }
  });
  document.addEventListener('dragover', e => {
    if (dragWfIdx >= 0) {
      const row = e.target?.closest?.('.wf-order-row[data-wf-order-idx]');
      if (row) { e.preventDefault(); row.classList.add('is-drop-over'); }
    }
  });
  document.addEventListener('dragleave', e => {
    e.target?.closest?.('.wf-order-row')?.classList.remove('is-drop-over');
  });
  document.addEventListener('dragend', () => {
    dragWfIdx = -1;
    $$('.wf-order-row.is-dragging, .wf-order-row.is-drop-over').forEach(el => el.classList.remove('is-dragging', 'is-drop-over'));
  });
  document.addEventListener('drop', e => {
    if (dragWfIdx >= 0) {
      const row = e.target?.closest?.('.wf-order-row[data-wf-order-idx]');
      const from = dragWfIdx;
      dragWfIdx = -1;
      if (!row || typeof WF === 'undefined') return;
      e.preventDefault();
      const to = Number(row.dataset.wfOrderIdx);
      if (!Number.isInteger(to) || from === to) return;
      const prev = [...(WF.list || [])];
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      if (!moved) return;
      next.splice(to, 0, moved);
      WF.list = next;
      settingsRender();
      api('/workflows/order', { method:'PUT', body:{ ids:next.map(w => w.id) } }).then(res => {
        if (typeof takeWorkflows === 'function') takeWorkflows(res);
      }, err => {
        WF.list = prev;
        toast(err.message);
        settingsRender();
      });
    }
  });
})();
