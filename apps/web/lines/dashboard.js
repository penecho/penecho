// Dashboard belongs to this PenEcho, across projects. Only the open page reads its report.
const DASH_PERIODS = [[7, '7D'], [30, '30D'], [90, '90D'], [0, 'All']];
const DASH_METRICS = [['works', 'Works'], ['tokens', 'Tokens'], ['costUsd', 'Cost']];
const DASH_FILTERS = [['all', 'All'], ['needs', 'Needs you'], ['working', 'Working']];
const DASH_PERIOD_KEY = 'penecho-lines-dashboard-days';
const DASH_REFRESH_MS = 15000;
const DASH_FEW = 7;
const DASH = { days:30, metric:'works', filter:'all', data:null, error:false, day:'', request:null, timer:null, linesAll:false, recentAll:false };
try {
  const saved = localStorage.getItem(DASH_PERIOD_KEY);
  if (DASH_PERIODS.some(([days]) => String(days) === saved)) DASH.days = Number(saved);
} catch { /* Use the default period if storage is unavailable. */ }
if (typeof ICONS !== 'undefined') ICONS.navDashboard = '<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>';

const dashboardHash = hash => !HOSTED && hash === '#dashboard';
const dashboardAt = () => !HOSTED && S.shelfPage === 'dashboard';
const dashboardVisible = () => dashboardAt() && dashboardHash(location.hash) && !document.hidden
  && !S.needsRestart && Boolean($('#dashboardPage'));
const dashT = text => typeof linesT === 'function' ? linesT(text) : text;
const dashCount = value => value == null ? '—' : value.toLocaleString();
const dashMoney = value => statsDisplay.usd(value).replace('&lt;', '<');
const dashValue = (key, value) => key === 'costUsd' ? dashMoney(value) : key === 'tokens' ? statsDisplay.fmt(value) : dashCount(value);
const dashAge = at => {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
};
const dashAgo = at => {
  if (!(at > 0)) return '—';
  const age = dashAge(at);
  return `<time datetime="${new Date(at).toISOString()}" title="${esc(new Date(at).toLocaleString())}">${age === '0m' ? 'Just now' : age + ' ago'}</time>`;
};
const dashLineURL = ({ project, line }, work) => `#${encodeURIComponent(project)}/line/${encodeURIComponent(line)}${work ? '/' + encodeURIComponent(work) : ''}`;
const dashAgentName = (data, runner) => data.agents?.find(a => a.runner === runner)?.name || agentInfo(runner).name;
const dashColor = color => /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(color || '') ? color : '';
const dashDot = color => `<span class="dash-dot" aria-hidden="true"${dashColor(color) ? ` style="--dash-mark:${dashColor(color)}"` : ''}></span>`;
const dashEmpty = words => `<p class="dash-empty">${words}</p>`;
const dashPill = (tone, words) => `<span class="dash-pill is-${tone}">${words}</span>`;
const dashCard = (heading, html, className = '', extra = '') =>
  `<section class="dash-card ${className}"><header class="dash-hd"><h2>${heading}</h2>${extra}</header>${html}</section>`;
const dashMore = (action, hidden) => hidden > 0
  ? `<button type="button" class="dash-more" data-act="${action}" data-dash-focus="${action}">Show ${hidden} more</button>` : '';

function dashNeedsAttention() {
  if (dashboardAt() && DASH.data) return Boolean(DASH.data.totals?.waiting || DASH.data.totals?.toReview);
  // The existing project poll keeps the mark useful from other pages and before the first Dashboard visit.
  return S.projects.some(p => !p.archived && !p.example && !p.myCanvases
    && [p.lines, p.landed, p.backlog].some(lines => lines?.some(l => l.shown === 'wait' || l.shown === 'review' || l.asking || Number(l.questions) > 0)));
}
function railDashboardHTML() {
  if (HOSTED) return '';
  const on = dashboardAt(), needs = dashNeedsAttention();
  const mark = needs ? '<span class="dash-rail-dot" aria-hidden="true"></span>' : '';
  return `<div class="rail-item rail-dashboard"><button type="button" class="rail-row${on ? ' on' : ''}" data-act="open-dashboard"${on ? ' aria-current="page"' : ''} title="Dashboard" aria-label="${needs ? 'Dashboard · Needs you' : 'Dashboard'}"><span class="pglyph rail-mark" style="--s:22px">${ic('navDashboard', 17)}</span><span class="rail-name">Dashboard</span>${mark}</button></div>`;
}
function dashSwitch(action, attr, label, options, selected, className = '', counts = null) {
  return `<div class="dash-switch ${className}" role="group" aria-label="${label}">${options.map(([value, words]) =>
    `<button type="button" data-act="${action}" data-${attr}="${value}" aria-pressed="${selected === value}" data-dash-focus="${action}-${value}"><span>${words}</span>${counts ? `<b>${dashCount(counts[value])}</b>` : ''}</button>`).join('')}</div>`;
}
const dashboardPeriodHTML = () => dashSwitch('dashboard-period', 'days', 'Usage period', DASH_PERIODS, DASH.days, 'dash-period');

// ---------- Greeting and the four numbers ----------
function dashHello(data) {
  const hour = new Date().getHours(), t = data.totals;
  const hello = hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon';
  const parts = [
    t.waiting ? `<strong><b>${dashCount(t.waiting)}</b> <span>waiting for your answer</span></strong>` : '',
    t.working ? `<span><b>${dashCount(t.working)}</b> <span>working now</span></span>` : '',
    t.toReview ? `<span><b>${dashCount(t.toReview)}</b> <span>to review</span></span>` : '',
  ].filter(Boolean);
  return `<header class="dash-hello"><p class="dash-greet">${hello}</p>
    <p class="dash-say">${parts.length ? parts.join('<i aria-hidden="true"> · </i>') : '<span>Nothing needs you right now.</span>'}</p></header>`;
}
function dashSpark(values, kind) {
  const nums = values.map(v => Number(v) || 0), peak = Math.max(...nums, 0);
  if (!(peak > 0) || nums.length < 2) return '';
  const w = 96, h = 30, step = w / nums.length;
  if (kind === 'bars') {
    return `<svg class="dash-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">${nums.map((v, i) =>
      `<rect x="${(i * step + step * .18).toFixed(2)}" y="${(h - Math.max(v ? 2 : 0, h * v / peak)).toFixed(2)}" width="${(step * .64).toFixed(2)}" height="${Math.max(v ? 2 : 0, h * v / peak).toFixed(2)}" rx="1"/>`).join('')}</svg>`;
  }
  const points = nums.map((v, i) => [(i * w / (nums.length - 1)).toFixed(2), (h - 2 - (h - 4) * v / peak).toFixed(2)]);
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
  return `<svg class="dash-spark is-area" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="fill" d="${line} L${w} ${h} L0 ${h}Z"/><path class="stroke" d="${line}"/></svg>`;
}
function dashKpis(data) {
  const t = data.totals, needs = (t.waiting || 0) + (t.toReview || 0);
  const waiting = data.now.filter(row => row.state === 'waiting' && row.since > 0);
  const oldest = waiting.length ? Math.min(...waiting.map(row => row.since)) : 0;
  const runners = [...new Set(data.now.filter(row => row.state === 'working' && row.agent).map(row => row.agent))].slice(0, 4);
  const done = t.works ? Math.round(100 * (t.finished || 0) / t.works) : null;
  const tail = data.daily.slice(-30);
  const card = ({ key, label, value, pill = '', sub = '', art = '', act, attr = '', tone = '' }) =>
    `<button type="button" class="dash-kpi${tone ? ' is-' + tone : ''}" data-kpi="${key}" data-act="${act}"${attr} data-dash-focus="kpi-${key}">
      <span class="dash-kpi-top"><span class="dash-kpi-label">${label}</span>${pill}</span>
      <span class="dash-kpi-row"><span class="dash-kpi-main"><strong class="dash-kpi-value">${value}</strong><span class="dash-kpi-sub">${sub}</span></span>${art}</span>
    </button>`;
  return `<div class="dash-kpis">
    ${card({ key:'needs', label:'Needs you', value:dashCount(needs), tone:t.waiting ? 'you' : '', act:'dashboard-filter', attr:' data-filter="needs"',
      pill:t.waiting ? dashPill('you', `${dashCount(t.waiting)} to answer`) : '',
      sub:t.toReview ? `${dashCount(t.toReview)} to review` : oldest ? `Oldest waiting ${dashAge(oldest)}` : '' })}
    ${card({ key:'working', label:'Working now', value:dashCount(t.working), act:'dashboard-filter', attr:' data-filter="working"',
      sub:`${dashCount(t.open)} Lines open`,
      art:runners.length ? `<span class="dash-avatars">${runners.map(r => statsDisplay.avatar(r, 24)).join('')}</span>` : '' })}
    ${card({ key:'works', label:'Works', value:dashCount(t.works), act:'dashboard-metric', attr:' data-metric="works"',
      pill:done == null ? '' : dashPill(done >= 90 ? 'good' : 'still', `${done}% finished`),
      sub:t.failed ? `${dashCount(t.failed)} failed` : '', art:dashSpark(tail.map(d => d.works), 'bars') })}
    ${card({ key:'tokens', label:'Tokens', value:esc(statsDisplay.fmt(t.tokens)), act:'dashboard-metric', attr:' data-metric="tokens"',
      sub:t.costUsd != null ? `<span>Cost</span> ${esc(dashMoney(t.costUsd))}` : t.tokens && t.works ? `<span>${esc(statsDisplay.fmt(t.tokens / t.works))} per Work</span>` : '', art:dashSpark(tail.map(d => d.tokens), 'area') })}
  </div>`;
}

// ---------- Daily usage ----------
const dashDayDate = day => new Date(day + 'T00:00:00');
const dashDayName = (day, long) => dashDayDate(day).toLocaleDateString(typeof linesLang === 'function' && linesLang() === 'zh' ? 'zh' : undefined,
  { month:'short', day:'numeric', ...(long ? { weekday:'short', year:'numeric' } : {}) });
const dashMetricName = () => DASH_METRICS.find(([key]) => key === DASH.metric)[1];
const dashDayAgents = day => DASH.metric === 'works' ? Object.entries(day.agents || {}).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]) : [];
function dashTicks(peak, whole) {
  if (!(peak > 0)) return [0, 1];
  const rough = peak / 4, size = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map(m => m * size).find(s => s >= rough);
  if (whole) step = Math.max(1, Math.ceil(step));
  const top = Math.ceil(peak / step - 1e-9) * step;
  return Array.from({ length:Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6));
}
function dashTip(data, day) {
  const parts = dashDayAgents(day);
  return `<time datetime="${esc(day.day)}">${esc(dashDayName(day.day, true))}</time>
    <strong><span class="dash-tip-value">${esc(dashValue(DASH.metric, day[DASH.metric]))}</span> <span>${dashMetricName()}</span></strong>
    ${parts.map(([runner, count]) => `<span class="dash-key"><i style="--dash-mark:${statsDisplay.agentColor(runner)}"></i><span data-no-i18n>${esc(dashAgentName(data, runner))}</span><b>${dashCount(count)}</b></span>`).join('')}`;
}
function dashChart(data) {
  const days = data.daily, metric = DASH.metric;
  const switcher = dashSwitch('dashboard-metric', 'metric', 'Chart metric', DASH_METRICS, metric);
  const total = metric === 'works' ? dashCount(data.totals.works) : metric === 'tokens' ? statsDisplay.fmt(data.totals.tokens) : dashMoney(data.totals.costUsd);
  const heading = `<header class="dash-hd"><h2>Daily usage</h2><span class="dash-total">${esc(total)}</span>${switcher}</header>`;
  const hasWorks = days.some(d => d.works > 0);
  const measured = days.some(d => d.works > 0 && d[metric] != null);
  if (!hasWorks || !measured) {
    const empty = !hasWorks ? (DASH.days === 0 && data.totals.works > 0 ? 'No Works in the last 90 days.' : 'No Works in this period.')
      : metric === 'tokens' ? 'No tokens measured.' : 'No cost measured.';
    return `<section class="dash-card dash-chart">${heading}${dashEmpty(empty)}</section>`;
  }
  const ticks = dashTicks(Math.max(...days.map(day => day[metric] || 0)), metric === 'works'), top = ticks.at(-1);
  const labelEvery = days.length <= 7 ? 1 : days.length <= 31 ? 5 : 15;
  const bars = days.map((day, i) => {
    const value = day[metric], height = top > 0 ? 100 * (value || 0) / top : 0;
    const parts = dashDayAgents(day);
    const stack = parts.length ? parts.map(([runner, count]) => `<i style="--dash-mark:${statsDisplay.agentColor(runner)};flex-grow:${Number(count)}"></i>`).join('') : '<i></i>';
    const label = [dashDayName(day.day, true), `${dashT(dashMetricName())} ${dashValue(metric, value)}`,
      ...parts.map(([runner, count]) => `${dashAgentName(data, runner)} ${dashCount(count)}`)].join(' · ');
    const active = DASH.day === day.day, last = i === days.length - 1;
    const tick = last || (i % labelEvery === 0 && i < days.length - Math.max(1, labelEvery / 2));
    return `<button type="button" class="dash-day" aria-label="${esc(label)}" aria-pressed="${active}" tabindex="${active || (!DASH.day && last) ? 0 : -1}" data-act="dashboard-day" data-day="${esc(day.day)}" data-dash-focus="day-${esc(day.day)}">
      <span class="dash-bar-space" aria-hidden="true">${value > 0 ? `<span class="dash-bar" style="height:${height.toFixed(2)}%">${stack}</span>` : ''}</span>
      <span class="dash-tick" aria-hidden="true">${tick ? esc(dashDayName(day.day, false)) : ''}</span>
    </button>`;
  }).join('');
  const grid = ticks.map(value => `<span style="bottom:${(100 * value / top).toFixed(2)}%"><em>${esc(dashValue(metric, value))}</em></span>`).join('');
  const used = metric === 'works' ? data.agents.filter(a => a.works > 0) : [];
  const legend = used.map(a => `<span class="dash-key"><i style="--dash-mark:${statsDisplay.agentColor(a.runner)}"></i><span data-no-i18n>${esc(a.name)}</span></span>`).join('');
  const range = days.length ? `${dashDayName(days[0].day, false)} – ${dashDayName(days.at(-1).day, false)}` : '';
  return `<section class="dash-card dash-chart">${heading}
    <div class="dash-plot-wrap"><div class="dash-grid" aria-hidden="true">${grid}</div>
      <div class="dash-plot" id="dashboardPlot"><div class="dash-days" style="--dash-days:${days.length}">${bars}</div></div>
      <div class="dash-tip" id="dashboardTip" role="status" hidden></div>
    </div>
    <footer class="dash-legend">${legend}<span class="dash-range">${esc(range)}</span></footer>
  </section>`;
}
function showDashboardDay(button, select = false) {
  const day = DASH.data?.daily.find(entry => entry.day === button?.dataset.day);
  const tip = $('#dashboardTip');
  if (!tip || !day) return;
  if (select) {
    DASH.day = day.day;
    for (const other of button.parentElement.querySelectorAll('.dash-day')) {
      if (other === button) continue;
      other.tabIndex = -1;
      other.setAttribute('aria-pressed', 'false');
    }
    button.tabIndex = 0;
    button.setAttribute('aria-pressed', 'true');
  }
  tip.innerHTML = dashTip(DASH.data, day);
  tip.hidden = false;
  if (typeof linesIsZh === 'function' && linesIsZh() && typeof linesTranslateTree === 'function') linesTranslateTree(tip);
  // Beside the bar, on the side with more room, so it never covers the day it describes.
  const wrap = tip.parentElement, box = wrap.getBoundingClientRect?.(), bar = button.getBoundingClientRect?.();
  if (!box || !bar || !box.width) return;
  const left = bar.left - box.left, right = left + bar.width, width = tip.offsetWidth;
  tip.style.left = `${right + 8 + width <= box.width ? right + 8 : Math.max(0, left - 8 - width)}px`;
}
function hideDashboardDay() {
  const tip = $('#dashboardTip'), picked = DASH.day && $(`.dash-day[data-day="${DASH.day}"]`);
  if (picked) showDashboardDay(picked);
  else if (tip) tip.hidden = true;
}
function bindDashboardChart(root) {
  root.addEventListener('pointerover', event => {
    const day = event.target.closest?.('.dash-day');
    if (day && event.pointerType !== 'touch') showDashboardDay(day);
  });
  root.addEventListener('pointerout', event => {
    if (!event.target.closest?.('#dashboardPlot') || event.relatedTarget?.closest?.('#dashboardPlot')) return;
    if (!root.contains(document.activeElement) || !document.activeElement.matches('.dash-day')) hideDashboardDay();
  });
  root.addEventListener('focusin', event => {
    if (event.target.matches('.dash-day')) showDashboardDay(event.target);
  });
  root.addEventListener('focusout', event => {
    if (event.target.matches('.dash-day') && !event.relatedTarget?.matches?.('.dash-day')) hideDashboardDay();
  });
  root.addEventListener('keydown', event => {
    const day = event.target;
    if (!day.matches('.dash-day')) return;
    const next = { ArrowLeft:day.previousElementSibling, ArrowRight:day.nextElementSibling, Home:day.parentElement.firstElementChild, End:day.parentElement.lastElementChild }[event.key];
    if (next) {
      event.preventDefault();
      day.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    } else if (event.key === 'Escape' && DASH.day) {
      DASH.day = '';
      day.setAttribute('aria-pressed', 'false');
      hideDashboardDay();
    }
  });
}

// ---------- Lines that need the person or are working ----------
function dashLineItems(data) {
  const waiting = data.now.filter(row => row.state === 'waiting').map(row => ({ ...row, kind:'answer', at:row.since }));
  const working = data.now.filter(row => row.state === 'working').map(row => ({ ...row, kind:'working', at:row.since }));
  const review = data.review.map(row => ({ ...row, kind:'review' }));
  return { all:[...waiting, ...working, ...review], needs:[...waiting, ...review], working };
}
function dashLines(data) {
  const lists = dashLineItems(data), t = data.totals;
  const counts = { all:(t.waiting || 0) + (t.working || 0) + (t.toReview || 0), needs:(t.waiting || 0) + (t.toReview || 0), working:t.working || 0 };
  const rows = lists[DASH.filter] || lists.all;
  const shown = DASH.linesAll ? rows : rows.slice(0, DASH_FEW);
  const pill = row => row.kind === 'answer' ? dashPill('you', 'Answer')
    : row.kind === 'working' ? dashPill('run', 'Working') : dashPill('review', 'To review');
  const detail = row => row.kind === 'review' ? `${dashCount(row.count)} ${row.count === 1 ? 'Work' : 'Works'}` : row.agent ? `<span data-no-i18n>${esc(dashAgentName(data, row.agent))}</span>` : '';
  const empty = { all:'Nothing needs you, and no Lines are working.', needs:'Nothing needs you.', working:'No Lines working.' }[DASH.filter];
  const list = rows.length ? `<ul class="dash-list">${shown.map(row => {
    const href = dashLineURL(row);
    return `<li><a class="dash-row is-${row.kind}" href="${esc(href)}" data-dash-focus="line-${row.kind}-${esc(href)}">
      <span class="dash-state" aria-hidden="true"></span>
      <span class="dash-row-main"><strong data-no-i18n>${esc(row.title)}</strong><small>${dashDot(row.color)}<span data-no-i18n>${esc(row.projectName)}</span>${detail(row) ? `<span class="dash-sep" aria-hidden="true">·</span>${detail(row)}` : ''}</small></span>
      ${pill(row)}<span class="dash-when">${dashAgo(row.at)}</span>
    </a></li>`;
  }).join('')}</ul>${dashMore('dashboard-lines-all', rows.length - shown.length)}` : dashEmpty(empty);
  return `<section class="dash-card dash-lines" id="dashboardLines"><header class="dash-hd"><h2>Lines</h2>
    ${dashSwitch('dashboard-filter', 'filter', 'Show Lines', DASH_FILTERS, DASH.filter, 'dash-filter', counts)}</header>${list}</section>`;
}
function dashRecent(data) {
  const states = { done:['good', 'Finished'], finished:['good', 'Finished'], off:['still', 'Stopped'], stopped:['still', 'Stopped'],
    error:['bad', 'Error'], failed:['bad', 'Failed'], limit:['you', 'Token limit'], discarded:['still', 'Discarded'] };
  const shown = DASH.recentAll ? data.recent : data.recent.slice(0, DASH_FEW);
  return dashCard('Recent Works', data.recent.length ? `<ul class="dash-list">${shown.map(row => {
    const href = dashLineURL(row, row.work), [tone, words] = states[row.state] || ['still', row.state];
    const meta = [row.projectName, row.label].filter(Boolean).map(esc).join('<span class="dash-sep" aria-hidden="true">·</span>');
    return `<li><a class="dash-row dash-recent" href="${esc(href)}" data-dash-focus="recent-${esc(href)}">
      ${row.agent ? statsDisplay.avatar(row.agent, 24) : '<span class="dash-state" aria-hidden="true"></span>'}
      <span class="dash-row-main"><strong data-no-i18n>${esc(row.title || row.label)}</strong><small data-no-i18n>${dashDot(row.color)}${meta}</small></span>
      <span class="dash-row-num"><span>${esc(statsDisplay.fmt(row.tokens))}</span>${row.costUsd != null ? `<small>${esc(dashMoney(row.costUsd))}</small>` : ''}</span>
      ${dashPill(tone, esc(words))}<span class="dash-when">${dashAgo(row.endedAt)}</span>
    </a></li>`;
  }).join('')}</ul>${dashMore('dashboard-recent-all', data.recent.length - shown.length)}` : dashEmpty('No finished Works in this period.'), 'dash-recent-card');
}

// ---------- This PenEcho, agents and models ----------
function dashRuntime(runtime) {
  if (!runtime) return '';
  const uptime = runtime.uptimeSec, minutes = Math.floor(uptime / 60), hours = Math.floor(minutes / 60);
  const duration = uptime == null ? '—' : minutes < 1 ? `${Math.floor(uptime)} s` : hours < 1 ? `${minutes} min`
    : hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
  const facts = [['Version', runtime.version], ['Uptime', duration],
    ['Memory used', runtime.memoryMb == null ? '—' : `${dashCount(Math.round(runtime.memoryMb))} MB`], ['Port', runtime.port]];
  return `<section class="dash-card dash-runtime"><header class="dash-hd"><h2>This PenEcho</h2></header>
    <div class="dash-app"><span class="dash-app-icon" aria-hidden="true">${ic('computer', 20)}</span>
      <span><strong>${runtime.app === 'desktop' ? 'PenEcho Desktop' : 'PenEcho CLI'}</strong><small><span class="dash-live" aria-hidden="true"></span><span>Running</span></small></span></div>
    <dl class="dash-facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl>
  </section>`;
}
function dashAgents(data) {
  const used = data.agents.filter(a => a.works > 0), works = used.reduce((sum, agent) => sum + agent.works, 0);
  if (!works) return dashCard('Agents', dashEmpty('No Works in this period.'), 'dash-agents');
  const pct = share => share.toLocaleString(undefined, { style:'percent', maximumFractionDigits:share < .1 ? 1 : 0 });
  return dashCard('Agents', `<div class="dash-share" aria-hidden="true">${used.map(a =>
      `<i style="flex-grow:${a.works};--dash-mark:${statsDisplay.agentColor(a.runner)}"></i>`).join('')}</div>
    <ul class="dash-list dash-plain">${used.map(a => `<li class="dash-agent"><span class="dash-key"><i style="--dash-mark:${statsDisplay.agentColor(a.runner)}"></i><strong data-no-i18n>${esc(a.name)}</strong></span>
      <span class="dash-row-num"><span>${dashCount(a.works)}</span><small>${pct(a.works / works)}</small></span></li>`).join('')}</ul>`, 'dash-agents');
}
function dashModels(data) {
  if (!data.models.length) return dashCard('Top models', dashEmpty('No models recorded.'), 'dash-models');
  const peak = Math.max(...data.models.map(m => m.works), 1);
  return dashCard('Top models', `<ul class="dash-list dash-plain">${data.models.map(m =>
    `<li class="dash-model"><span class="dash-row-main"><strong data-no-i18n>${esc(m.model)}</strong><small data-no-i18n>${esc(dashAgentName(data, m.runner))}</small></span>
      <span class="dash-meter" aria-hidden="true"><i style="width:${(100 * m.works / peak).toFixed(1)}%;--dash-mark:${statsDisplay.agentColor(m.runner)}"></i></span>
      <span class="dash-row-num"><span>${dashCount(m.works)}</span></span></li>`).join('')}</ul>`, 'dash-models');
}

// ---------- Projects ----------
function dashProjects(projects) {
  const headers = ['Project', 'Open Lines', 'Working', 'To review', 'Works', 'Tokens', 'Cost', 'Last active'];
  return dashCard('Projects', `<div class="dash-table-wrap"><table class="dash-projects" aria-label="Projects">
    <thead><tr>${headers.map(title => `<th scope="col">${title}</th>`).join('')}</tr></thead>
    <tbody>${projects.map(p => {
      const href = '#' + encodeURIComponent(p.id);
      const review = p.lines.toReview ? dashPill('review', dashCount(p.lines.toReview)) : '<span class="dash-zero">0</span>';
      const working = p.lines.working ? dashPill('run', dashCount(p.lines.working)) : '<span class="dash-zero">0</span>';
      const values = [dashCount(p.lines.open), working, review, dashCount(p.works), esc(statsDisplay.fmt(p.tokens)), esc(dashMoney(p.costUsd)), dashAgo(p.lastAt)];
      return `<tr><th scope="row">${dashDot(p.color)}<a href="${esc(href)}" data-dash-focus="project-${esc(href)}" data-no-i18n>${esc(p.name)}</a></th>
        ${values.map((value, i) => `<td><span class="dash-cell-label" aria-hidden="true">${headers[i + 1]}</span>${value}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`, 'dash-projects-card', `<span class="dash-count">${dashCount(projects.length)}</span>`);
}

function dashboardHTML() {
  const data = DASH.data;
  if (!data) return DASH.error ? '' : '<p class="dash-message" role="status"><span class="spin" aria-hidden="true"></span>Loading Dashboard…</p>';
  if (data.held) return '<p class="dash-message" role="status">Open a project to give PenEcho access to its folder.</p>';
  if (!data.projects.length) return dashHello(data) + `<section class="dash-card">${dashEmpty('No projects yet.')}</section><div id="dashboardRuntime"></div>`;
  return dashHello(data) + dashKpis(data) + dashChart(data)
    + `<div class="dash-split"><div class="dash-col">${dashLines(data)}${dashRecent(data)}</div>
      <div class="dash-col"><div id="dashboardRuntime"></div>${dashAgents(data)}${dashModels(data)}</div></div>`
    + dashProjects(data.projects);
}

function dashReplace(root, html) {
  if (!root || root.dashHTML === html) return false;
  const active = document.activeElement;
  const focus = root.contains(active) && active.dataset.dashFocus;
  root.innerHTML = html;
  root.dashHTML = html;
  if (focus) [...root.querySelectorAll('[data-dash-focus]')].find(el => el.dataset.dashFocus === focus)?.focus({ preventScroll:true });
  return true;
}
function drawDashboard() {
  const page = $('#dashboardPage');
  if (!page || !dashboardAt()) return;
  const body = $('#dashboardBody', page), previous = $('#dashboardPlot', body)?.scrollLeft;
  const error = $('#dashboardError', page), retryFocused = error.contains(document.activeElement);
  dashReplace(error, DASH.error ? `<div class="dash-card dash-error"><span role="status">${DASH.data ? 'Could not refresh Dashboard.' : 'Could not load Dashboard.'}</span><button type="button" class="btn sm" data-act="dashboard-retry">Try again</button></div>` : '');
  if (!DASH.error && retryFocused) $('#projbar .dash-period [aria-pressed="true"]')?.focus({ preventScroll:true });
  if (dashReplace(body, dashboardHTML())) {
    const plot = $('#dashboardPlot', page);
    if (plot) plot.scrollLeft = previous ?? plot.scrollWidth;
    const picked = DASH.day && $(`.dash-day[data-day="${DASH.day}"]`, page);
    if (picked) showDashboardDay(picked);
  }
  // Uptime and memory change on every refresh; only this card is redrawn for them.
  dashReplace($('#dashboardRuntime', page), dashRuntime(DASH.data?.runtime));
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(page);
}

function stopDashboard() {
  clearTimeout(DASH.timer);
  DASH.timer = null;
  DASH.request?.abort();
  DASH.request = null;
}
async function refreshDashboard() {
  if (!dashboardVisible() || DASH.request) return;
  clearTimeout(DASH.timer);
  const request = new AbortController();
  DASH.request = request;
  try {
    const answer = await api(`/dashboard?days=${DASH.days}`, { signal:request.signal });
    if (request.signal.aborted || !dashboardVisible()) return;
    if (!answer?.held && (!answer?.totals || !Array.isArray(answer.projects))) throw new Error('Invalid Dashboard response');
    DASH.data = answer;
    DASH.error = false;
    renderRail();
  } catch {
    if (request.signal.aborted || !dashboardVisible()) return;
    DASH.error = true;
  } finally {
    if (DASH.request === request) {
      DASH.request = null;
      if (dashboardVisible()) {
        drawDashboard();
        DASH.timer = setTimeout(refreshDashboard, DASH_REFRESH_MS);
      }
    }
  }
}
function renderDashboard(view) {
  if (!dashboardAt()) return false;
  const same = outsideShown.page === 'dashboard' && Boolean($('#dashboardPage', view));
  if (!same) {
    document.body.classList.remove('is-full', 'has-desk', 'on-line');
    unmountLine(); SHEET?.destroy(); SHEET = null;
    window.MeetCueMap?.unmountAll(view);
    DASH.data = null;
    DASH.error = false;
    view.innerHTML = '<div class="dash-page" id="dashboardPage"><div id="dashboardError"></div><div id="dashboardBody"></div></div>';
    bindDashboardChart($('#dashboardBody', view));
    view.scrollTop = 0;
    outsideShown = { page:'dashboard' };
  }
  refreshChrome();
  document.title = `${dashT('Dashboard')} · PenEcho Lines`;
  drawDashboard();
  if (!same) void refreshDashboard();
  return true;
}

ACT['open-dashboard'] = () => {
  if (HOSTED) return;
  if (typeof EMBED !== 'undefined' && EMBED) { embedTell({ leave:'/projects.html#dashboard' }); return; }
  closeSwitcher();
  if (typeof setRailDrawer === 'function') setRailDrawer(false);
  if (dashboardHash(location.hash)) void refreshDashboard();
  else location.hash = 'dashboard';
};
ACT['dashboard-period'] = el => {
  const days = Number(el.dataset.days);
  if (!dashboardAt() || DASH.days === days || !DASH_PERIODS.some(([value]) => value === days)) return;
  stopDashboard();
  DASH.days = days;
  DASH.data = null;
  DASH.error = false;
  DASH.day = '';
  try { localStorage.setItem(DASH_PERIOD_KEY, String(days)); } catch { /* Keep the choice for this tab. */ }
  renderProjbar();
  $('#projbar [data-days="' + days + '"]')?.focus({ preventScroll:true });
  drawDashboard();
  return refreshDashboard();
};
ACT['dashboard-metric'] = el => {
  const metric = el.dataset.metric;
  if (!DASH_METRICS.some(([key]) => key === metric)) return;
  DASH.metric = metric;
  drawDashboard();
  if (el.closest('.dash-kpis')) $('.dash-chart')?.scrollIntoView?.({ block:'nearest', behavior:'smooth' });
};
ACT['dashboard-filter'] = el => {
  const filter = el.dataset.filter;
  if (!DASH_FILTERS.some(([key]) => key === filter)) return;
  DASH.filter = filter;
  DASH.linesAll = false;
  drawDashboard();
  if (el.closest('.dash-kpis')) $('#dashboardLines')?.scrollIntoView?.({ block:'start', behavior:'smooth' });
};
ACT['dashboard-day'] = el => {
  if (DASH.day === el.dataset.day) {
    DASH.day = '';
    el.setAttribute('aria-pressed', 'false');
    return showDashboardDay(el);
  }
  showDashboardDay(el, true);
};
ACT['dashboard-lines-all'] = () => { DASH.linesAll = true; drawDashboard(); };
ACT['dashboard-recent-all'] = () => { DASH.recentAll = true; drawDashboard(); };
ACT['dashboard-retry'] = () => refreshDashboard();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopDashboard();
  else void refreshDashboard();
});
addEventListener('pagehide', stopDashboard);
addEventListener('pageshow', event => { if (event.persisted) void refreshDashboard(); });
