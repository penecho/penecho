// Statistics on the first page, and keeping the page current.
function homeStatisticsHTML(p, { data, error = false, now = Date.now() } = {}) {
  if (HOSTED || !allLines(p).length) return '';
  const period = homeStatPeriod(p), folded = Boolean(homeChoice(p).statFolded);
  const entry = HOME_STAT.get(p.id);
  if (entry?.unavailable) return '';
  const full = data?.periods ? data : entry?.data;
  const periodData = data?.periods ? data.periods[period] : (data || entry?.data?.periods?.[period]);
  const configuredRoles = full?.configuredRoles || {};
  error ||= Boolean(entry?.error);
  const ui = homeUiState(p), ref = data || full;
  const uiKey = JSON.stringify([p.id, period, folded, error, { ...ui, openJobs:[...ui.openJobs] }, Math.floor(now / 60000)]);
  const cached = ref && homeStatMarkup.get(ref);
  if (cached?.key === uiKey && cached.roles === full?.configuredRoles) return cached.html;
  const periods = HOME_STAT_PERIODS.map(([n, label]) => `<button type="button" data-act="home-stat-period" data-period="${n}" aria-pressed="${n === period}">${label}</button>`).join('');
  const warning = error ? `<p class="home-stat-notice" role="status">${periodData ? 'Showing saved figures. Refresh failed.' : 'Statistics could not be loaded.'} <button type="button" data-act="home-stat-retry">Try again</button></p>` : '';
  const body = !periodData
    ? (error ? '' : '<div class="home-stat-loading" role="status"><p class="home-stat-quiet">Loading statistics…</p><div class="home-stat-sk" aria-hidden="true"><i></i><i></i><i></i></div></div>')
    : (() => {
      return homeWorkflowHelpHTML(periodData.workflowHelp, ui, period, now)
        + homeModelsHTML(periodData.modelsByRole, configuredRoles, ui, period);
    })();
  const html = `<section class="home-statistics" aria-label="Statistics">
    <header class="home-stat-head"><h2><button type="button" data-act="home-stat-fold" aria-expanded="${!folded}" aria-controls="homeStatBody">Workflows &amp; model performance${ic(folded ? 'right' : 'down', 15)}</button></h2>
    ${folded ? '' : `<div class="home-stat-period" role="group" aria-label="Period">${periods}</div>`}</header>
    <div id="homeStatBody"${folded ? ' hidden' : ''}>${folded ? '' : warning + body}</div>
  </section>`;
  if (ref && typeof ref === 'object') homeStatMarkup.set(ref, { key:uiKey, roles:full?.configuredRoles, html });
  return html;
}
function paintHomeStatistics(p, { background = false } = {}) {
  const el = $('#hmStatistics');
  if (!el) return;
  if (background && typeof window !== 'undefined' && typeof window.getSelection === 'function') {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) {
      const anchor = sel.anchorNode, focus = sel.focusNode;
      if ((anchor && el.contains(anchor)) || (focus && el.contains(focus))) return;
    }
  }
  const html = homeStatisticsHTML(p);
  if (el.dataset.h === html) return;
  const held = el.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
  el.innerHTML = el.dataset.h = html;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el);
  if (held?.act) {
    const next = $$('[data-act]', el).find(button => Object.entries(held).every(([key, value]) => key === 'label' || button.dataset[key] === value));
    (next || $('[data-act="home-stat-fold"]', el))?.focus({ preventScroll:true });
  }
}
function loadHomeStatistics(p, force = false) {
  if (HOSTED || !$('#hmStatistics') || homeChoice(p).statFolded || document.hidden || !allLines(p).length) return;
  const kept = HOME_STAT.get(p.id);
  const now = Date.now();
  if (kept?.pending || kept?.unavailable || (!force && kept && now - kept.at < (kept.rev === p.rev && !kept.error ? 60000 : 10000))) return;
  const entry = { data:kept?.data, pending:true, rev:p.rev, at:now, error:false };
  HOME_STAT.set(p.id, entry);
  api(`${pathFor(p.id)}/home-statistics`).then(data => {
    entry.data = data;
    entry.error = false;
  }).catch(error => {
    if (error.status === 404) entry.unavailable = true;
    else entry.error = true;
  }).finally(() => {
    entry.pending = false;
    const current = project();
    if (current?.id === p.id) {
      if (entry.data?.visits && typeof syncLineVisits === 'function' && syncLineVisits(current, entry.data.visits)) {
        paintHomeRecent(current);
      }
      paintHomeStatistics(current, { background:true });
    }
  });
}
ACT['home-stat-fold'] = () => {
  const p = project();
  setHomeChoice(p, { statFolded:!homeChoice(p).statFolded });
  paintHomeStatistics(p);
  loadHomeStatistics(p);
};
ACT['home-stat-period'] = el => {
  const p = project();
  const ui = homeUiState(p);
  ui.showAllModels = false;
  ui.showAllJobs = false;
  ui.showCollecting = false;
  setHomeChoice(p, { statPeriod:Number(el.dataset.period) });
  paintHomeStatistics(p);
};
ACT['home-stat-retry'] = () => loadHomeStatistics(project(), true);
ACT['home-stat-workflow'] = el => openWorkflows(el.dataset.id, { tab:'yours' });
ACT['home-wf-cat'] = el => {
  const p = project(), ui = homeUiState(p), val = el.dataset.val || '';
  ui.filterCat = ui.filterCat === val ? '' : val;
  paintHomeStatistics(p);
};
ACT['home-wf-source-tab'] = el => {
  const p = project(), ui = homeUiState(p);
  ui.sourceTab = el.dataset.val === 'workflows' ? 'workflows' : 'challengers';
  ui.filterSource = '';
  paintHomeStatistics(p);
};
ACT['home-wf-source'] = el => {
  const p = project(), ui = homeUiState(p), val = el.dataset.val || '';
  ui.filterSource = ui.filterSource === val ? '' : val;
  paintHomeStatistics(p);
};
ACT['home-wf-clear'] = () => {
  const p = project(), ui = homeUiState(p);
  ui.filterCat = '';
  ui.filterSource = '';
  paintHomeStatistics(p);
};
ACT['home-wf-job'] = el => {
  const p = project(), ui = homeUiState(p), id = el.dataset.id || '';
  if (!id) return;
  if (ui.openJobs.has(id)) ui.openJobs.delete(id);
  else ui.openJobs.add(id);
  paintHomeStatistics(p);
};
ACT['home-wf-more'] = () => {
  const p = project(), ui = homeUiState(p);
  ui.showAllJobs = !ui.showAllJobs;
  paintHomeStatistics(p);
};
ACT['home-mod-role'] = el => {
  const p = project(), ui = homeUiState(p);
  ui.role = el.dataset.val || 'All roles';
  ui.showAllModels = false;
  ui.showCollecting = false;
  paintHomeStatistics(p);
};
ACT['home-mod-sort'] = el => {
  const p = project(), ui = homeUiState(p), val = el.dataset.val || '';
  if (ui.role === 'Review') ui.reviewSort = val;
  else ui.sort = val;
  paintHomeStatistics(p);
};
ACT['home-mod-more'] = () => {
  const p = project(), ui = homeUiState(p);
  ui.showAllModels = !ui.showAllModels;
  paintHomeStatistics(p);
};
ACT['home-mod-collecting'] = () => {
  const p = project(), ui = homeUiState(p);
  ui.showCollecting = !ui.showCollecting;
  paintHomeStatistics(p);
};

// Refreshed without touching the box or the list, so typing and the pointer's place survive.
function refreshDesk({ initial = false } = {}) {
  const p = project(), week = $('#hmWeek'); if (!p || !week) return;
  const paint = (el, html) => { if (el && el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; } };
  const active = document.activeElement;
  const focus = week.contains(active) && active.dataset.act ? { ...active.dataset } : null;
  const apHost = $('#hmAutopilot');
  if (apHost) {
    paintAutopilotHome(p);
    if (typeof loadAutopilotSummary === 'function') loadAutopilotSummary(p);
  }
  const tokens = $('#hmTokens');
  if (tokens) paint(tokens, tokenProjectHTML(p));
  if (tokens) tokens.parentElement.hidden = !tokens.dataset.h;
  // homeHTML already included these sections in the initial page.
  if (!initial) {
    paintHomeRecent(p);
    paintHomeStatistics(p, { background:true });
  }
  loadHomeStatistics(p);
  // The project's Topics stand where the week's words were (PE-428).
  paint(week, topicsCardHTML(p));
  observeTopicRows(week.querySelector('#topicTiles'));
  seeChangedTiles(p);
  nodeTipFollow();
  if (focus && !active.isConnected) {
    const next = $$('[data-act]', week).find(el => Object.entries(focus).every(([k, v]) => el.dataset[k] === v) && el.getClientRects().length);
    next?.focus({ preventScroll:true });
  }
  paintNeeds(p);
  if (!initial) paint($('#lineWarnings'), lineWarningsHTML(p));
}

ACT['peek-line'] = el => go({ view:'line', line:el.dataset.line }, { from:el });

// Token evidence is calculated from saved counters by PenEcho. This view makes no model requests.
const tokenNumber = n => n == null ? 'Not reported' : new Intl.NumberFormat().format(n);
const tokenShort = n => n == null ? 'Not measured' : Math.abs(n) >= 1e6 ? `${+(Math.abs(n)/1e6).toFixed(2)}M` : Math.abs(n) >= 1000 ? `${+(Math.abs(n)/1000).toFixed(1)}k` : String(Math.abs(n));
const tokenSaved = n => n > 0 ? `≈ ${tokenShort(n)} tokens saved` : '';
// Every agent's input count already includes its cache reads, so this is the share of input served from the cache. Rounded down, so it never shows 100% when some input was new.
const tokenCachePct = t => t?.inputTokens > 0 && t.cacheReadInputTokens != null ? `${Math.floor(1000 * t.cacheReadInputTokens / t.inputTokens) / 10}%` : '';
// Input the model had not cached, as Codex and Claude Code show it first. Null when the agent did not say what came from the cache.
const tokenNewIn = t => t?.inputTokens == null || t.cacheReadInputTokens == null ? null : Math.max(0, t.inputTokens - t.cacheReadInputTokens);
const tokenInWords = t => tokenNewIn(t) == null ? `${tokenShort(t.inputTokens)} tokens in` : `${tokenShort(tokenNewIn(t))} new in${t.cacheReadInputTokens ? ` · ${tokenShort(t.cacheReadInputTokens)} from cache` : ''}`;
// Saving against resuming, as whole percents: cost is every kind of token weighed by its list price, cache hits and writes included.
const tokenPct = n => `${Math.round(Math.abs(n))}%`;
const tokenSavedPct = x => x?.costPercent == null ? '' : x.costPercent > 0 ? `≈ ${tokenPct(x.costPercent)} less cost` : `≈ ${tokenPct(x.costPercent)} more cost`;
const tokenFewer = x => x?.tokensPercent == null ? '' : x.tokensPercent >= 0 ? `${tokenPct(x.tokensPercent)} fewer tokens` : `${tokenPct(x.tokensPercent)} more tokens`;
// The same, with how many tokens that is: "≈ 146M fewer tokens (45%)".
const tokenFewerCount = x => { const d = x?.resumed?.tokensIn - x?.fresh?.tokensIn; return x?.tokensPercent == null || !Number.isFinite(d) ? tokenFewer(x) : `≈ ${tokenBrief(d)} ${d >= 0 ? 'fewer' : 'more'} tokens (${tokenPct(x.tokensPercent)})`; };
// How long the earlier conversation sat unused before this Work: "12 min", "9 h 22 min", "2 days".
const tokenIdle = m => m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.round(m / 1440)} days`;
const tokenCacheWords = k => k.cache === 'model' ? 'cache lost when the model changed' : k.cache === 'warm' ? `cache still warm after ${tokenIdle(k.idleMinutes)}` : k.cache === 'unknown' ? `cache counted as still warm after ${k.idleMinutes == null ? 'an unknown pause' : tokenIdle(k.idleMinutes)}` : `cache expired after ${k.idleMinutes == null ? 'an unknown pause' : tokenIdle(k.idleMinutes)}`;
// Shown only when there is something measured. A Work with no usage on record shows nothing, not an error.
// The line itself opens its Details (PE-478), so it carries no Details link.
function tokenWorkHTML(s, line = S.route.line) {
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const t = s.tokens, c = t?.startup;
  if (!t || t.inputTokens == null) return '';
  if (!showCost) return `<p class="token-work quiet is-static" aria-label="Tokens for this Run"><span>${esc(tokenInWords(t))} · ${esc(tokenShort(t.outputTokens ?? 0))} out</span></p>`;
  const k = c?.status === 'compared' ? c.cost : null;
  const tok = (cls, label, inner) => `<button type="button" class="token-work ${cls}" data-act="token-proof" data-line="${esc(line)}" data-step="${esc(s.id)}" aria-label="${label}: details" title="Token details">${inner}</button>`;
  if (k?.costPercent != null)
    return tok(k.costPercent > 0 ? 'saved' : 'quiet', 'Token savings for this Run', `<strong>${esc(tokenSavedPct(k))} · ${esc(tokenFewerCount(k))}</strong><span>than resuming the ${esc(tokenShort(c.baseline.input))} conversation, ${esc(tokenCacheWords(k))}</span>`);
  if (c?.status === 'compared' && c.difference > 0)
    return tok('saved', 'Token savings for this Run', `<strong>${esc(tokenSaved(c.taskEstimate ?? c.difference))}</strong><span>Started with ${esc(tokenShort(c.first.input))} instead of ${esc(tokenShort(c.baseline.input))}${c.percent ? ` (−${c.percent}%)` : ''}</span>`);
  if (c?.status === 'compared') return tok('quiet', 'Tokens for this Run', `<span>Started with ${esc(tokenShort(c.first.input))} tokens, ${esc(tokenShort(c.difference))} more than continuing</span>`);
  return tok('quiet', 'Tokens for this Run', `<span>${esc(tokenInWords(t))} · ${esc(tokenShort(t.outputTokens ?? 0))} out</span>`);
}
// What an Orchestrator review used, in the same words as a Work's. A review is no fresh start, so there is no saving to compare.
// With its station's own record it opens the token details as a Work's line does; a review only described in its detail file shows the words alone.
function tokenReviewHTML(s, info, line = S.route.line) {
  const t = s?.tokens?.inputTokens != null ? s.tokens : info?.tokens;
  if (t?.inputTokens == null) return '';
  const inner = `<span>${esc(tokenInWords(t))} · ${esc(tokenShort(t.outputTokens ?? 0))} out</span>`;
  if (t !== s?.tokens || !line) return `<p class="token-work quiet is-static" aria-label="Tokens for this review">${inner}</p>`;
  return `<button type="button" class="token-work quiet" data-act="token-proof" data-line="${esc(line)}" data-step="${esc(s.id)}" aria-label="Tokens for this review: details" title="Token details">${inner}</button>`;
}
function tokenLineHTML(l) {
  if (!(typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST)) return '';
  const t = l.tokens, k = t?.cost, starts = `${t?.compared} fresh start${t?.compared === 1 ? '' : 's'}`;
  if (k?.costPercent != null)
    return `<div class="token-line${k.costPercent > 0 ? '' : ' more'}" aria-label="Token savings for this Task"><strong>${esc(tokenSavedPct(k))} on this Task</strong><span>${esc(tokenFewerCount(k))} · ${esc(starts)}</span><button type="button" class="link" data-act="token-proof" data-line="${esc(l.id)}">Details</button></div>`;
  if (!(t?.taskEstimate > 0)) return '';
  return `<div class="token-line" aria-label="Token savings for this Task"><strong>${esc(tokenSaved(t.taskEstimate))} on this Task</strong><span>${esc(starts)}</span><button type="button" class="link" data-act="token-proof" data-line="${esc(l.id)}">Details</button></div>`;
}
// The same totals as the server's costTotals, for the chosen period.
function tokenCostTotals(starts) {
  const rows = starts.map(x=>x.cost).filter(Boolean);
  if (!rows.length) return null;
  const sum = (side, key) => rows.reduce((n,r)=>n+r[side][key],0), share = (a,b) => b > 0 ? Math.round(1000*(b-a)/b)/10 : null;
  // Dollars when every Work's price is saved: Works of models priced apart only add up as money.
  const priced = rows.every(r => r.fresh.usd != null && r.resumed.usd != null), money = side => Math.round(sum(side, 'usd') * 1e4) / 1e4;
  return { works:rows.length, fresh:{ tokensIn:sum('fresh','tokensIn'), cost:sum('fresh','cost'), ...(priced ? { usd:money('fresh') } : {}) }, resumed:{ tokensIn:sum('resumed','tokensIn'), cost:sum('resumed','cost'), ...(priced ? { usd:money('resumed') } : {}) },
    tokensPercent:share(sum('fresh','tokensIn'),sum('resumed','tokensIn')), costPercent:priced ? share(money('fresh'), money('resumed')) : share(sum('fresh','cost'),sum('resumed','cost')) };
}
const tokenPeriods = new WeakMap();
