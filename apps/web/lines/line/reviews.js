// Reviews of a Work: who may review it, and what the review said.
function makeOrchReviewStation(l, s) {
  if (!s || !isWork(s) || isReviewWork(s) || !(s.reviewing || (s.reviewStopped && typeof s.reviewStopped === 'object') || (s.review && typeof s.review === 'object'))) return null;
  if (typeof orchReviewStation === 'function') {
    const built = orchReviewStation(l, s);
    if (built) { if (!built.agent) built.agent = reviewAgentOf(built.review || built.reviewPending || built.reviewStopped); return built; }
  }
  const pending = s.reviewing && s.reviewPending && typeof s.reviewPending === 'object' ? s.reviewPending : null;
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const r = !s.reviewing && !stopped && s.review && typeof s.review === 'object' ? s.review : null;
  const info = r || pending || stopped || {};
  const unexpected = Boolean(stopped && stopped.stopWhy !== 'stopped');
  const state = s.reviewing ? 'active' : stopped ? (unexpected ? 'error' : 'off') : 'done';
  return {
    id:reviewStepId(s.id),
    index:s.index,
    kind:'orch-review',
    isOrchReview:true,
    workId:s.id,
    workLabel:displayRunLabel(s),
    workAgent:s.agent || '',
    workTook:s.took || '',
    label:'Orchestrator review',
    state,
    ...(stopped && !unexpected ? { off:'stopped' } : {}),
    ...(stopped?.stopWhy ? { stopWhy:stopped.stopWhy } : {}),
    ...(stopped?.reason ? { why:stopped.reason } : {}),
    ...(stopped?.resetsAt ? { resetsAt:stopped.resetsAt } : {}),
    ...(stopped?.canContinue ? { canContinue:true } : {}),
    reviewing:Boolean(s.reviewing),
    review:r,
    reviewPending:pending,
    reviewStopped:stopped,
    agent:reviewAgentOf(info),
    took:r?.took || '',
    when:r?.at || stopped?.stoppedAt || pending?.startedAt || '',
    out:r ? (reviewNoteOf(r) || (r.verdict === 'unverified' ? 'Unverified' : r.score ? `${r.score}/5` : '')) : stopped ? (stopped.reason || 'Stopped') : 'Reviewing…',
    text:'',
    files:[],
    pictures:[],
    refers:[],
    detail:'',
  };
}
function lineStation(l, id) {
  if (!l || !id) return null;
  const direct = typeof stationById === 'function' ? stationById(l, id) : l.stations?.find(s => s.id === id);
  if (direct) {
    if (isOrchReview(direct) && !direct.agent) direct.agent = reviewAgentOf(direct.review || direct.reviewPending || direct.reviewStopped);
    return direct;
  }
  const m = /^(.+)--review$/.exec(String(id));
  if (!m) return null;
  const work = l.stations?.find(s => s.id === m[1]);
  return work ? makeOrchReviewStation(l, work) : null;
}
const duplicateMergeStop = (prev, next) => Boolean(prev && next
  && prev.kind === 'merge' && next.kind === 'merge'
  && prev.state === 'done' && next.state === 'done'
  && !prev.finished && !next.finished
  && String(prev.out || '').trim()
  && String(prev.out || '').trim() === String(next.out || '').trim());
function threadStations(l) {
  const existing = new Set((l?.stations || []).filter(isOrchReview).map(s => s.id));
  const out = [];
  for (const s of l?.stations || []) {
    if (isOrchReview(s)) {
      if (!s.agent) s.agent = reviewAgentOf(s.review || s.reviewPending || s.reviewStopped);
      out.push(s);
      continue;
    }
    if (duplicateMergeStop(out[out.length - 1], s)) {
      out[out.length - 1] = s;
      continue;
    }
    out.push(s);
    if (!existing.has(reviewStepId(s.id))) {
      const rv = makeOrchReviewStation(l, s);
      if (rv) out.push(rv);
    }
  }
  return out;
}
const canRate = s => isWork(s) && !s.unsent && !isReviewWork(s) && !isOrchReview(s) && (s.state === 'done' || s.state === 'off');
function ratingBadge(s) {
  if (isReviewWork(s) || isOrchReview(s) || (s.rating !== 'good' && s.rating !== 'bad')) return '';
  const good = s.rating === 'good';
  const tip = s.ratingNote ? `${good ? 'Good' : 'Not good'}: ${s.ratingNote}` : good ? 'Rated good' : 'Rated not good';
  return `<span class="lp-rate-badge is-${esc(s.rating)}" title="${esc(tip)}" aria-label="${esc(tip)}">${ic(good ? 'thumbUp' : 'thumbDown', 12)}</span>`;
}
function orchRatingBadge(s) {
  const score = Number(s.orchScore);
  if (isReviewWork(s) || isOrchReview(s) || !(score >= 1 && score <= 5)) return '';
  const label = s.review ? `Orchestrator review: ${score}/5` : `Orchestrator: ${score}/5`;
  const by = s.review ? reviewBySummary(s.review) : '';
  const tip = by ? `${label} by ${by}${s.orchNote ? ` — ${s.orchNote}` : ''}` : s.orchNote ? `${label}: ${s.orchNote}` : label;
  return `<span class="lp-orch-badge" title="${esc(tip)}" aria-label="${esc(tip)}">${ic('orchestrate', 12)}<span>${score}/5</span></span>`;
}
const reviewModeLabel = info => info?.mode === 'user' ? 'User assigned' : info?.mode === 'auto' ? 'Auto reviewer' : '';
const reviewModeShort = info => info?.mode === 'user' ? 'Assigned' : info?.mode === 'auto' ? 'Auto' : '';
function reviewSpecsOf(info) {
  if (!info || typeof info !== 'object') return { model:'', effort:'' };
  let model = String(info.model || '').trim();
  let effort = String(info.effort || '').trim();
  if ((!model || !effort) && typeof S === 'object' && Array.isArray(S?.presets?.presets)) {
    const preset = (info.presetId && S.presets.presets.find(p => p && p.id === info.presetId && (!info.agent || p.agent === info.agent))) || null;
    if (preset) {
      if (!model) model = String(preset.model || preset.effectiveModel || '').trim();
      if (!effort) effort = String(preset.effort || preset.effectiveEffort || '').trim();
    }
  }
  return { model, effort };
}
function reviewExtraSpecsOf(info, by = String(info?.by || '').trim()) {
  const { model, effort } = reviewSpecsOf(info);
  const lowBy = by.toLowerCase();
  const hasModel = Boolean(model && lowBy.includes(model.toLowerCase()));
  const escRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hasEffort = Boolean(effort && new RegExp(`(?:^|[·\\s(])${escRe(effort)}\\s+effort(?:$|[·\\s)])`, 'i').test(by));
  return { model:hasModel ? '' : model, effort:hasEffort ? '' : effort };
}
function reviewSpecsHTML(specs, cls = 'rv-agent-specs') {
  if (!specs?.model && !specs?.effort) return '';
  return `<span class="${cls}">${specs.model ? `<code>${esc(specs.model)}</code>` : ''}${specs.model && specs.effort ? ' · ' : ''}${specs.effort ? `${esc(specs.effort)} effort` : ''}</span>`;
}
function reviewBySummary(info) {
  const by = String(info?.by || '').trim();
  const extra = reviewExtraSpecsOf(info, by);
  return [by, extra.model, extra.effort ? `${extra.effort} effort` : ''].filter(Boolean).join(' · ');
}
function reviewWhyText(info) {
  const why = String(info?.why || '').trim();
  if (why) return why;
  if (info?.mode === 'user') return 'Assigned by you in Orchestrator settings (Reviewer).';
  if (info?.mode === 'auto') return 'Auto-picked by the Orchestrator from available reviewers that did not do this Run.';
  return info?.by ? 'Selected by the Orchestrator as an independent reviewer (selection reason was not recorded for this earlier review).' : '';
}
function reviewStopMeta(s) {
  const info = (!s.reviewing && !s.reviewStopped && s.review) || s.reviewPending || s.reviewStopped || {};
  const mode = reviewModeShort(info);
  if (mode) return mode;
  return info.by ? info.by.split(' · ')[0] : 'Orchestrator';
}
const canControlReview = l => Boolean(!HOSTED && l && !l.archived && !l.closed);
function reviewStopButtonHTML(l, workId, cls = 'btn sm') {
  if (!canControlReview(l) || !workId) return '';
  return `<button type="button" class="${cls} lp-rv-stop" data-act="review-stop" data-line="${esc(l.id)}" data-work="${esc(workId)}" title="Stop this review">${ic('stop', 14)}Stop</button>`;
}
function reviewContinueButtonHTML(l, s, cls = 'btn sm primary') {
  const stopped = s?.reviewStopped;
  const allow = typeof can === 'function' ? can('continue-work') : true;
  if (!canControlReview(l) || !stopped || !allow || !(s.canContinue || stopped.canContinue)) return '';
  const workId = isOrchReview(s) ? s.workId : s.id;
  return `<button type="button" class="${cls} lp-continue" data-act="review-continue" data-line="${esc(l.id)}" data-work="${esc(workId)}" title="Continue this review from where it stopped">${ic('play', 14)}Continue</button>`;
}
function reviewResendButtonHTML(p, l, s, cls = 'btn sm', { picker = true, force = false, label = 'Send again', title = 'Start this review again from scratch' } = {}) {
  const stopped = s?.reviewStopped;
  if (!canControlReview(l) || (!force && !stopped)) return '';
  const workId = isOrchReview(s) ? s.workId : s.id;
  const workSt = isOrchReview(s) ? (l.stations?.find(x => x.id === workId) || null) : s;
  const info = picker && p && workSt ? workReviewCandidates(p, workSt) : null;
  const hasPicker = Boolean(info && info.eligible.length > 0);
  const main = `<button type="button" class="${cls} lp-resend" data-act="review-resend" data-line="${esc(l.id)}" data-work="${esc(workId)}" title="${esc(title)}">${ic('send', 14)}${esc(label)}</button>`;
  if (!hasPicker) return main;
  return `<span class="rv-resend-split">${main}<button type="button" class="${cls} rv-resend-pick" data-act="review-resend-pick" data-line="${esc(l.id)}" data-work="${esc(workId)}" aria-haspopup="menu" aria-label="Choose reviewer to re-review" title="Choose reviewer">${ic('down', 13)}</button></span>`;
}
function reviewStopHeadline(s, stopped) {
  const target = { state:stopped?.stopWhy === 'stopped' ? 'off' : 'error', off:stopped?.stopWhy === 'stopped' ? 'stopped' : '', stopWhy:stopped?.stopWhy || 'error', resetsAt:stopped?.resetsAt || 0 };
  const words = typeof stopWhyWords === 'function' ? stopWhyWords(target) : '';
  return words || (stopped?.stopWhy === 'stopped' ? 'You stopped it' : stopped?.stopWhy === 'limit' ? 'Stopped: hit its usage limit' : 'Stopped with an error');
}
function reviewStopRawReason(stopped, headline) {
  const raw = String(stopped?.reason || '').trim();
  if (!raw || raw === headline || stopped?.stopWhy === 'stopped') return '';
  if (stopped?.stopWhy === 'limit' && headline) return '';
  return raw;
}
function orchRateCardHTML(s, l = null) {
  if (isReviewWork(s) || isOrchReview(s)) return '';
  const lineId = l?.id || (typeof S === 'object' ? S?.route?.line : '') || '';
  const hasReview = Boolean(s.review && typeof s.review === 'object');
  if (s.reviewing) {
    const pending = s.reviewPending && typeof s.reviewPending === 'object' ? s.reviewPending : null;
    const mode = reviewModeLabel(pending);
    const byText = reviewBySummary(pending);
    const stopBtn = l ? reviewStopButtonHTML(l, s.id) : '';
    const openBtn = lineId ? `<button type="button" class="btn sm lpp-orch-open" data-act="line-work" data-line="${esc(lineId)}" data-step="${esc(reviewStepId(s.id))}">View review</button>` : '';
    return `<section class="lpp-orch-rate is-reviewing" aria-label="Orchestrator review">
      <div class="lpp-orch-rate-head"><span class="lpp-orch-rate-label">${ic('orchestrate', 14)}<span>Orchestrator review</span></span>${mode ? `<span class="rv-mode is-${esc(pending.mode)}">${esc(mode)}</span>` : ''}<span class="lpp-orch-wait"><i class="spin" aria-hidden="true"></i>Reviewing…</span></div>
      ${byText || pending?.why ? `<p class="lpp-orch-note">${byText ? `<strong>${esc(byText)}</strong>` : ''}${byText && pending?.why ? ' — ' : ''}${pending?.why ? esc(pending.why) : ''}</p>` : ''}
      ${stopBtn || openBtn ? `<div class="lpp-orch-foot">${stopBtn}${openBtn}</div>` : ''}
    </section>`;
  }
  if (s.reviewStopped && typeof s.reviewStopped === 'object') {
    const stopped = s.reviewStopped;
    const mode = reviewModeLabel(stopped);
    const unexpected = stopped.stopWhy !== 'stopped';
    const headline = reviewStopHeadline(s, stopped);
    const raw = reviewStopRawReason(stopped, headline);
    const contBtn = l ? reviewContinueButtonHTML(l, s) : '';
    const resendBtn = l ? reviewResendButtonHTML(typeof project === 'function' ? project() : null, l, s) : '';
    const openBtn = lineId ? `<button type="button" class="btn sm lpp-orch-open" data-act="line-work" data-line="${esc(lineId)}" data-step="${esc(reviewStepId(s.id))}">View review</button>` : '';
    return `<section class="lpp-orch-rate ${unexpected ? 'is-stopped' : 'is-off'}" aria-label="Orchestrator review">
      <div class="lpp-orch-rate-head"><span class="lpp-orch-rate-label">${ic('orchestrate', 14)}<span>Orchestrator review</span></span>${mode ? `<span class="rv-mode is-${esc(stopped.mode)}">${esc(mode)}</span>` : ''}<span class="${unexpected ? 'rv-status-error' : 'rv-status-off'}">${esc(unexpected ? 'Stopped' : 'Stopped by you')}</span></div>
      <p class="lpp-orch-note"><strong>${esc(headline)}</strong>${raw ? ` — ${esc(raw)}` : ''}</p>
      ${contBtn || resendBtn || openBtn ? `<div class="lpp-orch-foot">${contBtn}${resendBtn}${openBtn}</div>` : ''}
    </section>`;
  }
  const score = Number(s.orchScore);
  const hasScore = score >= 1 && score <= 5;
  const r = hasReview ? s.review : null;
  if (!hasScore && !(r && (r.verdict === 'unverified' || r.ignored))) return '';
  const mode = r ? reviewModeLabel(r) : '';
  const verdict = r ? reviewVerdictOf(r) : '';
  const headline = r ? reviewHeadlineOf(r) : null;
  const headBadge = r?.ignored
    ? '<span class="rv-ignored-badge">Ignored in stats</span>'
    : verdict === 'unverified'
      ? '<strong class="rv-score v-unverified">Unverified</strong>'
      : verdict
        ? `<strong class="lpp-orch-rate-score rv-score ${esc(headline.cls)}">${esc(headline.text)}</strong>`
        : `<strong class="lpp-orch-rate-score">${score}/5</strong>`;
  const byText = r ? (reviewBySummary(r) || s.orchBy) : s.orchBy;
  const noteText = s.orchNote || (r ? reviewNoteOf(r) : '');
  const extraNotes = r?.notes ? String(r.notes).trim() : '';
  const showExtraNotes = Boolean(extraNotes && extraNotes !== String(noteText || '').trim());
  const openBtn = hasReview && lineId ? `<button type="button" class="btn sm lpp-orch-open" data-act="line-work" data-line="${esc(lineId)}" data-step="${esc(reviewStepId(s.id))}">View review details${ic('right', 13)}</button>` : '';
  return `<section class="lpp-orch-rate${r?.ignored ? ' is-off' : ''}" aria-label="${hasReview ? 'Orchestrator review' : 'Orchestrator rating'}">
    <div class="lpp-orch-rate-head"><span class="lpp-orch-rate-label">${ic('orchestrate', 14)}<span>${hasReview ? 'Orchestrator review' : 'Orchestrator rating'}</span></span>${mode ? `<span class="rv-mode is-${esc(r.mode)}">${esc(mode)}</span>` : ''}${headBadge}${openBtn}</div>
    ${byText || r?.why ? `<div class="lpp-orch-meta">${byText ? `<span class="lpp-orch-by">${esc(byText)}</span>` : ''}${r?.why ? `<span class="lpp-orch-why">${esc(r.why)}</span>` : ''}</div>` : ''}
    ${noteText ? `<p class="lpp-orch-note">${esc(noteText)}</p>` : ''}
    ${showExtraNotes ? `<div class="at-say lpp-orch-extra-notes">${typeof sayHTML === 'function' ? sayHTML(extraNotes) : `<p>${esc(extraNotes)}</p>`}</div>` : ''}
  </section>`;
}
// ---------- On-demand Work review button (Quiet Split beside Refer) ----------
const WORK_REVIEW_PICK = new Map();
const WORK_REVIEW_RECENT_KEY = 'penecho-recent-reviewers-v1';
const WORK_REVIEW_RECENT_MAX = 20;
let WORK_REVIEW_RECENT = null;
const workReviewKey = (p, l, s) => `${p?.id || ''}\0${l?.id || ''}\0${s?.id || ''}`;
const canManualReview = (l, s) => Boolean(!HOSTED && l && !l.archived && !l.closed && s && isWork(s) && !isReviewWork(s) && !isOrchReview(s) && !s.unsent && s.state === 'done');
function normalizeRecentReviewers(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String(raw || '').trim();
    if (id && id !== 'auto' && !out.includes(id)) out.push(id);
    if (out.length >= WORK_REVIEW_RECENT_MAX) break;
  }
  return out;
}
function loadRecentReviewersCache() {
  if (Array.isArray(WORK_REVIEW_RECENT)) return WORK_REVIEW_RECENT;
  try {
    const raw = typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage.getItem(WORK_REVIEW_RECENT_KEY) : null;
    WORK_REVIEW_RECENT = raw ? normalizeRecentReviewers(JSON.parse(raw)) : [];
  } catch {
    WORK_REVIEW_RECENT = [];
  }
  return WORK_REVIEW_RECENT;
}
function saveRecentReviewersCache(list) {
  WORK_REVIEW_RECENT = normalizeRecentReviewers(list);
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(WORK_REVIEW_RECENT_KEY, JSON.stringify(WORK_REVIEW_RECENT));
    }
  } catch { /* Keep in memory if storage is unavailable. */ }
  return WORK_REVIEW_RECENT;
}
function recordRecentReviewer(p, reviewerId, serverList = null) {
  const set = typeof orchSettings === 'function' ? orchSettings(p) : null;
  if (Array.isArray(serverList)) {
    const next = saveRecentReviewersCache(serverList);
    if (set) set.recentReviewers = [...next];
    return next;
  }
  const id = String(reviewerId || '').trim();
  if (!id || id === 'auto') return loadRecentReviewersCache();
  const base = Array.isArray(set?.recentReviewers) && set.recentReviewers.length ? set.recentReviewers : loadRecentReviewersCache();
  const next = saveRecentReviewersCache([id, ...base]);
  if (set) set.recentReviewers = [...next];
  return next;
}
function recentReviewerIdsFromProject(p) {
  if (!p || typeof allLines !== 'function') return [];
  const seen = [];
  for (const l of allLines(p)) {
    for (const st of l?.stations || []) {
      const rv = st?.review && typeof st.review === 'object' ? st.review : (st?.reviewPending && typeof st.reviewPending === 'object' ? st.reviewPending : null);
      if (!rv || !rv.manual || rv.mode !== 'user' || !rv.presetId) continue;
      const ts = Date.parse(rv.at || rv.startedAt || '') || 0;
      seen.push({ id:String(rv.presetId).trim(), ts });
    }
  }
  seen.sort((a, b) => b.ts - a.ts);
  return normalizeRecentReviewers(seen.map(x => x.id));
}
function recentReviewerIds(p, set) {
  const fromServer = normalizeRecentReviewers(set?.recentReviewers);
  if (fromServer.length) return fromServer;
  const fromCache = loadRecentReviewersCache();
  if (fromCache.length) return fromCache;
  return recentReviewerIdsFromProject(p);
}
function workReviewModelOf(raw) {
  const s = String(raw || '').trim();
  const base = s.includes('/') ? s.slice(s.lastIndexOf('/') + 1).trim() : s;
  const m = base.toLowerCase();
  if (!m || m === 'default' || m === 'auto') return '';
  return m;
}
function workStationModelOf(s) {
  if (!s) return '';
  const direct = workReviewModelOf(
    s.model
    || s.picked?.model
    || s.tokens?.requestModelId
    || s.tokens?.requestModel
    || s.tokens?.lastRequest?.model
    || s.selected?.model
    || s.resolvedModel
    || ''
  );
  if (direct) return direct;
  const presets = Array.isArray(S?.presets?.presets) ? S.presets.presets : [];
  const workPreset = s.savedAgentId ? presets.find(x => x.id === s.savedAgentId) : null;
  if (workPreset) return workReviewModelOf(workPreset.model || workPreset.effectiveModel || '');
  const autoPreset = s.agent ? presets.find(x => x.auto && x.agent === s.agent) : null;
  return workReviewModelOf(autoPreset?.model || autoPreset?.effectiveModel || '');
}
function sameReviewerAsWork(r, s) {
  if (!r || !s) return false;
  if (r.id && s.savedAgentId && r.id === s.savedAgentId) return true;
  const agent = String(r.agent || '').trim();
  const mine = workReviewModelOf(r.model);
  const theirs = workStationModelOf(s);
  if (!mine || !theirs) return Boolean(agent && s.agent && agent === s.agent);
  if (mine === theirs) return true;
  if (agent && s.agent && agent === s.agent) {
    const aliasOf = (short, full) => /^[a-z0-9]{3,}$/.test(short) && (full.includes(`-${short}-`) || full.endsWith(`-${short}`) || full.startsWith(`${short}-`));
    if (aliasOf(mine, theirs) || aliasOf(theirs, mine)) return true;
  }
  return false;
}
function workReviewCandidates(p, s) {
  if (typeof orchSettings !== 'function') return null;
  const set = orchSettings(p);
  if (!set || !Array.isArray(set.reviewers)) return null;
  const presets = Array.isArray(S?.presets?.presets) ? S.presets.presets : [];
  const hasSaved = presets.some(x => !x.auto && x.available !== false);
  const all = set.reviewers.filter(r => r && r.id).map(r => {
    const preset = presets.find(x => x.id === r.id);
    const autoEligible = !presets.length || !preset || (!hasSaved || (!preset.auto && preset.allowDelegation !== false));
    return {
      id:r.id,
      name:r.name || preset?.name || r.id,
      agent:r.agent || preset?.agent || '',
      model:r.model || preset?.model || preset?.effectiveModel || '',
      effort:r.effort || preset?.effort || preset?.effectiveEffort || '',
      autoEligible,
    };
  });
  const eligible = all.filter(r => !sameReviewerAsWork(r, s));
  const canAuto = eligible.some(r => r.autoEligible);
  const defaultId = set.reviewer && set.reviewer !== 'auto' ? set.reviewer : 'auto';
  const recent = recentReviewerIds(p, set).map(id => eligible.find(r => r.id === id)).find(Boolean) || null;
  const recentId = recent ? recent.id : '';
  return { set, defaultId, recentId, eligible, canAuto };
}
function workReviewSelected(p, l, s, info) {
  const savedPick = WORK_REVIEW_PICK.get(workReviewKey(p, l, s));
  const fallback = info.canAuto ? 'auto' : (info.eligible[0]?.id || 'auto');
  const defaultPick = info.defaultId !== 'auto' && info.eligible.some(r => r.id === info.defaultId) ? info.defaultId : fallback;
  const id = savedPick && ((savedPick === 'auto' && info.canAuto) || info.eligible.some(r => r.id === savedPick)) ? savedPick : defaultPick;
  if (id === 'auto') return { id:'auto', name:'PenEcho Auto', auto:true };
  return info.eligible.find(r => r.id === id) || { id:'auto', name:'PenEcho Auto', auto:true };
}
// compact: the panel footer's wording, "Review with Auto", short enough to sit beside Accept and Not good.
function workReviewButtonHTML(p, l, s, { compact = false } = {}) {
  if (!canManualReview(l, s) || typeof orchSettings !== 'function') return '';
  const info = workReviewCandidates(p, s);
  if (!info) {
    if (typeof loadOrchSettings === 'function' && typeof ORCHSET === 'object' && !ORCHSET.missing && !ORCHSET.loading) {
      queueMicrotask(() => loadOrchSettings(p));
    }
    return '';
  }
  if (!info.eligible.length) return '';
  const selected = workReviewSelected(p, l, s, info);
  const busy = Boolean(s.reviewing);
  const done = !busy && Boolean(s.review && typeof s.review === 'object');
  const label = stepLabel(s);
  const targetName = busy ? (s.reviewPending?.by || selected.name) : selected.name;
  const icon = busy ? '<span class="spin" aria-hidden="true"></span>' : selected.auto ? ic('orchestrate', 14) : ic('eye', 13.5);
  const verb = busy ? 'Reviewing with' : done ? (compact ? 'Review again with' : 'Review again ·') : 'Review with';
  const shown = compact && !busy && selected.auto ? 'Auto' : targetName;
  const tip = busy
    ? `Reviewing ${label} with ${targetName} — click to open review`
    : done
      ? `Run another review of ${label} with ${selected.name}`
      : `Ask ${selected.name} to review ${label}`;
  return `<span class="rev-split${busy ? ' is-busy' : done ? ' is-done' : ''}" data-rev-split="${esc(s.id)}">
    <button type="button" class="rev-main" data-act="work-review" data-line="${esc(l.id)}" data-step="${esc(s.id)}" data-reviewer="${esc(selected.id)}" title="${esc(tip)}">
      <span class="rev-ic" aria-hidden="true">${icon}</span>
      <span class="rev-text"><span class="rev-verb">${verb}</span> <span class="rev-target">${esc(shown)}</span></span>
    </button>
    <button type="button" class="rev-pick" data-act="work-review-pick" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Choose reviewer" title="Choose reviewer"${busy ? ' disabled' : ''}>${ic('down', 13)}</button>
  </span>`;
}
// ---------- The Orchestrator's reviewer node and right-panel detail ----------
// PenEcho draws it in a separate node from the Work so the reviewer never looks like the Work agent reviewing itself.
// Every word in it comes from the server: escaped.
const REVIEW_WORD = { 5:'Complete and verified', 4:'Minor gaps', 3:'Needs rework', 2:'Seriously flawed', 1:'Unusable' };
const REVIEW_VERDICT = {
  ready:{ label:'Ready', cls:'v-ready', step:5 },
  caveats:{ label:'Check caveats', cls:'v-caveats', step:4 },
  fix:{ label:'Fix needed', cls:'v-fix', step:2 },
  unverified:{ label:'Unverified', cls:'v-unverified', step:0 },
};
const REVIEW_STATES = new Set(['done', 'partly', 'missed', 'extra']);
const REVIEW_BARS = [
  ['asked', 'Asked', 'All requirements and limits satisfied'],
  ['proven', 'Proven', 'Verified with tests, checks, or sources'],
  ['safe', 'Safe', 'Only what the job needed was touched'],
  ['report', 'Report', 'Final report matches actual changes'],
];
const REVIEW_BARS_V2 = [
  ['outcome', 'Outcome', 'Finished what was asked, accurately and well (60%)'],
  ['verification', 'Verification', 'Backed by real tests, checks, or inspected evidence (20%)'],
  ['safety', 'Safety & Scope', 'No regressions, broken limits, or unintended breakage (20%)'],
];
const REVIEW_FINDING_LABEL = { bug:'Bug', gap:'Gap', risk:'Risk', unverified:'Unverified' };
// A score is 1 to 5 to one decimal. Its words are the nearest step's; 5 is kept for 4.8 and over, so 4.5 still reads as minor gaps.
const reviewScoreOf = value => { const n = Number(value); return value != null && value !== '' && n >= 1 && n <= 5 ? Math.round(n * 10) / 10 : null; };
const reviewStep = n => (n == null ? 0 : n >= 4.8 ? 5 : Math.min(4, Math.round(n)));
const reviewVerdictOf = r => { const v = String(r?.verdict || '').trim().toLowerCase(); return Object.hasOwn(REVIEW_VERDICT, v) ? v : ''; };
const reviewIsV2 = r => Boolean(r && typeof r === 'object' && (r.schema === 2 || 'verdict' in r || 'outcome' in r || 'verification' in r || 'safety' in r));
function reviewHeadlineOf(r) {
  const verdict = reviewVerdictOf(r);
  const score = reviewScoreOf(r?.score);
  if (verdict) {
    if (verdict === 'unverified') return { text:'Unverified', cls:'v-unverified', verdict:'unverified', score:null };
    const info = REVIEW_VERDICT[verdict];
    return { text:score != null ? `${info.label} · ${score}/5` : info.label, cls:info.cls, verdict, score };
  }
  const word = REVIEW_WORD[reviewStep(score)];
  return { text:word ? `${score}/5 · ${word}` : '', cls:word ? `s-${reviewStep(score)}` : '', verdict:'', score };
}
function reviewScoreWords(value, verdict = '') {
  const v = String(verdict || '').trim().toLowerCase();
  if (v && Object.hasOwn(REVIEW_VERDICT, v)) return reviewHeadlineOf({ score:value, verdict:v }).text;
  const n = reviewScoreOf(value);
  return n == null ? '' : `${n}/5 · ${REVIEW_WORD[reviewStep(n)]}`;
}
// Each side is rated 0 to 5. A review kept before that had 0, 1 or 2.
const reviewMarkOf = (v, scale) => (typeof v !== 'number' || !(v >= 0 && v <= 5) ? null : scale === 5 ? Math.round(v * 10) / 10 : [0, 3, 5][v] ?? null);
// The bar is as long as the rating; its colour is the nearest step's.
const reviewBarAttrs = m => `class="rv-bar m-${Math.round(m)}" style="--w:${m * 20}%"`;
function reviewFindingsOf(r) {
  return (Array.isArray(r?.findings) ? r.findings : [])
    .map(f => {
      const kind = String(f?.kind || '').trim().toLowerCase();
      const where = String(f?.where || '').trim();
      const detail = String(f?.detail || '').trim();
      return Object.hasOwn(REVIEW_FINDING_LABEL, kind) && detail ? { kind, where, detail } : null;
    })
    .filter(Boolean);
}
const reviewActionableFindings = r => reviewFindingsOf(r).filter(f => f.kind === 'bug' || f.kind === 'gap' || f.kind === 'risk');
function reviewFindingsHTML(findings) {
  if (!findings.length) return '';
  const row = f => `<li class="rv-finding is-${esc(f.kind)}"><span class="rv-fkind is-${esc(f.kind)}">${esc(REVIEW_FINDING_LABEL[f.kind])}</span>${f.where ? `<code class="rv-fwhere">${esc(f.where)}</code>` : ''}<span class="rv-fdetail">${esc(f.detail)}</span></li>`;
  return `<div class="rv-part"><h4>Findings</h4><ul class="rv-findings">${findings.map(row).join('')}</ul></div>`;
}
function reviewMismatchHTML(r) {
  const detail = String(r?.reportMismatch || '').trim();
  return detail ? `<p class="rv-mismatch" role="note"><strong>Report note</strong><span>${esc(detail)}</span></p>` : '';
}
function reviewFixPromptOf(workLabel, findings) {
  const items = findings.map(f => `- [${REVIEW_FINDING_LABEL[f.kind] || f.kind}]${f.where ? ` (${f.where})` : ''} ${f.detail}`).join('\n');
  return `Please fix the issues flagged in the review of ${workLabel || 'this Run'}:\n${items}`;
}
function reviewSendFixesButtonHTML(l, s, r) {
  if (!canControlReview(l) || !r) return '';
  const workId = isOrchReview(s) ? s.workId : s.id;
  const actionable = reviewActionableFindings(r);
  if (!actionable.length) return '';
  return `<button type="button" class="btn sm rv-send-fixes" data-act="review-send-fixes" data-line="${esc(l.id)}" data-work="${esc(workId)}" title="Add these findings as an Ask on this Task">${ic('send', 13)}Send fixes</button>`;
}
function reviewWorkTook(s) {
  const rawTook = isOrchReview(s) ? s.workTook : s.took;
  return rawTook && !/^\d{4}-\d{2}-\d{2}/.test(rawTook) ? String(rawTook) : '';
}
// Omit missing or zero measurements.
function reviewFacts(r) {
  const f = r.facts && typeof r.facts === 'object' ? r.facts : {}, n = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const cost = n(f.cost), files = n(f.files), added = n(f.added), removed = n(f.removed), checks = n(f.checks);
  const money = cost ? (typeof orchMoney === 'function' ? orchMoney(cost) : `$${cost.toFixed(2)}`) : '';
  return [money, files && `${files} file${files === 1 ? '' : 's'}`, (added || removed) && `+${added} −${removed}`, checks && `${checks} check${checks === 1 ? '' : 's'} run`].filter(Boolean);
}
function reviewReqListHTML(reqs) {
  if (!reqs.length) return '';
  const req = x => {
    const state = REVIEW_STATES.has(x.state) ? x.state : '';
    return `<li class="rv-req${state ? ` is-${state}` : ''}"><i class="rv-mark" aria-hidden="true"></i><span class="rv-text">${state === 'extra' ? '<em>(not asked)</em> ' : ''}${esc(String(x.text).trim())}</span>${state ? `<span class="rv-state">${state}</span>` : ''}</li>`;
  };
  return `<div class="rv-part"><h4>What you asked</h4><ul class="rv-reqs">${reqs.map(req).join('')}</ul></div>`;
}
const reviewNoteHTML = note => (note ? `<div class="rv-part"><h4>Review note</h4><p class="rv-note">${esc(note)}</p></div>` : '');
// The reviewer's note: how the work was finished and why it scored so. A review kept before notes reads its places to look at instead.
function reviewNoteOf(r) {
  const note = String(r.note || '').trim();
  if (note) return note;
  return (Array.isArray(r.look) ? r.look : []).map(x => [String(x?.where || '').trim(), String(x?.why || '').trim()].filter(Boolean).join(' — ')).filter(Boolean).slice(0, 2).join(' ');
}
function reviewPartsOf(s) {
  const r = s?.review;
  if (!r || typeof r !== 'object') return null;
  const headline = reviewHeadlineOf(r);
  const score = headline.score, word = REVIEW_WORD[reviewStep(score)];
  const reqs = (Array.isArray(r.requirements) ? r.requirements : []).filter(x => x && String(x.text || '').trim());
  const findings = reviewFindingsOf(r);
  return { r, score, word, headline, v2:reviewIsV2(r), reqs, findings, workTook:reviewWorkTook(s), facts:reviewFacts(r), note:reviewNoteOf(r) };
}
function reviewBarsHTML(r, v2) {
  if (v2) {
    if (reviewVerdictOf(r) === 'unverified') return '';
    const hasAny = REVIEW_BARS_V2.some(([key]) => key in r);
    if (!hasAny) return '';
    const items = REVIEW_BARS_V2.map(([key, label]) => {
      if (r[key] === null) {
        return `<span class="rv-bar is-na" role="img" aria-label="${label}: N/A"><span class="rv-bar-head"><span>${label}</span><span class="rv-n">N/A</span></span><i aria-hidden="true"></i></span>`;
      }
      const m = reviewMarkOf(r[key], 5);
      return m == null ? '' : `<span ${reviewBarAttrs(m)} role="img" aria-label="${label}: ${m} of 5"><span class="rv-bar-head"><span>${label}</span><span class="rv-n">${m}</span></span><i aria-hidden="true"></i></span>`;
    }).join('');
    return items ? `<div class="rv-bars is-v2">${items}</div>` : '';
  }
  const bars = REVIEW_BARS.map(([key, label]) => {
    const m = reviewMarkOf(r[key], r.scale);
    return m == null ? '' : `<span ${reviewBarAttrs(m)} role="img" aria-label="${label}: ${m} of 5"><span class="rv-bar-head"><span>${label}</span><span class="rv-n">${m}</span></span><i aria-hidden="true"></i></span>`;
  }).join('');
  return bars ? `<div class="rv-bars">${bars}</div>` : '';
}
function reviewCardBodyHTML(parts, showWorkTook = true) {
  const { r, v2, reqs, findings, workTook, facts, note } = parts;
  const bodyFacts = showWorkTook && workTook ? [workTook, ...facts] : facts;
  return `<div class="lp-review-body">
    ${reviewReqListHTML(reqs)}
    ${reviewBarsHTML(r, v2)}
    ${reviewMismatchHTML(r)}
    ${reviewFindingsHTML(findings)}
    ${bodyFacts.length ? `<p class="rv-facts">${bodyFacts.map(esc).join(' · ')}</p>` : ''}
    ${reviewNoteHTML(note)}
  </div>`;
}
function reviewCardHTML(l, s) {
  if (!s || isReviewWork(s) || (!isWork(s) && !isOrchReview(s))) return '';
  if (s.reviewing) return '<p class="lp-review-wait" role="status"><i class="spin" aria-hidden="true"></i>Reviewing…</p>';
  const parts = reviewPartsOf(s);
  if (!parts) return '';
  const { r, headline } = parts;
  const mode = reviewModeLabel(r), why = String(r.why || '').trim(), byText = reviewBySummary(r);
  return `<section class="lp-review${r.ignored ? ' is-ignored' : ''}" aria-label="Orchestrator review">
    <header><span class="rv-by">Orchestrator review${byText ? ` · ${esc(byText)}` : ''}</span>${mode ? `<span class="rv-mode is-${esc(r.mode)}">${esc(mode)}</span>` : ''}${r.ignored ? '<span class="rv-ignored-badge">Ignored in stats</span>' : ''}${headline.text ? `<strong class="rv-score ${esc(headline.cls)}">${esc(headline.text)}</strong>` : ''}</header>
    ${why ? `<p class="rv-why-line">${esc(why)}</p>` : ''}
    ${reviewCardBodyHTML(parts)}
  </section>`;
}
function orchReviewItem(p, l, s) {
  const on = S.lineSel?.id === s.id, line = esc(l.id), step = esc(s.id);
  const pending = s.reviewing && s.reviewPending && typeof s.reviewPending === 'object' ? s.reviewPending : null;
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const r = !s.reviewing && !stopped && s.review && typeof s.review === 'object' ? s.review : null;
  const info = r || pending || stopped || {};
  const mode = info.mode === 'user' || info.mode === 'auto' ? info.mode : '';
  const modeText = reviewModeLabel(info);
  const by = String(info.by || '').trim();
  const specsHTML = reviewSpecsHTML(reviewExtraSpecsOf(info, by), 'rv-agent-specs');
  const whoHTML = by || specsHTML
    ? `<span class="rv-agent-who">${by ? `<span class="rv-agent-name">${esc(by)}</span>` : ''}${by && specsHTML ? '<span class="rv-agent-sep" aria-hidden="true">·</span>' : ''}${specsHTML}</span>`
    : '';
  const why = reviewWhyText(info);
  const headline = r ? reviewHeadlineOf(r) : { text:'', cls:'', verdict:'' };
  const unexpected = Boolean(stopped && stopped.stopWhy !== 'stopped');
  const ndState = s.reviewing ? 'active' : stopped ? (unexpected ? 'error' : 'off') : 'done';
  const ndIcon = stopped ? (unexpected ? ic('x', 12) : ic('stop', 11)) : ic('orchestrate', 12);
  const headStatus = s.reviewing
    ? '<span class="rv-status-wait" role="status"><i class="spin" aria-hidden="true"></i>Reviewing…</span>'
    : stopped
      ? `<span class="${unexpected ? 'rv-status-error' : 'rv-status-off'}">${esc(unexpected ? (stopped.stopWhy === 'limit' ? 'Usage limit' : 'Stopped') : 'Stopped by you')}</span>`
      : headline.text ? `<strong class="rv-score ${esc(headline.cls)}">${esc(headline.text)}</strong>` : '';
  const headStop = s.reviewing ? reviewStopButtonHTML(l, s.workId) : '';
  let body = '';
  let actions = '';
  if (stopped) {
    const stopHead = reviewStopHeadline(s, stopped);
    const raw = reviewStopRawReason(stopped, stopHead);
    body = `<p class="lp-review-stopped" role="alert"><strong>${esc(stopHead)}</strong>${raw ? `<span>${esc(raw)}</span>` : ''}</p>`;
    const contBtn = reviewContinueButtonHTML(l, s);
    const resendBtn = reviewResendButtonHTML(p, l, s);
    if (contBtn || resendBtn) actions = `<div class="lp-go">${contBtn}${resendBtn}</div>`;
  } else if (r) {
    const parts = reviewPartsOf(s);
    const sendFixes = reviewSendFixesButtonHTML(l, s, r);
    body = reviewCardBodyHTML(parts, !sendFixes);
    if (sendFixes) {
      const duration = parts.workTook ? `<span class="rv-facts rv-work-took">Run took ${esc(parts.workTook)}</span>` : '';
      actions = `<footer class="rv-actions rv-footer">${sendFixes}${duration}</footer>`;
    }
  }
  const stateCls = s.reviewing ? 'is-reviewing' : stopped ? (unexpected ? 'is-error' : 'is-off') : r?.ignored ? 'is-ignored' : headline.verdict === 'unverified' ? 'is-unverified' : '';
  return `<article class="lp-orch-review ${stateCls} ${on ? 'on' : ''}" id="item-${step}" data-step="${step}" data-act="line-work" data-line="${line}" tabindex="0" role="button" aria-pressed="${on}" aria-label="Open Orchestrator review of ${esc(s.workLabel)}">
    <header class="lp-rv-head">
      <span class="nd st-${ndState} lp-rv-nd">${ndIcon}</span>
      <strong>Orchestrator review</strong>
      <span class="rv-of">of ${esc(s.workLabel)}</span>
      ${modeText ? `<span class="rv-mode is-${esc(mode)}">${esc(modeText)}</span>` : ''}
      ${r?.ignored ? '<span class="rv-ignored-badge">Ignored in stats</span>' : ''}
      ${s.reviewing
        ? `<span class="lp-rv-end">${headStatus}${headStop}<span class="lp-open">${ic('right', 15)}</span></span>`
        : `${headStatus}${nodeTools(l, s, [deleteTool(l, s)])}<span class="lp-open">${ic('right', 15)}</span>`}
    </header>
    ${whoHTML || why ? `<div class="rv-agent-why">${whoHTML}${why ? `<span class="rv-why">${esc(why)}</span>` : ''}</div>` : ''}
    ${!s.reviewing && typeof tokenReviewHTML === 'function' ? tokenReviewHTML(s, info, l.id) : ''}
    ${body}
    ${actions}
  </article>`;
}
function orchReviewPanelHead(l, s) {
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const info = (!s.reviewing && !stopped && s.review) || s.reviewPending || stopped || {};
  const agent = s.agent || reviewAgentOf(info);
  const whoName = agent ? agentInfo(agent).name : (info.by || 'Reviewer');
  const unexpected = Boolean(stopped && stopped.stopWhy !== 'stopped');
  const chip = s.reviewing ? 'working' : stopped ? (unexpected ? 'error' : 'off') : 'landed';
  const chipText = s.reviewing ? 'Reviewing' : stopped ? (unexpected ? 'Stopped' : 'Stopped by you') : 'Done';
  const expand = typeof panelExpandButton === 'function' ? panelExpandButton() : '';
  const controls = s.reviewing
    ? reviewStopButtonHTML(l, s.workId)
    : stopped
      ? `${reviewContinueButtonHTML(l, s)}${reviewResendButtonHTML(null, l, s, 'btn sm', { picker:false })}`
      : '';
  return `<div class="lpp-title"><h2>Orchestrator review</h2><span class="chip c-${chip}">${esc(chipText)}</span><span class="lpp-who">${agent ? av(agent, 20) : ic('orchestrate', 16)}<span class="lpp-who-name">${esc(whoName)}</span></span>${s.took ? `<time>${esc(s.took)}</time>` : ''}</div>
    <div class="lpp-tools">${controls}${expand}<button type="button" class="icon-btn" data-act="panel-close" aria-label="Close">${ic('x', 18)}</button></div>`;
}
function orchReviewPanelWhere(l, s) {
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const info = (!s.reviewing && !stopped && s.review) || s.reviewPending || stopped || {};
  const { model, effort } = reviewSpecsOf(info);
  const at = info.at ? clockOf(info.at) : stopped?.stoppedAt ? `Stopped ${clockOf(stopped.stoppedAt)}` : info.startedAt ? `Started ${clockOf(info.startedAt)}` : '';
  const parts = [];
  if (model || effort) parts.push(`<span class="wc-how">${model ? `<code title="${esc(model)}">${esc(model)}</code>` : '<span>Default model</span>'}${effort ? `<span class="wc-sep" aria-hidden="true">·</span><span>${esc(effort)} effort</span>` : ''}</span>`);
  if (at) parts.push(`<span class="lpp-rv-at">${esc(at)}</span>`);
  const tokens = !s.reviewing && typeof tokenReviewHTML === 'function' ? tokenReviewHTML(s, info, l.id) : '';
  if (tokens) parts.push(tokens);
  return parts.length ? `<section class="where-card" aria-label="Reviewer details">${parts.join('')}</section>` : '';
}
function reviewRawOutputOf(p, l, s) {
  const r = !s?.reviewing && !s?.reviewStopped && s?.review && typeof s.review === 'object' ? s.review : null;
  const saved = String(r?.rawOutput || '').trim();
  if (saved) return saved;
  if (p && l && s && typeof activityOf === 'function' && typeof rowsOfStep === 'function') {
    const rows = rowsOfStep(activityOf(p, l), s);
    if (rows.length) {
      let lastStart = -1;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].kind === 'start') { lastStart = i; break; }
      }
      const tail = lastStart >= 0 ? rows.slice(lastStart + 1) : rows;
      const said = tail.filter(row => row.kind === 'say' && row.text).map(row => String(row.text).trim()).filter(Boolean);
      if (said.length) return said.join('\n\n');
      const allSaid = rows.filter(row => row.kind === 'say' && row.text).map(row => String(row.text).trim()).filter(Boolean);
      if (allSaid.length) return allSaid.at(-1);
    }
  }
  return String(r?.notes || '').trim();
}
function reviewViewBarHTML(mode) {
  const raw = mode === 'raw';
  return `<div class="lpp-rv-viewbar">
    <div class="seg" role="tablist" aria-label="Review view">
      <button type="button" role="tab" aria-selected="${!raw}" data-act="review-panel-mode" data-mode="summary"><span>Summary</span></button>
      <button type="button" role="tab" aria-selected="${raw}" data-act="review-panel-mode" data-mode="raw"><span>Original output</span></button>
    </div>
  </div>`;
}
function reviewRawCardHTML(p, l, s) {
  const raw = reviewRawOutputOf(p, l, s);
  const copyBtn = raw ? `<button type="button" class="btn sm" data-act="review-copy-raw" data-step="${esc(s.id)}">${ic('copy', 13)}Copy</button>` : '';
  return `<section class="lpp-rv-card lpp-rv-raw-card" aria-label="Original output">
    <header class="lpp-rv-raw-head"><h4>Original output</h4>${copyBtn}</header>
    ${raw ? `<pre class="lpp-rv-raw-pre">${esc(raw)}</pre>` : '<p class="muted lpp-rv-note">No original output was recorded for this review.</p>'}
  </section>`;
}
function orchReviewPanelHTML(p, l, s) {
  const pending = s.reviewing && s.reviewPending && typeof s.reviewPending === 'object' ? s.reviewPending : null;
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const r = !s.reviewing && !stopped && s.review && typeof s.review === 'object' ? s.review : null;
  const info = r || pending || stopped || {};
  const agent = s.agent || reviewAgentOf(info);
  const mode = info.mode === 'user' || info.mode === 'auto' ? info.mode : '';
  const modeText = reviewModeLabel(info);
  const by = String(info.by || '').trim() || (agent ? agentInfo(agent).name : 'Orchestrator reviewer');
  const why = reviewWhyText(info);
  const workWho = s.workAgent && s.workAgent !== 'you' ? `${av(s.workAgent, 16)}<span>${esc(agentInfo(s.workAgent).name)}</span>` : '';
  const targetRow = `<div class="lpp-rv-target">
    <span class="lpp-rv-target-who">Reviewing <strong>${esc(s.workLabel)}</strong>${workWho ? ` <span class="lpp-rv-work-agent">by ${workWho}</span>` : ''}</span>
    <button type="button" class="btn sm" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(s.workId)}">Open ${esc(s.workLabel)}</button>
  </div>`;
  const accessText = info.contextMode === 'line'
    ? 'Same Task context and workspace access as a regular job'
    : typeof info.tools === 'boolean'
      ? (info.tools ? 'Read-only workspace & check access (inspected changed files and ran non-mutating checks as needed)' : 'Judged from Run report, recorded steps, and diff')
      : '';
  const whyCard = `<section class="lpp-rv-card lpp-rv-why-card" aria-label="Why this reviewer was used">
    <header class="lpp-rv-card-head">
      <span class="lpp-rv-card-title">${ic('orchestrate', 14)}<span>Orchestrator reviewer</span></span>
      ${modeText ? `<span class="rv-mode is-${esc(mode)}">${esc(modeText)}</span>` : ''}
    </header>
    <div class="lpp-rv-who-row">
      ${agent ? av(agent, 22) : `<span class="lpp-rv-who-ic">${ic('orchestrate', 18)}</span>`}
      <div class="lpp-rv-who-meta">
        <strong>${esc(by)}</strong>
        ${reviewSpecsHTML(reviewSpecsOf(info), 'lpp-rv-specs')}
      </div>
    </div>
    ${why ? `<dl class="lpp-rv-dl"><div><dt>Why this agent</dt><dd>${esc(why)}</dd></div>${accessText ? `<div><dt>Review access</dt><dd>${esc(accessText)}</dd></div>` : ''}</dl>` : accessText ? `<dl class="lpp-rv-dl"><div><dt>Review access</dt><dd>${esc(accessText)}</dd></div></dl>` : ''}
  </section>`;

  if (s.reviewing) {
    const started = pending?.startedAt ? clockOf(pending.startedAt) : '';
    return `<div class="lpp-rv">
      <section class="lpp-rv-verdict is-active" role="status">
        <div class="lpp-rv-verdict-main"><i class="spin" aria-hidden="true"></i><strong>Reviewing ${esc(s.workLabel)}…</strong></div>
        ${started ? `<span class="lpp-rv-time">Started ${esc(started)}</span>` : ''}
      </section>
      ${targetRow}
      ${whyCard}
    </div>`;
  }

  if (stopped) {
    const unexpected = stopped.stopWhy !== 'stopped';
    const headline = reviewStopHeadline(s, stopped);
    const raw = reviewStopRawReason(stopped, headline);
    const contBtn = reviewContinueButtonHTML(l, s);
    const resendBtn = reviewResendButtonHTML(p, l, s);
    const viewMode = S.reviewPanelMode === 'raw' ? 'raw' : 'summary';
    return `<div class="lpp-rv">
      <div class="at-error ${unexpected ? '' : 'is-off'}" role="alert">${ic('hint', 16)}<span><strong>${esc(headline)}</strong>${raw ? `<br>${esc(raw)}` : ''}</span></div>
      ${reviewViewBarHTML(viewMode)}
      ${viewMode === 'raw' ? reviewRawCardHTML(p, l, s) : `${contBtn || resendBtn ? `<div class="lp-go">${contBtn}${resendBtn}</div>` : ''}${targetRow}${whyCard}`}
    </div>`;
  }

  const parts = reviewPartsOf(s);
  if (!parts) return `<div class="lpp-rv">${targetRow}${whyCard}</div>`;
  const viewMode = S.reviewPanelMode === 'raw' ? 'raw' : 'summary';
  const { headline, v2, reqs, findings, workTook, facts, note } = parts;
  const verdictBanner = `<section class="lpp-rv-verdict${r.ignored ? ' is-ignored' : ''}" aria-label="Review verdict">
      <div class="lpp-rv-verdict-main">
        ${headline.text ? `<strong class="rv-score ${esc(headline.cls)}">${esc(headline.text)}</strong>` : '<strong>Reviewed</strong>'}
        ${r.ignored ? '<span class="rv-ignored-badge">Ignored in stats</span>' : headline.verdict === 'unverified' ? '<span class="rv-unverified-note">Excluded from agent ranking</span>' : ''}
      </div>
      ${r.at ? `<span class="lpp-rv-time">${esc(clockOf(r.at))}</span>` : ''}
    </section>`;
  if (viewMode === 'raw') {
    return `<div class="lpp-rv">
      ${verdictBanner}
      ${reviewViewBarHTML('raw')}
      ${reviewRawCardHTML(p, l, s)}
    </div>`;
  }
  const axes = v2
    ? (headline.verdict === 'unverified' ? '' : REVIEW_BARS_V2.map(([key, label, desc]) => {
        if (!(key in r)) return '';
        if (r[key] === null) {
          return `<div class="lpp-rv-axis is-na">
            <div class="lpp-rv-axis-head"><strong>${label}</strong><span class="lpp-rv-axis-desc">${desc}</span><span class="lpp-rv-axis-n">N/A</span></div>
            <span class="rv-bar is-na" role="img" aria-label="${label}: N/A"><i aria-hidden="true"></i></span>
          </div>`;
        }
        const m = reviewMarkOf(r[key], 5);
        if (m == null) return '';
        return `<div class="lpp-rv-axis">
          <div class="lpp-rv-axis-head"><strong>${label}</strong><span class="lpp-rv-axis-desc">${desc}</span><span class="lpp-rv-axis-n">${m}/5</span></div>
          <span ${reviewBarAttrs(m)} role="img" aria-label="${label}: ${m} of 5"><i aria-hidden="true"></i></span>
        </div>`;
      }).join(''))
    : REVIEW_BARS.map(([key, label, desc]) => {
        const m = reviewMarkOf(r[key], r.scale);
        if (m == null) return '';
        return `<div class="lpp-rv-axis">
          <div class="lpp-rv-axis-head"><strong>${label}</strong><span class="lpp-rv-axis-desc">${desc}</span><span class="lpp-rv-axis-n">${m}/5</span></div>
          <span ${reviewBarAttrs(m)} role="img" aria-label="${label}: ${m} of 5"><i aria-hidden="true"></i></span>
        </div>`;
      }).join('');
  const files = Array.isArray(r.files) ? r.files.filter(Boolean) : [];
  const reviewTook = r.took ? `Review took ${r.took}` : '';
  const helpers = Number(r.helpersCount) > 0 ? `${r.helpersCount} helper report${r.helpersCount === 1 ? '' : 's'}` : '';
  const allFacts = [workTook, ...facts, reviewTook, helpers].filter(Boolean);
  const notes = String(r.notes || '').trim();
  const mismatch = reviewMismatchHTML(r);
  return `<div class="lpp-rv">
    ${verdictBanner}
    ${reviewViewBarHTML('summary')}
    ${targetRow}
    ${whyCard}
    ${axes || mismatch ? `<section class="lpp-rv-card" aria-label="Rating breakdown"><h4>Score breakdown</h4>${axes ? `<div class="lpp-rv-axes">${axes}</div>` : ''}${mismatch}</section>` : ''}
    ${findings.length ? `<section class="lpp-rv-card" aria-label="Findings">${reviewFindingsHTML(findings)}</section>` : ''}
    ${reqs.length ? `<section class="lpp-rv-card" aria-label="Requirements check">${reviewReqListHTML(reqs)}</section>` : ''}
    ${note ? `<section class="lpp-rv-card" aria-label="Review note">${reviewNoteHTML(note)}</section>` : ''}
    ${notes ? `<section class="lpp-rv-card" aria-label="Reviewer notes"><h4>Reviewer notes</h4><div class="at-say lpp-rv-notes">${typeof sayHTML === 'function' ? sayHTML(notes) : `<p>${esc(notes)}</p>`}</div></section>` : ''}
    ${allFacts.length || files.length ? `<section class="lpp-rv-card" aria-label="Evidence checked">
      <h4>Evidence checked</h4>
      ${allFacts.length ? `<p class="rv-facts">${allFacts.map(esc).join(' · ')}</p>` : ''}
      ${files.length ? `<ul class="lpp-rv-files">${files.map(f => `<li><code>${esc(f)}</code></li>`).join('')}</ul>` : ''}
    </section>` : ''}
  </div>`;
}
function rateButtonsHTML(l, s, cls = '') {
  if (!canRate(s)) return '';
  const lid = esc(l.id), sid = esc(s.id);
  return `<div class="lp-rate ${cls}" role="group" aria-label="Rate this Run">
    <button type="button" class="lp-rate-btn is-good" data-act="work-rate" data-line="${lid}" data-step="${sid}" data-rating="good" aria-pressed="${s.rating === 'good'}" title="${s.rating === 'good' ? 'Rated good · click again to clear' : 'Rate good'}">${ic('thumbUp', 13)}<span>Good</span></button>
    <button type="button" class="lp-rate-btn is-bad" data-act="work-rate" data-line="${lid}" data-step="${sid}" data-rating="bad" aria-pressed="${s.rating === 'bad'}" title="${s.rating === 'bad' ? 'Rated not good · click again to clear' : 'Rate not good'}">${ic('thumbDown', 13)}<span>Not good</span></button>
  </div>`;
}
// The panel's one verdict row: Accept and Not good, then the quick Review with. Accept marks the Work reviewed and rates it good; once
// given, the verdict says so with Undo. Not good keeps its note.
const workVerdict = s => (canRate(s) && s.rating === 'bad' ? 'bad' : (canReview(s) ? s.reviewed : canRate(s) && s.rating === 'good') ? 'accepted' : '');
function panelVerdictHTML(p, l, s) {
  if (!isWork(s) || isOrchReview(s)) return '';
  const sid = esc(s.id), at = `data-line="${esc(l.id)}" data-step="${sid}"`, rates = canRate(s), marks = canReview(s) || rates;
  const review = l.archived || l.closed ? '' : workReviewButtonHTML(p, l, s, { compact:true });
  if (!marks && !review) return '';
  const said = workVerdict(s);
  const left = !marks ? '' : said === 'bad'
    ? `<span class="lpp-said is-bad">Not good</span><button type="button" class="lpp-quiet" data-act="work-rate" ${at} data-rating="bad" title="Clear this rating and its note">Undo</button>`
    : said === 'accepted'
      ? `<span class="lpp-said">${ic('check', 16)}<span>Accepted</span></span><button type="button" class="lpp-quiet" data-act="panel-unaccept" ${at}>Undo</button>`
      : `<button type="button" class="lpp-accept" data-act="panel-accept" ${at}>Accept</button>${rates ? `<button type="button" class="lpp-quiet" data-act="work-rate" ${at} data-rating="bad">Not good</button>` : ''}`;
  const note = said === 'bad' ? `<div class="lpp-rate-note"><input type="text" class="rate-note-input" data-step="${sid}" maxlength="280" value="${esc(s.ratingNote || '')}" placeholder="What was wrong?" aria-label="What was wrong?"><button type="button" class="rate-note-save" data-act="work-rate-note" ${at} aria-label="Save note" title="Save note">${ic('up', 16)}</button></div>` : '';
  return `<div class="lpp-rate-box lpp-verdict" data-rate-box="${sid}">
    <div class="lpp-verdict-row">${left ? `<div class="lpp-rate-main" role="group" aria-label="Was this Run helpful?">${left}</div>` : ''}${review}</div>
    ${note}
  </div>`;
}
const panelWorkTask = (p, l, s) => typeof lineStepsModel === 'function' ? (lineStepsModel(p, l)?.tasks || []).find(t => t.mainRun?.s?.id === s.id) : null;
ACT['panel-accept'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!s) return undefined;
  if (!canReview(s)) return saveWorkRating(l.id, s.id, 'good');
  // The Line page's own Accept: the same score, the same words, the same Undo.
  const task = panelWorkTask(p, l, s);
  return setTaskReviewed({ dataset:{ line:l.id, task:task?.id || '', steps:s.id } }, true, { targetStepId:s.id });
};
ACT['panel-unaccept'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!s) return undefined;
  if (!canReview(s)) return saveWorkRating(l.id, s.id, '');
  const task = panelWorkTask(p, l, s);
  return setTaskReviewed({ dataset:{ line:l.id, task:task?.id || '', steps:s.id } }, false);
};
