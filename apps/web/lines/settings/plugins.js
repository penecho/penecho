// Plugins: which there are, what each may do, and turning one on (modules/plugins, docs/architecture/plugins.md).
globalThis.linesAddPhrases?.({
  'Plugins': '插件',
  'A plugin runs apart from PenEcho and can do only what you allow.': '插件与 PenEcho 分开运行，只能做你允许的事。',
  'Add from file': '从文件添加',
  'What this plugin may do': '这个插件可以做什么',
  'Allow and turn on': '允许并开启',
  'See your projects, tasks and their results': '查看你的项目、任务和结果',
  'Add tasks and notes to your projects': '向你的项目添加任务和笔记',
  'Start AI agents, which uses your accounts with them': '启动 AI 智能体，会用到你在各家的账户',
  'See your Canvases': '查看你的画布',
  'Draw on your Canvases': '在你的画布上绘制',
  'Reach the internet addresses it names': '访问它列出的网址',
  'Keep its own settings on this computer': '在这台电脑上保存它自己的设置',
  'Webhook address': 'Webhook 地址',
  'When a Task finishes': '任务完成时',
  'When an agent asks something': '智能体提问时',
  'Send a test': '发送测试',
  'Write the review': '写出回顾',
  'That file is too large to be a plugin.': '这个文件太大，不是插件。',
});
const PLUG = { list:null, asked:false, error:'', busy:'', asking:'', open:'', said:new Map() };
const PLUGIN_FILE_MB = 6;
async function pluginCall(id, input = {}) {
  const r = await fetch(`/api/v2/capabilities/${id}`, { method:'POST', credentials:'same-origin', cache:'no-store', headers:{ 'content-type':'application/json', accept:'application/json' }, body:JSON.stringify(input) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.message || 'PenEcho did not answer.'), { code:data.error });
  return data.result;
}
const pluginsUp = () => S.shelfPage === 'settings' && SET.tab === 'plugins';
const pluginWords = p => (linesIsZh() && p.names?.zh) || p;
async function loadPlugins() {
  PLUG.asked = true;
  try { PLUG.list = (await pluginCall('plugins.list')).plugins; PLUG.error = ''; } catch (error) { PLUG.error = error.message; }
  if (pluginsUp()) settingsRender();
}
// One change: the plugin's row takes the answer, and says why when it could not be done.
async function changePlugin(id, work) {
  if (PLUG.busy) return;
  PLUG.busy = id; PLUG.said.delete(id); settingsRender();
  try { await work(); PLUG.asking = ''; } catch (error) { PLUG.said.set(id, { bad:true, text:error.message }); }
  PLUG.busy = '';
  await loadPlugins();
}
function pluginAskHTML(p) {
  const may = [...p.permissions].sort((a, b) => Number(b.strong) - Number(a.strong));
  return `<div class="plug-more" role="group" aria-label="What this plugin may do">
    <ul class="plug-may">${may.map(one => `<li class="${one.strong ? 'is-strong' : ''}">${ic(one.strong ? 'alert' : 'check', 14)}<span>${esc(one.words)}${one.id === 'network' && p.hosts.length ? `: ${esc(p.hosts.join(', '))}` : ''}</span></li>`).join('')}</ul>
    <div class="plug-acts"><button type="button" class="btn sm" data-act="plugin-cancel">Cancel</button><button type="button" class="btn sm primary" data-act="plugin-allow" data-id="${esc(p.id)}">Allow and turn on</button></div>
  </div>`;
}
function pluginSettingHTML(p, one) {
  const id = `plug-${p.id}-${one.key}`, attrs = `id="${esc(id)}" data-plugin="${esc(p.id)}" data-key="${esc(one.key)}"`;
  if (one.type === 'yes-no') return `<label class="plug-check"><input type="checkbox" ${attrs} ${one.value ? 'checked' : ''}><span>${esc(one.title)}</span></label>`;
  return `<label class="plug-field"><span>${esc(one.title)}</span><input ${attrs} type="${one.type === 'secret' ? 'password' : one.type === 'address' ? 'url' : 'text'}" value="${esc(one.type === 'secret' ? '' : one.value || '')}" placeholder="${esc(one.type === 'secret' && one.filled ? 'Saved. Type a new one to replace it.' : one.hint)}" autocomplete="off" spellcheck="false"></label>`;
}
function pluginMoreHTML(p) {
  const buttons = p.on ? p.gives.capabilities.filter(one => one.button) : [], said = PLUG.said.get(p.id);
  const parts = [
    p.on ? p.settings.map(one => pluginSettingHTML(p, one)).join('') : '',
    buttons.length || !p.builtIn ? `<div class="plug-acts">${p.builtIn ? '' : `<button type="button" class="link" data-act="plugin-remove" data-id="${esc(p.id)}">Remove</button>`}${buttons.map(one => `<button type="button" class="btn sm" data-act="plugin-run" data-id="${esc(p.id)}" data-run="${esc(one.id)}" ${PLUG.busy ? 'disabled' : ''}>${esc(one.button)}</button>`).join('')}</div>` : '',
    said ? (said.bad ? `<p class="sys-note is-bad" role="status">${esc(said.text)}</p>` : `<div class="plug-said"><pre>${esc(said.text)}</pre><button type="button" class="icon-btn tiny" data-act="plugin-copy" data-id="${esc(p.id)}" aria-label="Copy" title="Copy">${ic('copy', 14)}</button></div>`) : '',
    !said && p.problem ? `<p class="sys-note is-bad">${esc(p.problem)}</p>` : '',
  ].join('');
  return parts ? `<div class="plug-more">${parts}</div>` : '';
}
function pluginRowHTML(p) {
  const words = pluginWords(p), off = !S.thisComputer || Boolean(PLUG.busy) || p.broken, waits = PLUG.busy === p.id;
  return `<div class="plug ${p.on ? 'is-on' : ''}"><div class="sys-row"><span class="sys-mark">${ic('plugin', 15)}</span><span class="sys-text"><strong id="plug-${esc(p.id)}">${esc(words.name)}</strong><small>${esc(words.description || '')}</small></span>
    <span class="sys-acts">${waits ? '<span class="spin"></span>' : ''}<button type="button" id="plugSwitch-${esc(p.id)}" class="sys-switch ${p.on ? 'on' : ''}" role="switch" aria-checked="${p.on}" aria-labelledby="plug-${esc(p.id)}" data-act="plugin-switch" data-id="${esc(p.id)}" ${off ? 'disabled' : ''}><span class="sys-switch-thumb" aria-hidden="true"></span></button></span></div>
    ${PLUG.asking === p.id ? pluginAskHTML(p) : pluginMoreHTML(p)}</div>`;
}
function pluginsSettingsHTML() {
  if (!PLUG.asked) queueMicrotask(loadPlugins);
  const add = S.thisComputer ? `<button type="button" class="btn sm" data-act="plugin-add">Add from file</button><input type="file" id="pluginFile" accept=".penecho-plugin" hidden>` : '';
  const list = PLUG.list ? PLUG.list.map(pluginRowHTML).join('') : PLUG.error ? '' : '<div class="sys-row"><span class="spin"></span></div>', said = PLUG.said.get('');
  return `<section class="sys-sec" aria-label="Plugins"><header class="sys-head"><p class="sys-sub">A plugin runs apart from PenEcho and can do only what you allow.</p>${add}</header>
    ${PLUG.error || said ? `<p class="sys-note is-bad" role="alert">${esc(PLUG.error || said.text)}</p>` : ''}
    <div class="shelf-list">${list}</div></section>`;
}
const pluginOf = id => PLUG.list?.find(one => one.id === id);
ACT['plugin-switch'] = el => {
  const p = pluginOf(el.dataset.id);
  if (!p) return;
  if (p.on) void changePlugin(p.id, () => pluginCall('plugins.switch', { id:p.id, on:false }));
  else if (!p.permissions.length) void changePlugin(p.id, () => pluginCall('plugins.switch', { id:p.id, on:true, allow:[] }));
  else { PLUG.asking = PLUG.asking === p.id ? '' : p.id; settingsRender(); }
};
ACT['plugin-cancel'] = () => { PLUG.asking = ''; settingsRender(); };
ACT['plugin-allow'] = el => { const p = pluginOf(el.dataset.id); if (p) void changePlugin(p.id, () => pluginCall('plugins.switch', { id:p.id, on:true, allow:p.permissions.map(one => one.id) })); };
ACT['plugin-remove'] = el => { const p = pluginOf(el.dataset.id); if (p && confirm(linesT(`Remove ${pluginWords(p).name}?`))) void changePlugin(p.id, () => pluginCall('plugins.remove', { id:p.id })); };
ACT['plugin-run'] = async el => {
  const { id, run } = el.dataset;
  await changePlugin(id, async () => {
    const answer = await pluginCall(run);
    PLUG.said.set(id, { text:typeof answer?.text === 'string' ? answer.text : answer === undefined || answer === null || answer.sent ? linesT('Done') : JSON.stringify(answer, null, 2) });
  });
};
ACT['plugin-copy'] = el => { const said = PLUG.said.get(el.dataset.id); if (said) void navigator.clipboard.writeText(said.text).then(() => toast('Copied'), error => toast(error.message)); };
ACT['plugin-add'] = () => document.getElementById('pluginFile')?.click();
document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'pluginFile') {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    PLUG.said.delete('');
    if (file.size > PLUGIN_FILE_MB * 1024 * 1024) { PLUG.said.set('', { bad:true, text:'That file is too large to be a plugin.' }); settingsRender(); return; }
    void file.text().then(text => pluginCall('plugins.add', { text })).then(one => { PLUG.asking = one.on ? '' : one.id; }, error => { PLUG.said.set('', { bad:true, text:error.message }); }).then(loadPlugins);
    return;
  }
  if (!el.dataset?.plugin || !el.dataset.key) return;
  if (el.type === 'password' && !el.value) return;
  void changePlugin(el.dataset.plugin, () => pluginCall('plugins.fill', { id:el.dataset.plugin, settings:{ [el.dataset.key]:el.type === 'checkbox' ? el.checked : el.value.trim() } }));
});
