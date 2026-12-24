// The model the Canvas's own AI uses.
// ---------- Canvas AI: the model the Canvas's own AI uses ----------
// The Canvas keeps this choice in the browser (core.js selectedAiConnectionId): a key of your own by its id, or a PenEcho Cloud model
// as hosted:<id> under the signed-in account. This page is on the same origin, so it reads and writes the very same entries.
const CANVAS_AI = 'penecho-ai-connection-id';
const localAiKey = () => `${CANVAS_AI}:local:${location.origin}`;
const hostedAiKey = () => {
  if (!SET.cloud?.account) return '';
  const isCloud = typeof HOSTED !== 'undefined' && HOSTED;
  return `${CANVAS_AI}:${SET.cloud.origin || (isCloud ? location.origin : 'https://penecho.ai')}:${SET.cloud.account}:${isCloud ? 'cloud' : 'local'}:hosted`;
};
const notifyCanvasSettingsChanged = () => { if (typeof window !== 'undefined') window.PenEchoCanvasShell?.syncSettings?.(); };
const canvasAiSettingsOpen = () => S.shelfPage === 'agents' && SET.agentsTab === 'canvas';
const cloudSignInNeeded = () => S.cloudAccount?.signedIn === false && !S.cloudAccount.unavailable;
function refreshCloudSettings(previous, account) {
  const who = a => [a?.signedIn, a?.origin, a?.id || a?.name].join('\n');
  if (account && !account.unavailable && who(account) !== who(previous)) {
    // Discard requests and results from before sign-in, sign-out or a switch to another account.
    SET.cloudAccountVersion++;
    SET.cloud = SET.suggest = null;
    SET.cloudAsked = SET.cloudLoading = SET.suggestAsked = false;
  }
  if ((canvasAiSettingsOpen() || S.shelfPage === 'providers' || (S.shelfPage === 'settings' && SET.tab === 'general')) && $('#view')) settingsRender();
}
async function loadCloudModels() {
  if (SET.cloudLoading) return;
  const version = SET.cloudAccountVersion;
  SET.cloudAsked = SET.cloudLoading = true;
  SET.cloudRefreshAt = Infinity;
  let catalog = null;
  try {
    const response = typeof HOSTED !== 'undefined' && HOSTED && typeof hostedFetch === 'function'
      ? await hostedFetch('/cloud/models', { method:'GET' })
      : await fetch('/api/cloud/models', { credentials:'same-origin', cache:'no-store', headers:{ accept:'application/json' } });
    const body = response.ok ? await response.json() : null;
    if (body) catalog = { account:String(body.accountId || ''), origin:String(body.origin || ''), models:(Array.isArray(body.models) ? body.models : [])
      .filter(m => m.available === true && m.enabled !== false && !m.retiredAt && Number(m.multiplier) >= 0).sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)) };
  } catch { /* Settings offers a retry. */ }
  if (version !== SET.cloudAccountVersion) return;
  SET.cloud = catalog;
  SET.cloudLoading = false;
  SET.cloudRefreshAt = Date.now() + (catalog ? 300_000 : 60_000);
  if (canvasAiSettingsOpen() || S.shelfPage === 'providers') settingsRender();
  // orchestrator.js is the computer's only: penecho.ai leaves it out (PE-640).
  if (typeof paintPrices === 'function') paintPrices();
}
function canvasAiChosen() {
  const hosted = hostedAiKey(), store = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  if (hosted && store(`${hosted}:selected`) === 'true') return store(hosted);
  return store(localAiKey()) || (store(CANVAS_AI).startsWith('hosted:') ? '' : store(CANVAS_AI));
}
function canvasAiModelMeta(keys) {
  const own = (keys || []).filter(c => c.provider === 'api' && c.hasApiKey), cloud = SET.cloud?.models || [], chosen = canvasAiChosen();
  const known = [...own.map(c => c.id), ...cloud.map(m => `hosted:${m.id}`)], value = known.includes(chosen) ? chosen : '';
  const selectedOwn = own.find(c => c.id === value), selectedCloud = cloud.find(m => `hosted:${m.id}` === value);
  const currentLabel = selectedOwn ? (selectedOwn.apiModel || selectedOwn.name) : selectedCloud ? (selectedCloud.displayName || selectedCloud.name || selectedCloud.id) : '';
  return { own, cloud, value, currentLabel, none: !own.length && !cloud.length };
}
function canvasAiOptionsHTML(meta) {
  const { own, cloud, value } = meta;
  return [
    ...(value ? [] : ['<option value="" selected>Choose a model</option>']),
    ...(cloud.length ? [`<optgroup label="PenEcho Cloud">${cloud.map(m => `<option value="hosted:${esc(m.id)}" ${`hosted:${m.id}` === value ? 'selected' : ''}>${esc(m.displayName || m.name || m.id)}</option>`).join('')}</optgroup>`] : []),
    ...(own.length ? [`<optgroup label="Your API keys">${own.map(c => `<option value="${esc(c.id)}" ${c.id === value ? 'selected' : ''}>${esc(c.apiModel || c.name)}</option>`).join('')}</optgroup>`] : []),
  ].join('');
}
function canvasAiCardHTML(keys) {
  const signIn = cloudSignInNeeded();
  if (!signIn && (!SET.cloudAsked || Date.now() >= SET.cloudRefreshAt)) loadCloudModels();
  const meta = canvasAiModelMeta(keys);
  const providersLink = (label = 'Manage API providers') => `<button type="button" class="link sys-canvas-providers" data-act="open-providers" data-focus-id="sysTab-providers">${label}</button>`;
  let hint = meta.currentLabel
    ? `${esc(`Currently using ${meta.currentLabel}`)} · ${providersLink()}`
    : `Pick which model answers when you draw on a Canvas. ${providersLink()}`;
  let actions = '';
  if (meta.none) {
    if (S.thisComputer) actions = `<button type="button" class="btn sm primary" data-act="settings-go-keys">${ic('plus', 14)}Add API provider</button>`;
    if (signIn) {
      hint = `Sign in to PenEcho Cloud${S.thisComputer ? ' or add an API provider' : ''} to pick a model for Canvas AI. ${providersLink('API providers')}`;
      actions += '<button type="button" class="btn sm" data-act="cloud-sign-in">Sign in to Cloud</button>';
    } else {
      const status = SET.cloudLoading ? 'Loading Cloud models…' : SET.cloud ? 'No Cloud models are available.' : 'Couldn’t load Cloud models.';
      hint = `${S.cloudAccount?.signedIn ? 'Signed in to PenEcho Cloud. ' : ''}${status} ${providersLink('API providers')}`;
      if (!SET.cloudLoading && !SET.cloud) actions += '<button type="button" class="btn sm" data-act="canvas-ai-retry">Retry</button>';
    }
  }
  return `<div class="sys-canvas-ai" aria-label="Canvas AI model">
    <div class="sys-canvas-ai-copy">
      <div class="sys-canvas-ai-top">${ic('pen', 16)}<strong id="settingsCanvasAiTitle" tabindex="-1">Canvas AI</strong>${meta.currentLabel ? `<span class="kind-tag is-accent">${esc(meta.currentLabel)}</span>` : ''}${SET.canvasAiSaved ? `<span class="sys-saved" role="status">${ic('check', 13)}${esc(SET.canvasAiSaved)}</span>` : ''}</div>
      <p>The <b>drawing Canvas answer AI</b> — answers right beside your strokes when you tap AI, circle ink, or turn on Auto AI.</p>
      <small>${hint}</small>
    </div>
    <div class="sys-canvas-ai-pick">
      ${meta.none
        ? actions
        : `<select id="settingsCanvasAiSelect" class="sys-pick sys-canvas-pick" data-canvas-ai aria-label="Model for Canvas AI">${canvasAiOptionsHTML(meta)}</select>${canvasAiEffortHTML()}`}
    </div>
  </div>`;
}
ACT['canvas-ai-retry'] = button => {
  const hadFocus = document.activeElement === button;
  loadCloudModels();
  settingsRender();
  if (hadFocus) $('#settingsCanvasAiTitle')?.focus({ preventScroll:true });
};
// How hard Canvas AI thinks: the same choice as the effort menu in the Canvas AI bar (core.js keeps it as penecho-ai-effort).
const CANVAS_AI_EFFORT = 'penecho-ai-effort';
const CANVAS_AI_EFFORTS = [['config', 'Default effort'], ['none', 'No thinking'], ['low', 'Low effort'], ['medium', 'Medium effort'], ['high', 'High effort'], ['max', 'Max effort']];
function canvasAiEffort() {
  const v = lsGet(CANVAS_AI_EFFORT, '').trim().toLowerCase();
  return v && v.length <= 128 && !/[\r\n\0]/.test(v) ? v : (typeof HOSTED !== 'undefined' && HOSTED ? 'high' : 'config');
}
function canvasAiEffortHTML() {
  const now = canvasAiEffort(), known = CANVAS_AI_EFFORTS.some(([v]) => v === now);
  return `<select id="settingsCanvasAiEffort" class="sys-pick sys-canvas-effort" data-canvas-effort aria-label="Thinking effort for Canvas AI">${[...CANVAS_AI_EFFORTS, ...(known ? [] : [[now, `${now} effort`]])].map(([v, label]) => `<option value="${esc(v)}" ${v === now ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
}
document.addEventListener('change', e => {
  const box = e.target;
  if (!box.matches?.('select[data-canvas-effort]') || !box.value) return;
  lsSet(CANVAS_AI_EFFORT, box.value);
  SET.canvasAiSaved = 'Saved';
  notifyCanvasSettingsChanged();
  requestAnimationFrame(settingsRender);
});
// Makes a PenEcho Cloud model (hosted:<id>) or a saved key the one Canvas AI uses, in the entries the Canvas reads. It throws when storage fails.
function selectCanvasAiConnection(id) {
  const hosted = hostedAiKey();
  if (id.startsWith('hosted:')) {
    if (hosted) { localStorage.setItem(hosted, id); localStorage.setItem(`${hosted}:selected`, 'true'); }
    localStorage.setItem(CANVAS_AI, id);
  } else {
    localStorage.setItem(localAiKey(), id);
    localStorage.setItem(CANVAS_AI, id);
    if (hosted) localStorage.setItem(`${hosted}:selected`, 'false');
  }
  notifyCanvasSettingsChanged();
}
document.addEventListener('change', e => {
  const box = e.target;
  if (!box.matches?.('select[data-canvas-ai]') || !box.value) return;
  try {
    selectCanvasAiConnection(box.value);
    SET.canvasAiSaved = 'Saved';
  } catch (error) { toast(error.message); }
  requestAnimationFrame(settingsRender);
});
// Two steps in one strip at the top of API providers and Canvas AI: connect a provider, then pick the model Canvas AI uses.
function canvasFlowStripHTML(active) {
  const keys = SET.keys || [], own = keys.filter(c => c.provider === 'api' && c.hasApiKey).length;
  const cloud = Boolean(S.cloudAccount?.signedIn || presetRunner('penecho')?.model?.signedIn);
  const sources = [cloud ? 'PenEcho Cloud' : '', own ? `${own} API key${own === 1 ? '' : 's'}` : ''].filter(Boolean);
  const meta = canvasAiModelMeta(keys);
  const pick = meta.currentLabel ? [`Using ${esc(meta.currentLabel)}`, 'ok'] : meta.none ? ['Pick a model after connecting a provider', ''] : ['Choose a model', 'warn'];
  return sysFlowHTML('Canvas AI setup',
    sysFlowStepHTML('providers', 1, 'API providers', sources.length ? esc(sources.join(' · ')) : 'No provider connected yet', { active:active === 'providers', tone:sources.length ? '' : 'warn' }),
    sysFlowStepHTML('canvas-ai', 2, 'Canvas AI', pick[0], { active:active === 'canvas-ai', tone:pick[1] }));
}
function penechoSectionHTML() {
  if (!SET.keysAsked) loadKeys();
  if (!cloudSignInNeeded() && (!SET.cloudAsked || Date.now() >= SET.cloudRefreshAt)) loadCloudModels();
  const keys = SET.keys || [], active = canvasAiChosen();
  return `${canvasFlowStripHTML('providers')}<section class="sys-sec" aria-label="API providers">
    <div class="sys-subsec">
      <div class="sys-subhead"><div><h3>PenEcho Cloud</h3><p class="sys-note">Zero-key managed models for Canvas AI, paid with PenEcho Cloud credits.</p></div></div>
      <div class="shelf-list">${cloudRowHTML()}</div>
    </div>
    <div class="sys-subsec" id="sysKeys">
      <div class="sys-subhead">
        <div><h3>Your API keys &amp; local model servers</h3><p class="sys-note">Used strictly by <strong>Canvas AI</strong> (drawing answers &amp; handwriting). Project agents use <button type="button" class="sys-inline-link" data-act="open-setup">Local providers</button> instead.</p></div>
        ${!S.thisComputer || SET.key ? '' : `<button type="button" class="btn sm" data-act="key-new">${ic('plus', 14)}Add API provider</button>`}
      </div>
      ${S.thisComputer ? `
        ${SET.key && !SET.key.id ? keyFormHTML() : ''}
        <div class="shelf-list">${keys.length ? keys.map(c => SET.key?.id === c.id ? `<div class="sys-row is-editing">${keyFormHTML()}</div>` : keyRowHTML(c, active)).join('') : (SET.key && !SET.key.id ? '' : '<p class="empty-line sys-empty-keys">No API provider yet. Add one above, or use PenEcho Cloud credits.</p>')}</div>
        ${SET.keysError ? `<p class="sys-note is-bad">${esc(SET.keysError)}</p>` : ''}
      ` : '<p class="empty-line">Custom API keys are saved privately on the computer that runs PenEcho.</p>'}
    </div>
  </section>`;
}
// A new key starts at Add a provider; a saved one opens its form, keeping its own preset while its address stays the same.
function keyFormFor(c) {
  const { s, region } = c ? keyPlaceOf(c) : { s:null, region:0 };
  SET.keyFind = '';
  return { id:c?.id || '', picking:!c, useNow:!c, service:s?.id || '', region, format:c?.apiFormat || 'openai', url:keyFormUrl(c), model:c?.apiModel || '', key:'', hasKey:Boolean(c?.hasApiKey),
    saved:c ? { service:s.id, url:keyFormUrl(c), preset:c.apiPreset || '' } : null, effort:c?.effort || '', models:[], said:'', ok:false, busy:false };
}
// The box to fill first: a server on this computer needs only a model, Custom an address, the rest a key.
function keyFocus() {
  const k = SET.key; if (!k) return;
  if (k.picking) { $('#pkFind')?.focus(); return; }
  const s = keyService(k.service), box = s.localKey ? 'model' : s.id === 'custom' && !k.url ? 'url' : k.id && k.hasKey ? 'model' : 'key';
  $(`.sys-form[data-form="key"] [name="${box}"]`)?.focus();
}
function openKeyForm(c) {
  SET.key = keyFormFor(c);
  settingsRender();
  requestAnimationFrame(keyFocus);
}
ACT['key-new'] = () => openKeyForm(null);
// A tile fills in the provider's address and model; the same provider again keeps what was typed.
ACT['key-pick'] = el => {
  const k = SET.key; if (!k) return;
  const s = keyService(el.dataset.service);
  if (s.id !== k.service) Object.assign(k, { service:s.id, region:0, format:s.format, url:s.regions[0].url, model:s.model, models:[], said:'' });
  k.picking = false; SET.keyFind = '';
  settingsRender();
  requestAnimationFrame(keyFocus);
};
ACT['key-pick-close'] = () => { const k = SET.key; if (k?.service) k.picking = false; else SET.key = null; settingsRender(); requestAnimationFrame(keyFocus); };
ACT['key-change'] = () => { keyFormRead(); SET.key.picking = true; settingsRender(); requestAnimationFrame(keyFocus); };
// Another region moves the address with it, unless it was changed by hand.
ACT['key-region'] = el => {
  keyFormRead();
  const k = SET.key, s = keyService(k.service), was = s.regions[k.region], i = Number(el.dataset.value);
  if (!s.regions[i]) return;
  if (!k.url || k.url === was?.url) k.url = s.regions[i].url;
  Object.assign(k, { region:i, models:[], said:'' });
  settingsRender();
};
ACT['key-format'] = el => { keyFormRead(); Object.assign(SET.key, { format:el.dataset.value === 'anthropic' ? 'anthropic' : 'openai', models:[], said:'' }); settingsRender(); };
// From an Ask held for credits, or Canvas AI with no model: Providers, with a new key's form open.
ACT['open-keys'] = () => { SET.key = keyFormFor(null); openProviders(); requestAnimationFrame(() => document.getElementById('sysKeys')?.scrollIntoView({ block:'start' })); };
ACT['settings-go-keys'] = ACT['open-keys'];
ACT['key-use'] = el => {
  const c = (SET.keys || []).find(x => x.id === el.dataset.id); if (!c) return;
  try { selectCanvasAiConnection(c.id); SET.canvasAiSaved = 'Saved'; }
  catch (error) { toast(error.message); }
  settingsRender();
};
ACT['key-edit'] = el => openKeyForm((SET.keys || []).find(c => c.id === el.dataset.id));
ACT['key-cancel'] = () => { SET.key = null; settingsRender(); };
function keyFormRead() {
  const form = $('.sys-form[data-form="key"]'), k = SET.key; if (!form || !k) return null;
  const data = new FormData(form);
  k.url = String(data.get('url') || '').trim(); k.model = String(data.get('model') || '').trim(); k.key = String(data.get('key') || '').trim();
  const useNow = form.querySelector('[name="useNow"]');
  if (useNow) k.useNow = Boolean(useNow.checked);
  const s = keyService(k.service), r = s.regions[k.region] || s.regions[0];
  // The address of a known provider stays that provider's; one changed by hand is a key for another address in the same format.
  const apiPreset = r.preset && k.url === r.url ? r.preset : k.saved && k.saved.service === s.id && k.saved.url === k.url ? k.saved.preset : '';
  return { provider:'api', apiFormat:s.id === 'custom' ? k.format : s.format, apiUrl:k.url, apiModel:k.model, apiKey:s.localKey || k.key, apiPreset, effort:k.effort };
}
async function keyBusy(fn) {
  const k = SET.key; if (!k || k.busy) return;
  k.busy = true; k.said = ''; settingsRender();
  try { await fn(k); } catch (error) { k.said = error.message; k.ok = false; }
  if (SET.key !== k) return;
  k.busy = false; settingsRender();
  // Found models open at once under Model, ready to pick.
  const combo = k.showModels && $('.sys-form[data-form="key"] .sys-combo');
  if (combo) { combo.querySelector('input').focus(); keyModelsShow(combo); }
  k.showModels = false;
}
ACT['key-models'] = () => { const connection = keyFormRead(); keyBusy(async k => { const r = await settingsCall('/connections/models', { id:k.id, connection }); k.models = r.models || []; k.said = `${k.models.length} models found. Pick one in Model.`; k.ok = true; k.showModels = k.models.length > 0; }); };
ACT['key-test'] = () => { const connection = keyFormRead(); keyBusy(async k => { const r = await settingsCall('/connections/test', { id:k.id, connection }); k.said = r.message || 'It answered.'; k.ok = true; }); };
function keySave() {
  const connection = keyFormRead();
  keyBusy(async k => {
    const r = await settingsCall('/connections', { action:'save', ...(k.id ? { id:k.id } : {}), connection });
    SET.keys = r.connections || SET.keys; SET.key = null;
    // A new key is what Canvas AI uses when that box was left ticked, and the first key of your own is until something else is chosen.
    if ((k.useNow || !canvasAiChosen()) && r.savedId) { try { selectCanvasAiConnection(r.savedId); } catch { /* The Canvas asks for a model instead. */ } }
    // Show the persisted result now, without waiting for the independent CLI scan.
    settingsRender();
  });
}
ACT['key-remove'] = async el => {
  const c = (SET.keys || []).find(x => x.id === el.dataset.id); if (!c) return;
  if (!confirm(`Remove ${c.apiModel || CLI_NAMES[c.provider] || c.name}? Its saved key is deleted from this computer.`)) return;
  try { const r = await settingsCall('/connections', { action:'delete', id:c.id }); SET.keys = r.connections || []; settingsRender(); }
  catch (error) { toast(error.message); }
};
