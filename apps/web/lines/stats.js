// Statistics: calm project overview — spend, savings, tokens, one unified Agents view, quick rating queue, and model prices.
// Every number in #statsBody and #statsRate is counted from project state already on this computer; nothing here calls a model.
'use strict';

(function (root) {
  const pricing = typeof module !== 'undefined' && module.exports ? require('../../../packages/shared/work-pricing.js') : WORK_PRICING;
  const { FAILS, labelMs, tookMs, median, outcomeOf } = typeof module !== 'undefined' && module.exports ? require('../../../packages/shared/work-times.js') : WORK_TIMES;
  const showCost = () => typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const usd = value => value == null ? '—' : value > 0 && value < .0001 ? '&lt;$0.0001' : `$${value.toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:value > 0 && value < .01 ? 4 : 2 })}`;
  const STATS_STATE = { period:'30d', agent:'all', sort:'works', open:'', lineSort:'works', day:'', rateAll:false, agentsAll:false, dayBy:'', indexKind:'all', indexView:'', exampleView:'', exampleProject:'' };
  // Step-aligned categories in workflow order, each with its own colour (checked for colour-blind separation in stats.css).
  const JOB_KINDS = [
    ['plan', 'Plan'],
    ['research', 'Research'],
    ['design', 'Design'],
    ['build', 'Build'],
    ['check', 'Check'],
    ['write', 'Write'],
  ];
  const LEGACY_KIND_MAP = { code:'build', fix:'build', chat:'plan', idea:'plan', docs:'write', doc:'write', learn:'write', learning:'write', test:'check', tests:'check', verify:'check', audit:'check', slides:'design', data:'research' };
  const CLOUD_FALLBACK_KIND = { plan:'chat', research:'research', design:'design', build:'code', check:'code', write:'docs' };
  const normJobKind = raw => {
    const k = String(raw || '').trim().toLowerCase();
    if (!k || k === 'review') return '';
    return JOB_KINDS.some(([id]) => id === k) ? k : (LEGACY_KIND_MAP[k] || '');
  };
  const DAY = 86400000;
  const RATED_ENOUGH = 5;
  const RATE_SHOWN = 7, AGENTS_SHOWN = 10;
  const PERIODS = [['today', 'Today', 1], ['7d', '7 days', 7], ['30d', '30 days', 30], ['all', 'All', 0]];
  const FAILS_SET = new Set(FAILS);
  const RESULT = { done:'Finished', error:'Error', limit:'Token limit', stopped:'Stopped', discarded:'Discarded', active:'Working', wait:'Needs you', todo:'Waiting its turn' };
  const LINE_KINDS = [
    ['working', 'Working', 'var(--c-run)'], ['waiting', 'Needs you', 'var(--amber-mark)'], ['ready', 'Ready', 'var(--c-ask)'],
    ['notes', 'Notes only', 'var(--line2)'], ['queued', 'Not started', 'var(--ink4, #b8bec8)'],
    ['done', 'Finished', 'var(--c-end)'], ['stopped', 'Stopped', 'var(--red)'], ['archived', 'Archived', '#64748b'],
  ];
  const LINE_OF_STATUS = { working:'working', waiting:'waiting', ready:'ready', notes:'notes', 'not-started':'queued', done:'done', stopped:'stopped', landed:'done', closed:'archived' };
  const OWN_SCORE = { good:4.5, bad:2 };

  // ---------- Small helpers, with stand-ins so the counting also runs outside the page (tests) ----------
  const escHtml = s => typeof esc === 'function' ? esc(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const icon = (name, size) => typeof ic === 'function' ? ic(name, size) : '';
  function agentMeta(id) {
    if (typeof agentInfo === 'function') return agentInfo(id);
    const name = String(id || 'Agent');
    return { id, name:name[0].toUpperCase() + name.slice(1), mono:name.slice(0, 2), color:'#5b6472' };
  }
  const avatar = (id, size = 22) => typeof av === 'function' ? av(id, size) : `<span class="av" style="--av:${escHtml(agentMeta(id).color)};--s:${size}px">${escHtml(agentMeta(id).mono)}</span>`;
  const linesOf = p => !p ? [] : typeof allLines === 'function' ? allLines(p) : [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])];
  const YOURS = new Set(['ask', 'note', 'canvas', 'meeting', 'merge', 'deliver']);
  const isWorkStep = s => s && !s.unsent && (typeof LINE_STATUS !== 'undefined' ? LINE_STATUS.isWork(s) : !YOURS.has(s.kind));
  const needsYou = l => typeof LINE_STATUS !== 'undefined' ? LINE_STATUS.lineNeedsYou(l) : !l.archived && (l.status === 'waiting' || Boolean(l.asking));
  const titleOf = l => l.title || l.name || l.slug || 'Task';
  const displayRunLabel = raw => (typeof displayStepLabel === 'function' ? displayStepLabel(raw) : String(raw || '').replace(/^Work(?=$|\s+\d+$)/, 'Run'));
  function dayStart(ms) { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function dayKey(ms) { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  const fmt = n => n == null ? '—' : n >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
  const round1 = n => n == null ? null : Math.round(n * 10) / 10;
  function fmtTime(ms) {
    if (!(ms > 0)) return '—';
    const min = Math.round(ms / 6e4);
    return min < 1 ? `${Math.max(1, Math.round(ms / 1e3))} s` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  }
  const whenText = ms => !ms ? '' : typeof shortWhen === 'function' ? shortWhen(ms) : new Date(ms).toLocaleDateString([], { month:'short', day:'numeric' });
  // The orchestrator's score is 1 to 5 to one decimal.
  const orchScoreOf = value => { const n = Number(value); return value != null && value !== '' && n >= 1 && n <= 5 ? n : null; };
  function combinedScore(orchScore, ownRating) {
    const orch = orchScoreOf(orchScore);
    const own = OWN_SCORE[ownRating] ?? null;
    return orch == null ? own : own == null ? orch : (orch + 2 * own) / 3;
  }

  function tokensOf(t) {
    if (!t || t.inputTokens == null) return null;
    const cache = t.cacheReadInputTokens || 0, newIn = Math.max(0, t.inputTokens - cache), out = t.outputTokens || 0;
    return { newIn, out, cache, used:newIn + out };
  }
  function savingsOf(works) {
    const rows = works.map(w => w.cost).filter(Boolean);
    if (!rows.length) return null;
    const sum = (side, key) => rows.reduce((n, r) => n + (r[side]?.[key] || 0), 0);
    const share = (a, b) => b > 0 ? Math.round(1000 * (b - a) / b) / 10 : null;
    const fresh = sum('fresh', 'tokensIn'), resumed = sum('resumed', 'tokensIn');
    // Dollars when every Work's price is saved: Works of models priced apart only add up as money.
    const priced = rows.every(r => r.fresh?.usd != null && r.resumed?.usd != null);
    return { works:rows.length, fewer:resumed - fresh, tokensPercent:share(fresh, resumed), costPercent:priced ? share(sum('fresh', 'usd'), sum('resumed', 'usd')) : share(sum('fresh', 'cost'), sum('resumed', 'cost')) };
  }
  const LINE_OF_STATE = { working:'working', wait:'waiting', ready:'ready', notes:'notes', backlog:'queued', landed:'done', error:'stopped' };
  function lineKind(l) {
    if (l.status === 'closed' || l.archived || l.closed) return 'archived';
    if (l.status === 'landed') return LINE_OF_STATUS.landed;
    if (needsYou(l)) return 'waiting';
    if (LINE_OF_STATUS[l.status]) return LINE_OF_STATUS[l.status];
    const state = typeof LINE_STATUS !== 'undefined' ? LINE_STATUS.lineState(l) : (l.status === 'paused' ? 'error' : 'working');
    return LINE_OF_STATE[state] || 'working';
  }
  function periodStart(period, now) {
    const days = PERIODS.find(x => x[0] === period)?.[2] || 0;
    return days ? dayStart(now) - (days - 1) * DAY : 0;
  }
  function periodDays(period = STATS_STATE.period) {
    return PERIODS.find(x => x[0] === period)?.[2] || 0;
  }
  function sumOf(works) {
    let done = 0, ended = 0, good = 0, bad = 0, rateable = 0;
    let orchSum = 0, orchCount = 0, combSum = 0, combCount = 0;
    let usedSum = 0, cacheSum = 0, measuredCount = 0;
    let totalCost = 0, pricedCount = 0, add = 0, del = 0;
    const durs = [], lineIds = new Set();
    const fails = { error:0, limit:0, stopped:0, discarded:0 };
    for (let i = 0; i < works.length; i++) {
      const w = works[i];
      if (w.outcome === 'done') done++;
      else if (Object.prototype.hasOwnProperty.call(fails, w.outcome)) fails[w.outcome]++;
      if (w.ended) {
        ended++;
        if (w.durMs > 0) durs.push(w.durMs);
      }
      if (w.rating === 'good') good++;
      else if (w.rating === 'bad') bad++;
      const orch = orchScoreOf(w.orchScore);
      if (orch != null) { orchSum += orch; orchCount++; }
      const comb = combinedScore(w.orchScore, w.rating);
      if (comb != null) { combSum += comb; combCount++; }
      if (w.tokens) {
        measuredCount++;
        usedSum += w.tokens.used;
        cacheSum += w.tokens.cache;
      }
      if (w.estimatedCost != null) {
        pricedCount++;
        totalCost += w.estimatedCost;
      }
      if (w.canRate) rateable++;
      if (w.diff) {
        add += w.diff.add || 0;
        del += w.diff.del || 0;
      }
      lineIds.add(w.lineId);
    }
    const used = measuredCount ? usedSum : null;
    const cost = pricedCount ? totalCost : null;
    return {
      works:works.length, done, ended, failed:ended - done, good, bad, rated:good + bad,
      score:orchCount ? round1(orchSum / orchCount) : null,
      scored:orchCount,
      rating:combCount ? round1(combSum / combCount) : null,
      combinedRated:combCount,
      estimatedCost:cost, priced:pricedCount,
      costPerWork:pricedCount ? totalCost / pricedCount : null,
      rateable,
      finishedPct:ended ? Math.round(100 * done / ended) : null, goodPct:good + bad ? Math.round(100 * good / (good + bad)) : null,
      tokens:used, cache:measuredCount ? cacheSum : null,
      tokensPerWork:measuredCount ? Math.round(usedSum / measuredCount) : null,
      perGood:used != null && good ? used / good : null,
      typicalMs:median(durs),
      add, del,
      lines:lineIds.size,
      fails,
    };
  }

  // ---------- Counting ----------
  function currentPricesSig(p, optsPrices) {
    if (Array.isArray(optsPrices)) return optsPrices.length ? JSON.stringify(optsPrices) : '';
    const parts = [];
    if (typeof S !== 'undefined' && S?.prices != null) {
      parts.push(typeof S.prices === 'string' ? S.prices : JSON.stringify(S.prices));
    }
    if (typeof PRICES !== 'undefined' && PRICES) {
      if (PRICES.changes) parts.push(`c:${PRICES.changes}`);
      if (Array.isArray(PRICES.data?.models) && PRICES.data.models.length) parts.push(JSON.stringify(PRICES.data.models));
    }
    if (typeof ORCH !== 'undefined' && ORCH && ORCH.project === p?.id && Array.isArray(ORCH.stats?.models) && ORCH.stats.models.length) {
      parts.push(JSON.stringify(ORCH.stats.models));
    }
    return parts.join('|');
  }
  function liveTelemetrySig(p, liveRefs) {
    const tel = typeof S !== 'undefined' && p?.id ? S?.telemetry?.[p.id] : null;
    let sig = tel ? `${tel.seq ?? ''}|${Array.isArray(tel.runs) ? tel.runs.map(r => `${r?.slug || ''}:${r?.stepId || ''}:${r?.now || ''}:${r?.heardAt || ''}:${r?.asking ? 1 : 0}`).join(',') : ''}` : '';
    if (liveRefs?.length) {
      for (let i = 0; i < liveRefs.length; i++) {
        const { l, s } = liveRefs[i];
        sig += `|${l.id}:${l.status || ''}:${l.runNow || ''}:${l.heardAt || ''}:${s ? `${s.id}:${s.state || ''}:${s.now || ''}:${s.why || ''}:${s.heardAt || ''}` : ''}`;
      }
    }
    return sig;
  }
  const STATS_CACHE = new WeakMap();
  function computeProjectStats(p, opts = {}) {
    const now = opts.now || Date.now(), period = opts.period || STATS_STATE.period, agent = opts.agent || 'all';
    const prices = opts.prices
      ?? (typeof S !== 'undefined' && Array.isArray(S?.prices) ? S.prices : null)
      ?? (typeof PRICES !== 'undefined' && Array.isArray(PRICES?.data?.models) ? PRICES.data.models : null)
      ?? (typeof ORCH !== 'undefined' && ORCH.project === p?.id ? ORCH.stats?.models : null)
      ?? [];
    const pricesSig = opts.prices ? (prices.length ? JSON.stringify(prices) : '') : currentPricesSig(p);
    const dKey = dayKey(now);
    const cacheKey = `${p?.rev ?? ''}|${period}|${agent}|${pricesSig}|${dKey}`;
    let pCache = p && typeof p === 'object' ? STATS_CACHE.get(p) : null;
    if (pCache && pCache.has(cacheKey)) {
      const cached = pCache.get(cacheKey);
      if (cached && cached.liveSig === liveTelemetrySig(p, cached.liveRefs)) return cached.result;
    }

    const since = periodStart(period, now), all = linesOf(p);
    const priceCache = new Map(), dayKeyCache = new Map();
    const fastDayKey = ms => {
      if (!ms) return '';
      const q = Math.floor(ms / 900000);
      let k = dayKeyCache.get(q);
      if (k === undefined) dayKeyCache.set(q, k = dayKey(ms));
      return k;
    };
    const fastPrice = m => {
      if (!m || !prices.length) return null;
      let v = priceCache.get(m);
      if (v === undefined) priceCache.set(m, v = pricing.priceFor(m, prices));
      return v;
    };
    const lineByIdMap = new Map(), lineKindMap = new Map(), liveLineIds = new Set();
    const everyWork = [], live = [], liveRefs = [];
    for (let li = 0; li < all.length; li++) {
      const l = all[li];
      lineByIdMap.set(l.id, l);
      const kind = lineKind(l);
      lineKindMap.set(l.id, kind);
      const stations = l.stations || [];
      for (let si = 0; si < stations.length; si++) {
        const s = stations[si];
        if (!isWorkStep(s)) continue;
        const outcome = outcomeOf(s), id = String(s.agent || l.agent || 'agent').replace(/^@/, '');
        if (outcome === 'todo' && !s.startedAt) continue;
        const time = s.endedAt || s.startedAt || labelMs(s.when);
        const durMs = s.startedAt && s.endedAt > s.startedAt ? s.endedAt - s.startedAt : tookMs(s.took);
        const startup = s.tokens?.startup;
        const model = pricing.modelOf(s), effort = s.picked?.effort || s.selected?.effort || '';
        const isReview = s.kind === 'review' || s.isReview;
        const w = {
          lineId:l.id, lineTitle:titleOf(l), lineKind:kind, stepId:s.id, label:typeof stepLabel === 'function' ? stepLabel(s) : displayRunLabel(s.label) || 'Run',
          agent:id, savedAgent:s.savedAgent || '', model, effort,
          estimatedCost:pricing.estimate(s.tokens, fastPrice(pricing.priceModelOf(s))), outcome, ended:outcome === 'done' || FAILS_SET.has(outcome),
          live:outcome === 'active' || outcome === 'wait', time, day:time ? fastDayKey(time) : '', durMs, tokens:tokensOf(s.tokens),
          cost:startup?.status === 'compared' && startup.cost ? startup.cost : null, diff:s.diff || null,
          rating:!isReview && (s.rating === 'good' || s.rating === 'bad') ? s.rating : '', note:isReview ? '' : s.ratingNote || '', ratedAt:isReview ? 0 : labelMs(s.ratedAt),
          orchScore:isReview ? null : s.orchScore, orchNote:isReview ? '' : s.orchNote || '',
          canRate:!isReview && (s.state === 'done' || s.state === 'off'), carriedFrom:s.carriedFrom?.agent ? String(s.carriedFrom.agent).replace(/^@/, '') : '',
          now:s.now || '', why:s.why || '',
        };
        everyWork.push(w);
        if (w.live || (s.state === 'error' && l.status === 'stopped')) {
          liveLineIds.add(l.id);
          liveRefs.push({ l, s });
          live.push({ ...w, status:outcome === 'active' ? 'working' : outcome === 'wait' ? 'waiting' : 'failed' });
        }
      }
      if (kind === 'waiting' && !liveLineIds.has(l.id)) {
        let last = null;
        for (let si = stations.length - 1; si >= 0; si--) if (isWorkStep(stations[si])) { last = stations[si]; break; }
        liveLineIds.add(l.id);
        liveRefs.push({ l, s:last });
        live.push({ lineId:l.id, lineTitle:titleOf(l), stepId:last?.id || '', agent:String(last?.agent || l.agent || 'agent').replace(/^@/, ''), status:'waiting', why:'' });
      }
    }
    const periodWorks = [];
    const rescuedByAgent = new Map(), handedOffByAgent = new Map();
    for (let i = 0; i < everyWork.length; i++) {
      const w = everyWork[i];
      if (!(w.live || (since ? w.time >= since : true))) continue;
      periodWorks.push(w);
      if (w.carriedFrom && w.carriedFrom !== w.agent && w.outcome === 'done') {
        rescuedByAgent.set(w.agent, (rescuedByAgent.get(w.agent) || 0) + 1);
        handedOffByAgent.set(w.carriedFrom, (handedOffByAgent.get(w.carriedFrom) || 0) + 1);
      }
    }
    const works = agent === 'all' ? periodWorks : periodWorks.filter(w => w.agent === agent);
    works.sort((a, b) => b.time - a.time);
    const totals = sumOf(works);
    totals.saved = savingsOf(works);

    // Single-pass O(W) indexing over sorted works & live entries.
    const worksByLine = new Map(), worksByAgent = new Map(), worksByModel = new Map();
    const notesByAgent = new Map(), groups = new Map(), toRate = [];
    for (let i = 0; i < works.length; i++) {
      const w = works[i];
      let bl = worksByLine.get(w.lineId);
      if (!bl) worksByLine.set(w.lineId, bl = []);
      bl.push(w);

      let ba = worksByAgent.get(w.agent);
      if (!ba) worksByAgent.set(w.agent, ba = []);
      ba.push(w);

      const m = w.model || 'Not recorded';
      let bm = worksByModel.get(m);
      if (!bm) worksByModel.set(m, bm = []);
      bm.push(w);

      const mLower = (w.model || '').toLowerCase();
      const gId = `${w.agent}\0${mLower}\0${w.effort || ''}`;
      let g = groups.get(gId);
      if (!g) groups.set(gId, g = { key:JSON.stringify([w.agent, mLower, w.effort || '']), runner:w.agent, name:agentMeta(w.agent).name, model:w.model || '', effort:w.effort || '', items:[] });
      g.items.push(w);

      if (w.canRate && !w.rating) toRate.push(w);
      if (w.rating && w.note) {
        let na = notesByAgent.get(w.agent);
        if (!na) notesByAgent.set(w.agent, na = []);
        na.push(w);
      }
    }

    const liveByAgent = new Map();
    const nowList = agent === 'all' ? live : [];
    for (let i = 0; i < live.length; i++) {
      const x = live[i];
      if (agent !== 'all' && x.agent === agent) nowList.push(x);
      if (x.status === 'working' || x.status === 'waiting') {
        let slot = liveByAgent.get(x.agent);
        if (!slot) liveByAgent.set(x.agent, slot = { working:false, waiting:false });
        if (x.status === 'working') slot.working = true;
        else slot.waiting = true;
      }
    }

    const agentIds = [...worksByAgent.keys()];
    if (agent !== 'all' && !worksByAgent.has(agent)) agentIds.push(agent);
    const agents = agentIds.map(id => {
      const mine = worksByAgent.get(id) || [], sum = sumOf(mine);
      const byM = new Map();
      for (let i = 0; i < mine.length; i++) {
        const w = mine[i], m = w.model || 'Not recorded';
        let list = byM.get(m);
        if (!list) byM.set(m, list = []);
        list.push(w);
      }
      const models = [...byM.entries()].map(([m, list]) => ({ model:m, ...sumOf(list) })).sort((a, b) => b.works - a.works);
      const liveState = liveByAgent.get(id);
      return {
        id, name:agentMeta(id).name, color:agentMeta(id).color, ...sum, models,
        working:Boolean(liveState?.working), waiting:Boolean(liveState?.waiting),
        share:totals.works ? Math.round(100 * sum.works / totals.works) : 0,
        rescued:rescuedByAgent.get(id) || 0,
        handedOff:handedOffByAgent.get(id) || 0,
      };
    });
    const enough = agents.filter(a => a.rated >= RATED_ENOUGH);
    const best = enough.length > 1 ? enough.reduce((a, b) => (b.goodPct > a.goodPct ? b : a)).id : '';
    const enoughGood = enough.filter(a => a.perGood != null);
    const least = enoughGood.length > 1 ? enoughGood.reduce((a, b) => (b.perGood < a.perGood ? b : a)).id : '';

    // Unified per-(agent, model, effort) rows used when hosted or standalone without Orchestrator stats.
    const agentModels = [...groups.values()].map(g => {
      const sum = sumOf(g.items);
      let running = 0;
      for (let i = 0; i < g.items.length; i++) if (g.items[i].live) running++;
      return {
        key:g.key, runner:g.runner, name:g.name, model:g.model, effort:g.effort,
        running, ...sum,
      };
    }).sort((a, b) => b.works - a.works || a.name.localeCompare(b.name));

    const lines = [];
    const breakdownCounts = Object.create(null);
    for (let i = 0; i < all.length; i++) {
      const l = all[i];
      const mine = worksByLine.get(l.id);
      if (!mine && !(agent === 'all' && (!since || (l.lastActivityAt || l.updatedAt || labelMs(l.started)) >= since))) continue;
      const kind = lineKindMap.get(l.id);
      const list = mine || [];
      let issues = 0, tokens = 0;
      for (let j = 0; j < list.length; j++) {
        const w = list[j];
        if (FAILS_SET.has(w.outcome) || w.rating === 'bad') issues++;
        if (w.tokens?.used) tokens += w.tokens.used;
      }
      lines.push({
        id:l.id, title:titleOf(l), kind,
        works:list.slice().sort((a, b) => a.time - b.time),
        issues, tokens,
      });
      breakdownCounts[kind] = (breakdownCounts[kind] || 0) + 1;
    }
    const breakdown = LINE_KINDS.map(([k, label, color]) => ({ kind:k, label, color, count:breakdownCounts[k] || 0 })).filter(x => x.count);

    const models = [...worksByModel.entries()].map(([m, mine]) => {
      const by = Object.create(null);
      for (let i = 0; i < mine.length; i++) {
        const ag = mine[i].agent;
        by[ag] = (by[ag] || 0) + 1;
      }
      let topAgent = '', topCount = -1;
      for (const [ag, cnt] of Object.entries(by)) if (cnt > topCount) { topCount = cnt; topAgent = ag; }
      return { model:m, agent:topAgent, ...sumOf(mine) };
    }).sort((a, b) => b.works - a.works);

    const why = agents.map(a => ({
      id:a.id, name:a.name, fails:a.fails,
      notes:(notesByAgent.get(a.id) || []).slice().sort((x, y) => (y.ratedAt || y.time) - (x.ratedAt || x.time)),
    })).filter(x => x.notes.length || FAILS.some(k => x.fails[k]));

    const days = dayColumns(period, now, works);
    const agentChoiceSet = new Set();
    for (let i = 0; i < periodWorks.length; i++) agentChoiceSet.add(periodWorks[i].agent);
    if (agent !== 'all') agentChoiceSet.add(agent);
    let openLines = 0;
    if (typeof MAP_FILTERS !== 'undefined') {
      for (let i = 0; i < lines.length; i++) if (!MAP_FILTERS.done(null, lineByIdMap.get(lines[i].id))) openLines++;
    } else {
      for (let i = 0; i < lines.length; i++) {
        const k = lines[i].kind;
        if (k === 'working' || k === 'waiting' || k === 'ready') openLines++;
      }
    }
    const result = { period, agent, since, totals, now:nowList, agents, agentModels, best, least, lines, breakdown, models, why, toRate, days, works,
      agentChoices:[...agentChoiceSet], openLines };
    if (p && typeof p === 'object') {
      if (!pCache) STATS_CACHE.set(p, pCache = new Map());
      pCache.set(cacheKey, { result, liveRefs, liveSig:liveTelemetrySig(p, liveRefs) });
    }
    return result;
  }
  function dayColumns(period, now, works) {
    let n = PERIODS.find(x => x[0] === period)?.[2] || 0;
    if (!n) {
      let oldest = now;
      for (let i = 0; i < works.length; i++) if (works[i].time && works[i].time < oldest) oldest = works[i].time;
      n = Math.max(14, Math.min(90, Math.round((dayStart(now) - dayStart(oldest)) / DAY) + 1));
    }
    return Array.from({ length:n }, (_, i) => { const ms = dayStart(now) - (n - 1 - i) * DAY; return { key:dayKey(ms), ms, ago:n - 1 - i }; });
  }

  // ---------- Page rendering ----------
  // Your Experience Rate (method 7.0) of one model and effort: score and 95% range from 5 feedback Runs on this computer
  // (agent-index.js MIN_RATED), and never a number below.
  const EXP_MIN = 5;
  function experienceCellHTML(e) {
    if (!e || typeof e !== 'object') return '<span class="sx-muted">—</span>';
    const n = Number(e.settingN ?? e.n) || 0;
    if (n < EXP_MIN || !Number.isFinite(e.score) || !Number.isFinite(e.low) || !Number.isFinite(e.high)) return `<span class="sx-muted">—</span><small>${n} / ${EXP_MIN} feedback Runs</small>`;
    const pct = Math.round(Math.max(0, Math.min(100, e.score)));
    const top = e.topGroup ? ' <em class="sx-top-group">Top group</em>' : '';
    return `<div class="sx-rating-cell"><span class="sx-rating-val">${e.score.toFixed(1)}</span><span class="sx-rbar" aria-hidden="true"><i style="width:${pct}%"></i></span></div><small>${e.status === 'preliminary' ? 'Preliminary ' : ''}${e.low.toFixed(1)}–${e.high.toFixed(1)}</small>${top}`;
  }
  const rateButtons = w => !w.canRate ? '' : `<span class="sx-rate" role="group" aria-label="Rate ${escHtml(w.label)}">
    <button type="button" class="sx-rb is-good" data-act="work-rate" data-line="${escHtml(w.lineId)}" data-step="${escHtml(w.stepId)}" data-rating="good" aria-pressed="${w.rating === 'good'}" aria-label="Good" title="Good">${icon('thumbUp', 14)}</button>
    <button type="button" class="sx-rb is-bad" data-act="work-rate" data-line="${escHtml(w.lineId)}" data-step="${escHtml(w.stepId)}" data-rating="bad" aria-pressed="${w.rating === 'bad'}" aria-label="Not good" title="Not good">${icon('thumbDown', 14)}</button></span>`;
  const workLink = (w, words) => `<button type="button" class="sx-link" data-act="open-step" data-line="${escHtml(w.lineId)}" data-step="${escHtml(w.stepId)}">${escHtml(words)}</button>`;
  const card = (cls, head, body) => `<section class="sx-card ${cls}">${head ? `<header class="sx-hd">${head}</header>` : ''}${body}</section>`;

  // High-signal KPIs: volume, quality rating, typical completion time, and tokens (cost/savings hidden in 1.5.2).
  function totalsHTML(st) {
    const t = st.totals, k = t.saved;
    const working = (st.now || []).filter(x => x.status === 'working').length;
    const lineCount = st.lineCount ?? st.lines?.length ?? 0;
    const worksSub = [working ? `${working} working now` : '', `${lineCount} Task${lineCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    // The project's Experience Rate: the share of its feedback Runs that gave you what you wanted, from 5 of them.
    const ex = t.experience, exN = Number(ex?.n) || 0;
    const ratingVal = exN >= EXP_MIN && Number.isFinite(ex.average) ? ex.average.toFixed(1) : '—';
    const ratingSub = exN ? `${exN} feedback Run${exN === 1 ? '' : 's'}` : 'No feedback yet';
    if (!showCost()) {
      const timeSub = t.done ? `${t.done} finished${t.finishedPct != null ? ` · ${t.finishedPct}%` : ''}` : 'No finished Runs yet';
      const cells = [
        ['Runs', t.works, worksSub],
        ['Experience Rate', ratingVal, ratingSub],
        ['Typical time', fmtTime(t.typicalMs), timeSub],
        ['Tokens', fmt(t.tokens), t.cache == null ? 'Not reported' : `${fmt(t.cache)} cache reads`],
      ];
      return `<section class="sx-card sx-sum is-4" aria-label="Totals">${cells.map(([label, value, sub]) => `<div><span>${label}</span><b>${value}</b><small>${sub}</small></div>`).join('')}</section>`;
    }
    const cells = [
      ['Est. cost (USD)', usd(t.estimatedCost), t.works ? `${t.priced} of ${t.works} Runs priced` : 'No Runs yet'],
      ['Saved', k?.costPercent == null ? '—' : `${Math.round(k.costPercent)}%`, k?.costPercent == null ? 'Nothing compared yet' : `less cost · ${k.fewer >= 0 ? '≈ ' + fmt(k.fewer) + ' fewer' : '≈ ' + fmt(-k.fewer) + ' more'} tokens`],
      ['Tokens', fmt(t.tokens), t.cache == null ? 'Not reported' : `${fmt(t.cache)} cache reads`],
      ['Runs', t.works, worksSub],
      ['Experience Rate', ratingVal, ratingSub],
    ];
    return `<section class="sx-card sx-sum" aria-label="Totals">${cells.map(([label, value, sub]) => `<div><span>${label}</span><b>${value}</b><small>${sub}</small></div>`).join('')}</section>`;
  }

  // Hosted / standalone fallback: ONE unified Agents & models card (never rendered beside #statsRecord on local).
  const HOSTED_SORTS = {
    name:a => `${a.name} ${a.model}`.toLowerCase(),
    works:a => -a.works,
    rating:a => -((Number(a.experience?.settingN ?? a.experience?.n) || 0) >= EXP_MIN && Number.isFinite(a.experience?.score) ? a.experience.score : -1),
    time:a => a.typicalMs || Infinity,
    tokens:a => -(a.tokensPerWork ?? -1),
    cost:a => -(a.costPerWork ?? -1),
  };
  function hostedAgentsHTML(st) {
    const costOn = showCost();
    const sortKey = !costOn && STATS_STATE.sort === 'cost' ? 'works' : STATS_STATE.sort;
    const by = HOSTED_SORTS[sortKey] || HOSTED_SORTS.works;
    const rows = [...st.agentModels].sort((a, b) => { const x = by(a), y = by(b); return x < y ? -1 : x > y ? 1 : b.works - a.works; });
    const shown = STATS_STATE.agentsAll ? rows : rows.slice(0, AGENTS_SHOWN);
    const cols = [
      ['name', 'Agent'],
      ['works', 'Runs'],
      ['rating', 'Experience Rate'],
      ['time', 'Time', 'sx-wide'],
      ['tokens', 'Tokens / Run', 'sx-wide'],
      ...(costOn ? [['cost', 'Est. cost']] : []),
    ];
    const head = `<tr>${cols.map(([k, label, cls]) => `<th class="${cls || ''}" aria-sort="${sortKey === k ? 'ascending' : 'none'}"><button type="button" class="sx-th${sortKey === k ? ' on' : ''}" data-act="stats-sort" data-sort="${k}">${label}</button></th>`).join('')}</tr>`;
    const body = shown.map(a => {
      const sub = [a.model, a.effort ? `${a.effort} effort` : ''].filter(Boolean).join(' · ');
      const costCell = a.costPerWork != null
        ? `${usd(a.costPerWork)}${a.works > 1 && a.estimatedCost != null ? `<small>${usd(a.estimatedCost)} total</small>` : ''}`
        : '—';
      return `<tr>
        <td><span class="sx-who">${avatar(a.runner, 22)}<span><b>${escHtml(a.name)}</b>${sub ? `<small>${escHtml(sub)}</small>` : ''}</span></span></td>
        <td class="sx-num">${a.works}${a.running ? `<small>${a.running} working</small>` : ''}</td>
        <td class="sx-num">${experienceCellHTML(a.experience)}</td>
        <td class="sx-num sx-wide">${fmtTime(a.typicalMs)}</td>
        <td class="sx-num sx-wide">${fmt(a.tokensPerWork)}</td>${costOn ? `
        <td class="sx-num">${costCell}</td>` : ''}
      </tr>`;
    }).join('');
    const more = rows.length > AGENTS_SHOWN ? `<button type="button" class="sx-showall" data-act="stats-agents-all">${STATS_STATE.agentsAll ? 'Show fewer' : `Show all ${rows.length} agents`}</button>` : '';
    const subCopy = costOn ? 'Per agent, model and effort · Experience Rate, tokens and cost' : 'Per agent, model and effort · Experience Rate, time and tokens';
    return card('sx-agents', `<div><h2>Agents</h2><p class="sx-muted">${subCopy}</p></div>`, rows.length ? `<div class="sx-scroll"><table class="sx-table">${head}${body}</table></div>${more}` : '<p class="sx-muted">No Runs in this period.</p>');
  }

  function rateHTML(st) {
    if (!st.toRate?.length) return '';
    const total = st.toRateTotal ?? st.toRate.length;
    const list = STATS_STATE.rateAll ? st.toRate : st.toRate.slice(0, RATE_SHOWN);
    const loadingMore = Boolean(STATS_STATE.rateAll && st.toRate.length < total);
    const rows = list.map(w => `<div class="sx-rq">${avatar(w.agent, 22)}<span class="sx-rq-t">${workLink(w, `${w.lineTitle} · ${displayRunLabel(w.label)}`)}</span><span class="sx-muted sx-num">${escHtml(whenText(w.time))}</span>${rateButtons(w)}</div>`).join('');
    const more = total > RATE_SHOWN ? `<button type="button" class="sx-showall" data-act="stats-rate-all">${STATS_STATE.rateAll ? (loadingMore ? 'Loading all…' : 'Show fewer') : `Show all ${total}`}</button>` : '';
    return card('sx-rate-card', `<div><h2>Needs your rating <em class="sx-muted sx-num">${total}</em></h2></div>`, `<div class="sx-rqs">${rows}</div>${more}`);
  }

  // ---------- Work by day (by kind of job or by agent) and the agents' share ----------
  // One colour per agent app in the charts, from the same checked palette as the kinds; any other agent is grey.
  const AGENT_COLORS = { codex:'var(--k-test)', claude:'var(--k-fix)', opencode:'var(--k-code)', kimi:'var(--k-design)', pi:'var(--k-docs)', omp:'var(--k-review)', antigravity:'var(--k-research)', penecho:'var(--k-code)', dsh:'var(--k-docs)' };
  const agentColor = id => AGENT_COLORS[String(id || '').toLowerCase()] || 'var(--k-other)';
  const shortDay = ms => new Date(ms).toLocaleDateString([], { month:'short', day:'numeric' });
  function serverDaily(p) {
    return typeof ORCH !== 'undefined' && ORCH.project === p?.id && Array.isArray(ORCH.stats?.daily) ? ORCH.stats.daily : null;
  }
  function dailySeries(st, p, by, rowsOverride) {
    const columns = (st.days || []).map(d => ({ ...d, parts:new Map(), total:0 })), at = new Map(columns.map(c => [c.key, c]));
    const agentTotals = new Map();
    const add = (day, key, n) => {
      const c = at.get(day); if (!c || !n) return;
      c.parts.set(key, (c.parts.get(key) || 0) + n);
      c.total += n;
      if (by !== 'kind') agentTotals.set(key, (agentTotals.get(key) || 0) + n);
    };
    if (by === 'kind') {
      for (const row of rowsOverride || serverDaily(p) || []) {
        if (st.agent !== 'all' && row.runner !== st.agent) continue;
        const kind = normJobKind(row.kind);
        if (!kind) continue;
        add(row.day, kind, row.works);
      }
    } else if (Array.isArray(st.works)) {
      for (let i = 0; i < st.works.length; i++) {
        const w = st.works[i];
        if (w.day && w.outcome !== 'todo') add(w.day, w.agent, 1);
      }
    } else if (Array.isArray(st.dailyByAgent)) {
      for (const row of st.dailyByAgent) {
        if (st.agent !== 'all' && row.agent !== st.agent) continue;
        add(row.day, row.agent, row.works || 0);
      }
    } else if ((st.days || []).some(d => d.byAgent || d.agents || (d.parts && !(d.parts instanceof Map)))) {
      for (const d of st.days || []) {
        const map = d.byAgent || d.agents || d.parts;
        if (!map || typeof map !== 'object') continue;
        for (const [ag, n] of Object.entries(map)) {
          if (st.agent !== 'all' && ag !== st.agent) continue;
          add(d.key, ag, Number(n) || 0);
        }
      }
    } else {
      for (const row of rowsOverride || serverDaily(p) || []) {
        if (st.agent !== 'all' && row.runner !== st.agent) continue;
        if (row.runner) add(row.day, row.runner, row.works || 0);
      }
    }
    const keys = by === 'kind'
      ? JOB_KINDS.map(([k]) => k)
      : [...agentTotals.keys()].sort((a, b) => (agentTotals.get(b) || 0) - (agentTotals.get(a) || 0));
    const totals = new Map(keys.map(k => [k, by === 'kind' ? columns.reduce((n, c) => n + (c.parts.get(k) || 0), 0) : (agentTotals.get(k) || 0)]));
    return { columns, keys:keys.filter(k => totals.get(k)), totals, max:Math.max(1, ...columns.map(c => c.total)) };
  }
  function dailyHTML(st, p, opts = {}) {
    const rawDaily = opts.dailyRows || serverDaily(p);
    const kindSeries = rawDaily ? dailySeries(st, p, 'kind', rawDaily) : null;
    const hasKinds = Boolean(kindSeries?.columns.some(c => c.total > 0));
    const by = hasKinds && STATS_STATE.dayBy === 'kind' ? 'kind' : 'agent';
    const series = by === 'kind' ? kindSeries : dailySeries(st, p, 'agent', rawDaily);
    const colorOf = key => by === 'kind' ? `var(--k-${key})` : agentColor(key);
    const nameOf = key => by === 'kind' ? JOB_KINDS.find(([k]) => k === key)?.[1] || key : agentMeta(key).name;
    const cols = series.columns;
    const step = Math.max(1, Math.ceil(cols.length / 8));
    // Place bar numbers peak-first so wide numbers on dense day plots never run into their neighbours.
    const showNum = new Set();
    if (cols.length <= 14) {
      cols.forEach((c, i) => { if (c.total) showNum.add(i); });
    } else {
      const colW = 600 / cols.length;
      const halfSpan = i => (String(cols[i].total).length * 7.5 + 8) / (2 * colW);
      const ranked = cols.map((c, i) => ({ i, total:c.total })).filter(x => x.total > 0)
        .sort((a, b) => b.total - a.total || b.i - a.i);
      const placed = [];
      for (const item of ranked) {
        const h = halfSpan(item.i);
        if (placed.some(p => Math.abs(item.i - p.i) < h + p.h)) continue;
        placed.push({ i:item.i, h });
        showNum.add(item.i);
      }
    }
    const toggle = hasKinds ? `<div class="seg sx-seg-sm" role="tablist" aria-label="Group by"><button type="button" role="tab" aria-selected="${by === 'kind'}" data-act="stats-day-by" data-by="kind">Step</button><button type="button" role="tab" aria-selected="${by === 'agent'}" data-act="stats-day-by" data-by="agent">Agent</button></div>` : '';
    const total = cols.reduce((n, c) => n + c.total, 0);
    const plot = !total ? '<p class="sx-muted">No Runs in this period.</p>' : `<div class="sx-days" style="--n:${cols.length}">
      <div class="sx-days-plot">${cols.map((c, i) => `<div class="sx-day" title="${escHtml(`${shortDay(c.ms)} · ${c.total} Run${c.total === 1 ? '' : 's'}${series.keys.filter(k => c.parts.get(k)).map(k => `\n${nameOf(k)}: ${c.parts.get(k)}`).join('')}`)}">${c.total && showNum.has(i) ? `<span class="sx-day-n">${c.total}</span>` : ''}<span class="sx-day-stack" style="height:${(100 * c.total / series.max).toFixed(1)}%">${series.keys.filter(k => c.parts.get(k)).map(k => `<i style="flex:${c.parts.get(k)};background:${escHtml(colorOf(k))}"></i>`).join('')}</span></div>`).join('')}</div>
      <div class="sx-days-x">${cols.map((c, i) => `<span>${(cols.length - 1 - i) % step === 0 ? escHtml(shortDay(c.ms)) : ''}</span>`).join('')}</div>
    </div>
    <div class="sx-legend">${series.keys.map(k => `<span><i style="background:${escHtml(colorOf(k))}"></i>${escHtml(nameOf(k))}<b>${series.totals.get(k)}</b></span>`).join('')}</div>`;
    return card('sx-daily', `<div><p class="sx-eyebrow">${escHtml(opts.eyebrow || `${p?.name || 'This project'} · Runs by day`)}</p><h2>${total} Run${total === 1 ? '' : 's'}${by === 'kind' ? ' by step' : ' by agent'}</h2></div>${toggle}`, plot);
  }
  function agentShareHTML(st, p, opts = {}) {
    const rows = [...st.agents].sort((a, b) => b.works - a.works);
    if (!rows.length && !opts.empty) return '';
    const max = rows.length ? Math.max(...rows.map(a => a.works)) : 1;
    const body = rows.map((a, i) => `<li><span class="sx-share-rank${i < 3 ? ` medal-${i + 1}` : ''}">${i + 1}</span><span class="sx-who">${avatar(a.id, 22)}<b>${escHtml(a.name)}</b></span>
      <span class="sx-share-track" title="${a.works} Runs · ${a.share}%"><i style="width:${(100 * a.works / max).toFixed(1)}%;background:${escHtml(agentColor(a.id))}"></i></span>
      <span class="sx-share-n"><b>${a.share}%</b><small>${a.works} Run${a.works === 1 ? '' : 's'}</small></span></li>`).join('');
    const titleAttr = opts.titleId ? ` id="${escHtml(opts.titleId)}"` : '';
    const head = `<div><p class="sx-eyebrow">${escHtml(opts.eyebrow || `${p?.name || 'This project'} · Agents`)}</p><h2${titleAttr}>Who did the work</h2></div>${opts.action || ''}`;
    const content = rows.length ? `<ol class="sx-share-list">${body}</ol>` : `<p class="sx-muted">${escHtml(opts.empty)}</p>`;
    return card(opts.className ? `sx-share ${opts.className}` : 'sx-share', head, content);
  }
  // A line's Works by when and by whom, worked out once for each version of the line: the Home counts every Work of the project each time it is drawn.
  const LINE_WORKS = new WeakMap();
  function lineWorks(l) {
    let rows = LINE_WORKS.get(l);
    if (!rows) {
      rows = [];
      for (const s of l.stations || []) {
        if (!isWorkStep(s)) continue;
        const outcome = outcomeOf(s);
        if (outcome === 'todo' && !s.startedAt) continue;
        const time = s.endedAt || s.startedAt || labelMs(s.when);
        rows.push({ agent:String(s.agent || l.agent || 'agent').replace(/^@/, ''), outcome, time, day:time ? dayKey(time) : '', live:outcome === 'active' || outcome === 'wait' });
      }
      LINE_WORKS.set(l, rows);
    }
    return rows;
  }
  // The part of computeProjectStats the chart of days is drawn from.
  function daysOf(p, now) {
    const since = periodStart('30d', now), works = [];
    for (const l of linesOf(p)) for (const w of lineWorks(l)) if (w.live || w.time >= since) works.push(w);
    return { agent:'all', works, days:dayColumns('30d', now, works) };
  }
  function projectDailySeries(p, opts = {}) {
    const st = daysOf(p, opts.now || Date.now());
    const rawDaily = opts.dailyRows ?? serverDaily(p);
    const kindSeries = rawDaily ? dailySeries(st, p, 'kind', rawDaily) : null;
    const hasKinds = Boolean(kindSeries?.columns.some(c => c.total > 0));
    const mode = hasKinds && opts.by === 'kind' ? 'kind' : 'agent';
    const series = mode === 'kind' ? kindSeries : dailySeries(st, p, 'agent', rawDaily);
    const colorOf = key => mode === 'kind' ? `var(--k-${key})` : agentColor(key);
    const nameOf = key => mode === 'kind' ? JOB_KINDS.find(([k]) => k === key)?.[1] || key : agentMeta(key).name;
    const total = series.columns.reduce((n, c) => n + c.total, 0);
    return {
      mode,
      hasKinds,
      total,
      max:series.max,
      keys:series.keys.map(key => ({ key, name:nameOf(key), color:colorOf(key), total:series.totals.get(key) || 0 })),
      columns:series.columns.map(c => ({ key:c.key, ms:c.ms, ago:c.ago, total:c.total, parts:Object.fromEntries(c.parts) })),
    };
  }
  function projectAgentShareHTML(p, opts = {}) {
    const st = computeProjectStats(p, { period:opts.period || 'all', agent:'all' });
    return agentShareHTML(st, p, opts);
  }

  // ---------- Agent index: every project on this computer, as on penecho.ai/leaderboard ----------
  const INDEX = { key:'', data:null, loading:'', error:'', at:0 };
  const MAKER_COLORS = { Google:'var(--k-code)', Anthropic:'var(--k-fix)', OpenAI:'var(--k-test)', Alibaba:'var(--k-review)', 'Moonshot AI':'var(--k-design)', 'Zhipu AI':'var(--k-research)', DeepSeek:'var(--k-docs)', xAI:'var(--k-red)', Meta:'var(--k-red)', Mistral:'var(--k-red)', MiniMax:'var(--k-red)' };
  const makerColor = provider => MAKER_COLORS[provider] || 'var(--k-other)';
  const swatch = provider => `<i class="sx-sw" style="background:${makerColor(provider)}" aria-hidden="true"></i>`;
  const money = v => v == null ? '—' : v < 0.1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`;
  // Your Experience Rate (method 7.0, rule M15): one row per model and effort, agent apps pooled. On this computer a setting is
  // Rated from 5 feedback Runs (ranked, Top group where the 95% range reaches the leader's) and under 5 shows only the count,
  // never a number. A payload with a Preliminary band (score and range, no rank) puts those rows in the same score order.
  const settingOf = r => `${r.model}|${r.effort || ''}`;
  const pairName = r => `${r.model}${r.effort ? ` ${r.effort}` : ''}`;
  const agentNamesOf = r => {
    const ids = Array.isArray(r.agents) && r.agents.length ? r.agents : [r.agent];
    return [...new Set(ids.filter(Boolean).map(id => (id === r.agent && r.agentName) || exampleAgentName(id)))].join(', ');
  };
  const rangeOf = r => `${r.low.toFixed(1)}–${r.high.toFixed(1)}`;
  const isPrelimRow = r => Boolean(r && (r._prelim || r.status === 'preliminary' || r.preliminary === true));
  const tipOf = (r, prelim = isPrelimRow(r)) => `${pairName(r)}${prelim ? ' (Preliminary)' : ''}: ${r.score.toFixed(1)} (95% ${rangeOf(r)}), ${feedbackN(r)} feedback Runs`;
  const scored = r => r && Number.isFinite(r.score) && Number.isFinite(r.low) && Number.isFinite(r.high);
  // Method 7.0 lists; an older payload (Method 5.0 "ranked") has none of them, so nothing of it shows as an Experience Rate.
  const indexLists = t => ({
    rated:(Array.isArray(t?.rated) ? t.rated : []).filter(scored),
    preliminary:(Array.isArray(t?.preliminary) ? t.preliminary : []).filter(scored),
    collecting:Array.isArray(t?.collecting) ? t.collecting : [],
  });
  const feedbackN = r => Number(r.n ?? r.rated) || 0;
  const onCloud = () => typeof HOSTED !== 'undefined' && Boolean(HOSTED);
  // On penecho.ai the index is every PenEcho user's ratings (the public leaderboard, last 30 days); on a computer, every project on it.
  function fetchIndex(p, days) {
    if (onCloud()) return fetch('/leaderboard.json', { headers:{ accept:'application/json' } }).then(r => { if (!r.ok) throw new Error('Could not load the leaderboard.'); return r.json(); }).then(d => ({ ...d, allUsers:true }));
    return api(`${pathFor(p.id)}/orchestrator/index${days ? `?days=${days}` : ''}`);
  }
  function loadIndex(p) {
    const days = onCloud() ? 30 : periodDays(), key = String(days);
    if ((INDEX.key === key && Date.now() - INDEX.at < (onCloud() ? 600000 : 60000)) || INDEX.loading === key || (!onCloud() && (typeof api !== 'function' || typeof pathFor !== 'function'))) return;
    INDEX.loading = key;
    fetchIndex(p, days).then(data => { if (INDEX.loading !== key) return; INDEX.data = data; INDEX.key = key; INDEX.error = ''; INDEX.at = Date.now(); })
      .catch(error => { if (INDEX.loading === key) { INDEX.error = error.message || 'Could not count the agent index.'; INDEX.key = key; INDEX.at = Date.now(); } })
      .finally(() => { if (INDEX.loading === key) INDEX.loading = ''; refreshStats(true); });
  }
  function makerLegend(rows, interval = true, preliminary = false) {
    const makers = [...new Set(rows.map(r => r.provider || 'Other'))];
    return `<div class="sx-legend">${makers.map(m => `<span>${swatch(m === 'Other' ? '' : m)}${escHtml(m)}</span>`).join('')}${preliminary ? '<span class="sx-legend-prelim"><i aria-hidden="true"></i>Preliminary</span>' : ''}${interval ? '<span class="sx-legend-ci"><em aria-hidden="true"></em>95% range</span>' : ''}</div>`;
  }
  // Rated and Preliminary in one list, best Experience Rate first (a tie puts Rated first, then the lower rank, more feedback, name).
  function mergedIndexRows(rated, preliminary = []) {
    const ratedRows = (Array.isArray(rated) ? rated : []).map(r => ({ ...r, _prelim:false }));
    const prelimRows = (Array.isArray(preliminary) ? preliminary : []).map(r => ({ ...r, _prelim:true }));
    return [...ratedRows, ...prelimRows].sort((a, b) => b.score - a.score
      || Number(a._prelim) - Number(b._prelim)
      || (a.rank ?? Infinity) - (b.rank ?? Infinity)
      || feedbackN(b) - feedbackN(a)
      || String(a.model || '').localeCompare(String(b.model || ''))
      || String(a.effort || '').localeCompare(String(b.effort || '')));
  }
  function indexColumns(rated, preliminary = []) {
    const rows = mergedIndexRows(rated, preliminary).slice(0, 15);
    if (rows.length < 2) return '';
    const hasRated = rows.some(r => !r._prelim), hasPrelim = rows.some(r => r._prelim);
    const top = Math.min(100, Math.ceil(Math.max(...rows.map(r => r.high)) / 10) * 10 || 100);
    const floor = Math.max(0, Math.floor((Math.min(...rows.map(r => r.low)) - 10) / 10) * 10);
    const h = v => `${(100 * (Math.max(floor, v) - floor) / Math.max(1, top - floor)).toFixed(2)}%`;
    const ticks = []; for (let v = floor; v <= top; v += 10) ticks.push(v);
    const aria = hasRated && hasPrelim
      ? 'Rated and Preliminary settings by Experience Rate with 95% ranges'
      : hasPrelim
        ? 'Preliminary settings by Experience Rate with 95% ranges'
        : 'Rated settings by Experience Rate with 95% ranges';
    const gridStyle = `--n:${rows.length}`;
    const colHTML = r => {
      const prelim = r._prelim;
      return `<div class="sx-col${prelim ? ' is-prelim' : ''}" data-setting="${escHtml(settingOf(r))}" title="${escHtml(tipOf(r, prelim))}"><span class="sx-col-bar" style="height:${h(r.score)};--bar:${makerColor(r.provider)}"></span><span class="sx-col-ci" style="bottom:${h(r.low)};height:calc(${h(r.high)} - ${h(r.low)})"></span><b class="sx-col-val" style="bottom:calc(${h(r.high)} + 5px)">${r.score.toFixed(1)}</b></div>`;
    };
    const labelHTML = r => {
      const prelim = r._prelim;
      const rank = Number(r.rank);
      const rankMark = !prelim && Number.isFinite(rank) && rank > 0
        ? `<b class="sx-col-rank${rank <= 3 ? ` medal-${rank}` : ''}">#${rank}</b>`
        : '';
      const badge = prelim
        ? '<em class="sx-col-prelim">Preliminary</em>'
        : r.topGroup ? '<em class="sx-top-group">Top group</em>' : '';
      return `<div class="sx-col-label${prelim ? ' is-prelim' : ''}" data-setting="${escHtml(settingOf(r))}"><span class="sx-col-head">${swatch(r.provider)}${rankMark}</span><strong>${escHtml(r.model)}</strong><span>${escHtml(r.effort || 'default')}</span>${badge}</div>`;
    };
    return `<figure class="sx-cols" aria-label="${escHtml(aria)}">
      <div class="sx-cols-plot" style="${gridStyle}"><div class="sx-cols-grid" aria-hidden="true">${ticks.map(v => `<span style="bottom:${h(v)}"><b>${v}</b></span>`).join('')}</div>
      ${rows.map(colHTML).join('')}</div>
      <div class="sx-cols-labels" style="${gridStyle}">${rows.map(labelHTML).join('')}</div>
      ${makerLegend(rows, true, hasPrelim)}</figure>`;
  }
  // One table for Rated and Preliminary together, in the chart's order: Experience Rate and 95% range, Fell short, Kept / moved,
  // time, feedback Runs. With any Rated row there is a Rank column (Preliminary rows show an em dash there).
  function indexTable(rows) {
    const costOn = showCost();
    const ranked = rows.some(r => !r._prelim);
    const maxCost = Math.max(0, ...rows.map(r => r.costPerWork || 0)), maxMin = Math.max(0, ...rows.map(r => r.minutes || 0));
    const bar = (v, max) => `<span class="sx-inbar"><i style="width:${max > 0 ? Math.max(2, 100 * v / max).toFixed(1) : 0}%"></i></span>`;
    const body = rows.map(r => {
      const prelim = r._prelim;
      const meta = [r.effort ? `${r.effort} effort` : 'default effort', agentNamesOf(r), r.provider].filter(Boolean).join(' · ');
      const tag = prelim ? ' <em class="sx-prelim-tag">Preliminary</em>' : r.topGroup ? ' <em class="sx-top-group">Top group</em>' : '';
      const rankCell = !ranked ? '' : prelim
        ? `
      <td class="sx-ix-rank"><span class="sx-muted">—</span></td>`
        : `
      <td class="sx-ix-rank"><span class="sx-pill${r.rank <= 3 ? ` medal-${r.rank}` : ''}">${r.rank}</span></td>`;
      return `<tr class="${prelim ? 'is-prelim' : ''}" data-setting="${escHtml(settingOf(r))}" title="${escHtml(tipOf(r, prelim))}">${rankCell}
      <td><span class="sx-ix-name">${swatch(r.provider)}<span><b>${escHtml(r.model)}${tag}</b><small>${escHtml(meta)}</small></span></span></td>
      <td class="sx-ix-score"><b>${r.score.toFixed(1)}</b><span class="sx-ci" aria-hidden="true"><i style="width:${r.score.toFixed(1)}%;background:${makerColor(r.provider)}"></i><em style="left:${r.low.toFixed(1)}%;width:${Math.max(0.5, r.high - r.low).toFixed(1)}%"></em></span><small class="sx-ix-range">${rangeOf(r)}</small></td>
      <td class="sx-num sx-wide sx-ix-short">${Number(r.fellShort) || 0}</td>
      <td class="sx-num sx-wide sx-ix-kept">${Number(r.kept) || 0} / ${Number(r.moved) || 0}</td>${costOn ? `
      <td class="sx-num sx-wide">${money(r.costPerWork)}${r.costPerWork == null ? '' : bar(r.costPerWork, maxCost)}</td>` : ''}
      <td class="sx-num sx-wide">${r.minutes == null ? '—' : `${r.minutes.toFixed(1)} min`}${r.minutes == null ? '' : bar(r.minutes, maxMin)}</td>
      <td class="sx-num sx-ix-n">${feedbackN(r)}${r.works > feedbackN(r) ? `<small>of ${r.works}</small>` : ''}</td></tr>`;
    }).join('');
    const head = `<tr>${ranked ? '<th class="sx-ix-rank">Rank</th>' : ''}<th>Model · Effort</th><th class="sx-ix-score">Experience Rate</th><th class="sx-wide">Fell short</th><th class="sx-wide">Kept / moved</th>${costOn ? '<th class="sx-wide">Cost / Run</th>' : ''}<th class="sx-wide">Time / Run</th><th class="sx-ix-n">Feedback Runs</th></tr>`;
    return `<div class="sx-scroll" data-group="index"><table class="sx-table sx-ix-table">${head}${body}</table></div>`;
  }
  const indexKindTable = (tables, k) => tables?.[k] || (CLOUD_FALLBACK_KIND[k] && tables?.[CLOUD_FALLBACK_KIND[k]]) || null;
  const withScore = t => { const l = indexLists(t); return mergedIndexRows(l.rated, l.preliminary); };
  function indexHeatmap(tables, current, example = false) {
    const kinds = JOB_KINDS, models = [];
    for (const r of withScore(tables.all)) if (!models.some(m => settingOf(m) === settingOf(r))) models.push(r);
    if (models.length < 2) return '';
    const byPairKind = new Map();
    for (const [k] of kinds) for (const r of withScore(indexKindTable(tables, k))) byPairKind.set(`${settingOf(r)}\0${k}`, r);
    const values = [];
    for (const m of models) for (const [k] of kinds) {
      const r = byPairKind.get(`${settingOf(m)}\0${k}`);
      if (r) values.push(r.score);
    }
    if (!values.length) return '';
    const lo = Math.min(...values), hi = Math.max(...values);
    const STEPS = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95'];
    const shade = v => { const i = hi > lo ? Math.round((v - lo) / (hi - lo) * (STEPS.length - 1)) : STEPS.length - 1; return [STEPS[i], i >= 6 ? '#fff' : '#0f172a']; };
    const eyebrow = `${example ? 'Example · ' : ''}${onCloud() ? 'All PenEcho users' : 'All projects on this computer'}`;
    return card('sx-heat-card', `<div><p class="sx-eyebrow">${eyebrow}</p><h2>Where each model is strong</h2><p class="sx-muted">Each row is one model and effort across the workflow steps. Darker is a better experience.</p></div>`,
      `<div class="sx-scroll"><table class="sx-heat"><tr><th>Model</th>${kinds.map(([k, l]) => `<th class="${k === current ? 'on' : ''}">${l}</th>`).join('')}</tr>
      ${models.slice(0, 14).map(m => `<tr><th><span class="sx-ix-name">${swatch(m.provider)}<span><b>${escHtml(m.model)}</b><small>${escHtml(m.effort ? `${m.effort} effort` : 'default effort')}</small></span></span></th>${kinds.map(([k, l]) => {
        const r = byPairKind.get(`${settingOf(m)}\0${k}`);
        if (!r) return `<td class="none${k === current ? ' on' : ''}">—</td>`;
        const [bg, ink] = shade(r.score);
        return `<td class="${k === current ? 'on' : ''}" style="background:${bg};color:${ink}" title="${escHtml(`${l}: ${tipOf(r)}`)}">${r.score.toFixed(0)}</td>`;
      }).join('')}</tr>`).join('')}</table></div>
      <div class="sx-heat-scale"><span>${lo.toFixed(0)}</span><i style="background:linear-gradient(90deg,${STEPS.join(',')})"></i><span>${hi.toFixed(0)}</span></div>`);
  }
  function fmtTimeTick(min) {
    if (min < 1) return `${Math.round(min * 60)}s`;
    if (min < 60) return `${min} min`;
    const h = min / 60;
    return Number.isInteger(h) ? `${h} h` : `${h.toFixed(1)} h`;
  }
  function indexValue(ranked, example = false) {
    const points = ranked.filter(r => Number.isFinite(r.minutes) && r.minutes > 0);
    if (points.length < 3) return '';
    const W = 960, H = 400, L = 62, R = 28, T = 26, B = 54;
    const mins = points.map(r => r.minutes);
    const lo = Math.log10(Math.max(0.15, Math.min(...mins) / 1.35));
    const hi = Math.log10(Math.max(...mins) * 1.35);
    const scores = points.map(r => r.score);
    const yMin = Math.max(0, Math.floor((Math.min(...scores) - 8) / 10) * 10);
    const yMax = Math.min(100, Math.ceil((Math.max(...scores) + 6) / 10) * 10);
    const x = m => L + (Math.log10(m) - lo) / Math.max(1e-9, hi - lo) * (W - L - R);
    const y = v => T + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * (H - T - B);
    const CAND_TICKS = [0.25, 0.5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 240];
    const ticks = [];
    for (const v of CAND_TICKS) {
      const lv = Math.log10(v);
      if (lv < lo || lv > hi) continue;
      if (ticks.length && Math.abs(x(v) - x(ticks.at(-1))) < 58) continue;
      ticks.push(v);
    }
    const yTicks = []; for (let v = yMin; v <= yMax; v += 10) yTicks.push(v);
    // Pareto frontier: faster (smaller minutes) and a better experience (higher Experience Rate).
    const frontier = [...points].sort((a, b) => a.minutes - b.minutes || b.score - a.score)
      .reduce((line, r) => (!line.length || r.score > line.at(-1).score ? [...line, r] : line), []);
    const dotCoords = points.map(r => ({ r, cx:x(r.minutes), cy:y(r.score), rad:frontier.includes(r) ? 8 : 6 }));
    const placed = [], labelled = new Set(), labelPos = new Map();
    const hitsDot = (bx, by, bw, bh, self) => dotCoords.some(d => {
      if (d.r === self) return false;
      const pad = d.rad + 5;
      return d.cx + pad > bx && d.cx - pad < bx + bw && d.cy + pad > by && d.cy - pad < by + bh;
    });
    const hitsLabel = (bx, by, bw, bh) => placed.some(b => bx < b.x + b.w && b.x < bx + bw && by < b.y + b.h && b.y < by + bh);
    for (const r of [...frontier, ...[...points].sort((a, b) => b.score - a.score).slice(0, 6)]) {
      if (labelled.has(r)) continue;
      const px = x(r.minutes), py = y(r.score);
      const text = `${r.model}${r.effort ? ` ${r.effort}` : ''}`;
      const w = Math.max(44, text.length * 6.7), h = 15;
      const candidates = [
        { x:px + 12, y:py + 4, anchor:'start', bx:px + 10, by:py - 9 },
        { x:px - 12, y:py + 4, anchor:'end', bx:px - 10 - w, by:py - 9 },
        { x:px, y:py - 14, anchor:'middle', bx:px - w / 2, by:py - 26 },
        { x:px, y:py + 21, anchor:'middle', bx:px - w / 2, by:py + 9 },
        { x:px + 10, y:py - 12, anchor:'start', bx:px + 8, by:py - 24 },
        { x:px - 10, y:py - 12, anchor:'end', bx:px - 8 - w, by:py - 24 },
      ];
      const pick = candidates.find(c =>
        c.bx >= L + 2 && c.bx + w <= W - R - 2 && c.by >= T + 2 && c.by + h <= H - B - 4
        && !hitsLabel(c.bx, c.by, w + 6, h + 4) && !hitsDot(c.bx, c.by, w, h, r)
      );
      if (!pick) continue;
      labelled.add(r);
      labelPos.set(r, { x:pick.x, y:pick.y, anchor:pick.anchor });
      placed.push({ x:pick.bx, y:pick.by, w:w + 6, h:h + 4 });
    }
    const eyebrow = `${example ? 'Example · ' : ''}${onCloud() ? 'All PenEcho users' : 'All projects on this computer'}`;
    return card('sx-value-card', `<div><p class="sx-eyebrow">${eyebrow}</p><h2>Experience Rate against time</h2><p class="sx-muted">Higher is a better experience, further left is faster. The line joins settings no other setting beats on both.</p></div>`,
      `<svg class="sx-value" viewBox="0 0 ${W} ${H}" role="img" aria-label="Experience Rate against time per Run">
        <g class="sx-v-grid">${yTicks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${L - 10}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`).join('')}${ticks.map(v => `<line class="sx-v-vgrid" x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${T}" y2="${H - B}"/><text x="${x(v).toFixed(1)}" y="${H - B + 22}" text-anchor="middle">${escHtml(fmtTimeTick(v))}</text>`).join('')}</g>
        <text class="sx-v-cue" x="${L + 6}" y="${T - 8}">↖ Better &amp; faster</text>
        <text class="sx-v-axis" x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle">Median time per Run (log scale)</text>
        <text class="sx-v-axis" x="15" y="${(T + H - B) / 2}" text-anchor="middle" transform="rotate(-90 15 ${(T + H - B) / 2})">Experience Rate</text>
        <polyline class="sx-v-front" points="${frontier.map(r => `${x(r.minutes).toFixed(1)},${y(r.score).toFixed(1)}`).join(' ')}"/>
        ${points.map(r => `<g class="sx-v-dot${frontier.includes(r) ? ' best' : ''}"><title>${escHtml(`${tipOf(r)}, ${r.minutes.toFixed(1)} min per Run`)}</title><circle cx="${x(r.minutes).toFixed(1)}" cy="${y(r.score).toFixed(1)}" r="${frontier.includes(r) ? 8 : 6}" style="fill:${makerColor(r.provider)}"/>${labelled.has(r) ? `<text x="${labelPos.get(r).x.toFixed(1)}" y="${labelPos.get(r).y.toFixed(1)}" text-anchor="${labelPos.get(r).anchor}">${escHtml(`${r.model}${r.effort ? ` ${r.effort}` : ''}`)}</text>` : ''}</g>`).join('')}
      </svg>${makerLegend(points, false)}`);
  }
  const AGENTS_RATINGS = 'https://penecho.ai/leaderboard';
  function agentsRatingsCard() {
    return `<section class="sx-card sx-ar-card"><div><p class="sx-eyebrow">Leaderboard</p><h2>PenEcho Real-World AI Agent Leaderboard</h2><p class="sx-muted">Agent apps, models and effort levels ranked from real use, not benchmarks or votes.</p></div><a class="btn sx-ar-go" href="/leaderboard" target="_top">Open Leaderboard</a></section>`;
  }
  function indexCardsHTML(data, { scope, about, example = false } = {}) {
    const tables = data?.tables || {};
    const kind = STATS_STATE.indexKind || 'all';
    const table = (kind === 'all' ? tables.all : indexKindTable(tables, kind)) || tables.all;
    const { rated, preliminary, collecting } = indexLists(table);
    const count = t => { const l = indexLists(t); return l.rated.length + l.preliminary.length; };
    const tabs = `<div class="seg sx-seg-sm" role="tablist" aria-label="Workflow step">${[['all', 'All steps'], ...JOB_KINDS].map(([k, l]) => `<button type="button" role="tab" aria-selected="${kind === k}" data-act="stats-index-kind" data-kind="${k}">${l}<em>${count(k === 'all' ? tables.all : indexKindTable(tables, k))}</em></button>`).join('')}</div>`;
    const head = `<div><p class="sx-eyebrow">${escHtml(scope)}</p><h2>Agent index</h2><p class="sx-muted">${about}</p></div>${tabs}`;
    const minPre = Number(data?.thresholds?.preliminary) || EXP_MIN, minRated = Number(data?.thresholds?.rated) || EXP_MIN;
    const chartHTML = indexColumns(rated, preliminary);
    // Rated and Preliminary share one table in the chart's score order; Preliminary rows carry a badge, not a rank.
    const tableHTML = rated.length || preliminary.length
      ? `${indexTable(mergedIndexRows(rated, preliminary))}${rated.some(r => r.topGroup) ? '<p class="sx-muted sx-top-note">Top group: settings whose 95% range overlaps the leader’s.</p>' : ''}`
      : '';
    const emptyCopy = minPre < minRated
      ? `A model and effort gets a score once ${minPre} of its Runs have your feedback, and a rank at ${minRated}.`
      : `A model and effort gets a rating once ${minRated} of its Runs have your feedback.`;
    const empty = rated.length || preliminary.length ? ''
      : `<div class="sx-empty"><b>Not enough of your feedback yet</b><p class="sx-muted">${emptyCopy}</p></div>`;
    const waiting = collecting.length ? `<details class="sx-collect"><summary>Not enough of your feedback (${collecting.length})</summary><ul>${collecting.slice(0, 60).map(r => `<li><span>${escHtml(pairName(r))}</span><span class="sx-muted">${feedbackN(r)} / ${minPre} feedback Runs</span></li>`).join('')}</ul></details>` : '';
    return `${card('sx-index', head, chartHTML + tableHTML + empty + waiting)}${indexHeatmap(tables, kind, example)}${indexValue(rated, example)}`;
  }
  function indexHTML(p) {
    if (onCloud()) return agentsRatingsCard();
    loadIndex(p);
    const data = INDEX.key === String(periodDays()) ? INDEX.data : null;
    const span = PERIODS.find(x => x[0] === STATS_STATE.period)?.[1] || '';
    const scope = data ? `${data.projects === 1 ? 'The only project' : `All ${data.projects} projects`} on this computer · ${STATS_STATE.period === 'all' ? 'all time' : span.toLowerCase()}` : 'All projects on this computer';
    if (!data) return card('sx-index', `<div><p class="sx-eyebrow">${escHtml(scope)}</p><h2>Agent index</h2></div>`, `<p class="sx-muted" role="status">${escHtml(INDEX.error || 'Counting every project…')}</p>`);
    const about = `Your Experience Rate: how often each model and effort gave you what you wanted, from your thumbs up or down and what your next Ask said, across every project here. <a class="sx-link-inline" href="${AGENTS_RATINGS}" target="_blank" rel="noopener">Compare with every user on the PenEcho Real-World AI Agent Leaderboard</a>`;
    return indexCardsHTML(data, { scope, about });
  }

  // ---------- Example Statistics (shown automatically whenever no ratings can be shown yet) ----------
  const EXAMPLE_AGENT_NAMES = { claude:'Claude Code', codex:'Codex', antigravity:'Antigravity', kimi:'Kimi Code', opencode:'OpenCode', pi:'Pi', omp:'omp', dsh:'dsh' };
  const EXAMPLE_PROVIDERS = [
    [/^claude|^anthropic|^opus$|^sonnet$|^haiku$/i, 'Anthropic'],
    [/^gpt|^o\d|^codex|^openai/i, 'OpenAI'],
    [/^gemini|^gemma/i, 'Google'],
    [/^deepseek/i, 'DeepSeek'],
    [/^kimi|^moonshot/i, 'Moonshot AI'],
    [/^glm|^zhipu|^z-ai/i, 'Zhipu AI'],
    [/^qwen/i, 'Alibaba'],
    [/^grok/i, 'xAI'],
    [/^mistral|^codestral|^devstral/i, 'Mistral'],
    [/^llama/i, 'Meta'],
    [/^minimax/i, 'MiniMax'],
  ];
  const EXAMPLE_AGENT_PROVIDER = { claude:'Anthropic', codex:'OpenAI', antigravity:'Google', kimi:'Moonshot AI' };
  const exampleModelKey = model => String(model || '').trim().replace(/^.*\//, '').replace(/^(?:us|eu|apac)\.anthropic\./i, '').replace(/^anthropic\./i, '');
  const exampleProviderOf = (model, agent) => EXAMPLE_PROVIDERS.find(([re]) => re.test(model))?.[1] || EXAMPLE_AGENT_PROVIDER[String(agent || '').toLowerCase()] || '';
  const exampleAgentName = id => EXAMPLE_AGENT_NAMES[String(id || '').toLowerCase()] || agentMeta(id).name;
  const exampleModelTier = (model, effort) => {
    const m = String(model || '').toLowerCase(), e = String(effort || '').toLowerCase();
    if (/flash|mini|haiku|nano|lite/.test(m) || e === 'low') return 1;
    if (/opus|astra|fable/.test(m)) return 3;
    return 2;
  };
  const EXAMPLE_SLOT_TEMPLATES = [
    { costPerWork:1.42, minutes:7.8, tokens:195000, recordWorks:15, recordGood:6, recordBad:0, recordKinds:'6 steps',
      all:[90.2, 87.0, 92.8, 4.61, 38],
      kinds:{ plan:[92.4, 87.1, 96.2, 4.70, 8], research:[86.2, 80.5, 91.0, 4.45, 5], design:[88.6, 82.8, 93.1, 4.54, 7], build:[91.2, 86.2, 95.0, 4.65, 9], check:[89.0, 83.4, 93.2, 4.56, 5], write:[85.4, 79.6, 90.4, 4.42, 4] } },
    { costPerWork:1.18, minutes:6.2, tokens:172000, recordWorks:13, recordGood:5, recordBad:1, recordKinds:'5 steps',
      all:[85.4, 81.8, 87.6, 4.42, 32],
      kinds:{ build:[89.2, 83.8, 93.1, 4.57, 14], check:[88.6, 83.0, 92.8, 4.54, 6], research:[86.4, 81.0, 90.8, 4.46, 4], plan:[82.8, 76.5, 87.9, 4.31, 4], write:[85.5, 79.8, 90.2, 4.42, 4] } },
    { costPerWork:0.68, minutes:4.9, tokens:142000, recordWorks:6, recordGood:2, recordBad:0, recordKinds:'4 steps',
      all:[82.1, 78.2, 84.4, 4.28, 24],
      kinds:{ research:[89.4, 84.0, 93.6, 4.58, 8], design:[87.2, 81.5, 91.4, 4.49, 7], plan:[83.5, 77.2, 88.4, 4.34, 4], build:[78.8, 72.5, 84.0, 4.15, 5] } },
    { costPerWork:0.34, minutes:3.1, tokens:126000, recordWorks:4, recordGood:1, recordBad:1, recordKinds:'3 steps',
      all:[78.6, 74.2, 81.0, 4.14, 22],
      kinds:{ build:[80.5, 74.0, 85.4, 4.22, 8], check:[79.8, 73.1, 84.9, 4.19, 8], write:[76.4, 69.8, 81.8, 4.06, 6] } },
    { costPerWork:0.28, minutes:4.4, tokens:118000, recordWorks:3, recordGood:1, recordBad:0, recordKinds:'3 steps',
      all:[74.0, 69.5, 77.2, 3.96, 16],
      kinds:{ research:[78.6, 71.2, 84.6, 4.14, 6], write:[75.2, 67.8, 81.2, 4.01, 5], build:[71.5, 63.8, 77.8, 3.86, 5] } },
    { costPerWork:0.08, minutes:1.8, tokens:96000, recordWorks:3, recordGood:1, recordBad:0, recordKinds:'3 steps',
      all:[71.2, 66.0, 74.5, 3.85, 14],
      kinds:{ build:[73.2, 65.1, 79.4, 3.93, 5], plan:[70.4, 62.2, 77.1, 3.82, 5], write:[69.8, 61.5, 76.4, 3.79, 4] } },
  ];
  const DEFAULT_EXAMPLE_MODELS = [
    { agent:'claude', model:'claude-opus-5-5', effort:'high' },
    { agent:'codex', model:'gpt-6.2-astra', effort:'xhigh' },
    { agent:'antigravity', model:'gemini-4-neon', effort:'high' },
    { agent:'codex', model:'gpt-6.2-sol', effort:'max' },
    { agent:'kimi', model:'kimi-k3.1-pro', effort:'max' },
    { agent:'opencode', model:'deepseek-v4.1-flash', effort:'low' },
  ];
  const DEFAULT_EXAMPLE_COLLECTING = [
    { agent:'claude', model:'claude-sonnet-5-5', effort:'high', works:2, rated:1 },
    { agent:'antigravity', model:'gemini-4-hydrogen', effort:'xhigh', works:2, rated:0 },
  ];
  function resolveExampleCatalog(opts = {}) {
    const raw = Array.isArray(opts.presets) ? opts.presets : (typeof S !== 'undefined' && Array.isArray(S.presets?.presets) ? S.presets.presets : []);
    const candidates = [], seenKey = new Set();
    for (const p of raw) {
      if (!p || p.auto) continue;
      const agent = String(p.agent || '').trim().toLowerCase();
      if (!agent || agent === 'penecho') continue;
      const model = exampleModelKey(p.model);
      if (!model) continue;
      const effort = String(p.effort || '').trim();
      const key = `${agent}\0${model.toLowerCase()}\0${effort.toLowerCase()}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      candidates.push({ agent, model, effort });
    }
    // Prefer distinct models (with an explicit effort first) so the heatmap, picks and scatter show broad coverage.
    const rankedRaw = [], usedIdx = new Set(), usedModels = new Set();
    const pickWhere = pred => {
      for (let i = 0; i < candidates.length && rankedRaw.length < EXAMPLE_SLOT_TEMPLATES.length; i++) {
        if (usedIdx.has(i) || !pred(candidates[i])) continue;
        usedIdx.add(i); usedModels.add(candidates[i].model.toLowerCase()); rankedRaw.push(candidates[i]);
      }
    };
    pickWhere(c => Boolean(c.effort) && !usedModels.has(c.model.toLowerCase()));
    pickWhere(c => !usedModels.has(c.model.toLowerCase()));
    pickWhere(c => Boolean(c.effort));
    pickWhere(() => true);
    const fromPresets = rankedRaw.length > 0;
    for (const d of DEFAULT_EXAMPLE_MODELS) {
      if (rankedRaw.length >= EXAMPLE_SLOT_TEMPLATES.length) break;
      if (usedModels.has(d.model.toLowerCase())) continue;
      usedModels.add(d.model.toLowerCase());
      rankedRaw.push(d);
    }
    // Order stably from flagship/higher-cost models down to fast/budget models so sample costs and picks stay realistic.
    const ordered = rankedRaw.map((item, idx) => ({ item, idx, tier:exampleModelTier(item.model, item.effort) }))
      .sort((a, b) => b.tier - a.tier || a.idx - b.idx)
      .map(x => x.item);
    const specs = ordered.map((item, i) => {
      const tpl = EXAMPLE_SLOT_TEMPLATES[i];
      return {
        agent:item.agent, agentName:exampleAgentName(item.agent), model:item.model,
        provider:exampleProviderOf(item.model, item.agent), effort:item.effort || '',
        ...tpl,
      };
    });
    const collecting = [], collectModels = new Set();
    const addCollect = (c, works, rated) => {
      collecting.push({ agent:c.agent, agentName:exampleAgentName(c.agent), model:c.model, provider:exampleProviderOf(c.model, c.agent), effort:c.effort || '', works, rated });
      collectModels.add(c.model.toLowerCase());
    };
    const rest = candidates.filter((_, i) => !usedIdx.has(i));
    for (const c of rest) {
      if (collecting.length >= 2) break;
      if (usedModels.has(c.model.toLowerCase()) || collectModels.has(c.model.toLowerCase())) continue;
      addCollect(c, 2, collecting.length === 0 ? 1 : 0);
    }
    for (const c of rest) {
      if (collecting.length >= 2) break;
      if (collecting.some(x => x.agent === c.agent && x.model.toLowerCase() === c.model.toLowerCase() && x.effort.toLowerCase() === c.effort.toLowerCase())) continue;
      addCollect(c, 2, collecting.length === 0 ? 1 : 0);
    }
    if (!fromPresets) {
      for (const d of DEFAULT_EXAMPLE_COLLECTING) {
        if (collecting.length >= 2) break;
        if (usedModels.has(d.model.toLowerCase()) || collectModels.has(d.model.toLowerCase())) continue;
        addCollect(d, d.works, d.rated);
      }
    }
    return { specs, collecting, fromPresets };
  }
  // Sample feedback for the example: each template's Runs × 4 feedback Runs, so the example shows Rated (5+) and too few (under 5).
  const exampleCounts = (n, score) => ({ fellShort:Math.round(n * (1 - score / 100) * 0.7), kept:Math.round(n * 0.6), moved:Math.round(n * 0.25) });
  function exampleIndexData(catalog) {
    const makeRow = (spec, [score, low, high, , works]) => {
      const n = works * 4;
      return { agents:[spec.agent], agent:spec.agent, agentName:spec.agentName, model:spec.model, provider:spec.provider, effort:spec.effort,
        minutes:spec.minutes, costPerWork:spec.costPerWork, works:n, n, ...exampleCounts(n, score), score, low, high };
    };
    const split = rows => {
      rows.sort((a, b) => b.score - a.score || b.n - a.n || a.model.localeCompare(b.model));
      const rated = rows.filter(r => r.n >= EXP_MIN);
      rated.forEach((r, i) => Object.assign(r, { status:'rated', rank:i + 1, topGroup:r.high >= rated[0].low, preliminary:false }));
      return { rated, ranked:rated, preliminary:[] };
    };
    const collecting = catalog.collecting.map(c => ({ agents:[c.agent], agent:c.agent, agentName:c.agentName, model:c.model, provider:c.provider, effort:c.effort,
      works:c.works, n:c.rated, fellShort:0, kept:c.rated, moved:0, status:'insufficient' }));
    const tables = { all:{ ...split(catalog.specs.map(s => makeRow(s, s.all))), collecting } };
    for (const [kind] of JOB_KINDS) tables[kind] = { ...split(catalog.specs.filter(s => s.kinds[kind]).map(s => makeRow(s, s.kinds[kind]))), collecting:[] };
    return { method:'7.0', rule:'M15', projects:3, works:74, thresholds:{ preliminary:EXP_MIN, rated:EXP_MIN }, tables };
  }
  // Deterministic 30-day sample Works so the example Works-by-day, Who-did-the-work, KPIs and Agent record stay consistent.
  const EXAMPLE_DAYS_PATTERN = [
    [0, 'build'], [1, 'build'], [0, 'plan'], [1, 'check'], [2, 'research'],
    [0, 'design'], [1, 'build'], [3, 'write'], [0, 'build'], [1, 'check'],
    [2, 'design'], [0, 'plan'], [1, 'build'], [3, 'research'], [0, 'build'],
    [1, 'check'], [0, 'write'], [1, 'build'], [2, 'build'], [0, 'plan'],
    [1, 'build'], [3, 'write'], [0, 'check'], [1, 'build'], [2, 'research'],
    [0, 'design'], [1, 'build'], [0, 'build'], [1, 'check'], [3, 'build'],
    [0, 'plan'], [1, 'build'], [2, 'design'], [0, 'build'], [1, 'build'],
    [0, 'write'], [1, 'check'], [2, 'research'],
  ];
  const EXAMPLE_DAY_OFFSETS = [0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 8, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 27, 28, 29];
  const EXAMPLE_RECENT_TEMPLATES = [
    { score:5, context:'Plan · Auth token refresh architecture · Run 2', note:'Clear step-by-step plan with edge cases and answered both follow-up questions.' },
    { score:4, context:'Build · Retry backoff on offline save · Run 1', note:'Clean patch with full unit coverage; minor copy tweak remained.' },
    { score:4, context:'Check · Challenger on caching strategy · Run 1', note:'Caught two stale-cache edge cases before release.' },
  ];
  function exampleProjectBundle(now, period, catalog) {
    const days = dayColumns(period === 'all' ? '30d' : period, now, []);
    const valid = new Set(days.map(d => d.key));
    const distinctAgents = [];
    for (const s of catalog.specs) if (!distinctAgents.some(a => a.agent === s.agent)) distinctAgents.push(s);
    const slotAgent = idx => (distinctAgents[idx] || distinctAgents[idx % distinctAgents.length] || catalog.specs[0]);
    const works = [], daily = [];
    for (let i = 0; i < EXAMPLE_DAYS_PATTERN.length; i++) {
      const ago = EXAMPLE_DAY_OFFSETS[i], ms = dayStart(now) - ago * DAY, key = dayKey(ms);
      if (!valid.has(key)) continue;
      const [slotIdx, kind] = EXAMPLE_DAYS_PATTERN[i];
      const runner = slotAgent(slotIdx).agent;
      works.push({ agent:runner, day:key, outcome:'done' });
      daily.push({ day:key, runner, kind, works:1 });
    }
    const scale = Math.max(1, works.length) / EXAMPLE_DAYS_PATTERN.length;
    const byAgent = new Map();
    for (const w of works) byAgent.set(w.agent, (byAgent.get(w.agent) || 0) + 1);
    const rateByAgent = new Map(distinctAgents.map(s => [s.agent, round1(s.all[3])]));
    const agents = [...byAgent.entries()].map(([id, count]) => ({
      id, name:exampleAgentName(id), color:agentMeta(id).color, works:count,
      share:works.length ? Math.round(100 * count / works.length) : 0,
      rating:rateByAgent.get(id) || 4.2,
    })).sort((a, b) => b.works - a.works);
    const rated = Math.max(1, Math.round(34 * scale)), good = Math.max(1, Math.round(14 * scale)), bad = scale >= 0.4 ? Math.max(1, Math.round(2 * scale)) : 0;
    const st = {
      period, agent:'all', days, works, now:[],
      lines:Array.from({ length:Math.max(1, Math.round(14 * scale)) }),
      agents,
      totals:{
        estimatedCost:Math.round(18.42 * scale * 100) / 100,
        priced:Math.max(1, Math.round(36 * scale)),
        works:works.length,
        done:works.length,
        finishedPct:100,
        typicalMs:Math.round(5.4 * 60000),
        saved:{ works:Math.max(1, Math.round(24 * scale)), fewer:Math.round(1840000 * scale), tokensPercent:36.4, costPercent:38 },
        tokens:Math.round(6420000 * scale),
        cache:Math.round(19800000 * scale),
        rating:4.5, combinedRated:rated, good, bad,
        experience:{ method:'7.0', n:rated, average:78.4, ...exampleCounts(rated, 78.4) },
      },
    };
    return { st, daily };
  }
  function exampleRecordHTML(catalog) {
    const costOn = showCost();
    const head = `<tr><th>Agent</th><th>Runs</th><th>Experience Rate</th><th class="sx-wide">Time</th><th class="sx-wide">Tokens / Run</th>${costOn ? '<th>Cost</th>' : ''}</tr>`;
    const recordSpecs = catalog.specs.slice(0, 4);
    const rows = recordSpecs.map(s => {
      const n = s.recordWorks * 2, half = Math.min(18, 60 / Math.sqrt(n)), score = s.all[0];
      const experience = { method:'7.0', n, score, low:round1(Math.max(0, score - half)), high:round1(Math.min(100, score + half)), status:n >= EXP_MIN ? 'rated' : 'insufficient', topGroup:false };
      const totalCost = Math.round(s.costPerWork * s.recordWorks * 100) / 100;
      const sub = [s.model, s.effort ? `${s.effort} effort` : '', s.recordKinds].filter(Boolean).join(' · ');
      return `<tr>
      <td><span class="sx-who">${avatar(s.agent, 22)}<span><b>${escHtml(s.agentName)}</b><small>${escHtml(sub)}</small></span></span></td>
      <td class="sx-num">${s.recordWorks}</td>
      <td class="sx-num">${experienceCellHTML(experience)}</td>
      <td class="sx-num sx-wide">${s.minutes.toFixed(1)} min</td>
      <td class="sx-num sx-wide">${fmt(s.tokens)}</td>${costOn ? `
      <td class="sx-num">${usd(s.costPerWork)}<small>${usd(totalCost)} total</small></td>` : ''}</tr>`;
    }).join('');
    const distinctAgents = [];
    for (const s of catalog.specs) if (!distinctAgents.some(a => a.agent === s.agent)) distinctAgents.push(s);
    const recentItems = EXAMPLE_RECENT_TEMPLATES.map((tpl, i) => ({ ...tpl, agent:(distinctAgents[i] || catalog.specs[i] || catalog.specs[0]).agentName }));
    const recent = `<div class="sx-orch-ratings"><div class="sx-orch-ratings-hd"><h3>Review notes <em class="sx-muted sx-num">${recentItems.length}</em></h3></div>
      <div class="sx-orch-ratings-list">${recentItems.map(r => `<div class="sx-ex-rating"><b>${escHtml(r.agent)}</b><span class="sx-ex-rscore">${r.score}/5</span><span class="sx-muted">${escHtml(r.context)}</span><span class="sx-ex-rnote">${escHtml(r.note)}</span></div>`).join('')}</div></div>`;
    const subCopy = costOn ? 'Per agent, model and effort · Experience Rate, tokens and cost' : 'Per agent, model and effort · Experience Rate, time and tokens';
    return card('sx-agents', `<div><p class="sx-eyebrow">Example project only</p><h2>Agent record</h2><p class="sx-muted">${subCopy}</p></div>`, `<div class="sx-scroll"><table class="sx-table orch-table">${head}${rows}</table></div>${recent}`);
  }
  function exampleBannerHTML(stAll) {
    const canRate = stAll.toRate.length > 0 && !(typeof HOSTED !== 'undefined' && HOSTED?.read);
    // On a computer the Orchestrator page is hidden (hosted.js ORCH_PAGE): New line starts the same job.
    const orchBtn = onCloud() && !HOSTED.onComputer ? ''
      : typeof orchPageHidden === 'function' && orchPageHidden() ? '<button type="button" class="btn sx-ex-primary" data-act="open-quick-start">New task</button>'
      : '<button type="button" class="btn sx-ex-primary" data-act="go-view" data-view="orchestrator">Open Orchestrator</button>';
    const rateBtn = canRate ? `<button type="button" class="btn" data-act="stats-jump-rate">Rate ${stAll.toRate.length} Run${stAll.toRate.length === 1 ? '' : 's'}</button>` : '';
    const toggleBtn = '<button type="button" class="sx-showall sx-ex-toggle" data-act="stats-example-toggle">Show my current stats</button>';
    return `<section class="sx-card sx-ex-banner" role="region" aria-label="Example statistics notice">
      <div class="sx-ex-head">
        <div>
          <p class="sx-eyebrow">Example statistics · Sample data</p>
          <h2>No ratings to show yet — here is an example</h2>
          <p class="sx-muted">Everything in the preview below uses sample data. Your real statistics replace it automatically as soon as ratings exist.</p>
        </div>
        <div class="sx-ex-actions">${orchBtn}${rateBtn}${toggleBtn}</div>
      </div>
      <div class="sx-ex-steps">
        <div class="sx-ex-step">
          <b>Mark a Run <span class="sx-ex-opt">optional</span></b>
          <p class="sx-muted">Give a finished Run a thumbs up or down${canRate ? ' (or use Needs your rating below)' : ''}.</p>
        </div>
        <div class="sx-ex-step">
          <b>Keep asking</b>
          <p class="sx-muted">What your next Ask says about the last Run counts too: asking to fix it means it fell short.</p>
        </div>
      </div>
      <p class="sx-ex-payoff">Your feedback gives each model and effort its Experience Rate, so Auto picks get better over time.</p>
    </section>`;
  }
  function exampleMiniNoticeHTML() {
    return `<section class="sx-card sx-ex-mini" role="region" aria-label="No ratings yet">
      <div><p class="sx-eyebrow">No ratings yet</p><p class="sx-muted">Mark Runs with a thumbs up or down, or just keep asking: your feedback rates each model and effort, so Auto picks get better over time.</p></div>
      <button type="button" class="btn sm" data-act="stats-example-toggle">View example</button>
    </section>`;
  }
  // ---------- Slim server GET /statistics cache (local servers, 404/HOSTED fallback) ----------
  const SERVER_STATS = { cache:new Map(), inflight:new Map(), last:new Map() };
  const SERVER_STATS_MAX = 32;
  const useServerStats = p => Boolean(
    p && p.id && !onCloud() &&
    !(typeof S !== 'undefined' && S?.noStatsApi) &&
    typeof api === 'function' && typeof pathFor === 'function'
  );
  function serverStatsKey(p, period, agent, rateLimit = 50, now = Date.now()) {
    const rl = rateLimit === 0 ? 0 : 50;
    return `${p.id}|${p.rev ?? ''}|${period}|${agent}|${dayKey(now)}|${currentPricesSig(p)}|${rl}`;
  }
  function normalizeServerStats(data, period, agent) {
    const t = data.totals || {};
    return {
      ...data,
      period:data.period || period,
      agent:data.agent || agent,
      totals:{ works:0, done:0, ended:0, failed:0, good:0, bad:0, rated:0, score:null, scored:0, rating:null, combinedRated:0, estimatedCost:null, priced:0, costPerWork:null, rateable:0, finishedPct:null, goodPct:null, tokens:null, cache:null, tokensPerWork:null, perGood:null, typicalMs:0, add:0, del:0, lines:0, fails:{ error:0, limit:0, stopped:0, discarded:0 }, saved:null, ...t },
      now:Array.isArray(data.now) ? data.now : [],
      agents:Array.isArray(data.agents) ? data.agents : [],
      agentModels:Array.isArray(data.agentModels) ? data.agentModels : [],
      breakdown:Array.isArray(data.breakdown) ? data.breakdown : [],
      models:Array.isArray(data.models) ? data.models : [],
      why:Array.isArray(data.why) ? data.why : [],
      toRate:Array.isArray(data.toRate) ? data.toRate : [],
      days:Array.isArray(data.days) ? data.days : [],
      agentChoices:Array.isArray(data.agentChoices) ? data.agentChoices : [],
      lineCount:data.lineCount ?? data.lines?.length ?? t.lines ?? 0,
    };
  }
  function emptyServerStats(period, agent) {
    return normalizeServerStats({ period, agent, _loading:true }, period, agent);
  }
  const statsQueryKey = (p, period, agent) => JSON.stringify([p.id, period, agent]);
  function loadServerStats(p, period = STATS_STATE.period, agent = STATS_STATE.agent, opts = {}) {
    if (!useServerStats(p)) return null;
    const rateLimit = opts.rateLimit === 0 ? 0 : 50;
    const key = serverStatsKey(p, period, agent, rateLimit);
    if (SERVER_STATS.cache.has(key)) return Promise.resolve(SERVER_STATS.cache.get(key));
    const query = statsQueryKey(p, period, agent);
    const active = SERVER_STATS.inflight.get(query);
    if (active) {
      if (active.key === key) return active.promise;
      // A new revision or a request for all ratings waits for this query's current page.
      return active.promise.then(() => {
        const current = typeof project === 'function' ? project(p.id) : p;
        if (!current || current.id !== p.id || serverStatsKey(current, period, agent, rateLimit) !== key) return null;
        return loadServerStats(current, period, agent, opts);
      });
    }
    const url = `${pathFor(p.id)}/statistics?period=${encodeURIComponent(period)}&agent=${encodeURIComponent(agent)}${rateLimit === 0 ? '&rateLimit=0' : ''}`;
    const req = Promise.resolve(api(url)).then(raw => {
      const current = typeof project === 'function' ? project(p.id) : p;
      if (!raw || typeof raw !== 'object' || !current || current.id !== p.id ||
          key !== serverStatsKey(current, period, agent, rateLimit) || !useServerStats(current)) return null;
      const data = normalizeServerStats(raw, period, agent);
      SERVER_STATS.cache.set(key, data);
      if (SERVER_STATS.cache.size > SERVER_STATS_MAX) SERVER_STATS.cache.delete(SERVER_STATS.cache.keys().next().value);
      if (period === STATS_STATE.period && agent === STATS_STATE.agent) {
        SERVER_STATS.last.set(p.id, data);
        if (typeof project !== 'function' || project()?.id === p.id) refreshStats();
      }
      return data;
    }).catch(error => {
      if (error?.status === 404) {
        if (typeof S !== 'undefined' && S) S.noStatsApi = true;
        SERVER_STATS.cache.clear();
        SERVER_STATS.last.clear();
        if (typeof readNeeds === 'function') {
          readNeeds(p, { parts:['stats'] }).then(() => refreshStats(true)).catch(() => {});
        } else refreshStats(true);
      }
      return null;
    }).finally(() => {
      if (SERVER_STATS.inflight.get(query)?.promise === req) SERVER_STATS.inflight.delete(query);
    });
    SERVER_STATS.inflight.set(query, { key, promise:req });
    return req;
  }
  function resolveStats(p, opts = {}) {
    const period = opts.period || STATS_STATE.period, agent = opts.agent || STATS_STATE.agent;
    if (!opts.now && !opts.prices && !opts.clientOnly && useServerStats(p)) {
      const wantAll = Boolean(opts.rateAll ?? STATS_STATE.rateAll);
      const allKey = serverStatsKey(p, period, agent, 0);
      const allHit = SERVER_STATS.cache.get(allKey);
      if (allHit) return { st:allHit, fromServer:true, loading:false };
      const key = serverStatsKey(p, period, agent, 50);
      const hit = SERVER_STATS.cache.get(key);
      if (hit) {
        const total = hit.toRateTotal ?? hit.toRate.length;
        if (wantAll && hit.toRate.length < total) {
          loadServerStats(p, period, agent, { rateLimit:0 });
          return { st:hit, fromServer:true, loading:true };
        }
        return { st:hit, fromServer:true, loading:false };
      }
      loadServerStats(p, period, agent, { rateLimit:wantAll ? 0 : 50 });
      const prev = SERVER_STATS.last.get(p.id);
      if (prev?.period === period && prev.agent === agent) return { st:prev, fromServer:true, loading:true };
      if (p.partial && !(p.parts || []).includes('stats')) return { st:emptyServerStats(period, agent), fromServer:true, loading:true };
    }
    return { st:computeProjectStats(p, { period, agent, ...opts }), fromServer:false, loading:false };
  }

  function hasOrchRatings(p) {
    if (typeof ORCH === 'undefined' || !ORCH || ORCH.project !== p?.id || !ORCH.stats) return false;
    if (Array.isArray(ORCH.stats.ratings) && ORCH.stats.ratings.length > 0) return true;
    return (ORCH.stats.rows || []).some(r => Number.isFinite(r.rating) || Number.isFinite(r.score) || r.good > 0 || r.bad > 0 || r.scored > 0);
  }
  function statsRatingState(p, opts = {}) {
    const period = opts.period || STATS_STATE.period, agent = opts.agent || STATS_STATE.agent;
    const { st, fromServer, loading } = resolveStats(p, { period, agent, ...opts });
    const stAll = fromServer
      ? (SERVER_STATS.cache.get(serverStatsKey(p, 'all', 'all', 0)) || SERVER_STATS.cache.get(serverStatsKey(p, 'all', 'all', 50)) || st)
      : (period === 'all' && agent === 'all' ? st : computeProjectStats(p, { ...opts, period:'all', agent:'all' }));
    const statsPending = Boolean(fromServer && loading && st._loading);
    const projectHasRatings = Boolean(st.hasAnyRatings) || st.totals.combinedRated > 0 || stAll.totals.combinedRated > 0 || (Number(stAll.totals.experience?.n) || 0) > 0 || hasOrchRatings(p);
    const key = String(onCloud() ? 30 : periodDays(period));
    const indexData = INDEX.key === key ? INDEX.data : null;
    const indexHasRanked = !onCloud() && Boolean(indexData?.tables?.all && withScore(indexData.tables.all).length);
    const indexPending = !onCloud() && !projectHasRatings && typeof api === 'function' && typeof pathFor === 'function' && !INDEX.data && !INDEX.error;
    const noRatings = !projectHasRatings && !indexHasRanked && !indexPending && !statsPending;
    if (p?.id && STATS_STATE.exampleProject !== p.id) {
      STATS_STATE.exampleProject = p.id;
      STATS_STATE.exampleView = '';
    }
    const showExample = noRatings && STATS_STATE.exampleView !== 'real';
    return { st, stAll, projectHasRatings, indexData, indexHasRanked, indexPending, statsPending, noRatings, showExample };
  }
  const isExampleStats = (p, opts = {}) => statsRatingState(p, opts).showExample;

  const hasLocalRecord = () => typeof statsRecordHTML === 'function' && !(typeof HOSTED !== 'undefined' && HOSTED);

  function renderStatsBody(p, opts = {}) {
    if (!onCloud()) loadIndex(p);
    const state = statsRatingState(p, opts), { st, stAll, statsPending, noRatings, showExample } = state;
    const periods = PERIODS.map(([k, label]) => `<button type="button" role="tab" aria-selected="${STATS_STATE.period === k}" data-act="stats-period" data-period="${k}">${label}</button>`).join('');
    if (statsPending) {
      const html = `<div class="sx-top"><div class="sx-title"><p class="sx-eyebrow">Project statistics</p><h1>Statistics</h1></div><div class="sx-filters"><div class="seg" role="tablist" aria-label="Period">${periods}</div></div></div>
        <section class="sx-card"><p class="sx-muted" role="status">Loading statistics…</p></section>`;
      return { html, showExample:false };
    }
    if (showExample) {
      const period = opts.period || STATS_STATE.period;
      const catalog = resolveExampleCatalog(opts);
      const ex = exampleProjectBundle(opts.now || Date.now(), period, catalog);
      const span = PERIODS.find(x => x[0] === period)?.[1] || '';
      const exScope = onCloud() ? 'Example · All PenEcho users · last 30 days'
        : `Example · All 3 projects on this computer · ${period === 'all' ? 'all time' : span.toLowerCase()}`;
      const exAbout = 'Sample Experience Rates: how often each model and effort gave you what you wanted, across every workflow step.';
      const exIndex = indexCardsHTML(exampleIndexData(catalog), { scope:exScope, about:exAbout, example:true });
      const cloudCard = onCloud() ? agentsRatingsCard() : '';
      const html = `<div class="sx-top"><div class="sx-title"><p class="sx-eyebrow">Project statistics</p><h1>Statistics <span class="sx-ex-pill">Example</span></h1></div><div class="sx-filters"><div class="seg" role="tablist" aria-label="Period">${periods}</div></div></div>
        ${exampleBannerHTML(stAll)}
        <div class="sx-ex-frame" aria-label="Example statistics preview">
          <div class="sx-ex-strip"><span>Example preview · Sample data for illustration</span></div>
          ${totalsHTML(ex.st)}
          <div class="sx-charts">${dailyHTML(ex.st, p, { dailyRows:ex.daily, eyebrow:'Example project · Runs by day' })}${agentShareHTML(ex.st, p, { eyebrow:'Example project · Agents' })}</div>
          ${exIndex}${cloudCard}${exampleRecordHTML(catalog)}
        </div>`;
      return { html, showExample:true };
    }
    const agents = [['all', 'All agents'], ...st.agentChoices.map(id => [id, agentMeta(id).name])].map(([k, label]) => `<button type="button" role="tab" aria-selected="${STATS_STATE.agent === k}" data-act="stats-agent" data-agent="${escHtml(k)}">${escHtml(label)}</button>`).join('');
    const html = `<div class="sx-top"><div class="sx-title"><p class="sx-eyebrow">Project statistics</p><h1>Statistics</h1></div><div class="sx-filters"><div class="seg" role="tablist" aria-label="Period">${periods}</div>${st.agentChoices.length > 1 || STATS_STATE.agent !== 'all' ? `<div class="seg sx-agent-seg" role="tablist" aria-label="Agent">${agents}</div>` : ''}</div></div>
      ${noRatings ? exampleMiniNoticeHTML() : ''}
      ${totalsHTML(st)}<div class="sx-charts">${dailyHTML(st, p)}${agentShareHTML(st, p)}</div>${indexHTML(p)}${hasLocalRecord() ? '' : hostedAgentsHTML(st)}`;
    return { html, showExample:false };
  }
  const statsInnerHTML = (p, opts = {}) => renderStatsBody(p, opts).html;
  function statsRateSlotHTML(p, opts = {}) {
    const { st } = resolveStats(p, { period:STATS_STATE.period, agent:STATS_STATE.agent, ...opts });
    return rateHTML(st);
  }
  // Order on page: Overview (#statsBody) -> One unified Agents section (#statsRecord) -> Needs your rating (#statsRate) -> Model prices (#statsPrices).
  function statsHTML(p) {
    const { html, showExample } = renderStatsBody(p);
    return `<div class="page sx-page${showExample ? ' is-example' : ''}"><div class="sx-body" id="statsBody">${html}</div>
    ${typeof statsRecordHTML === 'function' ? statsRecordHTML(p) : ''}<div class="sx-rate-slot" id="statsRate">${statsRateSlotHTML(p)}</div>${typeof statsPricesHTML === 'function' ? statsPricesHTML(p) : ''}</div>`;
  }

  // Redrawn only when something changed. The control in use keeps the keyboard, found again by what it does.
  function paintSlot(el, next, force) {
    if (!el || (!force && el.dataset.h === next)) return;
    const active = document.activeElement, keep = el.contains(active) && active.dataset.act ? { ...active.dataset } : null;
    el.innerHTML = el.dataset.h = next;
    if (keep) [...el.querySelectorAll('[data-act]')].find(x => Object.entries(keep).every(([k, v]) => x.dataset[k] === v))?.focus({ preventScroll:true });
  }
  function refreshStats(force) {
    const body = typeof $ === 'function' ? $('#statsBody') : null, p = typeof project === 'function' ? project() : null;
    if (!body || !p) return;
    const rate = typeof $ === 'function' ? $('#statsRate') : null;
    const { html, showExample } = renderStatsBody(p);
    body.closest?.('.sx-page')?.classList.toggle('is-example', showExample);
    paintSlot(body, html, force);
    if (rate) paintSlot(rate, statsRateSlotHTML(p), force);
    // The Agent record's Experience Rate comes from the same /statistics answer: redraw it when that answer arrives.
    if (typeof orchPaint === 'function' && typeof orchRecordHTML === 'function' && typeof HOSTED !== 'undefined' && !HOSTED) orchPaint('statsRecord', orchRecordHTML);
  }
  function bindStatsPage(el) {
    if (el) el.dataset.h = el.innerHTML;
    const rate = typeof $ === 'function' ? $('#statsRate') : null;
    if (rate) rate.dataset.h = rate.innerHTML;
  }

  if (typeof ACT !== 'undefined') {
    const set = (key, value) => { STATS_STATE[key] = value; refreshStats(true); };
    ACT['stats-period'] = el => {
      STATS_STATE.day = '';
      set('period', el.dataset.period || '30d');
      if (typeof orchSyncStatsFilter === 'function') orchSyncStatsFilter(STATS_STATE.period, STATS_STATE.agent, true);
    };
    ACT['stats-agent'] = el => {
      STATS_STATE.open = '';
      set('agent', el.dataset.agent || 'all');
      if (typeof orchSyncStatsFilter === 'function') orchSyncStatsFilter(STATS_STATE.period, STATS_STATE.agent, false);
    };
    ACT['stats-sort'] = el => set('sort', el.dataset.sort || 'works');
    ACT['stats-agent-open'] = el => set('open', STATS_STATE.open === el.dataset.agent ? '' : el.dataset.agent);
    ACT['stats-agents-all'] = () => set('agentsAll', !STATS_STATE.agentsAll);
    ACT['stats-line-sort'] = el => set('lineSort', el.dataset.sort || 'works');
    ACT['stats-day'] = el => set('day', STATS_STATE.day === el.dataset.day ? '' : el.dataset.day);
    ACT['stats-rate-all'] = () => {
      STATS_STATE.rateAll = !STATS_STATE.rateAll;
      const p = typeof project === 'function' ? project() : null;
      if (STATS_STATE.rateAll && p && useServerStats(p)) {
        const { st } = resolveStats(p, { period:STATS_STATE.period, agent:STATS_STATE.agent });
        const total = st.toRateTotal ?? st.toRate.length;
        if (st.toRate.length < total) loadServerStats(p, STATS_STATE.period, STATS_STATE.agent, { rateLimit:0 });
      }
      refreshStats(true);
    };
    ACT['stats-index-kind'] = el => set('indexKind', el.dataset.kind || 'all');
    ACT['stats-day-by'] = el => set('dayBy', el.dataset.by === 'kind' ? 'kind' : 'agent');
    ACT['stats-example-toggle'] = () => set('exampleView', STATS_STATE.exampleView === 'real' ? '' : 'real');
    ACT['stats-jump-rate'] = () => {
      const rate = typeof $ === 'function' ? $('#statsRate') : null;
      rate?.scrollIntoView?.({ behavior:'smooth', block:'start' });
      rate?.querySelector?.('[data-act="work-rate"]')?.focus?.({ preventScroll:true });
    };
  }

  // The Agent record (orchestrator.js) shows the same cell, from this period's /statistics answer for the model and effort.
  const expKey = (model, effort) => `${String(model || '').toLowerCase()}|${String(effort || '').toLowerCase()}`;
  function statsExperienceLookup(p) {
    const found = new Map();
    if (!p) return (model, effort) => null;
    const { st } = resolveStats(p, { period:STATS_STATE.period, agent:STATS_STATE.agent });
    for (const a of st.agentModels || []) if (a.experience && !found.has(expKey(a.model, a.effort))) found.set(expKey(a.model, a.effort), a.experience);
    return (model, effort) => found.get(expKey(model, effort)) || null;
  }
  const exported = { statsExperienceCellHTML:experienceCellHTML, statsExperienceLookup, computeProjectStats, statsHTML, statsInnerHTML, statsRateSlotHTML, agentShareHTML, projectAgentShareHTML, projectDailySeries, periodDays, refreshStats, bindStatsPage, isExampleStats, loadServerStats, SERVER_STATS, STATS_STATE, STATS_INDEX:INDEX };
  if (typeof module !== 'undefined' && module.exports) module.exports = { ...exported, experienceCellHTML, indexCardsHTML, exampleIndexData, resolveExampleCatalog };
  else Object.assign(root, exported, { statsDisplay:{ fmt, usd, avatar, agentColor } });
})(typeof window !== 'undefined' ? window : globalThis);
