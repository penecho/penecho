// The top of a Line: its title, status, what it belongs to, and why it stopped.
// What a stop says, wherever there is room for words.
function stopWords(s) {
  if (isOrchReview(s)) {
    if (s.reviewing) return 'Orchestrator review · Reviewing…';
    if (s.reviewStopped) return `Orchestrator review · ${s.state === 'off' ? 'Stopped by you' : stopWhyWords(s) || 'Stopped'}`;
    const words = reviewScoreWords(s.review?.score, s.review?.verdict);
    return words ? `Orchestrator review · ${words}` : 'Orchestrator review';
  }
  if (s.kind === 'note') return firstLine(s.text) || 'Note';
  if (s.kind === 'canvas') return firstLine(s.text) || s.pictures?.[0]?.title || 'Drawing';
  // A meeting from MeetCue says its title line: what it was, when, how long (meetcue.js).
  if (s.kind === 'meeting') return typeof meetingWords === 'function' ? meetingWords(s) : 'Meeting';
  if (s.kind === 'ask') { const chl = typeof challengeAskPlainText === 'function' ? challengeAskPlainText(null, s) : ''; if (chl) return chl; const files = s.files || []; return firstLine(askOnly(s.text)) || (files.length && !files.some(f => f.image) ? files[0].name : files.length || s.pictures?.length || /\[Attached:/.test(s.text) ? 'See the picture' : s.refers?.[0]?.words || s.refers?.[0]?.label || ''); }
  if (isEnd(s)) return s.state === 'todo' ? 'Not finished' : stepLabel(s);
  if (s.state === 'active') return s.now || 'Working';
  if (s.state === 'todo') return 'Not started';
  if (s.state === 'off') return s.stopWhy && s.off !== 'discarded' ? stopWhyWords(s) : offText(s);
  if (s.state === 'error' && s.stopWhy === 'limit') return stopWhyWords(s);
  if (s.state === 'error' || s.state === 'wait') return firstLine(s.why || s.out) || stepLabel(s);
  return firstLine(s.out) || 'Done';
}
// A finished Work says in words whether you have reviewed it, so the two never look alike.
// One you moved past with a later Ask says nothing: it no longer waits for you (PE-1779).
const reviewTag = s => canReview(s) && (s.reviewed || !s.passed) ? `<span class="lps-rev ${s.reviewed ? 'is-on' : ''}">${s.reviewed ? `${ic('check', 10)}Reviewed` : 'Not reviewed'}</span>` : '';
function workStopBadge(s, l = null) {
  if (s.state === 'active') return '<span class="lps-badge is-run">Working</span>';
  if (s.state === 'wait') return l && typeof orchOwned === 'function' && orchOwned(l) ? '<span class="lps-badge is-run">Waiting on parent</span>' : '<span class="lps-badge is-warn">Needs you</span>';
  if (s.state === 'error') return '<span class="lps-badge is-bad">Stopped</span>';
  if (s.state === 'off') return `<span class="lps-badge is-off">${esc(s.off === 'discarded' ? 'Discarded' : 'Stopped')}</span>`;
  if (s.state === 'todo') return '<span class="lps-badge is-off">Queued</span>';
  if (canReview(s)) return s.reviewed
    ? `<span class="lps-badge is-done">${ic('check', 10)}Reviewed</span>`
    : (s.passed || (l && typeof orchOwned === 'function' && orchOwned(l))) ? '' : '<span class="lps-badge is-review">Unreviewed</span>';
  return '';
}
function orchReviewStopBadge(s) {
  if (s.reviewing) return '<span class="lps-badge is-run">Reviewing…</span>';
  if (s.reviewStopped) return `<span class="lps-badge ${s.state === 'off' ? 'is-off' : 'is-bad'}">${esc(s.state === 'off' ? 'Stopped' : s.stopWhy === 'limit' ? 'Limit' : 'Stopped')}</span>`;
  if (s.review?.ignored) return '<span class="lps-badge is-off">Ignored</span>';
  const headline = typeof reviewHeadlineOf === 'function' ? reviewHeadlineOf(s.review) : { text:'', cls:'', verdict:'', score:null };
  if (headline.verdict === 'unverified') return '<span class="lps-badge is-off">Unverified</span>';
  if (headline.score != null) return `<span class="lps-score ${esc(headline.cls)}">${esc(`${headline.score}/5`)}</span>`;
  return headline.text ? `<span class="lps-badge is-off">${esc(headline.text)}</span>` : '';
}
function stopRow(p, l, s, curI, first = s.index === 0, last = s.index === l.stations.length - 1, stopIdx = null) {
  const kind = isOrchReview(s) ? 'orch-review' : isYours(s) ? s.kind : isEnd(s) ? 'end' : 'work', words = stopWords(s), pics = s.kind === 'ask' ? (s.files || []).filter(f => f.image && fileEntry(p, f.path)) : s.kind === 'canvas' ? (s.pictures || []).filter(pic => fileEntry(p, pic.path)) : [];
  const rvInfo = kind === 'orch-review' && !s.reviewing && !s.reviewStopped ? s.review : null;
  const rvUnverified = Boolean(rvInfo && typeof reviewVerdictOf === 'function' && reviewVerdictOf(rvInfo) === 'unverified');
  const rvIgnored = Boolean(rvInfo?.ignored);
  // A Work's node is the agent who did it, so the rail says who at a glance and still says how it went through the ring.
  const hasFace = kind === 'work' && Boolean(s.agent && s.agent !== 'you');
  const workMeta = kind === 'work' ? (() => {
    const who = hasFace ? `${av(s.agent, 14)}<span class="lps-agent">${esc(agentInfo(s.agent).name)}</span>` : '';
    const detail = s.took || (s.state === 'active' && s.now ? s.now : '');
    return who || detail ? `<span class="lps-meta">${who}${detail ? `<span class="lps-took">${esc(detail)}</span>` : ''}</span>` : '';
  })() : '';
  const text = kind === 'note' ? `<span class="lps-row"><span class="lps-note">${texInline(plainOut(words))}</span></span>`
    : kind === 'canvas' ? `<span class="lps-row"><span class="lps-note">${esc(words || 'Drawing')}</span>${pics.length ? `<span class="lps-pic-n" aria-hidden="true">${ic('canvas', 11)}</span>` : ''}</span>`
    : kind === 'meeting' ? `<span class="lps-row"><span class="lps-note">${esc(words)}</span></span>`
    : kind === 'ask' ? `<span class="lps-row"><span class="lps-yours">${texInline(plainOut(words)) || 'Ask'}</span>${pics.length ? `<span class="lps-pic-n" title="${pics.length} image${pics.length === 1 ? '' : 's'}">${ic('image', 11)}${pics.length > 1 ? `<span>${pics.length}</span>` : ''}</span>` : ''}</span>${s.finishedAsk ? `<span class="lps-sub"><span class="lps-badge is-done">${ic('check', 10)}Reviewed</span></span>` : s.unsent ? '<span class="lps-sub"><span class="lps-badge is-warn">Not sent</span></span>' : ''}`
    : kind === 'work' ? `<span class="lps-row"><span class="lps-title">${esc(stepLabel(s))}</span>${workStopBadge(s, l)}</span>${workMeta}`
    : kind === 'orch-review' ? `<span class="lps-row"><span class="lps-title">Review</span>${orchReviewStopBadge(s)}</span><span class="lps-meta">${s.agent ? av(s.agent, 14) : ic('orchestrate', 13)}<span class="lps-agent">${esc(reviewStopMeta(s))}</span>${s.took ? `<span class="lps-took">${esc(s.took)}</span>` : ''}</span>`
    : `<span class="lps-end">${esc(words)}</span>`;
  return `<button type="button" class="lps k-${kind} st-${s.state} ${hasFace ? 'has-face' : ''} ${s.isTodo ? 'is-todo' : ''} ${s.toReview ? 'to-review' : ''} ${isReviewed(s) ? 'is-reviewed' : ''} ${s.unsent ? 'is-unsent' : ''} ${rvUnverified ? 'is-unverified' : ''} ${rvIgnored ? 'is-ignored' : ''} ${(stopIdx ?? s.index) > curI ? 'after' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''} ${S.lineSel?.id === s.id ? 'sel' : ''}" data-act="line-stop" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-label="${esc(stepLabel(s))}${hasFace ? esc(` by ${agentInfo(s.agent).name}`) : ''}, ${esc(stateWord(s))}${isReviewed(s) ? ', reviewed' : ''}: ${esc(plainOut(words))}"><span class="lps-node">${hasFace ? `${av(s.agent, 20)}${s.state === 'active' ? '<i class="spin"></i>' : ''}` : kind === 'ask' ? '' : kind === 'orch-review' && !s.reviewing && !s.reviewStopped ? ic('orchestrate', 11) : nodeIcon(s, s.kind === 'merge' && s.state === 'wait')}</span><span class="lps-txt">${text}</span></button>`;
}
function listHTML(p, l) {
  const stations = threadStations(l), curI = stations.indexOf(currentStation(l)), shown = stations.filter(s => s.kind !== 'ask' || askVisible(s));
  let html = '', day = '';
  for (let i = 0; i < shown.length; i++) {
    const s = shown[i], first = i === 0, last = i === shown.length - 1, d = isYours(s) ? dayOf(s.when) : '';
    const idx = stations.indexOf(s);
    if (d && d !== day) { day = d; html += `<div class="lps-day ${first ? 'first' : ''} ${idx > curI ? 'after' : ''}">${esc(d)}</div>`; }
    html += stopRow(p, l, s, curI, first, last, idx);
  }
  return html;
}
// What a stop says in full, when you point at it on a folded line.
function showStopCard(p, l, s, el, extra = '') {
  let card = $('#stopCard');
  if (!card) { card = document.createElement('div'); card.id = 'stopCard'; document.body.append(card); }
  const when = isYours(s) ? s.when : s.took, pics = s.kind === 'ask' ? (s.files || []).filter(f => f.image && fileEntry(p, f.path)) : (s.pictures || []).filter(pic => fileEntry(p, pic.path));
  const orchBody = () => {
    if (s.reviewing) return 'Reviewing in the background…';
    if (s.reviewStopped) return s.state === 'off' ? 'Stopped by you' : (stopWhyWords(s) || s.why || 'Stopped');
    const h = typeof reviewHeadlineOf === 'function' ? reviewHeadlineOf(s.review) : { text:'' };
    const note = typeof reviewNoteOf === 'function' && s.review ? reviewNoteOf(s.review) : '';
    return [h.text, note].filter(Boolean).join(' — ') || 'Orchestrator review';
  };
  const words = isOrchReview(s) ? esc(orchBody()) : isYours(s) ? texInline(s.kind === 'note' ? s.text : stopWords(s)) : inlineSay(stopWords(s));
  const info = isOrchReview(s) ? ((!s.reviewing && !s.reviewStopped && s.review) || s.reviewPending || s.reviewStopped || {}) : null;
  const cardExtra = extra || (info ? [reviewModeLabel(info), reviewWhyText(info)].filter(Boolean).join(' · ') : '');
  card.innerHTML = `<header><strong>${esc(stepLabel(s))}</strong>${s.agent && s.agent !== 'you' ? `${av(s.agent, 16)}<span>${esc(agentInfo(s.agent).name)}</span>` : ''}${when ? `<span>${esc(when)}</span>` : ''}</header><div class="sc-w ${s.kind === 'ask' ? 'is-yours' : ''}">${words}</div>${pics.length ? `<div class="sc-p">${pics.slice(0, 3).map(x => `<img src="${esc(assetUrl(p, x.path))}" alt="">`).join('')}</div>` : ''}${cardExtra ? `<div class="sc-x">${esc(cardExtra)}</div>` : ''}`;
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const r = typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect(), h = card.offsetHeight, w = card.offsetWidth, folded = el.classList.contains('lps');
  card.style.left = `${clamp(folded ? r.right + 8 : r.left, 8, Math.max(8, vp.width - w - 8))}px`;
  card.style.top = `${folded ? clamp(r.top - 6, 8, Math.max(8, vp.height - h - 8)) : r.top - h - 8 > 4 ? r.top - h - 8 : r.bottom + 8}px`;
}
function hideStopCard() { $('#stopCard')?.remove(); }

// ---------- The head ----------
// What moves the work on sits beside the title. Archive is in the `…` menu, where a slip of the hand does not reach it.
function lineHeadActions(p, l, state, cur) {
  const line = esc(l.id);
  // The Line's Stop is a small red pill, only there while something runs.
  const stopPill = () => lineStopButton(l, 'btn sm lp-stop-pill');
  if (l.archiving) return '<button type="button" class="btn sm" disabled aria-busy="true">Archiving…</button>';
  if (l.archived) return `<button type="button" class="btn sm" data-act="reopen-line" data-line="${line}">Back to tasks</button>`;
  if (l.queued) return `${availableAgents().length ? `<button type="button" class="btn sm primary" data-act="line-do" data-verb="start" data-line="${line}">${ic('play', 15)}Start now</button>` : `<button type="button" class="btn sm primary" data-act="copy-prompt" data-line="${line}">${ic('copy', 15)}Copy prompt</button>`}${endStoppedButton(p, l)}`;
  if (l.landed || state === 'notes') return stopPill();
  if (state === 'ready') return `${stopPill()}${canMerge(p, l) ? `<button type="button" class="btn sm" data-act="merge-now" data-line="${line}" aria-label="Merge ${esc(l.branch)} into ${esc(mergeTarget(p, l).name)}">${ic('merge', 15)}Merge<span class="lp-merge-to"> into ${esc(mergeTarget(p, l).name)}…</span></button>` : ''}`;
  const stop = stopPill();
  if (state === 'error' && lineWorking(l)) return stop;
  if (state === 'error') return endStoppedButton(p, l);
  if (l.elsewhere) return '';
  // Waiting on you (or a non-working Line) can end here too: Mark reviewed is offered whenever no job is working.
  return `${stop}${endStoppedButton(p, l)}`;
}
// Saved split plans are historical content. Their lines use the ordinary line workflow.
function legacyParentHTML(p, l) {
  const parent = l.parent && lineById(p, l.parent);
  return parent ? `<button type="button" class="link legacy-parent" data-act="open-line" data-line="${esc(parent.id)}" title="${esc(parent.title)}">${ic('left', 13)}<span>From ${esc(parent.title)}</span></button>` : '';
}
function placeLegacyParts(p, l) {
  const thread = $('#lpThread'); if (!thread) return;
  let host = $('#lpLegacyParts', thread);
  if (!(l.partList || []).length) { host?.remove(); return; }
  if (!host) { host = document.createElement('section'); host.id = 'lpLegacyParts'; host.className = 'legacy-parts'; host.setAttribute('aria-label', 'Saved parts'); }
  const html = `<h3>Parts</h3><ol>${l.partList.map(part => {
    const child = part.slug && lineById(p, part.slug);
    const title = child ? `<button type="button" class="link" data-act="open-line" data-line="${esc(child.id)}">${esc(part.title)}</button>` : `<strong>${esc(part.title)}</strong>`;
    return `<li>${title}<p>${esc(part.words)}</p></li>`;
  }).join('')}</ol>`;
  if (host.dataset.h !== html) { host.dataset.h = html; host.innerHTML = html; }
  const ask = [...l.stations].reverse().find(s => s.kind === 'ask' && s.via === 'Plan and split');
  const work = ask && l.stations.slice(l.stations.indexOf(ask) + 1).find(isWork), after = work && thread.querySelector(`#${CSS.escape(`item-${work.id}`)}`);
  if (after) { if (after.nextElementSibling !== host) after.after(host); }
  else if (host.nextElementSibling !== $('#lpAsks', thread)) thread.insertBefore(host, $('#lpAsks', thread));
}
function subLineStatusInfo(x) {
  if (x.archived || x.closed) return { key:'archived', cls:'s-archived', label:'Archived', bucket:6 };
  if (workRunning(x)) return { key:'working', cls:'s-working', label:'Working', bucket:1 };
  if (lineNeedsYou(x)) return { key:'wait', cls:'s-wait', label:'Needs you', bucket:0 };
  // A sub-Line the Orchestrator runs: a question it answers is work under way, and a stop is its to retry or take over (PE-1779).
  if (orchAnswers(x)) return { key:'working', cls:'s-working', label:'Working', bucket:1 };
  if (orchOwned(x) && lineState(x) === 'error') return { key:'queued', cls:'s-error', label:'Stopped', bucket:4 };
  if (lineState(x) === 'working' || (typeof isReviewPending === 'function' ? isReviewPending(x) : typeof LINE_STATUS !== 'undefined' && Boolean(LINE_STATUS.isReviewPending?.(x)))) return { key:'working', cls:'s-working', label:'Working', bucket:1 };
  const st = lineState(x);
  if (st === 'error') return { key:'error', cls:'s-error', label:'Stopped', bucket:2 };
  if (isTodo(x)) return { key:'todo', cls:'s-todo', label:'Todo', bucket:3 };
  if (toReview(x)) return { key:'review', cls:'s-review', label:'To review', bucket:3 };
  if (x.queued || st === 'backlog') return { key:'queued', cls:'s-queued', label:'Queued', bucket:4 };
  const label = lineReviewed(x) ? STATE_TEXT.reviewed : st === 'notes' ? STATE_TEXT.notes : STATE_TEXT.ready;
  return { key:'done', cls:'s-landed', label, bucket:5 };
}
// A sub-Line as its parent shows it: what it finished is reviewed on the sub-Line itself, so the parent shows it done, not To review (PE-1779).
function subLineInParent(x) {
  const info = subLineStatusInfo(x);
  if (info.key !== 'review') return info;
  return { key:'done', cls:'s-landed', label:lineReviewed(x) ? STATE_TEXT.reviewed : STATE_TEXT.ready, bucket:5 };
}
// Always-visible parent Orchestrator strip inside #lpHead (outside .lp-meta so phones keep it too, PE-764/PE-765).
function parentBarHTML(p, l) {
  if (!l?.orchestratedBy && !l?.orchestratedBySlug) return '';
  const parents = typeof parentLinesOf === 'function' ? parentLinesOf(p, l) : [];
  if (parents.length === 1) {
    const parent = parents[0], info = subLineStatusInfo(parent);
    return `<div class="lp-parent-bar${parent.archived ? ' is-archived' : ''}" id="lpParentBar" role="navigation" aria-label="Parent Orchestrator Task">
      <span class="lp-parent-tag">${ic('orchestrate', 13)}Subtask of</span>
      <button type="button" class="lp-parent-link" data-act="open-line" data-line="${esc(parent.id)}" title="${esc(parent.title)}">
        <code class="lp-parent-code">${esc(parent.code || parent.id)}</code>
        <span class="lp-parent-title">${esc(parent.title)}</span>
        <span class="fl-state ${info.cls}">${esc(info.label)}</span>
        <span class="lp-parent-arrow" aria-hidden="true">↗</span>
      </button>
    </div>`;
  }
  if (parents.length > 1) {
    return `<div class="lp-parent-bar is-ambiguous" id="lpParentBar" role="navigation" aria-label="Parent Orchestrator Task">
      <span class="lp-parent-tag">${ic('orchestrate', 13)}Subtask of</span>
      <button type="button" class="lp-parent-link lp-parent-pick" data-act="parent-pick" data-line="${esc(l.id)}" aria-haspopup="menu">
        <code class="lp-parent-code">${esc(l.orchestratedBy)}</code>
        <span class="lp-parent-title">${parents.length} matching Tasks</span>
        ${ic('down', 13)}
      </button>
    </div>`;
  }
  return `<div class="lp-parent-bar is-missing" id="lpParentBar" role="navigation" aria-label="Parent Orchestrator Task">
    <span class="lp-parent-tag">${ic('orchestrate', 13)}Subtask of</span>
    <span class="lp-parent-missing" title="This parent Task was deleted, moved, or is not synced here.">
      <code class="lp-parent-code">${esc(l.orchestratedBy)}</code>
      <span class="lp-parent-note">Parent not in this project</span>
    </span>
  </div>`;
}
function lineHeadStatusHTML(l, state) {
  if (typeof stateChip !== 'function') return '';
  if (l.archived) return '<span class="lt-pill">Archived</span>';
  if (typeof lineNeedsYou === 'function' && lineNeedsYou(l)) return '<span class="lt-pill wait is-dot">Waiting for your answer</span>';
  if (typeof orchAnswers === 'function' && orchAnswers(l)) return '<span class="lt-pill blue is-dot">Waiting on parent</span>';
  if (typeof isReviewPending === 'function' && isReviewPending(l)) return '<span class="lt-pill blue is-dot">Reviewing</span>';
  if (state === 'working' || (typeof lineWorking === 'function' && lineWorking(l))) return '<span class="lt-pill blue is-dot">Working</span>';
  if (state === 'error') return '<span class="lt-pill err is-dot">Stopped</span>';
  if (typeof toReview === 'function' && toReview(l)) return '<span class="lt-pill wait is-dot">To review</span>';
  if (state === 'todo' || (typeof isTodo === 'function' && isTodo(l))) return '<span class="lt-pill">Todo</span>';
  if (state === 'backlog' || l.queued) return '<span class="lt-pill">Queued</span>';
  if (state === 'notes') return '<span class="lt-pill">Notes</span>';
  return '<span class="lt-pill ok">Done</span>';
}
function lineHeadMetaText(l) {
  const meta = typeof lineTaskMeta === 'function' ? lineTaskMeta(l) : null;
  if (!meta) return '';
  return meta.since ? `since ${meta.since}` : '';
}
const LINE_SHOW_IC = '<svg class="ic ic-tl" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8v8"/><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><path d="M12 6h8M12 12h8M12 18h5"/></svg>';
// A study Task says so in its head; a default Task shows nothing.
const lineStudyTagHTML = l => (l?.pageType === 'study' ? '<span class="lp-study-tag">Study</span>' : '');
// The Line's head is one line: its title, its branch, Stop while something runs, and More.
function lineHeadFlatHTML(p, l, state) {
  const line = esc(l.id);
  const acts = l.archiving ? '<button type="button" class="btn sm" disabled aria-busy="true">Archiving…</button>'
    : l.archived ? ''
    : l.queued ? (availableAgents().length ? `<button type="button" class="btn sm primary" data-act="line-do" data-verb="start" data-line="${line}">${ic('play', 15)}Start now</button>` : `<button type="button" class="btn sm primary" data-act="copy-prompt" data-line="${line}">${ic('copy', 15)}Copy prompt</button>`)
    : `${!l.landed && state === 'ready' && canMerge(p, l) ? `<button type="button" class="btn sm" data-act="merge-now" data-line="${line}" aria-label="Merge ${esc(l.branch)} into ${esc(mergeTarget(p, l).name)}">${ic('merge', 15)}Merge</button>` : ''}${lineStopButton(l, 'btn sm lp-stop-pill')}`;
  const branch = l.branch ? branchChip(p, l, { count:false }) : l.newBranchFrom ? `<span class="row-branch is-new" title="Starts when you paste this">${ic('branch', 13)}New branch from ${esc(l.newBranchFrom)}</span>` : '';
  return `<div class="lp-head-row">${projectsToggleHTML()}<button type="button" class="icon-btn lp-show" data-act="line-side" aria-label="Show timeline" title="Show timeline">${ic('panel', 18)}${LINE_SHOW_IC}</button>
    <h1 id="lpTitle"><button type="button" class="lp-title-t" data-act="line-title" data-no-i18n aria-haspopup="true" tabindex="-1" disabled>${esc(l.title)}</button></h1>
    <div class="lp-meta">${lineStudyTagHTML(l)}${legacyParentHTML(p, l)}${branch}${typeof schedulePillHTML === 'function' ? schedulePillHTML(p, l) : ''}${l.commit ? `<code class="commit">${esc(l.commit)}</code>` : ''}${typeof paLineChipHTML === 'function' ? paLineChipHTML(p, l) : ''}</div>
    <div class="lp-acts">${walkHTML(p, l)}${chatButtons(l)}${acts}${window.CodeMapImpact?.liveLink?.(p, l) || ''}<button type="button" class="lp-asks-btn" id="lpAsksBtn" data-act="line-asks-menu" data-line="${line}" aria-haspopup="menu" aria-expanded="false" hidden>Asks</button>${typeof lineBrowserHeadHTML === 'function' ? lineBrowserHeadHTML(p, l) : ''}${resultShowHTML()}<button type="button" class="lp-line-menu lp-more" data-act="line-menu" data-line="${line}" aria-label="More for this Task" aria-haspopup="menu" aria-expanded="false"><span>More</span>${ic('down', 14)}</button></div>
  </div>${!(l.stations || []).some(s => isWork(s) || s.kind === 'ask') ? lineWorkflowBarHTML(p, l) : ''}${lineWorkflowTalkBarHTML(p, l)}${parentBarHTML(p, l)}`;
}
// A title too long for its room fades out, and a click shows it whole under the head.
function lnFitHead() {
  const page = $('#linePage'), scroll = $('#lpScroll'), headEl = $('#lpHead');
  const mainW = scroll?.clientWidth || headEl?.clientWidth || 0;
  if (page && mainW > 0) page.classList.toggle('is-map-narrow', mainW < 860);
  const h1 = $('#lpHead #lpTitle'), t = h1?.querySelector('.lp-title-t'); if (!t) return;
  const head = h1.closest('.lp-head-row');
  head.classList.remove('is-tight'); h1.classList.remove('is-clip');
  const over = () => t.scrollWidth > h1.clientWidth + 1;
  if (h1.clientWidth && over()) {
    head.classList.add('is-tight');
    if (over()) h1.classList.add('is-clip');
  }
  const clip = h1.classList.contains('is-clip');
  t.disabled = !clip; t.tabIndex = clip ? 0 : -1;
  if (!clip) closeLineTitle();
}
let lnHeadWatched = null;
function lnFitHeadWatch() {
  const head = $('#lpHead'), scroll = $('#lpScroll');
  lnFitHead();
  if (!head || lnHeadWatched === head || typeof ResizeObserver === 'undefined') return;
  lnHeadWatched = head;
  const ro = new ResizeObserver(() => lnFitHead());
  ro.observe(head);
  if (scroll) ro.observe(scroll);
  if (typeof document !== 'undefined') document.fonts?.ready?.then?.(() => lnFitHead()).catch?.(() => {});
}
function closeLineTitle() { $('#lpTitleFull')?.remove(); }
ACT['line-title'] = el => {
  if ($('#lpTitleFull')) { closeLineTitle(); return; }
  const l = lineById(project(), S.route?.line), head = $('#lpHead'); if (!l || !head) return;
  const full = document.createElement('div');
  full.id = 'lpTitleFull'; full.className = 'lp-title-full'; full.textContent = l.title;
  full.setAttribute('role', 'status');
  el.closest('h1').after(full);
};
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#lpTitleFull, .lp-title-t')) closeLineTitle(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLineTitle(); });
}
function lineHeadHTML(p, l) {
  if (typeof lineTasksMode === 'function' && lineTasksMode()) return lineHeadFlatHTML(p, l, lineState(l));
  const state = lineState(l), diff = l.diff && (l.diff.add || l.diff.del) ? `<span class="row-diff"><i>+${l.diff.add}</i> <u>−${l.diff.del}</u></span>` : '';
  const parentBar = parentBarHTML(p, l);
  const metaLine = lineHeadMetaText(l);
  const lead = `${lineHeadActions(p, l, state, currentStation(l))}${typeof lineBrowserHeadHTML === 'function' ? lineBrowserHeadHTML(p, l) : ''}`;
  return `<div class="lp-head-row${state === 'error' || l.archived ? ' has-key-status' : ''}"><div class="lp-head-top">${projectsToggleHTML()}<button type="button" class="icon-btn lp-show" data-act="line-side" aria-label="Show timeline" title="Show timeline">${ic('panel', 18)}${LINE_SHOW_IC}</button>
    <h1 id="lpTitle" title="${esc(l.title)}">${esc(l.title)}</h1>
    <div class="lp-acts">${walkHTML(p, l)}${chatButtons(l)}${lead}<button type="button" class="icon-btn lp-line-menu" data-act="line-menu" data-line="${esc(l.id)}" aria-label="More for this Task" aria-haspopup="menu" aria-expanded="false">${ic('more', 18)}</button></div></div><div class="lp-head-sub">${lineHeadStatusHTML(l, state)}
    ${metaLine ? `<span class="lp-head-count">${esc(metaLine)}</span>` : ''}
    ${typeof schedulePillHTML === 'function' ? schedulePillHTML(p, l) : ''}
    <div class="lp-meta">${lineStudyTagHTML(l)}${legacyParentHTML(p, l)}${l.branch ? branchChip(p, l, { count:false }) : l.newBranchFrom ? `<span class="row-branch is-new" title="Starts when you paste this">${ic('branch', 13)}New branch from ${esc(l.newBranchFrom)}</span>` : ''}${diff}${l.commit ? `<code class="commit">${esc(l.commit)}</code>` : ''}${typeof paLineChipHTML === 'function' ? paLineChipHTML(p, l) : ''}</div>
    </div>${lineWorkflowBarHTML(p, l)}${lineWorkflowTalkBarHTML(p, l)}</div>${parentBar}`;
}

// ---------- The next line in the same filter ----------
// A line opened from a filtered list (a count, the Filter box or a concept on the home, or Find) keeps that list, so you go on to the next one
// without going back: review one, then Next to review. The order is the one you saw. A line that leaves the filter, such as the one you just
// reviewed, is skipped; one that joins it comes last. Opening a line from anywhere else ends it.
const WALK_WORDS = { working:'Next working', stopped:'Next stopped', you:'Next needing you', todo:'Next todo', review:'Next to review', done:'Next finished', unread:'Next unread', send:'Next to send' };
function walkFrom(p) {
  if (S.route.view === 'home' && Pano.rowsEl?.isConnected) {
    if (!mapFilter(p) && !(Pano.words[p.id] || '').trim()) return null;
    return { p:p.id, from:'home', ids:[...new Set([...$$('.hl-row', Pano.rowsEl).map(r => r.dataset.row), ...shownLines(p).map(l => l.id)])] };
  }
  if (S.route.view === 'find' && FIND.data?.project === p.id) return { p:p.id, from:'find', f:FIND.status === 'all' ? '' : FIND.status, ids:[...new Set($$('#findBody .fl').map(el => el.dataset.line))] };
  return null;
}
// The lines in the filter now: the home's own rules, or Find's status over the lines it found.
function walkLive(p, w) {
  if (w.from === 'home') return new Set(shownLines(p).map(l => l.id));
  return new Set(w.ids.filter(id => { const l = lineById(p, id); return l && !l.archived && LINE_STATUS.matches(l, w.f); }));
}
function walkOnGo(route) {
  const by = S.walkGo; S.walkGo = false;
  if (route.view !== 'line' || by) return;
  const p = project(); if (!p) { S.walk = null; return; }
  if (S.route.view === 'home' || S.route.view === 'find') { S.walk = walkFrom(p); return; }
  // Back from a file, or a line of the same list from the sidebar, keeps it.
  const w = S.walk; if (w && (w.p !== p.id || !(w.ids.includes(route.line) || walkLive(p, w).has(route.line)))) S.walk = null;
}
function walkSteps(p, l) {
  const w = S.walk; if (!w || w.p !== p.id) return null;
  const live = walkLive(p, w), seen = new Set(w.ids), order = [...w.ids, ...[...live].filter(id => !seen.has(id))], at = order.indexOf(l.id);
  if (at < 0) return null;
  const others = order.filter(id => id !== l.id && live.has(id) && lineById(p, id)); if (!others.length) return null;
  const left = new Set(others), next = order.slice(at + 1).find(id => left.has(id)) || others[0], prev = order.slice(0, at).reverse().find(id => left.has(id)) || others[others.length - 1];
  return { next, prev, left:others.length, done:!live.has(l.id), words:WALK_WORDS[w.from === 'home' ? mapFilter(p) : w.f] || 'Next task' };
}
// Once the line you are on has left the filter, Next is the thing to press.
function walkHTML(p, l) {
  const w = walkSteps(p, l); if (!w) return '';
  const name = id => esc(lineById(p, id)?.title || '');
  return `<span class="lp-walk" role="group" aria-label="Tasks in this filter">${w.left > 1 ? `<button type="button" class="icon-btn" data-act="walk" data-line="${esc(w.prev)}" aria-label="Previous: ${name(w.prev)}" title="Previous: ${name(w.prev)} (Alt+↑)">${ic('left', 16)}</button>` : ''}<button type="button" class="btn sm ${w.done ? 'primary' : ''}" data-act="walk" data-line="${esc(w.next)}" aria-label="${w.words}, ${w.left} left: ${name(w.next)}" title="${name(w.next)} (Alt+↓)"><span class="lp-walk-w">${w.words}</span><em>${w.left}</em>${ic('right', 14)}</button></span>`;
}
// A line to review opens at the first Work you have not reviewed.
ACT['walk'] = el => {
  const l = lineById(project(), el.dataset.line); if (!l) return;
  S.walkGo = true;
  go({ view:'line', line:l.id, ...(toReview(l) ? { step:nextToReview(l).id } : {}) });
};
addEventListener('keydown', e => {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || S.route.view !== 'line') return;
  if (e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
  const b = $$('#lpHead .lp-walk [data-act="walk"]'), to = e.key === 'ArrowDown' ? b[b.length - 1] : b.length > 1 ? b[0] : null;
  if (to) { e.preventDefault(); ACT['walk'](to); }
});

// ---------- The one file, down the middle ----------
const LONG_WORDS = 900, LONG_LINES = 14;
// What you can do with a node waits in a small toolbar at its top right, shown on hover, so the page shows only what was said.
const nodeTool = (act, icon, label, s, line = '') => `<button type="button" class="lp-tool" data-act="${act}" data-step="${esc(s.id)}"${line ? ` data-line="${esc(line)}"` : ''} aria-label="${esc(label)}" title="${esc(label)}">${ic(icon, 15)}</button>`;
const nodeTools = (l, s, buttons, on = false) => { const all = buttons.filter(Boolean).join(''); return all ? `<div class="lp-tools ${on ? 'is-on' : ''}" role="toolbar" aria-label="${esc(KIND[s.kind]?.label || 'Node')}">${all}</div>` : ''; };
// penecho.ai keeps no trash to bring an Ask or a Work back from, so there only what was always removable goes; its server refuses the rest.
const deletableHere = (l, s) => !HOSTED || (!l.archived && !l.closed && (['note', 'canvas', 'meeting'].includes(s.kind) || s.state === 'off'));
const deleteTool = (l, s) => deletableHere(l, s) ? nodeTool('yours-drop', 'trash', 'Delete', s, l.id) : '';
function toolCopy(s, { words, paths, refers = [] }) {
  return words || paths.length || refers.length ? [nodeTool('copy-step', 'copy', 'Copy', s)] : [];
}
const canToggleStepTask = (l, s) => Boolean(l && !l.archived && !l.closed && !HOSTED && s && ['ask', 'note', 'canvas'].includes(s.kind) && !s.pendingFiles);
const taskStepKey = (p, l, s) => `${p?.id || ''}:${l?.id || ''}:${s?.id || ''}`;
function applyPendingTasks(p, l, s, text) {
  const pending = S.taskPending?.get(taskStepKey(p, l, s));
  if (!pending?.size || typeof toggleTaskInMd !== 'function') return text;
  let out = String(text ?? '');
  for (const [index, entry] of pending) out = toggleTaskInMd(out, index, entry.checked, entry.expected);
  return out;
}
function toggleStepTask(box) {
  const card = box.closest('[data-step]'), stepId = card?.dataset.step, index = Number(box.dataset.taskIndex);
  const expected = box.dataset.taskText || '';
  const p = project(), l = p && lineById(p, S.route.line), s = l && stepId && stationById(l, stepId);
  if (!canToggleStepTask(l, s) || !Number.isInteger(index) || index < 0) return;
  const checked = Boolean(box.checked);
  box.closest('li.task')?.classList.toggle('done', checked);
  const sKey = taskStepKey(p, l, s), lKey = `${p.id}:${l.id}`;
  const pendingMap = (S.taskPending ||= new Map()), stepPending = pendingMap.get(sKey) || new Map();
  const seq = (S.taskSeq = (S.taskSeq || 0) + 1);
  stepPending.set(index, { checked, expected, seq });
  pendingMap.set(sKey, stepPending);
  if (card) card.dataset.h = itemHTML(p, l, s);
  const counts = (S.taskCounts ||= new Map()), queues = (S.taskQueues ||= new Map());
  counts.set(lKey, (counts.get(lKey) || 0) + 1);
  const prev = queues.get(lKey) || Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    let failed = null;
    try {
      await api(topicApi(p, l, 'toggle-task'), { method:'POST', body:{ step:stepId, index, checked, ...(expected ? { expected } : {}) } });
      const known = S.docs[docKey(p.id, l.topicPath)];
      if (known) known.mtime = 0;
    } catch (error) {
      failed = error;
      if (stepPending.get(index)?.seq === seq) {
        stepPending.delete(index);
        if (!stepPending.size) pendingMap.delete(sKey);
      }
      toast(error.message);
    } finally {
      const left = Math.max(0, (counts.get(lKey) || 1) - 1);
      if (left) counts.set(lKey, left); else counts.delete(lKey);
      if (!left) {
        await loadState(p.id, { force:true }).catch(() => {});
        if (!counts.get(lKey)) {
          for (const [k, m] of [...pendingMap.entries()]) {
            if (!k.startsWith(`${lKey}:`)) continue;
            for (const [idx, entry] of [...m.entries()]) if (entry.seq <= seq) m.delete(idx);
            if (!m.size) pendingMap.delete(k);
          }
        }
        if (S.cur === p.id && S.route.view === 'line' && S.route.line === l.id) refreshLine();
      } else if (failed && S.cur === p.id && S.route.view === 'line' && S.route.line === l.id) {
        refreshLine();
      }
    }
  });
  queues.set(lKey, run);
  run.finally(() => { if (queues.get(lKey) === run) queues.delete(lKey); });
}
// A whole Orchestrator Line. A regular Line with a Work sent to the Orchestrator (orchWorks) has an orchestratorRef for its sub-lines, and stays regular.
function isOrchLine(l) { return Boolean(l?.orchestratorRef && !l.orchWorks); }
// Where leaving an Orchestrator Line goes (deleting its last Ask): its page, or Home on a computer, where that page is hidden (hosted.js ORCH_PAGE).
const orchLineLanding = l => (isOrchLine(l) && !HOSTED && !(typeof orchPageHidden === 'function' && orchPageHidden()) ? 'orchestrator' : 'home');
// "Orchestrator settings…" in the review menus: the settings beside the Orchestrator page's box on penecho.ai, Settings → Autopilot on a computer.
function openOrchestratorSettings() {
  if (typeof orchPageHidden === 'function' && orchPageHidden() && typeof openSettings === 'function') { openSettings('autopilot'); return; }
  if (typeof ORCHSET === 'object') ORCHSET.openAfterLoad = true;
  go({ view:'orchestrator' });
}
// A New Line opened to change a schedule keeps its id in a quote the agent can act on. The page turns that quote into a link to the schedule, so the words are not read twice.
const SCHEDULE_ASK = /^>\s*Schedule to change:\s*[“"]([^”"]+)[”"](?:\s*·\s*(.+?))?\s*·\s*id\s+(sch_[A-Za-z0-9_-]+)\s*$/;
function scheduleAsksIn(text) {
  const refs = [], lines = String(text || '').split('\n').map(line => {
    const m = line.match(SCHEDULE_ASK);
    if (!m) return line;
    refs.push({ label:m[1], words:String(m[2] || '').replace(/\s*·\s*$/, ''), id:m[3] });
    return '';
  });
  return { text:lines.join('\n'), refs };
}
const scheduleAskHTML = (refs = []) => refs.map(r => `<button type="button" class="lp-quote lp-sch-quote" data-act="sch-open" data-sch="${esc(r.id)}" title="Open this schedule">${ic('schedule', 14)}<strong>${esc(r.label)}</strong>${r.words ? `<span>${esc(r.words)}</span>` : ''}</button>`).join('');
function askQuotesHTML(l, s) {
  return (s.refers || []).map(r => r.step && stationById(l, r.step) ? `<button type="button" class="lp-quote" data-act="line-stop" data-line="${esc(l.id)}" data-step="${esc(r.step)}" title="Go to ${esc(r.label)}">${quoteInner(r.label, r.words)}</button>` : `<div class="lp-quote">${quoteInner(r.label, r.words)}</div>`).join('');
}
function askTagsHTML(p, l, s) {
  return (typeof makeTagHTML === 'function' ? makeTagHTML(s) : '')
    + (typeof challengerTagHTML === 'function' ? challengerTagHTML(s) : '')
    + (typeof skillTagHTML === 'function' ? skillTagHTML(s) : '')
    + (typeof workflowTagHTML === 'function' ? workflowTagHTML(s, p, l) : '');
}
