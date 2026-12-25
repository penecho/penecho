// Saved agents.
// ---------- Saved agents ----------
const presetRunner = id => S.agentCheck?.agents?.find(a => a.id === id) || null;
const presetLevel = effort => (effort ? `${effort} effort` : '');
// service.js records the effort from Codex turn_context.
const RUNTIME_EFFORT_AGENTS = new Set(['codex']);
// The effort the agent's own settings give a run left on Default (configuredEffort in agents.js, defaultEffortWith in agent-model.js). dsh's belongs to its default model alone,
// an agent whose default changes with the model says it model by model, and a level the model is known not to take is not claimed for it.
const levelNotTaken = (about, model, level) => Boolean(level) && Object.hasOwn(about?.effortsFor || {}, model || about?.name || '') && !about.effortsFor[model || about.name || ''].includes(level);
function presetDefaultEffort(agent, model, about) {
  if (!about) return '';
  const level = model && about.defaultEffortFor ? about.defaultEffortFor[model] || '' : agent !== 'dsh' || !model || model === about.name ? about.effort || '' : '';
  return levelNotTaken(about, model, level) ? '' : level;
}
// A model its agent says takes no reasoning level: there is no effort to choose for it, and none its jobs could be rated by.
const takesNoLevels = (model, about) => Boolean(about) && !about.fixed && !runnerEfforts(model || about.name, about).length;
function presetNotRated(x) {
  const model = presetRunner(x.agent)?.model;
  const effort = x.auto ? model?.pickedEffort || presetDefaultEffort(x.agent, model?.picked, model) : x.effort || presetDefaultEffort(x.agent, x.model, model);
  return Boolean(x.available && x.agent !== 'penecho' && !RUNTIME_EFFORT_AGENTS.has(x.agent) &&
    model && !model.fixed && !effort && !takesNoLevels(x.auto ? model.picked : x.model, model));
}
const AGENTS_RATING_STRIP = 'penecho-agents-rating-strip';
const AGENTS_SETUP_HINT = 'penecho-agents-setup-hint';
const RAIL_SETTINGS_BADGE = 'penecho-rail-settings-badge';
const dismissedAgentNotices = new Set();
function agentNoticeDismissed(key) {
  if (dismissedAgentNotices.has(key)) return true;
  try { return localStorage.getItem(key) === 'dismissed'; } catch { return false; }
}
function dismissAgentNotice(key) {
  dismissedAgentNotices.add(key);
  try { localStorage.setItem(key, 'dismissed'); } catch { /* Keep this visit's choice. */ }
}
// Clicking the rail gear (or opening Agents while problems are shown) dismisses the rail badge so it does not keep reminding you.
const railSettingsBadgeCount = () => (agentNoticeDismissed(RAIL_SETTINGS_BADGE) ? 0 : (S.agentCheck?.problems || 0));
function dismissRailSettingsBadge() {
  if (!(S.agentCheck?.problems > 0) || agentNoticeDismissed(RAIL_SETTINGS_BADGE)) return false;
  dismissAgentNotice(RAIL_SETTINGS_BADGE);
  return true;
}
const ARCHIVED_BADGE_SEEN = 'penecho-archived-badge-seen';
let seenArchivedProjects = null;
const archivedProjectKey = p => `${p.id}:${p.archivedAt || 0}`;
function seenArchivedSet() {
  if (!seenArchivedProjects) {
    seenArchivedProjects = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem(ARCHIVED_BADGE_SEEN) || '[]');
      if (Array.isArray(saved)) for (const key of saved) if (typeof key === 'string' && key) seenArchivedProjects.add(key);
    } catch { /* Keep this visit's choice. */ }
  }
  return seenArchivedProjects;
}
// Show only newly archived projects on the Archived tab; opening Archived marks them seen so the number does not stay forever.
function archivedBadgeCount() {
  const archived = (S.projects || []).filter(p => p.archived);
  if (!archived.length) return 0;
  const seen = seenArchivedSet();
  return archived.filter(p => !seen.has(archivedProjectKey(p))).length;
}
function markArchivedBadgeSeen() {
  if (!(S.projects || []).length) return false;
  const next = S.projects.filter(p => p.archived).map(archivedProjectKey);
  const seen = seenArchivedSet();
  const changed = next.length !== seen.size || next.some(key => !seen.has(key));
  if (!changed) return false;
  seenArchivedProjects = new Set(next);
  try {
    if (next.length) localStorage.setItem(ARCHIVED_BADGE_SEEN, JSON.stringify(next));
    else localStorage.removeItem(ARCHIVED_BADGE_SEEN);
  } catch { /* Keep this visit's choice. */ }
  return true;
}
const showLocalAgentNotices = () => S.thisComputer === true && !(typeof HOSTED !== 'undefined' && HOSTED);
function agentNoticeHTML(copy, action, label, dismiss, id = '') {
  return `<div class="agent-notice"><p>${copy}</p>
    <button type="button" class="btn sm agent-setup-button" data-act="${action}"${id ? ` data-id="${esc(id)}"` : ''}>${label}</button>
    <button type="button" class="need-close" data-act="${dismiss}" aria-label="Dismiss">×</button>
  </div>`;
}
// Two or more agents on their default effort get one amber bar whose Pin all pins each with its suggested effort, in place.
function agentsRatingStripHTML(list) {
  if (!showLocalAgentNotices() || SET.form || agentNoticeDismissed(AGENTS_RATING_STRIP)) return '';
  const unrated = list.filter(presetNotRated);
  if (SET.pinAll && unrated.length) return pinAllHTML(unrated);
  if (unrated.length < 2) return '';
  return `<div class="agent-notice is-amber"><p><strong>${unrated.length} agents aren't being rated.</strong></p>
    <button type="button" class="btn sm primary" data-act="preset-pin-all">Pin all</button>
    <button type="button" class="need-close" data-act="dismiss-agents-rating-strip" aria-label="Dismiss">×</button>
  </div>`;
}
// What "default" means for the agent now, else medium, else its first level: what pinning offers first.
function suggestedEffort(about, levels) {
  const now = about.pickedEffort || about.effort;
  if (now && levels.includes(now)) return now;
  return levels.includes('medium') ? 'medium' : levels[0] || '';
}
function pinAllHTML(unrated) {
  const rows = unrated.map(x => {
    const about = presetRunner(x.agent)?.model || {}, model = x.auto ? about.picked || about.name || '' : x.model || about.name || '';
    const levels = runnerEfforts(model, about), pick = suggestedEffort(about, levels);
    return `<div class="pin-all-row">
      <input type="checkbox" name="pin" value="${esc(x.id)}" checked aria-label="Pin ${esc(x.name)}">${av(x.agent, 24)}
      <span class="sys-text"><strong><span>${esc(x.name)}</span></strong><small>${esc(model || 'default model')}</small></span>
      ${levels.length ? `<select name="effort:${esc(x.id)}" aria-label="Effort for ${esc(x.name)}">${levels.map(level => `<option value="${esc(level)}" ${level === pick ? 'selected' : ''}>${esc(level)}</option>`).join('')}</select>`
        : `<input name="effort:${esc(x.id)}" value="${esc(pick)}" placeholder="e.g. high" aria-label="Effort for ${esc(x.name)}" maxlength="40" autocomplete="off" spellcheck="false">`}
    </div>`;
  }).join('');
  return `<form class="sys-form pin-all" data-form="pin-all">${rows}
    <footer><button type="button" class="btn sm" data-act="preset-pin-all-cancel">Cancel</button><button type="submit" class="btn sm primary" ${SET.saving ? 'disabled' : ''}>Pin ${unrated.length} agent${unrated.length === 1 ? '' : 's'}</button></footer>
  </form>`;
}
ACT['preset-pin-all'] = () => { SET.form = null; SET.pinAll = true; settingsRender(); };
ACT['preset-pin-all-cancel'] = () => { SET.pinAll = false; settingsRender(); };
async function pinAllSave(form) {
  const picked = [...form.querySelectorAll('input[name="pin"]')].filter(el => el.checked).map(el => el.value);
  const efforts = Object.fromEntries([...form.querySelectorAll('[name^="effort:"]')].map(el => [el.name.slice(7), el.value.trim()]));
  const unpinned = picked.map(savedPreset).filter(x => x && efforts[x.id] && efforts[x.id].toLowerCase() !== 'default'), chosen = S.presets?.default || '';
  if (!unpinned.length) { SET.pinAll = false; settingsRender(); return; }
  SET.saving = true; settingsRender();
  try {
    for (const x of unpinned) {
      const about = presetRunner(x.agent)?.model || {}, effort = efforts[x.id];
      if (x.auto) await pinPreset({ agent:x.agent, model:about.picked || about.name || '', effort, access:'', name:'', default:x.id === chosen, showInPicker:x.showInPicker !== false, allowDelegation:true });
      else updateAgentPresets(await api(`/agent-presets/${encodeURIComponent(x.id)}`, { method:'PATCH', body:{ agent:x.agent, model:x.model, effort, access:x.access || '', name:x.name === presetAutoName(x.agent, x.model, x.effort, x.access) ? '' : x.name, showInPicker:x.showInPicker !== false, allowDelegation:x.allowDelegation !== false } }));
    }
    SET.pinAll = false;
  } catch (error) { toast(error.message); }
  SET.saving = false; settingsRender();
}
function agentsSetupHintHTML() {
  if (!showLocalAgentNotices() || !S.presets || agentNoticeDismissed(AGENTS_SETUP_HINT)) return '';
  const ready = (S.presets.presets || []).filter(x => x.available && x.agent !== 'penecho');
  if (!ready.length || ready.some(x => !x.auto && x.allowDelegation !== false && (x.effort || RUNTIME_EFFORT_AGENTS.has(x.agent) || presetDefaultEffort(x.agent, x.model, presetRunner(x.agent)?.model) || takesNoLevels(x.model, presetRunner(x.agent)?.model)))) return '';
  return agentNoticeHTML('Choose a model and effort for your agents, so their jobs are rated and the Orchestrator can assign them work.',
    'open-agents', 'Set model &amp; effort', 'dismiss-agents-setup-hint');
}
function refreshAgentsSetupHint() {
  const host = $('#agentsHint');
  if (!host) return;
  const html = agentsSetupHintHTML();
  if (host.innerHTML !== html) host.innerHTML = html;
}
ACT['dismiss-agents-rating-strip'] = () => { dismissAgentNotice(AGENTS_RATING_STRIP); settingsRender(); };
ACT['dismiss-agents-setup-hint'] = () => { dismissAgentNotice(AGENTS_SETUP_HINT); refreshAgentsSetupHint(); };
// What a saved agent hands its runner, in small type. One with the runner's own settings says what those are now.
function presetFacts(x) {
  if (!x.auto) { const run = presetRuns(x); return [run.model || 'default model', presetLevel(run.effort) || 'default effort'].join(' · '); }
  const m = presetRunner(x.agent)?.model;
  return m ? [m.picked || m.name || 'default model', presetLevel(m.pickedEffort || presetDefaultEffort(x.agent, m.picked, m)) || 'default effort'].join(' · ') : '';
}
function presetAccessTag(agent, access) {
  const normal = presetRunner(agent)?.access?.normal || (agent === 'dsh' || agent === 'codex' ? 'full' : '');
  if (access === 'full' && normal !== 'full') return 'full access';
  if (access === 'folders' && normal !== 'folders') return 'project folders';
  if (access === 'reviewed' && normal !== 'reviewed') return 'reviewed';
  return '';
}
const presetAutoName = (agent, model, effort, access) => [agentInfo(agent).name, model, presetLevel(effort), presetAccessTag(agent, access)].filter(Boolean).join(' · ');
// A saved agent left on Default runs with the model and effort the agent's own settings name, as its form shows them.
function presetRuns(x) {
  const m = presetRunner(x.agent)?.model;
  return { model:x.model || m?.name || '', effort:x.effort || presetDefaultEffort(x.agent, x.model, m) };
}
// Its name in the list, unless one was typed: those, or "default" where its settings name none.
function presetTitle(x) {
  if (x.auto || x.agent === 'penecho' || x.name !== presetAutoName(x.agent, x.model, x.effort, x.access)) return x.name;
  const run = presetRuns(x);
  return presetAutoName(x.agent, run.model || 'default model', run.effort || 'default', x.access);
}
// A preset named where workflows pick their models: the model goes in even when the preset leaves it to the agent's own settings,
// so two presets of one agent can be told apart. A name the person typed, and a preset already naming its model, stay as they are.
function wfPresetLabel(p) {
  const name = String(p?.name || p?.id || '');
  if (!name || p.model || name !== presetAutoName(p.agent, p.model, p.effort, p.access)) return name;
  const model = p.effectiveModel || presetRuns(p).model;
  return model ? presetAutoName(p.agent, model, p.effort, p.access) : name;
}
// What an agent may do with nobody there to ask (agents.js ACCESS): its own reviewer decides, only the run's folders, or everything.
const ACCESS_NAMES = { reviewed:'Reviewed', folders:'Project folders', full:'Full access' };
// What each Access choice means for a run, shown under the field (accessOf in agents.js).
const ACCESS_HINTS = {
  reviewed:'The agent\'s own safety check approves each command and turns down risky ones, or asks you in PenEcho when approval is needed.',
  folders:'Changes files only in this project\'s folders. Nobody is asked.',
  full:'Runs every command without asking, anywhere on this computer.',
};
function presetShouldShowFacts(x) {
  const facts = presetFacts(x);
  if (!facts) return false;
  const lowName = String(x.name || '').toLowerCase();
  if (!x.auto) return x.name !== presetAutoName(x.agent, x.model, x.effort, x.access);
  const m = presetRunner(x.agent)?.model;
  const model = String(m?.picked || m?.name || '').toLowerCase();
  const effort = String(m?.pickedEffort || presetDefaultEffort(x.agent, m?.picked, m)).toLowerCase();
  if (model && lowName.includes(model) && (!effort || lowName.includes(effort))) return false;
  return true;
}
// A saved preset whose CLI needs a fix or a sign-in says so, and takes you to Local providers.
function presetProviderFixHTML(x) {
  const runner = presetRunner(x.agent);
  if (runner?.state !== 'problem') return '';
  const signIn = (runner.problems || []).some(p => /sign[\s-]?in|log[\s-]?in|auth/i.test(`${p.title || ''} ${p.fix || ''}`));
  return `<button type="button" class="kind-tag is-amber is-link" data-act="open-setup" title="${esc(runner.problems?.[0]?.title || `${runner.name || x.agent} needs a fix`)}">${signIn ? 'Provider needs sign-in' : 'Provider needs fix'} → Fix</button>`;
}
// A CLI that is installed and ready but has no preset yet, on the shelf under Your preset agents.
function readyPresetRowHTML(x, chosen) {
  const about = presetRunner(x.agent)?.model, model = about?.picked || about?.name || '';
  const on = x.id === chosen;
  const add = SET.form?.from === x.id ? '' : `<button type="button" class="btn sm soft-accent" data-act="preset-copy" data-id="${esc(x.id)}">${ic('plus', 13)}Add preset</button>`;
  return `<div class="sys-row" data-preset="${esc(x.id)}">${av(x.agent, 28)}
    <span class="sys-text"><strong><span>${esc(x.name)}</span>${x.agent === 'penecho' ? '<span class="kind-tag">Built in</span>' : ''}</strong><small>${esc(model ? `Default model ${model}` : 'Default model')}</small></span>
    <span class="sys-acts">${on ? `<span class="sys-default" title="Every Ask in every project runs with it, unless a project or the Ask picks another">${ic('check', 13)}Default</span><button type="button" class="link" data-act="preset-default-clear" data-id="${esc(x.id)}">Clear</button>` : ''}${add}</span></div>`;
}
// One click turns Auto-assign (PenEcho Auto, auto-review, and Orchestrator sub-agents) on or off for this preset.
function presetOrchSwitchHTML(x) {
  const on = x.allowDelegation !== false;
  const say = on
    ? 'Exclude from Auto-assign (PenEcho Auto, auto-review, and Orchestrator sub-agents)'
    : 'Include in Auto-assign (PenEcho Auto, auto-review, and Orchestrator sub-agents)';
  return `<button type="button" class="preset-orch-switch" role="switch" aria-checked="${on}" title="${esc(say)}" aria-label="${esc(say)}" data-act="preset-orch-toggle" data-id="${esc(x.id)}" ${SET.saving ? 'disabled' : ''}>${ic(on ? 'check' : 'x', 12)}Auto-assign</button>`;
}
// A preset alone in its group takes Auto-assign from the group button, so its row carries no second copy.
function presetRowHTML(x, chosen, grouped = false, siblings = 0) {
  if (x.auto) return readyPresetRowHTML(x, chosen);
  const on = x.id === chosen, act = (name, label) => `<button type="button" class="link" data-act="${name}" data-id="${esc(x.id)}">${label}</button>`;
  const builtIn = x.agent === 'penecho' ? '<span class="kind-tag">Built in</span>' : '';
  // One chip says why a found agent isn't counted yet; its reason is in the title.
  const notRated = presetNotRated(x);
  const status = notRated ? `<span class="kind-tag is-amber" title="Jobs on the agent's default effort are not counted in ratings. Pin a model and effort so they are.">Not rated</span>`
    : '';
  const facts = !x.available ? esc(x.why || 'Not on this computer') : presetShouldShowFacts(x) ? esc(presetFacts(x)) : SET.pinned.has(x.id) ? 'Rated from next Run' : '';
  const shown = notRated ? facts.replace(/default effort$/, '<span class="is-amber-text">default effort</span>') : facts;
  const harness = `${agentInfo(x.agent).name} · `, title = presetTitle(x), shownTitle = grouped && title.startsWith(harness) ? title.slice(harness.length) : title;
  const noPrice = typeof presetNoPrice === 'function' && presetNoPrice(x)
    ? `<button type="button" class="kind-tag is-amber is-link" data-act="prices-open" data-id="${esc(x.id)}" title="PenEcho Auto and the Orchestrator can’t compare this agent’s cost. Click to get the price.">No price${ic('right', 11)}</button>` : '';
  const makeDefault = x.available ? `<button type="button" class="link is-quiet" data-act="preset-default" data-id="${esc(x.id)}">Make default</button>` : '';
  return `<div class="sys-row ${x.available ? '' : 'is-off'}" data-preset="${esc(x.id)}">${grouped ? '' : av(x.agent, 28)}
    <span class="sys-text"><strong><span>${esc(shownTitle)}</span>${builtIn}</strong>${shown ? `<small>${shown}</small>` : ''}</span>
    <span class="sys-acts">${presetProviderFixHTML(x)}${noPrice}${status}${grouped && siblings === 1 ? '' : presetOrchSwitchHTML(x)}${on ? `<span class="sys-default" title="Every Ask in every project runs with it, unless a project or the Ask picks another">${ic('check', 13)}Default</span>${act('preset-default-clear', 'Clear')}` : makeDefault}
      ${act('preset-edit', 'Edit')}${act('preset-remove', 'Remove')}</span></div>`;
}
// The levels most agents take, offered when nothing is known about the model, so effort can always be picked. A model its agent lists with no levels gets none, but one can still be typed.
const BASIC_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
function runnerEfforts(model, about) {
  if (about.fixed) return [];
  if (Object.hasOwn(about.effortsFor || {}, model)) return about.effortsFor[model];
  return about.efforts?.length ? about.efforts : BASIC_EFFORTS;
}
function effortHint(runner, model, about) {
  if (about.fixed) return `${runner.name} controls this in its own settings.`;
  const why = about.whyNone?.[model];
  return why ? `${why[0].toUpperCase()}${why.slice(1)}.` : '';
}
// Both settings pickers use the built-in agent's Cloud catalog, including when it is empty.
function cloudAgentModelOptions(about, picked) {
  const choices = about.choices || [];
  const stale = picked && !choices.includes(picked);
  const placeholder = choices.length ? `Default (${about.name || choices[0]})` : 'No Cloud models available';
  return (stale ? '<option data-unavailable selected disabled>Choose a Cloud model</option>' : '') +
    `<option value="">${esc(placeholder)}</option>` + choices.map(name =>
      `<option value="${esc(name)}" ${name === picked ? 'selected' : ''}>${esc(name)}</option>`).join('');
}
function presetModelHTML(runner, draft, about) {
  if (runner.id === 'penecho') return `<label><span>Model</span><select name="modelChoice" ${about.choices?.length ? '' : 'disabled'}>${cloudAgentModelOptions(about, draft.model)}</select></label>`;
  if (about.fixed) return `<label><span>Model</span><span>${esc(about.name || `Set in ${runner.name}`)}</span></label>`;
  const choices = [...new Set([about.picked, ...(about.choices || [])].filter(Boolean))];
  const custom = draft.customModel || Boolean(draft.model && !choices.includes(draft.model));
  const placeholder = about.name ? `Default (${about.name})` : `${runner.name}'s default`;
  const picker = choices.length ? `<label><span>Model</span><select name="modelChoice"><option value="">${esc(placeholder)}</option>${choices.map(model => `<option value="${esc(model)}" ${!custom && model === draft.model ? 'selected' : ''}>${esc(about.choiceLabels?.[model] || model)}</option>`).join('')}<option data-custom ${custom ? 'selected' : ''}>Type another model…</option></select></label>` : '';
  const input = !choices.length || custom ? `<label><span>${picker ? 'Custom model name' : 'Model'}</span><input name="model" value="${esc(draft.model)}" placeholder="${esc(placeholder)}" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false"></label>` : '';
  return `<div>${picker}${input}</div>`;
}
function presetEffortHTML(runner, draft, about) {
  if (about.fixed) return `<label><span>Effort</span></label><small>${esc(effortHint(runner, '', about))}</small>`;
  const targetModel = draft.model || about.name;
  const levels = runnerEfforts(targetModel, about), custom = draft.customEffort || Boolean(draft.effort && !levels.includes(draft.effort));
  const defaultEffort = presetDefaultEffort(runner.id, draft.model, about);
  const why = !levels.length ? effortHint(runner, targetModel, about) : '';
  // Pinning hides Default: its jobs would not be rated. It can still be typed. A model that takes no levels has only that one choice.
  const blank = draft.from && levels.length ? '' : `<option value="">${esc(defaultEffort ? `Default (${defaultEffort})` : levels.length ? 'Default' : 'None')}</option>`;
  const picker = `<label><span>Effort</span><select name="effortChoice">${blank}${levels.map(level => `<option value="${esc(level)}" ${!custom && level === draft.effort ? 'selected' : ''}>${esc(level)}</option>`).join('')}<option data-custom ${custom ? 'selected' : ''}>Type another effort…</option></select></label>`;
  const input = custom ? `<label><span>Custom effort</span><input name="effort" value="${esc(draft.effort)}" placeholder="e.g. high" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false"></label>` : '';
  const available = runnableAgents().some(a => a.id === runner.id);
  const rating = presetNotRated({ agent:runner.id, model:draft.model, effort:draft.effort, available })
    ? '<small class="preset-effort-rating">Default effort is not counted in ratings.</small>' : '';
  return `<div>${picker}${input}${why ? `<small>${esc(why)}</small>` : ''}${rating}</div>`;
}
function presetFormHTML() {
  const f = SET.form;
  const runners = S.agentCheck?.agents
    ? S.agentCheck.agents.filter(a => a.state !== 'missing' && runnableAgents().some(r => r.id === a.id))
    : runnableAgents().filter(r => r.id !== 'workbuddy').map(r => ({ id:r.id, name:r.name || agentInfo(r.id).name }));
  if (f.id && !runners.some(a => a.id === f.agent)) runners.push(presetRunner(f.agent) || { id:f.agent, name:agentInfo(f.agent).name });
  if (!runners.length) return '<p class="empty-line">No local provider can run yet. Install or fix one in <button type="button" class="sys-inline-link" data-act="open-setup">Local providers</button>.</p>';
  const r = runners.find(a => a.id === f.agent) || runners[0], m = r.model || {};
  return `<form class="sys-form" data-form="preset">
    <label><span>Local provider</span><select name="agent">${runners.map(a => `<option value="${esc(a.id)}" ${a.id === r.id ? 'selected' : ''}>${esc(a.name)}${a.state === 'problem' ? ' (needs fix)' : ''}</option>`).join('')}</select></label>
    ${presetModelHTML(r, f, m)}
    <div data-preset-effort>${presetEffortHTML(r, f, m)}</div>
    ${presetAccessHTML(r, f)}
    <label class="sys-wide ${r.access?.normal ? 'sys-span2' : ''}"><span>Name</span><input name="name" value="${esc(f.name)}" placeholder="${esc(presetAutoName(r.id, f.model, f.effort, f.access))}" maxlength="80" autocomplete="off"></label>
    ${r.access?.normal ? `<p class="sys-warn">${esc(presetAccessHint(r, f.access))}</p>` : ''}
    <fieldset class="preset-use"><legend>Where this preset is used</legend>
      <label><input type="checkbox" name="allowDelegation" aria-labelledby="presetAssignmentLabel" aria-describedby="presetAssignmentHint" ${f.allowDelegation ? 'checked' : ''}><span><span id="presetAssignmentLabel">Allow auto-assign</span><small id="presetAssignmentHint">Allow this preset for PenEcho Auto, auto-review, and Orchestrator sub-agents.</small></span></label>
    </fieldset>
    <footer><label class="sys-check"><input type="checkbox" name="makeDefault" ${f.makeDefault ? 'checked' : ''}><span>Default for every project</span></label>${presetTryHTML(f)}<button type="button" class="btn sm" data-act="preset-cancel">Cancel</button><button type="submit" class="btn sm primary" ${SET.saving ? 'disabled' : ''}>${f.id ? 'Save' : f.makeDefault ? 'Add &amp; make default' : 'Add preset'}</button></footer>
  </form>`;
}
// A short real run with the model and effort picked here, before they are saved. Its answer shows only while they stay picked.
const presetTryKey = f => [f.agent, f.model, f.effort].join('\n');
function presetTryHTML(f) {
  const t = SET.presetTry?.key === presetTryKey(f) ? SET.presetTry : null;
  const said = !t || t.running ? '' : t.ok ? `<span class="setup-tried ok preset-try-said">${ic('check', 14)}Answered</span>`
    : `<span class="preset-try-said is-failed" title="${esc(t.error)}">${esc(t.error || 'No answer')}</span>`;
  return `${said}<button type="button" class="btn sm" data-act="preset-try" ${t?.running ? 'disabled' : ''}>${t?.running ? '<i class="spin"></i>Testing' : t ? 'Test again' : 'Test run'}</button>`;
}
ACT['preset-try'] = async () => {
  const form = $('.sys-form[data-form="preset"]');
  if (!form || !SET.form) return;
  presetFormRead(form);
  const f = SET.form, key = presetTryKey(f), run = SET.presetTry = { key, running:true };
  settingsRender();
  try { Object.assign(run, (await api(`/agents/try/${encodeURIComponent(f.agent)}`, { method:'POST', body:{ model:f.model, effort:f.effort } })).tried); }
  catch (error) { Object.assign(run, { ok:false, error:error.message }); }
  run.running = false;
  if (SET.presetTry === run) settingsRender();
};
// Access options for a runner: "" is the runner's default; alternate modes depend on the runner (accessOf in agents.js).
function presetAccessOptions(a) {
  if (!a?.normal) return [];
  const list = [['', ACCESS_NAMES[a.normal]]];
  if (a.full && a.normal !== 'full') list.push(['full', ACCESS_NAMES.full]);
  if (a.reviewed && a.normal !== 'reviewed') list.push(['reviewed', ACCESS_NAMES.reviewed]);
  if (a.folders && a.normal !== 'folders') list.push(['folders', ACCESS_NAMES.folders]);
  return list;
}
function presetAccessHint(r, access) {
  const a = r.access;
  if (!a?.normal) return '';
  const options = presetAccessOptions(a);
  const effective = access && options.some(([v]) => v === access) ? access : a.normal;
  if (effective === 'full' && options.length === 1) return "Runs every command without asking, within this agent's own settings.";
  return ACCESS_HINTS[effective] || '';
}
function presetAccessHTML(r, f) {
  const options = presetAccessOptions(r.access);
  if (!options.length) return '';
  const multi = options.length > 1, selected = options.some(([v]) => v === f.access) ? f.access : '';
  return `<label><span>Access</span><select name="access" ${multi ? '' : 'disabled'}>${options.map(([v, label]) => `<option value="${v}" ${multi && v === selected ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
}
const compareSettingsAgentNames = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity:'base', numeric:true }) || a.name.localeCompare(b.name);
const settingsHosted = () => !S.thisComputer && typeof HOSTED !== 'undefined' && Boolean(HOSTED);
const savedPresetsCount = () => (S.presets?.presets || []).filter(p => !p.auto).length;
const presetRunnable = id => id !== 'workbuddy' && (typeof runnableAgents === 'function' ? runnableAgents().some(r => r.id === id) : presetRunner(id)?.state === 'ready');
// Installed and ready CLIs that have no preset yet: added from the shelf under Your preset agents, one by one or all at once.
const presetReadyToAdd = () => (S.presets?.presets || []).filter(x => x.auto && x.available && presetRunner(x.agent)?.state !== 'problem').sort(compareSettingsAgentNames);
const agentsScanning = () => Boolean(S.agentChecking || (!S.agentCheck && !S.agentCheckError));
// The effort a new preset starts with: none for PenEcho's own agent, a fixed model or one that takes no levels.
function presetStartEffort(agent, model, about) {
  if (!about || agent === 'penecho' || about.fixed) return '';
  const levels = runnerEfforts(model || about.name, about);
  return levels.length ? suggestedEffort(about, levels) : '';
}
// Two steps in one strip at the top of both Project agents tabs: the CLIs installed here, then the presets made from them.
function sysFlowStepHTML(tab, num, title, sub, { active = false, tone = '' } = {}) {
  return `<button type="button" class="sys-flow-step${active ? ' is-active' : ''}${tone === 'warn' ? ' is-warn' : ''}" data-act="settings-tab" data-tab="${tab}"${active ? ' aria-current="step"' : ''}>
    <span class="sys-flow-num">${num}</span><span class="sys-flow-copy"><strong>${title}</strong><small${tone === 'warn' ? ' class="is-amber"' : tone === 'ok' ? ' class="is-ok"' : ''}>${sub}</small></span></button>`;
}
const sysFlowHTML = (label, first, second) => `<nav class="sys-flow" aria-label="${label}">${first}<span class="sys-flow-arrow" aria-hidden="true">${ic('arrowRight', 15)}</span>${second}</nav>`;
function agentsFlowStripHTML(active) {
  let first, second;
  if (settingsHosted()) {
    const open = (HOSTED.computers || []).filter(pc => pc.open).length, ready = (S.agents || []).length;
    first = sysFlowStepHTML('setup', 1, 'Connected computers', open ? `${open} computer${open === 1 ? '' : 's'} connected` : 'Connect PenEcho on a computer', { active:active === 'setup', tone:open ? 'ok' : 'warn' });
    second = sysFlowStepHTML('agents', 2, 'Preset agents', `${ready} available`, { active:active === 'agents' });
  } else {
    const agents = S.agentCheck?.agents || [];
    const problems = agents.filter(a => a.state === 'problem').length || S.agentCheck?.problems || 0, ready = agents.filter(a => a.state === 'ready').length;
    const sub = agentsScanning() ? ['<i class="spin"></i>Checking local CLI tools…', '']
      : S.agentCheckError && !S.agentCheck ? ['Could not check local CLIs', 'warn']
      : problems ? [`${problems} ${problems === 1 ? 'needs' : 'need'} a fix · ${ready} ready`, 'warn']
      : ready ? [`${ready} ready on this computer`, 'ok'] : ['Install or sign in to a CLI tool', 'warn'];
    const saved = savedPresetsCount();
    first = sysFlowStepHTML('setup', 1, 'Local agent providers', sub[0], { active:active === 'setup', tone:sub[1] });
    second = sysFlowStepHTML('agents', 2, 'Preset agents', saved ? `${saved} saved preset${saved === 1 ? '' : 's'} active` : 'Pin model &amp; effort for Auto and Orchestrator', { active:active === 'agents' });
  }
  return sysFlowHTML('Project agents setup', first, second);
}
function agentsSectionHTML() {
  if (settingsHosted()) {
    const ready = [...(S.agents || [])].sort(compareSettingsAgentNames);
    const agentDesc = a => {
      if (a.id !== 'penecho') return 'Available via your computer';
      const models = Array.isArray(a.workers) ? a.workers.map(m => [m.displayName || m.name, m.defaultEffort ? `${m.defaultEffort} effort` : ''].filter(Boolean).join(' · ')).filter(Boolean) : [];
      return models.length ? `${models.join(', ')} · Runs on PenEcho Cloud credits` : 'Runs on PenEcho Cloud credits';
    };
    return `<section class="sys-sec" aria-labelledby="sysAgents"><header class="sys-head"><div><h2 id="sysAgents">Your agents</h2><p class="sys-sub">Working agents that pick up a request on a Task, work through the files, and report back. Set up custom presets in the PenEcho app on your computer.</p></div></header>
      ${ready.length ? `<div class="shelf-list">${ready.map(a => `<div class="sys-row">${av(a.id, 28)}<span class="sys-text"><strong><span>${esc(a.name)}</span>${a.builtIn || a.id === 'penecho' ? '<span class="kind-tag">Built in</span>' : ''}</strong><small>${esc(agentDesc(a))}</small></span><span class="sys-acts"><span class="sys-default">Ready</span></span></div>`).join('')}</div>` : '<p class="empty-line">Sign in or open PenEcho on a computer to manage custom agent presets.</p>'}
      <p class="sys-note">Custom agent presets are saved on the computer that runs PenEcho.</p>
    </section>`;
  }
  const all = S.presets?.presets || [], chosen = S.presets?.default || '';
  const saved = all.filter(x => !x.auto).sort(compareSettingsAgentNames), readyToAdd = presetReadyToAdd();
  const canNew = (S.agentCheck?.agents || []).some(a => a.state !== 'missing' && presetRunnable(a.id)) || readyToAdd.length > 0;
  const head = `<header class="sys-head"><div><h2 id="sysAgents">Your preset agents</h2><p class="sys-sub">Saved <strong>provider + model + effort</strong> profiles used by Tasks, PenEcho Auto, and Orchestrator. Save the same model at several efforts (e.g. high and medium) so Auto learns which fits each job.</p></div>${!S.presets || SET.form || !canNew || !saved.length ? '' : `<button type="button" class="btn sm" data-act="preset-new">${ic('plus', 14)}New preset</button>`}</header>`;
  if (!S.presets) return `<section class="sys-sec" aria-labelledby="sysAgents">${head}<p class="empty-line">Restart PenEcho to save agents here.</p></section>`;
  const editing = (x, n) => SET.form?.id === x.id ? `<div class="sys-row is-editing">${presetFormHTML()}</div>` : presetRowHTML(x, chosen, true, n);
  const formInGroup = SET.form?.group && saved.some(x => x.agent === SET.form.group);
  const empty = saved.length ? ''
    : agentsScanning() && !readyToAdd.length ? '<div class="sys-empty" role="status"><i class="spin"></i><strong>Checking local providers…</strong></div>'
    : SET.form && !SET.form.id && !SET.form.from ? ''
    : `<div class="sys-empty"><strong>No preset agents yet</strong><p>${canNew ? 'Pick a local provider, a model and an effort, so Auto and the Orchestrator can use it.' : 'Install or sign in to a CLI tool in Local providers first.'}</p>
      <div class="sys-empty-acts">${canNew ? `<button type="button" class="btn sm primary" data-act="preset-new">${ic('plus', 14)}New preset</button>` : `<button type="button" class="btn sm primary" data-act="open-setup">Go to Local providers →</button>`}</div></div>`;
  const ready = readyToAdd.length ? `<section class="sys-sec sys-ready" aria-labelledby="sysReadyProviders">
      <header class="sys-head"><div><h2 id="sysReadyProviders">Ready to add from Local providers</h2><p class="sys-sub">These CLIs are installed and ready but have no preset yet. Add one so Auto and the Orchestrator can use it.</p></div>
        <button type="button" class="btn sm soft-accent" data-act="preset-quick-add-all" ${SET.saving || SET.form ? 'disabled' : ''}>Quick-add all (${readyToAdd.length})</button></header>
      <div class="shelf-list">${readyToAdd.map(x => SET.form?.from === x.id ? `${presetRowHTML(x, chosen)}<div class="sys-row is-editing is-pinning">${presetFormHTML()}</div>` : presetRowHTML(x, chosen)).join('')}</div>
    </section>` : '';
  return `<section class="sys-sec" aria-labelledby="sysAgents">${head}
    ${agentsRatingStripHTML(saved)}
    ${SET.form && !SET.form.id && !SET.form.from && !formInGroup ? presetFormHTML() : ''}
    ${saved.length ? presetGroupsHTML(saved, editing) : empty}
    ${chosen || !saved.length ? '' : '<p class="sys-note">No default: each project picks its own working agent, or an agent that already builds.</p>'}
  </section>${ready}`;
}
// Saved presets grouped by provider (Claude Code, Codex…).
function presetGroups(saved) {
  const groups = new Map();
  for (const x of saved) { if (!groups.has(x.agent)) groups.set(x.agent, []); groups.get(x.agent).push(x); }
  return [...groups].map(([agent, list]) => ({ agent, name:agentInfo(agent).name, list }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity:'base', numeric:true }));
}
function presetGroupState(list) {
  const on = list.filter(x => x.allowDelegation !== false).length;
  return { on, state:on === list.length ? 'true' : on ? 'mixed' : 'false' };
}
// The button reads On, Off or a count, and one click turns Auto-assign on for the whole group, or off when it is all on.
function presetGroupButtonHTML(group) {
  const { on, state } = presetGroupState(group.list), n = group.list.length;
  const icon = state === 'mixed' ? 'minus' : state === 'true' ? 'check' : 'x';
  const say = state === 'true'
    ? `Turn off Auto-assign for all ${group.name} presets (PenEcho Auto, auto-review, and Orchestrator sub-agents)`
    : `Turn on Auto-assign for all ${group.name} presets (PenEcho Auto, auto-review, and Orchestrator sub-agents)`;
  return `<button type="button" class="preset-batch" aria-pressed="${state}" title="${esc(say)}" aria-label="${esc(say)}" data-act="preset-orch-group" data-agent="${esc(group.agent)}" ${SET.saving ? 'disabled' : ''}>${ic(icon, 13)}Auto-assign${state === 'mixed' ? `<em>${on}/${n}</em>` : ''}</button>`;
}
function presetGroupsHTML(saved, row) {
  return `<div class="preset-groups">${presetGroups(saved).map(g => {
    const addLabel = esc(`Add preset for ${g.name}`);
    const add = !SET.form && !SET.saving && presetRunnable(g.agent)
      ? `<button type="button" class="icon-btn" id="preset-group-add-${esc(g.agent)}" data-act="preset-group-add" data-agent="${esc(g.agent)}" aria-label="${addLabel}" title="${addLabel}">${ic('plus', 16)}</button>` : '';
    return `<section class="preset-group" data-harness="${esc(g.agent)}" aria-label="${esc(g.name)}">
      <header class="preset-group-head">${av(g.agent, 24)}<strong>${esc(g.name)}</strong><span class="preset-group-count">${g.list.length}</span>
        ${add}<span class="preset-batches">${presetGroupButtonHTML(g)}</span></header>
      ${SET.form?.group === g.agent ? presetFormHTML() : ''}
      <div class="shelf-list">${g.list.map(x => row(x, g.list.length)).join('')}</div></section>`;
  }).join('')}</div>`;
}
// Turns the Orchestrator on or off for some presets, one PATCH each, and redraws once at the end. A preset an older version hid from the pickers shows again.
async function presetsSetDelegation(list, allow) {
  const change = list.filter(x => (x.allowDelegation !== false) !== allow);
  if (SET.saving || !change.length) return 0;
  SET.saving = true; settingsRender();
  let done = 0;
  try {
    for (const x of change) { updateAgentPresets(await api(`/agent-presets/${encodeURIComponent(x.id)}`, { method:'PATCH', body:{ allowDelegation:allow, ...(x.showInPicker === false ? { showInPicker:true } : {}) } })); done++; }
  } catch (error) { toast(error.message); }
  SET.saving = false; settingsRender();
  return done;
}
const presetsOfHarness = agent => (S.presets?.presets || []).filter(x => !x.auto && x.agent === agent);
ACT['preset-orch-group'] = async el => {
  const list = presetsOfHarness(el.dataset.agent);
  const allow = !list.every(x => x.allowDelegation !== false);
  await presetsSetDelegation(list, allow);
};
ACT['preset-orch-toggle'] = async el => {
  const x = savedPreset(el.dataset.id); if (!x) return;
  await presetsSetDelegation([x], x.allowDelegation === false);
};
// Quick-add all: one saved preset for each ready CLI, with its default model and a suggested effort.
ACT['preset-quick-add-all'] = async () => {
  const list = presetReadyToAdd(), chosen = S.presets?.default || '';
  if (SET.saving || !list.length) return;
  SET.saving = true; settingsRender();
  let added = 0;
  try {
    for (const x of list) {
      const about = presetRunner(x.agent)?.model || {}, model = about.picked || about.name || '';
      if (await pinPreset({ agent:x.agent, model, effort:presetStartEffort(x.agent, model, about), access:'', name:'', default:x.id === chosen, showInPicker:true, allowDelegation:true })) added++;
    }
  } catch (error) { toast(error.message); }
  SET.saving = false; settingsRender();
  if (added) toast(`Added ${added} preset${added === 1 ? '' : 's'} for Auto and Orchestrator.`);
};
// Agents, their usage limits, and the prices of their models on one page. penecho.ai has none of its own.
const AGENTS_PRICES = '#agents/prices';
const AGENTS_LIMITS = '#agents/limits';
const agentsHavePrices = () => typeof pricesHere === 'function' && pricesHere();
const agentsHaveLimits = () => !settingsHosted() && typeof agentsLimitsSectionHTML === 'function';
const agentsPricesUp = () => settingsUp() && sysTabNow() === 'agents' && SET.agentsTab === 'prices' && agentsHavePrices();
const agentsLimitsUp = () => settingsUp() && sysTabNow() === 'agents' && SET.agentsTab === 'limits' && agentsHaveLimits();
function agentsTabsHTML() {
  const onPrices = agentsPricesUp(), onLimits = agentsLimitsUp(), n = priceWanted().length, saved = savedPresetsCount();
  const tab = (id, label, chosen, more = '') => `<button type="button" role="tab" id="agentsTab-${id}" aria-selected="${chosen}" aria-controls="sysPanel" data-act="agents-tab" data-tab="${id}">${label}${more}</button>`;
  return [
    tab('agents', saved ? `Presets (${saved})` : 'Presets', !onPrices && !onLimits),
    agentsHaveLimits() ? tab('limits', 'Usage & Limits', onLimits) : '',
    agentsHavePrices() ? tab('prices', 'Model prices', onPrices, n ? `<em class="setup-count" title="${n} with no price">${n}</em>` : '') : '',
  ].filter(Boolean).join('');
}
ACT['agents-tab'] = el => { PRICES.target = ''; const sub = el.dataset.tab === 'prices' ? 'prices' : el.dataset.tab === 'limits' ? 'limits' : ''; openSettings('agents', { sub }); };
const savedPreset = id => (S.presets?.presets || []).find(x => x.id === id);
// Pinning a found agent (copy) opens under its row with its model and an effort already chosen: the one it shows, unless its model is known not to take it.
// Pinning the default keeps it the default.
function openPresetForm(x, copy = false, makeDefault = false) {
  const r = presetRunner(x?.agent)?.model;
  const model = copy ? r?.picked || r?.name || '' : x?.model || '', from = copy && x?.auto ? x.id : '';
  const shown = r?.pickedEffort || presetDefaultEffort(x?.agent, r?.picked, r);
  const effort = !copy ? x?.effort || '' : shown && !levelNotTaken(r, model, shown) ? shown : from ? suggestedEffort(r || {}, runnerEfforts(model || r?.name, r || {})) : '';
  SET.pinAll = false;
  SET.presetTry = null;
  SET.form = { id:copy ? '' : x?.id || '', from, agent:x?.agent || runnableAgents()[0]?.id || '', model, effort, access:copy ? '' : x?.access || '',
    name:copy || !x || x.name === presetAutoName(x.agent, x.model, x.effort, x.access) ? '' : x.name,
    makeDefault:makeDefault || Boolean(x && (!copy || from) && x.id === S.presets?.default),
    showInPicker:x?.showInPicker !== false, allowDelegation:copy || x?.allowDelegation !== false };
  settingsRender();
  requestAnimationFrame(() => $('.sys-form select, .sys-form input')?.focus());
}
ACT['preset-new'] = () => openPresetForm(null);
function openProviderPresetForm(agent, group = '') {
  const about = presetRunner(agent)?.model || {}, model = about.picked || about.name || '';
  SET.pinAll = false;
  SET.presetTry = null;
  SET.form = { id:'', from:'', group, agent, model, effort:presetStartEffort(agent, model, about), access:'', name:'', makeDefault:false, showInPicker:true, allowDelegation:true };
  settingsRender();
  requestAnimationFrame(() => {
    const form = $('.sys-form[data-form="preset"]');
    form?.scrollIntoView?.({ block:'nearest' });
    form?.querySelector('select, input')?.focus({ preventScroll:true });
  });
}
ACT['preset-group-add'] = el => {
  const { agent } = el.dataset;
  if (!SET.form && !SET.saving && presetRunnable(agent)) openProviderPresetForm(agent, agent);
};
// + Create preset on a Local providers row opens Preset agents with the same provider already selected.
ACT['setup-create-preset'] = el => {
  openSettings('agents');
  if (typeof EMBED !== 'undefined' && EMBED) return;
  openProviderPresetForm(el.dataset.agent);
};
ACT['preset-copy'] = el => openPresetForm(savedPreset(el.dataset.id), true);
ACT['preset-edit'] = el => openPresetForm(savedPreset(el.dataset.id));
// A found agent is pinned before it becomes the default, so the agent that handles most Works is rated.
ACT['preset-pin-default'] = el => openPresetForm(savedPreset(el.dataset.id), true, true);
function closePresetForm() {
  const group = SET.form?.group;
  SET.form = null;
  settingsRender();
  if (group) document.getElementById(`preset-group-add-${group}`)?.focus();
}
ACT['preset-cancel'] = closePresetForm;
function updateAgentPresets(presets) {
  S.presets = presets;
  refreshAgentsSetupHint();
  if (typeof loadPrices === 'function') loadPrices(true);
  if (S.quickStart && typeof refreshQuickStart === 'function') refreshQuickStart();
}
async function presetCall(path, method, body) {
  try { updateAgentPresets(await api(`/agent-presets${path}`, { method, body })); return true; }
  catch (error) { toast(error.message); return false; }
  finally { settingsRender(); }
}
ACT['preset-default'] = el => presetCall('/default', 'POST', { id:el.dataset.id });
ACT['preset-default-clear'] = () => presetCall('/default', 'POST', { id:'' });
ACT['preset-remove'] = el => {
  const x = savedPreset(el.dataset.id); if (!x) return;
  presetCall(`/${encodeURIComponent(x.id)}`, 'DELETE').then(ok => ok && toast(`Removed ${x.name}`, { label:'Undo', fn:() => api('/agent-presets', { method:'POST', body:{ agent:x.agent, model:x.model, effort:x.effort, access:x.access || '', name:x.name, showInPicker:x.showInPicker, allowDelegation:x.allowDelegation } }).then(r => { updateAgentPresets(r); settingsRender(); }).catch(error => toast(error.message)) }));
};
function presetFormRead(form) {
  const f = SET.form, data = new FormData(form);
  const picker = form.querySelector('[name="modelChoice"]');
  f.customModel = Boolean(picker?.querySelector('option[data-custom]')?.selected);
  f.agent = String(data.get('agent') || f.agent);
  const previousModel = f.model;
  if (!picker?.querySelector('option[data-unavailable]')?.selected) {
    f.model = String(picker && !f.customModel ? data.get('modelChoice') || '' : data.get('model') || '').trim();
  }
  const effortPicker = form.querySelector('[name="effortChoice"]');
  f.customEffort = Boolean(effortPicker?.querySelector('option[data-custom]')?.selected);
  f.effort = String(effortPicker && !f.customEffort ? data.get('effortChoice') || '' : data.get('effort') || '').trim();
  const about = presetRunner(f.agent)?.model || {};
  if (f.model !== previousModel && !f.customEffort && !runnerEfforts(f.model || about.name, about).includes(f.effort)) f.effort = '';
  if (data.has('access')) f.access = String(data.get('access') || '');
  f.name = String(data.get('name') || '').trim(); f.makeDefault = data.get('makeDefault') === 'on';
  f.showInPicker = true; f.allowDelegation = data.has('allowDelegation');
}
// Saves a new preset and remembers it as pinned on this visit. It gives the new preset's id.
async function pinPreset(body) {
  const before = new Set((S.presets?.presets || []).map(x => x.id));
  updateAgentPresets(await api('/agent-presets', { method:'POST', body }));
  const made = (S.presets?.presets || []).find(x => !before.has(x.id));
  if (made) SET.pinned.add(made.id);
  return made;
}
async function presetSave(form) {
  presetFormRead(form);
  if (SET.form.from && (!SET.form.effort || SET.form.effort.toLowerCase() === 'default') && !takesNoLevels(SET.form.model, presetRunner(SET.form.agent)?.model)) { toast('Choose an effort, so its jobs are rated.'); return; }
  const f = SET.form, body = { agent:f.agent, model:f.model, effort:f.effort, access:f.access || '', name:f.name || '', default:f.makeDefault,
    showInPicker:f.showInPicker, allowDelegation:f.allowDelegation };
  SET.saving = true; settingsRender();
  try {
    if (f.from) {
      const made = await pinPreset(body);
      if (made) toast(`Pinned ${made.name}. Its jobs are rated from the next Run.`, { label:'Undo', fn:() => presetCall(`/${encodeURIComponent(made.id)}`, 'DELETE') });
    } else updateAgentPresets(f.id ? await api(`/agent-presets/${encodeURIComponent(f.id)}`, { method:'PATCH', body }) : await api('/agent-presets', { method:'POST', body }));
    if (!f.makeDefault && f.id && S.presets.default === f.id) updateAgentPresets(await api('/agent-presets/default', { method:'POST', body:{ id:'' } }));
  } catch (error) {
    toast(error.message);
    SET.saving = false; settingsRender();
    return;
  }
  SET.saving = false;
  closePresetForm();
}
