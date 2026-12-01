// Quick Start (#start) and Quick Lines: start a new Line in the last accessed project,
// another chosen project, or without a project (Quick Lines in PenEcho's own state folder).
// Always saves as draft (Not sent) or note — never auto-runs an agent — so the user chooses when to send.
const QS_KEY = 'quick-start';
const QS = { projectId:'', lastActiveProjectId:'', explicitNone:false, branchTarget:null, pendingBranch:null, pendingNone:false, loadingProject:'', triedProject:'', sending:false };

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

function qsBranchPickerHTML() {
  const proj = qsSelectedProject();
  if (!proj) return '';
  const state = qsProjectState();
  if (!state) {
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
  const t = qsBranchTargetFor(state);
  if (!t) return '';
  const name = typeof targetName === 'function' ? targetName(state, t) : (t.branch || state.here || state.trunk || 'main');
  return `<span class="qs-ctx-sep" aria-hidden="true"></span><button type="button" class="qs-ctx-btn qs-branch-pick ${t.off ? 'is-off' : t.new ? 'is-new' : ''}" data-act="qs-pick-branch" aria-haspopup="menu" aria-label="Branch: ${esc(name)}" title="${esc(name)}">${ic(t.off ? 'note' : t.noGit ? 'code' : 'branch', 14)}<span class="qs-branch-name">${esc(name)}</span>${ic('down', 13)}</button>`;
}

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

function quickStartHTML() {
  qsEnsureDefaultProject();
  const key = QS_KEY, c = comp(key);
  c.project = QS.projectId || quickLines()?.id || '';
  const placeholder = 'Start a new line. Type / for quick starts.';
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
          <span class="qs-branch-slot" id="qsBranchSlot">${qsBranchPickerHTML()}</span>
        </div>
        <form class="composer qs-composer" data-comp="${key}" data-on="quick-start" data-preview="1" autocomplete="off">
          <div class="cmp-make" id="make-${key}" hidden></div>
          <div class="cmp-files" id="files-${key}" hidden></div>
          <textarea class="cmp-input qs-input" id="cmp-${key}" rows="2" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}">${esc(c.text)}</textarea>
          <div class="cmp-gives" id="gives-${key}" hidden></div>
          <div class="cmp-bar qs-cmp-bar">
            <button type="button" class="icon-btn cmp-plus" data-act="qs-plus" aria-haspopup="menu" aria-label="Add" title="Add">${ic('plus', 19)}</button>
            <span class="qs-browser-slot" id="qsBrowserSlot">${typeof quickLineBrowserHeadHTML === 'function' ? quickLineBrowserHeadHTML() : ''}</span>
            ${showCanvas ? `<button type="button" class="cmp-canvas-btn" data-act="qs-draw" title="Add a new drawing canvas">${ic('scribble', 14)}<span>Canvas</span></button>` : ''}
            <div class="cmp-chips" id="chips-${key}" role="group" aria-label="What to make"></div>
            <div class="qs-end">
              <div class="qs-send-slot" id="qsSendSlot">${qsSendButtonHTML(c)}</div>
            </div>
          </div>
          <div class="slash-menu" id="slash-${key}" hidden role="listbox" aria-label="Quick starts"></div>
        </form>
        <p class="qs-foot-hint" id="qsFootHint">${qsFootHintHTML()}</p>
      </div>
    </div>
    <section class="lp-browser" id="lpBrowser" hidden aria-label="Embedded browser"></section>
  </div>`;
}

function qsFootHintHTML() {
  const proj = qsSelectedProject();
  if (proj) return `Starts a new Line in ${esc(proj.name)} · Press Enter to start`;
  const loc = qsStoragePathLabel();
  return loc ? `Stored in <code>${esc(loc)}</code> · Press Enter to start` : 'Stored locally in Quick Lines · Press Enter to start';
}

function refreshQuickStart() {
  const root = $('#qsRoot');
  if (!root) return;
  const set = (sel, html) => {
    const el = $(sel, root);
    if (el && el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
  };
  set('#qsSubtitle', qsSubtitleHTML());
  set('#qsProjectSlot', qsProjectPickerHTML());
  set('#qsBranchSlot', qsBranchPickerHTML());
  set('#qsSendSlot', qsSendButtonHTML(comp(QS_KEY)));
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
  QS.branchTarget = branchTarget || null;
  QS.pendingBranch = branchTarget ? { projectId:chosenId, target:branchTarget } : null;
  QS.pendingNone = Boolean(noProject);
  QS.triedProject = '';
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

ACT['open-quick-start'] = () => { railQuickOrchHide(); void openQuickStart(); };
ACT['quick-new-line'] = () => { void openQuickStart({ projectId:'', noProject:true }); };

function qsActiveOrchProjectId() {
  const eligible = qsEligibleProjects();
  if (!eligible.length) return '';
  const isEligible = id => Boolean(id && eligible.some(p => p.id === id));
  const canvasProj = typeof window !== 'undefined' && window.PenEchoCanvasShell?.active
    ? window.PenEchoCanvasShell.activeProject
    : (typeof EMBED !== 'undefined' && EMBED?.rail ? EMBED.project : '');
  if (isEligible(canvasProj)) return canvasProj;
  if (S.quickStart && isEligible(QS.projectId)) return QS.projectId;
  if (isEligible(S.cur)) return S.cur;
  if (isEligible(QS.lastActiveProjectId)) return QS.lastActiveProjectId;
  const byOpened = eligible.filter(p => Number(p.lastOpenedAt) > 0).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  if (byOpened.length) return byOpened[0].id;
  return eligible[0].id;
}

ACT['open-quick-orch'] = async () => {
  railQuickOrchHide();
  const id = qsActiveOrchProjectId();
  if (!id) return;
  if (typeof ACT['rail-add-orch'] === 'function') {
    await ACT['rail-add-orch']({ dataset:{ p:id } });
    return;
  }
  if (typeof EMBED !== 'undefined' && EMBED?.rail) {
    embedTell({ leave:`/projects.html#${encodeURIComponent(id)}/orchestrator` });
    return;
  }
  if (id === S.cur && !S.newPage && !S.quickStart && !S.shelfPage) go({ view:'orchestrator' });
  else await switchProject(id, { view:'orchestrator' });
};

// Hovering "New line" for >0.2s reveals a matching "New Orchestrator" row directly below it and auto-hides on leave.
const RAIL_QUICK_ORCH_WAIT = 200, RAIL_QUICK_ORCH_GRACE = 220;
const RailQuickOrch = { open:false, host:null, wait:0, leave:0 };

function railQuickOrchHost(from) {
  const item = from?.closest?.('.rail-quick-new') || $('.rail-quick-new');
  return item?.closest?.('#railMine') || item || null;
}

function railQuickOrchHide() {
  clearTimeout(RailQuickOrch.wait);
  clearTimeout(RailQuickOrch.leave);
  RailQuickOrch.host?.classList?.remove('is-orch-open');
  const live = railQuickOrchHost();
  if (live && live !== RailQuickOrch.host) live.classList?.remove('is-orch-open');
  Object.assign(RailQuickOrch, { open:false, host:null, wait:0, leave:0 });
}

function railQuickOrchShow(trigger) {
  RailQuickOrch.wait = 0;
  if (HOSTED || RailQuickOrch.leave) return false;
  if (typeof railPictureOnly !== 'undefined' && railPictureOnly) return false;
  if (typeof railProjectGesture !== 'undefined' && railProjectGesture) return false;
  if ($('#menu') || document.querySelector?.('dialog[open]')) return false;
  if (!qsActiveOrchProjectId()) return false;
  const item = trigger?.isConnected ? trigger.closest?.('.rail-quick-new') : $('.rail-quick-new');
  const host = railQuickOrchHost(item);
  if (!item || !host || !host.isConnected) return false;
  if (typeof railCardHide === 'function') railCardHide();
  RailQuickOrch.open = true;
  RailQuickOrch.host = host;
  host.classList.add('is-orch-open');
  return true;
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerover', e => {
    if (HOSTED || e.pointerType === 'touch') return;
    const box = e.target?.closest?.('.rail-quick-new');
    if (box) {
      clearTimeout(RailQuickOrch.leave);
      RailQuickOrch.leave = 0;
      if (RailQuickOrch.open) return;
      const trigger = e.target.closest?.('[data-act="open-quick-start"]');
      if (!trigger || e.buttons) return;
      if (typeof railPictureOnly !== 'undefined' && railPictureOnly) return;
      if (typeof railProjectGesture !== 'undefined' && railProjectGesture) return;
      if ($('#menu') || document.querySelector?.('dialog[open]')) return;
      if (!qsActiveOrchProjectId()) return;
      if (!RailQuickOrch.wait) {
        RailQuickOrch.wait = setTimeout(() => railQuickOrchShow(trigger), RAIL_QUICK_ORCH_WAIT);
      }
      return;
    }
    clearTimeout(RailQuickOrch.wait);
    RailQuickOrch.wait = 0;
    if (RailQuickOrch.open) {
      RailQuickOrch.leave ||= setTimeout(railQuickOrchHide, RAIL_QUICK_ORCH_GRACE);
    }
  }, { passive:true });
  document.documentElement?.addEventListener?.('pointerleave', railQuickOrchHide);
  for (const t of ['pointerdown', 'wheel', 'scroll']) {
    document.addEventListener(t, e => {
      if (!RailQuickOrch.wait && !RailQuickOrch.open) return;
      if (t === 'pointerdown') {
        if (e.target?.closest?.('.rail-quick-new [data-act="open-quick-orch"]')) return;
        if (e.target?.closest?.('#rail')) {
          clearTimeout(RailQuickOrch.wait);
          RailQuickOrch.wait = 0;
          if (RailQuickOrch.open) {
            // Keep sidebar rows still until the click finishes, then collapse cleanly.
            clearTimeout(RailQuickOrch.leave);
            RailQuickOrch.leave = 0;
            const afterClick = () => setTimeout(railQuickOrchHide, 0);
            document.addEventListener('pointerup', afterClick, { capture:true, once:true });
            document.addEventListener('pointercancel', railQuickOrchHide, { capture:true, once:true });
          }
          return;
        }
      }
      railQuickOrchHide();
    }, { capture:true, passive:true });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    for (const t of ['blur', 'resize', 'keydown', 'penecho:page-scale-change']) {
      window.addEventListener(t, e => {
        if (!RailQuickOrch.wait && !RailQuickOrch.open) return;
        if (t === 'blur' && e.target !== window) return;
        if (t === 'keydown' && e.key !== 'Escape' && e.target?.closest?.('.rail-quick-new')) return;
        railQuickOrchHide();
      }, true);
    }
  }
}

function railQuickNewHTML() {
  if (HOSTED) return '';
  if (S.cur && qsEligibleProjects().some(p => p.id === S.cur)) QS.lastActiveProjectId = S.cur;
  const on = (Boolean(S.quickStart) || S.route?.view === 'newline') && (typeof underPage !== 'function' || underPage());
  return `<div class="rail-item rail-quick-new"><button type="button" class="rail-row ${on ? 'on' : ''}" data-act="open-quick-start" ${on ? 'aria-current="page"' : ''} aria-label="New line"><span class="pglyph rail-mark" style="--s:22px">${ic('quickNew', 17)}</span><span class="rail-name">New line</span></button><div class="rail-quick-orch"><div class="rail-quick-orch-inner"><button type="button" class="rail-row" data-act="open-quick-orch" aria-label="New Orchestrator"><span class="pglyph rail-mark" style="--s:22px">${ic('orchestrate', 17)}</span><span class="rail-name">New Orchestrator</span></button></div></div></div>`;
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
    const asLine = !attach && !hasDraft;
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
  QS.triedProject = '';
  comp(QS_KEY).project = quickLines()?.id || '';
  if (S.quickStart) {
    S.hashWrite = '#start';
    history.replaceState({ qsNoProject:true }, '', '#start');
  }
  refreshQuickStart();
  $('#qsRoot .qs-input')?.focus();
};

ACT['qs-pick-project'] = el => {
  if ($('#menu.qs-project-menu')) { closeMenu(); return; }
  const list = qsEligibleProjects(), currentId = QS.projectId;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const pick = id => {
    QS.projectId = id || '';
    QS.explicitNone = !QS.projectId;
    QS.branchTarget = null;
    QS.pendingBranch = null;
    QS.pendingNone = false;
    QS.triedProject = '';
    comp(QS_KEY).project = QS.projectId || quickLines()?.id || '';
    if (S.quickStart) {
      const nextHash = quickStartHashFor();
      S.hashWrite = nextHash;
      history.replaceState(QS.explicitNone ? { qsNoProject:true } : null, '', nextHash);
    }
    closeMenu();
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

ACT['qs-pick-branch'] = async el => {
  const whole = qsProjectState(), now = qsBranchTargetFor(whole);
  if (!now) return;
  if ($('#menu.branch-menu')) { closeMenu(); return; }
  const p = targetProject(whole, now), at = p.folder ? `?folder=${encodeURIComponent(p.folder)}` : '';
  const listed = p.git !== true ? [] : await Promise.race([api(`${pathFor(p.id)}/branches${at}`).then(r => r.branches || []).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1200))]);
  if (!el.isConnected) return;
  closeMenu();
  const folder = folderBranch(p), trunkRow = folder !== p.trunk ? [p.trunk] : [];
  const onMap = [...new Set([...trunkRow, ...(p.lines || []).filter(l => l.branch && l.branch !== p.trunk && l.branch !== folder && !p.branches?.[l.branch]?.merged).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(l => l.branch)])];
  const others = listed.filter(b => !onMap.includes(b.name) && b.name !== folder), count = onMap.length + others.length;
  const key = t => JSON.stringify({ off:t.off, main:t.main && !t.noGit, branch:t.branch, new:t.new }), same = t => key(t) === key(now);
  const mark = (t, extra = '') => `role="menuitemradio" aria-checked="${same(t)}" class="${same(t) ? 'on' : ''} ${extra}"`;
  const row = (name, right) => `<button type="button" ${mark({ branch:name })} data-branch="${esc(name)}">${ic('branch', 15)}<span><code title="${esc(name)}">${esc(name)}</code></span>${right ? `<small>${esc(right)}</small>` : ''}</button>`;
  const rows = q => {
    const hit = name => !q || name.toLowerCase().includes(q);
    const html = onMap.filter(hit).map(name => row(name, '')).join('') + others.filter(b => hit(b.name)).map(b => row(b.name, typeof ageWords === 'function' ? ageWords(b.at) : '')).join('');
    return html || '<p class="branch-none">No branch by that name</p>';
  };
  const m = document.createElement('div');
  m.className = 'menu branch-menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = `${folderChoicesHTML(whole, now)}${p.git !== true ? '' : `${count > 6 ? '<input class="branch-find" type="text" aria-label="Find a branch" placeholder="Find a branch" autocomplete="off">' : ''}
    <button type="button" ${mark({ main:true }, 'branch-trunk')} data-main="1">${ic('branch', 15)}<span><code>${esc(folder)}</code></span><small>In your folder</small></button>
    <div class="branch-new"><button type="button" ${mark({ new:p.trunk })} data-new="${esc(p.trunk)}">${ic('plus', 15)}<span>New branch from <code>${esc(p.trunk)}</code></span></button></div>
    ${count ? `<hr><div class="branch-list">${rows('')}</div>` : ''}`}
    <hr><button type="button" ${mark({ off:true }, 'branch-off')} data-off="1">${ic('note', 15)}<span>Off main</span><small>No Git: notes, plans, drawings</small></button>`;
  document.body.append(m);
  placeMenu(m, el, 'left');
  menuAnchor = el; menuAlign = 'left'; menuResolveAnchor = null;
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const at = p.folder ? { folder:p.folder } : {};
    QS.branchTarget = b.dataset.folder ? { main:true, folder:b.dataset.folder } : b.dataset.off ? { off:true } : b.dataset.branch ? { branch:b.dataset.branch, ...at } : b.dataset.new ? { new:b.dataset.new, ...at } : { main:true, ...at };
    closeMenu();
    refreshQuickStart();
    $('#qsRoot .qs-input')?.focus();
  });
  const find = $('.branch-find', m);
  find?.addEventListener('input', () => { $('.branch-list', m).innerHTML = rows(find.value.trim().toLowerCase()); });
  m.addEventListener('keydown', e => {
    const buttons = $$('button', m), i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 && find ? find : buttons[(i - 1 + buttons.length) % buttons.length])?.focus(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); el.focus(); }
  });
  (find || $('button', m))?.focus();
  setTimeout(() => document.addEventListener('pointerdown', menuOutside), 0);
};

ACT['qs-send-mode'] = el => {
  if ($('#menu.qs-mode-menu')) { closeMenu(); return; }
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

// ---------- Submit (always saves as draft/Not sent or note — never auto-runs an agent) ----------
async function quickStartSubmit(form, { alt = false } = {}) {
  const key = form?.dataset?.comp || QS_KEY, c = comp(key), text = c.text.trim();
  if (c.sending || QS.sending) return;
  if (!text && !c.files.length) { $('.cmp-input', form)?.focus(); return; }

  const asNote = qsIsNoteMode(c);
  // Cmd/Ctrl+Enter flips between Send to AI (draft) and Save as note, matching the Line composer.
  const mode = alt ? (asNote ? 'draft' : 'note') : (asNote ? 'note' : 'draft');

  c.sending = true;
  QS.sending = true;
  closeMenu();
  syncComposer(form);
  refreshQuickStart();

  try {
    let targetId = '';
    const chosenProj = qsSelectedProject();
    if (chosenProj) {
      targetId = chosenProj.id;
    } else {
      const q = await ensureQuickLines();
      targetId = q?.id || 'quick-lines';
    }
    const targetState = chosenProj ? (S.data[targetId] || await loadState(targetId).then(() => S.data[targetId]).catch(() => null)) : null;
    const place = chosenProj && targetState ? targetBody(targetState, qsBranchTargetFor(targetState)) : {};
    const files = await qsPrepareFilesForTarget(targetId, [...c.files]);
    const make = c.flags.make || null;
    const attachments = files.length ? await uploadFiles({ id:targetId }, files) : [];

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
