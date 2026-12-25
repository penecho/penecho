// Workflows, the models of each role, and Autopilot.
// ---------- Settings → Workflows (Options · Models · Workflows) ----------
function wfModelQuotaNote(preset) {
  if (!preset || typeof quotaResolveEntry !== 'function' || !S.agentQuotas) return '';
  const resolved = quotaResolveEntry(preset, S.agentQuotas);
  if (!resolved) return '';
  const now = Date.now();
  let blocked = false, resetsAt = 0;
  if (resolved.reactive) {
    blocked = true;
    resetsAt = Number(resolved.reactive.resetsAt) || 0;
  } else if (resolved.w5h && resolved.w5h.left <= 0) {
    blocked = true;
    resetsAt = Number(resolved.w5h.resetsAt) || 0;
  } else if (resolved.wWk && resolved.wWk.left <= 0 && !resolved.creditFallback) {
    blocked = true;
    resetsAt = Number(resolved.wWk.resetsAt) || 0;
  }
  if (!blocked) return '';
  if (resetsAt > now && typeof quotaClock === 'function') return `Back about ${quotaClock(resetsAt)}`;
  return 'Out of usage';
}
function wfSettingsOptionsHTML() {
  const wf = typeof WF !== 'undefined' ? WF : { rules:{ enabled:true, reviewSteps:true, autoFix:'p0p1', differentReviewer:true, switchOnLimit:true, autoSteps:true, nextFromFindings:true, checkUpdates:true, showSteps:true, showHelpers:true, allowChange:true }, busy:false };
  const r = wf.rules || {};
  const busy = wf.busy ? ' disabled' : '';
  const subDis = (wf.busy || r.enabled === false) ? ' disabled' : '';
  const sw = (rule, id, label, dis = busy) => sysSwitchRowHTML(id, label, '', r[rule] !== false, `data-act="wf-set-rule" data-rule="${rule}"${dis}`);
  const af = r.autoFix || 'p0p1';
  const afRow = `<div class="sys-row sys-pref-row"><div class="sys-text"><strong id="wfRuleAutoFixLbl">Fix automatically</strong></div><div class="sys-acts"><div class="seg" role="radiogroup" aria-labelledby="wfRuleAutoFixLbl">${[
    ['p0p1', 'P0 and P1'],
    ['p0', 'P0 only'],
    ['off', 'Never'],
  ].map(([val, lbl]) => `<button type="button" role="radio" aria-checked="${af === val}" data-act="wf-set-autofix" data-val="${val}"${busy}>${esc(lbl)}</button>`).join('')}</div></div></div>`;
  return `<section class="sys-sec" aria-label="Workflow options">
    <div class="shelf-list">
      ${sw('enabled', 'wfRuleEnabled', 'Use workflows')}
      ${sw('showSteps', 'wfRuleShowSteps', 'Show workflow steps inside the Run box', subDis)}
      ${sw('showHelpers', 'wfRuleShowHelpers', 'Show the helpers each step used', subDis)}
      ${sw('allowChange', 'wfRuleAllowChange', 'Let me change or clear the workflow during step 1', subDis)}
      ${sw('reviewSteps', 'wfRuleReviewSteps', 'Review the work', subDis)}
      ${afRow}
      ${sw('differentReviewer', 'wfRuleDifferentReviewer', 'Review with a different model', subDis)}
      ${sw('autoSteps', 'wfRuleAutoSteps', 'Split large steps into subtasks', subDis)}
      ${sw('nextFromFindings', 'wfRuleNextFromFindings', 'Offer smaller findings as Next', subDis)}
      ${sw('checkUpdates', 'wfRuleCheckUpdates', 'Check penecho.ai for updates')}
    </div>
  </section>`;
}
function wfFormatFinishTime(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 1) return `${Math.max(1, Math.round(m * 60))}s`;
  if (m < 10) return `${Math.round(m * 10) / 10} min`;
  return `${Math.round(m)} min`;
}
// ---------- Settings → Models ----------
// Who runs each kind of work: the six Agent index kinds first, then the extra roles workflows use. The same lists drive Autopilot's Auto,
// a workflow's Step 1 and later steps, and an orchestrator's Subtasks; an empty kind falls back to the Agent index (roleFallback).
const MODELS_MAIN_ROLES = ['planning', 'research', 'design', 'coding', 'review', 'writing'];
const MODELS_BORROWS = { data:'research', 'second-opinion':'review' };
function modelsRoleEmptyHTML(roleId, isCustom, fallback) {
  if (MODELS_BORROWS[roleId]) return `<span class="wf-role-empty">Uses ${esc(wfRoleLabel(MODELS_BORROWS[roleId]))}</span>`;
  const name = fallback?.name ? `<span class="wf-role-fallback" data-no-i18n>${esc(fallback.name)}</span>` : '';
  if (isCustom) return `<span class="wf-role-empty">${name ? '<span>Agent index · All steps:</span> ' : 'Agent index · All steps'}${name}</span>`;
  return `<span class="wf-role-empty">${name ? `<span>Agent index now:</span> ${name}` : 'Agent index'}</span>`;
}
function modelsRoleRowHTML(roleId, roleLabel, { isCustom = false } = {}) {
  const wf = typeof WF !== 'undefined' ? WF : { roles:{}, roleTimes:{}, roleFallback:{}, busy:false };
  const presets = Array.isArray(S.presets?.presets) ? S.presets.presets : [];
  const assigned = Array.isArray(wf.roles?.[roleId]) ? wf.roles[roleId] : [];
  const roleTimes = wf.roleTimes?.[roleId] || {};
  const itemsHTML = assigned.length
    ? `<div class="wf-role-chips" data-wf-role-list="${esc(roleId)}">${assigned.map((agentId, idx) => {
        const preset = presets.find(p => p.id === agentId);
        const name = preset ? wfPresetLabel(preset) : agentId;
        const timeNote = wfFormatFinishTime(roleTimes[agentId]);
        const quotaNote = wfModelQuotaNote(preset);
        return `<span class="wf-role-chip" draggable="${assigned.length > 1 ? 'true' : 'false'}" data-wf-role="${esc(roleId)}" data-wf-role-idx="${idx}">
          <span class="wf-role-chip-name" data-no-i18n>${esc(name)}</span>
          ${timeNote ? `<span class="wf-role-time" data-no-i18n>${esc(timeNote)}</span>` : ''}
          ${quotaNote ? `<span class="wf-role-quota">${esc(quotaNote)}</span>` : ''}
          <button type="button" class="wf-role-chip-x" data-act="wf-role-rm-model" data-role="${esc(roleId)}" data-id="${esc(agentId)}" aria-label="Remove ${esc(name)}">${ic('x', 11)}</button>
        </span>`;
      }).join('')}</div>`
    : modelsRoleEmptyHTML(roleId, isCustom, wf.roleFallback?.[roleId]);
  return `<div class="sys-row wf-role-row" data-role-row="${esc(roleId)}">
    <div class="wf-role-head">
      <strong>${esc(roleLabel)}</strong>
      ${isCustom ? `<button type="button" class="icon-btn tiny wf-role-del" data-act="wf-role-rm" data-role="${esc(roleId)}" aria-label="Remove ${esc(roleLabel)} role" title="Remove role">${ic('x', 13)}</button>` : ''}
    </div>
    <div class="wf-role-body">${itemsHTML}</div>
    <div class="sys-acts"><button type="button" class="btn sm" data-act="wf-role-add-model" data-role="${esc(roleId)}"${wf.busy ? ' disabled' : ''}>Add a model</button></div>
  </div>`;
}
function modelsSettingsHTML() {
  if (typeof HOSTED !== 'undefined' && HOSTED) {
    return '<section class="sys-sec"><p class="empty-line">Workflows run in PenEcho on a computer.</p></section>';
  }
  if (typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(() => { if (settingsUp() && sysTabNow() === 'models') settingsRender(); });
  }
  const wf = typeof WF !== 'undefined' ? WF : { customRoles:[] };
  const label = id => (typeof wfRoleLabel === 'function' ? wfRoleLabel(id) : id);
  const main = MODELS_MAIN_ROLES.map(id => modelsRoleRowHTML(id, label(id))).join('');
  const custom = (wf.customRoles || []).filter(r => r && r.id && !MODELS_MAIN_ROLES.includes(r.id) && !MODELS_BORROWS[r.id]);
  const other = [
    modelsRoleRowHTML('data', label('data')),
    modelsRoleRowHTML('second-opinion', label('second-opinion')),
    ...custom.map(r => modelsRoleRowHTML(r.id, r.name || r.id, { isCustom:true })),
  ].join('');
  const addRoleArea = SET.wfAddingRole
    ? `<form class="sys-form wf-add-role-form" data-form="wf-add-role">
        <input type="text" name="roleName" id="wfNewRoleName" value="${esc(SET.wfRoleDraft || '')}" placeholder="Role name (e.g. Legal)" maxlength="40" autocomplete="off" aria-label="Role name">
        <button type="submit" class="btn sm primary">Add</button>
        <button type="button" class="btn sm" data-act="wf-role-add-cancel">Cancel</button>
      </form>`
    : `<button type="button" class="btn sm" data-act="wf-role-add-start">${ic('plus', 13)}<span>Add a role</span></button>`;
  return `<section class="sys-sec models-sec" aria-label="Models">
    <div class="sys-note models-rule">
      <p>Who runs each kind of work. PenEcho uses these for Autopilot's Auto, a workflow's Step 1 and later steps, and Subtasks an orchestrator hands out.</p>
      <ol>
        <li>A model you pick for a Task or a step always wins.</li>
        <li>Otherwise the models set here for that kind, in your order: a model already running a job is passed for the next free one; when all are busy, the first again, then on down the list.</li>
        <li>With none set, PenEcho uses the Agent index for that kind: of the models within 5 points of the best, the fastest one not running a job.</li>
      </ol>
      <p class="models-add-note">Drag to reorder. A new model is saved in <button type="button" class="sys-inline-link" data-act="open-agents">Preset agents</button> first.</p>
    </div>
    <div class="shelf-list models-main">${main}</div>
    <div class="models-other" role="group" aria-labelledby="modelsOtherTitle">
      <h4 class="sys-sub-title" id="modelsOtherTitle">Other roles used by workflows</h4>
      <div class="shelf-list">${other}</div>
      <div class="wf-roles-foot">${addRoleArea}</div>
    </div>
  </section>`;
}
function wfSettingsListHTML() {
  const wf = typeof WF !== 'undefined' ? WF : { list:[], limits:{ most:16 }, busy:false };
  const list = wf.list || [];
  const enabledCount = list.filter(w => w && w.enabled !== false && w.valid !== false).length;
  const most = wf.limits?.most || 16;
  const overNotice = enabledCount > most ? `<p class="wf-over-note" role="status">The agent sees the first ${most}.</p>` : '';
  const rows = list.length
    ? list.map((w, idx) => {
        const invalid = w.valid === false;
        const src = typeof wfSourceLabel === 'function' ? wfSourceLabel(w) : (w.source === 'shipped' ? 'PenEcho' : w.source === 'market' ? 'Market' : 'Yours');
        return `<div class="sys-row wf-order-row${w.enabled === false ? ' is-off' : ''}" draggable="true" data-wf-order-idx="${idx}" data-wf-id="${esc(w.id)}">
          <span class="wf-drag-grip" aria-hidden="true">⋮⋮</span>
          <button type="button" class="wf-order-name" data-act="wf-set-open-one" data-wf="${esc(w.id)}">${esc(w.name || w.id)}</button>
          <span class="wf-badge">${esc(src)}</span>
          ${w.customised ? '<span class="wf-badge is-custom">Customised</span>' : ''}
          ${invalid ? `<span class="wf-badge is-err" title="${esc(w.error || 'Invalid')}">Invalid</span>` : ''}
          <div class="sys-acts"><button type="button" class="sys-switch ${w.enabled !== false && !invalid ? 'on' : ''}" role="switch" aria-checked="${w.enabled !== false && !invalid}" aria-label="${esc(`Enable ${w.name || w.id}`)}" data-act="wf-set-toggle" data-wf="${esc(w.id)}"${invalid || wf.busy ? ' disabled' : ''}><span class="sys-switch-thumb" aria-hidden="true"></span></button></div>
        </div>`;
      }).join('')
    : '<p class="empty-line">No workflows yet.</p>';
  return `<section class="sys-sec" aria-label="Workflow list">
    <div class="wf-set-bar">
      <button type="button" class="btn sm primary" data-act="wf-set-new">${ic('plus', 13)}<span>New workflow</span></button>
      <button type="button" class="btn sm" data-act="wf-set-market">Get more</button>
    </div>
    ${overNotice}
    <div class="shelf-list wf-order-list" id="wfOrderList">${rows}</div>
  </section>`;
}
function workflowsSettingsHTML() {
  if (typeof HOSTED !== 'undefined' && HOSTED) {
    return '<section class="sys-sec"><p class="empty-line">Workflows run in PenEcho on a computer.</p></section>';
  }
  if (typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(() => { if (settingsUp() && sysTabNow() === 'workflows') settingsRender(); });
  }
  const tab = ['options', 'workflows'].includes(SET.wfTab) ? SET.wfTab : 'options';
  const tabs = `<div class="seg agents-tabs wf-set-tabs" role="tablist" aria-label="Workflow settings">${[
    ['options', 'Options'],
    ['workflows', 'Workflows'],
  ].map(([k, lbl]) => `<button type="button" role="tab" aria-selected="${tab === k}" data-act="wf-set-tab" data-tab="${k}">${esc(lbl)}</button>`).join('')}</div>`;
  const body = tab === 'workflows' ? wfSettingsListHTML() : wfSettingsOptionsHTML();
  return `${tabs}${body}`;
}

// ---------- Settings → Autopilot ----------
// Which agent runs new Autopilot requests first, what happens when a model stops, and where the starting ratings come from.
// They belong to this computer, not to a project, so they load from the computer-wide settings route even with no project open.
function autopilotSettingsHTML() {
  if (typeof HOSTED !== 'undefined' && HOSTED) {
    return '<section class="sys-sec"><p class="empty-line">Autopilot runs in PenEcho on a computer.</p></section>';
  }
  if (typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(() => { if (settingsUp() && sysTabNow() === 'autopilot') settingsRender(); });
  }
  if (typeof loadOrchSettings === 'function') void loadOrchSettings();
  const set = typeof orchSettings === 'function' ? orchSettings() : null;
  const rules = (typeof WF !== 'undefined' && WF.rules) || {};
  const busy = typeof WF !== 'undefined' && WF.busy ? ' disabled' : '';
  const ratingsRow = set ? `<div class="sys-row sys-pref-row"><div class="sys-text"><strong>Starting ratings</strong></div><div class="sys-acts">${orchSyncStateHTML()}</div></div>` : '';
  const missing = !set && typeof ORCHSET !== 'undefined' && ORCHSET.missing ? '<p class="empty-line">Restart PenEcho to use these settings.</p>' : '';
  return `<section class="sys-sec" aria-label="Autopilot">
    <div class="shelf-list">
      ${sysSwitchRowHTML('wfRuleSwitchOnLimit', 'Switch model when one stops', '', rules.switchOnLimit !== false, `data-act="wf-set-rule" data-rule="switchOnLimit"${busy}`)}
      ${ratingsRow}
      <div class="sys-row sys-pref-row"><div class="sys-text"><strong>Models for each step</strong></div><div class="sys-acts"><button type="button" class="btn sm" data-act="autopilot-models">Open Models</button></div></div>
      <div class="sys-row sys-pref-row"><div class="sys-text"><strong>How Autopilot chooses</strong></div><div class="sys-acts"><button type="button" class="btn sm" data-act="orch-how-models" aria-haspopup="dialog">How it works</button></div></div>
    </div>
    ${missing}
  </section>`;
}
// Models has its own tab now: the Autopilot button and an old Workflows → Models link both open it.
function openModelsSettings() {
  SET.wfAddingRole = false;
  if (SET.wfTab === 'models') SET.wfTab = 'options';
  if (typeof loadAgentQuotas === 'function' && !S.agentQuotas) void loadAgentQuotas();
  openSettings('models');
}
ACT['autopilot-models'] = () => openModelsSettings();
ACT['wf-set-tab'] = el => {
  if (el.dataset.tab === 'models') { openModelsSettings(); return; }
  SET.wfTab = el.dataset.tab || 'options';
  SET.wfAddingRole = false;
  settingsRender();
};
ACT['wf-set-rule'] = async el => {
  const rule = el.dataset.rule;
  if (!rule || el.disabled || typeof WF === 'undefined' || WF.busy) return;
  const prev = WF.rules[rule] !== false;
  const next = !prev;
  WF.rules[rule] = next;
  WF.busy = true;
  settingsRender();
  try {
    const res = await api('/workflows/rules', { method:'PATCH', body:{ [rule]:next } });
    if (typeof takeWorkflows === 'function') takeWorkflows(res);
  } catch (err) {
    WF.rules[rule] = prev;
    toast(err.message);
  } finally {
    WF.busy = false;
    settingsRender();
  }
};
ACT['wf-set-autofix'] = async el => {
  const val = el.dataset.val;
  if (!val || typeof WF === 'undefined' || WF.busy || WF.rules.autoFix === val) return;
  const prev = WF.rules.autoFix;
  WF.rules.autoFix = val;
  WF.busy = true;
  settingsRender();
  try {
    const res = await api('/workflows/rules', { method:'PATCH', body:{ autoFix:val } });
    if (typeof takeWorkflows === 'function') takeWorkflows(res);
  } catch (err) {
    WF.rules.autoFix = prev;
    toast(err.message);
  } finally {
    WF.busy = false;
    settingsRender();
  }
};
async function wfSaveRoles(nextRoles, nextCustomRoles) {
  if (typeof WF === 'undefined' || WF.busy) return;
  const prevRoles = JSON.parse(JSON.stringify(WF.roles || {}));
  const prevCustom = JSON.parse(JSON.stringify(WF.customRoles || []));
  WF.roles = nextRoles;
  WF.customRoles = nextCustomRoles;
  WF.busy = true;
  settingsRender();
  try {
    const res = await api('/workflows/roles', { method:'PUT', body:{ roles:nextRoles, customRoles:nextCustomRoles } });
    if (typeof takeWorkflows === 'function') takeWorkflows(res);
  } catch (err) {
    WF.roles = prevRoles;
    WF.customRoles = prevCustom;
    toast(err.message);
  } finally {
    WF.busy = false;
    settingsRender();
  }
}
ACT['wf-role-add-model'] = el => {
  const role = el.dataset.role; if (!role || typeof WF === 'undefined') return;
  const assigned = new Set(Array.isArray(WF.roles?.[role]) ? WF.roles[role] : []);
  const labelOf = p => wfPresetLabel(p);
  const presets = (S.presets?.presets || [])
    .filter(p => p && p.id && p.available !== false && !assigned.has(p.id))
    .sort((a, b) => labelOf(a).localeCompare(labelOf(b), undefined, { sensitivity:'base', numeric:true }) || labelOf(a).localeCompare(labelOf(b)));
  const items = presets.length
    ? presets.map(p => ({ label:labelOf(p), fn:() => {
        const nextRoles = { ...(WF.roles || {}), [role]:[...(WF.roles?.[role] || []), p.id] };
        void wfSaveRoles(nextRoles, WF.customRoles || []);
      } }))
    : [{ label:'No more preset agents', disabled:true }, { sep:true }, { label:'Open Preset agents', icon:'setAgents', fn:() => openSettings('agents') }];
  if (typeof openMenu === 'function') openMenu(el, items, { align:'right', className:'preset-menu' });
};
ACT['wf-role-rm-model'] = el => {
  const role = el.dataset.role, id = el.dataset.id;
  if (!role || !id || typeof WF === 'undefined') return;
  const nextList = (WF.roles?.[role] || []).filter(x => x !== id);
  const nextRoles = { ...(WF.roles || {}) };
  if (nextList.length) nextRoles[role] = nextList; else delete nextRoles[role];
  void wfSaveRoles(nextRoles, WF.customRoles || []);
};
ACT['wf-role-add-start'] = () => { SET.wfAddingRole = true; SET.wfRoleDraft = ''; settingsRender(); requestAnimationFrame(() => $('#wfNewRoleName')?.focus()); };
ACT['wf-role-add-cancel'] = () => { SET.wfAddingRole = false; SET.wfRoleDraft = ''; settingsRender(); };
ACT['wf-role-rm'] = el => {
  const role = el.dataset.role; if (!role || typeof WF === 'undefined') return;
  const nextCustom = (WF.customRoles || []).filter(r => r.id !== role);
  const nextRoles = { ...(WF.roles || {}) };
  delete nextRoles[role];
  void wfSaveRoles(nextRoles, nextCustom);
};
ACT['wf-set-toggle'] = async el => {
  const id = el.dataset.wf; if (!id || typeof WF === 'undefined' || WF.busy) return;
  const cur = (WF.list || []).find(w => w.id === id); if (!cur || cur.valid === false) return;
  const prev = cur.enabled !== false, next = !prev;
  cur.enabled = next;
  WF.busy = true;
  settingsRender();
  try {
    const res = await api(`/workflows/${encodeURIComponent(id)}`, { method:'PATCH', body:{ enabled:next } });
    if (typeof takeWorkflows === 'function') takeWorkflows(res);
  } catch (err) {
    cur.enabled = prev;
    toast(err.message);
  } finally {
    WF.busy = false;
    settingsRender();
  }
};
ACT['wf-set-new'] = () => {
  closeSettings();
  kitAsk('workflows', '');
};
ACT['wf-set-market'] = () => {
  closeSettings();
  if (typeof openWorkflows === 'function') openWorkflows('', { tab:'market' });
};
ACT['wf-set-open-one'] = el => {
  const id = el.dataset.wf;
  closeSettings();
  if (typeof openWorkflows === 'function') openWorkflows(id || '', { tab:'yours' });
};

// Settings → General: Relevant docs and Suggest templates (still read from playbooks.json).
function loadGeneralRules() {
  if (SET.genRulesLoaded || SET.genRulesPromise || (typeof HOSTED !== 'undefined' && HOSTED)) return;
  SET.genRulesPromise = api('/playbooks').then(res => {
    if (res?.rules && typeof res.rules === 'object') {
      SET.genRules = {
        relevantDocs: res.rules.relevantDocs !== false,
        suggestTemplates: res.rules.suggestTemplates !== false,
      };
    }
    SET.genRulesLoaded = true;
    if (settingsUp() && sysTabNow() === 'general') settingsRender();
  }, () => { SET.genRulesLoaded = true; }).finally(() => { SET.genRulesPromise = null; });
}
function generalDocsTemplatesHTML() {
  if (typeof HOSTED !== 'undefined' && HOSTED) return '';
  if (!SET.genRulesLoaded && !SET.genRulesPromise) loadGeneralRules();
  const r = SET.genRules || { relevantDocs:true, suggestTemplates:true };
  const wait = SET.genRulesBusy ? ' disabled' : '';
  return `<section class="sys-sec" aria-labelledby="sysDocsTemplates"><header class="sys-head"><div><h2 id="sysDocsTemplates">Context &amp; templates</h2></div></header>
    <div class="shelf-list">
      ${sysSwitchRowHTML('prefRelevantDocs', 'Point agents to matching docs', '', r.relevantDocs !== false, `data-act="set-gen-rule" data-rule="relevantDocs"${wait}`)}
      ${sysSwitchRowHTML('prefSuggestTemplates', 'Suggest a template', '', r.suggestTemplates !== false, `data-act="set-gen-rule" data-rule="suggestTemplates"${wait}`)}
    </div>
  </section>`;
}
ACT['set-gen-rule'] = async el => {
  const rule = el.dataset.rule;
  if (!rule || !['relevantDocs', 'suggestTemplates'].includes(rule) || el.disabled || SET.genRulesBusy) return;
  const prev = SET.genRules[rule] !== false;
  const next = !prev;
  SET.genRules[rule] = next;
  SET.genRulesBusy = true;
  settingsRender();
  try {
    const res = await api('/playbooks/rules', { method:'PATCH', body:{ [rule]:next } });
    if (res?.rules && typeof res.rules === 'object') {
      SET.genRules = {
        relevantDocs: res.rules.relevantDocs !== false,
        suggestTemplates: res.rules.suggestTemplates !== false,
      };
    }
  } catch (err) {
    SET.genRules[rule] = prev;
    toast(err.message);
  } finally {
    SET.genRulesBusy = false;
    settingsRender();
  }
};

function generalSectionHTML() {
  const lang = lsGet('penecho-language', 'en') === 'zh' ? 'zh' : 'en';
  const pageScale = window.PenEchoPageScale, scale = pageScale?.current();
  return `<section class="sys-sec" aria-labelledby="sysGeneral"><header class="sys-head"><div><h2 id="sysGeneral">Preferences</h2></div></header>
    <div class="shelf-list">
      ${themeRow()}
      <div class="sys-row sys-pref-row"><div class="sys-text"><strong>Language</strong><small>Language used across PenEcho and Canvas.</small></div><div class="sys-acts"><div class="seg" role="radiogroup" aria-label="Language">${[['en', 'English'], ['zh', '中文']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${lang === k}" data-act="set-lang" data-lang="${k}"><span>${l}</span></button>`).join('')}</div></div></div>
      ${pageScale ? `<div class="sys-row sys-pref-row">
        <div class="sys-text"><strong id="pageZoomLabel">Page zoom</strong><small>Adjust the size of Projects and Canvas.</small></div>
        <div class="sys-acts"><div id="pageZoomOptions" class="seg" role="radiogroup" aria-labelledby="pageZoomLabel">
          ${pageScale.choices.map(value => {
            const percent = Math.round(value * 100);
            return `<button id="pageZoom${percent}" type="button" role="radio" aria-checked="${scale === value}" tabindex="${scale === value ? 0 : -1}" data-act="set-scale" data-scale="${value}">${percent}%</button>`;
          }).join('')}
        </div></div>
      </div>` : ''}
      ${S.thisComputer ? '<div class="sys-row sys-pref-row"><div class="sys-text"><strong>Other devices</strong><small>Open PenEcho from a tablet or phone on this network.</small></div><div class="sys-acts"><a class="btn sm" href="/lines/devices.html">Open</a></div></div>' : ''}
    </div>
  </section>
  ${generalDocsTemplatesHTML()}
  ${cloudAsksSectionHTML()}
  <section class="sys-sec" aria-labelledby="sysAbout"><header class="sys-head"><div><h2 id="sysAbout">About</h2></div></header>
    <div class="shelf-list">
      ${(typeof desktopAboutHTML === 'function' && desktopAboutHTML()) || `<div class="sys-row sys-pref-row"><div class="sys-text"><strong>PenEcho 1.5.2</strong><small>Handwriting canvas &amp; AI Tasks workspace.</small></div><div class="sys-acts"><a class="btn sm" href="${CHANGELOG_URL}" target="_blank" rel="noopener noreferrer">Changelog</a><button type="button" class="btn sm" data-act="open-feedback">Send feedback</button></div></div>`}
    </div>
  </section>
  ${helpImproveSectionHTML(lang)}`;
}
