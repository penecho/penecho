// Marking Works as reviewed, one or a whole tree.
// One click, without opening the Work. The box, the panel, the count and the line follow at once, and go back if it could not be saved.
function showReviewed(p, l, s) {
  settleEnd(l);
  const box = document.getElementById(`item-${s.id}`), head = $('#lppHead');
  box?.classList.toggle('is-reviewed', s.reviewed);
  $$('.lp-mark').filter(m => m.dataset.step === s.id).forEach(m => { m.setAttribute('aria-checked', s.reviewed); m.setAttribute('aria-label', reviewSay(s)); m.title = reviewSay(s); });
  // The same elements stay, so the tick moves and the keyboard stays on it.
  if (box) box.dataset.h = itemHTML(p, l, s);
  if (head && S.lineSel?.id === s.id) head.dataset.h = panelHead(l, s);
  // The footer's Reviewed is the same tick: it moves in place, and syncPanelFoot redraws the rest.
  refreshLine();
  if (typeof renderRail === 'function') renderRail();
}
ACT['work-reviewed'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  const on = !s.reviewed, step = s.id;
  s.reviewed = on;
  showReviewed(p, l, s);
  try { await act(l, 'review', { step, reviewed:on }); refreshLine(); if (typeof renderRail === 'function') renderRail(); }
  catch (error) {
    const line = lineById(project(), l.id), back = line && stationById(line, step);
    if (back) { back.reviewed = !on; showReviewed(project(), line, back); }
    toast(error.message);
  }
};
async function saveWorkRating(lineId, stepId, rating, note) {
  const p = project(), l = lineById(p, lineId), s = l && stationById(l, stepId);
  if (!s) return;
  const prev = { rating:s.rating || '', ratingNote:s.ratingNote || '' };
  const nextRating = rating || '';
  const nextNote = nextRating ? (note !== undefined ? String(note).replace(/\s+/g, ' ').trim().slice(0, 280) : (s.ratingNote || '')) : '';
  if (nextRating) s.rating = nextRating; else delete s.rating;
  if (nextNote) s.ratingNote = nextNote; else delete s.ratingNote;
  if (S.route.view === 'line') refreshLine();
  else if (S.route.view === 'stats' && typeof refreshStats === 'function') refreshStats(true);
  try {
    await act(l, 'rate', { step:stepId, rating:nextRating || null, ...(note !== undefined ? { note:nextNote } : {}) });
    if (S.route.view === 'line') refreshLine();
    else if (S.route.view === 'stats' && typeof refreshStats === 'function') {
      refreshStats(true);
      if (typeof loadOrchestrator === 'function') loadOrchestrator(project(), true);
    }
  } catch (error) {
    const line = lineById(project(), l.id), back = line && stationById(line, stepId);
    if (back) {
      if (prev.rating) back.rating = prev.rating; else delete back.rating;
      if (prev.ratingNote) back.ratingNote = prev.ratingNote; else delete back.ratingNote;
    }
    if (S.route.view === 'line') refreshLine();
    else if (S.route.view === 'stats' && typeof refreshStats === 'function') {
      refreshStats(true);
      if (typeof loadOrchestrator === 'function') loadOrchestrator(project(), true);
    }
    toast(error.message);
  }
}
ACT['work-rate'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!s) return;
  const picked = el.dataset.rating;
  const next = s.rating === picked ? '' : picked;
  await saveWorkRating(l.id, s.id, next);
};
ACT['work-rate-note'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!s || !s.rating) return;
  const box = el.closest('[data-rate-box]') || document;
  const input = box.querySelector(`.rate-note-input[data-step="${CSS.escape(s.id)}"]`) || box.querySelector('.rate-note-input');
  await saveWorkRating(l.id, s.id, s.rating, input ? input.value : '');
};
function todoMark(l, p = project()) {
  const canMark = typeof canMarkTodo === 'function' ? canMarkTodo : (LINE_STATUS.canMarkTodo || canTodo);
  if ((typeof HOSTED !== 'undefined' && HOSTED?.read) || typeof l.todo !== 'boolean' || !canMark(l)) return '';
  const on = isTodo(l);
  return `<button type="button" class="btn sm ghost-b lp-todo" data-act="line-todo" data-line="${esc(l.id)}" aria-pressed="${on}" title="${on ? 'Restore the usual review or finished status' : 'Keep this Task pending without marking any Run reviewed'}"${S.lineTodoSaving?.has(`${p.id}:${l.id}`) ? ' disabled aria-busy="true"' : ''}>${ic('box', 14)}${on ? 'Clear todo' : 'Mark todo'}</button>`;
}
// Review and Todo are separate choices. Accept Todo immediately after Review,
// but write it second because review-all clears Todo on the server.
const lineMarks = new Map();
const lineMarkSnapshot = l => ({
  todo:l.todo, status:l.status, landed:l.landed, asking:l.asking,
  questions:Array.isArray(l.questions) ? l.questions.slice() : l.questions,
  stations:new Map(l.stations.map(s => [s.id, { state:s.state, off:s.off, reviewed:s.reviewed }])),
});
function applyLineMark(l, op) {
  if (typeof l.todo === 'boolean') l.todo = op.todo;
  for (const s of l.stations) if (op.reviewed?.includes(s.id) && canReview(s)) s.reviewed = true;
  if (op.endLine) {
    if (!['ready', 'landed'].includes(lineState(l))) { l.status = 'done'; l.landed = true; }
    l.asking = null;
    if (Array.isArray(l.questions)) l.questions = [];
    for (const s of l.stations) {
      if (isWork(s) && (s.state === 'error' || s.state === 'wait' || (op.endOpen && s.state === 'todo'))) { s.state = 'off'; s.off = 'stopped'; if (op.reviewEnded !== false) s.reviewed = true; }
      else if (isEnd(s) && s.state === 'todo') s.state = 'done';
    }
  }
}
function replayLineMarks(l, entry) {
  l.todo = entry.base.todo;
  if (entry.endTouched) {
    l.status = entry.base.status; l.landed = entry.base.landed;
    l.asking = entry.base.asking;
    if (Array.isArray(entry.base.questions)) l.questions = entry.base.questions.slice();
  }
  for (const s of l.stations) {
    const had = entry.base.stations.get(s.id);
    if (!had) continue;
    if (entry.endTouched) { s.state = had.state; s.off = had.off; }
    if ((entry.touched.has(s.id) || entry.endTouched) && typeof had.reviewed === 'boolean') s.reviewed = had.reviewed;
  }
  for (const op of entry.pending) applyLineMark(l, op);
  settleEnd(l);
}
// State responses may arrive between the two clicks or their acknowledgments.
// Retain the raw values for rollback, then replay only these pending choices.
const treeMarks = new Map();
function keepLineMarks(p) {
  for (const [key, entry] of lineMarks) {
    if (entry.project !== p.id) continue;
    const l = lineById(p, entry.line); if (!l) continue;
    entry.base = lineMarkSnapshot(l);
    entry.awaitingRead = false;
    replayLineMarks(l, entry);
    if (!entry.pending.length) lineMarks.delete(key);
  }
  for (const [, batch] of treeMarks) {
    if (batch.project !== p.id) continue;
    for (const [id, op] of batch.ops) {
      const l = lineById(p, id); if (!l) continue;
      applyLineMark(l, op);
      settleEnd(l);
    }
  }
}
function refreshLineMarks(p) {
  if (S.cur !== p.id) { renderRail(); return; }
  const focused = document.activeElement, act = focused?.dataset?.act, line = focused?.dataset?.line;
  refreshAfterChange();
  if (act === 'line-todo' && !focused.isConnected) $$('.lp-todo').find(b => b.dataset.line === line)?.focus({ preventScroll:true });
}
function saveLineMark(p, l, op) {
  const key = `${p.id}:${l.id}`, saving = S.lineMarkSaving ||= new Set(), todos = S.lineTodoSaving ||= new Set();
  let entry = lineMarks.get(key);
  if (!entry) {
    entry = { project:p.id, line:l.id, slug:l.slug, base:lineMarkSnapshot(l), touched:new Set(), endTouched:false, pending:[], tail:Promise.resolve() };
    lineMarks.set(key, entry);
  }
  for (const id of op.reviewed || []) entry.touched.add(id);
  if (op.endLine) entry.endTouched = true;
  entry.pending.push(op); saving.add(key);
  if (op.verb === 'todo') todos.add(key);
  replayLineMarks(l, entry); refreshLineMarks(p);
  entry.tail = entry.tail.then(async () => {
    try {
      // Bind the request to its original project even if the person navigates.
      await api(`${pathFor(entry.project)}/topics/${encodeURIComponent(entry.slug)}/${op.verb}`, { method:'POST', body:op.verb === 'todo' ? { todo:op.todo } : {} });
      entry.base.todo = op.todo;
      for (const id of op.reviewed || []) { const had = entry.base.stations.get(id); if (had) had.reviewed = true; }
      if (op.endLine) {
        if (!['ready', 'landed'].includes(lineState(entry.base))) { entry.base.status = 'done'; entry.base.landed = true; }
        entry.base.asking = null;
        if (Array.isArray(entry.base.questions)) entry.base.questions = [];
        for (const s of l.stations) {
          const had = entry.base.stations.get(s.id);
          if (!had) continue;
          if (isWork(s) && (had.state === 'error' || had.state === 'wait' || (op.endOpen && had.state === 'todo'))) { had.state = 'off'; had.off = 'stopped'; if (op.reviewEnded !== false) had.reviewed = true; }
          else if (isEnd(s) && had.state === 'todo') had.state = 'done';
        }
      }
      entry.awaitingRead = true;
      invalidateStateReads(p.id);
      // Todo can be changed again once it is saved, without waiting for the read below (PE-595).
      if (op.verb === 'todo') { todos.delete(key); refreshLineMarks(p); }
      // A failed refresh is not a failed write. Keep the acknowledged marks;
      // the next successful poll will reconcile them with the folder.
      try { await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }); }
      catch (error) { toast(error.message); }
    } catch (error) { toast(error.message); }
    finally {
      entry.pending.shift();
      if (op.verb === 'todo') todos.delete(key);
      const back = project(p.id) && lineById(project(p.id), entry.line);
      if (back) replayLineMarks(back, entry);
      invalidateStateReads(p.id);
      if (!entry.pending.length) { if (!entry.awaitingRead) lineMarks.delete(key); saving.delete(key); }
      refreshLineMarks(p);
    }
  });
  return entry.tail;
}
ACT['line-todo'] = async el => {
  const canMark = typeof canMarkTodo === 'function' ? canMarkTodo : (LINE_STATUS.canMarkTodo || canTodo);
  const p = project(), l = lineById(p, el.dataset.line); if (!l || !canMark(l)) return;
  if (S.lineTodoSaving?.has(`${p.id}:${l.id}`)) return;
  const focused = document.activeElement === el, route = S.route;
  const nextTodo = !isTodo(l);
  const nonFinished = nextTodo && !['ready', 'landed'].includes(lineState(l)) && lineState(l) !== 'notes';
  const hasQuestions = nextTodo && Boolean(l.asking || (l.questions || []).length);
  const endLine = nonFinished || hasQuestions;
  await saveLineMark(p, l, { verb:'todo', todo:nextTodo, endLine, endOpen:nonFinished, reviewEnded:false });
  // Native disabled buttons cannot retain keyboard focus. Restore it after
  // saving only if the person has stayed here and not focused another control.
  if (focused && S.cur === p.id && S.route === route && document.activeElement === document.body) $$('.lp-todo').find(b => b.dataset.line === l.id)?.focus({ preventScroll:true });
};
// Mark reviewed is offered whenever no job is working in the Line (PE-527, PE-773): it marks finished and stopped Works reviewed and ends stopped/waiting Lines.
const endStoppedButton = (p, l, cls = 'btn sm') => HOSTED?.read || !canMarkReviewed(l) ? '' : `<button type="button" class="${cls}" data-act="all-reviewed" data-line="${esc(l.id)}" title="Mark this Task reviewed"${S.lineMarkSaving?.has(`${p.id}:${l.id}`) ? ' disabled aria-busy="true"' : ''}>${ic('check', 14)}Mark reviewed</button>`;
// The To review card ticks every finished or stopped Work at once, clears Todo, ends non-working stopped/waiting Lines, and puts everything back if saving fails.
async function markLineReviewed(p, l) {
  if (!l || lineWorking(l)) return;
  const saving = S.lineMarkSaving ||= new Set(), key = `${p.id}:${l.id}`; if (saving.has(key)) return;
  const marked = l.stations.filter(s => canReview(s) && !s.reviewed);
  const nonFinished = !['ready', 'landed'].includes(lineState(l)) && lineState(l) !== 'notes';
  const hasQuestions = Boolean(l.asking || (l.questions || []).length);
  const endLine = nonFinished || hasQuestions;
  if (!marked.length && !l.todo && !endLine && !canMarkReviewed(l)) return;
  await saveLineMark(p, l, { verb:'review-all', todo:false, reviewed:marked.map(s => s.id), endLine, endOpen:nonFinished });
  if (typeof markLinesRead === 'function') markLinesRead(project(p.id) || p, [l.id]);
}
function hasSubtasksToReview(p, l) {
  const hosted = typeof HOSTED !== 'undefined' ? HOSTED : null;
  if (!p || !l || !l.orchestratorRef || hosted?.read || (hosted && !hosted.onComputer) || p.readOnly) return false;
  if (typeof subLinesOf !== 'function' || typeof reviewTreePlan !== 'function') return false;
  if (typeof allLines === 'function' && allLines(p).some(x => x.id !== l.id && x.orchestratorRef === l.orchestratorRef)) return false;
  const subs = subLinesOf(p, l);
  if (!subs.length) return false;
  const plan = reviewTreePlan(p, l);
  const subCount = plan.subMarkableCount + (!hosted ? plan.subStoppedCount + plan.subWaitingCount : 0);
  return Boolean(plan.canOpen && subCount > 0);
}
ACT['all-reviewed'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (!p || !l) return;
  if (hasSubtasksToReview(p, l)) { openReviewTreePopover(el, p, l); return; }
  return markLineReviewed(p, l);
};
function lineCanUnreview(l) {
  if (typeof canMarkUnreviewed === 'function') return canMarkUnreviewed(l);
  if (typeof LINE_STATUS !== 'undefined' && typeof LINE_STATUS.canUnreviewLine === 'function') return LINE_STATUS.canUnreviewLine(l);
  if (!l || l.archived || l.closed || (typeof lineWorking === 'function' && lineWorking(l)) || (typeof canMarkReviewed === 'function' && canMarkReviewed(l))) return false;
  const reviewCheck = typeof canReview === 'function' ? canReview : s => Boolean(s && s.kind === 'work' && s.state === 'done');
  return (l.stations || []).some(s => reviewCheck(s) && s.reviewed);
}
function refreshReviewedChange(p) {
  if (S.cur && S.cur !== p.id) { if (typeof renderRail === 'function') renderRail(); return; }
  if (typeof refreshAfterChange === 'function') { refreshAfterChange(); return; }
  refreshLine();
  if (typeof renderRail === 'function') renderRail();
}
async function unmarkLineReviewed(p, l, { steps = null, el = null } = {}) {
  if (!p || !l) return;
  const key = `${p.id}:${l.id}`, saving = S.lineMarkSaving ||= new Set();
  if (saving.has(key)) return;
  const reviewCheck = typeof canReview === 'function' ? canReview : s => Boolean(typeof LINE_STATUS !== 'undefined' && LINE_STATUS.canReview(s));
  const ids = Array.isArray(steps) && steps.length
    ? steps
    : (l.stations || []).filter(s => reviewCheck(s) && s.reviewed).map(s => s.id);
  if (!ids.length) return;
  const prev = new Map();
  for (const id of ids) {
    const s = stationById(l, id);
    if (s && s.reviewed) prev.set(id, s.reviewed);
  }
  if (!prev.size) return;
  saving.add(key);
  if (el) el.disabled = true;
  for (const id of prev.keys()) {
    const s = stationById(l, id);
    if (s) s.reviewed = false;
  }
  if (typeof settleEnd === 'function') settleEnd(l);
  const sum = S.cur && S.cur !== p.id && typeof summaryOf === 'function'
    ? summaryOf(p.id)?.lines?.find(x => x.id === l.id)
    : null;
  const prevSum = sum ? { shown:sum.shown, canReviewLine:sum.canReviewLine, canUnreviewLine:sum.canUnreviewLine } : null;
  if (sum) {
    if (typeof shownState === 'function') sum.shown = shownState(l);
    if (typeof canMarkReviewed === 'function') sum.canReviewLine = canMarkReviewed(l);
    sum.canUnreviewLine = false;
  }
  refreshReviewedChange(p);
  const saved = new Set();
  try {
    for (const id of prev.keys()) {
      await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/review`, { method:'POST', body:{ step:id, reviewed:false } });
      saved.add(id);
    }
    if (typeof invalidateStateReads === 'function') invalidateStateReads(p.id);
    try {
      if (typeof loadState === 'function') await loadState(p.id, { force:true, view:S.cur && S.cur !== p.id ? 'rail' : undefined });
    } catch (error) { toast(error.message); }
  } catch (error) {
    const curL = lineById(project(p.id) || project(), l.id) || l;
    for (const [id, was] of prev) {
      if (!saved.has(id)) {
        const s = stationById(curL, id);
        if (s) s.reviewed = was;
      }
    }
    if (typeof settleEnd === 'function') settleEnd(curL);
    if (sum && prevSum && !saved.size) Object.assign(sum, prevSum);
    if (el) el.disabled = false;
    toast(error.message);
  } finally {
    saving.delete(key);
    refreshReviewedChange(p);
  }
}

// ---------- Orchestrator sub-Lines, duplicate parent picker & bulk review (PE-764/PE-765) ----------
const fmtParentDate = ms => {
  if (!ms) return '';
  const d = new Date(ms);
  return +d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
};
ACT['parent-pick'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line); if (!l) return;
  const parents = parentLinesOf(p, l);
  if (!parents.length) return;
  if (parents.length === 1) { go({ view:'line', line:parents[0].id }, { from:el }); return; }
  openMenu(el, [
    { head:`${parents.length} Tasks share ${l.orchestratedBy}` },
    ...parents.map(parent => {
      const date = fmtParentDate(parent.createdAt) || String(parent.started || '').slice(0, 10);
      const details = [parent.archived ? 'Archived' : 'Active', parent.topicPath || parent.slug, date].filter(Boolean).join(' · ');
      return { label:parent.title || parent.slug, note:details, icon:parent.archived ? 'archive' : 'orchestrate', fn:() => go({ view:'line', line:parent.id }) };
    }),
  ], { align:'left', className:'run-menu' });
};
ACT['sublines-fold'] = el => {
  const id = el.dataset.line; if (!id) return;
  const l = lineById(project(), id); if (!l) return;
  (S.subLinesFolded ||= new Map()).set(id, !subLinesFolded(l));
  refreshLine();
};
ACT['sublines-more'] = el => {
  const id = el.dataset.line; if (!id) return;
  const set = S.subLinesExpanded ||= new Set();
  if (set.has(id)) set.delete(id); else set.add(id);
  refreshLine();
};
ACT['sublines-archived'] = el => {
  const id = el.dataset.line; if (!id) return;
  const set = S.subLinesArchivedOpen ||= new Set();
  if (set.has(id)) set.delete(id); else set.add(id);
  refreshLine();
};
ACT['route-parts-toggle'] = el => {
  const id = el.dataset.line; if (!id) return;
  const set = S.routePartsOpen ||= new Set();
  if (set.has(id)) set.delete(id); else set.add(id);
  refreshLine();
};

function classifyLineForTreeReview(x) {
  if (!x || x.archived) return { kind:'archived', works:0, hasTodo:false };
  if (lineWorking(x)) return { kind:'running', works:0, hasTodo:false };
  // A Line that needs you can be ended too when the person ticks it in (PE-922), as long as an agent's Work or question is there to end.
  if (lineNeedsYou(x) || orchAnswers(x)) return { kind:'waiting', works:(x.stations || []).filter(s => canReview(s) && !s.reviewed).length, hasTodo:Boolean(x.todo), endable:canMarkReviewed(x) };
  const st = lineState(x);
  if (x.queued || st === 'backlog') return { kind:'queued', works:0, hasTodo:false };
  const unreviewed = (x.stations || []).filter(s => canReview(s) && !s.reviewed).length;
  const nonFinished = !['ready', 'landed', 'notes'].includes(st);
  if (nonFinished) {
    const openWorks = (x.stations || []).filter(s => isWork(s) && (s.state === 'error' || s.state === 'wait' || s.state === 'todo')).length;
    return { kind:'stopped', works:unreviewed + openWorks, hasTodo:Boolean(x.todo) };
  }
  if (unreviewed > 0 || Boolean(x.todo)) return { kind:'mark', works:unreviewed, hasTodo:Boolean(x.todo) };
  return { kind:'already-reviewed', works:0, hasTodo:false };
}
function reviewTreePlan(p, l, { includeStopped = false, includeWaiting = false } = {}) {
  const hosted = typeof HOSTED !== 'undefined' && Boolean(HOSTED);
  const readOnly = typeof HOSTED !== 'undefined' && Boolean(HOSTED?.read);
  const allowStopped = Boolean(includeStopped && !hosted), allowWaiting = Boolean(includeWaiting && !hosted);
  const subs = typeof subLinesOf === 'function' ? subLinesOf(p, l) : [];
  const parentClass = classifyLineForTreeReview(l);
  const parentSingleAvailable = !readOnly && !lineWorking(l) && canMarkReviewed(l);
  const entries = [{ line:l, role:'parent', ...parentClass }, ...subs.map(x => ({ line:x, role:'child', ...classifyLineForTreeReview(x) }))];
  const toMark = entries.filter(e => e.kind === 'mark' || (allowStopped && e.kind === 'stopped') || (allowWaiting && e.kind === 'waiting' && e.endable));
  const running = entries.filter(e => e.kind === 'running');
  const waiting = entries.filter(e => e.kind === 'waiting');
  const endableWaiting = waiting.filter(e => e.endable);
  const stopped = entries.filter(e => e.kind === 'stopped');
  const queued = entries.filter(e => e.kind === 'queued');
  const archived = entries.filter(e => e.kind === 'archived');
  const alreadyReviewed = entries.filter(e => e.kind === 'already-reviewed');
  const subMarkableCount = entries.filter(e => e.role === 'child' && e.kind === 'mark').length;
  const subStoppedCount = entries.filter(e => e.role === 'child' && e.kind === 'stopped').length;
  const subWaitingCount = endableWaiting.filter(e => e.role === 'child').length;
  const anyTreeMarkable = entries.some(e => e.kind === 'mark' || (!hosted && (e.kind === 'stopped' || (e.kind === 'waiting' && e.endable))));
  const canOpen = !readOnly && Boolean(parentSingleAvailable || anyTreeMarkable);
  return { parentClass, parentSingleAvailable, subs, entries, toMark, running, waiting, endableWaiting, stopped, queued, archived, alreadyReviewed, subMarkableCount, subStoppedCount, subWaitingCount, anyTreeMarkable, canOpen };
}

let reviewPopState = null;
function closeReviewTreePopover() {
  if (!reviewPopState) return;
  const { el, anchor, onDown, onKey, onResize } = reviewPopState;
  reviewPopState = null;
  document.removeEventListener('pointerdown', onDown);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('penecho:page-scale-change', onResize);
  el?.remove();
  if (anchor?.isConnected) anchor.setAttribute('aria-expanded', 'false');
}
function placeReviewTreePopover(pop, anchor) {
  if (!pop || !anchor?.isConnected) return;
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const r = rectOf(anchor);
  if (!r || (!r.width && !r.height)) { pop.style.left = '16px'; pop.style.top = '64px'; return; }
  pop.style.left = '8px';
  const mr = rectOf(pop);
  const below = Math.max(0, vp.height - r.bottom - 14), above = Math.max(0, r.top - 14);
  const down = mr.height <= below || below >= above;
  pop.style.left = `${clamp(r.right - mr.width, 8, Math.max(8, vp.width - mr.width - 8))}px`;
  pop.style.top = `${clamp(down ? r.bottom + 6 : r.top - mr.height - 6, 8, Math.max(8, vp.height - mr.height - 8))}px`;
}
function reviewTreePopoverHTML(p, l, { scope, includeStopped, includeWaiting }) {
  const hosted = typeof HOSTED !== 'undefined' && Boolean(HOSTED);
  const plan = reviewTreePlan(p, l, { includeStopped, includeWaiting });
  const parentCode = l.code || l.id;
  const parentUnrev = (l.stations || []).filter(s => canReview(s) && !s.reviewed).length;
  const parentDesc = lineWorking(l) ? 'Still working'
    : !plan.parentSingleAvailable ? 'Already reviewed'
    : parentUnrev > 0 ? `${parentCode} · ${parentUnrev} ${parentUnrev === 1 ? 'Run' : 'Runs'}`
    : `${parentCode} · ${subLineStatusInfo(l).label}`;
  const codesOf = list => list.map(e => e.line.code || e.line.id).join(', ');
  const markNames = plan.toMark.map(e => `${e.line.code || e.line.id}${e.kind === 'stopped' ? ' (settle)' : e.kind === 'waiting' ? ' (end)' : e.works > 0 ? ` (${e.works} ${e.works === 1 ? 'Run' : 'Runs'})` : ''}`).join(', ');
  const totalWorks = plan.toMark.reduce((n, e) => n + e.works, 0);
  const treeSummary = plan.toMark.length
    ? `${plan.toMark.length} ${plan.toMark.length === 1 ? 'Task' : 'Tasks'}${totalWorks ? ` · ${totalWorks} ${totalWorks === 1 ? 'Run' : 'Runs'}` : ''}`
    : (plan.stopped.length || plan.endableWaiting.length) && !hosted ? `Check ${plan.stopped.length ? 'stopped' : 'needs you'} below to include` : 'Nothing ready to mark';
  const applyCount = scope === 'parent' ? (plan.parentSingleAvailable ? 1 : 0) : plan.toMark.length;
  const applyLabel = scope === 'parent' ? 'Mark this Task reviewed' : `Mark ${applyCount} ${applyCount === 1 ? 'Task' : 'Tasks'} reviewed`;
  const saving = Boolean(S.treeReviewSaving?.has(`${p.id}:${l.id}`));
  return `<div class="lp-rp-head"><strong>Mark reviewed</strong><button type="button" class="icon-btn tiny" data-rp-close aria-label="Close">${ic('x', 15)}</button></div>
    <div class="lp-rp-options" role="radiogroup" aria-label="Scope">
      <label class="lp-rp-opt${scope === 'parent' ? ' is-on' : ''}${plan.parentSingleAvailable ? '' : ' is-disabled'}">
        <input type="radio" name="lpReviewScope" value="parent"${scope === 'parent' ? ' checked' : ''}${plan.parentSingleAvailable ? '' : ' disabled'}>
        <span class="lp-rp-opt-body"><strong>This Task only</strong><small>${esc(parentDesc)}</small></span>
      </label>
      <label class="lp-rp-opt${scope === 'tree' ? ' is-on' : ''}">
        <input type="radio" name="lpReviewScope" value="tree"${scope === 'tree' ? ' checked' : ''}>
        <span class="lp-rp-opt-body"><strong>This Task + Subtasks</strong><small>${esc(treeSummary)}</small></span>
      </label>
    </div>
    ${scope === 'tree' ? `<div class="lp-rp-preview">
      ${plan.toMark.length ? `<div class="lp-rp-row is-mark">${ic('check', 13)}<span><b>Will mark reviewed:</b> ${esc(markNames)}</span></div>` : '<div class="lp-rp-row is-muted"><span>No finished unreviewed Tasks right now.</span></div>'}
      ${plan.running.length ? `<div class="lp-rp-row is-run"><i class="spin" aria-hidden="true"></i><span><b>Will skip (working):</b> ${esc(codesOf(plan.running))}</span></div>` : ''}
      ${!hosted && plan.endableWaiting.length ? `<label class="lp-rp-optin"><input type="checkbox" data-rp-waiting${includeWaiting ? ' checked' : ''}><span>Also end &amp; mark ${plan.endableWaiting.length} ${plan.endableWaiting.length === 1 ? 'Task that needs' : 'Tasks that need'} you, clearing ${plan.endableWaiting.length === 1 ? 'its' : 'their'} questions (${esc(codesOf(plan.endableWaiting))})</span></label>` : ''}
      ${plan.waiting.length > (hosted ? 0 : plan.endableWaiting.length) ? `<div class="lp-rp-row is-wait"><b class="dot-b" aria-hidden="true">!</b><span><b>Will skip (needs you):</b> ${esc(codesOf(hosted ? plan.waiting : plan.waiting.filter(e => !e.endable)))}</span></div>` : ''}
      ${!hosted && plan.stopped.length ? `<label class="lp-rp-optin"><input type="checkbox" data-rp-stopped${includeStopped ? ' checked' : ''}><span>Also settle &amp; mark ${plan.stopped.length} stopped ${plan.stopped.length === 1 ? 'Task' : 'Tasks'} (${esc(codesOf(plan.stopped))})</span></label>` : ''}
      ${hosted && plan.stopped.length ? `<div class="lp-rp-row is-muted"><span><b>Will skip (stopped):</b> ${esc(codesOf(plan.stopped))}</span></div>` : ''}
      ${plan.archived.length ? `<div class="lp-rp-row is-muted">${ic('archive', 13)}<span><b>Archived (skipped):</b> ${esc(codesOf(plan.archived))}</span></div>` : ''}
    </div>` : ''}
    <footer class="lp-rp-foot">
      <button type="button" class="btn sm" data-rp-close>Cancel</button>
      <button type="button" class="btn sm primary" data-act="review-tree-apply" data-line="${esc(l.id)}"${!applyCount || saving ? ' disabled' : ''}>${esc(applyLabel)}</button>
    </footer>`;
}
function openReviewTreePopover(anchor, p, l) {
  if (!p || !l || HOSTED?.read) return;
  if (reviewPopState?.anchor === anchor && $('#lpReviewPop')) { closeReviewTreePopover(); return; }
  closeMenu();
  closeReviewTreePopover();
  const plan = reviewTreePlan(p, l);
  if (!plan.canOpen) return;
  const preferTree = !plan.parentSingleAvailable || plan.subMarkableCount > 0 || (!HOSTED && plan.subStoppedCount + plan.subWaitingCount > 0);
  const state = { project:p.id, line:l.id, scope:preferTree ? 'tree' : 'parent', includeStopped:false, includeWaiting:false, anchor };
  const pop = document.createElement('div');
  pop.id = 'lpReviewPop';
  pop.className = 'lp-review-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Mark reviewed scope');
  const paint = () => {
    const curP = project(state.project) || p, curL = lineById(curP, state.line) || l;
    pop.innerHTML = reviewTreePopoverHTML(curP, curL, state);
    placeReviewTreePopover(pop, anchor);
  };
  pop.addEventListener('change', e => {
    if (e.target.name === 'lpReviewScope') {
      state.scope = e.target.value; paint();
      pop.querySelector(`input[name="lpReviewScope"][value="${CSS.escape(state.scope)}"]`)?.focus?.({ preventScroll:true });
    } else if (e.target.matches?.('[data-rp-stopped]')) {
      state.includeStopped = e.target.checked; paint();
      pop.querySelector('[data-rp-stopped]')?.focus?.({ preventScroll:true });
    } else if (e.target.matches?.('[data-rp-waiting]')) {
      state.includeWaiting = e.target.checked; paint();
      pop.querySelector('[data-rp-waiting]')?.focus?.({ preventScroll:true });
    }
  });
  pop.addEventListener('click', e => {
    if (e.target.closest?.('[data-rp-close]')) { closeReviewTreePopover(); anchor?.focus?.({ preventScroll:true }); }
  });
  const onDown = e => { if (!e.target.closest?.('#lpReviewPop') && !anchor?.contains?.(e.target)) closeReviewTreePopover(); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeReviewTreePopover(); anchor?.focus?.({ preventScroll:true }); } };
  const onResize = () => closeReviewTreePopover();
  document.body.append(pop);
  if (anchor?.setAttribute) anchor.setAttribute('aria-expanded', 'true');
  reviewPopState = { ...state, el:pop, onDown, onKey, onResize, getState:() => state };
  paint();
  document.addEventListener('pointerdown', onDown);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('penecho:page-scale-change', onResize);
  pop.querySelector('[data-act="review-tree-apply"]:not([disabled]), input:not([disabled])')?.focus?.({ preventScroll:true });
}
ACT['review-tree-menu'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (p && l) openReviewTreePopover(el, p, l);
};
ACT['review-tree-apply'] = async el => {
  const state = reviewPopState?.getState?.();
  const p = project(state?.project) || project(), l = p && lineById(p, state?.line || el.dataset.line);
  const scope = state?.scope || 'tree', includeStopped = Boolean(state?.includeStopped && !HOSTED), includeWaiting = Boolean(state?.includeWaiting && !HOSTED);
  closeReviewTreePopover();
  if (!p || !l) return;
  if (scope === 'parent') { await markLineReviewed(p, l); return; }
  await markTreeReviewed(p, l, { includeParent:true, includeSubLines:true, includeStopped, includeWaiting });
};
function formatReviewTreeToast(res) {
  const marked = res?.marked || [], skipped = res?.skipped || [], errors = res?.errors || [];
  const works = marked.reduce((n, m) => n + (Number(m.worksMarked) || 0), 0);
  const settled = marked.filter(m => m.settled).length;
  const head = marked.length
    ? `Marked ${marked.length} ${marked.length === 1 ? 'Task' : 'Tasks'} reviewed${works ? ` (${works} ${works === 1 ? 'Run' : 'Runs'})` : settled ? ` (${settled} settled)` : ''}`
    : 'Nothing new to mark reviewed';
  const group = (reason, label) => {
    const list = skipped.filter(s => s.reason === reason);
    if (!list.length) return '';
    const codes = list.slice(0, 3).map(s => s.code || s.slug).join(', ') + (list.length > 3 ? `, +${list.length - 3}` : '');
    return `${list.length} ${label} (${codes})`;
  };
  const parts = [group('running', 'working'), group('waiting', 'waiting'), group('stopped', 'stopped')].filter(Boolean);
  const tail = parts.length ? `${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`} skipped` : '';
  const err = errors.length ? `${errors.length} failed` : '';
  return `${[head, tail, err].filter(Boolean).join(' · ')}.`;
}
function restoreLineSnapshot(x, snap) {
  if (!x || !snap) return;
  x.todo = snap.todo; x.status = snap.status; x.landed = snap.landed; x.asking = snap.asking;
  if (Array.isArray(snap.questions)) x.questions = snap.questions.slice();
  for (const s of x.stations || []) {
    const had = snap.stations.get(s.id);
    if (!had) continue;
    s.state = had.state; s.off = had.off;
    if (typeof had.reviewed === 'boolean') s.reviewed = had.reviewed;
  }
  settleEnd(x);
}
async function markTreeReviewed(p, l, { includeParent = true, includeSubLines = true, includeStopped = false, includeWaiting = false } = {}) {
  if (!p || !l || HOSTED?.read) return null;
  const saving = S.treeReviewSaving ||= new Set(), key = `${p.id}:${l.id}`;
  if (saving.has(key)) return null;
  const allowStopped = Boolean(includeStopped && !HOSTED), allowWaiting = Boolean(includeWaiting && !HOSTED);
  const plan = reviewTreePlan(p, l, { includeStopped:allowStopped, includeWaiting:allowWaiting });
  const predicted = plan.toMark.filter(e => (e.role === 'parent' ? includeParent : includeSubLines));
  const snapshots = new Map(), ops = new Map();
  saving.add(key);
  for (const e of predicted) {
    const x = e.line;
    snapshots.set(x.id, lineMarkSnapshot(x));
    const revIds = (x.stations || []).filter(s => canReview(s) && !s.reviewed).map(s => s.id);
    const settling = (e.kind === 'stopped' && allowStopped) || (e.kind === 'waiting' && allowWaiting);
    const op = { todo:false, reviewed:revIds, endLine:settling, endOpen:settling && !['ready', 'landed', 'notes'].includes(lineState(x)) };
    ops.set(x.id, op);
    applyLineMark(x, op);
    settleEnd(x);
  }
  treeMarks.set(key, { project:p.id, ops });
  refreshLineMarks(p);
  try {
    const res = await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/review-tree`, {
      method:'POST',
      body:{ includeParent, includeSubLines, includeStopped:allowStopped, includeWaiting:allowWaiting },
    });
    treeMarks.delete(key);
    const markedSet = new Set((res?.marked || []).map(m => m.slug));
    const curP = project(p.id) || p;
    for (const [id, snap] of snapshots) {
      if (!markedSet.has(id)) restoreLineSnapshot(lineById(curP, id), snap);
    }
    const readSlugs = [
      ...(res?.marked || []).map(m => m.slug),
      ...(res?.skipped || []).filter(s => s.reason === 'already-reviewed').map(s => s.slug),
    ];
    if (typeof markLinesRead === 'function') markLinesRead(curP, readSlugs);
    invalidateStateReads(p.id);
    try { await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }); }
    catch (error) { toast(error.message); }
    const freshP = project(p.id) || curP;
    if (typeof markLinesRead === 'function') markLinesRead(freshP, readSlugs);
    if (res?.skipped?.length || res?.errors?.length) toast(formatReviewTreeToast(res));
    return res;
  } catch (error) {
    treeMarks.delete(key);
    const curP = project(p.id) || p;
    for (const [id, snap] of snapshots) restoreLineSnapshot(lineById(curP, id), snap);
    toast(error.message);
    return null;
  } finally {
    treeMarks.delete(key);
    saving.delete(key);
    refreshLineMarks(project(p.id) || p);
  }
}
ACT['review-tree'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  return p && l ? markTreeReviewed(p, l, {
    includeParent:el.dataset.includeParent !== 'false',
    includeSubLines:el.dataset.includeSubLines !== 'false',
    includeStopped:el.dataset.includeStopped === 'true',
    includeWaiting:el.dataset.includeWaiting === 'true',
  }) : null;
};
ACT['approve-step'] = async el => {
  const l = lineById(project(), el.dataset.line);
  el.disabled = true;
  try { await actAtOnce(l, 'approve', {}, lineStarts('')); }
  catch (error) { el.disabled = false; toast(error.message); }
};

// ---------- The line moves between the home and this page ----------
const flightRect = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
// Back on the home, the line you were on is on screen, even if it moved while you were away or you came by a link.
function showRow(id) {
  const view = $('#view'), row = $(`.hl-row[data-row="${CSS.escape(id)}"]`); if (!row) return;
  const box = flightRect(view), y = flightRect(row).top;
  if (y < box.top + 50 || y > box.bottom - 150) view.scrollTop += y - box.top - box.height * .35;
}
let flightCleanups = [];
function cleanFlight() { const jobs = flightCleanups; flightCleanups = []; jobs.forEach(fn => fn()); }
function endFlight() { S.flightEnd?.(); cleanFlight(); document.querySelectorAll('.fly-ghost').forEach(el => el.remove()); }
