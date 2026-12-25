// PenEcho Cloud and the keys of other services.
// ---------- Providers: PenEcho Cloud and Canvas AI keys ----------
// The providers an API key can be for, picked from tiles as in magpie's Add a provider, but only well-known ones (PE-446): the makers'
// own APIs, relays that serve many makers' models on one key, and model servers on this computer. Each fills in its address and a
// model; the address can still be changed, and Custom takes any address in either format. One with several regions is one tile, and
// the form picks the region. A server on this computer needs no key: it is sent one it ignores. Partners come first, and a region's
// fourth item opens the partner's key page through PenEcho Cloud.
const KEY_KINDS = [['partner', 'Partners'], ['vendor', 'Vendors'], ['relay', 'Relays'], ['local', 'On this computer']];
const KEY_SERVICES = [
  { id:'kimi', kind:'partner', label:'Kimi', icon:'kimi', mono:true, model:'kimi-k3', regions:[['Global', 'https://api.moonshot.ai/v1', 'kimi-global-api', 'https://penecho.ai/go/kimi-global'], ['China', 'https://api.moonshot.cn/v1', 'kimi-china-api', 'https://penecho.ai/go/kimi-china']] },
  { id:'kimi-coding', kind:'partner', label:'Kimi Code', icon:'kimi', mono:true, model:'k3', regions:[['', 'https://api.kimi.com/coding/v1', 'kimi-global-coding', 'https://penecho.ai/go/kimi-code']] },
  { id:'linkmodel', kind:'partner', label:'LinkModel', icon:'linkmodel', regions:[['', 'https://api.linkmodel.ai/v1', '', 'https://penecho.ai/go/linkmodel']] },
  { id:'anthropic', kind:'vendor', label:'Anthropic', icon:'claude-color', format:'anthropic', model:'claude-opus-4-8', regions:[['', 'https://api.anthropic.com']] },
  { id:'openai', kind:'vendor', label:'OpenAI', icon:'openai', mono:true, model:'gpt-5.6-sol', regions:[['', 'https://api.openai.com/v1']] },
  { id:'gemini', kind:'vendor', label:'Google Gemini', icon:'gemini-color', regions:[['', 'https://generativelanguage.googleapis.com/v1beta/openai']] },
  { id:'deepseek', kind:'vendor', label:'DeepSeek', icon:'deepseek-color', regions:[['', 'https://api.deepseek.com/v1', 'deepseek-global-api']] },
  { id:'xai', kind:'vendor', label:'xAI', icon:'xai', mono:true, regions:[['', 'https://api.x.ai/v1', 'xai-global-api']] },
  { id:'mistral', kind:'vendor', label:'Mistral', icon:'mistral-color', regions:[['', 'https://api.mistral.ai/v1', 'mistral-global-api']] },
  { id:'qwen', kind:'vendor', label:'Qwen', icon:'qwen-color', regions:[['Singapore', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'qwen-global-global-api'], ['China', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-china-global-api'], ['US', 'https://dashscope-us.aliyuncs.com/compatible-mode/v1', 'qwen-us-global-api']] },
  { id:'glm', kind:'vendor', label:'Zhipu GLM', icon:'zhipu-color', regions:[['Global', 'https://api.z.ai/api/paas/v4', 'zai-global-api'], ['China', 'https://open.bigmodel.cn/api/paas/v4', 'zhipu-global-api']] },
  { id:'minimax', kind:'vendor', label:'MiniMax', icon:'minimax-color', model:'MiniMax-M3', regions:[['Global', 'https://api.minimax.io/v1', 'minimax-global-api'], ['China', 'https://api.minimaxi.com/v1', 'minimax-china-api']] },
  { id:'groq', kind:'vendor', label:'Groq', icon:'groq', mono:true, regions:[['', 'https://api.groq.com/openai/v1', 'groq-global-api']] },
  { id:'openrouter', kind:'relay', label:'OpenRouter', icon:'openrouter', mono:true, regions:[['', 'https://openrouter.ai/api/v1', 'openrouter-global-api']] },
  { id:'siliconflow', kind:'relay', label:'SiliconFlow', icon:'siliconcloud-color', regions:[['Global', 'https://api.siliconflow.com/v1', 'siliconflow-global-global-api'], ['China', 'https://api.siliconflow.cn/v1', 'siliconflow-global-api']] },
  { id:'together', kind:'relay', label:'Together AI', icon:'together-color', regions:[['', 'https://api.together.xyz/v1']] },
  { id:'opencode', kind:'relay', label:'OpenCode', icon:'opencode', mono:true, regions:[['Zen', 'https://opencode.ai/zen/v1', 'opencode-zen-global-api'], ['Go', 'https://opencode.ai/zen/go/v1', 'opencode-go-global-api']] },
  { id:'ollama', kind:'local', label:'Ollama', icon:'ollama', mono:true, localKey:'ollama', regions:[['', 'http://localhost:11434/v1']] },
  { id:'lmstudio', kind:'local', label:'LM Studio', icon:'lmstudio', mono:true, localKey:'lm-studio', regions:[['', 'http://localhost:1234/v1']] },
  { id:'custom', kind:'custom', label:'Custom', regions:[['', '']] },
].map(s => ({ format:'openai', model:'', ...s, regions:s.regions.map(([label, url, preset = '', keyUrl = '']) => ({ label, url, preset, keyUrl })) }));
const keyService = id => KEY_SERVICES.find(s => s.id === id) || keyService('custom');
// The provider and region a saved key is for: by its preset, else by its address, else Custom.
function keyPlaceOf(c) {
  for (const by of [r => r.preset && r.preset === c.apiPreset, (r, s) => r.url && r.url === c.apiUrl && s.format === c.apiFormat]) {
    for (const s of KEY_SERVICES) { const region = s.regions.findIndex(r => by(r, s)); if (region >= 0) return { s, region }; }
  }
  return { s:keyService('custom'), region:0 };
}
// OpenCode serves each model in its own format, so the server saves the exact path (/messages or /chat/completions) and sends the
// x-opencode-session header OpenCode asks for. The form shows the base address that was picked.
const keyFormUrl = c => (/^opencode-(?:zen|go)-global-api$/.test(c?.apiPreset || '') ? String(c.apiUrl || '').replace(/\/(?:messages|chat\/completions)$/, '') : c?.apiUrl || '');
const keyHost = url => { try { return new URL(url).host; } catch { return url || ''; } };
// Its logo (one in black only turns white in Dark), or a key for Custom.
const keyIconHTML = s => (s?.icon ? `<img class="pk-img ${s.mono ? 'is-mono' : ''}" src="lines/provider-icons/${s.icon}.svg" alt="" draggable="false">` : ic('key', 15));
// What a saved key is for, in a word: the provider, with its region when it has more than one; a custom one by its address.
function keyPlaceLabel(c) {
  const { s, region } = keyPlaceOf(c), r = s.regions[region];
  return s.id === 'custom' ? keyHost(c.apiUrl) : s.regions.length > 1 ? `${s.label} · ${r.label}` : s.label;
}
// The Canvas's own settings routes, which keep the keys. Keys never come back from them: only whether one is saved.
async function settingsCall(path, body) {
  const response = await fetch(`/api/settings${path}`, { method:body ? 'POST' : 'GET', credentials:'same-origin', cache:'no-store', headers:body ? { 'content-type':'application/json', accept:'application/json' } : { accept:'application/json' }, ...(body ? { body:JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'That did not work. Try again.');
  return data;
}
async function loadKeys() {
  SET.keysAsked = true;
  if (!S.thisComputer) { SET.keys = []; SET.keysError = ''; return; }
  try { const data = await settingsCall('/connections'); SET.keys = data.connections || []; SET.keysError = ''; }
  catch (error) { SET.keysError = error.message; }
  if ((S.shelfPage === 'agents' && SET.agentsTab === 'canvas') || S.shelfPage === 'providers') settingsRender();
}
const CLI_NAMES = { 'kimi-cli':'Kimi CLI', 'codex-cli':'Codex CLI', 'claude-cli':'Claude CLI' };
// A relay supplies the connection, but the model keeps its maker's identity.
function keyModelService(c) {
  const model = String(c.apiModel || '').toLowerCase().split('/').pop();
  const families = [['openai', /^(gpt-|o[1-9](?:-|$)|chatgpt-)/], ['kimi', /^(kimi-|moonshot-)/], ['anthropic', /^claude-/], ['deepseek', /^deepseek-/], ['gemini', /^gemini-/], ['qwen', /^qwen/], ['glm', /^glm-/], ['minimax', /^minimax-/], ['xai', /^grok-/], ['mistral', /^(mistral|mixtral|codestral|magistral)/]];
  const family = families.find(([, pattern]) => pattern.test(model));
  return family ? keyService(family[0]) : keyPlaceOf(c).s;
}
function keyRowHTML(c, active = canvasAiChosen()) {
  if (c.provider !== 'api') {
    return `<div class="sys-row is-off"><span class="sys-mark">${ic('x', 15)}</span><span class="sys-text"><strong>${esc(CLI_NAMES[c.provider] || c.name)}</strong><small>No longer used. Configure this CLI in its own agent settings.</small></span><span class="sys-acts">${c.removable ? `<button type="button" class="link" data-act="key-remove" data-id="${esc(c.id)}">Remove</button>` : ''}</span></div>`;
  }
  const { s } = keyPlaceOf(c), modelService = keyModelService(c);
  const place = keyPlaceLabel(c), label = modelService.id !== s.id ? `${modelService.label} · via ${place}` : place;
  // The key Canvas AI uses says so; another can be made the one in a click.
  const inUse = c.id === active;
  const use = inUse ? '<button type="button" class="link" data-act="settings-tab" data-tab="canvas-ai">Open Canvas AI →</button>'
    : c.hasApiKey ? `<button type="button" class="btn sm soft-accent" data-act="key-use" data-id="${esc(c.id)}">Use in Canvas AI</button>` : '';
  return `<div class="sys-row" data-key="${esc(c.id)}"><span class="sys-mark">${keyIconHTML(modelService)}</span><span class="sys-text"><strong><span>${esc(c.apiModel || c.name)}</span>${inUse ? '<span class="kind-tag is-accent">Active in Canvas AI</span>' : ''}</strong><small>${esc([label, s.localKey ? '' : c.hasApiKey ? 'key saved' : 'no key'].filter(Boolean).join(' · '))}</small></span>
    <span class="sys-acts">${use}<button type="button" class="link" data-act="key-edit" data-id="${esc(c.id)}">Edit</button>${c.removable ? `<button type="button" class="link" data-act="key-remove" data-id="${esc(c.id)}">Remove</button>` : ''}</span></div>`;
}
// Add a provider: a find box, then a tile for each provider under its kind. A dot marks one that has a key saved already.
const keyFindText = s => [s.label, s.id, ...s.regions.flatMap(r => [r.label, keyHost(r.url)])].join(' ').toLowerCase();
const keyFound = (s, q) => !q || keyFindText(s).includes(q.trim().toLowerCase());
function keyPickerHTML() {
  const q = SET.keyFind || '', saved = new Set((SET.keys || []).filter(c => c.provider === 'api').map(c => keyPlaceOf(c).s.id));
  const kinds = KEY_KINDS.map(([kind, title]) => {
    const list = KEY_SERVICES.filter(s => s.kind === kind);
    return `<div class="pk-kind" ${list.some(s => keyFound(s, q)) ? '' : 'hidden'}><h4>${title}</h4><div class="pk-grid">${list.map(s => `<button type="button" class="pk-tile" data-act="key-pick" data-service="${s.id}" data-find="${esc(keyFindText(s))}" title="${esc(s.regions.map(r => keyHost(r.url)).join(' · '))}" ${keyFound(s, q) ? '' : 'hidden'}>${keyIconHTML(s)}<span>${esc(s.label)}</span>${saved.has(s.id) ? '<i class="pk-dot" title="Key saved"></i>' : ''}</button>`).join('')}</div></div>`;
  }).join('');
  const none = KEY_SERVICES.every(s => s.kind === 'custom' || !keyFound(s, q));
  return `<div class="sys-picker" role="group" aria-label="Add a provider">
    <div class="pk-head"><input id="pkFind" class="pk-find" type="search" value="${esc(q)}" placeholder="Find a provider" aria-label="Find a provider" autocomplete="off" autocapitalize="off" spellcheck="false"><span class="sys-gap"></span><button type="button" class="btn sm" data-act="key-pick" data-service="custom">${ic('plus', 14)}Custom</button><button type="button" class="btn sm" data-act="key-pick-close">Close</button></div>
    ${kinds}
    <p class="pk-none" ${none ? '' : 'hidden'}>Nothing called “<span>${esc(q.trim())}</span>”. <button type="button" class="link" data-act="key-pick" data-service="custom">Add it as Custom</button></p>
  </div>`;
}
// Finding hides tiles in place, so the box keeps its focus and what is typed.
function keyFindApply(box) {
  SET.keyFind = box.value;
  const picker = box.closest('.sys-picker'), q = box.value.trim().toLowerCase();
  picker.querySelectorAll('.pk-tile').forEach(t => { t.hidden = Boolean(q) && !t.dataset.find.includes(q); });
  picker.querySelectorAll('.pk-kind').forEach(g => { g.hidden = !g.querySelector('.pk-tile:not([hidden])'); });
  const none = picker.querySelector('.pk-none');
  none.hidden = Boolean(picker.querySelector('.pk-tile:not([hidden])'));
  none.querySelector('span').textContent = box.value.trim();
}
document.addEventListener('input', e => { if (e.target.matches?.('.pk-find')) keyFindApply(e.target); });
document.addEventListener('keydown', e => {
  if (!e.target.matches?.('.pk-find')) return;
  // Enter takes the first provider found; Escape empties the box, then closes.
  if (e.key === 'Enter') { e.preventDefault(); e.target.closest('.sys-picker').querySelector('.pk-tile:not([hidden])')?.click(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (e.target.value) { e.target.value = ''; keyFindApply(e.target); } else ACT['key-pick-close'](); }
});
// Found models open in a list of our own: a datalist's popup cannot scroll in the Windows app and runs off the window.
function keyModelBoxHTML(k, s) {
  const models = k.models || [];
  return `<span class="sys-combo"><input name="model" value="${esc(k.model)}" placeholder="${esc(s.model || 'model name')}" autocomplete="off" autocapitalize="off" spellcheck="false" required${models.length ? ' role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="sysKeyModels"' : ''}>${models.length ? `<button type="button" class="sys-combo-open" tabindex="-1" aria-label="Show models">${ic('down', 14)}</button><ul id="sysKeyModels" class="sys-models" role="listbox" hidden>${models.map((m, i) => `<li id="sysKeyModel${i}" role="option" aria-selected="false" data-model="${esc(m)}" title="${esc(m)}">${esc(m)}</li>`).join('')}</ul>` : ''}</span>`;
}
// Typing narrows the list; opening it any other way shows every model, the one in the box marked.
function keyModelsShow(combo, typed = false) {
  const input = combo.querySelector('input'), list = combo.querySelector('.sys-models'); if (!list) return;
  const q = typed ? input.value.trim().toLowerCase() : '';
  let first = null;
  for (const li of list.children) {
    li.hidden = Boolean(q) && !li.dataset.model.toLowerCase().includes(q);
    li.classList.toggle('is-on', li.dataset.model === input.value.trim());
    if (!li.hidden && !first) first = li;
  }
  list.hidden = !first;
  input.setAttribute('aria-expanded', String(!list.hidden));
  keyModelsMark(combo, typed ? first : list.querySelector('li.is-on:not([hidden])'));
}
function keyModelsMark(combo, li) {
  const input = combo.querySelector('input');
  combo.querySelectorAll('.sys-models li[aria-selected="true"]').forEach(x => x.setAttribute('aria-selected', 'false'));
  if (li) { li.setAttribute('aria-selected', 'true'); li.scrollIntoView({ block:'nearest' }); input.setAttribute('aria-activedescendant', li.id); }
  else input.removeAttribute('aria-activedescendant');
}
function keyModelsHide(combo) {
  const list = combo?.querySelector('.sys-models'); if (!list || list.hidden) return;
  list.hidden = true;
  combo.querySelector('input').setAttribute('aria-expanded', 'false');
  keyModelsMark(combo, null);
}
function keyModelsPick(combo, li) {
  const input = combo.querySelector('input');
  input.value = li.dataset.model;
  if (SET.key) SET.key.model = li.dataset.model;
  keyModelsHide(combo);
  input.focus();
}
document.addEventListener('focusin', e => { const combo = e.target.closest?.('.sys-combo'); if (combo && e.target.matches('input')) keyModelsShow(combo); });
document.addEventListener('focusout', e => { const combo = e.target.closest?.('.sys-combo'); if (combo && !combo.contains(e.relatedTarget)) keyModelsHide(combo); });
document.addEventListener('input', e => { const combo = e.target.closest?.('.sys-combo'); if (combo) keyModelsShow(combo, true); });
// The list sits inside the Model label, so a click there must not reach the label or the form.
document.addEventListener('mousedown', e => { if (e.target.closest?.('.sys-combo .sys-models, .sys-combo-open')) e.preventDefault(); });
document.addEventListener('click', e => {
  const combo = e.target.closest?.('.sys-combo'); if (!combo) return;
  const li = e.target.closest('.sys-models li');
  if (li) { e.preventDefault(); keyModelsPick(combo, li); return; }
  if (e.target.closest('.sys-combo-open')) {
    e.preventDefault();
    const input = combo.querySelector('input');
    if (combo.querySelector('.sys-models').hidden) { keyModelsShow(combo); input.focus(); } else keyModelsHide(combo);
    return;
  }
  if (e.target.matches('input') && combo.querySelector('.sys-models')?.hidden) keyModelsShow(combo);
});
document.addEventListener('keydown', e => {
  const combo = e.target.closest?.('.sys-combo'), list = combo?.querySelector('.sys-models'); if (!list || e.isComposing) return;
  const shown = [...list.children].filter(li => !li.hidden), at = list.querySelector('li[aria-selected="true"]');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (list.hidden) { keyModelsShow(combo); return; }
    const i = shown.indexOf(at), step = e.key === 'ArrowDown' ? 1 : -1;
    keyModelsMark(combo, shown[i < 0 ? (step > 0 ? 0 : shown.length - 1) : Math.min(shown.length - 1, Math.max(0, i + step))]);
  } else if (e.key === 'Enter' && !list.hidden && at) { e.preventDefault(); keyModelsPick(combo, at); }
  else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); keyModelsHide(combo); }
});
function keyFormHTML() {
  const k = SET.key;
  if (k.picking) return keyPickerHTML();
  const s = keyService(k.service), local = Boolean(s.localKey), keyUrl = (s.regions[k.region] || s.regions[0]).keyUrl;
  const seg = (act, field, list) => `<div class="seg" role="radiogroup">${list.map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === k[field]}" data-act="${act}" data-value="${esc(v)}"><span>${esc(label)}</span></button>`).join('')}</div>`;
  return `<form class="sys-form" data-form="key">
    <div class="pk-chosen sys-wide"><span class="sys-mark">${keyIconHTML(s)}</span><strong>${esc(s.label)}</strong>
      ${s.id === 'custom' ? seg('key-format', 'format', [['openai', 'OpenAI format'], ['anthropic', 'Anthropic format']]) : s.regions.length > 1 ? seg('key-region', 'region', s.regions.map((r, i) => [i, r.label])) : ''}
      <span class="sys-gap"></span><button type="button" class="link" data-act="key-change">Change</button></div>
    <label class="sys-wide"><span>Address</span><input name="url" value="${esc(k.url)}" placeholder="https://…/v1" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
    <label><span>Model</span><span class="sys-inline">${keyModelBoxHTML(k, s)}<button type="button" class="btn sm" data-act="key-models" ${k.busy ? 'disabled' : ''}>List models</button></span></label>
    ${local ? '' : `<label class="sys-wide"><span>API key</span><span class="sys-inline"><input name="key" type="password" value="${esc(k.key)}" placeholder="${k.id && k.hasKey ? 'Saved. Type a new one to replace it.' : 'Paste your key'}" autocomplete="off" ${k.id && k.hasKey ? '' : 'required'}>${keyUrl ? `<a class="sys-get-key" href="${esc(keyUrl)}" target="_blank" rel="noopener noreferrer">Get a key ↗</a>` : ''}</span></label>`}
    ${k.id ? '' : `<label class="sys-check sys-wide"><input type="checkbox" name="useNow" ${k.useNow ? 'checked' : ''}><span>Use for Canvas AI right away</span></label>`}
    ${k.said ? `<p class="sys-said ${k.ok ? 'ok' : 'bad'}" role="status">${k.ok ? ic('check', 14) : ''}${esc(k.said)}</p>` : ''}
    <footer><button type="button" class="btn sm" data-act="key-test" ${k.busy ? 'disabled' : ''}>Test</button><span class="sys-gap"></span><button type="button" class="btn sm" data-act="key-cancel">Cancel</button><button type="submit" class="btn sm primary" ${k.busy ? 'disabled' : ''}>${k.id ? 'Save' : 'Add provider'}</button></footer>
  </form>`;
}
function cloudRowHTML() {
  const a = S.cloudAccount, m = presetRunner('penecho')?.model, credits = a?.credits?.available ?? m?.credits;
  if (a?.signedIn || m?.signedIn) {
    const left = credits !== null && credits !== undefined && Number.isFinite(Number(credits)) ? `${Number(credits).toLocaleString()} credits` : '';
    const models = SET.cloud?.models?.length ? 'Cloud models ready in Canvas AI' : SET.cloudLoading ? 'Loading Cloud models…' : '';
    return `<div class="sys-row"><span class="sys-mark is-cloud">${ic('cloud', 15)}</span><span class="sys-text"><strong><span>PenEcho Cloud</span><span class="kind-tag is-green">Connected</span></strong><small>${esc([a?.name || 'Signed in', left, models].filter(Boolean).join(' · '))}</small></span><span class="sys-acts"><button type="button" class="btn sm soft-accent" data-act="settings-tab" data-tab="canvas-ai">Pick Cloud model →</button></span></div>`;
  }
  return `<div class="sys-row"><span class="sys-mark is-cloud">${ic('cloud', 15)}</span><span class="sys-text"><strong>PenEcho Cloud</strong><small>Models paid with credits. No key needed.</small></span><span class="sys-acts"><button type="button" class="btn sm" data-act="cloud-sign-in">Sign in</button></span></div>`;
}
