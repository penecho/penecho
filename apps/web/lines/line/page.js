// The Line page put together: rows, sub-Lines, scrolling, opening and refreshing.
function applyLineTelemetry(p, l, lineSnap) {
  if (!p || !lineSnap) return false;
  const line = typeof l === 'string' ? lineById(p, l) : (l || (lineSnap.slug ? lineById(p, lineSnap.slug) : null));
  if (!line) return false;
  const a = activityOf(p, line);
  const incoming = Array.isArray(lineSnap.rows) ? lineSnap.rows : [];
  const hadSeq = a.seq || 0, hadTotal = a.total || 0, hadRunning = Boolean(a.running), hadLoaded = Boolean(a.loaded);
  const wasInitial = hadSeq === 0 && !hadLoaded;
  const nextSeq = Number.isFinite(Number(lineSnap.seq)) ? Number(lineSnap.seq) : hadSeq;
  const snapTotal = Number.isFinite(Number(lineSnap.total)) ? Number(lineSnap.total) : null;
  const rolledBack = (hadSeq > 0 && nextSeq < hadSeq) || (snapTotal !== null && hadTotal > 0 && snapTotal < hadTotal);
  if (rolledBack) {
    a.rows.clear();
    a.truncated = false;
    a.fullLoaded = false;
    a.windowExpanded = false;
    activityAutoFullTried.delete(`${p.id}:${line.slug}`);
  }
  for (const row of incoming) if (row && row.i != null) a.rows.set(row.i, row);
  if (rolledBack && nextSeq > 0 && incoming.length === 0) {
    a.seq = 0;
    a.total = 0;
  } else {
    a.seq = rolledBack ? nextSeq : Math.max(hadSeq, nextSeq);
    a.total = rolledBack ? (snapTotal !== null ? snapTotal : a.rows.size) : Math.max(a.total || 0, snapTotal || 0, a.rows.size);
    if ((wasInitial || rolledBack) && !a.fullLoaded && typeof lineSnap.truncated === 'boolean') a.truncated = lineSnap.truncated;
    else if (lineSnap.truncated === true && !a.fullLoaded) a.truncated = true;
  }
  if (typeof lineSnap.running === 'boolean') a.running = lineSnap.running;
  if (lineSnap.started != null) a.started = lineSnap.started;
  if (lineSnap.heardAt != null) a.heardAt = lineSnap.heardAt || 0;
  if (lineSnap.heardAts && typeof lineSnap.heardAts === 'object') a.heardAts = lineSnap.heardAts;
  if (typeof lineSnap.now === 'string') a.now = lineSnap.now;
  if (lineSnap.nows && typeof lineSnap.nows === 'object') a.nows = lineSnap.nows;
  if (lineSnap.reviews && typeof lineSnap.reviews === 'object') a.reviews = lineSnap.reviews;
  a.loaded = true;
  const changed = rolledBack || incoming.length > 0 || a.seq !== hadSeq || Boolean(a.running) !== hadRunning || !hadLoaded;
  if (S.cur === p.id && S.route?.view === 'line' && (S.route.line === line.id || S.route.line === line.slug)) {
    if (S.lineSel) paintRows(p, line, S.lineSel);
    if (changed && typeof lineTasksMode === 'function' && lineTasksMode()) {
      const said = lnProgressSig(p, line), moved = said !== (a.said || '');
      a.said = said;
      if (moved || line.workflow?.state === 'running') paintLineLifecycle(p, line);
    }
    if (a.running && (a.now || (a.nows && Object.keys(a.nows).length))) {
      $$('.lp-work.w-active').forEach(work => {
        const now = $('.lp-sum', work), nows = a.nows || {}, said = nows[work.dataset.step] || (Object.keys(nows).length ? '' : a.now);
        if (now && said) now.innerHTML = inlineSay(said);
      });
    }
  }
  return changed;
}

// ---------- The page ----------
// What the box invites you to say depends on what the work is waiting for.
function boxWords(l) {
  if (typeof orchAnswers === 'function' && orchAnswers(l)) return 'Subtask questions are handled by the parent Task.';
  const cur = currentStation(l);
  const unans = l.asking?.kind === 'tool' && !l.asking.answerable ? l.asking : l.stations?.find(s => s.asking?.kind === 'tool' && !s.asking.answerable)?.asking;
  if (unans) return `To answer ${agentInfo(unans.agent).name}, use the button above.`;
  const asks = l.stations?.filter(s => isWork(s) && (s.questions?.some(q => q.options?.length) || (s.asking?.kind === 'tool' && s.asking.answerable && s.asking.questions?.some(q => q.options?.length && !q.isSecret) && !s.asking.approval))) || [];
  if (asks.length && !l.archived && !l.closed) return 'Type your own answer, or choose one above.';
  return cur.kind === 'grill' && lineState(l) === 'wait' ? 'Your answer' : cur.state === 'wait' && cur.wait ? 'What should change?' : 'Add to this Task. Type / for quick starts.';
}
const reviewCount = l => { const works = l.stations.filter(canReview); return { done:works.filter(s => !needsReview(s)).length, total:works.length }; };
const reviewRing = ({ done, total }) => `${total ? done / total * 100 : 0} 100`;
const reviewWords = ({ done, total }) => `${done} of ${total} Runs reviewed`;
function reviewProgress(l) {
  const n = reviewCount(l);
  return `<span class="lp-prog ${n.total && n.done === n.total ? 'is-done' : ''}" id="lpProg" role="status" aria-label="${reviewWords(n)}" title="${reviewWords(n)}" ${n.total ? '' : 'hidden'}><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle class="ring-bg" cx="8" cy="8" r="6.4"/><circle class="ring-fg" cx="8" cy="8" r="6.4" pathLength="100" stroke-dasharray="${reviewRing(n)}"/></svg><span class="lp-prog-n"><b>${n.done}</b><span class="lp-prog-of">/${n.total}</span></span></span>`;
}
// Painted in place, so the ring moves.
function paintProgress(l) {
  const el = $('#lpProg'); if (!el) return;
  const n = reviewCount(l);
  el.hidden = !n.total; el.title = reviewWords(n); el.setAttribute('aria-label', reviewWords(n)); el.classList.toggle('is-done', n.total > 0 && n.done === n.total);
  $('b', el).textContent = n.done; $('.lp-prog-of', el).textContent = `/${n.total}`; $('.ring-fg', el).setAttribute('stroke-dasharray', reviewRing(n));
}
// The counts over the thread are its filters, as on the home: press one to see only those Works, each with the Ask it answered, and press it again to see the whole line.
const LINE_FILTERS = {
  working: s => isWork(s) && (s.state === 'active' || Boolean(s.reviewing)),
  stopped: s => isWork(s) && s.state === 'error',
  you: s => isWork(s) && (s.state === 'wait' || s.asked || Boolean(s.questions?.length) || Boolean(s.waitingReply)),
  review: s => needsReview(s) && !s.reviewing,
  done: s => isWork(s) && s.state === 'done' && !s.reviewing && !needsReview(s),
};
// One filter, for the line on screen, in memory only. What it has shown stays while it is on, so a Work you mark does not vanish under your pointer, and anything new on the line shows too.
// Only the full-thread view has the buttons for it, so task view ignores one left over from there.
const lineFilter = l => (S.lineFilter?.line === l.id && LINE_FILTERS[S.lineFilter.f] && !(typeof lineTasksMode === 'function' && lineTasksMode()) ? S.lineFilter : null);
function lineShown(l) {
  const lf = lineFilter(l); if (!lf) return null;
  const show = new Set(), test = LINE_FILTERS[lf.f];
  let asks = [];
  for (const s of l.stations) {
    const fresh = !lf.known.has(s.id);
    if (s.kind === 'ask') { asks.push(s.id); if (fresh) show.add(s.id); continue; }
    if (isOrchReview(s)) continue;
    if (!isWork(s)) { if (fresh && s.state !== 'todo') show.add(s.id); continue; }
    if (test(s) || lf.kept.has(s.id) || fresh) { lf.kept.add(s.id); show.add(s.id); asks.forEach(id => show.add(id)); }
    asks = [];
  }
  for (const s of threadStations(l)) {
    if (!isOrchReview(s)) continue;
    const workId = s.workId || '';
    const reviewStoppedUnexpected = Boolean(s.reviewStopped && s.reviewStopped.stopWhy !== 'stopped');
    if ((workId && show.has(workId)) || (lf.f === 'working' && s.reviewing) || (lf.f === 'stopped' && reviewStoppedUnexpected)) {
      show.add(s.id);
      if (workId && ((lf.f === 'working' && s.reviewing) || (lf.f === 'stopped' && reviewStoppedUnexpected))) show.add(workId);
    }
  }
  return show;
}
function subLineWhen(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60000) return 'just now';
  if (diff >= 0 && diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff >= 0 && diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  if (typeof shortWhen === 'function') return shortWhen(ms);
  const d = new Date(ms);
  return +d ? d.toLocaleDateString(undefined, { month:'short', day:'numeric' }) : '';
}
function sortedSubLines(p, l) {
  const subs = typeof subLinesOf === 'function' ? subLinesOf(p, l) : [];
  return [...subs].sort((a, b) => {
    const ba = subLineInParent(a).bucket, bb = subLineInParent(b).bucket;
    if (ba !== bb) return ba - bb;
    const ta = a.lastActivityAt || a.statusAt || 0, tb = b.lastActivityAt || b.statusAt || 0;
    if (tb !== ta) return tb - ta;
    return String(a.id).localeCompare(String(b.id));
  });
}
function subLinesSummaryText(subs) {
  const active = subs.filter(x => !x.archived);
  if (!active.length) return subs.length ? `${subs.length} archived` : '';
  const counts = { wait:0, working:0, stopped:0, review:0, queued:0 };
  for (const x of active) {
    const k = subLineInParent(x).key;
    if (k === 'wait') counts.wait++;
    else if (k === 'working') counts.working++;
    else if (k === 'error') counts.stopped++;
    else if (k === 'todo') counts.review++;
    else if (k === 'queued') counts.queued++;
  }
  const parts = [];
  if (counts.wait) parts.push(plural(counts.wait, 'needs you', 'need you'));
  if (counts.working) parts.push(`${counts.working} working`);
  if (counts.stopped) parts.push(`${counts.stopped} stopped`);
  if (counts.review) parts.push(`${counts.review} todo`);
  if (!parts.length && counts.queued) parts.push(`${counts.queued} queued`);
  if (!parts.length) return active.every(lineReviewed) ? 'all reviewed' : 'all done';
  return parts.join(' · ');
}
function subLineRowHTML(p, parent, x) {
  const info = subLineInParent(x);
  const unread = !x.archived && typeof lineUnread === 'function' && lineUnread(p, x);
  const icon = info.key === 'working' ? '<span class="lp-sub-ic is-working" aria-hidden="true"><i class="spin"></i></span>'
    : info.key === 'wait' ? '<span class="lp-sub-ic is-wait" aria-hidden="true"><b class="dot-b">!</b></span>'
    : info.key === 'error' ? `<span class="lp-sub-ic is-error" aria-hidden="true">${ic('x', 13)}</span>`
    : info.key === 'review' ? '<span class="lp-sub-ic is-review" aria-hidden="true"><i class="lp-sub-diamond"></i></span>'
    : info.key === 'todo' ? `<span class="lp-sub-ic is-todo" aria-hidden="true">${ic('box', 12)}</span>`
    : info.key === 'queued' ? '<span class="lp-sub-ic is-queued" aria-hidden="true"></span>'
    : info.key === 'archived' ? `<span class="lp-sub-ic is-archived" aria-hidden="true">${ic('archive', 12)}</span>`
    : `<span class="lp-sub-ic is-done" aria-hidden="true">${ic('check', 12)}</span>`;
  let rev = '';
  if (!x.archived) {
    const rc = reviewCount(x);
    const reviewingWork = (x.stations || []).find(s => isWork(s) && s.reviewing);
    const activeWork = (x.stations || []).find(s => isWork(s) && s.state === 'active');
    if (reviewingWork && rc.done < rc.total) rev = `<span class="lp-sub-rev is-run">Reviewing ${esc(displayRunLabel(reviewingWork, 'Run 1'))}</span>`;
    else if (rc.total > 0 && rc.done === rc.total) rev = `<span class="lp-sub-rev is-done">${rc.done}/${rc.total} reviewed</span>`;
    else if (activeWork) rev = `<span class="lp-sub-rev is-run">${esc(displayRunLabel(activeWork, 'Run 1'))} running</span>`;
  }
  const when = subLineWhen(x.lastActivityAt || x.statusAt);
  return `<button type="button" class="lp-sub-row${unread ? ' is-unread' : ''}${x.archived ? ' is-archived' : ''}" data-act="open-line" data-line="${esc(x.id)}" data-from-parent="${esc(parent.id)}">
    <span class="lp-sub-main">${icon}${x.code ? `<code class="lp-sub-code">${esc(x.code)}</code>` : ''}<span class="lp-sub-title">${esc(x.title)}</span>${unread ? '<span class="lp-sub-unread" title="Unread" aria-label="Unread"></span>' : ''}</span>
    <span class="lp-sub-meta">${rev}<span class="fl-state ${info.cls}">${esc(info.label)}</span>${when ? `<time class="lp-sub-when">${esc(when)}</time>` : ''}<span class="lp-sub-go" aria-hidden="true">${ic('right', 14)}</span></span>
  </button>`;
}
function orchRoutePartsList(routeParts) {
  return String(routeParts || '').split(/\s*;\s*/).map(s => s.trim()).filter(Boolean).map(raw => {
    const idx = raw.indexOf('→');
    return idx >= 0 ? { task:raw.slice(0, idx).trim(), owner:raw.slice(idx + 1).trim() } : { task:raw, owner:'' };
  });
}
function lineRouteBandHTML(l, subsCount) {
  // A job its coordinator kept to itself has nothing to show here (owner: "Worked alone" is not usable on the Line).
  if ((HOSTED && !HOSTED.onComputer) || !l?.orchestratorRef || !l.route || l.route === 'self') return '';
  const label = typeof orchRouteLabel === 'function' ? orchRouteLabel(l.route, subsCount > 0) : '';
  if (!label) return '';
  const parts = orchRoutePartsList(l.routeParts);
  const multiParts = parts.length >= 2;
  const partsOpen = multiParts && Boolean(S.routePartsOpen?.has(l.id));
  const isActive = (l.route === 'delegate' || l.route === 'split') && subsCount > 0;
  const titleAttr = !multiParts && l.routeParts ? ` title="${esc(l.routeParts)}"` : '';
  return `<div class="lp-route-band${isActive ? ' is-active' : ''}"${titleAttr}>
    <div class="lp-route-row">
      <span class="lp-route-ic" aria-hidden="true">${ic('orchestrate', 14)}</span>
      <p class="lp-route-text"><strong class="lp-route-label">${esc(label)}</strong>${l.routeWhy ? `<span class="lp-route-sep" aria-hidden="true"> · </span><span class="lp-route-why">${esc(l.routeWhy)}</span>` : ''}${multiParts ? ` <button type="button" class="lp-route-parts-btn" data-act="route-parts-toggle" data-line="${esc(l.id)}" aria-expanded="${partsOpen}">${parts.length} parts ${ic(partsOpen ? 'up' : 'down', 12)}</button>` : ''}</p>
    </div>
    ${partsOpen ? `<ul class="lp-route-parts">${parts.map(pt => `<li><span class="lp-rp-task">${esc(pt.task)}</span>${pt.owner ? `<span class="lp-rp-arrow" aria-hidden="true">→</span><span class="lp-rp-owner">${esc(pt.owner)}</span>` : ''}</li>`).join('')}</ul>` : ''}
  </div>`;
}
function subLinesHTML(p, l) {
  if (!p || !l?.orchestratorRef) return '';
  const subs = sortedSubLines(p, l);
  const routeHtml = lineRouteBandHTML(l, subs.length);
  if (!subs.length) return routeHtml;
  const active = subs.filter(x => !x.archived), archived = subs.filter(x => x.archived);
  const folded = subLinesFolded(l);
  const expanded = Boolean(S.subLinesExpanded?.has(l.id));
  const showArchived = Boolean(S.subLinesArchivedOpen?.has(l.id));
  const primary = active.length ? active : archived;
  const shown = !expanded && primary.length > 5 ? primary.slice(0, 5) : primary;
  const routeLabel = routeHtml && typeof orchRouteLabel === 'function' ? orchRouteLabel(l.route, true) : '';
  const summary = [folded && routeLabel ? routeLabel : '', subLinesSummaryText(subs)].filter(Boolean).join(' · ');
  const plan = typeof reviewTreePlan === 'function' ? reviewTreePlan(p, l) : null;
  const saving = Boolean(S.treeReviewSaving?.has(`${p.id}:${l.id}`));
  return `<header class="lp-sublines-head">
      <button type="button" class="lp-sublines-toggle" data-act="sublines-fold" data-line="${esc(l.id)}" aria-expanded="${!folded}">
        ${ic(folded ? 'right' : 'down', 14)}
        <span class="lp-sublines-label">Subtasks</span>
        <span class="lp-sublines-count">${subs.length}</span>
        ${summary ? `<span class="lp-sublines-sum">${esc(summary)}</span>` : ''}
      </button>
      ${plan?.canOpen ? `<button type="button" class="btn sm lp-sub-review-btn" data-act="review-tree-menu" data-line="${esc(l.id)}" aria-haspopup="dialog"${saving ? ' disabled aria-busy="true"' : ''}>${ic('check', 14)}<span>Mark reviewed</span>${ic('down', 12)}</button>` : ''}
    </header>
    ${folded ? '' : `<div class="lp-sublines-body">
      ${routeHtml}
      <div class="lp-sub-list">${shown.map(x => subLineRowHTML(p, l, x)).join('')}</div>
      ${primary.length > 5 ? `<button type="button" class="lp-sublines-foot" data-act="sublines-more" data-line="${esc(l.id)}">${expanded ? 'Show fewer' : `Show all ${primary.length} Subtasks`}</button>` : ''}
      ${active.length && archived.length ? `<div class="lp-sub-arch-wrap">
        <button type="button" class="lp-sublines-arch-toggle" data-act="sublines-archived" data-line="${esc(l.id)}" aria-expanded="${showArchived}">${ic(showArchived ? 'down' : 'right', 13)}<span>${archived.length} archived Subtask${archived.length === 1 ? '' : 's'}</span></button>
        ${showArchived ? `<div class="lp-sub-list is-archived-list">${archived.map(x => subLineRowHTML(p, l, x)).join('')}</div>` : ''}
      </div>` : ''}
    </div>`}`;
}
function subLinesFolded(l) {
  return S.subLinesFolded?.get(l.id)
    ?? (latestWork(l)?.state === 'done' && !LINE_STATUS.lineWorking(l) && !['running', 'waiting'].includes(l.workflow?.state));
}
function filtersHTML(l) {
  if (typeof lineTasksMode === 'function' && lineTasksMode()) return '';
  const f = lineFilter(l)?.f || '';
  // The one you pressed stays shown at 0, so it can be pressed again.
  const one = (key, cls, words) => { const n = l.stations.filter(LINE_FILTERS[key]).length; return n || f === key ? `<button type="button" class="sum-f ${cls}" data-act="line-filter" data-f="${key}" aria-pressed="${f === key}">${words(n)}</button>` : ''; };
  return one('stopped', 'sum-stop', n => `${ic('x', 14)}${n} stopped`) + one('you', 'sum-you', n => `<b class="dot-b" aria-hidden="true">!</b>${plural(n, 'needs you', 'need you')}`) + one('review', 'sum-review', n => `${ic('eye', 14)}${n} to review`) + one('done', 'sum-done', n => `${ic('check', 14)}${n} finished`);
}
// Scroll to content below the sticky Line controls.
const filterBarHeight = () => $('#lpStuck')?.offsetHeight || $('#lpFilters')?.offsetHeight || 0;
const filteredOut = el => Boolean(el?.closest('.lf-out'));
// The counts, and which items show. Run after anything redraws the thread or the line down the side.
function applyLineFilter(l) {
  const bar = $('#lpFilters');
  if (bar) { const next = filtersHTML(l); if (bar.dataset.h !== next) { bar.dataset.h = next; bar.innerHTML = next; } bar.hidden = !next; }
  const show = lineShown(l), out = id => Boolean(show) && !show.has(id);
  $$('#lpThread [id^="item-"]').forEach(el => { const hide = out(el.id.slice(5)), k = el.previousElementSibling; el.classList.toggle('lf-out', hide); if (k?.classList.contains('lp-kl')) k.classList.toggle('lf-out', hide); });
  // A day with nothing left in it loses its date too.
  let day = null, any = false;
  for (const el of $('#lpList')?.children || []) {
    if (el.classList.contains('lps-day')) { day?.classList.toggle('lf-out', !any); day = el; any = false; continue; }
    const hide = out(el.dataset.step); el.classList.toggle('lf-out', hide); any ||= !hide;
  }
  day?.classList.toggle('lf-out', !any);
}
// What you were reading stays where it was: the first item in view that is still shown. If none is, the line starts from the top.
ACT['line-filter'] = el => {
  const l = lineById(project(), S.route.line), box = $('#lpScroll'); if (!l || !box) return;
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  const b = rectOf(box), edge = b.top + filterBarHeight();
  const inView = $$('#lpThread [id^="item-"]').filter(n => { const r = rectOf(n); return !filteredOut(n) && r.bottom > edge && r.top < b.bottom; }).map(n => ({ n, top:rectOf(n).top }));
  const f = lineFilter(l)?.f === el.dataset.f ? '' : el.dataset.f;
  S.lineFilter = f ? { line:l.id, f, known:new Set(l.stations.map(s => s.id)), kept:new Set() } : null;
  applyLineFilter(l);
  const anchor = inView.find(x => !filteredOut(x.n));
  if (anchor) box.scrollTop += rectOf(anchor.n).top - anchor.top; else box.scrollTop = 0;
  // The panel's arrows step through what is shown.
  const head = $('#lppHead'), s = S.lineSel; if (head && s) { const next = panelHead(l, s); head.dataset.h = next; head.innerHTML = next; }
  spyLine();
};
// An archived Line says so where the box would be, with the way back.
const lineArchivedHTML = l => (HOSTED?.read ? '<span>Archived</span>' : `<span>Archived</span><button type="button" class="lt-link" data-act="reopen-line" data-line="${esc(l.id)}">Back to tasks</button>`);
function lineDockHTML(p, l) {
  if (l.archived && typeof lineTasksMode === 'function' && lineTasksMode()) return `<div class="lp-dock is-archived">${lineArchivedHTML(l)}</div>`;
  return l.archived || l.closed || typeof composerHTML !== 'function' ? '' : `<div class="lp-dock">${composerHTML('conv-' + p.id + '-' + l.slug, { placeholder:boxWords(l), preview:true, on:'step', topic:l.id })}</div>`;
}
function lineHTML(p, r) {
  const l = lineById(p, r.line);
  if (!l) return `<div class="page"><p class="empty-line">This Task no longer exists.</p></div>`;
  if (typeof fvBackTo === 'function') fvBackTo(`${p.id}:line`);
  const s = selectedStep(l, r);
  S.lineSel = s;
  const tasksMode = typeof lineTasksMode === 'function' && lineTasksMode();
  // On the drawn line the Sub-Lines stand beside the request that started them.
  const subsHtml = !tasksMode && typeof subLinesHTML === 'function' ? subLinesHTML(p, l) : '';
  const subsRouteOnly = Boolean(subsHtml && !(typeof subLinesOf === 'function' && subLinesOf(p, l).length));
  const briefDocked = !s && typeof lineBriefDocked === 'function' && lineBriefDocked(l);
  const studyMode = l.pageType === 'study' && typeof lineStudyMode === 'function' ? lineStudyMode(l, null) : '';
  return `<div class="lp ${S.lineFolded ? 'folded' : ''} ${s ? 'has-panel' : ''} ${tasksMode ? 'is-tasks-view' : ''} ${briefDocked ? 'has-brief' : ''}${studyMode === 'dock' ? ' has-study' : ''}" id="linePage" style="--c:${STATE_COLOR[(typeof isReviewPending === 'function' ? isReviewPending(l) : typeof LINE_STATUS !== 'undefined' && LINE_STATUS.isReviewPending?.(l)) ? 'working' : lineState(l)] || 'var(--ink2)'}">
    <aside class="lp-side" id="lpSide" aria-label="Timeline">
      <div class="lp-side-top">${projectsToggleHTML()}<div class="lp-side-acts">${reviewProgress(l)}<button type="button" class="icon-btn lp-fold" data-act="line-fold" aria-label="${S.lineFolded ? 'Expand timeline' : 'Fold timeline'}" title="${S.lineFolded ? 'Expand timeline' : 'Fold timeline'}" aria-pressed="${Boolean(S.lineFolded)}">${ic('foldIn', 18).replace('class="ic"', 'class="ic ic-fold-in"')}${ic('foldOut', 18).replace('class="ic"', 'class="ic ic-fold-out"')}</button><button type="button" class="icon-btn lp-side-close" data-act="line-side" aria-label="Close timeline" title="Close timeline">${ic('x', 18)}</button></div></div>
      <div class="lp-list" id="lpList">${listHTML(p, l)}</div>
      <div class="lp-topic-side" id="lpTopicSide"></div>
    </aside>
    <button type="button" class="lp-side-scrim" data-act="line-side" tabindex="-1" aria-label="Close timeline"></button>
    <header class="lp-head" id="lpHead">${lineHeadHTML(p, l)}</header>
    <main class="lp-main" id="lpScroll">
      <div class="lt-pin" id="lpPin" aria-hidden="true"></div>
      <div class="lp-stuck" id="lpStuck">
        <div class="pano-sum lp-filters" id="lpFilters" role="group" aria-label="Filter the Runs" hidden></div>
      </div>
      <div class="lp-cloud" id="lpCloud">${typeof lineConflictHTML === 'function' ? lineConflictHTML(p, l) : ''}</div>
      <section class="lp-life" id="lpLifecycle" aria-label="How helpers stepped in" hidden></section>
      <section class="lp-asks-host" id="lpAsks" aria-label="Questions for you"></section>
      <section class="lp-sublines${subsRouteOnly ? ' is-route-only' : ''}" id="lpSubLines" aria-label="${subsRouteOnly ? 'Orchestrator route' : 'Subtasks'}" ${subsHtml ? '' : 'hidden'}>${subsHtml}</section>
      <section class="lt-feed" id="lpTasks" aria-label="Requests in this Task"></section>
      <div class="lp-sheet" id="lpThread">${threadHTML(p, l)}</div>
      ${typeof paLineHTML !== 'function' ? '' : (() => { const pa = paLineHTML(p, l); return `<section class="lp-sheet pa-line" id="lpPersonal" aria-label="Answered for you"${pa ? '' : ' hidden'}>${pa}</section>`; })()}
      <div class="lp-topic" id="lpTopic"></div>
      ${lineDockHTML(p, l)}
    </main>
    <nav class="lt-map" id="lpMap" aria-label="Jump to Ask" hidden></nav>
    <aside class="lp-brief" id="lpBrief" aria-label="Brief"></aside>
    ${l.pageType === 'study' && typeof lineStudyAsideHTML === 'function' ? lineStudyAsideHTML(studyMode) : ''}
    <div class="lp-panel-backdrop" id="lpPanelBackdrop" hidden></div>
    <aside class="lp-panel" id="lpPanel" ${s ? '' : 'hidden'} aria-label="This Run"></aside>
    <section class="lp-browser" id="lpBrowser" hidden aria-label="Embedded browser"></section>
  </div>`;
}
// A line before it exists: beside a Canvas it keeps the embedded panel; otherwise it reuses the centered New line (Quick Start) page.
function newLineHTML(p) {
  if (EMBED) {
    return `<div class="lp is-new" id="linePage">
      <aside class="lp-side" aria-label="Timeline">
        <div class="lp-side-top">${projectsToggleHTML()}</div>
        <div class="lp-list"><div class="lps is-empty first last" aria-hidden="true"><span class="lps-node"></span><span class="lps-txt"></span></div></div>
      </aside>
      <header class="lp-head">${projectsToggleHTML()}<h1>This Canvas</h1></header>
      <main class="lp-main">
        <div class="embed-start"><strong>Nothing about this Canvas yet</strong><span>Write a note, or ask AI about what you drew.</span></div>
        <div class="lp-dock">${composerHTML('home-' + p.id, { placeholder:'Write a note, or ask AI about this Canvas.', preview:true })}</div>
      </main>
    </div>`;
  }
  const freshEntry = typeof document === 'undefined' || !document.querySelector('#view .qs-page');
  if (!HOSTED && typeof quickStartHTML === 'function') {
    if (typeof QS === 'object' && QS) {
      if (QS.projectId !== p.id) { QS.branchTarget = null; QS.triedProject = ''; }
      QS.projectId = p.id;
      QS.explicitNone = false;
      if (typeof qsReadOrchSaved === 'function') QS.orchOn = qsReadOrchSaved();
      if (freshEntry && typeof qsConsumeFirstVisitAddOpen === 'function') QS.addOpen = qsConsumeFirstVisitAddOpen();
    }
    return quickStartHTML();
  }
  const open = typeof QS === 'object' && QS
    ? (freshEntry && typeof qsConsumeFirstVisitAddOpen === 'function' ? (QS.addOpen = qsConsumeFirstVisitAddOpen()) : Boolean(QS.addOpen))
    : false;
  const pathText = p.code || p.docsPath || '';
  const shownPath = pathText ? (typeof shortPath === 'function' ? shortPath(pathText) : pathText) : p.name;
  return `<div class="page qs-page" id="qsRoot">
    <div class="qs-stage">
      <header class="qs-hero">
        <h1 class="qs-title">What should we work on?</h1>
      </header>
      <div class="qs-dock">
        ${composerHTML('home-' + p.id, { placeholder:'Start a new Task. Type / for quick starts.', preview:true, on:'newline' })}
        <div class="qs-panel-shell" id="qsAddShell" data-open="${open}" aria-hidden="${!open}"${open ? '' : ' inert'}>
          <div class="qs-panel-inner">
            <section class="qs-add" id="qsAdd" aria-label="Add to this request"></section>
          </div>
        </div>
        <div class="qs-how-shell" id="qsHowShell" data-open="${!open}" aria-hidden="${open}"${open ? ' inert' : ''}>
          <div class="qs-how-inner">
            <div class="qs-under-bar" role="toolbar" aria-label="Task destination">
              <div class="qs-under-left">
                <span class="qs-meta-btn qs-meta-static" title="${esc(shownPath)}">${glyph(p, 17)}<span class="qs-proj-name">${esc(p.name)}</span></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}
// Tasks and the full thread both hold item-<id> cards, and the hidden view keeps its copy: find the one in the view shown.
function lineItem(id) {
  const tasks = $('#lpTasks'), thread = $('#lpThread'), find = host => host ? [...host.querySelectorAll('[id^="item-"]')].find(n => n.id === `item-${id}`) : null;
  if (tasks && !tasks.hidden) return $(`#${CSS.escape(`lt-task-${id}`)}`, tasks) || find(tasks) || find(thread);
  return thread ? find(thread) : document.getElementById(`item-${id}`);
}
function itemTop(id) {
  const el = lineItem(id), box = $('#lpScroll'); if (!el || !box) return null;
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  // An item's "Ask · time" label sits just above it; keep it clear of the filter bar too.
  const label = el.previousElementSibling?.classList.contains('lp-kl') ? el.previousElementSibling : el;
  return rectOf(label).top - rectOf(box).top + box.scrollTop - 14 - filterBarHeight();
}
function scrollToItem(id, { smooth = true, revealDraft = false, toBottom = false } = {}) {
  if (toBottom || revealDraft) {
    const box = $('#lpScroll'); if (!box) return;
    const target = lineItem(id);
    if (target && filteredOut(target)) { S.lineFilter = null; const l = lineById(project(), S.route.line); if (l) applyLineFilter(l); }
    showLineBottom(box);
    return;
  }
  // Going to something the filter hides shows the whole line again.
  if (filteredOut(lineItem(id))) { S.lineFilter = null; const l = lineById(project(), S.route.line); if (l) applyLineFilter(l); }
  const box = $('#lpScroll'), top = itemTop(id); if (top == null) return;
  stopLineBottom();
  box.scrollTo({ top:Math.max(0, top), behavior:smooth && !reducedMotion() ? 'smooth' : 'auto' });
}
function scrollToLatestTask({ smooth = false, opening = false } = {}) {
  const box = $('#lpScroll'), feed = $('#lpTasks');
  if (!box || !feed || feed.hidden) return;
  const rows = $$('.lt-groups > .lt-row', feed), last = rows.at(-1);
  if (!last) return;
  stopLineBottom();
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  const view = rectOf(box), dock = $('.lp-dock', box), bottom = view.bottom - (dock?.offsetHeight || 0) - 16;
  const latest = rectOf(last), need = $('.is-need', last) || $$('.is-need', feed).at(-1);
  const go = top => box.scrollTo({ top:Math.max(0, top), behavior:smooth && !reducedMotion() ? 'smooth' : 'auto' });
  const at = latest.top - view.top - 10;
  // Something is asked of you: bring it in, and keep the request it answers in sight when enough of it still fits.
  if (need) {
    const n = rectOf(need), want = Math.min(n.height, view.height - 140), down = n.top + want - bottom;
    if (down <= 0) return;
    const fits = bottom - (n.top - at) >= Math.min(n.height, 150);
    go(box.scrollTop + (last.contains(need) && at > 0 && fits && at < down ? at : Math.min(down, n.top - view.top - 16)));
    return;
  }
  // On entry, reveal enough of the latest request to read it while keeping its predecessors in view when they fit.
  if (opening && rows.length > 1) {
    const firstRecent = rows.slice(-RECENT_REQUEST_COUNT)[0];
    const readTo = latest.top + Math.min(latest.height, 150);
    if (readTo - rectOf(firstRecent).top <= bottom - view.top - 10) {
      if (readTo > bottom) go(box.scrollTop + readTo - bottom);
      return;
    }
  }
  // Otherwise, bring a distant latest request to the top.
  if (at > view.height * .4) go(box.scrollTop + at);
}
function scrollToLatest({ smooth = true } = {}) {
  if (typeof lineTasksMode === 'function' && lineTasksMode() && $('#lpTasks') && !$('#lpTasks').hidden) {
    scrollToLatestTask({ smooth });
    return;
  }
  const l = lineById(project(), S.route.line); if (!l) return;
  const shown = lineShown(l), ask = [...l.stations].reverse().find(s => s.kind === 'ask' && (!shown || shown.has(s.id)));
  if (ask) scrollToItem(ask.id, { smooth });
}
// A Line you enter with no kept place opens at its end: its latest words are what you came for. Its Work files and pictures
// arrive after the first draw, so the bottom is held while they come, without an animated scroll, and let go when you take over.
const LINE_BOTTOM_INPUTS = ['wheel', 'touchstart', 'pointerdown'];
let lineBottomHold = null;
function stopLineBottom() {
  const hold = lineBottomHold;
  if (!hold) return;
  lineBottomHold = null;
  if (hold.frame != null) cancelAnimationFrame(hold.frame);
  hold.observer?.disconnect();
  hold.box.removeEventListener('scroll', hold.onScroll);
  hold.box.removeEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) hold.box.removeEventListener(type, stopLineBottom, true);
  document.removeEventListener('keydown', stopLineBottom, true);
}
function showLineBottom(box = $('#lpScroll')) {
  if (!box) return;
  stopLineBottom();
  const hold = { box, top:box.scrollTop, height:0, viewport:0, frame:null, observer:null };
  lineBottomHold = hold;
  const sizeChanged = () => box.scrollHeight !== hold.height || box.clientHeight !== hold.viewport;
  const pin = () => {
    hold.height = box.scrollHeight;
    hold.viewport = box.clientHeight;
    box.scrollTop = Math.max(0, hold.height - hold.viewport);
    hold.top = box.scrollTop;
    if (typeof spyAskMap === 'function') spyAskMap();
  };
  const pinAfterLayout = () => { if (lineBottomHold === hold && sizeChanged()) pin(); };
  hold.schedule = () => {
    if (hold.frame != null) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      pinAfterLayout();
    });
  };
  hold.onScroll = () => {
    // Chromium can adjust scrollTop for an anchor before delivering the resize notification.
    if (sizeChanged()) pin();
    else if (Math.abs(box.scrollTop - hold.top) > 2) stopLineBottom();
  };
  hold.onLoad = e => { if (e.target.tagName === 'IMG') hold.schedule(); };
  pin();
  box.addEventListener('scroll', hold.onScroll, { passive:true });
  box.addEventListener('load', hold.onLoad, true);
  for (const type of LINE_BOTTOM_INPUTS) box.addEventListener(type, stopLineBottom, { capture:true, passive:true });
  document.addEventListener('keydown', stopLineBottom, true);
  if (typeof ResizeObserver === 'function') {
    hold.observer = new ResizeObserver(pinAfterLayout);
    for (const host of [box, $('#lpTasks', box), $('#lpThread', box)]) if (host) hold.observer.observe(host);
  }
  hold.schedule();
}
function flashItem(id) { const el = lineItem(id); if (!el) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
// As you read down the file, the line shows where you are.
let lineSpyObserver = null;
let lineSpyBox = null;
let lineSpyTopMargin = null;
let lineSpyObserved = new Set();
let lineSpyOrder = [];
let lineSpyVisible = new Map();
function disconnectSpyObserver() {
  if (lineSpyObserver) {
    try { lineSpyObserver.disconnect(); } catch {}
    lineSpyObserver = null;
  }
  lineSpyBox = null;
  lineSpyTopMargin = null;
  lineSpyObserved.clear();
  lineSpyOrder = [];
  lineSpyVisible.clear();
}
function applySpyVisible() {
  const box = $('#lpScroll'), list = $('#lpList');
  if (!box || !list || S.route.view !== 'line') return;
  let here = null;
  if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 && lineSpyOrder.length) {
    for (let i = lineSpyOrder.length - 1; i >= 0; i--) {
      if (!filteredOut(lineSpyOrder[i])) { here = lineSpyOrder[i]; break; }
    }
  }
  if (!here) {
    for (const el of lineSpyOrder) {
      if (lineSpyVisible.has(el.dataset.step) && !filteredOut(el)) { here = el; break; }
    }
  }
  if (here) markHere(here.dataset.step);
}
function syncSpyObserver() {
  if (typeof IntersectionObserver !== 'function') return false;
  const box = $('#lpScroll'), thread = $('#lpThread');
  if (!box || !thread) { disconnectSpyObserver(); return false; }
  const topMargin = 60 + Math.round(typeof filterBarHeight === 'function' ? filterBarHeight() : 0);
  if (!lineSpyObserver || lineSpyBox !== box || lineSpyTopMargin !== topMargin) {
    disconnectSpyObserver();
    lineSpyBox = box;
    lineSpyTopMargin = topMargin;
    lineSpyObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const step = entry.target?.dataset?.step;
        if (!step) continue;
        if (entry.isIntersecting && !filteredOut(entry.target)) lineSpyVisible.set(step, entry.target);
        else if (lineSpyVisible.get(step) === entry.target) lineSpyVisible.delete(step);
      }
      applySpyVisible();
    }, { root:box, rootMargin:`-${topMargin}px 0px -70% 0px`, threshold:0 });
  }
  const items = $$('[data-step]', thread).filter(el => !filteredOut(el));
  const nextSet = new Set(items);
  for (const old of lineSpyObserved) {
    if (!nextSet.has(old)) {
      try { lineSpyObserver.unobserve(old); } catch {}
      const step = old.dataset?.step;
      if (step && lineSpyVisible.get(step) === old) lineSpyVisible.delete(step);
    }
  }
  for (const el of items) {
    if (!lineSpyObserved.has(el)) {
      try { lineSpyObserver.observe(el); } catch {}
    }
  }
  lineSpyObserved = nextSet;
  lineSpyOrder = items;
  return true;
}
function spyLine() {
  const box = $('#lpScroll'), list = $('#lpList'); if (!box || !list || S.route.view !== 'line') return;
  if (syncSpyObserver()) {
    if (lineSpyVisible.size > 0 || (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 && lineSpyOrder.length)) {
      applySpyVisible();
    } else if (lineSpyOrder.length) {
      markHere(lineSpyOrder[0].dataset.step);
    }
    if (typeof spyAskMap === 'function' && !$('#lpMap')?.hidden) spyAskMap();
    return;
  }
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  const limit = rectOf(box).top + 60 + filterBarHeight(), items = $$('#lpThread [data-step]').filter(el => !filteredOut(el));
  let here = items[0];
  for (const el of items) if (rectOf(el).top <= limit) here = el;
  if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 && items.length) here = items[items.length - 1];
  markHere(here?.dataset.step);
  if (typeof spyAskMap === 'function') spyAskMap();
}
function markHere(id, { centre = false } = {}) {
  const list = $('#lpList'); if (!id || !list) return;
  $$('.lps', list).forEach(el => el.classList.toggle('here', el.dataset.step === id));
  const box = $('#lpScroll'), canvasTop = box?.dataset.canvasReturnTop;
  if (canvasTop !== undefined) {
    if (box.scrollTop === Number(canvasTop)) return;
    delete box.dataset.canvasReturnTop;
  }
  const row = $('.lps.here', list); if (!row) return;
  const rectOf = node => typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect();
  const r = rectOf(row), b = rectOf(list);
  if (centre) list.scrollTop += r.top - b.top - b.height / 2 + r.height / 2;
  else if (r.top < b.top + 24 || r.bottom > b.bottom - 24) list.scrollTo({ top:list.scrollTop + r.top - b.top - b.height / 2 + r.height / 2, behavior:reducedMotion() ? 'auto' : 'smooth' });
}
let panelOutsideCleanup = null;
// The Line's browser pane sits beside the Work detail, so using it (or its native view taking focus) keeps the detail open.
const PANEL_OUTSIDE_IGNORE = '#menu, #lightbox, #switcher, #sysModal, .sysm-layer, .pld-back, #toast, dialog, .lp-review-pop, #lpBrowser, #lpAsks';
const PANEL_STEP_TRIGGER = '[data-act="line-work"], [data-act="line-stop"]:not(.k-ask), [data-act="open-step"], [data-act="need-reply"], [data-act="panel-pop"], [data-act="panel-close"]';
function isFloatingJobPanel(page = $('#linePage'), panel = $('#lpPanel')) {
  if (!page || !panel || panel.hidden || !S.lineSel || S.panelPopped) return false;
  if (page.classList.contains('has-browser')) return true;
  try {
    const pos = typeof getComputedStyle === 'function' ? getComputedStyle(panel)?.position : '';
    return pos === 'absolute' || pos === 'fixed';
  } catch {
    return false;
  }
}
function detachPanelOutsideClose() {
  panelOutsideCleanup?.();
  panelOutsideCleanup = null;
}
function attachPanelOutsideClose() {
  detachPanelOutsideClose();
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  let blockNextClick = false;
  const onDown = e => {
    blockNextClick = false;
    if (S.route?.view !== 'line') return;
    const page = $('#linePage'), panel = $('#lpPanel');
    if (!isFloatingJobPanel(page, panel)) return;
    const t = e.target;
    if (!t || panel.contains(t) || $('#menu') || t.closest?.(PANEL_OUTSIDE_IGNORE)) {
      blockNextClick = true;
    }
  };
  const onClick = e => {
    const blocked = blockNextClick;
    blockNextClick = false;
    if (blocked || S.route?.view !== 'line') return;
    const page = $('#linePage'), panel = $('#lpPanel');
    if (!isFloatingJobPanel(page, panel)) return;
    const t = e.target;
    if (!t || panel.contains(t)) return;
    if ($('#menu') || t.closest?.(PANEL_OUTSIDE_IGNORE) || t.closest?.(PANEL_STEP_TRIGGER)) return;
    ACT['panel-close']();
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('click', onClick, true);
  panelOutsideCleanup = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('click', onClick, true);
  };
}
function foldLineSideAuto() {
  S.lineFolded = true;
  $('#linePage')?.classList.add('folded');
  const btn = $('.lp-fold');
  if (btn) {
    btn.setAttribute('aria-label', 'Expand timeline');
    btn.setAttribute('title', 'Expand timeline');
    btn.setAttribute('aria-pressed', 'true');
  }
  hideStopCard();
}
let lineElapsedTimer = 0;
function tickLineElapsed() {
  if (typeof document === 'undefined' || document.hidden || S.route?.view !== 'line') return;
  const page = $('#linePage');
  if (!page) return;
  for (const el of $$('[data-started]', page)) {
    const start = Number(el.dataset.started) || 0;
    if (!start) continue;
    const fmt = el.dataset.tmFmt;
    const next = fmt === 'run'
      ? formatRunElapsedFrom(start)
      : fmt === 'wf'
        ? wfFormatDuration(Math.max(0, Date.now() - start))
        : elapsed(start);
    if (next && el.textContent !== next) el.textContent = next;
  }
}
function startLineElapsedTimer() {
  stopLineElapsedTimer();
  if (typeof setInterval === 'function') lineElapsedTimer = setInterval(tickLineElapsed, 1000);
}
function stopLineElapsedTimer() {
  if (lineElapsedTimer && typeof clearInterval === 'function') clearInterval(lineElapsedTimer);
  lineElapsedTimer = 0;
}
function mountLine(p, r, { reload = false } = {}) {
  const l = lineById(p, r.line); if (!l) return;
  stopLineBottom();
  const box = $('#lpScroll');
  S.lineSig = null;
  if (typeof paLoadLine === 'function') paLoadLine(p, l);
  // Redrawn whole, the page keeps the Steps, Helper proof or Brief panel you had open.
  const life = !S.lineSel && typeof lifePanelOpen === 'function' && lifePanelOpen(l) ? { mode:LINE_LIFE.mode, arg:LINE_LIFE.arg } : null;
  panelInto(p, l, S.lineSel);
  const thread = $('#lpThread');
  const subsEl = $('#lpSubLines');
  if (subsEl) subsEl.dataset.h = subsEl.innerHTML;
  for (const s of threadStations(l)) {
    const card = document.getElementById(`item-${s.id}`);
    if (card && thread?.contains(card)) card.dataset.h = itemHTML(p, l, s);
  }
  const tasksHost = $('#lpTasks');
  const wireQuestionHost = host => {
    host?.addEventListener('keydown', e => {
      choiceKeydown(e);
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.classList?.contains('q-input')) {
        e.preventDefault();
        const btn = e.target.closest('.q-custom')?.querySelector('button[data-act]');
        btn?.click();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && (e.target.classList?.contains('lp-work') || e.target.classList?.contains('lp-meeting') || e.target.classList?.contains('lp-orch-review') || e.target.classList?.contains('lt-run'))) { e.preventDefault(); e.target.click(); }
    });
    host?.addEventListener('input', rememberQuestionDraft);
    host?.addEventListener('change', e => {
      const box = e.target.closest?.('input[type="checkbox"][data-task-index]');
      if (!box || box.disabled) return;
      toggleStepTask(box);
    });
  };
  wireQuestionHost(thread);
  wireQuestionHost($('#lpAsks'));
  wireQuestionHost(tasksHost);
  tasksHost?.addEventListener('click', e => {
    const bubble = e.target.closest?.('.ln-said.is-foldable[data-ask-key]');
    if (!bubble || e.target.closest('button, a, input, textarea, select, img, .t-pic, .pic-preview, .ask-files, .ask-img, .unsent-actions, .unsent-foot, .unsent-box, .ln-draft-head, .ln-ask-tags, .ln-ask-quotes, .lp-tools')) return;
    if (window.getSelection?.()?.toString().trim()) return;
    toggleLineAsk(bubble.dataset.askKey);
  });
  lnFitHeadWatch();
  syncSpyObserver();
  let ticking = false;
  box.addEventListener('scroll', () => {
    if (lineSpyObserver && lineSpyBox === box) {
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 && lineSpyOrder.length) applySpyVisible();
      if (typeof spyAskMap === 'function' && !$('#lpMap')?.hidden) {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => { ticking = false; spyAskMap(); });
      }
      return;
    }
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; spyLine(); });
  }, { passive:true });
  box.addEventListener('pointerdown', () => $('#linePage')?.classList.remove('side-open'));
  const list = $('#lpList');
  let stopHoverTimer = 0, stopHoverRow = null;
  const clearStopHover = () => { if (stopHoverTimer) { clearTimeout(stopHoverTimer); stopHoverTimer = 0; } stopHoverRow = null; hideStopCard(); };
  list.addEventListener('pointerover', e => {
    const row = e.target.closest?.('.lps:not(.is-empty)');
    if (!row) { clearStopHover(); return; }
    if (row === stopHoverRow) return;
    clearStopHover();
    stopHoverRow = row;
    const show = () => {
      if (stopHoverRow !== row || !row.isConnected) return;
      const pCur = project(), lCur = lineById(pCur, S.route.line), sCur = lineStation(lCur, row.dataset.step);
      if (sCur) showStopCard(pCur, lCur, sCur, row);
    };
    if (S.lineFolded) show();
    else stopHoverTimer = setTimeout(show, 260);
  });
  list.addEventListener('pointerleave', clearStopHover);
  list.addEventListener('pointerdown', clearStopHover);
  placeLegacyParts(p, l);
  applyLineFilter(l);
  if (typeof paintLineLifecycle === 'function') paintLineLifecycle(p, l);
  if (typeof loadLineLifecycle === 'function') loadLineLifecycle(p, l);
  if (typeof mountBriefResize === 'function') mountBriefResize();
  if (typeof syncStudyColumn === 'function') syncStudyColumn(p, l);
  const inTasks = Boolean($('#lpTasks') && typeof lineTasksMode === 'function' && lineTasksMode());
  paintLineQuestions(p, l);
  if (reload) showLineBottom(box);
  else if (r.step && !inTasks && lineItem(r.step)) { scrollToItem(r.step, { smooth:false }); if (lineStation(l, r.step)?.kind === 'ask') flashItem(r.step); }
  else if (r.step) {
    if (inTasks) scrollToLatestTask({ opening:true });
    else scrollToLatest({ smooth:false });
  }
  else if (!$('#lpAsks')?.childElementCount) showLineBottom(box);
  pollActivity();
  startLineElapsedTimer();
  spyLine();
  markHere($('.lps.here', list)?.dataset.step, { centre:true });
  if (typeof fvPendingTry === 'function') (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fvPendingTry) : fvPendingTry());
  attachPanelOutsideClose();
  if (typeof mountLineBrowser === 'function') mountLineBrowser();
  if (typeof flPreviewMount === 'function') flPreviewMount();
  if (life) openLifecyclePanel(life.mode, life.arg);
}
function unmountLine() {
  stopLineElapsedTimer();
  stopLineBottom();
  disconnectSpyObserver();
  if (typeof closeLifePanelState === 'function') closeLifePanelState();
  detachPanelOutsideClose();
  if (typeof unmountLineBrowser === 'function') unmountLineBrowser();
  S.lineSel = null; S.sideOpen = false; S.panelPopped = false; S.lineFolded = true;
  const back = $('#lpPanelBackdrop'); if (back) back.hidden = true;
  $('#lpPanel')?.classList.remove('is-popped');
  $('#linePage')?.classList.remove('panel-popped');
  closeReviewTreePopover();
  resultStageStop(); try { rcResizeObs?.disconnect(); } catch {}
  rcResizeObs = null; rcObservedHost = null; rcObservedW = 0;
}
// Only what really changed is redrawn, so your place on the page and anything you opened stay put.
// Keep focus on controls when the Line header refreshes.
function setLineHead(head, next) {
  if (head.dataset.h === next) return;
  const held = typeof paChipAct === 'function' ? paChipAct(head) : '';
  const act = head.contains?.(document.activeElement) ? document.activeElement.dataset?.act : '';
  head.dataset.h = next; head.innerHTML = next;
  if (typeof syncAskMapHeader === 'function') syncAskMapHeader();
  lnFitHead();
  if (act) head.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll:true });
  if (held) paChipRefocus(head, held);
}
function refreshLine() {
  const p = project(), r = S.route;
  if (r?.view === 'line' && r.line && typeof savedId === 'function') {
    const settled = savedId(r.line);
    if (settled !== r.line) r.line = settled;
  }
  const l = lineById(p, r.line), page = $('#linePage');
  if (!l) { if (page && typeof render === 'function') render(); return; }
  if (!page) { if (typeof render === 'function') render(); return; }
  page.style.setProperty('--c', STATE_COLOR[lineState(l)] || 'var(--ink2)');
  const dock = $('.lp-dock', page);
  const archivedDock = l.archived && typeof lineTasksMode === 'function' && lineTasksMode();
  if (archivedDock) { if (!dock?.classList.contains('is-archived')) { dock?.remove(); $('#lpScroll', page)?.insertAdjacentHTML('beforeend', lineDockHTML(p, l)); } }
  else if (l.archived || l.closed) dock?.remove();
  else if ((!dock || dock.classList.contains('is-archived')) && typeof composerHTML === 'function') {
    const scroll = $('#lpScroll', page);
    dock?.remove();
    scroll?.insertAdjacentHTML('beforeend', lineDockHTML(p, l));
    if (scroll && typeof wireComposers === 'function') wireComposers(scroll);
  }
  const head = $('#lpHead'); if (head) setLineHead(head, lineHeadHTML(p, l));
  const subsEl = $('#lpSubLines');
  if (subsEl) {
    const subsNext = typeof lineTasksMode === 'function' && lineTasksMode() ? '' : subLinesHTML(p, l);
    const routeOnly = Boolean(subsNext && !(typeof subLinesOf === 'function' && subLinesOf(p, l).length));
    if (subsEl.dataset.h !== subsNext) {
      const keepToggle = subsEl.contains(document.activeElement) && document.activeElement.dataset.act === 'sublines-fold';
      subsEl.dataset.h = subsNext;
      subsEl.innerHTML = subsNext;
      if (keepToggle) $('[data-act="sublines-fold"]', subsEl)?.focus({ preventScroll:true });
    }
    subsEl.classList.toggle('is-route-only', routeOnly);
    subsEl.setAttribute('aria-label', routeOnly ? 'Orchestrator route' : 'Subtasks');
    subsEl.hidden = !subsNext;
  }
  const was = S.lineSel, s = selectedStep(l, r);
  S.lineSel = s || null;
  paintProgress(l);
  const list = $('#lpList');
  if (list) { const next = listHTML(p, l); if (list.dataset.h !== next) { list.dataset.h = next; const top = list.scrollTop; list.innerHTML = next; list.scrollTop = top; spyLine(); } }
  const thread = $('#lpThread');
  if (thread) {
    const hadItems = Boolean(thread.querySelector('[id^="item-"]'));
    let addedItem = false;
    const stations = threadStations(l);
    // The Tasks feed shows copies of the same cards with the same ids, so look only inside the thread.
    const card = id => thread.querySelector(`#${CSS.escape(`item-${id}`)}`);
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i], next = itemHTML(p, l, st), el = card(st.id);
      if (el && el.dataset.h === next) continue;
      if (el && !next) { el.remove(); continue; }
      if (!next) continue;
      const holder = document.createElement('div'); holder.innerHTML = next; const fresh = holder.firstElementChild; fresh.dataset.h = next;
      if (el) {
        const active = document.activeElement;
        const focusKey = el.contains(active) ? active.dataset?.resultFocus : '';
        if ((el.classList.contains('lp-ask') || el.classList.contains('lp-note')) && el.tagName === fresh.tagName) {
          morphNode(el, fresh);
        } else {
          el.replaceWith(fresh);
        }
        const host = el.isConnected ? el : fresh;
        if (focusKey) $$('[data-result-focus]', host).find(control => control.dataset.resultFocus === focusKey)?.focus({ preventScroll:true });
      }
      else {
        const later = stations.slice(i + 1).map(x => card(x.id)).find(Boolean);
        thread.insertBefore(fresh, later || $('#lpAsks', thread));
        if (!reducedMotion()) fresh.classList.add('lp-new');
        if (!st.unsent) addedItem = true; // The composer reveals its own draft after the feed is painted.
      }
    }
    // An Ask you took back, here or in the Markdown, is gone from the page too.
    const still = new Set(stations.map(st => `item-${st.id}`));
    $$('[id^="item-"]', thread).forEach(el => { if (!still.has(el.id)) el.remove(); });
    // A card whose place changed moves there too, such as an Ask that leaves the end of the line, once sent, for above the Work it starts.
    const order = stations.map(st => card(st.id)).filter(Boolean), shown = $$('[id^="item-"]', thread);
    if (order.some((el, i) => shown[i] !== el)) for (const el of order) thread.insertBefore(el, $('#lpAsks', thread));
    // The small line above each card follows its card, whatever moved.
    $$('.lp-kl', thread).forEach(el => el.remove());
    for (const st of stations) { const el = card(st.id), k = el && st.state !== 'todo' ? kindLine(l, st) : ''; if (k) el.insertAdjacentHTML('beforebegin', k); }
    placeLegacyParts(p, l);
    applyLineFilter(l);
    syncSpyObserver();
    const inTasks = Boolean($('#lpTasks') && typeof lineTasksMode === 'function' && lineTasksMode());
    if (hadItems && addedItem) {
      const scroller = $('#lpScroll');
      if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 420) {
        if (!inTasks) scrollToLatest();
        else LINE_LIFE.pendingScrollLatest = true;
      }
    }
  }
  const hasTasksHost = Boolean($('#lpTasks'));
  page.classList.toggle('is-tasks-view', Boolean(hasTasksHost && typeof lineTasksMode === 'function' && lineTasksMode()));
  if (typeof syncBriefColumn === 'function') syncBriefColumn(l);
  if (typeof syncStudyColumn === 'function') syncStudyColumn(p, l);
  if (typeof syncScheduleOrigin === 'function') syncScheduleOrigin(p, l);
  if (typeof paintLineLifecycle === 'function') paintLineLifecycle(p, l);
  paintLineQuestions(p, l);
  if (typeof loadLineLifecycle === 'function') loadLineLifecycle(p, l);
  if (typeof paPaintLine === 'function') paPaintLine(p, l);
  const panel = $('#lpPanel');
  // The Steps, Helper proof or Brief panel stays until you close it or open a Work (paintLineLifecycle redraws it in place).
  if (panel && !s && typeof lifePanelOpen === 'function' && lifePanelOpen(l)) syncPanelPop();
  else if (panel) {
    if ((was?.id || '') !== (s?.id || '')) panelInto(p, l, s);
    // No Work open: the line's Topic, redrawn only when it changed (merge.js).
    else if (!s) { if (typeof topicPlaceHTML === 'function' && panel.dataset.h !== topicPlaceHTML(p, l)) panelInto(p, l, null); }
    else if (s) {
      if (typeof topicPlaceHTML === 'function') topicPlaceHTML(p, l);
      syncPanelHead(p, l, s);
      syncPanelPop();
      const scroller = $('#lppScroll'), prevTop = scroller ? scroller.scrollTop : 0;
      if (isOrchReview(s)) {
        const where = $('#lppWhere'); if (where) { const nextWhere = orchReviewPanelWhere(l, s); if (where.dataset.h !== nextWhere) { where.dataset.h = nextWhere; where.innerHTML = nextWhere; } }
        fillPanel(p, l, s);
      } else {
        // Only the latest Work shows what the line made: a Work that went back to Not started has made nothing.
        const made = $('#lppMade'); if (made) { const nextMade = latestWork(l) === s ? panelMade(p, l) : ''; if (made.dataset.h !== nextMade) { made.dataset.h = nextMade; made.innerHTML = nextMade; if (scroller && prevTop) scroller.scrollTop = prevTop; } }
        syncPanelFoot(p, l, s);
        fillPanel(p, l, s);
        // Show the result as if you reopened this Work, even if you were following its live steps.
        if (was.state === 'active' && ['done', 'error', 'off'].includes(s.state) && isWork(s) && scroller) {
          LINE_LIFE.wfHelperTab.delete(`${l.id}:${s.id}`);
          syncPanelHelpers(p, l, s);
          paintRows(p, l, s);
          scroller.scrollTop = 0;
        }
      }
    }
  }
  const dockForm = $('.lp-dock .composer');
  if (dockForm) {
    setHint($('.cmp-input', dockForm), boxWords(l));
    syncComposer(dockForm);
  }
  if (typeof flPreviewMount === 'function') flPreviewMount();
}
