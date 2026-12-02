// Quick Start (#start) and Quick Lines: start a new Line in the last accessed project,
// another chosen project, or without a project (Quick Lines in PenEcho's own state folder).
// Normally saves a draft (Not sent) or note; with Orchestrator on, the words become its job (start now or for later).
const QS_KEY = 'quick-start';
const QS_ORCH_KEY = 'penecho-quick-start-orch-v1';
const QS = { projectId:'', lastActiveProjectId:'', explicitNone:false, branchTarget:null, pendingBranch:null, pendingNone:false, loadingProject:'', triedProject:'', sending:false, orchOn:true, orchMode:'start' };

// The Orchestrator toggle starts ON by default and is remembered across visits,
// without overriding "there is no project to run it in".
function qsReadOrchSaved() {
  try { return localStorage.getItem(QS_ORCH_KEY) !== '0'; } catch { return true; }
}
function qsWriteOrchSaved(on) {
  try { localStorage.setItem(QS_ORCH_KEY, on ? '1' : '0'); } catch { /* Only a convenience. */ }
}
QS.orchOn = qsReadOrchSaved();
const qsIsOrch = () => Boolean(QS.orchOn && qsSelectedProject());
const QSMore = { el:null, fly:null, kind:'', anchor:null, generation:0 };
const quickLines = () => (Array.isArray(S.projects) ? S.projects.find(p => p.quickLines) : null);

async function ensureQuickLines() {
  if (quickLines()) return quickLines();
  await api('/quick-lines', { method:'POST' });
  await loadProjects();
  return quickLines();
}

function quickStartHash(hash) {
  return !HOSTED && (hash === '#start' || /^#start\/[^/?#]+$/.test(String(hash || '')));
}
function parseQuickStartHash(hash) {
  if (!quickStartHash(hash)) return null;
  const parts = String(hash).replace(/^#/, '').split('/');
  if (parts.length < 2) return { projectId:'' };
  try { return { projectId:decodeURIComponent(parts[1]) }; } catch { return { projectId:'' }; }
}
const quickStartHashFor = () => (QS.projectId ? `#start/${encodeURIComponent(QS.projectId)}` : '#start');

function qsEligibleProjects() {
  if (typeof railOrder === 'function') return railOrder().filter(p => !p.missing && !p.archived && !p.myCanvases && !p.quickLines);
  return (S.projects || []).filter(p => !p.missing && !p.archived && !p.myCanvases && !p.quickLines);
}
function qsDefaultProjectId() {
  const eligible = qsEligibleProjects();
  if (!eligible.length) return '';
  if (S.cur && eligible.some(p => p.id === S.cur)) return S.cur;
  const byOpened = eligible.filter(p => Number(p.lastOpenedAt) > 0).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  if (byOpened.length) return byOpened[0].id;
  return eligible[0].id;
}
function qsEnsureDefaultProject() {
  if (QS.projectId) {
    if (qsEligibleProjects().some(p => p.id === QS.projectId)) return;
    QS.projectId = '';
    QS.branchTarget = null;
  }
  if (!QS.explicitNone) QS.projectId = qsDefaultProjectId();
}
function qsSelectedProject() {
  if (!QS.projectId) return null;
  const hit = qsEligibleProjects().find(p => p.id === QS.projectId);
  if (!hit) { QS.projectId = ''; QS.branchTarget = null; return null; }
  return hit;
}
function qsProjectState() {
  const p = qsSelectedProject();
  return p ? S.data[p.id] || null : null;
}

function qsStoragePathLabel() {
  const raw = quickLines()?.docsPath || S.quickLinesPath || '';
  if (!raw) return '';
  return typeof shortPath === 'function' ? shortPath(raw) : raw;
}

// With more than one code folder the target names its folder too, as the home's box does (composer.js boxTarget).
function qsBranchTargetFor(state) {
  if (!state) return null;
  const chosen = QS.branchTarget, fp = typeof projectFolders === 'function' && projectFolders(state) ? folderProject(state, (!chosen?.off && chosen?.folder) || homeFolder(state)) : state;
  if (fp.git !== true) return fp.folder ? { main:true, folder:fp.folder, noGit:true } : null;
  if (chosen?.branch && fp.branches?.[chosen.branch]?.merged) QS.branchTarget = null;
  const t = QS.branchTarget && (!fp.folder || QS.branchTarget.off || (QS.branchTarget.folder || fp.folder) === fp.folder) ? QS.branchTarget : { main:true };
  return fp.folder && !t.off ? { ...t, folder:fp.folder } : t;
}

function qsSubtitleHTML() {
  const proj = qsSelectedProject();
  if (!proj) {
    const loc = qsStoragePathLabel();
    return `<span class="qs-sub-pill">${ic('spark', 13)}<span>Quick Line</span></span><span class="qs-sub-sep" aria-hidden="true">·</span><span class="qs-sub-note"${loc ? ` title="${esc(loc)}"` : ''}>Saved locally without a project · Move to a project anytime</span>`;
  }
  const pathText = proj.code || proj.docsPath || '';
  const shownPath = pathText ? (typeof shortPath === 'function' ? shortPath(pathText) : pathText) : '';
  return `${glyph(proj, 16)}<strong class="qs-sub-proj">${esc(proj.name)}</strong>${shownPath ? `<span class="qs-sub-sep" aria-hidden="true">·</span><code class="qs-sub-path" title="${esc(pathText)}">${esc(shownPath)}</code>` : ''}`;
}

function qsProjectPickerHTML() {
  const proj = qsSelectedProject();
  if (!proj) {
    return `<button type="button" class="qs-ctx-btn qs-project-pick is-none" data-act="qs-pick-project" aria-haspopup="menu" title="Select project or start without a project">${ic('files', 14)}<span>No project</span>${ic('down', 13)}</button>`;
  }
  return `<span class="qs-proj-selected"><button type="button" class="qs-ctx-btn qs-project-pick is-picked" data-act="qs-pick-project" aria-haspopup="menu" title="${esc(proj.name)}">${glyph(proj, 16)}<span class="qs-proj-name">${esc(proj.name)}</span>${ic('down', 13)}</button><button type="button" class="qs-proj-clear" data-act="qs-clear-project" aria-label="Clear project (start without a project)" title="Start without a project">${ic('x', 12)}</button></span>`;
}

// ---------- Code folders & Git targets ----------
const qsCodeFolders = state => (Array.isArray(state?.folders) && state.folders.length > 1 ? state.folders : null);
function qsHomeFolder(state) {
  if (typeof homeFolder === 'function') return homeFolder(state) || '';
  return qsCodeFolders(state)?.[0]?.path || '';
}
function qsFolderProject(state, target) {
  if (!state) return null;
  if (typeof targetProject === 'function') return targetProject(state, target);
  if (!qsCodeFolders(state) || state.folder) return state;
  const path = target?.folder || qsHomeFolder(state), f = qsCodeFolders(state).find(x => x.path === path) || qsCodeFolders(state)[0];
  return { ...state, trunk:f.trunk, here:f.here || '', git:f.git, branches:f.branches || {}, folder:f.path, folderName:f.name };
}
// Git controls appear only when this folder (or, in a multi-folder project, any folder) has Git.
function qsProjectHasGit(state) {
  if (!state) return false;
  if (state.folder) return state.git === true;
  const many = qsCodeFolders(state);
  return many ? many.some(f => f.git === true) : state.git === true;
}
// The non-default pill beside '...': hidden on default In your folder on the trunk.
function qsBranchPillInfo(state, target) {
  if (!state || !target) return null;
  const fp = qsFolderProject(state, target);
  if (!fp || fp.git !== true) return null;
  const many = qsCodeFolders(state);
  const nonDefaultFolder = Boolean(many && fp.folder && fp.folder !== qsHomeFolder(state));
  const prefix = nonDefaultFolder && fp.folderName ? `${fp.folderName} · ` : '';
  if (target.off) return { icon:'note', label:'Off main', cls:'is-off' };
  if (target.new) {
    const label = target.new === fp.trunk ? 'New worktree' : `New from ${target.new}`;
    return { icon:'worktree', label:prefix + label, cls:'is-override' };
  }
  if (target.branch) return { icon:'branch', label:prefix + target.branch, cls:'is-override' };
  const branch = typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk || '');
  if (branch && branch !== fp.trunk) return { icon:'branch', label:prefix + branch, cls:nonDefaultFolder ? 'is-override' : '' };
  if (nonDefaultFolder) return { icon:'branch', label:`${fp.folderName || ''} · ${branch}`.replace(/^ · /, ''), cls:'is-override' };
  return null;
}

function qsGitMenuHTML() {
  const proj = qsSelectedProject();
  if (!proj) return '';
  const state = qsProjectState();
  if (!state) {
    // One try per project: a project whose state never arrives must not be fetched on every keystroke.
    if (proj.code && QS.loadingProject !== proj.id && QS.triedProject !== proj.id) {
      QS.loadingProject = proj.id;
      QS.triedProject = proj.id;
      loadState(proj.id).then(() => {
        if (QS.loadingProject === proj.id) QS.loadingProject = '';
        if ((S.quickStart || S.route?.view === 'newline') && QS.projectId === proj.id && S.data[proj.id]) refreshQuickStart();
      }).catch(() => { if (QS.loadingProject === proj.id) QS.loadingProject = ''; });
    }
    return '';
  }
  if (!qsProjectHasGit(state)) return '';
  const t = qsBranchTargetFor(state);
  const pill = qsBranchPillInfo(state, t);
  return `<span class="qs-ctx-sep" aria-hidden="true"></span><span class="qs-git-slot"><button type="button" class="qs-more-btn" data-act="qs-more" aria-haspopup="dialog" aria-expanded="${Boolean(QSMore.el)}" aria-label="Additional settings" title="Additional settings">${ic('more', 16)}</button>${pill ? `<button type="button" class="qs-branch-pill ${pill.cls}" data-act="qs-pill" aria-haspopup="dialog" aria-expanded="${Boolean(QSMore.el)}" aria-label="Additional settings: ${esc(pill.label)}" title="Additional settings">${ic(pill.icon, 13)}<span>${esc(pill.label)}</span></button>` : ''}</span>`;
}

function qsOrchToggleHTML() {
  const proj = qsSelectedProject(), blocked = !proj, on = Boolean(proj && QS.orchOn);
  const title = blocked ? 'Orchestrator requires a project — click to pick one' : on ? 'Orchestrator ON (remembered)' : 'Start as Orchestrator (remembered)';
  return `<button type="button" class="qs-orch-toggle${blocked ? ' is-blocked' : ''}" role="checkbox" aria-checked="${on}" data-act="qs-toggle-orch" title="${esc(title)}"><span class="qs-orch-check" aria-hidden="true">${on ? ic('check', 11) : ''}</span>${ic('orchestrate', 14)}<span>Orchestrator</span></button>`;
}
const qsPlaceholder = () => qsIsOrch() ? 'What should get done or discussed? Type / for quick starts.' : 'Start a new line. Type / for quick starts.';

function qsIsNoteMode(c) {
  return Boolean(c?.flags?.prefer === 'note' || S.noteOnly);
}

function qsSendButtonHTML(c) {
  if (c.sending || QS.sending) {
    return `<button type="submit" class="send-btn has-word qs-send-btn" disabled aria-busy="true"><i class="spin"></i><span>Sending…</span></button>`;
  }
  const asNote = qsIsNoteMode(c);
  const label = asNote ? 'Save as note' : 'Send to AI';
  const title = asNote
    ? 'Save as note: your words on the line, read by no agent (Enter)'
    : 'Send to an agent, on a new line (Enter)';
  const cls = asNote ? 'is-note' : '';
  return `<span class="send-split qs-send-split"><button type="submit" class="send-btn has-word ${cls}" aria-label="${esc(title)}" title="${esc(title)}"><span>${esc(label)}</span><kbd class="cmp-key"><b>↵</b></kbd>${ic(asNote ? 'note' : 'send', 17)}</button><button type="button" class="send-pick ${cls}" data-act="qs-send-mode" aria-haspopup="menu" aria-label="Send to AI, or save as a note" title="Send to AI, or save as a note">${ic('down', 14)}</button></span>`;
}

const qsOrchPresets = () => (typeof orchPresets === 'function' ? orchPresets() : []);
const qsOrchChosen = () => (typeof orchChosen === 'function' ? orchChosen() : null);

function qsOrchAgentHTML() {
  const presets = qsOrchPresets();
  if (!presets.length) {
    return `<button type="button" class="orch-setup-link" data-act="open-agents">${ic('gear', 13)}<span>Set up an agent…</span></button>`;
  }
  const chosen = qsOrchChosen();
  if (!chosen) return '';
  const label = typeof orchAgentLabel === 'function' ? orchAgentLabel(chosen) : (chosen.name || chosen.id);
  const inner = typeof orchAgentInnerHTML === 'function'
    ? orchAgentInnerHTML(chosen, label)
    : `${ic('spark', 13)}<span class="orch-agent-name">${esc(label)}</span>${ic('down', 14)}`;
  return `<button type="button" id="orchAgent" class="orch-picker" data-act="orch-agent" data-orch-preset="${esc(chosen.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Agent that orchestrates: ${esc(label)}" title="${esc(label)}">${inner}</button>`;
}

function qsOrchSplitHTML(c) {
  if (c?.sending || QS.sending) {
    const busyLabel = QS.orchMode === 'later' ? 'Adding…' : 'Starting…';
    return `<button type="button" class="send-btn has-word qs-send-btn" disabled aria-busy="true"><i class="spin"></i><span>${busyLabel}</span></button>`;
  }
  const later = QS.orchMode === 'later', disabled = qsOrchPresets().length ? '' : ' disabled';
  const label = later ? 'Add for later' : 'Start';
  const title = later ? 'Add for later' : 'Start (Enter)';
  return `<span class="send-split qs-send-split"><button type="button" class="send-btn has-word qs-orch-go" data-act="qs-orch-submit" aria-label="${esc(title)}" title="${esc(title)}"${disabled}><span>${esc(label)}</span><kbd class="cmp-key"><b>↵</b></kbd></button><button type="button" class="send-pick qs-orch-pick" data-act="qs-send-mode" aria-haspopup="menu" aria-expanded="false" aria-label="Start or add for later" title="Start or add for later"${disabled}>${ic('down', 14)}</button></span>`;
}

const qsOrchGearHTML = () => qsIsOrch() && typeof orchGearHTML === 'function' ? orchGearHTML() : '';
const qsOrchGearSlotHTML = () => `<span class="orch-gear-slot" id="orchGearSlot">${qsOrchGearHTML()}</span>`;
const qsEndHTML = c => qsIsOrch() ? `${qsOrchAgentHTML()}${qsOrchSplitHTML(c)}` : qsSendButtonHTML(c);

function quickStartHTML() {
  qsEnsureDefaultProject();
  const key = QS_KEY, c = comp(key);
  c.project = QS.projectId || quickLines()?.id || '';
  const placeholder = qsPlaceholder();
  const showCanvas = typeof can !== 'function' || can('canvas');
  return `<div class="page qs-page" id="qsRoot">
    <div class="qs-stage">
      <header class="qs-hero">
        <div class="qs-mark" aria-hidden="true">${brandMark()}</div>
        <h1 class="qs-title">What should we work on?</h1>
        <p class="qs-subtitle" id="qsSubtitle">${qsSubtitleHTML()}</p>
      </header>
      <div class="qs-dock">
        <div class="qs-context-bar" role="toolbar" aria-label="Line destination">
          <span class="qs-ctx-local" title="Runs locally on this computer">${ic('computer', 14)}<span>This computer</span></span>
          <span class="qs-ctx-sep" aria-hidden="true"></span>
          <span class="qs-project-slot" id="qsProjectSlot">${qsProjectPickerHTML()}</span>
          <span class="qs-branch-slot" id="qsBranchSlot">${qsGitMenuHTML()}</span>
          <span class="qs-orch-slot" id="qsOrchSlot">${qsOrchToggleHTML()}</span>
        </div>
        <form class="composer qs-composer" data-comp="${key}" data-on="quick-start" data-preview="1" autocomplete="off">
          <div class="cmp-make" id="make-${key}" hidden></div>
          <div class="cmp-files" id="files-${key}" hidden></div>
          <textarea class="cmp-input qs-input" id="cmp-${key}" rows="2" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}">${esc(c.text)}</textarea>
          <div class="cmp-gives" id="gives-${key}" hidden></div>
          <div class="cmp-bar qs-cmp-bar">
            ${qsOrchGearSlotHTML()}
            <button type="button" class="icon-btn cmp-plus" data-act="qs-plus" aria-haspopup="menu" aria-label="Add" title="Add">${ic('plus', 19)}</button>
            <span class="qs-browser-slot" id="qsBrowserSlot">${typeof quickLineBrowserHeadHTML === 'function' ? quickLineBrowserHeadHTML() : ''}</span>
            ${showCanvas ? `<button type="button" class="cmp-canvas-btn" data-act="qs-draw" title="Add a new drawing canvas">${ic('scribble', 14)}<span>Canvas</span></button>` : ''}
            <div class="cmp-chips" id="chips-${key}" role="group" aria-label="What to make"></div>
            <div class="qs-end" id="qsSendSlot">${qsEndHTML(c)}</div>
          </div>
          <div class="slash-menu" id="slash-${key}" hidden role="listbox" aria-label="Quick starts"></div>
        </form>
        <div class="orch-set-anchor"><div class="orch-set-panel" id="orchSetPanel" role="dialog" aria-label="Orchestrator settings" hidden></div></div>
        <p class="qs-foot-hint" id="qsFootHint">${qsFootHintHTML()}</p>
      </div>
    </div>
    <section class="lp-browser" id="lpBrowser" hidden aria-label="Embedded browser"></section>
  </div>`;
}

function qsFootHintHTML() {
  const proj = qsSelectedProject();
  if (qsIsOrch()) {
    if (!qsOrchPresets().length) return 'Turn on “Show in agent pickers” in Settings → Agents to start an Orchestrator.';
    const name = esc(proj.name);
    const how = '<button type="button" class="qs-how-link" data-act="orch-how-models" aria-haspopup="dialog">How it works</button>';
    if (QS.orchMode === 'later') return `Adds an Orchestrator job for later in <strong>${name}</strong> · PenEcho chooses whether to run directly or send parts to sub-lines · ${how}`;
    return `Orchestrator in <strong>${name}</strong> · PenEcho chooses whether to handle this directly or send parts to sub-lines · ${how}`;
  }
  if (proj) {
    return qsIsNoteMode(comp(QS_KEY))
      ? `Saves a note on a new Line in <strong>${esc(proj.name)}</strong> · Press Enter to save`
      : `Starts a new Line in <strong>${esc(proj.name)}</strong> · Press Enter to start`;
  }
  const loc = qsStoragePathLabel();
  return loc ? `Stored in <code>${esc(loc)}</code> · Press Enter to start` : 'Stored locally in Quick Lines · Press Enter to start';
}

function refreshQuickStart() {
  const root = $('#qsRoot');
  if (!root) { if (QSMore.el) qsCloseMore(); return; }
  const set = (sel, html) => {
    const el = $(sel, root);
    if (el && el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
  };
  const proj = qsSelectedProject();
  if (qsIsOrch() && typeof loadOrchSettings === 'function' && !(typeof orchSettings === 'function' && orchSettings(proj))) {
    loadOrchSettings(proj);
  } else if (!qsIsOrch() && typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) {
    orchCloseSettings();
  }
  set('#qsSubtitle', qsSubtitleHTML());
  set('#qsProjectSlot', qsProjectPickerHTML());
  set('#qsBranchSlot', qsGitMenuHTML());
  set('#qsOrchSlot', qsOrchToggleHTML());
  set('#orchGearSlot', qsOrchGearHTML());
  set('#qsSendSlot', qsEndHTML(comp(QS_KEY)));
  const input = $('.qs-input', root);
  const placeholder = qsPlaceholder();
  if (input && input.placeholder !== placeholder) {
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
  }
  if (typeof quickLineBrowserHeadHTML === 'function') set('#qsBrowserSlot', quickLineBrowserHeadHTML());
  set('#qsFootHint', qsFootHintHTML());
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(root);
}

function mountQuickStart() {
  const root = $('#qsRoot');
  if (!root) return;
  wireComposers(root);
  refreshQuickStart();
  if (typeof mountPageBrowser === 'function') mountPageBrowser();
  const ta = $('.qs-input', root);
  if (ta && !EMBED) ta.focus();
}

function renderQuickStart(view) {
  if (!S.quickStart || HOSTED) return false;
  qsEnsureDefaultProject();
  document.body.classList.remove('is-full', 'on-line');
  unmountLine(); SHEET?.destroy(); SHEET = null;
  if (typeof unmountPageBrowser === 'function') unmountPageBrowser();
  refreshChrome();
  document.title = 'New line · PenEcho Lines';
  if (view.querySelector('.qs-page')) {
    refreshQuickStart();
    return true;
  }
  // Mounting counts as opening #start: the remembered toggle comes back, and the job mode starts fresh.
  QS.orchOn = qsReadOrchSaved();
  QS.orchMode = 'start';
  qsCloseMore();
  view.innerHTML = quickStartHTML();
  view.scrollTop = 0;
  mountQuickStart();
  return true;
}

// ---------- Navigation & Sidebar integration ----------
async function openQuickStart({ projectId, noProject = false, branchTarget = null } = {}) {
  if (HOSTED) return;
  const chosenId = noProject ? '' : (projectId || qsDefaultProjectId());
  const dest = chosenId ? `start/${encodeURIComponent(chosenId)}` : 'start';
  if (typeof EMBED !== 'undefined' && EMBED?.rail) {
    embedTell({ leave:`/projects.html#${dest}` });
    return;
  }
  if (typeof window !== 'undefined' && window.PenEchoCanvasShell?.active) {
    const closed = await window.PenEchoCanvasShell.close();
    if (!closed) return;
  }
  closeSwitcher();
  if (typeof settingsUp === 'function' && settingsUp()) closeSettings();
  QS.projectId = chosenId;
  QS.explicitNone = Boolean(noProject) || !chosenId;
  // Every visit starts from In your folder, except a branch chosen on the home map.
  QS.branchTarget = branchTarget || null;
  QS.pendingBranch = branchTarget ? { projectId:chosenId, target:branchTarget } : null;
  QS.pendingNone = Boolean(noProject);
  QS.triedProject = '';
  QS.orchOn = qsReadOrchSaved();
  QS.orchMode = 'start';
  qsCloseMore();
  const want = `#${dest}`;
  if (S.quickStart && location.hash === want) {
    QS.pendingBranch = null;
    QS.pendingNone = false;
    try { history.replaceState(QS.explicitNone ? { qsNoProject:true } : null, '', want); } catch {}
    refreshQuickStart();
    $('#qsRoot .qs-input')?.focus();
    return;
  }
  location.hash = dest;
}

ACT['open-quick-start'] = () => { void openQuickStart(); };
ACT['quick-new-line'] = () => { void openQuickStart({ projectId:'', noProject:true }); };

function railQuickNewHTML() {
  if (HOSTED) return '';
  if (S.cur && qsEligibleProjects().some(p => p.id === S.cur)) QS.lastActiveProjectId = S.cur;
  const on = (Boolean(S.quickStart) || S.route?.view === 'newline') && (typeof underPage !== 'function' || underPage());
  return `<div class="rail-item rail-quick-new"><button type="button" class="rail-row ${on ? 'on' : ''}" data-act="open-quick-start" ${on ? 'aria-current="page"' : ''} aria-label="New line"><span class="pglyph rail-mark" style="--s:22px">${ic('quickNew', 17)}</span><span class="rail-name">New line</span></button></div>`;
}

function railQuickLinesHTML(picks) {
  if (HOSTED) return '';
  const q = quickLines();
  if (!q) return '';
  const pick = picks?.get ? picks.get(q.id) : picks || railPick(q);
  const open = railIsOpen(q);
  const lit = typeof railLit === 'function' ? railLit(q) : (q.id === S.cur && !S.newPage && !S.quickStart);
  const home = lit && !S.railTo && S.route?.view !== 'line' && S.route?.view !== 'newline';
  const linesHTML = open ? railLines(q, pick) : '';
  return `<div class="rail-quick-group" data-project="${esc(q.id)}">
    <div class="rail-item has-fold${open ? ' is-open' : ''}${home ? ' is-home' : ''}">
      <button type="button" class="rail-row ${lit ? 'on' : ''}" data-act="switch-project" data-p="${esc(q.id)}" aria-label="Quick Lines" ${(S.railTo || S.cur) === q.id && !S.quickStart ? 'aria-current="page"' : ''} title="Quick Lines — standalone Lines without a project">
        <span class="pglyph quick-lines" style="--s:22px">${ic('spark', 13)}</span>
        <span class="rail-name">Quick Lines</span>
      </button>
      ${railFold(q)}
      <button type="button" class="rail-add" data-act="quick-new-line" aria-label="Start a new Quick Line" title="New Quick Line">${ic('plus', 14)}</button>
    </div>
    ${linesHTML}
  </div>`;
}

// Mirrors cloudRail(draft): attaches Quick Lines above the sticky Projects header and merges any pinned standalone Lines into Pinned.
function quickLinesRail(draft) {
  if (HOSTED || !draft) return;
  const q = quickLines();
  if (!q) return;
  const pick = railPick(q);
  const head = draft.querySelector('.rail-sec-projects');
  const html = railQuickLinesHTML(pick);
  if (html && head) head.insertAdjacentHTML('beforebegin', html);
  if (pick.pinned?.length && typeof railRow === 'function') {
    const pinnedHTML = pick.pinned.map(f => railRow(q, f, 'pinned', pick.here)).join('');
    const pinsBox = draft.querySelector('.rail-pins');
    if (pinsBox) pinsBox.insertAdjacentHTML('afterbegin', pinnedHTML);
    else draft.insertAdjacentHTML('afterbegin', `<div class="rail-sec">Pinned</div><div class="rail-pins" aria-label="Pinned lines">${pinnedHTML}</div>`);
  }
}

// ---------- Menus & Canvas on #start ----------
ACT['qs-plus'] = el => {
  const form = el.closest('.composer');
  const extra = typeof makePlusItems === 'function' ? makePlusItems(form) : [];
  openMenu(el, [
    { label:'Add images or files', icon:'clip', fn:() => ACT['cmp-attach'](el) },
    ...(typeof can !== 'function' || can('canvas') ? [{ label:'Add new canvas', icon:'canvas', fn:() => setTimeout(() => ACT['qs-draw'](el, { attach:true }), 0) }] : []),
    ...extra,
  ]);
};

async function qsResolveTargetState() {
  const chosenProj = qsSelectedProject();
  let targetId = '';
  if (chosenProj) {
    targetId = chosenProj.id;
  } else {
    const q = await ensureQuickLines();
    targetId = q?.id || 'quick-lines';
  }
  let targetState = S.data[targetId] || null;
  if (!targetState) {
    await loadState(targetId, { force:true }).catch(() => {});
    targetState = S.data[targetId] || null;
  }
  if (!targetState) {
    const summary = chosenProj || quickLines() || { id:targetId, name:'Quick Lines' };
    targetState = { ...summary, id:targetId, files:summary.files || [], pictures:summary.pictures || [] };
  }
  return targetState;
}

async function qsOpenFileDrawing(form, file, from, beforeOpen = null) {
  if (!form || !file || typeof openDrawing !== 'function') return;
  const key = form.dataset.comp || QS_KEY, c = comp(key);
  let targetState = null;
  if (file.projectId && file.path) {
    targetState = S.data[file.projectId] || null;
    if (!targetState) {
      await loadState(file.projectId, { force:true }).catch(() => {});
      targetState = S.data[file.projectId] || null;
    }
  }
  if (!targetState) targetState = await qsResolveTargetState();
  c.project = targetState.id;
  return openDrawing(targetState, form, { file, from, beforeOpen });
}

ACT['qs-draw'] = async (el, { attach = false } = {}) => {
  const form = el?.closest?.('.composer') || $('#qsRoot .qs-composer');
  if (!form || typeof openDrawing !== 'function') return;
  const key = form.dataset.comp || QS_KEY, c = comp(key);
  try {
    const targetState = await qsResolveTargetState();
    const hasDraft = Boolean(c.text.trim() || c.files.length);
    // With Orchestrator on, the drawing belongs to the job it is about; it never opens a standalone Canvas Line.
    const asLine = !attach && !hasDraft && !qsIsOrch();
    const place = asLine && qsSelectedProject() && typeof targetBody === 'function'
      ? targetBody(targetState, qsBranchTargetFor(targetState))
      : null;
    c.project = targetState.id;
    await openDrawing(targetState, form, { from:el, asLine, place });
  } catch (error) {
    toast(error.message);
  }
};

ACT['qs-clear-project'] = () => {
  QS.projectId = '';
  QS.explicitNone = true;
  QS.branchTarget = null;
  QS.pendingBranch = null;
  QS.pendingNone = false;
  QS.orchMode = 'start';
  QS.triedProject = '';
  qsCloseMore();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  comp(QS_KEY).project = quickLines()?.id || '';
  if (S.quickStart) {
    S.hashWrite = '#start';
    history.replaceState({ qsNoProject:true }, '', '#start');
  }
  refreshQuickStart();
  $('#qsRoot .qs-input')?.focus();
};

ACT['qs-pick-project'] = (el, { enableOrchOnPick = false } = {}) => {
  if ($('#menu.qs-project-menu')) { closeMenu(); return; }
  const list = qsEligibleProjects(), currentId = QS.projectId;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const pick = id => {
    QS.projectId = id || '';
    QS.explicitNone = !QS.projectId;
    QS.branchTarget = null;
    QS.pendingBranch = null;
    QS.pendingNone = false;
    QS.orchMode = 'start';
    QS.triedProject = '';
    // A normal pick restores the remembered toggle. A pick made from the muted toggle turns it on for good.
    if (QS.projectId) QS.orchOn = enableOrchOnPick ? true : qsReadOrchSaved();
    if (enableOrchOnPick && QS.projectId) qsWriteOrchSaved(true);
    if (typeof orchCloseSettings === 'function') orchCloseSettings();
    comp(QS_KEY).project = QS.projectId || quickLines()?.id || '';
    if (S.quickStart) {
      const nextHash = quickStartHashFor();
      S.hashWrite = nextHash;
      history.replaceState(QS.explicitNone ? { qsNoProject:true } : null, '', nextHash);
    }
    closeMenu();
    qsCloseMore();
    refreshQuickStart();
    $('#qsRoot .qs-input')?.focus();
  };
  const renderRows = q => {
    const filtered = list.filter(p => !q || p.name.toLowerCase().includes(q) || String(p.code || p.docsPath || '').toLowerCase().includes(q));
    if (!filtered.length) return `<p class="qs-menu-empty">${esc(tr(list.length ? 'No matching project' : 'No projects yet'))}</p>`;
    return filtered.map(p => {
      const on = p.id === currentId;
      const sub = p.code || p.docsPath ? (typeof shortPath === 'function' ? shortPath(p.code || p.docsPath) : (p.code || p.docsPath)) : '';
      return `<button type="button" role="menuitemradio" aria-checked="${on}" class="${on ? 'on' : ''}${sub ? ' has-note' : ''}" data-pick-proj="${esc(p.id)}">${glyph(p, 18)}<span>${esc(p.name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${on ? ic('check', 15) : ''}</button>`;
    }).join('');
  };
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu qs-project-menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
  const noneOn = !currentId;
  m.innerHTML = `${list.length > 5 ? `<input class="branch-find qs-proj-find" type="text" aria-label="${esc(tr('Find a project'))}" placeholder="${esc(tr('Find a project'))}" autocomplete="off">` : ''}
    <div class="menu-head">${esc(tr('Where to start'))}</div>
    <button type="button" role="menuitemradio" aria-checked="${noneOn}" class="${noneOn ? 'on' : ''} has-note" data-pick-proj="">${ic('spark', 15)}<span>${esc(tr('No project'))}<small>${esc(tr('Quick Lines · Stored locally without a project'))}</small></span>${noneOn ? ic('check', 15) : ''}</button>
    <hr>
    <div class="qs-proj-list">${renderRows('')}</div>
    <hr>
    <button type="button" role="menuitem" data-new-proj="1">${ic('plus', 15)}<span>${esc(tr('New project…'))}</span></button>`;
  document.body.append(m);
  placeMenu(m, el, 'left');
  menuAnchor = el; menuAlign = 'left'; menuResolveAnchor = null;
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.newProj) { closeMenu(); ACT['new-project'](); return; }
    if ('pickProj' in b.dataset) pick(b.dataset.pickProj);
  });
  const find = $('.qs-proj-find', m);
  find?.addEventListener('input', () => {
    $('.qs-proj-list', m).innerHTML = renderRows(find.value.trim().toLowerCase());
    placeMenu(m, el, 'left');
  });
  m.addEventListener('keydown', e => {
    const buttons = $$('button', m), i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 && find ? find : buttons[(i - 1 + buttons.length) % buttons.length])?.focus(); }
    if (e.key === 'Enter' && e.target === find) { e.preventDefault(); ($('.qs-proj-list button', m) || buttons[0])?.click(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); el.focus(); }
  });
  (find || $('button', m))?.focus();
  setTimeout(() => document.addEventListener('pointerdown', menuOutside), 0);
};

// ---------- Pic 3: '...' Additional settings, side-by-side Branch / Code folder flyouts ----------
function qsPageRect(el) {
  if (typeof pageRect === 'function') return pageRect(el);
  const r = el?.getBoundingClientRect?.();
  return r ? { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height } : null;
}
function qsPageViewport() {
  if (typeof pageViewport === 'function') return pageViewport();
  return { width:typeof innerWidth === 'number' ? innerWidth : 1280, height:typeof innerHeight === 'number' ? innerHeight : 800 };
}
const qsClamp = (v, a, b) => Math.min(b, Math.max(a, v));
const qsTranslate = el => { if (el && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el); };

function qsCloseFlyout() {
  QSMore.fly?.remove();
  QSMore.fly = null;
  QSMore.kind = '';
}
function qsCloseMore() {
  qsCloseFlyout();
  QSMore.el?.remove();
  QSMore.el = null;
  QSMore.anchor?.setAttribute('aria-expanded', 'false');
  $('#qsRoot [data-act="qs-more"]')?.setAttribute('aria-expanded', 'false');
  $('#qsRoot [data-act="qs-pill"]')?.setAttribute('aria-expanded', 'false');
  QSMore.anchor = null;
  ++QSMore.generation;
}
function qsPlaceMorePop(pop, anchor) {
  const r = qsPageRect(anchor); if (!r) return;
  const vp = qsPageViewport(), pw = pop.offsetWidth || 248, ph = pop.offsetHeight || 170;
  const left = qsClamp(r.left - 80, 8, Math.max(8, vp.width - pw - 8));
  let top = r.top - ph - 8;
  if (top < 56) top = r.bottom + 8;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(Math.max(8, Math.min(top, vp.height - ph - 8)))}px`;
}
function qsPlaceFlyout(fly, pop) {
  const pr = qsPageRect(pop); if (!pr) return;
  const vp = qsPageViewport(), fw = fly.offsetWidth || 288, fh = fly.offsetHeight || 300;
  let left = pr.right + 8;
  if (left + fw > vp.width - 8) left = Math.max(8, pr.left - fw - 8);
  let top = pr.bottom - fh;
  if (top < 8) top = Math.min(pr.top, Math.max(8, vp.height - fh - 10));
  fly.style.left = `${Math.round(left)}px`;
  fly.style.top = `${Math.round(top)}px`;
}

function qsMoreRowsHTML(state) {
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target), many = qsCodeFolders(state);
  const git = fp?.git === true;
  const here = git ? (typeof folderBranch === 'function' ? folderBranch(fp) : (fp?.here || fp?.trunk || '')) : '';
  const selectedBranch = target?.off || !git ? '' : (target?.new || target?.branch || '');
  const branchVal = target?.off || !git ? 'Off main' : (selectedBranch || here);
  const worktreeOn = Boolean(target?.new);
  return `<div class="qs-pop-head">Additional settings</div>
    ${many ? `<button type="button" class="qs-pop-row${QSMore.kind === 'folder' ? ' is-open' : ''}" data-pop="folder" aria-haspopup="menu">${ic('code', 15)}<span>Code folder</span><span class="qs-pop-val"><span>${esc(fp?.folderName || '')}</span>${ic('right', 13)}</span></button><hr class="qs-pop-sep">` : ''}
    ${git ? `<button type="button" class="qs-pop-row" data-pop="worktree">${ic('worktree', 15)}<span>New worktree</span><span class="qs-switch" role="switch" aria-checked="${worktreeOn}" aria-label="New worktree"></span></button>` : ''}
    <button type="button" class="qs-pop-row${QSMore.kind === 'branch' ? ' is-open' : ''}" data-pop="branch" aria-haspopup="menu">${ic(target?.off || !git ? 'note' : 'branch', 15)}<span>Branch</span><span class="qs-pop-val"><span>${esc(branchVal)}</span>${ic('right', 13)}</span></button>`;
}

function qsMorePaint() {
  if (!QSMore.el) return;
  const state = qsProjectState();
  if (!state || !qsProjectHasGit(state)) { qsCloseMore(); return; }
  // A refresh redraws the '...' button; the popover follows the live one.
  if (!QSMore.anchor?.isConnected) QSMore.anchor = $('#qsRoot [data-act="qs-more"]');
  QSMore.el.innerHTML = qsMoreRowsHTML(state);
  qsTranslate(QSMore.el);
  if (QSMore.anchor) { QSMore.anchor.setAttribute('aria-expanded', 'true'); qsPlaceMorePop(QSMore.el, QSMore.anchor); }
}

function qsSetBranchTarget(target) {
  QS.branchTarget = target;
  refreshQuickStart();
  $('#qsRoot .qs-input')?.focus();
}

function qsToggleWorktree() {
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (!fp || fp.git !== true) return;
  const folder = qsCodeFolders(state) && fp.folder ? { folder:fp.folder } : {};
  if (!target?.new) {
    const base = target?.branch || (typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk));
    QS.branchTarget = { new:base, ...folder };
  } else {
    const base = target.new;
    const here = typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk);
    QS.branchTarget = base === here ? { main:true, ...folder } : { branch:base, ...folder };
  }
  refreshQuickStart();
  qsMorePaint();
}

function qsPickBranch(name, { off = false } = {}) {
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (off) {
    QS.branchTarget = { off:true };
  } else {
    const folder = qsCodeFolders(state) && fp?.folder ? { folder:fp.folder } : {};
    const here = typeof folderBranch === 'function' ? folderBranch(fp) : (fp?.here || fp?.trunk || '');
    const base = name === '__here__' ? here : name;
    QS.branchTarget = target?.new ? { new:base, ...folder } : name === '__here__' ? { main:true, ...folder } : { branch:name, ...folder };
  }
  qsCloseMore();
  refreshQuickStart();
  $('#qsRoot .qs-input')?.focus();
}

function qsPickFolder(path) {
  const state = qsProjectState(), prev = state ? qsBranchTargetFor(state) : null;
  const nextFp = state ? qsFolderProject(state, { folder:path }) : null;
  const nextHere = nextFp && nextFp.git === true ? (typeof folderBranch === 'function' ? folderBranch(nextFp) : (nextFp.here || nextFp.trunk || '')) : '';
  QS.branchTarget = prev?.new && nextHere ? { new:nextHere, folder:path } : { main:true, folder:path };
  qsCloseFlyout();
  refreshQuickStart();
  qsMorePaint();
  if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true');
}

function qsBranchFlyoutOpen(pop) {
  qsCloseFlyout();
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (!fp) return;
  const git = fp.git === true;
  const many = qsCodeFolders(state);
  const here = git ? (typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk)) : '';
  const at = many && fp.folder ? `?folder=${encodeURIComponent(fp.folder)}` : '';
  QSMore.kind = 'branch';
  const fly = document.createElement('div');
  fly.className = 'qs-flyout';
  fly.setAttribute('role', 'menu');
  fly.setAttribute('aria-label', 'Branches');
  const search = many && fp.folderName ? `Search ${fp.folderName}…` : 'Find a branch';
  const offOn = Boolean(target?.off || !git);
  fly.innerHTML = `<div class="qs-fly-search">${ic('search', 14)}<input type="text" aria-label="${esc(search)}" placeholder="${esc(search)}" autocomplete="off"></div><div class="qs-fly-sec">Branches</div><div class="qs-fly-list"><p class="qs-fly-empty">${git ? 'Loading branches…' : 'No Git in this folder'}</p></div><hr class="qs-pop-sep"><button type="button" class="qs-fly-item${offOn ? ' on' : ''}" data-pick-off="1">${ic('note', 15)}<span class="qs-fly-text"><span class="qs-fly-name">Off main</span><span class="qs-fly-sub">No Git · notes, plans, drawings</span></span><span class="qs-fly-right">${offOn ? ic('check', 14) : ''}</span></button>`;
  document.body.append(fly);
  QSMore.fly = fly;
  qsTranslate(fly);
  qsPlaceFlyout(fly, pop);

  const listedPromise = git && typeof api === 'function'
    ? Promise.race([api(`${pathFor(fp.id)}/branches${at}`).then(r => r.branches || []).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1200))])
    : Promise.resolve([]);
  const generation = QSMore.generation;
  listedPromise.then(listed => {
    if (QSMore.fly !== fly || !fly.isConnected || generation !== QSMore.generation) return;
    const trunkRow = git && here !== fp.trunk ? [fp.trunk] : [];
    const onMap = git ? [...new Set([...trunkRow, ...(fp.lines || []).filter(l => l.branch && l.branch !== fp.trunk && l.branch !== here && !fp.branches?.[l.branch]?.merged).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(l => l.branch)])] : [];
    const others = listed.filter(b => !onMap.includes(b.name) && b.name !== here);
    const row = (name, meta, sub = '', on = false) => `<button type="button" class="qs-fly-item${on ? ' on' : ''}" data-pick-branch="${esc(name)}">${ic('branch', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(name)}</span>${sub ? `<span class="qs-fly-sub">${esc(sub)}</span>` : ''}</span><span class="qs-fly-right">${meta ? `<span>${esc(meta)}</span>` : ''}${on ? ic('check', 14) : ''}</span></button>`;
    const selectedBranch = target?.off || !git ? '' : (target?.new || target?.branch || '');
    const hereOn = !target?.off && (!selectedBranch || selectedBranch === here);
    const rows = q => {
      const hit = name => !q || name.toLowerCase().includes(q);
      let html = '';
      if (git && hit(here)) {
        html += `<button type="button" class="qs-fly-item${hereOn ? ' on' : ''}" data-pick-branch="__here__">${ic('branch', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(here)}</span><span class="qs-fly-sub">In your folder</span></span><span class="qs-fly-right">${hereOn ? ic('check', 14) : ''}</span></button>`;
      }
      html += onMap.filter(name => name !== here && hit(name)).map(name => row(name, name === fp.trunk ? 'trunk' : '', '', !target?.off && selectedBranch === name)).join('');
      html += others.filter(b => hit(b.name)).map(b => row(b.name, typeof ageWords === 'function' ? ageWords(b.at) : '', '', !target?.off && selectedBranch === b.name)).join('');
      return html || `<p class="qs-fly-empty">${git ? 'No branch by that name' : 'No Git in this folder'}</p>`;
    };
    const list = $('.qs-fly-list', fly), input = $('.qs-fly-search input', fly);
    if (list) list.innerHTML = rows('');
    if (input) {
      input.addEventListener('input', () => {
        if (list) list.innerHTML = rows(input.value.trim().toLowerCase());
        qsPlaceFlyout(fly, pop);
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); qsCloseMore(); $('#qsRoot .qs-more-btn')?.focus(); }
        if (e.key === 'Enter') { e.preventDefault(); $('.qs-fly-list .qs-fly-item', fly)?.click(); }
      });
      if (!HOSTED) input.focus();
    }
    qsTranslate(fly);
    qsPlaceFlyout(fly, pop);
  });

  fly.addEventListener('click', e => {
    if (e.target.closest?.('[data-pick-off]')) { qsPickBranch('', { off:true }); return; }
    const b = e.target.closest?.('[data-pick-branch]');
    if (b) qsPickBranch(b.dataset.pickBranch);
  });
}

function qsFolderFlyoutOpen(pop) {
  qsCloseFlyout();
  const state = qsProjectState(); if (!state) return;
  const many = qsCodeFolders(state); if (!many) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  QSMore.kind = 'folder';
  const fly = document.createElement('div');
  fly.className = 'qs-flyout';
  fly.style.width = '252px';
  fly.setAttribute('role', 'menu');
  fly.setAttribute('aria-label', 'Code folder');
  fly.innerHTML = `<div class="qs-fly-sec">Code folder</div>${many.map(f => `<button type="button" class="qs-fly-item${f.path === fp?.folder ? ' on' : ''}" data-pick-folder="${esc(f.path)}">${ic('code', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(f.name)}</span><span class="qs-fly-sub">${esc(f.path)}</span></span><span class="qs-fly-right">${f.path === fp?.folder ? ic('check', 14) : ''}</span></button>`).join('')}`;
  document.body.append(fly);
  QSMore.fly = fly;
  qsTranslate(fly);
  qsPlaceFlyout(fly, pop);
  fly.addEventListener('click', e => {
    const b = e.target.closest?.('[data-pick-folder]');
    if (b) qsPickFolder(b.dataset.pickFolder);
  });
}

function qsMoreOpen(anchor, initial = '') {
  if (QSMore.el && (!initial || QSMore.kind === initial)) { qsCloseMore(); return; }
  const proj = qsSelectedProject(), state = qsProjectState();
  if (!proj || !state || !qsProjectHasGit(state)) return;
  qsCloseMore();
  if (typeof closeMenu === 'function') closeMenu();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  const pop = document.createElement('div');
  pop.className = 'qs-more-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Additional settings');
  pop.innerHTML = qsMoreRowsHTML(state);
  document.body.append(pop);
  QSMore.el = pop; QSMore.anchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  qsTranslate(pop);
  qsPlaceMorePop(pop, anchor);
  pop.addEventListener('click', e => {
    const row = e.target.closest?.('[data-pop]');
    if (!row) return;
    const kind = row.dataset.pop;
    if (kind === 'worktree') { qsToggleWorktree(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); return; }
    if (kind === 'branch') {
      if (QSMore.kind === 'branch') { qsCloseFlyout(); qsMorePaint(); }
      else { qsBranchFlyoutOpen(pop); qsMorePaint(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); }
      return;
    }
    if (kind === 'folder') {
      if (QSMore.kind === 'folder') { qsCloseFlyout(); qsMorePaint(); }
      else { qsFolderFlyoutOpen(pop); qsMorePaint(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); }
    }
  });
  if (initial === 'branch') { qsBranchFlyoutOpen(pop); qsMorePaint(); }
  if (initial === 'folder') { qsFolderFlyoutOpen(pop); qsMorePaint(); }
}

ACT['qs-more'] = el => qsMoreOpen(el, '');
ACT['qs-pill'] = el => {
  const more = $('#qsRoot [data-act="qs-more"]');
  qsMoreOpen(more || el, 'branch');
};

ACT['qs-toggle-orch'] = el => {
  const proj = qsSelectedProject();
  if (!proj) {
    ACT['qs-pick-project'](el, { enableOrchOnPick:true });
    toast('Pick a project to start as Orchestrator');
    return;
  }
  QS.orchOn = !QS.orchOn;
  qsWriteOrchSaved(QS.orchOn);
  if (!QS.orchOn) {
    qsCloseMore();
    if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  }
  refreshQuickStart();
  $('#qsRoot .qs-input')?.focus();
};

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', e => {
    if (!QSMore.el) return;
    if (QSMore.el.contains(e.target) || QSMore.fly?.contains(e.target)) return;
    if (e.target.closest?.('[data-act="qs-more"], [data-act="qs-pill"]')) return;
    qsCloseMore();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || (!QSMore.el && !QSMore.fly)) return;
    e.preventDefault();
    qsCloseMore();
    $('#qsRoot .qs-more-btn')?.focus();
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', qsCloseMore);
    window.addEventListener('penecho:page-scale-change', qsCloseMore);
    window.addEventListener('hashchange', qsCloseMore);
  }
}

ACT['qs-send-mode'] = el => {
  if ($('#menu.qs-mode-menu')) { closeMenu(); return; }
  if (qsIsOrch()) {
    const choose = mode => {
      QS.orchMode = mode;
      refreshQuickStart();
      $('#qsRoot .qs-input')?.focus();
    };
    openMenu(el, [
      { label:'Start', icon:'play', note:'Start immediately & open the new Line', on:QS.orchMode === 'start', key:'↵', fn:() => choose('start') },
      { label:'Add for later', icon:'plus', note:'Save deferred task, stay on #start', on:QS.orchMode === 'later', key:MOD_ENTER, fn:() => choose('later') },
    ], { align:'right', className:'qs-mode-menu' });
    return;
  }
  const c = comp(QS_KEY), asNote = qsIsNoteMode(c);
  const choose = note => {
    if (note) c.flags.prefer = 'note';
    else delete c.flags.prefer;
    refreshQuickStart();
    $('#qsRoot .qs-input')?.focus();
  };
  openMenu(el, [
    { label:'Send to AI', icon:'send', on:!asNote, key:asNote ? MOD_ENTER : '↵', fn:() => choose(false) },
    { label:'Save as note', icon:'note', on:asNote, key:asNote ? '↵' : MOD_ENTER, fn:() => choose(true) },
  ], { align:'right', className:'qs-mode-menu' });
};

async function qsPrepareFilesForTarget(targetId, files) {
  const out = [];
  for (const f of files) {
    if (f.path && f.projectId && f.projectId !== targetId && !f.blob && f.url && typeof fetch === 'function') {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`Could not copy ${f.name || 'attachment'} to the selected project.`);
      const blob = await res.blob();
      out.push({ ...f, path:'', source:'', projectId:'', blob, name:f.source ? 'drawing.png' : (f.name || 'attachment') });
    } else {
      out.push(f);
    }
  }
  return out;
}

const qsRequestId = () => {
  if (typeof orchRequestId === 'function') return orchRequestId();
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  }
  return Array.from({ length:16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
};

function qsResetAfterSubmit() {
  QS.branchTarget = null;
  QS.orchMode = 'start';
  qsCloseMore();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
}

// ---------- Submit: draft/note on a new Line, or a job for the Orchestrator ----------
async function quickStartSubmit(form, { alt = false } = {}) {
  const key = form?.dataset?.comp || QS_KEY, c = comp(key), text = c.text.trim();
  if (c.sending || QS.sending) return;
  const orch = qsIsOrch(), chosenProj = qsSelectedProject();
  const chosen = orch && typeof orchChosen === 'function' ? orchChosen() : null;
  if (orch && !chosen) {
    toast('Turn on “Show in agent pickers” in Settings → Agents to start an Orchestrator.');
    $('#qsRoot .qs-input')?.focus();
    return;
  }
  if (!text && !c.files.length) { $('.cmp-input', form || $('#qsRoot .qs-composer'))?.focus(); return; }

  const asNote = qsIsNoteMode(c);
  // Cmd/Ctrl+Enter flips between Send to AI (draft) and Save as note, matching the Line composer.
  const mode = alt ? (asNote ? 'draft' : 'note') : (asNote ? 'note' : 'draft');
  const saveLater = alt ? QS.orchMode !== 'later' : QS.orchMode === 'later';

  c.sending = true;
  QS.sending = true;
  closeMenu();
  qsCloseMore();
  syncComposer(form);
  refreshQuickStart();

  try {
    let targetId = '';
    if (chosenProj) {
      targetId = chosenProj.id;
    } else {
      const q = await ensureQuickLines();
      targetId = q?.id || 'quick-lines';
    }
    const targetState = chosenProj ? (S.data[targetId] || await loadState(targetId).then(() => S.data[targetId]).catch(() => null)) : null;
    const place = targetState && typeof targetBody === 'function' ? targetBody(targetState, qsBranchTargetFor(targetState)) : {};
    const files = await qsPrepareFilesForTarget(targetId, [...c.files]);
    const make = c.flags.make || null;
    const attachments = files.length ? await uploadFiles({ id:targetId }, files) : [];

    if (orch) {
      const attachBrowser = typeof window !== 'undefined' && typeof window.isQuickLineBrowserAttached === 'function' && window.isQuickLineBrowserAttached();
      const goal = text
        || (make && attachments.length && typeof makeWords === 'function' ? `Create ${makeWords(make)} from the attached material.` : '')
        || (attachments.length && attachments.every(f => String(f.type || '').startsWith('image/')) ? 'See the picture.' : 'See the attached material.');
      const saved = await api(`${pathFor(targetId)}/orchestrator${saveLater ? '/save' : ''}`, {
        method:'POST',
        body:{
          goal,
          preset:chosen.id,
          requestId:qsRequestId(),
          ...(make ? { make } : {}),
          ...(attachments.length ? { attachments:attachments.map(({ path, name, type }) => ({ path, name, type })) } : {}),
          ...place,
          ...(attachBrowser ? { attachBrowser:true, attachBrowserFrom:'quick-lines/__new-line__' } : {}),
        },
      });
      if (saved?.browserAttached) window.onOrchestratorBrowserTransferred?.(targetId, saved.line, 'quick-lines/__new-line__');

      // Clear the composer immediately once the job is persisted.
      const took = { text, files:[...c.files], refers:[], make };
      setTimeout(() => { for (const f of took.files) if (f.url?.startsWith('blob:')) URL.revokeObjectURL(f.url); }, 30000);
      c.text = ''; c.files = []; c.refers = []; c.flags = {}; c.cmd = null; c.panel = null;
      delete c.sending;
      QS.sending = false;
      qsResetAfterSubmit();
      const liveForm = $('#qsRoot .qs-composer');
      if (liveForm) { const ta = $('.qs-input', liveForm); if (ta) ta.value = ''; syncComposer(liveForm); }
      if (typeof rememberBoxes === 'function') rememberBoxes();

      if (saveLater) {
        refreshQuickStart();
        toast(`Task added for later${saved?.browserAttached ? ' with browser' : ''}`, { label:'Open', fn:() => switchProject(targetId, { route:{ view:'line', line:saved.line } }) });
        loadState(targetId, { force:true }).catch(() => {});
        loadProjects().catch(() => {});
        return;
      }
      S.quickStart = false;
      await loadProjects().catch(() => {});
      await switchProject(targetId, { route:{ view:'line', line:saved.line }, fresh:true });
      if (saved?.auto?.agent || saved?.browserAttached) {
        const auto = saved?.auto?.agent ? ` · ${typeof ORCH_KIND === 'object' && ORCH_KIND[saved.auto.kind] ? `${ORCH_KIND[saved.auto.kind]} job → ` : ''}${saved.auto.agent}` : '';
        toast(`Orchestrator started${saved?.browserAttached ? ' with browser' : ''}${auto}`, { label:'Open', fn:() => switchProject(targetId, { route:{ view:'line', line:saved.line } }) });
      }
      return;
    }

    let saved;
    if (mode === 'note') {
      saved = await api(`${pathFor(targetId)}/yours`, {
        method:'POST',
        body:{ kind:'note', text, attachments, topic:'new', ...place },
      });
    } else {
      saved = await api(`${pathFor(targetId)}/unsent`, {
        method:'POST',
        body:{ text:text || 'See the picture.', attachments, topic:'new', ...(make ? { make } : {}), ...place },
      });
    }

    // A browser opened beside the New line page moves with the Line it starts, as the Orchestrator's prepared browser does.
    let browserNote = '';
    if (typeof window !== 'undefined' && typeof window.isQuickLineBrowserAttached === 'function' && window.isQuickLineBrowserAttached()
      && typeof window.moveQuickLineBrowserToLine === 'function' && saved?.slug) {
      try {
        await window.moveQuickLineBrowserToLine(targetId, saved.slug);
      } catch {
        browserNote = 'The Line is saved, but its browser could not move to it.';
      }
    }

    // Clear the composer immediately once the Line is persisted on disk. The pictures stay readable a while: the new Line shows them until the project is read again.
    const took = { text, files:[...c.files], refers:[], make };
    setTimeout(() => { for (const f of took.files) if (f.url?.startsWith('blob:')) URL.revokeObjectURL(f.url); }, 30000);
    c.text = ''; c.files = []; c.refers = []; c.flags = {}; c.cmd = null; c.panel = null;
    delete c.sending;
    QS.sending = false;
    qsResetAfterSubmit();
    if (typeof rememberBoxes === 'function') rememberBoxes();

    // The Line is on this page as soon as it is saved, as the home's box shows it; the project and the list are read again behind the page.
    // A project this page has not read yet is read first.
    let shown = false;
    const there = S.data[targetId];
    if (there && typeof showAtOnce === 'function' && typeof settleSaving === 'function') {
      try {
        settleSaving(showAtOnce(there, { kind:mode === 'note' ? 'note' : 'ask', text, took, here:null, offMain:Boolean(place.offMain), open:false }), saved, QS_KEY);
        shown = true;
      } catch { /* Read below, as when the project was not read yet. */ }
    }
    if (!shown) await loadProjects().catch(() => {});
    S.quickStart = false;
    await switchProject(targetId, { route:{ view:'line', line:saved.slug }, fresh:!shown });
    if (browserNote) toast(browserNote);
  } catch (error) {
    delete c.sending;
    QS.sending = false;
    const live = $$('.composer').find(x => x.dataset.comp === key) || form;
    if (live) syncComposer(live);
    refreshQuickStart();
    toast(error.message);
  }
}

ACT['qs-orch-submit'] = el => quickStartSubmit(el?.closest?.('.composer') || $('#qsRoot .qs-composer'));
