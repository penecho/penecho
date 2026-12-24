// Small changes painted while an agent works.
// Cheaply update visible live progress labels from /telemetry without full render() or renderRail() morph.
function paintTelemetryLabels(p, snap, res) {
  if (!p) return;
  if (S.route?.view === 'home' && res?.slugs?.length) {
    for (const slug of res.slugs) {
      const l = lineById(p, slug) || allLines(p).find(x => x.slug === slug);
      if (!l) continue;
      const escId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(l.id) : l.id;
      const row = $(`.hl-row[data-row="${escId}"]`);
      if (!row) continue;
      if (typeof laneSince === 'function') {
        const say = $('.hl-say.s-run', row);
        if (say) {
          const next = typeof linesT === 'function' ? linesT(laneSince(l)) : laneSince(l);
          if (say.textContent !== next) say.textContent = next;
        }
      }
      const activeWork = l.stations?.find(s => s.state === 'active' && !s.out && !s.why);
      // Its words under the title are the last thing the agent said. A lane that also names a branch or a folder there keeps them until it is drawn again.
      const words = activeWork && $('.hl-words:not([data-from])', row), said = words ? lastWords(l) : '';
      if (said && words.textContent !== said) words.textContent = said;
      if (activeWork && l.runNow) {
        const detail = $(`#hd-${escId} .hd-result p`);
        if (detail && detail.textContent !== l.runNow) detail.textContent = l.runNow;
      }
    }
    return;
  }
  if (S.route?.view === 'line' && typeof applyLineTelemetry !== 'function') {
    const l = lineById(p, S.route.line);
    if (!l) return;
    const nows = snap?.line?.nows || {};
    const fallbackNow = snap?.line?.now || l.runNow || '';
    if (!fallbackNow && !Object.keys(nows).length) return;
    $$('.lp-work.w-active').forEach(work => {
      const el = $('.lp-sum', work);
      const said = nows[work.dataset?.step] || (Object.keys(nows).length ? '' : fallbackNow);
      if (!el || !said) return;
      const html = typeof inlineSay === 'function' ? inlineSay(said) : esc(said);
      if (el.innerHTML !== html) el.innerHTML = html;
    });
  }
}
// Lightweight 1.5s /telemetry poller active only on local servers while at least one Line or active Line view is running.
let telemetryBusy = false;
const telemetrySeq = new Map();
const telemetryChoosingSynced = new Map();
function shouldSkipPollActivity(now = Date.now()) {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || S.noTelemetryApi || S.route?.view !== 'line' || !S.cur || !S.route.line) return false;
  const p = project(), l = p && lineById(p, S.route.line);
  if (!l) return false;
  const key = `${p.id}:${l.slug || l.id}`;
  return S.telemetryLineKey === key && (now - (S.telemetryLineAt || 0)) < TELEMETRY_MS * 3 && typeof applyLineTelemetry === 'function';
}
async function pollTelemetry() {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || S.noTelemetryApi || document.hidden || underCanvas()
    || (typeof EMBED !== 'undefined' && EMBED?.paused) || (typeof penBusy === 'function' && penBusy())
    || telemetryBusy || !S.cur) return;
  const p = project();
  if (!p) return;
  const hasRunning = allLines(p).some(l => l.running || l.stations?.some(s => s.reviewing));
  const openLine = S.route?.view === 'line' && S.route.line ? lineById(p, S.route.line) : null;
  const openLineAct = openLine && typeof activityOf === 'function' ? activityOf(p, openLine) : null;
  const openLineLive = Boolean(openLine && (openLine.running || openLineAct?.running || openLine.stations?.some(s => s.state === 'active' || s.reviewing)));
  if (!hasRunning && !openLineLive) return;

  const pid = S.cur;
  const since = telemetrySeq.get(pid) || 0;
  const q = [`since=${encodeURIComponent(since)}`];
  let askedSlug = '';
  if (openLine && !(typeof isSaving === 'function' && isSaving(openLine.slug))) {
    askedSlug = openLine.slug || openLine.id;
    const after = openLineAct?.seq || 0;
    q.push(`line=${encodeURIComponent(askedSlug)}`, `after=${encodeURIComponent(after)}`, 'tail=200');
  }

  telemetryBusy = true;
  let snap;
  try {
    snap = await api(`${pathFor(pid)}/telemetry?${q.join('&')}`);
  } catch (error) {
    if (error?.status === 404 && error?.code !== 'NOT_FOUND') S.noTelemetryApi = true;
    return;
  } finally {
    telemetryBusy = false;
  }
  if (!snap || typeof snap !== 'object') return;
  if (typeof snap.seq === 'number' && Number.isFinite(snap.seq)) telemetrySeq.set(pid, snap.seq);
  if (S.cur !== pid) return;
  const curP = project(pid);
  if (!curP) return;
  const res = typeof applyTelemetry === 'function'
    ? applyTelemetry(pid, snap)
    : (typeof noteShelfRev === 'function' && snap.shelfRev != null && snap.shelfRev !== '' && noteShelfRev(pid, snap.shelfRev, { notify:true }), { changed:false, lifecycleChanged:false, slugs:[] });
  const curLine = askedSlug ? (lineById(curP, askedSlug) || allLines(curP).find(x => x.slug === askedSlug)) : null;
  if (snap.line && curLine && (!snap.line.slug || snap.line.slug === (curLine.slug || curLine.id))) {
    if (typeof applyLineTelemetry === 'function') {
      applyLineTelemetry(curP, curLine, snap.line);
      S.telemetryLineKey = `${pid}:${askedSlug}`;
      S.telemetryLineAt = Date.now();
    }
  } else if (snap.same && askedSlug && S.telemetryLineKey === `${pid}:${askedSlug}` && typeof applyLineTelemetry === 'function') {
    S.telemetryLineAt = Date.now();
  }
  paintTelemetryLabels(curP, snap, res);
  const revChanged = Boolean(snap.rev && curP.rev && snap.rev !== curP.rev);
  const lineRunChanged = Boolean(snap.line && curLine && typeof snap.line.running === 'boolean' && snap.line.running !== Boolean(curLine.running));
  const visibleLine = curLine && S.route?.view === 'line' && (S.route.line === curLine.id || S.route.line === curLine.slug) ? curLine : null;
  const lineChoosing = visibleLine && (!snap.line?.slug || snap.line.slug === (visibleLine.slug || visibleLine.id))
    ? (typeof snap.line?.choosing === 'boolean' ? snap.line.choosing : (typeof snap.lineChoosing === 'boolean' ? snap.lineChoosing : null))
    : null;
  const lineChoosingStepId = snap.line?.choosingStepId || snap.lineChoosingStepId || '';
  const stateChoosing = Boolean(visibleLine?.workflowChoosing && (!visibleLine.workflowChoosing.workId || !lineChoosingStepId || visibleLine.workflowChoosing.workId === lineChoosingStepId));
  const visibleRun = visibleLine && Array.isArray(snap.runs)
    ? (snap.runs.find(r => r && (r.slug === visibleLine.slug || r.slug === visibleLine.id) && (!lineChoosingStepId || r.stepId === lineChoosingStepId))
      || snap.runs.find(r => r && (r.slug === visibleLine.slug || r.slug === visibleLine.id)))
    : null;
  const lineRunAgent = visibleRun?.agent || '';
  const visibleStepId = visibleRun?.stepId || lineChoosingStepId || '';
  const visibleStation = visibleLine && visibleStepId
    ? visibleLine.stations?.find(s => s.id === visibleStepId)
    : visibleLine?.stations?.find(s => s.state === 'active');
  const stateAgent = visibleLine?.workflowChoosing && 'reader' in visibleLine.workflowChoosing
    ? (visibleLine.workflowChoosing.reader || '')
    : (visibleStation?.agent || '');
  const lineAgentChanged = Boolean(
    visibleLine
    && visibleRun
    && lineRunAgent
    && lineChoosing !== null
    && lineRunAgent !== stateAgent
    && (stateChoosing || lineChoosing || Boolean(stateAgent))
  );
  const choosingSlot = visibleLine ? `${pid}:${visibleLine.id}` : '';
  const lineChoosingKey = visibleLine && (lineChoosing !== null || lineAgentChanged)
    ? `${choosingSlot}:${lineChoosing ? `1:${lineChoosingStepId}` : lineChoosing === false ? '0' : 'x'}:${lineRunAgent}`
    : '';
  if (choosingSlot && (lineChoosing === null || lineChoosing === stateChoosing) && !lineAgentChanged) {
    telemetryChoosingSynced.delete(choosingSlot);
  }
  const lineChoosingChanged = Boolean(
    visibleLine
    && ((lineChoosing !== null && lineChoosing !== stateChoosing) || lineAgentChanged)
    && telemetryChoosingSynced.get(choosingSlot) !== lineChoosingKey
  );
  if (res.lifecycleChanged || revChanged || lineRunChanged) {
    void poll();
  }
  if (lineChoosingChanged && !S.noLineOpenApi && !curP.provisional && typeof openLineFast === 'function' && !(typeof isSaving === 'function' && isSaving(visibleLine.id))) {
    telemetryChoosingSynced.set(choosingSlot, lineChoosingKey);
    const targetId = visibleLine.id;
    void openLineFast(curP, targetId, { fast:true, fresh:true }).then(changed => {
      const latestP = project(pid);
      const latestLine = latestP && lineById(latestP, targetId);
      const latestChoosing = Boolean(latestLine?.workflowChoosing && (!latestLine.workflowChoosing.workId || !lineChoosingStepId || latestLine.workflowChoosing.workId === lineChoosingStepId));
      const stillMismatched = Boolean(latestLine && lineChoosing !== null && latestChoosing !== lineChoosing);
      if ((!changed || stillMismatched) && telemetryChoosingSynced.get(choosingSlot) === lineChoosingKey) {
        telemetryChoosingSynced.delete(choosingSlot);
      }
      if (changed && S.cur === pid && S.route.view === 'line' && S.route.line === targetId && !S.newPage && !S.shelfPage) {
        refreshAfterChange();
      }
    }, error => {
      if ((error?.status === 404 && error?.code !== 'NOT_FOUND') || error?.status === 405 || error?.status === 400) S.noLineOpenApi = true;
      else if (telemetryChoosingSynced.get(choosingSlot) === lineChoosingKey) telemetryChoosingSynced.delete(choosingSlot);
    });
  }
}
// What was read is drawn once the pen rests, or at the read's deadline at the latest.
async function penRest(due) {
  while (penBusy() && Date.now() < due) await new Promise(r => setTimeout(r, 250));
}
async function poll() {
  if ((S.loadingProject && S.loadingProject === S.cur) || polling || document.hidden || (typeof EMBED !== 'undefined' && EMBED?.paused) || pollWaits()) return;
  polling = true;
  polledAt = Date.now();
  const due = (penHeldSince || polledAt) + PEN_WAIT_MAX_MS;
  penHeldSince = 0;
  const asked = S.cur;
  let changed = false, topicsChanged = [];
  try {
    const known = project() ? new Set(allLines(project()).map(l => l.id)) : null;
    if (S.cur) changed = await loadState(S.cur);
    if (asked !== S.cur) return;
    const pending = typeof pendingDrawing === 'function' ? pendingDrawing() : null;
    const drawTargetId = pending?.project && (pending.project === S.cur || S.quickStart) ? pending.project : '';
    if (drawTargetId) {
      if (drawTargetId !== S.cur && !S.data[drawTargetId]) await loadState(drawTargetId, { force:true }).catch(() => {});
      const drawProj = project(drawTargetId);
      if (drawProj) {
        await takeDrawing(drawProj).catch(() => {});
        boxUrls(drawProj);
        const qsForm = S.quickStart ? $('#qsRoot .qs-composer') : null;
        if (qsForm && typeof syncComposer === 'function') syncComposer(qsForm);
        changed = true;
      }
    }
    if (project()) topicsChanged = checkTopics();
    // A conversation someone started in their agent's own app has just become a Topic.
    if (changed && known && !S.syncing) for (const l of allLines(project())) if (!known.has(l.id) && l.source) toast(`New in ${l.source}: ${l.title}`, { label:'Open', fn:() => go({ view:'line', line:l.id }) });
    if (Date.now() - listed > LIST_MS) {
      listed = Date.now();
      await Promise.all([loadProjects({ first:Boolean(S.foldersHeld) }), loadAgents(), syncReads()]);
      renderRail();
      if (typeof loadPersonal === 'function') void loadPersonal({ maxAge:60000 });
      if (S.quickStart && typeof refreshQuickStart === 'function') refreshQuickStart();
      if (!$('#switcher').hidden) renderSwitcher();
    }
    if (S.route.view === 'schedules' && typeof refreshSchedulesPage === 'function') refreshSchedulesPage();
    if (S.route.view === 'challengers' && typeof refreshChallengersPage === 'function') refreshChallengersPage();
    if (S.route.view === 'skills' && typeof refreshSkillsPage === 'function') refreshSkillsPage();
    if (S.route.view === 'ui-designs' && typeof refreshTemplatesHelperPage === 'function') refreshTemplatesHelperPage('ui');
    if (S.route.view === 'slides' && typeof refreshTemplatesHelperPage === 'function') refreshTemplatesHelperPage('slides');
    if ((S.route.view === 'workflows' || S.route.view === 'playbooks') && typeof refreshWorkflowsPage === 'function') refreshWorkflowsPage();
    if (S.route.view === 'personal' && typeof refreshPersonalPage === 'function') refreshPersonalPage();
    outageSince = null;
    if (offline) { offline = false; toast('Connected again.'); }
    hostedRetry();   // Hosted: an Ask waiting for its line goes out when the line is free (hosted.js)
    if (changed && penBusy()) await penRest(due);
  } catch (error) {
    if (asked !== S.cur || error?.name === 'AbortError' || error?.aborted) return;
    if (error.status === 404 && S.cur && S.cur === asked) { S.cur = null; S.route = { view:'home' }; await loadProjects().catch(() => {}); render(); }
    else if (!offline) {
      const unavailable = error.offline || [502, 503, 504].includes(error.status);
      if (HOSTED?.onComputer && unavailable) {
        outageSince ??= Date.now();
        if (Date.now() - outageSince < 120000) { finishOrchestratorResume(); return; }
      }
      offline = true;
      toast(HOSTED?.onComputer && unavailable ? 'Could not refresh from PenEcho Cloud. Trying again.'
        : error.offline || error.status >= 502 ? 'PenEcho is not answering. Your files are safe. Trying again.' : error.message);
    }
    finishOrchestratorResume();
    return;
  } finally {
    polling = false;
    if (ssePollPending && !document.hidden) {
      ssePollPending = false;
      triggerSsePoll();
    }
  }
  if (S.cur !== asked) return;
  if (topicsChanged.length) announceTopics(project(), topicsChanged);
  // Redrawing is the page's own work. A mistake in it is not a lost connection, so it says what it is, once.
  if (!changed) { finishOrchestratorResume(); return; }
  if (typeof EMBED !== 'undefined' && EMBED && !EMBED.rail && typeof embedTell === 'function') {
    embedTell({ canvasUpdated:true, project:S.cur, canvas:EMBED.canvas });
  }
  let orchRefreshed;
  try { orchRefreshed = refreshAfterChange(); if (!$('#switcher').hidden) renderSwitcher(); redrawProblem = ''; }
  catch (error) { console.error(error); if (redrawProblem !== error.message) { redrawProblem = error.message; toast(error.message); } }
  finally { finishOrchestratorResume(orchRefreshed); }
}
