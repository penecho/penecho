// What can be done on a task card.
ACT['lt-toggle'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), taskId = el.dataset.task;
  if (!p || !l || !taskId) return;
  const key = `${l.id}:${taskId}`;
  const card = $(`#lt-task-${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(taskId) : taskId}`);
  const wasOpen = card ? card.classList.contains('is-open') : el.getAttribute('aria-expanded') === 'true';
  LINE_LIFE.openTasks.set(key, !wasOpen);
  paintLineLifecycle(p, l);
  paintLineQuestions(p, l);
  const nextBtn = $(`#lpTasks [data-act="lt-toggle"][data-task="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(taskId) : taskId}"]`);
  if (nextBtn) nextBtn.focus({ preventScroll:true });
};
ACT['lt-history'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!p || !l) return;
  if (LINE_LIFE.historyOpen.has(l.id)) LINE_LIFE.historyOpen.delete(l.id);
  else LINE_LIFE.historyOpen.add(l.id);
  paintLineLifecycle(p, l);
  paintLineQuestions(p, l);
  $('#lpTasks [data-act="lt-history"]')?.focus({ preventScroll:true });
};
ACT['lt-subs'] = el => {
  const p = project(), l = lineById(p, S.route?.line), key = el.dataset.key;
  if (!p || !l || !key) return;
  const wasOpen = LINE_LIFE.openTasks.has(key) ? LINE_LIFE.openTasks.get(key) !== false : true;
  LINE_LIFE.openTasks.set(key, !wasOpen);
  paintLineLifecycle(p, l);
  resultFocusControl(key)?.focus({ preventScroll:true });
};
ACT['lt-subs-why'] = el => {
  const p = project(), l = lineById(p, S.route?.line), key = el.dataset.key;
  if (!p || !l || !key) return;
  const wasOpen = el.getAttribute('aria-expanded') === 'true';
  LINE_LIFE.subWhyOpen.set(key, !wasOpen);
  paintLineLifecycle(p, l);
  resultFocusControl(`${key}:why`)?.focus({ preventScroll:true });
};
ACT['lt-subs-filter'] = el => {
  const p = project(), l = lineById(p, S.route?.line), key = el.dataset.key, filter = el.dataset.filter || 'all';
  if (!p || !l || !key) return;
  LINE_LIFE.subFilter.set(key, filter);
  paintLineLifecycle(p, l);
  resultFocusControl(`${key}:f:${filter}`)?.focus({ preventScroll:true });
};
let wfMenuCleanupsBound = false;
function bindWfMenuListeners() {
  if (wfMenuCleanupsBound || typeof document === 'undefined') return;
  wfMenuCleanupsBound = true;
  document.addEventListener('click', e => {
    if (!LINE_LIFE.wfChangeMenuKey) return;
    if (e.target.closest?.('.wf-menuwrap')) return;
    LINE_LIFE.wfChangeMenuKey = '';
    const p = typeof project === 'function' ? project() : null;
    const l = p && typeof lineById === 'function' ? lineById(p, S.route?.line) : null;
    if (p && l) paintLineLifecycle(p, l);
  });
  document.addEventListener('keydown', e => {
    if (!LINE_LIFE.wfChangeMenuKey) return;
    const menu = $('.wf-menu');
    if (e.key === 'Escape') {
      e.preventDefault();
      const trigger = menu?.closest('.wf-menuwrap')?.querySelector('[data-act="wf-change-menu"]');
      LINE_LIFE.wfChangeMenuKey = '';
      const p = typeof project === 'function' ? project() : null;
      const l = p && typeof lineById === 'function' ? lineById(p, S.route?.line) : null;
      if (p && l) paintLineLifecycle(p, l);
      trigger?.focus?.({ preventScroll:true });
      return;
    }
    if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End')) {
      const items = $$('button[role="menuitemradio"]:not(:disabled)', menu);
      if (!items.length) return;
      e.preventDefault();
      const cur = items.indexOf(document.activeElement);
      const next = e.key === 'Home' ? 0
        : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (cur + 1 + items.length) % items.length
        : (cur - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  });
}
ACT['wf-change-menu'] = el => {
  bindWfMenuListeners();
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), taskId = el.dataset.task;
  if (!p || !l || !taskId) return;
  const key = `${l.id}:${taskId}`;
  const opening = LINE_LIFE.wfChangeMenuKey !== key;
  LINE_LIFE.wfChangeMenuKey = opening ? key : '';
  if (opening && typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(() => {
      if (LINE_LIFE.wfChangeMenuKey === key) paintLineLifecycle(p, l);
    });
  }
  paintLineLifecycle(p, l);
  if (opening) $('.wf-menu button[role="menuitemradio"]')?.focus?.({ preventScroll:true });
};
ACT['wf-change-pick'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), wfId = el.dataset.wf;
  if (!p || !l || !wfId || LINE_LIFE.wfChangeBusy.has(l.id)) return;
  LINE_LIFE.wfChangeMenuKey = '';
  LINE_LIFE.wfChangeBusy.add(l.id);
  paintLineLifecycle(p, l);
  try {
    const canFast = !(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi && !p.provisional && typeof openLineFast === 'function';
    if (canFast) {
      await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/workflow-change`, { method:'POST', body:{ workflow:wfId } });
      const changed = await openLineFast(p, l.slug || l.id, { fast:true, fresh:true }).catch(() => false);
      if (changed && S.cur === p.id && S.route?.view === 'line' && S.route.line === l.id) refreshAfterChange();
      else await loadState(p.id, { force:true });
    } else {
      await act(l, 'workflow-change', { workflow:wfId }, p);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    LINE_LIFE.wfChangeBusy.delete(l.id);
    const p2 = typeof project === 'function' ? project() : p;
    const l2 = p2 && typeof lineById === 'function' ? lineById(p2, l.id) : l;
    if (p2 && l2) paintLineLifecycle(p2, l2);
  }
};
ACT['lt-goto'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), taskId = el.dataset.task;
  if (!p || !l || !taskId) return;
  if (el?.closest?.('#lpPanel') && typeof innerWidth !== 'undefined' && innerWidth <= 1100 && lifePanelOpen(l)) {
    ACT['life-close-panel']();
  }
  LINE_LIFE.openTasks.set(`${l.id}:${taskId}`, true);
  LINE_LIFE.resultExpanded.add(`${l.id}:${taskId}`);
  LINE_LIFE.historyOpen.add(l.id);
  paintLineLifecycle(p, l);
  const node = $(`#lt-task-${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(taskId) : taskId}`);
  if (node) {
    node.scrollIntoView({ block:'center', behavior:reducedMotion() ? 'auto' : 'smooth' });
    (node.querySelector('.q-choice, .q-opt, .lt-btn.is-primary') || node.querySelector('button.lt-res-head, .lt-res-head-open, .lt-wk'))?.focus({ preventScroll:true });
  }
};
function toggleLineAsk(key) {
  if (!key) return;
  if (LINE_LIFE.askExpanded.has(key)) LINE_LIFE.askExpanded.delete(key);
  else LINE_LIFE.askExpanded.add(key);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
}
ACT['lt-ask-toggle'] = el => toggleLineAsk(el.dataset.key);
function outputImageState({ target, type }) {
  if (target.matches?.('img[data-preview-state]')) target.dataset.previewState = type === 'load' ? 'ready' : 'failed';
}
ACT['lt-preview-retry'] = el => {
  const card = el.closest('.lt-page-box');
  const media = card?.querySelector('[data-preview-state="failed"]');
  if (!media) return;
  card.querySelector('.lt-page-thumb')?.focus({ preventScroll:true });
  if (media.dataset.previewImage) {
    const url = new URL(media.dataset.previewImage, location.href);
    url.searchParams.set('retry', Date.now());
    media.dataset.previewState = 'loading';
    media.src = url.href;
  } else flPreviewRetry(media);
};
ACT['lt-copy-result'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && stationById(l, el.dataset.step);
  if (!p || !l || !s) return;
  const taskId = el.dataset.task || '';
  const task = taskId && typeof lineStepsModel === 'function'
    ? (lineStepsModel(p, l)?.tasks || []).find(tk => tk.id === taskId) || null
    : null;
  const multiRuns = task?.resultRuns?.length >= 2 ? task.resultRuns : null;
  const mainEntry = multiRuns ? mainWorkflowResultRun(task, multiRuns) : null;
  const mainFallbackS = mainEntry?.run?.s || s;
  let text = '';
  try {
    if (multiRuns) {
      const mainWorkId = mainEntry?.run?.s?.id || '';
      let mainWords = '';
      const seenPaths = new Set();
      const paths = [];
      for (const item of multiRuns) {
        const ps = item?.run?.s;
        if (!ps) continue;
        const part = typeof copyPartsOf === 'function'
          ? await copyPartsOf(p, l, ps)
          : { words:workResultText(p, ps), paths:[] };
        if (!mainWords && ps.id === mainWorkId) {
          mainWords = String(part?.words || '').trim();
        }
        for (const rel of part?.paths || []) {
          if (rel && !seenPaths.has(rel)) { seenPaths.add(rel); paths.push(rel); }
        }
      }
      const composed = { words:mainWords, paths };
      text = typeof copyForm === 'function' ? copyForm(p, composed) : composed.words;
    } else if (typeof copyPartsOf === 'function') {
      const parts = await copyPartsOf(p, l, s);
      text = typeof copyForm === 'function' ? copyForm(p, parts) : (parts.words || '');
    } else {
      text = workResultText(p, s);
    }
  } catch (err) {
    toast(err?.message || 'Could not load the full result. Try again.');
    return;
  }
  await copyText(text || workResultText(p, mainFallbackS), 'Copied');
  const key = `${l.id}:${s.id}`;
  LINE_LIFE.copiedKey = key;
  if (LINE_LIFE.copiedTimer) clearTimeout(LINE_LIFE.copiedTimer);
  paintLineLifecycle(p, l);
  LINE_LIFE.copiedTimer = setTimeout(() => {
    if (LINE_LIFE.copiedKey === key) {
      LINE_LIFE.copiedKey = '';
      const p2 = project(), l2 = p2 && lineById(p2, l.id);
      if (p2 && l2 && S.route?.view === 'line' && S.route.line === l.id) paintLineLifecycle(p2, l2);
    }
  }, 1800);
};
ACT['lt-thumb-rate'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && stationById(l, el.dataset.step);
  if (!p || !l || !s) return;
  const picked = el.dataset.rating;
  const next = s.rating === picked ? '' : picked;
  if (typeof saveWorkRating === 'function') await saveWorkRating(l.id, s.id, next);
  else {
    if (next) s.rating = next; else delete s.rating;
    paintLineLifecycle(p, l);
  }
};
ACT['lt-fb-chip'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && stationById(l, el.dataset.step);
  const chip = el.dataset.chip || '';
  if (!p || !l || !s || !chip) return;
  const existing = String(s.ratingNote || '').split(/\s*[·,]\s*/).map(x => x.trim()).filter(Boolean);
  const idx = existing.findIndex(x => x.toLowerCase() === chip.toLowerCase());
  if (idx >= 0) existing.splice(idx, 1); else existing.push(chip);
  const nextNote = existing.join(' · ');
  if (typeof saveWorkRating === 'function') await saveWorkRating(l.id, s.id, 'bad', nextNote);
  else {
    s.rating = 'bad';
    s.ratingNote = nextNote;
    paintLineLifecycle(p, l);
  }
};
ACT['lt-result-menu'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && stationById(l, el.dataset.step);
  if (!p || !l || !s || typeof openMenu !== 'function') return;
  const locked = Boolean((typeof HOSTED !== 'undefined' && HOSTED?.read) || l.archived || l.closed);
  const resolveAnchor = () => $$('#lpTasks [data-act="lt-result-menu"]').find(btn => btn.dataset.line === l.id && btn.dataset.step === s.id);
  const items = [];
  if (!locked && typeof ACT['line-refer'] === 'function') {
    items.push({ label:'Refer in reply', icon:'refer', fn:() => ACT['line-refer']({ dataset:{ step:s.id } }) });
  }
  if (!locked && typeof resendWork === 'function' && resendWork(l) === s && typeof ACT['resend-work'] === 'function') {
    items.push({ label:'Run with another agent', icon:'repeat', fn:() => ACT['resend-work']({ dataset:{ line:l.id, step:s.id } }) });
  }
  if (s.detail && typeof ACT['preview-work-file'] === 'function') {
    items.push({ label:'Open Run file', icon:'doc', fn:() => ACT['preview-work-file'](resolveAnchor(), { path:s.detail, resolveAnchor }) });
  }
  const refs = typeof workPlace === 'function' ? workPlace(l, s).refs : '';
  if (refs && typeof ACT['copy-refs'] === 'function') {
    if (items.length) items.push({ sep:true });
    items.push({ label:'Copy file paths', icon:'copy', fn:() => ACT['copy-refs']({ dataset:{ refs } }) });
  }
  if (items.length) openMenu(el, items, { align:'left', className:'lt-act-menu', resolveAnchor });
};
ACT['lt-unreview-line'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!p || !l) return;
  const steps = String(el.dataset.steps || '').split(',').filter(Boolean);
  if (!steps.length) return;
  return unmarkLineReviewed(p, l, { steps, el });
};
ACT['lt-steps'] = el => {
  const key = el.dataset.key; if (!key) return;
  const was = el.getAttribute('aria-expanded') === 'true';
  LINE_LIFE.stepsOpen.set(key, !was);
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
  resultFocusControl(`${key}:wk`)?.focus({ preventScroll:true });
};
ACT['lt-res-all'] = el => {
  const key = el.dataset.key; if (!key) return;
  LINE_LIFE.resultExpanded.add(key);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
  resultFocusControl(`${key}:wk`)?.focus({ preventScroll:true });
};
ACT['lt-jump-ask'] = el => {
  const taskId = el.dataset.task;
  if (taskId) jumpToAsk(taskId);
};
ACT['line-asks-menu'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!p || !l || typeof openMenu !== 'function') return;
  const tasks = lineStepsModel(p, l)?.tasks || [];
  if (!tasks.length) return;
  openMenu(el, tasks.map(t => ({
    label:stepPlain(askPreviewText(t), 80),
    fn:() => jumpToAsk(t.id),
  })), { align:'right', className:'lp-asks-menu' });
};
ACT['lt-expand-all'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!p || !l) return;
  const expand = el.dataset.expand !== '0';
  const m = lineStepsModel(p, l);
  for (const t of m?.tasks || []) {
    const key = `${l.id}:${t.id}`;
    LINE_LIFE.openTasks.set(key, expand);
    LINE_LIFE.stepsOpen.set(key, expand);
    if (expand) LINE_LIFE.resultExpanded.add(key);
    else LINE_LIFE.resultExpanded.delete(key);
  }
  if (expand) LINE_LIFE.historyOpen.add(l.id); else LINE_LIFE.historyOpen.delete(l.id);
  paintLineLifecycle(p, l);
  paintLineQuestions(p, l);
};
async function setTaskReviewed(el, reviewed, { chosenOutput = undefined, chosenOutputs = undefined, chosenOutputTitle = undefined, declined = false, declinedOutputs = undefined, declinedNote = undefined, targetStepId = '' } = {}) {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line); if (!p || !l) return;
  const taskId = el.dataset.task || '';
  const ids = [...new Set([targetStepId, ...String(el.dataset.steps || '').split(',')].filter(Boolean))];
  if (!ids.length) return;
  el.disabled = true;
  const m = lineStepsModel(p, l);
  const task = taskId ? (m?.tasks || []).find(x => x.id === taskId) : null;
  const score = task ? taskDefaultScore(task) : 5;
  const ch = task ? (task.changeRounds || 0) : 0;
  const afterWords = ch ? ` after ${ch} change${ch > 1 ? 's' : ''}` : ' as it was';
  const mainStepId = targetStepId
    || (task?.mainRun && isWork(task.mainRun.s) && !task.mainRun.isOp ? task.mainRun.s.id : '')
    || ids.find(id => { const s = stationById(l, id); return s && !s.isReview && !s.challenge; })
    || ids[0];
  const primaryChosen = chosenOutput !== undefined ? chosenOutput : (Array.isArray(chosenOutputs) && chosenOutputs.length ? chosenOutputs[0] : undefined);
  const chosenList = Array.isArray(chosenOutputs) && chosenOutputs.length
    ? chosenOutputs
    : (primaryChosen ? [primaryChosen] : undefined);
  const ratingNote = primaryChosen
    ? `you chose ${chosenOutputTitle || String(primaryChosen).split('/').pop()}${afterWords}`
    : `accepted${afterWords}`;
  const mainStation = stationById(l, mainStepId);
  const ratedAgentName = mainStation?.agent && mainStation.agent !== 'you' && typeof agentInfo === 'function'
    ? (agentInfo(mainStation.agent)?.name || mainStation.agent)
    : '';

  const prev = new Map();
  const todo = [];
  for (const id of ids) {
    const s = stationById(l, id);
    if (!s) continue;
    const isMain = id === mainStepId;
    const needsCall = Boolean(s.reviewed) !== Boolean(reviewed)
      || (reviewed && isMain && declined && !s.declined)
      || (reviewed && isMain && !declined && s.declined)
      || (reviewed && isMain && !declined && primaryChosen !== undefined && s.chosenOutput !== primaryChosen);
    if (!needsCall) continue;
    prev.set(id, {
      reviewed:s.reviewed,
      chosenOutput:s.chosenOutput,
      chosenOutputs:s.chosenOutputs,
      chosenOutputTitle:s.chosenOutputTitle,
      declined:s.declined,
      declinedOutputs:s.declinedOutputs,
      declinedNote:s.declinedNote,
      rating:s.rating,
      userScore:s.userScore,
      ratingNote:s.ratingNote,
    });
    s.reviewed = Boolean(reviewed);
    if (reviewed && isMain && declined) {
      s.declined = true;
      s.declinedOutputs = Array.isArray(declinedOutputs) ? declinedOutputs : [];
      if (declinedNote !== undefined) s.declinedNote = declinedNote;
      delete s.chosenOutput;
      delete s.chosenOutputs;
      delete s.chosenOutputTitle;
      if (s.ratingNote && /^(?:accepted|you chose)\b/i.test(s.ratingNote)) {
        delete s.rating;
        delete s.userScore;
        delete s.ratingNote;
      }
    } else if (reviewed && isMain) {
      delete s.declined;
      delete s.declinedOutputs;
      delete s.declinedNote;
      if (primaryChosen !== undefined) {
        s.chosenOutput = primaryChosen;
        s.chosenOutputs = chosenList;
        s.chosenOutputTitle = chosenOutputTitle || '';
      }
      if (!s.isReview && (!s.rating || primaryChosen)) {
        s.rating = 'good';
        s.userScore = score;
        s.ratingNote = ratingNote;
      }
    } else if (!reviewed) {
      delete s.chosenOutput;
      delete s.chosenOutputs;
      delete s.chosenOutputTitle;
      delete s.declined;
      delete s.declinedOutputs;
      delete s.declinedNote;
      if (isMain && s.ratingNote && /^(?:accepted|you chose)\b/i.test(s.ratingNote)) {
        delete s.rating;
        delete s.userScore;
        delete s.ratingNote;
      }
    }
    todo.push(id);
  }
  if (!todo.length) { el.disabled = false; return; }
  if (reviewed && taskId) {
    LINE_LIFE.openTasks.set(`${l.id}:${taskId}`, false);
    clearNextDismissed(l.id);
  } else if (!reviewed && taskId) {
    LINE_LIFE.openTasks.set(`${l.id}:${taskId}`, true);
    clearNextDismissed(l.id);
  }
  refreshLine();
  if (typeof renderRail === 'function') renderRail();
  const saved = new Set();
  try {
    for (const id of todo) {
      const isMain = id === mainStepId;
      const body = {
        step:id,
        reviewed:Boolean(reviewed),
        ...(reviewed && isMain && declined ? {
          declined:true,
          ...(Array.isArray(declinedOutputs) && declinedOutputs.length ? { declinedOutputs } : {}),
          ...(declinedNote !== undefined ? { declinedNote } : {}),
        } : {}),
        ...(reviewed && isMain && !declined ? { autoRate:true, userScore:score, ratingNote } : {}),
        ...(reviewed && isMain && !declined && primaryChosen !== undefined ? { chosenOutput:primaryChosen, chosenOutputs:chosenList, chosenOutputTitle:chosenOutputTitle || '' } : {}),
        ...(!reviewed ? { clearChosen:true, clearAutoRating:Boolean(prev.get(id)?.ratingNote && /^(?:accepted|you chose)\b/i.test(prev.get(id).ratingNote)) } : {}),
      };
      await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/review`, { method:'POST', body });
      saved.add(id);
    }
    if (typeof loadState === 'function') await loadState(p.id, { force:true });
    if (typeof toast === 'function') {
      if (reviewed && declined) {
        const undoEl = { dataset:{ line:l.id, task:taskId, steps:todo.join(',') }, disabled:false };
        toast('Marked none chosen', { label:'Undo', fn:() => setTaskReviewed(undoEl, false) });
      } else if (reviewed && ratedAgentName) {
        const msg = primaryChosen
          ? `Accepted “${chosenOutputTitle || String(primaryChosen).split('/').pop()}” · ${ratedAgentName} rated ${score.toFixed(1)}`
          : `Accepted · ${ratedAgentName} rated ${score.toFixed(1)}`;
        toast(msg);
      }
    }
    refreshLine();
    if (typeof renderRail === 'function') renderRail();
    if (reviewed) {
      const nx = $('#lpNext');
      if (nx && typeof nx.scrollIntoView === 'function') nx.scrollIntoView({ block:'nearest', behavior:reducedMotion() ? 'auto' : 'smooth' });
    }
  } catch (error) {
    const curL = lineById(project(), l.id) || l;
    for (const id of todo) {
      const s = stationById(curL, id), was = prev.get(id);
      if (s && was && !saved.has(id)) Object.assign(s, was);
    }
    el.disabled = false;
    if (typeof toast === 'function') toast(error.message);
    refreshLine();
    if (typeof renderRail === 'function') renderRail();
    if (typeof loadState === 'function') {
      try {
        await loadState(p.id, { force:true });
        refreshLine();
        if (typeof renderRail === 'function') renderRail();
      } catch {
        // Keep locally preserved acknowledged reviews if reconciliation fails.
      }
    }
  }
}
ACT['lt-accept'] = el => setTaskReviewed(el, true);
ACT['lt-accept-output'] = el => setTaskReviewed(el, true, {
  chosenOutput:el.dataset.path || '',
  chosenOutputs:el.dataset.path ? [el.dataset.path] : [],
  chosenOutputTitle:el.dataset.title || '',
  targetStepId:el.dataset.step || '',
});
ACT['lt-decline-outputs'] = el => {
  let paths = [];
  try { const parsed = JSON.parse(el.dataset.paths || '[]'); if (Array.isArray(parsed)) paths = parsed.filter(Boolean); } catch {}
  return setTaskReviewed(el, true, {
    declined:true,
    declinedOutputs:paths,
    targetStepId:el.dataset.step || '',
  });
};
ACT['lt-unaccept'] = el => setTaskReviewed(el, false);
ACT['lt-decline-chip'] = el => {
  const lineId = el.dataset.line || S.route?.line, key = el.dataset.key || '', chip = el.dataset.chip || '';
  if (!lineId || !key || !chip) return;
  let set = LINE_LIFE.declineChips.get(key);
  if (!set) { set = new Set(); LINE_LIFE.declineChips.set(key, set); }
  if (set.has(chip)) set.delete(chip); else set.add(chip);
  const p = project(), l = lineById(p, lineId);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-footnotes-toggle'] = el => {
  const key = el.dataset.key || ''; if (!key) return;
  if (LINE_LIFE.footnotesOpen.has(key)) LINE_LIFE.footnotesOpen.delete(key);
  else LINE_LIFE.footnotesOpen.add(key);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-next-compose'] = el => {
  const ph = el.dataset.placeholder || 'Describe what you want…';
  const ta = $('.lp-dock .cmp-input');
  if (ta) {
    setHint(ta, ph);
    ta.focus();
  }
};
ACT['lt-rate-adj'] = el => {
  const lineId = el.dataset.line || S.route?.line, taskId = el.dataset.task;
  if (!lineId || !taskId) return;
  const key = `${lineId}:${taskId}`;
  if (LINE_LIFE.rateAdjust.has(key)) LINE_LIFE.rateAdjust.delete(key);
  else LINE_LIFE.rateAdjust.add(key);
  const p = project(), l = lineById(p, lineId);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-rate-set'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  const stepId = el.dataset.step, taskId = el.dataset.task, score = Number(el.dataset.score);
  if (!p || !l || !stepId || !Number.isFinite(score)) return;
  const s = stationById(l, stepId);
  if (!s) return;
  const rating = score >= 3.5 ? 'good' : 'bad';
  const note = 'you set it';
  const prev = { rating:s.rating, userScore:s.userScore, ratingNote:s.ratingNote };
  s.rating = rating;
  s.userScore = score;
  s.ratingNote = note;
  if (taskId) LINE_LIFE.rateAdjust.delete(`${l.id}:${taskId}`);
  refreshLine();
  try {
    await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/rate`, { method:'POST', body:{ step:stepId, rating, score, note } });
    if (typeof loadState === 'function') await loadState(p.id, { force:true });
    refreshLine();
  } catch (error) {
    Object.assign(s, prev);
    if (typeof toast === 'function') toast(error.message);
    refreshLine();
  }
};
ACT['lt-next-go'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  let askText = nextAsk(String(el.dataset.ask || '').trim());
  const title = String(el.dataset.title || 'Next step').trim();
  const key = String(el.dataset.key || askText);
  if (!p || !l || !askText) return;
  const busyKey = `${l.id}:${key}`;
  if (LINE_LIFE.nextBusy.has(busyKey)) return;
  if (el.dataset.decline === '1') {
    const chips = [...(LINE_LIFE.declineChips.get(key) || [])];
    const inputEl = $(`#lpNext .lt-decl-input`);
    const note = String(inputEl?.value ?? LINE_LIFE.declineNotes.get(key) ?? '').trim();
    const extras = [];
    if (chips.length) extras.push(`Direction preference: ${chips.join(', ')}.`);
    if (note) extras.push(`What was missing: ${note}`);
    if (extras.length) askText = `${askText} ${extras.join(' ')}`;
  }
  LINE_LIFE.nextBusy.add(busyKey);
  el.disabled = true;
  try {
    await sendFeedback(l, { text:askText });
    LINE_LIFE.declineChips.delete(key);
    LINE_LIFE.declineNotes.delete(key);
    LINE_LIFE.pendingScrollBottom = true;
    if (typeof loadState === 'function') await loadState(p.id, { force:true });
    refreshLine();
  } catch (error) {
    el.disabled = false;
    if (typeof toast === 'function') toast(error.message);
  } finally {
    LINE_LIFE.nextBusy.delete(busyKey);
  }
};
ACT['lt-next-off'] = el => {
  const lineId = el.dataset.line || S.route?.line, key = el.dataset.key || el.dataset.work || '';
  if (!lineId || !key) return;
  dismissNext(lineId, key);
  const p = project(), l = lineById(p, lineId);
  if (p && l) paintLineLifecycle(p, l);
};
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('input', e => {
    const inp = e.target;
    if (inp?.classList?.contains('lt-decl-input') && inp.dataset.declKey) {
      LINE_LIFE.declineNotes.set(inp.dataset.declKey, inp.value);
    }
  });
  document.addEventListener('change', e => {
    const sel = e.target;
    if (sel?.classList?.contains('lpp-wf-sel') && sel.value) {
      const l = lineById(project(), sel.dataset.line || S.route?.line);
      const s = l && lineStation(l, sel.value);
      if (l && s) {
        LINE_LIFE.wfHelperTab.delete(`${l.id}:${s.id}`);
        pickStep(l, s, { scroll:false });
        syncResultDetailsButtons(s.id);
      }
    }
  });
}
ACT['lt-change'] = el => {
  const l = lineById(project(), el.dataset.line || S.route?.line);
  const stepId = el.dataset.step || '', title = el.dataset.title || '';
  if (stepId && typeof ACT['line-refer'] === 'function') {
    ACT['line-refer']({ dataset:{ step:stepId } });
  }
  const ta = $('.lp-dock .cmp-input');
  if (ta) {
    if (title) {
      setHint(ta, `What should change in “${title}”?`);
    }
    ta.focus();
  }
};
ACT['life-start-left'] = el => {
  const prompt = String(el.dataset.prompt || '').trim();
  const l = lineById(project(), el.dataset.line || S.route?.line);
  if (el?.closest?.('#lpPanel') || lifePanelOpen(l)) {
    ACT['life-close-panel']();
  }
  const form = $('.lp-dock .composer'), ta = $('.lp-dock .cmp-input');
  if (!ta) return;
  ta.value = prompt;
  ta.dispatchEvent(new Event('input', { bubbles:true }));
  if (form && typeof syncComposer === 'function') syncComposer(form);
  if (typeof ta.scrollIntoView === 'function') ta.scrollIntoView({ block:'nearest' });
  ta.focus();
};
ACT['life-brief-toggle'] = () => {
  const p = project(), l = lineById(p, S.route?.line); if (!p || !l) return;
  // If a Work panel or Lifecycle drawer is open, close it and return to Brief on wide screens (or open Brief in drawer on narrow screens).
  if (S.lineSel) {
    ACT['panel-close']();
    if (!lineBriefDocked(l)) openLifecyclePanel('brief');
    return;
  }
  if (lifePanelOpen(l)) {
    if (LINE_LIFE.mode === 'brief') ACT['life-close-panel']();
    else openLifecyclePanel('brief');
    return;
  }
  const wide = typeof innerWidth === 'undefined' ? true : innerWidth > 1100;
  const mapped = window.CodeMapImpact?.enabled(l);
  if ((!lineTasksMode() || mapped) && wide && !(typeof EMBED !== 'undefined' && EMBED) && !$('#linePage')?.classList?.contains('has-browser')) {
    if (mapped) LINE_LIFE.shownMapBrief = LINE_LIFE.shownMapBrief === l.id ? null : l.id;
    else LINE_LIFE.briefHidden = !LINE_LIFE.briefHidden;
    syncBriefColumn(l);
  } else {
    openLifecyclePanel('brief');
  }
};
ACT['life-open-doc'] = el => {
  const docPath = el.dataset.doc;
  if (docPath && typeof openDoc === 'function') openDoc(docPath, el);
};
ACT['life-view-mode'] = () => {
  S.lineRawThread = !S.lineRawThread;
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) refreshLine();
};
ACT['life-open'] = el => openLifecyclePanel(el.dataset.mode || 'steps', el.dataset.arg || '');
ACT['life-open-brief'] = () => openLifecyclePanel('brief');
ACT['life-open-proof'] = el => openLifecyclePanel('proof', Number(el.dataset.relay) || 0);
ACT['life-close-panel'] = () => {
  closeLifePanelState();
  if (typeof ACT['panel-close'] === 'function') ACT['panel-close']();
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['life-goto-asks'] = el => {
  const l = lineById(project(), S.route?.line);
  if (el?.closest?.('#lpPanel') || lifePanelOpen(l)) ACT['life-close-panel']();
  const asks = $('#lpAsks'); if (!asks) return;
  if (typeof asks.scrollIntoView === 'function') asks.scrollIntoView({ block:'nearest' });
  else if (typeof scrollToLatest === 'function') scrollToLatest();
  (asks.querySelector('.q-choice') || asks.querySelector('.q-input'))?.focus({ preventScroll:true });
};
ACT['life-review-next'] = () => {
  const l = lineById(project(), S.route?.line), s = l && typeof nextToReview === 'function' ? nextToReview(l) : null;
  if (s) pickStep(l, s);
};
ACT['life-review-pair'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line); if (!l) return;
  const ids = String(el.dataset.steps || '').split(',').filter(Boolean);
  el.disabled = true;
  const todo = [], saved = new Set();
  for (const id of ids) {
    const s = stationById(l, id);
    if (!s || s.reviewed) continue;
    s.reviewed = true;
    todo.push(id);
  }
  if (!todo.length) { el.disabled = false; return; }
  try {
    for (const id of todo) {
      await act(l, 'review', { step:id, reviewed:true });
      saved.add(id);
    }
    refreshLine();
    if (typeof renderRail === 'function') renderRail();
  } catch (error) {
    const curL = lineById(project(), l.id) || l;
    for (const id of todo) {
      const s = stationById(curL, id);
      if (s) s.reviewed = saved.has(id);
    }
    el.disabled = false;
    toast(error.message);
    refreshLine();
    if (typeof loadState === 'function') {
      try {
        await loadState(p.id, { force:true });
        refreshLine();
        if (typeof renderRail === 'function') renderRail();
      } catch {}
    }
  }
};
ACT['life-chl-fb'] = async el => {
  const id = el.dataset.chl, helpful = el.dataset.helpful !== '0';
  if (!id || typeof api !== 'function') return;
  el.disabled = true;
  try {
    const res = await api(`/challengers/${encodeURIComponent(id)}/feedback`, { method:'POST', body:{ helpful } });
    if (typeof takeChallengers === 'function') takeChallengers(res);
    if (typeof toast === 'function') toast(helpful ? 'Marked helpful — PenEcho keeps trusting this Challenger' : 'Noted — PenEcho will keep this quieter');
  } catch (err) {
    el.disabled = false;
    if (typeof toast === 'function') toast(err.message);
  }
};

// Design 3 — No Boxes inline workflow findings & closure actions
ACT['lt-findings-toggle'] = el => {
  const key = el.dataset.key || '';
  if (!key) return;
  const cur = LINE_LIFE.findingsListOpen.has(key) ? LINE_LIFE.findingsListOpen.get(key) : true;
  LINE_LIFE.findingsListOpen.set(key, !cur);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-finding-toggle'] = el => {
  const key = el.dataset.key || '';
  if (!key) return;
  if (LINE_LIFE.findingDetailOpen.has(key)) LINE_LIFE.findingDetailOpen.delete(key);
  else LINE_LIFE.findingDetailOpen.add(key);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-round-issues-toggle'] = el => {
  const key = el.dataset.key || '';
  if (!key) return;
  if (LINE_LIFE.roundIssuesOpen.has(key)) LINE_LIFE.roundIssuesOpen.delete(key);
  else LINE_LIFE.roundIssuesOpen.add(key);
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
};
ACT['lt-fix-remaining'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  const askText = String(el.dataset.ask || '').trim();
  const label = String(el.dataset.label || 'Fix findings').trim();
  const key = String(el.dataset.key || askText);
  if (!p || !l || !askText) return;
  const busyKey = `${l.id}:${key}`;
  if (LINE_LIFE.fixBusy.has(busyKey)) return;
  LINE_LIFE.fixBusy.add(busyKey);
  el.disabled = true;
  try {
    await sendFeedback(l, { text:askText });
    LINE_LIFE.pendingScrollBottom = true;
    if (typeof loadState === 'function') await loadState(p.id, { force:true });
    refreshLine();
  } catch (error) {
    el.disabled = false;
    if (typeof toast === 'function') toast(error.message);
  } finally {
    LINE_LIFE.fixBusy.delete(busyKey);
  }
};

// Code block header actions (Copy + @ Refer in reply)
ACT['copy-code'] = el => {
  const fig = el.closest?.('.md-code');
  const code = fig?.querySelector?.('pre code')?.textContent ?? '';
  if (typeof copyText === 'function') copyText(code, 'Copied');
  el.classList.add('is-copied');
  const prev = el.innerHTML;
  el.innerHTML = typeof ic === 'function' ? ic('check', 14) : '✓';
  clearTimeout(el._cpTimer);
  el._cpTimer = setTimeout(() => {
    el.classList.remove('is-copied');
    if (el.isConnected) el.innerHTML = prev;
  }, 1500);
};
ACT['refer-code'] = el => {
  const fig = el.closest?.('.md-code');
  const code = (fig?.querySelector?.('pre code')?.textContent ?? '').trimEnd();
  if (!code) return;
  const lang = fig?.dataset?.lang || '';
  const fence = code.includes('```') ? '~~~~' : '```';
  const lines = code.split('\n');
  const clipped = lines.length > 36 ? `${lines.slice(0, 36).join('\n')}\n// … (${lines.length - 36} more lines)` : code;
  const snippet = `${fence}${lang}\n${clipped}\n${fence}\n`;
  const chat = el.closest?.('.bt-chat');
  const ta = chat ? chat.querySelector('.bt-box textarea') : $('.lp-dock .cmp-input');
  if (ta && !ta.disabled) {
    const cur = ta.value;
    const prefix = cur && !cur.endsWith('\n') ? `${cur}\n\n` : cur;
    ta.value = `${prefix}${snippet}`;
    if (typeof Event === 'function') ta.dispatchEvent(new Event('input', { bubbles:true }));
    const panel = chat ? null : $('#lpPanel');
    if (!chat && S.panelPopped && typeof setPanelPopped === 'function') setPanelPopped(false);
    else if (panel && !panel.hidden && typeof getComputedStyle === 'function' && getComputedStyle(panel).position === 'absolute' && typeof ACT['panel-close'] === 'function') ACT['panel-close']();
    ta.focus?.();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    return;
  }
  if (typeof copyText === 'function') copyText(snippet, 'Copied code snippet');
};

// PenEcho Causal Echo: hovering or focusing a Challenger, Finding, Fix step, step row, or Relay Baton segment
// quietly illuminates the linked cause-and-effect chain across that task without adding any boxes.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  let echoNodes = [];
  const clearEcho = () => {
    if (!echoNodes.length) return;
    for (const n of echoNodes) n.classList.remove('is-echo', 'is-echo-chl', 'is-echo-fix', 'is-echo-seg', 'is-baton-hi', 'is-active');
    echoNodes = [];
  };
  const markEcho = (node, ...classes) => {
    if (!node) return;
    node.classList.add('is-echo', ...classes);
    echoNodes.push(node);
  };
  const highlightBatonSeg = (task, seg) => {
    if (!seg) return;
    markEcho(seg, 'is-echo-seg');
    const baton = seg.closest?.('.lt-baton');
    if (baton) markEcho(baton, 'is-baton-hi');
  };
  const applyEchoFrom = target => {
    clearEcho();
    if (!target || typeof target.closest !== 'function') return;
    const task = target.closest('#lpTasks .lt-row');
    if (!task) return;
    const baton = target.closest('.lt-baton-seg[data-echo-step], .lt-baton-seg[data-echo-run], .lt-baton-seg[data-echo-sub]');
    if (baton) {
      const bKey = baton.dataset.batonKey;
      if (bKey) {
        const tipStep = task.querySelector(`.lt-baton-step[data-baton-step="${CSS.escape(bKey)}"]`);
        if (tipStep) markEcho(tipStep, 'is-active');
      }
      if (baton.dataset.echoStep) {
        const sid = baton.dataset.echoStep;
        const stepRow = task.querySelector(`.wf-step-row[data-wf-step="${CSS.escape(sid)}"]`)
          || task.querySelector(`.lt-wfa-step[data-wf-step="${CSS.escape(sid)}"]`);
        const isFix = baton.dataset.echoKind === 'fix';
        markEcho(stepRow, isFix ? 'is-echo-fix' : 'is-echo');
        if (baton.dataset.echoKind === 'check') {
          const fls = [...task.querySelectorAll(`.lt-fl[data-echo-rev="${CSS.escape(sid)}"]`)];
          if (fls.length) fls.forEach(r => markEcho(r, 'is-echo-chl'));
          else markEcho(task.querySelector(`.lt-found[data-echo-rev="${CSS.escape(sid)}"]`), 'is-echo-chl');
        } else if (isFix) {
          const fixed = [...task.querySelectorAll(`.lt-fl[data-echo-fix="${CSS.escape(sid)}"]`)];
          if (fixed.length) fixed.forEach(r => markEcho(r, 'is-echo-fix'));
          else markEcho(task.querySelector(`.lt-found[data-echo-fix-found="${CSS.escape(sid)}"]`), 'is-echo-fix');
        }
      } else if (baton.dataset.echoSub) {
        const sid = baton.dataset.echoSub;
        const subRow = task.querySelector(`.subl-row[data-sub-line="${CSS.escape(sid)}"]`)
          || task.querySelector(`.subl-settled-lk[data-line="${CSS.escape(sid)}"]`);
        markEcho(subRow, 'is-echo');
      } else if (baton.dataset.echoRun) {
        const runRow = task.querySelector(`.ln-run[data-step="${CSS.escape(baton.dataset.echoRun)}"]`)
          || (baton.dataset.echoKind === 'synth' ? task.querySelector('.lt-jhead.is-direct') : null);
        markEcho(runRow, 'is-echo');
      }
      return;
    }
    const chlBtn = target.closest('.wf-h-name[data-echo-chl]');
    if (chlBtn) {
      const cid = chlBtn.dataset.echoChl;
      const stepRow = chlBtn.closest('.wf-step-row[data-wf-step]');
      const matched = [...task.querySelectorAll(`.lt-fl[data-echo-chl="${CSS.escape(cid)}"]`)];
      const list = matched.length ? matched : [...task.querySelectorAll('.lt-fl[data-echo-finding]:not([data-echo-chl])')];
      const fixes = new Set();
      for (const fl of list) {
        markEcho(fl, 'is-echo-chl');
        if (fl.dataset.echoFix) fixes.add(fl.dataset.echoFix);
      }
      if (!list.length) {
        markEcho(task.querySelector(`.lt-found[data-echo-chl-found="${CSS.escape(cid)}"]`), 'is-echo-chl');
      }
      for (const fid of fixes) {
        markEcho(task.querySelector(`.wf-step-row[data-echo-fix-row="${CSS.escape(fid)}"]`), 'is-echo-fix');
        highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(fid)}"]`));
      }
      if (stepRow?.dataset.wfStep) {
        highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(stepRow.dataset.wfStep)}"]`));
      }
      return;
    }
    const fl = target.closest('.lt-fl[data-echo-finding]');
    if (fl) {
      if (fl.dataset.echoChl) {
        markEcho(task.querySelector(`.wf-h-name[data-echo-chl="${CSS.escape(fl.dataset.echoChl)}"]`), 'is-echo-chl');
      }
      if (fl.dataset.echoRev) {
        highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(fl.dataset.echoRev)}"]`));
      }
      if (fl.dataset.echoFix) {
        markEcho(task.querySelector(`.wf-step-row[data-echo-fix-row="${CSS.escape(fl.dataset.echoFix)}"]`), 'is-echo-fix');
        highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(fl.dataset.echoFix)}"]`));
      }
      return;
    }
    const fixRow = target.closest('.wf-step-row[data-echo-fix-row], .lt-wfa-step[data-echo-fix-row]');
    if (fixRow) {
      const fid = fixRow.getAttribute('data-echo-fix-row') || fixRow.dataset.echoFixRow || '';
      const fixed = fid ? [...task.querySelectorAll(`.lt-fl[data-echo-fix="${CSS.escape(fid)}"]`)] : [];
      if (fixed.length) fixed.forEach(row => markEcho(row, 'is-echo-fix'));
      else if (fid) markEcho(task.querySelector(`.lt-found[data-echo-fix-found="${CSS.escape(fid)}"]`), 'is-echo-fix');
      const fixWfStep = fixRow.getAttribute('data-wf-step') || fixRow.dataset.wfStep || '';
      if (fixWfStep) {
        highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(fixWfStep)}"]`));
      }
      return;
    }
    const subRow = target.closest('.subl-row[data-sub-line], .subl-settled-lk[data-line]');
    if (subRow) {
      const sid = subRow.dataset.subLine || subRow.dataset.line;
      if (sid) {
        for (const seg of task.querySelectorAll(`.lt-baton-seg[data-echo-sub="${CSS.escape(sid)}"]`)) {
          highlightBatonSeg(task, seg);
        }
      }
      return;
    }
    const directHead = target.closest('.lt-jhead.is-direct');
    if (directHead) {
      highlightBatonSeg(task, task.querySelector('.lt-baton-seg[data-echo-kind="synth"]'));
      return;
    }
    const wfRow = target.closest('.wf-step-row[data-wf-step], .lt-wfa-step[data-wf-step]');
    if (wfRow) {
      const sid = wfRow.getAttribute('data-wf-step') || wfRow.dataset.wfStep || '';
      if (sid) highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-step="${CSS.escape(sid)}"]`));
      return;
    }
    const runRow = target.closest('.ln-run[data-step]');
    if (runRow) {
      highlightBatonSeg(task, task.querySelector(`.lt-baton-seg[data-echo-run="${CSS.escape(runRow.dataset.step)}"]`));
    }
  };
  document.addEventListener('mouseover', e => applyEchoFrom(e.target));
  document.addEventListener('focusin', e => applyEchoFrom(e.target));
  document.addEventListener('mouseout', e => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.('#lpTasks .lt-row')) clearEcho();
  });
  document.addEventListener('focusout', e => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.('#lpTasks .lt-row')) clearEcho();
  });
}
