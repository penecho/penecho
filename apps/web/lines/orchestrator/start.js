// Starting a job and handing it over.
// Start takes the job out of the box at once and shows it at the top of the list; sending it goes on behind (below).
function orchStart(goal = ORCH.draft.text, save = false) {
  const p = project(), chosen = orchChosen(), draft = ORCH.draft, make = draft.flags.make;
  const rawGoal = String(goal || '').trim();
  const slashWf = typeof parseSlashWorkflow === 'function'
    ? parseSlashWorkflow(rawGoal)
    : (() => {
        const m = rawGoal.match(/^\/goal(?:[\s\u00a0]+([\s\S]*))?$/i);
        return m ? { matched:true, workflow:'goal-loop', text:String(m[1] || '').trim() } : { matched:false, workflow:'', text:rawGoal };
      })();
  if (slashWf.matched && !slashWf.text && !draft.files.length) {
    if (typeof toast === 'function') toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWf.workflow) : 'Say what Goal Loop should achieve after /goal.');
    $('#orchGoal')?.focus();
    return;
  }
  const goalText = slashWf.matched ? slashWf.text : rawGoal;
  const words = goalText || ((make || slashWf.matched) && draft.files.length ? (make ? `Create ${makeWords(make)} from the attached material.` : 'See the attached material.') : '');
  if (!p || !chosen) return;
  if (!words) { $('#orchGoal')?.focus(); return; }
  const wfPickable = typeof workflowsPickable === 'function' ? workflowsPickable(null, draft) : (typeof WF !== 'undefined' && WF.rules ? WF.rules.enabled !== false : true);
  const wfOn = typeof WF !== 'undefined' && WF.rules ? WF.rules.enabled !== false : true;
  const workflow = slashWf.matched ? slashWf.workflow : (wfPickable && draft.flags.workflows !== false ? String(draft.flags.workflow || '').trim() : '');
  const workflows = slashWf.matched ? true : (typeof draft.flags.workflows === 'boolean' ? draft.flags.workflows : (workflow ? true : (typeof WF !== 'undefined' ? wfOn : undefined)));
  const attachBrowser = typeof window.isOrchestratorBrowserAttached === 'function' && window.isOrchestratorBrowserAttached(p);
  const job = { id:orchRequestId(), project:p.id, at:orchNextAt(), goal:words, preset:chosen.id, agent:chosen.agent || '', ...(chosen.computer ? { computer:chosen.computer } : {}),
    ...(make ? { make } : {}), ...(draft.flags.challengers?.length ? { challengers:[...draft.flags.challengers] } : {}), ...(draft.flags.skills?.length ? { skills:[...draft.flags.skills] } : {}), ...(typeof workflows === 'boolean' ? { workflows } : {}), ...(workflow ? { workflow } : {}), ...(attachBrowser ? { attachBrowser:true } : {}), save:Boolean(save), title:guessTitle(words, draft.files), files:[...draft.files], state:'sending' };
  // Kept before the box is emptied, and the box's own draft after: at no moment is the job in neither.
  job.stored = orchStore(job);
  ORCH_JOBS.push(job);
  takeBox(orchBoxKey());
  rememberBoxes();
  // A filter or a later page would hide the job just sent.
  Object.assign(orchSessionView, defaultOrchSessionView);
  const search = $('#orchSearch'); if (search) search.value = '';
  const sent = orchSend(job);
  orchPaintJobs(job);
  if (S.route.view === 'orchestrator') {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement || $('#orchBox')?.contains(active)) $('#orchGoal')?.focus({ preventScroll:true });
  }
  return sent;
}

// ---------- Jobs on their way ----------
// A job is kept in this browser until PenEcho has it, so a reload, a closed window or a PenEcho that is restarting never loses it.
// Its id is the request id: sent again, it finds the Line it already made instead of making another.
const ORCH_OUTBOX = 'penecho-orchestrator-outbox-v1:';
// A job found unsent later than this waits for Retry instead of starting by itself.
const ORCH_RESEND_MS = 30 * 60000, ORCH_WAITS = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000, 30000, 30000];
const ORCH_JOBS = [];
// Line → when its job was sent from this page: it keeps its place from then on, even before its first Work runs.
const orchFresh = new Map();
// Each job has a key of its own, so two windows never write over each other's.
function orchStored() {
  const list = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(ORCH_OUTBOX)) continue;
      try {
        const job = JSON.parse(localStorage.getItem(key));
        if (job?.id && job.project && Array.isArray(job.files)) list.push(job);
      } catch { /* Not one of these. */ }
    }
  } catch { /* A browser that keeps nothing. */ }
  return list.sort((a, b) => a.at - b.at);
}
const orchIsStored = job => orchStored().some(x => x.id === job.id);
function orchStore(job, keep = true) {
  try {
    if (!keep) { localStorage.removeItem(ORCH_OUTBOX + job.id); return false; }
    const { id, project:projectId, at, goal, preset, agent, computer, make, challengers, skills, workflows, workflow, attachBrowser, save, title, state, error } = job;
    localStorage.setItem(ORCH_OUTBOX + id, JSON.stringify({ id, project:projectId, at, goal, preset, agent, computer, make, challengers, skills, ...(typeof workflows === 'boolean' ? { workflows } : {}), ...(workflow ? { workflow } : {}), ...(attachBrowser ? { attachBrowser:true } : {}), save, title, state, error, files:job.files.map(({ blob, url, ...file }) => file) }));
  } catch { return false; }
  return orchIsStored(job);
}
// Later than every job shown, whatever the clocks of the computers they came from say.
const orchNextAt = () => Math.max(Date.now(), ...[...orchFresh.values(), ...ORCH_JOBS.map(j => j.at), ...(ORCH.data?.sessions || []).map(x => x.askedAt || 0)].map(at => at + 1));
const orchIsJob = (job, x) => Boolean((job.line && x.line === job.line) || (x.requestId && x.requestId === job.id));
function orchDropJob(job) {
  if (job.timer) { clearTimeout(job.timer); job.timer = 0; }
  const i = ORCH_JOBS.indexOf(job);
  if (i >= 0) ORCH_JOBS.splice(i, 1);
}
function orchPaintJobs(job) {
  if (S.route.view === 'orchestrator' && ORCH.project === job.project) orchPaintSessions();
}
async function orchReload(job) {
  const p = project();
  if (p?.id === job.project) await loadOrchestrator(p, true);
}
function orchSend(job) {
  if (job.run) return job.run;
  if (job.timer) { clearTimeout(job.timer); job.timer = 0; }
  Object.assign(job, { state:'sending', error:'' });
  // One window sends a job at a time.
  const alone = typeof navigator !== 'undefined' && navigator.locks?.request;
  return job.run = (alone ? navigator.locks.request(`penecho-orchestrator-${job.id}`, () => orchDeliver(job)) : orchDeliver(job)).finally(() => { job.run = null; });
}
const orchCutOff = () => Object.assign(new Error('PenEcho is not answering. Your job is safe. Trying again.'), { offline:true });
async function orchDeliver(job) {
  // Another window sent it, or it was discarded there.
  if (job.sentBefore && job.stored && !orchIsStored(job)) { orchDropJob(job); orchPaintJobs(job); await orchReload(job); return; }
  job.sentBefore = true;
  const p = { id:job.project };
  let r;
  try {
    const attachments = [];
    for (const file of job.files) {
      if (file.draftKey && !file.path && !file.blob) await restoreOrchFile(file);
      // The uploaded copy is kept with the job: sent again, it is the same request.
      if (!file.uploaded) {
        // A page being closed can cut an answer off after its first part: nothing was said about the file.
        const [saved] = await uploadFiles(p, [file]).catch(error => { throw error.name === 'TypeError' ? orchCutOff() : error; });
        file.uploaded = saved;
        if (job.stored) orchStore(job);
      }
      const { path, name, type } = file.uploaded;
      attachments.push({ path, name, type });
    }
    r = await api(`${pathFor(p.id)}/orchestrator${job.save ? '/save' : ''}`, { method:'POST', body:{ goal:job.goal, preset:job.preset, ...(job.computer ? { computer:job.computer } : {}), requestId:job.id, ...(job.make ? { make:job.make } : {}), ...(typeof challengersBody === 'function' ? challengersBody(job.challengers) : {}), ...(typeof skillsBody === 'function' ? skillsBody(job.skills) : {}), ...(typeof job.workflows === 'boolean' ? { workflows:job.workflows } : {}), ...(job.workflow ? { workflow:job.workflow } : {}), ...(job.attachBrowser ? { attachBrowser:true } : {}), ...(attachments.length ? { attachments } : {}) } });
    if (!r?.line) throw orchCutOff();
  } catch (error) { return orchNotSent(job, error); }
  orchArrived(job, r.line);
  if (r.browserAttached) window.onOrchestratorBrowserTransferred?.(p.id, r.line);
  orchPaintJobs(job);
  await orchReload(job);
  // Only surface a toast when a requested browser attachment failed.
  const autoKind = typeof orchWorkKindLabel === 'function' ? orchWorkKindLabel(r.auto?.kind) : '';
  const auto = r.auto?.agent ? ` · ${autoKind ? `${autoKind} job → ` : ''}${r.auto.agent}` : '';
  const withBrowser = Boolean(r.browserAttached);
  const missingBrowser = Boolean(job.attachBrowser && !withBrowser);
  if (missingBrowser) {
    const msg = job.save ? 'Task added for later, but the browser could not be attached.' : `Autopilot started, but the browser could not be attached.${auto}`;
    toast(msg, { label:'Open', fn:() => switchProject(p.id, { route:{ view:'line', line:r.line } }) });
  }
}
function orchArrived(job, line) {
  Object.assign(job, { line, state:'sent', sentAt:Date.now() });
  if (line) orchFresh.set(line, job.at);
  orchStore(job, false);
  for (const file of job.files) { releaseOrchPreview(file); forgetOrchFile(file); }
}
async function orchNotSent(job, error) {
  if (error.code === 'MISSING_UPLOAD') {
    const file = job.files.find(f => f.uploaded?.path === error.data?.current);
    if (file) {
      delete file.uploaded; if (file.blob) delete file.path;
      if (!file.again && (file.blob || file.draftKey)) { file.again = true; return orchDeliver(job); }
    }
  }
  // PenEcho restarting, or a network that comes and goes: tried again without asking.
  const passing = error.offline || error.status >= 500 || error.status === 408 || error.status === 429 || error.code === 'project_changed' || error.code === 'RUNTIME_BUSY';
  const wait = passing && typeof setTimeout === 'function' ? ORCH_WAITS[job.tries || 0] : 0;
  job.tries = (job.tries || 0) + 1;
  job.error = !HOSTED && error.status === 404 && !error.code ? 'Restart PenEcho to use the Orchestrator.' : error.message || 'This job was not sent.';
  if (wait) {
    job.state = 'waiting';
    job.timer = setTimeout(() => { job.timer = 0; orchSend(job); orchPaintJobs(job); }, wait);
    orchPaintJobs(job);
    return;
  }
  job.state = 'failed';
  if (job.stored) orchStore(job);
  // No page shows it on a computer (hosted.js ORCH_PAGE): it goes to New line instead.
  if (typeof orchPageHidden === 'function' && orchPageHidden()) { await orchHandOver(); return; }
  orchPaintJobs(job);
  await orchReload(job);   // Its Line may be there already: the list shows that instead.
  if (ORCH_JOBS.includes(job) || error.code !== 'CONFLICT') {
    const onOrch = S.route.view === 'orchestrator' && project()?.id === job.project;
    const action = !onOrch
      ? { label:'Open', fn:() => switchProject(job.project, { route:{ view:'orchestrator' } }) }
      : job.attachBrowser
        ? { label:'Retry', fn:() => orchSend(job) }
        : undefined;
    toast(job.error, action);
  }
}
// The server's list holds a job by its Line or its request id: from then on the list shows it.
function orchSettle(projectId, sessions = []) {
  for (const job of ORCH_JOBS.filter(j => j.project === projectId)) {
    const x = sessions.find(session => orchIsJob(job, session));
    if (x) {
      orchFresh.set(x.line, job.at);
      if (job.state === 'sending' || job.state === 'waiting') continue;
      if (job.state === 'failed' && job.attachBrowser && !x.browserAttached) continue;
      if (job.state === 'failed') orchArrived(job, x.line);
      orchDropJob(job);
    } else if (job.state === 'sent' && Date.now() - job.sentAt > 60000 && !lineById(project(projectId), job.line)) orchDropJob(job);
  }
}
// Jobs a closed page left behind.
function orchResume() {
  for (const saved of orchStored()) {
    if (ORCH_JOBS.some(j => j.id === saved.id) || (S.projects && !S.projects.some(p => p.id === saved.project))) continue;
    const job = { ...saved, stored:true, sentBefore:true };
    ORCH_JOBS.push(job);
    if (job.state !== 'failed' && Date.now() - job.at > ORCH_RESEND_MS) Object.assign(job, { state:'failed', error:'PenEcho closed before this job was sent.' });
    if (job.state !== 'failed') orchSend(job);
  }
}
// ---------- The page is hidden on a computer: what was written for it goes to New line ----------
// (hosted.js ORCH_PAGE.) A box left on the page, with its files, and a job that was not sent would otherwise sit where no page shows them.
// New line keeps what it held: only drafts for the same project merge into it (other projects stay intact until New line is free),
// every attachment is restored and New line is persisted before any source is cleared, and a note says where it went.
// Run once the page has started, when New line clears, and when a job fails.
function orchBoxSnapshot(box) {
  if (!box) return null;
  return {
    ...box,
    files:[...(box.files || [])],
    refers:[...(box.refers || [])],
    flags:{ ...(box.flags || {}), ...(box.flags?.challengers ? { challengers:[...box.flags.challengers] } : {}), ...(box.flags?.skills ? { skills:[...box.flags.skills] } : {}) },
    ...(box.caret ? { caret:{ ...box.caret } } : {}),
  };
}
function orchRestoreBox(key, snap) {
  if (snap) S.comp[key] = snap;
  else delete S.comp[key];
}
const orchBoxHasContent = c => Boolean(c && (c.text?.trim() || c.files?.length || c.refers?.length || c.flags?.make || c.flags?.challengers?.length || c.flags?.skills?.length));
let orchHandingOver = null;
function orchHandOver() {
  if (typeof orchPageHidden !== 'function' || !orchPageHidden() || typeof qsAbsorb !== 'function') return Promise.resolve(0);
  return orchHandingOver ||= orchHandOverNow().catch(() => 0).finally(() => { orchHandingOver = null; });
}
async function orchHandOverNow() {
  const qsKey = typeof QS_KEY === 'string' ? QS_KEY : 'quick-start';
  const boxCandidates = [];
  for (const [key, c] of Object.entries(S.comp)) {
    if (!key.startsWith('orch-') || c.sending || c.starting) continue;
    if (!orchBoxHasContent(c)) continue;
    boxCandidates.push({ key, c, project:c.project || '' });
  }
  const jobCandidates = [];
  for (const job of ORCH_JOBS.filter(j => j.state === 'failed')) {
    const sessions = await api(`${pathFor(job.project)}/orchestrator`).then(data => (Array.isArray(data?.sessions) ? data.sessions : null), () => null);
    if (!sessions) continue;   // PenEcho is not answering: the job stays kept, and is looked at again at the next start
    orchSettle(job.project, sessions);
    if (!ORCH_JOBS.includes(job)) continue;
    jobCandidates.push({ job, project:job.project || '' });
  }
  const allCandidates = [...boxCandidates, ...jobCandidates];
  if (!allCandidates.length) return 0;

  // Read New line's current state after async checks so anything typed meanwhile is respected.
  const existing = S.comp[qsKey];
  const qsHasExisting = orchBoxHasContent(existing);
  // If New line already holds a draft, only hand over drafts from that same project so projects are never mixed.
  const qsExistingProject = qsHasExisting
    ? (existing.project || (S.quickStart && typeof QS === 'object' ? QS.projectId : '') || '')
    : '';

  // Hand over one project at a time: same project if New line already has a draft; otherwise prefer open New line / current project / first waiting.
  let targetProject = '';
  if (qsHasExisting) {
    if (!qsExistingProject) return 0;
    targetProject = qsExistingProject;
  } else {
    const hasProj = id => Boolean(id && allCandidates.some(x => x.project === id));
    const qsOpenProj = S.quickStart && typeof QS === 'object' ? QS.projectId : '';
    targetProject = hasProj(qsOpenProj) ? qsOpenProj : hasProj(S.cur) ? S.cur : (allCandidates.find(x => x.project)?.project || '');
  }
  const matchingBoxes = boxCandidates.filter(x => x.project === targetProject);
  const matchingJobs = jobCandidates.filter(x => x.project === targetProject);
  if (!matchingBoxes.length && !matchingJobs.length) return 0;

  const persistBoxes = () => (typeof rememberBoxes === 'function' ? rememberBoxes() !== false : true);
  let movedCount = 0;

  // A box left on the page: restore all files first, then persist New line before accepting the move (rolling back both on storage failure).
  for (const { key, c, project:proj } of matchingBoxes) {
    if (S.comp[key] !== c || c.sending || c.starting || !orchBoxHasContent(c)) continue;
    let complete = true;
    for (const file of c.files) {
      if (file.draftKey && !file.path && !file.blob) {
        try { await restoreOrchFile(file); } catch { complete = false; }
      }
      if (!file.path && !file.blob) complete = false;
    }
    if (!complete) continue;
    const qsBefore = orchBoxSnapshot(S.comp[qsKey]);
    const srcBefore = orchBoxSnapshot(c);
    const took = takeBox(key);
    qsAbsorb({ ...took, files:took.files.filter(file => file.path || file.blob) }, proj);
    if (!persistBoxes()) {
      orchRestoreBox(qsKey, qsBefore);
      orchRestoreBox(key, srcBefore);
      continue;
    }
    movedCount++;
  }
  // A job that was not sent: restore all files and persist New line FIRST; only then remove the durable outbox entry.
  for (const { job, project:proj } of matchingJobs) {
    if (!ORCH_JOBS.includes(job) || job.state !== 'failed') continue;
    let complete = true;
    const files = [];
    for (const file of job.files) {
      if (file.uploaded?.path) {
        files.push({ id:file.id, name:file.uploaded.name || file.name, type:file.uploaded.type || file.type, size:file.size, path:file.uploaded.path, projectId:proj });
      } else {
        if (file.draftKey && !file.blob) {
          try { await restoreOrchFile(file); } catch { complete = false; }
        }
        if (file.blob) files.push(file);
        else complete = false;
      }
    }
    if (!complete) continue;
    const qsBefore = orchBoxSnapshot(S.comp[qsKey]);
    qsAbsorb({ text:job.goal, files, make:job.make || null, challengers:job.challengers || [], skills:job.skills || [], workflow:job.workflow, workflows:job.workflows }, proj);
    if (!persistBoxes()) {
      orchRestoreBox(qsKey, qsBefore);
      continue;
    }
    orchStore(job, false);
    orchDropJob(job);
    movedCount++;
  }
  if (!movedCount) return 0;
  if (typeof qsSyncHandoverProject === 'function') qsSyncHandoverProject(targetProject);
  else if (typeof qsShowBox === 'function') qsShowBox();
  toast('Moved to New task', { label:'Open', fn:() => qsReceive(targetProject) });
  return 1;
}
// What another window did with a job both show.
if (typeof addEventListener === 'function') addEventListener('storage', e => {
  if (e.key && !e.key.startsWith(ORCH_OUTBOX)) return;
  const stored = new Map(orchStored().map(x => [x.id, x]));
  for (const job of ORCH_JOBS.filter(j => j.stored && !j.run && j.state !== 'sent')) {
    const x = stored.get(job.id);
    if (!x) orchDropJob(job);
    else if (x.state === 'failed' && !job.timer) Object.assign(job, { state:x.state, error:x.error });
    else continue;
    orchPaintJobs(job);
    if (!x) orchReload(job);
  }
});
const orchJobStep = job => (job.state === 'waiting' ? job.error : !job.save && job.files.some(f => !f.uploaded) ? 'Uploading files…' : job.save ? 'Adding…' : 'Starting…');
// What the list shows: the server's sessions, and the jobs it does not have yet.
function orchVisibleSessions(p) {
  const all = ORCH.data?.sessions, jobs = ORCH_JOBS.filter(j => j.project === p?.id);
  if (!all && !jobs.length) return undefined;
  const list = (all || []).filter(x => !x.archived).map(x => {
    const job = !x.running && jobs.find(j => !j.save && j.state !== 'failed' && orchIsJob(j, x));
    return job ? { ...x, running:true, canStop:false, progress:orchJobStep(job) } : x;
  });
  const waiting = jobs.filter(j => !(all || []).some(x => orchIsJob(j, x)));
  return [...waiting.map(job => ({ line:job.line || '', ref:'', title:job.title, status:'', agent:job.agent, askedAt:job.at, running:!job.save && job.state !== 'failed', lines:[], job })), ...list];
}
const orchJobState = job => (job.state === 'failed' ? 'error' : job.save ? 'backlog' : 'working');
function orchJobCard(job) {
  const failed = job.state === 'failed', act = (name, label, icon, cls = '') => `<button type="button" class="btn sm${cls}" data-act="orch-job-${name}" data-job="${esc(job.id)}" aria-label="${label} ${esc(job.title)}">${icon ? ic(icon, 14) : ''}${label}</button>`;
  return `<section class="orch-run${failed || job.save ? '' : ' running'}">
    <header><div class="orch-identity">${job.preset === ORCH_AUTO.id ? `<span class="orch-auto-av" aria-hidden="true">${ic('spark', 13)}</span>` : av(job.agent || 'agent', 22)}${job.line ? `<button type="button" class="orch-title" data-act="open-line" data-line="${esc(job.line)}" title="${esc(job.title)}"><span>${esc(job.title)}</span></button>` : `<span class="orch-title" title="${esc(job.title)}"><span>${esc(job.title)}</span></span>`}</div>
      <div class="orch-run-actions">${failed ? `<span class="fl-state s-error">Not sent</span>${act('discard', 'Discard')}${act('edit', 'Edit', 'pen')}${act('retry', 'Retry', 'retry', ' primary')}` : `<i class="spin" aria-hidden="true"></i>${job.save || job.state === 'waiting' ? '' : `<span class="fl-state s-working">${esc(STATE_TEXT.working || 'Working')}</span>`}`}</div></header>
    ${failed ? `<p class="orch-reason">${esc(job.error || 'This job was not sent.')}</p>` : job.state === 'sent' ? '' : `<div class="orch-activity"><span>${esc(orchJobStep(job))}</span></div>`}
  </section>`;
}
const orchFailedJob = el => ORCH_JOBS.find(j => j.id === el.dataset.job && j.state === 'failed');
ACT['orch-job-retry'] = el => {
  const job = orchFailedJob(el);
  if (!job) return;
  job.tries = 0;
  for (const file of job.files) delete file.again;
  const sent = orchSend(job);
  if (job.stored) orchStore(job);
  orchPaintJobs(job);
  return sent;
};
// Back in the box, with its files and what it makes, to change it or pick another agent.
ACT['orch-job-edit'] = el => {
  const job = orchFailedJob(el), draft = ORCH.draft;
  if (!job) return;
  if (draft.text.trim() || draft.files.length) { toast('Send or clear what is in the box first.'); return; }
  orchDropJob(job);
  draft.text = job.goal; draft.files = job.files;
  if (job.make) draft.flags.make = job.make;
  if (job.challengers?.length) draft.flags.challengers = job.challengers;
  if (job.skills?.length) draft.flags.skills = job.skills;
  if (job.workflow) draft.flags.workflow = job.workflow;
  if (typeof job.workflows === 'boolean') draft.flags.workflows = job.workflows;
  rememberBoxes();
  orchStore(job, false);
  for (const file of job.files) if (file.draftKey && !file.path && !file.blob) restoreOrchFile(file).then(orchPaintFiles, () => {});
  orchPaint('orchBox', orchBoxHTML(), true);
  orchPaintJobs(job);
  $('#orchGoal')?.focus();
};
ACT['orch-job-discard'] = el => {
  const job = orchFailedJob(el);
  if (!job) return;
  orchDropJob(job);
  orchStore(job, false);
  orchPaintJobs(job);
  toast('Job discarded', { label:'Undo', fn:() => { ORCH_JOBS.push(job); if (job.stored) orchStore(job); orchPaintJobs(job); } });
};

// ---------- Settings beside the box: the request reader, and prices and ratings from penecho.ai ----------
// An older server has no settings route: then the gear, the hints, PenEcho Auto and the sync line are simply not drawn.
// These settings belong to this computer, not to one project, so they survive project switches and work with no project open.
const ORCHSET = { data:null, loading:null, missing:false, open:false, openAfterLoad:false, syncing:'', from:'', said:'', error:'' };
const ORCH_AUTO = { id:'auto', name:'PenEcho Auto', auto:true };
const orchSettings = () => (!HOSTED ? ORCHSET.data : null);
async function loadOrchSettings(p = null, force = false) {
  if (typeof p === 'boolean') { force = p; p = null; }
  if (HOSTED) return null;
  if (ORCHSET.loading) return ORCHSET.loading;
  if (ORCHSET.missing || (!force && ORCHSET.data)) return ORCHSET.data;
  const run = ORCHSET.loading = api('/orchestrator/settings')
    .then(data => { ORCHSET.data = data && typeof data === 'object' ? data : null; ORCHSET.missing = !ORCHSET.data; })
    .catch(error => { if (error?.status === 404) ORCHSET.missing = true; })
    .finally(() => { if (ORCHSET.loading === run) ORCHSET.loading = null; });
  await run;
  orchPaintSettings();
  return orchSettings();
}
// PenEcho Auto needs a visible preset that can take automatic assignments.
const orchAutoPresets = () => {
  const all = (S.presets?.presets || []).filter(x => x.available), hasSaved = all.some(x => !x.auto);
  return all.filter(x => x.showInPicker !== false && (!hasSaved || (!x.auto && x.allowDelegation !== false)));
};
const orchCanAuto = () => !HOSTED && !ORCHSET.missing && (!Array.isArray(S.presets?.presets) || orchAutoPresets().length > 0);
function orchChosen({ newLine = false } = {}) {
  const selected = newLine && orchPresets().find(p => p.id === orchNewLineModel);
  return selected || (orchCanAuto() ? ORCH_AUTO : orchPreset());
}
function orchGearHTML() {
  if (!orchSettings()) return '';
  return `<button type="button" class="icon-btn orch-gear" data-act="orch-settings" aria-haspopup="dialog" aria-controls="orchSetPanel" aria-expanded="${ORCHSET.open}" aria-label="Orchestrator settings" title="Settings">${ic('gear', 18)}</button>`;
}
const orchSyncDay = at => { const d = new Date(at); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month:'short', day:'numeric' }) : ''; };
const orchPlural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
// What one sync brought, in one line: "18 prices and 16 agent ratings added".
// What came is kept even when the other part did not (PE-1217); that part is named, so "up to date" is never said of it.
function orchSyncSaid(r) {
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const prices = showCost ? (Number.isFinite(r?.addedPrices) ? r.addedPrices : Number(r?.sync?.prices) || 0) : 0;
  const ratings = Number(r?.sync?.ratings) || 0;
  const missed = Array.isArray(r?.missed) ? r.missed : [];
  const lost = showCost && missed.includes('prices') ? 'Prices' : missed.includes('ratings') ? 'Ratings' : '';
  const parts = [prices > 0 && orchPlural(prices, 'price'), ratings > 0 && orchPlural(ratings, 'agent rating')].filter(Boolean);
  const upToDate = showCost ? ({ Prices:'Ratings are', Ratings:'Prices are' }[lost] || 'Prices and ratings are') : 'Starting ratings are';
  const got = parts.length ? `${parts.join(' and ')} added` : `${upToDate} up to date`;
  return lost ? `${got} · ${lost} could not be synced this time` : got;
}
const orchSyncButton = (label, cls = 'btn sm') => `<button type="button" class="${cls}" data-act="orch-sync" ${ORCHSET.syncing ? 'disabled' : ''}>${label}</button>`;
// The third row of the panel: when it last synced, and Sync.
function orchSyncStateHTML() {
  const set = orchSettings();
  if (!set) return '';
  if (ORCHSET.syncing === 'panel') return '<span class="orch-set-state"><i class="spin" aria-hidden="true"></i>Syncing…</span>';
  const said = ORCHSET.error && ORCHSET.syncing === '' && ORCHSET.from === 'panel' ? `<span class="orch-set-state is-error" role="alert">${esc(ORCHSET.error)}</span>`
    : `<span class="orch-set-state">${set.sync?.at ? `Synced ${esc(orchSyncDay(set.sync.at))}` : 'Not synced'}</span>`;
  return `${said}${orchSyncButton(set.sync?.at ? 'Sync again' : 'Sync')}`;
}
// A saved agent in a list: its name, then its model and effort when the name does not already say them.
function orchOptionLabel(r) {
  const presets = Array.isArray(S?.presets?.presets) ? S.presets.presets : [];
  const base = String(r.name || r.id || '').trim();
  const preset = presets.find(x => x && x.id === r.id);
  const model = String(r.model || preset?.model || preset?.effectiveModel || '').trim();
  const effort = String(r.effort || preset?.effort || preset?.effectiveEffort || '').trim();
  const low = base.toLowerCase();
  const escRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const extras = [
    model && !low.includes(model.toLowerCase()) ? model : '',
    effort && !new RegExp(`(?:^|[·\\s(])${escRe(effort)}\\s+effort(?:$|[·\\s)])`, 'i').test(base) ? `${effort} effort` : '',
  ].filter(Boolean);
  return extras.length ? [base, ...extras].join(' · ') : base;
}
function orchSettingsSelectHTML(id, current, choices) {
  const options = (Array.isArray(choices) ? choices : [])
    .filter(choice => choice?.id)
    .map(choice => ({ id:choice.id, label:orchOptionLabel(choice) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity:'base', numeric:true }) || a.label.localeCompare(b.label));
  return `<select id="${id}" class="orch-set-select"><option value="auto">Auto</option>${options.map(option => `<option value="${esc(option.id)}" ${option.id === current ? 'selected' : ''}>${esc(option.label)}</option>`).join('')}</select>`;
}
function orchSetPanelHTML() {
  const set = orchSettings();
  if (!set) return '';
  // Each row says what it does, in one line under its name.
  const row = (name, what, control, forId = '') => `<div class="orch-set-row"><div class="orch-set-what">${forId ? `<label for="${forId}">${name}</label>` : `<span>${name}</span>`}${what ? `<small>${what}</small>` : ''}</div>${control}</div>`;
  const head = S.quickStart
    ? `<div class="orch-set-head">${ic('orchestrate', 14)}<span>Autopilot &amp; Orchestrator settings</span></div>`
    : '';
  const foot = S.quickStart
    ? `<div class="orch-set-foot"><span>Quality × Time routing · Runs directly or splits into subtasks</span><button type="button" class="qs-how-link" data-act="orch-how-models" aria-haspopup="dialog">How it works</button></div>`
    : '';
  return `${head}
    ${row('Starting ratings', 'Starting Experience Rates from penecho.ai. Your own feedback stays, and counts more with every job.', `<span class="orch-set-sync" id="orchSetSync">${orchSyncStateHTML()}</span>`)}${foot}`;
}
// Under the box, show ratings sync feedback or a way to add an agent when none are available.
function orchHintHTML() {
  const set = orchSettings();
  if (!set) return '';
  const line = (inner, extra = '') => `<p class="orch-hint${extra}">${inner}</p>`;
  if (ORCHSET.syncing === 'hint') return line('<i class="spin" aria-hidden="true"></i>Getting starting ratings…');
  if (ORCHSET.from === 'hint' && ORCHSET.error) return line(`<span>${esc(ORCHSET.error)}</span> ${orchSyncButton('Get starting ratings', 'link orch-hint-link')}`, ' is-error');
  if (ORCHSET.from === 'hint' && ORCHSET.said) return line(esc(ORCHSET.said));
  if (set.agents === 0) return line('<button type="button" class="link orch-hint-link" data-act="open-agents">Add an agent</button> so the Orchestrator has someone to hand work to');
  return '';
}
