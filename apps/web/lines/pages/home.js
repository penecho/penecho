// The first page of a project, its settings and prompts.
// ---------- Home ----------
// All lines (panorama.js): the heading with the counts that filter them and a box to type in, then the trunk with a tick for each day and one drawn row for each line.
function panoHTML() {
  return `<section class="pano" id="pano" aria-label="All tasks">
    <header class="pano-head"><h2>All tasks</h2><div class="pano-sum" id="panoSum"></div><label class="hl-find">${ic('search', 15)}<input type="text" id="homeFilter" inputmode="search" placeholder="Filter" aria-label="Filter tasks" autocomplete="off" spellcheck="false"></label><div class="pano-results" id="panoResults" hidden></div></header>
    <div class="pano-folders" id="panoFolders" role="group" aria-label="Code folders" hidden></div>
    <div class="pano-sheet" id="panoSheet"><div class="hl-start" id="panoStart"></div><div class="hl-rows" id="panoRows"></div></div>
  </section>`;
}
const inlineText = t => esc(String(t).replace(/\*\*/g, '').replace(/`/g, ''));
const shortWhen = ms => { const d = new Date(ms), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : d.toLocaleDateString([], { month:'short', day:'numeric' }); };
// Pictures, Canvases and notes, newest first. Everything else, including files you just dropped in the folder, stays in Canvases & files.
function shelfItems(p) {
  const items = [];
  // What came of each request: its picture and its words, together.
  const used = new Set();
  for (const l of allLines(p)) {
    const pics = resultPictures(p, l);
    pics.forEach(pic => used.add(pic.path));
    [...l.ask.files, ...l.ask.later.flatMap(x => x.files || [])].forEach(f => used.add(f.path));
    if (l.result?.text || pics.length) items.push({ type:'result', line:l.id, path:pics[0]?.path || '', title:l.title, excerpt:plainOut(l.result?.text || ''), mtime:l.statusAt });
  }
  for (const c of p.pictures) if (c.hasPicture && !used.has(c.path)) items.push({ type:'canvas', source:c.source, path:c.path, title:c.title, mtime:c.mtime, topic:c.topic });
  for (const n of p.notes) items.push({ type:'note', path:n.path, title:n.title, excerpt:n.excerpt, mtime:n.mtime });
  return items.sort((a, b) => b.mtime - a.mtime);
}
function fileThumb(item, p) {
  if (item.type === 'result') return item.path ? `<div class="ft ft-both"><div class="ft-img"><img src="${esc(assetUrl(p, item.path))}" alt=""></div>${item.excerpt ? `<p>${inlineText(item.excerpt.slice(0, 220))}</p>` : ''}</div>` : `<div class="ft ft-doc"><p>${inlineText(item.excerpt.slice(0, 320))}</p></div>`;
  if (item.type === 'canvas' || item.type === 'image') return `<div class="ft ft-img"><img src="${esc(assetUrl(p, item.path))}" alt=""></div>`;
  if (item.type === 'note') return `<div class="ft ft-doc"><p>${inlineText(item.excerpt || item.title)}</p></div>`;
  if (item.type === 'doc') return `<div class="ft ft-doc ft-icon">${ic('doc', 30)}</div>`;
  return `<div class="ft ft-file">${ic(FILE_ICON(item.title), 30)}<span>${esc(item.title.split('.').pop().toUpperCase())}</span></div>`;
}
const fileCard = (item, p, i, solo) => `<button type="button" class="file-card ${solo && i === 0 && item.type === 'canvas' ? 'big' : ''}" ${item.type === 'result' ? `data-act="open-line" data-line="${esc(item.line)}"` : `data-act="open-shelf" data-path="${esc(item.path)}" data-source="${esc(item.source || '')}" data-kind="${item.type}"`}>${fileThumb(item, p)}<div class="fc-foot"><span class="fc-ic">${ic({ result:'check', canvas:'canvas', note:'note', doc:'doc', image:'image', file:'file' }[item.type], 15)}</span><strong>${esc(item.title)}</strong><span class="fc-when">${esc(shortWhen(item.mtime))}</span></div></button>`;
// A folder of notes or Canvases with no list of lines still needs somewhere to see what is in it. With a list, the page ends at the list.
function belowHTML(p) {
  const shape = homeShape(p);
  const items = shelfItems(p).slice(0, 12), heading = shape === 'notes' ? 'Notes' : 'Results and notes';
  const tile = shape === 'notes' ? `<button type="button" class="add-tile" data-act="new-note-quick">${ic('plus', 20)}<span>New note</span></button>` : shape === 'canvas' ? `<button type="button" class="add-tile" data-act="new-canvas">${ic('plus', 20)}<span>New Canvas</span></button>` : '';
  return `<div class="below solo">
    <section class="shelf shape-${shape}" aria-label="${heading}">
      <header class="sec-head"><h2>${heading}</h2></header>
      ${items.length || tile ? `<div class="file-grid">${items.map((it, i) => fileCard(it, p, i, true)).join('')}${tile}</div>` : '<p class="empty-line">Nothing here yet.</p>'}
    </section>
  </div>`;
}
function refreshBelow() {
  const host = $('#homeBelow'), p = project(); if (!host || !p) return;
  const next = belowHTML(p);
  if (host.dataset.h !== next) { host.innerHTML = next; host.dataset.h = next; }
}
function presetArt(k) {
  const a = {
    map:'<rect x="8" y="24" width="30" height="20" rx="3" fill="#fff" stroke="#9aa1ad"/><rect x="62" y="10" width="30" height="20" rx="3" fill="#fff" stroke="#9aa1ad"/><rect x="62" y="40" width="30" height="20" rx="3" fill="#fff" stroke="#9aa1ad"/><path d="M38 31l24-11M38 37l24 13" stroke="#4f46e5" stroke-width="2" fill="none"/>',
    doc:'<rect x="28" y="6" width="44" height="58" rx="3" fill="#fff" stroke="#9aa1ad"/><path d="M36 18h22" stroke="#20242c" stroke-width="3"/><path d="M36 28h28M36 35h28M36 42h20M36 50h24" stroke="#b8bdc7" stroke-width="2"/>',
    slides:'<rect x="14" y="10" width="72" height="44" rx="3" fill="#fff" stroke="#9aa1ad"/><path d="M26 44V34M38 44V26M50 44V30M62 44V20M74 44V28" stroke="#4f46e5" stroke-width="5"/>',
    proto:'<rect x="12" y="8" width="76" height="54" rx="4" fill="#fff" stroke="#9aa1ad"/><path d="M12 18h76" stroke="#d6d9df"/><rect x="20" y="26" width="26" height="28" rx="2" fill="#eeedfc"/><rect x="52" y="26" width="30" height="9" rx="2" fill="#4f46e5"/><path d="M52 44h30M52 50h22" stroke="#b8bdc7" stroke-width="2"/>',
    explorer:'<rect x="8" y="8" width="84" height="54" rx="3" fill="#fff" stroke="#9aa1ad"/><path d="M15 17h40" stroke="#20242c" stroke-width="3"/><rect x="15" y="24" width="20" height="8" rx="2" fill="#eeedfc" stroke="#4f46e5"/><rect x="40" y="24" width="20" height="8" rx="2" fill="#eeedfc" stroke="#4f46e5"/><rect x="65" y="24" width="20" height="8" rx="2" fill="#eeedfc" stroke="#4f46e5"/><rect x="15" y="37" width="33" height="18" rx="2" fill="#f2f3f6"/><rect x="52" y="37" width="33" height="18" rx="2" fill="#f2f3f6"/>',
    code:'<rect x="12" y="10" width="76" height="50" rx="4" fill="#fff" stroke="#9aa1ad"/><path d="M22 22h24" stroke="#b8bdc7" stroke-width="3"/><path d="M22 32h40" stroke="#277a4c" stroke-width="3"/><path d="M22 42h30" stroke="#b4232c" stroke-width="3"/><path d="M22 52h18" stroke="#b8bdc7" stroke-width="3"/>',
    blank:'<rect x="12" y="8" width="76" height="54" rx="4" fill="#fff" stroke="#9aa1ad"/><path d="M26 44c10-18 18-22 26-10s14 8 22-10" fill="none" stroke="#c94f3d" stroke-width="3" stroke-linecap="round"/>',
    note:'<path d="M22 10h56v36L60 62H22z" fill="#fff3bf" stroke="#d9bf5e"/><path d="M60 62V46h18" fill="none" stroke="#d9bf5e"/><path d="M32 24h34M32 34h26" stroke="#8d7a2c" stroke-width="2.500"/>',
  }[k];
  return `<svg viewBox="0 0 100 70" aria-hidden="true">${a}</svg>`;
}
// The Vault only shows where the folders are. Changing them is in Settings.
// On this computer a folder opens in Finder or Explorer from where its path is shown.
const folderOpens = (which, folder) => (S.thisComputer && S.openFolderLabel ? `<button type="button" class="icon-btn tiny" data-act="project-folder" data-which="${which}" data-path="${esc(folder)}" aria-label="${esc(S.openFolderLabel)}" title="${esc(S.openFolderLabel)}">${ic('arrow', 14)}</button>` : '');
const CODE_WHY = 'Link one to sync the latest conversations from every agent in that folder.';
function whereRow(p, { compact = false, change = true } = {}) {
  if (p.quickLines) {
    return `<div class="where ${compact ? 'compact' : ''}">
      <div class="where-item"><span class="where-k">${ic('files', 16)}Quick Tasks folder</span><code title="${esc(p.vault.path)}">${esc(p.vault.path)}</code>${folderOpens('docs', p.vault.path)}</div>
    </div>`;
  }
  const code = (p.vault.code[0] || {}).path, extra = p.vault.code.slice(1).map(c => c.path).filter(Boolean);
  return `<div class="where ${compact ? 'compact' : ''}">
    <div class="where-item"><span class="where-k">${ic('files', 16)}Docs folder</span><code title="${esc(p.vault.path)}">${esc(p.vault.path)}</code>${folderOpens('docs', p.vault.path)}${change ? '<button type="button" class="btn sm" data-act="choose-folder">Change</button>' : ''}</div>
    <div class="where-item"><span class="where-k">${ic('code', 16)}Code folder</span>${code ? `<code title="${esc(code)}">${esc(code)}</code>${folderOpens('code', code)}` : change ? '' : '<span class="muted">None</span>'}${change || !code ? `<button type="button" class="btn sm" data-act="edit-code">${code ? 'Change' : 'Add'}</button>` : ''}${!code && change ? `<span class="where-hint">${CODE_WHY}</span>` : ''}${code ?`<button type="button" class="ghost tiny-g" data-act="copy-pointer" title="Tell agents in the code folder where these docs are">Copy pointer for AGENTS.md</button>` : ''}</div>
    ${extra.map(c => `<div class="where-item"><span class="where-k">${ic('code', 16)}Code folder</span><code title="${esc(c)}">${esc(c)}</code>${folderOpens('code', c)}${change ? `<button type="button" class="btn sm" data-act="remove-code" data-path="${esc(c)}">Remove</button>` : ''}</div>`).join('')}
    ${change && code ? `<div class="where-item where-add"><button type="button" class="btn sm" data-act="add-code" title="Each code folder gets its own tree on the home">${ic('plus', 14)}Add folder</button></div>` : ''}
  </div>`;
}
const modelExplainerHTML = () => { const lang = typeof linesLang === 'function' ? linesLang() : 'en'; return `<div class="pls">${PenEchoProjects.followHTML(lang, S.agents)}${PenEchoProjects.visionHTML(lang)}${PenEchoProjects.explainerHTML()}</div>`; };
// ---------- The drawing skill ----------
const MEMORY_WHY = "Tells Claude, Codex and your other agents, in their own apps too, to read MEMORY.md first and to change it only with its command, which keeps it to 60 short lines.";
const SKILL_WHY = "When you ask Claude or Codex to draw in their own app, they don't know about PenEcho's Canvas, so you get text art. This skill tells them, and the picture shows up here, ready to edit.";
// A project with lines shows the same pair while the drawing skill is still offered. Adding it or Later hides both.
const skillOfferHTML = p => p.offerSkill && !p.canvasSkill ? skillPairHTML(p, { slim:true }) : '';
// Offer only skills that still need adding, memory first. Installed skills are managed in Settings.
function skillPairHTML(p, { slim = false } = {}) {
  const memory = !p.memorySkill && p.projectMemory !== false ? (slim
    ? `<section class="skill-offer is-slim" aria-label="Memory skill"><span class="skill-mark">${ic('memory', 15)}</span><div class="skill-text"><strong>Let agents keep project memory</strong><span>Adds a skill so Claude &amp; Codex read MEMORY.md first and update it safely.</span></div><div class="skill-acts"><button type="button" class="btn sm primary" data-act="memory-skill-add">Add skill</button></div></section>`
    : `<section class="skill-offer" aria-label="Memory skill"><span class="skill-mark">${ic('memory', 18)}</span><div class="skill-text"><strong>Let your agents keep this project's memory</strong><p>${esc(MEMORY_WHY)}</p></div><div class="skill-acts"><button type="button" class="btn sm primary" data-act="memory-skill-add">Add skill</button></div></section>`) : '';
  const drawing = p.offerSkill && !p.canvasSkill ? (slim
    ? `<section class="skill-offer is-slim" aria-label="Add the drawing skill"><span class="skill-mark">${ic('pen', 15)}</span><div class="skill-text"><strong>Let agents draw on Canvas</strong><span>Adds a skill so Claude &amp; Codex draw editable diagrams here instead of text art.</span></div><div class="skill-acts"><button type="button" class="btn sm primary" data-act="skill-add">Add skill</button><button type="button" class="btn sm ghost-b" data-act="skill-later">Later</button></div></section>`
    : `<section class="skill-offer" aria-label="Add the drawing skill"><span class="skill-mark">${ic('pen', 18)}</span><div class="skill-text"><strong>Let your agents draw on this project's Canvas</strong><p>${esc(SKILL_WHY)}</p></div><div class="skill-acts"><button type="button" class="btn sm primary" data-act="skill-add">Add skill</button><button type="button" class="btn sm" data-act="skill-later">Later</button></div></section>`) : '';
  return memory || drawing ? `<div class="skill-pair${slim ? ' is-slim' : ''}">${memory}${drawing}</div>` : '';
}
// Conversations from before the project was linked come in only when you ask.
const syncButton = (primary = true, synced = false) => `<button type="button" class="btn ${primary ? 'primary' : 'sm'} sync-btn" data-act="sync-recent" ${S.syncing ? 'disabled' : ''}>${ic('retry', 15)}${S.syncing ? 'Syncing…' : synced ? 'Sync more' : 'Sync recent conversations'}</button>`;
const SYNC_WHY = 'Your latest 50 conversations in this project\'s folders.';
const SYNC_MORE_WHY = 'Up to 50 more unsynced conversations in this project\'s folders, newest first.';
const SYNC_FOLDER_WHY = 'Your latest 50 conversations in this folder.';
const SYNC_EACH_WHY = 'Your latest 50 conversations in each of this project\'s folders.';
const SYNC_EACH_MORE_WHY = 'Up to 50 more unsynced conversations in each of this project\'s folders, newest first.';
// With several code folders a sync takes 50 from each, so the words say so.
const syncWhy = (p, more) => (p?.folders?.length > 1 ? (more ? SYNC_EACH_MORE_WHY : SYNC_EACH_WHY) : more ? SYNC_MORE_WHY : SYNC_WHY);
const syncOfferHTML = () => `<section class="sync-offer" aria-label="Sync recent conversations">${syncButton()}<p>${syncWhy(project())}</p></section>`;
// Each conversation becomes a line as soon as it is read, so the page looks again often while a sync runs: the first line shows at once, not after all 50.
// Asked again while one runs, as when a new code folder is linked, it syncs once more when that one ends.
ACT['sync-recent'] = async el => {
  const p = project(), folder = el?.dataset?.folder || '';
  if (S.syncing) { S.syncAgain = { id:p.id, folder }; return; }
  S.syncing = true; render();
  const looking = setInterval(() => { if (S.cur === p.id) poll(); }, 600);
  try {
    const { added, elsewhere = [], warnings = [] } = await api(`${pathFor(p.id)}/sync`, { method:'POST', body:{ folder } });
    toast(warnings.length ? `Synced ${added}. ${warnings.length === 1 ? '1 warning:' : `${warnings.length} warnings:`} ${warnings[0]}` : added ? `Synced ${added} ${added === 1 ? 'conversation' : 'conversations'}.` : elsewhere.length ? `These folders' conversations are already in ${elsewhere.join(', ')}.` : folder ? 'No other conversations in this folder.' : 'No other conversations in these folders.');
    await loadState(p.id, { force:true });
    await loadProjects();
  } catch (error) { toast(error.message); }
  finally {
    clearInterval(looking); S.syncing = false;
    const again = S.syncAgain; S.syncAgain = null;
    if (again && again.id === project()?.id) ACT['sync-recent']({ dataset:{ folder:again.folder } }); else render();
  }
};
// A new project made with a code folder brings in its conversations by itself. If none come, its empty page stays, with the other ways to start.
function syncIfNew(id) {
  const p = project();
  if (p?.id === id && p.code && !p.synced && !allLines(p).length && !HOSTED) ACT['sync-recent']();
}
async function openMade(made) {
  await loadProjects();
  await switchProject(made.id);
  syncIfNew(made.id);
}
// The third way to start an empty project. Without a code folder it asks for one, then syncs at once.
ACT['start-sync'] = () => {
  const p = project();
  if (p.code) return ACT['sync-recent']();
  pathForm({ title:'Code folder', label:'Where the code for this project is. Conversations with your agents there come in as tasks.', value:'', pick:'Choose the code folder', code:true, onSave:async v => { await patchProject({ codePath:v }); render(); if (v) ACT['sync-recent'](); } });
};
function promptForm(p) {
  const b = $('#lightbox');
  b.innerHTML = `<form class="lb-card path-form" id="promptForm" role="dialog" aria-label="Project prompt"><header><strong>Project prompt</strong><button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button></header>
    <div class="path-body"><label for="promptInput">Added to every agent's prompt in this project, like AGENTS.md or CLAUDE.md.</label>
    <textarea id="promptInput" rows="10" maxlength="12000" spellcheck="true" placeholder="For example: Write in British English. Prefer small commits."></textarea>
    <p class="form-error" id="promptError" hidden></p>
    <div class="path-acts">
      ${p.prompt ? '<button type="button" class="btn" id="promptClear">Remove</button>' : ''}
      <button type="button" class="btn" data-act="lb-close">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </div></div></form>`;
  b.hidden = false;
  const area = $('#promptInput');
  area.value = p.prompt || '';
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
  const error = $('#promptError');
  const save = async value => {
    const submit = $('#promptForm [type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await patchProject({ prompt:value });
      closeLightbox();
      render();
    } catch (e) {
      error.hidden = false;
      error.textContent = e.message;
      if (submit) submit.disabled = false;
    }
  };
  $('#promptForm').addEventListener('submit', e => { e.preventDefault(); save(area.value); });
  $('#promptClear')?.addEventListener('click', () => save(''));
}
ACT['edit-prompt'] = () => { const p = project(); if (p) promptForm(p); };
function settingsHTML(p) {
  const promptText = String(p.prompt || '').replace(/\s+/g, ' ').trim();
  const promptPreview = promptText.length > 140 ? `${promptText.slice(0, 137)}…` : promptText;
  const promptRow = `<section class="set-row" aria-label="Custom prompt"><div class="set-text"><strong>Custom prompt</strong><p${promptText ? ' data-no-i18n' : ''}>${promptText ? esc(promptPreview) : 'Added to every agent\'s prompt in this project.'}</p></div><button type="button" class="btn sm" data-act="edit-prompt">${promptText ? 'Edit' : 'Add'}</button></section>`;
  if (p.quickLines) {
    return `<div class="page settings-page"><h1>Quick Tasks</h1>
      <section class="set-row" aria-label="About Quick Tasks"><div class="set-text"><strong>Standalone Tasks</strong><p>Quick Tasks holds Tasks you start without a project in PenEcho’s local state folder. Move any Task into a project from its menu anytime.</p></div><button type="button" class="btn sm primary" data-act="quick-new-line">${ic('plus', 14)}New task</button></section>
      ${whereRow(p, { change:false })}
    </div>`;
  }
  return `<div class="page settings-page"><h1>Project settings</h1>
    <section class="set-row" aria-label="Name"><div class="set-text"><strong>Name</strong><p>${esc(p.name)}</p></div><button type="button" class="btn sm" data-act="project-rename">Rename</button></section>
    ${whereRow(p)}
    ${typeof projectCloudSettingsHTML === 'function' ? projectCloudSettingsHTML(p) : ''}
    ${typeof topicsSettingsRow === 'function' ? topicsSettingsRow(p) : ''}
    <section class="set-row" aria-label="Project knowledge"><div class="set-text"><strong>Project knowledge</strong><div class="set-switches">
      <label class="wake" title="MEMORY.md: what every agent should know before it starts, kept by the agents"><input type="checkbox" id="projectMemory" ${p.projectMemory !== false ? 'checked' : ''}><span>Project memory</span></label>
      ${p.topicsHidden ? '' : `<label class="wake" title="topics/ and understanding.md: each task filed under its Topic, kept by the agents"><input type="checkbox" id="projectTopics" ${p.projectTopics !== false ? 'checked' : ''}><span>Project Topics</span></label>`}
    </div></div></section>
    ${promptRow}
    <section class="set-row" aria-label="Recent conversations"><div class="set-text"><strong>Recent conversations</strong><p>${syncWhy(p, Boolean(p.synced))}</p></div>${syncButton(false, Boolean(p.synced))}</section>
    <section class="set-row" aria-label="Archive"><div class="set-text"><strong>${p.archived ? 'Archived' : 'Archive this project'}</strong><p>${HOSTED ? (p.archived ? 'It is out of the sidebar. Archived at the end of the sidebar lists it.' : 'It leaves the sidebar. Its tasks and files stay in PenEcho Cloud, and Restore brings it back.') : p.archived ? 'It is out of the sidebar list and the Canvas. Settings › Archived lists it.' : 'It leaves the sidebar and the Canvas. Its folders and tasks stay as they are, and Restore brings it back.'}</p></div>${p.archived ? '<button type="button" class="btn sm primary" data-act="project-restore">Restore</button>' : '<button type="button" class="btn sm" data-act="project-archive">Archive</button>'}</section>
    ${typeof hostedDeleteRow === 'function' ? hostedDeleteRow(p) : ''}
    ${p.myCanvases ? `<section class="set-row" aria-label="Canvas library"><div class="set-text"><strong>Canvas library</strong><p>Copy Canvases from the Library that are not in My Canvases yet.</p></div><button type="button" class="btn sm" data-act="canvas-library">${ic('archive', 14)}Bring in from the Library</button></section>` : ''}
    <section class="set-row" aria-label="Drawing skill"><div class="set-text"><strong>Drawing skill</strong><p>${esc(SKILL_WHY)}</p></div>
      ${p.canvasSkill ? `<button type="button" class="btn sm" data-act="skill-remove">Remove</button>` : `<button type="button" class="btn sm primary" data-act="skill-add">Add skill</button>`}</section>
    ${p.projectMemory === false ? '' : `<section class="set-row" aria-label="Memory skill"><div class="set-text"><strong>Memory skill</strong><p>${esc(MEMORY_WHY)}</p></div>
      ${p.memorySkill ? `<button type="button" class="btn sm" data-act="memory-skill-remove">Remove</button>` : `<button type="button" class="btn sm primary" data-act="memory-skill-add">Add skill</button>`}</section>`}
  </div>`;
}
// Light, Dark or System holds on every project's pages on this device. The Canvas keeps its own look.
const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
const themeRow = () => window.linesTheme ? `<section class="set-row set-theme" aria-label="Appearance"><div class="set-text"><strong>Appearance</strong></div><div class="seg" role="radiogroup" aria-label="Appearance">${THEMES.map(([k, label]) => `<button type="button" role="radio" aria-checked="${linesTheme.get() === k}" data-act="set-theme" data-theme="${k}"><span>${label}</span></button>`).join('')}</div></section>` : '';
ACT['set-theme'] = el => {
  linesTheme.set(el.dataset.theme);
  $$('[data-act="set-theme"]').forEach(b => b.setAttribute('aria-checked', String(b === el)));
};
async function setArchived(on) {
  const p = project(); if (!p) return;
  try {
    await patchProject({ archived:on });
    await loadProjects(); await loadState(p.id, { force:true });
    refreshChrome(); render();
    if (on) toast(`Archived ${p.name}`, { label:'Undo', fn:() => setArchived(false) });
  } catch (error) { toast(error.message); }
}
ACT['project-archive'] = () => setArchived(true);
ACT['project-restore'] = () => setArchived(false);
// The name shown in PenEcho. The folders keep their own names. Any project can be renamed, not only the one on screen.
ACT['project-rename'] = el => {
  const cur = project(), id = el?.dataset?.p || cur?.id, p = id === cur?.id ? cur : summaryOf(id), dialog = document.createElement('dialog');
  if (!p) return;
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'projectNameTitle');
  dialog.innerHTML = `<form><h2 id="projectNameTitle">Rename project</h2><label for="projectNameInput">Name</label><input id="projectNameInput" name="name" maxlength="80" required value="${esc(p.name)}" autocomplete="off"><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Save name</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (el?.isConnected) el.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault();
    const name = $('input', dialog).value.trim(), submit = $('button[type="submit"]', dialog);
    if (!name || name === p.name) { dialog.close(); return; }
    submit.disabled = true;
    try {
      if (id === cur?.id) { await patchProject({ name }); document.title = `${name} · PenEcho`; }
      else { await api(pathFor(id), { method:'PATCH', body:{ name } }); await loadProjects(); }
      dialog.close();
      refreshChrome(); if (id === cur?.id) { if (S.route.view === 'settings') render(); else refreshDesk(); }
      if (!$('#switcher').hidden) renderSwitcher();
    } catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = error.message; submit.disabled = false; }
  };
  dialog.showModal();
  $('input', dialog).select();
};
// On this computer a folder opens in Finder. From another device its path is copied instead.
ACT['project-folder'] = el => {
  railCardHide();
  if (!(S.thisComputer && S.openFolderLabel)) { copyText(el.dataset.path, `Copied ${el.dataset.path}`); return; }
  api(`${pathFor(el.dataset.p || project().id)}/open-folder`, { method:'POST', body:{ which:el.dataset.which, ...(el.dataset.which === 'code' && el.dataset.path ? { folder:el.dataset.path } : {}) } }).catch(error => toast(error.status === 404 && !error.code ? 'Restart PenEcho to open folders from here.' : error.message));
};
const afterSkill = async p => { await loadState(p.id, { force:true }); refreshChrome(); if (S.route.view === 'home' || S.route.view === 'settings') render(); };
async function setSkill(on) {
  const p = project();
  await api(`${pathFor(p.id)}/skill`, { method:on ? 'POST' : 'DELETE', body:on ? {} : undefined });
  await afterSkill(p);
  toast(on ? "Added. Your agents now draw on this project's Canvas." : 'Removed the drawing skill.', { label:'Undo', fn:() => setSkill(!on).catch(error => toast(error.message)) });
}
ACT['skill-add'] = () => setSkill(true).catch(error => toast(error.message));
ACT['skill-remove'] = () => setSkill(false).catch(error => toast(error.message));
async function setMemorySkill(on) {
  const p = project();
  await api(`${pathFor(p.id)}/memory-skill`, { method:on ? 'POST' : 'DELETE', body:on ? {} : undefined });
  await afterSkill(p);
  toast(on ? 'Added. Your agents now keep MEMORY.md with its command.' : 'Removed the memory skill.', { label:'Undo', fn:() => setMemorySkill(!on).catch(error => toast(error.message)) });
}
ACT['memory-skill-add'] = () => setMemorySkill(true).catch(error => toast(error.message));
ACT['memory-skill-remove'] = () => setMemorySkill(false).catch(error => toast(error.message));
ACT['skill-later'] = () => patchProject({ offerSkill:false }).then(render).catch(error => toast(error.message));
// Example projects show what a project can hold, on an empty project. penecho.ai makes no slides, so it leaves out the Excel to PPT one. Someone with no project of their own already has them in the sidebar; anywhere else the first click makes the one you pick.
const EXAMPLE_PROJECTS = [
  { kind:'app', name:'PulseBoard app (Demo)', icon:'code', type:'Code & workflows', lines:4 },
  { kind:'class', name:'College Math & Physics (Demo)', icon:'pen', type:'Math & physics', lines:2 },
  { kind:'deck', name:'Q4 Strategy Deck (Demo)', icon:'slides', type:'Excel to PPT', lines:1 },
];
const examplesHTML = () => `<section class="examples" aria-label="Example projects">
        <header><strong>Example projects</strong></header>
        <div class="ex-row">${EXAMPLE_PROJECTS.filter(x => !(HOSTED && x.kind === 'deck')).map(x => `<button type="button" class="ex-card k-${x.kind}" data-act="open-example" data-kind="${x.kind}"><span class="ex-ic">${ic(x.icon, 18)}</span><span class="ex-t"><strong>${esc(x.name)}</strong><span>${esc(`${x.type} · ${x.lines} task${x.lines === 1 ? '' : 's'}`)}</span></span><span class="ex-go">${ic('right', 14)}</span></button>`).join('')}</div>
      </section>`;
let examplesOfferBusy = false;
