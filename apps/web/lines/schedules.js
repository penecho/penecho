// Schedules (PE-1606): saved triggers that start normal Tasks, in a project or Quick Tasks.
// The rail's Schedules entrance, the master-detail page, the New/Edit sheet, the pill and origin cue on a run Line,
// and the calm cards for schedules an agent made. Runs are normal Lines; nothing is archived automatically.
const SCH = { list:null, sig:'', canRun:true, loading:false, error:'', at:0, loaded:false, promise:null };
const SCH_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SCH_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SCH_PAD = n => String(n).padStart(2, '0');
const scheduleById = id => (SCH.list || []).find(s => s.id === id) || null;
// Quick Tasks is its own project in the sidebar; a schedule stores the stable "quick-lines" id for it.
function scheduleProjectId(id) {
  if (id !== 'quick-lines') return id || '';
  return S.projects.find(p => p.quickLines)?.id || 'quick-lines';
}
function scheduleProjectName(id) {
  if (!id || id === 'quick-lines') return 'Quick Tasks';
  return S.projects.find(p => p.id === id)?.name || (project(id)?.name) || 'Project';
}
function schedulePresetName(s) {
  if (!s) return '';
  if (s.presetName) return s.presetName;
  const preset = typeof presetById === 'function' ? presetById(s.preset) : null;
  if (preset) return typeof presetTitle === 'function' ? presetTitle(preset) : preset.name;
  return s.preset ? s.preset : '';
}
const scheduleName = s => s?.name || s?.shown || 'Routine';
const scheduleIsManual = s => Boolean(s && (s.manual || s.when?.every === 'manual' || s.label === 'Manual'));
const scheduleCadenceText = s => s?.label || scheduleLabelFromWhen(s?.when) || '';
function scheduleLabelFromWhen(when) {
  if (!when) return '';
  if (when.every === 'manual') return 'Manual';
  if (when.every === 'hour') return `Every hour at :${SCH_PAD(Number(when.minute) || 0)}`;
  if (when.every === 'day') return `Every day ${when.time}`;
  if (when.every === 'weekdays') return `Weekdays ${when.time}`;
  if (when.every === 'weekly') return `${(when.days || []).map(d => SCH_DAYS[d]).join(', ')} ${when.time}`;
  if (when.every === 'interval') {
    const minutes = Number(when.minutes) || 0;
    return minutes % 60 === 0 ? `Every ${minutes / 60 === 1 ? 'hour' : `${minutes / 60} hours`}` : `Every ${minutes} min`;
  }
  if (when.every === 'once') { const ms = scheduleLocalTime(when.at); if (ms) { const d = new Date(ms); return `Once · ${SCH_MONTHS[d.getMonth()]} ${d.getDate()} ${SCH_PAD(d.getHours())}:${SCH_PAD(d.getMinutes())}`; } }
  return '';
}
function scheduleLocalTime(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(text || '').trim());
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime() : 0;
}
const scheduleClock = ms => { const d = new Date(ms); return `${SCH_PAD(d.getHours())}:${SCH_PAD(d.getMinutes())}`; };
function scheduleDayWords(ms) {
  const d = new Date(ms), now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day - today) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return d.toLocaleDateString([], { month:'short', day:'numeric' });
}
const scheduleWhenWords = ms => ms ? `${scheduleDayWords(ms)} ${scheduleClock(ms)}` : '';
function scheduleNextWords(s, lineSchedule = null) {
  if (!s && !lineSchedule) return '';
  if (scheduleIsManual(s) || scheduleIsManual(lineSchedule)) return '';
  const paused = s ? s.paused : lineSchedule?.paused;
  if (paused) return 'Paused';
  if (s?.ended) return 'Finished';
  const next = s?.next || lineSchedule?.nextRun;
  return next ? `Next ${scheduleWhenWords(next)}` : '';
}
const SCH_RUN_WORDS = { working:'Working', waiting:'Needs you', done:'Finished', stopped:'Stopped', archived:'Archived', gone:'Gone' };
const scheduleRunWord = status => SCH_RUN_WORDS[status] || '';
const scheduleRunTag = status => status === 'working' ? 'run' : status === 'waiting' ? 'need' : status === 'stopped' ? 'bad' : status === 'archived' || status === 'gone' ? 'muted' : 'done';

// The rail's entrance sits under New line and My Canvases. One calm green dot or amber dot says that something runs or waits.
function scheduleBadge() {
  const saved = S.railSchedules || {};
  if (SCH.loaded && Array.isArray(SCH.list) && SCH.at >= (Number(saved.at) || 0)) {
    return {
      count:SCH.list.length,
      running:SCH.list.filter(s => s.active).length,
      needs:SCH.list.filter(s => s.runs?.[0]?.status === 'waiting').length,
    };
  }
  return { count:Number(saved.count) || 0, running:Number(saved.running) || 0, needs:Number(saved.needs) || 0 };
}
function railSchedulesHTML() {
  if (typeof HOSTED !== 'undefined' && HOSTED) return '';
  const canvasOn = typeof window !== 'undefined' && Boolean(window.PenEchoCanvasShell?.active);
  const on = S.route?.view === 'schedules' && !S.quickStart && !S.newPage && !S.shelfPage && !canvasOn;
  const badge = scheduleBadge();
  const mark = badge.running
    ? '<i class="calm-dot rail-sch-live" title="A routine run is working" aria-hidden="true"></i>'
    : badge.needs
      ? '<span class="rail-sch-dot" title="A routine run needs you" aria-hidden="true"></span>'
      : '';
  // With Challengers, Skills or the Personal agent here, Routines is a row under Helpers, and Workflows has a row of its own (skills.js).
  if (typeof railKitHTML === 'function') return railKitHTML({ schedulesOn:on, mark });
  return `<div class="rail-item rail-schedules"><button type="button" class="rail-row ${on ? 'on' : ''}" data-act="open-schedules" ${on ? 'aria-current="page"' : ''} aria-label="Routines" title="Routines"><span class="pglyph rail-mark" style="--s:22px">${ic('schedule', 17)}</span><span class="rail-name">Routines</span>${mark}</button></div>`;
}

// ---------- The page: list on the left, one routine on the right ----------
function schedulesPageHTML(p, r) {
  if (!SCH.loaded && !SCH.loading && !SCH.error) void loadSchedules({ quiet:true });
  if (!SCH.loaded && SCH.error) {
    return `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('schedule', 20)}</span><h1>Routines</h1><p>${esc(SCH.error)}</p><button type="button" class="btn primary" data-act="sch-reload">Try again</button></div></div>`;
  }
  if (!SCH.loaded) return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading routines…</span></div></div>`;
  const list = scheduleSorted();
  if (!list.length) {
    return `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('schedule', 20)}</span><h1>No routines yet</h1><p>Save repeatable instructions as one-click manual routines or timed schedules. Each run opens as a normal Task.</p><button type="button" class="btn primary" data-act="new-schedule">${ic('plus', 14)}<span>New routine</span></button></div></div>`;
  }
  let sel = list.find(s => s.id === r.schedule) || list[0];
  if (r.schedule !== sel.id) { S.route = { ...S.route, schedule:sel.id }; if (typeof syncHash === 'function') syncHash(true); }
  return `<div class="sch-wrap">
    <div class="sch-list-pane">
      <div class="sch-list" role="list" aria-label="Routines">${list.map(s => scheduleRowHTML(s, sel.id)).join('')}</div>
    </div>
    <div class="sch-detail" id="schDetail">${scheduleDetailHTML(sel)}</div>
  </div>`;
}
function scheduleSorted() {
  return [...(SCH.list || [])].sort((a, b) => (Number(a.paused) - Number(b.paused)) || ((a.next || Number.MAX_SAFE_INTEGER) - (b.next || Number.MAX_SAFE_INTEGER)) || ((b.createdAt || 0) - (a.createdAt || 0)));
}
function scheduleRowHTML(s, selected) {
  const name = scheduleName(s), paused = Boolean(s.paused), latest = s.runs?.[0];
  const auto = !s.named;
  const mark = paused
    ? '<span class="sch-row-paused">Paused</span>'
    : s.active
      ? '<span class="calm-dot" role="img" aria-label="Running" title="Running"></span>'
      : s.ended
        ? '<span class="sch-row-ended">Finished</span>'
        : latest?.status === 'waiting'
          ? '<span class="rail-dot s-need" title="Needs you"></span>'
          : '';
  const quick = s.active ? 'Open active run' : 'Run now';
  return `<div class="sch-row-wrap" role="listitem">
    <button type="button" class="sch-row${s.id === selected ? ' on' : ''}${paused ? ' is-paused' : ''}" data-act="sch-select" data-sch="${esc(s.id)}" aria-current="${s.id === selected ? 'true' : 'false'}" title="${esc(name)}">
      <span class="sch-row-main"><span class="sch-row-title${auto ? ' is-auto' : ''}">${esc(name)}</span><span class="sch-row-sub"><span title="${esc(scheduleCadenceText(s))}">${esc(scheduleCadenceText(s))}</span> · <span title="${esc(scheduleProjectName(s.project))}">${esc(scheduleProjectName(s.project))}</span></span></span>
      <span class="sch-row-state">${mark}</span>
    </button>
    <button type="button" class="sch-quick-run" data-act="sch-run" data-sch="${esc(s.id)}" aria-label="${quick}" title="${quick}"${SCH.canRun ? '' : ' disabled'}>${s.active ? ic('right', 12) : ic('play', 11)}</button>
  </div>`;
}
function scheduleDetailHTML(s) {
  const name = scheduleName(s), auto = !s.named, paused = Boolean(s.paused), manual = scheduleIsManual(s);
  const active = s.active;
  const runButton = active
    ? `<button type="button" class="btn primary" data-act="sch-open-run" data-project="${esc(active.project)}" data-line="${esc(active.slug)}">${ic('play', 13)}<span>Open active run</span></button>`
    : `<button type="button" class="btn primary" data-act="sch-run" data-sch="${esc(s.id)}"${SCH.canRun ? '' : ' disabled'}>${ic('play', 13)}<span>Run now</span></button>`;
  const pauseButton = s.ended || manual ? '' : `<button type="button" class="btn" data-act="sch-pause" data-sch="${esc(s.id)}" data-paused="${paused}">${ic(paused ? 'play' : 'pause', 13)}<span>${paused ? 'Resume' : 'Pause'}</span></button>`;
  const trouble = s.skipped ? 'This month’s cap is used up.' : s.error ? s.error : '';
  return `<div class="sch-detail-inner">
    <div class="sch-head">
      <div class="sch-title-area"><h1 class="sch-title${auto ? ' is-auto' : ''}" title="${esc(name)}">${esc(name)}</h1>${auto ? '<p class="sch-title-hint">Named by the first run</p>' : ''}</div>
      <div class="sch-acts">${runButton}${pauseButton}<button type="button" class="btn" data-act="sch-edit" data-sch="${esc(s.id)}">${ic('pen', 13)}<span>Edit</span></button><button type="button" class="btn" data-act="sch-change" data-sch="${esc(s.id)}" title="Open a New task with this routine attached">${ic('spark', 13)}<span>Ask for changes</span></button><button type="button" class="btn sch-danger-text" data-act="sch-off" data-sch="${esc(s.id)}">Turn off</button></div>
    </div>
    <div class="sch-meta">${scheduleMetaHTML(s)}${trouble ? `<span class="sch-meta is-warn" title="${esc(trouble)}">${ic('hint', 13)}${esc(trouble)}</span>` : ''}</div>
    <section class="sch-card">
      <header class="sch-card-head"><span class="sch-card-label">Instructions</span></header>
      <div class="sch-card-body"><p class="sch-inst">${esc(s.instructions)}</p></div>
    </section>
    <section class="sch-card">
      <header class="sch-card-head"><span class="sch-card-label">Runs (${(s.runs || []).length})</span></header>
      ${(s.runs || []).length ? `<div class="sch-runs">${s.runs.map(scheduleRunRowHTML).join('')}</div>` : `<div class="sch-run-empty"><span>No runs yet.</span><button type="button" class="btn sm" data-act="sch-run" data-sch="${esc(s.id)}"${SCH.canRun ? '' : ' disabled'}>${ic('play', 11)}<span>Run now</span></button></div>`}
    </section>
  </div>`;
}
function scheduleMetaHTML(s) {
  const cadence = scheduleCadenceText(s), next = scheduleNextWords(s);
  const paused = Boolean(s.paused);
  const agent = schedulePresetName(s) || 'Default agent';
  const created = s.createdBy;
  return [
    `<span class="sch-meta-pill${paused ? ' is-paused' : ''}">${ic('schedule', 13)}<strong>${esc(cadence)}</strong>${next ? `<span title="${esc(next)}"> · ${esc(next)}</span>` : ''}</span>`,
    `<span class="sch-meta-pill">${esc(scheduleProjectName(s.project))}</span>`,
    `<span class="sch-meta-pill">${esc(agent)}</span>`,
    s.browser ? `<span class="sch-meta-pill">${ic('liveBrowser', 13)}Embedded browser</span>` : '',
    s.mode === 'continue' ? '<span class="sch-meta-pill">Continue one Task</span>' : '',
    created ? `<button type="button" class="sch-meta-pill is-link" data-act="sch-open-run" data-project="${esc(created.project)}" data-line="${esc(created.slug)}" title="${esc(created.title || created.slug)}">${esc(`Created in ${created.title || created.slug}`)} →</button>` : '',
  ].filter(Boolean).join('');
}
function scheduleRunRowHTML(run) {
  const gone = run.status === 'gone';
  const title = run.title || `Run #${run.n}`;
  const time = run.at ? scheduleWhenWords(run.at) : '';
  const note = [run.n ? `#${run.n}` : '', time, run.trigger === 'manual' ? 'Manual' : ''].filter(Boolean).map(piece => `<span>${esc(piece)}</span>`).join('<i aria-hidden="true"> · </i>');
  return `<button type="button" class="sch-run${gone ? ' is-gone' : ''}" data-act="sch-open-run" data-project="${esc(run.project)}" data-line="${esc(run.slug)}"${gone ? ' disabled' : ''} title="${esc(gone ? 'This run’s Task is gone' : title)}">
    <span class="sch-run-mark">${run.status === 'working' ? '<span class="spin"></span>' : `<span class="sch-dot ${esc(scheduleRunTag(run.status))}"></span>`}</span>
    <span class="sch-run-main"><span class="sch-run-title">${esc(title)}</span><span class="sch-run-note">${note}</span></span>
    <span class="sch-tag ${esc(scheduleRunTag(run.status))}">${esc(scheduleRunWord(run.status))}</span>
  </button>`;
}

// The list is read when the page or a popover needs it; its quiet rail mark comes from /projects already.
async function loadSchedules({ quiet = false, force = false } = {}) {
  if (SCH.promise) return SCH.promise;
  if (!force && SCH.at && Date.now() - SCH.at < (SCH.loaded ? 1500 : 4000)) return SCH.list;
  SCH.loading = true;
  SCH.promise = (async () => {
    try {
      const answer = await api('/schedules');
      SCH.list = Array.isArray(answer?.schedules) ? answer.schedules : [];
      SCH.canRun = answer?.canRun !== false;
      SCH.loaded = true;
      SCH.at = Date.now();
      SCH.error = '';
      const sig = JSON.stringify(SCH.list);
      const changed = sig !== SCH.sig;
      SCH.sig = sig;
      if (changed) scheduleRepaint();
    } catch (error) {
      SCH.error = error.message;
      SCH.at = Date.now();
      if (!quiet && typeof toast === 'function') toast(error.message);
      scheduleRepaint();
    } finally {
      SCH.loading = false;
      SCH.promise = null;
    }
  })();
  await SCH.promise;
  paintSchedulePops();
  paintRoutineShortcuts();
  if (typeof renderRail === 'function') renderRail();
  return SCH.list;
}
function scheduleRepaint() {
  if (S.route?.view !== 'schedules' || typeof render !== 'function') return;
  setTimeout(() => {
    if (S.route?.view !== 'schedules') return;
    // A fresh list should not move the list or the schedule you were reading.
    const pane = typeof $ === 'function' ? $('.sch-list-pane') : null, detail = typeof $ === 'function' ? $('#schDetail') : null;
    const top = pane?.scrollTop || 0, detailTop = detail?.scrollTop || 0;
    render();
    const nextPane = typeof $ === 'function' ? $('.sch-list-pane') : null, nextDetail = typeof $ === 'function' ? $('#schDetail') : null;
    if (nextPane) nextPane.scrollTop = top;
    if (nextDetail) nextDetail.scrollTop = detailTop;
  }, 0);
}
function refreshSchedulesPage() {
  if (S.route?.view !== 'schedules' || SCH.loading) return;
  if (Date.now() - SCH.at < 6000) return;
  void loadSchedules({ quiet:true });
}
function upsertSchedule(schedule) {
  if (!schedule?.id) return;
  SCH.list ||= [];
  const at = SCH.list.findIndex(x => x.id === schedule.id);
  if (at >= 0) SCH.list[at] = schedule; else SCH.list.push(schedule);
  SCH.loaded = true;
  SCH.at = Date.now();
  SCH.sig = JSON.stringify(SCH.list);
}
function openSchedules(id) {
  closeSchedulePops();
  const route = { view:'schedules', ...(id ? { schedule:id } : {}) };
  // New line, Quick Start and an open Canvas draw over the route they opened from, so only a Schedules page actually on screen redraws in place.
  const canvasOn = typeof window !== 'undefined' && Boolean(window.PenEchoCanvasShell?.active);
  if (S.route?.view === 'schedules' && !S.newPage && !S.quickStart && !S.shelfPage && !canvasOn) {
    S.route = route;
    if (typeof syncHash === 'function') syncHash(true);
    if (typeof render === 'function') render();
    return;
  }
  go(route);
}
function selectSchedule(id) {
  if (!id || S.route?.view !== 'schedules') return;
  const pane = typeof $ === 'function' ? $('.sch-list-pane') : null, top = pane?.scrollTop || 0;
  S.route = { view:'schedules', schedule:id };
  if (typeof syncHash === 'function') syncHash(true);
  if (typeof render === 'function') render();
  const nextPane = typeof $ === 'function' ? $('.sch-list-pane') : null;
  if (nextPane) nextPane.scrollTop = top;
}
// Changing a schedule by talking about it: the New Line page opens with the schedule above the box,
// so the person only writes what should change, and its words leave a quote the agent can act on.
function scheduleChangeRef(s) {
  return { schedule:s.id, label:scheduleName(s), words:[scheduleCadenceText(s), s.projectName || scheduleProjectName(s.project)].filter(Boolean).join(' · ') };
}
function askScheduleChanges(id) {
  const schedule = scheduleById(id);
  if (!schedule) return;
  if (typeof comp === 'function') {
    const box = comp('quick-start');
    box.refers = (box.refers || []).filter(ref => !ref.schedule);
    box.refers.push(scheduleChangeRef(schedule));
    if (typeof rememberBoxes === 'function') rememberBoxes();
  }
  if (typeof openQuickStart === 'function') {
    const projectId = schedule.project && schedule.project !== 'quick-lines' ? schedule.project : '';
    void openQuickStart({ projectId, noProject:!projectId });
  }
}
function openRun(run) {
  if (!run?.slug) return;
  const id = scheduleProjectId(run.project || '');
  if (!id) return;
  if (id === S.cur) { go({ view:'line', line:run.slug }); return; }
  if (typeof switchProject === 'function') void switchProject(id, { route:{ view:'line', line:run.slug } });
}
// What a paused or renamed schedule changes on any of its run Lines that are already on the page.
function applyScheduleToLines(schedule, changes = {}) {
  const p = project();
  if (!p) return;
  for (const l of allLines(p)) {
    if (l.schedule?.id !== schedule?.id) continue;
    Object.assign(l.schedule, changes, schedule ? { name:schedule.name || schedule.shown || l.schedule.name, label:schedule.label || l.schedule.label, paused:Boolean(schedule.paused) } : {});
    if (schedule) l.schedule.name = schedule.name || schedule.shown || l.schedule.name;
  }
  for (const l of allLines(p)) for (const made of l.schedulesMade || []) {
    if (made.id !== schedule?.id) continue;
    if (schedule) { made.name = schedule.name || ''; made.shown = schedule.shown || made.shown; made.label = schedule.label || made.label; made.paused = Boolean(schedule.paused); }
    else if (changes.off) made.paused = true;
  }
}
function scheduleChanged(schedule) {
  if (schedule) upsertSchedule(schedule);
  applyScheduleToLines(schedule || null);
  paintRoutineShortcuts();
  if (S.route?.view === 'line' && typeof refreshLine === 'function') refreshLine();
  if (S.route?.view === 'schedules') scheduleRepaint();
  if (typeof renderRail === 'function') renderRail();
}
async function toggleSchedulePause(id, currentlyPaused, el = null) {
  if (!id || SCH.busy) return;
  SCH.busy = true;
  if (el) el.disabled = true;
  try {
    const answer = await api(`/schedules/${encodeURIComponent(id)}`, { method:'PATCH', body:{ paused:!currentlyPaused } });
    const saved = answer?.schedule || scheduleById(id);
    if (saved) { upsertSchedule(saved); applyScheduleToLines(saved, { paused:Boolean(saved.paused) }); }
    else applyScheduleToLines({ id }, { paused:!currentlyPaused });
    closeSchedulePops();
    scheduleChanged(saved || null);
  } catch (error) {
    if (typeof toast === 'function') toast(error.message);
  } finally {
    SCH.busy = false;
    if (el?.isConnected) el.disabled = false;
  }
}
async function runScheduleNow(id, el = null) {
  const known = scheduleById(id);
  if (known?.active) { closeSchedulePops(); openRun(known.active); return; }
  if (!id || SCH.runBusy) return;
  SCH.runBusy = true;
  if (el) el.disabled = true;
  try {
    const answer = await api(`/schedules/${encodeURIComponent(id)}/run`, { method:'POST' });
    if (answer?.schedule) upsertSchedule(answer.schedule);
    closeSchedulePops();
    if (answer?.run) openRun(answer.run);
    else await loadSchedules({ quiet:true, force:true });
  } catch (error) {
    if (error.status === 409 && error.data?.run) { closeSchedulePops(); openRun(error.data.run); }
    else if (typeof toast === 'function') toast(error.message);
  } finally {
    SCH.runBusy = false;
    if (el?.isConnected) el.disabled = false;
  }
}
function turnOffSchedule(id, name = '') {
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog sch-confirm';
  dialog.setAttribute('aria-labelledby', 'schOffTitle');
  dialog.innerHTML = `<form><h2 id="schOffTitle">Turn off this routine?</h2>${name ? `<p><strong>${esc(name)}</strong></p>` : ''}<p>It will not run again. Its Tasks stay where they are.</p><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">Turn off</button></footer></form>`;
  document.body.append(dialog);
  const form = $('form', dialog), error = $('.command-error', dialog);
  dialog.addEventListener('close', () => dialog.remove());
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  form.onsubmit = async e => {
    e.preventDefault();
    const buttons = $$('button', dialog);
    buttons.forEach(b => { b.disabled = true; });
    try {
      await api(`/schedules/${encodeURIComponent(id)}`, { method:'DELETE' });
      SCH.list = (SCH.list || []).filter(s => s.id !== id);
      SCH.at = Date.now();
      SCH.sig = JSON.stringify(SCH.list);
      const p = project();
      if (p) for (const l of allLines(p)) {
        if (l.schedule?.id === id) { l.schedule.off = true; l.schedule.paused = true; }
        if (Array.isArray(l.schedulesMade)) l.schedulesMade = l.schedulesMade.filter(made => made.id !== id);
      }
      dialog.close();
      paintRoutineShortcuts();
      if (S.route?.view === 'schedules') {
        const next = scheduleSorted()[0];
        S.route = { view:'schedules', ...(next ? { schedule:next.id } : {}) };
        if (typeof syncHash === 'function') syncHash(true);
        if (typeof render === 'function') render();
      } else if (S.route?.view === 'line' && typeof refreshLine === 'function') refreshLine();
      if (typeof renderRail === 'function') renderRail();
    } catch (failure) {
      buttons.forEach(b => { b.disabled = false; });
      error.hidden = false; error.textContent = failure.message;
    }
  };
  dialog.showModal();
}

// ---------- The New/Edit sheet ----------
// What was typed in a New schedule sheet stays in this browser until the schedule is created, so closing the sheet loses nothing.
const SCH_DRAFT_KEY = 'penecho.lines.scheduleDraft';
function scheduleSavedDraft() {
  try { const saved = JSON.parse(localStorage.getItem(SCH_DRAFT_KEY) || 'null'); return saved && typeof saved === 'object' ? saved : {}; } catch { return {}; }
}
function keepScheduleDraft(draft) {
  if (draft.editingId) return;
  try {
    if (draft.instructions.trim() || draft.name.trim()) localStorage.setItem(SCH_DRAFT_KEY, JSON.stringify({ instructions:draft.instructions, name:draft.name }));
    else localStorage.removeItem(SCH_DRAFT_KEY);
  } catch { /* Keep in memory if storage is unavailable. */ }
}
function forgetScheduleDraft() {
  try { localStorage.removeItem(SCH_DRAFT_KEY); } catch { /* Nothing kept. */ }
}
function scheduleSheetDraft(prefill = {}) {
  const existing = prefill.schedule || (prefill.id ? scheduleById(prefill.id) : null);
  const when = existing?.when || null;
  const cadence = prefill.cadence || when?.every || 'manual';
  const project = prefill.projectId || existing?.project || (scheduleSelectableProjects().some(p => p.id === S.cur) ? S.cur : 'quick-lines');
  const saved = existing || prefill.instructions != null ? {} : scheduleSavedDraft();
  return {
    editingId: existing?.id || '',
    originalProject: existing?.project || prefill.projectId || '',
    instructions: prefill.instructions ?? existing?.instructions ?? String(saved.instructions || ''),
    name: prefill.name ?? existing?.name ?? String(saved.name || ''),
    cadence,
    hourMinute: when?.every === 'hour' ? Number(when.minute) || 0 : 0,
    time: when?.time || '09:00',
    days: when?.every === 'weekly' ? [...(when.days || [])] : [1],
    interval: when?.every === 'interval' ? Number(when.minutes) || 60 : 60,
    onceAt: when?.every === 'once' ? when.at : scheduleDefaultOnce(),
    project: project || 'quick-lines',
    preset: existing?.preset || '',
    browser: Boolean(existing?.browser),
    mode: prefill.mode || existing?.mode || 'new',
    line: prefill.lineSlug || existing?.line || '',
    notify: existing?.notify || 'all',
    paused: Boolean(existing?.paused),
  };
}
function scheduleDefaultOnce() {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
  return `${d.getFullYear()}-${SCH_PAD(d.getMonth() + 1)}-${SCH_PAD(d.getDate())}T${SCH_PAD(d.getHours())}:${SCH_PAD(d.getMinutes())}`;
}
function scheduleSelectableProjects() {
  return S.projects.filter(p => !p.archived && !p.myCanvases && !p.quickLines && !p.missing);
}
function openScheduleSheet(prefill = {}) {
  closeSchedulePops();
  document.querySelector('dialog.sch-sheet')?.close();
  const draft = scheduleSheetDraft(prefill);
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog sch-sheet';
  dialog.setAttribute('aria-labelledby', 'schSheetTitle');
  dialog.innerHTML = scheduleSheetHTML(draft);
  document.body.append(dialog);
  bindScheduleSheet(dialog, draft);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
  const first = $('#schInstructions', dialog);
  if (first) setTimeout(() => first.focus(), 0);
}
function scheduleSheetHTML(draft) {
  const desktop = typeof window !== 'undefined' && Boolean(window.penechoDesktop);
  const projects = scheduleSelectableProjects();
  const known = projects.some(p => p.id === draft.project);
  const projectOptions = `<option value="quick-lines"${draft.project === 'quick-lines' ? ' selected' : ''}>No project → Quick Tasks</option>${projects.map(p => `<option value="${esc(p.id)}"${p.id === draft.project ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}${!known && draft.project !== 'quick-lines' ? `<option value="${esc(draft.project)}" selected>${esc(scheduleProjectName(draft.project))}</option>` : ''}`;
  const presets = typeof runPresets === 'function' ? runPresets() : [];
  const knownPreset = presets.some(x => x.id === draft.preset);
  const agentOptions = `<option value="">Default agent</option>${presets.map(x => `<option value="${esc(x.id)}"${x.id === draft.preset ? ' selected' : ''}>${esc(typeof presetTitle === 'function' ? presetTitle(x) : x.name)}</option>`).join('')}${draft.preset && !knownPreset ? `<option value="${esc(draft.preset)}" selected>${esc(schedulePresetName({ preset:draft.preset }))}</option>` : ''}`;
  return `<form>
    <h2 id="schSheetTitle">${draft.editingId ? 'Edit routine' : 'New routine'}</h2>
    <div class="sch-sheet-inst"><textarea id="schInstructions" name="instructions" aria-required="true" aria-label="Instructions" placeholder="What should PenEcho do each time?">${esc(draft.instructions)}</textarea></div>
    <div class="sch-sheet-name"><input id="schName" name="name" type="text" value="${esc(draft.name)}" placeholder="Named by the first run" aria-label="Name"></div>
    <div class="sch-sheet-group">
      <div class="sch-sheet-row"><label for="schCadence">Trigger</label><select id="schCadence" name="cadence">${[['manual', 'Manual (on-demand)'], ['hour', 'Every hour'], ['day', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['interval', 'Custom interval'], ['once', 'Once']].map(([value, label]) => `<option value="${value}"${draft.cadence === value ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
      <div id="schCadenceExtra">${scheduleCadenceFieldsHTML(draft)}</div>
    </div>
    <div class="sch-sheet-group">
      <div class="sch-sheet-row"><label for="schProject">Project</label><select id="schProject" name="project">${projectOptions}</select></div>
      <div class="sch-sheet-row"><label for="schAgent">Agent</label><select id="schAgent" name="preset">${agentOptions}</select></div>
      ${desktop ? `<div class="sch-sheet-row"><span class="sch-sheet-label" id="schBrowserLabel">Allow embedded browser</span><button type="button" class="sch-switch" role="switch" aria-checked="${Boolean(draft.browser)}" aria-labelledby="schBrowserLabel" data-browser></button></div>` : ''}
    </div>
    <div class="sch-sheet-group">
      <div class="sch-sheet-row"><span class="sch-sheet-label">Run mode</span><span class="seg" role="group" aria-label="Run mode"><button type="button" data-mode="new" aria-pressed="${draft.mode !== 'continue'}">New Task each run</button><button type="button" data-mode="continue" aria-pressed="${draft.mode === 'continue'}">Continue one Task</button></span></div>
      <div class="sch-sheet-row"><label for="schNotify">Notifications</label><select id="schNotify" name="notify">${[['all', 'Finishes or needs me'], ['needs', 'Needs me only'], ['quiet', 'Quiet']].map(([value, label]) => `<option value="${value}"${draft.notify === value ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
    </div>
    <p class="command-error" role="alert" hidden></p>
    <footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">${draft.editingId ? 'Save changes' : 'Create routine'}</button></footer>
  </form>`;
}
function scheduleCadenceFieldsHTML(draft) {
  if (draft.cadence === 'manual') return '';
  if (draft.cadence === 'hour') return `<div class="sch-sheet-row"><label for="schHourMinute">Minute</label><input id="schHourMinute" name="hourMinute" type="number" min="0" max="59" step="1" value="${Number(draft.hourMinute) || 0}" aria-label="Minute past the hour"></div>`;
  if (draft.cadence === 'interval') return `<div class="sch-sheet-row"><label for="schInterval">Every</label><span class="sch-interval"><input id="schInterval" name="interval" type="number" min="5" step="1" value="${Number(draft.interval) || 60}" aria-label="Minutes between runs"><span>minutes</span></span></div>`;
  if (draft.cadence === 'once') return `<div class="sch-sheet-row"><label for="schOnce">Date and time</label><input id="schOnce" name="onceAt" type="datetime-local" value="${esc(draft.onceAt)}"></div>`;
  const days = draft.cadence === 'weekly' ? `<div class="sch-days" role="group" aria-label="Days of the week">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" class="sch-day" data-day="${d}" aria-pressed="${(draft.days || []).includes(d)}">${SCH_DAYS[d]}</button>`).join('')}</div>` : '';
  return `<div class="sch-sheet-row"><label for="schTime">Runs at</label><input id="schTime" name="time" type="time" value="${esc(draft.time || '09:00')}"></div>${days}`;
}
function bindScheduleSheet(dialog, draft) {
  const form = $('form', dialog), error = $('.command-error', dialog), extra = $('#schCadenceExtra', dialog);
  const instructions = $('#schInstructions', dialog), name = $('#schName', dialog);
  instructions.oninput = () => { draft.instructions = instructions.value; keepScheduleDraft(draft); };
  name.oninput = () => { draft.name = name.value; keepScheduleDraft(draft); };
  const showError = text => { error.hidden = !text; error.textContent = text || ''; };
  const cadence = $('#schCadence', dialog);
  cadence.onchange = () => { draft.cadence = cadence.value; extra.innerHTML = scheduleCadenceFieldsHTML(draft); bindCadence(); showError(''); };
  function bindCadence() {
    extra.onclick = e => {
      const day = e.target.closest?.('[data-day]');
      if (!day) return;
      const value = Number(day.dataset.day), list = new Set(draft.days || []);
      if (list.has(value)) list.delete(value); else list.add(value);
      draft.days = [...list].sort((a, b) => a - b);
      for (const pill of $$('[data-day]', extra)) pill.setAttribute('aria-pressed', String(draft.days.includes(Number(pill.dataset.day))));
    };
    extra.oninput = e => {
      const field = e.target;
      if (field.name === 'hourMinute') draft.hourMinute = Number(field.value) || 0;
      else if (field.name === 'time') draft.time = field.value;
      else if (field.name === 'interval') draft.interval = Number(field.value) || 0;
      else if (field.name === 'onceAt') draft.onceAt = field.value;
    };
  }
  bindCadence();
  $('#schProject', dialog).onchange = e => { draft.project = e.target.value; };
  $('#schAgent', dialog).onchange = e => { draft.preset = e.target.value; };
  $('#schNotify', dialog).onchange = e => { draft.notify = e.target.value; };
  $('[data-browser]', dialog)?.addEventListener('click', e => {
    draft.browser = !draft.browser;
    e.currentTarget.setAttribute('aria-checked', String(draft.browser));
  });
  for (const button of $$('[data-mode]', dialog)) button.onclick = () => {
    draft.mode = button.dataset.mode === 'continue' ? 'continue' : 'new';
    for (const other of $$('[data-mode]', dialog)) other.setAttribute('aria-pressed', String(other === button));
  };
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  form.onsubmit = async e => {
    e.preventDefault();
    showError('');
    draft.instructions = instructions.value;
    draft.name = name.value;
    const text = draft.instructions.trim();
    if (!text) { showError('Add instructions first.'); instructions.focus(); return; }
    if (draft.cadence === 'weekly' && !(draft.days || []).length) { showError('Pick at least one day.'); return; }
    if (draft.cadence === 'interval' && (!Number.isFinite(Number(draft.interval)) || Number(draft.interval) < 5)) { showError('An interval is 5 minutes or more.'); return; }
    const onceAt = draft.cadence === 'once' ? scheduleLocalTime(draft.onceAt) : 0;
    if (draft.cadence === 'once' && !onceAt) { showError('Pick a date and time.'); return; }
    if (draft.cadence === 'once' && onceAt <= Date.now()) { showError('Pick a time in the future.'); return; }
    const when = scheduleWhenFromDraft(draft);
    if (!when) { showError('Pick when it runs.'); return; }
    const payload = {
      instructions:text, name:draft.name.trim(), when, project:draft.project, preset:draft.preset, browser:Boolean(draft.browser),
      mode:draft.mode === 'continue' ? 'continue' : 'new',
      line:draft.mode === 'continue' && draft.project === draft.originalProject ? draft.line || '' : '',
      notify:draft.notify,
    };
    const buttons = $$('button', dialog);
    buttons.forEach(b => { b.disabled = true; });
    try {
      const answer = await api(draft.editingId ? `/schedules/${encodeURIComponent(draft.editingId)}` : '/schedules', { method:draft.editingId ? 'PATCH' : 'POST', body:payload });
      const saved = answer?.schedule || null;
      if (!draft.editingId) forgetScheduleDraft();
      dialog.close();
      if (saved) upsertSchedule(saved); else await loadSchedules({ quiet:true, force:true });
      scheduleChanged(saved);
      openSchedules(saved?.id || draft.editingId);
    } catch (failure) {
      buttons.forEach(b => { b.disabled = false; });
      showError(failure.message);
    }
  };
}
function scheduleWhenFromDraft(draft) {
  if (draft.cadence === 'manual') return { every:'manual' };
  if (draft.cadence === 'hour') return { every:'hour', minute:Math.max(0, Math.min(59, Number(draft.hourMinute) || 0)) };
  if (draft.cadence === 'day' || draft.cadence === 'weekdays') return { every:draft.cadence, time:draft.time || '09:00' };
  if (draft.cadence === 'weekly') return { every:'weekly', days:[...(draft.days || [])].sort((a, b) => a - b), time:draft.time || '09:00' };
  if (draft.cadence === 'interval') { const minutes = Math.round(Number(draft.interval)); return Number.isFinite(minutes) && minutes >= 5 ? { every:'interval', minutes } : null; }
  if (draft.cadence === 'once') return scheduleLocalTime(draft.onceAt) ? { every:'once', at:draft.onceAt } : null;
  return null;
}

// ---------- A run Line: the pill, its popover, and the quiet origin above the first Ask ----------
const scheduleLineSummary = () => {
  const p = project();
  if (!p || S.route?.view !== 'line') return null;
  return allLines(p).find(l => l.id === S.route.line) || null;
};
function schedulePillHTML(p, l) {
  const s = l.schedule;
  if (!s || l.archived || l.closed) return '';
  const label = s.label || 'Routine';
  const name = s.name || 'Routine';
  const title = label;
  if (s.off) return `<span class="lp-sch-mark is-off" title="Turned off">${ic('schedule', 13)}</span>`;
  const paused = Boolean(s.paused), manual = scheduleIsManual(s);
  return `<span class="lp-sch-wrap">
    <button type="button" class="lp-sch-pill${paused ? ' is-paused' : ''}" data-act="line-schedule-pop" data-sch="${esc(s.id)}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${name} · ${label}`)}" title="${esc(title)}">${ic('schedule', 13)}<span>${esc(label)}</span></button>
    <div class="lp-sch-pop" role="dialog" aria-label="Routine controls" hidden>
      <div class="lp-sch-pop-head"><div class="lp-sch-pop-title" data-sch-pop-title>${esc(name)}</div><div class="lp-sch-pop-sub" data-sch-pop-sub>${schedulePopSubHTML(s, s)}</div></div>
      <div class="lp-sch-pop-acts">${manual ? '' : `<button type="button" class="btn sm" data-act="sch-pause" data-sch="${esc(s.id)}" data-paused="${paused}"><span>${paused ? 'Resume' : 'Pause'}</span></button>`}<button type="button" class="btn sm" data-act="sch-run" data-sch="${esc(s.id)}"><span>Run now</span></button><button type="button" class="btn sm" data-act="sch-off" data-sch="${esc(s.id)}"><span>Turn off</span></button><button type="button" class="btn sm" data-act="sch-open" data-sch="${esc(s.id)}"><span>Open routine</span>${ic('right', 13)}</button></div>
    </div>
  </span>`;
}
function schedulePopSubHTML(schedule, lineSchedule = null) {
  const paused = schedule ? Boolean(schedule.paused) : Boolean(lineSchedule?.paused);
  if (paused) return '<span>Paused</span>';
  if (schedule?.ended) return '<span>Finished</span>';
  const nextMs = typeof schedule?.next === 'number' ? schedule.next : (lineSchedule?.nextRun || (typeof lineSchedule?.next === 'number' ? lineSchedule.next : 0));
  if (nextMs) return `<span>Next</span> <span>${esc(scheduleWhenWords(nextMs))}</span>`;
  return `<span>${esc(schedule?.label || lineSchedule?.label || '')}</span>`;
}
function closeSchedulePops() {
  for (const pop of $$('.lp-sch-pop')) {
    if (pop.hidden) continue;
    pop.hidden = true;
    pop.closest('.lp-sch-wrap')?.querySelector('.lp-sch-pill')?.setAttribute('aria-expanded', 'false');
  }
}
function paintSchedulePops() {
  for (const pop of $$('.lp-sch-pop')) {
    const wrap = pop.closest('.lp-sch-wrap'), pill = wrap?.querySelector('.lp-sch-pill'), id = pill?.dataset.sch;
    const schedule = id ? scheduleById(id) : null, lineSchedule = scheduleLineSummary()?.schedule || null;
    const title = pop.querySelector('[data-sch-pop-title]'), sub = pop.querySelector('[data-sch-pop-sub]'), pause = pop.querySelector('[data-act="sch-pause"]');
    if (schedule && title) title.textContent = schedule.name || 'Routine';
    if (sub) sub.innerHTML = schedulePopSubHTML(schedule, lineSchedule);
    if (pause && schedule) {
      pause.hidden = scheduleIsManual(schedule);
      pause.dataset.paused = String(Boolean(schedule.paused));
      const span = pause.querySelector('span'); if (span) span.textContent = schedule.paused ? 'Resume' : 'Pause';
    }
  }
}
function scheduleOriginBodyHTML(p, l) {
  const s = l.schedule;
  if (!s) return '';
  const manual = s.trigger === 'manual';
  const name = s.name || 'Schedule';
  const when = scheduleWhenOfLine(l);
  const jump = s.prev || s.next ? `<span class="lp-sch-origin-jump">${s.prev ? `<button type="button" class="lp-sch-origin-link" data-act="sch-open-run" data-project="${esc(s.prev.project)}" data-line="${esc(s.prev.slug)}" aria-label="Previous run" title="Previous run">${ic('left', 12)}<span>Previous</span></button>` : ''}${s.next ? `<button type="button" class="lp-sch-origin-link" data-act="sch-open-run" data-project="${esc(s.next.project)}" data-line="${esc(s.next.slug)}" aria-label="Next run" title="Next run"><span>Next</span>${ic('right', 12)}</button>` : ''}</span>` : '';
  const cue = manual ? '<span>Manual run</span>' : `<span>Triggered by</span> <strong>${esc(name)}</strong>`;
  return `<span class="lp-sch-origin-cue">${ic('schedule', 12)}<span>${cue}${when ? ' <span>·</span> <span>' + esc(when) + '</span>' : ''}</span></span>${jump}`;
}
function scheduleWhenOfLine(l) {
  const raw = l.ask?.when || l.createdAt || '';
  if (typeof raw === 'number') return scheduleWhenWords(raw);
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(raw || ''));
  if (m) return scheduleWhenWords(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime());
  return String(raw || '').trim();
}
function scheduleOriginHTML(p, l) {
  const body = scheduleOriginBodyHTML(p, l);
  return body ? `<div class="lp-sch-origin" id="lpSchOrigin" data-h="${esc(body)}">${body}</div>` : '';
}
function syncScheduleOrigin(p, l) {
  const thread = typeof document !== 'undefined' ? document.getElementById('lpThread') : null;
  if (!thread) return;
  const body = scheduleOriginBodyHTML(p, l), current = document.getElementById('lpSchOrigin');
  if (!body) { current?.remove(); return; }
  if (!current) { thread.insertAdjacentHTML('afterbegin', `<div class="lp-sch-origin" id="lpSchOrigin" data-h="${esc(body)}">${body}</div>`); return; }
  if (current.dataset.h === body) return;
  const holder = document.createElement('div');
  holder.innerHTML = `<div class="lp-sch-origin" id="lpSchOrigin" data-h="${esc(body)}">${body}</div>`;
  current.replaceWith(holder.firstElementChild);
}
function schedulesMadeHTML(l, step) {
  const made = (l.schedulesMade || []).filter(x => x.step === step);
  if (!made.length) return '';
  return `<div class="lp-sch-made-list">${made.map(x => {
    const manual = scheduleIsManual(x);
    const primaryAct = manual
      ? `<button type="button" class="btn sm" data-act="sch-run" data-sch="${esc(x.id)}">${ic('play', 11)}<span>Run now</span></button>`
      : `<button type="button" class="btn sm" data-act="sch-pause" data-sch="${esc(x.id)}" data-paused="${Boolean(x.paused)}"><span>${x.paused ? 'Resume' : 'Pause'}</span></button>`;
    return `<div class="lp-sch-made">
    <span class="lp-sch-made-ic">${ic('schedule', 16)}</span>
    <div class="lp-sch-made-text"><div class="lp-sch-made-title${x.name ? '' : ' is-auto'}" title="${esc(x.shown || x.name)}">${esc(x.shown || x.name || 'Routine')}</div><div class="lp-sch-made-sub" title="${esc(`${x.label || ''} · ${scheduleProjectName(x.project)}${x.paused && !manual ? ' · Paused' : ''}`)}"><span>${esc(x.label || '')}</span> · <span>${esc(scheduleProjectName(x.project))}</span>${x.paused && !manual ? ' · <span>Paused</span>' : ''}</div></div>
    <div class="lp-sch-made-acts">${primaryAct}<button type="button" class="btn sm primary" data-act="sch-made-open" data-sch="${esc(x.id)}"><span>Open</span></button></div>
  </div>`;
  }).join('')}</div>`;
}

// ---------- Create routine from Task (one-click prompt) ----------
function routineTargetForLine(l) {
  if (!l) return null;
  if (l.schedule && !l.schedule.off && l.schedule.id) {
    return { id:l.schedule.id, name:l.schedule.name || 'Routine', label:l.schedule.label || '' };
  }
  const made = Array.isArray(l.schedulesMade) ? l.schedulesMade : [];
  if (made.length) {
    const last = made[made.length - 1];
    if (last?.id) return { id:last.id, name:last.name || last.shown || 'Routine', label:last.label || '' };
  }
  return null;
}
function canSaveAsRoutine(p, l) {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || !S.thisComputer) return false;
  if (!p || p.readOnly || !l || l.archived || l.closed || l.orchestratedBy) return false;
  if (typeof lineWorking === 'function' && lineWorking(l)) return false;
  if (l.workflow && (l.workflow.state === 'running' || l.workflow.state === 'waiting')) return false;
  return (l.stations || []).some(s => (typeof canReview === 'function' ? canReview(s) : Boolean(s && s.kind === 'work' && s.state === 'done')));
}
function saveAsRoutineButtonHTML(p, l, { cls = 'lt-btn-sec lt-routine-btn', iconSize = 13 } = {}) {
  if (!canSaveAsRoutine(p, l)) return '';
  const target = routineTargetForLine(l);
  const label = target ? 'Update routine from Task' : 'Create routine from Task';
  const title = target
    ? 'Draft a prompt in the box to update this Routine from this Task'
    : 'Draft a prompt in the box to create a reusable Routine from this Task';
  return `<button type="button" class="${cls}" data-act="save-as-routine" data-line="${esc(l.id)}" title="${esc(title)}">${ic('schedule', iconSize)}<span>${label}</span></button>`;
}
const ROUTINE_PROMPT_HEADS = [
  'Create a reusable Routine from this Task',
  'Update this Routine from this Task',
  'Save this Task as a reusable Routine',
  'Update this Routine with what this Task taught us',
  '从此任务创建一个可复用的例行任务',
  '根据此任务更新此例行任务',
  '将此任务保存为可复用的例行任务',
  '根据本次任务的经验更新此例行任务',
];
function routinePromptForLine(l, existingText = '') {
  const zh = typeof linesIsZh === 'function' && linesIsZh();
  const target = routineTargetForLine(l);
  const trimmed = String(existingText || '').trim();
  const alreadyPrompt = ROUTINE_PROMPT_HEADS.some(h => trimmed.startsWith(h));
  const extra = trimmed && !alreadyPrompt ? trimmed : '';
  if (zh) {
    if (target) {
      const label = target.label ? `（${target.label}）` : '';
      return {
        text: [
          '根据此任务更新此例行任务（保持通用性，完善有效的方法和检查步骤）。如果有关键细节不明确，先简短提问确认；否则直接更新。',
          `例行任务: ${target.name} (id ${target.id})`,
          `触发方式: 保持不变${label}`,
          '范围: 保持不变',
          `额外规则: ${extra || '无'}`,
        ].join('\n'),
        select: '保持不变',
      };
    }
    return {
      text: [
        '从此任务创建一个可复用的例行任务（去掉一次性细节，保留有效的方法和检查步骤）。如果有关键细节不明确，先简短提问确认；否则直接创建。',
        '触发方式: 手动（或改为定时，例如工作日 09:00）',
        '范围: 与本次任务相同（每次运行新建任务）',
        `额外规则: ${extra || '无'}`,
      ].join('\n'),
      select: '手动',
    };
  }
  if (target) {
    const label = target.label ? ` (${target.label})` : '';
    return {
      text: [
        'Update this Routine from this Task (keep it general, refine the method and checks that worked). Ask brief clarifying questions first if anything important is ambiguous; otherwise update it directly.',
        `Routine: ${target.name} (id ${target.id})`,
        `Trigger: Keep current${label}`,
        'Scope: Keep current',
        `Extra rules: ${extra || 'None'}`,
      ].join('\n'),
      select: 'Keep current',
    };
  }
  return {
    text: [
      'Create a reusable Routine from this Task (generalize one-off specifics, keep the method and checks that worked). Ask brief clarifying questions first if anything important is ambiguous; otherwise create it directly.',
      'Trigger: Manual (or set a schedule, e.g. weekdays 09:00)',
      'Scope: Same as this Task (fresh Task each run)',
      `Extra rules: ${extra || 'None'}`,
    ].join('\n'),
    select: 'Manual',
  };
}
function fillSaveAsRoutine(lineId) {
  const p = project();
  const l = p ? lineById(p, lineId || S.route?.line) : null;
  const form = $('.lp-dock .composer');
  const ta = form && $('.cmp-input', form);
  if (!l || !form || !ta) return;
  const key = form.dataset?.comp, c = key && typeof comp === 'function' ? comp(key) : null;
  const existing = String(c?.text || ta.value || '').trim();
  const alreadyPrompt = ROUTINE_PROMPT_HEADS.some(h => existing.startsWith(h));
  const built = routinePromptForLine(l, existing);
  if (!alreadyPrompt) {
    if (c) { c.text = built.text; delete c.caret; }
    ta.value = built.text;
    if (typeof syncComposer === 'function') syncComposer(form);
    if (typeof rememberBoxes === 'function') rememberBoxes();
  }
  form.scrollIntoView?.({ block:'nearest' });
  ta.focus?.();
  const val = ta.value || '';
  const idx = built.select ? val.indexOf(built.select) : -1;
  if (idx >= 0) {
    try { ta.setSelectionRange?.(idx, idx + built.select.length); } catch {}
  } else {
    try { ta.setSelectionRange?.(val.length, val.length); } catch {}
  }
  if (ta.dataset) ta.dataset.caretReady = '1';
  if (c && typeof saveComposerCaret === 'function') saveComposerCaret(ta, c);
}

// ---------- One-click Routine triggers on Project Home ----------
function projectActiveRoutines(projectId) {
  const target = projectId || 'quick-lines';
  return (SCH.list || [])
    .filter(s => s && !s.paused && !s.ended && s.project === target)
    .sort((a, b) => (Number(Boolean(b.active)) - Number(Boolean(a.active))) || ((b.lastRun || 0) - (a.lastRun || 0)) || ((b.createdAt || 0) - (a.createdAt || 0)));
}
function routineShortcutChipHTML(s) {
  const name = scheduleName(s);
  const manual = scheduleIsManual(s);
  const cadence = manual ? '' : scheduleCadenceText(s);
  const tip = s.active ? `Open active run · ${name}` : `Run routine · ${name}${cadence ? ` (${cadence})` : ''}`;
  return `<button type="button" class="rt-chip${s.active ? ' is-active' : ''}" data-act="sch-run" data-sch="${esc(s.id)}" title="${esc(tip)}"${SCH.canRun ? '' : ' disabled'}>${s.active ? '<span class="calm-dot" aria-hidden="true"></span>' : ic('play', 11)}<span class="rt-chip-name" data-no-i18n>${esc(name)}</span>${cadence ? `<span class="rt-chip-cadence">${esc(cadence)}</span>` : ''}</button>`;
}
function ensureRoutinesLoadedQuietly() {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || !S.thisComputer) return;
  if (SCH.loaded || SCH.loading || SCH.error) return;
  if (S.railSchedules && Number(S.railSchedules.count) === 0) return;
  void loadSchedules({ quiet:true });
}
function homeRoutinesHTML(p) {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || !S.thisComputer || !p || p.readOnly) return '';
  ensureRoutinesLoadedQuietly();
  if (!SCH.loaded) return '';
  const items = projectActiveRoutines(p.quickLines ? 'quick-lines' : p.id);
  if (!items.length) return '';
  const shown = items.slice(0, 8), more = items.length - shown.length;
  return `<section class="hm-routines" aria-label="Routines">
    <div class="hm-routines-head"><span class="hm-routines-label">${ic('schedule', 13)}<span>Routines</span></span><button type="button" class="hm-routines-all" data-act="open-schedules">${more > 0 ? `All ${items.length}` : 'Manage'}</button></div>
    <div class="rt-chips">${shown.map(routineShortcutChipHTML).join('')}</div>
  </section>`;
}
function paintRoutineShortcuts() {
  const hm = typeof $ === 'function' ? $('#hmRoutines') : null;
  if (hm) {
    const p = typeof project === 'function' ? project() : null;
    const html = p ? homeRoutinesHTML(p) : '';
    if (hm.dataset.h !== html) {
      hm.dataset.h = html;
      hm.innerHTML = html;
      if (html && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(hm);
    }
  }
}

// "Create routine from Task" and "New routine…" in a Task's menu.
function firstAskWords(l) {
  const ask = (l.stations || []).find(s => s.kind === 'ask' && !s.unsent);
  return String(typeof askOnly === 'function' ? askOnly(ask?.text || '') : ask?.text || '').trim().slice(0, 400);
}
function scheduleMenuItems(p, l, { inHeader = false } = {}) {
  if (!S.thisComputer || p.readOnly || l.archived) return [];
  const items = [];
  if (canSaveAsRoutine(p, l)) {
    const target = routineTargetForLine(l);
    items.push({
      label: target ? 'Update routine from Task' : 'Create routine from Task',
      note: target ? 'Refine using what worked here' : 'Reuse as a manual or timed routine',
      icon: 'schedule',
      cls: 'is-featured',
      fn: () => fillSaveAsRoutine(l.id),
    });
  }
  if (!inHeader) {
    items.push({ label:'New routine…', icon:'schedule', fn:() => openScheduleSheet({ projectId:p.id, instructions:firstAskWords(l), mode:'new', cadence:'manual', lineSlug:l.slug }) });
  }
  return items;
}

// ---------- Actions from the rail, the page, a card and the pill ----------
ACT['save-as-routine'] = el => fillSaveAsRoutine(el?.dataset?.line);
ACT['open-schedules'] = () => openSchedules(S.route?.view === 'schedules' ? S.route.schedule : undefined);
ACT['new-schedule'] = () => openScheduleSheet({ projectId:S.cur && scheduleSelectableProjects().some(p => p.id === S.cur) ? S.cur : 'quick-lines' });
ACT['sch-reload'] = () => { SCH.error = ''; void loadSchedules({ force:true }); };
ACT['sch-select'] = el => selectSchedule(el.dataset.sch);
ACT['sch-run'] = el => runScheduleNow(el.dataset.sch, el);
ACT['sch-pause'] = el => toggleSchedulePause(el.dataset.sch, el.dataset.paused === 'true', el);
ACT['sch-edit'] = el => {
  const schedule = scheduleById(el.dataset.sch);
  if (schedule) openScheduleSheet({ schedule });
};
ACT['sch-change'] = el => askScheduleChanges(el.dataset.sch);
ACT['sch-off'] = el => {
  const schedule = scheduleById(el.dataset.sch);
  turnOffSchedule(el.dataset.sch, schedule ? scheduleName(schedule) : '');
};
ACT['sch-open'] = el => openSchedules(el.dataset.sch);
ACT['sch-made-open'] = el => openSchedules(el.dataset.sch);
ACT['sch-open-run'] = el => openRun({ project:el.dataset.project, slug:el.dataset.line });
ACT['line-schedule-pop'] = el => {
  const wrap = el.closest('.lp-sch-wrap'), pop = wrap?.querySelector('.lp-sch-pop');
  if (!pop) return;
  const open = pop.hidden;
  closeSchedulePops();
  if (!open) return;
  pop.hidden = false;
  el.setAttribute('aria-expanded', 'true');
  paintSchedulePops();
  if (!SCH.loaded && !SCH.loading) void loadSchedules({ quiet:true });
};
document.addEventListener('click', e => {
  if (!e.target.closest?.('.lp-sch-wrap')) closeSchedulePops();
});
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  closeSchedulePops();
});
