// The runs of a task and the sub-Lines under it, as one card.
// Without a workflow, each agent that worked on a request is a step: who, what they did, and how long.
function lnRunsHTML(p, l, t, { questions = new Map(), main = null, stopped = null, choosing = false, wfCtrl = '', deferQuestionId = '' } = {}) {
  const runs = t.runs || [], many = runs.length > 1;
  let ctrlTarget = -1;
  if (wfCtrl) {
    ctrlTarget = runs.findLastIndex(r => r.s.state === 'active' || r.s.reviewing);
    if (ctrlTarget < 0) ctrlTarget = runs.findLastIndex(r => r.s.off !== 'discarded' && (many || (r !== main && r !== stopped && r.s.state === 'off')));
    if (ctrlTarget < 0 && many) ctrlTarget = runs.length - 1;
  }
  return runs.map((r, i) => {
    const s = r.s, running = s.state === 'active' || s.reviewing;
    const bad = s.state === 'error' || (s.state === 'off' && s.off === 'stopped');
    const question = deferQuestionId && s.id === deferQuestionId ? '' : (questions.get(s.id) || '');
    if (question) questions.delete(s.id);
    // A single Work that is done is its result, and one that stopped is said with the ways on.
    if (!many && !running && !question && (r === main || r === stopped || s.state !== 'off')) return '';
    if (!many && !running && question) return lnNode('ln-q is-need', lnMark(t.parentWaiting ? 'todo' : 'ask'), question, ` data-step="${esc(s.id)}"`);
    const role = String(r.roleText || '');
    let say = role, live = false;
    if (question) say = '';
    else if (running) { say = lnNowWords(s, choosing && !r.isOp); live = true; }
    else if (bad) { say = r === stopped ? '' : (stopWhyWords(s) || 'Stopped'); }
    else if (s.state === 'off') { say = s.off === 'discarded' ? 'Discarded' : ''; live = true; }
    else if (r !== main && r.summary && !WAITING_SUMMARY_RE.test(r.summary)) say = r.isOp ? `${role}. ${r.summary}` : r.summary;
    const kind = question ? (t.parentWaiting ? 'todo' : 'ask') : running ? 'run' : bad ? 'stop' : s.state === 'off' ? 'none' : s.state === 'todo' ? 'todo' : s.state === 'wait' ? 'ask' : '';
    const runStart = running ? runStartedMs(s, l, p) : 0;
    const timeStr = running ? formatRunElapsed(s, l, p) : s.took || '';
    const stepAttr = s.state === 'todo' ? '' : s.id;
    const inlineCtrl = i === ctrlTarget ? wfCtrl : '';
    const agTip = workAgentTip(s, r.agentName || '', r.agent || s.agent || '');
    const row = inlineCtrl
      ? `<div class="ln-run-head">${lnRowHTML(l, { name:choosing && running && !r.isOp ? '' : r.agentName, own:true, say, live, time:'', step:stepAttr, tip:agTip, focus:`${l.id}:${t.id}:run:${i}` })}<div class="ln-run-r">${inlineCtrl}${timeStr ? (stepAttr ? `<button type="button" class="ln-tm-hit ln-tm" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(stepAttr)}" aria-controls="lpPanel" aria-pressed="${S.lineSel?.id === stepAttr}" title="Open Run details"${runStart ? ` data-started="${runStart}" data-tm-fmt="run"` : ''}>${esc(timeStr)}</button>` : lnTime(timeStr, runStart)) : ''}</div></div>`
      : lnRowHTML(l, { name:choosing && running && !r.isOp ? '' : r.agentName, own:true, say, live, time:timeStr, started:runStart, step:stepAttr, tip:agTip, focus:`${l.id}:${t.id}:run:${i}` });
    const extra = [question];
    if (running && !question && !choosing) extra.push(lnProgressHTML(p, l, s));
    if (running && !question && choosing) extra.push(workResultSkeletonHTML(s));
    if (running) extra.push(lnStopOneHTML(l, s));
    return lnNode(`ln-st ln-run${running ? ' is-live' : ''}${question ? ' is-need' : ''}${s.state === 'todo' ? ' is-todo' : ''}`, kind ? lnMark(kind, kind === 'run' || kind === 'todo' ? r.agent : '', agTip || undefined) : lnFace(r.agent, agTip || undefined), `${row}${extra.filter(Boolean).join('')}`, ` data-step="${esc(s.id)}"`);
  }).join('');
}

// ---------- Sub-Lines, beside the request that started them ----------
// Finished ones are one row of names, so a job of eleven parts is still one line of text.
// A stopped Sub-Line: its Work is off, so it is not still under way.
const lnSubHalted = info => info?.key === 'error' || info?.label === 'Stopped';
// No longer under way: it belongs with the Work that started it, not with the newest request.
const lnSubSettled = info => info?.key === 'done' || lnSubHalted(info);
function lnSubOwner(all, x) {
  const info = subLineInParent(x);
  // A draft you have not sent started nothing, so it stays at the bottom, under the Sub-Lines of the request before it.
  const sent = all.filter(t => !t.unsent), tasks = sent.length ? sent : all;
  // One still going, or waiting on you, stands with the newest request, where you look.
  // A stopped one stays with the Work that started it, so you can see where it left (PE-1940).
  if (!x.archived && !lnSubSettled(info)) return tasks.at(-1);
  const by = x.orchestratorWork && tasks.find(t => t.runs.some(r => r.s.id === x.orchestratorWork));
  if (by) return by;
  const at = Number(x.orchestratedCreatedAt) || 0;
  const startOf = t => t.runs.reduce((min, r) => { const st = Number(r.s.startedAt) || 0; return st && (!min || st < min) ? st : min; }, 0);
  return (at && tasks.findLast(t => { const st = startOf(t); return st && st <= at + 60000; })) || tasks.at(-1);
}
// Which Sub-Lines leave the line under the workflow step that started them, still going or not, instead of at the end of the request (PE-1974).
function lnStepSubs(t, subs) {
  const byStep = new Map(), rest = [];
  // With the steps hidden there is no row to leave from; keep them at the end of the request.
  if (!wfPref('showSteps')) return { byStep, rest:[...subs] };
  const steps = t.workflow?.steps || [];
  for (const x of subs) {
    const step = !x.archived
      ? steps.find(st => LINE_STATUS.workflowOwnsPart(st, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt))
      : null;
    if (!step) { rest.push(x); continue; }
    if (!byStep.has(step.id)) byStep.set(step.id, []);
    byStep.get(step.id).push(x);
  }
  return { byStep, rest };
}
const lnFirstSentence = text => { const { lead } = workSummaryParts(text); return lead.length > 240 ? stepPlain(lead, 200) : lead; };
// Which Sub-Lines each request shows. A part a workflow step already lists stays with that step.
function lnSubsByTask(p, l, tasks) {
  const out = new Map();
  if (!l?.orchestratorRef || typeof sortedSubLines !== 'function' || !tasks.length) return out;
  const steps = tasks.flatMap(t => (t.workflow && wfPref('showSteps') ? t.workflow.steps : [])).filter(st => st.type === 'auto');
  for (const x of sortedSubLines(p, l)) {
    if (steps.some(st => LINE_STATUS.workflowOwnsPart(st, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt))) continue;
    const t = lnSubOwner(tasks, x);
    if (!out.has(t.id)) out.set(t.id, []);
    out.get(t.id).push(x);
  }
  return out;
}
const SUBL_CHECK_SVG = '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.4 4.8 9.2 10 3.2"/></svg>';
function lnSubStatusKind(x) {
  const info = subLineInParent(x), k = info.key;
  if (k === 'wait') return 'wait';
  if (k === 'working') return 'working';
  if (k === 'error' || info.label === 'Stopped') return 'error';
  if (k === 'done') return 'done';
  return 'todo';
}
function lnSubStateGlyph(status) {
  if (status === 'working') return '<span class="ln-gl is-run subl-spin" role="img" aria-label="Working"></span>';
  if (status === 'done') return `<span class="subl-check" role="img" aria-label="Done">${SUBL_CHECK_SVG}</span>`;
  if (status === 'wait') return '<span class="subl-ask" role="img" aria-label="Needs your answer">?</span>';
  if (status === 'error') return '<span class="subl-stop" role="img" aria-label="Stopped">!</span>';
  return '<span class="subl-todo" role="img" aria-label="Queued"></span>';
}
function lnSubProgressRuleHTML(items) {
  if (!items.length) return '<div class="subl-rule" aria-hidden="true"></div>';
  const order = ['done', 'working', 'wait', 'error', 'todo'];
  const counts = { done:0, working:0, wait:0, error:0, todo:0 };
  for (const x of items) counts[lnSubStatusKind(x)] += 1;
  return `<div class="subl-rule" role="img" aria-label="${counts.done} of ${items.length} Subtasks done">${order.filter(k => counts[k] > 0).map(k => `<span class="subl-seg is-${k}" style="flex:${counts[k]}"></span>`).join('')}</div>`;
}
function lnSubRatioHTML(items) {
  const c = { wait:0, working:0, error:0, done:0, todo:0 };
  for (const x of items) c[lnSubStatusKind(x)] += 1;
  const parts = [];
  if (c.wait) parts.push(`<span class="is-ask">${c.wait} needs you</span>`);
  if (c.working) parts.push(`<span class="is-live">${c.working} working</span>`);
  if (c.error) parts.push(`<span class="is-bad">${c.error} stopped</span>`);
  parts.push(`<span>${c.done} of ${items.length} done</span>`);
  return parts.join(' · ');
}
function lnSubLiveSay(raw) {
  const text = String(raw || '').trim();
  if (!text) return 'Working…';
  if (/^Running\s+(?:[A-Za-z_]\w*=\S+|(?:\/|~\/|\.\.?\/)|(?:cd|sh|zsh|bash|env|node|python\d*|npx|npm)\s+)/i.test(text) || /^Running\s+.*(?:\/private\/|\/Users\/|\/tmp\/|&&|\|\||;\s*)/.test(text)) {
    const cmd = text.replace(/^Running\s+/i, '');
    if (typeof liveKind === 'function') {
      const pretty = liveKind({ kind:'tool', verb:'Ran', target:cmd })?.[1];
      if (pretty) return pretty;
    }
    return 'Running a command';
  }
  return text;
}
function lnSubFilterSlice(items, key) {
  if (items.length < 4) return { filtersHtml:'', visible:items };
  const counts = {
    all:items.length,
    attention:items.filter(x => { const s = lnSubStatusKind(x); return s === 'wait' || s === 'error'; }).length,
    working:items.filter(x => { const s = lnSubStatusKind(x); return s === 'working' || s === 'todo'; }).length,
    done:items.filter(x => lnSubStatusKind(x) === 'done').length,
  };
  let cur = LINE_LIFE.subFilter.get(key) || 'all';
  if (cur === 'attention' && !counts.attention) cur = 'all';
  const visible = cur === 'all' ? items : items.filter(x => {
    const s = lnSubStatusKind(x);
    if (cur === 'attention') return s === 'wait' || s === 'error';
    if (cur === 'working') return s === 'working' || s === 'todo';
    return s === 'done';
  });
  const btn = (filter, label, n) => `<button type="button" class="subl-fbtn" data-act="lt-subs-filter" data-key="${esc(key)}" data-filter="${filter}" data-result-focus="${esc(key)}:f:${filter}" aria-pressed="${cur === filter}">${label}<small>${n}</small></button>`;
  const filtersHtml = `<div class="subl-filters" role="group" aria-label="Filter Subtasks">${btn('all', 'All', counts.all)}${counts.attention ? btn('attention', 'Needs attention', counts.attention) : ''}${btn('working', 'Active', counts.working)}${btn('done', 'Done', counts.done)}</div>`;
  return { filtersHtml, visible };
}
function lnSubRowHTML(p, l, x, { readOnly = false, extraCls = '', gantt = null } = {}) {
  const info = subLineInParent(x), status = lnSubStatusKind(x);
  const w = Array.isArray(x.stations) ? latestWork(x) : null;
  const anyW = w || (Array.isArray(x.stations) ? [...x.stations].reverse().find(isWork) || null : null);
  const question = status === 'wait' ? (x.stations || []).filter(isWork).map(s => lnQuestionHTML(p, x, s)).find(Boolean) || '' : '';
  const live = status !== 'done';
  const waitsOnParent = status === 'working' && typeof orchAnswers === 'function' && orchAnswers(x);
  const stopSay = (w && stopWhyWords(w)) || (anyW && anyW.stopWhy && STOP_WHY[anyW.stopWhy] ? stopWhyWords(anyW) : '') || (anyW?.why || '') || 'Stopped';
  const say = question ? ''
    : waitsOnParent ? 'Waiting on parent'
    : status === 'working' ? lnSubLiveSay((w || anyW)?.now)
    : status === 'error' ? stopSay
    : status === 'wait' ? 'Needs you'
    : status === 'done' ? ''
    : info.key === 'todo' ? 'To do' : (x.why || 'Queued');
  const subStart = status === 'working' ? (Number(x.runStarted) || (w?.state === 'active' ? runStartedMs(w, x) : 0)) : 0;
  const subFmt = x.runStarted && status === 'working' ? 'wf' : 'run';
  const time = x.runStarted && status === 'working' ? wfFormatDuration(Math.max(0, Date.now() - Number(x.runStarted)))
    : w?.state === 'active' ? formatRunElapsed(w, x)
    : w?.took || anyW?.took || (status === 'todo' ? 'Queued' : '');
  const tmCls = status === 'working' ? ' is-live' : status === 'wait' ? ' is-ask' : status === 'error' ? ' is-bad' : '';
  const unread = typeof lineUnread === 'function' && lineUnread(p, x);
  const agId = w?.agent || anyW?.agent || x.runAgent || x.agent || '';
  const agName = agId && agId !== 'you' && typeof agentInfo === 'function' ? (agentInfo(agId)?.name || agId) : '';
  const subTip = agId && agId !== 'you' ? workAgentTip(w || anyW, agName, agId) : '';
  const avHtml = agId && agId !== 'you' && typeof av === 'function' ? av(agId, 16, subTip || undefined) : '';
  const canRetry = status === 'error' && !question && !readOnly && !l.archived && !l.closed && !x.archived && !x.closed;
  const retryBtn = canRetry
    ? ((anyW?.canContinue && typeof continueButton === 'function' ? continueButton(x, anyW, 'subl-btn-pri') : '')
      || `<button type="button" class="subl-btn-pri" data-act="line-do" data-verb="retry" data-line="${esc(x.id)}">Retry</button>`)
    : '';
  const stopExtra = status === 'error' && !question
    ? `<div class="subl-extra"><div class="subl-acts">${retryBtn}<button type="button" class="subl-link" data-act="open-line" data-line="${esc(x.id)}" data-from-parent="${esc(l.id)}">Inspect partial work</button></div></div>`
    : '';
  const ganttBar = gantt && gantt.meta?.segs?.length && gantt.maxSec > 0
    ? `<span class="lt-gr-b" aria-hidden="true">${gantt.meta.segs.map(seg => `<span class="g-${seg.fam}${seg.cut ? ' g-cut' : ''}${seg.live ? ' is-live' : ''}" style="width:${Math.max(12, (seg.sec / gantt.maxSec) * 100).toFixed(1)}%" data-no-i18n>${esc(seg.name)}</span>`).join('')}</span>`
    : '';
  return `<div class="ln-sub subl-row is-${status}${question ? ' is-need' : ''}${ganttBar ? ' has-gantt' : ''}" data-sub-line="${esc(x.id)}"><button type="button" class="subl-hit${extraCls ? ` ${extraCls}` : ''}" data-act="open-line" data-line="${esc(x.id)}" data-from-parent="${esc(l.id)}"><span class="subl-st">${lnSubStateGlyph(status)}</span><span class="subl-main"><span class="subl-title-line"><span class="subl-title" data-no-i18n>${esc(x.title || x.code || x.slug)}</span>${unread ? '<span class="lp-sub-unread subl-unread" title="Unread" aria-label="Unread"></span>' : ''}</span>${ganttBar}${say ? `<span class="subl-say${live ? ' is-live' : ''}"${live ? '' : ' data-no-i18n'}>${esc(say)}</span>` : ''}</span><span class="subl-meta">${avHtml}${agName ? `<span class="subl-ag-name" data-no-i18n${subTip ? ` title="${esc(subTip)}"` : ''}>${esc(agName)}</span>` : ''}${time ? `<span class="subl-tm${tmCls}"${subStart ? ` data-started="${subStart}" data-tm-fmt="${subFmt}"` : ''}>${esc(time)}</span>` : ''}</span></button>${question ? `<div class="lt-inline-q subl-extra">${question}</div>` : ''}${stopExtra}</div>`;
}
function lnSubsHTML(p, l, t, subs) {
  if (!subs?.length) return '';
  const active = subs.filter(x => !x.archived), archived = subs.filter(x => x.archived);
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const key = `${l.id}:${t.id}:subs`, settledOpen = LINE_LIFE.openTasks.get(key) !== false;
  const oldOpen = Boolean(S.subLinesArchivedOpen?.has(l.id));
  const archListHTML = archived.length
    ? `<div class="subl-arch-list ln-names">${archived.map(a => `<button type="button" class="subl-arch-item lt-link" data-no-i18n data-act="open-line" data-line="${esc(a.id)}" data-from-parent="${esc(l.id)}">${esc(a.title || a.code || a.slug)}</button>`).join('')}</div>`
    : '';
  if (!active.length) {
    return `<div class="ln-n ln-subs subl is-ok" role="region" aria-label="Subtasks"><div class="subl-head"><div class="subl-head-l"><span class="subl-k">Subtasks</span><span class="subl-ratio">None active</span></div><div class="subl-head-r"><button type="button" class="subl-link is-quiet ln-archived" data-act="sublines-archived" data-line="${esc(l.id)}" aria-expanded="${oldOpen}">${oldOpen ? 'Hide' : 'Show'} ${archived.length} archived</button></div></div><div class="subl-rule" aria-hidden="true"></div>${oldOpen ? `<div class="subl-foot">${archListHTML}</div>` : ''}</div>`;
  }
  const allDone = active.every(x => lnSubStatusKind(x) === 'done');
  if (allDone && !settledOpen) {
    const settledItems = active.map(x => {
      const w = Array.isArray(x.stations) ? latestWork(x) : null;
      const agId = w?.agent || x.runAgent || x.agent || '';
      const agName = agId && agId !== 'you' && typeof agentInfo === 'function' ? (agentInfo(agId)?.name || agId) : '';
      const time = w?.took || '';
      const meta = [agName, time].filter(Boolean).join(' · ');
      const unread = typeof lineUnread === 'function' && lineUnread(p, x);
      return `<button type="button" class="subl-settled-lk lt-link" data-no-i18n data-act="open-line" data-line="${esc(x.id)}" data-from-parent="${esc(l.id)}"><span>${esc(x.title || x.code || x.slug)}</span>${unread ? '<i class="lp-sub-unread subl-unread" title="Unread"></i>' : ''}${meta ? `<small>${esc(meta)}</small>` : ''}</button>`;
    }).join('');
    return `<div class="ln-n ln-subs subl is-ok" role="region" aria-label="Finished Subtasks"><div class="subl-head"><div class="subl-head-l"><span class="subl-k">Subtasks</span><span class="subl-ratio">${active.length} of ${active.length} done</span></div><div class="subl-head-r"><button type="button" class="subl-link" data-act="lt-subs" data-key="${esc(key)}" data-result-focus="${esc(key)}" aria-expanded="false">Expand outcomes</button>${archived.length ? `<button type="button" class="subl-link is-quiet ln-archived" data-act="sublines-archived" data-line="${esc(l.id)}" aria-expanded="${oldOpen}">${archived.length} archived</button>` : ''}</div></div>${lnSubProgressRuleHTML(active)}<div class="subl-settled ln-names">${settledItems}</div>${oldOpen && archived.length ? `<div class="subl-foot">${archListHTML}</div>` : ''}</div>`;
  }
  const why = lineRouteSay(l);
  const whyOpen = LINE_LIFE.subWhyOpen.has(key) ? LINE_LIFE.subWhyOpen.get(key) : true;
  const { filtersHtml, visible } = lnSubFilterSlice(active, key);
  const metas = visible.map(x => lnSubTimelineMeta(x));
  const maxSec = Math.max(0, ...metas.map(m => m.totalSec));
  const showGantt = maxSec > 0 && (visible.length >= 2 || metas.some(m => m.switched));
  const swNotes = [...new Set(metas.map(m => m.switchNote).filter(Boolean))];
  const rows = visible.map((x, idx) => lnSubRowHTML(p, l, x, { readOnly, gantt:showGantt ? { meta:metas[idx], maxSec } : null })).join('');
  const archFoot = archived.length
    ? `<div class="subl-foot"><button type="button" class="subl-link is-quiet ln-archived" data-act="sublines-archived" data-line="${esc(l.id)}" aria-expanded="${oldOpen}">${oldOpen ? 'Hide' : 'Show'} ${archived.length} archived</button>${oldOpen ? archListHTML : ''}</div>`
    : '';
  return `<div class="ln-n ln-subs subl is-open" role="region" aria-label="Subtasks"><div class="subl-head"><div class="subl-head-l"><span class="subl-k">Subtasks</span><span class="subl-ratio">${lnSubRatioHTML(active)}</span></div><div class="subl-head-r">${why ? `<button type="button" class="subl-link" data-act="lt-subs-why" data-key="${esc(key)}" data-result-focus="${esc(key)}:why" aria-expanded="${whyOpen}">${whyOpen ? 'Hide why' : 'Why split'}</button>` : ''}${allDone ? `<button type="button" class="subl-link is-quiet" data-act="lt-subs" data-key="${esc(key)}" data-result-focus="${esc(key)}" aria-expanded="true">Collapse</button>` : ''}</div></div>${lnSubProgressRuleHTML(active)}${why && whyOpen ? `<div class="subl-why ln-why"><p>${why}</p></div>` : ''}${filtersHtml}<div class="subl-list">${rows}</div>${swNotes.length ? `<div class="lt-g-why" data-no-i18n>${esc(swNotes.join(' '))}</div>` : ''}${archFoot}</div>`;
}
// Why the agent shared the work out, in its own sentence.
function lineRouteSay(l) {
  if ((HOSTED && !HOSTED.onComputer) || !l.route || l.route === 'self' || !l.routeWhy) return '';
  return `<span data-no-i18n>${esc(l.routeWhy)}</span>`;
}

// What a request shows as its result: the workflow's own, or the Work that answered.
function taskResultOf(p, l, t) {
  const runs = t.runs || [], hasWfSteps = Boolean(t.workflow?.steps?.length);
  const showWfResult = hasWfSteps && canShowWorkflowResult(l, t.workflow, t.running);
  const wfResultRuns = showWfResult ? (Array.isArray(t.resultRuns) ? t.resultRuns : resolveWorkflowResultRuns(l, t)) : [];
  const wfResult = showWfResult
    ? (wfResultRuns.length
        ? (runs.find(r => r.s.id === t.workflow.resultStepId) || wfResultRuns[wfResultRuns.length - 1].run)
        : (Array.isArray(t.workflow.resultSteps) ? null : (runs.find(r => r.s.id === t.workflow.resultStepId) || runs.findLast(r => r.s.state === 'done' && !r.isOp))))
    : null;
  const answered = !hasWfSteps && t.mainRun?.s.state === 'done' ? t.mainRun : null;
  const waitingResult = !hasWfSteps && !t.running
    ? (runs.findLast(r => !r.isOp && waitingRunHasResult(p, l, r))
      || (t.mainRun && waitingRunHasResult(p, l, t.mainRun) ? t.mainRun : null))
    : null;
  return { wfResult, wfResultRuns, resultRun:wfResult || waitingResult || answered || null };
}

function lineTaskCardHTML(p, l, t, isOpen = true, { latest = true, subs = [] } = {}) {
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const look = t.stateKey || 'done';
  const shell = (cls, body) => `<article class="lt-row s-${look}${cls}" id="lt-task-${esc(t.id)}" data-task-id="${esc(t.id)}">${body}</article>`;
  if (isOpen === false) return shell('', `${lnAskHTML(p, l, t, false, { latest })}${foldedResHTML(p, l, t)}`);

  const runs = t.runs || [];
  const isCanvasTask = Boolean(t.ask?.canvas || runs.some(r => r.s?.canvas) || (typeof EMBED !== 'undefined' && EMBED && !EMBED.rail));
  const hasWfSteps = Boolean(t.workflow?.steps?.length);
  const choosing = Boolean(!isCanvasTask && !hasWfSteps && t.workflowChoosing && wfPref('enabled') && l.workflows !== false);
  const none = Boolean(!isCanvasTask && !hasWfSteps && !choosing && t.workflowNone && wfPref('enabled') && l.workflows !== false);
  const hasActiveWork = (l.stations || []).some(s => isWork(s) && s.state === 'active');
  const waitingToStart = Boolean(
    !runs.length && !t.unsent && !t.queued && !t.ask?.finishedAsk && !t.ask?.answered
    && latest && !l.archived && !l.closed
    && (l.starting || l.status === 'not-started' || (l.status === 'working' && !hasActiveWork))
  );
  const choosingBeforeWork = Boolean(waitingToStart && choosing);
  const strip = choosing && !runs.length && !choosingBeforeWork ? wfStripHTML(p, l, t, { mode:'choosing', readOnly }) : '';

  const { wfResult, wfResultRuns, resultRun } = taskResultOf(p, l, t);
  const stoppedRun = hasWfSteps || t.running ? null : t.errored ? runs.findLast(r => r.s.state === 'error' || (r.s.state === 'off' && r.s.off === 'stopped')) : lnYouStopped(t);
  const pastStoppedRun = !hasWfSteps && !t.running && !resultRun && !stoppedRun
    ? (() => { const last = runs.at(-1); return last && last.s.state === 'off' && last.s.off === 'stopped' ? last : null; })()
    : null;
  const shownStoppedRun = stoppedRun || pastStoppedRun;
  const settled = !t.running && !t.waiting && !t.parentWaiting && !t.errored;
  const runsByStepId = new Map(runs.map(r => [r.s.id, r]));
  const questions = taskQuestions(p, l, t);

  const nodes = [];
  if (t.ask?.finishedAsk) nodes.push(lnNode('lt-live is-done', lnMark('ok'), finishedAskHTML(l, t.ask)));
  const stepSubs = hasWfSteps && typeof lnStepSubs === 'function' ? lnStepSubs(t, subs) : { byStep:new Map(), rest:subs };

  const activeSubs = (subs || []).filter(x => !x.archived);
  const hasLiveSub = activeSubs.some(x => !lnSubSettled(subLineInParent(x)));
  const hasStoppedSub = activeSubs.some(x => lnSubHalted(subLineInParent(x)));
  const wkKey = `${l.id}:${t.id}`;
  let wfLedgerRendered = false;

  const studyHideRunChrome = l.pageType === 'study' && Boolean(resultRun);
  let hideRunChrome = false;
  if (hasWfSteps) {
    // Design 2: Unified Workflow Header Bar + Open borderless step ledger by default (user can fold via "Steps ▾").
    const canToggleSteps = Boolean(settled && !t.queued && !questions.size && !hasLiveSub && !hasStoppedSub);
    // A finished study Task hides its workflow header, folded summary, and relay baton; clicking the result's first line opens Run details.
    hideRunChrome = studyHideRunChrome && canToggleSteps;
    if (!hideRunChrome) {
      const stepsOpen = !canToggleSteps
        ? true
        : (LINE_LIFE.stepsOpen.has(wkKey) ? LINE_LIFE.stepsOpen.get(wkKey) : l.pageType !== 'study');
      nodes.push(lnWfHeadHTML(p, l, t, { readOnly, stepsOpen, canToggleSteps, resultRun }));
      if (stepsOpen) {
        const wfNodes = lnStepsHTML(p, l, t, runsByStepId, { readOnly, questions, resultShown:wfResult?.s.id || '', subsByStep:stepSubs.byStep, restSubs:stepSubs.rest, latest });
        if (wfNodes) { nodes.push(wfNodes); wfLedgerRendered = true; }
      } else {
        const foldedSum = wfFoldedSummaryHTML(l, t, { canEdit:!readOnly && !l.archived && !l.closed, running:Boolean(t.running) });
        if (foldedSum) { nodes.push(foldedSum); wfLedgerRendered = true; }
        if (stepSubs.rest.length && !activeSubs.every(x => subLineInParent(x).key === 'done')) {
          nodes.push(lnSubsHTML(p, l, t, stepSubs.rest));
        }
      }
    }
  } else if (resultRun && settled && !stoppedRun && !t.queued && !questions.size && !hasLiveSub) {
    // Design 2: Direct turn leads with prominent Agent + Model + Diff header right above the full result.
    hideRunChrome = studyHideRunChrome && !hasStoppedSub;
    if (!hideRunChrome) {
      const multiRun = runs.length > 1 || stepSubs.rest.length > 0;
      const studyFold = l.pageType === 'study';
      const defaultStepsOpen = studyFold ? hasStoppedSub : Boolean(hasStoppedSub || activeSubs.length > 0 || (latest && runs.length > 1));
      const stepsOpen = LINE_LIFE.stepsOpen.has(wkKey) ? LINE_LIFE.stepsOpen.get(wkKey) : defaultStepsOpen;
      const relays = wfPref('showHelpers') && typeof helperRelay === 'function' ? helperRelay(l) : [];
      const dh = wfPref('showHelpers') ? wfStepHelpers(l, null, resultRun.s, relays) : null;
      const hasHelpers = Boolean(dh && (dh.skills.length || dh.opinions.length));
      // A study Task folds its Helpers row with its steps, so Steps shows even for one Run.
      nodes.push(lnDirectHeadHTML(p, l, t, resultRun, { readOnly, multiRun:multiRun || (studyFold && hasHelpers), stepsOpen, none }));
      if (hasHelpers && (!studyFold || stepsOpen)) {
        nodes.push(wfHelperRowHTML(esc(l.id), null, resultRun.s, 'done', dh, { l, direct:true }));
      }
      if (multiRun && stepsOpen) {
        const multiInner = `${runs.length > 1 ? lnRunsHTML(p, l, t, { questions, main:resultRun, stopped:stoppedRun, choosing }) : ''}${lnSubsHTML(p, l, t, stepSubs.rest)}`;
        if (multiInner) nodes.push(`<div class="lt-steps">${multiInner}</div>`);
      }
    }
  } else if (!hasWfSteps && runs.length === 1 && !t.queued && !shownStoppedRun
    && runs[0].s.state !== 'active' && !runs[0].s.reviewing && runs[0].s.state !== 'off' && runs[0].s.state !== 'todo'
    && (runs[0].s.state === 'wait' || questions.has(runs[0].s.id) || (resultRun && (t.waiting || t.parentWaiting)))) {
    // Single non-running direct Run waiting on the person: keep its clickable attribution header
    // (with inline "No workflow" switcher on the right), render any saved result/previews below,
    // and leave its question card for underneath the result.
    const headRun = resultRun || runs[0];
    const multiRun = stepSubs.rest.length > 0 && !hasLiveSub && !hasStoppedSub;
    const stepsOpen = multiRun ? (LINE_LIFE.stepsOpen.has(wkKey) ? LINE_LIFE.stepsOpen.get(wkKey) : true) : stepSubs.rest.length > 0;
    nodes.push(lnDirectHeadHTML(p, l, t, headRun, { readOnly, multiRun, stepsOpen, none }));
    if (stepSubs.rest.length && stepsOpen) nodes.push(lnSubsHTML(p, l, t, stepSubs.rest));
  } else {
    const inlineWfCtrl = choosing
      ? wfStripHTML(p, l, t, { mode:'choosing', readOnly, inline:true })
      : (none && runs.length ? wfStripHTML(p, l, t, { mode:'none', readOnly, inline:true }) : '');
    const deferQuestionId = !hasWfSteps && resultRun && questions.has(resultRun.s.id) ? resultRun.s.id : '';
    const runsHtml = lnRunsHTML(p, l, t, { questions, main:resultRun, stopped:shownStoppedRun, choosing, wfCtrl:inlineWfCtrl, deferQuestionId });
    if (none && runs.length && !runsHtml.includes('wf-strip') && !(shownStoppedRun && runs.length === 1)) {
      nodes.push(wfStripHTML(p, l, t, { mode:'none', readOnly }));
    }
    nodes.push(runsHtml);
    nodes.push(lnSubsHTML(p, l, t, stepSubs.rest));
  }

  if (resultRun) {
    const outs = collectResultOutputs(p, l, wfResultRuns, resultRun);
    const soft = !latest || !settled;
    nodes.push(lnResultHTML(p, l, t, resultRun, outs, { latest, soft, afterWf:!hideRunChrome && hasWfSteps && (wfLedgerRendered || t.workflow.steps.filter(st => st.workId && st.state !== 'skipped').length >= 2), hideRunChrome, subs, resultRuns:wfResultRuns }));
  }
  if (shownStoppedRun) {
    const isActiveStop = Boolean(stoppedRun);
    const outs = collectRunOutputs(p, l, shownStoppedRun, { reportFiles:true });
    const rawPartial = resultRun ? '' : workResultText(p, shownStoppedRun.s);
    const left = rawPartial ? workSummaryParts(rawPartial).lead : '';
    const partial = left === stopWhyWords(shownStoppedRun.s) || left === shownStoppedRun.s.why || /^stopped by you\.?$/i.test(left) ? '' : left;
    const previewPaths = new Set([...outs.pages, ...outs.pics].map(o => o.path).filter(Boolean));
    const partialLead = { html:'' };
    const morePartial = partial && rawPartial ? (lnRenderFullMarkdown(p, l, shownStoppedRun.s, rawPartial, partial, previewPaths, { leadOut:partialLead }) || '') : '';
    const doneDetail = typeof stoppedWorkDetailHTML === 'function' ? stoppedWorkDetailHTML(p, l, shownStoppedRun.s, { hasResultText:Boolean(partial) }) : '';
    if (runs.length === 1) nodes.push(lnDirectHeadHTML(p, l, t, shownStoppedRun, { readOnly, multiRun:false, stepsOpen:false, none }));
    const outputs = resultRun ? '' : outputPreviewGridHTML(p, l, t, [...outs.pages, ...outs.pics], shownStoppedRun.s.id) + singleLineOutputsHTML(p, l, t, outs.files);
    const stopCls = `ln-st ln-stop${isActiveStop ? ' lt-live is-need' : ' is-past'}`;
    const errCls = isActiveStop && t.errored ? ' lt-errline' : '';
    const markKind = isActiveStop && t.errored ? 'stop' : 'none';
    const acts = isActiveStop ? lnStopActsHTML(l, t, { retry:t.errored }) : '';
    nodes.push(lnNode(stopCls, lnMark(markKind), `<p class="ln-lead${errCls}">${esc(stopWhyWords(shownStoppedRun.s) || shownStoppedRun.s.why || 'Stopped before finishing.')}</p>${partial ? `<p class="ln-body" data-no-i18n>${partialLead.html || esc(partial)}</p>` : ''}${morePartial ? `<div class="lt-res-md ln-stopped-md" data-no-i18n>${morePartial}</div>` : ''}${doneDetail}${outputs}${acts}`, ` data-step="${esc(shownStoppedRun.s.id)}"`));
  } else if (hasWfSteps && t.errored && !t.workflow.steps.some(st => wfStepKind(st, st.workId ? stationById(l, st.workId) : null) === 'bad')) {
    nodes.push(lnNode('ln-st ln-stop lt-live is-need', lnMark('stop'), `<p class="ln-lead lt-errline">Stopped before finishing.</p>${lnStopActsHTML(l, t)}`));
  }
  if (t.queued && t.primaryWork && !hasWfSteps) {
    const running = l.stations.find(x => isWork(x) && x.state === 'active');
    const acts = readOnly || l.archived || l.closed ? '' : `${typeof startQueuedButton === 'function' ? startQueuedButton(l, t.primaryWork).replace('btn sm primary', 'lt-btn is-primary') : ''}${typeof unqueueButton === 'function' ? unqueueButton(l, t.primaryWork, running).replace('btn sm', 'lt-link') : ''}`;
    nodes.push(lnNode('ln-st lt-live is-todo', lnMark('todo'), `<p class="ln-say">Starts when the active Run has saved its result</p>${acts ? `<div class="lt-acts">${acts}</div>` : ''}`));
  }
  // Any question not yet beside the step that asked it (including a waiting direct Run's question, placed beneath its result).
  for (const [stepId, html] of questions.entries()) nodes.push(lnNode('ln-q lt-live is-need', lnMark(t.parentWaiting ? 'todo' : 'ask'), html, stepId ? ` data-step="${esc(stepId)}"` : ''));
  // It waits on an answer that has no card of its own: the agent's words, and the box below.
  if (t.waiting && !nodes.join('').includes('lt-inline-q')) {
    const w = runs.map(r => r.s).find(s => isWork(s) && (s.state === 'wait' || s.asked || s.waitingReply || workQuestions(l, s).length)) || null;
    const why = w ? (workQuestions(l, w)[0]?.text || w.why || (typeof waitingWhyOf === 'function' ? waitingWhyOf(l) : '') || '') : '';
    nodes.push(lnNode('ln-q lt-live is-need', lnMark('ask'), `<p class="ln-lead" data-no-i18n>${lnSay(why || 'Needs your reply to continue.')}</p>${w ? `<div class="ln-who">${resultDetailsHTML(l, t, { s:w })}</div>` : ''}`));
  }
  if (t.parentWaiting && !nodes.join('').includes('lt-inline-q')) nodes.push(lnNode('ln-st lt-live is-todo', lnMark('todo'), '<p class="ln-say">Waiting on parent</p>'));
  if (waitingToStart) {
    if (choosingBeforeWork) {
      const startAgent = 'reader' in t.workflowChoosing ? (t.workflowChoosing.reader || '') : (l.runAgent || l.agent || '');
      const inlineCtrl = wfStripHTML(p, l, t, { mode:'choosing', readOnly, inline:true });
      const rowHtml = inlineCtrl
        ? `<div class="ln-run-head">${lnRowHTML(l, { name:'', own:true, say:lnNowWords(null, true), live:true })}<div class="ln-run-r">${inlineCtrl}</div></div>`
        : lnRowHTML(l, { name:'', own:true, say:lnNowWords(null, true), live:true });
      nodes.push(lnNode('ln-st ln-run is-live', lnMark('run', startAgent), `${rowHtml}${workResultSkeletonHTML({})}`));
    } else {
      nodes.push(lnNode('ln-st lt-live is-todo', lnMark('todo'), '<p class="ln-say">Waiting to start…</p>'));
    }
  }
  const body = nodes.filter(Boolean).join('');
  const unsent = t.unsent && t.ask && typeof unsentFoot === 'function' ? unsentFoot(p, l, t.ask, '', true) : '';
  return shell(' is-open', `${lnAskHTML(p, l, t, true, { latest, strip, unsent })}${body ? `<div class="lt-body">${body}</div>` : ''}`);
}

// The next things to ask for: clean "Suggested next" section above the editorial sign-off rule.
function lineNextStepHTML(l, m) {
  const n = m?.needs?.next || null;
  if (!n) return '';
  const line = esc(l.id), key = esc(n.key || n.work?.id || '');
  const off = `<button type="button" class="lt-link is-quiet lt-next-off" data-act="lt-next-off" data-line="${line}" data-key="${key}" data-work="${esc(n.work?.id || '')}">Not now</button>`;
  const section = (cls, body) => `<section class="lt-next${cls}" id="lpNext" aria-label="Suggested next">${body}</section>`;
  const todo = body => lnNode('is-fut', '<i class="ln-fu"></i>', body);
  if (n.kind === 'decline') {
    const picked = LINE_LIFE.declineChips.get(n.key) || new Set();
    const note = LINE_LIFE.declineNotes.get(n.key) || '';
    const chips = (n.chips || []).length
      ? `<div class="lt-decl-chips" role="group" aria-label="Quick feedback">${n.chips.map(ch => {
          const on = picked.has(ch);
          return `<button type="button" class="lt-decl-chip${on ? ' is-on' : ''}" data-act="lt-decline-chip" data-line="${line}" data-key="${key}" data-chip="${esc(ch)}" aria-pressed="${on}">${esc(ch)}</button>`;
        }).join('')}</div>`
      : '';
    return section(' is-decline', todo(`<p class="lt-next-w">${esc(n.why)}</p>${chips}
      <input type="text" class="lt-decl-input" data-decl-key="${key}" value="${esc(note)}" placeholder="What was missing? (optional)" aria-label="What was missing? (optional)">
      <div class="lt-acts"><button type="button" class="lt-btn is-primary" data-act="lt-next-go" data-line="${line}" data-key="${key}" data-ask="${esc(n.baseAsk)}" data-title="${esc(n.title)}" data-decline="1">${esc(n.title)}</button>${off}</div>`));
  }
  if (n.kind === 'decline-repeat') {
    const plan = n.steps[1];
    return section(' is-decline', todo(`<p class="lt-next-t">${esc(n.title)}</p><p class="lt-next-w">${esc(n.why)}</p>
      <div class="lt-acts"><button type="button" class="lt-btn is-primary" data-act="lt-next-compose" data-line="${line}" data-placeholder="${esc(n.steps[0]?.placeholder || 'Describe what you want…')}">${esc(n.steps[0]?.label || 'Describe what you want')}</button>${plan ? `<button type="button" class="lt-link" data-act="lt-next-go" data-line="${line}" data-key="${key}" data-ask="${esc(plan.ask)}" data-title="${esc(plan.label)}">${esc(plan.label)}</button>` : ''}${off}</div>`));
  }
  const head = `<div class="lt-next-head"><span class="lt-next-lbl">Suggested next</span>${off}</div>`;
  const row = (x, extra = '') => `<div class="lt-next-row">${todo(`<button type="button" class="ln-nx" data-act="lt-next-go" data-line="${line}" data-key="${key}"${x.path ? ` data-path="${esc(x.path)}"` : ''} data-ask="${esc(x.ask)}" data-title="${esc(x.label)}"><b class="lt-next-rt">${esc(x.label)}</b>${x.ask && x.ask !== x.label ? `<span class="lt-next-ask">${esc(nextSay(x.ask))}</span>` : ''}</button>${extra}`)}</div>`;
  if (n.kind === 'chosen') {
    const change = n.alt?.change ? `<button type="button" class="lt-link" data-act="lt-change" data-line="${line}" data-step="${esc(n.work?.id || '')}" data-title="${esc(n.task?.title || '')}">${esc(n.alt.label)}</button>` : '';
    return section('', `${head}${row(n.steps[0], change ? `<div class="lt-next-acts">${change}</div>` : '')}`);
  }
  return section('', `${head}${n.steps.map(x => row(x)).join('')}`);
}

function leftActionButtonHTML(l, item) {
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  if (readOnly && !['open-line', 'line-work', 'life-goto-asks', 'lt-goto'].includes(item.act)) return '';
  if (item.act === 'lt-goto') return `<button type="button" class="lt-btn is-ghost" data-act="lt-goto" data-line="${esc(item.line || l.id)}" data-task="${esc(item.taskId || '')}">${esc(item.actLabel || 'Show')}</button>`;
  if (item.act === 'open-line') return `<button type="button" class="lt-btn is-ghost" data-act="open-line" data-line="${esc(item.line)}">${esc(item.actLabel)}</button>`;
  if (item.act === 'line-work') return `<button type="button" class="lt-btn is-ghost" data-act="line-work" data-line="${esc(item.line)}" data-step="${esc(item.step)}">${esc(item.actLabel)}</button>`;
  if (item.act === 'work-review') return `<button type="button" class="lt-btn is-ghost" data-act="work-review" data-line="${esc(item.line)}" data-step="${esc(item.step)}">${esc(item.actLabel)}</button>`;
  if (item.act === 'life-start-left') return `<button type="button" class="lt-btn is-ghost" data-act="life-start-left" data-line="${esc(l.id)}" data-prompt="${esc(item.prompt || item.text)}">${esc(item.actLabel)}</button>`;
  return `<button type="button" class="lt-btn is-ghost" data-act="${esc(item.act)}">${esc(item.actLabel)}</button>`;
}

function askPreviewText(t) {
  const raw = t?.ask ? cleanAskBody(t.ask.text || '') : (t?.title || '');
  return firstLine(raw) || t?.title || 'Ask';
}
function syncAskMapHeader() {
  const page = $('#linePage'), btn = $('#lpAsksBtn');
  if (!page || !btn) return;
  const has = page.classList.contains('has-ask-map');
  btn.hidden = !has;
  btn.classList.toggle('has-asks', has);
}
function spyAskMap() {
  const map = $('#lpMap'), box = $('#lpScroll');
  if (!map || !box || map.hidden) return;
  const btns = $$('button[data-task]', map);
  if (!btns.length) return;
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  const y = rectOf(box).top + 80;
  let cur = btns[0].dataset.task;
  for (const b of btns) {
    const row = document.getElementById(`lt-task-${b.dataset.task}`);
    if (row && rectOf(row).top <= y) cur = b.dataset.task;
  }
  if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) cur = btns.at(-1).dataset.task;
  for (const b of btns) b.classList.toggle('is-on', b.dataset.task === cur);
}
function lnTaskRelayFams(p, l, t, subsByTask) {
  const wfSteps = (t.workflow?.steps || []).filter(st => st.workId && st.state !== 'skipped');
  if (wfSteps.length >= 2) {
    return wfSteps.map(st => {
      const station = st.workId ? stationById(l, st.workId) : null;
      const agId = st.agentId || station?.agent || '';
      const rawName = (st.agent && st.agent !== agId) ? st.agent : ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || st.agent || '');
      const ag = typeof wfAgentParts === 'function' ? (wfAgentParts(rawName, agId, station).name || rawName) : rawName;
      return { fam:st.isChecking ? 'chl' : lnAgentFamily(agId, station?.model || station?.picked?.model || st.agent || ''), ag };
    });
  }
  const runs = (t.runs || []).filter(r => r?.s && r.s.state !== 'todo' && r.s.off !== 'discarded');
  if (runs.length >= 2) {
    return runs.map(r => {
      const agId = r.agent || r.s?.agent || '';
      const rawName = r.agentName || ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || '');
      const ag = typeof wfAgentParts === 'function' ? (wfAgentParts(rawName, agId, r.s).name || rawName) : rawName;
      return { fam:r.isOp ? 'chl' : lnAgentFamily(agId, r.s?.model || r.s?.picked?.model || ''), ag };
    });
  }
  const subs = [];
  if (subsByTask?.get(t.id)?.length) subs.push(...subsByTask.get(t.id));
  if (t.workflow?.steps?.length && typeof subLinesOf === 'function') {
    for (const st of t.workflow.steps) {
      if (st.type !== 'auto') continue;
      for (const x of subLinesOf(p, l)) {
        if (x && !x.archived && !x.closed && LINE_STATUS.workflowOwnsPart(st, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt)) subs.push(x);
      }
    }
  }
  if (subs.length >= 1) {
    const out = [], seen = new Set();
    const pushFam = (fam, ag) => {
      const k = `${fam}:${ag}`;
      if (!seen.has(k)) { seen.add(k); out.push({ fam, ag }); }
    };
    for (const sub of subs) {
      if (!sub || sub.archived || sub.closed) continue;
      const meta = lnSubTimelineMeta(sub);
      if (meta.segs.length) {
        for (const g of meta.segs) pushFam(g.fam, g.name);
      } else {
        const w = Array.isArray(sub.stations) ? (latestWork(sub) || [...sub.stations].reverse().find(isWork) || null) : null;
        const agId = w?.agent || sub.runAgent || sub.agent || '';
        const ag = (agId && agId !== 'you' && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || '';
        if (ag) pushFam(lnAgentFamily(agId, w?.model || w?.picked?.model || ''), ag);
      }
    }
    const synthRun = t.mainRun || (t.runs || []).findLast(r => r?.s && r.s.state === 'done' && !r.isOp) || null;
    if (synthRun?.s) {
      const agId = synthRun.agent || synthRun.s.agent || '';
      const rawName = synthRun.agentName || ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || '');
      const ag = typeof wfAgentParts === 'function' ? (wfAgentParts(rawName, agId, synthRun.s).name || rawName) : rawName;
      if (ag) pushFam(lnAgentFamily(agId, synthRun.s.model || synthRun.s.picked?.model || ''), ag);
    }
    if (out.length >= 2) return out;
  }
  return [];
}
function syncAskMap(p, l, tasks = []) {
  const page = $('#linePage'), map = $('#lpMap');
  const has = Boolean(lineTasksMode() && tasks.length >= 4);
  if (page) page.classList.toggle('has-ask-map', has);
  syncAskMapHeader();
  if (!map) return;
  map.hidden = !has;
  map.classList.toggle('has-asks', has);
  map.classList.toggle('is-dense', tasks.length > 20);
  if (!has) {
    if (map.dataset.h) { map.dataset.h = ''; map.innerHTML = ''; }
    return;
  }
  const subsByTask = typeof lnSubsByTask === 'function' ? lnSubsByTask(p, l, tasks) : new Map();
  const html = tasks.map(t => {
    const label = stepPlain(askPreviewText(t), 120);
    const relayFams = lnTaskRelayFams(p, l, t, subsByTask);
    const hasRelay = relayFams.length >= 2;
    const gradStops = hasRelay ? relayFams.map(x => `var(--lt-fam-${x.fam}, var(--lt-ac))`).join(', ') : '';
    const styleAttr = hasRelay ? ` style="--lt-relay-grad:linear-gradient(90deg, ${gradStops})"` : '';
    const relayHtml = hasRelay
      ? `<small class="lt-map-relay">${relayFams.map(x => `<b class="lt-map-dot is-${x.fam}"></b>`).join('')}<em data-no-i18n>${esc(relayFams.map(x => x.ag).filter(Boolean).join(' → '))}</em></small>`
      : '';
    return `<button type="button" class="${hasRelay ? 'has-relay' : ''}"${styleAttr} data-act="lt-jump-ask" data-task="${esc(t.id)}" aria-label="${esc(label)}"><i></i><span><b data-no-i18n>${esc(label)}</b>${relayHtml}</span></button>`;
  }).join('');
  if (map.dataset.h !== html) {
    map.dataset.h = html;
    map.innerHTML = html;
  }
  spyAskMap();
}
function jumpToAsk(taskId) {
  const box = $('#lpScroll'), row = document.getElementById(`lt-task-${taskId}`);
  if (!box || !row) return;
  if (typeof stopLineBottom === 'function') stopLineBottom();
  drawOldWorksFrom(row);
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  // The Task page is drawn larger (--task-scale), and a scroll counts in its own, smaller lengths.
  const top = Math.max(0, (rectOf(row).top - rectOf(box).top) / scrollerZoomFactor(box) + box.scrollTop - 12);
  box.scrollTo({ top, behavior:reducedMotion() ? 'auto' : 'smooth' });
  spyAskMap();
}

function tasksFeedHTML(p, l, m) {
  const scheduleHtml = typeof scheduleOriginHTML === 'function' ? scheduleOriginHTML(p, l) : '';
  const entries = m?.entries || [];
  if (!entries.length) {
    return `${scheduleHtml}<div class="lt-empty"><strong>Nothing on this Task yet</strong><p>Say what you want in the box below.</p><div class="lt-starts">${['Fix a bug', 'Design a page', 'Plan a feature'].map(s => `<button type="button" class="lt-btn is-ghost" data-act="life-start-left" data-line="${esc(l.id)}" data-prompt="${esc(s + ': ')}">${esc(s)}</button>`).join('')}</div></div>`;
  }
  const tasks = m?.tasks || [];
  const last = tasks.at(-1);
  const subs = typeof lnSubsByTask === 'function' ? lnSubsByTask(p, l, tasks) : new Map();
  const multiDay = new Set(tasks.map(t => t.day).filter(Boolean)).size > 1;
  let curDay = '';
  const renderEntry = e => {
    if (e.type === 'standalone') {
      if (e.s.kind === 'note') {
        const editing = !l.archived && !l.closed && S.editNote === `${l.id}/${e.s.id}`;
        const tm = !editing && e.s.when ? `<span class="ln-tm ln-note-tm">${esc(e.s.when)}</span>` : '';
        const tools = !editing ? noteToolsHTML(p, l, e.s) : '';
        const foot = !editing && (tm || tools) ? `<div class="ln-bubble-foot" data-morph-key="foot">${tm}${tools}</div>` : '';
        return `<div class="lt-standalone lt-turn-note"><div class="ln-n ln-note${editing ? ' is-editing-row' : ''}"><div class="ln-bd"><div class="ln-ask-row" data-morph-key="ask-row">${noteItem(p, l, e.s, { omitTools: true })}</div>${foot}</div></div></div>`;
      }
      if (e.s.kind === 'canvas') {
        const tm = e.s.when ? `<span class="ln-tm ln-canvas-tm">${esc(e.s.when)}</span>` : '';
        const tools = canvasToolsHTML(p, l, e.s);
        const foot = tm || tools ? `<div class="ln-bubble-foot" data-morph-key="foot">${tm}${tools}</div>` : '';
        return `<div class="lt-standalone lt-turn-canvas"><div class="ln-n ln-canvas"><div class="ln-bd">${canvasItem(p, l, e.s, { omitTools: true })}${foot}</div></div></div>`;
      }
      return `<div class="lt-standalone">${itemHTML(p, l, e.s)}</div>`;
    }
    const t = e.task;
    let dayHtml = '';
    if (multiDay && t.day && t.day !== curDay) {
      curDay = t.day;
      dayHtml = `<div class="lt-day">${esc(curDay)}</div>`;
    }
    return dayHtml + lineTaskCardHTML(p, l, t, true, { latest:t === last, subs:subs.get(t.id) || [] });
  };
  let trailingUnsent = entries.length;
  while (trailingUnsent > 0 && entries[trailingUnsent - 1]?.type === 'task' && entries[trailingUnsent - 1].task?.unsent) {
    trailingUnsent--;
  }
  // Every Task ends with the same sign-off bar, whether its branch is merged or not; Merge stays in the header.
  const nextHtml = l.archived ? '' : lineNextStepHTML(l, m);
  const tailHtml = l.pageType === 'study' ? lineStudyTailHTML(p, l, m, nextHtml, lineReviewAllHTML(p, l)) : `${nextHtml}${lineReviewAllHTML(p, l)}`;
  if (trailingUnsent > 0 && trailingUnsent < entries.length && tailHtml) {
    const beforeBody = entries.slice(0, trailingUnsent).map(renderEntry).join('');
    const afterBody = entries.slice(trailingUnsent).map(renderEntry).join('');
    return `${scheduleHtml}<div class="lt-groups${nextHtml ? ' has-next' : ''}">${beforeBody}</div>${tailHtml}<div class="lt-groups lt-groups-unsent">${afterBody}</div>`;
  }
  const body = entries.map(renderEntry).join('');
  return `${scheduleHtml}<div class="lt-groups${nextHtml ? ' has-next' : ''}">${body}</div>${tailHtml}`;
}
// A finished study Task folds its next step and sign-off into one row (study.js draws it); a click shows them as they were.
// A decision you still owe (after you said a result missed) stays on the page, and nothing folds while a Run is going.
function lineStudyTailHTML(p, l, m, nextHtml, reviewHtml) {
  const plain = `${nextHtml}${reviewHtml}`;
  if (l.pageType !== 'study' || !plain) return plain;
  if (typeof lineWorking === 'function' && lineWorking(l)) return plain;
  const decision = /^decline/.test(String(m?.needs?.next?.kind || '')) ? nextHtml : '';
  const next = decision ? '' : nextHtml;
  if (!next && !reviewHtml) return plain;
  const line = esc(l.id), open = LINE_LIFE.studyTailOpen.has(l.id);
  const words = next && reviewHtml ? 'Next step and sign-off' : next ? 'Suggested next' : 'Sign-off';
  const own = expanded => `<button type="button" class="lt-study-tail-row" data-act="lt-study-tail" data-line="${line}" aria-expanded="${expanded}"><span>${words}</span>${ic('down', 12)}</button>`;
  if (open) return `${decision}<section class="lt-study-tail is-open" data-line="${line}">${own(true)}${next}${reviewHtml}</section>`;
  let row = typeof studyTailSummaryHTML === 'function' ? String(studyTailSummaryHTML(p, l, { next, review:reviewHtml }) || '') : '';
  if (!row) row = own(false);
  // study.js's row either uses this toggle or opens itself (study-tail); only a row with neither gets ours.
  else if (!/data-act="(?:lt-)?study-tail"/.test(row)) row += own(false);
  return `${decision}<section class="lt-study-tail" data-line="${line}">${row}</section>`;
}
ACT['lt-study-tail'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!p || !l) return;
  if (LINE_LIFE.studyTailOpen.has(l.id)) LINE_LIFE.studyTailOpen.delete(l.id);
  else LINE_LIFE.studyTailOpen.add(l.id);
  paintLineLifecycle(p, l);
  $(`#lpTasks .lt-study-tail[data-line="${CSS.escape(l.id)}"] [data-act="lt-study-tail"]`)?.focus({ preventScroll:true });
};
// Editorial Sign-Off Rule (Design 2): primary high-contrast Mark all reviewed control at the bottom of the Line,
// transitioning to a calm signed-off confirmation with Undo and Next to review once cleared.
// What there is to sign off in a Task. null while it is not the time: at work, archived, or only to be read.
function lineSignoff(l) {
  if (typeof lineWorking !== 'function' || typeof canMarkReviewed !== 'function') return null;
  if ((typeof HOSTED !== 'undefined' && HOSTED?.read) || l.archived || l.closed || lineWorking(l)) return null;
  if (l.workflow && (l.workflow.state === 'running' || l.workflow.state === 'waiting')) return null;
  const reviewable = typeof canReview === 'function' ? (l.stations || []).filter(s => canReview(s)) : [];
  const open = reviewable.filter(s => !s.reviewed).map(s => s.id);
  return { open, show:open.length > 0 || canMarkReviewed(l), reviewed:reviewable.filter(s => s.reviewed) };
}
function lineReviewAllHTML(p, l) {
  const sign = lineSignoff(l);
  if (!sign) return '';
  const { open, show, reviewed } = sign;
  const subs = l.orchestratorRef && typeof subLinesOf === 'function' ? subLinesOf(p, l) : [];
  const plan = subs.length && typeof reviewTreePlan === 'function' ? reviewTreePlan(p, l) : null;
  const subCount = plan ? (plan.subMarkableCount + (!HOSTED ? plan.subStoppedCount + plan.subWaitingCount : 0)) : 0;
  const tree = subCount > 0;
  const subWord = subCount === 1 ? 'Subtask' : 'Subtasks';
  const key = `${p.id}:${l.id}`, line = esc(l.id);
  const saving = S.lineMarkSaving?.has(key) ? ' disabled aria-busy="true"' : '';
  const treeSaving = S.treeReviewSaving?.has(key) ? ' disabled aria-busy="true"' : '';
  const treeBtn = `<button type="button" class="lt-btn-pri lt-rall-go" data-act="review-tree-menu" data-line="${line}" aria-haspopup="dialog"${treeSaving}>${ic('check', 13)}<span>With ${subCount} ${subWord}</span>${ic('down', 12)}</button>`;

  if (show || (!reviewed.length && tree)) {
    const primaryLabel = open.length > 1 ? 'Mark all reviewed' : 'Mark reviewed';
    const subCopy = open.length > 1
      ? `All ${open.length} finished results clear from To review once marked.`
      : open.length === 1
        ? '1 finished result clears from To review once marked.'
        : 'Clears this Task from To review once marked.';
    const actionBtn = show && tree
      ? `<span class="lt-btn-split"><button type="button" class="lt-btn-pri lt-rall-go" data-act="all-reviewed" data-line="${line}" aria-haspopup="dialog"${saving}>${ic('check', 13)}<span>${primaryLabel}</span></button><button type="button" class="lt-btn-pri lt-btn-split-pick" data-act="review-tree-menu" data-line="${line}" aria-haspopup="dialog" aria-label="Mark reviewed with ${subCount} ${subWord}" title="With ${subCount} ${subWord}"${treeSaving}>${ic('down', 12)}</button></span>`
      : show
        ? `<button type="button" class="lt-btn-pri lt-rall-go" data-act="all-reviewed" data-line="${line}"${saving}>${ic('check', 13)}<span>${primaryLabel}</span></button>`
        : treeBtn;
    return `<section class="lt-signoff lt-rall" aria-label="Mark all reviewed">
      <div class="lt-signoff-l">
        <span class="lt-signoff-dot" aria-hidden="true">${ic('check', 12)}</span>
        <div class="lt-signoff-t"><b>Ready for your sign-off</b><span>${esc(subCopy)}</span></div>
      </div>
      <div class="lt-signoff-r">
        ${actionBtn}
      </div>
    </section>`;
  }

  if (!reviewed.length) return '';
  const nextRev = !tree && (p?.lines || []).find(x => x && x.id !== l.id && !x.archived && !x.closed && !x.orchestratedBy && typeof toReview === 'function' && toReview(x));
  const doneTitle = reviewed.length > 1 ? `Reviewed · All ${reviewed.length} results signed off` : 'Reviewed · Signed off';
  return `<section class="lt-signoff lt-rall is-done" aria-label="Review status">
    <div class="lt-signoff-l">
      <span class="lt-signoff-dot" aria-hidden="true">${ic('check', 12)}</span>
      <div class="lt-signoff-t"><b>${esc(doneTitle)}</b><span>Cleared from To review in the sidebar.</span></div>
    </div>
    <div class="lt-signoff-r">
      <button type="button" class="lt-btn-sec" data-act="lt-unreview-line" data-line="${line}" data-steps="${esc(reviewed.map(s => s.id).join(','))}"${saving}>Undo</button>
      ${tree ? treeBtn : nextRev ? `<button type="button" class="lt-btn-pri" data-act="open-line" data-line="${esc(nextRev.id)}">Next to review →</button>` : ''}
    </div>
  </section>`;
}
