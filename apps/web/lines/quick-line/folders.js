// The code folders and branches a new Line can work in.
// ---------- Code folders & Git targets ----------
const qsCodeFolders = state => (Array.isArray(state?.folders) && state.folders.length > 1 ? state.folders : null);
function qsHomeFolder(state) {
  return (typeof homeFolder === 'function' && homeFolder(state)) || qsCodeFolders(state)?.[0]?.path || '';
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
// Non-default branch/worktree/folder label: hidden on default In your folder on the trunk.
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
    return { icon:'worktree', label:prefix + label, cls:'' };
  }
  if (target.branch) return { icon:'branch', label:prefix + target.branch, cls:'' };
  const branch = typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk || '');
  if (branch && branch !== fp.trunk) return { icon:'branch', label:prefix + branch, cls:'' };
  if (nonDefaultFolder) return { icon:'branch', label:`${fp.folderName || ''} · ${branch}`.replace(/^ · /, ''), cls:'' };
  return null;
}

function qsGitMenuHTML() {
  const proj = qsSelectedProject();
  if (!proj) return '';
  const state = qsProjectState();
  if (!state || state.provisional) {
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
  const info = qsBranchPillInfo(state, t);
  const expanded = Boolean(QSMore.el);
  if (info) {
    const cls = ['qs-meta-btn', 'qs-branch-btn', info.cls].filter(Boolean).join(' ');
    return `<span class="qs-git-slot"><button type="button" class="${cls}" data-act="qs-more" aria-haspopup="dialog" aria-expanded="${expanded}" aria-label="Additional settings: ${esc(info.label)}" title="Additional settings">${ic(info.icon, 13.5)}<span class="qs-branch-name">${esc(info.label)}</span>${ic('down', 12)}</button></span>`;
  }
  return `<span class="qs-git-slot is-icon"><button type="button" class="qs-more-btn" data-act="qs-more" aria-haspopup="dialog" aria-expanded="${expanded}" aria-label="Additional settings" title="Additional settings">${ic('branch', 15)}</button></span>`;
}

const qsIsMac = () => (typeof MAC_KEYS !== 'undefined'
  ? Boolean(MAC_KEYS)
  : (typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')));
const qsModEnterLabel = () => (qsIsMac() ? '⌘+Enter' : 'Ctrl+Enter');
const qsHasDraft = c => Boolean(c && (String(c.text || '').trim() || (Array.isArray(c.files) && c.files.length)));

function qsModeControlHTML() {
  const proj = qsSelectedProject(), blocked = !proj, on = Boolean(proj && QS.orchOn);
  const orchTitle = blocked ? 'Autopilot requires a project — click to pick one' : 'Autopilot mode — splits complex work into subtasks';
  const gearHTML = qsOrchGearHTML();
  return `<div class="qs-seg" role="tablist" aria-label="Start mode">
    <div class="qs-seg-group${on ? ' is-on' : ''}">
      <button type="button" class="qs-seg-btn${blocked ? ' is-blocked' : ''}" data-act="qs-mode-orch" role="tab" aria-selected="${on}" title="${esc(orchTitle)}">${ic('orchestrate', 13.5)}<span>Autopilot</span></button>
      ${on ? `<span class="qs-seg-sep" aria-hidden="true"${gearHTML ? '' : ' hidden'}></span><span class="orch-gear-slot" id="orchGearSlot">${gearHTML}</span>` : ''}
    </div>
    <button type="button" class="qs-seg-btn${!on ? ' is-on' : ''}" data-act="qs-mode-direct" role="tab" aria-selected="${!on}">Direct</button>
  </div>`;
}
const qsScheduleRef = c => (c?.refers || []).find(ref => ref && ref.schedule) || null;
// The page can be drawn on its own (tests, a bare page), so it does not depend on composer.js to show this chip.
const qsScheduleWords = words => String(words || '').split(' · ').filter(Boolean).map(part => `<span>${esc(part)}</span>`).join('<span class="cmp-ref-dot" aria-hidden="true">·</span>');
const qsScheduleChip = ref => `<div class="cmp-refer cmp-refer-sch"><span class="lp-quote" title="${esc([ref.label, ref.words].filter(Boolean).join(' · '))}">${ic('schedule', 14)}<strong>${esc(ref.label)}</strong>${qsScheduleWords(ref.words)}</span><button type="button" class="icon-btn tiny" data-act="cmp-unrefer" data-sch="${esc(ref.schedule)}" aria-label="Stop referring to ${esc(ref.label)}" title="Remove">${ic('x', 14)}</button></div>`;
const qsRefersHTML = c => (c?.refers || []).map(ref => ref?.schedule ? qsScheduleChip(ref) : (typeof referChip === 'function' ? referChip(ref) : '')).join('');
const qsPlaceholder = c => qsScheduleRef(c)
  ? 'What should change in this routine?'
  : qsIsOrch() ? 'What should get done or discussed? Type / for quick starts.' : 'Start a new task. Type / for quick starts.';
const qsTitle = c => qsScheduleRef(c) ? 'What should change?' : 'What should we work on?';
let qsShownRefs = null;
// Redraw the words above the box only when the references really changed, not on every keystroke.
function qsPaintRefers(root) {
  const c = comp(QS_KEY), sig = JSON.stringify(c.refers || []);
  if (sig === qsShownRefs) return;
  qsShownRefs = sig;
  const form = $('.composer', root);
  if (form && typeof syncComposer === 'function') syncComposer(form, { quiet:true });
}
// A schedule the New Line page was opened to change. It stays above the words, and the agent gets its id in a quote.
const qsScheduleRefLine = ref => `> Schedule to change: “${ref.label}”${ref.words ? ` · ${ref.words}` : ''} · id ${ref.schedule}`;

function qsIsNoteMode(c) {
  return Boolean(c?.flags?.prefer === 'note' || S.noteOnly);
}

function qsSendButtonHTML(c) {
  if (c.sending || QS.sending) {
    return `<button type="submit" class="send-btn has-word qs-send-btn" disabled aria-busy="true"><i class="spin"></i><span>Sending…</span></button>`;
  }
  const asNote = qsIsNoteMode(c);
  const ready = qsHasDraft(c);
  const label = asNote ? 'Save as note' : 'Send to AI';
  const title = asNote
    ? 'Save as note: your words on the task, read by no agent (Enter)'
    : 'Send to an agent, on a new task (Enter)';
  const splitCls = ['send-split', 'qs-send-split', asNote ? 'is-note' : 'is-icon-only', ready ? 'is-ready' : ''].filter(Boolean).join(' ');
  const mainCls = ['send-btn', 'qs-split-main', asNote ? 'has-word is-note' : ''].filter(Boolean).join(' ');
  const mainInner = asNote
    ? `${ic('note', 13.5)}<span>${esc(label)}</span><kbd class="qs-split-key" aria-hidden="true">↵</kbd>`
    : ic('send', 15);
  return `<span class="${splitCls}"><button type="submit" class="${mainCls}" aria-label="${esc(title)}" title="${esc(title)}">${mainInner}</button><button type="button" class="send-pick qs-split-pick${asNote ? ' is-note' : ''}" data-act="qs-send-mode" aria-haspopup="menu" aria-label="Send to AI, or save as a note" title="Send to AI, or save as a note">${ic('down', 12.5)}</button></span>`;
}

const qsOrchPresets = () => (typeof orchPresets === 'function' ? orchPresets() : []);
const qsOrchChosen = () => (typeof orchChosen === 'function' ? orchChosen({ newLine:true }) : null);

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
    const busyLabel = (QS.sendingMode || QS.orchMode) === 'later' ? 'Adding…' : 'Starting…';
    return `<button type="button" class="send-btn has-word qs-send-btn" disabled aria-busy="true"><i class="spin"></i><span>${busyLabel}</span></button>`;
  }
  const later = QS.orchMode === 'later', disabled = qsOrchPresets().length ? '' : ' disabled';
  const ready = qsHasDraft(c);
  const label = later ? 'Add for later' : 'Start';
  const title = later ? 'Add for later (Enter)' : 'Start (Enter)';
  const splitCls = ['send-split', 'qs-send-split', later ? '' : 'is-icon-only', ready ? 'is-ready' : ''].filter(Boolean).join(' ');
  const mainCls = ['send-btn', 'qs-split-main', 'qs-orch-go', later ? 'has-word' : ''].filter(Boolean).join(' ');
  const mainInner = later
    ? `<span>${esc(label)}</span><kbd class="qs-split-key" aria-hidden="true">↵</kbd>`
    : ic('send', 15);
  return `<span class="${splitCls}"><button type="button" class="${mainCls}" data-act="qs-orch-submit" aria-label="${esc(title)}" title="${esc(title)}"${disabled}>${mainInner}</button><button type="button" class="send-pick qs-split-pick qs-orch-pick" data-act="qs-send-mode" aria-haspopup="menu" aria-expanded="false" aria-label="Start or add for later" title="Start or add for later"${disabled}>${ic('down', 12.5)}</button></span>`;
}

const qsOrchGearHTML = () => qsIsOrch() && typeof orchGearHTML === 'function' ? orchGearHTML() : '';
const qsEndHTML = c => qsIsOrch() ? `${qsOrchAgentHTML()}${qsOrchSplitHTML(c)}` : qsSendButtonHTML(c);
