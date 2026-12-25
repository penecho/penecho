// Loading and painting the page, its prices and pictures.
// At most one load every few seconds; a change that comes sooner is loaded when the time is up, so the last change always shows.
async function loadOrchestrator(p = project(), force = false) {
  if (orchHidden()) return;
  const view = S.route.view;
  // penecho.ai has the sessions of a project that lives on a computer; the agent record and the prices stay on the computer.
  if (!p || (HOSTED && !HOSTED.onComputer) || (HOSTED && view !== 'orchestrator') || ORCH.project !== p.id || (view !== 'stats' && view !== 'orchestrator')) return;
  const rev = p.rev, kind = view === 'stats' ? ORCH.kind : '', days = view === 'stats' ? orchStatsDays() : 0;
  const statsKey = view === 'stats' ? orchStatsKey(p, kind, days) : '';
  if (view === 'stats' && !force && ORCH.stats && ORCH.statsKey === statsKey && !ORCH.stats.activePriceLookup) return;
  const now = Date.now(), active = ORCH.loading;
  if (!force && active && active.view === view && active.rev === rev && active.kind === kind && active.days === days && now - (active.at || 0) < ORCH_STALE_MS) {
    // Re-arm the stale timeout if hiding cleared it while the request stayed pending.
    armOrchestratorTimeout(active, p, ORCH_STALE_MS - (now - (active.at || 0)));
    return;
  }
  const wait = ORCH_EVERY - (now - ORCH.last);
  if (!force && wait > 0) {
    if (!ORCH.timer && typeof setTimeout === 'function') ORCH.timer = setTimeout(() => {
      ORCH.timer = 0;
      if (!orchHidden() && S.route.view === view && project()?.id === p.id) loadOrchestrator();
    }, wait);
    return;
  }
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  const request = { view, rev, kind, days, at:now, abort, timeout:0 };
  pauseOrchestrator();
  if (active && active !== request) { clearOrchestratorTimeout(active); active.abort?.abort(); }
  ORCH.loading = request; ORCH.last = now;
  armOrchestratorTimeout(request, p, ORCH_STALE_MS);
  try {
    const params = [];
    if (kind) params.push(`kind=${encodeURIComponent(kind)}`);
    if (days > 0) params.push(`days=${days}`);
    const query = params.length ? `?${params.join('&')}` : '';
    const path = `${pathFor(p.id)}/orchestrator${view === 'stats' ? '/stats' + query : ''}`;
    const data = await (abort ? api(path, { signal:abort.signal }) : api(path));
    if (ORCH.loading !== request || project()?.id !== p.id) return;
    if (view === 'stats') {
      ORCH.stats = data; ORCH.rev = rev; ORCH.statsKey = statsKey;
      if (S.route.view === view && !orchHidden()) {
        if (typeof refreshStats === 'function') refreshStats();
        // Prices an agent or another page saved meanwhile.
        if (typeof loadPrices === 'function' && !PRICES.old && JSON.stringify(data.models || []) !== JSON.stringify(PRICES.data?.models)) loadPrices(true);
      }
      if (data.activePriceLookup?.line && !ORCH.draft.priceSending) delete ORCH.draft.priceRequest;
      if (!kind) ORCH.kinds = [...new Set(data.rows.map(r => r.kind))];
    } else { ORCH.data = data; orchSettle(p.id, data.sessions); }
    ORCH.error = '';
  } catch (error) {
    if (error?.aborted || ORCH.loading !== request || project()?.id !== p.id) return;
    ORCH.error = error.message || 'Could not load orchestrator data.';
    if (error.status !== 404) toast(ORCH.error);
  } finally {
    clearOrchestratorTimeout(request);
    if (ORCH.loading === request) ORCH.loading = false;
  }
  if (S.route.view !== view || orchHidden()) return;
  if (view === 'stats') orchPaintStats();
  else orchPaintAll();
  // The settings beside the box and above the prices are read once the page's own data is in, afresh when the page is.
  if (!ORCH.error && typeof loadOrchSettings === 'function') loadOrchSettings(p, force);
  // An outstanding wait and a runner's heartbeat can change without a project revision.
  const follow = view === 'stats' ? ORCH.stats?.activePriceLookup : ORCH_JOBS.some(j => j.project === p.id && j.state !== 'failed') || ORCH.data?.sessions.some(s => !s.archived && (s.running || s.lines.some(l => !l.archived && l.running)));
  if (!ORCH.timer && follow) {
    ORCH.timer = setTimeout(() => {
      ORCH.timer = 0;
      if (!orchHidden() && S.route.view === view && project()?.id === p.id) loadOrchestrator();
    }, ORCH_EVERY);
  }
}
// A part is drawn again only when it changed, and never while you type in it.
function orchPaint(id, make, force = false) {
  const el = $(`#${id}`); if (!el) return;
  const active = document.activeElement, inside = Boolean(active && el.contains(active));
  const typing = inside && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
  if (typing && !force && id !== 'orchSessions') return;
  const html = typeof make === 'function' ? make() : make;
  if (force || el.dataset.h !== html) {
    const kind = id === 'statsRecord' && inside ? active.dataset.kind : null;
    const focused = id === 'orchResults' && inside ? active : null;
    const pager = focused?.closest('nav')?.id;
    const boxGoal = id === 'orchBox' && inside && active.id === 'orchGoal'
      ? { start:active.selectionStart, end:active.selectionEnd, dir:active.selectionDirection, top:active.scrollTop } : null;
    const boxFocusId = id === 'orchBox' && inside && !boxGoal ? active.id || '' : '';
    // The agents panel is read and scrolled like any list; a background refresh keeps its scroll position.
    const side = id === 'orchAgents' ? el.closest('.orch-side') : null, sideTop = side?.scrollTop || 0;
    el.innerHTML = el.dataset.h = html;
    if (side) side.scrollTop = sideTop;
    if (id === 'orchBox') {
      wireComposers(el);
      if (boxGoal) {
        const next = $('#orchGoal', el);
        if (next) {
          next.focus({ preventScroll:true });
          if (typeof boxGoal.start === 'number' && typeof boxGoal.end === 'number') {
            const len = next.value.length;
            next.setSelectionRange?.(Math.min(boxGoal.start, len), Math.min(boxGoal.end, len), boxGoal.dir || 'none');
          }
          if (typeof boxGoal.top === 'number') next.scrollTop = boxGoal.top;
        }
      } else if (boxFocusId) {
        const next = document.getElementById(boxFocusId);
        if (next && el.contains(next) && !next.disabled) next.focus({ preventScroll:true });
      }
    }
    if (focused?.dataset.act) {
      const group = pager ? document.getElementById(pager) : el;
      const [buttonClass] = focused.classList;
      const target = [...(group?.querySelectorAll('button:not(:disabled)') || [])].find(b =>
        (!buttonClass || b.classList.contains(buttonClass)) && Object.keys(focused.dataset).every(key => b.dataset[key] === focused.dataset[key]));
      (target || group?.querySelector('[aria-current="page"]') || $('#orchSessionsTitle'))?.focus({ preventScroll:true });
    }
    if (kind != null) [...el.querySelectorAll('[data-kind]')].find(b => b.dataset.kind === kind)?.focus({ preventScroll:true });
  }
}
function orchPaintAll() {
  if (S.route.view !== 'orchestrator') return;
  orchPaintSessions();
  orchPaint('orchAgents', () => orchAgentsHTML(project()));
  orchPaint('orchTools', orchToolsHTML);
}
function refreshOrchestrator() {
  if (S.route.view !== 'orchestrator') return;
  orchPaintAll();
  loadOrchestrator();
}
// Keep both Statistics cards outside the period/agent-filtered body (the prices' own is in prices.js).
function statsRecordHTML(p) {
  if (HOSTED) return '';
  orchUseProject(p);
  return `<div id="statsRecord" tabindex="-1" role="region" aria-label="Agent record">${orchRecordHTML()}</div>`;
}
function orchPaintStats() {
  orchPaint('statsRecord', orchRecordHTML);
  const record = $('#statsRecord');
  if (record && ORCH.stats && ORCH.statsKey) record.dataset.statsKey = ORCH.statsKey;
  if (typeof paintPrices === 'function') paintPrices();
  // A price can keep keyboard focus while the lookup status changes.
  orchPaint('orchLookup', orchLookupHTML);
}
function refreshStatsPrices(p = project(), entering = false) {
  if (!p || HOSTED || S.route.view !== 'stats') return;
  orchUseProject(p);
  const statsKey = orchStatsKey(p);
  const sameStats = Boolean(ORCH.stats && ORCH.statsKey === statsKey);
  if (entering && typeof loadPrices === 'function') loadPrices(true);
  if (sameStats) {
    const record = $('#statsRecord');
    if (record && record.dataset.statsKey !== statsKey) orchPaintStats();
    else if (typeof paintPrices === 'function') paintPrices();
    if (ORCH.stats?.activePriceLookup) {
      loadOrchestrator(p, entering);
      return true;
    }
    return false;
  }
  orchPaintStats();
  loadOrchestrator(p, entering);
  return true;
}

// ---------- Typing and clicking ----------
document.addEventListener('input', e => {
  if (e.target.id === 'orchSearch') {
    orchSessionView.query = e.target.value;
    orchSessionView.page = 1;
    orchPaintSessions();
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'orchFilePick') { orchAddFiles([...(e.target.files || [])]); e.target.value = ''; }
});
ACT['orch-agent'] = orchAgentMenu;
ACT['orch-status'] = el => {
  orchSessionView.status = el.dataset.status;
  orchSessionView.page = 1;
  orchPaintSessions();
};
ACT['orch-page'] = el => {
  const fromBottom = el.closest('nav')?.id === 'orchPager-bottom';
  orchSessionView.page = el.dataset.move ? orchSessionView.page + Number(el.dataset.move) : Number(el.dataset.page);
  orchPaintSessions();
  if (fromBottom) {
    $('#orchPager-top [aria-current="page"]')?.focus({ preventScroll:true });
    $('#orchSessionsTitle')?.scrollIntoView({ block:'start' });
  }
};
ACT['orch-clear'] = () => {
  Object.assign(orchSessionView, defaultOrchSessionView);
  const input = $('#orchSearch');
  input.value = '';
  orchPaintSessions();
  input.focus();
};
ACT['orch-start'] = () => orchSubmit(false);
ACT['orch-guide-dismiss'] = () => {
  orchGuideOpen = false;
  try { localStorage.setItem(ORCH_GUIDE, 'dismissed'); } catch { /* Keep this visit's choice. */ }
  $('#orchGuide').hidden = true;
  const starters = $('#orchStarters'); if (starters) starters.hidden = true;
  const show = $('[data-act="orch-guide-show"]'); show.hidden = false;
  ($('#orchGoal') || $('[data-act="open-agents"]', $('#orchBox')) || show).focus();
};
ACT['orch-guide-show'] = el => {
  orchGuideOpen = true; el.hidden = true; $('#orchGuide').hidden = false; $('#orchGuideTitle').focus();
  const starters = $('#orchStarters'); if (starters) starters.hidden = false;
};
ACT['orch-how-models'] = el => orchHowModelsOpen(el);
// A starter fills the box, choosing its output when it names one, and leaves the words to edit.
ACT['orch-starter'] = el => {
  const x = ORCH_STARTERS[Number(el.dataset.i)], form = $('#orchBox .composer'), ta = $('#orchGoal');
  if (!x || !form || !ta) return;
  ORCH.draft.text = ta.value = x.text;
  if (x.make && typeof chooseMake === 'function') chooseMake(form, x.make);
  syncComposer(form);
  ta.focus(); ta.setSelectionRange?.(ta.value.length, ta.value.length);
};
// + opens the menu for attachments and what to make, as on the home and line boxes.
ACT['orch-attach'] = el => {
  const pick = () => { if (!can('files')) { orchCantAdd(); return; } $('#orchFilePick')?.click(); };
  const form = el?.closest?.('.composer');
  if (!form || typeof makePlusItems !== 'function') { pick(); return; }
  if (el.getAttribute('aria-expanded') === 'true') { closeMenu(); return; }
  openMenu(el, typeof composerPlusMenuItems === 'function'
    ? composerPlusMenuItems(form, el, {
        attachFn:pick,
        canvasFn:can('canvas') ? () => ACT['cmp-draw'](el) : null,
        includeWorkflow:false,
      })
    : [
        { label:'Add images or files', icon:'clip', fn:pick },
        ...(can('canvas') ? [{ label:'Add new canvas', icon:'canvas', fn:() => ACT['cmp-draw'](el) }] : []),
      ]);
};
ACT['orch-remove'] = el => {
  const file = ORCH.draft.files.find(x => x.id === el.dataset.file);
  if (!file) return;
  forgetOrchFile(file);
  releaseOrchPreview(file);
  ORCH.draft.files = ORCH.draft.files.filter(x => x !== file);
  rememberBoxes();
  orchPaintFiles();
  orchPaintSubmit(el.closest?.('.composer'));
};
ACT['orch-preview'] = previewBoxImage;
ACT['orch-agents-toggle'] = el => {
  const page = el.closest('.orch-page'), panel = page?.querySelector('#orchAgentsPanel');
  if (!page || !panel) return;
  const show = page.classList.contains('agents-hidden'), fromPanel = panel.contains(el);
  page.classList.toggle('agents-hidden', !show);
  panel.hidden = !show;
  for (const button of page.querySelectorAll('[data-act="orch-agents-toggle"]')) {
    button.setAttribute('aria-expanded', String(show));
    button.title = show ? 'Hide the agents panel' : 'Show the agents panel';
  }
  try { localStorage.setItem(ORCH_AGENTS_OPEN, show ? 'open' : 'closed'); } catch { /* Only a convenience. */ }
  if (show) orchPaint('orchAgents', () => orchAgentsHTML(project()));
  else if (fromPanel) page.querySelector('[data-act="orch-agents-toggle"]')?.focus({ preventScroll:true });
};
ACT['orch-kind'] = el => {
  ORCH.kind = orchKind(el.dataset.kind);
  orchPaintStats();
  // The server returns the 50 most recent ratings for this kind, including older ones outside the unfiltered list.
  return loadOrchestrator(project(), true);
};
ACT['orch-record-sort'] = el => {
  ORCH.recordSort = el.dataset.sort || 'works';
  orchPaint('statsRecord', orchRecordHTML, true);
};
ACT['orch-record-open'] = el => {
  const key = el.dataset.key;
  if (!key) return;
  if (ORCH.recordOpen.has(key)) ORCH.recordOpen.delete(key); else ORCH.recordOpen.add(key);
  orchPaint('statsRecord', orchRecordHTML, true);
};
ACT['orch-record-all'] = () => {
  ORCH.recordAll = !ORCH.recordAll;
  orchPaint('statsRecord', orchRecordHTML, true);
};
ACT['orch-ratings-all'] = () => {
  ORCH.ratingsAll = !ORCH.ratingsAll;
  orchPaint('statsRecord', orchRecordHTML, true);
};
// An agent looks the prices up and saves them with set-price, the way the orchestrator calls every function.
ACT['orch-prices-ai'] = async () => {
  const p = project(), chosen = orchPreset(), draft = ORCH.draft;
  if (!p || !chosen || draft.priceSending || ORCH.stats?.activePriceLookup !== null) return;
  if (!draft.priceRequest) {
    const missing = orchUnpriced(), known = (ORCH.stats.models || []).map(m => m.model);
    const which = (missing.length ? missing : known).map(key => {
      const name = orchCatalogName(key);
      return name ? `${key} (${name})` : key;
    }).join(', ') || 'the models the saved agents use (see agents)';
    const goal = `Look up the current list prices, in US$ per million tokens (input, output, and cached input where the provider has one), for: ${which}. Use the providers' own pricing pages. Save each with set-price under its original model key, putting the page you read in source. Do not create Tasks for this. Reply with a short table using the real model names. Resolve opaque IDs from the model catalog and keep them out of the table. If a name cannot be verified, say so.`;
    draft.priceRequest = { purpose:'model-prices', preset:chosen.id, goal, requestId:orchRequestId() };
  }
  draft.priceSending = true;
  orchPaint('orchLookup', orchLookupHTML);
  try {
    const r = await api(`${pathFor(p.id)}/orchestrator`, { method:'POST', body:draft.priceRequest });
    delete draft.priceRequest;
    if (ORCH.draft !== draft) return;
    if (ORCH.stats && (r.status === 'working' || r.status === 'waiting' || r.status === 'not-started')) ORCH.stats.activePriceLookup = r;
    orchPaint('orchLookup', orchLookupHTML);
    await loadOrchestrator(p, true);
  } catch (error) {
    if (error.status >= 400 && error.status < 500) delete draft.priceRequest;
    toast(error.message);
  } finally {
    draft.priceSending = false;
    if (ORCH.draft === draft) orchPaint('orchLookup', orchLookupHTML);
  }
};
