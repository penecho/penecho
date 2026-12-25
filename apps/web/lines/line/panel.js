// The panel beside a Line: its head, menu, size and place.
// Where a Work ran and what its panel can open or copy: the agent's own conversation, the Work and Line files, the folder, the model.
function workPlace(l, s) {
  const who = s?.agent && s.agent !== 'you' ? s.agent : l.runAgent || l.agent, chat = who ? l.conversations?.[who] : l.conversation;
  // Both files by their full path, ready to paste into another agent or chat.
  const p = project(), root = p?.vault?.path || p?.docsPath || '';
  const full = rel => !rel || /^(?:\/|[A-Za-z]:[\\/])/.test(rel) || !root ? rel : `${root.replace(/[\\/]+$/, '')}/${rel}`;
  const workAbs = s.detail && root ? full(s.detail) : '';
  const lineAbs = l.topicAbsolutePath || (l.topicPath && root ? full(l.topicPath) : '');
  const refs = [workAbs && `Run file: ${workAbs}`, lineAbs && `Task file: ${lineAbs}`].filter(Boolean).join('\n');
  const model = typeof WORK_PRICING !== 'undefined' ? WORK_PRICING.modelOf(s) : '', effort = s.picked?.effort || s.selected?.effort || '';
  const accessLabels = { full:'Full access', reviewed:'Reviewed', folders:'Project folders' };
  const access = (s.selectedAccess || (['claude', 'codex', 'dsh'].includes(who) ? s.access : '')) && accessLabels[s.access || s.selectedAccess] || '';
  return { who, chat, full, refs, model, effort, access };
}
function workToolbarResultState(p, l, s, doc) {
  const ask = typeof workAsking === 'function' ? workAsking(l, s) : (s?.asking || (l?.asking && (!l.asking.step || l.asking.step === s?.id) ? l.asking : null));
  if (ask?.kind === 'tool' || s.state === 'todo') return { text:'', copying:{ words:'', paths:[] }, canCopy:false };
  const { pics, text, stopped } = resultParts(p, s, doc);
  if (s.state === 'off' && !text && !pics.length && !stopped && !(isWork(s) && stopWhyWords(s))) return { text:'', copying:{ words:'', paths:[] }, canCopy:false };
  const copying = workParts(p, l, s, doc);
  return { text, copying, canCopy:Boolean(copying.words || copying.paths.length) };
}
function workToolbarCopyHTML(l, s, copying, refs) {
  const { words, paths } = copying || { words:'', paths:[] };
  const apart = filesApart(paths), hasFiles = apart && paths.length > 0;
  const hasWords = Boolean(words), canCopyResult = hasWords || paths.length > 0;
  const hasRefs = Boolean(refs);
  // With nothing to copy but the file paths, those sit in More.
  if (!canCopyResult) return '';
  const filesText = hasFiles ? copiedLabel(paths) : '';
  const justCopied = hasFiles && hasWords && Boolean(copiedNow(l, s));
  const multi = hasRefs || (hasFiles && hasWords);
  if (!multi) {
    if (hasFiles && !hasWords) {
      return `<button type="button" class="lpp-tb-btn lpp-tb-copy-btn lp-copy-btn" data-act="copy-files" data-step="${esc(s.id)}" title="${esc(`Copy ${filesText}`)}" aria-label="${esc(`Copy ${filesText}`)}">${ic('clip', 13)}<span>Copy ${esc(filesText)}</span></button>`;
    }
    return `<button type="button" class="lpp-tb-btn lpp-tb-copy-btn lp-copy-btn" data-act="copy-step" data-step="${esc(s.id)}" title="Copy result" aria-label="Copy result">${ic('copy', 13)}<span>Copy</span></button>`;
  }
  const mainIsFiles = justCopied || (hasFiles && !hasWords);
  const mainAct = mainIsFiles ? 'copy-files' : 'copy-step';
  const mainIcon = mainIsFiles ? 'clip' : 'copy';
  const mainLabel = mainIsFiles ? `Copy ${filesText}` : 'Copy';
  const mainTip = mainIsFiles ? `Copy ${filesText}` : hasFiles ? 'Copy text' : 'Copy result';
  const menuAttrs = [
    'data-act="copy-menu"',
    `data-step="${esc(s.id)}"`,
    hasWords ? 'data-has-words="1"' : '',
    filesText ? `data-files="${esc(filesText)}"` : '',
    hasRefs ? `data-refs="${esc(refs)}"` : '',
    s.detail ? 'data-has-detail="1"' : '',
  ].filter(Boolean).join(' ');
  return `<span class="lpp-tb-copy-split${justCopied ? ' is-held' : ''}" data-copy-split="${esc(s.id)}"><button type="button" class="lpp-tb-copy-main lp-copy-btn" data-act="${mainAct}" data-step="${esc(s.id)}" title="${esc(mainTip)}" aria-label="${esc(mainTip)}">${ic(mainIcon, 13)}<span>${esc(mainLabel)}</span></button><button type="button" class="lpp-tb-copy-pick" ${menuAttrs} aria-haspopup="menu" aria-expanded="false" aria-label="More copy options" title="More copy options">${ic('down', 11)}</button></span>`;
}
// The header's Copy menu (workToolbarCopyHTML): the result, what it attached, and the file paths. Nothing is drawn when there is nothing to copy.
function panelHeadCopyHTML(p, l, s, doc) {
  const { copying } = workToolbarResultState(p, l, s, doc);
  return copying.words || copying.paths.length ? workToolbarCopyHTML(l, s, copying, workPlace(l, s).refs) : '';
}
// One labelled More menu holds what is not needed every time. Its rows are made when it opens (panelMoreItems), so they say what is true then.
function panelMoreButton(l, s) {
  const { chat } = workPlace(l, s);
  return `<button type="button" class="btn sm lpp-more" data-act="panel-more" data-line="${esc(l.id)}" data-step="${esc(s.id)}"${s.detail ? ` data-doc="${esc(s.detail)}"` : ''}${!HOSTED && (chat?.canOpen || chat?.opensApp) ? ' data-desktop="1"' : ''} aria-haspopup="menu" aria-expanded="false"><span>More</span>${ic('down', 12)}</button>`;
}
function panelMoreItems(p, l, s) {
  const { chat, full, refs } = workPlace(l, s);
  const doc = s.detail ? docById(s.detail, p) : null;
  const { text, copying } = workToolbarResultState(p, l, s, doc);
  const source = S.resultMode === 'source', locked = Boolean(l.archived || l.closed), items = [];
  const add = (act, item) => { if (!actOff(act)) items.push(item); };
  if (!locked) add('line-refer', { label:'Refer to this Run', icon:'refer', fn:() => ACT['line-refer']({ dataset:{ step:s.id } }) });
  if (!S.panelPopped && panelPopAllowed()) items.push({ label:'Larger view', icon:'expand', fn:() => setPanelPopped(true, { focus:true }) });
  // Accept marks it reviewed too; a Work that was not good is marked here.
  if (!locked && workVerdict(s) === 'bad' && canReview(s)) add('work-reviewed', { label:s.reviewed ? 'Mark as not reviewed' : 'Mark as reviewed', icon:'check', fn:() => ACT['work-reviewed']({ dataset:{ line:l.id, step:s.id } }) });
  if (text) items.push({ label:source ? 'Back to reading' : 'Markdown source', icon:'code', fn:() => ACT['result-mode']({ dataset:{ mode:source ? 'read' : 'source' } }) });
  if (s.detail) items.push({ label:'Open Run file', icon:'doc', fn:() => { const trigger = $('#lppHead [data-act="panel-more"]'); if (trigger) ACT['preview-work-file'](trigger); } });
  if (chat?.canOpen) add('open-desktop', { label:`Open in ${chat.app} desktop`, icon:'arrow', fn:() => ACT['open-desktop']({ dataset:{ line:l.id, agent:chat.agent, step:s.id } }) });
  else if (chat?.opensApp) add('open-desktop', { label:`Open ${chat.opensApp}`, icon:'arrow', fn:() => ACT['open-desktop']({ dataset:{ line:l.id, agent:chat.agent } }) });
  else if (chat?.terminal) add('copy-command', { label:'Copy CLI command', icon:'copy', fn:() => ACT['copy-command']({ dataset:{ command:chat.terminalFull || chat.terminal } }) });
  if (l.workdir) add('copy-path', { label:'Copy folder path', icon:'files', fn:() => ACT['copy-path']({ dataset:{ path:l.workdir } }) });
  // With a result to copy, the paths are in the Copy menu; with none, they are here.
  if (refs && !(copying.words || copying.paths.length)) items.push({ label:s.detail ? 'Copy Run and Task file paths' : 'Copy Task file path', icon:'copy', fn:() => ACT['copy-refs']({ dataset:{ refs } }) });
  // Below a rule, the two ways to be rid of a Work. Only a failed one can be discarded; any that is not running or waiting its turn can be
  // deleted, as the trash on its card does, and that is how a stopped one goes. Delete asks what goes, then asks once more (confirmDeleteNode).
  const gone = [];
  if (panelCanDiscard(l, s) && !actOff('discard-work')) gone.push({ label:'Discard this run', icon:'trash', cls:'is-danger', fn:() => ACT['discard-ask']({ dataset:{ step:s.id } }) });
  if (isWork(s) && s.state !== 'active' && !isQueued(l, s) && deletableHere(l, s) && !actOff('yours-drop')) gone.push({ label:'Delete this Run', icon:'trash', cls:'is-danger', fn:() => ACT['yours-drop']({ dataset:{ line:l.id, step:s.id } }) });
  if (gone.length) items.push({ sep:true }, ...gone);
  return items;
}
ACT['panel-more'] = el => {
  if ($('#menu.panel-more-menu')) { closeMenu(); return; }
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = l && lineStation(l, el.dataset.step); if (!l || !s) return;
  const resolveAnchor = () => { const target = $('#lppHead [data-act="panel-more"]', $('#lpPanel') || document); return target && menuAnchorRect(target) ? target : null; };
  openMenu(el, panelMoreItems(p, l, s), { align:'right', className:'panel-more-menu', resolveAnchor });
};
// The header: who and what the Work is, then Stop while it works, Copy, More and Close. A stopped Work keeps its ways on in the Result, not up here.
function translatePanelPart(el) {
  if (el && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el);
}
function syncPanelHead(p, l, s, doc) {
  const head = $('#lppHead');
  if (!head || !s) return;
  const next = panelHead(l, s, doc);
  if (head.dataset.h === next) return;
  const focusAct = head.contains(document.activeElement) ? document.activeElement.dataset?.act : '';
  head.dataset.h = next;
  head.innerHTML = next;
  translatePanelPart(head);
  if (focusAct) $(`[data-act="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(focusAct) : focusAct}"]`, head)?.focus({ preventScroll:true });
}
function panelExpandButton() {
  const on = Boolean(S.panelPopped);
  const label = on ? 'Back to side panel' : 'Larger view';
  return `<button type="button" class="icon-btn lpp-expand" data-act="panel-pop" aria-pressed="${on}" aria-label="${label}" title="${label}">${ic(on ? 'collapse' : 'expand', 16)}</button>`;
}
function ensurePanelBackdrop(page = $('#linePage')) {
  if (!page) return null;
  let back = $('#lpPanelBackdrop', page);
  if (!back) {
    back = document.createElement('div');
    back.className = 'lp-panel-backdrop';
    back.id = 'lpPanelBackdrop';
    back.hidden = true;
    const panel = $('#lpPanel', page);
    if (panel) page.insertBefore(back, panel); else page.append(back);
  }
  if (!back.dataset.bound) {
    back.dataset.bound = '1';
    let hadMenuOnDown = false;
    back.addEventListener('pointerdown', () => { hadMenuOnDown = typeof $ === 'function' && Boolean($('#menu')); }, true);
    back.addEventListener('click', e => {
      if (e.target !== back) return;
      if (hadMenuOnDown) { hadMenuOnDown = false; return; }
      if (S.panelPopped) setPanelPopped(false, { focus:true });
      else ACT['panel-close']();
    });
  }
  return back;
}
// The window's top bar must not take the clicks meant for the large panel (lines/frame.css).
const markPoppedPanel = on => document.body?.classList.toggle('has-popped-panel', on);
function syncPanelPop() {
  const page = $('#linePage'), panel = $('#lpPanel');
  if (!page || !panel) { S.panelPopped = false; markPoppedPanel(false); return false; }
  const head = $('#lppHead', panel);
  const allowed = Boolean(S.lineSel && head && !panel.hidden && panelPopAllowed(page));
  if (!allowed) S.panelPopped = false;
  const on = Boolean(S.panelPopped);
  const sheet = Boolean(!panel.hidden && S.lineSel && S.resultPanelOrigin?.line === S.route?.line && innerWidth <= 860);
  page.classList.toggle('panel-popped', on);
  panel.classList.toggle('is-popped', on);
  markPoppedPanel(on);
  page.classList.toggle('has-result-sheet', sheet);
  panel.classList.toggle('is-result-sheet', sheet);
  for (const id of ['lpHead', 'lpSide', 'lpScroll', 'lpBrief', 'lpBrowser']) {
    $(`#${id}`, page)?.toggleAttribute('inert', sheet);
  }
  if (on || sheet) {
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
  } else {
    panel.removeAttribute('role');
    panel.removeAttribute('aria-modal');
  }
  const back = on || sheet ? ensurePanelBackdrop(page) : $('#lpPanelBackdrop', page);
  if (back) back.hidden = !(on || sheet);
  const btn = $('[data-act="panel-pop"]', panel);
  if (btn) {
    const label = on ? 'Back to side panel' : 'Larger view';
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', label);
    btn.title = label;
    const holder = document.createElement('span');
    holder.innerHTML = ic(on ? 'collapse' : 'expand', 16);
    const svg = $('svg', btn), nextSvg = holder.firstElementChild;
    if (svg && nextSvg) svg.replaceWith(nextSvg);
    else if (!svg && nextSvg) btn.append(nextSvg);
  }
  return on;
}
function setPanelPopped(next, { focus = false } = {}) {
  const page = $('#linePage');
  const allowed = panelPopAllowed(page);
  const want = Boolean(next) && Boolean(S.lineSel) && Boolean($('#lppHead')) && !$('#lpPanel')?.hidden && allowed;
  const changed = Boolean(S.panelPopped) !== want;
  S.panelPopped = want;
  syncPanelPop();
  if (changed) {
    const p = typeof project === 'function' ? project() : null;
    const l = p && typeof lineById === 'function' ? lineById(p, S.route?.line) : null;
    const s = l && S.lineSel ? (typeof stationById === 'function' ? stationById(l, S.lineSel.id) : S.lineSel) : null;
    const head = $('#lppHead');
    if (head && l && s) syncPanelHead(p, l, s);
    if (s && $('#lppRows') && typeof paintRows === 'function') paintRows(p, l, s);
  }
  if (focus && allowed) ($('#lpPanel [data-act="panel-pop"]') || $('#lpPanel [data-act="panel-more"]'))?.focus({ preventScroll:true });
}
function panelHead(l, s, doc) {
  if (isOrchReview(s)) return orchReviewPanelHead(l, s);
  if (s.kind === 'meeting' && typeof meetingPanelHead === 'function') return meetingPanelHead(l, s);
  const p = typeof project === 'function' ? project() : null, work = panelUsesWorkBody(s) && isWork(s);
  if (doc === undefined) doc = s.detail && typeof docById === 'function' ? docById(s.detail, p) : null;
  const queued = isQueued(l, s), limit = isWork(s) && stopWhyOf(s) === 'limit';
  const chip = s.finished && s.state === 'wait' ? 'ready' : s.state === 'active' ? 'working' : s.state === 'done' ? 'landed' : limit || s.state === 'wait' ? 'wait' : s.state === 'error' ? 'error' : s.state === 'off' ? 'off' : 'todo';
  const text = s.finished && s.state === 'wait' ? 'Finished' : limit ? 'Usage limit' : queued ? 'Queued' : s.state === 'off' ? (s.off === 'stopped' ? 'Stopped' : offText(s)) : { done:'Done', active:'Working', wait:'Needs you', error:'Stopped', todo:'Not started' }[s.state];
  // How a stopped Work ended is said once, in the card above its result, where Continue and Carry on with are; the header only says its state.
  const stateChip = isEnd(s) ? '' : `<span class="chip c-${chip}">${esc(text)}</span>`;
  const stepWf = workflowForStep(l, s?.id);
  const wfSteps = Array.isArray(stepWf?.steps) ? stepWf.steps : [];
  const wfStepIdx = wfSteps.findIndex(st => workflowStepHasWork(st, s.id));
  const wfStep = wfStepIdx >= 0 ? wfSteps[wfStepIdx] : null;
  const wfTotal = wfStep && typeof lnWorkedDuration === 'function' ? lnWorkedDuration({ workflow:stepWf }, null, l) : '';
  const wfKicker = wfStep ? `<div class="lpp-wf-k">${esc(`${stepWf.name || stepWf.id} · Step ${wfStepIdx + 1} of ${wfSteps.length}${wfTotal ? ` · Total ${wfTotal}` : ''}`)}</div>` : '';
  const headingText = s.toReview && s.kind === 'merge' ? 'Merge' : wfStep ? (wfStep.name || stepLabel(s)) : stepLabel(s);
  const who = s.agent && s.agent !== 'you' ? agentInfo(s.agent).name : '';
  const whoTip = who ? workAgentTip(s, who, s.agent) : '';
  const titleMain = `<h2>${esc(headingText)}</h2>${stateChip}${who ? `<span class="lpp-who"${whoTip ? ` title="${esc(whoTip)}"` : ''}>${av(s.agent, 20, whoTip || undefined)}<span class="lpp-who-name">${esc(who)}</span></span>` : ''}${s.took && !isEnd(s) ? `<time>${esc(s.took)}</time>` : ''}${ratingBadge(s)}${orchRatingBadge(s)}`;
  const close = `<button type="button" class="icon-btn" data-act="panel-close" aria-label="Close">${ic('x', 18)}</button>`;
  let tools;
  if (work) {
    // Who did it and what it is. Workflow steps surface their eyebrow above the step title; non-workflow Works keep the single compact row.
    const face = who ? `<span class="lpp-face" title="${esc(whoTip || who)}">${av(s.agent, 22, whoTip || who)}</span>` : '';
    const stop = canStopWork(l, s) ? `<button type="button" class="btn sm lpp-stop" data-act="work-stop" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="Stop this Run">${ic('stop', 14)}Stop</button>` : '';
    const headTitle = wfKicker
      ? `<div class="lpp-title has-wf-k">${wfKicker}<div class="lpp-title-row">${face}<h2>${esc(headingText)}</h2><span class="lpp-vh">${stateChip}</span></div></div>`
      : `<div class="lpp-title">${face}<h2>${esc(headingText)}</h2><span class="lpp-vh">${stateChip}</span></div>`;
    return `${headTitle}
    <div class="lpp-tools">${stop}${panelHeadCopyHTML(p, l, s, doc)}${panelMoreButton(l, s)}${S.panelPopped ? panelExpandButton() : ''}${close}</div>`;
  } else {
    // A merge, a delivery or a finished Line has no result to copy: its own acts stay beside Larger view and Close.
    const target = followedStopTarget(l, s), running = l.stations.find(x => isWork(x) && x.state === 'active');
    const queuedActs = queued ? `${startQueuedButton(l, s)}${unqueueButton(l, s, running)}` : '';
    const { resume, carry } = panelStatusActs(l, s);
    const discard = panelCanDiscard(l, s) ? `<button type="button" class="btn sm" data-act="discard-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}">Discard</button>` : '';
    tools = `${resume}${carry}${target ? followedStopButton(l, s, target) : ''}${reviewMark(l, s)}${queuedActs}${discard}${panelExpandButton()}${close}`;
  }
  return `<div class="lpp-title${wfKicker ? ' has-wf-k' : ''}">${wfKicker ? `${wfKicker}<div class="lpp-title-row">${titleMain}</div>` : titleMain}</div>
    <div class="lpp-tools">${tools}</div>`;
}
// Beside the tabs: how long it took, and a workflow's previous and next step.
function panelWfNavControls(l, s) {
  const stepWf = workflowForStep(l, s?.id);
  const steps = Array.isArray(stepWf?.steps) ? stepWf.steps : [], at = steps.findIndex(st => workflowStepHasWork(st, s.id)), step = steps[at];
  const inspectable = st => {
    const station = st?.workId ? stationById(l, st.workId) : null;
    return Boolean(station && station.state !== 'todo' && st.state !== 'skipped');
  };
  const nav = step && steps.length > 1 ? `<nav class="lpp-wf-nav" aria-label="Workflow steps">${[
    ['prev', 'left', 'Previous step', steps.slice(0, at).findLast(inspectable)],
    ['next', 'right', 'Next step', steps.slice(at + 1).find(inspectable)],
  ].map(([act, icon, label, target]) => `<button type="button" class="icon-btn" data-act="panel-work-${act}" ${target ? `data-step="${esc(target.workId)}"` : 'disabled'} aria-label="${label}" title="${label}">${ic(icon, 15)}</button>`).join('')}</nav>` : '';
  return { steps, at, step, inspectable, nav };
}
function panelStepNavHTML(l, s, { omitNav = false } = {}) {
  const { step, nav } = panelWfNavControls(l, s);
  const took = step && Number.isFinite(step.durationMs) && typeof wfFormatDuration === 'function' ? wfFormatDuration(step.durationMs, s.took) : s.took;
  const time = took && s.state !== 'active' && s.state !== 'todo' ? `<time>${esc(took)}</time>` : '';
  const shownNav = omitNav ? '' : nav;
  return time || shownNav ? `<span class="lpp-tabs-end">${time}${shownNav}</span>` : '';
}
function panelWfSwitcherHTML(l, s) {
  const { steps, step, inspectable, nav } = panelWfNavControls(l, s);
  if (!step || steps.length <= 1) return '';
  const options = steps.map((st, idx) => {
    if (!inspectable(st)) return '';
    const station = stationById(l, st.workId);
    const agId = st.agentId || station?.agent || '';
    const agName = (st.agent && st.agent !== agId) ? st.agent : (station?.ranWith || station?.savedAgent || (agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || st.agent || '');
    const agShort = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, station).name || agName) : agName;
    const dur = typeof wfStepDurationText === 'function' ? wfStepDurationText(st, station) : (station?.took || '');
    const meta = [agShort, dur].filter(Boolean).join(' · ');
    const label = `Step ${idx + 1}: ${st.name || st.id || `Step ${idx + 1}`}${meta ? ` (${meta})` : ''}`;
    return `<option value="${esc(st.workId)}"${st.workId === s.id ? ' selected' : ''}>${esc(label)}</option>`;
  }).filter(Boolean);
  if (!options.length) return '';
  return `<div class="lpp-wf-bar"><select class="lpp-wf-sel" data-act="panel-wf-select" data-line="${esc(l.id)}" aria-label="Switch workflow step">${options.join('')}</select>${nav}</div>`;
}
const panelCanDiscard = (l, s) => isWork(s) && s.state === 'error' && !l.archived && !l.closed;
// A button penecho.ai does not draw (hosted.js) is no row in a menu either.
const actOff = act => typeof actHidden === 'function' && actHidden(act);
// The Work panel body that shows a result (not a merge, a delivery or a finished Line).
function panelUsesWorkBody(s) {
  if (!s || isOrchReview(s) || s.kind === 'meeting') return false;
  if (s.kind === 'merge' && (s.state === 'wait' || (s.state === 'done' && !s.finished))) return false;
  return !(s.kind === 'deliver' || s.finished);
}
function panelStatusActs(l, s) {
  const resume = continueButton(l, s);
  const carry = typeof carryWork === 'function' && carryWork(l) === s ? (resume ? carryButton(l, s).replace(' primary', '') : carryButton(l, s)) : '';
  return { resume, carry };
}
// Stopped, failed, or done with something to do next: the card replaces the header chip.
function panelStatusCardOn(l, s) {
  if (!isWork(s) || !panelUsesWorkBody(s) || isReviewWork(s)) return false;
  if (s.state === 'off' || s.state === 'error' || s.sandboxFailed) return true;
  if (s.state !== 'done') return false;
  const { resume, carry } = panelStatusActs(l, s);
  return Boolean(resume || carry);
}
function panelStatusCardHTML(l, s, raw = '') {
  if (!panelStatusCardOn(l, s)) return '';
  return recoveryCardHTML(l, s, raw);
}
// One card says how a Work ended and holds the ways on, only those that apply: an error, a usage limit, a sandbox that would not start,
// or you stopping it. Done with something to do next is the same card, green. Every button is one the Line already had.
const SANDBOX_TITLE = 'Codex could not start its sandbox in this folder';
const SANDBOX_WORDS = "Its commands did not run. Set this agent's Access to Full access, then send again.";
function recoveryKind(s) {
  if (s.sandboxFailed) return 'sandbox';
  if (s.state === 'done') return 'done';
  const why = stopWhyOf(s);
  return why === 'limit' ? 'limit' : why === 'error' ? 'error' : s.off === 'discarded' ? 'discarded' : 'stopped';
}
function recoveryRawHTML(raw) {
  raw = String(raw || '').trim();
  if (!raw) return '';
  // One short line reads in place; a long message or a trace folds into one control that also copies it.
  if (raw.length <= 180 && !raw.includes('\n')) return `<p class="lpp-status-raw">${esc(raw)}</p>`;
  return `<details class="lpp-status-more"><summary>Error details${ic('down', 12)}</summary><pre>${esc(raw)}</pre><button type="button" class="btn sm" data-act="copy-error">${ic('copy', 13)}Copy error</button></details>`;
}
function recoveryActsHTML(l, s, kind) {
  const make = {
    settings:primary => `<button type="button" class="btn sm${primary ? ' primary' : ''}" data-act="sandbox-settings" data-id="${esc(s.savedAgentId || '')}">${ic('gear', 14)}Open Settings</button>`,
    resume:primary => continueButton(l, s, `btn sm${primary ? ' primary' : ''}`),
    carry:primary => (typeof carryWork === 'function' && carryWork(l) === s ? carryButton(l, s).replace('btn sm primary', primary ? 'btn sm primary' : 'btn sm') : ''),
    resend:() => (typeof resendWork === 'function' && resendWork(l) === s ? resendButton(l, s) : ''),
  };
  const order = kind === 'sandbox' ? ['settings', 'resend', 'carry'] : kind === 'limit' ? ['carry', 'resume', 'resend'] : kind === 'done' ? ['resume'] : ['resume', 'carry', 'resend'];
  const keys = order.filter(key => make[key](false));
  return keys.map((key, i) => make[key](i === 0)).join('');
}
function recoveryDiscardHTML(l, s) {
  if (!panelCanDiscard(l, s) || actOff('discard-work')) return '';
  const line = esc(l.id), step = esc(s.id);
  if (S.discardAsk === s.id) return `<span class="lpp-discard-ask" role="group" aria-label="Discard this run?"><span>Discard this run?</span><button type="button" class="btn sm danger" data-act="discard-work" data-line="${line}" data-step="${step}">Discard</button><button type="button" class="btn sm" data-act="discard-cancel" data-step="${step}">Cancel</button></span>`;
  return `<button type="button" class="btn sm lpp-discard" data-act="discard-ask" data-step="${step}">Discard</button>`;
}
function recoveryCardHTML(l, s, raw = '') {
  const kind = recoveryKind(s), done = kind === 'done';
  const title = kind === 'sandbox' ? SANDBOX_TITLE : done ? 'Done' : kind === 'discarded' ? 'Discarded' : stopWhyWords(s) || (kind === 'stopped' ? 'You stopped it' : offText(s) || 'Stopped');
  const acts = recoveryActsHTML(l, s, kind), discard = recoveryDiscardHTML(l, s);
  // The limit's words offer only what is there: another agent, if one can carry on, and Continue once it resets.
  const note = kind === 'sandbox' ? SANDBOX_WORDS : kind === 'limit' ? (acts.includes('lp-carry') ? 'Carry on with another agent, or continue once the limit resets.' : 'Continue once the limit resets.') : '';
  // The sandbox words already say what the error line would.
  const details = kind === 'sandbox' && /sandbox/i.test(raw) ? '' : recoveryRawHTML(raw);
  const alert = kind === 'error' || kind === 'sandbox' || kind === 'limit';
  const icon = done ? 'check' : kind === 'limit' ? 'pause' : alert ? 'hint' : 'stop';
  return `<section class="lpp-status is-${kind}" role="${alert ? 'alert' : 'status'}" data-recovery="${kind}"><div class="lpp-status-t">${ic(icon, 16)}<strong>${esc(title)}</strong></div>${note ? `<p class="lpp-status-note">${esc(note)}</p>` : ''}${details}${acts || discard ? `<div class="lpp-status-acts">${acts}${discard ? `<span class="lpp-status-push"></span>${discard}` : ''}</div>` : ''}</section>`;
}
// A Work waiting for the one running: it starts when that Work ends, or now beside it (PE-558). Both ways are the ones it always had.
function queuedCardHTML(l, s) {
  if (!isQueued(l, s)) return '';
  const running = l.stations.find(x => isWork(x) && x.state === 'active'), who = running?.agent ? agentInfo(running.agent).name : '';
  const acts = `${startQueuedButton(l, s)}${unqueueButton(l, s, running)}`;
  return `<section class="lpp-queued" aria-label="Queued"><div class="lpp-queued-t">${ic('repeat', 16)}<strong>${who ? `Queued behind ${esc(who)}` : 'Queued'}</strong></div><p>It starts when the active Run ends. Start now runs both at once.</p><div class="lpp-status-acts">${acts}</div></section>`;
}
// Explain the selection recorded at launch. Never infer a historical choice
// from today's preset names or workflow settings.
function agentReason(l, s) {
  if (!s.agent || s.agent === 'you' || s.state === 'todo') return '';
  const zh = typeof linesIsZh === 'function' && linesIsZh();
  const say = (en, cn) => zh ? cn : en;
  if (s.insteadOf) return say('Switched from ', '已切换 Agent，原选择为 ') + s.insteadOf;
  if (s.agentAutoWhy) return say('Autopilot chose this agent — ', '自动选择依据为 ') + s.agentAutoWhy;
  const source = s.agentSourceWork && stationById(l, s.agentSourceWork);
  const n = /^work-(\d+)$/.exec(s.agentSourceWork || '')?.[1];
  const step = source && workflowForStep(l, source.id)?.step1WorkId === source.id;
  const from = n ? 'Run ' + n : say('the previous run', '上次运行');
  const reason = s.agentSelection || (s.autopilot ? 'auto' : s.workflowStep ? 'workflow' : '');
  switch (reason) {
    case 'manual': return say('You chose this agent for this request. It keeps Step 1 when a workflow runs.', '你为本次请求指定了 Agent。如使用工作流，由它执行第一步。');
    case 'inherited': return step ? say('Reused ' + from + ' because it ran Step 1 of the previous workflow.', '沿用上次工作流第一步（' + from + '）的 Agent。') : say('Reused the agent and settings from ' + from + '.', '沿用 ' + from + ' 的 Agent 和设置。');
    case 'step': return say('The workflow specifies this agent for this step.', '工作流为这一步指定了该 Agent。');
    case 'role': return s.agentRole ? say('Chosen from the agents configured for the ' + s.agentRole + ' role.', '按工作流的「' + s.agentRole + '」角色配置选用。') : say('This agent was available in the role configured for this step.', '按这一步的角色配置，选用了可用的 Agent。');
    case 'index': return typeof linesT === 'function' ? linesT('Agent index for this kind') : 'Agent index for this kind';
    case 'load': return say('The preferred agent was busy, so a less busy agent in the same role took this step.', '首选 Agent 繁忙，改由同一角色中负载较低的 Agent 执行。');
    case 'continue': return say('This step continues an earlier run with its agent.', '这一步接续之前的运行，沿用原 Agent。');
    case 'same': return say('This step is configured to reuse the first agent.', '这一步设为沿用第一步的 Agent。');
    case 'first': return say('No higher-priority match was available, so the first agent was reused.', '没有可用的更高优先级匹配，沿用第一步的 Agent。');
    case 'review': return say('The workflow requested a separate reviewer for this step.', '工作流为这一步选择了独立审阅者。');
    case 'challenge': return say('This agent was assigned to check an earlier run.', '此 Agent 负责检查之前的运行。');
    case 'available': return say('This agent was available after applying the step’s selection rules.', '按步骤规则筛选后，此 Agent 可用。');
    case 'default': return say('No specific agent was assigned, so the default was used.', '未指定 Agent，使用默认设置。');
    case 'preset': return say('This run used the saved agent assigned to the task.', '使用任务已设置的 Agent 预设。');
    case 'auto': return say('Autopilot selected an available agent for this request.', '自动模式为本次请求选择了可用的 Agent。');
    case 'subtask': return say('The parent task assigned this agent.', '由父任务分配此 Agent。');
    case 'retry': return say('The previous attempt failed. This agent was selected for the retry.', '上次执行失败，选择此 Agent 重试。');
    case 'limit': return say('The previous agent reached its usage limit.', '上一位 Agent 的额度已用尽。');
    case 'workflow': return say('The workflow assigned this step to this agent.', '此 Agent 由工作流分配给当前步骤。');
    default: return say('The selection reason was not recorded for this run.', '这次运行未记录 Agent 选择原因。');
  }
}
function agentReasonHTML(l, s) {
  const why = agentReason(l, s);
  if (!why) return '';
  const label = typeof linesIsZh === 'function' && linesIsZh() ? '选择原因' : 'Why this agent';
  return `<p class="lpp-agent-reason" data-no-i18n><strong>${label}</strong> ${esc(why)}</p>`;
}
// ---- The Run tab of a Work panel ----
// What one run used and where: folder, branch, agent, model, access, tokens, session. Folder, branch and session are the computer's, so penecho.ai leaves them out.
function runInfoHTML(l, s) {
  const { who, chat, model, effort, access } = workPlace(l, s), rows = [];
  const row = (label, value, where = false) => { if (value) rows.push(`<span class="lpp-run-k${where ? ' lpp-run-where' : ''}">${esc(label)}</span><span class="lpp-run-v${where ? ' lpp-run-where' : ''}">${value}</span>`); };
  const copy = (act, key, value, label) => `<button type="button" class="lpp-run-copy" data-act="${act}" data-${key}="${esc(value)}" aria-label="${esc(label)}">${ic('copy', 12)}<span>Copy</span></button>`;
  row('Folder', l.workdir ? `<code title="${esc(l.workdir)}">${esc(shortPath(l.workdir))}</code>${copy('copy-path', 'path', l.workdir, 'Copy folder path')}` : '', true);
  row('Branch', l.branch ? `<code title="${esc(l.branch)}">${esc(l.branch)}</code>` : '', true);
  row('Agent', who && who !== 'you' ? `<span>${esc(agentInfo(who).name)}</span>` : '');
  const how = [model && `<code title="${esc(model)}">${esc(model)}</code>`, effort && `<span>${esc(effort)} effort</span>`].filter(Boolean).join('<span class="lpp-run-dot" aria-hidden="true">·</span>');
  row('Model', who && who !== 'you' ? how || '<span>Not recorded</span>' : '');
  row('Access', access ? `<span>${esc(access)}</span>` : '');
  row('Tokens', typeof tokenWorkHTML === 'function' ? tokenWorkHTML(s, l.id) : '');
  const command = chat?.terminalFull || chat?.terminal || '';
  row('Session', command ? `<code title="${esc(command)}">${esc(chat.terminal || command)}</code>${copy('copy-command', 'command', command, 'Copy this command')}` : '', true);
  return rows.length ? agentReasonHTML(l, s) + rows.join('') : '<p class="muted lpp-empty">Nothing was recorded for this run.</p>';
}
const panelFootTopHTML = (p, l, s) => panelVerdictHTML(p, l, s);
// Repaint a part of the panel and give the keyboard back to the same control, found by what it does.
function keepFocusIn(host, repaint) {
  const cur = document.activeElement, inside = cur && cur !== document.body && host.contains(cur);
  const esc1 = v => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v);
  const key = !inside ? '' : cur.dataset?.act ? `[data-act="${cur.dataset.act}"]${cur.dataset.rating ? `[data-rating="${cur.dataset.rating}"]` : ''}` : cur.id ? `#${esc1(cur.id)}` : cur.classList?.[0] ? `.${esc1(cur.classList[0])}` : '';
  repaint();
  // Accept turns into Undo, and back: with the same control gone, the first one there has the keyboard.
  if (key) (host.querySelector(key) || host.querySelector('button'))?.focus?.({ preventScroll:true });
}
// The footer follows each refresh. What you are typing in the note is never replaced under you.
function syncPanelFoot(p, l, s) {
  if (!s || !isWork(s) || !panelUsesWorkBody(s)) return;
  const top = $('#lppVerdict');
  if (top) {
    const next = panelFootTopHTML(p, l, s), cur = document.activeElement;
    if (top.dataset.h !== next) {
      // What you are typing in the note is put back, with the caret, if a refresh draws the row again (a browser that does not focus a clicked button leaves the keyboard there).
      const typing = cur?.classList?.contains('rate-note-input') && top.contains(cur) ? { value:cur.value, from:cur.selectionStart, to:cur.selectionEnd } : null;
      keepFocusIn(top, () => { top.dataset.h = next; top.innerHTML = next; translatePanelPart(top); });
      const input = typing && $('.rate-note-input', top);
      if (input) {
        input.value = typing.value;
        input.focus?.({ preventScroll:true });
        try { input.setSelectionRange(typing.from, typing.to); } catch { /* A field without a caret has nothing to restore. */ }
      }
    }
  }
  const run = $('#lppRunInfo'), info = runInfoHTML(l, s);
  if (run && run.dataset.h !== info) { run.dataset.h = info; run.innerHTML = info; translatePanelPart(run); }
}
// ---- Result | Steps | Challengers / Skills / Sub-Lines | Impact map | Run: one kind at a time ----
// A Work at work opens on its steps and turns to the Result when it ends or asks you something; the tab you choose stays.
const PANEL_TABS = ['result', 'steps', 'challengers', 'skills', 'sublines', 'impact', 'run'];
const panelAsks = (l, s) => Boolean(typeof workAsking === 'function' && workAsking(l, s)) || Boolean(typeof workWaitingReply === 'function' && workWaitingReply(l, s));
function panelTabNow(l, s, m, mem) {
  if (s.state === 'todo') return 'result';
  let want = mem?.tab || '';
  if (want === 'helpers') want = m?.hasChallengers ? 'challengers' : m?.hasSkills ? 'skills' : m?.hasSubLines ? 'sublines' : 'result';
  if (want === 'challengers') return m?.hasChallengers ? 'challengers' : 'result';
  if (want === 'skills') return m?.hasSkills ? 'skills' : 'result';
  if (want === 'sublines') return m?.hasSubLines ? 'sublines' : 'result';
  if (want === 'impact') return 'result';
  if (PANEL_TABS.includes(want)) return want;
  return s.state === 'active' && !panelAsks(l, s) ? 'steps' : 'result';
}
// ---- Helpers: what helped a workflow step and how ----
// Only what was recorded. A Skill was given, and the agent may have said what it changed (its hidden `helper` line); a Challenger's findings
// are read from its result, and where each went is what the next steps did. Nothing here is a score or a guess.
const wfHelperMem = (l, s) => LINE_LIFE.wfHelperTab.get(`${l.id}:${s.id}`) || {};
function wfStepVerdictOf(st) {
  return st?.review?.verdict || st?.helpers?.verdict || null;
}
function wfStepFindingsOf(st) {
  const list = st?.review?.findings || st?.helpers?.findings;
  return Array.isArray(list) ? list : [];
}
