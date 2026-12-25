// Privacy, what is installed, and the apps.
// Two private choices, at the bottom of General and only on this computer: anonymous action counts and anonymous
// agent/model ratings. Nothing is requested on pages other than this one, nor while the section is hidden.
function helpImproveSectionHTML(lang) {
  const runtime = String(window.PENECHO_CONFIG?.runtime || 'device');
  if ((typeof HOSTED !== 'undefined' && HOSTED) || !S.thisComputer || runtime === 'cloud' || runtime === 'viewer') return '';
  if (!SET.usageAsked) void loadUsageStatus();
  const status = SET.usage, busy = SET.usageBusy || !status;
  // Both are on by default: while the GET is in flight show them on and waiting, never flashing off.
  const enabled = status ? status.enabled === true : true;
  const ratingsEnabled = status ? status.ratingsEnabled === true : true;
  const text = lang === 'zh' ? {
    head:'帮助我们改进 PenEcho',
    usageTitle:'分享匿名使用次数',
    usageHelp:'帮助我们改进 PenEcho。仅统计操作次数（如“开始了一次运行”），绝不包含项目或任务名称、文件、提示词、画作或路径。',
    ratingsTitle:'分享匿名模型评分',
    ratingsHelp:'每天自动分享各 Agent 应用、模型与推理强度的匿名使用体验计数：多少次运行让你满意，多少次你在下一次请求中要求修正，以及耗时与 Token。绝不包含项目信息、文件、提示词、请求内容或代码。penecho.ai 用它发布真实评分，让每个人的初始选择更准确。',
    preview:'查看发送内容',
  } : {
    head:'Help us improve PenEcho',
    usageTitle:'Share anonymous usage counts',
    usageHelp:'Helps us improve PenEcho by counting actions only, like “started a Run”. Never includes project or Task names, files, prompts, drawings, or paths.',
    ratingsTitle:'Share anonymous model ratings',
    ratingsHelp:'Sends anonymous daily experience counts for each agent app, model and effort automatically: how many Runs gave you what you wanted, how many your next Ask had to fix, plus time and tokens. Never any project info, files, prompts, Asks or code. penecho.ai uses them to publish real-world ratings and better starting picks for everyone.',
    preview:'See what is sent',
  };
  const row = (id, title, help, checked, act) => sysSwitchRowHTML(id, title, help, checked, `${busy ? 'disabled ' : ''}data-act="${act}"`);
  const preview = (enabled || ratingsEnabled) && status?.report ? `<details class="sys-usage-details" id="usageStatsPreview" ${SET.usageOpen ? 'open' : ''}><summary data-act="usage-stats-preview">${text.preview}</summary><pre>${esc(JSON.stringify(status.report, null, 2))}</pre></details>` : '';
  return `<section class="sys-sec" id="sysHelpImproveSec" aria-labelledby="sysHelpImprove"><header class="sys-head"><div><h2 id="sysHelpImprove">${text.head}</h2></div></header>
    <div class="shelf-list">
      ${row('usageStatsToggle', text.usageTitle, text.usageHelp, enabled, 'usage-stats-toggle')}
      ${row('modelRatingsToggle', text.ratingsTitle, text.ratingsHelp, ratingsEnabled, 'model-ratings-toggle')}
      ${preview}
    </div>
  </section>`;
}
async function loadUsageStatus(force = false) {
  if (SET.usageBusy || (SET.usageAsked && !force)) return;
  SET.usageAsked = true; SET.usageBusy = true;
  let loaded = false;
  try {
    const r = await fetch('/api/usage-stats', { credentials:'same-origin', cache:'no-store', headers:{ accept:'application/json' } });
    const data = await r.json().catch(() => null);
    if (!r.ok || typeof data?.enabled !== 'boolean' || typeof data?.ratingsEnabled !== 'boolean') throw new Error('Could not load privacy preferences.');
    SET.usage = data; loaded = true;
    if (data.enabled !== true && data.ratingsEnabled !== true) SET.usageOpen = false;
  } catch { /* Keep the last confirmed state; the next Settings opening retries. */ }
  SET.usageBusy = false;
  if ((loaded || force) && S.shelfPage === 'settings' && SET.tab === 'general') settingsRender();
}
// One switch at a time: the other keeps its own state and data.
async function saveUsagePreferences(changes) {
  if (SET.usageBusy || !SET.usage) return;
  SET.usageBusy = true; settingsRender();
  let failed = false;
  try {
    const r = await fetch('/api/usage-stats', { method:'POST', credentials:'same-origin', cache:'no-store', headers:{ 'content-type':'application/json', accept:'application/json' }, body:JSON.stringify(changes) });
    const data = await r.json().catch(() => null);
    if (!r.ok || typeof data?.enabled !== 'boolean' || typeof data?.ratingsEnabled !== 'boolean') throw new Error(data?.error || 'Could not save the privacy preferences.');
    SET.usage = data;
    if (data.enabled !== true && data.ratingsEnabled !== true) SET.usageOpen = false;
  } catch (error) { failed = true; toast(error.message); }
  SET.usageBusy = false;
  // A failed opt-out stays in effect in server memory: re-read so Settings never shows a stale ON switch.
  if (failed) await loadUsageStatus(true);
  else if (S.shelfPage === 'settings' && SET.tab === 'general') settingsRender();
}
ACT['usage-stats-toggle'] = () => saveUsagePreferences({ enabled: SET.usage?.enabled !== true });
ACT['model-ratings-toggle'] = () => saveUsagePreferences({ ratingsEnabled: SET.usage?.ratingsEnabled !== true });
ACT['usage-stats-preview'] = () => {
  SET.usageOpen = !SET.usageOpen;
  settingsRender();
  if (SET.usageOpen) void loadUsageStatus(true);
};

async function loadSuggestStatus() {
  const version = SET.cloudAccountVersion;
  SET.suggestAsked = true;
  const path = typeof HOSTED !== 'undefined' && HOSTED ? '/api/v1/apps/penecho-llm/suggest/status' : '/api/suggest/status';
  let access = null;
  try {
    const r = await fetch(path, { credentials:'same-origin', cache:'no-store', headers:{ accept:'application/json' } });
    const data = r.ok ? await r.json().catch(() => null) : null;
    access = data?.access || data || null;
  } catch { /* Show the default allowance. */ }
  if (version !== SET.cloudAccountVersion) return;
  SET.suggest = access;
  if (canvasAiSettingsOpen()) settingsRender();
}
async function saveSuggestPrefs(paidEnabled, dailyCreditLimit) {
  const version = SET.cloudAccountVersion;
  const path = typeof HOSTED !== 'undefined' && HOSTED ? '/api/v1/apps/penecho-llm/suggest/preferences' : '/api/suggest/preferences';
  SET.suggestBusy = true; settingsRender();
  try {
    const body = { paidEnabled: Boolean(paidEnabled), ...(dailyCreditLimit !== undefined ? { dailyCreditLimit: Number(dailyCreditLimit) } : {}) };
    const r = await (typeof HOSTED !== 'undefined' && HOSTED && typeof hostedCall === 'function'
      ? hostedCall(path, { method:'POST', headers:{ 'content-type':'application/json', 'x-penecho-suggest':'1' }, body:JSON.stringify(body) })
      : fetch(path, { method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json', accept:'application/json', 'x-penecho-suggest':'1' }, body:JSON.stringify(body) }));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.message || data.error || 'Could not update suggestion spending.');
    if (version === SET.cloudAccountVersion) {
      SET.suggest = data?.access || data || SET.suggest;
    }
  } catch (error) { if (version === SET.cloudAccountVersion) toast(error.message); }
  SET.suggestBusy = false; settingsRender();
}

function cloudAsksSectionHTML() {
  if (!S.thisComputer && typeof HOSTED !== 'undefined' && HOSTED) return '';
  if (S.cloudAccount?.unavailable || !S.computer) return '';
  const on = Boolean(S.computer.runsAsks);
  const signedIn = Boolean(S.cloudAccount?.signedIn);
  const disabled = !S.thisComputer || Boolean(S.computerBusy);
  const baseSub = 'Auto-fetch tasks from PenEcho Cloud and run them here, only after you click Run with an agent on penecho.ai.';
  const note = !S.thisComputer
    ? 'Change this on the computer running PenEcho.'
    : !signedIn
      ? 'Sign in to PenEcho Cloud to sync projects and fetch tasks.'
      : '';
  const extra = S.thisComputer && !signedIn ? '<button type="button" class="btn sm" data-act="cloud-sign-in">Sign in</button>' : '';
  return `<section class="sys-sec" id="sysCloudAsks" aria-labelledby="sysCloudAsksHead">
    <header class="sys-head"><div><h2 id="sysCloudAsksHead">PenEcho Cloud sync</h2><p class="sys-sub">Run tasks sent from penecho.ai on this computer.</p></div></header>
    <div class="shelf-list">
      ${sysSwitchRowHTML('prefComputerAsks', 'Run requests sent from penecho.ai', note ? `${baseSub} ${note}` : baseSub, on, `${disabled ? 'disabled ' : ''}data-act="computer-asks-toggle"`, extra)}
    </div>
  </section>`;
}

function installedSectionHTML() {
  if (settingsHosted()) {
    const pcs = HOSTED.computers || [];
    return `${agentsFlowStripHTML('setup')}<section class="sys-sec" id="installed" aria-labelledby="sysInstalled"><header class="sys-head"><div><h2 id="sysInstalled">On your computers</h2><p class="sys-sub">Working agents installed on computers signed in to this account.</p></div></header>
      ${pcs.length ? `<div class="shelf-list">${pcs.map(pc => `<div class="sys-row"><span class="sys-mark">${ic('files', 15)}</span><span class="sys-text"><strong>${esc(pc.name || 'Computer')}</strong><small>${esc([pc.open ? 'Online now' : 'Offline', pc.runsAsks ? 'Runs requests sent from penecho.ai' : 'Cloud requests off', (pc.agents || []).filter(a => a.ready).map(a => a.name).join(', ') || 'No external CLI agents reported'].filter(Boolean).join(' · '))}</small></span><span class="sys-acts">${pc.open ? '<span class="sys-default">Connected</span>' : ''}</span></div>`).join('')}</div>`
        : '<p class="empty-line">No computers connected yet. Open PenEcho on your Mac or PC to see its installed agents here.</p>'}
    </section>`;
  }
  const c = S.agentCheck, checking = S.agentChecking, scanning = agentsScanning();
  const rows = c ? [...c.agents].sort((a, b) => SETUP_ORDER[a.state] - SETUP_ORDER[b.state]) : [];
  const problemCount = rows.filter(a => a.state === 'problem').length;
  const readyCount = rows.filter(a => a.state === 'ready').length;
  const missingRows = rows.filter(a => a.state === 'missing');
  const signedOutCount = missingRows.filter(a => a.builtIn).length;
  const notInstalledCount = missingRows.length - signedOutCount;
  const activeRows = rows.filter(a => a.state !== 'missing');
  const summaryBits = !c ? [] : [
    problemCount ? `<span class="setup-pill is-bad">${problemCount} ${problemCount === 1 ? 'needs' : 'need'} a fix</span>` : '',
    readyCount ? `<span class="setup-pill is-ok">${readyCount} ready</span>` : '',
    signedOutCount ? `<span class="setup-pill">${signedOutCount} signed out</span>` : '',
    notInstalledCount ? `<span class="setup-pill">${notInstalledCount} not installed</span>` : '',
  ].filter(Boolean);
  const summaryHTML = summaryBits.length ? `<div class="setup-summary" aria-label="CLI status summary">${summaryBits.join('')}</div>` : '';
  const head = `<header class="sys-head"><div><h2 id="sysInstalled">${S.thisComputer ? 'Installed CLIs &amp; built-in runner' : 'Installed CLIs on the host computer'}</h2><p class="sys-sub">Install, sign in, update, and verify local agent runtimes here. Configure models, efforts, and permissions in <strong>Preset agents</strong>.</p></div><button type="button" class="btn sm" data-act="setup-recheck" ${checking ? 'disabled' : ''}>${checking ? '<i class="spin"></i>Checking…' : `${ic('retry', 13)}Check again`}</button></header>`;
  // A check in progress says so above the rows from the last one, which stay on show.
  const notice = scanning ? `<div class="sys-notice is-checking" role="status"><i class="spin"></i><span>${c ? 'Checking local CLI tools again…' : 'Checking local CLI tools…'}</span></div>` : '';
  const strip = agentsFlowStripHTML('setup');
  if (!c) return `${strip}<section class="sys-sec setup-page" id="installed" aria-labelledby="sysInstalled">${head}${notice}${summaryHTML}${S.agentCheckError && !scanning ? `<p class="empty-line">${esc(S.agentCheckError)}</p>` : ''}</section>`;
  const missingGroupTitle = signedOutCount && notInstalledCount ? 'Not installed or signed out' : signedOutCount ? 'Signed out' : 'Not installed';
  const listsHTML = activeRows.length && missingRows.length
    ? `<div class="shelf-list">${activeRows.map(setupRowHTML).join('')}</div>
      <div class="setup-group-label"><span>${missingGroupTitle}</span><em>${missingRows.length}</em></div>
      <div class="shelf-list is-missing-list">${missingRows.map(setupRowHTML).join('')}</div>`
    : `<div class="shelf-list ${!activeRows.length && missingRows.length ? 'is-missing-list' : ''}">${rows.map(setupRowHTML).join('')}</div>`;
  return `${strip}<section class="sys-sec setup-page" id="installed" aria-labelledby="sysInstalled">${head}
    ${notice}${summaryHTML}
    ${c.agents.some(a => a.state === 'ready') ? '' : '<p class="setup-none">No CLI tool can run yet. Install one below, then click Check again.</p>'}
    ${listsHTML}</section>`;
}

const CANVAS_AI_COLORS = [
  ['#2563eb', 'Blue'],
  ['#1f2937', 'Ink black'],
  ['#dc2626', 'Red'],
  ['#ea580c', 'Orange'],
  ['#ca8a04', 'Gold'],
  ['#16a34a', 'Green'],
  ['#0891b2', 'Cyan'],
  ['#9333ea', 'Purple'],
];
function canvasAiColorName(value) {
  const color = String(value || '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(color) ? color : '';
}
function canvasAiColorCurrent() {
  return canvasAiColorName(lsGet('penecho-ai-color', '#2563eb')) || '#2563eb';
}
function setCanvasAiColor(value) {
  const color = canvasAiColorName(value);
  if (!color) return false;
  lsSet('penecho-ai-color', color);
  notifyCanvasSettingsChanged();
  settingsRender();
  return true;
}
function canvasAiColorRowHTML(current) {
  const swatches = CANVAS_AI_COLORS.map(([color, label]) => `<button type="button" class="sys-color" role="radio" aria-checked="${color === current}" data-canvas-ai-color="${color}" aria-label="${esc(label)}" title="${esc(label)}" style="--c:${color}"></button>`).join('');
  return `<div class="sys-row sys-pref-row"><div class="sys-text"><strong>AI color</strong><small>The color AI uses when it writes on the Canvas.</small></div><div class="sys-acts"><div class="sys-colors" role="radiogroup" aria-label="AI color">${swatches}<label class="sys-color-custom" title="Custom color"><input type="color" data-canvas-ai-color-custom value="${current}" aria-label="Custom AI color"></label></div></div></div>`;
}

function canvasAiSectionHTML() {
  if (!SET.keysAsked) loadKeys();
  if (!SET.suggestAsked) loadSuggestStatus();
  const keys = SET.keys || [];
  const autoOn = lsGet('penecho-auto-ai', 'true') !== 'false';
  const delaySec = String(Math.round(Number(lsGet('penecho-auto-delay-ms', '5000')) / 1000) || (lsGet('penecho-auto-delay-ms') === '0' ? 0 : 5));
  const smartOn = lsGet('penecho-smart-suggestions', 'false') === 'true';
  const intel = penIntelRead();
  const aiFont = lsGet('penecho-ai-font', 'ui-rounded, system-ui, sans-serif');
  const aiColor = canvasAiColorCurrent();
  const illStyle = lsGet('penecho-illustration-style', 'storybook');
  const illBg = lsGet('penecho-illustration-background', 'auto');
  const summonOn = lsGet('penecho-summon-enabled', 'true') !== 'false';
  const access = SET.suggest;
  const suggestSignIn = !access?.signedIn && cloudSignInNeeded();
  const delaySelect = `<select class="sys-pick sys-pick-sm" data-canvas-pref="autoDelaySec" aria-label="Auto AI delay">${[0, 1, 2, 3, 5, 10].map(s => `<option value="${s}" ${String(s) === delaySec ? 'selected' : ''}>${s} s</option>`).join('')}</select>`;
  const selectRow = (label, sub, pref, opts, current) => `<div class="sys-row sys-pref-row"><div class="sys-text"><strong>${label}</strong><small>${sub}</small></div><div class="sys-acts"><select class="sys-pick" data-canvas-pref="${pref}" aria-label="${esc(label)}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div></div>`;

  return `${canvasFlowStripHTML('canvas-ai')}${canvasAiCardHTML(keys)}
    <section class="sys-sec" aria-labelledby="sysCanvasAi">
      <header class="sys-head"><div><h2 id="sysCanvasAi">AI on the Canvas</h2></div></header>
      <div class="shelf-list">
        ${sysSwitchRowHTML('prefAutoAi', 'Auto AI', 'Respond to your handwriting after you pause.', autoOn, 'data-canvas-toggle="auto"', delaySelect)}
        ${sysSwitchRowHTML('prefSmartSuggest', 'Smart suggestions', 'Suggest actions beside new ink and in widget toolbars.', smartOn, 'data-canvas-toggle="smartSuggest"')}
        ${sysSwitchRowHTML('prefPenGestures', 'Pen gestures', 'Circle + ? explains, double underline typesets, L plots, strikethrough deletes.', intel.gestures !== false, 'data-canvas-toggle="gestures"')}
        ${sysSwitchRowHTML('prefStepCheck', 'Step checker', 'Marks a derivation line that looks wrong. Checks only when you tap.', intel.stepCheck !== false, 'data-canvas-toggle="stepCheck"')}
      </div>
    </section>
    <section class="sys-sec" aria-labelledby="sysCanvasDraw">
      <header class="sys-head"><div><h2 id="sysCanvasDraw">How AI draws</h2></div></header>
      <div class="shelf-list">
        ${canvasAiColorRowHTML(aiColor)}
        ${selectRow('AI handwriting', 'The lettering AI uses when it writes onto the Canvas.', 'aiFont', [
          ['ui-rounded, system-ui, sans-serif', 'Rounded'],
          ['Bradley Hand, Segoe Print, Comic Sans MS, cursive', 'Handwritten'],
          ['Georgia, serif', 'Classic serif'],
          ['system-ui, sans-serif', 'Sans serif'],
        ], aiFont)}
        ${selectRow('Illustration style', 'Storybook uses soft pastel picture-book art; 3D uses glossy soft volumes.', 'illustrationStyle', [['storybook', 'Storybook'], ['3d', '3D']], illStyle)}
        ${selectRow('Illustration background', 'Auto adds a fitting scene when you drew none; None illustrates only your ink.', 'illustrationBackground', [['auto', 'Auto'], ['none', 'None']], illBg)}
        ${sysSwitchRowHTML('prefSummon', 'Thinking indicator', 'Show a quiet pulse while AI is working.', summonOn, 'data-canvas-toggle="summon"')}
      </div>
    </section>
    <section class="sys-sec" aria-labelledby="sysSuggestSpend">
      <header class="sys-head"><div><h2 id="sysSuggestSpend">After 500 free suggestions a day</h2></div></header>
      <div class="shelf-list">
        ${access?.signedIn && !access.subscribed ? `
          <form class="sys-row sys-spend-row" data-form="suggest-spend">
            <div class="sys-text">
              <label class="sys-check"><input type="checkbox" name="paidEnabled" ${access.paidEnabled ? 'checked' : ''} ${SET.suggestBusy ? 'disabled' : ''}><span>Use credits after 500 free daily suggestions (0.1 each)</span></label>
              <small>${esc(`${access.spentToday || 0} credits used today`)}</small>
            </div>
            <div class="sys-acts sys-spend-limit"><label><span>Daily limit</span><input type="number" name="dailyCreditLimit" min="0.1" max="1000" step="0.1" value="${esc(String(access.dailyCreditLimit ?? 50))}" ${SET.suggestBusy ? 'disabled' : ''}></label></div>
          </form>` : `<div class="sys-row"><span class="sys-mark">${ic('hint', 15)}</span><span class="sys-text"><strong>${access?.subscribed ? 'Included in your subscription' : '500 free smart suggestions daily when signed in'}</strong><small>${access?.subscribed ? 'Unlimited smart suggestions are included with your plan.' : 'Signed-in accounts can opt in to 0.1 credits per suggestion after the daily free allowance.'}</small></span><span class="sys-acts">${suggestSignIn ? '<button type="button" class="btn sm" data-act="cloud-sign-in">Sign in</button>' : ''}</span></div>`}
      </div>
    </section>`;
}

function canvasSectionHTML() {
  const hintsOn = lsGet('penecho-canvas-hints-enabled', 'true') !== 'false';
  const wheelZoom = lsGet('penecho-wheel-zoom', 'false') === 'true';
  const widgetShadow = lsGet('penecho-widget-shadow', 'false') === 'true';
  const gridMode = lsGet('penecho-grid', 'true') === 'false' ? 'none' : (lsGet('penecho-grid-style', 'dots') === 'lines' ? 'lines' : 'dots');
  return `<section class="sys-sec" aria-labelledby="sysCanvasView">
    <header class="sys-head"><div><h2 id="sysCanvasView">View</h2></div></header>
    <div class="shelf-list">
      <div class="sys-row sys-pref-row"><div class="sys-text"><strong>Canvas grid</strong><small>Choose the paper background for every Canvas.</small></div><div class="sys-acts"><div class="seg" role="radiogroup" aria-label="Canvas grid">${[['none', 'None'], ['dots', 'Dots'], ['lines', 'Lines']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${gridMode === k}" data-act="canvas-grid" data-grid="${k}"><span>${l}</span></button>`).join('')}</div></div></div>
      ${sysSwitchRowHTML('prefWheelZoom', 'Scroll to zoom', 'Off: scroll pans and pinch or ⌘ + scroll zooms.', wheelZoom, 'data-canvas-toggle="wheelZoom"')}
      ${sysSwitchRowHTML('prefCanvasHints', 'Tool & shortcut hints', 'Show tool tips and keyboard shortcuts at the bottom of the Canvas.', hintsOn, 'data-canvas-toggle="hints"')}
      ${sysSwitchRowHTML('prefWidgetShadow', 'Widget & image shadows', 'Lift widgets and cards off the Canvas with a soft shadow.', widgetShadow, 'data-canvas-toggle="widgetShadow"')}
    </div>
  </section>`;
}
