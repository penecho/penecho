// Taking an Ask back out of the queue, starting it early, and archiving a Line.
function unqueueWorkOnLine(l, workId) {
  const workIdx = (l?.stations || []).findIndex(s => s.id === workId && isWork(s) && s.state === 'todo');
  if (workIdx < 0) return null;
  const asks = [];
  for (let i = workIdx - 1; i >= 0 && l.stations[i]?.kind === 'ask'; i--) {
    const a = l.stations[i];
    if (!a.unsent && !a.finishedAsk) asks.unshift(a);
  }
  for (let i = workIdx + 1; i < l.stations.length && l.stations[i]?.kind === 'ask'; i++) {
    const a = l.stations[i];
    if (l.stations[i + 1] && isWork(l.stations[i + 1])) break;
    if (!a.unsent && !a.finishedAsk) asks.push(a);
  }
  if (!asks.length) return null;
  l.stations.splice(workIdx, 1);
  for (const a of asks) {
    Object.assign(a, {
      unsent:true,
      state:'todo',
      via:'Not sent',
      held:null,
      canFinishUnsent:!l.archived && !l.closed,
    });
  }
  const unsent = l.stations.filter(s => s.kind === 'ask' && s.unsent);
  const rest = l.stations.filter(s => !(s.kind === 'ask' && s.unsent));
  const endAt = rest.findIndex(s => s.finished || (!s.done && isEnd(s)));
  rest.splice(endAt < 0 ? rest.length : endAt, 0, ...unsent);
  l.stations = rest;
  l.stations.forEach((x, i) => { x.index = i; });
  l.updatedAt = l.lastActivityAt = Math.max(l.updatedAt || 0, Date.now());
  return asks.map(a => a.id);
}
function findStartingRunForStep(p, l, rawStep) {
  if (!p || !l || !String(rawStep || '').startsWith('starting-')) return null;
  const askStep = String(rawStep).slice('starting-'.length);
  const resolveId = id => (typeof savedId === 'function' ? savedId(id) : id);
  for (const [key, e] of STARTING) {
    if (e.project !== p.id || e.line !== l.id || e.verb !== 'run-unsent') continue;
    if (e.step === askStep || e.savedStep === askStep || resolveId(e.step) === resolveId(askStep)) return { key, entry:e, askStep };
  }
  return { key:'', entry:null, askStep };
}
function revealUnqueuedDraft(stepId) {
  if (typeof readOpenedLine === 'function') readOpenedLine();
  requestAnimationFrame(() => {
    const box = $('#lpScroll'), target = stepId ? lineItem(stepId) : null;
    if (!box || !target) return;
    if (typeof filteredOut === 'function' && filteredOut(target)) {
      S.lineFilter = null;
      const cur = lineById(project(), S.route.line);
      if (cur) applyLineFilter(cur);
    }
    const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect?.();
    const bRect = rectOf(box), tRect = rectOf(target);
    if (!bRect?.height || !tRect?.height) {
      target.scrollIntoView?.({ block:'nearest', behavior:reducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    if (tRect.bottom > bRect.bottom - 12) {
      box.scrollTo?.({ top:box.scrollTop + (tRect.bottom - bRect.bottom) + 16, behavior:reducedMotion() ? 'auto' : 'smooth' });
    } else if (tRect.top < bRect.top + 12) {
      box.scrollTo?.({ top:Math.max(0, box.scrollTop - (bRect.top - tRect.top) - 16), behavior:reducedMotion() ? 'auto' : 'smooth' });
    }
  });
}
ACT['unqueue-work'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (!l) return;
  const rawStep = String(el.dataset.step || '');
  el.disabled = true;
  if (S.lineSel?.id === rawStep) ACT['panel-close']();
  const clearQueuedPick = line => {
    if (!line) return;
    const hasOtherQueued = (line.stations || []).some(s => s.id !== rawStep && isQueued(line, s));
    if (!hasOtherQueued) {
      delete S.runWith?.[line.id];
      delete S.runPresetOn?.[line.id];
      if (S.queuedDraftChoice && line.id in S.queuedDraftChoice) {
        if (S.queuedDraftChoice[line.id]) line.draftChoice = S.queuedDraftChoice[line.id];
        else delete line.draftChoice;
        delete S.queuedDraftChoice[line.id];
      }
    }
  };
  const starting = findStartingRunForStep(p, l, rawStep);
  if (starting) {
    clearQueuedPick(l);
    const { key:inFlightKey, entry:inFlight, askStep } = starting;
    if (inFlight) {
      inFlight.cancelled = true;
      inFlight.suppressToast = true;
    }
    if (inFlightKey) STARTING.delete(inFlightKey);
    unqueueWorkOnLine(l, rawStep);
    if (inFlight && !inFlight.networkSent) {
      refreshAfterChange();
      const settledAskId = typeof savedId === 'function' ? savedId(askStep) : askStep;
      revealUnqueuedDraft(settledAskId);
      return;
    }
    const priorWorkIds = inFlight?.priorWorkIds || new Set();
    let matchedServerWorkId = '';
    const guardKey = startKey(p, l, 'unqueue', rawStep);
    const guardEntry = {
      project:p.id,
      line:l.id,
      verb:'unqueue',
      step:rawStep,
      cloud:false,
      apply:line => {
        if (stationById(line, rawStep)) { unqueueWorkOnLine(line, rawStep); return true; }
        const cand = (line.stations || []).find(s => isWork(s) && s.state === 'todo' && !priorWorkIds.has(s.id))
          || [...(line.stations || [])].reverse().find(s => isWork(s) && s.state === 'todo' && isQueued(line, s));
        if (!cand) return false;
        matchedServerWorkId = cand.id;
        return Boolean(unqueueWorkOnLine(line, cand.id));
      },
    };
    STARTING.set(guardKey, guardEntry);
    const clearGuard = () => { if (STARTING.get(guardKey) === guardEntry) STARTING.delete(guardKey); };
    refreshAfterChange();
    try {
      if (inFlight?.promise) await inFlight.promise.catch(() => null);
      if (!matchedServerWorkId) {
        await loadState(p.id, { force:true }).catch(() => {});
      }
      const curLine = lineById(project(), l.id) || l;
      const realStep = matchedServerWorkId
        || (curLine.stations || []).find(s => isWork(s) && s.state === 'todo' && !priorWorkIds.has(s.id))?.id
        || [...(curLine.stations || [])].reverse().find(s => isWork(s) && s.state === 'todo' && isQueued(curLine, s))?.id
        || '';
      if (!realStep) {
        clearGuard();
        refreshAfterChange();
        return;
      }
      const r = await act(curLine, 'unqueue', { step:realStep });
      clearGuard();
      refreshAfterChange();
      revealUnqueuedDraft(r?.steps?.[0] || (typeof savedId === 'function' ? savedId(askStep) : askStep));
    } catch (error) {
      clearGuard();
      await loadState(p.id, { force:true }).catch(() => {});
      refreshAfterChange();
      el.disabled = false;
      toast(error.message);
    }
    return;
  }
  clearQueuedPick(l);
  const guardKey = startKey(p, l, 'unqueue', rawStep);
  let guardEntry = null;
  if (unqueueWorkOnLine(l, rawStep)) {
    guardEntry = { project:p.id, line:l.id, verb:'unqueue', step:rawStep, cloud:false, apply:line => Boolean(unqueueWorkOnLine(line, rawStep)) };
    STARTING.set(guardKey, guardEntry);
    refreshAfterChange();
  }
  const clearGuard = () => { if (guardEntry && STARTING.get(guardKey) === guardEntry) STARTING.delete(guardKey); };
  try {
    const r = await act(l, 'unqueue', { step:rawStep });
    clearGuard();
    refreshAfterChange();
    revealUnqueuedDraft(r?.steps?.[0] || '');
  } catch (error) {
    clearGuard();
    await loadState(p.id, { force:true }).catch(() => {});
    refreshAfterChange();
    el.disabled = false;
    toast(error.message);
  }
};
// Start now: the Work waiting its turn runs beside the one that is running, which carries on untouched.
ACT['start-queued'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (!l) return;
  const rawStep = String(el.dataset.step || '');
  el.disabled = true;
  try {
    let targetStep = rawStep;
    const starting = findStartingRunForStep(p, l, rawStep);
    if (starting) {
      const priorWorkIds = starting.entry?.priorWorkIds || new Set();
      if (starting.entry) starting.entry.suppressToast = true;
      if (starting.entry?.promise) await starting.entry.promise;
      const curLine = lineById(project(), l.id) || l;
      targetStep = (curLine.stations || []).find(s => isWork(s) && s.state === 'todo' && !priorWorkIds.has(s.id))?.id
        || [...(curLine.stations || [])].reverse().find(s => isWork(s) && s.state === 'todo' && isQueued(curLine, s))?.id
        || '';
      if (!targetStep) throw new Error('That Run is not on this Task any more.');
    }
    const curLine = lineById(project(), l.id) || l;
    const r = await act(curLine, 'start', { step:targetStep });
    refreshAfterChange();
    requestAnimationFrame(() => drawOldWorksFrom(lineItem(r?.step || targetStep))?.scrollIntoView({ block:'center', behavior:'smooth' }));
  } catch (error) { el.disabled = false; toast(error.message); }
};
ACT['reopen-line'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (!l || l.archiving) return;
  try { await undoLineArchive(p, l, 'reopen', l.archiveOperation ? { archiveOperation:l.archiveOperation } : {}); }
  catch (error) { toast(error.message); }
};
// The branches that would leave the map with commits not yet where they merge to: no line stays on them once these are archived.
function unmergedLeaving(p, going) {
  const ids = new Set(going.map(l => l.id)), found = new Map();
  for (const l of going) {
    const info = branchInfo(p, l);
    if (!l.branch || l.mergeOf || found.has(l.branch) || info.merged || info.mergeable !== true) continue;
    if (allLines(p).some(x => x.branch === l.branch && !x.mergeOf && !x.archived && !ids.has(x.id) && sameFolder(p, x, l))) continue;
    found.set(l.branch, { line:l, branch:l.branch, into:mergeTarget(p, l).name, ahead:info.ahead || 0 });
  }
  return [...found.values()];
}
// Archive asks first when it would hide unmerged work. Resolves 'archive', 'merge' (with the line whose Merge to open) or null.
function archiveWarning(p, going, anchor) {
  const left = unmergedLeaving(p, going);
  if (!left.length) return Promise.resolve({ choice:'archive' });
  const one = left.length === 1 ? left[0].line : null, mergeStep = one && canMerge(p, one) && [...one.stations].reverse().find(s => s.kind === 'merge' && s.state === 'wait');
  const commits = n => (n ? `${n} ${n === 1 ? 'commit' : 'commits'}` : 'commits');
  return new Promise(resolve => {
    let answer = null;
    const dialog = document.createElement('dialog');
    dialog.className = 'line-command-dialog archive-warn';
    dialog.setAttribute('aria-labelledby', 'archiveWarnTitle');
    dialog.innerHTML = `<form><h2 id="archiveWarnTitle">Archive without merging?</h2><ul>${left.map(b => `<li><code>${esc(b.branch)}</code> has ${commits(b.ahead)} not in <code>${esc(b.into)}</code></li>`).join('')}</ul><footer><button type="button" class="btn" data-cancel>Cancel</button>${mergeStep ? `<button type="button" class="btn" data-merge>${ic('merge', 15)}Merge first</button>` : ''}<button type="submit" class="btn primary">Archive anyway</button></footer></form>`;
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); if (!answer && anchor?.isConnected) anchor.focus(); resolve(answer); });
    $('[data-cancel]', dialog).onclick = () => dialog.close();
    if (mergeStep) $('[data-merge]', dialog).onclick = () => { answer = { choice:'merge', line:one, step:mergeStep }; dialog.close(); };
    $('form', dialog).onsubmit = e => { e.preventDefault(); answer = { choice:'archive' }; dialog.close(); };
    dialog.showModal();
    $('[data-cancel]', dialog).focus();
  });
}
function openMergeFor(l, s) {
  if (S.route.view === 'line' && S.route.line === l.id) { pickStep(l, s, { scroll:false }); return; }
  go({ view:'line', line:l.id, step:s.id });
}
// A Topic stays on the lines until you do this, however long ago it finished.
// Outdated (PE-425) archives it the same way, marked as no longer valid or replaced by newer work. A line in the Archive already only gets the mark.
const OUTDATED_SAY = 'No longer valid, or replaced by newer work. It goes to the Archive.';
function refreshArchiveDisplay(id) {
  if (S.cur !== id) renderRail();
  else if (S.route.view === 'archive' && !S.newPage && !S.quickStart && !S.shelfPage) {
    const view = $('#view'), top = view?.scrollTop;
    S.archiveReadChanged = null;
    render();
    if (view) view.scrollTop = top;
  } else refreshAfterChange();
}
function updateArchiveDisplay(id) {
  const p = project(id);
  if (p) showLineArchives(p);
  refreshArchiveDisplay(id);
}
async function refreshArchiveState(id) {
  try { await loadState(id, { force:true, view:S.cur !== id ? 'rail' : undefined }); }
  catch { return; }   // A read can fail after the archive was saved. The next poll can reconcile it.
  refreshArchiveDisplay(id);
}
async function undoLineArchive(p, l, verb, body) {
  await api(topicApi(p, l, verb), { method:'POST', body });
  invalidateArchiveReads(p.id);
  const change = lineArchiveChange(p.id, l.id);
  if (change?.saved) {
    if (change.root === l.id) setLineArchiveChanges(p.id, archivesFor(p.id).filter(other => other !== change));
    else change.ids.delete(l.id);
    updateArchiveDisplay(p.id);
  }
  await refreshArchiveState(p.id);
}
async function archiveLine(l, anchor, outdated = false, p = project(), origin = S.route) {
  if (!l || lineArchiveChange(p.id, l.id)) return;
  const source = archiveSource(project(p.id) || p);
  const group = !outdated && l.orchestratorRef ? archiveScope(source, [l]) : null;
  const moving = group?.moving || [l], busy = () => moving.some(line => lineArchiveChange(p.id, line.id));
  if (busy()) return;
  const was = l.archived, answer = was ? { choice:'archive' } : await archiveWarning(source, moving, anchor);
  if (answer?.choice === 'merge') {
    if (S.cur === p.id) openMergeFor(answer.line, answer.step);
    else switchProject(p.id, { route:{ view:'line', line:answer.line.id, step:answer.step.id } });
    return;
  }
  if (answer?.choice !== 'archive' || busy()) return;
  const change = { root:l.id, ids:new Set(moving.map(line => line.id)), outdated, saved:false };
  setLineArchiveChanges(p.id, [...archivesFor(p.id), change]);
  showLineArchives(project(p.id) || p);
  // An embedded panel can be unloaded by navigation. Keep its Line in view while the save runs.
  const onArchivedLine = !was && S.cur === p.id && S.route === origin && origin.view === 'line' && change.ids.has(origin.line);
  const canLeave = !EMBED && !window.PenEchoCanvasShell?.active && !S.newPage && !S.quickStart && !S.shelfPage;
  if (onArchivedLine && canLeave) go({ view:'home' }, { read:true });
  else refreshArchiveDisplay(p.id);
  let result;
  try {
    result = await api(topicApi(p, l, outdated ? 'outdated' : 'close'), { method:'POST', body:group ? { expectedChildren:group.roots[0].children.map(child => child.id) } : {} });
  } catch (error) {
    setLineArchiveChanges(p.id, archivesFor(p.id).filter(other => other !== change));
    invalidateArchiveReads(p.id);
    updateArchiveDisplay(p.id);
    toast(error.message);
    await refreshArchiveState(p.id);
    return;
  }
  change.saved = true;
  change.ids = new Set(result?.archivedLines || [l.id]);
  change.operation = result?.archiveOperation;
  invalidateArchiveReads(p.id);
  if (S.cur === p.id) S.plan = S.plan.filter(x => !change.ids.has(x.from));
  updateArchiveDisplay(p.id);
  const undo = outdated && was ? () => undoLineArchive(p, l, 'outdated', { outdated:false })
    : () => undoLineArchive(p, l, 'reopen', change.operation ? { archiveOperation:change.operation } : {});
  const count = change.ids.size - 1;
  toast(outdated ? (was ? 'Marked outdated' : 'Outdated and archived') : count ? `Archived Task and ${count} ${count === 1 ? 'Subtask' : 'Subtasks'}` : 'Archived', { label:'Undo', fn:() => undo().catch(error => toast(error.message)) });
  await refreshArchiveState(p.id);
}
ACT['archive-line'] = el => archiveLine(lineById(project(), el.dataset.line), el);
ACT['line-outdated'] = el => archiveLine(lineById(project(), el.dataset.line), el, true);
function linkedChats(l) { return Object.values(l.conversations || (l.conversation ? { one:l.conversation } : {})).filter(Boolean); }
// The conversations of a line, as one button of agent faces: one opens it at once, more open a menu (PE-478).
// The Line header keeps only the Stop for a Work followed in an agent's app. The agent conversation pills (faces + name) were removed (PE-1847):
// each Work card already has its own "Open in … desktop" button.
function chatButtons(l) {
  const current = currentStation(l), target = followedStopTarget(l, current);
  return target ? followedStopButton(l, current, target) : '';
}
ACT['line-chats'] = el => {
  const p = project(), l = lineById(p, el.dataset.line); if (!l) return;
  const run = (act, data) => ACT[act]({ dataset:{ line:l.id, ...data } });
  openMenu(el, linkedChats(l).map(c => {
    const name = c.canOpen ? c.app : agentInfo(c.agent).name;
    if (c.canOpen) return { label:name, av:c.agent, note:`Open in ${c.app}`, fn:() => run('open-desktop', { agent:c.agent }) };
    if (c.opensApp) return { label:name, av:c.agent, note:`Open ${c.opensApp}`, fn:() => run('open-desktop', { agent:c.agent }) };
    if (c.terminal) return { label:name, av:c.agent, note:`Copy ${c.terminal}`, fn:() => run('copy-command', { command:c.terminalFull || c.terminal }) };
    return { label:name, av:c.agent, disabled:true };
  }), { align:'right' });
};
