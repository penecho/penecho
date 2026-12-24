// Opening New Line from anywhere, and unsent Lines in the sidebar.
// ---------- Navigation & Sidebar integration ----------
async function openQuickStart({ projectId, noProject = false, branchTarget = null } = {}) {
  if (HOSTED) return;
  const handedProject = !noProject && !projectId && qsHasDraft(comp(QS_KEY)) && comp(QS_KEY).flags?.orchProject && qsEligibleProjects().some(p => p.id === comp(QS_KEY).flags.orchProject) ? comp(QS_KEY).flags.orchProject : '';
  const chosenId = noProject ? '' : (projectId || handedProject || qsDefaultProjectId());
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
  if (QS.projectId !== chosenId) qsClearProjectAuto();
  QS.projectId = chosenId;
  QS.explicitNone = Boolean(noProject) || !chosenId;
  // Every visit starts from In your folder, except a branch chosen on the home map.
  QS.branchTarget = branchTarget || null;
  QS.pendingBranch = branchTarget ? { projectId:chosenId, target:branchTarget } : null;
  QS.pendingNone = Boolean(noProject);
  QS.triedProject = '';
  QS.orchOn = qsReadOrchSaved();
  QS.orchMode = 'start';
  QS.addOpen = false;
  const c = comp(QS_KEY);
  if (!qsHasDraft(c) && !c?.flags?.make?.kind) {
    qsResetAutoState({ clearPa:true });
  }
  qsCloseMore();
  const want = `#${dest}`;
  if (S.quickStart && location.hash === want) {
    QS.pendingBranch = null;
    QS.pendingNone = false;
    try { history.replaceState(QS.explicitNone ? { qsNoProject:true } : null, '', want); } catch {}
    refreshQuickStart();
    qsFocusInput();
    return;
  }
  location.hash = dest;
}

ACT['open-quick-start'] = () => { void openQuickStart(); };
ACT['quick-new-line'] = () => { void openQuickStart({ projectId:'', noProject:true }); };

// ---------- What was written for the hidden Orchestrator page ends here ----------
// On a computer the Orchestrator page is hidden (hosted.js ORCH_PAGE), and New line starts the same job: Autopilot on, a project chosen, words and
// files. So an Ask not sent that is being edited, a box left on that page and a job that was not sent come to this box. They are put after what it
// holds (nothing there is replaced) and the project they belong to is the one chosen.
function qsAbsorb({ text = '', files = [], refers = [], make = null, challengers = [], skills = [], workflow = '', workflows } = {}, projectId = '') {
  const c = comp(QS_KEY);
  const prevProject = c.project || (typeof QS === 'object' ? QS.projectId : '') || '';
  if (prevProject) for (const x of c.files) if (x.path && !x.projectId) x.projectId = prevProject;
  c.text = [c.text.trim(), String(text || '').trim()].filter(Boolean).join('\n\n');
  delete c.caret;
  for (const f of files) {
    const fProj = f.projectId || projectId || '';
    if (c.files.some(x => x === f || (f.id && x.id === f.id) || (f.path && x.path === f.path && (x.projectId || prevProject || '') === fProj))) continue;
    c.files.push(f.path && projectId && !f.projectId ? { ...f, projectId } : f);
  }
  c.refers ||= [];
  for (const r of refers) if (!c.refers.some(x => (r.step && x.step === r.step && x.line === r.line) || (r.schedule && x.schedule === r.schedule))) c.refers.push(r);
  c.flags ||= {};
  if (make && !c.flags.make) c.flags.make = make;
  if (challengers?.length && !c.flags.challengers) c.flags.challengers = [...challengers];
  if (skills?.length && !c.flags.skills) c.flags.skills = [...skills];
  if (workflow && !c.flags.workflow) c.flags.workflow = workflow;
  if (typeof workflows === 'boolean' && typeof c.flags.workflows !== 'boolean') c.flags.workflows = workflows;
  if (projectId) {
    c.project = projectId;
    c.flags.orchProject = projectId;
  }
}
// Sync New line's selected project and #start/<project> route to a handed-over draft.
function qsSyncHandoverProject(projectId) {
  if (projectId) {
    qsWriteOrchSaved(true);
    if (typeof QS === 'object') {
      if (QS.projectId !== projectId && typeof qsClearProjectAuto === 'function') qsClearProjectAuto();
      QS.projectId = projectId;
      QS.explicitNone = false;
      QS.orchOn = true;
    }
    comp(QS_KEY).project = projectId;
  }
  if (S.quickStart && projectId && typeof history !== 'undefined' && typeof history.replaceState === 'function') {
    const hash = `#start/${encodeURIComponent(projectId)}`;
    if (typeof location === 'undefined' || location.hash !== hash) {
      S.hashWrite = hash;
      try { history.replaceState(null, '', hash); } catch { /* Best effort route sync. */ }
    }
  }
  return qsShowBox();
}
// New line, if it is showing, draws the box as it stands now.
function qsShowBox() {
  const form = $('#qsRoot .composer');
  if (!form || !S.quickStart) return false;
  const input = $('.cmp-input', form);
  if (input) input.value = comp(QS_KEY).text;
  syncComposer(form);
  refreshQuickStart();
  return true;
}
// Opens New line on this project with Autopilot on and the caret in the box (mounting focuses it); if it is showing already, the box follows.
function qsReceive(projectId) {
  qsWriteOrchSaved(true);
  if (projectId) {
    const c = comp(QS_KEY);
    const prevProject = c.project || (typeof QS === 'object' ? QS.projectId : '') || '';
    if (prevProject && prevProject !== projectId) for (const f of c.files) if (f.path && !f.projectId) f.projectId = prevProject;
    c.project = projectId;
  }
  if (typeof rememberBoxes === 'function') rememberBoxes();
  if (!$('#qsRoot .composer') || !S.quickStart) return openQuickStart({ projectId });
  qsSyncHandoverProject(projectId || (typeof QS === 'object' ? QS.projectId : ''));
  qsFocusInput();
}
// An Ask not sent on an Orchestrator Line, taken back to be edited (line.js unsent-edit): its words, files, what it refers to or makes, and its saved agent.
function qsEditUnsent(p, l, s, taken) {
  const c = comp(QS_KEY);
  const prevProject = c.project || (typeof QS === 'object' ? QS.projectId : '') || '';
  if (prevProject) for (const f of c.files) if (f.path && !f.projectId) f.projectId = prevProject;
  askIntoBox(project(p.id) || p, QS_KEY, l, s, taken);
  const wfGlobalOn = typeof WF === 'undefined' || !WF.rules || WF.rules.enabled !== false;
  if (c.flags.workflow && wfGlobalOn) { c.flags.workflows = true; QS.wfOverride = true; }
  else if (!wfGlobalOn) { delete c.flags.workflow; delete c.flags.workflows; QS.wfOverride = null; }
  else if (typeof c.flags.workflows === 'boolean') QS.wfOverride = c.flags.workflows;
  c.project = p.id;
  // Restore the saved choice before qsReceive redraws New Line.
  const saved = String(s?.savedAgentId || '');
  if (saved && typeof orchNewLineModel === 'string' && (saved === 'auto' || qsOrchPresets().some(x => x.id === saved))) {
    orchNewLineModel = saved;
    try { localStorage.setItem(ORCH_NEW_LINE_MODEL, saved); } catch { /* Only a convenience. */ }
    const slot = $('#qsSendSlot');
    if (slot) delete slot.dataset.sig;
  }
  return qsReceive(p.id);
}

function railQuickNewHTML() {
  if (HOSTED) return '';
  if (S.cur && qsEligibleProjects().some(p => p.id === S.cur)) QS.lastActiveProjectId = S.cur;
  const on = (Boolean(S.quickStart) || S.route?.view === 'newline') && (typeof underPage !== 'function' || underPage());
  return `<div class="rail-item rail-quick-new"><button type="button" class="rail-row ${on ? 'on' : ''}" data-act="open-quick-start" ${on ? 'aria-current="page"' : ''} aria-label="New task"><span class="pglyph rail-mark" style="--s:22px">${ic('quickNew', 17)}</span><span class="rail-name">New</span></button></div>`;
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
  return `<section class="rail-quick-group rail-sec-wrap" data-sec="quick" data-project="${esc(q.id)}" aria-label="Quick Tasks">
    <div class="rail-sec-sentinel" aria-hidden="true"></div>
    <div class="rail-sec-sticky rail-item has-fold${open ? ' is-open' : ''}${home ? ' is-home' : ''}" data-sec-hd="quick" data-stuck="false" data-underflow="false" data-rail-key="sec-hd:quick">
      <div class="rail-sec-inner">
        <span class="rail-sec-ic" aria-hidden="true">${ic('spark', 15)}</span>
        <div class="rail-sec-track">
          <button type="button" class="rail-row ${lit ? 'on' : ''}" data-act="switch-project" data-p="${esc(q.id)}" aria-label="Quick Tasks" ${(S.railTo || S.cur) === q.id && !S.quickStart ? 'aria-current="page"' : ''} title="Quick Tasks — standalone Tasks without a project">
            <span class="pglyph quick-lines" style="--s:22px">${ic('spark', 13)}</span>
            <span class="rail-name">Quick Tasks</span>
          </button>
          ${railFold(q)}
        </div>
        <div class="rail-sec-actions">
          ${typeof railFoldUnread === 'function' ? railFoldUnread(q, pick) : ''}
          <button type="button" class="rail-add" data-act="quick-new-line" aria-label="Start a new Quick Task" title="New Quick Task">${ic('plus', 15)}</button>
        </div>
      </div>
    </div>
    ${linesHTML}
  </section>`;
}

// Mirrors cloudRail(draft): attaches Quick Tasks above the sticky Projects section. Its pinned Tasks are in railPinned (pages.js).
function quickLinesRail(draft) {
  if (HOSTED || !draft) return;
  const q = quickLines();
  if (!q) return;
  const pick = railPick(q);
  const head = draft.querySelector('.rail-sec-wrap[data-sec="projects"]') || draft.querySelector('.rail-sec-projects');
  const html = railQuickLinesHTML(pick);
  if (html && head) head.insertAdjacentHTML('beforebegin', html);
}
