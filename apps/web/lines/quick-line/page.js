// The New Line page.
function quickStartHTML() {
  qsEnsureDefaultProject();
  const key = QS_KEY, c = comp(key);
  c.project = QS.projectId || quickLines()?.id || '';
  const placeholder = (c.flags?.make && typeof makeHint === 'function' && makeHint(c)) || qsPlaceholder(c);
  const refers = c.refers || [];
  const showCanvas = typeof can !== 'function' || can('canvas');
  const open = Boolean(QS.addOpen);
  return `<div class="page qs-page" id="qsRoot">
    <div class="qs-stage">
      <header class="qs-hero">
        <h1 class="qs-title">${qsTitle(c)}</h1>
        <div class="qs-where" id="qsWhere">
          <span class="qs-project-slot" id="qsProjectSlot">${qsProjectPickerHTML()}</span>
          <span class="qs-branch-slot" id="qsBranchSlot">${qsGitMenuHTML()}</span>
        </div>
      </header>
      <div class="qs-dock">
        <form class="composer qs-composer" data-comp="${key}" data-on="quick-start" data-preview="1" autocomplete="off">
          <div class="cmp-make" id="make-${key}" hidden></div>
          <div class="cmp-files" id="files-${key}"${refers.length ? '' : ' hidden'}>${qsRefersHTML(c)}</div>
          <textarea class="cmp-input qs-input" id="cmp-${key}" rows="2" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}">${esc(c.text)}</textarea>
          <div class="cmp-gives" id="gives-${key}" hidden></div>
          <div class="qs-auto-strip" id="qsAutoStrip" hidden role="region" aria-label="Task options"></div>
          ${typeof paNewHTML === 'function' ? paNewHTML() : ''}
          <div class="cmp-bar qs-cmp-bar">
            <button type="button" class="icon-btn cmp-plus qs-plus-btn" data-act="qs-plus" aria-controls="qsAdd" aria-expanded="${open}" aria-label="${open ? 'Close' : 'Add'}" title="${open ? 'Close' : 'Add'}">${ic('plus', 19)}</button>
            <span class="qs-browser-slot" id="qsBrowserSlot">${typeof quickLineBrowserHeadHTML === 'function' ? quickLineBrowserHeadHTML() : ''}</span>
            ${showCanvas ? `<button type="button" class="cmp-canvas-btn" data-act="qs-draw" title="Add a new drawing canvas">${ic('scribble', 14)}<span>Canvas</span></button>` : ''}
            <div class="qs-auto-inline" id="qsAutoInline" hidden role="region" aria-label="Task options"></div>
            <div class="cmp-chips" id="chips-${key}" role="group" aria-label="What to make"></div>
            <div class="qs-end" id="qsSendSlot">${qsEndHTML(c)}</div>
          </div>
          <div class="slash-menu" id="slash-${key}" hidden role="listbox" aria-label="Quick starts"></div>
        </form>
        <div class="qs-panel-shell" id="qsAddShell" data-open="${open}" aria-hidden="${!open}"${open ? '' : ' inert'}>
          <div class="qs-panel-inner">
            <section class="qs-add" id="qsAdd" aria-label="Add to this request"></section>
          </div>
        </div>
        <div class="qs-how-shell" id="qsHowShell" data-open="${!open}" aria-hidden="${open}"${open ? ' inert' : ''}>
          <div class="qs-how-inner">
            <div class="qs-how">
              <span class="qs-orch-slot" id="qsOrchSlot">${qsModeControlHTML()}</span>
            </div>
          </div>
        </div>
        ${typeof paNewSetupHTML === 'function' ? paNewSetupHTML() : ''}
        <div class="orch-set-anchor"><div class="orch-set-panel" id="orchSetPanel" role="dialog" aria-label="Orchestrator settings" hidden></div></div>
      </div>
    </div>
    <section class="lp-browser" id="lpBrowser" hidden aria-label="Embedded browser"></section>
  </div>`;
}

function qsWorkflowsOn() {
  if (typeof WF !== 'undefined' && WF.rules?.enabled === false) return false;
  if (QS.wfOverride !== null) return Boolean(QS.wfOverride);
  const c = comp(QS_KEY);
  if (typeof c.flags.workflows === 'boolean') return c.flags.workflows;
  return true;
}
function qsPickedWorkflow(c = comp(QS_KEY)) {
  return String(c?.flags?.workflow || '').trim();
}
function qsWorkflowBody(c = comp(QS_KEY)) {
  const on = qsWorkflowsOn();
  return { workflows: on, workflow: on ? qsPickedWorkflow(c) : '' };
}
function qsEffectiveHelpers(c) {
  return {
    skills: Array.isArray(c?.flags?.skills) ? [...c.flags.skills] : [],
    challengers: Array.isArray(c?.flags?.challengers) ? [...c.flags.challengers] : [],
  };
}
// The Personal agent's chip (personal.js) follows the strip: among its toggles when it shows, on its own row when it hides.
function qsPaintAutoStrip(opts) {
  qsPaintAutoStripNow(opts);
  if (typeof paSyncNewHost === 'function') paSyncNewHost();
}
function qsPaintAutoStripNow({ fromFit = false } = {}) {
  const host = $('#qsAutoStrip');
  if (!host) return;
  const inline = $('#qsAutoInline');
  const form = host.closest?.('.composer') || $('#qsRoot .composer');
  const c = comp(QS_KEY);
  const place = (html, preferStrip = false) => {
    if (typeof placeTaskOptions === 'function') {
      placeTaskOptions(form, host, inline, html, { preferStrip, fromFit });
    } else {
      host.hidden = !html;
      if (host.dataset.sig !== html) {
        host.dataset.sig = html;
        host.innerHTML = html;
        if (html && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(host);
      }
    }
  };
  if (qsIsNoteMode(c) || c.sending) {
    place('');
    return;
  }
  const wfHere = typeof workflowsHere === 'function' ? workflowsHere() : !(typeof HOSTED !== 'undefined' && HOSTED);
  if (wfHere && typeof loadWorkflows === 'function' && typeof WF !== 'undefined' && !WF.loaded && !WF.promise) {
    void loadWorkflows().then(() => { if ($('#qsAutoStrip')) qsPaintAutoStrip(); });
  }
  const wfOn = qsWorkflowsOn();
  const pickedWf = wfOn ? qsPickedWorkflow(c) : '';
  const wfChip = wfHere
    ? (typeof wfStripChipHTML === 'function'
      ? wfStripChipHTML({ on:wfOn, pickedId:pickedWf, toggleAct:'qs-wf-toggle', clearAct:'qs-wf-clear', pickAct:'qs-wf-pick', scope:'this task' })
      : `<button type="button" class="pa-chip is-toggle wf-chip${wfOn ? ' is-on' : ''}" data-act="qs-wf-toggle" aria-pressed="${wfOn}">${ic('workflow', 13)}<span>Workflows</span></button>`)
    : '';
  const mine = typeof paNewChipHTML === 'function' ? paNewChipHTML() : '';
  const chosenS = Array.isArray(c?.flags?.skills) ? c.flags.skills.filter(x => x && x.id && x.name) : [];
  const chosenC = Array.isArray(c?.flags?.challengers) ? c.flags.challengers.filter(x => x && x.id && x.name) : [];
  const chip = (kind, item) => `<span class="qs-auto-chip is-${kind === 'skill' ? 'skill' : 'second'}">${ic(kind, 12)}<span>${esc(item.name)}</span><button type="button" class="qs-auto-x" data-act="qs-chip-drop" data-kind="${kind}" data-id="${esc(item.id)}" aria-label="Remove ${esc(item.name)}" title="Remove">${ic('x', 11)}</button></span>`;
  const clearable = chosenS.length > 0 || chosenC.length > 0;
  const html = wfChip
    + mine
    + chosenS.map(s => chip('skill', s)).join('')
    + chosenC.map(x => chip('challenger', x)).join('')
    + (clearable ? '<button type="button" class="qs-auto-clear" data-act="qs-auto-clear" title="Remove hand-picked Skills and Challengers">Clear</button>' : '');
  place(html, (chosenS.length + chosenC.length) > 1);
}
function qsResetAutoState({ clearPa = false } = {}) {
  QS.wfOverride = null;
  QS.draftGen++;
  if (typeof dismissToast === 'function') dismissToast('qs-clear');
  if (clearPa && typeof PA !== 'undefined') PA.newOff = false;
}
function qsClearProjectAuto() {
  QS.draftGen++;
  if (typeof dismissToast === 'function') dismissToast('qs-clear');
}
ACT['qs-wf-toggle'] = () => {
  if (typeof WF !== 'undefined' && WF.rules?.enabled === false) {
    if (typeof toast === 'function') {
      const act = typeof openSettings === 'function'
        ? { label:'Open Settings', tag:'wf-off', fn:() => openSettings('workflows') }
        : undefined;
      toast('Workflows are turned off in Settings.', act);
    }
    return;
  }
  const next = !qsWorkflowsOn();
  QS.wfOverride = next;
  const c = comp(QS_KEY);
  c.flags.workflows = next;
  if (!next && c?.flags?.workflow) delete c.flags.workflow;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  qsPaintAutoStrip();
  if (QS.addOpen && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel($('#qsRoot .composer'), { force:true });
};
ACT['qs-wf-clear'] = () => {
  const c = comp(QS_KEY);
  if (c?.flags?.workflow) delete c.flags.workflow;
  const enabled = typeof WF === 'undefined' || !WF.rules || WF.rules.enabled !== false;
  QS.wfOverride = enabled ? true : null;
  if (enabled) c.flags.workflows = true;
  else delete c.flags.workflows;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  qsPaintAutoStrip();
  if (QS.addOpen && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel($('#qsRoot .composer'), { force:true });
};
ACT['qs-wf-pick'] = el => {
  const form = $('#qsRoot .composer');
  if ($('#qsAdd') && typeof qsSetAddOpen === 'function') {
    qsSetAddOpen(true, { tab:'workflows', focus:false });
  } else if (form && typeof openWorkflowMenu === 'function') {
    void openWorkflowMenu(el, form);
  }
};
ACT['qs-chip-drop'] = el => {
  const kind = el.dataset.kind, id = el.dataset.id;
  if (!kind || !id) return;
  const c = comp(QS_KEY);
  if (kind === 'skill') {
    const next = (Array.isArray(c?.flags?.skills) ? c.flags.skills : []).filter(x => x.id !== id);
    if (typeof setBoxSkills === 'function') setBoxSkills(QS_KEY, next);
    else { if (next.length) c.flags.skills = next; else delete c.flags.skills; qsPaintAutoStrip(); }
  } else if (kind === 'challenger') {
    const next = (Array.isArray(c?.flags?.challengers) ? c.flags.challengers : []).filter(x => x.id !== id);
    if (typeof setBoxChallengers === 'function') setBoxChallengers(QS_KEY, next);
    else { if (next.length) c.flags.challengers = next; else delete c.flags.challengers; qsPaintAutoStrip(); }
  }
};
// Clear removes hand-picked Skill and Challenger chips and leaves both toggles (Workflows and preferences) alone.
ACT['qs-auto-clear'] = () => {
  const c = comp(QS_KEY);
  const before = {
    skills: Array.isArray(c?.flags?.skills) ? [...c.flags.skills] : [],
    challengers: Array.isArray(c?.flags?.challengers) ? [...c.flags.challengers] : [],
  };
  if (!before.skills.length && !before.challengers.length) return;
  const gen = QS.draftGen;
  if (before.skills.length) {
    if (typeof setBoxSkills === 'function') setBoxSkills(QS_KEY, []);
    else delete c.flags.skills;
  }
  if (before.challengers.length) {
    if (typeof setBoxChallengers === 'function') setBoxChallengers(QS_KEY, []);
    else delete c.flags.challengers;
  }
  qsPaintAutoStrip();
  qsFocusInput();
  toast('Cleared for this task', { label:'Undo', tag:'qs-clear', fn:() => {
    if (QS.draftGen !== gen) return;
    if (before.skills.length) {
      if (typeof setBoxSkills === 'function') setBoxSkills(QS_KEY, before.skills);
      else c.flags.skills = before.skills;
    }
    if (before.challengers.length) {
      if (typeof setBoxChallengers === 'function') setBoxChallengers(QS_KEY, before.challengers);
      else c.flags.challengers = before.challengers;
    }
    qsPaintAutoStrip();
  } });
};

function refreshQuickStart() {
  const root = $('#qsRoot');
  if (!root) { if (QSMore.el) qsCloseMore(); return; }
  if (S.qsLaunch) return;
  root.classList.toggle('is-launching', Boolean(QS.sending));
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
  const c = comp(QS_KEY);
  window.CodeMapImpact?.syncTaskTargets?.(c,proj);
  // The words above the box follow the same schedule reference the rest of the page does.
  qsPaintRefers(root);
  const title = $('.qs-title', root);
  if (title && title.textContent !== qsTitle(c)) title.textContent = qsTitle(c);
  set('#qsProjectSlot', qsProjectPickerHTML());
  set('#qsBranchSlot', qsGitMenuHTML());
  set('#qsOrchSlot', qsModeControlHTML());
  set('#qsSendSlot', qsEndHTML(c));
  if (typeof paPaintNew === 'function') paPaintNew();
  const input = $('.qs-input', root);
  const hint = (c.flags?.make && typeof makeHint === 'function' && makeHint(c)) || qsPlaceholder(c);
  const placeholder = typeof linesT === 'function' ? linesT(hint) : hint;
  if (input && input.placeholder !== placeholder) {
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
  }
  if (typeof quickLineBrowserHeadHTML === 'function') set('#qsBrowserSlot', quickLineBrowserHeadHTML());
  qsSyncAddShells(root);
  if (QS.addOpen) qsRefreshAddPanel($('.composer', root));
  qsPaintAutoStrip();
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(root);
  if (typeof orchFitAgent === 'function') orchFitAgent(root);
}

function qsFocusInput(ta = $('#qsRoot .qs-input')) {
  if (!ta) return;
  if (typeof focusComposerInput === 'function') { focusComposerInput(ta); return; }
  const c = comp(QS_KEY);
  const saved = c?.caret && typeof c.caret.start === 'number' && typeof c.caret.end === 'number' ? { ...c.caret } : null;
  ta.focus();
  const len = ta.value.length;
  if (len > 0) {
    if (saved) {
      const start = Math.max(0, Math.min(len, saved.start));
      const end = Math.max(0, Math.min(len, saved.end));
      try { ta.setSelectionRange?.(start, end, saved.dir || 'none'); } catch {}
      if (typeof saved.top === 'number') ta.scrollTop = saved.top;
    } else {
      try { ta.setSelectionRange?.(len, len); } catch {}
      ta.scrollTop = ta.scrollHeight;
    }
  }
  if (ta.dataset) ta.dataset.caretReady = '1';
}

function mountQuickStart() {
  const root = $('#qsRoot');
  if (!root) return;
  wireComposers(root);
  refreshQuickStart();
  if (typeof mountPageBrowser === 'function') mountPageBrowser();
  const ta = $('.qs-input', root);
  if (ta && !EMBED) qsFocusInput(ta);
  // Pre-build the + panel and decode its top thumbnails while idle so the very first + click animates at 60fps.
  const warm = () => qsWarmAddPanel();
  if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 220 });
  else setTimeout(warm, 70);
}

function renderQuickStart(view) {
  if (!S.quickStart || HOSTED) return false;
  qsEnsureDefaultProject();
  document.body.classList.remove('is-full', 'on-line');
  unmountLine(); SHEET?.destroy(); SHEET = null;
  if (typeof unmountPageBrowser === 'function') unmountPageBrowser();
  refreshChrome();
  document.title = 'New · PenEcho';
  if (view.querySelector('.qs-page')) {
    QS.orchOn = qsReadOrchSaved();
    refreshQuickStart();
    return true;
  }
  // Mounting counts as opening #start: the remembered toggle comes back, and the job mode starts fresh.
  QS.orchOn = qsReadOrchSaved();
  QS.orchMode = 'start';
  const c = comp(QS_KEY);
  QS.addOpen = qsPickedWorkflow(c) !== 'create-workflow' && qsConsumeFirstVisitAddOpen();
  if (!qsHasDraft(c) && !c?.flags?.make?.kind) {
    qsResetAutoState({ clearPa:true });
  }
  qsCloseMore();
  view.innerHTML = quickStartHTML();
  view.scrollTop = 0;
  mountQuickStart();
  return true;
}
