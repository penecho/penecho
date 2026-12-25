// The menus of a Line.
// Dialogs keep input and destructive confirmation separate from the menu action.
function lineDialog(l, mode, anchor, p = project()) {
  const deleting = mode === 'delete', dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'lineCommandTitle');
  dialog.innerHTML = `<form><h2 id="lineCommandTitle">${deleting ? 'Delete task?' : 'Rename task'}</h2>${deleting ? `<p><strong>${esc(l.title)}</strong> will leave this project’s Tasks. It stays in Deleted for 7 days, where you can restore it.</p><p>Code, Git branches, agent conversations, Run details and attachments stay where they are.</p>` : `<label for="lineTitleInput">Title</label><input id="lineTitleInput" name="title" maxlength="160" required value="${esc(l.title)}" autocomplete="off">`}<p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn ${deleting ? 'danger' : 'primary'}">${deleting ? 'Delete task' : 'Save title'}</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (anchor?.isConnected) anchor.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault(); const submit = $('button[type="submit"]', dialog); submit.disabled = true;
    try {
      const result = await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.id)}/${mode}`, { method:'POST', body:deleting ? { confirm:l.id, baseHash:l.topicHash } : { title:$('input', dialog).value, baseHash:l.topicHash } });
      dialog.close();
      await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined });
      if (deleting && S.cur === p.id) { S.plan = S.plan.filter(x => x.from !== l.id); if (S.route.line === l.id) go({ view:'home' }); else refreshAfterChange(); }
      else refreshAfterChange();
      if (deleting && !result.warning) toast('Task deleted', can('restore-line') ? { label:'Undo', fn:() => restoreLine(l.id, p) } : null); else if (result.warning) toast(result.warning);
    } catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = error.message; submit.disabled = false; }
  };
  dialog.showModal();
  if (deleting) $('[data-cancel]', dialog).focus(); else $('input', dialog).select();
}
async function toggleLinePin(p, l, button) {
  if (!l || l.archived || button?.getAttribute('aria-busy') === 'true') return;
  const on = !isPinned(p, l), focused = button && document.activeElement === button;
  button?.setAttribute('aria-busy', 'true');
  try {
    await pinLine(p, l, on);
    renderRail();
    if (S.cur === p.id && !EMBED?.rail) { if (S.route.view === 'home') Pano.update(); else refreshLine(); }
    if (focused && button.dataset.act === 'rail-line-menu') railLineMenuButton(p.id, l.id)?.focus({ preventScroll:true });
    else if (focused && button.dataset.act === 'rail-line-pin') railLineQuickButton(p.id, l.id, 'rail-line-pin')?.focus({ preventScroll:true });
    else if (focused && button.dataset.act === 'line-menu' && S.cur === p.id && S.route.line === l.id) $('.lp-line-menu')?.focus({ preventScroll:true });
    else if (focused && S.cur === p.id) $$('[data-act="line-pin"]').find(el => el.dataset.line === l.id)?.focus({ preventScroll:true });
  } catch (error) { toast(error.message); }
  finally { button?.removeAttribute('aria-busy'); }
}
ACT['line-pin'] = el => { const p = project(); return toggleLinePin(p, lineById(p, el.dataset.line), el); };
// Study or default: the page changes at once, then the choice is saved as yours (`page by: you`), so a Run that ends later keeps it.
// If saving fails the page goes back and says why.
function repaintLinePageType(p, l) {
  if (project() === p && S.route?.view === 'line' && S.route.line === l.id && typeof refreshLine === 'function') refreshLine();
  if (typeof lineBoxResetAll === 'function') lineBoxResetAll();
}
async function setLinePageType(p, l, on) {
  if (!p || !l || (typeof HOSTED !== 'undefined' && HOSTED?.read) || p.readOnly || l.archived) return;
  const was = { pageType:l.pageType || '', pageTypeBy:l.pageTypeBy || '' };
  const want = on ? 'study' : '';
  l.pageType = want; l.pageTypeBy = 'you';
  repaintLinePageType(p, l);
  try {
    await api(topicApi(p, l, 'page'), { method:'POST', body:{ type:on ? 'study' : 'default' } });
  } catch (error) {
    // A fresh state may have replaced the Line while saving: put back whichever copy still shows the failed choice.
    for (const x of new Set([l, lineById(p, l.id)].filter(Boolean))) {
      if ((x.pageType || '') === want) { x.pageType = was.pageType; x.pageTypeBy = was.pageTypeBy; }
    }
    repaintLinePageType(p, lineById(p, l.id) || l);
    toast(error?.message || 'Could not change the page type');
  }
}
function railLineRow(pid, id) {
  return $('#railList .rail-line[data-p="' + CSS.escape(pid) + '"][data-line="' + CSS.escape(id) + '"]');
}
function railLineMenuButton(pid, id) {
  return railLineRow(pid, id)?.parentElement?.querySelector('.rail-line-more') || null;
}
function railLineQuickButton(pid, id, act) {
  return railLineRow(pid, id)?.parentElement?.querySelector(`[data-act="${act}"]`) || null;
}
function railLineActionAnchor(pid, id, act) {
  if (act === 'rail-line-menu') return railLineMenuButton(pid, id);
  return railLineQuickButton(pid, id, act) || railLineRow(pid, id);
}
const railArchiveChecks = new Set();
// Resolve the owning project when an action needs its details. Opening a menu or using Pin never downloads a project.
function railLineRun(pid, id, fn, { archive = false, act = 'rail-line-menu' } = {}) {
  return async () => {
    const origin = S.route, key = railLineKey(pid, id);
    if (archive && railArchiveChecks.has(key)) return;
    try {
      let p = project(pid), l = p && lineById(p, id);
      if (pid !== S.cur || !l?.topicHash || p.partial === 'rail') {
        if (archive) railArchiveChecks.add(key);
        try { await loadState(pid, { force:true, needs:{ lines:[id] } }); }
        finally { if (archive) railArchiveChecks.delete(key); }
        p = project(pid); l = p && lineById(p, id);
      }
      if (p?.readOnly) { toast('This project is read only.'); return; }
      // A finished sub-Line is still listed, so its actions still work (PE-1894).
      if (!l || railLineHidden(l, shownState(l), null, !HOSTED && Boolean(l.orchestratedBy))) { renderRail(); return; }
      await fn(p, l, railLineActionAnchor(pid, id, act) || document.body, origin);
    } catch (error) { toast(error.message); }
  };
}
ACT['rail-line-pin'] = el => {
  const { p:pid, line:id } = el.dataset;
  if (!pid || !id || HOSTED?.read || isSaving(id)) return;
  return railLineRun(pid, id, (p, l, anchor) => {
    if (l.archived) return;
    return toggleLinePin(p, l, anchor);
  }, { act:'rail-line-pin' })();
};
ACT['rail-line-archive'] = el => {
  const { p:pid, line:id } = el.dataset;
  if (!pid || !id || HOSTED?.read || isSaving(id)) return;
  return railLineRun(pid, id, (p, l, anchor, origin) => archiveLine(l, anchor, false, p, origin), { act:'rail-line-archive', archive:true })();
};
function setLineUnreadState(p, id, unread) {
  if (!p || !id) return;
  if (unread) {
    if (typeof markLinesUnread === 'function') markLinesUnread(p, [id]);
  } else if (typeof markLinesRead === 'function') {
    markLinesRead(p, [id]);
  }
  if (typeof renderRail === 'function') renderRail();
  if (S.cur === p.id && !EMBED?.rail) {
    if (S.route.view === 'home') {
      if (typeof Pano?.update === 'function') Pano.update();
      if (typeof refreshDesk === 'function') refreshDesk();
    } else if (S.route.view === 'line' && typeof refreshLine === 'function') refreshLine();
  }
}
ACT['rail-line-menu'] = (el, { point = null } = {}) => {
  const item = el.closest?.('.rail-line-item');
  const row = item?.querySelector('.rail-line[data-line]') || (el.matches?.('.rail-line') ? el : el.previousElementSibling);
  if (!row?.dataset) return;
  const { p:pid, line:id } = row.dataset;
  if (HOSTED?.read || isSaving(id)) return;
  if (!point && currentMenuAnchor() === el && $('#menu')) { closeMenu(); return; }
  const summary = summaryOf(pid);
  if (!summary) return;
  const f = railPick(summary).byId.get(id);
  if (!f) return;
  const run = (fn, archive = false) => railLineRun(pid, id, fn, { archive });
  const canReviewFamily = (p, l) => {
    if (p.readOnly || !l?.orchestratorRef || allLines(p).some(x => x.id !== l.id && x.orchestratorRef === l.orchestratorRef)) return false;
    const plan = reviewTreePlan(p, l);
    return Boolean(plan.subs.length && plan.canOpen);
  };
  const owner = f.hasSubLines && project(pid);
  const targetProject = () => (pid === S.cur ? project() : project(pid)) || summary;
  const unreadNow = Boolean(f.unread || (typeof lineMarkedUnread === 'function' && lineMarkedUnread(pid, id)));
  const markSaving = Boolean(S.lineMarkSaving?.has(`${pid}:${id}`));
  const reviewItem = !f.running && !f.canReviewLine && f.canUnreviewLine
    ? { label:'Mark unreviewed', icon:'undo', disabled:markSaving, fn:run((p, l) => unmarkLineReviewed(p, l)) }
    : { label:'Mark reviewed', icon:'check', disabled:Boolean(f.running || !f.canReviewLine || markSaving), fn:run((p, l, current) => hasSubtasksToReview(p, l) ? openReviewTreePopover(current, p, l) : markLineReviewed(p, l)) };
  const show = (anchor, familyDisabled) => openMenu(anchor, [
    { label:'Rename', icon:'pen', fn:run((p, l, anchor) => lineDialog(l, 'rename', anchor, p)) },
    { label:f.pinned ? 'Unpin' : 'Pin', icon:'pin', fn:run((p, l, anchor) => isPinned(p, l) === f.pinned && toggleLinePin(p, l, anchor)) },
    { label:unreadNow ? 'Mark read' : 'Mark unread', icon:unreadNow ? 'eye' : 'unread', fn:() => setLineUnreadState(targetProject(), id, !unreadNow) },
    { label:'Archive', icon:'archive', fn:run((p, l, anchor, origin) => archiveLine(l, anchor, false, p, origin), true) },
    reviewItem,
    ...(f.hasSubLines ? [{ label:'Mark reviewed…', icon:'check', disabled:familyDisabled, fn:run((p, l, current) => {
      if (canReviewFamily(p, l)) openReviewTreePopover(current, p, l);
      else if (current.isConnected && document.activeElement === current && !$('#menu')) show(current, true);
    }) }] : []),
    { sep:true },
    { label:'Delete', icon:'trash', disabled:f.running, fn:run((p, l, anchor) => l.running ? toast('Wait for the Run to finish before deleting this Task.') : lineDialog(l, 'delete', anchor, p)) },
  ], { align:point ? 'left' : 'right', point, resolveAnchor:() => anchor.isConnected ? anchor : railLineMenuButton(pid, id) });
  show(point ? row : el, Boolean(owner && owner.partial !== 'rail' && !canReviewFamily(owner, lineById(owner, id))));
};
function copyLineReference(p, l) {
  const target = HOSTED && !HOSTED.shared
    ? `${location.origin}/lines/${encodeURIComponent(HOSTED.key)}#line/${encodeURIComponent(l.id)}`
    : l.topicAbsolutePath || l.topicPath;
  return copyText(`PenEcho Task ${l.code || l.id} (${p.name})\n${target}`, 'Task reference copied');
}
ACT['line-menu'] = el => {
  if (currentMenuAnchor() === el && $('#menu')) { closeMenu(); return; }
  const p = project(), l = lineById(p, el.dataset.line);
  if (!l) return;
  const inHeader = el.classList.contains('lp-line-menu');
  const quickTiles = [];
  if (inHeader) {
    if (!HOSTED?.read && !l.archived && !p.readOnly) {
      const pinned = isPinned(p, l);
      quickTiles.push({
        label: pinned ? 'Pinned' : 'Pin',
        icon: 'pin',
        checked: pinned,
        disabled: el.getAttribute('aria-busy') === 'true',
        title: pinned ? 'Unpin this Task' : 'Pin this Task',
        ariaLabel: pinned ? 'Unpin this Task' : 'Pin this Task',
        fn: () => ACT['line-pin'](el),
      });
    }
    const briefShown = lineBriefShown(l);
    quickTiles.push({
      label: 'Brief',
      icon: 'doc',
      checked: briefShown,
      title: briefShown ? 'Hide Brief' : 'Show Brief',
      ariaLabel: briefShown ? 'Hide Brief' : 'Show Brief',
      fn: () => ACT['life-brief-toggle'](),
    });
    quickTiles.push(...resultTile());
    if (!EMBED) {
      const page = $('#linePage');
      const overlay = Boolean(page && $('.lp-show', page)?.getClientRects?.().length);
      const shown = overlay ? page.classList.contains('side-open') : !S.lineFolded;
      quickTiles.push({
        label: 'Outline',
        icon: 'panel',
        checked: shown,
        title: shown ? 'Hide timeline outline' : 'Show timeline outline',
        ariaLabel: shown ? 'Hide timeline outline' : 'Show timeline outline',
        fn: () => overlay ? ACT['line-side']() : ACT['line-fold'](),
      });
    }
    const tasks = typeof lineTasksMode === 'function' && lineTasksMode() ? lineStepsModel(p, l)?.tasks || [] : [];
    if (tasks.length > 1) {
      const allOpen = tasks.every(t => LINE_LIFE.stepsOpen.get(`${l.id}:${t.id}`) === true && LINE_LIFE.resultExpanded.has(`${l.id}:${t.id}`));
      quickTiles.push({
        label: allOpen ? 'Collapse' : 'Expand',
        icon: allOpen ? 'collapse' : 'expand',
        checked: allOpen,
        title: allOpen ? 'Collapse all' : 'Expand all',
        ariaLabel: allOpen ? 'Collapse all' : 'Expand all',
        fn: () => ACT['lt-expand-all']({ dataset:{ line:l.id, expand:allOpen ? '0' : '1' } }),
      });
    }
  }
  const resolveHeaderAnchor = inHeader
    ? () => {
        const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(l.id) : String(l.id).replace(/["\\]/g, '\\$&');
        return $(`.lp-line-menu[data-line="${safeId}"]`) || el;
      }
    : null;
  if (HOSTED?.read) {
    if (quickTiles.length) openMenu(el, [{ tiles: quickTiles, ariaLabel: 'Quick controls' }], { align:'right', className:'task-more-menu is-compact', resolveAnchor: resolveHeaderAnchor });
    return;
  }
  const folder = l.folder || l.workdir;
  const subs = l.orchestratorRef && typeof subLinesOf === 'function' ? subLinesOf(p, l) : [];
  const treePlan = subs.length && typeof reviewTreePlan === 'function' ? reviewTreePlan(p, l) : null;
  const canUnreview = !p.readOnly && lineCanUnreview(l);
  const markSaving = Boolean(S.lineMarkSaving?.has(`${p.id}:${l.id}`));
  const unreadNow = !inHeader && !l.archived && typeof lineUnread === 'function' && lineUnread(p, l);
  const routineItems = typeof scheduleMenuItems === 'function' ? scheduleMenuItems(p, l, { inHeader }) : [];
  const fileName = l.topicPath.split('/').pop();
  openMenu(el, [
    ...(quickTiles.length ? [{ tiles: quickTiles, ariaLabel: 'Quick controls' }] : []),
    ...(routineItems.length ? [{ group: 'Routine', quietHead: true, items: routineItems }] : []),
    { group: 'This Task', quietHead: true, items: [
      ...(treePlan?.canOpen ? [{ label:'Mark reviewed…', icon:'check', fn:() => openReviewTreePopover(el, p, l) }] : []),
      ...(canUnreview ? [{ label:'Mark unreviewed', icon:'undo', disabled:markSaving, fn:() => unmarkLineReviewed(p, l) }] : []),
      ...(typeof canShowOnHome === 'function' && canShowOnHome(p, l) ? [{ label:'Show on project home', icon:'home', fn:() => showOnHome(p, l) }] : []),
      ...(!inHeader && el.classList.contains('hd-more') && !l.archived && !p.readOnly ? [{ label:isPinned(p, l) ? 'Unpin' : 'Pin', icon:'pin', disabled:el.getAttribute('aria-busy') === 'true', fn:() => ACT['line-pin'](el) }] : []),
      ...(!inHeader ? [{ label:S.lineRawThread ? 'Show task cards' : 'Show full thread', icon:'panel', fn:() => ACT['life-view-mode']() }] : []),
      ...(!inHeader && !l.archived ? [{ label:unreadNow ? 'Mark read' : 'Mark unread', icon:unreadNow ? 'eye' : 'unread', fn:() => setLineUnreadState(p, l.id, !unreadNow) }] : []),
      { label:'Rename', icon:'pen', fn:() => lineDialog(l, 'rename', el) },
      { label:'Copy to project…', icon:'copy', ...(l.running ? { disabled:true, note:'Available when its Run finishes' } : {}), fn:() => copyLineMenu(l, el) },
      ...(inHeader ? studyPanelMenuItems(l) : []),
      ...(inHeader && !HOSTED?.read && !l.archived && !p.readOnly ? [{
        id: 'study',
        label: 'Study layout',
        note: 'Notes, flashcards & hints',
        icon: 'read',
        checked: l.pageType === 'study',
        on: l.pageType === 'study',
        title: l.pageType === 'study' ? 'Show as a usual Task' : 'Show as a study Task',
        ariaLabel: l.pageType === 'study' ? 'Show as a usual Task' : 'Show as a study Task',
        fn: () => setLinePageType(p, l, l.pageType !== 'study'),
      }] : []),
      ...(!inHeader && typeof meetcueLineItems === 'function' ? meetcueLineItems(p, l) : []),
    ] },
    { group: 'Files and links', quietHead: true, items: [
      { label:'Open Task file', note:fileName, cls:'is-mono-note', icon:'file', title:l.topicPath, fn:() => openDoc(l.topicPath, el) },
      { label:'Copy Task reference', icon:'link', title:'Paste into another session to find this Task', fn:() => copyLineReference(p, l) },
      ...(!inHeader ? [{ label:'Copy Task file path', icon:'copy', disabled:!l.topicAbsolutePath, fn:() => copyText(l.topicAbsolutePath, 'Task file path copied') }] : []),
      ...(!inHeader && l.branch ? [{ label:'Copy branch name', icon:'branch', fn:() => copyText(l.branch, `Copied ${l.branch}`) }] : []),
      ...(!inHeader && folder ? [{ label:'Copy folder path', icon:'files', fn:() => copyText(folder, `Copied ${folder}`) }] : []),
      ...(folder && S.thisComputer && S.openFolderLabel ? [{ label:S.openFolderLabel, icon:'files', fn:() => api(topicApi(p, l, 'open-folder'), { method:'POST', body:{} }).catch(error => toast(error.message)) }] : []),
    ] },
    { group: 'Restore Task items', items:(l.removed || []).slice(0, 6).map(r => ({
      label:`${removedWord(r.kind)}${r.words ? `: ${r.words.length > 34 ? `${r.words.slice(0, 33)}…` : r.words}` : ''}`,
      icon:r.kind === 'canvas' ? 'canvas' : r.kind === 'note' ? 'note' : 'check', fn:() => restoreYours(l.id, r.removed),
    })) },
    { group: 'Archive and delete', quietHead: true, items: [
      ...(l.archived ? [] : [{ label:'Archive', icon:'archive', fn:() => archiveLine(l, el) }]),
      ...(l.outdated ? [] : [{ label:'Mark outdated', icon:'outdated', title:OUTDATED_SAY, fn:() => archiveLine(l, el, true) }]),
      { label:'Delete', icon:'trash', cls:'is-danger', ...(l.running ? { disabled:true, note:'Available when its Run finishes' } : {}), fn:() => lineDialog(l, 'delete', el) },
    ] },
  ], { align:'right', className:'task-more-menu', resolveAnchor: resolveHeaderAnchor });
};
// Carry on with ▾ (N5): your saved agents, as in Run with, each starting a new conversation from the line's file. A server without them lists the other agents here.
// A limit that says when it resets offers waiting too, which only closes the menu.
ACT['carry-on'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  const saved = runPresets(), all = availableAgents(), others = all.filter(a => a.id !== s.agent);
  const hasPresets = saved.length || S.presets?.presets?.some(x => x.showInPicker === false);
  const carryEntries = (hasPresets
    ? saved.map(x => ({ row:{ label:x.auto ? runLabel(agentInfo(x.agent), x) : presetTitle(x), av:x.agent, note:!x.auto && presetShouldShowFacts(x) ? presetFacts(x) : '', fn:() => carryOnWith(l, s, x.agent, x.id, x.name) }, quota:{ agent:x.agent, model:x.model || '', effectiveModel:x.effectiveModel || '', isPenecho:x.agent === 'penecho' } }))
    : (others.length ? others : all).map(a => ({ row:{ label:a.name, av:a.id, fn:() => carryOnWith(l, s, a.id, '', a.name) }, quota:{ agent:a.id, model:'', effectiveModel:'', isPenecho:a.id === 'penecho' } }))
  ).sort((a, b) => compareRunMenuRow(a.row, b.row));
  const items = carryEntries.map(x => x.row);
  if (stopWhyOf(s) === 'limit' && s.resetsAt && s.agent && s.agent !== 'you') items.push({ sep:true }, { label:`Wait until ${clockOf(s.resetsAt)} and use ${agentInfo(s.agent).name}`, fn:() => {} });
  if (S.thisComputer && hasPresets) items.push({ sep:true }, { label:'Manage agents…', icon:'gear', fn:() => { if (typeof openAgents === 'function') openAgents(); else location.hash = 'agents'; } });
  openMenu(el, [{ head:'Carry on with' }, ...items], { align:'left', className:'run-menu' });
  if (typeof runMenuQuotas === 'function') runMenuQuotas($('#menu'), carryEntries.map(x => x.quota), { startIndex:1, headLabel:'Carry on with' });
};
async function carryOnWith(l, s, agent, preset, name) {
  try { await actAtOnce(l, 'carry-on', { agent, preset, step:s.id }, lineStarts(agent)); }
  catch (error) { toast(error.message); }
}
ACT['pick-agent'] = el => {
  const l = lineById(project(), el.dataset.line), s = stationById(l, el.dataset.step);
  openMenu(el, availableAgents().map(a => ({ label:a.name, av:a.id, on:s.agent === a.id, fn:() => act(l, 'assign', { agent:a.id, step:s.index }).then(refreshAfterChange).catch(error => toast(error.message)) })));
};
// Merge opens the choices on this page. PenEcho never merges: each choice is an Ask, and the agent merges as a piece of work.
ACT['merge-now'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), s = [...l.stations].reverse().find(x => x.kind === 'merge' && x.state === 'wait');
  if (s) pickStep(l, s, { scroll:false });
};
const mergeAgent = (p, l) => agentInfo(l.agent || defaultPresetAgent() || p.defaultAgent || availableAgents()[0]?.id || 'claude').name;
// Into the parent first for a branch from a branch, then the trunk. Only this Topic is offered when other Topics share the branch.
function mergeChoices(p, l) {
  const trunk = l.base || trunkOfLine(p, l), up = mergeTarget(p, l), others = lineMates(p, l) - 1, d = l.diff || { add:0, del:0, files:0 };
  const what = `<span class="row-diff"><i>+${d.add}</i> <u>−${d.del}</u></span> in ${d.files} ${d.files === 1 ? 'file' : 'files'}`;
  const along = others > 0 ? `${others} other ${others === 1 ? 'Task goes' : 'Tasks go'} with it` : '';
  const rows = [];
  if (up.to) rows.push({ to:up.to, into:up.name, scope:'branch', title:'Into parent', lines:[what, along] });
  rows.push({ to:'', into:trunk, scope:'branch', title:'Whole branch', lines:[what, up.to ? `What ${up.name} has comes too` : along] });
  if (others > 0) rows.push({ to:up.to || '', into:up.name, scope:'topic', title:'Only this Task', lines:[`${mergeAgent(p, l)} separates it first`] });
  return rows;
}
// Either choice starts a new line whose Ask, Not sent, says how to merge, and opens it. It is run or pasted from there like any other Ask.
ACT['merge-ask'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), { to, scope } = el.dataset, buttons = $$('.merge-choice button');
  buttons.forEach(b => { b.disabled = true; });
  try {
    const { slug, step } = await act(l, 'merge', { to:to || null, scope });
    ACT['panel-close']();
    go({ view:'line', line:slug });
    if (step) setTimeout(() => scrollToItem(step), 400);
  } catch (error) { buttons.forEach(b => { b.disabled = false; }); toast(error.message); }
};
function mergePanel(p, l, s) {
  const ready = s.state === 'wait', done = s.state === 'done';
  const choice = (c, i) => `<div class="merge-choice${i === 0 ? ' first' : ''}"><div class="mc-text"><strong>${esc(c.title)} ${ic('right', 13)} <code>${esc(c.into)}</code></strong>${c.lines.filter(Boolean).map(x => `<span>${x}</span>`).join('')}</div>
    <button type="button" class="btn sm${i === 0 ? ' primary' : ''}" data-act="merge-ask" data-line="${esc(l.id)}" data-to="${esc(c.to)}" data-into="${esc(c.into)}" data-scope="${c.scope}">${c.scope === 'topic' ? `Ask ${esc(mergeAgent(p, l))}` : `${ic('merge', 14)}Merge`}</button></div>`;
  return `<div class="sc sc-merge">
    ${ready ? `<div class="merge-choices">${mergeChoices(p, l).map(choice).join('')}</div>${mergeOutcomeHTML(p, l)}` : ''}
    ${done ? `<p class="merge-done">${ic('check', 16)}${esc(plainOut(s.out) || (l.commit ? `Merged as ${l.commit}` : 'Merged'))}</p>` : ''}
    ${l.branch ? '<h3 class="sc-h">Changes</h3><div id="stepDiff"><p class="muted">Opening…</p></div>' : ''}
  </div>`;
}
