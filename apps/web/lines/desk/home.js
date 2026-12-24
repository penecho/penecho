// Workflows and models on the first page.
const HOME_STAT = new Map();
const HOME_UI = new Map();
const homeStatPeriod = p => HOME_STAT_PERIODS.find(([n]) => n === Number(homeChoice(p).statPeriod))?.[0] || 7;
const homeStatNumber = n => new Intl.NumberFormat().format(Number(n) || 0);
function homeUiState(p) {
  const id = p?.id || '_';
  let st = HOME_UI.get(id);
  if (!st) {
    st = {
      sourceTab:'challengers',
      filterCat:'',
      filterSource:'',
      openJobs:new Set(),
      showAllJobs:false,
      role:'All roles',
      sort:'score',
      reviewSort:'checks',
      showAllModels:false,
      showCollecting:false,
    };
    HOME_UI.set(id, st);
  }
  return st;
}
function homeWorkflowHelpHTML(wf, ui, period, now) {
  const allJobs = Array.isArray(wf?.recentJobs) ? wf.recentJobs : [];
  if (!wf || (!wf.checked && !allJobs.length)) {
    return `<section class="home-wf-sec" aria-label="How workflows helped">
      <div class="home-sec-head"><div class="home-sec-head-left"><h3>How workflows helped</h3></div></div>
      <p class="home-stat-quiet">No workflow checks ran in the last ${period} days.</p>
    </section>`;
  }
  const seriousJobs = Number(wf.seriousJobs) || 0;
  const fixedJobs = Number(wf.fixedJobs) || 0;
  const fixPct = seriousJobs > 0 ? `${Math.round(100 * fixedJobs / seriousJobs)}%` : '—';
  const fixSub = seriousJobs > 0 ? `Auto-fixed (${fixedJobs}/${seriousJobs})` : 'Auto-fixed';

  const activeCats = (Array.isArray(wf.categories) ? wf.categories : []).filter(c => c && (Number(c.jobs) || 0) > 0);
  const maxCatSev = Math.max(0, ...activeCats.map(c => (Number(c.p0) || 0) + (Number(c.p1) || 0)));
  const maxCatScale = maxCatSev > 0 ? maxCatSev : Math.max(1, ...activeCats.map(c => Number(c.jobs) || 0));

  const rawSources = ui.sourceTab === 'workflows'
    ? (Array.isArray(wf.workflows) ? wf.workflows : [])
    : (Array.isArray(wf.challengers) ? wf.challengers : []);
  const activeSources = rawSources.filter(s => s && (Number(s.jobs) || 0) > 0);
  const maxSrcSev = Math.max(0, ...activeSources.map(s => (Number(s.p0) || 0) + (Number(s.p1) || 0)));
  const maxSrcScale = maxSrcSev > 0 ? maxSrcSev : Math.max(1, ...activeSources.map(s => Number(s.jobs) || 0));

  const matchingJobs = allJobs.filter(j => {
    if (ui.filterCat && j.categoryId !== ui.filterCat) return false;
    if (ui.filterSource) {
      if (ui.sourceTab === 'challengers') {
        if (!(Array.isArray(j.challengerIds) && j.challengerIds.includes(ui.filterSource))) return false;
      } else if (j.workflowId !== ui.filterSource) {
        return false;
      }
    }
    return true;
  });

  const filtered = Boolean(ui.filterCat || ui.filterSource);
  const isSeriousJob = j => Boolean(j.serious || (Number(j.p0) || 0) > 0 || (Number(j.p1) || 0) > 0);
  const orderedJobs = filtered
    ? matchingJobs
    : [...matchingJobs.filter(isSeriousJob), ...matchingJobs.filter(j => !isSeriousJob(j))];
  const visibleJobs = (filtered || ui.showAllJobs) ? orderedJobs : orderedJobs.slice(0, 6);

  const filterNames = [];
  if (ui.filterCat) {
    const cat = (wf.categories || []).find(c => c.id === ui.filterCat);
    filterNames.push(cat?.name || ui.filterCat);
  }
  if (ui.filterSource) {
    const src = rawSources.find(s => s.id === ui.filterSource);
    filterNames.push(src?.name || ui.filterSource);
  }
  const filterChip = filtered
    ? `<span class="home-active-filter"><span>${esc(filterNames.join(' · '))}</span><button type="button" data-act="home-wf-clear">Clear</button></span>`
    : '<span class="home-sec-sub">Click a category, challenger, or job to inspect findings</span>';

  const catRows = activeCats.length
    ? activeCats.map(c => {
      const p0 = Number(c.p0) || 0, p1 = Number(c.p1) || 0, jobs = Number(c.jobs) || 0;
      let p0w = p0 > 0 ? Math.max(4, Math.round((p0 / maxCatScale) * 100)) : 0;
      let p1w = p1 > 0 ? Math.max(4, Math.round((p1 / maxCatScale) * 100)) : 0;
      if (p0w + p1w > 100) p1w = Math.max(0, 100 - p0w);
      const bar = (p0 || p1)
        ? `${p0w ? `<i class="b-p0" style="width:${p0w}%"></i>` : ''}${p1w ? `<i class="b-p1" style="width:${p1w}%"></i>` : ''}`
        : `<i class="b-ac" style="width:${Math.max(4, Math.round((jobs / maxCatScale) * 100))}%"></i>`;
      const meta = (p0 || p1)
        ? `${p0 ? `<span class="home-sev-p0">${homeStatNumber(p0)} P0</span>${p1 ? ' · ' : ''}` : ''}${p1 ? `<b>${homeStatNumber(p1)} P1</b>` : ''}`
        : `${homeStatNumber(jobs)} checked`;
      return `<button type="button" class="home-cat-row" data-act="home-wf-cat" data-val="${esc(c.id)}" aria-pressed="${ui.filterCat === c.id}">
        <span class="home-cat-name">${esc(c.name)}</span>
        <span class="home-cat-bar" aria-hidden="true">${bar}</span>
        <span class="home-cat-meta">${meta}</span>
      </button>`;
    }).join('')
    : '<p class="home-stat-quiet">None yet</p>';

  const sourceRows = activeSources.length
    ? activeSources.map(s => {
      const p0 = Number(s.p0) || 0, p1 = Number(s.p1) || 0, fixed = Number(s.fixed) || 0, jobs = Number(s.jobs) || 0;
      const tot = p0 + p1;
      const w = tot > 0
        ? Math.max(6, Math.round((tot / maxSrcScale) * 100))
        : (maxSrcSev === 0 ? Math.max(6, Math.round((jobs / maxSrcScale) * 100)) : 0);
      const meta = tot > 0
        ? `<b>${homeStatNumber(tot)}</b> P0/P1 · ${homeStatNumber(fixed)} fixed`
        : `${homeStatNumber(jobs)} checked · 0 P0/P1`;
      return `<button type="button" class="home-cat-row" data-act="home-wf-source" data-val="${esc(s.id)}" aria-pressed="${ui.filterSource === s.id}">
        <span class="home-cat-name">${esc(s.name)}</span>
        <span class="home-cat-bar" aria-hidden="true">${w ? `<i class="b-ac" style="width:${w}%"></i>` : ''}</span>
        <span class="home-cat-meta">${meta}</span>
      </button>`;
    }).join('')
    : '<p class="home-stat-quiet">None yet</p>';

  const jobStatusMeta = j => {
    const st = j.status || (j.fixed ? 'fixed' : j.open ? 'open' : ((Number(j.p0) || 0) + (Number(j.p1) || 0) > 0 ? 'open' : 'clean'));
    if (st === 'fixed') return { cls:'is-fixed', icon:ic('check', 11), label:'Auto-fixed' };
    if (st === 'declined') return { cls:'is-clean', icon:ic('minus', 11), label:'Declined' };
    if (st === 'open') return { cls:'is-open', icon:'!', label:'Needs manual fix' };
    if (st === 'in_progress') return { cls:'is-progress', icon:'<i class="spin" aria-hidden="true"></i>', label:'Fix in progress' };
    return { cls:'is-clean', icon:ic('check', 11), label:'No P0/P1' };
  };

  const jobsList = visibleJobs.length
    ? `<div class="home-track-feed">${visibleJobs.map(j => {
      const open = ui.openJobs.has(j.id);
      const st = jobStatusMeta(j);
      const sevParts = [];
      if (Number(j.p0) > 0) sevParts.push(`<span class="home-sev-p0">${homeStatNumber(j.p0)} P0</span>`);
      if (Number(j.p1) > 0) sevParts.push(`<span class="home-sev-p1">${homeStatNumber(j.p1)} P1</span>`);
      if (Number(j.p2) > 0) sevParts.push(`<span>${homeStatNumber(j.p2)} P2</span>`);
      if (Number(j.p3) > 0) sevParts.push(`<span>${homeStatNumber(j.p3)} P3</span>`);
      const sourceText = j.challengerName && j.workflowName
        ? `${trWords(j.challengerName)} (${trWords(j.workflowName)})`
        : trWords(j.challengerName || j.workflowName || '');
      const subParts = [
        sevParts.length ? `<span>${sevParts.join(' · ')}</span>` : '',
        j.categoryName ? `<span>${esc(j.categoryName)}</span>` : '',
        sourceText ? `<span>${esc(sourceText)}</span>` : '',
      ].filter(Boolean).join('<span class="home-tn-sep" aria-hidden="true">·</span>');
      const findings = Array.isArray(j.findings) ? j.findings : [];
      const findingsHTML = open ? `<div class="home-tn-findings">
        ${findings.length
          ? findings.map(f => {
            const sev = String(f.sev || 'P2').toUpperCase();
            return `<p data-no-i18n><span class="home-f-tag is-${esc(sev.toLowerCase())}">[${esc(sev)}]</span>${esc(f.text)}</p>`;
          }).join('')
          : '<p class="home-stat-quiet">Checked with no finding text saved.</p>'}
        <div class="home-tn-foot"><span>Checked by ${esc(j.reviewer || 'Reviewer')}</span> · <button type="button" class="home-quiet-link" data-act="open-line" data-line="${esc(j.slug)}">Open Task</button></div>
      </div>` : '';
      return `<article class="home-tn">
        <span class="home-tn-mark ${st.cls}" title="${esc(st.label)}" aria-hidden="true">${st.icon}</span>
        <button type="button" class="home-tn-btn" data-act="home-wf-job" data-id="${esc(j.id)}" aria-expanded="${open}">
          <span class="home-tn-title" data-no-i18n>${esc(j.title || j.slug)}</span>
          <span class="home-tn-state">${esc(st.label)}</span>
          ${j.at ? `<time class="home-tn-when" data-t="${j.at}">${esc(recentAgo(j.at, now))}</time>` : ''}
          <span class="home-tn-sub">${subParts}</span>
        </button>
        ${findingsHTML}
      </article>`;
    }).join('')}</div>${!filtered && orderedJobs.length > 6 ? `<div class="home-jobs-foot"><button type="button" class="home-quiet-link" data-act="home-wf-more" aria-expanded="${ui.showAllJobs}">${ui.showAllJobs ? 'Show fewer' : `Show all ${orderedJobs.length} checked jobs`}</button></div>` : ''}`
    : '<div class="home-wf-empty"><p class="home-stat-quiet">No checked jobs match this filter.</p><button type="button" class="home-quiet-link" data-act="home-wf-clear">Reset filter</button></div>';

  const note = wf.firstVerdictAt
    ? `<span class="home-wf-note">Structured P0/P1 verdicts since ${esc(trWords(dayWhen(wf.firstVerdictAt)))}</span>`
    : '';

  return `<section class="home-wf-sec" aria-label="How workflows helped">
    <div class="home-sec-head"><div class="home-sec-head-left"><h3>How workflows helped</h3>${note}</div></div>
    <div class="home-wf-split">
      <div>
        <div class="home-wf-kpis">
          <div class="home-wf-kpi"><strong>${homeStatNumber(wf.checked || 0)}</strong><span>Results checked</span></div>
          <div class="home-wf-kpi is-p0"><strong>${homeStatNumber(wf.p0 || 0)}</strong><span>P0 caught</span></div>
          <div class="home-wf-kpi is-p1"><strong>${homeStatNumber(wf.p1 || 0)}</strong><span>P1 caught</span></div>
          <div class="home-wf-kpi is-fix"><strong>${esc(fixPct)}</strong><span>${esc(fixSub)}</span></div>
        </div>
        <div class="home-ledger-block">
          <div class="home-ledger-subhead">
            <h4>Issues found by type</h4>
            <span class="home-sec-sub">${homeStatNumber(wf.p2 || 0)} P2 · ${homeStatNumber(wf.p3 || 0)} P3</span>
          </div>
          <div class="home-cat-list">${catRows}</div>
        </div>
        <div class="home-ledger-block">
          <div class="home-ledger-subhead">
            <h4>Caught by</h4>
            <div class="home-seg-inline" role="group" aria-label="Caught by">
              <button type="button" data-act="home-wf-source-tab" data-val="challengers" aria-pressed="${ui.sourceTab === 'challengers'}">Challengers</button>
              <button type="button" data-act="home-wf-source-tab" data-val="workflows" aria-pressed="${ui.sourceTab === 'workflows'}">Workflows</button>
            </div>
          </div>
          <div class="home-cat-list">${sourceRows}</div>
        </div>
      </div>
      <div>
        <div class="home-jobs-head">
          <h4>Recent checked jobs (${matchingJobs.length})</h4>
          ${filterChip}
        </div>
        ${jobsList}
      </div>
    </div>
  </section>`;
}
function homeModelsHTML(byRole, configuredRoles, ui, period) {
  const safeByRole = byRole && typeof byRole === 'object' ? byRole : {};
  const hasAny = HOME_MOD_ROLES.some(r => Array.isArray(safeByRole[r]) && safeByRole[r].length > 0);
  if (!hasAny) {
    return `<section class="home-mod-sec" aria-label="Model performance by role">
      <div class="home-sec-head"><div class="home-sec-head-left"><h3>Model performance by role</h3><span class="home-sec-sub">Last ${period} days</span></div></div>
      <p class="home-stat-quiet">No model runs recorded in the last ${period} days.</p>
    </section>`;
  }

  const role = HOME_MOD_ROLES.includes(ui.role) ? ui.role : 'All roles';
  const isReview = role === 'Review';
  const sortOpts = isReview
    ? [['checks', 'Checks'], ['caught', 'P0/P1 caught'], ['score', 'Experience Rate']]
    : [['score', 'Experience Rate'], ['runs', 'Runs']];
  const activeSort = isReview
    ? (sortOpts.some(([v]) => v === ui.reviewSort) ? ui.reviewSort : 'checks')
    : (sortOpts.some(([v]) => v === ui.sort) ? ui.sort : 'score');

  const rawRows = Array.isArray(safeByRole[role]) ? safeByRole[role].slice() : [];
  // Your Experience Rate (method 7.0): a score, 95% range and rank from 5 feedback Runs on this computer (agent-index.js
  // MIN_RATED); under 5 the row is Collecting and shows no number. A Preliminary row (a payload with two thresholds) sits in
  // the same list by the active sort, with a Preliminary tag. The Review role also ranks a model that ran a check.
  const EXP_MIN = 5;
  const feedbackOf = r => Number(r.expN ?? r.scored) || 0;
  const hasExp = r => r.score != null && r.low != null && r.high != null && feedbackOf(r) >= EXP_MIN && (r.status === 'rated' || r.status === 'preliminary');
  const isRowRanked = r => (typeof r.ranked === 'boolean')
    ? r.ranked
    : (r.status === 'rated' && hasExp(r)) || (isReview && (Number(r.reviewChecks) || 0) >= 1);
  const isPrelim = r => !isRowRanked(r) && r.status === 'preliminary' && hasExp(r);
  const ranked = rawRows.filter(isRowRanked);
  const prelim = rawRows.filter(isPrelim);
  const collecting = rawRows.filter(r => !isRowRanked(r) && !isPrelim(r));

  const cmp = isReview ? {
    checks:(a, b) => (Number(b.reviewChecks) || 0) - (Number(a.reviewChecks) || 0) || (Number(b.issuesCaught) || 0) - (Number(a.issuesCaught) || 0) || (b.score ?? -1) - (a.score ?? -1),
    caught:(a, b) => (Number(b.issuesCaught) || 0) - (Number(a.issuesCaught) || 0) || (Number(b.reviewChecks) || 0) - (Number(a.reviewChecks) || 0) || (b.score ?? -1) - (a.score ?? -1),
    score:(a, b) => (b.score ?? -1) - (a.score ?? -1) || (Number(b.reviewChecks) || 0) - (Number(a.reviewChecks) || 0),
  }[activeSort] : {
    score:(a, b) => (b.score ?? -1) - (a.score ?? -1) || (Number(b.runs) || 0) - (Number(a.runs) || 0),
    runs:(a, b) => (Number(b.runs) || 0) - (Number(a.runs) || 0) || (b.score ?? -1) - (a.score ?? -1),
  }[activeSort];
  // Rated and Preliminary together in one list, in the active sort's order.
  const shown = [...ranked, ...prelim].sort(cmp);
  collecting.sort((a, b) => feedbackOf(b) - feedbackOf(a) || (Number(b.runs) || 0) - (Number(a.runs) || 0));

  const displayShown = ui.showAllModels ? shown : shown.slice(0, 6);
  const cfg = configuredRoles && typeof configuredRoles === 'object' ? configuredRoles : {};
  const pinnedList = role === 'All roles'
    ? [...new Set(Object.values(cfg).flat().filter(Boolean))]
    : (Array.isArray(cfg[role]) && cfg[role].length ? cfg[role] : rawRows.filter(r => r.pinned).map(r => r.model).filter(Boolean));
  const pinnedText = pinnedList.map(m => `<strong data-no-i18n>${esc(m)}</strong>`).join(', ');
  const roleHint = isReview
    ? (pinnedList.length
      ? `Workflow role <strong>Review</strong> pins ${pinnedText}. Badges show each model's actual run routing; columns show Checks, P0/P1 caught, and Auto-fixed rate.`
      : "Review shows Checks, P0/P1 caught, and Auto-fixed rate; badges show each model's actual run routing.")
    : role === 'All roles'
      ? (pinnedList.length
        ? `Settings currently pin ${pinnedText} to workflow roles; row badges show how each model's runs were actually routed.`
        : `Showing ${period}-day Experience Rate from your feedback; row badges show how each model's runs were actually routed.`)
      : (pinnedList.length
        ? `Workflow role <strong>${esc(role)}</strong> currently pins ${pinnedText}; row badges show how each model's runs were actually routed.`
        : `No model pinned for <strong>${esc(role)}</strong>; row badges show how each model's runs were actually routed.`);

  const rateClass = v => v == null ? '' : Number(v) >= 80 ? 'is-ok' : Number(v) >= 55 ? 'is-mid' : 'is-low';
  const fmtRate = v => v == null ? '—' : `${Math.round(Number(v))}%`;
  const fmt1 = v => Number(v).toFixed(1);
  const collectingText = r => `Collecting (${feedbackOf(r)}/${EXP_MIN})`;

  // Score and its 95% range; never a number under 5 feedback Runs. Top group or Preliminary sits by the model name.
  const topTag = r => !hasExp(r) ? ''
    : r.status === 'preliminary' ? '<span class="home-exp-tag home-prelim-tag">Preliminary</span>'
      : r.topGroup ? '<span class="home-exp-tag home-top-group">Top group</span>' : '';
  const scoreCell = r => {
    if (!hasExp(r)) return `<span class="home-collecting-tag">${collectingText(r)}</span>`;
    const pct = Math.max(0, Math.min(100, Math.round(Number(r.score))));
    return `<span class="home-score-cell"><span class="home-score-bar" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="home-score-val">${fmt1(r.score)}</span> <span class="home-score-range">${fmt1(r.low)}–${fmt1(r.high)}</span></span>`;
  };
  const scoreMobile = r => hasExp(r)
    ? `<span>Experience Rate <b>${fmt1(r.score)}</b></span><span>${r.status === 'preliminary' ? 'Preliminary ' : ''}${fmt1(r.low)}–${fmt1(r.high)}</span>`
    : `<span>${collectingText(r)}</span>`;

  const routeMeta = r => {
    const route = r.route || (r.pinned ? 'workflow' : 'autopilot');
    if (route === 'workflow') return { label:'Workflow role', cls:'home-mod-route is-pin' };
    if (route === 'mixed') return { label:'Workflow + AutoCopilot', cls:'home-mod-route is-pin' };
    if (route === 'manual') return { label:'Manual', cls:'home-mod-route is-manual' };
    return { label:'AutoCopilot', cls:'home-mod-route' };
  };

  const rowHTML = (r, muted = false) => {
    const { label:routeLabel, cls:routeCls } = routeMeta(r);
    const modelName = r.model || r.key || 'Unknown';
    if (isReview) {
      const checks = Number(r.reviewChecks) || 0;
      const caught = Number(r.issuesCaught) || 0;
      const runs = Number(r.runs) || 0;
      return `<tr class="${muted ? 'home-mod-muted' : ''}">
        <td>
          <div class="home-mod-name">
            <span class="home-mod-model" data-no-i18n>${esc(modelName)}</span>
            <span class="${routeCls}">${esc(routeLabel)}</span>${topTag(r)}
          </div>
          <div class="home-mod-mobile">
            <span>Checks <b>${homeStatNumber(checks)}</b></span>
            <span>P0/P1 caught ${homeStatNumber(caught)}</span>
            <span>Auto-fixed ${fmtRate(r.fixRate)}</span>
            ${scoreMobile(r)}
            <span>Runs ${homeStatNumber(runs)}</span>
          </div>
        </td>
        <td class="r home-mod-desktop">${homeStatNumber(checks)}</td>
        <td class="r home-mod-desktop">${homeStatNumber(caught)}</td>
        <td class="r home-mod-desktop"><span class="home-rate ${muted ? '' : rateClass(r.fixRate)}">${fmtRate(r.fixRate)}</span></td>
        <td class="r home-mod-desktop">${scoreCell(r)}</td>
        <td class="r home-mod-desktop">${homeStatNumber(runs)}</td>
      </tr>`;
    }
    const runs = Number(r.runs) || 0;
    return `<tr class="${muted ? 'home-mod-muted' : ''}">
      <td>
        <div class="home-mod-name">
          <span class="home-mod-model" data-no-i18n>${esc(modelName)}</span>
          <span class="${routeCls}">${esc(routeLabel)}</span>${topTag(r)}
        </div>
        <div class="home-mod-mobile">
          ${scoreMobile(r)}<span>Feedback Runs ${homeStatNumber(feedbackOf(r))}</span><span>Runs ${homeStatNumber(runs)}</span>
        </div>
      </td>
      <td class="r home-mod-desktop">${scoreCell(r)}</td>
      <td class="r home-mod-desktop">${hasExp(r) ? homeStatNumber(r.fellShort) : '—'}</td>
      <td class="r home-mod-desktop">${hasExp(r) ? `${homeStatNumber(r.kept)} / ${homeStatNumber(r.moved)}` : '—'}</td>
      <td class="r home-mod-desktop">${homeStatNumber(feedbackOf(r))}</td>
      <td class="r home-mod-desktop">${homeStatNumber(runs)}</td>
    </tr>`;
  };

  const thead = isReview
    ? '<tr><th>Model &amp; routing</th><th class="r">Checks</th><th class="r">P0/P1 caught</th><th class="r">Auto-fixed</th><th class="r">Experience Rate</th><th class="r">Runs</th></tr>'
    : '<tr><th>Model &amp; routing</th><th class="r">Experience Rate</th><th class="r">Fell short</th><th class="r">Kept / moved</th><th class="r">Feedback Runs</th><th class="r">Runs</th></tr>';

  const roleTabs = HOME_MOD_ROLES.map(r => {
    const list = Array.isArray(safeByRole[r]) ? safeByRole[r] : [];
    const count = list.reduce((n, row) => n + (r === 'Review' ? Math.max(Number(row.runs) || 0, Number(row.reviewChecks) || 0) : (Number(row.runs) || 0)), 0);
    return `<button type="button" data-act="home-mod-role" data-val="${esc(r)}" aria-pressed="${role === r}">${esc(r)}<small>${homeStatNumber(count)}</small></button>`;
  }).join('');

  const sortBar = `<div class="home-sort-bar" role="group" aria-label="Sort models">
    <span>Sort:</span>
    ${sortOpts.map(([val, label]) => `<button type="button" data-act="home-mod-sort" data-val="${val}" aria-pressed="${activeSort === val}">${label}</button>`).join('')}
  </div>`;

  const showCollectingRows = collecting.length > 0 && (shown.length === 0 || ui.showCollecting);
  const footBtns = [];
  if (shown.length > 6) {
    footBtns.push(`<button type="button" class="home-quiet-link" data-act="home-mod-more" aria-expanded="${ui.showAllModels}">${ui.showAllModels ? 'Show fewer' : `Show all ${shown.length} ranked models`}</button>`);
  }
  if (shown.length > 0 && collecting.length > 0) {
    footBtns.push(`<button type="button" class="home-quiet-link" data-act="home-mod-collecting" aria-expanded="${ui.showCollecting}">${ui.showCollecting ? 'Hide collecting models' : `Show ${collecting.length} collecting ${collecting.length === 1 ? 'model' : 'models'} (&lt; ${EXP_MIN} feedback Runs)`}</button>`);
  }
  const modFoot = footBtns.length ? `<div class="home-mod-foot">${footBtns.join('')}</div>` : '';

  return `<section class="home-mod-sec" aria-label="Model performance by role">
    <div class="home-sec-head">
      <div class="home-sec-head-left">
        <h3>Model performance by role</h3>
        <span class="home-sec-sub">Last ${period} days</span>
      </div>
      ${sortBar}
    </div>
    <div class="home-role-tabs" role="group" aria-label="Filter by role">${roleTabs}</div>
    <p class="home-role-hint">${roleHint}</p>
    <table class="home-mod-table">
      <thead>${thead}</thead>
      <tbody>
        ${displayShown.length ? displayShown.map(r => rowHTML(r, false)).join('') : `<tr><td colspan="6" class="home-stat-quiet">No ranked models for ${esc(role)} in the last ${period} days yet.</td></tr>`}
        ${showCollectingRows ? `<tr class="home-collecting-head"><td colspan="6">Collecting (&lt; ${EXP_MIN} feedback Runs)</td></tr>${collecting.map(r => rowHTML(r, true)).join('')}` : ''}
      </tbody>
    </table>
    ${modFoot}
  </section>`;
}
const homeStatMarkup = new WeakMap();
