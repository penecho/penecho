// The Orchestrator's settings, and keeping the page current.
function orchPaintSettings() {
  if (typeof settingsUp === 'function' && settingsUp() && typeof sysTabNow === 'function' && sysTabNow() === 'autopilot' && typeof settingsRender === 'function') settingsRender();
  if (S.quickStart) {
    orchPaint('orchSetSync', orchSyncStateHTML);
    if (typeof refreshQuickStart === 'function') refreshQuickStart();
    const gear = $('#orchGearSlot [data-act="orch-settings"]');
    if (gear) gear.setAttribute('aria-expanded', String(ORCHSET.open));
    return;
  }
  orchPaint('orchGearSlot', orchGearHTML);
  orchPaint('orchHint', orchHintHTML);
  orchPaint('orchSetSync', orchSyncStateHTML);
  const gear = $('#orchGearSlot [data-act="orch-settings"]'); if (gear) gear.setAttribute('aria-expanded', String(ORCHSET.open));
  const hasPicker = Boolean($('#orchAgent'));
  const wantAuto = orchChosen()?.id === ORCH_AUTO.id;
  if ((hasPicker && wantAuto) || (!hasPicker && !wantAuto && orchPresets().length)) {
    if (!(typeof orchPaintAgent === 'function' && orchPaintAgent())) {
      if (typeof orchRefreshBox === 'function') orchRefreshBox();
      else orchPaint('orchBox', orchBoxHTML(), true);
    }
  }
  // Opened from a Work panel's "Orchestrator settings…" menu item: pop the settings panel once the Orchestrator view is ready.
  if (ORCHSET.openAfterLoad && orchSettings() && $('#orchSetPanel') && !ORCHSET.open) {
    ORCHSET.openAfterLoad = false;
    ACT['orch-settings']();
  }
  if (S.route.view === 'line' && typeof refreshLine === 'function') refreshLine();
}
async function orchSaveSettings(body) {
  const set = orchSettings();
  if (!set) return;
  Object.assign(set, body);
  try {
    const r = await api('/orchestrator/settings', { method:'POST', body });
    if (r && typeof r === 'object') ORCHSET.data = r;
  } catch (error) {
    toast(error.message);
    await loadOrchSettings(true);
    return;
  }
  orchPaintSettings();
}
async function orchSync(from) {
  if (HOSTED || ORCHSET.syncing || !orchSettings()) return;
  Object.assign(ORCHSET, { syncing:from, from, said:'', error:'' });
  orchPaintSettings();
  try {
    const r = await api('/orchestrator/sync', { method:'POST', body:{} });
    ORCHSET.data = r?.settings && typeof r.settings === 'object' ? r.settings : { ...ORCHSET.data, sync:r?.sync || ORCHSET.data.sync };
    ORCHSET.said = orchSyncSaid(r);
    // The new prices show at once where they are listed.
    if (typeof loadPrices === 'function') loadPrices(true);
  } catch (error) {
    ORCHSET.error = error.message || 'Could not sync.';
  } finally {
    ORCHSET.syncing = '';
    orchPaintSettings();
  }
}
function orchCloseSettings(focusGear = false) {
  const panel = $('#orchSetPanel');
  ORCHSET.open = false;
  if (panel) panel.hidden = true;
  const gear = $('#orchGearSlot [data-act="orch-settings"]');
  if (gear) { gear.setAttribute('aria-expanded', 'false'); if (focusGear) gear.focus(); }
}
ACT['orch-settings'] = () => {
  const panel = $('#orchSetPanel');
  if (!panel || !orchSettings()) return;
  if (ORCHSET.open) { orchCloseSettings(true); return; }
  ORCHSET.open = true;
  if (ORCHSET.from === 'panel') Object.assign(ORCHSET, { from:'', said:'', error:'' });
  panel.innerHTML = panel.dataset.h = orchSetPanelHTML();
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(panel);
  panel.hidden = false;
  orchPaintSettings();
  $('#orchSetSync button', panel)?.focus();
};
ACT['orch-sync'] = el => orchSync(el.closest('#orchSetPanel, #sysPanel') ? 'panel' : 'hint');
document.addEventListener('pointerdown', e => {
  if (ORCHSET.open && !e.target.closest?.('#orchSetPanel, [data-act="orch-settings"]')) orchCloseSettings();
});
document.addEventListener('keydown', e => {
  if (ORCHSET.open && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); orchCloseSettings(true); }
});
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('resize', () => orchFitAgent(document));
}
// The Sessions list shows the reviewer's verdict/score quietly beside the state.
function orchReviewScoreHTML(x) {
  const words = typeof reviewScoreWords === 'function' ? reviewScoreWords(x.reviewScore, x.reviewVerdict) : '';
  return words ? `<span class="orch-review-score" title="Review">${esc(words)}</span>` : '';
}

// ---------- What each orchestrator started ----------
function orchIsUnsent(x, l) {
  if (!x || x.running || x.archived || x.status === 'closed' || l?.archived || l?.closed) return false;
  if (x.unsent || x.unsentStep) return true;
  return Boolean(l && !l.stations?.some(s => LINE_STATUS.isWork(s)) && l.stations?.some(s => s.kind === 'ask' && s.unsent));
}
function orchStateKey(x, l) {
  if (x.archived || x.status === 'closed' || l?.archived || l?.closed) return 'archived';
  if (orchIsUnsent(x, l)) return 'backlog';
  // A subtask with one Run waiting on you while another runs shows working (shownState); a run held on its only question still waits.
  if (l && LINE_STATUS.workRunning(l)) return 'working';
  // A routine question on a subtask it runs is the Orchestrator's to answer (PE-1779).
  if (l && LINE_STATUS.orchAnswers(l)) return 'working';
  if (x.questions?.length || x.status === 'waiting') return 'wait';
  if (x.running) return 'working';
  if (l) return shownState(l);
  if (x.status === 'done') return 'ready';
  if (typeof LINE_STATUS !== 'undefined') return LINE_STATUS.lineState(x);
  const fallback = { stopped:'error', paused:'error', 'not-started':'backlog' };
  return fallback[x.status] || x.status || '';
}
function orchLineState(p, x, key = orchStateKey(x, lineById(p, x.line))) {
  if (x.running && key !== 'archived') {
    const saved = { stopped:'Stopped', done:'Finished', ready:'Finished', landed:'Finished' }[x.status];
    if (saved) return `<span class="fl-state s-error">${saved} · Run still running</span>`;
  }
  const l = lineById(p, x.line);
  const word = key === 'archived' ? 'Archived' : orchIsUnsent(x, l) ? 'Not sent' : key === 'reviewed' || (['ready', 'landed'].includes(key) && l && LINE_STATUS.lineReviewed(l)) ? 'Reviewed'
    : key === 'landed' ? 'Finished' : STATE_TEXT[key];
  return word ? `<span class="fl-state s-${esc(key)}">${esc(word)}</span>` : '';
}
function orchScore(value) {
  const n = Number(value);
  return value != null && value !== '' && n >= 1 && n <= 5 ? Math.round(n * 10) / 10 : null;
}

function orchRatingHTML(r, line, context) {
  const runner = r.runner || r.agent || 'agent', name = r.savedAgent || (r.runner ? r.agent : agentInfo(runner).name);
  return `<button type="button" class="orch-rating" data-act="open-step" data-line="${esc(line)}" data-step="${esc(r.work)}">
    ${av(runner, 18)}<span class="orch-rating-who">${esc(name)}</span><span class="orch-score" aria-label="Orchestrator score ${orchScore(r.score)} out of 5">${orchScore(r.score)}/5</span>
    ${context ? `<span class="orch-rating-context">${esc(context)}</span>` : ''}${r.note ? `<span class="orch-rating-note">${esc(r.note)}</span>` : ''}</button>`;
}
function orchWorkUnrecoveredError(w) {
  return w.reviewed !== true && w.off !== 'discarded' && w.off !== 'ended' && (w.state === 'error' || (w.state === 'off' && (w.stopWhy === 'error' || w.stopWhy === 'limit')));
}
function orchLineSettled(x, l, state) {
  return Boolean(state === 'reviewed' || state === 'archived' || x.archived || x.status === 'closed' || (l && (l.archived || l.closed || LINE_STATUS.lineReviewed(l))));
}
function orchChildError(x, l) {
  if (x.running || orchLineSettled(x, l)) return '';
  if (x.status === 'stopped') return 'stopped';
  return (x.works || []).some(orchWorkUnrecoveredError) ? 'error' : '';
}
function orchWorkLabel(raw, id = '') {
  const shown = typeof displayStepLabel === 'function' ? displayStepLabel(raw || '') : String(raw || '').replace(/^Work(?=$|\s+\d+$)/, 'Run');
  return shown || String(id || '').replace(/^work-(\d+)$/, 'Run $1');
}
function orchWorkHTML(line, w) {
  const agent = agentInfo(w.agent), score = orchKindKey(w.kind) === 'review' ? null : orchScore(w.score);
  const discarded = w.off === 'discarded';
  const errored = !discarded && (w.state === 'error' || (w.state === 'off' && (w.stopWhy === 'error' || w.stopWhy === 'limit')));
  const cls = errored ? 'error' : w.state;
  const state = discarded ? 'Discarded' : errored ? (w.stopWhy === 'limit' ? 'Limit' : 'Error') : (ORCH_WORK[w.state] || w.state);
  const kind = orchWorkKindLabel(w.kind);
  const title = [orchWorkLabel(w.label, w.work), kind, agent.name, state, w.reviewed && 'Reviewed', score && `Score: ${score}/5`, score && w.note].filter(Boolean).join(' · ');
  return `<button type="button" class="orch-work w-${esc(cls)}${w.reviewed ? ' reviewed' : ''}" style="--a:${esc(agent.color)}" data-act="open-step" data-line="${esc(line)}" data-step="${esc(w.work)}" title="${esc(title)}" aria-label="${esc(title)}"><span class="orch-mono">${esc(agent.mono)}</span>${kind ? `<span class="orch-wkind">${esc(kind)}</span>` : ''}<span>${esc(state)}</span>${score ? `<b class="orch-wscore">${score}/5</b>` : ''}</button>`;
}
// Pages can refresh before the server that owns a long-running Work restarts.
function orchSessionLine(p, x) {
  if (x.canStop != null) return x;
  const l = lineById(p, x.line);
  if (!l) return x;
  const reviewing = typeof LINE_STATUS !== 'undefined' && Boolean(LINE_STATUS.lineReviewing?.(l));
  const station = l.stations?.find(s => s.state === 'active' || s.state === 'error' || s.state === 'wait');
  return { ...x, ...(reviewing ? { reviewing:true } : {}), canStop:Boolean((l.running && !l.elsewhere) || reviewing), lastActivityAt:l.lastActivityAt,
    progress:x.running && station?.now !== 'Working' ? station?.now : '', why:x.why || station?.why };
}
function orchActivityHTML(x) {
  const waiting = (x.waitingOn || []).map(l =>
    `<button type="button" class="orch-dependency" data-act="open-line" data-line="${esc(l.line)}">${esc(l.label)}</button>`).join(', ');
  const message = waiting ? `Waiting for ${waiting}` : esc(x.progress || '');
  const at = Number(x.lastActivityAt), time = at > 0 ? new Date(at) : null;
  const stamp = time && Number.isFinite(time.getTime())
    ? `<time datetime="${time.toISOString()}">Last activity ${esc(time.toLocaleString(undefined, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }))}</time>` : '';
  return message || stamp ? `<div class="orch-activity">${message ? `<span>${message}</span>` : ''}${stamp}</div>` : '';
}
function orchStopHTML(x) {
  return (x.running || x.reviewing) && x.canStop ? `<button type="button" class="btn sm orch-stop" data-act="line-do" data-verb="stop" data-line="${esc(x.line)}" aria-label="Stop ${esc(x.title)}">${ic('stop', 14)}Stop</button>` : '';
}
// The reason a stopped session gives says Retry, so Retry is on its card.
function orchStartOrRetryHTML(x, state) {
  if (!HOSTED && !x.running && (x.unsentStep || x.status === 'not-started')) {
    if (x.unsentStep) {
      return `<button type="button" class="btn sm primary" data-act="orch-start-saved" data-line="${esc(x.line)}" data-step="${esc(x.unsentStep)}" data-preset="${esc(x.unsentPreset || '')}" aria-label="Start ${esc(x.title)}">${ic('play', 14)}Start</button>`;
    }
    return `<button type="button" class="btn sm primary" data-act="line-do" data-verb="start" data-line="${esc(x.line)}" aria-label="Start ${esc(x.title)}">${ic('play', 14)}Start</button>`;
  }
  return !x.running && state === 'error' && x.status === 'stopped' ? `<button type="button" class="btn sm primary orch-stop" data-act="line-do" data-verb="retry" data-line="${esc(x.line)}" aria-label="Retry ${esc(x.title)}">${ic('retry', 14)}Retry</button>` : '';
}
ACT['orch-start-saved'] = async el => {
  const p = project(), slug = el.dataset.line, step = el.dataset.step, preset = el.dataset.preset || '';
  if (!p || !slug || !step) return;
  el.disabled = true;
  try {
    const chosen = preset && preset !== ORCH_AUTO.id ? orchPresets().find(x => x.id === preset) || S.presets?.presets?.find(x => x.id === preset) : null;
    const body = { step, ...(preset ? { preset } : {}), ...(chosen?.agent ? { agent:chosen.agent } : {}) };
    await api(`${pathFor(p.id)}/topics/${encodeURIComponent(slug)}/run-unsent`, { method:'POST', body });
    if (typeof loadState === 'function') await loadState(p.id).catch(() => {});
    await loadOrchestrator(p, true);
    if (typeof refreshAfterChange === 'function') refreshAfterChange();
  } catch (error) {
    el.disabled = false;
    toast(error.message);
  }
};
function orchChildHTML(p, l) {
  const rated = l.works.filter(w => orchKindKey(w.kind) !== 'review' && orchScore(w.score));
  const label = w => [orchWorkKindLabel(w.kind), orchWorkLabel(w.label, w.work)].filter(Boolean).join(' · ');
  return `<div class="orch-child"><div class="orch-line">
    <button type="button" class="orch-line-t" data-act="open-line" data-line="${esc(l.line)}" title="${esc(l.title)}">${l.ref ? `<code>${esc(l.ref)}</code>` : ''}<span>${esc(l.title)}</span></button>
    ${orchLineState(p, l)}${orchStopHTML(l)}<span class="orch-works">${l.works.map(w => orchWorkHTML(l.line, w)).join('')}</span></div>
    ${l.running ? orchActivityHTML(l) : ''}
    ${l.why ? `<p class="orch-reason">${esc(l.why)}</p>` : ''}
    ${rated.length ? `<div class="orch-ratings" role="group" aria-label="Orchestrator ratings"><span class="orch-rating-label">Orchestrator ratings</span>${rated.map(w => orchRatingHTML(w, l.line, label(w))).join('')}</div>` : ''}</div>`;
}
// The route its coordinator recorded with decide (PE-660), so a job kept to itself says why. A handoff reads as done only once a delegated Line exists.
function orchRouteHTML(x) {
  const label = typeof orchRouteLabel === 'function'
    ? orchRouteLabel(x.route, Boolean(x.lines?.length))
    : ({ self:['Worked alone', 'Worked alone'], delegate:['Delegation planned', 'Delegated'], split:['Split planned', 'Split'] }[x.route]?.[x.lines?.length ? 1 : 0] || '');
  if (!label) return '';
  return `<p class="orch-route"${x.routeParts ? ` title="${esc(x.routeParts)}"` : ''}><b>${esc(label)}</b>${x.routeWhy ? ` · ${esc(x.routeWhy)}` : ''}</p>`;
}
// What PenEcho Auto took the job to be, the words that said so, and why it started this agent (PE-1085).
function orchAutoHTML(x) {
  const a = x.auto;
  if (!a) return '';
  const autoKind = orchWorkKindLabel(a.kind);
  const kind = autoKind ? `${autoKind} job` : 'Step not clear';
  return `<p class="orch-auto"><b>PenEcho Auto</b> · ${esc(kind)}${a.from ? ` (${esc(a.from)})` : ''}${a.why ? ` → ${esc(a.why)}` : ''}</p>`;
}
// What the job and its parts made, ready to open from its card (PE-1190).
function orchMadeHTML(p, x) {
  const items = x.made?.length && typeof madeItems === 'function' ? madeItems(p, x.made) : [];
  return items.length ? madeChips(p, items, `orch:${x.line}`) : '';
}
