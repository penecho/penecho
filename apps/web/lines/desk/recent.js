// Lines visited lately.
// ---------- Home overview ----------
function recentAgo(ms, now = Date.now()) {
  const diff = Math.max(0, now - ms), m = Math.floor(diff / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  const d = new Date(ms), today = new Date(now);
  const dayDiff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  return dayDiff <= 1 ? 'Yesterday' : `${dayDiff}d ago`;
}
function recentLineStatus(p, l) {
  if (l.archived || l.closed) return { cls:'archived', icon:ic('archive', 14), label:'Archived', tag:'t-archived' };
  const mark = typeof rowMark === 'function' ? rowMark(p, l) : 'notes';
  if (mark === 'run') return { cls:'working', icon:'<i class="spin" aria-hidden="true"></i>', label:'Working', tag:'t-working' };
  if (mark === 'you') return { cls:'you', icon:'<b class="hm-rc-bang" aria-hidden="true">!</b>', label:'Needs you', tag:'t-review' };
  if (mark === 'review') return { cls:'review', icon:ic('eye', 15), label:'To review', tag:'t-review' };
  if (mark === 'bad') return { cls:'stopped', icon:ic('x', 15), label:'Stopped', tag:'t-stopped' };
  if (mark === 'unsent') return { cls:'unsent', icon:'<i class="hm-rc-ring is-unsent" aria-hidden="true"></i>', label:'Not sent', tag:'t-unsent' };
  if (mark === 'todo') return { cls:'todo', icon:ic('box', 14), label:'Todo', tag:'t-todo' };
  if (mark === 'done') return { cls:'done', icon:ic('check', 15), label:'Finished', tag:'t-done' };
  const label = typeof lineState === 'function' && lineState(l) === 'backlog' ? 'Not started' : 'Notes';
  return { cls:'notes', icon:'<i class="hm-rc-ring" aria-hidden="true"></i>', label, tag:'t-notes' };
}
function fallbackRecentVisitedLines(p, limit = 20) {
  const lines = allLines(p).filter(l => l && !l.archived && !l.closed);
  if (!lines.length) return [];
  const visits = typeof projectLineVisits === 'function' ? (projectLineVisits(p) || {}) : {};
  const tier1 = [];
  const rest = [];
  for (const l of lines) {
    const visitedAt = Number(visits[l.id]) || 0;
    if (visitedAt > 0) tier1.push({ l, at:visitedAt, visited:true });
    else rest.push(l);
  }
  tier1.sort((a, b) => b.at - a.at);
  if (tier1.length >= limit) return tier1.slice(0, limit);
  const reads = typeof projectReads === 'function' ? (projectReads(p.id) || {}) : {};
  const unreadMark = typeof LINE_UNREAD_MARK !== 'undefined' ? LINE_UNREAD_MARK : '__unread__';
  const tier2 = rest
    .filter(l => !(typeof LINE_STATUS !== 'undefined' && LINE_STATUS.orchOwned?.(l)))
    .map(l => {
      const ask = l.stations?.findLast(s => s.kind === 'ask' && !s.unsent && !s.finishedAsk);
      const active = Number(l.lastActivityAt) || Number(l.updatedAt) || Number(l.statusAt) || 0;
      const at = (ask && (Number(ask.startedAt) || stepTime(ask))) || active;
      const wasRead = Boolean(reads[l.id] && reads[l.id] !== unreadMark);
      return { l, at, visited:false, wasRead };
    })
    .sort((a, b) => (Number(b.wasRead) - Number(a.wasRead)) || (b.at - a.at))
    .map(({ l, at, visited }) => ({ l, at, visited }));
  return [...tier1, ...tier2].slice(0, limit);
}
function recentLinesHTML(p, now = Date.now()) {
  const items = typeof recentVisitedLines === 'function' ? recentVisitedLines(p, 20) : fallbackRecentVisitedLines(p, 20);
  if (!items.length) return '';
  const expanded = Boolean(homeChoice(p).recentExpanded);
  const moreBtn = items.length > 6
    ? `<button type="button" class="home-recent-more home-quiet-link" data-act="home-recent-more" aria-expanded="${expanded}" aria-controls="homeRecentList">${expanded ? 'Show fewer' : `Show all ${items.length}`}</button>`
    : '';
  return `<section class="home-recent" aria-label="Recent tasks"><div class="home-recent-head"><h2>Recent tasks</h2>${moreBtn}</div>
    <ol class="home-recent-list${expanded ? ' is-mobile-expanded' : ''}" id="homeRecentList">${items.map(({ l, at }) => {
      const status = recentLineStatus(p, l);
      const unread = typeof lineUnread === 'function' && lineUnread(p, l);
      const title = l.title || l.slug || 'Task';
      const ago = at ? recentAgo(at, now) : '';
      return `<li><button type="button" data-act="open-line" data-line="${esc(l.id)}">
        <span class="hm-rc-sy is-${status.cls}" role="img" aria-label="${esc(status.label)}" title="${esc(status.label)}">${status.icon}</span>
        <span class="home-recent-name" data-no-i18n>${esc(title)}</span>${unread ? '<i class="hm-rc-dot" role="img" aria-label="Unread" title="Unread"></i>' : ''}
        ${at ? `<time class="hm-rc-when${ago === 'Just now' ? ' is-fresh' : ''}" data-t="${at}">${esc(ago)}</time>` : ''}
      </button></li>`;
    }).join('')}</ol>
  </section>`;
}
function paintHomeRecent(p) {
  const recent = $('#hmRecent');
  if (!recent) return;
  const html = recentLinesHTML(p);
  if (recent.dataset.h === html) return;
  const active = document.activeElement;
  const recentFocus = recent.contains(active) ? { act:active.dataset.act || '', line:active.dataset.line || '' } : null;
  recent.innerHTML = recent.dataset.h = html;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(recent);
  if (recentFocus && !active.isConnected) {
    const next = recentFocus.line
      ? $(`[data-act="open-line"][data-line="${CSS.escape(recentFocus.line)}"]`, recent)
      : recentFocus.act ? $(`[data-act="${CSS.escape(recentFocus.act)}"]`, recent) : null;
    next?.focus({ preventScroll:true });
  }
}
ACT['home-recent-more'] = () => {
  const p = project();
  if (!p) return;
  setHomeChoice(p, { recentExpanded:!homeChoice(p).recentExpanded });
  paintHomeRecent(p);
  $('#hmRecent [data-act="home-recent-more"]')?.focus({ preventScroll:true });
};
function tickRecentTimes(now = Date.now()) {
  for (const el of $$(':is(#hmRecent, #hmAutopilot) .hm-rc-when[data-t], #hmStatistics .home-tn-when[data-t]')) {
    const t = Number(el.dataset.t);
    if (!Number.isFinite(t)) continue;
    const text = recentAgo(t, now);
    if (el.textContent !== text) el.textContent = text;
    if (el.classList.contains('hm-rc-when')) el.classList.toggle('is-fresh', text === 'Just now');
  }
}

const HOME_STAT_PERIODS = [[3, '3 days'], [7, '7 days'], [30, '30 days']];
const HOME_MOD_ROLES = ['All roles', 'Coding', 'Design', 'Research', 'Planning', 'Review', 'Writing'];
