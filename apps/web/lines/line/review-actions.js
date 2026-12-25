// Choosing a step, and starting, stopping and sending on a review.
function pickStep(l, s, { scroll = true } = {}) {
  const p = project();
  S.panelShut = null;
  S.route = { view:'line', line:l.id, step:s.id };
  syncHash(true);
  panelInto(p, l, s, { animate:true });
  $$('#lpThread .lp-work, #lpThread .lp-meeting, #lpThread .lp-orch-review, #lpTasks .lp-orch-review').forEach(el => { const on = el.dataset.step === s.id; el.classList.toggle('on', on); el.setAttribute('aria-pressed', on); });
  $$('#lpTasks .lt-run[data-step]').forEach(el => el.classList.toggle('is-selected', el.dataset.step === s.id));
  syncResultDetailsButtons(s.id);
  $$('#lpTasks .wf-step-row[data-step]').forEach(row => row.classList.toggle('is-panel-step', row.dataset.step === s.id));
  $$('#lpList .lps').forEach(el => el.classList.toggle('sel', el.dataset.step === s.id));
  $('#linePage')?.classList.remove('side-open');
  if (scroll && !(typeof lineTasksMode === 'function' && lineTasksMode() && $('#lpTasks'))) scrollToItem(s.id);
}
ACT['line-stop'] = el => {
  const l = lineById(project(), el.dataset.line), s = lineStation(l, el.dataset.step); if (!s) return;
  if (s.kind === 'meeting' || isOrchReview(s)) { pickStep(l, s); return; }
  if (isYours(s)) { $('#linePage')?.classList.remove('side-open'); scrollToItem(s.id); flashItem(s.id); return; }
  if (s.state === 'todo' && isEnd(s)) { scrollToLatest(); return; }
  pickStep(l, s.toReview ? nextToReview(l) : s);
};
// To review opens the first Work still waiting for you. Merge in the head still opens the merge.
function syncResultDetailsButtons(step = '') {
  $$('#lpTasks :is(.lt-details-btn, button.lt-res-head, .lt-res-head-open, .lt-res-app-head, .lt-jhead-hit, .wf-step-pick, .lt-wfa-step)').forEach(btn => {
    const steps = btn.dataset.wfSteps ? btn.dataset.wfSteps.split(',') : null;
    const on = Boolean(step && (btn.dataset.step === step || (steps && steps.includes(step))));
    btn.setAttribute('aria-pressed', String(on));
    if (btn.classList.contains('lt-jhead-hit') || btn.classList.contains('lt-wfa-step')) btn.classList.toggle('is-on', on);
  });
  $$('#lpTasks .wf-step-row').forEach(row => row.classList.toggle('is-panel-step', Boolean(step && row.dataset.step === step)));
  const l = typeof lineById === 'function' ? lineById(typeof project === 'function' ? project() : null, S.route?.line) : null;
  const mem = step && l ? LINE_LIFE.wfHelperTab.get(`${l.id}:${step}`) : null;
  const activeTab = mem?.tab || '';
  const activeFocus = mem?.focus || '';
  $$('#lpTasks .wf-h-name[data-step]').forEach(btn => {
    const k = btn.dataset.helper || '';
    const matchTab = k.startsWith('skill:') ? activeTab === 'skills' : k.startsWith('sub:') ? activeTab === 'sublines' : activeTab === 'challengers';
    const on = Boolean(step && btn.dataset.step === step && matchTab && activeFocus === k);
    btn.classList.toggle('is-on', on);
  });
}
function resultFocusControl(key) {
  return $$('#lpTasks [data-result-focus]').find(el => el.dataset.resultFocus === key);
}
// Opening a Work starts on its Result, even if you previously chose Helpers.
ACT['line-work'] = el => {
  const l = lineById(project(), el.dataset.line), s = lineStation(l, el.dataset.step);
  if (!s) return;
  const open = s.toReview ? nextToReview(l) : s;
  const key = el.dataset.resultFocus, anchor = el.dataset.resultAnchor;
  if (key && !anchor && el.matches('.lt-details-btn, .lt-res-head, .lt-res-head-open, .lt-res-app-head, .lt-jhead-hit, .lt-wfa-step') && S.lineSel?.id === open.id) { ACT['panel-close'](); return; }
  S.resultPanelOrigin = key ? { line:l.id, key, step:open.id } : null;
  const tab = el.dataset.tab;
  if (tab && PANEL_TABS.includes(tab)) LINE_LIFE.wfHelperTab.set(`${l.id}:${open.id}`, { ...wfHelperMem(l, open), tab, explicit:true });
  else if (anchor === 'files' || anchor === 'report') LINE_LIFE.wfHelperTab.set(`${l.id}:${open.id}`, { ...wfHelperMem(l, open), tab:'result', explicit:true });
  else {
    const curTab = wfHelperMem(l, open).tab || (typeof getFreshRunScroll === 'function' ? getFreshRunScroll(project()?.id, l.id, open.id)?.tab : '');
    if (curTab === 'challengers' || curTab === 'skills' || curTab === 'sublines') {
      LINE_LIFE.wfHelperTab.set(`${l.id}:${open.id}`, { ...wfHelperMem(l, open), tab:'result', focus:'', from:'', fromTab:'', lit:'', explicit:true });
    }
  }
  pickStep(l, open, { scroll:Boolean(s.toReview || el.closest?.('#lpPanel')) });
  syncResultDetailsButtons(open.id);
  const target = anchor === 'files' ? $('#lppResultFiles') : anchor === 'report' ? $('#lppResult') : null;
  if (target) {
    if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
    target.focus({ preventScroll:true });
    target.scrollIntoView({ block:'start' });
  } else if (key) $('#lpPanel [data-act="panel-close"]')?.focus({ preventScroll:true });
};
for (const dir of ['prev', 'next']) ACT[`panel-work-${dir}`] = el => {
  const l = lineById(project(), S.route.line), s = lineStation(l, el.dataset.step);
  if (!s) return;
  pickStep(l, s, { scroll:false });
  syncResultDetailsButtons(s.id);
  $(`#lpPanel [data-act="panel-work-${dir}"]:not(:disabled), #lpPanel [data-act="panel-close"]`)?.focus({ preventScroll:true });
};
ACT['panel-pop'] = el => {
  if (el?.dataset?.pop === 'close') { setPanelPopped(false, { focus:true }); return; }
  setPanelPopped(!S.panelPopped, { focus:true });
};
ACT['panel-close'] = () => {
  S.panelPopped = false;
  const p = project(), l = lineById(p, S.route.line);
  if (!l) { syncPanelPop(); return; }
  const origin = S.resultPanelOrigin;
  S.panelShut = l.id;
  S.route = { view:'line', line:l.id };
  syncHash(true);
  panelInto(p, l, null);
  $$('#lpThread .lp-work.on, #lpThread .lp-meeting.on, #lpThread .lp-orch-review.on, #lpTasks .lp-orch-review.on').forEach(el => { el.classList.remove('on'); el.setAttribute('aria-pressed', 'false'); });
  $$('#lpTasks .lt-run.is-selected').forEach(el => el.classList.remove('is-selected'));
  syncResultDetailsButtons();
  $$('#lpTasks .wf-step-row.is-panel-step').forEach(el => el.classList.remove('is-panel-step'));
  $$('#lpList .lps.sel').forEach(el => el.classList.remove('sel'));
  if (origin?.line === l.id) {
    const trigger = resultFocusControl(origin.key) || $$('#lpTasks [data-act="line-work"]').find(btn => btn.dataset.step === origin.step);
    trigger?.focus({ preventScroll:true });
  }
};
function setPanelDetails(box, foot, open) {
  box.hidden = !open;
  foot.setAttribute('aria-expanded', String(open));
  $('svg', foot)?.replaceWith(Object.assign(document.createElement('span'), { innerHTML:ic(open ? 'down' : 'up', 14) }).firstElementChild);
}
ACT['panel-details'] = el => {
  const l = lineById(project(), S.route.line), s = lineStation(l, el.dataset.step), box = $('#lppDetails'), scroller = $('#lppScroll'); if (!s || !box) return;
  const open = box.hidden;
  (S.detailsShown ||= {})[s.id] = open;
  setPanelDetails(box, el, open);
  if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
  if (open) scroller.scrollTo({ top:box.offsetTop - scroller.offsetTop - 8, behavior:reducedMotion() ? 'auto' : 'smooth' });
  else scroller.scrollTo({ top:0 });
};
// The result and the card in it are drawn again from the Work's own state.
function repaintResult() {
  const p = project(), l = lineById(p, S.route.line), s = S.lineSel && l && stationById(l, S.lineSel.id), host = $('#lppResult');
  if (!s || !host) return;
  host.dataset.h = '';
  fillPanel(p, l, s);
}
// Discard asks once, in the card itself, before it goes: Cancel is where the keyboard lands, as the safe answer.
ACT['discard-ask'] = el => {
  S.discardAsk = el.dataset.step || S.lineSel?.id || null;
  repaintResult();
  const cancel = $('#lppResult [data-act="discard-cancel"]');
  cancel?.scrollIntoView?.({ block:'nearest' });
  cancel?.focus({ preventScroll:true });
};
ACT['discard-cancel'] = () => {
  S.discardAsk = null;
  repaintResult();
  $('#lppResult .lpp-discard')?.focus({ preventScroll:true });
};
ACT['copy-error'] = el => {
  const text = el.closest('.lpp-status-more')?.querySelector('pre')?.textContent || '';
  if (text) copyText(text, 'Copied the error');
};
ACT['ask-more'] = el => {
  const open = S.openAsks ||= new Set(), id = el.dataset.step;
  if (open.has(id)) open.delete(id); else open.add(id);
  const p = project(), l = lineById(p, S.route.line), s = stationById(l, id), box = document.createElement('div');
  box.innerHTML = askItem(p, l, s);
  document.getElementById(`item-${id}`)?.replaceWith(box.firstElementChild);
};
ACT['line-back'] = () => {
  const parentOrigin = typeof lineParentOrigin === 'function' ? lineParentOrigin(S.cur, S.route.line) : null;
  if (parentOrigin && lineById(project(), parentOrigin.fromLine)) {
    go({ view:'line', line:parentOrigin.fromLine }, { back:true, restoredOrigin:parentOrigin.parentOrchestratorOrigin || null, restoredHomeLinesOrigin:parentOrigin.parentHomeLinesOrigin || null });
    const scroller = $('#lpScroll');
    if (scroller) {
      if (typeof restoreLineScrollPosition === 'function') restoreLineScrollPosition(scroller, { top:parentOrigin.top || 0, atBottom:false });
      else scroller.scrollTop = parentOrigin.top || 0;
    }
    if (typeof spyLine === 'function') spyLine();
    return;
  }
  const origin = lineOrchestratorOrigin(S.cur, S.route.line);
  go({ view:origin ? 'orchestrator' : 'home' }, { back:true });
  if (origin) $('#view').scrollTop = origin.top;
};
ACT['line-fold'] = el => {
  S.lineFolded = !S.lineFolded;
  try { localStorage.setItem(LINE_FOLDED_KEY, S.lineFolded ? '1' : '0'); } catch { /* Keep in memory if storage is unavailable. */ }
  $('#linePage')?.classList.toggle('folded', S.lineFolded);
  const label = S.lineFolded ? 'Expand timeline' : 'Fold timeline';
  $$('.lp-fold').forEach(btn => {
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', String(Boolean(S.lineFolded)));
  });
  hideStopCard();
};
ACT['line-side'] = () => { $('#linePage')?.classList.toggle('side-open'); };
ACT['result-mode'] = el => { S.resultMode = el.dataset.mode; const p = project(), l = lineById(p, S.route.line), s = S.lineSel && stationById(l, S.lineSel.id); if (l && s) { const host = $('#lppResult'); if (host) { host.dataset.h = ''; fillPanel(p, l, s); } } };
ACT['review-panel-mode'] = el => {
  S.reviewPanelMode = el.dataset.mode === 'raw' ? 'raw' : 'summary';
  const p = project(), l = lineById(p, S.route.line), s = S.lineSel && lineStation(l, S.lineSel.id);
  if (l && s && isOrchReview(s)) {
    const host = $('#lppOrchReview');
    if (host) { host.dataset.h = ''; fillPanel(p, l, s); }
  }
};
ACT['review-copy-raw'] = el => {
  const p = project(), l = lineById(p, S.route.line), s = l && lineStation(l, el.dataset.step || S.lineSel?.id);
  const raw = s ? reviewRawOutputOf(p, l, s) : '';
  if (raw) copyText(raw, 'Copied original review output');
};
ACT['copy-path'] = el => copyText(el.dataset.path, 'Copied the folder path');
ACT['copy-refs'] = el => copyText(el.dataset.refs, 'Copied the Run and Task file paths');
ACT['copy-command'] = el => copyText(el.dataset.command, 'Copied the command');
ACT['stop-help'] = el => toast(el.dataset.stopHint);
ACT['open-desktop'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line);
  try {
    await api(topicApi(p, l, 'open-desktop'), { method:'POST', body:{ ...(el.dataset.agent ? { agent:el.dataset.agent } : {}), ...(el.dataset.step ? { step:el.dataset.step } : {}), ...(el.dataset.stopHint ? { forStop:true } : {}) } });
    if (el.dataset.stopHint) toast('Use the stop control in the running conversation.');
  }
  catch (error) { toast(error.message); }
};
function viewerHTML(name, md, source, markdown = /\.(md|markdown)$/i.test(name), doc = null) {
  const p = project(), view = source || !markdown ? `<div class="src">${highlightSource(md)}</div>` : `<div class="viewer-doc">${renderMd(md, p, { compact:true, doc, previewLinks:Boolean(doc) })}</div>`;
  const owner = markdown ? lineOfDoc(p, doc) : null;
  return `<div class="lb-card viewer-card" role="dialog" aria-label="${esc(name)}">
    <header class="viewer-header"><strong title="${esc(name)}">${esc(name)}</strong>
      <div class="viewer-tools">
        ${owner ? `<a class="link viewer-line" href="#${esc(routeToHash({ view:'line', line:owner.id }))}" data-act="viewer-line" data-line="${esc(owner.id)}" title="${esc(owner.title)}">Jump to Task</a>` : ''}
        <div class="seg" role="tablist" aria-label="How to show this file"><button type="button" role="tab" aria-selected="${!source}" data-act="viewer-mode" data-mode="read"><span>Reading</span></button><button type="button" role="tab" aria-selected="${!!source}" data-act="viewer-mode" data-mode="source"><span>Source</span></button></div>
        ${markdown ? `<button type="button" class="btn sm" data-act="viewer-copy" aria-label="Copy Markdown" title="Copy Markdown">${ic('copy', 15)}Copy</button>` : ''}
      </div>
      <button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button>
    </header><div class="viewer-body">${view}</div></div>`;
}
ACT['open-branch-doc'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line);
  try {
    const { md } = await api(`${topicApi(p, l, 'branch-file')}?path=${encodeURIComponent(el.dataset.path)}`);
    showViewer(el.dataset.path.split('/').pop(), md);
  } catch (error) { toast(error.message); }
};
ACT['viewer-mode'] = el => {
  if (!S.viewer) return;
  const { name, md, markdown, doc } = S.viewer, box = $('#lightbox');
  box.innerHTML = viewerHTML(name, md, el.dataset.mode === 'source', markdown, doc);
  $('[aria-selected="true"]', box)?.focus();
};
ACT['viewer-copy'] = () => copyText(S.viewer.md, 'Copied the Markdown');
ACT['viewer-line'] = el => {
  closeLightbox();
  ACT['open-line'](el);
};
function showViewer(name, md, markdown, doc = null) {
  const b = $('#lightbox');
  S.viewer = { name, md, markdown, doc };
  b.innerHTML = viewerHTML(name, md, false, markdown, doc); b.hidden = false;
  $('[data-act="lb-close"]', b).focus();
}
// Quotes this in the line's box, so what you write next says what it is about, and the agent is told.
ACT['line-refer'] = el => {
  const l = lineById(project(), S.route.line), s = l && stationById(l, el.dataset.step), form = $('.lp-dock .composer'); if (!s || !form) return;
  const c = comp(form.dataset.comp), words = plainOut(isYours(s) ? askOnly(s.text) || stopWords(s) : s.out).split('\n')[0].slice(0, 140);
  c.refers ||= [];
  if (!c.refers.some(r => r.step === s.id)) c.refers.push({ line:l.id, step:s.id, label:isYours(s) ? stepLabel(s) : stepLabel(s), words });
  // Clear overlays before focusing the composer. Docked details can stay open.
  const panel = $('#lpPanel');
  if (S.panelPopped) setPanelPopped(false);
  else if (panel && !panel.hidden && getComputedStyle(panel).position === 'absolute') ACT['panel-close']();
  syncComposer(form);
  $('.cmp-input', form).focus();
};
const WORK_REVIEW_BUSY = new Set();
function syncOrchReviewStation(l, s) {
  const rv = l?.stations?.find(x => isOrchReview(x) && (x.workId === s.id || x.id === reviewStepId(s.id)));
  if (!rv) return;
  const next = makeOrchReviewStation(l, s);
  if (next) Object.assign(rv, next, { index:rv.index, detail:rv.detail || next.detail });
}
async function startWorkReview(p, l, s, reviewerId) {
  if (!p || !l || !s || s.reviewing) return;
  const key = workReviewKey(p, l, s);
  if (WORK_REVIEW_BUSY.has(key)) return;
  const chosen = String(reviewerId || 'auto').trim() || 'auto';
  WORK_REVIEW_PICK.set(key, chosen);
  WORK_REVIEW_BUSY.add(key);
  try {
    const r = await api(`${pathFor(p.id)}/orchestrator/review`, { method:'POST', body:{ line:l.id, work:s.id, reviewer:chosen } });
    recordRecentReviewer(p, chosen, r?.recentReviewers);
    s.reviewing = true;
    s.reviewStopped = null;
    if (r?.reviewPending) s.reviewPending = r.reviewPending;
    syncOrchReviewStation(l, s);
    refreshLine();
    refreshAfterChange();
  } catch (error) {
    toast(error?.status === 404 && !error.code ? 'Restart PenEcho to start a review from here.' : (error?.message || 'Could not start review.'));
  } finally {
    WORK_REVIEW_BUSY.delete(key);
  }
}
async function stopWorkReview(p, l, s) {
  if (!p || !l || !s || !s.reviewing) return;
  const key = workReviewKey(p, l, s);
  if (WORK_REVIEW_BUSY.has(key)) return;
  WORK_REVIEW_BUSY.add(key);
  try {
    const r = await api(`${pathFor(p.id)}/orchestrator/review/stop`, { method:'POST', body:{ line:l.id, work:s.id } });
    s.reviewing = false;
    s.reviewPending = null;
    if (r?.reviewStopped) s.reviewStopped = r.reviewStopped;
    syncOrchReviewStation(l, s);
    refreshLine();
    refreshAfterChange();
  } catch (error) {
    toast(error?.status === 404 && !error.code ? 'Restart PenEcho to stop a review from here.' : (error?.message || 'Could not stop review.'));
  } finally {
    WORK_REVIEW_BUSY.delete(key);
  }
}
async function continueWorkReview(p, l, s) {
  if (!p || !l || !s || s.reviewing || !s.reviewStopped) return;
  const key = workReviewKey(p, l, s);
  if (WORK_REVIEW_BUSY.has(key)) return;
  WORK_REVIEW_BUSY.add(key);
  try {
    const r = await api(`${pathFor(p.id)}/orchestrator/review/continue`, { method:'POST', body:{ line:l.id, work:s.id } });
    s.reviewing = true;
    s.reviewStopped = null;
    if (r?.reviewPending) s.reviewPending = r.reviewPending;
    syncOrchReviewStation(l, s);
    refreshLine();
    refreshAfterChange();
  } catch (error) {
    toast(error?.status === 404 && !error.code ? 'Restart PenEcho to continue a review from here.' : (error?.message || 'Could not continue review.'));
  } finally {
    WORK_REVIEW_BUSY.delete(key);
  }
}
async function resendWorkReview(p, l, s, reviewerId = '') {
  if (!p || !l || !s || s.reviewing) return;
  const key = workReviewKey(p, l, s);
  if (WORK_REVIEW_BUSY.has(key)) return;
  WORK_REVIEW_BUSY.add(key);
  try {
    const chosen = String(reviewerId || '').trim();
    const r = await api(`${pathFor(p.id)}/orchestrator/review/resend`, { method:'POST', body:{ line:l.id, work:s.id, ...(chosen ? { reviewer:chosen } : {}) } });
    recordRecentReviewer(p, chosen || (r?.reviewPending?.mode === 'user' ? r.reviewPending.presetId : ''), r?.recentReviewers);
    s.reviewing = true;
    s.reviewStopped = null;
    if (r?.reviewPending) s.reviewPending = r.reviewPending;
    syncOrchReviewStation(l, s);
    refreshLine();
    refreshAfterChange();
  } catch (error) {
    toast(error?.status === 404 && !error.code ? 'Restart PenEcho to resend a review from here.' : (error?.message || 'Could not resend review.'));
  } finally {
    WORK_REVIEW_BUSY.delete(key);
  }
}
const resolveReviewWork = (l, id) => {
  const found = l && stationById(l, id);
  return found && isOrchReview(found) ? (l.stations?.find(x => x.id === found.workId) || null) : found;
};
ACT['review-stop'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = resolveReviewWork(l, el.dataset.work || el.dataset.step);
  if (l && s) stopWorkReview(p, l, s);
};
ACT['review-continue'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = resolveReviewWork(l, el.dataset.work || el.dataset.step);
  if (l && s) continueWorkReview(p, l, s);
};
ACT['review-resend'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = resolveReviewWork(l, el.dataset.work || el.dataset.step);
  if (l && s) resendWorkReview(p, l, s, el.dataset.reviewer || '');
};
async function sendReviewFixes(p, l, s) {
  if (!p || !l || !s || !s.review) return;
  if (l.archived || l.closed) { toast('Reopen this Task to send an Ask.'); return; }
  const findings = reviewActionableFindings(s.review);
  if (!findings.length) return;
  const key = `${workReviewKey(p, l, s)}:fixes`;
  if (WORK_REVIEW_BUSY.has(key)) return;
  WORK_REVIEW_BUSY.add(key);
  try {
    const label = typeof stepLabel === 'function' ? stepLabel(s) : (s.label || s.id);
    const text = reviewFixPromptOf(label, findings);
    const lineId = typeof savedId === 'function' ? savedId(l.id) : l.id;
    const baseBody = { text, attachments:[], refers:[], topic:lineId };
    if (S.panelPopped && typeof setPanelPopped === 'function') setPanelPopped(false);
    if (typeof showAtOnce === 'function' && typeof saveBehind === 'function') {
      const box = typeof boxKey === 'function' ? boxKey(`conv-${p.id}-${l.slug || l.id}`) : `conv-${p.id}-${l.slug || l.id}`;
      const took = { text, files:[], refers:[], make:null };
      const e = showAtOnce(project(p.id) || p, { kind:'ask', text, took, here:l, offMain:false, open:true });
      const saved = await saveBehind(e, box, took, topic => api(`${pathFor(p.id)}/unsent`, { method:'POST', body:{ ...baseBody, topic } }));
      if (!saved) return;
    } else {
      const saved = await api(`${pathFor(p.id)}/unsent`, { method:'POST', body:baseBody });
      if (typeof loadState === 'function') await loadState(p.id, { force:true }).catch(() => {});
      refreshAfterChange();
      if (saved?.step && typeof scrollToItem === 'function') scrollToItem(saved.step);
    }
    toast('Added fixes as an Ask — click Run with to start.');
  } catch (error) {
    toast(error?.message || 'Could not send fixes.');
  } finally {
    WORK_REVIEW_BUSY.delete(key);
  }
}
ACT['review-send-fixes'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = resolveReviewWork(l, el.dataset.work || el.dataset.step);
  if (l && s) sendReviewFixes(p, l, s);
};
ACT['review-resend-pick'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = resolveReviewWork(l, el.dataset.work || el.dataset.step);
  if (!l || !s || s.reviewing) return;
  if ($('#menu.rev-menu')) { closeMenu(); return; }
  const info = workReviewCandidates(p, s);
  if (!info || !info.eligible.length) return;
  const sorted = [...info.eligible].sort((a, b) => compareRunMenuRow({ label:a.name, note:'' }, { label:b.name, note:'' }));
  const presetNote = r => [r.model, r.effort ? `${r.effort} effort` : '', r.id === info.defaultId ? 'Setting' : ''].filter(Boolean).join(' · ');
  const items = [
    { head:'Send review again with' },
    ...(info.canAuto ? [{ label:'PenEcho Auto', icon:'orchestrate', note:`Picks best-rated coding agent that did not do this Run${info.defaultId === 'auto' ? ' · Setting' : ''}`, fn:() => resendWorkReview(p, l, s, 'auto') }] : []),
    ...sorted.map(r => {
      const isRecent = Boolean(info.recentId && r.id === info.recentId);
      return {
        label:r.name,
        av:r.agent || undefined,
        note:presetNote(r),
        ...(isRecent ? { cls:'is-recent-reviewer', badge:'Recent reviewer', title:'Recently used reviewer' } : {}),
        fn:() => resendWorkReview(p, l, s, r.id),
      };
    }),
    { sep:true },
    { label:'Orchestrator settings…', icon:'gear', fn:openOrchestratorSettings },
  ];
  openMenu(el.closest('.rv-resend-split') || el, items, { align:'left', className:'run-menu rev-menu' });
  if (typeof runMenuQuotas === 'function') {
    const qEntries = [...(info.canAuto ? [{ isAuto:true }] : []), ...sorted.map(r => ({ agent:r.agent || '', model:r.model || '', effectiveModel:r.effectiveModel || '', isPenecho:r.agent === 'penecho' }))];
    runMenuQuotas($('#menu'), qEntries, { startIndex:1, headLabel:'Send review again with' });
  }
};
ACT['work-review'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = l && stationById(l, el.dataset.step);
  if (!l || !s) return;
  if (s.reviewing) {
    const rv = lineStation(l, reviewStepId(s.id));
    if (rv) pickStep(l, rv);
    return;
  }
  startWorkReview(p, l, s, el.dataset.reviewer || 'auto');
};
ACT['work-review-pick'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route.line), s = l && stationById(l, el.dataset.step);
  if (!l || !s || s.reviewing) return;
  if ($('#menu.rev-menu')) { closeMenu(); return; }
  const info = workReviewCandidates(p, s);
  if (!info || !info.eligible.length) return;
  const selected = workReviewSelected(p, l, s, info);
  const sorted = [...info.eligible].sort((a, b) => compareRunMenuRow({ label:a.name, note:'' }, { label:b.name, note:'' }));
  const presetNote = r => {
    const facts = [r.model, r.effort ? `${r.effort} effort` : ''].filter(Boolean).join(' · ');
    return [facts, r.id === info.defaultId ? 'Setting' : ''].filter(Boolean).join(' · ');
  };
  const items = [
    { head:'Review with' },
    ...(info.canAuto ? [{
      label:'PenEcho Auto',
      icon:'orchestrate',
      note:`Picks best-rated coding agent that did not do this Run${info.defaultId === 'auto' ? ' · Setting' : ''}`,
      on:selected.id === 'auto',
      fn:() => startWorkReview(p, l, s, 'auto'),
    }] : []),
    ...sorted.map(r => {
      const isRecent = Boolean(info.recentId && r.id === info.recentId);
      return {
        label:r.name,
        av:r.agent || undefined,
        note:presetNote(r),
        on:selected.id === r.id,
        ...(isRecent ? { cls:'is-recent-reviewer', badge:'Recent reviewer', title:'Recently used reviewer' } : {}),
        fn:() => startWorkReview(p, l, s, r.id),
      };
    }),
    { sep:true },
    {
      label:'Orchestrator settings…',
      icon:'gear',
      fn:openOrchestratorSettings,
    },
  ];
  // The menu hangs from the footer's caret button, which the panel draws again as it refreshes: the menu finds the new one.
  const resolveAnchor = () => {
    const escId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s.id) : s.id;
    const target = $(`.rev-split[data-rev-split="${escId}"] .rev-pick`, $('#lpPanel') || document);
    return target && menuAnchorRect(target) ? target : null;
  };
  openMenu(el.closest('.rev-pick') || el, items, { align:'right', className:'run-menu rev-menu', resolveAnchor });
  if (typeof runMenuQuotas === 'function') {
    const qEntries = [...(info.canAuto ? [{ isAuto:true }] : []), ...sorted.map(r => ({ agent:r.agent || '', model:r.model || '', effectiveModel:r.effectiveModel || '', isPenecho:r.agent === 'penecho' }))];
    runMenuQuotas($('#menu'), qEntries, { startIndex:1, headLabel:'Review with' });
  }
};
// From a picture to the box, so you can say what you want done with it.
ACT['conv-about'] = el => {
  const input = $('.lp-dock .cmp-input'); if (!input) return;
  if (S.panelPopped) setPanelPopped(false);
  input.value = `About ${el.dataset.path}: ${input.value}`;
  input.dispatchEvent(new Event('input', { bubbles:true }));
  input.focus();
};
const CHANGES_SHOWN = 3;
function changesCard(l, files) {
  if (!files.length) return '';
  const diff = (add, del) => `<span class="row-diff"><i>+${add}</i> <u>−${del}</u></span>`, line = esc(l.id);
  const rows = files.slice(0, CHANGES_SHOWN).map(f => `<button type="button" class="chg-row" data-act="open-changes" data-line="${line}" data-path="${esc(f.path)}" title="${esc(f.path)}">${ic('code', 15)}<span>${esc(f.path.split('/').pop())}</span>${diff(f.add, f.del)}</button>`).join('');
  const all = files.length > CHANGES_SHOWN ? `<button type="button" class="chg-row chg-all" data-act="open-changes" data-line="${line}"><span>See all</span>${diff(files.reduce((n, f) => n + f.add, 0), files.reduce((n, f) => n + f.del, 0))}</button>` : '';
  return `<section class="changes" aria-label="Files changed"><header>Edited ${files.length} ${files.length === 1 ? 'file' : 'files'}</header>${rows}${all}</section>`;
}
ACT['open-changes'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), all = liveOf(p, l).diff?.files || [], path = el.dataset.path, files = path ? all.filter(f => f.path === path) : all, b = $('#lightbox');
  b.innerHTML = `<div class="lb-card viewer-card" role="dialog" aria-label="Changes"><header><strong>${esc(path ? path.split('/').pop() : `${all.length} files`)}</strong><button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button></header><div class="viewer-body">${diffHTML(files)}</div></div>`;
  b.hidden = false;
};

// ---------- What you can do to a Topic ----------
async function sendFeedback(l, { text, files, picture }) {
  if (l.archived || l.closed) throw new Error('Reopen this Task to send an Ask.');
  const p = project(), attachments = files?.length ? await uploadFiles(p, files, `files/${l.slug}`) : [];
  await act(l, 'feedback', { text, attachments, picture });
  pollActivity();
  const known = S.docs[docKey(p.id, l.topicPath)]; if (known) known.mtime = 0;
}
