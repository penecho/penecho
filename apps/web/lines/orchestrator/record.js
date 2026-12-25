// Its jobs, results and record.
function orchSessionCard(p, session, state) {
  const x = orchSessionLine(p, session);
  const lines = x.lines.filter(l => !l.archived).map(l => orchSessionLine(p, l));
  const settled = orchLineSettled(x, lineById(p, x.line), state);
  const showErrors = !settled && !x.running && state !== 'error';
  const childErrors = showErrors ? lines.map(l => orchChildError(l, lineById(p, l.line))) : [];
  const stoppedLines = childErrors.filter(kind => kind === 'stopped').length;
  const erroredLines = childErrors.filter(kind => kind === 'error').length;
  const childErrorBadge = stoppedLines ? `<span class="fl-state s-error">${stoppedLines} ${stoppedLines === 1 ? 'Task' : 'Tasks'} stopped</span>`
    : erroredLines ? `<span class="fl-state s-error">${erroredLines} ${erroredLines === 1 ? 'Task' : 'Tasks'} with errors</span>`
    : (showErrors && x.stoppedWork ? '<span class="fl-state s-error">Run stopped</span>' : '');
  return `<section class="orch-run${state === 'wait' ? ' waiting' : x.running ? ' running' : ''}">
    <header><div class="orch-identity">${x.unsent && x.unsentPreset === ORCH_AUTO.id ? `<span class="orch-auto-av" aria-hidden="true">${ic('spark', 13)}</span>` : av(x.agent || 'agent', 22)}<button type="button" class="orch-title" data-act="open-line" data-line="${esc(x.line)}" title="${esc(x.title)}">${x.ref ? `<code>${esc(x.ref)}</code> ` : ''}<span>${esc(x.title)}</span></button></div>
      <div class="orch-run-actions">${orchReviewScoreHTML(x)}${x.reviewForYou ? '<span class="orch-tag" title="It marks the Runs it accepts as reviewed">Marks reviewed for you</span>' : ''}${x.running ? '<i class="spin" aria-hidden="true"></i>' : ''}${childErrorBadge}${orchLineState(p, x, state)}${orchStopHTML(x)}${orchStartOrRetryHTML(x, state)}</div></header>
    ${orchActivityHTML(x)}
    ${orchAutoHTML(x)}
    ${orchRouteHTML(x)}
    ${!settled && x.why ? `<p class="orch-reason">${esc(x.why)}</p>` : ''}
    ${x.questions?.length ? `<button type="button" class="orch-ask" data-act="open-line" data-line="${esc(x.line)}">${ic('hint', 14)}<span>${esc(x.questions[0])}</span></button>` : ''}
    ${!settled && x.stoppedWork && !x.why ? `<p class="orch-reason">${esc(orchWorkLabel(x.stoppedWork))} was stopped before it reported.</p>` : ''}
    ${x.report && !x.running ? `<button type="button" class="orch-report" data-act="open-step" data-line="${esc(x.line)}" data-step="${esc(x.reportWork || '')}"><strong>${x.reportLabel ? `Earlier report · ${esc(orchWorkLabel(x.reportLabel))}` : 'Open report'} ${ic('right', 13)}</strong><span>${esc(plainOut(x.report))}</span></button>` : ''}
    ${orchMadeHTML(p, x)}
    ${lines.length ? `<div class="orch-lines">${lines.map(l => orchChildHTML(p, l)).join('')}</div>` : ''}
  </section>`;
}

const orchStatusOrder = ['wait', 'working', 'error', 'review', 'todo', 'backlog', 'ready', 'notes'];

// Jobs under way come first, and one that asks stays in its place among them.
function orchPriority(session, state, projectLines) {
  if (session.job || state === 'wait' || state === 'working' || session.lines.some(l => !l.archived && l.running)) return 0;
  if (state === 'backlog' && orchFresh.has(session.line)) return 0;
  if (!orchLineSettled(session, projectLines?.get(session.line), state) &&
    (state === 'error' || session.stoppedWork || session.lines.some(l => orchChildError(l, projectLines?.get(l.line))))) return 2;
  return ['backlog', 'review', 'todo'].includes(state) ? 3 : 4;
}
// Newest job first, by when it was handed over: nothing a running job does moves it.
const orchAskedAt = (session, line) => orchFresh.get(session.line) || session.askedAt || line?.createdAt || 0;
const orchNumber = session => Number(/(\d+)$/.exec(session.ref || '')?.[1]) || 0;
const orchByOrder = (a, b) => a.priority - b.priority || (a.priority ? 0 : b.at - a.at || orchNumber(b.session) - orchNumber(a.session));

function orchPager(page, pages, position) {
  if (pages <= 1) return '';
  const number = n => `<button type="button" data-act="orch-page" data-page="${n}" aria-label="Page ${n}" ${n === page ? 'aria-current="page"' : ''}>${n}</button>`;
  const move = (by, label, icon, disabled) => `<button type="button" data-act="orch-page" data-move="${by}" aria-label="${label} page" ${disabled ? 'disabled' : ''}>${ic(icon, 15)}</button>`;
  const visible = [...new Set([1, page - 1, page, page + 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  const numbers = visible.map((n, i) => (i && n - visible[i - 1] > 1 ? '<span aria-hidden="true">…</span>' : '') + number(n));
  return `<nav class="orch-pager" id="orchPager-${position}" aria-label="Session pages, ${position}">${move(-1, 'Previous', 'left', page === 1)}${numbers.join('')}${move(1, 'Next', 'right', page === pages)}</nav>`;
}

function orchMatchesQuery(x, query) {
  if (!query) return true;
  const matches = line => [line.title, line.ref, line.line].some(v => v && v.toLowerCase().includes(query));
  return matches(x) || x.lines.some(l => !l.archived && matches(l));
}

function orchResultsHTML(p, sessions) {
  const { query, status } = orchSessionView, term = query.trim().toLowerCase();
  const counts = new Map(), matches = [];
  const projectLines = new Map(allLines(p).map(l => [l.id, l]));
  let total = 0;
  for (const session of sessions) {
    const line = projectLines.get(session.line), state = session.job ? orchJobState(session.job) : orchStateKey(session, line), key = state === 'landed' ? 'ready' : state;
    if (!counts.has(key)) counts.set(key, 0);
    if (!orchMatchesQuery(session, term)) continue;
    total++;
    counts.set(key, counts.get(key) + 1);
    if (!status || key === status) matches.push({ session, state, priority:orchPriority(session, state, projectLines), at:orchAskedAt(session, line) });
  }
  // The server already sends the sessions that are not under way in recent-first order.
  matches.sort(orchByOrder);
  const pages = Math.max(1, Math.ceil(matches.length / ORCH_PAGE_SIZE));
  const page = orchSessionView.page = Math.min(pages, Math.max(1, orchSessionView.page));
  const start = (page - 1) * ORCH_PAGE_SIZE, rows = matches.slice(start, start + ORCH_PAGE_SIZE);
  const filter = (key, label, count) => `<button type="button" data-act="orch-status" data-status="${esc(key)}" aria-pressed="${status === key}">${esc(label)} <span>${count}</span></button>`;
  const keys = orchStatusOrder.filter(key => counts.has(key) || key === status);
  const filters = filter('', 'All', total) + keys.map(key => filter(key, STATE_TEXT[key] || key, counts.get(key) || 0)).join('');
  const range = pages > 1 ? `${start + 1}–${start + rows.length} of ${matches.length} sessions` : `${matches.length} session${matches.length === 1 ? '' : 's'}`;
  return `<div class="orch-toolbar"><div class="orch-statuses" role="group" aria-label="Filter sessions by status">${filters}</div>
    <div class="orch-results-bar"><span class="orch-range" role="status">${range}</span>${orchPager(page, pages, 'top')}</div></div>
    ${rows.length ? `<div class="orch-list">${rows.map(({ session, state }) => (session.job ? orchJobCard(session.job) : orchSessionCard(p, session, state))).join('')}</div>`
    : '<div class="orch-empty"><h3>No matching sessions</h3><button type="button" class="btn sm" data-act="orch-clear">Clear filters</button></div>'}
    ${orchPager(page, pages, 'bottom')}`;
}

function orchSessionsHTML(p, sessions = orchVisibleSessions(p)) {
  if (!sessions) return `<p class="sx-muted" role="status">${esc(ORCH.error || 'Loading sessions…')}</p>`;
  if (!sessions.length) return `<section class="orch-empty"><h2>No sessions yet</h2><p>Give your agent a goal. It can split the work across Tasks or run tasks in parallel on one Task. It uses the agent record in Statistics to choose agents, rates each Run from 1 to 5 and reports back here.</p></section>`;
  return `<div class="orch-session-head"><h2 id="orchSessionsTitle" tabindex="-1">Sessions</h2>
    <label class="orch-search">${ic('search', 16)}<input type="search" id="orchSearch" placeholder="Search sessions or Tasks" aria-label="Search sessions or Tasks by title or ID" value="${esc(orchSessionView.query)}"></label></div>
    <div id="orchResults">${orchResultsHTML(p, sessions)}</div>`;
}

function orchPaintSessions() {
  const p = project(), sessions = orchVisibleSessions(p);
  if (sessions?.length && $('#orchResults')) {
    orchPaint('orchResults', () => orchResultsHTML(p, sessions));
  } else orchPaint('orchSessions', () => orchSessionsHTML(p, sessions));
}

// ---------- Unified Agents table in Statistics (per agent, model, effort; expandable by kind of job) ----------
const ORCH_RECORD_SHOWN = 10, ORCH_RATINGS_SHOWN = 5;
function orchStatsDays() {
  return typeof periodDays === 'function' ? periodDays() : 0;
}
function orchStatsAgentFilter() {
  return typeof STATS_STATE !== 'undefined' && STATS_STATE.agent && STATS_STATE.agent !== 'all' ? STATS_STATE.agent : '';
}
function orchSyncStatsFilter(_period, _agent, reload) {
  if (S.route.view !== 'stats') return;
  if (reload) return loadOrchestrator(project(), true);
  orchPaint('statsRecord', orchRecordHTML, true);
}
const orchRecordTotals = () => ({
  works:0, running:0, good:0, bad:0, scoreSum:0, scoreW:0, ratingSum:0, ratingW:0, scored:0, rated:0,
  tokenSum:0, tokenW:0, costSum:0, costW:0, minSum:0, minW:0, findings:{}, sources:{},
});
function orchAddRecordTotals(g, r) {
  const works = r.works || 0;
  g.works += works;
  g.running += r.running || 0;
  g.good += r.good || 0;
  g.bad += r.bad || 0;
  if (Number.isFinite(r.score)) {
    const w = r.scored || 1;
    g.scoreSum += r.score * w; g.scoreW += w; g.scored += r.scored || 0;
  }
  const rowRating = Number.isFinite(r.rating) ? r.rating : Number.isFinite(r.score) ? r.score : null;
  if (rowRating != null) {
    const w = r.rated || r.scored || 1;
    g.ratingSum += rowRating * w; g.ratingW += w; g.rated += r.rated || 0;
  }
  if (r.tokensPerWork != null) {
    const w = r.tokensKnown || works || 1;
    g.tokenSum += r.tokensPerWork * w; g.tokenW += w;
  }
  if (r.costPerWork != null) {
    const w = r.costKnown || works || 1;
    const tot = r.totalCost != null ? r.totalCost : r.costPerWork * w;
    g.costSum += tot; g.costW += w;
  }
  if (r.medianMinutes > 0) {
    const w = works || 1;
    g.minSum += r.medianMinutes * w; g.minW += w;
  }
  if (r.findings && typeof r.findings === 'object') {
    for (const [k, n] of Object.entries(r.findings)) if (n > 0) g.findings[k] = (g.findings[k] || 0) + Number(n);
  }
  if (r.bySource && typeof r.bySource === 'object') {
    for (const [k, info] of Object.entries(r.bySource)) {
      if (!info || !(info.count > 0) || !Number.isFinite(info.score)) continue;
      const slot = g.sources[k] || (g.sources[k] = { sum:0, count:0 });
      slot.sum += info.score * info.count;
      slot.count += info.count;
    }
  }
}
function orchRecordSummary(g) {
  const findings = Object.fromEntries(Object.entries(g.findings || {}).filter(([, n]) => n > 0));
  const bySource = {};
  for (const [k, v] of Object.entries(g.sources || {})) {
    if (v?.count > 0) bySource[k] = { score:Math.round((v.sum / v.count) * 10) / 10, count:v.count };
  }
  return {
    works:g.works, running:g.running, good:g.good, bad:g.bad, scored:g.scored, rated:g.rated,
    score:g.scoreW ? Math.round((g.scoreSum / g.scoreW) * 10) / 10 : null,
    rating:g.ratingW ? Math.round((g.ratingSum / g.ratingW) * 10) / 10 : null,
    tokensPerWork:g.tokenW ? Math.round(g.tokenSum / g.tokenW) : null,
    costPerWork:g.costW ? Math.round((g.costSum / g.costW) * 10000) / 10000 : null,
    totalCost:g.costW ? Math.round(g.costSum * 10000) / 10000 : null,
    medianMinutes:g.minW ? Math.round((g.minSum / g.minW) * 10) / 10 : 0,
    ...(Object.keys(findings).length ? { findings } : {}),
    ...(Object.keys(bySource).length ? { bySource } : {}),
  };
}
function orchGroupRecordRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (orchKindKey(r.kind) === 'review') continue;
    const key = JSON.stringify([r.runner || '', (r.model || '').toLowerCase(), r.effort || '', r.agent || '']);
    const g = groups.get(key) || {
      key, agent:r.agent, runner:r.runner || '', model:r.model || '', effort:r.effort || '',
      savedAgents:new Set(), byKind:new Map(), ...orchRecordTotals(),
    };
    for (const name of r.savedAgents || []) g.savedAgents.add(name);
    orchAddRecordTotals(g, r);
    const kind = orchKind(r.kind);
    if (kind) {
      const k = g.byKind.get(kind) || orchRecordTotals();
      orchAddRecordTotals(k, r);
      g.byKind.set(kind, k);
    }
    groups.set(key, g);
  }
  return [...groups.values()].map(g => {
    const byKind = [...g.byKind].map(([kind, k]) => ({ kind, ...orchRecordSummary(k) }))
      .sort((a, b) => b.works - a.works || a.kind.localeCompare(b.kind));
    return {
      key:g.key, agent:g.agent, runner:g.runner, model:g.model, effort:g.effort,
      savedAgents:[...g.savedAgents].sort(), ...orchRecordSummary(g), byKind,
    };
  });
}
const ORCH_RECORD_SORTS = {
  agent:r => r.agent.toLowerCase(),
  works:r => -r.works,
  // A rating counts from 5 feedback Runs on this computer (agent-index.js MIN_RATED).
  rating:r => -((Number(r.experience?.settingN ?? r.experience?.n) || 0) >= 5 && Number.isFinite(r.experience?.score) ? r.experience.score : -1),
  time:r => r.medianMinutes || Infinity,
  tokens:r => -(r.tokensPerWork ?? -1),
  cost:r => -(r.costPerWork ?? -1),
};
function orchRecordTitleHTML(r) {
  let main = r.agent || 'Agent';
  const meta = [];
  if (r.effort && main.endsWith(` · ${r.effort} effort`)) {
    main = main.slice(0, -(r.effort.length + 10));
    meta.push(`${r.effort} effort`);
  } else {
    if (r.model && !main.includes(r.model)) meta.push(r.model);
    if (r.effort && !main.includes(r.effort)) meta.push(`${r.effort} effort`);
  }
  if (!ORCH.kind && r.byKind.length > 1) meta.push(`${r.byKind.length} kinds`);
  else if (!ORCH.kind && r.byKind.length === 1 && r.byKind[0].works === r.works) meta.push(ORCH_KIND[r.byKind[0].kind] || r.byKind[0].kind);
  return `<span><b>${esc(main)}</b>${meta.length ? `<small>${esc(meta.join(' · '))}</small>` : ''}</span>`;
}
// Your Experience Rate (method 7.0) of the row's model and effort in this period, as the Statistics page draws it (stats.js).
function orchExperienceCellHTML(r) {
  return typeof statsExperienceCellHTML === 'function' ? statsExperienceCellHTML(r.experience) : '<span class="sx-muted">—</span>';
}
function orchFindingsSummary(findings) {
  if (!findings || typeof findings !== 'object') return '';
  const labels = [['bug', 'bug', 'bugs'], ['gap', 'gap', 'gaps'], ['risk', 'risk', 'risks'], ['unverified', 'unverified', 'unverified']];
  return labels.map(([k, one, many]) => (findings[k] > 0 ? `${findings[k]} ${findings[k] === 1 ? one : many}` : '')).filter(Boolean).join(' · ');
}
function orchRecordExpandHTML(r) {
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const items = r.byKind.map(k => {
    const label = ORCH_KIND[k.kind] || k.kind;
    const src = (k.good || k.bad) ? `${k.good} good${k.bad ? ` · ${k.bad} not` : ''}` : '';
    const facts = [`${k.works} Run${k.works === 1 ? '' : 's'}`, k.medianMinutes ? `${k.medianMinutes} min` : '', showCost && k.costPerWork != null ? `${orchMoney(k.costPerWork)}/Run` : ''].filter(Boolean).join(' · ');
    const ftags = orchFindingsSummary(k.findings);
    return `<div class="sx-kind-item">
      <div class="sx-kind-top"><b>${esc(label)}</b></div>
      <small class="sx-num">${esc(facts)}${src ? ` · ${esc(src)}` : ''}${ftags ? ` · ${esc(ftags)}` : ''}</small>
    </div>`;
  }).join('');
  return `<tr class="sx-ex"><td colspan="${showCost ? 6 : 5}"><div class="sx-kind-grid">${items}</div></td></tr>`;
}
function orchRecordHTML() {
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const st = ORCH.stats, all = st?.rows || [], activeKind = orchKind(ORCH.kind);
  const kindOrder = Object.keys(ORCH_KIND);
  const kinds = [...new Set([...(ORCH.kinds || []), ...all.map(r => r.kind)].map(orchKind).filter(Boolean))]
    .sort((a, b) => kindOrder.indexOf(a) - kindOrder.indexOf(b));
  const agentFilter = orchStatsAgentFilter();
  const match = r => orchKindKey(r.kind) !== 'review' && (!activeKind || orchKind(r.kind) === activeKind) && (!agentFilter || r.runner === agentFilter);
  const seg = kinds.length > 1 || activeKind ? `<div class="seg sx-seg-sm" role="group" aria-label="Workflow step">${['', ...kinds].map(k => `<button type="button" aria-pressed="${activeKind === k}" data-act="orch-kind" data-kind="${esc(k)}">${esc(ORCH_KIND[k] || k || 'All')}</button>`).join('')}</div>` : '';
  const filtered = all.filter(match);
  const sortKey = !showCost && ORCH.recordSort === 'cost' ? 'works' : ORCH.recordSort;
  const by = ORCH_RECORD_SORTS[sortKey] || ORCH_RECORD_SORTS.works;
  const experienceOf = typeof statsExperienceLookup === 'function' && typeof project === 'function' ? statsExperienceLookup(project(ORCH.project)) : () => null;
  const grouped = orchGroupRecordRows(filtered).map(r => ({ ...r, experience:experienceOf(r.model, r.effort) })).sort((a, b) => { const x = by(a), y = by(b); return x < y ? -1 : x > y ? 1 : b.works - a.works || a.agent.localeCompare(b.agent); });
  const shown = ORCH.recordAll ? grouped : grouped.slice(0, ORCH_RECORD_SHOWN);
  const ratings = (st?.ratings || []).filter(r => match(r) && orchScore(r.score));
  const shownRatings = ORCH.ratingsAll ? ratings : ratings.slice(0, ORCH_RATINGS_SHOWN);
  const cols = [
    ['agent', 'Agent'],
    ['works', 'Runs'],
    ['rating', 'Experience Rate', '', 'Your Experience Rate for this model and effort over every step in this period, from your feedback'],
    ['time', 'Time', 'sx-wide'],
    ['tokens', 'Tokens / Run', 'sx-wide'],
    ...(showCost ? [['cost', 'Cost', '', 'Average cost per Run']] : []),
  ];
  const head = `<tr>${cols.map(([k, label, cls, tip]) => `<th class="${cls || ''}" aria-sort="${sortKey === k ? 'ascending' : 'none'}"${tip ? ` title="${esc(tip)}"` : ''}><button type="button" class="sx-th${sortKey === k ? ' on' : ''}" data-act="orch-record-sort" data-sort="${k}">${label}</button></th>`).join('')}</tr>`;
  const anyExpandable = !activeKind && shown.some(r => r.byKind.length > 1);
  const rowsHTML = shown.map(r => {
    const canExpand = !activeKind && r.byKind.length > 1;
    const open = canExpand && ORCH.recordOpen.has(r.key);
    const costCell = r.costPerWork == null
      ? '—'
      : `${orchMoney(r.costPerWork)}${r.works > 1 && r.totalCost != null ? `<small>${orchMoney(r.totalCost)} total</small>` : ''}`;
    const chev = anyExpandable ? `<span class="sx-chev" aria-hidden="true">${canExpand ? ic(open ? 'down' : 'right', 13) : ''}</span>` : '';
    const row = `<tr class="${canExpand ? `sx-ag${open ? ' open' : ''}` : ''}"${canExpand ? ` data-act="orch-record-open" data-key="${esc(r.key)}" aria-expanded="${open}"` : ''}>
      <td><span class="sx-who"${r.savedAgents.length ? ` title="${esc(r.savedAgents.join('\n'))}"` : ''}>${chev}${av(r.runner || 'agent', 22)}${orchRecordTitleHTML(r)}</span></td>
      <td class="sx-num">${r.works}${r.running ? `<small>${r.running} working</small>` : ''}</td>
      <td class="sx-num">${orchExperienceCellHTML(r)}</td>
      <td class="sx-num sx-wide">${r.medianMinutes ? `${r.medianMinutes} min` : '—'}</td>
      <td class="sx-num sx-wide">${orchTokens(r.tokensPerWork)}</td>${showCost ? `
      <td class="sx-num">${costCell}</td>` : ''}</tr>`;
    return open ? `${row}${orchRecordExpandHTML(r)}` : row;
  }).join('');
  const moreAgents = grouped.length > ORCH_RECORD_SHOWN ? `<button type="button" class="sx-showall" data-act="orch-record-all">${ORCH.recordAll ? 'Show fewer' : `Show all ${grouped.length} agents`}</button>` : '';
  const body = !st ? `<p class="sx-muted" role="status">${esc(ORCH.error || 'Loading agents…')}</p>` : grouped.length ? `<div class="sx-scroll"><table class="sx-table orch-table">${head}${rowsHTML}</table></div>${moreAgents}` : '<p class="sx-muted">No Runs yet.</p>';
  const moreRatings = ratings.length > ORCH_RATINGS_SHOWN ? `<button type="button" class="sx-showall" data-act="orch-ratings-all">${ORCH.ratingsAll ? 'Show fewer' : `Show all ${ratings.length}`}</button>` : '';
  const recent = ratings.length ? `<div class="sx-orch-ratings"><div class="sx-orch-ratings-hd"><h3>Review notes <em class="sx-muted sx-num">${ratings.length}</em></h3>${moreRatings}</div><div class="sx-orch-ratings-list">${shownRatings.map(r => orchRatingHTML(r, r.line,
    [ORCH_KIND[orchKind(r.kind)], r.title || r.line, orchWorkLabel(r.label, r.work)].filter(Boolean).join(' · '))).join('')}</div></div>` : '';
  return `<section class="sx-card sx-agents"><header class="sx-hd"><div><p class="sx-eyebrow">${esc((typeof project === 'function' && project(ORCH.project)?.name) || 'This project')} only</p><h2>Agent record</h2><p class="sx-muted">Per agent, model and effort · Experience Rate, time and tokens</p></div>${seg}</header>${body}${recent}</section>`;
}

// ---------- Agents sidebar: "Who did the work" card from Statistics (PE-706, PE-771) ----------
function orchAgentsHTML(p = project()) {
  const hide = `<button type="button" class="icon-btn orch-agents-hide" data-act="orch-agents-toggle" aria-controls="orchAgentsPanel" aria-expanded="true" title="Hide the agents panel" aria-label="Hide the agents panel">${ic('x', 16)}</button>`;
  const empty = 'No Runs yet. Each agent appears here once it has one.';
  if (typeof projectAgentShareHTML === 'function') {
    return projectAgentShareHTML(p, { period:'all', className:'orch-agents', titleId:'orchAgentsTitle', action:hide, empty });
  }
  return `<section class="sx-card sx-share orch-agents"><header class="sx-hd"><div><p class="sx-eyebrow">${esc(p?.name || 'This project')} · Agents</p><h2 id="orchAgentsTitle">Who did the work</h2></div>${hide}</header><p class="sx-muted">${empty}</p></section>`;
}

// ---------- Looking prices up with an agent; the list itself is prices.js ----------
function orchLookupHTML() {
  const active = ORCH.stats?.activePriceLookup;
  if (active?.line) {
    return `<span>${active.status === 'waiting' ? 'Needs you' : 'Looking up…'}</span> <button type="button" class="btn sm" data-act="open-line" data-line="${esc(active.line)}" aria-label="Open price lookup">Open</button>`;
  }
  if (!orchPresets().length) return '';
  const needsRestart = ORCH.stats && active === undefined;
  const busy = ORCH.draft.priceSending || active?.status === 'starting';
  const label = busy ? 'Starting…' : !ORCH.stats ? 'Loading…' : 'Look up with AI';
  return `<button type="button" class="btn sm" data-act="orch-prices-ai" title="Ask your agent to look up current model prices" ${busy || !ORCH.stats || needsRestart ? 'disabled' : ''}>${busy ? '<i class="spin" aria-hidden="true"></i>' : ic('spark', 14)}${label}</button>${needsRestart ? '<span>Restart PenEcho to enable lookup.</span>' : ''}`;
}

// ---------- What the orchestrator can do ----------
function orchToolsHTML() {
  const tools = ORCH.data?.tools || [];
  if (!tools.length) return '';
  return `<details class="orch-fns"><summary>What it can do</summary><table class="sx-table">${tools.filter(t => t.do !== 'help').map(t => `<tr><td><code>${esc(t.do)}</code></td><td class="sx-muted">${esc(t.args)}</td><td>${esc(t.does)}</td></tr>`).join('')}</table></details>`;
}

// ---------- Loading and drawing ----------
const orchHidden = () => typeof document !== 'undefined' && document.hidden;
const ORCH_STALE_MS = 30000;
function clearOrchestratorTimeout(request) {
  if (request?.timeout && typeof clearTimeout === 'function') { clearTimeout(request.timeout); request.timeout = 0; }
}
function armOrchestratorTimeout(request, p, delay = ORCH_STALE_MS) {
  if (!request || request.timeout || typeof setTimeout !== 'function') return;
  request.timeout = setTimeout(() => {
    request.timeout = 0;
    if (ORCH.loading !== request) return;
    ORCH.loading = false;
    request.abort?.abort();
    if (!orchHidden() && S.route.view === request.view && project()?.id === p.id) loadOrchestrator(p, false);
  }, Math.max(1, delay));
}
function pauseOrchestrator() {
  if (ORCH.timer && typeof clearTimeout === 'function') { clearTimeout(ORCH.timer); ORCH.timer = 0; }
  clearOrchestratorTimeout(ORCH.loading);
}
function orchStatsKey(p, kind = ORCH.kind, days = orchStatsDays()) {
  return p ? `${p.id}|${p.rev ?? ''}|${kind || ''}|${days || 0}` : '';
}
