// Which branch it goes on, and sending.
// ---------- Which branch a new line goes on ----------
// The latest branch with a line on it that is not merged yet. A question asked on the trunk does not change it.
function latestBranch(p) {
  const on = (p.lines || []).filter(l => l.branch && l.branch !== p.trunk && !p.branches?.[l.branch]?.merged);
  return on.length ? on.reduce((a, b) => ((b.updatedAt || 0) > (a.updatedAt || 0) ? b : a)).branch : '';
}
const homeBox = p => comp(`home-${p.id}`);
// What you chose, or else your folder on the branch it is on, as a new conversation in an agent app works. A branch of its own only when you pick one. No answer means this project has no branches, or the server does not know about them yet.
// With more than one code folder the target also names its folder, and the branches offered are that folder's. A folder with no Git
// still has a target, so the box can say which folder a new line goes to.
function boxTarget(c, p) {
  const fp = boxFolderProject(c, p);
  if (fp.git !== true) return fp.folder ? { main:true, folder:fp.folder, noGit:true } : null;
  const merged = t => t?.branch && fp.branches?.[t.branch]?.merged;
  if (merged(c.flags.target)) delete c.flags.target;
  const t = c.flags.target && (!fp.folder || c.flags.target.off || (c.flags.target.folder || fp.folder) === fp.folder) ? c.flags.target : { main:true };
  return fp.folder && !t.off ? { ...t, folder:fp.folder } : t;
}
// The code folders of a project that has more than one. Defined here too, because the box also runs where the home's page does not.
const codeFolders = p => (Array.isArray(p?.folders) && p.folders.length > 1 ? p.folders : null);
// The folder the box is set to: the one chosen in it, or else the folder tab open on the home, or else the first.
const boxFolderProject = (c, p) => (p.folder || !codeFolders(p) ? p : folderProject(p, (!c.flags.target?.off && c.flags.target?.folder) || homeFolder(p)));
const targetProject = (p, t) => (p.folder || !codeFolders(p) ? p : folderProject(p, t?.folder || homeFolder(p)));
// The branch your code folder has checked out. The trunk is the project's main branch whatever that is (PE-520).
const folderBranch = p => p.here || p.trunk;
const targetName = (p, t) => {
  if (t.off) return 'Off main';
  const fp = targetProject(p, t), name = t.noGit ? '' : t.branch || (t.main ? folderBranch(fp) : t.new === fp.trunk ? 'New branch' : `New branch from ${t.new}`);
  return fp.folder ? [fp.folderName, name].filter(Boolean).join(' · ') : name;
};
// Your folder sends no branch: the server takes the one checked out there as the line starts. Another code folder is named.
const targetBody = (p, t) => {
  const place = t?.off ? { offMain:true } : t?.branch ? { branch:t.branch } : t?.new ? { newFrom:t.new } : {}, folder = !t?.off && codeFolders(p) ? targetProject(p, t).folder : '';
  return folder ? { ...place, folder } : place;
};
// A long name is its start and its end. In a narrow box (make.js fitBar) the start gives up letters, the end never does,
// so claude/one-row-ask-box-design reads claude/one-ro…design. Short names, such as main, never shorten.
const nameParts = name => (name.length > 16 ? `<span class="bb-head">${esc(name.slice(0, -7))}</span><span class="bb-tail">${esc(name.slice(-7))}</span>` : esc(name));
const branchPicker = (p, t) => {
  const fp = targetProject(p, t), name = targetName(p, t), say = t.off ? 'A task with no Git: no branch and no merge' : t.noGit ? `Works in ${fp.folder}` : t.new ? 'Starts when you paste this' : t.main ? `Works in your folder, on ${folderBranch(fp)}` : `This new task works on ${name}`;
  return `<button type="button" class="box-branch ${t.off ? 'is-off' : t.new ? 'is-new' : t.main ? 'is-main' : ''}" data-act="box-branch" aria-haspopup="menu" aria-label="${fp.folder ? 'Where' : 'Branch'}: ${esc(name)}" title="${esc(`${name} · ${say}`)}">${ic(t.off ? 'note' : t.noGit ? 'code' : 'branch', 14)}<span class="bb-name">${nameParts(name)}</span>${ic('down', 13)}</button>`;
};
// The code folders a new line can go to, at the top of the branch menu of a project with more than one.
function folderChoicesHTML(p, now) {
  const all = codeFolders(p); if (!all) return '';
  const at = now?.off ? '' : targetProject(p, now).folder;
  return `<div class="branch-folders" role="group" aria-label="Code folder">${all.map(f => `<button type="button" role="menuitemradio" aria-checked="${f.path === at}" class="${f.path === at ? 'on' : ''}" data-folder="${esc(f.path)}" title="${esc(f.path)}">${ic('code', 15)}<span>${esc(f.name)}</span>${f.git ? `<small>${esc(f.trunk)}</small>` : ''}</button>`).join('')}</div><hr>`;
}
// From a branch on the map or from the menu: the box says so, and the cursor goes there.
function chooseTarget(target) {
  const p = project(), form = $(`.composer[data-comp="home-${p.id}"]`);
  // In a project with more than one code folder a branch is always one of a folder's: the box's folder unless another is named.
  if (codeFolders(p) && !target.off && !target.folder) target = { ...target, folder:boxFolderProject(homeBox(p), p).folder };
  homeBox(p).flags.target = target;
  closeMenu();
  if ($('#pano')) Pano.update(true);
  if (!form) {
    if (!HOSTED && !EMBED && typeof openQuickStart === 'function') { void openQuickStart({ projectId:p.id, branchTarget:target }); return; }
    if (HOSTED) { go({ view:'newline' }); return; }
    return;
  }
  syncComposer(form);
  const chip = $('.box-branch', form);
  if (chip) { chip.classList.remove('pulse'); void chip.offsetWidth; chip.classList.add('pulse'); }
  $('.cmp-input', form).focus();
}
const ageWords = at => { const days = (Date.now() - at) / 864e5; return days < 1 ? 'today' : days < 2 ? 'yesterday' : days < 14 ? `${Math.floor(days)} days ago` : days < 60 ? `${Math.floor(days / 7)} weeks ago` : `${Math.floor(days / 30)} months ago`; };
async function openBranchMenu(anchor) {
  const whole = project(), c = homeBox(whole), form = anchor.closest('.composer'), now = boxTarget(c, whole); if (!now) return;
  const p = targetProject(whole, now), at = p.folder ? `?folder=${encodeURIComponent(p.folder)}` : '';
  // The menu opens at once if Git is slow, with the branches on the map.
  const listed = p.git !== true ? [] : await Promise.race([api(`${pathFor(p.id)}/branches${at}`).then(r => r.branches || []).catch(() => []), new Promise(resolve => { setTimeout(() => resolve([]), 1200); })]);
  if (!anchor.isConnected) return;
  closeMenu();
  const folder = folderBranch(p), trunkRow = folder !== p.trunk ? [p.trunk] : [];
  const onMap = [...new Set([...trunkRow, ...p.lines.filter(l => l.branch && l.branch !== p.trunk && l.branch !== folder && !p.branches?.[l.branch]?.merged).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(l => l.branch)])];
  const others = listed.filter(b => !onMap.includes(b.name) && b.name !== folder), count = onMap.length + others.length, here = now.branch || (now.new && now.new !== p.trunk ? now.new : '') || latestBranch(p);
  const key = t => JSON.stringify({ off:t.off, main:t.main && !t.noGit, branch:t.branch, new:t.new }), same = t => key(t) === key(now), mark = (t, extra = '') => `role="menuitemradio" aria-checked="${same(t)}" class="${same(t) ? 'on' : ''} ${extra}"`;
  const row = (name, right, dot) => `<button type="button" ${mark({ branch:name })} data-branch="${esc(name)}">${ic('branch', 15)}<span><code title="${esc(name)}">${esc(name)}</code></span>${dot ? '<i class="branch-dot" title="Working"></i>' : ''}${right ? `<small>${esc(right)}</small>` : ''}</button>`;
  const rows = q => {
    const hit = name => !q || name.toLowerCase().includes(q), lines = name => p.lines.filter(l => l.branch === name);
    const html = onMap.filter(hit).map(name => (name === p.trunk ? row(name, '') : row(name, `${lines(name).length} ${lines(name).length === 1 ? 'task' : 'tasks'}`, lines(name).some(l => lineState(l) === 'working')))).join('') + others.filter(b => hit(b.name)).map(b => row(b.name, ageWords(b.at))).join('');
    return html || '<p class="branch-none">No branch by that name</p>';
  };
  const m = document.createElement('div');
  m.className = 'menu branch-menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
  const fresh = from => `<button type="button" ${mark({ new:from })} data-new="${esc(from)}">${ic('plus', 15)}<span>New branch from <code>${esc(from)}</code></span></button>`;
  // The search box comes first, and the trunk is the first row under it, like every other branch.
  m.innerHTML = `${folderChoicesHTML(whole, now)}${p.git !== true ? '' : `${count > 6 ? '<input class="branch-find" type="text" aria-label="Find a branch" placeholder="Find a branch" autocomplete="off">' : ''}
    <button type="button" ${mark({ main:true }, 'branch-trunk')} data-main="1">${ic('branch', 15)}<span><code>${esc(folder)}</code></span><small>In your folder</small></button>
    <div class="branch-new">${fresh(p.trunk)}${here ? fresh(here) : ''}</div>
    ${count ? `<hr><div class="branch-list">${rows('')}</div>` : ''}`}
    <hr><button type="button" ${mark({ off:true }, 'branch-off')} data-off="1">${ic('note', 15)}<span>Off main</span><small>No Git: notes, plans, drawings</small></button>`;
  document.body.append(m);
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const box = rectOf(form), chip = rectOf(anchor), width = rectOf(m).width;
  m.style.left = `${clamp(chip.right - width, 8, Math.max(8, vp.width - width - 8))}px`;
  m.style.bottom = `${vp.height - box.top + 6}px`;
  m.style.maxHeight = `${Math.min(Math.max(220, box.top - 14), Math.max(120, vp.height - 16))}px`;
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const folder = p.folder ? { folder:p.folder } : {};
    chooseTarget(b.dataset.folder ? { main:true, folder:b.dataset.folder } : b.dataset.off ? { off:true } : b.dataset.branch ? { branch:b.dataset.branch, ...folder } : b.dataset.new ? { new:b.dataset.new, ...folder } : { main:true, ...folder });
  });
  const find = $('.branch-find', m);
  find?.addEventListener('input', () => { $('.branch-list', m).innerHTML = rows(find.value.trim().toLowerCase()); });
  m.addEventListener('keydown', e => {
    const list = $$('button', m), i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 && find ? find : list[(i - 1 + list.length) % list.length])?.focus(); }
    if (e.key === 'Enter' && e.target === find) { e.preventDefault(); ($('.branch-list button', m) || list[0])?.click(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); anchor.focus(); }
  });
  (find || $('button', m)).focus();
  setTimeout(() => document.addEventListener('pointerdown', menuOutside, { once:false }), 0);
}
ACT['box-branch'] = el => { if ($('#menu.branch-menu')) closeMenu(); else openBranchMenu(el).catch(error => toast(error.message)); };
ACT['new-line-on'] = el => {
  const p = project(), folder = el.dataset.folder || '', fp = folder ? folderProject(p, folder) : p, at = folder ? { folder } : {};
  chooseTarget(el.dataset.off ? { off:true } : !el.dataset.branch || el.dataset.branch === folderBranch(fp) ? { main:true, ...at } : { branch:el.dataset.branch, ...at });
};
// ---------- A folder with no Git yet ----------
ACT['track-ask'] = el => { S.trackAsk = trackKey(project(), el.dataset.folder); Pano.update(true); };
ACT['track-no'] = () => { S.trackAsk = null; Pano.update(true); };
ACT['track-yes'] = async el => {
  const p = project();
  el.disabled = true; el.textContent = 'Tracking…';
  try {
    const saved = await api(`${pathFor(p.id)}/track`, { method:'POST', body:el.dataset.folder ? { folder:el.dataset.folder } : {} });
    S.trackAsk = null;
    await loadState(p.id, { force:true });
    refreshAfterChange();
    const form = $(`.composer[data-comp="home-${p.id}"]`);
    if (form) syncComposer(form);
  } catch (error) { toast(error.message); el.disabled = false; el.textContent = 'Track changes'; }
};
// ---------- How the box sends ----------
const appName = agent => agent?.app || agent?.name || 'your agent';
// Only the browser check runs requests from here, because it has no app to paste into. Nobody else can reach this.
function testRuns() { try { return localStorage.getItem('penecho-lines-test-run') === '1'; } catch { return false; } }
function pasteAgent(form, c, p) {
  const list = availableAgents(), topic = c.flags.topic && c.flags.topic !== 'new' ? lineById(p, c.flags.topic) : null;
  const fallback = (typeof defaultPreset === 'function' && defaultPreset()?.agent) || p.defaultAgent;
  const wanted = c.flags.agent || topic?.conversation?.agent || topic?.agent || fallback;
  return list.find(a => a.id === wanted) || list.find(a => a.app) || list[0] || null;
}
// What you type never changes where it goes. Only something that is not a request at all, a Canvas or a note, has its own button.
function boxSends(form, c, p, plan) {
  if (form.dataset.preview !== '1' || plan.kind !== 'line') return { mode:'plain' };
  return testRuns() ? { mode:'run' } : { mode:'send', agent:pasteAgent(form, c, p) };
}
// Every project's summary is read after the save, and a summary failure does not undo a saved request.
function refreshSentProjects() {
  loadProjects().then(() => {
    renderRail();
    const switcher = $('#switcher'); if (switcher && !switcher.hidden) renderSwitcher();
  }).catch(() => {});
}
// What you wrote goes in the Topic now, marked Not sent, and the box is free again. Pasting it is on the Ask itself, on the page it is on.
// It is on the line at once; the folder is written behind it.
function saveToTopic(form, how) {
  const key = form.dataset.comp, c = comp(key), p = project(), rawText = c.text.trim();
  const slashWf = composerSlashWorkflow(rawText);
  const text = slashWf.matched ? slashWf.text : rawText;
  if (slashWf.matched && !text && !c.files.length) {
    if (typeof toast === 'function') toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWf.workflow) : 'Say what Goal Loop should achieve after /goal.');
    $('.cmp-input', form)?.focus();
    return;
  }
  if (form.dataset.awaitingSave === '1') return;
  if (composerHasPendingSave(c)) return runAfterPendingSaves(form, () => saveToTopic(form, how));
  const here = form.dataset.on === 'step' ? lineById(p, S.route.line) : null;
  const target = { ...(here ? {} : targetBody(p, boxTarget(c, p))), ...embedCanvas() };
  const show = (took, where = here, open = true) => {
    const e = showAtOnce(project(p.id) || p, { kind:'ask', text, took, here:where, offMain:Boolean(target.offMain), open });
    if (how.agent) (S.askFor ||= {})[`${e.lineId}/${e.station.id}`] = how.agent.id;
    return e;
  };
  const send = async (took, line, uploaded) => {
    const attachments = took.files.length ? await uploadFiles(p, took.files, undefined, uploaded) : [];
    if (target.canvas) {
      const view = await embedCanvasReady();
      if (view) target.canvasView = view;
    }
    return api(`${pathFor(p.id)}/unsent`, { method:'POST', body:{ text, attachments, refers:took.refers.map(r => savedId(r.step)), topic:here ? line : 'new', ...(took.make ? { make:took.make } : {}), ...challengersSent(took), ...target } });
  };
  if (typeof HOSTED !== 'undefined' && HOSTED) return saveCloudAsk(form, p, here, send, show, slashWf);
  const took = takeBox(key);
  if (slashWf.matched) { took.text = text; took.workflows = true; took.workflow = slashWf.workflow; }
  const e = show(took);
  return saveBehind(e, key, took, line => send(took, line));
}
async function saveCloudAsk(form, p, here, send, show, slashWf = null) {
  const key = form.dataset.comp, c = comp(key), route = S.route, hash = location.hash;
  const transition = typeof navigationTransition === 'undefined' ? 0 : navigationTransition;
  if (c.sending) return;
  const took = boxSnapshot(key), rawText = took.text;
  if (slashWf?.matched) { took.text = slashWf.text; took.workflows = true; took.workflow = slashWf.workflow; }
  const live = () => $$('.composer').find(x => x.dataset.comp === key);
  c.sending = true;
  closeMenu();
  syncComposer(form);
  const job = savingQueue.then(() => {
    const line = here && savedId(here.id);
    if (line && isSaving(line)) throw new Error('Its task could not be saved, so this was not saved either.');
    return send(took, line, c.cloudUploads ||= new WeakMap());
  });
  savingQueue = job.catch(() => {});
  let saved;
  try { saved = await job; }
  catch (error) { toast(error.offline ? 'Could not confirm the send. Check the Task before trying again.' : error.message); return; }
  finally { delete c.sending; syncComposer(live()); }
  delete c.cloudUploads;
  const same = (items, sent) => items.length === sent.length && items.every((item, index) => item === sent[index]);
  if (c.text === rawText && same(c.files, took.files) && same(c.refers || [], took.refers) && (c.flags.make || null) === took.make) takeBox(key);
  const current = project(p.id), where = here && current && lineById(current, savedId(here.id));
  const stayed = S.cur === p.id && S.route === route && !S.newPage && !S.shelfPage && location.hash === hash
    && (typeof navigationTransition === 'undefined' || navigationTransition === transition);
  if (stayed && (!here || where)) {
    settleSaving(show(took, where, false), saved, key);
    if (!here) go({ view:'line', line:saved.slug });
  } else refreshBehind(p.id);
  return saved;
}
// Words and a picture never share a paste. Claude's box and OpenCode's keep only the picture and cancel the words, and Codex's keeps only the words. So the words go first, and the files get a paste of their own.
// Copies it. With context it then goes on to your agent if the server is sure of the place, and pressing Send there stays yours.
async function pasteToAgent(l, step, agent, context = false) {
  // Quotes alone in the box are waiting for this Ask. With words of yours beside them, they belong to those words.
  const form = $('.lp-dock .composer'), box = form ? comp(form.dataset.comp) : null, quotes = box && !box.text.trim() && !box.files.length ? (box.refers || []).filter(r => r.line === l.id) : [];
  const p = project(), sent = await api(topicApi(p, l, 'paste'), { method:'POST', body:{ step, agent:agent?.id || '', context, refers:quotes.map(r => r.step) } });
  if (sent.referred) {
    box.refers = box.refers.filter(r => !quotes.includes(r));
    syncComposer(form);
    await loadState(p.id, { force:true });
    l = lineById(project(), l.id) || l;
  }
  // A new branch has just started, so the line now has one.
  if (l.newBranchFrom) { await loadState(p.id, { force:true }); l = lineById(project(), l.id) || l; }
  const files = stationById(l, step)?.files || [];
  const copied = sent.copied || await copyText(sent.text, 'Copied');
  // Only once the words are on the clipboard. If this does not happen nothing is lost: it stays a copy.
  const going = context && copied && S.thisComputer && !(l.running && !l.elsewhere) ? openingAgent(project(), l, stationById(l, step)) : null;
  const went = going ? await api(topicApi(project(), l, 'open-agent'), { method:'POST', body:{ agent:going.id } }).catch(() => null) : null;
  // The hint follows the button you pressed, in the name that button shows.
  const done = (S.handed ||= {})[`${l.id}/${step}`] = context ? { agent:'', app:'', terminal:'', context:true, opened:went?.opened ? went.app : '', ...(went?.pick ? { pick:true, title:went.title || '', fresh:Boolean(went.fresh), folder:went.folder || '' } : {}) } : { agent:agent?.id || sent.agent, app:agent ? appName(agent) : sent.app, terminal:sent.terminal, context:false };
  // A terminal has no attachments, and the paths you pasted are all it needs.
  if (sent.copied && !done.terminal && done.opened !== 'Terminal') Object.assign(done, { attachments:sent.attachments || 0, what:files.length && files.every(f => f.image) ? 'picture' : 'file', filesCopied:false });
  // Files take a second press, and that button is on the line.
  if (S.route.view === 'line') refreshLine(); else if (done.attachments) go({ view:'line', line:l.id }); else if (sent.copied) toast(pasteHint(done));
}
// Words went first, and the files follow in a paste of their own. If this cannot happen, the paths in what you pasted still reach the agent.
async function copyAskFiles(l, step) {
  const sent = await api(topicApi(project(), l, 'paste-files'), { method:'POST', body:{ step } }), done = S.handed?.[`${l.id}/${step}`];
  if (!sent.copied) { toast('Could not copy the files. The agent can still read them from the paths you pasted.'); return; }
  if (done) done.filesCopied = true;
  refreshLine();
}
const filesLabel = done => done.attachments === 1 ? `the ${done.what}` : `${done.attachments} ${done.what}s`;
function pasteHint(done) {
  const key = /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
  if (done.filesCopied) return `Copied ${filesLabel(done)}. Press ${key} in the same box, then Send.`;
  const next = done.attachments ? `then copy ${filesLabel(done)}` : 'then Send';
  // An app that cannot be sent to a conversation came forward on whatever it was showing.
  if (done.context && done.pick) return `Copied with the path of this task's .md file. In ${done.opened}, ${done.fresh ? (done.folder ? `start a new session in “${done.folder}”` : 'start a new session') : done.title ? `open “${done.title}”` : "open this task's conversation"}, press ${key}, ${next}.`;
  if (done.context) return `Copied with the path of this task's .md file. ${done.opened ? `Press ${key} in ${done.opened}` : `Open your agent, press ${key}`}, ${done.opened === 'Terminal' ? 'then press Enter' : next}.`;
  return done.terminal ? `Copied. Run ${done.terminal}, paste, then press Enter.` : `Copied. Open ${done.app}, press ${key}, ${next}.`;
}
function renderSlash(form) {
  const key = form.dataset.comp, c = comp(key), menu = $(`#slash-${key}`, form);
  const q = c.text.startsWith('/') ? c.text.slice(1).toLowerCase() : null;
  if (form.dataset.preview !== '1' || (q === null && !form.dataset.slash) || (q !== null && q.includes(' '))) { menu.hidden = true; form.dataset.slash = ''; return; }
  const wfAllowed = typeof workflowsHere === 'function' && workflowsHere();
  const list = COMMANDS.filter(k => (!k.workflow || wfAllowed) && (form.dataset.on !== 'orchestrator' || k.make || k.meetcue || k.workflow) && (form.dataset.on !== 'quick-start' || !k.instant) && (!q || k.cmd.slice(1).startsWith(q) || k.title.toLowerCase().includes(q)));
  menu.hidden = !list.length;
  form.dataset.sel = clamp(+form.dataset.sel || 0, 0, Math.max(0, list.length - 1));
  const tr = typeof linesT === 'function' ? linesT : v => v;
  menu.innerHTML = list.map((k, i) => `<button type="button" role="option" aria-selected="${i === +form.dataset.sel}" data-act="cmp-command" data-cmd="${k.cmd}">${ic(k.icon, 17)}<span class="sl-cmd">${k.cmd}</span><span>${esc(tr(k.title))}</span></button>`).join('');
}
// A new Topic starts from a template, and the box is where you choose. Nothing else on the page needs a button for it.
const startFrom = form => openMenu(form, [{ head:'Start from' }, ...TOPIC_TEMPLATES.map(t => ({ label:t.label, icon:t.icon, fn:() => newNote('', [], t).catch(error => toast(error.message)) }))]);
function applyCommand(form, cmd) {
  const k = COMMANDS.find(x => x.cmd === cmd), key = form.dataset.comp, c = comp(key), ta = $('.cmp-input', form);
  $(`#slash-${key}`, form).hidden = true; form.dataset.slash = '';
  if (k.instant === 'canvas') { c.text = ''; c.cmd = null; delete c.caret; ta.value = ''; newCanvas(); return; }
  if (k.instant === 'topic') { c.text = ''; c.cmd = null; delete c.caret; ta.value = ''; startFrom(form); return; }
  if (k.make || k.meetcue) { c.text = ''; c.cmd = null; delete c.caret; ta.value = ''; if (k.make) chooseMake(form, k.make.kind, k.make.sub); else ACT['make-meetcue'](ta); return; }
  if (k.workflow) {
    c.text = ''; c.cmd = null; delete c.caret; ta.value = '';
    if (typeof setBoxWorkflow === 'function') setBoxWorkflow(key, k.workflow);
    else { c.flags.workflow = k.workflow; if (typeof rememberBoxes === 'function') rememberBoxes(); }
    syncComposer(form);
    if (ta) { ta.focus(); ta.setSelectionRange?.(0, 0); }
    saveComposerCaret(ta, c);
    return;
  }
  c.cmd = k.cmd.slice(1); c.text = k.text; ta.value = k.text; syncComposer(form);
  ta.focus(); ta.setSelectionRange(k.text.length, k.text.length);
  if (ta.dataset) ta.dataset.caretReady = '1';
  saveComposerCaret(ta, c);
}
async function addFiles(key, list, { drawing = false } = {}) {
  const c = comp(key), arr = [...list];
  if (c.sending) return;
  if (typeof HOSTED !== 'undefined' && HOSTED?.shared) {
    const problem = hostedPictureProblem(c.files, arr);
    if (problem) { toast(problem); return; }
  } else if (!can('files')) { toast('Add files in PenEcho on a computer.'); return; }
  if (key.startsWith('orch-') && c.files.length + arr.length > 20) { toast('A job can include up to 20 files.'); return; }
  const keeping = [];
  for (const f of arr) {
    // The file goes to the project folder when sent or opened for drawing.
    const item = { id: uid('a'), name: f.name || 'pasted-image.png', type: f.type, size: f.size, blob: f };
    if (drawing) item.drawing = true;
    if (f.type?.startsWith('image/')) item.url = URL.createObjectURL(f);
    c.files.push(item);
    if (key.startsWith('orch-')) keeping.push(keepOrchFile(item));
  }
  syncComposer($(`.composer[data-comp="${key}"]`));
  if (keeping.length) { await Promise.all(keeping); rememberBoxes(); }
  return true;
}
function activeComposer() {
  // The page fading out as you leave it is only a picture of a page.
  const forms = $$('.composer').filter(f => f.offsetParent !== null && !f.closest('.fly-ghost'));
  const focused = document.activeElement?.closest?.('.composer');
  return focused || forms[forms.length - 1] || null;
}
function wireComposers(root = document) {
  $$('.composer', root).forEach(form => {
    if (form.dataset.on === 'newline') window.CodeMapImpact?.syncTaskTargets?.(comp(form.dataset.comp),project());
    if (form.dataset.wired) { syncComposer(form); return; }
    form.dataset.wired = '1';
    const key = form.dataset.comp, c = comp(key), ta = $('.cmp-input', form);
    if (form.dataset.on === 'orchestrator') {
      ta.value = c.text;
      ta.addEventListener('blur', rememberBoxes);
    }
    const sharedNote = form.dataset.sharedNote === '1';
    if (sharedNote) {
      const pick = $('input[type=file]', form);
      $('[data-pick-picture]', form).onclick = () => pick.click();
      pick.onchange = () => { addFiles(key, pick.files); pick.value = ''; };
      $('[data-draw-note]', form).onclick = event => hostedDrawNote(key, event.currentTarget);
    }
    let pendingEdit = null, composingReplace = '';
    const trackCaret = () => {
      if (ta.dataset) ta.dataset.caretReady = '1';
      saveComposerCaret(ta, c);
    };
    ta.addEventListener('compositionstart', () => {
      if (ta.dataset) ta.dataset.composing = '1';
      composingReplace = !sharedNote && coversWholeDraft(ta.value, ta.selectionStart, ta.selectionEnd) ? ta.value.trim() : '';
    });
    ta.addEventListener('compositionend', () => {
      if (ta.dataset) delete ta.dataset.composing;
      const committed = String(ta.value || '').trim();
      if (composingReplace && committed && committed !== composingReplace) resetComposerDraftState(form, c);
      composingReplace = '';
    });
    ta.addEventListener('beforeinput', e => {
      if (sharedNote || c.sending) return;
      pendingEdit = {
        sawBeforeInput:true,
        whole:coversWholeDraft(ta.value, ta.selectionStart, ta.selectionEnd),
        prevTrim:String(ta.value || '').trim(),
        inputType:String(e.inputType || ''),
      };
    });
    ta.addEventListener('input', e => {
      const prev = String(c.text || ''), next = String(ta.value || '');
      const prevTrim = prev.trim(), nextTrim = next.trim();
      const prevCaret = c.caret ? { ...c.caret } : null;
      const edit = pendingEdit;
      pendingEdit = null;
      c.text = next;
      trackCaret();
      if (!sharedNote && nextTrim) {
        const inputType = String(e?.inputType || '');
        const hasInsertData = typeof e?.data === 'string' && e.data.length > 0 && !/^history/.test(inputType);
        let replaced = false;
        if (composingReplace && nextTrim !== composingReplace) {
          replaced = true;
          composingReplace = '';
        } else if (hasInsertData && prevTrim && nextTrim !== prevTrim && e.data.trim() === nextTrim) {
          replaced = true;
        } else if (edit?.sawBeforeInput) {
          replaced = Boolean(edit.whole && !/^history/.test(edit.inputType) && nextTrim !== edit.prevTrim);
        } else if (edit?.fromPaste) {
          replaced = Boolean(edit.whole && nextTrim !== edit.prevTrim);
        } else if (hasInsertData) {
          replaced = false;
        } else if (prevTrim && nextTrim !== prevTrim) {
          if (prevCaret && prevCaret.end > prevCaret.start) {
            replaced = coversWholeDraft(prev, prevCaret.start, prevCaret.end);
          } else {
            replaced = looksLikeWholeReplacement(prevTrim, nextTrim);
          }
        }
        if (replaced) resetComposerDraftState(form, c);
      } else if (!nextTrim) {
        composingReplace = '';
      }
      if (!nextTrim) c.cmd = null;
      form.dataset.sel = 0;
      if (!sharedNote) renderSlash(form);
      syncComposer(form, { suggestDelay:true });
    });
    for (const ev of ['keyup', 'mouseup', 'select']) ta.addEventListener(ev, () => { pendingEdit = null; trackCaret(); });
    ta.addEventListener('blur', () => {
      pendingEdit = null;
      composingReplace = '';
      if (ta.dataset?.caretReady === '1' || ta.selectionStart > 0 || ta.selectionEnd > 0 || !c.caret) trackCaret();
    });
    ta.addEventListener('scroll', () => {
      if (ta.dataset?.caretReady === '1' && c.caret) c.caret.top = ta.scrollTop || 0;
    });
    ta.addEventListener('keydown', e => {
      if (c.sending) { if (e.key === 'Enter') e.preventDefault(); return; }
      if (sharedNote) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); saveNote(form); }
        return;
      }
      const menu = $(`#slash-${key}`, form);
      if (!menu.hidden) {
        const items = $$('button', menu), i = +form.dataset.sel || 0;
        if (e.key === 'ArrowDown') { e.preventDefault(); form.dataset.sel = (i + 1) % items.length; renderSlash(form); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); form.dataset.sel = (i - 1 + items.length) % items.length; renderSlash(form); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); items[i] && applyCommand(form, items[i].dataset.cmd); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); menu.hidden = true; form.dataset.slash = ''; return; }
      }
      if (typeof makeTab === 'function' && makeTab(form, e)) return;   // Tab puts the example in (make.js)
      if (form.dataset.on === 'orchestrator') {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runAfterPendingSaves(form, () => orchSubmit(Boolean(e.metaKey || e.ctrlKey))); }
        return;
      }
      if (form.dataset.on === 'quick-start') {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runAfterPendingSaves(form, () => quickStartSubmit(form, { alt:Boolean(e.metaKey || e.ctrlKey) })); }
        return;
      }
      // Enter does what the button says. With Command or Ctrl it does the other one, when the button has two.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && form.dataset.on === 'docs' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendComposer(form, 'docs-agent'); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && form.dataset.on === 'step' && comp(key).flags.orch) { e.preventDefault(); orchestrateOnLine(form, Boolean(e.metaKey || e.ctrlKey) !== Boolean(comp(key).flags.orchLater)); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); const other = (e.metaKey || e.ctrlKey) && $('.send-pick', form); if ((form.dataset.noteFirst === '1') !== Boolean(other)) saveNote(form); else sendComposer(form); }
    });
    ta.addEventListener('paste', e => {
      if (c.sending) { e.preventDefault(); return; }
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); addFiles(key, files); return; }
      if (!sharedNote && typeof makePaste === 'function' && makePaste(form, e)) return;   // A table from Excel is one file (make.js)
      if (e.defaultPrevented) return;
      const pasted = e.clipboardData?.getData?.('text/plain');
      if (!sharedNote && typeof pasted === 'string' && coversWholeDraft(ta.value, ta.selectionStart, ta.selectionEnd) && pasted.trim() !== ta.value.trim()) {
        pendingEdit = { sawBeforeInput:false, fromPaste:true, whole:true, prevTrim:ta.value.trim(), inputType:'insertFromPaste' };
      }
    });
    form.addEventListener('click', e => { if (c.sending && e.target.closest('button')) { e.preventDefault(); e.stopPropagation(); } }, true);
    form.addEventListener('submit', e => { e.preventDefault(); if (form.dataset.on === 'orchestrator') runAfterPendingSaves(form, () => orchSubmit()); else if (form.dataset.on === 'quick-start') runAfterPendingSaves(form, () => quickStartSubmit(form)); else if (form.dataset.on === 'step' && comp(key).flags.orch) orchestrateOnLine(form, Boolean(comp(key).flags.orchLater)); else if (form.dataset.noteFirst === '1') saveNote(form); else sendComposer(form); });
    syncComposer(form);
  });
}
// Fence composer sends on any background Canvas save in flight so no broken attachment is ever sent.
function composerHasPendingSave(c) {
  return Boolean(c?.files?.some(f => f && (f.savingSource || f.saveFailed)));
}
async function awaitPendingDrawingSaves(files, fallbackProjectId = '') {
  const list = Array.isArray(files) ? files : [];
  const pending = list.filter(f => f && (f.savingSource || f.saveFailed));
  if (!pending.length) return { ok:true };
  for (const f of pending) {
    if (f.saveFailed) {
      return { ok:false, error:f.saveError || 'This Canvas could not be saved. Reopen it to try again.' };
    }
    const pid = f.projectId || fallbackProjectId || (typeof project === 'function' ? project()?.id : '') || '';
    if (typeof window !== 'undefined' && typeof window.PenEchoCanvasShell?.awaitSave === 'function') {
      let res;
      try {
        res = await window.PenEchoCanvasShell.awaitSave(pid, f.savingSource);
      } catch (err) {
        return { ok:false, error:String(err?.message || err || 'This Canvas could not be saved.') };
      }
      if (res?.failed) {
        if (!res.timedOut) {
          f.saveFailed = true;
          f.saveError = res.error || 'This Canvas could not be saved.';
        }
        return { ok:false, timedOut:Boolean(res.timedOut), error:res.error || 'This Canvas could not be saved.' };
      }
      if (f.saveFailed) {
        return { ok:false, error:f.saveError || 'This Canvas could not be saved.' };
      }
      if (res && typeof res.picture === 'string' && res.picture) f.path = res.picture;
      delete f.savingSource;
    }
  }
  return { ok:true };
}
function runAfterPendingSaves(form, fn) {
  const key = form?.dataset?.comp, c = key ? comp(key) : null;
  if (!c || !composerHasPendingSave(c)) return fn();
  if (form.dataset.awaitingSave === '1') return;
  form.dataset.awaitingSave = '1';
  form.classList?.add('busy');
  return awaitPendingDrawingSaves(c.files, c.project || (typeof project === 'function' ? project()?.id : '') || '')
    .then(res => {
      delete form.dataset.awaitingSave;
      form.classList?.remove('busy');
      if (!res.ok) {
        if (typeof toast === 'function') toast(res.error || 'This Canvas could not be saved.');
        return;
      }
      return fn();
    })
    .catch(error => {
      delete form.dataset.awaitingSave;
      form.classList?.remove('busy');
      if (typeof toast === 'function') toast(String(error?.message || error || 'This Canvas could not be saved.'));
    });
}
if (typeof uploadFiles === 'function' && !uploadFiles._penechoSaveFenced) {
  const _origUploadFiles = uploadFiles;
  uploadFiles = function(p, files, dir = 'files/_incoming', uploaded = null) {
    if (!composerHasPendingSave({ files })) return _origUploadFiles.call(this, p, files, dir, uploaded);
    return awaitPendingDrawingSaves(files, p?.id || '').then(fenced => {
      if (!fenced.ok) throw new Error(fenced.error);
      return _origUploadFiles.call(this, p, files, dir, uploaded);
    });
  };
  uploadFiles._penechoSaveFenced = true;
}
// on: where the words go, when it is not the box's own (a second button in the box).
function sendComposer(form, on = form.dataset.on) {
  const key = form.dataset.comp, c = comp(key), ta = $('.cmp-input', form), rawText = c.text.trim();
  const marks = form.dataset.on === 'markup' ? unsentMarks() : 0;
  const isAiSend = on !== 'markup' && on !== 'docs' && form.dataset.sharedNote !== '1';
  const slashWf = isAiSend ? composerSlashWorkflow(rawText) : { matched:false, workflow:'', text:rawText };
  const text = slashWf.matched ? slashWf.text : rawText;
  if (slashWf.matched && !text && !c.files.length && !marks) {
    if (typeof toast === 'function') toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWf.workflow) : 'Say what Goal Loop should achieve after /goal.');
    ta.focus();
    return;
  }
  if (!text && !c.files.length && !marks) { ta.focus(); return; }
  if (c.sending || form.dataset.busy || form.dataset.awaitingSave === '1') return;
  if (composerHasPendingSave(c)) return runAfterPendingSaves(form, () => sendComposer(form, on));
  const flags = slashWf.matched ? { ...c.flags, workflow:slashWf.workflow, workflows:true } : c.flags;
  const how = boxSends(form, { ...c, flags }, project(), detectPath(text, { ...c, flags }, project()));
  if (how.mode === 'send') { saveToTopic(form, how); return; }
  form.dataset.busy = '1'; form.classList.add('busy');
  const payload = { text, files: c.files, refers: (c.refers || []).map(r => r.step), quotes: [...(c.refers || [])], box: key, flags, cmd: c.cmd, marks };
  // Your words stay in the box until they have really been saved.
  return Promise.resolve().then(() => SEND[on]?.(payload)).then(() => {
    c.text = ''; c.files = []; c.refers = []; c.flags = { ...c.defaults }; c.cmd = null; delete c.caret; delete c.suggestDismissed; delete c.suggestState;
    // Sending may have redrawn the page, so clear whichever box now shows these words.
    const live = $$('.composer').find(x => x.dataset.comp === form.dataset.comp);
    if (live) { const input = $('.cmp-input', live); input.value = ''; syncComposer(live); input.focus(); }
  }).catch(error => toast(error.message)).finally(() => { delete form.dataset.busy; form.classList.remove('busy'); });
}
// In immediate-run mode the Home sender builds its own /topics body.
// Keep the same optimistic save and retry behavior for module-targeted starts.
function sendMappedHome(fallback, payload, here) {
  const { text, files, flags, cmd, quotes = [], refers = [], box } = payload;
  if (here || flags?.topic || !flags?.mapTargets?.length || (!text && !flags.make)) return fallback(payload, here);
  const p = project(), c = { flags, files, cmd }, plan = detectPath(text, c, p);
  if (plan.kind !== 'line' || p.id !== flags.mapProject || embedCanvas().canvas) return fallback(payload, here);
  const took = { ...flags, text, files:[...files], refers:[...quotes] };
  const words = text || (files.every(f => f.source) ? 'See the picture.' : `Use ${files.map(f => f.name).join(', ')}`);
  const offMain = Boolean(targetBody(p, boxTarget(c, p)).offMain);
  const working = availableAgents().length > 0;
  const entry = showAtOnce(p, { kind:'ask', text:words, took, here:null, sent:true, status:working ? 'working' : 'not-started', offMain });
  saveBehind(entry, box || boxKey('home-' + p.id), took, async () => {
    const attachments = files.length ? await uploadFiles(p, files) : [];
    return api(`${pathFor(p.id)}/topics`, { method:'POST', body:{
      text:words, topic:'new', kinds:plan.kinds || ['ask','work'], path:plan.path,
      agent:flags.agent || (typeof defaultPreset === 'function' && defaultPreset()?.agent) || p.defaultAgent, attachments, refers:refers.map(savedId),
      ...(flags.make ? { make:flags.make } : {}), ...challengersSent(took), ...(offMain ? { offMain:true } : {}),
    } });
  }).then(made => {
    if (made && S.cur === p.id && S.route.view === 'line' && S.route.line === made.slug) pollActivity();
    if (made && !working) toast('No agent is installed here, so copy the prompt into one you run yourself.', { label:'Copy prompt', fn:() => {
      const l = lineById(project(), made.slug);
      if (l) copyText(agentPrompt(project(), l).text, 'Copied the prompt');
    } });
  });
}
const SEND = {};
