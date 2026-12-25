// Answering an agent from the page.
async function answerFromBox(el, doc, opts, onChange) {
  // Structured options object from Reader.bind: { line, checked, expectedText, questionText, ownerProject }
  const legacy = el && typeof doc === 'string';
  const box = legacy ? { line: -1, checked: /\[[xX]\]/.test(doc), expectedText: '', questionText: '', boxLine: doc, ownerProject: project() } : (opts || {});
  if (legacy) { doc = el; el = null; }
  const owner = box.ownerProject || project();
  const patched = Number.isInteger(box.line) && box.line >= 0 && typeof toggleTaskLineInDoc === 'function'
    ? toggleTaskLineInDoc(doc.md, box.line, Boolean(box.checked), box.expectedText)
    : null;
  const boxLine = patched ? patched.line : (box.boxLine || '');
  const label = (boxLine.match(/\[[ xX]\]\s*(.+)$/) || [])[1]?.trim() || '';
  // Only a positive check inside the top-level "Questions for you" section under a matching question heading answers a structured question.
  if (box.checked && (box.questionSource || box.questionText) && label) {
    await loadState(owner.id, { force:true }).catch(() => {});
    const p = project(owner.id) || owner, l = lineOfDoc(p, doc);
    const q = l && openQuestions(l).find(x => x.text === box.questionText && x.options.includes(label));
    if (l && !l.archived && !l.closed && (box.questionSource || q)) {
      checkAnswerOk(await act(l, 'answer', box.questionSource ? { sourceHash:box.questionSource, sourceLine:box.line, answer:label } : { question:q.id, questionRev:l.questionRev, answer:label }, p));
      refreshAfterChange();
      return;
    }
    throw new Error('That question changed. Refresh and try again.');
  }
  const p = project(owner.id) || owner, l = lineOfDoc(p, doc);
  if (!patched || HOSTED?.read || l?.archived || l?.closed) {
    throw new Error('Only the answer to a question is yours to tick here.');
  }
  await saveDoc(p, doc, patched.md);
  onChange?.();
  refreshAfterChange();
}
function qDraftKey(lineId, req, revision, projectId = project()?.id, stepId = '') {
  const line = lineById(project(projectId), lineId);
  const step = stepId && line?.stations ? line.stations.find(st => st.id === stepId) : null;
  const rev = req === '__topic__' ? (revision ?? (step && 'questionRev' in step ? step.questionRev : line?.questionRev) ?? '') : (step?.asking?.launchId || line?.asking?.launchId || '');
  const scope = JSON.stringify([projectId, lineId, stepId, req === '__topic__' ? 'markdown' : 'tool']);
  const key = JSON.stringify([projectId, lineId, ...(stepId ? [stepId] : []), req, rev]);
  const previous = (S.qDraftScopes ||= {})[scope];
  if (req !== '__topic__' && previous && previous !== key && S.qDrafts) delete S.qDrafts[previous];
  S.qDraftScopes[scope] = key;
  return key;
}
function saveQDraft(lineId, req, qid, val, revision, stepId = '') {
  if (!req || !qid) return;
  const k = qDraftKey(lineId, req, revision, project()?.id, stepId);
  (S.qDrafts ||= {})[k] ||= {};
  S.qDrafts[k][qid] = val;
  if (req === '__topic__') syncQDraftUI(lineId);
}
function rememberQuestionDraft({ target:input }) {
  if (!input.classList?.contains('q-input')) return;
  const { line, qKind, req, q } = input.dataset, card = input.closest('.q-card');
  const stepId = input.dataset.step || card?.dataset.step || '';
  if (qKind === 'topic' || qKind === 'waiting') {
    saveQDraft(line, '__topic__', '__note', input.value, card?.dataset.questionRev, stepId);
  } else if (req && q && input.closest('[data-q-block]')?.dataset.qSecret !== '1') {
    saveQDraft(line, req, q, input.value, undefined, stepId);
  }
}
function choiceKeydown(event) {
  const choice = event.target.closest?.('.q-choice');
  if (!choice || !['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'].includes(event.key)) return;
  const choices = [...choice.parentElement.querySelectorAll('.q-choice')];
  const delta = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1;
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (choices.indexOf(choice) + delta + choices.length) % choices.length;
  event.preventDefault();
  choices[index].focus();
}
function clearQDraft(lineId, req, stepId = '', launchId) {
  if (launchId !== undefined) {
    const key = JSON.stringify([project()?.id, lineId, ...(stepId ? [stepId] : []), req, launchId]);
    if (S.qDrafts) delete S.qDrafts[key];
    return;
  }
  if (req && S.qDrafts) delete S.qDrafts[qDraftKey(lineId, req, undefined, project()?.id, stepId)];
}
function checkAnswerOk(res) {
  if (res?.ok === false) throw new Error(res?.error || 'Could not send your answer.');
  return res;
}
function syncQDraftUI(lineId) {
  if (!lineId || typeof document === 'undefined' || !document.querySelectorAll) return;
  const draftsFor = el => {
    const card = el.closest?.('.q-card');
    const stepId = el.dataset?.step || card?.dataset?.step || '';
    return S.qDrafts?.[qDraftKey(lineId, '__topic__', card?.dataset?.questionRev, project()?.id, stepId)] || {};
  };
  const checkIcon = typeof ic === 'function' ? ic('check', 12) : '';
  for (const btn of document.querySelectorAll('[data-act="pick-q-opt"]')) {
    if (btn.dataset?.line !== lineId) continue;
    const on = draftsFor(btn)[btn.dataset.q || ''] === (btn.dataset.a ?? '');
    btn.classList?.toggle?.('is-picked', on);
    btn.setAttribute?.('aria-pressed', on ? 'true' : 'false');
    const dot = btn.querySelector?.('.q-opt-dot');
    if (dot) dot.innerHTML = on ? checkIcon : '';
  }
  for (const input of document.querySelectorAll('.q-input[data-q-kind="topic"], .q-input[data-q-kind="waiting"]')) {
    if (input.dataset?.line !== lineId) continue;
    const note = draftsFor(input).__note || '';
    if (input !== document.activeElement && input.value !== note) input.value = note;
    if (input.dataset.qKind !== 'topic') continue;
    const card = input.closest('.q-card');
    const hasChoices = Boolean(card.querySelector('.q-choice.is-picked'));
    const goWord = hasChoices && !note.trim() ? 'Send choices ↵' : 'Send reply ↵';
    const primary = card.querySelector('.q-go-btn');
    if (primary) {
      const label = typeof linesT === 'function' ? linesT(goWord) : goWord;
      if (primary.textContent !== label) primary.textContent = label;
    }
  }
}
ACT['pick-q-opt'] = el => {
  const lineId = el.dataset.line || '', qid = el.dataset.q || '', val = el.dataset.a ?? '';
  if (!lineId || !qid) return;
  const card = el.closest?.('.q-card');
  const stepId = el.dataset.step || card?.dataset?.step || '';
  const k = qDraftKey(lineId, '__topic__', card?.dataset?.questionRev, project()?.id, stepId);
  const drafts = (S.qDrafts ||= {})[k] ||= {};
  // On the Line page one question is answered by one click. With words already in its box the choice joins them, and Send takes both.
  const alone = Boolean(card?.closest?.('#lpTasks')) && card.classList.contains('is-topic-q') && !card.classList.contains('is-multi-q');
  const typed = card?.querySelector?.('.q-input')?.value || drafts.__note || '';
  if (alone && !String(typed).trim()) {
    if (card.getAttribute('aria-busy') === 'true') return;
    drafts[qid] = val;
    syncQDraftUI(lineId);
    card.setAttribute('aria-busy', 'true');
    return ACT['submit-q-topic'](el)?.finally?.(() => card.removeAttribute('aria-busy'));
  }
  if (drafts[qid] === val) delete drafts[qid];
  else drafts[qid] = val;
  syncQDraftUI(lineId);
};
ACT['submit-q-topic'] = async el => {
  const card = el.closest?.('.q-card') || null;
  const l = lineById(project(), el.dataset.line);
  if (!l) return;
  const input = card && $('.q-input', card);
  const stepId = el.dataset.step || card?.dataset?.step || '';
  const stepObj = stepId && l?.stations ? l.stations.find(st => st.id === stepId) : null;
  const revision = card?.dataset.questionRev || '';
  const currentRev = (stepObj && 'questionRev' in stepObj ? stepObj.questionRev : l.questionRev) || '';
  if ((card?.dataset.project && card.dataset.project !== project().id) || revision !== currentRev) {
    toast('The questions changed. Review the updated choices before replying.');
    return;
  }
  const k = qDraftKey(l.id, '__topic__', revision, project()?.id, stepId);
  const drafts = { ...(S.qDrafts?.[k] || {}) };
  if (input && typeof input.value === 'string') drafts.__note = input.value;
  if (card?.querySelectorAll) {
    for (const btn of card.querySelectorAll('.q-choice.is-picked[data-q][data-a]')) {
      if (!(btn.dataset.q in drafts)) drafts[btn.dataset.q] = btn.dataset.a;
    }
  }
  const note = String(drafts.__note || '').trim();
  const openQs = stepObj ? workQuestions(l, stepObj) : openQuestions(l);
  // One Send: the picked choices and the typed text always go together; either alone is enough.
  const pickedAnswers = {};
  for (const q of openQs) {
    const val = typeof drafts[q.id] === 'string' ? drafts[q.id].trim() : '';
    if (val) pickedAnswers[q.id] = val;
  }
  const pickedCount = Object.keys(pickedAnswers).length;
  if (!pickedCount && !note) { input?.focus?.(); return; }
  let body;
  if (openQs.length === 0) {
    body = { question:'__waiting__', answer:note, note };
  } else if (openQs.length === 1) {
    const only = openQs[0], sel = pickedAnswers[only.id] || '';
    body = sel && note ? { question:only.id, answer:sel, note } : { question:only.id, answer:sel || note };
  } else if (pickedCount > 0) {
    body = { answers:pickedAnswers, ...(note ? { note } : {}) };
  } else {
    body = { question:'__waiting__', answer:note, note };
  }
  if (stepId) body.stepId = stepId;
  if (revision) body.questionRev = revision;
  try {
    checkAnswerOk(await api(topicApi(project(), l, 'answer'), { method:'POST', body }));
    if (S.qDrafts) delete S.qDrafts[k];
    await loadState(project().id, { force:true });
    refreshAfterChange();
  } catch (error) {
    toast(error.message);
  }
};
ACT['answer-q'] = async el => {
  const l = lineById(project(), el.dataset.line), q = l.questions.find(x => x.id === el.dataset.q);
  // The question leaves at once; the agent it was waiting for carries on behind it.
  try { checkAnswerOk(await actAtOnce(l, 'answer', { question:q.id, answer:el.dataset.a }, x => { x.questions = (x.questions || []).filter(y => y.id !== q.id); return true; })); }
  catch (error) { toast(error.message); }
};
ACT['answer-q-custom'] = async el => {
  if (el.closest?.('.q-card')?.classList?.contains('is-topic-q')) return ACT['submit-q-topic'](el);
  const card = el.closest?.('.q-card'), input = card && $('.q-input', card), answer = input?.value?.trim() || '';
  if (!answer) { input?.focus?.(); return; }
  const l = lineById(project(), el.dataset.line), q = l?.questions?.find(x => x.id === el.dataset.q);
  if (!l || !q) return;
  try {
    checkAnswerOk(await actAtOnce(l, 'answer', { question:q.id, answer }, x => { x.questions = (x.questions || []).filter(y => y.id !== q.id); return true; }));
    clearQDraft(l.id, '__topic__');
  } catch (error) {
    const liveCard = document.querySelector(`.q-card[data-q-card="${CSS.escape ? CSS.escape(q.id) : q.id}"]`) || card;
    const liveInput = liveCard && $('.q-input', liveCard);
    if (liveInput) { liveInput.value = answer; liveInput.focus?.(); }
    toast(error.message);
  }
};
// The small tasks in a Work's result. Done asks for an optional link first; Skip and Undo save at once.
function taskFromEl(el) {
  const card = el?.closest?.('.lp-task[data-task-index]');
  const l = lineById(project(), card?.dataset?.line || el?.dataset?.line || '');
  const s = l && stationById(l, card?.dataset?.step || el?.dataset?.step || '');
  const index = Number(card?.dataset?.taskIndex ?? el?.dataset?.index);
  const task = s && Number.isInteger(index) && Array.isArray(s.tasks) ? s.tasks[index] || null : null;
  return { l, s, index, task, card };
}
async function saveTaskChoice(l, s, index, state, link = '', expected = '') {
  try {
    await act(l, 'task', { step:s.id, index, state, ...(state === 'done' ? { link:String(link || '').trim() } : {}), ...(expected ? { expected } : {}) });
    S.taskEdit = null;
    if (typeof refreshAfterChange === 'function') refreshAfterChange(); else refreshLine();
  } catch (error) {
    toast(error.message);
  }
}
ACT['task-done'] = el => {
  const { l, s, index, task, card } = taskFromEl(el);
  if (!l || !s || !task) return;
  S.taskEdit = taskEditKey(l, s, index);
  refreshLine();
  const live = (index >= 0 && $(`.lp-task[data-step="${s.id}"][data-task-index="${index}"]`)) || card;
  const input = live && $('.lp-task-link', live);
  input?.focus?.();
};
ACT['task-cancel'] = () => { S.taskEdit = null; refreshLine(); };
ACT['task-save'] = el => {
  const { l, s, index, task, card } = taskFromEl(el);
  if (!l || !s || !task) return;
  const link = card ? $('.lp-task-link', card)?.value || '' : '';
  return saveTaskChoice(l, s, index, 'done', link, task.text);
};
ACT['task-skip'] = el => {
  const { l, s, index, task } = taskFromEl(el);
  if (!l || !s || !task) return;
  return saveTaskChoice(l, s, index, 'skipped', '', task.text);
};
ACT['task-undo'] = el => {
  const { l, s, index, task } = taskFromEl(el);
  if (!l || !s || !task) return;
  return saveTaskChoice(l, s, index, 'open', '', task.text);
};
ACT['task-copy'] = async el => {
  const { task } = taskFromEl(el);
  if (task?.copy) await copyText(task.copy, 'Copied');
};
ACT['pick-tool-opt'] = el => {
  const block = el.closest('[data-q-block]');
  if (!block) return;
  for (const btn of $$('[data-act="pick-tool-opt"]', block)) {
    const on = btn === el;
    btn.classList.toggle('is-picked', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const input = $('.q-input', block);
  if (input) input.value = '';
  const stepId = el.dataset.step || el.closest?.('.q-card')?.dataset?.step || '';
  if (block.dataset.qSecret !== '1') saveQDraft(el.dataset.line || '', el.dataset.req || '', el.dataset.q || '', el.dataset.a || '', undefined, stepId);
};
ACT['answer-tool'] = async el => {
  const l = lineById(project(), el.dataset.line);
  if (!l) return;
  const req = el.dataset.req || '', stepId = el.dataset.step || '', launchId = el.dataset.launch || '', qid = el.dataset.q || '', val = el.dataset.a || '';
  try {
    checkAnswerOk(await actAtOnce(l, 'answer', { requestId:req, ...(stepId ? { stepId } : {}), ...(launchId ? { launchId } : {}), question:qid, answer:val, answers:qid ? { [qid]:val } : undefined }, x => {
      const targetStep = stepId && stationById(x, stepId);
      if (targetStep && targetStep.asking) targetStep.asking = null;
      if (x.asking && (!stepId || !x.asking.step || x.asking.step === stepId)) x.asking = null;
      return true;
    }));
    clearQDraft(l.id, req, stepId, launchId);
  } catch (error) { toast(error.message); }
};
ACT['answer-tool-multi'] = async el => {
  const block = el.closest('[data-q-block]') || el.closest('.q-card'), l = lineById(project(), el.dataset.line);
  if (!block || !l) return;
  const checks = [...$$('.q-checks input[type="checkbox"]:checked', block)].map(x => x.value).filter(Boolean);
  if (!checks.length) { toast('Select at least one option.'); return; }
  const req = el.dataset.req || '', stepId = el.dataset.step || '', launchId = el.dataset.launch || '', qid = el.dataset.q || '';
  try {
    checkAnswerOk(await actAtOnce(l, 'answer', { requestId:req, ...(stepId ? { stepId } : {}), ...(launchId ? { launchId } : {}), question:qid, answer:checks.join(', '), answers:{ [qid]:checks } }, x => {
      const targetStep = stepId && stationById(x, stepId);
      if (targetStep && targetStep.asking) targetStep.asking = null;
      if (x.asking && (!stepId || !x.asking.step || x.asking.step === stepId)) x.asking = null;
      return true;
    }));
    clearQDraft(l.id, req, stepId, launchId);
  } catch (error) { toast(error.message); }
};
ACT['answer-tool-all'] = async el => {
  const card = el.closest('.q-card'), l = lineById(project(), el.dataset.line);
  if (!card || !l) return;
  const req = el.dataset.req || '', stepId = el.dataset.step || card.dataset.step || '', launchId = el.dataset.launch || '';
  const blocks = [...$$('[data-q-block]', card)];
  const answers = {};
  for (const block of blocks) {
    const qid = block.dataset.qBlock || '';
    const isMulti = block.dataset.qMultiSelect === '1';
    const input = $('.q-input', block);
    const typed = input?.value?.trim() || '';
    if (isMulti) {
      const checks = [...$$('.q-checks input[type="checkbox"]:checked', block)].map(x => x.value).filter(Boolean);
      const list = typed ? [...checks, typed] : checks;
      if (!list.length) { toast('Please answer every question before submitting.'); input?.focus(); return; }
      answers[qid] = list;
      if (block.dataset.qSecret !== '1') saveQDraft(l.id, req, qid, list, undefined, stepId);
    } else {
      const picked = $('[data-act="pick-tool-opt"].is-picked', block)?.dataset?.a || '';
      const val = typed || picked;
      if (!val) { toast('Please answer every question before submitting.'); input?.focus(); return; }
      answers[qid] = val;
      if (block.dataset.qSecret !== '1') saveQDraft(l.id, req, qid, val, undefined, stepId);
    }
  }
  try {
    checkAnswerOk(await actAtOnce(l, 'answer', { requestId:req, ...(stepId ? { stepId } : {}), ...(launchId ? { launchId } : {}), answers }, x => {
      const targetStep = stepId && stationById(x, stepId);
      if (targetStep && targetStep.asking) targetStep.asking = null;
      if (x.asking && (!stepId || !x.asking.step || x.asking.step === stepId)) x.asking = null;
      return true;
    }));
    clearQDraft(l.id, req, stepId, launchId);
  } catch (error) { toast(error.message); }
};
ACT['answer-tool-custom'] = async el => {
  const card = el.closest('.q-card'), input = card && $('.q-input', card), typed = input?.value?.trim() || '';
  // A question with several answers sends what is ticked together with what is typed.
  const ticked = card ? $$('.q-checks input', card).filter(x => x.checked).map(x => x.value).filter(Boolean) : [];
  const list = typed ? [...ticked, typed] : ticked, answer = list.join(', ');
  if (!answer) { input?.focus(); return; }
  const l = lineById(project(), el.dataset.line);
  if (!l) return;
  const req = el.dataset.req || '', stepId = el.dataset.step || card?.dataset?.step || '', launchId = el.dataset.launch || '', qid = el.dataset.q || '';
  const isSecret = input?.type === 'password';
  try {
    checkAnswerOk(await actAtOnce(l, 'answer', { requestId:req, ...(stepId ? { stepId } : {}), ...(launchId ? { launchId } : {}), question:qid, answer, answers:qid ? { [qid]:ticked.length ? list : answer } : undefined }, x => {
      const targetStep = stepId && stationById(x, stepId);
      if (targetStep && targetStep.asking) targetStep.asking = null;
      if (x.asking && (!stepId || !x.asking.step || x.asking.step === stepId)) x.asking = null;
      return true;
    }));
    clearQDraft(l.id, req, stepId, launchId);
  } catch (error) {
    if (!isSecret) saveQDraft(l.id, req, qid, ticked.length ? ticked : typed, undefined, stepId);
    const liveCard = document.querySelector(`.q-card[data-req-card="${CSS.escape ? CSS.escape(req) : req}"]`) || card;
    const liveInput = liveCard && $('.q-input', liveCard);
    if (liveCard) for (const box of $$('.q-checks input', liveCard)) box.checked = ticked.includes(box.value);
    if (liveInput && !isSecret) { liveInput.value = typed; liveInput.focus(); }
    toast(error.message);
  }
};
// Any click on a line leads to the same page, at that place on it.
// A line in the sidebar may be in another project: that project opens on it, where you left it if it is the line you left.
ACT['open-line'] = el => {
  if (typeof railExpandParent === 'function') railExpandParent(el);
  const lineId = typeof savedId === 'function' ? savedId(el.dataset.line) : el.dataset.line;
  if (!lineId) return;
  const targetP = el.dataset.p || S.cur;
  if (targetP && typeof forgetMissingLine === 'function') forgetMissingLine(targetP, lineId);
  if (el.dataset.p && (el.dataset.p !== S.cur || !S.data[el.dataset.p])) {
    const last = lastProjectRoute(el.dataset.p);
    switchProject(el.dataset.p, { route:last.view === 'line' && last.line === lineId ? last : { view:'line', line:lineId } });
    return;
  }
  const fromParent = el.dataset.fromParent && typeof savedId === 'function' ? savedId(el.dataset.fromParent) : el.dataset.fromParent;
  const p = project(), parent = fromParent && p && lineById(p, fromParent);
  const lineOrigin = parent && lineId !== parent.id ? {
    project:S.cur,
    line:lineId,
    fromLine:parent.id,
    fromCode:parent.code || parent.id,
    fromTitle:parent.title || parent.code || parent.id,
    top:$('#lpScroll')?.scrollTop || 0,
    parentOrchestratorOrigin:lineOrchestratorOrigin(S.cur, parent.id) || null,
    parentHomeLinesOrigin:typeof currentHomeLinesOrigin === 'function' ? currentHomeLinesOrigin(S.cur, parent.id) : null,
  } : null;
  go({ view:'line', line:lineId }, { from:el, ...(lineOrigin ? { lineOrigin } : {}) });
};
ACT['open-step'] = el => {
  const lineId = typeof savedId === 'function' ? savedId(el.dataset.line) : el.dataset.line;
  const stepId = typeof savedId === 'function' ? savedId(el.dataset.step) : el.dataset.step;
  if (!lineId) return;
  if (S.cur && typeof forgetMissingLine === 'function') forgetMissingLine(S.cur, lineId);
  const l = lineById(project(), lineId), s = l && stationById(l, stepId);
  go({ view:'line', line:lineId, step:s?.toReview ? nextToReview(l).id : stepId }, { from:el });
};
const STARTS = new Set(['start', 'retry']);
ACT['continue-work'] = async el => {
  const l = lineById(project(), el.dataset.line), step = el.dataset.step;
  if (!l || !can('continue-work') || !stationById(l, step)?.canContinue) return;
  try {
    await actAtOnce(l, 'continue', { step }, line => {
      const work = stationById(line, step);
      if (!work?.canContinue) return false;
      if (line.continueStep === step) {
        lineStarts(work.agent)(line);
        Object.assign(line, { canContinue:false, continueStep:'', why:'' });
      } else line.running = true;
      Object.assign(work, { state:'active', canContinue:false, off:'', why:'', stopWhy:'', resetsAt:'', now:'Continuing…' });
      return true;
    });
  } catch (error) { toast(error.message); }
};
ACT['line-do'] = async el => {
  const p = project(), verb = el.dataset.verb;
  let l = lineById(p, el.dataset.line);
  el.disabled = true;
  // Stop works while an agent is still starting (PE-600): the server ends the start before the agent runs, so the line no longer shows it starting.
  if (verb === 'stop') letStartGo(l);
  // Start and Try again show the line working at once; the agent starts behind it.
  try {
    if (!l) {
      await loadState(p.id, { force:true, needs:{ lines:[el.dataset.line] } });
      if (project()?.id !== p.id) return;
      l = lineById(project(), el.dataset.line);
      if (!l) throw Error('This Task is no longer available.');
    }
    const starts = STARTS.has(verb), result = await (starts ? actAtOnce(l, verb, {}, lineStarts('')) : act(l, verb));
    if (starts && result === false) { el.disabled = false; return; }
    refreshAfterChange();
  }
  catch (error) { el.disabled = false; toast(error.message); }
};
// Stop on one Work: the others at work on the line go on. Stop on the line (line-do) ends them all.
ACT['work-stop'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!l || !s) return;
  el.disabled = true; el.setAttribute('aria-busy', 'true');
  letStartGo(l);
  try { await act(l, 'stop', { step:el.dataset.step }); refreshAfterChange(); }
  catch (error) { el.disabled = false; el.removeAttribute('aria-busy'); toast(error.message); }
};
ACT['discard-work'] = async el => {
  const l = lineById(project(), el.dataset.line);
  S.discardAsk = null;
  el.disabled = true;
  try { await act(l, 'discard', { step:el.dataset.step }); refreshAfterChange(); }
  catch (error) { el.disabled = false; toast(error.message); }
};
// Send again: the failed Work leaves, its Ask is Not sent where it was, and Run with or Paste there picks who does it this time.
ACT['resend-work'] = async el => {
  const l = lineById(project(), el.dataset.line);
  el.disabled = true;
  try {
    const r = await act(l, 'resend', { step:el.dataset.step });
    refreshAfterChange();
    requestAnimationFrame(() => drawOldWorksFrom(lineItem(r?.steps?.[0] || ''))?.scrollIntoView({ block:'center', behavior:'smooth' }));
  } catch (error) { el.disabled = false; toast(error.message); }
};
// Out of the queue: the Work goes, its Ask is Not sent where Asks wait, and the Work running now carries on.
// Waves away what the agent asked: nothing is sent and the line stops waiting for an answer.
ACT['dismiss-q'] = async el => {
  const l = lineById(project(), el.dataset.line);
  if (!l) return;
  el.disabled = true;
  try {
    await act(l, 'dismiss-questions', el.dataset.step ? { step:el.dataset.step } : {});
    refreshAfterChange();
  } catch (error) { el.disabled = false; toast(error.message); }
};
