// The sidebar: projects, their Lines, and how it is drawn.
// Project-level pages, navigation and the project switcher.
const glyph = (p, size = 22) => `<span class="pglyph" style="--g:${esc(p.color)};--s:${size}px">${esc(p.name[0] || '?')}</span>`;
const brandMark = () => `<img src="penecho-favicon.png" width="26" height="26" alt="">`;
// Projects sit down the left, so moving between them is one click.
function chromeHTML() {
  return `<aside class="rail" id="rail" aria-label="Projects">
      <div class="rail-top">
        <span class="brand">${brandMark()}<span>PenEcho</span><span class="brand-release">rc1</span></span>
        ${projectsToggleHTML(true)}
      </div>
      <div id="railMine"></div>
      <nav class="rail-list" id="railList" aria-label="Projects"><div id="railKit"></div></nav>
      <div id="railUpdate"></div>
      <div class="rail-foot" id="railAccount"></div>
      <div class="rail-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="rail"
           aria-label="Resize Projects sidebar" title="Resize Projects sidebar" aria-valuemin="50" aria-valuemax="150" aria-valuenow="100"></div>
    </aside>
    <div class="shell"><div class="projbar" id="projbar"></div><div id="examplesOffer" class="ex-offer" role="region" aria-label="New example projects" hidden></div><main id="view" tabindex="-1"></main><section id="canvasStage" class="canvas-stage" hidden aria-label="Canvas"></section></div>`;
}
function bindRailResize() {
  const handle = $('.rail-resize');
  if (!handle) return;
  const root = document.documentElement, key = 'penecho-lines-rail-width';
  const defaultWidth = parseFloat(getComputedStyle(root).getPropertyValue('--project-lines-rail-default-width'));
  const min = defaultWidth / 2, max = defaultWidth * 1.5;
  let width = defaultWidth, drag = null;

  function setWidth(next) {
    width = clamp(next, min, max);
    root.style.setProperty('--rail-width', `${width}px`);
    handle.setAttribute('aria-valuenow', String(Math.round(width / defaultWidth * 100)));
  }
  function restoreWidth() {
    let saved;
    try { saved = Number(localStorage.getItem(key)); } catch { /* The default still works. */ }
    setWidth(Number.isFinite(saved) && saved > 0 ? saved : defaultWidth);
  }
  function saveWidth() {
    try { localStorage.setItem(key, String(width)); } catch { /* The width still works for this visit. */ }
  }

  restoreWidth();
  addEventListener('storage', event => {
    if ((event.key === key || event.key === null) && !drag) restoreWidth();
  });
  handle.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.focus({ preventScroll:true });
    handle.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, x:event.clientX, width };
    handle.classList.add('is-dragging');
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const next = drag.width + (event.clientX - drag.x) / pageZoomScale();
    setWidth(Math.round(next * 2) / 2);
  });
  handle.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    const changed = width !== drag.width;
    drag = null;
    handle.classList.remove('is-dragging');
    if (changed) saveWidth();
  });
  handle.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || drag) return;
    const widths = { ArrowLeft:width - 16, ArrowRight:width + 16, Home:min, End:max };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setWidth(widths[event.key]);
    saveWidth();
  });
}
function tabStatus(s) {
  // The project on screen is always current. Others catch up with the slower list.
  const live = s.id === S.cur ? project() : null, n = live ? needsYou(live) : summaryNeeds(s), w = live ? working(live) : summaryWorking(s);
  if (n) return `<span class="tab-badge" aria-label="${plural(n, 'needs you', 'need you')}">${n}</span>`;
  if (w) return `<i class="spin" aria-label="working"></i>`;
  return '';
}
const summaryOf = id => S.projects.find(x => x.id === id);
// Favourites have their own group; both groups keep their saved order from the first render.
function railGroups() {
  // My Canvases and Quick Tasks have their own places above Projects. All other projects stay reachable by scrolling.
  const live = S.projects.filter(p => !p.archived && !p.myCanvases && !p.quickLines);
  return { pinned:railProjectOrder('pinned', live.filter(p => p.pinned)), recent:railProjectOrder('recent', live.filter(p => !p.pinned)) };
}
const railOrder = () => { const g = railGroups(); return [...g.pinned, ...g.recent]; };
// Under every project: newest creation first, with browser-local positions for rows the person moves.
const RAIL_LINES = 5;
const RAIL_MORE_PREFIX = 'penecho-rail-more-v1:';
const RAIL_SUBS_KEY = 'penecho-rail-subs-open-v1';
const railLineModes = new Map();
let railSubsOpen = readLists(RAIL_SUBS_KEY);
function railLineMode(id) {
  if (!railLineModes.has(id)) {
    let saved;
    try { saved = localStorage.getItem(RAIL_MORE_PREFIX + id); } catch { /* Use the default for this visit. */ }
    railLineModes.set(id, saved === 'all' || saved === 'few' ? saved : null);
  }
  return railLineModes.get(id);
}
addEventListener('storage', e => {
  if (e.key === null) railLineModes.clear();
  else if (e.key.startsWith(RAIL_MORE_PREFIX)) railLineModes.delete(e.key.slice(RAIL_MORE_PREFIX.length));
  else if (e.key !== RAIL_SUBS_KEY) return;
  if (e.key === null || e.key === RAIL_SUBS_KEY) railSubsOpen = readLists(RAIL_SUBS_KEY);
  renderRail();
});
const railLineKey = (pid, id) => JSON.stringify([pid, id]);
function railLineOrder(a, b) {
  return b.at - a.at || a.rank - b.rank || b.serial - a.serial || a.key.localeCompare(b.key);
}
// A schedule's older finished runs tuck under its latest run, with a small count, so a daily schedule never pushes the
// other Lines out of the sidebar. A run at work or waiting for you always keeps its own row. Expanding shows them in place.
const railScheduleOpen = new Set();
const railScheduleLive = f => Boolean(f.running || f.state === 'working' || f.need);
function railScheduleGroups(rows, here) {
  // The latest run is the one with the highest run number, not simply the one touched last: a follow-up on an old run
  // must not hide the run that came after it.
  const latest = new Map();
  for (const f of rows) {
    const id = f.schedule?.id;
    if (!id) continue;
    const chief = latest.get(id);
    if (!chief || (Number(f.schedule.run) || 0) > (Number(chief.schedule.run) || 0)) latest.set(id, f);
  }
  const kept = new Set(rows.filter(f => !f.schedule?.id));
  for (const f of rows) {
    if (!f.schedule?.id) continue;
    if (f === latest.get(f.schedule.id) || f.id === here || f.selected || railScheduleLive(f)) kept.add(f);
  }
  const entries = rows.filter(f => kept.has(f)).map(f => ({ row:f, older:[] }));
  const chief = new Map();
  for (const entry of entries) {
    const id = entry.row.schedule?.id;
    if (id && entry.row === latest.get(id)) chief.set(id, entry);
  }
  for (const f of rows) if (!kept.has(f) && f.schedule?.id) chief.get(f.schedule.id)?.older.push(f);
  return entries;
}
const RAIL_NOT_WORK = typeof LINE_STATUS !== 'undefined' ? LINE_STATUS.RAIL_NOT_WORK : new Set();
function railIsOpen(p) {
  if (Object.hasOwn(railChoice, p.id)) return Boolean(railChoice[p.id]);
  if (p.quickLines) return true;
  // Choosing a list length keeps its folder open even when other projects become more recent.
  if (p.id === S.cur || railLineMode(p.id) !== null) return true;
  return S.projects.filter(x => !x.archived && !x.myCanvases && !x.quickLines).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)).slice(0, 3).some(x => x.id === p.id);
}
// A finished Task leaves the sidebar. A finished subtask stays listed under its parent until it is archived (PE-1894).
function railLineHidden(l, state, deletedIds, finishedSub = false) {
  return LINE_STATUS.railLineHidden(l, state, deletedIds, finishedSub);
}
// The conversation's length as one short number: 18k, 402k, 1.2M.
const railLength = n => n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : `${Math.max(1, Math.round(n / 1000))}k`;
// One line as the sidebar shows it. The project on screen is read from its page; the others from the list the server sends every few seconds.
function railFacts(p, live, l, pins, told, deletedIds, sub = false) {
  const state = live ? shownState(l) : l.shown || 'working';
  const finishedSub = railLineHidden(l, state, deletedIds);
  if (finishedSub && (!sub || railLineHidden(l, state, deletedIds, true))) return null;
  const orch = typeof LINE_STATUS !== 'undefined' && LINE_STATUS.orchOwned(l);
  const need = orch ? false : (live ? Boolean(l.asking || needsLook(live, l)) : Boolean(l.asking || l.unsent || l.questions || state === 'wait' || state === 'error'));
  const markedUnread = lineReads[`${p.id}:${l.id}`] === (typeof LINE_UNREAD_MARK === 'string' ? LINE_UNREAD_MARK : '__unread__');
  const unread = markedUnread || (live ? lineUnread(live, l) : !told && l.readRevision && !readCounts(l, lineReads[`${p.id}:${l.id}`]));
  const key = railLineKey(p.id, l.id), position = railLinePositions[key];
  // Older servers supplied only a start label on the page and an activity date in project summaries.
  const createdAt = l.createdAt || Date.parse(l.started || '') || l.at || 0;
  const canReviewLine = live
    ? (typeof canMarkReviewed === 'function' ? canMarkReviewed(l) : !l.running && (state === 'review' || state === 'todo' || state === 'error'))
    : !l.running && (typeof l.canReviewLine === 'boolean' ? l.canReviewLine : (state === 'review' || state === 'todo' || state === 'error' || state === 'wait'));
  const canUnreviewLine = live
    ? (typeof canMarkUnreviewed === 'function' ? canMarkUnreviewed(l) : typeof LINE_STATUS !== 'undefined' && typeof LINE_STATUS.canUnreviewLine === 'function' && LINE_STATUS.canUnreviewLine(l))
    : !l.running && !l.archived && !l.closed && !canReviewLine && (typeof l.canUnreviewLine === 'boolean'
      ? l.canUnreviewLine
      : Boolean(!orch && (state === 'ready' || state === 'landed') && Array.isArray(l.stations) && l.stations.some(s => (typeof isWork === 'function' ? isWork(s) : s?.kind === 'work') && (s.state === 'done' || (s.state === 'off' && s.off === 'stopped')))));
  return { id:l.id, pid:p.id, key, title:l.title, size:Number(l.size) || 0, cost:l.cost && Number.isFinite(l.cost.usd) ? l.cost : null, codeFolder:l.codeFolder || '', branch:l.branch || '', at:position?.at ?? createdAt, rank:position?.rank || 0, serial:Number(/-(\d+)$/.exec(l.code || '')?.[1]) || 0,
    state, need, running:Boolean(l.running), bad:state === 'error' && !orch, canReviewLine, canUnreviewLine, unread:markedUnread || (unread && (need || state === 'working' || state === 'review')), pinned:live ? pins.has(l.id) : Boolean(l.pinned),
    orchestratorRef:l.orchestratorRef, orchWorks:l.orchWorks, orchestratedBy:l.orchestratedBy, schedule:l.schedule || null, finishedSub,
    // needsLook also flags stopped work. A family gives that its own priority below actual replies.
    needsReply:!orch && state !== 'working' && (state === 'wait' || Boolean(l.asking || (Array.isArray(l.questions) ? l.questions.length : l.questions)) || (state !== 'error' && need)) };
}
const RAIL_FAMILY_STATUS = ['need', 'bad', 'work', 'review', 'unread'];
const railFamilyStatus = f => f.needsReply ? 'need' : f.bad ? 'bad' : f.running || f.state === 'working' ? 'work' : f.state === 'review' ? 'review' : f.unread ? 'unread' : '';
function railFamilies(all, byId, source, here, ambiguousRefs) {
  // Index even the ineligible parents. Two different Lines claiming a ref make it ambiguous.
  const refs = new Map();
  if (Array.isArray(ambiguousRefs)) for (const ref of ambiguousRefs) if (ref) refs.set(ref, null);
  for (const l of source) {
    if (!l?.orchestratorRef) continue;
    const prior = refs.get(l.orchestratorRef);
    if (prior === undefined) refs.set(l.orchestratorRef, l.id);
    else if (prior !== l.id) refs.set(l.orchestratorRef, null);
  }
  for (const l of source) {
    if (!l?.orchestratedBy) continue;
    const parentId = refs.get(l.orchestratedBy), parent = byId.get(parentId);
    if (parent && parentId !== l.id) parent.hasSubLines = true;
  }
  for (const f of all) {
    f.children = [];
    if (!f.orchestratedBy) continue;
    const parentId = refs.get(f.orchestratedBy);
    f.parent = byId.get(parentId);
    if (!f.parent) {
      f.orphan = parentId === null ? 'ambiguous parent ref'
        : parentId === undefined ? 'parent not in this project' : 'archived, reviewed or deleted parent not listed';
    }
  }
  // Follow each parent link once. Remove every edge in a cycle, including self-links.
  const seen = new Set();
  for (const f of all) {
    const path = new Set();
    let node = f;
    while (node && !seen.has(node)) {
      path.add(node);
      seen.add(node);
      node = node.parent;
    }
    if (!path.has(node)) continue;
    const start = node;
    do {
      const parent = node.parent;
      node.parent = null;
      node.orphan = 'cyclic parent ref';
      node = parent;
    } while (node !== start);
  }
  // A finished subtask is only listed under a parent that is listed itself.
  const listed = f => !f.finishedSub || Boolean(f.parent && listed(f.parent));
  all = all.filter(f => {
    if (listed(f)) return true;
    byId.delete(f.id);
    return false;
  });
  for (const f of all) if (f.parent && byId.get(f.parent.id) !== f.parent) {
    f.parent = null;
    f.orphan = 'archived, reviewed or deleted parent not listed';
  }
  for (const f of all) f.parent?.children.push(f);
  const walk = all.filter(f => !f.parent);
  for (const f of walk) {
    f.inPins = f.pinned || Boolean(f.parent?.inPins);
    f.children = f.children.filter(child => {
      walk.push(child);
      if (!child.pinned || f.inPins) return true;
      child.parent = null;
      child.orphan = `pinned separately from ${f.title}`;
      return false;
    });
  }
  // Reduce from the leaves so each parent reads only its own direct children.
  for (let i = walk.length - 1; i >= 0; i--) {
    const f = walk[i], own = railFamilyStatus(f), totals = f.totals = {};
    if (own) totals[own] = 1;
    let selectedChild = false;
    for (const child of f.children) {
      selectedChild ||= child.selected;
      for (const status of RAIL_FAMILY_STATUS) if (child.totals[status]) totals[status] = (totals[status] || 0) + child.totals[status];
    }
    f.selected = selectedChild || f.id === here;
    const saved = railSubsOpen[f.key];
    f.forcedOpen = selectedChild;
    f.savedOpen = saved;
    f.open = selectedChild || (typeof saved === 'boolean' ? saved : f.selected || Boolean(totals.need || totals.bad || totals.work));
  }
  return all.filter(f => !f.parent);
}
function railPick(p) {
  const live = p.id === S.cur && !S.newPage && !S.quickStart && !S.shelfPage ? project() : null;
  const data = live || p, pins = live && new Set(linePins(live));
  const source = [...(data.lines || []), ...(data.backlog || [])];
  // adoptState can replace a background summary with its own compact rows. The two
  // lifecycle fields identify those rows, so a newer server summary always takes precedence.
  const first = !HOSTED && !live && source.find(Boolean);
  const cached = !HOSTED && !live && first && Object.hasOwn(first, 'closed') && Object.hasOwn(first, 'archived') ? project(p.id) : null;
  const context = cached ? [...cached.lines, ...cached.backlog, ...cached.landed] : null;
  const cachedRefs = cached && new Map(context.map(l => [l.id, l]));
  const deleted = (live || cached)?.deleted?.lines;
  const deletedIds = deleted?.length ? new Set(deleted.flatMap(d => [d?.id, d?.slug].filter(Boolean))) : null;
  const told = !live && Boolean(p.example) && !Object.keys(lineReads).some(k => k.startsWith(`${p.id}:`));
  const canvasShell = typeof window !== 'undefined' && window.PenEchoCanvasShell?.active ? window.PenEchoCanvasShell : null;
  // The New line page and other pages above the rail keep the last route underneath, so its Line is not the one shown.
  const here = canvasShell ? (p.id === canvasShell.activeProject ? canvasShell.activeLine : '') : (p.id === S.cur && !S.quickStart && !S.newPage && (typeof underPage !== 'function' || underPage()) ? (S.route.view === 'line' ? S.route.line : EMBED?.rail && S.cur === EMBED.project ? EMBED.line : '') : '');
  const byId = new Map();
  for (const l of source) {
    if (!l?.id || byId.has(l.id)) continue;
    if (typeof lineArchiveChange === 'function' && lineArchiveChange(p.id, l.id)) continue;
    const related = cachedRefs && cachedRefs.get(l.id);
    const f = railFacts(p, live, l, pins, told, deletedIds, !HOSTED && Boolean((related || l).orchestratedBy));
    if (!f) continue;
    if (related) {
      f.orchestratorRef = related.orchestratorRef;
      f.orchestratedBy = related.orchestratedBy;
    }
    byId.set(l.id, f);
  }
  const all = [...byId.values()].sort(railLineOrder);
  const roots = !HOSTED && all.some(f => f.orchestratorRef || f.orchestratedBy) ? railFamilies(all, byId, context || [...source, ...(data.landed || [])], here, data.ambiguousOrchestratorRefs) : all;
  const pinned = [], rest = [];
  for (const f of roots) (f.pinned ? pinned : rest).push(f);
  const groups = railScheduleGroups(rest, here);
  const shownGroups = railLineMode(p.id) === 'all' ? groups : groups.filter((g, i) => i < RAIL_LINES || g.row.schedule || g.row.selected || g.row.id === here || g.older.some(f => f.selected || f.id === here));
  return { pinned, rest, groups, shown:shownGroups.map(g => g.row), here, byId };
}
// Give only the moved row a position when there's room between its neighbours' ranks.
// Older rows can have exactly the same date and rank. Space out those ties within this scope.
function moveRailLine(rows, key, target, after) {
  const from = rows.findIndex(f => f.key === key), to = rows.findIndex(f => f.key === target);
  if (from < 0 || to < 0 || from === to || from === to + (after ? 1 : -1)) return false;
  const at = rows[to].at, tied = rows.filter(f => f.key !== key && f.at === at);
  const slot = tied.indexOf(rows[to]) + Number(after);
  const before = tied[slot - 1]?.rank, next = tied[slot]?.rank;
  const rank = before === undefined ? next - 1 : next === undefined ? before + 1 : before + (next - before) / 2;
  railLinePositions = { ...railLinePositions, ...readLists(LINE_ORDER_KEY) };
  if ((before === undefined || rank > before) && (next === undefined || rank < next)) railLinePositions[key] = { at, rank };
  else {
    tied.splice(slot, 0, rows[from]);
    tied.forEach((f, i) => { railLinePositions[f.key] = { at, rank:i + 1 }; });
  }
  writeLists(LINE_ORDER_KEY, railLinePositions);
  return true;
}
// One sign for each line: at work (a turning ring, on the open line too), waiting for you, stopped, or new to you.
const railSign = (f, active = false) => (f.state === 'working' ? '<i class="rail-ring" aria-hidden="true"></i>' : f.bad ? '<i class="rail-sign s-bad" aria-hidden="true"></i>' : f.need ? '<i class="rail-sign s-need" aria-hidden="true"></i>' : f.unread ? '<i class="rail-sign s-new" aria-hidden="true"></i>' : '');
const RAIL_FAMILY_WORDS = { need:'awaiting reply', bad:'stopped', work:'working', review:'to review', unread:'unread' };
function railRow(p, f, group, here, depth = 0, { older = 0, expanded = false } = {}) {
  const on = !S.railTo && p.id === S.cur && f.id === here, status = STATE_TEXT[f.state] || '';
  // The hover card says the whole title, the status, the folder this Line works in and its branch, if it has one. A project may hold more than one
  // code folder, so the line's own folder wins; the first is the one for every line made before folders could differ.
  const tone = f.bad || f.state === 'error' ? 'bad' : f.state === 'wait' || f.need ? 'need' : f.running || f.state === 'working' ? 'working' : f.state === 'review' ? 'review' : f.state === 'todo' ? 'todo' : f.state === 'notes' || f.state === 'backlog' ? 'quiet' : 'done';
  const folder = f.codeFolder || p.code || '';
  const tip = `data-tip-title="${esc(f.title)}" data-tip-status="${esc(status)}" data-tip-tone="${tone}"${folder ? ` data-tip-folder="${esc(folder)}"` : ''}${f.branch ? ` data-tip-branch="${esc(f.branch)}"` : ''}${group === 'pinned' ? ` data-tip-project="${esc(p.name)}"` : ''}${f.size ? ` data-tip-size="${f.size}"` : ''}${f.cost ? ` data-tip-cost="${f.cost.usd}"${f.cost.unpriced ? ` data-tip-unpriced="${f.cost.unpriced}"` : ''}` : ''}`;
  const count = f.children?.length || 0, collapsed = count && !f.open;
  const subLabel = `${count} subtask${count === 1 ? '' : 's'}`;
  const marks = collapsed ? RAIL_FAMILY_STATUS.filter(status => f.totals[status]) : [];
  const rollup = [subLabel, ...marks.map(status => `${f.totals[status]} ${RAIL_FAMILY_WORDS[status]}`)].join(', ');
  // A collapsed family's first mark becomes its one sign. Review has no sign, like a normal Task, so skip it rather than dressing it as unread; a violet dot stays reserved for unread.
  const mark = marks.find(status => status !== 'review'), sign = collapsed ? railSign({ state:mark === 'work' ? 'working' : '', bad:mark === 'bad', need:mark === 'need', unread:mark === 'unread' }, false) : railSign(f, on);
  const orphan = f.orphan ? ` · Subtask of ${f.orchestratedBy} (${f.orphan})` : '';
  const description = `${f.title} — ${p.name}${status ? ` · ${status}` : ''}${orphan}${collapsed ? ` · ${rollup}` : ''}`;
  const subId = count ? `rail-subs-${encodeURIComponent(f.key)}` : '';
  const discLabel = f.forcedOpen
    ? (f.savedOpen === false ? `Keep ${subLabel} of ${f.title} open after leaving the selected subtask` : `Fold ${subLabel} of ${f.title} after leaving the selected subtask`)
    : `${f.open ? 'Hide' : 'Show'} ${subLabel} of ${f.title}`;
  const disclosure = count ? `<button type="button" class="rail-disclosure" data-act="rail-subs-fold" data-rail-parent="${esc(f.key)}"${f.forcedOpen ? ' data-forced-open="1"' : ''} aria-expanded="${f.open}" aria-controls="${subId}" aria-label="${esc(discLabel)}" title="${esc(discLabel)}">${ic('down', 14)}</button>` : '';
  const cue = f.orphan ? '<span class="rail-sub-cue" aria-hidden="true">Subtask</span>' : '';
  const pill = collapsed ? `<span class="rail-sub-count" aria-hidden="true">${count}</span>` : '';
  // A scheduled run carries one quiet clock-loop mark before its title; it turns teal at work and amber when it needs you.
  const schedule = f.schedule && !f.archived ? f.schedule : null;
  const scheduleMark = schedule ? `<span class="rail-sch-ic${f.running || f.state === 'working' ? ' is-running' : f.need ? ' is-need' : ''}" title="Scheduled" aria-hidden="true">${ic('schedule', 12)}</span>` : '';
  const stackLabel = older ? `${expanded ? 'Hide' : 'Show'} ${older} earlier run${older === 1 ? '' : 's'} of ${schedule?.name || f.title}` : '';
  const stack = older ? `<button type="button" class="rail-sch-count" data-act="rail-sch-stack" data-p="${esc(p.id)}" data-sch="${esc(schedule.id)}" data-rail-key="${esc(f.key)}" aria-expanded="${expanded}" aria-label="${esc(stackLabel)}" title="${esc(stackLabel)}">${expanded ? '−' : '+'}${older}</button>` : '';
  // Pin and Archive sit beside the row on hover; the three dots repeats them with the rest.
  const quick = HOSTED?.read ? '' : `<button type="button" class="rail-line-pin${f.pinned ? ' on' : ''}" data-act="rail-line-pin" data-p="${esc(p.id)}" data-line="${esc(f.id)}" aria-label="${f.pinned ? 'Unpin' : 'Pin'}" aria-pressed="${Boolean(f.pinned)}" title="${f.pinned ? 'Unpin' : 'Pin'}">${ic('pin', 15)}</button><button type="button" class="rail-line-archive" data-act="rail-line-archive" data-p="${esc(p.id)}" data-line="${esc(f.id)}" aria-label="Archive" title="Archive">${ic('archive', 15)}</button>`;
  const row = `<div class="rail-line-item${count ? ' is-parent' : ''}${depth ? ' is-child' : ''}${older ? ' has-sch-count' : ''}" data-rail-key="${esc(f.key)}"${depth ? ` style="--rail-depth:${Math.min(depth, 3)}"` : ''}>${disclosure}<button type="button" class="rail-line ${on ? 'on' : ''}${f.unread ? ' unread' : ''}" data-act="open-line" data-line="${esc(f.id)}" data-rail-group="${group}" data-p="${esc(p.id)}" ${on ? 'aria-current="page"' : ''} aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown" aria-description="Drag to reorder, hold then drag on touch, or press Alt+Shift+Up or Down." aria-label="${esc(description)}" ${tip}>${cue}${scheduleMark}<span class="rail-title">${esc(f.title)}</span>${pill}${sign}</button>${quick}${stack}<button type="button" class="rail-line-more" data-act="rail-line-menu" aria-label="Actions for ${esc(f.title)}" aria-haspopup="menu">${ic('more', 16)}</button></div>`;
  if (HOSTED || !(f.orchestratorRef || count)) return row;
  const subs = count ? `<div class="rail-sub-lines${depth >= 3 ? ' depth-capped' : ''}" id="${subId}" data-rail-parent="${esc(f.id)}" role="group" aria-label="Subtasks of ${esc(f.title)}" style="--rail-depth:${Math.min(depth + 1, 3)}"${collapsed ? ' hidden' : ''}>${f.open ? f.children.map(child => railRow(p, child, group, here, depth + 1)).join('') : ''}</div>` : '';
  return `<div class="rail-line-unit" data-rail-key="${esc(f.key)}">${row}${subs}</div>`;
}
const railGroupOf = f => (f.pinned ? 'pinned' : f.state === 'working' ? 'working' : 'recent');
function railLines(p, { shown, groups, here } = railPick(p)) {
  // The task you are starting is listed first, empty, until its first node makes it real.
  const fresh = p.id === S.cur && S.route.view === 'newline' ? '<span class="rail-line on is-new"><span class="rail-title">New task</span></span>' : '';
  if (!fresh && !shown.length) return '';
  const visible = new Set(shown.map(f => f.key)), entries = groups || [];
  const left = entries.length - shown.length;
  const toggle = left > 0 ? `${left} more` : railLineMode(p.id) === 'all' && entries.length > RAIL_LINES ? 'Show fewer' : '';
  const moreLabel = left && !HOSTED ? ` aria-label="${left} more top-level Tasks or orchestrator groups"` : '';
  const foot = toggle ? `<button type="button" class="rail-more" data-act="rail-more"${moreLabel} aria-expanded="${!left}" data-p="${esc(p.id)}">${toggle}</button>` : '';
  const rows = entries.filter(entry => visible.has(entry.row.key)).map(entry => {
    const schedule = entry.row.schedule, open = Boolean(schedule?.id && railScheduleOpen.has(`${p.id}:${schedule.id}`)), older = entry.older.filter(f => !railScheduleLive(f));
    const line = railRow(p, entry.row, railGroupOf(entry.row), here, 0, { older:older.length, expanded:open });
    if (!older.length || !open) return line;
    return `${line}<div class="rail-sch-runs" role="group" aria-label="${esc(`Earlier runs of ${schedule?.name || entry.row.title}`)}">${older.map(f => railRow(p, f, railGroupOf(f), here)).join('')}</div>`;
  }).join('');
  return `<div class="rail-lines" aria-label="Tasks in ${esc(p.name)}">${fresh}${rows}${foot}</div>`;
}
function railNodeHasUnread(f) {
  if (!f) return false;
  if (f.unread) return true;
  return Array.isArray(f.children) && f.children.some(railNodeHasUnread);
}
function railProjectUnread(p, pick = railPick(p)) {
  if (!pick?.shown?.length) return false;
  if (!Array.isArray(pick.groups)) return pick.shown.some(railNodeHasUnread);
  const visible = new Set(pick.shown.map(f => f.key));
  for (const entry of pick.groups) {
    if (!visible.has(entry.row.key)) continue;
    if (railNodeHasUnread(entry.row)) return true;
    const schedule = entry.row.schedule;
    if (schedule?.id && railScheduleOpen.has(`${p.id}:${schedule.id}`) && entry.older.some(f => !railScheduleLive(f) && railNodeHasUnread(f))) return true;
  }
  return false;
}
ACT['rail-sch-stack'] = el => {
  const key = `${el.dataset.p}:${el.dataset.sch}`;
  if (railScheduleOpen.has(key)) railScheduleOpen.delete(key); else railScheduleOpen.add(key);
  renderRail();
};

// Pinned tasks of every project and of Quick Tasks, together at the top in one order. Their project is in the row's tooltip.
function railPinnedLines(projects = railOrder(), picks = new Map()) {
  const q = !HOSTED && typeof quickLines === 'function' ? quickLines() : null;
  const all = q && !projects.includes(q) ? [...projects, q] : projects;
  return all.flatMap(p => { if (!picks.has(p.id)) picks.set(p.id, railPick(p)); return picks.get(p.id).pinned; }).sort(railLineOrder);
}
function railPinned(projects = railOrder(), picks = new Map(projects.map(p => [p.id, railPick(p)]))) {
  const list = railPinnedLines(projects, picks);
  if (!list.length) return '';
  const rows = list.map(f => railRow(summaryOf(f.pid), f, 'pinned', picks.get(f.pid).here)).join('');
  return `<section class="rail-sec-wrap" data-sec="pinned" data-rail-key="sec:pinned" aria-label="Pinned"><div class="rail-sec-sentinel" aria-hidden="true"></div><div class="rail-sec-sticky" data-sec-hd="pinned" data-stuck="false" data-underflow="false" data-rail-key="sec-hd:pinned"><div class="rail-sec-inner"><span class="rail-sec-ic" aria-hidden="true">${ic('pin', 15)}</span><div class="rail-sec-track"><button type="button" class="rail-sec-btn" data-act="rail-scroll-sec" data-sec="pinned" title="Scroll to top of Pinned"><span class="rail-sec-label">Pinned</span></button></div><div class="rail-sec-actions"><span class="rail-sec-meta num" aria-label="${list.length} pinned"><span class="meta-num">${list.length}</span><span class="meta-up" aria-hidden="true">${ic('upArrow', 14)}</span></span></div></div></div><div class="rail-pins" data-rail-key="sec-body:pinned" aria-label="Pinned tasks">${rows}</div></section>`;
}
function railProjectsHead() {
  return `<div class="rail-sec-sentinel" aria-hidden="true"></div><div class="rail-sec-sticky rail-sec-projects" data-sec-hd="projects" data-stuck="false" data-underflow="false" data-rail-key="sec-hd:projects"><div class="rail-sec-inner"><span class="rail-sec-ic" aria-hidden="true">${ic('projectsStack', 16)}</span><div class="rail-sec-track"><button type="button" class="rail-sec-btn" data-act="rail-scroll-sec" data-sec="projects" title="Scroll to top of Projects"><span class="rail-sec-label">Projects</span></button></div><div class="rail-sec-actions"><button type="button" class="rail-new ${S.newPage ? 'on' : ''}" data-act="new-project" ${S.newPage ? 'aria-current="page"' : ''} aria-label="New project" title="New project">${ic('plus', 15)}</button></div></div></div>`;
}
function railProjectsSectionHTML(bodyHTML = '') {
  return `<section class="rail-sec-wrap" data-sec="projects" data-rail-key="sec:projects" aria-label="Projects">${railProjectsHead()}<div class="rail-projects-body" data-rail-key="sec-body:projects">${bodyHTML}</div></section>`;
}
const railStickyBound = new WeakSet();
let railStickyWindowBound = false;
let railStickyResizeObserver = null;
function preserveRailStickyState(host, draft) {
  if (!host || !draft) return;
  for (const next of draft.querySelectorAll('.rail-sec-sticky[data-sec-hd]')) {
    const sec = next.dataset.secHd;
    if (!sec) continue;
    const prev = host.querySelector(`.rail-sec-sticky[data-sec-hd="${sec}"]`);
    if (!prev) continue;
    next.dataset.stuck = prev.dataset.stuck === 'true' ? 'true' : 'false';
    next.dataset.underflow = prev.dataset.underflow === 'true' ? 'true' : 'false';
  }
}
function syncRailStickyHeaders(host = $('#railList')) {
  if (!host || typeof host.getBoundingClientRect !== 'function') return;
  const listRect = host.getBoundingClientRect();
  const wraps = [...host.querySelectorAll('.rail-sec-wrap')];
  if (!wraps.length) return;
  const updates = [];
  for (const wrap of wraps) {
    const sentinel = wrap.querySelector('.rail-sec-sentinel');
    const sticky = wrap.querySelector('.rail-sec-sticky');
    if (!sentinel || !sticky || typeof sentinel.getBoundingClientRect !== 'function' || typeof sticky.getBoundingClientRect !== 'function') continue;
    const sentinelRect = sentinel.getBoundingClientRect();
    const stickyRect = sticky.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const stickyH = stickyRect.height || sticky.offsetHeight || 0;
    const listH = listRect.height || host.clientHeight || 0;
    const bodyH = wrapRect.bottom - sentinelRect.top - stickyH;
    const sentinelY = sentinelRect.top - listRect.top;
    const wrapBottom = wrapRect.bottom - listRect.top;
    const canStick = stickyH > 0 && listH > 0 && bodyH > 8;
    const isStuck = canStick && sentinelY <= 0.5 && wrapBottom > 0;
    const isUnderflow = isStuck && sentinelY < -1.5 && wrapBottom > stickyH + 2;
    updates.push([sticky, isStuck ? 'true' : 'false', isUnderflow ? 'true' : 'false']);
  }
  for (const [sticky, stuck, underflow] of updates) {
    if (sticky.dataset.stuck !== stuck) sticky.dataset.stuck = stuck;
    if (sticky.dataset.underflow !== underflow) sticky.dataset.underflow = underflow;
  }
}
function bindRailStickyHeaders(host = $('#railList')) {
  if (!host || railStickyBound.has(host)) return;
  railStickyBound.add(host);
  let rafPending = false;
  const schedule = () => {
    if (typeof requestAnimationFrame !== 'function') { syncRailStickyHeaders(host); return; }
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (host.isConnected) syncRailStickyHeaders(host);
    });
  };
  host.addEventListener?.('scroll', schedule, { passive:true });
  if (typeof ResizeObserver === 'function') {
    if (!railStickyResizeObserver) {
      railStickyResizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) syncRailStickyHeaders(entry.target);
      });
    }
    railStickyResizeObserver.observe(host);
  }
  if (!railStickyWindowBound && typeof addEventListener === 'function') {
    railStickyWindowBound = true;
    addEventListener('resize', () => {
      const liveHost = $('#railList');
      if (liveHost) syncRailStickyHeaders(liveHost);
    }, { passive:true });
  }
}
ACT['rail-scroll-sec'] = el => {
  const host = $('#railList'), sec = el?.dataset?.sec;
  if (!host || !sec || typeof host.getBoundingClientRect !== 'function') return;
  const wrap = host.querySelector(`.rail-sec-wrap[data-sec="${sec}"]`);
  if (!wrap || typeof wrap.getBoundingClientRect !== 'function') return;
  const listRect = host.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const target = Math.max(0, Math.round(wrapRect.top - listRect.top + (host.scrollTop || 0)));
  const reduced = typeof reducedMotion === 'function' ? reducedMotion() : matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior = reduced ? 'auto' : 'smooth';
  if (typeof host.scrollTo === 'function') host.scrollTo({ top:target, behavior });
  else host.scrollTop = target;
};
function railSetOpen(p, open) {
  if (railIsOpen(p) === open) return;
  railChoice = { ...railChoice, ...readLists(RAIL_KEY), [p.id]:open };
  writeLists(RAIL_KEY, railChoice);
  renderRail();
}
ACT['rail-fold'] = el => { const p = summaryOf(el.dataset.p); if (p) railSetOpen(p, !railIsOpen(p)); };
// The name in the sidebar folds too, where the folder shows: it opens a project with its lines showing, and on that project's home it shuts or opens them.
const railNameFolds = el => el.closest?.('#railList .rail-item.has-fold') && !matchMedia('(max-width: 1100px)').matches;
ACT['rail-more'] = el => {
  const id = el.dataset.p, mode = el.getAttribute('aria-expanded') === 'false' ? 'all' : 'few';
  railLineModes.set(id, mode);
  try { localStorage.setItem(RAIL_MORE_PREFIX + id, mode); } catch { /* Keep the choice for this visit. */ }
  renderRail();
};
function railExpandParent(el) {
  if (HOSTED) return false;
  const row = el?.closest?.('.rail-line-item');
  const item = row?.classList?.contains('is-parent') ? row : null;
  if (row && !item) return false;
  const pid = el?.dataset?.p || S.cur, id = el?.dataset?.line;
  const key = item?.dataset?.railKey || (pid && id ? railLineKey(pid, id) : '');
  if (!key) return false;
  const latest = { ...railSubsOpen, ...readLists(RAIL_SUBS_KEY) };
  if (item) {
    const disc = item.querySelector?.('.rail-disclosure');
    if (disc && disc.getAttribute('aria-expanded') === 'true' && latest[key] !== false) return false;
  } else if (latest[key] !== false) {
    return false;
  }
  railSubsOpen = { ...latest, [key]: true };
  writeLists(RAIL_SUBS_KEY, railSubsOpen);
  if (typeof renderRail === 'function') renderRail();
  return true;
}
ACT['rail-subs-fold'] = el => {
  if (HOSTED) return;
  const key = el.dataset.railParent, latest = { ...railSubsOpen, ...readLists(RAIL_SUBS_KEY) };
  const forced = el.dataset.forcedOpen === '1';
  const next = forced ? latest[key] === false : el.getAttribute('aria-expanded') !== 'true';
  railSubsOpen = { ...latest, [key]: next };
  writeLists(RAIL_SUBS_KEY, railSubsOpen);
  if (forced && typeof toast === 'function') toast(next ? 'Will stay open after leaving this subtask' : 'Will fold after leaving this subtask');
  renderRail();
};
ACT['rail-new-line'] = el => {
  railCardHide();
  const id = el.dataset.p;
  if (!HOSTED && !EMBED && typeof openQuickStart === 'function') { void openQuickStart({ projectId:id }); return; }
  if (id === S.cur && !S.newPage && !S.shelfPage) go({ view:'newline' }); else switchProject(id, { view:'newline' });
};
ACT['rail-add-line'] = el => {
  railCardHide();
  const id = el.dataset.p;
  if (!id) return;
  if (!HOSTED && !EMBED && typeof openQuickStart === 'function') { void openQuickStart({ projectId:id }); return; }
  if (id === S.cur && !S.newPage && !S.shelfPage) go({ view:'newline' }); else switchProject(id, { view:'newline' });
};
const railAdd = p => p.missing ? '' : `<button type="button" class="rail-add" data-act="rail-new-line" data-p="${esc(p.id)}" aria-label="${HOSTED ? `Start a new task in ${esc(p.name)}` : `Create in ${esc(p.name)}`}"${HOSTED ? ' title="Start a new task"' : ' aria-haspopup="menu"'}>${ic('plus', 14)}</button>`;
const railFolder = p => `<span class="rail-folder" aria-hidden="true">${ic(railIsOpen(p) ? 'filesOpen' : 'files', 16)}</span>`;
const railFold = p => { const open = railIsOpen(p); return `<button type="button" class="rail-fold" data-act="rail-fold" data-p="${esc(p.id)}" aria-expanded="${open}" aria-label="${open ? 'Fold' : 'Unfold'} ${esc(p.name)}" title="${open ? 'Fold' : 'Unfold'}">${ic('down', 12)}</button>`; };
const railFoldUnread = (p, pick) => !railIsOpen(p) && railProjectUnread(p, pick) ? `<span class="rail-fold-unread" data-rail-key="unread:${esc(p.id)}" role="img" aria-label="Unread" title="Unread"><i class="rail-sign s-new" aria-hidden="true"></i></span>` : '';
const railHome = p => railLit(p) && !S.railTo && S.route.view !== 'line' && S.route.view !== 'newline';
const railItem = (p, i, pick) => `<div class="rail-project" data-project="${esc(p.id)}" data-project-group="${p.pinned ? 'pinned' : 'recent'}"><div class="rail-item has-fold${railIsOpen(p) ? ' is-open' : ''}${railHome(p) ? ' is-home' : ''}"><button type="button" class="rail-row ${railLit(p) ? 'on' : ''} ${p.missing ? 'gone' : ''}" data-act="switch-project" data-p="${esc(p.id)}" aria-label="${esc(p.name)}" ${(S.railTo || S.cur) === p.id ? 'aria-current="page"' : ''} aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown" aria-description="Drag to reorder within this group (hold then drag on touch), or press Alt+Shift+Up or Down." ${railHasCard(p) ? (i < 9 ? `data-key="⌥${i + 1}"` : '') : `title="${esc(p.name)}${i < 9 ? ` (⌥${i + 1})` : ''}"`}>${glyph(p, 22)}${railFolder(p)}<span class="rail-name">${esc(p.name)}</span></button>${railFold(p)}${railFoldUnread(p, pick)}${railAdd(p)}<button type="button" class="rail-pin ${p.pinned ? 'on' : ''}" data-act="sw-pin" data-p="${esc(p.id)}" aria-pressed="${!!p.pinned}" aria-label="${p.pinned ? 'Unpin' : 'Pin'} ${esc(p.name)}">${ic('star', 14)}</button></div>${railIsOpen(p) ? railLines(p, pick) : ''}</div>`;
// Resting on a project's name shows New Line beside the sidebar with its
// project and source folders below a separator, all at once.
// penecho.ai has no card to show: there the row keeps its title.
const railHasCard = p => Boolean(!HOSTED && !p.missing);
const RAIL_CARD_GRACE = 240;
const RAIL_HOVER_DELAY = 120;
const RAIL_SCROLL_COOLDOWN = 180;
let railScrollUntil = 0;
const RailCard = { el:null, row:null, item:null, pid:'', leave:0, enter:0, folders:false };
function railCardHide() {
  clearTimeout(RailCard.leave);
  clearTimeout(RailCard.enter);
  RailCard.el?.remove();
  RailCard.item?.classList?.remove('is-card-open');
  Object.assign(RailCard, { el:null, row:null, item:null, pid:'', leave:0, enter:0, folders:false });
}
function railCardPlace(card, anchor) {
  const rail = $('#rail');
  if (!rail) { railCardHide(); return false; }
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const at = rectOf(anchor), left = rectOf(rail).right + 6;
  // With no room beside the sidebar it would cover what is under the pointer.
  if (vp.width - left < 200) { railCardHide(); return false; }
  card.style.left = `${Math.round(left)}px`;
  card.style.maxWidth = `${Math.min(460, vp.width - left - 8)}px`;
  card.style.top = `${Math.round(Math.max(8, Math.min(at.top, vp.height - card.offsetHeight - 8)))}px`;
  return true;
}
function summaryCodePaths(p) {
  if (Array.isArray(p?.codePaths)) return [...new Set(p.codePaths.filter(Boolean))];
  const loaded = S.data?.[p?.id]?.project?.vault?.code?.map(c => c?.path).filter(Boolean);
  if (loaded?.length) return [...new Set(loaded)];
  return p?.code ? [p.code] : [];
}
function railCardFolderHTML(p) {
  const folder = (which, icon, path) => path ? `<button type="button" role="menuitem" class="rail-card-folder" data-act="project-folder" data-which="${which}" data-p="${esc(p.id)}" data-path="${esc(path)}" aria-label="${which === 'docs' ? 'Project' : 'Source'} folder ${esc(path)}">${ic(icon, 16)}<span>${esc(shortPath(path))}</span></button>` : '';
  return `${folder('docs', 'files', p.docsPath)}${summaryCodePaths(p).map(path => folder('code', 'code', path)).join('')}`;
}
function railCardAppendFolders(card, pid) {
  if (!card || RailCard.el !== card || RailCard.folders || RailCard.leave || !card.isConnected || railProjectGesture || $('#menu') || document.querySelector('dialog[open]')) return;
  const p = summaryOf(pid);
  if (!p || p.missing) return;
  const foldersHTML = railCardFolderHTML(p);
  if (!foldersHTML) return;
  RailCard.folders = true;
  const box = document.createElement('div');
  box.className = 'rail-card-folders';
  box.innerHTML = `<hr class="rail-card-sep" role="separator">${foldersHTML}`;
  card.append(box);
  railCardPlace(card, RailCard.item || RailCard.row || card);
}
function railAddCardShow(trigger) {
  const p = summaryOf(trigger.dataset.p), rail = $('#rail');
  if (!p || p.missing || !rail || !trigger.isConnected || railProjectGesture || $('#menu') || document.querySelector('dialog[open]')) { railCardHide(); return false; }
  const item = trigger.closest('.rail-item');
  RailCard.item = item || null;
  RailCard.pid = p.id;
  item?.classList?.add('is-card-open');
  const card = RailCard.el = document.createElement('div');
  card.className = 'rail-card rail-add-card';
  card.setAttribute('role', 'menu');
  card.setAttribute('aria-label', `Create in ${p.name}`);
  card.innerHTML = `<button type="button" role="menuitem" data-act="rail-add-line" data-p="${esc(p.id)}">${ic('quickNew', 16)}<span>New task</span></button>`;
  document.body.append(card);
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(card);
  if (!railCardPlace(card, item || trigger)) return false;
  if (p.docsPath || summaryCodePaths(p).length) railCardAppendFolders(card, p.id);
  return true;
}
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  if (RailCard.el && (RailCard.el.contains(e.target) || RailCard.item?.contains(e.target))) {
    clearTimeout(RailCard.leave); RailCard.leave = 0;
    return;
  }
  const trigger = !railPictureOnly && !HOSTED
    ? (e.target.closest?.('#railList .rail-project:not(.rail-shared) > .rail-item > .rail-row[data-p]:not([title])')
      || e.target.closest?.('#railList .rail-project:not(.rail-shared) > .rail-item > .rail-add[data-p]'))
    : null;
  if (trigger && !e.buttons) {
    const item = trigger.closest('.rail-item');
    if (RailCard.el && RailCard.item === item) { clearTimeout(RailCard.leave); RailCard.leave = 0; return; }
    clearTimeout(RailCard.enter); RailCard.enter = 0;
    if (Date.now() < railScrollUntil) return;
    RailCard.enter = setTimeout(() => {
      RailCard.enter = 0;
      if (!trigger.isConnected || Date.now() < railScrollUntil) return;
      railCardHide();
      RailCard.row = trigger;
      railAddCardShow(trigger);
    }, RAIL_HOVER_DELAY);
    return;
  }
  clearTimeout(RailCard.enter); RailCard.enter = 0;
  if (RailCard.el) { RailCard.leave ||= setTimeout(railCardHide, RAIL_CARD_GRACE); }
}, { passive:true });
document.documentElement.addEventListener('pointerleave', railCardHide);
['pointerdown', 'wheel', 'scroll'].forEach(t => addEventListener(t, e => {
  if (t === 'wheel' || t === 'scroll') railScrollUntil = Date.now() + RAIL_SCROLL_COOLDOWN;
  if ((RailCard.row || RailCard.enter) && !RailCard.el?.contains(e.target)) railCardHide();
}, { capture:true, passive:true }));
['blur', 'resize', 'keydown', 'penecho:page-scale-change'].forEach(t => addEventListener(t, e => { if ((RailCard.row || RailCard.enter) && (t !== 'blur' || e.target === window)) railCardHide(); }, true));
